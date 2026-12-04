//! A script finds packages and commands by their names in `node_modules`, and any dependency can
//! install anything under any name. While the scripts of dependencies run, such entries are moved
//! aside.

use core::cell::LazyCell;
use core::ops::ControlFlow;
use core::sync::atomic::Ordering;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use bun_collections::{DynamicBitSet, HashMap, StringArrayHashMap, StringHashMap};
use bun_core::env_var::BUN_INTERNAL_INSTALLING_PROJECTS;
use bun_core::{Global, Output, UnwrapOrOom as _, ZBox, strings};
use bun_paths::Path;
use bun_spawn::ctrl_c;
use bun_sys::{self as sys, Dir, E, EntryKind, Fd, File, FileLockMode, O};
use bun_threading::Guarded;

use crate::bin_real::BinConflict;
use crate::cache_publish::RenameRetry;
use crate::dependency::{self, Dependency, Tag, TagExt as _, Value};
use crate::isolated_install::Store;
use crate::isolated_install::installer::{append_workspace_path, is_link};
use crate::isolated_install::store::{EntryColumns as _, entry as store_entry};
use crate::lifecycle_script_runner::LifecycleScriptSubprocess;
use crate::lockfile::package::PackageColumns as _;
use crate::lockfile::{Lockfile, tree};
use crate::package_installer::{abs_node_modules_path, alias_is_safe_install_target, shared_trees};
use crate::package_manager_real::Options;
use crate::prune::{bin_target, entry_kind, open_real_subdir, store_entry_in, try_lstat_kind};
use crate::{DependencyID, PackageID, PackageManager, PackageNameHash, ResolutionTag};

/// In the `node_modules` of the project or of a workspace, where no dependency can write. It has
/// the layout of that folder.
const HELD_FOLDER: &[u8] = b".bun-held";

pub struct Names {
    /// Another package manager's lockfile can make a URL look like a registry package.
    not_from_registry: DynamicBitSet,
    /// The project, or a package that `trust` reached, asks for a package under another name.
    chosen: HashMap<PackageID, Vec<DependencyID>>,
    /// The packages that `trust` reached.
    loaded: DynamicBitSet,
    all_borrowed: OnceLock<StringHashMap<()>>,
}

/// Scripts in the same round run at the same time. No package depends on one of a later round.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Round {
    First,
    /// See `Writer::Stranger`. The scripts of `First` can load these packages.
    InStrangers,
    /// The package has a borrowed name itself, and stays where it is.
    Alone(tree::Id, DependencyID),
    /// The scripts of workspaces find everything.
    Project,
}

impl Names {
    pub(crate) fn of_project(lockfile: &Lockfile, options: &Options) -> Names {
        let dependencies = lockfile.buffers.dependencies.as_slice();
        let resolutions = lockfile.buffers.resolutions.as_slice();
        let empty = || DynamicBitSet::init_empty(lockfile.packages.len()).unwrap_or_oom();
        let mut names = Names {
            not_from_registry: empty(),
            chosen: HashMap::default(),
            loaded: empty(),
            all_borrowed: OnceLock::new(),
        };
        for ((row, dependency), &target) in (0..).zip(dependencies).zip(resolutions) {
            if keeps_its_place(lockfile, row)
                && let Some(source) = lockfile.packages.items_resolution().get(target as usize)
                && source.tag == ResolutionTag::Npm
                && (!can_take_by_name(dependency)
                    || can_be_from(lockfile, target, &dependency.version))
                && !lockfile.has_registry_url(
                    options,
                    lockfile.str(&lockfile.packages.items_name()[target as usize]),
                    source,
                )
            {
                names.not_from_registry.set(target as usize);
            }
        }
        for (declarer, rows) in (0..).zip(lockfile.packages.items_dependencies()) {
            let is_local = LazyCell::new(|| lockfile.is_local_declarer(declarer));
            for row in rows.begin()..rows.end() {
                let (dependency, target) = (&dependencies[row as usize], resolutions[row as usize]);
                if !names.is_called(lockfile, target, lockfile.str(&dependency.name))
                    && (*is_local
                        || ((is_replaced(lockfile, row)
                            || lockfile.is_added_by_package_extension(declarer, dependency))
                            && !has_twin(lockfile, declarer, dependency)
                            && !lockfile.is_folder_inside_declarer(row)))
                    && names.asks_for(lockfile, row, target)
                {
                    names.choose(lockfile, row);
                }
            }
        }
        names
    }

    /// Of a command that runs the scripts of the trusted packages and of `also`.
    pub fn of_install(manager: &PackageManager, also: &[PackageID]) -> Names {
        let lockfile = &*manager.lockfile;
        let (names, sources) = (
            lockfile.packages.items_name(),
            lockfile.packages.items_resolution(),
        );
        let mut this = Names::of_project(lockfile, &manager.options);
        let mut trusted = also.to_vec();
        for &id in also {
            this.loaded.set(id as usize);
        }
        let rows = (lockfile.buffers.dependencies.iter()).zip(lockfile.buffers.resolutions.iter());
        for (dependency, &id) in rows {
            if !this.loaded.is_set_allow_out_of_bound(id as usize, true)
                && !is_project(lockfile, id)
                && lockfile.has_trusted_dependency(
                    &manager.options,
                    lockfile.str(&dependency.name),
                    lockfile.str(&names[id as usize]),
                    &sources[id as usize],
                )
            {
                this.loaded.set(id as usize);
                trusted.push(id);
            }
        }
        this.trust_with_peers(lockfile, trusted);
        this
    }

    /// Sources are built with the copies of their tools that the project happens to have. `folder`
    /// is where the trusted package `id` is installed.
    pub fn trust_tools(&mut self, lockfile: &Lockfile, id: PackageID, folder: &[u8]) {
        if tag_of(lockfile, id) == Some(ResolutionTag::Npm) || is_project(lockfile, id) {
            return;
        }
        let groups: &[&[u8]] = match tag_of(lockfile, id) == Some(ResolutionTag::Symlink) {
            // The lockfile has none of its dependencies.
            true => &[
                b"devDependencies",
                b"dependencies",
                b"optionalDependencies",
                b"peerDependencies",
            ],
            false => &[b"devDependencies"],
        };
        let path = Path::from_parts(&[folder, b"package.json"]);
        let Ok(contents) = File::read_from(Fd::cwd(), &path) else {
            return;
        };
        let source = bun_ast::Source::init_path_string(path.as_bytes(), contents.as_slice());
        crate::initialize_store();
        let Ok(json) =
            crate::bun_json::ParsedJson::parse_package_json(&source, &mut bun_ast::Log::init())
        else {
            return;
        };
        for tools in groups.iter().filter_map(|group| json.root.get(group)) {
            tools.for_each_property(|name, _, version| {
                let is_by_name = version.as_utf8_string_literal().is_some_and(|version| {
                    !version.trim_ascii_start().starts_with(b"npm:")
                        && matches!(Tag::infer(version), Tag::Npm | Tag::DistTag | Tag::Catalog)
                });
                let copies = self.copies_of(lockfile, name, is_by_name);
                self.trust_with_peers(lockfile, copies);
            });
        }
    }

    /// The packages in folders called `name` that are not loaded yet.
    fn copies_of(&self, lockfile: &Lockfile, name: &[u8], is_by_name: bool) -> Vec<PackageID> {
        let name_hash = bun_semver::string::Builder::string_hash(name);
        (lockfile.buffers.dependencies.iter())
            .zip(lockfile.buffers.resolutions.iter().copied())
            .filter(|&(dependency, id)| {
                dependency.name_hash == name_hash
                    && !self.loaded.is_set_allow_out_of_bound(id as usize, true)
                    && !is_project(lockfile, id)
                    && ((is_by_name && self.is_called(lockfile, id, name))
                        || self.is_chosen(lockfile, id, name))
            })
            .map(|(_, id)| id)
            .collect()
    }

