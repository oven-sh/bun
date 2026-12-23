//! Host fns / C++ exports of the resolver for `node:module`. Lives here so
//! `resolver/` has no JSC references.

use crate::HostReturn as _;

use crate::bindgen::JsScope;
use crate::bun_string_jsc::create_utf8_for_js;
use crate::{JSGlobalObject, JSValue, JsError, JsResult};
use bun_core::{String as BunString, strings};
use bun_options_types::bundle_enums::ModuleType;
use bun_paths::Path;
use bun_resolver::StandaloneModuleGraph as _;
use bun_resolver::node_error::{Importer, NodeError};

pub(crate) fn node_module_paths(path: &BunString) -> Vec<BunString> {
    crate::mark_binding!();
    node_module_paths_list(path, false)
}

fn throw_node_error(global: &JSGlobalObject, error: &NodeError, specifier: &[u8]) -> JsError {
    use crate::ErrorCode as Code;
    let code = match error.code {
        "ERR_INVALID_MODULE_SPECIFIER" => Code::ERR_INVALID_MODULE_SPECIFIER,
        "ERR_INVALID_PACKAGE_CONFIG" => Code::ERR_INVALID_PACKAGE_CONFIG,
        "ERR_INVALID_PACKAGE_TARGET" => Code::ERR_INVALID_PACKAGE_TARGET,
        "ERR_PACKAGE_IMPORT_NOT_DEFINED" => Code::ERR_PACKAGE_IMPORT_NOT_DEFINED,
        "ERR_PACKAGE_PATH_NOT_EXPORTED" => Code::ERR_PACKAGE_PATH_NOT_EXPORTED,
        "ERR_UNSUPPORTED_DIR_IMPORT" => Code::ERR_UNSUPPORTED_DIR_IMPORT,
        "MODULE_NOT_FOUND" => Code::MODULE_NOT_FOUND,
        _ => Code::ERR_MODULE_NOT_FOUND,
    };
    let value = global.err(code, format_args!("{}", error.message)).to_js();
    let specifier = bun_core::StringView::borrow_utf8(specifier);
    match crate::resolve_message::put_node_error_details(value, global, error, &specifier) {
        Ok(()) => global.throw_value(value),
        Err(thrown) => thrown,
    }
}

pub(crate) fn package_scope(cx: &mut JsScope<'_>, file: &[u8]) -> JsResult<JSValue> {
    let global = cx.global();
    let scope = (global.bun_vm().transpiler).with_mut(|t| t.resolver.package_scope(file));
    let Some(scope) = scope else {
        return Ok(JSValue::UNDEFINED);
    };
    let path = create_utf8_for_js(global, scope.source.path.text)?;
    let module_type = match scope.module_type {
        ModuleType::Esm => create_utf8_for_js(global, b"module")?,
        ModuleType::Cjs => create_utf8_for_js(global, b"commonjs")?,
        ModuleType::Unknown => JSValue::UNDEFINED,
    };
    JSValue::create_array_from_slice(global, &[path, module_type])
}

pub(crate) fn builtin_module_key(cx: &mut JsScope<'_>, specifier: &[u8]) -> JsResult<JSValue> {
    match crate::module_loader::bun_aliases_get(specifier) {
        Some(alias) => create_utf8_for_js(cx.global(), alias.path.as_bytes()),
        None => Ok(JSValue::UNDEFINED),
    }
}

pub(crate) fn package_json_path(
    cx: &mut JsScope<'_>,
    specifier: &[u8],
    importer: &[u8],
) -> JsResult<JSValue> {
    let global = cx.global();
    match (global.bun_vm().transpiler)
        .with_mut(|t| t.resolver.package_json_path(specifier, importer))
    {
        Ok(path) => create_utf8_for_js(global, &path),
        Err(error) => Err(throw_node_error(global, &error, specifier)),
    }
}

