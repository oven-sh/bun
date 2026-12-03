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

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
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

    pub(crate) fn run(_: &[u8], _: &[Box<[u8]>], log: &mut bun_ast::Log) -> crate::Result<()> {
        Err(report(log, *unsupported_platform()))
    }
}

#[cfg(any(target_os = "linux", target_os = "macos", windows))]
mod platform {
    use super::*;
    use crate::ffi::abi_type::ABIType;
    use crate::ffi::c_process::{self, Alone, Arguments, arguments_for, before_exit, call};
    use crate::ffi::ffi_body::{
        Bun__CreateJSCFFIFunction, throw_if_code_cannot_be_written, throw_if_compiler_is_disabled,
        throw_if_disabled,
    };
    use bun_bundler::c::compiler::{Find, Process, compile, compiler_was_removed, message_of};
    use bun_bundler::c::message;
    use bun_cc::image::is_image;
    use bun_cc::{Diagnostic, Export, Interface, Signature, Source, Target, ValueType};
    use bun_cc_runtime::{Backend, Image, Program, Purpose};
    use bun_core::{EncodedSlice, Mutex};
    use bun_standalone_graph::is_bun_standalone_file_path;
    use core::cell::{Cell, OnceCell};
    use core::ffi::{CStr, c_int, c_void};
    use core::sync::atomic::{AtomicU32, Ordering::Relaxed};
    use std::sync::{Once, OnceLock};

    unsafe extern "C" {
        fn Bun__C__optimize(input: *const c_void) -> *mut c_void;
        safe fn Bun__C__hashOfDeclarations() -> u32;
        fn Bun__CreateJSCFFIFunctionWithNapiEnv(
            global: &JSGlobalObject,
            env: *mut c_void,
            name: &EncodedSlice,
            parameters: *const u8,
            count: u32,
            result: u8,
            target: usize,
        ) -> JSValue;
        fn Bun__CreateFunctionForNapiCallback(
            env: *mut c_void,
            name: &EncodedSlice,
            callback: usize,
        ) -> JSValue;
        fn Bun__makeNapiEnvForFile(
            global: &JSGlobalObject,
            get_version: usize,
            default_version: i32,
            path: *const u8,
            path_len: usize,
        ) -> *mut c_void;
        fn Bun__initializeNapiModule(env: *mut c_void, initialize: usize) -> JSValue;
        fn Bun__initializeRegisteredNapiModules(
            global: &JSGlobalObject,
            modules: *const NapiModule,
            count: usize,
        ) -> JSValue;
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

        fn export(&self, name: &[u8]) -> Option<&Export> {
            let mut exports = self.interface().exports.iter();
            exports.find(|export| export.name == name)
        }

        fn entry_point(&self) -> Option<&Export> {
            let mut names = c_process::ENTRY_POINTS.into_iter();
            names.find_map(|name| self.export(name))
        }
    }

    /// `napi_module`
    type NapiModule = [usize; 9];

    struct Loaded {
        code: Code,
        /// By its constructors, once they have run.
        registered: OnceLock<Vec<NapiModule>>,
        /// The number of hot reloads ahead of the last call of `main`.
        main_ran_after: AtomicU32,
    }

    thread_local! {
        static REGISTERED: Cell<Vec<NapiModule>> = const { Cell::new(Vec::new()) };
    }

    impl Loaded {
        fn start(&self) -> &[NapiModule] {
            self.registered.get_or_init(|| {
                let interface = self.code.interface();
                c_process::prepare_for(interface);
                let outer = REGISTERED.take();
                interface.constructors.iter().copied().for_each(call);
                REGISTERED.replace(outer)
            })
        }
    }

