use core::cell::Cell;
use core::ffi::c_void;
use core::mem::ManuallyDrop;
use std::io::Write as _;

use bstr::BStr;

use bun_collections::StringArrayHashMap;
use bun_core::{EncodedSlice, ZBox, env_var};
use bun_jsc::bindgen::{JsLocal, JsPayload as _, JsScope, JsWrapper};
use bun_jsc::bun_string_jsc;
use bun_jsc::{
    self as jsc, ErrorCode, JSGlobalObject, JSObject, JSPropertyIterator, JSValue, JsCell, JsClass,
    JsResult, SystemError,
};
use bun_resolver::fs as Fs;

use crate::generated_bindgen::ffi::js_FFI as js;

use super::{cc, get_dl_error};

// ─── Local extern thin-wrappers (codegen / `bun_jsc` surface not yet wired) ──
unsafe extern "C" {
    /// `BunSignalActions.cpp`.
    pub(super) safe fn Bun__FFI__replaceSignalFunction(function: *mut c_void) -> *mut c_void;
    /// `host_fn::NewRuntimeFunction` — `Bun__CreateFFIFunctionValue`.
    fn Bun__CreateFFIFunctionValue(
        global: *const JSGlobalObject,
        symbol_name: *const EncodedSlice,
        arg_count: u32,
        function_pointer: *const c_void,
        add_ptr_property: bool,
        input_function_ptr: *mut c_void,
    ) -> JSValue;

    pub(super) fn Bun__CreateJSCFFIFunction(
        global: *const JSGlobalObject,
        symbol_name: *const EncodedSlice,
        arg_types: *const u8,
        arg_count: u32,
        return_type: u8,
        target: *mut c_void,
        owner: JSValue,
    ) -> JSValue;

    fn Bun__CreateJSCFFICallback(
        global: *const JSGlobalObject,
        callable: JSValue,
        arg_types: *const u8,
        arg_count: u32,
        return_type: u8,
        threadsafe: bool,
    ) -> JSValue;
}

/// `Ok(JSValue::ZERO)` is the C++ side's "could not create" without a
/// pending exception; a TypeError for an unsupported signature comes back as
/// `Err`.
fn create_jsc_ffi_function(
    global: &JSGlobalObject,
    symbol_name: &EncodedSlice,
    function: &Function,
    target: *mut c_void,
    owner: JSValue,
) -> JsResult<JSValue> {
    let arg_types: Vec<u8> = function.arg_types.iter().map(|t| *t as u8).collect();
    // SAFETY: `global` is a live JSC handle and `arg_types` outlives the call.
    jsc::call_check_slow(global, || unsafe {
        Bun__CreateJSCFFIFunction(
            global,
            symbol_name,
            if arg_types.is_empty() {
                core::ptr::null()
            } else {
                arg_types.as_ptr()
            },
            u32::try_from(arg_types.len()).expect("int cast"),
            function.return_type as u8,
            target,
            owner,
        )
    })
}

pub(super) fn throw_if_compiler_is_disabled(global: &JSGlobalObject) -> JsResult<()> {
    if global.bun_vm().allow_ffi_cc() {
        return Ok(());
    }
    Err(global
        .err(
            ErrorCode::FFI_CC_DISABLED,
            format_args!("Cannot compile C code because the bun:ffi C compiler is disabled."),
        )
        .throw())
}

pub(super) fn throw_if_code_cannot_be_written(global: &JSGlobalObject) -> JsResult<()> {
    if !bun_jsc::compiled_program::is_write_execute_memory_denied() {
        return Ok(());
    }
    Err(global
        .err(
            ErrorCode::FFI_CC_DISABLED,
            format_args!(
                "Cannot compile C code because this process can't create executable memory (PR_SET_MDWE). An executable built with bun compile turns that on when it starts."
            ),
        )
        .throw())
}

/// Throws in a Bun built with `--ffi=off`. Loading a library runs its constructors.
pub(super) fn throw_if_disabled(global: &JSGlobalObject) -> JsResult<()> {
    unsafe extern "C" {
        /// Defined in `JSCFFIBridge.cpp`.
        safe fn Bun__FFI__throwIfDisabled(global: &JSGlobalObject);
    }
    jsc::call_check_slow(global, || Bun__FFI__throwIfDisabled(global))
}

/// `host_fn::NewRuntimeFunction` thin wrapper. See host_fn.rs:310.
#[inline]
fn new_runtime_function(
    global: &JSGlobalObject,
    symbol_name: &EncodedSlice,
    arg_count: u32,
    function_pointer: *const c_void,
    add_ptr_property: bool,
    input_function_ptr: Option<*mut c_void>,
) -> JSValue {
    // SAFETY: thin FFI wrapper; `global` is a live opaque JSC handle,
    // `function_pointer` is a JIT'd entry point owned by the caller.
    unsafe {
        Bun__CreateFFIFunctionValue(
            global,
            symbol_name,
            arg_count,
            function_pointer,
            add_ptr_property,
            input_function_ptr.unwrap_or(core::ptr::null_mut()),
        )
    }
}

pub(crate) struct FFI {
    /// Leaked when not close()d: dlclose on GC is unsound because .ptr addresses escape the collector's view.
    pub dylib: ManuallyDrop<Cell<Option<bun_sys::DynLib>>>,
    /// Leaked like `dylib`.
    pub functions: ManuallyDrop<JsCell<StringArrayHashMap<Function>>>,
    /// Leaked like `dylib`.
    compiled: ManuallyDrop<Cell<Option<cc::Compiled>>>,
}

