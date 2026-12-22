use crate::dependency::{Behavior, Dependency};
use crate::lockfile::DependencySlice;
use crate::lockfile::package::{Meta, PackageColumns as _};
use crate::lockfile_real::Lockfile;
use crate::npm::{Architecture, Libc, OperatingSystem};
use crate::package_manager::WorkspaceFilter;
use crate::resolution::Tag as ResolutionTag;
use crate::{
    DependencyID, ExternalSlice, OptionalPackageID, PackageID, PackageManager, PackageNameHash,
};
use bun_collections::{IdSet, IdSlice, IdVec};
use bun_core::UnwrapOrOom;

#[derive(Clone, Copy)]
pub struct Options {
    pub root: PackageID,
    pub dev: bool,
    pub optional: bool,
    pub peer: bool,
    pub optional_peer: bool,
    pub bundled: bool,
    pub platform: Option<(Architecture, OperatingSystem, Libc)>,
}

impl Options {
    pub fn all(root: PackageID) -> Options {
        Options {
            root,
            dev: true,
            optional: true,
            peer: true,
            optional_peer: true,
            bundled: true,
            platform: None,
        }
    }

    // What `bun install` would link with the manager's `--production` / `--omit` / platform.
    pub(crate) fn install(manager: &PackageManager) -> Options {
        let features = manager.options.local_package_features;
        Options {
            root: PackageID::ROOT,
            dev: features.dev_dependencies,
            optional: features.optional_dependencies,
            peer: features.peer_dependencies,
            optional_peer: features.peer_dependencies,
            bundled: false,
            platform: Some((
                manager.options.cpu,
                manager.options.os,
                manager.options.libc,
            )),
        }
    }

    fn group_enabled(&self, behavior: Behavior) -> bool {
        if behavior.is_optional_peer() {
            self.optional_peer
        } else if behavior.is_peer() {
            self.peer
        } else if behavior.is_optional() {
            self.optional
        } else if behavior.is_dev() {
            self.dev
        } else {
            true
        }
    }

    // An optional peer borrows the package of a same-name row in `siblings`: are all those omitted?
    fn omits_optional_peer(&self, dep: &Dependency, siblings: &[Dependency]) -> bool {
        if !dep.behavior.is_optional_peer() || (self.dev && self.optional) {
            return false;
        }
        let mut lender_omitted = false;
        for sibling in siblings {
            if sibling.name_hash == dep.name_hash && !sibling.behavior.is_peer() {
                if self.group_enabled(sibling.behavior) {
                    return false;
                }
                lender_omitted = true;
            }
        }
        lender_omitted
    }
}

/// The edges that a walk leaves out, besides those that `Options` turns off.
#[derive(Clone, Copy)]
pub enum Skip<'a> {
    Nothing,
    /// The `workspaces` of a root (`--filter`).
    WorkspaceEdges,
    OptionalEdgesTo(&'a IdSet<PackageID>),
}

/// Caches that are valid for one `resolutions` buffer. Each set is computed on first use.
#[derive(Default)]
pub(crate) struct Linked {
    /// The packages that this install links, given `--production`, `--omit` and `--filter`.
    packages: Option<IdSet<PackageID>>,
}

