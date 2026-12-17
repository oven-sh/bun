//! The workspace folders that the project's package.json files declare.

use bun_collections::StringSet;
use bun_core::fmt::escape_control_chars;

use crate::dependency::{self, Dependency};
use crate::lockfile::Package;
use crate::lockfile::package::{
    DependencyGroup, PackageColumns as _, PackageKind, folder_relative_to_top_level_dir,
};
use crate::lockfile_real::{Lockfile, join_top_level_dir};
use crate::package_manager::WorkspacePackageJSONCache;
use crate::package_manager::workspace_package_json_cache::{GetJSONOptions, MapEntry};
use crate::resolution::Kind as ResolutionKind;
use crate::{Features, PackageID, PackageManager};

pub(crate) struct DeclaredWorkspaces {
    /// Normalized and relative to the project root, which is `.`.
    folders: StringSet,
    /// How many of the root and `folders` have had their `workspace:<path>` dependencies added.
    followed: usize,
}

impl DeclaredWorkspaces {
    /// `parsed` is the lockfile that the root package.json was parsed into.
    pub(crate) fn new(manager: &PackageManager, parsed: &Lockfile) -> Self {
        let mut declared = Self {
            folders: StringSet::new(),
            followed: 0,
        };
        for folder in parsed.workspace_paths.values() {
            declared.folders.insert(match parsed.str(folder) {
                b"" => b".",
                folder => folder,
            });
        }

        let (overrides, catalogs) = (&parsed.overrides, &parsed.catalogs);
        let rules = (overrides.map.values().iter())
            .chain(overrides.scoped.iter().map(|rule| &rule.dep))
            .chain(catalogs.default.values())
            .chain(catalogs.groups.values().iter().flat_map(|c| c.values()));
        for Dependency { version, .. } in rules {
            declared.add_specifier(b".", parsed.str(&version.literal));
        }

        // A pruned workspace has no package.json to take scripts from.
        if !manager.options.do_.run_scripts() {
            for name_hash in &manager.summary.pruned_workspaces {
                if let Some(folder) = manager.lockfile.workspace_paths.get(name_hash)
                    && let Some(abs) = join_top_level_dir(&[manager.lockfile.str(folder)])
                    && let Some(folder) = folder_relative_to_top_level_dir(&abs, b".")
                {
                    declared.folders.insert(&folder);
                }
            }
        }
        declared
    }

    /// A root package.json that cannot be parsed declares nothing.
    fn from_disk(manager: &mut PackageManager) -> Self {
        let mut parsed = Lockfile::default();
        let (root_ctx, ctx) = manager.root_parse_context();
        if let Some(root) = manifest(root_ctx.json_cache, b".") {
            let (source, json) = (root.source.clone(), root.root);
            let result = Package::default().parse_with_json(
                &mut parsed,
                ctx,
                &bun_ast::Log::init(),
                &source,
                json,
                &mut (),
                PackageKind::Main(root_ctx),
                Features::main(),
            );
            if result.is_err() {
                parsed = Lockfile::default();
            }
        }
        Self::new(manager, &parsed)
    }

    fn add_specifier(&mut self, declared_in: &[u8], specifier: &[u8]) {
        if let Some(path) = dependency::trim_literal(specifier).strip_prefix(b"workspace:")
            && let Some(folder) = folder_relative_to_top_level_dir(declared_in, path)
        {
            self.folders.insert(&folder);
        }
    }

    /// `folder` is compared as written, which is how the linkers open it.
    fn contains(&mut self, manifests: &mut WorkspacePackageJSONCache, folder: &[u8]) -> bool {
        let folder = match bun_core::strings::without_trailing_slash(folder) {
            b"" if folder.is_empty() => b".",
            folder => folder.strip_prefix(b"./").unwrap_or(folder),
        };
        while !self.folders.contains(folder) {
            let declared = self.folders.keys().iter().map(|folder| &folder[..]);
            let next = core::iter::once(&b"."[..])
                .chain(declared)
                .nth(self.followed);
            let Some(next) = next.map(<[u8]>::to_vec) else {
                return false;
            };
            self.followed += 1;
            let Some(manifest) = manifest(manifests, &next) else {
                continue;
            };
            let bump = bun_alloc::Arena::new();
            for group in DependencyGroup::FOUR {
                if let Some(rows) = manifest.root.get(group.prop()) {
                    rows.for_each_property(|_, _, specifier| {
                        self.add_specifier(&next, specifier.as_string(&bump).unwrap_or_default());
                    });
                }
            }
        }
        true
    }
}

pub(super) fn manifest<'a>(
    manifests: &'a mut WorkspacePackageJSONCache,
    folder: &[u8],
) -> Option<&'a MapEntry> {
    let path = join_top_level_dir(&[folder, b"package.json"])?;
    let options = GetJSONOptions {
        init_reset_store: false,
        guess_indentation: true,
    };
    let entry = manifests.get_with_path(&bun_ast::Log::init(), &path, options);
    Some(entry.unwrap().ok()?)
}

/// The lockfile's workspace packages whose folder is not declared, in ascending order.
pub(crate) fn undeclared(manager: &mut PackageManager) -> Vec<PackageID> {
    let declared = (manager.declared_workspaces.take())
        .unwrap_or_else(|| DeclaredWorkspaces::from_disk(manager));
    let declared = manager.declared_workspaces.insert(declared);
    let manifests = &mut manager.workspace_package_json_cache;
    let lockfile = &manager.lockfile;
    (lockfile.packages.items_resolution().iter_enumerated())
        .filter(|(_, resolution)| {
            matches!(
                resolution.kind(),
                ResolutionKind::Workspace(folder) if !declared.contains(manifests, lockfile.str(folder))
            )
        })
        .map(|(id, _)| id)
        .collect()
}

/// Exits if one of the `undeclared` workspaces is among `used`.
pub(crate) fn exit_if_used(
    manager: &PackageManager,
    undeclared: &[PackageID],
    mut used: impl Iterator<Item = PackageID>,
) {
    if !undeclared.is_empty()
        && let Some(id) = used.find(|id| undeclared.binary_search(id).is_ok())
    {
        exit_with_undeclared(manager, id);
    }
}

#[cold]
pub(crate) fn exit_with_undeclared(manager: &PackageManager, id: PackageID) -> ! {
    if !manager.options.log_level.is_silent() {
        let (lockfile, pkgs) = (&manager.lockfile, &manager.lockfile.packages);
        let name = escape_control_chars(lockfile.str(&pkgs.items_name()[id]));
        let folder = escape_control_chars(lockfile.str(pkgs.items_resolution()[id].workspace()));
        if (manager.summary.pruned_workspaces).contains(&pkgs.items_name_hash()[id]) {
            bun_core::pretty_errorln!(
                "<r><red>error<r><d>:<r> a package depends on workspace <b>\"{}\"<r> ({}), which is listed in bun.lock but not on disk",
                name,
                folder,
            );
            bun_core::note!(
                "a pruned checkout must keep every workspace that its remaining workspaces depend on"
            );
        } else {
            bun_core::pretty_errorln!(
                "<r><red>error<r><d>:<r> the lockfile has workspace <b>\"{}\"<r> ({}), which package.json does not declare",
                name,
                folder,
            );
            bun_core::note!("run <d>bun install<r> to update the lockfile");
        }
    }
    bun_core::Global::crash();
}
