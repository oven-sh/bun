#![expect(clippy::disallowed_methods, reason = "bun_sys depends on this crate")]

use core::ffi::{CStr, c_char, c_int, c_void};
use core::mem::MaybeUninit;
use core::ptr::{self, with_exposed_provenance_mut as at};
use core::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicUsize};

use super::{ProcessInfo, Purged};
use crate::cell::Plain;
#[cfg(target_os = "linux")]
use crate::domain;
use crate::options::Opt;
use crate::thread::Thread;

const IS_LINUX: bool = cfg!(any(target_os = "linux", target_os = "android"));

static PAGE_SIZE: AtomicUsize = AtomicUsize::new(4096);
/// One more than the key.
static EXIT_KEY: AtomicUsize = AtomicUsize::new(0);

pub(super) fn errno() -> &'static core::cell::Cell<c_int> {
    // SAFETY: the C library keeps this for the thread, and a `&Cell` cannot leave the thread.
    unsafe {
        let location = cfg_select! {
            target_os = "linux" => libc::__errno_location(),
            target_os = "android" => libc::__errno(),
            _ => libc::__error(),
        };
        &*location.cast()
    }
}

/// `free`, and a `malloc` that succeeds, leave `errno` alone.
pub(super) struct KeepErrno(c_int);

pub(super) fn keep_errno() -> KeepErrno {
    KeepErrno(errno().get())
}

impl Drop for KeepErrno {
    fn drop(&mut self) {
        errno().set(self.0);
    }
}

pub(crate) fn set_errno(value: c_int) {
    errno().set(value);
}

/// Bypasses the C library, where a preloaded library can wrap even `syscall` with something that allocates.
#[cfg(all(target_os = "linux", not(miri)))]
unsafe fn system_call(number: libc::c_long, [a, b, c, d]: [usize; 4]) -> isize {
    let result;
    // SAFETY: the caller's arguments suit the call.
    unsafe {
        #[cfg(target_arch = "x86_64")]
        core::arch::asm!(
            "syscall", inlateout("rax") number as isize => result, in("rdi") a, in("rsi") b, in("rdx") c, in("r10") d,
            lateout("rcx") _, lateout("r11") _, options(nostack),
        );
        #[cfg(target_arch = "aarch64")]
        core::arch::asm!(
            "svc 0", in("x8") number, inlateout("x0") a => result, in("x1") b, in("x2") c, in("x3") d, options(nostack),
        );
    }
    result
}

/// Not a [`system_call`]: PRoot (Termux) leaves the number and the arguments of one with a path changed.
#[cfg(all(target_os = "linux", not(miri)))]
unsafe fn open_directly(path: *const c_char, flags: c_int, mode: usize) -> c_int {
    let result: isize;
    let (dir, flags) = (libc::AT_FDCWD as isize, flags as usize);
    // SAFETY: the caller's path is a C string.
    unsafe {
        #[cfg(target_arch = "x86_64")]
        core::arch::asm!(
            "syscall", inlateout("rax") libc::SYS_openat as isize => result, inlateout("rdi") dir => _,
            inlateout("rsi") path => _, inlateout("rdx") flags => _, inlateout("r10") mode => _, lateout("r8") _,
            lateout("r9") _, lateout("rcx") _, lateout("r11") _, options(nostack),
        );
        #[cfg(target_arch = "aarch64")]
        core::arch::asm!(
            "svc 0", inlateout("x8") libc::SYS_openat => _, inlateout("x0") dir => result, inlateout("x1") path => _,
            inlateout("x2") flags => _, inlateout("x3") mode => _, lateout("x4") _, lateout("x5") _, options(nostack),
        );
    }
    result as c_int
}

#[cfg(target_env = "gnu")]
unsafe extern "C" {
    pub(crate) safe fn _IO_list_lock();
    pub(crate) safe fn _IO_list_unlock();
    pub(crate) safe fn _IO_list_resetlock();
}

/// It does where the executable exports `malloc`.
#[cfg(target_env = "gnu")]
pub(crate) fn does_c_library_allocate_here() -> bool {
    // Inside glibc, these only call `malloc` and `free`.
    unsafe extern "C" {
        safe fn __sched_cpualloc(count: usize) -> *mut c_void;
        fn __sched_cpufree(set: *mut c_void);
    }
    let set = __sched_cpualloc(1);
    let is_here = crate::mi_is_in_heap_region(set);
    // SAFETY: it was just allocated.
    unsafe { __sched_cpufree(set) };
    is_here
}

#[cfg(all(target_os = "linux", not(miri)))]
unsafe extern "C" {
    /// Preloaded libraries wrap the name without the underscores.
    #[cfg_attr(target_env = "gnu", link_name = "__getauxval")]
    safe fn getauxval(kind: libc::c_ulong) -> libc::c_ulong;
}

#[cfg(all(target_os = "linux", not(miri)))]
pub(crate) fn init() {
    let _errno = keep_errno();
    PAGE_SIZE.set(getauxval(libc::AT_PAGESZ) as usize);
    // SAFETY: that is the value it asks for.
    unsafe { super::vdso::init(getauxval(libc::AT_SYSINFO_EHDR) as usize) };
}

