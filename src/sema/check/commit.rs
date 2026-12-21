//! Commits: how tasks share what they compute while they run.
//!
//! Every thread takes the next task from one list. A task stores its results in its task-local part of the tables and
//! logs each key (`crate::local::Log`). After every file, and occasionally within a file while it's idle, the task
//! commits (`Checker::commit`): on its own thread, it stores everything it has logged since its last commit in the
//! shared part, where running tasks find it. The records are already shared (`Sharing::Publishes`), so entries don't
//! need rewriting.
//!
//! Which task gets anywhere first depends on timing. These rules keep the report a function of the program:
//!
//! - **One commit at a time.** Commits store under one mutex and are numbered from 1 in that order. The first entry for
//!   a key wins. A thread that sleeps under the mutex, in front of another lock or in a page fault, keeps every other
//!   commit waiting. So a commit first does all that needs no order (`Commits::prepare`), and takes no lock under the
//!   mutex that it has no use for.
//! - **A task that finds an entry also finds everything stored before it.** It doesn't evaluate the entry, so it misses
//!   whatever that evaluation stored along the way unless it can find that too. A commit first stores the entries keyed
//!   by a record, in log order, each with a release store, so an entry becomes visible after everything that was stored
//!   while it was evaluated. Then it stores the entries keyed by a node or a symbol, each stamped with the commit's
//!   number (`crate::table::stamped`). Then it announces that it has stored everything (`Numbers::stored`). Only then do the
//!   entries with its number become visible, so they appear all at once, after the record-keyed entries.
//! - **A file doesn't change under a statement.** The first time a task looks up a node of some file in a table, hit or
//!   miss, it records the number of the last commit that has stored everything (`View::snapshot_of`). Until its own
//!   walk reaches the next statement or deferred node with nothing in progress, entries under that file's nodes with a
//!   higher number don't exist for it. The exception is `Checker::waits_for_evaluation`, with nothing in progress in that file.
//! - **The file a task visits doesn't change during the visit.** Its snapshot is taken when the visit begins and kept
//!   to the end (`View::pin`). The task finds its own entries in its task-local part.
//! - **A commit is valid or none of it is stored.** Some results depend on which of two evaluations came first in their
//!   checker, and `Program::is_invalid` detects them. The serial order that a commit is compared with is the order of
//!   the commits. An invalid commit discards what the task has done since its last commit. The task ends, and the
//!   driver rechecks the file it was visiting right away, on any thread. The new task starts after the commit that the
//!   old one conflicted with, so it finds those variances.
//! - **A task that gives up at a limit isn't trusted** (`Checker::note_gave_up`). How far from a limit a computation
//!   starts depends on what was computed before, which for a task includes the entries it found. It's discarded like an
//!   invalid one, but its file waits for the last round. At a limit that every evaluation reaches, a task is trusted if
//!   every earlier file is checked for good (`Checker::note_limit_for_every_caller`).
//! - **A cycle is entered from the first file that leads to it.** What a query gets when it comes back around to
//!   itself, or to a partial result it already has in place, depends on where the checker entered the cycle
//!   (`Checker::close_ring_from`). `tsc --singleThreaded` enters from the first file in program order that leads there.
//!   So a task is only trusted about a cycle if every file before the one it's visiting is checked for good. None of
//!   those files leads to the cycle, or the task would have found the members' results (`Task::close_cycle`). Any other
//!   task is discarded, and the driver rechecks its file once all earlier files are done.
//!   - Earlier files that can't reach the cycle don't matter. If only importers of the current file can reach it, the task
//!     is trusted once the earlier files of its own import cycle are done (`Checker::is_reachable_only_by_importers`).
//!     Every file can reach what's evaluated to resolve the exports of a module (`Files::checked_to_resolve_exports`).
//!   - A discarded task stops at its next statement. The driver rechecks its file as soon as a commit resolves that cycle
//!     (`Program::is_cycle_resolved`), on any thread. The recheck can be discarded at the file's next unresolved cycle.
//!   - Once a file is discarded, some workers switch from the heavy files to the first unchecked files of the program, so
//!     cycles that everything uses are resolved early.
//!   - A ring that every check enters at the same place needs no order (`Checker::keeps_ring_of_one_function`).
//!   - A task that finds a cycle in a measurement of variances waits a while for the earlier files. If they are checked for
//!     good by then and none has led to the cycle, it keeps the measurement, and publishes it when its file ends.
//!     See `Contenders`.
//! - **A cycle is seen whole or not at all.** A task has a snapshot per file but none for the record-keyed entries. So
//!   it could miss one member of a cycle and hit the next, which doesn't close a cycle and isn't what any entry point
//!   produces. The commit of a task that was trusted about a cycle follows a file, so none of it is withheld, and it
//!   announces itself before it stores its first entry (`Numbers::with_a_cycle`). A task that hasn't been idle since
//!   then publishes nothing immediately (`Task::overlaps_a_cycle_commit`). It's discarded if it has stored under a key
//!   that the commit lists for its cycles (`Task::take_logged_at_cycles`), because that means it missed that entry
//!   (`Checker::discard_if_missed_cycle_member`).
//! - **The last round** is one task that checks the files that are still discarded, in program order, while nothing
//!   else runs. It finds everything that was committed. Whatever it computes at a limit is final, as with a single
//!   checker. It commits once, when it ends (`Checker::is_commit_due`).
//! - **A diagnostic travels with the entry of the query that reported it**, in the same commit. It stays even if the
//!   task is discarded later, because the recheck hits the cached entry and never reports the error. If the entry loses
//!   the race, its diagnostic is dropped too (`Program::drop_diagnostics_of_losers`). Diagnostics from a file's own
//!   walk belong to the file and are published by the commit that follows the end of the file. So are the entries the
//!   task stored under the file's nodes (`Checker::withhold_until_the_file_ends`), with the diagnostics reported for
//!   them.
//! - **The first task in program order that gets to an error decides whether it's reported.** tsc ignores an error that a
//!   later file causes in an earlier one, so a task only reports in its own file and in later files
//!   (`Checker::is_left_to_an_earlier_file`). And whether tsc reports an error can depend on the context in which it first
//!   gets there. So a task ignores what a task of a later file has stored under a file, if the later task found an error
//!   there and this task would still report it (`View::hides`). A task only moves forward in program order, so it
//!   never finds such entries of its own. This covers the entries under nodes, not those under records. Only an error
//!   found by a commit in the task's snapshot of the file counts, so the file doesn't change under a statement or
//!   during a visit because of this either. A control flow walk that ended with an incomplete type counts as an error:
//!   the next check of the expression may report one, and what it finds depends on `flowLoopCache`, which belongs to
//!   the task that made the walk (`Checker::check_expression_again`). So does, for every file that it stores under, a
//!   commit of a task that resolved `module` or `exports` of a CommonJS file where the check of an earlier file may be
//!   the first to: that check leaves an entry on `typeResolutions` there, and it doesn't get there if it finds a type
//!   that follows from the symbol's (`Checker::leave_without_pop`).
//!   - What a task ignores doesn't keep it from finding the other commits whole. An entry that loses to one of a later file's
//!     task is kept for the tasks that ignore the winner (`View::in_place_of_hidden`). And no task ignores the check of a file
//!     that ended before any error was found there, because others may have built on it (`View::is_check_without_errors`).
//! - **An expression is checked before its parts are asked for.** The check of an expression assigns the types of the members of
//!   its object literals and of the parameters of its functions, while the calls around them are in progress. Asked for on their
//!   own, they can come out differently. A task can find the type of such an expression, under a record or under another file,
//!   and none of the entries of its check: they aren't committed yet, or are withheld, newer than its snapshot, or ignored. So
//!   it first resolves the declaration that the expression is in (`Checker::repeat_unseen_check`).
//! - **A comparison during which a type was inferred from the body of a function expression or of a method or an
//!   accessor of an object literal never leaves the task** (`relations_of_this_task`). It's stored under two types, so
//!   a task would find it that doesn't see the inferred type, which is stored under a node: its snapshot of that file
//!   is older, or it ignores the entry because of an error. It wouldn't ask for the type at that point. It would infer
//!   it later, after the call whose inference made the comparison, where `this` has another type than on one thread.
//! - **What no check visits is resolved in program order.** tsc resolves what's in a type literal in the type arguments of
//!   an import type when something needs it, and reports what's wrong there if that's by the end of the file's check. So
//!   the task of a later file that gets there waits for that check, as for a cycle. The file's own task waits for the
//!   earlier files if something is left unresolved (`Task::wait_for_earlier_files`). See
//!   `Checker::note_resolved_on_demand`.
//! - **A task that finds an error while it prints a message is only trusted if it's first**
//!   (`Checker::discard_task_unless_first`). tsc drops what it finds two messages deep, and prints no types there, so it
//!   doesn't go around a cycle that printing one would close. The check of an earlier file may get there in more messages
//!   or in fewer, but not if it finds what the later task has stored.
//! - **What's only checked if a query gets there is checked by a task that's first** (`Checker::keep_until_checked`).
//!   `checkSourceFile` skips some nodes, for example the body of a `with` statement. Only the query that evaluates such a
//!   node reports its errors, and a task that finds a result that follows from the node doesn't evaluate it. So a task
//!   that does is only trusted if it's first, and publishes nothing until the end of the file. Whether the errors of such
//!   a node are kept depends on what earlier files' checks have evaluated, so a file that has any is checked without what
//!   later files' checks have stored under it (`Checker::discard_task_unless_it_sees_earlier_visits`).
//!   - An error in a JSDoc type that `checkSourceFile` doesn't reach is only reported by the check of the type's file or
//!     of an earlier one. So a task of a later file that finds one is only trusted if those files are checked for good, and
//!     the others publish nothing until the end of the file (`Checker::keep_unreached_jsdoc_until_checked`).
//! - **What a task stores about an expression of the file it visits never leaves the task**
//!   (`crate::table::Location::KEEPS_VISITED_FILE_LOCAL`). That's most of what a check stores, and other tasks rarely
//!   look it up. It's neither logged nor counted as a `Task::hold_back`.
//! - **A record-keyed entry doesn't wait for a commit if nothing it depends on does** (`Task::may_write_immediately`).
//!   That requires that neither its key nor its value is bound, and that since its evaluation began nothing was stored
//!   that waits for a commit and nothing was read that's only valid for the checker's current stack
//!   (`Task::hold_back`). A failed comparison of the task's own that isn't published counts as such a read: a task that
//!   doesn't find the failure can cut the comparison off a level above it, where it counts as true. Then everything
//!   its evaluation stored was also published immediately, before it. An entry
//!   that's published immediately can't be rolled back. So a task stops publishing immediately from the moment
//!   something happens that may get it discarded, or it stores the result of a resolution cycle, until its next commit
//!   (`Task::stop_writing_immediately`).
//! - **Results that depend on how deep the checker was never leave the task**: a base constraint that was cut short, a
//!   comparison that succeeded because two types inside it counted as deeply nested, and the constraints and
//!   comparisons that follow from either (`Checker::constraints_of_this_task`, `relations_of_this_task`). In a shared
//!   table the first such result would stick for every task. They stay for the rest of the task, because its other
//!   tables keep what was derived from them for that long.
//! - **A comparison that only succeeds where an error is reported counts as a cycle.** tsc gives up on two instantiations
//!   of an alias whose type arguments aren't related by the variances. Only while it reports that, and if a type
//!   parameter is invariant, it continues and compares them structurally. Two conditional types can pass, and that
//!   result replaces the failure. So the result depends on what the checker has reported before. The failure waits for
//!   a commit, because a published entry can't be replaced. If it's published anyway, by a task that never got to the
//!   error, the success stays in the task that did (`relations_of_this_task`).
//! - Variances don't wait for a commit either, unless a query closed a cycle through their measurement, or the task only
//!   commits between files. See `Claims`.

use super::task::{Precedence, Task, slot_of, tables_of, tables_written_immediately};
use super::{Checker, Program, Query, Spare};
use crate::hir::ExprId;
use crate::local::{Log, node_word};
use crate::program::{FileId, Files, Sym};
use crate::session::Arena;
use crate::table::{Prepared, Publish};
use crate::util::memory::OwnCacheLine;
use crate::util::{FxBuild, FxHashMap, SharedSort};
use bun_threading::{Condvar, Guarded};
use smallvec::SmallVec;
use std::cell::{Cell, RefCell};
use std::hash::{BuildHasher, Hash};
use std::hint::cold_path;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::time::{Duration, Instant};

