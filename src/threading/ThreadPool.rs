// Thank you @kprotty.
//
// This file contains code derived from the following source:
//   https://github.com/kprotty/zap/blob/blog/src/thread_pool.zig
//
// That code is covered by the following copyright and license notice:
//   MIT License
//
//   Copyright (c) 2021 kprotty
//
//   Permission is hereby granted, free of charge, to any person obtaining a copy
//   of this software and associated documentation files (the "Software"), to deal
//   in the Software without restriction, including without limitation the rights
//   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
//   copies of the Software, and to permit persons to whom the Software is
//   furnished to do so, subject to the following conditions:
//
//   The above copyright notice and this permission notice shall be included in all
//   copies or substantial portions of the Software.
//
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
//   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
//   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
//   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
//   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
//   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
//   SOFTWARE.

use core::cell::Cell;
use core::ptr::{self, NonNull};
use core::sync::atomic::{AtomicPtr, AtomicU32, AtomicU64, AtomicUsize, Ordering, fence};

use crate::{Futex, WaitGroup};
use bun_core::Output;

/// Debug instrumentation: when `BUN_THREADPOOL_STATS=1`, each pool records
/// aggregate worker idle/busy nanoseconds and dumps them on drop. Zero-cost
/// when the env var is unset (single relaxed load of a `OnceLock<bool>`).
#[inline]
fn stats_enabled() -> bool {
    static CELL: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *CELL.get_or_init(|| bun_core::getenv_z(bun_core::zstr!("BUN_THREADPOOL_STATS")).is_some())
}

#[derive(Default)]
struct PoolStats {
    /// Sum of nanoseconds workers spent inside `wait()` (idle/searching).
    idle_ns: AtomicU64,
    /// Sum of nanoseconds workers spent executing task callbacks.
    busy_ns: AtomicU64,
    /// Tasks executed.
    tasks: AtomicU64,
    /// Times a worker entered the futex sleep path in `idle_event.wait()`.
    sleeps: AtomicU64,
    /// Monotonic timestamp of the last `dump_stats` call (or pool init), so
    /// the per-phase wall-clock can be reported alongside the worker sums.
    /// Lets the dump distinguish "workers idle while the orchestrator runs
    /// serial work" (busy_ns ≪ wall × workers, but busy_ns ≈ wall × N for
    /// some N) from "wake-chain too slow".
    last_dump_ns: AtomicU64,
}

// `Sync` shadows `core::marker::Sync` within this module;
// no `T: Sync` bounds are written in this file.
#[repr(transparent)]
#[derive(Copy, Clone, PartialEq, Eq)]
struct Sync(u64);

#[repr(u8)]
#[derive(Copy, Clone, PartialEq, Eq)]
enum SyncState {
    /// A notification can be issued to wake up a sleeping as the "waking thread".
    Pending = 0,
    /// The state was notified with a signal. A thread is woken up.
    /// The first thread to transition to `waking` becomes the "waking thread".
    Signaled = 1,
    /// There is a "waking thread" among us.
    /// No other thread should be woken up until the waking thread transitions the state.
    Waking = 2,
    /// The thread pool was terminated. Start decremented `spawned` so that it can be joined.
    Shutdown = 3,
}

impl Sync {
    // Bit layout (LSB-first):
    //   idle:     u14  bits 0..14
    //   spawned:  u14  bits 14..28
    //   unused:   bool bit  28
    //   notified: bool bit  29
    //   state:    u2   bits 30..32
    //   summoned: u14  bits 32..46
    //
    // `idle + summoned` threads are idle in `wait()`. `schedule_all_at_once` has claimed `summoned` of them.
    const IDLE_MASK: u64 = 0x3FFF;
    const SPAWNED_SHIFT: u32 = 14;
    const SPAWNED_MASK: u64 = 0x3FFF << Self::SPAWNED_SHIFT;
    const NOTIFIED_BIT: u64 = 1 << 29;
    const STATE_SHIFT: u32 = 30;
    const STATE_MASK: u64 = 0b11 << Self::STATE_SHIFT;
    const SUMMONED_SHIFT: u32 = 32;
    const SUMMONED_MASK: u64 = 0x3FFF << Self::SUMMONED_SHIFT;

    const fn zero() -> Self {
        Sync(0)
    }

    #[inline]
    fn idle(self) -> u16 {
        (self.0 & Self::IDLE_MASK) as u16
    }
    #[inline]
    fn set_idle(&mut self, v: u16) {
        self.0 = (self.0 & !Self::IDLE_MASK) | (v as u64 & Self::IDLE_MASK);
    }
    #[inline]
    fn spawned(self) -> u16 {
        ((self.0 & Self::SPAWNED_MASK) >> Self::SPAWNED_SHIFT) as u16
    }
    #[inline]
    fn set_spawned(&mut self, v: u16) {
        self.0 = (self.0 & !Self::SPAWNED_MASK) | ((v as u64 & 0x3FFF) << Self::SPAWNED_SHIFT);
    }
    #[inline]
    fn summoned(self) -> u16 {
        ((self.0 & Self::SUMMONED_MASK) >> Self::SUMMONED_SHIFT) as u16
    }
    #[inline]
    fn set_summoned(&mut self, v: u16) {
        self.0 = (self.0 & !Self::SUMMONED_MASK) | ((v as u64 & 0x3FFF) << Self::SUMMONED_SHIFT);
    }
    /// The idle threads, without the one that may have been signaled and isn't awake yet.
    #[inline]
    fn idle_and_unsignaled(self) -> usize {
        usize::from(self.idle()).saturating_sub(usize::from(self.state() == SyncState::Signaled))
    }
    #[inline]
    fn notified(self) -> bool {
        self.0 & Self::NOTIFIED_BIT != 0
    }
    #[inline]
    fn set_notified(&mut self, v: bool) {
        if v {
            self.0 |= Self::NOTIFIED_BIT;
        } else {
            self.0 &= !Self::NOTIFIED_BIT;
        }
    }
    #[inline]
    fn state(self) -> SyncState {
        // 2-bit field — all 4 values are valid SyncState discriminants.
        match (self.0 >> Self::STATE_SHIFT) & 0b11 {
            0 => SyncState::Pending,
            1 => SyncState::Signaled,
            2 => SyncState::Waking,
            _ => SyncState::Shutdown,
        }
    }
    #[inline]
    fn set_state(&mut self, s: SyncState) {
        self.0 = (self.0 & !Self::STATE_MASK) | ((s as u64) << Self::STATE_SHIFT);
    }
}

/// Atomic wrapper over the packed `Sync` word.
#[repr(transparent)]
struct AtomicSync(AtomicU64);

impl AtomicSync {
    const fn new(v: Sync) -> Self {
        AtomicSync(AtomicU64::new(v.0))
    }
    #[inline]
    fn load(&self, order: Ordering) -> Sync {
        Sync(self.0.load(order))
    }
    /// Returns `None` on success, `Some(current)` on failure.
    #[inline]
    fn cmpxchg_weak(
        &self,
        old: Sync,
        new: Sync,
        success: Ordering,
        failure: Ordering,
    ) -> Option<Sync> {
        match self.0.compare_exchange_weak(old.0, new.0, success, failure) {
            Ok(_) => None,
            Err(cur) => Some(Sync(cur)),
        }
    }
    #[inline]
    fn fetch_or(&self, val: Sync, order: Ordering) -> Sync {
        Sync(self.0.fetch_or(val.0, order))
    }
    #[inline]
    fn fetch_sub(&self, val: Sync, order: Ordering) -> Sync {
        Sync(self.0.fetch_sub(val.0, order))
    }
}

pub struct ThreadPool {
    /// When `true` (default), each worker calls
    /// [`Output::Source::configure_named_thread`] on startup, which initializes
    /// the WTF `StackBounds` thread-local via `Bun__StackCheck__initialize`.
    /// Pools whose tasks never recurse through `StackCheck` (e.g. the package
    /// manager's network/extract pool, the HTTP client) should clear this so
    /// their workers use the `_no_js` variant and avoid faulting in the
    /// otherwise-cold WTF/JSC `.text` pages on paths like `bun install`.
    ///
    /// Left as a public field (not in [`Config`]) so existing
    /// `Config { max_threads, stack_size }` literals keep compiling; callers
    /// flip it after [`ThreadPool::init`].
    pub(crate) needs_stack_bounds: bool,
    /// What its threads are called, before their number.
    name: &'static str,
    /// See `without_spare_threads`.
    keeps_spare_thread_awake: bool,
    /// See `limit_threads`. At most `max_threads`.
    allowed_threads: AtomicU32,
    pub(crate) stack_size: u32,
    pub(crate) max_threads: u32,
    sync: AtomicSync,
    idle_event: Event,
    join_event: Event,
    run_queue: node::Queue,
    threads: AtomicPtr<Thread>,
    stats: PoolStats,
}

/// Configuration options for the thread pool.
/// TODO: add CPU core affinity?
#[derive(Clone, Copy)]
pub struct Config {
    pub stack_size: u32,
    pub max_threads: u32,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            stack_size: POOL_THREAD_STACK_SIZE,
            max_threads: 0,
        }
    }
}

impl ThreadPool {
    /// Statically initialize the thread pool using the configuration.
    pub fn init(config: Config) -> ThreadPool {
        ThreadPool {
            needs_stack_bounds: true,
            name: "Bun Pool",
            keeps_spare_thread_awake: true,
            allowed_threads: AtomicU32::new(1.max(config.max_threads)),
            stack_size: 1.max(config.stack_size),
            max_threads: 1.max(config.max_threads),
            sync: AtomicSync::new(Sync::zero()),
            idle_event: Event::default(),
            join_event: Event::default(),
            run_queue: node::Queue::default(),
            threads: AtomicPtr::new(ptr::null_mut()),
            stats: PoolStats {
                // Seed wall-clock origin so the first `dump_stats` window is
                // measured from pool creation. Skip the syscall when stats are
                // disabled (the field is otherwise dead).
                last_dump_ns: AtomicU64::new(if stats_enabled() { now_ns() } else { 0 }),
                ..PoolStats::default()
            },
        }
    }

    /// The same pool, whose threads are called `name` and a number. Before any is started.
    pub fn named(mut self, name: &'static str) -> ThreadPool {
        self.name = name;
        self
    }

    /// The same pool, which wakes or starts a thread only when a task waits for one.
    pub fn without_spare_threads(mut self) -> ThreadPool {
        self.keeps_spare_thread_awake = false;
        self
    }

    /// From now on the pool starts no thread while it has `count` or more. Tasks wait for the threads there are.
    pub fn limit_threads(&self, count: usize) {
        let count = u32::try_from(count)
            .unwrap_or(u32::MAX)
            .clamp(1, self.max_threads);
        self.allowed_threads.store(count, Ordering::Relaxed);
    }

    /// Raises the limit of `limit_threads` to `count`, if it's lower. Tasks that wait for a thread get one.
    pub fn allow_threads(&self, count: usize) {
        let count = u32::try_from(count)
            .unwrap_or(u32::MAX)
            .clamp(1, self.max_threads);
        if self.allowed_threads.fetch_max(count, Ordering::Relaxed) < count
            && self.has_waiting_task()
        {
            self.notify_slow(false);
        }
    }

