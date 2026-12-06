use core::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering::SeqCst};
use std::thread::{JoinHandle, ThreadId};

use bun_core::ZStr;
use bun_sys::Fd;
use bun_sys::headroom::Headroom;
use bun_sys::thread_probe::{Activity, Progress};

use super::*;
use crate::Guarded;
use crate::work_pool::{IntrusiveWorkTask as _, OwnedTask, Target};

const CORES: usize = 2;
const WAITERS: usize = 6;
const MANY: usize = 30;
/// With those that began before the pool had lines.
const LINE_AT_MOST: usize = WAITERS + 2 * CORES;

const HEALTHY: Work<'static> = Work::File(Target::Path(b"/healthy"));
const DEAD: Work<'static> = Work::File(Target::Path(dead(b"/dead/file", b"d:\\file")));

/// A path that isn't on the volume of `HEALTHY`.
const fn dead(posix: &'static [u8], windows: &'static [u8]) -> &'static [u8] {
    if cfg!(windows) { windows } else { posix }
}

struct ThreadState {
    progress: AtomicU64,
    activity: Guarded<Activity>,
}

std::thread_local! {
    static OWN_STATE: Arc<ThreadState> = Arc::new(ThreadState {
        progress: AtomicU64::new(0),
        activity: Guarded::new(Activity::Running),
    });
}

impl Probe for Arc<ThreadState> {
    fn progress(&self) -> Progress {
        Progress(self.progress.load(SeqCst))
    }

    fn activity_since(&self, earlier: Progress) -> Activity {
        let activity = *self.activity.lock();
        match self.progress() == earlier {
            true => activity,
            false => Activity::Running,
        }
    }
}

#[derive(Default)]
struct Gate {
    is_open: AtomicU32,
    waiting: AtomicUsize,
    most_waiting: AtomicUsize,
}

impl Gate {
    /// The kernel would say that the thread is doing `activity` meanwhile.
    fn pass_as(&self, activity: Activity) {
        let state = OWN_STATE.with(Arc::clone);
        (self.most_waiting).fetch_max(self.waiting.fetch_add(1, SeqCst) + 1, SeqCst);
        *state.activity.lock() = activity;
        while self.is_open.load(SeqCst) == 0 {
            Futex::wait_forever(&self.is_open, 0);
        }
        state.progress.fetch_add(1, SeqCst);
        *state.activity.lock() = Activity::Running;
        self.waiting.fetch_sub(1, SeqCst);
    }

    fn open(&self) {
        self.is_open.store(1, SeqCst);
        Futex::wake(&self.is_open, u32::MAX);
    }

    fn waiting(&self) -> usize {
        self.waiting.load(SeqCst)
    }
}

struct World {
    handles: Guarded<Vec<JoinHandle<()>>>,
    threads: AtomicUsize,
    /// The OS refuses more.
    max_threads: AtomicUsize,
    shows_max_threads: AtomicBool,
    descriptors_left: AtomicU64,
    threads_spoken_for: AtomicUsize,
    refusals: AtomicUsize,
    surveys: AtomicUsize,
    surveyors: Guarded<Vec<ThreadId>>,
}

impl Os for Arc<World> {
    fn spawn(&self, _: usize, run: Box<dyn FnOnce() + Send>) -> std::io::Result<()> {
        let mut handles = self.handles.lock();
        if self.threads.load(SeqCst) >= self.max_threads.load(SeqCst) {
            self.refusals.fetch_add(1, SeqCst);
            return Err(std::io::ErrorKind::WouldBlock.into());
        }
        self.threads.fetch_add(1, SeqCst);
        let world = Arc::clone(self);
        handles.push(std::thread::Builder::new().spawn(move || {
            run();
            world.threads.fetch_sub(1, SeqCst);
        })?);
        Ok(())
    }

    fn begin_thread(&self, _: &ZStr) {}

    fn while_idle(&self, sleep: &dyn Fn()) {
        sleep();
    }

    fn probe_current_thread(&self) -> Box<dyn Probe> {
        Box::new(OWN_STATE.with(Arc::clone))
    }

    fn headroom(&self, _: usize) -> Headroom {
        self.surveys.fetch_add(1, SeqCst);
        self.surveyors.lock().push(std::thread::current().id());
        let left = (self.max_threads.load(SeqCst)).saturating_sub(self.threads.load(SeqCst));
        Headroom {
            threads: match self.shows_max_threads.load(SeqCst) {
                true => left as u64,
                false => u64::MAX,
            },
            descriptors: self.descriptors_left.load(SeqCst),
        }
    }

