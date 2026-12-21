use core::sync::atomic::Ordering;

use bun_ast::Source;
use bun_collections::{DynamicBitSet, IdSet, index_sort};
use bun_core::UnwrapOrOom as _;
use bun_core::time::nano_timestamp;
use bun_core::{Global, Output};

use bun_core::{ZStr, strings};
use bun_semver::String as SemverString;

use super::{Command, PackageJSONEditor, PackageUpdateInfo};
use crate::GetJsonResult as WorkspacePackageJsonCacheResult;
use crate::PackageManager;
use crate::Subcommand;
use crate::dependency::{DependencyExt as _, Tag as DependencyVersionTag};
use crate::hoisted_install::install_hoisted_packages;
use crate::isolated_install::install_isolated_packages;
use crate::lockfile::{self, Lockfile, reachable};
use crate::lockfile_real::package::PackageColumns as _;
use crate::lockfile_real::package::{Diff, PackageKind};
use crate::lockfile_real::{Printer, printer as LockfilePrinter};
use crate::package_install::Summary as PackageInstallSummary;
use crate::package_manager::Options::Enable;
use crate::package_manager::{Importer, Options, WorkspaceFilter};
use crate::resolution::{Kind as ResolutionKind, Tag as ResolutionTag};
use crate::resolvers::folder_resolver::FolderResolution;
use crate::update_transitive::{
    DirectDependencies, TransitiveUpdate, enqueue_peer_rows, moved_targets_after_clean,
    package_after_clean, plannable_peer_rows, print_kept_patched, redirect_moved_edges,
    register_moved, warn_unchecked_sources,
};
use crate::{
    Dependency, DependencyID, Features, OptionalDependencyID, OptionalPackageID, PackageID,
    PackageNameHash, PatchTask, Resolution, TaskCallbackContext,
};
use bun_install_types::NodeLinker::NodeLinker;

// Free-function "methods" on `PackageManager` hosted in sibling modules
// to avoid one giant `impl PackageManager` block.
use crate::package_manager_real::enqueue::{self, add_dependency_error};
use crate::package_manager_real::remove_stale_workspace_links::remove_stale_workspace_links;
use crate::package_manager_real::run_tasks::{Caller, run_tasks};
use crate::package_manager_real::{
    FrozenLockfile, UpdateRequest, enqueue_dependency_list, enqueue_dependency_with_main,
    enqueue_patch_task_pre, save_lockfile, setup_global_dir, update_lockfile_if_needed,
    write_yarn_lock,
};
use crate::package_manager_task as Task;

use super::security_scanner;

bun_core::declare_linked! {
    /// Starts a lookup of `hostname` that fills the process-wide DNS cache in `bun_runtime`.
    fn __bun_dns_prefetch(loop_: &bun_uws::Loop, hostname: &[u8], port: u16);
}

