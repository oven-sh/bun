use core::ffi::c_void;

use crate::{JSGlobalObject, JSValue, JsResult, WrapperGuard};
use bun_core::EncodedSlice;

bun_opaque::opaque_handle! {
    /// Opaque FFI handle to WebCore::DOMFormData (C++ side).
    pub struct DOMFormData;
}

unsafe extern "C" {
    safe fn WebCore__DOMFormData__create(arg0: &JSGlobalObject) -> JSValue;
    safe fn WebCore__DOMFormData__createFromURLQuery(
        arg0: &JSGlobalObject,
        arg1: &EncodedSlice,
    ) -> JSValue;
    safe fn WebCore__DOMFormData__fromJS(js_value0: JSValue) -> *mut DOMFormData;
    safe fn WebCore__DOMFormData__append(
        arg0: &DOMFormData,
        arg1: &JSGlobalObject,
        arg2: &EncodedSlice,
        arg3: &EncodedSlice,
    ) -> bool;
    // safe: `DOMFormData`/`JSGlobalObject` are opaque `UnsafeCell`-backed ZST
    // handles; `&EncodedSlice` is ABI-identical to non-null `*const EncodedSlice` and
    // C++ only reads the named struct via `toStringCopy`. `arg3` is an opaque
    // `*Blob` C++ owns (never dereferenced as Rust data) — same round-trip
    // contract as `Zig__GlobalObject__resetModuleRegistryMap`'s `map` param.
    safe fn WebCore__DOMFormData__appendBlob(
        arg0: &DOMFormData,
        arg1: &JSGlobalObject,
        arg2: &EncodedSlice,
        arg3: *mut c_void,
        arg4: &EncodedSlice,
    ) -> bool;
    safe fn WebCore__DOMFormData__count(arg0: &DOMFormData) -> usize;
    safe fn WebCore__DOMFormData__copy(arg0: &DOMFormData) -> DOMFormDataRef;
    fn WebCore__DOMFormData__deref(arg0: *mut DOMFormData);
}

bun_opaque::owned_handle! {
    pub DOMFormDataRef(DOMFormData) => WebCore__DOMFormData__deref;
}

impl DOMFormData {
    pub fn create(global: &JSGlobalObject) -> JSValue {
        WebCore__DOMFormData__create(global)
    }

    /// C++ side declares a `THROW_SCOPE` and may throw `ERR_STRING_TOO_LONG`
    /// (returns encoded `JSValue::ZERO` on throw) — wrap in a validation scope
    /// so JSC's `validateExceptionChecks` sees the check before the next scope.
    #[track_caller]
    pub fn create_from_url_query(
        global: &JSGlobalObject,
        query: &EncodedSlice,
    ) -> JsResult<JSValue> {
        crate::from_js_host_call(global, || {
            WebCore__DOMFormData__createFromURLQuery(global, query)
        })
    }

    pub fn from_js(value: &JSValue) -> Option<WrapperGuard<'_, Self>> {
        // SAFETY: a `JSDOMFormData` holds a ref on what it wraps.
        unsafe { WrapperGuard::new(value, WebCore__DOMFormData__fromJS(*value)) }
    }

    #[track_caller]
    pub fn append(
        &self,
        global: &JSGlobalObject,
        name_: &EncodedSlice,
        value_: &EncodedSlice,
    ) -> JsResult<()> {
        crate::call_false_is_throw(global, || {
            WebCore__DOMFormData__append(self, global, name_, value_)
        })
    }

    #[track_caller]
    pub fn append_blob(
        &self,
        global: &JSGlobalObject,
        name_: &EncodedSlice,
        blob: *mut c_void,
        filename_: &EncodedSlice,
    ) -> JsResult<()> {
        crate::call_false_is_throw(global, || {
            WebCore__DOMFormData__appendBlob(self, global, name_, blob, filename_)
        })
    }

    /// With threads, a copy that no other thread can change while its entries are borrowed.
    pub fn snapshot(&self) -> Option<DOMFormDataRef> {
        crate::js_threads::enabled().then(|| WebCore__DOMFormData__copy(self))
    }

    pub fn count(&self) -> usize {
        WebCore__DOMFormData__count(self)
    }
}
