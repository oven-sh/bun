use bun_sort::SharedSort;
use core::cell::RefCell;
use core::cmp::Ordering;
use std::sync::OnceLock;

use bun_ast::ImportKind;
use bun_options_types::standalone_path::is_bun_standalone_file_path;
use bun_paths::{Path, SEP, is_sep};

use crate::package_json::{Package, split_at_star};
use crate::resolver::{Resolver, WrittenIn, path_in_node_modules};

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct ImageFile {
    /// A `HANDLE` on Windows.
    pub descriptor: isize,
    pub offset: i64,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct CompiledEntryPoint {
    pub file_index: u32,
    pub module_id: u32,
    pub source_path: &'static [u8],
    /// The key of the compiled module, which frames, `import.meta.path` and `Bun.main` show.
    pub module_path: &'static [u8],
}

/// What the program writes where it starts a Worker, which leads to an entry point and is not the path of its file, or a mark: a name that is hidden from a kind of load.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct CompiledPackageName {
    /// The public path that the name would have as a file. That of a mark has what tells its kind behind it.
    pub path: &'static [u8],
    /// Indices into `entry_points`: what `require` finds under the name, and what `import` finds.
    pub required: Option<u32>,
    pub imported: Option<u32>,
    /// The build asked for the name that way, and the `exports` of its package turned it away.
    pub is_hidden_from_require: bool,
    pub is_hidden_from_import: bool,
}

/// `package_names::FurtherPackageName`, as the executable holds it: the name of a package, a key of its `exports`, a folder whose `package.json` names its main file, or a name that the build followed.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct CompiledFurtherPackageName {
    /// The public path that the name would have as a file: `<folder>/node_modules/<name>`. That of a folder ends in `/`, and a name that the build followed stands behind its folder and `//`.
    pub path: &'static [u8],
    /// The public paths of the compiled files that `require` finds under the name, and that `import` finds.
    pub required: Option<&'static [u8]>,
    pub imported: Option<&'static [u8]>,
    /// The name is that of a package with `exports`: below it only what is written down is found.
    pub hides_other_paths: bool,
}

/// One target of a key of "paths" in a tsconfig.json, or its "baseUrl".
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct CompiledPathAlias {
    /// The public path of the topmost folder that the tsconfig.json applies to. It applies below that folder too, down to a folder with aliases of its own.
    pub folder: &'static [u8],
    /// With at most one `*`. Empty: the tsconfig.json maps nothing.
    pub key: &'static [u8],
    /// A path relative to `folder`, with a `*` where the text that the key's `*` matched goes.
    pub target: &'static [u8],
    pub is_base_url: bool,
}

/// Names that are decoded when one is first looked up.
pub struct NamesReadLater<T: 'static> {
    encoded: &'static [u8],
    entry_point_count: usize,
    read: fn(&'static [u8], usize) -> Box<[T]>,
    names: OnceLock<Box<[T]>>,
}

impl<T> NamesReadLater<T> {
    /// Without `encoded` bytes there are no names.
    pub fn new(
        encoded: &'static [u8],
        entry_point_count: usize,
        read: fn(&'static [u8], usize) -> Box<[T]>,
    ) -> NamesReadLater<T> {
        NamesReadLater {
            encoded,
            entry_point_count,
            read,
            names: OnceLock::new(),
        }
    }

    pub fn is_empty(&self) -> bool {
        match self.names.get() {
            Some(names) => names.is_empty(),
            None => self.encoded.is_empty(),
        }
    }
}

impl<T> From<Box<[T]>> for NamesReadLater<T> {
    fn from(names: Box<[T]>) -> NamesReadLater<T> {
        NamesReadLater {
            names: OnceLock::from(names),
            ..NamesReadLater::new(b"", 0, |_, _| Box::new([]))
        }
    }
}

impl<T> core::ops::Deref for NamesReadLater<T> {
    type Target = [T];

    fn deref(&self) -> &[T] {
        self.names.get_or_init(|| match self.encoded {
            b"" => Box::new([]),
            encoded => (self.read)(encoded, self.entry_point_count),
        })
    }
}

/// `--aot-program-file`: the file stands where the executable would.
pub static FILE_IN_PLACE_OF_EXECUTABLE: OnceLock<FileInPlaceOfExecutable> = OnceLock::new();

pub struct FileInPlaceOfExecutable {
    pub path: Box<[u8]>,
    pub can_be_started: bool,
}

pub struct CompiledProgram {
    /// Every image of the executable, one behind the other. The first is that of the program the process starts with.
    pub image: &'static [u8],
    /// Where `image` begins.
    pub backing_file: Option<ImageFile>,
    /// Ascending by `file_index`.
    pub entry_points: Box<[CompiledEntryPoint]>,
    pub preserves_source_paths: bool,
    /// Indices into `entry_points`, ascending by `compare_source_paths`.
    source_path_order: Box<[u32]>,
    /// Ascending by `path`.
    package_names: NamesReadLater<CompiledPackageName>,
    /// Those of one folder are in the order of its tsconfig.json.
    path_aliases: Box<[CompiledPathAlias]>,
    /// Of an executable that loads code from disk: the root directory of the build, relative to the working directory of the build.
    root_below_working_directory: Option<&'static [u8]>,
    /// Where the root directory of the build lies, seen from the folder of the executable that the build wrote: `../src`.
    root_from_executable: Option<&'static [u8]>,
    /// Of a program that holds `__dirname`, `__filename` or an answer of `require.resolve`: the root directory of the build, which those paths begin with.
    root_on_build_machine: Option<&'static [u8]>,
    /// The paths below the root of the files given to `--asset` that their base names find too, each followed by a zero byte.
    assets_named_at_root: &'static [u8],
    /// `encode_refused_data`, one record after the other.
    refused_data: &'static [u8],
    /// `encode_files_for_file_system_alone`
    files_for_file_system_alone: &'static [u8],
    /// `--loader` and `[loader]` of bunfig.toml: `bun_aot::module_keys::encode_loaders_given_to_build`.
    loaders_given_to_build: &'static [u8],
    /// Ascending by path.
    further_package_names: NamesReadLater<CompiledFurtherPackageName>,
    /// Built with `--aot-allow-code-from-disk`. Whether the program itself loads such code is the image's to say.
    pub allows_code_from_disk: bool,
    pub names_plugin: bool,
    /// The last folders of the root directory where the program writes a path that goes up out of them and comes back.
    root_folders_spelled: &'static [u8],
    /// How many folders above the root directory of the build the folder lies that `/$bunfs/_.._` stands for: one more than the highest file of the program. 0: no file lies above the root directory.
    levels_above_root: usize,
    /// `CompiledProgram::highest_level_of_names`
    highest_level_of_names: OnceLock<usize>,
    module_lookup: OnceLock<ModuleLookup>,
    test_of_path_starts: OnceLock<TestOfPathStart>,
    test_of_names_left_outside: OnceLock<TestOfNamesLeftOutside>,
    module_listing: OnceLock<ModuleListing>,
    /// What every path that the executable answers for outside of its own root begins with; found by the graph at the first question.
    pub common_start_of_source_paths: OnceLock<Option<Box<[u8]>>>,
    /// `StandaloneModuleGraph::find_folders_above_root_with_code`
    pub folders_above_root_with_code: OnceLock<Box<[usize]>>,
}

/// Answers the public path of the module compiled at that path, in memory that is never freed.
pub type ModuleLookup = fn(&[u8]) -> Option<&'static [u8]>;

/// False: the `ModuleLookup` finds nothing under any path that begins with the text.
pub type TestOfPathStart = fn(&[u8]) -> bool;
/// `--external`: takes the specifier and the directory of the importer.
pub type TestOfNamesLeftOutside = fn(&[u8], &[u8]) -> bool;

/// Calls the function with the public path of each compiled file whose path begins with the text, until it answers false. Any thread may ask.
pub type ModuleListing = fn(&[u8], &mut dyn FnMut(&[u8]) -> bool);

/// A `ModuleLookup`, or one among the entry points.
type Lookup<'a> = &'a dyn Fn(&[u8]) -> Option<&'static [u8]>;

/// What `bun run` tries for a path that names no file as spelled.
#[derive(Copy, Clone)]
pub struct ExtensionSearch<'a> {
    pub extensions: &'a [Box<[u8]>],
    pub extra_extensions: &'a [Box<[u8]>],
    /// The TypeScript extensions that a written extension of a path also stands for.
    pub rewritten_extensions: &'a dyn Fn(&[u8], &[u8]) -> &'static [&'static [u8]],
}

#[derive(Copy, Clone)]
pub struct HowNamed {
    /// The specifier was written as the name of a directory, like `./a/`.
    pub names_directory: bool,
    pub is_require: bool,
    /// A name that the build wrote down leads only to an entry point. A path finds any compiled file.
    pub finds_entry_points_alone: bool,
}

/// What an executable answers for a bare specifier.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum PackageLookup {
    Found(&'static [u8]),
    /// The package has `exports`, which do not list the name. `bun run` looks no further.
    Hidden,
    Unknown,
}

/// The files that lay above the root directory of the build have a mount of their own beside the root, `/$bunfs/_.._`. It stands for a folder above them all, and each folder on the way down from there to the root directory is spelled `_.._` too. So a `..` that a program joins to such a path takes a folder away and leads up, as on disk.
const PARENT_OF_ROOT: &[u8] = b"_.._";

/// Behind the public path of the folder of a package: the disk of the build held that folder, so `bun run` finds no copy of the package further up.
pub const ENDS_SEARCH: &[u8] = b"//";

/// Behind the public path of the folder of a package with `exports`: their keys below the package, each on a line. The build wrote a name down where a key leads to a compiled file. Any other name that a key gives may lead to a file on the disk.
pub const KEYS_OF_EXPORTS: &[u8] = b"//*";

/// Whether one of `keys`, which stand behind `KEYS_OF_EXPORTS`, gives `subpath` of its package, `/lib/a.js`, a target, as `ESModule::resolve_imports_exports` matches them.
pub(crate) fn is_given_by_key(keys: &[u8], subpath: &[u8]) -> bool {
    bun_core::strings::split(keys, b"\n").any(|key| match split_at_star(key) {
        Some((start, end)) => {
            subpath.len() >= key.len() && subpath.starts_with(start) && subpath.ends_with(end)
        }
        None if key.ends_with(b"/") => subpath.starts_with(key),
        None => subpath == key,
    })
}

/// Behind a public path without its extension, or that of a folder: on the disk of the build `bun run` finds a file under it that was not compiled.
pub const LEADS_OUTSIDE: &[u8] = b"//.";
/// The same for the name written as that of a folder, `./tool/`.
pub const LEADS_OUTSIDE_AS_FOLDER: &[u8] = b"///.";

pub(crate) fn is_relative_specifier(specifier: &[u8]) -> bool {
    let after_dots = specifier
        .strip_prefix(b"..")
        .or_else(|| specifier.strip_prefix(b"."));
    after_dots.is_some_and(|rest| rest.first().is_none_or(|&byte| is_sep(byte)))
}

/// The name of the package whose `exports` `bun run` reads for the specifier.
fn find_name_of_package_with_exports(specifier: &[u8]) -> Option<&[u8]> {
    let name = Package::parse_name(specifier)?;
    let is_name =
        !name.starts_with(b".") && bun_core::strings::index_of_any(name, b"\\%").is_none();
    is_name.then_some(name)
}

fn split_path(path: &[u8]) -> impl Iterator<Item = &[u8]> {
    bun_paths::without_nt_prefix(path).split(|&byte| is_sep(byte))
}

/// `..` removes the segment before it. Where there is none it stays.
fn push_segments<'p>(kept: &mut Vec<&'p [u8]>, segments: impl Iterator<Item = &'p [u8]>) {
    for segment in segments {
        match segment {
            b"" | b"." => {}
            b".." => match kept.last() {
                Some(&last) if last != b".." => {
                    kept.pop();
                }
                Some(_) | None => kept.push(b".."),
            },
            _ => kept.push(segment),
        }
    }
}

fn count_levels_above_root(segments: &[&[u8]]) -> usize {
    let is_above = |segment: &&&[u8]| **segment == b"..";
    segments.iter().take_while(is_above).count()
}

/// The way from the root directory of the build to what a public path names: a `..` for each folder that it lies above the root directory, then names.
fn segments_below_public_root<'p>(
    root: &[u8],
    levels_above_root: usize,
    base: &'p [u8],
    written: &'p [u8],
) -> Option<Vec<&'p [u8]>> {
    let mut segments = split_path(base);
    let root = root.strip_suffix(b"/").unwrap_or(root);
    let (above_root, name_of_root) =
        root.split_at(bun_core::strings::last_index_of_char(root, b'/')? + 1);
    for segment in bun_core::strings::split(above_root.strip_suffix(b"/")?, b"/") {
        if segments.next() != Some(segment) {
            return None;
        }
    }
    // A slash too many and a `.` name nothing: a mount is known by the first name behind them.
    let names = segments.filter(|name| !name.is_empty() && *name != b".");
    let mut segments = names.peekable();
    let mut kept = Vec::new();

    if segments.next_if_eq(&name_of_root).is_none() {
        let most = match levels_above_root {
            0 => 0,
            levels => levels + 1,
        };
        let mut spelled = 0;
        while spelled < most && segments.next_if_eq(&PARENT_OF_ROOT).is_some() {
            spelled += 1;
        }
        let level = match spelled {
            // A program that goes up from a path in the root, with `..` in a URL or in `path.join()`, names what lies beside the root.
            0 => 1,
            _ => most - spelled,
        };
        kept.extend(core::iter::repeat_n(&b".."[..], level));
    }
    push_segments(&mut kept, segments.chain(split_path(written)));
    Some(kept)
}

