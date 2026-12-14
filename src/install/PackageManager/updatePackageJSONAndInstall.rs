use crate::lockfile::package::PackageColumns as _;
use bun_collections::VecExt;
use core::fmt;

use bstr::BStr;

use crate::Error;
use crate::ShellCompletions;
use crate::bun_fs::FileSystem;
use bun_core::strings;
use bun_core::{Global, Output};

use super::add_catalog;
use super::add_remove_with_filter::{WorkspaceTarget, fetch_entry_root, store_entry};
use super::command_line_arguments::CommandLineArguments;
use super::package_json_editor as PackageJSONEditor;
use super::update_request::Array as UpdateRequestArray;
use super::workspace_selection;
use super::{
    Command, PackageManager, PatchCommitResult, Subcommand, UpdateRequest,
    attempt_to_create_package_json, install_with_manager, patch_package,
};

/// [`MapEntry::save`] for a command that cannot go on without the new text.
pub(crate) fn save_entry(entry: &mut MapEntry, root: bun_ast::Expr, log: &bun_ast::Log) {
    if let Err(err) = entry.save(root, log) {
        let verb = if matches!(err, Error::JsPrinter(_)) {
            "write"
        } else {
            "parse"
        };
        bun_core::pretty_errorln!(
            "package.json failed to {} due to error {}",
            verb,
            err.name(),
        );
        Global::crash();
    }
}

pub(super) fn remove_dependencies_from_package_json(
    package_json: &mut bun_ast::Expr,
    updates: &[UpdateRequest],
) -> bool {
    let mut any_changes = false;
    for request in updates.iter() {
        for list in DependencyGroup::FOUR {
            any_changes |= PackageJSONEditor::remove_entry(package_json, list.prop, request.name);
        }
    }
    any_changes
}

pub(super) fn package_json_entry_or_crash<'a>(
    manager: &'a mut PackageManager,
    log: &bun_ast::Log,
    path: &[u8],
) -> &'a mut MapEntry {
    let (verb, err) = match manager.workspace_package_json_cache.get_with_path(
        log,
        path,
        GetJSONOptions {
            guess_indentation: true,
            ..Default::default()
        },
    ) {
        GetResult::Entry(entry) => return entry,
        GetResult::ParseErr(err) => {
            let _ = log.print(Output::error_writer());
            ("parse", err)
        }
        GetResult::ReadErr(err) => ("read", err),
    };
    Output::err_generic(
        "failed to {s} package.json \"{s}\": {s}",
        (verb, BStr::new(path), err.name()),
    );
    Global::crash();
}

