//! macOS keeps the pages of a mapping in VM objects. `README.md` says what follows from that.

use core::ffi::c_int;
use core::ops::Range;
use core::sync::atomic::AtomicU32;

use super::unix::{__ulock_wait, __ulock_wake, advise, keep_errno, tag};

/// The word has the holder's Mach port above two bits of its own, and a waiter lends the holder its priority.
const UL_UNFAIR_LOCK: u32 = 2;

unsafe extern "C" {
    /// Changes in the child of a `fork`.
    static mut mach_task_self_: u32;
    fn mach_vm_region(
        task: u32,
        address: &mut usize,
        size: &mut usize,
        flavor: c_int,
        info: *mut c_int,
        info_count: &mut u32,
        object: &mut u32,
    ) -> c_int;
    fn mach_vm_remap(
        to_task: u32,
        to: &mut usize,
        size: usize,
        mask: usize,
        flags: c_int,
        from_task: u32,
        from: usize,
        copy: c_int,
        protection: &mut c_int,
        max_protection: &mut c_int,
        inheritance: u32,
    ) -> c_int;
}

pub(crate) fn wait_for_lock(word: &AtomicU32, expected: u32) {
    let _errno = keep_errno();
    __ulock_wait(UL_UNFAIR_LOCK, word, expected.into(), 0);
}

pub(crate) fn wake_for_lock(word: &AtomicU32) {
    let _errno = keep_errno();
    __ulock_wake(UL_UNFAIR_LOCK, word, 0);
}

/// Gives the range a map entry of its own. If nothing was touched in the entry that it was part of, it gets its own VM
/// object too. Otherwise the parts share one, and none of them can be purged any more.
pub(crate) fn separate(start: usize, size: usize) {
    // SAFETY: this advice does not change what the memory holds.
    unsafe { advise(start, size, libc::MADV_NORMAL) };
}

/// The map entry that has the address. JavaScriptCore changes them when it maps over the block of a resizable `ArrayBuffer`.
fn entry(mut address: usize) -> Option<Range<usize>> {
    const VM_REGION_BASIC_INFO_64: c_int = 9;
    let (mut length, mut info) = (0, [0; 9]);
    let mut count = info.len() as u32;
    // SAFETY: `info` has `count` words.
    let error = unsafe {
        mach_vm_region(
            mach_task_self_,
            &mut address,
            &mut length,
            VM_REGION_BASIC_INFO_64,
            info.as_mut_ptr(),
            &mut count,
            &mut 0,
        )
    };
    (error == 0).then(|| address..address + length)
}

/// Under a limit, `map_over` fails while another thread's mapping is being refused, and that can leave the range unmapped.
fn may_map_over() -> bool {
    [libc::RLIMIT_AS, libc::RLIMIT_DATA]
        .into_iter()
        .all(|resource| {
            let mut limit = libc::rlimit {
                rlim_cur: 0,
                rlim_max: 0,
            };
            // SAFETY: `limit` is writable.
            unsafe { libc::getrlimit(resource, &raw mut limit) };
            limit.rlim_cur == libc::RLIM_INFINITY
        })
}

/// Only after `may_map_over`.
unsafe fn map_over(start: usize, size: usize) {
    let _errno = keep_errno();
    let start = core::ptr::with_exposed_provenance_mut(start);
    let protection = libc::PROT_READ | libc::PROT_WRITE;
    let flags = libc::MAP_PRIVATE | libc::MAP_ANON | libc::MAP_FIXED;
    // SAFETY: the caller can do without the contents.
    let mapped = unsafe { libc::mmap(start, size, protection, flags, tag(), 0) };
    assert!(mapped == start, "malloc: cannot map over part of an arena");
}

/// Frees the VM object of a range that was given to `separate`. If this returns true, the range holds zeros.
///
/// # Safety
/// The range must be from `reserve` and committed, and nothing may need its contents.
pub(crate) unsafe fn replace_object(start: usize, size: usize) -> bool {
    let end = start + size;
    let has_own_entries = entry(start).is_some_and(|first| {
        first.start == start && (first.end == end || entry(end - 1).is_some_and(|it| it.end == end))
    });
    if !has_own_entries || !may_map_over() {
        return false;
    }
    // SAFETY: caller contract.
    unsafe { map_over(start, size) };
    true
}

/// Moves the VM object of a range that was given to `separate` to another such range. If this returns true, `from` holds
/// zeros. Otherwise both are left as they were.
///
/// # Safety
/// Both must be from `reserve`, committed and the caller's, and nothing may need the contents of `to`.
pub(crate) unsafe fn move_object(from: usize, mut to: usize, size: usize) -> bool {
    const VM_FLAGS_OVERWRITE: c_int = 0x4000;
    const VM_INHERIT_COPY: u32 = 1;
    /// A copy on write takes longer than `memcpy` once it is written, and before macOS 26 it cannot be purged.
    const COPY: c_int = 0;
    if entry(from) != Some(from..from + size) || entry(to) != Some(to..to + size) || !may_map_over()
    {
        return false;
    }
    // SAFETY: caller contract.
    unsafe {
        let task = mach_task_self_;
        let error = mach_vm_remap(
            task,
            &mut to,
            size,
            0,
            VM_FLAGS_OVERWRITE,
            task,
            from,
            COPY,
            &mut 0,
            &mut 0,
            VM_INHERIT_COPY,
        );
        if error != 0 {
            return false;
        }
        map_over(from, size);
    }
    // Each page would fault once more, and not count towards the footprint until then.
    if crate::Opt::ProbeMove.get() == 1 {
        super::populate(to, size);
    }
    crate::report::warn(format_args!("moved"));
    true
}

#[cfg(test)]
mod tests {
    use crate::cell::Plain;
    use crate::thread::Thread;

    #[test]
    fn a_forked_child_takes_locks_with_its_own_port() {
        let (thread, mut status) = (Thread::current().unwrap(), -1);
        let is_stale = || thread.lock_number.get() != crate::os::thread_id() >> 2;
        // SAFETY: the pointer outlives the call, and the child exits without unwinding.
        unsafe {
            match libc::fork() {
                0 => libc::_exit(is_stale().into()),
                child => libc::waitpid(child, &raw mut status, 0),
            }
        };
        assert_eq!(status, 0);
    }
}