/// The public path of what `segments` lead to from the root directory of the build, without a trailing `/`.
/// No file of the program lies above the mount. What the build wrote down about a `node_modules` up there has a `_.._` behind the root for each folder that it lies above the root directory.
fn spell_public_path(public_root: &[u8], levels_above_root: usize, segments: &[&[u8]]) -> Vec<u8> {
    let level = count_levels_above_root(segments);
    let root = public_root.strip_suffix(b"/").unwrap_or(public_root);
    let name_of_root = bun_core::strings::last_index_of_char(root, b'/').map_or(0, |at| at + 1);
    let (start, folders) = match (1..=levels_above_root).contains(&level) {
        true => (&root[..name_of_root], levels_above_root + 1 - level),
        false => (public_root, level),
    };
    let below = segments[level..].join(&b"/"[..]);
    let mut path = [start, &b"_.._/".repeat(folders)[..], &below[..]].concat();
    if path.ends_with(b"/") {
        path.pop();
    }
    path
}

/// The public path of the folder that `relative` leads to from the root directory of the build, without a trailing `/`.
pub(crate) fn public_path_from_root(
    public_root: &[u8],
    levels_above_root: usize,
    relative: &[u8],
) -> Vec<u8> {
    let mut kept = Vec::new();
    push_segments(&mut kept, split_path(relative));
    spell_public_path(public_root, levels_above_root, &kept)
}

/// The name that `bun build --compile` gives the file of a public path, behind its root: a `_.._` for each folder that the file lies above the root directory of the build.
pub fn name_in_plain_executable(
    public_root: &[u8],
    levels_above_root: usize,
    path: &[u8],
) -> Option<Vec<u8>> {
    let kept = segments_below_public_root(public_root, levels_above_root, path, b"")?;
    let spelled = spell_public_path(public_root, 0, &kept);
    Some(spelled[spelled.len().min(public_root.len())..].to_vec())
}

/// The public path a file would have, without a trailing `/`.
pub fn join_public_path(
    public_root: &[u8],
    levels_above_root: usize,
    source_dir: &[u8],
    specifier: &[u8],
) -> Option<Vec<u8>> {
    let kept = join_below_public_root(public_root, levels_above_root, source_dir, specifier)?;
    Some(spell_public_path(public_root, levels_above_root, &kept))
}

fn join_below_public_root<'p>(
    public_root: &[u8],
    levels_above_root: usize,
    source_dir: &'p [u8],
    specifier: &'p [u8],
) -> Option<Vec<&'p [u8]>> {
    let (base, written): (&[u8], &[u8]) = if is_relative_specifier(specifier) {
        (source_dir, specifier)
    } else {
        (specifier, b"")
    };
    if !is_bun_standalone_file_path(base) {
        return None;
    }
    // `path.join()` has taken the `..` out of such a path. From the root, one step up leads beside the root. From the mount of what lay above the root, a way that leaves it leads above everything that the executable holds.
    if written.is_empty()
        && find_mount_of_public_path(public_root, source_dir) == Some(PARENT_OF_ROOT)
        && find_mount_of_public_path(public_root, base)
            .is_some_and(|mount| mount != PARENT_OF_ROOT && !is_name_of_root(public_root, mount))
    {
        return None;
    }
    segments_below_public_root(public_root, levels_above_root, base, written)
}

fn is_name_of_root(public_root: &[u8], name: &[u8]) -> bool {
    let root = public_root.strip_suffix(b"/").unwrap_or(public_root);
    split_path(root).last() == Some(name)
}

/// The first name of a public path behind what the mounts share: that of the root, `_.._`, or the name of what lies beside the root.
fn find_mount_of_public_path<'p>(public_root: &[u8], path: &'p [u8]) -> Option<&'p [u8]> {
    let root = public_root.strip_suffix(b"/").unwrap_or(public_root);
    let shared = split_path(root).count().checked_sub(1)?;
    let mut segments = split_path(path);
    if !split_path(root)
        .take(shared)
        .all(|segment| segments.next() == Some(segment))
    {
        return None;
    }
    segments.find(|name| !name.is_empty() && *name != b".")
}

/// Where to search from for what a module in `source_dir`, a directory of public paths, names outside the executable, when `base` stands for the root directory of the build: the directory itself, then each of its parents below the root.
pub fn directories_of_importer(
    public_root: &[u8],
    levels_above_root: usize,
    source_dir: &[u8],
    base: &[u8],
) -> Vec<Vec<u8>> {
    let segments = segments_below_public_root(public_root, levels_above_root, source_dir, b"");
    let segments = segments.unwrap_or_default();
    let join = |count: usize| {
        let relative = segments[..count].join(&b"/"[..]);
        Path::resolve(&[base, &relative]).to_vec()
    };
    let mut len = 0;
    let fits = |segment: &&&[u8]| {
        len += segment.len() + 1;
        len < bun_paths::MAX_PATH_BYTES
    };
    let count = segments.iter().take_while(fits).count();
    (1..=count).rev().map(join).collect()
}

/// The path without the extension of its last name: `find_file()` puts others in its place.
fn start_of_every_spelling(path: &[u8]) -> &[u8] {
    let is_end_of_start = |&byte: &u8| byte == b'.' || is_sep(byte);
    match path.iter().rposition(is_end_of_start) {
        Some(dot) if path[dot] == b'.' => &path[..dot],
        _ => path,
    }
}

fn find_with_extensions(
    stem: &[u8],
    search: &ExtensionSearch<'_>,
    lookup: Lookup<'_>,
) -> Option<&'static [u8]> {
    let mut extensions = search.extensions.iter().chain(search.extra_extensions);
    extensions.find_map(|extension| lookup(&[stem, &extension[..]].concat()))
}

fn find_file(
    path: &[u8],
    names_directory: bool,
    search: &ExtensionSearch<'_>,
    lookup: Lookup<'_>,
) -> Option<&'static [u8]> {
    let with_extension = || match names_directory {
        true => None,
        false => find_with_extensions(path, search, lookup),
    };
    let found = lookup(path).or_else(with_extension);
    if found.is_some() {
        return found;
    }
    let name_start = path
        .iter()
        .rposition(|&byte| is_sep(byte))
        .map_or(0, |separator| separator + 1);
    let dot = name_start + bun_core::strings::last_index_of_char(&path[name_start..], b'.')?;
    let (stem, extension) = path.split_at(dot);
    let mut rewritten = (search.rewritten_extensions)(extension, path).iter();
    rewritten.find_map(|&extension| lookup(&[stem, extension].concat()))
}

#[inline]
fn normalize_separator(byte: u8) -> u8 {
    if cfg!(windows) && byte == b'\\' {
        b'/'
    } else {
        byte
    }
}

pub fn compare_source_paths(a: &[u8], b: &[u8]) -> Ordering {
    if cfg!(windows) {
        return a
            .iter()
            .copied()
            .map(normalize_separator)
            .cmp(b.iter().copied().map(normalize_separator));
    }
    a.cmp(b)
}

pub(crate) fn is_in_directory(path: &[u8], directory: &[u8]) -> bool {
    path.len() > directory.len()
        && is_sep(path[directory.len()])
        && compare_source_paths(&path[..directory.len()], directory).is_eq()
}

/// Whether `path` sorts before every path in `directory`.
pub(crate) fn sorts_before_directory_contents(path: &[u8], directory: &[u8]) -> bool {
    match compare_source_paths(&path[..path.len().min(directory.len())], directory) {
        Ordering::Less => true,
        Ordering::Greater => false,
        Ordering::Equal => path
            .get(directory.len())
            .is_none_or(|&byte| normalize_separator(byte) < b'/'),
    }
}

/// Where the parser refused a file of data at the build, and a sentence that holds nothing of the file: what the parser says quotes the text. No byte of the file is in the executable.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct RefusedData<'a> {
    /// What the engine's parser of JSON throws. Every other parser is Bun's, and throws a `BuildMessage`.
    pub is_syntax_error: bool,
    pub message: &'a [u8],
    pub line: i32,
    pub column: i32,
    pub offset: u32,
    pub length: u32,
}

pub fn encode_refused_data(path: &[u8], refused: &RefusedData<'_>) -> Vec<u8> {
    let mut record = Vec::new();
    for text in [path, refused.message] {
        record.extend_from_slice(&(text.len() as u32).to_le_bytes());
        record.extend_from_slice(text);
    }
    record.extend_from_slice(&u32::from(refused.is_syntax_error).to_le_bytes());
    record.extend_from_slice(&refused.line.to_le_bytes());
    record.extend_from_slice(&refused.column.to_le_bytes());
    record.extend_from_slice(&refused.offset.to_le_bytes());
    record.extend_from_slice(&refused.length.to_le_bytes());
    record
}

const FILE_FOR_FILE_SYSTEM_RECORD: usize = 4 * size_of::<u32>() + size_of::<i64>();

/// A file that the build laid into the executable for `node:fs` to find, or a folder that only such files bring into sight.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct PathForFileSystemAlone {
    pub path_below_root: Vec<u8>,
    /// When it was last changed on the disk of the build, in milliseconds. A folder is as new as the newest file in it that the executable holds.
    pub modified_at: i64,
    pub is_folder: bool,
    /// Passed as `--asset`, so `Bun.embeddedFiles` lists it.
    pub is_asset: bool,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct FoundForFileSystemAlone {
    /// Its place among them, from 1.
    pub number: u32,
    pub modified_at: i64,
    pub is_folder: bool,
    pub is_asset: bool,
}

/// The folders that hold `path`, from its own upward, as long as their paths have `least_length` bytes.
pub fn folders_up_to(path: &[u8], least_length: usize) -> impl Iterator<Item = &[u8]> {
    fn folder_of<'p>(path: &&'p [u8]) -> Option<&'p [u8]> {
        bun_core::strings::last_index_of_char(path, b'/').map(|end| &path[..end])
    }
    core::iter::successors(folder_of(&path), folder_of)
        .take_while(move |folder| folder.len() >= least_length)
}

/// The number of paths, one record for each path (offset, length, is a folder, is an asset, modification time), then the paths.
pub fn encode_files_for_file_system_alone(mut paths: Vec<PathForFileSystemAlone>) -> Vec<u8> {
    if paths.is_empty() {
        return Vec::new();
    }
    paths.shared_sort();
    paths.dedup_by(|later, earlier| later.path_below_root == earlier.path_below_root);
    let mut records = (paths.len() as u32).to_le_bytes().to_vec();
    let mut start = 0u32;
    for path in &paths {
        records.extend_from_slice(&start.to_le_bytes());
        records.extend_from_slice(&(path.path_below_root.len() as u32).to_le_bytes());
        records.extend_from_slice(&u32::from(path.is_folder).to_le_bytes());
        records.extend_from_slice(&u32::from(path.is_asset).to_le_bytes());
        records.extend_from_slice(&path.modified_at.to_le_bytes());
        start += path.path_below_root.len() as u32;
    }
    records.extend(paths.iter().flat_map(|path| &path.path_below_root));
    records
}

fn find_for_file_system_alone(records: &[u8], path: &[u8]) -> Option<FoundForFileSystemAlone> {
    let (count, records) = records.split_first_chunk::<4>()?;
    let count = u32::from_le_bytes(*count) as usize;
    let (records, paths) =
        records.split_at_checked(count.checked_mul(FILE_FOR_FILE_SYSTEM_RECORD)?)?;
    let read = |index: usize| -> Option<(&[u8], FoundForFileSystemAlone)> {
        let record = records.get(index * FILE_FOR_FILE_SYSTEM_RECORD..)?;
        let (start, record) = record.split_first_chunk::<4>()?;
        let (length, record) = record.split_first_chunk::<4>()?;
        let (is_folder, record) = record.split_first_chunk::<4>()?;
        let (is_asset, record) = record.split_first_chunk::<4>()?;
        let (modified_at, _) = record.split_first_chunk::<8>()?;
        let start = u32::from_le_bytes(*start) as usize;
        let listed = paths.get(start..start.checked_add(u32::from_le_bytes(*length) as usize)?)?;
        let found = FoundForFileSystemAlone {
            number: index as u32 + 1,
            modified_at: i64::from_le_bytes(*modified_at),
            is_folder: u32::from_le_bytes(*is_folder) != 0,
            is_asset: u32::from_le_bytes(*is_asset) != 0,
        };
        Some((listed, found))
    };
    let (mut low, mut high) = (0, count);
    while low < high {
        let middle = low + (high - low) / 2;
        let (listed, found) = read(middle)?;
        match listed.cmp(path) {
            core::cmp::Ordering::Less => low = middle + 1,
            core::cmp::Ordering::Greater => high = middle,
            core::cmp::Ordering::Equal => return Some(found),
        }
    }
    None
}

fn read_refused_data<'a>(rest: &mut &'a [u8]) -> Option<(&'a [u8], RefusedData<'a>)> {
    fn read_number(rest: &mut &[u8]) -> Option<u32> {
        let (number, behind) = rest.split_first_chunk::<4>()?;
        *rest = behind;
        Some(u32::from_le_bytes(*number))
    }
    fn read_text<'a>(rest: &mut &'a [u8]) -> Option<&'a [u8]> {
        let length = read_number(rest)? as usize;
        let (text, behind) = rest.split_at_checked(length)?;
        *rest = behind;
        Some(text)
    }
    let (path, message) = (read_text(rest)?, read_text(rest)?);
    let refused = RefusedData {
        is_syntax_error: read_number(rest)? != 0,
        message,
        line: read_number(rest)? as i32,
        column: read_number(rest)? as i32,
        offset: read_number(rest)?,
        length: read_number(rest)?,
    };
    Some((path, refused))
}