/// A field of `Program`.
pub(super) struct Commits<'s> {
    /// `Checker::commit`'s mutex, around the last commit's number.
    committing: OwnCacheLine<Guarded<u32>>,
    numbers: &'s Numbers,
    claims: Claims,
    evaluations: Evaluations,
    /// Variances that a task has measured and that a file earlier in program order decides, if it gets there too. Any other
    /// task that needs them is discarded without measuring them again. See `Checker::take_undecided`.
    undecided: Guarded<Contenders>,
    /// Signaled when `undecided` has changed.
    contenders_have_changed: Condvar,
    /// `Files::rank_of_file` of the first file that waits for the last round. No task of a later file turns out to be first.
    first_of_last_round: AtomicU32,
    /// Indexed by file: the number of the last commit that has stored under it in `Program::deferred_nodes`.
    last_to_defer_nodes: &'s [AtomicU32],
    /// The commits of tasks that `Task::close_cycle` trusted, ordered by number.
    cycle_commits: Guarded<Vec<CycleCommit>>,
    /// `Files::rank_of_file`, indexed by file.
    ranks_of_files: &'s [u32],
    /// Indexed by file: the number of the first commit by a task that found an error while evaluating something about
    /// this file, or of an earlier one that counts as such (`View::hide_since_last_commit`). 0 if there's none. See
    /// `View::hides`.
    first_with_error: &'s [AtomicU32],
    /// One bit per file. Set until the file's type errors have been collected. See
    /// `Checker::is_error_still_reported_in`.
    pending_checks: &'s [AtomicU32],
    /// One bit per file. Set once the file is checked for good. See `Checker::is_reported_for_good`.
    checked: &'s [AtomicU32],
    /// `tables_written_immediately`
    immediate_tables: u128,
    /// `Program::commit_totals`
    totals: OwnCacheLine<[AtomicU64; 10]>,
    /// `Program::count_entries_found`
    counts_entries_found: AtomicBool,
}

/// A commit that has waited for the mutex for longer than this has slept. `Mutex::lock` spins for a few microseconds.
const LONGEST_WAIT_AWAKE: Duration = Duration::from_micros(50);

/// A commit that has held the mutex for longer than this counts as a long hold in `Program::commit_totals`.
const LONGEST_SHORT_HOLD: Duration = Duration::from_millis(1);

/// What `Commits::prepare` has made of a task's `Log`.
pub(super) struct PreparedLog {
    /// The entries keyed by a record, in log order, and then those keyed by a node or a symbol.
    entries: Vec<Prepared>,
    /// How many of `entries` are keyed by a record.
    records: usize,
}

#[cfg(test)]
impl PreparedLog {
    pub(super) fn len(&self) -> usize {
        self.entries.len()
    }
}

/// The check of `file`, as a member of a cycle. The commit that follows that check resolves it. See
/// `Checker::note_resolved_on_demand`.
pub(super) fn end_of_check(file: FileId) -> u64 {
    crate::util::fx_hash(&(u64::MAX, file))
}

/// Allocated in an arena so that tasks can refer to it.
struct Numbers {
    /// The number of the newest commit that has started storing.
    begun: AtomicU32,
    /// This commit and all earlier ones have stored everything.
    stored: AtomicU32,
    /// The number of the newest commit by a task that `Task::close_cycle` trusted.
    with_a_cycle: OwnCacheLine<AtomicU32>,
    /// Indexed by commit number: the highest `Files::rank_of_file` among the files the commit's task was checking. [0]
    /// is unused. `Commits` frees it, because arena contents are never dropped.
    ranks: Guarded<Vec<u32>>,
    /// Indexed by commit number: the last commit that the visit of the commit's task sees in the file it visits.
    began: Guarded<Vec<u32>>,
    /// The files under which a visit that a cycle got discarded has hidden the commits of later files: the last commit at that
    /// time. See `View::hide_commits_of_later_files_under_pinned`.
    hidden_since: Guarded<FxHashMap<u32, u32>>,
    /// The entries that have lost to one that their task may hide, by the address of the cell: the commit's number and the packed
    /// value of each, ordered by number. See `View::in_place_of_hidden`.
    behind_hidden: Guarded<FxHashMap<usize, SmallVec<[(u32, u32); 2]>>>,
}

/// A commit by a task that `Task::close_cycle` trusted.
pub(super) struct CycleCommit {
    number: u32,
    /// The keys from `Task::take_logged_at_cycles`, sorted. They cover the queries in the cycles and whatever else was
    /// stored while those queries were on the stack. A record key is its table's slot and `Publish::identity_of_logged`.
    record_keys: SortedKeys<(u32, u64)>,
    node_keys: SortedKeys<[u32; 3]>,
    /// The files of `node_keys`, sorted.
    files: Vec<u32>,
    /// Hashes of the queries in the cycles this commit resolves, sorted. See `Task::take_cycle_members`.
    members: Vec<u64>,
}

/// Nearly every lookup misses, because every task looks up what it has logged in every `CycleCommit`.
struct SortedKeys<K> {
    sorted: Vec<K>,
    filter: KeyFilter,
}

impl<K: Copy + Ord + Hash> SortedKeys<K> {
    fn new(mut keys: Vec<K>) -> SortedKeys<K> {
        keys.shared_sort_unstable();
        let filter = KeyFilter::new(keys.len(), keys.iter().map(KeyFilter::hash));
        SortedKeys {
            sorted: keys,
            filter,
        }
    }

    /// True if one of `keys` is in the list. Each comes with its `KeyFilter::hash`.
    fn contain_any(&self, keys: &[(u64, K)]) -> bool {
        (keys.iter()).any(|(hash, key)| {
            self.filter.may_hold(*hash) && self.sorted.binary_search(key).is_ok()
        })
    }
}

fn with_hashes<K: Hash>(keys: Vec<K>) -> Vec<(u64, K)> {
    let with_hash = |key| (KeyFilter::hash(&key), key);
    keys.into_iter().map(with_hash).collect()
}

/// A Bloom filter with two bits for each key, both in one word.
struct KeyFilter {
    /// A power of two of them.
    words: Box<[u64]>,
}

impl KeyFilter {
    const KEYS_PER_WORD: usize = 4;

    fn hash<K: Hash>(key: &K) -> u64 {
        FxBuild.hash_one(key)
    }

    fn new(count: usize, hashes: impl Iterator<Item = u64>) -> KeyFilter {
        let words = count.div_ceil(Self::KEYS_PER_WORD).next_power_of_two();
        let mut filter = KeyFilter {
            words: vec![0; words].into_boxed_slice(),
        };
        for hash in hashes {
            filter.words[filter.word_of(hash)] |= Self::bits(hash);
        }
        filter
    }

    #[inline]
    fn word_of(&self, hash: u64) -> usize {
        (hash >> 12) as usize & (self.words.len() - 1)
    }

    #[inline]
    fn bits(hash: u64) -> u64 {
        1 << (hash & 63) | 1 << (hash >> 6 & 63)
    }

    #[inline]
    fn may_hold(&self, hash: u64) -> bool {
        let bits = Self::bits(hash);
        self.words[self.word_of(hash)] & bits == bits
    }
}

impl Drop for Commits<'_> {
    fn drop(&mut self) {
        *self.numbers.ranks.lock() = Vec::new();
        *self.numbers.began.lock() = Vec::new();
        *self.numbers.hidden_since.lock() = FxHashMap::default();
        *self.numbers.behind_hidden.lock() = FxHashMap::default();
    }
}

impl<'s> Commits<'s> {
    pub(super) fn new_in(arena: &'s Arena) -> Commits<'s> {
        Commits {
            committing: OwnCacheLine::default(),
            numbers: arena.alloc(Numbers {
                begun: AtomicU32::new(0),
                stored: AtomicU32::new(0),
                with_a_cycle: OwnCacheLine::default(),
                ranks: Guarded::new(vec![0]),
                began: Guarded::new(vec![0]),
                hidden_since: Guarded::new(FxHashMap::default()),
                behind_hidden: Guarded::default(),
            }),
            claims: Claims {
                table: Guarded::default(),
                has_changed: Condvar::new(),
            },
            evaluations: Evaluations::default(),
            undecided: Guarded::default(),
            contenders_have_changed: Condvar::new(),
            first_of_last_round: AtomicU32::new(u32::MAX),
            last_to_defer_nodes: &[],
            cycle_commits: Guarded::default(),
            ranks_of_files: &[],
            first_with_error: &[],
            pending_checks: &[],
            checked: &[],
            immediate_tables: tables_written_immediately(),
            totals: Default::default(),
            counts_entries_found: AtomicBool::new(false),
        }
    }

    /// Call once the commit has let go of the mutex. `stored` is what `store` returned.
    fn note_commit(&self, stored: [u64; 2], waited: Duration, held: Duration) {
        if waited > LONGEST_WAIT_AWAKE {
            self.totals[6].fetch_add(1, Ordering::Relaxed);
        }
        if held > LONGEST_SHORT_HOLD {
            let more = [1, held.as_nanos() as u64, stored[0] + stored[1]];
            for (total, more) in self.totals[7..].iter().zip(more) {
                total.fetch_add(more, Ordering::Relaxed);
            }
        }
        let (waited, held) = (waited.as_nanos() as u64, held.as_nanos() as u64);
        let more = [1, stored[0] + stored[1], held, waited, stored[1]];
        for (total, more) in self.totals.iter().zip(more) {
            total.fetch_add(more, Ordering::Relaxed);
        }
    }

    /// `Program::commit_totals`
    pub(super) fn totals(&self) -> [u64; 10] {
        (self.totals.each_ref()).map(|total| total.load(Ordering::Relaxed))
    }

    /// `Program::count_entries_found`
    pub(super) fn count_entries_found(&self, counts: bool) {
        self.counts_entries_found.store(counts, Ordering::Relaxed);
    }

    /// Adds what `view`'s task has counted since the last call. See `Program::count_entries_found`.
    pub(super) fn note_entries_found(&self, view: &View) {
        let found = view.found.take();
        if found != 0 {
            self.totals[5].fetch_add(found, Ordering::Relaxed);
        }
    }

    /// See `Program::release`.
    pub(super) fn release(&mut self) {
        *self.claims.table.get_mut() = FxHashMap::default();
        self.evaluations = Evaluations::default();
        *self.undecided.get_mut() = Contenders::default();
        *self.cycle_commits.get_mut() = Vec::new();
        *self.numbers.ranks.lock() = Vec::new();
        *self.numbers.began.lock() = Vec::new();
        *self.numbers.hidden_since.lock() = FxHashMap::default();
        *self.numbers.behind_hidden.lock() = FxHashMap::default();
    }

    /// `ranks` is `Files::rank_of_file`, indexed by file. Without this call, no task hides anything. See `View::hides`.
    pub(super) fn for_files(mut self, ranks: &'s [u32], arena: &'s Arena) -> Commits<'s> {
        let none = ranks.iter().map(|_| AtomicU32::new(0));
        let words = || (0..ranks.len().div_ceil(32)).map(|_| AtomicU32::new(0));
        self.ranks_of_files = ranks;
        self.last_to_defer_nodes = arena.alloc_slice_fill_iter(none.clone());
        self.first_with_error = arena.alloc_slice_fill_iter(none);
        self.pending_checks = arena.alloc_slice_fill_iter(words());
        self.checked = arena.alloc_slice_fill_iter(words());
        self
    }

    /// Returns the highest `Files::rank_of_file` of the files that the task of `commit` was checking.
    pub(super) fn rank_of(&self, commit: u32) -> Option<u32> {
        self.numbers.ranks.lock().get(commit as usize).copied()
    }

