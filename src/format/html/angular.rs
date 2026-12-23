//! Angular expressions: Prettier's `language-html/embed/angular-*.js`, its `__ng_*` parsers, and what
//! `language-js/print/angular.js` prints for the nodes that aren't JavaScript expressions.
//!
//! An expression is first checked by `parser`, which accepts what Angular accepts and translates it to TypeScript. The
//! JavaScript formatter then parses and writes that. It knows from `InHtml::root` that `a | b(c)` is a pipe.

mod lexer;
mod microsyntax;
mod parser;

use super::ast::{Attribute, Flags, Id};
use super::js::{self, AngularExpression, Hug, Wrapper};
use super::map_strings::first_string;
use super::printer::Printer;
use super::utilities::{html_split, html_trim_preserve_indentation, min_indentation};
use crate::ir::element::{PrintMode, TextWidth};
use crate::options::{HtmlPlace, HtmlRoot, InHtml};
use crate::prelude::*;
use crate::write;
use bun_core::printer::json_stringify;
use bun_core::strings;
use microsyntax::Part;
use parser::{Code, Expression, Parser};

/// oxfmt leaves it as it is.
fn formats_ng_model_options(options: &FormatOptions) -> bool {
    !options.html_flavor.is_oxfmt()
}

/// oxfmt keeps the whitespace in `<pre i18n="a  b">`.
fn prints_i18n_like_text_of_element(options: &FormatOptions) -> bool {
    options.html_flavor.is_oxfmt()
}

/// What the text that Prettier parses with `__ng_directive` belongs to.
#[derive(Copy, Clone, PartialEq, Eq)]
enum MicrosyntaxHost {
    Directive,
    Block,
}

/// The `//` comment at the end of an expression.
#[derive(Copy, Clone)]
struct LineComment<'c> {
    /// Starts at the `//`. Trailing whitespace is trimmed.
    text: &'c [u8],
    /// The number of line breaks before it, up to 2. Two means there's an empty line before it.
    lines_before: u8,
}

impl<'c> LineComment<'c> {
    /// `start` is its offset in `code`.
    fn new(code: &'c [u8], start: usize) -> Self {
        // `hasNewline(text, start, { backwards: true })`, `isPreviousLineEmpty(text, start)`
        let mut before = &code[..start];
        let mut lines_before = 0;
        while lines_before < 2 {
            let line_end = before
                .iter()
                .rposition(|byte| !matches!(byte, b' ' | b'\t'))
                .map_or(0, |at| at + 1);
            match before[..line_end].split_last() {
                Some((b'\n', rest)) => before = rest,
                _ => break,
            }
            lines_before += 1;
        }
        LineComment {
            text: strings::trim_js_whitespace_end(&code[start..]),
            lines_before,
        }
    }

    fn is_prettier_ignore(self) -> bool {
        strings::trim_js_whitespace(&self.text[2..]) == b"prettier-ignore"
    }

    /// Prettier's `printTrailingComment`.
    fn write(self, f: &mut Formatter<'_>) {
        let content = format_with(|f| {
            match self.lines_before {
                0 => write!(f, space()),
                1 => write!(f, hard_line_break()),
                _ => write!(f, empty_line()),
            }
            js::write_string(self.text, f);
        });
        write!(f, [line_suffix(&content), expand_parent()]);
    }
}

/// `/^[$_a-z][\w$]*(?:-[$_a-z][\w$])*$/i.test(name)`
fn is_plain_microsyntax_key(name: &[u8]) -> bool {
    let is_start = |byte: u8| byte.is_ascii_alphabetic() || matches!(byte, b'$' | b'_');
    let is_part = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'$' | b'_');
    let Some((&first, rest)) = name.split_first() else {
        return false;
    };
    let word_len = rest.iter().take_while(|byte| is_part(**byte)).count();
    let (groups, remainder) = rest[word_len..].as_chunks::<3>();
    is_start(first)
        && remainder.is_empty()
        && groups
            .iter()
            .all(|group| matches!(*group, [b'-', start, part] if is_start(start) && is_part(part)))
}

