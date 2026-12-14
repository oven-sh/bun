// Direct `extern "C"` re-exports of the Google Highway SIMD C++ helpers.
// Per crate map: `bun.highway.*` → `bun_highway::*` (same C++ backing).
#![feature(allocator_ext, core_io_borrowed_buf, fn_align, hint_prefetch)]

pub mod brotli;
pub mod brotli_decoder;
pub mod brotli_quick;
pub mod checksums;
pub mod deflate;
pub mod inflate;
pub mod narrow;
pub mod unzstd;
pub mod webp;
pub mod zlib;
pub mod zstd;
pub mod zstd_ladder;
pub mod zstd_stages;

use std::io::BorrowedCursor;

unsafe extern "C" {
    fn highway_index_of_char(haystack: *const u8, haystack_len: usize, needle: u8) -> usize;

    fn highway_last_index_of_char(haystack: *const u8, haystack_len: usize, needle: u8) -> usize;

    fn highway_index_of_not_char(haystack: *const u8, haystack_len: usize, value: u8) -> usize;

    fn highway_count_char(haystack: *const u8, haystack_len: usize, needle: u8) -> usize;

    fn highway_line_starts(text: *const u8, text_len: usize, out: *mut u32) -> usize;

    fn highway_pack_words(
        words: *const u32,
        groups: usize,
        controls: *mut u8,
        data: *mut u8,
    ) -> usize;

    fn highway_unpack_words(
        controls: *const u8,
        groups: usize,
        data: *const u8,
        data_len: usize,
        words: *mut u32,
        used: *mut usize,
    ) -> usize;

    #[cfg(not(miri))]
    fn highway_memmem(
        haystack: *const u8,
        haystack_len: usize,
        needle: *const u8,
        needle_len: usize,
    ) -> *const u8;

    // These three return `usize::MAX` for not-found (the empty needle matches at
    // 0 / `haystack_len` respectively).
    #[cfg(not(miri))]
    fn highway_memrmem(
        haystack: *const u8,
        haystack_len: usize,
        needle: *const u8,
        needle_len: usize,
    ) -> usize;

    #[cfg(not(miri))]
    fn highway_memmem16(
        haystack: *const u16,
        haystack_len: usize,
        needle: *const u16,
        needle_len: usize,
    ) -> usize;

    #[cfg(not(miri))]
    fn highway_memrmem16(
        haystack: *const u16,
        haystack_len: usize,
        needle: *const u16,
        needle_len: usize,
    ) -> usize;

    fn highway_index_of_interesting_character_in_string_literal(
        text: *const u8,
        text_len: usize,
        quote: u8,
    ) -> usize;

    fn highway_index_of_interesting_character_in_multiline_comment(
        text: *const u8,
        text_len: usize,
    ) -> usize;

    fn highway_scanner_run_stops(text: *const u8, text_len: usize, out: *mut u8, plane_len: usize);

    fn highway_byte_bits(text: *const u8, text_len: usize, byte: u8, out: *mut u64);

    fn highway_odd_blocks(text: *const u8, text_len: usize, out: *mut u64);

    fn highway_index_of_newline_or_non_ascii(haystack: *const u8, haystack_len: usize) -> usize;

    fn highway_index_of_newline_or_non_ascii_or_hash_or_at(
        haystack: *const u8,
        haystack_len: usize,
    ) -> usize;

    fn highway_index_of_space_or_newline_or_non_ascii(
        haystack: *const u8,
        haystack_len: usize,
    ) -> usize;

    fn highway_contains_newline_or_non_ascii_or_quote(text: *const u8, text_len: usize) -> bool;

    fn highway_index_of_needs_escape_for_javascript_string(
        text: *const u8,
        text_len: usize,
        quote_char: u8,
    ) -> usize;

    fn highway_index_of_any_char(
        text: *const u8,
        text_len: usize,
        chars: *const u8,
        chars_len: usize,
    ) -> usize;

    fn highway_last_index_of_any_char(
        text: *const u8,
        text_len: usize,
        chars: *const u8,
        chars_len: usize,
    ) -> usize;

    fn highway_index_of_untidy_slash(path: *const u8, len: usize) -> usize;

    fn highway_index_of_untidy_slash_or_non_ascii(path: *const u8, len: usize) -> usize;

    fn highway_last_index_of_slash(path: *const u8, len: usize) -> usize;

    fn highway_last_index_of_slash_or_dot(path: *const u8, len: usize) -> usize;

    fn highway_common_prefix_length(a: *const u8, b: *const u8, len: usize) -> usize;

    fn highway_count_slashes(path: *const u8, len: usize) -> usize;

    fn highway_fill_with_skip_mask(
        mask: *const u8,
        mask_len: usize,
        output: *mut u8,
        input: *const u8,
        length: usize,
        skip_mask: bool,
    );

    fn highway_copy_u16_to_u8(input: *const u16, count: usize, output: *mut u8);

    fn highway_copy_ascii_prefix(src: *const u8, len: usize, dst: *mut u8) -> usize;

    fn highway_index_of_first_ascii_upper(input: *const u8, len: usize) -> usize;

    fn highway_index_of_first_ascii_upper16(input: *const u16, len: usize) -> usize;

    fn highway_lower_ascii(src: *const u8, len: usize, dst: *mut u8);

    fn highway_lower_ascii16(src: *const u16, len: usize, dst: *mut u16);

    fn highway_encode_hex_lower(input: *const u8, len: usize, output: *mut u8);

    fn highway_decode_hex8(input: *const u8, output: *mut u8, out_len: usize) -> usize;

    fn highway_decode_hex16(input: *const u16, output: *mut u8, out_len: usize) -> usize;

    fn highway_xxhash3_64(input: *const u8, len: usize, seed: u64) -> u64;

    fn highway_xxhash32(input: *const u8, len: usize, seed: u32) -> u32;

    fn highway_xxhash64(input: *const u8, len: usize, seed: u64) -> u64;

    safe fn highway_xxhash64_reset(state: &mut XxHash64State, seed: u64);
    fn highway_xxhash64_update(state: &mut XxHash64State, input: *const u8, len: usize);
    safe fn highway_xxhash64_digest(state: &XxHash64State) -> u64;

    fn highway_parse_mappings(
        bytes: *const u8,
        len: usize,
        out_generated: *mut i32,
        out_original: *mut i32,
        out_src_idx: *mut i32,
        out_name_idx: *mut i32,
        cap: usize,
        sources_count: i32,
        state: *mut i32,
        err_at: *mut usize,
    ) -> usize;

    fn highway_count_mapping_delims(bytes: *const u8, len: usize) -> usize;

    fn highway_json_index_chunk(
        input: *const u8,
        len: usize,
        base_offset: usize,
        out_indices: *mut u32,
        out_dirty: *mut u64,
        inout_state: *mut u64,
        out_flags: *mut u32,
    ) -> usize;

    fn highway_xml_index_chunk(
        input: *const u8,
        len: usize,
        base_offset: usize,
        out_indices: *mut u32,
        inout_state: *mut u64,
    ) -> usize;

    fn highway_xml_index16_chunk(
        input: *const u16,
        len: usize,
        base_offset: usize,
        out_indices: *mut u32,
        inout_state: *mut u64,
    ) -> usize;

    fn highway_byte_set_prefix_length(text: *const u8, len: usize, set: &ByteSet) -> usize;

    fn highway_length_ahead_of_triple(text: *const u8, len: usize, triples: &Triples) -> usize;

    safe fn highway_classify_c(text: &[u8; 65], solid: &mut u64, goes_on: &mut u64);

    #[cfg(target_arch = "x86_64")]
    safe fn highway_cpuid(leaf: u32, registers: &mut [u32; 4]);

    fn highway_png_unfilter(
        filter_type: u8,
        bpp: usize,
        row: *mut u8,
        above: *const u8,
        len: usize,
    );

    fn highway_png_filter_rgba(
        row: *const u8,
        above: *const u8,
        len: usize,
        sub: *mut u8,
        up: *mut u8,
        average: *mut u8,
        paeth: *mut u8,
        sums: *mut u64,
    );

    fn highway_jpeg_inverse_transform(
        blocks: *const JpegBlock,
        count: usize,
        quant: *const JpegBlock,
        size: usize,
        out: *mut u8,
        stride: usize,
    );

    fn highway_jpeg_ycc_to_rgba(
        y: *const u8,
        cb: *const u8,
        cr: *const u8,
        width: usize,
        out: *mut u8,
    );

    fn highway_jpeg_ycc422_to_rgba(
        y: *const u8,
        cb: *const u8,
        cr: *const u8,
        width: usize,
        out: *mut u8,
    );

    fn highway_jpeg_ycc420_to_rgba(
        y: *const u8,
        cb_near: *const u8,
        cb_far: *const u8,
        cr_near: *const u8,
        cr_far: *const u8,
        width: usize,
        out: *mut u8,
    );

    fn highway_jpeg_rgba_to_ycc420(
        rgba: *const u8,
        rgba_stride: usize,
        width: usize,
        row_pairs: usize,
        y: *mut u8,
        cb: *mut u8,
        cr: *mut u8,
        chroma_stride: usize,
    );

    fn highway_jpeg_forward_transform(
        samples: *const u8,
        stride: usize,
        count: usize,
        divisors: *const JpegBlock,
        blocks: *mut JpegBlock,
        masks: *mut u64,
        bit_planes: bool,
    );
}

// NOTE: every public wrapper below is `#[inline(always)]`. They are thin
// ptr/len shims around the `extern "C"` highway_* dispatch stubs (plus, for the
// single-byte scans, a <16-byte scalar prologue — see `SCALAR_CUTOFF`); inlining
// them puts the FFI call directly at the hot lexer/printer call site so that
// (a) the Rust-side frame disappears unconditionally, and (b) cross-language
// LTO (release builds with `lto`) can fold the C dispatch shim
// straight into the caller. Without this the profile shows the C shim as a
// distinct hot leaf (e.g. `highway_index_of_newline_or_non_ascii` self-samples
// in lint/create-vue benches).

