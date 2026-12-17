use bun_sort::SortByNumber;
use core::fmt::Write as _;
use core::marker::ConstParamTy;
use core::mem::MaybeUninit;

use bun_collections::{ArrayHashMap, IdSet, IdSlice, IdVec, MultiArrayList, index_sort};
use bun_core::ZStr;
use bun_core::fmt::PathSep;
use bun_core::{Output, UnwrapOrOom as _};
use bun_paths::{MAX_PATH_BYTES, Path, to_portable_in_place};

use crate::lockfile::package::PackageColumns as _;
use crate::lockfile::{
    DepSorter, DependencyIDList, DependencyIDSlice, Lockfile, ResolutionSlice, bun_lock,
    pruned_workspaces, reachable,
};
use crate::package_manager::{PackageManager, WorkspaceFilter};
use crate::{Dependency, DependencyID, OptionalPackageID, PackageID, PackageNameHash, Resolution};

// ──────────────────────────────────────────────────────────────────────────
// Tree
// ──────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy)]
pub struct Tree {
    /// `None` for the `node_modules` of the project.
    pub(crate) owner: Option<Owner>,
    pub(crate) dependencies: DependencyIDSlice,
}

/// The package whose `node_modules` a tree is.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct Owner {
    /// The tree that the package is placed in.
    pub(crate) parent: Id,

    // Should not be used for anything other than name
    // through `folder_name()`. There is no guarantee a dependency
    // id chosen for a tree node is the same behavior or has the
    // same version literal for packages hoisted.
    pub(crate) dependency_id: DependencyID,
}

bun_collections::define_id! {
    /// A row of `Buffers::trees`: one `node_modules` folder.
    pub struct Id;
}
impl Id {
    pub const ROOT: Self = Self::new(0);
}

pub type List = IdVec<Id, Tree>;

/// A tree in `bun.lockb`.
#[repr(C)]
#[derive(Clone, Copy)]
pub(crate) struct External {
    pub(crate) id: u32,
    pub(crate) dependency_id: u32,
    pub(crate) parent: u32,
    pub(crate) dependencies: DependencyIDSlice,
}
bun_core::impl_pod!(External);
const _: () = assert!(size_of::<External>() == 20);

impl External {
    pub(crate) const NONE: u32 = u32::MAX;
    /// The `dependency_id` of the root.
    pub(crate) const ROOT_DEPENDENCY: u32 = u32::MAX - 1;

    pub(crate) fn new(id: Id, tree: &Tree) -> Self {
        let (dependency_id, parent) = match tree.owner {
            None => (Self::ROOT_DEPENDENCY, Self::NONE),
            Some(owner) => (owner.dependency_id.get(), owner.parent.get()),
        };
        Self {
            id: id.get(),
            dependency_id,
            parent,
            dependencies: tree.dependencies,
        }
    }

    /// `None` if `position` is not where the tree says it is.
    pub(crate) fn tree_at(self, position: usize) -> Option<Tree> {
        (self.id as usize == position).then_some(Tree {
            owner: (self.parent != Self::NONE).then_some(Owner {
                parent: Id::new(self.parent),
                dependency_id: DependencyID::new(self.dependency_id),
            }),
            dependencies: self.dependencies,
        })
    }
}

/// The tree `id` and the trees that it is nested in, nearest first.
pub(crate) fn ancestors(
    trees: &IdSlice<Id, Tree>,
    id: Option<Id>,
) -> impl core::iter::Iterator<Item = (Id, &Tree)> {
    let with_tree = |id: Id| Some((id, trees.get(id)?));
    core::iter::successors(id.and_then(with_tree), move |(_, tree)| {
        with_tree(tree.parent()?)
    })
}

// max number of node_modules folders
const MAX_DEPTH: usize = MAX_PATH_BYTES / b"node_modules".len();

/// Parent-id stack for [`relative_path_and_depth`] (32 KB on Windows, so not zeroed).
pub(crate) type DepthBuf = [MaybeUninit<Id>; MAX_DEPTH];

#[inline]
pub(crate) fn depth_buf_uninit() -> DepthBuf {
    [const { MaybeUninit::uninit() }; MAX_DEPTH]
}

impl Owner {
    pub(crate) fn folder_name<'b>(
        self,
        deps: &'b IdSlice<DependencyID, Dependency>,
        buf: &'b [u8],
    ) -> &'b [u8] {
        deps[self.dependency_id].name.slice(buf)
    }
}

impl Tree {
    pub(crate) fn parent(&self) -> Option<Id> {
        self.owner.map(|owner| owner.parent)
    }

    /// Returns true if this tree belongs to a workspace that has no symlink in the root
    /// `node_modules`, because `hoist_dependency` gave its name to one of the root's dependencies.
    pub(crate) fn is_unlinked_member(
        &self,
        trees: &IdSlice<Id, Tree>,
        hoisted_dependencies: &[DependencyID],
        deps: &IdSlice<DependencyID, Dependency>,
    ) -> bool {
        self.unlinked_member_folder(trees, hoisted_dependencies, deps)
            .is_some()
    }

    fn unlinked_member_folder<'d>(
        &self,
        trees: &IdSlice<Id, Tree>,
        hoisted_dependencies: &[DependencyID],
        deps: &'d IdSlice<DependencyID, Dependency>,
    ) -> Option<&'d bun_semver::String> {
        let owner = self.owner?;
        let dep = deps.get(owner.dependency_id)?;
        match &dep.version.value {
            crate::dependency::Value::Workspace(folder)
                if dep.behavior.is_workspace()
                    && !(owner.dependency_id)
                        .is_in(trees[owner.parent].dependencies.get(hoisted_dependencies)) =>
            {
                Some(folder)
            }
            _ => None,
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// HoistDependencyResult
// ──────────────────────────────────────────────────────────────────────────

enum HoistDependencyResult {
    DependencyLoop,
    Hoisted,
    /// `Filter` only: the same package lists this name in another dependency group, which resolves
    /// to a different package and already has the name's row in tree `id`.
    Contested {
        id: Id,
        pkg_id: PackageID,
    },
    Resolve(PackageID),
    ResolveReplace {
        id: Id,
        dep_id: DependencyID,
        pkg_id: PackageID,
    },
    ResolveLater,
    /// `Hoisted`, plus the optional peer's slot now points at the version it deduplicated onto.
    Rebind(PackageID),
    /// Like `Hoisted`, but the required peer was deduplicated onto this package instead of the one
    /// it resolves to.
    Served(PackageID),
    Placement {
        id: Id,
        bundled: bool,
    },
}

#[derive(thiserror::Error, Debug, strum::IntoStaticStr)]
pub enum SubtreeError {
    #[error("OutOfMemory")]
    OutOfMemory,
}

bun_core::oom_from_alloc!(SubtreeError);

// ──────────────────────────────────────────────────────────────────────────
// Iterator
// ──────────────────────────────────────────────────────────────────────────

#[derive(ConstParamTy, PartialEq, Eq, Clone, Copy)]
pub enum IteratorPathStyle {
    /// `relative_path` will have the form `node_modules/jquery/node_modules/zod`.
    /// Path separators are platform.
    NodeModules,
    /// `relative_path` will have the form `jquery/zod`. Path separators are always
    /// posix separators.
    PkgPath,
}

pub struct Iterator<'a, const PATH_STYLE: IteratorPathStyle> {
    pub(crate) tree_id: Id,
    path: Path,

    trees: &'a IdSlice<Id, Tree>,
    hoisted_dependencies: &'a [DependencyID],
    dependencies: &'a IdSlice<DependencyID, Dependency>,
    string_bytes: &'a [u8],

    pub(crate) depth_stack: DepthBuf,
}

pub struct IteratorNext<'a> {
    pub relative_path: &'a ZStr,
    pub dependencies: &'a [DependencyID],
    pub tree_id: Id,

    /// depth of the node_modules folder in the tree
    ///
    /// ```text
    ///     0 (./node_modules)
    ///    / \
    ///   1   1
    ///  /
    /// 2
    /// ```
    pub depth: usize,
}

impl<'a, const PATH_STYLE: IteratorPathStyle> Iterator<'a, PATH_STYLE> {
    pub fn init(lockfile: &'a Lockfile) -> Self {
        Self::from_slices(
            lockfile.buffers.trees.as_slice(),
            lockfile.buffers.hoisted_dependencies.as_slice(),
            lockfile.buffers.dependencies.as_slice(),
            lockfile.buffers.string_bytes.as_slice(),
        )
    }

    /// Construct from raw buffer slices. Used by `bun.lock.rs` so the iterator
    /// borrows only `buffers.{trees,hoisted_dependencies,dependencies,string_bytes}`,
    /// leaving the rest of `Lockfile` available for disjoint mutation while
    /// iterating.
    pub(crate) fn from_slices(
        trees: &'a IdSlice<Id, Tree>,
        hoisted_dependencies: &'a [DependencyID],
        dependencies: &'a IdSlice<DependencyID, Dependency>,
        string_bytes: &'a [u8],
    ) -> Self {
        Self {
            tree_id: Id::ROOT,
            trees,
            hoisted_dependencies,
            dependencies,
            string_bytes,
            path: Path::new(),
            depth_stack: depth_buf_uninit(),
        }
    }

    pub(crate) fn reset(&mut self) {
        self.tree_id = Id::ROOT;
    }

    pub fn next(&mut self) -> Option<IteratorNext<'_>> {
        let trees = self.trees;

        if !trees.has(self.tree_id) {
            return None;
        }

        while trees[self.tree_id].dependencies.len == 0 {
            self.tree_id = Id::new(self.tree_id.get() + 1);
            if !trees.has(self.tree_id) {
                return None;
            }
        }

        let current_tree_id = self.tree_id;
        let tree = trees[current_tree_id];
        let tree_dependencies = tree.dependencies.get(self.hoisted_dependencies);

        let (relative_path, depth) = relative_path_and_depth::<PATH_STYLE>(
            trees,
            self.hoisted_dependencies,
            self.dependencies,
            self.string_bytes,
            current_tree_id,
            &mut self.path,
            &mut self.depth_stack,
        );

