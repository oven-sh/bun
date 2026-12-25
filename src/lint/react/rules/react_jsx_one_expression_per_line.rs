use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use std::borrow::Cow;

/// Require one JSX element per line
pub struct JsxOneExpressionPerLine {
    allow: Allow,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum Allow {
    None,
    Literal,
    SingleChild,
    NonJsx,
}

const MOVE_TO_NEW_LINE: &Message = &Message::new("moveToNewLine", "`{{descriptor}}` must be placed on a new line");

/// A child that isn't whitespace.
#[derive(Copy, Clone)]
struct Child<'a> {
    /// `None` for text.
    node: Option<Expr<'a>>,
    span: Span,
    /// The opening tag or child that precedes it on its line.
    prev_child: Option<Span>,
}

impl Rule for JsxOneExpressionPerLine {
    const META: Meta =
        Meta::plugin(Plugin::React, "jsx-one-expression-per-line", Kind::None).fixable(Fixable::Whitespace);
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    no_state!();

    fn new(options: &Options) -> Self {
        JsxOneExpressionPerLine {
            allow: match options.object(0).str("allow") {
                Some("literal") => Allow::Literal,
                Some("single-child") => Allow::SingleChild,
                Some("non-jsx") => Allow::NonJsx,
                _ => Allow::None,
            },
        }
    }

    /// Upstream groups the children by the lines they start and end on. Those never decrease from one child to the
    /// next, so two children share a line if nothing between them counts as a line break.
    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Jsx(jsx) = e.kind() else {
            return;
        };
        let (opening_element, Some(closing_element)) = (jsx.opening_span(), jsx.closing_span()) else {
            return;
        };
        let (file, children) = (cx.file(), jsx.children());
        let is_allowed = match self.allow {
            Allow::None => false,
            Allow::NonJsx => !children.iter().any(|it| it.tag() == ExprTag::Jsx && it.jsx_container_span().is_none()),
            Allow::Literal | Allow::SingleChild => {
                children.len() == 1
                    && (self.allow == Allow::SingleChild || children.first().is_some_and(Expr::is_jsx_text))
                    && ast_utils::is_on_one_line(file, e.span())
            }
        };
        if is_allowed {
            return;
        }
        let (mut prev_child, mut last_child) = (Some(opening_element), None::<Child<'a>>);
        for child in jsx.children_with_whitespace() {
            // `\s` doesn't match everything the parser treats as whitespace.
            let (node, span) = match child {
                JsxChild::Expr(it) if it.is_jsx_text() => (None, it.span()),
                JsxChild::Expr(it) => (Some(it), it.jsx_container_span().unwrap_or_else(|| it.span())),
                JsxChild::Whitespace(span) => (None, span),
            };
            let raw = if node.is_none() { file.slice(span) } else { &b""[..] };
            if node.is_none() && strings::is_all_js_whitespace(raw) {
                if strings::contains_js_line_break(raw) {
                    prev_child = None;
                }
                continue;
            }
            // `/^\s*\n/`
            let blanks = raw.len() - strings::trim_js_whitespace_start(raw).len();
            if strings::contains_char(raw.get(..blanks).unwrap_or_default(), b'\n') {
                prev_child = None;
            }
            // The previous child isn't the last one.
            if let Some(it) = last_child {
                it.report(None, prev_child.is_some(), e, cx);
            }
            last_child = Some(Child { node, span, prev_child });
            // `/\n\s*$/`
            let blanks = raw.get(strings::trim_js_whitespace_end(raw).len()..).unwrap_or_default();
            prev_child = (!strings::contains_char(blanks, b'\n')).then_some(span);
        }
        if let Some(it) = last_child {
            it.report(prev_child.is_some().then_some(closing_element), false, e, cx);
        }
    }
}

impl<'a> Child<'a> {
    /// `next_child`: the closing tag, if it follows on the same line. `is_sibling_on_line`: another child does.
    fn report(
        self,
        next_child: Option<Span>,
        is_sibling_on_line: bool,
        parent: Expr<'a>,
        cx: &Cx<'a, JsxOneExpressionPerLine>,
    ) {
        let Child { node, span, prev_child } = self;
        if prev_child.is_none() && next_child.is_none() {
            return;
        }
        let file = cx.file();
        let report = cx.report(span, MOVE_TO_NEW_LINE).listened_on(parent);
        // This fix drops the space at the end of the text. The sibling's fix writes the `{' '}` for it, but the two touch,
        // so only one of them is applied at a time. The sibling has to go first.
        let is_last_on_line = || !(is_sibling_on_line && file.slice(span).ends_with(b" "));
        report.data("descriptor", node_descriptor(node, file.slice(span))).fix_where_safe(is_last_on_line, |fixer| {
            let mut replace_text = Vec::new();
            if let Some(prev_child) = prev_child {
                if is_space_between(file, prev_child, span) {
                    replace_text.extend_from_slice(b"\n{' '}");
                }
                replace_text.push(b'\n');
            }
            replace_text.extend_from_slice(strings::trim(file.slice(span), b" "));
            if let Some(next_child) = next_child {
                replace_text.push(b'\n');
                if is_space_between(file, span, next_child) {
                    replace_text.extend_from_slice(b"{' '}\n");
                }
            }
            fixer.replace(span, replace_text)
        });
    }
}

fn node_descriptor<'a>(n: Option<Expr<'a>>, source: &'a [u8]) -> Cow<'a, [u8]> {
    if let Some(n) = n
        && n.jsx_container_span().is_none()
        && let ExprKind::Jsx(jsx) = n.kind()
        && let Some(name) = jsx.tag()
    {
        let name: &[u8] = match name.kind() {
            ExprKind::Ident(name) => name.bytes(),
            ExprKind::This => b"this",
            // The `name` of `a:b` is a node.
            ExprKind::String(name) if strings::contains_char(name.bytes(), b':') => b"[object Object]",
            ExprKind::String(name) => name.bytes(),
            // `a.b` has no `name`.
            _ => b"undefined",
        };
        return Cow::Borrowed(name);
    }
    if !strings::contains_char(source, b'\n') {
        return Cow::Borrowed(source);
    }
    let mut descriptor = source.to_vec();
    descriptor.retain(|it| *it != b'\n');
    Cow::Owned(descriptor)
}

/// upstream's `spaceBetweenPrev` and `spaceBetweenNext`. Only text starts or ends with a space, and whatever is between
/// two children that don't touch is whitespace text: `isSpaceBetweenTokens`.
fn is_space_between(file: &File<'_>, first: Span, second: Span) -> bool {
    file.slice(first).ends_with(b" ") || file.slice(second).starts_with(b" ") || first.end != second.start
}