/// Below the narrowest vector the kernels dispatch to (16 lanes: NEON, SSE4)
/// they do at most one (masked) vector op or just their scalar tail, so for
/// haystacks this short the FFI hop plus the dispatch-table call dominates —
/// do those bytes inline. Also keeps cold call sites from dragging an FFI
/// call into a caller's hot loop (see `pop_last_segment_t` in node/path.rs).
const SCALAR_CUTOFF: usize = 16;

/// Miri cannot call foreign functions, and the workspace denies std's search
/// methods everywhere else, so under Miri (`bun run rust:miri`) the search
/// wrappers below take their scalar path at every length. Kernels with no
/// scalar form here (hashing, hex, sourcemaps, lexer scans) stay FFI-only:
/// reaching one from a Miri-tested crate is a loud, immediate error.
#[inline(always)]
fn scalar_only(len: usize) -> bool {
    cfg!(miri) || len < SCALAR_CUTOFF
}

/// Scalar substring search for Miri. Callers have already handled the empty
/// needle and `haystack.len() < needle.len()`.
#[cfg(miri)]
fn scalar_memmem<T: Eq>(haystack: &[T], needle: &[T]) -> Option<usize> {
    (0..=haystack.len() - needle.len()).find(|&i| haystack[i..i + needle.len()] == *needle)
}

/// Reverse [`scalar_memmem`]: start index of the last occurrence.
#[cfg(miri)]
fn scalar_memrmem<T: Eq>(haystack: &[T], needle: &[T]) -> Option<usize> {
    (0..=haystack.len() - needle.len())
        .rev()
        .find(|&i| haystack[i..i + needle.len()] == *needle)
}

/// The single-byte kernels return `haystack_len` for "not found".
#[inline(always)]
fn found_at(result: usize, haystack_len: usize) -> Option<usize> {
    if result == haystack_len {
        None
    } else {
        Some(result)
    }
}

/// The `mem*mem*` kernels return `usize::MAX` for "not found".
#[cfg(not(miri))]
#[inline(always)]
fn match_at(result: usize) -> Option<usize> {
    if result == usize::MAX {
        None
    } else {
        Some(result)
    }
}

#[inline(always)]
pub fn index_of_char(haystack: &[u8], needle: u8) -> Option<usize> {
    if scalar_only(haystack.len()) {
        return haystack.iter().position(|&b| b == needle);
    }
    let found = index_of_char_shared(haystack, needle);
    debug_assert!(found.is_none_or(|i| haystack[i] == needle));
    found
}

/// [`index_of_char`] of bytes that another thread may be writing. The byte found can have changed by the time this returns.
#[inline(always)]
pub fn index_of_char_shared(haystack: &[u8], needle: u8) -> Option<usize> {
    // SAFETY: haystack.ptr/len are a valid readable range.
    let result = unsafe { highway_index_of_char(haystack.as_ptr(), haystack.len(), needle) };
    found_at(result, haystack.len())
}

#[inline(always)]
pub fn last_index_of_char(haystack: &[u8], needle: u8) -> Option<usize> {
    if scalar_only(haystack.len()) {
        return haystack.iter().rposition(|&b| b == needle);
    }
    // SAFETY: haystack.ptr/len are a valid readable range.
    let result = unsafe { highway_last_index_of_char(haystack.as_ptr(), haystack.len(), needle) };
    let found = found_at(result, haystack.len());
    debug_assert!(found.is_none_or(|i| haystack[i] == needle));
    found
}

/// Index of the first byte that is not `value` (i.e. the length of the leading
/// run of `value`), or `None` if every byte is `value`.
#[inline(always)]
pub fn index_of_not_char(haystack: &[u8], value: u8) -> Option<usize> {
    if scalar_only(haystack.len()) {
        return haystack.iter().position(|&b| b != value);
    }
    // SAFETY: haystack.ptr/len are a valid readable range.
    let result = unsafe { highway_index_of_not_char(haystack.as_ptr(), haystack.len(), value) };
    let found = found_at(result, haystack.len());
    debug_assert!(found.is_none_or(|i| haystack[i] != value));
    found
}

#[inline(always)]
pub fn count_char(haystack: &[u8], needle: u8) -> usize {
    if scalar_only(haystack.len()) {
        return haystack.iter().filter(|&&b| b == needle).count();
    }
    // SAFETY: haystack.ptr/len are a valid readable range.
    unsafe { highway_count_char(haystack.as_ptr(), haystack.len(), needle) }
}

/// Where the lines of `text` start when only `\n` ends a line: 0, then the offset of the byte after
/// each `\n`.
pub fn line_starts(text: &[u8]) -> Vec<u32> {
    assert!(u32::try_from(text.len()).is_ok());
    let count = count_char(text, b'\n');
    let mut starts = Vec::with_capacity(1 + count);
    starts.push(0);
    if scalar_only(text.len()) {
        let newlines = text.iter().enumerate().filter(|it| *it.1 == b'\n');
        starts.extend(newlines.map(|it| it.0 as u32 + 1));
        return starts;
    }
    let spare = starts.spare_capacity_mut();
    // SAFETY: `text` is readable, and the kernel writes one offset per `\n`: `spare` has room for `count`.
    let written =
        unsafe { highway_line_starts(text.as_ptr(), text.len(), spare.as_mut_ptr().cast::<u32>()) };
    assert_eq!(written, count);
    // SAFETY: the kernel has written that many after the first.
    unsafe { starts.set_len(1 + written) };
    starts
}

/// Packs groups of four words. The sign of each is folded into its lowest bit, then it's written in 0, 1, 2 or 4 bytes
/// to `data`. The control byte of a group has two bits for each of its words. Returns the number of bytes used in `data`.
#[inline(always)]
pub fn pack_words(words: &[[u32; 4]], controls: &mut [u8], data: &mut [u8]) -> usize {
    assert!(controls.len() == words.len() && data.len() >= 16 * words.len());
    // SAFETY: the kernel writes a control byte and at most 16 bytes for each group.
    unsafe {
        highway_pack_words(
            words.as_ptr().cast(),
            words.len(),
            controls.as_mut_ptr(),
            data.as_mut_ptr(),
        )
    }
}

/// Unpacks groups that `pack_words` packed, from the first on, as long as `data` has 16 more bytes. Returns how many it
/// wrote to `words`, and the number of their bytes.
#[inline(always)]
pub fn unpack_words(
    controls: &[u8],
    data: &[u8],
    words: &mut [[core::mem::MaybeUninit<u32>; 4]],
) -> (usize, usize) {
    assert!(words.len() == controls.len());
    let mut used = 0;
    // SAFETY: the kernel reads no byte past the end of `data`, and writes at most one group for each control byte.
    let groups = unsafe {
        highway_unpack_words(
            controls.as_ptr(),
            controls.len(),
            data.as_ptr(),
            data.len(),
            words.as_mut_ptr().cast(),
            &raw mut used,
        )
    };
    (groups, used)
}

#[inline(always)]
pub fn memmem(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() {
        return Some(0);
    }
    if haystack.len() < needle.len() {
        return None;
    }
    #[cfg(miri)]
    {
        scalar_memmem(haystack, needle)
    }
    #[cfg(not(miri))]
    {
        // SAFETY: both (ptr,len) pairs are valid readable ranges.
        let p = unsafe {
            highway_memmem(
                haystack.as_ptr(),
                haystack.len(),
                needle.as_ptr(),
                needle.len(),
            )
        };
        if p.is_null() {
            None
        } else {
            // highway_memmem returns a pointer within `haystack` on success.
            Some(p.addr() - haystack.as_ptr().addr())
        }
    }
}

/// Start index of the last occurrence of `needle` in `haystack`. An empty
/// needle matches at `haystack.len()`.
#[inline(always)]
pub fn memrmem(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() {
        return Some(haystack.len());
    }
    if haystack.len() < needle.len() {
        return None;
    }
    #[cfg(miri)]
    {
        scalar_memrmem(haystack, needle)
    }
    #[cfg(not(miri))]
    {
        // SAFETY: both (ptr,len) pairs are valid readable ranges.
        let result = unsafe {
            highway_memrmem(
                haystack.as_ptr(),
                haystack.len(),
                needle.as_ptr(),
                needle.len(),
            )
        };
        let found = match_at(result);
        debug_assert!(found.is_none_or(|i| haystack[i..].starts_with(needle)));
        found
    }
}

#[inline(always)]
pub fn memmem16(haystack: &[u16], needle: &[u16]) -> Option<usize> {
    if needle.is_empty() {
        return Some(0);
    }
    if haystack.len() < needle.len() {
        return None;
    }
    #[cfg(miri)]
    {
        scalar_memmem(haystack, needle)
    }
    #[cfg(not(miri))]
    {
        // SAFETY: both (ptr,len) pairs are valid readable ranges (`&[u16]` is 2-byte aligned).
        let result = unsafe {
            highway_memmem16(
                haystack.as_ptr(),
                haystack.len(),
                needle.as_ptr(),
                needle.len(),
            )
        };
        let found = match_at(result);
        debug_assert!(found.is_none_or(|i| haystack[i..].starts_with(needle)));
        found
    }
}

/// Start index of the last occurrence of `needle`. An empty needle matches at
/// `haystack.len()`.
#[inline(always)]
pub fn memrmem16(haystack: &[u16], needle: &[u16]) -> Option<usize> {
    if needle.is_empty() {
        return Some(haystack.len());
    }
    if haystack.len() < needle.len() {
        return None;
    }
    #[cfg(miri)]
    {
        scalar_memrmem(haystack, needle)
    }
    #[cfg(not(miri))]
    {
        // SAFETY: both (ptr,len) pairs are valid readable ranges (`&[u16]` is 2-byte aligned).
        let result = unsafe {
            highway_memrmem16(
                haystack.as_ptr(),
                haystack.len(),
                needle.as_ptr(),
                needle.len(),
            )
        };
        let found = match_at(result);
        debug_assert!(found.is_none_or(|i| haystack[i..].starts_with(needle)));
        found
    }
}