impl Default for FFI {
    fn default() -> Self {
        Self {
            dylib: ManuallyDrop::new(Cell::new(None)),
            functions: ManuallyDrop::new(JsCell::new(StringArrayHashMap::default())),
            compiled: ManuallyDrop::new(Cell::new(None)),
        }
    }
}

/// A string, or an array of them. Leaves out those that are empty.
fn strings_from_js(
    global: &JSGlobalObject,
    value: JSValue,
    property: &'static str,
) -> JsResult<Vec<Vec<u8>>> {
    let mut all = Vec::new();
    let mut add = |value: JSValue| {
        if !value.is_string() {
            return Err(global.throw_invalid_argument_type_value(
                property.as_bytes(),
                b"array of strings",
                value,
            ));
        }
        let string = value.to_bun_string(global)?;
        if !string.is_empty() {
            all.push(string.to_owned_slice());
        }
        Ok(())
    };
    if value.is_array() {
        let mut values = value.array_iterator(global)?;
        while let Some(value) = values.next()? {
            add(value)?;
        }
    } else if !value.is_undefined() {
        add(value)?;
    }
    Ok(all)
}

// ─── FFI host functions ─────────────────────────────────────────────────────

impl FFI {
    pub(crate) fn cc<'a>(cx: &mut JsScope<'a>, options: JsLocal<'a>) -> JsResult<JSValue> {
        let global_this = cx.global();
        throw_if_compiler_is_disabled(global_this)?;
        throw_if_code_cannot_be_written(global_this)?;
        let object = options.to_js();
        if !object.is_object() {
            return Err(global_this.throw_invalid_arguments(format_args!("Expected object")));
        }

        let mut request = cc::Request::default();
        let mut symbols = StringArrayHashMap::<Function>::default();

        let symbols_object: JSValue = object
            .get_own(global_this, &bun_core::StringView::borrow_utf8(b"symbols"))?
            .unwrap_or(JSValue::UNDEFINED);
        if symbols_object.is_empty() || !symbols_object.is_object() {
            return Err(global_this.throw_invalid_argument_type_value(
                b"symbols",
                b"object",
                symbols_object,
            ));
        }

        if let Some(val) = generate_symbols(
            global_this,
            &mut symbols,
            symbols_object.get_object().unwrap(),
        )? {
            return Err(global_this.throw_value(val));
        }

        for func in symbols.values() {
            if let Some(err) = func.reject_cc_unsupported_types_error(global_this) {
                return Err(global_this.throw_value(err));
            }
        }

        if symbols.len() == 0 {
            return Err(global_this.throw(format_args!("Expected at least one exported symbol")));
        }

        if let Some(library_value) =
            object.get_own(global_this, &bun_core::StringView::borrow_utf8(b"library"))?
        {
            request.libraries = strings_from_js(global_this, library_value, "library")?;
        }

        if let Some(flags_value) = object.get_truthy(global_this, "flags")? {
            if !flags_value.is_array() && !flags_value.is_string() {
                return Err(global_this.throw_invalid_argument_type_value(
                    b"flags",
                    b"string",
                    flags_value,
                ));
            }
            request.flags = strings_from_js(global_this, flags_value, "flags")?.join(&b' ');
        } else if let Some(flags) = env_var::BUN_TCC_OPTIONS.get() {
            request.flags = flags.to_vec();
        }

        if let Some(define_value) = object.get_truthy(global_this, "define")? {
            if let Some(define_obj) = define_value.get_object() {
                let iter = JSPropertyIterator::init(
                    global_this,
                    define_obj,
                    jsc::PropertyIteratorOptions {
                        include_value: true,
                        skip_empty_name: true,
                    },
                )?;
                while let Some((entry, prop_value)) = iter.next()? {
                    let value = if prop_value.is_string() {
                        prop_value.to_bun_string(global_this)?.to_owned_slice()
                    } else {
                        Vec::new()
                    };
                    request.defines.push([entry.to_owned_slice(), value]);
                }
            }
        }

        if let Some(include_value) = object.get_truthy(global_this, "include")? {
            request.include_dirs = strings_from_js(global_this, include_value, "include")?;
        }

        if let Some(source_value) =
            object.get_own(global_this, &bun_core::StringView::borrow_utf8(b"source"))?
        {
            if source_value.is_array() {
                let mut files = Vec::new();
                let mut iter = source_value.array_iterator(global_this)?;
                while let Some(value) = iter.next()? {
                    if !value.is_string() {
                        return Err(global_this.throw_invalid_argument_type_value(
                            b"source",
                            b"array of strings",
                            value,
                        ));
                    }
                    files.push(value.to_bun_string(global_this)?.to_owned_slice());
                }
                if files.is_empty() {
                    return Err(global_this.throw_invalid_argument_value_custom(
                        b"source",
                        source_value,
                        b"must have at least one file",
                    ));
                }
                request.sources = files;
            } else if !source_value.is_string() {
                return Err(global_this.throw_invalid_argument_type_value(
                    b"source",
                    b"string",
                    source_value,
                ));
            } else {
                request.sources = vec![source_value.to_bun_string(global_this)?.to_owned_slice()];
            }
        } else {
            return Err(global_this.throw_invalid_argument_type_value(
                b"source",
                b"string",
                JSValue::UNDEFINED,
            ));
        }

