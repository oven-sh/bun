//! The thread that purges free slices when they are due, and sweeps the threads that are parked.

use core::sync::atomic::Ordering::{Acquire, SeqCst};
use core::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicU64, AtomicUsize};

use crate::cell::Plain;
use crate::options::Opt;
use crate::sweep::{self, interval};
use crate::thread::{THREADS, Thread};
use crate::{arena, os};

const NOT_STARTED: u8 = 0;
const STARTED: u8 = 1;
const UNAVAILABLE: u8 = 2;
static STATE: AtomicU8 = AtomicU8::new(NOT_STARTED);

/// The values of `Thread::park`.
const RUNNING: u32 = 0;
const PARKED: u32 = 1;
const PARKED_AND_SWEPT: u32 = 2;
const BEING_SWEPT: u32 = 3;
const WAITING_FOR_SWEEP: u32 = 4;

static WAKE: AtomicU32 = AtomicU32::new(0);
/// 0 if no purge is scheduled.
static PURGE_AT: AtomicU64 = AtomicU64::new(0);
static A_THREAD_PARKED: AtomicBool = AtomicBool::new(false);
/// Threads park so often that the scavenger looks by itself instead of being woken.
static IS_POLLING: AtomicBool = AtomicBool::new(false);
/// How many more times to call `sweep::orphans_of_main_heap`.
static ORPHAN_PASSES: AtomicU8 = AtomicU8::new(0);

/// Returns whether the scavenger's thread runs.
#[inline]
pub(crate) fn start() -> bool {
    #[cold]
    fn spawn() {
        let is_first = STATE.compare_exchange(NOT_STARTED, STARTED, SeqCst, SeqCst);
        let is_wanted = Opt::Scavenger.is_on() && Opt::PurgeDelay.get() > 0;
        if is_first.is_ok() && !(is_wanted && os::spawn_scavenger()) {
            STATE.set(UNAVAILABLE);
        }
    }
    if STATE.get() == NOT_STARTED {
        spawn();
    }
    STATE.get() == STARTED
}

#[cfg(unix)]
pub(crate) fn did_fork() {
    STATE.set(NOT_STARTED);
    IS_POLLING.set(false);
}

fn wake() {
    if STATE.get() == STARTED && WAKE.swap(1, SeqCst) == 0 {
        os::wake(&WAKE);
    }
}

#[inline]
pub(crate) fn schedule_purge() {
    #[cold]
    fn schedule() {
        let delay = (Opt::PurgeDelay.amount()).saturating_mul(Opt::ArenaPurgeMult.amount());
        // One pass ages a free slice, and the next purges it.
        let at = os::now().saturating_add((delay / 2).max(1) as u64);
        if PURGE_AT.compare_exchange(0, at, SeqCst, SeqCst).is_ok() {
            wake();
        }
    }
    if PURGE_AT.load(SeqCst) == 0 && Opt::PurgeDelay.get() >= 0 {
        schedule();
    }
}

pub(crate) fn purge_if_nobody_else_will() {
    if STATE.get() != STARTED {
        purge_if_due();
    }
}

/// For a process that went idle. The delay is for memory that is about to be used again.
fn purge_at_once() {
    if PURGE_AT.swap(0, SeqCst) != 0 {
        arena::purge(true);
    }
}

fn purge_if_due() {
    let at = PURGE_AT.load(SeqCst);
    if at != 0 && at <= os::now() && PURGE_AT.compare_exchange(at, 0, SeqCst, SeqCst).is_ok() {
        arena::purge(false);
    }
}

/// Without the scavenger's thread, the threads that free look at the clock now and then.
#[inline]
pub(crate) fn did_release(slices: usize) {
    static SINCE_LAST_LOOK: AtomicUsize = AtomicUsize::new(0);
    if STATE.get() != STARTED {
        let slices = SINCE_LAST_LOOK.get() + slices;
        SINCE_LAST_LOOK.set(if slices < 16 { slices } else { 0 });
        if slices >= 16 {
            purge_if_due();
        }
    }
}

/// After `true`, the thread must not allocate or free until `unpark`.
#[inline]
pub(crate) fn park(thread: &Thread) -> bool {
    if !thread.is_started() || !start() {
        return false;
    }
    // Not a store: a thread that is already parked may be in the middle of a sweep.
    change(thread, RUNNING, PARKED);
    if !A_THREAD_PARKED.load(SeqCst) {
        A_THREAD_PARKED.store(true, SeqCst);
    }
    if !IS_POLLING.load(SeqCst) {
        wake();
    }
    true
}

#[inline]
pub(crate) fn unpark(thread: &Thread) {
    let leave = |state| match state {
        PARKED | PARKED_AND_SWEPT => Some(RUNNING),
        BEING_SWEPT => Some(WAITING_FOR_SWEEP),
        _ => None,
    };
    if thread.park.try_update(Acquire, Acquire, leave) == Ok(BEING_SWEPT) {
        while thread.park.load(Acquire) != RUNNING {
            // Not a yield, which costs a whole time slice on a loaded machine.
            os::wait(&thread.park, WAITING_FOR_SWEEP, None);
        }
    }
}

