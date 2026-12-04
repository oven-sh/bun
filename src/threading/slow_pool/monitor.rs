//! The thread that finds blocked jobs, like Go's `sysmon`, and asks the OS what it can spare. It sleeps unless jobs wait.

use core::sync::atomic::Ordering;
use core::time::Duration;
use std::sync::Arc;
use std::time::Instant;

use bun_sys::thread_probe::{Activity, Progress};

use super::{LONGEST_PAUSE, Monitor, NextSurvey, SlowPool, Worker};
use crate::Futex;

/// The shortest time between two looks of Go's `sysmon`.
const SHORTEST_PAUSE: Duration = Duration::from_micros(20);

/// How many looks in a row have found nothing.
struct IdleLooks(u32);

impl IdleLooks {
    /// As Go's `sysmon`, which doubles it after this many.
    fn next_pause(&mut self) -> Duration {
        const BEFORE_BACKOFF: u32 = 50;
        self.0 = self.0.saturating_add(1);
        match self.0.checked_sub(BEFORE_BACKOFF) {
            Some(doublings) => {
                (SHORTEST_PAUSE.saturating_mul(1 << doublings.min(31))).min(LONGEST_PAUSE)
            }
            None => Duration::ZERO,
        }
    }
}

struct Sample {
    worker: Arc<Worker>,
    jobs_done: u64,
    progress: Progress,
    since: Instant,
}

impl Sample {
    fn new(worker: Arc<Worker>) -> Sample {
        Sample {
            jobs_done: worker.jobs_done.load(Ordering::Relaxed),
            progress: worker.probe.progress(),
            since: Instant::now(),
            worker,
        }
    }

    fn is_of_current_job(&self) -> bool {
        self.worker.jobs_done.load(Ordering::Relaxed) == self.jobs_done
    }

    fn activity(&self) -> Activity {
        if !self.is_of_current_job() {
            return Activity::Running;
        }
        match self.worker.probe.activity_since(self.progress) {
            Activity::Unclear if self.since.elapsed() >= LONGEST_PAUSE => Activity::Waiting,
            activity => activity,
        }
    }
}

impl SlowPool {
    #[cold]
    pub(super) fn start_monitor(self: &Arc<Self>) {
        const STACK_SIZE: usize = if cfg!(bun_asan) { 8 } else { 1 } * 256 * 1024;
        let pool = Arc::clone(self);
        if (self.os.spawn(STACK_SIZE, Box::new(move || pool.monitor()))).is_err() {
            self.state.lock().monitor = Monitor::Missing;
        }
    }

    pub(super) fn call_monitor(&self) {
        self.monitor_call.fetch_add(1, Ordering::Release);
        Futex::wake(&self.monitor_call, 1);
    }

    fn monitor(self: &Arc<Self>) {
        self.os.begin_thread(bun_core::zstr!("Bun Monitor"));
        let mut idle_looks = IdleLooks(0);
        let mut unclear = Vec::new();
        loop {
            let call = self.monitor_call.load(Ordering::Acquire);
            let mut state = self.state.lock();
            if !state.needs_monitor() {
                if state.threads == 0 {
                    state.monitor = Monitor::Missing;
                    return;
                }
                state.monitor = Monitor::Asleep;
                drop(state);
                unclear.clear();
                let start = Instant::now();
                Futex::wait_forever(&self.monitor_call, call);
                if start.elapsed() >= LONGEST_PAUSE {
                    idle_looks = IdleLooks(0);
                }
                continue;
            }
            state.monitor = Monitor::Awake;
            if state.waits_for_room()
                && !state.survey.is_fresh()
                && state.survey.next != NextSurvey::UnderWay
            {
                self.survey(state);
                continue;
            }
            let in_the_way = (state.watched.iter()).filter(|it| state.has_jobs(it.1));
            let workers: Vec<_> = in_the_way.map(|it| Arc::clone(&it.0)).collect();
            drop(state);

            let pause = if workers.is_empty() {
                LONGEST_PAUSE
            } else if self.look_at(workers, &mut unclear) {
                idle_looks = IdleLooks(0);
                continue;
            } else {
                idle_looks.next_pause()
            };
            if !pause.is_zero() {
                let _ = Futex::wait(&self.monitor_call, call, Some(pause.as_nanos() as u64));
            }
        }
    }

    /// Returns whether one of them is blocked. `unclear` is kept from one look to the next.
    fn look_at(self: &Arc<Self>, workers: Vec<Arc<Worker>>, unclear: &mut Vec<Sample>) -> bool {
        let mut earlier = core::mem::take(unclear);
        let sample = |worker| {
            let index = (earlier.iter()).position(|it| Arc::ptr_eq(&it.worker, &worker));
            index.map_or_else(|| Sample::new(worker), |index| earlier.swap_remove(index))
        };
        let samples: Vec<_> = workers.into_iter().map(sample).collect();
        std::thread::sleep(SHORTEST_PAUSE);

        let mut blocked = Vec::new();
        for sample in samples {
            match sample.activity() {
                Activity::Running => {}
                Activity::Waiting => blocked.push(sample),
                Activity::Unclear => unclear.push(sample),
            }
        }
        if blocked.is_empty() {
            return false;
        }
        let mut state = self.state.lock();
        for sample in blocked {
            if sample.is_of_current_job() && state.unwatch(&sample.worker) {
                state.blocked += 1;
            }
        }
        match state.survey.mounts {
            None if state.blocked > 0 => self.survey(state),
            _ => self.recruit(state),
        }
        true
    }
}
