//! A native plugin made with the crate bun-native-plugin. Each hook writes over "foo" in the source of a file, so
//! that the test sees in what Bun builds that the hook ran.
use bun_native_plugin::{BunLoader, BunPluginName, OnBeforeParse, Result};
use std::ffi::c_void;

#[no_mangle]
pub static BUN_PLUGIN_NAME: BunPluginName = BunPluginName::new(b"native-plugin-rs\0".as_ptr() as *const _);

/// What `define_bun_plugin!` takes from napi-rs: a NAPI module with no exports.
#[no_mangle]
pub unsafe extern "C" fn napi_register_module_v1(_env: *mut c_void, exports: *mut c_void) -> *mut c_void {
    exports
}

/// The example of the crate's documentation: it keeps the loader of the file. This is what bun-macro 0.1.0 makes of
/// `#[bun] pub fn keep_loader(handle: &mut OnBeforeParse) -> Result<()>`.
#[no_mangle]
pub unsafe extern "C" fn keep_loader(
    args_raw: *mut bun_native_plugin::sys::OnBeforeParseArguments,
    result: *mut bun_native_plugin::sys::OnBeforeParseResult,
) {
    fn __keep_loader(handle: &mut bun_native_plugin::OnBeforeParse) -> Result<()> {
        let input_source_code = handle.input_source_code()?;
        let loader = handle.output_loader();
        let output_source_code = input_source_code.replace("foo", "bar");
        handle.set_output_source_code(output_source_code, loader);
        Ok(())
    }

    let args_path = unsafe { (*args_raw).path_ptr };
    let args_path_len = unsafe { (*args_raw).path_len };
    let result_pointer = result;

    let result = std::panic::catch_unwind(|| {
        let mut handle = match bun_native_plugin::OnBeforeParse::from_raw(args_raw, result) {
            Ok(handle) => handle,
            Err(_) => return,
        };
        if let Err(e) = __keep_loader(&mut handle) {
            handle.log_error(&format!("{:?}", e));
        }
    });

    if let Err(e) = result {
        let msg_string = format!("Plugin crashed: {:?}", e);
        let mut log_options = bun_native_plugin::log_from_message_and_level(
            &msg_string,
            bun_native_plugin::sys::BunLogLevel::BUN_LOG_LEVEL_ERROR,
            args_path,
            args_path_len,
        );
        unsafe {
            ((*result_pointer).log.unwrap())(args_raw, &mut log_options);
        }
    }
}

/// A hook that leaves the files that Bun only copies as they are: a `match` with constants of `BunLoader`.
#[no_mangle]
pub unsafe extern "C" fn skip_assets(
    args: *mut bun_native_plugin::sys::OnBeforeParseArguments,
    result: *mut bun_native_plugin::sys::OnBeforeParseResult,
) {
    let Ok(mut handle) = OnBeforeParse::from_raw(args, result) else {
        return;
    };
    let loader = handle.output_loader();
    match loader {
        BunLoader::BUN_LOADER_FILE | BunLoader::BUN_LOADER_WASM | BunLoader::BUN_LOADER_NAPI => return,
        _ => {}
    }
    let Ok(source) = handle.input_source_code().map(|source| source.replace("foo", "bar")) else {
        return;
    };
    handle.set_output_source_code(source, loader);
}

/// Writes the name of the file and the constant that is equal to its loader over "foo".
#[no_mangle]
pub unsafe extern "C" fn name_loader(
    args: *mut bun_native_plugin::sys::OnBeforeParseArguments,
    result: *mut bun_native_plugin::sys::OnBeforeParseResult,
) {
    let Ok(mut handle) = OnBeforeParse::from_raw(args, result) else {
        return;
    };
    let loader = handle.output_loader();
    let constant = match loader {
        BunLoader::BUN_LOADER_JSON => "BUN_LOADER_JSON",
        BunLoader::BUN_LOADER_JSONC => "BUN_LOADER_JSONC",
        BunLoader::BUN_LOADER_TOML => "BUN_LOADER_TOML",
        BunLoader::BUN_LOADER_TEXT => "BUN_LOADER_TEXT",
        BunLoader::BUN_LOADER_HTML => "BUN_LOADER_HTML",
        BunLoader::BUN_LOADER_YAML => "BUN_LOADER_YAML",
        BunLoader::BUN_LOADER_JSON5 => "BUN_LOADER_JSON5",
        BunLoader::BUN_LOADER_MD => "BUN_LOADER_MD",
        BunLoader::BUN_LOADER_XML => "BUN_LOADER_XML",
        _ => "another loader",
    };
    let Ok(file) = handle.path().map(|path| path.rsplit(['/', '\\']).next().unwrap_or_default().to_owned()) else {
        return;
    };
    let Ok(source) = handle.input_source_code().map(|source| source.replace("foo", &format!("{file} is {constant}")))
    else {
        return;
    };
    handle.set_output_source_code(source, loader);
}
