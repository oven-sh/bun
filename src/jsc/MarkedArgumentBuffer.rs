use core::ffi::c_void;
use core::ops::Range;

use crate::{JSGlobalObject, JSValue, JsResult};

bun_opaque::opaque_handle! {
    /// Opaque FFI handle for JSC's `MarkedArgumentBuffer` (a GC-rooted argument list).
    /// Nomicon extern-type pattern: zero-sized, `!Send + !Sync + !Unpin`.
    pub struct MarkedArgumentBuffer;
}

unsafe extern "C" {
    safe fn MarkedArgumentBuffer__append(args: &MarkedArgumentBuffer, value: JSValue);
    safe fn MarkedArgumentBuffer__size(args: &MarkedArgumentBuffer) -> usize;
    safe fn MarkedArgumentBuffer__constructArray(
        args: &MarkedArgumentBuffer,
        global: &JSGlobalObject,
    ) -> JSValue;
    safe fn MarkedArgumentBuffer__constructArrayOfRange(
        args: &MarkedArgumentBuffer,
        global: &JSGlobalObject,
        start: usize,
        end: usize,
    ) -> JSValue;
    fn MarkedArgumentBuffer__run(ctx: *mut c_void, f: *const c_void);
}

impl MarkedArgumentBuffer {
    /// Stack-construct a `MarkedArgumentBuffer` and pass it to `f`. There is no
    /// heap-allocated owning form (the C++ type is non-movable); `new` is a
    /// scoped-borrow constructor.
    pub fn new<R>(f: impl FnOnce(&mut MarkedArgumentBuffer) -> R) -> R {
        extern "C" fn run<F>(f: &mut Option<F>, args: &mut MarkedArgumentBuffer)
        where
            F: FnOnce(&mut MarkedArgumentBuffer),
        {
            f.take().unwrap()(args);
        }
        let mut result = None;
        let call = |args: &mut MarkedArgumentBuffer| result = Some(f(args));
        Self::run(&mut Some(call), run);
        result.unwrap()
    }

    pub fn append(&mut self, value: JSValue) {
        MarkedArgumentBuffer__append(self, value)
    }

    pub fn size(&self) -> usize {
        MarkedArgumentBuffer__size(self)
    }

    /// A `JSArray` of the values.
    #[track_caller]
    pub fn construct_array(&self, global: &JSGlobalObject) -> JsResult<JSValue> {
        crate::call_zero_is_throw(global, || {
            MarkedArgumentBuffer__constructArray(self, global)
        })
    }

    /// A `JSArray` of some of the values.
    #[track_caller]
    pub(crate) fn construct_array_of_range(
        &self,
        global: &JSGlobalObject,
        range: Range<usize>,
    ) -> JsResult<JSValue> {
        crate::call_zero_is_throw(global, || {
            MarkedArgumentBuffer__constructArrayOfRange(self, global, range.start, range.end)
        })
    }

    fn run<T>(ctx: &mut T, func: extern "C" fn(ctx: &mut T, args: &mut MarkedArgumentBuffer)) {
        let ctx = core::ptr::from_mut(ctx).cast();
        // SAFETY: C++ calls `func` with `ctx` and the address of its live local, and keeps neither.
        unsafe { MarkedArgumentBuffer__run(ctx, func as *const c_void) }
    }
}
