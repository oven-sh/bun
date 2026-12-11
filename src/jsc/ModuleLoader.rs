//! The `ModuleLoader` struct, `FetchFlags`, and the builtin-module lookup
//! helpers. `fetch_without_on_load_plugins` / `fetch_builtin_module` and the
//! `Bun__transpile*` / `Bun__resolve*` C++ entry points live in
//! `bun_runtime::jsc_hooks` (they reach into `node::fs`, the transpiler, and
//! the standalone graph); this crate calls the first two through link-time
//! `declare_linked!` decls.

use bun_alloc::Arena as ArenaAllocator;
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
}

static IS_ALLOWED_TO_USE_INTERNAL_TESTING_APIS: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);

#[inline]
pub fn set_is_allowed_to_use_internal_testing_apis(v: bool) {
    IS_ALLOWED_TO_USE_INTERNAL_TESTING_APIS.store(v, core::sync::atomic::Ordering::Relaxed);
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
    }
}

#[inline]
pub fn bun_aliases_get(name: &[u8]) -> Option<bun_resolve_builtins::Alias> {
    HardcodedModule::Alias::get(name, bun_ast::Target::Bun, alias_cfg())
}

/// Node's `--expose-internals`.
pub fn exposed_internal_tag(spec: &[u8]) -> Option<(Vec<u8>, crate::ResolvedSourceTag)> {
    let rest = spec.strip_prefix(b"internal/")?;
    if !bun_resolve_builtins::expose_internals_enabled()
        || bun_removable_features::is_removed(bun_removable_features::Feature::InternalForTesting)
    {
        return None;
    }
    let mut name = Vec::with_capacity(b"internal:".len() + rest.len());
    name.extend_from_slice(b"internal:");
    name.extend_from_slice(rest);
    let tag = crate::ResolvedSourceTag::try_from_name(&name)?;
    Some((name, tag))
}

/// C++ entry point: whether `str` names a builtin module.
/// `bun test`'s stand-ins for packages ("vitest", "@jest/globals", "bun:test/vitest") don't count.
// HOST_EXPORT(ModuleLoader__isBuiltin, c)
pub fn is_builtin(str: &[u8]) -> bool {
    (str != b"bun:test/vitest"
        && HardcodedModule::Alias::has(str, bun_ast::Target::Bun, Default::default()))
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

/// The module key that [`bun_ast::import_record::VITEST_WITH_CHAI`] resolves to for an importing file whose chai is the
/// file at the absolute path `chai`. The path is percent-encoded: a key that contains `/node_modules/` is a file of a
/// package to the module mocks, and the `&actual` that they add to a key must end the path.
pub fn vitest_with_chai_key(chai: &[u8]) -> bun_core::String {
    let name = bun_ast::import_record::VITEST_WITH_CHAI;
    let mut key = Vec::with_capacity(name.len() + 1 + chai.len());
    key.extend_from_slice(name);
    key.push(b'?');
    bun_core::strings::percent_encode_uri_component(chai, &mut key);
    bun_core::String::clone_latin1(&key)
}

/// C++ entry point: the source text of the module at `key` when [`vitest_with_chai_key`] made it, or else a dead string.
/// The module is "bun:test/vitest" and the `assert` and `should` of the chai that the key names.
#[unsafe(no_mangle)]
extern "C" fn Bun__sourceOfVitestWithChai(key: &bun_core::String) -> bun_core::String {
    if !key.starts_with_ascii(bun_ast::import_record::VITEST_WITH_CHAI) {
        return bun_core::String::DEAD;
    }
    let key = key.to_utf8();
    let Some(chai) = key.slice()[bun_ast::import_record::VITEST_WITH_CHAI.len()..]
        .strip_prefix(b"?")
        .and_then(|path| path.split(|&byte| byte == b'&').next())
    else {
        return bun_core::String::DEAD;
    };
    let chai = bun_url::PercentEncoding::decode_lenient_alloc(chai);
    let mut text = Vec::new();
    text.extend_from_slice(
        b"export * from \"bun:test/vitest\";export { default } from \"bun:test/vitest\";export { assert, should } from ",
    );
    bun_core::printer::json_stringify(&chai, &mut text);
    text.push(b';');
    bun_core::String::clone_utf8(&text)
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
    let loader =
        match type_attribute.and_then(|attribute| Loader::from_string(&attribute.to_utf8())) {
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
                match global
                    .bun_vm()
                    .transpiler
                    .get()
                    .options
                    .loader(bun_resolver::fs::PathName::init(filename.slice()).ext)
                {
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
        if !ext.is_empty()
            && (ext[0].is_ascii_lowercase() || ext[0].is_ascii_uppercase() || ext[0] > 127)
        {
            return true;
        }
    }
    !bun_paths::is_absolute(specifier)
        && bun_core::strings::index_of_char_usize(specifier, b':').is_some()
}