impl Linked {
    /// An optional peer of `parent_pkg_id` whose package only an omitted group asked for.
    pub(crate) fn omits_optional_peer(
        &mut self,
        dep_id: DependencyID,
        pkg_id: PackageID,
        parent_pkg_id: PackageID,
        workspace_filters: &[WorkspaceFilter],
        install_root_dependencies: bool,
        manager: &PackageManager,
        lockfile: &Lockfile,
        resolutions: &IdSlice<DependencyID, OptionalPackageID>,
    ) -> bool {
        let options = Options::install(manager);
        let deps = lockfile.buffers.dependencies.as_slice();
        let dep_slices = lockfile.packages.items_dependencies();
        if !options.omits_optional_peer(&deps[dep_id], dep_slices[parent_pkg_id].get(deps)) {
            return false;
        }
        let linked = self.packages.get_or_insert_with(|| {
            let pruned = &manager.summary.pruned_workspaces;
            if workspace_filters.is_empty() && install_root_dependencies && pruned.is_empty() {
                return packages(lockfile, resolutions, options);
            }
            // `--filter` or a pruned checkout links only some importers.
            let mut roots: Vec<PackageID> = Vec::new();
            if install_root_dependencies {
                roots.push(PackageID::ROOT);
            }
            for row in dep_slices[PackageID::ROOT].ids() {
                if deps[row].behavior.is_workspace()
                    && let Some(workspace) = resolutions[row].within(dep_slices)
                    && !pruned.contains(&deps[row].name_hash)
                    && WorkspaceFilter::is_selected(workspace_filters, workspace)
                {
                    roots.push(workspace);
                }
            }
            packages_from(lockfile, resolutions, &roots, Skip::WorkspaceEdges, options)
        });
        !linked.is_set(pkg_id)
    }
}

// `resolutions` is passed separately so callers can walk a candidate resolution buffer (dedupe).
pub fn packages(
    lockfile: &Lockfile,
    resolutions: &IdSlice<DependencyID, OptionalPackageID>,
    options: Options,
) -> IdSet<PackageID> {
    packages_from(
        lockfile,
        resolutions,
        core::slice::from_ref(&options.root),
        Skip::Nothing,
        options,
    )
}

// `options.root` is ignored.
pub fn packages_from(
    lockfile: &Lockfile,
    resolutions: &IdSlice<DependencyID, OptionalPackageID>,
    roots: &[PackageID],
    skip: Skip<'_>,
    options: Options,
) -> IdSet<PackageID> {
    Walk::new(lockfile, resolutions, skip, options).reach(roots)
}

// `roots`, plus every package a non-optional edge leads to. Skips optional edges to `left_out`.
pub(crate) fn required_without(
    lockfile: &Lockfile,
    resolutions: &IdSlice<DependencyID, OptionalPackageID>,
    roots: &[PackageID],
    options: Options,
    left_out: &IdSet<PackageID>,
) -> IdSet<PackageID> {
    let skip = Skip::OptionalEdgesTo(left_out);
    let walk = Walk::new(lockfile, resolutions, skip, options);
    let reached = walk.reach(roots);
    let mut required = walk.empty_seen();
    for &root in roots {
        mark(&mut required, root);
    }
    for parent in reached.iter() {
        for (target, behavior) in walk.edges(parent) {
            if !behavior.contains(Behavior::OPTIONAL)
                && let Some(target) = target.within_set(&reached)
                && reached.is_set(target)
            {
                required.set(target);
            }
        }
    }
    required
}

/// What decides who gets a peer dependency from above, read out of the lockfile once for any number
/// of names.
pub(crate) struct PeerProviders {
    /// The names that a package provides to the packages below it. Any regular dependency provides.
    /// So does a peer dependency of the root or of a workspace, resolved or not, because it's
    /// installed like one of the project's regular dependencies. An `npm:` alias of a package with
    /// a different name doesn't provide. See `enqueue::alias_of_every_dependent`.
    provides: Vec<(PackageNameHash, PackageID)>,
    /// The packages that regular dependencies resolve to. Hoisting rebinds peers, so following them would
    /// make the result depend on when this is called.
    below: Vec<PackageID>,
    /// The part of `below` that belongs to each package.
    below_of: IdVec<PackageID, ExternalSlice<PackageID>>,
}

/// The packages that lack a provider for a peer dependency on one name.
pub(crate) struct PeerProvided {
    /// They aren't a provider and aren't below one.
    ///
    /// pnpm decides this for each path to a package. bun.lock has one resolution per dependency and
    /// the hoisted linker usually installs one copy of a package, so a provider on any path counts.
    pub(crate) nowhere: IdSet<PackageID>,
    /// They can be reached from the root without passing a provider.
    pub(crate) not_everywhere: IdSet<PackageID>,
}

