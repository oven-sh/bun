//! Prettier's `language-handlebars/embed.js`, and where white space in a `<script>` or a `<style>` means something.

use crate::css::doc::Doc;
use crate::html::js::{SourceType, Syntax, write_program};
use crate::ir::element::{FormatElement, LineMode, Tag};
use crate::ir::run;
use crate::js::context::JsFormatContext;
use crate::options::{Flavor, HtmlRoot, InHtml, JavaScriptParser, LineEnding, LineWidth};
use crate::{FormatOptions, html};
use bun_core::strings;

/// An attribute's value, as `getAttribute` and `getTextValue` see it.
#[derive(Copy, Clone)]
pub(super) enum Value<'a> {
    NoAttribute,
    Text(&'a [u8]),
    Dynamic,
}

/// What `embed` returns.
pub(super) enum Embedded {
    StyleSheet(Doc<'static>),
    Script(Script),
}

/// A program that has been printed, because it's a document of `ir/`. A line break in a text is `\r\n`.
pub(super) struct Script {
    /// On lines of its own. All but the first have their indentation.
    pub(super) broken: Vec<u8>,
    /// In a group that fits on the line, unless it breaks the group.
    pub(super) flat: Option<Vec<u8>>,
}

/// `getScriptTextToDocOptions`
pub(super) fn source_type_of_script(src: Value<'_>, r#type: Value<'_>) -> Option<SourceType> {
    match (src, r#type) {
        (Value::NoAttribute, Value::Text(b"module")) => Some(SourceType::Module),
        (Value::NoAttribute, Value::NoAttribute | Value::Text(b"text/javascript")) => {
            Some(SourceType::Script)
        }
        _ => None,
    }
}

/// `textToDoc(code, { parser: "babel", __embeddedInHtml: true })`, in `indent_level` `indent`s.
pub(super) fn print_script(
    code: &[u8],
    source_type: SourceType,
    indent_level: usize,
    (options, parse_javascript): (&FormatOptions, Option<JavaScriptParser<'_>>),
) -> Option<Script> {
    let mut options = FormatOptions {
        line_ending: LineEnding::Lf,
        is_in_markdown: true,
        ..html::options_of_host(options, html::Parser::Html)
    };
    let in_html = InHtml {
        root: HtmlRoot::Program,
        ..InHtml::default()
    };
    let mut context =
        JsFormatContext::without_file(options.clone(), &crate::js::comments::NO_COMMENTS);
    context.parse_javascript = parse_javascript;
    let mut scratch = run::Scratch::default();
    let mut will_break = false;
    let root = run::write_with(context, code, &mut scratch, |f| {
        (0..indent_level).for_each(|_| f.write_element(FormatElement::Tag(Tag::StartIndent)));
        f.write_element(FormatElement::Line(LineMode::Hard));
        let start = f.elements().len();
        write_program(
            f,
            code,
            Syntax::Babel,
            source_type,
            in_html,
            Flavor::Prettier,
        );
        will_break = f.elements_from(start).will_break();
        (0..indent_level).for_each(|_| f.write_element(FormatElement::Tag(Tag::EndIndent)));
    });
    let root = root.ok()?;
    let mut print = |options: &FormatOptions| {
        let mut printed = Vec::new();
        run::print(root, code, options, &mut scratch, &mut printed).ok()?;
        printed.drain(..printed.len() - printed.trim_ascii_start().len());
        Some(printed)
    };
    // It's empty if `code` doesn't parse. Prettier prints `<a b={ {} } />` with a `{{`, which starts a mustache.
    let broken = print(&options).filter(|it| !it.is_empty() && !strings::contains(it, b"{{"))?;
    options.line_width = LineWidth(u32::MAX);
    let flat = if will_break { None } else { print(&options) };
    Some(Script { broken, flat })
}

/// The language of a `<script>` or a `<style>`, as far as white space goes.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Language {
    /// Or JSON.
    JavaScript,
    Css,
    CssWithLineComments,
    /// Lines and their indentation can be syntax.
    Other,
}

impl Language {
    pub(super) fn of(is_script: bool, r#type: Value<'_>, lang: Value<'_>) -> Self {
        let text = |value| match value {
            Value::NoAttribute => &b""[..],
            Value::Text(text) => text,
            Value::Dynamic => b"{{",
        };
        let r#type = text(r#type).to_ascii_lowercase();
        let endings = [&b"javascript"[..], b"ecmascript", b"json"];
        match (is_script, &r#type[..], text(lang)) {
            (true, b"" | b"module" | b"importmap" | b"speculationrules", b"") => Self::JavaScript,
            (true, it, b"") if endings.iter().any(|end| it.ends_with(end)) => Self::JavaScript,
            (false, b"" | b"text/css", b"" | b"css") => Self::Css,
            (false, b"", b"scss" | b"less") => Self::CssWithLineComments,
            _ => Self::Other,
        }
    }

