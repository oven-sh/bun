//! Originally, we tried using LIEF to inject the module graph into a MachO segment
//! But this incurred a fixed 350ms overhead on every build, which is unacceptable
//! so we give up on codesigning support on macOS for now until we can find a better solution

use bun_sort::SortByNumber;
use core::mem::{align_of, size_of};
use core::ptr::NonNull;
use std::io::Write as _;
use std::sync::Arc;

use bun_ast::Loader;
use bun_bundler::bytecode_order::Goal;
use bun_bundler::options::{self, OutputFile};
use bun_collections::StringArrayHashMap;
use bun_core::bytes_at;
use bun_core::strings;
use bun_core::unfinished_file::UnfinishedFile;
use bun_core::{Environment, Output};
use bun_core::{String as BunString, StringPointer, ZStr};
use bun_exe_format::mapped_file::FileBytes;
#[cfg(windows)]
use bun_exe_format::pe_unwind::PayloadRows;
use bun_exe_format::{macho as bun_macho, pe as bun_pe};
use bun_options_types::bundle_enums::{Format, WindowsOptions};
pub use bun_options_types::standalone_path::is_bun_standalone_file_path;
use bun_paths::{self as path, fs as bun_fs};
use bun_resolver::LINKED_BYTECODE_REGION_COUNT;
use bun_resolver::compiled_program::{
    CompiledEntryPoint, CompiledProgram, ImageFile, compare_source_paths, join_public_path,
};
use bun_sourcemap as SourceMap;
use bun_sourcemap::SerializedSourceMap::SerializedSourceMap;
use bun_sys::{self as Syscall, E, Fd, Stat, UnlinkOnDrop};

use crate::compiled_program::{self, CompiledProgramInput, ImagePlace, Payload, SourcePathKind};
use crate::executable_file::{
    ElfWriteError, ImageRange, MappedFile, Original, PayloadParts, TemplateBytes, find_code_range,
    with_executable_image, write_elf,
};
use crate::executable_request::{
    ExecutableAdditions, GraphBytes, InjectionAdditions, append_compiled_program_record,
};
pub use crate::executable_request::{
    ExecutableDetails, ExecutableOutcome, ExecutableRequest, GraphRequest, to_graph_bytes,
    with_graph_slices, write_executable,
};

use crate::native_libs::{self, NativeLibraryMember, NativeLibrarySet};

bun_core::declare_scope!(StandaloneModuleGraph, hidden);

// `bun_webcore::Blob` lives in a higher tier and `cached_blob` is only ever
// set from `bun_runtime`, so it is modeled as an opaque erased pointer here.
bun_opaque::opaque_handle! {
    /// Opaque stand-in for `bun_webcore::Blob`. Only stored as `NonNull<Blob>`.
    pub struct Blob;
}

pub struct StandaloneModuleGraph {
    /// Raw view over the serialized graph (`[0, offsets.byte_count)`). Stored as a
    /// raw fat pointer — NOT `&'static [u8]` — because `byte_count` covers the
    /// bytecode subranges that JSC mutates in place via
    /// `File.bytecode`. Holding a `&'static [u8]` over those bytes would freeze
    /// them under Stacked/Tree Borrows and make the later foreign write UB.
    pub bytes: *const [u8],
    pub files: StringArrayHashMap<File>,
    /// Directory prefixes derived from `files` keys (no trailing `/`, always posix-separated).
    pub dirs: StringArrayHashMap<()>,
    pub entry_point_id: u32,
    pub compile_exec_argv: &'static [u8],
    pub flags: Flags,
    /// InternalModuleRegistry id → its bytecode inside `bytes` (JSC reads it in place; see `File::bytecode`).
    /// The `u32`: where the module's cache entry starts in those bytes (a linked payload, see `linked_bytecode_payload`).
    pub builtin_bytecode: Vec<(u32, *mut [u8], u32)>,
    /// The one shared bytecode string table (`JSC::EncoderStringTable::serialize`) every chunk's payload references by ordinal; installed on the VM's `DecoderStringTable` at startup.
    pub bytecode_string_table: &'static [u8],
    /// Built with a payload order file: the one payload every `File::bytecode` is (`JSC::BytecodeLinkEncoder`) and where
    /// each of its regions ends; `None` when each file has a payload of its own.
    pub linked_bytecode_payload: Option<(*mut [u8], [u32; LINKED_BYTECODE_REGION_COUNT])>,
    /// The slot table every module's `module_info` body indexes (`ModuleInfoSlotTable`); empty when there is none.
    pub module_info_string_table: &'static [u8],
    /// The pre-resolved ES module graph JSC's loader consumes (`JSC::PrelinkedModuleGraph`, built by
    /// `bun_bundler::prelinked_module_graph`); empty when there is none. 128-byte aligned in the mapped section.
    pub prelinked_module_graph: &'static [u8],
    /// Graph module index → index into `files` (table order).
    pub prelinked_module_files: Vec<u32>,
    /// The first `startup_module_count` of `files` (table order = load order) are the entry
    /// point's static import closure, i.e. what loads before the first `import()`.
    pub startup_module_count: u32,
    pub runtime_options: RuntimeOptions,
    pub compiled_program: Option<CompiledProgram>,
    pub(crate) sources_on_disk: bun_threading::Guarded<StringArrayHashMap<Option<Box<[u8]>>>>,
    /// Every embedded shared library (`Flags::HAS_NATIVE_LIBRARY_SET`); empty when the
    /// executable carries none, or was built before the record existed.
    pub native_library_set: NativeLibrarySet,
}

/// Runtime defaults chosen at build time (`Flags::HAS_RUNTIME_OPTIONS` record: `u32 flags`, `u32 value`).
#[derive(Clone, Copy)]
pub struct RuntimeOptions {
    /// `compile.jitPolicy`: JSC tier-up threshold scale the main VM starts with (`Bun.unsafe.setJITPolicy`); 1 = normal.
    pub jit_policy: f32,
}

impl RuntimeOptions {
    /// value = `jit_policy` as `f32` bits. Bit 0 belonged to an older record layout and is ignored.
    const HAS_JIT_POLICY: u32 = 1 << 1;
}

impl Default for RuntimeOptions {
    fn default() -> Self {
        Self { jit_policy: 1.0 }
    }
}

// Rust cannot const-concat with a runtime enum branch nor across a `const fn`
// boundary, so the two call-site combinations are materialized directly with
// `const_format::concatcp!`.
#[cfg(windows)]
pub const BASE_PUBLIC_PATH: &str = "B:/~BUN/";
#[cfg(not(windows))]
pub const BASE_PUBLIC_PATH: &str = "/$bunfs/";

#[cfg(windows)]
pub const BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX: &str = const_format::concatcp!("B:/~BUN/", "root/");
#[cfg(not(windows))]
pub const BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX: &str = const_format::concatcp!("/$bunfs/", "root/");

static INSTANCE: bun_core::Once<StandaloneModuleGraph> = bun_core::Once::new();

impl StandaloneModuleGraph {
    pub fn get_ref() -> Option<&'static StandaloneModuleGraph> {
        INSTANCE.get()
    }
}

pub fn apply_standalone_runtime_flags(
    b: &mut bun_bundler::Transpiler,
    graph: &StandaloneModuleGraph,
) {
    use bun_options_types::schema::api::DotEnvBehavior;
    let disable_env = graph.flags.contains(Flags::DISABLE_DEFAULT_ENV_FILES);
    b.options.env.disable_default_env_files = disable_env;
    // `disable` also drops `--env-file`, and inlines `NODE_ENV` into code from disk.
    b.options.env.behavior = if disable_env && graph.compiled_program.is_none() {
        DotEnvBehavior::disable
    } else {
        DotEnvBehavior::LoadAllWithoutInlining
    };

    b.resolver.opts.load_tsconfig_json = !graph.flags.contains(Flags::DISABLE_AUTOLOAD_TSCONFIG);
    b.resolver.opts.load_package_json = !graph.flags.contains(Flags::DISABLE_AUTOLOAD_PACKAGE_JSON);
}

/// [`BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX`] of `target`.
pub fn target_base_public_path(target: bun_core::Environment::OperatingSystem) -> &'static [u8] {
    match target {
        bun_core::Environment::OperatingSystem::Windows => b"B:/~BUN/root/",
        _ => b"/$bunfs/root/",
    }
}

impl StandaloneModuleGraph {
    // by normalized file path
    pub fn find(&self, name: &[u8]) -> Option<&File> {
        if !is_bun_standalone_file_path(name) {
            return None;
        }
        self.find_file_assume_standalone_path(name)
    }

    pub(crate) fn lookup_file(&self, name: &[u8]) -> Option<&File> {
        #[cfg(windows)]
        let mut buf = path::Path::new();
        #[cfg(windows)]
        let name = normalize_file_key(name, &mut buf);
        self.files
            .get(name)
            .or_else(|| self.files.get(&self.root_asset_key(name)?))
            .or_else(|| self.files.get(&self.key_of_file_above_root(name)?))
    }

    pub fn find_ref(&self, name: &[u8]) -> Option<&File> {
        // What the program has written is on the disk: `find_written_file`.
        if compiled_program::find_written_file(name).is_some() {
            return None;
        }
        self.find_embedded_file(name)
    }

    /// `find_ref`, also for a file that was written on the disk.
    fn find_embedded_file(&self, name: &[u8]) -> Option<&File> {
        if !is_bun_standalone_file_path(name) {
            return self.find_at_source_path(name);
        }
        self.lookup_file(name)
            .filter(|file| !compiled_program::is_removed_by_program(file.name))
            .filter(|file| !self.has_file_vanished(file.name))
    }

    /// What a program reads as data: not the file of a compiled entry point, which is in the graph for its name alone.
    pub fn find_data(&self, name: &[u8]) -> Option<&File> {
        self.find_ref(name)
            .filter(|file| !self.is_file_of_compiled_entry_point(file))
    }

    /// What a program loads as a library. What the program itself has written is on the disk: `find_written_code`. What another process has written there is not trusted, so the embedded file is loaded.
    pub fn find_library(&self, name: &[u8]) -> Option<&File> {
        if compiled_program::find_written_code(name).is_some() {
            return None;
        }
        self.find_embedded_file(name)
            .filter(|file| !self.is_file_of_compiled_entry_point(file))
    }

    /// `find_ref`, as the file's position in `files` (the index `NativeLibraryMember` uses).
    pub fn find_index(&self, name: &[u8]) -> Option<usize> {
        if !is_bun_standalone_file_path(name) {
            return None;
        }
        #[cfg(windows)]
        {
            let mut buf = path::Path::new();
            return self.files.get_index(normalize_file_key(name, &mut buf));
        }
        #[cfg(not(windows))]
        self.files.get_index(name)
    }

    pub fn contains_file(&self, name: &[u8]) -> bool {
        self.find_ref(name).is_some()
    }

    pub fn stat(&self, name: &[u8]) -> Option<Stat> {
        if let Some(file) = self.find_ref(name) {
            let mut stat = file.stat();
            self.fill_stat_for_file_system_alone(file.name, &mut stat);
            return Some(stat);
        }
        let mut buffer = path::Path::new();
        let key = self.directory_key(name, &mut buffer)?;
        let mut stat = dir_stat();
        self.fill_stat_for_file_system_alone(key, &mut stat);
        Some(stat)
    }

    pub(crate) fn normalize_dir_path<'a>(name: &'a [u8], buf: &'a mut path::Path) -> &'a [u8] {
        #[cfg(windows)]
        let name = normalize_file_key(name, buf);
        #[cfg(not(windows))]
        let _ = buf;
        strings::trim_right(name, b"/")
    }

    pub fn find_dir(&self, name: &[u8]) -> bool {
        let mut buf = path::Path::new();
        self.directory_key(name, &mut buf).is_some()
    }

    /// Directory `name`'s stored key (posix-separated, no trailing `/`), or
    /// the errno an `open(O_DIRECTORY)` of it would produce.
    pub fn dir_key(&self, name: &[u8]) -> Result<&[u8], E> {
        let mut buf = path::Path::new();
        if let Some(key) = self.directory_key(name, &mut buf) {
            if let Some((shared, _)) = self.find_folders_named_alike(name, key) {
                return Ok(keep_key_of_directory_with_code_alone(&shared));
            }
            return Ok(match self.dirs.get_index(key) {
                Some(index) => &self.dirs.keys()[index],
                None => keep_key_of_directory_with_code_alone(key),
            });
        }
        let name = Self::normalize_dir_path(name, &mut buf);
        Err(if self.find_ref(name).is_some() {
            E::ENOTDIR
        } else {
            E::ENOENT
        })
    }

    /// `(entry, kind)`; `entry` is the basename, or the `name`-relative path when `recursive`.
    pub fn readdir(
        &self,
        name: &[u8],
        recursive: bool,
    ) -> Option<Vec<(Box<[u8]>, SourcePathKind)>> {
        let mut buf = path::Path::new();
        let found = self.directory_key(name, &mut buf)?;
        let mut listed = self.list_folder(found, recursive);
        let others = self.find_folders_named_alike(name, found);
        let (shared, folders) = others.unwrap_or_default();
        for folder in &folders {
            let more = self.list_folder(folder, recursive);
            let is_new = |entry: &(Box<[u8]>, SourcePathKind)| {
                let below = |folder: &[u8]| [folder, b"/", &entry.0[..]].concat();
                !listed.iter().any(|it| it.0 == entry.0)
                    && self.is_named_at_root(&below(&shared), &below(folder))
            };
            let more: Vec<_> = more.into_iter().filter(is_new).collect();
            listed.extend(more);
        }
        for entry in self.list_assets_named_at_root(found, recursive) {
            if !listed.iter().any(|it| it.0 == entry.0) {
                listed.push(entry);
            }
        }
        if !is_bun_standalone_file_path(name) {
            let name = path::without_trailing_sep(name);
            listed.retain(|(below, kind)| {
                self.holds_at_source_path(&[name, b"/", below].concat(), *kind)
            });
        }
        Some(listed)
    }

    /// Whoever walks a folder holds its path for as long as the process lives.
    pub fn keep_folder_path(path: &[u8]) -> &'static [u8] {
        keep_key_of_directory_with_code_alone(path::without_trailing_sep(path))
    }

    pub(crate) fn list_folder(
        &self,
        name: &[u8],
        recursive: bool,
    ) -> Vec<(Box<[u8]>, SourcePathKind)> {
        let mut prefix: Vec<u8> = Vec::with_capacity(name.len() + 1);
        prefix.extend_from_slice(name);
        prefix.push(b'/');

        let mut seen: StringArrayHashMap<SourcePathKind> = StringArrayHashMap::new();
        let mut push = |key: &[u8], kind: SourcePathKind| {
            if key.len() <= prefix.len() || !key.starts_with(&prefix) {
                return;
            }
            let rel = &key[prefix.len()..];
            if recursive {
                seen.put(rel, kind);
            } else if let Some(sep) = strings::index_of_char(rel, b'/') {
                seen.put(&rel[..sep as usize], SourcePathKind::Directory);
            } else {
                seen.put(rel, kind);
            }
        };
        // An entry point that was compiled ahead of time is listed below, under the name of its source, and so is an embedded copy of that source, which has a later record with the same module.
        let is_listed_below = |index: usize, key: &[u8]| {
            let found = self.compiled_program.as_ref().and_then(|program| {
                let index = u32::try_from(index).ok()?;
                Some((program, program.entry_point_by_file_index(index)?))
            });
            found.is_some_and(|(program, entry_point)| {
                // An asset, or a file that is imported as one, may have the name of an entry point's empty file.
                // The file of an entry point differs from its module in the extension alone, wherever it stands among the files.
                let has_name_of_module = || {
                    let stem = |name: &'_ [u8]| name.len() - path::extension(name).len();
                    let module = entry_point.module_path;
                    compare_source_paths(&key[..stem(key)], &module[..stem(module)]).is_eq()
                };
                let has_earlier_record = || {
                    program.entry_points.iter().any(|other| {
                        other.file_index < entry_point.file_index
                            && other.module_id == entry_point.module_id
                    })
                };
                let is_copy = || !has_name_of_module() && has_earlier_record();
                self.find_file_record(key).is_none()
                    && (self.files.values()[index].loader.is_javascript_like() || is_copy())
            })
        };
        for (index, key) in self.files.keys().iter().enumerate() {
            let is_removed = || {
                compiled_program::is_removed_by_program(key)
                    && compiled_program::find_written_file(key).is_none()
            };
            if !is_listed_below(index, key) && !is_removed() && !self.has_file_vanished(key) {
                push(key, SourcePathKind::File);
            }
        }
        for key in self.dirs.keys() {
            if key.starts_with(name)
                && !compiled_program::is_removed_by_program(key)
                && !self.has_folder_vanished(key)
            {
                push(key, SourcePathKind::Directory);
            }
        }
        let mut push_with_folders = |key: &[u8]| {
            let mut end = prefix.len();
            while recursive
                && key.starts_with(&prefix)
                && let Some(length) = strings::index_of_char(&key[end..], b'/')
            {
                end += length as usize;
                push(&key[..end], SourcePathKind::Directory);
                end += 1;
            }
            push(key, SourcePathKind::File);
        };
        compiled_program::for_each_written_file(name, &mut push_with_folders);
        if let Some(program) = &self.compiled_program {
            let mut source_path: Vec<u8> = Vec::new();
            for entry_point in program.entry_points_in_directory(name) {
                source_path.clear();
                source_path.extend_from_slice(entry_point.source_path);
                path::to_portable_in_place::<u8>(&mut source_path);
                push(&source_path, SourcePathKind::File);
            }
            program.for_each_module_below(name, &mut |path| {
                let mut end = prefix.len();
                while recursive && let Some(length) = strings::index_of_char(&path[end..], b'/') {
                    end += length as usize;
                    push(&path[..end], SourcePathKind::Directory);
                    end += 1;
                }
                push(path, SourcePathKind::File);
                true
            });
        }

        let mut out: Vec<(Box<[u8]>, SourcePathKind)> = Vec::with_capacity(seen.count());
        for (k, v) in seen.iter() {
            out.push((Box::<[u8]>::from(&k[..]), *v));
        }
        out
    }

    fn find_file_assume_standalone_path(&self, name: &[u8]) -> Option<&File> {
        #[cfg(windows)]
        let mut buf = path::Path::new();
        #[cfg(windows)]
        let name = normalize_file_key(name, &mut buf);
        if self.compiled_program.is_none() || self.files.contains_key(name) {
            return self.files.get(name);
        }
        let key = self
            .root_asset_key(name)
            .or_else(|| self.key_of_file_above_root(name))?;
        self.files.get(&key)
    }
}

/// A directory that holds nothing but compiled files has no key in the graph. Whoever opens one holds its key for as long as the process lives, so each is copied once.
fn keep_key_of_directory_with_code_alone(key: &[u8]) -> &'static [u8] {
    static KEPT: bun_threading::Guarded<std::collections::BTreeSet<&'static [u8]>> =
        bun_threading::Guarded::new(std::collections::BTreeSet::new());
    let mut kept = KEPT.lock();
    if let Some(&key) = kept.get(key) {
        return key;
    }
    let key: &'static [u8] = Box::leak(Box::from(key));
    kept.insert(key);
    key
}

#[cfg(windows)]
pub(crate) fn normalize_file_key<'a>(name: &[u8], key: &'a mut path::Path) -> &'a [u8] {
    *key = path::Path::from(path::without_nt_prefix(name)).into_portable();
    let length = normalize_windows_key(key.as_mut_slice());
    &key[..length]
}

/// Keys have an uppercase drive letter and no trailing separator. Returns the new length.
#[cfg(any(windows, test))]
pub(crate) fn normalize_windows_key(key: &mut [u8]) -> usize {
    if let [drive, b':', ..] = key {
        drive.make_ascii_uppercase();
    }
    let mut length = key.len();
    while length > 3 && key[length - 1] == b'/' {
        length -= 1;
    }
    length
}

// SAFETY: the graph is the process-global INSTANCE singleton (set once at
// startup, never freed) shared by the main VM, Workers and resolver threads.
// The raw pointers in `File` point into the immortal section; `cached_blob`
// and `wtf_string` are `OnceLock`s of VM-independent state (shared string impls); `sourcemap` is mutated only under
// its lock.
unsafe impl Send for StandaloneModuleGraph {}
// SAFETY: see `Send` impl.
unsafe impl Sync for StandaloneModuleGraph {}

