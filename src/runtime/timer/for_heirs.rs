//! The unref'd timeouts of Threads that have ended. Each is live but in no heap, and holds no event loop.

use core::cell::RefCell;
use std::sync::Arc;

use bun_collections::ArrayHashMap;
use bun_jsc::js_threads::alarms::{self, RunTimeout, Timer};
use bun_jsc::js_threads::runner;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_ptr::RefPtr;

use super::{EventLoopTimerTag, TimeoutObject};
use crate::jsc_hooks::timer_all_of;

/// By ID.
pub(super) type TimeoutsForHeirs = RefCell<ArrayHashMap<u64, Entry>>;

pub(super) struct Entry {
    timeout: RefPtr<TimeoutObject>,
    /// It has another one once it has been refreshed.
    epoch: u32,
    _alarm: Arc<RunTimeout>,
}

impl Entry {
    fn is_waiting(&self) -> bool {
        self.timeout.event_loop_timer.epoch.get() == self.epoch
            && self.timeout.is_unreferenced_timeout()
    }
}

/// Those of the current Thread.
#[inline(never)]
pub(crate) fn leave_all(vm: &VirtualMachine) {
    let mut timeouts = Vec::new();
    for node in timer_all_of(vm).timers.nodes() {
        // SAFETY: it is linked, and the tag names its owner.
        unsafe {
            if (*node).tag == EventLoopTimerTag::TimeoutObject
                && let timeout = TimeoutObject::from_timer_ptr(node)
                && (*timeout).is_unreferenced_timeout()
            {
                timeouts.push(RefPtr::init_ref(timeout));
            }
        }
    }
    if !timeouts.is_empty() {
        leave(vm, timeouts);
    }
}

fn leave(vm: &VirtualMachine, mut timeouts: Vec<RefPtr<TimeoutObject>>) {
    alarms::try_set(vm, &mut || {
        let timeout = timeouts.pop()?;
        let (id, node) = (timeout.id, &timeout.event_loop_timer);
        let alarm = Arc::<RunTimeout>::new(run);
        let result = (node.next.get(), Timer::OfScript(id, Arc::downgrade(&alarm)));
        node.disarm();
        let entry = Entry {
            epoch: node.epoch.get(),
            timeout,
            _alarm: alarm,
        };
        timer_all_of(vm).for_heirs.borrow_mut().insert(id, entry);
        Some(result)
    });
}

#[inline(never)]
fn take(vm: &VirtualMachine, id: u64) -> Option<RefPtr<TimeoutObject>> {
    let (_, entry) = (timer_all_of(vm).for_heirs.borrow_mut()).fetch_swap_remove(&id)?;
    entry.is_waiting().then_some(entry.timeout)
}

/// If it is one of them, it becomes an ordinary timer of its heir, which is the current Thread.
#[inline(never)]
pub(super) fn take_back(id: u64) {
    let vm = VirtualMachine::get();
    if let Some(timeout) = take(vm, id) {
        timer_all_of(vm).insert(timeout.node());
    }
}

fn run(vm: &VirtualMachine, id: u64) {
    let Some(timeout) = take(vm, id) else { return };
    // What the callback starts would be closed at once.
    if runner::is_ending(vm) {
        return leave(vm, vec![timeout]);
    }
    // SAFETY: it is live and unlinked, like one that has been popped.
    unsafe { TimeoutObject::fire(timeout.node().cast_mut(), vm, None) };
}

/// Those of every Thread of the VM.
#[inline(never)]
pub(crate) fn cancel_all(vm: &VirtualMachine) {
    for entry in timer_all_of(vm).for_heirs.take().values() {
        if entry.is_waiting() {
            entry.timeout.cancel();
        }
    }
}
