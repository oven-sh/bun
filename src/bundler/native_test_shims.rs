//! Symbols that the rest of Bun provides to this crate and `bun_sema_standalone` does not stand in for, for this crate's
//! `cargo test` binary and for those that ask for `test_support`. Never compiled into the real build. Weak, so the real
//! definitions win wherever they are linked.

use core::ffi::{c_char, c_int, c_void};
use std::time::Duration;

macro_rules! not_called_by_tests {
    ($($name:ident $(@ $krate:ident)?)*) => {
        $(
            #[unsafe(export_name = concat!($(stringify!($krate), ".",)? stringify!($name)))]
            #[linkage = "weak"]
            extern "C" fn $name() -> ! {
                panic!(concat!(stringify!($name), " has no stand-in in native_test_shims.rs"));
            }
        )*
    };
}

not_called_by_tests! {
    __bun_resolver_parse_dependency @ bun_resolver
    __bun_resolver_init_package_manager @ bun_resolver
    __bun_runtime_engine_for_c @ bun_bundler
    __bun_macro_context_call @ bun_js_parser
    __bun_jsc_wtf_string_hash @ bun_bundler
    __bun_jsc_host_builtins @ bun_bundler
    __bun_jsc_generate_internal_module_bytecode_from_source @ bun_bundler
    __bun_jsc_generate_internal_module_bytecode @ bun_bundler
    __bun_jsc_generate_cached_bytecode @ bun_bundler
    __bun_jsc_encoder_string_table_take @ bun_bundler
    __bun_jsc_encoder_string_table_slot @ bun_bundler
    __bun_jsc_encoder_string_table_new @ bun_bundler
    __bun_jsc_bytecode_link_encoder_new @ bun_bundler
    __bun_jsc_bytecode_link_encoder_finish @ bun_bundler
    __bun_jsc_bytecode_link_encoder_destroy @ bun_bundler
    __bun_jsc_bytecode_link_encoder_add_module @ bun_bundler
    __bun_jsc_bytecode_link_encoder_add_internal_module_from_source @ bun_bundler
    __bun_jsc_bytecode_link_encoder_add_internal_module @ bun_bundler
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
    Yarr__RegularExpression__deinit
    highway_byte_set_prefix_length
    highway_classify_c
    highway_cpuid
    highway_length_ahead_of_triple
    highway_narrow_count_char
    highway_narrow_index_of_any_char
    highway_narrow_index_of_char
    highway_narrow_index_of_not_char
    highway_narrow_last_index_of_char
    highway_narrow_memmem
    highway_narrow_memrmem
}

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
extern "C" fn URL__getHref(_text: &bun_core::String, _exclude_fragment: bool) -> bun_core::String {
    bun_core::String::DEAD
}

#[unsafe(no_mangle)]
#[linkage = "weak"]
extern "C" fn URL__getHrefJoin(
    _base: &bun_core::String,
    _relative: &bun_core::String,
    _exclude_fragment: bool,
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
