//! Characters that a terminal does not draw, or obeys.

use std::borrow::Cow;
use std::io::Write as _;
use std::ops::Range;

use bun_core::strings;

/// Default_Ignorable_Code_Point without the bidirectional controls, a blank, and more format characters.
#[rustfmt::skip]
const INVISIBLE: &[(u32, u32)] = &[
    (0xad, 0xad), (0x34f, 0x34f), (0x61c, 0x61c), (0x115f, 0x1160), (0x17b4, 0x17b5),
    (0x180b, 0x180f), (0x200b, 0x200f), (0x2060, 0x2065), (0x206a, 0x206f), (0x2800, 0x2800),
    (0x3164, 0x3164), (0xfe00, 0xfe0f), (0xfeff, 0xfeff), (0xffa0, 0xffa0), (0xfff0, 0xfffc),
    (0x13430, 0x1343f), (0x1bca0, 0x1bca3), (0x1d173, 0x1d17a), (0xe0000, 0xe0fff),
];

/// Extended_Pictographic of Unicode 17, roughly above the BMP.
#[rustfmt::skip]
const EMOJI: &[(u32, u32)] = &[
    (0xa9, 0xa9), (0xae, 0xae), (0x203c, 0x203c), (0x2049, 0x2049), (0x2122, 0x2122),
    (0x2139, 0x2139), (0x2194, 0x2199), (0x21a9, 0x21aa), (0x231a, 0x231b), (0x2328, 0x2328),
    (0x23cf, 0x23cf), (0x23e9, 0x23f3), (0x23f8, 0x23fa), (0x24c2, 0x24c2), (0x25aa, 0x25ab),
    (0x25b6, 0x25b6), (0x25c0, 0x25c0), (0x25fb, 0x25fe), (0x2600, 0x2604), (0x260e, 0x260e),
    (0x2611, 0x2611), (0x2614, 0x2615), (0x2618, 0x2618), (0x261d, 0x261d), (0x2620, 0x2620),
    (0x2622, 0x2623), (0x2626, 0x2626), (0x262a, 0x262a), (0x262e, 0x262f), (0x2638, 0x263a),
    (0x2640, 0x2640), (0x2642, 0x2642), (0x2648, 0x2653), (0x265f, 0x2660), (0x2663, 0x2663),
    (0x2665, 0x2666), (0x2668, 0x2668), (0x267b, 0x267b), (0x267e, 0x267f), (0x2692, 0x2697),
    (0x2699, 0x2699), (0x269b, 0x269c), (0x26a0, 0x26a1), (0x26a7, 0x26a7), (0x26aa, 0x26ab),
    (0x26b0, 0x26b1), (0x26bd, 0x26be), (0x26c4, 0x26c5), (0x26c8, 0x26c8), (0x26ce, 0x26cf),
    (0x26d1, 0x26d1), (0x26d3, 0x26d4), (0x26e9, 0x26ea), (0x26f0, 0x26f5), (0x26f7, 0x26fa),
    (0x26fd, 0x26fd), (0x2702, 0x2702), (0x2705, 0x2705), (0x2708, 0x270d), (0x270f, 0x270f),
    (0x2712, 0x2712), (0x2714, 0x2714), (0x2716, 0x2716), (0x271d, 0x271d), (0x2721, 0x2721),
    (0x2728, 0x2728), (0x2733, 0x2734), (0x2744, 0x2744), (0x2747, 0x2747), (0x274c, 0x274c),
    (0x274e, 0x274e), (0x2753, 0x2755), (0x2757, 0x2757), (0x2763, 0x2764), (0x2795, 0x2797),
    (0x27a1, 0x27a1), (0x27b0, 0x27b0), (0x27bf, 0x27bf), (0x2934, 0x2935), (0x2b05, 0x2b07),
    (0x2b1b, 0x2b1c), (0x2b50, 0x2b50), (0x2b55, 0x2b55), (0x3030, 0x3030), (0x303d, 0x303d),
    (0x3297, 0x3297), (0x3299, 0x3299), (0x1f004, 0x1f004), (0x1f0cf, 0x1f0cf),
    (0x1f170, 0x1f19a), (0x1f201, 0x1f251), (0x1f300, 0x1f64f), (0x1f680, 0x1f6ff),
    (0x1f7e0, 0x1f7f0), (0x1f90c, 0x1f9ff), (0x1fa70, 0x1faff),
];

