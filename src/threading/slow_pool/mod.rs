//! The pool for work that takes long or can block. It has as many threads as its jobs need and the OS can spare.

mod monitor;
mod os;
mod place;
#[cfg(test)]
mod tests;

use core::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use core::time::Duration;
use std::collections::{BTreeMap, VecDeque};
use std::sync::Arc;
use std::time::Instant;

use bun_sys::mounts::MountTable;

use crate::Futex;
use crate::guarded::{GuardedBy, GuardedLock};
use crate::mutex::SpinningMutex;
use crate::thread_pool::{self, Task};
use crate::work_pool::{Kind, Work, WorkOf};
use os::{Os, Probe};
use place::Place;

pub(crate) struct Limits {
    pub(crate) cores: usize,
    pub(crate) source_readers: usize,
    /// Jobs that wait for the same mount, descriptor or resolver.
    pub(crate) waiters: usize,
    pub(crate) idle_timeout: Duration,
}

/// The longest time between two looks of Go's `sysmon`. Miri's clock counts 5 us for each basic block.
const LONGEST_PAUSE: Duration = Duration::from_millis(if cfg!(miri) { 1000 } else { 10 });

pub(crate) struct SlowPool {
    os: Box<dyn Os>,
    limits: Limits,
    state: GuardedBy<State, SpinningMutex>,
    /// Changes when the monitor has to look.
    monitor_call: AtomicU32,
}

type Locked<'a> = GuardedLock<'a, State, SpinningMutex>;

struct Job {
    task: *mut Task,
    work_of: WorkOf,
}

// SAFETY: the contract of `SlowPool::schedule`.
unsafe impl Send for Job {}

/// An index into `State::lanes`.
#[derive(Clone, Copy, PartialEq)]
pub(crate) struct LaneId(usize);

impl LaneId {
    const FILES: LaneId = LaneId(Kind::ALL.len());
    const SOURCES: LaneId = LaneId(Kind::ALL.len() + 1);
    const COUNT: usize = Kind::ALL.len() + 2;
    const THAT_ONLY_WAIT: [LaneId; 3] = [
        LaneId(Kind::Pipe as usize),
        LaneId(Kind::AddressLookup as usize),
        LaneId(Kind::NameLookup as usize),
    ];

    pub(crate) fn of(work: &Work<'_>) -> Option<LaneId> {
        match work {
            Work::Fast => None,
            Work::File(_) | Work::Files(..) => Some(LaneId::FILES),
            Work::Source(_) => Some(LaneId::SOURCES),
            Work::Slow(kind) => Some(LaneId(*kind as usize)),
        }
    }

    fn only_waits(self) -> bool {
        LaneId::THAT_ONLY_WAIT.contains(&self)
    }

    /// Whether only the jobs that aren't blocked count towards the limit.
    fn is_watched(self) -> bool {
        self.0 >= LaneId::FILES.0
    }
}

/// What a lane wants another thread for, the most urgent first.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Need {
    /// It gets one even if the OS has none to spare.
    OnlyThread,
    Progress,
    Speed,
}

struct Lane {
    queue: VecDeque<Job>,
    running: usize,
    limit: usize,
}

/// The jobs for one [`Place`]. Those that run take the parked ones when they finish.
#[derive(Default)]
struct Line {
    running: usize,
    parked: VecDeque<(Job, LaneId)>,
}

struct Worker {
    is_called: AtomicU32,
    jobs_done: AtomicU64,
    probe: Box<dyn Probe>,
}

#[derive(Default, PartialEq)]
enum NextSurvey {
    #[default]
    NotNeeded,
    /// Of the monitor, or of a thread that gets to its next job first.
    AskedFor,
    UnderWay,
}

/// What the pool last found out from the OS.
#[derive(Default)]
struct Survey {
    at: Option<Instant>,
    next: NextSurvey,
    was_thread_refused: bool,
    /// The count at which the pool has as many threads as the OS has left.
    max_threads: usize,
    /// The same, when the fast pool has all of its threads.
    max_threads_for_speed: usize,
    /// Read once threads block.
    mounts: Option<Arc<MountTable>>,
}

