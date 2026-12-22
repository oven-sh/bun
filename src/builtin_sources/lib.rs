use bun_exe_format::builtins::Builtins;
use bun_sort::{SharedSort, SortByNumber};
use std::sync::OnceLock;

const HEADER: &[u8] = b"bun-builtins-manifest\t6";

pub const VIRTUAL_ROOT: &[u8] = b"/$bun/js/";

pub struct Module {
    pub id: u32,
    pub path: Option<Box<[u8]>>,
    pub specifier: Option<Box<[u8]>>,
}

/// Of a file that declares for every file. Each list says where statements stand, in ascending order.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
pub struct PartSeenByEveryFile {
    /// What a file sees that does not name the file: what the file declares for every file, and what that leads to.
    pub seen: Box<[(u32, u32)]>,
    /// The other statements that name another file.
    pub asked: Box<[(u32, u32)]>,
}

/// A property of the global object whose name, in Bun's own code, means what Bun began with, whatever script has put there: `nativeFunctions`
/// and `nativeGlobals` in src/codegen/replacements.ts.
pub struct Native {
    pub name: Box<[u8]>,
    /// `globalThis.Blob` as `Blob`. `globalThis.setTimeout` is what script sees.
    pub is_also_member_of_global_this: bool,
}

#[derive(Default)]
pub struct Manifest {
    defines: Vec<(Box<[u8]>, Box<[u8]>)>,
    natives: Vec<Native>,
    modules: Vec<Module>,
    function_files: Vec<Box<[u8]>>,
    module_declarations: Vec<Box<[u8]>>,
    files_declaring_for_every_file: Vec<(Box<[u8]>, PartSeenByEveryFile)>,
    builtin_functions: Vec<(Box<[u8]>, u32)>,
    function_file_indexes: Vec<(u32, u32)>,
    parts_of_modules: Vec<(Box<[u8]>, Box<[u8]>)>,
}

#[derive(Debug)]
pub struct ParseError {
    pub line: usize,
}

impl Manifest {
    pub fn parse(text: &[u8]) -> Result<Manifest, ParseError> {
        let mut manifest = Manifest::default();
        let mut functions: Vec<(u32, &[u8], usize)> = Vec::new();
        for (index, line) in bun_core::strings::split(text, b"\n").enumerate() {
            let error = || ParseError { line: index + 1 };
            if index == 0 {
                if line != HEADER {
                    return Err(error());
                }
                continue;
            }
            if line.is_empty() {
                continue;
            }
            let mut fields = bun_core::strings::split(line, b"\t");
            let kind = fields.next().ok_or_else(error)?;
            let mut field = || {
                fields
                    .next()
                    .filter(|bytes| !bytes.is_empty())
                    .ok_or_else(error)
            };
            match kind {
                b"define" => manifest.defines.push((field()?.into(), field()?.into())),
                b"native" => manifest.natives.push(Native {
                    name: field()?.into(),
                    is_also_member_of_global_this: match field()? {
                        b"name" => false,
                        b"name-or-member" => true,
                        _ => return Err(error()),
                    },
                }),
                b"module" => manifest.modules.push(Module {
                    id: number(field()?).ok_or_else(error)?,
                    path: optional(field()?),
                    specifier: optional(field()?),
                }),
                b"functions" => manifest.function_files.push(field()?.into()),
                b"declarations" => manifest.module_declarations.push(field()?.into()),
                b"declares-for-every-file" => {
                    let file = field()?.into();
                    let part = PartSeenByEveryFile {
                        seen: ranges(field()?).ok_or_else(error)?,
                        asked: ranges(field()?).ok_or_else(error)?,
                    };
                    (manifest.files_declaring_for_every_file).push((file, part));
                }
                b"part" => (manifest.parts_of_modules).push((field()?.into(), field()?.into())),
                b"function" => {
                    let id = number(field()?).ok_or_else(error)?;
                    let file = field()?;
                    let key = [file, field()?].join(&b'\t');
                    manifest
                        .builtin_functions
                        .push((key.into_boxed_slice(), id));
                    functions.push((id, file, index + 1));
                }
                _ => return Err(error()),
            }
        }
        manifest.builtin_functions.shared_sort();
        manifest.files_declaring_for_every_file.shared_sort();
        let files = manifest.function_files.iter().map(|file| &**file);
        let mut sorted_files: Vec<(&[u8], u32)> = files.zip(0..).collect();
        sorted_files.shared_sort();
        for (id, file, line) in functions {
            let found = sorted_files.binary_search_by_key(&file, |entry| entry.0);
            let (_, file_index) = sorted_files[found.map_err(|_| ParseError { line })?];
            manifest.function_file_indexes.push((id, file_index));
        }
        manifest.function_file_indexes.sort_numbers();
        Ok(manifest)
    }

