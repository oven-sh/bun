//! Formatters for each kind of tag.

use super::embedded::{
    embedded_options, format_embedded_js, format_type_via_formatter, is_js_ts_lang,
    update_template_depth,
};
use super::markers::list_marker;
use super::normalize::{
    append_trailing_dot, capitalize_first, normalize_markdown_emphasis, normalize_type,
    normalize_type_preserve_quotes, normalize_type_return, replace_any_type,
    strip_jsdoc_stars_preserve_newlines, strip_optional_type_suffix,
};
use super::serialize::{
    JsdocFormatter, format_default_value, is_known_tag, is_named_generic_tag,
    should_preserve_description_verbatim, should_skip_description_formatting,
    strip_default_is_suffix,
};
use super::text::{lines, trim_start_matches};
use bun_core::strings;
use bun_lint::ast::jsdoc::JSDocTag;
use std::borrow::Cow;

type Bytes<'a> = Cow<'a, [u8]>;

/// The number of spaces and tabs that `line` starts with. Another kind of whitespace can be several bytes long.
fn indentation(line: &[u8]) -> usize {
    (line.iter())
        .take_while(|byte| matches!(byte, b' ' | b'\t'))
        .count()
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum Fence {
    #[default]
    None,
    Js,
    /// A fenced block in another language than JavaScript, where a backtick means something else.
    OtherLanguage,
}

/// Tells which lines of some code are indented. Those in a template literal aren't, because that would change it.
#[derive(Default)]
struct TemplateTracker {
    depth: u32,
    fence: Fence,
}

impl TemplateTracker {
    /// True if the next line, `line`, doesn't start in a template literal.
    fn is_outside(&mut self, line: &[u8]) -> bool {
        let is_outside = self.depth == 0;
        self.depth = update_template_depth(line, self.depth);
        is_outside
    }

    /// Same, for text that can have fenced blocks of code in it.
    fn is_outside_in_text(&mut self, line: &[u8]) -> bool {
        let text = strings::trim_unicode_whitespace(line);
        // In a template literal it's text.
        if self.depth == 0 && starts_with_fence(text) {
            self.fence = match self.fence {
                Fence::None if is_js_ts_lang(fence_language(text)) => Fence::Js,
                Fence::None => Fence::OtherLanguage,
                Fence::Js | Fence::OtherLanguage => Fence::None,
            };
            return true;
        }
        self.fence == Fence::OtherLanguage || self.is_outside(line)
    }
}

/// Returns `text` without the indentation that all its lines share, removing at most `base_indent` columns.
fn dedent_lines(text: &[u8], base_indent: usize) -> Vec<u8> {
    let min_indent = lines(text)
        .filter(|line| !strings::is_all_unicode_whitespace(line))
        .map(indentation)
        .chain(std::iter::once(base_indent))
        .min()
        .unwrap_or(0);
    let mut result = Vec::with_capacity(text.len());
    for (index, line) in lines(text).enumerate() {
        if index > 0 {
            result.push(b'\n');
        }
        if !strings::is_all_unicode_whitespace(line) {
            result.extend_from_slice(
                line.get(min_indent..)
                    .unwrap_or_else(|| strings::trim_unicode_whitespace_start(line)),
            );
        }
    }
    result
}

/// Returns `code` without the indentation that all its lines share. The lines in a template literal don't count, and stay
/// as they are: [`JsdocFormatter::push_formatted_code_lines`] doesn't indent them.
fn dedent_code(code: &[u8]) -> Vec<u8> {
    let mut tracker = TemplateTracker::default();
    let lines_with_indent: Vec<(&[u8], Option<usize>)> = lines(code)
        .map(|line| {
            let counts =
                tracker.is_outside_in_text(line) && !strings::is_all_unicode_whitespace(line);
            (line, counts.then(|| indentation(line)))
        })
        .collect();
    let indent = lines_with_indent.iter().filter_map(|it| it.1).min();
    let mut result = Vec::with_capacity(code.len());
    for (index, (line, own_indent)) in lines_with_indent.iter().enumerate() {
        if index > 0 {
            result.push(b'\n');
        }
        let start = own_indent.and(indent).unwrap_or(0);
        result.extend_from_slice(line.get(start..).unwrap_or(line));
    }
    result
}

/// Returns the description `raw` of a tag, without the indentation that its lines share.
pub(super) fn dedent_description(raw: &[u8]) -> Vec<u8> {
    let raw = strings::trim_unicode_whitespace_end(raw);
    // The description starts on the line after the tag's.
    let first_line = (strings::split(raw, b"\n").skip(1))
        .find(|line| !strings::is_all_unicode_whitespace(line))
        .filter(|_| trim_start_matches(raw, |c| c == ' ').starts_with(b"\n"));
    if first_line.is_some() {
        let dedented = dedent_lines(raw, usize::MAX);
        return strings::trim_unicode_whitespace(&dedented).to_vec();
    }
    let raw = strings::trim_unicode_whitespace_start(raw);
    let Some((first, rest)) = strings::split_once_char(raw, b'\n') else {
        return raw.to_vec();
    };
    let shared = lines(rest)
        .filter(|line| !strings::is_all_unicode_whitespace(line))
        .map(indentation)
        .min();
    // Four more columns make a block of code, but only in another paragraph. Otherwise the lines line up with the first.
    let is_next_paragraph = lines(rest)
        .next()
        .is_some_and(strings::is_all_unicode_whitespace);
    let indent = match shared {
        Some(shared)
            if shared >= 4 && is_next_paragraph && !has_fence(rest) && !starts_with_list(rest) =>
        {
            shared - 4
        }
        _ => usize::MAX,
    };
    [first, b"\n", &dedent_lines(rest, indent)].concat()
}

/// Returns the description `raw` with its empty lines and indentation if those mean something in Markdown: there are
/// several paragraphs, code or a nested list. prettier-plugin-jsdoc drops them after most tags.
fn description_with_blocks(raw: &[u8]) -> Option<Vec<u8>> {
    let description = dedent_description(raw);
    if !strings::contains_char(&description, b'\n') {
        return None;
    }
    let has_blocks = lines(&description).any(|line| {
        let text = strings::trim_unicode_whitespace_start(line);
        text.is_empty()
            || starts_with_fence(text)
            || (text.len() < line.len() && list_marker(text).is_some())
    });
    has_blocks.then_some(description)
}

/// True if the first line of `text` that isn't empty is in a list.
fn starts_with_list(text: &[u8]) -> bool {
    lines(text)
        .find(|line| !strings::is_all_unicode_whitespace(line))
        .is_some_and(|line| list_marker(line).is_some())
}

fn has_fence(text: &[u8]) -> bool {
    lines(text).any(|line| starts_with_fence(strings::trim_unicode_whitespace_start(line)))
}

/// Removes up to `columns` columns of indentation from each line.
fn unindent_lines(text: &[u8], columns: usize) -> Vec<u8> {
    let mut result = Vec::with_capacity(text.len());
    for (index, line) in strings::split(text, b"\n").enumerate() {
        if index > 0 {
            result.push(b'\n');
        }
        result.extend_from_slice(&line[indentation(line).min(columns)..]);
    }
    result
}

/// Splits `text` before the line at `index`.
fn split_at_line(text: &[u8], index: usize) -> (&[u8], &[u8]) {
    if index == 0 {
        return (b"", text);
    }
    let mut breaks = (text.iter().enumerate()).filter(|(_, byte)| **byte == b'\n');
    match breaks.nth(index - 1) {
        Some((at, _)) => (&text[..at], &text[at + 1..]),
        None => (text, b""),
    }
}

/// The text after the fence that `line` starts with.
fn fence_language(line: &[u8]) -> &[u8] {
    strings::trim_unicode_whitespace(trim_start_matches(line, |c| c == '`' || c == '~'))
}

pub(super) fn starts_with_fence(text: &[u8]) -> bool {
    text.starts_with(b"```") || text.starts_with(b"~~~")
}

/// If `text` starts with a fenced block of code that has no language, returns where the block ends.
pub(super) fn end_of_fence_without_language(text: &[u8]) -> Option<usize> {
    if !starts_with_fence(text) {
        return None;
    }
    let is_fence = |line: &[u8]| line.iter().all(|byte| *byte == text[0]);
    let mut end = 0;
    let mut opening = None;
    for line in strings::split(text, b"\n") {
        let fence = strings::trim_unicode_whitespace(line);
        match opening {
            None if is_fence(fence) => opening = Some(fence.len()),
            None => return None,
            Some(length) if fence.len() >= length && is_fence(fence) => {
                return Some(end + line.len());
            }
            Some(_) => {}
        }
        end += line.len() + 1;
    }
    None
}

/// True if there's an empty line between a tag and `raw`, the text that follows it.
fn starts_with_blank_line(raw: &[u8]) -> bool {
    let rest = trim_start_matches(raw, |c| c == ' ');
    rest.starts_with(b"\n\n") || rest.starts_with(b"\n \n")
}

/// `- text` is `(true, text)`.
fn split_dash(text: &[u8]) -> (bool, &[u8]) {
    match text.strip_prefix(b"- ") {
        Some(rest) => (true, rest),
        None if text == b"-" => (true, b""),
        None => (false, text),
    }
}

/// Appends `. Default is `value``.
fn push_default(out: &mut Vec<u8>, value: &[u8]) {
    let last_line = strings::last_index_of_char(out, b'\n').map_or(0, |at| at + 1);
    let last_paragraph = strings::last_index_of(out, b"\n\n").map(|at| at + 2);
    let ends_with_code =
        starts_with_fence(strings::trim_unicode_whitespace_start(&out[last_line..]))
            || last_paragraph.is_some_and(|at| indentation(&out[at..]) >= 4);
    if ends_with_code {
        out.extend_from_slice(b"\n\n");
    } else if !out.is_empty() {
        out.extend_from_slice(if matches!(out.last(), Some(b'.' | b'!' | b'?')) {
            b" "
        } else {
            b". "
        });
    }
    out.extend_from_slice(b"Default is `");
    out.extend_from_slice(value);
    out.push(b'`');
}

impl JsdocFormatter<'_> {
    pub(super) fn format_example_tag(&mut self, normalized_kind: &[u8], tag: JSDocTag<'_>) {
        let raw_text = tag.comment().parsed_preserving_whitespace();
        let text = trim_start_matches(&raw_text, |c| c == ' ');
        let is_on_next_line = text.starts_with(b"\n");
        let code = strings::trim_unicode_whitespace(text);
        let out = self.content_lines.begin_line();
        out.push(b'@');
        out.extend_from_slice(normalized_kind);
        // A caption stays on the tag's line.
        const END: &[u8] = b"</caption>";
        if let Some(rest) = code.strip_prefix(b"<caption>")
            && let Some(end) = strings::index_of(rest, END)
        {
            out.extend_from_slice(b" <caption>");
            out.extend_from_slice(&rest[..end + END.len()]);
            let rest = &rest[end + END.len()..];
            return self.format_example_code(rest.strip_prefix(b"\n").unwrap_or(rest), true);
        }
        self.format_example_code(
            match is_on_next_line {
                true => text,
                false => code,
            },
            is_on_next_line,
        );
    }

    /// Pushes the lines of formatted code. Lines inside a template literal aren't indented.
    fn push_formatted_code_lines(&mut self, code: &[u8], indent: &[u8]) {
        let mut tracker = TemplateTracker::default();
        for line in lines(code) {
            let is_outside = tracker.is_outside(line);
            let out = self.content_lines.begin_line();
            if !line.is_empty() && is_outside {
                out.extend_from_slice(indent);
            }
            out.extend_from_slice(line);
        }
    }

    fn push_raw_code_lines(&mut self, code: &[u8], indent: &[u8]) {
        let mut tracker = TemplateTracker::default();
        let mut fence_indent = 0;
        for line in lines(code) {
            // The indentation can be part of another language.
            let was_in_other_language = tracker.fence == Fence::OtherLanguage;
            tracker.is_outside_in_text(line);
            let is_code = was_in_other_language && tracker.fence == Fence::OtherLanguage;
            if !is_code {
                fence_indent = indentation(line);
            }
            let content = if strings::is_all_unicode_whitespace(line) {
                b""
            } else if self.options.keep_unparsable_example_indent {
                line
            } else if is_code {
                &line[indentation(line).min(fence_indent)..]
            } else {
                strings::trim_unicode_whitespace(line)
            };
            let out = self.content_lines.begin_line();
            if !content.is_empty() {
                out.extend_from_slice(indent);
                out.extend_from_slice(content);
            }
        }
    }

    /// If `should_dedent`, the lines of `text` don't keep the indentation that they share.
    fn format_example_code(&mut self, text: &[u8], should_dedent: bool) {
        // All lines of these are indented once they're formatted..
        let code = match should_dedent {
            true => Cow::Owned(dedent_lines(text, usize::MAX)),
            false => Cow::Borrowed(text),
        };
        let code = strings::trim_unicode_whitespace(&code);
        // .. but not the lines in a template literal if they're JavaScript.
        let js = match should_dedent {
            true => Cow::Owned(dedent_code(text)),
            false => Cow::Borrowed(text),
        };
        let js = strings::trim_unicode_whitespace(&js);
        if code.is_empty() {
            return;
        }
        // Three backticks also parse as JavaScript, so check for fences first.
        let (first_line, rest) =
            strings::split_once_char(code, b'\n').unwrap_or((code, b"".as_slice()));
        // The last line that starts with such a fence.
        let closing = match starts_with_fence(first_line) {
            true => lines(rest)
                .enumerate()
                .filter(|(_, line)| {
                    strings::trim_unicode_whitespace_start(line).starts_with(&first_line[..3])
                })
                .map(|(index, _)| index)
                .last(),
            false => None,
        };
        if let Some(closing) = closing {
            let js_rest = strings::split_once_char(js, b'\n').map_or(b"".as_slice(), |it| it.1);
            let (inner_code, closing_fence_and_rest) = split_at_line(rest, closing);
            // The fence that starts the block isn't indented anymore.
            let fence_indent = indentation(closing_fence_and_rest);
            return self.format_example_fenced_block(
                first_line,
                &dedent_lines(inner_code, fence_indent),
                split_at_line(js_rest, closing).0,
                &unindent_lines(closing_fence_and_rest, fence_indent),
            );
        }
        let indent = self.code_indent();
        let effective_width = self.wrap_width.saturating_sub(self.code_indent_width());
        // `Config:` is a label, and three backticks are a template literal without text and the start of another.
        let mut tracker = TemplateTracker::default();
        let is_text_with_fence = lines(code).any(|line| {
            tracker.is_outside(line)
                && starts_with_fence(strings::trim_unicode_whitespace_start(line))
        });
        // Text that isn't code can still parse as code. In that case the output has many more lines than the input.
        match format_embedded_js(js, effective_width, self.format_options)
            .filter(|_| !is_text_with_fence)
            .filter(|formatted| lines(formatted).count() <= lines(code).count() * 2 + 1)
        {
            Some(formatted) => self.push_formatted_code_lines(&formatted, indent),
            None => self.push_raw_code_lines(code, indent),
        }
    }

    fn format_example_fenced_block(
        &mut self,
        lang_line: &[u8],
        inner_code: &[u8],
        inner_js: &[u8],
        closing_fence_and_rest: &[u8],
    ) {
        let indent = self.code_indent();
        let effective_width = self.wrap_width.saturating_sub(self.code_indent_width());
        self.content_lines.push([indent, lang_line].concat());
        if !inner_code.is_empty() {
            if !is_js_ts_lang(fence_language(lang_line)) {
                // The indentation can be part of the language.
                self.push_lines_with_indent(inner_code, indent);
            } else {
                match format_embedded_js(inner_js, effective_width, self.format_options) {
                    Some(formatted) => self.push_formatted_code_lines(&formatted, indent),
                    None => self.push_raw_code_lines(inner_code, indent),
                }
            }
        }
        self.push_lines_with_indent(closing_fence_and_rest, indent);
    }

    fn push_lines_with_indent(&mut self, text: &[u8], indent: &[u8]) {
        for line in lines(text) {
            let out = self.content_lines.begin_line();
            if !strings::is_all_unicode_whitespace(line) {
                out.extend_from_slice(indent);
                out.extend_from_slice(line);
            }
        }
    }

    /// Appends ` {type}` to `tag_line`.
    fn push_type(&self, tag_line: &mut Vec<u8>, type_str: &[u8], has_no_space_before_type: bool) {
        // `@type{{` gets its space.
        if !has_no_space_before_type || type_str.starts_with(b"{") {
            tag_line.push(b' ');
        }
        tag_line.extend_from_slice(if self.options.bracket_spacing {
            b"{ "
        } else {
            b"{"
        });
        tag_line.extend_from_slice(type_str);
        tag_line.extend_from_slice(if self.options.bracket_spacing {
            b" }"
        } else {
            b"}"
        });
    }

    /// Pushes `description`, wrapped and indented.
    fn push_wrapped_desc(&mut self, description: &[u8]) {
        if self.push_fence_without_language(description) {
            return;
        }
        let wrapped = self.wrap_text(description, self.indented_width(), 0);
        self.push_indented_desc(Self::CONTINUATION_INDENT, &wrapped);
    }

    /// Same, but drops a leading empty line, for callers that already pushed one.
    fn push_wrapped_desc_after_blank_line(
        &mut self,
        description: &[u8],
        indent: &[u8],
        width: usize,
    ) {
        if indent == Self::CONTINUATION_INDENT && self.push_fence_without_language(description) {
            return;
        }
        let wrapped = self.wrap_text(description, width, 0);
        self.push_indented_desc(indent, wrapped.strip_prefix(b"\n").unwrap_or(&wrapped));
    }

    /// Pushes `description` with the block of code that it starts with as it is, if that has no language. Otherwise the
    /// code would lose its fence, and with that what sets it off from the tag.
    fn push_fence_without_language(&mut self, description: &[u8]) -> bool {
        let Some(end) = end_of_fence_without_language(description) else {
            return false;
        };
        self.push_indented_desc(Self::CONTINUATION_INDENT, &description[..end]);
        let rest = strings::trim_unicode_whitespace(&description[end..]);
        if !rest.is_empty() {
            self.content_lines.push_empty();
            self.push_wrapped_desc(rest);
        }
        true
    }

    /// Pushes `prefix` followed by `description`, wrapped, with every line but the first indented.
    fn push_desc_after(&mut self, prefix: &[u8], description: &[u8]) {
        let tag_string_length = strings::element_length_utf8_into_utf16(prefix)
            .saturating_sub(Self::CONTINUATION_INDENT.len());
        let wrapped = self.wrap_text(description, self.indented_width(), tag_string_length);
        let out = self.content_lines.begin_line();
        out.extend_from_slice(prefix);
        for (index, line) in strings::split(&wrapped, b"\n").enumerate() {
            if index > 0 {
                out.push(b'\n');
                if !line.is_empty() {
                    out.extend_from_slice(Self::CONTINUATION_INDENT);
                }
            }
            out.extend_from_slice(line);
        }
    }

    pub(super) fn format_type_name_comment_tag(
        &mut self,
        normalized_kind: &[u8],
        tag: JSDocTag<'_>,
        should_capitalize: bool,
        has_no_space_before_type: bool,
    ) {
        let (type_part, name_part, comment_part) = tag.type_name_comment();
        let tag_prefix_len = 1 + normalized_kind.len();
        let mut tag_line = [b"@", normalized_kind].concat();
        let mut is_type_optional = false;
        let mut normalized_type: Bytes<'_> = Cow::Borrowed(b"");
        // `@typedef{import(...)}`: the type is kept as is.
        let preserve_quotes = has_no_space_before_type;

        if let Some(type_part) = &type_part
            && !type_part.parsed().is_empty()
        {
            let raw = type_part.raw();
            let raw_inner = &raw[1..raw.len() - 1];
            let raw_was_multiline = strings::contains_char(raw_inner, b'\n');
            let (type_to_normalize, type_optional) = strip_optional_type_suffix(type_part.parsed());
            is_type_optional = type_optional;
            normalized_type = match preserve_quotes {
                true => normalize_type_preserve_quotes(type_to_normalize, self.stack),
                false => normalize_type(type_to_normalize, self.quote_style(), self.stack),
            };
            if !preserve_quotes {
                let is_multiline = strings::contains_char(type_to_normalize, b'\n');
                let was_multiline = raw_was_multiline || is_multiline;
                // A multiline type goes to the formatter with its line breaks, so the formatter keeps them.
                let formatter_input: Vec<u8> = match was_multiline {
                    true => {
                        let stripped = strip_jsdoc_stars_preserve_newlines(if is_multiline {
                            type_to_normalize
                        } else {
                            raw_inner
                        });
                        replace_any_type(&stripped).into_owned()
                    }
                    false => normalized_type.to_vec(),
                };
                let input_has_line_break = strings::contains_char(&formatter_input, b'\n');
                let type_options = embedded_options(self.format_options, self.wrap_width);
                match format_type_via_formatter(&formatter_input, &type_options) {
                    // It's on one line now, and that line is too long.
                    Some(formatted)
                        if was_multiline
                            && input_has_line_break
                            && !strings::contains_char(&formatted, b'\n')
                            && tag_prefix_len + 3 + formatted.len() > self.wrap_width =>
                    {
                        normalized_type = Cow::Owned(formatter_input);
                    }
                    Some(formatted) => normalized_type = Cow::Owned(formatted),
                    None if was_multiline && input_has_line_break => {
                        normalized_type = Cow::Owned(formatter_input)
                    }
                    None => {}
                }
            }
        }

        // The name and the default value.
        let mut name: Bytes<'_> = Cow::Borrowed(b"");
        let mut default_value: Option<&[u8]> = None;
        if let Some(name_part) = &name_part {
            let raw = name_part.raw();
            name = Cow::Borrowed(raw);
            if is_type_optional && !raw.starts_with(b"[") {
                name = Cow::Owned([b"[", raw, b"]"].concat());
            } else if raw.starts_with(b"[")
                && raw.ends_with(b"]")
                && let Some(equals) = strings::index_of_char_usize(raw, b'=')
            {
                let value = strings::trim_unicode_whitespace(&raw[equals + 1..raw.len() - 1]);
                name = Cow::Owned(match value {
                    b"" => [b"[", &raw[1..equals], b"]"].concat(),
                    _ => [b"[", &raw[1..equals], b"=", value, b"]"].concat(),
                });
                default_value = Some(value).filter(|value| !value.is_empty());
            }
        }

        if !normalized_type.is_empty() {
            self.push_type(&mut tag_line, &normalized_type, has_no_space_before_type);
        }
        if !name.is_empty() {
            tag_line.push(b' ');
            tag_line.extend_from_slice(&name);
        }

        let desc_with_whitespace = comment_part.parsed_preserving_whitespace();
        let desc = strings::trim_unicode_whitespace(&desc_with_whitespace);
        let desc: Bytes<'_> =
            match starts_with_fence(desc) || starts_with_blank_line(&desc_with_whitespace) {
                true => Cow::Owned(dedent_description(&desc_with_whitespace)),
                false => Cow::Borrowed(desc),
            };
        let desc_normalized = normalize_markdown_emphasis(&desc);
        let desc_raw = strings::trim_unicode_whitespace(&desc_normalized);

        // After a multiline type, the description goes on its own lines.
        if strings::contains_char(&tag_line, b'\n') {
            self.content_lines.push(tag_line);
            if !desc_raw.is_empty() {
                self.push_wrapped_desc(desc_raw);
            }
            return;
        }

        // The default of `@template [T=Value]` is syntax.
        let default_value_for_desc = default_value
            .filter(|_| self.options.add_default_to_description && normalized_kind != b"template");
        let desc_raw = match default_value_for_desc {
            Some(_) => strings::trim_unicode_whitespace(strip_default_is_suffix(desc_raw)),
            None => desc_raw,
        };
        if desc_raw.is_empty() && default_value.is_none() {
            self.content_lines.push(tag_line);
            return;
        }
        if starts_with_fence(desc_raw)
            || (starts_with_blank_line(&desc_with_whitespace) && !desc_raw.is_empty())
        {
            self.content_lines.push(tag_line);
            self.content_lines.push_empty();
            let mut description = desc_raw.to_vec();
            if let Some(value) = default_value_for_desc {
                push_default(&mut description, value);
            }
            self.push_wrapped_desc_after_blank_line(
                &description,
                Self::CONTINUATION_INDENT,
                self.indented_width(),
            );
            return;
        }
        let (first_line, rest_of_desc) = match strings::split_once_char(desc_raw, b'\n') {
            Some((first, rest)) => (first, Some(rest)),
            None => (desc_raw, None),
        };
        let first_text_line = strings::trim_unicode_whitespace(first_line);
        // Two spaces at the end of a line are a hard line break in Markdown.
        let first_hard_break = rest_of_desc.is_some() && first_line.ends_with(b"  ");
        let (has_dash, first_text) = split_dash(first_text_line);
        let first_text = if should_capitalize {
            capitalize_first(first_text)
        } else {
            Cow::Borrowed(first_text)
        };
        if first_text.is_empty() && default_value_for_desc.is_none() && rest_of_desc.is_none() {
            self.content_lines.push(tag_line);
            return;
        }
        let separator: &[u8] = if has_dash { b" - " } else { b" " };
        let remaining_desc = match rest_of_desc {
            Some(rest) => dedent_lines(
                rest,
                if first_text_line.is_empty()
                    || has_fence(rest)
                    || (rest.starts_with(b"\n") && starts_with_list(rest))
                {
                    usize::MAX
                } else {
                    0
                },
            ),
            None => Vec::new(),
        };
        let has_remaining = !strings::is_all_unicode_whitespace(&remaining_desc);
        let prefix = [&tag_line[..], separator].concat();
        let prefix_len = strings::element_length_utf8_into_utf16(&prefix);
        let one_liner_len = prefix_len
            + strings::element_length_utf8_into_utf16(&first_text)
            + match default_value_for_desc.filter(|_| !has_remaining) {
                // "Default is `" and "`", and ". " before them.
                Some(value) => 13 + value.len() + if first_text.is_empty() { 0 } else { 2 },
                None => 0,
            };

        if !has_remaining && one_liner_len <= self.wrap_width {
            let mut description = first_text.into_owned();
            match default_value_for_desc {
                Some(value) => push_default(&mut description, value),
                None if self.options.description_with_dot => {
                    description = append_trailing_dot(&description).into_owned()
                }
                None => {}
            }
            self.content_lines.push([prefix, description].concat());
            return;
        }
        // `@param {Type} name -` and the description on the next line.
        if has_dash && first_text.is_empty() && has_remaining {
            self.content_lines.push([&tag_line[..], b" -"].concat());
            let mut description = strings::trim_unicode_whitespace_end(&remaining_desc).to_vec();
            if let Some(value) = default_value_for_desc {
                push_default(&mut description, value);
            }
            self.push_wrapped_desc(&description);
            return;
        }
        let mut full_desc = first_text.into_owned();
        if has_remaining {
            if first_hard_break {
                full_desc.extend_from_slice(b"  ");
            }
            full_desc.push(b'\n');
            full_desc.extend_from_slice(&remaining_desc);
        }
        if let Some(value) = default_value_for_desc {
            // Added even if there's nothing before it.
            if full_desc.is_empty() {
                full_desc.extend_from_slice(b". ");
                full_desc.extend_from_slice(&[b"Default is `", value, b"`"].concat());
            } else {
                push_default(&mut full_desc, value);
            }
        }
        let first_word_width = strings::split_unicode_whitespace(&full_desc)
            .next()
            .map_or(0, strings::element_length_utf8_into_utf16);
        if prefix_len + first_word_width > self.wrap_width && !full_desc.starts_with(b"@") {
            if has_dash {
                tag_line.extend_from_slice(b" -");
            }
            self.content_lines.push(tag_line);
            self.push_wrapped_desc(&full_desc);
        } else {
            self.push_desc_after(&prefix, &full_desc);
        }
    }

    pub(super) fn format_type_comment_tag(
        &mut self,
        normalized_kind: &[u8],
        tag: JSDocTag<'_>,
        should_capitalize: bool,
        has_no_space_before_type: bool,
    ) {
        let (type_part, comment_part) = tag.type_comment();
        let mut tag_line = [b"@", normalized_kind].concat();
        let preserve_quotes = matches!(normalized_kind, b"type" | b"satisfies");

        if let Some(raw_type) = type_part.map(|it| it.parsed()).filter(|it| !it.is_empty()) {
            let mut normalized_type = match preserve_quotes {
                true => normalize_type_preserve_quotes(raw_type, self.stack),
                false => normalize_type_return(raw_type, self.quote_style(), self.stack),
            };
            // `@type{import('...')}` stays as it is.
            if !(preserve_quotes && has_no_space_before_type && !normalized_type.starts_with(b"{"))
            {
                let star_stripped = strings::contains_char(raw_type, b'\n')
                    .then(|| strip_jsdoc_stars_preserve_newlines(raw_type));
                let type_options = embedded_options(self.format_options, self.wrap_width);
                let formatted = format_type_via_formatter(
                    star_stripped.as_deref().unwrap_or(&normalized_type),
                    &type_options,
                );
                match (formatted, star_stripped) {
                    (Some(formatted), Some(stripped))
                        if !strings::contains_char(&formatted, b'\n') =>
                    {
                        normalized_type = Cow::Owned(stripped);
                    }
                    (Some(formatted), _) => normalized_type = Cow::Owned(formatted),
                    (None, Some(stripped)) => normalized_type = Cow::Owned(stripped),
                    (None, None) => {}
                }
            }
            self.push_type(&mut tag_line, &normalized_type, has_no_space_before_type);
        }

        let with_blocks = description_with_blocks(&comment_part.parsed_preserving_whitespace());
        let has_blocks = with_blocks.is_some();
        let parsed = with_blocks.unwrap_or_else(|| comment_part.parsed());
        let desc_normalized =
            normalize_markdown_emphasis(strings::trim_unicode_whitespace(&parsed));
        let desc_text = strings::trim_unicode_whitespace(&desc_normalized);
        if desc_text.is_empty() {
            self.content_lines.push(tag_line);
            return;
        }
        let desc_text = if should_capitalize {
            capitalize_first(desc_text)
        } else {
            Cow::Borrowed(desc_text)
        };

        // After a multiline type, a single word stays on the type's last line, and anything longer gets its own lines.
        if let Some(last_line_break) = strings::last_index_of_char(&tag_line, b'\n') {
            let last_line_width =
                strings::element_length_utf8_into_utf16(&tag_line[last_line_break + 1..]);
            if !strings::contains_char(&desc_text, b' ')
                && last_line_width + 1 + strings::element_length_utf8_into_utf16(&desc_text)
                    <= self.wrap_width
            {
                tag_line.push(b' ');
                tag_line.extend_from_slice(&desc_text);
                self.content_lines.push(tag_line);
                return;
            }
            if !starts_with_fence(&desc_text) {
                self.content_lines.push(tag_line);
                self.push_wrapped_desc(&desc_text);
                return;
            }
        }

        if starts_with_fence(&desc_text) {
            self.content_lines.push(tag_line);
            self.content_lines.push_empty();
            self.push_wrapped_desc_after_blank_line(
                &desc_text,
                Self::CONTINUATION_INDENT,
                self.indented_width(),
            );
            return;
        }
        // The dash isn't a list marker.
        let (has_dash, desc_text) = split_dash(&desc_text);
        let prefix = [&tag_line[..], if has_dash { b" - " } else { b" " }].concat();
        let prefix_len = strings::element_length_utf8_into_utf16(&prefix);
        if (!has_blocks
            && prefix_len + strings::element_length_utf8_into_utf16(desc_text) <= self.wrap_width)
            || desc_text.is_empty()
        {
            self.content_lines.push([&prefix[..], desc_text].concat());
            return;
        }
        let first_word_width = strings::split_unicode_whitespace(desc_text)
            .next()
            .map_or(0, strings::element_length_utf8_into_utf16);
        if prefix_len + first_word_width > self.wrap_width && !desc_text.starts_with(b"@") {
            self.content_lines.push(tag_line);
            self.push_wrapped_desc(desc_text);
        } else {
            self.push_desc_after(&prefix, desc_text);
        }
    }

    /// Pushes lines as they are, except that a whitespace-only line becomes empty.
    fn push_raw_lines(&mut self, text: &[u8]) {
        for line in strings::split(text, b"\n") {
            self.content_lines
                .push(if strings::is_all_unicode_whitespace(line) {
                    b""
                } else {
                    line
                });
        }
    }

    pub(super) fn format_generic_tag(
        &mut self,
        normalized_kind: &[u8],
        tag: JSDocTag<'_>,
        should_capitalize: bool,
    ) {
        let tag_line = [b"@", normalized_kind].concat();
        let raw_with_whitespace = tag.comment().parsed_preserving_whitespace();
        let has_leading_blank_line = starts_with_blank_line(&raw_with_whitespace);
        let desc_starts_on_new_line =
            trim_start_matches(&raw_with_whitespace, |c| c == ' ').starts_with(b"\n");

        let is_unknown = !is_known_tag(normalized_kind);
        let skip_formatting = should_skip_description_formatting(normalized_kind);
        let parsed = match skip_formatting || is_unknown {
            true => None,
            false => description_with_blocks(&raw_with_whitespace),
        }
        .unwrap_or_else(|| tag.comment().parsed());
        let desc_normalized =
            normalize_markdown_emphasis(strings::trim_unicode_whitespace(&parsed));
        let desc_text = strings::trim_unicode_whitespace(&desc_normalized);
        // Keeps the empty lines and the indentation.
        let raw_normalized =
            normalize_markdown_emphasis(strings::trim_unicode_whitespace(&raw_with_whitespace));
        let raw_desc = strings::trim_unicode_whitespace(&raw_normalized);
        let is_raw_multiline = strings::contains_char(raw_desc, b'\n');
        if desc_text.is_empty() {
            self.content_lines.push(tag_line);
            return;
        }

        let is_named = is_named_generic_tag(normalized_kind);
        let desc_text: Bytes<'_> = if matches!(normalized_kind, b"default" | b"defaultValue") {
            match is_raw_multiline {
                true => Cow::Borrowed(desc_text),
                false => format_default_value(desc_text, self.quote_style()),
            }
        } else if should_capitalize && is_named && !has_leading_blank_line {
            // The first word is a name. A type in braces counts as one word, including any whitespace in it.
            let name_end = match desc_text.starts_with(b"{") {
                true => find_balanced_brace_end(desc_text),
                false => strings::index_of_any(desc_text, b" \t\n\x0C\r"),
            };
            match name_end.map(|end| desc_text.split_at(end)) {
                Some((name, rest)) if !strings::is_all_unicode_whitespace(rest) => {
                    let description = strings::trim_unicode_whitespace_start(rest);
                    let gap: &[u8] = if rest.starts_with(b"\n\n") {
                        b"\n\n"
                    } else if rest.starts_with(b"\n")
                        && (starts_with_fence(description) || list_marker(description).is_some())
                    {
                        b"\n"
                    } else {
                        b" "
                    };
                    Cow::Owned([name, gap, &capitalize_first(description)].concat())
                }
                _ => Cow::Borrowed(desc_text),
            }
        } else if should_capitalize {
            capitalize_first_skip_type(desc_text)
        } else {
            Cow::Borrowed(desc_text)
        };

        if has_leading_blank_line {
            self.content_lines.push(tag_line);
            self.content_lines.push_empty();
            if skip_formatting && is_raw_multiline {
                self.push_raw_lines(raw_desc);
            } else if skip_formatting {
                self.push_wrapped_desc_after_blank_line(raw_desc, b"", self.wrap_width);
            } else {
                self.push_wrapped_desc_after_blank_line(
                    &desc_text,
                    Self::CONTINUATION_INDENT,
                    self.indented_width(),
                );
            }
            return;
        }
        // At the start of a line, `@scope/package` would be a tag.
        if matches!(normalized_kind, b"remarks" | b"privateRemarks") && !desc_text.starts_with(b"@")
        {
            self.content_lines.push(tag_line);
            self.push_wrapped_desc(&desc_text);
            return;
        }
        let prefix = [&tag_line[..], b" "].concat();

        // `@categoryDescription Component` and the description on the next line.
        if is_named && desc_starts_on_new_line && !skip_formatting {
            let space =
                strings::index_of_any(&desc_text, b" \t\n\x0C\r").unwrap_or(desc_text.len());
            let description = strings::trim_unicode_whitespace_start(&desc_text[space..]);
            if description.is_empty() {
                self.content_lines.push([&prefix[..], &desc_text].concat());
            } else {
                self.content_lines
                    .push([&prefix[..], &desc_text[..space]].concat());
                self.push_wrapped_desc(description);
            }
            return;
        }

        let prefix_len = strings::element_length_utf8_into_utf16(&prefix);
        let skip_wrapping = skip_formatting || is_unknown;
        if skip_wrapping && desc_starts_on_new_line {
            self.content_lines.push(tag_line);
            self.push_raw_lines(raw_desc);
            return;
        }
        let fits_on_one_line =
            prefix_len + strings::element_length_utf8_into_utf16(&desc_text) <= self.wrap_width;
        // Anything else is wrapped, which collapses line breaks and runs of spaces into one space.
        let is_plain_one_liner = fits_on_one_line
            && !strings::contains_char(&desc_text, b'\n')
            && !strings::contains(&desc_text, b"  ");
        if skip_wrapping && is_raw_multiline {
            self.content_lines.push([&prefix[..], raw_desc].concat());
        } else if is_plain_one_liner || (skip_wrapping && fits_on_one_line) {
            self.content_lines.push([&prefix[..], &desc_text].concat());
        } else if should_preserve_description_verbatim(normalized_kind) || is_unknown {
            self.content_lines.push([&prefix[..], raw_desc].concat());
        } else if skip_wrapping {
            // `@deprecated` isn't capitalized, but it's still wrapped.
            self.push_desc_after(&prefix, raw_desc);
        } else if prefix_len
            + strings::split_unicode_whitespace(&desc_text)
                .next()
                .map_or(0, strings::element_length_utf8_into_utf16)
            > self.wrap_width
            && !desc_text.starts_with(b"@")
        {
            self.content_lines.push(tag_line);
            self.push_wrapped_desc(&desc_text);
        } else {
            self.push_desc_after(&prefix, &desc_text);
        }
    }
}

/// Returns the index after the `}` that closes the `{` that `text` starts with.
fn find_balanced_brace_end(text: &[u8]) -> Option<usize> {
    let mut depth = 0u32;
    for (index, &byte) in text.iter().enumerate() {
        match byte {
            b'{' => depth += 1,
            b'}' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return Some(index + 1);
                }
            }
            _ => {}
        }
    }
    None
}

/// [`capitalize_first`], applied after the `{type}` that `text` starts with, if there is one.
fn capitalize_first_skip_type(text: &[u8]) -> Bytes<'_> {
    let Some(end) = find_balanced_brace_end(text).filter(|_| text.starts_with(b"{")) else {
        return capitalize_first(text);
    };
    match capitalize_first(strings::trim_unicode_whitespace_start(&text[end..])) {
        Cow::Borrowed(_) => Cow::Borrowed(text),
        Cow::Owned(capitalized) => Cow::Owned([&text[..end], b" ", &capitalized].concat()),
    }
}
