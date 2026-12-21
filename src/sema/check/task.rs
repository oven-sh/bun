//! Tasks.
//!
//! A task checks some files on one thread, with one `Checker`. It reads the shared tables and its own stores, and
//! writes only to its own stores. `super::commit` describes how its results reach the shared tables while other tasks
//! run.
//!
//! A `Task` owns its stores: the records it creates and doesn't publish (`crate::types::OwnStore`, ids with `LOCAL`),
//! the task-local parts of the `Buffered` tables (the buffer), the entries of the `FileLocal` tables, and its
//! diagnostics. There is no thread-local state.

use super::commit::View;
use super::sink::Reported;
use super::{Program, Query, QueryFrame};
use crate::local::{Buffer, FileLocalTables, SlotNumber};
use crate::program::{FileId, Sym};
use crate::session::Arena;
use crate::table::Publish;
use crate::types::{OwnStore, TypeStore};
use crate::util::SharedSort;
use std::cell::{Cell, RefCell, UnsafeCell};
use std::ops::Range;

/// The value of `Task::work_trap` that `Checker::work` never reaches.
pub(super) const WORK_TRAP_DISARMED: u64 = u64::MAX;

/// Permission to store a finished result. `Checker::leave` and the scopes in check/mod.rs create one that knows when the
/// computation began.
///
/// Records `Task::held_back` at the start of the computation. See `Task::has_held_back_since`.
#[derive(Copy, Clone)]
pub struct Stored(u64);

impl Stored {
    /// For a result whose computation has no known start. `Task::held_back` never reaches `u64::MAX`, so the result
    /// always counts as deferred.
    #[inline]
    pub(super) fn new() -> Stored {
        Stored(u64::MAX)
    }

    /// `held_back`: `Task::held_back` when the computation began.
    #[inline]
    pub(super) fn since(held_back: u64) -> Stored {
        Stored(held_back)
    }

    /// The same permission, but the result waits for the next commit, so a later store under the same key can still
    /// replace it.
    #[inline]
    pub(super) fn held_back(self) -> Stored {
        Stored::new()
    }
}

/// The result depends on a frame that is still in progress.
#[derive(Copy, Clone)]
pub struct Open;

/// To which of the checker's queries in progress something has been done that is done to all of them from a position up:
/// they are in `Task::cycle_members`, or they have a mark.
///
/// A walk through n functions that call one another comes back around at most of its steps, and nearly every member of
/// one cycle is a member of the cycle before. Going through all of them each time costs n^2, in time and in memory.
#[derive(Default)]
pub(super) struct RangesInProgress {
    /// Ranges of positions on `Checker::stack`, in ascending order, with a gap between any two.
    ranges: Vec<Range<usize>>,
    /// `QueryFrame::serial` of the innermost query when `ranges` last changed. A query pushed since has a higher one.
    innermost: u64,
}

impl RangesInProgress {
    /// `add`, for the frames from `from` up.
    pub(super) fn add_from(
        &mut self,
        frames: &[QueryFrame],
        from: usize,
        add: impl FnMut(Range<usize>),
    ) {
        let innermost = frames.last().map_or(0, |frame| frame.serial);
        let last = self.ranges.last();
        if innermost == self.innermost
            && last.is_some_and(|last| last.contains(&from) && last.end == frames.len())
        {
            return;
        }
        let kept = frames.partition_point(|frame| frame.serial <= self.innermost);
        self.add(from..frames.len(), kept, innermost, add);
    }

    /// Forgets the positions of the queries that have left the stack since `ranges` last changed. `kept`, `innermost`: see `add`.
    fn forget_popped(&mut self, kept: usize, innermost: u64) {
        while let Some(last) = self.ranges.last_mut() {
            if last.start < kept {
                last.end = last.end.min(kept);
                break;
            }
            self.ranges.pop();
        }
        self.innermost = innermost;
    }

    /// Adds `positions`, which end at the top of the stack. Calls `add` with each part of them that's new.
    ///
    /// `kept`: how many queries at the bottom of the stack have a serial number up to `self.innermost`. The rest were
    /// pushed since. `innermost`: the serial number of the query at the top.
    fn add(
        &mut self,
        positions: Range<usize>,
        kept: usize,
        innermost: u64,
        mut add: impl FnMut(Range<usize>),
    ) {
        self.forget_popped(kept, innermost);
        if positions.is_empty() {
            return;
        }
        // Positions from here up are in `ranges` or have been passed to `add`.
        let mut done_from = positions.end;
        while let Some(last) = self.ranges.pop_if(|last| last.end >= positions.start) {
            if last.end < done_from {
                add(last.end..done_from);
            }
            done_from = last.start;
        }
        if positions.start < done_from {
            add(positions.start..done_from);
            done_from = positions.start;
        }
        self.ranges.push(done_from..positions.end);
    }

    pub(super) fn clear(&mut self) {
        self.ranges.clear();
        self.innermost = 0;
    }

    #[cfg(test)]
    fn is_like_new(&self) -> bool {
        self.ranges.is_empty() && self.innermost == 0
    }
}

/// Which of the files before the one that a task visits are final, or checked by that task.
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum Precedence {
    Behind,
    /// The earlier files in the file's import cycle.
    FirstInComponent,
    /// Every earlier file in program order.
    FirstInOrder,
}

