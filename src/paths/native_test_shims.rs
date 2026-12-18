//! Stand in for the C++ functions that paths and the conversion of text need, in the `cargo test` binaries of this crate and
//! of `bun_sys`, into which they are not linked.

use bun_core::strings;
use bun_simdutf_sys::simdutf::{SIMDUTFResult, Status};

const TOO_SHORT: Status = Status(2);
const SURROGATE: Status = Status(6);

unsafe fn slice_from_raw<'a, T>(units: *const T, len: usize) -> &'a [T] {
    // SAFETY: the callers of the stubs pass a slice as a pointer and a length.
    unsafe { core::slice::from_raw_parts(units, len) }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_index_of_untidy_slash(path: *const u8, len: usize) -> usize {
    // SAFETY: see `slice_from_raw`.
    let path = unsafe { slice_from_raw(path, len) };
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
unsafe extern "C" fn highway_last_index_of_slash(path: *const u8, len: usize) -> usize {
    // SAFETY: see `slice_from_raw`.
    strings::last_index_of_char(unsafe { slice_from_raw(path, len) }, b'/').unwrap_or(len)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_count_slashes(path: *const u8, len: usize) -> usize {
    // SAFETY: see `slice_from_raw`.
    strings::count_char(unsafe { slice_from_raw(path, len) }, b'/')
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_common_prefix_length(a: *const u8, b: *const u8, len: usize) -> usize {
    // SAFETY: see `slice_from_raw`.
    let (a, b) = unsafe { (slice_from_raw(a, len), slice_from_raw(b, len)) };
    (0..len).find(|&at| a[at] != b[at]).unwrap_or(len)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_memmem16(h: *const u16, n: usize, nd: *const u16, k: usize) -> usize {
    // SAFETY: see `slice_from_raw`.
    let (h, nd) = unsafe { (slice_from_raw(h, n), slice_from_raw(nd, k)) };
    (0..n)
        .find(|&at| h[at..].starts_with(nd))
        .unwrap_or(usize::MAX)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn simdutf__utf8_length_from_utf16le(units: *const u16, len: usize) -> usize {
    // SAFETY: see `slice_from_raw`.
    unsafe { slice_from_raw(units, len) }
        .iter()
        .map(|unit| match unit {
            0..0x80 => 1,
            // Two of them are a pair, of four bytes.
            0x80..0x800 | 0xD800..0xE000 => 2,
            _ => 3,
        })
        .sum()
}

#[unsafe(no_mangle)]
unsafe extern "C" fn simdutf__utf8_length_from_utf16le_with_replacement(
    units: *const u16,
    len: usize,
) -> usize {
    // SAFETY: see `slice_from_raw`.
    char::decode_utf16(unsafe { slice_from_raw(units, len) }.iter().copied())
        .map(|c| c.map_or(3, char::len_utf8))
        .sum()
}

#[unsafe(no_mangle)]
unsafe extern "C" fn simdutf__convert_utf16le_to_utf8_with_errors(
    units: *const u16,
    len: usize,
    out: *mut u8,
) -> SIMDUTFResult {
    let mut count = 0;
    // SAFETY: see `slice_from_raw`.
    for c in char::decode_utf16(unsafe { slice_from_raw(units, len) }.iter().copied()) {
        let Ok(c) = c else {
            return SIMDUTFResult {
                status: SURROGATE,
                count,
            };
        };
        for byte in c.encode_utf8(&mut [0; 4]).bytes() {
            // SAFETY: the caller reserved the space, which Miri checks here.
            unsafe { out.add(count).write(byte) };
            count += 1;
        }
    }
    SIMDUTFResult {
        status: Status::SUCCESS,
        count,
    }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_index_of_char(
    haystack: *const u8,
    haystack_len: usize,
    needle: u8,
) -> usize {
    // SAFETY: see `slice_from_raw`.
    let haystack = unsafe { slice_from_raw(haystack, haystack_len) };
    haystack
        .iter()
        .position(|&b| b == needle)
        .unwrap_or(haystack_len)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_index_of_any_char(
    text: *const u8,
    text_len: usize,
    chars: *const u8,
    chars_len: usize,
) -> usize {
    // SAFETY: see `slice_from_raw`.
    let (text, chars) = unsafe {
        (
            slice_from_raw(text, text_len),
            slice_from_raw(chars, chars_len),
        )
    };
    text.iter()
        .position(|b| chars.contains(b))
        .unwrap_or(text_len)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_last_index_of_char(h: *const u8, n: usize, c: u8) -> usize {
    // SAFETY: see `slice_from_raw`.
    let h = unsafe { slice_from_raw(h, n) };
    h.iter().rposition(|&b| b == c).unwrap_or(n)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_count_char(h: *const u8, n: usize, c: u8) -> usize {
    // SAFETY: see `slice_from_raw`.
    let h = unsafe { slice_from_raw(h, n) };
    h.iter().filter(|&&b| b == c).count()
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_memrmem16(h: *const u16, n: usize, nd: *const u16, k: usize) -> usize {
    // SAFETY: see `slice_from_raw`.
    let (h, nd) = unsafe { (slice_from_raw(h, n), slice_from_raw(nd, k)) };
    let last = n
        .checked_sub(k)
        .and_then(|end| (0..=end).rev().find(|&i| h[i..i + k] == *nd));
    last.unwrap_or(usize::MAX)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn simdutf__convert_utf8_to_utf16le_with_errors(
    buf: *const u8,
    len: usize,
    utf16_output: *mut u16,
) -> SIMDUTFResult {
    // SAFETY: see `slice_from_raw`.
    let input = unsafe { slice_from_raw(buf, len) };
    let mut written = 0usize;
    let mut i = 0usize;
    while i < len {
        let b = input[i];
        let cont = |off: usize| i + off < len && input[i + off] & 0xC0 == 0x80;
        let (cp, adv): (u32, usize) = if b < 0x80 {
            (b as u32, 1)
        } else if (0xC2..0xE0).contains(&b) && cont(1) {
            (
                (u32::from(b & 0x1F) << 6) | u32::from(input[i + 1] & 0x3F),
                2,
            )
        } else if (0xE0..0xF0).contains(&b) && cont(1) && cont(2) {
            let cp = (u32::from(b & 0x0F) << 12)
                | (u32::from(input[i + 1] & 0x3F) << 6)
                | u32::from(input[i + 2] & 0x3F);
            if (0xD800..=0xDFFF).contains(&cp) {
                return SIMDUTFResult {
                    status: SURROGATE,
                    count: i,
                };
            }
            (cp, 3)
        } else if (0xF0..0xF5).contains(&b) && cont(1) && cont(2) && cont(3) {
            (
                (u32::from(b & 0x07) << 18)
                    | (u32::from(input[i + 1] & 0x3F) << 12)
                    | (u32::from(input[i + 2] & 0x3F) << 6)
                    | u32::from(input[i + 3] & 0x3F),
                4,
            )
        } else {
            return SIMDUTFResult {
                status: TOO_SHORT,
                count: i,
            };
        };
        // SAFETY: the caller reserved the space, which Miri checks here.
        unsafe {
            if cp <= 0xFFFF {
                utf16_output.add(written).write(cp as u16);
                written += 1;
            } else {
                let v = cp - 0x10000;
                utf16_output.add(written).write(0xD800 + (v >> 10) as u16);
                utf16_output
                    .add(written + 1)
                    .write(0xDC00 + (v & 0x3FF) as u16);
                written += 2;
            }
        }
        i += adv;
    }
    SIMDUTFResult {
        status: Status::SUCCESS,
        count: written,
    }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn simdutf__utf16_length_from_utf8(input: *const u8, length: usize) -> usize {
    // SAFETY: see `slice_from_raw`.
    let input = unsafe { slice_from_raw(input, length) };
    input
        .iter()
        .map(|&b| {
            if b & 0xC0 == 0x80 {
                0
            } else if b >= 0xF0 {
                2
            } else {
                1
            }
        })
        .sum()
}

#[unsafe(no_mangle)]
unsafe extern "C" fn simdutf__validate_ascii(buf: *const u8, len: usize) -> bool {
    // SAFETY: see `slice_from_raw`.
    unsafe { slice_from_raw(buf, len) }.is_ascii()
}
