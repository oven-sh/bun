pub(crate) use crate::pthreads::{copies, keep_copies, replacement_of};
use crate::support::Lookup;
use bun_cc::segments::Layout;
use bun_cc::{BYTES_OF_PROGRAM, EXECUTABLE};
use core::ffi::{c_int, c_void};
use core::ops::Range;
use core::sync::atomic::{AtomicU64, Ordering::Release};
#[cfg(not(target_os = "macos"))]
use libc::__errno_location as errno_location;
#[cfg(target_os = "macos")]
use libc::__error as errno_location;

/// Address space that reads as zeros and takes memory only where it is touched.
pub(crate) struct Region {
    ptr: *mut u8,
    len: usize,
    /// By unit. Empty if all is.
    is_accessible: Vec<bool>,
}

// SAFETY: it owns the mapping, and what takes `&self` is a system call or a read.
unsafe impl Send for Region {}
// SAFETY: as above.
unsafe impl Sync for Region {}

#[cfg(target_os = "macos")]
const MAY_HOLD_CODE: c_int = libc::MAP_JIT;
#[cfg(not(target_os = "macos"))]
const MAY_HOLD_CODE: c_int = 0;
pub(crate) const READ_WRITE: c_int = libc::PROT_READ | libc::PROT_WRITE;
const READ_RUN: c_int = libc::PROT_READ | libc::PROT_EXEC;
const READ_WRITE_RUN: c_int = READ_WRITE | READ_RUN;

const BYTES_OF_UNIT: usize = 64 << 10;

fn is_code(at: usize) -> bool {
    EXECUTABLE.iter().any(|part| part.contains(&at))
}

impl Region {
    fn map(len: usize, protection: c_int, flags: c_int) -> Option<Region> {
        Region::map_at(0, len, protection, flags | libc::MAP_NORESERVE)
    }

    fn map_at(hint: usize, len: usize, protection: c_int, flags: c_int) -> Option<Region> {
        let flags = flags | libc::MAP_PRIVATE | libc::MAP_ANONYMOUS;
        // SAFETY: the kernel picks an address that nothing uses.
        let ptr = unsafe { libc::mmap(hint as _, len, protection, flags, -1, 0) };
        (ptr != libc::MAP_FAILED).then_some(Region {
            ptr: ptr.cast(),
            len,
            is_accessible: Vec::new(),
        })
    }

    /// Each part gets its protection once, for Apple's processors allow no change to that of code.
    pub(crate) fn for_program_that_grows() -> Option<Region> {
        let reserve = || Region::map(BYTES_OF_PROGRAM, libc::PROT_NONE, MAY_HOLD_CODE);
        let region = reserve()?;
        let mut data = 0;
        for code in EXECUTABLE {
            let is_done = region.protect(data..code.start, READ_WRITE)
                && region.protect(code.clone(), READ_WRITE_RUN);
            if !is_done {
                // The system counts what may be written, so that comes as it is asked for.
                drop(region);
                let mut region = reserve()?;
                region.is_accessible = vec![false; BYTES_OF_PROGRAM / BYTES_OF_UNIT];
                return Some(region);
            }
            data = code.end;
        }
        Some(region)
    }

    fn first_inaccessible_unit(&self, at: usize, len: usize) -> Option<usize> {
        let mut units = at / BYTES_OF_UNIT..(at + len).div_ceil(BYTES_OF_UNIT);
        units.find(|&unit| self.is_accessible.get(unit) == Some(&false))
    }

    fn make_accessible(&mut self, at: usize, len: usize) -> bool {
        let Some(first) = self.first_inaccessible_unit(at, len) else {
            return true;
        };
        let end = (at + len).div_ceil(BYTES_OF_UNIT);
        let protection = if is_code(at) {
            READ_WRITE_RUN
        } else {
            READ_WRITE
        };
        let is_done = self.protect(first * BYTES_OF_UNIT..end * BYTES_OF_UNIT, protection);
        if is_done {
            self.is_accessible[first..end].fill(true);
        }
        is_done
    }

    fn part(&self, at: usize, len: usize) -> *mut u8 {
        assert!(at <= self.len && len <= self.len - at);
        self.ptr.wrapping_add(at)
    }

    pub(crate) fn protect(&self, part: Range<usize>, protection: c_int) -> bool {
        let start = self.part(part.start, part.len());
        // SAFETY: the range lies in this region, into which there are no references.
        unsafe { libc::mprotect(start.cast(), part.len(), protection) == 0 }
    }

