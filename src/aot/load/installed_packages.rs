use std::borrow::Cow;

use bstr::{ByteSlice, ByteVec};
use bun_core::identifier::is_identifier_part;
use bun_core::strings;
use bun_sema::resolve::{CodeHost, ancestors, basename, contains_path, inside, parent_directory};
use bun_sema::session::Session;
use bun_sema_driver::host::from_native;
use bun_threading::Guarded;
use rustc_hash::FxHashMap;
use smallvec::SmallVec;

use super::plugin_modules::path_given_by_plugin;

const MAX_NAME_LENGTH: usize = 214;

type Name = Box<[u8]>;
type Folders<'p> = SmallVec<[&'p [u8]; 16]>;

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

fn is_node_modules(folder: &[u8]) -> bool {
    basename(folder).eq_ignore_ascii_case(b"node_modules")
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
    let (place, name_in_path) = if sources.iter().any(|it| folder_name.starts_with(it)) {
        (Place::CachedBySource, folder_name)
    } else if let Some(version) = version_in_cache(folder_name) {
        let end = scoped_name.len() - version.len();
        (Place::CachedByName, &scoped_name[..end])
    } else if is_node_modules(holder) && !is_scope(folder_name) {
        (Place::NodeModules, scoped_name)
    } else {
        return None;
    };
    Some(Package {
        folder,
        name_in_path,
        place,
    })
}

/// The innermost of `folders` comes first.
fn find_package<'p>(
    folders: &[&'p [u8]],
    has_manifest: impl Fn(&[u8]) -> bool,
) -> Option<Package<'p>> {
    let mut found: Option<Package<'p>> = None;
    for inner in folders.iter().rev().filter_map(|&it| package_at(it)) {
        // The cache can be in `node_modules`, and a package can have a folder that looks like one of the cache.
        let is_cache = |outer: Package<'_>| {
            has_manifest(inner.folder)
                || outer.place == Place::NodeModules && !has_manifest(outer.folder)
        };
        if inner.place == Place::NodeModules || found.is_none_or(is_cache) {
            found = Some(inner);
        }
    }
    found
}

fn is_allowed_in_name(character: char) -> bool {
    match character {
        '-' | '.' | '~' => true,
        '\u{200c}' | '\u{200d}' => false,
        _ => is_identifier_part(character as i32),
    }
}

fn is_package_name(text: &[u8]) -> bool {
    let is_part = |part: &[u8]| !part.is_empty() && part.chars().all(is_allowed_in_name);
    text.len() <= MAX_NAME_LENGTH
        && match text {
            [b'@', scoped @ ..] => strings::split_once_char(scoped, b'/')
                .is_some_and(|(scope, rest)| is_part(scope) && is_part(rest)),
            _ => is_part(text),
        }
}

fn printable(name_in_path: &[u8]) -> Name {
    let mut printable = Vec::with_capacity(name_in_path.len());
    for character in name_in_path.chars() {
        let is_quote = matches!(character, '\'' | '"' | '`');
        let is_punctuation = character.is_ascii_punctuation() && !is_quote;
        printable.push_char(match is_punctuation || is_allowed_in_name(character) {
            true => character,
            false => char::REPLACEMENT_CHARACTER,
        });
    }
    printable.into()
}

fn path_on_disk(path: &[u8]) -> Cow<'_, [u8]> {
    match path_given_by_plugin(path) {
        Some(given) if bun_paths::is_absolute(&given) => Cow::Owned(from_native(&given)),
        _ => Cow::Borrowed(path),
    }
}

/// Its path says nothing about who wrote it.
pub(crate) fn is_made_by_plugin(path: &[u8]) -> bool {
    path_given_by_plugin(path).is_some_and(|given| !bun_paths::is_absolute(&given))
}

/// In `node_modules`, or in a scope there, but in no package.
pub(crate) fn is_loose_in_node_modules(path: &[u8]) -> bool {
    let path = path_on_disk(path);
    let folder = parent_directory(&path);
    is_node_modules(folder)
        || is_scope(basename(folder)) && is_node_modules(parent_directory(folder))
}

/// The paths are in the format of the checker.
pub(crate) struct InstalledPackages<'h> {
    host: &'h dyn CodeHost,
    project_root: Vec<u8>,
    names_in_manifests: Guarded<FxHashMap<Box<[u8]>, Option<Name>>>,
}

