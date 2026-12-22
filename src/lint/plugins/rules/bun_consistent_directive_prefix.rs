use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Require comments that turn rules off and back on to start with the same word.
///
/// The default is `eslint`, which ESLint, oxlint and `bun lint` all understand.
pub struct ConsistentDirectivePrefix {
    prefers_oxlint: bool,
}

const OTHER_PREFIX: &Message = &Message::new("otherPrefix", "Use `{{expected}}` instead of `{{found}}`.");

/// True if a comment that consists of a prefix followed by `rest` turns rules off or on.
fn is_directive(rest: &[u8]) -> bool {
    let after = rest.strip_prefix(b"-disable").or_else(|| rest.strip_prefix(b"-enable"));
    after.is_some_and(|it| it.first().is_none_or(|next| next.is_ascii_whitespace() || *next == b'-'))
}

impl Rule for ConsistentDirectivePrefix {
    const META: Meta =
        Meta::plugin(Plugin::Bun, "consistent-directive-prefix", Kind::Suggestion).fixable(Fixable::Code).changes_comments();
    const ON: On = On::new().finish();
    no_state!();

    fn new(options: &Options) -> Self {
        ConsistentDirectivePrefix { prefers_oxlint: options.object(0).str("prefix") == Some("oxlint") }
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        let (expected, found) = if self.prefers_oxlint { ("oxlint", "eslint") } else { ("eslint", "oxlint") };
        for comment in cx.file().comments().filter(|it| it.kind() != TokenKind::Shebang) {
            let value = comment.comment_value();
            let text = value.trim_ascii_start();
            if text.strip_prefix(found.as_bytes()).is_some_and(is_directive) {
                let start = comment.comment_value_span().start + (value.len() - text.len()) as u32;
                let span = Span::new(start, start + found.len() as u32);
                let report = cx.report(span, OTHER_PREFIX).data("expected", expected).data("found", found);
                report.fix(|fixer| fixer.replace(span, expected));
            }
        }
    }
}