/// Whether a visit has kept the results of a cycle without being first when it began. See `commit::Contenders`.
#[derive(Copy, Clone, PartialEq, Eq)]
enum AssumedFirst {
    No,
    Unconfirmed,
    Confirmed,
}

/// One per `Checker`.
pub struct Task<'s> {
    /// The round, and an index that's unique within the round. `None` until `begin`.
    round_and_index: Option<(u32, u32)>,
    /// The file the task is visiting.
    pub file: Option<FileId>,
    /// Files the task has visited with no end-of-file commit yet, so their results aren't final.
    pub(super) uncommitted_files: Vec<FileId>,
    /// `Some(q)`: the diagnostic belongs to the entry that `q` stores. `None`: it belongs to the task.
    pub(super) diagnostics: Vec<(Option<Query>, Reported)>,
    /// True if a query of this task has re-entered itself.
    pub(super) closed_a_cycle: bool,
    /// See `OrderDependent`.
    pub(super) order_dependent_variances: Vec<OrderDependent<'s>>,
    /// See `hold_back`.
    held_back: Cell<u64>,
    /// `Some`: the task commits while it runs and sees other tasks' commits. See `super::commit`.
    view: Option<View<'s>>,
    /// See `discard`. Set under `&Checker`.
    was_discarded: Cell<bool>,
    /// `Checker::enter` takes its slow path when `Checker::work` reaches this value. It's 0 once the task is discarded, the next
    /// value of `work` while `Checker::trap_next_enter_if_needed` says so, and `WORK_TRAP_DISARMED` otherwise.
    pub(super) work_trap: Cell<u64>,
    /// The task is never discarded. It's the only task of the last round.
    is_trusted: bool,
    /// See `discard_until_recheck`.
    can_recheck_early: Cell<bool>,
    /// See `commit_after_file_only`.
    commits_after_file_only: Cell<bool>,
    /// See `discard_until_imports_are_checked`.
    waits_for_imports: Cell<bool>,
    /// See `close_cycle`.
    precedence: Cell<Precedence>,
    is_first_in_round: Cell<bool>,
    has_unshared_variances: Cell<bool>,
    /// See `assume_first_at_cycles`.
    assumes_first_at_cycles: Cell<bool>,
    assumed_first: Cell<AssumedFirst>,
    /// See `take_cycle_members`.
    cycle_members: RefCell<Vec<u64>>,
    members_in_progress: RefCell<RangesInProgress>,
    /// How many hashes were added to `cycle_members`.
    cycle_members_added: Cell<u64>,
    /// How often `close_cycle` was called.
    closed_cycles: Cell<u32>,
    /// `Buffer::log_lengths` at the first cycle the task has resolved since it was last idle.
    cycle_since_idle: Cell<Option<[usize; 2]>>,
    /// While `cycle_since_idle` is set: the lowest position on the checker's stack of a query in those cycles, or 0 if
    /// the task can't tell. Once the stack is lower than this, every query in the cycles has stored its result. See
    /// `leaves_the_cycles_below`.
    cycle_ends_below: Cell<usize>,
    /// See `take_logged_at_cycles`.
    logged_at_cycles: RefCell<Vec<[[usize; 2]; 2]>>,
    /// `Buffer::log_lengths` when the task was last idle.
    logged_when_idle: Cell<[usize; 2]>,
    most_logged_between_idle_moments: Cell<usize>,
    /// The tables the task writes to immediately, as a bit set by slot. See `may_write_immediately`. 0 means none, or
    /// none until the next commit (`stop_writing_immediately`).
    immediate_tables: Cell<u128>,
    /// A commit resets `immediate_tables` to this.
    immediate_tables_after_commit: u128,
    /// Length of the prefix of `diagnostics` that was logged before `stop_writing_immediately`. `usize::MAX` if it
    /// hasn't been called since the last commit.
    diagnostics_logged_before_stop: Cell<usize>,
    commits_only_between_files: Cell<bool>,
    /// The types, signatures, mappers and component lists the task has created.
    pub(crate) own: OwnStore<'s>,
    /// Interior-mutable because `Buffered` tables take `&Task`, sometimes under `&Checker`. See `Task::buffer`.
    buffer: UnsafeCell<Buffer<'s>>,
    /// The entries of the `FileLocal` tables.
    pub(crate) file_local: FileLocalTables,
}