        self.tree_id = Id::new(self.tree_id.get() + 1);

        Some(IteratorNext {
            relative_path,
            dependencies: tree_dependencies,
            tree_id: current_tree_id,
            depth,
        })
    }
}

/// Returns relative path and the depth of the tree
pub(crate) fn relative_path_and_depth<'b, const PATH_STYLE: IteratorPathStyle>(
    trees: &IdSlice<Id, Tree>,
    hoisted_dependencies: &[DependencyID],
    dependencies: &IdSlice<DependencyID, Dependency>,
    string_buf: &[u8],
    tree_id: Id,
    path: &'b mut Path,
    depth_buf: &mut DepthBuf,
) -> (&'b ZStr, usize) {
    let mut depth: usize = 0;

    path.clear();
    if PATH_STYLE == IteratorPathStyle::NodeModules {
        path.set(b"node_modules");
    }

    if tree_id != Id::ROOT {
        let buf = string_buf;
        let mut ids = bun_core::vec::BorrowedBuf::from(&mut depth_buf[..]);

        let mut id = tree_id;
        while let Some(parent) = trees[id].parent() {
            if ids.len() == ids.capacity() {
                return (path, 0);
            }
            ids.unfilled().append(&[id]);
            id = parent;
        }

        depth = ids.len();
        for (i, &id) in ids.filled().iter().rev().enumerate() {
            let tree = &trees[id];
            let Some(owner) = tree.owner else {
                continue;
            };
            if PATH_STYLE == IteratorPathStyle::NodeModules {
                path.push_trailing_sep();
            } else if i != 0 {
                path.extend_from_slice(b"/");
            }

            let mut name = owner.folder_name(dependencies, buf);
            let mut is_workspace_path = false;
            // The tree of an unlinked workspace package is a child of the root tree, so this is the
            // first component. The path starts at the package's own folder, or `./` in bun.lock.
            if let Some(folder) =
                tree.unlinked_member_folder(trees, hoisted_dependencies, dependencies)
            {
                if PATH_STYLE == IteratorPathStyle::PkgPath {
                    path.set(b"./");
                } else {
                    name = folder.slice(buf);
                    // A workspace can be outside the project, e.g. `../shared`.
                    is_workspace_path = true;
                }
            }
            if !is_workspace_path && !crate::dependency::is_safe_install_folder_name(name) {
                Output::err_generic(
                    "Lockfile is malformed (dependency name \"{}\" is not a valid folder name)",
                    (bun_core::fmt::for_terminal(bstr::BStr::new(name)),),
                );
                bun_core::Global::crash();
            }
            if is_workspace_path {
                path.clear();
                path.push(name);
                // Keeps the `/` that it has in the lockfile.
                to_portable_in_place(path.as_mut_slice());
            } else {
                path.extend_from_slice(name);
            }
            if PATH_STYLE == IteratorPathStyle::NodeModules {
                path.push(b"node_modules");
            }
            if path.len() >= MAX_PATH_BYTES {
                Output::err_generic("Lockfile is malformed (dependency path is too long)", ());
                bun_core::Global::crash();
            }
        }
    }

    (path, depth)
}

// ──────────────────────────────────────────────────────────────────────────
// Builder
// ──────────────────────────────────────────────────────────────────────────

#[derive(ConstParamTy, PartialEq, Eq, Clone, Copy)]
pub enum BuilderMethod {
    /// Hoist, but include every dependency so it's resolvable if configuration
    /// changes. For saving to disk.
    Resolvable,

    /// For installing. Every dependency is hoisted first, so where a package is installed does not
    /// depend on this install's options. Then `keep_linked_rows` drops what this install skips.
    Filter,
}

/// Where the `Filter` tree places the remaining packages when an install skips some dependencies.
#[derive(PartialEq, Eq, Clone, Copy)]
pub(crate) enum Layout {
    /// Every package is placed where bun.lock has it.
    Locked,
    /// As Bun 1.4.3 and earlier did: skipped dependencies are not placed at all, so other packages
    /// hoist higher. See `prune::remove_copies_of_the_older_layout`.
    Older,
}

/// What tells the dependencies that an install skips.
#[derive(Clone, Copy)]
pub(crate) struct InstallFilter<'a> {
    pub(crate) manager: &'a PackageManager,
    pub(crate) workspace_filters: &'a [WorkspaceFilter],
    pub(crate) install_root_dependencies: bool,
    pub(crate) packages_to_install: Option<&'a [PackageID]>,
}

/// The results of `Lockfile::hoist` other than the trees.
pub(crate) struct Hoisted {
    /// See `Builder::late_bound_peer`.
    pub(crate) late_bound_peer: bool,
    /// See `Builder::places`.
    pub(crate) places: Vec<(u64, OptionalPackageID)>,
}

/// Returns a key for each tree's `node_modules` folder: the `place_key` of the package that owns
/// the folder. Two hoists give the same folder the same key, even when its tree id differs.
pub(crate) fn folder_keys(
    trees: &IdSlice<Id, Tree>,
    dependencies: &IdSlice<DependencyID, Dependency>,
) -> IdVec<Id, u64> {
    let mut keys: IdVec<Id, u64> = IdVec::with_capacity(trees.len());
    for tree in trees {
        // A tree always comes after its parent, so the parent's key is already in `keys`.
        keys.push(tree.owner.map_or(0, |owner| {
            place_key(
                keys[owner.parent],
                dependencies[owner.dependency_id].name_hash,
            )
        }));
    }
    keys
}

pub(crate) fn place_key(folder_key: u64, name_hash: PackageNameHash) -> u64 {
    (folder_key.rotate_left(5) ^ name_hash).wrapping_mul(0x9E37_79B9_7F4A_7C15)
}

fn places_of(
    trees: &IdSlice<Id, Tree>,
    rows: &IdSlice<Id, DependencyIDList>,
    dependencies: &IdSlice<DependencyID, Dependency>,
    resolutions: &IdSlice<DependencyID, OptionalPackageID>,
) -> Vec<(u64, OptionalPackageID)> {
    let folders = folder_keys(trees, dependencies);
    let mut places = Vec::with_capacity(rows.iter().map(Vec::len).sum());
    for (&folder, rows) in folders.iter().zip(rows) {
        places.extend(rows.iter().map(|&row| {
            let name_hash = dependencies[row].name_hash;
            (place_key(folder, name_hash), resolutions[row])
        }));
    }
    places
}

// `filter`: only for `METHOD == .Filter`.
pub struct Builder<'a, const METHOD: BuilderMethod> {
    pub(crate) list: MultiArrayList<BuilderEntry>,
    pub(crate) resolutions: &'a mut IdSlice<DependencyID, OptionalPackageID>,
    pub(crate) dependencies: &'a IdSlice<DependencyID, Dependency>,
    pub(crate) resolution_lists: &'a IdSlice<PackageID, ResolutionSlice>,
    pub(crate) queue: TreeFiller,
    pub(crate) log: &'a bun_ast::Log,
    /// `buffers.resolutions` is empty or stale, also through `filter.manager`: read `resolutions`.
    pub(crate) lockfile: &'a Lockfile,
    // Unresolved peers that might resolve later. if they do we will want to assign
    // builder.resolutions[peer.dep_id] to the resolved pkg_id. A dependency ID set is used because there
    // can be multiple instances of the same package in the tree, so the same unresolved dependency ID
    // could be visited multiple times before it's resolved.
    pub(crate) pending_peers: ArrayHashMap<PackageNameHash, ArrayHashMap<DependencyID, ()>>,
    /// This pass changed what a peer resolves to, and a pass that starts from the new resolution
    /// could place a package somewhere else. `Lockfile::resolve` hoists again while this is set.
    pub(crate) late_bound_peer: bool,
    /// This pass placed a bundled dependency. From then on, `hoist_root_resolves_elsewhere` may
    /// read the dependencies of packages that this pass has not walked yet.
    pub(crate) bundle_placed: bool,
    /// The packages whose dependencies this pass has walked. A package is walked again for every
    /// tree it is placed in.
    pub(crate) walked: IdSet<PackageID>,
    /// Peers that `bind_peer` resolved by version, each with the different package that its
    /// dependent finds from the first tree it is placed in. See `bind_served_peers`.
    pub(crate) served: Vec<(DependencyID, PackageID)>,
    pub(crate) filter: Option<InstallFilter<'a>>,
    pub(crate) sort_buf: Vec<DependencyID>,
    /// Workspace package ids that are hoisting barriers (self-contained node_modules).
    pub(crate) self_contained: Vec<PackageID>,
    pub(crate) peer_probes: PeerProbes,
    /// The first row of each name in each tree, which is what `hoist_dependency` looks for.
    pub(crate) placed: Placed,
    /// A later dependency replaced a row, so a row no longer tells which dependency placed it.
    pub(crate) replaced_row: bool,
    /// `Filter` tree rows for packages that ship inside a tarball. They're placed like in the saved
    /// tree, and `clean` drops them afterwards.
    pub(crate) shipped_rows: bun_collections::HashMap<(Id, DependencyID), ()>,
    /// True if the folder that `process_subtree` is filling is one of `shipped_rows`.
    pub(crate) in_shipped_folder: bool,
    /// `Filter` only: the `(tree, name)` places where two dependency groups of one package resolve
    /// the name to different packages. Which one is installed depends on what the install skips.
    pub(crate) contested: bun_collections::HashMap<(Id, PackageNameHash), ()>,
    /// The dependencies that did not get the row at a contested place. Each still gets one tree of
    /// its own below that place, as a placed row does.
    pub(crate) contested_rows: bun_collections::HashMap<(Id, DependencyID), ()>,
    /// `Filter` only: the rows this install keeps, each mapped to the dependency id that `clean`
    /// writes in its place for the installer to read. `None` keeps every row as it is.
    pub(crate) kept: Option<RowMap<DependencyID>>,
    pub(crate) layout: Layout,
    /// The `place_key` of every row, with the package placed there. Left empty when `Layout::Older`
    /// would place every row that this install keeps exactly where it is now.
    pub(crate) places: Vec<(u64, OptionalPackageID)>,
    pub(crate) linked: reachable::Linked,
}

