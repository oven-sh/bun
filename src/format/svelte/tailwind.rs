//! `prettier-plugin-tailwindcss`'s `transformSvelte`, which oxfmt also calls. It sorts the classes in `class` and the
//! other class attributes before anything is printed.

use super::ast::{Id, Kind, Span, Tree};
use crate::html::js::{EXPRESSION_JSX, EXPRESSION_TS, Parse, sorted_in_svelte};
use crate::options::ScriptLanguage;
use crate::tailwind::{Ends, Tailwind, Tidies};
use crate::text::starts_with_white_space;
use std::borrow::Cow;

/// The parts of each class attribute's value.
fn values(tree: &Tree<'_>, tailwind: &Tailwind) -> Vec<Vec<Id>> {
    let mut values = Vec::new();
    for (id, node) in tree.nodes.iter().enumerate() {
        let Kind::Element(element) = &node.kind else {
            continue;
        };
        // `<svelte:options>` isn't in the fragment anymore.
        if tree.options == Some(id as Id) {
            continue;
        }
        for &attribute in &element.attributes {
            if let Kind::Attribute { name, value } = &tree[attribute].kind
                && (*name == b"class" || tailwind.attributes.has(name))
            {
                values.push(value.parts().to_vec());
            }
        }
    }
    values
}

/// Sorts the text nodes in `tree`. Also returns `text` with the classes in strings and templates sorted, if that
/// changes anything. Offsets stay valid, because whitespace and duplicates are kept there.
pub(crate) fn sort(
    tree: &mut Tree<'_>,
    text: &[u8],
    tailwind: &Tailwind,
    (parse, language): (Parse<'_>, ScriptLanguage),
) -> Option<Vec<u8>> {
    let mut changes: Vec<(Span, Vec<u8>)> = Vec::new();
    for parts in values(tree, tailwind) {
        for (index, &part) in parts.iter().enumerate() {
            match &tree[part].kind {
                Kind::Text { raw } => {
                    let ends = Ends {
                        ignores_first: index > 0 && !starts_with_white_space(raw),
                        ignores_last: index + 1 < parts.len()
                            && bun_core::strings::trim_js_whitespace_end(raw).len() == raw.len(),
                        collapses_start: false,
                        collapses_end: false,
                    };
                    let tidies = Tidies {
                        collapses_white_space: false,
                        ..tailwind.tidies()
                    };
                    let sorted = tailwind.sorted_with(raw, ends, tidies).into_owned();
                    tree[part].kind = Kind::Text {
                        raw: Cow::Owned(sorted),
                    };
                }
                Kind::ExpressionTag(expression) => {
                    let (span, path) = match language {
                        ScriptLanguage::TypeScript => (expression.span, EXPRESSION_TS),
                        ScriptLanguage::JavaScript => (expression.span, EXPRESSION_JSX),
                    };
                    // Parenthesized so that an object literal isn't parsed as a block.
                    let wrapped = [b"(", span.of(text), b"\n)"].concat();
                    parse.call(path, &wrapped, false, &mut |file| {
                        for (at, sorted) in sorted_in_svelte(file, tailwind) {
                            let at = Span {
                                start: span.start + at.start - 1,
                                end: span.start + at.end - 1,
                            };
                            changes.push((at, sorted));
                        }
                    });
                }
                _ => {}
            }
        }
    }
    if changes.is_empty() {
        return None;
    }
    let mut sorted = text.to_vec();
    for (at, classes) in &changes {
        if let Some(slot) = sorted.get_mut(at.start as usize..at.end as usize)
            && slot.len() == classes.len()
        {
            slot.copy_from_slice(classes);
        }
    }
    Some(sorted)
}
