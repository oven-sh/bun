//! Timer subsystem: setTimeout/setInterval/setImmediate scheduling and the
//! event-loop timer heap.

use bun_collections::ArrayHashMap;
use bun_core::{Timespec, TimespecMockMode};
use bun_io::heap::HeapNode as _;
use bun_jsc::JsCell;
use bun_jsc::event_loop::QueuedImmediate;
use bun_jsc::virtual_machine::{CancelHotRunTimers, VirtualMachine};
use bun_threading::Guarded;
use core::cell::{Cell, UnsafeCell};
use std::rc::Rc;

pub(crate) use bun_event_loop::EventLoopTimer::{
    Clock, EventLoopTimer, OwnedTimer, State as EventLoopTimerState, Tag as EventLoopTimerTag,
};

use crate::jsc_hooks::timer_all;
use crate::node::histogram::Interval;

#[path = "Timer.rs"]
pub(crate) mod timer;

#[path = "TimeoutObject.rs"]
mod timeout_object;
pub(crate) use timeout_object::TimeoutObject;

#[path = "ImmediateObject.rs"]
mod immediate_object;
pub(crate) use immediate_object::ImmediateObject;

mod js_timer;
pub(crate) use js_timer::call_catching;

#[path = "DateHeaderTimer.rs"]
mod date_header_timer;
pub(crate) use date_header_timer::DateHeaderTimer;

#[derive(Default)]
pub(crate) struct TimerHeap(bun_io::heap::Intrusive<EventLoopTimer>);

impl TimerHeap {
    #[inline]
    pub(crate) fn peek(&self) -> Option<*mut EventLoopTimer> {
        let r = self.0.peek();
        if r.is_null() { None } else { Some(r) }
    }

    /// # Safety
    /// `v` is a valid node not currently in any heap
    /// (its `IntrusiveField` links are null).
    #[inline]
    unsafe fn insert(&self, v: *const EventLoopTimer) {
        // SAFETY: forwarded — see fn contract.
        unsafe { self.0.insert(v.cast_mut()) };
    }

    /// # Safety
    /// `v` is a node currently in *this* heap.
    #[inline]
    unsafe fn remove(&self, v: *const EventLoopTimer) {
        // SAFETY: forwarded — see fn contract.
        unsafe { self.0.remove(v.cast_mut()) };
    }

    #[inline]
    pub(crate) fn delete_min(&self) -> Option<*mut EventLoopTimer> {
        // SAFETY: all reachable nodes were inserted via `insert()` and remain
        // live until popped (intrusive invariant maintained by `All`).
        unsafe {
            let min = self.0.delete_min();
            min.as_ref()?.state.set(EventLoopTimerState::FIRED);
            Some(min)
        }
    }

    /// For callers that unlink what they find, or go on to its owner.
    fn nodes(&self) -> Vec<*mut EventLoopTimer> {
        // SAFETY: a node is live while it is linked, and `collect` links none.
        unsafe { self.0.iter() }.collect()
    }

    fn iter(&self) -> impl Iterator<Item = &EventLoopTimer> {
        // SAFETY: a node is live while it is linked. Private: the methods below only read.
        unsafe { self.0.iter().map(|node| &*node) }
    }

    pub(crate) fn first_deadline(&self) -> Option<Timespec> {
        // SAFETY: `peek` returns a live heap node.
        self.peek().map(|first| unsafe { (*first).next.get() })
    }

    pub(crate) fn last_deadline(&self) -> Option<Timespec> {
        let last = self
            .iter()
            .reduce(|last, node| if last.less(node) { node } else { last });
        last.map(|last| last.next.get())
    }

    pub(crate) fn has_immediate(&self) -> bool {
        self.iter()
            .any(|node| node.tag == EventLoopTimerTag::ImmediateObject)
    }

    pub(crate) fn delete_first_immediate(&self) -> Option<*mut EventLoopTimer> {
        let first = self.first_immediate()?;
        // SAFETY: just found in this heap.
        unsafe {
            self.remove(first);
            (*first).state.set(EventLoopTimerState::FIRED);
        }
        Some(first)
    }