/// The peers of the package that's being hoisted. Each one comes with whether the package loads an
/// in-range copy from the highest folder checked so far, and with the copy that its owner uses.
///
/// An optional peer is only listed if the owner provides it. The bit sets cache which packages have
/// peers, and which packages a regular dependency resolves to.
#[derive(Default)]
pub(crate) struct PeerProbes(
    Vec<(DependencyID, bool, OwnerCopy)>,
    Option<IdSet<PackageID>>,
    Option<IdSet<PackageID>>,
);

/// The copy of a peer that the owner of the package uses too.
#[derive(Clone, Copy)]
enum OwnerCopy {
    /// The owner doesn't use the peer, or it only has a peer dependency on the package.
    None,
    /// The owner has the same peer dependency, so it uses the first copy above it.
    FirstAbove,
    /// The owner depends on this copy.
    Package(PackageID),
}

impl PeerProbes {
    /// `package_id` is about to be hoisted out of the package with `owner_deps`.
    fn begin(
        &mut self,
        lockfile: &Lockfile,
        deps: &IdSlice<DependencyID, Dependency>,
        resolutions: &IdSlice<DependencyID, OptionalPackageID>,
        owner_deps: ResolutionSlice,
        package_id: OptionalPackageID,
        is_for_peer: bool,
    ) {
        self.0.clear();
        let Some(package_id) = package_id.get() else {
            return;
        };

        let is_probed = |peer: &Dependency| {
            peer.behavior.is_peer() && peer.version.tag() == crate::dependency::VersionTag::Npm
        };
        let with_peers = self.1.get_or_insert_with(|| {
            let lists = lockfile.packages.items_resolutions();
            let mut set = IdSet::init_empty(lists.len()).unwrap_or_oom();
            for (id, list) in lists.iter_enumerated() {
                if list.ids().any(|dep_id| is_probed(&deps[dep_id])) {
                    set.set(id);
                }
            }
            set
        });
        if !with_peers.is_set(package_id) {
            return;
        }

        let pkg_resolutions = lockfile.packages.items_resolution();
        // Installed as a link, so a nested copy would resolve the same peers as the root copy.
        if matches!(
            pkg_resolutions[package_id].tag,
            crate::resolution::Tag::Workspace | crate::resolution::Tag::Symlink
        ) {
            return;
        }

        let buf = lockfile.buffers.string_bytes.as_slice();
        let pkg_deps = lockfile.packages.items_resolutions()[package_id];

        for peer_dep_id in pkg_deps.ids() {
            let peer = &deps[peer_dep_id];
            if !is_probed(peer) {
                continue;
            }

            // A regular dependency on the same name is what gets installed next to the package.
            if pkg_deps.ids().any(|dep_id| {
                let dep = &deps[dep_id];
                dep.name_hash == peer.name_hash && !dep.behavior.is_peer()
            }) {
                continue;
            }

            // The owner's own copy of the peer, if any, is the one the package finds from here.
            let owner_copy = owner_deps
                .ids()
                .filter(|&dep_id| {
                    let dep = &deps[dep_id];
                    dep.name_hash == peer.name_hash && !dep.behavior.is_peer()
                })
                .find_map(|dep_id| resolutions[dep_id].get());
            let is_listed = match owner_copy {
                Some(id) => {
                    pkg_resolutions[id].satisfies_dependency_version(&peer.version, buf, buf)
                }
                None => !peer.behavior.is_optional_peer(),
            };
            if is_listed {
                let has_same_peer = || {
                    owner_deps.ids().any(|dep_id| {
                        let dep = &deps[dep_id];
                        dep.name_hash == peer.name_hash && !dep.behavior.is_optional_peer()
                    })
                };
                let used_by_owner = match owner_copy {
                    _ if is_for_peer => OwnerCopy::None,
                    Some(copy) => OwnerCopy::Package(copy),
                    None if has_same_peer() => OwnerCopy::FirstAbove,
                    None => OwnerCopy::None,
                };
                self.0
                    .push((peer_dep_id, owner_copy.is_some(), used_by_owner));
            }
        }
    }

    /// Returns true if the package must not be hoisted into tree `tree_id`, because it would stop
    /// loading the copy of a peer that it loads now. That's the case if the tree has:
    /// - an out-of-range version of a required peer, or
    /// - a different version than the package's owner uses, which was only installed for another
    ///   package's peer dependency. Adding an unrelated package to a project must not split a
    ///   plugin from its host. This doesn't apply to a package that's hoisted for a peer
    ///   dependency. As in pnpm, it belongs to the project.
    fn is_hidden_by(
        &mut self,
        lockfile: &Lockfile,
        deps: &IdSlice<DependencyID, Dependency>,
        resolutions: &IdSlice<DependencyID, OptionalPackageID>,
        placed: &Placed,
        tree_id: Id,
    ) -> bool {
        let pkg_resolutions = lockfile.packages.items_resolution();
        let buf = lockfile.buffers.string_bytes.as_slice();

        let mut i = 0;
        while i < self.0.len() {
            let (peer_dep_id, provided, owner_copy) = self.0[i];
            let peer = &deps[peer_dep_id];
            let Some(held) = placed
                .get(&(tree_id, peer.name_hash))
                .and_then(|&row| resolutions[row].get())
            else {
                i += 1;
                continue;
            };
            let is_optional = peer.behavior.is_optional_peer();
            if pkg_resolutions[held].satisfies_dependency_version(&peer.version, buf, buf) {
                match owner_copy {
                    OwnerCopy::Package(copy) if copy != held => {
                        if !(self.2)
                            .get_or_insert_with(|| regular_targets(lockfile, deps, resolutions))
                            .is_set(held)
                        {
                            return true;
                        }
                        self.0[i].2 = OwnerCopy::None;
                    }
                    OwnerCopy::FirstAbove => self.0[i].2 = OwnerCopy::Package(held),
                    _ => {}
                }
                self.0[i].1 |= !is_optional;
                i += 1;
            } else if provided && !is_optional {
                return true;
            } else {
                // Out of range wherever the package ends up.
                self.0.swap_remove(i);
            }
        }

        false
    }
}

/// Returns the packages that a dependency other than a peer dependency resolves to.
fn regular_targets(
    lockfile: &Lockfile,
    deps: &IdSlice<DependencyID, Dependency>,
    resolutions: &IdSlice<DependencyID, OptionalPackageID>,
) -> IdSet<PackageID> {
    let mut set = IdSet::init_empty(lockfile.packages.len()).unwrap_or_oom();
    for (dep, &id) in deps.iter().zip(resolutions) {
        if !dep.behavior.is_peer()
            && let Some(id) = id.get()
        {
            set.set(id);
        }
    }
    set
}

pub struct BuilderEntry {
    pub tree: Tree,
    pub dependencies: DependencyIDList,
}

bun_collections::multi_array_columns! {
    pub(crate) trait BuilderEntryColumns for BuilderEntry, by Id {
        tree: Tree,
        dependencies: DependencyIDList,
    }
}

pub(crate) struct CleanResult {
    pub trees: List,
    pub dep_ids: Vec<DependencyID>,
}

/// Returns `Some(n)` if two identical rounds of `n` trees end at `next.parent`, which means a
/// third round would nest forever.
fn repeating_period(list: &MultiArrayList<BuilderEntry>, next: Owner) -> Option<usize> {
    let trees = list.items_tree();
    let entries = list.items_dependencies();
    let dependency_of = |tree: &Tree| tree.owner.map(|owner| owner.dependency_id);

    let mut period: usize = 1;
    let mut round_start = next.parent;
    while let Some(owner) = trees[round_start].owner {
        if owner.dependency_id == next.dependency_id {
            let same = (ancestors(trees, Some(next.parent)))
                .zip(ancestors(trees, Some(owner.parent)))
                .take(period)
                .take_while(|&((lower_id, lower), (upper_id, upper))| {
                    dependency_of(lower) == dependency_of(upper)
                        && DependencyID::numbers(&entries[upper_id])
                            .starts_with(DependencyID::numbers(&entries[lower_id]))
                })
                .count();
            if same == period {
                return Some(period);
            }
        }
        round_start = owner.parent;
        period += 1;
    }

    None
}

/// Runs once everything is placed. Resolves each peer in `Builder::served` to the package recorded
/// with it, unless the peer itself is a row in some tree.
pub(crate) fn bind_served_peers(
    served: &mut Vec<(DependencyID, PackageID)>,
    list: &MultiArrayList<BuilderEntry>,
    dependencies: &IdSlice<DependencyID, Dependency>,
    resolutions: &mut IdSlice<DependencyID, OptionalPackageID>,
) {
    if served.is_empty() {
        return;
    }
    let rows = list.items_dependencies().iter().flatten().copied();
    let mut placed: Vec<DependencyID> = rows
        .filter(|&row| dependencies[row].behavior.is_peer())
        .collect();
    placed.sort_numbers();
    served.retain(|&(dep_id, _)| placed.binary_search(&dep_id).is_err());
    for (dep_id, pkg_id) in served.drain(..) {
        resolutions[dep_id] = pkg_id.into();
    }
}

impl<'a, const METHOD: BuilderMethod> Builder<'a, METHOD> {
    fn bind_pending_peers(&mut self, name_hash: PackageNameHash, pkg_id: PackageID) {
        if let Some((_, peers)) = self.pending_peers.fetch_swap_remove(&name_hash) {
            for &dep_id in peers.keys() {
                self.resolutions[dep_id] = pkg_id.into();
            }
        }
    }

    fn buf(&self) -> &[u8] {
        self.lockfile.buffers.string_bytes.as_slice()
    }

    /// The package that loading `bun.lock` first resolves a peer to, going by its version range.
    /// `None` means the dependency keeps the package it resolves to now.
    #[inline]
    fn peer_by_version(&self, dep_id: DependencyID) -> Option<PackageID> {
        let lockfile = self.lockfile;
        bun_lock::resolve_peer_dep_version_based(
            &self.dependencies[dep_id],
            &lockfile.catalogs,
            &lockfile.package_index,
            &lockfile.overrides,
            lockfile.packages.items_resolution(),
            lockfile.buffers.string_bytes.as_slice(),
            |_| true,
        )
    }

