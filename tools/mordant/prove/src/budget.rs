//! Limits on the work for one item, so that a run always ends and names what was too large.
use std::cell::Cell;
use std::panic::{AssertUnwindSafe, catch_unwind, resume_unwind};
use std::sync::Mutex;
use std::thread::{self, ThreadId};
use std::time::Duration;

pub const TOO_LARGE: &str =
    "not supported by `prove`: this takes too many steps to check. Split it, or simplify its types";
const STEPS: u64 = 1_000_000_000;

thread_local! {
    static LEFT: Cell<u64> = const { Cell::new(u64::MAX) };
    static END_OF_STACK: Cell<usize> = const { Cell::new(0) };
}

/// What each thread works on, innermost last, and for how many seconds.
static WORK: Mutex<Vec<(ThreadId, String, u32)>> = Mutex::new(Vec::new());

struct Exhausted;

/// A step is about one visit of a term. Counting them gives the same result on each machine.
pub fn spend(steps: u64) {
    let has_stack = (&raw const steps).addr() > END_OF_STACK.get();
    let Some(left) = LEFT.get().checked_sub(steps).filter(|_| has_stack) else {
        resume_unwind(Box::new(Exhausted));
    };
    LEFT.set(left);
}

/// Makes `spend` fail once this thread uses that much more stack.
pub fn limit_stack(bytes: usize) {
    END_OF_STACK.set((&raw const bytes).addr() - bytes);
}

/// `None` if the work takes too many steps.
pub fn limited<T>(on: &str, work: impl FnOnce() -> T) -> Option<T> {
    let (me, outer) = (thread::current().id(), LEFT.replace(STEPS));
    WORK.lock().unwrap().push((me, on.to_string(), 0));
    let done = catch_unwind(AssertUnwindSafe(work));
    LEFT.set(outer);
    let mut all = WORK.lock().unwrap();
    let own = all.iter().rposition(|it| it.0 == me);
    all.remove(own.unwrap());
    drop(all);
    match done {
        Ok(it) => Some(it),
        Err(why) if why.is::<Exhausted>() => None,
        Err(why) => resume_unwind(why),
    }
}

/// For work that isn't counted. Returns when some has taken too long, or when there is no memory
/// left, with its name.
pub fn watch(seconds: u32, has_memory: impl Fn() -> bool) -> String {
    loop {
        // A process that is stopped doesn't count.
        thread::sleep(Duration::from_secs(1));
        let (mut all, has_memory) = (WORK.lock().unwrap(), has_memory());
        all.iter_mut().for_each(|it| it.2 += 1);
        let late = all.iter().filter(|it| it.2 > seconds || !has_memory);
        let mut late: Vec<&str> = late.map(|it| &it.1[..]).collect();
        late.dedup();
        if !late.is_empty() || !has_memory {
            return late.join("`, `");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inner_work_has_its_own_steps() {
        let inner = || limited("inner", || (0..5).for_each(|_| spend(STEPS / 4)));
        assert_eq!(
            limited("outer", || (inner(), spend(STEPS))),
            Some((None, ()))
        );
    }

    #[test]
    fn work_is_named_if_it_takes_too_long_or_memory_runs_out() {
        let late = limited("late", || watch(1, || true)).unwrap();
        let large = limited("large", || watch(u32::MAX, || false)).unwrap();
        assert!(late.contains("late") && large.contains("large"));
    }
}