pub(crate) fn resolve_in_package_json(
    cx: &mut JsScope<'_>,
    path: &[u8],
    contents: &[u8],
    request: &[u8],
    conditions: Vec<bun_core::Utf8Bytes<'static>>,
    importer: &[u8],
    is_esm: bool,
) -> JsResult<JSValue> {
    let global = cx.global();
    let mut map = bun_resolver::package_json::ConditionsMap::default();
    map.insert(b"default", ());
    for condition in conditions {
        map.insert(&condition, ());
    }
    let source = bun_ast::Source::init_path_string(path, contents);
    let importer = Importer {
        path: importer,
        is_esm,
    };
    match global.bun_vm().transpiler.with_mut(|t| {
        let resolver = &mut t.resolver;
        bun_resolver::package_json::resolve_in_package_json(
            resolver, &source, request, &map, importer,
        )
    }) {
        None => Ok(JSValue::UNDEFINED),
        Some(Ok(found)) => create_utf8_for_js(global, &found),
        Some(Err(error)) => Err(throw_node_error(global, &error, request)),
    }
}

#[unsafe(no_mangle)]
extern "C" fn Resolver__propForRequireMainPaths(global: &JSGlobalObject) -> JSValue {
    crate::mark_binding!();

    node_module_paths_js_value(&BunString::static_("."), global, false)
}

// C++ callers pass a borrowed `const BunString*` (`Bun::toString`).
#[unsafe(export_name = "Resolver__nodeModulePathsJSValue")]
extern "C" fn node_module_paths_js_value(
    in_str: &BunString,
    global: &JSGlobalObject,
    use_dirname: bool,
) -> JSValue {
    crate::bun_string_jsc::to_js_array(global, &node_module_paths_list(in_str, use_dirname))
        .or_pending_exception()
}

/// The directory of the mount points of `node:vfs`, at which lookups stop.
pub(crate) fn is_vfs_root(dir: &[u8]) -> bool {
    if cfg!(windows) {
        dir.eq_ignore_ascii_case(br"\\.\nul\vfs")
    } else {
        dir == b"/dev/null/vfs"
    }
}

fn node_module_paths_list(in_str: &BunString, use_dirname: bool) -> Vec<BunString> {
    let top_level_dir = bun_paths::fs::FileSystem::instance().top_level_dir();
    let utf8 = in_str.to_utf8();
    let base_path = match use_dirname {
        true => bun_paths::dirname_or_root(path_without_query(utf8.slice())),
        false => utf8.slice(),
    };
    let full_path = Path::resolve(&[top_level_dir, base_path]);
    let has_vfs = bun_resolve_builtins::Gate::Vfs.is_open();
    bun_paths::ancestors(&full_path)
        .take_while(|dir| !(has_vfs && is_vfs_root(dir)))
        .filter(|dir| bun_paths::components(dir).next_back() != Some(b"node_modules"))
        .map(|dir| BunString::clone_utf8(&Path::from_parts(&[dir, b"node_modules"])))
        .collect()
}

/// The path of a module, to take its folder from. The name of a module can have a query behind the path, and the query a separator:
/// `import("./file.ts?a/b")`.
pub(crate) fn path_without_query(name: &[u8]) -> &[u8] {
    let Some(first) = strings::index_of_char_usize(name, b'?') else {
        return name;
    };
    let query = &name[first..];
    let has_separator = strings::contains_char(query, b'/')
        || cfg!(windows) && strings::contains_char(query, b'\\');
    if !has_separator {
        return &name[..first];
    }
    // A folder can have a `?` in its name too.
    if is_folder(bun_paths::dirname_or_root(name)) {
        return name;
    }
    let mut path = name;
    while let Some(index) = strings::last_index_of_char(path, b'?') {
        path = &path[..index];
        if is_file(path) {
            return path;
        }
    }
    name
}

fn is_file(path: &[u8]) -> bool {
    if bun_options_types::standalone_path::is_bun_standalone_file_path(path) {
        return crate::virtual_machine::standalone_module_graph()
            .is_some_and(|graph| graph.find_assume_standalone_path(path).is_some());
    }
    stat(path).is_some_and(|stat| bun_sys::S::ISREG(stat.st_mode as _))
}

fn is_folder(path: &[u8]) -> bool {
    stat(path).is_some_and(|stat| bun_sys::S::ISDIR(stat.st_mode as _))
}

pub(crate) fn stat(path: &[u8]) -> Option<bun_sys::Stat> {
    if strings::contains_char(path, 0) {
        return None;
    }
    bun_sys::stat(&bun_core::ZBox::from_bytes(path)).ok()
}
