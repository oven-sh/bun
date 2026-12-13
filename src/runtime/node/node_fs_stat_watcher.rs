use core::cell::Cell;
use core::sync::atomic::{AtomicBool, AtomicI32, Ordering, fence};
use std::thread::{self, ThreadId};
use std::time::Instant;

use bun_core::strings;
use bun_core::{Timespec, TimespecMockMode, ZBox, ZStr};
use bun_event_loop::ConcurrentTask::ConcurrentTask;
use bun_io::JsKeepAlive;
use bun_jsc::call_frame::ArgumentsSlice;
use bun_jsc::node::PathLike;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{
    self as jsc, JSGlobalObject, JSValue, JsCell, JsRef, JsResult, WorkPool, WorkPoolTask,
};
use bun_ptr::{BackRef, CellExt as _, RefPtr, ThreadSafeRefCount};
use bun_resolver::fs;
use bun_sys::{self, PosixStat};
use bun_threading::{Guarded, UnboundedQueue};

use crate::generated_bindgen::node_fs_stat_watcher::js_StatWatcher as js;
use crate::node::stat::{StatsBig, StatsKind, StatsSmall};
use crate::node::types::PathLikeExt;
use crate::timer::{EventLoopTimer, EventLoopTimerTag};

bun_output::declare_scope!(StatWatcher, visible);

macro_rules! log {
    ($($arg:tt)*) => { bun_output::scoped_log!(StatWatcher, $($arg)*) };
}

fn stat_to_js_stats(
    global_this: &JSGlobalObject,
    stats: &PosixStat,
    kind: StatsKind,
) -> JsResult<JSValue> {
    match kind {
        StatsKind::Big => StatsBig::init(stats).to_js(global_this),
        StatsKind::Small => StatsSmall::init(stats).to_js(global_this),
    }
}

/// This is a singleton struct that contains the timer used to schedule re-stat calls.
#[derive(bun_ptr::ThreadSafeRefCounted)]
pub(crate) struct StatWatcherScheduler {
    current_interval: AtomicI32,
    /// The shortest interval appended since the last pass was scheduled, which that pass may have missed. JS thread only.
    appended_interval: Cell<Option<i32>>,
    /// Set by `timer_callback` immediately before scheduling `work_pool_callback`
    /// on the thread pool, cleared by `work_pool_callback` once it has finished
    /// touching the watchers. `shutdown_for_exit` spin-waits on this so it never
    /// races the work-pool thread for them.
    work_pool_in_flight: AtomicBool,
    /// Set by `shutdown_for_exit`. Once true, `work_pool_callback` stops
    /// rescheduling the timer (so no `Holder` task is left stranded in the
    /// concurrent-task queue at process exit).
    is_shutdown: AtomicBool,
    task: WorkPoolTask,
    main_thread: ThreadId,
    /// JS-thread uses only (`timer_callback`).
    vm: BackRef<VirtualMachine>,
    /// Held while the periodic stat pass is out on the pool (set in
    /// `timer_callback`, moved out by `work_pool_callback`).
    ticket: Cell<Option<bun_jsc::Ticket>>,
    /// The watchers that no pass has seen yet.
    watchers: UnboundedQueue<Appended>,
    /// The others. Holds a ref on each.
    scheduled: Guarded<Vec<Scheduled>>,
    /// A watcher was closed since the last pass began.
    any_closed: AtomicBool,

    pub(crate) event_loop_timer: EventLoopTimer,

    ref_count: ThreadSafeRefCount<StatWatcherScheduler>,
}

bun_event_loop::impl_timer_owner!(StatWatcherScheduler; from_timer_ptr => event_loop_timer);

/// Fields drop in order: the VM may go with the ticket.
struct StatPass {
    scheduler: RefPtr<StatWatcherScheduler>,
    ticket: bun_jsc::Ticket,
}

/// What a pass needs to skip a watcher without touching it: most of a few thousand are not due.
struct Scheduled {
    last_check: Instant,
    interval: i32,
    watcher: RefPtr<StatWatcher>,
}

/// The ref that [`StatWatcherScheduler::append`] keeps.
struct Appended(RefPtr<StatWatcher>);

// SAFETY: only the hop of the initial stat appends, and a watcher has one.
unsafe impl bun_ptr::IntrusivePtr for Appended {
    type Target = StatWatcher;