    /// Resolves a peer to `peer_by_version` before it is placed, so that every hoist of the same
    /// packages starts from the same resolution. Returns whether `peer_by_version` found a package.
    #[inline]
    fn bind_peer(&mut self, dep_id: DependencyID) -> bool {
        if !self.dependencies[dep_id].behavior.is_peer() {
            return false;
        }
        let bound = self.peer_by_version(dep_id);
        if let Some(pkg_id) = bound {
            self.resolutions[dep_id] = pkg_id.into();
        }
        bound.is_some()
    }

    #[cold]
    fn crash_on_endless_nesting(&self, next: Owner, period: usize) -> ! {
        let lockfile = self.lockfile;
        let buf = self.buf();
        let pkg_names = lockfile.packages.items_name();
        let pkg_resolutions = lockfile.packages.items_resolution();
        let trees = self.list.items_tree();

        let mut round = vec![next.dependency_id];
        round.extend(
            (ancestors(trees, Some(next.parent)).take(period))
                .filter_map(|(_, tree)| Some(tree.owner?.dependency_id)),
        );

        let mut cycle = String::new();
        for &dep_id in round.iter().rev() {
            let Some(pkg_id) = self.resolutions[dep_id].get() else {
                continue;
            };
            let separator = if cycle.is_empty() { "" } else { " > " };
            let _ = write!(
                cycle,
                "{}{}@{}",
                separator,
                pkg_names[pkg_id].fmt(buf),
                pkg_resolutions[pkg_id].fmt(buf, PathSep::Posix),
            );
        }

        Output::err_generic(
            "cannot install dependency cycle into node_modules: {}",
            (bun_core::fmt::for_terminal(bstr::BStr::new(&cycle)),),
        );
        bun_core::note!(
            "each needs a nested copy of the next, forever. Pin one to a single version with \"overrides\" in package.json"
        );
        bun_core::Global::crash();
    }

    /// Returns `None` without a `filter`: there is no install, so no dependency is skipped.
    fn linked_rows(&mut self) -> Option<LinkedRows<'_>> {
        Some(LinkedRows {
            filter: self.filter?,
            lockfile: self.lockfile,
            trees: self.list.items_tree(),
            dependencies: self.dependencies,
            resolutions: &*self.resolutions,
            resolution_lists: self.resolution_lists,
            placed: &self.placed,
            replaced_row: self.replaced_row,
            shipped_rows: &self.shipped_rows,
            contested: &self.contested,
            linked: &mut self.linked,
        })
    }

    /// Computes `kept`, and also `places` if the older layout could differ from this one.
    pub(crate) fn keep_linked_rows(&mut self) {
        if self.layout == Layout::Older {
            return;
        }
        let Some(mut rows) = self.linked_rows() else {
            return;
        };
        let (kept, older_layout_can_differ) = rows.walk();
        self.kept = kept;
        if older_layout_can_differ {
            self.places = places_of(
                self.list.items_tree(),
                self.list.items_dependencies(),
                self.dependencies,
                &*self.resolutions,
            );
        }
    }
}

/// Hashes a `(tree, name hash)` key cheaply, because the name hash is already well distributed.
#[derive(Default, Clone, Copy)]
pub(crate) struct PlaceContext;

impl bun_collections::HashContext<(Id, PackageNameHash)> for PlaceContext {
    #[inline]
    fn ctx_hash(key: &(Id, PackageNameHash)) -> u64 {
        key.1 ^ u64::from(key.0.get()).wrapping_mul(0x9E37_79B9_7F4A_7C15)
    }
    #[inline]
    fn ctx_eql(a: &(Id, PackageNameHash), b: &(Id, PackageNameHash)) -> bool {
        a == b
    }
}

pub(crate) type Placed =
    bun_collections::HashMap<(Id, PackageNameHash), DependencyID, PlaceContext>;

/// Maps a `(tree, row)` pair to a `T`, where a row is a dependency id in that tree's list. Most
/// rows are in only one tree, which `first` covers. `more` holds the rest.
pub(crate) struct RowMap<T> {
    /// Indexed by row: the first tree inserted for the row, and the value of that pair.
    first: IdVec<DependencyID, Option<(Id, T)>>,
    more: bun_collections::HashMap<(Id, DependencyID), T>,
}

impl<T: Copy> RowMap<T> {
    fn new(rows: usize) -> RowMap<T> {
        RowMap {
            first: IdVec::from_elem(None, rows),
            more: Default::default(),
        }
    }

    fn get(&self, tree_id: Id, row: DependencyID) -> Option<T> {
        match *self.first.get(row)? {
            None => None,
            Some((first, number)) if first == tree_id => Some(number),
            Some(_) => self.more.get(&(tree_id, row)).copied(),
        }
    }

    fn get_mut(&mut self, tree_id: Id, row: DependencyID) -> Option<&mut T> {
        match self.first.get_mut(row)? {
            None => None,
            Some((first, number)) if *first == tree_id => Some(number),
            Some(_) => self.more.get_mut(&(tree_id, row)),
        }
    }

    fn insert(&mut self, tree_id: Id, row: DependencyID, number: T) {
        match &mut self.first[row] {
            Some((first, _)) if *first != tree_id => {
                self.more.insert((tree_id, row), number);
            }
            slot => *slot = Some((tree_id, number)),
        }
    }

    fn rows(&self) -> impl core::iter::Iterator<Item = (Id, DependencyID)> + '_ {
        let first = self.first.iter_enumerated();
        first
            .filter_map(|(row, slot)| slot.map(|(tree_id, _)| (tree_id, row)))
            .chain(self.more.keys().copied())
    }
}

/// The parts of a `Builder` that `keep_linked_rows` reads once the `Filter` tree is built.
struct LinkedRows<'b> {
    filter: InstallFilter<'b>,
    lockfile: &'b Lockfile,
    trees: &'b IdSlice<Id, Tree>,
    dependencies: &'b IdSlice<DependencyID, Dependency>,
    resolutions: &'b IdSlice<DependencyID, OptionalPackageID>,
    resolution_lists: &'b IdSlice<PackageID, ResolutionSlice>,
    placed: &'b Placed,
    replaced_row: bool,
    shipped_rows: &'b bun_collections::HashMap<(Id, DependencyID), ()>,
    contested: &'b bun_collections::HashMap<(Id, PackageNameHash), ()>,
    linked: &'b mut reachable::Linked,
}

