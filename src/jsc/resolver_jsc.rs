//! Host fns / C++ exports for `node:module` `_nodeModulePaths`. Lives here so
//! `resolver/` has no JSC references.

use crate::HostReturn as _;

use crate::{JSGlobalObject, JSValue};
use bun_core::{String as BunString, strings};
use bun_paths::Path;
use bun_resolver::StandaloneModuleGraph as _;

pub fn module_key_without_query(key: &[u8]) -> &[u8] {
    // The question mark in a Windows device prefix is part of the path.
    let start = if cfg!(windows)
        && key.len() >= 4
        && key[2] == b'?'
        && bun_paths::is_sep(key[0])
        && bun_paths::is_sep(key[1])
        && bun_paths::is_sep(key[3])
    {
        4
    } else {
        0
    };
    match bun_core::strings::index_of_char_usize(&key[start..], b'?') {
        Some(index) => &key[..start + index],
        None => key,
    }
}

pub(crate) fn node_module_paths(path: &BunString) -> Vec<BunString> {
    crate::mark_binding!();
    node_module_paths_list(path, false)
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

fn node_module_paths_list(in_str: &BunString, use_dirname: bool) -> Vec<BunString> {
    let top_level_dir = bun_paths::fs::FileSystem::instance().top_level_dir();
    let utf8 = in_str.to_utf8();
    let base_path = match use_dirname {
        true => bun_paths::dirname_or_root(path_without_query(utf8.slice())),
        false => utf8.slice(),
    };
    let full_path = Path::resolve(&[top_level_dir, base_path]);
    bun_paths::ancestors(&full_path)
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

fn stat(path: &[u8]) -> Option<bun_sys::Stat> {
    bun_sys::stat(&bun_core::ZBox::from_bytes(path)).ok()
}
