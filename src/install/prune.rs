use bun_sort::SortByNumber;
use core::cell::{Cell, RefCell};
use core::ops::Range;
use std::borrow::Cow;
use std::sync::Arc;

use bstr::BStr;
use bun_collections::{DynamicBitSet, IdSet, IdSlice, IdVec, StringHashMap, index_sort};
use bun_core::fmt::PushFmt as _;
use bun_core::time::nano_timestamp;
use bun_core::{Global, Output, ZBox, ZStr, handle_oom, strings};
use bun_install_types::NodeLinker::NodeLinker;
use bun_paths::Path;
use bun_sys::{self as sys, Dir, E, EntryKind, O};
use bun_threading::wait_group::Pending;
use bun_threading::{WaitGroup, WorkPool};

use crate::isolated_install::installer::Installer;
use crate::isolated_install::store::{EntryColumns as _, NodeColumns as _, entry as store_entry};
use crate::isolated_install::symlinker::Strategy;
use crate::isolated_install::{Store, build_whole_store};
use crate::lockfile::package::PackageColumns as _;
use crate::lockfile::reachable::Skip;
use crate::lockfile::tree::is_filtered_dependency_or_workspace;
use crate::lockfile::{LoadResult, Lockfile, print_log_errors, reachable, tree};
use crate::lockfile_real::LinkedMembers;
use crate::lockfile_real::package::{Diff, DiffSummary, DroppedRow, Package, PackageKind};
use crate::package_install::{StagingLock, StagingPath, move_aside};
use crate::package_manager::Options::{Enable, LogLevel};
use crate::package_manager::WorkspaceFilter;
use crate::package_manager::patch_package::{isolated_store_folders, package_for_folder};
use crate::package_manager::workspace_selection::{self, RootSelection};
use crate::{
    DependencyID, Features, OptionalDependencyID, OptionalPackageID, PackageID, PackageManager,
    ResolutionKind, ResolutionTag, Subcommand,
};

const STORE_DIR: &[u8] = b"node_modules/.bun";
const ROOT_DIR: &[u8] = b"node_modules";

#[derive(Clone, Copy, PartialEq, Eq)]
enum Layout {
    Hoisted,
    Isolated,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum FolderKind {
    NodeModules,
    Scope { parent: usize },
    Store,
}

struct Folder {
    path: Box<[u8]>,
    kind: FolderKind,
    dir: Option<Dir>,
    direct: Option<Vec<Box<[u8]>>>,
    touched: bool,
}

struct Entry<'a> {
    dir: &'a Dir,
    alias: &'a [u8],
    name: &'a [u8],
    kind: EntryKind,
}

struct Removal {
    folder: usize,
    name: Box<[u8]>,
    kind: EntryKind,
    alias: Box<[u8]>,
    version: Option<Box<[u8]>>,
}

#[derive(Default)]
struct Plan {
    folders: Vec<Folder>,
    removals: Vec<Removal>,
    checked: usize,
    /// True if no install is running, so any `StagingPath` or `OldModules` folder was left behind
    /// by an install that was killed.
    leftovers: bool,
    /// The folders that `open_workspace_folder` refused to open. If there are any, the plan isn't
    /// executed.
    linked_folders: Vec<Box<[u8]>>,
    /// bun.lock used to place a package in one of `linked_folders` and no longer does, so a stale
    /// copy may still be there.
    left_linked_folder: bool,
    /// The folders that could not be looked into.
    unopened: Vec<(Box<[u8]>, sys::Error)>,
    /// The store that an isolated install with this run's options would create.
    store: Option<Store>,
}

/// What a command removed from `node_modules`, and what it had to remove and could not.
#[derive(Default)]
pub struct Removals {
    /// The absolute paths of those that the command line names. Their bin links have to go too.
    packages: RefCell<Vec<Box<[u8]>>>,
    failed: RefCell<Vec<Box<[u8]>>>,
    warned: RefCell<Vec<Box<[u8]>>>,
}

/// `bun remove` tries twice.
fn is_first_report(reported: &RefCell<Vec<Box<[u8]>>>, path: &[u8]) -> bool {
    let path = bun_paths::to_portable(path);
    let mut reported = reported.borrow_mut();
    let is_first = !reported.iter().any(|old| **old == *path);
    if is_first {
        reported.push(path.into());
    }
    is_first
}

/// Returns true if nothing exists at the path. `ELOOP` comes from a cycle of symlinks.
pub fn is_absent(err: &sys::Error) -> bool {
    matches!(
        err.get_errno(),
        E::ENOENT | E::ENOTDIR | E::ENAMETOOLONG | E::ELOOP
    )
}

impl Removals {
    fn removed_package(&self, node_modules: &[u8], name: &[u8]) {
        let path = Path::resolve(&[bun_core::top_level_dir(), node_modules, name]);
        self.packages.borrow_mut().push(path.as_bytes().into());
    }

    pub fn any_failed(&self) -> bool {
        !self.failed.borrow().is_empty()
    }
}

#[derive(Clone, Copy)]
enum Report<'a> {
    Error(&'a Removals),
    Warning(&'a Removals),
}

impl<'a> Report<'a> {
    /// For what does no harm if it stays. Removing it is the job of `bun prune`.
    fn housekeeping(manager: &'a PackageManager) -> Self {
        match manager.subcommand {
            Subcommand::Prune => Report::Error(&manager.removals),
            _ => Report::Warning(&manager.removals),
        }
    }

    /// For a folder that may hold what the user wants removed.
    fn unopened(manager: &'a PackageManager) -> Self {
        match manager.subcommand {
            Subcommand::Remove | Subcommand::Unlink => Report::Error(&manager.removals),
            _ => Report::housekeeping(manager),
        }
    }

    #[cold]
    fn failed_to(self, action: &str, path: &[u8], err: &sys::Error) {
        let name = BStr::new(err.name());
        match self {
            Report::Error(removals) => {
                if is_first_report(&removals.failed, path) {
                    let message = BStr::new(err.msg().unwrap_or(b"unknown error"));
                    Output::err_generic(
                        bun_core::pretty_str!(stderr, "failed to {} {}: {} <d>({})<r>"),
                        (action, native_path(path), name, message),
                    );
                }
            }
            Report::Warning(removals) => {
                if PackageManager::prints_warnings() && is_first_report(&removals.warned, path) {
                    bun_core::warn!("failed to {} {}: {}", action, native_path(path), name);
                }
            }
        }
    }

    fn opened(self, path: &[u8], result: sys::Maybe<Dir>) -> Option<Dir> {
        match result {
            Ok(dir) => return Some(dir),
            Err(err) if is_absent(&err) => {}
            Err(err) => self.failed_to("open", path, &err),
        }
        None
    }

    /// Returns true if `name` is gone from `folder`. `result` comes from removing it.
    fn is_gone(self, folder: &[u8], name: &[u8], result: sys::Maybe<()>) -> bool {
        match result {
            Err(err) if err.get_errno() != E::ENOENT => {
                self.failed_to("remove", &join(folder, name), &err);
                false
            }
            _ => {
                let (Report::Error(removals) | Report::Warning(removals)) = self;
                // The first try may have failed.
                (removals.failed.borrow_mut())
                    .retain(|old| **old != *bun_paths::to_portable(&join(folder, name)));
                true
            }
        }
    }
}

pub(crate) fn open_or_warn(manager: &PackageManager, path: &[u8]) -> Option<Dir> {
    Report::Warning(&manager.removals).opened(path, Dir::open(path))
}

impl Plan {
    /// The path of an error is relative to `folder`.
    fn opened(&mut self, folder: &[u8], result: sys::Maybe<Dir>) -> Option<Dir> {
        match result {
            Ok(dir) => return Some(dir),
            Err(err) if is_absent(&err) => {}
            Err(err) => self.unopened.push((join(folder, &err.path), err)),
        }
        None
    }

    /// An install only removes what `before` placed.
    fn forget_foreign_scopes(&mut self, before: &Lockfile) {
        let buf = before.buffers.string_bytes.as_slice();
        self.unopened.retain(|(folder, _)| {
            let name = bun_paths::basename(folder);
            !name.starts_with(b"@")
                || (before.buffers.dependencies.iter()).any(|dep| {
                    (dep.name.slice(buf).strip_prefix(name)).is_some_and(|it| it.starts_with(b"/"))
                })
        });
    }

    fn report_unopened(&self, manager: &PackageManager) {
        for (folder, err) in &self.unopened {
            Report::unopened(manager).failed_to("open", folder, err);
        }
    }

    fn sorted_linked_folders(&mut self) -> &[Box<[u8]>] {
        sort_names(&mut self.linked_folders);
        self.linked_folders.dedup();
        &self.linked_folders
    }

    fn push_folder(&mut self, path: &[u8], kind: FolderKind) -> usize {
        self.folders.push(Folder {
            path: path.into(),
            kind,
            dir: None,
            direct: None,
            touched: false,
        });
        self.folders.len() - 1
    }

    fn remove(&mut self, folder: usize, name: &[u8], kind: EntryKind) {
        let (alias, version) = match self.folders[folder].kind {
            FolderKind::NodeModules => (name.into(), None),
            FolderKind::Scope { parent } => {
                (join_alias(self.scope_name(folder, parent), name), None)
            }
            FolderKind::Store => split_store_key(name),
        };
        self.removals.push(Removal {
            folder,
            name: name.into(),
            kind,
            alias,
            version,
        });
        self.folders[folder].touched = true;
        if let FolderKind::Scope { parent } = self.folders[folder].kind {
            self.folders[parent].touched = true;
        }
    }

    fn scope_name(&self, scope: usize, parent: usize) -> &[u8] {
        &self.folders[scope].path[self.folders[parent].path.len() + 1..]
    }

    // The node_modules folder a row lives in; empty for the root folder and the store.
    fn location(&self, removal: &Removal) -> &[u8] {
        let folder = &self.folders[removal.folder];
        let path: &[u8] = match folder.kind {
            FolderKind::NodeModules => &folder.path,
            FolderKind::Scope { parent } => &self.folders[parent].path,
            FolderKind::Store => return &[],
        };
        if path == ROOT_DIR { &[] } else { path }
    }

    fn resolve_versions(&mut self) {
        for i in 0..self.removals.len() {
            if self.removals[i].version.is_some() {
                continue;
            }
            let removal = &self.removals[i];
            let Ok(package) = self.dir(removal.folder).open_at(&removal.name) else {
                continue;
            };
            if let Some((_, Some(version))) = installed_package_json(&package) {
                self.removals[i].version = Some(version.into_boxed_slice());
            }
        }
    }

    fn sort_rows(&mut self) {
        let mut removals = core::mem::take(&mut self.removals);
        index_sort::sort_slice_unstable_by(&mut removals, |a, b| {
            (&a.alias, self.location(a), &a.version).cmp(&(&b.alias, self.location(b), &b.version))
        });
        self.removals = removals;
    }

    fn print_row(&self, removal: &Removal) {
        use bun_core::fmt::escape_control_chars;
        bun_core::pretty!("<r><red>-<r> {}", escape_control_chars(&removal.alias));
        if let Some(version) = &removal.version {
            bun_core::pretty!("<d>@{}<r>", escape_control_chars(version));
        }
        let location = self.location(removal);
        if !location.is_empty() {
            bun_core::pretty!(" <d>({})<r>", escape_control_chars(location));
        }
        bun_core::pretty!("\n");
    }

    fn retain(&mut self, folder: usize, dir: Dir) {
        if self.folders[folder].touched {
            self.folders[folder].dir = Some(dir);
        }
    }

    fn dir(&self, folder: usize) -> &Dir {
        self.folders[folder]
            .dir
            .as_ref()
            .expect("touched folders retain their Dir")
    }
}

/// Formats `path` for a message. On Windows a path can mix separators, because bun.lock stores a
/// workspace's path with `/` and `join` adds the platform's separator.
fn native_path(path: &[u8]) -> impl core::fmt::Display + '_ {
    use bun_core::fmt::{EscapeControlChars, PathFormatOptions, PathSep, fmt_path};
    EscapeControlChars(fmt_path(
        path,
        PathFormatOptions {
            path_sep: PathSep::Auto,
            ..Default::default()
        },
    ))
}

/// `@scope/name` keeps its `/`, as in the paths of the lockfile's trees, which these are compared with.
fn join(dir: &[u8], name: &[u8]) -> Box<[u8]> {
    let mut path = Path::from(dir);
    path.push_trailing_sep();
    path.extend_from_slice(name);
    path.as_bytes().into()
}

fn join_alias(scope: &[u8], name: &[u8]) -> Box<[u8]> {
    strings::concat(&[scope, b"/", name])
}

// Store folders are named `name@version[+peers]`, scoped as `@scope+name@version` (Store.rs fmt_store_key).
fn split_store_key(key: &[u8]) -> (Box<[u8]>, Option<Box<[u8]>>) {
    let Some(at) = strings::index_of_char_usize(&key[key.len().min(1)..], b'@').map(|i| i + 1)
    else {
        return (key.into(), None);
    };
    let (name, version) = (&key[..at], &key[at + 1..]);
    let alias = match strings::index_of_char_usize(name, b'+') {
        Some(plus) if name.first() == Some(&b'@') => join_alias(&name[..plus], &name[plus + 1..]),
        _ => name.into(),
    };
    (alias, Some(version.into()))
}

pub(crate) fn sort_names(names: &mut [Box<[u8]>]) {
    index_sort::sort_slice_unstable_by(names, |a, b| a.cmp(b));
}

fn contains(sorted: &[Box<[u8]>], name: &[u8]) -> bool {
    sorted
        .binary_search_by(|item| item.as_ref().cmp(name))
        .is_ok()
}

fn plural(n: usize) -> &'static str {
    if n == 1 { "" } else { "s" }
}

fn print_elapsed() {
    Output::print_start_end_stdout(bun_core::start_time(), nano_timestamp());
    bun_core::pretty!("\n");
    Output::flush();
}

