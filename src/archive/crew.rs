//! Threads of the pool that help the calling one, which may be one of them, as far as they have time.

use core::time::Duration;
use std::sync::Arc;
use std::time::Instant;

use bun_threading::work_pool::{self, Kind};
use bun_threading::{Condition, Guarded, WorkPool};

pub(crate) trait Work: Send + Sync + 'static {
    /// Returns when there is nothing to begin, without waiting for it, or when the shift is over.
    fn run(&self, shift: &Shift<'_>);
}

struct State {
    /// Gone when it is too late to join.
    work: Option<Arc<dyn Work>>,
    /// Those who help, or have been asked to.
    invited: usize,
    helping: usize,
    has_more_to_begin: bool,
}

struct Crew {
    state: Guarded<State>,
    changed: Condition,
}

pub(crate) struct Shift<'a> {
    crew: &'a Arc<Crew>,
    /// `None` on the calling thread.
    started: Option<Instant>,
}

impl Shift<'_> {
    /// The pool has other things to do, which wait for as long as all of its threads are here.
    pub(crate) fn is_over(&self) -> bool {
        const LEN: Duration = Duration::from_millis(20);
        self.started.is_some_and(|started| started.elapsed() >= LEN)
    }

    /// There is something to begin for `count` more threads.
    #[inline(never)]
    pub(crate) fn invite(&self, count: usize) {
        let room = usize::from(bun_core::get_thread_count()).saturating_sub(1);
        let mut state = self.crew.state.lock();
        let count = count.min(room.saturating_sub(state.invited));
        state.invited += count;
        state.has_more_to_begin = true;
        drop(state);
        self.crew.changed.notify_one();
        for _ in 0..count {
            WorkPool::go(
                Arc::clone(self.crew),
                |_| work_pool::Work::Slow(Kind::Archive),
                help,
            );
        }
    }
}

#[expect(clippy::needless_pass_by_value, reason = "as the pool calls it")]
#[optimize(size)]
fn help(crew: Arc<Crew>) {
    let mut state = crew.state.lock();
    let Some(work) = state.work.clone() else {
        return;
    };
    state.helping += 1;
    drop(state);

    let shift = Shift {
        crew: &crew,
        started: Some(Instant::now()),
    };
    work.run(&shift);
    drop(work);

    let may_have_left_some = shift.is_over();
    let mut state = crew.state.lock();
    state.helping -= 1;
    state.invited -= 1;
    state.has_more_to_begin |= may_have_left_some;
    drop(state);
    match may_have_left_some {
        true => shift.invite(1),
        false => crew.changed.notify_one(),
    }
}

pub(crate) fn work_together<W: Work>(work: W, helpers: usize) -> W {
    let work = Arc::new(work);
    lead(&(Arc::clone(&work) as _), helpers);
    Arc::into_inner(work).expect("each helper lets go of it before it leaves")
}

/// Does not wait for helpers that have not begun: all threads of the pool could be waiting here.
#[optimize(size)]
fn lead(work: &Arc<dyn Work>, helpers: usize) {
    let crew = Arc::new(Crew {
        state: Guarded::init(State {
            work: Some(Arc::clone(work)),
            invited: 0,
            helping: 0,
            has_more_to_begin: false,
        }),
        changed: Condition::default(),
    });
    let shift = Shift {
        crew: &crew,
        started: None,
    };
    shift.invite(helpers);

    let mut state = crew.state.lock();
    while state.has_more_to_begin || state.helping != 0 {
        if core::mem::take(&mut state.has_more_to_begin) {
            drop(state);
            work.run(&shift);
            state = crew.state.lock();
        } else {
            crew.changed.wait_guarded(&mut state);
        }
    }
    state.work = None;
}