    /// One call in place of a page fault for each page. Kernels before 5.14 refuse, and then the pages come by fault.
    #[cfg(target_os = "linux")]
    fn populate(&self, at: usize, len: usize) {
        let page = bytes_of_page() as usize;
        let (start, len) = (at - at % page, len + at % page);
        // SAFETY: the range lies in this region, and its contents stay.
        unsafe { libc::madvise(self.part(start, len).cast(), len, libc::MADV_POPULATE_WRITE) };
    }
}

/// Zeros, or null. The handler of a signal may ask for them.
pub(crate) fn take_pages(len: usize) -> *mut u8 {
    let region = Region::map_at(0, len, READ_WRITE, 0).map(core::mem::ManuallyDrop::new);
    region.map_or(core::ptr::null_mut(), |it| it.ptr)
}

/// # Safety
/// As `take_pages` has returned them, and nothing uses them any more.
pub(crate) unsafe fn give_back_pages(start: *mut u8, len: usize) {
    // SAFETY: as the caller says.
    unsafe { libc::munmap(start.cast(), len) };
}

pub(crate) fn has_limit_on_memory() -> bool {
    [libc::RLIMIT_AS, libc::RLIMIT_DATA].into_iter().any(|it| {
        let mut limit = core::mem::MaybeUninit::<libc::rlimit>::uninit();
        // SAFETY: written unless there is an error.
        unsafe {
            libc::getrlimit(it, limit.as_mut_ptr()) == 0
                && limit.assume_init().rlim_cur != libc::RLIM_INFINITY
        }
    })
}

pub(crate) fn has_memory_for_optimizer() -> bool {
    const BYTES: usize = 64 << 20;
    Region::map_at(0, BYTES, READ_WRITE, 0).is_some()
        && (!cfg!(bun_hardened_malloc) || bun_alloc::mimalloc::mi_domain_room(false) >= BYTES)
}

pub(crate) fn bytes_of_page() -> u32 {
    // SAFETY: takes no pointer.
    unsafe { libc::sysconf(libc::_SC_PAGESIZE) as u32 }
}

/// # Safety
/// Nothing writes to the pages any more.
pub(crate) unsafe fn allow_reading_only(start: *mut u8, len: usize) {
    // SAFETY: as the caller says.
    unsafe { libc::mprotect(start.cast(), len, libc::PROT_READ) };
}

/// For segments, which begin that far into the region.
pub(crate) struct Room(Region, usize);

impl Room {
    /// With the zeros.
    fn new(layout: Layout, hint: usize, flags: c_int) -> Option<Room> {
        let alignment = layout.alignment as usize;
        let len = layout.end as usize + alignment - (bytes_of_page() as usize).min(alignment);
        let region = Region::map_at(hint, len, libc::PROT_NONE, flags)?;
        let skipped = layout.distance_from(region.ptr.addr());
        let room = Room(region, skipped);
        room.protect(layout.zeros..layout.end, READ_WRITE)
            .then_some(room)
    }

    pub(crate) fn base(&self) -> *mut u8 {
        self.0.part(self.1, 0)
    }

    fn part(&self, part: &Range<u32>) -> *mut c_void {
        self.0.part(self.1 + part.start as usize, part.len()).cast()
    }

    fn protect(&self, part: Range<u32>, protection: c_int) -> bool {
        let start = self.1 + part.start as usize;
        part.is_empty() || self.0.protect(start..start + part.len(), protection)
    }

    fn parts_with_contents(layout: Layout) -> [(Range<u32>, c_int); 3] {
        [
            (0..layout.code, libc::PROT_READ),
            (layout.code..layout.data, READ_RUN),
            (layout.data..layout.zeros, READ_WRITE),
        ]
    }

    pub(crate) fn with_copy(bytes: &[u8], layout: Layout) -> Option<Room> {
        let room = Room::new(layout, 0, MAY_HOLD_CODE)?;
        for (part, protection) in Room::parts_with_contents(layout) {
            let is_final = WRITES_BY_THREAD && protection == READ_RUN;
            let at_first = if is_final { READ_WRITE_RUN } else { READ_WRITE };
            if !room.protect(part.clone(), at_first) {
                return None;
            }
            let (from, to) = (&bytes[part.start as usize..], room.part(&part).cast::<u8>());
            let_this_thread_write_code(is_final);
            // SAFETY: the range lies in this region, and can be written.
            unsafe { to.copy_from_nonoverlapping(from[..part.len()].as_ptr(), part.len()) };
            let_this_thread_write_code(false);
            if protection == READ_RUN {
                crate::cpu::make_visible_as_code(to, part.len());
            }
            if !is_final && !room.protect(part, protection) && protection == READ_RUN {
                return None;
            }
        }
        Some(room)
    }