    /// Whether a task is in a queue.
    fn has_waiting_task(&self) -> bool {
        if !self.run_queue.is_empty() {
            return true;
        }
        let mut thread = self.threads.load(Ordering::Acquire);
        while !thread.is_null() {
            // SAFETY: a registered `Thread` in the lock-free stack, alive until `join()`.
            let other = unsafe { &*thread };
            if !other.run_queue.is_empty() || !other.run_buffer.is_empty() {
                return true;
            }
            thread = other.next.get();
        }
        false
    }

    /// Dump aggregate worker idle/busy stats to stderr. No-op unless
    /// `BUN_THREADPOOL_STATS` is set. Safe to call at any time; intended for
    /// the bundler to call between phases.
    pub fn dump_stats(&self, label: &str) {
        if !stats_enabled() {
            return;
        }
        let now = now_ns();
        let idle = self.stats.idle_ns.swap(0, Ordering::Relaxed);
        let busy = self.stats.busy_ns.swap(0, Ordering::Relaxed);
        let tasks = self.stats.tasks.swap(0, Ordering::Relaxed);
        let sleeps = self.stats.sleeps.swap(0, Ordering::Relaxed);
        let last = self.stats.last_dump_ns.swap(now, Ordering::Relaxed);
        let spawned = self.sync.load(Ordering::Relaxed).spawned();
        let total = idle + busy;
        let util = if total > 0 {
            (busy as f64 / total as f64) * 100.0
        } else {
            0.0
        };
        // Effective parallelism over the wall-clock window: how many CPUs the
        // pool kept busy on average. This is the number to compare against
        // `perf stat`'s "CPUs utilized" — `util` alone is misleading because
        // a worker that is futex-asleep while the orchestrator does serial
        // work is correctly counted as 100% idle.
        let wall = if last == 0 { 0 } else { now.wrapping_sub(last) };
        let eff = if wall > 0 {
            busy as f64 / wall as f64
        } else {
            0.0
        };
        Output::print_errorln(format_args!(
            "[threadpool {}] workers={} tasks={} wall={:.3}s busy={:.3}s idle={:.3}s util={:.1}% eff_cpus={:.2} sleeps={}",
            label,
            spawned,
            tasks,
            wall as f64 / 1e9,
            busy as f64 / 1e9,
            idle as f64 / 1e9,
            util,
            eff,
            sleeps,
        ));
    }

    pub fn wake_for_idle_events(&self) {
        // Wake all the threads to check for idle events.
        self.idle_event.wake_all();
    }

    /// Queues a task from `new_task` for every thread the pool has spawned, to run on that thread
    /// when it is next idle, and wakes them. Does not wait for any of them.
    pub fn push_idle_task_to_each_thread(&self, mut new_task: impl FnMut() -> *mut Task) {
        let mut next = self.threads.load(Ordering::Acquire);
        while let Some(thread) = NonNull::new(next) {
            // A registered worker stays in the list, and alive, until the pool shuts down:
            // `Thread::pop` walks the same links.
            let thread = bun_ptr::BackRef::from(thread);
            thread.push_idle_task(new_task());
            next = thread.next.get();
        }
        self.wake_for_idle_events();
    }
}

/// Shut down the thread pool and stop the worker threads.
impl Drop for ThreadPool {
    fn drop(&mut self) {
        if self.shutdown().spawned() > 0 {
            self.join();
        }
    }
}

/// A Task represents the unit of Work / Job / Execution that the ThreadPool schedules.
/// The user provides a `callback` which is invoked when the *Task can run on a thread.
#[repr(C)]
pub struct Task {
    pub node: Node,
    pub callback: unsafe fn(*mut Task),
}

/// A [`Task`] that counts itself out of a caller-owned [`WaitGroup`] when it finishes, so a
/// caller can schedule a batch on a shared pool and wait for *that batch* — not for the pool
/// to go idle, which on the runtime pool means waiting for every unrelated fs/crypto/etc.
/// task too (unboundedly, if one of them blocks). Embed this where you would embed `Task`
/// (it is `repr(C)` with `task` first, so a `*mut Task` handed to `run` is also the
/// `*mut CountedTask` and container-of over the embedding field still works), schedule
/// `&raw mut outer.counted.task` — a raw place projection through the *outer* struct, so the
/// callback's container-of keeps provenance over its sibling fields — then `wait()` on the group.
#[repr(C)]
pub struct CountedTask {
    pub task: Task,
    run: unsafe fn(*mut Task),
    group: *const WaitGroup,
}

// SAFETY: as `Task` (sent to one worker, never shared); `group` is only touched through
// `WaitGroup::finish_raw`, which any thread may call.
unsafe impl Send for CountedTask {}

impl CountedTask {
    /// `group` must count this task before it runs and outlive its completion (`WaitGroup::wait()`
    /// returning is that completion).
    pub fn new(run: unsafe fn(*mut Task), group: &WaitGroup) -> Self {
        Self {
            task: Task {
                node: Node::default(),
                callback: Self::run_and_finish,
            },
            run,
            group: core::ptr::from_ref(group),
        }
    }

    unsafe fn run_and_finish(task: *mut Task) {
        // The cast below and every embedder's container-of over its `CountedTask` field rely on it.
        const _: () = assert!(core::mem::offset_of!(CountedTask, task) == 0);
        let this = task.cast::<CountedTask>();
        // SAFETY: `task` is the `task` field (offset 0) of a live `CountedTask`; read both
        // fields before `run`, after which the embedding struct is the callee's to consume.
        let (run, group) = unsafe { ((*this).run, (*this).group) };
        // SAFETY: the embedder's own callback contract.
        unsafe { run(task) };
        // SAFETY: `group` counts this task and is live until this lets `wait()` return; last
        // access (see `WaitGroup::finish_raw`).
        unsafe { WaitGroup::finish_raw(group) };
    }
}

// SAFETY: `Task` is the unit handed across threads by `ThreadPool::schedule`;
// the intrusive `node.next` raw pointer is only dereferenced under the pool's
// internal synchronization (lock-free `Node.Queue` / `Node.Buffer` below). The
// auto-trait opt-out is purely from the raw `*mut Node`, not a real !Send
// invariant.
unsafe impl Send for Task {}

impl Default for Task {
    /// Placeholder for fields where the callback is installed later
    /// (e.g. by [`Batch::from_owned`]). The
    /// `unreachable` callback panics if scheduled un-initialized.
    #[inline]
    fn default() -> Self {
        // Body has no unsafe op; a safe fn item coerces to the `callback`
        // field's unsafe-fn-pointer type, so the keyword adds nothing here.
        fn unreachable_cb(_: *mut Task) {
            unreachable!("ThreadPool.Task scheduled with default() callback");
        }
        Task {
            node: Node::default(),
            callback: unreachable_cb,
        }
    }
}

impl Task {
    #[inline]
    fn from_node(node: *mut Node) -> *mut Task {
        const _: () = assert!(core::mem::offset_of!(Task, node) == 0);
        node.cast::<Task>()
    }

    /// Project `NonNull<Task>` → `NonNull<Node>` for the intrusive `node` field.
    ///
    /// `node` is the first field of `#[repr(C)] Task`, so the pointer cast is
    /// address-preserving and needs no `unsafe` deref. Single safe accessor for
    /// the recurring `addr_of_mut!((*task.as_ptr()).node)` pattern.
    #[inline]
    fn node_of(task: NonNull<Task>) -> NonNull<Node> {
        const _: () = assert!(core::mem::offset_of!(Task, node) == 0);
        task.cast::<Node>()
    }
}

/// An unordered collection of Tasks which can be submitted for scheduling as a group.
#[derive(Default)]
pub struct Batch {
    pub len: usize,
    pub(crate) head: Option<NonNull<Task>>,
    pub(crate) tail: Option<NonNull<Task>>,
}

impl Batch {
    /// Create a batch from a single task.
    pub fn from(task: *mut Task) -> Batch {
        let task = NonNull::new(task);
        if let Some(task) = task {
            // A rescheduled task may still carry the link from its last batch.
            // SAFETY: caller passes a live Task that is not currently queued.
            unsafe { (*Task::node_of(task).as_ptr()).next = ptr::null_mut() };
        }
        Batch {
            len: 1,
            head: task,
            tail: task,
        }
    }

    /// Another batch into this one, taking ownership of its tasks.
    pub fn push(&mut self, batch: Batch) {
        if batch.len == 0 {
            return;
        }
        if self.len == 0 {
            *self = batch;
        } else {
            let tail_node = Task::node_of(self.tail.unwrap());
            let new_next = batch
                .head
                .map_or(ptr::null_mut(), |h| Task::node_of(h).as_ptr());
            // SAFETY: self.len != 0 implies tail is Some; intrusive list link assignment.
            unsafe { (*tail_node.as_ptr()).next = new_next };
            self.tail = batch.tail;
            self.len += batch.len;
        }
    }
}

impl Batch {
    /// Removes the first `count` tasks, and returns them.
    fn split_off_first(&mut self, count: usize) -> Batch {
        if count >= self.len {
            return core::mem::take(self);
        }
        let mut first = Batch::default();
        for _ in 0..count {
            let task = self.head.expect("`len` counts it");
            // SAFETY: a task of this batch, which isn't queued.
            let next = unsafe { (*Task::node_of(task).as_ptr()).next };
            self.head = NonNull::new(Task::from_node(next));
            self.len -= 1;
            let task: *mut Task = task.as_ptr();
            first.push(Batch::from(task));
        }
        first
    }
}

impl ThreadPool {
    /// Loop over an array of tasks and invoke `run_fn` on each one in a different thread.
    /// **Blocks the calling thread** until all tasks are completed.
    ///
    /// This function does not shut down or deinit the thread pool.
    ///
    /// `V: Send` is required because each `values[i]` is handed (by copy or by
    /// `&mut V`) to an arbitrary worker thread; the raw-pointer round-trip
    /// through the intrusive `Task` callback would otherwise smuggle `!Send`
    /// data across threads with no compiler check.
    pub fn each<Ctx, V, F>(&self, ctx: Ctx, run_fn: F, values: &[V])
    where
        F: Fn(&Ctx, V, usize) + core::marker::Sync,
        Ctx: core::marker::Sync,
        V: Copy + core::marker::Sync + core::marker::Send,
    {
        self.each_while(ctx, run_fn, values, || {});
    }

    /// Like `each`, but calls `on_calling_thread` once the tasks are scheduled, and waits for them
    /// after it has returned.
    pub fn each_while<Ctx, V, F>(
        &self,
        ctx: Ctx,
        run_fn: F,
        values: &[V],
        on_calling_thread: impl FnOnce(),
    ) where
        F: Fn(&Ctx, V, usize) + core::marker::Sync,
        Ctx: core::marker::Sync,
        V: Copy + core::marker::Sync + core::marker::Send,
    {
        self.each_impl(
            ctx,
            move |ctx, &mut (i, value)| run_fn(ctx, value, i),
            values.len(),
            values.iter().copied().enumerate().rev(),
            on_calling_thread,
        );
    }

    /// See `limit_threads`
    pub fn allowed_threads(&self) -> usize {
        self.allowed_threads.load(Ordering::Relaxed) as usize
    }

    /// The most threads that this pool starts.
    pub fn max_threads(&self) -> usize {
        self.max_threads as usize
    }

