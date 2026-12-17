//! The timers of `AbortSignal.timeout()` whose Thread has ended. They keep nothing alive, and an heir runs them.
//!
//! A native thread of their own waits for them, because every event loop can be blocked.

use core::cmp::Ordering;
use core::sync::atomic::AtomicPtr;
use std::collections::BinaryHeap;
use std::sync::{Arc, Weak};

use bun_core::{Output, Timespec, TimespecMockMode};
use bun_threading::{Condition, Guarded};

use super::Owner;
use crate::AbortSignalTimeout;
use crate::virtual_machine::VirtualMachine;
use crate::webcore::AbortCatchUpTask;

/// The timer has the only strong reference, and only its VM upgrades this.
pub(crate) type WeakTimeout = Weak<AtomicPtr<AbortSignalTimeout>>;

struct Alarm {
    deadline: u64,
    group: usize,
    owner: Owner,
    timeout: WeakTimeout,
    wakers: Arc<()>,
}

/// The earliest is the greatest.
impl Ord for Alarm {
    fn cmp(&self, other: &Self) -> Ordering {
        other.deadline.cmp(&self.deadline)
    }
}

impl PartialOrd for Alarm {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl PartialEq for Alarm {
    fn eq(&self, other: &Self) -> bool {
        self.deadline == other.deadline
    }
}

impl Eq for Alarm {}

/// None until the native thread has been started.
static ALARMS: Guarded<Option<BinaryHeap<Alarm>>> = Guarded::new(None);
static HAS_EARLIER_ALARM: Condition = Condition::new();

fn group_of(vm: &VirtualMachine) -> usize {
    vm.js_thread_group().map_or(0, |it| Arc::as_ptr(it).addr())
}

/// Not those of another group, whose root may be waiting for its last one.
#[inline(never)]
fn remove_dead(alarms: &mut BinaryHeap<Alarm>, group: usize, has_ended: bool) {
    alarms.retain(|it| it.group != group || (it.timeout.strong_count() > 0 && !has_ended));
}

/// For the current Thread. False if no native thread can be started.
#[inline(never)]
pub(crate) fn try_set(vm: &VirtualMachine, deadline: Timespec, timeout: WeakTimeout) -> bool {
    let Some(owner) = Owner::of_current_thread(vm) else {
        return false;
    };
    let mut alarms = ALARMS.lock();
    // It holds no state of a VM, and posts through handles.
    if alarms.is_none()
        && std::thread::Builder::new()
            .name("AbortTimeouts".into())
            .stack_size(512 * 1024)
            .spawn(ring)
            .is_err()
    {
        return false;
    }
    let alarms = alarms.get_or_insert_default();
    if alarms.len() == alarms.capacity() {
        remove_dead(alarms, group_of(vm), false);
        alarms.reserve(alarms.len());
    }
    let (deadline, group) = (deadline.ns(), group_of(vm));
    if alarms.peek().is_none_or(|first| deadline < first.deadline) {
        HAS_EARLIER_ALARM.signal();
    }
    alarms.push(Alarm {
        deadline,
        group,
        owner,
        timeout,
        wakers: super::runner::count_waker_of_heir(vm),
    });
    true
}

/// Those of the Threads of `root`. None of them posts a task afterwards.
#[inline(never)]
pub(super) fn cancel_all(root: &VirtualMachine) {
    if let Some(alarms) = &mut *ALARMS.lock() {
        remove_dead(alarms, group_of(root), true);
    }
}

fn ring() {
    const LONGEST_WAIT: u64 = 3600 * 1_000_000_000;
    Output::Source::configure_thread_no_js();
    let mut guard = ALARMS.lock();
    loop {
        let alarms = guard.get_or_insert_default();
        let now = Timespec::now(TimespecMockMode::ForceRealTime).ns();
        let wait = alarms
            .peek()
            .map_or(u64::MAX, |it| it.deadline.saturating_sub(now));
        if wait > 0 {
            let _ = HAS_EARLIER_ALARM.timed_wait_guarded(&mut guard, wait.min(LONGEST_WAIT));
        } else if let Some(alarm) = alarms.pop()
            // The last one's heir makes the root look again at whether anything is left.
            && (alarm.timeout.strong_count() > 0 || Arc::strong_count(&alarm.wakers) <= 2)
        {
            let task = Box::new(AbortCatchUpTask::Timeout(alarm.timeout));
            alarm.owner.post::<AbortCatchUpTask>(task);
        }
    }
}
