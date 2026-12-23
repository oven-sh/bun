//! The cases of Prettier's `needsParentheses` that are about Babel's proposals.

use super::expression::{
    has_call_on_left_edge, is_in_for_statement_initializer, is_member_object, left_edge_end,
    operator_after,
};
use crate::js::ast_nodes::ExpressionStatement;
use crate::js::utils::expression::left_edge;
use crate::js::utils::typecast::is_cast_target;
use crate::prelude::*;
use AstNodes as N;
use bun_lint::language::PrettierParser;

/// Returns `None` if the answer for `e` has nothing to do with proposals.
#[cold]
pub(super) fn needs_parentheses<'a>(
    e: Expr<'a>,
    parent: AstNodes<'a>,
    f: &Formatter<'a>,
) -> Option<bool> {
    match parent {
        // `class A extends module {} {}` is a class and a block. Prettier drops the parentheses.
        N::Class(_) if e.proposal() == Some(Proposal::ModuleExpression) => Some(true),
        _ if e.as_bind().is_some() => Some(bind_expression_needs_parentheses(e, parent, f)),
        N::BindExpression(bind) => operand_of_bind_needs_parentheses(e, bind, f),
        _ if would_make_a_name_of_await(e, f) => Some(true),
        N::BinaryExpression(pipeline) if pipeline.is_pipeline() => {
            operand_of_pipeline_needs_parentheses(e, pipeline, f)
        }
        N::ExpressionStatement(ExpressionStatement::ArrowBody(_))
            if would_end_body_of_pipeline(e, f) =>
        {
            Some(true)
        }
        _ if e.is_pipeline() => pipeline_needs_parentheses(e, parent, f).then_some(true),
        _ => is_call_in_callee_of_bind_without_object(e).then_some(true),
    }
}

/// `await (%A())`, `await // a⏎(throw b)`: outside of functions these are valid without proposals once the parentheses
/// are gone. Prettier drops them.
pub(super) fn would_make_a_name_of_await<'a>(argument: Expr<'a>, f: &Formatter<'a>) -> bool {
    let parent = argument.parent().as_expr();
    let Some(parent) = parent.filter(|it| it.tag() == ExprTag::Await && f.file().has_proposals())
    else {
        return false;
    };
    let is_intrinsic = |it: Expr<'a>| it.proposal() == Some(Proposal::V8IntrinsicIdentifier);
    let up_to_argument = |start: u32| Span::new(start, argument.span().start);
    let is_ambiguous = match starts_like_statement(argument) {
        true => {
            let comments = f
                .comments()
                .comments_in_span(up_to_argument(parent.span().start));
            (comments.first()).is_some_and(|it| {
                f.source_text()
                    .contains_newline(up_to_argument(it.span().start))
            })
        }
        false => {
            left_edge(argument).any(Expr::is_parenthesized) && left_edge(argument).any(is_intrinsic)
        }
    };
    is_ambiguous && Node::Expr(parent).enclosing_function().is_none()
}

/// True for `do {}` and `throw a`, which are statements where one can start.
pub(super) fn starts_like_statement(e: Expr<'_>) -> bool {
    matches!(
        e.proposal(),
        Some(Proposal::DoExpression | Proposal::ThrowExpression)
    )
}

/// `class A extends (module) {}`, `class A extends a::(module) {}`: the `{` would start a module block. Prettier drops
/// the parentheses.
pub(super) fn is_before_class_body(e: Expr<'_>) -> bool {
    let mut last = e;
    while let Node::Expr(parent) = last.parent()
        && parent.as_bind().is_some_and(|bind| bind.callee == last)
    {
        last = parent;
    }
    matches!(last.parent(), Node::Class(class) if class.extends() == Some(last)
        && class.extends_args().is_empty()
        && class.implements().is_empty())
}

fn bind_expression_needs_parentheses<'a>(
    e: Expr<'a>,
    parent: AstNodes<'a>,
    f: &Formatter<'a>,
) -> bool {
    match parent {
        _ if follows_question_mark_in_typed_file(e, f) => true,
        N::BindExpression(bind) => bind.as_bind().is_some_and(|bind| bind.callee == e),
        N::NewExpression(new) => new.callee() == Some(e),
        // These would apply to the `b` of `a::b`. Prettier drops the parentheses.
        N::TaggedTemplateExpression(_)
        | N::TSNonNullExpression(_)
        | N::TSInstantiationExpression(_) => true,
        N::CallExpression(call) => call.as_call().is_some_and(|call| {
            call.callee() == e
                && match call.type_args().is_empty() {
                    true => call.is_optional(),
                    false if call.is_optional() => e
                        .as_bind()
                        .is_some_and(|it| it.callee.tag() == ExprTag::Instantiation),
                    false => !f.file().is_flow(),
                }
        }),
        _ => is_member_object(e, parent),
    }
}

/// `a ? (::b.c) : d`: with types, Babel rejects a `:` after the `?`. Prettier drops the parentheses.
fn follows_question_mark_in_typed_file<'a>(bind: Expr<'a>, f: &Formatter<'a>) -> bool {
    f.file().prettier_parser() != PrettierParser::Babel
        && bind.object_of_bind().is_none()
        && matches!(left_edge_end(bind, N::BindExpression(bind), f), (top, N::ConditionalExpression(it))
            if it.alternate() != Some(top))
}