    /// Which copy of a peer a package finds depends on where it is.
    fn trust_with_peers(&mut self, lockfile: &Lockfile, mut packages: Vec<PackageID>) {
        let mut seen: StringHashMap<()> = StringHashMap::default();
        while let Some(id) = packages.pop() {
            let mut peers = Vec::new();
            self.trust(lockfile, id, |row| {
                if lockfile.buffers.dependencies[row as usize]
                    .behavior
                    .is_peer()
                {
                    peers.push(row);
                }
            });
            for name in peers.into_iter().map(|peer| name_of(lockfile, peer)) {
                if !seen.get_or_put(name).unwrap_or_oom().found_existing {
                    packages.extend(self.copies_of(lockfile, name, true));
                }
            }
        }
    }

    /// Calls `visit` with each dependency of `package_id`, and of those, that got what it asks for.
    pub(crate) fn trust(
        &mut self,
        lockfile: &Lockfile,
        package_id: PackageID,
        mut visit: impl FnMut(DependencyID),
    ) {
        self.loaded.set(package_id as usize);
        let mut stack = vec![package_id];
        while let Some(current) = stack.pop() {
            let rows = lockfile.packages.items_dependencies()[current as usize];
            for row in rows.begin()..rows.end() {
                let target = lockfile.buffers.resolutions[row as usize];
                if target as usize >= lockfile.packages.len() {
                    continue;
                }
                if self.is_borrowed(lockfile, row, target) {
                    if !self.asks_for(lockfile, row, target) {
                        continue;
                    }
                    // The folder with that path in another package has the same id.
                    if !lockfile.is_folder_inside_declarer(row) {
                        self.choose(lockfile, row);
                    }
                }
                // The project also depends on packages that it does not trust. Only what has to be
                // loaded counts there.
                let behavior = lockfile.buffers.dependencies[row as usize].behavior;
                let is_needed = behavior.is_prod()
                    || behavior.is_optional()
                    || (behavior.is_peer() && !is_project(lockfile, target));
                if !is_needed
                    && (is_project(lockfile, current) || is_project(lockfile, target))
                    && !is_project(lockfile, package_id)
                {
                    continue;
                }
                visit(row);
                if !self.loaded.is_set(target as usize) {
                    self.loaded.set(target as usize);
                    stack.push(target);
                }
            }
        }
    }

    /// For `id` in a folder with the name of `row`, which may resolve to another package.
    fn is_borrowed(&self, lockfile: &Lockfile, row: DependencyID, id: PackageID) -> bool {
        let name = name_of(lockfile, row);
        !self.is_called(lockfile, id, name) && !self.is_chosen(lockfile, id, name)
    }

    fn choose(&mut self, lockfile: &Lockfile, row: DependencyID) {
        let id = lockfile.buffers.resolutions[row as usize];
        if !self.is_chosen(lockfile, id, name_of(lockfile, row)) {
            self.chosen.entry(id).or_default().push(row);
        }
    }

    fn is_chosen(&self, lockfile: &Lockfile, id: PackageID, name: &[u8]) -> bool {
        (self.chosen.get(&id).into_iter().flatten()).any(|&row| name_of(lockfile, row) == name)
    }

    /// `id` is in the `node_modules` of `owner` because another package asks for it. A link in a
    /// store can have the row of any package that depends on `id`.
    pub(crate) fn is_foreign_to(
        &self,
        lockfile: &Lockfile,
        owner: PackageID,
        row: DependencyID,
        id: PackageID,
    ) -> bool {
        let rows = lockfile.packages.items_dependencies()[owner as usize];
        self.is_borrowed(lockfile, row, id)
            && !(rows.begin()..rows.end()).any(|own| {
                name_of(lockfile, own) == name_of(lockfile, row) && self.asks_for(lockfile, own, id)
            })
    }

    fn is_loaded(&self, package_id: PackageID) -> bool {
        self.loaded.is_set(package_id as usize)
    }

    fn is_loaded_or_local(&self, lockfile: &Lockfile, id: PackageID) -> bool {
        self.is_loaded(id)
            || !lockfile.packages.items_resolution()[id as usize].can_enqueue_install_task()
    }

    /// `find_bin_conflicts` takes whatever a dependency resolves to.
    pub fn retain_commands(&self, conflicts: &mut Vec<BinConflict>) {
        conflicts.retain(|it| self.is_loaded(it.package_id));
    }

    fn is_from_registry(&self, lockfile: &Lockfile, id: PackageID) -> bool {
        tag_of(lockfile, id) == Some(ResolutionTag::Npm)
            && !self.not_from_registry.is_set(id as usize)
    }

    fn is_called(&self, lockfile: &Lockfile, id: PackageID, name: &[u8]) -> bool {
        (self.is_from_registry(lockfile, id) || is_project(lockfile, id))
            && lockfile.str(&lockfile.packages.items_name()[id as usize]) == name
    }

    /// False if `row` took what another package installs under its name.
    fn asks_for(&self, lockfile: &Lockfile, row: DependencyID, target: PackageID) -> bool {
        if target as usize >= lockfile.packages.len() {
            return false;
        }
        let dependency = &lockfile.buffers.dependencies[row as usize];
        let Some(version) = rule_behind(lockfile, row, target)
            .or_else(|| lockfile.resolve_catalog_dependency(dependency))
        else {
            return false;
        };
        if registry_name(&version)
            .is_some_and(|name| self.is_called(lockfile, target, lockfile.str(name)))
        {
            return true;
        }
        if lockfile.buffers.resolutions[row as usize] != target {
            return false;
        }
        match (names_a_place(&version), can_take_by_name(dependency)) {
            (true, false) => return true,
            (false, true) => return false,
            // An optional peer installs nothing.
            (true, true)
                if !dependency.behavior.is_optional_peer()
                    && can_be_locked_for(lockfile, target, &version) => {}
            // Nothing tells who has chosen `target`.
            (true, true) | (false, false) => return self.is_loaded(target),
        }
        // The lockfile has a commit where the row has a branch, so the two cannot be compared.
        let has_brought_it = |other: DependencyID| {
            let declared = &lockfile.buffers.dependencies[other as usize].version;
            lockfile.buffers.resolutions[other as usize] == target
                && keeps_its_place(lockfile, other)
                && lockfile.str(&declared.literal) != lockfile.str(&version.literal)
        };
        !((0..).zip(lockfile.packages.items_dependencies())).any(|(declarer, rows)| {
            (rows.begin()..rows.end()).any(has_brought_it)
                && !self.is_loaded(declarer)
                && !lockfile.is_local_declarer(declarer)
        })
    }

    /// `manager.lockfile` has the tree that is installed.
    pub fn round(&self, lockfile: &Lockfile, tree_id: tree::Id, row: DependencyID) -> Round {
        let id = lockfile.buffers.resolutions[row as usize];
        if is_project(lockfile, id) {
            Round::Project
        } else if self.is_borrowed(lockfile, row, id) {
            Round::Alone(tree_id, row)
        } else if trees_above(lockfile, tree_id)
            .any(|tree| self.writer_above_script(lockfile, tree) == Writer::Stranger)
        {
            Round::InStrangers
        } else {
            Round::First
        }
    }

    fn writer_above_script(&self, lockfile: &Lockfile, tree: &tree::Tree) -> Writer {
        self.writer_in(lockfile, tree.dependency_id, owner_of(lockfile, tree))
    }

    fn writer_in(&self, lockfile: &Lockfile, row: DependencyID, owner: PackageID) -> Writer {
        if lockfile.is_local_declarer(owner) {
            Writer::Project
        } else if self.is_loaded(owner) && !self.is_borrowed(lockfile, row, owner) {
            Writer::Owner
        } else {
            Writer::Stranger
        }
    }

    /// An install with other flags can have put them where this one puts nothing.
    fn all_borrowed(&self, lockfile: &Lockfile) -> &StringHashMap<()> {
        self.all_borrowed.get_or_init(|| {
            let mut borrowed = StringHashMap::default();
            for (row, &id) in (0..).zip(lockfile.buffers.resolutions.iter()) {
                let name = name_of(lockfile, row);
                if (id as usize) < lockfile.packages.len()
                    && self.is_borrowed(lockfile, row, id)
                    && alias_is_safe_install_target(name)
                {
                    borrowed.put(name, ()).unwrap_or_oom();
                }
            }
            borrowed
        })
    }