/// A module of the executable together with its ahead-of-time bytecode.
pub struct BytecodeModule {
    pub source: BunString,
    /// The path the bytecode is keyed on.
    pub origin_path: &'static [u8],
    pub goal: Goal,
    /// The payload the module's cache entry is in, and where in it.
    pub bytecode: *mut [u8],
    pub bytecode_entry_offset: u32,
}

impl StandaloneModuleGraph {
    /// Whether the file at `name` is an ES module whose record needs no parsing: it has a `module_info` body or is in the pre-resolved graph.
    pub fn has_module_info(&self, name: &[u8]) -> bool {
        self.find_ref(name)
            .is_some_and(|file| !file.module_info.is_empty() || file.prelinked_index != u32::MAX)
    }
    /// The pre-resolved ES module graph and the slot table its names index; both empty when the executable has no graph.
    pub fn prelinked_module_graph(&self) -> (&'static [u8], &'static [u8]) {
        (self.prelinked_module_graph, self.module_info_string_table)
    }
    /// The graph module index of the embedded file at `name`, or `u32::MAX`.
    pub fn prelinked_module_index(&self, name: &[u8]) -> u32 {
        if self.prelinked_module_graph.is_empty() {
            return u32::MAX;
        }
        self.find_ref(name)
            .map_or(u32::MAX, |file| file.prelinked_index)
    }
    /// The canonical embedded name (module key) of graph module `index`.
    pub fn prelinked_module_name(&self, index: u32) -> Option<&'static [u8]> {
        let &file = self.prelinked_module_files.get(index as usize)?;
        self.files.values().get(file as usize).map(|file| file.name)
    }
    /// Every internal module that has bytecode: `(id, payload, entry offset)`.
    pub fn for_each_builtin_bytecode(&self, each: &mut dyn FnMut(u32, *mut [u8], u32)) {
        for &(id, bytes, entry_offset) in &self.builtin_bytecode {
            each(id, bytes, entry_offset);
        }
    }
    /// Bytes the VM reads to load the module graph: bytecode (or source), module records and the string table, not source maps or assets.
    pub fn module_graph_load_bytes(&self) -> usize {
        let modules: usize = self
            .files
            .values()
            .iter()
            .filter(|f| f.loader.is_javascript_like() || !f.bytecode.is_empty())
            .map(|f| {
                (if f.bytecode.is_empty() {
                    f.contents().len()
                } else if self.linked_bytecode_payload.is_some() {
                    0 // every file has the same payload: counted once below
                } else {
                    f.bytecode.len()
                }) + f.module_info.len()
            })
            .sum();
        let linked_payload = self
            .linked_bytecode_payload
            .map_or(0, |(payload, _)| payload.len());
        let builtins: usize = self
            .builtin_bytecode
            .iter()
            // (In a linked payload they are part of what is counted once below.)
            .filter(|_| self.linked_bytecode_payload.is_none())
            .map(|&(_, bytes, _)| bytes.len())
            .sum();
        modules + linked_payload + builtins + self.bytecode_string_table.len()
    }
    /// The path of every file, and the path every module's bytecode is keyed on.
    pub fn for_each_path(&self, each: &mut dyn FnMut(&'static [u8])) {
        for file in self.files.values() {
            each(file.name);
            if !file.bytecode_origin_path.is_empty() {
                each(file.bytecode_origin_path);
            }
        }
    }
    /// Every module that has bytecode (`BUN_BYTECODE_ORDER_OUT`, `BUN_BYTECODE_DIGEST_OUT`).
    pub fn for_each_bytecode_module(&self, each: &mut dyn FnMut(BytecodeModule)) {
        for file in self
            .files
            .values()
            .iter()
            .filter(|f| !f.bytecode.is_empty())
        {
            each(BytecodeModule {
                source: file.to_wtf_string(),
                origin_path: file.bytecode_origin_path,
                goal: match file.module_format {
                    ModuleFormat::Cjs => Goal::Script,
                    ModuleFormat::None | ModuleFormat::Esm => Goal::Module,
                },
                bytecode: file.bytecode,
                bytecode_entry_offset: file.bytecode_entry_offset,
            });
        }
    }
}

/// This crate depends on `bun_resolver`, so the resolver stores the graph as a `&'static` trait object.
impl bun_resolver::StandaloneModuleGraph for StandaloneModuleGraph {
    fn find_assume_standalone_path(&self, name: &[u8]) -> Option<&'static [u8]> {
        self.lookup_file(name).map(|file| file.name)
    }

    fn base_public_path_with_default_suffix(&self) -> &'static [u8] {
        BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX.as_bytes()
    }

    fn compiled_program(&self) -> Option<&CompiledProgram> {
        self.compiled_program.as_ref()
    }
    fn compiled_entry_point(&self, name: &[u8]) -> Option<&CompiledEntryPoint> {
        self.entry_point_by_name(name)
    }
    fn file_at_source_path(&self, path: &[u8]) -> Option<&'static [u8]> {
        self.find_at_source_path(path).map(|file| file.name)
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
pub(crate) struct CompiledModuleGraphFile {
    pub name: StringPointer,
    pub contents: StringPointer,
    pub sourcemap: StringPointer,
    pub bytecode: StringPointer,
    pub module_info: StringPointer,
    /// The file path used when generating bytecode (e.g., "B:/~BUN/root/app.js").
    /// Must match exactly at runtime for bytecode cache hits.
    pub bytecode_origin_path: StringPointer,
    pub encoding: Encoding,
    pub loader: Loader,
    pub module_format: ModuleFormat,
    pub side: FileSide,
}
bun_core::impl_no_uninit!(CompiledModuleGraphFile);

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub enum FileSide {
    #[default]
    Server = 0,
    Client = 1,
}

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub enum Encoding {
    Binary = 0,
    #[default]
    Latin1 = 1,
    /// Little-endian UTF-16 code units at an even section offset. Reuses the
    /// value of the never-written `Utf8` variant so an older runtime reads it
    /// through its plain-copy arm, not as an invalid discriminant.
    Utf16 = 2,
}

#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub enum ModuleFormat {
    #[default]
    None = 0,
    Esm = 1,
    Cjs = 2,
}

#[cfg(target_os = "macos")]
mod macho {
    // Declared inline rather than in a dedicated `*_sys` crate: this crate is
    // the symbol's only consumer.
    unsafe extern "C" {
        pub(super) safe fn Bun__getStandaloneModuleGraphMachoLength() -> *mut u64; // possibly unaligned
    }

    /// Returns `(base, len)` for the embedded `__BUN` section data. Kept as a
    /// raw `*mut u8` so the FFI write-provenance is preserved end-to-end —
    /// collapsing to `&[u8]` here would freeze it to read-only and make the
    /// later `from_bytes` writable subslices UB under Stacked Borrows.
    pub(super) fn get_data() -> Option<(*mut u8, usize)> {
        let length_ptr = Bun__getStandaloneModuleGraphMachoLength();
        if length_ptr.is_null() {
            return None;
        }
        // SAFETY: pointer is valid if non-null; read unaligned u64.
        let length = unsafe { core::ptr::read_unaligned(length_ptr) };
        if length < 8 {
            return None;
        }
        // BlobHeader has 8 bytes size (u64), so data starts at offset 8.
        let data_offset = core::mem::size_of::<u64>();
        let slice_ptr = length_ptr.cast::<u8>();
        // SAFETY: section data is `length` bytes immediately following the u64 header.
        Some((unsafe { slice_ptr.add(data_offset) }, length as usize))
    }

    unsafe extern "C" {
        /// `<mach-o/getsect.h>`: the named segment's load command in the main executable.
        safe fn getsegbyname(
            segname: bun_core::CStrRef<'_>,
        ) -> Option<&'static bun_sys::macho::segment_command_64>;
        /// `<mach-o/dyld.h>`: the path dyld loaded image `image_index` from.
        fn _dyld_get_image_name(image_index: u32) -> *const core::ffi::c_char;
    }

    /// `F_RDADVISE` on the executable for the file bytes backing `[lo, hi)`: an
    /// asynchronous read into the page cache that returns at once.
    /// (`MADV_WILLNEED` blocks on Darwin until the pages are in, so it is no use
    /// for overlapping I/O with startup.)
    pub(super) fn read_ahead(lo: usize, hi: usize) {
        let Some(segment) = getsegbyname(c"__BUN".into()) else {
            return;
        };
        let slide = bun_sys::c::_dyld_get_image_vmaddr_slide(0) as usize;
        let segment_start = (segment.vmaddr as usize).wrapping_add(slide);
        // A payload with compiled code goes on in segments of its own, in memory as in the file.
        let last = getsegbyname(c"__BUN_DATA".into()).unwrap_or(segment);
        let segment_end = (last.vmaddr as usize)
            .wrapping_add(slide)
            .saturating_add(last.filesize as usize);
        if lo < segment_start || hi > segment_end {
            return;
        }
        // SAFETY: image 0 is the main executable; dyld keeps its NUL-terminated
        // path alive for the life of the process.
        let exe_path = unsafe { bun_core::ZStr::from_c_ptr(_dyld_get_image_name(0)) };
        let Ok(file) = bun_sys::File::open(exe_path, bun_sys::O::RDONLY | bun_sys::O::CLOEXEC, 0)
        else {
            return;
        };
        let advisory = libc::radvisory {
            ra_offset: (lo - segment_start + segment.fileoff as usize) as libc::off_t,
            ra_count: (hi - lo).min(i32::MAX as usize) as core::ffi::c_int,
        };
        // SAFETY: `advisory` is a valid `struct radvisory` for the duration of
        // the call; the fd stays open until `file` drops below.
        let rc = unsafe { libc::fcntl(file.fd().native(), libc::F_RDADVISE, &advisory) };
        bun_core::scoped_log!(
            super::StandaloneModuleGraph,
            "prefetch: F_RDADVISE offset={} count={} rc={}",
            advisory.ra_offset,
            advisory.ra_count,
            rc
        );
    }
}

#[cfg(windows)]
mod pe {
    use bun_exe_format::pe::{
        Bun__getStandaloneModuleGraphPEData, Bun__getStandaloneModuleGraphPELength,
    };

    /// Returns `(base, len)` for the embedded `.bun` PE section data. Kept as a
    /// raw `*mut u8` so the FFI write-provenance is preserved end-to-end —
    /// collapsing to `&[u8]` here would freeze it to read-only and make the
    /// later `from_bytes` writable subslices UB under Stacked Borrows.
    pub(super) fn get_data() -> Option<(*mut u8, usize)> {
        // SAFETY: `from_executable` is the only caller. It runs once, on the main thread at
        // startup, so nothing races the first call.
        let length = unsafe { Bun__getStandaloneModuleGraphPELength() };
        if length == 0 {
            return None;
        }
        // SAFETY: FFI call returning a process-lifetime section pointer (or null).
        let data_ptr = unsafe { Bun__getStandaloneModuleGraphPEData() };
        if data_ptr.is_null() {
            return None;
        }
        // data_ptr points to `length` bytes of section data valid for program lifetime.
        Some((data_ptr, length as usize))
    }
}

#[cfg(any(target_os = "linux", target_os = "android", target_os = "freebsd"))]
mod elf {
    // Declared inline rather than in a dedicated `*_sys` crate: this crate is
    // the symbol's only consumer.
    unsafe extern "C" {
        pub(super) safe fn Bun__getStandaloneModuleGraphELFVaddr() -> *mut u64; // align(1)
    }

    /// Returns `(base, len)` for the embedded ELF segment data. Kept as a raw
    /// `*mut u8` so write-provenance is preserved end-to-end — collapsing to
    /// `&[u8]` here would freeze it to read-only and make the later
    /// `from_bytes` writable subslices UB under Stacked Borrows.
    pub(super) fn get_data() -> Option<(*mut u8, usize)> {
        let vaddr_ptr = Bun__getStandaloneModuleGraphELFVaddr();
        if vaddr_ptr.is_null() {
            return None;
        }
        // SAFETY: read unaligned u64 vaddr.
        let vaddr = unsafe { core::ptr::read_unaligned(vaddr_ptr) };
        if vaddr == 0 {
            return None;
        }
        // BUN_COMPILED.size holds the link-time virtual address of the
        // appended data. For a PIE executable (mandatory on Android) the
        // kernel maps every PT_LOAD at that vaddr plus a load bias, which is
        // `dlpi_addr` of the object containing BUN_COMPILED itself; for
        // non-PIE it is 0.
        // Format at target: [u64 payload_len][payload bytes]
        let load_bias =
            bun_sys::elf::find_loaded_module(vaddr_ptr as usize).map_or(0, |m| m.base_address);
        let target = (vaddr as usize).wrapping_add(load_bias);
        // A corrupt file can contain any vaddr and length, so check both against what is mapped from `target` on.
        let mapped_end = end_of_adjacent_segments(&bun_sys::elf::find_loaded_module(target)?);
        let payload_capacity = (mapped_end - target).checked_sub(8)?;
        exit_if_page_is_past_eof(target);
        // Synthesize a `*mut u8` directly so the provenance carries write
        // permission for the in-place bytecode mutation done by JSC.
        let target = target as *mut u8;
        // SAFETY: at least 8 bytes are mapped at `target`.
        let payload_len =
            u64::from_le_bytes(unsafe { core::ptr::read_unaligned(target.cast::<[u8; 8]>()) });
        if payload_len < 8 || payload_len > payload_capacity as u64 {
            return None;
        }
        // SAFETY: at least `payload_len` bytes are mapped after the 8-byte header.
        let payload = unsafe { target.add(8) };
        // Truncation only removes the end of the file, so if the last page is present, the whole payload is.
        exit_if_page_is_past_eof(payload as usize + payload_len as usize - 1);
        Some((payload, payload_len as usize))
    }

    /// The size of the payload if it holds a program compiled ahead of time, else 0.
    /// Allocates nothing: it is asked before the allocator has started.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    #[unsafe(no_mangle)]
    extern "C" fn Bun__sizeOfPayloadWithCompiledProgram() -> usize {
        use super::{Flags, Offsets, TRAILER};

        // SAFETY: it returns the address of a static.
        let vaddr = unsafe { core::ptr::read_unaligned(Bun__getStandaloneModuleGraphELFVaddr()) };
        // SAFETY: `getauxval` only reads the vector the kernel gave the process.
        let (first_header, header_count) = unsafe {
            (
                libc::getauxval(libc::AT_PHDR) as *const libc::Elf64_Phdr,
                libc::getauxval(libc::AT_PHNUM) as usize,
            )
        };
        if vaddr == 0 || first_header.is_null() {
            return 0;
        }
        // SAFETY: the kernel mapped that many program headers of this executable there.
        let headers = unsafe { core::slice::from_raw_parts(first_header, header_count) };
        let load_bias = headers
            .iter()
            .find(|header| header.p_type == libc::PT_PHDR)
            .map_or(0, |header| {
                (first_header as usize).wrapping_sub(header.p_vaddr as usize)
            });
        let target = (vaddr as usize).wrapping_add(load_bias);
        // `PT_LOAD` headers are in the order of their addresses.
        let mut mapped_end = None;
        for header in headers {
            if header.p_type != bun_sys::elf::PT_LOAD {
                continue;
            }
            let start = load_bias.wrapping_add(header.p_vaddr as usize);
            let end = start + header.p_memsz as usize;
            match mapped_end {
                None if (start..end).contains(&target) => mapped_end = Some(end),
                Some(previous_end) if previous_end == start => mapped_end = Some(end),
                _ => {}
            }
        }
        let Some(capacity) = mapped_end.and_then(|end| (end - target).checked_sub(8)) else {
            return 0;
        };
        // `get_data` reports a truncated executable, at a time when errors can be printed.
        if is_page_past_eof(target) {
            return 0;
        }
        // SAFETY: at least 8 bytes are mapped at `target`.
        let len =
            u64::from_le_bytes(unsafe { core::ptr::read_unaligned(target as *const [u8; 8]) });
        if len > capacity as u64 || (len as usize) < size_of::<Offsets>() + TRAILER.len() {
            return 0;
        }
        let end = target + 8 + len as usize;
        if is_page_past_eof(end - 1) {
            return 0;
        }
        // SAFETY: the payload is mapped up to `end` and is at least as long as both.
        let (offsets, trailer) = unsafe {
            (
                core::ptr::read_unaligned(
                    (end - TRAILER.len() - size_of::<Offsets>()) as *const Offsets,
                ),
                core::slice::from_raw_parts((end - TRAILER.len()) as *const u8, TRAILER.len()),
            )
        };
        if trailer == TRAILER && offsets.flags.contains(Flags::HAS_COMPILED_PROGRAM) {
            len as usize
        } else {
            0
        }
    }

    /// The end of the `PT_LOAD` segments that follow the found one without a gap.
    fn end_of_adjacent_segments(module: &bun_sys::elf::LoadedModule) -> usize {
        // SAFETY: `program_headers` points to `program_header_count` headers of a loaded object.
        let headers = unsafe {
            core::slice::from_raw_parts(module.program_headers, module.program_header_count)
        };
        let mut end = module.segment_end;
        // `PT_LOAD` headers are in the order of their addresses.
        for header in headers {
            if header.p_type == bun_sys::elf::PT_LOAD
                && module.base_address.wrapping_add(header.p_vaddr as usize) == end
            {
                end += header.p_memsz as usize;
            }
        }
        end
    }

    /// Exits with an error if the page at `addr` is past the end of a truncated executable.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn exit_if_page_is_past_eof(addr: usize) {
        if is_page_past_eof(addr) {
            exit_truncated();
        }
    }

    /// Whether the page at `addr` is past the end of a truncated executable.
    ///
    /// Linux maps a `PT_LOAD`'s full `p_filesz` without checking the file's length, so a truncated
    /// executable still starts, and reading a page past the end of the file raises SIGBUS.
    /// `MADV_POPULATE_READ` (Linux 5.14) faults the page in like a read, but fails with `EFAULT`
    /// instead. Any other result, such as `EINVAL` from an older kernel, skips the check.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    fn is_page_past_eof(addr: usize) -> bool {
        let page_size = bun_alloc::page_size();
        let page = (addr & !(page_size - 1)) as *mut core::ffi::c_void;
        // SAFETY: `madvise` validates the range and doesn't read or write through it.
        let rc = unsafe { libc::madvise(page, page_size, libc::MADV_POPULATE_READ) };
        rc != 0 && bun_sys::last_errno() == libc::EFAULT
    }

    /// No-op, because FreeBSD's `execve` rejects a truncated executable.
    #[cfg(target_os = "freebsd")]
    fn exit_if_page_is_past_eof(_: usize) {}

    #[cfg(any(target_os = "linux", target_os = "android"))]
    #[cold]
    #[inline(never)]
    fn exit_truncated() -> ! {
        match bun_core::self_exe_path() {
            Ok(exe) => bun_core::err_generic!(
                "{} is truncated. Part of its embedded program is missing.",
                bun_core::fmt::quote(exe.as_bytes())
            ),
            Err(_) => bun_core::err_generic!(
                "This executable is truncated. Part of its embedded program is missing."
            ),
        }
        bun_core::note!(
            "The download or copy was probably interrupted. Download or install it again."
        );
        bun_core::Global::exit(1);
    }

    /// Whether the pages of `[start, end)` are known to be mapped from a file. A packer such as UPX
    /// unpacks the executable into anonymous memory, which reads as zeros after `MADV_DONTNEED`.
    /// Tries the first page, the last page and one page in every 2 MiB.
    #[cfg(any(target_os = "linux", target_os = "android"))]
    pub(super) fn is_mapped_from_file(start: usize, end: usize) -> bool {
        let page_size = bun_alloc::page_size();
        // Linux 4.14 and later accept `MADV_WIPEONFORK` for private anonymous memory and answer `EINVAL`
        // for a mapped file. Any other error tells nothing.
        let answers_einval = |page: usize| {
            let page = page as *mut core::ffi::c_void;
            // SAFETY: sets a mark on the mapping, and neither reads nor writes through it.
            if unsafe { libc::madvise(page, page_size, libc::MADV_WIPEONFORK) } != 0 {
                return bun_sys::last_errno() == libc::EINVAL;
            }
            // SAFETY: clears the mark again.
            unsafe { libc::madvise(page, page_size, libc::MADV_KEEPONFORK) };
            false
        };
        let Ok(anonymous) = bun_sys::Mmap::new(
            page_size,
            libc::PROT_NONE,
            libc::MAP_PRIVATE | libc::MAP_ANON,
            bun_sys::Fd::from_native(-1),
            0,
        ) else {
            return false;
        };
        // An older kernel and gVisor answer `EINVAL` for anonymous memory too.
        if answers_einval(anonymous.as_ptr().addr()) {
            return every_mapping_has_an_inode(start, end).unwrap_or(false);
        }
        (start..end)
            .step_by(2 << 20)
            .chain([end - page_size])
            .all(answers_einval)
    }

    /// Whether a file is behind every mapping in `[start, end)`. `None` if the list can't be read.
    /// Not `/proc/self/maps`, which can crash QEMU 8.2:
    /// <https://gitlab.com/qemu-project/qemu/-/issues/2170>
    #[cfg(any(target_os = "linux", target_os = "android"))]
    #[cold]
    fn every_mapping_has_an_inode(mut start: usize, end: usize) -> Option<bool> {
        let maps = bun_sys::File::read_from(bun_sys::Fd::cwd(), b"/proc/thread-self/maps").ok()?;
        for line in bun_core::strings::split(&maps, b"\n") {
            // low-high protection offset device inode path
            let mut fields = bun_core::strings::tokenize(line, b" ");
            let mut range = bun_core::strings::split(fields.next()?, b"-")
                .map(|hex| usize::from_str_radix(core::str::from_utf8(hex).ok()?, 16).ok());
            let (low, high) = (range.next()??, range.next()??);
            if high <= start {
                continue;
            }
            if low > start || fields.nth(3)? == b"0" {
                return Some(false);
            }
            if high >= end {
                return Some(true);
            }
            start = high;
        }
        None
    }

    /// `MADV_WILLNEED` over `[lo, hi)`: queues page-cache readahead for the
    /// file bytes backing the mapping and returns once the I/O is submitted.
    /// Issued in 128 KiB pieces because one call reads at most
    /// `max(bdi->io_pages, ra_pages)` (device dependent, 128 KiB on some).
    pub(super) fn read_ahead(lo: usize, hi: usize) {
        const PIECE: usize = 128 * 1024;
        let mut at = lo & !(bun_alloc::page_size() - 1);
        while at < hi {
            let len = PIECE.min(hi - at);
            // SAFETY: `[at, at + len)` lies inside the mapped executable
            // image; `MADV_WILLNEED` neither reads nor writes through it.
            let rc =
                unsafe { libc::madvise(at as *mut core::ffi::c_void, len, libc::MADV_WILLNEED) };
            if rc != 0 {
                bun_core::scoped_log!(
                    super::StandaloneModuleGraph,
                    "prefetch: madvise failed errno={}",
                    bun_sys::last_errno()
                );
                return;
            }
            at += len;
        }
        bun_core::scoped_log!(
            super::StandaloneModuleGraph,
            "prefetch: MADV_WILLNEED {} bytes",
            hi - lo
        );
    }
}

