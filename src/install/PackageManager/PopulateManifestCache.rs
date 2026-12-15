use crate::lockfile::package::PackageColumns as _;
use bun_collections::HashMap;
use bun_core::Output;
use bun_install_types::resolver_hooks::Requirement;

use crate::DependencyID;
use crate::NetworkTask;
use crate::PackageID;
use crate::invalid_package_id;
// Import the
// *module* under the `Task` name so `Task::Id` resolves as a path (matches
// `runTasks.rs` / `PackageManagerEnqueue.rs`).
use super::PackageManager;
use super::enqueue;
use super::run_tasks::{self, Caller};
use crate::package_manager_task as Task;
use crate::package_manifest_map::Freshness;
use crate::resolution::{Kind as ResolutionKind, Tag as ResolutionTag};

#[derive(thiserror::Error, strum::IntoStaticStr, Debug)]
pub(crate) enum StartManifestTaskError {
    #[error("OutOfMemory")]
    OutOfMemory,
    #[error("InvalidURL")]
    InvalidURL,
}
bun_core::oom_from_alloc!(StartManifestTaskError);
impl From<crate::network_task::ForManifestError> for StartManifestTaskError {
    fn from(e: crate::network_task::ForManifestError) -> Self {
        match e {
            crate::network_task::ForManifestError::OutOfMemory => Self::OutOfMemory,
            crate::network_task::ForManifestError::InvalidURL => Self::InvalidURL,
        }
    }
}
impl From<StartManifestTaskError> for crate::Error {
    fn from(e: StartManifestTaskError) -> Self {
        match e {
            StartManifestTaskError::OutOfMemory => crate::Error::Alloc(bun_alloc::AllocError),
            StartManifestTaskError::InvalidURL => crate::Error::InvalidURL,
        }
    }
}

fn start_manifest_task(
    manager: &mut PackageManager,
    pkg_name: bun_semver::String,
    requirement: Requirement,
    needs_extended_manifest: bool,
) -> Result<(), StartManifestTaskError> {
    // best-effort metadata backfill: nothing to do without the network
    if manager.options.offline == crate::package_manager_real::options::OfflineMode::Offline {
        return Ok(());
    }
    let name = manager.lockfile.str(&pkg_name);
    let task_id = Task::Id::for_manifest(name);
    if (manager.manifests).accept_offer(bun_semver::string::Builder::string_hash(name))
        || manager.has_created_network_task(task_id, requirement)
    {
        return Ok(());
    }
    if manager.options.log_level.show_progress() {
        manager.start_progress_bar_if_none();
    }

    let mut task = NetworkTask::create(manager, task_id);
    let pkg_name_slice = manager.lockfile.str(&pkg_name);
    task.for_manifest(
        manager,
        pkg_name_slice,
        manager.scope_for_package_name(pkg_name_slice),
        None,
        requirement,
        needs_extended_manifest,
    )?;

    enqueue::enqueue_network_task(manager, task);
    Ok(())
}

