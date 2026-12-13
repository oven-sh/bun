use core::ffi::c_void;

use crate::{JSGlobalObject, JSValue, JsError};

// All JSC__VM__* shims take only a `JSC::VM*` (and at most a
// `JSGlobalObject*` / `JSC::Exception*` / scalar). `VM` and `JSGlobalObject`
// are opaque `UnsafeCell`-backed ZST handles, so `&VM` is ABI-identical to a
// non-null `VM*` and the C++ side mutating through it does not violate Rust
// aliasing (interior mutability; zero Rust-visible bytes). Declaring the
// params as references and the fns as `safe fn` moves the validity proof into
// the type signature and removes the per-call-site `unsafe { }` wrappers.
unsafe extern "C" {
    safe fn JSC__VM__enableControlFlowProfiler(vm: &VM);
    safe fn JSC__VM__getAPILock(vm: &VM);
    safe fn JSC__VM__releaseAPILock(vm: &VM);
    safe fn JSC__VM__reportExtraMemory(vm: &VM, size: usize);
    safe fn JSC__VM__reportExtraMemoryAllocated(vm: &VM, owner: JSValue, size: usize);
    safe fn JSC__VM__shrinkFootprint(vm: &VM);
    safe fn JSC__VM__runGC(vm: &VM, sync: bool) -> usize;
    safe fn JSC__VM__heapSize(vm: &VM) -> usize;
    safe fn JSC__VM__collectAsync(vm: &VM, full: bool);
    safe fn JSC__VM__collectAsyncIdle(vm: &VM);
    safe fn JSC__VM__shrinkFootprintNow(vm: &VM) -> bool;
    safe fn JSC__VM__setStartupJITDeferralScale(vm: &VM, scale: f64);
    safe fn JSC__VM__executionForbidden(vm: &VM) -> bool;
    safe fn JSC__VM__notifyNeedTermination(vm: &VM);
    safe fn Bun__Python__mindsBlocking(vm: &VM) -> bool;
    safe fn Bun__Python__mustStopBlocking() -> bool;
    safe fn Bun__Python__waitForFile(vm: &VM, file: i32, nanoseconds: i64) -> bool;
    fn Bun__Python__block(
        vm: &VM,
        call: unsafe extern "C" fn(*mut c_void),
        context: *mut c_void,
    ) -> bool;
    safe fn JSC__VM__enterOrderedScope(vm: &VM) -> u32;
    safe fn JSC__VM__leaveOrderedScope(vm: &VM, outer: u32);
    safe fn JSC__VM__isEntered(vm: &VM) -> bool;
    safe fn JSC__VM__terminationException(vm: &VM) -> JSValue;
    safe fn JSC__VM__throwError(vm: &VM, global_object: &JSGlobalObject, value: JSValue);
    safe fn JSC__VM__releaseWeakRefs(vm: &VM);
    safe fn JSC__VM__drainMicrotasks(vm: &VM);
    safe fn JSC__VM__blockBytesAllocated(vm: &VM) -> usize;
}

bun_opaque::opaque_ffi! {
    /// Opaque handle to a `JSC::VM`.
    pub struct VM;
}

/// The Python threads of the VM leave these in the reverse order of entering them.
pub struct OrderedScope<'a>(&'a VM, u32);

impl Drop for OrderedScope<'_> {
    fn drop(&mut self) {
        JSC__VM__leaveOrderedScope(self.0, self.1);
    }
}

impl VM {
    pub fn python_minds_blocking(&self) -> bool {
        Bun__Python__mindsBlocking(self)
    }

    /// Before a call that would block. They can run any script. -1 is no file, or no limit.
    pub fn let_python_threads_run_until_readable(
        &self,
        file: i32,
        nanoseconds: i64,
    ) -> crate::JsResult<()> {
        (Bun__Python__waitForFile(self, file, nanoseconds).then_some(()))
            .ok_or(crate::JsError::Thrown)
    }

    /// # Safety
    /// `job` does not have the VM: it could as well run on another thread.
    pub unsafe fn let_python_threads_run_during<F: FnMut()>(
        &self,
        mut job: F,
    ) -> crate::JsResult<()> {
        unsafe extern "C" fn call<F: FnMut()>(job: *mut c_void) {
            // SAFETY: the `job` below, which nothing else uses meanwhile.
            let job = unsafe { &mut *job.cast::<F>() };
            bun_sys::interruptible(|| Bun__Python__mustStopBlocking(), job);
        }
        // SAFETY: `call` runs before this returns.
        let is_done = unsafe { Bun__Python__block(self, call::<F>, (&raw mut job).cast()) };
        is_done.then_some(()).ok_or(crate::JsError::Thrown)
    }