#[inline(always)]
pub fn index_of_interesting_character_in_string_literal(
    slice: &[u8],
    quote_type: u8,
) -> Option<usize> {
    if slice.is_empty() {
        return None;
    }

    // SAFETY: slice.ptr/len are a valid readable range.
    let result = unsafe {
        highway_index_of_interesting_character_in_string_literal(
            slice.as_ptr(),
            slice.len(),
            quote_type,
        )
    };

    if result == slice.len() {
        return None;
    }

    Some(result)
}

/// Useful for scanning the body of `/* ... */` block comments.
/// Scans for:
/// - `*` (potential `*/` terminator)
/// - `\n`, `\r`
/// - Non-ASCII characters (so the caller decodes U+2028/U+2029 and other
///   multi-byte sequences one code point at a time)
#[inline(always)]
pub fn index_of_interesting_character_in_multiline_comment(slice: &[u8]) -> Option<usize> {
    if slice.is_empty() {
        return None;
    }

    // SAFETY: slice.ptr/len are a valid readable range.
    let result = unsafe {
        highway_index_of_interesting_character_in_multiline_comment(slice.as_ptr(), slice.len())
    };

    if result == slice.len() {
        return None;
    }

    if cfg!(debug_assertions) {
        let haystack_char = slice[result];
        if !(haystack_char > 127
            || haystack_char == b'*'
            || haystack_char == b'\r'
            || haystack_char == b'\n')
        {
            panic!("Invalid character found in indexOfInterestingCharacterInMultilineComment");
        }
    }

    Some(result)
}

/// Of the 64 bytes of C that follow the first: those that are not white space, and those that go on with the token of the byte ahead of them.
#[inline(always)]
pub fn classify_c(text: &[u8; 65]) -> (u64, u64) {
    let (mut solid, mut goes_on) = (0, 0);
    highway_classify_c(text, &mut solid, &mut goes_on);
    debug_assert_eq!((solid, goes_on), scalar_classify_c(text));
    (solid, goes_on)
}

/// EAX, EBX, ECX and EDX, or zeros if the processor does not have that leaf.
#[cfg(target_arch = "x86_64")]
pub fn cpuid(leaf: u32) -> [u32; 4] {
    let mut registers = [0; 4];
    highway_cpuid(leaf, &mut registers);
    registers
}

pub fn scalar_classify_c(text: &[u8; 65]) -> (u64, u64) {
    let is_word = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$' | 127..);
    let (mut solid, mut goes_on) = (0, 0);
    for (i, &[ahead, byte]) in text.array_windows().enumerate() {
        let may_be_doubled = |byte| b"&+-./<=>|".contains(&byte);
        let is_operator = may_be_doubled(ahead) || b"!%*^".contains(&ahead);
        let is_second = (byte == b'=' && (is_operator || i == 0))
            || (byte == ahead && may_be_doubled(byte))
            || matches!(&[ahead, byte], b"->" | b"/*" | b":>" | b"<:");
        solid |= u64::from(!matches!(byte, 1..=32)) << i;
        goes_on |= u64::from(is_second || (is_word(byte) && (is_word(ahead) || i == 0))) << i;
    }
    (solid, goes_on)
}

/// Up to eight kinds of sequences of three bytes, to be built at compile time.
#[repr(C)]
pub struct Triples([[[u8; 16]; 2]; 3]);

impl Triples {
    /// For each kind the bytes that may be first, second and third. None stands for all.
    pub const fn new(kinds: &[[&[u8]; 3]]) -> Self {
        let (mut tables, mut i) = ([[[0; 16]; 2]; 3], 0);
        while i < kinds.len() * 3 {
            let (bytes, [rows, columns]) = (kinds[i / 3][i % 3], &mut tables[i % 3]);
            let mut j = 0;
            while j < if bytes.is_empty() { 16 } else { bytes.len() } {
                let byte = if bytes.is_empty() {
                    j * 17
                } else {
                    bytes[j] as usize
                };
                rows[byte >> 4] |= 1 << (i / 3);
                columns[byte & 15] |= 1 << (i / 3);
                j += 1;
            }
            i += 1;
        }
        Self(tables)
    }

    /// Where one may begin: the halves of the bytes that are listed together also match crosswise, and all matches behind the end.
    pub fn index_of_candidate(&self, text: &[u8]) -> Option<usize> {
        let is_candidate = |&at: &usize| {
            let each = text[at..].iter().zip(&self.0);
            let kinds = each.map(|(&byte, [rows, columns])| {
                rows[usize::from(byte >> 4)] & columns[usize::from(byte & 15)]
            });
            kinds.fold(!0, |all, it| all & it) != 0
        };
        let ahead = match scalar_only(text.len()) {
            true => 0,
            // SAFETY: text.ptr/len are a valid readable range.
            false => unsafe { highway_length_ahead_of_triple(text.as_ptr(), text.len(), self) },
        };
        (ahead..text.len()).find(is_candidate)
    }
}

/// A set of bytes, to be built at compile time.
#[repr(C)]
pub struct ByteSet {
    /// For the kernel: byte `b` is a member if `rows[b >> 4] & columns[b & 15]` isn't zero.
    rows: [u8; 16],
    columns: [u8; 16],
    /// For texts that are too short for the kernel: one load instead of two.
    is_member: [bool; 256],
}

impl ByteSet {
    /// Panics if the 16 rows of 16 bytes have more than 8 patterns of members.
    pub const fn new(ranges: &[core::ops::RangeInclusive<u8>]) -> Self {
        let (mut members, mut is_member) = ([0u16; 16], [false; 256]);
        let mut rest = ranges;
        while let [range, tail @ ..] = rest {
            let mut byte = *range.start() as usize;
            while byte <= *range.end() as usize {
                members[byte >> 4] |= 1 << (byte & 15);
                is_member[byte] = true;
                byte += 1;
            }
            rest = tail;
        }

        let (mut rows, mut columns) = ([0; 16], [0; 16]);
        let (mut row, mut bits) = (0, 0);
        while row < 16 {
            let mut same = 0;
            while members[same] != members[row] {
                same += 1;
            }
            if same < row {
                rows[row] = rows[same];
            } else if members[row] != 0 {
                assert!(bits < 8);
                rows[row] = 1 << bits;
                let mut column = 0;
                while column < 16 {
                    columns[column] |= (((members[row] >> column) & 1) as u8) << bits;
                    column += 1;
                }
                bits += 1;
            }
            row += 1;
        }
        Self {
            rows,
            columns,
            is_member,
        }
    }

    #[inline(always)]
    pub const fn contains(&self, byte: u8) -> bool {
        self.is_member[byte as usize]
    }

    /// How many members `text` starts with.
    #[inline(always)]
    pub fn prefix_len(&self, text: &[u8]) -> usize {
        let scalar = || text.iter().take_while(|&&byte| self.contains(byte)).count();
        if scalar_only(text.len()) {
            return scalar();
        }
        const { assert!(SCALAR_CUTOFF >= 16) };
        // SAFETY: text.ptr/len are a valid readable range of at least 16 bytes.
        let len = unsafe { highway_byte_set_prefix_length(text.as_ptr(), text.len(), self) };
        debug_assert_eq!(len, scalar());
        len
    }

    #[inline]
    pub fn contains_all(&self, text: &[u8]) -> bool {
        if scalar_only(text.len()) {
            return (text.iter()).fold(true, |all, &byte| all & self.contains(byte));
        }
        self.prefix_len(text) == text.len()
    }

    /// [`Self::prefix_len`] for a loop over many short runs, each of which would pay for a call.
    #[inline]
    pub fn short_prefix_len(&self, text: &[u8]) -> usize {
        let (head, rest) = text.split_at(text.len().min(SCALAR_CUTOFF - 1));
        match self.prefix_len(head) {
            len if len < head.len() => len,
            len => len + self.prefix_len(rest),
        }
    }
}

/// Buffer for [`ScannerStops`]. Keep one per thread so the allocation is reused from file to file.
#[derive(Default)]
pub struct ScannerStopsBuffer {
    /// As long as the longest text so far needs: the kernel writes all that is read, so nothing
    /// is cleared from one text to the next.
    planes: Vec<u8>,
    /// The address and the length of the text that `planes` is filled for.
    filled_for: Option<(usize, usize)>,
}

/// Where runs of bytes end in a JavaScript or TypeScript source. One kernel call finds them for the
/// whole text, so a scanner gets the length of a name or a string from a load and a bit scan
/// instead of a call per token.
#[derive(Copy, Clone)]
pub struct ScannerStops<'a> {
    /// Everything but ASCII letters, digits, `_` and `$`.
    pub after_name: Stops<'a>,
    /// Everything but tabs and spaces.
    pub after_blanks: Stops<'a>,
    /// `"`, `'`, `` ` ``, `$`, `\`, control characters, and everything that isn't ASCII.
    pub in_string: Stops<'a>,
}

impl ScannerStopsBuffer {
    /// 8 bytes more than the kernel writes, so that `Stops::window` can load a whole word at any
    /// position. They are set, like all bits past the end: a run ends with the text.
    fn plane_len(text: &[u8]) -> usize {
        text.len().div_ceil(64) * 8 + 8
    }

