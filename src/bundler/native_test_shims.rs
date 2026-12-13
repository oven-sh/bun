//! Symbols that the rest of Bun provides to this crate and `bun_sema_standalone` does not stand in for, for this crate's
//! `cargo test` binary and for those that ask for `test_support`. Never compiled into the real build. Weak, so the real
//! definitions win wherever they are linked.

use core::ffi::{c_char, c_int, c_void};
use core::sync::atomic::AtomicI64;
use std::time::Duration;

macro_rules! not_called_by_tests {
    ($($name:ident)*) => {
        $(
            #[unsafe(no_mangle)]
            #[linkage = "weak"]
            extern "C" fn $name() -> ! {
                panic!(concat!(stringify!($name), " has no stand-in in native_test_shims.rs"));
            }
        )*
    };
}

not_called_by_tests! {
    __bun_resolver_parse_dependency
    __bun_resolver_init_package_manager
    __bun_macro_context_call
    __bun_macro_collect_vm_garbage
    __bun_jsc_wtf_string_hash
    __bun_jsc_host_builtins
    __bun_jsc_generate_internal_module_bytecode_from_source
    __bun_jsc_generate_internal_module_bytecode
    __bun_jsc_generate_cached_bytecode
    __bun_jsc_encoder_string_table_take
    __bun_jsc_encoder_string_table_slot
    __bun_jsc_encoder_string_table_new
    __bun_jsc_bytecode_link_encoder_new
    __bun_jsc_bytecode_link_encoder_finish
    __bun_jsc_bytecode_link_encoder_destroy
    __bun_jsc_bytecode_link_encoder_add_module
    __bun_jsc_bytecode_link_encoder_add_internal_module_from_source
    __bun_jsc_bytecode_link_encoder_add_internal_module
    __bun_dispatch__JsEventLoop__Jsc__tick
    __bun_dispatch__JsEventLoop__Jsc__js_poster
    __bun_dispatch__JsEventLoop__Jsc__auto_tick
    __bun_dispatch__DevServerHandle__Bake__track_resolution_failure
    __bun_dispatch__DevServerHandle__Bake__register_barrel_with_deferrals
    __bun_dispatch__DevServerHandle__Bake__register_barrel_export
    __bun_dispatch__DevServerHandle__Bake__put_or_overwrite_asset
    __bun_dispatch__DevServerHandle__Bake__log_for_resolution_failures
    __bun_dispatch__DevServerHandle__Bake__is_file_cached
    __bun_dispatch__DevServerHandle__Bake__handle_parse_task_failure
    __bun_dispatch__DevServerHandle__Bake__finalize_bundle
    __bun_dispatch__DevServerHandle__Bake__current_bundle_start_data
    __bun_dispatch__DevServerHandle__Bake__barrel_needed_exports
    __bun_dispatch__DevServerHandle__Bake__asset_hash
    URL__getFileURLString
    JSBundlerPlugin__hasOnBeforeParsePlugins
    JSBundlerPlugin__freezeFilters
    JSBundlerPlugin__callOnBeforeParsePlugins
    JSBundlerPlugin__anyMatches
    Bun__registerSignalsForForwarding
    Bun__unregisterSignalsForForwarding
    Bun__sendPendingSignalIfNecessary
    posix_spawn_bun
}

#[unsafe(no_mangle)]
#[linkage = "weak"]
static Bun__currentSyncPID: AtomicI64 = AtomicI64::new(0);

#[unsafe(no_mangle)]
#[linkage = "weak"]
extern "C" fn Bun__linux_trace_init() -> c_int {
    0
}

#[unsafe(no_mangle)]
#[linkage = "weak"]
extern "C" fn Bun__linux_trace_emit(_event_name: *const c_char, _duration_ns: i64) -> c_int {
    0
}

// `**` as the language defines it, where the C library answers 1 for a base of 1 or -1.
#[unsafe(no_mangle)]
#[linkage = "weak"]
extern "C" fn Bun__JSC__operationMathPow(base: f64, exponent: f64) -> f64 {
    if exponent.is_nan() || (base.abs() == 1.0 && exponent.is_infinite()) {
        return f64::NAN;
    }
    base.powf(exponent)
}

// No text is a URL here: whoever asks goes on as behind a text that does not parse.
#[unsafe(no_mangle)]
#[linkage = "weak"]
extern "C" fn URL__getHref(_text: &bun_core::String) -> bun_core::String {
    bun_core::String::DEAD
}

#[unsafe(no_mangle)]
#[linkage = "weak"]
extern "C" fn URL__getHrefJoin(
    _base: &bun_core::String,
    _relative: &bun_core::String,
) -> bun_core::String {
    bun_core::String::DEAD
}

const SIZE_OF_LOOP: usize = 64 * 1024;

#[unsafe(no_mangle)]
#[linkage = "weak"]
extern "C" fn uws_get_loop() -> *mut c_void {
    thread_local! {
        static LOOP: *mut c_void = Box::leak(vec![0u128; SIZE_OF_LOOP / 16].into_boxed_slice()).as_mut_ptr().cast();
    }
    LOOP.with(|event_loop| *event_loop)
}

#[unsafe(no_mangle)]
#[linkage = "weak"]
extern "C" fn us_wakeup_loop(_event_loop: *mut c_void) {}

#[unsafe(no_mangle)]
#[linkage = "weak"]
extern "C" fn us_loop_run_bun_tick(
    _event_loop: *mut c_void,
    _timeout: *const c_void,
    _now_ns: u64,
) {
    std::thread::sleep(Duration::from_millis(1));
}