impl<'h> InstalledPackages<'h> {
    pub(crate) fn new(host: &'h dyn CodeHost, native_project_root: &[u8]) -> Self {
        InstalledPackages {
            host,
            project_root: host.realpath(&from_native(native_project_root)),
            names_in_manifests: Guarded::default(),
        }
    }

    /// A package of the workspace isn't installed, only linked into `node_modules`.
    pub(crate) fn name_of_package_with(&self, path: &[u8]) -> Option<Name> {
        let path = path_on_disk(path);
        let folders = self.folders_around(&path);
        let package = find_package(&folders, |it| self.has_manifest(it))?;
        let below = &folders[..folders.partition_point(|it| it.len() > package.folder.len())];
        let name_below = || below.iter().rev().find_map(|it| self.name_in_manifest(it));
        if self.holds_project(package.folder) && name_below().is_some() {
            return None;
        }
        let in_path = package.name_in_path;
        let in_manifest = match package.place {
            // No package has such a name. Yarn keeps the packages in `.store`.
            Place::NodeModules if in_path.starts_with(b".") => name_below(),
            Place::NodeModules => None,
            // The cache itself may be what looks like a scope.
            Place::CachedByName if in_path.starts_with(b"@") => {
                let name = self.name_in_manifest(package.folder);
                name.filter(|it| **it == *basename(in_path))
            }
            Place::CachedByName => None,
            Place::CachedBySource => self.name_in_manifest(package.folder),
        };
        Some(in_manifest.unwrap_or_else(|| printable(in_path)))
    }

    /// The package with `path` has a manifest, and none of the other files.
    pub(crate) fn is_installed_apart_from<'p>(
        &self,
        path: &[u8],
        mut others: impl Iterator<Item = &'p [u8]>,
    ) -> bool {
        let path = path_on_disk(path);
        let folders = self.folders_around(&path);
        let Some(package) = find_package(&folders, |it| self.has_manifest(it)) else {
            return false;
        };
        let inside = &folders[..folders.partition_point(|it| it.len() >= package.folder.len())];
        let is_case_sensitive = self.host.is_case_sensitive();
        inside.iter().rev().any(|it| self.has_manifest(it))
            && !others.any(|it| contains_path(package.folder, &path_on_disk(it), is_case_sensitive))
    }

    fn has_manifest(&self, folder: &[u8]) -> bool {
        self.host.is_file(&inside(folder, b"package.json"))
    }

    pub(crate) fn name_of_linked_package_with(&self, path: &[u8]) -> Option<Name> {
        let path = path_on_disk(path);
        let folders = self.folders_around(&path);
        let mut folders = folders.iter().take_while(|it| !is_node_modules(it));
        folders.find_map(|it| self.name_in_manifest(it))
    }

    fn holds_project(&self, folder: &[u8]) -> bool {
        contains_path(folder, &self.project_root, self.host.is_case_sensitive())
    }

    /// What is above the project says nothing about a file in it.
    fn folders_around<'p>(&self, path: &'p [u8]) -> Folders<'p> {
        let is_in_project = contains_path(&self.project_root, path, self.host.is_case_sensitive());
        ancestors(parent_directory(path))
            .take_while(|folder| !is_in_project || !self.holds_project(folder))
            .collect()
    }

    fn name_in_manifest(&self, folder: &[u8]) -> Option<Name> {
        let known = self.names_in_manifests.lock().get(folder).cloned();
        known.unwrap_or_else(|| {
            let name = self.read_name(folder);
            (self.names_in_manifests.lock()).insert(folder.into(), name.clone());
            name
        })
    }

    fn read_name(&self, folder: &[u8]) -> Option<Name> {
        let path = inside(folder, b"package.json");
        let text = self.host.is_file(&path).then(|| self.host.read(&path))??;
        let session = Session::new();
        let manifest = (self.host).parse_runtime_package_json(session.arena(), &text)?;
        let (_, name) = manifest.as_object()?.iter().find(|it| it.0 == b"name")?;
        let name = name.as_str()?;
        is_package_name(name).then(|| name.into())
    }
}

#[cfg(test)]
mod tests {
    use bstr::BStr;

    use super::*;