    /// Only a faked `setImmediate` puts an `ImmediateObject` in a heap.
    fn first_immediate(&self) -> Option<*mut EventLoopTimer> {
        // SAFETY: a node is live while it is linked, and this links none.
        unsafe {
            let is_immediate =
                |&node: &*mut EventLoopTimer| (*node).tag == EventLoopTimerTag::ImmediateObject;
            self.peek().filter(is_immediate).or_else(|| {
                let immediates = self.0.iter().filter(is_immediate);
                immediates.reduce(|first, node| if (*node).less(&*first) { node } else { first })
            })
        }
    }

    pub(crate) fn has_program_timer(&self) -> bool {
        self.iter().any(|node| !node.tag.is_housekeeping())
    }

    pub(crate) fn count(&self) -> usize {
        self.iter().count()
    }
}

pub(crate) use crate::test_runner::timers::fake_timers::FakeTimers;

/// Samples the event loop for every enabled `monitorEventLoopDelay()` histogram of this thread, with one timer.
pub(crate) struct EventLoopDelayMonitor {
    enabled: UnsafeCell<Vec<EnabledInterval>>,
    pub(crate) event_loop_timer: EventLoopTimer,
}

struct EnabledInterval {
    /// Weak, so a histogram that is collected while enabled stops being sampled. It holds no JS value.
    interval: std::rc::Weak<Interval>,
    next: Timespec,
}

impl Default for EventLoopDelayMonitor {
    fn default() -> Self {
        Self {
            enabled: UnsafeCell::default(),
            event_loop_timer: EventLoopTimer::init_paused(EventLoopTimerTag::EventLoopDelayMonitor),
        }
    }
}

impl EventLoopDelayMonitor {
    pub(crate) fn enable(&self, interval: &Rc<Interval>) {
        let now = Timespec::now(TimespecMockMode::ForceRealTime);
        // SAFETY: JS thread; the borrow ends at this statement, which runs no JS.
        unsafe { &mut *self.enabled.get() }.push(EnabledInterval {
            interval: Rc::downgrade(interval),
            next: now.add_ms(i64::from(interval.resolution_ms)),
        });
        self.schedule();
    }

    pub(crate) fn disable(&self, interval: &Rc<Interval>) {
        // SAFETY: as `enable`.
        unsafe { &mut *self.enabled.get() }
            .retain(|enabled| !core::ptr::eq(enabled.interval.as_ptr(), Rc::as_ptr(interval)));
        self.schedule();
    }

    pub(crate) fn disable_all(&self) {
        // SAFETY: as `enable`.
        unsafe { &mut *self.enabled.get() }.clear();
        self.schedule();
    }

    pub(crate) fn on_fire(&self, now: &Timespec, vm: &VirtualMachine) {
        let mut allocated = 0;
        // SAFETY: as `enable`.
        unsafe { &mut *self.enabled.get() }.retain_mut(|enabled| {
            let Some(interval) = enabled.interval.upgrade() else {
                return false;
            };
            if enabled.next.order(now).is_le() {
                // From the time of the sample, which is later than `now` if a timer before this one was slow: the
                // next sample is then no sooner than the resolution. `All::drain_timers` pops every node due at
                // or before `now`.
                let (sampled_at, grown) = interval.sample();
                enabled.next = sampled_at.add_ms(i64::from(interval.resolution_ms));
                allocated += grown;
            }
            true
        });
        self.schedule();
        if allocated > 0 {
            // This can collect, so it comes last.
            vm.jsc_vm()
                .report_extra_memory_allocated(bun_jsc::JSValue::UNDEFINED, allocated);
        }
    }

    /// Arms the timer for the interval that is due first.
    fn schedule(&self) {
        // SAFETY: JS thread; `min_by` is the last use.
        let enabled = unsafe { &*self.enabled.get() };
        let next = enabled.iter().map(|enabled| enabled.next);
        if let Some(next) = next.min_by(Timespec::order) {
            timer_all().update(&raw const self.event_loop_timer, &next);
        } else {
            self.event_loop_timer.disarm();
        }
    }
}

pub(crate) use crate::jsc::AbortSignalTimeout;

