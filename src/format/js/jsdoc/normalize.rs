//! Normalizes tag names, emphasis, capitalization and types.

use super::text::{lines, parse_index, push_number};
use crate::options::QuoteStyle;
use crate::stack::Stack;
use crate::text::{first_char, last_char};
use bun_core::strings;
use std::borrow::Cow;

type Bytes<'a> = Cow<'a, [u8]>;

/// Returns the canonical name for a tag's synonyms: prettier-plugin-jsdoc's `TAGS_SYNONYMS`.
pub(super) fn normalize_tag_kind(kind: &[u8]) -> &[u8] {
    match kind {
        b"return" => b"returns",
        b"arg" | b"argument" | b"params" => b"param",
        b"yield" => b"yields",
        b"prop" => b"property",
        b"constructor" => b"class",
        b"const" => b"constant",
        b"desc" => b"description",
        b"host" => b"external",
        b"fileoverview" | b"overview" => b"file",
        b"emits" => b"fires",
        b"func" | b"method" => b"function",
        b"var" => b"member",
        b"virtual" => b"abstract",
        b"exception" => b"throws",
        b"examples" => b"example",
        b"hidden" => b"ignore",
        _ => kind,
    }
}

#[derive(Clone, Copy)]
enum Delimiter {
    Opening,
    Closing,
}

/// True if the delimiter run `bytes[start..end]` can start emphasis with `_`, or end it: there's text on the inner side
/// and no letter, digit or `_` on the outer side. prettier-plugin-jsdoc doesn't check, so `__dirname` becomes
/// `**dirname` and `2*3*4` becomes `2_3_4`.
fn can_delimit_emphasis(bytes: &[u8], start: usize, end: usize, delimiter: Delimiter) -> bool {
    let before = last_char(bytes.get(..start).unwrap_or_default()).map(|it| it.0);
    let after = first_char(bytes.get(end..).unwrap_or_default()).map(|it| it.0);
    let (inner, outer) = match delimiter {
        Delimiter::Opening => (after, before),
        Delimiter::Closing => (before, after),
    };
    inner.is_some_and(|it| !it.is_whitespace() && it != '_')
        && outer.is_none_or(|it| !it.is_alphanumeric() && !matches!(it, '_' | '*' | '\\'))
}

/// Returns the index after the inline code that starts at `start`, or after its backticks if it isn't closed.
fn end_of_inline_code(bytes: &[u8], start: usize) -> usize {
    let ticks = |at: usize| (bytes[at..].iter()).take_while(|it| **it == b'`').count();
    let len = ticks(start);
    let mut at = start + len;
    while let Some(next) = strings::index_of_char_usize(&bytes[at..], b'`') {
        let found = ticks(at + next);
        at += next + found;
        if found == len {
            return at;
        }
    }
    start + len
}

/// `__text__` becomes `**text**`, `*text*` becomes `_text_`.
pub(super) fn normalize_markdown_emphasis(text: &[u8]) -> Bytes<'_> {
    if !strings::contains(text, b"__") && !strings::contains_char(text, b'*') {
        return Cow::Borrowed(text);
    }
    let mut bytes = text.to_vec();
    let mut has_changed = false;
    for (from, to) in [(&b"__"[..], &b"**"[..]), (b"*", b"_")] {
        let mut opener = None;
        let mut i = 0;
        // An indented block of code.
        let mut is_in_code = false;
        let mut is_in_fence = false;
        while i < bytes.len() {
            if i == 0 || bytes[i - 1] == b'\n' {
                let end = strings::index_of_char_usize(&bytes[i..], b'\n')
                    .map_or(bytes.len(), |at| i + at);
                let line = strings::trim_unicode_whitespace_start(&bytes[i..end]);
                let is_after_blank_line = i < 2 || bytes[i - 2] == b'\n';
                if !line.is_empty() {
                    is_in_code =
                        (is_in_code || is_after_blank_line) && bytes[i..end].starts_with(b"    ");
                }
                let is_fence = line.starts_with(b"~~~");
                if is_in_code || is_fence || is_in_fence {
                    is_in_fence ^= is_fence;
                    i = (end + 1).min(bytes.len());
                    continue;
                }
            }
            match bytes[i] {
                // `{@link a}`
                b'{' if bytes.get(i + 1) == Some(&b'@') => {
                    i = strings::index_of_char_usize(&bytes[i..], b'}')
                        .map_or(bytes.len(), |at| i + at + 1);
                }
                b'\\' => i += 2,
                b'`' => i = end_of_inline_code(&bytes, i),
                // A paragraph ends here.
                b'\n' if bytes.get(i + 1) == Some(&b'\n') => {
                    opener = None;
                    i += 1;
                }
                byte if byte == from[0] => {
                    let len = (bytes[i..].iter()).take_while(|it| **it == byte).count();
                    let is_delimiter = len == from.len();
                    if is_delimiter
                        && let Some(start) = opener
                        && can_delimit_emphasis(&bytes, i, i + len, Delimiter::Closing)
                    {
                        for at in [start, i] {
                            bytes[at..at + len].copy_from_slice(to);
                        }
                        has_changed = true;
                        opener = None;
                    } else if is_delimiter
                        && can_delimit_emphasis(&bytes, i, i + len, Delimiter::Opening)
                    {
                        opener = Some(i);
                    }
                    i += len;
                }
                _ => i += 1,
            }
        }
    }
    if has_changed {
        Cow::Owned(bytes)
    } else {
        Cow::Borrowed(text)
    }
}