    fn found(path: &str) -> Option<(&BStr, Place)> {
        let folders: Folders<'_> = ancestors(parent_directory(path.as_bytes())).collect();
        let has_manifest = |folder: &[u8]| {
            !basename(folder).ends_with(b"cache") && !strings::contains(folder, b"/fixtures/")
        };
        let package = find_package(&folders, has_manifest)?;
        Some((BStr::new(package.name_in_path), package.place))
    }

    fn expect_names(place: Place, names_by_folder: &[(&str, &str)]) {
        for (folder, name) in names_by_folder {
            for file in ["index.js", "lib/deep/index.js", "lib/node_modules/file.js"] {
                let path = format!("{folder}/{file}");
                assert_eq!(found(&path), Some((BStr::new(name), place)), "{path}");
            }
        }
    }

    #[test]
    fn package_in_node_modules_is_named_by_its_innermost_folder() {
        let names_by_folder = [
            ("/p/node_modules/a", "a"),
            ("/p/Node_Modules/a", "a"),
            ("/node_modules/a", "a"),
            ("/p/node_modules/@scope/a", "@scope/a"),
            ("/p/node_modules/a/node_modules/b", "b"),
            ("/p/node_modules/.bun/a@1.0.0/node_modules/a", "a"),
            ("/p/node_modules/.prisma/client", ".prisma"),
            ("/p/node_modules/a/fixtures/b@1.0.0@@@1", "a"),
            ("/p/node_modules/a/fixtures/@G@1a2b", "a"),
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
            ("/c/node_modules/a@1.0.0@@@1", "a"),
            ("/c/node_modules/@scope/a@1.0.0@@@1", "@scope/a"),
            ("/lib/node_modules/bun/install/cache/a@1.0.0@@@1", "a"),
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
            ("/c/node_modules/@G@1a2b", "@G@1a2b"),
            ("/lib/node_modules/bun/install/cache/@G@1a2b", "@G@1a2b"),
        ];
        expect_names(Place::CachedBySource, &names_by_folder);
    }

    #[test]
    fn other_files_are_in_no_package() {
        let is_loose_by_path = [
            ("/p/a.js", false),
            ("/p/packages/a/index.js", false),
            ("/p/packages/@scope/a/index.js", false),
            ("/p/packages/@scope/file.js", false),
            ("/p/packages/a@@@1/index.js", false),
            ("/p/packages/a@1.0.0/index.js", false),
            ("/p/packages/a@1.0.0@@@b/index.js", false),
            ("/p/packages/a/@G@1a2b", false),
            ("/p/node_modules/file.js", true),
            ("/p/node_modules/@scope/file.js", true),
        ];
        for (path, is_loose) in is_loose_by_path {
            assert_eq!(found(path), None, "{path}");
            assert_eq!(
                is_loose_in_node_modules(path.as_bytes()),
                is_loose,
                "{path}"
            );
        }
    }

    #[test]
    fn only_a_name_is_taken_from_a_manifest() {
        for name in ["a", "_a", "JSONStream", "a.b-c~d", "@scope/a", "größe"] {
            assert!(is_package_name(name.as_bytes()), "{name}");
        }
        let too_long = "a".repeat(MAX_NAME_LENGTH + 1);
        let others = [
            "",
            " ",
            "a b",
            "a'b",
            "a:b",
            "a/b",
            "a@1",
            "@a",
            "@/a",
            "@a/",
            "@a/b/c",
            "\x1b[2J",
            "\u{9b}2J",
            "\u{202e}a",
            &too_long,
        ];
        for text in others {
            assert!(!is_package_name(text.as_bytes()), "{text:?}");
        }
        assert!(!is_package_name(b"a\xff"));
    }

    #[test]
    fn name_of_a_folder_is_one_visible_word() {
        let names = [
            "@scope/größe",
            "gro\u{308}ße",
            "@G@1a+2b_patch_hash=3c",
            ".prisma",
            "$app",
            "a!b",
        ];
        for name in names {
            assert_eq!(BStr::new(&printable(name.as_bytes())), name);
        }
        let invisible = "\u{ad}\u{200b}\u{200d}\u{200f}\u{2028}\u{202e}\u{2066}\u{feff}";
        for character in " '\"`\x1b\n\x7f\u{9b}".chars().chain(invisible.chars()) {
            let name = format!("a{character}b");
            assert_eq!(BStr::new(&printable(name.as_bytes())), "a\u{fffd}b");
        }
        assert_eq!(BStr::new(&printable(b"a\xffb")), "a\u{fffd}b");
    }
}
