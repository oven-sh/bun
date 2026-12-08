use core::ffi::c_void;

use crate::{JSValue, WrapperGuard};
use bun_core::EncodedSlice;

bun_opaque::opaque_handle! {
    /// Opaque FFI handle to WebCore::URLSearchParams (lives on the C++ side).
    pub struct URLSearchParams;
}

unsafe extern "C" {
    safe fn URLSearchParams__fromJS(value: JSValue) -> *mut URLSearchParams;
    fn URLSearchParams__toString(
        self_: &URLSearchParams,
        ctx: *mut c_void,
        callback: *const c_void,
    ) -> bool;
}

impl URLSearchParams {
    pub fn from_js(value: &JSValue) -> Option<WrapperGuard<'_, Self>> {
        // SAFETY: a `JSURLSearchParams` holds a ref on what it wraps.
        unsafe { WrapperGuard::new(value, URLSearchParams__fromJS(*value)) }
    }

    /// Returns false without a call of `callback` if the pairs are too long for a string.
    #[must_use]
    pub fn to_string<Ctx>(
        &self,
        ctx: &mut Ctx,
        callback: extern "C" fn(ctx: &mut Ctx, str: &EncodedSlice),
    ) -> bool {
        let ctx = core::ptr::from_mut(ctx).cast();
        // SAFETY: C++ calls `callback` with `ctx` and a string that it holds meanwhile, and keeps neither.
        unsafe { URLSearchParams__toString(self, ctx, callback as *const c_void) }
    }
}
