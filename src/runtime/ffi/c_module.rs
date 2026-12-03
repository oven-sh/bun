//! `import { f } from "./file.c"` and `bun file.c`.

use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::{JSGlobalObject, JSValue, JsResult, host_fn};

pub(crate) use platform::{load, run};

unsafe extern "C" {
    /// Defined in `JSCFFIBridge.cpp`.
    pub(crate) safe fn Bun__FFI__isDisabled() -> bool;
}

fn report(log: &mut bun_ast::Log, error: bun_ast::Msg) -> crate::Error {
    log.errors += 1;
    log.add_msg(error);
    crate::Error::ParseError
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

#[cfg(not(all(target_os = "linux", target_arch = "x86_64")))]
mod platform {
    use super::*;
    use bun_bundler::c::compiler::unsupported_platform;

    pub(crate) fn load(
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

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
mod platform {
    use super::*;
    use crate::ffi::abi_type::ABIType;
    use crate::ffi::ffi_body::{
        Bun__CreateJSCFFIFunction, Bun__FFI__replaceSignalFunction,
        throw_if_code_cannot_be_written, throw_if_compiler_is_disabled, throw_if_disabled,
    };
    use bun_bundler::c::compiler::{Files, message_of, options, symbol_of_process};
    use bun_bundler::c::message;
    use bun_cc::{Backend, Export, Image, Mode, Program, ValueType};
    use bun_core::{EncodedSlice, Mutex};
    use core::ffi::{CStr, c_char, c_int, c_void};

    unsafe extern "C" {
        fn Bun__C__optimize(input: *const c_void) -> *mut c_void;
        safe fn Bun__C__hashOfDeclarations() -> u32;
        static stdout: *mut libc::FILE;
        static environ: *mut *mut c_char;
    }

    enum Code {
        Program(Program),
        Image(Image, Box<[u8]>),
    }

    impl Code {
        fn exports(&self) -> &[Export] {
            match self {
                Code::Program(program) => program.exports(),
                Code::Image(image, _) => image.exports(),
            }
        }

        fn constructors_and_destructors(&self) -> (&[usize], &[usize]) {
            match self {
                Code::Program(program) => (program.constructors(), program.destructors()),
                Code::Image(image, _) => (image.constructors(), image.destructors()),
            }
        }

        fn main(&self) -> Option<&Export> {
            self.exports().iter().find(|export| export.name == b"main")
        }
    }

    /// Like a shared library, a file is loaded once for all threads and stays: its code may have left pointers anywhere.
    static LOADED: Mutex<Vec<(Box<[u8]>, &'static Code)>> = Mutex::new(Vec::new());
    static AT_EXIT: Mutex<Vec<usize>> = Mutex::new(Vec::new());

    fn call(function: usize) {
        // SAFETY: the address of a C function without parameters, whose code is never freed.
        unsafe { core::mem::transmute::<usize, extern "C" fn()>(function)() }
    }

    /// Bun leaves by `quick_exit`, which neither runs what `atexit` has registered nor flushes streams.
    extern "C" fn at_exit(function: usize) -> c_int {
        AT_EXIT.lock().push(function);
        0
    }

    extern "C" fn before_exit() {
        loop {
            let Some(function) = AT_EXIT.lock().pop() else {
                break;
            };
            call(function);
        }
        // SAFETY: null stands for all streams.
        unsafe { libc::fflush(core::ptr::null_mut()) };
    }

    fn symbol(name: &CStr) -> *const c_void {
        if name == c"atexit" {
            return at_exit as *const c_void;
        }
        Bun__FFI__replaceSignalFunction(symbol_of_process(name).cast_mut())
    }

    type Optimize = unsafe extern "C" fn(*const c_void) -> *mut c_void;

    unsafe extern "C" fn initialize_and_optimize(input: *const c_void) -> *mut c_void {
        static INITIALIZED: std::sync::Once = std::sync::Once::new();
        INITIALIZED.call_once(|| bun_jsc::initialize(Default::default()));
        // SAFETY: passed on from the compiler.
        unsafe { Bun__C__optimize(input) }
    }

    fn find_or_compile(
        path: &[u8],
        contents: Option<&[u8]>,
        optimize: Optimize,
        watch: &mut dyn FnMut(&[u8]),
    ) -> Result<&'static Code, Box<bun_ast::Msg>> {
        let read;
        let contents = match contents {
            Some(contents) => contents,
            None => {
                watch(path);
                read = bun_sys::File::read_from(bun_sys::Fd::cwd(), path).map_err(|error| {
                    message([error.name(), b" reading \"", path, b"\""].concat())
                })?;
                &read
            }
        };
        let is_image = Image::is_image(contents);
        let files = Files {
            at_hand: (!is_image).then(|| (path.into(), contents.into())),
            symbol,
        };

        let mut loaded = LOADED.lock();
        let known = loaded.iter().position(|entry| *entry.0 == *path);
        if let Some(code) = known
            .map(|index| loaded[index].1)
            .filter(|code| match code {
                Code::Program(program) => !is_image && program.has_been_made_of_files_of(&files),
                Code::Image(_, bytes) => **bytes == *contents,
            })
        {
            return Ok(code);
        }

        let code = if is_image {
            Image::load(&files, contents).map(|image| Code::Image(image, contents.into()))
        } else {
            let mut options = options(Mode::RunBySize);
            // SAFETY: these are the two functions of `JSC::AOT::C`.
            options.backend = unsafe { Backend::new(optimize, Bun__C__hashOfDeclarations()) };
            Program::compile(Box::new(files), options, &[path]).map(Code::Program)
        };
        let code: &'static Code = Box::leak(Box::new(code.map_err(|error| {
            watch(&error.path);
            message_of(&error)
        })?));
        if let Code::Program(program) = code {
            program.files().iter().skip(1).for_each(|file| watch(file));
        }
        match known {
            Some(index) => loaded[index].1 = code,
            None => loaded.push((path.into(), code)),
        }

        bun_core::Global::add_exit_callback(before_exit);
        let (constructors, destructors) = code.constructors_and_destructors();
        AT_EXIT.lock().extend_from_slice(destructors);
        constructors.iter().copied().for_each(call);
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
            >(main.address)(argc, argv.leak().as_mut_ptr(), environ)
        };
        before_exit();
        if main.signature.result == ValueType::Void {
            0
        } else {
            status as u8
        }
    }

    pub(crate) fn load(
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
        let code = find_or_compile(path, contents, Bun__C__optimize, watch)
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

        let exports = JSValue::create_empty_object(global, code.exports().len());
        for export in code.exports() {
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
        let code = find_or_compile(path, None, initialize_and_optimize, &mut |_| {})
            .map_err(|error| report(log, *error))?;
        let Some(main) = code.main() else {
            let error = message([b"\"", path, b"\" has no main()"].concat());
            return Err(report(log, *error));
        };
        Ok(call_main(main, path, arguments))
    }
}
