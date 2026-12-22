use bun_lint::prelude::*;
use bun_lint::utils::ts_utils::{
    is_start_of_arrow_function_body_needing_parentheses, is_start_of_expression_statement_needing_parentheses,
};
use bun_lint_oxlint::ast_util::get_inner_expression;

/// Disallow ternary operators when simpler alternatives exist.
pub struct NoUnneededTernary {
    allows_default_assignment: bool,
}

const UNNECESSARY_CONDITIONAL_EXPRESSION: &Message = &Message::new(
    "unnecessaryConditionalExpression",
    "Unnecessary use of boolean literals in conditional expression.",
);
const UNNECESSARY_CONDITIONAL_ASSIGNMENT: &Message = &Message::new(
    "unnecessaryConditionalAssignment",
    "Unnecessary use of conditional expression for default assignment.",
);

fn boolean_literal(e: Expr) -> Option<bool> {
    match e.kind() {
        ExprKind::True => Some(true),
        ExprKind::False => Some(false),
        _ => None,
    }
}

/// ESLint's `invertExpression`: returns the text of an expression that's true when `e` is falsy.
fn invert_expression(e: Expr) -> Vec<u8> {
    // `<` and `>=` aren't inverses: both are false with `NaN`.
    let inverse = match e.kind() {
        ExprKind::Binary { op: BinOp::EqEq, .. } => Some("!="),
        ExprKind::Binary { op: BinOp::NotEq, .. } => Some("=="),
        ExprKind::Binary { op: BinOp::EqEqEq, .. } => Some("!=="),
        ExprKind::Binary { op: BinOp::NotEqEq, .. } => Some("==="),
        _ => None,
    };
    if let Some(inverse) = inverse
        && let Some(operator) = e.operator_span()
    {
        let (file, whole) = (e.file(), e.span());
        return [
            file.slice(Span::new(whole.start, operator.start)),
            inverse.as_bytes(),
            file.slice(Span::new(operator.end, whole.end)),
        ]
        .concat();
    }
    let text = ast_utils::get_parenthesised_text(e);
    match ast_utils::get_precedence(e) < ast_utils::UNARY_PRECEDENCE {
        true => [&b"!("[..], text, b")"].concat(),
        false => [&b"!"[..], text].concat(),
    }
}

/// ESLint's `isBooleanExpression`: its value is always a boolean.
fn is_boolean_expression(e: Expr) -> bool {
    matches!(
        e.kind(),
        ExprKind::Unary { op: UnOp::Not, .. }
            | ExprKind::Binary {
                op: BinOp::EqEq
                    | BinOp::EqEqEq
                    | BinOp::NotEq
                    | BinOp::NotEqEq
                    | BinOp::Gt
                    | BinOp::Ge
                    | BinOp::Lt
                    | BinOp::Le
                    | BinOp::In
                    | BinOp::Instanceof,
                ..
            }
    )
}

/// Returns oxlint's replacement for `test ? true : false`, or with `is_inverted` for `test ? false : true`. It goes by
/// `test`'s syntax, and doesn't recognize any expression in parentheses.
fn oxlint_boolean_text(test: Expr, is_inverted: bool) -> Vec<u8> {
    let file = test.file();
    let source_text = file.slice(test.outer_span());
    let kind = if test.is_parenthesized() || test.is_chain_root() { ExprKind::Missing } else { test.kind() };
    match kind {
        ExprKind::Binary { op: BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma, .. } => {}
        ExprKind::Binary { .. } | ExprKind::Unary { op: UnOp::Not, .. } if !is_inverted => return source_text.to_vec(),
        ExprKind::Binary { op, left, right } => {
            let inverse: &[u8] = match op {
                BinOp::EqEq => b" != ",
                BinOp::EqEqEq => b" !== ",
                BinOp::NotEq => b" == ",
                BinOp::NotEqEq => b" === ",
                _ => return [&b"!("[..], source_text, b")"].concat(),
            };
            return [file.slice(left.outer_span()), inverse, file.slice(right.outer_span())].concat();
        }
        _ => {}
    }
    let prefix: &[u8] = if is_inverted { b"!" } else { b"!!" };
    let needs_no_parentheses = test.is_chain_root() && !test.is_parenthesized()
        || match kind {
            ExprKind::Dot { name, .. } => !name.bytes().starts_with(b"#"),
            ExprKind::Ident(_)
            | ExprKind::Unary { .. }
            | ExprKind::Await(_)
            | ExprKind::Call(_)
            | ExprKind::ImportCall { .. }
            | ExprKind::New(_) => true,
            _ => false,
        };
    match needs_no_parentheses {
        true => [prefix, source_text].concat(),
        false => [prefix, b"(", source_text, b")"].concat(),
    }
}

