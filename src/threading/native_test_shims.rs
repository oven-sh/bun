//! Symbols that the rest of Bun provides, for this crate's `cargo test` binary.

#[unsafe(no_mangle)]
extern "C" fn mi_on_thread_idle() {}

#[unsafe(no_mangle)]
extern "C" fn mi_on_thread_idle_start() -> bool {
    false
}

#[unsafe(no_mangle)]
extern "C" fn mi_on_thread_idle_end() {}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_index_of_char(haystack: *const u8, len: usize, needle: u8) -> usize {
    // SAFETY: `bun_highway` passes a slice.
    let haystack = unsafe { core::slice::from_raw_parts(haystack, len) };
    haystack.iter().position(|&it| it == needle).unwrap_or(len)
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
unsafe extern "C" fn highway_last_index_of_slash(path: *const u8, len: usize) -> usize {
    // SAFETY: `bun_highway` passes a slice.
    let path = unsafe { core::slice::from_raw_parts(path, len) };
    (0..len).rfind(|&at| path[at] == b'/').unwrap_or(len)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_index_of_untidy_slash(path: *const u8, len: usize) -> usize {
    // SAFETY: `bun_highway` passes a slice.
    let path = unsafe { core::slice::from_raw_parts(path, len) };
    let is_untidy = |part: &[u8]| {
        matches!(
            part,
            [b'/', ..] | [b'.'] | [b'.', b'/', ..] | [b'.', b'.'] | [b'.', b'.', b'/', ..]
        )
    };
    (1..len)
        .find(|&at| path[at - 1] == b'/' && is_untidy(&path[at..]))
        .map_or(len, |at| at - 1)
}

#[bun_core::define_linked(bun_core)]
fn __bun_crash_handler_dump_stack_trace(
    _first_address: Option<usize>,
    _limits: bun_core::DumpStackTraceOptions,
) {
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
    WTF__numberOfProcessorCores
}