pub fn install_with_manager(
    manager: &mut PackageManager,
    ctx: Command::Context,
    root_package_json_path: &ZStr,
    original_cwd: &[u8],
) -> crate::Result<()> {
    let log_level = manager.options.log_level;

    // With `--no-verify`, the name of a tarball's cache entry depends on what's in the cache.
    if manager.skips_verify(ResolutionTag::RemoteTarball) {
        let _ = manager.get_cache_directory();
    }

    // Start resolving DNS for the default registry immediately.
    // Unless you're behind a proxy.
    if !manager.env().has_http_proxy()
        && manager.options.offline != crate::package_manager_real::options::OfflineMode::Offline
    {
        // And don't try to resolve DNS if it's an IP address.
        let scope_url = manager.options.scope.url.url();
        if !scope_url.hostname.is_empty() && !scope_url.is_ip_address() {
            __bun_dns_prefetch(
                manager.event_loop.loop_(),
                scope_url.hostname,
                scope_url.get_port_auto(),
            );
        }
    }

    // An error from the options or the environment is printed at every log level.
    if manager.log.has_errors() {
        manager.log.print(Output::error_writer())?;
        Global::crash();
    }

    let load_result = if manager.options.do_.load_lockfile() {
        manager.load_lockfile_from_cwd::<true>()
    } else {
        lockfile::LoadResult::NotFound
    };

    update_lockfile_if_needed(manager, &load_result);

    // Snapshot the loaded-from-lockfile package count so
    // `Lockfile::get_package_id` can tell loaded pins apart from packages
    // appended by manifest fetches in this resolve session.
    manager.lockfile.mark_loaded_packages()?;
    let loaded_rows = match &load_result {
        lockfile::LoadResult::Ok(_) => (
            manager.lockfile.packages.len(),
            manager.lockfile.buffers.dependencies.len(),
        ),
        _ => (0, 0),
    };
    manager.held_messages = Some(Vec::new());
    // The other commands compare the lockfile when they are done, because a version that they move
    // a dependency to can still be dropped.
    if manager.options.enable.frozen_lockfile()
        && matches!(load_result, lockfile::LoadResult::Ok { .. })
        && !matches!(
            manager.subcommand,
            Subcommand::Update | Subcommand::Dedupe | Subcommand::Audit
        )
    {
        manager.frozen_lockfile = Some(FrozenLockfile {
            name: loaded_lockfile_name(&load_result),
            dependencies_end: manager.lockfile.buffers.dependencies.next_id(),
        });
    }

    let (config_version, changed_config_version) =
        load_result.choose_config_version(&manager.lockfile);
    manager.options.config_version = Some(config_version);

    let mut root = lockfile::Package::default();
    let mut needs_new_lockfile = !matches!(load_result, lockfile::LoadResult::Ok { .. })
        || (manager.lockfile.buffers.dependencies.is_empty()
            && !manager.update_requests.is_empty());

    manager.options.enable.set(
        Enable::FORCE_SAVE_LOCKFILE,
        manager.options.enable.force_save_lockfile()
            || changed_config_version
            || matches!(
                &load_result,
                lockfile::LoadResult::Ok(ok)
                    // if migrated always save a new lockfile
                    if ok.migrated != lockfile::Migrated::None
                        // if loaded from binary and save-text-lockfile is passed
                        || (ok.format == lockfile::Format::Binary
                            && manager.options.save_text_lockfile.unwrap_or(false))
            ),
    );

    if manager.subcommand == Subcommand::Dedupe {
        crate::dedupe::dedupe_before_install(manager, &load_result)?;
    }

    let bare_update =
        manager.subcommand == Subcommand::Update && manager.update_requests.is_empty();
    let mut transitive = TransitiveUpdate::default();
    // Reachability must be walked before the differ invalidates the root rows it is about to re-enqueue.
    if manager.to_update
        && matches!(load_result, lockfile::LoadResult::Ok { .. })
        && !crate::update_scope::UpdateScope::of(&*manager).is_whole_workspace()
    {
        crate::update_scope::plan_named(manager);
    }

    // this defaults to false
    // but we force allowing updates to the lockfile when you do bun add
    let mut had_any_diffs = false;
    let mut direct_deps_before = DirectDependencies::default();
    manager.progress = Default::default();

    match &load_result {
        lockfile::LoadResult::Err(cause) => report_lockfile_load_error(manager, cause, log_level)?,
        lockfile::LoadResult::Ok(_) => {
            if manager.subcommand == Subcommand::Update {
                record_updating_package_versions(manager);
            }
            'differ: {
                root = match manager.lockfile.root_package() {
                    Some(r) => r,
                    None => {
                        needs_new_lockfile = true;
                        break 'differ;
                    }
                };

                if root.dependencies.len == 0 {
                    needs_new_lockfile = true;
                }

                if needs_new_lockfile {
                    break 'differ;
                }

                let mut lockfile = Lockfile::default();
                let mut maybe_root = lockfile::Package::default();

                let source_copy = root_package_json_source(manager, root_package_json_path, true)?;

                let mut resolver: () = ();
                let log = manager.log;
                let (root_ctx, ctx) = manager.root_parse_context();
                maybe_root.parse(
                    &mut lockfile,
                    ctx,
                    log,
                    &source_copy,
                    &mut resolver,
                    PackageKind::Main(root_ctx),
                    Features::main(),
                )?;
                if PackageJSONEditor::steers_catalogs_to_latest(manager) {
                    PackageJSONEditor::steer_used_catalogs_to_latest(manager, Some(&mut lockfile))?;
                }
                let mut mapping =
                    vec![OptionalDependencyID::NONE; maybe_root.dependencies.len as usize];

                manager.summary = Diff::generate(
                    manager,
                    log,
                    &mut lockfile,
                    &root,
                    &maybe_root,
                    manager.to_update,
                    Some(&mut mapping[..]),
                )?;

                // package.json has the `packageExtensions` themselves, and the lockfile has what
                // they added.
                manager.lockfile.package_extensions.rules =
                    core::mem::take(&mut lockfile.package_extensions.rules);
                let mut extension_rows: Vec<DependencyID> = Vec::new();
                if !manager.lockfile.package_extensions.is_empty() {
                    let log = manager.log;
                    if let Some((rows, removed)) =
                        manager.lockfile.reconcile_package_extensions(log)
                    {
                        manager.summary.package_extensions_changed = true;
                        manager.summary.removed_extension_rows = removed;
                        extension_rows = rows;
                    }
                }
                // A `catalog:` without an entry fails to resolve, and that error says what to change
                // in package.json.
                if manager.frozen_lockfile.is_some()
                    && let Some(section) = frozen_changed_section(manager, root_package_json_path)
                    && has_every_catalog_entry(&lockfile)
                {
                    exit_with_frozen_change(manager, Some(section));
                }

                // A lockfile from an older Bun has no entries for these workspaces. They are added the
                // next time the dependencies change. Until then that lockfile is valid as it is.
                let left_out = core::mem::take(&mut manager.summary.members_left_out);
                if manager.summary.changes_dependencies() {
                    manager.summary.add += left_out.len() as u32;
                    manager.summary.second_entries.clear();
                } else {
                    for &row in left_out.iter().rev() {
                        let _ = (lockfile.buffers.dependencies.as_mut_vec())
                            .remove((maybe_root.dependencies.off + row) as usize);
                        let _ = mapping.remove(row as usize);
                        maybe_root.dependencies.len -= 1;
                    }
                }

                had_any_diffs = manager.summary.has_diffs();
                // The lockfile does not store the set. Every install takes it from the manifests.
                manager
                    .lockfile
                    .self_contained_workspaces
                    .clear_retaining_capacity();
                for key in lockfile.self_contained_workspaces.keys() {
                    manager.lockfile.self_contained_workspaces.put(*key, ());
                }
                manager.lockfile.linked_members = core::mem::take(&mut lockfile.linked_members);
                // The lockfile's record of `trustedDependencies` doesn't decide either.
                manager.lockfile.trusted_dependencies = lockfile.trusted_dependencies.take();
                if manager.subcommand == Subcommand::Dedupe {
                    crate::dedupe::dedupe_after_differ(manager);
                }
                if manager.summary.changes_resolutions() {
                    direct_deps_before = DirectDependencies::snapshot(&manager.lockfile);
                }

                // Split-borrow `manager.lockfile` so the `StringBuilder`
                // (which owns `buffers.string_bytes` + `string_pool`) and the
                // remaining lockfile columns can coexist without raw-pointer
                // reborrows. `manager.{summary, known_npm_aliases,
                // patched_dependencies_to_remove}` are disjoint top-level
                // fields and can be accessed alongside `manager.lockfile`.
                let summary = &manager.summary;
                let known_npm_aliases = &mut manager.known_npm_aliases;
                let patched_dependencies_to_remove = &mut manager.patched_dependencies_to_remove;
                let (mut builder_, lf) = manager.lockfile.string_builder_split();
                let builder = &mut builder_;

                if !had_any_diffs {
                    // always grab latest scripts for root package
                    lf.packages.items_scripts_mut()[PackageID::ROOT] = maybe_root
                        .scripts
                        .clone_into(&lockfile.buffers.string_bytes, builder);
                    if bare_update {
                        transitive = TransitiveUpdate::plan(manager, &direct_deps_before)?;
                        transitive.enqueue(manager)?;
                    }
                } else {
                    // If you changed packages, we will copy over the new package from the new lockfile
                    let new_dependencies =
                        maybe_root.dependencies.get(&lockfile.buffers.dependencies);

                    let kept_pruned: Vec<(Dependency, OptionalPackageID)> = if summary
                        .pruned_workspaces
                        .is_empty()
                        && summary.second_entries.is_empty()
                    {
                        Vec::new()
                    } else {
                        root.dependencies
                            .get(lf.dependencies)
                            .iter()
                            .zip(root.resolutions.get(lf.resolutions))
                            .enumerate()
                            .filter(|(i, (dep, _))| {
                                summary.second_entries.contains(&(*i as u32))
                                    || (dep.behavior.is_workspace()
                                        && summary.pruned_workspaces.contains(&dep.name_hash))
                            })
                            .map(|(_, (dep, &res))| (dep.clone(), res))
                            .collect()
                    };

                    let off = lf.dependencies.len() as u32;
                    let len = (new_dependencies.len() + kept_pruned.len()) as u32;
                    let rows = lockfile::DependencySlice::new(off, len);
                    lf.packages.items_dependencies_mut()[PackageID::ROOT] = rows;
                    lf.packages.items_resolutions_mut()[PackageID::ROOT] =
                        lockfile::ResolutionSlice::new(off, len);

                    let all_name_hashes: Vec<PackageNameHash> = if !summary.overrides_changed {
                        Vec::new()
                    } else {
                        let mut v = Vec::new();
                        lf.overrides.append_overridden_name_hashes(&mut v);
                        lockfile.overrides.append_overridden_name_hashes(&mut v);
                        index_sort::sort_slice_unstable_by(&mut v, |a, b| a.cmp(b));
                        v.dedup();
                        v
                    };

                    *lf.overrides = lockfile.overrides.clone(
                        known_npm_aliases,
                        &lockfile.buffers.string_bytes,
                        builder,
                    )?;
                    *lf.catalogs = lockfile.catalogs.clone(
                        known_npm_aliases,
                        &lockfile.buffers.string_bytes,
                        builder,
                    )?;

                    lf.dependencies.reserve(len as usize);
                    lf.resolutions.reserve(len as usize);

                    // `extend_from_fn`
                    // writes into spare capacity then bumps `len`, so we
                    // never form `&mut [T]` over uninitialized storage and never drop garbage.
                    debug_assert_eq!(lf.dependencies.len(), off as usize);
                    debug_assert_eq!(lf.resolutions.len(), off as usize);
                    (lf.dependencies).extend_from_fn(len as usize, |_| Dependency::default());
                    (lf.resolutions).extend_from_fn(len as usize, |_| OptionalPackageID::NONE);
                    debug_assert_eq!(lf.dependencies.len(), (off + len) as usize);
                    debug_assert_eq!(lf.resolutions.len(), (off + len) as usize);

                    for (i, new_dep) in new_dependencies.iter().enumerate() {
                        let cloned = new_dep.clone_in(
                            known_npm_aliases,
                            &lockfile.buffers.string_bytes,
                            builder,
                        )?;
                        lf.dependencies[rows.at(i)] = cloned;
                        if let Some(old) = mapping[i].get() {
                            lf.resolutions[rows.at(i)] = lf.resolutions[old];
                        }
                    }
                    for (k, (dep, res)) in kept_pruned.into_iter().enumerate() {
                        let slot = rows.at(new_dependencies.len() + k);
                        lf.dependencies[slot] = dep;
                        lf.resolutions[slot] = res;
                    }

                    lf.packages.items_scripts_mut()[PackageID::ROOT] = maybe_root
                        .scripts
                        .clone_into(&lockfile.buffers.string_bytes, builder);

                    // Update workspace paths
                    {
                        lf.workspace_paths.reserve(lockfile.workspace_paths.len());
                        lf.workspace_paths.clear();
                        for (key, value) in lockfile.workspace_paths.iter() {
                            // The string offsets will be wrong so fix them
                            let path = value.slice(&lockfile.buffers.string_bytes);
                            let str = builder.append::<SemverString>(path);
                            lf.workspace_paths.insert(*key, str);
                        }
                    }

                    // Update workspace versions
                    {
                        lf.workspace_versions
                            .reserve(lockfile.workspace_versions.len());
                        lf.workspace_versions.clear();
                        for (key, value) in lockfile.workspace_versions.iter() {
                            // Copy version string offsets
                            let version = value.append(&lockfile.buffers.string_bytes, builder);
                            lf.workspace_versions.insert(*key, version);
                        }
                    }
                    // Update patched dependencies
                    {
                        for (key, value) in lockfile.patched_dependencies.iter() {
                            let pkg_name_and_version_hash = *key;
                            debug_assert!(value.patchfile_hash_is_null);
                            let gop = lf.patched_dependencies.entry(pkg_name_and_version_hash);
                            // ArrayHashMap getOrPut semantics → entry API approximation
                            match gop {
                                bun_collections::array_hash_map::MapEntry::Vacant(v) => {
                                    // `PatchedDep` has private padding/hash fields,
                                    // so the `..Default::default()` struct-update form is rejected
                                    // outside its module. Build via `default()` + field stores.
                                    let mut new = crate::lockfile_real::PatchedDep::default();
                                    new.path = builder.append::<SemverString>(
                                        value.path.slice(&lockfile.buffers.string_bytes),
                                    );
                                    new.set_patchfile_hash(None);
                                    v.insert(new);
                                    // gop.value_ptr.path = gop.value_ptr.path;
                                }
                                bun_collections::array_hash_map::MapEntry::Occupied(mut o) => {
                                    if !strings::eql(
                                        o.get().path.slice(builder.string_bytes.as_slice()),
                                        value.path.slice(&lockfile.buffers.string_bytes),
                                    ) {
                                        o.get_mut().path = builder.append::<SemverString>(
                                            value.path.slice(&lockfile.buffers.string_bytes),
                                        );
                                        o.get_mut().set_patchfile_hash(None);
                                    }
                                }
                            }
                        }

                        let to_remove: Vec<u64> = (lf.patched_dependencies.keys().iter().copied())
                            .filter(|key| !lockfile.patched_dependencies.contains_key(key))
                            .collect();
                        for hash in to_remove {
                            patched_dependencies_to_remove.insert(hash, ());
                            let _ = lf.patched_dependencies.ordered_remove(&hash);
                        }
                    }

                    manager
                        .summary
                        .overridden_names
                        .clone_from(&all_name_hashes);
                    Diff::keep_while_refreshing(manager, PackageID::ROOT, root.dependencies, rows);

                    let invalidates_rows = (manager.summary.overrides_changed
                        && !all_name_hashes.is_empty())
                        || manager.summary.catalogs_changed;
                    let mut pinned_rows = IdSet::default();
                    if bare_update {
                        transitive = TransitiveUpdate::plan(manager, &direct_deps_before)?;
                        pinned_rows = transitive.enqueue(manager)?;
                    }

                    // Split this into two passes because the below may allocate memory or invalidate pointers
                    let unmapped =
                        |manager: &PackageManager, workspaces: bool| -> Vec<DependencyID> {
                            (mapping.iter().enumerate())
                                .filter(|(_, mapped)| mapped.is_none())
                                .map(|(i, _)| rows.at(i))
                                .filter(|&row| {
                                    let row = &manager.lockfile.buffers.dependencies[row];
                                    row.behavior.is_workspace() == workspaces
                                })
                                .collect()
                        };
                    let has_new_rows = manager.summary.add > 0 || manager.summary.update > 0;
                    // Workspaces come first. A `catalog:` dependency that gets re-resolved below can
                    // only link to a workspace that the root's own dependency on it has resolved.
                    if has_new_rows {
                        let _ = manager.get_cache_directory();
                        let _ = manager.get_temporary_directory();
                        for row in unmapped(manager, true) {
                            enqueue_row(manager, row);
                        }
                    }

                    if invalidates_rows {
                        let catalogs_changed = manager.summary.catalogs_changed;
                        let mut catalog_overridden: Vec<PackageNameHash> = Vec::new();
                        if catalogs_changed {
                            manager
                                .lockfile
                                .overrides
                                .append_catalog_valued_name_hashes(&mut catalog_overridden);
                            index_sort::sort_slice_unstable_by(&mut catalog_overridden, |a, b| {
                                a.cmp(b)
                            });
                            catalog_overridden.dedup();
                        }
                        // `all_name_hashes` is empty unless the overrides changed.
                        reresolve_owned_rows(manager, &pinned_rows, |dependency| {
                            all_name_hashes.binary_search(&dependency.name_hash).is_ok()
                                || (catalogs_changed
                                    && dependency.version.tag() == DependencyVersionTag::Catalog)
                                || catalog_overridden
                                    .binary_search(&dependency.name_hash)
                                    .is_ok()
                        });
                    }

                    if has_new_rows {
                        for row in unmapped(manager, false) {
                            enqueue_row(manager, row);
                        }
                    }

                    for row in extension_rows {
                        manager.lockfile.buffers.resolutions[row] = OptionalPackageID::NONE;
                        enqueue_row(manager, row);
                    }

                    if manager.summary.update > 0 {
                        root.scripts = Default::default();
                    }
                }
            }
        }
        _ => {}
    }

    let named_update = manager.to_update && !manager.update_requests.is_empty();
    let mut named = NamedUpdates::default();
    if !needs_new_lockfile {
        if named_update {
            named = enqueue_named_updates(
                manager,
                &direct_deps_before,
                loaded_lockfile_name(&load_result),
            )?;
        }
        if !manager.audit_fix_pins.is_empty() {
            crate::audit_fix::enqueue_planned_fixes(manager)?;
        }
    }

    if needs_new_lockfile {
        if named_update {
            reject_unknown_update_requests(
                manager,
                loaded_lockfile_name(&load_result),
                |_, request| request.e_string.is_none(),
                |_| false,
            );
        }
        root = create_new_lockfile_and_enqueue(
            manager,
            &load_result,
            root_package_json_path,
            log_level,
        )?;
    } else {
        {
            let keys: Vec<u64> = manager.lockfile.patched_dependencies.keys().to_vec();
            for key in keys {
                let task = PatchTask::new_calc_patch_hash(manager, key, None);
                enqueue_patch_task_pre(manager, task);
            }
        }
        // Anything that needs to be downloaded from an update needs to be scheduled here
        manager.drain_dependency_list();
    }

    // When everything came from the cache, the peers usually do too. Resolving them here keeps
    // such an install from announcing a round of downloads that never happens.
    if manager.pending_task_count() == 0 {
        resolve_peers_without_waiting(manager)?;
    }

    // `TransitiveUpdate::plan` only saw the versions in bun.lock. A direct dependency that `--latest`
    // moves to a new major can have different dependencies and peer ranges.
    let moved_direct = (bare_update
        && manager.options.do_.update_to_latest()
        && !manager.options.do_.update_direct_only())
    .then_some(&direct_deps_before);
    if manager.pending_task_count() > 0
        || manager.peer_dependencies.readable_length() > 0
        || !named.latest_rows.is_empty()
        || moved_direct.is_some()
    {
        resolve_pending_tasks(manager, &root, log_level, &mut named, moved_direct)?;
    }

    if manager.summary.changes_resolutions()
        && !manager.options.enable.frozen_lockfile()
        && reresolve_links_to_dropped_workspaces(manager)
        && (manager.pending_task_count() > 0 || manager.peer_dependencies.readable_length() > 0)
    {
        resolve_pending_tasks(
            manager,
            &root,
            log_level,
            &mut NamedUpdates::default(),
            None,
        )?;
    }

    // What was loaded has been checked already.
    if (
        manager.lockfile.packages.len(),
        manager.lockfile.buffers.dependencies.len(),
    ) != loaded_rows
        && !manager.lockfile.has_distinct_name_hashes(manager.log)
    {
        manager.crash();
    }

    // With `--depth 0`, a transitive dependency that shared the old package with a moved dependency
    // stays where it is.
    let direct_only = manager.options.do_.update_direct_only();
    direct_deps_before.redirect_dependents(&mut manager.lockfile, direct_only);
    transitive.redirect_dependents(&mut manager.lockfile);
    redirect_moved_edges(&mut manager.lockfile, &named.moved, direct_only);
    // `bun audit fix` moved its rows to the fixed versions on purpose.
    if !matches!(manager.subcommand, Subcommand::Dedupe | Subcommand::Audit) {
        crate::dedupe::collapse_appended(manager);
    }
    manager.log_held();
    transitive.print_plan(manager, &direct_deps_before, &named.moved);
    print_kept_patched(manager);
    warn_unchecked_sources(manager);

    let had_errors_before_cleaning_lockfile = manager.log.has_errors();
    manager.log.print(Output::error_writer())?;
    manager.log.reset();
    super::add_catalog::refuse_declared_positionals(manager);
    super::package_json_write_back::fold_resolved_positionals(manager);

    let lockfile_before_clean = clean_lockfile(manager, log_level)?;
    if !manager.options.dry_run {
        Output::flush();
        crate::update_transitive::warn_orphaned_patches(manager);
    }
    let requests_removed_from_lockfile = if manager.subcommand == Subcommand::Remove {
        count_requests_removed_from_lockfile(manager, &lockfile_before_clean)
    } else {
        0
    };

    if manager.lockfile.packages.len() > 0 {
        root = *manager.lockfile.packages.get(0);

        // prevent redundant errors
        if manager.update_requests.iter().any(|request| request.failed) {
            return Err(crate::package_manager_real::run_tasks::failed_request_error());
        }

        manager.verify_resolutions(log_level);

        let mut moved_by_overrides: Vec<PackageID> = Vec::new();
        let synced = super::package_json_write_back::edit_after_resolve(manager)?;
        if synced.links {
            // Removes the registry packages that were resolved for rows that now link a workspace.
            manager.lockfile.mark_loaded_packages()?;
            clean_lockfile(manager, log_level)?;
            root = *manager.lockfile.packages.get(0);
        }
        // A frozen install takes the versions that the lockfile has.
        let is_frozen = manager.options.enable.frozen_lockfile()
            && !matches!(load_result, lockfile::LoadResult::NotFound);
        let has_loaded_rows = matches!(load_result, lockfile::LoadResult::Ok { .. });
        if (has_loaded_rows || !manager.lockfile.overrides.is_empty())
            && !manager.options.dry_run
            && !is_frozen
        {
            let outside = rows_outside_ranges(&manager.lockfile, has_loaded_rows);
            if !outside.is_empty() {
                moved_by_overrides = reresolve_rows_outside_ranges(
                    manager,
                    outside,
                    root_package_json_path,
                    &mut root,
                    &lockfile_before_clean,
                    loaded_lockfile_name(&load_result),
                )?;
                had_any_diffs |= !moved_by_overrides.is_empty();
            }
        }

        if manager.options.security_scanner.is_some() {
            // Another package manager's lockfile doesn't say what the scanner has already seen.
            let loaded_bun_lockfile = lockfile_before_clean.loaded_package_count.index() > 0
                && load_result.migrated_from().is_none();
            run_security_scanner(
                manager,
                original_cwd,
                &lockfile_before_clean,
                &named.moved,
                moved_by_overrides,
                loaded_bun_lockfile,
            );
        }
    }

    // append scripts to lockfile before generating new metahash
    manager.load_root_lifecycle_scripts(&root);
    let mut clear_root_lifecycle_scripts =
        scopeguard::guard(manager, |manager| manager.root_lifecycle_scripts = None);
    let manager = &mut **clear_root_lifecycle_scripts;

    if let Some(root_scripts) = &manager.root_lifecycle_scripts {
        root_scripts.append_to_lockfile(&mut manager.lockfile);
    }
    {
        // reshaped for borrowck — shared slices into the
        // resolution/meta/scripts columns are held while pushing into
        // `manager.lockfile.scripts`. Field-level split borrow keeps the two
        // disjoint columns alive simultaneously without raw-pointer routing.
        let lockfile = &mut *manager.lockfile;
        let packages = &lockfile.packages;
        let string_bytes = lockfile.buffers.string_bytes.as_slice();
        let lockfile_scripts = &mut lockfile.scripts;
        for pkg_i in packages.items_resolution().ids() {
            let resolution = packages.items_resolution()[pkg_i];
            if resolution.tag != ResolutionTag::Workspace {
                continue;
            }
            let meta = packages.items_meta()[pkg_i];
            if !meta.has_install_script() {
                continue;
            }
            let scripts = packages.items_scripts()[pkg_i];
            let add_node_gyp = !scripts.has_any();
            let (first_index, _, entries) =
                scripts.get_script_entries(string_bytes, ResolutionTag::Workspace, add_node_gyp);

            // None: its only scripts are preprepare or postprepare, which do not run for a workspace.
            if first_index.is_some() {
                for (maybe_entry, hook) in entries.into_iter().zip(lockfile_scripts.hooks_mut()) {
                    if let Some(entry) = maybe_entry {
                        hook.push(entry);
                    }
                }
            }
        }
    }

    if manager.options.global {
        setup_global_dir(manager, &ctx)?;
    }

    let packages_len_before_install = manager.lockfile.packages.len();

    if manager.options.enable.frozen_lockfile()
        && !matches!(load_result, lockfile::LoadResult::NotFound)
    {
        'frozen_lockfile: {
            let changed_section = frozen_changed_section(manager, root_package_json_path);
            if changed_section.is_none() {
                // Only an install stores a hash in bun.lockb. The hash covers lifecycle scripts
                // too.
                let same_packages = if load_result.loaded_from_text_lockfile()
                    || load_result.migrated_from().is_some()
                    || manager.lockfile.meta_hash == [0; 32]
                {
                    Lockfile::eql(
                        &manager.lockfile,
                        &lockfile_before_clean,
                        lockfile_before_clean.loaded_package_count.index(),
                    )
                } else {
                    !manager.lockfile.has_meta_hash_changed(
                        PackageManager::verbose_install()
                            || manager.options.do_.print_meta_hash_string(),
                        packages_len_before_install,
                    )
                };
                if same_packages {
                    check_frozen_ranges(
                        manager,
                        root_package_json_path,
                        loaded_lockfile_name(&load_result),
                    );
                    break 'frozen_lockfile;
                }
            }

            exit_with_frozen_error(manager, loaded_lockfile_name(&load_result), changed_section);
        }
    }

    if manager.options.enable.frozen_lockfile() && !manager.options.do_.save_lockfile() {
        if let Some(source) = load_result.migrated_from() {
            note_migrated_lockfile_not_saved(manager, source);
        }
    }

    // Every check that can stop the install has passed, so the patch file can be written. An
    // install that logged errors stops here instead and writes nothing.
    if had_errors_before_cleaning_lockfile
        && matches!(
            manager.options.patch_features,
            Options::PatchFeatures::Commit { .. }
        )
    {
        Global::crash();
    }
    super::patch_package::write_pending_patch(manager)?;

    let save_format = load_result.save_format(&manager.options);

    if manager.options.lockfile_only {
        if log_level != Options::LogLevel::Silent {
            manager.log.print(Output::error_writer())?;
        }
        if had_errors_before_cleaning_lockfile || manager.log.has_errors() {
            Global::crash();
        }
        // save the lockfile and exit. make sure metahash is generated for binary lockfile
        save_lockfile_only(
            manager,
            ctx,
            &load_result,
            save_format,
            had_any_diffs,
            packages_len_before_install,
            log_level,
        );
        return Ok(());
    }

    let (workspace_filters, install_root_dependencies) =
        get_workspace_filters(manager, original_cwd);
    // `workspace_filters` drops at end of scope

    let isolated = NodeLinker::Isolated
        == crate::lockfile_real::resolve_node_linker(
            manager.options.node_linker,
            config_version,
            !load_result.migrated_from_npm() && manager.lockfile.workspace_paths.len() > 0,
        );
    let mut removes_collapsed_copies = false;
    let mut install_summary: PackageInstallSummary = 'install_summary: {
        if !manager.options.do_.install_packages() {
            break 'install_summary PackageInstallSummary::default();
        }

        super::patch_package::remove_stale_folder(manager);
        crate::package_manager_real::run_tasks::begin_linking_for_bunx(
            root_package_json_path,
            had_errors_before_cleaning_lockfile,
        );

        // Every workspace is a root dependency, so without a diff the workspace set is unchanged.
        if had_any_diffs {
            remove_stale_workspace_links(&lockfile_before_clean, &manager.lockfile);
        }

        let warn_incorrect_peers = log_level.is_verbose()
            && manager.options.local_package_features.peer_dependencies
            && (had_any_diffs
                || manager.to_update
                || !manager.update_requests.is_empty()
                || !matches!(load_result, lockfile::LoadResult::Ok { .. }));

        let mut summary = if isolated {
            install_isolated_packages(
                manager,
                install_root_dependencies,
                &workspace_filters,
                None,
                warn_incorrect_peers,
            )?
        } else {
            install_hoisted_packages(
                manager,
                &workspace_filters,
                install_root_dependencies,
                log_level,
                None,
            )?
        };
        summary.fail +=
            manager.report_offline_misses(&summary.offline_misses, &[PackageID::ROOT], isolated)?;
        if !isolated && warn_incorrect_peers {
            let served = lockfile::tree::served_peers(&manager.lockfile);
            manager.warn_incorrect_peers(&served);
        }
        // `bun install --filter` must not touch the folders of the workspaces that it leaves out.
        removes_collapsed_copies = summary.fail == 0
            && (workspace_filters.is_empty() || manager.filtered_link_targets.is_some())
            && (had_any_diffs
                || matches!(
                    manager.subcommand,
                    Subcommand::Dedupe | Subcommand::Audit | Subcommand::Update
                ));
        summary
    };

    if manager.options.do_.install_packages()
        && (install_summary.success > 0
            || had_any_diffs
            || !manager.update_requests.is_empty()
            || !matches!(load_result, lockfile::LoadResult::Ok { .. }))
    {
        warn_unsupported_platform(manager, &workspace_filters, install_root_dependencies);
    }
    if log_level != Options::LogLevel::Silent {
        manager.log.print(Output::error_writer())?;
    }
    if had_errors_before_cleaning_lockfile || manager.log.has_errors() {
        Global::crash();
    }

    // Deleted in the background while the rest of this function runs. The end of the function waits
    // for the deletion.
    let _old_modules_removal = (install_summary.old_modules.as_ref())
        .filter(|_| install_summary.fail == 0)
        .map(crate::prune::OldModules::remove);

    let did_meta_hash_change =
        // If the lockfile was frozen, we already checked it
        !manager.options.enable.frozen_lockfile()
            // pnpm-lock.yaml counts as text and can be saved as bun.lockb, which stores the hash.
            && if load_result.loaded_from_text_lockfile() && save_format == lockfile::Format::Text {
                !manager.lockfile.eql(
                    &lockfile_before_clean,
                    lockfile_before_clean.loaded_package_count.index(),
                )
            } else {
                manager.lockfile.has_meta_hash_changed(
                    PackageManager::verbose_install() || manager.options.do_.print_meta_hash_string(),
                    packages_len_before_install.min(manager.lockfile.packages.len()),
                )
            };

    // It's unnecessary work to re-save the lockfile if there are no changes.
    // A loaded text lockfile is never re-saved just to bump its version: an
    // existing `bun.lock` keeps the version it was written with.
    let should_save_lockfile = (!manager.options.dry_run
        && converts_binary_lockfile_to_text(&load_result, save_format))
        // check `save_lockfile` after checking if loaded from binary and save format is text
        // because `save_lockfile` is set to false for `--frozen-lockfile`
        || (manager.options.do_.save_lockfile()
            && (did_meta_hash_change
                || had_any_diffs
                || !manager.update_requests.is_empty()
                || matches!(
                    &load_result,
                    lockfile::LoadResult::Ok(ok)
                        if ok.serializer_result.packages_need_update
                            || ok.serializer_result.migrated_from_lockb_v2
                )
                || manager.lockfile.is_empty()
                || manager.options.enable.force_save_lockfile()));

    if should_save_lockfile {
        super::package_json_write_back::write_migrated(manager);
        save_lockfile(
            manager,
            &load_result,
            save_format,
            had_any_diffs,
            packages_len_before_install,
            log_level,
        );
    }

    // Before root lifecycle scripts, which exit the process on failure.
    super::package_json_write_back::flush(manager);

    // These folders are removed only after the save. If the save fails, bun exits above, and
    // bun.lock and package.json still refer to them.
    if removes_collapsed_copies && isolated {
        crate::prune::unlink_dropped_dependencies(manager, &lockfile_before_clean);
    } else if removes_collapsed_copies {
        crate::prune::remove_collapsed_copies(manager, &lockfile_before_clean);
    }
    let runs_root_scripts =
        manager.options.do_.run_scripts() && install_root_dependencies && !manager.options.global;
    // `skipped > 0` means part of an earlier install is still on disk.
    if !install_summary.places.is_empty()
        && install_summary.success > 0
        && install_summary.skipped > 0
        && install_summary.fail == 0
    {
        crate::prune::remove_copies_of_the_older_layout(
            manager,
            install_root_dependencies,
            &workspace_filters,
            core::mem::take(&mut install_summary.places),
        );
    }
    if manager.options.global && manager.options.do_.install_packages() {
        crate::bin_real::link_free_global_bins(&manager.lockfile, manager.options.bin_path);
    }

    if needs_new_lockfile {
        manager.summary.add = manager.lockfile.packages.len() as u32;
    }

    if manager.options.do_.save_yarn_lock() {
        write_yarn_lock_with_progress(manager, log_level)?;
    }

    if runs_root_scripts {
        run_root_lifecycle_scripts(manager, log_level)?;
    }

    if log_level != Options::LogLevel::Silent {
        print_install_summary(
            manager,
            ctx,
            &install_summary,
            did_meta_hash_change,
            requests_removed_from_lockfile,
            log_level,
        )?;
    }

    if install_summary.fail > 0 {
        manager.any_failed_to_install = true;
    }

    Output::flush();
    Ok(())
}

