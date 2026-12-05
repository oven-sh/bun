//! What `cc()` compiles: the program, and the functions through which JavaScript calls it.

pub(super) use platform::{Compiled, compile};

#[derive(Default)]
pub(super) struct Request {
    pub(super) sources: Vec<Vec<u8>>,
    pub(super) libraries: Vec<Vec<u8>>,
    pub(super) include_dirs: Vec<Vec<u8>>,
    pub(super) defines: Vec<[Vec<u8>; 2]>,
    pub(super) flags: Vec<u8>,
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
mod platform {
    use super::Request;
    use crate::ffi::ffi_body::Function;
    use bun_jsc::{JSGlobalObject, JsResult};
    use core::ffi::c_void;

    pub(in super::super) enum Compiled {}

    impl Compiled {
        pub(in super::super) fn wrapper(&self, _: usize) -> *const c_void {
            match *self {}
        }
    }

    pub(in super::super) fn compile(
        global: &JSGlobalObject,
        _: Request,
        _: &mut [Function],
    ) -> JsResult<Compiled> {
        Err(global.throw(format_args!(
            "bun:ffi cc() is not available on this platform"
        )))
    }
}

#[cfg(any(target_os = "linux", target_os = "macos", windows))]
mod platform {
    use super::Request;
    use crate::ffi::c_process::{self, Engine};
    use crate::ffi::ffi_body::{Function, throw_if_disabled};
    use crate::removed_feature::throw_for_removed_feature;
    use bstr::BStr;
    use bun_bundler::c::compiler::{self, Process};
    use bun_cc::relocatable::Role;
    use bun_cc::{Diagnostic, Library, Options, Sink, Source, Target};
    use bun_cc_runtime::{Bound, Program, Purpose, System};
    use bun_jsc::{JSGlobalObject, JSType, JsError, JsResult};
    use bun_removable_features::Feature;
    use core::ffi::{CStr, c_void};
    use core::mem::ManuallyDrop;
    use std::sync::Arc;

    /// Mirrors `FFIFields` in `src/jsc/bindings/ffi.cpp`.
    #[repr(C)]
    struct Offsets {
        js_array_buffer_view_offset_of_length: u32,
        js_array_buffer_view_offset_of_byte_offset: u32,
        js_array_buffer_view_offset_of_vector: u32,
        js_cell_offset_of_type: u32,
        call_frame_argument_count_including_this_slot: u32,
    }

    unsafe extern "C" {
        safe fn Bun__FFI__offsets() -> Offsets;
    }

    struct Code {
        program: Program,
        wrappers: Bound,
    }

    pub(in super::super) struct Compiled {
        code: ManuallyDrop<Box<Code>>,
        /// It may have registered callbacks that are never unregistered.
        stays: bool,
    }

    impl Compiled {
        /// For the function at this index.
        pub(in super::super) fn wrapper(&self, index: usize) -> *const c_void {
            self.code.wrappers.interface().exports[index].address as *const c_void
        }
    }

    impl Drop for Compiled {
        fn drop(&mut self) {
            if !self.stays {
                c_process::finish(&|address| self.code.program.holds(address));
                // SAFETY: this is the end of `self`.
                unsafe { ManuallyDrop::drop(&mut self.code) };
            }
        }
    }

    fn throw(global: &JSGlobalObject, error: &Diagnostic) -> JsError {
        if error.path.is_empty() {
            return global.throw(format_args!("{}", error.message));
        }
        let from = (error.column as usize).saturating_sub(100);
        let shown = &error.line_text[from.min(error.line_text.len())..];
        global.throw(format_args!(
            "{}:{}:{}: {}\n{}",
            BStr::new(&error.path),
            error.line,
            error.column,
            error.message,
            BStr::new(shown[..shown.len().min(200)].trim_ascii_end())
        ))
    }

    /// All that the wrappers refer to.
    struct Symbols(Vec<(Vec<u8>, usize)>);

    impl System for Symbols {
        fn read_file(&self, _: &[u8], _: Sink<'_>) -> bool {
            false
        }
        fn is_same_file(&self, _: &[u8], _: &[u8]) -> bool {
            false
        }
        fn names_in(&self, _: &[u8]) -> Vec<Vec<u8>> {
            Vec::new()
        }
        fn symbol(&self, name: &CStr) -> *const c_void {
            let known = self.0.iter().find(|it| it.0 == name.to_bytes());
            known.map_or_else(|| compiler::symbol_of_process(name), |it| it.1 as _)
        }
        fn link_with(&self, _: &[u8], _: &[&[u8]]) -> bool {
            false
        }
        fn fail(&self, _: &Diagnostic) -> ! {
            unreachable!("nothing is left for later")
        }
    }