#[derive(Clone, Copy)]
pub enum Packages<'a> {
    /// Every npm package in the lockfile; best-effort (the post-migration backfill), so failures are warnings.
    All,
    /// The direct dependencies of these workspace packages; a required one failing is an error, see [`print_fetch_failures`].
    Ids(&'a [PackageID]),
    /// The manifests of these packages themselves (by name), not of their dependencies; best-effort, so failures are warnings.
    Exact(&'a [PackageID]),
}

/// Populate the manifest cache for packages included from `root_pkg_ids`. Only manifests of
/// direct dependencies of the `root_pkg_ids` are populated. If `root_pkg_ids` has length 0
/// all packages in the lockfile will have their manifests fetched if necessary.
/// A dependency that is queued before or during the call resolves inside it.
pub fn populate_manifest_cache(
    manager: &mut PackageManager,
    packages: Packages<'_>,
) -> crate::Result<()> {
    let log_level = manager.options.log_level;

    let needs_extended_manifest = manager.options.minimum_release_age_ms.is_some();
    let cache_ctx = manager.manifest_disk_cache_ctx();

    match packages {
        Packages::All => {
            let mut seen_pkg_ids: HashMap<PackageID, ()> = HashMap::new();

            for _dep_id in 0..manager.lockfile.buffers.dependencies.len() {
                let lockfile = &*manager.lockfile;
                let dep_id: DependencyID = DependencyID::try_from(_dep_id).expect("int cast");

                let pkg_id = lockfile.buffers.resolutions[dep_id as usize];
                if pkg_id == invalid_package_id {
                    continue;
                }

                if seen_pkg_ids.insert(pkg_id, ()).is_some() {
                    continue;
                }

                let resolution = &lockfile.packages.items_resolution()[pkg_id as usize];
                let ResolutionKind::Npm(npm) = resolution.kind() else {
                    continue;
                };

                let pkg_name = lockfile.packages.items_name()[pkg_id as usize];
                let pkg_name_slice = lockfile.str(&pkg_name);

                let cached = manager.manifests.by_name_allow_expired(
                    cache_ctx,
                    manager.options.scope_for_package_name(pkg_name_slice),
                    pkg_name_slice,
                    needs_extended_manifest,
                );
                // A published version's metadata never changes, so an expired manifest is still
                // good enough if it lists the resolved version.
                let has_version = cached.is_some_and(|(manifest, freshness)| {
                    freshness == Freshness::Fresh || manifest.find_by_version(npm.version).is_some()
                });
                if !has_version {
                    start_manifest_task(
                        manager,
                        pkg_name,
                        Requirement::Optional,
                        needs_extended_manifest,
                    )?;
                }

                run_tasks::flush_network_queue(manager);
                let _ = run_tasks::schedule_tasks(manager);
            }
        }
        Packages::Ids(ids) => {
            for &root_pkg_id in ids {
                let pkg_deps = manager.lockfile.packages.items_dependencies()[root_pkg_id as usize];
                for dep_id in pkg_deps.begin()..pkg_deps.end() {
                    let dep_id = dep_id as usize;
                    let lockfile = &*manager.lockfile;
                    let Some(dep) = lockfile.buffers.dependencies.get(dep_id) else {
                        continue;
                    };
                    let pkg_id = lockfile.buffers.resolutions[dep_id];
                    if pkg_id == invalid_package_id {
                        continue;
                    }

                    let resolution = &lockfile.packages.items_resolution()[pkg_id as usize];
                    if resolution.tag != ResolutionTag::Npm {
                        continue;
                    }

                    let pkg_name = lockfile.packages.items_name()[pkg_id as usize];
                    let pkg_name_slice = lockfile.str(&pkg_name);
                    let cached = manager.manifests.by_name(
                        cache_ctx,
                        manager.options.scope_for_package_name(pkg_name_slice),
                        pkg_name_slice,
                        needs_extended_manifest,
                    );
                    if cached.is_none() {
                        start_manifest_task(
                            manager,
                            pkg_name,
                            dep.behavior.requirement(),
                            needs_extended_manifest,
                        )?;

                        run_tasks::flush_network_queue(manager);
                        let _ = run_tasks::schedule_tasks(manager);
                    }
                }
            }
        }
        Packages::Exact(ids) => {
            for &pkg_id in ids {
                let lockfile = &*manager.lockfile;
                if lockfile.packages.items_resolution()[pkg_id as usize].tag != ResolutionTag::Npm {
                    continue;
                }
                let pkg_name = lockfile.packages.items_name()[pkg_id as usize];
                let pkg_name_slice = lockfile.str(&pkg_name);
                let cached = manager.manifests.by_name(
                    cache_ctx,
                    manager.options.scope_for_package_name(pkg_name_slice),
                    pkg_name_slice,
                    needs_extended_manifest,
                );
                if cached.is_none() {
                    start_manifest_task(
                        manager,
                        pkg_name,
                        Requirement::Optional,
                        needs_extended_manifest,
                    )?;
                    run_tasks::flush_network_queue(manager);
                    let _ = run_tasks::schedule_tasks(manager);
                }
            }
        }
    }

    run_tasks::flush_network_queue(manager);
    let _ = run_tasks::schedule_tasks(manager);

    if manager.pending_task_count() > 0 {
        // `run_tasks` names the bar when a manifest download completes, and `start_manifest_task` starts none when every name is cached or already requested by a queued row.
        if log_level.show_progress() {
            manager.start_progress_bar_if_none();
        }

        let mut result = Ok(());
        manager.sleep_until(|manager| {
            let log_level = manager.options.log_level;
            result = run_tasks::run_tasks(manager, Caller::ManifestCache, true, log_level);
            result.is_err() || manager.pending_task_count() == 0
        });

        if log_level.show_progress() {
            manager.end_progress_bar();
            Output::flush();
        }

        result?;
    }

    Ok(())
}

/// Prints the fetch failures a [`Packages::Ids`] pass logged; true when one of them is a required dependency's.
pub fn print_fetch_failures(manager: &PackageManager) -> crate::Result<bool> {
    let log = manager.log;
    let failed_required = log.has_errors();
    if !log.msgs.is_empty() {
        Output::flush();
        log.print(Output::error_writer())?;
        log.reset();
    }
    Ok(failed_required)
}