    /// Creates the view for a new task. `files` is the number of files in the program.
    pub(super) fn view(&self, files: usize) -> View<'s> {
        View {
            numbers: self.numbers,
            ranks_of_files: self.ranks_of_files,
            first_with_error: self.first_with_error,
            rank: Cell::new(0),
            recent_ranks: Box::new([const { Cell::new((0, 0)) }; 64]),
            began: Cell::new(0),
            file_snapshots: vec![Cell::new(0); files].into_boxed_slice(),
            touched: RefCell::default(),
            pinned: Cell::new(NO_FILE),
            has_hidden_since_pinned: Cell::new(false),
            last_idle_commit: Cell::new(self.numbers.stored.load(Ordering::Acquire)),
            compared_with_pinned: Cell::new(0),
            own: RefCell::default(),
            times_unsettled: Cell::new(0),
            counts_found: self.counts_entries_found.load(Ordering::Relaxed),
            found: Cell::new(0),
        }
    }

    /// Does what a commit of `task` can do before it takes the mutex, so that it holds the mutex only for the stores. See
    /// `Publish::prepare_logged`. `tables` is indexed by slot, and `log` is the task's.
    pub(super) fn prepare(tables: &[&dyn Publish<'s>], task: &Task<'s>, log: &Log) -> PreparedLog {
        let prepare = |slot: u32, key: u64| {
            let table = tables.get(slot as usize)?;
            table.prepare_logged(task, slot, key)
        };
        let mut entries = task.buffer().take_spare_prepared();
        if entries.capacity() < log.len() {
            entries = Vec::with_capacity(log.len());
        }
        for &[slot, key] in &log.record_keys {
            if let Some(entry) = prepare(slot, u64::from(key)) {
                entries.push(entry);
            }
        }
        let records = entries.len();
        for &[slot, file, index] in &log.node_keys {
            if let Some(entry) = prepare(slot, node_word(file, index)) {
                entries.push(entry);
            }
        }
        PreparedLog { entries, records }
    }

    /// This comes before the first variances and the first entry, so a task that finds one of them also sees this.
    fn announce_cycles(
        &self,
        ring: Option<CycleCommit>,
        number: u32,
        register_variances: impl FnOnce(),
    ) {
        if let Some(ring) = ring {
            self.cycle_commits
                .lock()
                .push(CycleCommit { number, ..ring });
            self.numbers.with_a_cycle.store(number, Ordering::Release);
        }
        register_variances();
    }

    /// Stores the entries of commit `number`, in the order described at the top of this file. The caller holds the mutex.
    /// `tables` is indexed by slot. Returns how many entries it stored under records, and how many under nodes and
    /// symbols.
    pub(super) fn store(
        &self,
        tables: &[&dyn Publish<'s>],
        task: &Task<'s>,
        prepared: &PreparedLog,
        number: u32,
    ) -> [u64; 2] {
        let mut stored = [0; 2];
        self.numbers.begun.store(number, Ordering::Release);
        let (under_records, under_nodes) = prepared.entries.split_at(prepared.records);
        for (entries, stored) in [under_records, under_nodes].into_iter().zip(&mut stored) {
            for &entry in entries {
                if let Some(table) = tables.get(entry.slot as usize) {
                    *stored += u64::from(table.store_prepared(task, entry, number));
                }
            }
        }
        self.numbers.stored.store(number, Ordering::Release);
        stored
    }
}

/// Returns the table's slot and `Publish::identity_of_logged` for each record key that `task` has logged. `tables` is
/// indexed by slot.
fn identities_of<'s>(
    tables: &[&dyn Publish<'s>],
    task: &Task<'s>,
    logged: &[[u32; 2]],
) -> Vec<(u32, u64)> {
    let identity = |&[slot, key]: &[u32; 2]| {
        let table = tables.get(slot as usize);
        let key = u64::from(key);
        (
            slot,
            table.map_or(key, |it| it.identity_of_logged(task, key)),
        )
    };
    logged.iter().map(identity).collect()
}

/// Within a file, a task commits at its first idle moment after it has logged this many keys since its last commit. The
/// number changes how long a check takes, never its result.
const KEYS_PER_COMMIT: usize = 1024;

const NO_FILE: u32 = u32::MAX;

/// A task's view of `Commits`. It decides which entries under nodes and symbols are visible to the task.
pub(crate) struct View<'s> {
    numbers: &'s Numbers,
    /// See `Commits`.
    ranks_of_files: &'s [u32],
    first_with_error: &'s [AtomicU32],
    /// `ranks_of_files[pinned]`
    rank: Cell<u32>,
    /// Some commit numbers, each with its entry in `Numbers::ranks`, whose lock all threads would take for each hidden entry.
    recent_ranks: Box<[Cell<(u32, u32)>; 64]>,
    /// The last commit the task sees in `pinned`.
    began: Cell<u32>,
    /// Indexed by file: one more than the number of the last commit the task sees there, or 0 if the task hasn't looked
    /// at the file since `forget`.
    file_snapshots: Box<[Cell<u32>]>,
    /// The files with a nonzero entry in `file_snapshots`.
    touched: RefCell<Vec<u32>>,
    /// The file that the task is visiting, or `NO_FILE`.
    pinned: Cell<u32>,
    /// True if the task has hidden the commits of later files in `pinned` since its visit began.
    has_hidden_since_pinned: Cell<bool>,
    /// The number of the last commit that had stored everything when `forget` was last called.
    last_idle_commit: Cell<u32>,
    /// Commits up to this number haven't stored anything under `pinned` that the task doesn't see.
    compared_with_pinned: Cell<u32>,
    /// The task's own commit numbers, ascending.
    own: RefCell<Vec<u32>>,
    /// How many times `state` has caught a commit in the middle of storing.
    times_unsettled: Cell<u32>,
    /// `Program::count_entries_found`
    counts_found: bool,
    /// How many entries the task has been the first to find since `Commits::note_entries_found`.
    found: Cell<u64>,
}

impl View<'_> {
    /// Returns the number of the last commit the task sees in `file`. The caller is about to look up one of the file's
    /// nodes in a table.
    #[inline]
    pub(crate) fn snapshot_of(&self, file: FileId) -> u32 {
        match self.file_snapshots.get(file.idx()).map_or(0, Cell::get) {
            0 => self.touch(file),
            known => known - 1,
        }
    }

    /// `snapshot_of`, or `None` if the task may ignore some of the commits that it sees in `file` (`hides`).
    #[inline]
    pub(super) fn snapshot_without_hidden_commits(&self, file: FileId) -> Option<u32> {
        let snapshot = self.snapshot_of(file);
        (!self.may_hide_commits(file, snapshot)).then_some(snapshot)
    }

    #[cold]
    #[inline(never)]
    fn touch(&self, file: FileId) -> u32 {
        let stored = self.numbers.stored.load(Ordering::Acquire);
        if let Some(file_snapshot) = self.file_snapshots.get(file.idx()) {
            file_snapshot.set(stored + 1);
            self.touched.borrow_mut().push(file.0);
        }
        stored
    }

    /// From now on the task sees in `file`, which isn't pinned, what has been stored there until now.
    pub(super) fn see_newest(&self, file: FileId) {
        match self.file_snapshots.get(file.idx()) {
            Some(snapshot) if snapshot.get() != 0 => {
                snapshot.set(self.numbers.stored.load(Ordering::Acquire) + 1)
            }
            _ => {
                self.touch(file);
            }
        }
    }

    /// Drops the snapshots of all files except the pinned one. Call when nothing in progress in the task has looked at
    /// a table.
    pub(super) fn forget(&self) {
        self.last_idle_commit
            .set(self.numbers.stored.load(Ordering::Acquire));
        let pinned = self.pinned.get();
        let mut touched = self.touched.borrow_mut();
        if touched[..] == [pinned] {
            return;
        }
        let mut is_pinned_touched = false;
        for &file in touched.iter() {
            if file == pinned {
                is_pinned_touched = true;
            } else if let Some(file_snapshot) = self.file_snapshots.get(file as usize) {
                file_snapshot.set(0);
            }
        }
        touched.clear();
        if is_pinned_touched {
            touched.push(pinned);
        }
    }

    /// True if the task is visiting `file`, so what it sees there stays the same until it visits another file.
    #[inline]
    pub(crate) fn is_pinned(&self, file: FileId) -> bool {
        self.pinned.get() == file.0
    }

    /// Call when the task starts visiting `file`.
    pub(super) fn pin(&self, file: FileId) {
        self.pinned.set(NO_FILE);
        self.forget();
        let snapshot = self.snapshot_of(file);
        self.has_hidden_since_pinned
            .set(self.may_hide_commits(file, snapshot));
        self.pinned.set(file.0);
        self.rank
            .set(self.ranks_of_files.get(file.idx()).copied().unwrap_or(0));
        self.compared_with_pinned.set(snapshot);
        self.began.set(snapshot);
    }

    /// True if the task, which sees the commits up to `snapshot` in `file`, ignores what `commit` stored under `file`.
    ///
    /// tsc checks the files in program order, and whether it reports an error can depend on the context in which it
    /// first gets there. The first task in program order that gets to an error decides. So once a task has found an
    /// error while it evaluated something about another file, the tasks that would still report in that file ignore
    /// what tasks of later files stored under it. That way they run into the same cache misses as on one thread. Files
    /// without errors lose nothing.
    ///
    /// An error that a commit after `snapshot` found doesn't count. The task has already looked at the file, and an
    /// entry it found there must not vanish, nor the entries that were stored together with it.
    #[inline]
    pub(crate) fn hides(&self, file: FileId, snapshot: u32, commit: u32) -> bool {
        self.may_hide_commits(file, snapshot)
            && self.hides_a_later_commit(file, commit)
            && !self.is_check_without_errors(file, commit)
    }

    /// True if `commit` follows the check of `file`, and no error had been found there by then. That check doesn't publish the
    /// types of its expressions. A task that has found the rest may have, and they aren't valid without the rest.
    #[cold]
    fn is_check_without_errors(&self, file: FileId, commit: u32) -> bool {
        commit < self.first_with_error[file.idx()].load(Ordering::Relaxed)
            && self.rank_of(commit) == Some(self.ranks_of_files[file.idx()])
    }

    /// True if a commit up to `snapshot` found an error in `file`, or counts as one that did (`hide_since_last_commit`).
    #[inline]
    fn may_hide_commits(&self, file: FileId, snapshot: u32) -> bool {
        let first = self.first_with_error.get(file.idx());
        let first = first.map_or(0, |it| it.load(Ordering::Relaxed));
        first != 0 && first <= snapshot
    }

    /// True if a task that sees this task's commits may ignore what `commit` stored under `file`, now or later.
    pub(crate) fn may_hide_later(&self, file: FileId, commit: u32) -> bool {
        !self.is_pinned(file) && self.hides_a_later_commit(file, commit)
    }

    /// Call in commit `number`, whose entry `raw` has lost to one in `cell` for which `may_hide_later`.
    #[cold]
    pub(crate) fn store_behind_hidden(&self, cell: &AtomicU64, raw: u32, number: u32) {
        let mut all = self.numbers.behind_hidden.lock();
        let address = std::ptr::from_ref(cell).addr();
        all.entry(address).or_default().push((number, raw));
    }

    /// Returns the entry that would be in `cell`, under `file`, without the commits that the task `hides`, or 0.
    #[cold]
    pub(crate) fn in_place_of_hidden(&self, file: FileId, snapshot: u32, cell: &AtomicU64) -> u32 {
        let all = self.numbers.behind_hidden.lock();
        let entries = all.get(&std::ptr::from_ref(cell).addr());
        let is_seen = |commit: u32| commit <= snapshot && !self.hides(file, snapshot, commit);
        let seen = entries.and_then(|entries| entries.iter().find(|it| is_seen(it.0)));
        seen.map_or(0, |it| it.1)
    }

    #[cold]
    fn hides_a_later_commit(&self, file: FileId, commit: u32) -> bool {
        let rank = self.rank.get();
        // This task doesn't report in an earlier file.
        let reports_there = self
            .ranks_of_files
            .get(file.idx())
            .is_some_and(|&it| it >= rank);
        reports_there && self.rank_of(commit) > Some(rank)
    }

    /// `Commits::rank_of`
    fn rank_of(&self, commit: u32) -> Option<u32> {
        let recent = &self.recent_ranks[commit as usize % self.recent_ranks.len()];
        if recent.get().0 != commit {
            recent.set((commit, *self.numbers.ranks.lock().get(commit as usize)?));
        }
        Some(recent.get().1)
    }

    /// Call where what the visit reports depends on what the checks of earlier files have stored under `file`, the file it
    /// visits. From now on, tasks hide there what the tasks of later files stored, see `hides`. Returns true if this visit
    /// may have found some of that.
    fn hide_commits_of_later_files(&self, file: FileId) -> bool {
        self.hide_since_last_commit(file.0);
        let ranks = self.numbers.ranks.lock();
        let seen = ranks.iter().take(self.snapshot_of(file) as usize + 1);
        !self.has_hidden_since_pinned.get() && seen.max() > Some(&self.rank.get())
    }

    /// Call where a cycle has got the visit discarded. Where the recheck enters the cycle depends on what the checks of
    /// earlier files have evaluated. From now on, tasks hide what the tasks of later files stored there, see `hides`.
    pub(super) fn hide_commits_of_later_files_under_pinned(&self) {
        let pinned = self.pinned.get();
        let newest = self.hide_since_last_commit(pinned);
        let mut hidden = self.numbers.hidden_since.lock();
        hidden.entry(pinned).or_insert(newest);
    }

    /// Makes the last commit count as one that found an error in `file`, unless an earlier one did. So a task whose
    /// snapshot of `file` has that commit hides there (`may_hide_commits`), and the others go on with what they saw.
    /// Returns the number of that commit.
    fn hide_since_last_commit(&self, file: u32) -> u32 {
        let newest = self.numbers.stored.load(Ordering::Acquire);
        if let Some(first) = self.first_with_error.get(file as usize) {
            // 0 means there's none, and a snapshot without a commit has nothing to hide.
            let since = newest.max(1);
            let lower = |known: u32| (known == 0 || known > since).then_some(since);
            let _ = first.try_update(Ordering::Relaxed, Ordering::Relaxed, lower);
        }
        newest
    }

    /// See `Task::overlaps_a_cycle_commit`.
    #[inline]
    pub(super) fn overlaps_a_cycle_commit(&self) -> bool {
        self.numbers.with_a_cycle.load(Ordering::Acquire) > self.last_idle_commit.get()
    }

    pub(crate) fn is_own(&self, commit: u32) -> bool {
        self.own.borrow().binary_search(&commit).is_ok()
    }

    /// See `Program::count_entries_found`.
    #[inline]
    pub(crate) fn counts_found(&self) -> bool {
        self.counts_found
    }

    /// The task has found an entry that another task's commit stored and that no task had found before.
    pub(crate) fn note_found(&self) {
        self.found.set(self.found.get() + 1);
    }

    /// Call after the task's commit `number`.
    pub(super) fn has_committed(&self, number: u32) {
        self.own.borrow_mut().push(number);
        self.forget();
    }

    /// Returns a greater number than last time if a commit may have added to the tables in between.
    fn state(&self) -> u64 {
        let stored = self.numbers.stored.load(Ordering::Acquire);
        if self.numbers.begun.load(Ordering::Acquire) != stored {
            // A commit is storing right now and will continue after this read. Once it's done, `stored` is greater.
            let times = self.times_unsettled.get().wrapping_add(1);
            self.times_unsettled.set(times);
        }
        u64::from(stored) << 32 | u64::from(self.times_unsettled.get())
    }
}

