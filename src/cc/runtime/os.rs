use core::ffi::c_int;
use core::ops::Range;
use core::sync::atomic::{AtomicU64, Ordering::Release};

/// Address space that reads as zeros and takes memory only where it is touched.
pub(crate) struct Region {
    ptr: *mut u8,
    len: usize,
}

// SAFETY: it owns the mapping, and what takes `&self` is a system call or a read.
unsafe impl Send for Region {}
// SAFETY: as above.
unsafe impl Sync for Region {}

impl Region {
    pub(crate) fn new(len: usize) -> Option<Region> {
        let (protection, flags) = (
            libc::PROT_READ | libc::PROT_WRITE,
            libc::MAP_PRIVATE | libc::MAP_ANONYMOUS | libc::MAP_NORESERVE,
        );
        // SAFETY: the kernel picks an address that nothing uses.
        let ptr = unsafe { libc::mmap(core::ptr::null_mut(), len, protection, flags, -1, 0) };
        (ptr != libc::MAP_FAILED).then_some(Region {
            ptr: ptr.cast(),
            len,
        })
    }

    pub(crate) fn as_ptr(&self) -> *mut u8 {
        self.ptr
    }

    fn part(&self, at: usize, len: usize) -> *mut u8 {
        assert!(at <= self.len && len <= self.len - at);
        self.ptr.wrapping_add(at)
    }

    fn protect(&self, part: Range<usize>, protection: c_int) -> bool {
        let start = self.part(part.start, part.len());
        // SAFETY: the range lies in this region, into which there are no references.
        unsafe { libc::mprotect(start.cast(), part.len(), protection) == 0 }
    }

    pub(crate) fn allow_execution(&self, part: Range<usize>) -> bool {
        self.protect(part, libc::PROT_READ | libc::PROT_WRITE | libc::PROT_EXEC)
    }

    pub(crate) fn seal_as_code(&self, part: Range<usize>) -> bool {
        self.protect(part, libc::PROT_READ | libc::PROT_EXEC)
    }

    pub(crate) fn forbid_access(&self, part: Range<usize>) -> bool {
        self.protect(part, libc::PROT_NONE)
    }

    /// One call in place of a page fault for each page. Kernels before 5.14 refuse, and then the pages come by fault.
    fn populate(&self, at: usize, len: usize) {
        let (start, len) = (at & !4095, len + (at & 4095));
        // SAFETY: the range lies in this region, and its contents stay.
        unsafe { libc::madvise(self.part(start, len).cast(), len, libc::MADV_POPULATE_WRITE) };
    }
}

impl bun_cc::Memory for Region {
    fn base(&self) -> u64 {
        self.ptr as u64
    }

    fn read(&self, at: u32, into: &mut [u8]) {
        let from = self.part(at as usize, into.len());
        // SAFETY: the range lies in this region, which can be read.
        unsafe { from.copy_to_nonoverlapping(into.as_mut_ptr(), into.len()) };
    }

    fn write(&mut self, at: u32, bytes: &[u8]) {
        if bytes.len() >= 4 * 4096 {
            self.populate(at as usize, bytes.len());
        }
        let to = self.part(at as usize, bytes.len());
        // SAFETY: the range lies in this region, which can be written for as long as the compiler has it.
        unsafe { to.copy_from_nonoverlapping(bytes.as_ptr(), bytes.len()) };
    }

    fn store(&mut self, at: u32, word: u64) {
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
pub fn append_with_huge_pages<R>(
    vector: &mut Vec<u8>,
    bytes: usize,
    append: impl FnOnce(&mut Vec<u8>) -> R,
) -> R {
    const HUGE_PAGE: usize = 2 << 20;
    let spare = vector.spare_capacity_mut();
    let skipped = spare.as_ptr().addr().wrapping_neg() % HUGE_PAGE;
    let whole = bytes.min(spare.len()).saturating_sub(skipped) / HUGE_PAGE * HUGE_PAGE;
    if whole == 0 {
        return append(vector);
    }
    let start = spare[skipped..].as_mut_ptr().cast();
    // SAFETY: hints, which change no contents.
    let advise = |how| unsafe { libc::madvise(start, whole, how) };
    advise(libc::MADV_HUGEPAGE);
    let result = append(vector);
    // The allocator does not want them for what it puts here later.
    advise(libc::MADV_NOHUGEPAGE);
    result
}

pub(crate) fn now_ms() -> f64 {
    let mut time = libc::timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    // SAFETY: `time` is writable.
    unsafe { libc::clock_gettime(libc::CLOCK_MONOTONIC, &raw mut time) };
    time.tv_sec as f64 * 1e3 + time.tv_nsec as f64 / 1e6
}

/// Holds back the signals whose handler could be C code that has yet to be compiled, and leaves `errno` as it was.
pub(crate) struct Undisturbed {
    errno: c_int,
    mask: core::mem::MaybeUninit<libc::sigset_t>,
}

impl Undisturbed {
    pub(crate) fn begin() -> Undisturbed {
        let (mut all, mut mask) = (
            core::mem::MaybeUninit::uninit(),
            core::mem::MaybeUninit::uninit(),
        );
        // SAFETY: `sigfillset` initializes `all`, and `pthread_sigmask` initializes `mask`.
        unsafe {
            let errno = *libc::__errno_location();
            libc::sigfillset(all.as_mut_ptr());
            for fault in [
                libc::SIGSEGV,
                libc::SIGBUS,
                libc::SIGILL,
                libc::SIGFPE,
                libc::SIGTRAP,
                libc::SIGABRT,
            ] {
                libc::sigdelset(all.as_mut_ptr(), fault);
            }
            libc::pthread_sigmask(libc::SIG_BLOCK, all.as_ptr(), mask.as_mut_ptr());
            Undisturbed { errno, mask }
        }
    }
}

impl Drop for Undisturbed {
    fn drop(&mut self) {
        // SAFETY: `begin` initialized `mask`.
        unsafe {
            libc::pthread_sigmask(libc::SIG_SETMASK, self.mask.as_ptr(), core::ptr::null_mut());
            *libc::__errno_location() = self.errno;
        }
    }
}