    /// # Safety
    /// The file holds the segments at `offset`.
    #[cfg(target_os = "linux")]
    pub(crate) unsafe fn with_file(
        file: c_int,
        offset: i64,
        layout: Layout,
        hint: usize,
    ) -> Option<Room> {
        let room = Room::new(layout, hint, 0)?;
        let mut parts = Room::parts_with_contents(layout).into_iter();
        let is_done = parts.all(|(part, protection)| {
            let (to, from) = (room.part(&part), offset + part.start as i64);
            let flags = libc::MAP_PRIVATE | libc::MAP_FIXED;
            // SAFETY: the range lies in this region, into which there are no references.
            unsafe { libc::mmap(to, part.len(), protection, flags, file, from) == to }
        });
        is_done.then_some(room)
    }

    /// # Safety
    /// The segments have been loaded there, and nothing uses them.
    #[cfg(target_os = "linux")]
    pub(crate) unsafe fn with_pages_from(
        loaded: *mut u8,
        layout: Layout,
        hint: usize,
    ) -> Option<Room> {
        let room = Room::new(layout, hint, 0)?;
        let move_pages = |from: *mut c_void, to: *mut c_void, len| {
            let flags = libc::MREMAP_MAYMOVE | libc::MREMAP_FIXED;
            // SAFETY: there are no references into either range.
            unsafe { libc::mremap(from, len, len, flags, to) == to }
        };
        let ends = |part: &Range<u32>| {
            let from = loaded.wrapping_add(part.start as usize).cast();
            (from, room.part(part), part.len())
        };
        let all = Room::parts_with_contents(layout).map(|it| ends(&it.0));
        let moved = (all.iter())
            .take_while(|&&(from, to, len)| move_pages(from, to, len))
            .count();
        if moved != all.len() {
            for &(from, to, len) in &all[..moved] {
                assert!(move_pages(to, from, len));
            }
            return None;
        }
        Some(room)
    }
}

pub(crate) struct Stack(Region);

impl Stack {
    pub(crate) fn new(len: usize) -> Option<Stack> {
        const LARGEST_SIZE_OF_PAGES: usize = 64 << 10;
        let region = Region::map(len, READ_WRITE, 0)?;
        region
            .protect(0..LARGEST_SIZE_OF_PAGES, libc::PROT_NONE)
            .then_some(Stack(region))
    }

    pub(crate) fn bottom(&self) -> *mut u8 {
        self.0.ptr
    }

    /// # Safety
    /// As for a call of `f`.
    pub(crate) unsafe fn call(&mut self, f: unsafe extern "C" fn(*mut c_void), arg: *mut c_void) {
        // SAFETY: nothing else uses this stack.
        unsafe { crate::cpu::call_on_stack(f, arg, self.0.ptr.wrapping_add(self.0.len)) };
    }
}

pub(crate) fn at_fork(before: extern "C" fn(), parent: extern "C" fn(), child: extern "C" fn()) {
    // SAFETY: functions without parameters.
    unsafe { libc::pthread_atfork(Some(before), Some(parent), Some(child)) };
}

/// A thread can either write code or run it.
const WRITES_BY_THREAD: bool = cfg!(all(target_os = "macos", target_arch = "aarch64"));

fn let_this_thread_write_code(_writes: bool) {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    // SAFETY: takes no pointer, and the caller is not such code.
    unsafe {
        libc::pthread_jit_write_protect_np(!_writes as c_int)
    };
}

impl Region {
    pub(crate) fn base(&self) -> u64 {
        self.ptr as u64
    }

    pub(crate) fn provide(&mut self, part: Range<u32>) -> bool {
        self.make_accessible(part.start as usize, part.len())
    }

