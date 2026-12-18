//! Trees that the hoisted linker leaves alone, because a linked package brings its own `node_modules`.

use bun_core::fmt::quote;
use bun_core::strings;
use bun_paths::Path;
use bun_semver::Version;
use bun_sys::{self as sys, Dir};

use crate::dependency::Behavior;
use crate::lockfile_real::package::PackageColumns;
use crate::lockfile_real::{Lockfile, tree};
use crate::package_install::{is_link, is_registered_link, path_below};
use crate::package_installer::{RootContents, abs_node_modules_path, alias_is_safe_install_target};
use crate::package_manager_real::patch_package;
use crate::resolution::Kind;
use crate::shared_trees::SharedTrees;
use crate::{
    BuntagHashBuf, DependencyID, PackageID, PackageManager, ResolutionTag, buntaghashbuf_make,
};

struct Row {
    /// The package that it is nested in.
    owner_dir: Vec<u8>,
    dependency_id: DependencyID,
    package_id: PackageID,
}

#[derive(Default)]
pub(crate) struct Skipped {
    /// What a linked package has to provide itself.
    needed: Vec<Row>,
    /// Trees whose package is a `bun link` checkout when the install starts.
    checkouts: Vec<tree::Id>,
}

impl Skipped {
    /// Empties the install trees of `link:` packages, and the ones that repeat the root tree.
    pub(crate) fn init(lockfile: &mut Lockfile) -> Self {
        let mut skipped = Self::default();
        for id in tree::Id::range(0..lockfile.buffers.trees.len()) {
            if lockfile.tree_owner_tag(id) == Some(ResolutionTag::Symlink) {
                skipped.add(lockfile, id);
            } else if repeats_root_tree(lockfile, id) {
                clear(lockfile, id);
            }
        }
        let shared = SharedTrees::find(lockfile);
        for &id in &shared.foreign {
            skipped.add(lockfile, id);
        }
        shared.drop_rows(lockfile);
        skipped
    }

    /// Removes each link that is where a tree needs a directory, so its packages are installed again.
    pub(crate) fn remove_links(&mut self, manager: &PackageManager, root: &RootContents) {
        let lockfile = &*manager.lockfile;
        let buffers = &lockfile.buffers;
        // One that stays is reported when something has to be written behind it.
        let remove = |path: &[u8]| {
            let _ = crate::prune::remove_planted_link(&Dir::cwd(), &Path::from(path));
        };
        let remove_scope = |path: &[u8]| {
            if is_link(path)
                && crate::prune::remove_planted_link(&Dir::cwd(), &Path::from(path)).is_ok()
            {
                warn_scope_replaced(manager, path);
            }
        };
        // Otherwise a script only runs after its package is written, which replaces a linked scope.
        let trusts_more = manager.summary.added_trusted_dependencies.count() > 0
            || manager.options.do_.trust_dependencies_from_args();
        let mut folders: Vec<Option<Vec<u8>>> = vec![None; buffers.trees.len()];
        for (id, tree) in buffers.trees.iter_enumerated() {
            let path = if tree.dependencies.len == 0 {
                continue;
            } else if let Some(workspace) = workspace_dir(lockfile, id) {
                Path::from_parts(&[&workspace, b"node_modules"])
            } else if let Some(owner) = tree.owner {
                let alias = owner.folder_name(&buffers.dependencies, &buffers.string_bytes);
                let above = folders[owner.parent.index()].as_ref();
                let Some(above) = above.filter(|_| alias_is_safe_install_target(alias)) else {
                    continue;
                };
                let path = Path::from_parts(&[above, alias, b"node_modules"]);
                let is_root = lockfile.tree_owner_tag(id) == Some(ResolutionTag::Root);
                if let Some(link) = escaping_link(lockfile, id, &path) {
                    if link == parent(&path) && is_registered_link(manager, link, alias) {
                        self.checkouts.push(id);
                    } else if link.len() >= parent(&path).len() {
                        let tag = lockfile.tree_owner_tag(id);
                        if link == parent(&path)
                            && tag.is_some_and(ResolutionTag::can_enqueue_install_task)
                        {
                            warn_link_replaced(manager, link, alias);
                        }
                        remove(link);
                    } else if link.len() > above.len() {
                        remove_scope(link);
                    }
                    continue;
                }
                if !is_root {
                    remove(&path);
                }
                path
            } else if matches!(root, RootContents::Empty { .. }) {
                continue;
            } else {
                Path::from_parts(&[bun_core::top_level_dir(), b"node_modules"])
            };

            folders[id.index()] = Some(path.to_vec());
            if lockfile.is_importer_tree_id(id) && !trusts_more {
                continue;
            }
            let mut last_scope: &[u8] = b"";
            for &row in rows(lockfile, id) {
                let alias = lockfile.str(&buffers.dependencies[row].name);
                if let Some((scope, _)) = strings::split_once_char(alias, b'/')
                    && scope != last_scope
                    && alias_is_safe_install_target(alias)
                {
                    remove_scope(&Path::from_parts(&[&path, scope]));
                    last_scope = scope;
                }
            }
        }
    }

