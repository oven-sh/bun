use super::call_like_expression::is_printed_as_member_chain;
use super::semicolon::OptionalSemicolon;
use crate::js::parentheses::expression::expression_needs_parentheses;
use crate::js::utils::expression::{has_naked_left_side, left_side};
use crate::js::utils::member_chain::head_of_member_chain;
use crate::js::utils::typecast::{
    comments_of_outermost_node, has_leading_own_line_comment, is_cast_target,
    is_cast_target_that_hides_its_kind, is_chain_expression_without_comments,
};
use crate::prelude::*;
use crate::{format_args, write};

pub(crate) fn write_return_statement<'a>(
    statement: Stmt<'a>,
    argument: Option<Expr<'a>>,
    f: &mut Formatter<'a>,
) {
    write_return_or_throw("return", statement, argument, f);
}

pub(crate) fn write_throw_statement<'a>(
    statement: Stmt<'a>,
    argument: Expr<'a>,
    f: &mut Formatter<'a>,
) {
    write_return_or_throw("throw", statement, Some(argument), f);
}

#[inline(never)]
fn write_return_or_throw<'a>(
    keyword: &'static str,
    statement: Stmt<'a>,
    argument: Option<Expr<'a>>,
    f: &mut Formatter<'a>,
) {
    write!(f, keyword);
    if let Some(argument) = argument {
        write!(f, [space(), FormatAdjacentArgument(argument)]);
    }
    write!(f, OptionalSemicolon);
    let comments = comments_that_count_for_the_width(statement, f);
    if !comments.is_empty() {
        let dangling = FormatDanglingComments::Comments {
            comments,
            indent: DanglingIndentMode::None,
        };
        // `throw a // comment⏎;/* comment */`: the second comment starts a new line because it follows a line comment.
        let trailing = f.comments().of_node(statement.as_ast_nodes()).trailing;
        let others = trailing.slice(comments.len(), trailing.len());
        write!(
            f,
            [space(), dangling, FormatTrailingComments::Comments(others)]
        );
    }
}

/// `return a // comment⏎;`: the `;` is on a later line, so the comment is inside the statement. oxfmt prints it after
/// the `;` as ordinary text, which has to fit on the line. Prettier prints it like any other trailing comment of the
/// statement.
fn comments_that_count_for_the_width<'a>(
    statement: Stmt<'a>,
    f: &Formatter<'a>,
) -> CommentList<'a> {
    if !f.options().flavor.is_oxfmt() || f.is_quiet() {
        return CommentList::empty();
    }
    let comments = f.comments().of_node(statement.as_ast_nodes()).trailing;
    let count = (comments.iter())
        .take_while(|comment| {
            comment.span().end <= statement.span().end && !comment.has_newline_before()
        })
        .count();
    comments.slice(0, count)
}

/// The argument of `return`, `throw` or `yield`, which has to start on the keyword's line. If it breaks or starts with a
/// comment, it's wrapped in parentheses. Prettier's `printArgumentNode`.
pub(crate) struct FormatAdjacentArgument<'a>(pub(crate) Expr<'a>);

impl<'a> Format<'a> for FormatAdjacentArgument<'a> {
    fn fmt(&self, f: &mut Formatter<'a>) {
        let argument = self.0;
        let is_binaryish =
            matches!(argument.kind(), ExprKind::Binary { op, .. } if op != BinOp::Comma);
        if !f.is_quiet() && has_argument_leading_comments(argument, f) {
            write!(f, ["(", block_indent(&argument), ")"]);
        } else if is_cast_target_that_hides_its_kind(argument, f) {
            // Prettier sees a `ParenthesizedExpression`, whatever is inside.
            write!(f, argument);
        } else if is_binaryish
            || (f.options().experimental_ternaries
                && matches!(argument.kind(), ExprKind::Cond { yes, no, .. }
                    if matches!(yes.kind(), ExprKind::Cond { .. }) || matches!(no.kind(), ExprKind::Cond { .. })))
        {
            write!(
                f,
                group(&format_args!(
                    if_group_breaks(&"("),
                    soft_block_indent(&argument),
                    if_group_breaks(&")")
                ))
            );
        } else if argument.binary_op() == Some(BinOp::Comma) && is_cast_target(argument, f) {
            // `return (/** @type {T} */ (a, b));`: oxfmt looks inside the type cast's parentheses, and wraps the whole
            // thing in a sequence's parentheses.
            write!(
                f,
                group(&format_args!("(", soft_block_indent(&argument), ")"))
            );
        } else {
            write!(f, argument);
        }
    }
}

/// `return !(// comment⏎a) && b;`: Prettier finds the comment because its `getLeftSide` descends into the operand of
/// `!`, and wraps the argument in parentheses. oxfmt stops at `!a`.
fn left_edge_descends_into_operands(f: &Formatter<'_>) -> bool {
    !f.options().flavor.is_oxfmt()
}

/// `return a⏎// comment⏎.b;`: in Prettier the comment leads `a.b`. In oxfmt it leads the name `b`, but still counts.
fn own_line_comment_before_property_counts(f: &Formatter<'_>) -> bool {
    f.options().flavor.is_oxfmt()
}