    fn threads_spoken_for(&self) -> usize {
        self.threads_spoken_for.load(SeqCst)
    }

    fn mounts(&self) -> MountTable {
        MountTable::new([&b"/"[..], b"/dead", b"/dead2"].map(Box::from))
    }
}

struct TestJob {
    task: Task,
    work: Work<'static>,
    run: Box<dyn FnOnce() + Send>,
}

crate::intrusive_work_task!(TestJob, task);

impl OwnedTask for TestJob {
    fn run(self: Box<Self>) {
        (self.run)();
    }
}

fn schedule_on(pool: &Arc<SlowPool>, work: Work<'static>, run: impl FnOnce() + Send + 'static) {
    let job = Box::into_raw(Box::new(TestJob {
        task: Task {
            node: Default::default(),
            callback: TestJob::__callback,
        },
        work,
        run: Box::new(run),
    }));
    // SAFETY: `__callback` takes the box back.
    unsafe {
        pool.schedule(LaneId::of(&work).unwrap(), &raw mut (*job).task, |task| {
            (*TestJob::from_task_ptr(task)).work
        });
    }
}

#[track_caller]
fn wait_until(what: &str, is_true: impl Fn() -> bool) {
    let start = Instant::now();
    while !is_true() {
        assert!(start.elapsed() < 6000 * LONGEST_PAUSE, "{what}");
        std::thread::sleep(LONGEST_PAUSE / 100);
    }
}

struct Fixture {
    pool: Arc<SlowPool>,
    world: Arc<World>,
    gate: Arc<Gate>,
    scheduled: AtomicUsize,
    done: Arc<AtomicUsize>,
}

impl Fixture {
    fn new() -> Fixture {
        let world = Arc::new(World {
            handles: Guarded::new(Vec::new()),
            threads: AtomicUsize::new(0),
            max_threads: AtomicUsize::new(usize::MAX),
            shows_max_threads: AtomicBool::new(true),
            descriptors_left: AtomicU64::new(u64::MAX),
            threads_spoken_for: AtomicUsize::new(0),
            refusals: AtomicUsize::new(0),
            surveys: AtomicUsize::new(0),
            surveyors: Guarded::new(Vec::new()),
        });
        let limits = Limits {
            cores: CORES,
            source_readers: 1,
            waiters: WAITERS,
            idle_timeout: LONGEST_PAUSE / 2,
        };
        Fixture {
            pool: SlowPool::new_on(limits, Box::new(Arc::clone(&world))),
            world,
            gate: Arc::default(),
            scheduled: AtomicUsize::new(0),
            done: Arc::default(),
        }
    }

    fn schedule(&self, work: Work<'static>, run: impl FnOnce() + Send + 'static) {
        self.scheduled.fetch_add(1, SeqCst);
        let done = Arc::clone(&self.done);
        schedule_on(&self.pool, work, move || {
            run();
            done.fetch_add(1, SeqCst);
        });
    }

    fn schedule_at_gate(&self, count: usize, work: Work<'static>, activity: Activity) {
        for _ in 0..count {
            let gate = Arc::clone(&self.gate);
            self.schedule(work, move || gate.pass_as(activity));
        }
    }

    #[track_caller]
    fn run_now(&self, work: Work<'static>) {
        let has_run = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&has_run);
        self.schedule(work, move || flag.store(true, SeqCst));
        wait_until("it runs", || has_run.load(SeqCst));
    }

    #[track_caller]
    fn wait_for_waiting(&self, count: usize) {
        wait_until("they get to the gate", || self.gate.waiting() == count);
    }

    #[track_caller]
    fn wait_for_waiting_or_parked(&self, count: usize) {
        wait_until("they get to the gate or are parked", || {
            self.gate.waiting() + self.pool.counts().parked == count
        });
    }

    #[track_caller]
    fn wait_for_surveys(&self, count: usize) {
        let before = self.world.surveys.load(SeqCst);
        wait_until("the monitor asks the OS", || {
            self.world.surveys.load(SeqCst) >= before + count
        });
    }

    #[track_caller]
    fn finish(&self) {
        self.gate.open();
        wait_until("every job ends", || {
            self.done.load(SeqCst) == self.scheduled.load(SeqCst)
        });
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        if std::thread::panicking() {
            return;
        }
        self.finish();
        wait_until("every thread is idle", || {
            let state = self.pool.state.lock();
            state.idle.len() == state.threads
        });
        let mut state = self.pool.state.lock();
        assert!(state.lines.is_empty() && state.watched.is_empty());
        assert!(state.lanes.iter().all(|lane| lane.running == 0));
        assert_eq!((state.busy, state.blocked), (0, 0));
        state.idle_threads_kept = 0;
        state.idle.drain(..).for_each(|worker| worker.call());
        drop(state);
        wait_until("every thread ends", || self.world.threads.load(SeqCst) == 0);
        for handle in self.world.handles.lock().drain(..) {
            handle.join().unwrap();
        }
    }
}

