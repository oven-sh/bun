//! The `ModuleLoader` struct, `FetchFlags`, and the builtin-module lookup
//! helpers. `fetch_without_on_load_plugins` / `fetch_builtin_module` and the
//! `Bun__transpile*` / `Bun__resolve*` C++ entry points live in
//! `bun_runtime::jsc_hooks` (they reach into `node::fs`, the transpiler, and
//! the standalone graph); this crate calls the first two through link-time
//! `declare_linked!` decls.

use bun_alloc::Arena as ArenaAllocator;
use bun_collections::StringHashMap;
use bun_options_types::LoaderExt as _;

use crate::virtual_machine::{MAIN_FILE_NAME, MainEntryPoint, VirtualMachine};
use crate::{self as jsc, ErrorableResolvedSource, JSGlobalObject, JSValue, ResolvedSource};

// Re-exports.
pub use crate::runtime_transpiler_store::RuntimeTranspilerStore;
pub use bun_resolve_builtins::HardcodedModule;
pub use bun_resolver::node_fallbacks;

bun_core::declare_scope!(ModuleLoader, hidden);

#[derive(Default)]
pub struct ModuleLoader {
    pub transpile_source_code_arena: crate::JsCell<Option<Box<ArenaAllocator>>>,
    /// Taken while a module is printed, and put back so that the next one reuses its buffer.
    pub source_code_printer: core::cell::Cell<Option<Box<bun_js_printer::BufferPrinter>>>,
    pub eval_source: core::cell::OnceCell<Box<bun_ast::Source<'static>>>,
    /// User's `-e` bytes under `--interactive` (see `Eval::interactive_script`).
    pub interactive_eval_script: core::cell::Cell<Option<&'static [u8]>>,
    pub source_files: SourceFiles,
}

static IS_ALLOWED_TO_USE_INTERNAL_TESTING_APIS: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);

#[inline]
pub fn set_is_allowed_to_use_internal_testing_apis(v: bool) {
    IS_ALLOWED_TO_USE_INTERNAL_TESTING_APIS.store(v, core::sync::atomic::Ordering::Relaxed);
    if v {
        bun_resolve_builtins::set_resolves_internal_as_package(false);
    }
}

/// Whether `bun:internal-for-testing` resolves: `--expose-internals` in release builds, always in debug builds.
#[inline]
pub fn is_allowed_to_use_internal_testing_apis() -> bool {
    (bun_core::env::IS_DEBUG
        || IS_ALLOWED_TO_USE_INTERNAL_TESTING_APIS.load(core::sync::atomic::Ordering::Relaxed))
        && !bun_removable_features::is_removed(bun_removable_features::Feature::InternalForTesting)
}

impl ModuleLoader {
    /// This must be called after calling transpileSourceCode
    pub(crate) fn reset_arena(&self) {
        // PERF: this unconditionally calls `reset()`. Per
        // `MimallocArena::reset_retain_with_limit`'s doc comment, the
        // "mimalloc's segment cache keeps pages warm anyway" theory behind
        // unconditional `reset()` proved wrong (purged pages get re-committed
        // and re-zeroed each cycle), which is why the cap-gated retain exists
        // and the other call sites use `reset_retain_with_limit(8 MiB)`.
        // Switching to the retain-with-limit form (when not in smol mode) is
        // a perf-sensitive change that
        // needs benchmarking (transpile arena RSS vs cycle cost), so it is
        // tracked as a dedicated work order rather than changed inline.
        self.transpile_source_code_arena.with_mut(|arena| {
            if let Some(arena) = arena {
                arena.reset();
            }
        });
    }
}

/// Calls [`ModuleLoader::reset_arena`] when dropped.
#[must_use = "dropping immediately resets the arena before transpilation"]
pub struct ArenaResetGuard<'a>(&'a VirtualMachine);

impl<'a> ArenaResetGuard<'a> {
    #[inline]
    pub fn new(vm: &'a VirtualMachine) -> Self {
        Self(vm)
    }
}

impl Drop for ArenaResetGuard<'_> {
    #[inline]
    fn drop(&mut self) {
        self.0.module_loader.reset_arena();
    }
}