impl PeerProviders {
    pub(crate) fn new(
        lockfile: &Lockfile,
        resolutions: &IdSlice<DependencyID, OptionalPackageID>,
    ) -> PeerProviders {
        let deps = lockfile.buffers.dependencies.as_slice();
        let packages = lockfile.packages.items_resolution();
        let names = lockfile.packages.items_name_hash();
        let lists = lockfile.packages.items_dependencies();
        let mut provides = Vec::with_capacity(deps.len());
        let mut below = Vec::with_capacity(deps.len());
        let mut below_of = IdVec::with_capacity(lists.len());
        for (owner, list) in lists.iter_enumerated() {
            let is_project = matches!(
                packages[owner].tag,
                ResolutionTag::Root | ResolutionTag::Workspace
            );
            let start = below.len();
            for row in list.ids() {
                let (dep, target) = (&deps[row], resolutions[row]);
                let is_provider = if dep.behavior.is_peer() {
                    is_project && !dep.behavior.is_optional_peer()
                } else if let Some(target) = target.within(names) {
                    below.push(target);
                    names[target] == dep.name_hash
                } else {
                    false
                };
                if is_provider {
                    provides.push((dep.name_hash, owner));
                }
            }
            below_of.push(ExternalSlice::new(
                start as u32,
                (below.len() - start) as u32,
            ));
        }
        PeerProviders {
            provides,
            below,
            below_of,
        }
    }

    pub(crate) fn of(&self, name_hash: PackageNameHash) -> PeerProvided {
        let mut providers = IdSet::init_empty(self.below_of.len()).unwrap_or_oom();
        let mut stack: Vec<PackageID> = (self.provides.iter())
            .filter(|&&(name, id)| name == name_hash && mark(&mut providers, id))
            .map(|&(_, id)| id)
            .collect();
        let mut nowhere = providers.clone().unwrap_or_oom();
        self.mark_below(&mut nowhere, &mut stack);
        nowhere.toggle_all();

        let mut not_everywhere = providers.clone().unwrap_or_oom();
        if mark(&mut not_everywhere, PackageID::ROOT) {
            stack.push(PackageID::ROOT);
        }
        self.mark_below(&mut not_everywhere, &mut stack);
        not_everywhere.set_exclude(&providers);

        PeerProvided {
            nowhere,
            not_everywhere,
        }
    }

    /// Does not go on from a package that `seen` already has.
    fn mark_below(&self, seen: &mut IdSet<PackageID>, stack: &mut Vec<PackageID>) {
        while let Some(id) = stack.pop() {
            for &target in self.below_of[id].get(&self.below) {
                if !seen.is_set(target) {
                    seen.set(target);
                    stack.push(target);
                }
            }
        }
    }
}

// Out-of-range ids are treated as already seen.
fn mark(seen: &mut IdSet<PackageID>, id: PackageID) -> bool {
    if seen.is_set_allow_out_of_bound(id, true) {
        return false;
    }
    seen.set(id);
    true
}

// What the devDependencies of `roots` (and of the workspaces they own) pull in — `bun pm licenses --dev`.
pub fn dev_packages_from(
    lockfile: &Lockfile,
    resolutions: &IdSlice<DependencyID, OptionalPackageID>,
    roots: &[PackageID],
    skip: Skip<'_>,
    options: Options,
) -> IdSet<PackageID> {
    let walk = Walk::new(lockfile, resolutions, skip, options);
    let mut seen = walk.empty_seen();
    let mut importers: Vec<PackageID> = Vec::new();
    for &root in roots {
        if mark(&mut seen, root) {
            importers.push(root);
        }
    }
    let mut worklist: Vec<PackageID> = Vec::new();
    while let Some(importer) = importers.pop() {
        let slice = walk.dep_slices[importer];
        for dep_id in slice.ids() {
            let behavior = walk.deps[dep_id].behavior;
            let Some(target) = walk.resolutions[dep_id].within_set(&seen) else {
                continue;
            };
            if behavior.is_workspace() {
                if walk.follows_workspace_edges() && mark(&mut seen, target) {
                    importers.push(target);
                }
                continue;
            }
            if behavior.is_dev() && walk.follows(behavior) {
                walk.admit(target, behavior, &mut seen, &mut worklist);
            }
        }
    }
    walk.drain(&mut seen, &mut worklist);
    seen
}