    /// The stops of `text`.
    pub fn find(&mut self, text: &[u8]) -> ScannerStops<'_> {
        self.fill(text);
        self.filled(text)
    }

    /// The stops of `text`, which may be the text of the last call. The caller has held on to that
    /// text since, or has called [`ScannerStopsBuffer::forget`]: another text can get the same address.
    pub fn find_again(&mut self, text: &[u8]) -> ScannerStops<'_> {
        if self.filled_for != Some((text.as_ptr().addr(), text.len())) {
            self.fill(text);
        }
        #[cfg(debug_assertions)]
        {
            let found = self.planes.clone();
            self.fill(text);
            assert!(found == self.planes, "the text has changed");
        }
        self.filled(text)
    }

    /// The memory that the stops of `text` take more than those of any text so far.
    pub fn reserve(&mut self, text: &[u8]) -> &mut [core::mem::MaybeUninit<u8>] {
        let more = (3 * Self::plane_len(text)).saturating_sub(self.planes.len());
        self.planes.reserve(more);
        &mut self.planes.spare_capacity_mut()[..more]
    }

    /// The text of the last call is no longer held on to.
    pub fn forget(&mut self) {
        self.filled_for = None;
    }

    fn fill(&mut self, text: &[u8]) {
        let plane_len = Self::plane_len(text);
        if self.planes.len() < 3 * plane_len {
            self.planes.resize(3 * plane_len, 0);
        }
        for plane in self.planes[..3 * plane_len].chunks_exact_mut(plane_len) {
            plane[plane_len - 8..].fill(0xFF);
        }
        // SAFETY: `text` is readable, and the kernel writes `plane_len - 8` bytes to each of the three planes.
        unsafe {
            highway_scanner_run_stops(
                text.as_ptr(),
                text.len(),
                self.planes.as_mut_ptr(),
                plane_len,
            );
        }
        self.filled_for = Some((text.as_ptr().addr(), text.len()));
    }

    fn filled(&self, text: &[u8]) -> ScannerStops<'_> {
        let plane_len = Self::plane_len(text);
        let (after_name, rest) = self.planes.split_at(plane_len);
        let (after_blanks, rest) = rest.split_at(plane_len);
        ScannerStops {
            after_name: Stops(after_name),
            after_blanks: Stops(after_blanks),
            in_string: Stops(&rest[..plane_len]),
        }
    }
}

/// One bit per byte of a text, lowest bit first. A set bit is a byte that ends a run.
#[derive(Copy, Clone)]
pub struct Stops<'a>(&'a [u8]);

impl Stops<'_> {
    /// The bits from `pos` on. The upper 7 may be zeros that were shifted in.
    #[inline(always)]
    fn window(self, pos: usize) -> u64 {
        let at = pos >> 3;
        match self.0.get(at..at + 8) {
            Some(bits) => u64::from_le_bytes(bits.try_into().unwrap_or_default()) >> (pos & 7),
            None => 1,
        }
    }

    /// The bits of the 64 bytes from `64 * index` on.
    #[inline(always)]
    pub fn block(self, index: usize) -> u64 {
        match self.0.get(index * 8..index * 8 + 8) {
            Some(bits) => u64::from_le_bytes(bits.try_into().unwrap_or_default()),
            None => u64::MAX,
        }
    }

    /// How many bytes there are from `pos` to the next stop. Exact below 57; anything higher only
    /// says that there are at least 57.
    #[inline(always)]
    pub fn run(self, pos: usize) -> u32 {
        self.window(pos).trailing_zeros()
    }

    /// The first stop at or after `pos`. The end of the text is one.
    #[inline(always)]
    pub fn next(self, mut pos: usize) -> usize {
        loop {
            let window = self.window(pos);
            if window != 0 {
                return pos + window.trailing_zeros() as usize;
            }
            pos += 56;
        }
    }
}

/// Fills `out` with one bit for every byte of `text`, the lowest bit of the first word first: whether
/// it is `byte`. The bits past the end of the text are clear.
pub fn byte_bits(text: &[u8], byte: u8, out: &mut Vec<u64>) {
    out.clear();
    out.resize(text.len().div_ceil(64), 0);
    // SAFETY: `text` is readable, and the kernel writes a word for every block of 64 bytes, whole or not.
    unsafe { highway_byte_bits(text.as_ptr(), text.len(), byte, out.as_mut_ptr()) };
}

/// Fills `out` with one bit for every 64 bytes of `text`, the lowest bit of the first word first:
/// whether one of them is anything but a printable character of ASCII other than the backslash, a
/// tab, a line feed or a carriage return. The bits past the end of the text are clear.
pub fn odd_blocks(text: &[u8], out: &mut Vec<u64>) {
    out.clear();
    out.resize(text.len().div_ceil(64 * 64), 0);
    // SAFETY: `text` is readable, and the kernel writes a word for every 64 blocks of 64 bytes, whole or not.
    unsafe { highway_odd_blocks(text.as_ptr(), text.len(), out.as_mut_ptr()) };
}

#[inline(always)]
pub fn index_of_newline_or_non_ascii(haystack: &[u8]) -> Option<usize> {
    debug_assert!(!haystack.is_empty());

    // SAFETY: haystack.ptr/len are a valid readable range (len > 0 asserted above).
    let result =
        unsafe { highway_index_of_newline_or_non_ascii(haystack.as_ptr(), haystack.len()) };

    if result == haystack.len() {
        return None;
    }
    if cfg!(debug_assertions) {
        let haystack_char = haystack[result];
        if !(haystack_char > 127
            || haystack_char < 0x20
            || haystack_char == b'\r'
            || haystack_char == b'\n')
        {
            panic!("Invalid character found in indexOfNewlineOrNonASCII");
        }
    }

    Some(result)
}

/// Checks if the string contains any newlines, non-ASCII characters, or quotes
#[inline(always)]
pub fn contains_newline_or_non_ascii_or_quote(text: &[u8]) -> bool {
    if text.is_empty() {
        return false;
    }

    // SAFETY: text.ptr/len are a valid readable range.
    unsafe { highway_contains_newline_or_non_ascii_or_quote(text.as_ptr(), text.len()) }
}

/// Finds the first character that needs escaping in a JavaScript string
/// Looks for characters above ASCII (> 127), control characters (< 0x20),
/// backslash characters (`\`), the quote character itself, and for backtick
/// strings also the dollar sign (`$`)
#[inline(always)]
pub fn index_of_needs_escape_for_javascript_string(slice: &[u8], quote_char: u8) -> Option<u32> {
    if slice.is_empty() {
        return None;
    }

    // SAFETY: slice.ptr/len are a valid readable range.
    let result = unsafe {
        highway_index_of_needs_escape_for_javascript_string(slice.as_ptr(), slice.len(), quote_char)
    };

    if result == slice.len() {
        return None;
    }

    if cfg!(debug_assertions) {
        let haystack_char = slice[result];
        if !(haystack_char >= 127
            || haystack_char < 0x20
            || haystack_char == b'\\'
            || haystack_char == quote_char
            || haystack_char == b'$'
            || haystack_char == b'\r'
            || haystack_char == b'\n')
        {
            panic!(
                "Invalid character found in indexOfNeedsEscapeForJavaScriptString: U+{:x}. Full string: \"{}\"",
                haystack_char,
                bstr::BStr::new(slice),
            );
        }
    }

    Some(result as u32)
}

#[inline(always)]
pub fn index_of_any_char(haystack: &[u8], chars: &[u8]) -> Option<usize> {
    if chars.is_empty() {
        return None;
    }
    debug_assert!(chars.len() >= 2 && chars.len() <= 16);
    if scalar_only(haystack.len()) {
        return haystack.iter().position(|b| chars.contains(b));
    }

    // SAFETY: haystack and chars ptr/len are valid readable ranges.
    let result = unsafe {
        highway_index_of_any_char(
            haystack.as_ptr(),
            haystack.len(),
            chars.as_ptr(),
            chars.len(),
        )
    };

    if result == haystack.len() {
        return None;
    }

    if cfg!(debug_assertions) {
        let haystack_char = haystack[result];
        let mut found = false;
        for &c in chars {
            if c == haystack_char {
                found = true;
                break;
            }
        }
        if !found {
            panic!("Invalid character found in indexOfAnyChar");
        }
    }

    Some(result)
}

/// `chars.len()` must be in 2..=16 (single-byte callers use [`last_index_of_char`]).
#[inline(always)]
pub fn last_index_of_any_char(haystack: &[u8], chars: &[u8]) -> Option<usize> {
    if chars.is_empty() {
        return None;
    }
    assert!(chars.len() >= 2 && chars.len() <= 16);
    if scalar_only(haystack.len()) {
        return haystack.iter().rposition(|b| chars.contains(b));
    }

    // SAFETY: haystack and chars ptr/len are valid readable ranges, and `chars` has the two bytes
    // that the kernel always reads.
    let result = unsafe {
        highway_last_index_of_any_char(
            haystack.as_ptr(),
            haystack.len(),
            chars.as_ptr(),
            chars.len(),
        )
    };

    let found = found_at(result, haystack.len());
    debug_assert!(found.is_none_or(|i| chars.contains(&haystack[i])));
    found
}

/// Index of the first `/` of `path` in front of a part that is empty, `.` or `..`. A part ends in front of a `/` or
/// where `path` ends.
#[inline(always)]
pub fn index_of_untidy_slash(path: &[u8]) -> Option<usize> {
    if cfg!(miri) {
        return (1..path.len())
            .find(|&at| {
                path[at - 1] == b'/'
                    && matches!(
                        &path[at..],
                        [b'/', ..]
                            | [b'.']
                            | [b'.', b'/', ..]
                            | [b'.', b'.']
                            | [b'.', b'.', b'/', ..]
                    )
            })
            .map(|at| at - 1);
    }
    // SAFETY: path.ptr/len are a valid readable range.
    let result = unsafe { highway_index_of_untidy_slash(path.as_ptr(), path.len()) };
    let found = found_at(result, path.len());
    debug_assert!(found.is_none_or(|i| path[i] == b'/' && matches!(path[i + 1], b'/' | b'.')));
    found
}

/// Index of the first byte of `path` that is not ASCII or is what [`index_of_untidy_slash`] looks for.
#[inline(always)]
pub fn index_of_untidy_slash_or_non_ascii(path: &[u8]) -> Option<usize> {
    if cfg!(miri) {
        return (0..path.len())
            .find(|&at| !path[at].is_ascii() || index_of_untidy_slash(&path[at..]) == Some(0));
    }
    // SAFETY: path.ptr/len are a valid readable range.
    let result = unsafe { highway_index_of_untidy_slash_or_non_ascii(path.as_ptr(), path.len()) };
    let found = found_at(result, path.len());
    debug_assert!(found.is_none_or(|i| {
        !path[i].is_ascii() || (path[i] == b'/' && matches!(path[i + 1], b'/' | b'.'))
    }));
    found
}