// ─── runAndWaitFn closure family ──────────────────────────────────────────
// A const-generic struct + three thin wrapper fns.

struct RunAndWaitClosure<const CHECK_PEERS: bool, const ONLY_PRE_PATCH: bool> {
    err: Option<crate::Error>,
    /// The wait also ends once only the deferred peers are left to resolve. The tarballs that are
    /// still being downloaded then do not hold up the requests that the peers need.
    stops_for_peers: bool,
}

impl<const CHECK_PEERS: bool, const ONLY_PRE_PATCH: bool>
    RunAndWaitClosure<CHECK_PEERS, ONLY_PRE_PATCH>
{
    fn is_done(closure: &mut Self, this: &mut PackageManager) -> bool {
        loop {
            if CHECK_PEERS {
                if let Err(err) = this.process_peer_dependency_list() {
                    closure.err = Some(err);
                    return true;
                }
            }

            this.drain_dependency_list();

            let log_level = this.options.log_level;
            if let Err(err) = run_tasks(this, Caller::Resolver, CHECK_PEERS, log_level) {
                closure.err = Some(err);
                return true;
            }

            // `run_tasks` can resolve a package whose deferred peers create no
            // new async task (e.g. its tarball is already extracted). With zero
            // pending tasks nothing wakes this loop again, so drain the peer
            // queue now instead of sleeping on a wakeup that never comes.
            if CHECK_PEERS && this.has_peers_to_process() {
                continue;
            }
            break;
        }

        if ONLY_PRE_PATCH {
            let pending_patch = this.pending_pre_calc_hashes.load(Ordering::Relaxed);
            return pending_patch == 0;
        }

        let pending_tasks = this.pending_task_count();

        if PackageManager::verbose_install() && pending_tasks > 0 {
            if this.has_enough_time_passed_between_waiting_messages() {
                bun_core::pretty_errorln!(
                    "<d>[PackageManager]<r> waiting for {} tasks\n",
                    pending_tasks,
                );
            }
        }

        pending_tasks == 0 || (closure.stops_for_peers && this.is_ready_for_peers())
    }

    fn run_and_wait(this: &mut PackageManager, stops_for_peers: bool) -> crate::Result<()> {
        let mut closure = RunAndWaitClosure::<CHECK_PEERS, ONLY_PRE_PATCH> {
            err: None,
            stops_for_peers,
        };

        this.sleep_until(|this| Self::is_done(&mut closure, this));

        if let Some(err) = closure.err {
            return Err(err);
        }
        Ok(())
    }
}

