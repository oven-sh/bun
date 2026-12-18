//! Which files a change can give other errors, and which files their check can look into.

use super::state::{
    DECLARES_GLOBALS, Edge, File, HAS_INCLUDE_PROBLEMS, HAS_QUALIFIERS, IS_CHECKED, IS_PENDING,
    NO_FILE, SEARCHES_PROGRAM, SHARES_ERRORS,
};
use bun_sema::program::surface::{
    Detail, EVERYTHING, GLOBAL, Import, MEMBERS, NO_PART, Name, STAR, Surface, Use, hash_of,
    hash_of_bytes, mark_reachable,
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
            let is_reached = theirs.reaches(EVERYTHING)
                && theirs.ignoring_this.binary_search(&call.name).is_err();
            is_used |= is_reached;
            if is_reached && call.part != NO_PART {
                self.is_changed[call.part as usize] = true;
            }
        }
        own.is_total |= is_used && (is_implied || self.surface.detail != Detail::Parts);
        is_used
    }

    /// Whether all that the file imports from `specifier` are names that `module` itself exports.
    fn finds_imports_in(&self, specifier: Name, module: &Surface) -> bool {
        let imports = with_key(&self.surface.imports, specifier, |it| it.specifier);
        let is_found = |it: &Import| !with_key(&module.exports, it.name, |it| it.name).is_empty();
        !imports.is_empty() && imports.iter().all(is_found)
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
pub(super) fn with_key<T>(list: &[T], key: Name, key_of: impl Fn(&T) -> Name) -> &[T] {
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
    if old.iter().chain(new).any(|it| it.has(HAS_QUALIFIERS)) {
        return None;
    }
    // `globalFileOrderChanged`, `handleFileDelete`, `handleGlobalScopeChange`
    let old_globals = (0..old.len() as u32).filter(|&it| old[it as usize].has(DECLARES_GLOBALS));
    let new_globals = (0..new.len()).filter(|&it| new[it].has(DECLARES_GLOBALS));
    if !old_globals.eq(new_globals.map(|it| in_old[it])) {
        return None;
    }
    let count =
        |has: fn(&File) -> bool| [old, new].map(|files| files.iter().filter(|it| has(it)).count());
    let is_one_gone = |has| matches!(count(has), [before, now] if now < before);
    if is_one_gone(|it| it.facts.reported_once != 0 || !it.results.encounters.is_empty()) {
        return None;
    }
    // The order of the files decides that of the members of unions, so it can change any type.
    if !in_old.iter().filter(|&&it| it != NO_FILE).is_sorted() {
        return None;
    }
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
        let was = |it: &Edge| (it.specifier, it.mode, it.target);
        let is = |it: &Edge| (it.specifier, it.mode, in_old[it.target as usize]);
        if !file.edges.iter().map(is).eq(before.edges.iter().map(was)) {
            // The links that a specifier leads through give other files a way to name the module.
            has_other_structure = true;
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
            let mut own = reached[index].take().unwrap_or_else(|| Reached::new(file));
            let mut change = changes[index].clone();
            for edge in file.edges.iter().filter(is_news) {
                let theirs = &changes[edge.target as usize];
                is_affected[index] |= own.import(edge.specifier, theirs, &mut change);
                // The error about a missing export suggests one of the module's other names.
                is_affected[index] |= file.has_diagnostics()
                    && !(reached[edge.target as usize].as_ref())
                        .is_some_and(|it| own.finds_imports_in(edge.specifier, &it.surface));
            }
            reached[index].insert(own).spread(&mut change);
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
            || file.results.related.iter().any(|it| edited.contains(it));
    }
    let sharing = || (0..new.len()).filter(|&it| new[it].has(SHARES_ERRORS));
    if is_one_gone(|it| it.has(SHARES_ERRORS)) || sharing().any(|it| is_affected[it]) {
        sharing().for_each(|it| is_affected[it] = true);
    }
    Some(is_affected)
}

/// How much of a file a check can look into.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Need {
    Nothing,
    /// A file that's loaded imports it, so it's in the program, but empty.
    Name,
    /// It gives files that are looked into their place in the program, and has nothing but references to them.
    Place,
    /// Like `Place`, but it takes its real imports.
    Imports,
    Globals,
    Exports,
    All,
}

/// What a check can ask of a file.
#[derive(Copy, Clone)]
enum Demand {
    File(Need),
    Export(Name),
    /// `Surface::calls`
    Call(Name),
    Part(u32),
}

/// A file that a check can look into.
struct Seen {
    /// With `imports` and `calls` sorted by part.
    surface: Surface,
    /// By part.
    is_seen: Vec<bool>,
    exports: FxHashSet<Name>,
}

impl Seen {
    fn new(file: &File) -> Box<Seen> {
        let mut surface = file.surface();
        for list in [&mut surface.imports, &mut surface.calls] {
            list.shared_sort_unstable_by_key(|it| it.part);
        }
        let is_seen = vec![false; surface.parts.len()];
        Box::new(Seen {
            surface,
            is_seen,
            exports: FxHashSet::default(),
        })
    }