/// Canonical_Combining_Class=Virama up to U+1BFF.
#[rustfmt::skip]
const VIRAMA: &[(u32, u32)] = &[
    (0x94d, 0x94d), (0x9cd, 0x9cd), (0xa4d, 0xa4d), (0xacd, 0xacd), (0xb4d, 0xb4d), (0xbcd, 0xbcd),
    (0xc4d, 0xc4d), (0xccd, 0xccd), (0xd3b, 0xd3c), (0xd4d, 0xd4d), (0xdca, 0xdca), (0xe3a, 0xe3a),
    (0xeba, 0xeba), (0xf84, 0xf84), (0x1039, 0x103a), (0x1714, 0x1715), (0x1734, 0x1734),
    (0x17d2, 0x17d2), (0x1a60, 0x1a60), (0x1b44, 0x1b44), (0x1baa, 0x1bab), (0x1bf2, 0x1bf3),
];

/// Joining_Type=D in the Arabic block.
#[rustfmt::skip]
const JOINS_NEXT: &[(u32, u32)] = &[
    (0x620, 0x620), (0x626, 0x626), (0x628, 0x628), (0x62a, 0x62e), (0x633, 0x63f), (0x641, 0x647),
    (0x649, 0x64a), (0x66e, 0x66f), (0x678, 0x687), (0x69a, 0x6bf), (0x6c1, 0x6c2), (0x6cc, 0x6cc),
    (0x6ce, 0x6ce), (0x6d0, 0x6d1), (0x6fa, 0x6fc), (0x6ff, 0x6ff),
];

/// Joining_Type=D or R in the Arabic block.
#[rustfmt::skip]
const JOINS_PREVIOUS: &[(u32, u32)] = &[
    (0x620, 0x620), (0x622, 0x63f), (0x641, 0x64a), (0x66e, 0x66f), (0x671, 0x673), (0x675, 0x6d3),
    (0x6d5, 0x6d5), (0x6ee, 0x6ef), (0x6fa, 0x6fc), (0x6ff, 0x6ff),
];

/// `ranges` are in order and have both ends.
fn is_in(ranges: &[(u32, u32)], point: u32) -> bool {
    let at = ranges.partition_point(|range| range.1 < point);
    ranges.get(at).is_some_and(|range| range.0 <= point)
}

/// The code point that ends at `end`, and where it starts.
fn point_before(text: &[u8], end: usize) -> (u32, usize) {
    let tail = text[..end].iter().rev().take(3);
    let start = (end - tail.take_while(|&&b| b & 0xc0 == 0x80).count()).saturating_sub(1);
    match strings::wtf8_codepoint_at(&text[..end], start) {
        (point, length) if start + length == end => (point, start),
        _ => (u32::MAX, end),
    }
}

/// If a selector or a joiner changes how its neighbours look. For letters, as in RFC 5892, appendix A.
fn changes_shape(point: u32, text: &[u8], place: &Range<usize>) -> bool {
    let (before, start) = point_before(text, place.start);
    let (after, _) = strings::wtf8_codepoint_at(text, place.end);
    match (before, point, after) {
        (0x23 | 0x2a | 0x30..=0x39, 0xfe0f, 0x20e3) => true,
        (_, 0xfe0e | 0xfe0f, _) => is_in(EMOJI, before),
        _ if is_in(VIRAMA, before) => true,
        (_, 0x200c, _) => is_in(JOINS_NEXT, before) && is_in(JOINS_PREVIOUS, after),
        (0xfe0f, ..) => is_in(EMOJI, point_before(text, start).0) && is_in(EMOJI, after),
        _ => is_in(EMOJI, before) && is_in(EMOJI, after),
    }
}

fn is_unseen(point: u32, text: &[u8], place: &Range<usize>) -> bool {
    match point {
        // Controls, the two line separators, and the bidirectional controls of Trojan Source.
        0..=0x9f | 0x2028..=0x202e | 0x2066..=0x2069 => true,
        0xfe0e | 0xfe0f | 0x200c | 0x200d => !changes_shape(point, text, place),
        _ => is_in(INVISIBLE, point),
    }
}

/// True for the first bytes of all that [`is_unseen`] knows outside ASCII, and of little else.
#[inline(always)]
fn may_start(a: u8, b: u8, c: u8) -> bool {
    (a == 0xc2) & ((b <= 0x9f) | (b == 0xad))
        | (a == 0xcd) & (b == 0x8f)
        | (a == 0xd8) & (b == 0x9c)
        | (a == 0xe1) & (b == 0x85) & ((c == 0x9f) | (c == 0xa0))
        | (a == 0xe1) & ((b == 0x9e) & (c & !1 == 0xb4) | (b == 0xa0) & (c <= 0x8f))
        | (a == 0xe2) & (b == 0x80) & ((0x8b..=0x8f).contains(&c) | (0xa8..=0xae).contains(&c))
        | (a == 0xe2) & ((b == 0x81) & (c & 0xf0 == 0xa0) | (b == 0xa0) & (c == 0x80))
        | (a == 0xe3) & (b == 0x85) & (c == 0xa4)
        | (a == 0xef) & ((b == 0xb8) & (c <= 0x8f) | (b == 0xbb) & (c == 0xbf))
        | (a == 0xef) & ((b == 0xbe) & (c == 0xa0) | (b == 0xbf) & (c <= 0xbc))
        | (a == 0xf0) & ((b == 0x9b) & (c == 0xb2) | (b == 0x9d) & (c == 0x85))
        | (a == 0xf0) & (b == 0x93) & (c == 0x90)
        | (a == 0xf3) & (b == 0xa0)
}