fn wait_for_calcing_patch_hashes(this: &mut PackageManager) -> crate::Result<()> {
    RunAndWaitClosure::<false, true>::run_and_wait(this, false)
}
pub(crate) fn wait_for_everything_except_peers(this: &mut PackageManager) -> crate::Result<()> {
    RunAndWaitClosure::<false, false>::run_and_wait(this, false)
}
fn wait_until_ready_for_peers(this: &mut PackageManager) -> crate::Result<()> {
    RunAndWaitClosure::<false, false>::run_and_wait(this, true)
}
fn wait_for_peers(this: &mut PackageManager) -> crate::Result<()> {
    RunAndWaitClosure::<true, false>::run_and_wait(this, false)
}

// Outlined cold so the install fast path (`install_with_manager` tail) does not
// pull `bun_core::output`'s panic/format machinery into its own body. The
// function is additionally split so that the no-op path — a repeat
// `bun install` with nothing to do, which prints only the single
// "Checked N installs" line — touches ~2 i-cache pages instead of the ~5 the
// monolithic body required: every other output section (tree, added, removed,
// failures, fallback timestamp, blocked-scripts) lives in its own
// `#[cold] #[inline(never)]` helper that LLVM places in `.text.unlikely`.
#[cold]
#[inline(never)]
fn print_install_summary(
    this: &mut PackageManager,
    ctx: Command::Context,
    install_summary: &PackageInstallSummary,
    did_meta_hash_change: bool,
    requests_removed_from_lockfile: u32,
    log_level: Options::LogLevel,
) -> crate::Result<()> {
    let _flush_guard = Output::flush_guard();

    let mut printed_timestamp = false;
    if this.options.do_.summary() {
        if this.subcommand == Subcommand::Dedupe {
            crate::dedupe::print_dedupe_summary(this, install_summary.success, ctx.start_time);
            if install_summary.fail > 0 {
                print_summary_failed(install_summary);
            }
            return Ok(());
        }
        if this.subcommand == Subcommand::Update && this.options.dry_run {
            return Ok(());
        }
        print_summary_tree(this, install_summary, log_level)?;

        let print_removed = this.subcommand == Subcommand::Remove
            && this.summary.remove > 0
            && install_summary.success == 0;
        if this.subcommand == Subcommand::Remove {
            this.summary.remove = requests_removed_from_lockfile;
        }

        if !did_meta_hash_change {
            this.summary.remove = 0;
            this.summary.add = 0;
            this.summary.update = 0;
        }

        if print_removed {
            print_removed_rows(this);
        }

        if install_summary.success > 0 {
            print_summary_installed(this, ctx.start_time, install_summary);
            printed_timestamp = true;
        } else if this.summary.remove > 0 {
            print_summary_removed(this, ctx.start_time, install_summary);
            printed_timestamp = true;
        } else if (install_summary.skipped > 0 || !this.options.filter_patterns.is_empty())
            && install_summary.fail == 0
            && (this.update_requests.is_empty() || this.subcommand == Subcommand::Update)
        {
            // Hot no-op path (install/fastify bench): kept inline.
            let count = this.lockfile.packages.len() as u32;
            let note = if this.subcommand == Subcommand::Update && this.wrote_package_json {
                "up to date, package.json synced"
            } else {
                "no changes"
            };
            if count != install_summary.skipped {
                bun_core::pretty!(
                    "Checked <green>{} install{}<r> across {} package{} <d>({})<r> ",
                    install_summary.skipped,
                    if install_summary.skipped == 1 {
                        ""
                    } else {
                        "s"
                    },
                    count,
                    if count == 1 { "" } else { "s" },
                    note,
                );
            } else {
                bun_core::pretty!(
                    "<r><green>Done<r>! Checked {} package{}<r> <d>({})<r> ",
                    install_summary.skipped,
                    if install_summary.skipped == 1 {
                        ""
                    } else {
                        "s"
                    },
                    note,
                );
            }
            Output::print_start_end_stdout(ctx.start_time, nano_timestamp());
            printed_timestamp = true;
            print_blocked_packages_info(install_summary, this.options.global);
        }

        if install_summary.fail > 0 {
            print_summary_failed(install_summary);
        }
    }

    if this.options.do_.summary() && !printed_timestamp {
        print_summary_timing_fallback(ctx.start_time);
    }

    Ok(())
}

#[cold]
#[inline(never)]
fn print_summary_tree(
    this: &mut PackageManager,
    install_summary: &PackageInstallSummary,
    log_level: Options::LogLevel,
) -> crate::Result<()> {
    let mut track_installed_bin = core::mem::take(&mut this.track_installed_bin);
    let printer = Printer {
        lockfile: &this.lockfile,
        options: &this.options,
        updates: &this.update_requests,
        successfully_installed: install_summary.successfully_installed.as_ref(),
    };

    Output::flush();
    // Ensure at this point buffering is enabled.
    // We deliberately do not disable it after this.
    Output::enable_buffering();
    let writer = &mut Output::writer_buffered();
    let print_result = LockfilePrinter::Tree::print(
        &printer,
        this,
        &mut track_installed_bin,
        writer,
        log_level,
        Output::enable_ansi_colors_stdout(),
    );
    this.track_installed_bin = track_installed_bin;
    print_result
}

#[cold]
#[inline(never)]
fn print_summary_installed(
    this: &PackageManager,
    start_time: i128,
    install_summary: &PackageInstallSummary,
) {
    // bun add: it's confusing when it shows 3 packages and says it installed 1
    let pkgs_installed = if this.subcommand == Subcommand::Add {
        install_summary
            .success
            .max(this.update_requests.len() as u32)
    } else {
        install_summary.success
    };
    bun_core::pretty!(
        "<green>{}<r> package{}<r> installed ",
        pkgs_installed,
        if pkgs_installed == 1 { "" } else { "s" },
    );
    Output::print_start_end_stdout(start_time, nano_timestamp());
    print_blocked_packages_info(install_summary, this.options.global);

    if this.summary.remove > 0 {
        bun_core::pretty!("Removed: <cyan>{}<r>\n", this.summary.remove);
    }
}

#[cold]
#[inline(never)]
fn print_removed_rows(this: &PackageManager) {
    for request in &this.update_requests {
        bun_core::prettyln!("<r><red>-<r> {}", bstr::BStr::new(request.name));
    }
}

/// The differ's `summary.remove` counts names removed from a package.json; the removed count line only counts the requests that left bun.lock.
#[cold]
#[inline(never)]
fn count_requests_removed_from_lockfile(manager: &PackageManager, before_clean: &Lockfile) -> u32 {
    let before = before_clean.packages.items_name_hash();
    let after = manager.lockfile.packages.items_name_hash();
    manager
        .update_requests
        .iter()
        .filter(|request| {
            before.contains(&request.name_hash) && !after.contains(&request.name_hash)
        })
        .count() as u32
}

#[cold]
#[inline(never)]
fn print_summary_removed(
    this: &PackageManager,
    start_time: i128,
    install_summary: &PackageInstallSummary,
) {
    bun_core::pretty!(
        "<r><b>{}<r> package{} removed ",
        this.summary.remove,
        if this.summary.remove == 1 { "" } else { "s" },
    );
    Output::print_start_end_stdout(start_time, nano_timestamp());
    print_blocked_packages_info(install_summary, this.options.global);
}

#[cold]
#[inline(never)]
fn print_summary_failed(install_summary: &PackageInstallSummary) {
    bun_core::prettyln!(
        "<r>Failed to install <red><b>{}<r> package{}\n",
        install_summary.fail,
        if install_summary.fail == 1 { "" } else { "s" },
    );
    Output::flush();
}

#[cold]
#[inline(never)]
fn print_summary_timing_fallback(start_time: i128) {
    Output::print_start_end_stdout(start_time, nano_timestamp());
    bun_core::prettyln!("<d> done<r>");
}

#[cold]
#[inline(never)]
fn print_blocked_packages_info(summary: &PackageInstallSummary, global: bool) {
    let packages_count = summary.packages_with_blocked_scripts.len();
    let mut scripts_count: usize = 0;
    for count in summary.packages_with_blocked_scripts.values() {
        scripts_count += *count;
    }

    // if packages_count is greater than 0, scripts_count must also be greater than 0.
    debug_assert!(packages_count == 0 || scripts_count > 0);
    // if scripts_count is 1, it's only possible for packages_count to be 1.
    debug_assert!(scripts_count != 1 || packages_count == 1);

    if packages_count > 0 {
        bun_core::prettyln!(
            "\n\n<d>Blocked {} postinstall{}. Run `bun pm {}untrusted` for details.<r>\n",
            scripts_count,
            if scripts_count > 1 { "s" } else { "" },
            if global { "-g " } else { "" },
        );
    } else {
        bun_core::pretty!("<r>\n");
    }
}

/// Both linkers skip packages that can't run on the target platform. This warns about the ones that
/// the project requires.
#[cold]
#[inline(never)]
fn warn_unsupported_platform(
    manager: &PackageManager,
    workspace_filters: &[WorkspaceFilter],
    install_root_dependencies: bool,
) {
    use crate::npm::Negatable;

    let lockfile: &Lockfile = &manager.lockfile;
    let options = &manager.options;
    let pkgs = &lockfile.packages;
    let dependencies = lockfile.buffers.dependencies.as_slice();
    let resolutions = lockfile.buffers.resolutions.as_slice();
    let string_buf = lockfile.buffers.string_bytes.as_slice();
    let rows_of = |id: PackageID| pkgs.items_dependencies()[id].ids();

    let members = rows_of(PackageID::ROOT).filter(|&row| {
        dependencies[row].behavior.is_workspace()
            && !lockfile::tree::is_filtered_dependency_or_workspace(
                row,
                PackageID::ROOT,
                workspace_filters,
                install_root_dependencies,
                manager,
                lockfile,
                resolutions,
                &mut Default::default(),
            )
    });
    let importers = (install_root_dependencies
        .then_some(PackageID::ROOT)
        .into_iter())
    .chain(members.filter_map(|row| resolutions[row].get()));

    let mut warned: Vec<PackageID> = Vec::new();
    for row in importers.flat_map(rows_of) {
        let dep = &dependencies[row];
        let Some(id) = resolutions[row].within(pkgs.items_meta()) else {
            continue;
        };
        if dep.behavior.is_optional()
            || dep.behavior.is_optional_peer()
            || !dep.behavior.is_placed(options.local_package_features)
            || id.is_in(&warned)
        {
            continue;
        }
        let meta = &pkgs.items_meta()[id];
        let mut wants = String::new();
        if !meta.os.is_match(options.os) {
            wants.push_str("os ");
            let _ = Negatable::to_json(meta.os, &mut wants);
        }
        if !meta.arch.is_match(options.cpu) {
            wants.push_str(if wants.is_empty() { "cpu " } else { ", cpu " });
            let _ = Negatable::to_json(meta.arch, &mut wants);
        }
        if wants.is_empty() {
            continue;
        }
        warned.push(id);
        manager.log.add_warning_fmt(
            None,
            bun_ast::Loc::EMPTY,
            format_args!(
                "skipping {}@{}: unsupported platform (wants {})",
                pkgs.items_name()[id].fmt(string_buf),
                bun_core::fmt::for_terminal(
                    pkgs.items_resolution()[id].fmt(string_buf, bun_core::fmt::PathSep::Auto),
                ),
                wants,
            ),
        );
    }
}

pub(crate) fn get_workspace_filters(
    manager: &mut PackageManager,
    original_cwd: &[u8],
) -> (Vec<WorkspaceFilter>, bool) {
    let ids = if manager.subcommand == Subcommand::Install {
        if manager.options.filter_patterns.is_empty() {
            return (Vec::new(), true);
        }
        WorkspaceFilter::select_workspaces(
            &manager.lockfile,
            manager.options.filter_patterns,
            original_cwd,
        )
    } else {
        match &manager.filtered_link_targets {
            None => return (Vec::new(), true),
            Some(targets) => targets.package_ids(&manager.lockfile),
        }
    };
    let filters = vec![WorkspaceFilter::from_ids(ids)];
    let install_root_dependencies = WorkspaceFilter::is_selected(&filters, PackageID::ROOT);
    (filters, install_root_dependencies)
}

fn frozen_changed_section(
    manager: &mut PackageManager,
    root_package_json_path: &ZStr,
) -> Option<&'static str> {
    if manager.summary.overrides_changed {
        Some(overrides_field(manager, root_package_json_path).json_name())
    } else if manager.summary.catalogs_changed {
        Some("the catalog")
    } else if manager.summary.package_extensions_changed {
        Some("packageExtensions")
    } else {
        None
    }
}

/// Exits from a frozen install before it resolves anything that its lockfile doesn't have.
#[cold]
#[inline(never)]
pub(crate) fn exit_with_frozen_change(
    manager: &mut PackageManager,
    changed_section: Option<&'static str>,
) -> ! {
    manager.end_progress_bar();
    if manager.options.log_level != Options::LogLevel::Silent {
        let _ = manager.log.print(Output::error_writer());
    }
    let lockfile_name = (manager.frozen_lockfile).map_or("the lockfile", |frozen| frozen.name);
    exit_with_frozen_error(manager, lockfile_name, changed_section)
}

