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
    if options.compiles_for_other_platform {
        return Err(message("C cannot be compiled for another platform yet"));
    }
    compiler::compile_to_image(path, contents, is_entry_point, headers)
}

#[cfg(not(all(target_os = "linux", target_arch = "x86_64")))]
pub mod compiler {
    use bun_ast::Msg;

    pub fn unsupported_platform() -> Box<Msg> {
        super::message(
            "C cannot be compiled on this platform yet. To import the path of the file, add: with { type: \"file\" }",
        )
    }

    pub(super) fn compile_to_image(
        _: &[u8],
        _: &[u8],
        _: bool,
        _: &mut Vec<Vec<u8>>,
    ) -> Result<Vec<u8>, Box<Msg>> {
        Err(unsupported_platform())
    }
}

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
pub mod compiler {
    use bun_ast::{Location, Msg};
    use bun_cc::{Diagnostic, Mode, Options, Sink, image::is_image};
    use bun_cc_runtime::{Backend, Program, System};
    use core::ffi::{CStr, c_void};
    use std::sync::Arc;

    /// The file system, but for a file whose contents are at hand.
    pub struct Files {
        pub at_hand: Option<(Box<[u8]>, Box<[u8]>)>,
        pub symbol: fn(&CStr) -> *const c_void,
    }

    pub fn symbol_of_process(name: &CStr) -> *const c_void {
        bun_sys::DynLib::GLOBAL
            .lookup(bun_core::ZStr::from_cstr(name))
            .map_or(core::ptr::null(), <*mut c_void>::cast_const)
    }

    impl System for Files {
        fn read_file(&self, path: &[u8], into: Sink<'_>) -> bool {
            if let Some((_, contents)) = self.at_hand.as_ref().filter(|file| *file.0 == *path) {
                let text = into.with_room(contents.len());
                return text.map(|it| it.extend_from_slice(contents)).is_some();
            }
            let read = || {
                let file =
                    bun_sys::File::openat(bun_sys::Fd::cwd(), path, bun_sys::O::RDONLY, 0).ok()?;
                Some(match file.get_end_pos().ok()? {
                    0 => into.fill(|piece| file.read(piece).ok()),
                    size => file.read_to_end_into(into.with_room(size)?).is_ok(),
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
        files: Files,
        mode: Mode,
        backend: Option<Backend>,
        path: &[u8],
    ) -> Result<Program, Diagnostic> {
        Program::compile(Arc::new(files), options(mode), backend, &[path])
    }

    fn options(mode: Mode) -> Options {
        let mut options = Options::new(mode);
        options.system_include_dirs = [
            "/usr/local/include",
            if cfg!(target_env = "musl") {
                "/usr/include/x86_64-linux-musl"
            } else {
                "/usr/include/x86_64-linux-gnu"
            },
            "/usr/include",
        ]
        .map(|dir| dir.as_bytes().to_vec())
        .into();
        options
    }

    pub(super) fn compile_to_image(
        path: &[u8],
        contents: &[u8],
        is_entry_point: bool,
        headers: &mut Vec<Vec<u8>>,
    ) -> Result<Vec<u8>, Box<Msg>> {
        if is_image(contents) {
            return Ok(contents.to_vec());
        }
        bun_removable_features::call_removable_or!(
            Jit,
            Throw,
            { Err(message_of(&compiler_was_removed())) },
            compile_text_to_image,
            path,
            contents,
            is_entry_point,
            headers
        )
    }

    #[inline(never)]
    fn compile_text_to_image(
        path: &[u8],
        contents: &[u8],
        is_entry_point: bool,
        headers: &mut Vec<Vec<u8>>,
    ) -> Result<Vec<u8>, Box<Msg>> {
        let files = Files {
            at_hand: Some((path.into(), contents.into())),
            symbol: symbol_of_process,
        };
        match compile(files, Mode::Image, None, path) {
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
