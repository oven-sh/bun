//! Which files a change can give other errors, and which files their check can look into.

use super::state::{
    DECLARES_GLOBALS, Edge, File, HAS_INCLUDE_PROBLEMS, IS_CHECKED, IS_PENDING, NO_FILE,
    SEARCHES_PROGRAM, SHARES_ERRORS,
};
use bun_sema::program::surface::{
    Detail, EVERYTHING, GLOBAL, NO_PART, Name, STAR, Surface, Use, hash_of, hash_of_bytes,
    mark_reachable,
};
use bun_sema::util::{FxHashMap, FxHashSet, SharedSort};

/// What has changed about a file, for those that import it. It only grows.
#[derive(Clone, Default, PartialEq)]
struct Change {
    is_total: bool,
    /// Sorted.
    exports: Vec<Name>,
    /// `Surface::names`
    has_other_names: bool,
    /// `Surface::ignoring_this`, if there are `exports`.
    ignoring_this: Vec<Name>,
}

impl Change {
    fn reaches(&self, imported: Name) -> bool {
        self.is_total
            || match imported {
                EVERYTHING | STAR => !self.exports.is_empty(),
                name => self.exports.binary_search(&name).is_ok(),
            }
    }
}

/// A file that has changed, or that imports one with a `Change`.
struct Reached {
    surface: Surface,
    /// `Surface::uses`, reversed.
    users: Vec<Use>,
    /// By part.
    is_changed: Vec<bool>,
}

impl Reached {
    fn new(file: &File) -> Box<Reached> {
        let surface = file.surface();
        let reversed = |it: &Use| Use {
            from: it.to,
            to: it.from,
        };
        let mut users: Vec<Use> = surface.uses.iter().map(reversed).collect();
        users.shared_sort_unstable();
        Box::new(Reached {
            is_changed: vec![false; surface.parts.len()],
            surface,
            users,
        })
    }

    fn compare_with(&mut self, old: &Surface, change: &mut Change) {
        let new = &self.surface;
        // The same text means something else if a name in it has gained or lost a declaration.
        let used_by_parts = |surface: &Surface| {
            let mut used = vec![0u64; surface.parts.len()];
            for it in &surface.uses {
                used[it.from as usize] ^= hash_of(&surface.parts[it.to as usize]);
            }
            used
        };
        let (old_used, new_used) = (used_by_parts(old), used_by_parts(new));
        let old_parts: FxHashMap<u64, usize> = old.parts.iter().copied().zip(0..).collect();
        for (part, hash) in new.parts.iter().enumerate() {
            let same = old_parts.get(hash);
            self.is_changed[part] = same.is_none_or(|&same| old_used[same] != new_used[part]);
        }
        // Overloads, and the members of a union, are in the order of their declarations.
        let is_in_order = new
            .parts
            .iter()
            .filter_map(|it| old_parts.get(it))
            .is_sorted();
        change.is_total |= !is_in_order || new.detail != Detail::Parts || new.frame != old.frame;
        change.has_other_names = new.names != old.names;
        let exports = |surface: &Surface| -> FxHashSet<(Name, u64)> {
            let exports = surface.exports.iter();
            exports
                .map(|it| (it.name, surface.parts[it.part as usize]))
                .collect()
        };
        let (old, new) = (exports(old), exports(new));
        (change.exports).extend(old.symmetric_difference(&new).map(|it| it.0));
    }

    /// `specifier` resolves to a module with the change `theirs`. Returns whether the file uses what has changed.
    fn import(&mut self, specifier: Name, theirs: &Change, own: &mut Change) -> bool {
        let is_implied = specifier == EVERYTHING || self.surface.detail == Detail::Opaque;
        let mut is_used = theirs.is_total || is_implied && theirs.reaches(EVERYTHING);
        for import in with_key(&self.surface.imports, specifier, |it| it.specifier) {
            let is_reached = theirs.reaches(import.name);
            is_used |= is_reached;
            if import.name == STAR {
                own.is_total |= theirs.is_total;
                own.exports.extend(&theirs.exports);
            } else if is_reached && import.part != NO_PART {
                self.is_changed[import.part as usize] = true;
            }
        }
        for call in with_key(&self.surface.calls, specifier, |it| it.specifier) {
            self.is_changed[call.part as usize] |= theirs.reaches(EVERYTHING)
                && theirs.ignoring_this.binary_search(&call.name).is_err();
        }
        own.is_total |= is_used && (is_implied || self.surface.detail != Detail::Parts);
        is_used
    }

