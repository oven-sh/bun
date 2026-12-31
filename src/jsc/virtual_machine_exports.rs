use core::ffi::c_void;

use crate::generated_bindgen::virtual_machine_exports::RustDomains;
use crate::virtual_machine::ErrorOrigin;
use crate::webcore::structured_clone::Message;
use crate::{JSGlobalObject, JSPromise, JSValue, Strong, VirtualMachineRef as VirtualMachine};
use bun_core::{LosslessFrom, String as BunString};
use bun_sourcemap::SourceProviderMap;
use bun_sourcemap::parsed_source_map::AnySourceProvider;

// `#[unsafe(no_mangle)] extern "C"` thunks for everything below are emitted by
// `src/codegen/generate-host-exports.ts` from the `// HOST_EXPORT(Sym, c)`
// markers; the bodies here take safe `&VirtualMachine` / `&JSGlobalObject` /
// `&BunString` borrows and the thunk performs the single `unsafe { &*ptr }`
// deref centrally.

// HOST_EXPORT(Bun__VirtualMachine__isShuttingDown, c)
pub fn is_shutting_down(this: &VirtualMachine) -> bool {
    this.is_shutting_down()
}

// HOST_EXPORT(Bun__VM__scriptExecutionStatus, c)
pub fn script_execution_status(this: &VirtualMachine) -> i32 {
    this.script_execution_status() as i32
}

// HOST_EXPORT(Bun__VM__defersCheckpoint, c)
pub fn defers_checkpoint(global: &JSGlobalObject) -> bool {
    global.bun_vm().event_loop().defers_checkpoint()
}

// HOST_EXPORT(Bun__VM__setHasPendingGCPerformanceEntries, c)
pub fn set_has_pending_gc_performance_entries(this: &VirtualMachine, is_pending: bool) {
    this.has_pending_gc_performance_entries.set(is_pending);
}

// HOST_EXPORT(Bun__getVM, c)
pub fn get_vm() -> *mut VirtualMachine {
    VirtualMachine::get_mut_ptr()
}

// HOST_EXPORT(Bun__readOriginTimer, c)
pub fn read_origin_timer(vm: &VirtualMachine) -> u64 {
    // Check if performance.now() is overridden (for fake timers)
    if let Some(overridden) = vm.overridden_performance_now.get() {
        return overridden;
    }
    read_origin_timer_without_fake_timers(vm)
}

// HOST_EXPORT(Bun__readOriginTimerWithoutFakeTimers, c)
pub fn read_origin_timer_without_fake_timers(vm: &VirtualMachine) -> u64 {
    vm.origin_timer.elapsed().as_nanos() as u64
}

// HOST_EXPORT(Bun__readOriginTimerStart, c)
pub fn read_origin_timer_start(vm: &VirtualMachine) -> f64 {
    // Fake timers reset performance.now() to 0, so the origin moves with them.
    if let Some(overridden) = vm.overridden_time_origin.get() {
        return overridden;
    }
    // timespce to milliseconds
    ((vm.origin_timestamp as f64) + crate::virtual_machine::ORIGIN_RELATIVE_EPOCH as f64)
        / 1_000_000.0
}

// HOST_EXPORT(Bun__VirtualMachine__exitDuringUncaughtException, c)
pub fn exit_during_uncaught_exception(this: &VirtualMachine) {
    this.exit_on_uncaught_exception.set(true);
}

fn absolute_directory(directory: &BunString) -> Box<[u8]> {
    let directory = directory.to_owned_slice();
    let directory = if bun_paths::is_absolute(&directory) {
        directory
    } else {
        let mut cwd_buf = bun_paths::path_buffer_pool::get();
        match bun_sys::getcwd_z(&mut cwd_buf) {
            Ok(cwd) => bun_paths::Path::join(&[cwd, &directory]).to_vec(),
            Err(_) => directory,
        }
    };
    directory.into_boxed_slice()
}