    /// For a tree whose package this install keeps. Returns true if it emptied the tree.
    pub(crate) fn add_if_checkout(&mut self, lockfile: &mut Lockfile, id: tree::Id) -> bool {
        let is_checkout = self.checkouts.contains(&id);
        if is_checkout {
            self.add(lockfile, id);
        }
        is_checkout
    }

    /// Empties the install tree `top` and the ones below it.
    #[cold]
    fn add(&mut self, lockfile: &mut Lockfile, top: tree::Id) {
        let buffers = &lockfile.buffers;
        for id in subtree(lockfile, top) {
            for &dependency_id in rows(lockfile, id) {
                let behavior = buffers.dependencies[dependency_id].behavior;
                let is_required = id == top
                    && lockfile.tree_owner_declares(id, dependency_id)
                    && !behavior.contains(Behavior::OPTIONAL);
                if let Some(package_id) = buffers.resolutions[dependency_id].get()
                    && (is_required || patch_hash(lockfile, package_id).is_some())
                    && let Some(path) = abs_node_modules_path(lockfile, &buffers.string_bytes, id)
                {
                    self.needed.push(Row {
                        owner_dir: parent(&path).to_vec(),
                        dependency_id,
                        package_id,
                    });
                }
            }
        }
        clear(lockfile, top);
    }

    /// Call this once the links exist.
    pub(crate) fn warn(&self, lockfile: &Lockfile) {
        let mut warned = false;
        for row in &self.needed {
            let alias = lockfile.str(&lockfile.buffers.dependencies[row.dependency_id].name);
            if alias_is_safe_install_target(alias)
                && let Some(owner_dir) = real_path(&row.owner_dir)
                && let Some(problem) = row.problem(lockfile, &owner_dir, alias)
            {
                bun_core::warn!(
                    "dependency {} of the linked package {} {}",
                    quote(alias),
                    quote(&owner_dir),
                    problem,
                );
                warned = true;
            }
        }
        if warned {
            bun_core::note!("a linked package's dependencies are installed from its own folder");
        }
    }
}

impl Row {
    /// What is wrong with the copy that `require(alias)` finds from `owner_dir`.
    fn problem(&self, lockfile: &Lockfile, owner_dir: &[u8], alias: &[u8]) -> Option<&'static str> {
        let dependency = &lockfile.buffers.dependencies[self.dependency_id];
        let mut dirs = core::iter::successors(Some(owner_dir), |dir| {
            bun_paths::dirname(dir).filter(|above| above.len() < dir.len())
        });
        let Some((dir, copy)) = dirs.find_map(|dir| {
            let path = Path::from_parts(&[dir, b"node_modules", alias]);
            Some((dir, Dir::open(&path.check_len().ok()?).ok()?))
        }) else {
            return (!dependency.behavior.contains(Behavior::OPTIONAL)).then_some("is missing");
        };

        let buf = lockfile.buffers.string_bytes.as_slice();
        let resolutions = lockfile.packages.items_resolution();
        let resolution = &resolutions[self.package_id];
        let matches = match resolution.kind() {
            Kind::Npm(npm) => crate::prune::installed_package_json(&copy)
                .and_then(|(_, version)| version)
                .is_some_and(|text| {
                    let found = Version::parse_utf8(&text).version.min();
                    found.eql(npm.version)
                        || (dependency.version.try_npm())
                            .is_some_and(|range| range.version.satisfies(found, buf, &text))
                }),
            // These have no version to compare, so only the project's own copy is known.
            _ => {
                real_path(bun_core::top_level_dir()).as_deref() != Some(dir)
                    || rows(lockfile, tree::Id::ROOT).iter().any(|&row| {
                        (lockfile.buffers.resolutions[row].get())
                            .is_some_and(|id| resolutions[id].eql(resolution, buf, buf))
                    })
            }
        };
        if !matches {
            return Some("has another version");
        }

        let mut tag = BuntagHashBuf::default();
        let tag = buntaghashbuf_make(&mut tag, patch_hash(lockfile, self.package_id)?);
        (!sys::exists_at(copy.fd(), &Path::from(&*tag))).then_some("is not patched")
    }
}

