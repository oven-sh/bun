//! `import { f } from "./file.c"` and `bun file.c`.

use crate::removed_feature::throw_for_removed_feature;
use bun_ast::Loader;
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::{JSGlobalObject, JSValue, JsResult, host_fn};
use bun_removable_features::Feature;
use bun_standalone_graph::{File, Graph, is_bun_standalone_file_path};

pub(crate) use platform::{copy_code_of, evaluate};

unsafe extern "C" {
    /// Defined in `JSCFFIBridge.cpp`.
    pub(crate) safe fn Bun__FFI__isDisabled() -> bool;
}

fn report(log: &bun_ast::Log, error: bun_ast::Msg) -> crate::Error {
    log.errors.update(|n| n + 1);
    log.add_msg(error);
    crate::Error::ParseError
}

/// Returns the function for `ResolvedSourceTag::NativeCommonJs`.
pub(crate) fn load(
    global: &JSGlobalObject,
    path: &[u8],
    contents: Option<&[u8]>,
    is_static_code: bool,
    watch: &mut dyn FnMut(&[u8]),
    log: &bun_ast::Log,
) -> crate::Result<JSValue> {
    bun_removable_features::call_removable_or!(
        Ffi,
        Throw,
        { Err(throw_for_removed_feature(global, Feature::Ffi).into()) },
        platform::load,
        global,
        path,
        contents,
        is_static_code,
        watch,
        log
    )
}

/// The path, which is that of the source if the program runs in place, and the contents.
fn parts_of(file: &'static File) -> (&'static [u8], &'static [u8]) {
    let path = match is_bun_standalone_file_path(file.name) {
        true => file.name,
        false => file.name.strip_suffix(b".o").unwrap_or(file.name),
    };
    (path, file.contents.as_bytes())
}

pub(crate) fn load_embedded(cx: &mut JsScope<'_>, path: &[u8]) -> JsResult<JSValue> {
    let (exports, global) = (load_embedded_addon(cx, path)?, cx.global());
    let refuse = || global.throw_type_error(format_args!("the exports are not all functions"));
    if !exports.is_object() {
        return Err(refuse());
    }
    let list = exports.values(global)?;
    let mut all = list.array_iterator(global)?;
    while let Some(export) = all.next()? {
        if !export.is_callable() {
            return Err(refuse());
        }
    }
    Ok(list)
}

pub(crate) fn load_embedded_addon(cx: &mut JsScope<'_>, path: &[u8]) -> JsResult<JSValue> {
    let global = cx.global();
    let file = Graph::get_ref().and_then(|graph| graph.find_library(path));
    let Some((path, contents)) = file.filter(|it| it.loader == Loader::C).map(parts_of) else {
        let path = bstr::BStr::new(path);
        return Err(global.throw_type_error(format_args!("\"{path}\" is no embedded C file")));
    };
    let mut log = bun_ast::Log::init();
    match platform::load_and_evaluate(global, path, contents, &log) {
        Err(_) if log.has_errors() => {
            let text = bstr::BStr::new(&log.msgs.get_mut()[0].data.text);
            Err(global.throw(format_args!("{text}")))
        }
        loaded => Ok(loaded?),
    }
}

/// As for `run`.
pub(crate) fn run_embedded(
    graph: &'static Graph,
    arguments: &[Box<[u8]>],
    log: &bun_ast::Log,
) -> crate::Result<()> {
    let mut files = graph.files.values().iter();
    match files.find(|it| it.loader == Loader::C && platform::is_program(it.contents.as_bytes())) {
        Some(file) => {
            let (path, contents) = parts_of(file);
            run(path, Some(contents), arguments, log)
        }
        None => Ok(()),
    }
}

