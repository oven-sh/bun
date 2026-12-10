//! What a build asks so that an executable finds its compiled files by the names of their packages.

use bun_sort::SharedSort;
use core::ops::DerefMut;

use bun_ast::{ImportKind, Log};
use bun_core::scoped::SetForScope;
use bun_core::strings;
use bun_paths::{Path, is_sep, to_portable};

use crate::compiled_program::{
    ENDS_SEARCH, KEYS_OF_EXPORTS, LEADS_OUTSIDE, LEADS_OUTSIDE_AS_FOLDER, compare_source_paths,
    is_given_by_key, is_in_directory, public_path_from_root, sorts_before_directory_contents,
};
use crate::package_json::{ExportsMap, Package};
use crate::resolver::{Resolver, TSConfigRef, rewritten_file_extensions};

/// A file or a folder: where it is on the disk of the build, and where in the executable.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub struct BuildPaths<'a> {
    pub source_path: &'a [u8],
    pub public_path: &'a [u8],
}

/// `compiled_program::CompiledPackageName`, with positions in the list of entry points that was asked about.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct PackageName {
    pub public_path: Vec<u8>,
    pub required: Option<u32>,
    pub imported: Option<u32>,
    pub is_hidden_from_require: bool,
    pub is_hidden_from_import: bool,
}

/// A name that the build asked for from `directory`, and that the "exports" of its package turned away.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct RefusedName {
    pub directory: Vec<u8>,
    pub specifier: Vec<u8>,
    pub is_require: bool,
}

/// `compiled_program::CompiledPathAlias`
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct PathAlias {
    pub folder: Vec<u8>,
    pub key: Vec<u8>,
    pub target: Vec<u8>,
    pub is_base_url: bool,
}

/// A name that leads to a compiled file of the program, which need not be an entry point: public paths.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct FurtherPackageName {
    pub path: Vec<u8>,
    pub required: Option<Vec<u8>>,
    pub imported: Option<Vec<u8>>,
    /// The name is that of a package with `exports`: below it only what is written down is found.
    pub hides_other_paths: bool,
}

/// The files that `require` and `import` find under a name on the disk of the build, compiled or not.
#[derive(PartialEq)]
struct FoundFiles {
    required: Option<Vec<u8>>,
    imported: Option<Vec<u8>>,
}

/// The compiled files, in the order of the paths of their sources.
struct CompiledFiles<'a> {
    by_source_path: Vec<BuildPaths<'a>>,
}

