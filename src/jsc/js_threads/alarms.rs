//! The timers of `AbortSignal.timeout()` and `setTimeout()` whose Thread has ended. They keep nothing alive, and an heir runs them.
//!
//! A native thread of their own waits for them, because every event loop can be blocked.

use core::cmp::Ordering;
use core::sync::atomic::AtomicPtr;
use std::collections::BinaryHeap;
use std::sync::{Arc, Weak};
use std::time::Duration;

use bun_core::{Output, Timespec, TimespecMockMode};
use bun_threading::{Condition, Guarded};

use super::Owner;
use crate::virtual_machine::VirtualMachine;
use crate::webcore::AbortCatchUpTask;
use crate::{AbortSignalTimeout, JSGlobalObject, JsResult};

/// The timer has the only strong reference, and only its VM upgrades this.
pub(crate) type WeakTimeout = Weak<AtomicPtr<AbortSignalTimeout>>;

pub type RunTimeout = fn(&VirtualMachine, id: u64);

pub enum Timer {
    OfSignal(WeakTimeout),
    /// Its ID also orders equal deadlines. To drop the function cancels it.
    OfScript(u64, Weak<RunTimeout>),
}

impl Timer {
    fn is_set(&self) -> bool {
        match self {
            Self::OfSignal(timeout) => timeout.strong_count() > 0,
            Self::OfScript(_, timeout) => timeout.strong_count() > 0,
        }
    }

    fn id(&self) -> Option<u64> {
        match self {
            Self::OfSignal(_) => None,
            Self::OfScript(id, _) => Some(*id),
        }
    }
}

pub struct Ringing {
    timer: Timer,
    _unfinished: Arc<()>,
}

impl Ringing {
    #[inline(never)]
    pub(crate) fn run(self, global: &JSGlobalObject) -> JsResult<()> {
        let vm = VirtualMachine::get();
        match &self.timer {
            Timer::OfSignal(timeout) => AbortSignalTimeout::run_on_heir(timeout, global)?,
            Timer::OfScript(id, timeout) => {
                if let Some(run) = timeout.upgrade() {
                    crate::call_check_slow(global, || run(vm, *id))?;
                }
            }
        }
        // Until then it counts as unfinished.
        let _ = vm.event_loop().drain_microtasks();
        Ok(())
    }
}

struct Alarm {
    deadline: u64,
    group: usize,
    owner: Owner,
    timer: Timer,
}

/// The earliest is the greatest.
impl Ord for Alarm {
    fn cmp(&self, other: &Self) -> Ordering {
        (other.deadline, other.timer.id()).cmp(&(self.deadline, self.timer.id()))
    }
}

impl PartialOrd for Alarm {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl PartialEq for Alarm {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other).is_eq()
    }
}

impl Eq for Alarm {}

/// None until the native thread has been started.
static ALARMS: Guarded<Option<BinaryHeap<Alarm>>> = Guarded::new(None);
static HAS_EARLIER_ALARM: Condition = Condition::new();

fn group_of(vm: &VirtualMachine) -> usize {
    vm.js_thread_group().map_or(0, |it| Arc::as_ptr(it).addr())
}

#[inline(never)]
fn remove_dead(alarms: &mut BinaryHeap<Alarm>, ended_group: Option<usize>) {
    alarms.retain(|it| it.timer.is_set() && Some(it.group) != ended_group);
}

/// For the current Thread. None rings before all are set. False if no native thread can be started.
#[inline(never)]
pub fn try_set(vm: &VirtualMachine, next: &mut dyn FnMut() -> Option<(Timespec, Timer)>) -> bool {
    let Some(owner) = Owner::of_current_thread(vm) else {
        return false;
    };
    let mut alarms = ALARMS.lock();
    // It holds no state of a VM, and posts through handles.
    if alarms.is_none()
        && std::thread::Builder::new()
            .name("Alarms".into())
            .stack_size(512 * 1024)
            .spawn(ring)
            .is_err()
    {
        return false;
    }
    let alarms = alarms.get_or_insert_default();
    while let Some((deadline, timer)) = next() {
        let alarm = Alarm {
            deadline: deadline.ns(),
            group: group_of(vm),
            owner: owner.clone(),
            timer,
        };
        add(alarms, alarm);
    }
    true
}