    #[cfg(target_os = "linux")]
    pub(crate) fn let_gaps_be_read(&self, part: Range<u32>) {
        for at in (part.start as usize..part.end as usize).step_by(BYTES_OF_UNIT) {
            if let Some(unit) = self.first_inaccessible_unit(at, 1) {
                let start = unit * BYTES_OF_UNIT;
                self.protect(start..start + BYTES_OF_UNIT, libc::PROT_READ);
            }
        }
    }

    pub(crate) fn read(&self, at: u32, into: &mut [u8]) {
        let from = self.part(at as usize, into.len());
        if self
            .first_inaccessible_unit(at as usize, into.len())
            .is_some()
        {
            return into.fill(0);
        }
        // SAFETY: the range lies in this region, which can be read.
        unsafe { from.copy_to_nonoverlapping(into.as_mut_ptr(), into.len()) };
    }

    pub(crate) fn write(&mut self, at: u32, bytes: &[u8]) {
        if !self.make_accessible(at as usize, bytes.len()) {
            return;
        }
        #[cfg(target_os = "linux")]
        if bytes.len() >= 4 * 4096 {
            self.populate(at as usize, bytes.len());
        }
        let to = self.part(at as usize, bytes.len());
        let is_code = is_code(at as usize);
        if is_code {
            let_this_thread_write_code(true);
        }
        // SAFETY: the range lies in this region, where the compiler can write to all that it has not sealed.
        unsafe { to.copy_from_nonoverlapping(bytes.as_ptr(), bytes.len()) };
        if is_code {
            let_this_thread_write_code(false);
            crate::cpu::make_visible_as_code(to, bytes.len());
        }
    }

    pub(crate) fn add_functions(&mut self, _: &[u32]) -> bool {
        false
    }

    pub(crate) fn store(&mut self, at: u32, word: u64) {
        assert!(at.is_multiple_of(8));
        // SAFETY: as above, and the word is aligned.
        unsafe { AtomicU64::from_ptr(self.part(at as usize, 8).cast()) }.store(word, Release);
    }
}

impl Drop for Region {
    fn drop(&mut self) {
        // SAFETY: `new` mapped exactly this.
        unsafe { libc::munmap(self.ptr.cast(), self.len) };
    }
}

/// Spares most of the page faults that it takes to append `bytes` to a vector that has room for them.
#[cfg(target_os = "linux")]
pub fn append_with_huge_pages<R>(
    vector: &mut Vec<u8>,
    bytes: usize,
    append: impl FnOnce(&mut Vec<u8>) -> R,
) -> R {
    const HUGE_PAGE: usize = 2 << 20;
    let spare = vector.spare_capacity_mut();
    let skipped = spare.as_ptr().addr().wrapping_neg() % HUGE_PAGE;
    if bytes.min(spare.len()) < skipped + HUGE_PAGE {
        return append(vector);
    }
    let room = (spare.len() - skipped) / HUGE_PAGE * HUGE_PAGE;
    let whole = (bytes - skipped).next_multiple_of(HUGE_PAGE).min(room);
    let start = spare[skipped..].as_mut_ptr().cast();
    // SAFETY: hints, which change no contents.
    let advise = |how| unsafe { libc::madvise(start, whole, how) };
    advise(libc::MADV_HUGEPAGE);
    let result = append(vector);
    // The allocator does not want them for what it puts here later.
    advise(libc::MADV_NOHUGEPAGE);
    result
}

#[cfg(not(target_os = "linux"))]
pub fn append_with_huge_pages<R>(
    vector: &mut Vec<u8>,
    _: usize,
    append: impl FnOnce(&mut Vec<u8>) -> R,
) -> R {
    append(vector)
}

pub(crate) fn is_main_thread() -> bool {
    // SAFETY: these take no arguments.
    unsafe {
        #[cfg(target_os = "macos")]
        return libc::pthread_main_np() != 0;
        #[cfg(not(target_os = "macos"))]
        return libc::syscall(libc::SYS_gettid) == libc::getpid().into();
    }
}

/// Until `Undisturbed` ends, if it has begun. Threads that are started meanwhile never do.
pub(crate) fn take_no_signals() {
    let mut all = core::mem::MaybeUninit::uninit();
    // SAFETY: `sigfillset` initializes `all`.
    unsafe {
        libc::sigfillset(all.as_mut_ptr());
        libc::pthread_sigmask(libc::SIG_BLOCK, all.as_ptr(), core::ptr::null_mut());
    }
}