    /// The trees that change what a script finds, or what it may find.
    pub(crate) fn trees_to_link_first(&self, lockfile: &Lockfile) -> DynamicBitSet {
        let trees = lockfile.buffers.trees.as_slice();
        let mut first = shared_trees(lockfile);
        first.set_union(&trees_above_workspaces(lockfile));
        let mut moves = DynamicBitSet::init_empty(trees.len()).unwrap_or_oom();
        for tree in trees {
            if tree.id != 0
                && (moves.is_set(tree.parent as usize)
                    || self.is_borrowed(lockfile, tree.dependency_id, owner_of(lockfile, tree)))
            {
                moves.set(tree.id as usize);
                first.set(tree.id as usize);
            } else if rows_of(lockfile, tree).any(|(row, id)| {
                self.is_borrowed(lockfile, row, id)
                    // See `trust_tools`.
                    || (self.is_loaded(id) && tag_of(lockfile, id) != Some(ResolutionTag::Npm))
            }) {
                first.set(tree.id as usize);
            }
        }
        first
    }

    /// While linking goes on, it is not known yet which packages have scripts to run.
    pub(crate) fn first_round(&self, lockfile: &Lockfile) -> Round {
        let is_in_scope = |tree: &tree::Tree| {
            tree.id != 0 && name_of(lockfile, tree.dependency_id).starts_with(b"@")
        };
        (lockfile.buffers.trees.iter())
            .flat_map(|tree| rows_of(lockfile, tree).map(|(row, id)| (tree.id, row, id)))
            .filter(|&(_, _, id)| self.is_loaded(id))
            .map(
                |(tree_id, row, _)| match self.round(lockfile, tree_id, row) {
                    // See `Fate::InUse`: a folder is prepared once.
                    Round::InStrangers if trees_above(lockfile, tree_id).any(is_in_scope) => {
                        Round::First
                    }
                    round => round,
                },
            )
            .min()
            .unwrap_or(Round::First)
    }
}

fn name_of(lockfile: &Lockfile, row: DependencyID) -> &[u8] {
    lockfile.str(&lockfile.buffers.dependencies[row as usize].name)
}

fn owner_of(lockfile: &Lockfile, tree: &tree::Tree) -> PackageID {
    match tree.id {
        0 => 0,
        _ => lockfile.buffers.resolutions[tree.dependency_id as usize],
    }
}

fn rows_of<'a>(
    lockfile: &'a Lockfile,
    tree: &tree::Tree,
) -> impl Iterator<Item = (DependencyID, PackageID)> + use<'a> {
    let buffers = &lockfile.buffers;
    (tree.dependencies.get(&buffers.hoisted_dependencies).iter())
        .map(|&row| (row, buffers.resolutions[row as usize]))
        .filter(|&(_, id)| (id as usize) < lockfile.packages.len())
}

/// Of the project or of a workspace.
fn own_node_modules(lockfile: &Lockfile, id: PackageID) -> Path {
    let mut path = Path::from_top_level_dir();
    let source = &lockfile.packages.items_resolution()[id as usize];
    if source.tag == ResolutionTag::Workspace {
        append_workspace_path(&mut path, lockfile.str(source.workspace()));
    }
    path.push(b"node_modules");
    path
}

/// See `Folder::base` and `Folder::path`.
fn place_of(lockfile: &Lockfile, tree_id: tree::Id) -> Option<(Path, Path)> {
    let path_of = |id| abs_node_modules_path(lockfile, &lockfile.buffers.string_bytes, id);
    let own = trees_above(lockfile, tree_id).find(|tree| lockfile.is_importer_tree_id(tree.id))?;
    let (linked, full) = (path_of(own.id)?, path_of(tree_id)?);
    let base = own_node_modules(lockfile, owner_of(lockfile, own));
    let mut path = Path::from(&base);
    path.extend_from_slice(&full[linked.len()..]);
    Some((base, path))
}

fn trees_above(lockfile: &Lockfile, tree_id: tree::Id) -> impl Iterator<Item = &tree::Tree> {
    let trees = lockfile.buffers.trees.as_slice();
    core::iter::successors(trees.get(tree_id as usize), |tree| {
        trees.get(tree.parent as usize)
    })
}

/// Below a name for which two groups of a package.json have different packages. Both have their
/// trees in `with_install_tree`, and the options of an install decide which one is on disk.
pub fn contested_trees(lockfile: &Lockfile) -> DynamicBitSet {
    let buffers = &lockfile.buffers;
    let trees = buffers.trees.as_slice();
    let place = |tree: &tree::Tree| {
        (!tree.is_unlinked_member(trees, &buffers.hoisted_dependencies, &buffers.dependencies))
            .then(|| (tree.parent, name_of(lockfile, tree.dependency_id)))
    };
    let places: Vec<_> = (trees.iter().skip(1))
        .filter(|tree| {
            !rows_of(lockfile, &trees[tree.parent as usize])
                .any(|(row, _)| row == tree.dependency_id)
        })
        .filter_map(place)
        .collect();
    let mut contested = DynamicBitSet::init_empty(trees.len()).unwrap_or_oom();
    for tree in trees.iter().skip(1) {
        if contested.is_set(tree.parent as usize)
            || place(tree).is_some_and(|it| places.contains(&it))
        {
            contested.set(tree.id as usize);
        }
    }
    contested
}

/// Of the workspaces that have another one in their folder. Tools look above the real path.
fn trees_above_workspaces(lockfile: &Lockfile) -> DynamicBitSet {
    let path_of = |id: PackageID| {
        let source = lockfile.packages.items_resolution().get(id as usize)?;
        (source.tag == ResolutionTag::Workspace).then(|| lockfile.str(source.workspace()))
    };
    let mut above: StringHashMap<()> = StringHashMap::default();
    for path in (0..lockfile.packages.len() as PackageID).filter_map(path_of) {
        for folder in bun_paths::ancestors(path).skip(1) {
            above.put(folder, ()).unwrap_or_oom();
        }
    }
    let mut trees = DynamicBitSet::init_empty(lockfile.buffers.trees.len()).unwrap_or_oom();
    for tree in lockfile.buffers.trees.iter() {
        if path_of(owner_of(lockfile, tree)).is_some_and(|path| above.contains_key(path)) {
            trees.set(tree.id as usize);
        }
    }
    trees
}

/// See `Writer::Bundle`. A later command has to get the same answer, and bun.lock does not keep
/// every mark.
pub(crate) fn has_bundle(package: &Dir) -> bool {
    crate::initialize_store();
    crate::git_runner::bundles_dependencies(package)
}

fn tag_of(lockfile: &Lockfile, id: PackageID) -> Option<ResolutionTag> {
    (lockfile.packages.items_resolution().get(id as usize)).map(|source| source.tag)
}

fn is_project(lockfile: &Lockfile, id: PackageID) -> bool {
    matches!(
        tag_of(lockfile, id),
        Some(ResolutionTag::Root | ResolutionTag::Workspace)
    )
}

fn registry_name(version: &dependency::Version) -> Option<&bun_semver::String> {
    match &version.value {
        Value::Npm(npm) => Some(&npm.name),
        Value::DistTag(tag) => Some(&tag.name),
        Value::Tarball(_)
        | Value::Folder(_)
        | Value::Symlink(_)
        | Value::Workspace(_)
        | Value::Git(_)
        | Value::Github(_)
        | Value::Catalog(_)
        | Value::Uninitialized => None,
    }
}

