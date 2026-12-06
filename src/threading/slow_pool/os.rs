//! What the pool asks of the OS.

use bun_core::ZStr;
use bun_sys::headroom::Headroom;
use bun_sys::mounts::MountTable;
use bun_sys::thread_probe::{Activity, Progress, ThreadProbe};

use crate::thread_pool;

pub(super) trait Probe: Send + Sync {
    fn progress(&self) -> Progress;
    fn activity_since(&self, earlier: Progress) -> Activity;
}

/// The tests have another one.
pub(super) trait Os: Send + Sync {
    fn spawn(&self, stack_size: usize, run: Box<dyn FnOnce() + Send>) -> std::io::Result<()>;
    fn begin_thread(&self, name: &ZStr);
    fn while_idle(&self, sleep: &dyn Fn());
    fn probe_current_thread(&self) -> Box<dyn Probe>;
    fn headroom(&self, enough: usize) -> Headroom;
    /// The threads that the fast pool has yet to start.
    fn threads_spoken_for(&self) -> usize;
    fn mounts(&self) -> MountTable;
}

impl Probe for ThreadProbe {
    fn progress(&self) -> Progress {
        self.progress()
    }

    fn activity_since(&self, earlier: Progress) -> Activity {
        self.activity_since(earlier)
    }
}

pub(super) struct System;

impl Os for System {
    #[cfg(not(windows))]
    fn spawn(&self, stack_size: usize, run: Box<dyn FnOnce() + Send>) -> std::io::Result<()> {
        let thread = std::thread::Builder::new().stack_size(stack_size);
        thread.spawn(run).map(drop)
    }

    #[cfg(windows)]
    fn spawn(&self, _: usize, run: Box<dyn FnOnce() + Send>) -> std::io::Result<()> {
        bun_sys::windows::thread::spawn_with_small_commit(run)
    }

    fn begin_thread(&self, name: &ZStr) {
        thread_pool::mi_thread_set_in_threadpool();
        bun_core::Output::Source::configure_named_thread(name);
    }

    fn while_idle(&self, sleep: &dyn Fn()) {
        use bun_alloc::mimalloc;
        // SAFETY: `sleep` neither allocates nor frees.
        if unsafe { mimalloc::mi_on_thread_idle_start() } {
            sleep();
            return mimalloc::mi_on_thread_idle_end();
        }
        mimalloc::mi_on_thread_idle();
        sleep();
    }

    fn probe_current_thread(&self) -> Box<dyn Probe> {
        Box::new(ThreadProbe::of_current_thread())
    }

    fn headroom(&self, enough: usize) -> Headroom {
        let _answers_at_once = bun_core::blocking::allow();
        Headroom::read(enough as u64)
    }

    fn threads_spoken_for(&self) -> usize {
        crate::work_pool::fast_threads_not_started()
    }

    fn mounts(&self) -> MountTable {
        MountTable::read()
    }
}