    fn into_raw(self) -> *mut StatWatcher {
        self.0.into_raw()
    }

    unsafe fn from_raw(ptr: *mut StatWatcher) -> Self {
        // SAFETY: fn contract.
        Self(unsafe { RefPtr::from_raw(ptr) })
    }
}

bun_core::intrusive_field!(StatWatcher, next: bun_threading::Link<Self>);

impl Drop for StatWatcherScheduler {
    fn drop(&mut self) {
        assert!(
            self.watchers.is_empty() && self.scheduled.get_mut().is_empty(),
            "destroying StatWatcherScheduler while it still has watchers",
        );
    }
}

impl StatWatcherScheduler {
    /// Borrow the per-thread `VirtualMachine` this scheduler is bound to.
    ///
    /// `vm` is a `BackRef` (JSC_BORROW): the VM owns the event loop / timer
    /// heap that drives this scheduler and outlives it.
    #[inline]
    fn vm(&self) -> &VirtualMachine {
        self.vm.get()
    }

    pub(crate) fn init(vm: &VirtualMachine) -> RefPtr<StatWatcherScheduler> {
        RefPtr::new(StatWatcherScheduler {
            current_interval: AtomicI32::new(0),
            appended_interval: Cell::new(None),
            work_pool_in_flight: AtomicBool::new(false),
            is_shutdown: AtomicBool::new(false),
            task: WorkPoolTask {
                node: Default::default(),
                callback: Self::work_pool_callback,
            },
            main_thread: thread::current().id(),
            vm: BackRef::new(vm),
            ticket: Cell::new(None),
            watchers: UnboundedQueue::default(),
            scheduled: Guarded::init(Vec::new()),
            any_closed: AtomicBool::new(false),
            event_loop_timer: EventLoopTimer::init_paused(EventLoopTimerTag::StatWatcherScheduler),
            ref_count: ThreadSafeRefCount::init(),
        })
    }

    fn append(watcher: RefPtr<StatWatcher>) {
        log!(
            "append new watcher {}",
            bstr::BStr::new(watcher.path.as_bytes())
        );
        debug_assert!(!watcher.closed.load(Ordering::Relaxed));
        debug_assert!(watcher.next.is_null());

        let this = watcher.scheduler.clone();
        let interval = watcher.interval;
        debug_assert_eq!(this.main_thread, thread::current().id());
        this.watchers.push(Appended(watcher));
        this.appended_interval
            .update(|appended| Some(appended.map_or(interval, |appended| appended.min(interval))));
        // Pairs with the fence in `work_pool_callback`: either it sees the watcher, or this sees its 0.
        fence(Ordering::SeqCst);
        let current = this.get_interval();
        if current == 0 || current > interval {
            // we are not running or the new watcher has a smaller interval
            this.current_interval.store(interval, Ordering::Relaxed);
            this.set_timer(interval);
        }
    }

    fn get_interval(&self) -> i32 {
        self.current_interval.load(Ordering::Relaxed)
    }

    /// Set the timer (this function is not thread safe, should be called only from the main thread)
    fn set_timer(self: &RefPtr<Self>, interval: i32) {
        let timer_all = crate::jsc_hooks::timer_all();

        // if the interval is 0 means that we stop the timer
        if interval == 0 {
            timer_all.remove(&self.event_loop_timer);
            return;
        }

        // reschedule the timer — this tag opts out of fake timers, so the
        // deadline lives in the real heap and must be in real-clock units.
        timer_all.update(
            // SAFETY: a field projection of the live scheduler.
            unsafe { &raw mut (*self.as_ptr()).event_loop_timer },
            &Timespec::ms_from_now(TimespecMockMode::ForceRealTime, i64::from(interval)),
        );
    }

