use crate::{ThreadCaches, for_each_parallel_while, region_pool};
use bun_threading::thread_pool::{Batch, Node, Task};
use bun_threading::{Guarded, WorkPool};
use core::ffi::c_void;

pub fn drop_thread_caches(caches: &ThreadCaches) {
    caches.idle.lock().clear();
}

pub fn run_on_one_thread_while<A: Send, B>(
    caches: &ThreadCaches,
    on_one_thread: impl FnOnce() -> A + Send,
    meanwhile: impl FnOnce() -> B,
) -> (A, B) {
    let (task, result) = (Guarded::new(Some(on_one_thread)), Guarded::new(None));
    let run_task = |_: usize| {
        let task = task.lock().take().expect("one index");
        *result.lock() = Some(task());
    };
    let (mut meanwhile, mut other_result) = (Some(meanwhile), None);
    for_each_parallel_while(caches, 1, 1, 1, &run_task, &mut || {
        other_result = meanwhile.take().map(|meanwhile| meanwhile());
    });
    let result = result.lock().take();
    (
        result.expect("the region ended"),
        other_result.expect("called once"),
    )
}

pub fn run_on_threads_while<B>(
    caches: &ThreadCaches,
    threads: usize,
    count: usize,
    work: &(dyn Fn(usize) + Sync),
    meanwhile: impl FnOnce() -> B,
) -> B {
    let (mut meanwhile, mut result) = (Some(meanwhile), None);
    for_each_parallel_while(caches, threads, count, 1, work, &mut || {
        result = meanwhile.take().map(|meanwhile| meanwhile());
    });
    result.expect("called once")
}

pub unsafe extern "C" fn run_on_region_thread(
    run: unsafe extern "C" fn(*mut c_void),
    argument: *mut c_void,
) {
    #[repr(C)]
    struct Call {
        task: Task,
        run: unsafe extern "C" fn(*mut c_void),
        argument: *mut c_void,
    }
    unsafe fn call(task: *mut Task) {
        // SAFETY: the first field of the `Call` allocated below, which is queued once.
        let call = unsafe { bun_core::heap::take(task.cast::<Call>()) };
        // SAFETY: the promise of whoever queued it.
        unsafe { (call.run)(call.argument) };
    }
    let task = Task {
        node: Node::default(),
        callback: call,
    };
    let call = bun_core::heap::into_raw(Box::new(Call {
        task,
        run,
        argument,
    }));
    // SAFETY: the first field of the box above, which `call` takes back.
    region_pool().schedule(unsafe { Batch::from(call.cast::<Task>()) });
}

pub fn drop_on_region_thread<T: Send + 'static>(value: T) {
    WorkPool::go_in(region_pool(), value, drop);
}

