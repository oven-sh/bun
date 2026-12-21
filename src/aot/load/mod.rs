pub(crate) mod asked_by_test_runner;
pub(crate) mod builtin_uses;
mod bun_run_parser;
pub(crate) mod bundled_commonjs;
pub(crate) mod compiler_declarations;
pub(crate) mod contents;
mod copied_factories;
pub(crate) mod counted_places;
pub(crate) mod data_modules;
mod defined_paths;
pub(crate) mod disk_delegation;
pub(crate) mod externals;
pub(crate) mod fold_inputs;
#[cfg(test)]
mod format_grid;
pub(crate) mod globals_of_a_window;
pub(crate) mod hoisted_mocks;
pub(crate) mod host;
pub(crate) mod import_functions;
pub(crate) mod import_meta_glob;
mod import_phases;
pub(crate) mod installed_packages;
pub(crate) mod known_evaluations;
pub(crate) mod loader_aliases;
pub(crate) mod loaders;
pub(crate) mod locked_builtin_defines;
mod made_own_require;
pub(crate) mod manual_mocks;
pub(crate) mod module_paths;
pub(crate) mod modules_with_queries;
pub(crate) mod objects_created_below;
pub(crate) mod plugin_modules;
pub mod project;
pub(crate) mod react_compiler;
pub(crate) mod runtime_host;
pub(crate) mod runtime_modules;
pub(crate) mod runtime_roots;
pub(crate) mod runtime_types;
#[cfg(test)]
pub mod source_provider;
pub mod sources;
mod stores_to_exports;
pub(crate) mod test_runner_names;
mod text_for_json_parse;
pub(crate) mod top_level_constants;

#[cfg(not(test))]
pub use bun_aot_interface::load::source_provider;

pub use project::{PerProject, ProgramFile, ProjectId};
pub use sources::{EntryPoint, EntryPointKind, ModulePaths, SourceKind, Sources};

use crate::builtins::Platforms;
use bun_core::ZBox;
use bun_core::strings::{contains, contains_char};
use bun_sema::resolve::parent_directory;
use bun_sema_driver::host::to_native;
use bun_sys::{Fd, File};

pub(crate) const HOST_ROOT: &[u8] = b"/$bun/";

pub fn host_platform() -> Platforms {
    match std::env::consts::OS {
        "macos" => Platforms::DARWIN,
        "windows" => Platforms::WINDOWS,
        "freebsd" => Platforms::FREEBSD,
        "android" => Platforms::ANDROID,
        _ => Platforms::LINUX,
    }
}

#[inline]
pub(crate) fn is_host_path(path: &[u8]) -> bool {
    path.get(1) == Some(&HOST_ROOT[1]) && path.starts_with(HOST_ROOT)
}

pub(crate) fn is_in_node_modules(path: &[u8]) -> bool {
    contains(parent_directory(path), b"/node_modules/")
}

pub(crate) fn read_file_bytes(path: &[u8]) -> Option<Vec<u8>> {
    let native_path = to_native(path);
    if contains_char(native_path, 0) {
        return None;
    }
    File::read_from(Fd::cwd(), native_path).ok()
}

pub(crate) fn file_size(path: &[u8]) -> Option<u64> {
    let native_path = to_native(path);
    if contains_char(native_path, 0) {
        return None;
    }
    let stat = bun_sys::stat(&ZBox::from_bytes(native_path)).ok()?;
    u64::try_from(stat.st_size).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use bun_sema_driver::host::{from_native, is_regular_file};

    #[test]
    fn folders_and_names_with_nul_are_no_regular_files() {
        let executable = std::env::current_exe().unwrap();
        let path = from_native(executable.to_str().unwrap().as_bytes()).to_vec();
        assert!(is_regular_file(&path));
        assert!(!is_regular_file(bun_paths::dirname(&path).unwrap()));
        assert!(!is_regular_file(&[&path[..], b"\0"].concat()));
    }

    #[test]
    fn host_platform_is_one_platform() {
        assert_eq!(host_platform().bits().count_ones(), 1);
    }

    #[test]
    fn builtin_sources_are_under_host_root() {
        assert!(is_host_path(bun_builtin_sources::VIRTUAL_ROOT));
    }

    #[test]
    fn compiler_declarations_are_under_host_root() {
        assert!(is_host_path(compiler_declarations::PATH));
        assert!(!compiler_declarations::PATH.starts_with(bun_builtin_sources::VIRTUAL_ROOT));
    }

    #[test]
    fn node_modules_directory_is_found_on_every_platform() {
        assert!(is_in_node_modules(b"/project/node_modules/p/a.ts"));
        assert!(is_in_node_modules(b"/C:/project/node_modules/p/a.ts"));
        assert!(!is_in_node_modules(b"/project/node_modules/a.ts"));
        assert!(!is_in_node_modules(b"/project/not_node_modules/p/a.ts"));
    }

    #[test]
    #[allow(clippy::disallowed_methods)]
    fn reads_bytes_undecoded() {
        let name = format!("bun_aot_read_file_bytes_{}", std::process::id());
        let file = std::env::temp_dir().join(name);
        let utf16_text = [0xFF, 0xFE, b'a', 0];
        std::fs::write(&file, utf16_text).unwrap();
        let path = from_native(file.as_os_str().as_encoded_bytes());

        let bytes = read_file_bytes(&path);
        let size = file_size(&path);
        let bytes_at_truncated_path = read_file_bytes(&[&path[..], b"\0.ts"].concat());
        std::fs::remove_file(&file).unwrap();

        assert_eq!(bytes.as_deref(), Some(&utf16_text[..]));
        assert_eq!(size, Some(4));
        assert_eq!(bytes_at_truncated_path, None);
        assert_eq!(read_file_bytes(&path), None);
        assert_eq!(file_size(&path), None);
    }
}