#[cold]
#[inline(never)]
fn exit_with_frozen_error(
    manager: &PackageManager,
    lockfile_name: &'static str,
    changed_section: Option<&'static str>,
) -> ! {
    if manager.options.log_level != Options::LogLevel::Silent {
        bun_core::pretty_errorln!(
            "<r><red>error<r><d>:<r> lockfile had changes, but lockfile is frozen"
        );
        if let Some(section) = changed_section {
            bun_core::note!(
                "{} in package.json changed since {} was saved",
                section,
                lockfile_name
            );
        } else if let Some(change) = &manager.summary.first_change {
            bun_core::note!(
                "dependencies in package.json changed since {} was saved: {}",
                lockfile_name,
                change
            );
        }
        bun_core::note!(
            "try re-running without <d>--frozen-lockfile<r> and commit the updated lockfile"
        );
    }
    Global::crash();
}

/// Returns true if the catalogs have an entry for each `catalog:` in `manifests`, which is what the
/// package.json files of the project were parsed into.
#[cold]
#[inline(never)]
fn has_every_catalog_entry(manifests: &Lockfile) -> bool {
    (manifests.buffers.dependencies.iter())
        .chain(manifests.overrides.values())
        .all(|dependency| manifests.resolve_catalog_dependency(dependency).is_some())
}

#[cold]
#[inline(never)]
fn overrides_field(
    manager: &mut PackageManager,
    root_package_json_path: &ZStr,
) -> lockfile::override_map::Field {
    use lockfile::override_map::Field;
    let log = manager.log;
    let WorkspacePackageJsonCacheResult::Entry(entry) = manager
        .workspace_package_json_cache
        .get_with_path(log, root_package_json_path.as_bytes(), Default::default())
    else {
        return Field::Overrides;
    };
    Field::of(&entry.root).map_or(Field::Overrides, |(field, _)| field)
}

pub(crate) fn loaded_lockfile_name(load_result: &lockfile::LoadResult) -> &'static str {
    if let Some(source) = load_result.migrated_from() {
        source
    } else if load_result.loaded_from_binary_lockfile() {
        "bun.lockb"
    } else {
        "bun.lock"
    }
}

// ─── cold install branches ────────────────────────────────────────────────
// These are the rarely-taken arms of `install_with_manager` (lockfile load
// error reporting, building a brand-new lockfile, the network resolve loop,
// the security scanner, `--lockfile-only`, yarn.lock writing, root lifecycle
// scripts). Hoisting them out of the function body and tagging them
// `#[cold] #[inline(never)]` keeps LLVM from interleaving their code with the
// hot verify-and-exit path during fat-LTO emission, so a no-op
// `bun install` / `bun install --frozen-lockfile` (node_modules already up to
// date) faults in far fewer distinct `.text` pages.

#[cold]
#[inline(never)]
fn report_lockfile_load_error(
    manager: &mut PackageManager,
    cause: &lockfile::LoadResultErr,
    log_level: Options::LogLevel,
) -> crate::Result<()> {
    if log_level != Options::LogLevel::Silent
        && !crate::migration::reported_unsupported_lockfile_version(cause)
    {
        if manager.log.has_errors() {
            manager.log.print(Output::error_writer())?;
        }

        Output::err(
            cause.value,
            "failed to {} lockfile: '{}'",
            (cause.step.verb(), bstr::BStr::new(&cause.lockfile_path)),
        );

        if !manager.options.enable.fail_early() {
            Output::print_errorln("");
            bun_core::warn!("Ignoring lockfile");
        }
        Output::flush();
    }
    // The lockfile is ignored from here on. Its parse errors must not fail the install.
    manager.log.reset();

    if manager.options.enable.fail_early() {
        Global::crash();
    }
    Ok(())
}

/// Root first, so that later rows dedupe onto what its rows append. Rows in no list are skipped.
fn reresolve_owned_rows(
    manager: &mut PackageManager,
    pinned_rows: &IdSet<DependencyID>,
    selects: impl Fn(&Dependency) -> bool,
) {
    // Resolving appends packages and dependencies, so only walk the lists that exist now.
    let lists: Vec<lockfile::DependencySlice> =
        manager.lockfile.packages.items_dependencies().to_vec();
    for list in lists {
        for dep_id in list.ids() {
            if pinned_rows.is_set_allow_out_of_bound(dep_id, false)
                || !selects(&manager.lockfile.buffers.dependencies[dep_id])
            {
                continue;
            }
            manager.lockfile.buffers.resolutions[dep_id] = OptionalPackageID::NONE;
            enqueue_row(manager, dep_id);
        }
    }
}

fn enqueue_row(manager: &mut PackageManager, row: DependencyID) {
    let dependency = manager.lockfile.buffers.dependencies[row].clone();
    let resolution = manager.lockfile.buffers.resolutions[row].get();
    if let Err(err) = enqueue_dependency_with_main(manager, row, &dependency, resolution, false) {
        add_dependency_error(manager, &dependency, err);
    }
}

/// Runs once everything else is resolved, because a dependency that `clean` is going to discard
/// must not send a request to the registry.
#[cold]
#[inline(never)]
fn reresolve_links_to_dropped_workspaces(manager: &mut PackageManager) -> bool {
    let rows: Vec<DependencyID> = {
        let lockfile: &Lockfile = &manager.lockfile;
        let resolutions = lockfile.buffers.resolutions.as_slice();
        let pkg_resolutions = lockfile.packages.items_resolution();
        let root_edges = lockfile.packages.items_resolutions()[PackageID::ROOT].get(resolutions);
        let mut reached: Option<IdSet<PackageID>> = None;
        let mut rows = Vec::new();
        for ((owner, owned), owner_resolution) in
            (lockfile.packages.items_dependencies().iter_enumerated()).zip(pkg_resolutions)
        {
            if owner_resolution.tag != ResolutionTag::Npm {
                continue;
            }
            for row in owned.ids() {
                if let Some(target) = resolutions[row].within(pkg_resolutions)
                    && pkg_resolutions[target].tag == ResolutionTag::Workspace
                    && !target.is_in(root_edges)
                    && reached
                        .get_or_insert_with(|| {
                            reachable::packages(
                                lockfile,
                                resolutions,
                                reachable::Options::all(PackageID::ROOT),
                            )
                        })
                        .is_set(owner)
                {
                    rows.push(row);
                }
            }
        }
        rows
    };

    let mut any = false;
    for row in rows {
        if !manager.lockfile.untag_workspace_link(row) {
            continue;
        }
        any = true;
        manager.lockfile.buffers.resolutions[row] = OptionalPackageID::NONE;
        enqueue_row(manager, row);
    }
    if any {
        manager.drain_dependency_list();
    }
    any
}

#[derive(Default)]
struct NamedUpdates {
    /// Invalidated rows paired with the package they resolved to, for redirect_moved_edges.
    moved: Vec<(DependencyID, PackageID)>,
    /// `--latest` only: every in-scope row naming a requested package, for refresh_children_of_named.
    latest_rows: Vec<DependencyID>,
}

/// bun update <name>…: every in-scope row resolving to <name> (see update_scope) re-resolves within its own range; rows the differ re-enqueued are left to it, peers with a provider and bundled rows only follow via redirect_moved_edges.
#[cold]
#[inline(never)]
fn enqueue_named_updates(
    manager: &mut PackageManager,
    direct: &DirectDependencies,
    lockfile_name: &'static str,
) -> crate::Result<NamedUpdates> {
    let walkable = crate::update_scope::UpdateScope::of(&*manager).walkable_rows(&manager.lockfile);
    let plannable_peers = plannable_peer_rows(&manager.lockfile, direct);
    let collect_latest_rows =
        manager.options.do_.update_to_latest() && !manager.options.do_.update_direct_only();
    let requests = manager.update_requests.len();
    let mut matched = DynamicBitSet::init_empty(requests).unwrap_or_oom();
    let mut matched_elsewhere = DynamicBitSet::init_empty(requests).unwrap_or_oom();
    let mut named = NamedUpdates::default();
    let mut peer_rows: Vec<DependencyID> = Vec::new();
    for row in manager.lockfile.buffers.dependencies.ids() {
        let dependency = manager.lockfile.buffers.dependencies[row].clone();
        // A dependency that is refreshed is already queued, like one that has no package.
        let package_id = if manager.lockfile.is_refreshing(row) {
            None
        } else {
            manager.lockfile.buffers.resolutions[row].get()
        };
        let Some(request) = index_of_named_update(manager, &dependency, package_id) else {
            continue;
        };
        if !walkable.is_set(row) {
            matched_elsewhere.set(request);
            continue;
        }
        matched.set(request);
        if collect_latest_rows {
            named.latest_rows.push(row);
        }
        let Some(package_id) = package_id else {
            continue;
        };
        // The root's link to a workspace has no version to update. Other dependencies on that name
        // can only link to the workspace while it stays resolved. The differ has just resolved a row
        // that is at an appended package.
        if package_id >= manager.lockfile.loaded_package_count
            || dependency.behavior.is_bundled()
            || dependency.behavior.is_workspace()
        {
            continue;
        }
        if dependency.behavior.is_peer() {
            if plannable_peers.is_set(row) {
                peer_rows.push(row);
            }
            continue;
        }
        let refreshes_in_place = enqueue::may_refresh_in_place(&dependency)
            && (manager.lockfile.get_parent_pkg_of_dependency(row)).is_some_and(|declarer| {
                enqueue::refreshes_in_place(manager, declarer, &dependency, package_id)
            });
        if refreshes_in_place {
            manager.lockfile.mark_refreshing(row);
        } else {
            manager.lockfile.buffers.resolutions[row] = OptionalPackageID::NONE;
        }
        named.moved.push((row, package_id));
        enqueue_row(manager, row);
    }

    reject_unknown_update_requests(
        manager,
        lockfile_name,
        |i, _| !matched.is_set(i) && !matched_elsewhere.is_set(i),
        |i| !matched.is_set(i) && matched_elsewhere.is_set(i),
    );
    enqueue_peer_rows(manager, &peer_rows, &mut named.moved)?;
    Ok(named)
}

fn index_of_named_update(
    manager: &PackageManager,
    dependency: &Dependency,
    package_id: Option<PackageID>,
) -> Option<usize> {
    let buf = manager.lockfile.buffers.string_bytes.as_slice();
    if let Some(i) =
        manager.index_of_update_request(dependency.name_hash, dependency.name.slice(buf))
    {
        return Some(i);
    }
    if let Some(package_id) = package_id {
        let name_hash = manager.lockfile.packages.items_name_hash()[package_id];
        if name_hash == dependency.name_hash {
            return None;
        }
        let name = manager.lockfile.packages.items_name()[package_id].slice(buf);
        return manager.index_of_update_request(name_hash, name);
    }
    let realname = dependency.realname();
    if realname.eql(dependency.name, buf, buf) {
        return None;
    }
    let realname = realname.slice(buf);
    manager.index_of_update_request_named(realname)
}

#[cold]
#[inline(never)]
fn reject_unknown_update_requests(
    manager: &PackageManager,
    lockfile_name: &'static str,
    is_unknown: impl Fn(usize, &UpdateRequest) -> bool,
    is_out_of_scope: impl Fn(usize) -> bool,
) {
    let requests = &manager.update_requests;
    let out_of_scope: Vec<(usize, &UpdateRequest)> = requests
        .iter()
        .enumerate()
        .filter(|&(i, _)| is_out_of_scope(i))
        .collect();
    let unknown: Vec<&UpdateRequest> = requests
        .iter()
        .enumerate()
        .filter_map(|(i, request)| is_unknown(i, request).then_some(request))
        .collect();
    if out_of_scope.is_empty() && unknown.is_empty() {
        return;
    }
    if manager.options.log_level == Options::LogLevel::Silent {
        Global::exit(1);
    }
    Output::flush();
    let scope = crate::update_scope::UpdateScope::of(manager);
    let of_what = if scope.targets.is_some() {
        "the selected workspaces"
    } else {
        "this workspace"
    };
    for &(i, request) in &out_of_scope {
        let name = bstr::BStr::new(request.get_name(&manager.lockfile));
        Output::err_generic("\"{}\" is not a dependency of {}", (name, of_what));
        bun_core::pretty_errorln!("    <cyan>bun update -r {}<r>", name);
        for workspace in workspaces_reaching_request(manager, &scope, i) {
            bun_core::pretty_errorln!(
                "    <cyan>bun update --filter {} {}<r>",
                bstr::BStr::new(workspace),
                name
            );
        }
    }
    for request in &unknown {
        let name =
            &bun_core::fmt::for_terminal(bstr::BStr::new(request.get_name(&manager.lockfile)));
        Output::err_generic("\"{}\" is not in {}", (name, lockfile_name));
        bun_core::pretty_errorln!("    <cyan>bun add {}<r>", name);
    }
    Output::flush();
    Global::exit(1);
}

