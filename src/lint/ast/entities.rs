//! XHTML's named character references, which JSX text and attribute strings may contain.

use crate::language::Parser;
use bun_ast::lexer_tables::JSX_ENTITY;

/// typescript-estree's `unescapeStringLiteralText`: decodes `&name;`, `&#10;` and `&#xA;` in `text`
/// and leaves unknown references unchanged. With [`Parser::Espree`] it follows acorn-jsx's
/// `jsx_readEntity` instead, which reads at most ten characters after the `&` and decodes with
/// `String.fromCharCode`.
pub(super) fn unescape(text: &[u8], parser: Parser) -> std::borrow::Cow<'_, [u8]> {
    use bun_core::strings::{index_of_char_usize, push_codepoint_wtf8_joined};
    let Some(first) = index_of_char_usize(text, b'&') else {
        return text.into();
    };
    let (before, mut rest) = text.split_at(first);
    let mut out = Vec::with_capacity(text.len());
    out.extend_from_slice(before);
    // `rest` starts with `&`.
    while let [_, after @ ..] = rest {
        let is_in_item = |b: &&u8| b.is_ascii_alphanumeric() || **b == b'#';
        let (item, tail) = after.split_at(after.iter().take_while(is_in_item).count());
        let decoded = match tail {
            [b';', tail @ ..] if parser != Parser::Espree || item.len() < 10 => {
                code_point(item, parser).map(|c| (c, tail))
            }
            _ => None,
        };
        rest = match decoded {
            // Two surrogate halves join into a pair, as in a JavaScript string.
            Some((c, tail)) => {
                push_codepoint_wtf8_joined(&mut out, c);
                tail
            }
            None => {
                out.push(b'&');
                after
            }
        };
        let (plain, next) = rest.split_at(index_of_char_usize(rest, b'&').unwrap_or(rest.len()));
        out.extend_from_slice(plain);
        rest = next;
    }
    out.into()
}

/// The code point that `&item;` decodes to.
fn code_point(item: &[u8], parser: Parser) -> Option<u32> {
    let digits = |digits: &[u8], radix: u32| {
        let is_digit = |b: &u8| (*b as char).is_digit(radix);
        if digits.is_empty() || !digits.iter().all(is_digit) {
            return None;
        }
        let mut value = 0u32;
        for digit in digits {
            value = value
                .saturating_mul(radix)
                .saturating_add((*digit as char).to_digit(radix)?);
        }
        match parser {
            Parser::Espree => Some(value & 0xFFFF),
            Parser::TypeScript | Parser::Other => (value <= 0x10FFFF).then_some(value),
        }
    };
    match item {
        [b'#', b'x', hex @ ..] => digits(hex, 16),
        [b'#', decimal @ ..] => digits(decimal, 10),
        _ => JSX_ENTITY.get(item).map(|&c| c as u32),
    }
}
