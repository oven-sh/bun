//! `startWrite` and `settleWrite` of `node_fs_binding.bind.ts`: an asynchronous write whose result the JS thread can ask for before its callback is called.
//!
//! `fs.Utf8Stream.flushSync()` uses them, because what it writes has to come after the data of the running write.

use core::cell::RefCell;
use core::convert::Infallible;
use core::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;

use bun_jsc::debugger::AsyncTaskTracker;
use bun_jsc::job::{Job, OwnedJob, Running};
use bun_jsc::{JSValue, JsResult, JsThread};
use bun_sys::Maybe;
use bun_threading::Futex;

use super::ThreadIsolated;
use super::fs::{FsCompletion, FsReturn as _, args, move_waiting_descriptors, ret};

/// No thread has begun the write.
const QUEUED: u32 = 0;
const RUNNING: u32 = 1;
/// As `RUNNING`, and the JS thread sleeps until the state is `DONE`.
const AWAITED: u32 = 2;
const DONE: u32 = 3;
/// The JS thread took the write back while it was `QUEUED`, so no thread begins it.
const TAKEN_BACK: u32 = 4;

#[derive(Default)]
struct Progress {
    state: AtomicU32,
    bytes_written: AtomicU64,
}

impl Progress {
    /// Pool thread. Returns false if the write was taken back.
    fn begin(&self) -> bool {
        let begun =
            self.state
                .compare_exchange(QUEUED, RUNNING, Ordering::Relaxed, Ordering::Relaxed);
        begun.is_ok()
    }

    /// Pool thread.
    fn finish(&self, bytes_written: u64) {
        self.bytes_written.store(bytes_written, Ordering::Relaxed);
        if self.state.swap(DONE, Ordering::Release) == AWAITED {
            Futex::wake(&self.state, 1);
        }
    }

    /// JS thread. Takes the write back, or waits until it is done. Returns how many bytes it wrote.
    fn settle(&self) -> u64 {
        let (relaxed, acquire) = (Ordering::Relaxed, Ordering::Acquire);
        let queued = (self.state).compare_exchange(QUEUED, TAKEN_BACK, relaxed, relaxed);
        if queued.is_ok() {
            return 0;
        }
        let _ = (self.state).compare_exchange(RUNNING, AWAITED, relaxed, relaxed);
        while self.state.load(acquire) != DONE {
            Futex::wait_forever(&self.state, AWAITED);
        }
        self.bytes_written.load(relaxed)
    }
}

#[derive(Default)]
struct UnsettledWrites {
    last_number: u32,
    writes: Vec<(u32, Arc<Progress>)>,
}

impl UnsettledWrites {
    fn add(&mut self, progress: Arc<Progress>) -> u32 {
        // 0 stands for no write in fast-utf8-stream.ts.
        self.last_number = self.last_number.checked_add(1).unwrap_or(1);
        self.writes.push((self.last_number, progress));
        self.last_number
    }

    fn remove(&mut self, number: u32) -> Option<Arc<Progress>> {
        let index = self.writes.iter().position(|write| write.0 == number)?;
        Some(self.writes.swap_remove(index).1)
    }
}

thread_local! {
    /// The writes of this JS thread whose callback is still to be called.
    static UNSETTLED: RefCell<UnsettledWrites> = RefCell::default();
}

fn remove_unsettled(number: u32) -> Option<Arc<Progress>> {
    UNSETTLED.with_borrow_mut(|unsettled| unsettled.remove(number))
}

struct SettleableWrite {
    args: ThreadIsolated<args::Write<'static>>,
    progress: Arc<Progress>,
    result: Maybe<ret::Write>,
}

struct SettleableWriteJs {
    number: u32,
    completion: FsCompletion,
    tracker: AsyncTaskTracker,
}

impl OwnedJob for SettleableWrite {
    type OffThread = Self;
    type Js = SettleableWriteJs;
    type Shared = ();
    type Resume = Infallible;
    const OUTLIVES_SCRIPT: bool = false;
    // As for fs.write().
    const SHOULD_RUN_DURING_TEARDOWN: bool = cfg!(windows);

    fn run(mut job: Running<Self>) {
        let this = job.off();
        if this.progress.begin() {
            let written = bun_sys::write(this.args.fd, this.args.buffer.slice());
            this.progress
                .finish(written.as_ref().map_or(0, |&count| count as u64));
            this.result = written.map(|count| ret::Write {
                bytes_written: count as u64,
            });
        }
        job.finish();
    }

    fn resume(_: Running<Self>, with: Infallible) {
        match with {}
    }

    fn then(this: Self, js: SettleableWriteJs, cx: &JsThread<'_>) -> JsResult<()> {
        let global = cx.global();
        let _dispatch = js.tracker.dispatch(global);
        move_waiting_descriptors();
        if remove_unsettled(js.number).is_none() {
            return Ok(());
        }
        let Self { args, result, .. } = this;
        // A callback may transfer the buffer, which the arguments pin.
        drop(args);
        let success = result.is_ok();
        let converted = match result {
            Err(error) => js.completion.error_to_js(global, &error),
            Ok(written) => written.fs_to_js(global),
        };
        js.completion.settle(global, converted, success)
    }

    fn release(_: Self, js: SettleableWriteJs) {
        remove_unsettled(js.number);
    }
}

/// Writes the whole buffer of `args` at the position of the file, on a thread of the pool, and returns the number of the write.
pub(super) fn start(
    cx: &JsThread<'_>,
    args: ThreadIsolated<args::Write<'static>>,
    callback: JSValue,
) -> u32 {
    let global = cx.global();
    let tracker = AsyncTaskTracker::init(global.bun_vm());
    tracker.did_schedule(global);
    let progress = Arc::new(Progress::default());
    let number = UNSETTLED.with_borrow_mut(|unsettled| unsettled.add(Arc::clone(&progress)));
    Job::<SettleableWrite>::schedule(
        cx,
        SettleableWrite {
            args,
            progress,
            result: Ok(ret::Write { bytes_written: 0 }),
        },
        SettleableWriteJs {
            number,
            completion: FsCompletion::new(global, Some(callback)),
            tracker,
        },
    );
    number
}

/// Returns how many bytes the write wrote: none if it failed, or if no thread had begun it. Its callback is not called any more.
pub(super) fn settle(number: u32) -> u64 {
    remove_unsettled(number).map_or(0, |progress| progress.settle())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_that_is_taken_back_does_not_begin() {
        let progress = Progress::default();
        assert_eq!(progress.settle(), 0);
        assert!(!progress.begin());
    }

    #[test]
    fn settle_waits_for_a_write_that_runs() {
        for round in 1..=2_000 {
            let progress = Arc::new(Progress::default());
            assert!(progress.begin());
            let of_pool = Arc::clone(&progress);
            let writer = std::thread::spawn(move || of_pool.finish(round));
            assert_eq!(progress.settle(), round);
            writer.join().unwrap();
        }
    }

    #[test]
    fn each_write_is_either_taken_back_or_settled_with_its_bytes() {
        for _ in 0..2_000 {
            let progress = Arc::new(Progress::default());
            let of_pool = Arc::clone(&progress);
            let writer = std::thread::spawn(move || {
                let begins = of_pool.begin();
                if begins {
                    of_pool.finish(7);
                }
                begins
            });
            let written = progress.settle();
            assert_eq!(writer.join().unwrap(), written == 7);
        }
    }
}