#[test]
fn a_blocked_thread_is_replaced() {
    for activity in [Activity::Waiting, Activity::Unclear] {
        let fixture = Fixture::new();
        fixture.schedule_at_gate(WAITERS, HEALTHY, activity);
        fixture.wait_for_waiting(WAITERS);
        fixture.run_now(Work::File(Target::Fd(Fd::from_native(10))));
    }
}

#[test]
fn a_busy_thread_is_not_replaced() {
    let fixture = Fixture::new();
    fixture.schedule_at_gate(MANY, HEALTHY, Activity::Running);
    fixture.wait_for_waiting(CORES);
    fixture.schedule_at_gate(2, Work::Source(b"/source"), Activity::Waiting);
    fixture.wait_for_waiting(CORES + 2);
    fixture.run_now(Work::Source(b"/source"));
    assert_eq!(fixture.gate.waiting(), CORES + 2);
}

#[test]
fn sources_have_a_limit_of_their_own() {
    let fixture = Fixture::new();
    fixture.schedule_at_gate(MANY, Work::Source(b"/source"), Activity::Running);
    fixture.wait_for_waiting(1);
    fixture.run_now(HEALTHY);
    fixture.finish();
    assert_eq!(fixture.gate.most_waiting.load(SeqCst), 1);
}

#[test]
fn each_kind_has_its_limit() {
    for kind in Kind::ALL {
        let limit = match kind {
            Kind::Pipe => MANY,
            Kind::AddressLookup | Kind::NameLookup => WAITERS,
            _ => CORES,
        };
        let fixture = Fixture::new();
        fixture.schedule_at_gate(MANY, Work::Slow(kind), Activity::Waiting);
        fixture.wait_for_waiting(limit);
        fixture.run_now(HEALTHY);
        for other in Kind::ALL {
            if other as usize != kind as usize {
                fixture.run_now(Work::Slow(other));
            }
        }
        fixture.finish();
        assert_eq!(fixture.gate.most_waiting.load(SeqCst), limit);
    }
}

#[test]
fn jobs_start_in_order() {
    let fixture = Fixture::new();
    let order = Arc::new(Guarded::new(Vec::new()));
    for index in 0..MANY {
        let order = Arc::clone(&order);
        fixture.schedule(Work::Source(b"/source"), move || order.lock().push(index));
    }
    fixture.finish();
    assert!(order.lock().is_sorted());
}

#[test]
fn a_place_that_does_not_answer_gets_a_line() {
    let places = [
        DEAD,
        Work::File(Target::Path(dead(b"/healthy/../dead", b"D:/a/../b"))),
        Work::File(Target::PathIn(dead(b"/dead", b"d:\\"), b"file")),
        Work::File(Target::PathIn(
            b"/healthy",
            dead(b"/dead/file", b"d:\\file"),
        )),
        Work::File(Target::Fd(Fd::from_native(11))),
        Work::File(Target::PathAt(Fd::from_native(11), b"file")),
        Work::File(Target::PathAt(
            Fd::from_native(10),
            dead(b"/dead/a", b"d:\\a"),
        )),
        Work::File(Target::Many),
        Work::Files(Target::Path(b"/healthy"), Target::Fd(Fd::from_native(11))),
        Work::Source(dead(b"/dead/file", b"d:\\file")),
    ];
    for work in places {
        let fixture = Fixture::new();
        fixture.schedule_at_gate(MANY, work, Activity::Waiting);
        fixture.wait_for_waiting_or_parked(MANY);
        assert!((WAITERS..=LINE_AT_MOST).contains(&fixture.gate.waiting()));
        fixture.run_now(HEALTHY);
        fixture.run_now(Work::File(Target::Fd(Fd::from_native(10))));
        fixture.run_now(Work::Source(b"/source"));
    }
}