    pub fn ordered_scope(&self) -> OrderedScope<'_> {
        OrderedScope(self, JSC__VM__enterOrderedScope(self))
    }

    // Note: `JSC__VM__create` was removed from bindings.cpp (Bun creates
    // its VM via `Zig::GlobalObject::create` → `WebWorker__createVM` instead).

    // Note: not `impl Drop` — takes a `global_object` param and `VM` is an opaque FFI handle.

    pub fn enable_control_flow_profiler(&self) {
        JSC__VM__enableControlFlowProfiler(self)
    }

    /// See `JSLock.h` in WebKit for more detail on how the API lock prevents races.
    pub fn get_api_lock(&self) -> Lock<'_> {
        JSC__VM__getAPILock(self);
        Lock { vm: self }
    }

    pub fn report_extra_memory(&self, size: usize) {
        crate::mark_binding!();
        JSC__VM__reportExtraMemory(self, size)
    }

    /// Alias for the "deprecated" GC accounting hook (the underlying C++ is
    /// `Heap::deprecatedReportExtraMemory`). Forwards to [`report_extra_memory`].
    #[inline]
    pub fn deprecated_report_extra_memory(&self, size: usize) {
        self.report_extra_memory(size);
    }

    /// `Heap::reportExtraMemoryAllocated`, for memory that `owner` reports each time it is marked (`estimatedSize` in
    /// bindgen). `owner` is `undefined` if the bytes are those of more than one object. This can collect.
    pub fn report_extra_memory_allocated(&self, owner: JSValue, size: usize) {
        JSC__VM__reportExtraMemoryAllocated(self, owner, size)
    }

    pub fn shrink_footprint(&self) {
        JSC__VM__shrinkFootprint(self)
    }

    pub fn run_gc(&self, sync: bool) -> usize {
        JSC__VM__runGC(self, sync)
    }

    pub(crate) fn heap_size(&self) -> usize {
        JSC__VM__heapSize(self)
    }

    /// Request a concurrent collection; JSC picks the scope unless `full`.
    pub(crate) fn collect_async(&self, full: bool) {
        JSC__VM__collectAsync(self, full)
    }

    /// A full collection tagged as the embedder's idle collection, in which JSC may also let idle optimized code go.
    pub(crate) fn collect_async_idle(&self) {
        JSC__VM__collectAsyncIdle(self)
    }

    /// Let go of what JSC gets back cheaply, of functions that have no linked code any more (an idle collection has found
    /// them not running): unlinked bytecode it can decode again from a bytecode cache, the parser's caches. Nothing that
    /// would have to be parsed again. The caller's next full collection frees it. `false`: nothing was done, because JS
    /// is on the stack or a collection is under way (JSC would wait for it to finish).
    pub(crate) fn shrink_footprint_now(&self) -> bool {
        JSC__VM__shrinkFootprintNow(self)
    }

    /// Multiply JSC's LLInt->Baseline and Baseline->DFG tier-up thresholds by `scale` (1 = normal). Mutator thread only.
    pub fn set_startup_jit_deferral_scale(&self, scale: f64) {
        JSC__VM__setStartupJITDeferralScale(self, scale)
    }

    pub fn execution_forbidden(&self) -> bool {
        JSC__VM__executionForbidden(self)
    }

    // These four functions fire VM traps. To understand what that means, see VMTraps.h for a giant explainer.
    // These may be called concurrently from another thread.

    /// Fires NeedTermination Trap. Thread safe. See jsc's "VMTraps.h" for explaination on traps.
    pub(crate) fn notify_need_termination(&self) {
        JSC__VM__notifyNeedTermination(self)
    }

    /// A script frame is on this VM's stack (JSC::VM::isEntered — a VMEntryScope is live).
    pub fn is_entered(&self) -> bool {
        JSC__VM__isEntered(self)
    }

    /// The VM's TerminationException cell (created on demand) — what a pending one reads as; inert
    /// until thrown.
    pub fn termination_exception(&self) -> JSValue {
        JSC__VM__terminationException(self)
    }

    #[track_caller]
    pub fn throw_error(&self, global_object: &JSGlobalObject, value: JSValue) -> JsError {
        crate::validation_scope!(scope, global_object);
        scope.assert_no_exception();
        JSC__VM__throwError(self, global_object, value);
        scope.assert_exception_presence_matches(true);
        JsError::Thrown
    }

    pub fn release_weak_refs(&self) {
        JSC__VM__releaseWeakRefs(self)
    }

    pub fn drain_microtasks(&self) {
        JSC__VM__drainMicrotasks(self)
    }

    /// `RESOURCE_USAGE` build option in JavaScriptCore is required for this function
    /// This is faster than checking the heap size
    pub(crate) fn block_bytes_allocated(&self) -> usize {
        JSC__VM__blockBytesAllocated(self)
    }
}

/// RAII JSLockHolder returned by [`VM::get_api_lock`]. Released on `Drop`.
pub struct Lock<'a> {
    vm: &'a VM,
}

impl Drop for Lock<'_> {
    fn drop(&mut self) {
        JSC__VM__releaseAPILock(self.vm)
    }
}