/// Index of the last `/` of a path, which is expected within a few dozen bytes of the end. [`last_index_of_char`] is for
/// a byte that can be anywhere in a long text.
#[inline(always)]
pub fn last_index_of_slash(path: &[u8]) -> Option<usize> {
    if cfg!(miri) {
        return (0..path.len()).rev().find(|&at| path[at] == b'/');
    }
    // SAFETY: path.ptr/len are a valid readable range.
    let result = unsafe { highway_last_index_of_slash(path.as_ptr(), path.len()) };
    let found = found_at(result, path.len());
    debug_assert!(found.is_none_or(|i| path[i] == b'/'));
    found
}

/// [`last_index_of_slash`] for a `/` or a `.`, whichever is last.
#[inline(always)]
pub fn last_index_of_slash_or_dot(path: &[u8]) -> Option<usize> {
    if cfg!(miri) {
        return (0..path.len())
            .rev()
            .find(|&at| matches!(path[at], b'/' | b'.'));
    }
    // SAFETY: path.ptr/len are a valid readable range.
    let result = unsafe { highway_last_index_of_slash_or_dot(path.as_ptr(), path.len()) };
    let found = found_at(result, path.len());
    debug_assert!(found.is_none_or(|i| matches!(path[i], b'/' | b'.')));
    found
}

/// How many bytes `a` and `b` start with in common.
#[inline(always)]
pub fn common_prefix_length(a: &[u8], b: &[u8]) -> usize {
    let shorter = a.len().min(b.len());
    if cfg!(miri) {
        return (0..shorter).find(|&at| a[at] != b[at]).unwrap_or(shorter);
    }
    // SAFETY: both have `shorter` readable bytes.
    let result = unsafe { highway_common_prefix_length(a.as_ptr(), b.as_ptr(), shorter) };
    debug_assert!(result <= shorter && a[..result] == b[..result]);
    result
}

/// [`count_char`] of `/` for a path of a few dozen bytes.
#[inline(always)]
pub fn count_slashes(path: &[u8]) -> usize {
    if cfg!(miri) {
        return (0..path.len())
            .map(|at| usize::from(path[at] == b'/'))
            .sum();
    }
    // SAFETY: path.ptr/len are a valid readable range.
    unsafe { highway_count_slashes(path.as_ptr(), path.len()) }
}

// `&[u16]` requires
// 2-byte alignment. Callers with unaligned data must go through the raw extern.
#[inline(always)]
pub fn copy_u16_to_u8(input: &[u16], mut output: BorrowedCursor<'_, u8>) {
    assert!(input.len() <= output.capacity());
    // SAFETY: input.ptr/len readable; the kernel writes all of input.len() bytes, which have room.
    unsafe {
        let to = output.as_mut().as_mut_ptr().cast();
        highway_copy_u16_to_u8(input.as_ptr(), input.len(), to);
        output.advance(input.len());
    }
}

#[inline]
pub fn has_ascii_uppercase(input: &[u8]) -> bool {
    if scalar_only(input.len()) {
        return input.iter().any(u8::is_ascii_uppercase);
    }
    // SAFETY: input.ptr/len are a valid readable range.
    unsafe { highway_index_of_first_ascii_upper(input.as_ptr(), input.len()) != input.len() }
}

#[inline]
pub fn has_ascii_uppercase16(input: &[u16]) -> bool {
    // SAFETY: input.ptr/len are a valid readable range.
    unsafe { highway_index_of_first_ascii_upper16(input.as_ptr(), input.len()) != input.len() }
}

#[inline]
pub fn copy_ascii_lowercase(input: &[u8], mut output: BorrowedCursor<'_, u8>) {
    if scalar_only(input.len()) {
        return (input.iter()).for_each(|it| output.append(&[it.to_ascii_lowercase()]));
    }
    assert!(input.len() <= output.capacity());
    // SAFETY: input.ptr/len readable; the kernel writes all of input.len() bytes, which have room.
    unsafe {
        let to = output.as_mut().as_mut_ptr().cast();
        highway_lower_ascii(input.as_ptr(), input.len(), to);
        output.advance(input.len());
    }
}

#[inline]
pub fn copy_ascii_lowercase16(input: &[u16], mut output: BorrowedCursor<'_, u16>) {
    assert!(input.len() <= output.capacity());
    // SAFETY: as in `copy_ascii_lowercase`.
    unsafe {
        let to = output.as_mut().as_mut_ptr().cast();
        highway_lower_ascii16(input.as_ptr(), input.len(), to);
        output.advance(input.len());
    }
}

#[inline(always)]
pub fn copy_ascii_prefix(src: &[u8], mut dst: BorrowedCursor<'_, u8>) -> usize {
    let len = src.len().min(dst.capacity());
    if len == 0 {
        return 0;
    }

    // SAFETY: `src` is readable and `dst` writable for at least `len` bytes;
    // the kernel reads and writes at most `len` bytes of each, and has written `copied`.
    let copied = unsafe {
        let copied = highway_copy_ascii_prefix(src.as_ptr(), len, dst.as_mut().as_mut_ptr().cast());
        dst.advance(copied);
        copied
    };

    debug_assert!(copied <= len);
    debug_assert!(copied == len || src[copied] >= 0x80);

    copied
}

/// Lowercase hex encode: writes exactly `2 * src.len()` bytes to `dst`.
#[inline(always)]
pub fn encode_hex_lower(src: &[u8], dst: &mut [u8]) {
    // Runtime check (not just debug): this is a safe wrapper around an FFI
    // write, so a too-small `dst` must panic instead of corrupting memory.
    assert!(
        dst.len() / 2 >= src.len(),
        "encode_hex_lower: destination too small ({} bytes for {} source bytes)",
        dst.len(),
        src.len()
    );
    if src.is_empty() {
        return;
    }

    // SAFETY: `src` is readable for `src.len()` bytes and `dst` is writable
    // for `2 * src.len()` bytes (asserted above); the kernel writes exactly
    // that many bytes and the slices cannot overlap (`&`/`&mut`).
    unsafe { highway_encode_hex_lower(src.as_ptr(), src.len(), dst.as_mut_ptr()) }
}

/// Decode pairs of ASCII hex digits from `src` into bytes in `dst`, stopping at
/// the first pair that contains a non-hex character. Returns the number of
/// bytes written (`min(src.len() / 2, dst.len())` when the input is fully
/// valid). A trailing lone hex digit is ignored.
#[inline(always)]
pub fn decode_hex(src: &[u8], dst: &mut [u8]) -> usize {
    let pairs = (src.len() / 2).min(dst.len());
    if pairs == 0 {
        return 0;
    }

    // SAFETY: `src` is readable for at least `2 * pairs` bytes and `dst` is
    // writable for at least `pairs` bytes; the kernel reads/writes at most that.
    let written = unsafe { highway_decode_hex8(src.as_ptr(), dst.as_mut_ptr(), pairs) };

    debug_assert!(written <= pairs);
    written
}

/// UTF-16 variant of [`decode_hex`]. Each code unit is decoded by its low
/// byte, as Node's `Buffer` hex decoder does: U+FF41 decodes as `'A'`, and a
/// unit whose low byte is not a hex digit stops decoding.
#[inline(always)]
pub fn decode_hex_u16(src: &[u16], dst: &mut [u8]) -> usize {
    let pairs = (src.len() / 2).min(dst.len());
    if pairs == 0 {
        return 0;
    }

    // SAFETY: `src` is readable for at least `2 * pairs` code units and `dst`
    // is writable for at least `pairs` bytes; the kernel reads/writes at most that.
    let written = unsafe { highway_decode_hex16(src.as_ptr(), dst.as_mut_ptr(), pairs) };

    debug_assert!(written <= pairs);
    written
}

/// Apply a WebSocket mask to data using SIMD acceleration
/// If skip_mask is true, data is copied without masking
#[inline(always)]
pub fn fill_with_skip_mask(mask: [u8; 4], output: &mut [u8], input: &[u8], skip_mask: bool) {
    if input.is_empty() {
        return;
    }
    let output = &mut output[..input.len()];

    // SAFETY: mask is 4 bytes; input.ptr/len readable; output.ptr writable for input.len() bytes.
    unsafe {
        highway_fill_with_skip_mask(
            mask.as_ptr(),
            4,
            output.as_mut_ptr(),
            input.as_ptr(),
            input.len(),
            skip_mask,
        );
    }
}

/// In-place variant of [`fill_with_skip_mask`] for `output == input`.
///
/// Callers routinely pass the same buffer for both; the safe wrapper above
/// can't express that without violating `&mut`/`&` aliasing. The C++ kernel
/// reads-before-writes per lane (it's `dst[i] = src[i] ^ mask[i&3]`), so
/// feeding it `src == dst` is sound.
#[inline(always)]
pub fn fill_with_skip_mask_inplace(mask: [u8; 4], buf: &mut [u8], skip_mask: bool) {
    if buf.is_empty() {
        return;
    }

    // SAFETY: mask is 4 readable bytes; `buf` is exclusively borrowed so its
    // range is both readable and writable for `buf.len()` bytes. The FFI
    // kernel tolerates `output == input` (load-xor-store per element).
    unsafe {
        highway_fill_with_skip_mask(
            mask.as_ptr(),
            4,
            buf.as_mut_ptr(),
            buf.as_ptr(),
            buf.len(),
            skip_mask,
        );
    }
}

