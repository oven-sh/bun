//! Finds where a TypeScript file's head ends: the statements that can name another file or declare something global.
//!
//! It looks for words, not tokens. One in a comment or a string only makes the head longer.

use bun_core::strings;

fn is_in_ascii_name(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$')
}

/// The end of each occurrence of `part` in `text`.
fn ends_of<'a>(text: &'a [u8], part: &'a [u8]) -> impl Iterator<Item = usize> + 'a {
    let mut from = 0;
    std::iter::from_fn(move || {
        from += strings::index_of(&text[from..], part)? + part.len();
        Some(from)
    })
}

fn is_end_of_word(text: &[u8], end: usize, word: &[u8]) -> bool {
    // A number ends where a keyword begins, with an error.
    let ends_no_name = |before: &[u8]| {
        let name = before
            .iter()
            .rev()
            .take_while(|&&byte| is_in_ascii_name(byte));
        name.last().is_none_or(u8::is_ascii_digit)
    };
    !text.get(end).copied().is_some_and(is_in_ascii_name)
        && text[..end].strip_suffix(word).is_some_and(ends_no_name)
}

/// True if the first token of `rest` may begin with a byte that `is_wanted`.
fn may_begin_with(rest: &[u8], is_wanted: fn(u8) -> bool) -> bool {
    let first = strings::index_of_not_char(rest, b' ').map(|at| rest[at as usize]);
    first.is_some_and(|byte| !byte.is_ascii_graphic() || byte == b'/' || is_wanted(byte))
}

/// `rest` follows an `export`.
fn exports_a_declaration(rest: &[u8]) -> bool {
    const KEYWORDS: [&[u8]; 10] = [
        b" const ",
        b" function",
        b" interface ",
        b" default ",
        b" async ",
        b" class ",
        b" enum ",
        b" let ",
        b" var ",
        b" abstract ",
    ];
    match rest.strip_prefix(b" type ") {
        Some(name) => name.first().copied().is_some_and(is_in_ascii_name),
        None => KEYWORDS.iter().any(|keyword| rest.starts_with(keyword)),
    }
}

/// `rest` follows a `\u`.
fn may_escape_a_lowercase_letter(rest: &[u8]) -> bool {
    match rest {
        [b'{', digits @ ..] => {
            let zeros = digits.iter().take_while(|&&digit| digit == b'0').count();
            matches!(digits[zeros..], [b'6' | b'7', _, b'}', ..])
        }
        _ => matches!(rest, [b'0', b'0', b'6' | b'7', ..]),
    }
}

fn may_declare_a_private_name(text: &[u8]) -> bool {
    let class = ends_of(text, b"class").find(|&end| is_end_of_word(text, end, b"class"));
    class.is_some_and(|end| strings::contains_char(&text[end..], b'#'))
}

pub(crate) struct Head {
    /// Every statement of the head starts before this position.
    pub(crate) last_word: usize,
    /// The end of the line on which the next statement seems to start. The parser has to confirm that.
    pub(crate) end: usize,
}

/// `None` if other files need more than the head, or it's too long to be worth parsing twice.
pub(crate) fn find_head(text: &[u8]) -> Option<Head> {
    let last = |part, is_wanted: &dyn Fn(usize) -> bool| {
        ends_of(text, part).filter(|&end| is_wanted(end)).last()
    };
    let first_half = &text[..text.len() / 2];
    let import_or_export = last(b"port", &|end| {
        is_end_of_word(text, end, b"import") && !text[end..].starts_with(b".meta")
            || is_end_of_word(text, end, b"export") && !exports_a_declaration(&text[end..])
    });
    if import_or_export? > first_half.len()
        // Classes with private names are numbered across all files (`TreeFacts::private_name_class_count`).
        || may_declare_a_private_name(text)
        || ends_of(text, b"\\u").any(|end| may_escape_a_lowercase_letter(&text[end..]))
    {
        return None;
    }
    let module = last(b"module", &|end| {
        is_end_of_word(text, end, b"module")
            && may_begin_with(&text[end..], |byte| matches!(byte, b'"' | b'\''))
    });
    let global = last(b"global", &|end| {
        is_end_of_word(text, end, b"global") && may_begin_with(&text[end..], |byte| byte == b'{')
    });
    let last_word = import_or_export.max(module).max(global)?;
    let mut lines = ends_of(first_half.get(last_word..)?, b"\n").map(|start| last_word + start);
    let line = lines.find(|&start| text[start].is_ascii_alphabetic())?;
    let length = strings::index_of_char_usize(&text[line..], b'\n');
    Some(Head {
        last_word,
        end: length.map_or(text.len(), |length| line + length),
    })
}