        let compiled = cc::compile(global_this, request, symbols.values_mut())?;

        let obj = JSValue::create_empty_object(global_this, symbols.len());
        // `close()` closes the functions in this array. It can't use `obj` because JS can modify it.
        let functions = JSValue::create_empty_array(global_this, symbols.len())?;
        for (i, function) in symbols.values().iter().enumerate() {
            let symbol_name = EncodedSlice::utf8(function.base_name.as_bytes());
            let cb = new_runtime_function(
                global_this,
                &symbol_name,
                u32::try_from(function.arg_types.len()).expect("int cast"),
                compiled.wrapper(i),
                true,
                function.symbol_from_dynamic_library,
            );
            // `cb` is rooted by the `symbolsValue` cached own-property set below.
            obj.put(global_this, symbol_name, cb);
            functions.put_index(global_this, i as u32, cb)?;
        }

        let lib = FFI {
            dylib: ManuallyDrop::new(Cell::new(None)),
            compiled: ManuallyDrop::new(Cell::new(Some(compiled))),
            functions: ManuallyDrop::new(JsCell::new(symbols)),
        };

        let js_object = lib.to_js(global_this);
        js::symbols_value_set_cached(js_object, global_this, obj);
        js::functions_value_set_cached(js_object, global_this, functions);
        Ok(js_object)
    }

    pub(crate) fn close_callback(callback: JsLocal<'_>) {
        unsafe extern "C" {
            /// Type-checks the cell (`dynamicDowncast`) before use.
            safe fn Bun__JSCFFICallbackClose(callback: JSValue);
        }
        Bun__JSCFFICallbackClose(callback.to_js());
    }

    pub(crate) fn callback<'a>(
        cx: &mut JsScope<'a>,
        options: JsLocal<'a>,
        callback: JsLocal<'a>,
    ) -> JsResult<JSValue> {
        let global_this = cx.global();
        let interface = options.to_js();
        let js_callback = callback.to_js();
        jsc::mark_binding();
        if !interface.is_object() {
            return Ok(global_this.to_invalid_arguments(format_args!("Expected object")));
        }

        if js_callback.is_empty_or_undefined_or_null() || !js_callback.is_callable() {
            return Ok(global_this.to_invalid_arguments(format_args!("Expected callback function")));
        }

        let mut function = Function::default();
        let func = &mut function;

        if let Some(val) = generate_symbol_for_function(global_this, interface, func)? {
            return Ok(val);
        }

        if let Some(err) = func.reject_napi_types_error(global_this) {
            return Ok(err);
        }
        if let Some(err) = func.reject_cc_unsupported_types_error(global_this) {
            return Ok(err);
        }

        // TODO: WeakRefHandle that automatically frees it?
        js_callback.ensure_still_alive();

        let arg_types: Vec<u8> = func.arg_types.iter().map(|t| *t as u8).collect();
        // SAFETY: `global_this` is a live JSC handle and `js_callback` is a live callable.
        // Empty without an exception is the C++ side's "could not create".
        let cb = jsc::call_check_slow(global_this, || unsafe {
            Bun__CreateJSCFFICallback(
                global_this,
                js_callback,
                if arg_types.is_empty() {
                    core::ptr::null()
                } else {
                    arg_types.as_ptr()
                },
                u32::try_from(arg_types.len()).expect("int cast"),
                func.return_type as u8,
                func.threadsafe,
            )
        })?;
        if cb.is_empty() {
            return Ok(
                global_this.create_error_instance(format_args!("Failed to create FFI callback"))
            );
        }
        Ok(cb)
    }

    pub(crate) fn close<'a>(&self, this_value: JsWrapper<'a, Self>, cx: &mut JsScope<'a>) {
        unsafe extern "C" {
            /// Type-checks `library` (`dynamicDowncast`) before use.
            fn Bun__FFI__closeFunctions(global: &JSGlobalObject, library: JSValue) -> bool;
        }
        jsc::mark_binding();
        // SAFETY: C++ indexes `functionsValue` unchecked up to its length. It is empty or the array
        // that `cc` filled from 0 to its length, which JS never sees.
        let is_running = unsafe { Bun__FFI__closeFunctions(cx.global(), this_value.to_js()) };
        self.dylib.set(None);
        // C code with a `napi_env` can register callbacks into itself that are never unregistered, so leak it.
        let has_napi_env = self
            .functions
            .get()
            .values()
            .iter()
            .any(Function::needs_napi_env);
        let compiled = self.compiled.take();
        // The running call returns into the compiled code.
        if is_running || has_napi_env {
            let _leaked = ManuallyDrop::new(compiled);
        }
        self.functions.set(StringArrayHashMap::default());
    }

    pub(crate) fn print_callback(global: &JSGlobalObject, object: JSValue) -> JsResult<JSValue> {
        jsc::mark_binding();

        if object.is_empty_or_undefined_or_null() || !object.is_object() {
            return Ok(global.to_invalid_arguments(format_args!("Expected an object")));
        }

        let mut function = Function::default();
        if let Some(val) = generate_symbol_for_function(global, object, &mut function)? {
            return Ok(val);
        }

        let text: &[u8] =
            b"// bun:ffi callbacks are compiled by JavaScriptCore (no C source is generated)\n";
        bun_string_jsc::create_utf8_for_js(global, text)
    }

    pub(crate) fn view_source<'a>(
        cx: &mut JsScope<'a>,
        symbols: JsLocal<'a>,
        is_callback: bool,
    ) -> JsResult<JSValue> {
        let global = cx.global();
        let object = symbols.to_js();
        if is_callback {
            return Self::print_callback(global, object);
        }

        if object.is_empty_or_undefined_or_null() {
            return Ok(invalid_options_arg(global));
        }
        let Some(obj) = object.get_object() else {
            return Ok(invalid_options_arg(global));
        };

        let mut symbols = StringArrayHashMap::<Function>::default();
        if let Some(val) = generate_symbols(global, &mut symbols, obj)? {
            // an error while validating symbols
            // keys/arg_types freed by Drop
            return Ok(val);
        }
        jsc::mark_binding();
        for function in symbols.values() {
            if let Some(err) = function.reject_cc_unsupported_types_error(global) {
                return Ok(err);
            }
        }
        let mut strs: Vec<bun_core::String> = Vec::with_capacity(symbols.len());
        for function in symbols.values_mut() {
            let mut arraylist: Vec<u8> = Vec::new();
            if function.print_source_code(&mut arraylist).is_err() {
                // an error while generating source code
                return Ok(global.create_error_instance(format_args!("Error while printing code")));
            }
            strs.push(bun_core::String::clone_utf8(&arraylist));
        }

        bun_string_jsc::to_js_array(global, &strs)
    }
}

