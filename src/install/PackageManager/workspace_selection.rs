use std::borrow::Cow;
use std::collections::VecDeque;

use bstr::BStr;
use bun_collections::{DynamicBitSet, HashMap, IdVec, index_sort};
use bun_core::{Global, Output, UnwrapOrOom as _, strings};
use bun_glob::Prepared;
use bun_paths::{MAX_PATH_BYTES, Path, from_portable, to_portable};

use crate::Position;
use crate::bun_fs::FileSystem;
use crate::dependency::{Behavior, linked_folder};
use crate::lockfile::Lockfile;
use crate::lockfile::package::PackageColumns as _;
use crate::resolution::{Kind as ResolutionKind, Tag as ResolutionTag};
use crate::{OptionalPackageID, PackageID, PackageNameHash};

pub struct Candidate<'a> {
    pub name: &'a [u8],
    pub abs_posix_dir: &'a [u8],
    pub is_root: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum RootSelection {
    Implicit,
    ExplicitOnly,
}

pub struct Selection {
    pub selected: DynamicBitSet,
    pub unmatched_patterns: Vec<usize>,
}

pub struct LockfileSelection {
    pub ids: Vec<PackageID>,
    pub unmatched_patterns: Vec<usize>,
}

/// Importers a filtered add/remove/update selected; None is the root. Only their dependencies get linked.
pub(crate) struct LinkTargets {
    importers: Box<[Option<PackageNameHash>]>,
}

pub struct WorkspaceGraph {
    dependencies: Vec<Vec<u32>>,
    dependents: Vec<Vec<u32>>,
}

enum Base {
    All,
    Name(Prepared<Box<[u8]>>),
    Path(Spellings),
    Subtree(Spellings),
}

/// With `\` as a separator, and as an escape if that selects nothing.
type Spellings = [Prepared<Box<[u8]>>; 2];

struct Selector {
    negated: bool,
    dependencies: bool,
    dependents: bool,
    exclude_self: bool,
    base: Base,
}

fn strip_negations(raw: &[u8]) -> (&[u8], bool) {
    let mut remain = raw;
    let mut negated = false;
    while let Some(rest) = remain.strip_prefix(b"!") {
        negated = !negated;
        remain = rest;
    }
    (remain, negated)
}

/// `packages\*` is `packages/*`, as in npm. In an entry that separates with `/` or escapes a bracket, `\` is an escape.
pub fn workspaces_entry(written: &[u8]) -> Cow<'_, [u8]> {
    let (path, _) = strip_negations(written);
    let mut rest = path.strip_prefix(b"./").unwrap_or(path);
    if strings::contains_char(rest, b'/')
        || !strings::contains_char(rest, b'\\')
        || matches!(rest, b"\\" | b".\\")
    {
        return written.into();
    }
    while let Some((_, after)) = strings::split_once_char(rest, b'\\') {
        if let [
            b'[' | b']' | b'{' | b'}' | b')' | b'!' | b'?' | b',' | b'|' | b' ' | b'\\',
            ..,
        ] = after
        {
            return written.into();
        }
        rest = after;
    }
    let negations = &written[..written.len() - path.len()];
    [negations, &to_portable(&from_portable(path))]
        .concat()
        .into()
}

/// The `!` entries of a `workspaces` array. `bun install` and `bun run --filter` apply the same
/// rule.
#[derive(Default)]
pub struct NegatedWorkspaces(Vec<Box<[u8]>>);

impl NegatedWorkspaces {
    /// Returns true if `entry` is negated. It's then stored in the form of a matched directory, and
    /// isn't walked.
    pub fn take(&mut self, entry: &[u8]) -> bool {
        let (glob, negated) = strip_negations(entry);
        if negated {
            // `!a\.b` can mean `a/.b` or `a.b`, so it excludes both.
            if let Cow::Owned(converted) = workspaces_entry(glob) {
                self.push(&converted);
            }
            self.push(&to_portable(glob));
        }
        negated
    }