    #[cfg(any(test, feature = "test_support"))]
    pub fn started_threads(&self) -> usize {
        usize::from(self.sync.load(Ordering::Relaxed).spawned())
    }

    /// How many threads have nothing to do right now, counting those that the pool hasn't started yet.
    pub fn available_threads(&self) -> usize {
        let sync = self.sync.load(Ordering::Relaxed);
        let allowed = self.allowed_threads.load(Ordering::Relaxed) as usize;
        let not_started = allowed.saturating_sub(usize::from(sync.spawned()));
        usize::from(sync.idle()) + not_started
    }

    /// Like `each`, but calls `run_fn` with a `&mut` to the value.
    ///
    /// `V: Send` — see [`each`](Self::each); the `&mut V` is used on a
    /// worker thread, which is a cross-thread move of the pointee.
    pub fn each_ptr<Ctx, V, F>(&self, ctx: Ctx, run_fn: F, values: &mut [V])
    where
        F: Fn(&Ctx, &mut V, usize) + core::marker::Sync,
        Ctx: core::marker::Sync,
        V: core::marker::Sync + core::marker::Send,
    {
        self.each_iter(
            ctx,
            move |ctx, (i, value)| run_fn(ctx, value, *i),
            values.len(),
            values.iter_mut().enumerate().rev(),
        );
    }

    /// Like `each_ptr`, for values that exist only for the call. `capacity` is how many to make room for.
    pub fn each_iter<Ctx, V, F>(
        &self,
        ctx: Ctx,
        run_fn: F,
        capacity: usize,
        values: impl Iterator<Item = V>,
    ) where
        F: Fn(&Ctx, &mut V) + core::marker::Sync,
        Ctx: core::marker::Sync,
        V: core::marker::Send,
    {
        self.each_impl(ctx, run_fn, capacity, values, || {});
    }

    fn each_impl<Ctx, V, F>(
        &self,
        ctx: Ctx,
        run_fn: F,
        capacity: usize,
        values: impl Iterator<Item = V>,
        on_calling_thread: impl FnOnce(),
    ) where
        F: Fn(&Ctx, &mut V) + core::marker::Sync,
        Ctx: core::marker::Sync,
        V: core::marker::Send,
    {
        struct RunnerTask<'a, Ctx, V, F> {
            task: CountedTask,
            shared: &'a (Ctx, F),
            value: V,
        }

        unsafe fn call<Ctx, V, F: Fn(&Ctx, &mut V)>(task: *mut Task) {
            // SAFETY: `task` is the field of an element of `tasks`, which `each_impl` does not
            // touch between `schedule` and the end of `wait`.
            let runner_task =
                unsafe { &mut *bun_core::from_field_ptr!(RunnerTask<Ctx, V, F>, task, task) };
            let (ctx, run_fn) = runner_task.shared;
            run_fn(ctx, &mut runner_task.value);
        }

        let shared = (ctx, run_fn);
        let group = WaitGroup::init();
        let mut tasks = Vec::with_capacity(capacity);
        tasks.extend(values.map(|value| RunnerTask {
            task: CountedTask::new(call::<Ctx, V, F>, &group),
            shared: &shared,
            value,
        }));
        if tasks.is_empty() {
            return on_calling_thread();
        }

        group.add(tasks.len());
        let mut batch = Batch::default();
        for runner_task in tasks.iter_mut() {
            batch.push(Batch::from(&raw mut runner_task.task.task));
        }
        self.schedule_all_at_once(batch);
        on_calling_thread();
        group.wait();
        // `tasks` drops here after all worker threads have finished touching it.
    }

    fn schedule_impl(&self, Batch { len, head, tail }: Batch, try_current: bool) {
        // Sanity check
        if len == 0 {
            return;
        }

        // Extract out the `Node`s from the `Task`s
        // batch.len != 0 implies head/tail are Some.
        let mut list = node::List {
            head: Task::node_of(head.unwrap()),
            tail: Task::node_of(tail.unwrap()),
        };

        let current: *mut Thread = 'blk: {
            if !try_current {
                break 'blk ptr::null_mut();
            }
            let Some(current) = NonNull::new(Thread::current()) else {
                break 'blk ptr::null_mut();
            };
            // Make sure thread is part of this thread pool, not a different one.
            // `current` is the calling worker's own stack-local `Thread` (set in
            // `ThreadRegistration::new`); BackRef invariant — pointee outlives
            // this read — holds for the `thread_pool` field load.
            if bun_ptr::BackRef::from(current).thread_pool.as_const_ptr()
                == std::ptr::from_ref::<ThreadPool>(self)
            {
                current.as_ptr()
            } else {
                ptr::null_mut()
            }
        };
        if !current.is_null() {
            // SAFETY: current is the calling thread's own Thread; exclusive access.
            unsafe {
                if (*current).run_buffer.push(&mut list).is_err() {
                    (*current).run_queue.push(&list);
                }
            }
        } else {
            self.run_queue.push(&list);
        }
        self.force_spawn();
    }

    /// Schedule a batch of tasks to be executed by some thread on the thread pool.
    pub fn schedule(&self, batch: Batch) {
        self.schedule_impl(batch, false);
    }

    /// Like `schedule`, but the calling thread wakes or starts a thread for each task, as far as there are threads.
    /// With `schedule` each thread that wakes up wakes the next, so the last of `n` begins `n` wake-ups late.
    /// Only in a pool `without_spare_threads`: the tasks of the others are too short to pay for a thread each.
    pub fn schedule_all_at_once(&self, mut batch: Batch) {
        if batch.len < 2 || self.keeps_spare_thread_awake {
            return self.schedule(batch);
        }
        let allowed = self.allowed_threads.load(Ordering::Relaxed) as usize;
        let mut sync = self.sync.load(Ordering::Relaxed);
        let to_spawn = loop {
            let without_idle_thread = batch.len.saturating_sub(sync.idle_and_unsignaled());
            let to_spawn = (allowed.min(Sync::IDLE_MASK as usize))
                .saturating_sub(usize::from(sync.spawned()))
                .min(without_idle_thread)
                .min(usize::from(bun_core::get_thread_count()));
            if to_spawn == 0 || sync.state() == SyncState::Shutdown {
                break 0;
            }
            let mut new_sync = sync;
            new_sync.set_spawned(sync.spawned() + to_spawn as u16);
            match (self.sync).cmpxchg_weak(sync, new_sync, Ordering::Relaxed, Ordering::Relaxed) {
                Some(current) => sync = current,
                None => break to_spawn,
            }
        };
        let for_new_threads = batch.split_off_first(to_spawn);
        self.schedule_for_idle_threads(&batch);
        self.spawn_for_each(for_new_threads);
    }

    fn schedule_for_idle_threads(&self, batch: &Batch) {
        let (Some(head), Some(tail)) = (batch.head, batch.tail) else {
            return;
        };
        self.run_queue.push(&node::List {
            head: Task::node_of(head),
            tail: Task::node_of(tail),
        });
        let mut sync = self.sync.load(Ordering::Relaxed);
        let summoned = loop {
            let summoned = batch.len.min(sync.idle_and_unsignaled()) as u16;
            if summoned == 0 {
                break 0;
            }
            let mut new_sync = sync;
            new_sync.set_idle(sync.idle() - summoned);
            new_sync.set_summoned(sync.summoned() + summoned);
            // Release: pairs with the Acquire of the thread that answers in `wait()`, which then sees the tasks.
            match (self.sync).cmpxchg_weak(sync, new_sync, Ordering::Release, Ordering::Relaxed) {
                Some(current) => sync = current,
                None => break summoned,
            }
        };
        if summoned > 0 {
            self.idle_event.wake(u32::from(summoned));
        }
        if usize::from(summoned) < batch.len {
            self.force_spawn();
        }
    }

    /// Starts a thread for each task, which runs that task first. `spawned` already counts these threads.
    fn spawn_for_each(&self, mut batch: Batch) {
        struct FirstTask(NonNull<Task>);
        // SAFETY: as `Task`.
        unsafe impl Send for FirstTask {}

        // Linux looks harder for an idle core for a thread that wakes up than for one that is new, which can wait behind
        // a busy one for the rest of its time slice. So the new threads sleep until all of them are there.
        let are_all_spawned = std::sync::Arc::new(AtomicU32::new(0));
        scopeguard::defer! {
            are_all_spawned.store(1, Ordering::Release);
            Futex::wake(&are_all_spawned, u32::MAX);
        }
        while batch.len > 0 {
            let first = batch.split_off_first(1);
            let task = FirstTask(first.head.expect("one task"));
            let pool = bun_ptr::BackRef::new(self);
            let gate = std::sync::Arc::clone(&are_all_spawned);
            let spawned = std::thread::Builder::new()
                .stack_size(self.stack_size as usize)
                .spawn(move || {
                    let task = task;
                    while gate.load(Ordering::Acquire) == 0 {
                        Futex::wait_forever(&gate, 0);
                    }
                    drop(gate);
                    Thread::run(pool, Some(task.0))
                });
            if let Err(err) = spawned {
                batch.push(first);
                self.unregister_refused(batch.len, &err);
                self.schedule(batch);
                // `notified` can be from when these threads were counted, and then nobody answers it.
                return self.notify_slow(false);
            }
        }
    }

    /// `spawned` counts `count` threads that the OS hasn't started.
    #[cold]
    fn unregister_refused(&self, count: usize, err: &std::io::Error) {
        for _ in 0..count {
            // SAFETY: `&self` keeps the pool live; `None` makes `unregister` return right after the decrement.
            unsafe { Self::unregister(self, None) };
        }
        // The threads there are take the tasks. With none they would wait forever.
        if !self.has_workers() && EXITS_WITHOUT_ANY_THREAD.load(Ordering::Relaxed) {
            exit_spawn_failed(err);
        }
    }

    /// This function should only be called from threads that are part of the thread pool.
    pub fn schedule_inside_thread_pool(&self, batch: Batch) {
        self.schedule_impl(batch, true);
    }

    /// False: the OS refused the first worker (or nothing was scheduled), and what is queued never runs.
    pub fn has_workers(&self) -> bool {
        self.sync.load(Ordering::Relaxed).spawned() > 0
    }

    fn force_spawn(&self) {
        // Try to notify a thread
        let is_waking = false;
        self.notify(is_waking);
    }

    #[inline(always)]
    fn notify(&self, is_waking: bool) {
        // Fast path to check the Sync state to avoid calling into notify_slow().
        // If we're waking, then we need to update the state regardless
        if !is_waking {
            // Must be an RMW, not a load: an RMW participates in `sync`'s modification
            // order, so if we observe notified=true here, the worker's later acquire-CAS
            // that clears it synchronizes-with this release and will see the task we just
            // pushed. A plain load (even .seq_cst) allows "we see stale notified=true AND
            // worker sees run_queue empty" → task stranded
            let sync = self.sync.fetch_or(Sync::zero(), Ordering::Release);
            if sync.notified() {
                return;
            }
        }

        self.notify_slow(is_waking);
    }
}

pub const POOL_THREAD_STACK_SIZE: u32 =
    if cfg!(bun_asan) { 8 } else { 1 } * DEFAULT_THREAD_STACK_SIZE;