#[inline(never)]
fn add(alarms: &mut BinaryHeap<Alarm>, alarm: Alarm) {
    if alarms.len() == alarms.capacity() {
        remove_dead(alarms, None);
        alarms.reserve(alarms.len());
    }
    if (alarms.peek()).is_none_or(|first| alarm.deadline < first.deadline) {
        HAS_EARLIER_ALARM.signal();
    }
    alarms.push(alarm);
}

/// Those of a root's Threads, while it emits `beforeExit`. It would take an heir for work that a listener has started.
pub(crate) struct Held(Vec<Alarm>);

impl Held {
    #[inline]
    pub(crate) fn take(root: &VirtualMachine) -> Option<Self> {
        root.js_thread_group().map(|_| Self(take_all(root)))
    }
}

#[inline(never)]
fn take_all(root: &VirtualMachine) -> Vec<Alarm> {
    let mut held = Vec::new();
    if let Some(alarms) = &mut *ALARMS.lock() {
        for alarm in core::mem::take(alarms) {
            if alarm.group == group_of(root) {
                held.push(alarm);
            } else {
                add(alarms, alarm);
            }
        }
    }
    held
}

impl Drop for Held {
    fn drop(&mut self) {
        if let Some(alarms) = &mut *ALARMS.lock() {
            while let Some(alarm) = self.0.pop() {
                add(alarms, alarm);
            }
        }
    }
}

/// Those of the Threads of `root`. None of them posts a task afterwards.
#[inline(never)]
pub(super) fn cancel_all(root: &VirtualMachine) {
    if let Some(alarms) = &mut *ALARMS.lock() {
        remove_dead(alarms, Some(group_of(root)));
    }
}

fn now() -> u64 {
    Timespec::now(TimespecMockMode::ForceRealTime).ns()
}

/// A running heir keeps the process alive, so with timeouts that set the next one it only ends in such a gap.
fn leave_gap(unfinished: &Arc<()>) {
    // An heir or its VM can be blocked.
    const PATIENCE: u64 = 250 * 1_000_000;
    let (mut count, mut deadline) = (usize::MAX, u64::MAX);
    while count > 1 && now() < deadline {
        if core::mem::replace(&mut count, Arc::strong_count(unfinished)) != count {
            deadline = now() + PATIENCE;
        }
        std::thread::sleep(Duration::from_millis(1));
    }
}

fn ring() {
    const LONGEST_WAIT: u64 = 3600 * 1_000_000_000;
    const BETWEEN_GAPS: u64 = 100 * 1_000_000;
    let (mut unfinished, mut next_gap) = (Arc::new(()), 0);
    Output::Source::configure_thread_no_js();
    let mut guard = ALARMS.lock();
    loop {
        let alarms = guard.get_or_insert_default();
        let wait = alarms
            .peek()
            .map_or(u64::MAX, |it| it.deadline.saturating_sub(now()));
        if wait > 0 {
            let _ = HAS_EARLIER_ALARM.timed_wait_guarded(&mut guard, wait.min(LONGEST_WAIT));
        } else if let Some(alarm) = alarms.pop()
            && alarm.timer.is_set()
        {
            let task = Box::new(AbortCatchUpTask::Alarm(Ringing {
                timer: alarm.timer,
                _unfinished: Arc::clone(&unfinished),
            }));
            alarm.owner.post::<AbortCatchUpTask>(task);
            if now() >= next_gap {
                drop(guard);
                leave_gap(&core::mem::take(&mut unfinished));
                next_gap = now() + BETWEEN_GAPS;
                guard = ALARMS.lock();
            }
        }
    }
}
