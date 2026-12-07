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
unsafe extern "C" fn highway_index_of_any_char(
    text: *const u8,
    len: usize,
    chars: *const u8,
    chars_len: usize,
) -> usize {
    // SAFETY: the caller passes two slices, each as a pointer and a length.
    let (text, chars) = unsafe {
        (
            core::slice::from_raw_parts(text, len),
            core::slice::from_raw_parts(chars, chars_len),
        )
    };
    (text
        .iter()
        .position(|byte| chars.iter().any(|it| it == byte)))
    .unwrap_or(len)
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
unsafe extern "C" fn highway_index_of_untidy_slash(path: *const u8, len: usize) -> usize {
    // SAFETY: `bun_highway` passes a slice.
    let path = unsafe { core::slice::from_raw_parts(path, len) };
    let is_untidy = |at: &usize| {
        matches!(
            path[*at..],
            [b'/', b'/', ..]
                | [b'/', b'.']
                | [b'/', b'.', b'/', ..]
                | [b'/', b'.', b'.']
                | [b'/', b'.', b'.', b'/', ..]
        )
    };
    (0..len).find(is_untidy).unwrap_or(len)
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
        .map(|start| &haystack[start..])
        .find(|rest| rest.starts_with(needle))
        .map_or(core::ptr::null(), <[u8]>::as_ptr)
}