/// The variances that are being measured right now.
///
/// Tasks that start at about the same time need the same variances, and none of them has committed by the time the
/// others look them up. A measurement can take seconds, and its result is just a few flags per type parameter of a
/// symbol, with no ids in it. So one thread measures, the others wait, and the result is shared when the measurement
/// ends, not when its task commits.
///
/// - A thread that's about to start an outermost measurement claims the symbol (`Program::claim_variances`).
/// - A thread that finds the symbol claimed waits, and then takes the result.
/// - When an outermost measurement ends, its results are shared immediately if `Checker::share_measured_variances`
///   allows it. They go to `Program::serial_variances`, which `variances_worker` checks before it measures and which
///   every commit is compared with. So every later commit agrees with them.
/// - A claim that ends without a result wakes the waiters too. One of them claims the symbol, or they all measure.
///
/// **No deadlock.** A thread only waits here if it isn't measuring (`Checker::in_variance_computation`), and a thread
/// only has a claim while it's measuring. So a thread with a claim never waits for one, and every wait is for a running
/// thread. That thread never blocks on a lock held by a waiter, because a waiter holds none. It's in the middle of a
/// task, and the wait releases `table`'s lock. A measurement is finite, and `variances_worker` has a single exit, which
/// releases the claim.
struct Claims {
    /// Lock order: take this lock before `Program::serial_variances`'s.
    table: Guarded<FxHashMap<Sym, Claim>>,
    /// Signaled when a claim ends or variances are shared.
    has_changed: Condvar,
}

/// A symbol without an entry isn't claimed, and no claim on it has ended without a result.
#[derive(Default)]
struct Claim {
    state: ClaimState,
    /// How many claims have ended without a result.
    failures: u8,
}

#[derive(Copy, Clone, Default)]
enum ClaimState {
    #[default]
    Free,
    Taken,
    /// No thread claims it again or waits for it. Every thread measures for itself.
    GivenUp,
}

/// The variances that depend on where a cycle is entered, and that a task has got to before it knew whether it decides them.
///
/// Such a measurement can take longer than the rest of the program. So the task of the earliest file that has got to the cycle
/// goes on, and at the end waits a while for the earlier files. If they are checked for good by then and none of them has got to
/// the cycle, it was the first all along, and needn't measure again (`Checker::turns_out_to_be_first`). The tasks of later files
/// are discarded as soon as they get to one of the symbols.
#[derive(Default)]
struct Contenders {
    earliest: FxHashMap<Sym, Contender>,
    /// `Files::rank_of_file` of the first file that isn't checked for good, or a lower one.
    first_unchecked: u32,
}

#[derive(Copy, Clone)]
struct Contender {
    /// `Files::rank_of_file` of the file that the task visits.
    rank: u32,
    /// `Task::number`
    task: u64,
}

/// The evaluations in progress that other tasks wait for instead of doing the same: of types that tasks ask for about files
/// that they don't visit, of inferred return types, variables and type aliases (`Checker::waits_for_evaluation`).
///
/// Many files ask for the type of the same function at about the same time, and none of their tasks finds what another has
/// evaluated until that one has committed.
///
/// - The first task that gets there enters the query here. Any other waits until the first one has committed, at its next
///   idle moment, and looks the result up then.
/// - If the first task can't commit there, or its result isn't visible to the other, the other evaluates it too. It does so as
///   well when it has waited for as long after the evaluation as that took: the statement that asked may go on for seconds.
/// - What took less than `SHORT_EVALUATION` isn't worth a wait for a commit.
///
/// A wait changes when a task sees a commit, as a slow thread would, and nothing else.
///
/// **No deadlock.** A wait is for a task that is in the middle of a visit, on a thread of its own. `waiting` has which task
/// waits for which, and no task begins a wait that would close a ring, so some task at the end of each chain doesn't wait
/// here. It may wait for a claim on variances (`Claims`), but a thread that has one is measuring, and that one doesn't wait
/// here, nor for a claim. It may wait a limited time for the earlier files (`Checker::turns_out_to_be_first`), but first removes
/// what it has entered here. It has no other wait: a task enters and waits only during `Checker::check_file`, which runs no other
/// task and asks no other thread for anything (`Checker::wait_for_evaluations`). So it gets to the end of a statement or of
/// its file, and removes there what it has entered, whether it commits, has been discarded, or has met an error or a limit.
/// The waiting task holds no lock and evaluates nothing inside a `OnceLock`. A call of `Checker::infer_ahead` is like a statement.
/// Only an evaluation that has ended outlives `check_file` (`Checker::stop_waiting_before_commit`), and a wait for it is limited.
#[derive(Default)]
struct Evaluations {
    shards: [OwnCacheLine<EvaluationShard>; 32],
    /// The task that a task waits for, both by `Task::number`. Lock order: take a shard's lock before this.
    waiting: Guarded<FxHashMap<u64, u64>>,
}

#[derive(Default)]
struct EvaluationShard {
    table: Guarded<FxHashMap<Query, Evaluation>>,
    /// Signaled when an awaited evaluation has ended or is removed.
    has_changed: Condvar,
}

struct Evaluation {
    /// `Task::number`
    task: u64,
    is_awaited: bool,
    /// Nobody waits for it after that. It's `None` until the evaluation has ended.
    awaited_until: Option<Instant>,
}

/// What a task has entered in `Evaluations`.
pub(super) struct OwnEvaluation {
    query: Query,
    began: Instant,
    /// `Checker::waited_for_evaluations` when it began.
    waited: Duration,
    has_ended: bool,
}

/// The result of `Evaluations::enter`.
enum Entered {
    First,
    /// The same task has entered it, or another that this one doesn't wait for, or no longer.
    AsWell,
    /// Another task had entered it, and has removed it.
    AfterWait,
}

/// A task that has evaluated something for less time than this doesn't keep others waiting for its commit.
const SHORT_EVALUATION: Duration = Duration::from_micros(100);

impl Evaluations {
    fn shard_of(&self, query: &Query) -> &EvaluationShard {
        &self.shards[FxBuild.hash_one(query) as usize >> 7 & 31]
    }

    /// Enters `query` for `task`, unless another task has entered it. Then waits for that one, if `may_wait` and the wait closes
    /// no ring.
    fn enter(&self, query: Query, task: u64, may_wait: impl FnOnce() -> bool) -> Entered {
        let shard = self.shard_of(&query);
        let mut table = shard.table.lock();
        let Some(found) = table.get(&query) else {
            let evaluation = Evaluation {
                task,
                is_awaited: false,
                awaited_until: None,
            };
            table.insert(query, evaluation);
            return Entered::First;
        };
        let other = found.task;
        let is_over = |it: &Evaluation| it.awaited_until.is_some_and(|it| it <= Instant::now());
        if other == task || is_over(found) || !may_wait() || !self.may_wait(task, other) {
            return Entered::AsWell;
        }
        // The other task may enter the query again before this thread wakes up.
        let entered = loop {
            let Some(found) = table.get_mut(&query).filter(|it| it.task == other) else {
                break Entered::AfterWait;
            };
            found.is_awaited = true;
            let Some(until) = found.awaited_until else {
                shard.has_changed.wait_guarded(&mut table);
                continue;
            };
            let left = until.saturating_duration_since(Instant::now()).as_nanos();
            if left == 0 {
                break Entered::AsWell;
            }
            let left = u64::try_from(left).unwrap_or(u64::MAX);
            let _ = shard.has_changed.timed_wait_guarded(&mut table, left);
        };
        drop(table);
        self.waiting.lock().remove(&task);
        entered
    }

    /// The evaluation of `query`, which `task` has entered, has ended. It took `took`.
    fn note_end(&self, query: &Query, task: u64, took: Duration) {
        let shard = self.shard_of(query);
        let mut table = shard.table.lock();
        if let Some(found) = table.get_mut(query).filter(|it| it.task == task) {
            found.awaited_until = Some(Instant::now() + took);
            if found.is_awaited {
                drop(table);
                shard.has_changed.notify_all();
            }
        }
    }

    /// Notes that `task` waits for `other`, unless that one waits for `task`, if only by way of others.
    fn may_wait(&self, task: u64, other: u64) -> bool {
        let mut waiting = self.waiting.lock();
        let mut last = other;
        while let Some(&next) = waiting.get(&last) {
            if next == task {
                return false;
            }
            last = next;
        }
        waiting.insert(task, other);
        true
    }

    /// Removes what `task` has entered.
    fn remove(&self, query: &Query, task: u64) {
        let shard = self.shard_of(query);
        let mut table = shard.table.lock();
        if table.get(query).is_some_and(|it| it.task == task)
            && let Some(removed) = table.remove(query)
            && removed.is_awaited
        {
            drop(table);
            shard.has_changed.notify_all();
        }
    }
}

/// The result of `Program::claim_variances`.
pub(super) enum VarianceClaim<'s> {
    /// The variances are already shared, possibly after a wait.
    Known(&'s [u8]),
    /// The caller has the claim. It measures, and then calls `Program::share_variances`.
    Mine,
    /// The caller measures, without a claim.
    Unclaimed,
}

/// Why a claim ends without a result.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum NotShared {
    /// The measurement reported a diagnostic, which a thread that takes the shared result wouldn't report. Every other
    /// thread's measurement would end the same way.
    Diagnostic,
    /// The measurement may have used something that can make this task's commit invalid.
    Notes,
    /// The result depends on a query that was in progress in this task, or was cut short.
    Open,
}

impl<'s> Program<'s> {
    /// So far: commits, the entries that they stored, the nanoseconds that all tasks together held the mutex of
    /// `Checker::commit` and waited for it, how many of the entries are under nodes and symbols, and how many of those a
    /// task other than the one that stored them has found (`count_entries_found`), how many of the commits slept
    /// in front of the mutex, and of the commits that held it for longer than a millisecond their number, their
    /// nanoseconds and the entries that they stored.
    pub fn commit_totals(&self) -> [u64; 10] {
        self.commits.totals()
    }

    /// For a log. The tasks that begin from now on mark each entry under a node or a symbol that they find and another
    /// task's commit stored, and count the marks they are the first to set. A mark changes no lookup.
    pub fn count_entries_found(&self, counts: bool) {
        self.commits.count_entries_found(counts);
    }