#[cfg(any(not(target_os = "linux"), miri))]
pub(crate) fn init() {
    // SAFETY: no preconditions.
    PAGE_SIZE.set(unsafe { libc::sysconf(libc::_SC_PAGESIZE) as usize });
}

pub(crate) fn create_exit_key() {
    unsafe extern "C" fn thread_exits(thread: *mut c_void) {
        // SAFETY: `call_at_thread_exit` stored it, and this is not called for null.
        let thread = unsafe { &*thread.cast::<Thread>() };
        match thread.is_started() {
            true => thread.end(),
            // On Android this key also says that the thread ended, and each round of destructors clears it.
            false => super::tls::set(thread),
        }
    }
    let mut key = 0;
    // SAFETY: `key` is writable.
    unsafe {
        if libc::pthread_key_create(&raw mut key, Some(thread_exits)) == 0 {
            EXIT_KEY.set(key as usize + 1);
        }
    }
}

#[inline(always)]
pub(super) fn exit_key() -> Option<libc::pthread_key_t> {
    Some(EXIT_KEY.get().checked_sub(1)? as libc::pthread_key_t)
}

pub(crate) fn call_at_thread_exit(thread: &'static Thread) {
    if let Some(key) = exit_key() {
        // SAFETY: `create_exit_key` made it.
        unsafe { libc::pthread_setspecific(key, ptr::from_ref(thread).cast()) };
    }
}

/// No other live thread has it, unless it is 0.
pub(crate) fn thread_id() -> u32 {
    if cfg!(miri) {
        return 0;
    }
    // SAFETY: each only asks about the calling thread.
    unsafe {
        cfg_select! {
            target_os = "macos" => libc::pthread_mach_thread_np(libc::pthread_self()),
            target_os = "freebsd" => libc::pthread_getthreadid_np() as u32,
            all(target_os = "linux", not(miri)) => system_call(libc::SYS_gettid, [0; 4]) as u32,
            _ => libc::syscall(libc::SYS_gettid) as u32,
        }
    }
}

pub(crate) fn at_fork(prepare: extern "C" fn(), parent: extern "C" fn(), child: extern "C" fn()) {
    // SAFETY: the functions live for good.
    unsafe { libc::pthread_atfork(Some(prepare), Some(parent), Some(child)) };
}

#[inline]
pub(crate) fn page_size() -> usize {
    PAGE_SIZE.get()
}

/// Whether writable memory that is never touched counts against no limit.
pub(crate) fn has_overcommit() -> bool {
    static ANSWER: AtomicU8 = AtomicU8::new(u8::MAX);
    if ANSWER.get() == u8::MAX {
        let answer = cfg_select! {
            any(miri, target_os = "macos") => true,
            target_os = "freebsd" => {{
                let (mut value, mut size): (c_int, _) = (1, size_of::<c_int>());
                let (name, out) = (c"vm.overcommit".as_ptr(), (&raw mut value).cast());
                // SAFETY: `size` is that of `value`.
                unsafe { libc::sysctlbyname(name, out, &raw mut size, ptr::null(), 0) };
                value != 0
            }}
            _ => File::open(c"/proc/sys/vm/overcommit_memory")
                .is_none_or(|it| it.read(&mut [0]) != b"2"),
        };
        ANSWER.set(answer.into());
    }
    ANSWER.get() != 0
}

/// macOS takes a tag for the memory in place of the file.
pub(super) fn tag() -> c_int {
    match Opt::OsTag.get() {
        _ if !cfg!(target_os = "macos") || cfg!(miri) => -1,
        tag @ 100..=255 => (tag as c_int) << 24,
        _ => 254 << 24,
    }
}

fn map(hint: usize, size: usize, protection: c_int, flags: c_int) -> Option<usize> {
    try_map(hint, size, protection, flags).ok()
}

/// Returns `errno` if it fails.
fn try_map(hint: usize, size: usize, protection: c_int, flags: c_int) -> Result<usize, c_int> {
    let _errno = keep_errno();
    // `PROT_MAX`, which may otherwise be implied to be `protection`.
    #[cfg(target_os = "freebsd")]
    let protection = protection | ((libc::PROT_READ | libc::PROT_WRITE) << 16);
    let flags = flags | libc::MAP_PRIVATE | libc::MAP_ANON;
    // SAFETY: without `MAP_FIXED`, this replaces no mapping.
    let start = unsafe {
        libc::mmap(
            ptr::without_provenance_mut(hint),
            size,
            protection,
            flags,
            tag(),
            0,
        )
    };
    match start {
        libc::MAP_FAILED => Err(errno().get()),
        start => Ok(start.expose_provenance()),
    }
}

pub(crate) fn reserve(hint: usize, size: usize, commit: bool) -> Option<usize> {
    let protection = match commit || cfg!(miri) {
        true => libc::PROT_READ | libc::PROT_WRITE,
        false => libc::PROT_NONE,
    };
    cfg_select! {
        all(any(target_os = "linux", target_os = "android"), not(miri)) => {
            let start = map(hint, size, protection, libc::MAP_NORESERVE)?;
            if !Opt::AllowThp.is_on() {
                // For this range only, so that child processes keep the system's policy.
                // SAFETY: this advice does not change what the memory holds.
                unsafe { advise(start, size, libc::MADV_NOHUGEPAGE) };
            }
            Some(start)
        }
        _ => map(hint, size, protection, 0),
    }
}