pub struct File {
    pub name: &'static [u8],
    pub loader: Loader,
    body: Body,
    sourcemap: bun_threading::Guarded<LazySourceMap>,
    /// VM-independent `webcore::Blob` template (store, content type, shared name); see
    /// `standalone_graph_jsc::file_blob`.
    pub cached_blob: std::sync::OnceLock<NonNull<Blob>>,
    wtf_string: std::sync::OnceLock<BunString>,
    // BACKREF into the embedded section; JSC mutates the bytecode buffer in place.
    // Built with a payload order file, this is the one payload all files share, and the file's own cache entry
    // starts `bytecode_entry_offset` into it.
    pub bytecode: *mut [u8],
    pub bytecode_entry_offset: u32,
    pub module_info: &'static [u8],
    /// The file path used when generating bytecode (e.g., "B:/~BUN/root/app.js").
    /// Must match exactly at runtime for bytecode cache hits.
    pub bytecode_origin_path: &'static [u8],
    /// `WTF::StringImpl::hash()` of `contents`, computed at build time (0 = not recorded).
    pub source_hash: u32,
    pub module_format: ModuleFormat,
    pub side: FileSide,
    /// This file's module index in `prelinked_module_graph` (`u32::MAX`: not a module of it).
    pub prelinked_index: u32,
}

/// Two variants: the tag fits in the niche of the reference, a third would grow every `File`.
enum Body {
    Bytes {
        contents: &'static ZStr,
        encoding: ByteEncoding,
    },
    Utf16 {
        contents: &'static ZStr,
        utf8: std::sync::OnceLock<Box<[u8]>>,
    },
}

enum ByteEncoding {
    Binary,
    Latin1,
}

impl Body {
    fn new(contents: &'static ZStr, encoding: Encoding) -> Self {
        let encoding = match encoding {
            Encoding::Binary => ByteEncoding::Binary,
            Encoding::Latin1 => ByteEncoding::Latin1,
            Encoding::Utf16 => {
                let utf8 = std::sync::OnceLock::new();
                return Body::Utf16 { contents, utf8 };
            }
        };
        Body::Bytes { contents, encoding }
    }
}

/// `to_bytes` writes UTF-16 at an even offset of a page-aligned section.
fn utf16_units(contents: &'static ZStr) -> &'static [u16] {
    bun_core::cast_slice(contents.as_bytes())
}

impl File {
    /// The bytes in the section.
    pub fn contents(&self) -> &'static [u8] {
        match self.body {
            Body::Bytes { contents, .. } | Body::Utf16 { contents, .. } => contents.as_bytes(),
        }
    }

    /// A text import stored as a string body by `encode_text_module`.
    pub fn is_text_module(&self) -> bool {
        self.loader == Loader::Text
    }

    pub fn appears_in_embedded_files_array(&self) -> bool {
        // A text module's bytes are not the file's UTF-8.
        !self.is_text_module()
            && (self.side == FileSide::Client || !self.loader.is_javascript_like())
    }

    /// `contents` as the file's bytes: the section itself, or a UTF-8 transcode of a UTF-16 body made once.
    pub fn utf8_contents(&self) -> &[u8] {
        match &self.body {
            Body::Bytes { contents, .. } => contents.as_bytes(),
            Body::Utf16 { contents, utf8 } => utf8.get_or_init(|| {
                bun_core::strings::to_utf8_alloc_with_type(utf16_units(contents)).into_boxed_slice()
            }),
        }
    }

    pub fn stat(&self) -> Stat {
        let mut result: Stat = bun_core::ffi::zeroed();
        result.st_size = self.utf8_contents().len() as _;
        result.st_mode = (libc::S_IFREG | 0o644) as _;
        result
    }

    pub fn less_than_by_index(ctx: &[File], lhs_i: u32, rhs_i: u32) -> bool {
        let lhs = &ctx[lhs_i as usize];
        let rhs = &ctx[rhs_i as usize];
        strings::cmp_strings_asc((), lhs.name, rhs.name)
    }

    /// `name` without the `/$bunfs/root/` prefix, as shown to JS (`Blob.name`,
    /// `Bun.embeddedFiles`).
    pub fn display_name(&self) -> &[u8] {
        self.name
            .strip_prefix(BASE_PUBLIC_PATH_WITH_DEFAULT_SUFFIX.as_bytes())
            .unwrap_or(self.name)
    }

    /// One shared impl per process (see `BunString::make_thread_shareable`); Latin-1/UTF-16
    /// are zero-copy externals over the immortal section.
    pub fn to_wtf_string(&self) -> BunString {
        if self.contents().is_empty() {
            return BunString::EMPTY;
        }
        self.wtf_string
            .get_or_init(|| {
                let mut s = match self.body {
                    Body::Bytes {
                        contents,
                        encoding: ByteEncoding::Binary,
                    } => BunString::clone_utf8(contents.as_bytes()),
                    Body::Bytes {
                        contents,
                        encoding: ByteEncoding::Latin1,
                    } => {
                        if self.source_hash != 0 {
                            return BunString::create_static_external_latin1_with_hash(
                                contents.as_bytes(),
                                self.source_hash,
                            );
                        }
                        BunString::create_static_external(contents.as_bytes())
                    }
                    Body::Utf16 { contents, .. } => {
                        let units = utf16_units(contents);
                        if self.source_hash != 0 {
                            return BunString::create_static_external_utf16_with_hash(
                                units,
                                self.source_hash,
                            );
                        }
                        BunString::create_static_external_utf16(units)
                    }
                };
                s.make_thread_shareable();
                s
            })
            .clone()
    }
}

pub(crate) fn dir_stat() -> Stat {
    let mut result: Stat = bun_core::ffi::zeroed();
    result.st_mode = (libc::S_IFDIR | 0o755) as _;
    result
}

enum LazySourceMap {
    Serialized(SerializedSourceMap),
    /// `None`: the file has no source map, or it is damaged.
    Parsed(Option<Arc<SourceMap::ParsedSourceMap>>),
}