fn workspaces_reaching_request<'a>(
    manager: &'a PackageManager,
    scope: &crate::update_scope::UpdateScope<'_>,
    request_index: usize,
) -> Vec<&'a [u8]> {
    let lockfile: &Lockfile = &manager.lockfile;
    let buf = lockfile.buffers.string_bytes.as_slice();
    let packages = &lockfile.packages;
    let package_resolutions = packages.items_resolution();
    let names = packages.items_name();
    let name_hashes = packages.items_name_hash();
    let dep_lists = packages.items_dependencies();
    let res_lists = packages.items_resolutions();

    let mut owners = IdSet::<PackageID>::init_empty(packages.len()).unwrap_or_oom();
    let all_deps = lockfile.buffers.dependencies.as_slice();
    let all_resolutions = lockfile.buffers.resolutions.as_slice();
    for ((pkg_id, dep_list), res_list) in dep_lists.iter_enumerated().zip(res_lists) {
        if dep_list
            .get(all_deps)
            .iter()
            .zip(res_list.get(all_resolutions))
            .any(|(dep, res)| index_of_named_update(manager, dep, res.get()) == Some(request_index))
        {
            owners.set(pkg_id);
        }
    }
    if owners.count() == 0 {
        return Vec::new();
    }

    let mut workspaces: Vec<&'a [u8]> = Vec::new();
    for importer in package_resolutions.ids() {
        let tag = package_resolutions[importer].tag;
        if !matches!(tag, ResolutionTag::Root | ResolutionTag::Workspace) {
            continue;
        }
        let name = names[importer].slice(buf);
        if name.is_empty()
            || scope.contains_workspace(Importer::new(tag, name_hashes[importer], name))
        {
            continue;
        }
        let reached = reachable::packages_from(
            lockfile,
            all_resolutions,
            &[importer],
            reachable::Skip::WorkspaceEdges,
            reachable::Options::all(PackageID::ROOT),
        );
        if (names.ids()).any(|pkg_id| owners.is_set(pkg_id) && reached.is_set(pkg_id)) {
            workspaces.push(name);
        }
    }
    workspaces
}

#[cold]
#[inline(never)]
fn record_updating_package_versions(manager: &mut PackageManager) {
    // existing lockfile, get the original version is updating
    // reshaped for borrowck — the lockfile is read while
    // also mutating `manager.updating_packages`. Field-level split
    // borrow keeps the disjoint columns alive without raw pointers.
    let lockfile: &Lockfile = &manager.lockfile;
    let updating_packages = &mut manager.updating_packages;
    let packages = &lockfile.packages;
    let resolutions = packages.items_resolution();
    // Bare `-r`/`--filter` edits the targets' package.json files only after resolve (`package_json_write_back`), so their rows are registered here instead.
    let register_rows =
        manager.update_target_workspaces.is_some() && manager.update_requests.is_empty();
    let update_to_latest = manager
        .options
        .do_
        .contains(crate::package_manager::options::Do::UPDATE_TO_LATEST);
    let mut workspaces = IdSet::<PackageID>::init_empty(packages.len()).unwrap_or_oom();
    match manager.update_target_workspaces.as_deref() {
        None => workspaces.set(
            manager
                .root_package_id
                .get(lockfile, manager.workspace_name_hash),
        ),
        Some(targets) => {
            let buf = lockfile.buffers.string_bytes.as_slice();
            let names = packages.items_name();
            let name_hashes = packages.items_name_hash();
            for (id, resolution) in resolutions.iter_enumerated() {
                let tag = resolution.tag;
                if matches!(tag, ResolutionTag::Root | ResolutionTag::Workspace)
                    && targets.iter().any(|target| {
                        target.matches(Importer::new(tag, name_hashes[id], names[id].slice(buf)))
                    })
                {
                    workspaces.set(id);
                }
            }
        }
    }
    for workspace_package_id in workspaces.iter() {
        let workspace_dep_list = packages.items_dependencies()[workspace_package_id];
        let workspace_res_list = packages.items_resolutions()[workspace_package_id];
        let workspace_deps = workspace_dep_list.get(&lockfile.buffers.dependencies);
        let workspace_package_ids = workspace_res_list.get(&lockfile.buffers.resolutions);
        debug_assert_eq!(workspace_deps.len(), workspace_package_ids.len());
        for (dep, &package_id) in workspace_deps.iter().zip(workspace_package_ids) {
            if !matches!(
                dep.version.tag(),
                DependencyVersionTag::Npm | DependencyVersionTag::DistTag
            ) {
                continue;
            }
            let Some(package_id) = package_id.get() else {
                continue;
            };

            let name = dep.name.slice(&lockfile.buffers.string_bytes);
            let entry_ptr = if register_rows {
                if dep.version.tag() == DependencyVersionTag::DistTag && !update_to_latest {
                    continue;
                }
                updating_packages
                    .entry_ref(name)
                    .or_insert_with(|| PackageUpdateInfo {
                        original_version_literal: Box::from(
                            dep.version.literal.slice(&lockfile.buffers.string_bytes),
                        ),
                        ..Default::default()
                    })
            } else {
                let Some(entry_ptr) = updating_packages.get_mut(name) else {
                    continue;
                };
                entry_ptr
            };
            if entry_ptr.original_version.is_some() {
                continue;
            }
            let original_resolution: Resolution = resolutions[package_id];
            let ResolutionKind::Npm(npm) = original_resolution.kind() else {
                continue;
            };
            entry_ptr.set_original_version(npm.version, &lockfile.buffers.string_bytes);
        }
    }
    PackageJSONEditor::record_catalog_originals(manager);
}

fn root_package_json_source(
    manager: &mut PackageManager,
    root_package_json_path: &ZStr,
    has_lockfile: bool,
) -> crate::Result<Source<'static>> {
    let (verb, err) = match manager.workspace_package_json_cache.get_with_path(
        manager.log,
        root_package_json_path.as_bytes(),
        Default::default(),
    ) {
        WorkspacePackageJsonCacheResult::Entry(entry) => {
            // An empty package.json is refused only next to a lockfile, whose pinned versions
            // would be lost. Without one, `touch package.json && bun install` works.
            if has_lockfile && entry.source.contents.is_empty() {
                exit_on_empty_package_json(root_package_json_path.as_bytes());
            }
            return Ok(entry.source.clone());
        }
        WorkspacePackageJsonCacheResult::ReadErr(err) => ("read", err),
        WorkspacePackageJsonCacheResult::ParseErr(err) => ("parse", err),
    };
    if manager.log.has_errors() {
        manager.log.print(Output::error_writer())?;
    }
    Output::err(
        err,
        "failed to {} '{}'",
        (verb, bstr::BStr::new(root_package_json_path.as_bytes())),
    );
    Global::exit(1);
}

/// An empty file parses as `{}`, and installing from `{}` drops its pins from the lockfile.
#[cold]
pub(crate) fn exit_on_empty_package_json(path: &[u8]) -> ! {
    Output::err_generic(
        "failed to parse '{}': file is empty",
        (bstr::BStr::new(path),),
    );
    bun_core::note!("restore package.json, or write {{}} to start without dependencies");
    Global::exit(1)
}

#[cold]
#[inline(never)]
fn create_new_lockfile_and_enqueue(
    manager: &mut PackageManager,
    load_result: &lockfile::LoadResult,
    root_package_json_path: &ZStr,
    log_level: Options::LogLevel,
) -> crate::Result<lockfile::Package> {
    let mut root = lockfile::Package::default();

    // `init_empty()` resets `text_lockfile_version` to the current version. When
    // we're recreating the lockfile from an existing text `bun.lock` (e.g. it
    // had no dependencies yet, so the differ short-circuits here), preserve the
    // on-disk version so re-saving it still doesn't bump the format — matching
    // the "an existing lockfile keeps its version" behavior everywhere else.
    let preserved_text_version = match load_result {
        lockfile::LoadResult::Ok(ok) if ok.format == lockfile::Format::Text => {
            Some(manager.lockfile.text_lockfile_version)
        }
        _ => None,
    };
    manager.lockfile.init_empty();
    if let Some(version) = preserved_text_version {
        manager.lockfile.text_lockfile_version = version;
    }

    if manager.options.enable.frozen_lockfile()
        && !matches!(load_result, lockfile::LoadResult::NotFound)
    {
        if log_level != Options::LogLevel::Silent {
            bun_core::pretty_errorln!(
                "<r><red>error<r>: lockfile had changes, but lockfile is frozen"
            );
        }
        Global::crash();
    }

    // A loaded lockfile already describes the project, and a pnpm migration imports the yaml
    // itself.
    if !matches!(load_result, lockfile::LoadResult::Ok { .. }) {
        crate::pnpm::migrate_pnpm_workspace_config(manager)?;
    }

    let source_copy = root_package_json_source(
        manager,
        root_package_json_path,
        !matches!(load_result, lockfile::LoadResult::NotFound),
    )?;

    let mut resolver: () = ();
    let log = manager.log;
    let (lockfile, root_ctx, ctx) = manager.parse_context_split();
    root.parse(
        lockfile,
        ctx,
        log,
        &source_copy,
        &mut resolver,
        PackageKind::Main(root_ctx),
        Features::main(),
    )?;
    if PackageJSONEditor::steers_catalogs_to_latest(manager) {
        PackageJSONEditor::steer_used_catalogs_to_latest(manager, None)?;
    }

    root = manager.lockfile.append_package(&root)?;

    if root.dependencies.len > 0 {
        let _ = manager.get_cache_directory();
        let _ = manager.get_temporary_directory();
    }
    {
        let keys: Vec<u64> = manager.lockfile.patched_dependencies.keys().to_vec();
        for key in keys {
            let task = PatchTask::new_calc_patch_hash(manager, key, None);
            enqueue_patch_task_pre(manager, task);
        }
    }
    enqueue_dependency_list(manager, root.dependencies);
    Ok(root)
}

#[cold]
#[inline(never)]
fn resolve_pending_tasks(
    manager: &mut PackageManager,
    root: &lockfile::Package,
    log_level: Options::LogLevel,
    named: &mut NamedUpdates,
    moved_direct: Option<&DirectDependencies>,
) -> crate::Result<()> {
    if root.dependencies.len > 0 {
        let _ = manager.get_cache_directory();
        let _ = manager.get_temporary_directory();
    }

    if log_level.show_progress() {
        manager.start_progress_bar();
    } else if log_level != Options::LogLevel::Silent {
        bun_core::pretty_errorln!("Resolving dependencies");
        Output::flush();
    }

    if manager.lockfile.patched_dependencies.len() > 0 {
        wait_for_calcing_patch_hashes(manager)?;
    }

    wait_for_resolution(manager)?;

    if !named.latest_rows.is_empty() {
        let child_moves = refresh_children_of_named(manager, &named.latest_rows)?;
        named.moved.extend(child_moves);
        wait_for_resolution(manager)?;
    }

    let moved_to = moved_direct.map_or(Vec::new(), |direct| direct.moved_to(&manager.lockfile));
    if !moved_to.is_empty() {
        let child_moves = crate::update_transitive::refresh_children_of(manager, &moved_to)?;
        named.moved.extend(child_moves);
        manager.drain_dependency_list();
        wait_for_resolution(manager)?;
    }

    if log_level.show_progress() {
        manager.end_progress_bar();
    } else if log_level != Options::LogLevel::Silent {
        bun_core::pretty_errorln!(
            "Resolved, downloaded and extracted [{}]",
            manager.total_tasks.get(),
        );
        Output::flush();
    }
    Ok(())
}

/// `bun update <name> --latest`: the packages the named rows now resolve to get their own children moved in-range too.
#[cold]
#[inline(never)]
fn refresh_children_of_named(
    manager: &mut PackageManager,
    latest_rows: &[DependencyID],
) -> crate::Result<Vec<(DependencyID, PackageID)>> {
    let mut package_ids: Vec<PackageID> = {
        let lockfile = &*manager.lockfile;
        let resolutions = lockfile.buffers.resolutions.as_slice();
        let pkg_res = lockfile.packages.items_resolution();
        latest_rows
            .iter()
            .filter_map(|&dep_id| resolutions[dep_id].within(pkg_res))
            .filter(|&id| {
                !matches!(
                    pkg_res[id].tag,
                    ResolutionTag::Root | ResolutionTag::Workspace
                )
            })
            .collect()
    };
    index_sort::sort_ids_unstable(&mut package_ids, |a, b| a.cmp(&b));
    package_ids.dedup();
    if package_ids.is_empty() {
        return Ok(Vec::new());
    }
    let moves = crate::update_transitive::refresh_children_of(manager, &package_ids)?;
    manager.drain_dependency_list();
    Ok(moves)
}

fn wait_for_resolution(manager: &mut PackageManager) -> crate::Result<()> {
    // Anything queued since the last peer pass can provide a peer, so it's resolved first.
    manager.look_ahead.in_peer_pass = false;
    if manager.pending_task_count() > 0 {
        wait_until_ready_for_peers(manager)?;
    }

    resolve_peers_without_waiting(manager)?;

    if manager.pending_task_count() > 0 {
        wait_for_peers(manager)?;
    }
    Ok(())
}

/// Resolves the deferred peers without waiting. A peer that needs a download stays in the queue.
fn resolve_peers_without_waiting(manager: &mut PackageManager) -> crate::Result<()> {
    // An error ends the install, so the peers are not worth another round of requests.
    if manager.log.has_errors() {
        return Ok(());
    }
    manager.peer_askers = None;

    // Resolving a peer dep can create a NEW package whose own peer deps
    // get re-queued to `peer_dependencies` during `drainDependencyList`.
    // When all manifests are cached (synchronous resolution), no I/O tasks
    // are spawned, so `pendingTaskCount() == 0`. We must drain the peer
    // queue iteratively here — entering the event loop (`waitForPeers`)
    // with zero pending I/O would block forever.
    while manager.has_peers_to_process() {
        manager.process_peer_dependency_list()?;
        manager.drain_dependency_list();
    }
    Ok(())
}

