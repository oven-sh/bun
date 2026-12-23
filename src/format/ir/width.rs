//! Prettier's `getStringWidth`: a text's width in columns.

use super::width_tables::{EMOJI, EMOJI_MODIFIER_BASE, NARROW_EMOJI, OXFMT_ZERO_WIDTH, WIDE};
use crate::options::Flavor;
use bun_core::lexer::is_in_ranges;

const VARIATION_SELECTOR_16: u32 = 0xFE0F;
const ZERO_WIDTH_JOINER: u32 = 0x200D;
const COMBINING_ENCLOSING_KEYCAP: u32 = 0x20E3;

fn is_skin_tone(c: u32) -> bool {
    (0x1F3FB..=0x1F3FF).contains(&c)
}

fn is_regional_indicator(c: u32) -> bool {
    (0x1F1E6..=0x1F1FF).contains(&c)
}

/// Returns how many characters at the start of `chars` form one emoji, as the `emoji-regex` package defines it. This
/// accepts any sequence that's joined like an emoji, while the package only accepts the ones recommended for
/// interchange.
fn emoji_len(chars: &[u32]) -> usize {
    let at = |i: usize| chars.get(i).copied().unwrap_or(0);
    let first = at(0);
    if matches!(first, 0x23 | 0x2A | 0x30..=0x39) {
        let mark = if at(1) == VARIATION_SELECTOR_16 { 2 } else { 1 };
        return if at(mark) == COMBINING_ENCLOSING_KEYCAP {
            mark + 1
        } else {
            0
        };
    }
    if is_regional_indicator(first) {
        return if is_regional_indicator(at(1)) { 2 } else { 0 };
    }
    if !is_in_ranges(EMOJI, first) {
        return 0;
    }
    let mut len = 0;
    loop {
        let base = at(len);
        len += 1;
        if at(len) == VARIATION_SELECTOR_16
            || (is_skin_tone(at(len)) && is_in_ranges(EMOJI_MODIFIER_BASE, base))
        {
            len += 1;
        }
        // The flags of England, Scotland and Wales.
        if base == 0x1F3F4 && (0xE0020..=0xE007E).contains(&at(len)) {
            while (0xE0020..=0xE007E).contains(&at(len)) {
                len += 1;
            }
            if at(len) == 0xE007F {
                len += 1;
            }
        }
        if at(len) == ZERO_WIDTH_JOINER && is_in_ranges(EMOJI, at(len + 1)) {
            len += 1;
        } else {
            return len;
        }
    }
}

/// The `unicode-width` crate, which oxfmt measures with, counts every character up to U+00A0 in a text as one column.
/// Prettier gives a control character zero width.
fn control_character_has_width(flavor: Flavor) -> bool {
    flavor.is_oxfmt()
}

#[cold]
fn width_of_non_ascii(text: &[u8], flavor: Flavor) -> u32 {
    let mut width = 0;
    let mut rest = text;
    // ASCII only needs a closer look next to non-ASCII characters. For example, `#` is part of an emoji before a
    // keycap, or when joined to one.
    while !rest.is_empty() {
        let ascii = bun_core::strings::first_non_ascii(rest).map_or(rest.len(), |at| at as usize);
        let plain = if ascii == rest.len() {
            ascii
        } else {
            ascii.saturating_sub(1)
        };
        width += rest[..plain]
            .iter()
            .filter(|&&byte| is_printable(byte) || control_character_has_width(flavor))
            .count() as u32;
        rest = &rest[plain..];
        let mut len = ascii - plain;
        loop {
            len += rest[len..]
                .iter()
                .take_while(|byte| !byte.is_ascii())
                .count();
            if len == rest.len() || !rest[..len].ends_with("\u{200D}".as_bytes()) {
                break;
            }
            len += 1;
        }
        width += width_of_characters(&rest[..len], flavor);
        rest = &rest[len..];
    }
    width
}

/// True if the `unicode-width` crate gives `c` zero width after `before`. These are the other ligatures it knows, where
/// `before` already counts as one column.
fn ends_ligature(before: &[u32], c: u32) -> bool {
    match c {
        // A Khmer letter under another one.
        0x1780..=0x1782
        | 0x1784..=0x1787
        | 0x1789..=0x178C
        | 0x178E..=0x1793
        | 0x1795..=0x1798
        | 0x179B..=0x179D
        | 0x17A0
        | 0x17A2
        | 0x17A7
        | 0x17AB..=0x17AC
        | 0x17AF => before.ends_with(&[0x17D2]),
        // Two Lisu tone letters.
        0xA4FC..=0xA4FD => matches!(before, [.., 0xA4F8..=0xA4FB]),
        // Hebrew alef and lamed, two consonants of Tifinagh, Old Turkic, each with a joiner.
        0x5DC => before.ends_with(&[0x5D0, 0x200D]),
        0x2D31..=0x2D65 | 0x2D6F => matches!(before, [.., 0x2D31..=0x2D65 | 0x2D6F, 0x200D]),
        0x10C03 => before.ends_with(&[0x10C32, 0x200D]),
        _ => false,
    }
}

/// An emoji that takes a skin tone and is text without one. `emoji-regex` matches it alone, so it's two columns wide to
/// Prettier. The `unicode-width` crate gives it one.
fn is_text_by_default_for_oxfmt(c: u32) -> bool {
    matches!(
        c,
        0x261D | 0x26F9 | 0x270C..=0x270D | 0x1F3CB..=0x1F3CC | 0x1F574..=0x1F575 | 0x1F590
    )
}

