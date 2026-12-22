use bun_lint_oxlint::ast_util::{as_member_expression, static_property_info};
use crate::jest;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// This rule reports on any usage of Jasmine globals, which are not ported to Jest, and suggests alternatives from Jest's own
/// API.
pub struct NoJasmineGlobals;

/// The quotes are part of oxlint's message.
const ILLEGAL_USAGE: &Message = &Message::new("", "\"Illegal usage of {{what}}\"");

/// (name, `{{what}}` in the message, `help` text)
const NON_JASMINE_PROPERTY_NAMES: [(&str, &str, &str); 4] = [
    ("spyOn", "global spyOn", "\"prefer use Jest own API `jest.spyOn`\""),
    ("spyOnProperty", "global spyOnProperty", "\"prefer use Jest own API `jest.spyOn`\""),
    ("fail", "`fail`", "\"prefer throwing an error, or the `done.fail` callback\""),
    ("pending", "`pending`,", "\"prefer explicitly skipping a test using `test.skip`\""),
];
const COMMON_HELP_TEXT: &str = "\"prefer using Jest's own API\"";

impl Rule for NoJasmineGlobals {
    const META: Meta = Meta::oxlint(Plugin::Jest, "no-jasmine-globals", Kind::Suggestion).fixable(Fixable::Code);
    const ON: On = On::new().exprs(&[ExprTag::Assign, ExprTag::Call]).finish();
    no_state!();

    fn new(_: &Options) -> Self {
        NoJasmineGlobals
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        let mut on = On::new();
        if jest::mentions_any(file, &const { jest::mention_bits(["spyOn", "spyOnProperty", "fail", "pending"]) }) {
            on = on.finish();
        }
        if !file.mentions("jasmine") {
            return on;
        }
        on.exprs(&[ExprTag::Assign]).exprs(&[ExprTag::Call])
    }

    fn expr<'a>(&self, expr: Expr<'a>, cx: &mut Cx<'a, Self>) {
        match expr.tag() {
            ExprTag::Assign => self.assign(expr, cx),
            ExprTag::Call => self.call(expr, cx),
            _ => {}
        }
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        for (name, what, help) in NON_JASMINE_PROPERTY_NAMES.into_iter().filter(|it| cx.file().mentions(it.0)) {
            for reference in cx.file().unresolved_references_to(name.as_bytes()) {
                cx.report(reference.span(), ILLEGAL_USAGE).data("what", what).help(help);
            }
        }
    }
}

impl NoJasmineGlobals {
    fn assign<'a>(&self, expr: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if let ExprKind::Assign { op, target, value } = expr.kind()
            && let Some((span, property_name)) = get_jasmine_property_name(target)
            && !expr.is_assignment_target()
        {
            let report = cx.report(span, ILLEGAL_USAGE).data("what", "jasmine global").help(COMMON_HELP_TEXT);
            // `jasmine.DEFAULT_TIMEOUT_INTERVAL = 5000` becomes `jest.setTimeout(5000)`.
            if property_name.is("DEFAULT_TIMEOUT_INTERVAL")
                && let ExprKind::Number(number) = value.kind()
                && !value.is_parenthesized()
            {
                report.fix_where_safe(
                    || op.is_none() && !is_stored_or_passed(expr),
                    |fixer| fixer.replace(expr, format!("jest.setTimeout({number})")),
                );
            }
        }
    }

    fn call<'a>(&self, expr: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if let Some(member_expr) = expr.callee().and_then(as_member_expression)
            && let Some((span, property_name)) = get_jasmine_property_name(member_expr)
            && let Some(object) = member_expr.object()
        {
            let report = cx.report(span, ILLEGAL_USAGE);
            match property_name.bytes() {
                // `expect` has the same methods.
                b"any" | b"anything" | b"arrayContaining" | b"objectContaining" | b"stringMatching" => {
                    (report.data("what", [b"`".as_slice(), property_name.bytes(), b"`".as_slice()].concat()))
                        .data("api", [b"expect.".as_slice(), property_name.bytes()].concat())
                        .fix(|fixer| fixer.replace(object, "expect"))
                }
                b"addMatchers" | b"createSpy" => {
                    report
                        .data("what", [b"`".as_slice(), property_name.bytes(), b"`".as_slice()].concat())
                        .data("api", if property_name.is("createSpy") { "jest.fn" } else { "expect.extend" })
                }
                _ => report.data("what", "jasmine global").help(COMMON_HELP_TEXT),
            };
        }
    }
}

/// In `old = jasmine.a = 5`, `old` would get the `jest` object.
fn is_stored_or_passed(assignment: Expr<'_>) -> bool {
    match assignment.parent() {
        Node::Expr(it) => matches!(it.tag(), ExprTag::Assign | ExprTag::Call | ExprTag::New),
        it => matches!(it, Node::VarDecl(_) | Node::Prop(_) | Node::Member(_) | Node::Param(_)),
    }
}

/// For `jasmine.a` and `jasmine["a"]`, returns the span of `a` and its name.
fn get_jasmine_property_name(member_expr: Expr<'_>) -> Option<(Span, Name<'_>)> {
    member_expr.object().filter(|it| it.is_ident("jasmine") && !it.is_parenthesized())?;
    static_property_info(member_expr)
}