/// `RLIMIT_AS` and `RLIMIT_DATA`, or `None` for one that cannot be read.
#[cfg(any(target_os = "linux", all(target_os = "macos", not(miri))))]
pub(super) fn limits() -> [Option<libc::rlim_t>; 2] {
    [libc::RLIMIT_AS, libc::RLIMIT_DATA].map(|resource| {
        let mut limit = MaybeUninit::<libc::rlimit>::zeroed();
        // SAFETY: `limit` is writable, and all zeros is an `rlimit`.
        unsafe {
            (libc::getrlimit(resource, limit.as_mut_ptr()) == 0)
                .then(|| limit.assume_init().rlim_cur)
        }
    })
}

/// Address space that a limit leaves, after what stays for stacks, files and other code: most of that cannot cope with a
/// failure, and the caller of `malloc` may. A domain that has a lot leaves more, for the others.
#[cfg(target_os = "linux")]
pub(crate) fn address_space_left(mapped: Option<usize>) -> usize {
    const USUAL: usize = 128 << 20;
    /// For each field of `/proc/self/statm`, what was in no domain when it was last read.
    static OUTSIDE: [AtomicUsize; 6] = [const { AtomicUsize::new(0) }; 6];
    let finite = |limit| (limit != libc::RLIM_INFINITY).then_some(limit as usize);
    let [all, data] = limits().map(|it| it.and_then(finite));
    // With the fields of `/proc/self/statm` that count towards them.
    let limits = [(all, 0), (data, 5)];
    if limits.iter().all(|(limit, _)| limit.is_none()) {
        return usize::MAX;
    }
    let mut buffer = [0; 128];
    let text = File::open(c"/proc/self/statm").map(|it| it.read(&mut buffer).len());
    let text = text.and_then(|length| core::str::from_utf8(&buffer[..length]).ok());
    let inside: usize = domain::MAPPED.iter().map(|it| it.get()).sum();
    let left = |(limit, field): (Option<usize>, usize)| {
        let (limit, outside) = (limit?, &OUTSIDE[field]);
        let field = text.and_then(|it| it.split_ascii_whitespace().nth(field));
        // Without `/proc`, or a file descriptor for it, what is in no domain counts as at least a quarter.
        let used = match field.and_then(|it| it.parse::<usize>().ok()) {
            Some(pages) => {
                outside.set((pages * page_size()).saturating_sub(inside));
                pages * page_size()
            }
            None => inside + outside.get().max(limit / 4),
        };
        let kept = USUAL.min(limit / 8).max(limit / 32);
        let kept = match mapped {
            None => kept / 2,
            Some(mapped) if mapped <= kept / 2 => kept,
            Some(_) => kept + kept.min(limit / 16),
        };
        Some(limit.saturating_sub(used + kept))
    };
    limits
        .into_iter()
        .filter_map(left)
        .min()
        .unwrap_or(usize::MAX)
}

/// Makes a range accessible in which nothing is mapped. One thread at a time calls this.
#[cfg(target_os = "linux")]
pub(crate) fn map_at(
    start: usize,
    size: usize,
    purpose: super::MapFor,
) -> Result<(), super::MapError> {
    use super::MapError::{NoMemory, Occupied};
    use super::MapFor::{FirstOfSize, LargeBlocks};
    /// How much to map before looking at the limits again.
    const STEP: usize = 16 << 20;
    /// The caller of `malloc` for a small block seldom copes with a failure. So when the limit is near, each domain still
    /// gets this much for them, from a half of what is kept. What fills one domain leaves the others theirs.
    const FOR_SMALL_BLOCKS: usize = 16 << 20;
    static TAKEN: [AtomicUsize; domain::COUNT] = [const { AtomicUsize::new(0) }; domain::COUNT];
    /// A domain that has less than this gets it if the system does: without its first blocks a process does not start.
    const FOR_FIRST_BLOCKS: usize = 1 << 20;
    /// All domains together get this much more for `FirstOfSize`, if the system has it.
    const FOR_FIRST_OF_SIZE: usize = 16 << 20;
    static TAKEN_FOR_FIRST: AtomicUsize = AtomicUsize::new(0);
    /// What any domain may still map.
    static LEFT: AtomicUsize = AtomicUsize::new(0);
    let domain = domain::of(start).unwrap_or(0);
    let mapped = domain::MAPPED[domain].get() + size;
    if mapped > FOR_FIRST_BLOCKS && size > LEFT.get() {
        if size <= address_space_left(Some(mapped)) {
            TAKEN[domain].set(0);
            TAKEN_FOR_FIRST.set(0);
            LEFT.set((address_space_left(Some(usize::MAX)).min(STEP)).max(size));
        } else if purpose == FirstOfSize && TAKEN_FOR_FIRST.get() + size <= FOR_FIRST_OF_SIZE {
            TAKEN_FOR_FIRST.set(TAKEN_FOR_FIRST.get() + size);
        } else {
            let taken = TAKEN[domain].get() + size;
            let room = address_space_left(None);
            // More while there is plenty: the mark stack of a collection is small blocks.
            let is_largest = domain::MAPPED.iter().all(|it| it.get() <= mapped);
            let most = match is_largest {
                true => FOR_SMALL_BLOCKS,
                false => (room / 4).clamp(FOR_SMALL_BLOCKS, 2 * FOR_SMALL_BLOCKS),
            };
            if purpose == LargeBlocks || taken > most || size > room {
                return Err(NoMemory);
            }
            TAKEN[domain].set(taken);
            LEFT.set(size);
        }
    }
    let flags = libc::MAP_NORESERVE | libc::MAP_FIXED_NOREPLACE;
    let mapped = try_map(start, size, libc::PROT_READ | libc::PROT_WRITE, flags);
    let mapped = mapped.map_err(|error| {
        LEFT.set(0);
        match error {
            libc::EEXIST => Occupied,
            _ => NoMemory,
        }
    })?;
    if mapped != start {
        LEFT.set(0);
        // Linux before 4.17 does not know the flag.
        // SAFETY: the mapping was just made.
        unsafe { release(mapped, size) };
        return Err(Occupied);
    }
    LEFT.set(LEFT.get().saturating_sub(size));
    domain::MAPPED[domain].set(domain::MAPPED[domain].get() + size);
    if !Opt::AllowThp.is_on() {
        // SAFETY: the mapping was just made.
        unsafe { advise(start, size, libc::MADV_NOHUGEPAGE) };
    }
    Ok(())
}