/// As far as the lockfile tells.
fn can_be_from(lockfile: &Lockfile, id: PackageID, version: &dependency::Version) -> bool {
    let Some(source) = lockfile.packages.items_resolution().get(id as usize) else {
        return false;
    };
    match &version.value {
        Value::Npm(_) | Value::DistTag(_) => {
            let name = lockfile.str(&lockfile.packages.items_name()[id as usize]);
            source.tag == ResolutionTag::Npm
                && registry_name(version).is_some_and(|it| lockfile.str(it) == name)
        }
        Value::Tarball(tarball) => match &tarball.uri {
            // A path that is spelled like a URL shares its download with that URL.
            dependency::URI::Local(_) => {
                source.tag == ResolutionTag::LocalTarball
                    && !dependency::is_remote_tarball(lockfile.str(source.local_tarball()))
            }
            dependency::URI::Remote(url) if source.tag == ResolutionTag::Npm => {
                lockfile.str(url) == lockfile.str(&source.npm().url)
            }
            dependency::URI::Remote(url) => {
                source.tag == ResolutionTag::RemoteTarball
                    && lockfile.str(url) == lockfile.str(source.remote_tarball())
            }
        },
        Value::Git(_) | Value::Github(_) => {
            matches!(source.tag, ResolutionTag::Git | ResolutionTag::Github)
        }
        Value::Folder(_) | Value::Symlink(_) | Value::Workspace(_) => {
            !source.can_enqueue_install_task()
        }
        Value::Catalog(_) | Value::Uninitialized => false,
    }
}

/// yarn and pnpm lock the URL of an archive for a repository.
fn can_be_locked_for(lockfile: &Lockfile, id: PackageID, version: &dependency::Version) -> bool {
    can_be_from(lockfile, id, version)
        || (matches!(version.value, Value::Git(_) | Value::Github(_))
            && tag_of(lockfile, id) == Some(ResolutionTag::RemoteTarball))
}

/// The override, or the alias in a catalog, that has given `target` to `row`. The resolver does not
/// apply every one that has the name of a row.
fn rule_behind(
    lockfile: &Lockfile,
    row: DependencyID,
    target: PackageID,
) -> Option<dependency::Version> {
    let dependency = &lockfile.buffers.dependencies[row as usize];
    if can_be_from(lockfile, target, &dependency.version) {
        return None;
    }
    let (catalogs, name) = (&lockfile.catalogs, lockfile.str(&dependency.name));
    let aliases = core::iter::once(&b""[..])
        .chain(catalogs.groups.keys().iter().map(|it| lockfile.str(it)))
        .filter_map(|catalog| catalogs.find(&lockfile.buffers.string_bytes, catalog, name))
        .filter(|it| it.version.is_npm_alias());
    keys_of_rules(lockfile, dependency, target)
        .filter_map(|key| lockfile.overrides.lookup(lockfile, row, key))
        .map(|rule| rule.dep())
        .chain(aliases)
        .filter_map(|rule| lockfile.resolve_catalog_dependency(rule))
        .find(|rule| can_be_from(lockfile, target, rule))
}

/// The resolver goes by the name in the package.json that it has fetched, which is lost if a rule
/// has replaced that package.
fn keys_of_rules(
    lockfile: &Lockfile,
    dependency: &Dependency,
    target: PackageID,
) -> impl Iterator<Item = PackageNameHash> + use<> {
    let of_target = lockfile.packages.items_name_hash().get(target as usize);
    core::iter::once(dependency.name_hash)
        .chain(of_target.copied().filter(|_| is_fetched(dependency)))
}

fn is_fetched(dependency: &Dependency) -> bool {
    matches!(
        dependency.version.value,
        Value::Tarball(_) | Value::Git(_) | Value::Github(_)
    )
}

/// A tarball can be the archive of a repository, and `can_be_from` does not tell those apart.
fn is_replaced(lockfile: &Lockfile, row: DependencyID) -> bool {
    let target = lockfile.buffers.resolutions[row as usize];
    let can_be_archive = lockfile.buffers.dependencies[row as usize].version.tag() == Tag::Tarball
        && matches!(
            tag_of(lockfile, target),
            Some(ResolutionTag::Git | ResolutionTag::Github)
        );
    !can_be_archive && rule_behind(lockfile, row, target).is_some()
}

/// Two groups list the name, and `can_be_from` does not tell their packages apart. bun.lock has one
/// key for both.
fn has_twin(lockfile: &Lockfile, declarer: PackageID, dependency: &Dependency) -> bool {
    let rows = lockfile.packages.items_dependencies()[declarer as usize];
    let twins = (rows.get(&lockfile.buffers.dependencies).iter())
        .filter(|it| it.name_hash == dependency.name_hash);
    twins.clone().nth(1).is_some() && twins.clone().any(|it| names_a_place(&it.version))
}

fn keeps_its_place(lockfile: &Lockfile, row: DependencyID) -> bool {
    names_a_place(&lockfile.buffers.dependencies[row as usize].version)
        && !is_replaced(lockfile, row)
}

/// For a row of the project. Runs on task threads.
pub(crate) fn has_taken_by_name(lockfile: &Lockfile, owner: PackageID, row: DependencyID) -> bool {
    let dependency = &lockfile.buffers.dependencies[row as usize];
    let target = lockfile.buffers.resolutions[row as usize];
    let version = |declared| lockfile.resolve_catalog_dependency(declared);
    dependency.behavior.is_optional_peer()
        || (can_take_by_name(dependency)
            && !version(dependency).is_some_and(|it| can_be_locked_for(lockfile, target, &it))
            && !keys_of_rules(lockfile, dependency, target)
                .filter_map(|key| {
                    (lockfile.overrides).lookup_in(lockfile, owner, key, &dependency.version)
                })
                .filter_map(|rule| version(rule.dep()))
                .any(|it| can_be_from(lockfile, target, &it)))
}

fn names_a_place(version: &dependency::Version) -> bool {
    match &version.value {
        Value::Tarball(_)
        | Value::Folder(_)
        | Value::Symlink(_)
        | Value::Workspace(_)
        | Value::Git(_)
        | Value::Github(_) => true,
        Value::Npm(_) | Value::DistTag(_) | Value::Catalog(_) | Value::Uninitialized => false,
    }
}

/// A peer, or an optional dependency that an older bun.lock does not mark as unresolved.
fn can_take_by_name(dependency: &Dependency) -> bool {
    dependency.behavior.is_peer() || dependency.behavior.is_optional()
}

/// Who else than this install writes to a `node_modules`.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Writer {
    /// Installs with other flags, tools, and the user.
    Project,
    /// The package that it is in. Whatever looks here has loaded that package.
    Owner,
    /// The package that it is in, above a script that looks there for packages and config files.
    Stranger,
    /// A `Stranger` one level up. The package is installed over the copy in its bundle.
    Bundle,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Fate {
    Stays,
    /// A script runs in it, at a place that another package has chosen. What is next to it in its
    /// scope is above the script too.
    InUse,
    Leaves,
}

struct Placement {
    row: DependencyID,
    id: PackageID,
    fate: Fate,
}

struct Folder {
    /// See `own_node_modules`.
    base: Path,
    /// Of a `node_modules`: `base`, or below it.
    path: Path,
    /// By name.
    placed: StringArrayHashMap<Placement>,
    writer: Writer,
}

#[derive(Default)]
struct Leaving {
    /// In `Folder::path`, or in a scope in it.
    packages: Vec<Vec<u8>>,
    /// In its `.bin`.
    commands: Vec<Vec<u8>>,
    /// In the package above it.
    files: Vec<Vec<u8>>,
}

type Links = Vec<(store_entry::Id, DependencyID)>;

/// The links of a store that are not written while names are held.
pub(crate) struct WaitingLinks {
    /// From the `node_modules` of an entry. The task of the root, which starts first, has written its.
    pub(crate) from: Links,
    /// From `node_modules/.bun/node_modules` to an entry.
    pub(crate) hoisted: Links,
    root: Folder,
    names: Names,
}

impl WaitingLinks {
    /// For the `.bin` of the root.
    pub(crate) fn may_link(&self, lockfile: &Lockfile, package: &[u8], command: &[u8]) -> bool {
        self.root.may_link(lockfile, &self.names, package, command)
    }
}

impl Folder {
    fn new(base: &Path, path: Path, writer: Writer) -> Folder {
        Folder {
            base: Path::from(base),
            path,
            placed: StringArrayHashMap::default(),
            writer,
        }
    }

    fn place(
        &mut self,
        lockfile: &Lockfile,
        row: DependencyID,
        id: PackageID,
        fate: impl FnOnce() -> Fate,
    ) {
        let name = name_of(lockfile, row);
        if alias_is_safe_install_target(name) && !self.placed.contains(name) {
            let fate = fate();
            (self.placed.put(name, Placement { row, id, fate })).unwrap_or_oom();
        }
    }