impl LinkedRows<'_> {
    /// Returns true if this install skips the dependency `dep_id` of `pkg_id`. The answer doesn't
    /// apply to a copy of `pkg_id` that's bundled in another package's tarball, which skips
    /// nothing.
    fn leaves_out(&mut self, dep_id: DependencyID, pkg_id: PackageID) -> bool {
        let (manager, lockfile) = (self.filter.manager, self.lockfile);
        let dep = &self.dependencies[dep_id];
        let Some(target) = self.resolutions[dep_id].get() else {
            return true;
        };
        // A bundled dependency is never skipped here: see `shipped_rows`.
        if dep.behavior.is_bundled() {
            return false;
        }
        // As in `build_store`, `packages_to_install` replaces the filters for the root's own rows.
        let filtered = match self
            .filter
            .packages_to_install
            .filter(|_| pkg_id == PackageID::ROOT)
        {
            Some(packages_to_install) => !target.is_in(packages_to_install),
            None => is_filtered_dependency_or_workspace(
                dep_id,
                pkg_id,
                self.filter.workspace_filters,
                self.filter.install_root_dependencies,
                manager,
                lockfile,
                self.resolutions,
                self.linked,
            ),
        };
        filtered
            || pruned_workspaces::skips_link_to_pruned_workspace(
                manager, lockfile, pkg_id, dep, target,
            )
    }

    /// Returns the rows that the root reaches without a skipped dependency (`None` means all rows)
    /// and `older_layout_can_differ`. Names are resolved as Node does, so this runs after hoisting.
    fn walk(&mut self) -> (Option<RowMap<DependencyID>>, bool) {
        let (dependencies, trees, lists) = (self.dependencies, self.trees, self.resolution_lists);

        // Indexed by dependency id. Each dependency belongs to exactly one package.
        let mut left_out = IdVec::<DependencyID, _>::from_elem(false, dependencies.len());
        let mut any_left_out = false;
        for pkg_id in lists.ids() {
            for dep_id in lists[pkg_id].ids() {
                let out = self.leaves_out(dep_id, pkg_id);
                left_out[dep_id] = out;
                any_left_out |= out && self.resolutions[dep_id].is_some();
            }
        }
        // Even if nothing is skipped, only one of the trees at a contested place is installed.
        if !any_left_out && self.contested.is_empty() {
            return (None, false);
        }

        let mut kept = RowMap::new(dependencies.len());

        // Maps `(parent tree, dependency)` to the dependency's own tree. It is not keyed by name,
        // because a dependency that got no row can have a tree under the same name as a row.
        let mut own_folder = RowMap::new(dependencies.len());
        for (id, tree) in trees.iter_enumerated() {
            if let Some(owner) = tree.owner {
                own_folder.insert(owner.parent, owner.dependency_id, id);
            }
        }

        // Each item: the tree to start lookups from, the package, and whether that copy is bundled.
        let mut todo: Vec<(Id, PackageID, bool)> = Vec::new();
        if !trees.is_empty() {
            todo.push((Id::ROOT, PackageID::ROOT, false));
        }
        let mut walked = IdVec::<PackageID, _>::from_elem(false, lists.len());
        while let Some((from, pkg_id, shipped)) = todo.pop() {
            walked[pkg_id] = true;
            let list = self.resolution_lists[pkg_id];
            'dep: for dep_id in list.ids() {
                let dep = &dependencies[dep_id];
                let Some(target) = self.resolutions[dep_id].get() else {
                    continue;
                };
                if !shipped && left_out[dep_id] {
                    continue;
                }

                if pkg_id == PackageID::ROOT
                    && dep.behavior.is_workspace()
                    && self.placed.get(&(Id::ROOT, dep.name_hash)) != Some(&dep_id)
                {
                    let own = own_folder.get(Id::ROOT, dep_id).unwrap_or(Id::ROOT);
                    todo.push((own, target, false));
                    continue;
                }

                let mut tree_id = from;
                let row = loop {
                    // Skip a row from another dependency group of the same package, and a bundled
                    // row. Both were placed after this dependency found its package higher up.
                    if let Some(&row) = self.placed.get(&(tree_id, dep.name_hash))
                        && (self.resolutions[row] == target
                            || !list.contains(row)
                            || self.contested.contains_key(&(tree_id, dep.name_hash)))
                        && (shipped
                            || dep.behavior.is_bundled()
                            || (dep.behavior.is_peer() && dependencies[row].behavior.is_bundled())
                            || !self.shipped_rows.contains_key(&(tree_id, row)))
                    {
                        break row;
                    }
                    let Some(parent) = trees[tree_id].parent() else {
                        continue 'dep;
                    };
                    tree_id = parent;
                };

                if let Some(edge) = kept.get_mut(tree_id, row) {
                    if dep_id == row {
                        *edge = row;
                    }
                    continue;
                }
                // The dependency that placed the row keeps a contested place, unless it is skipped.
                let takes_over = self.resolutions[row] != target && list.contains(row);
                if takes_over && (shipped || !left_out[row]) {
                    continue;
                }
                let filler = if takes_over { dep_id } else { row };
                // Record a dependency that is not skipped. The installer reads from it whether the
                // package is optional, which decides how a failure to install it is reported.
                let follows = takes_over || self.resolutions[row] == target;
                // The row holds a different package, which is kept only if its own dependency is.
                if !follows && left_out[row] && !self.shipped_rows.contains_key(&(tree_id, row)) {
                    continue;
                }
                kept.insert(tree_id, row, if follows { dep_id } else { row });
                if let Some(filler_pkg_id) = self.resolutions[filler].get() {
                    let own = own_folder.get(tree_id, filler);
                    let shipped = self.shipped_rows.contains_key(&(tree_id, row));
                    todo.push((own.unwrap_or(tree_id), filler_pkg_id, shipped));
                }
            }
        }

        let can_differ = any_left_out && self.older_layout_can_differ(&kept, left_out, &walked);
        (Some(kept), can_differ)
    }

    /// Returns true if `Layout::Older` could place a kept row somewhere else. That layout only
    /// hoists the dependencies that this install keeps, so it only differs if a skipped one moved a
    /// kept row.
    fn older_layout_can_differ(
        &self,
        kept: &RowMap<DependencyID>,
        mut idle: IdVec<DependencyID, bool>,
        walked: &IdSlice<PackageID, bool>,
    ) -> bool {
        if self.replaced_row || !self.contested.is_empty() {
            return true;
        }
        for (pkg_id, list) in self.resolution_lists.iter_enumerated() {
            for dep_id in list.ids() {
                if !walked[pkg_id] {
                    idle[dep_id] = true;
                } else if idle[dep_id]
                    && self.dependencies[dep_id].behavior.is_peer()
                    && self.resolutions[dep_id].is_some()
                {
                    return true;
                }
            }
        }
        let mut has_kept_row = IdVec::<Id, _>::from_elem(false, self.trees.len());
        for (tree_id, row) in kept.rows() {
            if idle[row] {
                return true;
            }
            has_kept_row[tree_id] = true;
        }
        let mut in_the_way: Vec<PackageNameHash> = Vec::new();
        for (&(tree_id, name_hash), &row) in self.placed.iter() {
            let Some(target) = self.resolutions[row].within(walked) else {
                continue;
            };
            if kept.get(tree_id, row).is_some() {
                continue;
            }
            if walked[target] && self.resolution_lists[target].len > 0 {
                return true;
            }
            if tree_id == Id::ROOT || has_kept_row[tree_id] {
                in_the_way.push(name_hash);
            }
        }
        in_the_way.sort_numbers();
        !in_the_way.is_empty()
            && kept.rows().any(|(_, row)| {
                in_the_way
                    .binary_search(&self.dependencies[row].name_hash)
                    .is_ok()
            })
    }
}

impl<'a, const METHOD: BuilderMethod> Builder<'a, METHOD> {
    /// Flatten the multi-dimensional ArrayList of package IDs into a single easily serializable array
    pub(crate) fn clean(&mut self) -> CleanResult {
        let mut total: u32 = 0;

        let mut list = core::mem::take(&mut self.list);
        let mut trees: List = list.items_tree().to_vec().into();
        let dependencies: &mut IdSlice<Id, DependencyIDList> = list.items_dependencies_mut();

        for tree in &trees {
            total += tree.dependencies.len;
        }

        let mut dep_ids: DependencyIDList = Vec::with_capacity(total as usize);

        debug_assert_eq!(trees.len(), dependencies.len());
        for ((id, tree), child) in trees.iter_enumerated_mut().zip(dependencies.iter_mut()) {
            // The parent's list gets `edge` in place of this row, and `is_unlinked_member` looks
            // for `owner.dependency_id` in that list.
            if let Some(kept) = &self.kept
                && let Some(owner) = &mut tree.owner
                && let Some(edge) = kept.get(owner.parent, owner.dependency_id)
            {
                owner.dependency_id = edge;
            }
            let child = core::mem::take(child);
            let off: u32 = dep_ids.len() as u32;
            for &dep_id in child.iter() {
                if self.resolutions[dep_id].is_none() {
                    // peers that never resolved
                    continue;
                }
                let shipped =
                    !self.shipped_rows.is_empty() && self.shipped_rows.contains_key(&(id, dep_id));
                let edge = match &self.kept {
                    None => Some(dep_id),
                    Some(kept) => kept.get(id, dep_id),
                };
                let (false, Some(edge)) = (shipped, edge) else {
                    continue;
                };

                dep_ids.push(edge);
            }
            let len: u32 = dep_ids.len() as u32 - off;

            tree.dependencies.off = off;
            tree.dependencies.len = len;
        }

        CleanResult { trees, dep_ids }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// is_filtered_dependency_or_workspace
// ──────────────────────────────────────────────────────────────────────────

// `resolutions` is a parameter, because `Lockfile::hoist` writes to a buffer outside the lockfile.
pub(crate) fn is_filtered_dependency_or_workspace(
    dep_id: DependencyID,
    parent_pkg_id: PackageID,
    workspace_filters: &[WorkspaceFilter],
    install_root_dependencies: bool,
    manager: &PackageManager,
    lockfile: &Lockfile,
    resolutions: &IdSlice<DependencyID, OptionalPackageID>,
    linked: &mut reachable::Linked,
) -> bool {
    let dep = &lockfile.buffers.dependencies.as_slice()[dep_id];
    let Some(pkg_id) = resolutions[dep_id].within(lockfile.packages.items_meta()) else {
        return !dep.behavior.is_optional_peer();
    };

    let pkgs = &lockfile.packages;
    let pkg_names = pkgs.items_name();
    let pkg_metas = pkgs.items_meta();
    let pkg_resolutions = pkgs.items_resolution();

    let parent_res = &pkg_resolutions[parent_pkg_id];

    if pkg_metas[pkg_id].is_disabled(
        manager.options.cpu,
        manager.options.os,
        manager.options.libc.for_dependency(dep.behavior),
    ) {
        if manager.options.log_level.is_verbose() {
            let meta = &pkg_metas[pkg_id];
            bun_core::pretty_errorln!(
                "<d>Skip installing<r> <b>{}<r> <d>- {} mismatch<r>",
                bstr::BStr::new(lockfile.str(&pkg_names[pkg_id])),
                match (
                    meta.os.is_match(manager.options.os),
                    meta.arch.is_match(manager.options.cpu),
                ) {
                    (false, false) => "cpu & os",
                    (false, true) => "os",
                    (true, false) => "cpu",
                    (true, true) => "libc",
                },
            );
        }
        return true;
    }

    if !(dep.behavior).is_placed(manager.options.dependency_features(parent_res.tag)) {
        return true;
    }

    if dep.behavior.is_optional_peer()
        && linked.omits_optional_peer(
            dep_id,
            pkg_id,
            parent_pkg_id,
            workspace_filters,
            install_root_dependencies,
            manager,
            lockfile,
            resolutions,
        )
    {
        return true;
    }

    // Peers are excluded, because an ancestor's copy can satisfy one. `process_subtree` and
    // `build_store` decide that.
    if !dep.behavior.is_peer()
        && pruned_workspaces::skips_link_to_pruned_workspace(
            manager,
            lockfile,
            parent_pkg_id,
            dep,
            pkg_id,
        )
    {
        return true;
    }

    if parent_pkg_id != PackageID::ROOT {
        return false;
    }

    if !dep.behavior.is_workspace() {
        return !install_root_dependencies;
    }

    if manager.summary.pruned_workspaces.contains(&dep.name_hash) {
        return true;
    }

    !WorkspaceFilter::is_selected(workspace_filters, pkg_id)
}

/// Returns true if the folder `pkg_id` is only a copy inside the packages that bundle it.
#[cold]
fn only_bundlers_hold(
    lockfile: &Lockfile,
    resolution_lists: &IdSlice<PackageID, ResolutionSlice>,
    dependencies: &IdSlice<DependencyID, Dependency>,
    resolutions: &IdSlice<DependencyID, OptionalPackageID>,
    pkg_id: OptionalPackageID,
) -> bool {
    let declarers = lockfile.packages.items_resolution();
    let mut held = false;
    for (declarer, rows) in resolution_lists.iter_enumerated() {
        for row in rows.ids() {
            let dep = &dependencies[row];
            if resolutions[row] != pkg_id || dep.behavior.is_peer() {
                continue;
            }
            if !dep.behavior.is_bundled()
                || !dependency_is_contained_folder(lockfile, &declarers[declarer], row)
            {
                return false;
            }
            held = true;
        }
    }
    held
}

/// A `file:` path or a shipped copy inside its declarer, not in the project (local, `overrides`).
pub(crate) fn dependency_is_contained_folder(
    lockfile: &Lockfile,
    declarer: &Resolution,
    dep_id: DependencyID,
) -> bool {
    let dep = &lockfile.buffers.dependencies[dep_id];
    if dep.version.tag() != crate::dependency::VersionTag::Folder {
        return lockfile.takes_shipped_copy(dep_id);
    }
    let string_buf = lockfile.buffers.string_bytes.as_slice();
    !declarer.tag.is_local_package()
        && !lockfile
            .overrides
            .contains_name(dep.name_hash, dep.name.slice(string_buf), string_buf)
}

// ──────────────────────────────────────────────────────────────────────────
// process_subtree / hoist_dependency
// ──────────────────────────────────────────────────────────────────────────

impl Tree {
    pub(crate) fn process_subtree<const METHOD: BuilderMethod>(
        owner: Option<Owner>,
        hoist_root_id: Id,
        builder: &mut Builder<'_, METHOD>,
    ) -> Result<(), SubtreeError> {
        let parent_pkg_id = match owner {
            None => PackageID::ROOT,
            Some(owner) => {
                match builder.resolutions[owner.dependency_id].within(builder.resolution_lists) {
                    Some(pkg_id) => pkg_id,
                    None => return Ok(()),
                }
            }
        };
        let resolution_list = builder.resolution_lists[parent_pkg_id];

        if resolution_list.len == 0 {
            return Ok(());
        }

        let next_id = Id::from_index(builder.list.len());
        let mut hoist_root_id = hoist_root_id;
        let mut shipped = false;
        if let Some(owner) = owner {
            let is_workspace = (builder.dependencies[owner.dependency_id].behavior).is_workspace();

            // This dependency links back to a workspace package from inside that package's own
            // tree. The ancestor tree already places what the workspace package needs.
            if !is_workspace
                && builder.lockfile.packages.items_resolution()[parent_pkg_id].tag
                    == crate::resolution::Tag::Workspace
                && ancestors(builder.list.items_tree(), Some(owner.parent))
                    .filter_map(|(_, tree)| tree.owner)
                    .any(|above| builder.resolutions[above.dependency_id] == parent_pkg_id)
            {
                return Ok(());
            }

            if let Some(period) = repeating_period(&builder.list, owner) {
                builder.crash_on_endless_nesting(owner, period);
            }

            // A self-contained workspace is a hoisting barrier: nothing below it may be
            // placed above its own node_modules.
            if is_workspace && parent_pkg_id.is_in(&builder.self_contained) {
                hoist_root_id = next_id;
            }
            shipped = (builder.shipped_rows).contains_key(&(owner.parent, owner.dependency_id));
        }

        builder.list.append(BuilderEntry {
            tree: Tree {
                owner,
                dependencies: DependencyIDSlice::default(),
            },
            dependencies: DependencyIDList::default(),
        })?;

        builder.in_shipped_folder = shipped;
        let first_walk = !builder.walked.is_set(parent_pkg_id);
        builder.walked.set(parent_pkg_id);

        // Copied out, so that neither keeps `builder` borrowed.
        let lockfile: &Lockfile = builder.lockfile;
        let pkgs = &lockfile.packages;
        let pkg_resolutions = pkgs.items_resolution();
        let dependencies: &IdSlice<DependencyID, Dependency> = builder.dependencies;

        builder.sort_buf.clear();
        builder.sort_buf.extend(resolution_list.ids());

        {
            let sorter = DepSorter { lockfile };
            index_sort::sort_ids_unstable(&mut builder.sort_buf, |a, b| sorter.order(a, b));
        }

        'dep: for sort_idx in 0..builder.sort_buf.len() {
            let dep_id = builder.sort_buf[sort_idx];
            let bound_by_version = builder.bind_peer(dep_id);
            let pkg_id = builder.resolutions[dep_id];
            let dependency = &dependencies[dep_id];

            // Unresolved packages already had their chance to resolve. Bundled ones are still kept.
            if METHOD == BuilderMethod::Filter
                && !shipped
                && !dependency.behavior.is_bundled()
                && pkg_id.is_none()
            {
                continue;
            }
            if builder.layout == Layout::Older
                && !shipped
                && (builder.linked_rows())
                    .is_some_and(|mut rows| rows.leaves_out(dep_id, parent_pkg_id))
            {
                continue;
            }

            let hoist = |hoist_root_id: Id, builder: &mut Builder<'_, METHOD>| {
                Tree::hoist_dependency::<true, METHOD>(
                    next_id,
                    hoist_root_id,
                    pkg_id,
                    dep_id,
                    resolution_list,
                    builder,
                )
            };
            // Returns true if resolving `dep_id` to `res_id` doesn't need another pass. Nothing
            // reads a resolution before the first walk of the package that lists it, so another
            // pass would give the same result.
            let stays_on = |res_id: PackageID, builder: &mut Builder<'_, METHOD>| {
                first_walk
                    && !builder.bundle_placed
                    && matches!(
                        Tree::hoist_dependency::<true, METHOD>(
                            next_id,
                            hoist_root_id,
                            res_id.into(),
                            dep_id,
                            resolution_list,
                            builder,
                        ),
                        HoistDependencyResult::Hoisted
                    )
            };

            let hoisted: HoistDependencyResult = 'hoisted: {
                // don't hoist if it's a folder dependency or a bundled dependency.
                if dependency.behavior.is_bundled() {
                    builder.bundle_placed = true;
                    break 'hoisted HoistDependencyResult::Placement {
                        id: next_id,
                        bundled: true,
                    };
                }

