//! phase-d: handwritten C-ABI export symbols whose bodies
//! live in `bun_jsc::VirtualMachine` but whose link names must be emitted from
//! a crate that *depends on* `bun_jsc` (so the bodies can call back into the
//! real `VirtualMachine` struct without inverting the crate DAG).
//!
//! Symbols that already have a Rust `#[export_name]` / `#[no_mangle]` elsewhere
//! are intentionally **not** re-declared here to avoid duplicate-symbol link
//! errors:
//!   - `Bun__Process__getStdinFdType`
//!       → `src/jsc/rare_data.rs`
//!   - `Resolver__nodeModulePathsJSValue`
//!       → `src/jsc/resolver_jsc.rs`
//!   - `Zig__GlobalObject__getBodyStreamOrBytesForWasmStreaming`
//!       → `src/runtime/webcore/wasm_streaming.rs`
//!   - `Bun__Chrome__autoDetect` / `Bun__Chrome__ensure`
//!       → `src/runtime/webview/ChromeProcess.rs`

use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::virtual_machine::{AsyncHooksEvent, VirtualMachine};
use bun_jsc::{JSGlobalObject, JSInternalPromise, JSValue, StringJsc as _, ZigStackFrame};

// ─── VirtualMachine ──────────────────────────────────────────────────────────
//
// `#[no_mangle] extern "C"` thunks for these are emitted by
// `src/codegen/generate-host-exports.ts` into `generated_host_exports.rs`;
// the safe-signature impls below are what the thunks call. Each `// HOST_EXPORT`
// marker is the scrape input — keep it on the line immediately above `pub fn`.

/// `export fn Bun__isMainThreadVM() callconv(.c) bool { return get().is_main_thread; }`
// HOST_EXPORT(Bun__isMainThreadVM, c)
pub(crate) fn is_main_thread_vm() -> bool {
    VirtualMachine::get().is_main_thread.get()
}

pub(crate) fn drain_microtasks(cx: &mut JsScope<'_>) {
    let global = cx.global();
    // Hot path (~2×/request via cork callback chain): pass the incoming
    // `global` straight through instead of re-deriving it via
    // TLS→vm→event_loop→vm→global (4 dependent loads — perf root-cause #1).
    let vm = VirtualMachine::get();
    if vm.parses_http_under_script.get() {
        return;
    }
    let jsc_vm = global.vm();
    let _ = vm.event_loop().drain_microtasks_with_global(global, jsc_vm);
}

/// `export fn Bun__logUnhandledException(exception: JSValue) void { get().runErrorHandler(exception, null); }`
// HOST_EXPORT(Bun__logUnhandledException, c)
pub(crate) fn log_unhandled_exception(exception: JSValue) {
    VirtualMachine::get().run_error_handler(exception, None);
}

/// `export fn Bun__remapStackFramePositions(vm, frames, frames_count, space)` —
/// **may run on the heap-collector thread** (see oven-sh/bun#17087); the
/// underlying method serializes on `remap_stack_frames_mutex`.
///
/// # Safety
/// `frames` must point to a live array of `frames_count` `ZigStackFrame`s.
// HOST_EXPORT(Bun__remapStackFramePositions, c)
pub(crate) fn remap_stack_frame_positions(
    vm: &VirtualMachine,
    frames: *mut ZigStackFrame<'_>,
    frames_count: usize,
    space: bun_jsc::saved_source_map::PositionSpace,
) {
    // The collector thread is not otherwise a Bun thread: give it the per-thread output source a source-map warning writes
    // through and the stack bound the map parser's recursion guard reads (idempotent), and flush what it wrote, since
    // nothing else on that thread will.
    let on_js_thread = VirtualMachine::is_loaded();
    bun_core::output::Source::configure_thread();
    // SAFETY: `frames[..frames_count]` is a live C++ array that only this call touches.
    vm.remap_stack_frame_positions(
        unsafe { bun_core::ffi::slice_mut(frames, frames_count) },
        space,
    );
    if !on_js_thread {
        bun_core::output::flush();
    }
}

/// `export fn Bun__VirtualMachine__setOverrideModuleRunMain(vm, is_patched)`
// HOST_EXPORT(Bun__VirtualMachine__setOverrideModuleRunMain, c)
pub(crate) fn set_override_module_run_main(vm: &VirtualMachine, is_patched: bool) {
    if vm.is_in_preload.get() {
        vm.has_patched_run_main.set(is_patched);
    }
}

/// `export fn Bun__VirtualMachine__setOverrideModuleRunMainPromise(vm, promise)`
// HOST_EXPORT(Bun__VirtualMachine__setOverrideModuleRunMainPromise, c)
pub(crate) fn set_override_module_run_main_promise(
    vm: &VirtualMachine,
    promise: &JSInternalPromise,
) {
    if vm.pending_internal_promise().is_none() {
        vm.set_pending_internal_promise(Some(promise));
    }
}

