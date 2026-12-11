//! Where programs lie, for the report of a crash and for those who would ask the loader.
use crate::stack::{is_in_the_compiler, with_compiler_at_rest};
use bun_threading::Guarded;
use core::ops::Range;
#[cfg(unix)]
use core::sync::atomic::AtomicBool;
use core::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::io::Write as _;
use std::sync::OnceLock;

type Write<'a> = &'a mut dyn FnMut(&[u8]);
/// Takes the name of a function and the path of its file, which may be missing.
pub(crate) type Found<'a> = &'a mut dyn FnMut(&[u8], &[u8]);
type FindFunction = Box<dyn Fn(usize, Found<'_>) + Send>;

struct Entry {
    /// Zero if the entry is free.
    start: AtomicUsize,
    end: AtomicUsize,
    find_function: Guarded<Option<FindFunction>>,
    /// Of all its memory.
    #[cfg(unix)]
    base: AtomicUsize,
    #[cfg(unix)]
    needs_compiler: AtomicBool,
    #[cfg(unix)]
    writes_to_constants: AtomicBool,
    /// Zero if there is nothing to unseal.
    #[cfg(unix)]
    end_of_sealed: AtomicUsize,
    /// Of the code first, then of variables.
    #[cfg(target_os = "linux")]
    in_use: [[AtomicUsize; 2]; MOST_PARTS],
    next: OnceLock<Box<Entry>>,
}

#[cfg(target_os = "linux")]
pub(crate) const MOST_PARTS: usize = 1 + bun_cc::VARIABLES.len();

impl Entry {
    const fn new() -> Entry {
        Entry {
            start: AtomicUsize::new(0),
            end: AtomicUsize::new(0),
            find_function: Guarded::new(None),
            #[cfg(unix)]
            base: AtomicUsize::new(0),
            #[cfg(unix)]
            needs_compiler: AtomicBool::new(false),
            #[cfg(unix)]
            writes_to_constants: AtomicBool::new(false),
            #[cfg(unix)]
            end_of_sealed: AtomicUsize::new(0),
            #[cfg(target_os = "linux")]
            in_use: [const { [const { AtomicUsize::new(0) }; 2] }; MOST_PARTS],
            next: OnceLock::new(),
        }
    }
}

#[cfg(unix)]
impl Entry {
    fn unseal(&self) -> bool {
        let end = self.end_of_sealed.load(SeqCst);
        if end == 0 {
            return true;
        }
        let start = self.base.load(SeqCst) + bun_cc::START_OF_SEALED;
        // SAFETY: memory of this program, whose own requests about it come behind this.
        let is_done =
            unsafe { libc::mprotect(start as _, end - start, crate::os::READ_WRITE) == 0 };
        if is_done {
            _ = (self.end_of_sealed).compare_exchange(end, 0, SeqCst, SeqCst);
        }
        is_done
    }
}

static FIRST: Entry = Entry::new();

/// For as long as it lives.
pub(crate) struct Known(&'static Entry);

impl Known {
    pub(crate) fn new(_base: usize, code: Range<usize>, find_function: FindFunction) -> Known {
        let mut it = &FIRST;
        while (it.start.compare_exchange(0, code.start, SeqCst, SeqCst)).is_err() {
            it = it.next.get_or_init(|| Box::new(Entry::new()));
        }
        *it.find_function.lock() = Some(find_function);
        #[cfg(unix)]
        it.base.store(_base, SeqCst);
        #[cfg(unix)]
        (it.needs_compiler).store(code.end - _base == bun_cc::BYTES_OF_PROGRAM, SeqCst);
        #[cfg(unix)]
        it.writes_to_constants.store(false, SeqCst);
        it.end.store(code.end, SeqCst);
        Known(it)
    }

    #[cfg(unix)]
    pub(crate) fn writes_to_constants(&self) -> bool {
        self.0.writes_to_constants.load(SeqCst)
    }

    #[cfg(unix)]
    pub(crate) fn note_seal_up_to(&self, address: usize) {
        self.0.end_of_sealed.store(address, SeqCst);
        if self.writes_to_constants() {
            // Or else the next request does it.
            _ = self.0.unseal();
        }
    }

    /// For memory of which the loader knows nothing. A part only grows.
    #[cfg(target_os = "linux")]
    pub(crate) fn note_use(&self, part: usize, addresses: Range<usize>) {
        let [start, end] = &self.0.in_use[part];
        start.store(addresses.start, SeqCst);
        end.fetch_max(addresses.end, SeqCst);
        CHANGES.fetch_add(1, SeqCst);
    }
}

#[cfg(target_os = "linux")]
pub(crate) static CHANGES: AtomicUsize = AtomicUsize::new(0);

/// By program, in the order of `note_use`. Takes no lock.
#[cfg(target_os = "linux")]
pub(crate) fn parts_in_use() -> impl Iterator<Item = [Range<usize>; MOST_PARTS]> {
    entries().map(|it| {
        (it.in_use.each_ref()).map(|[start, end]| match end.load(SeqCst) {
            0 => 0..0,
            end => start.load(SeqCst)..end,
        })
    })
}

/// All those of the programs that have some there. False if the system refuses. Takes no lock.
#[cfg(unix)]
pub(crate) fn let_constants_be_written(addresses: &Range<usize>) -> bool {
    entries().all(|it| {
        let base = it.base.load(SeqCst);
        if base + bun_cc::UNCHANGING.end <= addresses.start || addresses.end <= base {
            return true;
        }
        it.writes_to_constants.store(true, SeqCst);
        it.unseal()
    })
}

impl Drop for Known {
    fn drop(&mut self) {
        self.0.end.store(0, SeqCst);
        #[cfg(unix)]
        self.0.end_of_sealed.store(0, SeqCst);
        #[cfg(target_os = "linux")]
        {
            (self.0.in_use.iter()).for_each(|[_, end]| end.store(0, SeqCst));
            CHANGES.fetch_add(1, SeqCst);
        }
        *self.0.find_function.lock() = None;
        self.0.start.store(0, SeqCst);
    }
}

/// The functions that are called around `fork` go away with the program, as those of a library do.
#[cfg(all(target_os = "linux", target_env = "gnu"))]
pub(crate) mod forks {
    use super::*;
    use core::ffi::c_int;

    unsafe extern "C" {
        fn __register_atfork(before: usize, parent: usize, child: usize, owner: usize) -> c_int;
        fn __cxa_finalize(owner: usize);
    }

    static HAS_ANY: AtomicBool = AtomicBool::new(false);

    pub(crate) unsafe extern "C" fn register(before: usize, parent: usize, child: usize) -> c_int {
        let mut all = entries().map(|it| it.base.load(SeqCst)..it.end.load(SeqCst));
        let owner = all.find(|it| [before, parent, child].iter().any(|f| it.contains(f)));
        HAS_ANY.store(true, SeqCst);
        // SAFETY: passed on from the caller. The owner is only compared.
        unsafe { __register_atfork(before, parent, child, owner.map_or(0, |it| it.start)) }
    }

    /// The caller holds no lock that `fork` waits for.
    pub(crate) fn forget(owner: usize) {
        if owner != 0 && HAS_ANY.load(SeqCst) {
            // SAFETY: as above, and nothing that is to run at the exit has this one.
            unsafe { __cxa_finalize(owner) };
        }
    }
}

fn entries() -> impl Iterator<Item = &'static Entry> {
    core::iter::successors(Some(&FIRST), |it| it.next.get().map(|it| &**it))
}

fn entry_for(address: usize) -> Option<&'static Entry> {
    entries().find(|it| (it.start.load(SeqCst)..it.end.load(SeqCst)).contains(&address))
}