/// The `Bun.FFI` functions return validation errors instead of throwing them. `bun:ffi` calls the wrappers below, which throw.
fn throw_if_error(global: &JSGlobalObject, result: JSValue) -> JsResult<JSValue> {
    if result.is_error() {
        return Err(global.throw_value(result));
    }
    Ok(result)
}

impl FFI {
    pub(crate) fn open_library<'a>(
        cx: &mut JsScope<'a>,
        name: Option<&[u8]>,
        symbols: JsLocal<'a>,
    ) -> JsResult<JSValue> {
        let result = Self::dlopen(cx, name, symbols)?;
        throw_if_error(cx.global(), result)
    }

    pub(crate) fn link_library<'a>(
        cx: &mut JsScope<'a>,
        symbols: JsLocal<'a>,
    ) -> JsResult<JSValue> {
        let result = Self::link_symbols(cx, symbols)?;
        throw_if_error(cx.global(), result)
    }

    pub(crate) fn make_function<'a>(
        cx: &mut JsScope<'a>,
        options: JsLocal<'a>,
        name: Option<bun_core::String>,
    ) -> JsResult<JSValue> {
        let result = Self::cfunction(cx, options, name)?;
        throw_if_error(cx.global(), result)
    }

    pub(crate) fn make_callback<'a>(
        cx: &mut JsScope<'a>,
        options: JsLocal<'a>,
        callback: JsLocal<'a>,
    ) -> JsResult<JSValue> {
        let result = Self::callback(cx, options, callback)?;
        throw_if_error(cx.global(), result)
    }

    pub(crate) fn print_source<'a>(
        cx: &mut JsScope<'a>,
        symbols: JsLocal<'a>,
        is_callback: bool,
    ) -> JsResult<JSValue> {
        let result = Self::view_source(cx, symbols, is_callback)?;
        throw_if_error(cx.global(), result)
    }
}

/// Creates an Exception object indicating that options object is invalid.
/// The exception is not thrown on the VM.
fn invalid_options_arg(global: &JSGlobalObject) -> JSValue {
    global.to_invalid_arguments(format_args!("Expected an options object with symbol names"))
}

