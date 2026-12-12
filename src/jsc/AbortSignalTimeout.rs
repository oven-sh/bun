use bun_core::{Timespec, TimespecMockMode};
use bun_event_loop::EventLoopTimer::{Clock, State, Tag};
use bun_ptr::AliasableBox;

use crate::webcore::WeakAbortSignal;
use crate::{CommonAbortReason, ScriptTimer, VirtualMachineRef as VirtualMachine};

/// The timer of `AbortSignal.timeout()`.
pub struct AbortSignalTimeout {
    pub event_loop_timer: ScriptTimer,
    /// It owns the timer.
    signal: WeakAbortSignal,
    /// `VirtualMachine::hot_reload_counter` when it was set.
    pub hot_reload_counter: u32,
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
        (timer.state.get() == State::ACTIVE && timer.clock.get() == Clock::Real)
            .then(|| timer.next.get())
    }
}

impl AbortSignalTimeout {
    /// The timer heap drops it unfired.
    ///
    /// # Safety
    /// `this` is live. It is freed when this returns.
    pub unsafe fn discard(this: *mut Self) {
        // SAFETY: fn contract.
        if let Some(signal) = unsafe { (*this).signal.upgrade() } {
            signal.cancel_timeout();
        }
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