    fn compile_wrappers(
        global: &JSGlobalObject,
        functions: &[Function],
    ) -> Result<Bound, Diagnostic> {
        macro_rules! helpers { ($($name:literal $symbol:ident,)*) => {{
            unsafe extern "C" { $(fn $symbol();)* }
            vec![$(($name.to_vec(), $symbol as *const () as usize)),*]
        }} }
        #[allow(
            clashing_extern_declarations,
            reason = "nothing but the address is used"
        )]
        let mut symbols = helpers! {
            b"INT64_TO_JSVALUE_SLOW" JSC__JSValue__fromInt64NoTruncate,
            b"JSVALUE_TO_SLOT_SLOW" Bun__FFI__jsValueToSlotSlow,
            b"NapiEnv__throwPendingException" NapiEnv__throwPendingException,
            b"NapiHandleScope__close" NapiHandleScope__close,
            b"NapiHandleScope__open" NapiHandleScope__open,
            b"UINT64_TO_JSVALUE_SLOW" JSC__JSValue__fromUInt64NoTruncate,
        };
        if functions.iter().any(Function::needs_handle_scope) {
            let env = global.make_napi_env_for_ffi() as usize;
            symbols.push((b"Bun__thisFFIModuleNapiEnv".to_vec(), env));
        }
        let mut text = Function::ffi_header().to_vec();
        for (i, function) in functions.iter().enumerate() {
            let (target, wrapper) = (format!("target{i}"), format!("wrapper{i}"));
            let _ = function.print_wrapper(&mut text, target.as_bytes(), &wrapper);
            let address = function.symbol_from_dynamic_library.expect("set above");
            symbols.push((target.into_bytes(), address as usize));
        }

        let (mut options, offsets) = (Options::new(Target::HOST), Bun__FFI__offsets());
        for (name, value) in [
            (
                "Bun_FFI_PointerOffsetToArgumentsList",
                bun_jsc::sizes::BUN_FFI_POINTER_OFFSET_TO_ARGUMENTS_LIST as u32,
            ),
            (
                "Bun_FFI_PointerOffsetToArgumentCountIncludingThis",
                offsets.call_frame_argument_count_including_this_slot,
            ),
            (
                "JSArrayBufferView__offsetOfLength",
                offsets.js_array_buffer_view_offset_of_length,
            ),
            (
                "JSArrayBufferView__offsetOfVector",
                offsets.js_array_buffer_view_offset_of_vector,
            ),
            ("JSCell__offsetOfType", offsets.js_cell_offset_of_type),
            ("JSTypeArrayBufferViewMin", JSType::MIN_TYPED_ARRAY.0.into()),
            ("JSTypeArrayBufferViewMax", JSType::MAX_TYPED_ARRAY.0.into()),
        ] {
            options.define(name.as_bytes(), value.to_string().as_bytes());
        }

        let symbols = Arc::new(Symbols(symbols));
        let (path, contents) = (&b"FFI.h"[..], Some(&text[..]));
        let sources = [Source { path, contents }];
        let program = Program::compile(
            Arc::clone(&symbols) as _,
            options,
            Purpose::Relocate,
            None,
            &sources,
        )?;
        Bound::from_relocatable(&*symbols, &program.into_relocatable(Role::Library), b"")
    }

    /// Notes the address of each function.
    pub(in super::super) fn compile(
        global: &JSGlobalObject,
        request: Request,
        functions: &mut [Function],
    ) -> JsResult<Compiled> {
        bun_removable_features::call_removable_or!(
            CCompiler,
            Throw,
            { Err(throw_for_removed_feature(global, Feature::CCompiler)) },
            compile_with_wrappers,
            global,
            request,
            functions
        )
    }

    #[inline(never)]
    fn compile_with_wrappers(
        global: &JSGlobalObject,
        mut request: Request,
        functions: &mut [Function],
    ) -> JsResult<Compiled> {
        let mut options = Options::new(Target::HOST);
        let files = options.take_flags(&request.flags);
        request
            .sources
            .extend(files.map_err(|error| throw(global, &error))?);
        options.include_dirs.extend(request.include_dirs);
        for [name, value] in &request.defines {
            options.define(name, value);
        }
        for name in request.libraries {
            let is_required = true;
            options.libraries.push(Library { name, is_required });
        }
        let names = functions.iter().map(|it| it.base_name.as_bytes().to_vec());
        options.asked_for = names.collect();
        if !options.libraries.is_empty() {
            throw_if_disabled(global)?;
        }

        let graph = bun_standalone_graph::Graph::get_ref();
        let embedded = |path| Some(graph?.find_library(path)?.contents.as_bytes());
        let sources: Vec<Source<'_>> = (request.sources.iter())
            .map(|path| Source {
                path,
                contents: embedded(path),
            })
            .collect();
        let backend = c_process::backend(Engine::Runs);
        let process = Arc::new(Process::new(c_process::symbol));
        let program = compiler::compile(process, options, Purpose::Run, backend, &sources)
            .map_err(|error| throw(global, &error))?;

        for function in functions.iter_mut() {
            let name = function.base_name.as_bytes();
            let Some(address) = program.address_of(name) else {
                return Err(global.throw(format_args!(
                    "{} is missing from {}. Was it included in the source code?",
                    bun_core::fmt::quote(name),
                    BStr::new(&request.sources[0])
                )));
            };
            function.symbol_from_dynamic_library = Some(address as *mut c_void);
        }
        let wrappers = compile_wrappers(global, functions).map_err(|it| throw(global, &it))?;
        c_process::start(program.interface(), None);
        let stays = !program.interface().callbacks_for_threads.is_empty()
            || functions.iter().any(Function::needs_napi_env);
        let code = Box::new(Code { program, wrappers });
        // What is never closed stays, with nothing but machine code to refer to it.
        bun_core::asan::ignore_object((&raw const *code).cast());
        let code = ManuallyDrop::new(code);
        Ok(Compiled { code, stays })
    }
}
