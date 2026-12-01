use bun_core::strings;
use bun_sema::resolve::{CodeHost, ancestors, basename, inside, parent_directory};
use bun_sema::session::Session;
use bun_sema_driver::host::from_native;
use bun_threading::Guarded;
use rustc_hash::FxHashMap;
use smallvec::SmallVec;

const MAX_NAME_LENGTH: usize = 214;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
enum Place {
    NodeModules,
    /// In the cache of `bun install`, which can link to it: `a@1.0.0@@@1`.
    CachedByName,
    /// `@G@1a2b`, `@GH@owner-a-1a2b@@@1` or `@T@sha512-1a2b@@@1`.
    CachedBySource,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
struct Package<'p> {
    folder: &'p [u8],
    name_in_path: &'p [u8],
    place: Place,
}

fn is_scope(folder_name: &[u8]) -> bool {
    matches!(folder_name, [b'@', rest @ ..] if !strings::contains_char(rest, b'@'))
}

/// What follows the `a` of `a@1.0.0@@@1`.
fn version_in_cache(folder_name: &[u8]) -> Option<&[u8]> {
    let (package, version) = strings::split_once_char(folder_name, b'@')?;
    let (_, version_of_cache) = strings::rsplit_once(version, b"@@@")?;
    let starts_with_digit = |text: &[u8]| text.first().is_some_and(u8::is_ascii_digit);
    (!package.is_empty() && starts_with_digit(version) && starts_with_digit(version_of_cache))
        .then(|| &folder_name[package.len()..])
}

fn package_at(folder: &[u8]) -> Option<Package<'_>> {
    let (folder_name, parent) = (basename(folder), parent_directory(folder));
    let (holder, scoped_name) = match is_scope(basename(parent)) {
        true => {
            let start = parent.len() - basename(parent).len();
            (parent_directory(parent), &folder[start..])
        }
        false => (parent, folder_name),
    };
    let sources: [&[u8]; 3] = [b"@G@", b"@GH@", b"@T@"];
    let (place, name_in_path) = if basename(holder) == b"node_modules" {
        (Place::NodeModules, scoped_name)
    } else if sources.iter().any(|it| folder_name.starts_with(it)) {
        (Place::CachedBySource, folder_name)
    } else {
        let end = scoped_name.len() - version_in_cache(folder_name)?.len();
        (Place::CachedByName, &scoped_name[..end])
    };
    Some(Package {
        folder,
        name_in_path,
        place,
    })
}

fn find_package<'p>(
    path: &'p [u8],
    project_root: &[u8],
    has_manifest: impl Fn(&[u8]) -> bool,
) -> Option<Package<'p>> {
    let folders: SmallVec<[&[u8]; 16]> = ancestors(parent_directory(path))
        .take_while(|folder| bun_paths::strip_prefix(project_root, folder).is_none())
        .collect();
    let mut found: Option<Package<'p>> = None;
    for inner in folders.into_iter().rev().filter_map(package_at) {
        // The cache can be in `node_modules`, and a package can have a folder that looks like one of the cache.
        let is_cache =
            |outer: Package<'_>| outer.place == Place::NodeModules && !has_manifest(outer.folder);
        if inner.place == Place::NodeModules || found.is_none_or(is_cache) {
            found = Some(inner);
        }
    }
    found
}

/// The paths are in the format of the checker.
pub(crate) struct InstalledPackages<'h> {
    host: &'h dyn CodeHost,
    project_root: Vec<u8>,
    names_in_manifests: Guarded<FxHashMap<Box<[u8]>, Option<Box<[u8]>>>>,
}

impl<'h> InstalledPackages<'h> {
    pub(crate) fn new(host: &'h dyn CodeHost, native_project_root: &[u8]) -> Self {
        InstalledPackages {
            host,
            project_root: from_native(native_project_root),
            names_in_manifests: Guarded::default(),
        }
    }

    /// A package of the workspace isn't installed, only linked into `node_modules`.
    pub(crate) fn name_of_package_with(&self, path: &[u8]) -> Option<Box<[u8]>> {
        let has_manifest = |folder: &[u8]| self.host.is_file(&inside(folder, b"package.json"));
        let package = find_package(path, &self.project_root, has_manifest)?;
        let in_manifest = (package.place == Place::CachedBySource).then(|| {
            let mut names = self.names_in_manifests.lock();
            let known = names.entry(package.folder.into());
            known
                .or_insert_with(|| self.read_name(package.folder))
                .clone()
        });
        Some((in_manifest.flatten()).unwrap_or_else(|| package.name_in_path.into()))
    }