    pub(crate) fn timer_callback(self: RefPtr<Self>) {
        if self.vm().script_execution_status() != jsc::ScriptExecutionStatus::Running
            || self.is_shutdown.load(Ordering::Relaxed)
        {
            return;
        }

        // `self.task` is an *intrusive* node in the WorkPool's Treiber stack.
        // Pushing it while a prior push is still linked (or `work_pool_callback`
        // is mid-run and has not yet cleared the flag) would overwrite
        // `self.task.node.next` and, with any other task interleaved between
        // the two pushes, form a cycle in the run queue. `Buffer::consume`
        // then fills a worker's 256-slot ring with repeated copies of every
        // node in the cycle, so any `AsyncFSTask` caught in it is dispatched
        // many times and runs on freed memory after the first completion
        // reaches `destroy()` on the JS thread (observed as a null-deref in
        // `NodeFS::rm` → `PathLike::slice`). `append()` can re-arm this timer
        // from `initial_stat_success_on_main_thread` while `self.task` is
        // still in flight, so guard here: if already in flight, re-arm the
        // one-shot timer and try again next fire. `work_pool_callback` clears
        // the flag on exit; the re-arm must be unconditional because a pass
        // that found no watchers posts no timer update, also if an
        // `append()` lands before it clears the flag. `.max(5)` matches the
        // clamp applied to every watcher interval in `StatWatcher::init`.
        if self.work_pool_in_flight.swap(true, Ordering::AcqRel) {
            self.set_timer(self.get_interval().max(5));
            return;
        }

        self.appended_interval.set(None);
        self.ticket.set(Some(self.vm().ticket()));
        // SAFETY: not in flight, and `work_pool_callback` adopts the ref.
        unsafe { WorkPool::schedule(&raw mut (*self.into_raw()).task) };
    }

    /// Thread-pool callback (safe fn — coerces to the `WorkPoolTask.callback`
    /// field type at the struct-init site in `init`).
    fn work_pool_callback(task: *mut WorkPoolTask) {
        // SAFETY: `task` is the field `timer_callback` scheduled, giving up a ref on its owner.
        let scheduler = unsafe {
            RefPtr::from_raw(bun_core::from_field_ptr!(StatWatcherScheduler, task, task))
        };
        // Before anything is posted: the JS thread may store the next one as soon as it hears from this pass.
        let ticket = scheduler.ticket.take().expect("set by timer_callback");
        let pass = StatPass { scheduler, ticket };
        let this = &pass.scheduler;

        // Instant.now will not fail on our target platforms.
        let now = Instant::now();

        let mut min_interval: i32 = i32::MAX;
        let mut closest_next_check: u64 = u64::try_from(min_interval).expect("int cast");
        // Before the queue is taken and `closed` is read: what is closed later raises the flag again.
        let any_closed = this.any_closed.swap(false, Ordering::Acquire);
        let mut scheduled = this.scheduled.lock();
        for Appended(watcher) in this.watchers.pop_batch() {
            scheduled.push(Scheduled {
                last_check: watcher.created,
                interval: watcher.interval,
                watcher,
            });
        }
        scheduled.retain_mut(|it| {
            let time_since =
                u64::try_from(now.duration_since(it.last_check).as_nanos()).expect("int cast");
            let interval = u64::try_from(it.interval).expect("int cast") * 1_000_000;
            let is_due = time_since >= interval.saturating_sub(500);

            if (any_closed || is_due) && it.watcher.closed.load(Ordering::Relaxed) {
                return false;
            }
            if is_due {
                it.last_check = now;
                it.watcher.restat(&pass.ticket);
            } else {
                closest_next_check = (interval - time_since).min(closest_next_check);
            }
            min_interval = min_interval.min(it.interval);
            true
        });
        if scheduled.len() < scheduled.capacity() / 4 {
            scheduled.shrink_to_fit();
        }
        let contain_watchers = !scheduled.is_empty();
        drop(scheduled);

        let interval = if contain_watchers {
            // choose the smallest interval or the closest time to the next check
            min_interval.min(i32::try_from(closest_next_check).expect("int cast"))
        } else {
            0
        };
        this.current_interval.store(interval, Ordering::Relaxed);
        // Pairs with the fence in `append`.
        fence(Ordering::SeqCst);
        let rearm = (contain_watchers || !this.watchers.is_empty())
            && !this.is_shutdown.load(Ordering::Relaxed);
        // Publish the writes above before declaring the work-pool hop
        // finished; `shutdown_for_exit` Acquire-loads this and then drains.
        this.work_pool_in_flight.store(false, Ordering::Release);
        if rearm {
            let update = Box::new(StatWatcherTimerUpdate {
                scheduler: pass.scheduler,
            });
            pass.ticket.post(ConcurrentTask::create_boxed(update));
        }
    }