                let is_folder = match pkg_id.get() {
                    Some(pkg_id) => pkg_resolutions[pkg_id].tag == crate::resolution::Tag::Folder,
                    // skip unresolvable dependencies. An unbound peer binds to the nearest copy.
                    None if !dependency.behavior.is_peer() => continue 'dep,
                    None => false,
                };
                if is_folder {
                    // A peer an ancestor edge already provides dedupes instead of nesting
                    // a second copy of the folder.
                    if dependency.behavior.is_peer()
                        && let provided @ (HoistDependencyResult::Hoisted
                        | HoistDependencyResult::Served(_)) = hoist(hoist_root_id, &mut *builder)
                    {
                        break 'hoisted provided;
                    }
                    // Nothing installs a second copy of a folder that only its bundlers can reach.
                    if dependency.behavior.is_peer()
                        && only_bundlers_hold(
                            lockfile,
                            builder.resolution_lists,
                            dependencies,
                            &*builder.resolutions,
                            pkg_id,
                        )
                    {
                        continue 'dep;
                    }

                    // Folder packages never hoist, so a cycle between them would nest forever.
                    if ancestors(builder.list.items_tree(), Some(next_id))
                        .filter_map(|(_, tree)| tree.owner)
                        .any(|above| {
                            builder.resolutions[above.dependency_id] == pkg_id
                                && dependencies[above.dependency_id].name_hash
                                    == dependency.name_hash
                        })
                    {
                        continue 'dep;
                    }

                    // It's its own hoist root, so it stays in this tree and only dedupes against a
                    // sibling with the same name.
                    break 'hoisted hoist(next_id, &mut *builder);
                }

