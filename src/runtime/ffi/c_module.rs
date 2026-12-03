//! `import { f } from "./file.c"` and `bun file.c`.

use crate::removed_feature::throw_for_removed_feature;
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::{JSGlobalObject, JSValue, JsResult, host_fn};
use bun_removable_features::Feature;

pub(crate) use platform::run;

unsafe extern "C" {
    /// Defined in `JSCFFIBridge.cpp`.
    pub(crate) safe fn Bun__FFI__isDisabled() -> bool;
}

fn report(log: &mut bun_ast::Log, error: bun_ast::Msg) -> crate::Error {
    log.errors += 1;
    log.add_msg(error);
    crate::Error::ParseError
}

pub(crate) fn load(
    global: &JSGlobalObject,
    path: &[u8],
    contents: Option<&[u8]>,
    is_main: bool,
    watch: &mut dyn FnMut(&[u8]),
    log: &mut bun_ast::Log,
) -> crate::Result<JSValue> {
    bun_removable_features::call_removable_or!(
        Ffi,
        Throw,
        { Err(throw_for_removed_feature(global, Feature::Ffi).into()) },
        platform::load,
        global,
        path,
        contents,
        is_main,
        watch,
        log
    )
}

pub(crate) fn refuse_call(cx: &mut JsScope<'_>, callee: JsLocal<'_>) -> JsResult<()> {
    let reason = host_fn::get_function_data(callee.to_js()).expect("set in `function_for`");
    // SAFETY: `function_for` has stored a string literal.
    let reason = unsafe { core::ffi::CStr::from_ptr(reason.cast()) };
    Err(cx.global().throw_type_error(format_args!(
        "This C function cannot be called from JavaScript yet, because {}",
        bstr::BStr::new(reason.to_bytes()),
    )))
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
mod platform {
    use super::*;
    use bun_bundler::c::compiler::unsupported_platform;

    #[inline(never)]
    pub(super) fn load(
        _: &JSGlobalObject,
        _: &[u8],
        _: Option<&[u8]>,
        _: bool,
        _: &mut dyn FnMut(&[u8]),
        log: &mut bun_ast::Log,
    ) -> crate::Result<JSValue> {
        Err(report(log, *unsupported_platform()))
    }

    pub(crate) fn run(_: &[u8], _: &[Box<[u8]>], log: &mut bun_ast::Log) -> crate::Result<u8> {
        Err(report(log, *unsupported_platform()))
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
mod platform {
    use super::*;
    use crate::ffi::abi_type::ABIType;
    use crate::ffi::ffi_body::{
        Bun__CreateJSCFFIFunction, Bun__FFI__replaceSignalFunction,
        throw_if_code_cannot_be_written, throw_if_compiler_is_disabled, throw_if_disabled,
    };
    use bun_bundler::c::compiler::{
        Process, compile, compiler_was_removed, message_of, symbol_of_process,
    };
    use bun_bundler::c::message;
    use bun_cc::{Diagnostic, Export, Interface, Mode, Source, Target, ValueType, image::is_image};
    use bun_cc_runtime::{Backend, Image, Program};
    use bun_core::{EncodedSlice, Mutex};
    use core::ffi::{CStr, c_char, c_int, c_void};
    use std::sync::Once;

    unsafe extern "C" {
        fn Bun__C__optimize(input: *const c_void) -> *mut c_void;
        safe fn Bun__C__hashOfDeclarations() -> u32;
        #[cfg_attr(target_os = "macos", link_name = "__stdoutp")]
        static stdout: *mut libc::FILE;
        static environ: *mut *mut c_char;
    }

    enum Code {
        Program(Program),
        Image(Image, Box<[u8]>),
    }

    impl Code {
        fn interface(&self) -> &Interface {
            match self {
                Code::Program(program) => program.interface(),
                Code::Image(image, _) => image.interface(),
            }
        }

        fn main(&self) -> Option<&Export> {
            let mut exports = self.interface().exports.iter();
            exports.find(|export| export.name == b"main")
        }
    }

    /// Like a shared library, a file is loaded once for all threads and stays: its code may have left pointers anywhere.
    static LOADED: Mutex<Vec<(Box<[u8]>, &'static Code)>> = Mutex::new(Vec::new());
    static AT_EXIT: Mutex<Vec<usize>> = Mutex::new(Vec::new());
    static AT_QUICK_EXIT: Mutex<Vec<usize>> = Mutex::new(Vec::new());

    fn call(function: usize) {
        // SAFETY: the address of a C function without parameters, whose code is never freed.
        unsafe { core::mem::transmute::<usize, extern "C" fn()>(function)() }
    }

    fn call_last_first(functions: &Mutex<Vec<usize>>) {
        loop {
            let Some(function) = functions.lock().pop() else {
                break;
            };
            call(function);
        }
    }

    extern "C" fn before_exit() {
        call_last_first(&AT_EXIT);
        // SAFETY: null stands for all streams.
        unsafe { libc::fflush(core::ptr::null_mut()) };
    }

    /// C leaves by `exit`, and Bun by `quick_exit`, which neither runs what `atexit` has registered nor flushes streams.
    fn run_handlers_at_exit() {
        static REGISTERED: Once = Once::new();
        REGISTERED.call_once(|| {
            bun_core::Global::add_exit_callback(before_exit);
            // SAFETY: a function without parameters.
            unsafe { libc::atexit(before_exit) };
        });
    }

    extern "C" fn at_exit(function: usize) -> c_int {
        AT_EXIT.lock().push(function);
        0
    }

    extern "C" fn at_quick_exit(function: usize) -> c_int {
        AT_QUICK_EXIT.lock().push(function);
        0
    }

    extern "C" fn quick_exit(status: c_int) -> ! {
        call_last_first(&AT_QUICK_EXIT);
        // SAFETY: ends the process.
        unsafe { libc::_exit(status) }
    }

    fn symbol(name: &CStr) -> *const c_void {
        match name.to_bytes() {
            b"atexit" => at_exit as *const c_void,
            b"at_quick_exit" => at_quick_exit as *const c_void,
            b"quick_exit" => quick_exit as *const c_void,
            _ => Bun__FFI__replaceSignalFunction(symbol_of_process(name).cast_mut()),
        }
    }

    unsafe extern "C" fn initialize_and_optimize(input: *const c_void) -> *mut c_void {
        static INITIALIZED: Once = Once::new();
        INITIALIZED.call_once(|| bun_jsc::initialize(Default::default()));
        // SAFETY: passed on from the compiler.
        unsafe { Bun__C__optimize(input) }
    }

    #[derive(Copy, Clone)]
    enum Engine {
        Runs,
        StartsWhenNeeded,
    }

    #[inline(never)]
    fn compile_to_run(source: Source<'_>, engine: Engine) -> Result<Program, Diagnostic> {
        let optimize = match engine {
            Engine::Runs => Bun__C__optimize,
            Engine::StartsWhenNeeded => initialize_and_optimize,
        };
        // SAFETY: these are the two functions of `JSC::AOT::C`.
        let backend = unsafe { Backend::new(optimize, Bun__C__hashOfDeclarations()) };
        let process = Process { symbol };
        compile(process, Mode::RunBySize, Target::HOST, backend, source)
    }

    /// Text is left to the compiler, which reads it to where it is needed.
    fn read_if_image(path: &[u8]) -> bun_sys::Maybe<Option<Vec<u8>>> {
        let file = bun_sys::File::openat(bun_sys::Fd::cwd(), path, bun_sys::O::RDONLY, 0)?;
        let mut start = [0; 16];
        let bytes = file.pread_all(&mut start, 0)?;
        let image = is_image(&start[..bytes]).then(|| file.read_to_end());
        image.transpose()
    }

    fn find_or_compile(
        path: &[u8],
        contents: Option<&[u8]>,
        engine: Engine,
        watch: &mut dyn FnMut(&[u8]),
    ) -> Result<&'static Code, Box<bun_ast::Msg>> {
        let read;
        let contents = match contents {
            Some(contents) => Some(contents),
            None => {
                watch(path);
                read = read_if_image(path).map_err(|error| {
                    message([error.name(), b" reading \"", path, b"\""].concat())
                })?;
                read.as_deref()
            }
        };
        let image = contents.filter(|it| is_image(it));
        let source = Source { path, contents };

        let mut loaded = LOADED.lock();
        let latest = loaded.iter().rfind(|entry| *entry.0 == *path);
        if let Some(&(_, code)) = latest
            && match code {
                Code::Program(program) => image.is_none() && program.has_been_made_of(source),
                Code::Image(_, bytes) => image == Some(bytes),
            }
        {
            return Ok(code);
        }

        let code = if let Some(bytes) = image {
            Image::load(&Process { symbol }, bytes).map(|image| Code::Image(image, bytes.into()))
        } else {
            bun_removable_features::call_removable_or!(
                Jit,
                Throw,
                { Err(compiler_was_removed()) },
                compile_to_run,
                source,
                engine
            )
            .map(Code::Program)
        };
        let code: &'static Code = Box::leak(Box::new(code.map_err(|error| {
            watch(&error.path);
            message_of(&error)
        })?));
        if let Code::Program(program) = code {
            program.files().iter().skip(1).for_each(|file| watch(file));
        }
        loaded.push((path.into(), code));

        run_handlers_at_exit();
        let interface = code.interface();
        AT_EXIT.lock().extend_from_slice(&interface.destructors);
        interface.constructors.iter().copied().for_each(call);
        Ok(code)
    }

    fn abi_type(value: ValueType) -> Option<ABIType> {
        Some(match value {
            ValueType::Void => ABIType::Void,
            ValueType::Bool => ABIType::Bool,
            ValueType::I8 => ABIType::Int8T,
            ValueType::U8 => ABIType::Uint8T,
            ValueType::I16 => ABIType::Int16T,
            ValueType::U16 => ABIType::Uint16T,
            ValueType::I32 => ABIType::Int32T,
            ValueType::U32 => ABIType::Uint32T,
            ValueType::I64 => ABIType::I64Fast,
            ValueType::U64 => ABIType::U64Fast,
            ValueType::F32 => ABIType::Float,
            ValueType::F64 => ABIType::Double,
            ValueType::Pointer => ABIType::Ptr,
            ValueType::String => ABIType::CString,
            ValueType::Other => return None,
        })
    }

    const MOST_PARAMETERS: usize = 32;

    fn why_it_cannot_be_called(export: &Export) -> Option<&'static CStr> {
        let signature = &export.signature;
        if signature.is_variadic {
            Some(c"it takes a variable number of arguments")
        } else if signature.parameters.len() > MOST_PARAMETERS {
            Some(c"it has more than 32 parameters")
        } else if signature.result == ValueType::Other {
            Some(c"it returns a struct, a union, a long double or a 128-bit integer")
        } else if signature.parameters.contains(&ValueType::Other) {
            Some(c"it takes a struct, a union, a long double or a 128-bit integer")
        } else {
            None
        }
    }

    fn function_for(global: &JSGlobalObject, export: &'static Export) -> JsResult<JSValue> {
        let name = EncodedSlice::utf8(&export.name);
        let signature = &export.signature;
        if let Some(refusal) = why_it_cannot_be_called(export) {
            return Ok(host_fn::new_function_with_data(
                global,
                Some(&name),
                signature.parameters.len() as u32,
                crate::generated_bindgen::c_module::Bun__CModule__refuseCall,
                refusal.as_ptr().cast_mut().cast(),
            ));
        }
        let tag = |value| abi_type(value).expect("checked above") as u8;
        let parameters: Vec<u8> = signature.parameters.iter().copied().map(tag).collect();
        // SAFETY: `parameters` outlives the call, and `address` is a function of this signature.
        bun_jsc::call_check_slow(global, || unsafe {
            Bun__CreateJSCFFIFunction(
                global,
                &raw const name,
                parameters.as_ptr(),
                parameters.len() as u32,
                tag(signature.result),
                export.address as *mut c_void,
                JSValue::UNDEFINED,
            )
        })
    }

    struct DefaultAction(c_int, core::mem::MaybeUninit<libc::sigaction>);

    impl DefaultAction {
        fn set(signal: c_int) -> DefaultAction {
            let mut before = core::mem::MaybeUninit::uninit();
            // SAFETY: `before` is writable.
            unsafe {
                libc::sigaction(signal, core::ptr::null(), before.as_mut_ptr());
                libc::signal(signal, libc::SIG_DFL);
            }
            DefaultAction(signal, before)
        }
    }

    impl Drop for DefaultAction {
        fn drop(&mut self) {
            // SAFETY: `set` has initialized it.
            unsafe { libc::sigaction(self.0, self.1.as_ptr(), core::ptr::null_mut()) };
        }
    }

    /// In the state in which a C program expects to find its process.
    fn call_main(main: &Export, name: &[u8], arguments: &[Box<[u8]>]) -> u8 {
        let mut argv: Vec<*mut c_char> = core::iter::once(name)
            .chain(arguments.iter().map(|argument| &**argument))
            .map(|argument| [argument, b"\0"].concat().leak().as_mut_ptr().cast())
            .collect();
        let argc = argv.len() as c_int;
        argv.push(core::ptr::null_mut());
        let argv = argv.leak().as_mut_ptr();
        bun_core::asan::ignore_object(argv.cast());
        let buffer = vec![0u8; libc::BUFSIZ as usize].leak();
        let _signals: Vec<_> = bun_core::CRASH_HANDLER_SIGNALS
            .into_iter()
            .chain([libc::SIGPIPE, libc::SIGXFSZ])
            .map(DefaultAction::set)
            .collect();
        // SAFETY: the buffer and the arguments are never freed, and `main` takes at most these parameters.
        let status = unsafe {
            let mode = if bun_sys::isatty(bun_sys::Fd::stdout()) {
                libc::_IOLBF
            } else {
                libc::_IOFBF
            };
            libc::setvbuf(stdout, buffer.as_mut_ptr().cast(), mode, buffer.len());
            core::mem::transmute::<
                usize,
                extern "C" fn(c_int, *mut *mut c_char, *mut *mut c_char) -> c_int,
            >(main.address)(argc, argv, environ)
        };
        before_exit();
        if main.signature.result == ValueType::Void {
            0
        } else {
            status as u8
        }
    }

    #[inline(never)]
    pub(super) fn load(
        global: &JSGlobalObject,
        path: &[u8],
        contents: Option<&[u8]>,
        is_main: bool,
        watch: &mut dyn FnMut(&[u8]),
        log: &mut bun_ast::Log,
    ) -> crate::Result<JSValue> {
        throw_if_disabled(global)?;
        throw_if_compiler_is_disabled(global)?;
        throw_if_code_cannot_be_written(global)?;
        let code = find_or_compile(path, contents, Engine::Runs, watch)
            .map_err(|error| report(log, *error))?;

        let is_program = is_main || matches!(code, Code::Image(image, _) if image.is_entry_point());
        let vm = global.bun_vm();
        if let Some(main) = code
            .main()
            .filter(|_| is_program && vm.is_main_thread.get())
        {
            let name = match bun_core::util::argv().get(0) {
                Some(executable) if !is_main => executable.as_bytes(),
                _ => path,
            };
            vm.exit_handler
                .exit_code
                .set(call_main(main, name, vm.argv));
        }

        let exports = JSValue::create_empty_object(global, code.interface().exports.len());
        for export in &code.interface().exports {
            let function = function_for(global, export)?;
            exports.put(global, EncodedSlice::utf8(&export.name), function);
        }
        Ok(exports)
    }

    /// Returns the exit code.
    pub(crate) fn run(
        path: &[u8],
        arguments: &[Box<[u8]>],
        log: &mut bun_ast::Log,
    ) -> crate::Result<u8> {
        let code = find_or_compile(path, None, Engine::StartsWhenNeeded, &mut |_| {})
            .map_err(|error| report(log, *error))?;
        let Some(main) = code.main() else {
            let error = message([b"\"", path, b"\" has no main()"].concat());
            return Err(report(log, *error));
        };
        Ok(call_main(main, path, arguments))
    }
}
