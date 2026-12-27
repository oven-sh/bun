use bun_lint_oxlint::ast_util::{is_reference_to_global_variable, static_property_name};
use crate::unicorn::concat;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Prefer `Number()` over `parseFloat()` and base-10 `parseInt()`.
pub struct PreferNumberCoercion;

const PREFER_NUMBER_COERCION: &Message = &Message::new("", "Prefer `{{replacement}}`.");
const REPLACE: &Message = &Message::new("", "Replace this call with `{{replacement}}`.");

impl Rule for PreferNumberCoercion {
    const META: Meta = Meta::oxlint(Plugin::Unicorn, "prefer-number-coercion", Kind::Suggestion).has_suggestions();
    const ON: On = On::new().calls_named(&["parseFloat", "parseInt"]);
    /// `parseFloat`, `parseInt`
    type State<'a> = [Name<'a>; 2];

    fn new(_: &Options) -> Self {
        PreferNumberCoercion
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<Self::State<'a>> {
        const FUNCTIONS: [&str; 2] = ["parseFloat", "parseInt"];
        FUNCTIONS.iter().any(|it| file.find_name(it).is_some()).then(|| FUNCTIONS.map(|it| file.name_of(it)))
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(call_expr) = e.as_call() else {
            return;
        };
        let callee = call_expr.callee();
        let name = callee.as_ident().or_else(|| callee.member_name().map(Ident::name));
        if name.is_some_and(|it| !cx.state.contains(&it)) || call_expr.is_optional() {
            return;
        }
        let Some(target) = parse_target(call_expr.callee()) else {
            return;
        };
        let args = call_expr.args();
        let is_base_10 = |it: Expr| matches!(it.kind(), ExprKind::Number(value) if value == 10.0) && !it.is_parenthesized();
        let is_coercion = match target {
            ParseTarget::ParseInt => args.len() == 2 && args.get(1).is_some_and(is_base_10),
            ParseTarget::ParseFloat => args.len() == 1,
        };
        if !is_coercion {
            return;
        }
        let Some(first_argument) = args.first().filter(|it| it.tag() != ExprTag::Spread) else {
            return;
        };
        let first_argument_text = cx.slice(first_argument.outer_span());
        let replacement_text = match target {
            ParseTarget::ParseInt => concat(&[b"Math.trunc(Number(", first_argument_text, b"))"]),
            ParseTarget::ParseFloat => concat(&[b"Number(", first_argument_text, b")"]),
        };
        cx.report(e, PREFER_NUMBER_COERCION)
            .data("replacement", replacement_text.clone())
            .suggest_with(REPLACE, &[("replacement", &replacement_text[..])], |fixer| fixer.replace(e, &replacement_text[..]));
    }
}

#[derive(Copy, Clone)]
enum ParseTarget {
    ParseInt,
    ParseFloat,
}

/// The function `callee` is, either the global one or the global `Number`'s method.
fn parse_target(callee: Expr) -> Option<ParseTarget> {
    let (name, global) = match callee.kind() {
        ExprKind::Ident(name) => (name, callee),
        ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } if !callee.is_chain_root() => {
            (static_property_name(callee)?, Some(obj).filter(|it| it.is_ident("Number") && !it.is_parenthesized())?)
        }
        _ => return None,
    };
    let target = match name.bytes() {
        b"parseInt" => ParseTarget::ParseInt,
        b"parseFloat" => ParseTarget::ParseFloat,
        _ => return None,
    };
    is_reference_to_global_variable(global).then_some(target)
}