    /// See `Claims`. The caller is about to start an outermost measurement of `sym`'s variances. It isn't measuring
    /// yet, so it has no claim. `may_claim` is true if its result has a chance of being shared. It neither waits nor claims once
    /// `is_pointless`.
    pub(super) fn claim_variances(
        &self,
        sym: Sym,
        may_claim: bool,
        is_pointless: &dyn Fn() -> bool,
    ) -> VarianceClaim<'s> {
        let claims = &self.commits.claims;
        let mut table = claims.table.lock();
        loop {
            let shared = self.serial_variances.lock().get(&sym).copied();
            if let Some(variances) = shared {
                return VarianceClaim::Known(variances);
            }
            match table.get(&sym).map(|claim| claim.state) {
                _ if is_pointless() => return VarianceClaim::Unclaimed,
                Some(ClaimState::GivenUp) => return VarianceClaim::Unclaimed,
                Some(ClaimState::Taken) => {}
                Some(ClaimState::Free) | None if !may_claim => return VarianceClaim::Unclaimed,
                Some(ClaimState::Free) | None => {
                    table.entry(sym).or_default().state = ClaimState::Taken;
                    return VarianceClaim::Mine;
                }
            }
            claims.has_changed.wait_guarded(&mut table);
        }
    }

    /// See `Claims`. Call when an outermost measurement ends.
    /// - `measured` is what it stored. `may_share` means nothing in it depends on the task that measured it, so it's
    ///   shared.
    /// - `claimed` is the symbol the caller has claimed, with the reason it isn't shared, if any.
    ///
    /// Returns the variances that the caller keeps using even though `serial_variances` doesn't have them. Either
    /// there's a different value, registered in the meantime by a task that entered a cycle elsewhere, or there's none
    /// and this one may not be shared. Nothing has compared them with what other tasks use, so the caller notes them
    /// for its next commit.
    pub(super) fn share_variances(
        &self,
        measured: &[(Sym, &'s [u8])],
        may_share: bool,
        claimed: Option<(Sym, Option<NotShared>)>,
    ) -> Vec<(Sym, &'s [u8])> {
        let mut not_registered = Vec::new();
        if measured.is_empty() && claimed.is_none() {
            return not_registered;
        }
        let claims = &self.commits.claims;
        let mut table = claims.table.lock();
        {
            let mut serial = self.serial_variances.lock();
            // If another task has measured one of them differently, those that depend on it are different too.
            let conflicts =
                |&(sym, own): &(Sym, &[u8])| serial.get(&sym).is_some_and(|it| *it != own);
            let may_share = may_share && !measured.iter().any(conflicts);
            for &(sym, variances) in measured {
                match serial.get(&sym) {
                    Some(&first) if first == variances => {}
                    None if may_share => {
                        serial.insert(sym, variances);
                    }
                    _ => not_registered.push((sym, variances)),
                }
            }
        }
        match claimed {
            None => {}
            Some((sym, None)) => {
                table.remove(&sym);
            }
            Some((sym, Some(reason))) => {
                let claim = table.entry(sym).or_default();
                claim.failures = claim.failures.saturating_add(1);
                // Give one more thread a chance.
                claim.state = match claim.failures >= 2 || reason == NotShared::Diagnostic {
                    true => ClaimState::GivenUp,
                    false => ClaimState::Free,
                };
            }
        }
        drop(table);
        claims.has_changed.notify_all();
        not_registered
    }

    /// `file` isn't checked for good before the last round. See `Contenders`.
    pub fn note_left_to_last_round(&self, file: FileId) {
        let _undecided = self.commits.undecided.lock();
        let rank = self.files.rank_of_file(file);
        (self.commits.first_of_last_round).fetch_min(rank, Ordering::Relaxed);
        self.commits.contenders_have_changed.notify_all();
    }

    /// Every file before `file` is checked for good. See `Contenders`.
    pub fn note_first_unchecked(&self, file: FileId) {
        self.commits.undecided.lock().first_unchecked = self.files.rank_of_file(file);
        self.commits.contenders_have_changed.notify_all();
    }

    /// A task is going to check `file` and report its type errors. Call before any task begins.
    pub fn set_check_pending(&self, file: FileId) {
        if let Some(word) = self.commits.pending_checks.get(file.idx() / 32) {
            word.fetch_or(1 << (file.0 % 32), Ordering::Relaxed);
        }
    }

    /// `file` is checked for good.
    fn clear_check_pending(&self, file: FileId) {
        if let Some(word) = self.commits.pending_checks.get(file.idx() / 32) {
            word.fetch_and(!(1 << (file.0 % 32)), Ordering::Release);
        }
    }

    pub(super) fn is_check_pending(&self, file: FileId) -> bool {
        let word = self.commits.pending_checks.get(file.idx() / 32);
        word.is_some_and(|it| it.load(Ordering::Acquire) >> (file.0 % 32) & 1 != 0)
    }

    /// Returns the number of the last commit that has finished storing.
    pub fn last_commit(&self) -> u32 {
        self.commits.numbers.stored.load(Ordering::Acquire)
    }

    /// True if a commit numbered `after + 1..=last` resolved a cycle that contains one of `members`. See
    /// `Checker::take_unresolved_cycle`.
    pub fn is_cycle_resolved(&self, members: &[u64], after: u32, last: u32) -> bool {
        // A commit up to `last` has stored everything, so it has announced itself here if it resolved a cycle.
        let newest = self.commits.numbers.with_a_cycle.load(Ordering::Acquire);
        if members.is_empty() || newest <= after {
            return false;
        }
        let cycle_commits = self.commits.cycle_commits.lock();
        let from = cycle_commits.partition_point(|ring| ring.number <= after);
        let mut since = cycle_commits[from..]
            .iter()
            .take_while(|ring| ring.number <= last);
        since.any(|ring| {
            let mut members = members.iter();
            members.any(|member| ring.members.binary_search(member).is_ok())
        })
    }

    /// True if the variances the task has noted contradict an earlier commit, so that this commit must be discarded.
    /// They're compared with every earlier commit. A task only notes variances it computed itself, which it only does
    /// if it found none. They stay noted, because the task keeps using them.
    ///
    /// What depends on where a cycle was entered and no earlier commit has noted is noted by the first task in program
    /// order, not by the first to finish, so it doesn't depend on the threads.
    fn is_invalid(&self, task: &Task<'s>) -> bool {
        if task.order_dependent_variances.is_empty() {
            return false;
        }
        let serial = self.serial_variances.lock();
        let mut noted = task.order_dependent_variances.iter();
        noted.any(|it| match serial.get(&it.sym) {
            Some(first) => it.conflicts_with(first),
            None => it.depends_on_entry && !task.decides_variances(),
        })
    }

    /// The symbols whose variances the task has noted and no commit has, and another file decides.
    fn undecided_variances(&self, task: &Task<'s>) -> Vec<Sym> {
        let serial = self.serial_variances.lock();
        let noted = task.order_dependent_variances.iter();
        let noted = noted.filter(|it| it.depends_on_entry).map(|it| it.sym);
        noted.filter(|sym| !serial.contains_key(sym)).collect()
    }

    /// True if the variances of all of `undecided` are known to every task by now. Removes those that are.
    pub fn are_variances_decided(&self, undecided: &mut Vec<Sym>) -> bool {
        let serial = self.serial_variances.lock();
        undecided.retain(|sym| !serial.contains_key(sym));
        undecided.is_empty()
    }

    /// Call once `task`'s commit is known to be valid. Later commits are compared with what the task noted.
    fn register_notes(&self, task: &Task<'s>) {
        if task.order_dependent_variances.is_empty() {
            return;
        }
        let mut serial = self.serial_variances.lock();
        for it in &task.order_dependent_variances {
            serial.entry(it.sym).or_insert(it.variances);
        }
    }
}

/// Where a task is when it commits.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum CommitPoint {
    /// Between two statements of the file that is being checked.
    WithinFile,
    /// No file is being checked.
    BetweenFiles,
}