fn width_of_characters(text: &[u8], flavor: Flavor) -> u32 {
    let chars: smallvec::SmallVec<[u32; 64]> =
        bstr::ByteSlice::chars(text).map(u32::from).collect();
    let (mut width, mut i) = (0, 0);
    // The `unicode-width` crate treats an Arabic lam and the alef after it as one ligature.
    let mut follows_lam = false;
    while let Some(&c) = chars.get(i) {
        let is_alef_of_ligature = follows_lam
            && flavor.is_oxfmt()
            && matches!(
                c,
                0x622 | 0x623 | 0x625 | 0x627 | 0x671..=0x673 | 0x675 | 0x773 | 0x774
            );
        // A joiner or non-joiner between them breaks the ligature.
        follows_lam = matches!(c, 0x644 | 0x6B5..=0x6B8 | 0x76A | 0x8A6 | 0x8C7)
            || (follows_lam
                && is_in_ranges(OXFMT_ZERO_WIDTH, c)
                && !matches!(
                    c,
                    0x605 | 0x890..=0x891 | 0x8E2 | 0x200C..=0x200D | 0x2065..=0x2069
                ));
        let is_text_by_default =
            is_in_ranges(NARROW_EMOJI, c) || (flavor.is_oxfmt() && is_text_by_default_for_oxfmt(c));
        let emoji_len = match emoji_len(&chars[i..]) {
            // No emoji that `emoji-regex` knows starts with a skin tone, so the joiner after it counts as a column.
            2.. if is_skin_tone(c) && !flavor.is_oxfmt() => 1,
            // To the `unicode-width` crate it's the variation selector that makes an emoji of a digit, `#` or `*`. The
            // keycap has no width.
            _ if flavor.is_oxfmt() && matches!(c, 0x23 | 0x2A | 0x30..=0x39) => {
                match chars.get(i + 1) {
                    Some(&VARIATION_SELECTOR_16) => 2,
                    _ => 0,
                }
            }
            // And one that is text by default joins nothing unless a selector or a skin tone makes an emoji of it.
            2.. if flavor.is_oxfmt()
                && is_text_by_default
                && !chars
                    .get(i + 1)
                    .is_some_and(|&next| next == VARIATION_SELECTOR_16 || is_skin_tone(next)) =>
            {
                1
            }
            len => len,
        };
        match emoji_len {
            0 => {}
            len => {
                width += if len == 1 && is_text_by_default { 1 } else { 2 };
                i += len;
                continue;
            }
        }
        i += 1;
        width += match c {
            0..=0x1F | 0x7F..=0x9F => u32::from(control_character_has_width(flavor)),
            0x20..=0x7E => 1,
            0x300..=0x36F | 0xFE00..=0xFE0F => 0,
            // The `unicode-width` crate counts what these two Khmer signs decompose to.
            0x17A4 if flavor.is_oxfmt() => 2,
            0x17D8 if flavor.is_oxfmt() => 3,
            _ if is_alef_of_ligature => 0,
            _ if flavor.is_oxfmt() && ends_ligature(&chars[..i - 1], c) => 0,
            _ if flavor.is_oxfmt() && is_in_ranges(OXFMT_ZERO_WIDTH, c) => 0,
            _ if is_in_ranges(WIDE, c) => 2,
            _ => 1,
        };
    }
    width
}

/// True if `is_plain` is true for every byte. It checks whole blocks without branching, which the compiler vectorizes,
/// so `is_plain` has to be branch-free too.
#[inline]
fn all_bytes(text: &[u8], is_plain: impl Fn(u8) -> bool + Copy) -> bool {
    let (blocks, rest) = text.as_chunks::<64>();
    let is_block_plain = |block: &[u8]| {
        block
            .iter()
            .fold(0, |odd, &byte| odd | u8::from(!is_plain(byte)))
            == 0
    };
    blocks.iter().all(|block| is_block_plain(block)) && is_block_plain(rest)
}

/// 0x20 to 0x7E
#[inline]
fn is_printable(byte: u8) -> bool {
    byte.wrapping_sub(0x20) < 0x5F
}

/// True if `text` is a single line of printable ASCII, so its width equals its length.
#[inline]
pub(crate) fn is_all_printable(text: &[u8]) -> bool {
    all_bytes(text, is_printable)
}

/// Number of bytes that each bit of [`OddBlocks`] covers.
const BLOCK: usize = 64;

/// A bitmap of the blocks of a text that need a closer look, because they contain a backslash or a character whose
/// width isn't 1 (other than a tab or line break).
#[derive(Default)]
pub(crate) struct OddBlocks(Vec<u64>);

impl OddBlocks {
    pub(crate) fn mark(&mut self, source: &[u8]) {
        bun_highway::odd_blocks(source, &mut self.0);
    }

    /// True if the text from `start` to `end`, which has no tab or line break, is as many columns wide as it has bytes
    /// and has no backslash. False negatives are possible.
    #[inline]
    pub(crate) fn is_plain(&self, start: u32, end: u32) -> bool {
        let is_odd = |block: usize| {
            self.0
                .get(block / 64)
                .is_none_or(|marks| marks >> (block % 64) & 1 != 0)
        };
        !(start as usize / BLOCK..=end as usize / BLOCK).any(is_odd)
    }
}

/// `text` must not contain line breaks.
#[inline]
pub(crate) fn string_width(text: &[u8]) -> u32 {
    string_width_as(text, Flavor::Prettier)
}

/// Same, with `flavor`'s width rules.
#[inline]
pub(crate) fn string_width_as(text: &[u8], flavor: Flavor) -> u32 {
    match all_bytes(text, |byte| is_printable(byte) | (byte == 0x7F)) {
        true => text.len() as u32,
        false => width_of_non_ascii(text, flavor),
    }
}
