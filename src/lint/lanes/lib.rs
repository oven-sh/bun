//! Which VMs of `bun lint` build TypeScript programs for Svelte components, which jobs each VM takes, and which VMs may be
//! freed when memory runs short.
#![forbid(unsafe_code)]

/// What a lane is assumed to take: each keeps the programs that ESLint's parser builds in it, which in a large project take
/// gigabytes.
pub const TYPED_LANE: usize = 12_000_000_000;

/// How many lanes there are for `typed` files: as many as fit, `lane` bytes each, into the `budget` beside the `untyped` bytes
/// that the other VMs are assumed to take, no more than `threads`, and no more than one for 16 files. The first VM is one of
/// them, even when not even one fits.
pub fn lanes_for(
    budget: usize,
    untyped: usize,
    lane: usize,
    typed: usize,
    threads: usize,
) -> usize {
    let fit = budget.saturating_sub(untyped) / lane.max(1);
    let most = threads.min(typed.div_ceil(16)).max(1);
    fit.clamp(1, most)
}

/// A thread with a VM, as far as keeping it goes.
#[derive(Copy, Clone, Default)]
pub struct Seat {
    pub is_freed: bool,
    pub is_gone: bool,
    pub is_lane: bool,
}

/// Which VMs can run a job.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum RunsOn {
    AnyVm,
    /// It can build a TypeScript program.
    Lane,
}

/// A job that a thread has posted and waits for.
#[derive(Copy, Clone)]
pub struct Job {
    pub is_heavy: bool,
    pub runs_on: RunsOn,
}

/// Which of the posted `jobs` the VM `at` takes, if any. Heavy ones go to the first VM. Of the others, it takes those for a
/// lane at once, since it may be the only lane, and the rest only if no other VM is free.
pub fn select(
    jobs: &(impl Iterator<Item = Job> + Clone),
    at: usize,
    seat: Seat,
    others_are_free: bool,
) -> Option<usize> {
    let find = |is_taken: &dyn Fn(Job) -> bool| jobs.clone().position(is_taken);
    match at {
        _ if seat.is_freed => None,
        0 => find(&|it| it.is_heavy)
            .or_else(|| find(&|it| it.runs_on == RunsOn::Lane))
            .or_else(|| find(&|_| !others_are_free)),
        _ => find(&|it| !it.is_heavy && (seat.is_lane || it.runs_on == RunsOn::AnyVm)),
    }
}

/// What is left of the work that the VMs share.
#[derive(Copy, Clone)]
pub struct Left {
    /// The first VM, or one of its helpers, still has a heavy file.
    pub has_heavy: bool,
    pub is_done_with_heavy: bool,
    pub is_done_with_typed: bool,
}

/// How many VMs are kept for heavy or typed files: the first while it has heavy files, and each lane while typed files are
/// left. The first can be both, and counts once. None without shared work.
pub fn reserved(seats: impl Iterator<Item = Seat>, left: Option<Left>) -> usize {
    let Some(left) = left else {
        return 0;
    };
    let is_kept = |(at, seat): &(usize, Seat)| {
        let is_heavy = *at == 0 && left.has_heavy;
        let is_typed = seat.is_lane && !left.is_done_with_typed;
        !seat.is_freed && (is_heavy || is_typed)
    };
    seats.enumerate().filter(is_kept).count()
}

/// True if the first VM is busy with heavy or typed files.
pub fn keeps_the_first(left: Option<Left>) -> bool {
    left.is_some_and(|it| !(it.is_done_with_heavy && it.is_done_with_typed))
}

/// True if the VM `at`, which is done with a file, is freed because memory has grown `too_much`. Never the first, never the
/// last one besides those kept for heavy files, and one at a time. While typed files are left, only the first is kept for
/// them: the other lanes may go, and the first lints what they leave.
pub fn may_free(
    seats: impl Iterator<Item = Seat> + Clone,
    left: Option<Left>,
    at: usize,
    too_much: bool,
) -> bool {
    let kept = match left.is_none_or(|it| it.is_done_with_typed) {
        true => reserved(seats.clone(), left),
        false => usize::from(keeps_the_first(left)),
    };
    let live = seats.clone().filter(|it| !it.is_freed).count();
    let mut seats = seats;
    at != 0
        && too_much
        && live.saturating_sub(kept) > 1
        && !seats.any(|it| it.is_freed && !it.is_gone)
}

#[cfg(test)]
mod tests;