#[test]
fn each_place_has_a_line_of_its_own() {
    let fixture = Fixture::new();
    fixture.schedule_at_gate(MANY, DEAD, Activity::Waiting);
    fixture.wait_for_waiting_or_parked(MANY);
    let waiting = fixture.gate.waiting();
    let other = Work::File(Target::Path(dead(b"/dead2/file", b"\\\\server\\share\\a")));
    fixture.schedule_at_gate(MANY, other, Activity::Waiting);
    fixture.wait_for_waiting_or_parked(2 * MANY);
    assert_eq!(fixture.gate.waiting(), waiting + WAITERS);
}

#[test]
fn the_spellings_of_a_place_share_its_line() {
    let fixture = Fixture::new();
    fixture.schedule_at_gate(MANY, DEAD, Activity::Waiting);
    fixture.wait_for_waiting_or_parked(MANY);
    let waiting = fixture.gate.waiting();
    let (a, b) = (
        dead(b"/dead/a", b"D:\\a"),
        dead(b"/dead/b", b"\\\\?\\d:\\b"),
    );
    let same = [
        Work::Files(Target::Path(a), Target::Path(b)),
        Work::Source(b),
    ];
    for work in same {
        fixture.schedule_at_gate(1, work, Activity::Waiting);
    }
    fixture.wait_for_waiting_or_parked(MANY + same.len());
    assert_eq!(fixture.gate.waiting(), waiting);
}

#[test]
fn extra_threads_end() {
    let fixture = Fixture::new();
    fixture.schedule_at_gate(MANY, Work::Slow(Kind::Pipe), Activity::Waiting);
    fixture.wait_for_waiting(MANY);
    fixture.finish();
    wait_until("they end", || fixture.pool.counts().threads == CORES);
    fixture.run_now(HEALTHY);
    assert_eq!(fixture.pool.counts().threads, CORES);
}

#[test]
fn extra_threads_end_while_jobs_keep_coming() {
    let fixture = Fixture::new();
    fixture.schedule_at_gate(MANY, Work::Slow(Kind::Pipe), Activity::Waiting);
    fixture.wait_for_waiting(MANY);
    fixture.finish();
    wait_until("they end", || {
        fixture.run_now(HEALTHY);
        fixture.pool.counts().threads <= 2 * CORES
    });
}

#[test]
fn blocked_threads_are_not_among_those_that_are_kept() {
    let fixture = Fixture::new();
    fixture.schedule_at_gate(CORES, Work::Slow(Kind::Pipe), Activity::Waiting);
    fixture.wait_for_waiting(CORES);
    let other = Arc::new(Gate::default());
    for _ in 0..WAITERS {
        let other = Arc::clone(&other);
        let work = Work::Slow(Kind::NameLookup);
        fixture.schedule(work, move || other.pass_as(Activity::Waiting));
    }
    wait_until("they block", || other.waiting() == WAITERS);
    other.open();
    wait_until("some end", || fixture.pool.counts().threads == 2 * CORES);
    assert_eq!(fixture.pool.counts().idle, CORES);
}

#[test]
fn a_pool_with_a_thread_to_spare_asks_the_os_nothing() {
    let fixture = Fixture::new();
    for _ in 0..MANY {
        fixture.run_now(HEALTHY);
        wait_until("it is idle", || fixture.pool.counts().idle == 1);
    }
    assert_eq!(fixture.world.surveys.load(SeqCst), 0);
}

#[test]
fn up_to_a_thread_per_core_only_the_caller_asks_the_os() {
    let fixture = Fixture::new();
    fixture.world.threads_spoken_for.store(1, SeqCst);
    fixture.schedule_at_gate(MANY, HEALTHY, Activity::Running);
    fixture.wait_for_waiting(CORES);
    fixture.finish();
    assert_eq!(
        *fixture.world.surveyors.lock(),
        [std::thread::current().id()]
    );
}