    fn push(&mut self, mut glob: &[u8]) {
        while let Some(rest) = glob.strip_prefix(b"./") {
            glob = rest;
        }
        self.0.push(strings::without_trailing_slash(glob).into());
    }

    /// Only call this for a `dir` that a glob entry matched. A workspace that's listed by its exact
    /// path is never excluded.
    pub fn excludes(&self, dir: &[u8]) -> bool {
        // `dir/**` also removes `dir` itself, as in npm.
        self.0.iter().any(|glob| {
            bun_glob::r#match(glob, dir).matches()
                || glob
                    .strip_suffix(b"/**")
                    .is_some_and(|base| bun_glob::r#match(base, dir).matches())
        })
    }
}

pub fn abs_posix_dir(base: &[u8], path: &[u8]) -> Box<[u8]> {
    bun_paths::without_trailing_sep(&Path::resolve(&[base, path]).into_portable()).into()
}

/// Whether every `\` stands before what a glob would not take for a letter.
fn only_escapes(mut glob: &[u8]) -> bool {
    while let Some((_, rest)) = strings::split_once_char(glob, b'\\') {
        let [
            b'*' | b'?' | b'[' | b']' | b'{' | b'}' | b'!' | b',' | b'\\',
            rest @ ..,
        ] = rest
        else {
            return false;
        };
        glob = rest;
    }
    true
}

/// Puts what opens glob syntax in a class of its own, since `\` is a separator on Windows. A name can't have `*` or `?`
/// there, but `//?/C:/` can.
fn as_literal(dir: &[u8]) -> Vec<u8> {
    let mut glob = Vec::with_capacity(dir.len());
    for &byte in dir {
        if matches!(byte, b'[' | b'{' | b'(') || (!cfg!(windows) && matches!(byte, b'*' | b'?')) {
            glob.extend_from_slice(&[b'[', byte, b']']);
        } else {
            glob.push(byte);
        }
    }
    glob
}

/// Accepted shapes: `!`* then `...`/`...^` prefix and/or `...`/`^...` suffix around `*`, `{dir}`, `./path` or a name glob.
fn parse(raw: &[u8], original_cwd: &[u8]) -> Selector {
    let (mut remain, negated) = strip_negations(raw);
    let mut dependencies = false;
    let mut dependents = false;
    let mut exclude_self = false;

    if let Some(rest) = remain.strip_prefix(b"...") {
        dependents = true;
        remain = rest;
        if let Some(rest) = remain.strip_prefix(b"^") {
            exclude_self = true;
            remain = rest;
        }
    }
    if let Some(rest) = remain.strip_suffix(b"...") {
        dependencies = true;
        remain = rest;
        if let Some(rest) = remain.strip_suffix(b"^") {
            exclude_self = true;
            remain = rest;
        }
    }

    if (dependencies || dependents) && remain.is_empty() {
        Output::err_generic(
            "--filter \"{}\" is missing a workspace name or path",
            (BStr::new(raw),),
        );
        Global::crash();
    }

    let resolve = |part: &[u8]| -> Spellings {
        // A glob reads `\` as an escape.
        let escape = |path: &[u8]| strings::replace_owned(&to_portable(path), b"\\", b"\\\\");
        let base = as_literal(&escape(original_cwd));
        let converted = escape(&bun_sys::converted_spelling(part, from_portable));
        let escaped = if only_escapes(part) { part } else { &converted };
        [&converted, escaped].map(|part| {
            let joined = abs_posix_dir(&base, part);
            if joined.len() >= MAX_PATH_BYTES {
                Output::err_generic("--filter \"{}\" path is too long", (BStr::new(raw),));
                Global::crash();
            }
            Prepared::new(joined)
        })
    };

    let base = if remain == b"*" || remain == b"**" {
        Base::All
    } else if let [b'{', inner @ .., b'}'] = remain {
        Base::Subtree(resolve(inner))
    } else if remain.first() == Some(&b'.') {
        Base::Path(resolve(remain))
    } else {
        Base::Name(Prepared::new(remain.into()))
    };

    Selector {
        negated,
        dependencies,
        dependents,
        exclude_self,
        base,
    }
}

fn base_matches(base: &Base, spelling: usize, c: &Candidate<'_>, explicit_root_only: bool) -> bool {
    match base {
        // A package.json without a name (bun run --filter's walk) is only selectable by path.
        Base::All => {
            if c.is_root {
                !explicit_root_only
            } else {
                !c.name.is_empty()
            }
        }
        Base::Name(glob) => glob.r#match(c.name).matches(),
        Base::Path(globs) => globs[spelling].r#match(c.abs_posix_dir).matches(),
        Base::Subtree(globs) => {
            let mut dir = c.abs_posix_dir;
            loop {
                if globs[spelling].r#match(dir).matches() {
                    return true;
                }
                match strings::last_index_of_char(dir, b'/') {
                    Some(i) if i > 0 => dir = &dir[..i],
                    _ => return false,
                }
            }
        }
    }
}