/// Dumps the module source to a file in /tmp/bun-debug-src/{filepath}
#[derive(Copy, Clone, PartialEq, Eq)]
pub enum FetchFlags {
    Transpile,
    PrintSource,
}

impl FetchFlags {
    pub const fn disable_transpiling(self) -> bool {
        !matches!(self, FetchFlags::Transpile)
    }
}

bun_core::declare_linked! {
    /// Defined in `bun_runtime::jsc_hooks`.
    pub(crate) fn fetch_without_on_load_plugins(
        jsc_vm: &VirtualMachine,
        global_object: &JSGlobalObject,
        specifier: &bun_core::String,
        referrer: &bun_core::String,
        loader: Option<bun_ast::Loader>,
        log: &bun_ast::Log,
        flags: FetchFlags,
    ) -> crate::CrateResult<ResolvedSource>;
    /// Defined in `bun_runtime::jsc_hooks`. `None` when the specifier is not a
    /// builtin / standalone-graph module.
    fn __bun_fetch_builtin_module(
        jsc_vm: &VirtualMachine,
        global: &JSGlobalObject,
        specifier: &bun_core::String,
    ) -> Option<ResolvedSource>;
}

unsafe extern "C" {
    fn Bun__throwIfModuleIsRemoved(
        global: &JSGlobalObject,
        feature: u16,
        specifier: *const u8,
        length: usize,
        code: jsc::ErrCode,
    ) -> bool;
    safe fn Bun__createModuleNotCompiledInError(
        global: &JSGlobalObject,
        code: jsc::ErrCode,
        specifier: &bun_core::String,
    ) -> JSValue;
    safe fn Bun__refusesCodeOutsideExecutable(global: &JSGlobalObject) -> bool;
    safe fn Bun__isCompiledProgramFile(path: &bun_core::String) -> bool;
}

fn module_removal(module: &[u8]) -> bun_removable_features::Removal {
    if !bun_removable_features::is_trimmed() {
        return bun_removable_features::Removal::Present;
    }
    crate::ResolvedSourceTag::try_from_name(module)
        .and_then(crate::ResolvedSourceTag::feature)
        .map_or(
            bun_removable_features::Removal::Present,
            bun_removable_features::removal_of,
        )
}

pub fn module_not_compiled_in_error(
    global: &JSGlobalObject,
    code: jsc::ErrCode,
    specifier: &bun_core::String,
) -> JSValue {
    Bun__createModuleNotCompiledInError(global, code, specifier)
}

fn error_if_removed(global: &JSGlobalObject, module: &[u8], code: jsc::ErrCode) -> Option<JSValue> {
    if !is_module_removed(module) {
        return None;
    }
    let feature = crate::ResolvedSourceTag::try_from_name(module)?.feature()?;
    // SAFETY: `module` outlives the call, which copies the bytes into the message.
    let has_thrown = unsafe {
        Bun__throwIfModuleIsRemoved(global, feature.index(), module.as_ptr(), module.len(), code)
    };
    has_thrown.then(|| global.take_error(jsc::JsError::Thrown))
}

pub fn is_module_removed(module: &[u8]) -> bool {
    module_removal(module) != bun_removable_features::Removal::Present
}

#[unsafe(no_mangle)]
extern "C" fn Bun__fetchBuiltinModule(
    jsc_vm: &VirtualMachine,
    global_object: &JSGlobalObject,
    specifier: &bun_core::String,
    is_commonjs_require: bool,
    ret: &mut ErrorableResolvedSource,
) -> bool {
    jsc::mark_binding();
    let code = if is_commonjs_require {
        jsc::ErrCode::MODULE_NOT_FOUND
    } else {
        jsc::ErrCode::ERR_MODULE_NOT_FOUND
    };
    // The helpers of the bundler are served as text, unless they are compiled with the program: then everybody gets that one module.
    // So is the module that stands for a compiled entry point.
    let is_compiled_with_program = match specifier.to_utf8().slice() {
        b"bun:wrap" => true,
        MAIN_FILE_NAME => {
            jsc_vm.main_entry_point.get() == MainEntryPoint::Compiled
                && !alias_cfg().rewrite_jest_for_tests
        }
        _ => false,
    };
    if is_compiled_with_program {
        if Bun__isCompiledProgramFile(specifier) {
            return false;
        }
        if Bun__refusesCodeOutsideExecutable(global_object) {
            *ret = ErrorableResolvedSource::err(module_not_compiled_in_error(
                global_object,
                code,
                specifier,
            ));
            return true;
        }
    }
    if bun_removable_features::is_trimmed()
        && let Some(error) = error_if_removed(global_object, specifier.to_utf8().slice(), code)
    {
        *ret = ErrorableResolvedSource::err(error);
        return true;
    }
    match __bun_fetch_builtin_module(jsc_vm, global_object, specifier) {
        Some(resolved) => {
            *ret = ErrorableResolvedSource::ok(resolved);
            true
        }
        None => false,
    }
}