/// Useful for single-line JavaScript comments.
/// Scans for:
/// - `\n`, `\r`
/// - Non-ASCII characters (which implicitly include `\n`, `\r`)
/// - `#`
/// - `@`
#[inline(always)]
pub fn index_of_newline_or_non_ascii_or_hash_or_at(haystack: &[u8]) -> Option<usize> {
    if haystack.is_empty() {
        return None;
    }

    // SAFETY: haystack.ptr/len are a valid readable range.
    let result = unsafe {
        highway_index_of_newline_or_non_ascii_or_hash_or_at(haystack.as_ptr(), haystack.len())
    };

    if result == haystack.len() {
        return None;
    }

    Some(result)
}

/// Scans for:
/// - " "
/// - Non-ASCII characters (which implicitly include `\n`, `\r`, '\t')
#[inline(always)]
pub fn index_of_space_or_newline_or_non_ascii(haystack: &[u8]) -> Option<usize> {
    if haystack.is_empty() {
        return None;
    }

    // SAFETY: haystack.ptr/len are a valid readable range.
    let result = unsafe {
        highway_index_of_space_or_newline_or_non_ascii(haystack.as_ptr(), haystack.len())
    };

    if result == haystack.len() {
        return None;
    }

    Some(result)
}

/// XxHash3 (`XXH3_64bits_withSeed`), runtime-dispatched to the widest SIMD ISA
/// the CPU supports. Output is bit-identical to the xxHash reference for every
/// input — only the long-input stripe loop is vectorized and its per-64-bit-
/// lane math does not depend on vector width.
///
/// `seed` is the full 64-bit seed. Callers wanting the JS `@truncate(seed)`
/// semantics must truncate before calling (as `HashObject` does).
#[inline(always)]
pub fn xxhash3_64(seed: u64, input: &[u8]) -> u64 {
    // SAFETY: `input.ptr/len` are a valid readable range; for an empty slice
    // the kernel takes the `len == 0` branch and never dereferences the
    // pointer. The kernel only reads `input` and writes nothing through it.
    unsafe { highway_xxhash3_64(input.as_ptr(), input.len(), seed) }
}

/// XxHash32 one-shot. Bit-identical to the xxHash reference.
/// Scalar (XXH32 has no SIMD form); lives in the same C++
/// TU as the XXH3 kernel.
#[inline(always)]
pub fn xxhash32(seed: u32, input: &[u8]) -> u32 {
    // SAFETY: `input.ptr/len` are a valid readable range; read-only, and the
    // pointer is never dereferenced when `len == 0`.
    unsafe { highway_xxhash32(input.as_ptr(), input.len(), seed) }
}

/// XxHash64 one-shot. Bit-identical to the xxHash reference.
#[inline(always)]
pub fn xxhash64(seed: u64, input: &[u8]) -> u64 {
    // SAFETY: `input.ptr/len` are a valid readable range; read-only, and the
    // pointer is never dereferenced when `len == 0`.
    unsafe { highway_xxhash64(input.as_ptr(), input.len(), seed) }
}

/// Streaming XxHash64 state. Mirrors the C++ `XXH64State` POD (80 bytes,
/// 8-aligned; a compile-time `static_assert` on the C++ side keeps them in
/// sync). `reset` → any number of `update(chunk)` → `digest()`; the result
/// equals `xxhash64` of the concatenation. Bit-identical to the xxHash
/// reference streaming API.
#[repr(C, align(8))]
pub struct XxHash64State {
    // 10 u64 == 80 bytes. Opaque storage; only the C kernel interprets it.
    _storage: [u64; 10],
}

impl XxHash64State {
    #[inline(always)]
    pub fn new(seed: u64) -> Self {
        let mut state = Self { _storage: [0; 10] };
        highway_xxhash64_reset(&mut state, seed);
        state
    }

    #[inline(always)]
    pub fn update(&mut self, bytes: &[u8]) {
        // SAFETY: `bytes.ptr/len` are a valid readable range (never dereferenced when empty).
        unsafe { highway_xxhash64_update(self, bytes.as_ptr(), bytes.len()) };
    }

    #[inline(always)]
    pub fn digest(&self) -> u64 {
        highway_xxhash64_digest(self)
    }
}

/// In/out accumulator state for [`parse_mappings`]. Layout must match the
/// `kSt*` indices in `highway_sourcemap.cpp`.
#[repr(C)]
#[derive(Default, Clone, Copy)]
pub struct ParseMappingsState {
    pub gen_line: i32,
    pub gen_col: i32,
    pub orig_line: i32,
    pub orig_col: i32,
    pub src_idx: i32,
    pub name_idx: i32,
    pub needs_sort: i32,
    pub has_names: i32,
    pub fast_blocks: i32,
    pub slow_blocks: i32,
}

// The C++ kernel indexes this struct as `int32_t state[10]` via the kSt*
// constants, and `highway_sourcemap.cpp` static_asserts each offsetof against
// its kSt* index. This pins the size from the Rust side so adding a field
// here without updating the C++ enum fails the build.
const _: () =
    assert!(core::mem::size_of::<ParseMappingsState>() == 10 * core::mem::size_of::<i32>());

/// Count of `,` and `;` bytes in `bytes`. `count + 1` is an upper bound on
/// the number of segments (and therefore the number of output rows) for a
/// source-map `mappings` string.
#[inline(always)]
pub fn count_mapping_delims(bytes: &[u8]) -> usize {
    if bytes.is_empty() {
        return 0;
    }
    // SAFETY: `bytes.ptr/len` are a valid readable range.
    unsafe { highway_count_mapping_delims(bytes.as_ptr(), bytes.len()) }
}

/// JSON structural index (simdjson-style stage 1) for one chunk of a document. Returns the flags; an oddity appends nothing.
#[inline(always)]
pub fn json_structural_index_chunk(
    chunk: &[u8],
    base_offset: usize,
    mut out: BorrowedCursor<'_, u32>,
    dirty: &mut [u64],
    state: &mut [u64; 3],
) -> u32 {
    assert!(out.capacity() >= chunk.len() + 66);
    assert!(dirty.len() >= (chunk.len().div_ceil(64)).div_ceil(64));
    assert!(base_offset.is_multiple_of(4096));
    let mut flags: u32 = 0;
    // SAFETY: the slices satisfy the kernel's size requirements (asserted above).
    // It returns how many indices it wrote to the start of `out`.
    unsafe {
        let n = highway_json_index_chunk(
            chunk.as_ptr(),
            chunk.len(),
            base_offset,
            out.as_mut().as_mut_ptr().cast::<u32>(),
            dirty.as_mut_ptr(),
            state.as_mut_ptr(),
            &raw mut flags,
        );
        out.advance(n);
    }
    flags
}

/// XML structural index (stage 1) for one chunk of a document.
#[inline(always)]
pub fn xml_structural_index_chunk(
    chunk: &[u8],
    base_offset: usize,
    mut out: BorrowedCursor<'_, u32>,
    state: &mut [u64; 3],
) {
    assert!(out.capacity() >= chunk.len() + 64);
    // SAFETY: `out` has room for one index per byte plus a full trailing block (asserted above).
    // The kernel returns how many it wrote to the start.
    unsafe {
        let n = highway_xml_index_chunk(
            chunk.as_ptr(),
            chunk.len(),
            base_offset,
            out.as_mut().as_mut_ptr().cast::<u32>(),
            state.as_mut_ptr(),
        );
        out.advance(n);
    }
}

/// [`xml_structural_index_chunk`] over UTF-16 code units (positions in units).
#[inline(always)]
pub fn xml_structural_index16_chunk(
    chunk: &[u16],
    base_offset: usize,
    mut out: BorrowedCursor<'_, u32>,
    state: &mut [u64; 3],
) {
    assert!(out.capacity() >= chunk.len() + 64);
    // SAFETY: `out` has room for one index per unit plus a full trailing block (asserted above).
    // The kernel returns how many it wrote to the start.
    unsafe {
        let n = highway_xml_index16_chunk(
            chunk.as_ptr(),
            chunk.len(),
            base_offset,
            out.as_mut().as_mut_ptr().cast::<u32>(),
            state.as_mut_ptr(),
        );
        out.advance(n);
    }
}

/// Undoes PNG's filter type 1 (Sub), 2 (Up), 3 (Average) or 4 (Paeth) on `row`, whose pixels have 1, 2, 4, 6 or 8 bytes.
/// `above` is the row before it, with its filter undone, or zeros. Another filter type or pixel size leaves `row` as it is.
#[inline(always)]
pub fn png_unfilter(filter_type: u8, bytes_per_pixel: usize, row: &mut [u8], above: &[u8]) {
    assert_eq!(row.len(), above.len());
    // SAFETY: the kernel reads and writes `row.len()` bytes of `row` and reads as many of `above` (asserted above).
    unsafe {
        highway_png_unfilter(
            filter_type,
            bytes_per_pixel,
            row.as_mut_ptr(),
            above.as_ptr(),
            row.len(),
        );
    }
}

/// Applies PNG's filter types 1 to 4 to `row`, whose pixels have 4 bytes: `filtered[t - 1]` is for type `t`.
/// `above` is the row before it, or zeros. Returns, for types 0 to 4, how far the filtered bytes are from zero, taken
/// as signed and added up.
#[inline(always)]
pub fn png_filter_rgba(row: &[u8], above: &[u8], filtered: [&mut [u8]; 4]) -> [u64; 5] {
    assert_eq!(row.len(), above.len());
    assert!(filtered.iter().all(|line| line.len() == row.len()));
    let [sub, up, average, paeth] = filtered;
    let mut sums = [0; 5];
    // SAFETY: the kernel reads `row.len()` bytes of `row` and `above`, writes as many to each of the four (asserted
    // above), and writes 5 sums.
    unsafe {
        highway_png_filter_rgba(
            row.as_ptr(),
            above.as_ptr(),
            row.len(),
            sub.as_mut_ptr(),
            up.as_mut_ptr(),
            average.as_mut_ptr(),
            paeth.as_mut_ptr(),
            sums.as_mut_ptr(),
        );
    }
    sums
}

