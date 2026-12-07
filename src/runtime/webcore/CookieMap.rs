use core::ffi::c_void;
use core::ptr::NonNull;

use bun_jsc::{JSGlobalObject, JsResult};
use bun_uws::ResponseKind;

bun_opaque::opaque_handle! {
    /// Opaque FFI handle.
    pub struct CookieMap;
}

unsafe extern "C" {
    // Reference params discharge the non-null/aligned preconditions; `JSGlobalObject`
    // wraps `UnsafeCell` so `&JSGlobalObject` permits C++ interior mutation.
    // `uws_http_response` is an opaque pass-through validated by the caller.
    safe fn CookieMap__write(
        cookie_map: &CookieMap,
        global_this: &JSGlobalObject,
        kind: ResponseKind,
        uws_http_response: *mut c_void,
    );

    fn CookieMap__deref(cookie_map: *mut CookieMap);

    safe fn CookieMap__ref(cookie_map: &CookieMap);
}

impl CookieMap {
    pub(crate) fn write(
        &self,
        global_this: &JSGlobalObject,
        kind: ResponseKind,
        uws_http_response: *mut c_void,
    ) -> JsResult<()> {
        // @src() is supplied via `#[track_caller]` on `from_js_host_call_generic`.
        bun_jsc::from_js_host_call_generic(global_this, || {
            CookieMap__write(self, global_this, kind, uws_http_response)
        })
    }
}

bun_opaque::owned_handle! {
    /// Owns one ref on a `CookieMap`.
    pub(crate) CookieMapRef(CookieMap) => #[inline] CookieMap__deref;
}

impl CookieMapRef {
    /// Bump the refcount of a borrowed `CookieMap` and wrap it (the caller
    /// keeps its own ref; this `CookieMapRef` owns the freshly-added one).
    #[inline]
    pub(crate) fn new_ref(cookie_map: &CookieMap) -> Self {
        CookieMap__ref(cookie_map);
        Self(NonNull::from(cookie_map))
    }
}

impl Clone for CookieMapRef {
    #[inline]
    fn clone(&self) -> Self {
        Self::new_ref(self)
    }
}