    fn spread(&mut self, change: &mut Change) {
        mark_reachable(&self.users, &mut self.is_changed);
        let exports = self.surface.exports.iter();
        let changed = exports.filter(|it| self.is_changed[it.part as usize]);
        change.exports.extend(changed.map(|it| it.name));
        change.exports.shared_sort_unstable();
        change.exports.dedup();
        change.is_total |= change.exports.binary_search(&STAR).is_ok();
        if !change.exports.is_empty() {
            change.ignoring_this.clone_from(&self.surface.ignoring_this);
        }
    }
}

/// `list` is sorted by `key_of`.
fn with_key<T>(list: &[T], key: Name, key_of: impl Fn(&T) -> Name) -> &[T] {
    let list = &list[list.partition_point(|it| key_of(it) < key)..];
    &list[..list.partition_point(|it| key_of(it) == key)]
}

/// `collectAllAffectedFiles`, by index in `new`. `None`: all of them.
/// `in_old`: the index in `old` of each of `new`. `has_other_inputs`: something other than the text of a source file has changed.
pub(super) fn affected_files(
    old: &[File],
    new: &[File],
    in_old: &[u32],
    has_other_inputs: bool,
) -> Option<Vec<bool>> {
    // `globalFileOrderChanged`, `handleFileDelete`, `handleGlobalScopeChange`
    let old_globals = (0..old.len() as u32).filter(|&it| old[it as usize].has(DECLARES_GLOBALS));
    let new_globals = (0..new.len()).filter(|&it| new[it].has(DECLARES_GLOBALS));
    if !old_globals.eq(new_globals.map(|it| in_old[it])) {
        return None;
    }
    let count =
        |has: fn(&File) -> bool| [old, new].map(|files| files.iter().filter(|it| has(it)).count());
    let is_one_gone = |has| matches!(count(has), [before, now] if now < before);
    if is_one_gone(|it| it.facts.reported_once != 0) {
        return None;
    }
    let is_reordered = !in_old.iter().filter(|&&it| it != NO_FILE).is_sorted();
    let mut has_other_structure =
        has_other_inputs || !in_old.iter().copied().eq(0..old.len() as u32);
    let mut edited: FxHashSet<u64> = FxHashSet::default();
    let mut is_affected = vec![false; new.len()];
    let mut changes = vec![Change::default(); new.len()];
    let mut reached: Vec<Option<Box<Reached>>> = new.iter().map(|_| None).collect();
    let total = Change {
        is_total: true,
        ..Default::default()
    };
    for (index, file) in new.iter().enumerate() {
        // The files that import a new one have an edge with another target.
        let Some(before) = old.get(in_old[index] as usize) else {
            is_affected[index] = true;
            continue;
        };
        let (change, reached) = (&mut changes[index], &mut reached[index]);
        change.is_total = file.facts.format != before.facts.format;
        if file.facts.text != before.facts.text {
            let (reached, surface) = (reached.insert(Reached::new(file)), before.surface());
            reached.compare_with(&surface, change);
            has_other_structure |= reached.surface.aliases != surface.aliases;
            edited.insert(hash_of_bytes(&file.path));
        }
        let was = |it: &Edge| (it.specifier, it.target);
        let is = |it: &Edge| (it.specifier, in_old[it.target as usize]);
        if !file.edges.iter().map(is).eq(before.edges.iter().map(was)) {
            let reached = reached.get_or_insert_with(|| Reached::new(file));
            for edge in file.edges.iter().chain(before.edges.iter()) {
                let [now, then] = [file, before]
                    .map(|it| with_key(&it.edges, edge.specifier, |it| it.specifier).iter());
                if !now.map(is).eq(then.map(was)) {
                    reached.import(edge.specifier, &total, change);
                }
            }
        }
        if let Some(reached) = reached {
            reached.spread(change);
        }
        has_other_structure |= file.facts.links != before.facts.links;
        is_affected[index] = reached.is_some()
            || change.is_total
            || file.facts.links != before.facts.links
            || file.has(IS_CHECKED) != before.has(IS_CHECKED)
            || file.has(HAS_INCLUDE_PROBLEMS) != before.has(HAS_INCLUDE_PROBLEMS)
            || before.has(IS_PENDING);
    }

    let is_global =
        |index: usize, change: &Change| new[index].has(DECLARES_GLOBALS) && change.reaches(GLOBAL);
    if changes.iter().enumerate().any(|it| is_global(it.0, it.1)) {
        return None;
    }
    // A file comes after its imports, so only import cycles take more than one sweep.
    let has_changed = |it: &Change| usize::from(*it != Change::default());
    let mut changed_at: Vec<usize> = changes.iter().map(has_changed).collect();
    let mut visited_at = vec![0; new.len()];
    let (mut clock, mut swept_at) = (changed_at.iter().copied().max().unwrap_or(0), 0);
    while std::mem::replace(&mut swept_at, clock) != clock {
        for (index, file) in new.iter().enumerate() {
            let since = std::mem::replace(&mut visited_at[index], clock);
            let is_news = |it: &&Edge| changed_at[it.target as usize] > since;
            if !file.edges.iter().any(|it| is_news(&it)) {
                continue;
            }
            let reached = reached[index].get_or_insert_with(|| Reached::new(file));
            let mut change = changes[index].clone();
            for edge in file.edges.iter().filter(is_news) {
                let theirs = &changes[edge.target as usize];
                is_affected[index] |= reached.import(edge.specifier, theirs, &mut change);
            }
            // The error about a missing export suggests one of the module's other names.
            is_affected[index] |= file.has_diagnostics();
            reached.spread(&mut change);
            if is_global(index, &change) {
                return None;
            }
            if change != changes[index] {
                clock += 1;
                (changes[index], changed_at[index]) = (change, clock);
            }
        }
    }

    for (is_affected, file) in is_affected.iter_mut().zip(new) {
        *is_affected |= has_other_structure && file.has(SEARCHES_PROGRAM | HAS_INCLUDE_PROBLEMS)
            // A message prints the members of a union in the order of their files.
            || is_reordered && file.has_diagnostics()
            || file.results.related.iter().any(|it| edited.contains(it));
    }
    let sharing = || (0..new.len()).filter(|&it| new[it].has(SHARES_ERRORS));
    if is_reordered
        || is_one_gone(|it| it.has(SHARES_ERRORS))
        || sharing().any(|it| is_affected[it])
    {
        sharing().for_each(|it| is_affected[it] = true);
    }
    Some(is_affected)
}