    /// Like a shared library, a file is loaded once for all threads and stays: its code may have left pointers anywhere.
    static LOADED: Mutex<Vec<(Box<[u8]>, &'static Loaded)>> = Mutex::new(Vec::new());

    extern "C" fn napi_module_register(module: Option<&NapiModule>) {
        let mut registered = REGISTERED.take();
        registered.push(module.copied().unwrap_or_default());
        REGISTERED.set(registered);
    }

    fn symbol(name: &CStr, find: Find<'_>) -> *const c_void {
        match name.to_bytes() {
            b"napi_module_register" => napi_module_register as *const c_void,
            _ => c_process::symbol(name, find),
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
        let process = Process::new(symbol);
        compile(process, Target::HOST, Purpose::Run(backend), source)
    }

    /// Text is left to the compiler, which reads it to where it is needed.
    fn read_if_image(path: &[u8]) -> bun_sys::Maybe<Option<Vec<u8>>> {
        let file = bun_sys::File::openat(bun_sys::Fd::cwd(), path, bun_sys::O::RDONLY, 0)?;
        let mut bytes = vec![0; 16];
        let at_first = file.read_all(&mut bytes)?;
        bytes.truncate(at_first);
        if !is_image(&bytes) {
            return Ok(None);
        }
        bytes.reserve(file.get_end_pos()?);
        file.read_to_end_into(&mut bytes)?;
        Ok(Some(bytes))
    }

    fn find_or_compile(
        path: &[u8],
        contents: Option<&[u8]>,
        engine: Engine,
        watch: &mut dyn FnMut(&[u8]),
    ) -> Result<&'static Loaded, Box<bun_ast::Msg>> {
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
        if let Some(&(_, latest)) = latest
            && match &latest.code {
                Code::Program(program) => image.is_none() && program.has_been_made_of(source),
                Code::Image(_, bytes) => image == Some(bytes),
            }
        {
            return Ok(latest);
        }

        let code = if let Some(bytes) = image {
            let file = match bun_core::util::self_exe_path() {
                Ok(executable) if is_bun_standalone_file_path(path) => executable.as_bytes(),
                _ => path,
            };
            let directory = bun_paths::dirname(file).unwrap_or_default();
            let image = Image::load(&Process::new(symbol), bytes, directory);
            image.map(|image| Code::Image(image, bytes.into()))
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
        let code = code.map_err(|error| {
            watch(&error.path);
            message_of(&error)
        })?;
        if let Code::Program(program) = &code {
            program.files().iter().skip(1).for_each(|file| watch(file));
        }
        let latest: &'static Loaded = Box::leak(Box::new(Loaded {
            code,
            registered: OnceLock::new(),
            main_ran_after: AtomicU32::new(u32::MAX),
        }));
        loaded.push((path.into(), latest));
        Ok(latest)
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
            ValueType::Pointer | ValueType::NapiCallbackInfo => ABIType::Ptr,
            ValueType::String => ABIType::CString,
            ValueType::NapiEnv => ABIType::NapiEnv,
            ValueType::NapiValue => ABIType::NapiValue,
            ValueType::Other => return None,
        })
    }

    const MOST_PARAMETERS: usize = 32;

    fn is_napi_callback(signature: &Signature) -> bool {
        signature.result == ValueType::NapiValue
            && signature.parameters == [ValueType::NapiEnv, ValueType::NapiCallbackInfo]
    }

    fn uses_napi(signature: &Signature) -> bool {
        let mut all = signature.parameters.iter().chain([&signature.result]);
        all.any(|it| matches!(it, ValueType::NapiEnv | ValueType::NapiValue))
    }

    fn tag(value: ValueType) -> u8 {
        abi_type(value).expect("it can be called") as u8
    }

    /// The functions of a module share it.
    struct NapiEnv<'a> {
        code: &'a Code,
        path: &'a [u8],
        made: OnceCell<*mut c_void>,
    }

    impl NapiEnv<'_> {
        fn get(&self, global: &JSGlobalObject) -> *mut c_void {
            const VERSION_OF_HEADERS: i32 = 10;
            let version = self.code.export(b"node_api_module_get_api_version_v1");
            // SAFETY: what has this name has the type that `NAPI_MODULE_INIT` gives it.
            *self.made.get_or_init(|| unsafe {
                Bun__makeNapiEnvForFile(
                    global,
                    version.map_or(0, |it| it.address),
                    VERSION_OF_HEADERS,
                    self.path.as_ptr(),
                    self.path.len(),
                )
            })
        }
    }

    #[inline(never)]
    fn function_with_napi(
        global: &JSGlobalObject,
        export: &'static Export,
        env: &NapiEnv<'_>,
    ) -> JsResult<JSValue> {
        let env = env.get(global);
        let (name, signature) = (EncodedSlice::utf8(&export.name), &export.signature);
        let parameters: Vec<u8> = signature.parameters.iter().copied().map(tag).collect();
        // SAFETY: `parameters` outlives the call, and `address` is a function of this signature.
        bun_jsc::call_check_slow(global, || unsafe {
            if is_napi_callback(signature) {
                return Bun__CreateFunctionForNapiCallback(env, &name, export.address);
            }
            Bun__CreateJSCFFIFunctionWithNapiEnv(
                global,
                env,
                &name,
                parameters.as_ptr(),
                parameters.len() as u32,
                tag(signature.result),
                export.address,
            )
        })
    }

    #[inline(never)]
    fn initialize_addon(
        global: &JSGlobalObject,
        registered: &[NapiModule],
        initialize: Option<&Export>,
        env: &NapiEnv<'_>,
    ) -> JsResult<JSValue> {
        // SAFETY: as above.
        bun_jsc::call_zero_is_throw(global, || unsafe {
            match initialize.filter(|_| registered.is_empty()) {
                Some(it) => Bun__initializeNapiModule(env.get(global), it.address),
                None => {
                    let (modules, count) = (registered.as_ptr(), registered.len());
                    Bun__initializeRegisteredNapiModules(global, modules, count)
                }
            }
        })
    }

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
        } else if signature.result == ValueType::NapiEnv {
            Some(c"it returns a napi_env")
        } else if signature.parameters.contains(&ValueType::NapiCallbackInfo)
            && !is_napi_callback(signature)
        {
            Some(c"it takes a napi_callback_info, and is not a napi_callback")
        } else {
            None
        }
    }

    fn function_for(
        global: &JSGlobalObject,
        export: &'static Export,
        env: &NapiEnv<'_>,
    ) -> JsResult<JSValue> {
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
        if uses_napi(signature) {
            return bun_removable_features::call_removable_or!(
                NativeAddons,
                Throw,
                { Err(throw_for_removed_feature(global, Feature::NativeAddons)) },
                function_with_napi,
                global,
                export,
                env
            );
        }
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

    fn call_main_alone(main: &Export, [a, b, c, d]: Arguments, _alone: Alone) -> c_int {
        type Main = extern "C" fn(usize, usize, usize, usize) -> c_int;
        // SAFETY: it takes at most these parameters.
        let status = unsafe { core::mem::transmute::<usize, Main>(main.address) }(a, b, c, d);
        before_exit();
        if main.signature.result == ValueType::Void {
            0
        } else {
            status
        }
    }

    fn call_main_from_js(
        global: &JSGlobalObject,
        main: JSValue,
        arguments: Arguments,
    ) -> JsResult<c_int> {
        let arguments = arguments.map(|it| JSValue::js_number(it as f64));
        let status = main.call(global, JSValue::UNDEFINED, &arguments)?;
        Ok(if status.is_number() {
            status.as_number() as i64 as c_int
        } else {
            0
        })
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
        let loaded = find_or_compile(path, contents, Engine::Runs, watch)
            .map_err(|error| report(log, *error))?;
        let code = &loaded.code;
        let is_program = is_main || matches!(code, Code::Image(image, _) if image.is_entry_point());
        let vm = global.bun_vm();
        let reloads = vm.hot_reload_counter.get();
        let main = code.entry_point().filter(|_| {
            is_program
                && vm.is_main_thread.get()
                && loaded.main_ran_after.swap(reloads, Relaxed) != reloads
        });
        let main = main.map(|main| {
            let name = match bun_core::util::argv().get(0) {
                Some(executable) if !is_main => executable.as_bytes(),
                _ => path,
            };
            let alone = (!uses_napi(&main.signature)).then(Alone::begin);
            (main, arguments_for(&main.name, name, vm.argv), alone)
        });

        let registered = loaded.start();
        let made = OnceCell::new();
        let env = NapiEnv { code, path, made };
        if let Some((main, arguments, alone)) = main {
            let status = match alone {
                Some(alone) => call_main_alone(main, arguments, alone),
                None => call_main_from_js(global, function_for(global, main, &env)?, arguments)?,
            };
            if status as u8 != 0 {
                vm.exit_handler.exit_code.set(status as u8);
            }
        }

        let initialize = code.export(b"napi_register_module_v1");
        if initialize.is_some() || !registered.is_empty() {
            return Ok(bun_removable_features::call_removable_or!(
                NativeAddons,
                Throw,
                { Err(throw_for_removed_feature(global, Feature::NativeAddons)) },
                initialize_addon,
                global,
                registered,
                initialize,
                &env
            )?);
        }

        let exports = JSValue::create_empty_object(global, code.interface().exports.len());
        for export in &code.interface().exports {
            let function = function_for(global, export, &env)?;
            exports.put(global, EncodedSlice::utf8(&export.name), function);
        }
        Ok(exports)
    }

    /// Ends the process, unless the program needs the engine, which has to start ahead of its code.
    pub(crate) fn run(
        path: &[u8],
        arguments: &[Box<[u8]>],
        log: &mut bun_ast::Log,
    ) -> crate::Result<()> {
        let loaded = find_or_compile(path, None, Engine::StartsWhenNeeded, &mut |_| {})
            .map_err(|error| report(log, *error))?;
        let Some(main) = loaded.code.entry_point() else {
            let error = message([b"\"", path, b"\" has no main()"].concat());
            return Err(report(log, *error));
        };
        if uses_napi(&main.signature) {
            return Ok(());
        }
        let arguments = arguments_for(&main.name, path, arguments);
        let alone = Alone::begin();
        loaded.start();
        c_process::exit(call_main_alone(main, arguments, alone))
    }
}
