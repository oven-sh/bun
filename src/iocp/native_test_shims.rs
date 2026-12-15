//! Symbols that the rest of Bun provides, for this crate's `cargo test` binary. It needs those that are left after LTO.

#[bun_core::define_linked(bun_core)]
fn __bun_crash_handler_dump_stack_trace(
    _first_address: Option<usize>,
    _limits: bun_core::DumpStackTraceOptions,
) {
}

#[bun_core::define_linked(bun_alloc)]
fn __bun_crash_handler_out_of_memory() -> ! {
    panic!("out of memory");
}

macro_rules! not_called_by_tests {
    ($($name:ident)*) => {
        $(
            #[unsafe(no_mangle)]
            extern "C" fn $name() -> ! {
                panic!(concat!(stringify!($name), " has no stand-in in native_test_shims.rs"));
            }
        )*
    };
}

not_called_by_tests! {
    highway_index_of_char
    highway_index_of_untidy_slash
    highway_last_index_of_slash
    simdutf__convert_utf16le_to_utf8_with_errors
    simdutf__convert_utf8_to_utf16le_with_errors
    simdutf__utf16_length_from_utf8
    simdutf__utf8_length_from_utf16le_with_replacement
    simdutf__validate_ascii
}

unsafe extern "C" {
    fn probe_of_the_cargo_test_annotations_on_windows() -> usize;
}

#[test]
fn probe_of_the_cargo_test_annotations_does_not_link() {
    // SAFETY: the symbol has no definition. The probe is of the error of the linker.
    assert_eq!(
        unsafe { probe_of_the_cargo_test_annotations_on_windows() },
        0
    );
}