pub const DEFAULT_THREAD_STACK_SIZE: u32 = {
    // 4mb
    const DEFAULT: u32 = 4 * 1024 * 1024;
    #[cfg(windows)]
    {
        // `std::thread::Builder::stack_size` passes
        // `STACK_SIZE_PARAM_IS_A_RESERVATION` to `CreateThread`, so the value
        // here is the *reserve* size, not the commit size. A 4 MB reserve is
        // not enough: the deeply-nested-AST stress tests
        // (`lots-of-for-loop.js`, 15k nested `for`) overflow on a 4 MB
        // worker stack before the parser's `StackCheck` can fire (each
        // `parse_stmt`→`t_for` cycle is small enough that 15k levels fit, but
        // the visit/print passes that follow do not). Reserve the same 18 MB
        // the PE header gives the main thread (`/STACK:0x1200000` — see
        // scripts/build/flags.ts).
        let _ = DEFAULT;
        0x1200000
    }
    #[cfg(all(not(target_os = "macos"), not(windows)))]
    {
        DEFAULT
    }
    #[cfg(target_os = "macos")]
    {
        // 16384 is the page size on arm64
        // macOS and a safe multiple of the 4096-byte x64 page size.
        const PAGE_SIZE_MAX: u32 = 16384;
        let size = DEFAULT - (DEFAULT % PAGE_SIZE_MAX);
        // stack size must be a multiple of page_size
        // macOS will fail to spawn a thread if the stack size is not a multiple of page_size
        assert!(
            size.is_multiple_of(PAGE_SIZE_MAX),
            "Thread stack size is not a multiple of page size"
        );
        size
    }
};

/// Set in a process that runs an ahead-of-time compiled program, which starts
/// its threads late, when a limit on threads may have been reached, and in one
/// that compiles such a program.
static EXITS_WITHOUT_ANY_THREAD: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);

/// From now on, a pool that cannot start its first thread prints an error and exits the process.
pub fn exit_without_any_thread() {
    EXITS_WITHOUT_ANY_THREAD.store(true, Ordering::Relaxed);
}

#[unsafe(no_mangle)]
extern "C" fn Bun__ThreadPool__exitWithoutAnyThread() {
    exit_without_any_thread();
}

/// A refused thread is the environment's limit, not a bug: no crash reporter.
#[cold]
#[inline(never)]
fn exit_spawn_failed(err: &std::io::Error) -> ! {
    bun_core::err_generic!("Failed to start a thread of the thread pool: {}", err);
    if err.raw_os_error() == Some(libc::EAGAIN) {
        bun_core::note!(
            "The process or thread limit may have been reached (ulimit -u, or the container's pids limit); raise it or reduce concurrency"
        );
    }
    bun_core::Global::crash()
}

// NOTE: a `prewarm_mimalloc_numa()` helper was tried here to call
// `_mi_os_numa_node_count()` once on the spawning thread so workers don't race
// the `/sys/devices/system/node/node%u` slow path, but mimalloc is built as
// `-x c++` (see scripts/build/deps/mimalloc.ts `lang: "cxx"`) so that internal
// symbol is C++-mangled (`_Z22_mi_os_numa_node_countv`) and not reachable via
// `extern "C"`. Left for a follow-up that adds an `extern "C"` shim.

impl ThreadPool {
    /// Warm the thread pool up to the given number of threads.
    /// https://www.youtube.com/watch?v=ys3qcbO5KWw
    pub fn warm(&self, count: u16) {
        // Thread counts are 14-bit fields in `Sync`; truncate to 14 bits.
        let target = count.min((u64::from(self.max_threads) & Sync::IDLE_MASK) as u16);
        let mut sync = self.sync.load(Ordering::Relaxed);
        while sync.spawned() < target {
            let mut new_sync = sync;
            new_sync.set_spawned(new_sync.spawned() + 1);
            if let Some(current) =
                self.sync
                    .cmpxchg_weak(sync, new_sync, Ordering::Release, Ordering::Relaxed)
            {
                sync = current;
                continue;
            }
            let stack_size = self.stack_size as usize;
            // `BackRef<ThreadPool>: Send` (ThreadPool is `Sync`); pool's `join()`
            // waits for every worker, so the back-reference invariant holds.
            let pool = bun_ptr::BackRef::new(self);
            match std::thread::Builder::new()
                .stack_size(stack_size)
                .spawn(move || Thread::run(pool, None))
            {
                Ok(_handle) => {
                    // Dropping JoinHandle detaches the thread.
                }
                Err(_) => {
                    // SAFETY: `&self` keeps the pool live; `None` makes
                    // `unregister` return right after undoing the `spawned`
                    // increment CAS'd above (no per-thread wait past notify).
                    return unsafe { Self::unregister(self, None) };
                }
            }
            sync = new_sync;
        }
    }

    #[inline(never)]
    fn notify_slow(&self, is_waking: bool) {
        let mut sync = self.sync.load(Ordering::Relaxed);
        while sync.state() != SyncState::Shutdown {
            let can_wake = is_waking || (sync.state() == SyncState::Pending);
            if is_waking {
                debug_assert!(sync.state() == SyncState::Waking);
            }

            // A scheduler that finds the pool "waking" only sets `notified`, and leaves the rest to the waking thread.
            let can_wake = can_wake
                && (!is_waking
                    || self.keeps_spare_thread_awake
                    || sync.notified()
                    || self.has_waiting_task());

            let can_spawn = (sync.spawned() as u32) < self.allowed_threads.load(Ordering::Relaxed);

            let mut new_sync = sync;
            new_sync.set_notified(true);
            if can_wake && sync.idle() > 0 {
                // wake up an idle thread
                new_sync.set_state(SyncState::Signaled);
            } else if can_wake && can_spawn {
                // spawn a new thread
                new_sync.set_state(SyncState::Signaled);
                new_sync.set_spawned(new_sync.spawned() + 1);
            } else if is_waking {
                // no other thread to pass on "waking" status
                new_sync.set_state(SyncState::Pending);
                if !can_wake {
                    // No task waits. The next scheduler has to see that nobody has been notified.
                    new_sync.set_notified(false);
                }
            } else if sync.notified() {
                // nothing to update
                return;
            }

            // Release barrier synchronizes with Acquire in wait()
            // to ensure pushes to run queues happen before observing a posted notification.
            sync =
                match self
                    .sync
                    .cmpxchg_weak(sync, new_sync, Ordering::Release, Ordering::Relaxed)
                {
                    Some(cur) => cur,
                    None => {
                        // We signaled to notify an idle thread
                        if can_wake && sync.idle() > 0 {
                            return self.idle_event.notify();
                        }

                        // We signaled to spawn a new thread
                        if can_wake && can_spawn {
                            let stack_size = self.stack_size as usize;
                            // `BackRef<ThreadPool>: Send`; see `warm()`.
                            let pool = bun_ptr::BackRef::new(self);
                            match std::thread::Builder::new()
                                .stack_size(stack_size)
                                .spawn(move || Thread::run(pool, None))
                            {
                                Ok(_handle) => {
                                    // detach by dropping
                                }
                                Err(err) => self.unregister_refused(1, &err),
                            }
                            return;
                        }

                        return;
                    }
                };
        }
    }

    #[inline(never)]
    fn wait(&self, _is_waking: bool) -> Result<Woken, WaitError> {
        let mut is_idle = false;
        let mut is_waking = _is_waking;
        let mut sync = self.sync.load(Ordering::Relaxed);

        loop {
            if sync.state() == SyncState::Shutdown {
                return Err(WaitError::Shutdown);
            }
            if is_waking {
                debug_assert!(sync.state() == SyncState::Waking);
            }

            if is_idle && sync.summoned() > 0 {
                let mut new_sync = sync;
                new_sync.set_summoned(sync.summoned() - 1);
                sync = match self.sync.cmpxchg_weak(
                    sync,
                    new_sync,
                    Ordering::Acquire,
                    Ordering::Relaxed,
                ) {
                    Some(cur) => cur,
                    None => return Ok(Woken::Summoned),
                };
            // Consume a notification made by notify().
            } else if sync.notified() {
                let mut new_sync = sync;
                new_sync.set_notified(false);
                if is_idle {
                    new_sync.set_idle(new_sync.idle() - 1);
                }
                if sync.state() == SyncState::Signaled {
                    new_sync.set_state(SyncState::Waking);
                }

                // Acquire barrier synchronizes with notify()
                // to ensure that pushes to run queue are observed after wait() returns.
                sync = match self.sync.cmpxchg_weak(
                    sync,
                    new_sync,
                    Ordering::Acquire,
                    Ordering::Relaxed,
                ) {
                    Some(cur) => cur,
                    None => {
                        let is_waking = is_waking || (sync.state() == SyncState::Signaled);
                        return Ok(Woken::Notified { is_waking });
                    }
                };
            } else if !is_idle {
                let mut new_sync = sync;
                new_sync.set_idle(new_sync.idle() + 1);
                if is_waking {
                    new_sync.set_state(SyncState::Pending);
                }

                sync = match self.sync.cmpxchg_weak(
                    sync,
                    new_sync,
                    Ordering::Relaxed,
                    Ordering::Relaxed,
                ) {
                    Some(cur) => cur,
                    None => {
                        is_waking = false;
                        is_idle = true;
                        continue;
                    }
                };
            } else {
                if stats_enabled() {
                    self.stats.sleeps.fetch_add(1, Ordering::Relaxed);
                }

                // `current` is the calling worker's own stack-local `Thread`;
                // BackRef invariant (pointee outlives holder) holds for the
                // `&self` `drain_idle_events` calls in `Event::wait`.
                let current = NonNull::new(Thread::current()).map(bun_ptr::BackRef::from);
                // A thread that was woken for a notification may have answered a summons instead, and the other way round.
                let is_wanted = || {
                    let sync = self.sync.load(Ordering::Relaxed);
                    sync.summoned() > 0 || sync.notified()
                };
                self.idle_event.wait(current.as_deref(), &is_wanted);
                sync = self.sync.load(Ordering::Relaxed);
            }
        }
    }

    /// Marks the thread pool as shutdown, and returns the previous `Sync`.
    #[inline(never)]
    fn shutdown(&self) -> Sync {
        let mut sync = self.sync.load(Ordering::Relaxed);
        loop {
            let mut new_sync = sync;
            new_sync.set_notified(true);
            new_sync.set_state(SyncState::Shutdown);
            new_sync.set_idle(0);
            new_sync.set_summoned(0);

            // Full barrier to synchronize with both wait() and notify()
            sync = match self
                .sync
                .cmpxchg_weak(sync, new_sync, Ordering::AcqRel, Ordering::Relaxed)
            {
                Some(cur) => cur,
                None => {
                    // Wake up any threads sleeping on the idle_event.
                    // TODO: I/O polling notification here.
                    if sync.idle() > 0 || sync.summoned() > 0 {
                        self.idle_event.shutdown();
                    }
                    return sync;
                }
            };
        }
    }