/// `yield* (/* two⏎lines */ a).b`: a line break after `yield*` is fine, and only oxfmt prints parentheses.
fn can_start_on_a_later_line<'a>(argument: Expr<'a>, f: &Formatter<'a>) -> bool {
    !f.options().flavor.is_oxfmt()
        && matches!(argument.parent(), Node::Expr(parent)
            if matches!(parent.kind(), ExprKind::Yield { star: true, .. }))
}

/// See [`own_line_comment_before_property_counts`].
fn has_own_line_comment_before_property<'a>(e: Expr<'a>, f: &Formatter<'a>) -> bool {
    let ExprKind::Dot { name, .. } = e.kind() else {
        return false;
    };
    let comments = f.comments().of_name(name.span().start).leading;
    comments.iter().any(|comment| {
        comment.has_newline_before()
            && (comment.has_newline_after() || comment.is_multiline_block())
    })
}

/// Prettier's `returnArgumentHasLeadingComment`: true if a leading comment of `argument` ends its line or spans several
/// lines, or a leading comment of anything down its left edge ends its line.
///
/// Also true if a comment would put a line break between the keyword and `argument`. That ends a `return` or a `yield`
/// early and is a syntax error after `throw`. In `return (/* two⏎lines */ a).b;` Prettier misses the comment and drops
/// the parentheses.
pub(crate) fn has_argument_leading_comments<'a>(argument: Expr<'a>, f: &Formatter<'a>) -> bool {
    let any_counts = |comments: CommentList<'a>, is_right_after_keyword: bool| {
        comments.iter().any(|comment| {
            comment.has_newline_after() || (comment.is_multiline_block() && is_right_after_keyword)
        })
    };
    let is_cast = is_cast_target(argument, f);
    let has_leading_comment = match argument.tag() == ExprTag::Jsx && !is_cast {
        true => has_leading_own_line_comment(argument, f),
        false => any_counts(comments_of_outermost_node(argument, f).leading, true),
    };
    if has_leading_comment {
        return true;
    }
    if is_cast || !has_naked_left_side(argument) {
        return false;
    }
    let looks_at_properties = own_line_comment_before_property_counts(f);
    let has_comment = |e: Expr<'a>, is_right_after_keyword: bool| {
        let comments = f.comments().of_node(e.as_chain_element()).leading;
        any_counts(comments, is_right_after_keyword)
            || (looks_at_properties && has_own_line_comment_before_property(e, f))
    };
    // A sequence or an assignment is printed in parentheses.
    let mut is_right_after_keyword = !matches!(
        argument.kind(),
        ExprKind::Assign { .. }
            | ExprKind::Binary {
                op: BinOp::Comma,
                ..
            }
    ) && !can_start_on_a_later_line(argument, f);
    // The member access or the call in a `ChainExpression`.
    if (is_chain_expression_without_comments(argument, f) || looks_at_properties)
        && has_comment(argument, is_right_after_keyword)
    {
        return true;
    }
    // The head of the member chain being walked. It's printed first. Every `.b`, `[b]`, `!` and `()` applied to it is
    // printed after it, along with its comments.
    let mut chain_head = None;
    let mut is_in_bind = false;
    let mut current = argument;
    // They all ask this about their own argument, and what's further down is the same for all of them.
    let mut yields = Vec::new();
    let cache = &f.context().comments_in_nested_yields;
    let mut answer = false;
    while let Some(left) = left_side(current)
        && (has_naked_left_side(current) || left_edge_descends_into_operands(f))
    {
        if current.tag() == ExprTag::Yield {
            if let Some(&cached) = cache.borrow().get(&current.span()) {
                answer = cached;
                break;
            }
            yields.push(current.span());
        }
        is_right_after_keyword &= has_naked_left_side(current);
        if is_right_after_keyword
            && chain_head.is_none()
            && let ExprKind::Call(call) = current.kind()
            && is_printed_as_member_chain(current, call, f)
        {
            chain_head = head_of_member_chain(current, f);
        }
        if chain_head == Some(left) {
            chain_head = None;
        }
        // Prettier goes on with the `b` of `a::b`, and misses a comment that is printed before the `a`.
        if let Some(bind) = current.as_bind() {
            let next = |e: &Expr<'a>| e.as_bind().map(|it| it.callee).or_else(|| left_side(*e));
            let mut edge_of_callee = std::iter::successors(Some(bind.callee), next);
            if !is_in_bind && edge_of_callee.any(|it| has_comment(it, false)) {
                answer = true;
                break;
            }
            is_in_bind = true;
            is_right_after_keyword &= bind.object.is_some();
        }
        let is_printed_first = is_right_after_keyword && chain_head.is_none();
        let is_cast = is_cast_target(left, f);
        // Each `ParenthesizedExpression` around it is a separate step.
        let has_comment_before_parentheses = f.comments().has_type_cast_comments()
            && left.parens().any(|parentheses| {
                let comments = f.comments().of_cast_parens(parentheses.start).leading;
                any_counts(comments, is_printed_first)
            });
        if (is_printed_first || !is_in_bind)
            && (has_comment_before_parentheses
                || match left.tag() {
                    ExprTag::Jsx => has_leading_own_line_comment(left, f),
                    _ => has_comment(left, is_printed_first && !is_cast),
                })
        {
            answer = true;
            break;
        }
        is_right_after_keyword =
            is_right_after_keyword && !is_cast && !expression_needs_parentheses(left, f);
        current = left;
    }
    (cache.borrow_mut()).extend(yields.into_iter().map(|it| (it, answer)));
    answer
}