impl FFI {
    pub(crate) fn dlopen<'a>(
        cx: &mut JsScope<'a>,
        name: Option<&[u8]>,
        symbols: JsLocal<'a>,
    ) -> JsResult<JSValue> {
        let global = cx.global();
        let Some(name_slice) = name else {
            return Err(global.throw_invalid_arguments(format_args!("Expected string")));
        };
        let object_value = symbols.to_js();
        jsc::mark_binding();
        let vm = jsc::VirtualMachineRef::get();

        if object_value.is_empty_or_undefined_or_null() {
            return Ok(invalid_options_arg(global));
        }
        let Some(object) = object_value.get_object() else {
            return Ok(invalid_options_arg(global));
        };

        let extracted;
        let name: &[u8] = 'brk: {
            let ext: &[u8] = match () {
                // Android shared libraries are `.so` (ELF, same as Linux/FreeBSD).
                #[cfg(any(target_os = "linux", target_os = "android", target_os = "freebsd"))]
                () => b"so",
                #[cfg(target_os = "macos")]
                () => b"dylib",
                #[cfg(windows)]
                () => b"dll",
                // No arm for other targets (e.g. wasm) — the match fails to
                // compile there.
            };
            // Extract a bunfs-embedded shared
            // library (added via `import lib from "./lib.so" with { type:
            // "file" }` and shipped through `bun build --compile`) to a real
            // on-disk temp file, returning the tmpfile path; libc `dlopen(2)`
            // can't see the bunfs virtual FS. The helper lives in
            // `crate::jsc_hooks` — same crate, so a direct call.
            let _ = vm;
            if let Some(path) = crate::jsc_hooks::resolve_embedded_file(name_slice, ext) {
                extracted = path;
                break 'brk &extracted;
            }

            break 'brk name_slice;
        };

        if name.is_empty() {
            return Ok(global.to_invalid_arguments(format_args!("Invalid library name")));
        }

        let mut symbols = StringArrayHashMap::<Function>::default();
        if let Some(val) = generate_symbols(global, &mut symbols, object)? {
            // an error while validating symbols
            return Ok(val);
        }
        if symbols.len() == 0 {
            return Ok(global.to_invalid_arguments(format_args!("Expected at least one symbol")));
        }

        throw_if_disabled(global)?;
        let dylib: bun_sys::DynLib = 'brk: {
            // SAFETY: none to give. Whoever calls `dlopen` of `bun:ffi` answers for the library.
            let open = |path: &[u8]| unsafe { bun_sys::DynLib::open(path) };
            // First try using the name directly
            match open(name) {
                Ok(d) => break 'brk d,
                Err(_) => {
                    // if that fails, try resolving the filepath relative to the current working directory
                    let cwd = Fs::FileSystem::get().top_level_dir();
                    match open(&bun_resolver::resolve_keeping_sep(&[cwd, name])) {
                        Ok(d) => break 'brk d,
                        Err(_) => {
                            // Then, if that fails, report an error with the library name and system error
                            let dlerror_msg = get_dl_error();

                            let mut msg = Vec::new();
                            let _ = write!(
                                &mut msg,
                                "Failed to open library \"{}\": {}",
                                BStr::new(name),
                                BStr::new(&dlerror_msg)
                            );
                            let system_error = SystemError {
                                code: bun_core::String::clone_utf8(b"ERR_DLOPEN_FAILED"),
                                message: bun_core::String::clone_utf8(&msg),
                                syscall: bun_core::String::clone_utf8(b"dlopen"),
                                ..Default::default()
                            };
                            return Ok(system_error.to_error_instance(global));
                        }
                    }
                }
            }
        };

        let mut size = symbols.values().len();
        if size >= 63 {
            size = 0;
        }
        let obj = JSValue::create_empty_object(global, size);
        let _obj_guard = obj.protected();

        let this_value = FFI::default().into_js_wrapper(global);
        let js_object = this_value.to_js();
        let _js_object_guard = js_object.protected();

        for function in symbols.values_mut() {
            let function_name = ZBox::from_bytes(function.base_name.as_bytes());
            // Reshaped for borrowck — clone base_name to drop &function borrow

            // optional if the user passed "ptr"
            if function.symbol_from_dynamic_library.is_none() {
                let Some(resolved_symbol) = dylib.lookup(&function_name) else {
                    let ret = global.to_invalid_arguments(format_args!(
                        "Symbol \"{}\" not found in \"{}\"",
                        BStr::new(function_name.as_bytes()),
                        BStr::new(name)
                    ));
                    return Ok(ret);
                };

                function.symbol_from_dynamic_library =
                    Some(Bun__FFI__replaceSignalFunction(resolved_symbol));
            }

            if let Some(err) = function.reject_napi_types_error(global) {
                return Ok(err);
            }
            let target = function
                .symbol_from_dynamic_library
                .expect("symbol was resolved above");
            let symbol_name = EncodedSlice::utf8(function_name.as_bytes());
            let cb =
                match create_jsc_ffi_function(global, &symbol_name, function, target, js_object) {
                    Ok(cb) if !cb.is_empty() => cb,
                    result => {
                        // An exception the constructor left pending is the caller's.
                        let ret = result.map(|_| {
                            global.to_invalid_arguments(format_args!(
                                "Failed to create FFI function for symbol \"{}\" in \"{}\"",
                                BStr::new(function_name.as_bytes()),
                                BStr::new(name)
                            ))
                        });
                        return ret;
                    }
                };
            // Symbol names are user input, so one can be an array index like "0".
            let key = bun_core::StringView::borrow_utf8(function_name.as_bytes());
            obj.put_may_be_index(global, &key, cb)?;
        }

        let lib = this_value.payload_guard();
        lib.dylib.set(Some(dylib));
        lib.functions.set(symbols);
        js::symbols_value_set_cached(js_object, global, obj);
        Ok(js_object)
    }

    pub(crate) fn link_symbols<'a>(
        cx: &mut JsScope<'a>,
        symbols: JsLocal<'a>,
    ) -> JsResult<JSValue> {
        let global = cx.global();
        let object_value = symbols.to_js();
        jsc::mark_binding();

        if object_value.is_empty_or_undefined_or_null() {
            return Ok(invalid_options_arg(global));
        }
        let Some(object) = object_value.get_object() else {
            return Ok(invalid_options_arg(global));
        };

        let mut symbols = StringArrayHashMap::<Function>::default();
        if let Some(val) = generate_symbols(global, &mut symbols, object)? {
            // an error while validating symbols
            return Ok(val);
        }
        if symbols.len() == 0 {
            return Ok(global.to_invalid_arguments(format_args!("Expected at least one symbol")));
        }

        let obj = JSValue::create_empty_object(global, symbols.len());
        obj.ensure_still_alive();
        let _keep = jsc::EnsureStillAlive(obj);

        let this_value = FFI::default().into_js_wrapper(global);
        let js_object = this_value.to_js();
        let _js_object_guard = js_object.protected();

        for function in symbols.values_mut() {
            let function_name = ZBox::from_bytes(function.base_name.as_bytes());

            if function.symbol_from_dynamic_library.is_none() {
                let ret = global.to_invalid_arguments(format_args!(
                    "Symbol \"{}\" is missing a \"ptr\" field. When using linkSymbols() or CFunction(), you must provide a \"ptr\" field with the memory address of the native function.",
                    BStr::new(function_name.as_bytes())
                ));
                return Ok(ret);
            }

            if let Some(err) = function.reject_napi_types_error(global) {
                return Ok(err);
            }
            let target = function.symbol_from_dynamic_library.expect("checked above");
            let symbol_name = EncodedSlice::utf8(function_name.as_bytes());
            let cb =
                match create_jsc_ffi_function(global, &symbol_name, function, target, js_object) {
                    Ok(cb) if !cb.is_empty() => cb,
                    result => {
                        // An exception the constructor left pending is the caller's.
                        let err = result.map(|_| {
                            global.to_invalid_arguments(format_args!(
                                "Failed to create FFI function for symbol \"{}\"",
                                BStr::new(function_name.as_bytes())
                            ))
                        });
                        return err;
                    }
                };
            // Symbol names are user input, so one can be an array index like "0".
            let key = bun_core::StringView::borrow_utf8(function_name.as_bytes());
            obj.put_may_be_index(global, &key, cb)?;
        }

        this_value.payload_guard().functions.set(symbols);
        js::symbols_value_set_cached(js_object, global, obj);
        Ok(js_object)
    }

    pub(crate) fn cfunction<'a>(
        cx: &mut JsScope<'a>,
        options: JsLocal<'a>,
        name: Option<bun_core::String>,
    ) -> JsResult<JSValue> {
        let global = cx.global();
        let options = options.to_js();
        jsc::mark_binding();

        if options.is_empty_or_undefined_or_null() || !options.is_object() {
            return Ok(global
                .to_invalid_arguments(format_args!("Expected an options object with a \"ptr\"")));
        }

        let mut function = Function::default();
        if let Some(err) = generate_symbol_for_function(global, options, &mut function)? {
            return Ok(err);
        }
        let Some(target) = function.symbol_from_dynamic_library else {
            return Ok(global.to_invalid_arguments(format_args!(
                "Symbol \"CFunction\" is missing a \"ptr\" field. When using linkSymbols() or CFunction(), you must provide a \"ptr\" field with the memory address of the native function."
            )));
        };

        let name = name.unwrap_or_else(|| bun_core::String::static_("CFunction"));
        if let Some(err) = function.reject_napi_types_error(global) {
            return Ok(err);
        }
        let cb = create_jsc_ffi_function(
            global,
            &name.to_encoded_slice(),
            &function,
            target,
            JSValue::UNDEFINED,
        )?;
        if cb.is_empty() {
            return Ok(global.to_invalid_arguments(format_args!("Failed to create FFI function")));
        }
        Ok(cb)
    }
}