/// Capitalizes the first letter if it's an ASCII letter, except in code or a URL. Any number of leading `- ` is skipped
/// first.
pub(super) fn capitalize_first(text: &[u8]) -> Bytes<'_> {
    let starts_with = |prefix: &[u8]| {
        text.get(..prefix.len())
            .is_some_and(|start| start.eq_ignore_ascii_case(prefix))
    };
    if text.is_empty()
        || text.starts_with(b"`")
        || starts_with(b"http://")
        || starts_with(b"https://")
    {
        return Cow::Borrowed(text);
    }
    let mut remaining = text;
    while let Some(rest) = remaining.strip_prefix(b"- ") {
        remaining = rest;
    }
    let prefix_len = text.len() - remaining.len();
    if prefix_len > 0 {
        return match capitalize_first(remaining) {
            Cow::Borrowed(_) => Cow::Borrowed(text),
            Cow::Owned(capitalized) => Cow::Owned([&text[..prefix_len], &capitalized].concat()),
        };
    }
    match text.first() {
        Some(first) if first.is_ascii_lowercase() => {
            let mut result = text.to_vec();
            result[0] = first.to_ascii_uppercase();
            Cow::Owned(result)
        }
        _ => Cow::Borrowed(text),
    }
}

/// `text.replace(/([\w\p{L}])$/u, "$1.")`
pub(super) fn append_trailing_dot(text: &[u8]) -> Bytes<'_> {
    match last_char(text) {
        Some((last, _)) if last.is_alphabetic() || last.is_ascii_digit() || last == '_' => {
            Cow::Owned([text, b"."].concat())
        }
        _ => Cow::Borrowed(text),
    }
}

/// Joins a multiline type into one text: strips the `*` at the start of each line and replaces the line breaks with
/// `separator`.
fn strip_stars(text: &[u8], separator: u8) -> Vec<u8> {
    let mut result = Vec::with_capacity(text.len());
    for (index, line) in lines(text).enumerate() {
        if index == 0 {
            result.extend_from_slice(line);
            continue;
        }
        result.push(separator);
        let trimmed = strings::trim_unicode_whitespace_start(line);
        result.extend_from_slice(match trimmed.strip_prefix(b"*") {
            Some(rest) => rest.strip_prefix(b" ").unwrap_or(rest),
            None => trimmed,
        });
    }
    result
}

pub(super) fn strip_jsdoc_stars_preserve_newlines(text: &[u8]) -> Vec<u8> {
    match strings::contains_char(text, b'\n') {
        true => strip_stars(text, b'\n'),
        false => text.to_vec(),
    }
}

/// prettier-plugin-jsdoc's `convertToModernType`: `?Type` and `Type?` become `Type | null`, `*` becomes `any`,
/// `Array<T>` becomes `T[]`, `Foo.<T>` becomes `Foo<T>`, and the quotes in `import()` follow `quote_style`.
pub(super) fn normalize_type<'t>(
    type_str: &'t [u8],
    quote_style: QuoteStyle,
    stack: &Stack,
) -> Bytes<'t> {
    normalize_type_impl(type_str, Some(quote_style), stack)
}

