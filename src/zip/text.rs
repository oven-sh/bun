//! Names and comments, which the format leaves to be UTF-8 or code page 437 (appendix D).

use std::borrow::Cow;

use bun_core::strings;

use crate::Problem;

/// From 0x80 on. https://www.unicode.org/Public/MAPPINGS/VENDORS/MICSFT/PC/CP437.TXT
static CP437: [char; 128] = [
    'Ç', 'ü', 'é', 'â', 'ä', 'à', 'å', 'ç', 'ê', 'ë', 'è', 'ï', 'î', 'ì', 'Ä', 'Å', 'É', 'æ', 'Æ',
    'ô', 'ö', 'ò', 'û', 'ù', 'ÿ', 'Ö', 'Ü', '¢', '£', '¥', '₧', 'ƒ', 'á', 'í', 'ó', 'ú', 'ñ', 'Ñ',
    'ª', 'º', '¿', '⌐', '¬', '½', '¼', '¡', '«', '»', '░', '▒', '▓', '│', '┤', '╡', '╢', '╖', '╕',
    '╣', '║', '╗', '╝', '╜', '╛', '┐', '└', '┴', '┬', '├', '─', '┼', '╞', '╟', '╚', '╔', '╩', '╦',
    '╠', '═', '╬', '╧', '╨', '╤', '╥', '╙', '╘', '╒', '╓', '╫', '╪', '┘', '┌', '█', '▄', '▌', '▐',
    '▀', 'α', 'ß', 'Γ', 'π', 'Σ', 'σ', 'µ', 'τ', 'Φ', 'Θ', 'Ω', 'δ', '∞', 'φ', 'ε', '∩', '≡', '±',
    '≥', '≤', '⌠', '⌡', '÷', '≈', '°', '∙', '·', '√', 'ⁿ', '²', '■', '\u{a0}',
];

/// No byte becomes more than so many, in either conversion.
const GROWTH: usize = 3;

fn push(out: &mut Vec<u8>, character: char) {
    out.extend_from_slice(character.encode_utf8(&mut [0; 4]).as_bytes());
}

/// `bytes` if they are UTF-8, which many writers do not flag.
fn unless_utf8(bytes: &[u8], convert: fn(&[u8], &mut Vec<u8>)) -> Result<Cow<'_, [u8]>, Problem> {
    if strings::is_valid_utf8(bytes) {
        return Ok(Cow::Borrowed(bytes));
    }
    let mut out = Vec::new();
    out.try_reserve_exact(GROWTH * bytes.len())?;
    convert(bytes, &mut out);
    Ok(Cow::Owned(out))
}

fn from_cp437(byte: u8) -> char {
    let high = byte.checked_sub(0x80).map(usize::from);
    let character = high.and_then(|index| CP437.get(index)).copied();
    character.unwrap_or(byte as char)
}

/// As UTF-8. What a header says about it is not needed if it is UTF-8, and not true if it is not.
pub fn decode(bytes: &[u8]) -> Result<Cow<'_, [u8]>, Problem> {
    unless_utf8(bytes, |bytes, out| {
        bytes.iter().for_each(|&byte| push(out, from_cp437(byte)));
    })
}

/// What is between the slashes, each with the one behind it.
pub(crate) fn parts(name: &[u8]) -> impl Iterator<Item = (&[u8], Option<u8>)> {
    // Then there is another reason for a backslash: in Shift JIS, Big5 and GBK, it can be the second half of a character.
    let has_slashes = strings::contains_char(name, b'/');
    let first_len = move |name: &[u8]| {
        let mut may_be_utf8 = true;
        let ends_part = |(len, &byte): (usize, &u8)| {
            let part = name.split_at(len).0;
            let is_half = byte == b'\\' && has_slashes && matches!(part, [.., 0x81..=0xfe]);
            may_be_utf8 = may_be_utf8 && (!is_half || strings::is_valid_utf8(part));
            matches!(byte, b'/' | b'\\') && (may_be_utf8 || !is_half)
        };
        (name.iter().enumerate().position(ends_part)).unwrap_or(name.len())
    };
    let mut rest = Some(name);
    core::iter::from_fn(move || {
        let (part, behind) = rest.map(|it| it.split_at(first_len(it)))?;
        rest = behind.get(1..);
        Some((part, behind.first().copied()))
    })
}

