use bun_lint_oxlint::ast_util::{get_inner_expression, get_member_expr, static_property_name};
use crate::unicorn::is_decorator;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// This rule makes sure you always use `new` when throwing an error.
pub struct ThrowNewError;

const THROW_NEW_ERROR: &Message = &Message::new("", "Require `new` when throwing an error.");

impl Rule for ThrowNewError {
    const META: Meta = Meta::oxlint(Plugin::Unicorn, "throw-new-error", Kind::Suggestion).fixable(Fixable::Code);
    const ON: On = On::new().exprs(&[ExprTag::Call]);
    no_state!();

    fn new(_: &Options) -> Self {
        ThrowNewError
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(callee) = e.callee() else {
            return;
        };
        let Some(name) = callee.as_ident().or_else(|| callee.member_name().map(Ident::name)) else {
            return;
        };
        if !matches!(name.bytes(), [b'A'..=b'Z', .., b'E', b'r', b'r', b'o', b'r'] | b"Error")
            || callee.tag() == ExprTag::Dot && (callee.is_private_member() || callee.is_chain_root())
            || is_data_tagged_error(callee)
            || is_decorator(e)
        {
            return;
        }
        let report = cx.report(e, THROW_NEW_ERROR);
        // `class A extends B.CError() {}`
        if e.is_parenthesized() || !matches!(e.parent(), Node::Class(_)) {
            // `a?.AError()` can be `undefined`, but `new` can't. And `new a?.()` is a syntax error.
            let is_in_chain = callee.is_in_optional_chain();
            if e.as_call().is_some_and(Call::is_optional) {
                return;
            }
            let needs_parentheses = (contains_call(callee) || is_in_chain) && !callee.is_parenthesized();
            report.fix_where_safe(|| !is_in_chain, |fixer| match needs_parentheses {
                // `require("a").AError()` -> `new (require("a").AError)()`
                true => vec![fixer.insert_before(e, "new ("), fixer.insert_after(callee, ")")],
                false => vec![fixer.insert_before(e, "new ")],
            });
        }
    }
}

/// True if the `(` after `new callee` would be taken for the arguments of the `new`.
fn contains_call(callee: Expr) -> bool {
    let mut at = callee;
    while let Some(object) = at.object().filter(|it| !it.is_parenthesized()) {
        at = get_inner_expression(object);
    }
    matches!(at.tag(), ExprTag::Call | ExprTag::ImportCall)
}

/// `Data.TaggedError`
fn is_data_tagged_error(callee: Expr) -> bool {
    get_member_expr(callee).is_some_and(|member| {
        static_property_name(member).is_some_and(|it| it.is("TaggedError"))
            && member.object().is_some_and(|it| get_inner_expression(it).is_ident("Data"))
    })
}
