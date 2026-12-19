use bun_jsc::bindgen::{JsScope, JsWrapper};
use bun_jsc::event_loop::QueuedImmediate;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{JSGlobalObject, JSValue, JsCell, JsResult, JsThread, ScriptTimer, WrapperGuard};
use bun_ptr::{RefCount, RefPtr};

use crate::generated_bindgen::timer::js_Immediate as js;
use crate::jsc_hooks::timer_all_of;

use super::across_threads::{Request, SharedState};
use super::js_timer::{self, Armed, WaitsIn};
use super::{Clock, EventLoopTimer, EventLoopTimerTag};

/// `Immediate`, declared in `Timer.bind.ts`. The JS object holds a ref, and so does the loop's queue.
#[derive(bun_ptr::RefCounted)]
pub(crate) struct ImmediateObject {
    ref_count: RefCount<Self>,
    /// Linked only on the fake clock.
    event_loop_timer: ScriptTimer,
    pub(crate) id: u64,
    phase: JsCell<Phase>,
    shared: SharedState,
}

enum Phase {
    /// In the loop's queue. On the fake clock: linked, or in its callback.
    Live(Armed),
    /// Out of the loop's queue: in its callback, or dropped without running.
    Dequeued,
    Done,
}

bun_event_loop::impl_timer_owner!(ImmediateObject; from_timer_ptr => event_loop_timer);

impl ImmediateObject {
    pub(super) fn init(
        cx: &JsThread<'_>,
        id: u64,
        callback: JSValue,
        arguments: JSValue,
        clock: Clock,
    ) -> JSValue {
        let (vm, global) = (cx.vm(), cx.global());
        let tag = EventLoopTimerTag::ImmediateObject;
        let immediate = RefPtr::new(Self {
            ref_count: RefCount::init(),
            event_loop_timer: ScriptTimer::new(tag, clock, vm, cx.context()),
            id,
            phase: JsCell::new(Phase::Done),
            shared: SharedState::new(),
        });
        let queued = (clock == Clock::Real).then(|| immediate.clone());
        let wrapper = js::wrap(immediate, global);
        let this = wrapper.to_js();
        let timer = &raw const wrapper.event_loop_timer;
        ScriptTimer::track(timer, vm, cx.context());
        js::arguments_set_cached(this, global, arguments);
        js::callback_set_cached(this, global, callback);

        let mut armed = Armed::new(this, vm);
        match queued {
            Some(queued) => vm.enqueue_immediate_task(Self::into_queue(queued)),
            None => {
                let timers = timer_all_of(vm);
                let min_delay = i64::from(timers.fake_timers.min_delay_ms());
                let deadline = timers.fake_timers.now().add_ms(min_delay);
                timers.update(ScriptTimer::node(timer), &deadline);
            }
        }
        armed.hold_loop(vm, wrapper.waits_in());
        wrapper.phase.set(Phase::Live(armed));
        js_timer::did_schedule(cx, id, true);
        this
    }

    fn into_queue(this: RefPtr<Self>) -> QueuedImmediate {
        // SAFETY: transfers the ref that `this` owned.
        unsafe { QueuedImmediate::from_raw(this.into_raw().cast()) }
    }

    pub(crate) fn from_queue(task: QueuedImmediate) -> RefPtr<Self> {
        // SAFETY: guaranteed by the contract of `QueuedImmediate::from_raw`.
        unsafe { RefPtr::from_raw(task.into_raw().cast()) }
    }

    fn waits_in(&self) -> WaitsIn {
        match self.event_loop_timer.clock.get() {
            Clock::Real => WaitsIn::ImmediateQueue,
            Clock::Fake => WaitsIn::Heap,
        }
    }

    fn finish(&self) {
        self.shared.set_destroyed(true);
        self.phase.set(Phase::Done);
    }

    fn may_run(&self, vm: &VirtualMachine) -> bool {
        js_timer::may_run(&self.event_loop_timer, vm) && !self.shared.has(Request::Cancel)
    }

    fn dequeue(&self) -> Option<Armed> {
        match self.phase.replace(Phase::Dequeued) {
            Phase::Live(armed) => Some(armed),
            cleared => {
                self.phase.set(cleared);
                None
            }
        }
    }

    fn call(&self, vm: &VirtualMachine, this: JSValue, thrown: Option<&mut JSValue>) -> bool {
        // It runs once, and can outlive that.
        let threw = js::callback_take_cached(this, vm.global()).is_some_and(|callback| {
            let arguments = js::arguments_take_cached(this, vm.global());
            js_timer::call(vm, self.id, this, callback, arguments, thrown)
        });
        self.finish();
        threw
    }

