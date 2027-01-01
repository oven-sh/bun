//! Expires `Bun.serve()`'s cached `Date` header a second after a response formatted it.
//!
//! Only the next response starts the timer again, so an idle server is not woken for it.

use bun_core::{Timespec, TimespecMockMode};
use bun_jsc::virtual_machine::VirtualMachine;

use super::{EventLoopTimer, EventLoopTimerTag};
use crate::jsc_hooks::try_timer_all;

pub(crate) struct DateHeaderTimer {
    pub(crate) event_loop_timer: EventLoopTimer,
}

impl Default for DateHeaderTimer {
    fn default() -> Self {
        Self {
            event_loop_timer: EventLoopTimer::init_paused(EventLoopTimerTag::DateHeaderTimer),
        }
    }
}

impl DateHeaderTimer {
    pub(crate) fn run(&self, vm: &VirtualMachine) {
        vm.uws_loop().expire_date_header();
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__DateHeaderTimer__start() {
    if let Some(timers) = try_timer_all() {
        timers.update(
            &raw const timers.date_header_timer.event_loop_timer,
            &Timespec::now(TimespecMockMode::ForceRealTime).add_ms(1000),
        );
    }
}
