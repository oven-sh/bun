//! Each thread keeps memory of its own, and a stream moves from one to another.

use std::sync::mpsc::{Receiver, SyncSender, sync_channel};

pub const COUNT: usize = 3;

struct Job(*mut (dyn FnMut() + 'static));

// SAFETY: it comes from a closure that is `Send`.
unsafe impl Send for Job {}

thread_local! {
    static OTHERS: [(SyncSender<Job>, Receiver<()>); COUNT - 1] = std::array::from_fn(|_| {
        let ((give, jobs), (report, reports)) = (sync_channel::<Job>(1), sync_channel(1));
        std::thread::spawn(move || {
            for job in jobs {
                // SAFETY: `on()` waits.
                unsafe { (*job.0)() };
                report.send(()).unwrap();
            }
        });
        (give, reports)
    });
}

/// 0 is this one.
pub fn on<R: Send>(thread: usize, run: impl FnOnce() -> R + Send) -> R {
    let Some(other) = thread.checked_sub(1) else {
        return run();
    };
    let (mut run, mut result) = (Some(run), None);
    let job: &mut dyn FnMut() = &mut || result = run.take().map(|run| run());
    // SAFETY: only the lifetime changes, and the job is done when the report comes.
    let job = Job(unsafe { std::mem::transmute(job) });
    OTHERS.with(|others| {
        others[other].0.send(job).unwrap();
        others[other].1.recv().unwrap();
    });
    result.unwrap()
}
