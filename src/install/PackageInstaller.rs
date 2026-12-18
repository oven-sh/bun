use core::ops::DerefMut;
use core::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use crate::resolvers::folder_resolver::is_whole_file_system;
use bun_collections::{ArrayHashMap, IdSet, IdSlice, IdVec, StringHashMap};
use bun_core::fmt::PathSep;
use bun_core::fmt::PushFmt as _;
use bun_core::scoped::SetForScope;
use bun_core::{Global, Output};
use bun_core::{ZStr, strings};
use bun_paths::{MAX_PATH_BYTES, NameTooLong, Path, PathBuffer};
use bun_semver::String;
use bun_sys::{Dir, Fd};

use crate::bin_real as bin;
use crate::bun_fs::FileSystem;
use crate::bun_progress::NodeId;

use crate::lifecycle_script_runner::{InstallCtx, LifecycleScriptSubprocess, UnfinishedScripts};
// `Lockfile` here is the in-crate `crate::lockfile::Lockfile` (the
// struct `PackageManager.lockfile` actually carries). `lockfile_real` is still
// imported for `tree::Id` / `Tree` / `package::*`, all of
// which are the same types re-exported through `crate::lockfile`.
use crate::lockfile::Lockfile;
use crate::lockfile_real::package::{PackageColumns, scripts::Scripts as PackageScripts};
use crate::lockfile_real::{self as lockfile, Tree, tree};
use crate::network_task::ForTarballError;
use crate::package_install::{self, PackageInstall, PackageJson};
use crate::package_manager::{self, Options, PackageManager};
use crate::package_manager_real::progress_strings::ProgressStrings;
use crate::package_manager_task as task;
use crate::patch_install::{self, PatchTask};
use crate::postinstall_optimizer::{self, PostinstallOptimizer};
use crate::resolution;
use crate::{
    DependencyID, DependencyInstallContext, ExtractData, OptionalPackageID, PackageID,
    TaskCallbackContext, TruncatedPackageNameHash,
};

bun_output::declare_scope!(PackageInstaller, hidden);

pub struct PendingLifecycleScript {
    pub(crate) list: lockfile::package::scripts::List,
    pub(crate) dependency_id: DependencyID,
    pub(crate) tree_id: lockfile::tree::Id,
    pub(crate) optional: bool,
}

/// What can be in the project's `node_modules`.
pub(crate) enum RootContents {
    /// Packages that are replaced unless they have the right version.
    Verify,
    /// Packages that are all replaced.
    Replace,
    /// Nothing, as this install created it.
    Empty {
        /// For `set_outlived_root`: the workspaces whose first tree the install has reached.
        workspaces_seen: Vec<PackageID>,
    },
}

pub struct PackageInstaller<'a> {
    /// The `node_modules` of the current tree.
    pub(crate) node_modules: NodeModulesFolder,

    pub(crate) root_contents: RootContents,
    pub(crate) root_node_modules_folder: Dir,
    /// Acquired when the first package is linked, so an install with nothing to link never takes
    /// the lock.
    pub(crate) staging_lock: Option<package_install::StagingLock>,
    /// The `node_modules` that the last package was linked into. It's kept open for the next
    /// package.
    pub(crate) tree_dir: Option<TreeDir>,
    /// `None`: every package is linked in its turn.
    pub(crate) deferred: Option<DeferredLinks>,
    pub(crate) read_ahead: ReadAhead,
    pub(crate) summary: &'a mut package_install::Summary,
    pub(crate) destination_dir_subpath: Path,
    pub(crate) folder_path_buf: PathBuffer,
    pub(crate) successfully_installed: IdSet<PackageID>,
    /// Trees that live under a self-contained workspace: packages there are copied
    /// (real files) rather than hardlinked/cloned/symlinked from the cache, so tools
    /// that walk, prune or rewrite that node_modules cannot reach the shared cache.
    pub(crate) copy_trees: IdSet<tree::Id>,

    // fields used for running lifecycle scripts when it's safe
    //
    /// set of completed tree ids
    pub(crate) completed_trees: IdSet<tree::Id>,
    /// Number of entries across every tree's `pending_installs`. When it's zero, which is always
    /// the case if nothing had to be downloaded, `install_available_packages` returns early.
    pub(crate) pending_install_count: usize,
    /// the tree ids a tree depends on before it can run the lifecycle scripts of it's immediate dependencies
    pub(crate) tree_ids_to_trees_the_id_depends_on: bun_collections::DynamicBitSetList,
    pub(crate) pending_lifecycle_scripts: Vec<PendingLifecycleScript>,
    pub(crate) unfinished_scripts: UnfinishedScripts,
    pub(crate) direct_packages: IdSet<PackageID>,

    pub(crate) trusted_dependencies_from_update_requests: ArrayHashMap<PackageID, ()>,

    /// uses same ids as lockfile.trees
    pub(crate) trees: IdVec<tree::Id, TreeContext>,

    pub(crate) seen_bin_links: StringHashMap<()>,
}

use bun_core::UnwrapOrOom;

#[derive(Default)]
pub struct NodeModulesFolder {
    pub(crate) tree_id: lockfile::tree::Id,
    pub(crate) path: Vec<u8>,
}

pub struct TreeDir {
    tree_id: lockfile::tree::Id,
    dir: Dir,
    /// The last `@scope` in it that was seen to be no link.
    scope: Vec<u8>,
}

/// Packages whose files the thread pool links in the background. The main thread finishes
/// installing them afterwards.
pub struct DeferredLinks {
    jobs: Vec<package_install::LinkJob>,
    /// Work that came up after the given number of `jobs` and has to wait for them, so that
    /// everything still happens in order.
    events: Vec<(usize, DeferredEvent)>,
    /// The directories that the jobs link into.
    tree_dirs: Vec<TreeDir>,
    /// Trees that may share a directory with another tree. Only the main thread writes to those.
    shared_trees: IdSet<tree::Id>,
}

pub(crate) enum DeferredEvent {
    /// A package of this tree is done.
    Count(lockfile::tree::Id),
    /// A package that the main thread installs.
    Install {
        tree_id: lockfile::tree::Id,
        dependency_id: DependencyID,
        package_id: PackageID,
        needs_verify: bool,
    },
}

/// Returns true if `name` could collide with another entry's name on a case-insensitive volume.
fn may_fold(name: &[u8]) -> bool {
    name.iter()
        .any(|byte| byte.is_ascii_uppercase() || !byte.is_ascii())
}

impl DeferredLinks {
    /// Each is an open directory.
    const MAX_TREES: usize = 64;

    pub(crate) fn init(lockfile: &Lockfile) -> DeferredLinks {
        let trees = lockfile.buffers.trees.as_slice();
        let dependencies = lockfile.buffers.dependencies.as_slice();
        let string_buf = lockfile.buffers.string_bytes.as_slice();
        let resolutions = lockfile.packages.items_resolution();
        // The package whose `node_modules` a tree is, if its folder can be a link to it.
        let local_package = |tree: &Tree| -> Option<PackageID> {
            let package_id = lockfile.buffers.resolutions[tree.owner?.dependency_id];
            let package_id = package_id.within(resolutions)?;
            (!resolutions[package_id].tag.can_enqueue_install_task()).then_some(package_id)
        };

        let mut seen = IdSet::init_empty(resolutions.len()).unwrap_or_oom();
        let mut seen_twice = IdSet::init_empty(resolutions.len()).unwrap_or_oom();
        // The root's is tree 0.
        if !resolutions.is_empty() {
            seen.set(PackageID::ROOT);
        }
        for package_id in trees.iter().filter_map(&local_package) {
            if seen.is_set(package_id) {
                seen_twice.set(package_id);
            }
            seen.set(package_id);
        }

        // A parent tree comes before its children.
        let mut shared_trees = IdSet::init_empty(trees.len()).unwrap_or_oom();
        for (id, tree) in trees.iter_enumerated() {
            if let Some(owner) = tree.owner
                && (shared_trees.is_set(owner.parent)
                    || may_fold(owner.folder_name(dependencies, string_buf))
                    || local_package(tree).is_some_and(|package_id| seen_twice.is_set(package_id)))
            {
                shared_trees.set(id);
            }
        }

        DeferredLinks {
            jobs: Vec::new(),
            events: Vec::new(),
            tree_dirs: Vec::new(),
            shared_trees,
        }
    }
}

/// The thread pool reads the package.json of the packages that the walk reaches next. What it finds
/// holds until a package's folder changes. That takes a package that needs an install, a batch from
/// `take_deferred_links` or a process from `spawn_scripts`, and each of them resets this.
pub(crate) struct ReadAhead {
    upcoming: std::vec::IntoIter<Upcoming>,
    /// The packages in a row that were in place. That many are read ahead, so a reset wastes no
    /// more reads than have been used.
    streak: usize,
    /// The streak at which the reading starts.
    starts_at: usize,
}

struct Upcoming {
    tree_id: tree::Id,
    dependency_id: DependencyID,
    /// Relaxed: it is read after `ReadAhead::read` has joined the threads that write it.
    matches: AtomicBool,
}

impl ReadAhead {
    const MAX_THREADS: usize = 8;
    /// Fewer take less time than waking a thread does.
    const PACKAGES_PER_THREAD: usize = 32;

    pub(crate) fn new() -> ReadAhead {
        ReadAhead {
            upcoming: Default::default(),
            streak: 0,
            starts_at: Self::PACKAGES_PER_THREAD,
        }
    }

    fn reset(&mut self) {
        // Waking the threads did not pay off if the streak ended within their first reads.
        if (self.starts_at..2 * self.starts_at).contains(&self.streak) {
            self.starts_at *= 2;
        }
        self.upcoming = Default::default();
        self.streak = 0;
    }

    /// For the package that the walk has reached.
    fn package_json(
        &mut self,
        manager: &PackageManager,
        root_node_modules_folder: &Dir,
        tree_id: tree::Id,
        dependency_id: DependencyID,
        is_reset_before: impl Fn(tree::Id) -> bool,
    ) -> PackageJson {
        if self.upcoming.len() == 0
            && self.streak >= self.starts_at
            && bun_core::cpu_count() > 1
            && manager.pending_task_count() == 0
            && (manager.pending_lifecycle_script_tasks).load(Ordering::Relaxed) == 0
        {
            let buffers = &manager.lockfile.buffers;
            let upcoming: Vec<Upcoming> = (buffers.trees.iter_enumerated_from(tree_id))
                .take_while(|&(id, _)| id == tree_id || !is_reset_before(id))
                .flat_map(|(tree_id, tree)| {
                    let rows = tree.dependencies.get(&buffers.hoisted_dependencies);
                    rows.iter().map(move |&row| (tree_id, row))
                })
                .skip_while(|&(_, row)| row != dependency_id)
                .take(self.streak)
                .map(|(tree_id, dependency_id)| Upcoming {
                    tree_id,
                    dependency_id,
                    matches: AtomicBool::new(false),
                })
                .collect();
            Self::read(&manager.lockfile, root_node_modules_folder, &upcoming);
            self.upcoming = upcoming.into_iter();
        }
        match (self.upcoming)
            .find(|read| (read.tree_id, read.dependency_id) == (tree_id, dependency_id))
        {
            Some(read) if read.matches.load(Ordering::Relaxed) => PackageJson::Matches,
            _ => PackageJson::Unknown,
        }
    }