    pub fn defines(&self) -> &[(Box<[u8]>, Box<[u8]>)] {
        &self.defines
    }

    pub fn natives(&self) -> &[Native] {
        &self.natives
    }

    pub fn resolve(&self, specifier: &[u8], importer: &[u8]) -> Option<u32> {
        let directory: &[u8] = match bun_core::strings::last_index_of_char(importer, b'/') {
            Some(end) => &importer[..end],
            None => &[],
        };
        self.module_by_specifier(specifier)
            .or_else(|| self.resolve_path(directory, specifier))
            .or_else(|| self.resolve_path(&[], specifier))
    }

    fn resolve_path(&self, directory: &[u8], specifier: &[u8]) -> Option<u32> {
        let mut parts: Vec<&[u8]> = Vec::new();
        for part in bun_core::strings::split(directory, b"/")
            .chain(bun_core::strings::split(specifier, b"/"))
        {
            match part {
                b"" | b"." => {}
                b".." => {
                    parts.pop()?;
                }
                _ => parts.push(part),
            }
        }
        let path = parts.join(&b'/');
        [&b""[..], b".ts", b".js"].iter().find_map(|extension| {
            let candidate = [&path[..], *extension].concat();
            self.modules
                .iter()
                .find(|module| module.path.as_deref() == Some(&candidate[..]))
                .map(|module| module.id)
        })
    }

    pub fn modules(&self) -> &[Module] {
        &self.modules
    }

    pub fn module(&self, id: u32) -> Option<&Module> {
        self.modules.iter().find(|module| module.id == id)
    }

    pub fn module_by_specifier(&self, specifier: &[u8]) -> Option<u32> {
        self.modules
            .iter()
            .find(|module| module.specifier.as_deref() == Some(specifier))
            .map(|module| module.id)
    }

    #[cfg(test)]
    pub fn has_source(&self, id: u32) -> bool {
        self.module(id).is_some_and(|module| module.path.is_some())
    }

    /// The module that `module` holds a part of. A stack trace shows the part under the name of that module.
    pub fn module_held_in_part(&self, module: u32) -> Option<u32> {
        let path = self.module(module)?.path.as_deref()?;
        let (_, whole) = (self.parts_of_modules.iter()).find(|(part, _)| **part == *path)?;
        let mut modules = self.modules.iter();
        let whole = modules.find(|module| module.path.as_deref() == Some(&**whole))?;
        Some(whole.id)
    }

    pub fn function_files(&self) -> &[Box<[u8]>] {
        &self.function_files
    }

    /// Each says what `require` answers for the module beside it.
    pub fn module_declarations(&self) -> &[Box<[u8]>] {
        &self.module_declarations
    }

    /// Whether the file declares a global or a module by its name, which files see that do not name the file.
    pub fn declares_for_every_file(&self, file: &[u8]) -> bool {
        self.part_seen_by_every_file(file).is_some()
    }

    pub fn part_seen_by_every_file(&self, file: &[u8]) -> Option<&PartSeenByEveryFile> {
        let files = &self.files_declaring_for_every_file;
        let found = files.binary_search_by(|it| (*it.0).cmp(file)).ok()?;
        Some(&files[found].1)
    }

    /// Only `$linkTimeConstant` calls from other function files reach these.
    pub fn function_files_without_ids(&self) -> impl Iterator<Item = &[u8]> + '_ {
        let mut has_id = vec![false; self.function_files.len()];
        for &(_, file_index) in &self.function_file_indexes {
            has_id[file_index as usize] = true;
        }
        let files = self.function_files.iter().zip(has_id);
        files.filter_map(|(file, has_id)| (!has_id).then_some(&**file))
    }

    pub fn builtin_function_id(&self, path: &[u8], name: &[u8]) -> Option<u32> {
        let path = path.strip_prefix(VIRTUAL_ROOT).unwrap_or(path);
        find(&self.builtin_functions, &[path, name].join(&b'\t'))
    }

    pub fn function_file(&self, function: u32) -> Option<&[u8]> {
        let indexes = &self.function_file_indexes;
        let found = indexes.binary_search_by_key(&function, |entry| entry.0);
        Some(&self.function_files[indexes[found.ok()?].1 as usize])
    }
}