    /// # Safety
    /// `pool` is the worker's owning pool. After `(*pool).join_event.notify()`
    /// the joiner may return and the pool may be **deallocated**, so this fn
    /// takes `*const Self` (no `&self` protector) and never touches `pool`
    /// past that point — the shutdown chain follows worker-stack `.next` links.
    unsafe fn unregister(pool: *const Self, maybe_thread: Option<&Thread>) {
        // Un-spawn one thread, either due to a failed OS thread spawning or the thread is exiting.
        let one_spawned = {
            let mut s = Sync::zero();
            s.set_spawned(1);
            s
        };
        // SAFETY: `pool` is live until at least the `join_event.notify()` below
        // wakes the joiner.
        let sync = unsafe { (*pool).sync.fetch_sub(one_spawned, Ordering::Release) };
        debug_assert!(sync.spawned() > 0);

        // The last thread to exit must wake up the thread pool join()er
        // who will start the chain to shutdown all the threads.
        if sync.state() == SyncState::Shutdown && sync.spawned() == 1 {
            // SAFETY: `pool` is live until this notify wakes the joiner (same
            // invariant as the `fetch_sub` above); not touched after this line.
            unsafe { (*pool).join_event.notify() };
        }
        // ── `*pool` may be invalid past this point. ──

        // If this is a thread pool thread, wait for a shutdown signal by the thread pool join()er.
        let Some(thread) = maybe_thread else {
            return;
        };
        thread.join_event.wait(None, &|| false);

        // After receiving the shutdown signal, shutdown the next thread in the pool.
        // We have to do that without touching the thread pool itself since its memory is invalidated by now.
        // So just follow our .next link.
        let Some(next_thread) = NonNull::new(thread.next.get()) else {
            return;
        };
        // `next_thread` is a registered worker still blocked in
        // `join_event.wait()`; the BackRef invariant (pointee outlives holder)
        // holds for the duration of this `notify()` call.
        bun_ptr::BackRef::from(next_thread).join_event.notify();
    }

    /// For a pool that had threads at `shutdown()`.
    fn join(&self) {
        // Also if `spawned` is 0 by now: the last thread uses `join_event` after its decrement.
        self.join_event.wait(None, &|| false);

        // Acquire: what each thread did to the pool before its decrement happens before the drop.
        let sync = self.sync.load(Ordering::Acquire);
        debug_assert!(sync.state() == SyncState::Shutdown);
        debug_assert!(sync.spawned() == 0);

        // If there are threads, start off the chain sending it the shutdown signal.
        // The thread receives the shutdown signal and sends it to the next thread, and the next..
        let Some(thread) = NonNull::new(self.threads.load(Ordering::Acquire)) else {
            return;
        };
        // `thread` is a registered worker blocked in `join_event.wait()`;
        // BackRef invariant (pointee outlives holder) holds for this
        // `notify()` call.
        bun_ptr::BackRef::from(thread).join_event.notify();
    }
}

/// Why `ThreadPool::wait` returned.
enum Woken {
    Notified {
        is_waking: bool,
    },
    /// One task of the pool's queue is for this thread, and the others have threads of their own.
    Summoned,
}

#[derive(thiserror::Error, Debug, strum::IntoStaticStr)]
enum WaitError {
    #[error("Shutdown")]
    Shutdown,
}

// `repr(C)` pins field order: the work-steal loop in
// `Thread::pop` chases `(*target).next`, and keeping `next`/`target` at offsets
// 0/8 means that load hits the same cache line that already holds the
// `run_queue` header it reads immediately after. With the default `repr(Rust)`
// the compiler is free to reorder fields (the 4-byte `Event` invites it),
// which profiled ~43% hotter on the steal traversal.
#[repr(C)]
pub struct Thread {
    /// Its worker sets it before the CAS that publishes the `Thread`; after that it is only read.
    next: Cell<*mut Thread>,
    /// Only its own worker reads or writes it, in `pop`.
    target: Cell<*mut Thread>,
    join_event: Event,
    run_queue: node::Queue,
    idle_queue: node::Queue,
    run_buffer: node::Buffer,
    thread_pool: bun_ptr::BackRef<ThreadPool>,
}

thread_local! {
    static CURRENT: Cell<*mut Thread> = const { Cell::new(ptr::null_mut()) };
}

/// RAII scope for a worker thread's active lifetime: publishes `thread` as
/// `CURRENT` and registers it with `pool` on construction; on drop, unregisters
/// from the pool and clears `CURRENT`.
///
/// `pool` is a [`BackRef`]: the pool's `join()` blocks on every registered
/// worker, so it strictly outlives this guard.
struct ThreadRegistration<'a> {
    pool: bun_ptr::BackRef<ThreadPool>,
    thread: &'a Thread,
}

impl<'a> ThreadRegistration<'a> {
    /// SAFETY: `pool` counts the calling thread in `spawned`. The guard must be dropped, not
    /// leaked: until then `CURRENT` and `pool` point to `thread`.
    unsafe fn new(pool: &ThreadPool, thread: &'a Thread) -> Self {
        CURRENT.with(|c| c.set(ptr::from_ref(thread).cast_mut()));
        // Push the thread onto the threads stack in a lock-free manner.
        let mut threads = pool.threads.load(Ordering::Relaxed);
        loop {
            thread.next.set(threads);
            match pool.threads.compare_exchange_weak(
                threads,
                ptr::from_ref(thread).cast_mut(),
                Ordering::Release,
                Ordering::Relaxed,
            ) {
                Ok(_) => break,
                Err(cur) => threads = cur,
            }
        }
        Self {
            pool: bun_ptr::BackRef::new(pool),
            thread,
        }
    }
}

impl Drop for ThreadRegistration<'_> {
    fn drop(&mut self) {
        // SAFETY: `pool` is the pool this worker is registered with and counted in
        // (`new`'s contract). `unregister` takes `*const` (not the
        // `BackRef`) because the pool may be freed by the joiner before it
        // returns — see `unregister`'s doc.
        unsafe { ThreadPool::unregister(self.pool.as_const_ptr(), Some(self.thread)) };
        CURRENT.with(|c| c.set(ptr::null_mut()));
    }
}

static COUNTER: AtomicU32 = AtomicU32::new(0);

#[inline]
fn now_ns() -> u64 {
    // CLOCK_MONOTONIC nanoseconds; only used when `stats_enabled()`.
    #[cfg(unix)]
    {
        // `&mut libc::timespec` is ABI-identical to libc's `struct timespec *`
        // (thin non-null pointer to a `#[repr(C)]` struct); the type encodes
        // the only pointer-validity precondition, so `safe fn` discharges the
        // link-time proof and the call needs no `unsafe` block.
        unsafe extern "C" {
            safe fn clock_gettime(
                clk_id: libc::clockid_t,
                tp: &mut libc::timespec,
            ) -> core::ffi::c_int;
        }
        let mut ts = libc::timespec {
            tv_sec: 0,
            tv_nsec: 0,
        };
        clock_gettime(libc::CLOCK_MONOTONIC, &mut ts);
        (ts.tv_sec as u64)
            .wrapping_mul(1_000_000_000)
            .wrapping_add(ts.tv_nsec as u64)
    }
    #[cfg(not(unix))]
    {
        use std::time::Instant;
        static START: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
        START.get_or_init(Instant::now).elapsed().as_nanos() as u64
    }
}

impl Thread {
    #[inline]
    pub fn current() -> *mut Thread {
        CURRENT.with(|c| c.get())
    }

    pub fn push_idle_task(&self, task: *mut Task) {
        let node_ptr = Task::node_of(NonNull::new(task).expect("non-null task"));
        let list = node::List {
            head: node_ptr,
            tail: node_ptr,
        };
        self.idle_queue.push(&list);
    }

    /// Thread entry point which runs a worker for the ThreadPool
    fn run(thread_pool: bun_ptr::BackRef<ThreadPool>, mut first_task: Option<NonNull<Task>>) {
        // No args, no preconditions; marks this OS thread as a mimalloc
        // threadpool worker so deferred frees are processed eagerly. `safe fn`
        // (Rust 2024) discharges the link-time proof so no `unsafe` block.
        unsafe extern "C" {
            safe fn mi_thread_set_in_threadpool();
        }
        mi_thread_set_in_threadpool();

        {
            let mut counter_buf = [0u8; 100];
            let int = COUNTER.fetch_add(1, Ordering::SeqCst);
            // Format into the buffer, track written
            // length via the advancing &mut [u8] cursor, then NUL-terminate.
            use std::io::Write;
            let len = {
                let mut cur: &mut [u8] = &mut counter_buf[..99];
                let before = cur.len();
                match write!(&mut cur, "{} {}", thread_pool.get().name, int) {
                    Ok(()) => before - cur.len(),
                    Err(_) => 0,
                }
            };
            let named = if len > 0 {
                bun_core::ZStr::nul_terminate(&mut counter_buf, len)
            } else {
                bun_core::zstr!("Bun Pool")
            };
            // Pools whose tasks never consult `StackCheck` (install, HTTP) opt
            // out via `needs_stack_bounds = false` so we don't pull in
            // `Bun__StackCheck__initialize` → `WTF::StackBounds` and fault the
            // JSC `.text` pages on the `bun install` cold path. Bundler/parser
            // pools leave it `true` (the parser's recursion guard reads the
            // WTF stack-end this initializes).
            if thread_pool.get().needs_stack_bounds {
                Output::Source::configure_named_thread(named);
            } else {
                Output::Source::configure_named_thread_no_js(named);
            }
        }

        let self_ = Thread {
            next: Cell::new(ptr::null_mut()),
            target: Cell::new(ptr::null_mut()),
            join_event: Event::default(),
            run_queue: node::Queue::default(),
            idle_queue: node::Queue::default(),
            run_buffer: node::Buffer::default(),
            thread_pool,
        };
        // `BackRef` invariant: pool's `join()` waits for every worker, so the
        // pointee outlives this fn. Hoist a single shared ref for the hot loop.
        let pool: &ThreadPool = thread_pool.get();
        // SAFETY: `warm` and `notify_slow` count a thread in `spawned` before they start it. The
        // guard is a local declared after `self_`, so it is dropped first.
        let _registration = unsafe { ThreadRegistration::new(pool, &self_) };

        let stats = stats_enabled();
        let mut is_waking = false;
        loop {
            let wait_start = if stats { now_ns() } else { 0 };
            let mut own = first_task.take().map(Task::node_of);
            let woken = match own {
                Some(_) => Ok(Woken::Notified { is_waking: false }),
                None => pool.wait(is_waking),
            };
            is_waking = match woken {
                Ok(Woken::Notified { is_waking }) => is_waking,
                Ok(Woken::Summoned) => {
                    own = pool.run_queue.pop_one();
                    false
                }
                Err(_) => {
                    // `shutdown()` raced `wake_for_idle_events()`: the bundler
                    // pushes per-worker `drop_task`s into `idle_queue`, wakes
                    // us, then immediately drops the (CLI-owned) pool — and
                    // `wait()` observes `Shutdown` before it gets to
                    // `drain_idle_events`. Run them once on the way out so the
                    // worker thread tears down its own `Worker`
                    // (whose `ThreadLocalArena` is mimalloc thread-local and
                    // must be freed here, not from the bundler thread).
                    self_.drain_idle_events();
                    return;
                }
            };
            if stats {
                pool.stats
                    .idle_ns
                    .fetch_add(now_ns().wrapping_sub(wait_start), Ordering::Relaxed);
            }

            let not_stolen = |node| node::Stole {
                node,
                pushed: false,
            };
            while let Some(result) = own.take().map(not_stolen).or_else(|| self_.pop(pool)) {
                if result.pushed || is_waking {
                    pool.notify(is_waking);
                }
                is_waking = false;

                let task = Task::from_node(result.node.as_ptr());
                let task_start = if stats { now_ns() } else { 0 };
                // SAFETY: task is a live scheduled Task; callback contract is `unsafe fn(*mut Task)`.
                unsafe { ((*task).callback)(task) };
                if stats {
                    pool.stats
                        .busy_ns
                        .fetch_add(now_ns().wrapping_sub(task_start), Ordering::Relaxed);
                    pool.stats.tasks.fetch_add(1, Ordering::Relaxed);
                }
            }

            Output::flush();
            self_.drain_idle_events();
        }
    }