/// Of a name with contents, which makes it likely that a backslash at the end is half of a character.
pub(crate) fn last_part(name: &[u8]) -> &[u8] {
    if matches!(name, [.., 0x81..=0xfe, b'\\']) && !strings::is_valid_utf8(name) {
        return name;
    }
    b"/\\".iter().fold(name, |name, &slash| {
        strings::last_index_of_char(name, slash).map_or(name, |at| name.split_at(at + 1).1)
    })
}

pub(crate) fn with_slashes(name: &[u8]) -> impl Iterator<Item = u8> {
    (name.iter()).map(|&byte| if byte == b'\\' { b'/' } else { byte })
}

/// Whether `fallback` can be `path` in a code page. All have ASCII, so there is no need for another name.
#[optimize(size)]
pub(crate) fn may_stand_for(fallback: &[u8], path: &[u8]) -> bool {
    if path.is_ascii() {
        return with_slashes(fallback).eq(with_slashes(path));
    }
    let [fallback, path] = [fallback, path].map(|it| strings::trim_right(it, b"/\\"));
    // By the byte in front of a backslash, and by whether that comes first if all characters outside of ASCII have two.
    let ways_to_be_half: [fn(u8, bool) -> bool; 3] = [
        |_, _| false,
        |before, _| before > 0x80,
        |_, is_first| is_first,
    ];
    // Windows makes one of the slashes of those that the code page does not have.
    let slashes = ["/", "／", "∕", "⁄", "＼", "∖", "¥", "₩"];
    let has_parts_alike = |is_half: fn(u8, bool) -> bool, slash: &str| {
        let (mut before, mut is_first) = (0, false);
        let mut others = fallback.split(|&byte| {
            let is_half = is_half(before, is_first);
            (before, is_first) = (byte, !is_first && byte > 0x80);
            byte == b'/' || (byte == b'\\' && !is_half)
        });
        (strings::split_any(path, b"/\\").flat_map(|it| strings::split(it, slash.as_bytes())))
            .all(|name| others.next().is_some_and(|other| is_alike(other, name)))
            && others.next().is_none()
    };
    (ways_to_be_half.into_iter()).any(|way| slashes.iter().any(|it| has_parts_alike(way, it)))
}

/// The last letter in front of something else than ASCII can be a part of it.
fn is_alike(fallback: &[u8], name: &[u8]) -> bool {
    let start = name.iter().take_while(|it| it.is_ascii()).count();
    if start == name.len() {
        return fallback == name;
    }
    let end = name.iter().rev().take_while(|it| it.is_ascii()).count();
    fallback.starts_with(name.split_at(start.saturating_sub(1)).0)
        && fallback.ends_with(name.split_at(name.len() - end).1)
        && !fallback.is_empty()
        && !strings::split(fallback, b"\\").any(|it| matches!(it, b"." | b".."))
        && strings::contains_char(fallback, 0) == strings::contains_char(name, 0)
}

/// Like [`decode`], part by part, so that a folder has the same name whatever is in it.
pub fn decode_name(name: &[u8]) -> Result<Cow<'_, [u8]>, Problem> {
    unless_utf8(name, |name, out| {
        for (part, slash) in parts(name) {
            match strings::is_valid_utf8(part) {
                true => out.extend_from_slice(part),
                false => part.iter().for_each(|&byte| match byte {
                    b'\\' => push(out, '＼'),
                    byte => push(out, from_cp437(byte)),
                }),
            }
            out.extend(slash);
        }
    })
}