    /// Drain every [`StatWatcher`] and release the per-VM scheduler ref
    /// stored in `RuntimeState`. Runs on the JS thread during `global_exit` /
    /// worker shutdown, before JSC teardown, so each watcher can still be
    /// `close()`'d (downgrades its `JsRef` Strong) and so `finalize()` —
    /// reached from `lastChanceToFinalize` — drops the last ref.
    ///
    /// Without this `watchers` and `scheduled` form a refcount cycle at exit
    /// (scheduler → `StatWatcher` → `StatWatcher.scheduler`) and every
    /// watcher in them leaks.
    pub(crate) fn shutdown_for_exit(vm: &VirtualMachine) {
        let Some(this) = crate::jsc_hooks::stat_watcher_scheduler(vm).take() else {
            return;
        };
        debug_assert_eq!(this.main_thread, thread::current().id());

        this.is_shutdown.store(true, Ordering::Relaxed);
        // Disarm the event-loop timer so `timer_callback` cannot schedule a new
        // work-pool task after we've waited below.
        this.set_timer(0);

        // Wait for any in-flight work-pool task to finish touching the watchers.
        // The task is bounded (one stat per watcher) so this is a short
        // spin in the rare case it overlaps.
        while this.work_pool_in_flight.load(Ordering::Acquire) {
            core::hint::spin_loop();
        }

        let scheduled = core::mem::take(&mut *this.scheduled.lock());
        let scheduled = scheduled.into_iter().map(|it| it.watcher);
        let appended = this.watchers.pop_batch().map(|it| it.0);
        for w in scheduled.chain(appended) {
            if !w.closed.load(Ordering::Relaxed) {
                // Downgrade the `JsRef` Strong so the JS wrapper becomes
                // collectible at `lastChanceToFinalize`.
                w.close();
            }
        }
    }
}

// TODO: make this a top-level struct
//
// R-2 (host-fn re-entrancy): every JS-exposed method takes `&self`; per-field
// interior mutability via `Cell` (Copy) / `JsCell` (non-Copy). `closed` is
// `AtomicBool` because it is genuinely cross-thread (written by `close()` on
// the JS thread, read by the work-pool callback).
// `persistent`/`poll_ref`/`this_value` are JS-thread-only. Read-only-after-construction fields stay bare.
/// `StatWatcher`, declared in `node_fs_stat_watcher.bind.ts`.
#[derive(bun_ptr::ThreadSafeRefCounted)]
pub(crate) struct StatWatcher {
    pub(crate) next: bun_threading::Link<StatWatcher>, // INTRUSIVE link for UnboundedQueue

    /// JS-thread uses only.
    ctx: BackRef<VirtualMachine>,
    /// The pending pool→JS hop, if any (one at a time: the initial stat, then restats).
    pending_hop: Cell<u8>,

    ref_count: ThreadSafeRefCount<StatWatcher>,

    /// Set by `mark_closed`, which tells the scheduler to drop its ref.
    closed: AtomicBool,
    path: ZBox, // owned NUL-terminated path; was `[:0]u8` allocSentinel'd + freed in deinit (Drop frees)
    persistent: Cell<bool>,
    stats_kind: StatsKind,
    interval: i32,
    created: Instant,

    // JSC_BORROW per LIFETIMES.tsv — global outlives every watcher; `BackRef`
    // gives safe `&JSGlobalObject` projection (Deref) at every read site.
    global_this: BackRef<JSGlobalObject>,

    pub(crate) this_value: JsCell<JsRef>,

    poll_ref: JsKeepAlive,

    last_stat: Guarded<PosixStat>,

    scheduler: RefPtr<StatWatcherScheduler>,

    /// Armed until `close()`: the watcher closes with the context that started it.
    abort_handle: bun_jsc::AbortHandleOf<Self>,
}

bun_jsc::impl_abort_handle_owner!(StatWatcher, abort_handle, |this, _cause| {
    // Live until `close()` disarms it (JS thread, us): `deinit` cannot fire
    // before `close()` drops the wrapper's Strong ref.
    // SAFETY: trait contract — `this` is live.
    unsafe { &*this }.close()
});

impl Drop for StatWatcher {
    fn drop(&mut self) {
        log!("deinit {:x}", std::ptr::from_ref(self) as usize);
        // The watcher leaves its context in `close()`, NOT here: the last
        // `deref` can happen on the work-pool thread (ref dropped in
        // `work_pool_callback` / `InitialStatTask`). Every drop of an armed
        // watcher is preceded by a JS-thread `close()` (the Strong `this_value`
        // self-ref keeps the wrapper alive until `close()` downgrades it, so
        // `finalize` cannot drop the wrapper ref first).
        debug_assert!(
            !self.poll_ref.is_active() || core::ptr::eq(VirtualMachine::get(), self.ctx.get())
        );
    }
}