/// Exported as `Bun__VM__setEntryPointEvalResultESM`.
// HOST_EXPORT(Bun__VM__setEntryPointEvalResultESM, c)
pub(crate) fn set_entry_point_eval_result_esm(this: &VirtualMachine, result: JSValue) {
    // allow esm evaluate to set value multiple times
    if !this.entry_point_result.cjs_set_value.get() {
        let global = this.global();
        this.entry_point_result
            .value
            .with_mut(|strong| strong.set(global, result));
    }
}

/// Exported as `Bun__VM__setEntryPointEvalResultCJS`.
// HOST_EXPORT(Bun__VM__setEntryPointEvalResultCJS, c)
pub(crate) fn set_entry_point_eval_result_cjs(this: &VirtualMachine, value: JSValue) {
    if !this.entry_point_result.value.get().has() {
        let global = this.global();
        this.entry_point_result
            .value
            .with_mut(|strong| strong.set(global, value));
        this.entry_point_result.cjs_set_value.set(true);
    }
}

/// Exported as `Bun__VM__specifierIsEvalEntryPoint`.
// HOST_EXPORT(Bun__VM__specifierIsEvalEntryPoint, c)
pub(crate) fn specifier_is_eval_entry_point(this: &VirtualMachine, specifier: JSValue) -> bool {
    if let Some(eval_source) = this.module_loader.eval_source.get() {
        let global = this.global();
        let specifier_str =
            bun_core::String::from_js(specifier, global).expect("unexpected exception");
        return specifier_str.eql_utf8(eval_source.path.text);
    }
    false
}

/// Called once by JSCommonJSModule.cpp for the root CJS module so the run command reports
/// origin `uncaughtException`. `main()` compare filters out an ESM entry that `import`s CJS.
// HOST_EXPORT(Bun__VM__noteCommonJSEvaluation, c)
pub(crate) fn note_commonjs_evaluation(this: &VirtualMachine, specifier: JSValue) {
    if this.entry_point_result.evaluated_as_cjs.get() {
        return;
    }
    if is_main(this, specifier) {
        this.entry_point_result.evaluated_as_cjs.set(true);
        this.entry_point_result.is_running_as_cjs.set(true);
        this.emit_async_hooks_event(AsyncHooksEvent::EntryPointStart, JSValue::UNDEFINED);
    }
}

// HOST_EXPORT(Bun__VM__didEvaluateCommonJSModule, c)
pub(crate) fn did_evaluate_commonjs_module(
    this: &VirtualMachine,
    specifier: JSValue,
    threw: bool,
) -> bool {
    let is_entry_point =
        this.entry_point_result.is_running_as_cjs.get() && is_main(this, specifier);
    if is_entry_point {
        this.entry_point_result.is_running_as_cjs.set(false);
        this.emit_async_hooks_event(AsyncHooksEvent::EntryPointEnd, JSValue::from(threw));
    }
    is_entry_point
}

// HOST_EXPORT(Bun__VM__startEmittingAsyncHooksEvents, c)
pub(crate) fn start_emitting_async_hooks_events(this: &VirtualMachine) -> bool {
    this.emits_async_hooks_events.set(true);
    this.entry_point_result.is_running_as_cjs.get()
}

fn is_main(this: &VirtualMachine, specifier: JSValue) -> bool {
    // A failed conversion must never panic at an FFI boundary.
    this.main().is_some_and(|main| {
        bun_core::String::from_js(specifier, this.global()).is_ok_and(|specifier| {
            specifier.eql_utf8(main)
                || (crate::cli::node_options::is_node()
                    && specifier.eql(this.main_resolved_path.get()))
        })
    })
}

/// A handler gets what the CommonJS entry point threw ahead of the ticks and microtasks it queued, as in
/// Node. False: the file keeps its error, and the promise of the entry point rejects with it.
// HOST_EXPORT(Bun__VM__reportThrowOfCommonJSEntryPoint, c)
pub(crate) fn report_throw_of_commonjs_entry_point(
    this: &VirtualMachine,
    specifier: JSValue,
    exception: JSValue,
) -> bool {
    this.entry_point_result.is_running_as_cjs.get()
        && is_main(this, specifier)
        && report_throw_of_entry_point(this, exception)
}