/// Same, but keeps the quotes, for `@type`, `@typedef` and `@satisfies`.
pub(super) fn normalize_type_preserve_quotes<'t>(type_str: &'t [u8], stack: &Stack) -> Bytes<'t> {
    normalize_type_impl(type_str, None, stack)
}

fn normalize_type_impl<'t>(
    type_str: &'t [u8],
    quote_style: Option<QuoteStyle>,
    stack: &Stack,
) -> Bytes<'t> {
    if strings::contains_char(type_str, b'\n') {
        let stripped = strip_stars(type_str, b' ');
        return Cow::Owned(normalize_type_impl(&stripped, quote_style, stack).into_owned());
    }
    let trimmed = strings::trim_unicode_whitespace(type_str);
    if is_already_normalized(trimmed) {
        return Cow::Borrowed(trimmed);
    }
    let transformed = without_strings(type_str, |it| normalize_type_inner(it, stack));
    let unquoted = match quote_style {
        Some(quote_style) => {
            let quoted = normalize_type_quotes(&transformed, quote_style);
            unquote_object_property_names(&quoted).into_owned()
        }
        None => transformed,
    };
    Cow::Owned(fix_object_commas(&unquoted).into_owned())
}

/// `withoutStrings`: `transform` sees `String$N$` in place of each string.
fn without_strings(type_str: &[u8], transform: impl FnOnce(&[u8]) -> Vec<u8>) -> Vec<u8> {
    if strings::index_of_any(type_str, b"'\"").is_none() {
        // A template literal type is left as is.
        return match strings::contains_char(type_str, b'`') {
            true => type_str.to_vec(),
            false => transform(type_str),
        };
    }
    let mut originals: Vec<&[u8]> = Vec::new();
    let mut modified = Vec::with_capacity(type_str.len());
    let len = type_str.len();
    let mut i = 0;
    while i < len {
        let quote = type_str[i];
        if quote != b'"' && quote != b'\'' {
            modified.push(quote);
            i += 1;
            continue;
        }
        let start = i;
        i += 1;
        while i < len {
            if type_str[i] == b'\\' {
                i += if i + 1 < len { 2 } else { 1 };
                continue;
            }
            i += 1;
            if type_str[i - 1] == quote {
                break;
            }
        }
        modified.extend_from_slice(b"String$");
        push_number(&mut modified, originals.len());
        modified.push(b'$');
        originals.push(&type_str[start..i.min(len)]);
    }
    if strings::contains_char(&modified, b'`') {
        return type_str.to_vec();
    }
    let result = transform(&modified);

    // Put the strings back.
    const PREFIX: &[u8] = b"String$";
    let mut restored = Vec::with_capacity(result.len());
    let mut rest = &result[..];
    while let Some(at) = strings::index_of(rest, PREFIX) {
        let after = &rest[at + PREFIX.len()..];
        let digits = after
            .iter()
            .take_while(|byte| byte.is_ascii_digit())
            .count();
        let original = (digits > 0 && after.get(digits) == Some(&b'$'))
            .then(|| parse_index(&after[..digits]).and_then(|index| originals.get(index)))
            .flatten();
        match original {
            Some(original) => {
                restored.extend_from_slice(&rest[..at]);
                restored.extend_from_slice(original);
                rest = &after[digits + 1..];
            }
            None => {
                restored.extend_from_slice(&rest[..at + 1]);
                rest = &rest[at + 1..];
            }
        }
    }
    restored.extend_from_slice(rest);
    restored
}