/// 8 by 8 coefficients: rows 0 and 4 interleaved, then 2 and 6, 1 and 3, 5 and 7. Columns go 0 2 4 6 1 3 5 7.
#[derive(Clone, Copy)]
#[repr(C, align(64))]
pub struct JpegBlock(pub [i16; 64]);

/// The color kernels read and write whole groups of this many pixels: `kPixelGroup` in highway_jpeg.cpp.
pub const JPEG_PIXEL_GROUP: usize = 32;
/// The bytes that a kernel may touch past what it needs of a row.
pub const JPEG_ROW_SLACK: usize = 16;

/// What a JPEG wrapper returns, having done nothing, if its slices do not cover what the kernel touches.
#[derive(Debug)]
pub struct JpegMisfit;

#[inline(always)]
fn jpeg_require(condition: bool) -> Result<(), JpegMisfit> {
    if condition { Ok(()) } else { Err(JpegMisfit) }
}

/// Whether `rows` rows of `row_len`, `stride` apart, are within `len`.
#[inline(always)]
fn rows_fit(len: usize, rows: usize, stride: usize, row_len: usize) -> bool {
    rows.saturating_sub(1)
        .checked_mul(stride)
        .and_then(|last| last.checked_add(row_len))
        .is_some_and(|end| end <= len)
}

/// Writes `size` by `size` samples for each of `blocks`, side by side. `size` is 2 to 8, 10, 12 or 14.
#[inline(always)]
pub fn jpeg_inverse_transform(
    blocks: &[JpegBlock],
    quant: &JpegBlock,
    size: usize,
    out: &mut [u8],
    stride: usize,
) -> Result<(), JpegMisfit> {
    jpeg_require(matches!(size, 2..=8 | 10 | 12 | 14))?;
    let row_len = blocks.len() * size + JPEG_ROW_SLACK;
    jpeg_require(rows_fit(out.len(), size, stride, row_len))?;
    // SAFETY: the kernel reads the blocks, and writes less than `row_len` bytes to each row (checked above).
    unsafe {
        highway_jpeg_inverse_transform(
            blocks.as_ptr(),
            blocks.len(),
            quant,
            size,
            out.as_mut_ptr(),
            stride,
        );
    }
    Ok(())
}