impl<'s> Task<'s> {
    /// Returns a task that shares nothing. It reads the shared tables, and everything it writes is dropped with it.
    /// `arena` belongs to the calling thread, which runs the task. `types` holds the published records.
    pub(super) fn new_in(arena: &'s Arena, types: &TypeStore<'s>) -> Task<'s> {
        Task {
            round_and_index: None,
            file: None,
            uncommitted_files: Vec::new(),
            diagnostics: Vec::new(),
            closed_a_cycle: false,
            order_dependent_variances: Vec::new(),
            held_back: Cell::new(0),
            view: None,
            was_discarded: Cell::new(false),
            work_trap: Cell::new(WORK_TRAP_DISARMED),
            is_trusted: false,
            can_recheck_early: Cell::new(false),
            commits_after_file_only: Cell::new(false),
            waits_for_imports: Cell::new(false),
            precedence: Cell::new(Precedence::Behind),
            is_first_in_round: Cell::new(false),
            has_unshared_variances: Cell::new(false),
            assumes_first_at_cycles: Cell::new(false),
            assumed_first: Cell::new(AssumedFirst::No),
            cycle_members: RefCell::default(),
            members_in_progress: RefCell::default(),
            cycle_members_added: Cell::new(0),
            closed_cycles: Cell::new(0),
            cycle_since_idle: Cell::new(None),
            cycle_ends_below: Cell::new(0),
            logged_at_cycles: RefCell::default(),
            logged_when_idle: Cell::new([0; 2]),
            most_logged_between_idle_moments: Cell::new(0),
            immediate_tables: Cell::new(0),
            immediate_tables_after_commit: 0,
            diagnostics_logged_before_stop: Cell::new(usize::MAX),
            commits_only_between_files: Cell::new(false),
            own: OwnStore::new_in(arena, types),
            buffer: UnsafeCell::new(Buffer::new()),
            file_local: FileLocalTables::new(),
        }
    }

    /// Starts the task. `round` counts from 0, and `index` is unique within the round. Drops everything the task owned
    /// before, so no id with `LOCAL` and no reference from a table that outlives the task may be live.
    pub fn begin(&mut self, round: u32, index: u32) {
        debug_assert!(
            self.own.is_empty(),
            "a record was created before `begin`, so its id would dangle"
        );
        self.drop_everything();
        self.round_and_index = Some((round, index));
    }

    /// True once `begin` has been called.
    #[inline]
    pub fn is_planned(&self) -> bool {
        self.round_and_index.is_some()
    }

    /// Returns a number that's unique to this task.
    pub(super) fn number(&self) -> u64 {
        (self.round_and_index).map_or(u64::MAX, |(round, index)| {
            u64::from(round) << 32 | u64::from(index)
        })
    }

    /// Call after `begin`. `is_trusted`: see the field. `immediate_tables`: the tables the task writes to immediately,
    /// as a bit set by slot.
    pub(super) fn see_commits(&mut self, view: View<'s>, is_trusted: bool, immediate_tables: u128) {
        self.buffer.get_mut().begin_log();
        (self.view, self.is_trusted) = (Some(view), is_trusted);
        self.immediate_tables_after_commit = immediate_tables;
        self.resume_writing_immediately();
    }

    /// True if an entry of the table with `slot`, stored with `stored`, is published immediately instead of at the next
    /// commit. The caller has checked that neither its key nor its value is bound.
    ///
    /// A task that hits an entry doesn't evaluate it, so it must also be able to hit everything that was stored during
    /// that evaluation. Entries keyed by syntax wait for the commit. So an entry is published immediately only if
    /// nothing was deferred since its evaluation began. Then everything that evaluation stored was also published
    /// immediately, before the entry.
    #[inline]
    pub(crate) fn may_write_immediately(&self, slot: u32, stored: Stored) -> bool {
        self.immediate_tables.get() >> slot & 1 != 0
            && !self.has_held_back_since(stored)
            && !self.overlaps_a_cycle_commit()
    }

    /// True if the task writes to any table immediately.
    #[inline]
    pub(crate) fn writes_immediately(&self) -> bool {
        self.immediate_tables.get() != 0 && !self.overlaps_a_cycle_commit()
    }

    /// Stops immediate writes until the task's next commit. An immediate write can't be rolled back, and from here on
    /// the task's results may be discarded with it, or may depend on an entry that other tasks can't see yet and would
    /// compute differently. It's called when the task is discarded, when it notes something that can make its commit
    /// invalid, and when it stores the result of a member of a resolution cycle.
    pub(super) fn stop_writing_immediately(&self) {
        if self.immediate_tables.replace(0) != 0 {
            self.diagnostics_logged_before_stop
                .set(self.diagnostics.len());
        }
    }

    /// True if the task publishes nothing before its next commit.
    #[inline]
    pub(super) fn has_stopped_writing_immediately(&self) -> bool {
        self.immediate_tables.get() == 0
    }

    /// Call at the start and after a commit. By then the task's notes are known to be valid and its deferred entries
    /// are published.
    pub(super) fn resume_writing_immediately(&self) {
        self.commits_only_between_files.set(false);
        if !self.was_discarded() {
            self.immediate_tables
                .set(self.immediate_tables_after_commit);
            let logged = match self.immediate_tables_after_commit {
                0 => 0,
                _ => usize::MAX,
            };
            self.diagnostics_logged_before_stop.set(logged);
        }
    }

    /// Call where the visit reports what only the first evaluation of a type reports. If the visit is discarded later, the
    /// next one has to evaluate the type again, so nothing of it is published before the file is checked.
    pub(super) fn commit_only_between_files(&self) {
        self.commits_only_between_files.set(true);
        self.stop_writing_immediately();
    }

    pub(super) fn commits_only_between_files(&self) -> bool {
        self.commits_only_between_files.get()
    }

    /// Length of the prefix of `diagnostics` that was logged while the task wrote immediately.
    pub(super) fn logged_while_writing_immediately(&self) -> usize {
        self.diagnostics_logged_before_stop.get()
    }

    #[inline]
    pub(crate) fn view(&self) -> Option<&View<'s>> {
        self.view.as_ref()
    }

    /// True once `see_commits` has been called.
    #[inline]
    pub(crate) fn commits(&self) -> bool {
        self.view.is_some()
    }

    /// True if a commit of this task will publish what it stores now.
    #[inline]
    pub(crate) fn shares_what_it_stores(&self) -> bool {
        self.commits() && !self.was_discarded()
    }

    /// Discards everything the task has done since its last commit and everything it does from now on. See
    /// `Checker::rejects_every_query`.
    pub(super) fn discard(&self) {
        if self.commits() && !self.is_trusted {
            // Only a visit that's first from its beginning finds out whether the file has to wait for the last round.
            if !self.was_discarded() && self.assumed_first.get() != AssumedFirst::No {
                self.can_recheck_early.set(true);
            }
            self.was_discarded.set(true);
            self.work_trap.set(0);
        }
        self.stop_writing_immediately();
    }

    /// Discards the task because of a cycle or an invalid commit. Another task can recheck its files while the others
    /// still run: after a cycle, once a commit resolves that cycle. After an invalid commit, right away.
    pub(super) fn discard_until_recheck(&self) {
        self.can_recheck_early
            .set(!self.was_discarded() || self.can_recheck_early.get());
        self.discard();
    }

    /// Discards the task because of something that a file which the visited one refers to has to report first. The recheck would
    /// be discarded too before that file is checked.
    pub(super) fn discard_until_imports_are_checked(&self) {
        self.waits_for_imports
            .set(!self.was_discarded() || self.waits_for_imports.get());
        self.discard_until_recheck();
    }

    pub(super) fn waits_for_imports(&self) -> bool {
        self.waits_for_imports.get()
    }

    pub(super) fn can_recheck_early(&self) -> bool {
        self.can_recheck_early.get()
    }

    #[inline]
    pub(super) fn was_discarded(&self) -> bool {
        self.was_discarded.get()
    }

    /// Call before the task visits a file.
    pub(super) fn set_precedence(&self, precedence: Precedence) {
        self.precedence.set(precedence);
    }

    pub(super) fn is_trusted_about_every_cycle(&self) -> bool {
        self.precedence.get() == Precedence::FirstInOrder || self.is_trusted
    }

    /// `is_first`: every earlier file in program order is final or waits for the last round.
    pub(super) fn set_first_in_round(&self, is_first: bool) {
        self.is_first_in_round.set(is_first);
        self.has_unshared_variances.set(false);
    }

    /// True if something that the task measured depends on where it entered a cycle.
    pub(super) fn has_entry_dependent_variances(&self) -> bool {
        (self.order_dependent_variances.iter()).any(|it| it.depends_on_entry)
    }

    /// The task didn't share variances that it measured, only because it doesn't decide them.
    pub(super) fn note_unshared_variances(&self) {
        self.has_unshared_variances.set(true);
    }

    pub(super) fn has_unshared_variances(&self) -> bool {
        self.has_unshared_variances.get()
    }

    /// True if the variances that the task measures are those that every other task uses, wherever it enters a cycle. A
    /// file that waits for the last round, because it reached a limit, doesn't decide them: the last round finds what
    /// was committed before it.
    pub(super) fn decides_variances(&self) -> bool {
        self.is_first_in_round.get() || self.is_trusted_about_every_cycle()
    }

    /// The task has re-entered a query that's in progress, and the results of that cycle's members depend on where the
    /// cycle was entered. tsc enters it from the first file in program order that reaches it. That's this task if every
    /// earlier file is final: none of them reached the cycle, or the task would have hit the members' results. Any
    /// other task is discarded, and its files are rechecked once the earlier files are final.
    ///
    /// `is_reachable_only_by_importers`: returns true if only files that import the current file can reach the cycle.
    /// Then unrelated earlier files don't matter.
    ///
    /// `members`: hashes of the queries in the cycle.
    pub(super) fn close_cycle(
        &self,
        is_reachable_only_by_importers: impl FnOnce() -> bool,
        members: impl Iterator<Item = u64>,
    ) {
        self.close_cycle_of(is_reachable_only_by_importers, 0, |all| all.extend(members));
    }

    /// `close_cycle` for a cycle whose members are `stack[from..]`. `stack` and `frames` are the checker's.
    ///
    /// `is_reachable_only_by_importers`: for the members at these positions. It isn't called again for those of an earlier
    /// cycle that are still in progress: a task that isn't first after one is discarded.
    pub(super) fn close_cycle_in_progress(
        &self,
        is_reachable_only_by_importers: impl Fn(Range<usize>) -> bool,
        stack: &[Query],
        frames: &[QueryFrame],
        from: usize,
    ) {
        let is_reachable_by_others = Cell::new(false);
        let is_in_doubt = !self.is_trusted_about_every_cycle()
            && self.precedence.get() == Precedence::FirstInComponent;
        let add_members = |all: &mut Vec<u64>| {
            let mut in_progress = self.members_in_progress.borrow_mut();
            in_progress.add_from(frames, from, |new| {
                all.extend(stack[new.clone()].iter().map(crate::util::fx_hash));
                if is_in_doubt && !is_reachable_only_by_importers(new) {
                    is_reachable_by_others.set(true);
                }
            });
        };
        self.close_cycle_of(|| !is_reachable_by_others.get(), from, add_members);
    }

    /// `add_members` adds the hashes of the queries in the cycle that `cycle_members` may lack.
    fn close_cycle_of(
        &self,
        is_reachable_only_by_importers: impl FnOnce() -> bool,
        from: usize,
        add_members: impl FnOnce(&mut Vec<u64>),
    ) {
        self.closed_cycles
            .set(self.closed_cycles.get().wrapping_add(1));
        if self.was_discarded() {
            return;
        }
        {
            let mut members = self.cycle_members.borrow_mut();
            let before = members.len();
            add_members(&mut members);
            let added = (members.len() - before) as u64;
            self.cycle_members_added
                .set(self.cycle_members_added.get() + added);
        }
        if self.is_first(is_reachable_only_by_importers) {
            self.keep_results_of_cycle(from);
        } else if self.assumes_first_at_cycles.get() {
            self.assumed_first.set(AssumedFirst::Unconfirmed);
            self.keep_results_of_cycle(from);
        } else {
            self.discard_at_cycle();
        }
    }

    pub(super) fn discard_at_cycle(&self) {
        self.discard_until_recheck();
        if let Some(view) = self.view() {
            view.hide_commits_of_later_files_under_pinned();
        }
    }

    /// While it's set, `close_cycle` doesn't discard the task. Before the task is idle again, the caller has to `confirm_first`
    /// or to `discard_at_cycle` if it `has_assumed_first`.
    pub(super) fn assume_first_at_cycles(&self, assumes: bool) {
        self.assumes_first_at_cycles.set(assumes);
    }

    pub(super) fn has_assumed_first(&self) -> bool {
        self.assumed_first.get() == AssumedFirst::Unconfirmed
    }

    /// See `Checker::turns_out_to_be_first`.
    pub(super) fn confirm_first(&self) {
        self.assumed_first.set(AssumedFirst::Confirmed);
        self.is_first_in_round.set(true);
    }

    /// Like `close_cycle`, for a ring that reports nothing from where the task entered it. Its members are `stack[from..]`
    /// of the checker.
    ///
    /// What the members get still depends on that entry: the evaluation inside the ring assigns first, so a call has the
    /// signature that its resolution in there found. A task that's trusted about the ring keeps its results like those of
    /// a cycle, so that no other task hits some of them and evaluates the rest from outside the ring.
    pub(super) fn enter_ring_silently(
        &self,
        is_reachable_only_by_importers: impl FnOnce() -> bool,
        from: usize,
        members: impl Iterator<Item = u64>,
    ) {
        if self.was_discarded() {
            return;
        }
        if self.is_first(is_reachable_only_by_importers) {
            self.keep_results_of_cycle(from);
        } else {
            self.cycle_members.borrow_mut().extend(members);
            self.discard_until_recheck();
        }
    }

    /// Like `close_cycle` in a task that's first, for a ring that every check enters at the same place.
    pub(super) fn resolve_ring(&self, from: usize, members: impl Iterator<Item = u64>) {
        if !self.was_discarded() {
            self.cycle_members.borrow_mut().extend(members);
            self.keep_results_of_cycle(from);
        }
    }

    /// True if `member` is in a cycle that `close_cycle` got since the task's last commit.
    pub(super) fn has_closed_cycle_with(&self, member: u64) -> bool {
        self.cycle_members.borrow().contains(&member)
    }

    /// What the task stores from now on is only published by the commit that follows the file it visits. If the task is
    /// discarded by then, the task that rechecks the file evaluates all of it again.
    pub(super) fn commit_after_file_only(&self) {
        self.commits_after_file_only.set(true);
        self.stop_writing_immediately();
    }

    pub(super) fn commits_after_file_only(&self) -> bool {
        self.commits_after_file_only.get()
    }

    /// The task's next commit resolves `member`, for the tasks that `close_cycle` has discarded because of it.
    pub(super) fn resolve_with_next_commit(&self, member: u64) {
        if self.was_discarded() {
            return;
        }
        self.cycle_members.borrow_mut().push(member);
        if self.cycle_since_idle.get().is_none() {
            let logged = self.buffer().log_lengths();
            self.cycle_since_idle.set(Some(logged));
        }
        self.stop_writing_immediately();
    }

    /// What the task reports for the file it visits depends on what the checks of the earlier files have evaluated about
    /// that file. Unless they're all final, the task is discarded, and the file is rechecked once they are.
    ///
    /// `is_reachable_only_by_importers`: only files that import the current file can refer to it. Then unrelated earlier
    /// files don't matter.
    pub(super) fn wait_for_earlier_files(&self, is_reachable_only_by_importers: bool) {
        match self.precedence.get() {
            Precedence::FirstInOrder => {}
            Precedence::FirstInComponent if is_reachable_only_by_importers => {}
            Precedence::FirstInComponent | Precedence::Behind => self.discard_until_recheck(),
        }
    }

    /// True if no check of an earlier file can still get to where the task is. For `is_reachable_only_by_importers`, see
    /// `close_cycle`.
    pub(super) fn is_first(&self, is_reachable_only_by_importers: impl FnOnce() -> bool) -> bool {
        self.precedence.get() == Precedence::FirstInOrder
            || self.is_trusted
            || self.precedence.get() == Precedence::FirstInComponent
                && is_reachable_only_by_importers()
    }

    /// For what is different if the check of an earlier file gets there first. Another task rechecks the file once the
    /// earlier files are final.
    pub(super) fn discard_unless_first(
        &self,
        is_reachable_only_by_importers: impl FnOnce() -> bool,
    ) {
        if !self.was_discarded() && !self.is_first(is_reachable_only_by_importers) {
            self.discard_until_recheck();
        }
    }

    /// For a cycle whose members are `stack[from..]`, in a task that isn't discarded because of it. If `from` is 0, all that
    /// the task stores until it's idle belongs to the cycle.
    #[inline(never)]
    pub(super) fn keep_results_of_cycle(&self, from: usize) {
        if self.cycle_since_idle.get().is_none() {
            let logged = self.buffer().log_lengths();
            self.cycle_since_idle.set(Some(logged));
            self.cycle_ends_below.set(from);
        } else {
            self.cycle_ends_below
                .set(self.cycle_ends_below.get().min(from));
        }
        self.stop_writing_immediately();
    }

    /// The log range of the cycles that the task has resolved only ends at the next idle moment. Call it if another task
    /// can depend on a cycle without running any of its queries.
    pub(super) fn log_at_cycles_until_idle(&self) {
        self.cycle_ends_below.set(0);
    }

    pub(super) fn closed_cycle_count(&self) -> u32 {
        self.closed_cycles.get()
    }

    #[cfg(any(test, feature = "test_support"))]
    pub(super) fn cycle_members_added(&self) -> u64 {
        self.cycle_members_added.get()
    }

    /// Returns the `members` of the cycles this task has resolved since its last commit, sorted. For a task that was
    /// discarded because of a cycle, that cycle is included.
    pub(super) fn take_cycle_members(&self) -> Vec<u64> {
        let mut members = self.cycle_members.take();
        self.members_in_progress.borrow_mut().clear();
        members.shared_sort_unstable();
        members.dedup();
        members
    }

    /// True if the task has resolved a cycle since it was last idle.
    pub(super) fn is_in_cycle(&self) -> bool {
        self.cycle_since_idle.get().is_some()
    }

    /// True if the task has resolved a cycle since its last commit.
    pub(super) fn has_resolved_a_cycle(&self) -> bool {
        self.cycle_since_idle.get().is_some() || !self.logged_at_cycles.borrow().is_empty()
    }

    /// Call for a commit, before `Buffer::take_log`. Returns the parts of the log that the task wrote between resolving
    /// a cycle and its next idle moment, as `Buffer::log_lengths` at both ends. Empty if it hasn't resolved a cycle
    /// since its last commit.
    ///
    /// These parts include the result of every query in a cycle: a part ends at an idle moment, where the stack is empty,
    /// or when the query below the lowest member has left the stack (`leaves_the_cycles_below`), and a query stores its
    /// result before the query below it leaves. They don't include what the task logs after that. Another task that
    /// computes one of those needs the cycle's queries, so it has either hit them or stored one itself.
    pub(super) fn take_logged_at_cycles(&self) -> Vec<[[usize; 2]; 2]> {
        self.note_idle();
        self.logged_at_cycles.take()
    }

    /// True if a commit with the results of a cycle's members has begun since the task was last idle. The evaluation in
    /// progress may have missed one member and hit the next. That doesn't close a cycle, and no entry point into the
    /// cycle gives that result. So the task writes nothing immediately until it's idle again, where
    /// `Checker::discard_if_missed_cycle_member` takes a closer look.
    #[inline]
    pub(crate) fn overlaps_a_cycle_commit(&self) -> bool {
        (self.view.as_ref()).is_some_and(View::overlaps_a_cycle_commit)
    }

    /// Call when nothing is in progress in the task. Records the log lengths for `logged_since_idle` and ends the log
    /// range of a resolved cycle.
    pub(super) fn note_idle(&self) {
        self.end_log_range_of_cycles();
        let (before, now) = (self.logged_when_idle.get(), self.buffer().log_lengths());
        let logged = (now[0] + now[1]).saturating_sub(before[0] + before[1]);
        let most = self.most_logged_between_idle_moments.get();
        self.most_logged_between_idle_moments.set(most.max(logged));
        self.logged_when_idle.set(now);
    }

    pub(super) fn most_logged_between_idle_moments(&self) -> usize {
        self.most_logged_between_idle_moments.get()
    }

    /// Call when a query has left the checker's stack, which now has `height` entries. Ends the log range of the cycles
    /// the task has resolved if all of their queries are done.
    #[inline]
    pub(super) fn leaves_the_cycles_below(&self, height: usize) {
        if height < self.cycle_ends_below.get() {
            self.end_log_range_of_cycles();
        }
    }

    #[inline]
    pub(super) fn cycles_end_below(&self, height: usize) -> bool {
        self.cycle_ends_below.get() < height
    }

    #[inline]
    fn end_log_range_of_cycles(&self) {
        if let Some(from) = self.cycle_since_idle.get() {
            self.end_log_range_of_cycles_since(from);
        }
        self.cycle_ends_below.set(0);
    }

    #[cold]
    #[inline(never)]
    fn end_log_range_of_cycles_since(&self, from: [usize; 2]) {
        self.cycle_since_idle.set(None);
        let logged = self.buffer().log_lengths();
        self.logged_at_cycles.borrow_mut().push([from, logged]);
    }

    /// The keys the task has stored under since it was last idle, except for its immediate writes.
    pub(super) fn logged_since_idle(&self) -> (&[[u32; 2]], &[[u32; 3]]) {
        self.buffer().logged_since(self.logged_when_idle.get())
    }

    pub(super) fn is_trusted(&self) -> bool {
        self.is_trusted
    }

    /// Ends a task that commits, on its own thread, after its last commit.
    pub(super) fn end(&mut self, program: &Program<'s>) {
        program.types.reclaim_ids(&self.own);
        self.drop_everything();
    }

    /// Marks the computations in progress as depending on more than their key and the program. That covers every frame
    /// on the stack, so this is a counter, and each computation compares it when it ends. See `has_held_back_since`.
    #[inline]
    pub(crate) fn hold_back(&self) {
        self.held_back.set(self.held_back.get() + 1);
    }

    /// Number of `hold_back` calls so far.
    #[inline]
    pub(crate) fn held_back(&self) -> u64 {
        self.held_back.get()
    }

    /// True if `hold_back` was called since the computation behind `stored` began, or if its start is unknown.
    #[inline]
    pub(crate) fn has_held_back_since(&self, stored: Stored) -> bool {
        stored.0 != self.held_back.get()
    }

    /// Starts the visit of `file`. Entries keyed by its nodes are stored densely from now on. Drops the entries of the
    /// `FileLocal` tables and keeps those of the `Buffered` tables. A task can visit any number of files.
    /// `is_imported`: true if another file can refer to `file`. If not, anything that mentions `file` is bound and is
    /// never published.
    pub fn begin_file(&mut self, file: FileId, is_imported: bool) {
        self.file = Some(file);
        self.uncommitted_files.push(file);
        self.commits_after_file_only.set(false);
        self.assumed_first.set(AssumedFirst::No);
        self.note_idle();
        self.own.add_visited_file(file);
        if !is_imported {
            self.own.add_unimported_file(file);
        }
        self.buffer.get_mut().begin_file(file.0, is_imported);
        self.file_local.begin_file(file.0);
        if let Some(view) = &self.view {
            view.pin(file);
        }
    }

    /// Resets the task to what `new_in` returned but keeps its memory, which a worker's next task reuses. The pattern
    /// lists every field, so adding a field without resetting it here is a compile error.
    fn drop_everything(&mut self) {
        let Task {
            round_and_index,
            file,
            uncommitted_files,
            diagnostics,
            closed_a_cycle,
            order_dependent_variances,
            held_back,
            view,
            was_discarded,
            work_trap,
            is_trusted,
            can_recheck_early,
            commits_after_file_only,
            waits_for_imports,
            precedence,
            is_first_in_round,
            has_unshared_variances,
            assumes_first_at_cycles,
            assumed_first,
            cycle_members,
            members_in_progress,
            cycle_members_added,
            closed_cycles,
            cycle_since_idle,
            cycle_ends_below,
            logged_at_cycles,
            logged_when_idle,
            most_logged_between_idle_moments,
            immediate_tables,
            immediate_tables_after_commit,
            diagnostics_logged_before_stop,
            commits_only_between_files,
            own,
            buffer,
            file_local,
        } = self;
        (*round_and_index, *file, *view) = (None, None, None);
        uncommitted_files.clear();
        diagnostics.clear();
        (*closed_a_cycle, *is_trusted) = (false, false);
        order_dependent_variances.clear();
        held_back.set(0);
        was_discarded.set(false);
        work_trap.set(WORK_TRAP_DISARMED);
        can_recheck_early.set(false);
        commits_after_file_only.set(false);
        waits_for_imports.set(false);
        precedence.set(Precedence::Behind);
        is_first_in_round.set(false);
        has_unshared_variances.set(false);
        assumes_first_at_cycles.set(false);
        assumed_first.set(AssumedFirst::No);
        cycle_members.get_mut().clear();
        members_in_progress.get_mut().clear();
        cycle_members_added.set(0);
        closed_cycles.set(0);
        cycle_since_idle.set(None);
        cycle_ends_below.set(0);
        logged_at_cycles.get_mut().clear();
        logged_when_idle.set([0; 2]);
        most_logged_between_idle_moments.set(0);
        immediate_tables.set(0);
        *immediate_tables_after_commit = 0;
        diagnostics_logged_before_stop.set(usize::MAX);
        commits_only_between_files.set(false);
        own.clear();
        buffer.get_mut().clear();
        file_local.clear();
    }

    /// The task-local parts of the `Buffered` tables.
    #[inline]
    #[allow(clippy::mut_from_ref)]
    pub(crate) fn buffer(&self) -> &mut Buffer<'s> {
        // SAFETY: the task isn't `Sync`, and no two of these references are live at the same time. A method of
        // `crate::table` uses the reference for calls into `crate::local`, which calls nothing outside itself, and only
        // gets the next reference once it's done with this one. References returned by an indirect table point into a
        // `LocalVec`, whose elements don't move until `end`, `begin` or the drop.
        unsafe { &mut *self.buffer.get() }
    }
}