/// Returns the `key.name` of a node in the body of an `NGMicrosyntax`, or `None` if it has no `key`.
fn key_name(part: &Part) -> Option<&[u8]> {
    match part {
        Part::Key(_) | Part::Expression { .. } => None,
        Part::KeyedExpression { key, .. } | Part::Let { key, .. } | Part::As { key, .. } => {
            Some(&key[..])
        }
    }
}

/// `isNgForOf`
fn is_ng_for_of(part: &Part, index: usize) -> bool {
    index == 1 && matches!(part, Part::KeyedExpression { key, .. } if key == b"of")
}

/// True if `code` has only what Angular considers whitespace.
fn is_blank(mut code: &[u8]) -> bool {
    loop {
        code = match code {
            [] => return true,
            [0..=b' ', rest @ ..] | [0xC2, 0xA0, rest @ ..] => rest,
            _ => return false,
        };
    }
}

/// `text.split(/\{\{(.+?)\}\}/s)`: returns a text, followed any number of times by the contents of a `{{ }}` and
/// another text.
fn split_at_interpolations(mut text: &[u8]) -> Vec<&[u8]> {
    let mut parts = Vec::new();
    while let Some(start) = strings::index_of(text, b"{{")
        && let Some(len) = text
            .get(start + 3..)
            .and_then(|rest| strings::index_of(rest, b"}}"))
            .map(|at| at + 1)
    {
        parts.push(&text[..start]);
        parts.push(&text[start + 2..start + 2 + len]);
        text = &text[start + 2 + len + 2..];
    }
    parts.push(text);
    parts
}

