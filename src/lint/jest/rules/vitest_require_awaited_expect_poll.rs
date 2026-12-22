//! This one is the rule of oxlint 1.94.0, not of 1.87: oxc#29174 (one report per assertion) and oxc#29576 (an arrow
//! function's expression body is returned).

use crate::jest::{self, AstKind, PossibleJestNode};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// This rule ensures that promises returned by `expect.poll` and `expect.element` calls are handled properly.
pub struct RequireAwaitedExpectPoll;

const REQUIRE_AWAITED_EXPECT_POLL: &Message =
    &Message::new("", "`expect.{{member_name}}` must be awaited or returned");

impl Rule for RequireAwaitedExpectPoll {
    const META: Meta = Meta::oxlint(Plugin::Vitest, "require-awaited-expect-poll", Kind::Problem)
        .reports_on_exit();
    const ON: On = On::new().finish();
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        RequireAwaitedExpectPoll
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        (jest::mentions_any(
            file,
            &const { jest::mention_bits(["expect", "expectTypeOf"]) },
        ) && jest::mentions_any(file, &const { jest::mention_bits(["poll", "element"]) })
            && jest::is_test(file, jest::VITEST))
        .then_some(())
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        // The list has a call twice when a key of its chain is computed from a jest name.
        let mut reported = None;
        for node in jest::iter_possible_jest_call_node(cx.file(), jest::Runner::Vitest) {
            if reported != Some(node.node) && run(node, cx) {
                reported = Some(node.node);
            }
        }
    }
}

/// Returns true if it reported the call.
fn run<'a>(
    possible_jest_node: PossibleJestNode<'a>,
    cx: &Cx<'a, RequireAwaitedExpectPoll>,
) -> bool {
    let node = possible_jest_node.node;
    let Some(expect) = jest::parse_expect_and_typeof_vitest_fn_call(cx.file(), possible_jest_node)
    else {
        return false;
    };
    let member_name = expect.members.first().and_then(|it| it.name());
    let Some(member_name) = member_name.filter(|it| matches!(*it, b"poll" | b"element")) else {
        return false;
    };
    if is_followed_by_call(node) {
        return false;
    }
    let top_most_node = skip_sequence_expressions(skip_matchers_and_modifiers(node));
    let is_returned_or_awaited = match top_most_node.parent() {
        AstKind::Stmt(statement) => statement.tag() == StmtTag::Return,
        AstKind::Expr(e) => e.tag() == ExprTag::Await || is_body_of_arrow(top_most_node, e),
        _ => false,
    };
    if is_returned_or_awaited {
        return false;
    }
    jest::note_turns(cx.file(), jest::Runner::Vitest);
    cx.report(node, REQUIRE_AWAITED_EXPECT_POLL)
        .data("member_name", member_name);
    true
}

/// True for the `expect.poll(f)` of `expect.poll(f).not.toBe(1)`: a call follows in the member chain, and that call is
/// the assertion to report. Not across parentheses, and not for `expect.poll(f)()`.
fn is_followed_by_call(node: Expr<'_>) -> bool {
    let mut current_node = node;
    loop {
        let parent = AstKind::Expr(current_node).parent();
        let Some(member) = parent.as_expr().filter(|_| parent.is_member_expression_kind()) else {
            return false;
        };
        if member.object() != Some(current_node) {
            return false;
        }
        let call = AstKind::Expr(member).parent().as_call();
        if call.is_some_and(|it| it.callee() == member) {
            return true;
        }
        current_node = member;
    }
}

/// True if `node` is the body of `() => node`, which returns it.
fn is_body_of_arrow<'a>(node: AstKind<'a>, arrow: Expr<'a>) -> bool {
    match arrow.as_fn().map(Func::body) {
        Some(FnBody::Expr(body)) => node.innermost_expr() == Some(body),
        _ => false,
    }
}

/// Climbs out of enclosing parentheses and of sequence expressions that end with `node`.
fn skip_sequence_expressions(node: AstKind<'_>) -> AstKind<'_> {
    let mut current_node = node;
    loop {
        let parent = current_node.parent();
        let is_skipped = match parent {
            AstKind::ParenthesizedExpression(..) => true,
            AstKind::Expr(sequence) => {
                sequence.binary_op() == Some(BinOp::Comma)
                    && sequence.right() == current_node.innermost_expr()
            }
            _ => false,
        };
        if !is_skipped {
            return current_node;
        }
        current_node = parent;
    }
}

fn skip_matchers_and_modifiers(node: Expr<'_>) -> AstKind<'_> {
    let mut current_node = AstKind::Expr(node);
    loop {
        let parent = current_node.parent();
        if !parent.is_member_expression_kind() && parent.as_call().is_none() {
            return current_node;
        }
        current_node = parent;
    }
}
