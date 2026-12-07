//! Where code lies, for the report of a crash.
use crate::stack::{is_in_the_compiler, with_compiler_at_rest};
use bun_threading::Guarded;
use core::ops::Range;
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
    next: OnceLock<Box<Entry>>,
}

impl Entry {
    const fn new() -> Entry {
        Entry {
            start: AtomicUsize::new(0),
            end: AtomicUsize::new(0),
            find_function: Guarded::new(None),
            next: OnceLock::new(),
        }
    }
}

static FIRST: Entry = Entry::new();

/// For as long as it lives.
pub(crate) struct Known(&'static Entry);

impl Known {
    pub(crate) fn new(code: Range<usize>, find_function: FindFunction) -> Known {
        let mut it = &FIRST;
        while (it.start.compare_exchange(0, code.start, SeqCst, SeqCst)).is_err() {
            it = it.next.get_or_init(|| Box::new(Entry::new()));
        }
        *it.find_function.lock() = Some(find_function);
        it.end.store(code.end, SeqCst);
        Known(it)
    }
}

impl Drop for Known {
    fn drop(&mut self) {
        self.0.end.store(0, SeqCst);
        *self.0.find_function.lock() = None;
        self.0.start.store(0, SeqCst);
    }
}

fn entry_for(address: usize) -> Option<&'static Entry> {
    core::iter::successors(Some(&FIRST), |it| it.next.get().map(|it| &**it))
        .find(|it| (it.start.load(SeqCst)..it.end.load(SeqCst)).contains(&address))
}

/// Takes no lock.
pub fn is_code(address: usize) -> bool {
    entry_for(address).is_some()
}

static STAND_INS: [AtomicUsize; 128] = [const { AtomicUsize::new(0) }; 128];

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
            write(b"\n__attribute__((optnone)) keeps the optimizer away from it.\n");
        }
        None if is_in_the_compiler() => return write(b"Crashed while compiling C\n"),
        None => return,
    }
    write(b"BUN_FEATURE_FLAG_DISABLE_C_OPTIMIZER=1 turns the optimizer off.\n");
}