impl<'s> Checker<'_, 's> {
    /// Call right after `begin_task`. Makes the task commit while it runs and see other tasks' commits. `is_alone`
    /// means no other task runs, as in the last round.
    pub fn see_commits(&mut self, is_alone: bool) {
        let files = self.p.files.modules.len();
        let view = self.p.commits.view(files);
        // When it's alone there's no reader, so nothing is published immediately. And at a limit it has to store, and
        // later replace, the same entries as tsgo.
        let immediate_tables = match is_alone {
            true => 0,
            false => self.p.commits.immediate_tables,
        };
        self.task.see_commits(view, is_alone, immediate_tables);
    }

    /// Call right after `begin_task`, for a task that commits nothing and only lives inside another one, until
    /// `end_probe`. It sees other tasks' commits.
    pub(super) fn begin_probe(&mut self) {
        let files = self.p.files.modules.len();
        self.task.see_commits(self.p.commits.view(files), false, 0);
    }

    /// Call where what `check_file` reports in `file` depends on which of its nodes the checks of earlier files have
    /// evaluated. The task is discarded unless it finds all of that and nothing that a later file's check has evaluated.
    pub(super) fn discard_task_unless_it_sees_earlier_visits(&mut self, file: FileId) {
        if let Some(view) = self.task.view()
            && view.hide_commits_of_later_files(file)
        {
            self.task.discard_until_recheck();
        }
        self.discard_task_unless_first();
    }

    /// Call where the check of a file only reports something if it's evaluated at that point. A task that finds a result that
    /// follows from it has no reason to evaluate it, and the checks of earlier files may have left such a result.
    pub(super) fn keep_until_checked(&self) {
        self.task.commit_only_between_files();
        self.discard_task_unless_first();
    }

    /// True if `file`'s check has ended and isn't discarded.
    #[inline]
    pub(super) fn is_checked_for_good(&self, file: FileId) -> bool {
        let word = self.p.commits.checked.get(file.idx() / 32);
        word.is_some_and(|word| word.load(Ordering::Acquire) >> (file.0 % 32) & 1 != 0)
    }

    /// The nodes of `file` that only the checks of later files have deferred, and that the check of an earlier file would have,
    /// if it hadn't found what those stored. That check is of a file in the import cycle of `file`, ended after the later one
    /// had committed, and began before such entries were hidden.
    #[inline(never)]
    pub(super) fn nodes_of_later_visits_found_earlier(&self, file: FileId) -> Vec<ExprId> {
        let noted = self.p.nodes_deferred_by_later_files.lock();
        let (Some(noted), Some(view)) = (noted.get(&file), self.task.view()) else {
            return Vec::new();
        };
        let files = self.files();
        let component = files.components.of_file.get(file.idx());
        let component = component.and_then(|&at| files.components.all.get(at as usize));
        let rank = files.rank_of_file(file);
        let is_closed = files.module(file).is_closed();
        let near = component.map_or(&[][..], |component| component.files);
        let is_near = |other: u32| near.iter().any(|&it| files.rank_of_file(it) == other);
        let may_reach = |other: u32| other < rank && (!is_closed || is_near(other));
        let numbers = view.numbers;
        let hidden_since = numbers.hidden_since.lock().get(&file.0).copied();
        let (ranks, began) = (numbers.ranks.lock(), numbers.began.lock());
        let seen = ranks.len().min(view.snapshot_of(file) as usize + 1);
        let is_reached = |at: usize| {
            may_reach(ranks[at]) && hidden_since.is_none_or(|hidden| began[at] <= hidden)
        };
        let first = noted.values().map(|&commit| commit as usize + 1).min();
        let mut later = first.unwrap_or(seen)..seen;
        let Some(last) = later.rfind(|&at| is_reached(at)) else {
            return Vec::new();
        };
        let found = noted.iter().filter(|it| (*it.1 as usize) < last);
        found.map(|it| *it.0).collect()
    }

    /// True if no task can report another error in a type of `file`, which only `file` and the files that import it can
    /// reach: the importers come after it in program order, unless they import each other.
    pub(super) fn is_reported_for_good(&self, file: FileId) -> bool {
        let files = self.files();
        let component = files.components.of_file.get(file.idx());
        let component = component.and_then(|&at| files.components.all.get(at as usize));
        let is_final = |it: FileId| {
            let word = self.p.commits.checked.get(it.idx() / 32);
            word.is_some_and(|word| word.load(Ordering::Acquire) >> (it.0 % 32) & 1 != 0)
                || !self.reports_semantic_errors(it)
        };
        let rank = files.rank_of_file(file);
        files.module(file).is_closed()
            && component.is_some_and(|component| {
                let up_to_file = component.files.iter();
                let mut up_to_file = up_to_file.take_while(|&&it| files.rank_of_file(it) <= rank);
                up_to_file.all(|&it| is_final(it))
            })
    }

    /// See `Task::discard_until_imports_are_checked`.
    pub fn waits_for_imports(&self) -> bool {
        self.task.waits_for_imports()
    }

    /// For a task that sees commits, returns a greater number than last time if a commit may have added to the tables
    /// in between. A memo that caches something because an entry was absent is only valid while this number stays the
    /// same. An entry that another task computed in a cycle can give a different answer than its absence did.
    pub(super) fn state_of_commits(&self) -> u64 {
        self.task.view().map_or(0, View::state)
    }

    /// Returns the number of the newest commit that resolves a cycle, as far as this task sees commits.
    pub(super) fn newest_commit_with_a_cycle(&self) -> u64 {
        let newest = |view: &View| view.numbers.with_a_cycle.load(Ordering::Acquire);
        self.task.view().map_or(0, |view| u64::from(newest(view)))
    }

    /// Call between two statements or two deferred nodes of the task's own walk.
    #[inline]
    pub(super) fn idle_between_statements(&mut self) {
        if self.task.commits()
            && self.stack.is_empty()
            && self.contextual.is_empty()
            && self.inference_contexts.is_empty()
            && !self.in_variance_computation
        {
            self.on_idle();
        }
    }

    /// True if the task has logged enough keys to commit. The last round's task never has, because no other task runs
    /// that could read its entries, and a published entry can't be replaced. A comparison that overflows caches
    /// failures, and typescript-go replaces them when a later statement repeats one of those comparisons to report an
    /// error.
    fn is_commit_due(&self) -> bool {
        self.task.commits()
            && self.task.buffer().logged() >= KEYS_PER_COMMIT
            && !self.task.is_trusted()
    }

    /// Call when nothing in progress has looked at a table or is about to store in one.
    fn on_idle(&mut self) {
        self.discard_if_missed_cycle_member();
        // A commit here would store the members of a cycle that are in other files, and withhold those in this one.
        let is_awaited = self.is_evaluation_awaited();
        if (self.is_commit_due() || (is_awaited || self.is_ahead) && !self.task.is_trusted())
            && !self.task.was_discarded()
            && !self.task.has_resolved_a_cycle()
            && !self.task.commits_after_file_only()
            && !self.task.commits_only_between_files()
        {
            cold_path();
            self.commit(CommitPoint::WithinFile);
        } else if let Some(view) = self.task.view() {
            view.forget();
        }
        self.task.note_idle();
        self.end_evaluations();
    }

    /// Call when the task is idle. Discards the task if it missed a member of a cycle that some commit has. Such a task
    /// hits the other members, which doesn't close a cycle and isn't what any entry point produces. There are two signs
    /// of a miss:
    /// - The task has stored, since it was last idle, under a key that the commit has. A task that misses a member
    ///   evaluates it and stores it. See `Task::overlaps_a_cycle_commit`.
    /// - The commit has a key in the file the task is visiting, which doesn't change during the visit.
    #[inline]
    fn discard_if_missed_cycle_member(&self) {
        let Some(view) = self.task.view() else {
            return;
        };
        let newest = view.numbers.with_a_cycle.load(Ordering::Acquire);
        let (last_idle_commit, compared) =
            (view.last_idle_commit.get(), view.compared_with_pinned.get());
        if newest <= last_idle_commit.min(compared) {
            return;
        }
        self.discard_if_missed_member_of_cycles_up_to(view, newest);
    }

    #[cold]
    #[inline(never)]
    fn discard_if_missed_member_of_cycles_up_to(&self, view: &View<'s>, newest: u32) {
        let (last_idle_commit, compared) =
            (view.last_idle_commit.get(), view.compared_with_pinned.get());
        // Copied because `identities_of` borrows the task's buffer again.
        let (record_keys, node_keys) = self.task.logged_since_idle();
        let (record_keys, node_keys) = (record_keys.to_vec(), node_keys.to_vec());
        let record_keys = match record_keys.is_empty() {
            true => Vec::new(),
            false => identities_of(&tables_of(self.p), &self.task, &record_keys),
        };
        let (record_keys, node_keys) = (with_hashes(record_keys), with_hashes(node_keys));
        let cycle_commits = self.p.commits.cycle_commits.lock();
        let from =
            cycle_commits.partition_point(|ring| ring.number <= last_idle_commit.min(compared));
        let is_of_later_file = |commit: u32| {
            let rank = self.p.commits.rank_of(commit);
            (self.task.file).is_some_and(|file| rank > Some(self.p.files.rank_of_file(file)))
        };
        let has_missed = cycle_commits[from..].iter().any(|ring| {
            ring.number > compared
                && ring.files.binary_search(&view.pinned.get()).is_ok()
                && !is_of_later_file(ring.number)
                || ring.number > last_idle_commit
                    && (ring.record_keys.contain_any(&record_keys)
                        || ring.node_keys.contain_any(&node_keys))
        });
        view.compared_with_pinned.set(compared.max(newest));
        if has_missed && !self.task.was_discarded() {
            // That cycle is already committed, so the file can be rechecked right away.
            drop(self.task.take_cycle_members());
            (self.task).discard_until_recheck();
        }
    }

    /// Discards the task the way an invalid commit does. Call it after `check_file`.
    pub fn discard_until_recheck(&self) {
        self.task.discard_until_recheck();
    }

    /// True if the task is discarded. Its files will be rechecked, and nothing it computes from now on is kept.
    pub fn was_discarded(&self) -> bool {
        self.task.was_discarded()
    }

    /// How often the task has come around a cycle whose results depend on where it's entered.
    pub fn closed_cycle_count(&self) -> u32 {
        self.task.closed_cycle_count()
    }

    /// How many queries the task has listed as members of those cycles.
    #[cfg(any(test, feature = "test_support"))]
    pub fn cycle_members_added(&self) -> u64 {
        self.task.cycle_members_added()
    }

    /// A commit with a cycle discards the task if it lists one of the keys that the task has logged since it was idle.
    pub fn most_logged_between_idle_moments(&self) -> usize {
        self.task.most_logged_between_idle_moments()
    }

    /// True if the task was discarded because of a cycle or an invalid commit, not a limit. Its files can be rechecked
    /// before the last round.
    pub fn can_recheck_early(&self) -> bool {
        self.task.can_recheck_early()
    }

    /// True if the visit of the last file measured variances that it didn't share because another file decides them. See
    /// `Task::decides_variances`.
    pub fn has_unshared_variances(&self) -> bool {
        self.task.has_unshared_variances()
    }

    /// Returns the symbols whose variances got this task discarded, because it measured them in a cycle before the first
    /// file in program order did. A recheck measures them again as long as `Program::are_variances_decided` is false.
    pub fn take_undecided_variances(&mut self) -> Vec<Sym> {
        std::mem::take(&mut self.undecided_variances)
    }

    fn as_contender(&self) -> Contender {
        let rank = self.task.file.map(|file| self.files().rank_of_file(file));
        Contender {
            rank: rank.unwrap_or(u32::MAX),
            task: self.task.number(),
        }
    }

    /// True if the task may wait to find out whether it decides variances. See `Contenders`.
    pub(super) fn may_contend(&self) -> bool {
        self.awaits_evaluations
            && self.as_contender().rank < self.p.commits.first_of_last_round.load(Ordering::Relaxed)
            && !self.is_ahead
            && !self.is_asked_in_any_order()
            && self.task.order_dependent_variances.is_empty()
    }

    /// The variances of `symbols` depend on where their cycle is entered. See `Contenders`.
    pub(super) fn note_undecided_variances(&self, symbols: impl Iterator<Item = Sym>) {
        let own = self.as_contender();
        let mut undecided = self.p.commits.undecided.lock();
        for sym in symbols {
            let earliest = undecided.earliest.entry(sym).or_insert(own);
            if own.rank < earliest.rank {
                *earliest = own;
                self.p.commits.contenders_have_changed.notify_all();
            }
        }
    }

    /// True if another task has found that the variances of `sym` are undecided, and this one won't decide them.
    pub(super) fn is_decided_by_another_task(&self, sym: Sym) -> bool {
        let own = self.as_contender();
        let earliest = self.p.commits.undecided.lock().earliest.get(&sym).copied();
        earliest.is_some_and(|it| !self.may_contend() || it.task != own.task && it.rank <= own.rank)
    }

    /// Call when a measurement has ended that depends on where it was entered. Waits for the earlier files, and returns true if the
    /// task would have measured the same had it begun after them. See `Contenders`.
    #[cold]
    pub(super) fn turns_out_to_be_first(&self) -> bool {
        let (Some(view), Some(file)) = (self.task.view(), self.task.file) else {
            return false;
        };
        let (commits, own) = (&self.p.commits, self.as_contender());
        // A wait takes one thread. A second measurement takes all that have nothing else left to do.
        let until = Instant::now() + self.measurement_began.elapsed() * 2;
        let measured = || self.variances_measured.iter();
        // The task of an earlier file may be waiting for one of them.
        for OwnEvaluation { query, .. } in &self.evaluations {
            commits.evaluations.remove(query, own.task);
        }
        let mut undecided = commits.undecided.lock();
        while undecided.first_unchecked != own.rank {
            let mut others = measured().filter_map(|it| undecided.earliest.get(&it.0));
            let left = until.saturating_duration_since(Instant::now()).as_nanos() as u64;
            if left == 0 || !self.may_contend() || others.any(|it| it.rank < own.rank) {
                return false;
            }
            let _ = (commits.contenders_have_changed).timed_wait_guarded(&mut undecided, left);
        }
        drop(undecided);
        // The nodes that an earlier file's check defers in this one are checked first, as are those that it would have deferred
        // if a later file's check hadn't (`nodes_of_later_visits_found_earlier`).
        if commits.last_to_defer_nodes[file.idx()].load(Ordering::Relaxed) > view.began.get()
            || (self.p.nodes_deferred_by_later_files.lock()).contains_key(&file)
        {
            return false;
        }
        measured().all(|&(sym, variances)| {
            let shared = self.p.serial_variances.lock().get(&sym).copied();
            shared.is_none_or(|it| {
                it == variances && !self.p.variances_of_cycles.lock().contains_key(&sym)
            })
        })
    }

    /// Returns hashes of the queries in the cycle that got this task discarded. Empty if that cycle is already committed.
    pub fn take_unresolved_cycle(&self) -> Vec<u64> {
        self.task.take_cycle_members()
    }

    /// Computes, each from nothing, an instantiation halfway up each chain that was refused for its depth since the last call, so
    /// that the chain ends there when it is asked for again. A chain is let go after the 1,000 steps that tsgo allows a recursion
    /// that costs no depth (`too_many_tail_calls`), a file after the 5,000,000 instantiations that it allows a statement.
    pub fn compute_refused_instantiations(&mut self) -> RefusedInstantiations {
        let refused = std::mem::take(&mut self.refused_instantiations);
        if refused.is_empty() {
            return RefusedInstantiations::None;
        }
        let mut is_listed = crate::util::FxHashSet::default();
        let mut chains: Vec<Vec<_>> = refused
            .into_iter()
            .filter(|it| !self.refused_instantiations_tried.contains(it) && is_listed.insert(*it))
            .map(|it| vec![it])
            .collect();
        // An entry stands 50 instantiations below the one before it, and a step costs two: the alias and its branch.
        const MOST_ENTRIES_OF_A_CHAIN: usize = 1000 * 2 / (100 / 2);
        let mut has_computed = false;
        while !chains.is_empty() && self.instantiations_spent_on_refused < 5_000_000 {
            for pending in &mut chains {
                let Some(&(ty, mapper)) = pending.last() else {
                    continue;
                };
                self.instantiations_up_to_a_limit.clear();
                self.mapped_constraints_up_to_a_limit.clear();
                self.members_up_to_a_limit.clear();
                self.property_types_up_to_a_limit.clear();
                let hits = self.instantiation_limit_hits;
                self.instantiate(ty, mapper);
                self.instantiations_spent_on_refused += u64::from(self.instantiation_count);
                let deeper = std::mem::take(&mut self.refused_instantiations);
                let is_computed = self.instantiation_limit_hits == hits;
                let listed = pending.len();
                if !is_computed {
                    pending.extend(deeper.into_iter().filter(|it| {
                        !self.refused_instantiations_tried.contains(it) && is_listed.insert(*it)
                    }));
                }
                if pending.len() == listed {
                    pending.pop();
                    self.refused_instantiations_tried.insert((ty, mapper));
                    has_computed |= is_computed;
                } else if pending.len() > MOST_ENTRIES_OF_A_CHAIN {
                    self.refused_instantiations_tried.extend(pending.drain(..));
                }
            }
            chains.retain(|pending| !pending.is_empty());
        }
        self.refused_instantiations_tried
            .extend(chains.into_iter().flatten());
        self.instantiations_up_to_a_limit.clear();
        self.mapped_constraints_up_to_a_limit.clear();
        self.members_up_to_a_limit.clear();
        self.property_types_up_to_a_limit.clear();
        match has_computed {
            true => RefusedInstantiations::Computed,
            false => RefusedInstantiations::StillRefused,
        }
    }

    /// While it is set, a chain that is refused for its depth reports nothing and nothing in progress is stored.
    pub fn leave_depth_limit_unreported(&mut self, leaves: bool) {
        self.leaves_depth_limit_unreported = leaves;
        self.refused_instantiations.clear();
        debug_assert!(self.instantiation_chain.is_empty());
    }

    /// Call before the first visit of a file.
    pub fn allow_refused_instantiations_of_next_file(&mut self) {
        self.instantiations_spent_on_refused = 0;
    }

    pub fn leaves_depth_limit_unreported(&self) -> bool {
        self.leaves_depth_limit_unreported
    }

    pub fn record_cycles_entered(&mut self, records: bool) {
        self.records_cycles_entered.set(records);
        self.cycles_entered.get_mut().clear();
    }

    pub fn take_cycles_entered(&mut self) -> CyclesEntered {
        CyclesEntered(std::mem::take(self.cycles_entered.get_mut()))
    }

    pub fn enter_cycles_again(&mut self, cycles: &CyclesEntered) {
        debug_assert!(self.stack.is_empty());
        for &entry in &cycles.0 {
            let has_tree = |file: FileId| {
                let files = self.files();
                !files.module(file).is_leaf()
                    || files.bound(file).symbols.len() > 0
                    || !files.hir(file).stmts.is_empty()
            };
            if !entry.file_that_names_it().is_some_and(has_tree) {
                continue;
            }
            match entry {
                Query::Expr(file, e) | Query::ExprInFlowLoop(file, e) => {
                    self.type_of_expr(file, e);
                }
                Query::Call(file, call) => {
                    self.resolved_signature(file, call);
                }
                Query::Symbol(sym) => {
                    self.type_of_symbol(sym);
                }
                Query::Declared(sym) => {
                    self.declared_type(sym);
                }
                Query::Return(file, func) | Query::ReturnAtFirstLook(file, func) => {
                    self.return_type_of_fn(file, func);
                }
                Query::Pat(file, pat) | Query::ParameterSymbol(file, pat) => {
                    self.type_of_pat(file, pat);
                }
                Query::LiteralProp(file, prop) => {
                    self.type_of_literal_prop(file, prop);
                }
                Query::TypeNode(file, node) | Query::WriteType(file, node) => {
                    self.type_from_node(file, node);
                }
                Query::Enum(file, member) => {
                    self.enum_member_value(file, member);
                }
                Query::Bases(sym) => {
                    self.base_types(sym);
                }
                Query::BaseConstructor(class) => {
                    self.base_constructor_type_of_class(class);
                }
                Query::Variances(sym) => {
                    self.variances_of(sym);
                }
                Query::AliasTarget(_)
                | Query::InitializerIsUndefined(..)
                | Query::ReturnOfSignature(_)
                | Query::Shape(_)
                | Query::Properties(_)
                | Query::Constraint(_)
                | Query::InferredConstraint(_)
                | Query::MappedProp(..)
                | Query::Cond(..)
                | Query::TypeArguments(_)
                | Query::Comparison(..) => {}
            }
            self.take_ran_out_of_stack();
        }
    }

    /// Call before `check_file`.
    pub fn set_precedence(&self, precedence: Precedence) {
        self.task.set_precedence(precedence);
    }

    /// Call after `set_precedence`. See `Task::decides_variances`.
    pub fn set_first_in_round(&self, is_first: bool) {
        self.task.set_first_in_round(is_first);
    }

    /// Call after `check_file` and any later queries about the file. `is_last` means the task ends with this file.
    ///
    /// Returns true if the file is checked for good. Otherwise the task is discarded and the file has to be rechecked. A
    /// commit follows every file, so a discarded task never takes an earlier file with it. The exception is the last
    /// round's task.
    pub fn commit_after_file(&mut self, is_last: bool) -> bool {
        self.discard_if_missed_cycle_member();
        if let Some(file) = self.task.file
            && !self.bound(file).resolved_on_demand.is_empty()
        {
            self.task.resolve_with_next_commit(end_of_check(file));
        }
        // The last round's task commits once, when it ends. See `is_commit_due`. It's never discarded.
        let commits_later = self.task.is_trusted() && !is_last && !self.task.was_discarded();
        let is_kept = commits_later || self.commit(CommitPoint::BetweenFiles);
        // Before the file counts as checked: the task that is first after it reads it.
        if is_kept && !commits_later {
            self.publish_exporting_modules();
        }
        self.end_evaluations();
        if is_kept && let Some(file) = self.task.file {
            self.p.clear_check_pending(file);
            if let Some(word) = self.p.commits.checked.get(file.idx() / 32) {
                word.fetch_or(1 << (file.0 % 32), Ordering::Release);
            }
        }
        is_kept
    }

    /// Call before `commit_after_file` if every other file is checked for good and nothing asks for a type afterwards.
    pub fn leave_entries_unpublished(&mut self) {
        self.discard_if_missed_cycle_member();
        if !self.task.was_discarded() && self.p.declarations_left.lock().is_empty() {
            self.task.buffer().take_log();
            self.task.take_logged_at_cycles();
            self.withheld_until_the_file_ends.clear();
        }
    }

    /// See the top of this file. Nothing may be in progress in the task.
    /// Returns true if the task continues, that is, if it isn't discarded.
    fn commit(&mut self, point: CommitPoint) -> bool {
        let p = self.p;
        if let Some(view) = self.task.view() {
            p.commits.note_entries_found(view);
        }
        let Some([immediate_diagnostics, mut reported]) = self.take_diagnostics_for_commit(point)
        else {
            if let Some(view) = self.task.view() {
                view.forget();
            }
            return !self.task.was_discarded();
        };
        if !immediate_diagnostics.is_empty() {
            p.publish_reported(self.task.number(), immediate_diagnostics);
        }
        if self.task.was_discarded() {
            return false;
        }
        let ranks = self.task.uncommitted_files.iter();
        let rank = ranks
            .map(|&file| p.files.rank_of_file(file))
            .max()
            .unwrap_or(0);
        let at_cycles = self.task.take_logged_at_cycles();
        let mut log = self.task.buffer().take_log();
        let tables = tables_of(p);
        let ring = (!at_cycles.is_empty()).then(|| {
            let (mut record_keys, mut node_keys) = (Vec::new(), Vec::new());
            for [from, to] in &at_cycles {
                let logged = log.record_keys.get(from[0]..to[0]).unwrap_or(&[]);
                record_keys.extend(identities_of(&tables, &self.task, logged));
                node_keys.extend_from_slice(log.node_keys.get(from[1]..to[1]).unwrap_or(&[]));
            }
            let mut files: Vec<u32> = node_keys.iter().map(|key| key[1]).collect();
            files.shared_sort_unstable();
            files.dedup();
            CycleCommit {
                number: 0,
                record_keys: SortedKeys::new(record_keys),
                node_keys: SortedKeys::new(node_keys),
                files,
                members: self.task.take_cycle_members(),
            }
        });
        self.note_checked_in_log(&log);
        self.withhold_until_the_file_ends(&mut log, point);
        if self.hides_from_earlier_files {
            // A library file refers to no module.
            let modules = &p.files.modules;
            let is_lib = |file: u32| modules.get(file as usize).is_some_and(|it| it.is_lib());
            let files = log.node_keys.iter().map(|key| key[1]);
            let files = files.filter(|&file| !is_lib(file)).map(FileId);
            self.files_with_errors.extend(files);
        }
        let deferred =
            (log.node_keys.iter()).filter(|key| key[0] == const { slot_of("deferred_nodes") });
        let mut with_deferred_nodes: Vec<u32> = deferred.map(|key| key[1]).collect();
        with_deferred_nodes.dedup();
        let prepared = Commits::prepare(&tables, &self.task, &log);
        let asked = Instant::now();
        let mut committing = p.commits.committing.lock();
        let entered = Instant::now();
        let waited = entered.duration_since(asked);
        let is_invalid =
            !self.task.is_trusted() && self.task.view().is_some() && p.is_invalid(&self.task);
        if is_invalid {
            self.undecided_variances = p.undecided_variances(&self.task);
            let held = entered.elapsed();
            drop(committing);
            p.commits.note_commit([0; 2], waited, held);
            (self.task).discard_until_recheck();
            return false;
        }
        let number = *committing + 1;
        *committing = number;
        // Set before the commit stores, so a task that sees this commit also sees these.
        self.work_at_last_error = 0;
        for file in self.files_with_errors.drain() {
            if let Some(first) = p.commits.first_with_error.get(file.idx()) {
                // `View::hide_since_last_commit` writes it too, outside the mutex.
                let _ = first.compare_exchange(0, number, Ordering::Relaxed, Ordering::Relaxed);
            }
        }
        for &file in &with_deferred_nodes {
            if let Some(last) = p.commits.last_to_defer_nodes.get(file as usize) {
                last.store(number, Ordering::Relaxed);
            }
        }
        if !self.errors_met_in_later_files.is_empty() {
            p.note_errors_met_in_later_files(&mut self.errors_met_in_later_files);
        }
        if !self.unions_awaited.is_empty() {
            p.note_unions_awaited(&mut self.unions_awaited);
        }
        if !self.encounters.is_empty() {
            p.encounters.lock().append(&mut self.encounters);
        }
        if !self.imports_referenced_in_later_files.is_empty() {
            let mut referenced = p.imports_referenced_before.lock();
            referenced.extend(self.imports_referenced_in_later_files.drain());
        }
        if !self.nodes_deferred_in_earlier_files.is_empty() {
            let mut noted = p.nodes_deferred_by_later_files.lock();
            for (file, e) in self.nodes_deferred_in_earlier_files.drain() {
                let first = noted.entry(file).or_default().entry(e).or_insert(number);
                *first = number.min(*first);
            }
        }
        p.commits.numbers.ranks.lock().push(rank);
        let began = self.task.view().map_or(0, |view| view.began.get());
        p.commits.numbers.began.lock().push(began);
        p.commits
            .announce_cycles(ring, number, || p.register_notes(&self.task));
        let task = &self.task;
        // Which of two tasks reports under a query is decided by the order of their commits.
        if !reported.is_empty() {
            p.drop_diagnostics_of_losers(&mut reported, |commit| {
                task.view().is_some_and(|view| view.is_own(commit))
            });
            p.publish_reported(task.number(), reported);
        }
        let stored = (p.commits).store(&tables, task, &prepared, number);
        let held = entered.elapsed();
        drop(committing);
        p.commits.note_commit(stored, waited, held);
        if let Some(view) = task.view() {
            view.has_committed(number);
        }
        task.resume_writing_immediately();
        task.buffer().recycle_log(log);
        task.buffer().recycle_prepared(prepared.entries);
        self.has_uncommitted_measurement_cycle = false;
        self.variances_awaiting_commit.get_mut().clear();
        true
    }

    /// Entries the task stored under the nodes and symbols of a file it visited wait for the commit that follows the
    /// file. If the task is discarded before that, another task rechecks the file and has to evaluate the same things
    /// again. Evaluating an expression also leaves notes for the later passes over the file, like
    /// `unresolved_identifiers`, and a task that hits a cached entry doesn't leave them.
    fn withhold_until_the_file_ends(&mut self, log: &mut Log, point: CommitPoint) {
        let withheld = &mut self.withheld_until_the_file_ends;
        if point == CommitPoint::BetweenFiles {
            log.node_keys.append(withheld);
            self.task.uncommitted_files.clear();
            return;
        }
        let uncommitted = &self.task.uncommitted_files;
        let (mut last_file, mut is_uncommitted) = (NO_FILE, false);
        log.node_keys.retain(|&entry| {
            if entry[1] != last_file {
                last_file = entry[1];
                is_uncommitted = uncommitted.contains(&FileId(last_file));
            }
            if is_uncommitted {
                withheld.push(entry);
            }
            !is_uncommitted
        });
    }

    /// Ends a task that `see_commits` was called for, after its last `commit_after_file`, on its own thread.
    pub fn end_task_after_commits(&mut self) {
        self.end_evaluations();
        self.task.end(self.p)
    }
}

