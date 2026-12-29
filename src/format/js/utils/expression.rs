//! Walks down the left edge of an expression.

use crate::prelude::*;

/// Prettier's `hasNakedLeftSide`.
pub(crate) fn has_naked_left_side(e: Expr<'_>) -> bool {
    match e.kind() {
        ExprKind::Assign { .. }
        | ExprKind::Binary { .. }
        | ExprKind::Cond { .. }
        | ExprKind::Call(_)
        | ExprKind::Dot { .. }
        | ExprKind::Index { .. }
        | ExprKind::TaggedTemplate(_)
        | ExprKind::NonNull(_)
        | ExprKind::Satisfies { .. }
        | ExprKind::Instantiation { .. } => true,
        ExprKind::As { .. } | ExprKind::AsConst(_) => !e.is_angle_bracket_assertion(),
        ExprKind::Unary { op, .. } => matches!(op, UnOp::PostInc | UnOp::PostDec),
        ExprKind::ImportCall { .. } => e.as_bind().is_some(),
        _ => false,
    }
}

/// Prettier's `getLeftSide`. It takes the first of a few properties that the node has, so it also descends into the
/// operand of `!a`, `await a` and `<T>a`, the callee of `new A()` and the first `${}` of a template.
pub(crate) fn left_side(e: Expr<'_>) -> Option<Expr<'_>> {
    match e.kind() {
        ExprKind::Binary {
            op: BinOp::Comma, ..
        } => e.sequence().first().copied(),
        ExprKind::Template(template) => template.exprs().first(),
        ExprKind::Binary { left, .. } => Some(left),
        ExprKind::Assign { target, .. } => Some(target),
        ExprKind::Cond { test, .. } => Some(test),
        ExprKind::Call(call) | ExprKind::New(call) | ExprKind::TaggedTemplate(call) => {
            Some(call.callee())
        }
        ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => Some(obj),
        ExprKind::Unary { operand, .. } | ExprKind::Await(operand) | ExprKind::Spread(operand) => {
            Some(operand)
        }
        ExprKind::Yield { value, .. } => value,
        ExprKind::ImportCall { .. } => e.as_bind().map(|it| it.object.unwrap_or(it.callee)),
        ExprKind::NonNull(expr)
        | ExprKind::As { expr, .. }
        | ExprKind::AsConst(expr)
        | ExprKind::Satisfies { expr, .. }
        | ExprKind::Instantiation { expr, .. } => Some(expr),
        _ => None,
    }
}

/// The expression that `e` starts with, if any: the `a` in `a.b`, `a()`, `a + b`, `a = b`, `a ? b : c`, `a, b`, `a as
/// T`, `a!`, `a<T>`, `a++`, `` a`b` ``.
pub(crate) fn naked_left_side(e: Expr<'_>) -> Option<Expr<'_>> {
    left_side(e).filter(|_| has_naked_left_side(e))
}

/// `e`, then what it starts with, and so on.
pub(crate) fn left_edge(e: Expr<'_>) -> impl Iterator<Item = Expr<'_>> {
    std::iter::successors(Some(e), |&it| naked_left_side(it))
}