impl<'a> CompiledFiles<'a> {
    fn new(files: &[BuildPaths<'a>]) -> CompiledFiles<'a> {
        let mut by_source_path = files.to_vec();
        // A file that an attribute asks for too stands a second time, under its path, a question mark and the name of the form. A name leads to the code.
        by_source_path.shared_sort_by(|a, b| {
            compare_source_paths(a.source_path, b.source_path)
                .then(a.public_path.len().cmp(&b.public_path.len()))
        });
        by_source_path.dedup_by(|later, earlier| {
            compare_source_paths(later.source_path, earlier.source_path).is_eq()
        });
        CompiledFiles { by_source_path }
    }

    fn public_path_of(&self, source_path: &[u8]) -> Option<&'a [u8]> {
        let files = &self.by_source_path;
        let position = files
            .binary_search_by(|file| compare_source_paths(file.source_path, source_path))
            .ok()?;
        Some(files[position].public_path)
    }

    /// The path inside `directory` of each file below it, as a package.json writes it: `/lib/a.js`.
    fn paths_below(&self, directory: &[u8]) -> impl Iterator<Item = Vec<u8>> {
        let files = &self.by_source_path;
        let start = files
            .partition_point(|file| sorts_before_directory_contents(file.source_path, directory));
        files[start..]
            .iter()
            .take_while(move |file| is_in_directory(file.source_path, directory))
            .map(move |file| to_portable(&file.source_path[directory.len()..]).into_owned())
    }

    /// What is written down under `path` for a name that leads to `found`: of those files the compiled ones.
    fn name(
        &self,
        path: Vec<u8>,
        found: &FoundFiles,
        hides_other_paths: bool,
    ) -> FurtherPackageName {
        let compiled = |file: &Option<Vec<u8>>| {
            let public_path = self.public_path_of(file.as_deref()?)?;
            Some(public_path.to_vec())
        };
        FurtherPackageName {
            path,
            required: compiled(&found.required),
            imported: compiled(&found.imported),
            hides_other_paths,
        }
    }
}

/// `names` in the order of their paths, each path once: of two with one path the first.
pub fn merge_further_names(mut names: Vec<FurtherPackageName>) -> Vec<FurtherPackageName> {
    names.shared_sort_by(|a, b| a.path.cmp(&b.path));
    names.dedup_by(|later, earlier| later.path == earlier.path);
    names
}

/// Of `names`, which are in the order of their paths, what leads to one of `entry_points`, their public paths: a name tells the path of the file that it leads to, and an executable that hides its sources tells the path of no other file.
pub fn keep_names_of_entry_points(
    mut names: Vec<FurtherPackageName>,
    entry_points: &[&[u8]],
) -> Vec<FurtherPackageName> {
    let entry_point = |file: Option<Vec<u8>>| {
        file.filter(|file| {
            entry_points
                .iter()
                .any(|entry_point| *entry_point == &file[..])
        })
    };
    let holds_keys = |name: &FurtherPackageName| name.path.ends_with(KEYS_OF_EXPORTS);
    // A name that leads to no compiled file says that it is not read without its `.js`. It is a key of the `exports`, and stays with them.
    let leads_nowhere = |name: &FurtherPackageName| {
        name.required.is_none() && name.imported.is_none() && !name.hides_other_paths
    };
    let led_nowhere: Vec<bool> = names.iter().map(leads_nowhere).collect();
    for name in names.iter_mut().filter(|name| !holds_keys(name)) {
        name.required = entry_point(name.required.take());
        name.imported = entry_point(name.imported.take());
    }
    let leads_to_one = |name: &FurtherPackageName| {
        !holds_keys(name) && (name.required.is_some() || name.imported.is_some())
    };
    let found: Vec<Vec<u8>> = names
        .iter()
        .filter(|name| leads_to_one(name))
        .map(|name| name.path.clone())
        .collect();
    // A package still hides the paths that its `exports` do not list where one of them is found.
    let holds_one = |package: &[u8]| {
        let below = [package, b"/"].concat();
        let start = found.partition_point(|path| path[..] < below[..]);
        let holds_name = found
            .get(start)
            .is_some_and(|path| path.starts_with(&below));
        holds_name || entry_points.iter().any(|file| file.starts_with(&below))
    };
    let is_kept = |name: &FurtherPackageName| {
        // The keys of its `exports` stay with it: they are no paths of files.
        let package = name.path.strip_suffix(KEYS_OF_EXPORTS);
        let hides = name.hides_other_paths || package.is_some();
        leads_to_one(name) || (hides && holds_one(package.unwrap_or(&name.path)))
    };
    let kept_packages: Vec<Vec<u8>> = names
        .iter()
        .filter(|name| name.hides_other_paths && is_kept(name))
        .map(|name| [&name.path[..], b"/"].concat())
        .collect();
    let kept = names
        .iter()
        .zip(&led_nowhere)
        .filter(|&(name, &led_nowhere)| {
            let is_of_kept_package = || kept_packages.iter().any(|it| name.path.starts_with(it));
            is_kept(name) || (led_nowhere && is_of_kept_package())
        });
    kept.map(|(name, _)| name.clone()).collect()
}

/// The folders above the root directory of the build, up to the one that the mount of the executable stands for, each with its public path. One of them may hold a `node_modules` and no compiled file.
fn list_folders_above_root(
    root: BuildPaths<'_>,
    levels_above_root: usize,
) -> Vec<(Vec<u8>, Vec<u8>)> {
    // The build may spell the root directory with forward slashes, and `parent()` goes by those of the host.
    let folder = bun_paths::to_native(root.source_path);
    let mut folder = parent(bun_paths::without_trailing_sep(&folder));
    let mut above = Vec::new();
    for level in 1..=levels_above_root {
        let Some(source_path) = folder else {
            break;
        };
        let public_path =
            public_path_from_root(root.public_path, levels_above_root, &b"../".repeat(level));
        above.push((source_path.to_vec(), public_path));
        folder = parent(source_path);
    }
    above
}

/// The subpaths under which the `exports` of a package may give the compiled file at `path` in it, which the resolver is then asked for: it gives a target that names no file its extension.
fn list_subpaths_of_file(exports: &ExportsMap, path: &[u8]) -> Vec<Vec<u8>> {
    let (folder, base) = path.split_at(path.len() - last_component(path).len());
    let mut spellings = vec![path.to_vec()];
    let other_names = list_other_names(base);
    spellings.extend(other_names.iter().map(|name| [folder, &name[..]].concat()));
    let by_exports = spellings.iter();
    by_exports
        .flat_map(|spelling| exports.subpaths_that_lead_to(spelling))
        .collect()
}

const NODE_MODULES: &[u8] = b"node_modules";

fn last_component(path: &[u8]) -> &[u8] {
    &path[path
        .iter()
        .rposition(|&byte| is_sep(byte))
        .map_or(0, |separator| separator + 1)..]
}

fn parent(path: &[u8]) -> Option<&[u8]> {
    let separator = path.iter().rposition(|&byte| is_sep(byte))?;
    (separator > 0).then_some(&path[..separator])
}

/// The name of the package that the file belongs to by its place below the innermost `node_modules`.
fn find_name_of_package(file: &[u8]) -> Option<Vec<u8>> {
    let mut below: [&[u8]; 2] = [b"", b""];
    let mut folder = parent(file)?;
    while last_component(folder) != NODE_MODULES {
        below = [last_component(folder), below[0]];
        folder = parent(folder)?;
    }
    match below {
        [b"", _] => None,
        [scope, b""] if scope.starts_with(b"@") => None,
        [scope, name] if scope.starts_with(b"@") => Some([scope, b"/", name].concat()),
        [name, _] => Some(name.to_vec()),
    }
}

/// What is left of `path` behind `folder`. The compiler writes `C:/a/b.js` where the resolver writes `C:\a\b.js`.
fn strip_folder<'p>(path: &'p [u8], folder: &[u8]) -> Option<&'p [u8]> {
    let (start, rest) = path.split_at_checked(folder.len())?;
    compare_source_paths(start, folder).is_eq().then_some(rest)
}

/// The folder and those above it for as long as both of its paths go up together.
fn with_folders_above<'a>(folder: BuildPaths<'a>) -> impl Iterator<Item = BuildPaths<'a>> {
    core::iter::successors(Some(folder), |folder| {
        if last_component(folder.source_path) != last_component(folder.public_path) {
            return None;
        }
        Some(BuildPaths {
            source_path: parent(folder.source_path)?,
            public_path: parent(folder.public_path)?,
        })
    })
}

/// `list_places`, and of `above_root`, which `list_folders_above_root` lists, those that it lacks.
fn list_places_with<'a>(
    folders: &[BuildPaths<'a>],
    above_root: &'a [(Vec<u8>, Vec<u8>)],
) -> Vec<BuildPaths<'a>> {
    let mut places = list_places(folders);
    let listed = places.len();
    for (source_path, public_path) in above_root {
        let is_listed = places[..listed]
            .binary_search_by(|place| place.source_path.cmp(source_path))
            .is_ok();
        if !is_listed && last_component(source_path) != NODE_MODULES {
            places.push(BuildPaths {
                source_path,
                public_path,
            });
        }
    }
    places.shared_sort();
    places
}

/// The folders and those above them, but for `node_modules` folders. A folder comes after those above it.
fn list_places<'a>(folders: &[BuildPaths<'a>]) -> Vec<BuildPaths<'a>> {
    let mut places: Vec<BuildPaths<'a>> = folders
        .iter()
        .copied()
        .flat_map(with_folders_above)
        .collect();
    places.retain(|place| last_component(place.source_path) != NODE_MODULES);
    places.shared_sort();
    places.dedup();
    places
}

fn is_inside_node_modules(folder: &[u8]) -> bool {
    folder
        .split(|&byte| is_sep(byte))
        .any(|component| component == NODE_MODULES)
}