impl File {
    pub fn load_sourcemap(&self) -> Option<Arc<SourceMap::ParsedSourceMap>> {
        let mut sourcemap = self.sourcemap.lock();

        match &*sourcemap {
            LazySourceMap::Parsed(map) => map.clone(),
            LazySourceMap::Serialized(serialized) => {
                let Some(parts) = serialized.parts().filter(|parts| {
                    SourceMap::InternalSourceMap::new(parts.mapping_blob).is_some()
                }) else {
                    *sourcemap = LazySourceMap::Parsed(None);
                    return None;
                };
                let mut stored =
                    SourceMap::ParsedSourceMap::from_internal(parts.mapping_blob.into());

                // PERF: `external_source_names` owns its names so we
                // copy the section bytes. Could switch
                // the field to `Vec<&'static [u8]>` for the standalone path.
                let file_names: Box<[Box<[u8]>]> = (parts.file_names.iter())
                    .map(|name| Box::from(serialized.get(name.get()).unwrap_or_default()))
                    .collect();
                let decompressed_contents_slice: Vec<std::sync::OnceLock<Vec<u8>>> =
                    std::iter::repeat_with(std::sync::OnceLock::new)
                        .take(file_names.len())
                        .collect();

                let data = Box::new(SourceMap::SerializedSourceMap::Loaded {
                    map: *serialized,
                    compressed_files: parts.compressed_files,
                    decompressed_files: decompressed_contents_slice.into_boxed_slice(),
                });

                stored.external_source_names = file_names;
                // Never freed, like the graph that holds `stored`.
                stored.standalone_module_graph = Some(Box::leak(data));

                let parsed = Arc::new(stored);
                // The Arc clone held in self keeps the parsed map alive.
                *sourcemap = LazySourceMap::Parsed(Some(Arc::clone(&parsed)));
                Some(parsed)
            }
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub(crate) struct Offsets {
    pub byte_count: usize,
    pub modules_ptr: StringPointer,
    pub entry_point_id: u32,
    pub compile_exec_argv_ptr: StringPointer,
    pub flags: Flags,
}
bun_core::impl_pod!(Offsets);

// Outside `bitflags!`, whose own struct holds an associated type that `impl_pod!` cannot see through.
#[repr(transparent)]
#[derive(Clone, Copy, Default)]
pub struct Flags(u32);

bitflags::bitflags! {
    impl Flags: u32 {
        const DISABLE_DEFAULT_ENV_FILES     = 1 << 0;
        const DISABLE_AUTOLOAD_BUNFIG       = 1 << 1;
        const DISABLE_AUTOLOAD_TSCONFIG     = 1 << 2;
        const DISABLE_AUTOLOAD_PACKAGE_JSON = 1 << 3;
        /// Every file's `contents` lies in one run that no bytecode, module
        /// info, name, or source map region overlaps (see `to_bytes`).
        const SOURCE_TEXT_CONTIGUOUS        = 1 << 4;
        /// A `[u32; modules]` of each file's WTF string hash (0 = none) follows
        /// the module table, so loading a module from bytecode never has to
        /// hash — i.e. page in — its source text.
        const HAS_SOURCE_HASHES             = 1 << 5;
        /// After the source hashes: `u32 count`, then `count` × `{ u32 id, StringPointer bytes }` — ahead-of-time
        /// bytecode for internal modules (InternalModuleRegistry ids), read by InternalModuleRegistry::generateModule.
        const HAS_BUILTIN_BYTECODE          = 1 << 6;
        /// After the builtin-bytecode table: one `StringPointer` to the shared bytecode string table (`JSC::EncoderStringTable::serialize`), which every chunk's payload references by ordinal.
        const HAS_BYTECODE_STRING_TABLE     = 1 << 7;
        /// After the string-table pointer: `u32` count of leading modules (in table order) that make up the
        /// entry point's static import closure, i.e. load before the first `import()`; `prefetch_startup_pages` reads ahead what they need.
        const HAS_STARTUP_MODULE_COUNT      = 1 << 8;
        /// After the startup module count: one `StringPointer` to the string table every module's `module_info`
        /// body indexes.
        const HAS_MODULE_INFO_STRING_TABLE  = 1 << 9;
        /// Built with `--compile --bytecode --target=<a different os/arch/libc than the bun that built it>`: the embedded
        /// bytecode was written by another platform's JavaScriptCore. Reported with crash reports.
        const CROSS_COMPILED_BYTECODE       = 1 << 10;
        /// After the module-info string table pointer: `StringPointer` to the pre-resolved module graph blob
        /// (`JSC::PrelinkedModuleGraph` layout), then `u32 count` and `count` × `u32` file-table index per graph module.
        const HAS_PRELINKED_MODULE_GRAPH    = 1 << 11;
        /// After the prelinked-graph record: `u32 flags`, `u32 value` (`RuntimeOptions`). Absent = defaults.
        const HAS_RUNTIME_OPTIONS           = 1 << 12;
        /// After the runtime options: `StringPointer` to the one bytecode payload of all modules
        /// (`JSC::BytecodeLinkEncoder`, built with a payload order file), then where each of its
        /// `bytecode_order::REGION_COUNT` regions ends (`u32` each; the first two regions are what the recorded run
        /// read). A module's `bytecode` then runs from its cache entry to the end of that payload.
        const HAS_LINKED_BYTECODE_PAYLOAD   = 1 << 13;
        /// After the linked-payload record: the record of the program compiled ahead of time (`compiled_program.rs`).
        const HAS_COMPILED_PROGRAM          = 1 << 14;
        /// After the compiled-program record: `u64 set_hash`, `u32 count`, then `count` x `{ u32 file_index,
        /// u32 alias_index }` (`NativeLibrarySet`): every embedded shared library, so the runtime can mirror
        /// the set to disk before `dlopen` without hashing it first.
        const HAS_NATIVE_LIBRARY_SET        = 1 << 15;
        // _padding: u16
    }
}

const TRAILER: &[u8] = b"\n---- Bun! ----\n";

/// `Flags::HAS_NATIVE_LIBRARY_SET` record: `u64 set_hash`, `u32 count`, then the members.
const NATIVE_LIBRARY_SET_HEADER: usize = size_of::<u64>() + size_of::<u32>();
/// One member: `u32 file_index`, `u32 alias_index`.
const NATIVE_LIBRARY_MEMBER_SIZE: usize = 2 * size_of::<u32>();

unsafe extern "C" {
    fn Bun__WTFStringHashLatin1(ptr: *const u8, len: usize) -> u32;
    fn Bun__WTFStringHashUTF16(ptr: *const u16, len: usize) -> u32;
}
/// `WTF::StringImpl::hash()` for an 8-bit string with these bytes.
fn wtf_latin1_string_hash(bytes: &[u8]) -> u32 {
    // SAFETY: reads `len` bytes from `ptr`; pure function.
    unsafe { Bun__WTFStringHashLatin1(bytes.as_ptr(), bytes.len()) }
}

impl StandaloneModuleGraph {
    pub(crate) fn from_bytes(
        raw_ptr: *mut u8,
        raw_len: usize,
        offsets: Offsets,
        payload_file: Option<ImageFile>,
    ) -> crate::Result<StandaloneModuleGraph> {
        if raw_len == 0 {
            return Ok(StandaloneModuleGraph {
                bytes: core::ptr::slice_from_raw_parts(NonNull::<u8>::dangling().as_ptr(), 0),
                files: StringArrayHashMap::new(),
                dirs: StringArrayHashMap::new(),
                entry_point_id: 0,
                compile_exec_argv: b"",
                flags: Flags::default(),
                builtin_bytecode: Vec::new(),
                bytecode_string_table: &[],
                linked_bytecode_payload: None,
                module_info_string_table: &[],
                prelinked_module_graph: &[],
                prelinked_module_files: Vec::new(),
                startup_module_count: 0,
                runtime_options: RuntimeOptions::default(),
                compiled_program: None,
                sources_on_disk: bun_threading::Guarded::default(),
                native_library_set: NativeLibrarySet::default(),
            });
        }

        // This function hands out read-only subslices
        // (name/contents/sourcemap/module_info) AND writable subslices (bytecode, which JSC
        // mutates in place) into the same allocation. We must not derive the writable
        // ones from a `&[u8]` reborrow (writing through const-derived provenance is UB), and we
        // must not hold a long-lived `&[u8]` that *spans* a writable subrange (a foreign write
        // would invalidate it under Stacked/Tree Borrows). Keep `(raw_ptr, raw_len)` raw and
        // derive every read-only `&'static [u8]` per-call over its own disjoint subrange only;
        // the bytecode regions never have a shared reference formed over them.
        let raw_const: *const u8 = raw_ptr;

        // SAFETY: modules metadata blob is a read-only subrange of `[0, raw_len)` disjoint
        // from bytecode/module_info, serialized by `to_bytes`.
        let modules_list_bytes = unsafe { slice_to(raw_const, raw_len, offsets.modules_ptr) };
        // Note: the modules blob sits at an arbitrary byte offset in the section, and
        // `&[CompiledModuleGraphFile]` would require natural alignment (StringPointer's u32 fields
        // → 4-byte). We instead iterate by index and `read_unaligned` each fixed-size record into a
        // local (`CompiledModuleGraphFile` is `Copy`/POD), so no `&T` ever points at unaligned memory.
        let modules_list_count = modules_list_bytes.len() / size_of::<CompiledModuleGraphFile>();
        let modules_list_base = modules_list_bytes.as_ptr();

        let read_u32 = |at: usize| -> u32 {
            debug_assert!(at + 4 <= raw_len);
            // SAFETY: callers pass offsets of records `to_bytes` wrote inside `[0, raw_len)`; unaligned-safe read.
            unsafe { core::ptr::read_unaligned(raw_const.add(at).cast::<u32>()) }
        };

        // The optional records `to_bytes` chains directly after the module table, in `Flags` bit order.
        let mut record_at =
            offsets.modules_ptr.offset as usize + offsets.modules_ptr.length as usize;

        let source_hashes: Option<&[u8]> = if offsets.flags.contains(Flags::HAS_SOURCE_HASHES) {
            let length = modules_list_count * size_of::<u32>();
            // SAFETY: written by `to_bytes` directly after the module table; read-only subrange.
            let hashes = unsafe {
                slice_to(
                    raw_const,
                    raw_len,
                    StringPointer {
                        offset: record_at as u32,
                        length: length as u32,
                    },
                )
            };
            record_at += length;
            Some(hashes)
        } else {
            None
        };

        let mut builtin_bytecode: Vec<(u32, *mut [u8], u32)> = Vec::new();
        if offsets.flags.contains(Flags::HAS_BUILTIN_BYTECODE) {
            let count = read_u32(record_at) as usize;
            record_at += size_of::<u32>();
            builtin_bytecode.reserve(count);
            for _ in 0..count {
                let id = read_u32(record_at);
                let pointer = StringPointer {
                    offset: read_u32(record_at + 4),
                    length: read_u32(record_at + 8),
                };
                record_at += 3 * size_of::<u32>();
                // SAFETY: same provenance rules as `File::bytecode`: a writable subrange JSC may patch in place.
                let bytes = unsafe { slice_to_mut(raw_ptr, raw_len, pointer) };
                builtin_bytecode.push((id, bytes, 0));
            }
        }

        let bytecode_string_table: &'static [u8] =
            if offsets.flags.contains(Flags::HAS_BYTECODE_STRING_TABLE) {
                let ptr = StringPointer {
                    offset: read_u32(record_at),
                    length: read_u32(record_at + 4),
                };
                record_at += 2 * size_of::<u32>();
                // SAFETY: `to_bytes` placed the serialized table via `append_bytecode_aligned` into a read-only, disjoint subrange.
                unsafe { slice_to(raw_const, raw_len, ptr) }
            } else {
                &[]
            };

        let startup_module_count = if offsets.flags.contains(Flags::HAS_STARTUP_MODULE_COUNT)
            && record_at + size_of::<u32>() <= raw_len
        {
            let count = read_u32(record_at);
            record_at += size_of::<u32>();
            count
        } else {
            0
        };
        let module_info_string_table: &'static [u8] =
            if offsets.flags.contains(Flags::HAS_MODULE_INFO_STRING_TABLE)
                && record_at + 2 * size_of::<u32>() <= raw_len
            {
                let ptr = StringPointer {
                    offset: read_u32(record_at),
                    length: read_u32(record_at + 4),
                };
                record_at += 2 * size_of::<u32>();
                if (ptr.offset as usize).saturating_add(ptr.length as usize) > raw_len {
                    &[]
                } else {
                    // SAFETY: bounds checked above; read-only subrange placed by `to_bytes`, disjoint from
                    // the writable regions.
                    unsafe { slice_to(raw_const, raw_len, ptr) }
                }
            } else {
                &[]
            };
        let mut prelinked_module_graph: &'static [u8] = &[];
        let mut prelinked_module_files: Vec<u32> = Vec::new();
        if offsets.flags.contains(Flags::HAS_PRELINKED_MODULE_GRAPH)
            && record_at + 3 * size_of::<u32>() <= raw_len
        {
            let ptr = StringPointer {
                offset: read_u32(record_at),
                length: read_u32(record_at + 4),
            };
            let count = read_u32(record_at + 8) as usize;
            record_at += 3 * size_of::<u32>();
            if (ptr.offset as usize).saturating_add(ptr.length as usize) <= raw_len
                && count <= modules_list_count
                && record_at + count * size_of::<u32>() <= raw_len
            {
                // SAFETY: bounds checked above; read-only subrange placed by `to_bytes`, disjoint from the writable regions.
                prelinked_module_graph = unsafe { slice_to(raw_const, raw_len, ptr) };
                prelinked_module_files = (0..count)
                    .map(|i| read_u32(record_at + i * size_of::<u32>()))
                    .collect();
                record_at += count * size_of::<u32>();
                if prelinked_module_files
                    .iter()
                    .any(|&file| file as usize >= modules_list_count)
                {
                    prelinked_module_graph = &[];
                    prelinked_module_files = Vec::new();
                }
            } else {
                record_at = raw_len;
            }
        }
        let mut runtime_options = RuntimeOptions::default();
        if offsets.flags.contains(Flags::HAS_RUNTIME_OPTIONS)
            && record_at + 2 * size_of::<u32>() <= raw_len
        {
            let flags = read_u32(record_at);
            let value = read_u32(record_at + 4);
            record_at += 2 * size_of::<u32>();
            if flags & RuntimeOptions::HAS_JIT_POLICY != 0 {
                let scale = f32::from_bits(value);
                if scale.is_finite() && scale >= 1.0 {
                    runtime_options.jit_policy = scale;
                }
            }
        }
        let mut linked_bytecode_payload = StringPointer::default();
        let mut linked_bytecode_region_ends = [0u32; LINKED_BYTECODE_REGION_COUNT];
        const LINKED_PAYLOAD_RECORD: usize = (2 + LINKED_BYTECODE_REGION_COUNT) * size_of::<u32>();
        if offsets.flags.contains(Flags::HAS_LINKED_BYTECODE_PAYLOAD)
            && record_at + LINKED_PAYLOAD_RECORD <= raw_len
        {
            let ptr = StringPointer {
                offset: read_u32(record_at),
                length: read_u32(record_at + 4),
            };
            for (i, end) in linked_bytecode_region_ends.iter_mut().enumerate() {
                *end = read_u32(record_at + 8 + i * size_of::<u32>());
            }
            record_at += LINKED_PAYLOAD_RECORD;
            if (ptr.offset as usize).saturating_add(ptr.length as usize) <= raw_len
                && linked_bytecode_region_ends.is_sorted()
                && linked_bytecode_region_ends[LINKED_BYTECODE_REGION_COUNT - 1] == ptr.length
            {
                linked_bytecode_payload = ptr;
            }
        }
        let compiled_program = if offsets.flags.contains(Flags::HAS_COMPILED_PROGRAM) {
            let payload = Payload {
                base: raw_const,
                length: raw_len,
                file: payload_file,
            };
            Some(compiled_program::read(
                &payload,
                &mut record_at,
                modules_list_count,
            )?)
        } else {
            None
        };
        if linked_bytecode_payload.length != 0 {
            // Like a module's `bytecode`, an internal module's runs from its cache entry to the end of the payload.
            builtin_bytecode.retain_mut(|(_, bytes, entry_offset)| {
                let start = (bytes.cast::<u8>() as usize).wrapping_sub(raw_ptr as usize);
                let Some(offset) = start
                    .checked_sub(linked_bytecode_payload.offset as usize)
                    .filter(|&offset| offset < linked_bytecode_payload.length as usize)
                else {
                    return false;
                };
                *entry_offset = offset as u32;
                // SAFETY: the payload's bounds were checked when its record was read.
                *bytes = unsafe { slice_to_mut(raw_ptr, raw_len, linked_bytecode_payload) };
                true
            });
        } else if offsets.flags.contains(Flags::HAS_LINKED_BYTECODE_PAYLOAD) {
            // The flag without a payload that checks out (an executable someone edited): an internal module's entry
            // refers to what lies before it, like a module's, so it cannot be decoded as a payload of its own either.
            builtin_bytecode.clear();
        }
        let mut native_library_set = NativeLibrarySet::default();
        if offsets.flags.contains(Flags::HAS_NATIVE_LIBRARY_SET)
            && record_at + NATIVE_LIBRARY_SET_HEADER <= raw_len
        {
            let set_hash =
                u64::from(read_u32(record_at)) | (u64::from(read_u32(record_at + 4)) << 32);
            let count = read_u32(record_at + 8) as usize;
            record_at += NATIVE_LIBRARY_SET_HEADER;
            if count <= modules_list_count
                && record_at + count * NATIVE_LIBRARY_MEMBER_SIZE <= raw_len
            {
                let members: Box<[NativeLibraryMember]> = (0..count)
                    .map(|i| {
                        let at = record_at + i * NATIVE_LIBRARY_MEMBER_SIZE;
                        NativeLibraryMember {
                            file_index: read_u32(at),
                            alias_index: read_u32(at + 4),
                        }
                    })
                    .collect();
                record_at += count * NATIVE_LIBRARY_MEMBER_SIZE;
                // An alias points at a member of this set that is not itself an alias.
                let well_formed = members.iter().all(|m| {
                    (m.file_index as usize) < modules_list_count
                        && (m.alias_index == NativeLibrarySet::NO_ALIAS
                            || members.iter().any(|target| {
                                target.file_index == m.alias_index
                                    && target.alias_index == NativeLibrarySet::NO_ALIAS
                            }))
                });
                if well_formed {
                    native_library_set = NativeLibrarySet { members, set_hash };
                }
            }
        }
        let _ = record_at;
        let has_linked_bytecode_payload =
            offsets.flags.contains(Flags::HAS_LINKED_BYTECODE_PAYLOAD);
        let mut file_prelinked_index = vec![u32::MAX; modules_list_count];
        for (module_index, &file) in prelinked_module_files.iter().enumerate() {
            file_prelinked_index[file as usize] = module_index as u32;
        }

        let mut modules = StringArrayHashMap::<File>::new();
        modules.reserve(modules_list_count);
        for i in 0..modules_list_count {
            // SAFETY: index < count derived from byte length above; bytes live for 'static.
            let module: CompiledModuleGraphFile = unsafe {
                core::ptr::read_unaligned(
                    modules_list_base
                        .add(i * size_of::<CompiledModuleGraphFile>())
                        .cast::<CompiledModuleGraphFile>(),
                )
            };
            let module = &module;
            // A cache entry inside the linked payload; anything else (an executable someone edited) has no bytecode:
            // what the entry refers to lies before it, so it cannot be decoded as a payload of its own.
            let linked_entry_offset = (linked_bytecode_payload.length != 0
                && module.bytecode.length > 0)
                .then(|| {
                    module
                        .bytecode
                        .offset
                        .wrapping_sub(linked_bytecode_payload.offset)
                })
                .filter(|&entry_offset| entry_offset < linked_bytecode_payload.length);
            // SAFETY: each name/contents/sourcemap/module_info/bytecode_origin_path subrange is in-bounds
            // (serialized by `to_bytes`) and disjoint from the writable bytecode
            // subranges; section bytes are a live 'static allocation.
            let (name, contents, sourcemap_bytes, module_info, bytecode_origin) = unsafe {
                (
                    slice_to_z(raw_const, raw_len, module.name),
                    slice_to_z(raw_const, raw_len, module.contents),
                    slice_to(raw_const, raw_len, module.sourcemap),
                    slice_to(raw_const, raw_len, module.module_info),
                    slice_to_z(raw_const, raw_len, module.bytecode_origin_path),
                )
            };
            modules.put(
                name.as_bytes(),
                File {
                    name: name.as_bytes(),
                    loader: module.loader,
                    body: Body::new(contents, module.encoding),
                    sourcemap: bun_threading::Guarded::new(if module.sourcemap.length > 0 {
                        LazySourceMap::Serialized(SerializedSourceMap {
                            bytes: sourcemap_bytes,
                        })
                    } else {
                        LazySourceMap::Parsed(None)
                    }),
                    bytecode: if module.bytecode.length > 0
                        && (linked_entry_offset.is_some() || !has_linked_bytecode_payload)
                    {
                        // SAFETY: section bytes are a writable 'static allocation; JSC mutates
                        // bytecode in place. Subrange is in-bounds (serialized by to_bytes) and
                        // disjoint from every read-only subslice handed out above — no
                        // `&[u8]` is ever formed over this range.
                        unsafe {
                            slice_to_mut(
                                raw_ptr,
                                raw_len,
                                if linked_entry_offset.is_some() {
                                    linked_bytecode_payload
                                } else {
                                    module.bytecode
                                },
                            )
                        }
                    } else {
                        std::ptr::from_mut::<[u8]>(&mut [])
                    },
                    bytecode_entry_offset: linked_entry_offset.unwrap_or(0),
                    module_info,
                    bytecode_origin_path: if module.bytecode_origin_path.length > 0 {
                        bytecode_origin.as_bytes()
                    } else {
                        b""
                    },
                    source_hash: source_hashes
                        .map_or(0, |h| u32::from_le_bytes(bytes_at(h, i * 4))),
                    module_format: module.module_format,
                    side: module.side,
                    cached_blob: std::sync::OnceLock::new(),
                    wtf_string: std::sync::OnceLock::new(),
                    prelinked_index: file_prelinked_index[i],
                },
            );
        }

        let module_count = modules.count();
        let entry_point_id = offsets.entry_point_id;
        // `entry_point()` indexes `files`, which has one entry per name, not one per record.
        if entry_point_id as usize >= module_count {
            return Err(crate::Error::CorruptedModuleGraphEntryPointIDIsGreaterThanModuleListCount);
        }
        modules.lock_pointers(); // make the pointers stable forever
        // A repeated name collapsed into one entry: the record's indexes no longer fit.
        if module_count != modules_list_count {
            native_library_set = NativeLibrarySet::default();
        }

        // Keys are posix-separated already (see `to_bytes`), so byte-scan for `/`.
        let mut dirs = StringArrayHashMap::<()>::new();
        for key in modules.keys() {
            // `add_source_directories` adds these: it stops at the first ancestor already in `dirs`, this loop at 8 bytes.
            if !is_bun_standalone_file_path(key) {
                continue;
            }
            let mut rest: &[u8] = key;
            while let Some(sep) = strings::last_index_of_char(rest, b'/') {
                rest = &rest[..sep as usize];
                if rest.len() < BASE_PUBLIC_PATH.len() || dirs.insert(rest, ()).is_some() {
                    break;
                }
            }
        }
        if let Some(program) = &compiled_program {
            compiled_program::add_source_directories(&mut dirs, &modules, program);
        }
        dirs.lock_pointers();

        Ok(StandaloneModuleGraph {
            // Stored as a raw fat pointer — `byte_count` covers the writable
            // bytecode regions, so a `&'static [u8]` here would alias them.
            bytes: core::ptr::slice_from_raw_parts(raw_const, offsets.byte_count),
            files: modules,
            dirs,
            entry_point_id,
            // SAFETY: read-only argv string subrange, disjoint from writable regions.
            compile_exec_argv: unsafe {
                slice_to_z(raw_const, raw_len, offsets.compile_exec_argv_ptr)
            }
            .as_bytes(),
            flags: offsets.flags,
            builtin_bytecode,
            bytecode_string_table,
            linked_bytecode_payload: (linked_bytecode_payload.length != 0).then(|| {
                (
                    // SAFETY: the payload's bounds were checked when its record was read.
                    unsafe { slice_to_mut(raw_ptr, raw_len, linked_bytecode_payload) },
                    linked_bytecode_region_ends,
                )
            }),
            module_info_string_table,
            prelinked_module_graph,
            prelinked_module_files,
            startup_module_count: startup_module_count.min(module_count as u32),
            runtime_options,
            compiled_program,
            sources_on_disk: bun_threading::Guarded::default(),
            native_library_set,
        })
    }

    /// Ahead-of-time bytecode for internal module `id`, if the executable carries it.
    pub fn builtin_module_bytecode(&self, id: u32) -> Option<(*mut [u8], u32)> {
        self.builtin_bytecode
            .iter()
            .find(|(candidate, _, _)| *candidate == id)
            .map(|&(_, bytes, entry_offset)| (bytes, entry_offset))
    }
}

/// Read-only subslice helper. Builds a `&'static [u8]` over the *subrange only* so no
/// shared reference ever spans the writable bytecode regions of the same
/// allocation (which would be invalidated by JSC's in-place writes).
///
/// SAFETY: caller guarantees `base[..len]` is a live 'static allocation and
/// `[ptr.offset, ptr.offset + ptr.length)` is in-bounds and never written through a
/// `*mut` alias for the lifetime of the returned reference.
unsafe fn slice_to(base: *const u8, len: usize, ptr: StringPointer) -> &'static [u8] {
    if ptr.length == 0 {
        return b"";
    }
    let off = ptr.offset as usize;
    let n = ptr.length as usize;
    debug_assert!(off.checked_add(n).is_some_and(|end| end <= len));
    // SAFETY: caller contract — `[off, off+n)` lies within a live 'static read-only allocation.
    unsafe { core::slice::from_raw_parts(base.add(off), n) }
}

/// Mutable-subslice helper for `from_bytes`. Derives a `*mut [u8]` directly from the raw
/// section base so the result carries write provenance — going through `slice_to` (which
/// returns `&[u8]`) and casting `*const [u8] as *mut [u8]` would be UB on write.
///
/// SAFETY: caller guarantees `base[..len]` is a live allocation with write permission and
/// that `[ptr.offset, ptr.offset + ptr.length)` is in-bounds.
unsafe fn slice_to_mut(base: *mut u8, len: usize, ptr: StringPointer) -> *mut [u8] {
    let off = ptr.offset as usize;
    let n = ptr.length as usize;
    debug_assert!(off.checked_add(n).is_some_and(|end| end <= len));
    // SAFETY: caller contract — `off` is in-bounds of the writable allocation at `base`.
    core::ptr::slice_from_raw_parts_mut(unsafe { base.add(off) }, n)
}

/// SAFETY: as `slice_to`, plus `base[ptr.offset + ptr.length] == 0` (written by
/// `to_bytes` via `appendCountZ`).
unsafe fn slice_to_z(base: *const u8, len: usize, ptr: StringPointer) -> &'static ZStr {
    if ptr.length == 0 {
        return ZStr::EMPTY;
    }
    let off = ptr.offset as usize;
    let n = ptr.length as usize;
    debug_assert!(off.checked_add(n).is_some_and(|end| end < len));
    // SAFETY: caller contract — `[off, off+n]` is in-bounds with a NUL terminator at `base[off+n]`.
    unsafe { ZStr::from_raw(base.add(off), n) }
}

/// A text import the bundler emitted as an asset (`Loader::Text` arm of
/// `ParseTask` in compile mode). The runtime aliases its bytes as a string.
fn is_text_module_output(output_file: &OutputFile) -> bool {
    output_file.loader == Loader::Text && output_file.output_kind == options::OutputKind::Asset
}

/// Stored as a `WTF::StringImpl` body the runtime aliases: a text import or a JS chunk this executable runs.
fn is_stored_as_string(output_file: &OutputFile) -> bool {
    is_text_module_output(output_file)
        || (output_file.loader.is_javascript_like()
            && output_file.side != Some(options::Side::Client))
}

/// Writes `utf8` as a `WTF::StringImpl` body (8-bit if ASCII, else UTF-16 at an even offset) with its hash.
fn encode_text_module(
    string_builder: &mut bun_core::StringBuilder,
    utf8: &[u8],
) -> (StringPointer, Encoding, u32) {
    let Some(first_non_ascii) = strings::first_non_ascii(utf8) else {
        let hash = if utf8.is_empty() {
            0
        } else {
            wtf_latin1_string_hash(utf8)
        };
        return (string_builder.append_count_z(utf8), Encoding::Latin1, hash);
    };
    if !string_builder.len.is_multiple_of(align_of::<u16>()) {
        string_builder.writable()[0] = 0;
        string_builder.len += 1;
    }
    let start = string_builder.len;
    // `to_bytes` reserved `2 * utf8.len() + 4` bytes for this file.
    let dst: &mut [u16] =
        bun_core::cast_slice_mut(&mut string_builder.writable()[..2 * utf8.len() + 2]);
    let (ascii, rest) = utf8.split_at(first_non_ascii as usize);
    let (ascii_units, rest_units) = dst.split_at_mut(ascii.len());
    strings::copy_u8_into_u16(ascii_units, ascii);
    let len = ascii.len() + strings::convert_utf8_to_utf16_in_buffer(rest_units, rest).len();
    dst[len] = 0;
    // SAFETY: `dst` starts with `len` initialized units.
    let hash = unsafe { Bun__WTFStringHashUTF16(dst.as_ptr(), len) };
    let byte_len = 2 * len;
    string_builder.len += byte_len + 2;
    (
        StringPointer {
            offset: start as u32,
            length: byte_len as u32,
        },
        Encoding::Utf16,
        hash,
    )
}

/// The embedded bunfs key for an output file, relative to the prefix.
fn module_dest_path(output_file: &OutputFile) -> &[u8] {
    bun_paths::without_leading_dot_slash(&output_file.dest_path)
}

/// The bunfs key under which modules beside a file above the root directory are mounted.
fn key_above_root(
    prefix: &[u8],
    program: Option<&CompiledProgramInput<'_>>,
    output_file: &OutputFile,
) -> Option<Vec<u8>> {
    let dest_path = module_dest_path(output_file);
    let program = program.filter(|_| dest_path.starts_with(b"../"))?;
    join_public_path(
        prefix,
        program.levels_above_root as usize,
        prefix,
        dest_path,
    )
}

/// `Flags::HAS_NATIVE_LIBRARY_SET`: every shared library among `module_files` that the
/// target can load, by name (`native_libs::is_shared_library_name_for`), whatever its loader. Members read from one
/// source file (by real path) share one copy: the bundler hoists a required `.node` to
/// `[name]-[hash].node`, and the `--asset` tree carries the same file next to the
/// libraries it links. The `--asset` copy (deepest, then first, if several) is the one
/// the runtime loads, every other copy aliases it, and the executable stores the bytes once.
fn collect_native_library_set<'a>(
    module_files: &[&'a OutputFile],
    os: bun_core::Environment::OperatingSystem,
) -> NativeLibrarySet {
    struct Candidate<'a> {
        file_index: u32,
        rel_name: &'a [u8],
        real_path: Option<Vec<u8>>,
        /// `--asset` copies rank above hoisted ones, then deeper above shallower,
        /// then the first in table order.
        rank: (bool, usize, core::cmp::Reverse<usize>),
        content_hash: u64,
        alias_index: u32,
    }
    let mut candidates: Vec<Candidate> = Vec::new();
    for (i, output_file) in module_files.iter().enumerate() {
        let rel_name = module_dest_path(output_file);
        let src_path = &*output_file.src_path;
        // A hoisted `libfoo.so.1` is named `libfoo.so-[hash].1`: its source name still says what it is.
        let is_library = native_libs::is_shared_library_name_for(rel_name, os)
            || native_libs::is_shared_library_name_for(path::basename(src_path), os);
        if is_stored_as_string(output_file) || !is_library {
            continue;
        }
        let real_path = (!src_path.is_empty()).then(|| {
            let mut real_buf = bun_paths::path_buffer_pool::get();
            Syscall::realpath(&bun_paths::Path::from(src_path), &mut real_buf)
                .ok()
                .map(<[u8]>::to_vec)
        });
        candidates.push(Candidate {
            file_index: i as u32,
            rel_name,
            real_path: real_path.flatten(),
            rank: (
                output_file.source_index.is_none(),
                strings::count_char(rel_name, b'/'),
                core::cmp::Reverse(i),
            ),
            content_hash: bun_wyhash::hash(output_file.value.as_slice()),
            alias_index: NativeLibrarySet::NO_ALIAS,
        });
    }
    for i in 0..candidates.len() {
        let Some(real_path) = candidates[i].real_path.as_deref() else {
            continue;
        };
        let same_file = |c: &Candidate| {
            c.real_path.as_deref() == Some(real_path)
                && c.content_hash == candidates[i].content_hash
        };
        let mut best = i;
        for (j, c) in candidates.iter().enumerate() {
            if j != i && same_file(c) && c.rank > candidates[best].rank {
                best = j;
            }
        }
        if best != i {
            candidates[i].alias_index = candidates[best].file_index;
        }
    }
    let set_hash = native_libs::hash_set(candidates.iter().map(|c| (c.rel_name, c.content_hash)));
    NativeLibrarySet {
        members: candidates
            .iter()
            .map(|c| NativeLibraryMember {
                file_index: c.file_index,
                alias_index: c.alias_index,
            })
            .collect(),
        set_hash,
    }
}

