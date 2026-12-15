use core::sync::atomic::{AtomicUsize, Ordering};

use bun_collections::{DynamicBitSet as Bitset, DynamicBitSetList, StringHashMap};
use bun_core::{Global, Output};
use bun_sys::{self as sys, Dir, Fd};

use crate::analytics;
use crate::bun_fs::FileSystem;
use crate::bun_progress::{NodeId, Progress};

use crate::PackageManager;
use crate::bin_real as bin;
use crate::lockfile::tree;
use crate::package_install;
use crate::package_installer::{
    DeferredLinks, NodeModulesFolder, PackageInstaller, RootContents, TreeContext,
    copy_folders_again,
};
use crate::package_manager::{self, WorkspaceFilter};
use crate::package_manager_real::run_tasks::{Caller, run_tasks};
use crate::prune::LinkedNodeModules;
use crate::{DependencyID, PackageID};

/// Restores the trees that `filter_lockfile` replaced for the install pass, and ends the progress
/// bar.
struct RestoreManager<'a> {
    manager: &'a mut PackageManager,
    trees: Vec<tree::Tree>,
    hoisted_dependencies: Vec<DependencyID>,
    log_level: package_manager::Options::LogLevel,
}

impl Drop for RestoreManager<'_> {
    fn drop(&mut self) {
        let this = &mut *self.manager;
        if self.log_level.show_progress() {
            this.progress.end();
            this.progress = Progress::default();
        }
        this.scripts_node = None;
        this.downloads_node = None;
        this.lockfile.buffers.trees = core::mem::take(&mut self.trees);
        this.lockfile.buffers.hoisted_dependencies =
            core::mem::take(&mut self.hoisted_dependencies);
    }
}

/// Runs tasks whenever the event loop wakes up, until `links` is 0 or (`None`) nothing is pending or links wait.
fn run_tasks_until_done(
    manager: &mut PackageManager,
    installer: &mut PackageInstaller<'_>,
    links: Option<&AtomicUsize>,
) -> crate::Result<()> {
    // Not `sleep()`, which would run no task until all current lifecycle scripts have finished.
    Output::flush();
    loop {
        let log_level = manager.options.log_level;
        run_tasks(manager, Caller::HoistedLinker(installer), true, log_level)?;

        // A script that has ended makes room for one that waits.
        installer.run_available_scripts(manager, log_level);
        manager.report_slow_lifecycle_scripts();

        let pending_task_count = manager.pending_task_count();
        if pending_task_count > 0
            && PackageManager::verbose_install()
            && manager.has_enough_time_passed_between_waiting_messages()
        {
            bun_core::pretty_errorln!(
                "<d>[PackageManager]<r> waiting for {} tasks\n",
                pending_task_count
            );
        }

        let is_done = match links {
            Some(links) => links.load(Ordering::Acquire) == 0,
            None => {
                installer.has_deferred_links()
                    || (manager.pending_task_count() == 0
                        && manager.has_no_more_pending_lifecycle_scripts())
            }
        };
        if is_done {
            return Ok(());
        }
        manager.tick();
    }
}

/// Has the thread pool link the waiting packages, including the ones that start waiting in the
/// meantime. Must not be called from inside `run_tasks`.
fn link_deferred(
    manager: &mut PackageManager,
    installer: &mut PackageInstaller<'_>,
    log_level: package_manager::Options::LogLevel,
) -> crate::Result<()> {
    while let Some((links, events)) = installer.take_deferred_links() {
        // Tasks that were already started keep running while the pool links.
        let mut ran_tasks = Ok(());
        links.run(&mut |until| {
            if ran_tasks.is_ok() {
                ran_tasks = run_tasks_until_done(manager, installer, Some(until));
            }
        });
        ran_tasks?;
        if !manager.options.do_.install_packages() {
            return Err(crate::Error::InstallFailed);
        }
        installer.finish_links(manager, links, events, log_level);
    }
    Ok(())
}