/// `*` becomes `any`, except in a string, a template literal and a comment.
pub(super) fn replace_any_type(type_str: &[u8]) -> Bytes<'_> {
    if !strings::contains_char(type_str, b'*') {
        return Cow::Borrowed(type_str);
    }
    let mut result = Vec::with_capacity(type_str.len() + 8);
    let mut i = 0;
    while i < type_str.len() {
        let rest = &type_str[i..];
        let len = match rest[0] {
            quote @ (b'"' | b'\'' | b'`') => {
                let mut len = 1;
                while len < rest.len() && rest[len] != quote {
                    len += if rest[len] == b'\\' { 2 } else { 1 };
                }
                len + 1
            }
            b'/' if rest.starts_with(b"/*") => {
                strings::index_of(&rest[2..], b"*/").map_or(rest.len(), |at| at + 4)
            }
            b'/' if rest.starts_with(b"//") => {
                strings::index_of_char_usize(rest, b'\n').unwrap_or(rest.len())
            }
            b'*' => {
                result.extend_from_slice(b" any ");
                i += 1;
                continue;
            }
            _ => 1,
        }
        .min(rest.len());
        result.extend_from_slice(&rest[..len]);
        i += len;
    }
    Cow::Owned(result)
}

fn normalize_type_inner(type_str: &[u8], stack: &Stack) -> Vec<u8> {
    if !stack.has_room() {
        return type_str.to_vec();
    }
    let replaced = replace_any_type(type_str);
    let trimmed = strings::trim_unicode_whitespace(&replaced);
    if (trimmed.starts_with(b"\"") && trimmed.ends_with(b"\""))
        || (trimmed.starts_with(b"'") && trimmed.ends_with(b"'"))
    {
        return trimmed.to_vec();
    }
    // `... type`
    if let Some(stripped) = trimmed.strip_prefix(b"...") {
        let rest = strings::trim_unicode_whitespace_start(stripped);
        if rest.is_empty() {
            return trimmed.to_vec();
        }
        let normalized = normalize_type_inner(rest, stack);
        return match needs_parens_for_union(&normalized) {
            true => [b"...(", &normalized[..], b")"].concat(),
            false => [b"...", &normalized[..]].concat(),
        };
    }
    // `?Type`
    if let Some(rest) = trimmed.strip_prefix(b"?") {
        let inner = strings::trim_unicode_whitespace(rest);
        if !inner.is_empty() {
            return or_null(&normalize_type_core(inner, stack));
        }
    }
    // `Type?`
    if let Some(inner) = trimmed.strip_suffix(b"?")
        && !contains_quotes(trimmed)
        && !inner.is_empty()
        && !strings::contains_char(inner, b'?')
    {
        // After a function type it's about what the function returns.
        return [&normalize_type_core(inner, stack)[..], b" | null"].concat();
    }
    normalize_type_core(trimmed, stack)
}

/// `type_str | null`. `?() => void` is `(() => void) | null`: `() => void | null` is a function that can return `null`.
fn or_null(type_str: &[u8]) -> Vec<u8> {
    match ends_with_open_type(type_str) {
        true => [b"(", type_str, b") | null"].concat(),
        false => [type_str, b" | null"].concat(),
    }
}

/// Normalizes arrays, the dots before `<`, and whitespace. Each member of a union is handled separately.
fn normalize_type_core(type_str: &[u8], stack: &Stack) -> Vec<u8> {
    let trimmed = strings::trim_unicode_whitespace(type_str);
    let parts = split_at_top_level_pipe(trimmed);
    if parts.len() > 1 {
        let normalized: Vec<Vec<u8>> = parts
            .iter()
            .map(|part| normalize_type_core(strings::trim_unicode_whitespace(part), stack))
            .collect();
        return normalized.join(&b" | "[..]);
    }
    let mut converted = remove_closure_dot_generics(trimmed).into_owned();
    while let Some(next) = replace_one_array_pattern(&converted, stack) {
        converted = next;
    }
    // The result will be discarded anyway.
    if stack.ran_out() {
        return converted;
    }
    normalize_type_whitespace(&converted).into_owned()
}