impl CompiledProgram {
    pub fn new(
        image: &'static [u8],
        backing_file: Option<ImageFile>,
        entry_points: Box<[CompiledEntryPoint]>,
        source_path_order: Box<[u32]>,
        preserves_source_paths: bool,
    ) -> CompiledProgram {
        debug_assert!(entry_points.is_sorted_by_key(|entry_point| entry_point.file_index));
        debug_assert!(
            source_path_order
                .iter()
                .all(|&index| (index as usize) < entry_points.len())
        );
        CompiledProgram {
            image,
            backing_file,
            entry_points,
            preserves_source_paths,
            source_path_order,
            package_names: NamesReadLater::from(Box::default()),
            path_aliases: Box::new([]),
            root_below_working_directory: None,
            root_from_executable: None,
            root_on_build_machine: None,
            assets_named_at_root: b"",
            refused_data: b"",
            files_for_file_system_alone: b"",
            loaders_given_to_build: b"",
            further_package_names: NamesReadLater::from(Box::default()),
            allows_code_from_disk: false,
            names_plugin: false,
            root_folders_spelled: b"",
            levels_above_root: 0,
            highest_level_of_names: OnceLock::new(),
            module_lookup: OnceLock::new(),
            test_of_path_starts: OnceLock::new(),
            test_of_names_left_outside: OnceLock::new(),
            module_listing: OnceLock::new(),
            common_start_of_source_paths: OnceLock::new(),
            folders_above_root_with_code: OnceLock::new(),
        }
    }

    #[cfg(test)]
    pub fn with_package_names(
        mut self,
        package_names: Box<[CompiledPackageName]>,
    ) -> CompiledProgram {
        debug_assert!(package_names.is_sorted_by_key(|name| name.path));
        let mut indices = package_names
            .iter()
            .flat_map(|name| [name.required, name.imported])
            .flatten();
        debug_assert!(indices.all(|index| (index as usize) < self.entry_points.len()));
        self.package_names = package_names.into();
        self
    }

    pub fn with_package_names_read_later(
        mut self,
        names: NamesReadLater<CompiledPackageName>,
    ) -> CompiledProgram {
        self.package_names = names;
        self
    }

    pub fn with_path_aliases(mut self, aliases: Box<[CompiledPathAlias]>) -> CompiledProgram {
        self.path_aliases = aliases;
        self
    }

    pub fn with_root_below_working_directory(
        mut self,
        root: Option<&'static [u8]>,
    ) -> CompiledProgram {
        self.root_below_working_directory = root;
        self
    }

    pub fn with_code_from_disk(mut self, allows_code_from_disk: bool) -> CompiledProgram {
        self.allows_code_from_disk = allows_code_from_disk;
        self
    }

    pub fn with_plugin_named(mut self, names_plugin: bool) -> CompiledProgram {
        self.names_plugin = names_plugin;
        self
    }

    pub fn with_root_folders_spelled(mut self, folders: &'static [u8]) -> CompiledProgram {
        self.root_folders_spelled = folders;
        self
    }

    pub fn with_levels_above_root(mut self, levels: usize) -> CompiledProgram {
        self.levels_above_root = levels;
        self
    }

    pub fn levels_above_root(&self) -> usize {
        self.levels_above_root
    }

    /// `join_public_path` in this executable.
    pub fn join_public_path(
        &self,
        public_root: &[u8],
        source_dir: &[u8],
        specifier: &[u8],
    ) -> Option<Vec<u8>> {
        join_public_path(public_root, self.levels_above_root, source_dir, specifier)
    }

    /// The key under which an asset is mounted. `path` leads to it from the root directory.
    pub fn join_public_asset_path(&self, public_root: &[u8], path: &[u8]) -> Option<Vec<u8>> {
        self.join_public_path(public_root, public_root, path)
    }

    pub fn with_further_package_names(
        mut self,
        names: NamesReadLater<CompiledFurtherPackageName>,
    ) -> CompiledProgram {
        self.further_package_names = names;
        self
    }

    pub fn with_root_from_executable(mut self, root: Option<&'static [u8]>) -> CompiledProgram {
        self.root_from_executable = root;
        self
    }

    pub fn with_root_on_build_machine(mut self, root: Option<&'static [u8]>) -> CompiledProgram {
        self.root_on_build_machine = root;
        self
    }