pub(super) fn generate_symbol_for_function(
    global: &JSGlobalObject,
    value: JSValue,
    function: &mut Function,
) -> JsResult<Option<JSValue>> {
    jsc::mark_binding();

    let mut abi_types: Vec<ABIType> = Vec::new();

    if let Some(args) = value.get_own(global, &bun_core::StringView::borrow_utf8(b"args"))? {
        if args.is_empty_or_undefined_or_null() || !args.js_type().is_array() {
            return Ok(Some(global.create_error_instance(format_args!(
                "Expected an object with \"args\" as an array"
            ))));
        }

        let mut array = args.array_iterator(global)?;

        abi_types.reserve_exact(array.len as usize);
        while let Some(val) = array.next()? {
            if val.is_empty_or_undefined_or_null() {
                return Ok(Some(global.create_error_instance(format_args!(
                    "param must be a string (type name) or number"
                ))));
            }

            if val.is_any_int() {
                let int = val.to_int32();
                if let Some(t) = ABIType::from_int(int).filter(|_| int <= ABIType::MAX) {
                    abi_types.push(t);
                    continue;
                } else {
                    return Ok(Some(
                        global.create_error_instance(format_args!("invalid ABI type")),
                    ));
                }
            }

            if !val.js_type().is_string_like() {
                return Ok(Some(global.create_error_instance(format_args!(
                    "param must be a string (type name) or number"
                ))));
            }

            let type_name = val.to_utf8(global)?;
            let Some(abi) = ABIType::LABEL.get(type_name.slice()).copied() else {
                return Ok(Some(global.to_type_error(
                    jsc::ErrorCode::INVALID_ARG_VALUE,
                    format_args!("Unknown type {}", BStr::new(type_name.slice())),
                )));
            };
            abi_types.push(abi);
        }
    }
    // var function
    let mut return_type = ABIType::Void;

    let mut threadsafe = false;

    if let Some(threadsafe_value) = value.get_truthy(global, "threadsafe")? {
        threadsafe = threadsafe_value.to_boolean();
    }

    'brk: {
        if let Some(ret_value) = value.get_truthy(global, "returns")? {
            if ret_value.is_any_int() {
                let int = ret_value.to_int32();
                if let Some(t) = ABIType::from_int(int).filter(|_| int <= ABIType::MAX) {
                    return_type = t;
                    break 'brk;
                } else {
                    return Ok(Some(
                        global.create_error_instance(format_args!("invalid ABI type")),
                    ));
                }
            }

            let ret_slice = ret_value.to_utf8(global)?;
            return_type = match ABIType::LABEL.get(ret_slice.slice()).copied() {
                Some(t) => t,
                None => {
                    return Ok(Some(global.to_type_error(
                        jsc::ErrorCode::INVALID_ARG_VALUE,
                        format_args!("Unknown return type {}", BStr::new(ret_slice.slice())),
                    )));
                }
            };
        }
    }

    if return_type == ABIType::NapiEnv {
        return Ok(Some(
            global.create_error_instance(format_args!("Cannot return napi_env to JavaScript: a napi_env is an in-parameter for cc()-compiled C, never a return value")),
        ));
    }

    if return_type == ABIType::Buffer {
        return Ok(Some(global.create_error_instance(format_args!(
            "Cannot return a buffer to JavaScript (since byteLength and byteOffset are unknown)"
        ))));
    }

    if return_type == ABIType::BufferLength {
        return Ok(Some(global.create_error_instance(format_args!(
            "buffer_length is an argument-only type; it cannot be a return type"
        ))));
    }

    *function = Function::default();
    function.arg_types = abi_types;
    function.return_type = return_type;
    function.threadsafe = threadsafe;

    if let Some(ptr) = value.get(global, "ptr")? {
        if ptr.is_number() {
            let num = ptr.as_ptr_address();
            if num > 0 {
                function.symbol_from_dynamic_library = Some(num as *mut c_void);
            }
        } else if ptr.is_heap_big_int() {
            if !ptr.is_big_int_in_uint64_range(1, usize::MAX as u64) {
                return Ok(Some(
                    global.to_invalid_arguments(format_args!("ptr is out of range.")),
                ));
            }
            function.symbol_from_dynamic_library =
                Some(ptr.to_uint64_no_truncate() as usize as *mut c_void);
        }
    }

    Ok(None)
}