    /// Adds what follows from `demand`. `before`: the file's need until now.
    fn follow(
        &mut self,
        file: &File,
        index: u32,
        before: Need,
        demand: Demand,
        pending: &mut Vec<(u32, Demand)>,
    ) {
        let surface = &self.surface;
        let of_module = |specifier: Name, demand: Demand| {
            let edges = with_key(&file.edges, specifier, |it| it.specifier).iter();
            edges.map(move |it| (it.target, demand))
        };
        let exports = |name: Name| with_key(&surface.exports, name, |it| it.name).iter();
        let part = |part: u32| (index, Demand::Part(part));
        let of_stars = |demand: Demand| {
            let stars =
                exports(STAR).flat_map(|it| with_key(&surface.imports, it.part, |it| it.part));
            stars.flat_map(move |it| of_module(it.specifier, demand))
        };
        let imported = |it: &Import| of_module(it.specifier, Demand::Export(it.name));
        let called = |it: &Import| of_module(it.specifier, Demand::Call(it.name));
        let everything = Demand::Export(EVERYTHING);
        if before < Need::Globals {
            let has_names = surface.detail == Detail::Parts
                || surface.detail == Detail::Imports && matches!(demand, Demand::File(Need::All));
            let whole = file
                .edges
                .iter()
                .filter(|it| !has_names || it.specifier == EVERYTHING);
            pending.extend(whole.map(|it| (it.target, everything)));
            pending.extend(exports(GLOBAL).map(|it| part(it.part)));
        }
        // A search for a name, or for a way to name a symbol, resolves every export.
        if before < Need::Exports && demand.need() >= Need::Exports {
            pending.extend(surface.exported_aliases.iter().copied().map(part));
            pending.extend(of_stars(Demand::File(Need::Exports)));
        }
        match demand {
            Demand::File(Need::All) => {
                pending.extend(
                    file.edges
                        .iter()
                        .map(|it| (it.target, Demand::File(Need::Exports))),
                );
                pending.extend(surface.imports.iter().flat_map(imported));
            }
            Demand::Call(name) if surface.ignoring_this.binary_search(&name).is_err() => {
                pending.push((index, everything));
            }
            // The error about a missing member can print all the others.
            Demand::Export(EVERYTHING | STAR | MEMBERS) if self.exports.insert(EVERYTHING) => {
                pending.extend(surface.exports.iter().map(|it| part(it.part)));
            }
            Demand::Export(name) => {
                pending.extend(exports(name).map(|it| part(it.part)));
                if exports(STAR).len() != 0 && self.exports.insert(name) {
                    pending.extend(of_stars(demand));
                }
            }
            Demand::Part(at) if !std::mem::replace(&mut self.is_seen[at as usize], true) => {
                pending.extend(
                    with_key(&surface.uses, at, |it| it.from)
                        .iter()
                        .map(|it| part(it.to)),
                );
                pending.extend(
                    with_key(&surface.imports, at, |it| it.part)
                        .iter()
                        .flat_map(imported),
                );
                pending.extend(
                    with_key(&surface.calls, at, |it| it.part)
                        .iter()
                        .flat_map(called),
                );
            }
            Demand::File(_) | Demand::Call(_) | Demand::Part(_) => {}
        }
    }
}

impl Demand {
    fn need(self) -> Need {
        match self {
            Demand::File(need) => need,
            Demand::Export(_) | Demand::Call(_) => Need::Exports,
            Demand::Part(_) => Need::Globals,
        }
    }
}

/// `can_be_referenced`: a `/// <reference path>` loads that file as an import does.
pub(super) fn needs(
    files: &[File],
    is_affected: &[bool],
    can_be_referenced: &dyn Fn(usize) -> bool,
) -> Vec<Need> {
    let mut needs = vec![Need::Nothing; files.len()];
    let mut seen: Vec<Option<Box<Seen>>> = files.iter().map(|_| None).collect();
    let mut pending: Vec<(u32, Demand)> = Vec::new();
    for ((index, file), &is_affected) in (0..).zip(files).zip(is_affected) {
        pending.extend(
            file.has(DECLARES_GLOBALS)
                .then_some((index, Demand::File(Need::Globals))),
        );
        pending.extend(is_affected.then_some((index, Demand::File(Need::All))));
    }
    while let Some((index, demand)) = pending.pop() {
        let (at, need) = (index as usize, demand.need());
        let Some(file) = files.get(at) else {
            continue;
        };
        let before = needs[at];
        needs[at] = before.max(need);
        let has_become = |level: Need| before < level && level <= need;
        if has_become(Need::Place) {
            let need = if can_be_referenced(at) {
                Need::Place
            } else {
                Need::Imports
            };
            pending.push((file.facts.first_importer, Demand::File(need)));
        }
        if has_become(Need::Imports) {
            pending.extend(
                file.redirects
                    .iter()
                    .map(|&it| (it, Demand::File(Need::Imports))),
            );
            pending.extend(
                file.edges
                    .iter()
                    .map(|it| (it.target, Demand::File(Need::Name))),
            );
        }
        if need >= Need::Globals {
            let seen = seen[at].get_or_insert_with(|| Seen::new(file));
            seen.follow(file, index, before, demand, &mut pending);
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