/// Makes the path absolute now, because the report is written at exit and the working directory may change before then.
// HOST_EXPORT(Bun__VirtualMachine__setSamplingProfilerDirectory, c)
pub fn set_sampling_profiler_directory(this: &VirtualMachine, directory: &BunString) {
    this.sampling_profiler_directory
        .set(Some(absolute_directory(directory)));
}

// HOST_EXPORT(Bun__reportUnhandledError, c)
pub fn report_unhandled_error(global: &JSGlobalObject, value: JSValue) {
    crate::mark_binding!();

    // A TerminationException is not an error to report, and not this frame's to take: it stays pending for
    // the frames still unwinding above the caller, up to the landing frame (WebCore::reportException alike).
    if !value.is_termination_exception() {
        let _ = global
            .bun_vm()
            .uncaught_exception(global, value, ErrorOrigin::UncaughtException);
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__reportErrorWithDeferredExit(global: &JSGlobalObject, value: JSValue) {
    let _ = (global.bun_vm()).uncaught_exception_deferred_exit(global, value);
}

// HOST_EXPORT(Bun__handleRejectedPromise, c)
/// `rejection_owner`: the `Bun.ModuleGraph` whose code rejected the promise
/// (decided by promiseRejectionTracker when it happened), or null.
pub fn handle_rejected_promise(
    global: &JSGlobalObject,
    promise: &JSPromise,
    rejection_owner: JSValue,
) {
    crate::mark_binding!();

    let result = promise.result(global.vm());
    let jsc_vm = global.bun_vm();

    // this seems to happen in some cases when GC is running
    if result.is_empty() {
        return;
    }

    jsc_vm.unhandled_rejection_owned(global, result, promise.to_js(), rejection_owner);
    jsc_vm.auto_garbage_collect();
}

// HOST_EXPORT(Bun__didHandleRejectedPromises, c)
/// What the listeners queued runs now: nothing else may be left to turn the loop.
pub fn did_handle_rejected_promises(global: &JSGlobalObject) {
    if !crate::virtual_machine::isBunTest.load(core::sync::atomic::Ordering::Relaxed) {
        global.bun_vm().drain_microtasks();
    }
}

/// `Bun__handleHandledPromise`'s hop to the next turn of the loop.
pub struct HandledPromiseTask {
    // VM-lifetime backref (JSC_BORROW) — `GlobalRef` encapsulates the deref.
    global_this: crate::GlobalRef,
    // PORTING.md forbids bare JSValue fields on heap-allocated structs;
    // `Strong` is the prescribed root type and its `Drop` releases the
    // handle slot.
    promise: Strong,
}

impl HandledPromiseTask {
    #[allow(clippy::boxed_local, reason = "reclaim point for the boxed task")]
    pub fn run(self: Box<Self>) {
        let global: &JSGlobalObject = &self.global_this;
        // JSGlobalObject::bun_vm contract.
        let _ = global.bun_vm().handled_promise(global, self.promise.get());
    }
}

impl bun_event_loop::BoxedTask for HandledPromiseTask {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::HandledPromise;
    fn release_unrun(self: Box<Self>) {}
    /// Enters no context.
    fn context(&self) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

// HOST_EXPORT(Bun__handleHandledPromise, c)
pub fn handle_handled_promise(global: &JSGlobalObject, promise: &JSPromise) {
    crate::mark_binding!();
    let promise_js = promise.to_js();
    global
        .bun_vm()
        .event_loop()
        .enqueue_task(bun_event_loop::Task::from_boxed(Box::new(
            HandledPromiseTask {
                global_this: global.into(),
                promise: Strong::create(promise_js, global),
            },
        )));
}

// HOST_EXPORT(Bun__setTLSRejectUnauthorizedValue, c)
pub fn set_tls_reject_unauthorized_value(value: i32) {
    VirtualMachine::get()
        .default_tls_reject_unauthorized
        .set(Some(value != 0));
}

// HOST_EXPORT(Bun__setVerboseFetchValue, c)
pub fn set_verbose_fetch_value(value: i32) {
    use bun_http::HTTPVerboseLevel;
    VirtualMachine::get()
        .default_verbose_fetch
        .set(Some(match value {
            1 => HTTPVerboseLevel::Headers as u8,
            2 => HTTPVerboseLevel::Curl as u8,
            _ => HTTPVerboseLevel::None as u8,
        }));
}

// `Bun__{add,remove}BakeSourceProviderSourceMap` /
// `Bun__{add,remove}DevServerSourceProvider` live in
// `bun_runtime::bake::source_provider_exports` (their callers are bake's C++
// source providers; LAYERING).

// HOST_EXPORT(Bun__addSourceProviderSourceMap, c)
pub fn add_source_provider_source_map(
    vm: &VirtualMachine,
    opaque_source_provider: *mut c_void,
    specifier: &BunString,
) {
    let slice = specifier.to_utf8();
    vm.source_mappings.put_source_provider(
        AnySourceProvider::new(
            opaque_source_provider
                .cast::<SourceProviderMap>()
                .cast_const(),
        ),
        slice.slice(),
    );
}

// HOST_EXPORT(Bun__removeSourceProviderSourceMap, c)
pub fn remove_source_provider_source_map(
    vm: &VirtualMachine,
    opaque_source_provider: *mut c_void,
    specifier: &BunString,
) {
    let slice = specifier.to_utf8();
    vm.source_mappings
        .remove_source_provider(opaque_source_provider, slice.slice());
}

// HOST_EXPORT(Bun__storeWaitingSourceMap, c)
pub fn store_waiting_source_map(vm: &VirtualMachine, path: &BunString) {
    vm.source_mappings.store_waiting(path.to_utf8().slice());
}

pub(crate) fn set_synthetic_allocation_limit_for_testing(limit: f64) -> usize {
    let limit = usize::lossless_from((limit as i64).max(1024 * 1024).unsigned_abs());
    let prev = crate::virtual_machine::SYNTHETIC_ALLOCATION_LIMIT
        .swap(limit, core::sync::atomic::Ordering::Relaxed);
    crate::virtual_machine::STRING_ALLOCATION_LIMIT
        .store(limit, core::sync::atomic::Ordering::Relaxed);
    prev
}

/// The domain of a fresh allocation of each kind, or -1 in a build without domains.
pub(crate) fn rust_domains_for_testing() -> RustDomains {
    #[cfg(bun_hardened_malloc)]
    fn domain_of<T>(block: *const T) -> i32 {
        bun_alloc::mimalloc::mi_domain_of(block.cast())
    }
    #[cfg(not(bun_hardened_malloc))]
    fn domain_of<T>(_: *const T) -> i32 {
        -1
    }
    #[repr(align(64))]
    struct Aligned {
        _bytes: [u8; 64],
    }
    let arena = bun_alloc::MimallocArena::new();
    let mut shrunk = Vec::<u8>::with_capacity(4096);
    shrunk.resize(100, 0);
    shrunk.shrink_to_fit();
    RustDomains {
        vec_u8: domain_of(Vec::<u8>::with_capacity(64).as_ptr()),
        shrunk_vec_u8: domain_of(shrunk.as_ptr()),
        blob_type: domain_of(
            crate::webcore_types::BlobContentType::owned(&b"text/x-other"[..])
                .as_slice()
                .as_ptr(),
        ),
        short_message: domain_of(Message::empty().bytes().as_ptr()),
        vec_u16: domain_of(Vec::<u16>::with_capacity(64).as_ptr()),
        vec_u32: domain_of(Vec::<u32>::with_capacity(64).as_ptr()),
        box_usize: domain_of(&raw const *Box::new(0usize)),
        apart_box: domain_of(&raw const *bun_alloc::ApartBox::new(0usize)),
        apart_zeroed: bun_alloc::try_apart_zeroed::<Aligned>()
            .map_or(-1, |block| domain_of(&raw const *block)),
        arena: domain_of(&raw const *arena.alloc(0usize)),
    }
}