/// Under `bun test`, "vitest" and "@jest/globals" resolve to builtin modules.
#[inline]
pub fn alias_cfg() -> bun_resolve_builtins::Cfg {
    bun_resolve_builtins::Cfg {
        rewrite_jest_for_tests: crate::virtual_machine::isBunTest
            .load(core::sync::atomic::Ordering::Relaxed),
        is_for_runtime: true,
    }
}

#[inline]
pub fn bun_aliases_get(name: &[u8]) -> Option<bun_resolve_builtins::Alias> {
    HardcodedModule::Alias::get(name, bun_ast::Target::Bun, alias_cfg())
}

#[unsafe(no_mangle)]
extern "C" fn Bun__exposesInternals() -> bool {
    bun_resolve_builtins::expose_internals_enabled()
}

/// Node's `--expose-internals`.
pub fn exposed_internal_tag(spec: &[u8]) -> Option<(Vec<u8>, crate::ResolvedSourceTag)> {
    let rest = spec.strip_prefix(b"internal/")?;
    if !bun_resolve_builtins::expose_internals_enabled()
        || bun_removable_features::is_removed(bun_removable_features::Feature::InternalForTesting)
    {
        return None;
    }
    // `test/exposed` has the modules of Node whose parts are in other places here.
    [&b"internal:test/exposed/"[..], b"internal:"]
        .into_iter()
        .find_map(|prefix| {
            let name = [prefix, rest].concat();
            let tag = crate::ResolvedSourceTag::try_from_name(&name)?;
            Some((name, tag))
        })
}

/// C++ entry point: whether `str` names a builtin module.
/// `bun test`'s stand-ins for packages ("vitest", "@jest/globals", "bun:test/vitest") don't count.
// HOST_EXPORT(ModuleLoader__isBuiltin, c)
pub fn is_builtin(str: &[u8]) -> bool {
    let cfg = bun_resolve_builtins::Cfg {
        rewrite_jest_for_tests: false,
        is_for_runtime: true,
    };
    (str != b"bun:test/vitest" && HardcodedModule::Alias::has(str, bun_ast::Target::Bun, cfg))
        || exposed_internal_tag(str).is_some()
}

/// Module loader resolve hook: index into the codegen'd `Bun::builtinModuleKeys` of the canonical key a builtin alias
/// (`"path"`, `"node:path"`, `"bun:sqlite"`) resolves to, or -1.
// HOST_EXPORT(ModuleLoader__builtinAliasIndex, c)
pub fn builtin_alias_index(str: &[u8]) -> i32 {
    bun_aliases_get(str)
        .and_then(|alias| crate::builtin_module_key_index::get(alias.path.as_bytes()))
        .map_or(-1, i32::from)
}