/// Every region of the serialized graph is addressed by a `StringPointer`, a `u32` offset and
/// length, so the graph has to fit in 4 GiB. A debug build can lower the limit through
/// `BUN_DEBUG_TEST_STANDALONE_GRAPH_MAX_BYTES` so a test reaches it without a 4 GiB input.
fn max_graph_bytes() -> usize {
    let limit = u32::MAX as usize;
    #[cfg(debug_assertions)]
    if let Some(test_limit) = bun_core::env_var::BUN_DEBUG_TEST_STANDALONE_GRAPH_MAX_BYTES.get() {
        return usize::try_from(test_limit).map_or(limit, |test_limit| test_limit.min(limit));
    }
    limit
}

pub(crate) fn to_bytes(
    target: &CompileTarget,
    prefix: &[u8],
    output_files: &[OutputFile],
    output_format: Format,
    compile_exec_argv: &[u8],
    flags: Flags,
    runtime_options: RuntimeOptions,
    program: Option<&CompiledProgramInput<'_>>,
    image_place: ImagePlace,
) -> crate::Result<GraphBytes> {
    // RAII trace handle ends on drop.
    let _serialize_trace = bun_perf::trace(bun_perf::PerfEvent::StandaloneModuleGraphSerialize);

    let is_entry_point = |output_file: &OutputFile| {
        output_file.output_kind == options::OutputKind::EntryPoint
            && (output_file.side.is_none() || output_file.side == Some(options::Side::Server))
    };

    let mut has_entry_point = false;
    let mut string_builder = bun_core::StringBuilder::default();
    let mut module_count: usize = 0;
    for output_file in output_files {
        // `module.name` is formatted through `BStr`, which expands each invalid UTF-8 byte to 3 bytes.
        string_builder.fmt_count(format_args!(
            "{}\0",
            bstr::BStr::new(&output_file.dest_path)
        ));
        string_builder.count_z(prefix);
        if let Some(key) = key_above_root(prefix, program, output_file) {
            string_builder.fmt_count(format_args!("{}\0", bstr::BStr::new(&key)));
        }
        if let options::OutputFileValue::Buffer { bytes } = &output_file.value {
            if output_file.output_kind == options::OutputKind::Sourcemap {
                // This is an over-estimation to ensure that we allocate
                // enough memory for the source-map contents. Calculating
                // the exact amount is not possible without allocating as it
                // involves a JSON parser.
                string_builder.cap += bytes.len() * 2;
            } else if output_file.output_kind == options::OutputKind::Bytecode
                || output_file.output_kind == options::OutputKind::BuiltinBytecode
                || output_file.output_kind == options::OutputKind::BytecodeStringTable
                || output_file.output_kind == options::OutputKind::BytecodePayload
            {
                // Allocate up to 256 byte alignment for bytecode (+ a table record for builtin bytecode)
                string_builder.cap += bytes.len().div_ceil(256) * 256 + 256 + 16;
            } else if output_file.output_kind == options::OutputKind::ModuleInfo {
                string_builder.cap += bytes.len();
            } else if output_file.output_kind == options::OutputKind::ModuleInfoStringTable {
                // 4-byte aligned (JSC reads the slots in place), then its record: pointer.
                string_builder.cap += bytes.len() + 3 + 2 * size_of::<u32>();
            } else if output_file.output_kind == options::OutputKind::PrelinkedModuleGraph {
                // Aligned like bytecode (JSC reads it in place as u32 arrays), then its record: pointer, count,
                // and one file index per graph module (at most one per output file).
                string_builder.cap += bytes.len().div_ceil(256) * 256 + 256 + 16;
                string_builder.cap += 3 * size_of::<u32>() + output_files.len() * size_of::<u32>();
            } else {
                has_entry_point |= is_entry_point(output_file);

                string_builder.count_z(bytes);
                if bytes.len() >= bun_sys::private_copy::MIN_MAPPED_BYTES {
                    string_builder.cap += bun_sys::private_copy::ALIGNMENT - 1;
                }
                if is_stored_as_string(output_file) {
                    // UTF-16 worst case: 2 bytes per byte, padding, 2-byte NUL.
                    string_builder.cap += bytes.len() + 3;
                }
                module_count += 1;
            }
        }
    }

    if module_count == 0 || !has_entry_point {
        return Ok(GraphBytes::default());
    }

    string_builder.cap +=
        (size_of::<CompiledModuleGraphFile>() + size_of::<u32>()) * output_files.len();
    string_builder.cap += TRAILER.len();
    string_builder.cap += 16 + 4 * size_of::<u32>();
    string_builder.cap += (2 + bun_bundler::bytecode_order::REGION_COUNT) * size_of::<u32>();
    string_builder.cap +=
        NATIVE_LIBRARY_SET_HEADER + NATIVE_LIBRARY_MEMBER_SIZE * output_files.len();
    string_builder.cap += size_of::<Offsets>();
    string_builder.count_z(compile_exec_argv);
    if let Some(program) = program {
        string_builder.cap += compiled_program::capacity(program);
    }

    string_builder.allocate();

    let mut module_files: Vec<&OutputFile> = Vec::with_capacity(module_count);
    let mut entry_point_file: Option<&OutputFile> = None;
    // `Graph::from_bytes` keys files by path; a repeat would shift `entry_point_id`.
    let mut seen_paths: StringArrayHashMap<()> = StringArrayHashMap::new();

    for output_file in output_files {
        if !output_file.output_kind.is_file_in_standalone_mode() {
            continue;
        }

        if !matches!(output_file.value, options::OutputFileValue::Buffer { .. }) {
            continue;
        }

        // Same `[name]` and `[hash]` means the same bytes: keep the first copy.
        if seen_paths
            .insert(module_dest_path(output_file), ())
            .is_some()
        {
            continue;
        }
        if entry_point_file.is_none() && is_entry_point(output_file) {
            entry_point_file = Some(output_file);
        }
        module_files.push(output_file);
    }
    let Some(entry_point_file) = entry_point_file else {
        return Ok(GraphBytes::default());
    };
    // Every per-module region below is written in load order (entry point's
    // static imports first, then dynamic imports breadth-first) so the modules
    // a process actually loads share pages instead of each dragging in its own.
    module_files.sort_by_number(|f| f.load_order);
    let entry_point_id = module_files
        .iter()
        .position(|f| core::ptr::eq(*f, entry_point_file))
        .unwrap();
    let native_library_set = collect_native_library_set(&module_files, target.os);

    // The internal-module bytecode and the string table go right after the
    // last startup module's bytecode, so everything a cold start decodes
    // before the first `import()` is one run of pages (`prefetch_startup_pages`).
    let startup_module_count = module_files
        .iter()
        .take_while(|f| f.loads_at_startup)
        .count();
    let mut shared_bytecode: Option<(Vec<u8>, StringPointer, StringPointer, StringPointer)> = None;
    // Built with a payload order file: all modules' bytecode is one payload (`JSC::BytecodeLinkEncoder`), written
    // right after the shared bytecode so that its hot front extends the startup run; each module's `Bytecode` file says
    // where its cache entry is in it (`bytecode_entry_offset`).
    let linked_payload: Option<(&[u8], [u32; bun_bundler::bytecode_order::REGION_COUNT])> =
        output_files
            .iter()
            .find(|f| f.output_kind == options::OutputKind::BytecodePayload)
            .map(|f| bun_bundler::bytecode_order::split_payload_file(f.value.as_slice()));
    let mut linked_payload_ptr = StringPointer::default();

    // `Flags::HAS_PRELINKED_MODULE_GRAPH`: graph module index -> file-table position, so the runtime registers a whole
    // import closure by index without looking any path up. Empty (and the graph is not embedded) unless every graph
    // module's chunk is in the executable.
    let prelinked_module_to_file: Vec<u32> = {
        let mut module_to_file: Vec<u32> = Vec::new();
        for (position, output_file) in module_files.iter().enumerate() {
            let module_index = output_file.prelinked_module_index;
            if module_index == u32::MAX {
                continue;
            }
            if module_to_file.len() <= module_index as usize {
                module_to_file.resize(module_index as usize + 1, u32::MAX);
            }
            module_to_file[module_index as usize] = position as u32;
        }
        let graph_module_count = output_files
            .iter()
            .find(|f| f.output_kind == options::OutputKind::PrelinkedModuleGraph)
            .and_then(|f| bun_bundler::prelinked_module_graph::module_count(f.value.as_slice()))
            .map_or(0, |count| count as usize);
        if module_to_file.len() != graph_module_count || module_to_file.contains(&u32::MAX) {
            module_to_file.clear();
        }
        module_to_file
    };
    let embed_prelinked_graph = !prelinked_module_to_file.is_empty();

    let mut modules: Vec<CompiledModuleGraphFile> = Vec::with_capacity(module_files.len());
    for (i, &output_file) in module_files.iter().enumerate() {
        if i == startup_module_count {
            shared_bytecode = Some(append_shared_bytecode(
                &mut string_builder,
                output_files,
                embed_prelinked_graph,
                linked_payload.is_some(),
            ));
            if let Some((payload, _)) = linked_payload {
                linked_payload_ptr = append_bytecode_aligned(&mut string_builder, payload);
            }
        }
        let buf_bytes = output_file.value.as_slice();

        let bytecode: StringPointer = 'brk: {
            if output_file.bytecode_index != u32::MAX {
                // Bytecode alignment for JSC bytecode cache deserialization.
                // Not aligning correctly causes a runtime assertion error or segfault.
                //
                // PLATFORM-SPECIFIC ALIGNMENT:
                // - PE (Windows) and Mach-O (macOS): The module graph data is embedded in
                //   a dedicated section with an 8-byte size header. At runtime, the section
                //   is memory-mapped at a page-aligned address (hence 128-byte aligned).
                //   The data buffer starts 8 bytes after the section start.
                //   For bytecode at offset O to be 128-byte aligned:
                //     (section_va + 8 + O) % 128 == 0
                //     => O % 128 == 120
                //
                // - ELF (Linux): the payload is mapped by the kernel as part of the
                //   RW PT_LOAD (see exe_format/elf.rs) at a page-aligned address, also
                //   preceded by the same 8-byte length header, so the same arithmetic
                //   applies.
                let bytecode = &output_files[output_file.bytecode_index as usize];
                if linked_payload.is_some() {
                    // The cache-entry offset for now; made a range of the payload once that is placed (below).
                    break 'brk StringPointer {
                        offset: bytecode.bytecode_entry_offset,
                        length: 1,
                    };
                }
                break 'brk append_bytecode_aligned(&mut string_builder, bytecode.value.as_slice());
            } else {
                break 'brk StringPointer::default();
            }
        };

        // Embed module_info for ESM bytecode
        let module_info: StringPointer = 'brk: {
            if output_file.module_info_index != u32::MAX {
                let mi_bytes = output_files[output_file.module_info_index as usize]
                    .value
                    .as_slice();
                bun_core::scoped_log!(
                    StandaloneModuleGraph,
                    "module_info {}: {} bytes (js {} bytes, bytecode {} bytes)",
                    bstr::BStr::new(&output_file.dest_path),
                    mi_bytes.len(),
                    output_file.value.as_slice().len(),
                    bytecode.length
                );
                let offset = string_builder.len;
                let writable = string_builder.writable();
                writable[0..mi_bytes.len()].copy_from_slice(&mi_bytes[0..mi_bytes.len()]);
                string_builder.len += mi_bytes.len();
                break 'brk StringPointer {
                    offset: offset as u32,
                    length: mi_bytes.len() as u32,
                };
            }
            break 'brk StringPointer::default();
        };

        if Environment::IS_CANARY || Environment::IS_DEBUG {
            if let Some(dump_code_dir) = bun_core::env_var::BUN_FEATURE_FLAG_DUMP_CODE.get() {
                let dest_path = module_dest_path(output_file);
                // `dest_path` keeps `..` for the embedded bunfs key below; neutralize
                // every `..` segment here so the on-disk dump can't escape
                // `dump_code_dir` (the join would otherwise normalize `..` above it).
                let mut dump_rel: Vec<u8> = Vec::new();
                options::write_sanitized_parent_dirs(&mut dump_rel, dest_path)
                    .expect("write to Vec<u8>");
                let dest_z = path::Path::join(&[dump_code_dir, &dump_rel]);

                // Scoped block to handle dump failures without skipping module emission
                'dump: {
                    let flags = bun_sys::O::WRONLY | bun_sys::O::CREAT | bun_sys::O::TRUNC;
                    let file = match bun_sys::File::make_open(dest_z.as_bytes(), flags, 0o664) {
                        Ok(file) => file,
                        Err(e) => {
                            bun_core::pretty_errorln!(
                                "<r><red>error<r><d>:<r> failed to open {}: {}",
                                bstr::BStr::new(dest_path),
                                e
                            );
                            break 'dump;
                        }
                    };
                    if let Err(e) = file.write_all(buf_bytes) {
                        bun_core::pretty_errorln!(
                            "<r><red>error<r><d>:<r> failed to write {}: {}",
                            bstr::BStr::new(dest_path),
                            e
                        );
                        break 'dump;
                    }
                }
            }
        }

        modules.push(CompiledModuleGraphFile {
            name: StringPointer::default(),
            loader: output_file.loader,
            contents: StringPointer::default(),
            encoding: Encoding::Binary,
            module_format: if output_file.loader.is_javascript_like() {
                match output_format {
                    Format::Cjs => ModuleFormat::Cjs,
                    Format::Esm => ModuleFormat::Esm,
                    _ => ModuleFormat::None,
                }
            } else {
                ModuleFormat::None
            },
            bytecode,
            module_info,
            bytecode_origin_path: StringPointer::default(),
            side: match output_file.side.unwrap_or(options::Side::Server) {
                options::Side::Server => FileSide::Server,
                options::Side::Client => FileSide::Client,
            },
            sourcemap: StringPointer::default(),
        });
    }

    let (
        builtin_bytecode_table,
        bytecode_string_table_ptr,
        module_info_string_table_ptr,
        prelinked_module_graph_ptr,
    ) = shared_bytecode.unwrap_or_else(|| {
        let shared = append_shared_bytecode(
            &mut string_builder,
            output_files,
            embed_prelinked_graph,
            linked_payload.is_some(),
        );
        if let Some((payload, _)) = linked_payload {
            linked_payload_ptr = append_bytecode_aligned(&mut string_builder, payload);
        }
        shared
    });
    let mut builtin_bytecode_table = builtin_bytecode_table;
    if linked_payload.is_some() {
        // `u32 count`, then `{ u32 id, StringPointer bytes }` each.
        for record in builtin_bytecode_table[4..].as_chunks_mut::<12>().0 {
            let entry_offset = u32::from_le_bytes(bytes_at(record, 4));
            record[4..8].copy_from_slice(&(linked_payload_ptr.offset + entry_offset).to_le_bytes());
            record[8..12]
                .copy_from_slice(&(linked_payload_ptr.length - entry_offset).to_le_bytes());
        }
        for module in modules.iter_mut().filter(|m| m.bytecode.length != 0) {
            let entry_offset = module.bytecode.offset;
            module.bytecode = StringPointer {
                offset: linked_payload_ptr.offset + entry_offset,
                length: linked_payload_ptr.length - entry_offset,
            };
        }
    }

    let image_ptr = program
        .map(|program| compiled_program::append_image(&mut string_builder, program, image_place))
        .transpose()?;

    // Region layout after the bytecode/module_info run above: source maps
    // (unread until an error prints), then every file's source text as one run
    // (`Flags::SOURCE_TEXT_CONTIGUOUS`, so `hint_source_pages_dont_need` can
    // drop exactly it), then everything booting touches — names, origin paths,
    // the module table — packed at the tail so startup faults in a few pages
    // instead of one per embedded file.
    let mut source_map_header_list: Vec<u8> = Vec::new();
    let mut source_map_string_list: Vec<u8> = Vec::new();
    for (module, output_file) in modules.iter_mut().zip(&module_files) {
        if output_file.source_map_index != u32::MAX {
            serialize_json_source_map_for_standalone(
                &mut source_map_header_list,
                &mut source_map_string_list,
                output_files[output_file.source_map_index as usize]
                    .value
                    .as_slice(),
            )?;
            module.sourcemap =
                string_builder.add_concat(&[&source_map_header_list, &source_map_string_list]);
            source_map_header_list.clear();
            source_map_string_list.clear();
        }
    }

    let mut source_hashes: Vec<u8> = Vec::with_capacity(modules.len() * size_of::<u32>());
    for (i, (module, output_file)) in modules.iter_mut().zip(&module_files).enumerate() {
        let mut hash = 0u32;
        if is_stored_as_string(output_file) {
            (module.contents, module.encoding, hash) =
                encode_text_module(&mut string_builder, output_file.value.as_slice());
        } else if native_library_set
            .member(i)
            .is_some_and(|m| m.alias_index != NativeLibrarySet::NO_ALIAS)
        {
            // Same bytes as its alias target: stored once, below.
        } else {
            let bytes = output_file.value.as_slice();
            if bytes.len() >= bun_sys::private_copy::MIN_MAPPED_BYTES {
                align_next_append(&mut string_builder, bun_sys::private_copy::ALIGNMENT);
            }
            module.contents = string_builder.append_count_z(bytes);
        }
        // `Flags::HAS_SOURCE_HASHES`: JSC's SourceCodeKey hash, so a launch from bytecode never reads the source text.
        if !output_file.loader.is_javascript_like() {
            hash = 0;
        }
        source_hashes.extend_from_slice(&hash.to_le_bytes());
    }
    for member in native_library_set
        .members
        .iter()
        .filter(|m| m.alias_index != NativeLibrarySet::NO_ALIAS)
    {
        modules[member.file_index as usize].contents =
            modules[member.alias_index as usize].contents;
    }

    for (module, output_file) in modules.iter_mut().zip(&module_files) {
        module.name = match key_above_root(prefix, program, output_file) {
            Some(key) => {
                string_builder.fmt_append_count_z(format_args!("{}", bstr::BStr::new(&key)))
            }
            None => string_builder.fmt_append_count_z(format_args!(
                "{}{}",
                bstr::BStr::new(prefix),
                bstr::BStr::new(module_dest_path(output_file))
            )),
        };
        // The bytecode cache was generated under the bytecode output file's
        // path; the runtime must present exactly the same path to hit it.
        if output_file.bytecode_index != u32::MAX {
            module.bytecode_origin_path = string_builder
                .append_count_z(&output_files[output_file.bytecode_index as usize].dest_path);
        }
    }
    let entry_point_path_ptrs = program
        .map(|program| compiled_program::append_entry_point_paths(&mut string_builder, program));

    let modules_ptr = string_builder.append_count(bun_core::slice_as_bytes(&modules));
    let hashes_ptr = string_builder.append_count(&source_hashes);
    debug_assert_eq!(hashes_ptr.offset, modules_ptr.offset + modules_ptr.length);
    let builtin_table_ptr = string_builder.append_count(&builtin_bytecode_table);
    debug_assert_eq!(
        builtin_table_ptr.offset,
        hashes_ptr.offset + hashes_ptr.length
    );
    let mut flags = flags
        | Flags::SOURCE_TEXT_CONTIGUOUS
        | Flags::HAS_SOURCE_HASHES
        | Flags::HAS_BUILTIN_BYTECODE;
    if bytecode_string_table_ptr.length != 0 {
        let mut record = [0u8; 8];
        record[0..4].copy_from_slice(&bytecode_string_table_ptr.offset.to_le_bytes());
        record[4..8].copy_from_slice(&bytecode_string_table_ptr.length.to_le_bytes());
        let _ = string_builder.append_count(&record);
        flags |= Flags::HAS_BYTECODE_STRING_TABLE;
    }
    let _ = string_builder.append_count(&(startup_module_count as u32).to_le_bytes());
    flags |= Flags::HAS_STARTUP_MODULE_COUNT;
    if module_info_string_table_ptr.length != 0 {
        let mut record = [0u8; 8];
        record[0..4].copy_from_slice(&module_info_string_table_ptr.offset.to_le_bytes());
        record[4..8].copy_from_slice(&module_info_string_table_ptr.length.to_le_bytes());
        let _ = string_builder.append_count(&record);
        flags |= Flags::HAS_MODULE_INFO_STRING_TABLE;
    }
    if prelinked_module_graph_ptr.length != 0 {
        debug_assert!(embed_prelinked_graph);
        let module_to_file = &prelinked_module_to_file;
        let mut record: Vec<u8> = Vec::with_capacity(12 + module_to_file.len() * 4);
        record.extend_from_slice(&prelinked_module_graph_ptr.offset.to_le_bytes());
        record.extend_from_slice(&prelinked_module_graph_ptr.length.to_le_bytes());
        record.extend_from_slice(&(module_to_file.len() as u32).to_le_bytes());
        for file in module_to_file {
            record.extend_from_slice(&file.to_le_bytes());
        }
        let _ = string_builder.append_count(&record);
        flags |= Flags::HAS_PRELINKED_MODULE_GRAPH;
    }
    if runtime_options.jit_policy > 1.0 {
        let mut record = [0u8; 8];
        record[0..4].copy_from_slice(&RuntimeOptions::HAS_JIT_POLICY.to_le_bytes());
        record[4..8].copy_from_slice(&runtime_options.jit_policy.to_bits().to_le_bytes());
        let _ = string_builder.append_count(&record);
        flags |= Flags::HAS_RUNTIME_OPTIONS;
    }
    if let Some((_, region_ends)) = linked_payload {
        let mut record: Vec<u8> = Vec::with_capacity(8 + 4 * region_ends.len());
        record.extend_from_slice(&linked_payload_ptr.offset.to_le_bytes());
        record.extend_from_slice(&linked_payload_ptr.length.to_le_bytes());
        for end in region_ends {
            record.extend_from_slice(&end.to_le_bytes());
        }
        let _ = string_builder.append_count(&record);
        flags |= Flags::HAS_LINKED_BYTECODE_PAYLOAD;
    }
    if let (Some(program), Some(image_ptr), Some(entry_point_path_ptrs)) =
        (program, image_ptr, &entry_point_path_ptrs)
    {
        append_compiled_program_record(
            &mut string_builder,
            program,
            image_ptr,
            entry_point_path_ptrs,
            &module_files,
        )?;
        flags |= Flags::HAS_COMPILED_PROGRAM;
    }
    if !native_library_set.is_empty() {
        let members = &native_library_set.members;
        let mut record: Vec<u8> = Vec::with_capacity(
            NATIVE_LIBRARY_SET_HEADER + NATIVE_LIBRARY_MEMBER_SIZE * members.len(),
        );
        record.extend_from_slice(&native_library_set.set_hash.to_le_bytes());
        record.extend_from_slice(&(members.len() as u32).to_le_bytes());
        for member in members {
            record.extend_from_slice(&member.file_index.to_le_bytes());
            record.extend_from_slice(&member.alias_index.to_le_bytes());
        }
        let _ = string_builder.append_count(&record);
        flags |= Flags::HAS_NATIVE_LIBRARY_SET;
    }
    if !target.is_host_platform()
        && output_files
            .iter()
            .any(|file| file.output_kind == options::OutputKind::Bytecode)
    {
        flags |= Flags::CROSS_COMPILED_BYTECODE;
    }
    let compile_exec_argv_ptr = string_builder.append_count_z(compile_exec_argv);

    // Every region above is addressed by a `StringPointer`, so `len` itself has to fit in u32
    // or the `as u32` casts that built those pointers have wrapped.
    if string_builder.len > max_graph_bytes() {
        return Err(crate::Error::ModuleGraphTooLarge);
    }

    let offsets = Offsets {
        entry_point_id: entry_point_id as u32,
        modules_ptr,
        compile_exec_argv_ptr,
        byte_count: string_builder.len,
        flags,
    };

    let _ = string_builder.append(bun_core::bytes_of(&offsets));
    let _ = string_builder.append(TRAILER);

    #[cfg(debug_assertions)]
    {
        // An expensive sanity check: round-trip
        // the serialized bytes and verify the module count survives. The graph
        // only borrows the builder's buffer transiently — it is unlocked and
        // dropped before the buffer is moved out below.
        let graph = StandaloneModuleGraph::from_bytes(
            string_builder.ptr.unwrap().as_ptr(),
            string_builder.len,
            offsets,
            None,
        )?;
        debug_assert_eq!(graph.files.count(), modules.len());
        debug_assert_eq!(graph.compiled_program.is_some(), program.is_some());
        graph.files.unlock_pointers();
        graph.dirs.unlock_pointers();

        // `Flags::SOURCE_TEXT_CONTIGUOUS`: no other region may fall inside the
        // source-text run, or the runtime's MADV_DONTNEED would drop it.
        let range = |p: StringPointer| p.offset..p.offset + p.length;
        let lo = modules.iter().map(|m| m.contents.offset).min().unwrap();
        let hi = modules.iter().map(|m| range(m.contents).end).max().unwrap();
        let others = modules.iter().flat_map(|m| {
            [
                m.bytecode,
                m.module_info,
                m.sourcemap,
                m.name,
                m.bytecode_origin_path,
            ]
        });
        for p in others
            .chain([offsets.modules_ptr, offsets.compile_exec_argv_ptr])
            .chain(image_ptr)
        {
            let r = range(p);
            debug_assert!(p.length == 0 || r.end <= lo || r.start >= hi);
        }
    }

    // StringBuilder owns the buffer; hand it back without copying. `cap` may
    // exceed `len` (sourcemap capacity is over-estimated above), so truncate
    // the reconstituted Vec down to the written prefix — the `[len, cap)` tail
    // is never read.
    let len = string_builder.len;
    let mut output = string_builder.move_to_slice().into_vec();
    output.truncate(len);
    Ok(GraphBytes {
        bytes: output,
        image: image_ptr.map(|pointer| ImageRange {
            offset: pointer.offset,
            length: pointer.length,
        }),
    })
}