pub fn update_package_json_and_install_with_manager(
    manager: &mut PackageManager,
    ctx: Command::Context,
    original_cwd: &[u8],
) -> Result<(), Error> {
    let subcommand = manager.subcommand;
    if manager.options.positionals.len() <= 1
        && matches!(subcommand, Subcommand::Add | Subcommand::Remove)
    {
        Output::err_generic(
            "no package specified to {s}",
            (<&'static str>::from(subcommand),),
        );
        Output::flush();
        CommandLineArguments::print_help(subcommand);

        Global::exit(0);
    }

    let mut update_requests = UpdateRequestArray::with_capacity(64);
    if subcommand != Subcommand::PatchCommit && subcommand != Subcommand::Patch {
        UpdateRequest::parse(
            &mut manager.known_npm_aliases,
            ctx.log,
            &manager.options.positionals[1..],
            &mut update_requests,
            subcommand,
        );
    }
    update_package_json_and_install_with_manager_with_updates(
        manager,
        ctx,
        update_requests,
        subcommand,
        original_cwd,
    )?;

    // `bun patch` prepares the patch first, and its caller exits.
    if manager.any_failed_to_install
        && !matches!(manager.options.patch_features, PatchFeatures::Patch)
    {
        Global::exit(1);
    }
    Ok(())
}

fn update_package_json_and_install_with_manager_with_updates(
    manager: &mut PackageManager,
    ctx: Command::Context,
    // reshaped for borrowck — taking by
    // value lets us hand ownership to `manager.update_requests` (typed
    // `Box<[UpdateRequest]>`) and re-borrow afterwards without
    // aliasing `&mut manager`.
    mut updates: Vec<UpdateRequest>,
    subcommand: Subcommand,
    original_cwd: &[u8],
) -> Result<(), Error> {
    let log_level = manager.options.log_level;
    if manager.log.has_errors() {
        let _ = manager.log.print(Output::error_writer());
        Global::crash();
    }

    if (matches!(subcommand, Subcommand::Add | Subcommand::Remove)
        && !manager.options.filter_patterns.is_empty())
        || (subcommand == Subcommand::Update
            && !updates.is_empty()
            && (manager.options.do_.recursive() || !manager.options.filter_patterns.is_empty()))
    {
        return super::add_remove_with_filter::update_filtered_workspaces_and_install(
            manager,
            ctx,
            original_cwd,
            updates,
        );
    }

    if subcommand == Subcommand::Update
        && updates.is_empty()
        && (manager.options.do_.recursive() || !manager.options.filter_patterns.is_empty())
        && manager.options.do_.load_lockfile()
    {
        manager.load_lockfile_from_cwd_or_exit("nothing to update");
        let filter_patterns = manager.options.filter_patterns;
        let workspace_selection::LockfileSelection {
            ids: selected,
            unmatched_patterns,
        } = workspace_selection::select_lockfile_workspaces(
            &manager.lockfile,
            filter_patterns,
            original_cwd,
            workspace_selection::RootSelection::Implicit,
        );
        if selected.is_empty() && !filter_patterns.is_empty() {
            if log_level == LogLevel::Silent {
                Global::crash();
            }
            workspace_selection::error_unmatched(filter_patterns);
        }
        workspace_selection::warn_unmatched(filter_patterns, &unmatched_patterns);
        let name_hashes = manager.lockfile.packages.items_name_hash();
        let names = manager.lockfile.packages.items_name();
        let resolutions = manager.lockfile.packages.items_resolution();
        let sbuf = manager.lockfile.buffers.string_bytes.as_slice();
        manager.update_target_workspaces = Some(
            selected
                .iter()
                .map(|&id| {
                    super::UpdateTargetWorkspace::from(super::Importer::new(
                        resolutions[id as usize].tag,
                        name_hashes[id as usize],
                        names[id as usize].slice(sbuf),
                    ))
                })
                .collect(),
        );
        if !filter_patterns.is_empty() {
            manager.filtered_link_targets = Some(workspace_selection::LinkTargets::from_importers(
                selected.iter().map(|&id| {
                    (resolutions[id as usize].tag != crate::resolution::Tag::Root)
                        .then(|| name_hashes[id as usize])
                }),
            ));
        }
    }

    add_catalog::prepare(manager, &updates);

    // `bun update <path>` is excluded, because its error message suggests running `bun add <path>`
    // from the cwd.
    if subcommand == Subcommand::Add {
        updates =
            super::add_remove_with_filter::respell_local_paths(manager, original_cwd, updates);
    }

    // This has to come before the entry is read, because migrating a lockfile rewrites the cached
    // root package.json.
    let patch_commit: Option<PatchCommitResult> =
        if matches!(manager.options.patch_features, PatchFeatures::Commit { .. }) {
            patch_package::do_patch_commit(manager, log_level)?
        } else {
            None
        };

    let original_package_json_path: Box<[u8]> =
        manager.original_package_json_path.as_bytes().into();
    let log = manager.log;
    let current_package_json =
        package_json_entry_or_crash(manager, log, &original_package_json_path);
    let mut current_package_json_root: bun_ast::Expr = current_package_json.root;
    // `bun add` and `bun link` put their dependency into the empty file.
    if current_package_json.source.contents.is_empty()
        && !matches!(subcommand, Subcommand::Add | Subcommand::Link)
    {
        remove_leftover_global_bins(manager, ctx);
        install_with_manager::exit_on_empty_package_json(
            manager.original_package_json_path.as_bytes(),
        );
    }

    if subcommand == Subcommand::Remove {
        if !current_package_json_root.data.is_e_object() {
            Output::err_generic(
                "package.json is not an Object {{}}, so there's nothing to {s}!",
                (<&'static str>::from(subcommand),),
            );
            exit_remove_noop(manager, ctx, 1);
        } else if current_package_json_root
            .data
            .as_e_object()
            .properties
            .len_u32()
            == 0
        {
            Output::err_generic(
                "package.json is empty {{}}, so there's nothing to {s}!",
                (<&'static str>::from(subcommand),),
            );
            exit_remove_noop(manager, ctx, 1);
        } else if (DependencyGroup::FOUR.iter())
            .all(|list| current_package_json_root.as_property(list.prop).is_none())
        {
            bun_core::pretty_errorln!(
                "package.json doesn't have dependencies, there's nothing to {}!",
                <&'static str>::from(subcommand),
            );
            exit_remove_noop(manager, ctx, 0);
        }
    }

    let dependency_list: &'static [u8] = manager.options.update.prop;
    let mut any_changes = false;

    let mut not_in_workspace_root: Option<&PatchCommitResult> = None;
    match subcommand {
        Subcommand::Remove => {
            any_changes =
                remove_dependencies_from_package_json(&mut current_package_json_root, &updates);
        }

        Subcommand::Link | Subcommand::Add | Subcommand::Update => {
            // `bun update <package>` is basically the same as `bun add <package>`, except
            // update will not exceed the current dependency range if it exists

            if !updates.is_empty() {
                let mut updates_slice: &mut [UpdateRequest] = &mut updates[..];
                add_catalog::edit_target(
                    manager,
                    &mut updates_slice,
                    &mut current_package_json_root,
                    dependency_list,
                    EditOptions {
                        exact_versions: manager.options.enable.exact_versions(),
                        before_install: true,
                        ..Default::default()
                    },
                )?;
                // `edit_target` may shrink the slice.
                let new_len = updates_slice.len();
                updates.truncate(new_len);
                if manager.options.add_catalog.is_some() && manager.workspace_name_hash.is_none() {
                    add_catalog::edit_root_before_install(manager, &current_package_json_root)?;
                }
            } else if subcommand == Subcommand::Update && manager.update_target_workspaces.is_none()
            {
                PackageJSONEditor::edit_update_no_args(
                    manager,
                    &mut current_package_json_root,
                    EditOptions {
                        exact_versions: true,
                        before_install: true,
                        ..Default::default()
                    },
                )?;
            }
        }
        _ => {
            if let Some(stuff) = &patch_commit {
                // Inside a workspace package the root package.json is edited below.
                if stuff.not_in_workspace_root {
                    not_in_workspace_root = Some(stuff);
                } else {
                    stuff.edit_package_json(manager, &mut current_package_json_root)?;
                    any_changes = true;
                }
            }
        }
    }

    manager.to_update = subcommand == Subcommand::Update;

    manager.set_update_requests(updates);

    // There are various tradeoffs with how we commit updates when you run `bun add` or `bun remove`
    // The one we chose here is to effectively pretend a human did:
    // 1. "bun add react@latest"
    // 2. open lockfile, find what react resolved to
    // 3. open package.json
    // 4. replace "react" : "latest" with "react" : "^16.2.0"
    // 5. save package.json
    // The Smarter™ approach is you resolve ahead of time and write to disk once!
    // But, turns out that's slower in any case where more than one package has to be resolved (most of the time!)
    // Concurrent network requests are faster than doing one and then waiting until the next batch
    // The edits above went into a promoted copy
    // (`current_package_json_root`), so re-parse the
    // printed source so the cached AST (consumed by `FolderResolver` for workspace
    // members during `install_with_manager`) reflects the new dependency list.
    let current_target = WorkspaceTarget {
        name: Box::default(),
        name_hash: manager.workspace_name_hash,
        package_json_path: original_package_json_path,
    };
    store_entry(manager, &current_target, current_package_json_root);

    let received_requests = matches!(
        subcommand,
        Subcommand::Add | Subcommand::Update | Subcommand::Link
    );
    if (received_requests && manager.update_target_workspaces.is_none()) || any_changes {
        super::package_json_write_back::record(manager, current_target, received_requests);
    }

    // may or may not be the package json we are editing
    let root_package_json_path = manager.root_package_json_path;
    {
        let log = manager.log;
        let root = package_json_entry_or_crash(manager, log, root_package_json_path).root;
        let root_is_targeted = manager.update_target_workspaces.as_deref().is_none_or(|t| {
            t.iter()
                .any(|w| matches!(w, super::UpdateTargetWorkspace::Root))
        });

        if let Some(stuff) = not_in_workspace_root {
            let root_target = WorkspaceTarget::root();
            let mut root = fetch_entry_root(manager, &root_target);
            stuff.edit_package_json(manager, &mut root)?;
            store_entry(manager, &root_target, root);
            super::package_json_write_back::record(manager, root_target, false);
        } else if subcommand == Subcommand::Update
            && manager.update_requests.is_empty()
            && root_is_targeted
        {
            PackageJSONEditor::record_catalog_entries(manager, &root)?;
        } else if manager.options.add_catalog.is_some() && manager.workspace_name_hash.is_some() {
            add_catalog::edit_root_entry_before_install(manager, root, root_package_json_path)?;
        }
    }

    install_with_manager::install_with_manager(manager, ctx, root_package_json_path, original_cwd)?;

    if received_requests && manager.update_requests.iter().any(|request| request.failed) {
        Global::exit(1);
    }
    super::package_json_write_back::flush(manager)?;
    if let Some(stuff) = &patch_commit {
        stuff.delete_removed_patch(manager);
    }

    if subcommand == Subcommand::Remove
        && manager.options.do_.contains(Do::WRITE_PACKAGE_JSON)
        && !any_changes
    {
        if manager.any_failed_to_install {
            Global::exit(1);
        }
        exit_remove_noop(manager, ctx, 0);
    }
    remove_leftover_node_modules(manager);

    Ok(())
}

/// The exits of a `bun remove` that finds nothing to remove. An exit for a usage error, for a
/// package.json that can't be read or parsed, or for a failed install removes nothing.
#[cold]
fn exit_remove_noop(manager: &PackageManager, ctx: &Command::ContextData, code: u32) -> ! {
    remove_leftover_global_bins(manager, ctx);
    Global::exit(code)
}

fn remove_leftover_global_bins(manager: &PackageManager, ctx: &Command::ContextData) {
    if manager.subcommand != Subcommand::Remove
        || !manager.options.global
        || !manager.options.do_.contains(Do::WRITE_PACKAGE_JSON)
    {
        return;
    }
    let bin_path = (manager.options.global_bin_dir.is_valid()).then_some(manager.options.bin_path);
    remove_leftover_global_bins_in(bin_path, ctx, manager.options.log_level.is_silent());
}

/// Before 1.4.4, `bun add -g` could install into a project above the global folder (#40683). The
/// bins that it left lead nowhere once that project's `node_modules` is gone, and no global
/// package owns them, so `bun remove -g` removes them even when it removes no package.
///
/// `bin_path` is `None` while the global bin directory has not been opened, and then it is not
/// created.
#[cfg(windows)]
fn remove_leftover_global_bins_in(
    bin_path: Option<&bun_core::ZStr>,
    ctx: &Command::ContextData,
    silent: bool,
) {
    let mut opened_path = bun_paths::path_buffer_pool::get();
    let bin_path = match bin_path {
        Some(bin_path) => bin_path,
        None => {
            let Ok(bin) = super::options::open_existing_global_bin_dir(ctx.install.as_deref())
            else {
                return;
            };
            // `setup_global_dir` stores this spelling too, and the bins were written with it.
            let Ok(path) = bun_sys::get_fd_path_z(bin.fd(), &mut opened_path) else {
                return;
            };
            path
        }
    };
    let mut global_node_modules = bun_paths::Path::from_top_level_dir();
    global_node_modules.push(b"node_modules");
    let removed = crate::prune::prune_leftover_global_bins(bin_path, &global_node_modules);
    if silent {
        return;
    }
    for name in &removed {
        bun_core::pretty_errorln!(
            "<r><red>-<r> {} <d>(bin with a missing target)<r>",
            bun_core::fmt::escape_control_chars(name),
        );
    }
}

/// On POSIX the global bin directory also has links that Bun didn't create, and a leftover link
/// looks like one of them.
#[cfg(not(windows))]
fn remove_leftover_global_bins_in(
    _bin_path: Option<&bun_core::ZStr>,
    _ctx: &Command::ContextData,
    _silent: bool,
) {
}

/// Runs after the install. Removes what's left in the root `node_modules` of the packages that the
/// command removed.
pub(super) fn remove_leftover_node_modules(manager: &mut PackageManager) {
    if !manager.options.do_.contains(Do::WRITE_PACKAGE_JSON) {
        return;
    }
    let subcommand = manager.subcommand;
    let placed: Option<Vec<Box<[u8]>>> = match subcommand {
        Subcommand::Remove => None,
        // `-d` with `--production`: the install skips the group that the entry is in now.
        Subcommand::Add
            if manager.options.do_.contains(Do::INSTALL_PACKAGES)
                && !manager
                    .options
                    .update
                    .behavior
                    .is_enabled(manager.options.local_package_features) =>
        {
            let Some(placed) = crate::prune::top_level_names(manager) else {
                return;
            };
            Some(placed)
        }
        _ => return,
    };
    let Ok(node_modules) = bun_sys::Dir::open(b"node_modules") else {
        return;
    };
    let buffers = &manager.lockfile.buffers;
    for request in manager.update_requests.iter() {
        // A path or URL has no name here.
        if request.name.is_empty() {
            continue;
        }
        // Only top-level folders are removed. Nested copies are left alone.
        let left = match &placed {
            Some(placed) => placed
                .binary_search_by(|name| name.as_ref().cmp(request.name))
                .is_err(),
            // A folder has the name of a resolved dependency, which an alias gives to another package.
            None => {
                let hash = bun_semver::semver_string::Builder::string_hash(request.name);
                !(buffers.dependencies.iter().zip(buffers.resolutions.iter()))
                    .any(|(dep, &id)| dep.name_hash == hash && id != crate::invalid_package_id)
            }
        };
        if !left {
            continue;
        }
        // Don't go through a symlink at `@scope`.
        if let Some((scope, _)) = strings::split_once_char(request.name, b'/')
            && crate::prune::remove_planted_link(
                &bun_sys::Dir::cwd(),
                &bun_core::ZBox::from_bytes([b"node_modules/".as_slice(), scope].concat()),
            )
            .is_err()
        {
            continue;
        }
        let _ = node_modules.delete_tree(request.name);
    }

    crate::prune::prune_bins(&node_modules);
    if manager.options.global {
        let mut global_node_modules = bun_paths::Path::from_top_level_dir();
        global_node_modules.push(b"node_modules");
        crate::prune::prune_global_bins(manager.options.bin_path.as_bytes(), &global_node_modules);
        // A removed package may have owned a bin name that a remaining package also provides.
        crate::bin_real::link_free_global_bins(&manager.lockfile, manager.options.bin_path);
    }
}

/// With `-g` the project is the global directory, which `init` has made the top-level directory.
fn print_no_package_json(cli: &CommandLineArguments, nothing_to: &str) {
    if cli.global {
        bun_core::pretty_errorln!(
            "<r>No package.json in the global directory \"{}\", so nothing to {}",
            BStr::new(bun_paths::without_trailing_sep(
                FileSystem::get().top_level_dir()
            )),
            nothing_to,
        );
    } else {
        bun_core::pretty_errorln!("<r>No package.json, so nothing to {}", nothing_to);
    }
}

pub fn update_package_json_and_install_and_cli(
    ctx: Command::Context,
    subcommand: Subcommand,
    cli: &CommandLineArguments,
) -> Result<(), Error> {
    let update_groups = cli.update_groups;
    let (manager, original_cwd) = 'brk: {
        match super::init(ctx, cli, subcommand) {
            Ok(v) => v,
            Err(e) => {
                if e == crate::Error::MissingPackageJSON {
                    match subcommand {
                        Subcommand::Update => {
                            print_no_package_json(cli, "update");
                            Global::crash();
                        }
                        Subcommand::Remove => {
                            print_no_package_json(cli, "remove");
                            // Without a package name, only usage is due.
                            let names_package = cli.positionals.len() > 1;
                            // What clears `Do::WRITE_PACKAGE_JSON` when the options load. On
                            // Windows, `init` has loaded the whole config before this error.
                            let writes = !cli.dry_run
                                && !cli.no_save
                                && ctx.install.as_deref().and_then(|config| config.dry_run)
                                    != Some(true);
                            if cli.global && names_package && writes {
                                remove_leftover_global_bins_in(
                                    None,
                                    ctx,
                                    cli.log_level.is_silent(),
                                );
                            }
                            Global::crash();
                        }
                        Subcommand::Patch | Subcommand::PatchCommit => {
                            print_no_package_json(cli, "patch");
                            Global::crash();
                        }
                        _ if cli.filters.is_empty() => {
                            attempt_to_create_package_json()?;
                            break 'brk super::init(ctx, cli, subcommand)?;
                        }
                        _ => {}
                    }
                }

                return Err(e);
            }
        }
    };
    let original_cwd: &[u8] = &original_cwd;

    if manager.options.should_print_command_name() {
        bun_core::prettyln!(
            "<r><b>bun {} <r><d>v{}<r>\n",
            <&'static str>::from(subcommand),
            bun_core::Global::package_json_version_with_sha,
        );
        Output::flush();
    }

    // When you run `bun add -g <pkg>` or `bun install -g <pkg>` and the global bin dir is not in $PATH
    // We should tell the user to add it to $PATH so they don't get confused.
    if subcommand.can_globally_install_packages() {
        if manager.options.global && manager.options.log_level != LogLevel::Silent {
            manager.track_installed_bin = TrackInstalledBin::Pending;
        }
    }

    if subcommand == Subcommand::Update {
        crate::update_scope::expand_positionals(manager, original_cwd, update_groups);
    }

    update_package_json_and_install_with_manager(manager, ctx, original_cwd)?;

    if matches!(manager.options.patch_features, PatchFeatures::Patch) {
        patch_package::prepare_patch(manager)?;
    }

    if manager.any_failed_to_install {
        Global::exit(1);
    }

    // Check if we need to print a warning like:
    //
    // > warn: To run "vite", add the global bin folder to $PATH:
    // >
    // > fish_add_path "/private/tmp/test"
    //
    if subcommand.can_globally_install_packages() {
        if manager.options.global {
            if !manager.options.bin_path.is_empty() {
                if let TrackInstalledBin::Basename(basename) = &manager.track_installed_bin {
                    let needs_to_print = if let Some(path_env) = bun_core::env_var::PATH.get() {
                        // This is not perfect
                        //
                        // If you already have a different binary of the same
                        // name, it will not detect that case.
                        //
                        // The problem is there are too many edgecases with filesystem paths.
                        //
                        // We want to veer towards false negative than false
                        // positive. It would be annoying if this message
                        // appears unnecessarily. It's kind of okay if it doesn't appear
                        // when it should.
                        //
                        // If you set BUN_INSTALL_BIN to "/tmp/woo" on macOS and
                        // we just checked for "/tmp/woo" in $PATH, it would
                        // incorrectly print a warning because /tmp/ on macOS is
                        // aliased to /private/tmp/
                        //
                        // Another scenario is case-insensitive filesystems. If you
                        // have a binary called "esbuild" in /tmp/TeST and you
                        // install esbuild, it will not detect that case if we naively
                        // just checked for "esbuild" in $PATH where "$PATH" is /tmp/test
                        bun_which::which(path_env, FileSystem::get().top_level_dir(), basename)
                            .is_none()
                    } else {
                        true
                    };

                    if needs_to_print {
                        bun_core::pretty_error!("\n");

                        bun_core::warn!(
                            "To run {}, add the global bin folder to $PATH:\n\n<cyan>{}<r>\n",
                            bun_core::fmt::quote(basename),
                            MoreInstructions {
                                shell: ShellCompletions::Shell::from_env(
                                    bun_core::env_var::SHELL.platform_get().unwrap_or(b""),
                                ),
                                folder: manager.options.bin_path.as_bytes(),
                            },
                        );
                        Output::flush();
                    }
                }
            }
        }
    }

    Ok(())
}

struct MoreInstructions<'a> {
    shell: ShellCompletions::Shell,
    folder: &'a [u8],
}

impl fmt::Display for MoreInstructions<'_> {
    fn fmt(&self, writer: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Inside the double quotes of a POSIX shell, a `\` has to be doubled.
        let is_posix_shell = matches!(
            self.shell,
            ShellCompletions::Shell::Bash | ShellCompletions::Shell::Zsh
        );
        let path = bun_core::fmt::fmt_path_u8(
            self.folder,
            bun_core::fmt::PathFormatOptions {
                escape_backslashes: cfg!(not(windows)) && is_posix_shell,
                path_sep: bun_core::fmt::PathSep::Auto,
            },
        );
        match self.shell {
            ShellCompletions::Shell::Unknown => {
                // Unfortunately really difficult to do this in one line on PowerShell.
                write!(writer, "{}", path)
            }
            ShellCompletions::Shell::Bash | ShellCompletions::Shell::Zsh => {
                write!(writer, "export PATH=\"{}:$PATH\"", path)
            }
            ShellCompletions::Shell::Fish => {
                // Regular quotes will do here.
                write!(
                    writer,
                    "fish_add_path {}",
                    bun_core::fmt::quote(self.folder)
                )
            }
            ShellCompletions::Shell::Pwsh => {
                write!(writer, "$env:PATH += \";{}\"", path)
            }
        }
    }
}

use super::TrackInstalledBin;
use super::options::{Do, LogLevel, PatchFeatures};
use super::package_json_editor::EditOptions;
use super::workspace_package_json_cache::{GetJSONOptions, GetResult, MapEntry};
use bun_install_types::DependencyGroup;
