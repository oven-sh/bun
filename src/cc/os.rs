use core::ffi::c_int;

/// Address space that reads as zeros and takes memory only where it is touched.
pub(crate) struct Region {
    pub(crate) ptr: *mut u8,
    len: usize,
}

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

    pub(crate) fn into_raw(self) -> *mut u8 {
        core::mem::ManuallyDrop::new(self).ptr
    }

    /// # Safety
    /// `into_raw` has returned `ptr` for a region of this size.
    pub(crate) unsafe fn from_raw(ptr: *mut u8, len: usize) -> Region {
        Region { ptr, len }
    }

    fn protect(&self, at: usize, len: usize, protection: c_int) -> bool {
        debug_assert!(at + len <= self.len);
        // SAFETY: the range lies in this region.
        unsafe { libc::mprotect(self.ptr.add(at).cast(), len, protection) == 0 }
    }

    pub(crate) fn allow_execution(&self, at: usize, len: usize) -> bool {
        self.protect(
            at,
            len,
            libc::PROT_READ | libc::PROT_WRITE | libc::PROT_EXEC,
        )
    }

    pub(crate) fn seal_as_code(&self, at: usize, len: usize) -> bool {
        self.protect(at, len, libc::PROT_READ | libc::PROT_EXEC)
    }

    pub(crate) fn forbid_access(&self, at: usize, len: usize) -> bool {
        self.protect(at, len, libc::PROT_NONE)
    }

    /// One call in place of a page fault for each page. Kernels before 5.14 refuse, and then the pages come by fault.
    pub(crate) fn populate(&self, at: usize, len: usize) {
        let start = at & !4095;
        // SAFETY: the range lies in this region, and its contents stay.
        unsafe {
            libc::madvise(
                self.ptr.add(start).cast(),
                at + len - start,
                libc::MADV_POPULATE_WRITE,
            )
        };
    }
}

impl Drop for Region {
    fn drop(&mut self) {
        // SAFETY: `new` mapped exactly this.
        unsafe { libc::munmap(self.ptr.cast(), self.len) };
    }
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

/// Holds back the signals whose handler could be C code that has yet to be compiled, has `strtod` ignore `setlocale`, and leaves `errno` as it was.
pub(crate) struct Undisturbed {
    errno: c_int,
    locale: libc::locale_t,
    mask: core::mem::MaybeUninit<libc::sigset_t>,
}

impl Undisturbed {
    pub(crate) fn begin() -> Undisturbed {
        static C_LOCALE: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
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
            let c = *C_LOCALE.get_or_init(|| {
                libc::newlocale(libc::LC_NUMERIC_MASK, c"C".as_ptr(), core::ptr::null_mut())
                    as usize
            });
            Undisturbed {
                errno,
                locale: libc::uselocale(c as libc::locale_t),
                mask,
            }
        }
    }
}

impl Drop for Undisturbed {
    fn drop(&mut self) {
        // SAFETY: `begin` initialized `mask`.
        unsafe {
            libc::uselocale(self.locale);
            libc::pthread_sigmask(libc::SIG_SETMASK, self.mask.as_ptr(), core::ptr::null_mut());
            *libc::__errno_location() = self.errno;
        }
    }
}