impl StatWatcher {
    #[cfg(not(windows))]
    pub(crate) fn watched_path(&self) -> Option<&[u8]> {
        (!self.closed.load(Ordering::Relaxed)).then_some(self.path.as_bytes())
    }

    #[cfg(not(windows))]
    pub(crate) fn keeps_event_loop_alive(&self) -> bool {
        self.poll_ref.is_active()
    }

    /// Safe `&JSGlobalObject` accessor for the JSC_BORROW `global_this` back-pointer.
    #[inline]
    fn global_this(&self) -> &JSGlobalObject {
        // `BackRef` invariant: global outlives every `StatWatcher` (JSC_BORROW).
        self.global_this.get()
    }

    fn lazy_scheduler(vm: &VirtualMachine) -> RefPtr<StatWatcherScheduler> {
        crate::jsc_hooks::stat_watcher_scheduler(vm).with_taken(|slot| {
            slot.get_or_insert_with(|| StatWatcherScheduler::init(vm))
                .clone()
        })
    }

    /// Pool thread → JS thread, where `hop` runs unless the VM is tearing down.
    fn post_to_js_thread(self: RefPtr<Self>, hop: StatWatcherHop, ticket: &bun_jsc::Ticket) {
        self.pending_hop.set(hop as u8);
        ticket.post(ConcurrentTask::create::<Self>(self));
    }

    /// JS thread dispatch of a [`post_to_js_thread`](Self::post_to_js_thread) hop.
    pub(crate) fn run_hop(self: RefPtr<Self>) -> bun_event_loop::JsResult<()> {
        match self.pending_hop.get() {
            x if x == StatWatcherHop::InitialStatSuccess as u8 => {
                self.initial_stat_success_on_main_thread()
            }
            x if x == StatWatcherHop::InitialStatError as u8 => {
                self.initial_stat_error_on_main_thread()
            }
            _ => self.swap_and_call_listener_on_main_thread(),
        }
    }

    /// Copy the last stat by value.
    ///
    /// This field is sometimes set from aonther thread, so we should copy by
    /// value instead of referencing by pointer.
    fn get_last_stat(&self) -> PosixStat {
        let value = self.last_stat.lock();
        *value
        // unlock on Drop of guard
    }

    /// Set the last stat.
    fn set_last_stat(&self, stat: &PosixStat) {
        let mut value = self.last_stat.lock();
        *value = *stat;
        // unlock on Drop of guard
    }

    pub(crate) fn do_ref(this: &Self) {
        if !this.closed.load(Ordering::Relaxed) && !this.persistent.get() {
            this.persistent.set(true);
            let el_ctx = this.ctx.loop_ctx();
            this.poll_ref.ref_(el_ctx);
        }
    }

    pub(crate) fn do_unref(this: &Self) {
        if this.persistent.get() {
            this.persistent.set(false);
            let el_ctx = this.ctx.loop_ctx();
            this.poll_ref.unref(el_ctx);
        }
    }

    /// Stops file watching but does not free the instance.
    ///
    /// Always runs on the JS thread (`close`, its context stopping,
    /// `shutdown_for_exit`), so this is where the watcher leaves its context —
    /// `deinit` can fire on the work-pool thread.
    pub(crate) fn close(&self) {
        self.abort_handle.leave();
        if self.persistent.get() {
            self.persistent.set(false);
        }
        let el_ctx = self.ctx.loop_ctx();
        self.poll_ref.unref(el_ctx);
        self.mark_closed();
        self.this_value.with_mut(|r| r.downgrade());
    }

    /// The scheduler holds its own ref; `mark_closed` tells it to drop it.
    pub(crate) fn finalize(&self) {
        log!("Finalize\n");
        self.mark_closed();
    }

    fn mark_closed(&self) {
        if !self.closed.swap(true, Ordering::Relaxed) {
            // Publishes `closed` to the pass that takes the flag.
            self.scheduler.any_closed.store(true, Ordering::Release);
        }
    }

