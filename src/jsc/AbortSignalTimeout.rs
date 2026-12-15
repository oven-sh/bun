use core::cell::OnceCell;
use core::sync::atomic::{AtomicPtr, Ordering};
use std::sync::Arc;

use bun_core::{Timespec, TimespecMockMode};
use bun_event_loop::EventLoopTimer::{Clock, State, Tag};
use bun_ptr::AliasableBox;

use crate::js_threads::{self, alarms};
use crate::webcore::WeakAbortSignal;
use crate::{
    CommonAbortReason, JSGlobalObject, JsResult, ScriptTimer, VirtualMachineRef as VirtualMachine,
};

/// The timer of `AbortSignal.timeout()`.
pub struct AbortSignalTimeout {
    pub event_loop_timer: ScriptTimer,
    /// It owns the timer.
    signal: WeakAbortSignal,
    /// `VirtualMachine::hot_reload_counter` when it was set.
    pub hot_reload_counter: u32,
    /// Once its Thread has ended. It points here.
    alarm: OnceCell<Arc<AtomicPtr<AbortSignalTimeout>>>,
}

bun_event_loop::impl_timer_owner!(AbortSignalTimeout; from_timer_ptr => event_loop_timer);

/// To drop it cancels the timer.
pub(crate) struct ArmedTimeout(AliasableBox<AbortSignalTimeout>);

impl ArmedTimeout {
    /// It does not keep the event loop alive.
    pub(crate) fn new(signal: WeakAbortSignal, milliseconds: u64) -> Self {
        let vm = VirtualMachine::get();
        let milliseconds = milliseconds.max(u64::from(VirtualMachine::timer_min_delay_ms()));
        let clock = VirtualMachine::abort_signal_timeout_clock();
        let deadline = Timespec::now(match clock {
            Clock::Real => TimespecMockMode::ForceRealTime,
            Clock::Fake => TimespecMockMode::AllowMockedTime,
        })
        .add_ms(i64::try_from(milliseconds).unwrap_or(i64::MAX));

        let context = vm.context_of_caller();
        let event_loop_timer = ScriptTimer::new(Tag::AbortSignalTimeout, clock, vm, context);
        event_loop_timer.next.set(deadline);
        let this = AliasableBox::new(AbortSignalTimeout {
            event_loop_timer,
            signal,
            hot_reload_counter: vm.hot_reload_counter.get(),
            alarm: OnceCell::new(),
        });
        // SAFETY: the box is live. The timer is not linked yet, stays where it is, and unlinks itself when it drops.
        unsafe {
            let timer = &raw const (*this.as_ptr()).event_loop_timer;
            ScriptTimer::track(timer, vm, context);
            vm.timer_insert(ScriptTimer::node(timer));
        }
        Self(this)
    }

    /// When it fires, if the real clock decides that.
    pub(crate) fn real_deadline(&self) -> Option<Timespec> {
        let timer = &self.0.event_loop_timer;
        let is_set = timer.state.get() == State::ACTIVE || self.0.alarm.get().is_some();
        (is_set && timer.clock.get() == Clock::Real).then(|| timer.next.get())
    }
}

impl AbortSignalTimeout {
    /// The timer heap drops it unfired.
    ///
    /// # Safety
    /// `this` is live. It can be freed when this returns.
    pub unsafe fn discard(this: *mut Self) {
        // SAFETY: fn contract.
        if js_threads::enabled() && unsafe { Self::try_leave_to_heir(this) } {
            return;
        }
        // SAFETY: fn contract.
        if let Some(signal) = unsafe { (*this).signal.upgrade() } {
            signal.cancel_timeout();
        }
    }

    /// # Safety
    /// `this` is live.
    #[cold]
    unsafe fn try_leave_to_heir(this: *mut Self) -> bool {
        // SAFETY: fn contract.
        let (vm, timeout) = (VirtualMachine::get(), unsafe { &*this });
        if !vm.is_ending_js_thread.get() || !vm.script_allowed() {
            return false;
        }
        let deadline = timeout.event_loop_timer.next.get();
        timeout.event_loop_timer.disarm();
        let alarm = timeout.alarm.get_or_init(|| Arc::new(AtomicPtr::new(this)));
        let mut timer = Some((deadline, alarms::Timer::OfSignal(Arc::downgrade(alarm))));
        alarms::try_set(vm, &mut || timer.take())
    }

    pub(crate) fn run_on_heir(
        timeout: &alarms::WeakTimeout,
        global: &JSGlobalObject,
    ) -> JsResult<()> {
        let Some(this) = timeout.upgrade().map(|it| it.load(Ordering::Relaxed)) else {
            return Ok(());
        };
        // SAFETY: it holds the strong reference, and this is its VM, which alone drops it.
        crate::call_check_slow(global, || unsafe { Self::run(this, VirtualMachine::get()) })
    }

    /// # Safety
    /// As [`discard`](Self::discard).
    pub unsafe fn run(this: *mut Self, vm: &VirtualMachine) {
        // SAFETY: fn contract. It is not read after what frees it.
        let (signal, is_stale) = unsafe {
            let this = &*this;
            let is_stale = this.event_loop_timer.has_outlived_its_script(vm);
            (this.signal.upgrade(), is_stale)
        };
        let Some(signal) = signal else { return };
        if is_stale {
            return signal.cancel_timeout();
        }
        let _guard = vm.enter_event_loop_scope();
        signal.signal(vm.global(), CommonAbortReason::Timeout);
    }
}