fn bitset(n: usize) -> DynamicBitSet {
    DynamicBitSet::init_empty(n).unwrap_or_oom()
}

/// `unreachable` is the root under `RootSelection::ExplicitOnly`: edges never select it, but it still seeds the walk when named.
fn walk(
    graph: &WorkspaceGraph,
    sel: &Selector,
    base: &DynamicBitSet,
    unreachable: Option<usize>,
) -> DynamicBitSet {
    let n = base.bit_length();
    let mut reached = bitset(n);
    let mut visited = bitset(n);
    let mut queue: VecDeque<u32> = VecDeque::new();

    for adjacency in [
        sel.dependencies.then_some(&graph.dependencies),
        sel.dependents.then_some(&graph.dependents),
    ]
    .into_iter()
    .flatten()
    {
        visited.copy_from(base);
        if let Some(i) = unreachable {
            visited.set(i);
        }
        let mut seeds = base.iterator::<true, true>();
        while let Some(i) = seeds.next() {
            queue.push_back(i as u32);
        }
        while let Some(u) = queue.pop_front() {
            for &v in &adjacency[u as usize] {
                if !visited.is_set(v as usize) {
                    visited.set(v as usize);
                    queue.push_back(v);
                }
            }
        }
        reached.set_union(&visited);
    }

    if sel.exclude_self {
        reached.set_exclude(base);
    } else {
        reached.set_union(base);
    }
    if let Some(i) = unreachable.filter(|&i| !base.is_set(i)) {
        reached.unset(i);
    }
    reached
}

pub fn first_relational<'a>(patterns: &[&'a [u8]]) -> Option<&'a [u8]> {
    patterns.iter().copied().find(|raw| {
        let (trimmed, _) = strip_negations(raw);
        strings::has_prefix(trimmed, b"...") || trimmed.ends_with(b"...")
    })
}