    /// Up to the first package that is not in place. Returns once every file is closed again.
    fn read(lockfile: &Lockfile, root_node_modules_folder: &Dir, upcoming: &[Upcoming]) {
        // Relaxed: it only hands out indices.
        let next = AtomicUsize::new(0);
        let buffers = &lockfile.buffers;
        let names = lockfile.packages.items_name();
        let resolutions = lockfile.packages.items_resolution();
        let read_until_done = || {
            let (mut path, mut depth_buf) = (Path::new(), tree::depth_buf_uninit());
            let mut node_modules = NodeModulesFolder::default();
            while let Some(placed) = upcoming.get(next.fetch_add(1, Ordering::Relaxed)) {
                let alias = &buffers.dependencies[placed.dependency_id].name;
                let alias = alias.slice(&buffers.string_bytes);
                let Some(package_id) = (buffers.resolutions[placed.dependency_id].within(names))
                    .filter(|&id| resolutions[id].tag == resolution::Tag::Npm)
                    .filter(|_| alias_is_safe_install_target(alias))
                else {
                    continue;
                };
                if node_modules.path.is_empty() || node_modules.tree_id != placed.tree_id {
                    // The walk reports the error when it gets there.
                    let Ok((from_root, _)) = tree::checked_relative_path_and_depth::<
                        { tree::IteratorPathStyle::NodeModules },
                    >(
                        &buffers.trees,
                        &buffers.hoisted_dependencies,
                        &buffers.dependencies,
                        &buffers.string_bytes,
                        placed.tree_id,
                        &mut path,
                        &mut depth_buf,
                    ) else {
                        continue;
                    };
                    node_modules.set_path(from_root);
                    node_modules.tree_id = placed.tree_id;
                }
                let version = resolutions[package_id].fmt(&buffers.string_bytes, PathSep::Posix);
                let is_match = package_install::ExpectedPackageJson {
                    node_modules: &node_modules,
                    destination_dir_subpath: alias,
                    package_name: names[package_id].slice(&buffers.string_bytes),
                    package_version: print_package_version(
                        &mut [0; 512],
                        &mut Vec::new(),
                        format_args!("{version}"),
                    ),
                }
                .verify_package_json_name_and_version(root_node_modules_folder);
                placed.matches.store(is_match, Ordering::Relaxed);
                if !is_match {
                    next.store(upcoming.len(), Ordering::Relaxed);
                }
            }
        };

        let pool = &*package_manager::THREAD_POOL;
        // If the OS can't start the pool's first worker, tasks scheduled on the pool would never
        // run.
        pool.warm(1);
        let threads = if pool.has_workers() {
            (upcoming.len() / Self::PACKAGES_PER_THREAD)
                .min(Self::MAX_THREADS)
                .min(pool.available_threads())
                .min(usize::from(bun_core::cpu_count() - 1))
        } else {
            0
        };
        pool.each_while(
            (),
            |(), (), _| read_until_done(),
            &vec![(); threads],
            read_until_done,
        );
    }
}

impl NodeModulesFolder {
    /// `from_root` is the path of a tree.
    pub(crate) fn set_path(&mut self, from_root: &[u8]) {
        let mut path = Path::from_top_level_dir();
        path.push_trailing_sep();
        path.extend_from_slice(from_root);
        self.path.clear();
        self.path.extend_from_slice(&path);
    }

    /// Returns the path of `file_path` in this folder, relative to the root `node_modules`, so a
    /// syscall on that directory's fd does not walk the directories above it.
    fn path_from_root(&self, file_path: &[u8]) -> Path {
        let folder = bun_paths::strip_prefix(&self.path, FileSystem::get().top_level_dir())
            .and_then(|rest| bun_paths::strip_prefix(rest, b"node_modules"))
            .unwrap_or(&self.path);
        // Windows needs `..` resolved. Elsewhere skip it: a warm install calls this for every package.
        if cfg!(windows) {
            Path::join(&[folder, file_path])
        } else {
            Path::from_parts(&[folder, file_path])
        }
    }

    pub(crate) fn directory_exists_at(
        &self,
        root_node_modules_dir: &Dir,
        file_path: &ZStr,
    ) -> bool {
        if file_path.len() + self.path.len() * 2 < MAX_PATH_BYTES {
            let path = self.path_from_root(file_path);
            return bun_sys::directory_exists_at(root_node_modules_dir, &path).unwrap_or(false);
        }

        let dir = match self.open_dir(root_node_modules_dir) {
            Ok(d) => d,
            Err(_) => return false,
        };
        bun_sys::directory_exists_at(&dir, file_path).unwrap_or(false)
    }

    /// Follows links.
    pub(crate) fn stat(
        &self,
        root_node_modules_dir: &Dir,
        file_path: &ZStr,
    ) -> Option<bun_sys::Stat> {
        if file_path.len() + self.path.len() * 2 < MAX_PATH_BYTES {
            return bun_sys::fstatat(root_node_modules_dir, &self.path_from_root(file_path)).ok();
        }

        let dir = self.open_dir(root_node_modules_dir).ok()?;
        bun_sys::fstatat(&dir, file_path).ok()
    }

    pub(crate) fn read_small_file(
        &self,
        root_node_modules_dir: &Dir,
        file_path: &ZStr,
    ) -> crate::Result<bun_sys::file::ReadToEndResult> {
        let file = self.open_file(root_node_modules_dir, file_path)?;
        Ok(match file.read_to_end_small() {
            Ok(bytes) => bun_sys::file::ReadToEndResult { bytes, err: None },
            Err(e) => bun_sys::file::ReadToEndResult {
                bytes: Vec::new(),
                err: Some(e),
            },
        })
    }

    pub(crate) fn open_file(
        &self,
        root_node_modules_dir: &Dir,
        file_path: &ZStr,
    ) -> crate::Result<bun_sys::File> {
        if self.path.len() + file_path.len() * 2 < MAX_PATH_BYTES {
            // If we do not run the risk of ENAMETOOLONG, then let's just avoid opening the extra directories altogether.
            let path = self.path_from_root(file_path);
            match root_node_modules_dir.open_file(&path, bun_sys::O::RDONLY, 0) {
                Err(e) => match e.get_errno() {
                    // Just incase we're wrong, let's try the fallback
                    bun_sys::Errno::EPERM
                    | bun_sys::Errno::EACCES
                    | bun_sys::Errno::EINVAL
                    | bun_sys::Errno::ENAMETOOLONG => {
                        // Use fallback
                    }
                    _ => return Err(e.to_zig_err().into()),
                },
                Ok(file) => return Ok(file),
            }
        }

        let dir = self.open_dir(root_node_modules_dir)?;
        let res = dir.open_file(file_path, bun_sys::O::RDONLY, 0);
        res.map_err(|e| e.to_zig_err().into())
    }

    pub(crate) fn open_dir(&self, root: &Dir) -> crate::Result<Dir> {
        #[cfg(unix)]
        {
            return root
                .open_at_with(&self.path, 0)
                .map_err(|e| e.to_zig_err().into());
        }

        #[cfg(not(unix))]
        {
            return Ok(Dir::from_fd(
                bun_sys::open_dir_at_windows_a(
                    root.fd(),
                    self.path.as_slice(),
                    bun_sys::WindowsOpenDirOptions {
                        can_rename_or_delete: false,
                        ..Default::default()
                    },
                )
                .map_err(|e| e.to_zig_err())?,
            ));
        }
    }

    fn make_and_open_dir(&self, root: &Dir, lockfile: &Lockfile) -> crate::Result<Dir> {
        #[cfg(unix)]
        {
            if lockfile.is_importer_tree_id(self.tree_id) {
                return Ok(root.make_open_path(self.path.as_slice(), Default::default())?);
            }
            let path = Path::from(&self.path);
            Ok(package_install::make_open_real_dir(root, &path)?)
        }

        #[cfg(not(unix))]
        {
            let _ = lockfile;
            Ok(Dir::from_fd(
                bun_sys::open_dir_at_windows_a(
                    root.fd(),
                    self.path.as_slice(),
                    bun_sys::WindowsOpenDirOptions {
                        can_rename_or_delete: false,
                        op: bun_sys::WindowsOpenDirOp::OpenOrCreate,
                        ..Default::default()
                    },
                )
                .map_err(|e| e.to_zig_err())?,
            ))
        }
    }
}

/// The point in the install at which a tree's bins are linked.
#[derive(Clone, Copy, PartialEq, Eq)]
enum BinPass {
    /// The tree just finished installing. A bin that points into a tree that has not finished yet
    /// is queued again for `Remaining`.
    TreeDone,
    Remaining,
    /// Lifecycle scripts have run. Names that already exist in `.bin` are not replaced.
    AfterScripts,
}

pub struct TreeContext {
    /// Each tree (other than the root tree) can accumulate packages it cannot install until
    /// each parent tree has installed their packages. We keep arrays of these pending
    /// packages for each tree, and drain them when a tree is completed (each of it's immediate
    /// dependencies are installed).
    ///
    /// Trees are drained breadth first because if the current tree is completed from
    /// the remaining pending installs, then any child tree has a higher chance of
    /// being able to install it's dependencies
    pub(crate) pending_installs: Vec<(DependencyInstallContext, PackageID)>,

    pub(crate) binaries: bin::PriorityQueue,
    /// Dependencies that have a bin and run lifecycle scripts, which may create the bin's file.
    /// A dependency is removed from the list once its bins are linked with no file missing.
    pub(crate) bins_after_scripts: Vec<bin::QueuedBin>,

    /// Number of installed dependencies. Could be successful or failure.
    pub(crate) install_count: usize,

    /// Dependencies whose folder in this tree is replaced by this install.
    pub(crate) replaced: Vec<DependencyID>,
    /// This tree is inside an ancestor's `replaced` folder. Everything on disk here is about to be
    /// deleted, so no package is skipped.
    pub(crate) inside_replaced_folder: bool,
    /// See `PackageInstaller::set_outlived_root`.
    pub(crate) outlived_root: bool,
}

type TreeContextId = lockfile::tree::Id;

/// Finds the tree whose `node_modules` contains `target_pkg_id`, walked in
/// Node resolution order from `<start_tree>/<alias>/`: the child tree at
/// `<start_tree>/<alias>/node_modules/`, then `start_tree`, then each ancestor.
fn find_native_binlink_target_tree(
    trees: &IdSlice<tree::Id, Tree>,
    hoisted_deps: &[DependencyID],
    resolutions: &IdSlice<DependencyID, OptionalPackageID>,
    deps: &IdSlice<DependencyID, crate::Dependency>,
    string_buf: &[u8],
    start_tree: lockfile::tree::Id,
    alias: &[u8],
    target_pkg_id: PackageID,
) -> Option<lockfile::tree::Id> {
    let tree_contains = |id: lockfile::tree::Id| -> bool {
        trees[id]
            .dependencies
            .get(hoisted_deps)
            .iter()
            .any(|&dep_id| resolutions[dep_id] == target_pkg_id)
    };

    // A tree comes after its parent.
    for (id, t) in trees.iter_enumerated_from(tree::Id::from_index(start_tree.index() + 1)) {
        if let Some(owner) = t.owner
            && owner.parent == start_tree
            && owner.folder_name(deps, string_buf) == alias
            && !t.is_unlinked_member(trees, hoisted_deps, deps)
        {
            if tree_contains(id) {
                return Some(id);
            }
            break;
        }
    }

    tree::ancestors(trees, Some(start_tree))
        .map(|(id, _)| id)
        .find(|&id| tree_contains(id))
}

pub(crate) fn abs_node_modules_path(
    lockfile: &Lockfile,
    string_buf: &[u8],
    tree_id: lockfile::tree::Id,
) -> Option<Path> {
    let mut rel_buf = Path::new();
    let mut depth_buf = lockfile::tree::depth_buf_uninit();
    let (rel, _) = lockfile::tree::relative_path_and_depth::<
        { lockfile::tree::IteratorPathStyle::NodeModules },
    >(
        lockfile.buffers.trees.as_slice(),
        lockfile.buffers.hoisted_dependencies.as_slice(),
        lockfile.buffers.dependencies.as_slice(),
        string_buf,
        tree_id,
        &mut rel_buf,
        &mut depth_buf,
    );
    let mut abs = Path::from_top_level_dir();
    abs.push(rel);
    abs.check_len().ok()
}

/// For a workspace or a `link:` package, this only removes the link.
pub(crate) fn remove_placed_package(
    lockfile: &Lockfile,
    tree_id: lockfile::tree::Id,
    alias: &[u8],
) {
    let string_buf = lockfile.buffers.string_bytes.as_slice();
    let Some(Ok(node_modules)) =
        abs_node_modules_path(lockfile, string_buf, tree_id).map(|path| Dir::open(&path))
    else {
        return;
    };
    // Rename first: a delete can stop midway, and a half-deleted package must not pass `verify`.
    let moved = package_install::move_aside(
        &node_modules,
        &bun_core::ZBox::from_bytes(alias),
        bun_core::fast_random(),
    );
    if let Some(old) = moved {
        drop(old);
    } else {
        // If the rename fails, delete the files `verify` reads first.
        if let Some(package) = crate::prune::descend(&node_modules, alias) {
            let _ = package.delete_tree(b"package.json");
            let _ = package.delete_tree(package_install::BUN_TAG);
        }
        let _ = node_modules.delete_tree(alias);
    }
    crate::prune::prune_bins(&node_modules);
}

