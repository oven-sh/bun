use crate::unicorn::get_preceding_indent_str;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint_oxlint::text::find_next_token_within;

/// Enforce consistent use of braces in switch case clauses.
pub struct SwitchCaseBraces {
    /// `"avoid"`, not `"always"`
    avoids: bool,
}

const EMPTY_CLAUSE: &Message = &Message::new("", "Unexpected braces in empty case clause.");
const MISSING_BRACES: &Message = &Message::new("", "Missing braces in case clause.");
const UNNECESSARY_BRACES: &Message = &Message::new("", "Unnecessary braces in case clause.");

impl Rule for SwitchCaseBraces {
    const META: Meta = Meta::oxlint(Plugin::Unicorn, "switch-case-braces", Kind::Suggestion)
        .fixable(Fixable::Code);
    const ON: On = On::new().cases();
    no_state!();

    fn new(options: &Options) -> Self {
        SwitchCaseBraces {
            avoids: options.str(0) == Some("avoid"),
        }
    }

    fn case<'a>(&self, case: Case<'a>, cx: &mut Cx<'a, Self>) {
        let Some(first) = case.body().first() else {
            return;
        };
        if let Some(body) = first.as_block()
            && case.body().len() == 1
        {
            if body.is_empty() {
                cx.report(first, EMPTY_CLAUSE)
                    .called_with(case.parent())
                    .fix(|fixer| fixer.remove(first));
            } else if self.avoids
                && !body
                    .iter()
                    .any(|it| matches!(it.tag(), StmtTag::Var | StmtTag::Fn))
            {
                cx.report(first, UNNECESSARY_BRACES)
                    .called_with(case.parent())
                    .fix(|fixer| {
                        fixer.replace(first, fixer.file().slice(first.span().shrink(1, 1)))
                    });
            }
            return;
        }
        if self.avoids {
            return;
        }
        let (file, case_span) = (cx.file(), case.span());
        let test_end = case
            .test()
            .map_or(case_span.start, |it| it.outer_span().end);
        let Some(colon_pos) =
            find_next_token_within(file, Span::new(test_end, case_span.end), b":")
        else {
            return;
        };
        let span = Span::new(case_span.start, colon_pos + 1);
        cx.report(span, MISSING_BRACES)
            .called_with(case.parent())
            .fix_where_safe(|| !has_shared_declaration(case), |fixer| {
                // The closing brace lines up with the `case`, if that starts its line.
                let code = match get_preceding_indent_str(file.text(), case_span.start) {
                    Some(indent) => [b"\n", indent, b"}"].concat(),
                    None => b"}".to_vec(),
                };
                [
                    fixer.insert_after(span, " {"),
                    fixer.insert_after(case_span, code),
                ]
            });
    }
}

/// True if the braces would hide a declaration from the code after the `case`, or from another `case`.
fn has_shared_declaration(case: Case) -> bool {
    let is_shared = |it: Symbol| it.references().any(|it| !case.span().contains(it.span()));
    case.body().iter().any(|statement| {
        !matches!(statement.as_var().and_then(List::first), Some(it) if it.var_kind() == VarKind::Var)
            && Node::Stmt(statement).declared_symbols().into_iter().any(is_shared)
    })
}
