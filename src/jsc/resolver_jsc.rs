//! Host fns / C++ exports for `node:module` `_nodeModulePaths`. Lives here so
//! `resolver/` has no JSC references.

use crate::HostReturn as _;

use crate::virtual_machine::VirtualMachine;
use crate::{JSGlobalObject, JSValue};
use bun_core::String as BunString;
use bun_paths::Path;
use bun_resolver::{DirInfoRef, Resolver};

pub(crate) fn node_module_paths(path: &BunString) -> Vec<BunString> {
    crate::mark_binding!();
    node_module_paths_list(path, false)
}

pub(crate) fn package_json_of_package(dir: &[u8], name: &[u8]) -> Option<BunString> {
    with_resolver(|resolver| resolver.find_package_dir(dir, name)).map(package_json_in)
}

pub(crate) fn closest_package_json(dir: &[u8]) -> Option<BunString> {
    with_resolver(|resolver| resolver.find_closest_package_json_dir(dir)).map(package_json_in)
}

fn package_json_in(dir: DirInfoRef) -> BunString {
    BunString::clone_utf8(&Path::from_parts(&[dir.abs_path, b"package.json"]))
}

// A package.json that does not parse is still found, so keep its parse error out of the VM's log.
fn with_resolver<T>(lookup: impl FnOnce(&mut Resolver) -> T) -> T {
    let transpiler = &VirtualMachine::get().transpiler;
    let mut log = bun_ast::Log::init();
    // SAFETY: the VM and its resolver outlive this call, and this is dropped before `log`.
    let _restore_log = unsafe {
        Resolver::scoped_log(
            &raw mut (*transpiler.as_ptr()).resolver,
            core::ptr::NonNull::from(&mut log),
        )
    };
    transpiler.with_mut(|t| lookup(&mut t.resolver))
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
        true => bun_paths::dirname_or_root(utf8.slice()),
        false => utf8.slice(),
    };
    let full_path = Path::resolve(&[top_level_dir, base_path]);
    bun_paths::ancestors(&full_path)
        .filter(|dir| bun_paths::components(dir).next_back() != Some(b"node_modules"))
        .map(|dir| BunString::clone_utf8(&Path::from_parts(&[dir, b"node_modules"])))
        .collect()
}
