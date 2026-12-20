use crate::jest::{self, Ctx, PossibleJestNode, Runner};
use crate::jest_matchers::expect_call;
use bun_core::strings;
use bun_lint::prelude::*;

/// Enforce using `toBe(true)` and `toBe(false)` over matchers that coerce types to boolean.
pub struct PreferStrictBooleanMatchers<const RUNNER: u8 = { jest::VITEST }>;

const PREFER_STRICT_BOOLEAN_MATCHERS: &Message = &Message::new("", "Use `toBe({{value}})` instead of `{{matcher_name}}`.");
const USE: &Message = &Message::new("", "Use `{{code}}`");

impl<const RUNNER: u8> Rule for PreferStrictBooleanMatchers<RUNNER> {
    const META: Meta =
        jest::meta_with_risky_fix(RUNNER, "prefer-strict-boolean-matchers", Kind::Suggestion)
            .fixable(Fixable::Code);
    const ON: On = On::new().finish();
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        PreferStrictBooleanMatchers
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        (jest::mentions_any(file, &const { jest::mention_bits(["expect", "expectTypeOf"]) }) && jest::mentions_any(file, &const { jest::mention_bits(["toBeTruthy", "toBeFalsy"]) }) && jest::is_test(file, RUNNER)).then_some(())
    }

    fn finish<'a>(&self, cx: &mut Cx<'a, Self>) {
        let ctx = Ctx { file: cx.file(), runner: Runner::of(RUNNER), report: &|at, message| cx.report(at, message) };
        jest::run_on_jest_nodes(&ctx, &run);
    }
}

/// True if `e` is a comparison, a negation, `true` or `false`.
fn is_always_boolean(e: Expr) -> bool {
    match e.kind() {
        ExprKind::True
        | ExprKind::False
        | ExprKind::Unary {
            op: UnOp::Not | UnOp::Delete,
            ..
        } => true,
        ExprKind::Binary { op, .. } => matches!(
            op,
            BinOp::EqEq
                | BinOp::NotEq
                | BinOp::EqEqEq
                | BinOp::NotEqEq
                | BinOp::Lt
                | BinOp::Le
                | BinOp::Gt
                | BinOp::Ge
                | BinOp::In
                | BinOp::Instanceof
        ),
        _ => false,
    }
}

#[derive(Copy, Clone)]
enum CoercingMatcher {
    ToBeTruthy,
    ToBeFalsy,
}

fn run<'a>(possible_vitest_node: PossibleJestNode<'a>, ctx: &Ctx<'a, '_>) {
    let Some(vitest_expect_fn_call) = jest::parse_expect_and_typeof_vitest_fn_call(ctx.file, possible_vitest_node) else {
        return;
    };
    let Some(matcher) = vitest_expect_fn_call.matcher() else {
        return;
    };
    let coercing = match matcher.name() {
        Some(b"toBeTruthy") => CoercingMatcher::ToBeTruthy,
        Some(b"toBeFalsy") => CoercingMatcher::ToBeFalsy,
        _ => return,
    };
    let Some(parent) = matcher.parent else {
        return;
    };
    let span = Span::new(matcher.span.start, possible_vitest_node.node.span().end);
    let is_boolean = expect_call(&vitest_expect_fn_call)
        .and_then(|(_, expect)| expect.args().first())
        .is_some_and(is_always_boolean);
    // A truthy value that isn't `true` passes before and fails afterwards.
    let fix = |report: Report<'a>, at: Span, text: String| match is_boolean {
        true => {
            report.fix(|fixer| fixer.replace(at, text));
        }
        false => ctx.risky_fix(report, USE, at, text),
    };
    // `.not.toBe(true)` would pass for everything but `true`.
    if ctx.runner == Runner::Bun
        && let Some(not) = vitest_expect_fn_call.modifiers().find(|it| it.is_name_equal("not"))
    {
        let (matcher_name, value) = match coercing {
            CoercingMatcher::ToBeTruthy => ("not.toBeTruthy", "false"),
            CoercingMatcher::ToBeFalsy => ("not.toBeFalsy", "true"),
        };
        let report = ctx.report(span, PREFER_STRICT_BOOLEAN_MATCHERS).data("value", value).data("matcher_name", matcher_name);
        if strings::trim(ctx.file.slice(not.span.between(matcher.span)), b" \t\r\n") == b"." {
            fix(report, not.span.to(span), format!("toBe({value})"));
        }
        return;
    }
    let (matcher_name, value) = match coercing {
        CoercingMatcher::ToBeTruthy => ("toBeTruthy", "true"),
        CoercingMatcher::ToBeFalsy => ("toBeFalsy", "false"),
    };
    let report = ctx.report(span, PREFER_STRICT_BOOLEAN_MATCHERS).data("value", value).data("matcher_name", matcher_name);
    let call_name = if parent.tag() == ExprTag::Index { "\"toBe\"]" } else { "toBe" };
    fix(report, span, format!("{call_name}({value})"));
}