                hoist(hoist_root_id, &mut *builder)
            };

            match hoisted {
                HoistDependencyResult::DependencyLoop | HoistDependencyResult::Hoisted => continue,

                HoistDependencyResult::Served(res_id) => {
                    // A dependency has one resolution, however many times its package is placed.
                    // The first placement decides it, as in `Rebind`.
                    if first_walk && bound_by_version {
                        builder.served.push((dep_id, res_id));
                    }
                }
                HoistDependencyResult::Contested { id, pkg_id } => {
                    builder.contested.insert((id, dependency.name_hash), ());
                    // The dependency gets no row but still gets a tree, so its own dependencies are
                    // placed in case `keep_linked_rows` picks it.
                    if builder.contested_rows.insert((id, dep_id), ()).is_none()
                        && builder.resolution_lists[pkg_id].len > 0
                    {
                        builder.queue.write_item(FillItem {
                            owner: Owner {
                                parent: id,
                                dependency_id: dep_id,
                            },
                            hoist_root_id,
                        })?;
                    }
                }
                HoistDependencyResult::Resolve(res_id) => {
                    debug_assert!(pkg_id.is_none());
                    // As in `Rebind`, only the first walk resolves an optional peer. Resolved on a
                    // later walk, it would get its own copy at the package's first placement.
                    if first_walk || !dependency.behavior.is_optional_peer() {
                        builder.resolutions[dep_id] = res_id.into();
                        // Once resolved, it may get a copy of its own next to a peer of `res_id`.
                        if !stays_on(res_id, &mut *builder) {
                            builder.late_bound_peer = true;
                        }
                    }
                }
                HoistDependencyResult::ResolveReplace {
                    id,
                    dep_id: replaced,
                    pkg_id,
                } => {
                    builder.replaced_row = true;
                    // A replaced workspace package keeps its resolution and only loses its symlink.
                    // Its tree is already queued, and holds the dependencies that cannot hoist.
                    if !dependencies[replaced].behavior.is_workspace() {
                        builder.late_bound_peer = true;
                        builder.resolutions[replaced] = pkg_id.into();
                        builder.bind_pending_peers(dependency.name_hash, pkg_id);
                    }
                    for placed_dep_id in &mut builder.list.items_dependencies_mut()[id] {
                        if *placed_dep_id == replaced {
                            *placed_dep_id = dep_id;
                        }
                    }
                    if let Some(placed) = builder.placed.get_mut(&(id, dependency.name_hash))
                        && *placed == replaced
                    {
                        *placed = dep_id;
                    }
                    builder.shipped_rows.remove(&(id, replaced));
                    if shipped {
                        builder.shipped_rows.insert((id, dep_id), ());
                    }
                    if builder.resolution_lists[pkg_id].len > 0 {
                        builder.queue.write_item(FillItem {
                            owner: Owner {
                                parent: id,
                                dependency_id: dep_id,
                            },
                            hoist_root_id,
                        })?;
                    }
                }
                HoistDependencyResult::Rebind(res_id) => {
                    debug_assert!(dependency.behavior.is_optional_peer());
                    // A dependency has one resolution, however many times its package is placed.
                    // The first placement decides it, and that is the same one in every pass.
                    if first_walk {
                        builder.resolutions[dep_id] = res_id.into();
                        if !stays_on(res_id, &mut *builder) {
                            builder.late_bound_peer = true;
                        }
                    }
                }
                HoistDependencyResult::ResolveLater => {
                    // an unresolved peer that deduplicated with another one. save it to resolve it
                    // later if it's possible to resolve it.
                    builder
                        .pending_peers
                        .entry(dependency.name_hash)
                        .or_default()
                        .put(dep_id, ());
                }
                HoistDependencyResult::Placement { id, bundled } => {
                    // The package also lists this name as a regular dependency, and loads that copy
                    // wherever it was placed. A copy for the peer would shadow it.
                    if dependency.behavior.is_peer()
                        && !bundled
                        && let Some((own, own_pkg_id)) = resolution_list
                            .ids()
                            .filter(|&own| {
                                let own_row = &dependencies[own];
                                own_row.name_hash == dependency.name_hash
                                    && !own_row.behavior.is_peer()
                            })
                            .find_map(|own| Some((own, builder.resolutions[own].get()?)))
                    {
                        let own_behavior = dependencies[own].behavior;
                        let buf = lockfile.buffers.string_bytes.as_slice();
                        // Recorded under the same conditions as a `Served` result.
                        if first_walk
                            && bound_by_version
                            && !own_behavior.is_optional()
                            && !own_behavior.is_bundled()
                            && pkg_resolutions[own_pkg_id].satisfies_dependency_version(
                                lockfile.catalogs.resolve_range(buf, dependency),
                                buf,
                                buf,
                            )
                        {
                            builder.served.push((dep_id, own_pkg_id));
                        }
                        continue 'dep;
                    }
                    // Only a placed row becomes a folder name. For an unresolved dependency,
                    // enqueue already reported the name.
                    let dependency_name = dependency
                        .name
                        .slice(lockfile.buffers.string_bytes.as_slice());
                    if pkg_id.is_some()
                        && !dependency_name.is_empty()
                        && !crate::package_installer::alias_is_safe_install_target(dependency_name)
                    {
                        builder.log.add_error_fmt(
                            None,
                            bun_ast::Loc::EMPTY,
                            format_args!(
                                "invalid dependency name \"{}\"",
                                bun_core::fmt::for_terminal(bstr::BStr::new(dependency_name)),
                            ),
                        );
                        continue 'dep;
                    }
                    builder.list.items_dependencies_mut()[id].push(dep_id);
                    builder
                        .placed
                        .entry((id, dependency.name_hash))
                        .or_insert(dep_id);
                    builder.list.items_tree_mut()[id].dependencies.len += 1;
                    if METHOD == BuilderMethod::Filter && (shipped || bundled) {
                        builder.shipped_rows.insert((id, dep_id), ());
                    }
                    if let Some(pkg_id) = pkg_id.get()
                        && builder.resolution_lists[pkg_id].len > 0
                    {
                        builder.queue.write_item(FillItem {
                            owner: Owner {
                                parent: id,
                                dependency_id: dep_id,
                            },
                            // if it's bundled, start a new hoist root
                            hoist_root_id: if bundled { id } else { hoist_root_id },
                        })?;
                    }
                }
            }
        }

        let next: Tree = builder.list.items_tree()[next_id];
        if next.dependencies.len == 0 {
            debug_assert!(builder.list.len() == next_id.index() + 1);
            let _ = builder.list.pop();
        }

        Ok(())
    }

    // This function does one of three things:
    // 1 (return hoisted) - de-duplicate (skip) the package
    // 2 (return id) - move the package to the top directory
    // 3 (return dependency_loop) - leave the package at the same (relative) directory
    fn hoist_dependency<const AS_DEFINED: bool, const METHOD: BuilderMethod>(
        self_id: Id,
        hoist_root_id: Id,
        package_id: OptionalPackageID,
        input_dep_id: DependencyID,
        input_dep_range: ResolutionSlice,
        builder: &mut Builder<'_, METHOD>,
    ) -> HoistDependencyResult {
        let deps: &IdSlice<DependencyID, Dependency> = builder.dependencies;
        let dependency: &Dependency = &deps[input_dep_id];

        let this: Tree = builder.list.items_tree()[self_id];
        if !AS_DEFINED
            && !builder.peer_probes.0.is_empty()
            && builder.peer_probes.is_hidden_by(
                builder.lockfile,
                deps,
                &*builder.resolutions,
                &builder.placed,
                self_id,
            )
        {
            return HoistDependencyResult::DependencyLoop; // 3
        }
        debug_assert_eq!(
            builder.placed.get(&(self_id, dependency.name_hash)),
            this.dependencies
                .get(builder.list.items_dependencies()[self_id].as_slice())
                .iter()
                .find(|&&dep_id| deps[dep_id].name_hash == dependency.name_hash),
        );
        if let Some(&dep_id) = builder.placed.get(&(self_id, dependency.name_hash)) {
            let dep = &deps[dep_id];
            let res_id = builder.resolutions[dep_id];

            // A dependency that Bun installs never resolves to a row that a tarball ships. The
            // exception is a peer, which shares the bundled copy.
            if METHOD == BuilderMethod::Filter
                && !builder.in_shipped_folder
                && package_id.is_some()
                && !(dependency.behavior.is_peer() && dep.behavior.is_bundled())
                && builder.shipped_rows.contains_key(&(self_id, dep_id))
            {
                return HoistDependencyResult::DependencyLoop; // 3
            }

            if !builder.contested.is_empty()
                && !input_dep_range.contains(dep_id)
                && (builder.contested).contains_key(&(self_id, dependency.name_hash))
            {
                return HoistDependencyResult::DependencyLoop; // 3
            }

            let (res_id, package_id) = match (res_id.get(), package_id.get()) {
                // The copy that a tarball ships stays in this folder, whether or not it's resolved.
                (None, _) if dep.behavior.is_bundled() => {
                    return HoistDependencyResult::DependencyLoop; // 3
                }
                (None, None) => {
                    debug_assert!(dep.behavior.is_peer());
                    debug_assert!(dependency.behavior.is_peer());
                    // both peers will need to be resolved if they can resolve later.
                    // remember input package_id and dependency for later
                    return HoistDependencyResult::ResolveLater;
                }
                (None, Some(pkg_id)) => {
                    debug_assert!(dep.behavior.is_peer());
                    return HoistDependencyResult::ResolveReplace {
                        id: self_id,
                        dep_id,
                        pkg_id,
                    };
                }
                (Some(res_id), None) => {
                    debug_assert!(dependency.behavior.is_peer());
                    // resolve peer to `builder.resolutions[dep_id]`
                    return HoistDependencyResult::Resolve(res_id); // 1
                }
                (Some(res_id), Some(package_id)) => (res_id, package_id),
            };

            if res_id == package_id {
                // this dependency is the same package as the other, hoist
                return HoistDependencyResult::Hoisted; // 1
            }

            let is_in_peer_range = || {
                let range = (builder.lockfile.catalogs).resolve_range(builder.buf(), dependency);
                let resolution: &Resolution = &builder.lockfile.packages.items_resolution()[res_id];
                range.try_npm().is_some_and(|range| {
                    let crate::resolution::Kind::Npm(npm) = resolution.kind() else {
                        return false;
                    };
                    (range.version).satisfies(npm.version, builder.buf(), builder.buf())
                })
            };
            // Every platform installs such a dependency, unless an option like `--omit` skips it.
            let is_always_linked =
                |row: &Dependency| !row.behavior.is_optional() && !row.behavior.is_bundled();

            if input_dep_range.contains(dep_id) {
                // Only a bun.lockb from Bun 1.4 or older has a tag of a workspace's name as a
                // registry version. Their hoisted linker linked the workspace.
                if METHOD == BuilderMethod::Filter
                    && dep.behavior.is_workspace()
                    && let crate::dependency::Value::DistTag(dist_tag) = &dependency.version.value
                    && (dist_tag.name).eql(dependency.name, builder.buf(), builder.buf())
                {
                    return HoistDependencyResult::Hoisted; // 1
                }
                // A root dependency named like a workspace package takes `node_modules/<name>` from
                // it, unless an earlier dependency group resolves to the workspace package.
                if dep.behavior.is_workspace()
                    && !DependencyID::range(input_dep_range.begin() as usize..input_dep_id.index())
                        .any(|earlier| {
                            let row = &deps[earlier];
                            row.name_hash == dependency.name_hash
                                && !row.behavior.is_workspace()
                                && !row.behavior.is_peer()
                                && builder.resolutions[earlier] == res_id
                        })
                {
                    return HoistDependencyResult::ResolveReplace {
                        id: self_id,
                        dep_id,
                        pkg_id: package_id,
                    };
                }
                // The package's own dependency of this name is always installed, so the peer
                // resolves to it.
                if dependency.behavior.is_peer()
                    && !dependency.behavior.is_optional_peer()
                    && is_always_linked(dep)
                    && is_in_peer_range()
                {
                    return HoistDependencyResult::Served(res_id); // 1
                }
                // The root's dependencies are being walked again, below a link to the project
                // itself. This workspace package already has its tree.
                if dependency.behavior.is_workspace() {
                    return HoistDependencyResult::Hoisted; // 1
                }
                // same package lists this name in another dependency group
                if METHOD == BuilderMethod::Filter {
                    return HoistDependencyResult::Contested {
                        id: self_id,
                        pkg_id: package_id,
                    };
                }
                return HoistDependencyResult::Hoisted; // 1
            }

            // now we either keep the dependency at this place in the tree,
            // or hoist if peer version allows it

            if dependency.behavior.is_peer() {
                // An override chose this peer's package, so an alias of a different package can't
                // stand in for it.
                let pkg_name_hashes = builder.lockfile.packages.items_name_hash();
                if pkg_name_hashes[res_id] != pkg_name_hashes[package_id]
                    && builder.lockfile.is_overridden_dependency(input_dep_id)
                {
                    return HoistDependencyResult::DependencyLoop; // 3
                }

                // An optional peer's binding follows the dedupe, but only in the tree being saved.
                let dedupe = || {
                    if METHOD == BuilderMethod::Resolvable && dependency.behavior.is_optional_peer()
                    {
                        HoistDependencyResult::Rebind(res_id)
                    } else {
                        HoistDependencyResult::Hoisted
                    }
                };
                let is_root_dependency = builder.lockfile.is_workspace_root_dependency(dep_id);
                let own_dependency_shares_it = || {
                    !dependency.behavior.is_optional_peer()
                        && input_dep_range.ids().any(|own| {
                            let own_row = &deps[own];
                            own_row.name_hash == dependency.name_hash
                                && !own_row.behavior.is_peer()
                                && is_always_linked(own_row)
                                && builder.resolutions[own] == res_id
                        })
                };

                if is_in_peer_range() {
                    // A root dependency and the package's own dependency provide the name under
                    // both the hoisted and the isolated linker, wherever the package is placed.
                    if !dependency.behavior.is_optional_peer()
                        && ((is_root_dependency && is_always_linked(dep))
                            || own_dependency_shares_it())
                    {
                        return HoistDependencyResult::Served(res_id); // 1
                    }
                    return dedupe(); // 1
                }

                // Root dependencies are manually chosen by the user. Allow them
                // to hoist other peers even if they don't satisfy the version
                if is_root_dependency {
                    return dedupe(); // 1
                }
            }

            return HoistDependencyResult::DependencyLoop; // 3
        }

        // this dependency was not found in this tree, try hoisting or placing in the next parent
        if let Some(parent) = this.parent()
            && self_id != hoist_root_id
        {
            if AS_DEFINED {
                builder.peer_probes.begin(
                    builder.lockfile,
                    deps,
                    &*builder.resolutions,
                    input_dep_range,
                    package_id,
                    dependency.behavior.is_peer(),
                );
            }
            let id = Tree::hoist_dependency::<false, METHOD>(
                parent,
                hoist_root_id,
                package_id,
                input_dep_id,
                input_dep_range,
                builder,
            );
            if !AS_DEFINED || !matches!(id, HoistDependencyResult::DependencyLoop) {
                return id; // 1 or 2
            }
        }

        // Check whether the hoist root is a bundle. In the install tree, it's only one for the rows
        // that it ships.
        if (METHOD == BuilderMethod::Resolvable || builder.in_shipped_folder)
            && self_id == hoist_root_id
            && let Some(owner) = this.owner
        {
            // A bundle's dependency stops here, but it must not shadow a package that other
            // dependencies resolve through this folder. An unbound optional peer has no entry in
            // bun.lock. Once it's bound, `Lockfile::resolve` hoists again.
            if METHOD == BuilderMethod::Resolvable
                && !AS_DEFINED
                && let Some(package_id) = package_id.get()
                && Tree::hoist_root_resolves_elsewhere(
                    self_id,
                    owner.dependency_id,
                    package_id,
                    dependency.name_hash,
                    builder,
                )
            {
                return HoistDependencyResult::DependencyLoop; // 3
            }

            // Copying the bundling package into its own bundle would recurse forever.
            if builder.resolutions[owner.dependency_id] == package_id
                && deps[owner.dependency_id].name_hash == dependency.name_hash
            {
                return HoistDependencyResult::Hoisted; // 1
            }
        }

        // place the dependency in the current tree
        HoistDependencyResult::Placement {
            id: self_id,
            bundled: false,
        } // 2
    }

    /// Returns true if a dependency on `name_hash` that loading `bun.lock` would rebind to
    /// `hoist_root` really resolves to a different package.
    fn hoist_root_resolves_elsewhere<const METHOD: BuilderMethod>(
        hoist_root: Id,
        hoist_root_dependency: DependencyID,
        package_id: PackageID,
        name_hash: PackageNameHash,
        builder: &Builder<'_, METHOD>,
    ) -> bool {
        let trees = builder.list.items_tree();
        let entry_lists = builder.list.items_dependencies();
        let deps: &IdSlice<DependencyID, Dependency> = builder.dependencies;
        let resolutions: &IdSlice<DependencyID, OptionalPackageID> = &*builder.resolutions;
        let resolution_lists = builder.resolution_lists;

        let resolves_elsewhere = |pkg_id: PackageID| -> bool {
            let pkg_deps = resolution_lists[pkg_id];
            pkg_deps.ids().any(|dep_id| {
                let dep = &deps[dep_id];
                // Until this pass walks a peer's package, `resolutions` holds what the last pass
                // wrote in `bind_served_peers`. Ask `peer_by_version` first, as `bind_peer` will.
                dep.name_hash == name_hash
                    && !dep.behavior.is_bundled()
                    && (builder.peer_by_version(dep_id))
                        .map_or(resolutions[dep_id], OptionalPackageID::some)
                        != package_id
            })
        };

        // Returns `tree_owner`'s regular dependencies that are placed in its own node_modules,
        // `tree_id`.
        let nested_in = move |tree_id: Id, tree_owner: PackageID| {
            let own_deps = resolution_lists[tree_owner];
            trees[tree_id]
                .dependencies
                .get(entry_lists[tree_id].as_slice())
                .iter()
                .filter(move |&&dep_id| {
                    own_deps.contains(dep_id) && !deps[dep_id].behavior.is_bundled()
                })
                .filter_map(move |&dep_id| resolutions[dep_id].get())
        };

        let Some(owner) = resolutions[hoist_root_dependency].within(resolution_lists) else {
            return false;
        };
        if resolves_elsewhere(owner) {
            return true;
        }

        let mut any_nested = false;
        for pkg_id in nested_in(hoist_root, owner) {
            if resolves_elsewhere(pkg_id) {
                return true;
            }
            any_nested = true;
        }
        if !any_nested {
            return false;
        }

        // The nested packages' own trees contain more of them. A tree always comes after its
        // parent.
        let mut scope: Vec<(Id, PackageID)> = vec![(hoist_root, owner)];
        for (id, tree) in trees.iter_enumerated_from(Id::from_index(hoist_root.index() + 1)) {
            let Some(Owner {
                parent,
                dependency_id,
            }) = tree.owner
            else {
                continue;
            };
            let Some(&(_, parent_owner)) = scope.iter().find(|(scope_id, _)| *scope_id == parent)
            else {
                continue;
            };
            if !resolution_lists[parent_owner].contains(dependency_id)
                || deps[dependency_id].behavior.is_bundled()
            {
                continue;
            }
            let Some(tree_owner) = resolutions[dependency_id].within(resolution_lists) else {
                continue;
            };
            if nested_in(id, tree_owner).any(&resolves_elsewhere) {
                return true;
            }
            scope.push((id, tree_owner));
        }

        false
    }
}