    /// Returns how many it ran.
    pub(crate) fn drain_idle_events(&self) -> usize {
        let Ok(mut consumer) = self.idle_queue.try_acquire_consumer() else {
            return 0;
        };
        let mut ran = 0;
        while let Some(node) = consumer.pop() {
            let task = Task::from_node(node);
            // SAFETY: `task` was dequeued from this thread's idle queue; it is a
            // live scheduled `Task` whose `callback` was set by the producer.
            unsafe { ((*task).callback)(task) };
            ran += 1;
        }
        ran
    }

    /// Try to dequeue a Node/Task from the ThreadPool.
    /// Spurious reports of dequeue() returning empty are allowed.
    ///
    /// Takes `&ThreadPool` (not `*const`) — the sole caller (`run()`) has
    /// already proved liveness once (`join()` waits on every registered
    /// worker), so the per-access raw-pointer derefs that the `*const`
    /// signature forced are gone.
    pub(crate) fn pop(&self, thread_pool: &ThreadPool) -> Option<node::Stole> {
        // Check our local buffer first
        if let Some(node) = self.run_buffer.pop() {
            return Some(node::Stole {
                node,
                pushed: false,
            });
        }

        // Then check our local queue
        if let Some(stole) = self.run_buffer.consume(&self.run_queue) {
            return Some(stole);
        }

        // Then the global queue
        if let Some(stole) = self.run_buffer.consume(&thread_pool.run_queue) {
            return Some(stole);
        }

        // Then try work stealing from other threads
        let mut num_threads = thread_pool.sync.load(Ordering::Relaxed).spawned();
        while num_threads > 0 {
            // Traverse the stack of registered threads on the thread pool
            let target = if !self.target.get().is_null() {
                self.target.get()
            } else {
                let t = thread_pool.threads.load(Ordering::Acquire);
                if t.is_null() {
                    unreachable!();
                }
                t
            };
            // SAFETY: target is a registered Thread in the lock-free stack.
            self.target.set(unsafe { (*target).next.get() });

            // Try to steal from their queue first to avoid contention (the target steal's from queue last).
            // SAFETY: target is a registered Thread in the lock-free stack, alive until join().
            if let Some(stole) = self.run_buffer.consume(unsafe { &(*target).run_queue }) {
                return Some(stole);
            }

            // Skip stealing from the buffer if we're the target.
            // We still steal from our own queue above given it may have just been locked the first time we tried.
            if ptr::eq(target, self) {
                num_threads -= 1;
                continue;
            }

            // Steal from the buffer of a remote thread as a last resort
            // SAFETY: target is a registered Thread in the lock-free stack, alive until join().
            if let Some(stole) = self.run_buffer.steal(unsafe { &(*target).run_buffer }) {
                return Some(stole);
            }

            num_threads -= 1;
        }

        None
    }
}

/// An event which stores 1 semaphore token and is multi-threaded safe.
/// The event can be shutdown(), waking up all wait()ing threads and
/// making subsequent wait()'s return immediately.
/// `wake_all()` sends every waiter back through its idle queue without posting a token.
struct Event {
    state: AtomicU32,
}

impl Default for Event {
    fn default() -> Self {
        Event {
            state: AtomicU32::new(Self::EMPTY),
        }
    }
}

impl Event {
    // The low two bits of `state`.
    const EMPTY: u32 = 0;
    const WAITING: u32 = 1;
    const NOTIFIED: u32 = 2;
    const SHUTDOWN: u32 = 3;
    const STATE_MASK: u32 = 0b11;
    /// The rest of `state` counts `wake_all()` calls, so one that lands between a waiter's
    /// last look at its idle queue and its futex wait changes the word the waiter sleeps on.
    const EPOCH_ONE: u32 = 0b100;

    /// Wait for and consume a notification
    /// or wait for the event to be shutdown entirely.
    ///
    /// `worker` has its idle queue drained before each sleep: `wake_all()` wakes every
    /// waiter without handing out a notification, so they all come back here.
    ///
    /// Also returns once `is_over` is true. Whoever makes it true calls `wake()` afterwards.
    #[inline(never)]
    fn wait(&self, worker: Option<&Thread>, is_over: &dyn Fn() -> bool) {
        let mut acquire_with: u32 = Self::EMPTY;
        let mut word = self.state.load(Ordering::Relaxed);
        let mut is_idle: bool = false;
        let mut has_swept: bool = false;

        loop {
            let epoch = word & !Self::STATE_MASK;
            let state = word & Self::STATE_MASK;

            // If we're shutdown then exit early.
            // Acquire barrier to ensure operations before the shutdown() are seen after the wait().
            // Shutdown is rare so it's better to have an Acquire barrier here instead of on CAS failure + load which are common.
            if state == Self::SHUTDOWN {
                fence(Ordering::Acquire);
                return;
            }

            // Consume a notification when it pops up.
            // Acquire barrier to ensure operations before the notify() appear after the wait().
            if state == Self::NOTIFIED {
                match self.state.compare_exchange_weak(
                    word,
                    epoch | acquire_with,
                    Ordering::Acquire,
                    Ordering::Relaxed,
                ) {
                    Ok(_) => return,
                    Err(cur) => word = cur,
                }
                continue;
            }

            // There is no notification to consume, we should wait on the event by ensuring its WAITING.
            if state != Self::WAITING {
                match self.state.compare_exchange_weak(
                    word,
                    epoch | Self::WAITING,
                    Ordering::Relaxed,
                    Ordering::Relaxed,
                ) {
                    Ok(_) => {
                        // fall through to futex wait
                    }
                    Err(cur) => {
                        word = cur;
                        continue;
                    }
                }
            }

            if let Some(worker) = worker {
                // A `wake_all()` from here on changes the word the futex wait below expects. The
                // fence puts the idle tasks of the one whose epoch `word` has in the queue.
                fence(Ordering::Acquire);
                if worker.drain_idle_events() != 0 {
                    // What the tasks freed is there for the fallback sweep below to give back.
                    has_swept = false;
                }
                if is_over() {
                    return;
                }
            }

            // Wait on the event until a notify() or shutdown().
            // If we wake up to a notification, we must acquire it with WAITING instead of EMPTY
            // since there may be other threads sleeping on the Futex who haven't been woken up yet.
            //
            // Acquiring to WAITING will make the next notify() or shutdown() wake a sleeping futex thread
            // who will either exit on SHUTDOWN or acquire with WAITING again, ensuring all threads are awoken.
            // This unfortunately results in the last notify() or shutdown() doing an extra futex wake but that's fine.
            // Idle only once a wait TIMED OUT: 100ms without work, not parking between tasks
            // (sweeping on every park cost ~13% of vite preview rps). The locals are reset when
            // notify() returns; a racing notify() stays NOTIFIED, never lost.
            //
            // An idle thread hands its heaps to mimalloc's scavenger for the wait that has no
            // timeout: one sweep never takes the free blocks of a large page that was just
            // allocated from, and the scavenger comes back for them while this thread sleeps.
            // SAFETY: nothing allocates or frees on this thread until `mi_on_thread_idle_end` below.
            let handed_off = is_idle && unsafe { bun_alloc::mimalloc::mi_on_thread_idle_start() };
            if is_idle && !handed_off && !has_swept {
                // No scavenger to hand off to.
                has_swept = true;
                bun_alloc::mimalloc::mi_on_thread_idle();
            }
            let timeout_ns: Option<u64> = if !is_idle {
                Some(100_000_000) // 100ms
            } else {
                None
            };
            let timed_out = Futex::wait(&self.state, epoch | Self::WAITING, timeout_ns).is_err();
            if handed_off {
                bun_alloc::mimalloc::mi_on_thread_idle_end();
            }
            is_idle |= timed_out;
            word = self.state.load(Ordering::Relaxed);
            acquire_with = Self::WAITING;
        }
    }

    /// Post a notification to the event if it doesn't have one already
    /// then wake up a waiting thread if there is one as well.
    fn notify(&self) {
        // The waiter of a `join_event` frees it once it has the notification.
        let state_ptr = &raw const self.state;
        let mut word = self.state.load(Ordering::Relaxed);
        loop {
            if word & Self::STATE_MASK == Self::SHUTDOWN {
                return;
            }
            // Release barrier to ensure any operations before this happen before the wait() in the other threads.
            match self.state.compare_exchange_weak(
                word,
                (word & !Self::STATE_MASK) | Self::NOTIFIED,
                Ordering::Release,
                Ordering::Relaxed,
            ) {
                Ok(_) => break,
                Err(cur) => word = cur,
            }
        }
        // Nobody is parked unless the state was WAITING. A waiter can also be parked while it is
        // EMPTY or NOTIFIED (a consumer that never parked took a notification and put EMPTY
        // back); the next notify() re-arms and wakes it.
        if word & Self::STATE_MASK == Self::WAITING {
            Futex::wake_raw(state_ptr, 1);
        }
    }

    /// Marks the event as shutdown, making all future wait()'s return immediately.
    /// Then wakes up any threads currently waiting on the Event.
    fn shutdown(&self) {
        // SHUTDOWN is every state bit. It happens once, so it wakes whatever the state was:
        // a waiter parked under EMPTY or NOTIFIED (see `notify`) has no later wake to count on.
        self.state.fetch_or(Self::SHUTDOWN, Ordering::Release);
        Futex::wake(&self.state, u32::MAX);
    }

    /// Wakes every waiter to look at its idle queue. Posts no notification: each of them
    /// goes back to waiting.
    fn wake_all(&self) {
        self.wake(u32::MAX);
    }

    /// `wake_all` for at most `count` of the waiters that are asleep.
    fn wake(&self, count: u32) {
        // Release: pairs with the fence in `wait`.
        self.state.fetch_add(Self::EPOCH_ONE, Ordering::Release);
        Futex::wake(&self.state, count);
    }
}

/// Linked list intrusive memory node and lock-free data structures to operate with it
#[repr(C)]
#[derive(Default)]
pub struct Node {
    pub next: *mut Node,
}

pub mod node {
    use super::*;

    /// A linked list of Nodes
    pub(crate) struct List {
        pub(crate) head: NonNull<Node>,
        pub(crate) tail: NonNull<Node>,
    }

    #[derive(thiserror::Error, Debug, strum::IntoStaticStr)]
    pub(crate) enum ConsumerError {
        #[error("Empty")]
        Empty,
        #[error("Contended")]
        Contended,
    }