    /// `queued` is the queue's ref. Returns whether the microtask checkpoint is still owed.
    pub(crate) fn run(queued: RefPtr<Self>, vm: &VirtualMachine) -> bool {
        let Some(armed) = queued.dequeue() else {
            return false;
        };
        if !queued.may_run(vm)
            || (!armed.holds_loop() && !vm.is_event_loop_alive_excluding_immediates())
        {
            return false;
        }
        let this = armed.this();
        drop(armed);

        vm.event_loop().enter();
        let threw = queued.call(vm, this, None);
        drop(queued);
        let stopped = vm.event_loop().exit_maybe_drain_microtasks(!threw).is_err();
        stopped || threw
    }

    pub(crate) fn release_unrun(&self) {
        drop(self.dequeue());
    }

    /// SAFETY: a heap has just popped `node`, which is an `ImmediateObject`'s.
    pub(crate) unsafe fn fire(
        node: *mut EventLoopTimer,
        vm: &VirtualMachine,
        thrown: Option<&mut JSValue>,
    ) {
        // Dropped last: the microtask checkpoint does not keep the object alive.
        let _entered;
        // SAFETY: fn contract. It was linked, so its root holds the JS object, which holds a ref.
        let immediate = unsafe {
            let native = Self::from_timer_ptr(node);
            let Phase::Live(armed) = (*native).phase.get() else {
                debug_assert!(false, "a linked immediate is live");
                return;
            };
            WrapperGuard::from_parts(armed.this(), core::ptr::NonNull::new_unchecked(native))
        };
        if !immediate.may_run(vm) {
            js_timer::did_cancel(vm, immediate.id);
            return immediate.cancel();
        }
        _entered = vm.enter_event_loop_scope();
        immediate.call(vm, immediate.to_js(), thrown);
    }

    /// It stays in the loop's queue, which skips it.
    pub(super) fn cancel(&self) {
        self.event_loop_timer.disarm();
        self.finish();
    }

    /// `clearImmediate(value)`, on any thread.
    pub(super) fn clear(value: JSValue) {
        // SAFETY: it is what `[Symbol.dispose]()` does.
        if let Some(immediate) = unsafe { js::from_js_of_any_thread(&value) } {
            immediate.cancel_from_any_thread(value);
        }
    }

    fn cancel_from_any_thread(&self, this: JSValue) {
        if bun_jsc::js_threads::enabled() {
            return self.cancel_with_threads(this);
        }
        self.cancel();
    }

    #[cold]
    #[inline(never)]
    fn cancel_with_threads(&self, this: JSValue) {
        if !self.shared.ask_owner(this, Request::Cancel, Self::catch_up) {
            self.cancel();
        }
    }

    fn catch_up(_: &JSGlobalObject, this: JSValue) -> JsResult<()> {
        let immediate = js::from_js(&this).expect("this thread's");
        immediate.shared.take(Request::CatchUp);
        if immediate.shared.has(Request::Cancel) {
            immediate.cancel();
        }
        immediate.hold_loop_if(immediate.shared.refd());
        Ok(())
    }

    fn hold_loop_if(&self, refd: bool) {
        self.phase.with_mut(|phase| match phase {
            Phase::Live(armed) if refd => armed.hold_loop(VirtualMachine::get(), self.waits_in()),
            Phase::Live(armed) => armed.release_loop(),
            Phase::Dequeued | Phase::Done => {}
        });
    }

    fn set_refd(&self, this: JSValue, refd: bool) -> JSValue {
        self.shared.set_refd(refd);
        if !(self.shared).ask_owner(this, Request::CatchUp, Self::catch_up) {
            self.hold_loop_if(refd);
        }
        this
    }

    pub(crate) fn do_ref(&self, this_value: JsWrapper<'_, Self>) -> JSValue {
        self.set_refd(this_value.to_js(), true)
    }

    pub(crate) fn do_unref(&self, this_value: JsWrapper<'_, Self>) -> JSValue {
        self.set_refd(this_value.to_js(), false)
    }

    pub(crate) fn has_ref(&self, this_value: JsWrapper<'_, Self>) -> bool {
        self.shared.refd()
            && !self.shared.is_destroyed()
            && (this_value.to_js().belongs_to_another_thread()
                || matches!(self.phase.get(), Phase::Live(_)))
    }

    pub(crate) fn get_destroyed(&self) -> bool {
        self.shared.is_destroyed()
    }

    /// No `clear*` function takes it.
    pub(crate) fn to_primitive(&self) -> u64 {
        self.id
    }

    pub(crate) fn dispose(&self, this_value: JsWrapper<'_, Self>, _cx: &mut JsScope<'_>) {
        self.cancel_from_any_thread(this_value.to_js());
    }
}
