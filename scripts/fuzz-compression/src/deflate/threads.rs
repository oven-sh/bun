//! Each thread keeps memory of its own, and a stream moves from one to another.

use std::sync::{Condvar, Mutex, Once};

pub const COUNT: usize = 3;

struct Job(*mut (dyn FnMut() + 'static));

// SAFETY: it comes from a closure that is `Send`.
unsafe impl Send for Job {}

/// Channels allocate while they wait, which the job may have forbidden.
static JOBS: [(Mutex<Option<Job>>, Condvar); COUNT - 1] =
    [const { (Mutex::new(None), Condvar::new()) }; _];

fn work((job, changed): &(Mutex<Option<Job>>, Condvar)) {
    let mut job = job.lock().unwrap();
    loop {
        job = changed.wait_while(job, |it| it.is_none()).unwrap();
        // SAFETY: `on()` waits.
        unsafe { (*job.take().unwrap().0)() };
        changed.notify_one();
    }
}

/// 0 is this one.
pub fn on<R: Send>(thread: usize, run: impl FnOnce() -> R + Send) -> R {
    let Some(other) = thread.checked_sub(1) else {
        return run();
    };
    let (mut run, mut result) = (Some(run), None);
    let job: &mut dyn FnMut() = &mut || result = run.take().map(|run| run());
    // SAFETY: only the lifetime changes, and the job is done when the lock is free again.
    let job = Job(unsafe { std::mem::transmute(job) });
    static START: Once = Once::new();
    START.call_once(|| {
        JOBS.iter()
            .for_each(|it| _ = std::thread::spawn(|| work(it)))
    });
    let (mut slot, changed) = (JOBS[other].0.lock().unwrap(), &JOBS[other].1);
    *slot = Some(job);
    changed.notify_one();
    drop(changed.wait_while(slot, |it| it.is_some()));
    result.unwrap()
}
