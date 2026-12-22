//! Comparisons that would be read as type arguments. `a < b > (c)` calls `a`. TypeScript also splits a `<<` in two, for
//! `a<<T>() => T>(b)`, and then rejects `a << 1 > (b)`. Prettier 3.9.9 and oxfmt print these for `(a < b) > (c ?? d)`
//! and `(a << 1) > (b | c)`. Flow is left out, because Babel and Flow's parser disagree on what is a type there.

use super::expression::expression_needs_parentheses;
use crate::js::utils::expression::ExpressionLeftSide;
use crate::prelude::*;
use smallvec::{SmallVec, smallvec};

fn is_word(e: Expr<'_>) -> bool {
    use ExprTag::*;
    matches!(
        e.tag(),
        Ident | This | Null | True | False | Number | String | BigInt
    )
}

/// True if what is printed for `e` is also a type.
fn is_type(e: Expr<'_>) -> bool {
    let mut rest: SmallVec<[Expr<'_>; 8]> = smallvec![e];
    while let Some(it) = rest.pop() {
        match it.kind() {
            _ if it.is_optional() => return false,
            _ if is_word(it) => {}
            ExprKind::Dot { obj, .. } if matches!(obj.tag(), ExprTag::Ident | ExprTag::Dot) => {
                rest.push(obj);
            }
            ExprKind::Unary {
                op: UnOp::Minus,
                operand,
            } if matches!(operand.tag(), ExprTag::Number | ExprTag::BigInt) => {}
            // The type ends after the keyword.
            ExprKind::NonNull(first) | ExprKind::Index { obj: first, .. }
                if first.is_ident("infer") =>
            {
                return false;
            }
            ExprKind::NonNull(inner) => rest.push(inner),
            ExprKind::Index {
                obj: left,
                index: right,
                ..
            }
            | ExprKind::Binary {
                op: BinOp::BitOr | BinOp::BitAnd,
                left,
                right,
            } => rest.extend([left, right]),
            _ => return false,
        }
    }
    true
}

/// An `in` always has them next to a comparison or a shift, and asking walks all of its ancestors.
fn has_parentheses<'a>(e: Expr<'a>, f: &Formatter<'a>) -> bool {
    e.binary_op() == Some(BinOp::In) || expression_needs_parentheses(e, f)
}

/// The expression that `e` starts with. `None` if it starts with a parenthesis.
fn first_operand<'a>(mut e: Expr<'a>, f: &Formatter<'a>) -> Option<Expr<'a>> {
    while !has_parentheses(e, f) {
        match ExpressionLeftSide::from(e).left() {
            Some(left) => e = left.expr,
            None => return Some(e),
        }
    }
    None
}

/// True if TypeScript gets to the end of `amount` where it reads `<< amount` as the start of `<<T>(a) => b`.
fn is_passed_as_function_type<'a>(amount: Expr<'a>, f: &Formatter<'a>) -> bool {
    match amount.kind() {
        // It's in parentheses and read as parameters, where what can start a type is skipped.
        ExprKind::Binary { op, .. } => {
            let mut first = amount;
            while let Some((next, left, right)) = first.as_binary()
                && next == op
                && is_word(right)
            {
                first = left;
            }
            matches!(op, BinOp::BitOr | BinOp::BitAnd | BinOp::Mul) && is_word(first)
        }
        // A type parameter and parameters. A literal would end them where a comma follows.
        ExprKind::Call(call) => {
            let mut names = std::iter::once(call.callee()).chain(call.args().iter());
            !amount.is_optional()
                && call.type_args().is_empty()
                && names.all(|it| it.tag() == ExprTag::Ident)
        }
        // The `>` of `a << b > c` ends the type parameters.
        ExprKind::Ident(_) => false,
        _ => is_type(amount) && first_operand(amount, f).is_some(),
    }
}

/// False for the `a++` of `a++ < b`. `op` follows `e`.
fn takes_type_arguments<'a>(mut e: Expr<'a>, op: BinOp, f: &Formatter<'a>) -> bool {
    // Except in `a in b < c`.
    if let (Some((BinOp::In, _, right)), BinOp::Lt) = (e.as_binary(), op) {
        e = right;
    }
    while !has_parentheses(e, f) {
        e = match e.kind() {
            ExprKind::Unary { op, operand } if op.is_prefix() => operand,
            ExprKind::Binary { right: last, .. } | ExprKind::Await(last) => last,
            ExprKind::As { expr, .. } | ExprKind::AsConst(expr)
                if e.is_angle_bracket_assertion() =>
            {
                expr
            }
            ExprKind::Unary { .. } | ExprKind::Jsx(_) => return false,
            _ => break,
        };
    }
    true
}

/// Where the right side of a `>` can follow type arguments. TypeScript's `canFollowTypeArgumentsInExpression`.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum Follows {
    OnTheSameLine,
    OnTheNextLine,
    Never,
}

impl Follows {
    fn of<'a>(right: Expr<'a>, f: &Formatter<'a>) -> Follows {
        let Some(first) = first_operand(right, f) else {
            return Follows::OnTheSameLine;
        };
        match (first.tag(), first.unary_op()) {
            _ if first.is_angle_bracket_assertion() => Follows::Never,
            (ExprTag::Jsx, _) | (_, Some(UnOp::Plus | UnOp::Minus)) => Follows::Never,
            (ExprTag::Template, _) => Follows::OnTheSameLine,
            _ => Follows::OnTheNextLine,
        }
    }

    /// For the `c` of `a < b > c`, if `e` is the `a < b`, and `b` could be a type argument. `Never` if there's a comment,
    /// which can bring parentheses and line breaks of its own.
    pub(crate) fn after<'a>(e: Expr<'a>, f: &Formatter<'a>) -> Follows {
        let Some((op @ (BinOp::Lt | BinOp::Shl), left, right)) = e.as_binary() else {
            return Follows::Never;
        };
        let Some(parent) = e.parent().as_expr() else {
            return Follows::Never;
        };
        let Some((BinOp::Gt, before, after)) = parent.as_binary() else {
            return Follows::Never;
        };
        let is_passed = before == e
            && !f.file().is_javascript()
            && !f.file().is_flow()
            && !f.options().in_html.root.is_angular()
            && match op == BinOp::Lt {
                true => is_type(right),
                false => is_passed_as_function_type(right, f),
            };
        let has_comment = || {
            f.comments().has_comment_in_span(parent.span())
                || f.comments().is_cast_parenthesis(parent.span().start)
        };
        match is_passed && !has_comment() && takes_type_arguments(left, op, f) {
            true => Follows::of(after, f),
            false => Follows::Never,
        }
    }
}