/// Ends the process, unless the module loader has to take over.
pub(crate) fn run(
    path: &[u8],
    embedded: Option<&[u8]>,
    arguments: &[Box<[u8]>],
    log: &bun_ast::Log,
) -> crate::Result<()> {
    bun_removable_features::call_removable_or!(
        Ffi,
        Throw,
        { Ok(()) },
        platform::run,
        path,
        embedded,
        arguments,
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

    pub(super) fn is_program(_: &[u8]) -> bool {
        false
    }

    pub(crate) fn copy_code_of(_: &'static Graph) {}

    pub(crate) fn evaluate(
        _: &mut JsScope<'_>,
        _: JsLocal<'_>,
        exports: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        Ok(exports.to_js())
    }

    #[inline(never)]
    pub(super) fn load(
        _: &JSGlobalObject,
        _: &[u8],
        _: Option<&[u8]>,
        _: bool,
        _: &mut dyn FnMut(&[u8]),
        log: &bun_ast::Log,
    ) -> crate::Result<JSValue> {
        Err(report(log, *unsupported_platform()))
    }

    pub(super) fn load_and_evaluate(
        _: &JSGlobalObject,
        _: &[u8],
        _: &[u8],
        log: &bun_ast::Log,
    ) -> crate::Result<JSValue> {
        Err(report(log, *unsupported_platform()))
    }

    #[inline(never)]
    pub(super) fn run(
        _: &[u8],
        _: Option<&[u8]>,
        _: &[Box<[u8]>],
        log: &bun_ast::Log,
    ) -> crate::Result<()> {
        Err(report(log, *unsupported_platform()))
    }
}

#[cfg(any(target_os = "linux", target_os = "macos", windows))]
mod platform {
    use super::*;
    use crate::ffi::abi_type::ABIType;
    use crate::ffi::c_process::{
        self, Alone, Arguments, MOST_PARAMETERS, NapiModule, arguments_for, before_exit, symbol,
    };
    use crate::ffi::c_segments::{self, copy_ahead};
    use crate::ffi::ffi_body::{
        Bun__CreateJSCFFIFunction, throw_if_code_cannot_be_written, throw_if_compiler_is_disabled,
        throw_if_disabled,
    };
    use bun_bundler::c::compiler::{Process, compile, message_of};
    use bun_bundler::c::message;
    use bun_cc::relocatable::{Role, index_in, is_compiled, role_of};
    use bun_cc::{Export, Interface, Options, Signature, Source, Target, ValueType};
    use bun_cc_runtime::{Bound, Program, Purpose};
    use bun_core::{EncodedSlice, Mutex};
    use bun_resolver::DataURL;
    use core::cell::OnceCell;
    use core::ffi::{CStr, c_int, c_void};
    use core::sync::atomic::{AtomicU32, Ordering::Relaxed};
    use std::sync::{Arc, OnceLock};

    unsafe extern "C" {
        safe fn Bun__FFI__throwIfOnlyStaticCodeRuns(global: &JSGlobalObject);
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
        Bound(Bound, Box<[u8]>),
    }

    impl Code {
        fn interface(&self) -> &Interface {
            match self {
                Code::Program(program) => program.interface(),
                Code::Bound(bound, _) => bound.interface(),
            }
        }

        fn export(&self, name: &[u8]) -> Option<&Export> {
            self.interface().export(name)
        }

        fn entry_point(&self) -> Option<&Export> {
            self.interface().entry_point(Target::HOST)
        }

        fn watch_headers(&self, watch: &mut dyn FnMut(&[u8])) {
            if let Code::Program(program) = self {
                program.files().iter().skip(1).for_each(|file| watch(file));
            }
        }
    }

    struct Loaded {
        path: Box<[u8]>,
        code: Code,
        /// By its constructors, once they have run.
        registered: OnceLock<Vec<NapiModule>>,
        /// The number of hot reloads ahead of the last call of `main`.
        main_ran_after: AtomicU32,
    }

    impl Loaded {
        fn start(&self, arguments: Option<Arguments>) -> &[NapiModule] {
            self.registered
                .get_or_init(|| c_process::start(self.code.interface(), arguments))
        }
    }

    /// Like a shared library, a file is loaded once for all threads and stays: its code may have left pointers anywhere.
    static LOADED: Mutex<Vec<&'static Loaded>> = Mutex::new(Vec::new());

    /// Text is left to the compiler, which reads it to where it is needed.
    fn read_if_compiled(path: &[u8]) -> bun_sys::Maybe<Option<Vec<u8>>> {
        let file = bun_sys::File::openat(bun_sys::Fd::cwd(), path, bun_sys::O::RDONLY, 0)?;
        let mut bytes = vec![0; 16];
        let at_first = file.read_all(&mut bytes)?;
        bytes.truncate(at_first);
        if !is_compiled(&bytes) {
            return Ok(None);
        }
        bytes.reserve(file.get_end_pos()?);
        file.read_to_end_into(&mut bytes)?;
        Ok(Some(bytes))
    }

    pub(super) fn is_program(compiled: &[u8]) -> bool {
        role_of(compiled).is_some_and(|it| it != Role::Library)
    }

    /// While memory can be written and then run.
    pub(crate) fn copy_code_of(graph: &'static Graph) {
        let files = graph.files.values().iter();
        for file in files.filter(|it| it.loader == Loader::C) {
            let contents = file.contents.as_bytes();
            bun_removable_features::call_removable_or!(Ffi, Throw, {}, copy_ahead, contents);
        }
    }

    /// Among the programs behind the payload.
    fn index_in_executable(path: &[u8], contents: &[u8]) -> Option<u32> {
        index_in(contents).filter(|_| is_bun_standalone_file_path(path))
    }

    fn find_or_compile(
        path: &[u8],
        contents: Option<&[u8]>,
        is_program: bool,
        reloads: u32,
        watch: &mut dyn FnMut(&[u8]),
    ) -> Result<&'static Loaded, Box<bun_ast::Msg>> {
        let read;
        let contents = match contents {
            Some(contents) => Some(contents),
            None if path.starts_with(b"data:") => {
                let url = DataURL::parse_without_check(path).ok();
                read = url.and_then(|it| it.decode_data().ok());
                let malformed =
                    || message([b"Could not decode the data URL \"", path, b"\""].concat());
                Some(read.as_deref().ok_or_else(malformed)?)
            }
            None => {
                watch(path);
                read = read_if_compiled(path).map_err(|error| {
                    message([error.name(), b" reading \"", path, b"\""].concat())
                })?;
                read.as_deref()
            }
        };
        let compiled = contents.filter(|it| is_compiled(it));
        let source = Source { path, contents };

        let mut loaded = LOADED.lock();
        let placed = compiled.and_then(|it| index_in_executable(path, it));
        let latest = loaded.iter().rfind(|entry| match &entry.code {
            Code::Bound(_, bytes) if placed.is_some() => index_in(bytes) == placed,
            _ => *entry.path == *path,
        });
        if let Some(&latest) = latest
            && (placed.is_some() || latest.main_ran_after.load(Relaxed) >= reloads)
            && match &latest.code {
                Code::Program(program) => compiled.is_none() && program.has_been_made_of(source),
                Code::Bound(_, bytes) => placed.is_some() || compiled == Some(bytes),
            }
        {
            latest.code.watch_headers(watch);
            return Ok(latest);
        }

        let code = if let Some(bytes) = compiled {
            let file = match bun_core::util::self_exe_path() {
                Ok(executable) if is_bun_standalone_file_path(path) => executable.as_bytes(),
                _ => path,
            };
            let directory = bun_paths::dirname(file).unwrap_or_default();
            let process = Process::new(symbol);
            let bound = match placed {
                None => c_segments::copy_of(bytes)
                    .and_then(|copy| Bound::from_copy(&process, copy, directory)),
                Some(index) => {
                    let segments = c_segments::of_executable().map_err(message)?;
                    // SAFETY: or else it would have been found.
                    unsafe { Bound::from_segments(&process, segments, index, directory) }
                }
            };
            bound.map(|bound| Code::Bound(bound, bytes.into()))
        } else {
            let (process, mut options) =
                (Arc::new(Process::new(symbol)), Options::new(Target::HOST));
            options.is_program = is_program;
            compile(process, options, Purpose::Run, &[source]).map(Code::Program)
        };
        let code = code.map_err(|error| {
            watch(&error.path);
            message_of(&error)
        })?;
        code.watch_headers(watch);
        let latest: &'static Loaded = Box::leak(Box::new(Loaded {
            path: path.into(),
            code,
            registered: OnceLock::new(),
            main_ran_after: AtomicU32::new(u32::MAX),
        }));
        loaded.push(latest);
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

    fn is_napi_callback(signature: &Signature) -> bool {
        signature.result == ValueType::NapiValue
            && signature.parameters == [ValueType::NapiEnv, ValueType::NapiCallbackInfo]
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
        if signature.uses_napi() {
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
                export.entry.unwrap_or(0) as *const c_void,
            )
        })
    }

    fn call_main(main: &Export, arguments: Arguments) -> c_int {
        let status = c_process::call_entry_point(main.address, arguments);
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

    fn name_of_program(path: &[u8], is_main: bool) -> &[u8] {
        match bun_core::util::argv().get(0) {
            Some(executable) if !is_main => executable.as_bytes(),
            _ => path,
        }
    }

    fn comes_with_program(contents: &[u8]) -> bool {
        let mut files = Graph::get_ref()
            .map_or(&[][..], |it| it.files.values())
            .iter();
        files.any(|it| it.loader == Loader::C && core::ptr::eq(it.contents.as_bytes(), contents))
    }

    fn find_or_compile_if_allowed(
        global: &JSGlobalObject,
        path: &[u8],
        contents: Option<&[u8]>,
        is_static_code: bool,
        watch: &mut dyn FnMut(&[u8]),
        log: &bun_ast::Log,
    ) -> crate::Result<&'static Loaded> {
        throw_if_disabled(global)?;
        if !contents.is_some_and(comes_with_program) {
            throw_if_compiler_is_disabled(global)?;
            throw_if_code_cannot_be_written(global)?;
            if !is_static_code {
                bun_jsc::call_check_slow(global, || Bun__FFI__throwIfOnlyStaticCodeRuns(global))?;
            }
        }
        let vm = global.bun_vm();
        let is_program = vm.main() == Some(path) && vm.is_main_thread.get();
        let reloads = vm.hot_reload_counter.get();
        find_or_compile(path, contents, is_program, reloads, watch)
            .map_err(|error| report(log, *error))
    }

    #[inline(never)]
    pub(super) fn load(
        global: &JSGlobalObject,
        path: &[u8],
        contents: Option<&[u8]>,
        is_static_code: bool,
        watch: &mut dyn FnMut(&[u8]),
        log: &bun_ast::Log,
    ) -> crate::Result<JSValue> {
        let loaded =
            find_or_compile_if_allowed(global, path, contents, is_static_code, watch, log)?;
        Ok(host_fn::new_function_with_data(
            global,
            None,
            1,
            crate::generated_bindgen::c_module::Bun__CModule__evaluate,
            core::ptr::from_ref(loaded).cast_mut().cast(),
        ))
    }

    pub(crate) fn evaluate(
        cx: &mut JsScope<'_>,
        callee: JsLocal<'_>,
        exports: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        let loaded = host_fn::get_function_data(callee.to_js()).expect("set in `load`");
        // SAFETY: `load` has stored what `find_or_compile` has leaked.
        let loaded: &'static Loaded = unsafe { &*loaded.cast() };
        let is_main = cx.global().bun_vm().main() == Some(&*loaded.path);
        evaluate_into(cx.global(), loaded, is_main, exports.to_js())
    }

    /// Of what is embedded.
    pub(super) fn load_and_evaluate(
        global: &JSGlobalObject,
        path: &[u8],
        contents: &[u8],
        log: &bun_ast::Log,
    ) -> crate::Result<JSValue> {
        let loaded =
            find_or_compile_if_allowed(global, path, Some(contents), true, &mut |_| {}, log)?;
        let is_main = !is_bun_standalone_file_path(path) && is_program(contents);
        let exports = JSValue::create_empty_object(global, 0);
        Ok(evaluate_into(global, loaded, is_main, exports)?)
    }

    fn evaluate_into(
        global: &JSGlobalObject,
        loaded: &'static Loaded,
        is_main: bool,
        exports: JSValue,
    ) -> JsResult<JSValue> {
        let (code, path, vm) = (&loaded.code, &*loaded.path, global.bun_vm());
        let is_program = is_main || matches!(code, Code::Bound(_, bytes) if is_program(bytes));
        let reloads = vm.hot_reload_counter.get();
        let main = code.entry_point().filter(|_| {
            is_program
                && vm.is_main_thread.get()
                && loaded.main_ran_after.swap(reloads, Relaxed) != reloads
        });
        let main = main.map(|main| {
            let program = name_of_program(path, is_main);
            let alone = (!main.signature.uses_napi()).then(Alone::begin);
            if reloads != 0 {
                c_process::forget_options();
            }
            (main, arguments_for(main, program, vm.argv), alone)
        });

        let registered = loaded.start(main.as_ref().map(|it| it.1));
        let made = OnceCell::new();
        let env = NapiEnv { code, path, made };
        let initialize = code.export(b"napi_register_module_v1");
        let is_addon = initialize.is_some() || !registered.is_empty();
        let export_functions = || {
            for export in code.interface().exports.iter().filter(|_| !is_addon) {
                let function = function_for(global, export, &env)?;
                exports.put(global, EncodedSlice::utf8(&export.name), function);
            }
            JsResult::Ok(())
        };
        let status = match main {
            Some((main, arguments, Some(alone))) => {
                let status = call_main(main, arguments);
                before_exit();
                drop(alone);
                export_functions().map(|()| status)?
            }
            // What it runs may ask for them.
            Some((main, arguments, None)) => {
                export_functions()?;
                call_main_from_js(global, function_for(global, main, &env)?, arguments)?
            }
            None => export_functions().map(|()| 0)?,
        };
        if status as u8 != 0 {
            vm.exit_handler.exit_code.set(status as u8);
        }
        if !is_addon {
            return Ok(exports);
        }
        bun_removable_features::call_removable_or!(
            NativeAddons,
            Throw,
            { Err(throw_for_removed_feature(global, Feature::NativeAddons)) },
            initialize_addon,
            global,
            registered,
            initialize,
            &env
        )
    }

    /// Leaves a program alone that needs the engine, which has to start ahead of its code.
    #[inline(never)]
    pub(super) fn run(
        path: &[u8],
        embedded: Option<&[u8]>,
        arguments: &[Box<[u8]>],
        log: &bun_ast::Log,
    ) -> crate::Result<()> {
        if embedded.is_some_and(|it| role_of(it) != Some(Role::WholeBundle)) {
            return Ok(());
        }
        c_process::remember_descriptors();
        let loaded = find_or_compile(path, embedded, true, 0, &mut |_| {})
            .map_err(|error| report(log, *error))?;
        let Some(main) = loaded.code.entry_point() else {
            if embedded.is_some() {
                return Ok(());
            }
            let error = message([b"\"", path, b"\" has no main()"].concat());
            return Err(report(log, *error));
        };
        if main.signature.uses_napi() {
            return Ok(());
        }
        if Graph::get_ref().is_some_and(|it| it.compiled_program.is_some()) {
            bun_jsc::compiled_program::run_without_engine();
        }
        let name = name_of_program(path, !is_bun_standalone_file_path(path));
        let arguments = arguments_for(main, name, arguments);
        let _to_the_end = Alone::begin();
        // The thread that gives memory back after a delay would take signals that are meant for the program.
        #[cfg(unix)]
        bun_alloc::mimalloc::Opt::Scavenger.set(0);
        #[cfg(unix)]
        bun_cc_runtime::note_that_there_is_one_thread();
        c_process::give_back_descriptors();
        loaded.start(Some(arguments));
        c_process::exit(call_main(main, arguments))
    }
}
