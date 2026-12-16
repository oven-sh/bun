//! What a build asks so that an executable finds its entry points by the names of their packages.

use bun_sort::SharedSort;
use core::ops::DerefMut;
use std::borrow::Cow;

use bun_ast::{ImportKind, Log};
use bun_core::scoped::SetForScope;
use bun_core::strings;
use bun_paths::{Path, is_sep, to_portable};

use crate::compiled_program::{
    AliasKind, ENDS_SEARCH, LEADS_OUTSIDE, LEADS_OUTSIDE_AS_FOLDER, LoadKind, PathKind,
    compare_source_paths, public_path_from_root, public_path_with_slashes,
};
use crate::package_json::Package;
use crate::resolver::{Resolver, TSConfigRef, rewritten_file_extensions};

/// A file or a folder: where it is on the disk of the build, and where in the executable.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub struct BuildPaths<'a> {
    pub source_path: &'a [u8],
    pub public_path: &'a [u8],
}

pub struct BuildPathsWithSlashes<'a>(Vec<(&'a [u8], Cow<'a, [u8]>)>);

impl<'a> BuildPathsWithSlashes<'a> {
    pub fn new(public_root: &[u8], paths: impl Iterator<Item = BuildPaths<'a>>) -> Self {
        let respelled = paths.map(|it| {
            let public_path = public_path_with_slashes(public_root, it.public_path);
            (it.source_path, public_path)
        });
        Self(respelled.collect())
    }

    pub fn to_vec(&self) -> Vec<BuildPaths<'_>> {
        let paths = self.0.iter().map(|(source_path, public_path)| BuildPaths {
            source_path,
            public_path,
        });
        paths.collect()
    }
}

/// `compiled_program::CompiledPackageName`, with positions in the list of entry points that was asked about.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct PackageName {
    pub public_path: Vec<u8>,
    pub required: Option<u32>,
    pub imported: Option<u32>,
    pub hides_other_paths: bool,
    pub is_hidden_from_require: bool,
    pub is_hidden_from_import: bool,
}

/// A name that the build asked for from `directory`, and that the "exports" of its package turned away.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct RefusedName {
    pub directory: Vec<u8>,
    pub specifier: Vec<u8>,
    pub load_kind: LoadKind,
}

/// `compiled_program::CompiledPathAlias`
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct PathAlias {
    pub folder: Vec<u8>,
    pub key: Vec<u8>,
    pub target: Vec<u8>,
    pub kind: AliasKind,
}

/// A name that leads to a file of the program, which need not be an entry point: public paths. Code from disk may ask for it, or
/// the program for a folder by a path that it makes as it runs.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct FurtherPackageName {
    pub path: Vec<u8>,
    pub required: Option<Vec<u8>>,
    pub imported: Option<Vec<u8>>,
    pub hides_other_paths: bool,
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