/// Only checks the path rules. Used for the name of the project itself, of a workspace, or of a
/// folder.
pub(crate) fn name_is_single_path_entry(name: &[u8]) -> bool {
    if name.len() >= MAX_PATH_BYTES || !crate::dependency::is_safe_install_folder_name(name) {
        return false;
    }

    match strings::count_char(name, b'/') {
        0 => true,
        1 => name[0] == b'@',
        _ => false,
    }
}

/// `node_modules/<alias>` is deleted and made again: it is no directory the installer owns there.
pub fn alias_is_safe_install_target(alias: &[u8]) -> bool {
    if !name_is_single_path_entry(alias) {
        return false;
    }

    let name = match strings::split_once_char(alias, b'/') {
        Some((scope, name)) if scope.len() > 1 => name,
        None if alias[0] != b'@' => alias,
        _ => return false,
    };
    // On a case-insensitive volume `NODE_MODULES` is `node_modules`.
    !name.starts_with(b".") && !name.eq_ignore_ascii_case(b"node_modules")
}

/// Formats the version label `PackageInstall` verifies and hashes patches
/// against. npm versions fit `buf`; tarball, folder and git resolutions (and
/// prerelease tags) repeat a user-supplied path, URL or tag of unbounded
/// length, so a label that does not fit is formatted into `spill` instead.
fn print_package_version<'a>(
    buf: &'a mut [u8],
    spill: &'a mut Vec<u8>,
    args: core::fmt::Arguments<'_>,
) -> &'a [u8] {
    if let Ok(label) = bun_core::fmt::buf_print(buf, args) {
        return label;
    }
    spill.push_fmt(args);
    spill
}