fn operand_of_bind_needs_parentheses<'a>(
    e: Expr<'a>,
    bind: Expr<'a>,
    f: &Formatter<'a>,
) -> Option<bool> {
    let Bind { object, callee } = bind.as_bind()?;
    match e.kind() {
        ExprKind::As { .. } if e.is_angle_bracket_assertion() && f.file().is_flow() => None,
        ExprKind::Unary { .. }
        | ExprKind::Binary { .. }
        | ExprKind::As { .. }
        | ExprKind::AsConst(_)
        | ExprKind::Satisfies { .. }
        | ExprKind::Yield { .. }
        | ExprKind::Await(_)
        // Prettier prints `(a ? b : c)::d` as `a ? b : c::d`.
        | ExprKind::Cond { .. } => Some(true),
        ExprKind::Fn(func) if func.is_arrow() => Some(true),
        // No type arguments come before what can start an expression. Prettier drops all of these.
        ExprKind::Instantiation { expr, .. } => Some(
            object == Some(e)
                || matches!(bind.ast_parent(), N::Class(_))
                || matches!(operator_after(e, f), Some(
                    BinOp::Add | BinOp::Sub | BinOp::Rem | BinOp::Gt | BinOp::Shr | BinOp::UShr
                ))
                || has_call_on_left_edge(expr)
                || expr.is_chain_root(),
        ),
        // See `is_call_in_callee_of_bind_without_object`.
        _ if object.is_none() => None,
        _ => (callee == e && has_call_on_left_edge(e)).then_some(true),
    }
}

/// The `a()` of `::(a()).b`. Prettier prints `::(a().b)`, but Babel rejects parentheses around the member access.
fn is_call_in_callee_of_bind_without_object(e: Expr<'_>) -> bool {
    if e.tag() != ExprTag::Call && !e.is_import_expression() {
        return false;
    }
    let mut current = e;
    while let Node::Expr(parent) = current.parent() {
        match parent.kind() {
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } if obj == current => {}
            ExprKind::TaggedTemplate(_) | ExprKind::NonNull(_) => {}
            _ => return parent.as_bind().is_some_and(|bind| bind.object.is_none()),
        }
        current = parent;
    }
    false
}

fn operand_of_pipeline_needs_parentheses<'a>(
    e: Expr<'a>,
    pipeline: Expr<'a>,
    f: &Formatter<'a>,
) -> Option<bool> {
    match e.kind() {
        ExprKind::Fn(func) if func.is_arrow() => Some(e.is_parenthesized()),
        // Not a `yield`, which Babel only takes in parentheses. Prettier drops them.
        ExprKind::Await(argument) if argument.tag() == ExprTag::Missing => Some(false),
        ExprKind::As { .. } | ExprKind::AsConst(_) => Some(!e.is_angle_bracket_assertion()),
        ExprKind::Binary { op, .. } if op != BinOp::Comma => Some(
            (op == BinOp::In && is_in_for_statement_initializer(e, f))
                || (e.proposal() == Some(Proposal::FSharpPipeline) && pipeline.right() == Some(e)),
        ),
        _ => None,
    }
}

/// `parent` is no pipeline.
fn pipeline_needs_parentheses<'a>(e: Expr<'a>, parent: AstNodes<'a>, f: &Formatter<'a>) -> bool {
    let (parent_expression, grandparent) = match parent {
        N::BinaryExpression(_) | N::LogicalExpression(_) | N::PrivateInExpression(_) => {
            return true;
        }
        N::ConditionalExpression(it)
            if it.test() == Some(e) && would_take_in_what_follows(e, f) =>
        {
            return true;
        }
        N::ExpressionStatement(ExpressionStatement::ArrowBody(arrow)) => {
            (arrow.owner().as_expr(), arrow.ast_parent())
        }
        _ => (
            parent.as_expression(),
            parent.parent().without_chain_expression(),
        ),
    };
    e.is_parenthesized()
        && matches!(grandparent, N::BinaryExpression(it) if it.is_pipeline())
        && !parent_expression.is_some_and(|it| is_cast_target(it, f))
}

/// `(a |> b(%)) ? c : d`, `(a |> (b) => c) ? d : e`: Prettier drops the parentheses.
fn would_take_in_what_follows<'a>(pipeline: Expr<'a>, f: &Formatter<'a>) -> bool {
    let mut end = pipeline.right().filter(|it| !it.is_parenthesized());
    while let Some(FnBody::Expr(body)) = end.and_then(Expr::arrow_function).map(Func::body) {
        if body.arrow_function().is_none() || is_cast_target(body, f) {
            return true;
        }
        end = Some(body);
    }
    pipeline.proposal() == Some(Proposal::HackPipeline)
}

/// `a |> (b) => (c) => (d |> e)`, `a |> (b) => (c ? d : e |> f)`: in F#'s flavor a `|>` in `body` ends the arrow
/// functions around it. Prettier drops the first parentheses, and the second ones if the conditional breaks.
fn would_end_body_of_pipeline<'a>(body: Expr<'a>, f: &Formatter<'a>) -> bool {
    let is_bare = |e: &Expr<'a>| !is_cast_target(*e, f);
    let is_pipeline = |e: Expr<'a>| e.proposal() == Some(Proposal::FSharpPipeline) && is_bare(&e);
    let mut alternates = std::iter::successors(Some(body), |it| it.alternate().filter(is_bare));
    if !alternates.any(|it| is_pipeline(it) || it.test().is_some_and(is_pipeline)) {
        return false;
    }
    let mut current = body;
    loop {
        let parent = match current.parent() {
            Node::Func(arrow) => arrow.owner().as_expr(),
            parent => parent.as_expr(),
        };
        current = match parent {
            Some(it) if it.tag() == ExprTag::Fn || it.alternate() == Some(current) => it,
            _ => {
                return parent.is_some_and(Expr::is_pipeline) && !current.is_parenthesized();
            }
        };
        if !is_bare(&current) {
            return false;
        }
    }
}