/// Ends a timer that script set, without running it. Runs no JS, and frees nothing but its owner.
///
/// SAFETY: `node` is the node of a live `ScriptTimer`.
pub(crate) unsafe fn discard_js_timer(node: *const EventLoopTimer) {
    // SAFETY: fn contract; the tag names the owner.
    unsafe {
        match (*node).tag {
            EventLoopTimerTag::TimeoutObject => (*TimeoutObject::from_timer_ptr(node)).cancel(),
            EventLoopTimerTag::ImmediateObject => (*ImmediateObject::from_timer_ptr(node)).cancel(),
            EventLoopTimerTag::AbortSignalTimeout => {
                AbortSignalTimeout::discard(AbortSignalTimeout::from_timer_ptr(node))
            }
            tag => debug_assert!(false, "{} has no release path", <&'static str>::from(tag)),
        }
    }
}

/// A timer created by WTF code and invoked by Bun's event loop.
#[path = "WTFTimer.rs"]
pub(crate) mod wtf_timer;
pub(crate) use wtf_timer::WTFTimer;

struct Drain {
    /// The clock is not read while the heap is empty.
    started: Option<Timespec>,
    now: Timespec,
    epoch: u32,
    is_idle: bool,
    is_past_delay: bool,
}

/// Timers fire JavaScript that schedules and clears timers, so this is only ever shared.
pub(crate) struct All {
    /// Id of the next timer. Allocate ids with [`All::next_id`].
    pub(crate) last_id: Cell<u64>,
    /// `last_id` at the latest `--hot` reload.
    first_id_of_hot_run: Cell<u64>,
    pub(crate) thread_id: std::thread::ThreadId,
    pub(crate) timers: TimerHeap,
    pub(crate) active_timer_count: Cell<i32>,
    /// Whether we have emitted a warning for passing a negative timeout duration
    pub(crate) warned_negative_number: Cell<bool>,
    /// Whether we have emitted a warning for passing NaN for the timeout duration
    pub(crate) warned_not_number: Cell<bool>,
    /// `bun test`: see `EventLoopTimer::is_due_when_idle`. Testing Library and user-event await a `setTimeout()`
    /// without a delay after every step.
    pub(crate) zero_delay_is_due_when_idle: Cell<bool>,
    /// The latest `EventLoopTimer::epoch`.
    epoch: Cell<u32>,
    /// See `delay_next_drain`. `None` from the start of a drain until it sets a timer or ends.
    delayed_at_ms: Cell<Option<i64>>,
    pub(crate) immediate_ref_count: Cell<i32>,
    pub(crate) event_loop_delay: EventLoopDelayMonitor,
    pub(crate) fake_timers: FakeTimers,
    /// The timers whose id script has read.
    ids: JsCell<ArrayHashMap<u64, *const TimeoutObject>>,
    pub(crate) date_header_timer: DateHeaderTimer,
    pub(crate) wtf_timers: Guarded<TimerHeap>,
}

impl All {
    pub(crate) fn init() -> Self {
        Self {
            last_id: Cell::new(1),
            first_id_of_hot_run: Cell::new(0),
            thread_id: std::thread::current().id(),
            timers: TimerHeap::default(),
            active_timer_count: Cell::new(0),
            warned_negative_number: Cell::new(false),
            warned_not_number: Cell::new(false),
            zero_delay_is_due_when_idle: Cell::new(false),
            epoch: Cell::new(0),
            delayed_at_ms: Cell::new(None),
            immediate_ref_count: Cell::new(0),
            event_loop_delay: EventLoopDelayMonitor::default(),
            fake_timers: FakeTimers::default(),
            ids: JsCell::default(),
            date_header_timer: DateHeaderTimer::default(),
            wtf_timers: Guarded::init(TimerHeap::default()),
        }
    }

    /// Returns a new timer id. Ids are positive and never repeat, because a 64-bit counter won't wrap.
    #[inline]
    pub(crate) fn next_id(&self) -> u64 {
        let id = self.last_id.get();
        self.last_id.set(id.wrapping_add(1));
        id
    }

    #[inline]
    fn assert_js_thread(&self, timer: &EventLoopTimer) {
        debug_assert!(
            timer.tag == EventLoopTimerTag::UvTimer
                || self.thread_id == std::thread::current().id(),
            "timer::All: non-WTF timers may only be touched on the owning JS thread",
        );
    }

    pub(crate) fn insert(&self, timer: *const EventLoopTimer) {
        // SAFETY: caller guarantees `timer` is a valid live EventLoopTimer.
        let node = unsafe { &*timer };
        self.assert_js_thread(node);
        debug_assert!(node.tag != EventLoopTimerTag::WTFTimer, "use wtf_arm");

        self.epoch.update(|epoch| epoch.wrapping_add(1));
        node.epoch.set(self.epoch.get());

        // Every other timer stays on the clock it was made for.
        if node.tag == EventLoopTimerTag::CronJob {
            node.clock.set(self.fake_timers.set_timeout_clock());
        }
        if node.clock.get() == Clock::Fake {
            // SAFETY: see fn contract
            unsafe { self.fake_timers.timers.insert(timer) };
            node.state.set(EventLoopTimerState::ACTIVE);
            bun_removable_features::removable_body_behind_value!(Test, {
                self.fake_timers.post_auto_step();
            });
        } else {
            // SAFETY: see fn contract
            unsafe { self.timers.insert(timer) };
            node.state.set(EventLoopTimerState::ACTIVE);
            self.delay_next_drain();
        }
    }

    /// On Windows, I/O gets the rest of the millisecond, so that an interval that overruns does not slow it to one step per callback.
    fn delay_next_drain(&self) {
        if cfg!(windows) && self.delayed_at_ms.get().is_none() {
            let now_ms = Timespec::now(TimespecMockMode::ForceRealTime).ms();
            self.delayed_at_ms.set(Some(now_ms));
        }
    }

    fn is_delayed(&self, timer: &EventLoopTimer, now: &Timespec) -> bool {
        self.delayed_at_ms.get() == Some(now.ms()) && timer.tag != EventLoopTimerTag::UvTimer
    }

    pub(crate) fn remove(&self, timer: &EventLoopTimer) {
        self.assert_js_thread(timer);
        if timer.state.get() != EventLoopTimerState::ACTIVE {
            return;
        }
        match timer.clock.get() {
            // SAFETY: linked, in the heap of its clock.
            Clock::Real => unsafe { self.timers.remove(timer) },
            // SAFETY: as above.
            Clock::Fake => unsafe { self.fake_timers.timers.remove(timer) },
        }
        timer.state.set(EventLoopTimerState::CANCELLED);
    }

    /// Remove the EventLoopTimer if necessary, then re-insert at `time`.
    ///
    /// SAFETY: `timer` is live, with the provenance of the owner that its tag names.
    pub(crate) fn update(&self, timer: *const EventLoopTimer, time: &Timespec) {
        // SAFETY: caller guarantees `timer` is a valid live EventLoopTimer.
        let node = unsafe { &*timer };
        self.remove(node);
        node.next.set(*time);
        self.insert(timer);
    }

    fn wtf_arm(&self, timer: *const EventLoopTimer, time: &Timespec) {
        // SAFETY: caller guarantees `timer` is a valid live EventLoopTimer.
        let node = unsafe { &*timer };
        debug_assert!(node.tag == EventLoopTimerTag::WTFTimer);
        {
            let wtf = self.wtf_timers.lock();
            // SAFETY: `timer` is live; its state and heap links only change under this guard.
            unsafe {
                if node.state.get() == EventLoopTimerState::ACTIVE {
                    wtf.remove(timer);
                }
                node.next.set(*time);
                wtf.insert(timer);
            }
            node.state.set(EventLoopTimerState::ACTIVE);
        }
    }

    fn wtf_disarm(&self, timer: &EventLoopTimer) {
        debug_assert!(timer.tag == EventLoopTimerTag::WTFTimer);
        let wtf = self.wtf_timers.lock();
        if timer.state.get() == EventLoopTimerState::ACTIVE {
            // SAFETY: its state and heap links only change under this guard.
            unsafe { wtf.remove(timer) };
            timer.state.set(EventLoopTimerState::CANCELLED);
        }
    }

    fn drain_due_wtf_timers(
        &self,
        maybe_now: &mut Option<Timespec>,
        vm: &VirtualMachine,
    ) -> Option<Timespec> {
        loop {
            let (min, now) = {
                let wtf = self.wtf_timers.lock();
                let min_next = wtf.first_deadline()?;
                let now = *maybe_now
                    .get_or_insert_with(|| Timespec::now(TimespecMockMode::ForceRealTime));
                if min_next.greater(&now) {
                    return Some(min_next);
                }
                (wtf.delete_min()?, now)
            };
            // SAFETY: `min` is live; the guard is not held here.
            let fired = unsafe { crate::dispatch::fire_timer(min, &now, vm) };
            // WTF timers run JSC-internal work, not user JS; a stop found here
            // is the loop's to act on at its next gate, and the heap's next
            // deadline is still reported to the poll.
            let _ = fold_timer(vm, fired);
            // It may have armed itself again, from a reading of its own.
            *maybe_now = None;
        }
    }

    #[inline]
    pub(crate) fn soonest(a: Option<Timespec>, b: Option<Timespec>) -> Option<Timespec> {
        match (a, b) {
            (Some(a), Some(b)) => Some(if a.greater(&b) { b } else { a }),
            (a, b) => a.or(b),
        }
    }

    /// Called from `EventLoop::auto_tick` to compute the epoll/kqueue timeout.
    /// Returns `true` if `spec` was written. `now_out` receives the monotonic reading this
    /// took, if any, for the caller to share with the tick (see `NOW_NS_UNKNOWN`).
    pub(crate) fn get_timeout(
        &self,
        spec: &mut Timespec,
        has_pending_immediate: bool,
        vm: &VirtualMachine,
        now_out: &mut Option<Timespec>,
    ) -> bool {
        if has_pending_immediate {
            *spec = Timespec { sec: 0, nsec: 0 };
            return true;
        }

        Bun__StaticTier__expectTimeouts(vm.unhandled_error_counter.get() != 0);
        let maybe_now: &mut Option<Timespec> = now_out;

        let wtf_next = self.drain_due_wtf_timers(maybe_now, vm);

        let reg_next = self.timers.peek().map(|first| {
            // SAFETY: `peek` returns a live heap node.
            let first = unsafe { &*first };
            let next = first.next.get();
            let now =
                maybe_now.get_or_insert_with(|| Timespec::now(TimespecMockMode::ForceRealTime));
            if !self.is_delayed(first, now) {
                return next;
            }
            core::cmp::max_by(next, Timespec::EPOCH.add_ms(now.ms() + 1), Timespec::order)
        });

        let Some(next) = Self::soonest(wtf_next, reg_next) else {
            return false;
        };

        // Real clock: both heaps hold opt-out-of-fake-timers nodes armed in
        // real-time units; the mocked clock made internal pacing spin on re-arm.
        let now = *maybe_now.get_or_insert_with(|| Timespec::now(TimespecMockMode::ForceRealTime));
        if next.greater(&now) && !(self.is_due_when_idle() && self.is_idle(vm)) {
            *spec = next.duration(&now);
        } else {
            *spec = Timespec { sec: 0, nsec: 0 };
        }
        true
    }

    /// Whether the event loop would only sleep until the next timer: nothing is queued, and nothing but timers and immediates
    /// keeps it alive. A read, a request or a child process that is under way may well end within 1 ms, and tests count on that.
    fn is_idle(&self, vm: &VirtualMachine) -> bool {
        let own = u32::from(self.active_timer_count.get() > 0)
            + u32::from(self.immediate_ref_count.get() > 0);
        !vm.has_queued_work()
            && vm.uws_loop().active_count() <= own
            && !Bun__StaticTier__hasNewTasks()
    }

    /// Whether the first timer does not wait for its deadline. See `EventLoopTimer::is_due_when_idle`.
    fn is_due_when_idle(&self) -> bool {
        self.timers.peek().is_some_and(|first| {
            // SAFETY: `peek` returns a live heap node.
            unsafe { (*first).is_due_when_idle.get() }
        })
    }

    /// A static program has a heap of its own. Fires those in it that come before the first of this one.
    /// Returns `None` if the other timers are to wait for the next turn, behind the program's tasks.
    #[inline(always)]
    fn fire_static_timeouts(&self, drain: &mut Drain) -> Option<()> {
        while let Some(due) = Bun__StaticTier__firstTimeout() {
            let started = *drain.started.get_or_insert_with(|| {
                drain.now = Timespec::now(TimespecMockMode::ForceRealTime);
                drain.now
            });
            let early = i64::from(drain.is_idle && self.is_due_when_idle());
            // SAFETY: peek returns a live heap node
            let first = self.timers.peek().map(|it| unsafe { (*it).next.get() });
            let limit = started.add_ms(early).ns();
            let limit = first.map_or(limit, |it| limit.min(it.ns()));
            let Some(spare) = limit.checked_sub(due.get()) else {
                break;
            };
            if Bun__StaticTier__fireTimeouts(spare) {
                put_static_tasks_first()?;
            }
        }
        Some(())
    }

    /// Lets a static program take what has arrived for it before a timeout of this heap fires, as it does before its own.
    #[cold]
    #[inline(never)]
    fn next_behind_static_arrivals(
        &self,
        drain: &mut Drain,
        deadline: Timespec,
    ) -> Option<*mut EventLoopTimer> {
        if Bun__StaticTier__takeArrivals(deadline.ns(), drain.now.add_ms(1).ns()) {
            put_static_tasks_first()?;
        }
        self.next::<true>(drain)
    }

    /// Pop the next due timer.
    #[inline(always)]
    fn next<const IS_STATIC: bool>(&self, drain: &mut Drain) -> Option<*mut EventLoopTimer> {
        if IS_STATIC {
            self.fire_static_timeouts(drain)?;
        }
        // SAFETY: peek returns a live heap node
        let first = unsafe { &*self.timers.peek()? };
        let started = *drain.started.get_or_insert_with(|| {
            // Real clock: this heap is the opt-out-of-fake-timers set.
            drain.now = Timespec::now(TimespecMockMode::ForceRealTime);
            drain.now
        });
        let deadline = first.next.get();
        if deadline.greater(&drain.now) {
            // All that were set before this drain run in it, as in Node. What its callbacks set is due later than 1 ms after
            // its start, so it waits for the next turn of the event loop.
            if !drain.is_idle
                || !first.is_due_when_idle.get()
                || deadline.greater(&started.add_ms(1))
            {
                return None;
            }
            drain.now = deadline;
        }
        // Armed by this drain, which would not end for as long as `now` is ahead of the clock.
        let epoch = self.epoch.get();
        if epoch.wrapping_sub(first.epoch.get()) < epoch.wrapping_sub(drain.epoch) {
            return None;
        }
        if IS_STATIC
            && Bun__StaticTier__hasArrivals(deadline.ns())
            && matches!(
                first.tag,
                EventLoopTimerTag::TimeoutObject | EventLoopTimerTag::AbortSignalTimeout
            )
        {
            return self.next_behind_static_arrivals(drain, deadline);
        }
        if !drain.is_past_delay && first.tag != EventLoopTimerTag::UvTimer {
            if self.is_delayed(first, &started) && !first.is_due_when_idle.get() {
                return None;
            }
            drain.is_past_delay = true;
            self.delayed_at_ms.set(None);
        }
        self.timers.delete_min()
    }

    pub(crate) fn drain_timers<const IS_STATIC: bool>(&self, vm: &VirtualMachine) {
        let mut wtf_now: Option<Timespec> = None;
        let _ = self.drain_due_wtf_timers(&mut wtf_now, vm);

        let mut drain = Drain {
            started: None,
            now: Timespec { sec: 0, nsec: 0 },
            epoch: self.epoch.get(),
            // An immediate or a task that the poll's callbacks queued runs before a timer that still has 1 ms to wait, as in Node.
            is_idle: self.zero_delay_is_due_when_idle.get() && self.is_idle(vm),
            is_past_delay: false,
        };
        while let Some(t) = self.next::<IS_STATIC>(&mut drain) {
            // SAFETY: `t` was just popped from the intrusive heap and is live.
            let fired = unsafe { crate::dispatch::fire_timer(t, &drain.now, vm) };
            if fold_timer(vm, fired).is_err() {
                break;
            }
        }
        self.delay_next_drain();
    }

    /// `uws_loop` is the calling VM's uws loop.
    fn increment_immediate_ref(&self, delta: i32, uws_loop: &bun_uws_sys::Loop) {
        let old = self.immediate_ref_count.get();
        let new = old + delta;
        self.immediate_ref_count.set(new);
        if old <= 0 && new > 0 {
            uws_loop.ref_();
        } else if old > 0 && new <= 0 {
            uws_loop.unref();
        }
    }

    /// `uws_loop` is the calling VM's uws loop.
    pub(crate) fn increment_timer_ref(&self, delta: i32, uws_loop: &bun_uws_sys::Loop) {
        let old = self.active_timer_count.get();
        let new = old + delta;
        debug_assert!(new >= 0);
        self.active_timer_count.set(new);
        if old <= 0 && new > 0 {
            uws_loop.ref_();
        } else if old > 0 && new <= 0 {
            uws_loop.unref();
        }
    }

    /// VM teardown, after `cancel_all_timeout_objects`: unlink every timer still
    /// in either heap, whatever its kind. Owners keep their nodes (now
    /// `CANCELLED`, which their own `state == ACTIVE` checks respect); nothing
    /// can fire afterwards even if the loop turns again.
    pub(crate) fn disarm_all_for_vm_teardown(&self) {
        for node in self.linked_nodes() {
            // SAFETY: linked when collected, and `remove` frees nothing.
            self.remove(unsafe { &*node });
        }
    }

    fn linked_nodes(&self) -> impl Iterator<Item = *mut EventLoopTimer> {
        let (real, fake) = (self.timers.nodes(), self.fake_timers.timers.nodes());
        real.into_iter().chain(fake)
    }

    /// Every timer that script set, at VM teardown and at the `--isolate` file swap. Releases `Strong`s, so it runs while the JSC heap is alive.
    pub(crate) fn cancel_all_timeout_objects(&self) {
        for node in self.linked_nodes() {
            // SAFETY: linked when collected, and a discard frees no node but its own.
            unsafe {
                if (*node).tag.is_js_timer() {
                    discard_js_timer(node);
                }
            }
        }
    }

    /// See `RuntimeHooks::end_hot_run_timers`.
    pub(crate) fn end_hot_run(&self, vm: &VirtualMachine, cancel: CancelHotRunTimers) {
        let first_id = self.first_id_of_hot_run.replace(self.last_id.get());
        if cancel == CancelHotRunTimers::None {
            return;
        }
        let all = cancel == CancelHotRunTimers::All;
        for node in self.linked_nodes() {
            // SAFETY: as in `cancel_all_timeout_objects`; the tag names the owner.
            unsafe {
                let is_cancelled = match (*node).tag {
                    EventLoopTimerTag::TimeoutObject => {
                        let timeout = &*TimeoutObject::from_timer_ptr(node);
                        timeout.id >= first_id && (all || timeout.repeats())
                    }
                    EventLoopTimerTag::ImmediateObject => {
                        all && (*ImmediateObject::from_timer_ptr(node)).id >= first_id
                    }
                    EventLoopTimerTag::AbortSignalTimeout => {
                        let timeout = &*AbortSignalTimeout::from_timer_ptr(node);
                        all && timeout.hot_reload_counter == vm.hot_reload_counter.get()
                    }
                    _ => false,
                };
                if is_cancelled {
                    discard_js_timer(node);
                }
            }
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq, strum::IntoStaticStr)]
pub(crate) enum TimeoutWarning {
    TimeoutOverflowWarning,
    TimeoutNegativeWarning,
    TimeoutNaNWarning,
}

#[repr(u8)]
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum CountdownOverflowBehavior {
    /// `setTimeout` and friends.
    OneMs,
    /// `Bun.sleep`.
    Clamp,
}

/// The timer drain's fold: report what a fired timer's handler left pending
/// as uncaught, or — if it is the VM's termination — tell the drain to stop.
#[inline]
fn fold_timer(
    vm: &VirtualMachine,
    fired: bun_event_loop::JsResult<()>,
) -> Result<(), bun_jsc::Stopped> {
    #[cold]
    #[inline(never)]
    fn report(vm: &VirtualMachine, err: bun_jsc::JsError) -> Result<(), bun_jsc::Stopped> {
        bun_jsc::task::report_error_or_terminate(vm.global(), err)
    }
    match fired {
        Ok(()) => Ok(()),
        Err(err) => report(vm, err),
    }
}

unsafe extern "C" {
    safe fn Bun__StaticTier__expectTimeouts(has_failed: bool);
    safe fn Bun__StaticTier__firstTimeout() -> Option<core::num::NonZeroU64>;
    safe fn Bun__StaticTier__fireTimeouts(spare_ns: u64) -> bool;
    safe fn Bun__StaticTier__hasArrivals(due_ns: u64) -> bool;
    safe fn Bun__StaticTier__takeArrivals(due_ns: u64, until_ns: u64) -> bool;
    safe fn Bun__StaticTier__putTasksFirst(waiting: usize, has_failed: bool) -> bool;
    safe fn Bun__StaticTier__runImmediates(
        is_first: bool,
        is_alive: bool,
        has_failed: bool,
    ) -> bool;
    pub(crate) safe fn Bun__StaticTier__hasWorkLeft() -> bool;
    pub(crate) safe fn Bun__StaticTier__hasPoll() -> bool;
    pub(crate) safe fn Bun__StaticTier__hasNewTasks() -> bool;
    safe fn Bun__StaticTier__postTasks() -> bool;
    pub(crate) safe fn Bun__StaticTier__afterPoll();
    pub(crate) safe fn Bun__StaticTier__afterTimers();
}

/// Returns `None` if the timers are to wait for the next turn. Otherwise the tasks have run.
fn put_static_tasks_first() -> Option<()> {
    let vm = VirtualMachine::get();
    let has_failed = vm.unhandled_error_counter.get() > 0;
    (!Bun__StaticTier__putTasksFirst(vm.event_loop().waiting_count(), has_failed)).then_some(())
}

/// Behind the immediates, queues the new tasks of a static program. Unless something else is waiting for the next turn,
/// this one ends here: the tasks come before input and timers, as if their work had been done by the time it began.
#[inline]
pub(crate) fn static_tasks_end_turn(vm: &VirtualMachine) -> bool {
    #[cold]
    fn post(vm: &VirtualMachine) -> bool {
        let el = vm.event_loop();
        let is_quiet = el.immediate_task_count() == 0 && !el.has_pending_tasks();
        Bun__StaticTier__postTasks() && is_quiet && vm.unhandled_error_counter.get() == 0
    }
    Bun__StaticTier__hasNewTasks() && post(vm)
}

/// Runs those that one [`QueuedImmediate::STATIC`] stands for.
#[cold]
pub(crate) fn run_static_immediates(vm: &VirtualMachine) {
    let mut is_first = true;
    while vm.script_execution_status() == bun_jsc::ScriptExecutionStatus::Running
        && Bun__StaticTier__runImmediates(
            is_first,
            vm.is_event_loop_alive_excluding_immediates(),
            vm.unhandled_error_counter.get() != 0,
        )
    {
        is_first = false;
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__queueImmediates(ends_turn: bool) {
    VirtualMachine::get().enqueue_immediate_task(if ends_turn {
        QueuedImmediate::REST_OF_STATIC_TURN
    } else {
        QueuedImmediate::STATIC
    });
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__runJobs() {
    VirtualMachine::get().drain_microtasks();
}

/// Whether a checkpoint may have more to run than ticks and jobs.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__hasDeferredWork() -> bool {
    let vm = VirtualMachine::get();
    !vm.event_loop().deferred_tasks.is_empty() || vm.uws_loop().has_quic()
}

/// What is left of a checkpoint that has nothing to run.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__passCheckpoint() {
    let vm = VirtualMachine::get();
    vm.jsc_vm().release_weak_refs();
    if vm.event_loop().deferred_tasks.is_empty() {
        vm.event_loop().deferred_tasks.run();
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__isLoopAlive() -> bool {
    VirtualMachine::get().is_event_loop_alive()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__holdLoop(is_held: bool) {
    let vm = VirtualMachine::get();
    crate::jsc_hooks::timer_all().increment_timer_ref(if is_held { 1 } else { -1 }, vm.uws_loop());
}