pub(crate) type InjectOptions = WindowsOptions;

pub enum CompileResult {
    Success,
    Err(CompileError),
}

pub enum CompileError {
    Message(Vec<u8>),
    Reason(CompileErrorReason),
}

#[derive(Clone, Copy, strum::IntoStaticStr)]
pub enum CompileErrorReason {
    NoEntryPoint,
    NoOutputFiles,
}

impl CompileErrorReason {
    pub fn message(self) -> &'static [u8] {
        match self {
            CompileErrorReason::NoEntryPoint => b"No entry point found for compilation",
            CompileErrorReason::NoOutputFiles => options::NO_SCRIPT_TO_START.as_bytes(),
        }
    }
}

impl CompileError {
    pub fn fmt(args: core::fmt::Arguments<'_>) -> CompileError {
        let mut v = Vec::new();
        let _ = write!(&mut v, "{}", args);
        CompileError::Message(v)
    }

    fn is_directory(outfile: &[u8]) -> CompileError {
        CompileError::fmt(format_args!(
            "{} is a directory. Please choose a different --outfile or delete the directory",
            bstr::BStr::new(outfile)
        ))
    }

    pub fn slice(&self) -> &[u8] {
        match self {
            CompileError::Message(m) => m,
            CompileError::Reason(r) => r.message(),
        }
    }
}

impl CompileResult {
    pub fn fail(reason: CompileErrorReason) -> CompileResult {
        CompileResult::Err(CompileError::Reason(reason))
    }

    pub fn fail_fmt(args: core::fmt::Arguments<'_>) -> CompileResult {
        CompileResult::Err(CompileError::fmt(args))
    }
}

/// The executable while it's written.
pub(crate) struct TemporaryExecutable {
    file: ExecutableFile,
    path: UnlinkOnDrop<path::Path>,
    /// Cloned from the template, so it starts with the template's bytes.
    is_clone: bool,
    _unfinished: UnfinishedFile,
}

impl TemporaryExecutable {
    /// Beside the output file, so that a rename puts it in place.
    fn create_beside(
        output_path: &path::Path,
        root_dir: Fd,
        template: Option<&ZStr>,
        mode: bun_sys::Mode,
    ) -> Result<Self, CompileError> {
        let mut temp_name_buf = bun_paths::path_buffer_pool::get();
        let temp_name = bun_fs::FileSystem::tmpname(
            b"bun-build",
            &mut temp_name_buf[..],
            // tmpname OR's this seed with nano_timestamp(). milli_timestamp() is a
            // bit-subset of nanos and so adds zero entropy; fast_random() is seeded
            // from the OS CSPRNG per process, which keeps concurrent
            // `bun build --compile` invocations from colliding on the same temp
            // name in a shared directory (the per-process counter is always 0 here).
            bun_core::fast_random(),
        )
        .map_err(|e| {
            CompileError::fmt(format_args!(
                "failed to get temporary file name: {}",
                <&str>::from(e)
            ))
        })?;
        let temp_path = path::Path::from_parts(&[output_path.dirname().unwrap_or(b""), temp_name]);
        Self::create(template, root_dir, temp_path, mode).map_err(|err| {
            let mut buf = bun_paths::path_buffer_pool::get();
            let directory = match output_path.dirname() {
                Some(directory) => directory,
                None => bun_sys::get_fd_path(root_dir, &mut buf).map_or(&b"."[..], |path| path),
            };
            CompileError::fmt(format_args!(
                "failed to create a temporary file in {}: {}",
                bstr::BStr::new(directory),
                bstr::BStr::new(err.name())
            ))
        })
    }

    #[cfg(windows)]
    fn move_to(
        self,
        output_path: &path::Path,
        _root_dir: Fd,
        outfile: &[u8],
    ) -> Result<(), CompileError> {
        use bun_sys::windows::{self, Win32ErrorExt as _};
        // Close the file handle before moving (Windows requires this)
        drop(self.file);

        let wide = |path: &ZStr| {
            bun_sys::win32_path(path, bun_sys::Tag::rename).map_err(|err| err.get_errno())
        };
        let moved = wide(&self.path).and_then(|from| {
            let flags = windows::MOVEFILE_REPLACE_EXISTING | windows::MOVEFILE_WRITE_THROUGH;
            windows::MoveFileExW(&from, &wide(output_path)?, flags).map_err(|err| err.to_e())
        });
        match moved {
            Ok(()) => {
                self.path.keep();
                Ok(())
            }
            Err(E::EISDIR) => Err(CompileError::is_directory(outfile)),
            Err(err) => Err(CompileError::fmt(format_args!(
                "failed to move the output to {}: {}",
                bstr::BStr::new(output_path.as_bytes()),
                err
            ))),
        }
    }

    #[cfg(not(windows))]
    fn move_to(
        self,
        output_path: &path::Path,
        root_dir: Fd,
        outfile: &[u8],
    ) -> Result<(), CompileError> {
        let rename = || Syscall::renameat(root_dir, &self.path, root_dir, output_path);
        let renamed = rename().or_else(|err| {
            if err.get_errno() != E::EISDIR {
                return Err(err);
            }
            // An empty directory is replaced.
            let _ = Syscall::rmdirat(root_dir, output_path);
            rename()
        });
        match renamed {
            Ok(()) => {
                self.path.keep();
                Ok(())
            }
            Err(e) if e.get_errno() == E::EISDIR => Err(CompileError::is_directory(outfile)),
            Err(e) => Err(CompileError::fmt(format_args!(
                "failed to rename {} to {}: {}",
                bstr::BStr::new(self.path.as_bytes()),
                bstr::BStr::new(outfile),
                bstr::BStr::new(e.name())
            ))),
        }
    }

    /// `mode`: of a file that is no clone of `template`.
    fn create(
        template: Option<&ZStr>,
        dir: Fd,
        path: path::Path,
        mode: bun_sys::Mode,
    ) -> bun_sys::Result<Self> {
        use bun_sys::O;
        #[cfg(windows)]
        let unfinished = UnfinishedFile::new(&bun_sys::win32_path(&path, bun_sys::Tag::open)?);
        #[cfg(not(windows))]
        let unfinished = UnfinishedFile::new(dir, &path);

        let clone = template.and_then(|template| Self::clone_template(template, dir, &path));
        let (file, is_clone) = match clone {
            Some(file) => (file, true),
            None => {
                let flags = O::CLOEXEC | O::RDWR | O::CREAT | O::EXCL;
                let create = || ExecutableFile::openat(dir, &path, flags, mode);
                let is_transient = |err: &bun_sys::Error| {
                    matches!(err.get_errno(), E::EPERM | E::EAGAIN | E::EBUSY)
                };
                let mut file = create();
                for _ in 0..2 {
                    if file.as_ref().is_err_and(is_transient) {
                        file = create();
                    }
                }
                (file?, false)
            }
        };
        Ok(Self {
            file,
            path: UnlinkOnDrop::new(dir, path),
            is_clone,
            _unfinished: unfinished,
        })
    }

    /// Not every file system can.
    #[cfg(target_os = "macos")]
    fn clone_template(template: &ZStr, dir: Fd, path: &ZStr) -> Option<ExecutableFile> {
        Syscall::clonefileat(Fd::cwd(), template, dir, path).ok()?;
        let flags = bun_sys::O::RDWR | bun_sys::O::CLOEXEC;
        let file = ExecutableFile::openat(dir, path, flags, 0);
        if file.is_err() {
            let _ = Syscall::unlinkat(dir, path);
        }
        file.ok()
    }

    #[cfg(not(target_os = "macos"))]
    fn clone_template(_template: &ZStr, _dir: Fd, _path: &ZStr) -> Option<ExecutableFile> {
        None
    }
}

#[cfg(unix)]
type ExecutableFile = bun_sys::close_on_fork::File;
#[cfg(windows)]
type ExecutableFile = bun_sys::File;

pub(crate) fn inject(
    payload: &mut PayloadParts<'_>,
    self_exe: &ZStr,
    inject_options: &InjectOptions,
    target: &CompileTarget,
    temporary: &TemporaryExecutable,
    additions: &mut InjectionAdditions<'_>,
) -> Option<()> {
    additions.name_executable(payload);
    additions.log_part("behind the engine: name of the executable");

    let cloned_executable_fd = temporary.file.fd();
    if !temporary.is_clone {
        let mut retries = 0..2;
        let template = loop {
            match Syscall::open(self_exe, bun_sys::O::CLOEXEC | bun_sys::O::RDONLY, 0) {
                Ok(res) => break Syscall::CloseOnDrop::new(res),
                Err(err)
                    if matches!(
                        err.get_errno(),
                        bun_sys::E::EPERM | bun_sys::E::EAGAIN | bun_sys::E::EBUSY
                    ) && retries.next().is_some() => {}
                Err(err) => {
                    bun_core::pretty_errorln!(
                        "<r><red>error<r><d>:<r> failed to open bun executable to copy from as read-only\n{}",
                        err
                    );
                    return None;
                }
            }
        };

        // From the template's bytes: every executable for Windows, and a trimmed one, for ELF if it has compiled code.
        let is_written_whole = match target.os {
            CompileTargetOs::Windows => true,
            CompileTargetOs::Linux | CompileTargetOs::Freebsd => {
                additions.trims() && additions.has_code
            }
            CompileTargetOs::Mac => additions.trims(),
            _ => false,
        };
        if !is_written_whole && let Err(e) = bun_sys::copy_file(template.fd(), cloned_executable_fd)
        {
            bun_core::pretty_errorln!(
                "<r><red>error<r><d>:<r> failed to copy bun executable into temporary file: {}",
                e
            );
            return None;
        }
        // Windows reads it back from where the last write ended.
        if let Err(err) = Syscall::set_file_offset(cloned_executable_fd, 0) {
            bun_core::pretty_errorln!("Error seeking to start of temporary file: {}", err);
            return None;
        }
    }
    additions.log_part("behind the engine: copy of the template");

    match target.os {
        CompileTargetOs::Mac => {
            let code = find_code_range(payload);
            let bytes = payload.joined();
            let symbols_size = additions.symbols.map_or(0, |symbols| symbols.table.len());
            let mapped = MappedFile::open_with_room(self_exe, |template_size| {
                bun_macho::MachoFile::room_for(template_size, bytes.len(), symbols_size)
            });
            let mut template = match mapped {
                Some(mapped) => FileBytes::Mapping(mapped),
                None => match bun_sys::File::read_from(Fd::cwd(), self_exe.as_bytes()) {
                    Ok(b) => FileBytes::Vector(b),
                    Err(err) => {
                        bun_core::pretty_errorln!("Error reading standalone module graph: {}", err);
                        return None;
                    }
                },
            };
            if !additions.edit_template(&mut template) {
                return None;
            }
            let mut macho_file = match bun_macho::MachoFile::over(template) {
                Ok(f) => f,
                Err(e) => {
                    bun_core::pretty_errorln!("Error initializing standalone module graph: {}", e);
                    return None;
                }
            };
            additions.add_macho_symbols(&mut macho_file);
            if let Err(e) = macho_file.write_section(bytes, code) {
                bun_core::pretty_errorln!("Error writing standalone module graph: {}", e);
                return None;
            }

            let file = bun_sys::File::borrow(&cloned_executable_fd);
            let holds_template = !additions.has_code && !additions.trims();
            let written = match macho_file.build_and_sign_into(file, holds_template) {
                Ok(n) => n,
                Err(e) => {
                    bun_core::pretty_errorln!(
                        "Error writing standalone module graph: {}",
                        bstr::BStr::new(e.name())
                    );
                    return None;
                }
            };
            // The template copy may be longer than the signed output; codesign rejects bytes past the signature.
            if let Err(err) = Syscall::ftruncate(
                cloned_executable_fd,
                i64::try_from(written).expect("int cast"),
            ) {
                bun_core::pretty_errorln!("Error truncating temporary file: {}", err);
                return None;
            }
            #[cfg(not(windows))]
            {
                bun_sys::c::fchmod(cloned_executable_fd.native(), 0o755);
            }
            return Some(());
        }
        CompileTargetOs::Windows => {
            let code = find_code_range(payload);
            let bytes = payload.joined();
            let read = || {
                let template = bun_sys::File::openat(Fd::cwd(), self_exe, bun_sys::O::RDONLY, 0)?;
                // What goes behind the payload is at most a copy of the unwind table, a small part of the file.
                const PARTS: usize = 8;
                let size = template.get_end_pos()?;
                let mut input_bytes = Vec::new();
                input_bytes
                    .try_reserve_exact(size + bytes.len() + size / PARTS)
                    .map_err(|_| bun_sys::Error::oom())?;
                template.read_to_end_with_array_list(
                    &mut input_bytes,
                    bun_sys::SizeHint::ProbablySmall,
                )?;
                bun_sys::Result::Ok(input_bytes)
            };
            let mut input_bytes = match read() {
                Ok(b) => b,
                Err(err) => {
                    bun_core::pretty_errorln!("Error reading standalone module graph: {}", err);
                    return None;
                }
            };
            if additions.trims()
                && let Err(e) = bun_pe::remove_payload(&mut input_bytes)
            {
                bun_core::pretty_errorln!("Error adding Bun section to PE file: {}", e);
                return None;
            }
            if !additions.edit_template(&mut input_bytes) {
                return None;
            }
            let mut pe_file = match bun_pe::PEFile::from_vec(input_bytes) {
                Ok(f) => f,
                Err(e) => {
                    bun_core::pretty_errorln!("Error initializing PE file: {}", e);
                    return None;
                }
            };
            if inject_options.hide_console {
                if let Err(e) = pe_file.set_subsystem(bun_pe::IMAGE_SUBSYSTEM_WINDOWS_GUI) {
                    bun_core::pretty_errorln!("Error setting PE subsystem: {}", e);
                    return None;
                }
            }
            // Always strip authenticode when adding .bun section for --compile
            if let Err(e) = pe_file.add_bun_section(bytes, code) {
                bun_core::pretty_errorln!("Error adding Bun section to PE file: {}", e);
                return None;
            }

            if let Err(err) = Syscall::set_file_offset(cloned_executable_fd, 0) {
                bun_core::pretty_errorln!("Error seeking to start of temporary file: {}", err);
                return None;
            }

            let mut writer = bun_sys::FileWriter(cloned_executable_fd);
            if let Err(e) = pe_file.write(&mut writer) {
                bun_core::pretty_errorln!("Error writing PE file: {}", bstr::BStr::new(e.name()));
                return None;
            }
            // Truncate to the in-memory PE size; Authenticode strip can make it shorter than the base.
            if let Err(err) = Syscall::ftruncate(
                cloned_executable_fd,
                i64::try_from(pe_file.len()).expect("int cast"),
            ) {
                bun_core::pretty_errorln!("Error truncating PE file: {}", err);
                return None;
            }
            // Set executable permissions when running on POSIX hosts, even for Windows targets
            #[cfg(not(windows))]
            {
                bun_sys::c::fchmod(cloned_executable_fd.native(), 0o755);
            }
            return Some(());
        }
        CompileTargetOs::Linux | CompileTargetOs::Freebsd => {
            // ELF section approach: find .bun section and expand it
            let mapped_template = match additions.trims() {
                true => None,
                false => MappedFile::open(self_exe),
            };
            #[cfg(target_os = "linux")]
            let written_from_cut_mapping = match additions.trims() && additions.has_code {
                true => MappedFile::open(self_exe),
                false => None,
            }
            .map(|mut mapped| {
                if !additions.edit_template(&mut mapped) {
                    return None;
                }
                Some(write_elf(
                    cloned_executable_fd,
                    TemplateBytes::ReadOnce(&mut mapped),
                    None,
                    payload,
                    additions.symbols,
                ))
            });
            #[cfg(not(target_os = "linux"))]
            let written_from_cut_mapping: Option<Option<_>> = None;
            let written = if let Some(written) = written_from_cut_mapping {
                written?
            } else if let Some(mut mapped) = mapped_template {
                additions.write_build_id(&mut mapped);
                let addresses = mapped.addresses();
                let (template, file) = mapped.bytes_and_file();
                write_elf(
                    cloned_executable_fd,
                    TemplateBytes::Kept(template),
                    Some(Original {
                        file,
                        mapping: Some((addresses.start, addresses.end)),
                    }),
                    payload,
                    additions.symbols,
                )
            } else {
                let template = if additions.has_code {
                    bun_sys::File::read_from(Fd::cwd(), self_exe.as_bytes())
                } else {
                    bun_sys::File::borrow(&cloned_executable_fd).read_to_end()
                };
                let mut input_bytes = match template {
                    Ok(b) => b,
                    Err(err) => {
                        bun_core::pretty_errorln!("Error reading executable: {}", err);
                        return None;
                    }
                };
                if !additions.edit_template(&mut input_bytes) {
                    return None;
                }
                write_elf(
                    cloned_executable_fd,
                    TemplateBytes::Kept(&mut input_bytes),
                    None,
                    payload,
                    additions.symbols,
                )
            };

            additions.has_symbols = match written {
                Ok(written) => written.has_symbols,
                Err(error) => {
                    match error {
                        ElfWriteError::Template(e) => {
                            bun_core::pretty_errorln!("Error initializing ELF file: {}", e)
                        }
                        ElfWriteError::Elf(e) => {
                            bun_core::pretty_errorln!("Error writing .bun section to ELF: {}", e)
                        }
                        ElfWriteError::Seek(err) => bun_core::pretty_errorln!(
                            "Error seeking to start of temporary file: {}",
                            err
                        ),
                        ElfWriteError::Write(err) => {
                            bun_core::pretty_errorln!("Error writing ELF file: {}", err)
                        }
                        ElfWriteError::Truncate(err) => {
                            bun_core::pretty_errorln!("Error truncating ELF file: {}", err)
                        }
                    }
                    return None;
                }
            };

            #[cfg(not(windows))]
            {
                bun_sys::c::fchmod(cloned_executable_fd.native(), 0o755);
            }
            return Some(());
        }
        _ => {
            if additions.needs_executable_format() {
                bun_core::pretty_errorln!(
                    "<r><red>error<r><d>:<r> this platform's executables cannot hold compiled code"
                );
                return None;
            }
            let bytes = payload.joined();
            let total_byte_count: usize;
            #[cfg(windows)]
            {
                total_byte_count = bytes.len()
                    + 8
                    + match Syscall::set_file_offset_to_end_windows(cloned_executable_fd) {
                        Ok(v) => v,
                        Err(e) => {
                            bun_core::pretty_errorln!(
                                "<r><red>error<r><d>:<r> failed to seek to end of temporary file\n{}",
                                e
                            );
                            return None;
                        }
                    };
            }
            #[cfg(not(windows))]
            {
                let seek_position: u64 = match Syscall::get_file_size(cloned_executable_fd) {
                    Ok(size) => size,
                    Err(err) => {
                        bun_core::pretty_errorln!("{}", err);
                        return None;
                    }
                };

                total_byte_count = seek_position as usize + bytes.len() + 8;

                // From https://man7.org/linux/man-pages/man2/lseek.2.html
                //
                //  lseek() allows the file offset to be set beyond the end of the
                //  file (but this does not change the size of the file).  If data is
                //  later written at this point, subsequent reads of the data in the
                //  gap (a "hole") return null bytes ('\0') until data is actually
                //  written into the gap.
                //
                if let Err(err) = Syscall::set_file_offset(cloned_executable_fd, seek_position) {
                    bun_core::pretty_errorln!(
                        "{}\nwhile seeking to end of temporary file (pos: {})",
                        err,
                        seek_position
                    );
                    return None;
                }
            }

            let mut remain: &[u8] = bytes;
            while !remain.is_empty() {
                match Syscall::write(cloned_executable_fd, remain) {
                    Ok(written) => remain = &remain[written..],
                    Err(err) => {
                        bun_core::pretty_errorln!(
                            "<r><red>error<r><d>:<r> failed to write to temporary file\n{}",
                            err
                        );
                        return None;
                    }
                }
            }

            // the final 8 bytes in the file are the length of the module graph with padding, excluding the trailer and offsets
            let _ = Syscall::write(cloned_executable_fd, &total_byte_count.to_ne_bytes());
            #[cfg(not(windows))]
            {
                bun_sys::c::fchmod(cloned_executable_fd.native(), 0o755);
            }

            return Some(());
        }
    }
}