    fn read_name(&self, folder: &[u8]) -> Option<Box<[u8]>> {
        let path = inside(folder, b"package.json");
        let text = self.host.is_file(&path).then(|| self.host.read(&path))??;
        let session = Session::new();
        let manifest = (self.host).parse_runtime_package_json(session.arena(), &text)?;
        let (_, name) = manifest.as_object()?.iter().find(|it| it.0 == b"name")?;
        let name = name.as_str()?;
        let can_be_printed = |byte: &u8| byte.is_ascii() && !byte.is_ascii_control();
        ((1..=MAX_NAME_LENGTH).contains(&name.len()) && name.iter().all(can_be_printed))
            .then(|| name.into())
    }
}

#[cfg(test)]
mod tests {
    use bstr::BStr;

    use super::*;

    fn found<'p>(path: &'p str, project_root: &str) -> Option<(&'p BStr, Place)> {
        let has_manifest = |folder: &[u8]| !basename(folder).ends_with(b"cache");
        let package = find_package(path.as_bytes(), project_root.as_bytes(), has_manifest)?;
        Some((BStr::new(package.name_in_path), package.place))
    }

    fn expect_names(place: Place, names_by_folder: &[(&str, &str)]) {
        for (folder, name) in names_by_folder {
            for file in ["index.js", "lib/deep/index.js", "lib/node_modules/file.js"] {
                let path = format!("{folder}/{file}");
                let expected = Some((BStr::new(name), place));
                assert_eq!(found(&path, "/p"), expected, "{path}");
            }
        }
    }

    #[test]
    fn package_in_node_modules_is_named_by_its_innermost_folder() {
        let names_by_folder = [
            ("/p/node_modules/a", "a"),
            ("/node_modules/a", "a"),
            ("/p/node_modules/@scope/a", "@scope/a"),
            ("/p/node_modules/a/node_modules/b", "b"),
            ("/p/node_modules/.bun/a@1.0.0/node_modules/a", "a"),
            ("/p/node_modules/.prisma/client", ".prisma"),
            ("/p/node_modules/a/fixtures/b@1.0.0@@@1", "a"),
            ("/p/node_modules/a/@G@1a2b", "a"),
            ("/c/a@1.0.0@@@1/node_modules/bundled", "bundled"),
        ];
        expect_names(Place::NodeModules, &names_by_folder);
    }

    #[test]
    fn cached_package_of_a_registry_is_named_by_its_folder() {
        let names_by_folder = [
            ("/c/a@1.0.0@@@1", "a"),
            ("/a@1.0.0@@@1", "a"),
            ("/c/@scope/a@1.0.0@@@1", "@scope/a"),
            ("/c/a@1.0.0-1a2b+3C4D@@@1", "a"),
            ("/c/a@1.0.0@@example.com@@@1", "a"),
            ("/c/a@1.0.0@@@1_patch_hash=1a2b", "a"),
            ("/c/a@1.0.0@@@1/fixtures/b@1.0.0@@@1", "a"),
            ("/c/a@1.0.0@@@1/fixtures/@G@1a2b", "a"),
            ("/p/node_modules/.cache/a@1.0.0@@@1", "a"),
            ("/p/node_modules/bun-cache/@scope/a@1.0.0@@@1", "@scope/a"),
        ];
        expect_names(Place::CachedByName, &names_by_folder);
    }

    #[test]
    fn folder_of_another_cached_package_lacks_the_name() {
        let names_by_folder = [
            ("/c/@G@1a2b", "@G@1a2b"),
            ("/c/@G@1a2b_patch_hash=3c", "@G@1a2b_patch_hash=3c"),
            ("/c/@GH@owner-a-1a2b@@@1", "@GH@owner-a-1a2b@@@1"),
            ("/c/@T@sha512-1a2b@@@1", "@T@sha512-1a2b@@@1"),
            ("/p/node_modules/.bun-cache/@G@1a2b", "@G@1a2b"),
        ];
        expect_names(Place::CachedBySource, &names_by_folder);
    }

    #[test]
    fn other_files_are_in_no_package() {
        let paths = [
            "/p/a.js",
            "/p/packages/a/index.js",
            "/p/packages/@scope/a/index.js",
            "/p/packages/a@@@1/index.js",
            "/p/packages/a@1.0.0/index.js",
            "/p/packages/a@1.0.0@@@b/index.js",
            "/p/packages/a/@G@1a2b",
            "/p/node_modules/file.js",
        ];
        for path in paths {
            assert_eq!(found(path, "/p"), None, "{path}");
        }
    }

    #[test]
    fn folder_that_holds_the_project_is_no_package() {
        for above in ["/c/a@1.0.0@@@1", "/c/@G@1a2b", "/c/node_modules/a"] {
            for root in [above.to_owned(), format!("{above}/p")] {
                assert_eq!(found(&format!("{root}/packages/b/b.js"), &root), None);
                let installed = format!("{root}/node_modules/b/b.js");
                let expected = Some((BStr::new("b"), Place::NodeModules));
                assert_eq!(found(&installed, &root), expected);
            }
        }
        let beside = found("/c/node_modules/ab/ab.js", "/c/node_modules/a");
        assert_eq!(beside, Some((BStr::new("ab"), Place::NodeModules)));
    }
}