    pub fn root_on_build_machine(&self) -> Option<&'static [u8]> {
        self.root_on_build_machine
    }

    pub fn with_assets_named_at_root(mut self, paths: &'static [u8]) -> CompiledProgram {
        self.assets_named_at_root = paths;
        self
    }

    pub fn with_refused_data(mut self, records: &'static [u8]) -> CompiledProgram {
        self.refused_data = records;
        self
    }

    pub fn with_files_for_file_system_alone(mut self, records: &'static [u8]) -> CompiledProgram {
        self.files_for_file_system_alone = records;
        self
    }

    /// What the build laid at `path_below_root` for `node:fs` to find, where nobody embedded it.
    pub fn find_for_file_system_alone(
        &self,
        path_below_root: &[u8],
    ) -> Option<FoundForFileSystemAlone> {
        find_for_file_system_alone(self.files_for_file_system_alone, path_below_root)
    }

    pub fn with_loaders_given_to_build(mut self, loaders: &'static [u8]) -> CompiledProgram {
        self.loaders_given_to_build = loaders;
        self
    }

    pub fn loaders_given_to_build(&self) -> &'static [u8] {
        self.loaders_given_to_build
    }

    /// `path`: that of the module that stands for the file.
    pub fn find_refused_data(&self, path: &[u8]) -> Option<RefusedData<'static>> {
        let mut rest = self.refused_data;
        while !rest.is_empty() {
            let (of, refused) = read_refused_data(&mut rest)?;
            if of == path {
                return Some(refused);
            }
        }
        None
    }

    pub fn holds_refused_data_starting_with(&self, start: &[u8]) -> bool {
        let mut rest = self.refused_data;
        while !rest.is_empty() {
            match read_refused_data(&mut rest) {
                Some((of, _)) if of.starts_with(start) => return true,
                Some(_) => {}
                None => return false,
            }
        }
        false
    }

    pub fn assets_named_at_root(&self, base_name: &[u8]) -> impl Iterator<Item = &'static [u8]> {
        self.paths_named_at_root()
            .filter(move |path| bun_paths::basename(path) == base_name)
    }

    pub fn paths_named_at_root(&self) -> impl Iterator<Item = &'static [u8]> {
        bun_core::strings::split(self.assets_named_at_root, b"\0").filter(|path| !path.is_empty())
    }

    /// Where the file that the executable knows as `path` lay on the machine that built it: what `require.resolve` answers, as with `bun build --compile`.
    pub fn source_path_of_public(&self, public_root: &[u8], path: &[u8]) -> Option<Vec<u8>> {
        let root = self.root_on_build_machine?;
        if !is_bun_standalone_file_path(path) {
            return None;
        }
        // It lists nothing for the root itself.
        let deepest = directories_of_importer(public_root, self.levels_above_root, path, root)
            .into_iter()
            .next();
        Some(deepest.unwrap_or_else(|| root.to_vec()))
    }

    /// The path under which the executable knows `path`, a file or a folder of the machine that built it.
    pub fn public_path_of_source(&self, public_root: &[u8], path: &[u8]) -> Option<Vec<u8>> {
        let root = self.root_on_build_machine?;
        if !bun_paths::is_absolute(path) || is_bun_standalone_file_path(path) {
            return None;
        }
        let below_root = [b"./", Path::relative(root, path).as_bytes()].concat();
        self.join_public_path(public_root, public_root, &below_root)
    }

    /// Where the root directory lies below the folder of this executable, wherever it is installed.
    pub fn root_beside_executable(&self, executable: &[u8]) -> Option<Vec<u8>> {
        let root = self.root_from_executable?;
        Some(Path::resolve(&[executable, b"..", root]).to_vec())
    }

    pub fn knows_root_on_disk(&self) -> bool {
        self.root_below_working_directory.is_some()
    }

    /// The folder on disk that stands for the root directory of the build.
    pub fn root_on_disk(&self, working_directory: &[u8]) -> Option<Vec<u8>> {
        let root = self.root_below_working_directory?;
        Some(Path::resolve(&[working_directory, root]).to_vec())
    }

    pub fn set_module_lookup(&self, lookup: ModuleLookup) {
        let is_first = self.module_lookup.set(lookup).is_ok();
        debug_assert!(is_first);
    }

    pub fn set_test_of_path_starts(&self, test: TestOfPathStart) {
        let is_first = self.test_of_path_starts.set(test).is_ok();
        debug_assert!(is_first);
    }

    pub fn set_test_of_names_left_outside(&self, test: TestOfNamesLeftOutside) {
        let is_first = self.test_of_names_left_outside.set(test).is_ok();
        debug_assert!(is_first);
    }

    /// Code that the executable loads from disk finds a package where `bun run` finds it, on disk, also one that was compiled in: a second instance.
    pub fn leaves_package_to_disk(
        &self,
        public_root: &[u8],
        source_dir: &[u8],
        specifier: &[u8],
    ) -> bool {
        self.allows_code_from_disk
            && self.looks_for_package_from_disk(public_root, source_dir, specifier)
    }

    /// No compiled file lies in `source_dir` or below it: the build never asked what is found from there.
    pub fn looks_for_package_from_disk(
        &self,
        public_root: &[u8],
        source_dir: &[u8],
        specifier: &[u8],
    ) -> bool {
        !self.preserves_source_paths
            && bun_paths::is_package_path(specifier)
            && bun_paths::is_absolute(source_dir)
            && !is_bun_standalone_file_path(source_dir)
            && (self.public_path_of_source(public_root, source_dir))
                .is_none_or(|path| !self.holds_module_below(&path))
    }

    pub fn leaves_outside(&self, source_dir: &[u8], specifier: &[u8]) -> bool {
        let test = self.test_of_names_left_outside.get();
        test.is_some_and(|is_left_outside| is_left_outside(specifier, source_dir))
    }

    /// Hands `search` the lookup of the image. A file is looked for under some twenty spellings, which begin alike.
    fn search_image<Found>(&self, search: impl FnOnce(Lookup<'_>) -> Found) -> Option<Found> {
        let lookup = self.module_lookup.get()?;
        let Some(may_hold) = self.test_of_path_starts.get() else {
            return Some(search(lookup));
        };
        let tested: RefCell<(Vec<u8>, bool)> = RefCell::new((Vec::new(), true));
        Some(search(&|path| {
            let start = start_of_every_spelling(path);
            let mut tested = tested.borrow_mut();
            if !tested.1 && path.starts_with(&tested.0) {
                return None;
            }
            let found = lookup(path);
            if found.is_none() && tested.0 != start {
                *tested = (start.to_vec(), may_hold(start));
            }
            found
        }))
    }

    pub fn set_module_listing(&self, listing: ModuleListing) {
        let is_first = self.module_listing.set(listing).is_ok();
        debug_assert!(is_first);
    }

    /// Calls `each` with the path of every compiled file below `directory`, which is written with forward slashes and without one at its end, until `each` answers false. The paths have forward slashes.
    pub fn for_each_module_below(&self, directory: &[u8], each: &mut dyn FnMut(&[u8]) -> bool) {
        self.for_each_module_starting_with([directory, b"/"].concat(), each);
    }

    fn for_each_module_starting_with(
        &self,
        mut start: Vec<u8>,
        each: &mut dyn FnMut(&[u8]) -> bool,
    ) {
        let may_hold = self.test_of_path_starts.get();
        if may_hold.is_some_and(|may_hold| !may_hold(&start)) {
            return;
        }
        let Some(listing) = self.module_listing.get() else {
            return;
        };
        bun_paths::to_native_in_place(&mut start);
        listing(&start, &mut |path| {
            // A file that only an attribute asks for stands under its path, a question mark and the name of the form.
            let path = bun_core::strings::split(path, b"?").next().unwrap_or(path);
            each(&bun_paths::to_portable(path))
        });
    }

    /// Whether the image may hold a module at `path` or below it. `path` is followed by a `/` that is not part of it. Nothing is listed, and where the folder of `path` holds no code nothing is looked up.
    pub fn may_hold_module_at_or_below(&self, path_and_slash: &[u8]) -> Option<bool> {
        let (lookup, may_hold) = (self.module_lookup.get()?, self.test_of_path_starts.get()?);
        let path = path_and_slash.strip_suffix(b"/")?;
        Some(may_hold(path) && (may_hold(path_and_slash) || lookup(path).is_some()))
    }

    pub fn holds_module_below(&self, directory: &[u8]) -> bool {
        let mut holds_one = false;
        self.for_each_module_below(directory, &mut |_| {
            holds_one = true;
            false
        });
        holds_one
    }

    /// `path` has forward slashes.
    pub fn holds_module_at(&self, path: &[u8]) -> bool {
        let mut is_first = false;
        // The paths come in their order, so the path itself comes in front of all that it begins.
        self.for_each_module_starting_with(path.to_vec(), &mut |first| {
            is_first = first == path;
            false
        });
        is_first
    }

    pub fn entry_point_by_module_path(&self, path: &[u8]) -> Option<&CompiledEntryPoint> {
        self.entry_points
            .iter()
            .find(|entry_point| compare_source_paths(entry_point.module_path, path).is_eq())
    }

    /// The public path of the compiled module that `specifier` names when imported from `source_dir`.
    pub fn resolve_module(
        &self,
        public_root: &[u8],
        source_dir: &[u8],
        specifier: &[u8],
        is_require: bool,
        search: &ExtensionSearch<'_>,
    ) -> Option<&'static [u8]> {
        self.search_image(|lookup| {
            self.resolve_module_among(
                lookup,
                public_root,
                source_dir,
                specifier,
                is_require,
                search,
            )
        })?
    }

    fn resolve_module_among(
        &self,
        lookup: Lookup<'_>,
        public_root: &[u8],
        source_dir: &[u8],
        specifier: &[u8],
        is_require: bool,
        search: &ExtensionSearch<'_>,
    ) -> Option<&'static [u8]> {
        if self.preserves_source_paths {
            return None;
        }
        let path = self.join_public_path(public_root, source_dir, specifier)?;
        let how = HowNamed {
            names_directory: Resolver::import_path_names_directory(specifier),
            is_require,
            finds_entry_points_alone: false,
        };
        self.find_file_or_directory(&path, how, search, lookup)
    }

    /// Whether `bun run` finds under `specifier` a file that the executable does not hold, where the executable would find another.
    pub fn leads_outside(
        &self,
        public_root: &[u8],
        source_dir: &[u8],
        specifier: &[u8],
        is_require: bool,
    ) -> bool {
        let how = HowNamed {
            names_directory: Resolver::import_path_names_directory(specifier),
            is_require,
            finds_entry_points_alone: false,
        };
        !self.preserves_source_paths
            && (self.join_public_path(public_root, source_dir, specifier))
                .is_some_and(|path| self.is_marked_as_leading_outside(&path, how))
    }

    fn is_marked_as_leading_outside(&self, path: &[u8], how: HowNamed) -> bool {
        let mark = match how.names_directory {
            true => LEADS_OUTSIDE_AS_FOLDER,
            false => LEADS_OUTSIDE,
        };
        !self.package_names.is_empty()
            && self.is_hidden_name(&[path, mark].concat(), how.is_require)
    }

    /// Removes `..` steps that the next name undoes: `../app/note.txt` is `note.txt` in the root directory `app`.
    fn cancel_root_folders<'p>(&self, parts: &[&'p [u8]]) -> Vec<&'p [u8]> {
        let folders = split_path(self.root_folders_spelled);
        let folders: Vec<&[u8]> = folders.collect();
        let mut above = count_levels_above_root(parts);
        let mut rest = &parts[above..];
        while above > 0
            && let Some(at) = folders.len().checked_sub(above)
            && rest.first() == Some(&folders[at])
        {
            above -= 1;
            rest = &rest[1..];
        }
        [&parts[..above], rest].concat()
    }

    /// `join_public_path` of a path that `node:fs` is given.
    pub fn join_public_file_path(&self, public_root: &[u8], path: &[u8]) -> Option<Vec<u8>> {
        let levels = self.levels_above_root;
        let parts = join_below_public_root(public_root, levels, public_root, path)?;
        let parts = self.cancel_root_folders(&parts);
        Some(spell_public_path(public_root, levels, &parts))
    }

    /// The compiled module that `specifier` names by going up out of the root directory and coming back through its folders.
    pub fn resolve_module_through_root_folders(
        &self,
        public_root: &[u8],
        source_dir: &[u8],
        specifier: &[u8],
        is_require: bool,
        search: &ExtensionSearch<'_>,
    ) -> Option<&'static [u8]> {
        if self.root_folders_spelled.is_empty() {
            return None;
        }
        let levels = self.levels_above_root;
        let parts = join_below_public_root(public_root, levels, source_dir, specifier)?;
        let above = count_levels_above_root(&parts);
        let folders: Vec<&[u8]> = split_path(self.root_folders_spelled).collect();
        let spelled = &folders[folders.len().checked_sub(above)?..];
        if above == 0 || parts.get(above..above * 2)? != spelled {
            return None;
        }
        let path = [public_root, &parts[above * 2..].join(&b"/"[..])].concat();
        let how = HowNamed {
            names_directory: Resolver::import_path_names_directory(specifier),
            is_require,
            finds_entry_points_alone: false,
        };
        self.search_image(|lookup| self.find_file_or_directory(&path, how, search, lookup))?
    }

    /// The public path of the compiled module whose source is the file on disk that `specifier` names from `source_dir`.
    pub fn resolve_module_on_disk(
        &self,
        public_root: &[u8],
        source_dir: &[u8],
        specifier: &[u8],
        is_require: bool,
        search: &ExtensionSearch<'_>,
    ) -> Option<&'static [u8]> {
        let base = match is_relative_specifier(specifier) {
            true => source_dir,
            false => specifier,
        };
        if !bun_paths::is_absolute(base) || is_bun_standalone_file_path(base) {
            return None;
        }
        let file = Path::resolve(&[source_dir, specifier]);
        let path = self.public_path_of_source(public_root, &file)?;
        let how = HowNamed {
            names_directory: Resolver::import_path_names_directory(specifier),
            is_require,
            finds_entry_points_alone: false,
        };
        self.search_image(|lookup| self.find_file_or_directory(&path, how, search, lookup))?
    }

    /// What the program writes where it starts a Worker.
    fn find_written_name(&self, path: &[u8], is_require: bool) -> Option<Option<&'static [u8]>> {
        let names = &self.package_names;
        let position = names.binary_search_by_key(&path, |name| name.path).ok()?;
        let name = &names[position];
        let entry_point = if is_require {
            name.required
        } else {
            name.imported
        };
        Some(entry_point.map(|index| self.entry_points[index as usize].module_path))
    }

    /// `Some(None)`: the build wrote the name down, and loaded that way it leads to no compiled file.
    fn find_package_name(&self, path: &[u8], is_require: bool) -> Option<Option<&'static [u8]>> {
        // Where the program starts a Worker by the name of a package, the name still leads where the package says.
        let further = &self.further_package_names;
        let Ok(position) = further.binary_search_by_key(&path, |name| name.path) else {
            return self.find_written_name(path, is_require);
        };
        let name = &further[position];
        Some(if is_require {
            name.required
        } else {
            name.imported
        })
    }

    /// `find_package_name` for `how`.
    fn find_name(&self, path: &[u8], how: HowNamed) -> Option<Option<&'static [u8]>> {
        if !how.finds_entry_points_alone {
            return self.find_package_name(path, how.is_require);
        }
        let further = &self.further_package_names;
        if let Ok(position) = further.binary_search_by_key(&path, |name| name.path) {
            let name = &further[position];
            let entry_point = |file: Option<&'static [u8]>| {
                file.filter(|file| self.entry_point_by_module_path(file).is_some())
            };
            let (required, imported) = (entry_point(name.required), entry_point(name.imported));
            // The name of a package that holds no entry point leaves what the program wrote in its place.
            if required.is_some() || imported.is_some() || name.hides_other_paths {
                return Some(if how.is_require { required } else { imported });
            }
        }
        self.find_written_name(path, how.is_require)
    }

    pub fn find_name_that_build_followed(
        &self,
        public_root: &[u8],
        source_dir: &[u8],
        specifier: &[u8],
        is_require: bool,
    ) -> Option<&'static [u8]> {
        let folder = self.join_public_path(public_root, source_dir, b".")?;
        self.find_package_name(&[&folder[..], b"//", specifier].concat(), is_require)?
    }

    /// The order of `bun run`: the file as spelled, with each extension, with a TypeScript extension in place of the written one, then the directory: the main file that its `package.json` names, then its index file. No extension is added to a name that was written as that of a directory, like `./a/`.
    fn find_file_or_directory(
        &self,
        path: &[u8],
        how: HowNamed,
        search: &ExtensionSearch<'_>,
        lookup: Lookup<'_>,
    ) -> Option<&'static [u8]> {
        if self.is_marked_as_leading_outside(path, how) {
            return None;
        }
        if let Some(file) = find_file(path, how.names_directory, search, lookup) {
            return Some(file);
        }
        if let Some(listed) = self.find_name(&[path, b"/"].concat(), how) {
            return listed;
        }
        // A program that runs in place has the paths of the host.
        let index: &[u8] = match cfg!(windows) && bun_core::strings::contains_char(path, b'\\') {
            true => b"\\index",
            false => b"/index",
        };
        find_with_extensions(&[path, index].concat(), search, lookup)
    }

    /// How many folders above the root directory of the build the highest folder lies that the build wrote a name down for. The public root of an executable is one, so the names are walked at the first question only.
    fn highest_level_of_names(&self, public_root: &[u8]) -> usize {
        *self.highest_level_of_names.get_or_init(|| {
            let count_levels = |path: &[u8]| {
                let below_root = split_path(path.strip_prefix(public_root).unwrap_or_default());
                below_root
                    .take_while(|segment| *segment == PARENT_OF_ROOT)
                    .count()
            };
            let names = self.package_names.iter().map(|name| name.path);
            let further_names = self.further_package_names.iter().map(|name| name.path);
            let highest = names.chain(further_names).map(count_levels).max();
            highest.unwrap_or(0)
        })
    }

    fn hides_other_paths(&self, package: &[u8]) -> bool {
        let further = &self.further_package_names;
        let position = further.binary_search_by_key(&package, |name| name.path);
        position.is_ok_and(|position| further[position].hides_other_paths)
    }

    fn is_hidden_name(&self, path: &[u8], is_require: bool) -> bool {
        let position = self
            .package_names
            .binary_search_by_key(&path, |name| name.path);
        position.is_ok_and(|position| match is_require {
            true => self.package_names[position].is_hidden_from_require,
            false => self.package_names[position].is_hidden_from_import,
        })
    }

    /// What "paths" and "baseUrl" of the tsconfig.json that applies in `source_dir` map a bare `specifier` to, in the order of `Resolver::match_tsconfig_paths`.
    fn resolve_path_alias(
        &self,
        lookup: Lookup<'_>,
        public_root: &[u8],
        source_dir: &[u8],
        specifier: &[u8],
        is_require: bool,
        search: &ExtensionSearch<'_>,
    ) -> Option<&'static [u8]> {
        let source_dir = bun_paths::without_trailing_sep(source_dir);
        let applies = |alias: &&CompiledPathAlias| {
            compare_source_paths(source_dir, alias.folder).is_eq()
                || is_in_directory(source_dir, alias.folder)
        };
        let folders = self.path_aliases.iter().filter(applies);
        let folder = folders.map(|it| it.folder).max_by_key(|it| it.len())?;
        // The build writes down no tsconfig.json of a package.
        if split_path(&source_dir[folder.len()..]).any(|segment| segment == b"node_modules") {
            return None;
        }
        let aliases = || self.path_aliases.iter().filter(|it| it.folder == folder);
        let paths = || aliases().filter(|alias| !alias.is_base_url);
        let find = |alias: &CompiledPathAlias, matched: &[u8]| {
            let matched = bun_core::strings::replace_char(matched, b'\\', b'/');
            let target = match split_at_star(alias.target) {
                Some((start, end)) => [start, &matched, end].concat(),
                None => alias.target.to_vec(),
            };
            let how = HowNamed {
                names_directory: Resolver::import_path_names_directory(&target),
                is_require,
                finds_entry_points_alone: false,
            };
            let path = self.join_public_path(public_root, folder, &target)?;
            self.find_file_or_directory(&path, how, search, lookup)
        };
        let exact = paths().filter(|alias| alias.key == specifier);
        if let Some(found) = exact.filter_map(|alias| find(alias, b"")).next() {
            return Some(found);
        }
        let split_matching_key = |alias: &CompiledPathAlias| {
            let (start, end) = split_at_star(alias.key)?;
            let matches = specifier.len() >= start.len() + end.len()
                && specifier.starts_with(start)
                && specifier.ends_with(end);
            matches.then_some((start, end))
        };
        // Only the key with the longest text before its `*` counts, and of several the first with the longest text after it.
        let mut longest: Option<(&[u8], &[u8])> = None;
        for (start, end) in paths().filter_map(split_matching_key) {
            if longest.is_none_or(|it| (start.len(), end.len()) > (it.0.len(), it.1.len())) {
                longest = Some((start, end));
            }
        }
        if let Some((start, end)) = longest {
            let matched = &specifier[start.len()..specifier.len() - end.len()];
            let targets = paths().filter(|alias| split_at_star(alias.key) == Some((start, end)));
            if let Some(found) = targets.filter_map(|alias| find(alias, matched)).next() {
                return Some(found);
            }
        }
        let mut base_url = aliases().filter(|alias| alias.is_base_url);
        base_url.find_map(|alias| find(alias, specifier))
    }

    /// The public path of the compiled module that a bare `specifier` names when loaded from `source_dir`.
    pub fn resolve_package(
        &self,
        public_root: &[u8],
        source_dir: &[u8],
        specifier: &[u8],
        is_require: bool,
        search: &ExtensionSearch<'_>,
    ) -> PackageLookup {
        let found = self.search_image(|lookup| {
            self.resolve_package_among(
                lookup,
                public_root,
                source_dir,
                specifier,
                is_require,
                false,
                search,
            )
        });
        found.unwrap_or(PackageLookup::Unknown)
    }

    /// `resolve_package` for a search through folders that a program lists, behind one of which nobody answers for: the build brings what such a list finds as entry points, and any other file that a name leads to from a later folder may be another folder's.
    pub fn resolve_package_to_entry_point(
        &self,
        public_root: &[u8],
        source_dir: &[u8],
        specifier: &[u8],
        is_require: bool,
        search: &ExtensionSearch<'_>,
    ) -> PackageLookup {
        let found = self.search_image(|lookup| {
            self.resolve_package_among(
                lookup,
                public_root,
                source_dir,
                specifier,
                is_require,
                true,
                search,
            )
        });
        found.unwrap_or(PackageLookup::Unknown)
    }

    #[allow(clippy::too_many_arguments)]
    fn resolve_package_among(
        &self,
        lookup: Lookup<'_>,
        public_root: &[u8],
        source_dir: &[u8],
        specifier: &[u8],
        is_require: bool,
        finds_entry_points_alone: bool,
        search: &ExtensionSearch<'_>,
    ) -> PackageLookup {
        use PackageLookup::{Found, Hidden, Unknown};
        if self.preserves_source_paths
            || specifier.is_empty()
            || !bun_paths::is_package_path(specifier)
            || !is_bun_standalone_file_path(source_dir)
        {
            return Unknown;
        }
        let alias = self.resolve_path_alias(
            lookup,
            public_root,
            source_dir,
            specifier,
            is_require,
            search,
        );
        if let Some(found) = alias {
            return Found(found);
        }
        let kind = match is_require {
            true => ImportKind::Require,
            false => ImportKind::Stmt,
        };
        let as_path: &[u8] = &path_in_node_modules(specifier, kind, WrittenIn::Code);
        let how = HowNamed {
            names_directory: as_path.ends_with(&[SEP]),
            is_require,
            finds_entry_points_alone,
        };
        let package = find_name_of_package_with_exports(specifier);
        let levels = self.levels_above_root;
        let Some(mut folders) = segments_below_public_root(public_root, levels, source_dir, b"")
        else {
            return Unknown;
        };
        let highest = self.highest_level_of_names(public_root).max(levels);
        loop {
            if folders.last() != Some(&&b"node_modules"[..]) {
                let mut segments = folders.clone();
                segments.push(b"node_modules");
                let mut node_modules = spell_public_path(public_root, levels, &segments);
                node_modules.push(b'/');
                if self.is_hidden_name(&[&node_modules[..], specifier].concat(), is_require) {
                    return Hidden;
                }
                if let Some(package) = package
                    && self.hides_other_paths(&[&node_modules[..], package].concat())
                {
                    // A key of `exports` is compared as it is written, and none is written down with a separator at its end.
                    let subpath = &specifier[package.len()..];
                    let find =
                        |name: &[u8]| self.find_name(&[&node_modules[..], name].concat(), how);
                    // No key begins with two separators. What the build writes down behind them, like the keys themselves, is no name.
                    let names_no_key = specifier.ends_with(b"/") || subpath.starts_with(b"//");
                    let listed = match names_no_key {
                        true => None,
                        // `bun run` reads a name that ends in `.js`, and that the `exports` give no file, without that too. Where they give it a file of its own, the build wrote the name down.
                        false => find(specifier).or_else(|| {
                            let rest = subpath.strip_suffix(b".js").filter(|it| it.len() > 1)?;
                            find(&specifier[..package.len() + rest.len()])
                        }),
                    };
                    let is_left_to_disk = || {
                        let mark = [&node_modules[..], package, KEYS_OF_EXPORTS].concat();
                        let keys = self.find_package_name(&mark, is_require).flatten();
                        let without_extension = subpath.strip_suffix(b".js");
                        let spellings =
                            [Some(subpath), without_extension.filter(|it| it.len() > 1)];
                        keys.is_some_and(|keys| {
                            let mut spellings = spellings.into_iter().flatten();
                            spellings.any(|spelling| is_given_by_key(keys, spelling))
                        })
                    };
                    return match listed {
                        Some(Some(found)) => Found(found),
                        Some(None) => Unknown,
                        None if subpath == b"/package.json" => Unknown,
                        // The build wrote down the names that lead to compiled files. The disk may hold what another name leads to.
                        None if self.allows_code_from_disk || is_left_to_disk() => Unknown,
                        None => Hidden,
                    };
                }
                push_segments(&mut segments, split_path(as_path));
                let path = spell_public_path(public_root, levels, &segments);
                let folder = match how.names_directory {
                    true => self.find_name(&[&path[..], b"/"].concat(), how),
                    false => None,
                };
                if let Some(listed) = folder.or_else(|| self.find_name(&path, how)) {
                    return listed.map_or(Unknown, Found);
                }
                if let Some(found) = self.find_file_or_directory(&path, how, search, lookup) {
                    return Found(found);
                }
                // The build asked where the name of the package leads from here. Where a path below it leads it did not ask: the nearer copy may hold it.
                let ends_search = package.is_some_and(|package| {
                    let mark = [&node_modules[..], package, ENDS_SEARCH].concat();
                    let is_name_of_package = matches!(&specifier[package.len()..], b"" | b"/");
                    match is_name_of_package && !self.allows_code_from_disk {
                        true => self.is_hidden_name(&mark, is_require),
                        false => self.find_package_name(&mark, is_require).is_some(),
                    }
                });
                if ends_search {
                    return Unknown;
                }
            }
            // A package above the root directory of the build need not hold a file of the program.
            push_segments(&mut folders, core::iter::once(&b".."[..]));
            if count_levels_above_root(&folders) > highest {
                return Unknown;
            }
        }
    }

    /// In a program that runs in place: the compiled module at `path`, an absolute path, found as `bun run` finds a file.
    pub fn resolve_module_at_source_path(
        &self,
        path: &[u8],
        how: HowNamed,
        search: &ExtensionSearch<'_>,
    ) -> Option<&'static [u8]> {
        if !self.preserves_source_paths {
            return None;
        }
        self.search_image(|lookup| self.find_file_or_directory(path, how, search, lookup))?
    }

    /// The entry point that a Worker starts from when it is given `specifier`, whichever program of the executable begins there. It is found as `bun run` finds the file from the root directory of the build: a name without `./` in front leads to a package, else to a file.
    pub fn resolve_entry_point(
        &self,
        public_root: &[u8],
        specifier: &[u8],
        search: &ExtensionSearch<'_>,
    ) -> Option<&CompiledEntryPoint> {
        // `new Worker(__filename)`
        let known_to_program = self.public_path_of_source(public_root, specifier);
        let specifier = known_to_program.as_deref().unwrap_or(specifier);
        let lookup = |path: &[u8]| {
            let entry_point = self.entry_point_by_module_path(path)?;
            Some(entry_point.module_path)
        };
        // A Worker starts from an entry point. The path of the folder of a package is also the name of the package, which may lead to a compiled file that starts none.
        let how = HowNamed {
            names_directory: false,
            is_require: false,
            finds_entry_points_alone: true,
        };
        let find_file = |specifier: &[u8]| {
            let names_directory = Resolver::import_path_names_directory(specifier);
            let Some(path) = self.join_public_path(public_root, public_root, specifier) else {
                // `..` has left nothing of the root in a path that began there. The build wrote down what it leads to.
                let written = bun_paths::to_portable(specifier);
                return self.find_name(&written, how)?;
            };
            if let Some(found) = self.entry_point_from_working_directory(public_root, specifier) {
                return Some(found.module_path);
            }
            // The build wrote down what this path led it to. The name of the package that lies there may lead elsewhere: its `exports` are not asked for a path.
            let written = self.find_written_name(&path, how.is_require);
            let written = written.filter(|file| file.is_some());
            match written.or_else(|| self.find_name(&path, how)) {
                Some(listed) if !names_directory => listed,
                _ => self.resolve_module_among(
                    &lookup,
                    public_root,
                    public_root,
                    specifier,
                    false,
                    search,
                ),
            }
        };
        if bun_paths::is_package_path(specifier) {
            let below_node_modules = [b"./node_modules/", specifier].concat();
            let found = self.entry_point_from_working_directory(public_root, &below_node_modules);
            if found.is_some() {
                return found;
            }
        }
        let package = self.resolve_package_among(
            &lookup,
            public_root,
            public_root,
            specifier,
            how.is_require,
            how.finds_entry_points_alone,
            search,
        );
        let module = match package {
            PackageLookup::Found(module) => Some(module),
            PackageLookup::Hidden => None,
            PackageLookup::Unknown if bun_paths::is_package_path(specifier) => {
                find_file(&[b"./", specifier].concat())
            }
            PackageLookup::Unknown => find_file(specifier),
        };
        self.entry_point_by_module_path(module?)
    }

    /// The entry point that the build found under `specifier`, a relative path, from the folder where it ran. `bun run` looks there, so it comes ahead of what the root of the executable holds under that path. The build writes it down only where the two differ.
    pub fn entry_point_from_working_directory(
        &self,
        public_root: &[u8],
        specifier: &[u8],
    ) -> Option<&CompiledEntryPoint> {
        if !is_relative_specifier(specifier) || Resolver::import_path_names_directory(specifier) {
            return None;
        }
        let levels = self.levels_above_root;
        let segments = join_below_public_root(public_root, levels, public_root, specifier)?;
        let name = [b"./", &segments.join(&b"/"[..])[..]].concat();
        self.entry_point_by_module_path(self.find_package_name(&name, false)??)
    }

    pub fn entry_point_by_source_path(&self, path: &[u8]) -> Option<&CompiledEntryPoint> {
        let position = self
            .source_path_order
            .binary_search_by(|&index| {
                compare_source_paths(self.entry_points[index as usize].source_path, path)
            })
            .ok()?;
        Some(&self.entry_points[self.source_path_order[position] as usize])
    }

    pub fn entry_point_by_file_index(&self, file_index: u32) -> Option<&CompiledEntryPoint> {
        let position = self
            .entry_points
            .binary_search_by_key(&file_index, |entry_point| entry_point.file_index)
            .ok()?;
        Some(&self.entry_points[position])
    }

    /// The entry points at any depth under `directory` (no trailing separator), ascending by source path.
    pub fn entry_points_in_directory<'s>(
        &'s self,
        directory: &[u8],
    ) -> impl Iterator<Item = &'s CompiledEntryPoint> {
        let start = self.source_path_order.partition_point(|&index| {
            sorts_before_directory_contents(
                self.entry_points[index as usize].source_path,
                directory,
            )
        });
        self.source_path_order[start..]
            .iter()
            .map(move |&index| &self.entry_points[index as usize])
            .take_while(move |entry_point| is_in_directory(entry_point.source_path, directory))
    }
}

