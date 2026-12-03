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
    compiler::compile_to_image(options.target_of_c, path, contents, is_entry_point, headers)
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
pub mod compiler {
    use bun_ast::Msg;
    use bun_options_types::compile_target::CompileTarget;

    pub fn unsupported_platform() -> Box<Msg> {
        super::message(
            "C cannot be compiled on this platform yet. To import the path of the file, add: with { type: \"file\" }",
        )
    }

    pub(super) fn compile_to_image(
        _: CompileTarget,
        _: &[u8],
        _: &[u8],
        _: bool,
        _: &mut Vec<Vec<u8>>,
    ) -> Result<Vec<u8>, Box<Msg>> {
        Err(unsupported_platform())
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub mod compiler {
    use bun_ast::{Location, Msg};
    use bun_cc::{Arch, Diagnostic, Options, Sink, Source, Target, image::is_image};
    use bun_cc_runtime::{Program, Purpose, System, append_with_huge_pages};
    use bun_core::env::{Architecture, OperatingSystem};
    use bun_core::{env_var, strings};
    use bun_options_types::compile_target::{CompileTarget, Libc};
    use core::ffi::{CStr, c_void};
    use std::sync::Arc;

    pub struct Process {
        pub symbol: fn(&CStr) -> *const c_void,
    }

    pub fn symbol_of_process(name: &CStr) -> *const c_void {
        bun_sys::DynLib::GLOBAL
            .lookup(bun_core::ZStr::from_cstr(name))
            .map_or(core::ptr::null(), <*mut c_void>::cast_const)
    }

    impl System for Process {
        fn read_file(&self, path: &[u8], into: Sink<'_>) -> bool {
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

        fn symbol(&self, name: &CStr) -> *const c_void {
            (self.symbol)(name)
        }

        fn fail(&self, error: &Diagnostic) -> ! {
            let mut log = bun_ast::Log::init();
            log.errors += 1;
            log.add_msg(*message_of(error));
            let _ = log.print(bun_core::Output::error_writer());
            bun_core::Global::exit(1)
        }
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

    pub fn compiler_was_removed() -> Diagnostic {
        String::from("This executable was built without the JIT, which it takes to compile C")
            .into()
    }

    pub fn compile(
        process: Process,
        target: Target,
        purpose: Purpose,
        source: Source<'_>,
    ) -> Result<Program, Diagnostic> {
        let asked_for = env_var::C_INCLUDE_PATH::get().unwrap_or_default();
        let options = Options {
            target,
            system_include_dirs: strings::tokenize(asked_for, b":")
                .map(<[u8]>::to_vec)
                .chain(target.directories_of_headers(env_var::SDKROOT::get(), bun_sys::exists))
                .collect(),
            optimizes_after: env_var::BUN_DEBUG_C_OPTIMIZE_AFTER::get().map(|it| it as u32),
            ..Options::default()
        };
        Program::compile(Arc::new(process), options, purpose, &[source])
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
                _ => return None,
            },
        })
    }

    pub(super) fn compile_to_image(
        target: CompileTarget,
        path: &[u8],
        contents: &[u8],
        is_entry_point: bool,
        headers: &mut Vec<Vec<u8>>,
    ) -> Result<Vec<u8>, Box<Msg>> {
        if is_image(contents) {
            return Ok(contents.to_vec());
        }
        let Some(target) = target_for(target) else {
            return Err(super::message("C cannot be compiled for this target yet"));
        };
        bun_removable_features::call_removable_or!(
            Jit,
            Throw,
            { Err(message_of(&compiler_was_removed())) },
            compile_text_to_image,
            target,
            path,
            contents,
            is_entry_point,
            headers
        )
    }

    #[inline(never)]
    fn compile_text_to_image(
        target: Target,
        path: &[u8],
        contents: &[u8],
        is_entry_point: bool,
        headers: &mut Vec<Vec<u8>>,
    ) -> Result<Vec<u8>, Box<Msg>> {
        let (symbol, contents) = (symbol_of_process, Some(contents));
        match compile(
            Process { symbol },
            target,
            Purpose::Image,
            Source { path, contents },
        ) {
            Ok(program) => {
                headers.extend(program.files().into_iter().skip(1));
                Ok(program.into_image(is_entry_point))
            }
            Err(error) => {
                headers.extend((error.path != path).then(|| error.path.clone()));
                Err(message_of(&error))
            }
        }
    }
}