/// Turns one `Array<T>` in `type_str` into `T[]`. Returns `None` if there is none.
fn replace_one_array_pattern(type_str: &[u8], stack: &Stack) -> Option<Vec<u8>> {
    if stack.ran_out() {
        return None;
    }
    let mut search_start = 0;
    while let Some(found) = strings::index_of(&type_str[search_start..], b"Array") {
        let pos = search_start + found;
        search_start = pos + 5;
        if pos > 0 {
            let prev = type_str[pos - 1];
            // The `Array` in `a.Array<T>` is another type.
            let is_member = prev == b'.' && !type_str[..pos].ends_with(b"...");
            if prev.is_ascii_alphanumeric()
                || prev == b'_'
                || prev == b'$'
                || prev > 0x7F
                || is_member
            {
                continue;
            }
        }
        let after_array = &type_str[pos + 5..];
        let inner_start = if after_array.starts_with(b".<") {
            pos + 7
        } else if after_array.starts_with(b"<") {
            pos + 6
        } else {
            continue;
        };
        let Some(end_offset) = find_matching_close_angle(&type_str[inner_start..]) else {
            continue;
        };
        let inner = normalize_type_inner(&type_str[inner_start..inner_start + end_offset], stack);
        if stack.ran_out() {
            return None;
        }
        let after = &type_str[inner_start + end_offset + 1..];
        return Some(match needs_parens_for_array(&inner) {
            true => [&type_str[..pos], b"(", &inner, b")[]", after].concat(),
            false => [&type_str[..pos], &inner, b"[]", after].concat(),
        });
    }
    None
}

/// Returns the index of the `>` that closes the `<` before `text`.
fn find_matching_close_angle(text: &[u8]) -> Option<usize> {
    let mut depth = 1i32;
    for (i, &byte) in text.iter().enumerate() {
        match byte {
            b'<' => depth += 1,
            // Not the `>` of `=>`.
            b'>' if i == 0 || text[i - 1] != b'=' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i);
                }
            }
            _ => {}
        }
    }
    None
}