    /// Outer ones first. `done` has the trees above earlier scripts of the same round. An install
    /// with other flags can have linked what is `skipped`.
    fn in_trees(
        lockfile: &Lockfile,
        skipped: &[(tree::Id, DependencyID)],
        names: &Names,
        scripts: &[(tree::Id, DependencyID)],
        done: &DynamicBitSet,
    ) -> Vec<Folder> {
        let trees = lockfile.buffers.trees.as_slice();
        let mut above_scripts = DynamicBitSet::init_empty(trees.len()).unwrap_or_oom();
        let mut in_use = Vec::new();
        for &(tree_id, row) in scripts {
            in_use.push((tree_id, name_of(lockfile, row)));
            for tree in trees_above(lockfile, tree_id) {
                above_scripts.set(tree.id as usize);
                if tree.id != 0 {
                    in_use.push((tree.parent, name_of(lockfile, tree.dependency_id)));
                }
            }
        }
        let is_first = !done.is_set(0);
        if is_first {
            above_scripts.set_union(&trees_above_workspaces(lockfile));
        }
        let mut bundles = DynamicBitSet::init_empty(trees.len()).unwrap_or_oom();
        let mut folders = Vec::new();
        for tree in trees {
            let owner = owner_of(lockfile, tree);
            let is_over_bundle = tree.dependencies.len > 0
                && bundles.is_set_allow_out_of_bound(tree.parent as usize, false);
            let writer = match above_scripts.is_set(tree.id as usize) {
                true if done.is_set(tree.id as usize) => continue,
                true => names.writer_above_script(lockfile, tree),
                false if is_first || is_over_bundle => Writer::Owner,
                false => continue,
            };
            let writer = match writer == Writer::Owner && is_over_bundle {
                true => Writer::Bundle,
                false => writer,
            };
            let leaves = |row, id| match writer {
                Writer::Owner | Writer::Bundle => names.is_foreign_to(lockfile, owner, row, id),
                Writer::Project | Writer::Stranger => names.is_borrowed(lockfile, row, id),
            };
            let rows = || {
                let skipped = skipped.iter().filter(|it| it.0 == tree.id);
                rows_of(lockfile, tree).chain(
                    skipped.map(|&(_, row)| (row, lockfile.buffers.resolutions[row as usize])),
                )
            };
            if (writer != Writer::Owner || rows().any(|(row, id)| leaves(row, id)))
                && let Some((base, path)) = place_of(lockfile, tree.id)
            {
                let mut folder = Folder::new(&base, path, writer);
                for (row, id) in rows() {
                    folder.place(lockfile, row, id, || {
                        match in_use.contains(&(tree.id, name_of(lockfile, row))) {
                            true if names.writer_in(lockfile, row, id) == Writer::Stranger => {
                                Fate::InUse
                            }
                            false if leaves(row, id) => Fate::Leaves,
                            true | false => Fate::Stays,
                        }
                    });
                }
                let mut without_tree = Vec::new();
                if writer == Writer::Stranger
                    && (folder.path.dirname().and_then(|it| Dir::open(it).ok()))
                        .is_some_and(|package| has_bundle(&package))
                {
                    bundles.set(tree.id as usize);
                    for (name, placed) in folder.placed.keys().iter().zip(folder.placed.values()) {
                        if !trees.iter().any(|it| {
                            (it.parent, it.dependency_id) == (tree.id, placed.row)
                                && it.dependencies.len > 0
                        }) {
                            let path = Path::from_parts(&[&folder.path, name, b"node_modules"]);
                            without_tree.push(Folder::new(&base, path, Writer::Bundle));
                        }
                    }
                }
                folders.push(folder);
                folders.append(&mut without_tree);
            }
        }
        folders
    }

    /// `whole` is the store of an install without `--filter`, which the shared folders can be of.
    fn in_store(
        lockfile: &Lockfile,
        store: &Store,
        whole: Option<&Store>,
        names: Names,
        is_new: bool,
    ) -> (WaitingLinks, Vec<Folder>) {
        let root = own_node_modules(lockfile, 0);
        let node_modules_of = |store: &Store, entry_id: store_entry::Id| {
            let key = store_entry::fmt_store_path(entry_id, store, lockfile);
            let mut path = Path::from(&root);
            path.push_fmt(format_args!(".bun/{key}/node_modules"));
            path
        };
        let package_name = |id| lockfile.str(&lockfile.packages.items_name()[id as usize]);
        let of_root = |store: &Store| -> Links {
            (store.entries.items_dependencies().first().into_iter())
                .flat_map(|links| links.slice())
                .map(|link| (link.entry_id, link.dep_id))
                .collect()
        };
        let hoisted = |store: &Store| -> Links {
            let by_name = (0..).zip(store.entries.items_hoisted());
            (store.hidden_hoist_keys.iter())
                .map(|key| (key.entry_id, key.dep_id))
                .chain(
                    by_name
                        .filter(|&(_, &is_hoisted)| is_hoisted)
                        .map(|(index, _)| {
                            let entry_id = store_entry::Id::from(index);
                            (entry_id, store.ids(entry_id).dep_id)
                        }),
                )
                .collect()
        };
        let fate = |leaves: bool| match leaves {
            true => Fate::Leaves,
            false => Fate::Stays,
        };
        let shared = |path: Path, links_in: &dyn Fn(&Store) -> Links| {
            let inode =
                |path: &Path| (sys::fstatat(Fd::cwd(), path).ok()).map(|st| (st.st_dev, st.st_ino));
            let mut folder = Folder::new(&root, Path::from(&path), Writer::Project);
            for store in core::iter::once(store).chain(whole) {
                for (to, row) in links_in(store) {
                    let id = store.ids(to).pkg_id;
                    let is_of_another_install = || {
                        let link = Path::from_parts(&[&path, name_of(lockfile, row)]);
                        let package =
                            Path::from_parts(&[&node_modules_of(store, to), package_name(id)]);
                        lockfile.packages.items_resolution()[id as usize].can_enqueue_install_task()
                            && inode(&link).is_some_and(|linked| Some(linked) != inode(&package))
                            && leads_into_store(&link)
                    };
                    folder.place(lockfile, row, id, || {
                        fate(
                            names.is_borrowed(lockfile, row, id)
                                || (!is_new && is_of_another_install()),
                        )
                    });
                }
            }
            folder
        };
        let is_borrowed = |&(to, row): &(store_entry::Id, DependencyID)| {
            names.is_borrowed(lockfile, row, store.ids(to).pkg_id)
        };

        let mut folders = vec![shared(
            Path::from_parts(&[&root, b".bun/node_modules"]),
            &hoisted,
        )];
        let mut from = Vec::new();
        for (plan, is_installed) in core::iter::once((store, true)).chain(whole.zip(Some(false))) {
            for (index, links) in (0..).zip(plan.entries.items_dependencies()).skip(1) {
                let entry_id = store_entry::Id::from(index);
                let owner = plan.ids(entry_id).pkg_id;
                let links = || {
                    (links.slice().iter()).map(|link| (link.dep_id, plan.ids(link.entry_id).pkg_id))
                };
                let leaves = |row, id| names.is_foreign_to(lockfile, owner, row, id);
                if !links().any(|(row, id)| leaves(row, id)) {
                    continue;
                }
                let (base, path) = if is_project(lockfile, owner) {
                    let own = own_node_modules(lockfile, owner);
                    (Path::from(&own), own)
                } else {
                    (Path::from(&root), node_modules_of(plan, entry_id))
                };
                let inside = Path::from_parts(&[&path, package_name(owner), b"node_modules"]);
                let mut both = [path, inside].map(|path| Folder::new(&base, path, Writer::Owner));
                for (row, id) in links() {
                    let leaves = leaves(row, id);
                    if leaves && is_installed {
                        from.push((entry_id, row));
                    }
                    // See `append_dependency_link_name`.
                    let is_inside = !is_project(lockfile, owner)
                        && package_name(owner) == name_of(lockfile, row);
                    both[usize::from(is_inside)].place(lockfile, row, id, || fate(leaves));
                }
                folders.extend(both.into_iter().filter(|it| !it.placed.is_empty()));
            }
        }
        let waiting = WaitingLinks {
            from,
            hoisted: hoisted(store).into_iter().filter(is_borrowed).collect(),
            root: shared(Path::from(&root), &of_root),
            names,
        };
        (waiting, folders)
    }

