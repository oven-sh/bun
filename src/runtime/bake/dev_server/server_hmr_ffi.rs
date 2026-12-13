//! C++ functions for hot-reloading server-side modules.

use super::*;

pub(super) fn bake_load_server_hmr_patch(
    global: &JSGlobalObject,
    code: BunString,
) -> JsResult<JSValue> {
    unsafe extern "C" {
        safe fn BakeLoadServerHmrPatch(global: &JSGlobalObject, code: BunString) -> JSValue;
    }
    jsc::from_js_host_call(global, || BakeLoadServerHmrPatch(global, code))
}

pub(super) fn bake_load_server_hmr_patch_with_source_map(
    global: &JSGlobalObject,
    code: BunString,
    source_map_json: Box<[u8]>,
) -> JsResult<JSValue> {
    unsafe extern "C" {
        /// `ptr` and `len` are a `Box<[u8]>`, which `Bun__addDevServerSourceProvider` gets.
        fn BakeLoadServerHmrPatchWithSourceMap(
            global: *const JSGlobalObject,
            code: BunString,
            ptr: *mut u8,
            len: usize,
        ) -> JSValue;
    }
    let len = source_map_json.len();
    let ptr = Box::into_raw(source_map_json).cast::<u8>();
    // SAFETY: `global` is live, and the box is not used here any more.
    jsc::from_js_host_call(global, || unsafe {
        BakeLoadServerHmrPatchWithSourceMap(global, code, ptr, len)
    })
}

pub(super) fn bake_load_initial_server_code(
    global: &JSGlobalObject,
    code: BunString,
    separate_ssr_graph: bool,
) -> JsResult<JSValue> {
    unsafe extern "C" {
        safe fn BakeLoadInitialServerCode(
            global: &JSGlobalObject,
            code: BunString,
            separate_ssr_graph: bool,
        ) -> JSValue;
    }
    jsc::from_js_host_call(global, || {
        BakeLoadInitialServerCode(global, code, separate_ssr_graph)
    })
}