    /// An unbounded multi-producer-(non blocking)-multi-consumer queue of Node pointers.
    pub(crate) struct Queue {
        // An address and two flags, not an `AtomicPtr`. `push` links to the address it loaded, and
        // its compare-exchange also succeeds when that node was freed and a new one was pushed at
        // the same address. The link must lead to the new node, which a pointer with the provenance
        // of the freed one does not (rust-lang/unsafe-code-guidelines#480).
        stack: AtomicUsize,
        // `cache` is only mutated through `&self` while
        // `IS_CONSUMING` is held. `Cell` gives interior mutability without an
        // atomic — the `stack` Acquire/Release barriers order accesses, and the
        // `unsafe impl Sync` below is where that synchronization promise lives.
        cache: core::cell::Cell<*mut Node>,
    }

    // SAFETY: Queue is a lock-free MPMC queue; the non-atomic `cache` Cell is
    // only read/written by the thread that has CAS-acquired the IS_CONSUMING
    // bit in `stack` (Acquire on take, Release on give-back), so all `cache`
    // accesses are totally ordered despite `Cell: !Sync`.
    unsafe impl core::marker::Sync for Queue {}
    // SAFETY: `Queue` holds only an atomic word and a `*mut Node` cache; the
    // raw pointer is the sole `!Send` field and is only dereferenced under the
    // `IS_CONSUMING` exclusion described above, so moving the queue is sound.
    unsafe impl Send for Queue {}

    impl Default for Queue {
        fn default() -> Self {
            Queue {
                stack: AtomicUsize::new(0),
                cache: core::cell::Cell::new(ptr::null_mut()),
            }
        }
    }

    impl Queue {
        const HAS_CACHE: usize = 0b01;
        const IS_CONSUMING: usize = 0b10;
        const PTR_MASK: usize = !(Self::HAS_CACHE | Self::IS_CONSUMING);

        const _ALIGN_CHECK: () =
            assert!(core::mem::align_of::<Node>() >= ((Self::IS_CONSUMING | Self::HAS_CACHE) + 1));

        pub(super) fn push(&self, list: &List) {
            let List { head, tail } = *list;
            let mut stack = self.stack.load(Ordering::Relaxed);
            loop {
                // Attach the list to the stack (pt. 1)
                // SAFETY: list.tail points to a Node owned by the caller.
                unsafe {
                    (*tail.as_ptr()).next = (stack & Self::PTR_MASK) as *mut Node;
                }

                // Update the stack with the list (pt. 2).
                // Don't change the HAS_CACHE and IS_CONSUMING bits of the consumer.
                let mut new_stack = head.as_ptr() as usize;
                debug_assert!(new_stack & !Self::PTR_MASK == 0);
                new_stack |= stack & !Self::PTR_MASK;

                #[cfg(test)]
                if let Some(mut hook) = tests::BEFORE_PUSH_EXCHANGE.take() {
                    hook(self);
                    tests::BEFORE_PUSH_EXCHANGE.set(Some(hook));
                }

                // Push to the stack with a release barrier for the consumer to see the proper list links.
                match self.stack.compare_exchange_weak(
                    stack,
                    new_stack,
                    Ordering::Release,
                    Ordering::Relaxed,
                ) {
                    Ok(_) => break,
                    Err(cur) => stack = cur,
                }
            }
        }

        pub(super) fn is_empty(&self) -> bool {
            self.stack.load(Ordering::Acquire) & (Self::HAS_CACHE | Self::PTR_MASK) == 0
        }

        pub(super) fn try_acquire_consumer(&self) -> Result<Consumer<'_>, ConsumerError> {
            let mut stack = self.stack.load(Ordering::Relaxed);
            loop {
                if stack & Self::IS_CONSUMING != 0 {
                    return Err(ConsumerError::Contended); // The queue already has a consumer.
                }
                if stack & (Self::HAS_CACHE | Self::PTR_MASK) == 0 {
                    return Err(ConsumerError::Empty); // The queue is empty when there's nothing cached and nothing in the stack.
                }

                // When we acquire the consumer, also consume the pushed stack if the cache is empty.
                let mut new_stack = stack | Self::HAS_CACHE | Self::IS_CONSUMING;
                if stack & Self::HAS_CACHE == 0 {
                    debug_assert!(stack & Self::PTR_MASK != 0);
                    new_stack &= !Self::PTR_MASK;
                }

                // Acquire barrier on getting the consumer to see cache/Node updates done by previous consumers
                // and to ensure our cache/Node updates in pop() happen after that of previous consumers.
                match self.stack.compare_exchange_weak(
                    stack,
                    new_stack,
                    Ordering::Acquire,
                    Ordering::Relaxed,
                ) {
                    Ok(_) => {
                        // We now hold IS_CONSUMING; cache is exclusively ours.
                        let cache = self.cache.get();
                        return Ok(Consumer {
                            queue: self,
                            cache: if !cache.is_null() {
                                cache
                            } else {
                                (stack & Self::PTR_MASK) as *mut Node
                            },
                        });
                    }
                    Err(cur) => stack = cur,
                }
            }
        }

        /// Waits for another consumer, which holds the queue for a few hundred instructions.
        pub(super) fn pop_one(&self) -> Option<NonNull<Node>> {
            loop {
                match self.try_acquire_consumer() {
                    Ok(mut consumer) => return consumer.pop().and_then(NonNull::new),
                    Err(ConsumerError::Empty) => return None,
                    Err(ConsumerError::Contended) => core::hint::spin_loop(),
                }
            }
        }