#[cfg(test)]
mod tests {
    use bun_sema_standalone as _;

    use super::*;

    #[test]
    fn folders_above_a_path_up_to_a_folder() {
        let list = |path: &'static [u8], top: &[u8]| -> Vec<&'static [u8]> {
            folders_up_to(path, top.len()).collect()
        };
        assert_eq!(list(b"data/a.json", b"data"), [&b"data"[..]]);
        assert_eq!(
            list(b"data/x/y/a.json", b"data"),
            [&b"data/x/y"[..], b"data/x", b"data"]
        );
        assert_eq!(list(b"a/b/c.json", b"a/b"), [&b"a/b"[..]]);
        assert!(list(b"a.json", b"").is_empty());
    }

    fn program(source_path_order: [u32; 3]) -> CompiledProgram {
        let entry_points: [(u32, &[u8]); 3] =
            [(12, b"/a/c/d.ts"), (11, b"/ab/e.ts"), (10, b"/a/b.ts")];
        let entry_points = (0..).zip(entry_points).map(|(file_index, entry_point)| {
            let (module_id, source_path) = entry_point;
            CompiledEntryPoint {
                file_index,
                module_id,
                source_path,
                module_path: source_path,
            }
        });
        let order = Box::new(source_path_order);
        CompiledProgram::new(b"image", None, entry_points.collect(), order, false)
    }