/// Variances that a task computed during a cycle (`variances_worker` was re-entered for a symbol in progress), so their
/// value depends on the entry point into the cycle. The masks record how the task used them, with one bit per type
/// parameter. The last bit covers every parameter from the 32nd on.
pub struct OrderDependent<'s> {
    pub(super) sym: Sym,
    pub(super) variances: &'s [u8],
    /// The value depends on where a cycle was entered, so the first file in program order that measures it decides it.
    pub(super) depends_on_entry: bool,
    /// Two different type arguments were compared under this variance and are related.
    pub(super) compared: u32,
    /// Two type arguments were compared under this variance and aren't related, so comparing the type argument lists
    /// fails whatever the other variances are. `relateVariances` then tests three more properties of the list.
    pub(super) failed: u32,
    /// The target type argument was `void` in a comparison that failed (`hasCovariantVoidArgument`).
    pub(super) void_targets: u32,
    /// Inference read this variance. It only tests for contravariance.
    pub(super) inferred: u32,
}

impl OrderDependent<'_> {
    /// True if a result of the task can differ under the variances `serial`.
    pub(super) fn conflicts_with(&self, serial: &[u8]) -> bool {
        // `VarianceFlagsVarianceMask`: invariant, covariant, contravariant. `VarianceFlagsAllowsStructuralFallback`.
        let is = |variance: u8, kind: u8| variance & 7 == kind;
        let some =
            |variances: &[u8], test: &dyn Fn(u8) -> bool| variances.iter().any(|&it| test(it));
        let pairs = self.variances.iter().zip(serial).enumerate();
        pairs.into_iter().any(|(i, (&own, &serial))| {
            let bit = 1 << i.min(31);
            (self.compared | self.failed) & bit != 0 && own != serial
                || self.void_targets & bit != 0 && is(own, 1) != is(serial, 1)
                || self.inferred & bit != 0 && is(own, 2) != is(serial, 2)
        }) || self.failed != 0
            && (some(self.variances, &|it| it & 24 != 0) != some(serial, &|it| it & 24 != 0)
                || some(self.variances, &|it| is(it, 0)) != some(serial, &|it| is(it, 0)))
    }
}