        #[inline]
        fn release_consumer(&self, consumer: *mut Node) {
            // Stop consuming and remove the HAS_CACHE bit as well if the consumer's cache is empty.
            // When HAS_CACHE bit is zeroed, the next consumer will acquire the pushed stack nodes.
            let mut remove = Self::IS_CONSUMING;
            if consumer.is_null() {
                remove |= Self::HAS_CACHE;
            }

            // Release the consumer with a release barrier to ensure cache/node accesses
            // happen before the consumer was released and before the next consumer starts using the cache.
            // We hold IS_CONSUMING; cache is exclusively ours until fetch_sub releases it.
            self.cache.set(consumer);
            let stack = self.stack.fetch_sub(remove, Ordering::Release);
            debug_assert!(stack & remove != 0);
        }
    }

    /// RAII handle for the `IS_CONSUMING` bit on a [`Queue`]. Owns the local
    /// cache pointer directly so the hot
    /// `pop()` fast path is a plain field read/write that LLVM can keep in a
    /// register — the previous `scopeguard::guard` + `&mut *consumer` pattern
    /// forced the cache pointer through a stack slot via `DerefMut` on every
    /// iteration of `Buffer::consume`'s fill loop.
    pub(super) struct Consumer<'a> {
        queue: &'a Queue,
        cache: *mut Node,
    }

    impl Consumer<'_> {
        #[inline]
        pub(super) fn pop(&mut self) -> Option<*mut Node> {
            // Check the consumer cache (fast path)
            if !self.cache.is_null() {
                let node = self.cache;
                // SAFETY: node is a Node from the consumer chain we exclusively own.
                self.cache = unsafe { (*node).next };
                return Some(node);
            }

            // Load the stack to see if there was anything pushed that we could grab.
            let mut stack = self.queue.stack.load(Ordering::Relaxed);
            debug_assert!(stack & Queue::IS_CONSUMING != 0);
            if stack & Queue::PTR_MASK == 0 {
                return None;
            }

            // Nodes have been pushed to the stack, grab then with an Acquire barrier to see the Node links.
            stack = self
                .queue
                .stack
                .swap(Queue::HAS_CACHE | Queue::IS_CONSUMING, Ordering::Acquire);
            debug_assert!(stack & Queue::IS_CONSUMING != 0);
            debug_assert!(stack & Queue::PTR_MASK != 0);

            let node = (stack & Queue::PTR_MASK) as *mut Node;
            // SAFETY: node is the head of the pushed stack we just acquired.
            self.cache = unsafe { (*node).next };
            Some(node)
        }
    }

    impl Drop for Consumer<'_> {
        #[inline]
        fn drop(&mut self) {
            self.queue.release_consumer(self.cache);
        }
    }

    #[derive(thiserror::Error, Debug, strum::IntoStaticStr)]
    pub(crate) enum BufferPushError {
        #[error("Overflow")]
        Overflow,
    }

    type Index = u32;
    const CAPACITY: usize = 256; // Appears to be a pretty good trade-off in space vs contended throughput

    const _: () = assert!(Index::MAX as usize >= CAPACITY);
    const _: () = assert!(CAPACITY.is_power_of_two());

    /// A bounded single-producer, multi-consumer ring buffer for node pointers.
    // `repr(C)` keeps `head`/`tail` in the first cache line ahead of the 2 KB
    // `array`; the steal/consume fast paths were tuned against this layout.
    // `repr(Rust)` is free to reorder these.
    #[repr(C)]
    pub(crate) struct Buffer {
        head: AtomicU32,
        tail: AtomicU32,
        array: [AtomicPtr<Node>; CAPACITY],
    }

    // `Buffer` is auto-`Send + Sync`: every field is an atomic
    // (`AtomicU32`/`AtomicPtr<Node>`). No `unsafe impl` needed.
    const _: fn() = || {
        fn assert<T: Send + core::marker::Sync>() {}
        assert::<Buffer>();
    };

    impl Default for Buffer {
        fn default() -> Self {
            Buffer {
                head: AtomicU32::new(0),
                tail: AtomicU32::new(0),
                array: [const { AtomicPtr::new(ptr::null_mut()) }; CAPACITY],
            }
        }
    }

    pub(crate) struct Stole {
        pub(crate) node: NonNull<Node>,
        /// Whether nodes are left that another thread could take.
        pub(crate) pushed: bool,
    }

    impl Buffer {
        pub(super) fn is_empty(&self) -> bool {
            self.head.load(Ordering::Acquire) == self.tail.load(Ordering::Acquire)
        }

        // Relaxed loads; Rust does not expose unsynchronized access on
        // atomics. PERF: profile if hot.
        #[inline]
        fn tail_raw(&self) -> Index {
            self.tail.load(Ordering::Relaxed)
        }
        #[inline]
        fn array_raw(&self, idx: usize) -> *mut Node {
            self.array[idx].load(Ordering::Relaxed)
        }

        pub(super) fn push(&self, list: &mut List) -> Result<(), BufferPushError> {
            let mut head = self.head.load(Ordering::Relaxed);
            let mut tail = self.tail_raw(); // we're the only thread that can change this

            loop {
                let mut size = tail.wrapping_sub(head);
                debug_assert!(size as usize <= CAPACITY);

                // Push nodes from the list to the buffer if it's not empty.
                if (size as usize) < CAPACITY {
                    let mut nodes: *mut Node = list.head.as_ptr();
                    while (size as usize) < CAPACITY {
                        if nodes.is_null() {
                            break;
                        }
                        let node = nodes;
                        // SAFETY: node is part of the caller-provided list.
                        nodes = unsafe { (*node).next };

                        // Array written atomically with weakest ordering since it could be getting atomically read by steal().
                        self.array[(tail as usize) % CAPACITY].store(node, Ordering::Relaxed);
                        tail = tail.wrapping_add(1);
                        size += 1;
                    }

                    // Release barrier synchronizes with Acquire loads for steal()ers to see the array writes.
                    self.tail.store(tail, Ordering::Release);

                    // Update the list with the nodes we pushed to the buffer and try again if there's more.
                    match NonNull::new(nodes) {
                        None => return Ok(()),
                        Some(h) => list.head = h,
                    }
                    core::hint::spin_loop();
                    head = self.head.load(Ordering::Relaxed);
                    continue;
                }

                // Try to steal/overflow half of the tasks in the buffer to make room for future push()es.
                // Migrating half amortizes the cost of stealing while requiring future pops to still use the buffer.
                // Acquire barrier to ensure the linked list creation after the steal only happens after we successfully steal.
                let mut migrate = size / 2;
                match self.head.compare_exchange_weak(
                    head,
                    head.wrapping_add(migrate),
                    Ordering::Acquire,
                    Ordering::Relaxed,
                ) {
                    Err(cur) => head = cur,
                    Ok(_) => {
                        // Link the migrated Nodes together
                        let first = self.array_raw((head as usize) % CAPACITY);
                        while migrate > 0 {
                            let prev = self.array_raw((head as usize) % CAPACITY);
                            head = head.wrapping_add(1);
                            // SAFETY: prev/next are nodes we just claimed from our own buffer.
                            unsafe {
                                (*prev).next = self.array_raw((head as usize) % CAPACITY);
                            }
                            migrate -= 1;
                        }

                        // Append the list that was supposed to be pushed to the end of the migrated Nodes
                        let last = self.array_raw((head.wrapping_sub(1) as usize) % CAPACITY);
                        // SAFETY: last is the last migrated node; list.head/tail are caller-owned.
                        unsafe {
                            (*last).next = list.head.as_ptr();
                            (*list.tail.as_ptr()).next = ptr::null_mut();
                        }

                        // Return the migrated nodes + the original list as overflowed
                        // SAFETY: first is non-null (migrate >= 1 originally).
                        list.head = unsafe { NonNull::new_unchecked(first) };
                        return Err(BufferPushError::Overflow);
                    }
                }
            }
        }

        pub(super) fn pop(&self) -> Option<NonNull<Node>> {
            let mut head = self.head.load(Ordering::Relaxed);
            let tail = self.tail_raw(); // we're the only thread that can change this

            loop {
                // Quick sanity check and return null when not empty
                let size = tail.wrapping_sub(head);
                debug_assert!(size as usize <= CAPACITY);
                if size == 0 {
                    return None;
                }

                // Dequeue with an acquire barrier to ensure any writes done to the Node
                // only happens after we successfully claim it from the array.
                match self.head.compare_exchange_weak(
                    head,
                    head.wrapping_add(1),
                    Ordering::Acquire,
                    Ordering::Relaxed,
                ) {
                    Err(cur) => head = cur,
                    Ok(_) => {
                        let node = self.array_raw((head as usize) % CAPACITY);
                        // SAFETY: node was stored non-null in push().
                        return Some(unsafe { NonNull::new_unchecked(node) });
                    }
                }
            }
        }

        pub(super) fn consume(&self, queue: &Queue) -> Option<Stole> {
            let Ok(mut consumer) = queue.try_acquire_consumer() else {
                return None;
            };

            let head = self.head.load(Ordering::Relaxed);
            let tail = self.tail_raw(); // we're the only thread that can change this

            let size = tail.wrapping_sub(head);
            debug_assert!(size as usize <= CAPACITY);
            debug_assert!(size == 0); // we should only be consuming if our array is empty

            // Pop nodes from the queue and push them to our array.
            // Atomic stores to the array as steal() threads may be atomically reading from it.
            let mut pushed: Index = 0;
            while (pushed as usize) < CAPACITY {
                let Some(node) = consumer.pop() else {
                    break;
                };
                self.array[(tail.wrapping_add(pushed) as usize) % CAPACITY]
                    .store(node, Ordering::Relaxed);
                pushed += 1;
            }

            // We will be returning one node that we stole from the queue.
            // Get an extra, and if that's not possible, take one from our array.
            let node = match consumer.pop() {
                Some(n) => n,
                None => 'blk: {
                    if pushed == 0 {
                        return None;
                    }
                    pushed -= 1;
                    break 'blk self.array_raw((tail.wrapping_add(pushed) as usize) % CAPACITY);
                }
            };

            // Update the array tail with the nodes we pushed to it.
            // Release barrier to synchronize with Acquire barrier in steal()'s to see the written array Nodes.
            if pushed > 0 {
                self.tail
                    .store(tail.wrapping_add(pushed), Ordering::Release);
            }

            #[cfg(test)]
            if let Some(hook) = tests::AFTER_LAST_POP.take() {
                hook(queue);
            }

            // Before the check below: a thread woken for a later push may have met this consumer and gone back to sleep.
            drop(consumer);
            Some(Stole {
                // SAFETY: node is non-null (from queue.pop or array slot we wrote).
                node: unsafe { NonNull::new_unchecked(node) },
                pushed: pushed > 0 || !queue.is_empty(),
            })
        }

        pub(super) fn steal(&self, buffer: &Buffer) -> Option<Stole> {
            let head = self.head.load(Ordering::Relaxed);
            let tail = self.tail_raw(); // we're the only thread that can change this

            let size = tail.wrapping_sub(head);
            debug_assert!(size as usize <= CAPACITY);
            debug_assert!(size == 0); // we should only be stealing if our array is empty

            loop {
                let buffer_head = buffer.head.load(Ordering::Acquire);
                let buffer_tail = buffer.tail.load(Ordering::Acquire);

                // Overly large size indicates the tail was updated a lot after the head was loaded.
                // Reload both and try again.
                let buffer_size = buffer_tail.wrapping_sub(buffer_head);
                if buffer_size as usize > CAPACITY {
                    core::hint::spin_loop();
                    continue;
                }

                // Try to steal half (divCeil) to amortize the cost of stealing from other threads.
                let steal_size = buffer_size - (buffer_size / 2);
                if steal_size == 0 {
                    return None;
                }

                // Copy the nodes we will steal from the target's array to our own.
                // Atomically load from the target buffer array as it may be pushing and atomically storing to it.
                // Atomic store to our array as other steal() threads may be atomically loading from it as above.
                for i in 0..steal_size {
                    let node = buffer.array[(buffer_head.wrapping_add(i) as usize) % CAPACITY]
                        .load(Ordering::Relaxed);
                    self.array[(tail.wrapping_add(i) as usize) % CAPACITY]
                        .store(node, Ordering::Relaxed);
                }

                // Try to commit the steal from the target buffer using:
                // - an Acquire barrier to ensure that we only interact with the stolen Nodes after the steal was committed.
                // - a Release barrier to ensure that the Nodes are copied above prior to the committing of the steal
                //   because if they're copied after the steal, the could be getting rewritten by the target's push().
                match buffer.head.compare_exchange(
                    buffer_head,
                    buffer_head.wrapping_add(steal_size),
                    Ordering::AcqRel,
                    Ordering::Relaxed,
                ) {
                    Err(_) => {
                        core::hint::spin_loop();
                    }
                    Ok(_) => {
                        // Pop one from the nodes we stole as we'll be returning it
                        let pushed = steal_size - 1;
                        let node = self.array_raw((tail.wrapping_add(pushed) as usize) % CAPACITY);

                        // Update the array tail with the nodes we pushed to it.
                        // Release barrier to synchronize with Acquire barrier in steal()'s to see the written array Nodes.
                        if pushed > 0 {
                            self.tail
                                .store(tail.wrapping_add(pushed), Ordering::Release);
                        }
                        return Some(Stole {
                            // SAFETY: node was stored non-null by the target's push().
                            node: unsafe { NonNull::new_unchecked(node) },
                            pushed: pushed > 0,
                        });
                    }
                }
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use core::cell::Cell;
        use std::rc::Rc;

        std::thread_local! {
            /// Runs once in `consume`, where another thread's push finds the queue still held.
            pub(super) static AFTER_LAST_POP: Cell<Option<Box<dyn FnOnce(&Queue)>>> = const { Cell::new(None) };
            /// Runs in `push` before each compare-exchange, where another thread can run. A `push` that it makes does not run it.
            pub(super) static BEFORE_PUSH_EXCHANGE: Cell<Option<Box<dyn FnMut(&Queue)>>> = const { Cell::new(None) };
        }

        fn list_of(node: NonNull<Node>) -> List {
            List {
                head: node,
                tail: node,
            }
        }

        #[test]
        fn consume_reports_nothing_left_after_the_only_node() {
            let (queue, buffer) = (Queue::default(), Buffer::default());
            let mut only = Node::default();
            let only = NonNull::from(&mut only);
            queue.push(&list_of(only));

            let stole = buffer.consume(&queue).unwrap();
            assert_eq!((stole.node, stole.pushed), (only, false));
        }

        #[test]
        fn consume_reports_a_node_pushed_while_it_held_the_queue() {
            let (queue, buffer) = (Queue::default(), Buffer::default());
            let (mut first, mut late) = (Node::default(), Node::default());
            let (first, late) = (NonNull::from(&mut first), NonNull::from(&mut late));
            queue.push(&list_of(first));
            AFTER_LAST_POP.set(Some(Box::new(move |queue| {
                queue.push(&list_of(late));
                // What the thread woken for `late` finds.
                assert!(Buffer::default().consume(queue).is_none());
            })));

            let stole = buffer.consume(&queue).unwrap();
            assert_eq!((stole.node, stole.pushed), (first, true));
            assert_eq!(buffer.consume(&queue).unwrap().node, late);
        }

        /// Each time `push` is before its compare-exchange, a worker takes the node on top, its
        /// owner frees it, and a new node is pushed. The compare-exchange succeeds when the new node
        /// has the address of the freed one. The link that `push` wrote then leads to a node that
        /// did not exist when it was written.
        #[test]
        fn push_links_to_the_node_that_took_the_address_of_a_freed_one() {
            fn on_heap() -> NonNull<Node> {
                NonNull::from(Box::leak(Box::default()))
            }
            fn free(node: NonNull<Node>) {
                // SAFETY: the node came from `on_heap` and the queue gave it up.
                drop(unsafe { Box::from_raw(node.as_ptr()) });
            }
            let queue = Queue::default();
            let top = Rc::new(Cell::new(on_heap()));
            queue.push(&list_of(top.get()));

            let tries_left = Rc::new(Cell::new(1000));
            BEFORE_PUSH_EXCHANGE.set(Some(Box::new({
                let (top, tries_left) = (top.clone(), tries_left.clone());
                move |queue| {
                    if tries_left.get() == 0 {
                        return;
                    }
                    tries_left.set(tries_left.get() - 1);
                    assert_eq!(queue.pop_one(), Some(top.get()));
                    free(top.get());
                    top.set(on_heap());
                    queue.push(&list_of(top.get()));
                }
            })));
            let mine = on_heap();
            queue.push(&list_of(mine));
            BEFORE_PUSH_EXCHANGE.take();
            // Miri gives a freed address to about every second allocation. An allocator that
            // never does leaves nothing to check.
            assert!(!cfg!(miri) || tries_left.get() > 0);

            assert_eq!(queue.pop_one(), Some(mine));
            // Through the link that `push` wrote before its compare-exchange.
            assert_eq!(queue.pop_one(), Some(top.get()));
            assert_eq!(queue.pop_one(), None);
            free(mine);
            free(top.get());
        }
    }
}