    fn source_paths_in(program: &CompiledProgram, directory: &[u8]) -> Vec<&'static [u8]> {
        let entry_points = program.entry_points_in_directory(directory);
        entry_points.map(|entry| entry.source_path).collect()
    }

    #[test]
    fn entry_point_lookup() {
        let program = program([2, 0, 1]);
        let id = |found: Option<&CompiledEntryPoint>| found.map(|entry| entry.module_id);
        for (path, module_id) in [
            (&b"/a/b.ts"[..], Some(10)),
            (b"/ab/e.ts", Some(11)),
            (b"/a/c/d.ts", Some(12)),
            (b"/a/c", None),
            (b"/a/b.tsx", None),
            (b"", None),
        ] {
            assert_eq!(id(program.entry_point_by_source_path(path)), module_id);
        }
        for (index, module_id) in [(0, Some(12)), (2, Some(10)), (3, None)] {
            assert_eq!(id(program.entry_point_by_file_index(index)), module_id);
        }
    }

    #[test]
    fn directory_lookup() {
        let program = program([2, 0, 1]);
        let in_directory = |directory: &[u8]| source_paths_in(&program, directory);
        assert_eq!(in_directory(b"/a"), [&b"/a/b.ts"[..], b"/a/c/d.ts"]);
        assert_eq!(in_directory(b"/a/c"), [b"/a/c/d.ts"]);
        assert_eq!(in_directory(b"/ab"), [b"/ab/e.ts"]);
        assert_eq!(in_directory(b"").len(), 3);
        for directory in [&b"/a/b.ts"[..], b"/a/", b"/aa", b"/b", b"/"] {
            assert!(in_directory(directory).is_empty());
        }
    }

    #[test]
    fn non_permutation_order() {
        let program = program([1, 1, 1]);
        assert!(program.entry_point_by_source_path(b"/ab/e.ts").is_some());
        assert!(program.entry_point_by_source_path(b"/a/b.ts").is_none());
        assert!(source_paths_in(&program, b"/a").is_empty());
    }

    #[test]
    fn separator_comparison() {
        assert_eq!(compare_source_paths(b"a\\b", b"a/b").is_eq(), cfg!(windows));
        assert!(compare_source_paths(b"/a", b"/a/b").is_lt());
        assert!(compare_source_paths(b"/a/b", b"/a.b").is_gt());
    }

    #[cfg(not(windows))]
    mod module_resolution {
        use super::*;

        const ROOT: &[u8] = b"/$bunfs/root/";
        const MODULES: [&[u8]; 10] = [
            b"/$bunfs/root/lib.cjs",
            b"/$bunfs/root/both.ts",
            b"/$bunfs/root/both.js",
            b"/$bunfs/root/typed.ts",
            b"/$bunfs/root/module.mts",
            b"/$bunfs/root/index.js",
            b"/$bunfs/root/plugins/index.ts",
            b"/$bunfs/root/plugins/first.js",
            b"/$bunfs/_.._/_.._/shared/util.js",
            b"/$bunfs/root/plugins.js",
        ];

        fn find_module(path: &[u8]) -> Option<&'static [u8]> {
            MODULES.into_iter().find(|&module| module == path)
        }

        fn rewrite(extension: &[u8], _path: &[u8]) -> &'static [&'static [u8]] {
            match extension {
                b".js" => &[b".ts", b".tsx", b".mts"],
                b".mjs" => &[b".mts"],
                _ => &[],
            }
        }

        fn resolve_in(
            program: &CompiledProgram,
            source_dir: &[u8],
            specifier: &[u8],
        ) -> Option<&'static [u8]> {
            let extensions = [&b".ts"[..], b".js", b".cjs"].map(Box::<[u8]>::from);
            let search = ExtensionSearch {
                extensions: &extensions,
                extra_extensions: &[],
                rewritten_extensions: &rewrite,
            };
            program.resolve_module(ROOT, source_dir, specifier, true, &search)
        }

        fn program_with_lookup(preserves_source_paths: bool) -> CompiledProgram {
            let program = CompiledProgram::new(
                b"image",
                None,
                Box::new([]),
                Box::new([]),
                preserves_source_paths,
            );
            program.set_module_lookup(find_module);
            program.set_test_of_path_starts(may_hold);
            program.with_levels_above_root(2)
        }

        fn may_hold(start: &[u8]) -> bool {
            MODULES.into_iter().any(|module| module.starts_with(start))
        }

        #[test]
        fn file_that_the_image_lacks_is_looked_for_under_one_spelling() {
            use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
            static LOOKUPS: AtomicUsize = AtomicUsize::new(0);
            fn count_and_find(path: &[u8]) -> Option<&'static [u8]> {
                LOOKUPS.fetch_add(1, Relaxed);
                find_module(path)
            }
            let program = CompiledProgram::new(b"image", None, Box::new([]), Box::new([]), false);
            program.set_module_lookup(count_and_find);
            program.set_test_of_path_starts(may_hold);
            assert_eq!(resolve_in(&program, ROOT, b"./absent"), None);
            assert_eq!(resolve_in(&program, ROOT, b"./absent.js"), None);
            assert_eq!(LOOKUPS.load(Relaxed), 2);
            assert_eq!(resolve_in(&program, ROOT, b"./plugins"), Some(MODULES[9]));
            assert_eq!(resolve_in(&program, ROOT, b"./typed.js"), Some(MODULES[3]));
        }

        fn resolve(source_dir: &[u8], specifier: &[u8]) -> Option<&'static [u8]> {
            resolve_in(&program_with_lookup(false), source_dir, specifier)
        }

        #[cfg(not(windows))]
        #[test]
        fn file_on_disk_names_a_compiled_file_by_its_path() {
            let program =
                program_with_lookup(false).with_root_on_build_machine(Some(b"/work/app/src"));
            let extensions = [&b".ts"[..], b".js", b".cjs"].map(Box::<[u8]>::from);
            let search = ExtensionSearch {
                extensions: &extensions,
                extra_extensions: &[],
                rewritten_extensions: &rewrite,
            };
            let find = |source_dir: &[u8], specifier: &[u8]| {
                program.resolve_module_on_disk(ROOT, source_dir, specifier, false, &search)
            };
            assert_eq!(
                find(b"/work/app/test/", b"../src/plugins.js"),
                Some(MODULES[9])
            );
            assert_eq!(
                find(b"/work/app/test/", b"../src/plugins"),
                Some(MODULES[9])
            );
            assert_eq!(
                find(b"/elsewhere/", b"/work/app/src/plugins.js"),
                Some(MODULES[9])
            );
            assert_eq!(find(ROOT, b"/work/app/src/plugins.js"), Some(MODULES[9]));
            assert_eq!(
                find(b"/work/app/test/", b"../shared/util.js"),
                Some(MODULES[8])
            );
            assert_eq!(find(b"/work/app/test/", b"./plugins.js"), None);
            assert_eq!(find(b"/work/other/src/", b"./plugins.js"), None);
            assert_eq!(find(b"/work/app/test/", b"plugins.js"), None);
            assert_eq!(find(ROOT, b"./absent.js"), None);
            assert!(!program_with_lookup(false).knows_root_on_disk());
        }

        #[cfg(not(windows))]
        #[test]
        fn path_of_the_build_machine_and_path_in_the_executable_lead_to_one_another() {
            let program = program_with_lookup(false).with_root_on_build_machine(Some(b"/work/app"));
            let pairs: [(&[u8], &[u8]); 4] = [
                (b"/work/app", b"/$bunfs/root"),
                (b"/work/app/main.js", b"/$bunfs/root/main.js"),
                (b"/work/app/lib/a.cjs", b"/$bunfs/root/lib/a.cjs"),
                (b"/work/shared/util.js", b"/$bunfs/_.._/_.._/shared/util.js"),
            ];
            for (on_build_machine, in_executable) in pairs {
                let found = program.public_path_of_source(ROOT, on_build_machine);
                assert_eq!(found.as_deref(), Some(in_executable));
                let found = program.source_path_of_public(ROOT, in_executable);
                assert_eq!(found.as_deref(), Some(on_build_machine));
            }
            assert_eq!(program.public_path_of_source(ROOT, b"./main.js"), None);
            assert_eq!(
                program.public_path_of_source(ROOT, b"/$bunfs/root/main.js"),
                None
            );
            assert_eq!(
                program.source_path_of_public(ROOT, b"/work/app/main.js"),
                None
            );
            let without_root = program_with_lookup(false);
            assert_eq!(
                without_root.public_path_of_source(ROOT, b"/work/app/main.js"),
                None
            );
            assert_eq!(
                without_root.source_path_of_public(ROOT, b"/$bunfs/root/main.js"),
                None
            );
        }

        #[test]
        fn path_as_spelled() {
            assert_eq!(resolve(ROOT, b"./lib.cjs"), Some(MODULES[0]));
            assert_eq!(resolve(b"/$bunfs/root", b"./lib.cjs"), Some(MODULES[0]));
            assert_eq!(
                resolve(b"/$bunfs/root/plugins/", b"../lib.cjs"),
                Some(MODULES[0])
            );
            assert_eq!(resolve(ROOT, b"./plugins/../lib.cjs"), Some(MODULES[0]));
            assert_eq!(resolve(ROOT, b"./plugins//./first.js"), Some(MODULES[7]));
            assert_eq!(
                resolve(b"/elsewhere/", b"/$bunfs/root/lib.cjs"),
                Some(MODULES[0])
            );
            assert_eq!(
                resolve(ROOT, b"/$bunfs/root/plugins/../lib.cjs"),
                Some(MODULES[0])
            );
            assert_eq!(resolve(ROOT, b"./lib.cjs/"), Some(MODULES[0]));
        }

        #[test]
        fn path_on_disk_names_no_module() {
            assert_eq!(resolve(b"/project/app/", b"./lib.cjs"), None);
            assert_eq!(resolve(ROOT, b"/project/app/lib.cjs"), None);
            assert_eq!(
                resolve(b"/elsewhere/", b"/project/app/../app/plugins"),
                None
            );
            assert_eq!(resolve(b"/", b"./lib.cjs"), None);
        }

        #[test]
        fn entry_point_is_found_by_module_path() {
            let entry_points: [(u32, &[u8], &[u8]); 2] = [
                (0, b"/project/lib/a.ts", b"/$bunfs/_.._/_.._/lib/a.ts"),
                (1, b"/project/app/x/b.ts", b"/$bunfs/root/x/b.ts"),
            ];
            let entry_points =
                entry_points.map(
                    |(file_index, source_path, module_path)| CompiledEntryPoint {
                        file_index,
                        module_id: file_index,
                        source_path,
                        module_path,
                    },
                );
            let order = Box::new([1, 0]);
            let entry_points = Box::new(entry_points);
            let program = CompiledProgram::new(b"image", None, entry_points, order, false);
            let found = program.entry_point_by_module_path(b"/$bunfs/root/x/b.ts");
            assert_eq!(found.map(|entry_point| entry_point.file_index), Some(1));
            assert_eq!(
                program.entry_point_by_module_path(b"/$bunfs/root/x/b.js"),
                None
            );
        }

        #[test]
        fn extensions_in_order() {
            assert_eq!(resolve(ROOT, b"./lib"), Some(MODULES[0]));
            assert_eq!(resolve(ROOT, b"./both"), Some(MODULES[1]));
            assert_eq!(resolve(ROOT, b"./both.js"), Some(MODULES[2]));
        }

        #[test]
        fn written_javascript_extension_names_typescript_file() {
            assert_eq!(resolve(ROOT, b"./typed.js"), Some(MODULES[3]));
            assert_eq!(resolve(ROOT, b"./module.js"), Some(MODULES[4]));
            assert_eq!(resolve(ROOT, b"./module.mjs"), Some(MODULES[4]));
            assert_eq!(resolve(ROOT, b"./typed.mjs"), None);
            assert_eq!(resolve(ROOT, b"./lib.js"), None);
        }

        #[test]
        fn index_file_of_directory() {
            assert_eq!(resolve(ROOT, b"./plugins"), Some(MODULES[9]));
            for directory in [
                &b"./plugins/"[..],
                b"./plugins//",
                b"./plugins/.",
                b"./plugins/./",
                b"./plugins/first/..",
                b"/$bunfs/root/plugins/",
            ] {
                assert_eq!(resolve(ROOT, directory), Some(MODULES[6]));
            }
            let on_windows = |module| cfg!(windows).then_some(module);
            assert_eq!(resolve(ROOT, b"./plugins\\"), on_windows(MODULES[6]));
            assert_eq!(
                resolve(ROOT, b"./plugins\\first.js"),
                on_windows(MODULES[7])
            );
            assert_eq!(resolve(ROOT, b"./typed/"), None);
            assert_eq!(resolve(ROOT, b"./typed.js/"), Some(MODULES[3]));
            assert_eq!(resolve(b"/$bunfs/root/plugins/", b"."), Some(MODULES[6]));
            assert_eq!(resolve(b"/$bunfs/root/plugins/", b".."), Some(MODULES[5]));
            assert_eq!(resolve(ROOT, b"./"), Some(MODULES[5]));
        }

        #[test]
        fn path_above_root_directory() {
            assert_eq!(resolve(ROOT, b"../shared/util.js"), Some(MODULES[8]));
            assert_eq!(
                resolve(b"/$bunfs/root/plugins/", b"../../shared/util"),
                Some(MODULES[8])
            );
            assert_eq!(
                resolve(b"/$bunfs/_.._/_.._/shared/", b"./util.js"),
                Some(MODULES[8])
            );
            assert_eq!(
                resolve(b"/$bunfs/_.._/_.._/other/", b"../shared/util.js"),
                Some(MODULES[8])
            );
            assert_eq!(
                resolve(b"/$bunfs/_.._/_.._/shared/", b"../../shared/util.js"),
                None
            );
        }

        #[test]
        fn path_that_a_program_has_joined_above_the_root_directory() {
            // `path.join(import.meta.dir, "../shared/util.js")` in the root, and in a folder beside `shared`.
            assert_eq!(resolve(ROOT, b"/$bunfs/shared/util.js"), Some(MODULES[8]));
            let joined = b"/$bunfs/_.._/_.._/shared/util.js";
            assert_eq!(
                resolve(b"/$bunfs/_.._/_.._/other/", joined),
                Some(MODULES[8])
            );
            // `path.join(import.meta.dir, "../../../shared/util.js")` in that folder leaves the mount: it leads above everything, not beside the root.
            assert_eq!(
                resolve(b"/$bunfs/_.._/_.._/other/", b"/$bunfs/shared/util.js"),
                None
            );
            for spelled in [
                &b"/$bunfs//shared/util.js"[..],
                b"/$bunfs/./shared/util.js",
                b"/$bunfs/.//shared/util.js",
            ] {
                assert_eq!(resolve(b"/$bunfs/_.._/_.._/other/", spelled), None);
                assert_eq!(resolve(ROOT, spelled), Some(MODULES[8]));
            }
            assert_eq!(
                resolve(b"/$bunfs/_.._/_.._/other/", b"/$bunfs/root/lib.cjs"),
                Some(MODULES[0])
            );
            // One folder further up there is nothing, and what lies in the root under the rest of the path does not answer.
            assert_eq!(resolve(ROOT, b"/$bunfs/_.._/lib.cjs"), None);
            assert_eq!(resolve(ROOT, b"/$bunfs/_.._/shared/util.js"), None);
            // All the way down is the root directory.
            assert_eq!(
                resolve(ROOT, b"/$bunfs/_.._/_.._/_.._/lib.cjs"),
                Some(MODULES[0])
            );
            for own in [
                &b"/$bunfs//root/lib.cjs"[..],
                b"/$bunfs/./root/lib.cjs",
                b"/$bunfs/.//root//lib.cjs",
            ] {
                assert_eq!(resolve(ROOT, own), Some(MODULES[0]));
                assert_eq!(resolve(b"/$bunfs/_.._/_.._/other/", own), Some(MODULES[0]));
            }
            for above in [
                &b"/$bunfs//_.._/_.._/shared/util.js"[..],
                b"/$bunfs/_.._//_.._/shared/util.js",
                b"/$bunfs/./_.._/./_.._/shared/util.js",
            ] {
                assert_eq!(resolve(ROOT, above), Some(MODULES[8]));
            }
            // A folder of that name in the root is a folder like any other.
            assert_eq!(resolve(ROOT, b"/$bunfs/root/_.._/shared/util.js"), None);
            let nothing_above = program_with_lookup(false).with_levels_above_root(0);
            assert_eq!(
                resolve_in(&nothing_above, ROOT, b"/$bunfs/_.._/lib.cjs"),
                None
            );
        }

        #[test]
        #[cfg(not(windows))]
        fn importer_directories_are_deepest_first() {
            let directories = |source_dir| directories_of_importer(ROOT, 2, source_dir, b"/work/");
            assert!(directories(ROOT).is_empty());
            assert!(directories(b"/elsewhere/lib/").is_empty());
            assert_eq!(directories(b"/$bunfs/root/lib/"), [b"/work/lib".to_vec()]);
            let nested = [b"/work/lib/deep".to_vec(), b"/work/lib".to_vec()];
            assert_eq!(directories(b"/$bunfs/root/lib/deep/"), nested);
            let above = [b"/shared".to_vec(), b"/".to_vec()];
            assert_eq!(directories(b"/$bunfs/_.._/_.._/shared/"), above);
            let too_long = [ROOT, &b"a/".repeat(bun_paths::MAX_PATH_BYTES)].concat();
            assert!(directories(&too_long).len() < bun_paths::MAX_PATH_BYTES / 2);
        }

        #[test]
        fn misses() {
            assert_eq!(resolve(ROOT, b"./absent.js"), None);
            assert_eq!(resolve(ROOT, b"lib.cjs"), None);
            assert_eq!(resolve(ROOT, b".lib.cjs"), None);
            assert_eq!(resolve(ROOT, b"/project/lib.cjs"), None);
            assert_eq!(resolve(b"project/app/", b"./lib.cjs"), None);
            assert_eq!(resolve(b"/$bunfs/other/", b"./lib.cjs"), None);
        }

        mod path_aliases {
            use super::*;
            use PackageLookup::{Found, Unknown};

            const FILES: [&[u8]; 7] = [
                b"/$bunfs/root/aliased/job.js",
                b"/$bunfs/root/aliased/folder/index.js",
                b"/$bunfs/root/aliased/special/job.js",
                b"/$bunfs/root/second/only-here.js",
                b"/$bunfs/root/src/task.js",
                b"/$bunfs/root/inner/own/job.js",
                b"/$bunfs/root/node_modules/@lib/installed.js",
            ];

            fn find_file(path: &[u8]) -> Option<&'static [u8]> {
                FILES.into_iter().find(|&file| file == path)
            }

            fn require(source_dir: &[u8], specifier: &[u8]) -> PackageLookup {
                let aliases: [(&[u8], &[u8], &[u8], bool); 8] = [
                    (b"/$bunfs/root", b"@lib/*", b"./aliased/*", false),
                    (b"/$bunfs/root", b"@lib/*", b"./second/*", false),
                    (b"/$bunfs/root", b"@lib/s*", b"./aliased/special/*", false),
                    (b"/$bunfs/root", b"exact", b"./aliased/job.js", false),
                    (b"/$bunfs/root", b"*", b"./src/*", true),
                    (b"/$bunfs/root/inner", b"@lib/*", b"./own/*", false),
                    (b"/$bunfs/root/inner", b"up/*", b"../aliased/*", false),
                    (b"/$bunfs/root/plain", b"", b"", false),
                ];
                let aliases = aliases.map(|(folder, key, target, is_base_url)| CompiledPathAlias {
                    folder,
                    key,
                    target,
                    is_base_url,
                });
                let program =
                    CompiledProgram::new(b"image", None, Box::new([]), Box::new([]), false)
                        .with_path_aliases(Box::new(aliases));
                program.set_module_lookup(find_file);
                let extensions = [Box::<[u8]>::from(&b".js"[..])];
                let search = ExtensionSearch {
                    extensions: &extensions,
                    extra_extensions: &[],
                    rewritten_extensions: &rewrite,
                };
                program.resolve_package(ROOT, source_dir, specifier, true, &search)
            }

            #[test]
            fn pattern_maps_every_spelling_of_a_file() {
                for specifier in [&b"@lib/job"[..], b"@lib/job.js", b"exact"] {
                    assert_eq!(require(ROOT, specifier), Found(FILES[0]));
                }
                for specifier in [&b"@lib/folder"[..], b"@lib/folder/", b"@lib/folder/index"] {
                    assert_eq!(
                        require(b"/$bunfs/root/lib/deep/", specifier),
                        Found(FILES[1])
                    );
                }
            }

            #[test]
            fn targets_are_tried_in_order() {
                assert_eq!(require(ROOT, b"@lib/only-here"), Found(FILES[3]));
            }

            #[test]
            fn key_with_the_longest_prefix_is_the_only_one_tried() {
                assert_eq!(require(ROOT, b"@lib/sjob"), Found(FILES[2]));
                assert_eq!(require(ROOT, b"@lib/second"), Unknown);
            }

            #[test]
            fn base_url_then_node_modules() {
                assert_eq!(require(ROOT, b"task"), Found(FILES[4]));
                assert_eq!(require(ROOT, b"@lib/installed"), Found(FILES[6]));
                assert_eq!(require(ROOT, b"@lib/missing"), Unknown);
            }

            #[test]
            fn nearest_tsconfig_is_the_only_one_that_applies() {
                assert_eq!(
                    require(b"/$bunfs/root/inner/", b"@lib/job"),
                    Found(FILES[5])
                );
                assert_eq!(
                    require(b"/$bunfs/root/inner/deep/", b"up/job"),
                    Found(FILES[0])
                );
                assert_eq!(require(b"/$bunfs/root/inner/", b"exact"), Unknown);
                assert_eq!(require(b"/$bunfs/root/plain/", b"@lib/job"), Unknown);
                assert_eq!(
                    require(b"/$bunfs/root/innermost/", b"@lib/job"),
                    Found(FILES[0])
                );
                assert_eq!(
                    require(b"/$bunfs/root/node_modules/package/", b"@lib/job"),
                    Unknown
                );
            }
        }

        mod package_names {
            use super::*;
            use PackageLookup::{Found, Hidden, Unknown};

            const FILES: [&[u8]; 9] = [
                b"/$bunfs/root/main.js",
                b"/$bunfs/root/node_modules/driver/lib/entry.js",
                b"/$bunfs/root/node_modules/driver/lib/extra.js",
                b"/$bunfs/root/node_modules/both/es.mjs",
                b"/$bunfs/root/node_modules/both/common.cjs",
                b"/$bunfs/root/node_modules/orm/node_modules/driver/own.js",
                b"/$bunfs/root/node_modules/@scope/closed/lib/feature.js",
                b"/$bunfs/root/node_modules/@scope/closed/lib/inner.js",
                b"/$bunfs/root/node_modules/orm/index.js",
            ];

            const HIDDEN_FROM_REQUIRE: [&[u8]; 3] = [
                b"/$bunfs/root/node_modules/driver/lib/absent.js",
                b"/$bunfs/root/node_modules/orm/index.js",
                b"/$bunfs/root/held/node_modules/driver//",
            ];

            fn find_file(path: &[u8]) -> Option<&'static [u8]> {
                FILES.into_iter().find(|&file| file == path)
            }

            fn program(preserves_source_paths: bool) -> CompiledProgram {
                let entry_points = (0..).zip(FILES).map(|(index, path)| CompiledEntryPoint {
                    file_index: index,
                    module_id: index,
                    source_path: path,
                    module_path: path,
                });
                let marks = [
                    HIDDEN_FROM_REQUIRE[2],
                    HIDDEN_FROM_REQUIRE[0],
                    HIDDEN_FROM_REQUIRE[1],
                ];
                let marks = marks.map(|path| CompiledPackageName {
                    path,
                    required: None,
                    imported: None,
                    is_hidden_from_require: true,
                    is_hidden_from_import: false,
                });
                let names: [(&[u8], Option<usize>, Option<usize>, bool); 9] = [
                    (b"/$bunfs/root/node_modules/@scope/closed", None, None, true),
                    (
                        b"/$bunfs/root/node_modules/@scope/closed/feature",
                        Some(6),
                        Some(6),
                        false,
                    ),
                    (b"/$bunfs/root/node_modules/both", Some(4), Some(3), true),
                    (b"/$bunfs/root/node_modules/driver", Some(1), Some(1), false),
                    (b"/$bunfs/root/node_modules/driver/", Some(2), None, false),
                    (b"/$bunfs/root/node_modules/orm/", None, None, false),
                    (HIDDEN_FROM_REQUIRE[1], None, Some(8), false),
                    (
                        b"/$bunfs/root/node_modules/orm/node_modules/driver",
                        Some(5),
                        None,
                        false,
                    ),
                    (b"/$bunfs/root/node_modules/patterned", None, None, true),
                ];
                let names = names.map(|(path, required, imported, hides_other_paths)| {
                    CompiledFurtherPackageName {
                        path,
                        required: required.map(|file| FILES[file]),
                        imported: imported.map(|file| FILES[file]),
                        hides_other_paths,
                    }
                });
                let keys: &[u8] = b"/parts/*.js\n/raw/\n/data\n/twin\n/twin.js";
                let pattern_keys = CompiledFurtherPackageName {
                    path: b"/$bunfs/root/node_modules/patterned//*",
                    required: Some(keys),
                    imported: Some(keys),
                    hides_other_paths: false,
                };
                let twin = CompiledFurtherPackageName {
                    path: b"/$bunfs/root/node_modules/patterned/twin",
                    required: Some(FILES[0]),
                    imported: Some(FILES[0]),
                    hides_other_paths: false,
                };
                // A key gives the name with `.js` a file of its own, which is not compiled.
                let twin_with_extension = CompiledFurtherPackageName {
                    path: b"/$bunfs/root/node_modules/patterned/twin.js",
                    required: None,
                    imported: None,
                    hides_other_paths: false,
                };
                let of_patterned = [pattern_keys, twin, twin_with_extension];
                let names: Vec<CompiledFurtherPackageName> =
                    names.into_iter().chain(of_patterned).collect();
                let names: Box<[CompiledFurtherPackageName]> = names.into_boxed_slice();
                // Only the first file is an entry point: the name of a package leads to any compiled file.
                let program = CompiledProgram::new(
                    b"image",
                    None,
                    entry_points.take(1).collect(),
                    Box::new([0]),
                    preserves_source_paths,
                )
                .with_package_names(Box::new(marks))
                .with_further_package_names(names.into());
                program.set_module_lookup(find_file);
                program.set_test_of_path_starts(|start| {
                    FILES.into_iter().any(|file| file.starts_with(start))
                });
                program
            }

            fn find_in(
                program: &CompiledProgram,
                source_dir: &[u8],
                specifier: &[u8],
                is_require: bool,
            ) -> PackageLookup {
                let extensions = [&b".js"[..], b".cjs"].map(Box::<[u8]>::from);
                let search = ExtensionSearch {
                    extensions: &extensions,
                    extra_extensions: &[],
                    rewritten_extensions: &rewrite,
                };
                program.resolve_package(ROOT, source_dir, specifier, is_require, &search)
            }

            fn require(source_dir: &[u8], specifier: &[u8]) -> PackageLookup {
                find_in(&program(false), source_dir, specifier, true)
            }

            #[test]
            fn name_of_package_leads_to_its_main_file() {
                assert_eq!(require(ROOT, b"driver"), Found(FILES[1]));
                assert_eq!(
                    require(b"/$bunfs/root/lib/deep/", b"driver"),
                    Found(FILES[1])
                );
                assert_eq!(
                    require(b"/$bunfs/root/node_modules/both/", b"driver"),
                    Found(FILES[1])
                );
            }

            #[test]
            fn nearest_folder_wins() {
                assert_eq!(
                    require(b"/$bunfs/root/node_modules/orm/lib/", b"driver"),
                    Found(FILES[5])
                );
                let program = program(false);
                let imported = find_in(
                    &program,
                    b"/$bunfs/root/node_modules/orm/lib/",
                    b"driver",
                    false,
                );
                assert_eq!(imported, Unknown);
            }

            #[test]
            fn folder_that_only_the_disk_of_the_build_held_ends_the_search() {
                let held: &[u8] = b"/$bunfs/root/held/deep/";
                assert_eq!(require(held, b"driver"), Unknown);
                assert_eq!(require(held, b"driver/"), Unknown);
                let imported = find_in(&program(false), held, b"driver", false);
                assert_eq!(imported, Found(FILES[1]));
                assert_eq!(require(held, b"driver/lib/extra.js"), Unknown);
                assert_eq!(require(held, b"both"), Found(FILES[4]));
                assert_eq!(require(ROOT, b"driver"), Found(FILES[1]));
                let open = program(false).with_code_from_disk(true);
                assert_eq!(find_in(&open, held, b"driver", true), Unknown);
                assert_eq!(find_in(&open, held, b"driver/lib/extra.js", true), Unknown);
            }

            #[test]
            fn kind_of_load_chooses() {
                let program = program(false);
                assert_eq!(find_in(&program, ROOT, b"both", true), Found(FILES[4]));
                assert_eq!(find_in(&program, ROOT, b"both", false), Found(FILES[3]));
            }

            #[test]
            fn path_below_package_is_a_path() {
                assert_eq!(require(ROOT, b"driver/lib/extra"), Found(FILES[2]));
                assert_eq!(require(ROOT, b"driver/lib/extra.js"), Found(FILES[2]));
                assert_eq!(require(ROOT, b"driver/lib/../lib/extra"), Found(FILES[2]));
                assert_eq!(require(ROOT, b"driver/lib/extra/."), Found(FILES[2]));
                assert_eq!(require(ROOT, b"driver/lib/extra.js/"), Found(FILES[2]));
                let directory = [&b"driver/lib/extra"[..], &[bun_paths::SEP]].concat();
                assert_eq!(require(ROOT, &directory), Unknown);
                assert_eq!(
                    require(ROOT, b"driver/../@scope/closed/lib/inner"),
                    Found(FILES[7])
                );
            }

            #[test]
            fn folder_leads_to_the_main_file_that_was_written_down() {
                let program = program(false);
                let load = |specifier: &[u8], is_require| {
                    let extensions = [&b".js"[..]].map(Box::<[u8]>::from);
                    let search = ExtensionSearch {
                        extensions: &extensions,
                        extra_extensions: &[],
                        rewritten_extensions: &rewrite,
                    };
                    program.resolve_module(ROOT, ROOT, specifier, is_require, &search)
                };
                assert_eq!(load(b"./node_modules/driver", true), Some(FILES[2]));
                assert_eq!(load(b"./node_modules/driver/", true), Some(FILES[2]));
                assert_eq!(load(b"./node_modules/driver", false), None);
                assert_eq!(load(b"./node_modules/orm", true), None);
                assert_eq!(load(b"./node_modules/orm/index", true), Some(FILES[8]));
                let directory = [&b"driver"[..], &[bun_paths::SEP]].concat();
                assert_eq!(require(ROOT, &directory), Found(FILES[2]));
                assert_eq!(require(ROOT, b"driver"), Found(FILES[1]));
            }

            #[test]
            fn name_that_the_build_saw_turned_away_is_hidden() {
                assert_eq!(require(ROOT, b"orm/index.js"), Hidden);
                assert_eq!(require(b"/$bunfs/root/lib/deep/", b"orm/index.js"), Hidden);
                assert_eq!(require(ROOT, b"driver/lib/absent.js"), Hidden);
                assert_eq!(require(ROOT, b"orm/index"), Found(FILES[8]));
                let imported = find_in(&program(false), ROOT, b"orm/index.js", false);
                assert_eq!(imported, Found(FILES[8]));
            }

            #[test]
            fn package_with_exports_has_only_its_written_names() {
                assert_eq!(require(ROOT, b"@scope/closed/feature"), Found(FILES[6]));
                assert_eq!(require(ROOT, b"@scope/closed/feature.js"), Found(FILES[6]));
                assert_eq!(require(ROOT, b"@scope/closed/feature.cjs"), Hidden);
                assert_eq!(require(ROOT, b"@scope/closed/.js"), Hidden);
                assert_eq!(require(ROOT, b"@scope/closed"), Unknown);
                assert_eq!(require(ROOT, b"@scope/closed/package.json"), Unknown);
                assert_eq!(require(ROOT, b"@scope"), Unknown);
                for hidden in [
                    &b"@scope/closed/feature/"[..],
                    b"@scope/closed/feature\\",
                    b"@scope/closed/feature/.",
                    b"@scope/closed//feature",
                    b"@scope/closed/./feature",
                    b"@scope/closed/lib/../feature",
                    b"@scope/closed/lib/inner.js",
                    b"@scope/closed/lib/feature",
                    b"@scope/closed/",
                    b"both/",
                    b"both/common.cjs",
                ] {
                    assert_eq!(
                        require(ROOT, hidden),
                        Hidden,
                        "{}",
                        String::from_utf8_lossy(hidden)
                    );
                }
            }

            #[test]
            fn name_with_a_backslash_is_a_path_on_windows() {
                let on_windows = |file| if cfg!(windows) { Found(file) } else { Unknown };
                assert_eq!(require(ROOT, b"both\\common.cjs"), on_windows(FILES[4]));
                assert_eq!(
                    require(ROOT, b"@scope\\closed/lib/inner"),
                    on_windows(FILES[7])
                );
            }

            #[test]
            fn package_above_root_hides_paths_without_compiled_files() {
                let main = CompiledEntryPoint {
                    file_index: 0,
                    module_id: 0,
                    source_path: FILES[0],
                    module_path: FILES[0],
                };
                let closed: Box<[CompiledFurtherPackageName]> =
                    Box::new([CompiledFurtherPackageName {
                        path: b"/$bunfs/root/_.._/node_modules/closed",
                        required: None,
                        imported: None,
                        hides_other_paths: true,
                    }]);
                let mark = CompiledPackageName {
                    path: b"/$bunfs/root/_.._/node_modules/open/absent.js",
                    required: None,
                    imported: None,
                    is_hidden_from_require: true,
                    is_hidden_from_import: false,
                };
                let program =
                    CompiledProgram::new(b"image", None, Box::new([main]), Box::new([0]), false)
                        .with_package_names(Box::new([mark]))
                        .with_further_package_names(closed.into());
                program.set_module_lookup(find_file);
                program.set_test_of_path_starts(|start| FILES[0].starts_with(start));
                assert_eq!(
                    find_in(&program, ROOT, b"closed/lib/inner.js", true),
                    Hidden
                );
                assert_eq!(
                    find_in(&program, ROOT, b"closed/lib/inner.js", false),
                    Hidden
                );
                assert_eq!(find_in(&program, ROOT, b"open/absent.js", true), Hidden);
                assert_eq!(find_in(&program, ROOT, b"open/absent.js", false), Unknown);
                assert_eq!(find_in(&program, ROOT, b"other", true), Unknown);
            }

            #[test]
            fn worker_starts_from_an_entry_point_alone() {
                let entry_point = CompiledEntryPoint {
                    file_index: 0,
                    module_id: 0,
                    source_path: b"/$bunfs/root/driver.js",
                    module_path: b"/$bunfs/root/driver.js",
                };
                let names: Box<[CompiledFurtherPackageName]> = Box::new(
                    [
                        &b"/$bunfs/root/node_modules/driver"[..],
                        b"/$bunfs/root/node_modules/orm",
                    ]
                    .map(|path| CompiledFurtherPackageName {
                        path,
                        required: Some(FILES[1]),
                        imported: Some(FILES[1]),
                        hides_other_paths: false,
                    }),
                );
                let entry_points = Box::new([entry_point]);
                let program =
                    CompiledProgram::new(b"image", None, entry_points, Box::new([0]), false)
                        .with_further_package_names(names.into());
                let extensions = [Box::<[u8]>::from(&b".js"[..])];
                let search = ExtensionSearch {
                    extensions: &extensions,
                    extra_extensions: &[],
                    rewritten_extensions: &rewrite,
                };
                // The name of the package leads to a compiled file that is no entry point, and the file of that name in the root is one.
                let started = program.resolve_entry_point(ROOT, b"driver", &search);
                assert_eq!(started, Some(&entry_point));
                assert_eq!(program.resolve_entry_point(ROOT, b"orm", &search), None);
            }

            #[test]
            fn name_of_a_package_comes_before_what_a_worker_start_wrote() {
                let entry_point = |index: u32, path| CompiledEntryPoint {
                    file_index: index,
                    module_id: index,
                    source_path: path,
                    module_path: path,
                };
                let entry_points = Box::new([entry_point(0, FILES[0]), entry_point(1, FILES[3])]);
                let written = |path, entry_point| CompiledPackageName {
                    path,
                    required: Some(entry_point),
                    imported: Some(entry_point),
                    is_hidden_from_require: false,
                    is_hidden_from_import: false,
                };
                let written = [
                    written(&b"/$bunfs/root/node_modules/both"[..], 1),
                    written(b"/$bunfs/root/node_modules/closed", 0),
                    written(b"/$bunfs/root/node_modules/driver", 0),
                    written(b"/$bunfs/root/node_modules/started", 0),
                ];
                let name = |path, required, imported| CompiledFurtherPackageName {
                    path,
                    required: Some(required),
                    imported: Some(imported),
                    hides_other_paths: false,
                };
                // The `exports` of `closed` lead `import` to a file that starts no Worker.
                let closed = CompiledFurtherPackageName {
                    hides_other_paths: true,
                    ..name(b"/$bunfs/root/node_modules/closed", FILES[0], FILES[6])
                };
                let names: Box<[CompiledFurtherPackageName]> = Box::new([
                    name(&b"/$bunfs/root/node_modules/both"[..], FILES[4], FILES[3]),
                    closed,
                    name(b"/$bunfs/root/node_modules/driver", FILES[1], FILES[1]),
                ]);
                let program =
                    CompiledProgram::new(b"image", None, entry_points, Box::new([0, 1]), false)
                        .with_package_names(Box::new(written))
                        .with_further_package_names(names.into());
                program.set_module_lookup(find_file);
                let extensions = [Box::<[u8]>::from(&b".js"[..])];
                let search = ExtensionSearch {
                    extensions: &extensions,
                    extra_extensions: &[],
                    rewritten_extensions: &rewrite,
                };
                assert_eq!(find_in(&program, ROOT, b"both", true), Found(FILES[4]));
                assert_eq!(find_in(&program, ROOT, b"both", false), Found(FILES[3]));
                assert_eq!(find_in(&program, ROOT, b"driver", true), Found(FILES[1]));
                assert_eq!(find_in(&program, ROOT, b"started", true), Found(FILES[0]));
                let started = |name: &[u8]| {
                    let entry_point = program.resolve_entry_point(ROOT, name, &search);
                    entry_point.map(|it| it.module_path)
                };
                assert_eq!(started(b"both"), Some(FILES[3]));
                // No name of the package leads to an entry point, so the Worker starts from what the program wrote.
                assert_eq!(started(b"driver"), Some(FILES[0]));
                assert_eq!(started(b"started"), Some(FILES[0]));
                // The path of the folder of a package is the key of its name.
                assert_eq!(started(b"./node_modules/driver"), Some(FILES[0]));
                assert_eq!(started(b"./node_modules/both"), Some(FILES[3]));
                assert_eq!(started(b"./node_modules/closed"), Some(FILES[0]));
                let to_entry_point = |name: &[u8], is_require| {
                    program.resolve_package_to_entry_point(ROOT, ROOT, name, is_require, &search)
                };
                assert_eq!(to_entry_point(b"both", false), Found(FILES[3]));
                assert_eq!(to_entry_point(b"both", true), Unknown);
                assert_eq!(to_entry_point(b"driver/lib/extra", true), Found(FILES[2]));
            }

            #[test]
            fn name_that_no_written_key_gives_may_be_left_to_the_disk() {
                let open = program(false).with_code_from_disk(true);
                assert_eq!(find_in(&open, ROOT, b"both/common.cjs", true), Unknown);
                assert_eq!(find_in(&open, ROOT, b"both", true), Found(FILES[4]));
                assert_eq!(require(ROOT, b"both/common.cjs"), Hidden);
                // A key may give the name a file that is not compiled.
                assert_eq!(require(ROOT, b"patterned/parts/any.js"), Unknown);
                assert_eq!(require(ROOT, b"patterned/raw/any.txt"), Unknown);
                assert_eq!(require(ROOT, b"patterned/data"), Unknown);
                assert_eq!(require(ROOT, b"patterned/data.js"), Unknown);
                assert_eq!(require(ROOT, b"patterned/data/more"), Hidden);
                // The row that holds the keys is no name of the package.
                assert_eq!(require(ROOT, b"patterned//*"), Hidden);
                assert_eq!(require(ROOT, b"patterned//*.js"), Hidden);
                assert_eq!(require(ROOT, b"patterned/twin"), Found(FILES[0]));
                assert_eq!(require(ROOT, b"patterned/twin.js"), Unknown);
                assert_eq!(require(ROOT, b"patterned/dat"), Hidden);
                // `"./": "./"` gives every path below the package.
                assert!(is_given_by_key(b"/", b"/lib/any.js"));
                assert!(!is_given_by_key(b"/lib/", b"/any.js"));
                assert_eq!(require(ROOT, b"patterned/parts/.js"), Hidden);
                assert_eq!(require(ROOT, b"patterned/parts/any.cjs"), Hidden);
                assert_eq!(require(ROOT, b"patterned/lib/any.js"), Hidden);
                assert_eq!(require(ROOT, b"patterned"), Unknown);
            }

            #[test]
            fn misses() {
                assert_eq!(require(ROOT, b"absent"), Unknown);
                assert_eq!(require(ROOT, b"driver/absent"), Unknown);
                assert_eq!(require(ROOT, b"./driver"), Unknown);
                assert_eq!(require(ROOT, b"/$bunfs/root/node_modules/driver"), Unknown);
                assert_eq!(require(ROOT, b""), Unknown);
                assert_eq!(require(b"/project/app/", b"driver"), Unknown);
                assert_eq!(require(b"/$bunfs/shared/", b"driver"), Unknown);
                assert_eq!(find_in(&program(true), ROOT, b"driver", true), Unknown);
            }
        }

        #[test]
        fn program_in_place_has_no_embedded_paths() {
            assert_eq!(
                resolve_in(&program_with_lookup(true), ROOT, b"./lib.cjs"),
                None
            );
        }

        #[test]
        fn program_without_lookup_resolves_nothing() {
            let program = CompiledProgram::new(b"image", None, Box::new([]), Box::new([]), false);
            assert_eq!(resolve_in(&program, ROOT, b"./lib.cjs"), None);
        }
    }
}
