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

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_count_char(p: *const u8, len: usize, needle: u8) -> usize {
    // SAFETY: the caller passes a slice, as a pointer and a length.
    let haystack = unsafe { core::slice::from_raw_parts(p, len) };
    haystack.iter().filter(|&&c| c == needle).count()
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_byte_set_prefix_length(
    p: *const u8,
    len: usize,
    set: &bun_highway::ByteSet,
) -> usize {
    // SAFETY: the caller passes a slice, as a pointer and a length.
    let text = unsafe { core::slice::from_raw_parts(p, len) };
    text.iter().take_while(|&&c| set.contains(c)).count()
}

#[unsafe(no_mangle)]
extern "C" fn highway_classify_c(text: &[u8; 65], solid: &mut u64, goes_on: &mut u64) {
    (*solid, *goes_on) = bun_highway::scalar_classify_c(text);
}
