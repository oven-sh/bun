use bun_core::{Timespec, TimespecMockMode};
use bun_event_loop::EventLoopTimer::{OwnedTimer, Tag};
use bun_ptr::AliasableBox;

use crate::virtual_machine::VirtualMachine;

/// The timer of a worker that waits for room.
pub struct WorkerRoomTimer {
    pub timer: OwnedTimer,
    worker_id: u32,
}

/// To drop it cancels the timer.
pub(crate) struct ArmedRoomTimer(#[expect(dead_code)] AliasableBox<WorkerRoomTimer>);

impl ArmedRoomTimer {
    pub(crate) fn new(vm: &VirtualMachine, worker_id: u32, milliseconds: i64) -> Self {
        let timer = OwnedTimer::init_paused(Tag::WorkerWaitsForRoom);
        (timer.next).set(Timespec::now(TimespecMockMode::ForceRealTime).add_ms(milliseconds));
        let this = AliasableBox::new(WorkerRoomTimer { timer, worker_id });
        // SAFETY: the box is live. The timer is not linked yet, stays where it is, and unlinks itself when it drops.
        unsafe { vm.timer_insert(OwnedTimer::node(&raw const (*this.as_ptr()).timer)) };
        Self(this)
    }
}

impl WorkerRoomTimer {
    /// # Safety
    /// `this` is live. It is freed when this returns.
    pub unsafe fn run(this: *mut Self, vm: &VirtualMachine) {
        // SAFETY: fn contract.
        crate::web_worker::on_room_timer(vm, unsafe { (*this).worker_id });
    }
}