#[test]
fn an_old_survey_will_do_for_a_thread_per_core() {
    let fixture = Fixture::new();
    fixture.pool.survey(fixture.pool.state.lock());
    wait_until("it gets old", || {
        !fixture.pool.state.lock().survey.is_fresh()
    });
    fixture.schedule_at_gate(CORES, HEALTHY, Activity::Running);
    fixture.wait_for_waiting(CORES);
    assert_eq!(fixture.world.surveys.load(SeqCst), 1);
}

#[test]
fn a_survey_that_reads_no_mounts_keeps_them() {
    let fixture = Fixture::new();
    fixture.pool.state.lock().survey.mounts = Some(Arc::default());
    fixture.pool.survey(fixture.pool.state.lock());
    assert!(fixture.pool.state.lock().survey.mounts.is_some());
}

#[test]
fn the_pool_leaves_as_many_threads_as_it_takes() {
    const MAX_THREADS: usize = 21;
    let fixture = Fixture::new();
    fixture.world.max_threads.store(MAX_THREADS, SeqCst);
    for fd in 0..MANY {
        let work = Work::File(Target::Fd(Fd::from_native((10 + fd) as _)));
        fixture.schedule_at_gate(1, work, Activity::Waiting);
    }
    fixture.wait_for_waiting(MAX_THREADS / 2);
    fixture.wait_for_surveys(2);
    assert_eq!(fixture.gate.waiting(), MAX_THREADS / 2);
    fixture.run_now(Work::Slow(Kind::Addon));
    fixture.world.max_threads.store(usize::MAX, SeqCst);
    fixture.wait_for_waiting(MANY);
    assert_eq!(fixture.world.refusals.load(SeqCst), 0);
}

#[test]
fn jobs_that_only_wait_leave_room_for_files() {
    const MAX_THREADS: usize = 21;
    for (kind, limit) in [
        (Kind::Pipe, MANY),
        (Kind::AddressLookup, WAITERS),
        (Kind::NameLookup, WAITERS),
    ] {
        let fixture = Fixture::new();
        fixture.world.max_threads.store(MAX_THREADS, SeqCst);
        fixture.schedule_at_gate(MANY, Work::Slow(kind), Activity::Waiting);
        fixture.wait_for_waiting(MAX_THREADS / 4);
        for _ in 0..MANY {
            fixture.run_now(HEALTHY);
            fixture.run_now(Work::Source(b"/source"));
            fixture.run_now(Work::Slow(Kind::Addon));
        }
        assert_eq!(fixture.gate.waiting(), MAX_THREADS / 4);
        fixture.world.max_threads.store(usize::MAX, SeqCst);
        fixture.wait_for_waiting(limit);
    }
}

#[test]
fn a_free_thread_goes_to_the_lane_that_has_the_fewest() {
    let fixture = Fixture::new();
    let mut state = fixture.pool.state.lock();
    state.survey.max_threads = MANY;
    let lookups = LaneId(Kind::AddressLookup as usize);
    for lane in [lookups, LaneId::FILES] {
        state.lanes[lane.0].queue.push_back(Job {
            task: core::ptr::null_mut(),
            work_of: |_| HEALTHY,
        });
    }
    state.lanes[lookups.0].running = 1;
    assert!(state.next_lane() == Some(LaneId::FILES));
    state.lanes[lookups.0].running = 0;
    state.lanes.iter_mut().for_each(|lane| lane.queue.clear());
}

#[test]
fn only_a_job_that_is_stuck_takes_a_thread_of_the_fast_pool() {
    let fixture = Fixture::new();
    fixture.world.max_threads.store(21, SeqCst);
    fixture.world.threads_spoken_for.store(21, SeqCst);
    fixture.schedule_at_gate(CORES, Work::Slow(Kind::Image), Activity::Running);
    fixture.wait_for_surveys(2);
    assert_eq!(fixture.gate.waiting(), 1);
    fixture.schedule_at_gate(2, Work::Slow(Kind::Pipe), Activity::Waiting);
    fixture.schedule_at_gate(2, HEALTHY, Activity::Waiting);
    fixture.wait_for_waiting(5);
}

#[test]
fn a_thread_per_core_needs_no_descriptors() {
    let fixture = Fixture::new();
    fixture.world.descriptors_left.store(0, SeqCst);
    fixture.schedule_at_gate(MANY, HEALTHY, Activity::Waiting);
    fixture.wait_for_waiting(CORES);
    fixture.wait_for_surveys(2);
    assert_eq!(fixture.gate.waiting(), CORES);
}