pub fn prune(manager: &mut PackageManager, original_cwd: &[u8]) -> crate::Result<()> {
    let quiet = manager.options.log_level == LogLevel::Silent;
    let dry_run = manager.options.dry_run;

    let load = manager.load_lockfile_from_cwd::<false>();
    let linker = match &load {
        LoadResult::Ok(_) => load.node_linker(&manager.lockfile, manager.options.node_linker),
        LoadResult::NotFound => {
            if !quiet {
                Output::err_generic("missing lockfile, nothing to prune", ());
                bun_core::note!("run 'bun install' first");
            }
            Global::exit(1);
        }
        LoadResult::Err(cause) => {
            if !quiet {
                Output::err_generic("failed to load lockfile: {s}", (cause.value.name(),));
                print_log_errors(manager.log);
            }
            Global::exit(1);
        }
    };

    manager.options.enable.set(Enable::FROZEN_LOCKFILE, true);
    manager.summary = exit_unless_lockfile_matches_package_json(manager, "prune")?;

    let node_modules = match Dir::open(ROOT_DIR) {
        Ok(node_modules) => node_modules,
        Err(err) if err.get_errno() == E::ENOENT => {
            if !quiet {
                Output::flush();
                bun_core::pretty!(
                    "<r><green>Done<r>! No node_modules folder <d>(nothing to prune)<r> "
                );
                print_elapsed();
            }
            return Ok(());
        }
        Err(err) => {
            if !quiet {
                Output::err(err, "failed to open node_modules", ());
            }
            Global::exit(1);
        }
    };

    let configured = match linker {
        NodeLinker::Isolated => Layout::Isolated,
        _ => Layout::Hoisted,
    };
    let layout = detect_layout(manager, &node_modules, configured);
    drop(node_modules);

    let workspace_names = collect_workspace_names(manager);
    let selection = select_importers(manager, original_cwd);

    let staging_lock = StagingLock::acquire();
    let mut plan = Plan {
        leftovers: !staging_lock.is_busy(),
        ..Default::default()
    };
    // The root `node_modules` is checked even if `--filter` excludes the root package, because the
    // store is inside it.
    drop(open_workspace_folder(ROOT_DIR, &mut plan));
    match layout {
        Layout::Hoisted => plan_hoisted(manager, &workspace_names, selection.as_ref(), &mut plan),
        Layout::Isolated => plan_isolated(manager, &workspace_names, selection.as_ref(), &mut plan),
    }
    if !plan.linked_folders.is_empty() {
        if !quiet {
            for folder in plan.sorted_linked_folders() {
                Output::err_generic("cannot prune symlink {}", (native_path(folder),));
            }
            bun_core::note!("to prune this project, remove the link and run 'bun install'");
        }
        Global::exit(1);
    }
    let removals = &manager.removals;
    plan.report_unopened(manager);
    Output::flush();

    let n = plan.removals.len();
    let checked = plan.checked;
    if n == 0 {
        if removals.any_failed() {
            Global::exit(1);
        }
        if !quiet {
            let folders = plan
                .folders
                .iter()
                .filter(|f| matches!(f.kind, FolderKind::NodeModules | FolderKind::Store))
                .count();
            bun_core::pretty!(
                "<r><green>Done<r>! Checked <green>{} installed package{}<r> across {} folder{} <d>(nothing to prune)<r> ",
                checked,
                plural(checked),
                folders,
                plural(folders)
            );
            print_elapsed();
        }
        return Ok(());
    }

    if !quiet {
        plan.resolve_versions();
        plan.sort_rows();
    }

    if dry_run {
        if !quiet {
            for removal in &plan.removals {
                plan.print_row(removal);
            }
            bun_core::pretty!(
                "<r><b>{}<r> package{} can be removed <d>(checked {} installed package{})<r> ",
                n,
                plural(n),
                checked,
                plural(checked)
            );
            print_elapsed();
            print_apply_hint();
        }
        Global::exit(u32::from(manager.options.check || removals.any_failed()));
    }

    let failed = execute(&plan, quiet, manager);
    let lost_bins = housekeeping(&plan, layout, manager);
    hand_over_names(&plan, &lost_bins, layout, manager);

    if !quiet {
        Output::flush();
        let removed = n - failed;
        bun_core::pretty!("<r><b>{}<r> package{} removed", removed, plural(removed));
        if failed > 0 {
            bun_core::pretty!(", <red>{} failed<r>", failed);
        }
        bun_core::pretty!(
            " <d>(checked {} installed package{})<r> ",
            checked,
            plural(checked)
        );
        print_elapsed();
    }
    if removals.any_failed() {
        Global::exit(1);
    }
    Ok(())
}

fn store_has_entries() -> bool {
    let Ok(store) = Dir::open(STORE_DIR) else {
        return false;
    };
    read_entries(&store)
        .iter()
        .any(|(name, _)| split_store_key(name).1.is_some())
}

fn extracted(tag: ResolutionTag) -> bool {
    matches!(
        tag,
        ResolutionTag::Npm
            | ResolutionTag::LocalTarball
            | ResolutionTag::RemoteTarball
            | ResolutionTag::Git
            | ResolutionTag::Github
    )
}

/// Which linkers the entries of the importer folders (root and workspace `node_modules`) come from.
struct LayoutEvidence<'a> {
    /// Sorted dependency names that resolve to an extracted package.
    extracted_aliases: Vec<&'a [u8]>,
    hoisted: bool,
    isolated: bool,
}

