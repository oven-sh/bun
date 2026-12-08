//! Symbols that the rest of Bun provides, for this crate's `cargo test` binary.

#[bun_core::define_linked(bun_core)]
fn __bun_crash_handler_dump_stack_trace(
    _first_address: Option<usize>,
    _limits: bun_core::DumpStackTraceOptions,
) {
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_index_of_char(haystack: *const u8, len: usize, needle: u8) -> usize {
    // SAFETY: `bun_highway` passes a slice.
    let haystack = unsafe { core::slice::from_raw_parts(haystack, len) };
    haystack.iter().position(|&it| it == needle).unwrap_or(len)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_last_index_of_char(
    haystack: *const u8,
    len: usize,
    needle: u8,
) -> usize {
    // SAFETY: `bun_highway` passes a slice.
    let haystack = unsafe { core::slice::from_raw_parts(haystack, len) };
    haystack.iter().rposition(|&it| it == needle).unwrap_or(len)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_memmem(
    haystack: *const u8,
    len: usize,
    needle: *const u8,
    needle_len: usize,
) -> *const u8 {
    // SAFETY: `bun_highway` passes two slices.
    let (haystack, needle) = unsafe {
        (
            core::slice::from_raw_parts(haystack, len),
            core::slice::from_raw_parts(needle, needle_len),
        )
    };
    (0..len)
        .find(|&start| haystack[start..].starts_with(needle))
        .map_or(core::ptr::null(), |start| haystack[start..].as_ptr())
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_memrmem16(
    haystack: *const u16,
    len: usize,
    needle: *const u16,
    needle_len: usize,
) -> usize {
    // SAFETY: `bun_highway` passes two slices.
    let (haystack, needle) = unsafe {
        (
            core::slice::from_raw_parts(haystack, len),
            core::slice::from_raw_parts(needle, needle_len),
        )
    };
    (0..len)
        .rfind(|&start| haystack[start..].starts_with(needle))
        .unwrap_or(usize::MAX)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_last_index_of_slash(path: *const u8, len: usize) -> usize {
    // SAFETY: `bun_highway` passes a slice.
    unsafe { highway_last_index_of_char(path, len, b'/') }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_index_of_any_char(
    haystack: *const u8,
    len: usize,
    needles: *const u8,
    needles_len: usize,
) -> usize {
    // SAFETY: `bun_highway` passes two slices.
    let (haystack, needles) = unsafe {
        (
            core::slice::from_raw_parts(haystack, len),
            core::slice::from_raw_parts(needles, needles_len),
        )
    };
    (haystack.iter().position(|it| needles.contains(it))).unwrap_or(len)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_memmem(
    haystack: *const u8,
    len: usize,
    needle: *const u8,
    needle_len: usize,
) -> *const u8 {
    // SAFETY: `bun_highway` passes two slices.
    let (haystack, needle) = unsafe {
        (
            core::slice::from_raw_parts(haystack, len),
            core::slice::from_raw_parts(needle, needle_len),
        )
    };
    (0..len)
        .find(|&start| haystack[start..].starts_with(needle))
        .map_or(core::ptr::null(), |start| haystack[start..].as_ptr())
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
    simdutf__convert_utf16le_to_utf8_with_errors
    simdutf__utf8_length_from_utf16le_with_replacement
}
