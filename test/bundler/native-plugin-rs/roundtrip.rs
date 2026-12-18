//! For every value of the `loader` byte: `output_loader()` reads it, and `set_output_loader()` and
//! `set_output_source_code()` write it back.
use bun_native_plugin::{sys, OnBeforeParse};
use std::os::raw::c_int;

unsafe extern "C" fn fetch(_: *const sys::OnBeforeParseArguments, _: *mut sys::OnBeforeParseResult) -> c_int {
    0
}
unsafe extern "C" fn log(_: *const sys::OnBeforeParseArguments, _: *mut sys::BunLogOptions) {}

fn main() {
    let mut changed = Vec::new();
    for byte in 0..=u8::MAX {
        let mut args = sys::OnBeforeParseArguments {
            __struct_size: std::mem::size_of::<sys::OnBeforeParseArguments>(),
            bun: std::ptr::null_mut(),
            path_ptr: b"a.ts".as_ptr(),
            path_len: 4,
            namespace_ptr: b"file".as_ptr(),
            namespace_len: 4,
            default_loader: byte,
            external: std::ptr::null_mut(),
        };
        let mut result = sys::OnBeforeParseResult {
            __struct_size: std::mem::size_of::<sys::OnBeforeParseResult>(),
            source_ptr: std::ptr::null_mut(),
            source_len: 0,
            loader: byte,
            fetchSourceCode: Some(fetch),
            plugin_source_code_context: std::ptr::null_mut(),
            free_plugin_source_code_context: None,
            log: Some(log),
        };
        // The handle and this function read and write the result through the one pointer.
        let result: *mut sys::OnBeforeParseResult = &mut result;
        let mut handle = OnBeforeParse::from_raw(&mut args, result).unwrap();
        let loader = handle.output_loader();

        unsafe { (*result).loader = !byte };
        handle.set_output_loader(loader);
        let set_alone = unsafe { (*result).loader };

        unsafe { (*result).loader = !byte };
        handle.set_output_source_code(String::from("source"), loader);
        let set_with_source = unsafe { (*result).loader };
        // SAFETY: `set_output_source_code` has set both fields.
        unsafe { (*result).free_plugin_source_code_context.unwrap()((*result).plugin_source_code_context) };

        if set_alone != byte || set_with_source != byte || handle.output_loader() != loader {
            changed.push(byte);
        }
    }
    println!("changed: {changed:?}");
}