#[cfg(target_os = "macos")]
type Signals = u32;
#[cfg(not(target_os = "macos"))]
type Signals = u64;

unsafe extern "C" {
    fn pthread_setcanceltype(kind: c_int, former: *mut c_int) -> c_int;
    fn pthread_setcancelstate(state: c_int, former: *mut c_int) -> c_int;
}
const PTHREAD_CANCEL_DEFERRED: c_int = if cfg!(target_os = "linux") { 0 } else { 2 };
const PTHREAD_CANCEL_DISABLE: c_int = if cfg!(target_os = "linux") { 1 } else { 0 };

/// For as long as it lives, the thread gets past the places at which it could be cancelled.
pub struct NotCancelled(c_int);

impl NotCancelled {
    pub fn begin() -> NotCancelled {
        let mut state = 0;
        // SAFETY: it is writable.
        unsafe { pthread_setcancelstate(PTHREAD_CANCEL_DISABLE, &raw mut state) };
        NotCancelled(state)
    }
}

impl Drop for NotCancelled {
    fn drop(&mut self) {
        // SAFETY: as above.
        unsafe { pthread_setcancelstate(self.0, &raw mut self.0) };
    }
}

/// Holds back cancellation and the signals whose handler could be C code that has yet to be compiled, and leaves `errno` as it was.
pub(crate) struct Undisturbed {
    errno: c_int,
    /// The type and the state.
    cancellation: [c_int; 2],
    mask: core::mem::MaybeUninit<libc::sigset_t>,
}

impl Undisturbed {
    pub(crate) fn begin() -> Undisturbed {
        let (mut all, mut mask) = (
            core::mem::MaybeUninit::uninit(),
            core::mem::MaybeUninit::zeroed(),
        );
        // SAFETY: `sigfillset` initializes `all`, and `pthread_sigmask` initializes `mask`.
        unsafe {
            let (errno, mut cancellation) = (*errno_location(), [0; 2]);
            pthread_setcanceltype(PTHREAD_CANCEL_DEFERRED, &raw mut cancellation[0]);
            pthread_setcancelstate(PTHREAD_CANCEL_DISABLE, &raw mut cancellation[1]);
            libc::sigfillset(all.as_mut_ptr());
            for fault in [libc::SIGSEGV, libc::SIGBUS, libc::SIGILL, libc::SIGFPE] {
                libc::sigdelset(all.as_mut_ptr(), fault);
            }
            libc::pthread_sigmask(libc::SIG_BLOCK, all.as_ptr(), mask.as_mut_ptr());
            Undisturbed {
                errno,
                cancellation,
                mask,
            }
        }
    }
}

impl Undisturbed {
    pub(crate) fn keep_latest_error(&mut self) {
        // SAFETY: it is this thread's.
        self.errno = unsafe { *errno_location() };
    }

    pub(crate) fn were_some_held_back(&self) -> bool {
        // SAFETY: the first bytes, which have all that there are.
        unsafe { self.mask.as_ptr().cast::<Signals>().read() != 0 }
    }
}

impl Drop for Undisturbed {
    fn drop(&mut self) {
        // SAFETY: `begin` initialized `mask`.
        unsafe {
            libc::pthread_sigmask(libc::SIG_SETMASK, self.mask.as_ptr(), core::ptr::null_mut());
            *errno_location() = self.errno;
            let [kind, state] = &mut self.cancellation;
            pthread_setcancelstate(*state, state);
            pthread_setcanceltype(*kind, kind);
        }
    }
}

/// glibc has these in libc_nonshared.a, where dlsym() does not look: the first three always, the others before 2.33.
#[cfg(target_os = "linux")]
pub(crate) fn linked_statically(_: Lookup<'_>, name: &[u8]) -> *const () {
    macro_rules! find { ($($f:ident),*) => {{
        unsafe extern "C" { $(fn $f();)* }
        $(if name == stringify!($f).as_bytes() { return $f as *const (); })*
    }} }
    find!(
        atexit,
        at_quick_exit,
        pthread_atfork,
        stat,
        fstat,
        lstat,
        fstatat,
        mknod
    );
    #[cfg(target_env = "gnu")]
    find!(stat64, fstat64, lstat64, fstatat64);
    core::ptr::null()
}

#[cfg(not(target_os = "linux"))]
pub(crate) fn linked_statically(_: Lookup<'_>, _: &[u8]) -> *const () {
    core::ptr::null()
}
