//! Helpers shared by several kinds of nodes.

pub(crate) mod array;
pub(crate) mod assignment_like;
pub(crate) mod call_expression;
pub(crate) mod conditional;
pub(crate) mod experimental_ternary;
pub(crate) mod expression;
pub(crate) mod format_node_without_trailing_comments;
pub(crate) mod jsx;
pub(crate) mod member_chain;
pub(crate) mod number;
pub(crate) mod object;
pub(crate) mod operators;
pub(crate) mod statement_body;
pub(crate) mod string;
pub(crate) mod suppressed;
pub(crate) mod tailwindcss;
pub(crate) mod typecast;
pub(crate) mod typescript;

use crate::options::Flavor;
use crate::prelude::*;

/// True if `text`, which has no line break, is at most `budget` long: a name that is shorter than the indentation, an
/// argument that is short for the line. Prettier compares the `length` of a JavaScript string, oxfmt the width in
/// columns. It counted bytes up to 0.74.
#[inline]
pub(crate) fn is_short_text(text: &[u8], budget: usize, flavor: Flavor) -> bool {
    // Neither measure is more than the byte length.
    text.len() <= budget || measures_at_most(text, budget, flavor)
}

#[inline(never)]
fn measures_at_most(text: &[u8], budget: usize, flavor: Flavor) -> bool {
    let measure = match flavor {
        Flavor::Oxfmt => crate::ir::width::string_width_as(text, flavor),
        Flavor::Prettier => bun_core::strings::wtf8_len_utf16(text),
    };
    measure as usize <= budget
}

/// `connect(a, b, c)(d)`: `call` is the callee of a call that has fewer arguments, but at least one.
#[inline]
pub(crate) fn is_long_curried_call(call: Expr<'_>, f: &Formatter<'_>) -> bool {
    call.as_call_like()
        .is_some_and(|call| call.args().len() > 1)
        && may_be_followed_by_arguments(call)
        && matches!(call.parent(), Node::Expr(parent) if parent.tag() == ExprTag::Call && is_long_curried_callee(call, parent, f))
}

/// True if the character after `callee` can come between a callee and its arguments: whitespace, a comment, a `)`, or
/// the start of `(`, `<T>(` or `?.(`.
#[inline]
fn may_be_followed_by_arguments(callee: Expr<'_>) -> bool {
    (callee.file().text().get(callee.span().end as usize)).is_some_and(|&next| {
        next <= b' ' || !next.is_ascii() || matches!(next, b'(' | b')' | b'<' | b'?' | b'/')
    })
}

/// `parent` is the call that contains `call`. A whole optional chain is in a `ChainExpression`, unless the tree is
/// Babel's.
fn is_long_curried_callee<'a>(call: Expr<'a>, parent: Expr<'a>, f: &Formatter<'_>) -> bool {
    let (Some(this), Some(parent)) = (call.as_call_like(), parent.as_call_like()) else {
        return false;
    };
    parent.callee() == call
        && (f.context().has_babel_tree() || !call.is_chain_root())
        && this.args().len() > parent.args().len()
        && !parent.args().is_empty()
}