impl<'t, 'a> Printer<'t, 'a, '_, '_, '_> {
    /// Runs `write` and wraps its output the way `formatAttributeValue` does.
    fn write_hugged(&mut self, wrapper: Wrapper, write: impl FnOnce(&mut Self) -> bool) -> bool {
        match wrapper {
            Wrapper::Nothing => write(self),
            Wrapper::Expand => self.print_expand(true, write),
            Wrapper::Group => {
                self.out.start_group();
                let is_written = write(self);
                self.out.end_group();
                is_written
            }
        }
    }

    /// Writes `expression`, or `ignored` instead of it, followed by the output of `write_rest`, wrapped the way
    /// `formatAttributeValue` does.
    fn write_expression(
        &mut self,
        expression: &Expression,
        ignored: Option<&[u8]>,
        in_html: InHtml,
        hug: Hug,
        write_rest: &dyn for<'b> Fn(&mut Formatter<'b>),
    ) -> bool {
        match &expression.code {
            Code::TypeScript { code, display_code } => {
                let expression = AngularExpression {
                    code,
                    display_code: display_code.as_deref(),
                    ignored,
                };
                self.out.foreign(|f| {
                    js::write_angular_expression(f, &expression, in_html, hug, write_rest)
                })
            }
            // `shouldHugJsExpression` never hugs this.
            Code::Printed(printed) => self.write_hugged(hug.around_non_expression(), |printer| {
                printer.out.foreign(|f| {
                    js::write_string(ignored.unwrap_or(printed), f);
                    write_rest(f);
                });
                true
            }),
        }
    }

    /// Writes an expression that's only a part of the output.
    fn write_part(&mut self, expression: &Expression, in_html: InHtml) -> bool {
        self.write_expression(expression, None, in_html, Hug::Bare, &|_| {})
    }

    /// `__ng_action`, `__ng_binding`, `__ng_interpolation`
    fn write_chain(&mut self, code: &[u8], in_html: InHtml, hug: Hug) -> bool {
        let is_action = in_html.root == HtmlRoot::NgAction;
        let comment_start = parser::comment_start(code);
        let mut parser = Parser::new(
            code,
            comment_start.unwrap_or(code.len()),
            is_action,
            self.stack_check,
        );
        let Ok((expressions, range)) = parser.parse_chain() else {
            return false;
        };
        let comment = comment_start.map(|start| LineComment::new(code, start));
        // The comment is attached to the `NGEmptyExpression`, which doesn't print it.
        if expressions.is_empty() && comment.is_some() {
            return false;
        }
        let ignored = comment
            .filter(|comment| comment.is_prettier_ignore())
            .map(|_| &code[range]);
        if let ([expression], false) = (&expressions[..], is_action) {
            return self.write_expression(expression, ignored, in_html, hug, &|f| {
                if let Some(comment) = comment {
                    comment.write(f);
                }
            });
        }
        // An `NGEmptyExpression` or an `NGChainedExpression`.
        self.write_hugged(hug.around_non_expression(), |printer| {
            if !is_action {
                return true;
            }
            let mut is_written = true;
            match ignored {
                Some(ignored) => printer.out.foreign(|f| js::write_string(ignored, f)),
                None => {
                    printer.out.start_group();
                    if expressions.is_empty() {
                        printer.out.token("()");
                    }
                    for (index, expression) in expressions.iter().enumerate() {
                        if index > 0 {
                            printer.out.token(";");
                            printer.out.line();
                        }
                        if !expression.has_side_effect {
                            printer.out.token("(");
                        }
                        is_written = is_written && printer.write_part(expression, in_html);
                        if !expression.has_side_effect {
                            printer.out.token(")");
                        }
                    }
                    printer.out.end_group();
                }
            }
            if let Some(comment) = comment {
                printer.out.foreign(|f| comment.write(f));
            }
            is_written
        })
    }

    /// Writes an `NGMicrosyntaxKey`.
    fn write_microsyntax_key(&mut self, name: &[u8]) {
        match is_plain_microsyntax_key(name) {
            true => self.out.text(name),
            false => self.out.built_text(|out| json_stringify(name, out)),
        }
    }

    /// Writes an `NGMicrosyntaxExpression`.
    fn write_microsyntax_expression(
        &mut self,
        expression: &Expression,
        alias: Option<&[u8]>,
        in_html: InHtml,
    ) -> bool {
        let is_written = self.write_part(expression, in_html);
        if let Some(alias) = alias {
            self.out.token(" as ");
            self.write_microsyntax_key(alias);
        }
        is_written
    }

    /// `__ng_directive`
    fn write_microsyntax(
        &mut self,
        code: &[u8],
        host: MicrosyntaxHost,
        in_html: InHtml,
        hug: Hug,
    ) -> bool {
        let Ok(body) = Parser::new(code, code.len(), false, self.stack_check).parse_microsyntax()
        else {
            return false;
        };
        // `track -a` is a key and a value here. Prettier prints `"track-a"`.
        if host == MicrosyntaxHost::Block
            && body.iter().any(|part| {
                matches!(part, Part::Key(key) | Part::KeyedExpression { key, .. }
                    if strings::contains_char(key, b'-'))
            })
        {
            return false;
        }
        if let [Part::Expression { expression, alias }] = &body[..] {
            // The JavaScript formatter treats the only expression of an `NGMicrosyntax` like a binding.
            let in_html = InHtml {
                root: HtmlRoot::NgBinding,
                ..in_html
            };
            return self.write_expression(expression, None, in_html, hug, &|f| {
                let Some(alias) = alias else {
                    return;
                };
                write!(f, " as ");
                match is_plain_microsyntax_key(alias) {
                    true => write!(f, text(alias)),
                    false => f.write_built_text(|out| json_stringify(alias, out)),
                }
            });
        }
        // `isNgForOfTrack` reads the key's name on the second node and throws if there's no key.
        let has_no_key = |part: &Part| key_name(part).is_none();
        if body.get(1).is_some_and(has_no_key)
            && body
                .iter()
                .skip(2)
                .any(|part| matches!(part, Part::KeyedExpression { .. }))
        {
            return false;
        }
        self.write_hugged(hug.around_non_expression(), |printer| {
            let mut is_written = true;
            for (index, part) in body.iter().enumerate() {
                if is_ng_for_of(part, index) {
                    printer.out.token(" ");
                } else if index > 0 {
                    printer.out.token(";");
                    printer.out.line();
                }
                match part {
                    Part::Key(name) => printer.write_microsyntax_key(name),
                    Part::Expression { expression, alias } => {
                        is_written = is_written
                            && printer.write_microsyntax_expression(
                                expression,
                                alias.as_deref(),
                                in_html,
                            );
                    }
                    Part::KeyedExpression {
                        key,
                        expression,
                        alias,
                    } => {
                        let should_not_print_colon = is_ng_for_of(part, index)
                            || (body.get(1).and_then(key_name) == Some(b"of") && key == b"track")
                            || (matches!(body.first(), Some(Part::Expression { .. }))
                                && (matches!(&key[..], b"then" | b"else" | b"as")
                                    || (index == 2 && key == b"track")));
                        let attempt = printer.out.start_attempt_after_text();
                        is_written = is_written
                            && printer.write_microsyntax_expression(
                                expression,
                                alias.as_deref(),
                                in_html,
                            );
                        let Some(value) = printer.out.end_attempt_as_content(attempt, is_written)
                        else {
                            return false;
                        };
                        // `else -a` is the key `else-a`. Prettier prints it for `else: -a`.
                        let needs_colon = host == MicrosyntaxHost::Directive
                            && first_string(value, printer.out.f)
                                .is_some_and(|it| it.starts_with(b"-"));
                        printer.write_microsyntax_key(key);
                        printer
                            .out
                            .token(match should_not_print_colon && !needs_colon {
                                true => " ",
                                false => ": ",
                            });
                        (printer.out).foreign(|f| f.write_element(FormatElement::Interned(value)));
                    }
                    Part::Let { key, value } => {
                        printer.out.token("let ");
                        printer.write_microsyntax_key(key);
                        if let Some(value) = value {
                            printer.out.token(" = ");
                            printer.write_microsyntax_key(value);
                        }
                    }
                    Part::As { key, alias } => {
                        printer.write_microsyntax_key(key);
                        printer.out.token(" as ");
                        printer.write_microsyntax_key(alias);
                    }
                }
            }
            is_written
        })
    }

    /// `formatAttributeValue(code, textToDoc, { parser: "__ng_.." })`. Returns true if it was written.
    pub(crate) fn write_angular_expression(
        &mut self,
        code: &[u8],
        in_html: InHtml,
        hug: Hug,
    ) -> bool {
        match in_html.root {
            HtmlRoot::NgDirective => {
                self.write_microsyntax(code, MicrosyntaxHost::Directive, in_html, hug)
            }
            _ => self.write_chain(code, in_html, hug),
        }
    }

    /// `printAngularI18n`
    fn print_angular_i18n(&mut self, element: Id, value: &[u8]) -> bool {
        let tree = self.tree;
        let parent = &tree[element];
        self.print_expand(!strings::contains(value, b"@@"), |printer| {
            let value = strings::trim_js_whitespace(value);
            if parent.has(Flags::IS_WHITESPACE_SENSITIVE)
                && prints_i18n_like_text_of_element(printer.options.format)
            {
                // All separators in the `fill` are forced line breaks, so a plain array prints the same.
                if parent.has(Flags::IS_INDENTATION_SENSITIVE) {
                    printer.out.text(value);
                    return true;
                }
                let value = html_trim_preserve_indentation(value);
                let dedent = min_indentation(value);
                for (index, line) in strings::split(value, b"\n").enumerate() {
                    if index > 0 {
                        printer.out.hardline();
                    }
                    printer.out.text(line.get(dedent..).unwrap_or_default());
                }
                return true;
            }
            printer.out.start_fill();
            printer.out.start_item();
            for (index, word) in html_split(value).enumerate() {
                if index > 0 {
                    printer.out.end_item();
                    printer.out.start_item();
                    printer.out.line();
                    printer.out.end_item();
                    printer.out.start_item();
                }
                printer.out.text(word);
            }
            printer.out.end_item();
            printer.out.end_fill();
            true
        })
    }

    /// `printAngularInterpolation`
    fn print_angular_interpolation(&mut self, value: &[u8]) -> bool {
        let in_html = InHtml {
            root: HtmlRoot::NgInterpolation,
            place: HtmlPlace::InterpolationInAttribute,
            ..InHtml::default()
        };
        for (index, part) in split_at_interpolations(value).into_iter().enumerate() {
            if index % 2 == 0 {
                self.out.text(part);
                continue;
            }
            // Two `line`s with an `NGEmptyExpression`, which prints nothing, between them. When Prettier measures
            // whether something fits, they count as a single space.
            if is_blank(part) {
                self.out.start_group();
                self.out.token("{{");
                self.out.start_if(PrintMode::Flat, None);
                self.out
                    .foreign(|f| f.write_text(b"  ", Some(TextWidth::single(1))));
                self.out.end_if();
                self.out.softline();
                self.out.softline();
                self.out.token("}}");
                self.out.end_group();
                continue;
            }
            let attempt = self.out.start_attempt();
            self.out.start_group();
            self.out.token("{{");
            self.out.start_indent();
            self.out.line();
            let is_written = self.write_angular_expression(part, in_html, Hug::Always);
            self.out.end_indent();
            self.out.line();
            self.out.token("}}");
            self.out.end_group();
            if !self.out.end_attempt(attempt, is_written) {
                self.out.token("{{");
                self.out.text(part);
                self.out.token("}}");
            }
        }
        true
    }

    /// The printers in `embed/angular-attributes.js`. `value` has the quote entities decoded. Returns true if the
    /// attribute was written.
    pub(crate) fn embed_angular_attribute(
        &mut self,
        element: Id,
        attr: &'t Attribute<'a>,
        raw_value: &[u8],
        value: &[u8],
    ) -> bool {
        let name = attr.full_name();
        let name = &name[..];
        // Inside `ngNonBindable` it's a plain attribute, so `title="{{a}}"` is shown as it is. Prettier formats it.
        let is_bindable = !(self.tree.parent_of(element))
            .is_some_and(|parent| parent.has(Flags::HAS_OR_IS_IN_NG_NON_BINDABLE));
        let root = if (name.starts_with(b"(") && name.ends_with(b")")) || name.starts_with(b"on-") {
            Some(HtmlRoot::NgAction)
        } else if (name.starts_with(b"[") && name.ends_with(b"]"))
            || name.starts_with(b"bind-")
            || name.starts_with(b"bindon-")
            || matches!(
                name,
                b"ng-if" | b"ng-show" | b"ng-hide" | b"ng-class" | b"ng-style"
            )
            || (name == b"ng-model-options" && formats_ng_model_options(self.options.format))
        {
            Some(HtmlRoot::NgBinding)
        } else if name.starts_with(b"*") {
            Some(HtmlRoot::NgDirective)
        } else {
            None
        };
        if let Some(root) = root.filter(|_| is_bindable) {
            let in_html = InHtml {
                root,
                place: HtmlPlace::Attribute,
                ..InHtml::default()
            };
            return self.print_attribute_with(attr, |printer| {
                printer.write_angular_expression(value, in_html, Hug::Expression)
            });
        }
        // `/^i18n(?:-.+)?$/`
        if name
            .strip_prefix(b"i18n")
            .is_some_and(|rest| rest.is_empty() || (rest.len() > 1 && rest.starts_with(b"-")))
        {
            return self
                .print_attribute_with(attr, |printer| printer.print_angular_i18n(element, value));
        }
        if is_bindable && split_at_interpolations(raw_value).len() > 1 {
            return self
                .print_attribute_with(attr, |printer| printer.print_angular_interpolation(value));
        }
        false
    }

    /// `printAngularControlFlowBlockParameters`
    pub(crate) fn embed_angular_control_flow_block_parameters(
        &mut self,
        block: Id,
        parameters: Id,
    ) -> bool {
        if !matches!(
            &self.tree[block].name[..],
            b"if" | b"else if" | b"for" | b"switch" | b"case"
        ) {
            return false;
        }
        let content = self.tree[parameters].span.of(self.options.original_text);
        if strings::trim_js_whitespace(content).is_empty() {
            return false;
        }
        let in_html = InHtml {
            root: HtmlRoot::NgDirective,
            ..InHtml::default()
        };
        let attempt = self.out.start_attempt();
        let is_written =
            self.write_microsyntax(content, MicrosyntaxHost::Block, in_html, Hug::Expression);
        self.out.end_attempt(attempt, is_written)
    }

    pub(crate) fn embed_angular_let_declaration_initializer(&mut self, id: Id) -> bool {
        let tree = self.tree;
        let in_html = InHtml {
            root: HtmlRoot::NgBinding,
            ..InHtml::default()
        };
        let attempt = self.out.start_attempt();
        let is_written = self.write_angular_expression(&tree[id].value, in_html, Hug::Always);
        self.out.end_attempt(attempt, is_written)
    }
}