/// C++ entry point: picks the loader when a plugin returns contents without one, from the import's `type` attribute or
/// else the file extension. Returns `_none` for a `type` whose loader reads the path rather than the contents.
#[unsafe(no_mangle)]
extern "C" fn Bun__getDefaultLoader(
    global: &JSGlobalObject,
    str: &bun_core::String,
    type_attribute: Option<&bun_core::String>,
) -> bun_options_types::schema::api::Loader {
    use bun_ast::Loader;
    use bun_options_types::schema::api;
    let filename = str.to_utf8();
    let loader = match type_attribute
        .and_then(|attribute| Loader::from_type_attribute(&attribute.to_utf8()))
    {
        Some(
            Loader::File
            | Loader::Wasm
            | Loader::Napi
            | Loader::Base64
            | Loader::Dataurl
            | Loader::Bunsh
            | Loader::Sqlite
            | Loader::SqliteEmbedded
            | Loader::Html,
        ) => return api::Loader::_none,
        Some(loader) => loader,
        None => {
            let ext = bun_resolver::fs::PathName::init(filename.slice()).ext;
            let loaded_as = (global.bun_vm().transpiler)
                .with_loaders(|loaders| loaders.get(ext).copied())
                .unwrap_or(Loader::File);
            let loader = match loaded_as {
                // As in `loader_for_path`, only the bundler copies a file.
                Loader::Copy => Loader::from_string(ext).unwrap_or(Loader::File),
                loader => loader,
            };
            match loader {
                Loader::File | Loader::Bunsh => Loader::Js,
                loader => loader,
            }
        }
    };
    match loader {
        // `to_api` would turn it into `json`.
        Loader::Jsonc => api::Loader::jsonc,
        loader => loader.to_api(),
    }
}

/// What tells whether a file has changed.
struct SourceFileState {
    /// Nanoseconds since 1970.
    modified_at: i64,
    changed_at: i64,
    size: i64,
    /// False if the file was written so shortly before that another write could leave it with the same times.
    is_settled: bool,
}

impl SourceFileState {
    fn read(path: &[u8]) -> Option<Self> {
        const SECOND: i64 = 1_000_000_000;
        let stat = crate::resolver_jsc::stat(path)?;
        let stat = bun_sys::PosixStat::init(&stat);
        let nanoseconds =
            |time: bun_core::Timespec| time.sec.saturating_mul(SECOND).saturating_add(time.nsec);
        let (modified_at, changed_at) = (nanoseconds(stat.mtime()), nanoseconds(stat.ctime()));
        // The clock that the times of a file come from ticks every 10 ms on some Linux machines and every 16 ms on Windows. Some
        // file systems store whole seconds only, and FAT every other one.
        let has_fractions = modified_at % SECOND != 0 && changed_at % SECOND != 0;
        let longest_tick = if has_fractions {
            SECOND / 50
        } else {
            2 * SECOND
        };
        let last_change = modified_at.max(changed_at);
        Some(Self {
            modified_at,
            changed_at,
            size: i64::try_from(stat.size).unwrap_or(i64::MAX),
            is_settled: i128::from(last_change.saturating_add(longest_tick))
                < bun_core::time::nano_timestamp(),
        })
    }

    fn equals(&self, now: &Self) -> bool {
        (self.modified_at, self.changed_at, self.size)
            == (now.modified_at, now.changed_at, now.size)
    }
}

struct SourceFile {
    /// `None`: the module's key is the path. It isn't for `import("./file.ts?1")`.
    path: Option<Box<[u8]>>,
    before_read: Option<SourceFileState>,
    /// How many threads read it.
    loads_on_threads: u32,
}

/// The files of the modules in `IsolatedModuleCache`, by the module's key. Only `bun test --isolate` fills it.
#[derive(Default)]
pub struct SourceFiles(jsc::JsCell<StringHashMap<SourceFile>>);

impl SourceFiles {
    /// Call before the file is read. The state from before its first load stays until `forget_changed`, so it's older than every
    /// text that has been read, also if several loads overlap.
    pub fn note_load(&self, key: &[u8], path: &[u8]) {
        if !bun_paths::is_absolute::<u8>(path) {
            return;
        }
        self.0.with_mut(|files| {
            files.entry_ref(key).or_insert_with(|| SourceFile {
                path: (key != path).then(|| Box::from(path)),
                before_read: SourceFileState::read(path),
                loads_on_threads: 0,
            });
        });
    }

    /// A thread is to read the file. If this gives true, `did_load_on_thread` has to follow once the text is in the cache.
    pub(crate) fn will_load_on_thread(&self, key: &[u8]) -> bool {
        self.0.with_mut(|files| {
            let file = files.get_mut(key);
            file.map(|file| file.loads_on_threads += 1).is_some()
        })
    }

    pub(crate) fn did_load_on_thread(&self, key: &[u8]) {
        self.0.with_mut(|files| {
            if let Some(file) = files.get_mut(key) {
                file.loads_on_threads -= 1;
            }
        });
    }