/// Where each is, and its code point. `is_control` picks those of ASCII.
fn unseen(
    text: &[u8],
    is_control: impl Fn(u8) -> bool + Copy,
) -> impl Iterator<Item = (Range<usize>, u32)> {
    const BLOCK: usize = 64;
    let starts_in_block = move |from: usize| {
        let (rest, mut padded) = (&text[from..], [b' '; BLOCK + 2]);
        let block = rest.first_chunk().unwrap_or_else(|| {
            padded[..rest.len()].copy_from_slice(rest);
            &padded
        });
        // No branches, so that the compiler looks at many bytes at once.
        if !(block.iter()).fold(false, |any, &b| any | is_control(b) | (b >= 0xc2)) {
            return None;
        }
        let starts: [u8; BLOCK] = core::array::from_fn(|at| {
            let (a, b, c) = (block[at], block[at + 1], block[at + 2]);
            u8::from(is_control(a) | may_start(a, b, c))
        });
        let places = move |(word, starts): (usize, [u8; 8])| {
            let mut left = u64::from_le_bytes(starts);
            core::iter::from_fn(move || {
                let at = left.lowest_one()? as usize / 8;
                left &= left - 1;
                Some(from + 8 * word + at)
            })
        };
        let words: [[u8; 8]; BLOCK / 8] = core::array::from_fn(|word| starts.as_chunks().0[word]);
        let is_any = starts.iter().fold(0, |any, &it| any | it) != 0;
        is_any.then(|| words.into_iter().enumerate().flat_map(places))
    };
    let starts = (0..text.len()).step_by(BLOCK).filter_map(starts_in_block);
    starts.flatten().filter_map(|start| {
        let (point, length) = strings::wtf8_codepoint_at(text, start);
        let place = start..start + length;
        is_unseen(point, text, &place).then_some((place, point))
    })
}

/// Makes bytes that come from a package safe to print to a terminal: what would not be seen gets a visible stand-in.
pub(crate) fn defang(text: &[u8]) -> Cow<'_, [u8]> {
    draw(text, true)
}

/// For a name that a program reads.
pub(crate) fn defang_controls(text: &[u8]) -> Cow<'_, [u8]> {
    draw(text, false)
}

fn draw(text: &[u8], draws_invisible: bool) -> Cow<'_, [u8]> {
    let is_control = |b: u8| ((b < 0x20) & (b != b'\t')) | (b == 0x7f);
    if !text
        .iter()
        .fold(false, |any, &b| any | is_control(b) | (b >= 0xc2))
    {
        return Cow::Borrowed(text);
    }
    let (mut out, mut at) = (Vec::new(), 0);
    let unseen = unseen(text, is_control);
    for (place, point) in unseen.filter(|it| draws_invisible || !is_in(INVISIBLE, it.1)) {
        out.extend_from_slice(&text[at..place.start]);
        match point {
            0x1b => out.extend_from_slice("␛".as_bytes()),
            0..=0x7f => out.extend([b'^', point as u8 ^ 0x40]),
            _ => _ = write!(out, "‹U+{point:04X}›"),
        }
        at = place.end;
    }
    if at == 0 {
        return Cow::Borrowed(text);
    }
    out.extend_from_slice(&text[at..]);
    Cow::Owned(out)
}

/// How many more invisible characters `new` has.
pub(crate) fn gained_invisible(old: Option<&[u8]>, new: &[u8]) -> usize {
    let Some(old) = old else {
        return count_invisible(strings::without_utf8_bom(new));
    };
    // More than the three characters that decide if one is seen.
    const MARGIN: usize = 16;
    let head = bun_simd_kernels::common_prefix_length(old, new);
    let [old_end, new_end] = [old, new].map(|text| text[head..].as_rchunks::<256>().1.iter().rev());
    let tail = 256 * old_end.zip(new_end).take_while(|(a, b)| a == b).count();
    let [old, new] = [old, new]
        .map(|text| &text[head.saturating_sub(MARGIN)..text.len() - tail.saturating_sub(MARGIN)]);
    match count_invisible(new) {
        0 => 0,
        count => count.saturating_sub(count_invisible(old)),
    }
}

fn count_invisible(text: &[u8]) -> usize {
    let is_control = |b: u8| (b < 0x20) & !(9..=13).contains(&b) | (b == 0x7f);
    unseen(text, is_control).count()
}