/// The `Buffered` tables keyed by a type, a signature or a mapper, except for `relations` and the small ones that
/// describe a declared type parameter or flag a type. An entry of these tables is evaluated inside an evaluation that
/// `relations` or a table keyed by a node or a symbol records, so a task that hits those entries never looks these up.
///
/// `constraints` isn't in the list. A task shares the base constraints of its own file's types (`store_constraint`) but
/// keeps the comparisons it made while it resolved them. An immediate write outlives a discard, so the recheck would
/// find those constraints resolved without the comparisons, and would compare in a different order than `tsc`.
const RECORD_KEYED_TABLES: [&str; 35] = [
    "shapes",
    "members",
    "sig_params",
    "sig_type_params",
    "call_signatures",
    "construct_signatures",
    "candidate_orders",
    "resolved_type_arguments",
    "key_properties",
    "optional_discriminants",
    "discriminated_unions",
    "contextual_properties_of_unions",
    "apparent_contextual_unions",
    "instantiations",
    "alias_instantiations",
    "composed",
    "distributed_intersections",
    "huge_unions",
    "mapped_prop_types",
    "reverse_mapped_cache",
    "reverse_mapped_prop_types",
    "intersected_props",
    "union_properties",
    "union_objects",
    "intersection_objects",
    "keys_of_properties",
    "conditionals",
    "resolved_return_types",
    "awaited_types",
    "optional_properties",
    "never_intersections",
    "mapped_targets",
    "inferred_constraints",
    "plain_global_refs",
    "equivalent_base_types",
];