impl Checker<'_, '_> {
    /// Whether the visit waits for what other tasks evaluate, and they for what it does. See `Evaluations`. Only for a task that
    /// other threads don't wait for, unless they can wait for it to end.
    pub fn wait_for_evaluations(&mut self, waits: bool) {
        // The last statement may have evaluated what another task waits for. That one looks for it as soon as the evaluation is
        // removed.
        if !waits && self.is_evaluation_awaited() {
            self.idle_between_statements();
        }
        self.end_evaluations();
        self.awaits_evaluations = waits;
    }

    /// Like `wait_for_evaluations(false)`, but other tasks keep waiting for `commit_after_file`, which publishes the result.
    pub fn stop_waiting_before_commit(&mut self) {
        debug_assert!(self.evaluations.iter().all(|it| it.has_ended));
        if self.task.was_discarded() {
            self.end_evaluations();
        }
        self.awaits_evaluations = false;
    }

    /// Infers and commits the type of a top-level declaration that a check in progress is likely to ask for. To other tasks this is
    /// a visit that commits between statements and is then discarded. It's never first, so it decides no cycle.
    ///
    /// Returns false if the task can commit no more, and has to end.
    pub fn infer_ahead(&mut self, sym: Sym) -> bool {
        use crate::bind::{Decl, PatParent};
        use crate::hir::ExprKind;
        self.instantiation_count = 0;
        match *self.files().symbol(sym).decls {
            [Decl::Fn(func)] => _ = self.return_type_of_fn(sym.file, func),
            [Decl::Class(_)] => _ = self.base_types(sym),
            [Decl::Alias(_)] => _ = self.declared_type(sym),
            [Decl::Var(pat), ..] | [_, Decl::Var(pat)] => {
                self.type_of_symbol(sym);
                // The type of `const f = () => ..` leaves the return type for later, and that's where the work is.
                let hir = self.hir(sym.file);
                if let PatParent::Var(it) = self.bound(sym.file).pat_parent[pat.idx()]
                    && hir[it].ty.is_none()
                    && hir[it].init.is_some()
                    && let ExprKind::Fn(func) = hir[hir[it].init].kind
                    && hir[func].ret.is_none()
                {
                    self.return_type_of_fn(sym.file, func);
                }
            }
            _ => {}
        }
        if self.ran_out_of_stack()
            || self.task.commits_after_file_only()
            || self.task.commits_only_between_files()
        {
            self.task.discard();
        }
        self.idle_between_statements();
        !self.task.was_discarded()
    }

