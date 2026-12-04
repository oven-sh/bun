//! What the bundler and the runtime share of the `c` loader.

use crate::options::BundleOptions;
use bun_ast::{Data, Msg};

pub fn message(text: impl Into<Vec<u8>>) -> Box<Msg> {
    Box::new(Msg {
        data: Data {
            text: text.into().into(),
            location: None,
        },
        ..Default::default()
    })
}

pub(crate) fn compile_to_image(
    options: &BundleOptions,
    path: &[u8],
    contents: &[u8],
    is_entry_point: bool,
    headers: &mut Vec<Vec<u8>>,
) -> Result<Vec<u8>, Box<Msg>> {
    if !options.target.is_bun() {
        return Err(message("To import a C file, set target to \"bun\""));
    }
    compiler::compile_to_image(options, path, contents, is_entry_point, headers)
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
pub mod compiler {
    use crate::options::BundleOptions;
    use bun_ast::Msg;

    pub fn unsupported_platform() -> Box<Msg> {
        super::message(
            "C cannot be compiled on this platform yet. To import the path of the file, add: with { type: \"file\" }",
        )
    }

    pub(super) fn compile_to_image(
        _: &BundleOptions,
        _: &[u8],
        _: &[u8],
        _: bool,
        _: &mut Vec<Vec<u8>>,
    ) -> Result<Vec<u8>, Box<Msg>> {
        Err(unsupported_platform())
    }
}

#[cfg(any(target_os = "linux", target_os = "macos", windows))]
pub mod compiler {
    use crate::options::BundleOptions;
    use bun_ast::{Location, Msg};
    use bun_cc::image::{Role, is_image};
    use bun_cc::{Arch, Diagnostic, Installed, Options, Sink, Source, Target};
    use bun_cc_runtime::{Backend, Program, Purpose, System, append_with_huge_pages};
    use bun_core::env::{Architecture, OperatingSystem};
    use bun_core::{Mutex, ZStr, env_var, strings};
    use bun_options_types::compile_target::{CompileTarget, Libc};
    use bun_paths::Path;
    use bun_sys::DynLib;
    use core::ffi::{CStr, c_void};
    use core::mem::ManuallyDrop;
    use std::sync::Arc;

    pub type Find<'a> = &'a dyn Fn(&CStr) -> *const c_void;

    pub struct Process {
        /// Has the last word on what a name stands for.
        symbol: fn(&CStr, Find<'_>) -> *const c_void,
        libraries: Mutex<Vec<ManuallyDrop<DynLib>>>,
    }

    impl Process {
        pub fn new(symbol: fn(&CStr, Find<'_>) -> *const c_void) -> Process {
            let libraries = Mutex::new(Vec::new());
            Process { symbol, libraries }
        }
    }

    #[cfg(windows)]
    pub use bun_cc_runtime::c_library::symbol_of_process;

    #[cfg(unix)]
    pub fn symbol_of_process(name: &CStr) -> *const c_void {
        DynLib::GLOBAL
            .lookup(ZStr::from_cstr(name))
            .map_or(core::ptr::null(), <*mut c_void>::cast_const)
    }

    fn read_file(path: &[u8], into: Sink<'_>) -> bool {
        let read = || {
            let file =
                bun_sys::File::openat(bun_sys::Fd::cwd(), path, bun_sys::O::RDONLY, 0).ok()?;
            Some(match file.get_end_pos().ok()? {
                0 => into.fill(|piece| file.read(piece).ok()),
                size => {
                    let append = |text: &mut _| file.read_to_end_into(text);
                    append_with_huge_pages(into.with_room(size)?, size, append).is_ok()
                }
            })
        };
        read() == Some(true)
    }

    fn is_same_file(path: &[u8], other: &[u8]) -> bool {
        let identity = |path: &[u8]| {
            let stat = bun_sys::stat(&Path::from(path)).ok()?;
            Some((stat.st_dev, stat.st_ino))
        };
        identity(path).is_some_and(|it| Some(it) == identity(other))
    }

    /// Runs nothing, so it has no way to load a library.
    struct Build;

    impl System for Build {
        fn read_file(&self, path: &[u8], into: Sink<'_>) -> bool {
            read_file(path, into)
        }

        fn is_same_file(&self, path: &[u8], other: &[u8]) -> bool {
            is_same_file(path, other)
        }

        fn names_in(&self, directory: &[u8]) -> Vec<Vec<u8>> {
            names_in(directory)
        }

        fn symbol(&self, name: &CStr) -> *const c_void {
            symbol_of_process(name)
        }

        fn link_with(&self, _: &[u8], _: &[&[u8]]) -> bool {
            false
        }

        fn fail(&self, _: &Diagnostic) -> ! {
            unreachable!("an image is complete")
        }
    }

    impl System for Process {
        fn read_file(&self, path: &[u8], into: Sink<'_>) -> bool {
            read_file(path, into)
        }

        fn is_same_file(&self, path: &[u8], other: &[u8]) -> bool {
            is_same_file(path, other)
        }

        fn names_in(&self, directory: &[u8]) -> Vec<Vec<u8>> {
            names_in(directory)
        }

        fn symbol(&self, name: &CStr) -> *const c_void {
            (self.symbol)(name, &|name| {
                find_with_libraries(&self.libraries.lock(), name)
            })
        }

        fn link_with(&self, library: &[u8], directories: &[&[u8]]) -> bool {
            let absolute = |&it| Path::resolve(&[bun_core::top_level_dir(), it]);
            let directories: Vec<Path> = directories.iter().map(absolute).collect();
            let directories: Vec<&[u8]> = directories.iter().map(|it| it.as_bytes()).collect();
            let found = open_library(library, &directories, |path| {
                // SAFETY: none to give. The program that asks for it is about to run anyway.
                unsafe { DynLib::open(path) }.ok()
            });
            let is_found = found.is_some();
            self.libraries.lock().extend(found.map(DynLib::leak));
            is_found
        }

        fn fail(&self, error: &Diagnostic) -> ! {
            let mut log = bun_ast::Log::init();
            log.errors += 1;
            log.add_msg(*message_of(error));
            let _ = log.print(bun_core::Output::error_writer());
            bun_core::Global::exit(1)
        }
    }

    #[cfg(windows)]
    fn find_with_libraries(libraries: &[ManuallyDrop<DynLib>], name: &CStr) -> *const c_void {
        let address = bun_cc_runtime::c_library::symbol_of_c_library(name);
        if !address.is_null() {
            return address;
        }
        let found = libraries
            .iter()
            .find_map(|it| it.lookup(ZStr::from_cstr(name)));
        found.map_or_else(|| symbol_of_process(name), <*mut c_void>::cast_const)
    }

    /// What a library has from those that it depends on comes last, since the process may have replaced that.
    #[cfg(unix)]
    fn find_with_libraries(libraries: &[ManuallyDrop<DynLib>], name: &CStr) -> *const c_void {
        let name = ZStr::from_cstr(name);
        (libraries.iter().find_map(|it| it.lookup_own(name)))
            .or_else(|| DynLib::GLOBAL.lookup(name))
            .or_else(|| libraries.iter().find_map(|it| it.lookup(name)))
            .map_or(core::ptr::null(), <*mut c_void>::cast_const)
    }

    /// The system would look in the current directory as well.
    #[cfg(windows)]
    fn open_library(
        name: &[u8],
        directories: &[&[u8]],
        open: impl Fn(&[u8]) -> Option<DynLib>,
    ) -> Option<DynLib> {
        const NAMED_OTHERWISE: [(&[u8], &[u8]); 5] = [
            (b"d3dcompiler", b"d3dcompiler_47.dll"),
            (b"msvcrt", b"ucrtbase.dll"),
            (b"runtimeobject", b"combase.dll"),
            (b"winspool", b"winspool.drv"),
            (b"xinput", b"xinput1_4.dll"),
        ];
        let stem = match name.split_last_chunk::<4>() {
            Some((stem, it)) if it.eq_ignore_ascii_case(b".lib") => stem,
            Some((stem, it)) if it.eq_ignore_ascii_case(b".dll") => stem,
            _ => name,
        };
        let known = NAMED_OTHERWISE
            .iter()
            .find(|it| it.0.eq_ignore_ascii_case(stem));
        let file = known.map_or_else(|| [stem, b".dll"].concat(), |it| it.1.to_vec());
        // These are no files.
        if file.starts_with(b"api-ms-") || file.starts_with(b"ext-ms-") {
            return open(&file);
        }
        let of_system = bun_sys::windows::system::directory();
        let path = strings::tokenize(env_var::PATH::get().unwrap_or_default(), b";");
        let inside = |directory: &[u8], file: &[u8]| {
            let path = Path::resolve(&[directory, file]);
            bun_paths::is_absolute(&path).then(|| open(&path))?
        };
        let all = directories.iter().copied().chain(of_system.as_deref());
        all.chain(path).find_map(|directory| {
            inside(directory, &file).or_else(|| inside(directory, &[b"lib", &*file].concat()))
        })
    }

    #[cfg(unix)]
    fn open_library(
        name: &[u8],
        directories: &[&[u8]],
        open: impl Fn(&[u8]) -> Option<DynLib>,
    ) -> Option<DynLib> {
        #[cfg(target_os = "macos")]
        const OF_SYSTEM: [&[u8]; 2] = [b"/opt/homebrew/lib", b"/usr/local/lib"];
        #[cfg(not(target_os = "macos"))]
        const OF_SYSTEM: [&[u8]; 5] = [
            b"/usr/local/lib",
            if cfg!(target_arch = "x86_64") {
                b"/usr/lib/x86_64-linux-gnu"
            } else {
                b"/usr/lib/aarch64-linux-gnu"
            },
            b"/usr/lib64",
            b"/usr/lib",
            b"/lib",
        ];
        let extension: &[u8] = if cfg!(target_os = "macos") {
            b".dylib"
        } else {
            b".so"
        };
        let framework = |name: &[u8]| {
            let file = [name, b".framework/", name].concat();
            let of_system: [&[u8]; 2] = [b"/System/Library/Frameworks", b"/Library/Frameworks"];
            let mut all = directories.iter().chain(&of_system);
            all.find_map(|directory| open(&Path::resolve(&[directory, &file])))
        };
        if let Some(name) = name.strip_suffix(b".framework") {
            return framework(name);
        }
        let file = if let Some(file) = name.strip_prefix(b":") {
            file.to_vec()
        } else if strings::contains_char(name, b'/') || strings::contains(name, extension) {
            name.to_vec()
        } else {
            [b"lib", name, extension].concat()
        };
        let asked_for = env_var::LIBRARY_PATH::get().unwrap_or_default();
        let mut first = (directories.iter().copied()).chain(strings::tokenize(asked_for, b":"));
        let inside = |directory: &[u8]| open(&Path::resolve(&[directory, &file]));
        // What has no number to it may be missing, or a script for the linker.
        let latest_inside = |directory: &[u8]| {
            let version = |name: &[u8]| -> Option<u32> {
                let digits = name.strip_prefix(&*file)?.strip_prefix(b".")?;
                bun_core::fmt::parse_int(digits, 10).ok()
            };
            let mut names = names_in(directory);
            names.retain(|it| version(it).is_some());
            let latest = names.iter().max_by_key(|it| version(it))?;
            open(&Path::from_parts(&[directory, latest]))
        };
        (first.find_map(inside))
            .or_else(|| open(&file))
            .or_else(|| OF_SYSTEM.into_iter().find_map(inside))
            .or_else(|| match cfg!(target_os = "macos") {
                true => framework(name),
                false => OF_SYSTEM.into_iter().find_map(latest_inside),
            })
    }

    pub fn message_of(error: &Diagnostic) -> Box<Msg> {
        let mut message = super::message(error.message.as_bytes());
        if !error.path.is_empty() {
            message.data.location = Some(Location {
                file: error.path.as_slice().into(),
                namespace: b"file".as_slice().into(),
                line_text: Some(error.line_text.as_slice().into()),
                line: error.line as i32,
                column: error.column as i32,
                ..Default::default()
            });
        }
        message
    }

    fn names_in(directory: &[u8]) -> Vec<Vec<u8>> {
        let mut names = Vec::new();
        if let Ok(directory) = bun_sys::Dir::open(directory) {
            let mut entries = bun_sys::dir_iterator::iterate_owned(directory);
            while let Ok(Some(entry)) = entries.next() {
                names.push(entry.name.slice_u8().to_vec());
            }
        }
        names
    }

    fn listed(list: Option<&[u8]>) -> Vec<Vec<u8>> {
        let all = strings::tokenize(list.unwrap_or_default(), &[bun_paths::DELIMITER]);
        all.map(<[u8]>::to_vec).collect()
    }

    fn sdk_of_macos(sysroot: Option<&[u8]>) -> Option<&[u8]> {
        let of_environment = env_var::SDKROOT::platform_get();
        sysroot.or(of_environment)
    }

    fn directories_of_headers(target: Target, sysroot: Option<&[u8]>) -> Vec<Vec<u8>> {
        let mut all = listed(env_var::C_INCLUDE_PATH::get());
        let installed = Installed {
            sdk_of_macos: sdk_of_macos(sysroot),
            root_of_linux: sysroot.unwrap_or_default(),
            #[cfg(windows)]
            sdks_of_windows: bun_sys::windows::system::root_of_sdks(),
            #[cfg(unix)]
            sdks_of_windows: None,
            of_developer_prompt: listed(env_var::INCLUDE::platform_get()),
        };
        all.extend(target.directories_of_headers(installed, bun_sys::exists, names_in));
        all
    }

    pub fn compile(
        system: Arc<dyn System>,
        options: Options,
        purpose: Purpose,
        backend: Option<Backend>,
        sources: &[Source<'_>],
    ) -> Result<Program, Diagnostic> {
        bun_removable_features::call_removable_or!(
            CCompiler,
            Throw,
            {
                let message = "The C compiler was trimmed from this executable. It is part of the feature \"ffi\"";
                Err(String::from(message).into())
            },
            compile_with_what_is_installed,
            system,
            options,
            purpose,
            backend,
            sources
        )
    }

    #[inline(never)]
    fn compile_with_what_is_installed(
        system: Arc<dyn System>,
        mut options: Options,
        purpose: Purpose,
        backend: Option<Backend>,
        sources: &[Source<'_>],
    ) -> Result<Program, Diagnostic> {
        let (target, sysroot) = (options.target, options.sysroot.as_deref());
        let sdk = sdk_of_macos(sysroot);
        options.system_include_dirs = directories_of_headers(target, sysroot);
        options.system_library_dirs = target.directories_of_libraries(&options.system_include_dirs);
        (options.library_dirs).extend(listed(env_var::LIBRARY_PATH::platform_get()));
        (options.system_library_dirs).extend(listed(env_var::LIB::platform_get()));
        options.system_framework_dirs = target.directories_of_frameworks(sdk, bun_sys::exists);
        options.optimizes_after = env_var::BUN_DEBUG_C_OPTIMIZE_AFTER::get().map(|it| it as u32);
        Program::compile(system, options, purpose, backend, sources)
    }

    unsafe extern "Rust" {
        safe fn __bun_runtime_backend_for_c() -> Option<Backend>;
    }

    fn target_for(target: CompileTarget) -> Option<Target> {
        Some(Target {
            arch: match target.arch {
                Architecture::X64 => Arch::X64,
                Architecture::Arm64 => Arch::Arm64,
                Architecture::Wasm => return None,
            },
            system: match (target.os, target.libc) {
                (OperatingSystem::Linux, Libc::Default) => bun_cc::System::LinuxGnu,
                (OperatingSystem::Linux, Libc::Musl) => bun_cc::System::LinuxMusl,
                (OperatingSystem::Mac, _) => bun_cc::System::MacOs,
                (OperatingSystem::Windows, _) => bun_cc::System::Windows,
                _ => return None,
            },
        })
    }

    pub(super) fn compile_to_image(
        options: &BundleOptions,
        path: &[u8],
        contents: &[u8],
        is_entry_point: bool,
        headers: &mut Vec<Vec<u8>>,
    ) -> Result<Vec<u8>, Box<Msg>> {
        if is_image(contents) {
            return Ok(contents.to_vec());
        }
        let Some(target) = target_for(options.target_of_c) else {
            return Err(super::message("C cannot be compiled for this target yet"));
        };
        let has_script = !options.banner.is_empty() || !options.footer.is_empty();
        let role = match options.entry_points.len() {
            _ if !is_entry_point => Role::Library,
            1 if !has_script => Role::WholeBundle,
            _ => Role::EntryPoint,
        };
        let contents = Some(contents);
        match compile(
            Arc::new(Build),
            Options::new(target),
            Purpose::Image,
            __bun_runtime_backend_for_c(),
            &[Source { path, contents }],
        ) {
            Ok(program) => {
                headers.extend(program.files().into_iter().skip(1));
                Ok(program.into_image(role))
            }
            Err(error) => {
                headers.extend((error.path != path).then(|| error.path.clone()));
                Err(message_of(&error))
            }
        }
    }
}
