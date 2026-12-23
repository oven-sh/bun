//! What the JSX printer does differently in the template of an Astro component, which `crate::astro::template` lowers
//! to JSX: the nodes that have a [`Mark`] stand for something that isn't JSX.

use super::element::AnyJsxTagWithChildren;
use super::{FormatJsxChild, write_jsx_identifier};
use crate::astro::template::{Mark, Marks, ScriptParser};
use crate::html::js::{self, SourceType, Syntax};
use crate::js::format::format_node;
use crate::options::{HtmlRoot, InHtml};
use crate::prelude::*;
use crate::{format_args, write};
use std::sync::Arc;

fn marks_of(f: &Formatter<'_>) -> Option<Arc<Marks>> {
    f.options().astro_template.clone()
}

/// `replaceEndOfLine(text)`
fn write_literal(text: &[u8], f: &mut Formatter<'_>) {
    if text.is_empty() {
        return;
    }
    f.write_text(text, None);
    if bun_core::strings::contains_char(text, b'\n') {
        f.write_element(FormatElement::ExpandParent);
    }
}

/// Writes the element if it stands for something else, as the plugin's `embed` does: without the parentheses that JSX
/// on several lines gets.
pub(super) fn write_marked_element<'a>(
    element: &AnyJsxTagWithChildren<'a>,
    f: &mut Formatter<'a>,
) -> bool {
    let Some(marks) = marks_of(f) else {
        return false;
    };
    let Some(mark) = marks.get(element.expr.span().start) else {
        return false;
    };
    let opening = format_with(|f| element.fmt_opening(f));
    let closing = format_with(|f| element.fmt_closing(f));
    format_node(element.expr.as_ast_nodes(), f, |f| match mark {
        Mark::Raw(inner) => {
            let inner = format_with(|f| write_literal(inner, f));
            write!(f, [opening, inner, closing]);
        }
        Mark::Script(code, parser, span) => {
            let content = format_with(|f| {
                if !write_script(code, *parser, f) {
                    marks.fail(*span, None);
                }
            });
            write_wrapped(&opening, &content, &closing, f);
        }
        Mark::Style(code, parser, span) => {
            let in_html = InHtml {
                root: HtmlRoot::Program,
                ..InHtml::default()
            };
            let options = js::options_in_html(f.options(), in_html);
            match crate::css::document(code, *parser, &options) {
                Ok(document) => {
                    let content = format_with(|f| {
                        crate::css::embed::write_document_at_root(&document, f);
                    });
                    let content = group(&content).should_expand(true);
                    write_wrapped(&opening, &content, &closing, f);
                }
                Err(_) => marks.fail(*span, Some(*parser)),
            }
        }
        Mark::Verbatim(text) => write_literal(text, f),
        Mark::Shorthand | Mark::Backtick | Mark::AsWritten => {}
    });
    true
}

/// The plugin's `wrapContent`.
fn write_wrapped<'a>(
    opening: &impl Format<'a>,
    content: &impl Format<'a>,
    closing: &impl Format<'a>,
    f: &mut Formatter<'a>,
) {
    write!(
        f,
        [
            opening,
            indent(&format_args!(hard_line_break(), content)),
            hard_line_break(),
            closing
        ]
    );
}

fn write_script(code: &[u8], parser: ScriptParser, f: &mut Formatter<'_>) -> bool {
    let syntax = match parser {
        ScriptParser::Babel => Syntax::Babel,
        ScriptParser::BabelTs => Syntax::BabelTs,
        ScriptParser::Json => {
            let in_html = InHtml {
                root: HtmlRoot::Program,
                ..InHtml::default()
            };
            let options = js::options_in_html(f.options(), in_html);
            let mut printed = Vec::new();
            let parser = crate::json::Parser::Json;
            if crate::json::format(
                code,
                parser,
                &options,
                &mut Default::default(),
                &mut printed,
            )
            .is_err()
            {
                return false;
            }
            let lines = printed.trim_ascii_end().split(|&it| it == b'\n');
            for (index, line) in lines.enumerate() {
                if index > 0 {
                    write!(f, hard_line_break());
                }
                f.write_text(line.trim_ascii_end(), None);
            }
            return true;
        }
    };
    let in_html = InHtml {
        root: HtmlRoot::Program,
        has_babel_tree: syntax == Syntax::BabelTs,
        ..InHtml::default()
    };
    let flavor = f.options().flavor;
    js::write_program(f, code, syntax, SourceType::Unknown, in_html, flavor)
}

/// Writes what the `{}` child stands for, if anything: a comment, a doctype, or an expression after
/// `<!-- prettier-ignore -->`.
pub(super) fn write_marked_child<'a>(child: Expr<'a>, f: &mut Formatter<'a>) -> bool {
    let Some(marks) = marks_of(f) else {
        return false;
    };
    let Some(braces) = child.jsx_container_span() else {
        return false;
    };
    match marks.get(braces.start) {
        Some(Mark::Verbatim(text)) => {
            write_literal(text, f);
            true
        }
        _ => false,
    }
}

/// Writes the attribute if Astro has a shorter way to write it than JSX: `{name}` or ``name=`value` ``.
pub(super) fn write_marked_attribute<'a>(attribute: Prop<'a>, f: &mut Formatter<'a>) -> bool {
    let Some(marks) = marks_of(f) else {
        return false;
    };
    let (Some(key), Some(value)) = (attribute.key(), attribute.value()) else {
        return false;
    };
    let key = key.span(f.file());
    let has_same_name = |f: &Formatter<'a>| {
        matches!(value.kind(), ExprKind::Ident(_))
            && f.source_text().text_for(&value.span()) == f.source_text().text_for(&key)
    };
    match marks.get(key.start) {
        Some(Mark::Shorthand) => {
            if marks.allow_shorthand == Some(false) && has_same_name(f) {
                return false;
            }
            FormatJsxChild(value).fmt(f);
        }
        Some(Mark::Backtick) => {
            write_jsx_identifier(key, f);
            write!(f, ["=", value]);
        }
        // Only the quotes change, and only if the text can stay as it is between the new ones.
        Some(Mark::AsWritten) => {
            let string = f.source_text().text_for(&value.span());
            let (Some(&quote), Some(content)) = (
                string.first(),
                string.get(1..string.len().saturating_sub(1)),
            ) else {
                return false;
            };
            let preferred = f.options().jsx_quote_style.as_byte();
            let quote = match content.contains(&preferred) {
                true => quote,
                false => preferred,
            };
            let mut string = vec![quote];
            bun_core::strings::push_crlf_as_lf(&mut string, content);
            string.push(quote);
            write_jsx_identifier(key, f);
            write!(f, ["="]);
            write_literal(&string, f);
        }
        _ if marks.allow_shorthand == Some(true)
            && value.jsx_container_span().is_some()
            && has_same_name(f) =>
        {
            FormatJsxChild(value).fmt(f);
        }
        _ => return false,
    }
    true
}

/// Writes the template, which is a fragment that has no tags in Astro: the plugin's `unwrapFragmentIndent`.
pub(crate) fn write_astro_root<'a>(e: Expr<'a>, jsx: Jsx<'a>, f: &mut Formatter<'a>) {
    AnyJsxTagWithChildren { expr: e, jsx }.fmt_root(f);
}