impl PackageInstaller<'_> {
    /// Increments the number of installed packages for the current tree and runs available scripts
    /// if the tree is finished.
    fn increment_tree_install_count(
        &mut self,
        manager: &mut PackageManager,
        is_pending_package_install: bool,
        log_level: Options::LogLevel,
    ) {
        let tree_id = self.node_modules.tree_id;
        if self.defer_event(|| DeferredEvent::Count(tree_id)) {
            return;
        }
        let max = manager.lockfile.buffers.trees.as_slice()[tree_id]
            .dependencies
            .len as usize;

        if self.completed_trees.is_set(tree_id) {
            if cfg!(debug_assertions) {
                Output::panic(format_args!(
                    "Installed more packages than expected for tree id: {}. Expected: {}",
                    tree_id, max
                ));
            }

            return;
        }

        let tree = &mut self.trees[tree_id];
        tree.install_count += 1;
        if tree.install_count < max {
            return;
        }

        self.completed_trees.set(tree_id);

        if self.trees[tree_id].binaries.count() > 0 {
            self.seen_bin_links.clear();

            self.link_tree_bins(manager, tree_id, BinPass::TreeDone);
        }

        if !is_pending_package_install {
            const FORCE: bool = false;
            self.install_available_packages::<FORCE>(manager, log_level);
        }
        self.run_available_scripts(manager, log_level);
    }

    fn fail(
        &mut self,
        manager: &mut PackageManager,
        is_pending_package_install: bool,
        log_level: Options::LogLevel,
    ) {
        self.summary.fail += 1;
        self.increment_tree_install_count(manager, is_pending_package_install, log_level);
    }

    fn link_tree_bins(&mut self, manager: &PackageManager, tree_id: TreeContextId, pass: BinPass) {
        let lockfile = &*manager.lockfile;
        let string_buf = lockfile.buffers.string_bytes.as_slice();
        let node_modules_path = Path::from(&self.node_modules.path);
        let mut is_behind_link = (!lockfile.is_importer_tree_id(tree_id)).then_some(false);

        let pkgs = &lockfile.packages;
        let pkg_name_hashes = pkgs.items_name_hash();
        let pkg_metas = pkgs.items_meta();
        let pkg_resolutions_lists = pkgs.items_resolutions();
        let pkg_resolutions_buffer = lockfile.buffers.resolutions.as_slice();
        let pkg_names = pkgs.items_name();
        let pkg_bins = pkgs.items_bin();

        let completed_trees = &self.completed_trees;
        let ctx = bin::PriorityQueueContext {
            lockfile,
            direct_packages: &self.direct_packages,
        };
        let tree = &mut self.trees[tree_id];
        let mut deferred: Vec<bin::QueuedBin> = Vec::new();

        // If the `.bin` path is too long, the linker reports an error for each bin.
        if let Ok(bin_dir) = Path::from_parts(&[&node_modules_path, b".bin"]).check_len()
            && let Err(err) =
                crate::prune::remove_planted_link(&self.root_node_modules_folder, &bin_dir)
        {
            bun_ast::add_error_pretty!(
                manager.log,
                None,
                bun_ast::Loc::EMPTY,
                "failed to link into <b>{}<r>: {}",
                bun_core::fmt::EscapeControlChars(bstr::BStr::new(err.path.as_ref())),
                bstr::BStr::new(err.name()),
            );
            while tree.binaries.remove_or_null(&ctx).is_some() {}
            return;
        }
        if pass == BinPass::AfterScripts {
            bin::see_linked_names(&node_modules_path, &mut self.seen_bin_links);
        }

        while let Some((dep_id, package_id)) = tree.binaries.remove_or_null(&ctx) {
            debug_assert!(lockfile.buffers.dependencies.has(dep_id));
            let bin = pkg_bins[package_id];
            debug_assert!(bin.tag != bin::Tag::None);

            let alias = lockfile.buffers.dependencies.as_slice()[dep_id]
                .name
                .slice(string_buf);
            let mut target_package_name = alias;
            let mut can_retry_without_native_binlink_optimization = false;
            let mut target_node_modules_path_opt: Option<Path> = None;
            let mut defer_this_bin = false;

            'native_binlink_optimization: {
                if !manager.postinstall_optimizer.is_native_binlink_enabled() {
                    break 'native_binlink_optimization;
                }
                // Check for native binlink optimization
                let name_hash = pkg_name_hashes[package_id];
                if let Some(optimizer) =
                    manager
                        .postinstall_optimizer
                        .get(&postinstall_optimizer::PkgInfo {
                            name_hash,
                            ..Default::default()
                        })
                {
                    match optimizer {
                        PostinstallOptimizer::NativeBinlink => {
                            let target_cpu = manager.options.cpu;
                            let target_os = manager.options.os;
                            let target_libc = manager.options.libc;
                            if let Some(replacement_pkg_id) =
                                PostinstallOptimizer::get_native_binlink_replacement_package_id(
                                    pkg_resolutions_lists[package_id].get(pkg_resolutions_buffer),
                                    pkg_metas,
                                    target_cpu,
                                    target_os,
                                    target_libc,
                                )
                            {
                                let Some(target_tree_id) = find_native_binlink_target_tree(
                                    lockfile.buffers.trees.as_slice(),
                                    lockfile.buffers.hoisted_dependencies.as_slice(),
                                    lockfile.buffers.resolutions.as_slice(),
                                    lockfile.buffers.dependencies.as_slice(),
                                    string_buf,
                                    tree_id,
                                    alias,
                                    replacement_pkg_id,
                                ) else {
                                    break 'native_binlink_optimization;
                                };

                                if target_tree_id != tree_id {
                                    if pass == BinPass::TreeDone
                                        && !completed_trees.is_set(target_tree_id)
                                    {
                                        // Platform package's tree isn't installed
                                        // yet: link the package's own bin now and
                                        // re-queue for `link_remaining_bins`.
                                        defer_this_bin = true;
                                        break 'native_binlink_optimization;
                                    }
                                    target_node_modules_path_opt =
                                        abs_node_modules_path(lockfile, string_buf, target_tree_id);
                                    if target_node_modules_path_opt.is_none() {
                                        break 'native_binlink_optimization;
                                    }
                                }

                                target_package_name =
                                    pkg_names[replacement_pkg_id].slice(string_buf);
                                can_retry_without_native_binlink_optimization = true;
                            }
                        }
                        PostinstallOptimizer::Ignore => {}
                    }
                }
            }

            if defer_this_bin {
                deferred.push((dep_id, package_id));
            }
            // globally linked packages should always belong to the root
            // tree (0).
            let global = tree_id == tree::Id::ROOT
                && manager.links_bins_globally(
                    package_id,
                    self.successfully_installed
                        .is_set_allow_out_of_bound(package_id, false),
                );
            // The other global packages keep their links in the global bin dir.
            if !global
                && tree_id == tree::Id::ROOT
                && manager.options.global
                && pkgs.items_dependencies()[PackageID::ROOT].contains(dep_id)
            {
                continue;
            }

            loop {
                let mut bin_linker = bin::Linker {
                    bin,
                    global_bin_path: manager.options.bin_path,
                    package_name: alias,
                    target_package_name,
                    string_buf,
                    extern_string_buf: lockfile.buffers.extern_strings.as_slice(),
                    seen: Some(&mut self.seen_bin_links),
                    target_node_modules_path: target_node_modules_path_opt
                        .as_deref()
                        .map(ZStr::as_bytes),
                    node_modules_path: &node_modules_path,
                    is_behind_link,
                    err: None,
                    skipped_due_to_missing_bin: false,
                };

                bin_linker.link(global);
                is_behind_link = bin_linker.is_behind_link;

                if can_retry_without_native_binlink_optimization
                    && (bin_linker.skipped_due_to_missing_bin || bin_linker.err.is_some())
                {
                    can_retry_without_native_binlink_optimization = false;
                    if PackageManager::verbose_install() {
                        bun_core::pretty_errorln!(
                            "<d>[Bin Linker]<r> {} -> {} retrying without native bin link",
                            bstr::BStr::new(alias),
                            bstr::BStr::new(target_package_name),
                        );
                    }
                    target_package_name = alias;
                    target_node_modules_path_opt = None;
                    continue;
                }

                if !bin_linker.skipped_due_to_missing_bin {
                    tree.bins_after_scripts.retain(|&(id, _)| id != dep_id);
                }
                if let Some(err) = bin_linker.err {
                    if global {
                        // Print the error instead of logging it. A logged error stops the lockfile
                        // from being saved, and `bun remove -g` can only remove saved packages.
                        self.summary.fail += 1;
                        if manager.options.log_level != Options::LogLevel::Silent {
                            bun_core::pretty_errorln!(
                                "<r><red>error<r>: failed to link <b>{}<r>: {}",
                                bstr::BStr::new(alias),
                                err.name(),
                            );
                        }
                    } else {
                        bun_ast::add_error_pretty!(
                            manager.log,
                            None,
                            bun_ast::Loc::EMPTY,
                            "failed to link <b>{}<r>: {}",
                            bstr::BStr::new(alias),
                            err.name(),
                        );
                    }

                    if manager.options.enable.fail_early() {
                        manager.crash();
                    }
                }

                break;
            }
        }

        for queued in deferred {
            tree.binaries.add(queued, &ctx);
        }
    }

    pub(crate) fn link_remaining_bins(&mut self, manager: &PackageManager) {
        self.link_queued_bins(manager, BinPass::Remaining);
    }

    fn queue_bins(&mut self, lockfile: &Lockfile, dep_id: DependencyID, package_id: PackageID) {
        if lockfile.packages.items_bin()[package_id].tag != bin::Tag::None {
            let ctx = bin::PriorityQueueContext {
                lockfile,
                direct_packages: &self.direct_packages,
            };
            let tree = &mut self.trees[self.node_modules.tree_id];
            tree.binaries.add((dep_id, package_id), &ctx);
        }
    }

    fn link_queued_bins(&mut self, manager: &PackageManager, pass: BinPass) {
        let mut depth_buf = lockfile::tree::depth_buf_uninit();
        let mut node_modules_rel_path_buf = Path::new();

        for tree_id in self.trees.ids() {
            if self.trees[tree_id].binaries.count() > 0 {
                self.seen_bin_links.clear();
                let (rel_path, _) = lockfile::tree::relative_path_and_depth::<
                    { lockfile::tree::IteratorPathStyle::NodeModules },
                >(
                    manager.lockfile.buffers.trees.as_slice(),
                    manager.lockfile.buffers.hoisted_dependencies.as_slice(),
                    manager.lockfile.buffers.dependencies.as_slice(),
                    manager.lockfile.buffers.string_bytes.as_slice(),
                    tree_id,
                    &mut node_modules_rel_path_buf,
                    &mut depth_buf,
                );

                self.node_modules.set_path(rel_path);
                self.link_tree_bins(manager, tree_id, pass);
            }
        }
    }

    /// Links the bins in `bins_after_scripts`, skipping any name that another package or a script
    /// already created.
    pub(crate) fn link_bins_after_scripts(&mut self, manager: &PackageManager) {
        let ctx = bin::PriorityQueueContext {
            lockfile: &manager.lockfile,
            direct_packages: &self.direct_packages,
        };
        let mut queued = false;
        for tree in self.trees.iter_mut() {
            for bin in core::mem::take(&mut tree.bins_after_scripts) {
                tree.binaries.add(bin, &ctx);
                queued = true;
            }
        }
        if queued {
            self.link_queued_bins(manager, BinPass::AfterScripts);
        }
    }

    pub(crate) fn run_available_scripts(
        &mut self,
        manager: &mut PackageManager,
        log_level: Options::LogLevel,
    ) {
        let mut i: usize = self.pending_lifecycle_scripts.len();
        while i > 0 {
            i -= 1;
            if !self.can_run_scripts(manager, self.pending_lifecycle_scripts[i].tree_id) {
                continue;
            }
            let entry = self.pending_lifecycle_scripts.swap_remove(i);
            self.spawn_scripts(manager, entry, log_level);
        }
    }

    fn spawn_scripts(
        &mut self,
        manager: &mut PackageManager,
        mut entry: PendingLifecycleScript,
        log_level: Options::LogLevel,
    ) {
        self.read_ahead.reset();
        let name = entry.list.package_name.clone();
        let output_in_foreground = false;
        if entry.list.is_dependency {
            entry.list.bin_conflicts = bin::find_bin_conflicts(
                &manager.lockfile,
                &self.direct_packages,
                entry.tree_id,
                entry.dependency_id,
            );
        }
        if let Err(err) = manager.spawn_package_lifecycle_scripts(
            entry.list,
            entry.optional,
            output_in_foreground,
            Some(InstallCtx::Hoisted {
                tree_id: entry.tree_id,
                unfinished: std::rc::Rc::clone(&self.unfinished_scripts),
            }),
        ) {
            // The next install runs the scripts.
            remove_placed_package(&manager.lockfile, entry.tree_id, &name);
            if !entry.optional {
                self.on_scripts_error(manager, log_level, "spawn life-cycle", &name, err);
            }
        }
    }

    #[cold]
    fn on_scripts_error(
        &mut self,
        manager: &PackageManager,
        log_level: Options::LogLevel,
        action: &str,
        name: &[u8],
        err: crate::Error,
    ) {
        let name = bstr::BStr::new(name);
        if log_level.show_progress() {
            if Output::enable_ansi_colors_stderr() {
                manager.progress.log(format_args!(
                    bun_core::pretty_fmt!(
                        "\n<r><red>error:<r> failed to {s} scripts for <b>{s}<r>: {s}\n",
                        true
                    ),
                    action,
                    name,
                    err.name(),
                ));
            } else {
                manager.progress.log(format_args!(
                    bun_core::pretty_fmt!(
                        "\n<r><red>error:<r> failed to {s} scripts for <b>{s}<r>: {s}\n",
                        false
                    ),
                    action,
                    name,
                    err.name(),
                ));
            }
        } else if log_level != Options::LogLevel::Silent {
            bun_core::pretty_errorln!(
                "\n<r><red>error:<r> failed to {} scripts for <b>{}<r>: {}\n",
                action,
                name,
                err.name(),
            );
        }

        if manager.options.enable.fail_early() {
            Global::exit(1);
        }

        Output::flush();
        self.summary.fail += 1;
    }

    pub(crate) fn install_available_packages<const FORCE: bool>(
        &mut self,
        manager: &mut PackageManager,
        log_level: Options::LogLevel,
    ) {
        if self.pending_install_count == 0 {
            return;
        }
        let mut scope = self.leave_tree();
        let this = &mut *scope;

        for i in this.trees.ids() {
            if this.trees[i].pending_installs.is_empty() {
                continue;
            }
            if FORCE
                || Self::can_install_package_for_tree(
                    &this.completed_trees,
                    manager.lockfile.buffers.trees.as_slice(),
                    i,
                )
            {
                // If installing these packages completes the tree, we don't allow it
                // to call `installAvailablePackages` recursively. Starting at id 0 and
                // going up ensures we will reach any trees that will be able to install
                // packages upon completing the current tree
                let pending = core::mem::take(&mut this.trees[i].pending_installs);
                this.pending_install_count -= pending.len();
                for (context, package_id) in pending {
                    let name = manager.lockfile.packages.items_name()[package_id];
                    this.node_modules.tree_id = context.tree_id;
                    this.node_modules.path = context.path;

                    let needs_verify = false;
                    let is_pending_package_install = true;
                    this.install_package_with_name(
                        manager,
                        // This id might be different from the id used to enqueue the task. Important
                        // to use the correct one because the package might be aliased with a different
                        // name
                        context.dependency_id,
                        package_id,
                        log_level,
                        name,
                        needs_verify,
                        is_pending_package_install,
                    );
                }
            }
        }
    }

    pub(crate) fn complete_remaining_scripts(
        &mut self,
        manager: &mut PackageManager,
        log_level: Options::LogLevel,
    ) {
        for entry in core::mem::take(&mut self.pending_lifecycle_scripts) {
            // Don't use `sleep`, which only returns once every script has exited. One script
            // exiting is enough to make room.
            manager.sleep_until(|manager| {
                manager.report_slow_lifecycle_scripts();
                // .monotonic is okay because this value isn't modified from any other thread.
                // (Scripts are spawned on this thread.)
                LifecycleScriptSubprocess::alive_count().load(Ordering::Relaxed)
                    < manager.options.max_concurrent_lifecycle_scripts
            });

            self.spawn_scripts(manager, entry, log_level);
        }

        // .monotonic is okay because this value isn't modified from any other thread.
        while manager
            .pending_lifecycle_script_tasks
            .load(Ordering::Relaxed)
            > 0
        {
            manager.report_slow_lifecycle_scripts();

            if log_level.show_progress() {
                if let Some(scripts_node) = manager.scripts_node {
                    manager.progress.activate(scripts_node);
                    manager.progress.refresh();
                }
            }

            manager.sleep();
        }
    }

    /// Check if a tree is ready to start running lifecycle scripts
    fn can_run_scripts(
        &self,
        manager: &PackageManager,
        scripts_tree_id: lockfile::tree::Id,
    ) -> bool {
        let deps = (self.tree_ids_to_trees_the_id_depends_on).at(scripts_tree_id.get());
        // .monotonic is okay because this value isn't modified from any other thread.
        (deps.subset_of(self.completed_trees.raw()) || deps.eql(self.completed_trees.raw()))
            && LifecycleScriptSubprocess::alive_count().load(Ordering::Relaxed)
                < manager.options.max_concurrent_lifecycle_scripts
    }

    /// A tree can start installing packages when the parent has installed all its packages. If the parent
    /// isn't finished, we need to wait because it's possible a package installed in this tree will be deleted by the parent.
    fn can_install_package_for_tree(
        completed_trees: &IdSet<tree::Id>,
        trees: &IdSlice<tree::Id, Tree>,
        package_tree_id: lockfile::tree::Id,
    ) -> bool {
        tree::ancestors(trees, trees[package_tree_id].parent())
            .all(|(id, _)| completed_trees.is_set(id))
    }

    /// Opens the tree's `node_modules`, creating it if needed, and keeps it open for the next
    /// package. `alias` is about to be replaced in it.
    fn open_tree_dir(
        lockfile: &Lockfile,
        deferred: &mut Option<DeferredLinks>,
        tree_dir: &mut Option<TreeDir>,
        node_modules: &NodeModulesFolder,
        root_node_modules_folder: &Dir,
        alias: &[u8],
    ) -> crate::Result<Fd> {
        let tree_id = node_modules.tree_id;
        let kept = deferred.as_mut().and_then(|deferred| {
            (deferred.tree_dirs.iter_mut().rev()).find(|open| open.tree_id == tree_id)
        });
        let open = match kept {
            Some(open) => open,
            None => match tree_dir {
                Some(open) if open.tree_id == tree_id => open,
                _ => {
                    // Closes the other tree's first.
                    *tree_dir = None;
                    tree_dir.insert(TreeDir {
                        tree_id,
                        dir: node_modules.make_and_open_dir(root_node_modules_folder, lockfile)?,
                        scope: Vec::new(),
                    })
                }
            },
        };

        if let Some((scope, _)) = strings::split_once_char(alias, b'/')
            && open.scope != scope
        {
            // Open it relative to the directory that's already open, so the full path doesn't have
            // to fit in a buffer.
            #[cfg(not(windows))]
            let scope_path = Path::from(scope);
            #[cfg(windows)]
            let scope_path = Path::join(&[&node_modules.path, scope]);
            crate::prune::remove_planted_link(&open.dir, &scope_path)?;
            open.scope.clear();
            open.scope.extend_from_slice(scope);
        }
        Ok(open.dir.fd())
    }

    /// Returns true if the thread pool can link this package's files. The package is in the current
    /// tree.
    fn can_defer_link(
        &self,
        manager: &PackageManager,
        alias: &[u8],
        pkg_name: &[u8],
        package_id: PackageID,
    ) -> bool {
        let Some(deferred) = &self.deferred else {
            return false;
        };
        let tree_id = self.node_modules.tree_id;
        let resolution = &manager.lockfile.packages.items_resolution()[package_id];
        resolution.tag.can_enqueue_install_task()
            && (deferred.tree_dirs.len() < DeferredLinks::MAX_TREES
                || (deferred.tree_dirs.iter()).any(|open| open.tree_id == tree_id))
            && !deferred.shared_trees.is_set(tree_id)
            && !may_fold(alias)
            // Another install is running in this project. Two installs that both link in batches
            // would keep replacing each other's packages.
            && !(self.staging_lock.as_ref()).is_some_and(|lock| lock.is_busy())
            // Placing a trusted package and listing its scripts is one step, because a failed
            // install removes the listed packages.
            && !(self.trusted_dependencies_from_update_requests).contains(&package_id)
            && !manager.lockfile.has_trusted_dependency(&manager.options, alias, pkg_name, resolution)
    }

    fn defer_link(&mut self, job: package_install::LinkJob) {
        let deferred = self.deferred.as_mut().expect("can_defer_link");
        deferred
            .tree_dirs
            .extend((self.tree_dir).take_if(|open| open.tree_id == job.tree_id));
        deferred.jobs.push(job);
    }

    /// Returns true if earlier packages are still waiting for their files. In that case the event
    /// is queued behind them.
    fn defer_event(&mut self, event: impl FnOnce() -> DeferredEvent) -> bool {
        match &mut self.deferred {
            Some(deferred) if !deferred.jobs.is_empty() => {
                deferred.events.push((deferred.jobs.len(), event()));
                true
            }
            _ => false,
        }
    }

    /// Back in the current tree on drop.
    #[must_use]
    pub(crate) fn leave_tree(&mut self) -> impl DerefMut<Target = Self> {
        SetForScope::new(self, |this| &mut this.node_modules, Default::default())
    }

    /// Makes `tree_id` the current tree, as the walk does.
    fn enter_tree(&mut self, lockfile: &Lockfile, tree_id: lockfile::tree::Id) {
        let mut depth_buf = lockfile::tree::depth_buf_uninit();
        let mut rel_path_buf = Path::new();
        let (rel_path, _) = lockfile::tree::relative_path_and_depth::<
            { lockfile::tree::IteratorPathStyle::NodeModules },
        >(
            lockfile.buffers.trees.as_slice(),
            lockfile.buffers.hoisted_dependencies.as_slice(),
            lockfile.buffers.dependencies.as_slice(),
            lockfile.buffers.string_bytes.as_slice(),
            tree_id,
            &mut rel_path_buf,
            &mut depth_buf,
        );
        self.node_modules.set_path(rel_path);
        self.node_modules.tree_id = tree_id;
    }

    /// Returns true if the thread pool has to link the waiting packages before the walk enters
    /// `tree_id`.
    pub(crate) fn must_link_before(
        deferred: Option<&DeferredLinks>,
        completed_trees: &IdSet<tree::Id>,
        lockfile: &Lockfile,
        tree_id: lockfile::tree::Id,
    ) -> bool {
        deferred.is_some_and(|deferred| {
            !deferred.jobs.is_empty()
                && (deferred.tree_dirs.len() >= DeferredLinks::MAX_TREES
                    || !Self::can_install_package_for_tree(
                        completed_trees,
                        lockfile.buffers.trees.as_slice(),
                        tree_id,
                    ))
        })
    }

    pub(crate) fn has_deferred_links(&self) -> bool {
        (self.deferred.as_ref()).is_some_and(|deferred| !deferred.jobs.is_empty())
    }

    pub(crate) fn take_deferred_links(
        &mut self,
        manager: &mut PackageManager,
    ) -> Option<(package_install::LinkBatch, Vec<(usize, DeferredEvent)>)> {
        let deferred = self.deferred.as_mut()?;
        if deferred.jobs.is_empty() {
            return None;
        }
        self.read_ahead.reset();
        let staging = self
            .staging_lock
            .as_ref()
            .expect("taken for the first job")
            .mode();
        let batch = package_install::LinkBatch {
            jobs: core::mem::take(&mut deferred.jobs),
            cache: manager.get_cache_directory(),
            staging,
            next: Default::default(),
            remaining: Default::default(),
        };
        Some((batch, core::mem::take(&mut deferred.events)))
    }

    /// Finishes installing each linked package and runs the events queued behind it, in order. Must
    /// not be called from inside `run_tasks`.
    pub(crate) fn finish_links(
        &mut self,
        manager: &mut PackageManager,
        batch: package_install::LinkBatch,
        events: Vec<(usize, DeferredEvent)>,
        log_level: Options::LogLevel,
    ) {
        let mut scope = self.leave_tree();
        let this = &mut *scope;
        // A tree that's complete now unblocks the trees below it.
        let is_pending_package_install = false;

        let mut events = events.into_iter().peekable();
        for (index, job) in batch.jobs.into_iter().enumerate() {
            if this.node_modules.path.is_empty() || this.node_modules.tree_id != job.tree_id {
                this.enter_tree(&manager.lockfile, job.tree_id);
            }
            this.finish_install(
                manager,
                job.dependency_id,
                job.package_id,
                log_level,
                manager.lockfile.packages.items_name()[job.package_id],
                is_pending_package_install,
                job.tree_dir,
                job.result.into_inner().expect("linked").report(),
            );
            while let Some((_, event)) = events.next_if(|(after, _)| *after == index + 1) {
                let (DeferredEvent::Count(tree_id) | DeferredEvent::Install { tree_id, .. }) =
                    event;
                if this.node_modules.tree_id != tree_id {
                    this.enter_tree(&manager.lockfile, tree_id);
                }
                match event {
                    DeferredEvent::Count(_) => {
                        this.increment_tree_install_count(
                            manager,
                            is_pending_package_install,
                            log_level,
                        );
                    }
                    DeferredEvent::Install {
                        dependency_id,
                        package_id,
                        needs_verify,
                        ..
                    } => {
                        this.install_package_with_name(
                            manager,
                            dependency_id,
                            package_id,
                            log_level,
                            manager.lockfile.packages.items_name()[package_id],
                            needs_verify,
                            is_pending_package_install,
                        );
                    }
                }
            }
        }
        debug_assert!(events.next().is_none());
        drop(scope);

        // The downloads and patches that this queued don't count as pending until they're
        // scheduled.
        manager.drain_dependency_list();

        if let Some(deferred) = &mut self.deferred {
            let jobs = &deferred.jobs;
            (deferred.tree_dirs).retain(|open| jobs.iter().any(|job| job.tree_id == open.tree_id));
        }
    }

    /// When this install creates the project's `node_modules`, there's nothing to delete before
    /// linking a package. A workspace's `node_modules` can still exist from an earlier install and
    /// contain older packages, so the delete isn't skipped there.
    ///
    /// This has to be decided before any of the workspace's packages are linked, because afterwards
    /// the folder always exists. `path` is the tree's `node_modules`, relative to the working
    /// directory.
    pub(crate) fn set_outlived_root(
        &mut self,
        lockfile: &Lockfile,
        tree_id: lockfile::tree::Id,
        path: &ZStr,
    ) {
        let RootContents::Empty { workspaces_seen } = &mut self.root_contents else {
            return;
        };
        let Some(owner) = lockfile.buffers.trees[tree_id].owner else {
            return;
        };
        let outlived = if lockfile.is_importer_tree_id(tree_id)
            && let Some(workspace) = lockfile.buffers.resolutions[owner.dependency_id].get()
        {
            // A workspace that's depended on under two names has two trees for one folder. Whatever
            // the second tree finds there was linked by this install for the first tree.
            let is_first_tree = !workspace.is_in(workspaces_seen);
            if is_first_tree {
                workspaces_seen.push(workspace);
            }
            is_first_tree && bun_sys::directory_exists_at(Fd::cwd(), path).unwrap_or(true)
        } else {
            self.trees[owner.parent].outlived_root
        };
        self.trees[tree_id].outlived_root = outlived;
    }

    /// Trees are visited in id order, so the parent's `replaced` is complete.
    pub(crate) fn set_inside_replaced_folder(
        &mut self,
        lockfile: &Lockfile,
        tree_id: lockfile::tree::Id,
    ) {
        let tree = lockfile.buffers.trees.as_slice()[tree_id];
        let Some(owner) = tree.owner else {
            return;
        };
        debug_assert!(owner.parent < tree_id);

        let parent = &self.trees[owner.parent];
        let inside = parent.inside_replaced_folder || {
            let deps = lockfile.buffers.dependencies.as_slice();
            let string_buf = lockfile.buffers.string_bytes.as_slice();
            let folder = owner.folder_name(deps, string_buf);
            let buffers = &lockfile.buffers;
            !tree.is_unlinked_member(&buffers.trees, &buffers.hoisted_dependencies, deps)
                && parent
                    .replaced
                    .iter()
                    .any(|&dep_id| deps[dep_id].name.slice(string_buf) == folder)
        };
        self.trees[tree_id].inside_replaced_folder = inside;
    }

    fn grow_successfully_installed(&mut self, lockfile: &Lockfile) {
        // fixes an assertion failure where a transitive dependency is a git dependency newly added to the lockfile after the list of dependencies has been resized
        // this assertion failure would also only happen after the lockfile has been written to disk and the summary is being printed.
        let len = lockfile.packages.len();
        if self.successfully_installed.bit_length() < len {
            self.successfully_installed
                .resize(len, false)
                .unwrap_or_oom();
        }
    }

    /// Install versions of a package which are waiting on a network request
    pub(crate) fn install_enqueued_packages_after_extraction(
        &mut self,
        manager: &mut PackageManager,
        task_id: task::Id,
        subject: task::Subject,
        data: &ExtractData,
        log_level: Options::LogLevel,
    ) {
        // TODO(dylan-conway) most likely not needed now that the package isn't appended
        self.grow_successfully_installed(&manager.lockfile);
        let Some(package_id) = subject.package(&manager.lockfile) else {
            return;
        };
        let name = manager.lockfile.packages.items_name()[package_id];

        // If a newly computed integrity hash is available (e.g. for a GitHub
        // tarball) and the lockfile doesn't already have one, persist it so
        // the lockfile gets re-saved with the hash.
        // Before the callbacks below: a `file:` / URL tarball's cache entry is named after it.
        if data.integrity.tag.is_supported() {
            let pkg_metas = manager.lockfile.packages.items_meta_mut();
            if !pkg_metas[package_id].integrity.tag.is_supported() {
                pkg_metas[package_id].integrity = data.integrity;
                manager
                    .options
                    .enable
                    .set(Options::Enable::FORCE_SAVE_LOCKFILE, true);
            }
        }

        if let Some(removed) = manager.task_queue.fetch_remove(&task_id) {
            let callbacks = removed.value;
            let mut scope = self.leave_tree();
            let this = &mut *scope;

            if callbacks.is_empty() {
                bun_output::scoped_log!(
                    PackageInstaller,
                    "Unexpected state: no callbacks for async task."
                );
                return;
            }

            for cb in callbacks.iter() {
                let TaskCallbackContext::DependencyInstallContext(context) = cb else {
                    debug_assert!(false, "expected DependencyInstallContext");
                    continue;
                };
                let Some(callback_package_id) =
                    manager.lockfile.buffers.resolutions.as_slice()[context.dependency_id].get()
                else {
                    continue;
                };
                this.node_modules.tree_id = context.tree_id;
                // `DependencyInstallContext.path: Vec<u8>` — clone since `cb` is `&`.
                this.node_modules.path.clone_from(&context.path);
                let needs_verify = false;
                let is_pending_package_install = false;
                this.install_package_with_name(
                    manager,
                    // This id might be different from the id used to enqueue the task. Important
                    // to use the correct one because the package might be aliased with a different
                    // name
                    context.dependency_id,
                    callback_package_id,
                    log_level,
                    name,
                    needs_verify,
                    is_pending_package_install,
                );
            }
            return;
        }

        if cfg!(debug_assertions) {
            Output::panic(format_args!(
                "Ran callback to install enqueued packages, but there was no task associated with it. {}:{} (dependency_id: {})",
                bun_core::fmt::quote(name.slice(manager.lockfile.buffers.string_bytes.as_slice())),
                bun_core::fmt::quote(&data.url),
                subject.dependency(),
            ));
        }
    }

    /// The absolute path of `alias` in the current tree's `node_modules`.
    fn package_path(&self, alias: &[u8]) -> Result<Path, NameTooLong> {
        Path::from_parts(&[&self.node_modules.path, alias]).check_len()
    }

    fn get_installed_package_scripts_count(
        manager: &PackageManager,
        alias: &[u8],
        package_id: PackageID,
        resolution_tag: resolution::Tag,
        folder_path: &[u8],
        log_level: Options::LogLevel,
    ) -> usize {
        debug_assert!(resolution_tag != resolution::Tag::Root);
        debug_assert!(resolution_tag != resolution::Tag::Workspace);
        debug_assert!(package_id != PackageID::ROOT);
        let mut count: usize = 0;
        let (scripts, gypfile) = 'brk: {
            let scripts = manager.lockfile.packages.items_scripts()[package_id];
            // These may have no package.json.
            let is_folder = matches!(
                resolution_tag,
                resolution::Tag::Folder | resolution::Tag::Symlink
            );
            if scripts.filled && is_folder {
                break 'brk (scripts, None);
            }

            let mut temp = PackageScripts::default();
            let mut temp_lockfile = Lockfile::default();
            temp_lockfile.init_empty();
            let mut string_builder = temp_lockfile.string_builder();
            let log = manager.log;
            match temp.fill_from_package_json(&mut string_builder, log, folder_path) {
                Ok(gypfile) => break 'brk (temp, Some(gypfile)),
                Err(err) => {
                    if log_level != Options::LogLevel::Silent {
                        Output::err_generic(
                            bun_core::pretty_str!(
                                stderr,
                                "failed to fill lifecycle scripts for <b>{}<r>: {}"
                            ),
                            (bstr::BStr::new(alias), err.name()),
                        );
                    }

                    if manager.options.enable.fail_early() {
                        Global::crash();
                    }

                    return 0;
                }
            }
        };

        debug_assert!(scripts.filled);

        match resolution_tag {
            resolution::Tag::Git | resolution::Tag::Github | resolution::Tag::Root => {
                // The `FIELD_NAMES` table lists each script field accessor.
                for &(_, accessor) in PackageScripts::FIELD_NAMES.iter() {
                    count += (!accessor(&scripts).is_empty()) as usize;
                }
            }
            _ => {
                count += (!scripts.preinstall.is_empty()) as usize;
                count += (!scripts.install.is_empty()) as usize;
                count += (!scripts.postinstall.is_empty()) as usize;
            }
        }

        count += scripts.wants_default_node_gyp(folder_path, gypfile) as usize;

        count
    }

    pub(crate) fn install_package_with_name(
        &mut self,
        manager: &mut PackageManager,
        dependency_id: DependencyID,
        package_id: PackageID,
        log_level: Options::LogLevel,
        pkg_name: String,
        // false when coming from download. if the package was downloaded
        // it was already determined to need an install
        needs_verify: bool,
        // we don't want to allow more package installs through
        // pending packages if we're already draining them.
        is_pending_package_install: bool,
    ) {
        let resolution = &manager.lockfile.packages.items_resolution()[package_id];
        macro_rules! string_buf {
            () => {
                manager.lockfile.buffers.string_bytes.as_slice()
            };
        }

        let alias = manager.lockfile.buffers.dependencies.as_slice()[dependency_id].name;

        // The alias is used as a path relative to `node_modules` for delete,
        // rename, and create operations. Refuse anything that could escape it.
        if !alias_is_safe_install_target(alias.slice(string_buf!())) {
            if log_level != Options::LogLevel::Silent {
                bun_core::pretty_errorln!(
                    "<r><red>error<r>: refusing to install dependency with unsafe name <b>{}<r>",
                    bun_core::fmt::for_terminal(bstr::BStr::new(alias.slice(string_buf!()))),
                );
            }
            return self.fail(manager, is_pending_package_install, log_level);
        }

        // Nothing is installed ahead of the packages that are waiting for their files.
        let can_defer_link = self.has_deferred_links().then(|| {
            self.can_defer_link(
                manager,
                alias.slice(string_buf!()),
                pkg_name.slice(string_buf!()),
                package_id,
            )
        });
        if can_defer_link == Some(false) {
            let tree_id = self.node_modules.tree_id;
            self.defer_event(|| DeferredEvent::Install {
                tree_id,
                dependency_id,
                package_id,
                needs_verify,
            });
            return;
        }

        self.destination_dir_subpath.set(alias.slice(string_buf!()));
        let destination_dir_subpath: &ZStr = &self.destination_dir_subpath;

        let pkg_name_hash = manager.lockfile.packages.items_name_hash()[package_id];

        let mut resolution_buf = [0u8; 512];
        let mut resolution_spill = Vec::new();
        let package_version: &[u8] = if resolution.tag != resolution::Tag::Workspace {
            print_package_version(
                &mut resolution_buf,
                &mut resolution_spill,
                format_args!("{}", resolution.fmt(string_buf!(), PathSep::Posix)),
            )
        } else if let Some(version) = manager.lockfile.workspace_versions.get(&pkg_name_hash) {
            print_package_version(
                &mut resolution_buf,
                &mut resolution_spill,
                format_args!("{}", version.fmt(string_buf!())),
            )
        } else {
            b""
        };

        let (patch_hashes, remove_patch) = 'brk: {
            if manager.lockfile.patched_dependencies.count() == 0
                && manager.patched_dependencies_to_remove.count() == 0
            {
                break 'brk (None, false);
            }
            let name_and_version = format!(
                "{}@{}",
                bstr::BStr::new(pkg_name.slice(string_buf!())),
                bstr::BStr::new(package_version),
            )
            .into_bytes();

            let name_and_version_hash = bun_semver::string::Builder::string_hash(&name_and_version);

            let Some(patchdep) = manager
                .lockfile
                .patched_dependencies
                .get(&name_and_version_hash)
            else {
                let to_remove = &manager.patched_dependencies_to_remove;
                break 'brk (None, to_remove.contains(&name_and_version_hash));
            };
            let Some(patch_contents_hash) = patchdep.patchfile_hash() else {
                if log_level != Options::LogLevel::Silent {
                    bun_core::pretty_errorln!(
                        "<r><red>error<r>: failed to patch package <b>{}<r>: the hash of patch file {} was not calculated before install, this is a bug in Bun",
                        bun_core::fmt::for_terminal(bstr::BStr::new(&name_and_version)),
                        bun_core::fmt::quote(patchdep.path.slice(string_buf!())),
                    );
                }
                return self.fail(manager, is_pending_package_install, log_level);
            };
            (Some((patch_contents_hash, name_and_version_hash)), false)
        };
        let (patch_contents_hash, patch_name_and_version_hash) = patch_hashes.unzip();

        let cache_dir;
        let mut cache_dir_subpath = ZStr::EMPTY;
        let mut cache = None;
        bun_output::scoped_log!(
            PackageInstaller,
            "Installing {}@{}",
            bstr::BStr::new(pkg_name.slice(string_buf!())),
            resolution.fmt(string_buf!(), PathSep::Posix),
        );

        match resolution.kind() {
            resolution::Kind::Npm(_)
            | resolution::Kind::Git(_)
            | resolution::Kind::Github(_)
            | resolution::Kind::LocalTarball(_)
            | resolution::Kind::RemoteTarball(_) => {
                let buf = self.folder_path_buf.as_mut_slice();
                let len = match resolution.kind() {
                    resolution::Kind::Npm(npm) => package_manager::cached_npm_package_folder_name(
                        manager,
                        buf,
                        pkg_name.slice(string_buf!()),
                        npm.version,
                        patch_contents_hash,
                    ),
                    resolution::Kind::Git(git) => package_manager::cached_git_folder_name(
                        manager,
                        buf,
                        git,
                        patch_contents_hash,
                    ),
                    resolution::Kind::Github(github) => package_manager::cached_github_folder_name(
                        manager,
                        buf,
                        github,
                        patch_contents_hash,
                    ),
                    _ => package_manager::cached_tarball_folder_name(
                        manager,
                        buf,
                        &manager.lockfile.packages.items_meta()[package_id].integrity,
                        resolution,
                        patch_contents_hash,
                    ),
                }
                .len();
                if len > 0 {
                    cache_dir_subpath = ZStr::from_buf(&self.folder_path_buf, len);
                }
                cache_dir = cache.insert(manager.get_cache_directory()).handle.fd();
            }
            resolution::Kind::Folder(&folder_str) | resolution::Kind::Workspace(&folder_str) => {
                let is_workspace = resolution.tag == resolution::Tag::Workspace;
                let folder = folder_str.slice(string_buf!());

                // transitive folder dependencies are not hoisted
                let is_transitive = !is_workspace
                    && !manager
                        .lockfile
                        .is_workspace_tree_id(self.node_modules.tree_id);
                if folder.len() >= self.folder_path_buf.len() {
                    if log_level != Options::LogLevel::Silent {
                        Output::err(
                            "ENAMETOOLONG",
                            bun_core::pretty_str!(
                                stderr,
                                "folder path for package <b>{}<r> is too long"
                            ),
                            (bstr::BStr::new(pkg_name.slice(string_buf!())),),
                        );
                    }
                    return self.fail(manager, is_pending_package_install, log_level);
                }
                let is_inside_package =
                    is_transitive && !manager.lockfile.is_trusted_folder_dependency(dependency_id);
                if !is_workspace
                    && match is_inside_package {
                        true => bin::bin_target_escapes_package_dir(folder),
                        false => is_whole_file_system(folder),
                    }
                {
                    if log_level != Options::LogLevel::Silent {
                        bun_core::pretty_errorln!(
                            "<r><red>error<r>: refusing to install dependency <b>{}<r> with unsafe folder path \"{}\"",
                            bstr::BStr::new(pkg_name.slice(string_buf!())),
                            bun_core::fmt::escape_control_chars(folder),
                        );
                    }
                    return self.fail(manager, is_pending_package_install, log_level);
                }

                // Handle when a package depends on itself: "mineflayer": "file:."
                if !is_transitive && matches!(folder, b"" | b".") {
                    cache_dir_subpath = bun_core::zstr!(".");
                } else {
                    let len = package_manager::folder_in(&mut self.folder_path_buf, b"", folder)
                        .expect("the length is checked above")
                        .len();
                    cache_dir_subpath = ZStr::from_buf(&self.folder_path_buf, len);
                }
                // cache_dir might not be created yet (if it's in node_modules)
                cache_dir = Fd::cwd();
            }
            resolution::Kind::Root => {
                cache_dir_subpath = bun_core::zstr!(".");
                cache_dir = Fd::cwd();
            }
            resolution::Kind::Symlink(&folder_str) => {
                let folder = folder_str.slice(string_buf!());
                let is_path = crate::dependency::is_link_path(folder);

                // Rows loaded from bun.lock skip the resolver's check.
                if is_path && !manager.lockfile.is_trusted_folder_package(package_id) {
                    if log_level != Options::LogLevel::Silent {
                        bun_core::pretty_errorln!(
                            "<r><red>error<r>: refusing to link dependency <b>{}<r> to \"{}\": {}",
                            bstr::BStr::new(pkg_name.slice(string_buf!())),
                            bun_core::fmt::escape_control_chars(folder),
                            crate::dependency::LINK_PATH_RULE,
                        );
                    }
                    return self.fail(manager, is_pending_package_install, log_level);
                }

                if matches!(folder, b"" | b".") {
                    cache_dir_subpath = bun_core::zstr!(".");
                    cache_dir = Fd::cwd();
                } else {
                    // A path is relative to the project. A name is relative to the global link
                    // directory.
                    let (directory, global_link_dir): (Fd, &[u8]) = if is_path {
                        (Fd::cwd(), b"".as_slice())
                    } else {
                        (
                            package_manager::global_link_dir(manager),
                            package_manager::global_link_dir_path(manager),
                        )
                    };
                    let Ok(path) = package_manager::folder_in(
                        &mut self.folder_path_buf,
                        global_link_dir,
                        folder_str.slice(string_buf!()),
                    ) else {
                        if log_level != Options::LogLevel::Silent {
                            Output::err(
                                "ENAMETOOLONG",
                                bun_core::pretty_str!(
                                    stderr,
                                    "link path for package <b>{}<r> is too long"
                                ),
                                (bstr::BStr::new(pkg_name.slice(string_buf!())),),
                            );
                        }
                        return self.fail(manager, is_pending_package_install, log_level);
                    };
                    let len = path.len();
                    cache_dir_subpath = ZStr::from_buf(&self.folder_path_buf, len);
                    cache_dir = directory;
                }
            }
            _ => {
                if cfg!(debug_assertions) {
                    panic!("Internal assertion failure: unexpected resolution tag");
                }
                self.increment_tree_install_count(manager, is_pending_package_install, log_level);
                return;
            }
        }

        let resolution = &manager.lockfile.packages.items_resolution()[package_id];
        let mut installer = PackageInstall {
            cache_dir,
            cache_dir_path: cache.map_or_else(bun_core::top_level_dir, |cache| &cache.path),
            destination_dir_subpath,
            package_name: pkg_name,
            patch: patch_contents_hash
                .map(|contents_hash| package_install::Patch { contents_hash }),
            package_version,
            node_modules: &self.node_modules,
            lockfile: &manager.lockfile,
            cache_dir_subpath,
        };

        let tree = &self.trees[self.node_modules.tree_id];
        let (inside_replaced_folder, outlived_root) =
            (tree.inside_replaced_folder, tree.outlived_root);
        let verifying = needs_verify && matches!(self.root_contents, RootContents::Verify);
        let needs_install = !verifying
            || remove_patch
            || inside_replaced_folder
            || !installer.verify(
                resolution,
                &manager.lockfile.packages.items_meta()[package_id].integrity,
                manager.skips_verify(resolution.tag),
                &self.root_node_modules_folder,
                self.read_ahead.package_json(
                    manager,
                    &self.root_node_modules_folder,
                    self.node_modules.tree_id,
                    dependency_id,
                    |tree_id| {
                        Self::must_link_before(
                            self.deferred.as_ref(),
                            &self.completed_trees,
                            &manager.lockfile,
                            tree_id,
                        )
                    },
                ),
            );
        if needs_install {
            self.read_ahead.reset();
        } else {
            self.read_ahead.streak += 1;
        }
        self.summary.skipped += (!needs_install) as u32;
        if !needs_install && log_level.show_progress() {
            manager.progress.complete_one(NodeId::Install);
        }

        // `install_from_link` only re-points one symlink. Everything else replaces the folder.
        if verifying
            && needs_install
            && !inside_replaced_folder
            && !matches!(
                resolution.tag,
                resolution::Tag::Symlink | resolution::Tag::Workspace | resolution::Tag::Root
            )
        {
            self.trees[self.node_modules.tree_id]
                .replaced
                .push(dependency_id);
        }

        if needs_install {
            if resolution.tag.can_enqueue_install_task()
                && installer.package_missing_from_cache(
                    &mut manager.preinstall_state,
                    package_id,
                    resolution.tag,
                )
            {
                // Re-enqueueing would dedupe against the finished download and never call back.
                if !needs_verify {
                    if log_level != Options::LogLevel::Silent {
                        bun_core::pretty_errorln!(
                            "<r><red>error<r>: failed to install <b>{}<r>: the downloaded package was not found in the cache",
                            bstr::BStr::new(alias.slice(string_buf!())),
                        );
                    }
                    return self.fail(manager, is_pending_package_install, log_level);
                }

                let context =
                    TaskCallbackContext::DependencyInstallContext(DependencyInstallContext {
                        tree_id: self.node_modules.tree_id,
                        path: self.node_modules.path.clone(),
                        dependency_id,
                    });
                match package_manager::enqueue_install_task(
                    manager,
                    dependency_id,
                    package_id,
                    context,
                    patch_name_and_version_hash,
                ) {
                    Ok(()) => {}
                    Err(ForTarballError::OutOfMemory) => bun_core::out_of_memory(),
                    Err(ForTarballError::InvalidURL) => {
                        self.fail(manager, is_pending_package_install, log_level)
                    }
                    // Reported by whoever saw the download fail, or by `report_offline_misses`.
                    Err(ForTarballError::AlreadyFailed | ForTarballError::Offline) => {
                        if manager.options.offline
                            == crate::package_manager_real::options::OfflineMode::Offline
                        {
                            self.summary.offline_misses.push(package_id);
                        } else {
                            let required = manager.is_package_required(dependency_id, package_id);
                            self.summary.fail += required as u32;
                        }
                        self.increment_tree_install_count(
                            manager,
                            is_pending_package_install,
                            log_level,
                        );
                    }
                }

                return;
            }

            // above checks if unpatched package is in cache, if not null apply patch in temp directory, copy
            // into cache, then install into node_modules
            if let Some((patch_contents_hash, name_and_version_hash)) = patch_hashes {
                if installer
                    .patched_package_missing_from_cache(&mut manager.preinstall_state, package_id)
                {
                    let mut task = PatchTask::new_apply_patch_hash(
                        manager,
                        package_id,
                        patch_contents_hash,
                        name_and_version_hash,
                    );
                    if let patch_install::Callback::Apply(apply) = &mut task.callback {
                        apply.install_context = Some(patch_install::InstallContext {
                            dependency_id,
                            tree_id: self.node_modules.tree_id,
                            path: self.node_modules.path.clone(),
                        });
                    }
                    package_manager::enqueue_patch_task(manager, task);
                    return;
                }
            }

            if !is_pending_package_install
                && !Self::can_install_package_for_tree(
                    &self.completed_trees,
                    manager.lockfile.buffers.trees.as_slice(),
                    self.node_modules.tree_id,
                )
            {
                self.trees[self.node_modules.tree_id]
                    .pending_installs
                    .push((
                        DependencyInstallContext {
                            dependency_id,
                            tree_id: self.node_modules.tree_id,
                            path: self.node_modules.path.clone(),
                        },
                        package_id,
                    ));
                self.pending_install_count += 1;
                return;
            }

            // creating this directory now, right before installing package
            let destination_fd = match Self::open_tree_dir(
                &manager.lockfile,
                &mut self.deferred,
                &mut self.tree_dir,
                &self.node_modules,
                &self.root_node_modules_folder,
                alias.slice(string_buf!()),
            ) {
                Ok(fd) => fd,
                Err(err) => {
                    if log_level != Options::LogLevel::Silent {
                        Output::err(
                            err,
                            bun_core::pretty_str!(
                                stderr,
                                "Failed to open node_modules folder for <r><red>{}<r> in {}"
                            ),
                            (
                                bstr::BStr::new(pkg_name.slice(string_buf!())),
                                bun_core::fmt::fmt_path(
                                    self.node_modules.path.as_slice(),
                                    Default::default(),
                                ),
                            ),
                        );
                    }
                    return self.fail(manager, is_pending_package_install, log_level);
                }
            };
            let destination_dir = Dir::borrow(&destination_fd);
            let skip_delete =
                matches!(self.root_contents, RootContents::Empty { .. }) && !outlived_root;

            let install_result: package_install::InstallResult = match resolution.tag {
                resolution::Tag::Symlink | resolution::Tag::Workspace => {
                    installer.install_from_link(skip_delete, destination_dir, &manager.total_tasks)
                }
                _ => 'result: {
                    let staging = self
                        .staging_lock
                        .get_or_insert_with(package_install::StagingLock::acquire)
                        .mode();

                    if resolution.tag == resolution::Tag::Root
                        || (resolution.tag == resolution::Tag::Folder
                            && !manager
                                .lockfile
                                .is_workspace_tree_id(self.node_modules.tree_id))
                    {
                        // This is a transitive folder dependency. It is not hoisted.
                        //
                        // A transitive `Resolution::Folder` declared by a local `file:` package
                        // is relative to the top-level dir (`Package::parse` normalized it), so
                        // install it from `installer.cache_dir` (the cwd, set in the switch above).
                        // The same holds for a path from a root `overrides`/`resolutions` rule.
                        if resolution.tag == resolution::Tag::Folder
                            && (manager
                                .lockfile
                                .is_folder_tree_id(self.node_modules.tree_id)
                                || manager.lockfile.is_overridden_dependency(dependency_id))
                        {
                            break 'result installer.install(
                                staging,
                                skip_delete,
                                destination_dir,
                                installer.get_install_method(),
                                resolution.tag,
                                &manager.total_tasks,
                            );
                        }

                        // One declared by an npm manifest (`Package::from_npm`) is verbatim,
                        // i.e. relative to the declaring package, which installs at
                        // `dirname(node_modules.path)` because transitive folders never hoist.
                        let dir_name = bun_paths::dirname(&installer.node_modules.path)
                            .unwrap_or(&installer.node_modules.path);

                        let owned_cache_dir = match self.root_node_modules_folder.open_dir(
                            dir_name,
                            bun_sys::OpenDirOptions {
                                iterate: true,
                                ..Default::default()
                            },
                        ) {
                            Ok(d) => d,
                            Err(err) => {
                                break 'result package_install::InstallResult::fail(
                                    err.into(),
                                    package_install::Step::OpeningCacheDir,
                                );
                            }
                        };
                        installer.cache_dir = owned_cache_dir.fd();
                        installer.cache_dir_path = dir_name;

                        let result = if resolution.tag == resolution::Tag::Root {
                            installer.install_from_link(
                                skip_delete,
                                destination_dir,
                                &manager.total_tasks,
                            )
                        } else if installer.cache_dir_subpath.as_bytes() != b"." {
                            // A folder that a package ships inside itself is linked from where it
                            // is.
                            match Path::resolve(&[dir_name, installer.cache_dir_subpath])
                                .check_len()
                            {
                                Ok(shipped) => PackageInstall {
                                    cache_dir: Fd::cwd(),
                                    cache_dir_subpath: &shipped,
                                    ..installer
                                }
                                .install_from_link(
                                    false,
                                    destination_dir,
                                    &manager.total_tasks,
                                ),
                                Err(err) => package_install::InstallResult::fail(
                                    err.into(),
                                    package_install::Step::OpeningCacheDir,
                                ),
                            }
                        } else {
                            installer.install(
                                staging,
                                skip_delete,
                                destination_dir,
                                installer.get_install_method(),
                                resolution.tag,
                                &manager.total_tasks,
                            )
                        };

                        // npm packages can declare `file:` paths missing from the published
                        // tarball (e.g. excluded by `files`); nothing to link is not a failure.
                        if let package_install::InstallResult::Failure(f) = &result
                            && matches!(
                                f.err,
                                crate::Error::Sys(bun_errno::SystemErrno::ENOENT)
                                    | crate::Error::FileNotFound
                            )
                        {
                            break 'result package_install::InstallResult::Success;
                        }

                        break 'result result;
                    }

                    let copy = (self.copy_trees)
                        .is_set_allow_out_of_bound(self.node_modules.tree_id, false)
                        || (PackageInstall::supported_method() == package_install::Method::Symlink
                            && cache.is_some_and(|cache| {
                                !package_manager::node_can_import_from(&cache.path)
                            }));
                    if cache.is_some()
                        && can_defer_link.unwrap_or_else(|| {
                            self.can_defer_link(
                                manager,
                                alias.slice(string_buf!()),
                                pkg_name.slice(string_buf!()),
                                package_id,
                            )
                        })
                    {
                        return self.defer_link(package_install::LinkJob {
                            tree_id: self.node_modules.tree_id,
                            dependency_id,
                            package_id,
                            tree_dir: destination_fd,
                            #[cfg(windows)]
                            tree_path: self.node_modules.path.as_slice().into(),
                            cache_dir_subpath: installer.cache_dir_subpath.to_zbox(),
                            destination_dir_subpath: bun_core::ZBox::from_bytes(
                                alias.slice(string_buf!()),
                            ),
                            copy,
                            skip_delete,
                            random: bun_core::fast_random(),
                            resolution_tag: resolution.tag,
                            result: Default::default(),
                        });
                    }
                    let method = if copy {
                        package_install::Method::Copyfile
                    } else {
                        installer.get_install_method()
                    };
                    break 'result installer.install(
                        staging,
                        skip_delete,
                        destination_dir,
                        method,
                        resolution.tag,
                        &manager.total_tasks,
                    );
                }
            };

            // A folder that a published package ships inside itself is copied from that package's
            // directory, not from the cwd, so its symlinks are not recreated.
            if resolution.tag == resolution::Tag::Folder
                && matches!(install_result, package_install::InstallResult::Success)
                && installer.cache_dir == Fd::cwd()
                && manager.lockfile.is_trusted_folder_dependency(dependency_id)
                && let Ok(dest) = destination_dir.open_at(installer.destination_dir_subpath)
            {
                for text in package_install::lay_folder_links(installer.cache_dir_subpath, &dest) {
                    manager.log.add_warning_fmt(
                        None,
                        bun_ast::Loc::EMPTY,
                        format_args!("{}", bun_core::fmt::escape_control_chars(&text)),
                    );
                }
            }

            self.finish_install(
                manager,
                dependency_id,
                package_id,
                log_level,
                pkg_name,
                is_pending_package_install,
                destination_fd,
                install_result,
            );
        } else {
            if manager.options.offline == crate::package_manager_real::options::OfflineMode::Offline
            {
                self.summary.offline_misses.in_place.push(package_id);
            }

            self.queue_bins(&manager.lockfile, dependency_id, package_id);

            let dep = &manager.lockfile.buffers.dependencies.as_slice()[dependency_id];
            let (trusted_name, trusted_name_hash) = resolution.trusted_name(
                (alias, dep.name_hash as TruncatedPackageNameHash),
                (pkg_name, pkg_name_hash as TruncatedPackageNameHash),
            );
            let is_trusted_through_update_request =
                (self.trusted_dependencies_from_update_requests).contains(&package_id);
            let is_trusted = is_trusted_through_update_request
                || (manager.summary.added_trusted_dependencies)
                    .get(&trusted_name_hash)
                    .is_some_and(|added| {
                        **added == *trusted_name.slice(string_buf!())
                            && manager.lockfile.has_trusted_dependency(
                                &manager.options,
                                alias.slice(string_buf!()),
                                pkg_name.slice(string_buf!()),
                                resolution,
                            )
                    });

            if resolution.tag != resolution::Tag::Root && is_trusted {
                self.enqueue_lifecycle_scripts_for_trusted(
                    manager,
                    log_level,
                    dependency_id,
                    package_id,
                    pkg_name,
                    is_trusted_through_update_request,
                );
            }

            self.increment_tree_install_count(manager, is_pending_package_install, log_level);
        }
    }

    /// What follows the files of a package in the current tree.
    fn finish_install(
        &mut self,
        manager: &mut PackageManager,
        dependency_id: DependencyID,
        package_id: PackageID,
        log_level: Options::LogLevel,
        pkg_name: String,
        is_pending_package_install: bool,
        destination_fd: Fd,
        install_result: package_install::InstallResult,
    ) {
        let resolution = &manager.lockfile.packages.items_resolution()[package_id];
        macro_rules! string_buf {
            () => {
                manager.lockfile.buffers.string_bytes.as_slice()
            };
        }
        let alias = manager.lockfile.buffers.dependencies.as_slice()[dependency_id].name;
        #[cfg(windows)]
        let _ = destination_fd;

        match install_result {
            package_install::InstallResult::Success => {
                let is_duplicate = self.successfully_installed.is_set(package_id);
                self.summary.success += (!is_duplicate) as u32;
                self.successfully_installed.set(package_id);

                if log_level.show_progress() {
                    manager.progress.complete_one(NodeId::Install);
                }

                self.queue_bins(&manager.lockfile, dependency_id, package_id);

                let is_trusted_through_update_request =
                    (self.trusted_dependencies_from_update_requests).contains(&package_id);
                let is_trusted = is_trusted_through_update_request
                    || manager.lockfile.has_trusted_dependency(
                        &manager.options,
                        alias.slice(string_buf!()),
                        pkg_name.slice(string_buf!()),
                        resolution,
                    );

                if resolution.tag != resolution::Tag::Root
                    && (resolution.tag == resolution::Tag::Workspace || is_trusted)
                {
                    self.enqueue_lifecycle_scripts_for_trusted(
                        manager,
                        log_level,
                        dependency_id,
                        package_id,
                        pkg_name,
                        is_trusted_through_update_request,
                    );
                }

                let resolution = &manager.lockfile.packages.items_resolution()[package_id];
                // The root and workspaces are never blocked.
                if !is_trusted
                    && !matches!(
                        resolution.tag,
                        resolution::Tag::Root | resolution::Tag::Workspace
                    )
                    && manager.lockfile.packages.items_meta()[package_id].has_install_script()
                {
                    // `hasInstallScript` is a false positive when binding.gyp is not published.
                    let folder_path = self.package_path(alias.slice(string_buf!()));
                    let count = folder_path.map_or(0, |folder_path| {
                        Self::get_installed_package_scripts_count(
                            manager,
                            alias.slice(string_buf!()),
                            package_id,
                            resolution.tag,
                            &folder_path,
                            log_level,
                        )
                    });
                    if count > 0 {
                        if log_level.is_verbose() {
                            bun_core::pretty_error!(
                                "Blocked {} scripts for: {}@{}\n",
                                count,
                                bstr::BStr::new(alias.slice(string_buf!())),
                                bun_core::fmt::for_terminal(
                                    resolution.fmt(string_buf!(), PathSep::Posix)
                                ),
                            );
                        }
                        let dependencies = manager.lockfile.buffers.dependencies.as_slice();
                        let name_hash = dependencies[dependency_id].name_hash;
                        *(self.summary.packages_with_blocked_scripts)
                            .entry(name_hash as TruncatedPackageNameHash)
                            .or_default() += count;
                    }
                }

                self.increment_tree_install_count(manager, is_pending_package_install, log_level);
            }
            package_install::InstallResult::Failure(cause) => {
                debug_assert!(
                    !cause.is_package_missing_from_cache()
                        || (resolution.tag != resolution::Tag::Symlink
                            && resolution.tag != resolution::Tag::Workspace)
                );

                let name = manager.lockfile.packages.items_name()[package_id];
                let name = bstr::BStr::new(name.slice(string_buf!()));
                if cause.err == crate::Error::DanglingSymlink {
                    bun_core::pretty_errorln!(
                        "<r><red>error<r>: <b>{}<r> \"link:{}\" not found (try running 'bun link' in the intended package's folder)<r>",
                        cause.err.name(),
                        name,
                    );
                } else if let resolution::Kind::Folder(folder) = resolution.kind()
                    && cause.is_package_missing_from_cache()
                {
                    bun_core::pretty_errorln!(
                        "<r><red>error<r>: Could not find folder \"file:{}\" for dependency \"{}\"",
                        bun_core::fmt::escape_control_chars(folder.slice(string_buf!())),
                        bstr::BStr::new(alias.slice(string_buf!())),
                    );
                } else if matches!(
                    cause.err,
                    crate::Error::Sys(bun_errno::SystemErrno::EACCES) | crate::Error::AccessDenied
                ) {
                    // If `node_modules` itself isn't writable, every package fails, so exit early.
                    // This is only checked once.
                    static NODE_MODULES_IS_OK: core::sync::atomic::AtomicBool =
                        core::sync::atomic::AtomicBool::new(false);
                    if !NODE_MODULES_IS_OK.load(Ordering::Relaxed) {
                        #[cfg(not(windows))]
                        {
                            let stat = match bun_sys::fstat(destination_fd) {
                                Ok(s) => s,
                                Err(_) => {
                                    Output::err(
                                        "EACCES",
                                        bun_core::pretty_str!(
                                            stderr,
                                            "Permission denied while installing <b>{}<r>"
                                        ),
                                        (name,),
                                    );
                                    Global::exit(1);
                                }
                            };

                            // `st_mode` is u16 on FreeBSD, u32 elsewhere; widen.
                            let st_mode = stat.st_mode as u32;
                            let is_writable = if stat.st_uid == bun_sys::c::getuid() {
                                st_mode & bun_sys::S::IWUSR > 0
                            } else if stat.st_gid == bun_sys::c::getgid() {
                                st_mode & bun_sys::S::IWGRP > 0
                            } else {
                                st_mode & bun_sys::S::IWOTH > 0
                            };

                            if !is_writable {
                                Output::err_tag(
                                    "EACCES",
                                    format_args!(
                                        "Permission denied while writing packages into node_modules."
                                    ),
                                );
                                Global::exit(1);
                            }
                        }
                        NODE_MODULES_IS_OK.store(true, Ordering::Relaxed);
                    }

                    Output::err(
                        "EACCES",
                        bun_core::pretty_str!(
                            stderr,
                            "Permission denied while installing <b>{}<r>"
                        ),
                        (name,),
                    );
                } else {
                    Output::err(
                        cause.err,
                        bun_core::pretty_str!(stderr, "failed {} for package <b>{}<r>"),
                        (bstr::BStr::new(cause.step.name()), name),
                    );
                }

                // A failed package still counts toward its tree. This comes last, because the work
                // it unblocks closes `destination_fd`.
                self.fail(manager, is_pending_package_install, log_level);
            }
        }
    }

    /// `record_trust` means `--trust` named the package, so its name is added to package.json and
    /// the lockfile.
    fn enqueue_lifecycle_scripts_for_trusted(
        &mut self,
        manager: &mut PackageManager,
        log_level: Options::LogLevel,
        dependency_id: DependencyID,
        package_id: PackageID,
        pkg_name: String,
        record_trust: bool,
    ) {
        if manager.lockfile.is_folder_inside_declarer(dependency_id) {
            return;
        }

        let resolution = &manager.lockfile.packages.items_resolution()[package_id];
        let string_buf = manager.lockfile.buffers.string_bytes.as_slice();

        let dep = &manager.lockfile.buffers.dependencies.as_slice()[dependency_id];
        let (alias, alias_hash) = (dep.name, dep.name_hash);
        let pkg_name_hash = manager.lockfile.packages.items_name_hash()[package_id];

        let folder_path = match self.package_path(alias.slice(string_buf)) {
            Ok(folder_path) => folder_path,
            Err(err) => {
                let name = alias.slice(string_buf);
                return self.on_scripts_error(
                    manager,
                    log_level,
                    "enqueue lifecycle",
                    name,
                    err.into(),
                );
            }
        };

        if manager
            .postinstall_optimizer
            .should_ignore_lifecycle_scripts(
                &postinstall_optimizer::PkgInfo {
                    name_hash: pkg_name_hash,
                    version: match resolution.kind() {
                        resolution::Kind::Npm(npm) => Some(npm.version),
                        _ => None,
                    },
                    version_buf: string_buf,
                },
                manager.lockfile.packages.items_resolutions()[package_id]
                    .get(manager.lockfile.buffers.resolutions.as_slice()),
                manager.lockfile.packages.items_meta(),
                manager.options.cpu,
                manager.options.os,
                manager.options.libc,
            )
        {
            if PackageManager::verbose_install() {
                bun_core::pretty_errorln!(
                    "<d>[Lifecycle Scripts]<r> ignoring {} lifecycle scripts",
                    bstr::BStr::new(pkg_name.slice(string_buf)),
                );
            }
            return;
        }

        if self.enqueue_lifecycle_scripts(
            manager,
            alias,
            log_level,
            &folder_path,
            dependency_id,
            package_id,
        ) && record_trust
        {
            let lockfile = &mut *manager.lockfile;
            let resolution = &lockfile.packages.items_resolution()[package_id];
            let (trusted_name, trusted_name_hash) = resolution.trusted_name(
                (alias, alias_hash as TruncatedPackageNameHash),
                (pkg_name, pkg_name_hash as TruncatedPackageNameHash),
            );
            let trusted_name = trusted_name.slice(&lockfile.buffers.string_bytes);
            manager
                .trusted_deps_to_add_to_package_json
                .push(Box::<[u8]>::from(trusted_name));
            lockfile
                .trusted_dependencies
                .get_or_insert_with(Default::default)
                .put(trusted_name_hash, Box::<[u8]>::from(trusted_name));
        }
    }

    /// returns true if scripts are enqueued
    fn enqueue_lifecycle_scripts(
        &mut self,
        manager: &mut PackageManager,
        folder_name: String,
        log_level: Options::LogLevel,
        package_path: &[u8],
        dependency_id: DependencyID,
        package_id: PackageID,
    ) -> bool {
        let folder_name = manager.lockfile.str(&folder_name);
        let resolution = &manager.lockfile.packages.items_resolution()[package_id];
        let mut scripts: PackageScripts = manager.lockfile.packages.items_scripts()[package_id];
        // Only a workspace gets here without being trusted.
        let trusted = resolution.tag != resolution::Tag::Workspace
            || manager.lockfile.has_trusted_dependency(
                &manager.options,
                folder_name,
                folder_name,
                resolution,
            );
        let log = manager.log;
        let scripts_list =
            match scripts.get_list(log, package_path, folder_name, resolution, trusted) {
                Ok(Some(list)) => list,
                Ok(None) => return false,
                Err(err) => {
                    self.on_scripts_error(
                        manager,
                        log_level,
                        "enqueue lifecycle",
                        folder_name,
                        err,
                    );
                    return false;
                }
            };

        if !manager.options.do_.contains(Options::Do::RUN_SCRIPTS) {
            return false;
        }

        manager.total_scripts += scripts_list.total as usize;
        if let Some(scripts_node) = manager.scripts_node {
            manager.set_node_name(
                scripts_node,
                &scripts_list.package_name,
                ProgressStrings::SCRIPT_EMOJI.as_bytes(),
            );
            manager
                .progress
                .node(scripts_node)
                .estimated_total_items
                .update(|total| total + scripts_list.total as usize);
        }
        let optional = !manager.is_package_required(dependency_id, package_id);
        if manager.lockfile.packages.items_bin()[package_id].tag != bin::Tag::None {
            self.trees[self.node_modules.tree_id]
                .bins_after_scripts
                .push((dependency_id, package_id));
        }
        self.unfinished_scripts
            .borrow_mut()
            .push((self.node_modules.tree_id, scripts_list.package_name.clone()));
        self.pending_lifecycle_scripts.push(PendingLifecycleScript {
            list: scripts_list,
            dependency_id,
            tree_id: self.node_modules.tree_id,
            optional,
        });
        true
    }

    pub(crate) fn install_package(
        &mut self,
        manager: &mut PackageManager,
        dep_id: DependencyID,
        log_level: Options::LogLevel,
    ) {
        let needs_verify = true;
        let is_pending_package_install = false;

        let names = manager.lockfile.packages.items_name();
        let Some(package_id) = manager.lockfile.buffers.resolutions[dep_id].within(names) else {
            return self.increment_tree_install_count(
                manager,
                is_pending_package_install,
                log_level,
            );
        };
        let name = names[package_id];

        self.install_package_with_name(
            manager,
            dep_id,
            package_id,
            log_level,
            name,
            needs_verify,
            is_pending_package_install,
        );
    }
}
