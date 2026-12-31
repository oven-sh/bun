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

/// False only if `text` has no `T by P` or the like, no `{ x | .. }` and no `origin` declaration.
pub(crate) fn may_have_qualifiers(text: &[u8]) -> bool {
    const WORDS: [&[u8]; 6] = [b"by", b"throws", b"needs", b"gives", b"when", b"refines"];
    let is_qualifier = |word: &[u8], end: usize| {
        is_end_of_word(text, end, word) && {
            // A qualifier is on the line where its type ends.
            let line = last_line(&text[..end - word.len()]).trim_ascii();
            !line.is_empty() && !ends_in_comment(line)
        }
    };
    let is_condition = |end: usize| {
        let (before, may_skip) = before_blanks(&text[..end - 1]);
        let is_part = |byte: &u8| is_in_ascii_name(*byte) || *byte >= 0x80;
        let name = before.iter().rev().take_while(|it| is_part(it)).count();
        let (brace, may_skip_more) = before_blanks(&before[..before.len() - name]);
        !matches!(text.get(end), Some(b'|' | b'='))
            && (may_skip || may_skip_more || name > 0 && brace.ends_with(b"{"))
    };
    WORDS
        .iter()
        .any(|word| ends_of(text, word).any(|end| is_qualifier(word, end)))
        || ends_of(text, b"|").any(is_condition)
        || crate::parser::may_declare_origins(text)
}

/// Returns `text` without the blanks at its end, and whether what is left may end with a comment.
fn before_blanks(text: &[u8]) -> (&[u8], bool) {
    let trimmed = text.trim_ascii_end();
    let is_line_comment = || {
        strings::index_of_any(&text[trimmed.len()..], b"\r\n").is_some()
            && strings::contains(last_line(trimmed), b"//")
    };
    (trimmed, trimmed.ends_with(b"*/") || is_line_comment())
}

fn last_line(text: &[u8]) -> &[u8] {
    let end = strings::last_index_of_any(text, b"\r\n");
    &text[end.map_or(0, |at| at + 1)..]
}

/// `line` is trimmed. False if that isn't certain.
fn ends_in_comment(line: &[u8]) -> bool {
    if let Some(comment) = line.strip_prefix(b"*") {
        // `* method(): T throws E`, `* (a as T by P)`
        return strings::index_of_any(comment, b":</").is_none()
            && !strings::contains(comment, b"as")
            && !strings::contains(comment, b"satisfies");
    }
    strings::index_of_any(line, b"/\"'`").is_some_and(|at| {
        // Code can follow a `//` that is in JSX text, a template or a block comment.
        line[at..].starts_with(b"//") && strings::index_of_any(&line[at..], b"`{<*").is_none()
    })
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