    fn may_link(&self, lockfile: &Lockfile, names: &Names, package: &[u8], command: &[u8]) -> bool {
        let Some(&Placement { id, fate, .. }) = self.placed.get(package) else {
            // By `bun link` or `npm link`.
            let link = Path::from_parts(&[&self.path, package]);
            return is_link(&link) == Some(true) && !leads_into_store(&link);
        };
        match fate {
            Fate::Leaves => false,
            Fate::InUse => names.is_loaded(id),
            Fate::Stays => package == command || names.is_loaded_or_local(lockfile, id),
        }
    }

    fn leaving(&self, lockfile: &Lockfile, names: &Names) -> sys::Result<Leaving> {
        let mut leaving = Leaving::default();
        // A link of the user, or into the global store: what is behind it is not the project's.
        let package = self.path.dirname().unwrap_or_default();
        if (bun_paths::ancestors(package).take_while(|above| above.len() > self.base.len()))
            .any(|above| is_link(&Path::from(above)) == Some(true))
        {
            return Ok(leaving);
        }

        // Not left to the listing: a volume can ignore case.
        for (name, placed) in self.placed.keys().iter().zip(self.placed.values()) {
            if placed.fate == Fate::Leaves
                && is_link(&Path::from_parts(&[&self.path, name])).is_some()
            {
                leaving.packages.push(name.to_vec());
            }
        }
        let scopes_in_use: Vec<_> = (self.placed.keys().iter().zip(self.placed.values()))
            .filter(|(_, placed)| placed.fate == Fate::InUse)
            .filter_map(|(name, _)| bun_paths::dirname(name))
            .collect();
        let mut entries = list(&self.path)?;
        while let Some((name, kind)) = entries.pop() {
            let path = Path::from_parts(&[&self.path, &name]);
            let is_folder = kind == EntryKind::Directory;
            if is_folder && name.starts_with(b"@") && !strings::contains_char(&name, b'/') {
                entries.extend(
                    (list(&path)?.into_iter())
                        .map(|(file, kind)| ([&name[..], b"/", &file[..]].concat(), kind)),
                );
            } else if is_folder && name == b".bin" {
                let bin = Dir::open(&path)?;
                for (file, _) in list_in(&bin)? {
                    let command = command_of(&file);
                    // What leads into no package is from the user or from a script.
                    let stays = matches!(self.writer, Writer::Project | Writer::Owner)
                        && bin_target(&bin, command).is_none_or(|target| {
                            let node_modules = &self.path;
                            let target = Path::resolve(&[node_modules, &target]);
                            match bun_paths::strip_prefix(&target, node_modules) {
                                Some(below) => {
                                    let below = Path::from(below).into_portable();
                                    self.may_link(lockfile, names, package_of(&below), command)
                                }
                                None => !bun_paths::components(&Path::relative(
                                    &Path::from_top_level_dir(),
                                    &target,
                                ))
                                .any(|name| name == b"node_modules"),
                            }
                        });
                    if !stays {
                        leaving.commands.push(file);
                    }
                }
            } else {
                let is_above_script =
                    bun_paths::dirname(&name).is_some_and(|scope| scopes_in_use.contains(&scope));
                let leaves = match self.placed.get(&name) {
                    Some(placed) => {
                        is_above_script
                            && placed.fate == Fate::Stays
                            && !names.is_loaded_or_local(lockfile, placed.id)
                    }
                    None => match self.writer {
                        Writer::Project => {
                            is_above_script
                                || names.all_borrowed(lockfile).contains_key(&name[..])
                                || (kind == EntryKind::SymLink && leads_into_store(&path))
                        }
                        Writer::Owner => false,
                        // Another thread deletes it.
                        Writer::Stranger | Writer::Bundle => !crate::prune::is_leftover(&name),
                    },
                };
                if leaves {
                    leaving.packages.push(name);
                }
            }
        }
        if self.writer == Writer::Stranger {
            leaving.files = (list(package)?.into_iter().map(|(name, _)| name))
                .filter(|name| !name.eq_ignore_ascii_case(b"node_modules"))
                .collect();
        }
        Ok(leaving)
    }

    fn hold(&self, lockfile: &Lockfile, names: &Names, held: &mut Held) -> sys::Result<()> {
        let Leaving {
            packages,
            commands,
            files,
        } = self.leaving(lockfile, names)?;
        let bin_path = Path::from_parts(&[&self.path, b".bin"]);
        self.move_aside(&self.path, &packages)?;
        self.move_aside(&bin_path, &commands)?;
        self.move_aside(self.path.dirname().unwrap_or_default(), &files)?;

        held.names.extend(packages);
        if commands.is_empty() {
            return Ok(());
        }
        crate::bin_real::link_names(
            lockfile,
            &self.path,
            (self.placed.values().iter()).map(|placed| (placed.row, placed.id)),
            |package, command| {
                (commands.iter()).any(|file| command_of(file) == command)
                    && self.may_link(lockfile, names, package, command)
            },
        );
        (held.names).extend(commands.iter().map(|file| command_of(file).to_vec()));
        Ok(())
    }

    /// `names` are in `folder`, or in a scope in it.
    fn move_aside(&self, folder: &[u8], names: &[Vec<u8>]) -> sys::Result<()> {
        let mut moving = Moving::new(BinLinks::Stay);
        for same in names.chunk_by(|a, b| bun_paths::dirname(a) == bun_paths::dirname(b)) {
            let mut from = Dir::open(&self.base)?;
            let mut to = make_real_subdir(&from, HELD_FOLDER, 0o755)?;
            let scope = same.first().and_then(|name| bun_paths::dirname(name));
            for name in bun_paths::components(&folder[self.base.len()..]).chain(scope) {
                from = real_subdir(&from, name)?;
                to = make_real_subdir(&to, name, 0o755)?;
            }
            for name in same {
                move_entry(&from, &to, bun_paths::basename(name), &mut moving)
                    .map_err(|err| err.with_path(&Path::from_parts(&[folder, name])[..]))?;
            }
        }
        Ok(())
    }
}

fn package_of(path: &[u8]) -> &[u8] {
    let slash = |from: usize| {
        strings::index_of_char_usize(&path[from..], b'/').map_or(path.len(), |at| from + at)
    };
    match path.starts_with(b"@") {
        true => &path[..slash((slash(0) + 1).min(path.len()))],
        false => &path[..slash(0)],
    }
}

fn up_to_last_package(path: &[u8]) -> &[u8] {
    let node_modules = b"/node_modules/";
    let start = strings::last_index_of(path, node_modules).map_or(0, |at| at + node_modules.len());
    &path[..start + package_of(&path[start..]).len()]
}

pub fn is_behind_link_into_store(folder: &[u8]) -> bool {
    bun_paths::ancestors(folder).any(|it| leads_into_store(&Path::from(it)))
}

/// From `node_modules` or from `node_modules/.bun/node_modules`.
fn leads_into_store(link: &Path) -> bool {
    let hoisted = bun_paths::path_literal!("/node_modules/.bun/node_modules/");
    let mut target = bun_paths::path_buffer_pool::get();
    strings::contains(link, hoisted.as_bytes())
        || sys::readlink(link, &mut target[..])
            .is_ok_and(|len| store_entry_in(&target[..len]).is_some())
}

/// On Windows Bun writes two files. Other tools write other files.
fn command_of(file: &[u8]) -> &[u8] {
    (file.strip_suffix(b".exe"))
        .or_else(|| file.strip_suffix(b".bunx"))
        .filter(|_| cfg!(windows))
        .unwrap_or(file)
}

fn list(path: &[u8]) -> sys::Result<Vec<(Vec<u8>, EntryKind)>> {
    if_exists(Dir::open(path))?.map_or(Ok(Vec::new()), |dir| list_in(&dir))
}