    /// True if `code`, a script, may mean something else once its lines are indented differently.
    pub(super) fn is_changed_by_indenting(self, code: &[u8]) -> bool {
        let lines = code.trim_ascii();
        if self != Self::JavaScript {
            let blanks = &code[..code.len() - code.trim_ascii_start().len()];
            return strings::contains_char(lines, b'\n') || !blanks.ends_with(b" ");
        }
        let in_backticks = strings::index_of_char_usize(lines, b'`')
            .zip(strings::last_index_of_char(lines, b'`'))
            .map_or(&b""[..], |(first, last)| &lines[first..last]);
        strings::contains_char(in_backticks, b'\n') || strings::contains(lines, b"\\\n")
    }
}

/// Finds the strings and block comments in code that isn't parsed.
#[derive(Default, Copy, Clone)]
pub(super) struct Scanner {
    /// The quote, the `*` of a comment, or the `)` of a `url(` without quotes.
    pub(super) open: Option<u8>,
    pub(super) previous: u8,
    is_escaped: bool,
}

/// Where a byte is.
enum Place {
    Code,
    Comment,
    Quoted,
    Url,
    BehindBackslash,
}

impl Scanner {
    fn read(&mut self, byte: u8) -> Place {
        let previous = std::mem::replace(&mut self.previous, byte);
        if std::mem::replace(&mut self.is_escaped, false) {
            return Place::BehindBackslash;
        }
        let open = self.open;
        match (open, byte) {
            (Some(b'*'), b'/') if previous == b'*' => (self.open, self.previous) = (None, b'a'),
            (Some(b'*'), _) => {}
            (_, b'\\') => self.is_escaped = true,
            (Some(quote), _) if quote == byte => self.open = None,
            (None, b'*') if previous == b'/' => (self.open, self.previous) = (Some(byte), 0),
            (None, b'"' | b'\'' | b'`') => self.open = Some(byte),
            _ => {}
        }
        match open {
            None => Place::Code,
            Some(b'*') => Place::Comment,
            Some(b')') => Place::Url,
            Some(_) => Place::Quoted,
        }
    }

    /// True if `text`, which follows what has been read, may mean something else once any white space in it is a blank
    /// or a line break.
    pub(super) fn is_changed_by_filling(&mut self, text: &[u8], language: Language) -> bool {
        let is_javascript = language == Language::JavaScript;
        let mut rest = text;
        while let [byte, behind @ ..] = rest {
            let before = &text[..text.len() - rest.len()];
            let (place, next) = (self.read(*byte), behind.first().copied().unwrap_or(0));
            rest = behind;
            let is_changed = match place {
                Place::Comment => is_javascript && *byte == b'\n',
                // After `${` and `#{` a quote can start another string.
                Place::Quoted => {
                    byte.is_ascii_whitespace()
                        || (*byte, self.open) == (b'$', Some(b'`'))
                        || [*byte, next] == *b"#{"
                }
                Place::Url => byte.is_ascii_whitespace() || matches!(byte, b'"' | b'\''),
                // One blank ends `\31`.
                Place::BehindBackslash => {
                    byte.is_ascii_whitespace() || (self.open.is_none() && byte.is_ascii_hexdigit())
                }
                Place::Code if !is_javascript => {
                    let is_url = |name: &[u8; 3]| name.eq_ignore_ascii_case(b"url");
                    if *byte == b'('
                        && before.last_chunk().is_some_and(is_url)
                        && !matches!(rest.trim_ascii_start(), [b'"' | b'\'', ..])
                    {
                        self.open = Some(b')');
                    }
                    language == Language::CssWithLineComments && [*byte, next] == *b"//"
                }
                // A comment, a regular expression or an end tag in JSX.
                Place::Code if *byte == b'/' => next != b'*' || ends_with_restricted_word(before),
                Place::Code if !byte.is_ascii_whitespace() => {
                    matches!(&[*byte, next], b"++" | b"--" | b"=>")
                }
                Place::Code => {
                    let len = rest.len() - rest.trim_ascii_start().len();
                    let has_line_break =
                        *byte == b'\n' || strings::contains_char(&rest[..len], b'\n');
                    rest = &rest[len..];
                    match (has_line_break, before.last(), rest.first()) {
                        (false, ..) => ends_with_restricted_word(before),
                        (true, Some(last), Some(next)) => {
                            !b";,:?=&|{([".contains(last) && !b";,:?=&|})]".contains(next)
                        }
                        // It's kept.
                        (true, ..) => false,
                    }
                }
            };
            if is_changed {
                return true;
            }
        }
        // What follows may or may not complete a `/*`, a `*/` or an escape.
        matches!(
            (self.open, self.previous),
            (None, b'/') | (Some(b'*'), b'*')
        ) || self.is_escaped
            || (is_javascript && ends_with_restricted_word(text))
    }

    /// True if a line break after what has been read changes nothing.
    pub(super) fn takes_line_break(self, is_blank_next: bool) -> bool {
        self.open.is_none() && (is_blank_next || b"\0\t\n\x0C };,".contains(&self.previous))
    }
}

/// True if a line break after `code` ends the statement.
fn ends_with_restricted_word(code: &[u8]) -> bool {
    let words = b"accessor async break continue return throw using yield";
    strings::split(words, b" ").any(|word| code.ends_with(word))
}
