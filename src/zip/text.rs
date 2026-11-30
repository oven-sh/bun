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

/// Text that does not say what it is encoded in, as UTF-8.
pub fn decode(bytes: &[u8]) -> Result<Cow<'_, [u8]>, Problem> {
    unless_utf8(bytes, |bytes, out| {
        for &byte in bytes {
            let high = byte.checked_sub(0x80).map(usize::from);
            let character = high.and_then(|index| CP437.get(index)).copied();
            push(out, character.unwrap_or(byte as char));
        }
    })
}

/// Text that claims to be UTF-8, with U+FFFD where it is not.
pub(crate) fn decode_utf8(bytes: &[u8]) -> Result<Cow<'_, [u8]>, Problem> {
    unless_utf8(bytes, |bytes, out| {
        for chunk in bytes.utf8_chunks() {
            out.extend_from_slice(chunk.valid().as_bytes());
            if !chunk.invalid().is_empty() {
                push(out, char::REPLACEMENT_CHARACTER);
            }
        }
    })
}