fn if_exists<T>(found: sys::Result<T>) -> sys::Result<Option<T>> {
    match found {
        Err(err) if matches!(err.get_errno(), E::ENOENT | E::ENOTDIR) => Ok(None),
        found => found.map(Some),
    }
}

fn list_in(dir: &Dir) -> sys::Result<Vec<(Vec<u8>, EntryKind)>> {
    let mut entries = Vec::new();
    let mut iter = sys::iterate_dir(dir.fd());
    while let Some(entry) = iter.next()? {
        let name = entry.name.slice_u8();
        entries.push((name.to_vec(), entry_kind(dir, name, entry.kind)));
    }
    Ok(entries)
}

/// What scripts do not find, until `release`.
struct Held {
    lock: Lock,
    /// See `own_node_modules`.
    bases: Vec<Path>,
    names: Vec<Vec<u8>>,
    /// See `prune_bins`.
    lost_packages: Vec<Path>,
    _ctrl_c: ctrl_c::Child,
}

static HELD: Guarded<Option<Held>> = Guarded::new(None);

pub(crate) fn is_held() -> bool {
    HELD.lock().is_some()
}

/// Of a file that exists for as long as any `HELD_FOLDER` does.
struct Lock {
    _file: File,
}

impl Lock {
    fn path() -> Path {
        let mut path =
            Path::from_parts(&[&Path::from_top_level_dir(), b"node_modules/.bun-held.lock"]);
        path.make_long_path();
        path
    }

    fn acquire() -> sys::Result<Lock> {
        let path = Lock::path();
        crate::prune::remove_planted_link(&Dir::cwd(), &path)?;
        loop {
            let flags = O::RDWR | O::CREAT | O::CLOEXEC | O::NOFOLLOW;
            let file = File::openat(Fd::cwd(), &path, flags, 0o666)?;
            let flock = |nonblocking| sys::flock(file.fd(), FileLockMode::Exclusive, nonblocking);
            // Some file systems have no locks.
            if flock(true).unwrap_or(true) {
                // The command that had it deletes it. Not every file system has both numbers.
                let own = sys::fstat(file.fd())?;
                if sys::lstat(&path).is_ok_and(|it| it.st_ino == own.st_ino || own.st_nlink > 0) {
                    return Ok(Lock { _file: file });
                }
            } else {
                bun_core::note!("waiting for the scripts of another install in this project");
                Output::flush();
                flock(false)?;
            }
        }
    }

    /// Once everything is back.
    fn remove(self) {
        let _ = sys::unlink(&Lock::path());
    }
}

/// Another command is running scripts, or was killed.
pub fn is_incomplete() -> bool {
    is_link(&Lock::path()).is_some()
}

fn real_subdir(dir: &Dir, name: &[u8]) -> sys::Result<Dir> {
    open_real_subdir(dir, name)
        .ok_or_else(|| sys::Error::from_code(E::ENOTDIR, sys::Tag::open).with_path(name))
}

fn make_real_subdir(dir: &Dir, name: &[u8], mode: sys::Mode) -> sys::Result<Dir> {
    match sys::mkdirat(dir, &ZBox::from_bytes(name), mode) {
        Err(err) if err.get_errno() != E::EEXIST => Err(err),
        _ => real_subdir(dir, name),
    }
}

/// To another package, at the place of a command that comes back.
#[derive(Clone, Copy, PartialEq)]
enum BinLinks {
    /// An install has written them since.
    Stay,
    /// `Folder::hold` has written them.
    Leave,
}

struct Moving {
    retry: RenameRetry,
    bin_links: BinLinks,
}

impl Moving {
    fn new(bin_links: BinLinks) -> Moving {
        let retry = RenameRetry::new();
        Moving { retry, bin_links }
    }
}

/// Follows no link. If both sides have a file, the one in `to` stays and the other is deleted.
fn move_entry(from: &Dir, to: &Dir, name: &[u8], moving: &mut Moving) -> sys::Result<()> {
    let name_z = ZBox::from_bytes(name);
    let is_folder =
        || if_exists(try_lstat_kind(from, name)).map(|kind| kind == Some(EntryKind::Directory));
    match try_lstat_kind(to, name).ok() {
        None => match sys::renameat(from, &name_z, to, &name_z) {
            Ok(()) => return Ok(()),
            Err(err) if err.get_errno() == E::ENOENT => return Ok(()),
            Err(_) if !is_folder()? => {
                let moved = (moving.retry).rename(from.fd(), &name_z, to.fd(), &name_z);
                return moved.map_err(|refused| refused.err);
            }
            // An open file on Windows, or a lower layer of overlayfs.
            Err(_) => {}
        },
        Some(EntryKind::Directory) if is_folder()? => {}
        Some(_) => return from.delete_tree(name),
    }
    let folder = real_subdir(from, name)?;
    let mode = sys::fstat(folder.fd())?.st_mode as sys::Mode & 0o777 | 0o700;
    move_entries(name, &folder, &make_real_subdir(to, name, mode)?, moving)?;
    drop(folder);
    let _ = sys::rmdirat(from, &name_z);
    Ok(())
}

/// `name` is that of `from`.
fn move_entries(name: &[u8], from: &Dir, to: &Dir, moving: &mut Moving) -> sys::Result<()> {
    let entries = list_in(from)?;
    if name == b".bin" && moving.bin_links == BinLinks::Leave {
        let target = |bin: &Dir, file: &[u8]| {
            bin_target(bin, command_of(file)).map(|it| Path::from(&it).into_portable())
        };
        let is_replaced = |file: &[u8]| {
            target(to, file).is_some_and(|now| {
                target(from, file).is_none_or(|held| {
                    bun_paths::strip_prefix(&now, up_to_last_package(&held)).is_none()
                })
            })
        };
        let replaced: Vec<_> = (entries.iter().map(|(file, _)| file))
            .filter(|file| is_replaced(file))
            .collect();
        for file in replaced {
            let _ = sys::unlinkat(to.fd(), &ZBox::from_bytes(file));
        }
    }
    (entries.iter())
        .map(|(name, _)| move_entry(from, to, name, moving))
        .fold(Ok(()), Result::and)
}

fn put_back(bases: &[Path], bin_links: BinLinks) -> sys::Result<()> {
    let empty = |base: &Path| {
        let node_modules = match Dir::open(base) {
            Ok(node_modules) => node_modules,
            Err(err) if is_link(&Path::from_parts(&[base, HELD_FOLDER])).is_some() => {
                return Err(err);
            }
            Err(_) => return Ok(()),
        };
        let is_listed = || list_in(&node_modules).map(|it| it.iter().any(|it| it.0 == HELD_FOLDER));
        match if_exists(try_lstat_kind(&node_modules, HELD_FOLDER)) {
            Err(err) if is_listed()? => Err(err),
            Err(_) | Ok(None) => Ok(()),
            // A volume can take the name of a dependency for this one.
            Ok(Some(EntryKind::Directory)) if is_listed()? => {
                let held = real_subdir(&node_modules, HELD_FOLDER)?;
                move_entries(
                    HELD_FOLDER,
                    &held,
                    &node_modules,
                    &mut Moving::new(bin_links),
                )?;
                drop(held);
                let _ = sys::rmdirat(&node_modules, &ZBox::from_bytes(HELD_FOLDER));
                Ok(())
            }
            Ok(Some(_)) => node_modules.delete_tree(HELD_FOLDER),
        }
    };
    let with_path = |base: &Path| {
        empty(base).map_err(|err| err.with_path(&Path::from_parts(&[base, HELD_FOLDER])[..]))
    };
    bases.iter().map(with_path).fold(Ok(()), Result::and)
}

pub(crate) fn all_own_node_modules(lockfile: &Lockfile) -> Vec<Path> {
    (0..lockfile.packages.len() as PackageID)
        .filter(|&id| is_project(lockfile, id))
        .map(|id| own_node_modules(lockfile, id))
        .collect()
}