pub(super) fn generate_symbols(
    global: &JSGlobalObject,
    symbols: &mut StringArrayHashMap<Function>,
    object: &JSObject,
) -> JsResult<Option<JSValue>> {
    jsc::mark_binding();

    let symbols_iter = JSPropertyIterator::init(
        global,
        object,
        jsc::PropertyIteratorOptions {
            skip_empty_name: true,
            include_value: true,
        },
    )?;

    symbols.reserve(symbols_iter.len);

    while let Some((prop, value)) = symbols_iter.next()? {
        if value.is_empty_or_undefined_or_null() || !value.is_object() {
            return Ok(Some(global.to_type_error(
                jsc::ErrorCode::INVALID_ARG_VALUE,
                format_args!("Expected an object for key \"{}\"", prop),
            )));
        }

        let mut function = Function::default();
        if let Some(val) = generate_symbol_for_function(global, value, &mut function)? {
            return Ok(Some(val));
        }
        let base_name = prop.to_owned_slice_z();
        let key = base_name.as_bytes().to_vec().into_boxed_slice();
        function.base_name = base_name;

        symbols.insert(&key, function);
    }

    Ok(None)
}

// ─── Function ───────────────────────────────────────────────────────────────

pub(crate) struct Function {
    pub symbol_from_dynamic_library: Option<*mut c_void>,
    pub base_name: ZBox,
    pub return_type: ABIType,
    pub arg_types: Vec<ABIType>,
    pub threadsafe: bool,
    // allocator field dropped — global mimalloc
}

impl Default for Function {
    fn default() -> Self {
        Self {
            symbol_from_dynamic_library: None,
            base_name: ZBox::default(),
            return_type: ABIType::Void,
            arg_types: Vec::new(),
            threadsafe: false,
        }
    }
}

impl Function {
    pub(crate) fn needs_handle_scope(&self) -> bool {
        for arg in self.arg_types.iter() {
            if *arg == ABIType::NapiEnv || *arg == ABIType::NapiValue {
                return true;
            }
        }
        self.return_type == ABIType::NapiValue
    }

