//! Keeps the workers of a short run on different processors.
//!
//! Linux often wakes several threads on one processor while others are idle, and takes tens of milliseconds to move
//! them apart. So a worker that wakes up where another one runs moves itself. It isn't pinned: the kernel may move it
//! again. The claims are only a hint and guard no memory, so every access is `Relaxed`.

use core::cell::Cell;
use core::sync::atomic::{AtomicBool, Ordering::Relaxed};

const PROCESSORS: usize = 8 * size_of::<libc::cpu_set_t>();

static IS_ENABLED: AtomicBool = AtomicBool::new(false);
static IS_CLAIMED: [AtomicBool; PROCESSORS] = [const { AtomicBool::new(false) }; PROCESSORS];

thread_local! {
    static HAS_JOINED: Cell<bool> = const { Cell::new(false) };
    /// The processor that this thread has claimed since it last woke up.
    static CLAIMED: Cell<Option<usize>> = const { Cell::new(None) };
}

/// For a process that has one worker for each processor and ends soon.
pub fn enable() {
    // A seccomp filter may kill the process for `sched_setaffinity`, as systemd's `~@resources` does.
    // SAFETY: it takes no pointer.
    let has_filter = unsafe { libc::prctl(libc::PR_GET_SECCOMP) } > 0;
    IS_ENABLED.store(!has_filter, Relaxed);
}

/// Makes the calling thread one of the workers, if `enable` has been called.
pub fn join() {
    if IS_ENABLED.load(Relaxed) && !HAS_JOINED.replace(true) {
        CLAIMED.set(claim_processor());
    }
}

/// A worker claims no processor while this lives.
pub(crate) struct Asleep(());

impl Asleep {
    /// `None` on any other thread.
    pub(crate) fn begin() -> Option<Asleep> {
        if !IS_ENABLED.load(Relaxed) || !HAS_JOINED.get() {
            return None;
        }
        if let Some(processor) = CLAIMED.take() {
            IS_CLAIMED[processor].store(false, Relaxed);
        }
        Some(Asleep(()))
    }
}

impl Drop for Asleep {
    fn drop(&mut self) {
        CLAIMED.set(claim_processor());
    }
}

/// Claims the processor that this thread is on, or else the next unclaimed one that it may use, and moves there.
fn claim_processor() -> Option<usize> {
    let claim = |processor: usize| !IS_CLAIMED[processor].swap(true, Relaxed);
    // SAFETY: it takes no argument.
    let current = usize::try_from(unsafe { libc::sched_getcpu() }).ok();
    let current = current.filter(|&it| it < PROCESSORS)?;
    if claim(current) {
        return Some(current);
    }
    let size = size_of::<libc::cpu_set_t>();
    // SAFETY: zeros are the empty set, both sets have `size` bytes, and every index is below `PROCESSORS`.
    unsafe {
        let [mut allowed, mut only]: [libc::cpu_set_t; 2] = bun_core::ffi::zeroed_unchecked();
        if libc::sched_getaffinity(0, size, &raw mut allowed) != 0 {
            return None;
        }
        let mut others = (current + 1..PROCESSORS).chain(0..current);
        let free = others.find(|&it| libc::CPU_ISSET(it, &allowed) && claim(it))?;
        libc::CPU_SET(free, &mut only);
        if libc::sched_setaffinity(0, size, &raw const only) == 0 {
            libc::sched_setaffinity(0, size, &raw const allowed);
        }
        Some(free)
    }
}

#[cfg(all(test, not(miri)))]
mod tests {
    use super::*;

    #[test]
    fn claims_each_allowed_processor_once_and_stays_unpinned() {
        // SAFETY: as in `claim_processor`.
        let allowed = || unsafe {
            let mut set: libc::cpu_set_t = bun_core::ffi::zeroed_unchecked();
            libc::sched_getaffinity(0, size_of_val(&set), &raw mut set);
            Vec::from_iter((0..PROCESSORS).filter(|&it| libc::CPU_ISSET(it, &set)))
        };
        let before = allowed();
        let mut claimed = Vec::from_iter(core::iter::from_fn(claim_processor));
        claimed.sort_unstable();
        assert_eq!(claimed, before);
        assert_eq!(allowed(), before);
    }
}