/// How many mappings the sparse arenas may have before they stop unmapping what is free. The system has a limit, and a
/// mapping that is taken apart counts as two.
#[cfg(target_os = "linux")]
pub(crate) fn max_stretches() -> usize {
    static ANSWER: AtomicUsize = AtomicUsize::new(0);
    if ANSWER.get() == 0 {
        let mut buffer = [0; 32];
        let text = File::open(c"/proc/sys/vm/max_map_count").map(|it| it.read(&mut buffer));
        let text = text.and_then(|it| core::str::from_utf8(it).ok());
        let limit = text.and_then(|it| it.trim().parse().ok()).unwrap_or(65_530);
        ANSWER.set((limit / 4usize).max(1));
    }
    ANSWER.get()
}

/// Committed.
pub(crate) fn reserve_aligned(size: usize, align: usize) -> Option<usize> {
    let padding = align.saturating_sub(page_size());
    let mapped = reserve(0, size + padding, true)?;
    let start = mapped.next_multiple_of(align);
    // SAFETY: both ends are part of the mapping that was just made.
    unsafe {
        release(mapped, start - mapped);
        release(start + size, mapped + padding - start);
    }
    Some(start)
}

/// Committed memory in pages of `page_size` that the system has set aside.
pub(crate) fn reserve_large(_size: usize, _page_size: usize) -> Option<usize> {
    cfg_select! {
        any(target_os = "linux", target_os = "android") => {
            let flags = libc::MAP_HUGETLB | ((_page_size.ilog2() as c_int) << libc::MAP_HUGE_SHIFT);
            map(0, _size, libc::PROT_READ | libc::PROT_WRITE, flags)
        }
        target_os = "freebsd" => map(
            0,
            _size,
            libc::PROT_READ | libc::PROT_WRITE,
            libc::MAP_ALIGNED_SUPER,
        ),
        _ => None,
    }
}

/// Fails if the process would have too many mappings.
#[cfg(target_os = "linux")]
pub(crate) unsafe fn unmap(start: usize, size: usize) -> bool {
    let _errno = keep_errno();
    // SAFETY: the caller is done with the range.
    unsafe { libc::munmap(at(start), size) == 0 }
}

/// Undoes `unmap`, unless something else has been mapped there.
#[cfg(target_os = "linux")]
pub(crate) fn map_again(start: usize, size: usize) -> bool {
    let flags = libc::MAP_NORESERVE | libc::MAP_FIXED_NOREPLACE;
    let mapped = map(start, size, libc::PROT_READ | libc::PROT_WRITE, flags);
    match mapped {
        // Linux before 4.17 does not know the flag.
        // SAFETY: the mapping was just made.
        Some(elsewhere) if elsewhere != start => unsafe { release(elsewhere, size) },
        Some(_) if Opt::AllowThp.is_on() => prefer_huge_pages(start, size),
        // SAFETY: the mapping was just made.
        Some(_) => _ = unsafe { advise(start, size, libc::MADV_NOHUGEPAGE) },
        None => {}
    }
    mapped == Some(start)
}

pub(crate) unsafe fn release(start: usize, size: usize) {
    // Miri cannot unmap part of a mapping.
    if size != 0 && !cfg!(miri) {
        let _errno = keep_errno();
        // SAFETY: the caller is done with the range.
        unsafe { libc::munmap(at(start), size) };
    }
}

unsafe fn set_access(start: usize, size: usize, protection: c_int) -> bool {
    let _errno = keep_errno();
    // SAFETY: the range is the caller's.
    let call = || unsafe {
        cfg_select! {
            all(target_os = "linux", not(miri)) => {
                system_call(libc::SYS_mprotect, [start, size, protection as usize, 0])
            }
            _ => libc::mprotect(at(start), size, protection),
        }
    };
    cfg!(miri) || call() == 0
}