struct Walk<'a> {
    dep_slices: &'a IdSlice<PackageID, DependencySlice>,
    metas: &'a IdSlice<PackageID, Meta>,
    deps: &'a IdSlice<DependencyID, Dependency>,
    resolutions: &'a IdSlice<DependencyID, OptionalPackageID>,
    skip: Skip<'a>,
    options: Options,
}

impl<'a> Walk<'a> {
    fn new(
        lockfile: &'a Lockfile,
        resolutions: &'a IdSlice<DependencyID, OptionalPackageID>,
        skip: Skip<'a>,
        options: Options,
    ) -> Walk<'a> {
        Walk {
            dep_slices: lockfile.packages.items_dependencies(),
            metas: lockfile.packages.items_meta(),
            deps: lockfile.buffers.dependencies.as_slice(),
            resolutions,
            skip,
            options,
        }
    }

    fn empty_seen(&self) -> IdSet<PackageID> {
        IdSet::init_empty(self.dep_slices.len()).unwrap_or_oom()
    }

    fn reach(&self, roots: &[PackageID]) -> IdSet<PackageID> {
        let mut seen = self.empty_seen();
        let mut worklist: Vec<PackageID> = Vec::new();
        for &root in roots {
            if mark(&mut seen, root) {
                worklist.push(root);
            }
        }
        self.drain(&mut seen, &mut worklist);
        seen
    }

    fn follows_workspace_edges(&self) -> bool {
        match self.skip {
            Skip::WorkspaceEdges => false,
            Skip::Nothing | Skip::OptionalEdgesTo(_) => true,
        }
    }

    fn follows_all(&self) -> bool {
        let options = &self.options;
        self.follows_workspace_edges()
            && options.dev
            && options.optional
            && options.peer
            && options.optional_peer
            && options.bundled
    }

    fn follows(&self, behavior: Behavior) -> bool {
        (self.follows_workspace_edges() || !behavior.is_workspace())
            && !(behavior.is_bundled() && !self.options.bundled)
            && self.options.group_enabled(behavior)
    }

    // As in `is_filtered_dependency_or_workspace`, libc only disables optional edges.
    fn admit(
        &self,
        target: PackageID,
        behavior: Behavior,
        seen: &mut IdSet<PackageID>,
        worklist: &mut Vec<PackageID>,
    ) {
        if seen.is_set(target) {
            return;
        }
        if behavior.contains(Behavior::OPTIONAL)
            && let Skip::OptionalEdgesTo(left_out) = self.skip
            && left_out.is_set(target)
        {
            return;
        }
        if let Some((cpu, os, libc)) = self.options.platform
            && self.metas[target].is_disabled(cpu, os, libc.for_dependency(behavior))
        {
            return;
        }
        seen.set(target);
        worklist.push(target);
    }

    // The edges of `parent` that the walk follows.
    fn edges(&self, parent: PackageID) -> impl Iterator<Item = (OptionalPackageID, Behavior)> {
        let slice = self.dep_slices[parent];
        let siblings = slice.get(self.deps);
        let follows_all = self.follows_all();
        slice.ids().filter_map(move |dep_id| {
            let dep = &self.deps[dep_id];
            let followed = follows_all
                || (self.follows(dep.behavior) && !self.options.omits_optional_peer(dep, siblings));
            followed.then(|| (self.resolutions[dep_id], dep.behavior))
        })
    }

    fn drain(&self, seen: &mut IdSet<PackageID>, worklist: &mut Vec<PackageID>) {
        while let Some(parent) = worklist.pop() {
            for (target, behavior) in self.edges(parent) {
                if let Some(target) = target.within_set(seen) {
                    self.admit(target, behavior, seen, worklist);
                }
            }
        }
    }
}