/// `Expression::is_primary_expression`
fn is_primary_expression(e: Expr) -> bool {
    e.is_parenthesized()
        || match e.kind() {
            ExprKind::Fn(func) => !func.is_arrow(),
            ExprKind::Ident(_) | ExprKind::This | ExprKind::Class(_) | ExprKind::Array(_) | ExprKind::Object(_) => true,
            _ => ast_utils::is_literal(e),
        }
}

/// Replaces the conditional expression `e` with `text`, which is made from its test. Once the test's parentheses are gone,
/// the text can start with a name right after a keyword, or look like a block or a declaration. ESLint's fix doesn't
/// handle either.
fn replace_conditional<'a>(fixer: Fixer<'a>, e: Expr<'a>, test: Expr<'a>, text: Vec<u8>) -> Fix {
    let needs_parentheses = fixer.file().first_token(test).is_some_and(|first| {
        text.starts_with(first.text())
            && (is_start_of_expression_statement_needing_parentheses(e, &first)
                || is_start_of_arrow_function_body_needing_parentheses(e, &first))
    });
    let text = match needs_parentheses {
        true => [&b"("[..], &text, b")"].concat(),
        false => text,
    };
    match ast_utils::joins_token_before(e, &text) {
        true => fixer.replace(e, [&b" "[..], &text].concat()),
        false => fixer.replace(e, text),
    }
}

impl Rule for NoUnneededTernary {
    const META: Meta = Meta::eslint("no-unneeded-ternary", Kind::Suggestion).fixable(Fixable::Code);
    const ON: On = On::new().exprs(&[ExprTag::Cond]);
    no_state!();

    fn new(options: &Options) -> Self {
        NoUnneededTernary {
            allows_default_assignment: options.object(0).bool_or("defaultAssignment", true),
        }
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some((test, yes, no)) = e.as_cond() else {
            return;
        };
        // oxlint looks through `as T` and the like.
        let is_oxlint = cx.language().is_oxlint();
        let unwrapped = |it: Expr<'a>| if is_oxlint { get_inner_expression(it) } else { it };
        if let (Some(consequent), Some(alternate)) = (boolean_literal(yes), boolean_literal(no)) {
            cx.report(e, UNNECESSARY_CONDITIONAL_EXPRESSION).fix(|fixer| {
                if is_oxlint {
                    return Some(match consequent == alternate {
                        true => fixer.replace(e, yes.text()),
                        false => fixer.replace(e, oxlint_boolean_text(test, alternate)),
                    });
                }
                if consequent == alternate {
                    // Don't fix `foo() ? true : true`, which calls `foo`.
                    return (test.tag() == ExprTag::Ident).then(|| fixer.replace(e, yes.text()));
                }
                if alternate {
                    return Some(replace_conditional(fixer, e, test, invert_expression(test)));
                }
                Some(match is_boolean_expression(test) {
                    true => fixer.replace(e, ast_utils::get_parenthesised_text(test)),
                    false => fixer.replace(e, [&b"!"[..], &invert_expression(test)].concat()),
                })
            });
        } else if !self.allows_default_assignment
            && let (Some(tested), Some(consequent)) = (unwrapped(test).as_ident(), unwrapped(yes).as_ident())
            && tested == consequent
        {
            cx.report(e, UNNECESSARY_CONDITIONAL_ASSIGNMENT).fix(|fixer| {
                if is_oxlint {
                    let file = fixer.file();
                    let (test, alternate) = (file.slice(test.outer_span()), file.slice(no.outer_span()));
                    return fixer.replace(e, match is_primary_expression(no) {
                        true => [test, b" || ", alternate].concat(),
                        false => [test, b" || (", alternate, b")"].concat(),
                    });
                }
                let or_precedence = ast_utils::get_binary_operator_precedence(BinOp::Or);
                let should_parenthesize_alternate = (ast_utils::get_precedence(no) < or_precedence
                    || ast_utils::is_coalesce_expression(no))
                    && !ast_utils::is_parenthesised(no);
                let test_text = ast_utils::get_parenthesised_text(test);
                let text = match should_parenthesize_alternate {
                    true => [test_text, b" || (", no.text(), b")"].concat(),
                    false => [test_text, b" || ", ast_utils::get_parenthesised_text(no)].concat(),
                };
                fixer.replace(e, text)
            });
        }
    }
}