impl Held {
    fn new(lockfile: &Lockfile) -> sys::Result<Held> {
        let (lock, bases) = (Lock::acquire()?, all_own_node_modules(lockfile));
        put_back(&bases, BinLinks::Stay)?;
        Global::add_exit_callback(release_unless_scripts_run);
        Ok(Held {
            lock,
            bases,
            names: Vec::new(),
            lost_packages: Vec::new(),
            _ctrl_c: ctrl_c::Child::enter_waking(|| crate::package_manager_real::INBOX.wake()),
        })
    }

    fn put_back(&mut self) -> crate::Result<()> {
        put_back(&self.bases, BinLinks::Leave)
            .inspect_err(|err| Output::err(err, "failed to restore node_modules", ()))?;
        self.names.clear();
        for node_modules in self.lost_packages.drain(..) {
            if let Ok(node_modules) = Dir::open(&node_modules) {
                crate::prune::prune_bins(&node_modules);
            }
        }
        Ok(())
    }

    fn release(mut self) -> crate::Result<()> {
        self.put_back()?;
        self.lock.remove();
        Ok(())
    }
}

fn hold<'a>(
    lockfile: &Lockfile,
    names: &Names,
    mut folders: impl Iterator<Item = &'a Folder> + Clone,
) -> crate::Result<()> {
    let is_empty = |it: Leaving| {
        [it.packages, it.commands, it.files]
            .iter()
            .all(Vec::is_empty)
    };
    if !is_incomplete()
        && (folders.clone()).all(|it| it.leaving(lockfile, names).is_ok_and(is_empty))
    {
        return Ok(());
    }
    let held = HELD.lock().take();
    let result = (held.map_or_else(|| Held::new(lockfile), Ok)).and_then(|mut held| {
        let result = folders.try_for_each(|it| it.hold(lockfile, names, &mut held));
        *HELD.lock() = Some(held);
        result
    });
    result.inspect_err(|err| Output::err(err, "failed to prepare node_modules for scripts", ()))?;
    Ok(())
}

/// `lockfile` has the tree that is installed. `scripts` are of one `Round`.
pub(crate) fn hold_in_trees(
    lockfile: &Lockfile,
    skipped: &[(tree::Id, DependencyID)],
    names: &Names,
    scripts: &[(tree::Id, DependencyID)],
    done: &mut DynamicBitSet,
) -> crate::Result<()> {
    let folders = Folder::in_trees(lockfile, skipped, names, scripts, done);
    hold(lockfile, names, folders.iter())?;
    for &(tree_id, _) in scripts {
        trees_above(lockfile, tree_id).for_each(|tree| done.set(tree.id as usize));
    }
    Ok(())
}

pub(crate) fn hold_in_store(
    lockfile: &Lockfile,
    names: Names,
    store: &Store,
    whole: Option<&Store>,
    is_new: bool,
) -> crate::Result<WaitingLinks> {
    let (waiting, folders) = Folder::in_store(lockfile, store, whole, names, is_new);
    let folders = core::iter::once(&waiting.root).chain(&folders);
    hold(lockfile, &waiting.names, folders)?;
    Ok(waiting)
}

/// For what an earlier command installed.
pub fn hold_in_install_tree(
    manager: &mut PackageManager,
    names: &Names,
    scripts: &[(tree::Id, DependencyID)],
) -> crate::Result<()> {
    crate::prune::with_install_tree(manager, |manager| {
        let mut done = DynamicBitSet::init_empty(manager.lockfile.buffers.trees.len())?;
        hold_in_trees(&manager.lockfile, &[], names, scripts, &mut done)
    })?
}

/// For what an earlier command installed.
pub fn hold_in_whole_store(manager: &PackageManager, names: Names) -> crate::Result<()> {
    let store = crate::isolated_install::build_whole_store(manager, &manager.lockfile)?;
    hold_in_store(&manager.lockfile, names, &store, None, false).map(drop)
}

/// Other commands go on waiting.
pub fn put_back_between_rounds() -> crate::Result<()> {
    let mut held = HELD.lock().take();
    held.as_mut().map_or(Ok(()), Held::put_back)?;
    *HELD.lock() = held;
    Ok(())
}

pub fn release() -> crate::Result<()> {
    let Some(held) = HELD.lock().take() else {
        return Ok(());
    };
    let result = held.release();
    if ctrl_c::take_received() {
        ctrl_c::exit_like_child();
    }
    result
}

/// `Break`: it waits for the scripts that run, and starts no others.
pub(crate) fn exit_after_ctrl_c() -> ControlFlow<()> {
    if !ctrl_c::was_received() || !is_held() {
        return ControlFlow::Continue(());
    }
    if scripts_run() && scripts_have_time() {
        return ControlFlow::Break(());
    }
    release_unless_scripts_run();
    ctrl_c::exit_like_child()
}

/// From the first call on. A script can ignore the signal, or not get it.
fn scripts_have_time() -> bool {
    static END: OnceLock<Option<Instant>> = OnceLock::new();
    let end = END.get_or_init(|| {
        let end = Instant::now() + Duration::from_secs(1);
        crate::retry_timer::wake_at(end).then_some(end)
    });
    end.is_some_and(|end| Instant::now() < end)
}

fn scripts_run() -> bool {
    LifecycleScriptSubprocess::alive_count().load(Ordering::Relaxed) > 0
}

/// A script that outlives this process must not find them.
pub(crate) extern "C" fn release_unless_scripts_run() {
    if !scripts_run() {
        let held = HELD.lock().take();
        let _ = held.map(Held::release);
    } else if is_held() {
        bun_core::note!("node_modules is incomplete until the next bun install");
        Output::flush();
    }
}

fn this_project() -> String {
    let path = Path::from_top_level_dir();
    // Not every volume numbers its files.
    (sys::fstatat(Fd::cwd(), &path).ok())
        .filter(|folder| !matches!(folder.st_ino, 0 | u64::MAX))
        .map_or_else(
            || format!("<{}>", bun_wyhash::hash(&path)),
            |folder| format!("<{}:{}>", folder.st_dev, folder.st_ino),
        )
}

/// For the script of a dependency: this one, and those whose scripts have started this command.
pub(crate) fn installing_projects() -> Vec<u8> {
    let callers = BUN_INTERNAL_INSTALLING_PROJECTS.get().unwrap_or_default();
    [callers, this_project().as_bytes()].concat()
}

/// Before a command looks at `node_modules`.
pub fn release_for_others(lockfile: &Lockfile) {
    if let Some(callers) = BUN_INTERNAL_INSTALLING_PROJECTS.get()
        && strings::contains(callers, this_project().as_bytes())
    {
        Output::err_generic(
            "the script of a dependency cannot change the node_modules of the project that installs it",
            (),
        );
        Global::exit(1);
    }
    if is_incomplete()
        && let Err(err) = Lock::acquire().and_then(|lock| {
            put_back(&all_own_node_modules(lockfile), BinLinks::Leave).map(|()| lock.remove())
        })
    {
        bun_core::warn!("failed to restore node_modules: {}", err);
    }
}

/// What is moved aside of the `node_modules` of a tree.
pub(crate) fn held_part_of(lockfile: &Lockfile, tree_id: tree::Id) -> Option<Dir> {
    let (base, path) = place_of(lockfile, tree_id).filter(|_| is_held())?;
    (core::iter::once(HELD_FOLDER).chain(bun_paths::components(&path[base.len()..])))
        .try_fold(Dir::open(&base).ok()?, |dir, name| {
            open_real_subdir(&dir, name)
        })
}

/// `prune::prune_bins`, once it can tell which links are dead.
pub(crate) fn prune_bins(path: Path, node_modules: &Dir) {
    if let Some(held) = &mut *HELD.lock() {
        return held.lost_packages.push(path);
    }
    crate::prune::prune_bins(node_modules);
}

/// The name that the output of a failed script misses.
pub(crate) fn missed_in(output: &[u8]) -> Option<Vec<u8>> {
    let held = HELD.lock();
    let names = &held.as_ref()?.names;
    strings::split(output, b"\n")
        .filter(|line| {
            [&b"not found"[..], b"Cannot find", b"not recognized"]
                .iter()
                .any(|words| strings::contains(line, words))
        })
        .flat_map(|line| strings::split_any(line, b" '\":\r"))
        .find_map(|word| names.iter().find(|name| **name == *package_of(word)))
        .cloned()
}