/// How much of a file a check can look into.
#[derive(Copy, Clone, PartialEq, PartialOrd)]
pub(super) enum Need {
    Nothing,
    /// A file that's loaded imports it, so it's in the program, but empty.
    Name,
    /// Its imports give a file that's looked into its place in the program.
    Imports,
    Globals,
    Exports,
    All,
}

pub(super) fn needs(files: &[File], is_affected: &[bool]) -> Vec<Need> {
    let mut needs = vec![Need::Nothing; files.len()];
    let mut pending: Vec<(u32, Need)> = Vec::new();
    for ((index, file), &is_affected) in (0..).zip(files).zip(is_affected) {
        pending.extend(file.has(DECLARES_GLOBALS).then_some((index, Need::Globals)));
        pending.extend(is_affected.then_some((index, Need::All)));
    }
    while let Some((index, need)) = pending.pop() {
        let Some(known) = needs.get_mut(index as usize).filter(|it| **it < need) else {
            continue;
        };
        *known = need;
        let file = &files[index as usize];
        if need == Need::Name {
            continue;
        }
        if file.facts.first_importer != NO_FILE {
            pending.push((file.facts.first_importer, Need::Imports));
        }
        pending.extend(file.redirects.iter().map(|&it| (it, Need::Imports)));
        if need == Need::Imports {
            pending.extend(file.edges.iter().map(|it| (it.target, Need::Name)));
            continue;
        }
        let surface = file.surface();
        let mut is_seen = vec![need != Need::Globals; surface.parts.len()];
        if need == Need::Globals {
            for it in with_key(&surface.exports, GLOBAL, |it| it.name) {
                is_seen[it.part as usize] = true;
            }
            mark_reachable(&surface.uses, &mut is_seen);
        }
        for edge in file.edges.iter() {
            let imports = with_key(&surface.imports, edge.specifier, |it| it.specifier);
            let is_followed = need == Need::All
                || surface.detail != Detail::Parts
                || edge.specifier == EVERYTHING
                || (imports.iter()).any(|it| is_seen.get(it.part as usize) == Some(&true));
            pending.push((
                edge.target,
                if is_followed {
                    Need::Exports
                } else {
                    Need::Name
                },
            ));
        }
    }
    // `only_checked_file` has to be as in the whole program.
    let checked = || (0..files.len()).filter(|&it| files[it].has(IS_CHECKED));
    if checked().filter(|&it| needs[it] != Need::Nothing).count() == 1
        && let Some(another) = checked().rfind(|&it| needs[it] == Need::Nothing)
    {
        needs[another] = Need::Name;
    }
    needs
}