/// Only Windows refuses for a while.
pub(crate) fn outlast_refusal<T>(_size: usize, _attempt: impl FnMut() -> Option<T>) -> Option<T> {
    None
}

pub(crate) unsafe fn commit(start: usize, size: usize, _may_wait: bool) -> bool {
    // SAFETY: the range is the caller's.
    unsafe { set_access(start, size, libc::PROT_READ | libc::PROT_WRITE) }
}

pub(crate) unsafe fn protect(start: usize, size: usize) -> bool {
    // SAFETY: the range is the caller's, and nothing uses it.
    unsafe { set_access(start, size, libc::PROT_NONE) }
}

pub(super) unsafe fn advise(start: usize, size: usize, advice: c_int) -> bool {
    let _errno = keep_errno();
    // SAFETY: the caller can do without the contents, unless the advice keeps them.
    let call = || unsafe {
        cfg_select! {
            all(target_os = "linux", not(miri)) => {
                system_call(libc::SYS_madvise, [start, size, advice as usize, 0])
            }
            _ => libc::madvise(at(start), size, advice),
        }
    };
    !cfg!(miri) && call() == 0
}

pub(crate) fn prefer_huge_pages(_start: usize, _size: usize) {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    // SAFETY: this advice does not change what the memory holds.
    unsafe {
        advise(_start, _size, libc::MADV_HUGEPAGE)
    };
}

/// Makes the range resident with one system call instead of a fault for each page.
pub(crate) fn populate(start: usize, size: usize) {
    /// Since Linux 5.14.
    const MADV_POPULATE_WRITE: c_int = 23;
    static WORKS: AtomicBool = AtomicBool::new(IS_LINUX || super::IS_MACH);
    let advice = if IS_LINUX {
        MADV_POPULATE_WRITE
    } else {
        libc::MADV_WILLNEED
    };
    // SAFETY: this advice does not change what the memory holds.
    if WORKS.get() && !unsafe { advise(start, size, advice) } {
        WORKS.set(false);
    }
}

/// A bit for each of `count` units that is resident as a whole. Only a hint. They are 4 MiB at most.
/// Not for Linux: `mincore` is outside systemd's `@system-service`, and that filter kills.
pub(crate) fn resident_units(start: usize, count: usize, unit: usize) -> u64 {
    let _errno = keep_errno();
    let (mut pages, page) = ([0u8; 1024], page_size());
    let pages = &mut pages[..(count * unit).div_ceil(page)];
    // SAFETY: there is a byte for each page of the range.
    unsafe { libc::mincore(at(start), count * unit, pages.as_mut_ptr().cast()) };
    let is_resident = |index: &usize| {
        let pages = &pages[index * unit / page..((index + 1) * unit).div_ceil(page)];
        pages.iter().all(|it| it & 1 != 0)
    };
    (0..count).filter(is_resident).map(|index| 1 << index).sum()
}

/// How many of `count` units, from the last on, seem to have no pages. Only a hint.
/// It times a read of each, to tell a page fault without `mincore`.
///
/// # Safety
/// The range must be whole system pages that are readable and the caller's.
pub(crate) unsafe fn absent_tail(start: usize, count: usize, unit: usize) -> usize {
    const FASTEST_FAULT_NS: u64 = 200;
    if !cfg!(all(target_os = "linux", not(miri))) {
        return 0;
    }
    // SAFETY: caller contract.
    let is_zero = |index: &usize| unsafe { at::<u64>(start + index * unit).read_volatile() == 0 };
    let before = nanoseconds();
    let zeros = (0..count).rev().take_while(is_zero).count();
    if zeros == 0 {
        return 0;
    }
    // Some clocks take longer to read than a fault does.
    let (after, again) = (nanoseconds(), nanoseconds());
    let did_fault = 2 * after > before + again + (zeros as u64 + 2) * FASTEST_FAULT_NS;
    if did_fault { zeros } else { 0 }
}

pub(crate) fn may_have_room_to_commit(_size: usize) -> bool {
    true
}

/// The range stays accessible.
pub(crate) unsafe fn discard(start: usize, size: usize) -> Purged {
    debug_assert!((start | size).is_multiple_of(page_size()));
    // SAFETY: the caller can do without the contents.
    let is_zeroed = unsafe {
        cfg_select! {
            miri => {
                at::<u8>(start).write_bytes(0, size);
                true
            }
            target_os = "macos" => {
                // The system can ignore the advice until the range is written again. ASAN may have poisoned it.
                if !cfg!(bun_asan) {
                    AtomicUsize::from_ptr(at(start)).set(0);
                }
                // No `MADV_FREE_REUSE` follows: it would charge the whole range again, touched or not.
                _ = advise(start, size, libc::MADV_FREE_REUSABLE)
                    || advise(start, size, libc::MADV_DONTNEED);
                false
            }
            _ => advise(start, size, libc::MADV_DONTNEED) && IS_LINUX,
        }
    };
    if is_zeroed {
        Purged::Zeroed
    } else {
        Purged::Undefined
    }
}