pub fn wake_idle_region_threads() {
    region_pool().wake_for_idle_events();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::for_each_parallel_in_runs;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::{Arc, Barrier, Once};

    fn set_up_output() {
        static OUTPUT: Once = Once::new();
        OUTPUT.call_once(bun_core::output::stdio::init);
    }

    #[test]
    fn regions_started_on_pool_threads_visit_each_index_once() {
        set_up_output();
        const OUTER: usize = 64;
        const INNER: usize = 1000;
        let caches = ThreadCaches::default();
        let visits: Vec<AtomicUsize> = (0..OUTER * INNER).map(|_| AtomicUsize::new(0)).collect();
        for_each_parallel_in_runs(&caches, 8, OUTER, 1, &|outer| {
            for_each_parallel_in_runs(&caches, 8, INNER, 7, &|inner| {
                visits[outer * INNER + inner].fetch_add(1, Ordering::Relaxed);
            });
        });
        assert!(
            visits
                .iter()
                .all(|visit| visit.load(Ordering::Relaxed) == 1)
        );
    }

    #[test]
    fn a_region_gets_a_thread_while_as_many_as_there_are_processors_are_held() {
        set_up_output();
        crate::use_dedicated_pool("Bun Compile");
        let caches = ThreadCaches::default();
        let runners = usize::from(bun_core::get_thread_count()) + 1;
        let arrived = AtomicUsize::new(0);
        for_each_parallel_in_runs(&caches, runners, runners, 1, &|_| {
            arrived.fetch_add(1, Ordering::SeqCst);
            let begun = std::time::Instant::now();
            while arrived.load(Ordering::SeqCst) < runners {
                assert!(
                    begun.elapsed() < std::time::Duration::from_secs(20),
                    "a run waits for a thread that the others hold"
                );
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
        });
    }

    fn threads_of_fitted_region(
        in_run: &(dyn Fn(&crate::FittedThreads, &AtomicUsize) + Sync),
    ) -> usize {
        set_up_output();
        crate::use_dedicated_pool("Bun Compile");
        let (caches, fitted) = (ThreadCaches::default(), crate::FittedThreads::new(None));
        let begun = AtomicUsize::new(0);
        let threads = Guarded::new(Vec::new());
        crate::for_each_fitted(
            &caches,
            &fitted,
            64,
            64,
            1,
            &|_| {
                let thread = std::thread::current().id();
                let mut threads = threads.lock();
                if !threads.contains(&thread) {
                    threads.push(thread);
                }
                drop(threads);
                begun.fetch_add(1, Ordering::SeqCst);
                in_run(&fitted, &begun);
            },
            &mut || {},
        );
        assert_eq!(begun.into_inner(), 64);
        threads.lock().len()
    }

    #[test]
    fn small_checks_start_few_threads() {
        set_up_output();
        const FOR_ANY: usize = crate::FittedThreads::FOR_ANY_CHECK;
        let pool = pool_of_at_most(64);
        let checks: &'static crate::PoolOfChecks =
            Box::leak(Box::new(crate::PoolOfChecks::new(pool)));
        crate::POOL_OF_TEST.set(Some(pool));
        let caches = ThreadCaches::default();
        let check = |runs: usize, work: &(dyn Fn(usize) + Sync)| {
            let fitted = crate::FittedThreads::new(Some(checks));
            fitted.did_read(crate::FittedThreads::SOURCE_BYTES_PER_THREAD - 1);
            for _ in 0..50 {
                crate::for_each_fitted(&caches, &fitted, 64, runs, 1, work, &mut || {});
            }
            assert_eq!(pool.allowed_threads(), FOR_ANY);
        };
        for _ in 0..20 {
            check(1, &|_| {});
            check(64, &|_| std::thread::yield_now());
            assert!(pool.started_threads() <= FOR_ANY);
        }
        crate::POOL_OF_TEST.set(None);
    }

    #[test]
    fn checks_that_run_at_once_add_up_their_threads() {
        set_up_output();
        const FOR_ANY: usize = crate::FittedThreads::FOR_ANY_CHECK;
        let pool = pool_of_at_most(64);
        let checks: &'static crate::PoolOfChecks =
            Box::leak(Box::new(crate::PoolOfChecks::new(pool)));
        let first = crate::FittedThreads::new(Some(checks));
        assert_eq!(pool.allowed_threads(), FOR_ANY);
        let second = crate::AllowedThreads::new(Some(checks), 2);
        assert_eq!(pool.allowed_threads(), FOR_ANY + 2);
        first.did_read(3 * crate::FittedThreads::SOURCE_BYTES_PER_THREAD);
        assert_eq!(pool.allowed_threads(), FOR_ANY + 5);
        drop(first);
        assert_eq!(pool.allowed_threads(), 2);
        drop(second);
        assert_eq!(pool.allowed_threads(), pool.max_threads());
    }

    #[test]
    fn a_check_that_begins_while_the_last_ends_keeps_its_release() {
        let checks = crate::ChecksNow::none();
        let first = crate::RunsNow::begin(&checks, true);
        let second = crate::RunsNow::begin(&checks, false);
        assert_eq!(first.end(), None);
        assert_eq!(second.end(), Some(true));
        let third = crate::RunsNow::begin(&checks, true);
        assert_eq!(third.end(), Some(true));
        assert_eq!(crate::RunsNow::begin(&checks, false).end(), Some(false));

        let missed = AtomicUsize::new(0);
        std::thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| {
                    for _ in 0..20_000 {
                        if crate::RunsNow::begin(&checks, true).end() == Some(false) {
                            missed.fetch_add(1, Ordering::SeqCst);
                        }
                    }
                });
            }
        });
        assert_eq!(missed.into_inner(), 0);
    }

    #[test]
    fn a_check_limits_the_pool_of_builds_only_while_no_build_runs() {
        set_up_output();
        const FOR_ANY: usize = crate::FittedThreads::FOR_ANY_CHECK;
        let pool = pool_of_at_most(64);
        let checks: &'static crate::PoolOfChecks =
            Box::leak(Box::new(crate::PoolOfChecks::of_builds(pool)));
        let build = crate::BuildNow::begin();
        pool.limit_threads(4);
        let check = crate::FittedThreads::new(Some(checks));
        assert_eq!(pool.allowed_threads(), FOR_ANY);
        check.did_read(3 * crate::FittedThreads::SOURCE_BYTES_PER_THREAD);
        assert_eq!(pool.allowed_threads(), FOR_ANY + 3);
        drop(check);
        assert_eq!(pool.allowed_threads(), FOR_ANY + 3);
        pool.allow_threads(32);
        let check = crate::FittedThreads::new(Some(checks));
        assert_eq!(pool.allowed_threads(), 32);
        drop(check);
        drop(build);
        let check = crate::FittedThreads::new(Some(checks));
        assert_eq!(pool.allowed_threads(), FOR_ANY);
        drop(check);
        assert_eq!(pool.allowed_threads(), pool.max_threads());
    }

    #[test]
    fn a_queued_helper_does_not_keep_the_threads_of_its_check() {
        set_up_output();
        static HELPERS_MAY_RUN: AtomicBool = AtomicBool::new(false);
        const FOR_ANY: usize = crate::FittedThreads::FOR_ANY_CHECK;
        let pool = pool_of_at_most(1);
        let checks: &'static crate::PoolOfChecks =
            Box::leak(Box::new(crate::PoolOfChecks::new(pool)));
        crate::POOL_OF_TEST.set(Some(pool));
        schedule_on(pool, || {
            wait_until(|| HELPERS_MAY_RUN.load(Ordering::SeqCst), "nobody let go")
        });
        let caches = ThreadCaches::default();
        let region = crate::Region::new(&caches, 64, 1, &|_| {});
        let fitted = crate::FittedThreads::new(Some(checks));
        let end_of_check = crate::ReleaseThreads(Arc::clone(&fitted));
        let joinable = Arc::new(crate::JoinableRegion {
            region: std::ptr::from_ref(&region).cast::<crate::Region<'static>>(),
            state: core::sync::atomic::AtomicU32::new(0),
            helpers: crate::Helpers::Fitted {
                fitted: Arc::clone(&fitted),
                began: std::time::Instant::now(),
                asked: AtomicUsize::new(1),
                most: 8,
            },
        });
        joinable.schedule_helpers(2);
        joinable.close_and_wait_for_helpers();
        drop(joinable);
        let kept = Arc::downgrade(&fitted);
        drop((end_of_check, fitted));
        assert!(kept.strong_count() > 0, "no helper is queued");
        assert_eq!(*checks.allowed.lock(), 0);
        let later = crate::FittedThreads::new(Some(checks));
        assert_eq!(*checks.allowed.lock(), FOR_ANY);
        HELPERS_MAY_RUN.store(true, Ordering::SeqCst);
        wait_until(|| kept.strong_count() == 0, "the helpers did not run");
        assert_eq!(*checks.allowed.lock(), FOR_ANY);
        drop(later);
        assert_eq!(*checks.allowed.lock(), 0);
        crate::POOL_OF_TEST.set(None);
    }

    #[test]
    fn threads_join_a_region_as_its_check_reads_more() {
        const MORE: usize = 5;
        let wanted = crate::FittedThreads::FOR_ANY_CHECK + MORE;
        let threads = threads_of_fitted_region(&|fitted, begun| {
            if begun.load(Ordering::SeqCst) == crate::FittedThreads::FOR_ANY_CHECK {
                fitted.did_read(MORE * crate::FittedThreads::SOURCE_BYTES_PER_THREAD);
            }
            wait_until(|| begun.load(Ordering::SeqCst) >= wanted, "nobody joined");
        });
        assert!(threads >= wanted, "{threads}");
    }

    #[test]
    fn threads_join_a_region_that_takes_long() {
        let wanted = crate::FittedThreads::FOR_ANY_CHECK + 1;
        let threads = threads_of_fitted_region(&|_, begun| {
            wait_until(
                || {
                    crate::ask_idle_threads_to_join();
                    begun.load(Ordering::SeqCst) >= wanted
                },
                "nobody joined",
            );
        });
        assert!(threads >= wanted, "{threads}");
    }

    #[cfg(target_os = "linux")]
    fn size_of_the_stack_of_this_thread() -> usize {
        let probe = 0u8;
        let here = core::hint::black_box(&raw const probe).addr();
        let maps = std::fs::read_to_string("/proc/self/maps").unwrap();
        let sizes = maps.lines().filter_map(|line| {
            let (from, to) = line.split_whitespace().next()?.split_once('-')?;
            let from = usize::from_str_radix(from, 16).ok()?;
            let to = usize::from_str_radix(to, 16).ok()?;
            (from..to).contains(&here).then_some(to - from)
        });
        sizes.last().unwrap()
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn whoever_lowers_has_its_stack_behind_a_pool_that_a_check_made() {
        set_up_output();
        crate::use_dedicated_pool("Bun Check");
        crate::use_pool_for_lowering("Bun Compile");
        let caches = ThreadCaches::default();
        let arrived = AtomicUsize::new(0);
        let least = AtomicUsize::new(usize::MAX);
        for_each_parallel_in_runs(&caches, 2, 2, 1, &|_| {
            arrived.fetch_add(1, Ordering::SeqCst);
            let begun = std::time::Instant::now();
            while arrived.load(Ordering::SeqCst) < 2 {
                assert!(
                    begun.elapsed() < std::time::Duration::from_secs(20),
                    "no thread of the pool joined the region"
                );
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
            if crate::is_pool_thread() {
                least.fetch_min(size_of_the_stack_of_this_thread(), Ordering::SeqCst);
            }
        });
        let least = least.load(Ordering::SeqCst);
        assert!(
            least != usize::MAX && least > crate::WORKER_STACK_SIZE as usize,
            "{least}"
        );
    }

    fn start_regions_until_a_thread_joins(on_other_thread: &(dyn Fn() + Sync)) {
        let caches = ThreadCaches::default();
        let has_joined = AtomicBool::new(false);
        let started = std::time::Instant::now();
        let mut patience = std::time::Duration::from_millis(1);
        while !has_joined.load(Ordering::SeqCst) {
            assert!(
                started.elapsed() < std::time::Duration::from_secs(20),
                "no thread joined the region"
            );
            let ((), ()) = run_on_one_thread_while(
                &caches,
                || {
                    let starter = std::thread::current().id();
                    let begun = std::time::Instant::now();
                    for_each_parallel_in_runs(&caches, 2, 2, 1, &|_| {
                        if std::thread::current().id() != starter {
                            has_joined.store(true, Ordering::SeqCst);
                            return on_other_thread();
                        }
                        while !has_joined.load(Ordering::SeqCst) && begun.elapsed() < patience {
                            std::thread::yield_now();
                        }
                    });
                },
                || {},
            );
            patience *= 2;
        }
    }

    #[test]
    fn region_started_on_pool_thread_gets_idle_threads() {
        set_up_output();
        if region_pool().max_threads() < 3 {
            return;
        }
        start_regions_until_a_thread_joins(&|| {});
    }

    #[test]
    fn threads_that_become_idle_join_in_the_middle_of_a_run() {
        set_up_output();
        const THREADS: usize = 3;
        static ALL_BUSY: Barrier = Barrier::new(THREADS);
        static HAS_BEGUN: Barrier = Barrier::new(THREADS);
        let pool = pool_without_spare_threads();
        pool.limit_threads(THREADS);
        for _ in 1..THREADS {
            schedule_on(pool, || {
                ALL_BUSY.wait();
                HAS_BEGUN.wait();
            });
        }
        let (sender, receiver) = std::sync::mpsc::channel();
        schedule_on(pool, move || {
            ALL_BUSY.wait();
            crate::POOL_OF_TEST.set(Some(pool));
            let caches = ThreadCaches::default();
            let starter = std::thread::current().id();
            let has_joined = AtomicBool::new(false);
            for_each_parallel_in_runs(&caches, 2, 2, 1, &|_| {
                if std::thread::current().id() != starter {
                    return has_joined.store(true, Ordering::SeqCst);
                }
                HAS_BEGUN.wait();
                while !has_joined.load(Ordering::SeqCst) {
                    crate::ask_idle_threads_to_join();
                    std::thread::yield_now();
                }
            });
            sender.send(()).unwrap();
        });
        receiver.recv().unwrap();
    }

    #[cfg(panic = "unwind")]
    fn panic_message_of(run: impl FnOnce()) -> String {
        let payload = std::panic::catch_unwind(std::panic::AssertUnwindSafe(run));
        let payload = payload.expect_err("it panics");
        payload.downcast_ref::<String>().expect("a text").clone()
    }

    #[test]
    #[cfg(panic = "unwind")]
    fn panic_in_a_region_continues_on_the_thread_that_started_it() {
        set_up_output();
        let caches = ThreadCaches::default();
        let message = panic_message_of(|| {
            for_each_parallel_in_runs(&caches, 2, 8, 1, &|index| {
                assert!(index != 5, "at index {index}");
            });
        });
        assert_eq!(message, "at index 5");
    }

    #[test]
    #[cfg(panic = "unwind")]
    fn panic_beside_a_region_continues_when_the_region_has_ended() {
        set_up_output();
        let caches = ThreadCaches::default();
        let visits = AtomicUsize::new(0);
        let message = panic_message_of(|| {
            let visit = |_: usize| {
                visits.fetch_add(1, Ordering::SeqCst);
            };
            for_each_parallel_while(&caches, 2, 8, 1, &visit, &mut || panic!("meanwhile"));
        });
        assert_eq!(message, "meanwhile");
        assert_eq!(visits.load(Ordering::SeqCst), 8);
    }

    #[test]
    #[cfg(panic = "unwind")]
    fn panic_in_a_region_started_on_a_pool_thread_continues_on_the_thread_that_waits_for_it() {
        set_up_output();
        let caches = ThreadCaches::default();
        let message = panic_message_of(|| {
            let start_region =
                || for_each_parallel_in_runs(&caches, 2, 2, 1, &|_| panic!("inside"));
            let ((), ()) = run_on_one_thread_while(&caches, start_region, || {});
        });
        assert_eq!(message, "inside");
    }

    #[test]
    #[cfg(panic = "unwind")]
    fn panic_of_a_thread_that_joined_a_region_continues_on_the_thread_that_started_it() {
        set_up_output();
        if region_pool().max_threads() < 3 {
            return;
        }
        let message =
            panic_message_of(|| start_regions_until_a_thread_joins(&|| panic!("has joined")));
        assert_eq!(message, "has joined");
    }

    #[test]
    fn region_started_on_pool_thread_gets_threads_that_become_idle_later() {
        set_up_output();
        const THREADS: usize = 3;
        static ALL_BUSY: Barrier = Barrier::new(THREADS);
        static HAS_BEGUN: AtomicBool = AtomicBool::new(false);
        let pool = pool_without_spare_threads();
        pool.limit_threads(THREADS);
        for _ in 1..THREADS {
            schedule_on(pool, || {
                ALL_BUSY.wait();
                wait_until(
                    || HAS_BEGUN.load(Ordering::SeqCst),
                    "the region never began",
                );
            });
        }
        let (sender, receiver) = std::sync::mpsc::channel();
        schedule_on(pool, move || {
            ALL_BUSY.wait();
            crate::POOL_OF_TEST.set(Some(pool));
            let available = pool.available_threads();
            let caches = ThreadCaches::default();
            let starter = std::thread::current().id();
            let has_joined = AtomicBool::new(false);
            for_each_parallel_in_runs(&caches, 2, 3, 1, &|index| {
                if std::thread::current().id() != starter {
                    has_joined.store(true, Ordering::SeqCst);
                } else if index == 0 {
                    HAS_BEGUN.store(true, Ordering::SeqCst);
                    wait_until(|| pool.available_threads() > 0, "no thread came to rest");
                } else {
                    wait_until(
                        || has_joined.load(Ordering::SeqCst),
                        "no thread joined the region",
                    );
                }
            });
            sender.send((available, has_joined.into_inner())).unwrap();
        });
        let result = receiver.recv_timeout(std::time::Duration::from_secs(60));
        assert_eq!(result, Ok((0, true)));
    }

    fn pool_without_spare_threads() -> &'static bun_threading::ThreadPool {
        pool_of_at_most(8)
    }

    fn pool_of_at_most(max_threads: u32) -> &'static bun_threading::ThreadPool {
        let config = bun_threading::thread_pool::Config {
            max_threads,
            ..Default::default()
        };
        let pool = bun_threading::ThreadPool::init(config).named("Test");
        Box::leak(Box::new(pool.without_spare_threads()))
    }

    fn schedule_on(pool: &'static bun_threading::ThreadPool, run: impl FnOnce() + Send + 'static) {
        pool.schedule(task_that_calls(run));
    }

    fn task_that_calls(run: impl FnOnce() + Send + 'static) -> Batch {
        struct Call {
            task: Task,
            run: Box<dyn FnOnce() + Send>,
        }
        bun_threading::intrusive_work_task!(Call, task);
        impl bun_threading::work_pool::OwnedTask for Call {
            fn run(self: Box<Self>) {
                (self.run)();
            }
        }
        Batch::from_owned(Box::new(Call {
            task: Task::default(),
            run: Box::new(run),
        }))
    }

    fn wait_until(is_done: impl Fn() -> bool, what: &str) {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        while !is_done() {
            assert!(std::time::Instant::now() < deadline, "{what}");
            std::thread::yield_now();
        }
    }

    #[test]
    fn pool_without_spare_threads_starts_one_thread_for_one_task() {
        set_up_output();
        let pool = pool_without_spare_threads();
        static DONE: AtomicUsize = AtomicUsize::new(0);
        for round in 1..=20 {
            schedule_on(pool, || {
                DONE.fetch_add(1, Ordering::SeqCst);
            });
            wait_until(
                || DONE.load(Ordering::SeqCst) == round,
                "the task never ran",
            );
            wait_until(
                || pool.available_threads() == 8,
                "the thread never came to rest",
            );
        }
        assert_eq!(pool.started_threads(), 1);
    }

    #[test]
    fn pool_without_spare_threads_starts_a_thread_for_each_waiting_task() {
        set_up_output();
        let pool = pool_without_spare_threads();
        static ARRIVED: AtomicUsize = AtomicUsize::new(0);
        let meet = |all: usize| {
            ARRIVED.fetch_add(1, Ordering::SeqCst);
            wait_until(
                || ARRIVED.load(Ordering::SeqCst) >= all,
                "a task has no thread",
            );
        };
        for _ in 0..4 {
            schedule_on(pool, move || meet(4));
        }
        wait_until(
            || ARRIVED.load(Ordering::SeqCst) == 4,
            "a task has no thread",
        );
        schedule_on(pool, move || {
            for _ in 0..3 {
                pool.schedule_inside_thread_pool(task_that_calls(move || meet(8)));
            }
            meet(8);
        });
        wait_until(
            || ARRIVED.load(Ordering::SeqCst) == 8,
            "a task has no thread",
        );
    }

    /// If a task is left in a queue while threads sleep, the next task brings a thread that takes it too. So here the
    /// tasks of a round wait for each other, and none comes after them.
    fn run_tasks_that_wait_for_each_other(pool: bun_threading::ThreadPool) {
        const ROUNDS: usize = 1_000;
        let pool: &'static bun_threading::ThreadPool = Box::leak(Box::new(pool));
        let mut random = Random(0x9E37_79B9_7F4A_7C15);
        for round in 0..ROUNDS {
            let count = 2 + random.below(pool.max_threads() - 1);
            let arrived = std::sync::Arc::new(AtomicUsize::new(0));
            let all_have_arrived = {
                let arrived = std::sync::Arc::clone(&arrived);
                move || arrived.load(Ordering::SeqCst) == count
            };
            let meet = {
                let all_have_arrived = all_have_arrived.clone();
                move || {
                    arrived.fetch_add(1, Ordering::SeqCst);
                    wait_until(&all_have_arrived, "a task has no thread");
                }
            };
            if random.below(2) == 0 {
                for _ in 0..count {
                    schedule_on(pool, meet.clone());
                }
            } else {
                schedule_on(pool, move || {
                    for _ in 1..count {
                        pool.schedule_inside_thread_pool(task_that_calls(meet.clone()));
                    }
                    meet();
                });
            }
            wait_until(
                &all_have_arrived,
                &format!("a task of round {round} has no thread"),
            );
            // The threads may still look for work, fall asleep or sleep when the next round begins.
            for _ in 0..random.below(2_000) {
                std::hint::spin_loop();
            }
        }
    }

    struct Random(u64);

    impl Random {
        fn below(&mut self, limit: usize) -> usize {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            (self.0 >> 16) as usize % limit
        }
    }

    /// Lets three threads go one by one, so that the second one takes a notification that stands for two tasks, and the
    /// third one has found nothing and isn't idle yet.
    #[test]
    fn thread_that_takes_a_notification_passes_it_on_while_a_task_waits() {
        static THREADS_AT_GATE: AtomicUsize = AtomicUsize::new(0);
        static THREADS_LET_THROUGH: AtomicUsize = AtomicUsize::new(0);
        static RUNNING_TASKS: AtomicUsize = AtomicUsize::new(0);
        fn wait_at_gate() {
            let place = THREADS_AT_GATE.fetch_add(1, Ordering::SeqCst);
            wait_until(
                || place < THREADS_LET_THROUGH.load(Ordering::SeqCst),
                "the gate stayed closed",
            );
        }
        fn wait_for_running_tasks(count: usize) {
            wait_until(
                || RUNNING_TASKS.load(Ordering::SeqCst) == count,
                "a task has no thread",
            );
        }
        fn run_until_all_tasks_run() {
            RUNNING_TASKS.fetch_add(1, Ordering::SeqCst);
            wait_for_running_tasks(3);
        }

        set_up_output();
        let config = bun_threading::thread_pool::Config {
            max_threads: 3,
            ..Default::default()
        };
        let pool = bun_threading::ThreadPool::init(config).named("Test");
        let pool: &'static bun_threading::ThreadPool =
            Box::leak(Box::new(pool.with_pause_before_wait(wait_at_gate)));
        pool.warm(3);
        wait_until(
            || THREADS_AT_GATE.load(Ordering::SeqCst) == 3,
            "a thread never started",
        );

        schedule_on(pool, || {
            pool.schedule_inside_thread_pool(task_that_calls(run_until_all_tasks_run));
            run_until_all_tasks_run();
        });
        THREADS_LET_THROUGH.store(1, Ordering::SeqCst);
        wait_for_running_tasks(1);

        schedule_on(pool, run_until_all_tasks_run);
        THREADS_LET_THROUGH.store(2, Ordering::SeqCst);
        wait_for_running_tasks(2);

        THREADS_LET_THROUGH.store(3, Ordering::SeqCst);
        wait_for_running_tasks(3);
        THREADS_LET_THROUGH.store(usize::MAX, Ordering::SeqCst);
    }

    #[test]
    fn tasks_that_wait_for_each_other_all_get_threads() {
        std::thread_local! {
            static PAUSES: std::cell::RefCell<Random> =
                const { std::cell::RefCell::new(Random(0x2545_F491_4F6C_DD1D)) };
        }
        fn pause() {
            let nanoseconds = PAUSES.with_borrow_mut(|random| match random.below(4) {
                0 => random.below(20_000),
                _ => 0,
            });
            let end =
                std::time::Instant::now() + std::time::Duration::from_nanos(nanoseconds as u64);
            while std::time::Instant::now() < end {
                std::hint::spin_loop();
            }
        }

        set_up_output();
        let pool = || {
            let config = bun_threading::thread_pool::Config {
                max_threads: 4,
                ..Default::default()
            };
            bun_threading::ThreadPool::init(config)
                .named("Test")
                .with_pause_before_wait(pause)
        };
        run_tasks_that_wait_for_each_other(pool());
        run_tasks_that_wait_for_each_other(pool().without_spare_threads());
    }

    #[test]
    fn pool_without_spare_threads_runs_every_task() {
        set_up_output();
        let pool = pool_without_spare_threads();
        static DONE: AtomicUsize = AtomicUsize::new(0);
        const SCHEDULERS: usize = 4;
        const TASKS: usize = 20_000;
        std::thread::scope(|scope| {
            for _ in 0..SCHEDULERS {
                scope.spawn(|| {
                    for _ in 0..TASKS {
                        schedule_on(pool, || {
                            DONE.fetch_add(1, Ordering::SeqCst);
                        });
                    }
                });
            }
        });
        wait_until(
            || DONE.load(Ordering::SeqCst) == SCHEDULERS * TASKS,
            "a task never ran",
        );
    }

    #[test]
    fn tasks_that_wait_get_the_threads_that_a_pool_is_allowed_later() {
        set_up_output();
        let pool = pool_without_spare_threads();
        pool.limit_threads(2);
        static ARRIVED: AtomicUsize = AtomicUsize::new(0);
        for _ in 0..6 {
            schedule_on(pool, || {
                ARRIVED.fetch_add(1, Ordering::SeqCst);
                wait_until(
                    || ARRIVED.load(Ordering::SeqCst) >= 6,
                    "a task has no thread",
                );
            });
        }
        wait_until(
            || ARRIVED.load(Ordering::SeqCst) == 2,
            "too few threads at first",
        );
        std::thread::sleep(std::time::Duration::from_millis(50));
        assert_eq!(
            (ARRIVED.load(Ordering::SeqCst), pool.started_threads()),
            (2, 2)
        );
        pool.allow_threads(3);
        wait_until(
            || ARRIVED.load(Ordering::SeqCst) == 3,
            "the third thread never came",
        );
        std::thread::sleep(std::time::Duration::from_millis(50));
        assert_eq!(
            (ARRIVED.load(Ordering::SeqCst), pool.started_threads()),
            (3, 3)
        );
        pool.allow_threads(2);
        pool.allow_threads(8);
        wait_until(
            || ARRIVED.load(Ordering::SeqCst) == 6,
            "a task has no thread",
        );
        assert_eq!(pool.started_threads(), 6);
    }

    #[test]
    fn every_task_of_a_region_gets_a_thread() {
        set_up_output();
        let pool = pool_without_spare_threads();
        for round in 0..300 {
            let count = 1 + round % 4;
            let barrier = std::sync::Barrier::new(count);
            pool.each(&barrier, |it, (), _| _ = it.wait(), &mut vec![(); count]);
        }
    }

    #[test]
    fn regions_of_several_callers_with_more_tasks_than_threads() {
        set_up_output();
        let (pool, done) = (pool_without_spare_threads(), AtomicUsize::new(0));
        pool.limit_threads(3);
        std::thread::scope(|scope| {
            for _ in 0..3 {
                scope.spawn(|| {
                    for round in 0..270 {
                        let add = |it: &&AtomicUsize, (), _| _ = it.fetch_add(1, Ordering::Relaxed);
                        pool.each(&done, add, &mut vec![(); round % 9]);
                    }
                });
            }
        });
        assert_eq!(done.into_inner(), 3 * 30 * 36);
    }

    #[test]
    fn region_on_a_limited_pool_visits_each_index_once() {
        set_up_output();
        let pool = pool_without_spare_threads();
        pool.limit_threads(2);
        let visits: Vec<AtomicUsize> = (0..1000).map(|_| AtomicUsize::new(0)).collect();
        let next = AtomicUsize::new(0);
        pool.each(
            (),
            |(), (), _| loop {
                let index = next.fetch_add(1, Ordering::Relaxed);
                let Some(visit) = visits.get(index) else {
                    break;
                };
                visit.fetch_add(1, Ordering::Relaxed);
            },
            &[(); 8],
        );
        assert!(
            visits
                .iter()
                .all(|visit| visit.load(Ordering::Relaxed) == 1)
        );
        assert!(pool.started_threads() <= 2);
    }
}
