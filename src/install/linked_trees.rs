//! Trees that the hoisted linker leaves alone, because a linked package brings its own `node_modules`.

use bun_core::fmt::quote;
use bun_paths::Path;
use bun_semver::Version;
use bun_sys::{self as sys, Dir};

use crate::dependency::Behavior;
use crate::lockfile_real::package::PackageColumns;
use crate::lockfile_real::{Lockfile, tree};
use crate::package_installer::{abs_node_modules_path, alias_is_safe_install_target};
use crate::package_manager_real::patch_package;
use crate::resolution::Kind;
use crate::{BuntagHashBuf, DependencyID, PackageID, ResolutionTag, buntaghashbuf_make};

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
}

impl Skipped {
    /// Empties the install trees of `link:` packages.
    pub(crate) fn init(lockfile: &mut Lockfile) -> Self {
        let mut skipped = Self::default();
        for id in tree::Id::range(0..lockfile.buffers.trees.len()) {
            if lockfile.tree_owner_tag(id) == Some(ResolutionTag::Symlink) {
                skipped.add(lockfile, id);
            }
        }
        skipped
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

fn patch_hash(lockfile: &Lockfile, id: PackageID) -> Option<u64> {
    let pkg = lockfile.packages.get(id.index());
    if !pkg.resolution.tag.can_enqueue_install_task() {
        return None;
    }
    let key = patch_package::string_hash(&patch_package::patch_key_of(lockfile, &pkg));
    lockfile.patched_dependencies.get(&key)?.patchfile_hash()
}

fn rows(lockfile: &Lockfile, id: tree::Id) -> &[DependencyID] {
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

fn parent(path: &[u8]) -> &[u8] {
    bun_paths::dirname(path).unwrap_or_default()
}

fn real_path(dir: &[u8]) -> Option<Vec<u8>> {
    let real = sys::get_fd_path_owned(Dir::open(dir).ok()?.fd()).ok()?;
    Some(real.to_vec())
}