/// Unless `at_once`, the system takes the memory when it needs it.
pub(crate) unsafe fn purge(start: usize, size: usize, at_once: bool) -> Purged {
    // SAFETY: the caller can do without the contents.
    unsafe {
        match !at_once && advise(start, size, libc::MADV_FREE) {
            true => Purged::Undefined,
            false => discard(start, size),
        }
    }
}

/// Monotonic milliseconds.
pub(crate) fn now() -> u64 {
    nanoseconds() / 1_000_000
}

fn nanoseconds() -> u64 {
    let mut time = MaybeUninit::<libc::timespec>::zeroed();
    // SAFETY: `time` is writable, and all zeros is a `timespec`.
    let time = unsafe {
        let (clock, out) = (libc::CLOCK_MONOTONIC, time.as_mut_ptr());
        cfg_select! {
            all(target_os = "linux", not(miri)) => match super::vdso::clock_gettime() {
                Some(call) => call(clock, &mut *out) as isize,
                None => system_call(
                    libc::SYS_clock_gettime,
                    [clock as usize, out.expose_provenance(), 0, 0],
                ),
            },
            _ => libc::clock_gettime(clock, out),
        };
        time.assume_init()
    };
    time.tv_sec as u64 * 1_000_000_000 + time.tv_nsec as u64
}

/// Other threads run until the process is gone.
pub(crate) fn were_other_threads_killed() -> bool {
    false
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    pub(super) safe fn __ulock_wait(
        operation: u32,
        word: &AtomicU32,
        value: u64,
        microseconds: u32,
    ) -> c_int;
    pub(super) safe fn __ulock_wake(operation: u32, word: &AtomicU32, value: u64) -> c_int;
}
#[cfg(target_os = "macos")]
const UL_COMPARE_AND_WAIT: u32 = 1;

/// Sleeps if `word` is `expected`. May return early.
pub(crate) fn wait(word: &AtomicU32, expected: u32, timeout_ms: Option<u32>) {
    let _errno = keep_errno();
    cfg_select! {
        target_os = "macos" => {
            __ulock_wait(
                UL_COMPARE_AND_WAIT,
                word,
                expected.into(),
                timeout_ms.unwrap_or(0) * 1000,
            );
        }
        _ => {
            let mut timeout = timeout_ms.map(|ms| libc::timespec {
                tv_sec: (ms / 1000).into(),
                tv_nsec: (ms % 1000 * 1_000_000).into(),
            });
            let timeout = timeout.as_mut().map_or(ptr::null_mut(), ptr::from_mut);
            // SAFETY: both pointers outlive the call.
            unsafe {
                #[cfg(target_os = "freebsd")]
                libc::_umtx_op(
                    word.as_ptr().cast(),
                    libc::UMTX_OP_WAIT_UINT_PRIVATE,
                    expected.into(),
                    ptr::null_mut(),
                    timeout.cast(),
                );
                #[cfg(all(target_os = "linux", not(miri)))]
                system_call(
                    libc::SYS_futex,
                    [
                        word.as_ptr().expose_provenance(),
                        (libc::FUTEX_WAIT | libc::FUTEX_PRIVATE_FLAG) as usize,
                        expected as usize,
                        timeout.expose_provenance(),
                    ],
                );
                #[cfg(any(target_os = "android", all(target_os = "linux", miri)))]
                libc::syscall(
                    libc::SYS_futex,
                    word.as_ptr(),
                    libc::FUTEX_WAIT | libc::FUTEX_PRIVATE_FLAG,
                    expected,
                    timeout,
                );
            }
        }
    }
}

#[cfg(all(test, not(miri), target_os = "linux"))]
pub(crate) fn times_slept() -> libc::c_long {
    let mut usage = MaybeUninit::<libc::rusage>::zeroed();
    // SAFETY: the pointer outlives the call, and zeros are a valid `rusage`.
    unsafe {
        libc::getrusage(libc::RUSAGE_THREAD, usage.as_mut_ptr());
        usage.assume_init().ru_nvcsw
    }
}

/// Wakes one thread that waits on `word`.
pub(crate) fn wake(word: &AtomicU32) {
    let _errno = keep_errno();
    #[cfg(target_os = "macos")]
    __ulock_wake(UL_COMPARE_AND_WAIT, word, 0);
    #[cfg(not(target_os = "macos"))]
    // SAFETY: the pointer outlives the call.
    unsafe {
        #[cfg(target_os = "freebsd")]
        libc::_umtx_op(
            word.as_ptr().cast(),
            libc::UMTX_OP_WAKE_PRIVATE,
            1,
            ptr::null_mut(),
            ptr::null_mut(),
        );
        #[cfg(all(target_os = "linux", not(miri)))]
        system_call(
            libc::SYS_futex,
            [
                word.as_ptr().expose_provenance(),
                (libc::FUTEX_WAKE | libc::FUTEX_PRIVATE_FLAG) as usize,
                1,
                0,
            ],
        );
        #[cfg(any(target_os = "android", all(target_os = "linux", miri)))]
        libc::syscall(
            libc::SYS_futex,
            word.as_ptr(),
            libc::FUTEX_WAKE | libc::FUTEX_PRIVATE_FLAG,
            1,
        );
    }
}