impl Survey {
    fn is_fresh(&self) -> bool {
        self.at.is_some_and(|at| at.elapsed() < LONGEST_PAUSE)
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Monitor {
    Missing,
    Asleep,
    Awake,
}

struct State {
    lanes: [Lane; LaneId::COUNT],
    lines: BTreeMap<Place, Line>,
    /// Jobs are parked because the OS had no thread to spare.
    has_short_line: bool,
    threads: usize,
    /// The threads that have a job, blocked or not.
    busy: usize,
    /// In the order in which they went idle.
    idle: VecDeque<Arc<Worker>>,
    idle_threads_kept: usize,
    /// One thread is called at a time. It calls the next if there are more jobs.
    is_calling: bool,
    /// The threads that count as running in a watched lane.
    watched: Vec<(Arc<Worker>, LaneId)>,
    /// The threads that the monitor has taken out of `watched`.
    blocked: usize,
    survey: Survey,
    monitor: Monitor,
}

impl State {
    fn has_jobs(&self, lane: LaneId) -> bool {
        !self.lanes[lane.0].queue.is_empty()
    }

    fn is_full(&self, lane: LaneId) -> bool {
        self.lanes[lane.0].running >= self.lanes[lane.0].limit
    }

    fn need_of(&self, lane: LaneId) -> Need {
        match self.lanes[lane.0].running {
            0 if !lane.is_watched() => Need::OnlyThread,
            0 => Need::Progress,
            _ if lane.only_waits() => Need::Progress,
            _ => Need::Speed,
        }
    }

    fn may_start_thread(&self, lane: LaneId, cores: usize) -> bool {
        let max_threads = match self.need_of(lane) {
            Need::OnlyThread => return true,
            Need::Progress => self.survey.max_threads,
            Need::Speed => self.survey.max_threads_for_speed,
        };
        let can_be_old = self.threads < cores && !self.survey.was_thread_refused;
        self.threads == 0 || self.threads < max_threads && (can_be_old || self.survey.is_fresh())
    }

    /// Jobs that wait for the same thing leave as many threads as they take.
    fn room_for_waiters(&self) -> usize {
        (self.survey.max_threads.saturating_sub(self.busy)).max(1)
    }

    fn lacks_room(&self, lane: LaneId) -> bool {
        lane.only_waits() && self.lanes[lane.0].running >= self.room_for_waiters()
    }

    fn next_lane(&self) -> Option<LaneId> {
        let can_run =
            |&lane: &LaneId| self.has_jobs(lane) && !self.is_full(lane) && !self.lacks_room(lane);
        let lanes = (0..LaneId::COUNT).map(LaneId).filter(can_run);
        lanes.min_by_key(|&lane| (self.need_of(lane), self.lanes[lane.0].running))
    }

    /// The lane of a job that may run, and has no thread.
    fn lane_without_thread(&self) -> Option<LaneId> {
        match self.is_calling {
            true => None,
            false => self.next_lane(),
        }
    }

    fn needs_monitor(&self) -> bool {
        let is_held_up = |lane| self.has_jobs(lane) && self.is_full(lane);
        is_held_up(LaneId::FILES) || is_held_up(LaneId::SOURCES) || self.waits_for_room()
    }

    fn waits_for_room(&self) -> bool {
        let is_short = |lane| self.has_jobs(lane) && !self.is_full(lane) && self.lacks_room(lane);
        self.has_short_line
            || LaneId::THAT_ONLY_WAIT.into_iter().any(is_short)
            || self.lane_without_thread().is_some()
    }

    fn lengthen_short_lines(&mut self, waiters: usize) {
        let max_running = self.room_for_waiters().min(waiters);
        self.has_short_line = false;
        for line in self.lines.values_mut() {
            let room = max_running.saturating_sub(line.running);
            for (job, lane) in line.parked.drain(..room.min(line.parked.len())).rev() {
                self.lanes[lane.0].queue.push_front(job);
            }
            self.has_short_line |= !line.parked.is_empty() && line.running + room < waiters;
        }
    }

    /// Those that are kept take turns, and the others time out.
    fn take_idle_thread(&mut self) -> Option<Arc<Worker>> {
        let extra = self.idle.len().saturating_sub(self.idle_threads_kept);
        self.idle.remove(extra)
    }

    fn take(&mut self, lane: LaneId, worker: &Arc<Worker>) -> Job {
        if lane.is_watched() {
            self.watched.push((Arc::clone(worker), lane));
        }
        self.lanes[lane.0].running += 1;
        self.busy += 1;
        (self.lanes[lane.0].queue.pop_front()).expect("`next_lane` checks")
    }

    /// Returns whether `worker` was watched.
    fn unwatch(&mut self, worker: &Arc<Worker>) -> bool {
        let index = (self.watched.iter()).position(|it| Arc::ptr_eq(&it.0, worker));
        index
            .map(|index| self.watched.swap_remove(index).1)
            .inspect(|lane| self.lanes[lane.0].running -= 1)
            .is_some()
    }

    fn finish(&mut self, lane: LaneId, worker: &Arc<Worker>) {
        self.busy -= 1;
        if !lane.is_watched() {
            self.lanes[lane.0].running -= 1;
        } else if !self.unwatch(worker) {
            self.blocked -= 1;
        }
    }
}

impl Worker {
    fn call(&self) {
        self.is_called.store(1, Ordering::Release);
        Futex::wake(&self.is_called, 1);
    }

    /// Returns whether it was.
    fn wait_to_be_called(&self, timeout: Option<Duration>) -> bool {
        let timeout = timeout.map(|it| it.as_nanos() as u64);
        while self.is_called.load(Ordering::Acquire) == 0 {
            if Futex::wait(&self.is_called, 0, timeout).is_err() {
                return false;
            }
        }
        true
    }

    fn run(&self, Job { task, .. }: Job) {
        // SAFETY: the contract of `SlowPool::schedule`. A `Job` is run once.
        unsafe { ((*task).callback)(task) };
        self.jobs_done.fetch_add(1, Ordering::Relaxed);
    }
}

#[derive(Clone, Copy)]
pub struct Counts {
    pub threads: usize,
    pub idle: usize,
    pub blocked: usize,
    pub parked: usize,
}

impl SlowPool {
    pub(crate) fn new(limits: Limits) -> Arc<SlowPool> {
        SlowPool::new_on(limits, Box::new(os::System))
    }

    fn new_on(limits: Limits, os: Box<dyn Os>) -> Arc<SlowPool> {
        let lane = |index| Lane {
            queue: VecDeque::new(),
            running: 0,
            limit: match Kind::ALL.get(index) {
                Some(Kind::Pipe) => usize::MAX,
                Some(Kind::AddressLookup | Kind::NameLookup) => limits.waiters,
                _ if LaneId(index) == LaneId::SOURCES => limits.source_readers,
                _ => limits.cores,
            },
        };
        Arc::new(SlowPool {
            state: GuardedBy::init(State {
                lanes: core::array::from_fn(lane),
                lines: BTreeMap::new(),
                has_short_line: false,
                threads: 0,
                busy: 0,
                idle: VecDeque::new(),
                idle_threads_kept: limits.cores,
                is_calling: false,
                watched: Vec::new(),
                blocked: 0,
                survey: Survey::default(),
                monitor: Monitor::Missing,
            }),
            monitor_call: AtomicU32::new(0),
            limits,
            os,
        })
    }

    /// SAFETY: as [`WorkPool::schedule`](crate::WorkPool::schedule).
    pub(crate) unsafe fn schedule(
        self: &Arc<Self>,
        lane: LaneId,
        task: *mut Task,
        work_of: WorkOf,
    ) {
        let mut state = self.state.lock();
        // On Linux a survey opens files, and the caller could see their descriptors come and go on another thread.
        if state.survey.at.is_none()
            && state.survey.next == NextSurvey::NotNeeded
            && (state.busy > 0 || state.next_lane().is_some())
        {
            self.survey(state);
            state = self.state.lock();
        }
        state.lanes[lane.0].queue.push_back(Job { task, work_of });
        self.recruit(state);
    }

    pub(crate) fn warm(self: &Arc<Self>, threads: usize) {
        for _ in 0..threads {
            let mut state = self.state.lock();
            if state.threads >= threads {
                return;
            }
            state.threads += 1;
            state.is_calling = true;
            drop(state);
            self.start_worker();
        }
    }

    pub(crate) fn counts(&self) -> Counts {
        let state = self.state.lock();
        Counts {
            threads: state.threads,
            idle: state.idle.len(),
            blocked: state.blocked,
            parked: state.lines.values().map(|line| line.parked.len()).sum(),
        }
    }

    pub(crate) fn hold_file_jobs(self: &Arc<Self>, is_held: bool) {
        let mut state = self.state.lock();
        state.lanes[LaneId::FILES.0].limit = if is_held { 0 } else { self.limits.cores };
        self.recruit(state);
    }

    /// Follows every change that can leave a job waiting.
    fn recruit(self: &Arc<Self>, mut state: Locked<'_>) {
        let (mut called, mut starts_thread, mut asks_for_survey) = (None, false, false);
        if let Some(lane) = state.lane_without_thread() {
            called = state.take_idle_thread();
            if called.is_none() {
                let is_fresh = state.survey.is_fresh();
                starts_thread = !(is_fresh && state.survey.was_thread_refused)
                    && state.may_start_thread(lane, self.limits.cores);
                asks_for_survey =
                    !starts_thread && !is_fresh && state.survey.next == NextSurvey::NotNeeded;
            }
            state.threads += usize::from(starts_thread);
            state.is_calling = called.is_some() || starts_thread;
        }
        if asks_for_survey {
            state.survey.next = NextSurvey::AskedFor;
        }
        let monitor = state.monitor;
        let wakes_monitor = monitor != Monitor::Awake && state.needs_monitor();
        if wakes_monitor {
            state.monitor = Monitor::Awake;
        }
        drop(state);

        if let Some(worker) = called {
            worker.call();
        } else if starts_thread {
            self.start_worker();
        }
        if wakes_monitor && monitor == Monitor::Missing {
            self.start_monitor();
        } else if wakes_monitor || asks_for_survey {
            self.call_monitor();
        }
    }

    #[cold]
    fn survey(self: &Arc<Self>, mut state: Locked<'_>) {
        state.survey.next = NextSurvey::UnderWay;
        let (threads, needs_mounts) = (state.threads, state.blocked > 0);
        drop(state);

        let spoken_for = self.os.threads_spoken_for();
        let left = (self.os).headroom(threads + spoken_for + 2 * self.limits.waiters);
        let max_with_descriptors = (left.descriptors as usize).midpoint(threads);
        let max_threads = |reserved| {
            let left = (left.threads as usize).saturating_sub(reserved);
            (left.midpoint(threads)).min(max_with_descriptors.max(self.limits.cores))
        };
        let mounts = needs_mounts.then(|| Arc::new(self.os.mounts()));
        let mut state = self.state.lock();
        state.survey = Survey {
            at: Some(Instant::now()),
            max_threads: max_threads(0),
            max_threads_for_speed: max_threads(spoken_for),
            mounts: mounts.or_else(|| state.survey.mounts.take()),
            ..Survey::default()
        };
        if state.has_short_line {
            state.lengthen_short_lines(self.limits.waiters);
        }
        self.recruit(state);
    }

    #[cold]
    fn start_worker(self: &Arc<Self>) {
        let pool = Arc::clone(self);
        let stack_size = thread_pool::POOL_THREAD_STACK_SIZE as usize;
        let Err(err) = self.os.spawn(stack_size, Box::new(move || pool.work())) else {
            return;
        };
        let mut state = self.state.lock();
        state.threads -= 1;
        state.is_calling = false;
        if state.next_lane().is_none() {
            return;
        }
        state.survey.at = Some(Instant::now());
        state.survey.was_thread_refused = true;
        if state.threads == 0 {
            thread_pool::note_no_thread(&err);
        }
        self.recruit(state);
    }

    fn work(self: &Arc<Self>) {
        self.os.begin_thread(bun_core::zstr!("Bun Slow Pool"));
        let worker = &Arc::new(Worker {
            is_called: AtomicU32::new(0),
            jobs_done: AtomicU64::new(0),
            probe: self.os.probe_current_thread(),
        });
        loop {
            let mut state = self.state.lock();
            state.is_calling = false;
            while let Some(lane) = state.next_lane() {
                let job = state.take(lane, worker);
                let has_lines = lane.is_watched() && state.blocked >= self.limits.cores;
                let mounts = has_lines.then(|| state.survey.mounts.clone()).flatten();
                match state.survey.next {
                    NextSurvey::AskedFor => self.survey(state),
                    _ => self.recruit(state),
                }
                state = match mounts {
                    Some(mounts) => self.run_in_line(job, lane, &mounts, worker),
                    None => {
                        worker.run(job);
                        self.state.lock()
                    }
                };
                state.finish(lane, worker);
            }
            worker.is_called.store(0, Ordering::Relaxed);
            state.idle.push_back(Arc::clone(worker));
            self.recruit(state);
            bun_core::Output::flush();
            if !worker.wait_to_be_called(Some(self.limits.idle_timeout)) {
                if self.retire(worker) {
                    return;
                }
                self.os.while_idle(&|| _ = worker.wait_to_be_called(None));
            }
        }
    }

    fn run_in_line(
        &self,
        job: Job,
        lane: LaneId,
        mounts: &MountTable,
        worker: &Worker,
    ) -> Locked<'_> {
        // SAFETY: the contract of `SlowPool::schedule`. The job has not run.
        let place = Place::of(&unsafe { (job.work_of)(job.task) }, mounts);
        let mut state = self.state.lock();
        let max_running = state.room_for_waiters().min(self.limits.waiters);
        let line = state.lines.entry(place).or_default();
        if line.running >= max_running {
            line.parked.push_back((job, lane));
            state.has_short_line |= max_running < self.limits.waiters;
            return state;
        }
        line.running += 1;
        let mut next = Some(job);
        while let Some(job) = next {
            drop(state);
            worker.run(job);
            state = self.state.lock();
            let line = state.lines.get_mut(&place).expect("a job is running");
            next = line.parked.pop_front().map(|it| it.0);
            line.running -= usize::from(next.is_none());
            if line.running == 0 {
                state.lines.remove(&place);
            }
        }
        state
    }

    /// Returns whether the thread has to end.
    fn retire(&self, worker: &Arc<Worker>) -> bool {
        let mut state = self.state.lock();
        for lane in &mut state.lanes {
            lane.queue.shrink_to_fit();
        }
        if state.idle.len() <= state.idle_threads_kept {
            return false;
        }
        let Some(index) = (state.idle.iter()).position(|it| Arc::ptr_eq(it, worker)) else {
            return false;
        };
        state.idle.remove(index);
        state.threads -= 1;
        if state.threads == 0 {
            self.call_monitor();
        }
        true
    }
}