use bun_core::Environment::OperatingSystem as CompileTargetOs;
pub use bun_options_types::compile_target::CompileTarget;

/// Moved up from `bun_options_types` (T3) so it can name
/// `bun_http::AsyncHTTP` directly
/// instead of routing through `extern "Rust"` shims; the only callers are the
/// two `download*` fns below in this crate.
pub(crate) fn download_to_path(
    target: &CompileTarget,
    env: &mut bun_dotenv::Loader,
    dest_z: &ZStr,
) -> crate::Result<()> {
    bun_http::http_thread::init(&Default::default());
    let mut refresher = bun_core::Progress::Progress::default();

    {
        refresher.refresh();

        // TODO: This is way too much code necessary to send a single HTTP request...
        let mut compressed_archive_bytes =
            Box::new(bun_core::MutableString::init(24 * 1024 * 1024));
        let mut url_buffer = [0u8; 2048];
        let url_str = match target.to_npm_registry_url(&mut url_buffer) {
            Ok(s) => s,
            Err(err) => {
                // Return error without printing - let caller decide how to handle
                return Err(err.into());
            }
        };
        let url_str_copy: Box<[u8]> = Box::from(url_str);
        let url = bun_url::URL::parse(&url_str_copy);
        {
            // The unconditional
            // `refresher.end()` below is sufficient: no fallible call sits between
            // `refresher.start` and it, so every exit path (including the
            // error returns after it) ends the node exactly once.
            let reject_unauthorized = env.get_tls_reject_unauthorized();
            refresher.start(b"Downloading", 0);

            let mut async_http = bun_http::AsyncHTTP::init_sync(
                bun_http::Method::GET,
                url,
                Default::default(),
                b"",
                b"",
                bun_http::ProxySettings::from_env(env),
                bun_http::FetchRedirect::Follow,
            );
            async_http.client.progress = Some(&mut refresher);
            async_http.client.flags.reject_unauthorized = reject_unauthorized;
            let send_result = async_http.send_sync(&mut compressed_archive_bytes);

            refresher.end();
            let status_code = send_result?.status_code() as u16;

            match status_code {
                404 => {
                    // Return error without printing - let caller handle the messaging
                    return Err(crate::Error::TargetNotFound);
                }
                403 | 429 | 499..=599 => {
                    // Return error without printing - let caller handle the messaging
                    return Err(crate::Error::NetworkError);
                }
                200 => {}
                _ => return Err(crate::Error::NetworkError),
            }
        }

        let mut tarball_bytes: Vec<u8> = Vec::new();
        {
            refresher.refresh();

            if compressed_archive_bytes.list.is_empty() {
                // Return error without printing - let caller handle the messaging
                return Err(crate::Error::InvalidResponse);
            }

            {
                use bun_zlib::{Inflater, inflate};
                refresher.start(b"Decompressing", 0);
                let status = Inflater::new(inflate::Container::ZlibOrGzip).inflate_to_vec(
                    &mut compressed_archive_bytes.list.as_slice(),
                    &mut tarball_bytes,
                    usize::MAX,
                );
                refresher.end();
                if status != Ok(inflate::Status::StreamEnd) {
                    return Err(crate::Error::InvalidResponse);
                }
            }
            refresher.refresh();

            {
                refresher.start(b"Extracting", 0);

                let mut tmpname_buf = [0u8; 1024];
                let tempdir_name = bun_sys::DeleteTreeOnDrop::new(
                    Fd::cwd(),
                    bun_fs::FileSystem::tmpname(b"tmp", &mut tmpname_buf, bun_core::fast_random())?,
                );
                let tmpdir = bun_sys::Dir::cwd()
                    .make_open_path(tempdir_name.as_bytes(), Default::default())?;
                let extract_res = bun_archive::Archiver::extract_to_dir(
                    tarball_bytes.as_slice(),
                    tmpdir.fd(),
                    None,
                    &mut (),
                    bun_archive::ExtractOptions {
                        // "package/bin"
                        depth_to_skip: 2,
                        ..Default::default()
                    },
                );
                if extract_res.is_err() {
                    refresher.end();
                    // Return error without printing - let caller handle the messaging
                    return Err(crate::Error::ExtractionFailed);
                }

                let mut did_retry = false;
                loop {
                    let src_name: &ZStr = if target.os == CompileTargetOs::Windows {
                        bun_core::zstr!("bun.exe")
                    } else {
                        bun_core::zstr!("bun")
                    };
                    let mv = bun_sys::move_file_z(tmpdir.fd(), src_name, Fd::INVALID, dest_z);
                    if mv.is_err() {
                        if !did_retry {
                            did_retry = true;
                            let dirname = path::dirname_or_root(dest_z.as_bytes());
                            if !dirname.is_empty() {
                                let _ = bun_sys::Dir::cwd().make_path(dirname);
                                continue;
                            }

                            // fallthrough, failed for another reason
                        }
                        refresher.end();
                        // Return error without printing - let caller handle the messaging
                        return Err(crate::Error::ExtractionFailed);
                    }
                    break;
                }
                refresher.end();
            }
            refresher.refresh();
        }
    }
    Ok(())
}

/// The bun executable a `--compile` build for `target` injects into: `self_exe_path` if given, this process for the
/// host target, otherwise the cached download of that platform's bun at this version (fetched now if missing).
pub fn target_executable(
    target: &CompileTarget,
    env: &mut bun_dotenv::Loader,
    self_exe_path: Option<&[u8]>,
) -> Result<bun_core::ZBox, CompileError> {
    Ok(if let Some(path) = self_exe_path {
        bun_core::ZBox::from_vec_with_nul(path.to_vec())
    } else if target.is_default() {
        match bun_core::self_exe_path() {
            Ok(p) => bun_core::ZBox::from_vec_with_nul(p.as_bytes().to_vec()),
            Err(e) => {
                return Err(CompileError::fmt(format_args!(
                    "failed to get self executable path: {}",
                    bstr::BStr::new(e.name())
                )));
            }
        }
    } else {
        let mut version_str: Vec<u8> = Vec::new();
        let _ = write!(&mut version_str, "{}", target);
        version_str.push(0);
        let version_zstr = ZStr::from_slice_with_nul(&version_str[..]);

        let mut needs_download: bool = true;
        let dest_z = match target.exe_path(version_zstr, env, &mut needs_download) {
            Ok(dest) => dest,
            Err(_) => {
                return Err(CompileError::fmt(format_args!(
                    "Cache directory path for '{}' is too long: {}",
                    target,
                    bstr::BStr::new(&bun_sys::fetch_cache_directory_path())
                )));
            }
        };

        if needs_download {
            if let Err(e) = download_to_path(target, env, &dest_z) {
                return Err(match e {
                    crate::Error::TargetNotFound => CompileError::fmt(format_args!(
                        "Target platform '{}' is not available for download. Check if this version of Bun supports this target.",
                        target
                    )),
                    crate::Error::NetworkError => CompileError::fmt(format_args!(
                        "Network error downloading executable for '{}'. Check your internet connection and proxy settings.",
                        target
                    )),
                    crate::Error::InvalidResponse => CompileError::fmt(format_args!(
                        "Downloaded file for '{}' appears to be corrupted. Please try again.",
                        target
                    )),
                    crate::Error::ExtractionFailed => CompileError::fmt(format_args!(
                        "Failed to extract executable for '{}'. The download may be incomplete.",
                        target
                    )),
                    _ => CompileError::fmt(format_args!(
                        "Failed to download '{}': {}",
                        target,
                        bstr::BStr::new(e.name())
                    )),
                });
            }
        }

        bun_core::ZBox::from_vec_with_nul(dest_z.as_bytes().to_vec())
    })
}

/// `--compile --bytecode` for another platform: that executable's builtins section (`bun_exe_format::builtins`), so
/// the bundler can generate bytecode for *its* internal modules. `Ok(None)` when the executable has no section this bun
/// can read; builtin bytecode is skipped then.
pub fn target_builtins(
    target: &CompileTarget,
    env: &mut bun_dotenv::Loader,
    self_exe_path: Option<&[u8]>,
) -> Result<Option<std::sync::Arc<[u8]>>, CompileError> {
    use bun_exe_format::builtins::{Builtins, BuiltinsError, find_section};
    let exe = target_executable(target, env, self_exe_path)?;
    let section = match with_executable_image(&exe, |image| {
        find_section(image).and_then(|(offset, length)| {
            let mut section = vec![0u8; length];
            if !(image.read)(offset, &mut section) {
                return Err(BuiltinsError::Invalid);
            }
            Builtins::parse(&section)?;
            Ok(section)
        })
    }) {
        Ok(section) => section,
        Err(e) => {
            return Err(CompileError::fmt(format_args!(
                "failed to read executable for '{}': {}",
                target, e
            )));
        }
    };
    match section {
        Ok(section) => Ok(Some(std::sync::Arc::from(section))),
        // No section (a bun from before there was one), a newer layout than this bun reads, or a container this reader
        // doesn't handle: its internal modules load from source. A section that is there but malformed is an error.
        Err(
            BuiltinsError::MissingSection
            | BuiltinsError::UnsupportedVersion
            | BuiltinsError::UnrecognizedExecutable,
        ) => Ok(None),
        Err(e) => Err(CompileError::fmt(format_args!(
            "failed to read the builtin modules of the executable for '{}': {}",
            target, e
        ))),
    }
}

/// The writer of ELF files takes the image from where it lies. Those of Mach-O and PE files make the whole file in one buffer.
fn place_of_image(
    target: &CompileTarget,
    program: Option<&CompiledProgramInput<'_>>,
) -> ImagePlace {
    match (target.os, program) {
        (CompileTargetOs::Linux | CompileTargetOs::Freebsd, Some(_)) => ImagePlace::OutsideGraph,
        _ => ImagePlace::InGraph,
    }
}

/// Resources that have grown move the sections behind them.
#[cfg(windows)]
fn write_unwind_rows(executable: &path::Path, rows: &PayloadRows) -> bool {
    let read = || {
        let bytes = bun_sys::File::read_from(Fd::cwd(), executable.as_bytes()).ok()?;
        bun_pe::PEFile::from_vec(bytes).ok()
    };
    let Some(mut file) = read() else {
        return false;
    };
    match file.write_payload_rows(rows) {
        Ok(true) => {}
        unchanged => return unchanged.is_ok(),
    }
    bun_sys::File::openat(Fd::cwd(), executable.as_bytes(), bun_sys::O::WRONLY, 0).is_ok_and(
        |output| {
            let mut writer = bun_sys::FileWriter(output.fd());
            file.write(&mut writer).is_ok()
        },
    )
}

/// In `root_dir`, or absolute where that's the working directory, which may change while the executable is written.
fn output_path(root_dir: Fd, outfile: &[u8]) -> Result<path::Path, CompileError> {
    // Off Windows the caller has opened its folder as `root_dir`.
    let name = if cfg!(windows) {
        outfile
    } else {
        bun_paths::basename(outfile)
    };
    if cfg!(not(windows)) && root_dir != Fd::cwd() {
        return Ok(path::Path::from(name));
    }
    let mut cwd_buf = bun_paths::path_buffer_pool::get();
    let len = bun_sys::getcwd(&mut cwd_buf).map_err(|err| {
        CompileError::fmt(format_args!(
            "failed to get the current directory: {}",
            bstr::BStr::new(err.name())
        ))
    })?;
    Ok(path::Path::resolve(&[&cwd_buf[..len], name]))
}

/// Writes `parts` where and as `to_executable` writes an executable.
pub(crate) fn write_in_place_of_executable(
    root_dir: Fd,
    outfile: &[u8],
    parts: &[&[u8]],
    mode: bun_sys::Mode,
) -> Result<(), CompileError> {
    let output_path = output_path(root_dir, outfile)?;
    let temporary = TemporaryExecutable::create_beside(&output_path, root_dir, None, mode)?;
    for part in parts {
        temporary.file.write_all(part).map_err(|err| {
            CompileError::fmt(format_args!(
                "failed to write {}: {}",
                bun_core::fmt::quote(outfile),
                bstr::BStr::new(err.name())
            ))
        })?;
    }
    temporary.move_to(&output_path, root_dir, outfile)
}

