use core::ffi::c_void;

use crate::host_fn::to_js_host_call;
use crate::js_promise::{Status, UnwrapMode, Unwrapped};
use crate::{JSGlobalObject, JSPromise, JSValue, JsResult, VM};

#[derive(Clone, Copy)]
pub struct AnyPromise<'a>(pub &'a JSPromise);

impl AnyPromise<'_> {
    #[inline]
    pub fn unwrap(self, vm: &VM, mode: UnwrapMode) -> Unwrapped {
        self.0.unwrap(vm, mode)
    }

    #[inline]
    pub fn status(self) -> Status {
        self.0.status()
    }

    #[inline]
    pub fn result(self, vm: &VM) -> JSValue {
        self.0.result(vm)
    }

    #[inline]
    pub fn set_handled(self, vm: &VM) {
        let _ = vm;
        self.0.set_handled()
    }

    #[inline]
    pub fn resolve(self, global_this: &JSGlobalObject, value: JSValue) -> JsResult<()> {
        self.0.resolve(global_this, value)
    }

    #[inline]
    pub fn reject(self, global_this: &JSGlobalObject, value: JSValue) -> JsResult<()> {
        self.0.reject(global_this, Ok(value))
    }

    /// Like `reject` but first attaches async stack frames from this promise's
    /// await chain to the error. Use when rejecting from native code at the
    /// top of the event loop.
    #[inline]
    pub fn reject_with_async_stack(
        self,
        global_this: &JSGlobalObject,
        value: JSValue,
    ) -> JsResult<()> {
        value.attach_async_stack_from_promise(global_this, self.0);
        self.reject(global_this, value)
    }

    #[inline]
    pub fn as_value(self) -> JSValue {
        self.0.to_js()
    }

    /// Run `f` through the host-call
    /// wrapper so a thrown exception (or returned `ErrorInstance`) is converted
    /// into a rejection of this existing promise; otherwise resolve with the
    /// result. The C++ side (`JSC__AnyPromise__wrap`, bindings.cpp) owns the
    /// resolve/reject decision.
    pub fn wrap<F>(self, global_object: &JSGlobalObject, f: F) -> JsResult<()>
    where
        F: FnOnce(&JSGlobalObject) -> JsResult<JSValue>,
    {
        // As `JSPromise::resolve`: nothing is settled for a `Bun.ModuleGraph` that was disposed.
        if global_object.bun_vm().reports_to_nobody() {
            return Ok(());
        }
        extern "C" fn call<F>(f: &mut Option<F>, global: &JSGlobalObject) -> JSValue
        where
            F: FnOnce(&JSGlobalObject) -> JsResult<JSValue>,
        {
            let f = f.take().expect("AnyPromise::wrap called twice");
            // `to_js_host_call` installs the host-call exception/return-value
            // validation around the invocation.
            to_js_host_call(global, move || f(global))
        }

        crate::top_scope!(scope, global_object);

        let mut ctx = Some(f);
        // SAFETY: C++ calls `call` by this signature and with `ctx`, and keeps neither.
        unsafe {
            JSC__AnyPromise__wrap(
                global_object,
                self.as_value(),
                (&raw mut ctx).cast(),
                call::<F> as *const c_void,
            )
        };
        // C++ converts any thrown exception into a rejection, so the only exception that can be
        // pending here is the termination; it stays pending and unwinds.
        scope.assert_no_exception_except_termination()
    }
}

unsafe extern "C" {
    fn JSC__AnyPromise__wrap(
        global: &JSGlobalObject,
        promise: JSValue,
        ctx: *mut c_void,
        f: *const c_void,
    );
}