/// Be it code, a constant or a variable. Takes no lock.
#[cfg(unix)]
pub(crate) fn belongs_to_program(address: usize) -> bool {
    #[cfg(target_os = "linux")]
    if parts_in_use().flatten().any(|it| it.contains(&address)) {
        return true;
    }
    entries().any(|it| (it.base.load(SeqCst)..it.end.load(SeqCst)).contains(&address))
}

/// The start of the program of which some lies there, if it still needs the compiler. Takes no lock.
#[cfg(unix)]
pub(crate) fn growing_program_in(addresses: &Range<usize>) -> Option<usize> {
    entries().find_map(|it| {
        let (base, end) = (it.base.load(SeqCst), it.end.load(SeqCst));
        (addresses.start < end && base < addresses.end && it.needs_compiler.load(SeqCst))
            .then_some(base)
    })
}

#[cfg(unix)]
pub(crate) fn note_retirement(base: usize) {
    let of_program = entries().filter(|it| it.base.load(SeqCst) == base);
    of_program.for_each(|it| it.needs_compiler.store(false, SeqCst));
}

/// Takes no lock.
pub fn is_code(address: usize) -> bool {
    entry_for(address).is_some()
}

static STAND_INS: [AtomicUsize; 512] = [const { AtomicUsize::new(0) }; 512];

pub(crate) fn note_stand_in(function: usize) {
    let takes = |it: &AtomicUsize| match it.compare_exchange(0, function, SeqCst, SeqCst) {
        Ok(_) => true,
        Err(other) => other == function,
    };
    let _ = STAND_INS.iter().any(takes);
}

/// For a function of the C library or of the library of a compiler. Takes no lock.
pub fn is_stand_in(function: usize) -> bool {
    STAND_INS.iter().any(|it| it.load(SeqCst) == function)
}

/// The function, or else the distance from the start of the code.
pub fn describe_code_at(address: usize, write: Write<'_>) {
    let (Some(entry), mut is_found) = (entry_for(address), false) else {
        return;
    };
    with_compiler_at_rest(|| {
        let find_function = entry.find_function.lock();
        find_function.iter().for_each(|it| {
            it(address, &mut |name, path| {
                is_found = true;
                match path {
                    [] => write(name),
                    _ => [name, b" (", path, b")"].into_iter().for_each(&mut *write),
                }
            })
        });
    });
    if !is_found {
        let mut text = std::io::Cursor::new([0; 18]);
        let _ = write!(
            text,
            "{:#x}",
            address.wrapping_sub(entry.start.load(SeqCst))
        );
        write(&text.get_ref()[..text.position() as usize]);
    }
}

/// In whole lines.
pub fn describe_work_of_this_thread(write: Write<'_>) {
    match bun_cc::function_being_optimized() {
        Some(name) if name.bytes().is_empty() => write(b"Crashed while optimizing C\n"),
        Some(name) => {
            write(b"Crashed while optimizing the C function ");
            write(name.bytes());
            write(b"\n");
        }
        None if is_in_the_compiler() => write(b"Crashed while compiling C\n"),
        None => {}
    }
}