/// Returns the old lockfile.
fn clean_lockfile(
    manager: &mut PackageManager,
    log_level: Options::LogLevel,
) -> crate::Result<Box<Lockfile>> {
    // The resolver keeps a registry package's dependency on a workspace as an npm range. Loading
    // a lockfile turns such a row into a workspace dependency, so the same is done here.
    (manager.lockfile).tag_workspace_links(manager.options.link_workspace_packages);
    // Non-npm packages do not use preinstall state before the linking stage.
    (manager.preinstall_state).ensure_len(manager.lockfile.packages.len());
    let new_lockfile = manager.lockfile.clean_with_logger(
        &manager.options,
        &mut manager.preinstall_state.0,
        &mut manager.known_npm_aliases,
        manager.log,
        log_level,
    )?;
    // The package and dependency ids have changed.
    manager.clear_cached_items_depending_on_lockfile_buffer();
    if !manager.update_requests.is_empty() {
        new_lockfile.bind_update_requests(
            manager.pending_filtered_write.as_deref(),
            manager.workspace_name_hash,
            &mut manager.update_requests,
        );
    }
    let mut before_clean = core::mem::replace(&mut manager.lockfile, new_lockfile);
    // `reresolve_rows_outside_overrides` needs these, and the copy only has what's saved in the
    // lockfile.
    manager.lockfile.package_extensions.rules =
        core::mem::take(&mut before_clean.package_extensions.rules);
    // The log had no errors before this, so the tree builder refused a name. Stop before the linker
    // runs.
    if manager.log.has_errors() {
        manager.crash();
    }
    Ok(before_clean)
}

/// A clean renumbers packages and rows. Moves the package ids that `manager` cached in the first pass to `manager.lockfile`, and forgets the rest.
#[cold]
#[inline(never)]
fn rebind_to_cleaned_lockfile(manager: &mut PackageManager, before_first_clean: &Lockfile) {
    let cleaned: &Lockfile = &manager.lockfile;
    // Returns false if the clean dropped the package.
    let moved = |package_id: &mut PackageID| {
        package_after_clean(before_first_clean, cleaned, *package_id).is_some_and(|id| {
            *package_id = id;
            true
        })
    };

    (manager.appended_task_packages).retain(|task_id, package_id| {
        let is_kept = moved(package_id);
        if !is_kept {
            // The next dependency on the dropped package starts the task again.
            let _ = manager.network_dedupe_map.remove(task_id);
        }
        is_kept
    });
    manager
        .folders
        .retain(|_, entry| match &mut entry.resolution {
            FolderResolution::PackageId(package_id) => moved(package_id),
            _ => true,
        });
    // A dropped registry package that is appended again asks for its tarball like a new package.
    let resolutions = before_first_clean.packages.items_resolution();
    for (id, resolution) in resolutions.iter_enumerated() {
        if let ResolutionKind::Npm(npm) = resolution.kind()
            && package_after_clean(before_first_clean, cleaned, id).is_none()
        {
            let name = before_first_clean.packages.items_name()[id];
            let _ = manager
                .network_dedupe_map
                .remove(&Task::Id::for_npm_package(
                    before_first_clean.str(&name),
                    npm.version,
                ));
        }
    }

    if manager.named_update_reachable.is_some() {
        crate::update_scope::plan_named(manager);
    }
    // The peer pass of the first pass is over.
    manager.look_ahead.in_peer_pass = false;
    manager.peer_askers = None;
    // A clean has no mapping for rows, so the rows that the first pass left waiting are dropped.
    (manager.peer_dependencies).discard(manager.peer_dependencies.readable_length());
    for waiters in manager.task_queue.values_mut() {
        waiters.retain(|waiter| !matches!(waiter, TaskCallbackContext::Dependency(_)));
    }
}

/// The rows whose locked version isn't in the range of the override that applies to them, or, with
/// `checks_own_ranges`, in their own range if no override has their name.
#[inline(never)]
fn rows_outside_ranges(
    lockfile: &Lockfile,
    checks_own_ranges: bool,
) -> Vec<(DependencyID, PackageID)> {
    let buf = lockfile.buffers.string_bytes.as_slice();
    let names = lockfile.packages.items_name();
    let resolutions = lockfile.packages.items_resolution();
    let has_overrides = !lockfile.overrides.is_empty();
    let mut outside = Vec::new();
    let rows = lockfile.buffers.dependencies.iter_enumerated();
    for ((row, dependency), package_id) in rows.zip(lockfile.buffers.resolutions.iter()) {
        let Some(package_id) = package_id.within(resolutions) else {
            continue;
        };
        let ResolutionKind::Npm(npm) = resolutions[package_id].kind() else {
            continue;
        };
        let locked = npm.version;
        let behavior = dependency.behavior;
        if behavior.is_bundled() || behavior.is_optional_peer() {
            continue;
        }
        let is_outside = |version: &crate::dependency::Version| {
            version.try_npm().is_some_and(|npm| {
                !npm.version.satisfies(locked, buf, buf)
                    // Under another name the row follows an `npm:` alias, not the rule.
                    && npm.name.eql(names[package_id], buf, buf)
                    // An empty range and `*` resolve to `latest`, even if that is a prerelease, which
                    // no range accepts.
                    && !npm.version.is_empty()
                    && !crate::npm::is_any_version_range(version.literal.slice(buf))
            })
        };
        if has_overrides && lockfile.overrides.has_rule_for_name(dependency.name_hash) {
            if crate::dedupe::applied_override(lockfile, row, dependency).is_some()
                && crate::dedupe::effective_version(lockfile, row, dependency)
                    .is_some_and(|version| is_outside(&version))
            {
                outside.push((row, package_id));
            }
            continue;
        }
        // Loading bun.lock binds a peer by rules of its own, and an optional dependency that never
        // resolved by its name.
        if checks_own_ranges
            && !behavior.is_peer()
            && !behavior.is_optional()
            && !locked.tag.has_pre()
            && is_outside(lockfile.catalogs.resolve_range(buf, dependency))
        {
            outside.push((row, package_id));
        }
    }
    outside
}

/// Returns true if yarn would accept the locked version of `row`: it satisfies the `resolutions`
/// rule that yarn applies to `row`, or `row`'s own range if yarn applies no rule to it.
fn is_as_yarn_resolves(lockfile: &Lockfile, row: DependencyID, package_id: PackageID) -> bool {
    let buf = lockfile.buffers.string_bytes.as_slice();
    let dependency = &lockfile.buffers.dependencies[row];
    crate::dedupe::effective_version_as_yarn(lockfile, row, dependency).is_some_and(|version| {
        version.try_npm().is_some_and(|npm| {
            let resolved = lockfile.packages.items_resolution()[package_id].npm();
            npm.name.slice(buf) == lockfile.packages.items_name()[package_id].slice(buf)
                // `*` and an empty range resolve to `latest`, which can be a prerelease.
                && (npm.version.is_empty()
                    || crate::npm::is_any_version_range(version.literal.slice(buf))
                    || npm.version.satisfies(resolved.version, buf, buf))
        })
    })
}

/// Removes the rows from `outside` that may keep their version.
#[cold]
#[inline(never)]
fn retain_rows_to_resolve_again(
    manager: &mut PackageManager,
    outside: &mut Vec<(DependencyID, PackageID)>,
    root_package_json_path: &ZStr,
) {
    let ignored_rules = ignored_override_rules(manager, root_package_json_path);
    if !ignored_rules.is_empty() {
        let lockfile: &Lockfile = &manager.lockfile;
        let buf = lockfile.buffers.string_bytes.as_slice();
        outside.retain(|&(row, _)| {
            let dependency = &lockfile.buffers.dependencies[row];
            let name = dependency.name.slice(buf);
            lockfile.overrides.has_rule_for_name(dependency.name_hash)
                || !ignored_rules
                    .iter()
                    .any(|rule| rule_names_package(rule, name))
        });
    }
    // yarn applies `"x@^1.0.0"` in `resolutions` only to dependencies declared as exactly `^1.0.0`.
    // Bun also applies it to overlapping ranges like `^1.1.0`. Rows that follow yarn's rule are
    // accepted too, so that a lockfile migrated from yarn.lock is not rejected.
    if manager.lockfile.overrides.has_scoped()
        && overrides_field(manager, root_package_json_path)
            == lockfile::override_map::Field::Resolutions
    {
        let lockfile: &Lockfile = &manager.lockfile;
        outside.retain(|&(row, package_id)| !is_as_yarn_resolves(lockfile, row, package_id));
    }
    let lockfile: &Lockfile = &manager.lockfile;
    let dependencies = lockfile.buffers.dependencies.as_slice();
    let mut is_outside = IdSet::<DependencyID>::init_empty(dependencies.len()).unwrap_or_oom();
    for &(row, _) in outside.iter() {
        is_outside.set(row);
    }
    // The packages that stay in the lockfile, because a dependency that no rule forbids resolves to
    // them.
    let mut held = IdSet::<PackageID>::init_empty(lockfile.packages.len()).unwrap_or_oom();
    for (row, &package_id) in lockfile.buffers.resolutions.iter_enumerated() {
        if !is_outside.is_set(row)
            && let Some(package_id) = package_id.within_set(&held)
        {
            held.set(package_id);
        }
    }
    outside.retain(|&(row, package_id)| {
        let dependency = &dependencies[row];
        // A peer uses the version that's installed, and loading bun.lock binds an optional
        // dependency that never resolved by its name. Both only move if their package would
        // otherwise be dropped.
        if dependency.behavior.is_peer() || dependency.behavior.is_optional() {
            return !held.is_set(package_id);
        }
        // If a package lists a name in two dependency groups, bun.lock records one version for
        // both rows, and that version only has to fit one of the two ranges.
        !lockfile
            .get_parent_pkg_of_dependency(row)
            .is_some_and(|owner| {
                let rows = lockfile.packages.items_dependencies()[owner];
                rows.ids().any(|other| {
                    dependencies[other].name_hash == dependency.name_hash
                        && !dependencies[other].behavior.is_peer()
                        && !dependencies[other].behavior.is_workspace()
                        && !is_outside.is_set(other)
                })
            })
    });
}

/// Returns true if the last package in `rule`, like `a/b@^1.0.0`, is `name`.
fn rule_names_package(rule: &[u8], name: &[u8]) -> bool {
    (0..rule.len()).any(|at| {
        (at == 0 || rule[at - 1] == b'/')
            && (rule[at..].strip_prefix(name))
                .is_some_and(|rest| rest.first().is_none_or(|&next| next == b'@'))
    })
}

/// The keys of `"resolutions"` if `"overrides"` is there too. Bun only reads the latter, but a
/// lockfile can still have the versions from before it was added.
fn ignored_override_rules(
    manager: &mut PackageManager,
    root_package_json_path: &ZStr,
) -> Vec<Box<[u8]>> {
    use lockfile::override_map::Field;
    let log = manager.log;
    let WorkspacePackageJsonCacheResult::Entry(entry) = manager
        .workspace_package_json_cache
        .get_with_path(log, root_package_json_path.as_bytes(), Default::default())
    else {
        return Vec::new();
    };
    if !matches!(Field::of(&entry.root), Some((Field::Overrides, _))) {
        return Vec::new();
    }
    let Some(rules) = entry.root.get(Field::Resolutions.json_name().as_bytes()) else {
        return Vec::new();
    };
    let mut names = Vec::new();
    if rules.is_object() {
        rules.for_each_property(|rule, _, _| names.push(Box::from(rule)));
    }
    names
}

/// Returns true if Bun 1.3 and older accepted `version` for `range`. They read `>=0.5 0` as
/// `>=0.5 || 0`, so lockfiles that they wrote can have a version that `range` doesn't accept.
#[cold]
fn older_bun_accepts(range: &[u8], version: bun_semver::Version, buf: &[u8]) -> bool {
    let accepts = |part: &[u8]| {
        bun_semver::query::parse(part, bun_semver::SlicedString::init(part, part))
            .satisfies(version, part, buf)
    };
    let (mut start, mut at, mut joins_next) = (0, 0, true);
    while at < range.len() {
        let len = strings::index_of_any(&range[at..], b" \t").unwrap_or(range.len() - at);
        let word = &range[at..at + len];
        if let Some(first) = word.first() {
            let is_plain = first.is_ascii_digit() || b"xX*v=".contains(first);
            if is_plain && !joins_next {
                if accepts(&range[start..at]) {
                    return true;
                }
                start = at;
            }
            joins_next = word.iter().all(|c| b"<>=~^|-".contains(c));
        }
        at += len + 1;
    }
    start != 0 && accepts(&range[start..])
}

/// `a asks for b@^2.0.0, but bun.lock gives it 1.0.0`
struct RowOutsideRange<'a> {
    lockfile: &'a Lockfile,
    lockfile_name: &'a str,
    row: DependencyID,
    package_id: PackageID,
}

impl core::fmt::Display for RowOutsideRange<'_> {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        use bun_core::fmt::escape_control_chars;
        let buf = self.lockfile.buffers.string_bytes.as_slice();
        let dependency = &self.lockfile.buffers.dependencies[self.row];
        let owner = (self.lockfile.get_parent_pkg_of_dependency(self.row))
            .filter(|&owner| owner != PackageID::ROOT)
            .map(|owner| self.lockfile.packages.items_name()[owner].slice(buf))
            .unwrap_or(b"package.json");
        let range = self.lockfile.catalogs.resolve_range(buf, dependency);
        write!(
            f,
            "{} asks for {}@{}, but {} gives it {}",
            escape_control_chars(owner),
            escape_control_chars(dependency.name.slice(buf)),
            escape_control_chars(range.literal.slice(buf)),
            self.lockfile_name,
            (self.lockfile.packages.items_resolution()[self.package_id])
                .npm()
                .version
                .fmt(buf),
        )
    }
}