    fn initial_stat_success_on_main_thread(self: RefPtr<Self>) -> bun_event_loop::JsResult<()> {
        if self.closed.load(Ordering::Relaxed) {
            return Ok(());
        }

        let Some(js_this) = self.this_value.get().try_get() else {
            return Ok(());
        };
        let global_this = self.global_this();

        // Propagated to the task fold: reporting here would leave a
        // termination pending for the next queued task's JS entry.
        let jsvalue = stat_to_js_stats(global_this, &self.get_last_stat(), self.stats_kind)?;
        js::prev_stat_set_cached(js_this, global_this, jsvalue);

        StatWatcherScheduler::append(self);
        Ok(())
    }

    fn initial_stat_error_on_main_thread(self: RefPtr<Self>) -> bun_event_loop::JsResult<()> {
        if self.closed.load(Ordering::Relaxed) {
            return Ok(());
        }

        let Some(js_this) = self.this_value.get().try_get() else {
            return Ok(());
        };
        let global_this = self.global_this();
        let jsvalue = stat_to_js_stats(global_this, &self.get_last_stat(), self.stats_kind)?;
        js::prev_stat_set_cached(js_this, global_this, jsvalue);

        let result = js::listener_get_cached(js_this).unwrap().call(
            global_this,
            JSValue::UNDEFINED,
            &[jsvalue, jsvalue],
        );

        // Append to the scheduler before propagating a listener error so the
        // watcher keeps running after a throwing listener (Node semantics).
        // `append` does not enter JS, so it is safe with an exception pending.
        if !self.closed.load(Ordering::Relaxed) {
            StatWatcherScheduler::append(self);
        }

        // Propagate to the dispatcher: `report_error_or_terminate` reports a
        // regular throw as uncaught and stops the tick loop on termination.
        // Swallowing the error here leaves a termination exception on the VM
        // and the next queued task re-enters JS under a
        // `scope.assertNoException()` RELEASE_ASSERT.
        result.map(drop)
    }

    /// Pool thread (the scheduler's pass).
    fn restat(self: &RefPtr<Self>, ticket: &bun_jsc::Ticket) {
        log!("recalling stat");
        let stat = restat_impl(&self.path);
        let res = match stat {
            Ok(res) => res,
            // SAFETY: all-zero is a valid PosixStat (POD #[repr(C)])
            Err(_) => bun_core::ffi::zeroed::<PosixStat>(),
        };

        let last_stat = self.get_last_stat();

        // Ignore atime changes when comparing stats
        // Compare field-by-field to avoid false positives from padding bytes
        if res.dev == last_stat.dev
            && res.ino == last_stat.ino
            && res.mode == last_stat.mode
            && res.nlink == last_stat.nlink
            && res.uid == last_stat.uid
            && res.gid == last_stat.gid
            && res.rdev == last_stat.rdev
            && res.size == last_stat.size
            && res.blksize == last_stat.blksize
            && res.blocks == last_stat.blocks
            && res.mtim.sec == last_stat.mtim.sec
            && res.mtim.nsec == last_stat.mtim.nsec
            && res.ctim.sec == last_stat.ctim.sec
            && res.ctim.nsec == last_stat.ctim.nsec
            && res.birthtim.sec == last_stat.birthtim.sec
            && res.birthtim.nsec == last_stat.birthtim.nsec
        {
            return;
        }

        self.set_last_stat(&res);
        self.clone()
            .post_to_js_thread(StatWatcherHop::Changed, ticket);
    }

    /// After a restat found the file changed, this calls the listener function.
    fn swap_and_call_listener_on_main_thread(&self) -> bun_event_loop::JsResult<()> {
        if self.closed.load(Ordering::Relaxed) {
            return Ok(());
        }
        let Some(js_this) = self.this_value.get().try_get() else {
            return Ok(());
        };
        let global_this = self.global_this();
        let prev_jsvalue = js::prev_stat_get_cached(js_this).unwrap_or(JSValue::UNDEFINED);
        let current_jsvalue =
            stat_to_js_stats(global_this, &self.get_last_stat(), self.stats_kind)?;
        js::prev_stat_set_cached(js_this, global_this, current_jsvalue);

        // Propagate to the dispatcher: `report_error_or_terminate` reports a
        // regular throw as uncaught and stops the tick loop on termination.
        // Swallowing the error here leaves a termination exception on the VM
        // and the next queued task re-enters JS under a
        // `scope.assertNoException()` RELEASE_ASSERT.
        js::listener_get_cached(js_this)
            .unwrap()
            .call(
                global_this,
                JSValue::UNDEFINED,
                &[current_jsvalue, prev_jsvalue],
            )
            .map(drop)
    }

