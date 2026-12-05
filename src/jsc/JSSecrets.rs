use bun_threading::work_pool::{Kind, Work};

use core::ptr::NonNull;

use crate::{JSGlobalObject, JSValue, JsResult, Strong};

// Opaque pointer to C++ SecretsJobOptions struct
bun_opaque::opaque_handle! { struct SecretsJobOptions; }

// safe fn: `SecretsJobOptions` and `JSGlobalObject` are opaque ZST
// handles (`!Freeze` via `UnsafeCell`); `&mut`/`&` are ABI-identical to
// non-null `*mut`/`*const` and C++ mutating job state through them is interior
// to the cell. `deinit` consumes/frees the C++ allocation and so stays
// `unsafe fn` (double-free precondition).
unsafe extern "C" {
    safe fn Bun__SecretsJobOptions__runTask(ctx: &SecretsJobOptions);
    safe fn Bun__SecretsJobOptions__runFromJS(
        ctx: &SecretsJobOptions,
        global: &JSGlobalObject,
        promise: JSValue,
    );
    fn Bun__SecretsJobOptions__deinit(ctx: *mut SecretsJobOptions);
}

/// The C++ `SecretsJobOptions` a job owns; plain data, freed wherever the job ends.
#[repr(transparent)]
struct SecretsOptions(NonNull<SecretsJobOptions>);
// SAFETY: an owned C++ heap object with no thread affinity.
unsafe impl Send for SecretsOptions {}
impl core::ops::Deref for SecretsOptions {
    type Target = SecretsJobOptions;
    fn deref(&self) -> &SecretsJobOptions {
        // SAFETY: owned until `drop`.
        unsafe { self.0.as_ref() }
    }
}
impl Drop for SecretsOptions {
    fn drop(&mut self) {
        // SAFETY: the pointer C++ handed to `Bun__Secrets__scheduleJob`; freed once, here.
        unsafe { Bun__SecretsJobOptions__deinit(self.0.as_ptr()) };
    }
}

/// `Bun.secrets.{get,set,delete}` off the JS thread.
pub(crate) struct SecretsJob {
    options: SecretsOptions,
}

impl crate::JobContext for SecretsJob {
    type OffThread = Self;
    type Js = Strong;

    fn work(_: &Self::OffThread) -> Work<'_> {
        Work::Slow(Kind::Secrets)
    }

    fn run(this: &mut Self, done: crate::Completion<Self>) -> Option<crate::Completion<Self>> {
        Bun__SecretsJobOptions__runTask(&this.options);
        Some(done)
    }

    fn then(this: Self, promise: Strong, cx: &crate::JsThread<'_>) -> JsResult<()> {
        let global = cx.global();
        // `Bun__SecretsJobOptions__runFromJS` opens a `DECLARE_THROW_SCOPE` and
        // returns via `RELEASE_AND_RETURN`, which simulates a throw to the parent
        // scope under `BUN_JSC_validateExceptionChecks=1`. Without an enclosing
        // scope here, `drainMicrotasks`'s `TopExceptionScope` ctor asserts on the
        // unchecked simulated throw — same shape as `JSCDeferredWorkTask::run`.
        crate::validation_scope!(scope, global);
        Bun__SecretsJobOptions__runFromJS(&this.options, global, promise.get());
        scope.assert_no_exception_except_termination()
    }
}

// Helper function for C++ to call with opaque pointer
#[unsafe(no_mangle)]
extern "C" fn Bun__Secrets__scheduleJob(
    global: &JSGlobalObject,
    options: SecretsOptions,
    promise: JSValue,
) {
    let cx = global.js_thread_of_caller();
    crate::Job::<SecretsJob>::schedule(
        &cx,
        SecretsJob { options },
        Strong::create(promise, global),
    );
}