#[cfg(not(feature = "linked_archive"))]
fn archive() -> &'static [u8] {
    include_bytes!(concat!(env!("BUN_CODEGEN_DIR"), "/builtin_sources.bin"))
}

#[cfg(feature = "linked_archive")]
fn archive() -> &'static [u8] {
    unsafe extern "C" {
        static bun_builtin_sources_start: u8;
        static bun_builtin_sources_end: u8;
    }
    let start = &raw const bun_builtin_sources_start;
    let end = &raw const bun_builtin_sources_end;
    // SAFETY: archive.S puts the two symbols around the bytes of one read-only file.
    unsafe { core::slice::from_raw_parts(start, end.offset_from_unsigned(start)) }
}

#[cfg(not(feature = "linked_archive"))]
fn evaluated_modules() -> &'static [u8] {
    include_bytes!(concat!(
        env!("BUN_CODEGEN_DIR"),
        "/InternalModuleRegistryConstants.bin"
    ))
}

#[cfg(feature = "linked_archive")]
fn evaluated_modules() -> &'static [u8] {
    use bun_exe_format::builtins::HEADER_SIZE;
    unsafe extern "C" {
        static bun_internal_modules_header: [u8; HEADER_SIZE];
    }
    // SAFETY: InternalModuleRegistryConstants.S puts the symbol in front of one read-only file, whose header says where its data starts and how long it is.
    unsafe {
        let header = &bun_internal_modules_header;
        let length = u32_at(&header[32..]) + u32_at(&header[36..]);
        core::slice::from_raw_parts(header.as_ptr(), length)
    }
}

fn evaluated_texts() -> Option<&'static Builtins<'static>> {
    static EVALUATED: OnceLock<Option<Builtins<'static>>> = OnceLock::new();
    let evaluated = EVALUATED.get_or_init(|| Builtins::parse(evaluated_modules()).ok());
    evaluated.as_ref()
}

/// What `bun run` evaluates for a module.
fn evaluated_text(module: u32) -> Option<&'static [u8]> {
    Some(evaluated_texts()?.module(module)?.source)
}

const NAME_LEN: usize = 63;
const RECORD_LEN: usize = 1 + NAME_LEN + 4 + 4 + 4;

pub struct Archive {
    manifest: Manifest,
    paths: Vec<Option<Box<[u8]>>>,
}

impl Archive {
    pub fn embedded() -> &'static Archive {
        static EMBEDDED: OnceLock<Archive> = OnceLock::new();
        EMBEDDED.get_or_init(|| {
            let text = Archive::read(b"manifest").expect("the archive has a manifest");
            let manifest =
                Manifest::parse(&text).expect("the manifest of the archive is well-formed");
            let mut paths: Vec<Option<Box<[u8]>>> = Vec::new();
            for module in &manifest.modules {
                let Some(path) = &module.path else {
                    continue;
                };
                if paths.len() <= module.id as usize {
                    paths.resize_with(module.id as usize + 1, Default::default);
                }
                paths[module.id as usize] = Some([VIRTUAL_ROOT, &path[..]].concat().into());
            }
            Archive { manifest, paths }
        })
    }

    pub fn manifest(&self) -> &Manifest {
        &self.manifest
    }

    pub fn path(&self, id: u32) -> Option<&[u8]> {
        self.paths.get(id as usize)?.as_deref()
    }

    pub fn read(name: &[u8]) -> Option<Vec<u8>> {
        let records = records();
        let found = records.binary_search_by(|record| name_of(record).cmp(name));
        let (frame, follows_on) = frame_of(&records[found.ok()?]);
        match follows_on.checked_sub(1) {
            None => bun_zstd::decompress_alloc(frame).ok(),
            Some(module) => {
                bun_zstd::decompress_alloc_with_prefix(frame, evaluated_text(module as u32)?).ok()
            }
        }
    }

    pub fn has(name: &[u8]) -> bool {
        records()
            .binary_search_by(|record| name_of(record).cmp(name))
            .is_ok()
    }

    /// Sorted.
    pub fn names_that_begin_with(prefix: &[u8]) -> impl Iterator<Item = &'static [u8]> {
        let records = records();
        let first = records.partition_point(|record| name_of(record) < prefix);
        let names = records[first..].iter().map(name_of);
        names.take_while(move |name| name.starts_with(prefix))
    }
}