pub(crate) fn spawn_scavenger() -> bool {
    extern "C" fn main(_: *mut c_void) -> *mut c_void {
        let name = c"mi-scavenger".as_ptr();
        // SAFETY: the name is a C string.
        unsafe {
            cfg_select! {
                target_os = "macos" => libc::pthread_setname_np(name),
                target_os = "freebsd" => libc::pthread_set_name_np(libc::pthread_self(), name),
                _ => libc::prctl(libc::PR_SET_NAME, name),
            }
        };
        crate::scavenger::run()
    }
    use libc::{SIGABRT, SIGBUS, SIGFPE, SIGILL, SIGSEGV, SIGSYS, SIGTRAP};
    let _errno = keep_errno();
    let (mut blocked, mut old, mut thread) = (
        MaybeUninit::uninit(),
        MaybeUninit::uninit(),
        MaybeUninit::uninit(),
    );
    // SAFETY: each set is written before it is read.
    unsafe {
        // The thread would swallow signals meant for the process. A blocked fault would skip the crash handler.
        libc::sigfillset(blocked.as_mut_ptr());
        for fault in [SIGSEGV, SIGBUS, SIGILL, SIGFPE, SIGTRAP, SIGABRT, SIGSYS] {
            libc::sigdelset(blocked.as_mut_ptr(), fault);
        }
        libc::pthread_sigmask(libc::SIG_SETMASK, blocked.as_ptr(), old.as_mut_ptr());
        let mut create = |attributes| {
            libc::pthread_create(thread.as_mut_ptr(), attributes, main, ptr::null_mut())
        };
        let mut attributes = MaybeUninit::uninit();
        let attributes = attributes.as_mut_ptr();
        let is_limited = crate::gate::ON_FAILURE.get().is_some();
        let error = if is_limited && libc::pthread_attr_init(attributes) == 0 {
            libc::pthread_attr_setstacksize(attributes, 512 << 10);
            let error = create(attributes.cast_const());
            libc::pthread_attr_destroy(attributes);
            error
        } else {
            create(ptr::null())
        };
        libc::pthread_sigmask(libc::SIG_SETMASK, old.as_ptr(), ptr::null_mut());
        error == 0
    }
}

pub(crate) fn random() -> u64 {
    let _errno = keep_errno();
    let mut value = super::weak_random();
    let (out, size) = ((&raw mut value).cast::<c_void>(), size_of_val(&value));
    // SAFETY: `out` has `size` writable bytes.
    unsafe {
        cfg_select! {
            any(target_os = "macos", target_os = "freebsd") => libc::arc4random_buf(out, size),
            all(target_os = "linux", not(miri)) => system_call(
                libc::SYS_getrandom,
                [
                    out.expose_provenance(),
                    size,
                    libc::GRND_NONBLOCK as usize,
                    0,
                ],
            ),
            _ => libc::syscall(libc::SYS_getrandom, out, size, libc::GRND_NONBLOCK),
        }
    };
    value
}

/// Whether the process has more rights than whoever made its environment.
pub(crate) fn is_elevated() -> bool {
    cfg_select! {
        all(target_os = "linux", not(miri)) => getauxval(libc::AT_SECURE) != 0,
        any(target_os = "linux", target_os = "android") => {
            // SAFETY: no preconditions.
            unsafe { libc::getauxval(libc::AT_SECURE) != 0 }
        }
        _ => {
            // SAFETY: no preconditions.
            unsafe { libc::issetugid() != 0 }
        }
    }
}

/// Calls `each` with every `NAME=value` that starts with `prefix`, in any case.
pub(crate) fn for_each_variable(prefix: &[u8], each: &mut dyn FnMut(&[u8])) {
    unsafe extern "C" {
        static mut environ: *const *const c_char;
    }
    // SAFETY: `environ` is null or ends with a null. This runs at the first allocation, before anything changes it.
    unsafe {
        let mut next = environ;
        while let Some(&entry) = next.as_ref().filter(|entry| !entry.is_null()) {
            if (*entry as u8).eq_ignore_ascii_case(&prefix[0]) {
                let entry = CStr::from_ptr(entry).to_bytes();
                if super::has_prefix(entry, prefix) {
                    each(entry);
                }
            }
            next = next.add(1);
        }
    }
}

fn write_all(fd: c_int, mut bytes: &[u8]) {
    let _errno = keep_errno();
    while !bytes.is_empty() {
        // SAFETY: `bytes` is readable.
        match unsafe { libc::write(fd, bytes.as_ptr().cast(), bytes.len()) } {
            written @ 1.. => bytes = &bytes[written as usize..],
            -1 if errno().get() == libc::EINTR => {}
            _ => return,
        }
    }
}

pub(crate) fn write_to_stderr(bytes: &[u8]) {
    write_all(libc::STDERR_FILENO, bytes);
}

pub(crate) struct File(c_int);

impl File {
    fn with_flags(path: &CStr, flags: c_int) -> Option<File> {
        let _errno = keep_errno();
        let (path, flags) = (path.as_ptr(), flags | libc::O_CLOEXEC);
        // SAFETY: the path is a C string.
        let fd = unsafe {
            cfg_select! {
                all(target_os = "linux", not(miri)) => open_directly(path, flags, 0o600),
                _ => libc::open(path, flags, 0o600),
            }
        };
        (fd >= 0).then(|| File(fd))
    }

