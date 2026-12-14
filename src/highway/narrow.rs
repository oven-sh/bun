//! The searches of the same names, for code that searches a little now and then: 512-bit vectors lower the clock of a
//! Skylake or a Cascade Lake for most of a millisecond.
use crate::{found_at, scalar_only};

unsafe extern "C" {
    fn highway_narrow_index_of_char(haystack: *const u8, len: usize, needle: u8) -> usize;
    fn highway_narrow_last_index_of_char(haystack: *const u8, len: usize, needle: u8) -> usize;
    fn highway_narrow_index_of_not_char(haystack: *const u8, len: usize, value: u8) -> usize;
    fn highway_narrow_count_char(haystack: *const u8, len: usize, needle: u8) -> usize;
    fn highway_narrow_index_of_any_char(
        haystack: *const u8,
        len: usize,
        chars: *const u8,
        chars_len: usize,
    ) -> usize;
    fn highway_narrow_memmem(
        haystack: *const u8,
        len: usize,
        needle: *const u8,
        needle_len: usize,
    ) -> *const u8;
    fn highway_narrow_memrmem(
        haystack: *const u8,
        len: usize,
        needle: *const u8,
        needle_len: usize,
    ) -> usize;
}

macro_rules! searches_with_byte {
    ($($name:ident by $kernel:ident)*) => {$(
        #[inline(always)]
        pub fn $name(haystack: &[u8], byte: u8) -> Option<usize> {
            if scalar_only(haystack.len()) {
                return crate::$name(haystack, byte);
            }
            // SAFETY: a readable range.
            let result = unsafe { $kernel(haystack.as_ptr(), haystack.len(), byte) };
            let found = found_at(result, haystack.len());
            debug_assert_eq!(found, crate::$name(haystack, byte));
            found
        }
    )*};
}

searches_with_byte! {
    index_of_char by highway_narrow_index_of_char
    last_index_of_char by highway_narrow_last_index_of_char
    index_of_not_char by highway_narrow_index_of_not_char
}

#[inline(always)]
pub fn count_char(haystack: &[u8], needle: u8) -> usize {
    if scalar_only(haystack.len()) {
        return crate::count_char(haystack, needle);
    }
    // SAFETY: a readable range.
    let count = unsafe { highway_narrow_count_char(haystack.as_ptr(), haystack.len(), needle) };
    debug_assert_eq!(count, crate::count_char(haystack, needle));
    count
}

#[inline(always)]
pub fn index_of_any_char(haystack: &[u8], chars: &[u8]) -> Option<usize> {
    if chars.is_empty() || scalar_only(haystack.len()) {
        return crate::index_of_any_char(haystack, chars);
    }
    // SAFETY: two readable ranges.
    let result = unsafe {
        highway_narrow_index_of_any_char(
            haystack.as_ptr(),
            haystack.len(),
            chars.as_ptr(),
            chars.len(),
        )
    };
    let found = found_at(result, haystack.len());
    debug_assert_eq!(found, crate::index_of_any_char(haystack, chars));
    found
}

#[inline(always)]
pub fn memmem(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if cfg!(miri) || needle.is_empty() || haystack.len() < needle.len() {
        return crate::memmem(haystack, needle);
    }
    // SAFETY: two readable ranges.
    let result = unsafe {
        highway_narrow_memmem(
            haystack.as_ptr(),
            haystack.len(),
            needle.as_ptr(),
            needle.len(),
        )
    };
    let found = (!result.is_null()).then(|| result.addr() - haystack.as_ptr().addr());
    debug_assert_eq!(found, crate::memmem(haystack, needle));
    found
}

#[inline(always)]
pub fn memrmem(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if cfg!(miri) || needle.is_empty() || haystack.len() < needle.len() {
        return crate::memrmem(haystack, needle);
    }
    // SAFETY: two readable ranges.
    let result = unsafe {
        highway_narrow_memrmem(
            haystack.as_ptr(),
            haystack.len(),
            needle.as_ptr(),
            needle.len(),
        )
    };
    let found = (result != usize::MAX).then_some(result);
    debug_assert_eq!(found, crate::memrmem(haystack, needle));
    found
}