/// Exits if the lockfile gives a package a version outside of the range that it asks for.
fn check_frozen_ranges(
    manager: &mut PackageManager,
    root_package_json_path: &ZStr,
    lockfile_name: &'static str,
) {
    let mut outside = rows_outside_ranges(&manager.lockfile, true);
    // A frozen install takes the versions that the lockfile has for an override.
    outside.retain(|&(row, _)| {
        let dependency = &manager.lockfile.buffers.dependencies[row];
        !(manager.lockfile.overrides).has_rule_for_name(dependency.name_hash)
    });
    if !outside.is_empty() {
        report_frozen_ranges(manager, outside, root_package_json_path, lockfile_name);
    }
}

#[cold]
#[inline(never)]
fn report_frozen_ranges(
    manager: &mut PackageManager,
    mut outside: Vec<(DependencyID, PackageID)>,
    root_package_json_path: &ZStr,
    lockfile_name: &'static str,
) {
    retain_rows_to_resolve_again(manager, &mut outside, root_package_json_path);
    let is_silent = manager.options.log_level == Options::LogLevel::Silent;
    let lockfile: &Lockfile = &manager.lockfile;
    let buf = lockfile.buffers.string_bytes.as_slice();
    let describe = |&(row, package_id): &(DependencyID, PackageID)| RowOutsideRange {
        lockfile,
        lockfile_name,
        row,
        package_id,
    };
    let (by_older_bun, wrong): (Vec<_>, Vec<_>) =
        outside.into_iter().partition(|&(row, package_id)| {
            let dependency = &lockfile.buffers.dependencies[row];
            let range = lockfile.catalogs.resolve_range(buf, dependency);
            let version = lockfile.packages.items_resolution()[package_id]
                .npm()
                .version;
            older_bun_accepts(range.literal.slice(buf), version, buf)
        });
    if let Some(first) = by_older_bun.first().map(describe)
        && !is_silent
    {
        match by_older_bun.len() {
            1 => bun_core::warn!("{}. Run 'bun install' to resolve it again", first),
            count => bun_core::warn!(
                "{}, and {} more like it. Run 'bun install' to resolve them again",
                first,
                count - 1
            ),
        }
    }
    if wrong.is_empty() {
        return;
    }
    if !is_silent {
        for row in &wrong {
            Output::err_generic("{}", format_args!("{}", describe(row)));
        }
        bun_core::note!("run 'bun install' and commit {}", lockfile_name);
    }
    Global::crash();
}

/// Names the rows in `outside` that no override is about.
fn note_rows_outside_ranges(
    manager: &PackageManager,
    outside: &[(DependencyID, PackageID)],
    lockfile_name: &str,
) {
    if manager.options.log_level == Options::LogLevel::Silent {
        return;
    }
    let lockfile: &Lockfile = &manager.lockfile;
    let mut rows = outside
        .iter()
        .filter(|&&(row, _)| {
            let dependency = &lockfile.buffers.dependencies[row];
            !lockfile.overrides.has_rule_for_name(dependency.name_hash)
        })
        .map(|&(row, package_id)| RowOutsideRange {
            lockfile,
            lockfile_name,
            row,
            package_id,
        });
    let Some(first) = rows.next() else {
        return;
    };
    match rows.count() {
        0 => bun_core::note!("{}. Resolved it again", first),
        more => bun_core::note!("{}, and {} more like it. Resolved them again", first, more),
    }
}

/// Resolves the rows in `outside` again and returns the packages that they now resolve to.
#[cold]
#[inline(never)]
fn reresolve_rows_outside_ranges(
    manager: &mut PackageManager,
    mut outside: Vec<(DependencyID, PackageID)>,
    root_package_json_path: &ZStr,
    root: &mut lockfile::Package,
    before_first_clean: &Lockfile,
    lockfile_name: &'static str,
) -> crate::Result<Vec<PackageID>> {
    let log_level = manager.options.log_level;
    retain_rows_to_resolve_again(manager, &mut outside, root_package_json_path);
    if outside.is_empty() {
        return Ok(Vec::new());
    }
    note_rows_outside_ranges(manager, &outside, lockfile_name);

    rebind_to_cleaned_lockfile(manager, before_first_clean);
    manager.lockfile.mark_loaded_packages()?;
    let mut moved: Vec<(DependencyID, PackageID)> = Vec::new();
    let mut moved_by_own_range: Vec<(DependencyID, PackageID)> = Vec::new();
    let mut peer_rows: Vec<DependencyID> = Vec::new();
    for (row, package_id) in outside {
        let lockfile = &mut manager.lockfile;
        let dependency = &lockfile.buffers.dependencies[row];
        if dependency.behavior.is_peer() {
            peer_rows.push(row);
            continue;
        }
        if lockfile.overrides.has_rule_for_name(dependency.name_hash) {
            moved.push((row, package_id));
        } else {
            moved_by_own_range.push((row, package_id));
        }
        lockfile.buffers.resolutions[row] = OptionalPackageID::NONE;
        enqueue_row(manager, row);
    }
    enqueue_peer_rows(manager, &peer_rows, &mut moved)?;
    manager.drain_dependency_list();
    if manager.pending_task_count() > 0 || manager.peer_dependencies.readable_length() > 0 {
        resolve_pending_tasks(manager, root, log_level, &mut NamedUpdates::default(), None)?;
    }
    if manager.log.has_errors() {
        manager.crash();
    }
    moved.extend_from_slice(&moved_by_own_range);
    redirect_moved_edges(&mut manager.lockfile, &moved, false);
    // The summary has one update line per name, so a package that another dependency still resolves
    // to must not get one.
    let mut replaced =
        IdSet::<PackageID>::init_empty(manager.lockfile.packages.len()).unwrap_or_oom();
    for &(_, package_id) in &moved_by_own_range {
        replaced.set(package_id);
    }
    for &package_id in manager.lockfile.buffers.resolutions.iter() {
        if let Some(package_id) = package_id.within_set(&replaced) {
            replaced.unset(package_id);
        }
    }
    let replaced: Vec<PackageID> = replaced.iter().collect();
    register_moved(manager, &replaced);

    let before_clean = clean_lockfile(manager, log_level)?;
    *root = *manager.lockfile.packages.get(0);
    manager.verify_resolutions(log_level);
    Ok(moved_targets_after_clean(
        &before_clean,
        &manager.lockfile,
        &moved,
    ))
}

#[cold]
#[inline(never)]
fn run_security_scanner(
    manager: &mut PackageManager,
    original_cwd: &[u8],
    before_clean: &Lockfile,
    moved: &[(DependencyID, PackageID)],
    mut seeds: Vec<PackageID>,
    loaded_bun_lockfile: bool,
) {
    seeds.extend(moved_targets_after_clean(
        before_clean,
        &manager.lockfile,
        moved,
    ));
    match security_scanner::perform_security_scan_after_resolution(
        manager,
        original_cwd,
        &seeds,
        loaded_bun_lockfile,
    ) {
        Err(err) => {
            let message = match err {
                crate::Error::SecurityScannerInWorkspace => {
                    "security scanner cannot be a dependency of a workspace package. It must be a direct dependency of the root package."
                }
                crate::Error::SecurityScannerRetryFailed => {
                    "security scanner failed after partial install. This is probably a bug in Bun. Please report it at https://github.com/oven-sh/bun/issues"
                }
                crate::Error::PartialInstallFailed => "failed to install security scanner package",
                crate::Error::NoPackagesInstalled => {
                    "no packages were installed during security scanner installation"
                }
                crate::Error::IPCPipeFailed => "failed to create IPC pipe for security scanner",
                crate::Error::ProcessWatchFailed => "failed to watch security scanner process",
                _ => "security scanner failed: {}",
            };
            Output::err_generic(message, format_args!("{}", err.name()));
            Global::exit(1);
        }
        Ok(Some(results)) => {
            // `results` drops at end of scope
            security_scanner::print_security_advisories(manager, &results);

            if results.has_fatal_advisories() {
                bun_core::pretty!(
                    "<red>Installation aborted due to fatal security advisories<r>\n"
                );
                Global::exit(1);
            } else if results.has_warnings() {
                if !security_scanner::prompt_for_warnings() {
                    Global::exit(1);
                }
            }
        }
        Ok(None) => {}
    }
}

// The only write that happens while `Do::SAVE_LOCKFILE` is off. Migrations save through
// `FORCE_SAVE_LOCKFILE`.
fn converts_binary_lockfile_to_text(
    load_result: &lockfile::LoadResult,
    save_format: lockfile::Format,
) -> bool {
    save_format == lockfile::Format::Text
        && matches!(
            load_result,
            lockfile::LoadResult::Ok(ok)
                if ok.format == lockfile::Format::Binary && ok.migrated == lockfile::Migrated::None
        )
}

#[cold]
#[inline(never)]
fn note_migrated_lockfile_not_saved(manager: &PackageManager, source: &str) {
    if !manager.options.log_level.is_verbose() {
        return;
    }
    Output::flush();
    let files = if manager.migrated_package_json_moves.is_empty() {
        "bun.lock"
    } else {
        "bun.lock and package.json"
    };
    bun_core::note!(
        "lockfile is frozen, migration from {} not written to {}; run 'bun install' and commit the result",
        source,
        files,
    );
    Output::flush();
}

#[cold]
#[inline(never)]
fn save_lockfile_only(
    manager: &mut PackageManager,
    ctx: Command::Context,
    load_result: &lockfile::LoadResult,
    save_format: lockfile::Format,
    had_any_diffs: bool,
    packages_len_before_install: usize,
    log_level: Options::LogLevel,
) {
    if (!manager.options.do_.save_lockfile()
        && !converts_binary_lockfile_to_text(load_result, save_format))
        || (manager.subcommand == Subcommand::Dedupe && manager.dedupe_report.is_none())
    {
        Output::flush();
        return;
    }

    // save the lockfile and exit. make sure metahash is generated for binary lockfile
    manager.lockfile.meta_hash = manager.lockfile.generate_meta_hash(
        PackageManager::verbose_install() || manager.options.do_.print_meta_hash_string(),
        packages_len_before_install,
    );

    super::package_json_write_back::write_migrated(manager);
    let saved = save_lockfile(
        manager,
        load_result,
        save_format,
        had_any_diffs,
        packages_len_before_install,
        log_level,
    );
    super::package_json_write_back::flush(manager);

    if manager.subcommand == Subcommand::Dedupe {
        if manager.options.do_.summary() {
            crate::dedupe::print_dedupe_summary(manager, 0, ctx.start_time);
        }
    } else if manager.options.do_.summary() {
        let count = manager.lockfile.packages.len();
        let plural = if count == 1 { "" } else { "s" };
        if saved {
            // TODO(dylan-conway): packages aren't installed but we can still print
            // added/removed/updated direct dependencies.
            bun_core::pretty!(
                "\nSaved <green>{}<r> ({} package{}) ",
                match save_format {
                    lockfile::Format::Text => "bun.lock",
                    lockfile::Format::Binary => "bun.lockb",
                },
                count,
                plural,
            );
        } else {
            bun_core::pretty!(
                "\n<r><green>Done<r>! Checked <b>{}<r> package{} <d>(no changes)<r> ",
                count,
                plural
            );
        }
        Output::print_start_end_stdout(ctx.start_time, nano_timestamp());
        bun_core::pretty!("\n");
    }
    Output::flush();
}

#[cold]
#[inline(never)]
fn write_yarn_lock_with_progress(
    manager: &mut PackageManager,
    log_level: Options::LogLevel,
) -> crate::Result<()> {
    if log_level.show_progress() {
        manager.progress.supports_ansi_escape_codes = Output::enable_ansi_colors_stderr();
        manager.progress.start(b"Saving yarn.lock", 0);
        manager.progress.refresh();
    } else if log_level != Options::LogLevel::Silent {
        bun_core::pretty_errorln!("Saved yarn.lock");
        Output::flush();
    }

    write_yarn_lock(manager)?;
    if log_level.show_progress() {
        manager
            .progress
            .complete_one(crate::bun_progress::NodeId::Root);
        manager.progress.refresh();
        manager.progress.end();
        manager.progress = Default::default();
    }
    Ok(())
}

#[cold]
#[inline(never)]
fn run_root_lifecycle_scripts(
    manager: &mut PackageManager,
    log_level: Options::LogLevel,
) -> crate::Result<()> {
    if let Some(scripts) = manager.root_lifecycle_scripts.take() {
        debug_assert!(scripts.total > 0);

        if manager.options.dry_run {
            return Ok(());
        }

        if log_level != Options::LogLevel::Silent {
            Output::print_error(format_args!("\n"));
            Output::flush();
        }
        // root lifecycle scripts can run now that all dependencies are installed, dependency scripts
        // have finished, and lockfiles have been saved
        let optional = false;
        let output_in_foreground = true;
        // `spawn_package_lifecycle_scripts` consumes by-value; `.take()`
        // moves it out (`package_name` is owned by the List and drops with it).
        manager.spawn_package_lifecycle_scripts(scripts, optional, output_in_foreground, None)?;

        // .monotonic is okay because at this point, this value is only accessed from this
        // thread.
        while manager
            .pending_lifecycle_script_tasks
            .load(Ordering::Relaxed)
            > 0
        {
            manager.report_slow_lifecycle_scripts();
            manager.sleep();
        }
    }
    Ok(())
}