pub fn select(
    patterns: &[&[u8]],
    original_cwd: &[u8],
    candidates: &[Candidate<'_>],
    graph: Option<&WorkspaceGraph>,
    root: RootSelection,
) -> Selection {
    let n = candidates.len();
    let explicit_root_only = root == RootSelection::ExplicitOnly && n > 1;
    let root_index = explicit_root_only
        .then(|| candidates.iter().position(|c| c.is_root))
        .flatten();
    let mut include = bitset(n);
    let mut exclude = bitset(n);
    let mut any_positive = false;
    let mut unmatched_patterns: Vec<usize> = Vec::new();

    for (index, raw) in patterns.iter().enumerate() {
        let sel = parse(raw, original_cwd);
        let mut set = bitset(n);
        for spelling in 0..2 {
            for (i, c) in candidates.iter().enumerate() {
                if base_matches(&sel.base, spelling, c, explicit_root_only) {
                    set.set(i);
                }
            }
            if set.count() > 0 {
                break;
            }
        }
        if sel.dependencies || sel.dependents {
            debug_assert!(graph.is_some());
            if let Some(graph) = graph {
                set = walk(graph, &sel, &set, root_index);
            }
        }
        if sel.negated {
            exclude.set_union(&set);
        } else {
            any_positive = true;
            if set.count() == 0 {
                unmatched_patterns.push(index);
            }
            include.set_union(&set);
        }
    }

    if !any_positive {
        for (i, c) in candidates.iter().enumerate() {
            if base_matches(&Base::All, 0, c, explicit_root_only) {
                include.set(i);
            }
        }
    }

    include.set_exclude(&exclude);
    Selection {
        selected: include,
        unmatched_patterns,
    }
}

impl WorkspaceGraph {
    pub(crate) fn from_edges(
        candidate_count: usize,
        edges: impl IntoIterator<Item = (u32, u32)>,
    ) -> WorkspaceGraph {
        let mut graph = WorkspaceGraph {
            dependencies: vec![Vec::new(); candidate_count],
            dependents: vec![Vec::new(); candidate_count],
        };
        for (from, to) in edges {
            graph.dependencies[from as usize].push(to);
            graph.dependents[to as usize].push(from);
        }
        graph
    }

    pub(crate) fn from_lockfile(
        lockfile: &Lockfile,
        candidate_name_hashes: &[Option<PackageNameHash>],
    ) -> WorkspaceGraph {
        let n = candidate_name_hashes.len();
        let root_candidate = candidate_name_hashes
            .iter()
            .position(Option::is_none)
            .map(|i| i as u32);
        let mut by_hash: HashMap<PackageNameHash, u32> = HashMap::with_capacity(n);
        for (i, hash) in candidate_name_hashes.iter().enumerate() {
            if let Some(hash) = hash {
                by_hash.insert(*hash, i as u32);
            }
        }

        let pkg_resolutions = lockfile.packages.items_resolution();
        let name_hashes = lockfile.packages.items_name_hash();
        let res_lists = lockfile.packages.items_resolutions();
        let dep_lists = lockfile.packages.items_dependencies();
        let resolutions = lockfile.buffers.resolutions.as_slice();
        let dependencies = lockfile.buffers.dependencies.as_slice();

        let string_buf = lockfile.buffers.string_bytes.as_slice();
        let mut by_path: HashMap<&[u8], Position> = HashMap::with_capacity(n);
        for (res, name_hash) in pkg_resolutions.iter().zip(name_hashes) {
            if let ResolutionKind::Workspace(workspace) = res.kind()
                && let Some(&i) = by_hash.get(name_hash)
            {
                by_path.insert(workspace.slice(string_buf), Position::new(i as usize));
            }
        }
        // A `file:` or `link:` path to the folder of a workspace.
        let candidate_at = |pkg_id: OptionalPackageID| {
            let folder = match pkg_resolutions.get(pkg_id)?.kind() {
                ResolutionKind::Folder(folder) => folder.slice(string_buf),
                ResolutionKind::Symlink(target) => linked_folder(target.slice(string_buf))?,
                _ => return None,
            };
            by_path.get(folder).copied()
        };

        let candidate_of: IdVec<PackageID, Option<Position>> = pkg_resolutions
            .iter()
            .zip(name_hashes)
            .map(|(res, name_hash)| match res.tag {
                ResolutionTag::Root => root_candidate,
                ResolutionTag::Workspace => by_hash.get(name_hash).copied(),
                _ => None,
            })
            .map(|candidate| Some(Position::new(candidate? as usize)))
            .collect();

        let mut graph = WorkspaceGraph {
            dependencies: vec![Vec::new(); n],
            dependents: vec![Vec::new(); n],
        };
        for (pkg_id, &from) in candidate_of.iter_enumerated() {
            let Some(from) = from else {
                continue;
            };
            let deps = dep_lists[pkg_id].get(dependencies);
            for (dep, &dep_pkg) in deps.iter().zip(res_lists[pkg_id].get(resolutions)) {
                // The root's `workspaces` entries are not dependencies on the workspaces.
                if dep.behavior == Behavior::WORKSPACE {
                    continue;
                }
                let Some(to) = (candidate_of.get(dep_pkg).copied().flatten())
                    .or_else(|| candidate_at(dep_pkg))
                else {
                    continue;
                };
                if to == from {
                    continue;
                }
                graph.dependencies[from.index()].push(to.index() as u32);
                graph.dependents[to.index()].push(from.index() as u32);
            }
        }
        graph
    }

    /// Candidate indices, each after those it depends on. A cycle is broken at one of its members.
    pub(crate) fn dependency_order(&self) -> Vec<u32> {
        let n = self.dependencies.len();
        let mut remaining: Vec<usize> = self.dependencies.iter().map(Vec::len).collect();
        let mut order: Vec<u32> = Vec::with_capacity(n);
        let mut queued = bitset(n);
        let mut queue: VecDeque<u32> = VecDeque::new();
        for i in 0..n {
            if remaining[i] == 0 {
                queued.set(i);
                queue.push_back(i as u32);
            }
        }

        loop {
            while let Some(u) = queue.pop_front() {
                order.push(u);
                for &v in &self.dependents[u as usize] {
                    if queued.is_set(v as usize) {
                        continue;
                    }
                    remaining[v as usize] -= 1;
                    if remaining[v as usize] == 0 {
                        queued.set(v as usize);
                        queue.push_back(v);
                    }
                }
            }
            if order.len() == n {
                return order;
            }
            // The sort is stuck on a cycle. Follow unmet dependencies until one repeats, which
            // means that candidate is on the cycle.
            let mut on_walk = bitset(n);
            let mut cur = (0..n)
                .find(|&i| !queued.is_set(i))
                .expect("order.len() < n");
            while !on_walk.is_set(cur) {
                on_walk.set(cur);
                cur = self.dependencies[cur]
                    .iter()
                    .map(|&d| d as usize)
                    .find(|&d| !queued.is_set(d))
                    .expect("remaining[cur] > 0");
            }
            queued.set(cur);
            queue.push_back(cur as u32);
        }
    }

    pub fn from_dependency_names<D, I>(names: &[&[u8]], mut dependency_names: D) -> WorkspaceGraph
    where
        D: FnMut(usize) -> I,
        I: IntoIterator,
        I::Item: AsRef<[u8]>,
    {
        let n = names.len();
        let mut by_name: HashMap<&[u8], u32> = HashMap::with_capacity(n);
        for (i, &name) in names.iter().enumerate() {
            if !name.is_empty() {
                by_name.entry(name).or_insert(i as u32);
            }
        }

        let mut graph = WorkspaceGraph {
            dependencies: vec![Vec::new(); n],
            dependents: vec![Vec::new(); n],
        };
        for from in 0..n {
            for dep in dependency_names(from) {
                let Some(&to) = by_name.get(dep.as_ref()) else {
                    continue;
                };
                if to as usize == from {
                    continue;
                }
                graph.dependencies[from].push(to);
                graph.dependents[to as usize].push(from as u32);
            }
        }
        graph
    }
}

pub fn select_lockfile_workspaces(
    lockfile: &Lockfile,
    patterns: &[&[u8]],
    original_cwd: &[u8],
    root: RootSelection,
) -> LockfileSelection {
    let pkg_resolutions = lockfile.packages.items_resolution();

    let ids: Vec<PackageID> = pkg_resolutions
        .iter_enumerated()
        .filter(|(_, res)| matches!(res.tag, ResolutionTag::Root | ResolutionTag::Workspace))
        .map(|(pkg_id, _)| pkg_id)
        .collect();

    if patterns.is_empty() {
        return LockfileSelection {
            ids,
            unmatched_patterns: Vec::new(),
        };
    }

    let pkg_names = lockfile.packages.items_name();
    let name_hashes = lockfile.packages.items_name_hash();
    let string_buf = lockfile.buffers.string_bytes.as_slice();
    let top_level_dir = FileSystem::get().top_level_dir();

    let dirs: Vec<Box<[u8]>> = ids
        .iter()
        .map(|&pkg_id| {
            let res = &pkg_resolutions[pkg_id];
            let rel: &[u8] = match res.kind() {
                ResolutionKind::Workspace(workspace) => workspace.slice(string_buf),
                _ => b".",
            };
            abs_posix_dir(top_level_dir, rel)
        })
        .collect();

    let candidates: Vec<Candidate<'_>> = ids
        .iter()
        .zip(&dirs)
        .map(|(&pkg_id, dir)| Candidate {
            name: pkg_names[pkg_id].slice(string_buf),
            abs_posix_dir: dir,
            is_root: pkg_resolutions[pkg_id].tag == ResolutionTag::Root,
        })
        .collect();

    let graph = first_relational(patterns).map(|_| {
        let hashes: Vec<Option<PackageNameHash>> = candidates
            .iter()
            .zip(&ids)
            .map(|(c, &pkg_id)| (!c.is_root).then(|| name_hashes[pkg_id]))
            .collect();
        WorkspaceGraph::from_lockfile(lockfile, &hashes)
    });

    let Selection {
        selected,
        unmatched_patterns,
    } = select(patterns, original_cwd, &candidates, graph.as_ref(), root);
    let ids: Vec<PackageID> = ids
        .into_iter()
        .enumerate()
        .filter(|&(i, _)| selected.is_set(i))
        .map(|(_, pkg_id)| pkg_id)
        .collect();
    LockfileSelection {
        ids,
        unmatched_patterns,
    }
}

pub fn quote_patterns(patterns: &[&[u8]]) -> Vec<u8> {
    let mut out = Vec::new();
    for (i, pattern) in patterns.iter().enumerate() {
        if i > 0 {
            out.extend_from_slice(b", ");
        }
        out.push(b'"');
        out.extend_from_slice(pattern);
        out.push(b'"');
    }
    out
}

/// `No workspace packages matched the filter "a"` / `... the filters "a", "b"`; the one sentence every --filter command prints.
pub fn unmatched_message(patterns: &[&[u8]]) -> Vec<u8> {
    let mut out: Vec<u8> = if patterns.len() == 1 {
        b"No workspace packages matched the filter ".to_vec()
    } else {
        b"No workspace packages matched the filters ".to_vec()
    };
    out.extend_from_slice(&quote_patterns(patterns));
    out
}

pub fn warn_unmatched(patterns: &[&[u8]], unmatched_patterns: &[usize]) {
    if unmatched_patterns.is_empty() {
        return;
    }
    let unmatched: Vec<&[u8]> = unmatched_patterns.iter().map(|&i| patterns[i]).collect();
    bun_core::warn!("{}", BStr::new(&unmatched_message(&unmatched)));
}

/// The nothing-selected case: `error: No workspace packages matched the filter(s) ...`, exit 1.
pub fn error_unmatched(patterns: &[&[u8]]) -> ! {
    Output::flush();
    Output::err_generic("{}", (BStr::new(&unmatched_message(patterns)),));
    Global::crash();
}

impl LinkTargets {
    pub(crate) fn from_importers(
        importers: impl Iterator<Item = Option<PackageNameHash>>,
    ) -> LinkTargets {
        let mut importers: Vec<Option<PackageNameHash>> = importers.collect();
        index_sort::sort_slice_unstable_by(&mut importers, |a, b| a.cmp(b));
        importers.dedup();
        LinkTargets {
            importers: importers.into_boxed_slice(),
        }
    }

    pub(crate) fn package_ids(&self, lockfile: &Lockfile) -> Vec<PackageID> {
        let tags = lockfile.packages.items_resolution();
        let name_hashes = lockfile.packages.items_name_hash();
        tags.ids()
            .filter(|&i| match tags[i].tag {
                ResolutionTag::Root => self.importers.binary_search(&None).is_ok(),
                ResolutionTag::Workspace => {
                    self.importers.binary_search(&Some(name_hashes[i])).is_ok()
                }
                _ => false,
            })
            .collect()
    }
}