pub(crate) fn install_hoisted_packages(
    this: &mut PackageManager,
    workspace_filters: &[WorkspaceFilter],
    install_root_dependencies: bool,
    log_level: package_manager::Options::LogLevel,
    packages_to_install: Option<&[PackageID]>,
) -> crate::Result<package_install::Summary> {
    analytics::features::hoisted_bun_install.fetch_add(1, Ordering::Relaxed);

    // `filter_lockfile()` replaces the live ones.
    let original_trees = this.lockfile.buffers.trees.clone();
    let original_tree_dep_ids = this.lockfile.buffers.hoisted_dependencies.clone();

    let places = this
        .filter_lockfile(
            install_root_dependencies,
            workspace_filters,
            packages_to_install,
        )?
        .places;

    if log_level.show_progress() {
        let hoisted_len = this.lockfile.buffers.hoisted_dependencies.len();
        this.start_install_progress_bar(hoisted_len);
    }

    let restore_manager = RestoreManager {
        manager: this,
        trees: original_trees,
        hoisted_dependencies: original_tree_dep_ids,
        log_level,
    };
    let this = &mut *restore_manager.manager;

    // A partial install (for the security scanner) runs before the real one, so it leaves the
    // layout alone.
    let has_isolated_store = packages_to_install.is_none()
        && this.options.node_linker == bun_install_types::NodeLinker::NodeLinker::Hoisted
        && sys::directory_exists_at(Fd::cwd(), bun_paths::path_literal!("node_modules/.bun"))
            .unwrap_or(false);
    // If `node_modules` is a symlink, nothing behind it is cleared, so every install finds `.bun`
    // again. Warn instead of treating each install as a switch away from the isolated linker.
    let is_linked = has_isolated_store
        && LinkedNodeModules::is_at(bun_paths::path_literal!("node_modules")) == Some(true);
    let replacing_isolated_node_modules = has_isolated_store && !is_linked;
    let old_modules = if replacing_isolated_node_modules {
        crate::isolated_install::move_node_modules_aside(
            &this.lockfile,
            this.options.global,
            log_level,
        )
    } else {
        if is_linked {
            let folder = Box::<[u8]>::from(&b"node_modules"[..]);
            LinkedNodeModules::warn_not_cleared(log_level, &[folder]);
        }
        None
    };

    // If there was already a valid lockfile and so we did not resolve, i.e. there was zero network activity
    // the packages could still not be in the cache dir
    // this would be a common scenario in a CI environment
    // or if you just cloned a repo
    // we want to check lazily though
    // no need to download packages you've already installed!!
    let mut root_contents = RootContents::Verify;
    let cwd = Fd::cwd();
    let node_modules_folder: Dir = 'brk: {
        // Attempt to open the existing node_modules folder
        match sys::openat_os_path(
            cwd,
            bun_paths::os_path_literal!("node_modules"),
            sys::O::DIRECTORY | sys::O::RDONLY,
            0o755,
        ) {
            Ok(fd) => break 'brk Dir::from_fd(fd),
            Err(_) => {}
        }

        root_contents = RootContents::Empty {
            workspaces_seen: Vec::new(),
        };

        // Attempt to create a new node_modules folder
        if let Err(err) = sys::mkdir(bun_core::zstr!("node_modules"), 0o755) {
            if err.errno != sys::E::EEXIST as _ {
                Output::err(
                    err,
                    bun_core::pretty_str!(
                        stderr,
                        "could not create the <b>\"node_modules\"<r> directory"
                    ),
                    (),
                );
                Global::crash();
            }
        }
        match Dir::borrow(&cwd).open_at(b"node_modules") {
            Ok(dir) => break 'brk dir,
            Err(err) => {
                Output::err(
                    err,
                    bun_core::pretty_str!(
                        stderr,
                        "could not open the <b>\"node_modules\"<r> directory"
                    ),
                    (),
                );
                Global::crash();
            }
        }
    };

    // Whatever `move_node_modules_aside` could not move is still deleted before it is reinstalled.
    if this.options.enable.force_install() || replacing_isolated_node_modules {
        root_contents = RootContents::Replace;
    }

    let mut summary = package_install::Summary {
        old_modules,
        places,
        ..Default::default()
    };

    {
        let mut installer: PackageInstaller = 'brk: {
            let (completed_trees, tree_ids_to_trees_the_id_depends_on) = 'trees: {
                let trees = this.lockfile.buffers.trees.as_slice();
                let completed_trees = Bitset::init_empty(trees.len())?;
                let mut tree_ids_to_trees_the_id_depends_on = DynamicBitSetList::init_empty(
                    trees.len(),
                    u32::try_from(trees.len()).expect("int cast"),
                )?;

                {
                    // For each tree id, traverse through it's parents and mark all visited tree
                    // ids as dependents for the current tree parent
                    let mut deps = Bitset::init_empty(trees.len())?;
                    for _curr in trees {
                        let mut curr = *_curr;
                        tree_ids_to_trees_the_id_depends_on
                            .at_mut(curr.id)
                            .set(curr.id as usize);

                        while curr.parent != tree::Tree::INVALID_ID {
                            deps.set(curr.id as usize);
                            tree_ids_to_trees_the_id_depends_on
                                .at_mut(curr.parent)
                                .set_union(&deps);
                            curr = trees[curr.parent as usize];
                        }

                        deps.set_all(false);
                    }
                }

                break 'trees (completed_trees, tree_ids_to_trees_the_id_depends_on);
            };

            let pkg_len = this.lockfile.packages.len();
            let trees_count = this.lockfile.buffers.trees.len();
            let trusted_deps = this.find_trusted_dependencies_from_update_requests();

            break 'brk PackageInstaller {
                root_node_modules_folder: node_modules_folder,
                staging_lock: None,
                tree_dir: None,
                // Disabled on Windows, where the hardlink backend has its own queue. A batch keeps
                // up to 64 directories open.
                deferred: (cfg!(not(windows)) && !FileSystem::get().fs.need_to_close_files())
                    .then(|| DeferredLinks::init(&this.lockfile)),
                node_modules: NodeModulesFolder {
                    tree_id: tree::INVALID_ID,
                    path: Vec::new(),
                },
                root_contents,
                refreshes_copy: false,
                copied_from: None,
                summary: &mut summary,
                successfully_installed: Bitset::init_empty(pkg_len)?,
                tree_ids_to_trees_the_id_depends_on,
                completed_trees,
                pending_install_count: 0,
                trees: 'trees: {
                    let mut trees: Vec<TreeContext> = Vec::with_capacity(trees_count);
                    for _i in 0..trees_count {
                        trees.push(TreeContext {
                            binaries: bin::PriorityQueue::init(),
                            pending_installs: Vec::new(),
                            bins_after_scripts: Vec::new(),
                            install_count: 0,
                            replaced: Vec::new(),
                            inside_replaced_folder: false,
                            outlived_root: false,
                        });
                    }
                    break 'trees trees.into_boxed_slice();
                },
                trusted_dependencies_from_update_requests: trusted_deps,
                seen_bin_links: StringHashMap::<()>::default(),
                destination_dir_subpath: bun_paths::Path::new(),
                folder_path_buf: bun_paths::PathBuffer::ZEROED,
                pending_lifecycle_scripts: Vec::new(),
                unfinished_scripts: Default::default(),
                direct_packages: bin::LinkOrder::direct_packages(&this.lockfile)?,
                copy_trees: {
                    let self_contained = this.lockfile.self_contained_workspace_ids();
                    let mut set = Bitset::init_empty(trees_count)?;
                    if !self_contained.is_empty() {
                        for tid in 0..trees_count {
                            let owner = this.lockfile.owning_workspace_of_tree(tid as tree::Id);
                            if owner != 0 && self_contained.contains(&owner) {
                                set.set(tid);
                            }
                        }
                    }
                    set
                },
            };
        };

        let (mut path, mut depth_buf) = (bun_paths::Path::new(), tree::depth_buf_uninit());
        for tree_id in 0..installer.trees.len() as tree::Id {
            let buffers = &this.lockfile.buffers;
            let dependencies = buffers.trees[tree_id as usize].dependencies;
            if dependencies.len == 0 {
                installer.completed_trees.set(tree_id as usize);
                continue;
            }
            let mut remaining = dependencies.begin() as usize..dependencies.end() as usize;
            let (relative_path, _) =
                tree::relative_path_and_depth::<{ tree::IteratorPathStyle::NodeModules }>(
                    &buffers.trees,
                    &buffers.hoisted_dependencies,
                    &buffers.dependencies,
                    &buffers.string_bytes,
                    tree_id,
                    &mut path,
                    &mut depth_buf,
                );
            if installer.must_link_before(&this.lockfile, tree_id) {
                link_deferred(this, &mut installer, log_level)?;
            }

            installer.set_tree_path(&this.lockfile, tree_id, relative_path);
            installer.node_modules.tree_id = tree_id;
            installer.set_inside_replaced_folder(&this.lockfile, tree_id);
            installer.set_outlived_root(&this.lockfile, tree_id, relative_path);

            // cache line is 64 bytes on ARM64 and x64
            // PackageIDs are 4 bytes
            // Hence, we can fit up to 64 / 4 = 16 package IDs in a cache line
            const UNROLL_COUNT: usize = 64 / core::mem::size_of::<PackageID>();

            while remaining.len() > UNROLL_COUNT {
                for i in remaining.by_ref().take(UNROLL_COUNT) {
                    let dep_id = this.lockfile.buffers.hoisted_dependencies[i];
                    installer.install_package(this, dep_id, log_level);
                }

                // We want to minimize how often we call this function
                // That's part of why we unroll this loop
                if this.pending_task_count() > 0 {
                    run_tasks(this, Caller::HoistedLinker(&mut installer), true, log_level)?;
                    if !this.options.do_.install_packages() {
                        return Err(crate::Error::InstallFailed);
                    }
                }
                this.tick_lifecycle_scripts();
                this.report_slow_lifecycle_scripts();
            }

            for i in remaining {
                let dep_id = this.lockfile.buffers.hoisted_dependencies[i];
                installer.install_package(this, dep_id, log_level);
            }

            run_tasks(this, Caller::HoistedLinker(&mut installer), true, log_level)?;
            if !this.options.do_.install_packages() {
                return Err(crate::Error::InstallFailed);
            }

            this.tick_lifecycle_scripts();
            this.report_slow_lifecycle_scripts();
        }

        loop {
            link_deferred(this, &mut installer, log_level)?;
            if this.pending_task_count() == 0 || !this.options.do_.install_packages() {
                break;
            }
            run_tasks_until_done(this, &mut installer, None)?;
        }
        installer.deferred = None;
        this.tick_lifecycle_scripts();
        this.report_slow_lifecycle_scripts();

        // A tree never completes if one of its packages failed to download. Install everything
        // that was still waiting on it (force = true).
        installer.install_available_packages::<true>(this, log_level);
        // Every package is linked. The scripts that still have to run don't need the lock.
        installer.staging_lock = None;
        installer.tree_dir = None;

        // .monotonic is okay because this value is only accessed on this thread.
        this.finished_installing.store(true, Ordering::Relaxed);
        if log_level.show_progress() {
            this.progress.activate(NodeId::Scripts);
        }

        if !this.options.do_.install_packages() {
            return Err(crate::Error::InstallFailed);
        }

        // need to make sure bins are linked before completing any remaining scripts.
        // this can happen if a package fails to download
        installer.link_remaining_bins(this);
        installer.complete_copies_before_scripts(this, log_level);
        installer.complete_remaining_scripts(this, log_level);

        // .monotonic is okay because this value is only accessed on this thread.
        while this.pending_lifecycle_script_tasks.load(Ordering::Relaxed) > 0 {
            this.report_slow_lifecycle_scripts();

            this.sleep();
        }
        let failed = copy_folders_again(&installer.summary.copied_folders);
        installer.summary.fail += failed;
        installer.link_bins_after_scripts(this);
        // Bin linking reads `successfully_installed`, so move it into the summary only afterwards.
        installer.summary.successfully_installed =
            Some(core::mem::take(&mut installer.successfully_installed));

        if log_level.show_progress() {
            this.progress.end_child(NodeId::Scripts);
        }
    }

    if packages_to_install.is_none() && log_level.is_verbose() {
        warn_about_copied_links();
    }

    Ok(summary)
}

fn warn_about_copied_links() {
    let Some(file_system) = package_install::FILE_SYSTEM_WITHOUT_LINKS.get() else {
        return;
    };
    bun_core::warn!(
        "this file system ({}) supports neither symlinks nor junctions, so packages are copied instead of linked",
        bun_core::fmt::escape_control_chars(file_system.as_bytes()),
    );
    bun_core::note!("run \"bun install\" again after changing a workspace or \"link:\" dependency");
    Output::flush();
}
