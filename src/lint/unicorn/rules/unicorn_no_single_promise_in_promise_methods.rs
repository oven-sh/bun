use bun_lint_oxlint::ast_util::{
    PRECEDENCE_PREFIX, get_inner_expression, get_member_expr, get_precedence, is_computed, is_method_call, iter_outer_expressions, static_property_info,
};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Disallow passing single-element arrays to `Promise` methods.
pub struct NoSinglePromiseInPromiseMethods;

const NO_SINGLE_PROMISE: &Message =
    &Message::new("", "Wrapping single-element array with `Promise.{{method_name}}()` is unnecessary.");

const METHODS: [&str; 3] = ["all", "any", "race"];

impl Rule for NoSinglePromiseInPromiseMethods {
    const META: Meta =
        Meta::oxlint(Plugin::Unicorn, "no-single-promise-in-promise-methods", Kind::Problem).fixable(Fixable::Code);
    const ON: On = On::new().method_calls(&METHODS);
    no_state!();

    fn new(_: &Options) -> Self {
        NoSinglePromiseInPromiseMethods
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        if file.mentions("Promise") && file.mentions_any(&METHODS) { Self::ON } else { On::new() }
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(call) = e.as_call() else {
            return;
        };
        if call.is_optional() || !is_method_call(call, Some(&["Promise"]), Some(&METHODS), Some(1), Some(1)) {
            return;
        }
        let Some(member) = get_member_expr(call.callee()).filter(|it| !it.is_optional() && !is_computed(*it)) else {
            return;
        };
        let (Some((span, method_name)), Some(ExprKind::Array(elements))) =
            (static_property_info(member), call.args().first().map(|it| get_inner_expression(it).kind()))
        else {
            return;
        };
        let Some(first) = elements.first().filter(|_| elements.len() == 1) else {
            return;
        };
        if matches!(first.tag(), ExprTag::Spread | ExprTag::Missing) {
            return;
        }
        // `Promise.any` rejects with an `AggregateError`. In `await Promise.all([a ? b : c])`, `await` would only apply to
        // `a`.
        let is_safe = || {
            let is_awaited = matches!(iter_outer_expressions(e).next(), Some(Node::Expr(it)) if it.tag() == ExprTag::Await);
            let is_operand = || get_precedence(first).is_none_or(|it| it >= PRECEDENCE_PREFIX);
            !method_name.is("any") && (!is_awaited || is_operand())
        };
        cx.report(span, NO_SINGLE_PROMISE).data("method_name", method_name).fix_where_safe(is_safe, |fixer| {
            let is_all = method_name.is("all");
            let awaited = iter_outer_expressions(e).next().and_then(Node::as_expr);
            let awaited = awaited.filter(|it| it.tag() == ExprTag::Await);
            if awaited.is_none() && is_all || !is_fixable(e) {
                return None;
            }
            let element = fixer.file().slice(first.outer_span());
            Some(match awaited {
                Some(awaited) if is_all && !is_await_value_discarded(awaited) => {
                    fixer.replace(awaited, [&b"[await "[..], element, b"]"].concat())
                }
                Some(_) => fixer.replace(e, element),
                None => fixer.replace(e, [&b"Promise.resolve("[..], element, b")"].concat()),
            })
        });
    }
}

fn is_fixable(call: Expr) -> bool {
    let outer = iter_outer_expressions(call).find(|it| !matches!(it, Node::Expr(e) if e.tag() == ExprTag::Await));
    match outer {
        Some(Node::VarDecl(_)) => false,
        Some(Node::Stmt(stmt)) => stmt.tag() != StmtTag::Return,
        Some(Node::Expr(e)) => match e.tag() {
            ExprTag::Call => false,
            // A default value in a pattern isn't an assignment.
            ExprTag::Assign => e.is_assignment_target(),
            _ => true,
        },
        _ => true,
    }
}

/// `awaited` is the `await` of the call.
fn is_await_value_discarded(awaited: Expr) -> bool {
    let outer = iter_outer_expressions(awaited).find(|it| !matches!(it, Node::Expr(e) if e.tag() == ExprTag::Await));
    matches!(outer, Some(Node::Stmt(stmt)) if stmt.tag() == StmtTag::Expr)
}