    pub(crate) fn ffi_header() -> &'static [u8] {
        bun_core::runtime_embed_file!(Src, "runtime/ffi/FFI.h").as_bytes()
    }

    pub(crate) fn print_source_code(&self, writer: &mut impl std::io::Write) -> crate::Result<()> {
        if !self.arg_types.is_empty() {
            writer.write_all(b"#define HAS_ARGUMENTS\n")?;
        }

        'brk: {
            if self.return_type.is_floating_point() {
                writer.write_all(b"#define USES_FLOAT 1\n")?;
                break 'brk;
            }

            for arg in self.arg_types.iter() {
                // conditionally include math.h
                if arg.is_floating_point() {
                    writer.write_all(b"#define USES_FLOAT 1\n")?;
                    break;
                }
            }
        }

        writer.write_all(Self::ffi_header())?;
        self.print_wrapper(writer, self.base_name.as_bytes(), "JSFunctionCall")
    }

    pub(crate) fn print_wrapper(
        &self,
        writer: &mut impl std::io::Write,
        target: &[u8],
        wrapper: &str,
    ) -> crate::Result<()> {
        // -- Generate the FFI function symbol
        writer.write_all(b"/* --- The Function To Call */\n")?;
        self.return_type.typename(writer)?;
        writer.write_all(b" ")?;
        writer.write_all(target)?;
        writer.write_all(b"(")?;
        let mut first = true;
        for (i, arg) in self.arg_types.iter().enumerate() {
            if !first {
                writer.write_all(b", ")?;
            }
            first = false;
            arg.typename(writer)?;
            write!(writer, " arg{}", i)?;
        }
        write!(
            writer,
            ");\n\
              \n\
              /* ---- Your Wrapper Function ---- */\n\
              ZIG_REPR_TYPE {wrapper}(void* JS_GLOBAL_OBJECT, void* callFrame) {{\n",
        )?;

        if !self.arg_types.is_empty() {
            writeln!(
                writer,
                "  LOAD_ARGUMENTS_FROM_CALL_FRAME({});",
                self.arg_types.len()
            )?;
            for (i, arg) in self.arg_types.iter().enumerate() {
                if *arg == ABIType::NapiEnv {
                    write!(
                        writer,
                        "  napi_env arg{} = (napi_env)&Bun__thisFFIModuleNapiEnv;\n  argsPtr++;\n",
                        i
                    )?;
                } else if *arg == ABIType::NapiValue {
                    writeln!(
                        writer,
                        "  EncodedJSValue arg{} = {{ .asInt64 = *argsPtr++ }};",
                        i
                    )?;
                } else if arg.needs_a_cast_in_c() {
                    if i < self.arg_types.len() - 1 {
                        writeln!(
                            writer,
                            "  EncodedJSValue arg{} = {{ .asInt64 = *argsPtr++ }};",
                            i
                        )?;
                    } else {
                        write!(
                            writer,
                            "  EncodedJSValue arg{};\n  arg{}.asInt64 = *argsPtr;\n",
                            i, i
                        )?;
                    }
                } else {
                    if i < self.arg_types.len() - 1 {
                        writeln!(writer, "  int64_t arg{} = *argsPtr++;", i)?;
                    } else {
                        writeln!(writer, "  int64_t arg{} = *argsPtr;", i)?;
                    }
                }
            }
        }

        let mut arg_buf = [0u8; 512];
        arg_buf[0..3].copy_from_slice(b"arg");

        // Convert first so a conversion that throws returns before the handle scope opens and the native call runs.
        let mut declared_threw = false;
        for (i, arg) in self.arg_types.iter().enumerate() {
            if !arg.arg_conversion_can_throw() {
                continue;
            }
            if !declared_threw {
                declared_threw = true;
                writer.write_all(b"  bool threw = false;\n")?;
            }
            let length_buf = bun_core::fmt::print_int(&mut arg_buf[3..], i);
            let arg_name = &arg_buf[0..3 + length_buf];
            writer.write_all(b"  ")?;
            arg.typename(writer)?;
            write!(
                writer,
                " converted{} = {};\n  if (threw) return 0;\n",
                i,
                arg.to_c(arg_name)
            )?;
        }

        if self.needs_handle_scope() {
            writer.write_all(
                b"  void* handleScope = NapiHandleScope__open(&Bun__thisFFIModuleNapiEnv, false);\n",
            )?;
        }

        writer.write_all(b"    ")?;
        if self.return_type != ABIType::Void {
            self.return_type.typename(writer)?;
            writer.write_all(b" return_value = ")?;
        }
        write!(writer, "{}(", BStr::new(target))?;
        first = true;
        for (i, arg) in self.arg_types.iter().enumerate() {
            if !first {
                writer.write_all(b", ")?;
            }
            first = false;
            writer.write_all(b"    ")?;

            let length_buf = bun_core::fmt::print_int(&mut arg_buf[3..], i);
            let arg_name = &arg_buf[0..3 + length_buf];
            if arg.arg_conversion_can_throw() {
                write!(writer, "converted{}", i)?;
            } else if arg.needs_a_cast_in_c() {
                write!(writer, "{}", arg.to_c(arg_name))?;
            } else {
                writer.write_all(arg_name)?;
            }
        }
        writer.write_all(b");\n")?;

        if !first {
            writer.write_all(b"\n")?;
        }

        writer.write_all(b"    ")?;

        if self.needs_handle_scope() {
            writer.write_all(
                b"  NapiHandleScope__close(&Bun__thisFFIModuleNapiEnv, handleScope);\n\
                  \x20   if (NapiEnv__throwPendingException(&Bun__thisFFIModuleNapiEnv)) return 0;\n",
            )?;
        }

        writer.write_all(b"return ")?;

        if self.return_type != ABIType::Void {
            write!(
                writer,
                "{}.asZigRepr",
                self.return_type.to_js(b"return_value")
            )?;
        } else {
            writer.write_all(b"ValueUndefined.asZigRepr")?;
        }

        writer.write_all(b";\n}\n\n")?;
        Ok(())
    }

    pub(crate) fn reject_cc_unsupported_types_error(
        &self,
        global: &JSGlobalObject,
    ) -> Option<JSValue> {
        if self.arg_types.contains(&ABIType::BufferLength)
            || self.return_type == ABIType::BufferLength
        {
            return Some(global.to_invalid_arguments(format_args!(
                "buffer_length is only supported for bun:ffi dlopen/linkSymbols/CFunction arguments (the engine reads the view's byteLength at call time), not in cc(), viewSource, or JSCallback"
            )));
        }
        None
    }

    pub(crate) fn reject_napi_types_error(&self, global: &JSGlobalObject) -> Option<JSValue> {
        if self.needs_napi_env() || self.return_type == ABIType::NapiValue {
            return Some(global.to_invalid_arguments(format_args!(
                "napi_env / napi_value are only supported in bun:ffi cc() (compiled C source), not in dlopen/linkSymbols/CFunction/JSCallback"
            )));
        }
        None
    }

    fn needs_napi_env(&self) -> bool {
        for arg in self.arg_types.iter() {
            if *arg == ABIType::NapiEnv || *arg == ABIType::NapiValue {
                return true;
            }
        }
        false
    }
}

// ─── ABIType ────────────────────────────────────────────────────────────────
use super::abi_type::ABIType;