    pub(crate) fn open(path: &CStr) -> Option<File> {
        File::with_flags(path, libc::O_RDONLY)
    }

    /// Replaces a file or link that has the name, which may be another user's.
    pub(crate) fn create(path: &CStr) -> Option<File> {
        let _errno = keep_errno();
        // SAFETY: the path is a C string.
        unsafe { libc::unlink(path.as_ptr()) };
        File::with_flags(path, libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL)
    }

    /// Empty at the end of the file, or after an error.
    pub(crate) fn read<'a>(&self, buffer: &'a mut [u8]) -> &'a [u8] {
        let _errno = keep_errno();
        let (out, size) = (buffer.as_mut_ptr(), buffer.len());
        // SAFETY: `buffer` is writable.
        let length = unsafe {
            cfg_select! {
                all(target_os = "linux", not(miri)) => system_call(
                    libc::SYS_read,
                    [self.0 as usize, out.expose_provenance(), size, 0],
                ),
                _ => libc::read(self.0, out.cast(), size),
            }
        };
        &buffer[..length.max(0) as usize]
    }

    pub(crate) fn write(&self, bytes: &[u8]) {
        write_all(self.0, bytes);
    }
}

impl Drop for File {
    fn drop(&mut self) {
        // SAFETY: the descriptor is this value's.
        unsafe {
            cfg_select! {
                all(target_os = "linux", not(miri)) => {
                    system_call(libc::SYS_close, [self.0 as usize, 0, 0, 0])
                }
                _ => libc::close(self.0),
            }
        };
    }
}

/// Follows the frame pointers: a release build has no unwind tables.
#[inline(never)]
pub(crate) fn backtrace(frames: &mut [usize]) -> usize {
    let _errno = keep_errno();
    let mut frame: usize;
    // SAFETY: only reads a register.
    unsafe {
        #[cfg(target_arch = "x86_64")]
        core::arch::asm!("mov {}, rbp", out(reg) frame, options(nomem, nostack, preserves_flags));
        #[cfg(target_arch = "aarch64")]
        core::arch::asm!("mov {}, x29", out(reg) frame, options(nomem, nostack, preserves_flags));
    }
    // Code without frame pointers leaves anything in the register, so the system is asked about each page.
    let mut readable_page = 0;
    let mut is_readable = |address: usize| {
        let is_known = core::mem::replace(&mut readable_page, address / 4096) == address / 4096;
        // SAFETY: the system checks the pointer.
        is_known
            || unsafe { libc::access(at(address), libc::F_OK) } == 0
            || errno().get() != libc::EFAULT
    };
    let mut below = (&raw const _errno).addr();
    for (count, slot) in frames.iter_mut().enumerate() {
        let is_plausible = frame.is_multiple_of(8) && (below..below + (1 << 20)).contains(&frame);
        if !is_plausible || !is_readable(frame) || !is_readable(frame + 8) {
            return count;
        }
        below = frame + 16;
        // SAFETY: both words are readable.
        [frame, *slot] = unsafe { at::<[usize; 2]>(frame).read_volatile() };
    }
    frames.len()
}

pub(crate) fn fill_process_info(info: &mut ProcessInfo) {
    let mut usage = MaybeUninit::<libc::rusage>::zeroed();
    // SAFETY: `usage` is writable, and all zeros is an `rusage`.
    let usage = unsafe {
        libc::getrusage(libc::RUSAGE_SELF, usage.as_mut_ptr());
        usage.assume_init()
    };
    let milliseconds =
        |time: libc::timeval| time.tv_sec as usize * 1000 + time.tv_usec as usize / 1000;
    info.user_ms = milliseconds(usage.ru_utime);
    info.system_ms = milliseconds(usage.ru_stime);
    info.page_faults = usage.ru_majflt as usize;
    info.peak_rss = usage.ru_maxrss as usize * if cfg!(target_os = "macos") { 1 } else { 1024 };
    info.rss = resident_size().unwrap_or(info.commit);
}

#[cfg(target_os = "macos")]
fn resident_size() -> Option<usize> {
    let mut task = MaybeUninit::<libc::proc_taskinfo>::zeroed();
    let size = size_of_val(&task) as c_int;
    // SAFETY: `task` has `size` writable bytes, and all zeros is a `proc_taskinfo`.
    unsafe {
        let written = libc::proc_pidinfo(
            libc::getpid(),
            libc::PROC_PIDTASKINFO,
            0,
            task.as_mut_ptr().cast(),
            size,
        );
        (written == size).then_some(task.assume_init().pti_resident_size as usize)
    }
}

#[cfg(not(target_os = "macos"))]
fn resident_size() -> Option<usize> {
    let mut buffer = [0; 64];
    let text = core::str::from_utf8(File::open(c"/proc/self/statm")?.read(&mut buffer)).ok()?;
    Some(
        text.split_ascii_whitespace()
            .nth(1)?
            .parse::<usize>()
            .ok()?
            * page_size(),
    )
}