/// The first link in `path`, the folder of tree `id`, that leaves its project's or workspace's `node_modules`.
pub fn escaping_link<'a>(
    lockfile: &Lockfile,
    id: tree::Id,
    mut path: &'a [u8],
) -> Option<&'a [u8]> {
    let buffers = &lockfile.buffers;
    let mut links = Vec::new();
    // A `file:.` dependency is a link to the folder that has the `node_modules`.
    let mut is_below_root = false;
    for (id, tree) in tree::ancestors(buffers.trees.as_slice(), Some(id)) {
        let Some(owner) = tree.owner else { break };
        if let Some(workspace) = workspace_dir(lockfile, id) {
            let inode = |dir: &[u8]| {
                sys::stat(&Path::from(dir))
                    .ok()
                    .map(|st| (st.st_dev, st.st_ino))
            };
            let dir = parent(path);
            if dir == &workspace[..]
                || inode(dir).is_some_and(|dir| Some(dir) == inode(&workspace))
                || tree.is_unlinked_member(
                    &buffers.trees,
                    &buffers.hoisted_dependencies,
                    &buffers.dependencies,
                )
            {
                break;
            }
            if is_link(dir) {
                return Some(dir);
            }
        }
        is_below_root |= lockfile.tree_owner_tag(id) == Some(ResolutionTag::Root);
        let alias = owner.folder_name(&buffers.dependencies, &buffers.string_bytes);
        // `node_modules`, the name and the scope.
        for _ in 0..2 + strings::count_char(alias, b'/') {
            if is_link(path) {
                links.push(path);
            }
            path = parent(path);
        }
    }
    links.into_iter().rfind(|link| {
        let Some(target) = real_path(link) else {
            return true;
        };
        let is_in = |dir| real_path(dir).is_some_and(|dir| path_below(&dir, &target).is_some());
        !(is_in(path) || (is_below_root && is_in(parent(path))))
    })
}

/// The tree of a top-level `file:.` dependency is the root tree's directory.
fn repeats_root_tree(lockfile: &Lockfile, id: tree::Id) -> bool {
    lockfile.tree_owner_tag(id) == Some(ResolutionTag::Root)
        && lockfile.buffers.trees[id].parent() == Some(tree::Id::ROOT)
        && (rows(lockfile, id).iter()).all(|&row| {
            !lockfile.tree_owner_declares(id, row) || row.is_in(rows(lockfile, tree::Id::ROOT))
        })
}

pub(crate) fn workspace_dir(lockfile: &Lockfile, id: tree::Id) -> Option<Path> {
    let buffers = &lockfile.buffers;
    let package_id = buffers.resolutions[buffers.trees[id].owner?.dependency_id].get()?;
    match lockfile.packages.items_resolution()[package_id].kind() {
        Kind::Workspace(folder) => Some(Path::resolve(&[
            bun_core::top_level_dir(),
            lockfile.str(folder),
        ])),
        _ => None,
    }
}

fn patch_hash(lockfile: &Lockfile, id: PackageID) -> Option<u64> {
    let pkg = lockfile.packages.get(id.index());
    if !pkg.resolution.tag.can_enqueue_install_task() {
        return None;
    }
    let key = patch_package::string_hash(&patch_package::patch_key_of(lockfile, &pkg));
    lockfile.patched_dependencies.get(&key)?.patchfile_hash()
}

pub(crate) fn rows(lockfile: &Lockfile, id: tree::Id) -> &[DependencyID] {
    let buffers = &lockfile.buffers;
    (buffers.trees[id].dependencies).get(&buffers.hoisted_dependencies)
}

fn subtree(lockfile: &Lockfile, top: tree::Id) -> Vec<tree::Id> {
    let trees = lockfile.buffers.trees.as_slice();
    tree::Id::range(top.index()..trees.len())
        .filter(|&id| tree::ancestors(trees, Some(id)).any(|(above, _)| above == top))
        .collect()
}

fn clear(lockfile: &mut Lockfile, top: tree::Id) {
    for id in subtree(lockfile, top) {
        lockfile.buffers.trees[id].dependencies.len = 0;
    }
}

pub(crate) fn parent(path: &[u8]) -> &[u8] {
    bun_paths::dirname(path).unwrap_or_default()
}

fn real_path(dir: &[u8]) -> Option<Vec<u8>> {
    let real = sys::get_fd_path_owned(Dir::open(dir).ok()?.fd()).ok()?;
    Some(real.to_vec())
}

/// Warns if a package is about to be installed over a link to a folder of the user's.
pub(crate) fn warn_link_replaced(manager: &PackageManager, link: &[u8], alias: &[u8]) {
    if is_link(link)
        && let Some(target) = real_path(link)
        // Package managers link into a store, which is in a `node_modules`.
        && !bun_paths::components(&target).any(|folder| folder == b"node_modules")
        && !is_registered_link(manager, link, alias)
        && !(manager.lockfile.workspace_paths.values().iter())
            .any(|member| real_path(manager.lockfile.str(member)).as_ref() == Some(&target))
    {
        manager.log.add_warning_fmt(
            None,
            bun_ast::Loc::EMPTY,
            format_args!(
                "replacing the link {} to {} with the package from the lockfile",
                quote(link),
                quote(&target)
            ),
        );
    }
}

pub(crate) fn warn_scope_replaced(manager: &PackageManager, path: &[u8]) {
    manager.log.add_warning_fmt(
        None,
        bun_ast::Loc::EMPTY,
        format_args!(
            "replaced the link {} with a directory that only has the packages of this install",
            quote(path)
        ),
    );
}