#[test]
fn a_line_leaves_as_many_threads_as_it_takes() {
    let fixture = Fixture::new();
    fixture.world.max_threads.store(21, SeqCst);
    fixture.schedule_at_gate(MANY, DEAD, Activity::Waiting);
    fixture.wait_for_waiting_or_parked(MANY);
    assert!(fixture.gate.waiting() < CORES + WAITERS);
    fixture.run_now(HEALTHY);
    fixture.world.max_threads.store(usize::MAX, SeqCst);
    wait_until("it gets longer", || {
        let state = fixture.pool.state.lock();
        state.lines.values().any(|line| line.running == WAITERS) && !state.has_short_line
    });
}

#[test]
fn the_pool_grows_while_the_monitor_does_not_get_to_run() {
    let fixture = Fixture::new();
    fixture.pool.state.lock().monitor = Monitor::Awake;
    let first = Arc::new(Gate::default());
    let gate = Arc::clone(&first);
    fixture.schedule(HEALTHY, move || gate.pass_as(Activity::Running));
    fixture.schedule_at_gate(CORES - 1, Work::Slow(Kind::Image), Activity::Running);
    fixture.wait_for_waiting(CORES - 1);
    wait_until("the survey gets old", || {
        first.waiting() == 1 && !fixture.pool.state.lock().survey.is_fresh()
    });
    fixture.schedule_at_gate(CORES, HEALTHY, Activity::Running);
    first.open();
    fixture.wait_for_waiting(2 * CORES - 1);
}

#[test]
fn warm_threads_need_no_job() {
    let fixture = Fixture::new();
    fixture.world.max_threads.store(0, SeqCst);
    fixture.pool.warm(CORES);
    assert_eq!(fixture.pool.counts().threads, 0);
    assert!(!fixture.pool.state.lock().survey.was_thread_refused);
    fixture.world.max_threads.store(usize::MAX, SeqCst);
    fixture.pool.warm(CORES);
    fixture.pool.warm(1);
    wait_until("they are idle", || fixture.pool.counts().idle == CORES);
    assert_eq!(fixture.pool.counts().threads, CORES);
}

#[test]
fn a_refused_thread_is_asked_for_again() {
    let fixture = Fixture::new();
    fixture.world.shows_max_threads.store(false, SeqCst);
    fixture.world.max_threads.store(1 + CORES + 1, SeqCst);
    fixture.schedule_at_gate(WAITERS, HEALTHY, Activity::Waiting);
    fixture.wait_for_waiting(CORES + 1);
    wait_until("it is refused", || fixture.world.refusals.load(SeqCst) > 1);
    fixture.world.max_threads.store(usize::MAX, SeqCst);
    fixture.wait_for_waiting(WAITERS);
}

#[test]
fn a_job_that_got_no_thread_at_all_runs_with_the_next() {
    let fixture = Fixture::new();
    fixture.world.max_threads.store(0, SeqCst);
    fixture.schedule(HEALTHY, || {});
    assert_eq!(fixture.pool.counts().threads, 0);
    fixture.world.max_threads.store(usize::MAX, SeqCst);
    fixture.run_now(Work::Slow(Kind::Image));
}

#[test]
fn every_job_of_a_mixture_runs_once() {
    let fixture = Fixture::new();
    let works = [
        HEALTHY,
        DEAD,
        Work::Source(b"/source"),
        Work::Slow(Kind::Pipe),
        Work::Slow(Kind::Addon),
    ];
    for round in 0..if cfg!(miri) { 3 } else { 200 } {
        let gate = Arc::new(Gate::default());
        for (index, work) in works.iter().cycle().take(MANY).enumerate() {
            let (gate, pool) = (Arc::clone(&gate), Arc::clone(&fixture.pool));
            let (done, next) = (Arc::clone(&fixture.done), works[round % works.len()]);
            fixture.scheduled.fetch_add(1, SeqCst);
            fixture.schedule(*work, move || {
                if index % 3 == 0 {
                    gate.pass_as(Activity::Waiting);
                }
                schedule_on(&pool, next, move || _ = done.fetch_add(1, SeqCst));
            });
        }
        wait_until("some block", || gate.waiting() > round % WAITERS);
        gate.open();
    }
}