/// The Cb and Cr of a row of pixels.
#[derive(Clone, Copy)]
pub enum JpegChroma<'a> {
    Full {
        cb: &'a [u8],
        cr: &'a [u8],
    },
    /// One sample for two pixels. The rows start one sample early, with the left neighbor of the first.
    HalfWidth {
        cb: &'a [u8],
        cr: &'a [u8],
    },
    /// One sample for 2 by 2 pixels: the nearest row of samples, then the next nearest. They start early too.
    HalfSize {
        cb: [&'a [u8]; 2],
        cr: [&'a [u8]; 2],
    },
}

/// Appends `width` pixels to `out`. Its spare capacity and all rows have to cover whole groups.
#[inline(always)]
pub fn jpeg_ycc_to_rgba(
    y: &[u8],
    chroma: JpegChroma<'_>,
    width: usize,
    out: &mut Vec<[u8; 4]>,
) -> Result<(), JpegMisfit> {
    jpeg_require(width <= y.len())?;
    let padded = width.next_multiple_of(JPEG_PIXEL_GROUP);
    let half = padded / 2 + JPEG_ROW_SLACK;
    let spare = out.spare_capacity_mut();
    jpeg_require(padded <= y.len() && padded <= spare.len())?;
    let (y, to) = (y.as_ptr(), spare.as_mut_ptr().cast::<u8>());
    match chroma {
        JpegChroma::Full { cb, cr } => {
            jpeg_require(padded <= cb.len().min(cr.len()))?;
            // SAFETY: the kernel reads `padded` bytes of each row and writes as many pixels (checked above).
            unsafe { highway_jpeg_ycc_to_rgba(y, cb.as_ptr(), cr.as_ptr(), padded, to) };
        }
        JpegChroma::HalfWidth { cb, cr } => {
            jpeg_require(half <= cb.len().min(cr.len()))?;
            // SAFETY: as above, but it reads less than `half` bytes of `cb` and `cr`.
            unsafe { highway_jpeg_ycc422_to_rgba(y, cb.as_ptr(), cr.as_ptr(), padded, to) };
        }
        JpegChroma::HalfSize { cb, cr } => {
            jpeg_require(cb.iter().chain(&cr).all(|row| half <= row.len()))?;
            let ([cb_near, cb_far], [cr_near, cr_far]) =
                (cb.map(<[u8]>::as_ptr), cr.map(<[u8]>::as_ptr));
            // SAFETY: as above, for all four.
            unsafe { highway_jpeg_ycc420_to_rgba(y, cb_near, cb_far, cr_near, cr_far, padded, to) };
        }
    }
    // SAFETY: the kernel has written `padded` pixels.
    unsafe { out.set_len(out.len() + width) };
    Ok(())
}

/// A sample of `cb` and `cr` is the average of 2 by 2 pixels. The rows of `y` are twice `chroma_stride` apart.
#[inline(always)]
pub fn jpeg_rgba_to_ycc420(
    rgba: &[[u8; 4]],
    rgba_stride: usize,
    width: usize,
    row_pairs: usize,
    [y, cb, cr]: [&mut [u8]; 3],
    chroma_stride: usize,
) -> Result<(), JpegMisfit> {
    jpeg_require(width.is_multiple_of(JPEG_PIXEL_GROUP))?;
    jpeg_require(row_pairs.max(chroma_stride).max(rgba_stride) <= usize::MAX / 4)?;
    jpeg_require(rows_fit(rgba.len(), 2 * row_pairs, rgba_stride, width))?;
    jpeg_require(rows_fit(y.len(), 2 * row_pairs, 2 * chroma_stride, width))?;
    let chroma_len = cb.len().min(cr.len());
    jpeg_require(rows_fit(chroma_len, row_pairs, chroma_stride, width / 2))?;
    // SAFETY: the kernel touches the rows checked above.
    unsafe {
        highway_jpeg_rgba_to_ycc420(
            rgba.as_ptr().cast(),
            4 * rgba_stride,
            width,
            row_pairs,
            y.as_mut_ptr(),
            cb.as_mut_ptr(),
            cr.as_mut_ptr(),
            chroma_stride,
        );
    }
    Ok(())
}

/// Fills `blocks` from 8 rows of samples, `stride` bytes apart.
#[inline(always)]
pub fn jpeg_forward_transform<const MASKS: usize>(
    samples: &[u8],
    stride: usize,
    // A coefficient `c` becomes `(2 * c - (c < 0)) * divisors[0] / 2^15 * divisors[1] / 2^15`, rounded after each division.
    divisors: &[JpegBlock; 2],
    blocks: &mut [JpegBlock],
    // A bit for each coefficient, in zigzag order: nonzero or, in four masks, magnitude bit 0, bit 1, higher bits, and `c < 0`.
    masks: &mut [[u64; MASKS]],
) -> Result<(), JpegMisfit> {
    const { assert!(MASKS == 1 || MASKS == 4) };
    jpeg_require(blocks.len() == masks.len())?;
    jpeg_require(rows_fit(samples.len(), 8, stride, 8 * blocks.len()))?;
    // SAFETY: the kernel reads 8 bytes of each row for each block, and writes the block and its masks (checked above).
    unsafe {
        highway_jpeg_forward_transform(
            samples.as_ptr(),
            stride,
            blocks.len(),
            divisors.as_ptr(),
            blocks.as_mut_ptr(),
            masks.as_mut_ptr().cast(),
            MASKS == 4,
        );
    }
    Ok(())
}

/// Raw output column pointers for [`parse_mappings`]. Each points to `cap`
/// writable rows: `generated`/`original` as `[line, column]` i32 pairs
/// (byte-compatible with `bun_sourcemap::LineColumnOffset`, which is
/// `repr(C)`); `src_idx`/`name_idx` as one i32 per row. `name_idx` may be
/// null when the caller doesn't store names.
pub struct ParseMappingsOut {
    pub generated: *mut [i32; 2],
    pub original: *mut [i32; 2],
    pub src_idx: *mut i32,
    pub name_idx: *mut i32,
    pub cap: usize,
}

/// SIMD decode of a source-map `mappings` string. Writes one row per 4- or
/// 5-field segment (accumulated absolute values) into `out`, up to
/// `out.cap`. On return, `err_at` is the byte offset in `bytes` where the
/// caller should resume with the scalar decoder (== len when the whole
/// input was consumed), and `state` holds the accumulator at that offset.
/// Returns the number of rows written.
///
/// Any anomaly (invalid byte, unsupported field count, out-of-range value,
/// segment longer than one SIMD block, output capacity exhausted, < one
/// block of input remaining) ends the SIMD pass at the start of the
/// offending segment; the scalar decoder owns all error reporting, so error
/// messages and byte offsets are unchanged from a pure-scalar parse.
///
/// # Safety
/// `out.generated`, `out.original` and `out.src_idx` must each be valid
/// for `out.cap` writes of their element type; `out.name_idx` likewise when
/// non-null. The four ranges must not overlap each other or `bytes`.
#[inline]
pub unsafe fn parse_mappings(
    bytes: &[u8],
    out: &ParseMappingsOut,
    sources_count: i32,
    state: &mut ParseMappingsState,
    err_at: &mut usize,
) -> usize {
    if bytes.is_empty() || out.cap == 0 {
        *err_at = 0;
        return 0;
    }

    // SAFETY: caller contract covers the output pointers; `bytes` is a
    // valid readable range; `state` is a `#[repr(C)]` struct of 10
    // contiguous i32s matching the kernel's `kSt*` indices; `err_at` is a
    // valid write target. The kernel writes at most `out.cap` rows and
    // never reads past `bytes.len()`.
    unsafe {
        highway_parse_mappings(
            bytes.as_ptr(),
            bytes.len(),
            out.generated.cast::<i32>(),
            out.original.cast::<i32>(),
            out.src_idx,
            out.name_idx,
            out.cap,
            sources_count,
            core::ptr::from_mut::<ParseMappingsState>(state).cast::<i32>(),
            err_at,
        )
    }
}

pub use checksums::crc32;

/// zlib's Adler-32 of `bytes`.
#[inline(always)]
pub fn adler32(bytes: &[u8]) -> u32 {
    if bytes.len() < SCALAR_CUTOFF {
        // Neither sum reaches the modulus.
        const { assert!(128 * SCALAR_CUTOFF * SCALAR_CUTOFF < 65521) };
        let (mut low, mut high) = (1, 0);
        for &byte in bytes {
            low += u32::from(byte);
            high += low;
        }
        return (high << 16) | low;
    }
    checksums::adler32(1, bytes)
}

/// Compiles a function, and what is inlined into it, a second time for CPUs that have BMI2.
///
/// `|has_bmi2|` before the body names a `bool` that is constant in each of the two.
#[macro_export]
macro_rules! with_bmi2 {
    (
        $(#[$meta:meta])*
        fn $name:ident$(<$lifetime:lifetime>)?($($arg:ident: $type:ty),* $(,)?) $(-> $result:ty)? $body:block
    ) => {
        $crate::with_bmi2! {
            $(#[$meta])*
            fn $name$(<$lifetime>)?($($arg: $type),*) $(-> $result)? |_has_bmi2| $body
        }
    };
    (
        $(#[$meta:meta])*
        fn $name:ident$(<$lifetime:lifetime>)?($($arg:ident: $type:ty),* $(,)?) $(-> $result:ty)?
        |$has_bmi2:ident| $body:block
    ) => {
        $(#[$meta])*
        #[inline(always)]
        fn $name$(<$lifetime>)?($($arg: $type),*) $(-> $result)? {
            #[inline(always)]
            fn body$(<$lifetime>)?($has_bmi2: bool, $($arg: $type),*) $(-> $result)? $body

            #[inline(never)]
            fn baseline$(<$lifetime>)?($($arg: $type),*) $(-> $result)? {
                body(false, $($arg),*)
            }

            #[cfg(all(target_arch = "x86_64", not(miri)))]
            if ::std::is_x86_feature_detected!("bmi2") {
                #[target_feature(enable = "bmi2")]
                #[inline(never)]
                fn bmi2$(<$lifetime>)?($($arg: $type),*) $(-> $result)? {
                    body(true, $($arg),*)
                }
                // SAFETY: the CPU has BMI2.
                return unsafe { bmi2($($arg),*) };
            }
            baseline($($arg),*)
        }
    };
}

/// The same for generic code, with BMI1 and LZCNT too. `run` and what it calls have to be `#[inline(always)]`.
#[inline(always)]
pub fn with_bmi2<R>(run: impl FnOnce() -> R) -> R {
    #[cfg(all(target_arch = "x86_64", not(miri)))]
    if is_x86_feature_detected!("bmi1")
        && is_x86_feature_detected!("bmi2")
        && is_x86_feature_detected!("lzcnt")
    {
        #[target_feature(enable = "bmi1,bmi2,lzcnt")]
        #[rustc_align(64)]
        fn bmi2<R>(run: impl FnOnce() -> R) -> R {
            run()
        }
        // SAFETY: the CPU has the three features.
        return unsafe { bmi2(run) };
    }
    out_of_line(run)
}

/// The same with AVX2 too, for the kernels in [`brotli`] that get inlined, and for wider stores to tables.
#[inline(always)]
pub fn with_avx2<R>(run: impl FnOnce() -> R) -> R {
    #[cfg(all(target_arch = "x86_64", not(miri)))]
    if is_x86_feature_detected!("avx2")
        && is_x86_feature_detected!("bmi1")
        && is_x86_feature_detected!("bmi2")
        && is_x86_feature_detected!("lzcnt")
    {
        #[target_feature(enable = "avx2,bmi1,bmi2,lzcnt")]
        #[rustc_align(64)]
        fn avx2<R>(run: impl FnOnce() -> R) -> R {
            run()
        }
        // SAFETY: the CPU has the four features.
        return unsafe { avx2(run) };
    }
    out_of_line(run)
}

/// In a function of its own, which is aligned: the speed of its loops does not depend on what is linked before it.
#[inline(never)]
#[rustc_align(64)]
pub fn out_of_line<R>(run: impl FnOnce() -> R) -> R {
    run()
}

#[cfg(test)]
mod jpeg_tests {
    use super::*;

    /// The kernels are only linked into the full binary.
    macro_rules! stubs {
        ($($kernel:ident($($parameter:ty),*);)*) => {$(
            #[unsafe(no_mangle)]
            extern "C" fn $kernel($(_: $parameter),*) {}
        )*};
    }
    type In = *const u8;
    type Out = *mut u8;
    stubs! {
        highway_jpeg_inverse_transform(In, usize, In, usize, Out, usize);
        highway_jpeg_ycc_to_rgba(In, In, In, usize, Out);
        highway_jpeg_ycc422_to_rgba(In, In, In, usize, Out);
        highway_jpeg_ycc420_to_rgba(In, In, In, In, In, usize, Out);
        highway_jpeg_rgba_to_ycc420(In, usize, usize, usize, Out, Out, Out, usize);
        highway_jpeg_forward_transform(In, usize, usize, In, Out, Out, bool);
    }

    const ZERO: JpegBlock = JpegBlock([0; 64]);
    const GROUP: usize = JPEG_PIXEL_GROUP;
    /// Twice this is 0.
    const HUGE: usize = 1 << (usize::BITS - 1);

    #[test]
    fn inverse_transform() {
        let fits = |size, len, stride| {
            jpeg_inverse_transform(&[ZERO; 2], &ZERO, size, &mut vec![0; len], stride).is_ok()
        };
        for size in [0, 1, 9, 11, 13, 15, 16] {
            assert!(!fits(size, 4096, 64));
        }
        for size in [2, 3, 4, 5, 6, 7, 8, 10, 12, 14] {
            let len = (size - 1) * 64 + 2 * size + JPEG_ROW_SLACK;
            assert!(fits(size, len, 64));
            assert!(!fits(size, len - 1, 64));
        }
        assert!(!fits(3, 4096, HUGE));
        assert!(!fits(2, 4096, usize::MAX));
    }

    #[test]
    fn ycc_to_rgba() {
        let fits = |y, chroma, width, room| {
            // The stubs write nothing, so the spare capacity has to be initialized.
            let mut out = vec![[0; 4]; 1 + room];
            out.truncate(1);
            let fits = jpeg_ycc_to_rgba(y, chroma, width, &mut out).is_ok();
            assert_eq!(out, vec![[0; 4]; if fits { 1 + width } else { 1 }]);
            fits
        };
        let (width, padded) = (GROUP + 1, 2 * GROUP);
        let full = &[0; 2 * GROUP][..];
        let half = &full[..GROUP + JPEG_ROW_SLACK];
        let with_short_row = |nth| {
            let rows = |row: &'static [u8]| [0, 1, 2, 3].map(|i| &row[usize::from(i == nth)..]);
            let ([cb, cr, ..], [a, b, c, d]) = (rows(full), rows(half));
            [
                JpegChroma::HalfSize {
                    cb: [a, b],
                    cr: [c, d],
                },
                JpegChroma::HalfWidth { cb: a, cr: b },
                JpegChroma::Full { cb, cr },
            ]
        };
        for chroma in with_short_row(usize::MAX) {
            assert!(fits(full, chroma, width, padded));
            assert!(fits(&full[..GROUP], chroma, GROUP, GROUP));
            assert!(!fits(&full[1..], chroma, width, padded));
            assert!(!fits(full, chroma, width, padded - 1));
            assert!(!fits(full, chroma, usize::MAX, padded));
        }
        for (nth, kinds) in [(0, 3), (1, 3), (2, 1), (3, 1)] {
            for chroma in with_short_row(nth).into_iter().take(kinds) {
                assert!(!fits(full, chroma, width, padded));
            }
        }
    }

    #[test]
    fn rgba_to_ycc420() {
        let fits = |lens: [usize; 4], rgba_stride, width, row_pairs, chroma_stride| {
            let rgba = vec![[0; 4]; lens[0]];
            let [_, mut y, mut cb, mut cr] = lens.map(|len| vec![0; len]);
            let ycc = [&mut *y, &mut *cb, &mut *cr];
            jpeg_rgba_to_ycc420(&rgba, rgba_stride, width, row_pairs, ycc, chroma_stride).is_ok()
        };
        let chroma = 2 * 20 + GROUP / 2;
        let lens = [5 * 50 + GROUP, 5 * 40 + GROUP, chroma, chroma];
        assert!(fits(lens, 50, GROUP, 3, 20));
        for nth in 0..4 {
            let mut lens = lens;
            lens[nth] -= 1;
            assert!(!fits(lens, 50, GROUP, 3, 20));
        }
        assert!(fits(lens, 0, 2 * GROUP, 1, 0));
        for width in [GROUP / 2, GROUP - 2, GROUP + GROUP / 2] {
            assert!(!fits(lens, 0, width, 1, 0));
        }
        assert!(!fits(lens, usize::MAX / 4 + 1, GROUP, 0, 20));
        assert!(!fits(lens, 0, GROUP, HUGE, 0));
        assert!(!fits(lens, 50, GROUP, 1, HUGE));
    }

    #[test]
    fn forward_transform() {
        let fits = |len, stride, masks| {
            let (samples, mut masks) = (vec![0; len], vec![[0; 4]; masks]);
            jpeg_forward_transform(&samples, stride, &[ZERO; 2], &mut [ZERO; 2], &mut masks).is_ok()
        };
        assert!(fits(7 * 20 + 16, 20, 2));
        assert!(!fits(7 * 20 + 15, 20, 2));
        assert!(!fits(7 * 20 + 16, 20, 1));
        assert!(!fits(7 * 20 + 16, 20, 3));
        assert!(!fits(4096, usize::MAX / 7 + 1, 2));
    }
}