/// The archive holds the packages that declare Bun's types as an install lays them out: `@types/bun`, `bun-types` and what
/// they refer to. Their paths begin with this one, which no disk has.
pub const TYPE_PACKAGES: &[u8] = b"/$bun/packages/node_modules/";
pub const TYPE_PACKAGES_IN_ARCHIVE: &[u8] = b"types/";
/// The type root that has `@types/bun`.
pub const TYPE_ROOT: &[u8] = b"/$bun/packages/node_modules/@types";

/// The files of `TYPE_PACKAGES`, by their paths. None of them follows on the evaluated text of a module, so an executable
/// that keeps these and not `Archive::read` does not keep those texts.
pub mod type_packages {
    use super::{TYPE_PACKAGES, TYPE_PACKAGES_IN_ARCHIVE as IN_ARCHIVE};
    use super::{frame_of, name_of, records};
    use std::cmp::Ordering;

    type Record = [u8; super::RECORD_LEN];

    /// How `name` sorts against `parts` put together, and whether it begins with them.
    fn against(name: &[u8], parts: &[&[u8]]) -> (Ordering, bool) {
        let mut rest = name;
        for part in parts {
            let shared = rest.len().min(part.len());
            match rest[..shared].cmp(&part[..shared]) {
                Ordering::Equal if shared < part.len() => return (Ordering::Less, false),
                Ordering::Equal => rest = &rest[shared..],
                unequal => return (unequal, false),
            }
        }
        let order = match rest.is_empty() {
            true => Ordering::Equal,
            false => Ordering::Greater,
        };
        (order, true)
    }

    fn record_of(path: &[u8]) -> Option<&'static Record> {
        let name = [IN_ARCHIVE, path.strip_prefix(TYPE_PACKAGES)?];
        let records = records();
        let found = records.binary_search_by(|record| against(name_of(record), &name).0);
        Some(&records[found.ok()?])
    }

    /// The records of what the directory at `path` holds, however deep, and the length of the directory's name in them.
    fn records_below(path: &[u8]) -> (&'static [Record], usize) {
        let below: [&[u8]; 2] = match path.strip_prefix(TYPE_PACKAGES) {
            Some(below) => [below, b"/"],
            None if path == &TYPE_PACKAGES[..TYPE_PACKAGES.len() - 1] => [b"", b""],
            None => return (&[], 0),
        };
        let directory = [IN_ARCHIVE, below[0], below[1]];
        let records = records();
        let first = records
            .partition_point(|record| against(name_of(record), &directory).0 == Ordering::Less);
        let records = &records[first..];
        let count = records.partition_point(|record| against(name_of(record), &directory).1);
        let name_len = IN_ARCHIVE.len() + below[0].len() + below[1].len();
        (&records[..count], name_len)
    }

    pub fn is_file(path: &[u8]) -> bool {
        record_of(path).is_some()
    }

    pub fn is_dir(path: &[u8]) -> bool {
        !records_below(path).0.is_empty()
    }

    pub fn read(path: &[u8]) -> Option<Vec<u8>> {
        let (frame, 0) = frame_of(record_of(path)?) else {
            return None;
        };
        bun_zstd::decompress_alloc(frame).ok()
    }

    /// Every file of the packages, with its path.
    pub fn read_all() -> impl Iterator<Item = (Vec<u8>, Vec<u8>)> {
        let (records, root) = records_below(&TYPE_PACKAGES[..TYPE_PACKAGES.len() - 1]);
        records.iter().filter_map(move |record| {
            let path = [TYPE_PACKAGES, &name_of(record)[root..]].concat();
            let (frame, 0) = frame_of(record) else {
                return None;
            };
            Some((path, bun_zstd::decompress_alloc(frame).ok()?))
        })
    }

    /// The names of the files and of the directories that the directory at `path` holds. Each list is sorted.
    pub fn entries(path: &[u8]) -> (Vec<Vec<u8>>, Vec<Vec<u8>>) {
        let (mut files, mut directories): (Vec<Vec<u8>>, Vec<Vec<u8>>) = Default::default();
        let (records, directory) = records_below(path);
        for record in records {
            let rest = &name_of(record)[directory..];
            match bun_core::strings::index_of_char_usize(rest, b'/') {
                None => files.push(rest.to_vec()),
                Some(end) if directories.last().is_none_or(|last| last != &rest[..end]) => {
                    directories.push(rest[..end].to_vec());
                }
                Some(_) => {}
            }
        }
        (files, directories)
    }
}

