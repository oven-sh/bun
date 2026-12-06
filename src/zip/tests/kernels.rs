//! In the place of Highway's and simdutf's, which are not linked.

use std::mem::MaybeUninit;
use std::slice;

pub(crate) fn crc32(bytes: &[u8]) -> u32 {
    !update(!0, bytes)
}

pub(crate) fn update(state: u32, bytes: &[u8]) -> u32 {
    static TABLE: [u32; 256] = {
        let (mut table, mut at) = ([0; 256], 0);
        while at < 256 * 8 {
            let value = match at % 8 {
                0 => at as u32 / 8,
                _ => table[at / 8],
            };
            table[at / 8] = (value >> 1) ^ (value % 2 * 0xEDB8_8320);
            at += 1;
        }
        table
    };
    bytes.iter().fold(state, |state, &byte| {
        TABLE[usize::from(state as u8 ^ byte)] ^ (state >> 8)
    })
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_crc32(state: u32, bytes: *const u8, len: usize) -> u64 {
    // SAFETY: the caller passes a slice.
    u64::from(update(state, unsafe { slice::from_raw_parts(bytes, len) }))
}

#[unsafe(no_mangle)]
extern "C" fn highway_copy_and_crc32(_: u32, _: *const u8, _: *mut u8, _: usize) -> u64 {
    unreachable!("for gzip");
}

#[unsafe(no_mangle)]
extern "C" fn highway_adler32(_: u32, _: *const u8, _: usize) -> u32 {
    unreachable!("for zlib");
}

#[unsafe(no_mangle)]
extern "C" fn highway_copy_and_adler32(_: u32, _: *const u8, _: *mut u8, _: usize) -> u32 {
    unreachable!("for zlib");
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_repeat(from: *const u8, to: *mut u8, period: usize, len: usize) {
    // SAFETY: both have `MATCH_SPAN` bytes.
    let (from, to) = unsafe {
        (
            from.cast::<[MaybeUninit<u8>; 32]>().read(),
            slice::from_raw_parts_mut(to.cast::<MaybeUninit<u8>>(), len),
        )
    };
    for (to, &from) in to.iter_mut().zip(from[..period].iter().cycle()) {
        *to = from;
    }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn simdutf__validate_utf8(text: *const u8, len: usize) -> bool {
    // SAFETY: the caller passes a slice.
    std::str::from_utf8(unsafe { slice::from_raw_parts(text, len) }).is_ok()
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_index_of_needs_escape_for_javascript_string(
    text: *const u8,
    len: usize,
    quote: u8,
) -> usize {
    // SAFETY: the caller passes a slice.
    let text = unsafe { slice::from_raw_parts(text, len) };
    let is_plain = |&&byte: &&u8| matches!(byte, b' '..=b'~') && byte != b'\\' && byte != quote;
    text.iter().take_while(is_plain).count()
}