    fn init(args: &Arguments) -> Result<JSValue, crate::Error> {
        log!("init");

        let mut slice = args.path.slice();
        if strings::starts_with(slice, b"file://") {
            slice = &slice[b"file://".len()..];
        }

        let top_level_dir = fs::FileSystem::get().top_level_dir();
        let mut file_path = bun_paths::Path::resolve(&[top_level_dir, slice]);
        file_path.copy_trailing_sep_from(slice);
        let alloc_file_path = file_path.to_zbox();

        // `args.global_this` is a `BackRef` (JSC_BORROW); safe Deref.
        let vm = args.global_this.bun_vm();
        let this = RefPtr::new(StatWatcher {
            next: bun_threading::Link::new(),
            ctx: BackRef::new(vm),
            pending_hop: Cell::new(0),
            ref_count: ThreadSafeRefCount::init(),
            closed: AtomicBool::new(false),
            path: alloc_file_path,
            persistent: Cell::new(args.persistent),
            stats_kind: args.stats_kind,
            interval: 5.max(args.interval),
            // Instant.now will not fail on our target platforms.
            created: Instant::now(),
            global_this: args.global_this,
            this_value: JsCell::new(JsRef::empty()),
            poll_ref: JsKeepAlive::default(),
            // InitStatTask is responsible for setting this
            // SAFETY: all-zero is a valid PosixStat (POD #[repr(C)])
            last_stat: Guarded::init(bun_core::ffi::zeroed::<PosixStat>()),
            scheduler: Self::lazy_scheduler(vm),
            abort_handle: bun_jsc::AbortHandle::for_owner::<StatWatcher>(),
        });

        if this.persistent.get() {
            this.poll_ref.ref_(this.ctx.loop_ctx());
        }

        let wrapper = js::wrap(this.clone(), &args.global_this);
        wrapper.set_js_ref_strong(&args.global_this);
        let js_this = wrapper.to_js();
        js::listener_set_cached(js_this, &args.global_this, args.listener);
        // SAFETY: heap-allocated; `close()` disarms it before any drop.
        unsafe { bun_jsc::AbortHandle::arm_owner(this.as_ptr(), vm.context_of(args.context)) };
        WorkPool::schedule_new(InitialStatTask {
            watcher: this,
            // The watcher is JS-owned; its VM waits for this ticket.
            ticket: vm.ticket(),
            task: WorkPoolTask::default(),
        });

        Ok(js_this)
    }
}

// Shared by InitialStatTask::work_pool_callback and StatWatcher::restat — identical logic.
fn restat_impl(path: &ZStr) -> bun_sys::Maybe<PosixStat> {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        if bun_sys::SUPPORTS_STATX_ON_LINUX.load(Ordering::Relaxed) {
            return bun_sys::statx(path, bun_sys::STATX_MASK_FOR_STATS);
        }
    }
    bun_sys::stat(path).map(|r| PosixStat::init(&r))
}

pub(crate) struct Arguments {
    pub path: PathLike<'static>,
    pub(crate) listener: JSValue,

    pub(crate) persistent: bool,
    pub(crate) stats_kind: StatsKind,
    pub(crate) interval: i32,

    // JSC_BORROW per LIFETIMES.tsv — global outlives the parsed `Arguments`;
    // `BackRef` gives safe `&JSGlobalObject` projection at every read site.
    pub global_this: BackRef<JSGlobalObject>,
    /// The context of the script that called `fs.watchFile`: the watcher is that script's.
    pub(crate) context: bun_jsc::ContextId,
}