    /// The next load notes the state anew, and the file is read again only once for each change. While a thread reads it, the
    /// state stays: the text from before the change can still get into the cache.
    fn forget_changed(&self, key: &[u8]) {
        self.0.with_mut(|files| {
            if files
                .get(key)
                .is_some_and(|file| file.loads_on_threads == 0)
            {
                files.remove(key);
            }
        });
    }

    /// False also if it can't be told.
    fn is_unchanged(&self, key: &[u8]) -> bool {
        if !bun_paths::is_absolute::<u8>(key) {
            return true;
        }
        self.0.get().get(key).is_some_and(|file| {
            let before = file.before_read.as_ref();
            before.filter(|it| it.is_settled).is_some_and(|before| {
                SourceFileState::read(file.path.as_deref().unwrap_or(key))
                    .is_some_and(|now| before.equals(&now))
            })
        })
    }
}

/// C++ entry point. See `IsolatedModuleCache::didUnloadModule`.
#[unsafe(no_mangle)]
extern "C" fn Bun__VM__isSourceFileUnchanged(vm: &VirtualMachine, key: &bun_core::String) -> bool {
    let (files, key) = (&vm.module_loader.source_files, key.to_utf8());
    let is_unchanged = files.is_unchanged(&key);
    if !is_unchanged {
        files.forget_changed(&key);
    }
    is_unchanged
}

/// C++ entry point: `IsolatedModuleCache`'s key for plugin-supplied contents and their loader. Never 0.
#[unsafe(no_mangle)]
extern "C" fn Bun__hashPluginContents(contents: &bun_core::EncodedSlice, loader: u8) -> u64 {
    let encoding = (u64::from(contents.is_16bit()) << 1) | u64::from(contents.is_utf8());
    bun_wyhash::hash_with_seed((u64::from(loader) << 2) | encoding, contents.byte_slice()) | 1
}

pub(crate) fn namespace_and_path(specifier: &[u8]) -> (&[u8], &[u8]) {
    let namespace = extract_namespace(specifier);
    if namespace.is_empty() {
        (namespace, specifier)
    } else {
        (namespace, &specifier[namespace.len() + 1..])
    }
}

pub(crate) fn on_load_namespace_and_path(key: &[u8]) -> Option<(&[u8], &[u8])> {
    has_extension_or_namespace(key).then(|| namespace_and_path(key))
}

/// C++ entry point: length of `key`'s `onLoad` namespace (0 for `file`), or -1 if no `onLoad` runs for it.
#[unsafe(no_mangle)]
extern "C" fn Bun__onLoadNamespaceLength(key: &bun_core::String) -> i32 {
    match on_load_namespace_and_path(&key.to_utf8()) {
        // Plugin namespaces are ASCII, so the UTF-8 byte length is also the length in `key`.
        Some((namespace, _)) if namespace.is_ascii() => {
            i32::try_from(namespace.len()).unwrap_or(-1)
        }
        _ => -1,
    }
}

/// The `namespace:` prefix of `specifier`, or `b""` if it has none
/// (Windows drive-letter prefixes are not namespaces).
fn extract_namespace(specifier: &[u8]) -> &[u8] {
    let Some(colon) = bun_core::strings::index_of_char_usize(specifier, b':') else {
        return b"";
    };
    if cfg!(windows)
        && colon == 1
        && specifier.len() > 3
        && bun_paths::is_sep(specifier[2])
        && ((specifier[0] > b'a' && specifier[0] < b'z')
            || (specifier[0] > b'A' && specifier[0] < b'Z'))
    {
        return b"";
    }
    &specifier[..colon]
}

pub(crate) fn has_extension_or_namespace(specifier: &[u8]) -> bool {
    if let Some(last_dot) = bun_core::strings::last_index_of_char(specifier, b'.') {
        let ext = &specifier[last_dot + 1..];
        // '.' followed by either a letter or a non-ascii character
        // maybe there are non-ascii file extensions?
        // we mostly want to cheaply rule out "../" and ".." and "./"
        if matches!(ext.first(), Some(b'a'..=b'z' | b'A'..=b'Z' | 128..)) {
            return true;
        }
    }
    !bun_paths::is_absolute(specifier)
        && bun_core::strings::index_of_char_usize(specifier, b':').is_some()
}