#[inline]
fn change(thread: &Thread, from: u32, to: u32) -> bool {
    thread.park.load(SeqCst) == from
        && (thread.park.compare_exchange(from, to, SeqCst, SeqCst)).is_ok()
}

/// If so, no other sweep begins before the thread wakes, except through `sweep_again`.
#[inline]
pub(crate) fn has_had_its_sweep(thread: &Thread) -> bool {
    matches!(thread.park.load(SeqCst), BEING_SWEPT | PARKED_AND_SWEPT)
}

/// For a thread with pages in its inbox, in case it sleeps.
#[inline]
pub(crate) fn sweep_again(thread: &Thread) {
    if change(thread, PARKED_AND_SWEPT, PARKED) {
        wake();
    }
}

/// For a thread that will not be swept again soon. All others may be asleep too.
pub(crate) fn did_leave_orphans() {
    if ORPHAN_PASSES.swap(2, SeqCst) == 0 {
        wake();
    }
}

pub(crate) fn sweep_this_thread() {
    let thread = os::tls::get();
    if thread.is_started() {
        let is_busy = os::now() < thread.next_epoch_at.get() + interval();
        if !sweep::run(thread, false, &|| false) {
            did_leave_orphans();
        }
        match STATE.get() {
            STARTED => {}
            _ if is_busy => purge_if_due(),
            _ => purge_at_once(),
        }
    }
}

fn end_sweep(thread: &Thread, is_done: bool) {
    if !change(thread, BEING_SWEPT, PARKED_AND_SWEPT) {
        thread.park.store(RUNNING, SeqCst);
        os::wake(&thread.park);
    } else if !is_done || !thread.inbox.is_empty() {
        change(thread, PARKED_AND_SWEPT, PARKED);
    }
}

/// Returns when the next of them is due.
fn sweep_parked_threads(now: u64, is_busy: bool) -> u64 {
    let mut due = u64::MAX;
    for thread in THREADS.all() {
        if thread.next_epoch_at.get() <= now && change(thread, PARKED, BEING_SWEPT) {
            let is_done = sweep::run(thread, is_busy, &|| thread.park.get() != BEING_SWEPT);
            end_sweep(thread, is_done);
        }
        if thread.park.load(SeqCst) == PARKED {
            due = due.min(thread.next_epoch_at.get());
        }
    }
    due
}

pub(crate) fn run() -> ! {
    let mut last_park: Option<u64> = None;
    let mut poll_at = 0;
    let mut orphans_at: Option<u64> = None;
    loop {
        WAKE.swap(0, SeqCst);
        let now = os::now();
        let mut went_idle = false;
        if A_THREAD_PARKED.swap(false, SeqCst) {
            went_idle = last_park.is_none_or(|last| now - last > 2 * interval());
            poll_at = if went_idle { 0 } else { now + interval() };
            last_park = Some(now);
        }
        let is_busy = now < poll_at;
        IS_POLLING.store(is_busy, SeqCst);
        let mut due = sweep_parked_threads(now, is_busy);
        if orphans_at.take_if(|at| *at <= now).is_some() {
            ORPHAN_PASSES.fetch_sub(1, SeqCst);
            sweep::orphans_of_main_heap();
        }
        if ORPHAN_PASSES.load(SeqCst) != 0 {
            due = due.min(*orphans_at.get_or_insert_with(|| now + interval()));
        }
        if went_idle {
            purge_at_once();
        }
        purge_if_due();
        if is_busy {
            due = due.min(poll_at);
        }
        if let at @ 1.. = PURGE_AT.load(SeqCst) {
            due = due.min(at);
        }
        let timeout = (due != u64::MAX).then(|| due.saturating_sub(os::now()).clamp(1, 30_000));
        os::wait(&WAKE, 0, timeout.map(|it| it as u32));
    }
}

#[cfg(all(test, not(miri)))]
mod tests {
    use super::*;
    use crate::meta::Record;

    #[test]
    fn parking_again_does_not_hide_a_sweep() {
        static THREAD: Thread = Thread::ZERO;
        THREAD.number.set(u32::MAX);
        THREAD.park.set(BEING_SWEPT);
        assert!(park(&THREAD));
        assert_eq!(THREAD.park.get(), BEING_SWEPT);
    }

    #[test]
    fn two_passes_fit_in_the_purge_delay() {
        crate::thread::init_process();
        PURGE_AT.set(0);
        schedule_purge();
        let until_pass = PURGE_AT.load(SeqCst).saturating_sub(os::now());
        assert!(2 * until_pass <= Opt::PurgeDelay.amount() as u64);
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn a_thread_sleeps_until_its_sweep_ends() {
        extern crate std;
        static THREAD: Thread = Thread::ZERO;
        let sleeps = |_| {
            THREAD.park.set(BEING_SWEPT);
            std::thread::scope(|scope| {
                scope.spawn(|| {
                    while THREAD.park.get() != WAITING_FOR_SWEEP {
                        std::thread::yield_now();
                    }
                    os::wait(&THREAD.number, 0, Some(1));
                    end_sweep(&THREAD, true);
                });
                let before = os::times_slept();
                unpark(&THREAD);
                os::times_slept() > before
            })
        };
        // The sweep can end before the thread has gone to sleep.
        assert!((0..1000).any(sleeps));
    }
}