/// The bytes of a file in the archive, and one more than the id of the module whose evaluated text the file follows on.
fn frame_of(record: &[u8; RECORD_LEN]) -> (&'static [u8], usize) {
    let numbers = &record[1 + NAME_LEN..];
    let archive = archive();
    let files = &archive[4 + u32_at(archive)..];
    let frame = &files[u32_at(numbers)..][..u32_at(&numbers[4..])];
    (frame, u32_at(&numbers[8..]))
}

fn u32_at(bytes: &[u8]) -> usize {
    u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize
}

fn records() -> &'static [[u8; RECORD_LEN]] {
    static RECORDS: OnceLock<Vec<u8>> = OnceLock::new();
    let records = RECORDS.get_or_init(|| {
        let archive = archive();
        bun_zstd::decompress_alloc(&archive[4..][..u32_at(archive)])
            .expect("the archive starts with the list of its files")
    });
    records.as_chunks::<RECORD_LEN>().0
}

fn name_of(record: &[u8; RECORD_LEN]) -> &[u8] {
    &record[1..][..record[0] as usize]
}

fn number(field: &[u8]) -> Option<u32> {
    std::str::from_utf8(field).ok()?.parse().ok()
}

/// `-`: none.
fn ranges(field: &[u8]) -> Option<Box<[(u32, u32)]>> {
    let mut ranges = Vec::new();
    let mut offsets = bun_core::strings::split(field, b" ").filter(|_| field != b"-");
    while let Some(start) = offsets.next() {
        ranges.push((number(start)?, number(offsets.next()?)?));
    }
    Some(ranges.into())
}

fn optional(field: &[u8]) -> Option<Box<[u8]>> {
    (field != b"-").then(|| field.into())
}

