use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint_oxlint::ast_util::plain;
use crate::unicorn::is_jsx_attribute_string;

/// Enforces a convention of using Unicode escapes instead of hexadecimal escapes for consistency and clarity.
pub struct NoHexEscape;

const NO_HEX_ESCAPE: &Message =
    &Message::new("", "Use Unicode escapes instead of hexadecimal escapes.");

impl Rule for NoHexEscape {
    const META: Meta =
        Meta::oxlint(Plugin::Unicorn, "no-hex-escape", Kind::Suggestion).fixable(Fixable::Code);
    const ON: On = On::new()
        .exprs(&[ExprTag::Template, ExprTag::Regex])
        .string_literals();
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        NoHexEscape
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        let text = file.text();
        strings::contains(
            text.get(strings::index_of_char_usize(text, b'\\')?..)?,
            b"\\x",
        )
        .then_some(())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        match e.tag() {
            ExprTag::Template => self.template(e, cx),
            ExprTag::Regex => self.regex(e, cx),
            _ => {}
        }
    }

    fn string_literal<'a>(&self, literal: Literal<'a>, cx: &mut Cx<'a, Self>) {
        // The reported span includes the quotes.
        // An attribute of a JSX element has no escapes.
        let is_attribute = matches!(literal.owner(), Node::Expr(e) if is_jsx_attribute_string(e));
        check(literal.span().shrink(1, 1), literal.span(), !is_attribute, cx);
    }
}

impl NoHexEscape {
    fn template<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Template(lit) = e.kind() else {
            return;
        };
        // Only its own quasis, because templates can nest.
        for i in 0..lit.quasi_count() {
            let start = lit.quasi_span(i).start + 1;
            let quasi = Span::new(start, start + lit.raw(i).len() as u32);
            if strings::contains(cx.slice(quasi), b"\\x") {
                if is_string_raw_tagged_template_expression(e.parent()) {
                    return;
                }
                // A tag can read the source text.
                let is_tagged = matches!(e.parent(), Node::Expr(it) if it.tag() == ExprTag::TaggedTemplate);
                check(quasi, quasi, !is_tagged, cx);
            }
        }
    }

    fn regex<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Regex(regex) = e.kind() else {
            return;
        };
        let (pattern, start) = (regex.pattern(), e.span().start + 1);
        let mut at = 0;
        while let Some(found) = pattern
            .get(at..)
            .and_then(|rest| strings::index_of_char_usize(rest, b'\\'))
        {
            at += found;
            // `\x` without two digits is just an `x`.
            if let Some([b'\\', b'x', digits @ ..]) = pattern.get(at..at + 4)
                && digits.iter().all(u8::is_ascii_hexdigit)
            {
                let span = Span::new(start + at as u32, start + at as u32 + 4);
                let report = cx.report(span, NO_HEX_ESCAPE).called_with(e);
                report.fix(|fixer| fixer.replace(span, [b"\\u00", digits].concat()));
            }
            at += 2;
        }
    }
}

/// `escapes` is the span of the text that has the escapes. `is_safe` is false if something depends on how it's written.
fn check<'a>(escapes: Span, report_span: Span, is_safe: bool, cx: &Cx<'a, NoHexEscape>) {
    if let Some(fixed) = check_escape(cx.slice(escapes)) {
        // oxlint's fix replaces the quotes too.
        let (before, after) = (
            Span::new(report_span.start, escapes.start),
            Span::new(escapes.end, report_span.end),
        );
        let fixed = [cx.slice(before), &fixed, cx.slice(after)].concat();
        cx.report(report_span, NO_HEX_ESCAPE)
            .fix_where_safe(|| is_safe, |fixer| fixer.replace(report_span, fixed));
    }
}

/// Returns `value` with each `\x` replaced by `\u00`, if it has one.
fn check_escape(value: &[u8]) -> Option<Vec<u8>> {
    let mut fixed = Vec::new();
    let (mut at, mut last) = (0, 0);
    while let Some(found) = value
        .get(at..)
        .and_then(|rest| strings::index_of_char_usize(rest, b'\\'))
    {
        at += found;
        if value.get(at + 1) == Some(&b'x') {
            fixed.extend_from_slice(value.get(last..at).unwrap_or_default());
            fixed.extend_from_slice(b"\\u00");
            last = at + 2;
        }
        at += 2;
    }
    fixed.extend_from_slice(value.get(last..).filter(|_| last > 0)?);
    Some(fixed)
}

/// ``String.raw`..` ``
fn is_string_raw_tagged_template_expression(node: Node) -> bool {
    matches!(node, Node::Expr(e) if matches!(e.kind(), ExprKind::TaggedTemplate(tagged)
        if matches!(plain(tagged.callee()).map(Expr::kind), Some(ExprKind::Dot { obj, name, .. })
            if name.name().is("raw") && plain(obj).is_some_and(|it| it.is_ident("String")))))
}
