//! Stand-ins for the kernels that Bun's C++ provides.

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_index_of_char(p: *const u8, len: usize, needle: u8) -> usize {
    // SAFETY: the caller passes a slice, as a pointer and a length.
    let haystack = unsafe { core::slice::from_raw_parts(p, len) };
    haystack.iter().position(|&c| c == needle).unwrap_or(len)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_last_index_of_char(p: *const u8, len: usize, needle: u8) -> usize {
    // SAFETY: the caller passes a slice, as a pointer and a length.
    let haystack = unsafe { core::slice::from_raw_parts(p, len) };
    haystack.iter().rposition(|&c| c == needle).unwrap_or(len)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_memmem(
    haystack: *const u8,
    haystack_len: usize,
    needle: *const u8,
    needle_len: usize,
) -> *const u8 {
    // SAFETY: the caller passes two slices, each as a pointer and a length.
    unsafe { libc::memmem(haystack.cast(), haystack_len, needle.cast(), needle_len) }.cast()
}