/// The tables that a committing task writes to immediately (`Task::may_write_immediately`), as a bit set by slot.
/// They're the tables that are keyed by a record and hold results.
pub(super) fn tables_written_immediately() -> u128 {
    let more = [
        "relations",
        "type_param_constraints",
        "type_param_defaults",
        "circular_type_param_defaults",
    ];
    let mut set = 0;
    for (slot, name) in table_names().into_iter().enumerate() {
        if RECORD_KEYED_TABLES.contains(&name) || more.contains(&name) {
            set |= 1 << slot;
        }
    }
    set
}

/// The names of the `Buffered` fields of `Program`, by slot.
const TABLE_NAMES: &[&str] = {
    macro_rules! each {
        ($($field:ident)*) => { &[$(stringify!($field)),*] };
    }
    super::buffered_fields!(each)
};

const _: () = assert!(TABLE_NAMES.len() <= crate::local::MAX_TABLES);

pub fn table_names() -> Vec<&'static str> {
    TABLE_NAMES.to_vec()
}

/// Returns the slot of `Program`'s `Buffered` field `name`, for use in the field's type. `number_tables` assigns the
/// same slot.
pub(super) const fn slot_of(name: &str) -> u32 {
    let (name, mut slot) = (name.as_bytes(), 0);
    while slot < TABLE_NAMES.len() {
        let other = TABLE_NAMES[slot].as_bytes();
        let mut same = 0;
        while same < name.len() && same < other.len() && name[same] == other[same] {
            same += 1;
        }
        if same == name.len() && same == other.len() {
            return slot as u32;
        }
        slot += 1;
    }
    panic!("not in `buffered_fields!`")
}

/// The `Buffered` tables of `program`. A table's slot is its index here. See `number_tables`.
pub(super) fn tables_of<'a, 's>(program: &'a Program<'s>) -> Vec<&'a dyn Publish<'s>> {
    macro_rules! each {
        ($($field:ident)*) => { vec![$(&program.$field as &dyn Publish<'s>),*] };
    }
    super::buffered_fields!(each)
}

/// Called last by `Program::new`. A table finds its task-local part in a task by its slot, which is its index in
/// `buffered_fields!` or in `file_local_fields!`.
pub(super) fn number_tables(program: &mut Program) {
    macro_rules! each {
        ($($field:ident)*) => {{
            let mut slot = 0;
            $(
                // SAFETY: every table in the list gets a different number.
                program.$field.set_slot(unsafe { SlotNumber::new(slot) });
                slot += 1;
            )*
            let _ = slot;
        }};
    }
    super::buffered_fields!(each);
    super::file_local_fields!(each);
    (program.members).hold_handles_of(&program.shapes, super::shape::CachedMembers::shape_mut);
}

#[cfg(test)]
#[path = "task_tests.rs"]
mod tests;