pub fn to_executable(
    target: &CompileTarget,
    output_files: &[OutputFile],
    root_dir: Fd,
    module_prefix: &[u8],
    outfile: &[u8],
    env: &mut bun_dotenv::Loader,
    output_format: Format,
    windows_options: &WindowsOptions,
    compile_exec_argv: &[u8],
    self_exe_path: Option<&[u8]>,
    flags: Flags,
    runtime_options: RuntimeOptions,
    additions: &mut ExecutableAdditions<'_, '_>,
) -> crate::Result<CompileResult> {
    let image_place = place_of_image(target, additions.compiled_program.as_deref());
    let GraphBytes { mut bytes, image } = match to_bytes(
        target,
        module_prefix,
        output_files,
        output_format,
        compile_exec_argv,
        flags,
        runtime_options,
        additions.compiled_program.as_deref(),
        image_place,
    ) {
        Ok(b) => b,
        Err(e) => {
            return Ok(CompileResult::fail_fmt(format_args!(
                "failed to generate module graph bytes: {}",
                bstr::BStr::new(e.name())
            )));
        }
    };
    if bytes.is_empty() {
        return Ok(CompileResult::fail(CompileErrorReason::NoOutputFiles));
    }
    if additions.compiled_program.is_some() {
        bun_aot::statistics::log_part_outside_stages("behind the engine: the payload");
    }
    // bytes drops at end of scope

    let self_exe = match target_executable(target, env, self_exe_path) {
        Ok(p) => p,
        Err(e) => return Ok(CompileResult::Err(e)),
    };

    let mut injection = additions.for_injection(image);
    let image_outside_graph = match image_place {
        ImagePlace::InGraph => None,
        ImagePlace::OutsideGraph => additions
            .compiled_program
            .as_deref_mut()
            .map(|program| &mut *program.image),
    };
    let mut payload = PayloadParts::new(&mut bytes, image, image_outside_graph);
    let output_path = match output_path(root_dir, outfile) {
        Ok(path) => path,
        Err(e) => return Ok(CompileResult::Err(e)),
    };
    // Not 0: WSL2 DrvFS re-checks the mode on ftruncate() (#40111).
    let mode = 0o600;
    let temporary =
        match TemporaryExecutable::create_beside(&output_path, root_dir, Some(&self_exe), mode) {
            Ok(temporary) => temporary,
            Err(e) => return Ok(CompileResult::Err(e)),
        };
    let injected = inject(
        &mut payload,
        &self_exe,
        windows_options,
        target,
        &temporary,
        &mut injection,
    );
    if injected.is_none() {
        // inject() has already printed the specific error.
        return Ok(CompileResult::fail_fmt(format_args!(
            "failed to write compiled executable {}",
            bstr::BStr::new(outfile)
        )));
    }
    let fd = temporary.file.fd();
    additions.details = injection.into_details(fd);
    debug_assert!(fd.kind() == bun_sys::FdKind::System);

    #[cfg(unix)]
    {
        // Set executable permissions (0o755 = rwxr-xr-x) - makes it executable for owner, readable/executable for group and others
        let _ = Syscall::fchmod(fd, 0o755);
    }

    if let Err(e) = temporary.move_to(&output_path, root_dir, outfile) {
        return Ok(CompileResult::Err(e));
    }

    #[cfg(windows)]
    {
        use bun_sys::windows;
        let dest_w = bun_sys::win32_path(&output_path, bun_sys::Tag::rename)?;

        // Set Windows icon and/or metadata using unified function
        if windows_options.icon.is_some()
            || windows_options.title.is_some()
            || windows_options.publisher.is_some()
            || windows_options.version.is_some()
            || windows_options.description.is_some()
            || windows_options.copyright.is_some()
        {
            // The file has been moved to dest_path
            let unwind_rows = match bun_sys::File::read_from(Fd::cwd(), output_path.as_bytes()) {
                Ok(bytes) => PayloadRows::find(&bytes),
                Err(err) => {
                    return Ok(CompileResult::fail_fmt(format_args!(
                        "failed to read {}: {}",
                        bstr::BStr::new(output_path.as_bytes()),
                        bstr::BStr::new(err.name())
                    )));
                }
            };
            if let Err(e) = windows::rescle::set_windows_metadata(
                &dest_w,
                windows_options.icon.as_deref(),
                windows_options.title.as_deref(),
                windows_options.publisher.as_deref(),
                windows_options.version.as_deref(),
                windows_options.description.as_deref(),
                windows_options.copyright.as_deref(),
            ) {
                return Ok(CompileResult::fail_fmt(format_args!(
                    "Failed to set Windows metadata: {}",
                    e
                )));
            }
            if unwind_rows.is_some_and(|rows| !write_unwind_rows(&output_path, &rows)) {
                return Ok(CompileResult::fail_fmt(format_args!(
                    "Failed to update the unwind information of {}",
                    bstr::BStr::new(output_path.as_bytes())
                )));
            }
        }
    }

    Ok(CompileResult::Success)
}

impl StandaloneModuleGraph {
    /// Loads the embedded graph and sets it globally. `Option` is outermost so that plain `bun` tests one tag.
    pub fn from_executable() -> Option<crate::Result<&'static StandaloneModuleGraph>> {
        #[cfg(target_os = "macos")]
        let data = macho::get_data();
        #[cfg(windows)]
        let data = pe::get_data();
        #[cfg(any(target_os = "linux", target_os = "android", target_os = "freebsd"))]
        let data = elf::get_data();
        #[cfg(not(any(
            target_os = "macos",
            windows,
            target_os = "linux",
            target_os = "android",
            target_os = "freebsd"
        )))]
        let data: Option<(*mut u8, usize)> = None;
        let (base, len) = data?;
        Self::from_payload(base, len, None).transpose()
    }

    /// For an executable that can run nothing but its embedded program, and found none.
    #[cold]
    #[inline(never)]
    pub fn exit_without_program() -> ! {
        match bun_core::self_exe_path() {
            Ok(exe) => bun_core::err_generic!(
                "{} is damaged. Its embedded program can't be read.",
                bun_core::fmt::quote(exe.as_bytes())
            ),
            Err(_) => bun_core::err_generic!(
                "This executable is damaged. Its embedded program can't be read."
            ),
        }
        bun_core::note!(
            "The download or copy was probably interrupted. Download or install it again."
        );
        bun_core::Global::exit(1);
    }

    /// `payload_file`: the file `base` was mapped from; `None` when it is a loaded section of this executable.
    pub(crate) fn from_payload(
        base: *mut u8,
        len: usize,
        payload_file: Option<ImageFile>,
    ) -> crate::Result<Option<&'static StandaloneModuleGraph>> {
        let Some(offsets) = Self::read_offsets(base, len) else {
            return Ok(None);
        };
        let graph = Self::from_bytes(base, len, offsets, payload_file)?;
        let graph = INSTANCE.get_or_init(|| graph);
        graph.prefetch_startup_pages();
        Ok(Some(graph))
    }

    fn read_offsets(base: *mut u8, len: usize) -> Option<Offsets> {
        let footer_len = size_of::<Offsets>() + TRAILER.len();
        if len < footer_len {
            bun_core::debug_warn!("bun standalone module graph is too small to be valid");
            return None;
        }
        // SAFETY: `[len - footer_len, len)` is in-bounds (checked above) and read-only: the view does
        // not span the writable bytecode region carried in `base`'s provenance.
        let footer = unsafe { core::slice::from_raw_parts(base.add(len - footer_len), footer_len) };
        if !footer.ends_with(TRAILER) {
            bun_core::debug_warn!("bun standalone module graph has invalid trailer");
            return None;
        }
        bun_core::read_prefix(footer)
    }

    /// Starts reading the payload pages the entry point's static import closure
    /// needs — its modules' bytecode (or source text when there is none), the
    /// internal-module bytecode and the string table, one run by construction
    /// (`to_bytes`) — so on a cold start the disk reads overlap JSC
    /// initialization instead of arriving one page fault at a time while the
    /// bytecode decodes. Pages already cached cost nothing; errors are ignored.
    /// `BUN_FEATURE_FLAG_DISABLE_STANDALONE_MADVISE=1` skips it.
    fn prefetch_startup_pages(&self) {
        if self.startup_module_count == 0
            || bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_DISABLE_STANDALONE_MADVISE::get()
                .unwrap_or(false)
        {
            return;
        }
        let startup = &self.files.values()[..self.startup_module_count as usize];
        let span = if startup.iter().any(|f| !f.bytecode.is_empty()) {
            // A linked payload follows the string table; its hot front is what any module reads at startup.
            let linked_hot = self.linked_bytecode_payload.map(|(payload, region_ends)| {
                // Heads of the modules the recorded run evaluated, then the function bodies it decoded.
                core::ptr::slice_from_raw_parts(payload.cast::<u8>(), region_ends[1] as usize)
            });
            address_span(
                startup
                    .iter()
                    .flat_map(|f| {
                        let own_bytecode = if self.linked_bytecode_payload.is_some() {
                            core::ptr::slice_from_raw_parts_mut(f.bytecode.cast::<u8>(), 0)
                        } else {
                            f.bytecode
                        };
                        [own_bytecode.cast_const(), f.module_info]
                    })
                    .chain(linked_hot)
                    .chain(
                        self.builtin_bytecode
                            .iter()
                            // (In a linked payload their hot part is in `linked_hot`.)
                            .filter(|_| self.linked_bytecode_payload.is_none())
                            .map(|&(_, bytes, _)| bytes.cast_const()),
                    )
                    .map(|bytes| (bytes.cast::<u8>(), bytes.len()))
                    .chain([(
                        self.bytecode_string_table.as_ptr(),
                        self.bytecode_string_table.len(),
                    )]),
            )
        } else {
            address_span(
                startup
                    .iter()
                    .map(|f| (f.contents().as_ptr(), f.contents().len())),
            )
        };
        let Some((lo, hi)) = span else {
            return;
        };
        #[cfg(target_os = "macos")]
        macho::read_ahead(lo, hi);
        #[cfg(any(target_os = "linux", target_os = "android", target_os = "freebsd"))]
        elf::read_ahead(lo, hi);
        #[cfg(windows)]
        let _ = (lo, hi);
    }

    /// Hint to the kernel that the embedded source text is unlikely to be
    /// accessed again after the entrypoint has been evaluated. Bun does not write
    /// to these pages, so any later read (lazy require, stack-trace source
    /// lookup, `Bun.embeddedFiles`) faults back in transparently from the
    /// executable on disk. On Linux and Android the hint is left out unless they
    /// are mapped from a file. Only the contiguous source-text run written by
    /// `to_bytes` is dropped: JSC keeps decoding function bodies out of the
    /// bytecode regions for the life of the process, and dropping those turns
    /// every first call into a page fault. Only applies when running as a
    /// compiled standalone binary; `BUN_FEATURE_FLAG_DISABLE_STANDALONE_MADVISE=1`
    /// skips the hint.
    #[cfg(any(target_os = "macos", target_os = "linux", target_os = "android"))]
    pub fn hint_source_pages_dont_need() {
        let Some(graph) = Self::get_ref() else {
            return;
        };
        if bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_DISABLE_STANDALONE_MADVISE::get()
            .unwrap_or(false)
        {
            return;
        }
        let Some((start, end)) = graph.source_text_pages() else {
            bun_core::scoped_log!(
                StandaloneModuleGraph,
                "hintSourcePagesDontNeed: no whole source-text page to drop"
            );
            return;
        };
        #[cfg(any(target_os = "linux", target_os = "android"))]
        if !elf::is_mapped_from_file(start, end) {
            bun_core::scoped_log!(
                StandaloneModuleGraph,
                "hintSourcePagesDontNeed: the source text is not known to be mapped from a file"
            );
            return;
        }

        // This is a best-effort hint, so call libc madvise directly and
        // just log on failure rather than treating errors as fatal.
        // SAFETY: start..end lies inside the mapped executable image, and
        // MADV_DONTNEED neither reads nor writes through it.
        let rc = unsafe {
            libc::madvise(
                start as *mut core::ffi::c_void,
                end - start,
                libc::MADV_DONTNEED,
            )
        };
        if rc != 0 {
            bun_core::scoped_log!(
                StandaloneModuleGraph,
                "hintSourcePagesDontNeed: madvise failed errno={}",
                bun_sys::last_errno()
            );
        } else {
            bun_core::scoped_log!(
                StandaloneModuleGraph,
                "hintSourcePagesDontNeed: MADV_DONTNEED {} bytes",
                end - start
            );
        }
    }

    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "android")))]
    pub fn hint_source_pages_dont_need() {}

    /// The whole pages covered by the files' `contents` regions: `(start, end)`
    /// rounded inward, or `None` when the run does not cover a full page or the
    /// payload was not written with `Flags::SOURCE_TEXT_CONTIGUOUS` (an older
    /// `bun build` interleaves bytecode with the source text).
    #[cfg(any(target_os = "macos", target_os = "linux", target_os = "android"))]
    fn source_text_pages(&self) -> Option<(usize, usize)> {
        if !self.flags.contains(Flags::SOURCE_TEXT_CONTIGUOUS) {
            return None;
        }
        let (lo, hi) = address_span(
            self.files
                .values()
                .iter()
                .map(|f| (f.contents().as_ptr(), f.contents().len())),
        )?;
        let page = bun_alloc::page_size();
        let start = (lo + page - 1) & !(page - 1);
        let end = hi & !(page - 1);
        (end > start).then_some((start, end))
    }
}

/// `[lo, hi)` covering every non-empty `(ptr, len)` region, or `None` if there is none.
fn address_span(regions: impl Iterator<Item = (*const u8, usize)>) -> Option<(usize, usize)> {
    let (lo, hi) = regions
        .filter(|&(_, len)| len != 0)
        .fold((usize::MAX, 0usize), |(lo, hi), (ptr, len)| {
            (lo.min(ptr as usize), hi.max(ptr as usize + len))
        });
    (lo < hi).then_some((lo, hi))
}

/// Writes the ahead-of-time bytecode of the internal modules, the shared
/// bytecode string table and the module-info string table. Returns the builtin
/// table (`u32 count`, then `count` × `{ u32 id, StringPointer bytes }`) and
/// the two string tables' pointers.
fn append_shared_bytecode(
    string_builder: &mut bun_core::StringBuilder,
    output_files: &[OutputFile],
    embed_prelinked_graph: bool,
    linked: bool,
) -> (Vec<u8>, StringPointer, StringPointer, StringPointer) {
    let mut builtin_bytecode_table: Vec<u8> = Vec::new();
    let mut count: u32 = 0;
    builtin_bytecode_table.extend_from_slice(&0u32.to_le_bytes());
    for output_file in output_files {
        if output_file.output_kind != options::OutputKind::BuiltinBytecode {
            continue;
        }
        let options::OutputFileValue::Buffer { bytes } = &output_file.value else {
            continue;
        };
        let Some(id) = core::str::from_utf8(&output_file.dest_path)
            .ok()
            .and_then(|s| s.parse::<u32>().ok())
        else {
            continue;
        };
        let pointer = if linked {
            // The cache-entry offset for now; `to_bytes` makes it a range of the payload once that is placed.
            StringPointer {
                offset: output_file.bytecode_entry_offset,
                length: 0,
            }
        } else {
            append_bytecode_aligned(string_builder, bytes)
        };
        builtin_bytecode_table.extend_from_slice(&id.to_le_bytes());
        builtin_bytecode_table.extend_from_slice(&pointer.offset.to_le_bytes());
        builtin_bytecode_table.extend_from_slice(&pointer.length.to_le_bytes());
        count += 1;
    }
    builtin_bytecode_table[0..4].copy_from_slice(&count.to_le_bytes());

    let mut bytecode_string_table_ptr = StringPointer::default();
    for output_file in output_files {
        if output_file.output_kind != options::OutputKind::BytecodeStringTable {
            continue;
        }
        let options::OutputFileValue::Buffer { bytes } = &output_file.value else {
            continue;
        };
        bytecode_string_table_ptr = append_bytecode_aligned(string_builder, bytes);
    }
    let mut module_info_string_table_ptr = StringPointer::default();
    if let Some(table) = output_files
        .iter()
        .find(|f| f.output_kind == options::OutputKind::ModuleInfoStringTable)
    {
        // 4-byte aligned at runtime (the section payload starts 8 bytes past a page boundary): JSC reads the slots in place.
        let padding = (4 - string_builder.len % 4) % 4;
        string_builder.writable()[0..padding].fill(0);
        string_builder.len += padding;
        module_info_string_table_ptr = string_builder.append_count(table.value.as_slice());
    }
    let mut prelinked_module_graph_ptr = StringPointer::default();
    if embed_prelinked_graph {
        if let Some(graph) = output_files
            .iter()
            .find(|f| f.output_kind == options::OutputKind::PrelinkedModuleGraph)
        {
            prelinked_module_graph_ptr =
                append_bytecode_aligned(string_builder, graph.value.as_slice());
        }
    }
    (
        builtin_bytecode_table,
        bytecode_string_table_ptr,
        module_info_string_table_ptr,
        prelinked_module_graph_ptr,
    )
}

/// What is appended next starts at a multiple of `alignment` once mapped. The section data begins 8 bytes after a page-aligned address (the length header).
fn align_next_append(string_builder: &mut bun_core::StringBuilder, alignment: usize) {
    let padding = (string_builder.len + size_of::<u64>()).next_multiple_of(alignment)
        - (string_builder.len + size_of::<u64>());
    string_builder.writable()[..padding].fill(0);
    string_builder.len += padding;
}

/// JSC reads cached bytecode in place and expects its start 128-byte aligned once mapped. The section data begins
/// 8 bytes after a page-aligned address (the length header), so the offset must be 120 mod 128.
fn append_bytecode_aligned(
    string_builder: &mut bun_core::StringBuilder,
    bytecode: &[u8],
) -> StringPointer {
    let target_mod: usize = 128 - size_of::<u64>();
    let current_mod = string_builder.len % 128;
    let padding = if current_mod <= target_mod {
        target_mod - current_mod
    } else {
        128 - current_mod + target_mod
    };
    let writable = string_builder.writable();
    writable[0..padding].fill(0);
    string_builder.len += padding;
    let aligned_offset = string_builder.len;
    string_builder.writable()[0..bytecode.len()].copy_from_slice(bytecode);
    string_builder.len += bytecode.len();
    StringPointer {
        offset: aligned_offset as u32,
        length: bytecode.len() as u32,
    }
}

/// Source map serialization in the bundler is specially designed to be
/// loaded in memory as is. Source contents are compressed with ZSTD to
/// reduce the file size, and mappings are stored as an InternalSourceMap
/// blob (varint deltas + sync points) so lookups need no decode pass.
pub(crate) fn serialize_json_source_map_for_standalone(
    header_list: &mut Vec<u8>,
    string_payload: &mut Vec<u8>,
    json_source: &[u8],
) -> crate::Result<()> {
    use bun_ast::ExprData as AstData;

    let json_src = bun_ast::Source::init_path_string("sourcemap.json", json_source);
    let log = bun_ast::Log::init();

    // the allocator given to the JS parser is not respected for all parts
    // of the parse, so we need to remember to reset the ast store
    let _reset_guard = bun_ast::StoreResetGuard::new();

    let parsed = bun_parsers::json::ParsedJson::parse_json(&json_src, &log)
        .map_err(|_| crate::Error::InvalidSourceMap)?;
    let json = parsed.root;

    let mappings_str = json
        .get(b"mappings")
        .ok_or(crate::Error::InvalidSourceMap)?;
    let map_vlq: &[u8] = mappings_str
        .as_utf8_string_literal()
        .ok_or(crate::Error::InvalidSourceMap)?;
    let sources_content = match json
        .get(b"sourcesContent")
        .ok_or(crate::Error::InvalidSourceMap)?
        .data
    {
        AstData::EArrayJSON(arr) => arr,
        _ => return Err(crate::Error::InvalidSourceMap),
    };
    let sources_content = sources_content.get();
    let sources_paths = match json
        .get(b"sources")
        .ok_or(crate::Error::InvalidSourceMap)?
        .data
    {
        AstData::EArrayJSON(arr) => arr,
        _ => return Err(crate::Error::InvalidSourceMap),
    };
    let sources_paths = sources_paths.get();
    if sources_content.items().len() != sources_paths.items().len() {
        return Err(crate::Error::InvalidSourceMap);
    }

    let map_blob = SourceMap::internal_source_map::from_vlq(map_vlq)
        .map_err(|_| crate::Error::InvalidSourceMap)?;

    // Every offset/length in the serialized map is a u32 `StringPointer`;
    // anything that cannot be represented is a build error, not a crash.
    let header = SourceMap::SerializedSourceMap::Header {
        source_files_count: u32::try_from(sources_paths.items().len())
            .map_err(|_| crate::Error::SourceMapTooLarge)?,
        map_bytes_length: u32::try_from(map_blob.len())
            .map_err(|_| crate::Error::SourceMapTooLarge)?,
    };
    header_list.extend_from_slice(bun_core::bytes_of(&header));

    let string_payload_start_location = size_of_val(&header)
        + size_of::<StringPointer>() * sources_content.items().len() * 2 // path + source
        + map_blob.len();

    for item in sources_paths.items() {
        let decoded = item.as_str().ok_or(crate::Error::InvalidSourceMap)?;

        let offset = string_payload.len();
        string_payload.extend_from_slice(decoded);

        let slice = StringPointer {
            offset: u32::try_from(offset + string_payload_start_location)
                .map_err(|_| crate::Error::SourceMapTooLarge)?,
            length: u32::try_from(string_payload.len() - offset)
                .map_err(|_| crate::Error::SourceMapTooLarge)?,
        };
        header_list.extend_from_slice(&slice.offset.to_le_bytes());
        header_list.extend_from_slice(&slice.length.to_le_bytes());
    }

    for item in sources_content.items() {
        let utf8 = item.as_str().ok_or(crate::Error::InvalidSourceMap)?;

        let offset = string_payload.len();

        // Not just what this one needs, as more follow.
        string_payload
            .reserve(bun_zstd::compress_bound(utf8.len()).ok_or(crate::Error::SourceMapTooLarge)?);
        if let Err(err) = bun_zstd::compress_append(string_payload, utf8, 1) {
            Output::panic(format_args!(
                "Unexpected error compressing sourcemap: {err}"
            ));
        }

        let slice = StringPointer {
            offset: u32::try_from(offset + string_payload_start_location)
                .map_err(|_| crate::Error::SourceMapTooLarge)?,
            length: u32::try_from(string_payload.len() - offset)
                .map_err(|_| crate::Error::SourceMapTooLarge)?,
        };
        header_list.extend_from_slice(&slice.offset.to_le_bytes());
        header_list.extend_from_slice(&slice.length.to_le_bytes());
    }

    header_list.extend_from_slice(&map_blob);

    debug_assert!(header_list.len() == string_payload_start_location);
    Ok(())
}