/// Splits `type_str` at each `|` that isn't inside brackets of any kind.
fn split_at_top_level_pipe(type_str: &[u8]) -> Vec<&[u8]> {
    let mut parts = Vec::new();
    let mut depth = 0i32;
    let mut start = 0;
    for (i, &byte) in type_str.iter().enumerate() {
        match byte {
            b'(' | b'<' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => depth -= 1,
            b'>' if i == 0 || type_str[i - 1] != b'=' => depth -= 1,
            b'|' if depth == 0 => {
                parts.push(&type_str[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    parts.push(&type_str[start..]);
    parts
}

/// True if `trimmed` ends with the `=` of Closure's optional types.
fn has_optional_suffix(trimmed: &[u8]) -> bool {
    trimmed.ends_with(b"=") && !contains_quotes(trimmed)
}

/// For `@returns`, `@yields` and `@throws`: `type=` is `type | undefined`.
pub(super) fn normalize_type_return<'t>(
    type_str: &'t [u8],
    quote_style: QuoteStyle,
    stack: &Stack,
) -> Bytes<'t> {
    let trimmed = strings::trim_unicode_whitespace(type_str);
    if has_optional_suffix(trimmed) && trimmed.len() > 1 {
        let normalized = normalize_type(&trimmed[..trimmed.len() - 1], quote_style, stack);
        return Cow::Owned([&normalized[..], b" | undefined"].concat());
    }
    normalize_type(trimmed, quote_style, stack)
}

/// Returns the type without the `=` at its end, and whether it had one.
pub(super) fn strip_optional_type_suffix(type_str: &[u8]) -> (&[u8], bool) {
    let trimmed = strings::trim_unicode_whitespace(type_str);
    if has_optional_suffix(trimmed) {
        let inner = strings::trim_unicode_whitespace_end(&trimmed[..trimmed.len() - 1]);
        if !inner.is_empty() {
            return (inner, true);
        }
    }
    (trimmed, false)
}

/// True if `matches` is true for the text from some position outside of all brackets and strings.
fn find_top_level(type_str: &[u8], matches: impl Fn(&[u8]) -> bool) -> bool {
    let mut depth = 0i32;
    let mut prev = 0u8;
    let mut quote = None;
    for (i, &byte) in type_str.iter().enumerate() {
        if let Some(open) = quote {
            if byte == open && prev != b'\\' {
                quote = None;
            }
            prev = byte;
            continue;
        }
        if depth == 0 && matches(&type_str[i..]) {
            return true;
        }
        match byte {
            b'"' | b'\'' | b'`' => quote = Some(byte),
            b'(' | b'<' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => depth -= 1,
            b'>' if prev != b'=' => depth -= 1,
            _ => {}
        }
        prev = byte;
    }
    false
}

/// True for a function type and a conditional type, whose last part takes in any `| T` after it.
fn ends_with_open_type(type_str: &[u8]) -> bool {
    // `function(): A`
    let is_closure_function = (type_str.strip_prefix(b"function"))
        .is_some_and(|rest| strings::trim_unicode_whitespace_start(rest).starts_with(b"("));
    if is_closure_function && find_top_level(type_str, |rest| rest.starts_with(b":")) {
        return true;
    }
    find_top_level(type_str, |rest| {
        rest.starts_with(b"=>") || rest.starts_with(b" extends ")
    })
}

/// True if `type_str[]` would be something else than an array of `type_str`.
fn needs_parens_for_array(type_str: &[u8]) -> bool {
    const OPERATORS: [&[u8]; 7] = [
        b"keyof ",
        b"readonly ",
        b"unique ",
        b"infer ",
        b"asserts ",
        b"new ",
        b"abstract ",
    ];
    needs_parens_for_union(type_str)
        || ends_with_open_type(type_str)
        || OPERATORS.iter().any(|it| type_str.starts_with(it))
        || find_top_level(type_str, |rest| rest.starts_with(b"&"))
}

fn needs_parens_for_union(type_str: &[u8]) -> bool {
    find_top_level(type_str, |rest| rest.starts_with(b"|"))
}

/// `Object.<String, Number>` becomes `Object<String, Number>`.
fn remove_closure_dot_generics(type_str: &[u8]) -> Bytes<'_> {
    if !strings::contains(type_str, b".<") {
        return Cow::Borrowed(type_str);
    }
    let mut result = Vec::with_capacity(type_str.len());
    let mut quote = None;
    for (i, &byte) in type_str.iter().enumerate() {
        match quote {
            Some(open) => {
                if byte == open {
                    quote = None;
                }
            }
            None if byte == b'"' || byte == b'\'' => quote = Some(byte),
            None if byte == b'.' && type_str.get(i + 1) == Some(&b'<') => continue,
            None => {}
        }
        result.push(byte);
    }
    Cow::Owned(result)
}

fn contains_quotes(text: &[u8]) -> bool {
    strings::index_of_any(text, b"\"'").is_some()
}

/// Changes the quotes of the paths in `import()` to `quote_style`. Other quotes are kept.
fn normalize_type_quotes(type_str: &[u8], quote_style: QuoteStyle) -> Bytes<'_> {
    let (source_quote, target_quote) = match quote_style {
        QuoteStyle::Double => (b'\'', b'"'),
        QuoteStyle::Single => (b'"', b'\''),
    };
    if !strings::contains_char(type_str, source_quote) {
        return Cow::Borrowed(type_str);
    }
    let mut result = Vec::with_capacity(type_str.len());
    let len = type_str.len();
    let mut i = 0;
    while i < len {
        if !type_str[i..].starts_with(b"import(") {
            result.push(type_str[i]);
            i += 1;
            continue;
        }
        result.extend_from_slice(b"import(");
        i += 7;
        while i < len && type_str[i] == b' ' {
            result.push(b' ');
            i += 1;
        }
        if i >= len || type_str[i] != source_quote {
            continue;
        }
        result.push(target_quote);
        i += 1;
        while i < len && type_str[i] != source_quote {
            if type_str[i] == b'\\' && i + 1 < len {
                if type_str[i + 1] == source_quote {
                    result.push(source_quote);
                    i += 2;
                } else {
                    // The backslash and the character after it.
                    let char_len = first_char(&type_str[i + 1..]).map_or(1, |(_, len)| len);
                    result.extend_from_slice(&type_str[i..i + 1 + char_len]);
                    i += 1 + char_len;
                }
            } else if type_str[i] == target_quote {
                result.extend_from_slice(&[b'\\', target_quote]);
                i += 1;
            } else {
                result.push(type_str[i]);
                i += 1;
            }
        }
        if i < len {
            result.push(target_quote);
            i += 1;
        }
    }
    Cow::Owned(result)
}

/// `"userId": string` becomes `userId: string`.
fn unquote_object_property_names(type_str: &[u8]) -> Bytes<'_> {
    if !strings::contains_char(type_str, b'"') {
        return Cow::Borrowed(type_str);
    }
    let len = type_str.len();
    let mut result = Vec::with_capacity(len);
    let mut i = 0;
    while i < len {
        if type_str[i] != b'"' {
            result.push(type_str[i]);
            i += 1;
            continue;
        }
        let start = i + 1;
        i += 1;
        let mut end = None;
        while i < len {
            if type_str[i] == b'\\' && i + 1 < len {
                i += 2;
                continue;
            }
            i += 1;
            if type_str[i - 1] == b'"' {
                end = Some(i - 1);
                break;
            }
        }
        let Some(end) = end else {
            result.push(b'"');
            result.extend_from_slice(&type_str[start..]);
            continue;
        };
        let content = &type_str[start..end];
        if strings::trim_unicode_whitespace_start(&type_str[i..]).starts_with(b":")
            && content.is_ascii()
            && bun_core::lexer::is_identifier(content)
        {
            result.extend_from_slice(content);
        } else {
            result.extend_from_slice(&type_str[start - 1..=end]);
        }
    }
    Cow::Owned(result)
}