    /// The round doesn't wait for a call of `infer_ahead` whose result nothing will ask for.
    #[inline]
    pub(super) fn discard_if_no_longer_ahead(&self) {
        if self.is_ahead && !self.p.infers_ahead.load(Ordering::Relaxed) {
            self.task.discard();
        }
    }

    /// For what must only happen if a check really gets there. Returns true if the task is one of `infer_ahead`.
    pub(super) fn discard_if_ahead(&self) -> bool {
        if self.is_ahead {
            self.task.discard();
        }
        self.is_ahead
    }

    /// Call where the task has found no result of `query`, which is about `file`, and is about to evaluate it. Returns true if
    /// it has waited for another task that did: then the result may be there.
    #[cold]
    #[inline(never)]
    pub(super) fn waits_for_evaluation(&mut self, query: Query, file: FileId) -> bool {
        self.discard_if_no_longer_ahead();
        if self.task.file == Some(file) || self.in_variance_computation || self.task.was_discarded()
        {
            return false;
        }
        // What's in progress there must not find its own result.
        let is_about_file = |it: &Query| it.file_that_names_it() == Some(file);
        let may_wait = || !self.stack.iter().any(is_about_file);
        // As after a wait that has ended before it began.
        if self.p.infers_ahead.load(Ordering::Relaxed)
            && may_wait()
            && let Some(view) = self.task.view()
        {
            view.see_newest(file);
            let (p, task) = (self.p, &self.task);
            let is_known = match query {
                Query::Symbol(sym) => p.symbol_types.get(task, &sym).is_some(),
                Query::Return(file, func) => p.fn_return_types.get(task, &(file, func)).is_some(),
                _ => false,
            };
            if is_known {
                return true;
            }
        }
        let evaluations = &self.p.commits.evaluations;
        let began = Instant::now();
        let entered = evaluations.enter(query, self.task.number(), may_wait);
        if let Entered::First = entered {
            self.evaluations.push(OwnEvaluation {
                query,
                began,
                waited: self.waited_for_evaluations,
                has_ended: false,
            });
            return false;
        }
        self.waited_for_evaluations += began.elapsed();
        let Entered::AfterWait = entered else {
            return false;
        };
        if let Some(view) = self.task.view() {
            view.see_newest(file);
        }
        true
    }

    /// Call when the evaluation has ended before which `evaluations` had this length. The task may not have entered it.
    #[inline]
    pub(super) fn evaluated(&mut self, length: usize) {
        if length < self.evaluations.len() {
            self.note_end_of_evaluation(length);
        }
    }

    /// `at`: in `evaluations`. It may have ended before.
    #[cold]
    #[inline(never)]
    fn note_end_of_evaluation(&mut self, at: usize) {
        let own = &mut self.evaluations[at];
        if own.has_ended {
            return;
        }
        own.has_ended = true;
        // Another task wouldn't have waited.
        let waited = self.waited_for_evaluations - own.waited;
        let took = own.began.elapsed().saturating_sub(waited);
        let evaluations = &self.p.commits.evaluations;
        if took < SHORT_EVALUATION {
            evaluations.remove(&own.query, self.task.number());
            self.evaluations.remove(at);
        } else {
            evaluations.note_end(&own.query, self.task.number(), took);
        }
    }

    /// Whether another task waits for the next commit of this one.
    #[inline]
    fn is_evaluation_awaited(&self) -> bool {
        let evaluations = &self.p.commits.evaluations;
        self.evaluations.iter().any(|OwnEvaluation { query, .. }| {
            let table = evaluations.shard_of(query).table.lock();
            table.get(query).is_some_and(|it| it.is_awaited)
        })
    }

    #[inline]
    fn end_evaluations(&mut self) {
        for OwnEvaluation { query, .. } in self.evaluations.drain(..) {
            (self.p.commits.evaluations).remove(&query, self.task.number());
        }
    }
}

impl<'p, 's> Checker<'p, 's> {
    /// Drops the checker, except for what another one can reuse. It's a lot of code, and whatever drops one where it goes out of
    /// scope has a copy.
    #[inline(never)]
    fn take_apart(self: Box<Self>) -> Box<Spare<'s>> {
        Box::new(Spare {
            task: self.task,
            task_facts: self.task_facts,
            simplified: self.simplified,
            reduced_unions: self.reduced_unions,
            links: self.links,
            signature_links: self.signature_links,
            widened_types: self.widened_types,
            apparent_types_of_intersections: self.apparent_types_of_intersections,
            aot_answers: self.aot_answers,
            spare_of_probes: self.spare_of_probes,
        })
    }

    /// Drops the checker.
    pub fn end(self: Box<Self>) {
        drop(self.take_apart());
    }

    /// Drops the checker after `end_task_after_commits`. Returns what `Program::checker_reusing` can reuse.
    pub fn into_spare(self: Box<Self>) -> Box<Spare<'s>> {
        let mut spare = self.take_apart();
        spare.task_facts.clear();
        spare.simplified.iter_mut().for_each(|map| map.clear());
        spare.reduced_unions.clear();
        spare.links.clear();
        spare.signature_links.clear();
        spare.widened_types.clear();
        spare.apparent_types_of_intersections.clear();
        spare.aot_answers.clear();
        spare
    }

    /// Ends a task that `begin_probe` was called for and drops the checker, like `into_spare`.
    pub(super) fn end_probe(mut self: Box<Self>) -> Box<Spare<'s>> {
        self.task.end(self.p);
        self.into_spare()
    }
}

#[derive(Clone, Default)]
pub struct CyclesEntered(Vec<Query>);

impl CyclesEntered {
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn append(&mut self, mut later: CyclesEntered) {
        self.0.append(&mut later.0);
    }

    pub fn retain_within_reach_of(&mut self, files: &Files<'_>, visited: &[FileId]) {
        let is_reached = files.reached_from(visited.to_vec());
        self.0.retain(|entry| {
            let file = entry.file_that_names_it();
            file.is_some_and(|file| is_reached[file.idx()] || !files.module(file).is_closed())
        });
    }
}

/// `Checker::compute_refused_instantiations`
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum RefusedInstantiations {
    None,
    Computed,
    StillRefused,
}

#[cfg(test)]
mod tests {
    use super::{
        Commits, CycleCommit, Entered, Evaluations, KeyFilter, Query, SortedKeys, with_hashes,
    };
    use crate::bind::SymbolId;
    use crate::program::{FileId, Sym};
    use crate::session::Session;
    use std::sync::atomic::Ordering;
    use std::time::Duration;

    #[test]
    fn cycles_are_announced_before_variances_are_registered() {
        let session = Session::new();
        let commits = Commits::new_in(session.arena());
        let view = commits.view(1);
        assert!(!view.overlaps_a_cycle_commit());
        let ring = CycleCommit {
            number: 0,
            record_keys: SortedKeys::new(Vec::new()),
            node_keys: SortedKeys::new(Vec::new()),
            files: Vec::new(),
            members: Vec::new(),
        };
        let mut are_registered = false;
        commits.announce_cycles(Some(ring), 1, || {
            assert!(view.overlaps_a_cycle_commit());
            are_registered = true;
        });
        assert!(are_registered);
        assert_eq!(commits.numbers.begun.load(Ordering::Acquire), 0);
        assert_eq!(commits.cycle_commits.lock()[0].number, 1);
    }

    /// Each task enters the same few queries in another order. Some it removes at once, and may enter them again before the
    /// tasks that waited for them wake up.
    #[test]
    #[cfg_attr(miri, ignore)]
    fn every_wait_for_an_evaluation_ends() {
        let evaluations = &Evaluations::default();
        let visit = |task: u64, random: &mut u64| {
            let mut entered = Vec::new();
            for _ in 0..12 {
                *random = random.wrapping_mul(6364136223846793005).wrapping_add(1);
                let id = SymbolId((*random >> 40) as u32 % 5);
                let query = Query::Declared(Sym {
                    file: FileId(0),
                    id,
                });
                if let Entered::First = evaluations.enter(query, task, || true) {
                    match *random >> 50 & 3 {
                        0 => entered.push(query),
                        1 => {
                            evaluations.note_end(&query, task, Duration::from_micros(20));
                            entered.push(query);
                        }
                        _ => evaluations.remove(&query, task),
                    }
                }
            }
            for query in entered {
                evaluations.remove(&query, task);
            }
        };
        std::thread::scope(|scope| {
            for thread in 0..8 {
                scope.spawn(move || {
                    let mut random = thread;
                    for round in 0..2000 {
                        visit(round << 32 | thread, &mut random);
                    }
                });
            }
        });
        assert!(evaluations.waiting.lock().is_empty());
    }

    #[test]
    fn a_wait_ends_though_the_statement_goes_on() {
        let evaluations = &Evaluations::default();
        let query = Query::Declared(Sym {
            file: FileId(0),
            id: SymbolId(0),
        });
        assert!(matches!(
            evaluations.enter(query, 1, || true),
            Entered::First
        ));
        std::thread::scope(|scope| {
            scope.spawn(|| {
                let entered = evaluations.enter(query, 2, || true);
                assert!(matches!(entered, Entered::AsWell));
            });
            while evaluations.waiting.lock().is_empty() {
                std::thread::yield_now();
            }
            evaluations.note_end(&query, 1, Duration::from_millis(2));
        });
        assert!(matches!(
            evaluations.enter(query, 3, || true),
            Entered::AsWell
        ));
    }

    #[test]
    fn a_task_waits_for_none_that_waits_for_it() {
        let evaluations = Evaluations::default();
        assert!(evaluations.may_wait(1, 2));
        assert!(evaluations.may_wait(2, 3));
        assert!(!evaluations.may_wait(3, 1));
        assert!(!evaluations.may_wait(2, 1));
        assert!(evaluations.may_wait(4, 1));
        evaluations.waiting.lock().remove(&2);
        assert!(evaluations.may_wait(3, 1));
    }

    #[test]
    fn sorted_keys_find_members() {
        const KEYS: u32 = if cfg!(miri) { 100 } else { 1000 };
        let held: Vec<(u32, u64)> = (0..KEYS).map(|at| (at % 7, u64::from(at) * 3)).collect();
        let keys = SortedKeys::new(held.clone());
        for key in with_hashes(held) {
            assert!(keys.contain_any(&[key]));
        }
        let absent: Vec<(u32, u64)> = (0..KEYS)
            .map(|at| (at % 7, u64::from(at) * 3 + 1))
            .collect();
        assert!(!keys.contain_any(&with_hashes(absent)));
        let none: SortedKeys<[u32; 3]> = SortedKeys::new(Vec::new());
        assert!(!none.contain_any(&with_hashes(vec![[0, 1, 2]])));
    }

    #[test]
    fn filter_rejects_absent_keys() {
        const KEYS: usize = if cfg!(miri) { 512 } else { 4096 };
        let hashes =
            |from: u32| (from..from + KEYS as u32).map(|at| KeyFilter::hash(&[at % 9, at, 1]));
        let filter = KeyFilter::new(KEYS, hashes(0));
        assert!(hashes(0).all(|hash| filter.may_hold(hash)));
        let accepted = hashes(100_000).filter(|&hash| filter.may_hold(hash));
        assert!(accepted.count() < KEYS / 16);
    }
}