// HOST_EXPORT(Bun__VM__reportThrowOfCompiledEntryPoint, c)
pub(crate) fn report_throw_of_entry_point(this: &VirtualMachine, exception: JSValue) -> bool {
    let global = this.global();
    // A worker without one stops here, ahead of them too, and so does `node`.
    if bun_jsc::virtual_machine::isBunTest.load(core::sync::atomic::Ordering::Relaxed)
        || (this.worker_ref().is_none()
            && !this.uncaught_exception_exits_like_node()
            && !this.has_uncaught_exception_handler(global, true))
    {
        return false;
    }
    if crate::cli::node_options::is_node() {
        let _ = this.uncaught_exception_of_entry_point(global, exception);
        return true;
    }
    let result = &this.entry_point_result;
    result.throw_being_reported.set(Some(exception));
    let handled = this.uncaught_exception_of_entry_point(global, exception);
    result.throw_being_reported.set(None);
    result.throw_was_handled.set(Some(handled));
    this.pending_internal_promise_reported_at
        .set(this.hot_reload_counter.get());
    false
}

/// The loader learns of the error behind the handler, which may require the entry point.
// HOST_EXPORT(Bun__VM__throwOfEntryPointBeingReported, c)
pub(crate) fn throw_of_entry_point_being_reported(
    this: &VirtualMachine,
    specifier: JSValue,
) -> JSValue {
    match this.entry_point_result.throw_being_reported.get() {
        Some(exception) if is_main(this, specifier) => exception,
        _ => JSValue::ZERO,
    }
}

/// `export fn Bun__closeChildIPC(global)` — defers the actual socket close to
/// the next tick on the event loop.
// HOST_EXPORT(Bun__closeChildIPC, c)
pub(crate) fn close_child_ipc(global: &JSGlobalObject) {
    let vm = global.bun_vm();
    if let Some(current_ipc) = crate::ipc_host::get_ipc_instance(vm) {
        current_ipc.data().disconnect();
    }
}

// ─── sql_jsc bridge — `bun_sql_jsc::jsc::SqlRuntimeHooks` vtable ─────────────
//
// `bun_sql_jsc` cannot name `RuntimeState` / `socket::ssl_config::ParsedTls`
// (this crate depends on it). Instead of Rust→Rust
// `extern "C"` re-decls (which let the two sides silently disagree on pointee
// layout), the low tier defines [`bun_sql_jsc::jsc::SqlRuntimeHooks`] and this
// crate registers a `&'static` instance from [`crate::jsc_hooks::
// `__BUN_SQL_RUNTIME_HOOKS`. Every fn-pointer signature is type-checked at the
// struct-literal below.

mod sql_hooks {
    use super::*;
    use bun_sql_jsc::jsc::SqlRuntimeHooks;

    fn ssl_config_from_js(
        global: &JSGlobalObject,
        value: JSValue,
    ) -> Option<Box<crate::socket::SSLConfig>> {
        use crate::socket::ssl_config::ParsedTls;
        let vm = global.bun_vm_ref();
        match ParsedTls::from_js(vm, global, value, false) {
            // `sslmode` already asked for TLS, so `tls: {}` is `tls: true`.
            Ok(parsed) => Some(Box::new(parsed.or_defaults(vm))),
            Err(bun_jsc::JsError::OutOfMemory) => {
                let _ = global.throw_out_of_memory();
                None
            }
            Err(_) => None,
        }
    }

    #[bun_core::define_linked(bun_sql_jsc)]
    static __BUN_SQL_RUNTIME_HOOKS: SqlRuntimeHooks = SqlRuntimeHooks {
        sql_rare: crate::jsc_hooks::sql_rare,
        ssl_config_from_js,
    };
}

// ─── entry-point promise reactions (used by `--print`) ───────────────────────

pub(crate) fn on_resolve_entry_point_result(cx: &mut JsScope<'_>, result: JsLocal<'_>) {
    let global = cx.global();
    let result = result.to_js();
    bun_jsc::ConsoleObject::message_with_type_and_level(
        bun_jsc::ConsoleObject::MessageType::Log,
        bun_jsc::ConsoleObject::MessageLevel::Log,
        global,
        &[result],
    );
    bun_core::Global::exit(u32::from(global.bun_vm().exit_handler.exit_code.get()));
}

pub(crate) fn on_reject_entry_point_result(cx: &mut JsScope<'_>, result: JsLocal<'_>) {
    let global = cx.global();
    let result = result.to_js();
    bun_jsc::ConsoleObject::message_with_type_and_level(
        bun_jsc::ConsoleObject::MessageType::Log,
        bun_jsc::ConsoleObject::MessageLevel::Log,
        global,
        &[result],
    );
    bun_core::Global::exit(u32::from(global.bun_vm().exit_handler.exit_code.get()));
}

// `Bun__Chrome__autoDetect` / `Bun__Chrome__ensure` — exported from
// `crate::webview::chrome_process` (mod webview is declared in lib.rs).