/// `fixObjectCommas`: in an object type, `; x` becomes `, x`.
fn fix_object_commas(type_str: &[u8]) -> Bytes<'_> {
    let trimmed = strings::trim_unicode_whitespace(type_str);
    if !trimmed.starts_with(b"{")
        || !trimmed.ends_with(b"}")
        || trimmed.len() < 2
        || !strings::contains_char(&trimmed[1..trimmed.len() - 1], b':')
        || !strings::contains(trimmed, b"; ")
    {
        return Cow::Borrowed(type_str);
    }
    let mut result = trimmed.to_vec();
    for i in 0..result.len().saturating_sub(2) {
        if result[i] == b';'
            && result[i + 1] == b' '
            && (result[i + 2].is_ascii_alphanumeric() || result[i + 2] == b'_')
        {
            result[i] = b',';
        }
    }
    Cow::Owned(result)
}

/// Collapses each run of whitespace into one space, and puts spaces around `|`, `&` and `=>`.
pub(super) fn normalize_type_whitespace(type_str: &[u8]) -> Bytes<'_> {
    let trimmed = strings::trim_unicode_whitespace(type_str);
    let len = trimmed.len();
    let mut result = Vec::with_capacity(len + 8);
    let mut prev_was_space = false;
    let mut i = 0;
    while i < len {
        let byte = trimmed[i];
        // A comment stays as it is, up to the end of its line.
        if byte == b'/' && trimmed.get(i + 1) == Some(&b'/') {
            let end =
                strings::index_of_char_usize(&trimmed[i..], b'\n').map_or(len, |at| i + at + 1);
            result.extend_from_slice(&trimmed[i..end]);
            i = end;
            prev_was_space = false;
            continue;
        }
        let operator_len = match byte {
            b'=' if trimmed.get(i + 1) == Some(&b'>') => 2,
            b'|' | b'&' => 1,
            _ => 0,
        };
        if operator_len > 0 {
            if !prev_was_space && !result.is_empty() {
                result.push(b' ');
            }
            result.extend_from_slice(&trimmed[i..i + operator_len]);
            i += operator_len;
            prev_was_space = trimmed
                .get(i)
                .is_some_and(|next| !next.is_ascii_whitespace());
            if prev_was_space {
                result.push(b' ');
            }
            continue;
        }
        let (char, char_len) = first_char(&trimmed[i..]).unwrap_or((' ', 1));
        if if byte < 128 {
            byte.is_ascii_whitespace()
        } else {
            char.is_whitespace()
        } {
            if !prev_was_space {
                result.push(b' ');
                prev_was_space = true;
            }
        } else {
            result.extend_from_slice(&trimmed[i..i + char_len]);
            prev_was_space = false;
        }
        i += char_len;
    }
    if result == trimmed {
        Cow::Borrowed(trimmed)
    } else {
        Cow::Owned(result)
    }
}

/// True if `text` contains nothing that `normalize_type` would change.
fn is_already_normalized(text: &[u8]) -> bool {
    !text.is_empty()
        && strings::index_of_any(text, b"?'\"{}*=&|!\n").is_none()
        && !strings::contains(text, b"Array<")
        && !strings::contains(text, b"Array.<")
        && !text.starts_with(b"...")
        && !strings::contains(text, b"  ")
}
