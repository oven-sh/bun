//! Links can give several trees one directory. The first of those trees owns it.

use bun_collections::StringHashMap;
use bun_paths::Path;

use crate::linked_trees::{parent, rows, workspace_dir};
use crate::lockfile_real::package::PackageColumns;
use crate::lockfile_real::{Lockfile, tree};
use crate::resolution::Kind;
use crate::{DependencyID, PackageID, ResolutionTag};

#[derive(Default)]
pub struct SharedTrees {
    /// Trees of a `file:` link to a folder that belongs to another package or tree.
    pub(crate) foreign: Vec<tree::Id>,
    dropped: Vec<(tree::Id, DependencyID)>,
}

impl SharedTrees {
    pub fn find(lockfile: &Lockfile) -> Self {
        let buffers = &lockfile.buffers;
        let name = |row: DependencyID| lockfile.str(&buffers.dependencies[row].name);
        let mut shared = Self::default();
        let mut dirs: Vec<Option<Vec<u8>>> = vec![None; buffers.trees.len()];
        let mut trees_in: StringHashMap<Vec<tree::Id>> = StringHashMap::default();
        for id in tree::Id::range(0..dirs.len()) {
            let Some(dir) = shared.dir_of(lockfile, &dirs, &trees_in, id) else {
                (shared.dropped).extend(rows(lockfile, id).iter().map(|&row| (id, row)));
                continue;
            };
            let key = fold(&dir);
            let mut earlier = trees_in.get(&key[..]).cloned().unwrap_or_default();
            if !earlier.is_empty() {
                for &row in rows(lockfile, id) {
                    let alias = fold(name(row));
                    let taken = (earlier.iter().flat_map(|&tree| rows(lockfile, tree)))
                        .find(|&&other| fold(name(other)) == alias);
                    if taken.is_some_and(|&other| {
                        buffers.resolutions[other] != buffers.resolutions[row]
                            || shipped_folder(lockfile, id, row).is_some()
                    }) {
                        shared.dropped.push((id, row));
                    }
                }
            }
            if !rows(lockfile, id).is_empty() {
                earlier.push(id);
                trees_in.put(&key, earlier);
            }
            dirs[id.index()] = Some(dir);
        }
        shared
    }

    /// Returns true if `row` of tree `id` is not installed.
    pub fn drops(&self, id: tree::Id, row: DependencyID) -> bool {
        self.dropped.contains(&(id, row))
    }

    pub(crate) fn drop_rows(&self, lockfile: &mut Lockfile) {
        for &(id, row) in &self.dropped {
            if let Some(at) = rows(lockfile, id).iter().position(|&other| other == row) {
                let buffers = &mut lockfile.buffers;
                let list = &mut buffers.trees[id].dependencies;
                buffers.hoisted_dependencies[list.begin() as usize + at..list.end() as usize]
                    .rotate_left(1);
                list.len -= 1;
            }
        }
    }

    /// The tree's `node_modules`, with the installer's links resolved. `None` if it has none.
    fn dir_of(
        &mut self,
        lockfile: &Lockfile,
        dirs: &[Option<Vec<u8>>],
        trees_in: &StringHashMap<Vec<tree::Id>>,
        id: tree::Id,
    ) -> Option<Vec<u8>> {
        let buffers = &lockfile.buffers;
        let in_package = |dir: &[u8]| Some(Path::resolve(&[dir, b"node_modules"]).to_vec());
        let Some(owner) = buffers.trees[id].owner else {
            return in_package(bun_core::top_level_dir());
        };
        let above = dirs.get(owner.parent.index())?.as_ref()?;
        if self.drops(owner.parent, owner.dependency_id) {
            return None;
        }
        if let Some(workspace) = workspace_dir(lockfile, id) {
            return in_package(&workspace);
        }
        if lockfile.tree_owner_tag(id) == Some(ResolutionTag::Root) {
            return Some(above.clone());
        }
        let Some(folder) = shipped_folder(lockfile, owner.parent, owner.dependency_id) else {
            let alias = owner.folder_name(&buffers.dependencies, &buffers.string_bytes);
            return in_package(&Path::from_parts(&[above, alias]));
        };

        let target = Path::resolve(&[parent(above), folder]);
        let is_inside = |path: &[u8]| {
            bun_paths::strip_prefix(path, parent(above)).is_some_and(|inside| {
                !inside.is_empty()
                    && !bun_paths::components(inside)
                        .any(|part| part.eq_ignore_ascii_case(b"node_modules"))
            })
        };
        let may_hold_target = |&row: &DependencyID| {
            let installed =
                Path::from_parts(&[above, lockfile.str(&buffers.dependencies[row].name)]);
            buffers.resolutions[row].get() == Some(PackageID::ROOT)
                || bun_paths::strip_prefix(&fold(&target), &fold(&installed)).is_some()
        };
        // A migrated lockfile has the folder's path from the project.
        let is_part = is_inside(&target)
            || (is_inside(&Path::resolve(&[bun_core::top_level_dir(), folder]))
                && !(trees_in.get(&fold(above)[..])?.iter())
                    .flat_map(|&tree| rows(lockfile, tree))
                    .any(may_hold_target));
        let dir = in_package(&target)?;
        if !is_part || trees_in.contains_key(&fold(&dir)[..]) {
            self.foreign.push(id);
            return None;
        }
        Some(dir)
    }
}

/// The path of `row`, if tree `id` installs it as a link to a folder of the tree's package.
fn shipped_folder(lockfile: &Lockfile, id: tree::Id, row: DependencyID) -> Option<&[u8]> {
    let package_id = lockfile.buffers.resolutions[row].get()?;
    let Kind::Folder(folder) = lockfile.packages.items_resolution()[package_id].kind() else {
        return None;
    };
    let folder = lockfile.str(folder);
    let is_copied = folder == b"."
        || lockfile.is_workspace_tree_id(id)
        || lockfile.is_folder_tree_id(id)
        || lockfile.is_overridden_dependency(row);
    (!is_copied).then_some(folder)
}

fn fold(name: &[u8]) -> Vec<u8> {
    if cfg!(any(windows, target_os = "macos")) {
        name.to_ascii_lowercase()
    } else {
        name.to_vec()
    }
}