/// `names` and the names that the program itself writes for `entry_points`: the public path that each would have as a file, and the file that it leads to.
pub fn add_written_names(
    mut names: Vec<PackageName>,
    written: &[BuildPaths<'_>],
    entry_points: &[BuildPaths<'_>],
) -> Vec<PackageName> {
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
            hides_other_paths: false,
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

    fn find_entry_point_named(
        &mut self,
        folder: &[u8],
        specifier: &'static [u8],
        kind: ImportKind,
        entry_points: &[BuildPaths<'_>],
    ) -> Option<u32> {
        let found = self.resolve(folder, specifier, kind).ok()?;
        let path = found.path_pair.primary.text();
        let position = entry_points
            .iter()
            .position(|entry_point| compare_source_paths(entry_point.source_path, path).is_eq());
        position.map(|index| index as u32)
    }

    /// What code from disk finds by the name of a package of the program, and by the name of the program itself, wherever that code lies: names below the root directory.
    pub fn find_further_package_names(
        &mut self,
        files: &[BuildPaths<'_>],
        root: BuildPaths<'_>,
    ) -> Vec<FurtherPackageName> {
        let mut public_paths: Vec<(&[u8], &[u8])> = files
            .iter()
            .map(|file| (file.source_path, file.public_path))
            .collect();
        public_paths.shared_sort_by(|a, b| compare_source_paths(a.0, b.0));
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
            let store = &resolver.fs().dirname_store;
            let Ok(specifier) = store.append_parts(&[specifier]) else {
                return;
            };
            let mut find = |kind: ImportKind| {
                let found = resolver.resolve(folder, specifier, kind).ok()?;
                let path = found.path_pair.primary.text();
                let position = public_paths
                    .binary_search_by(|file| compare_source_paths(file.0, path))
                    .ok()?;
                Some(public_paths[position].1.to_vec())
            };
            let required = find(ImportKind::Require);
            let imported = find(ImportKind::Dynamic);
            if required.is_some() || imported.is_some() || hides_other_paths {
                names.push(FurtherPackageName {
                    path: [public_root, b"/node_modules/", name].concat(),
                    required,
                    imported,
                    hides_other_paths,
                });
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
        names.shared_sort_by(|a, b| a.path.cmp(&b.path));
        names.dedup_by(|later, earlier| later.path == earlier.path);
        names
    }

    /// The folders of the program whose package.json names their main file.
    pub fn find_main_files_of_folders(
        &mut self,
        files_with_slashes: &[BuildPaths<'_>],
        files: &[BuildPaths<'_>],
    ) -> Vec<FurtherPackageName> {
        let mut folders: Vec<BuildPaths<'_>> = files_with_slashes
            .iter()
            .filter_map(|file| {
                Some(BuildPaths {
                    source_path: parent(file.source_path)?,
                    public_path: parent(file.public_path)?,
                })
            })
            .flat_map(with_folders_above)
            .filter(|folder| !is_inside_node_modules(folder.source_path))
            .collect();
        folders.shared_sort();
        folders.dedup();

        // A name that leads nowhere is no error of the build.
        let _unread_log = self.log.set_for_scope(Log::default());
        let mut this = self.preferring_main_field();
        let this = &mut *this;
        let mut names = Vec::new();
        for folder in folders {
            let names_main_file = this
                .read_dir_info_ignore_error(folder.source_path)
                .and_then(|directory| directory.package_json)
                .is_some_and(|manifest| manifest.main_fields.count() > 0);
            if !names_main_file {
                continue;
            }
            let mut find = |kind: ImportKind| {
                let file = this.find_entry_point_named(folder.source_path, b"./", kind, files)?;
                Some(files[file as usize].public_path.to_vec())
            };
            let required = find(ImportKind::Require);
            let imported = find(ImportKind::Dynamic);
            if required.is_some() || imported.is_some() {
                names.push(FurtherPackageName {
                    path: to_portable(&[folder.public_path, b"/"].concat()).into_owned(),
                    required,
                    imported,
                    hides_other_paths: false,
                });
            }
        }
        names
    }

    /// The names in the cached listing of `folder`, in lower case and in their order.
    fn list_names_in(&mut self, folder: &[u8]) -> Vec<Vec<u8>> {
        let Some(directory) = self.read_dir_info_ignore_error(folder) else {
            return Vec::new();
        };
        let mut entries_map = self.rfs().entries.lock();
        let entries = directory.get_entries(&mut entries_map, self.generation);
        let mut names: Vec<Vec<u8>> = entries.map_or_else(Vec::new, |entries| {
            entries.data.keys().map(|name| name.to_vec()).collect()
        });
        names.shared_sort();
        names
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
        self.outfile_of_build = self.fs().dirname_store.append_slice(path).ok();
    }

    pub fn outfile_of_build(&self) -> Option<&'static [u8]> {
        self.outfile_of_build
    }

    /// A mark for each place, a folder with compiled files or one above, whose copy of a package with compiled files is another than that of the next place further up. It is hidden from a kind of load that finds the name of the package outside the copy further up.
    pub fn find_nearer_packages(&mut self, folders: &[BuildPaths<'_>]) -> Vec<PackageName> {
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
        let mut places = list_places(folders);
        places.retain(|place| {
            this.read_dir_info_ignore_error(place.source_path)
                .is_some_and(|directory| directory.has_node_modules())
        });
        let mut names = Vec::new();
        for place in &places {
            let above: Vec<&[u8]> = with_folders_above(*place)
                .skip(1)
                .map(|it| it.source_path)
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
            let mut installed = this.list_names_in(&node_modules);
            for scope in installed.clone() {
                if !scope.starts_with(b"@") {
                    continue;
                }
                let start_of_names = [&scope[..], b"/"].concat();
                let start = compiled.partition_point(|(lower, _)| lower < &start_of_names);
                let mut scopes_as_written: Vec<&[u8]> = compiled[start..]
                    .iter()
                    .take_while(|(lower, _)| lower.starts_with(&start_of_names))
                    .map(|(_, written)| &written[..scope.len()])
                    .collect();
                scopes_as_written.shared_sort();
                scopes_as_written.dedup();
                for written in scopes_as_written {
                    let inside = this.list_names_in(&Path::from_parts(&[&node_modules, written]));
                    installed.extend(
                        inside
                            .iter()
                            .map(|it| [&start_of_names[..], &it[..]].concat()),
                    );
                }
            }
            let as_written = |listed: &Vec<u8>| {
                let start = compiled.partition_point(|(lower, _)| lower < listed);
                let same = compiled[start..].iter();
                same.take_while(|(lower, _)| lower == listed)
                    .map(|(_, written)| &written[..])
                    .collect::<Vec<&[u8]>>()
            };
            for package in installed.iter().flat_map(as_written) {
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
                let store = &this.fs().dirname_store;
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
                    hides_other_paths: false,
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
        let mut asked: Vec<(BuildPaths<'_>, Vec<u8>, PathKind)> = Vec::new();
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
                let name = last_component(folder.source_path).to_vec();
                asked.push((above, name, PathKind::Folder));
            }
            asked.extend(names.into_iter().map(|name| (folder, name, PathKind::File)));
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
        for (folder, name, kind) in &asked {
            if listed.0 != folder.source_path {
                listed = (folder.source_path, this.list_names_in(folder.source_path));
            }
            let names_main_file = *kind == PathKind::Folder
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
                SPELLINGS[usize::from(*kind == PathKind::Folder)..].contains(spelling)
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
                hides_other_paths: false,
                is_hidden_from_require: for_require,
                is_hidden_from_import: for_import,
            };
            // An entry point is embedded under a `.js` name, and the executable finds it under every extension of a source.
            let is_stem_of_entry_point = *kind == PathKind::File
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
            let is_written_for_typescript_file = *kind == PathKind::Folder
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
                let store = &this.fs().dirname_store;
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
            let mut add = |resolver: &Self, key: &[u8], target: &[u8], kind: AliasKind| {
                let parts = [resolver.fs().top_level_dir(), base_url, target];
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
                    kind,
                }));
            };
            let paths = tsconfig.paths.keys().iter().zip(tsconfig.paths.values());
            for (key, targets) in paths {
                for target in targets.iter() {
                    if !self.is_type_only_tsconfig_path(target) {
                        add(self, key, target, AliasKind::Paths);
                    }
                }
            }
            if tsconfig.has_base_url() {
                add(self, b"*", b"*", AliasKind::BaseUrl);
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
                    kind: AliasKind::Paths,
                });
            }
        }
        aliases
    }

    /// The names that lead to one of `entry_points` from one of `folders`, the folders of the compiled files, and each folder above an entry point whose `package.json` names its main file. Each name once.
    pub fn find_package_names(
        &mut self,
        entry_points: &[BuildPaths<'_>],
        folders: &[BuildPaths<'_>],
    ) -> Vec<PackageName> {
        let files = entry_points.iter();
        let mut packages: Vec<Vec<u8>> = files
            .filter_map(|file| find_name_of_package(file.source_path))
            .collect();
        packages.shared_sort();
        packages.dedup();
        let places = list_places(folders);

        // A name that leads nowhere is no error of the build.
        let _unread_log = self.log.set_for_scope(Log::default());
        let mut this = self.preferring_main_field();
        let this = &mut *this;
        let mut names = Vec::new();
        // Only a folder above an entry point can lead to one.
        let mut folders_of_entry_points: Vec<BuildPaths<'_>> = entry_points
            .iter()
            .filter_map(|file| {
                Some(BuildPaths {
                    source_path: parent(file.source_path)?,
                    public_path: parent(file.public_path)?,
                })
            })
            .flat_map(with_folders_above)
            .collect();
        folders_of_entry_points.shared_sort();
        folders_of_entry_points.dedup();
        for place in &folders_of_entry_points {
            let names_main_file = this
                .read_dir_info_ignore_error(place.source_path)
                .and_then(|directory| directory.package_json)
                .is_some_and(|manifest| manifest.main_fields.count() > 0);
            if !names_main_file {
                continue;
            }
            let folder = place.source_path;
            names.push(PackageName {
                public_path: to_portable(&[place.public_path, b"/"].concat()).into_owned(),
                required: this.find_entry_point_named(
                    folder,
                    b"./",
                    ImportKind::Require,
                    entry_points,
                ),
                imported: this.find_entry_point_named(
                    folder,
                    b"./",
                    ImportKind::Dynamic,
                    entry_points,
                ),
                hides_other_paths: false,
                is_hidden_from_require: false,
                is_hidden_from_import: false,
            });
        }
        for (place, package) in places
            .iter()
            .flat_map(|place| packages.iter().map(move |package| (place, &package[..])))
        {
            let directory = Path::from_parts(&[place.source_path, NODE_MODULES, package]);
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
            let mut subpaths = vec![Vec::new()];
            if let Some(exports) = exports {
                subpaths.extend(exports.written_subpaths().into_iter().map(<[u8]>::to_vec));
                let real_directory = bun_paths::without_trailing_sep(real_directory);
                let inside = entry_points
                    .iter()
                    .filter_map(|file| strip_folder(file.source_path, real_directory));
                for path in inside.filter(|path| path.first().is_some_and(|&byte| is_sep(byte))) {
                    let path: Vec<u8> = path
                        .iter()
                        .map(|&byte| if is_sep(byte) { b'/' } else { byte })
                        .collect();
                    subpaths.extend(exports.subpaths_by_pattern(&path));
                    subpaths.push(path);
                }
                subpaths.shared_sort();
                subpaths.dedup();
            }
            for subpath in &subpaths {
                // The resolver keeps what it is asked for.
                let store = &this.fs().dirname_store;
                let Ok(specifier) = store.append_parts(&[package, &subpath[..]]) else {
                    continue;
                };
                let folder = place.source_path;
                let required = this.find_entry_point_named(
                    folder,
                    specifier,
                    ImportKind::Require,
                    entry_points,
                );
                let imported = this.find_entry_point_named(
                    folder,
                    specifier,
                    ImportKind::Dynamic,
                    entry_points,
                );
                let hides_other_paths = subpath.is_empty() && exports.is_some();
                if required.is_some() || imported.is_some() || hides_other_paths {
                    names.push(PackageName {
                        // The run time joins what it looks for with forward slashes.
                        public_path: to_portable(
                            &[place.public_path, b"/node_modules/", specifier].concat(),
                        )
                        .into_owned(),
                        required,
                        imported,
                        hides_other_paths,
                        is_hidden_from_require: false,
                        is_hidden_from_import: false,
                    });
                }
            }
        }
        names.shared_sort_by(|a, b| a.public_path.cmp(&b.public_path));
        names.dedup_by(|later, earlier| later.public_path == earlier.public_path);
        names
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
                hides_other_paths: false,
                is_hidden_from_require: name.load_kind == LoadKind::Require,
                is_hidden_from_import: name.load_kind == LoadKind::Import,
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

    #[test]
    fn only_the_public_path_gets_slashes() {
        let paths = |public_path| BuildPaths {
            source_path: b"C:\\app\\a.js",
            public_path,
        };
        let written = [paths(b"B:\\~BUN\\root\\a.js")];
        let respelled = BuildPathsWithSlashes::new(b"B:/~BUN/root/", written.into_iter());
        assert_eq!(respelled.to_vec(), [paths(b"B:/~BUN/root/a.js")]);
    }
}