fn find(sorted: &[(Box<[u8]>, u32)], name: &[u8]) -> Option<u32> {
    sorted
        .binary_search_by(|(key, _)| (**key).cmp(name))
        .ok()
        .map(|index| sorted[index].1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bun_sema_standalone as _;

    const MANIFEST: &[u8] = b"bun-builtins-manifest\t6\n\
        define\tprocess.platform\t\"linux\"\n\
        \n\
        module\t0\tnode/fs.ts\tnode:fs\n\
        module\t1\tinternal/a.ts\tinternal/a\n\
        module\t2\tinternal/b.ts\t-\n\
        module\t3\tx.js\t-\n\
        module\t4\t-\tbun:jsc\n\
        function\t65536\tbuiltins/Fifo.ts\tcreateFIFO\n\
        function\t7\tengine/ArrayPrototype.js\tmap\n\
        functions\tengine/ArrayPrototype.js\n\
        functions\tbuiltins/Fifo.ts\n\
        declarations\tnode/fs.listed.d.ts\n\
        part\tinternal/b.ts\tinternal/a.ts\n";

    fn error_line(text: &[u8]) -> Option<usize> {
        Manifest::parse(text).err().map(|error| error.line)
    }

    #[test]
    fn parses_every_record_kind() {
        let manifest = Manifest::parse(MANIFEST).unwrap();
        assert_eq!(manifest.defines().len(), 1);
        let (name, value) = &manifest.defines()[0];
        assert_eq!(&**name, b"process.platform");
        assert_eq!(&**value, b"\"linux\"");
        assert_eq!(manifest.modules().len(), 5);
        let module = manifest.module(1).unwrap();
        assert_eq!(module.path.as_deref(), Some(&b"internal/a.ts"[..]));
        assert_eq!(module.specifier.as_deref(), Some(&b"internal/a"[..]));
        assert!(manifest.module(2).unwrap().specifier.is_none());
        assert!(manifest.module(4).unwrap().path.is_none());
        assert_eq!(manifest.function_files().len(), 2);
        assert_eq!(&*manifest.function_files()[1], b"builtins/Fifo.ts");
        assert_eq!(manifest.module_declarations().len(), 1);
        assert_eq!(&*manifest.module_declarations()[0], b"node/fs.listed.d.ts");
        assert_eq!(manifest.module_held_in_part(2), Some(1));
        assert_eq!(manifest.module_held_in_part(1), None);
    }

    #[test]
    fn finds_modules_by_specifier() {
        let manifest = Manifest::parse(MANIFEST).unwrap();
        assert_eq!(manifest.module_by_specifier(b"node:fs"), Some(0));
        assert!(manifest.has_source(0));
        assert_eq!(manifest.module_by_specifier(b"bun:jsc"), Some(4));
        assert!(!manifest.has_source(4));
        assert_eq!(manifest.module_by_specifier(b""), None);
        assert_eq!(manifest.module_by_specifier(b"node:path"), None);
        assert!(!manifest.has_source(5));
    }

    #[test]
    fn finds_builtin_functions() {
        let manifest = Manifest::parse(MANIFEST).unwrap();
        let id = manifest.builtin_function_id(b"/$bun/js/builtins/Fifo.ts", b"createFIFO");
        assert_eq!(id, Some(65536));
        assert_eq!(
            manifest.builtin_function_id(b"builtins/Fifo.ts", b"createFIFO"),
            id
        );
        assert_eq!(
            manifest.builtin_function_id(b"builtins/Fifo.ts", b"create"),
            None
        );
        assert_eq!(
            manifest.builtin_function_id(b"engine/ArrayPrototype.js", b"map"),
            Some(7)
        );
        assert_eq!(
            manifest.function_file(65536),
            Some(&b"builtins/Fifo.ts"[..])
        );
        assert_eq!(
            manifest.function_file(7),
            Some(&b"engine/ArrayPrototype.js"[..])
        );
        assert_eq!(manifest.function_file(65537), None);
    }

    #[test]
    fn resolves_specifiers_and_paths() {
        let manifest = Manifest::parse(MANIFEST).unwrap();
        assert_eq!(manifest.resolve(b"node:fs", b"internal/a.ts"), Some(0));
        assert_eq!(manifest.resolve(b"./b", b"internal/a.ts"), Some(2));
        assert_eq!(manifest.resolve(b"internal/b", b"node/fs.ts"), Some(2));
        assert_eq!(manifest.resolve(b"../x", b"internal/a.ts"), Some(3));
        assert_eq!(manifest.resolve(b"../../x", b"internal/a.ts"), None);
        assert_eq!(manifest.resolve(b"../x", b"x.js"), None);
        assert_eq!(manifest.resolve(b"./c", b"internal/a.ts"), None);
    }

    #[test]
    fn empty_path_is_unresolved() {
        let manifest = Manifest::parse(MANIFEST).unwrap();
        assert_eq!(manifest.resolve(b".", b"x.js"), None);
        assert_eq!(manifest.resolve(b"./", b"internal/a.ts"), None);
        assert_eq!(manifest.resolve(b"internal/..", b"x.js"), None);
        assert_eq!(manifest.resolve(b"", b"x.js"), None);
        assert_eq!(manifest.resolve(b"", b"internal/a.ts"), None);
    }

    #[test]
    fn rejects_malformed_manifests() {
        assert_eq!(error_line(b""), Some(1));
        assert_eq!(error_line(b"bun-builtins-manifest\t4\n"), Some(1));
        for record in [
            "trigger\tprocess.stdout\t3",
            "native\t0\tcpp\tA.cpp\tf",
            "development\t1",
            "define\tIS_BUN_DEVELOPMENT",
            "define\tIS_BUN_DEVELOPMENT\t",
            "module\t0\tnode/fs.ts",
            "module\t0\tnode/fs.ts\t",
            "module\t0\t\tnode:fs",
            "module\tzero\tnode/fs.ts\tnode:fs",
            "functions\t",
            "function\t-1\tbuiltins/Fifo.ts\tcreateFIFO",
            "function\t1\tbuiltins/Fifo.ts",
        ] {
            let text = format!("bun-builtins-manifest\t6\n\n{record}\n");
            assert_eq!(error_line(text.as_bytes()), Some(3), "{record}");
        }
    }

    #[test]
    fn rejects_unlisted_function_file() {
        let text = b"bun-builtins-manifest\t6\n\
            functions\tbuiltins/Fifo.ts\n\
            function\t1\tbuiltins/Fifo.ts\tcreateFIFO\n\
            function\t2\tbuiltins/Other.ts\tother\n";
        assert_eq!(error_line(text), Some(4));
    }

    #[test]
    fn embedded_archive_is_complete() {
        let archive = Archive::embedded();
        let manifest = archive.manifest();
        for module in manifest.modules() {
            let Some(path) = &module.path else {
                assert_eq!(archive.path(module.id), None, "module {}", module.id);
                continue;
            };
            let text = Archive::read(path);
            assert!(
                text.is_some_and(|text| !text.is_empty()),
                "{}",
                path.escape_ascii()
            );
            let virtual_path = [VIRTUAL_ROOT, &path[..]].concat();
            assert_eq!(archive.path(module.id), Some(&virtual_path[..]));
        }
        let function_files = manifest.function_files().iter().map(|file| &**file);
        let other_files = [&b"tsconfig.json"[..], b"builtins.d.ts", b"private.d.ts"];
        for name in function_files.chain(other_files) {
            let text = Archive::read(name);
            assert!(
                text.is_some_and(|text| !text.is_empty()),
                "{}",
                name.escape_ascii()
            );
        }
        let wrap = manifest.module_by_specifier(b"bun:wrap");
        assert!(wrap.is_some_and(|id| manifest.has_source(id)));
        assert_eq!(
            wrap.and_then(|id| archive.path(id)),
            Some(&b"/$bun/js/runtime.out.js"[..])
        );
    }

    #[test]
    fn holds_the_type_packages_as_an_install_lays_them_out() {
        use type_packages::{entries, is_dir, is_file, read, read_all};
        let path = |below: &str| [TYPE_PACKAGES, below.as_bytes()].concat();
        for file in [
            "@types/bun/package.json",
            "@types/bun/index.d.ts",
            "@types/node/package.json",
            "@types/node/LICENSE",
            "@types/node/fs/promises.d.ts",
            "bun-types/index.d.ts",
            "undici-types/index.d.ts",
            "undici-types/LICENSE",
        ] {
            let path = path(file);
            assert!(is_file(&path) && !is_dir(&path), "{file}");
            assert!(read(&path).is_some_and(|text| !text.is_empty()), "{file}");
        }
        for directory in [TYPE_ROOT, &TYPE_PACKAGES[..TYPE_PACKAGES.len() - 1]] {
            assert!(is_dir(directory) && !is_file(directory));
            assert_eq!(read(directory), None);
        }
        assert_eq!(
            entries(TYPE_ROOT),
            (vec![], vec![b"bun".to_vec(), b"node".to_vec()])
        );
        let (files, directories) = entries(&path("@types/node/fs"));
        assert!(files.contains(&b"promises.d.ts".to_vec()) && directories.is_empty());
        for nothing in [
            &b"/$bun"[..],
            b"/$bun/packages",
            b"/$bun/packages/node_modules/",
            b"/$bun/packages/node_modules/@types/",
            b"/$bun/packages/node_modules/@types/bu",
            b"/$bun/packages/node_modules/bun-types/node_modules",
            b"/$bun/js",
            b"/types/@types/bun",
            b"",
        ] {
            assert!(
                !is_dir(nothing) && !is_file(nothing),
                "{}",
                nothing.escape_ascii()
            );
            assert_eq!(entries(nothing), (vec![], vec![]));
        }
        let names = Archive::names_that_begin_with(TYPE_PACKAGES_IN_ARCHIVE);
        let all: Vec<(Vec<u8>, Vec<u8>)> = read_all().collect();
        assert_eq!(all.len(), names.count());
        let bun = path("@types/bun/index.d.ts");
        assert!(
            all.iter()
                .any(|file| file.0 == bun && read(&bun).as_ref() == Some(&file.1))
        );
    }

    #[test]
    fn embedded_defines_are_json() {
        let defines = Archive::embedded().manifest().defines();
        for (name, value) in defines {
            let starts_like_json = matches!(
                value.first(),
                Some(b'"' | b'[' | b'{' | b'-' | b'0'..=b'9' | b't' | b'f' | b'n')
            );
            assert!(starts_like_json, "{}", name.escape_ascii());
        }
        let value_of = |name: &[u8]| {
            let found = defines.iter().find(|define| *define.0 == *name);
            found.map(|define| &*define.1)
        };
        assert_eq!(value_of(b"IS_BUN_DEVELOPMENT"), Some(&b"false"[..]));
    }
}
