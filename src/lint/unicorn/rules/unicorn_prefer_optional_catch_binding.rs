use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use smallvec::{SmallVec, smallvec};

/// Prefers omitting the catch binding parameter if it is unused.
pub struct PreferOptionalCatchBinding;

const PREFER_OPTIONAL_CATCH_BINDING: &Message =
    &Message::new("", "Prefer omitting the catch binding parameter if it is unused");

/// True if anything `pat` binds is referenced. A default value counts as a reference. Like oxlint, this ignores an
/// array's `...rest`.
fn is_param_referenced(pat: Pat) -> bool {
    let mut pending: SmallVec<[Pat; 4]> = smallvec![pat];
    while let Some(pat) = pending.pop() {
        match pat.kind() {
            PatKind::Ident(_) => {
                if pat.symbol().is_some_and(|it| it.references().next().is_some()) {
                    return true;
                }
            }
            PatKind::Object(properties) => {
                if properties.iter().any(|it| it.default().is_some()) {
                    return true;
                }
                pending.extend(properties.iter().map(PatProp::value));
            }
            PatKind::Array(elements) => {
                if elements.iter().any(|it| it.default().is_some()) {
                    return true;
                }
                pending.extend(elements.iter().filter(|it| !it.is_rest()).filter_map(PatElem::pat));
            }
            _ => {}
        }
    }
    false
}

impl Rule for PreferOptionalCatchBinding {
    const META: Meta =
        Meta::oxlint(Plugin::Unicorn, "prefer-optional-catch-binding", Kind::Suggestion).fixable(Fixable::Code);
    const ON: On = On::new().stmts(&[StmtTag::Try]);
    no_state!();

    fn new(_: &Options) -> Self {
        PreferOptionalCatchBinding
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let StmtKind::Try { param: Some(param), handler: Some(body), .. } = stmt.kind() else {
            return;
        };
        let pat = param.pat();
        if is_param_referenced(pat) {
            return;
        }
        // A pattern can throw, or run a getter. `is_param_referenced` ignores `...rest`.
        let has_comments = || {
            let around = stmt.catch_clause_span().map(|it| Span::before(it.start, body.span()));
            around.is_some_and(|it| cx.file().comments_in(it).next().is_some())
        };
        let is_safe = || pat.tag() == PatTag::Ident && !has_comments();
        cx.report(pat, PREFER_OPTIONAL_CATCH_BINDING).fix_where_safe(is_safe, |fixer| {
            // From the `(`, which is the first non-whitespace character after the `catch`, to the block.
            let after_catch = stmt.catch_clause_span()?.start + 5;
            let before_param = fixer.file().slice(Span::before(after_catch, pat.span()));
            let white_space = before_param.iter().position(|it| !it.is_ascii_whitespace()).unwrap_or(0);
            Some(fixer.remove(Span::before(after_catch + white_space as u32, body.span())))
        });
    }
}
