//! Packages that were installed or cached without a record of their integrity. An install replaces them once.

use bun_core::{ZBox, fmt as bun_fmt};
use bun_paths::Path;
use bun_sys::{self as sys, Dir, EntryKind, Fd, walker_skippable};

use crate::content_key::ContentKey;
use crate::isolated_install::store::entry::fmt_store_key;
use crate::lockfile_real::tree;
use crate::package_install::{BUN_TAG, is_link};
use crate::package_manager_real::{directories, patch_package};
use crate::resolution::Kind;
use crate::{PackageID, PackageManager, ResolutionTag};

/// Returns true if `folder` has the version or commit that the lockfile pins, and no integrity.
pub(crate) fn is_older_copy(manager: &PackageManager, id: PackageID, folder: &[u8]) -> bool {
    let Ok(dir) = Dir::open(folder) else {
        return false;
    };
    let lockfile = &*manager.lockfile;
    let pkg = lockfile.packages.get(id.index());
    let tag = sys::File::read_from(dir.fd(), BUN_TAG);
    let is_older = match pkg.resolution.kind() {
        Kind::Npm(npm) => {
            let buf = lockfile.buffers.string_bytes.as_slice();
            tag.is_err()
                && pkg.meta.integrity.tag.is_supported()
                && !manager.skips_verify(ResolutionTag::Npm)
                && crate::prune::is_npm_version(&dir, pkg.name.slice(buf), npm.version, buf)
        }
        Kind::Github(repo) => tag.is_ok_and(|tag| tag == lockfile.str(&repo.resolved)),
        _ => false,
    };
    is_older && !is_link(folder)
}

/// The entry that an older Bun made, whose name has no `ContentKey`.
pub(crate) fn open_older_cache_entry(manager: &PackageManager, id: PackageID) -> Option<Dir> {
    let lockfile = &*manager.lockfile;
    let pkg = lockfile.packages.get(id.index());
    if !matches!(
        pkg.resolution.tag,
        ResolutionTag::Npm | ResolutionTag::Github
    ) {
        return None;
    }
    let name = directories::unpatched_folder_name(manager, id);
    let mut name = ContentKey::strip_from(name.as_bytes()).to_vec();
    let patch_key = patch_package::string_hash(&patch_package::patch_key_of(lockfile, &pkg));
    if let Some(patch) = lockfile.patched_dependencies.get(&patch_key) {
        name.extend_from_slice(directories::PATCH_HASH_PREFIX);
        name.extend_from_slice(format!("{:x}", patch.patchfile_hash()?).as_bytes());
    }
    let cache = directories::cache_directory_if_open()?;
    cache.handle.open_at(&name).ok()
}

/// Covers every tree at once, because a nested package is deleted with the one it is in.
#[cold]
pub(crate) fn before_replacing_hoisted(manager: &PackageManager) {
    let lockfile = &*manager.lockfile;
    let mut trees = tree::Iterator::<{ tree::IteratorPathStyle::NodeModules }>::init(lockfile);
    while let Some(tree) = trees.next() {
        let path = Path::from_parts(&[bun_core::top_level_dir(), tree.relative_path]);
        if crate::linked_trees::escaping_link(lockfile, tree.tree_id, &path).is_some() {
            continue;
        }
        for &row in tree.dependencies {
            let alias = lockfile.str(&lockfile.buffers.dependencies[row].name);
            if let Some(id) = lockfile.buffers.resolutions[row].get()
                && crate::package_installer::alias_is_safe_install_target(alias)
            {
                before_replacing(manager, id, &Path::from_parts(&[&path, alias]));
            }
        }
    }
}

/// Saves the edits that `bun patch` has not committed. `folder` is absolute.
#[cold]
pub(crate) fn before_replacing(manager: &PackageManager, id: PackageID, folder: &[u8]) {
    if !is_older_copy(manager, id, folder) {
        return;
    }
    let is_silent = manager.options.log_level.is_silent();
    static ANNOUNCE: std::sync::Once = std::sync::Once::new();
    if !is_silent {
        ANNOUNCE.call_once(|| {
            bun_core::note!(
                "reinstalling packages whose integrity is not recorded in node_modules"
            );
        });
    }
    let (Some(entry), Ok(copy)) = (open_older_cache_entry(manager, id), Dir::open(folder)) else {
        return;
    };
    if !is_edited(&copy, &entry) {
        return;
    }

    let pkg = manager.lockfile.packages.get(id.index());
    let key = fmt_store_key(
        pkg.name,
        &pkg.resolution,
        &manager.lockfile.buffers.string_bytes,
    );
    let saved = format!("node_modules/.bun-edits-{:016x}", bun_core::fast_random());
    let to = Path::from_parts(&[bun_core::top_level_dir(), saved.as_bytes()]);
    let key = bun_fmt::for_terminal(key);
    match patch_package::copy_cache_entry(Fd::cwd(), b"", folder, &to) {
        Ok(()) if is_silent => {}
        Ok(()) => bun_core::warn!("{} has local changes. Saved a copy in {}", key, saved),
        Err(err) => {
            bun_core::Output::err(err, "failed to save the local changes to {}", (key,));
            bun_core::Global::exit(1);
        }
    }
}

fn is_edited(copy: &Dir, entry: &Dir) -> bool {
    let manifest = ZBox::from_bytes(b"package.json");
    let inode = |dir: &Dir| {
        sys::fstatat(dir, &manifest)
            .ok()
            .map(|st| (st.st_dev, st.st_ino))
    };
    // `bun patch` makes a copy that shares no file with the cache.
    if inode(copy).is_some_and(|file| Some(file) == inode(entry)) {
        return false;
    }
    let read = |dir: &Dir, path: &Path| sys::File::read_from(dir.fd(), path).ok();
    let nested: [&bun_paths::OSPathSlice; 1] = [bun_paths::os_path_literal!("node_modules")];
    any_file(entry, &[], &|path| read(copy, path) != read(entry, path))
        || any_file(copy, &nested, &|path| !sys::exists_at(entry.fd(), path))
}

/// Also true if `dir` can't be listed.
fn any_file(
    dir: &Dir,
    skip_dirs: &[&bun_paths::OSPathSlice],
    test: &dyn Fn(&Path) -> bool,
) -> bool {
    let mut walker = walker_skippable::walk(dir.fd(), &[], skip_dirs);
    walker.resolve_unknown_entry_types = true;
    loop {
        match walker.next() {
            Ok(Some(file))
                if file.kind != EntryKind::File || !test(&Path::from(&file.path[..])) => {}
            Ok(None) => return false,
            _ => return true,
        }
    }
}
