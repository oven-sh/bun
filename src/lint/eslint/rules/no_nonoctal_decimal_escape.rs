use bun_sort::SortByNumber;
use bun_core::strings;
use bun_lint::prelude::*;

/// Disallow `\8` and `\9` escape sequences in string literals.
pub struct NoNonoctalDecimalEscape;

const DECIMAL_ESCAPE: &Message =
    &Message::new("decimalEscape", "Don't use '{{decimalEscape}}' escape sequence.");
const REFACTOR: &Message = &Message::new(
    "refactor",
    "Replace '{{original}}' with '{{replacement}}'. This maintains the current functionality.",
);
const ESCAPE_BACKSLASH: &Message = &Message::new(
    "escapeBackslash",
    "Replace '{{original}}' with '{{replacement}}' to include the actual backslash character.",
);

fn has_decimal_escape(text: &[u8]) -> bool {
    let mut at = 0;
    while let Some(found) = text.get(at..).and_then(|rest| strings::index_of_char_usize(rest, b'\\')) {
        at += found + 1;
        if matches!(text.get(at), Some(b'8' | b'9')) {
            return true;
        }
    }
    false
}

/// `escape` is the `\8` or `\9`. `follows_null_escape` is true if a `\0` comes right before it.
fn report(escape: Span, follows_null_escape: bool, cx: &Cx<'_, NoNonoctalDecimalEscape>) {
    let original = cx.slice(escape);
    let digit = cx.slice(escape.shrink(1, 0));
    let report = cx.report(escape, DECIMAL_ESCAPE).data("decimalEscape", original);
    let report = if follows_null_escape {
        // `\08` would be a legacy octal escape.
        let both = Span::new(escape.start - 2, escape.end);
        let null_and_digit = [&b"\\u0000"[..], digit].concat();
        let escaped_digit = [&b"\\u003"[..], digit].concat();
        report
            .suggest_with(
                REFACTOR,
                &[("original", cx.slice(both)), ("replacement", &null_and_digit[..])],
                |fixer| fixer.replace(both, &null_and_digit[..]),
            )
            .suggest_with(
                REFACTOR,
                &[("original", original), ("replacement", &escaped_digit[..])],
                |fixer| fixer.replace(escape, &escaped_digit[..]),
            )
    } else {
        report.suggest_with(
            REFACTOR,
            &[("original", original), ("replacement", digit)],
            |fixer| fixer.replace(escape, digit),
        )
    };
    let escaped_backslash = [&b"\\"[..], original].concat();
    report.suggest_with(
        ESCAPE_BACKSLASH,
        &[("original", original), ("replacement", &escaped_backslash[..])],
        |fixer| fixer.replace(escape, &escaped_backslash[..]),
    );
}

/// `literal` is a string including its quotes.
fn check(literal: Span, cx: &Cx<'_, NoNonoctalDecimalEscape>) {
    let raw = cx.slice(literal);
    let (mut at, mut follows_null_escape) = (0, false);
    while let Some(&byte) = raw.get(at) {
        if byte != b'\\' {
            (at, follows_null_escape) = (at + 1, false);
            continue;
        }
        match raw.get(at + 1) {
            Some(b'8' | b'9') => {
                let start = literal.start + at as u32;
                report(Span::new(start, start + 2), follows_null_escape, cx);
                follows_null_escape = false;
            }
            // oxlint stops at a line continuation.
            Some(b'\n') if cx.language().is_oxlint() => return,
            escaped => follows_null_escape = escaped == Some(&b'0'),
        }
        at += 2;
    }
}

impl Rule for NoNonoctalDecimalEscape {
    const META: Meta = Meta::eslint("no-nonoctal-decimal-escape", Kind::Suggestion)
        .has_suggestions()
        .recommended();
    const ON: On = On::new().exprs(&[ExprTag::String]).finish();
    /// Start offsets of the strings with such an escape that are expressions.
    type State<'a> = Vec<u32>;

    fn new(_: &Options) -> Self {
        NoNonoctalDecimalEscape
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<Vec<u32>> {
        let text = file.text();
        let is_decimal_escape = |at: &u32| matches!(text.get(*at as usize + 1), Some(b'8' | b'9'));
        file.backslashes().iter().any(is_decimal_escape).then(Vec::new)
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if !has_decimal_escape(e.text()) {
            return;
        }
        cx.state.push(e.span().start);
        if !e.is_jsx_text() && !e.is_jsx_tag_name() {
            check(e.span(), cx);
        }
    }

    // Checks the strings that aren't expressions: keys, module specifiers, literal types.
    fn finish(&self, cx: &mut Cx<'_, Self>) {
        cx.state.sort_numbers();
        for token in cx.file().tokens() {
            if token.kind() == TokenKind::String
                && has_decimal_escape(token.text())
                && cx.state.binary_search(&token.start()).is_err()
            {
                check(token.span(), cx);
            }
        }
    }
}