/// `path` as a specifier relative to `folder`. Both are absolute.
fn to_relative_specifier(folder: &[u8], path: &[u8]) -> Option<Vec<u8>> {
    let relative: &[u8] = &bun_paths::Path::relative(folder, path).into_portable();
    if bun_paths::is_absolute(relative) {
        return None;
    }
    match relative.starts_with(b"../") || relative == b".." {
        true => Some(relative.to_vec()),
        false => Some([b"./", relative].concat()),
    }
}

/// The names that the program itself writes for `entry_points`: the public path that each would have as a file, and the file that it leads to.
pub fn list_written_names(
    written: &[BuildPaths<'_>],
    entry_points: &[BuildPaths<'_>],
) -> Vec<PackageName> {
    let mut names = Vec::new();
    for name in written {
        let is_named = |entry_point: &BuildPaths<'_>| {
            compare_source_paths(entry_point.source_path, name.source_path).is_eq()
        };
        let Some(position) = entry_points.iter().position(is_named) else {
            continue;
        };
        names.push(PackageName {
            public_path: to_portable(name.public_path).into_owned(),
            required: Some(position as u32),
            imported: Some(position as u32),
            is_hidden_from_require: false,
            is_hidden_from_import: false,
        });
    }
    names.shared_sort_by(|a, b| a.public_path.cmp(&b.public_path));
    names.dedup_by(|later, earlier| later.public_path == earlier.public_path);
    names
}

/// What may stand behind the name of a file where a program writes the name without it.
const SPELLINGS: [&[u8]; 11] = [
    b"", b".tsx", b".ts", b".mts", b".cts", b".jsx", b".js", b".mjs", b".cjs", b".json", b".node",
];

/// The names other than its own under which the executable finds a file called `base`: without its extension, and with the extension of JavaScript that its extension of TypeScript stands for.
fn list_other_names(base: &[u8]) -> Vec<Vec<u8>> {
    let Some(dot) = strings::last_index_of_char(base, b'.').filter(|&dot| dot > 0) else {
        return Vec::new();
    };
    let (stem, extension) = base.split_at(dot);
    let written: &[&[u8]] = match extension {
        b".ts" | b".tsx" => &[b"", b".js", b".jsx"],
        b".mts" => &[b"", b".js", b".jsx", b".mjs"],
        b".cts" => &[b"", b".cjs"],
        _ => &[b""],
    };
    written.iter().map(|&it| [stem, it].concat()).collect()
}

/// `names` and `hidden`, each name once.
pub fn add_hidden_names(mut names: Vec<PackageName>, hidden: Vec<PackageName>) -> Vec<PackageName> {
    names.extend(hidden);
    names.shared_sort_by(|a, b| a.public_path.cmp(&b.public_path));
    names.dedup_by(|later, earlier| {
        let is_same = later.public_path == earlier.public_path;
        earlier.is_hidden_from_require |= is_same && later.is_hidden_from_require;
        earlier.is_hidden_from_import |= is_same && later.is_hidden_from_import;
        is_same
    });
    names
}

impl Resolver<'_> {
    /// A bundler takes `module` where it can. `bun run`, whose answers these are, takes `main`.
    #[must_use]
    fn preferring_main_field(&mut self) -> impl DerefMut<Target = Self> {
        SetForScope::new(self, |this| &mut this.prefer_module_field, false)
    }

    /// The file that `bun run` finds under `specifier` from `folder`, for each kind of load.
    fn find_files_named(&mut self, folder: &[u8], specifier: &'static [u8]) -> FoundFiles {
        let mut find = |kind: ImportKind| {
            let found = self.resolve(folder, specifier, kind).ok()?;
            Some(found.path_pair.primary.text().to_vec())
        };
        FoundFiles {
            required: find(ImportKind::Require),
            imported: find(ImportKind::Dynamic),
        }
    }

    /// What code from disk finds by the name of a package of the program, and by the name of the program itself, wherever that code lies: names below the root directory.
    pub fn find_further_package_names(
        &mut self,
        files: &[BuildPaths<'_>],
        root: BuildPaths<'_>,
    ) -> Vec<FurtherPackageName> {
        let compiled = CompiledFiles::new(files);
        let mut packages: Vec<Vec<u8>> = files
            .iter()
            .filter_map(|file| find_name_of_package(file.source_path))
            .collect();
        packages.shared_sort();
        packages.dedup();
        // The build may spell the root directory with forward slashes, and `parent()` goes by those of the host.
        let folder = bun_paths::to_native(root.source_path);
        let folder = bun_paths::without_trailing_sep(&folder);
        let public_root = bun_paths::without_trailing_sep(root.public_path);
        let _unread_log = self.log.set_for_scope(Log::default());
        let mut this = self.preferring_main_field();
        let this = &mut *this;
        let mut names = Vec::new();
        let separator = &[bun_paths::SEP][..];
        let written_subpaths = |resolver: &mut Self, directory: &[u8]| {
            let manifest = resolver
                .read_dir_info_ignore_error(directory)
                .and_then(|directory| directory.package_json);
            let exports = manifest.and_then(|manifest| manifest.exports.as_ref());
            exports.map(|exports| -> Vec<Vec<u8>> {
                let subpaths = exports.written_subpaths().into_iter();
                subpaths.map(<[u8]>::to_vec).collect()
            })
        };
        let add = |resolver: &mut Self,
                   names: &mut Vec<FurtherPackageName>,
                   name: &[u8],
                   specifier: &[u8],
                   hides_other_paths: bool| {
            // The resolver keeps what it is asked for.
            let store = &resolver.fs_ref().dirname_store;
            let Ok(specifier) = store.append_parts(&[specifier]) else {
                return;
            };
            let path = [public_root, b"/node_modules/", name].concat();
            let found = resolver.find_files_named(folder, specifier);
            let name = compiled.name(path, &found, hides_other_paths);
            if name.required.is_some() || name.imported.is_some() || hides_other_paths {
                names.push(name);
            }
        };
        for package in &packages {
            let directory = Path::from_parts(&[folder, NODE_MODULES, package]);
            let subpaths = written_subpaths(this, &directory);
            add(this, &mut names, package, package, subpaths.is_some());
            for subpath in subpaths.iter().flatten() {
                let name = [&package[..], &subpath[..]].concat();
                add(this, &mut names, &name, &name, false);
            }
        }
        // `import "my-app"`, from a plug-in that lies outside the program's package.
        let mut own_folder = Some(folder);
        while let Some(place) = own_folder {
            let manifest = this
                .read_dir_info_ignore_error(place)
                .and_then(|directory| directory.package_json);
            if let Some(manifest) = manifest {
                let own = manifest.name.to_vec();
                if !own.is_empty() {
                    let subpaths = written_subpaths(this, place);
                    match subpaths.is_some() {
                        true => add(this, &mut names, &own, &own, true),
                        false => {
                            let main = [place, separator, b"."].concat();
                            add(this, &mut names, &own, &main, false);
                        }
                    }
                    for subpath in subpaths.iter().flatten() {
                        let name = [&own[..], &subpath[..]].concat();
                        add(this, &mut names, &name, &name, false);
                    }
                }
                break;
            }
            own_folder = parent(place);
        }
        merge_further_names(names)
    }

    /// The names in the cached listing of `folder`, in lower case and in their order.
    fn list_names_in(&mut self, folder: &[u8]) -> Vec<Vec<u8>> {
        let Some(directory) = self.read_dir_info_ignore_error(folder) else {
            return Vec::new();
        };
        let _lock = crate::fs::FileSystem::instance()
            .fs
            .entries_mutex
            .lock_guard();
        let entries = directory.get_entries_ref_locked(self.generation);
        let mut names: Vec<Vec<u8>> = entries.map_or_else(Vec::new, |entries| {
            entries.data.keys().map(|name| name.to_vec()).collect()
        });
        names.shared_sort();
        names
    }

    /// Those of `packages`, each a name in lower case and as written, in their order, that `node_modules` lists: as written.
    fn list_packages_in<'p>(
        &mut self,
        node_modules: &[u8],
        packages: &'p [(Vec<u8>, Vec<u8>)],
    ) -> Vec<&'p [u8]> {
        let mut installed = self.list_names_in(node_modules);
        for scope in installed.clone() {
            if !scope.starts_with(b"@") {
                continue;
            }
            let start_of_names = [&scope[..], b"/"].concat();
            let start = packages.partition_point(|(lower, _)| lower < &start_of_names);
            let mut scopes_as_written: Vec<&[u8]> = packages[start..]
                .iter()
                .take_while(|(lower, _)| lower.starts_with(&start_of_names))
                .map(|(_, written)| &written[..scope.len()])
                .collect();
            scopes_as_written.shared_sort();
            scopes_as_written.dedup();
            for written in scopes_as_written {
                let inside = self.list_names_in(&Path::from_parts(&[node_modules, written]));
                installed.extend(
                    inside
                        .iter()
                        .map(|it| [&start_of_names[..], &it[..]].concat()),
                );
            }
        }
        let mut listed_as_written = Vec::new();
        for listed in &installed {
            let start = packages.partition_point(|(lower, _)| lower < listed);
            let same = packages[start..].iter();
            let same = same.take_while(|(lower, _)| lower == listed);
            listed_as_written.extend(same.map(|(_, written)| &written[..]));
        }
        listed_as_written
    }

    /// Where `<place>/node_modules/<package>` leads: packages may be links into a store.
    fn find_folder_of_package(&mut self, place: &[u8], package: &[u8]) -> Option<Vec<u8>> {
        let folder = Path::from_parts(&[place, NODE_MODULES, package]);
        let directory = self.read_dir_info_ignore_error(&folder)?;
        let real_path = match directory.abs_real_path {
            b"" => directory.abs_path,
            real_path => real_path,
        };
        Some(bun_paths::without_trailing_sep(real_path).to_vec())
    }

    /// What an earlier build left at `path`, where this build writes its executable, is no file of the program: `app` beside `app.ts`. No name finds it.
    pub fn pass_over_outfile(&mut self, path: &[u8]) {
        self.outfile_of_build = self.fs_ref().dirname_store.append_slice(path).ok();
    }

    pub fn outfile_of_build(&self) -> Option<&'static [u8]> {
        self.outfile_of_build
    }

    /// A mark for each place, a folder with compiled files or one above, whose copy of a package with compiled files is another than that of the next place further up. It is hidden from a kind of load that finds the name of the package outside the copy further up.
    pub fn find_nearer_packages(
        &mut self,
        folders: &[BuildPaths<'_>],
        root: BuildPaths<'_>,
        levels_above_root: usize,
    ) -> Vec<PackageName> {
        let separator = &[bun_paths::SEP][..];
        let mut compiled: Vec<(Vec<u8>, Vec<u8>)> = folders
            .iter()
            .filter_map(|it| find_name_of_package(&[it.source_path, separator, b"."].concat()))
            .map(|name| (name.to_ascii_lowercase(), name))
            .collect();
        compiled.shared_sort();
        compiled.dedup();
        let _unread_log = self.log.set_for_scope(Log::default());
        let mut this = self.preferring_main_field();
        let this = &mut *this;
        let above_root = list_folders_above_root(root, levels_above_root);
        let mut places = list_places_with(folders, &above_root);
        places.retain(|place| {
            this.read_dir_info_ignore_error(place.source_path)
                .is_some_and(|directory| directory.has_node_modules())
        });
        let mut names = Vec::new();
        for place in &places {
            // The folders above the root directory are spelled otherwise in the executable than on disk.
            let above: Vec<&[u8]> =
                core::iter::successors(parent(place.source_path), |it| parent(it))
                    .filter(|it| {
                        places
                            .binary_search_by(|place| place.source_path.cmp(it))
                            .is_ok()
                    })
                    .collect();
            if above.is_empty() {
                continue;
            }
            let node_modules = Path::from_parts(&[place.source_path, NODE_MODULES]);
            for package in this.list_packages_in(&node_modules, &compiled) {
                let nearer = this.find_folder_of_package(place.source_path, package);
                let mut further_up = above.iter();
                let further = further_up.find_map(|it| this.find_folder_of_package(it, package));
                let (Some(nearer), Some(further)) = (nearer, further) else {
                    continue;
                };
                if nearer == further {
                    continue;
                }
                // The resolver keeps what it is asked for.
                let store = &this.fs_ref().dirname_store;
                let Ok(specifier) = store.append_parts(&[package]) else {
                    continue;
                };
                let mut leads_elsewhere = |kind: ImportKind| {
                    let found = this.resolve(place.source_path, specifier, kind).ok();
                    found.is_some_and(|found| {
                        strip_folder(found.path_pair.primary.text(), &further).is_none()
                    })
                };
                let is_hidden_from_require = leads_elsewhere(ImportKind::Require);
                let is_hidden_from_import = leads_elsewhere(ImportKind::Dynamic);
                names.push(PackageName {
                    public_path: to_portable(
                        &[place.public_path, b"/node_modules/", package, ENDS_SEARCH].concat(),
                    )
                    .into_owned(),
                    required: None,
                    imported: None,
                    is_hidden_from_require,
                    is_hidden_from_import,
                });
            }
        }
        names
    }

    /// A mark for each name under which the executable finds one of `files`, the compiled files, and `bun run` another file on the disk of the build, which was not compiled.
    pub fn find_names_that_lead_outside(
        &mut self,
        files: &[BuildPaths<'_>],
        entry_points: &[BuildPaths<'_>],
    ) -> Vec<PackageName> {
        let mut compiled: Vec<&[u8]> = files.iter().map(|file| file.source_path).collect();
        compiled.shared_sort_by(|a, b| compare_source_paths(a, b));
        let without_extension = |path: &'_ [u8]| path.len() - bun_paths::extension(path).len();
        let mut stems_of_entry_points: Vec<&[u8]> = entry_points
            .iter()
            .map(|it| &it.source_path[..without_extension(it.source_path)])
            .collect();
        stems_of_entry_points.shared_sort_by(|a, b| compare_source_paths(a, b));
        let mut asked: Vec<(BuildPaths<'_>, Vec<u8>, bool)> = Vec::new();
        for file in files {
            let (Some(source_path), Some(public_path)) =
                (parent(file.source_path), parent(file.public_path))
            else {
                continue;
            };
            let folder = BuildPaths {
                source_path,
                public_path,
            };
            let names = list_other_names(last_component(file.source_path));
            if let (Some(source_path), Some(public_path)) =
                (parent(folder.source_path), parent(folder.public_path))
            {
                let above = BuildPaths {
                    source_path,
                    public_path,
                };
                asked.push((above, last_component(folder.source_path).to_vec(), true));
            }
            asked.extend(names.into_iter().map(|name| (folder, name, false)));
        }
        asked.shared_sort();
        asked.dedup();
        let separator = &[bun_paths::SEP][..];
        let generation = self.generation;
        let _unread_log = self.log.set_for_scope(Log::default());
        let mut this = self.preferring_main_field();
        let this = &mut *this;
        let mut names = Vec::new();
        let is_compiled = |path: &[u8]| {
            compiled
                .binary_search_by(|file| compare_source_paths(file, path))
                .is_ok()
        };
        let mut listed: (&[u8], Vec<Vec<u8>>) = (b"", Vec::new());
        for (folder, name, is_folder) in &asked {
            if listed.0 != folder.source_path {
                listed = (folder.source_path, this.list_names_in(folder.source_path));
            }
            let names_main_file = *is_folder
                && this
                    .read_dir_info_ignore_error(&Path::from_parts(&[folder.source_path, name]))
                    .is_some_and(|it| it.get_entry(generation, b"package.json").is_some());
            let lower = name.to_ascii_lowercase();
            let start = listed.1.partition_point(|entry| entry[..] < lower[..]);
            let beside = listed.1[start..].iter();
            let spellings = beside
                .take_while(|entry| entry.starts_with(&lower))
                .map(|entry| &entry[lower.len()..]);
            let outside = spellings.filter(|spelling| {
                SPELLINGS[usize::from(*is_folder)..].contains(spelling)
                    && !is_compiled(&[folder.source_path, separator, &name[..], spelling].concat())
            });
            let mark = |written: &[&[u8]], for_require: bool, for_import: bool| PackageName {
                public_path: to_portable(
                    &[&[folder.public_path, b"/", &name[..]], written]
                        .concat()
                        .concat(),
                )
                .into_owned(),
                required: None,
                imported: None,
                is_hidden_from_require: for_require,
                is_hidden_from_import: for_import,
            };
            // An entry point is embedded under a `.js` name, and the executable finds it under every extension of a source.
            let is_stem_of_entry_point = !*is_folder
                && stems_of_entry_points
                    .binary_search_by(|stem| {
                        let asked = [folder.source_path, separator, &name[..]].concat();
                        compare_source_paths(stem, &asked)
                    })
                    .is_ok();
            let mut lies_beside = false;
            for spelling in outside {
                lies_beside = true;
                if is_stem_of_entry_point && !spelling.is_empty() {
                    names.push(mark(&[spelling, LEADS_OUTSIDE], true, true));
                }
            }
            // `./lib.js` is lib.ts where no file is called lib.js, also where a folder is, and so is `./lib.js/`.
            let extension = bun_paths::extension(name);
            let is_written_for_typescript_file = *is_folder
                && rewritten_file_extensions(extension, || false)
                    .iter()
                    .any(|rewritten| {
                        let file = [&name[..name.len() - extension.len()], rewritten].concat();
                        listed.1.binary_search(&file.to_ascii_lowercase()).is_ok()
                            && !is_compiled(&[folder.source_path, separator, &file[..]].concat())
                    });
            if !lies_beside && !names_main_file && !is_written_for_typescript_file {
                continue;
            }
            // `./tool/` is the folder, whatever lies beside it.
            let forms: &[(&[u8], &[u8])] = match names_main_file || is_written_for_typescript_file {
                true => &[(b"", LEADS_OUTSIDE), (b"/", LEADS_OUTSIDE_AS_FOLDER)],
                false => &[(b"", LEADS_OUTSIDE)],
            };
            for &(end, written) in forms {
                // The resolver keeps what it is asked for.
                let store = &this.fs_ref().dirname_store;
                let Ok(specifier) = store.append_parts(&[b"./", &name[..], end]) else {
                    continue;
                };
                let mut leads_outside = |kind: ImportKind| {
                    let found = this.resolve(folder.source_path, specifier, kind).ok();
                    found.is_some_and(|found| !is_compiled(found.path_pair.primary.text()))
                };
                let for_require = leads_outside(ImportKind::Require);
                let for_import = leads_outside(ImportKind::Dynamic);
                if for_require || for_import {
                    names.push(mark(&[written], for_require, for_import));
                }
            }
        }
        names
    }

    /// "paths" and "baseUrl" of each tsconfig.json that applies in one of `folders`, the folders of the compiled files.
    /// Not for a folder inside `node_modules`: many packages ship a tsconfig.json, none can rely on it where Node runs them, and a record for each adds up.
    pub fn find_path_aliases(&mut self, folders: &[BuildPaths<'_>]) -> Vec<PathAlias> {
        let mut places = list_places(folders);
        places.retain(|place| !is_inside_node_modules(place.source_path));
        let configured: Vec<(BuildPaths<'_>, TSConfigRef)> = places
            .iter()
            .filter_map(|&place| {
                let directory = self.read_dir_info_ignore_error(place.source_path)?;
                Some((place, self.enclosing_tsconfig_json(directory)?))
            })
            .collect();
        let mut aliases: Vec<PathAlias> = Vec::new();
        for (place, tsconfig) in &configured {
            let is_below_same_tsconfig = parent(place.source_path).is_some_and(|above| {
                let position = configured.binary_search_by(|it| it.0.source_path.cmp(above));
                position.is_ok_and(|position| {
                    core::ptr::eq(&raw const *configured[position].1, &raw const **tsconfig)
                })
            });
            if is_below_same_tsconfig {
                continue;
            }
            let folder = to_portable(place.public_path).into_owned();
            let count_before = aliases.len();
            let base_url = match tsconfig.has_base_url() {
                true => &tsconfig.base_url,
                false => &tsconfig.base_url_for_paths,
            };
            let mut add = |resolver: &Self, key: &[u8], target: &[u8], is_base_url: bool| {
                let parts = [resolver.fs_ref().top_level_dir(), base_url, target];
                let target = crate::resolve_keeping_sep(&parts);
                let names_folder = bun_paths::has_trailing_sep(&target);
                let mut target = to_relative_specifier(place.source_path, &target);
                if let Some(target) = &mut target
                    && names_folder
                    && !target.ends_with(b"/")
                {
                    target.push(b'/');
                }
                aliases.extend(target.map(|target| PathAlias {
                    folder: folder.clone(),
                    key: key.to_vec(),
                    target,
                    is_base_url,
                }));
            };
            let paths = tsconfig.paths.keys().iter().zip(tsconfig.paths.values());
            for (key, targets) in paths {
                for target in targets.iter() {
                    if !self.is_type_only_tsconfig_path(target) {
                        add(self, key, target, false);
                    }
                }
            }
            if tsconfig.has_base_url() {
                add(self, b"*", b"*", true);
            }
            // Below a folder with aliases, a tsconfig.json without any hides them.
            let hides_aliases = aliases.len() == count_before
                && aliases
                    .iter()
                    .any(|alias| folder.starts_with(&alias.folder));
            if hides_aliases {
                aliases.push(PathAlias {
                    folder,
                    key: Vec::new(),
                    target: Vec::new(),
                    is_base_url: false,
                });
            }
        }
        aliases
    }

    /// The names that lead to one of `files`, the compiled files, from one of `folders`, their folders, or from a folder above: that of each package that such a folder has installed, each name that its `exports` give one of its compiled files, and each folder whose `package.json` names its main file. Each name once.
    pub fn find_package_names(
        &mut self,
        files: &[BuildPaths<'_>],
        folders: &[BuildPaths<'_>],
        root: BuildPaths<'_>,
        levels_above_root: usize,
    ) -> Vec<FurtherPackageName> {
        let compiled = CompiledFiles::new(files);
        let above_root = list_folders_above_root(root, levels_above_root);
        let places = list_places_with(folders, &above_root);
        let mut linked_packages: Vec<Vec<u8>> = Vec::new();

        // A name that leads nowhere is no error of the build.
        let _unread_log = self.log.set_for_scope(Log::default());
        let mut this = self.preferring_main_field();
        let this = &mut *this;
        let mut names = Vec::new();
        for place in &places {
            let manifest = this
                .read_dir_info_ignore_error(place.source_path)
                .and_then(|directory| directory.package_json);
            let Some(manifest) = manifest else {
                continue;
            };
            // A package that is linked into a `node_modules` lies outside of it.
            if !manifest.name.is_empty() {
                linked_packages.push(manifest.name.to_vec());
            }
            if manifest.main_fields.count() > 0 {
                let path = to_portable(&[place.public_path, b"/"].concat()).into_owned();
                let found = this.find_files_named(place.source_path, b"./");
                names.push(compiled.name(path, &found, false));
            }
        }
        let installed = files.iter();
        let installed = installed.filter_map(|file| find_name_of_package(file.source_path));
        let mut packages: Vec<(Vec<u8>, Vec<u8>)> = installed
            .chain(linked_packages)
            .map(|name| (name.to_ascii_lowercase(), name))
            .collect();
        packages.shared_sort();
        packages.dedup();
        let mut this = SetForScope::new(this, |this| &mut this.passes_over_tsconfig, true);
        let this = &mut *this;
        for place in &places {
            let has_node_modules = this
                .read_dir_info_ignore_error(place.source_path)
                .is_some_and(|directory| directory.has_node_modules());
            if !has_node_modules {
                continue;
            }
            let node_modules = Path::from_parts(&[place.source_path, NODE_MODULES]);
            for package in this.list_packages_in(&node_modules, &packages) {
                let directory = Path::from_parts(&[&node_modules, package]);
                let Some(directory) = this.read_dir_info_ignore_error(&directory) else {
                    continue;
                };
                let exports = directory
                    .package_json
                    .and_then(|manifest| manifest.exports.as_ref());
                let real_directory = match directory.abs_real_path {
                    b"" => directory.abs_path,
                    real_path => real_path,
                };
                let real_directory = bun_paths::without_trailing_sep(real_directory);
                // A copy none of whose files is compiled is found by no name.
                let held: Vec<Vec<u8>> = compiled.paths_below(real_directory).collect();
                if held.is_empty() {
                    continue;
                }
                // Only a key that can lead to a compiled file is asked about. A package may write a key for each of its files, of which the program has a few.
                let mut subpaths = Vec::new();
                if let Some(exports) = exports {
                    for path in &held {
                        subpaths.extend(list_subpaths_of_file(exports, path));
                    }
                    subpaths.shared_sort();
                    subpaths.dedup();
                }
                subpaths.insert(0, Vec::new());
                let keys = exports.map_or_else(Vec::new, |exports| exports.keys_below_package());
                let keys = keys.join(&b'\n');
                if !keys.is_empty() {
                    let mark = [place.public_path, b"/node_modules/", package].concat();
                    names.push(FurtherPackageName {
                        path: [&to_portable(&mark)[..], KEYS_OF_EXPORTS].concat(),
                        required: Some(keys.clone()),
                        imported: Some(keys.clone()),
                        hides_other_paths: false,
                    });
                }
                for subpath in &subpaths {
                    // The resolver keeps what it is asked for.
                    let store = &this.fs_ref().dirname_store;
                    let Ok(specifier) = store.append_parts(&[package, &subpath[..]]) else {
                        continue;
                    };
                    let found = this.find_files_named(place.source_path, specifier);
                    let hides = subpath.is_empty() && exports.is_some();
                    // The run time joins what it looks for with forward slashes.
                    let path = [place.public_path, b"/node_modules/", specifier].concat();
                    let name = compiled.name(to_portable(&path).into_owned(), &found, hides);
                    if name.required.is_some() || name.imported.is_some() || hides {
                        names.push(name);
                    }
                    // The executable reads a name that ends in `.js` without that too, as the resolver does where the `exports` give the name no file. Where a key gives it a file of its own, the name is written down, also where that file is not compiled.
                    let with_extension = [&subpath[..], b".js"].concat();
                    if subpath.is_empty()
                        || subpath.ends_with(b".js")
                        || !is_given_by_key(&keys, &with_extension)
                    {
                        continue;
                    }
                    let store = &this.fs_ref().dirname_store;
                    let Ok(specifier) = store.append_parts(&[package, &with_extension[..]]) else {
                        continue;
                    };
                    let found_with_extension = this.find_files_named(place.source_path, specifier);
                    if found_with_extension != found {
                        let path = [place.public_path, b"/node_modules/", specifier].concat();
                        let path = to_portable(&path).into_owned();
                        names.push(compiled.name(path, &found_with_extension, false));
                    }
                }
            }
        }
        merge_further_names(names)
    }

    /// `refused`, each under the public path that it would have as a file: below the `node_modules` that holds its package.
    pub fn find_hidden_names(
        &mut self,
        refused: &[RefusedName],
        root: BuildPaths<'_>,
        levels_above_root: usize,
    ) -> Vec<PackageName> {
        let root_directory = bun_paths::to_native(root.source_path);
        let root_directory = bun_paths::without_trailing_sep(&root_directory);
        let _unread_log = self.log.set_for_scope(Log::default());
        let mut names = Vec::new();
        for name in refused {
            let Some(package) = Package::parse_name(&name.specifier) else {
                continue;
            };
            let directory = bun_paths::without_trailing_sep(&name.directory);
            let place = core::iter::successors(Some(directory), |folder| parent(folder))
                .filter(|folder| last_component(folder) != NODE_MODULES)
                .find(|&folder| {
                    let installed = Path::from_parts(&[folder, NODE_MODULES, package]);
                    self.read_dir_info_ignore_error(&installed).is_some()
                });
            let Some(relative) = place.and_then(|it| to_relative_specifier(root_directory, it))
            else {
                continue;
            };
            let place = public_path_from_root(root.public_path, levels_above_root, &relative);
            names.push(PackageName {
                public_path: to_portable(
                    &[&place[..], b"/node_modules/", &name.specifier].concat(),
                )
                .into_owned(),
                required: None,
                imported: None,
                is_hidden_from_require: name.is_require,
                is_hidden_from_import: !name.is_require,
            });
        }
        names
    }
}

#[cfg(all(test, not(windows)))]
mod tests {
    use super::*;

    #[test]
    fn name_of_the_package_of_a_file() {
        for (file, name) in [
            (
                &b"/app/node_modules/driver/lib/entry.js"[..],
                Some(&b"driver"[..]),
            ),
            (b"/app/node_modules/driver/entry.js", Some(b"driver")),
            (
                b"/app/node_modules/@scope/driver/main.cjs",
                Some(b"@scope/driver"),
            ),
            (
                b"/app/node_modules/@scope/driver/lib/deep/main.cjs",
                Some(b"@scope/driver"),
            ),
            (
                b"/app/node_modules/orm/node_modules/driver/a.js",
                Some(b"driver"),
            ),
            (
                b"/app/node_modules/.bun/driver@1.0.0/node_modules/driver/a.js",
                Some(b"driver"),
            ),
            (b"/app/plugins/a.js", None),
            (b"/app/node_modules/single.js", None),
            (b"/app/node_modules/@scope/single.js", None),
            (b"/a.js", None),
        ] {
            assert_eq!(
                find_name_of_package(file).as_deref(),
                name,
                "{}",
                String::from_utf8_lossy(file)
            );
        }
    }

    #[test]
    fn files_below_a_folder() {
        let file = |source_path, public_path| BuildPaths {
            source_path,
            public_path,
        };
        let files = [
            file(
                &b"/app/node_modules/kit/lib/b.js"[..],
                &b"/$bunfs/root/b"[..],
            ),
            file(b"/app/node_modules/kit-more/a.js", b"/$bunfs/root/more"),
            file(b"/app/node_modules/kit/a.js", b"/$bunfs/root/a"),
            file(b"/app/node_modules/kit.js", b"/$bunfs/root/kit"),
        ];
        let compiled = CompiledFiles::new(&files);
        let below: Vec<Vec<u8>> = compiled.paths_below(b"/app/node_modules/kit").collect();
        assert_eq!(below, [&b"/a.js"[..], b"/lib/b.js"]);
        assert_eq!(compiled.paths_below(b"/app/node_modules/k").count(), 0);
        let find = |source_path: &[u8]| compiled.public_path_of(source_path);
        assert_eq!(
            find(b"/app/node_modules/kit/a.js"),
            Some(&b"/$bunfs/root/a"[..])
        );
        assert_eq!(find(b"/app/node_modules/kit"), None);
    }

    fn name(
        path: &[u8],
        required: Option<&[u8]>,
        imported: Option<&[u8]>,
        hides_other_paths: bool,
    ) -> FurtherPackageName {
        FurtherPackageName {
            path: path.to_vec(),
            required: required.map(<[u8]>::to_vec),
            imported: imported.map(<[u8]>::to_vec),
            hides_other_paths,
        }
    }

    #[test]
    fn first_name_of_a_path_is_kept_whole() {
        let merged = merge_further_names(vec![
            name(b"/r/node_modules/b", None, Some(b"/r/b.mjs"), false),
            name(b"/r/node_modules/a", Some(b"/r/a.js"), None, false),
            name(b"/r/node_modules/b", Some(b"/r/own.cjs"), None, true),
            name(b"/r/node_modules/a", Some(b"/r/other.js"), None, false),
        ]);
        let expected = [
            name(b"/r/node_modules/a", Some(b"/r/a.js"), None, false),
            name(b"/r/node_modules/b", None, Some(b"/r/b.mjs"), false),
        ];
        assert_eq!(merged, expected);
    }

    #[test]
    fn names_of_an_executable_that_hides_its_sources() {
        let (entry, other): (&[u8], &[u8]) = (b"/r/node_modules/b/lib/e.js", b"/r/o.js");
        let names = vec![
            name(b"/r/node_modules/a", Some(other), Some(other), true),
            name(b"/r/node_modules/a/x", Some(other), None, false),
            name(b"/r/node_modules/b", Some(other), Some(other), true),
            name(b"/r/node_modules/b-more", Some(other), Some(entry), false),
            name(
                b"/r/node_modules/b//*",
                Some(b"/e\n/x/*"),
                Some(b"/e\n/x/*"),
                false,
            ),
            name(b"/r/node_modules/b/e", Some(entry), Some(other), false),
            name(b"/r/node_modules/b/e.js", None, None, false),
            name(b"/r/node_modules/c", None, None, true),
            name(b"/r/node_modules/c//*", Some(b"/x"), Some(b"/x"), false),
            name(b"/r/node_modules/d", Some(other), None, true),
        ];
        let entry_points = [entry, b"/r/node_modules/d/main.js"];
        let expected = [
            name(b"/r/node_modules/b", None, None, true),
            name(b"/r/node_modules/b-more", None, Some(entry), false),
            name(
                b"/r/node_modules/b//*",
                Some(b"/e\n/x/*"),
                Some(b"/e\n/x/*"),
                false,
            ),
            name(b"/r/node_modules/b/e", Some(entry), None, false),
            name(b"/r/node_modules/b/e.js", None, None, false),
            name(b"/r/node_modules/d", None, None, true),
        ];
        assert_eq!(keep_names_of_entry_points(names, &entry_points), expected);
    }

    #[test]
    fn folders_above_the_root() {
        let root = BuildPaths {
            source_path: b"/work/repo/packages/app/src",
            public_path: b"/$bunfs/root/",
        };
        let above = list_folders_above_root(root, 3);
        let expected: [(&[u8], &[u8]); 3] = [
            (b"/work/repo/packages/app", b"/$bunfs/_.._/_.._/_.._"),
            (b"/work/repo/packages", b"/$bunfs/_.._/_.._"),
            (b"/work/repo", b"/$bunfs/_.._"),
        ];
        let expected = expected.map(|(source, public)| (source.to_vec(), public.to_vec()));
        assert_eq!(above, expected);
        assert!(list_folders_above_root(root, 0).is_empty());
        let folder = BuildPaths {
            source_path: b"/work/repo/node_modules/dep",
            public_path: b"/$bunfs/_.._/node_modules/dep",
        };
        let places = list_places_with(&[folder], &above);
        let places: Vec<&[u8]> = places.iter().map(|place| place.source_path).collect();
        let expected: [&[u8]; 4] = [
            b"/work/repo",
            b"/work/repo/node_modules/dep",
            b"/work/repo/packages",
            b"/work/repo/packages/app",
        ];
        assert_eq!(places, expected);
    }

    #[test]
    fn file_that_an_attribute_asks_for_too_is_found_as_code() {
        let file = |source_path, public_path| BuildPaths {
            source_path,
            public_path,
        };
        let files = [
            file(&b"/app/a.js"[..], &b"/$bunfs/root/a.js?text"[..]),
            file(b"/app/a.js", b"/$bunfs/root/a.js"),
        ];
        let compiled = CompiledFiles::new(&files);
        let found = compiled.public_path_of(b"/app/a.js");
        assert_eq!(found, Some(&b"/$bunfs/root/a.js"[..]));
    }

    #[test]
    fn other_names_of_a_file() {
        let names = |base: &[u8]| list_other_names(base).join(&b" "[..]);
        assert_eq!(names(b"lib.js"), b"lib");
        assert_eq!(names(b"mod.ts"), b"mod mod.js mod.jsx");
        assert_eq!(names(b"a.b.cts"), b"a.b a.b.cjs");
        assert_eq!(names(b"LICENSE"), b"");
        assert_eq!(names(b".hidden"), b"");
    }

    #[test]
    fn path_as_relative_specifier() {
        let relative = |folder, path| to_relative_specifier(folder, path).unwrap();
        assert_eq!(relative(b"/app", b"/app/aliased/*"), b"./aliased/*");
        assert_eq!(
            relative(b"/app/web", b"/app/shared/*.ts"),
            b"../shared/*.ts"
        );
        assert_eq!(relative(b"/app", b"/app"), b"./");
    }

    #[test]
    fn folders_above_go_up_together() {
        let above = |source_path, public_path| {
            let folder = BuildPaths {
                source_path,
                public_path,
            };
            with_folders_above(folder)
                .map(|it| it.public_path.to_vec())
                .collect::<Vec<_>>()
        };
        let expected: [&[u8]; 3] = [
            b"/$bunfs/root/lib/deep",
            b"/$bunfs/root/lib",
            b"/$bunfs/root",
        ];
        assert_eq!(
            above(b"/work/app/lib/deep", b"/$bunfs/root/lib/deep"),
            expected
        );
        let outside: [&[u8]; 3] = [
            b"/$bunfs/_.._/_.._/shared/lib",
            b"/$bunfs/_.._/_.._/shared",
            b"/$bunfs/_.._/_.._",
        ];
        assert_eq!(
            above(b"/work/shared/lib", b"/$bunfs/_.._/_.._/shared/lib"),
            outside
        );
    }
}
