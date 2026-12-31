//! Astro components. See "Astro" in `../CLAUDE.md`.

pub mod ast;
pub mod lower;
pub mod parser;
pub mod template;
mod verify;

use crate::FormatError;
use crate::html::js::{self, SourceType, Syntax};
use crate::js::context::JsFormatContext;
use crate::options::{Flavor, FormatOptions, HtmlRoot, InHtml, JavaScriptParser};
use crate::prelude::*;
use crate::range::Offsets;
use crate::syntax_error::{Message, SyntaxError};
use crate::write;
use ast::ErrorKind;

/// Appends the formatted component to `out`, the way `prettier-plugin-astro` 1.1.2 prints it with
/// `astroCompressHTML: "jsx"`. `parse_javascript` is used instead of `options.parse_javascript`.
pub fn format(
    path: &[u8],
    original: &[u8],
    options: &FormatOptions,
    parse_javascript: Option<JavaScriptParser<'_>>,
    scratch: &mut crate::Scratch,
    out: &mut Vec<u8>,
) -> Result<(), FormatError> {
    let without_bom = original.strip_prefix(crate::text::BOM).unwrap_or(original);
    let first = original.len() - without_bom.len();
    let range = Offsets::new(original, first, options);
    // The plugin has no pragma, and Prettier formats no range of a language it can't split into statements.
    if options.require_pragma
        || (range.start >= range.end && !without_bom.is_empty())
        || range.start > first
        || range.end < original.len()
    {
        out.extend_from_slice(original);
        return Ok(());
    }
    let normalized = bun_core::strings::crlf_as_lf(without_bom);
    let text = &normalized[..];
    let in_file = |message: Message, at: u32| {
        FormatError::SyntaxErrorAt(
            SyntaxError(message, at).before_normalizing_end_of_line(without_bom),
        )
    };
    let to_format_error = |error: ast::Error| match error.kind {
        ErrorKind::NestedTooDeeply => FormatError::NestedTooDeeply,
        ErrorKind::UnclosedFrontmatter => in_file(Message::UnclosedComponentScript, error.at),
        ErrorKind::UnclosedExpression => in_file(Message::UnclosedExpression, error.at),
        ErrorKind::UnclosedTag => in_file(Message::UnclosedTag, error.at),
        ErrorKind::UnclosedElement => in_file(Message::UnclosedElement, error.at),
        ErrorKind::UnclosedComment => in_file(Message::UnclosedComment, error.at),
        ErrorKind::StrayEndTag => in_file(Message::StrayEndTag, error.at),
    };
    let (tree, errors) = parser::parse(text).map_err(to_format_error)?;
    if let Some(&error) = errors.first() {
        return Err(to_format_error(error));
    }
    let host = FormatOptions {
        line_ending: options.line_ending.resolve(original),
        filepath: Some(options.filepath.clone().unwrap_or_else(|| path.into())),
        flavor: Flavor::Prettier,
        ..options.clone()
    };
    let lowered = template::lower(
        text,
        &tree,
        options.html_whitespace_sensitivity,
        options.astro.allows_shorthand,
    );
    let marks = std::sync::Arc::new(lowered.marks);
    let (code, display, has_template) = (&lowered.code, &lowered.display, !lowered.is_empty);
    let mut context =
        JsFormatContext::without_file(host.clone(), &crate::js::comments::NO_COMMENTS);
    context.parse_javascript = parse_javascript;
    let mut failure = None;
    let root = crate::ir::run::write_with(context, text, scratch, |f| {
        if let Some(frontmatter) = &tree.frontmatter {
            let script = frontmatter.code.span.of(text);
            if options.astro.skips_frontmatter {
                let source = frontmatter.span.of(text);
                f.write_text(source, None);
                if source.contains(&b'\n') {
                    f.write_element(FormatElement::ExpandParent);
                }
            } else {
                write!(f, ["---", hard_line_break()]);
                if !script.trim_ascii().is_empty() {
                    let in_html = InHtml {
                        root: HtmlRoot::Program,
                        has_babel_tree: true,
                        ..InHtml::default()
                    };
                    let (syntax, source_type) = (Syntax::BabelTs, SourceType::Module);
                    if !js::write_program(f, script, syntax, source_type, in_html, options.flavor) {
                        let at = frontmatter.code.span.start;
                        failure = Some(in_file(Message::CannotBeFormatted, at));
                        return;
                    }
                    write!(f, hard_line_break());
                }
                write!(f, "---");
            }
            if has_template {
                write!(f, empty_line());
            }
        }
        if has_template
            && !js::write_astro_template(f, code, display, std::sync::Arc::clone(&marks))
        {
            let at = tree.children.first().map_or(0, |it| it.span().start);
            failure = Some(in_file(Message::CannotBeFormatted, at));
            return;
        }
        write!(f, hard_line_break());
    })?;
    if let Some(failure) = failure {
        return Err(failure);
    }
    if let Some((content, style)) = marks.failure() {
        // The style sheet was dedented, so parse it again where it is for the position.
        let error =
            style.and_then(
                |parser| match crate::css::document(content.of(text), parser, &host) {
                    Err(FormatError::SyntaxErrorAt(SyntaxError(message, at))) => {
                        Some((message, at))
                    }
                    _ => None,
                },
            );
        let (message, at) = error.unwrap_or((Message::CannotBeFormatted, 0));
        return Err(in_file(message, content.start + at));
    }
    if original.starts_with(crate::text::BOM) {
        out.extend_from_slice(crate::text::BOM);
    }
    crate::ir::run::print(root, text, &host, scratch, out)
}

/// `text` without what `format` normalizes first.
fn prepared(text: &[u8]) -> std::borrow::Cow<'_, [u8]> {
    bun_core::strings::crlf_as_lf(text.strip_prefix(crate::text::BOM).unwrap_or(text))
}

/// For `--debug-check`. True if `after`, the formatted form of `before`, has the same content as `before`, with
/// nothing lost or added. See `verify.rs`.
#[optimize(size)]
pub fn has_same_content(
    before: &[u8],
    after: &[u8],
    options: &FormatOptions,
    parse_javascript: Option<JavaScriptParser<'_>>,
) -> bool {
    let sensitivity = options.html_whitespace_sensitivity;
    if verify::has_same_content(before, after, sensitivity) {
        return true;
    }
    if options.sort_imports.is_none() && options.jsdoc.is_none() && options.tailwind.is_none() {
        return false;
    }
    // These options change the content: two imports of one module can merge, words in a JSDoc comment can change, and
    // a duplicate class is dropped. So check the output of a run without them instead.
    let plain = FormatOptions {
        sort_imports: None,
        jsdoc: None,
        tailwind: None,
        ..options.clone()
    };
    let (mut scratch, mut formatted) = (crate::Scratch::default(), Vec::new());
    format(
        b"",
        before,
        &plain,
        parse_javascript,
        &mut scratch,
        &mut formatted,
    )
    .is_ok()
        && verify::has_same_content(before, &formatted, sensitivity)
}