impl<'a> LayoutEvidence<'a> {
    fn init(lockfile: &'a Lockfile) -> LayoutEvidence<'a> {
        let buf = lockfile.buffers.string_bytes.as_slice();
        let deps = lockfile.buffers.dependencies.as_slice();
        let resolutions = lockfile.buffers.resolutions.as_slice();
        let pkg_res = lockfile.packages.items_resolution();
        let mut extracted_aliases: Vec<&[u8]> = deps
            .iter()
            .zip(resolutions)
            .filter(|(_, pkg_id)| pkg_res.get(**pkg_id).is_some_and(|res| extracted(res.tag)))
            .map(|(dep, _)| dep.name.slice(buf))
            .collect();
        index_sort::sort_slice_unstable_by(&mut extracted_aliases, |a, b| a.cmp(b));
        extracted_aliases.dedup();
        LayoutEvidence {
            extracted_aliases,
            hoisted: false,
            isolated: false,
        }
    }

    fn mixed(&self) -> bool {
        self.hoisted && self.isolated
    }

    fn scan(&mut self, dir: &Dir) {
        let mut alias = Vec::new();
        for (name, kind) in read_entries(dir) {
            if self.mixed() {
                return;
            }
            if name.first() == Some(&b'@') && kind == EntryKind::Directory {
                let Ok(scope_dir) = dir.open_at(&name) else {
                    continue;
                };
                for (inner, inner_kind) in read_entries(&scope_dir) {
                    alias.clear();
                    alias.extend_from_slice(&name);
                    alias.push(b'/');
                    alias.extend_from_slice(&inner);
                    self.vote(&scope_dir, &alias, &inner, inner_kind);
                }
                continue;
            }
            self.vote(dir, &name, &name, kind);
        }
    }

    // A dangling store link is junk, not evidence.
    fn vote(&mut self, dir: &Dir, alias: &[u8], name: &[u8], kind: EntryKind) {
        match kind {
            EntryKind::Directory if self.extracted_aliases.binary_search(&alias).is_ok() => {
                self.hoisted = true;
            }
            EntryKind::SymLink
                if store_link_target(dir, name).is_some() && !is_dangling(dir, name) =>
            {
                self.isolated = true;
            }
            _ => {}
        }
    }
}

/// `configured` only decides when the folders hold both layouts.
fn detect_layout(manager: &PackageManager, node_modules: &Dir, configured: Layout) -> Layout {
    let lockfile: &Lockfile = &manager.lockfile;
    let mut evidence = LayoutEvidence::init(lockfile);
    evidence.scan(node_modules);
    for pkg_id in PackageID::range(0..lockfile.packages.len()) {
        if evidence.mixed() {
            break;
        }
        if is_pruned_workspace(manager, pkg_id) {
            continue;
        }
        let Some(folder) = workspace_node_modules(lockfile, pkg_id) else {
            continue;
        };
        if let Some(dir) = open_workspace_folder(&folder, &mut Plan::default()) {
            evidence.scan(&dir);
        }
    }
    match (evidence.isolated, evidence.hoisted) {
        (true, false) => Layout::Isolated,
        (false, true) => Layout::Hoisted,
        (true, true) => configured,
        (false, false) if store_has_entries() => Layout::Isolated,
        (false, false) => Layout::Hoisted,
    }
}

fn print_apply_hint() {
    bun_core::pretty!("  <cyan>bun prune");
    for arg in bun_core::argv()
        .into_iter()
        .skip_while(|arg| **arg != *b"prune")
        .skip(1)
    {
        if arg.starts_with(b"--dry-run") || arg.starts_with(b"--check") {
            continue;
        }
        bun_core::pretty!(" {}", BStr::new(arg));
    }
    bun_core::pretty!("<r>\n");
    Output::flush();
}

fn is_pruned_workspace(manager: &PackageManager, pkg_id: PackageID) -> bool {
    let pruned = &manager.summary.pruned_workspaces;
    // A registry package can share the name of a pruned workspace.
    !pruned.is_empty()
        && manager.lockfile.packages.items_resolution()[pkg_id].tag == ResolutionTag::Workspace
        && pruned.contains(&manager.lockfile.packages.items_name_hash()[pkg_id])
}

fn collect_workspace_names(manager: &PackageManager) -> Vec<Box<[u8]>> {
    let lockfile: &Lockfile = &manager.lockfile;
    let buf = lockfile.buffers.string_bytes.as_slice();
    let names = lockfile.packages.items_name();
    let pkg_res = lockfile.packages.items_resolution();
    let mut out: Vec<Box<[u8]>> = pkg_res
        .iter_enumerated()
        .filter(|(pkg_id, res)| {
            res.tag == ResolutionTag::Workspace && !is_pruned_workspace(manager, *pkg_id)
        })
        .map(|(pkg_id, _)| names[pkg_id].slice(buf).into())
        .collect();
    sort_names(&mut out);
    out.dedup();
    out
}

pub(crate) fn exit_unless_lockfile_matches_package_json(
    manager: &mut PackageManager,
    nothing_to: &'static str,
) -> crate::Result<DiffSummary> {
    let Some(root) = manager.lockfile.root_package() else {
        return Ok(DiffSummary::default());
    };
    let quiet = manager.options.log_level == LogLevel::Silent;

    let log = manager.log;
    let path: &[u8] = manager.root_package_json_path.as_bytes();
    let (source, json) = match manager
        .workspace_package_json_cache
        .get_with_path(log, path, Default::default())
        .unwrap()
    {
        Ok(entry) => (entry.source.clone(), entry.root),
        Err(err) => {
            if !quiet {
                print_log_errors(log);
                Output::err(err, "failed to read {s}", (BStr::new(path),));
            }
            Global::exit(1);
        }
    };

    let mut to_lockfile = Lockfile::default();
    let mut to_root = Package::default();
    let mut resolver: () = ();
    let (root_ctx, ctx) = manager.root_parse_context();
    let parsed = to_root.parse_with_json(
        &mut to_lockfile,
        ctx,
        log,
        &source,
        json,
        &mut resolver,
        PackageKind::Main(root_ctx),
        Features::main(),
    );
    let summary = parsed.and_then(|()| {
        let mut mapping = vec![OptionalDependencyID::NONE; to_root.dependencies.len as usize];
        Diff::generate(
            manager,
            log,
            &mut to_lockfile,
            &root,
            &to_root,
            false,
            Some(&mut mapping[..]),
        )
    });
    let summary = match summary {
        Ok(summary) => summary,
        Err(err) => {
            if !quiet {
                print_log_errors(log);
            }
            return Err(err);
        }
    };

    // The lockfile does not store the set. Take it from the manifests, as an install does.
    manager
        .lockfile
        .self_contained_workspaces
        .clear_retaining_capacity();
    for key in to_lockfile.self_contained_workspaces.keys() {
        manager.lockfile.self_contained_workspaces.put(*key, ());
    }
    manager.lockfile.linked_members = core::mem::take(&mut to_lockfile.linked_members);

    if summary.changes_dependencies() {
        if !quiet {
            Output::err_generic(
                "bun.lock does not match package.json, nothing to {s}",
                (nothing_to,),
            );
            bun_core::note!("run 'bun install' first");
        }
        Global::exit(1);
    }
    Ok(summary)
}

struct Selection {
    selected: IdSet<PackageID>,
    protected_aliases: Vec<Box<[u8]>>,
}

fn select_importers(manager: &PackageManager, original_cwd: &[u8]) -> Option<Selection> {
    if manager.options.filter_patterns.is_empty() {
        return None;
    }
    let lockfile: &Lockfile = &manager.lockfile;
    let patterns = manager.options.filter_patterns;
    let quiet = manager.options.log_level == LogLevel::Silent;
    let workspaces = workspace_selection::select_lockfile_workspaces(
        lockfile,
        patterns,
        original_cwd,
        RootSelection::Implicit,
    );
    if workspaces.ids.is_empty() {
        if !quiet {
            Output::err_generic(
                "{}",
                (BStr::new(&workspace_selection::unmatched_message(patterns)),),
            );
        }
        Global::exit(1);
    }
    if !quiet {
        workspace_selection::warn_unmatched(patterns, &workspaces.unmatched_patterns);
    }
    let ids = workspaces.ids;

    let buf = lockfile.buffers.string_bytes.as_slice();
    let deps = lockfile.buffers.dependencies.as_slice();
    let resolutions = lockfile.buffers.resolutions.as_slice();
    let pkg_res = lockfile.packages.items_resolution();
    let dep_slices = lockfile.packages.items_dependencies();
    let is_importer = |pkg_id: PackageID| {
        matches!(
            pkg_res[pkg_id].tag,
            ResolutionTag::Root | ResolutionTag::Workspace
        )
    };

    let mut selected = handle_oom(IdSet::<PackageID>::init_empty(pkg_res.len()));
    for id in ids {
        if pkg_res.has(id) {
            selected.set(id);
        }
    }

    let mut visited = handle_oom(IdSet::<PackageID>::init_empty(pkg_res.len()));
    let mut protected_aliases: Vec<Box<[u8]>> = Vec::new();
    let mut worklist: Vec<PackageID> = Vec::new();
    for importer in pkg_res.ids() {
        if selected.is_set(importer)
            || !is_importer(importer)
            || is_pruned_workspace(manager, importer)
        {
            continue;
        }
        visited.set(importer);
        worklist.push(importer);
        while let Some(pkg_id) = worklist.pop() {
            let slice = dep_slices[pkg_id];
            for dep_id in slice.ids() {
                let target = resolutions[dep_id].within(pkg_res);
                if target.is_some_and(|id| is_importer(id) && is_pruned_workspace(manager, id)) {
                    continue;
                }
                protected_aliases.push(deps[dep_id].name.slice(buf).into());
                let Some(target) = target else {
                    continue;
                };
                if visited.is_set(target) {
                    continue;
                }
                visited.set(target);
                if !is_importer(target) {
                    worklist.push(target);
                }
            }
        }
    }
    sort_names(&mut protected_aliases);
    protected_aliases.dedup();

    Some(Selection {
        selected,
        protected_aliases,
    })
}

/// The dependency types an install lays out for local and for remote packages; `--production` / `--omit` narrow them.
type InstallFeatures = (Features, Features);

fn install_features(manager: &PackageManager) -> InstallFeatures {
    (
        manager.options.local_package_features,
        manager.options.remote_package_features,
    )
}

/// Every dependency type an install can lay out, whatever `--production` / `--omit` say for this run.
fn full_install_features((mut local, mut remote): InstallFeatures) -> InstallFeatures {
    local.dev_dependencies = true;
    for features in [&mut local, &mut remote] {
        features.optional_dependencies = true;
        features.peer_dependencies = true;
    }
    (local, remote)
}

fn with_install_features<T>(
    manager: &mut PackageManager,
    (local, remote): InstallFeatures,
    f: impl FnOnce(&mut PackageManager) -> T,
) -> T {
    let saved = install_features(manager);
    manager.options.local_package_features = local;
    manager.options.remote_package_features = remote;
    let result = f(manager);
    (
        manager.options.local_package_features,
        manager.options.remote_package_features,
    ) = saved;
    result
}

/// The tree the lockfile saves (`Lockfile::resolve`), held while `manager.lockfile` carries the install tree.
/// Hoisting can change what a peer resolves to, so what the dependencies resolve to is held too.
struct SavedTree {
    trees: tree::List,
    hoisted_dependencies: Vec<DependencyID>,
    resolutions: IdVec<DependencyID, OptionalPackageID>,
}

/// Replaces the tree in `manager.lockfile` with the one that an install of every workspace uses
/// (see `filter_lockfile`), and returns the old tree. `all_rows` also keeps what this run skips.
fn hoist_install_tree(
    manager: &mut PackageManager,
    all_rows: bool,
) -> Result<SavedTree, tree::SubtreeError> {
    hoist_tree(manager, all_rows, true, &[], tree::Layout::Locked)
}

fn hoist_tree(
    manager: &mut PackageManager,
    all_rows: bool,
    install_root_dependencies: bool,
    workspace_filters: &[WorkspaceFilter],
    layout: tree::Layout,
) -> Result<SavedTree, tree::SubtreeError> {
    let mut resolutions = manager.lockfile.buffers.resolutions.clone();
    let filter = (!all_rows).then_some(tree::InstallFilter {
        manager,
        workspace_filters,
        install_root_dependencies,
        packages_to_install: None,
    });
    let (cleaned, _) = manager.lockfile.hoist::<{ tree::BuilderMethod::Filter }>(
        &mut resolutions,
        manager.log,
        filter,
        layout,
    )?;
    let buffers = &mut manager.lockfile.buffers;
    Ok(SavedTree {
        trees: core::mem::replace(&mut buffers.trees, cleaned.trees),
        hoisted_dependencies: core::mem::replace(
            &mut buffers.hoisted_dependencies,
            cleaned.dep_ids,
        ),
        resolutions: core::mem::replace(&mut buffers.resolutions, resolutions),
    })
}

fn restore_tree(lockfile: &mut Lockfile, saved: SavedTree) {
    lockfile.buffers.trees = saved.trees;
    lockfile.buffers.hoisted_dependencies = saved.hoisted_dependencies;
    lockfile.buffers.resolutions = saved.resolutions;
}

/// Runs `f` while `manager.lockfile` holds the install tree with every row (see
/// `hoist_install_tree`), then puts the saved tree back.
pub fn with_install_tree<T>(
    manager: &mut PackageManager,
    f: impl FnOnce(&PackageManager) -> T,
) -> Result<T, crate::Error> {
    let saved = hoist_install_tree(manager, true)?;
    let result = f(manager);
    restore_tree(&mut manager.lockfile, saved);
    Ok(result)
}

/// Sorted. Only what this install places: the lockfile also has the dependency types it skips.
pub(crate) fn top_level_names(manager: &mut PackageManager) -> Option<Vec<Box<[u8]>>> {
    let saved = hoist_install_tree(manager, false).ok()?;
    let buffers = &manager.lockfile.buffers;
    let deps = buffers.dependencies.as_slice();
    let buf = buffers.string_bytes.as_slice();
    let mut names: Vec<Box<[u8]>> = (buffers.trees.first().into_iter())
        .flat_map(|root| {
            root.dependencies
                .get(buffers.hoisted_dependencies.as_slice())
        })
        .map(|&id| deps[id].name.slice(buf).into())
        .collect();
    sort_names(&mut names);
    restore_tree(&mut manager.lockfile, saved);
    Some(names)
}

struct TreeFolder {
    path: Range<u32>,
    expected: Range<u32>,
}

struct HoistedTree<'a> {
    lockfile: &'a Lockfile,
    trees: &'a IdSlice<tree::Id, tree::Tree>,
    folders: IdVec<tree::Id, TreeFolder>,
    paths: Vec<u8>,
    expected: Vec<(&'a [u8], OptionalPackageID)>,
    quiet: bool,
    kept_mismatched: Cell<bool>,
    checked: RefCell<DynamicBitSet>,
    matched: RefCell<DynamicBitSet>,
    missing: RefCell<DynamicBitSet>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Installed {
    Matches,
    Missing,
    Mismatch,
}

impl<'a> HoistedTree<'a> {
    /// With `quiet`, `removable` prints no warning when it keeps an entry.
    fn init(lockfile: &'a Lockfile, quiet: bool) -> HoistedTree<'a> {
        let trees = lockfile.buffers.trees.as_slice();
        let deps = lockfile.buffers.dependencies.as_slice();
        let resolutions = lockfile.buffers.resolutions.as_slice();
        let buf = lockfile.buffers.string_bytes.as_slice();

        let mut folders: IdVec<tree::Id, TreeFolder> = IdVec::with_capacity(trees.len());
        folders
            .as_mut_vec()
            .resize_with(trees.len(), || TreeFolder {
                path: 0..0,
                expected: 0..0,
            });
        let mut paths: Vec<u8> = Vec::new();
        let mut expected: Vec<(&'a [u8], OptionalPackageID)> =
            Vec::with_capacity(lockfile.buffers.hoisted_dependencies.len());

        let mut scratch: Vec<(&'a [u8], OptionalPackageID)> = Vec::new();
        let mut it = tree::Iterator::<{ tree::IteratorPathStyle::NodeModules }>::init(lockfile);
        while let Some(folder) = it.next() {
            let path_start = paths.len();
            paths.extend_from_slice(folder.relative_path.as_bytes());

            scratch.clear();
            scratch.extend(
                folder
                    .dependencies
                    .iter()
                    .map(|&dep_id| (deps[dep_id].name.slice(buf), resolutions[dep_id])),
            );
            index_sort::sort_slice_unstable_by(&mut scratch, |a, b| a.cmp(b));
            let start = expected.len();
            for &item in &scratch {
                if expected.len() == start || expected[expected.len() - 1].0 != item.0 {
                    expected.push(item);
                }
            }

            folders[folder.tree_id] = TreeFolder {
                path: path_start as u32..paths.len() as u32,
                expected: start as u32..expected.len() as u32,
            };
        }

        let checked = handle_oom(DynamicBitSet::init_empty(expected.len()));
        let matched = handle_oom(DynamicBitSet::init_empty(expected.len()));
        let missing = handle_oom(DynamicBitSet::init_empty(expected.len()));
        HoistedTree {
            lockfile,
            trees,
            folders,
            paths,
            expected,
            quiet,
            kept_mismatched: Cell::new(false),
            checked: RefCell::new(checked),
            matched: RefCell::new(matched),
            missing: RefCell::new(missing),
        }
    }

    fn path(&self, tree_id: tree::Id) -> &[u8] {
        let range = &self.folders[tree_id].path;
        &self.paths[range.start as usize..range.end as usize]
    }

    fn expected(&self, tree_id: tree::Id) -> &[(&'a [u8], OptionalPackageID)] {
        let range = &self.folders[tree_id].expected;
        &self.expected[range.start as usize..range.end as usize]
    }

    fn expected_in(&self, tree_id: tree::Id, alias: &[u8]) -> Option<usize> {
        let range = self.folders.get(tree_id)?.expected.clone();
        let expected = &self.expected[range.start as usize..range.end as usize];
        expected
            .binary_search_by(|(name, _)| (*name).cmp(alias))
            .ok()
            .map(|i| range.start as usize + i)
    }

    fn expected_from(&self, from: Option<tree::Id>, alias: &[u8]) -> Option<(tree::Id, usize)> {
        tree::ancestors(self.trees, from)
            .find_map(|(id, _)| Some((id, self.expected_in(id, alias)?)))
    }

    fn removable(&self, from: Option<tree::Id>, alias: &[u8], entry_folder: &[u8]) -> bool {
        let Some((id, idx)) = self.expected_from(from, alias) else {
            return true;
        };
        let (alias, pkg_id) = self.expected[idx];
        let installed = self.verified_installed(id, idx, alias, pkg_id.get());
        if installed == Installed::Matches {
            return true;
        }
        self.kept_mismatched.set(true);
        if !self.quiet {
            let why = match installed {
                Installed::Missing => "is missing",
                _ => "is not the version bun.lock expects",
            };
            bun_core::warn!(
                "{} {}; keeping {}",
                bun_core::fmt::escape_control_chars(&join(self.path(id), alias)),
                why,
                bun_core::fmt::escape_control_chars(&join(entry_folder, alias))
            );
        }
        false
    }

    // Unlike `removable`, an alias no ancestor installs is left alone.
    fn collapsed_into_ancestor(&self, from: tree::Id, alias: &[u8]) -> bool {
        (self.expected_from(Some(from), alias)).is_some_and(|(id, idx)| {
            let (alias, pkg_id) = self.expected[idx];
            self.verified_installed(id, idx, alias, pkg_id.get()) == Installed::Matches
        })
    }

    fn is_installed(&self, tree_id: tree::Id, alias: &[u8]) -> bool {
        self.expected_in(tree_id, alias).is_some_and(|idx| {
            let pkg_id = self.expected[idx].1.get();
            self.verified_installed(tree_id, idx, alias, pkg_id) == Installed::Matches
        })
    }

    /// Returns false if one of the packages that contain `tree_id`'s folder isn't the version the
    /// tree expects there. Its contents were then installed for a different version.
    fn owners_installed(&self, mut tree_id: tree::Id) -> bool {
        let lockfile = self.lockfile;
        let deps = lockfile.buffers.dependencies.as_slice();
        let buf = lockfile.buffers.string_bytes.as_slice();
        while let Some(owner) = self.trees[tree_id].owner
            && member_node_modules(lockfile, tree_id).is_none()
        {
            if !self.is_installed(owner.parent, owner.folder_name(deps, buf)) {
                return false;
            }
            tree_id = owner.parent;
        }
        true
    }

    fn verified_installed(
        &self,
        tree_id: tree::Id,
        idx: usize,
        alias: &[u8],
        pkg_id: Option<PackageID>,
    ) -> Installed {
        if self.checked.borrow().is_set(idx) {
            return if self.matched.borrow().is_set(idx) {
                Installed::Matches
            } else if self.missing.borrow().is_set(idx) {
                Installed::Missing
            } else {
                Installed::Mismatch
            };
        }
        let installed = pkg_id.map_or(Installed::Mismatch, |id| self.installed(tree_id, alias, id));
        self.checked.borrow_mut().set(idx);
        match installed {
            Installed::Matches => self.matched.borrow_mut().set(idx),
            Installed::Missing => self.missing.borrow_mut().set(idx),
            Installed::Mismatch => {}
        }
        installed
    }

    fn installed(&self, tree_id: tree::Id, alias: &[u8], pkg_id: PackageID) -> Installed {
        let buf = self.lockfile.buffers.string_bytes.as_slice();
        let Some(res) = self.lockfile.packages.items_resolution().get(pkg_id) else {
            return Installed::Mismatch;
        };
        let Some(folder) = open_tree_folder(self.lockfile, tree_id, &mut Plan::default()) else {
            return Installed::Missing;
        };
        let kind = entry_kind_of(&folder, alias);
        if kind == EntryKind::Unknown {
            return Installed::Missing;
        }
        match res.tag {
            ResolutionTag::Symlink | ResolutionTag::Workspace => {
                return if kind == EntryKind::SymLink {
                    Installed::Matches
                } else {
                    Installed::Mismatch
                };
            }
            ResolutionTag::Folder if kind == EntryKind::SymLink => return Installed::Matches,
            _ => {}
        }
        // A link counts as what it points at, as in `PackageInstall::verify`.
        let package = match kind {
            EntryKind::SymLink if is_dangling(&folder, alias) => return Installed::Missing,
            EntryKind::SymLink => folder.open_at(alias).ok(),
            _ => descend(&folder, alias),
        };
        let Some(package) = package else {
            return Installed::Mismatch;
        };
        let expected_name = self.lockfile.packages.items_name()[pkg_id].slice(buf);
        let matches = match res.kind() {
            ResolutionKind::Npm(npm) => {
                let Some((name, Some(version))) = installed_package_json(&package) else {
                    return Installed::Mismatch;
                };
                let expected = npm.version.fmt(buf).to_string();
                name == expected_name
                    && without_build(&version) == without_build(expected.as_bytes())
            }
            ResolutionKind::Git(repo) | ResolutionKind::Github(repo) => {
                sys::File::read_from(package.fd(), b".bun-tag")
                    .is_ok_and(|tag| tag.as_slice() == repo.resolved.slice(buf))
            }
            ResolutionKind::Folder(_)
            | ResolutionKind::LocalTarball(_)
            | ResolutionKind::RemoteTarball(_) => {
                installed_package_json(&package).is_some_and(|(name, _)| name == expected_name)
            }
            _ => false,
        };
        if matches {
            Installed::Matches
        } else {
            Installed::Mismatch
        }
    }
}

fn installed_package_json(package: &Dir) -> Option<(Vec<u8>, Option<Vec<u8>>)> {
    let bytes = sys::File::read_from(package.fd(), b"package.json").ok()?;
    crate::initialize_store();
    let source = bun_ast::Source::init_path_string_owned(b"package.json", bytes);
    let log = bun_ast::Log::init();
    let mut checker = crate::bun_json::PackageJSONVersionChecker::init(&source, &log);
    if checker.parse().is_err() || checker.has_errors() {
        return None;
    }
    let name = checker.found_name()?.to_vec();
    Some((name, checker.found_version().map(<[u8]>::to_vec)))
}

// https://github.com/oven-sh/bun/issues/13563
fn without_build(version: &[u8]) -> &[u8] {
    &version[..strings::last_index_of_char(version, b'+').unwrap_or(version.len())]
}

fn plan_hoisted(
    manager: &mut PackageManager,
    workspace_names: &[Box<[u8]>],
    selection: Option<&Selection>,
    plan: &mut Plan,
) {
    let root_protected: &[Box<[u8]>] = match selection {
        Some(sel) => &sel.protected_aliases,
        None => &[],
    };
    let keep_workspaces = |entry: &Entry| {
        contains(workspace_names, entry.alias) || contains(root_protected, entry.alias)
    };
    if manager.lockfile.packages.len() == 0 {
        if let Ok(dir) = Dir::open(b"node_modules") {
            scan_folder(dir, b"node_modules", false, &keep_workspaces, plan);
        }
        return;
    }

    if hoist_install_tree(manager, false).is_err() {
        manager.crash();
    }

    let quiet = manager.options.log_level == LogLevel::Silent;
    let lockfile: &Lockfile = &manager.lockfile;
    let hoisted = HoistedTree::init(lockfile, quiet);
    let buf = lockfile.buffers.string_bytes.as_slice();
    let deps = lockfile.buffers.dependencies.as_slice();
    let trees = lockfile.buffers.trees.as_slice();
    let pkg_res = lockfile.packages.items_resolution();

    // Skips trees with no rows left. Also skips the tree of an unlinked workspace, because its
    // folder is inside the workspace and not under `node_modules/<name>`.
    let rows = lockfile.buffers.hoisted_dependencies.as_slice();
    let mut nested_trees: Vec<(tree::Id, &[u8])> = trees
        .iter()
        .filter(|t| t.dependencies.len > 0 && !t.is_unlinked_member(trees, rows, deps))
        .filter_map(|t| t.owner)
        .map(|owner| (owner.parent, owner.folder_name(deps, buf)))
        .collect();
    index_sort::sort_slice_unstable_by(&mut nested_trees, |a, b| a.cmp(b));

    let tree_importer: IdVec<tree::Id, PackageID> = match selection {
        Some(_) => tree_importers(lockfile),
        None => IdVec::new(),
    };

    // bun.lock doesn't always mark bundled dependencies, so also check the installed package.json.
    let declares_bundled_deps = |package: &Dir| {
        crate::initialize_store();
        crate::git_runner::bundles_dependencies(package)
    };
    // Packages that bundle dependencies and also have their own tree, as (parent tree, folder
    // name). Trees are ordered parent first.
    let mut bundling_packages: Vec<(tree::Id, &[u8])> = Vec::new();
    // Those packages' trees, and every tree nested under them.
    let mut skipped_trees: Vec<tree::Id> = Vec::new();

    let mut visited = handle_oom(IdSet::<PackageID>::init_empty(pkg_res.len()));
    for tree_id in hoisted.folders.ids() {
        let folder_path = hoisted.path(tree_id);
        if folder_path.is_empty() {
            continue;
        }
        if let Some(owner) = trees[tree_id].owner
            && (owner.parent.is_in(&skipped_trees)
                || bundling_packages.contains(&(owner.parent, owner.folder_name(deps, buf))))
        {
            skipped_trees.push(tree_id);
            continue;
        }
        let importer = tree_importer
            .get(tree_id)
            .copied()
            .unwrap_or(PackageID::ROOT);
        if selection
            .is_some_and(|sel| importer != PackageID::ROOT && !sel.selected.is_set(importer))
        {
            continue;
        }
        let protected: &[Box<[u8]>] = if importer == PackageID::ROOT {
            root_protected
        } else {
            &[]
        };
        if let Some(owner) = tree_owner(lockfile, tree_id) {
            visited.set(owner);
            let tag = pkg_res[owner].tag;
            if tag != ResolutionTag::Root
                && tag != ResolutionTag::Workspace
                && has_bundled_deps(lockfile, owner)
            {
                continue;
            }
        }

        let expected = hoisted.expected(tree_id);

        let Some(dir) = open_tree_folder(lockfile, tree_id, plan) else {
            continue;
        };

        for &(alias, pkg_id) in expected {
            let Some(pkg_id) = pkg_id.within(pkg_res) else {
                continue;
            };
            if !extracted(pkg_res[pkg_id].tag) || has_bundled_deps(lockfile, pkg_id) {
                continue;
            }
            let Some(package) = plan.opened(folder_path, try_descend(&dir, alias)) else {
                continue;
            };
            if nested_trees.binary_search(&(tree_id, alias)).is_ok() {
                if declares_bundled_deps(&package) {
                    bundling_packages.push((tree_id, alias));
                }
                continue;
            }
            let nested = try_open_real_subdir(&package, b"node_modules");
            if nested.as_ref().is_err_and(is_absent) || declares_bundled_deps(&package) {
                continue;
            }
            let package_path = join(folder_path, alias);
            let Some(nested) = plan.opened(&package_path, nested) else {
                continue;
            };
            let nested_path = join(&package_path, b"node_modules");
            scan_folder(
                nested,
                &nested_path,
                false,
                &|entry: &Entry| {
                    contains(protected, entry.alias)
                        || !hoisted.is_installed(tree_id, alias)
                        || !hoisted.owners_installed(tree_id)
                        || !hoisted.removable(Some(tree_id), entry.alias, &nested_path)
                },
                plan,
            );
        }

        let parent = trees[tree_id].parent();
        scan_folder(
            dir,
            folder_path,
            false,
            &|entry| {
                expected
                    .binary_search_by(|(name, _)| (*name).cmp(entry.alias))
                    .is_ok()
                    // A workspace's name is only kept in the root `node_modules`. In a nested one,
                    // a package from the registry can have the same name.
                    || (tree_id == tree::Id::ROOT && contains(workspace_names, entry.alias))
                    || contains(protected, entry.alias)
                    || !hoisted.owners_installed(tree_id)
                    || !hoisted.removable(parent, entry.alias, folder_path)
            },
            plan,
        );
    }

    if !visited.is_set(PackageID::ROOT) {
        if let Ok(dir) = Dir::open(b"node_modules") {
            scan_folder(dir, b"node_modules", false, &keep_workspaces, plan);
        }
    }
    for pkg_id in pkg_res.ids() {
        let Some(folder_path) = workspace_node_modules(lockfile, pkg_id) else {
            continue;
        };
        if visited.is_set(pkg_id)
            || selection.is_some_and(|sel| !sel.selected.is_set(pkg_id))
            || is_pruned_workspace(&*manager, pkg_id)
        {
            continue;
        }
        if let Some(dir) = open_workspace_folder(&folder_path, plan) {
            scan_folder(
                dir,
                &folder_path,
                false,
                &|entry: &Entry| {
                    !hoisted.removable(Some(tree::Id::ROOT), entry.alias, &folder_path)
                },
                plan,
            );
        }
    }

    if hoisted.kept_mismatched.get() && !quiet {
        bun_core::note!("run 'bun install' first");
    }
}

fn tree_owner(lockfile: &Lockfile, tree_idx: tree::Id) -> Option<PackageID> {
    let owner = match lockfile.buffers.trees[tree_idx].owner {
        None => PackageID::ROOT.into(),
        Some(owner) => lockfile.buffers.resolutions[owner.dependency_id],
    };
    owner.within(lockfile.packages.items_resolution())
}

fn is_member_tree(lockfile: &Lockfile, tree_idx: tree::Id) -> bool {
    let pkg_res = lockfile.packages.items_resolution();
    tree_owner(lockfile, tree_idx).is_some_and(|id| pkg_res[id].tag == ResolutionTag::Workspace)
}

fn member_node_modules(lockfile: &Lockfile, tree_idx: tree::Id) -> Option<Box<[u8]>> {
    workspace_node_modules(lockfile, tree_owner(lockfile, tree_idx)?)
}

/// Whether the folder is anywhere in a package that has bundled dependencies.
fn is_below_bundle(lockfile: &Lockfile, tree_idx: Option<tree::Id>) -> bool {
    tree::ancestors(&lockfile.buffers.trees, tree_idx)
        .filter(|&(id, _)| id != tree::Id::ROOT)
        .filter_map(|(id, _)| tree_owner(lockfile, id))
        .any(|owner| has_bundled_deps(lockfile, owner))
}

fn tree_importers(lockfile: &Lockfile) -> IdVec<tree::Id, PackageID> {
    let trees = lockfile.buffers.trees.as_slice();
    let pkg_res = lockfile.packages.items_resolution();
    let mut importers: IdVec<tree::Id, PackageID> = IdVec::with_capacity(trees.len());
    for (id, tree) in trees.iter_enumerated() {
        importers.push(match (tree.parent(), tree_owner(lockfile, id)) {
            (None, _) => PackageID::ROOT,
            (Some(_), Some(owner)) if pkg_res[owner].tag == ResolutionTag::Workspace => owner,
            (Some(parent), _) => importers[parent],
        });
    }
    importers
}

fn has_bundled_deps(lockfile: &Lockfile, pkg_id: PackageID) -> bool {
    if pkg_id.index() >= lockfile.packages.len() {
        return false;
    }
    let deps = lockfile.buffers.dependencies.as_slice();
    let slice = lockfile.packages.items_dependencies()[pkg_id];
    slice.ids().any(|i| deps[i].behavior.is_bundled())
}

/// Removes the packages that `before` placed and that aren't in the install tree for any dependency
/// type or platform.
pub(crate) fn remove_collapsed_copies(manager: &mut PackageManager, before: &Lockfile) {
    let Ok(saved) = hoist_install_tree(manager, true) else {
        return;
    };
    plan_and_remove_collapsed_copies(manager, before);
    restore_tree(&mut manager.lockfile, saved);
}

/// The first tree that each lockfile has for the `node_modules` of one workspace.
#[derive(Clone, Copy, Default)]
struct MemberTrees {
    old: Option<tree::Id>,
    new: Option<tree::Id>,
}

/// The trees that are the `node_modules` of a workspace, with that folder.
fn member_trees(hoisted: &HoistedTree<'_>) -> impl Iterator<Item = (Box<[u8]>, tree::Id)> {
    let lockfile = hoisted.lockfile;
    (hoisted.folders.ids())
        .filter(move |&id| {
            hoisted.trees[id].parent() == Some(tree::Id::ROOT) && is_member_tree(lockfile, id)
        })
        .filter_map(move |id| {
            let folder = member_node_modules(lockfile, id)?;
            Some((folder, id))
        })
}

fn plan_and_remove_collapsed_copies(manager: &PackageManager, before: &Lockfile) {
    let after: &Lockfile = &manager.lockfile;
    let workspace_names = collect_workspace_names(manager);
    if before.buffers.trees.is_empty() && workspace_names.is_empty() {
        return;
    }
    let quiet = manager.options.log_level == LogLevel::Silent;
    let old = HoistedTree::init(before, true);
    let new = HoistedTree::init(after, quiet);
    let targets = manager.filtered_link_targets.as_ref();
    let selected: Option<Vec<PackageID>> = targets.map(|targets| targets.package_ids(before));
    let importers = selected.as_ref().map(|_| tree_importers(before));
    let old_paths = tree_paths(&old);
    let new_paths = tree_paths(&new);
    let new_tree_at = |path: &[u8]| tree_at(&new_paths, path);

    let old_deps = before.buffers.dependencies.as_slice();
    let old_buf = before.buffers.string_bytes.as_slice();
    // Match workspaces by folder, because a workspace can be renamed.
    let mut members: StringHashMap<MemberTrees> = StringHashMap::default();
    for id in PackageID::range(0..after.packages.len()) {
        if let Some(folder) = workspace_node_modules(after, id) {
            members.entry_ref(&folder).insert(MemberTrees::default());
        }
    }
    for (folder, new_idx) in member_trees(&new) {
        if let Some(member) = members.get_mut(&*folder) {
            member.new.get_or_insert(new_idx);
        }
    }
    let mut member_of_old_tree: IdVec<tree::Id, Option<MemberTrees>> =
        IdVec::from_elem(None, old.folders.len());
    for (folder, old_idx) in member_trees(&old) {
        if let Some(member) = members.get_mut(&*folder) {
            member.old.get_or_insert(old_idx);
            member_of_old_tree[old_idx] = Some(*member);
        }
    }
    let mut plan = Plan::default();
    for old_idx in old.folders.ids() {
        let old_path = old.path(old_idx);
        if old_path.is_empty() {
            continue;
        }
        let old_place = old.trees[old_idx].owner;
        // The loop below handles each workspace's own `node_modules`.
        if let Some(place) = old_place
            && place.parent == tree::Id::ROOT
            && (contains(&workspace_names, place.folder_name(old_deps, old_buf))
                || member_of_old_tree[old_idx].is_some())
        {
            continue;
        }
        // Skip the trees of a workspace that lost its link in the root `node_modules`. Their old
        // paths now belong to the package that took the workspace's name.
        let mut top = old_idx;
        while let Some(parent) = old.trees[top].parent()
            && parent != tree::Id::ROOT
        {
            top = parent;
        }
        if is_member_tree(before, top)
            && new_tree_at(old.path(top)).is_some_and(|id| !is_member_tree(after, id))
        {
            continue;
        }
        if let (Some(selected), Some(importers)) = (&selected, &importers) {
            if selected.binary_search(&importers[old_idx]).is_err() {
                continue;
            }
        }
        // A tree path under a workspace starts with the workspace's name, e.g.
        // `node_modules/two/node_modules/y/node_modules`. If it was renamed, swap in the new name.
        let renamed_top: Option<&[u8]> = match member_of_old_tree[top].map(|member| member.new) {
            Some(Some(new_top)) => Some(new.path(new_top)).filter(|now| *now != old.path(top)),
            // The workspace has no nested packages anymore. The loop below removes the old ones.
            Some(None) => continue,
            None => None,
        };
        let current_path = |old_idx: tree::Id| match renamed_top {
            Some(renamed_top) => {
                Cow::Owned([renamed_top, &old.path(old_idx)[old.path(top).len()..]].concat())
            }
            None => Cow::Borrowed(old.path(old_idx)),
        };
        let old_expected = old.expected(old_idx);
        let surviving = new_tree_at(&current_path(old_idx));
        // A workspace's name is only kept in the root `node_modules`. In a nested one, a package
        // from the registry can have the same name.
        let still_placed = |alias: &[u8]| {
            surviving.is_some_and(|id| new.expected_in(id, alias).is_some())
                || (old_idx == tree::Id::ROOT && contains(&workspace_names, alias))
        };
        if old_expected.iter().all(|&(alias, _)| still_placed(alias)) {
            continue;
        }
        let (resolve_from, owner) = match (surviving, old_place) {
            (Some(id), _) => (new.trees[id].parent(), tree_owner(after, id)),
            // The root has no dependencies left, so `new` has no tree for it.
            (None, None) => (None, Some(PackageID::ROOT)),
            // `new` leaves out bundled dependencies, so a folder with nothing else has no tree.
            (None, Some(place)) => {
                let Some(parent_id) = new_tree_at(&current_path(place.parent)) else {
                    continue;
                };
                let row = new.expected_in(parent_id, place.folder_name(old_deps, old_buf));
                (
                    Some(parent_id),
                    row.and_then(|row| new.expected[row].1.get()),
                )
            }
        };
        // If the owning package changed, the install replaced its folder, including what `before`
        // placed inside it. Whatever is in there now came with the new tarball.
        let old_owner = tree_owner(before, old_idx);
        if old_idx != tree::Id::ROOT
            && let Some(old_owner) = old_owner
            && owner.is_some_and(|owner| {
                before.packages.items_name_hash()[old_owner]
                    != after.packages.items_name_hash()[owner]
                    || !before.packages.items_resolution()[old_owner].eql(
                        &after.packages.items_resolution()[owner],
                        old_buf,
                        after.buffers.string_bytes.as_slice(),
                    )
            })
        {
            continue;
        }
        // A tarball ships folders at any depth below the package that bundles.
        if owner.is_some_and(|owner| has_bundled_deps(after, owner))
            || is_below_bundle(after, resolve_from)
            || is_below_bundle(before, Some(old_idx))
        {
            continue;
        }
        let links = plan.linked_folders.len();
        let Some(dir) = open_tree_folder(before, old_idx, &mut plan) else {
            plan.left_linked_folder |= plan.linked_folders.len() > links;
            continue;
        };
        let folder_idx = plan.push_folder(old_path, FolderKind::NodeModules);
        for &(alias, _) in old_expected {
            if still_placed(alias) {
                continue;
            }
            let scoped = match strings::split_once_char(alias, b'/') {
                Some((scope, name)) if alias.first() == Some(&b'@') => {
                    let scope_dir = try_open_real_subdir(&dir, scope);
                    let Some(scope_dir) = plan.opened(old_path, scope_dir) else {
                        continue;
                    };
                    let scope_path = join(old_path, scope);
                    let scope_idx =
                        plan.push_folder(&scope_path, FolderKind::Scope { parent: folder_idx });
                    Some((scope_dir, scope_idx, name))
                }
                _ => None,
            };
            let (parent_dir, target_idx, name) = match &scoped {
                Some((scope_dir, scope_idx, name)) => (scope_dir, *scope_idx, *name),
                None => (&dir, folder_idx, alias),
            };
            let kind = lstat_kind(parent_dir, name);
            if kind != EntryKind::Directory && kind != EntryKind::SymLink {
                continue;
            }
            plan.checked += 1;
            if new.removable(resolve_from, alias, old_path) {
                plan.remove(target_idx, name, kind);
            }
            if let Some((scope_dir, scope_idx, _)) = scoped {
                plan.retain(scope_idx, scope_dir);
            }
        }
        plan.retain(folder_idx, dir);
    }

    // No bun.lock records whether Bun installed the other entries in a workspace's `node_modules`.
    let removes_other_entries = matches!(
        manager.subcommand,
        crate::Subcommand::Dedupe | crate::Subcommand::Audit | crate::Subcommand::Update
    );
    let selected_after: Option<Vec<PackageID>> = targets.map(|targets| targets.package_ids(after));
    let buf = after.buffers.string_bytes.as_slice();
    let pkg_names = after.packages.items_name();
    let self_contained = after.self_contained_workspace_ids();
    for pkg_id in pkg_names.ids() {
        let Some(folder_path) = workspace_node_modules(after, pkg_id) else {
            continue;
        };
        if is_pruned_workspace(manager, pkg_id)
            || selected_after
                .as_ref()
                .is_some_and(|sel| sel.binary_search(&pkg_id).is_err())
            || has_bundled_deps(after, pkg_id)
        {
            continue;
        }
        let tree_path = join(
            &join(b"node_modules", pkg_names[pkg_id].slice(buf)),
            b"node_modules",
        );
        // The tree of an unlinked workspace is at `folder_path`, and `tree_path` then belongs to
        // the package that took the workspace's name.
        let tree_of_member = |hoisted: &HoistedTree<'_>, paths: &[(&[u8], tree::Id)]| {
            tree_at(paths, &folder_path).or_else(|| {
                tree_at(paths, &tree_path).filter(|&id| is_member_tree(hoisted.lockfile, id))
            })
        };
        let old_tree = (members.get(&*folder_path))
            .and_then(|member| member.old)
            .or_else(|| tree_of_member(&old, &old_paths));
        let old_rows: &[(&[u8], OptionalPackageID)] = match old_tree {
            Some(old_idx) => old.expected(old_idx),
            None => &[],
        };
        let surviving = tree_of_member(&new, &new_paths);
        let still_placed =
            |alias: &[u8]| surviving.is_some_and(|id| new.expected_in(id, alias).is_some());
        let all_stay = old_rows.iter().all(|&(alias, _)| still_placed(alias));
        // The tree saved in bun.lock has no hoisting barriers. So `old` has most dependencies of a
        // self-contained workspace at the root, but they were installed in its own `node_modules`.
        let reached: Option<IdSet<PackageID>> = (pkg_id.is_in(&self_contained))
            .then(|| {
                let name_hash = after.packages.items_name_hash()[pkg_id];
                (before.packages.items_name_hash().iter_enumerated())
                    .zip(before.packages.items_resolution())
                    .find(|&((_, &hash), res)| {
                        hash == name_hash && res.tag == ResolutionTag::Workspace
                    })
                    .map(|((id, _), _)| id)
            })
            .flatten()
            .map(|id| {
                // `before` already has the dependencies of the workspace's new package.json, so the
                // ones that were dropped from it are added here.
                let mut roots: Vec<PackageID> = vec![id];
                roots.extend(
                    (manager.summary.dropped_rows.iter())
                        .filter(|row| row.owner == id)
                        .filter_map(|row| row.package.get()),
                );
                let options = reachable::Options::all(id);
                let resolutions = before.buffers.resolutions.as_slice();
                reachable::packages_from(before, resolutions, &roots, Skip::Nothing, options)
            });
        if !removes_other_entries && all_stay && reached.is_none() {
            continue;
        }
        let links = plan.linked_folders.len();
        let Some(dir) = open_workspace_folder(&folder_path, &mut plan) else {
            plan.left_linked_folder |= !all_stay && plan.linked_folders.len() > links;
            continue;
        };
        scan_folder(
            dir,
            &folder_path,
            false,
            &|entry: &Entry| {
                if still_placed(entry.alias) {
                    return true;
                }
                let was_row = old_rows
                    .binary_search_by(|(name, _)| (*name).cmp(entry.alias))
                    .is_ok()
                    || reached.as_ref().is_some_and(|reached| {
                        old.expected_in(tree::Id::ROOT, entry.alias)
                            .is_some_and(|row| {
                                let id = old.expected[row].1;
                                reached.is_set_allow_out_of_bound(id, false)
                            })
                    });
                if was_row {
                    !new.removable(Some(tree::Id::ROOT), entry.alias, &folder_path)
                } else {
                    // Other package managers link sibling workspaces into this folder, so an entry
                    // with the name of a workspace is kept.
                    !removes_other_entries
                        || contains(&workspace_names, entry.alias)
                        || !new.collapsed_into_ancestor(tree::Id::ROOT, entry.alias)
                }
            },
            &mut plan,
        );
    }

    plan.forget_foreign_scopes(before);
    plan.report_unopened(manager);
    remove_planned(plan, Layout::Hoisted, manager);
}

/// When a run skipped dependencies, Bun 1.4.3 and earlier installed nested copies in folders that
/// have no key in bun.lock. This removes them, because they hide the package further up the tree.
/// Keeps any folder that may have come from the owning package's tarball.
pub(crate) fn remove_copies_of_the_older_layout(
    manager: &mut PackageManager,
    install_root_dependencies: bool,
    workspace_filters: &[WorkspaceFilter],
    mut places: Vec<(u64, OptionalPackageID)>,
) {
    let Ok(cache) = crate::package_manager::directories::try_get_cache_directory(manager) else {
        return;
    };
    places.sort_by_number(|&(key, _)| key);
    if let Ok(saved) = hoist_tree(
        manager,
        false,
        install_root_dependencies,
        workspace_filters,
        tree::Layout::Older,
    ) {
        remove_from_older_places(manager, &places, cache.handle.fd());
        restore_tree(&mut manager.lockfile, saved);
    }
}

/// Returns true if `node_modules/<alias>` may have shipped inside the package's own tarball, so it
/// must not be deleted. The caller handles bundled dependencies.
fn tarball_may_contain(
    manager: &PackageManager,
    cache: sys::Fd,
    pkg_id: PackageID,
    alias: &[u8],
) -> bool {
    let lockfile: &Lockfile = &manager.lockfile;
    let res = &lockfile.packages.items_resolution()[pkg_id];
    let mut buf = bun_paths::path_buffer_pool::get();
    let entry = match res.kind() {
        // Apart from bundled dependencies, Bun doesn't install the `node_modules` folder of a
        // workspace, a `file:` folder or a git checkout.
        ResolutionKind::Workspace(_) | ResolutionKind::Folder(_) | ResolutionKind::Git(_) => {
            return false;
        }
        ResolutionKind::Npm(npm) => {
            let name = lockfile.packages.items_name()[pkg_id];
            crate::package_manager::cached_npm_package_folder_name(
                manager,
                &mut buf,
                name.slice(&lockfile.buffers.string_bytes),
                npm.version,
                None,
            )
        }
        ResolutionKind::Github(github) => {
            crate::package_manager::cached_github_folder_name(manager, &mut buf, github, None)
        }
        // A tarball dependency can contain anything.
        _ => return true,
    };
    // An installed package is never downloaded again, so a missing cache entry won't come back.
    // Treat it as not having the folder.
    let folder = ZBox::from_bytes(join(&join(entry.as_bytes(), b"node_modules"), alias));
    sys::directory_exists_at(cache, &folder).unwrap_or(true)
}

/// The path of a tree's `node_modules`, relative to the project root.
fn tree_path(lockfile: &Lockfile, tree_id: tree::Id) -> Box<[u8]> {
    let Some(owner) = lockfile.buffers.trees[tree_id].owner else {
        return ROOT_DIR.into();
    };
    if let Some(folder) = member_node_modules(lockfile, tree_id) {
        return folder;
    }
    let name = owner.folder_name(
        lockfile.buffers.dependencies.as_slice(),
        lockfile.buffers.string_bytes.as_slice(),
    );
    join(&join(&tree_path(lockfile, owner.parent), name), ROOT_DIR)
}

/// `manager.lockfile` must hold the tree of the older layout. `places` is the
/// `tree::Builder::places` of the current layout, sorted by key.
fn remove_from_older_places(
    manager: &PackageManager,
    places: &[(u64, OptionalPackageID)],
    cache: sys::Fd,
) {
    let lockfile: &Lockfile = &manager.lockfile;
    let trees = lockfile.buffers.trees.as_slice();
    let rows = lockfile.buffers.hoisted_dependencies.as_slice();
    let deps = lockfile.buffers.dependencies.as_slice();
    let folders = tree::folder_keys(trees, deps);
    let today = |place: u64| {
        let found = places.binary_search_by_key(&place, |&(key, _)| key);
        found.ok().map(|i| places[i].1)
    };
    let mut plan = Plan::default();
    for (id, older) in trees.iter_enumerated().skip(1) {
        let only_older: Vec<u64> = (older.dependencies.get(rows).iter())
            .map(|&row| deps[row].name_hash)
            .filter(|&name_hash| today(tree::place_key(folders[id], name_hash)).is_none())
            .collect();
        if only_older.is_empty() {
            continue;
        }
        // If the current layout has another package or nothing where this tree's owner is, the
        // owner is a leftover too. Only other leftovers load it, so its dependencies stay.
        let owner = tree_owner(lockfile, id);
        if !is_member_tree(lockfile, id) && today(folders[id]) != Some(owner.into()) {
            continue;
        }
        // A package with bundled dependencies can ship folders at any depth, so skip every tree
        // inside one.
        if is_below_bundle(lockfile, Some(id)) {
            continue;
        }
        let path = tree_path(lockfile, id);
        let Some(dir) = open_tree_folder(lockfile, id, &mut plan) else {
            continue;
        };
        scan_folder(
            dir,
            &path,
            false,
            &|entry: &Entry| {
                let name_hash = bun_semver::semver_string::Builder::string_hash(entry.alias);
                entry.kind != EntryKind::Directory
                    || !only_older.contains(&name_hash)
                    || owner.is_none_or(|id| tarball_may_contain(manager, cache, id, entry.alias))
            },
            &mut plan,
        );
    }
    remove_planned(plan, Layout::Hoisted, manager);
}

fn remove_planned(mut plan: Plan, layout: Layout, manager: &PackageManager) {
    if !plan.linked_folders.is_empty() {
        if (!plan.removals.is_empty() || plan.left_linked_folder)
            && manager.options.log_level != LogLevel::Silent
        {
            for folder in plan.sorted_linked_folders() {
                bun_core::warn!("cannot prune symlink {}", native_path(folder));
            }
            bun_core::note!("remove the link and run 'bun install', then 'bun prune'");
        }
        return;
    }
    execute(&plan, true, manager);
    housekeeping(&plan, layout, manager);
}

/// Returns true if the symlink `entry` points to where the isolated linker links the package
/// `pkg_id`.
fn links_package(
    manager: &PackageManager,
    lockfile: &Lockfile,
    pkg_id: PackageID,
    entry: &Entry,
) -> bool {
    let Some(res) = lockfile.packages.items_resolution().get(pkg_id) else {
        return false;
    };
    let buf = lockfile.buffers.string_bytes.as_slice();
    let target: Box<[u8]> = match res.kind() {
        ResolutionKind::Root => b".".as_slice().into(),
        ResolutionKind::Workspace(workspace) => workspace.slice(buf).into(),
        ResolutionKind::Symlink(symlink) => match symlink.slice(buf) {
            path if crate::dependency::is_link_path(path) => path.into(),
            name => join(manager.global_link_dir_path, name),
        },
        _ => {
            let Some(found) = store_link_target(entry.dir, entry.name) else {
                return false;
            };
            let name = lockfile.packages.items_name()[pkg_id];
            let key = store_entry::fmt_store_key(name, res, buf).to_string();
            // An entry's name can end in `+<hash>`, for its peers or for a tarball's integrity.
            if &*found != key.as_bytes() && without_build(&found) != key.as_bytes() {
                return false;
            }
            join(
                &join(&join(STORE_DIR, &found), b"node_modules"),
                name.slice(buf),
            )
        }
    };
    let stat = |dir: &Dir, path: &[u8]| sys::fstatat(dir.fd(), &ZBox::from_bytes(path)).ok();
    let (Some(link), Some(target)) = (stat(entry.dir, entry.name), stat(&Dir::cwd(), &target))
    else {
        return false;
    };
    link.st_ino == target.st_ino && link.st_dev == target.st_dev
}

/// The isolated linker only visits the names in the new lockfile, so this removes the symlink of
/// each dependency that was dropped from a `package.json` or from `packageExtensions`.
pub(crate) fn unlink_dropped_dependencies(manager: &mut PackageManager, before: &Lockfile) {
    if manager.summary.remove == 0 && manager.summary.removed_extension_rows.is_empty() {
        return;
    }
    let old_resolutions = before.packages.items_resolution();
    // Sets `global_link_dir_path`, the folder that a `link:<name>` dependency points into.
    if manager.summary.dropped_rows.iter().any(|row| {
        (old_resolutions.get(row.package)).is_some_and(|res| res.tag == ResolutionTag::Symlink)
    }) {
        let _ = crate::package_manager_real::directories::try_global_link_dir(manager);
    }
    let manager: &PackageManager = manager;
    let dropped = &manager.summary.dropped_rows;
    let removed_rows = &manager.summary.removed_extension_rows;
    let after: &Lockfile = &manager.lockfile;
    let deps = after.buffers.dependencies.as_slice();
    let pkg_rows = after.packages.items_dependencies();
    let old_buf = before.buffers.string_bytes.as_slice();
    let mut plan = Plan::default();
    // The root `node_modules` is checked even if only workspaces dropped a dependency, because the
    // store is inside it.
    drop(open_workspace_folder(ROOT_DIR, &mut plan));
    for (i, &DroppedRow { owner, .. }) in dropped.iter().enumerate() {
        if dropped[..i].iter().any(|row| row.owner == owner) {
            continue;
        }
        let folder_path = workspace_node_modules(before, owner).unwrap_or_else(|| ROOT_DIR.into());
        let Some(dir) = open_workspace_folder(&folder_path, &mut plan) else {
            continue;
        };
        scan_folder(
            dir,
            &folder_path,
            false,
            &|entry: &Entry| {
                let hash = bun_semver::semver_string::Builder::string_hash(entry.alias);
                entry.kind != EntryKind::SymLink
                    || (public_hoist_matches(manager, entry.alias)
                        && deps.iter().any(|dep| dep.name_hash == hash))
                    || !dropped.iter().any(|row| {
                        row.owner == owner
                            && row.name.slice(old_buf) == entry.alias
                            && (row.package.get())
                                .is_some_and(|id| links_package(manager, before, id, entry))
                    })
            },
            &mut plan,
        );
    }
    if let Some(store_dir) = open_workspace_folder(STORE_DIR, &mut plan) {
        // Every package in the store can load what is linked in this folder. A link whose name is
        // not the name of any dependency in the lockfile is stale.
        let hidden = try_open_real_subdir(&store_dir, b"node_modules");
        if let Some(hidden) = plan.opened(STORE_DIR, hidden) {
            let mut names: Vec<_> = deps.iter().map(|dep| dep.name_hash).collect();
            names.sort_numbers();
            scan_folder(
                hidden,
                &join(STORE_DIR, b"node_modules"),
                false,
                &|entry: &Entry| {
                    let hash = bun_semver::semver_string::Builder::string_hash(entry.alias);
                    entry.kind != EntryKind::SymLink || names.binary_search(&hash).is_ok()
                },
                &mut plan,
            );
        }
        if !removed_rows.is_empty() {
            let store = handle_oom(build_whole_store(manager, after));
            let node_pkg_ids = store.nodes.items_pkg_id();
            let mut name: Vec<u8> = Vec::new();
            for (entry_id, &node_id) in store.entries.items_node_id().iter_enumerated() {
                let pkg_id = node_pkg_ids[node_id];
                if after.packages.items_resolution()[pkg_id].tag != ResolutionTag::Npm {
                    continue;
                }
                let package = after.package_extension_key(pkg_id);
                if !removed_rows.iter().any(|row| row.0 == package) {
                    continue;
                }
                name.clear();
                name.push_fmt(format_args!(
                    "{}",
                    store_entry::fmt_store_path(entry_id, &store, after)
                ));
                // Skip entries that are symlinks into the global store. In the global store, a
                // package with different dependencies gets a different entry.
                let Some(dir) = open_real_subdir(&store_dir, &name)
                    .and_then(|entry| open_real_subdir(&entry, b"node_modules"))
                else {
                    continue;
                };
                let folder_path = join(&join(STORE_DIR, &name), b"node_modules");
                let rows = pkg_rows[pkg_id].get(deps);
                scan_folder(
                    dir,
                    &folder_path,
                    false,
                    &|entry: &Entry| {
                        let hash = bun_semver::semver_string::Builder::string_hash(entry.alias);
                        entry.kind != EntryKind::SymLink
                            || !removed_rows.contains(&(package, hash))
                            || rows.iter().any(|dep| dep.name_hash == hash)
                    },
                    &mut plan,
                );
            }
        }
    }
    plan.forget_foreign_scopes(before);
    plan.report_unopened(manager);
    remove_planned(plan, Layout::Isolated, manager);
}

fn tree_paths<'a>(hoisted: &'a HoistedTree<'_>) -> Vec<(&'a [u8], tree::Id)> {
    let mut paths: Vec<(&[u8], tree::Id)> = (hoisted.folders.ids())
        .filter(|&i| !hoisted.path(i).is_empty())
        .map(|i| (hoisted.path(i), i))
        .collect();
    index_sort::sort_slice_unstable_by(&mut paths, |a, b| a.0.cmp(b.0));
    paths
}

fn tree_at(paths: &[(&[u8], tree::Id)], path: &[u8]) -> Option<tree::Id> {
    paths
        .binary_search_by(|(p, _)| (*p).cmp(path))
        .ok()
        .map(|i| paths[i].1)
}

fn open_tree_folder(lockfile: &Lockfile, tree_id: tree::Id, plan: &mut Plan) -> Option<Dir> {
    let trees = lockfile.buffers.trees.as_slice();
    let deps = lockfile.buffers.dependencies.as_slice();
    let buf = lockfile.buffers.string_bytes.as_slice();
    let mut chain: Vec<(tree::Id, tree::Owner)> = tree::ancestors(trees, Some(tree_id))
        .filter_map(|(id, tree)| Some((id, tree.owner?)))
        .collect();
    let mut dir = open_workspace_folder(ROOT_DIR, plan)?;
    while let Some((id, owner)) = chain.pop() {
        // `node_modules/<workspace>` is a link `bun link` may point anywhere; the tree lives in the workspace folder.
        if let Some(folder) = member_node_modules(lockfile, id) {
            dir = open_workspace_folder(&folder, plan)?;
            continue;
        }
        let opened = try_descend(&dir, owner.folder_name(deps, buf))
            .and_then(|package| try_open_real_subdir(&package, b"node_modules"));
        dir = match opened {
            Ok(dir) => dir,
            Err(err) if is_absent(&err) => return None,
            Err(err) => {
                plan.unopened.push((tree_path(lockfile, id), err));
                return None;
            }
        };
    }
    Some(dir)
}

fn workspace_node_modules(lockfile: &Lockfile, pkg_id: PackageID) -> Option<Box<[u8]>> {
    let res = lockfile.packages.items_resolution().get(pkg_id)?;
    let ResolutionKind::Workspace(workspace) = res.kind() else {
        return None;
    };
    let buf = lockfile.buffers.string_bytes.as_slice();
    let path = bun_paths::without_trailing_sep(workspace.slice(buf));
    if path.is_empty() || lockfile.is_member_outside(pkg_id) {
        return None;
    }
    Some(join(path, b"node_modules"))
}

/// Anything that removes entries from the store or from a `node_modules` must open the folder with
/// this function. It never follows a symlink, and adds it to `linked_folders` instead.
fn open_workspace_folder(folder: &[u8], plan: &mut Plan) -> Option<Dir> {
    let opened = sys::lstat(&ZBox::from_bytes(folder)).and_then(|st| {
        match sys::kind_from_mode(st.st_mode as sys::Mode) {
            EntryKind::Directory => Dir::cwd()
                .open_at_with(folder, O::RDONLY | O::CLOEXEC | O::NOFOLLOW)
                .map(Some),
            EntryKind::SymLink => {
                plan.linked_folders.push(folder.into());
                Ok(None)
            }
            _ => Ok(None),
        }
    });
    opened.unwrap_or_else(|err| {
        if !is_absent(&err) {
            plan.unopened.push((folder.into(), err));
        }
        None
    })
}

/// A `node_modules` of the project or of a workspace that is itself a symlink. The linkers install
/// through it but never clear the folder behind it, which may hold things that Bun did not create.
///
/// A workspace's `node_modules` is only checked right before something is written to or removed
/// from it.
pub(crate) struct LinkedNodeModules {
    abs_path: Box<[u8]>,
    /// Empty if the symlink is dangling, and always empty on Windows.
    real_path: Box<[u8]>,
}

impl LinkedNodeModules {
    /// Returns whether `node_modules` is a symlink, or `None` if nothing exists at that path.
    pub(crate) fn is_at(node_modules: &ZStr) -> Option<bool> {
        let st = sys::lstat(node_modules).ok()?;
        Some(sys::kind_from_mode(st.st_mode as sys::Mode) == EntryKind::SymLink)
    }

    /// `node_modules` must be an absolute path.
    pub(crate) fn at(node_modules: &ZStr) -> Option<LinkedNodeModules> {
        if Self::is_at(node_modules) != Some(true) {
            return None;
        }
        Some(LinkedNodeModules {
            real_path: if cfg!(windows) {
                Box::default()
            } else {
                LinkedMembers::real_path_of(node_modules.as_bytes())
            },
            abs_path: node_modules.as_bytes().into(),
        })
    }

    /// Returns true if the absolute `path` is at or inside this `node_modules`, and then rewrites
    /// it to start with the real target, which is where a relative symlink is resolved from.
    ///
    /// On Windows `path` is not rewritten, because a relative link resolves differently behind a
    /// junction than behind a symlink. A link out of this `node_modules` gets an absolute target.
    pub(crate) fn resolve(&self, path: &mut Path) -> bool {
        let Some(below) = bun_paths::strip_prefix(path, &self.abs_path) else {
            return false;
        };
        if !self.real_path.is_empty() {
            *path = Path::from_parts(&[&self.real_path, below]);
        }
        true
    }

    /// `folders` are the symlinked `node_modules` folders, relative to the project root, that a
    /// switch to the other linker would have cleared if they were real directories.
    pub(crate) fn warn_not_cleared(log_level: LogLevel, folders: &[Box<[u8]>]) {
        if log_level == LogLevel::Silent || folders.is_empty() {
            return;
        }
        for folder in folders {
            bun_core::warn!(
                "cannot clear symlink {}, packages from another linker remain",
                native_path(folder)
            );
        }
        bun_core::note!("remove the link and run 'bun install'");
    }
}

pub(crate) fn descend(dir: &Dir, alias: &[u8]) -> Option<Dir> {
    try_descend(dir, alias).ok()
}

fn try_descend(dir: &Dir, alias: &[u8]) -> sys::Maybe<Dir> {
    match strings::split_once_char(alias, b'/') {
        Some((scope, name)) if alias.first() == Some(&b'@') => {
            try_open_real_subdir(&try_open_real_subdir(dir, scope)?, name)
                .map_err(|err| err.with_path(alias))
        }
        _ => try_open_real_subdir(dir, alias),
    }
}

fn entry_kind_of(dir: &Dir, alias: &[u8]) -> EntryKind {
    match strings::split_once_char(alias, b'/') {
        Some((scope, name)) if alias.first() == Some(&b'@') => match open_real_subdir(dir, scope) {
            Some(scope_dir) => lstat_kind(&scope_dir, name),
            None => EntryKind::Unknown,
        },
        _ => lstat_kind(dir, alias),
    }
}

fn open_real_subdir(dir: &Dir, name: &[u8]) -> Option<Dir> {
    try_open_real_subdir(dir, name).ok()
}

/// `ENOTDIR` for a link. The path of an error is `name`.
fn try_open_real_subdir(dir: &Dir, name: &[u8]) -> sys::Maybe<Dir> {
    match try_lstat_kind(dir, name) {
        Ok(EntryKind::Directory) => dir.open_at_with(name, O::RDONLY | O::CLOEXEC | O::NOFOLLOW),
        Ok(_) => Err(sys::Error::from_code(E::ENOTDIR, sys::Tag::open)),
        Err(err) => Err(err),
    }
    .map_err(|err| err.with_path(name))
}

fn lstat_kind(dir: &Dir, name: &[u8]) -> EntryKind {
    try_lstat_kind(dir, name).unwrap_or(EntryKind::Unknown)
}

fn try_lstat_kind(dir: &Dir, name: &[u8]) -> sys::Maybe<EntryKind> {
    #[cfg(not(windows))]
    let st = sys::lstatat(dir.fd(), &ZBox::from_bytes(name))?;
    // `sys::lstatat` fstats the opened reparse point, which reports junctions as directories.
    #[cfg(windows)]
    let st = {
        let mut dir_buf = bun_paths::path_buffer_pool::get();
        let dir_path = dir.get_fd_path(&mut dir_buf)?;
        sys::lstat(&bun_paths::Path::join(&[&*dir_path, name]))?
    };
    Ok(sys::kind_from_mode(st.st_mode as sys::Mode))
}

pub(crate) fn entry_kind(dir: &Dir, name: &[u8], kind: EntryKind) -> EntryKind {
    if kind != EntryKind::Unknown {
        return kind;
    }
    lstat_kind(dir, name)
}

fn read_entries(dir: &Dir) -> Vec<(Box<[u8]>, EntryKind)> {
    read_entries_and_leftovers(dir, false)
}

/// Returns true if `name` is a temporary name that an interrupted install can leave behind: a
/// `StagingPath`, an `OldModules`, or something that `move_aside` renamed.
pub(crate) fn is_leftover(name: &[u8]) -> bool {
    name.starts_with(StagingPath::PREFIX.as_bytes())
        || name.starts_with(OldModules::PREFIX.as_bytes())
        || name.starts_with(crate::package_install::MOVED_ASIDE_PREFIX.as_bytes())
}

/// Skips names that start with a dot. `leftovers` keeps the ones that `is_leftover` matches.
fn read_entries_and_leftovers(dir: &Dir, leftovers: bool) -> Vec<(Box<[u8]>, EntryKind)> {
    let mut out = Vec::new();
    let mut iter = sys::iterate_dir(dir.fd());
    while let Ok(Some(entry)) = iter.next() {
        let name = entry.name.slice_u8();
        if name.first() == Some(&b'.') && !(leftovers && is_leftover(name)) {
            continue;
        }
        let kind = entry_kind(dir, name, entry.kind());
        if kind == EntryKind::Directory || kind == EntryKind::SymLink {
            out.push((name.into(), kind));
        }
    }
    out
}

fn scan_folder(
    dir: Dir,
    folder_path: &[u8],
    touched: bool,
    keep: &dyn Fn(&Entry) -> bool,
    plan: &mut Plan,
) -> usize {
    let folder_idx = plan.push_folder(folder_path, FolderKind::NodeModules);
    plan.folders[folder_idx].touched = touched;
    let mut alias = Vec::new();
    for (name, kind) in read_entries_and_leftovers(&dir, plan.leftovers) {
        if name.first() == Some(&b'.') {
            plan.remove(folder_idx, &name, kind);
            continue;
        }
        if name.first() == Some(&b'@') && kind == EntryKind::Directory {
            let scope_dir = dir.open_at(&name).map_err(|err| err.with_path(&name));
            let Some(scope_dir) = plan.opened(folder_path, scope_dir) else {
                continue;
            };
            let scope_path = join(folder_path, &name);
            let scope_idx = plan.push_folder(&scope_path, FolderKind::Scope { parent: folder_idx });
            for (inner, inner_kind) in read_entries_and_leftovers(&scope_dir, plan.leftovers) {
                if inner.first() == Some(&b'.') {
                    plan.remove(scope_idx, &inner, inner_kind);
                    continue;
                }
                alias.clear();
                alias.extend_from_slice(&name);
                alias.push(b'/');
                alias.extend_from_slice(&inner);
                let entry = Entry {
                    dir: &scope_dir,
                    alias: &alias,
                    name: &inner,
                    kind: inner_kind,
                };
                plan.checked += 1;
                if !keep(&entry) {
                    plan.remove(scope_idx, &inner, inner_kind);
                }
            }
            plan.retain(scope_idx, scope_dir);
            continue;
        }
        let entry = Entry {
            dir: &dir,
            alias: &name,
            name: &name,
            kind,
        };
        plan.checked += 1;
        if !keep(&entry) {
            plan.remove(folder_idx, &name, kind);
        }
    }
    plan.retain(folder_idx, dir);
    folder_idx
}

fn importer_roots(manager: &PackageManager, keep: &dyn Fn(PackageID) -> bool) -> Vec<PackageID> {
    let pkg_res = manager.lockfile.packages.items_resolution();
    (pkg_res.ids())
        .filter(|&id| {
            (id == PackageID::ROOT || pkg_res[id].tag == ResolutionTag::Workspace)
                && !is_pruned_workspace(manager, id)
                && keep(id)
        })
        .collect()
}

fn wanted_packages(manager: &PackageManager, selection: Option<&Selection>) -> IdSet<PackageID> {
    let lockfile: &Lockfile = &manager.lockfile;
    let resolutions = lockfile.buffers.resolutions.as_slice();
    let options = reachable::Options::install(manager);
    let mut wanted = if manager.summary.pruned_workspaces.is_empty() {
        reachable::packages(lockfile, resolutions, options)
    } else {
        let roots = importer_roots(manager, &|_| true);
        reachable::packages_from(lockfile, resolutions, &roots, Skip::WorkspaceEdges, options)
    };
    if let Some(sel) = selection {
        let unselected = importer_roots(manager, &|id| !sel.selected.is_set(id));
        if !unselected.is_empty() {
            let full = reachable::Options {
                dev: true,
                optional: true,
                peer: true,
                optional_peer: true,
                ..options
            };
            let protected = reachable::packages_from(
                lockfile,
                resolutions,
                &unselected,
                Skip::WorkspaceEdges,
                full,
            );
            wanted.set_union(&protected);
        }
    }
    wanted
}

fn build_store_with(manager: &mut PackageManager, features: InstallFeatures) -> Store {
    with_install_features(manager, features, |manager| {
        handle_oom(build_whole_store(&*manager, &manager.lockfile))
    })
}

fn push_store_entry_names(
    lockfile: &Lockfile,
    store: &Store,
    wanted: &IdSet<PackageID>,
    names: &mut Vec<Box<[u8]>>,
) {
    let pkg_res = lockfile.packages.items_resolution();
    let node_pkg_ids = store.nodes.items_pkg_id();
    let entry_nested_folder = store.entries.items_nested_folder();
    names.reserve(store.entries.len());
    let mut name: Vec<u8> = Vec::new();
    for (entry_id, &node_id) in store.entries.items_node_id().iter_enumerated() {
        let pkg_id = node_pkg_ids[node_id];
        if matches!(
            pkg_res[pkg_id].tag,
            ResolutionTag::Root | ResolutionTag::Workspace
        ) || entry_nested_folder[entry_id]
            || !wanted.is_set(pkg_id)
        {
            continue;
        }
        name.clear();
        name.push_fmt(format_args!(
            "{}",
            store_entry::fmt_store_path(entry_id, store, lockfile)
        ));
        names.push(name.as_slice().into());
    }
}

// Peer hashes differ between a full install and one narrowed by `--production`/`--omit`; entries laid out by either stay.
// Also returns the store built with this run's options, which is always the last one built.
fn store_entry_names(
    manager: &mut PackageManager,
    wanted: &IdSet<PackageID>,
) -> (Vec<Box<[u8]>>, Option<Store>) {
    if manager.lockfile.packages.len() == 0 {
        return (Vec::new(), None);
    }
    let own = install_features(manager);
    let full = full_install_features(own);
    let mut names: Vec<Box<[u8]>> = Vec::new();
    let mut own_store = None;
    for features in [Some(full), (own != full).then_some(own)]
        .into_iter()
        .flatten()
    {
        let store = build_store_with(manager, features);
        push_store_entry_names(&manager.lockfile, &store, wanted, &mut names);
        own_store = Some(store);
    }
    sort_names(&mut names);
    names.dedup();
    (names, own_store)
}

fn direct_aliases(
    manager: &PackageManager,
    pkg_id: PackageID,
    linked: &mut reachable::Linked,
) -> Vec<Box<[u8]>> {
    let lockfile: &Lockfile = &manager.lockfile;
    let buf = lockfile.buffers.string_bytes.as_slice();
    let deps = lockfile.buffers.dependencies.as_slice();
    let resolutions = lockfile.buffers.resolutions.as_slice();
    let dependency_lists = lockfile.packages.items_dependencies();
    let slice = dependency_lists[pkg_id];
    let mut is_filtered = |dep_id: DependencyID, declarer: PackageID| {
        is_filtered_dependency_or_workspace(
            dep_id,
            declarer,
            &[],
            true,
            manager,
            lockfile,
            resolutions,
            linked,
        )
    };
    let mut direct: Vec<Box<[u8]>> = Vec::new();
    for dep_id in slice.ids() {
        // `build_store` links a peer that `--omit=peer` leaves out when an ancestor provides it.
        let dep = &deps[dep_id];
        let is_omitted_peer = dep.behavior.is_peer()
            && !(dep.behavior).is_placed(manager.options.local_package_features);
        let is_linked = if is_omitted_peer {
            [pkg_id, PackageID::ROOT].into_iter().any(|ancestor| {
                let rows = dependency_lists[ancestor];
                rows.ids().any(|row| {
                    deps[row].name_hash == dep.name_hash
                        && !deps[row].behavior.is_peer()
                        && !is_filtered(row, ancestor)
                })
            })
        } else {
            !is_filtered(dep_id, pkg_id)
        };
        if !is_linked {
            continue;
        }
        if resolutions[dep_id].within(dependency_lists).is_none() {
            continue;
        }
        direct.push(deps[dep_id].name.slice(buf).into());
    }
    sort_names(&mut direct);
    direct.dedup();
    direct
}

fn public_hoist_matches(manager: &PackageManager, alias: &[u8]) -> bool {
    manager
        .options
        .public_hoist_pattern
        .as_ref()
        .is_some_and(|pattern| pattern.is_match(alias))
}

fn plan_isolated(
    manager: &mut PackageManager,
    workspace_names: &[Box<[u8]>],
    selection: Option<&Selection>,
    plan: &mut Plan,
) {
    let wanted = wanted_packages(manager, selection);
    let (names, store) = store_entry_names(manager, &wanted);
    plan.store = store;
    let manager: &PackageManager = manager;

    let mut removed_store: Vec<Box<[u8]>> = Vec::new();
    if let Some(store) = open_workspace_folder(STORE_DIR, plan) {
        let store_idx = plan.push_folder(STORE_DIR, FolderKind::Store);
        for (name, kind) in read_entries(&store) {
            if &*name == b"node_modules" {
                continue;
            }
            plan.checked += 1;
            if contains(&names, &name) {
                plan_store_entry_leftovers(&store, &name, plan);
                continue;
            }
            plan.remove(store_idx, &name, kind);
            removed_store.push(name);
        }
        plan.retain(store_idx, store);
    }
    sort_names(&mut removed_store);
    let store_touched = !removed_store.is_empty();

    let lockfile: &Lockfile = &manager.lockfile;
    let pkg_res = lockfile.packages.items_resolution();
    let mut linked = reachable::Linked::default();
    for pkg_id in pkg_res.ids() {
        let folder_path: Box<[u8]> = match pkg_res[pkg_id].tag {
            ResolutionTag::Root if pkg_id == PackageID::ROOT => b"node_modules".as_slice().into(),
            _ => match workspace_node_modules(lockfile, pkg_id) {
                Some(folder_path) => folder_path,
                None => continue,
            },
        };
        if selection.is_some_and(|sel| !sel.selected.is_set(pkg_id)) {
            continue;
        }
        if is_pruned_workspace(manager, pkg_id) {
            continue;
        }
        let dir = if pkg_id == PackageID::ROOT {
            Dir::open(&folder_path).ok()
        } else {
            open_workspace_folder(&folder_path, plan)
        };
        let Some(dir) = dir else {
            continue;
        };
        let direct = direct_aliases(manager, pkg_id, &mut linked);
        let folder_idx = scan_folder(
            dir,
            &folder_path,
            store_touched,
            &|entry| {
                contains(&direct, entry.alias)
                    || (entry.kind != EntryKind::SymLink && contains(workspace_names, entry.alias))
                    || public_hoist_matches(manager, entry.alias)
                    || (entry.kind == EntryKind::SymLink
                        && store_link_target(entry.dir, entry.name)
                            .is_some_and(|target| contains(&removed_store, &target)))
                    || is_patch_copy(manager, entry)
            },
            plan,
        );
        plan.folders[folder_idx].direct = Some(direct);
    }
}

/// Returns true if `entry` is a copy that `bun patch` made for editing, which `bun patch --commit`
/// removes. Such a copy only exists for a package whose store entry is a symlink into the global
/// store.
fn is_patch_copy(manager: &PackageManager, entry: &Entry) -> bool {
    if entry.kind != EntryKind::Directory {
        return false;
    }
    let Some((name, Some(version))) =
        (entry.dir.open_at(entry.name).ok()).and_then(|package| installed_package_json(&package))
    else {
        return false;
    };
    let lockfile: &Lockfile = &manager.lockfile;
    let name_hash = bun_semver::semver_string::Builder::string_hash(&name);
    package_for_folder(lockfile, name_hash, &version).is_ok_and(|pkg| {
        isolated_store_folders(manager, lockfile, pkg.meta.id, PackageID::ROOT).is_empty()
    })
}

fn has_leftovers(dir: &Dir) -> bool {
    read_entries_and_leftovers(dir, true)
        .iter()
        .any(|(name, kind)| match name.first() {
            Some(b'.') => true,
            Some(b'@') if *kind == EntryKind::Directory => dir.open_at(name).is_ok_and(|scope| {
                read_entries_and_leftovers(&scope, true)
                    .iter()
                    .any(|(inner, _)| inner.first() == Some(&b'.'))
            }),
            _ => false,
        })
}

/// Removes staging paths that a killed install left next to the package of a store entry we keep.
fn plan_store_entry_leftovers(store: &Dir, entry: &[u8], plan: &mut Plan) {
    if !plan.leftovers {
        return;
    }
    let node_modules = join(entry, b"node_modules");
    // `scan_folder` keeps every folder open until the plan runs, so only scan entries that need it.
    if !(store.open_at(&node_modules)).is_ok_and(|dir| has_leftovers(&dir)) {
        return;
    }
    // A second handle, because the first one has been read to the end.
    if let Ok(dir) = store.open_at(&node_modules) {
        let checked = plan.checked;
        scan_folder(dir, &join(STORE_DIR, &node_modules), false, &|_| true, plan);
        plan.checked = checked;
    }
}

fn store_link_target(dir: &Dir, name: &[u8]) -> Option<Box<[u8]>> {
    let z = ZBox::from_bytes(name);
    let mut buf = bun_paths::path_buffer_pool::get();
    let len = sys::readlinkat(dir.fd(), &z, buf.as_mut_slice()).ok()?;
    let mut components = bun_paths::components(&buf.as_slice()[..len]);
    while let Some(component) = components.next() {
        if component == b".bun" {
            return components
                .next()
                .filter(|entry| strings::contains_char(entry, b'@'))
                .map(Into::into);
        }
    }
    None
}

fn remove_link(dir: &Dir, name: &[u8]) -> sys::Maybe<()> {
    let z = &ZBox::from_bytes(name);
    let result = sys::unlinkat(dir.fd(), z);
    #[cfg(windows)]
    let result = result.or_else(|_| sys::rmdirat(dir.fd(), z));
    result
}

/// `path` is a directory that the installer creates itself, so a symlink at that path came with the
/// project.
pub(crate) fn remove_planted_link(dir: &Dir, path: &ZStr) -> sys::Maybe<()> {
    #[cfg(not(windows))]
    let (stat, remove) = (sys::lstatat(dir, path), || sys::unlinkat(dir, path));
    // `lstatat` reports a junction as a directory. On Windows, every caller passes a `path` that's
    // relative to the cwd.
    #[cfg(windows)]
    let (stat, remove) = (sys::lstat(path), || {
        let _ = dir;
        sys::unlink(path).or_else(|_| sys::rmdir(path))
    });
    match stat {
        Ok(st) if sys::kind_from_mode(st.st_mode as sys::Mode) == EntryKind::SymLink => remove(),
        // Below a plain file there is no link either.
        Err(err) if !matches!(err.get_errno(), E::ENOENT | E::ENOTDIR) => Err(err),
        _ => Ok(()),
    }
}

/// For each component of `path` (absolute, or from the cwd) after `path[..real_len]`.
pub(crate) fn remove_planted_links(path: &[u8], mut real_len: usize) -> sys::Maybe<()> {
    let separators: &[u8] = if cfg!(windows) { b"/\\" } else { b"/" };
    while real_len < path.len() {
        let rest = &path[real_len + 1..];
        real_len += 1 + strings::index_of_any(rest, separators).unwrap_or(rest.len());
        remove_planted_link(&Dir::cwd(), &Path::from(&path[..real_len]))?;
    }
    Ok(())
}

/// An install only needs the package out of the way of `require`. `bun prune` has to delete it.
fn delete_folder(
    manager: &PackageManager,
    dir: &Dir,
    folder: &[u8],
    name: &[u8],
) -> sys::Maybe<()> {
    // A file may be busy for a moment.
    let Err(err) = dir.delete_tree(name).or_else(|_| dir.delete_tree(name)) else {
        return Ok(());
    };
    let moved = (manager.subcommand != Subcommand::Prune)
        .then(|| move_aside(dir, &ZBox::from_bytes(name), bun_core::fast_random()))
        .flatten();
    let Some(moved) = moved.map(|moved| moved.keep()) else {
        return Err(err);
    };
    if PackageManager::prints_warnings() {
        bun_core::warn!(
            "failed to remove {}: {}, moved it to {}",
            native_path(&join(folder, name)),
            BStr::new(err.name()),
            native_path(&join(folder, &moved)),
        );
    }
    Ok(())
}

/// Returns true if `folder` was read to its end and has no entry that is spelled like `name`.
fn lacks(folder: &[u8], name: &[u8]) -> bool {
    Dir::open(folder).is_ok_and(|dir| {
        let mut iter = sys::iterate_dir(dir.fd());
        loop {
            match iter.next() {
                Ok(Some(entry)) if entry.name.slice_u8() != name => {}
                Ok(None) => return true,
                _ => return false,
            }
        }
    })
}

/// A volume that ignores case finds the dependency `react` under `React`.
fn is_misspelled_dependency(lockfile: &Lockfile, alias: &[u8]) -> bool {
    let buf = lockfile.buffers.string_bytes.as_slice();
    (lockfile.buffers.dependencies.iter())
        .any(|dep| dep.name.slice(buf).eq_ignore_ascii_case(alias))
        && match strings::split_once_char(alias, b'/') {
            Some((scope, name)) => lacks(ROOT_DIR, scope) || lacks(&join(ROOT_DIR, scope), name),
            None => lacks(ROOT_DIR, alias),
        }
}

/// Removes the package `alias` from the root `node_modules`, if it is there.
pub(crate) fn remove_top_level(manager: &PackageManager, node_modules: &Dir, alias: &[u8]) {
    if is_misspelled_dependency(&manager.lockfile, alias) {
        return;
    }
    let report = Report::Error(&manager.removals);
    // Don't go through a symlink at `@scope`.
    if let Some((scope, _)) = strings::split_once_char(alias, b'/') {
        let path = join(ROOT_DIR, scope);
        if let Err(err) = remove_planted_link(&Dir::cwd(), &ZBox::from_bytes(&path)) {
            return report.failed_to("remove", &path, &err);
        }
    }
    let result = match sys::lstatat(node_modules, &ZBox::from_bytes(alias)) {
        Err(err) if is_absent(&err) => Ok(()),
        _ => delete_folder(manager, node_modules, ROOT_DIR, alias),
    };
    report.is_gone(ROOT_DIR, alias, result);
    manager.removals.removed_package(ROOT_DIR, alias);
}

/// Returns true if `require` would find the dependency `alias` further up, were it not in `folder`.
fn hides_dependency(lockfile: &Lockfile, folder: &[u8], alias: &[u8]) -> bool {
    let hash = bun_semver::semver_string::Builder::string_hash(alias);
    (lockfile.buffers.dependencies.iter()).any(|dep| dep.name_hash == hash)
        && (bun_paths::ancestors(folder).chain([b".".as_slice()]))
            .skip_while(|dir| bun_paths::basename(dir) != ROOT_DIR)
            // That `node_modules` and the folder that has it.
            .skip(2)
            .map(|dir| Path::resolve(&[bun_core::top_level_dir(), dir, ROOT_DIR, alias]))
            .any(|path| !is_dangling(&Dir::cwd(), &path))
}

fn execute(plan: &Plan, quiet: bool, manager: &PackageManager) -> usize {
    let removals = &manager.removals;
    let mut failed = 0usize;
    let mut removed_from = handle_oom(DynamicBitSet::init_empty(plan.folders.len()));

    for removal in &plan.removals {
        let dir = plan.dir(removal.folder);
        let folder = &plan.folders[removal.folder].path;
        let result = match removal.kind {
            EntryKind::SymLink => remove_link(dir, &removal.name),
            _ => delete_folder(manager, dir, folder, &removal.name),
        };
        let is_named = (manager.update_requests.iter()).any(|it| *it.name == *removal.alias);
        // What an install drops on its way may be in use. It may stay, unless it hides a package.
        let report = if is_named
            || (result.is_err() && hides_dependency(&manager.lockfile, folder, &removal.alias))
        {
            Report::Error(removals)
        } else {
            Report::housekeeping(manager)
        };
        if !report.is_gone(folder, &removal.name, result) {
            failed += 1;
            continue;
        }
        if is_named {
            removals.removed_package(folder, &removal.name);
        }
        if !quiet {
            plan.print_row(removal);
        }
        removed_from.set(removal.folder);
    }

    for (idx, folder) in plan.folders.iter().enumerate() {
        let FolderKind::Scope { parent } = folder.kind else {
            continue;
        };
        if !removed_from.is_set(idx) {
            continue;
        }
        rmdir(plan.dir(parent), plan.scope_name(idx, parent));
    }

    failed
}

fn rmdir(dir: &Dir, name: &[u8]) {
    let z = ZBox::from_bytes(name);
    let _ = sys::rmdirat(dir.fd(), &z);
}

fn is_dangling(dir: &Dir, name: &[u8]) -> bool {
    let z = ZBox::from_bytes(name);
    match sys::fstatat(dir.fd(), &z) {
        Ok(_) => false,
        Err(err) => matches!(err.get_errno(), E::ENOENT | E::ENOTDIR),
    }
}

/// Returns whether a link was removed.
fn unlink_links(
    dir: &Dir,
    path: &[u8],
    report: Report,
    should_unlink: &dyn Fn(&Dir, &[u8], &[u8]) -> bool,
) -> bool {
    let mut alias = Vec::new();
    let mut unlinked = false;
    for (name, kind) in read_entries(dir) {
        match kind {
            EntryKind::SymLink => {
                if should_unlink(dir, &name, &name) {
                    unlinked |= report.is_gone(path, &name, remove_link(dir, &name));
                }
            }
            EntryKind::Directory if name.first() == Some(&b'@') => {
                let Some(scope_dir) = report.opened(&join(path, &name), dir.open_at(&name)) else {
                    continue;
                };
                let mut unlinked_from_scope = false;
                for (inner, inner_kind) in read_entries(&scope_dir) {
                    if inner_kind != EntryKind::SymLink {
                        continue;
                    }
                    alias.clear();
                    alias.extend_from_slice(&name);
                    alias.push(b'/');
                    alias.extend_from_slice(&inner);
                    if should_unlink(&scope_dir, &alias, &inner) {
                        unlinked_from_scope |=
                            report.is_gone(path, &alias, remove_link(&scope_dir, &inner));
                    }
                }
                drop(scope_dir);
                if unlinked_from_scope {
                    rmdir(dir, &name);
                }
                unlinked |= unlinked_from_scope;
            }
            _ => {}
        }
    }
    unlinked
}

/// Removes the links in `node_modules/.bun/node_modules` that an earlier install created for names
/// that `hoistPattern` no longer matches.
pub(crate) fn unlink_unhoisted(manager: &PackageManager) {
    let Some(pattern) = &manager.options.hoist_pattern else {
        return;
    };
    let path = join(STORE_DIR, b"node_modules");
    let report = Report::housekeeping(manager);
    if let Some(hidden) = report.opened(&path, Dir::open(&path)) {
        unlink_links(&hidden, &path, report, &|_, alias, _| {
            !pattern.is_match(alias)
        });
    }
}

// An install that skips a dependency (`--omit`, `--os`, `--cpu`) still installs its dependent.
fn unlink_removed_dependencies(store: &Dir, report: Report) {
    for (entry, kind) in read_entries(store) {
        if kind != EntryKind::Directory || &*entry == b"node_modules" {
            continue;
        }
        let path = join(&join(STORE_DIR, &entry), b"node_modules");
        let node_modules = try_open_real_subdir(store, &entry)
            .and_then(|entry_dir| try_open_real_subdir(&entry_dir, b"node_modules"));
        let Some(node_modules) = report.opened(&path, node_modules) else {
            continue;
        };
        unlink_links(&node_modules, &path, report, &|dir, _, name| {
            is_dangling(dir, name)
        });

        // A dependency with the package's own name is linked inside the package.
        let (package, _) = split_store_key(&entry);
        let path = join(&path, &package);
        let Some(package_dir) = report.opened(&path, try_descend(&node_modules, &package)) else {
            continue;
        };
        let path = join(&path, b"node_modules");
        let nested = try_open_real_subdir(&package_dir, b"node_modules");
        let Some(nested) = report.opened(&path, nested) else {
            continue;
        };
        let unlinked = unlink_links(&nested, &path, report, &|dir, alias, name| {
            alias == &*package && is_dangling(dir, name)
        });
        drop(nested);
        if unlinked {
            rmdir(&package_dir, b"node_modules");
        }
    }
}

/// Removes the links in `node_modules/.bin` (on Windows the shim pairs) whose target is gone.
/// A dangling link is kept while its package is still installed, because the package's build step
/// creates the file. Returns true if a link was removed.
pub(crate) fn prune_bins(manager: &PackageManager, node_modules: &Dir, path: &[u8]) -> bool {
    let bin_path = join(path, b".bin");
    let bin = try_open_real_subdir(node_modules, b".bin");
    (Report::unopened(manager).opened(&bin_path, bin)).is_some_and(|bin| {
        remove_bins(
            manager,
            &bin,
            &bin_path,
            Bins::OfMissingPackages(node_modules),
        )
    })
}

/// Which links `remove_bins` removes.
#[derive(Clone, Copy)]
enum Bins<'a> {
    /// The `node_modules` that has the `.bin`.
    OfMissingPackages(&'a Dir),
    DanglingGlobal,
    /// The absolute path of a package.
    Into(&'a [u8]),
}

/// Returns true if the package that should contain `path` exists. `path` is relative to
/// `node_modules`. The package's folder comes after the last `node_modules` component of `path`,
/// because it can be in a store entry.
fn leads_into_package(node_modules: &Dir, path: &[u8]) -> bool {
    let mut folders: Vec<&[u8]> = (bun_paths::ancestors(path).skip(1))
        .take_while(|folder| bun_paths::basename(folder) != b"node_modules")
        .collect();
    folders.pop_if(|outermost| bun_paths::basename(outermost).starts_with(b"@"));
    (folders.last()).is_some_and(|package| !is_dangling(node_modules, package))
}

/// The folder also has files that Bun didn't create, so only links into the global `node_modules`
/// are removed.
pub(crate) fn prune_global_bins(manager: &PackageManager) {
    remove_global_bins(manager, Bins::DanglingGlobal);
}

/// Goes by where the links lead, because package.json may have changed since they were made.
pub fn unlink_global_bins(manager: &PackageManager, package: &[u8]) {
    manager.removals.packages.borrow_mut().push(package.into());
    remove_global_bins(manager, Bins::Into(package));
}

fn remove_global_bins(manager: &PackageManager, bins: Bins) {
    let bin_path: &[u8] = manager.options.bin_path;
    if let Some(bin) = Report::unopened(manager).opened(bin_path, Dir::open(bin_path)) {
        remove_bins(manager, &bin, bin_path, bins);
    }
}

/// Returns true if `name` is gone. `target` is absolute.
fn remove_bin(
    manager: &PackageManager,
    bin: &Dir,
    bin_path: &[u8],
    name: &[u8],
    target: &[u8],
) -> bool {
    let removals = &manager.removals;
    let report = if (removals.packages.borrow().iter())
        .any(|package| bun_paths::strip_prefix(target, package).is_some())
    {
        Report::Error(removals)
    } else {
        Report::housekeeping(manager)
    };
    report.is_gone(bin_path, name, remove_link(bin, name))
}

#[cfg(not(windows))]
fn remove_bins(manager: &PackageManager, bin: &Dir, bin_path: &[u8], bins: Bins) -> bool {
    // A folder without search permission can be listed, and nothing more.
    if let Err(err) = sys::fstatat(bin.fd(), bun_core::zstr!(".")) {
        Report::unopened(manager).failed_to("open", bin_path, &err);
        return false;
    }
    let mut link = bun_paths::path_buffer_pool::get();
    let mut links: Vec<[Box<[u8]>; 2]> = Vec::new();
    let mut iter = sys::iterate_dir(bin.fd());
    while let Ok(Some(entry)) = iter.next() {
        let name = entry.name.slice_u8();
        if entry_kind(bin, name, entry.kind()) != EntryKind::SymLink
            || !(matches!(bins, Bins::Into(_)) || is_dangling(bin, name))
        {
            continue;
        }
        let Ok(len) = sys::readlinkat(bin.fd(), entry.name.as_zstr(), link.as_mut_slice()) else {
            continue;
        };
        let target = &link[..len];
        let leads_into = |folder: &[u8]| {
            let path = ZBox::from_bytes(join(bin_path, name));
            crate::bin_real::Linker::link_leads_into(&path, target, folder)
        };
        let stays = match bins {
            Bins::OfMissingPackages(parent) => {
                (target.strip_prefix(b"../")).is_some_and(|path| leads_into_package(parent, path))
            }
            Bins::DanglingGlobal => {
                !leads_into(&Path::from_parts(&[bun_core::top_level_dir(), ROOT_DIR]))
            }
            Bins::Into(package) => !leads_into(package),
        };
        if !stays {
            links.push([name.into(), target.into()]);
        }
    }
    let mut removed = false;
    for [name, target] in &links {
        let target = Path::resolve(&[bun_core::top_level_dir(), bin_path, target]);
        removed |= remove_bin(manager, bin, bin_path, name, &target);
    }
    removed
}

// For the `.bunx` layout, see windows-shim/BinLinkingShim.rs. Only Bun writes these files,
// including in the global folder.
#[cfg(windows)]
fn remove_bins(manager: &PackageManager, bin: &Dir, bin_path: &[u8], bins: Bins) -> bool {
    let mut shims: Vec<Box<[u8]>> = Vec::new();
    let mut iter = sys::iterate_dir(bin.fd());
    while let Ok(Some(entry)) = iter.next() {
        let name = entry.name.slice_u8();
        if let Some(stem) = name.strip_suffix(b".bunx") {
            shims.push(stem.into());
        }
    }
    drop(iter);
    let mut removed = false;
    let mut file_name: Vec<u8> = Vec::new();
    for stem in &shims {
        file_name.clear();
        file_name.extend_from_slice(stem);
        file_name.extend_from_slice(b".bunx");
        let Ok(shim) = sys::File::read_from(bin.fd(), &file_name) else {
            continue;
        };
        let Some(target_len) = shim.chunks_exact(2).position(|unit| unit == [b'"', 0]) else {
            continue;
        };
        let target = strings::to_utf8_alloc_from_le_bytes(&shim[..target_len * 2]);
        let abs_target = Path::resolve(&[bun_core::top_level_dir(), bin_path, b"..", &target]);
        let stays = match bins {
            Bins::OfMissingPackages(parent) => {
                !is_dangling(parent, &target) || leads_into_package(parent, &target)
            }
            Bins::DanglingGlobal => !is_dangling(bin, &abs_target),
            Bins::Into(package) => bun_paths::strip_prefix(&abs_target, package).is_none(),
        };
        if stays {
            continue;
        }
        removed |= remove_bin(manager, bin, bin_path, &file_name, &abs_target);
        file_name.truncate(stem.len());
        file_name.extend_from_slice(b".exe");
        // A running `.exe` cannot be deleted, and a tool may be uninstalling itself.
        removed |= remove_link(bin, &file_name).is_ok();
    }
    removed
}

/// `dest` is a copy of the folder `src` without its `node_modules`. Entries in a folder that can't
/// be listed are kept.
pub(crate) fn remove_entries_missing_from(src: &Dir, dest: &Dir) {
    fn list(dir: &Dir) -> Option<Vec<(Box<[u8]>, EntryKind)>> {
        let mut entries = Vec::new();
        let mut iter = sys::iterate_dir(dir.fd());
        while let Some(entry) = iter.next().ok()? {
            entries.push((entry.name.slice_u8().into(), entry.kind()));
        }
        Some(entries)
    }
    let Some(src_entries) = list(src) else {
        return;
    };
    let Some(dest_entries) = list(dest) else {
        return;
    };
    let mut names: Vec<Box<[u8]>> = src_entries.into_iter().map(|(name, _)| name).collect();
    sort_names(&mut names);

    let flags = O::RDONLY | O::CLOEXEC | O::NOFOLLOW;
    for (name, kind) in &dest_entries {
        if &**name == b"node_modules" {
            continue;
        }
        let kind = entry_kind(dest, name, *kind);
        // Every symlink is removed, because `lay_folder_links` recreates them.
        if kind == EntryKind::SymLink || !contains(&names, name) {
            let _ = dest.delete_tree(name);
        } else if kind == EntryKind::Directory
            && let (Ok(src), Ok(dest)) = (
                src.open_at_with(name, flags),
                dest.open_at_with(name, flags),
            )
        {
            remove_entries_missing_from(&src, &dest);
        }
    }
}

/// Returns the indexes in `Plan::folders` of the folders that had a link removed from their `.bin`.
fn housekeeping(plan: &Plan, layout: Layout, manager: &PackageManager) -> Vec<usize> {
    let report = Report::housekeeping(manager);
    let mut lost_bins = Vec::new();
    for (idx, folder) in plan.folders.iter().enumerate() {
        if !folder.touched {
            continue;
        }
        match folder.kind {
            FolderKind::Scope { .. } => {}
            FolderKind::Store => {
                if layout != Layout::Isolated {
                    continue;
                }
                let path = join(&folder.path, b"node_modules");
                let hidden = try_open_real_subdir(plan.dir(idx), b"node_modules");
                if let Some(hidden) = report.opened(&path, hidden) {
                    unlink_links(&hidden, &path, report, &|dir, _, name| {
                        is_dangling(dir, name)
                    });
                }
                // The planner already read `plan.dir(idx)` to its end.
                if let Ok(store) = Dir::open(&folder.path) {
                    unlink_removed_dependencies(&store, report);
                }
            }
            FolderKind::NodeModules => {
                if let (Layout::Isolated, Some(direct)) = (layout, &folder.direct) {
                    if let Ok(dir) = Dir::open(&folder.path) {
                        unlink_links(&dir, &folder.path, report, &|dir, alias, name| {
                            if contains(direct, alias) {
                                return false;
                            }
                            if public_hoist_matches(manager, alias) {
                                return is_dangling(dir, name);
                            }
                            true
                        });
                    }
                }
                if prune_bins(manager, plan.dir(idx), &folder.path) {
                    lost_bins.push(idx);
                }
            }
        }
    }
    lost_bins
}

/// A removed package may have owned names in `.bin` and in `node_modules/.bun/node_modules`.
/// Relinks those names to the packages that an install with this run's options would link them to.
fn hand_over_names(plan: &Plan, lost_bins: &[usize], layout: Layout, manager: &PackageManager) {
    use crate::bin_real::{LinkOrder, link_free_bins};
    let lockfile: &Lockfile = &manager.lockfile;
    let buf = lockfile.buffers.string_bytes.as_slice();
    let deps = lockfile.buffers.dependencies.as_slice();
    let pkg_res = lockfile.packages.items_resolution();
    let lost_a_bin = |path: &[u8]| (lost_bins.iter()).any(|&idx| &*plan.folders[idx].path == path);
    let link_bins = |path: &[u8], mut placed: Vec<(LinkOrder<'_>, PackageID)>| {
        index_sort::sort_slice_unstable_by(&mut placed, |a, b| a.cmp(b));
        let placed: Vec<(&[u8], PackageID)> = (placed.iter())
            .map(|(order, pkg_id)| (order.dependency_name, *pkg_id))
            .collect();
        link_free_bins(lockfile, path, None, &placed);
    };

    if layout == Layout::Hoisted {
        if lost_bins.is_empty() {
            return;
        }
        let hoisted = HoistedTree::init(lockfile, true);
        let direct = handle_oom(LinkOrder::direct_packages(lockfile));
        for tree_id in hoisted.folders.ids() {
            let path = hoisted.path(tree_id);
            if !lost_a_bin(path) {
                continue;
            }
            let placed = (hoisted.expected(tree_id).iter())
                .filter_map(|&(alias, pkg_id)| {
                    let pkg_id = pkg_id.within(pkg_res)?;
                    let tag = pkg_res[pkg_id].tag;
                    Some((LinkOrder::new(direct.is_set(pkg_id), tag, alias), pkg_id))
                })
                .collect();
            link_bins(path, placed);
        }
        return;
    }

    let Some(store) = &plan.store else {
        return;
    };
    for (entry_id, entry_deps) in store.entries.items_dependencies().iter_enumerated() {
        if lost_bins.is_empty() {
            break;
        }
        // A workspace can have several store entries, but only one of them has its dependencies.
        if entry_deps.slice().is_empty() {
            continue;
        }
        let importer = store.pkg_id(entry_id);
        let path: Box<[u8]> = match workspace_node_modules(lockfile, importer) {
            Some(path) => path,
            None if entry_id == store_entry::Id::ROOT => ROOT_DIR.into(),
            None => continue,
        };
        if !lost_a_bin(&path) {
            continue;
        }
        let rows = lockfile.packages.items_dependencies()[importer];
        let placed = (entry_deps.slice().iter())
            .map(|dep| {
                let row = &deps[dep.dep_id];
                let pkg_id = store.pkg_id(dep.entry_id);
                let is_direct = rows.contains(dep.dep_id) && LinkOrder::declares(row.behavior);
                let tag = pkg_res[pkg_id].tag;
                (LinkOrder::new(is_direct, tag, row.name.slice(buf)), pkg_id)
            })
            .collect();
        link_bins(&path, placed);
    }

    if !(plan.folders.iter()).any(|folder| folder.touched && folder.kind == FolderKind::Store) {
        return;
    }
    let Some(store_dir) = open_workspace_folder(STORE_DIR, &mut Plan::default()) else {
        return;
    };
    let Some(hidden) = open_real_subdir(&store_dir, b"node_modules") else {
        return;
    };
    let mut taken: Vec<Box<[u8]>> = Vec::new();
    for (entry, kind) in read_entries(&hidden) {
        if kind != EntryKind::Directory || entry.first() != Some(&b'@') {
            taken.push(entry);
        } else if let Ok(scope_dir) = hidden.open_at(&entry) {
            let names = read_entries(&scope_dir);
            taken.extend(names.iter().map(|(name, _)| join_alias(&entry, name)));
        }
    }
    sort_names(&mut taken);
    let own_names = (store.entries.items_hoisted().iter_enumerated())
        .filter(|(_, hoisted)| **hoisted)
        .filter_map(|(entry_id, _)| Some((entry_id, store.dep_id(entry_id)?)));
    let other_names = (store.hidden_hoist_keys.iter()).map(|key| (key.entry_id, key.dep_id));
    let mut package = Path::new();
    for (entry_id, dep_id) in own_names.chain(other_names) {
        let pkg_id = store.pkg_id(entry_id);
        let name = deps[dep_id].name.slice(buf);
        if !extracted(pkg_res[pkg_id].tag) || contains(&taken, name) {
            continue;
        }
        package.clear();
        let store_path = store_entry::fmt_store_path(entry_id, store, lockfile);
        write!(package, "{store_path}/node_modules");
        package.push(lockfile.packages.items_name()[pkg_id].slice(buf));
        // An entry's folder name depends on its peers, which depend on the options of the install
        // that created it, so this run's name for the entry may not exist on disk.
        if !is_dangling(&store_dir, &package) {
            let _ = Installer::link_hidden_name(
                store,
                lockfile,
                entry_id,
                name,
                Strategy::ExpectExisting,
            );
        }
    }
}

/// The `node_modules/.old_modules-<hex>` folder, which contains the tree that the other linker
/// installed.
pub(crate) struct OldModules(pub(crate) Box<[u8]>);

/// Dropping it waits for the deletion to end.
pub(crate) struct OldModulesRemoval(Arc<WaitGroup>);

impl OldModules {
    pub(crate) const PREFIX: &'static str = ".old_modules-";

    /// Deletes it on another thread. Anything that can't be deleted stays until the next `bun
    /// prune`.
    pub(crate) fn remove(&self) -> OldModulesRemoval {
        let done = Arc::new(WaitGroup::init());
        WorkPool::go(
            (self.0.clone(), Pending::new(Arc::clone(&done))),
            |(name, _pending): (Box<[u8]>, Pending<Arc<WaitGroup>>)| {
                if let Ok(node_modules) = Dir::open(ROOT_DIR) {
                    let _ = node_modules.delete_tree(&name);
                }
            },
        );
        OldModulesRemoval(done)
    }
}

impl Drop for OldModulesRemoval {
    fn drop(&mut self) {
        self.0.wait();
    }
}