impl Arguments {
    pub(crate) fn from_js(
        cx: &bun_jsc::JsThread<'_>,
        arguments: &mut ArgumentsSlice,
    ) -> JsResult<Arguments> {
        let Some(path) = PathLike::from_js_with_allocator(cx.global(), arguments)? else {
            return Err(cx
                .global()
                .throw_invalid_arguments(format_args!("filename must be a string or TypedArray")));
        };

        let mut listener: JSValue = JSValue::ZERO;
        let mut persistent: bool = true;
        let mut stats_kind = StatsKind::Small;
        let mut interval: i32 = 5007;

        if let Some(options_or_callable) = arguments.next_eat() {
            // options
            if options_or_callable.is_object() {
                // default true
                persistent = options_or_callable
                    .get_boolean_strict(cx.global(), "persistent")?
                    .unwrap_or(true);

                stats_kind = StatsKind::from_options(cx.global(), options_or_callable)?;

                if let Some(interval_) = options_or_callable.get(cx.global(), "interval")? {
                    if !interval_.is_number() && !interval_.is_any_int() {
                        return Err(cx
                            .global()
                            .throw_invalid_arguments(format_args!("interval must be a number")));
                    }
                    interval = interval_.coerce::<i32>(cx.global())?;
                }
            }
        }

        if let Some(listener_) = arguments.next_eat() {
            if listener_.is_callable() {
                listener = listener_.with_async_context_if_needed(cx.global());
            }
        }

        if listener.is_empty() {
            return Err(cx
                .global()
                .throw_invalid_arguments(format_args!("Expected \"listener\" callback")));
        }

        Ok(Arguments {
            path,
            listener,
            persistent,
            stats_kind,
            interval,
            global_this: BackRef::new(cx.global()),
            context: cx.context().id(),
        })
    }

    pub(crate) fn create_stat_watcher(self) -> Result<JSValue, crate::Error> {
        StatWatcher::init(&self)
    }
}

/// Which JS-thread continuation a posted [`StatWatcher`] hop runs.
#[repr(u8)]
#[derive(Clone, Copy)]
pub(crate) enum StatWatcherHop {
    InitialStatSuccess = 1,
    InitialStatError = 2,
    Changed = 3,
}

impl bun_event_loop::Taskable for StatWatcher {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::StatWatcherHop;
    type Payload = RefPtr<Self>;
    fn release_unrun(_: Self::Payload) {}
    /// The watcher closes with the context that started it (`abort_handle`); a hop that arrives
    /// afterwards finds it closed.
    fn context(_: &Self::Payload) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

/// Fields drop in order: the VM may go with the ticket.
pub(crate) struct InitialStatTask {
    watcher: RefPtr<StatWatcher>,
    ticket: bun_jsc::Ticket,
    task: WorkPoolTask,
}

bun_threading::owned_task!(InitialStatTask, task);

impl InitialStatTask {
    // `owned_task!` requires `fn run_owned(self: Box<Self>)`; clippy::boxed_local
    // is a false positive on this macro contract.
    #[allow(clippy::boxed_local)]
    fn run_owned(self: Box<Self>) {
        if self.watcher.closed.load(Ordering::Relaxed) {
            return;
        }

        let hop = match restat_impl(&self.watcher.path) {
            Ok(ref res) => {
                // we store the stat, but do not call the callback
                self.watcher.set_last_stat(res);
                StatWatcherHop::InitialStatSuccess
            }
            Err(_) => {
                // on enoent, eperm, we call cb with two zeroed stat objects
                // and store previous stat as a zeroed stat object, and then call the callback.
                // SAFETY: all-zero is a valid PosixStat (POD #[repr(C)])
                self.watcher
                    .set_last_stat(&bun_core::ffi::zeroed::<PosixStat>());
                StatWatcherHop::InitialStatError
            }
        };
        self.watcher.post_to_js_thread(hop, &self.ticket);
    }
}

pub(crate) struct StatWatcherTimerUpdate {
    scheduler: RefPtr<StatWatcherScheduler>,
}

impl StatWatcherTimerUpdate {
    #[allow(clippy::boxed_local, reason = "reclaim point for the boxed task")]
    pub(crate) fn run(self: Box<Self>) {
        // `bun test --isolate` retires a file's scheduler and goes on ticking.
        if !self.scheduler.is_shutdown.load(Ordering::Relaxed) {
            let mut interval = self.scheduler.get_interval();
            if let Some(appended) = self.scheduler.appended_interval.get()
                && (interval == 0 || interval > appended)
            {
                interval = appended;
                (self.scheduler.current_interval).store(interval, Ordering::Relaxed);
            }
            self.scheduler.set_timer(interval);
        }
    }
}

impl bun_event_loop::BoxedTask for StatWatcherTimerUpdate {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::StatWatcherTimerUpdate;
    fn release_unrun(self: Box<Self>) {}
    /// The scheduler's own timer; calls no script.
    fn context(&self) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}