// ──────────────────────────────────────────────────────────────────────────
// FillItem / TreeFiller
// ──────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy)]
pub struct FillItem {
    pub(crate) owner: Owner,

    /// Dependencies will not hoist beyond this tree if they're in a subtree
    pub(crate) hoist_root_id: Id,
}

// Dynamic, heap-backed ring buffer.
pub(crate) type TreeFiller =
    bun_collections::LinearFifo<FillItem, bun_collections::linear_fifo::DynamicBuffer<FillItem>>;

/// Returns every `(peer dependency, package)` pair that some placement of the owner resolves,
/// nearest folder first.
pub fn served_peers(lockfile: &Lockfile) -> Vec<(DependencyID, PackageID)> {
    use bun_collections::HashMap;

    let trees = lockfile.buffers.trees.as_slice();
    let hoisted = lockfile.buffers.hoisted_dependencies.as_slice();
    let dependencies = lockfile.buffers.dependencies.as_slice();
    let resolutions = lockfile.buffers.resolutions.as_slice();
    let pkg_dependencies = lockfile.packages.items_dependencies();

    let mut served: Vec<(DependencyID, PackageID)> = Vec::new();
    if trees.is_empty() {
        return served;
    }
    let mut seen: HashMap<(DependencyID, PackageID), ()> = HashMap::default();

    // The `node_modules` folder of the package placed in `parent` under a name, if it has one.
    let mut own_folder: HashMap<(Id, PackageNameHash), Id> = HashMap::default();
    for (id, tree) in trees.iter_enumerated() {
        if let Some(owner) = tree.owner
            && !tree.is_unlinked_member(trees, hoisted, dependencies)
        {
            let name_hash = dependencies[owner.dependency_id].name_hash;
            own_folder.insert((owner.parent, name_hash), id);
        }
    }

    let mut placed: HashMap<(Id, PackageNameHash), OptionalPackageID> = HashMap::default();
    for (tree_id, tree) in trees.iter_enumerated() {
        for &dep_id in tree.dependencies.get(hoisted) {
            placed
                .entry((tree_id, dependencies[dep_id].name_hash))
                .or_insert_with(|| resolutions[dep_id]);
        }
    }

    let resolve_from = |tree_id: Id, name_hash: PackageNameHash| -> Option<PackageID> {
        ancestors(trees, Some(tree_id))
            .find_map(|(id, _)| placed.get(&(id, name_hash)))?
            .get()
    };

    let mut visit = |pkg_id: PackageID, from: Id| {
        let deps = pkg_dependencies[pkg_id];
        for dep_id in deps.ids() {
            let dep = &dependencies[dep_id];
            if !dep.behavior.is_peer() {
                continue;
            }
            if let Some(target) = resolve_from(from, dep.name_hash)
                && seen.insert((dep_id, target), ()).is_none()
            {
                served.push((dep_id, target));
            }
        }
    };

    visit(PackageID::ROOT, Id::ROOT);
    for (id, tree) in trees.iter_enumerated() {
        for &dep_id in tree.dependencies.get(hoisted) {
            let Some(pkg_id) = resolutions[dep_id].get() else {
                continue;
            };
            let from = own_folder
                .get(&(id, dependencies[dep_id].name_hash))
                .copied()
                .unwrap_or(id);
            visit(pkg_id, from);
        }
    }

    served
}
