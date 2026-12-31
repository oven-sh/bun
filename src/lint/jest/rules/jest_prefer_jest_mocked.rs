use bun_lint_oxlint::ast_util::get_inner_expression;
use crate::jest;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint::utils::ast_utils::semicolon_in_place_of_type;

/// Prefer the `jest.mocked()` helper over type assertions for typing mocked functions.
pub struct PreferJestMocked;

const USE_JEST_MOCKED: &Message = &Message::new("", "Prefer `jest.mocked()` over `fn as jest.Mock`.");

const MOCK_TYPES: [&str; 4] = ["Mock", "MockedFunction", "MockedClass", "MockedObject"];

impl Rule for PreferJestMocked {
    const META: Meta = Meta::oxlint(Plugin::Jest, "prefer-jest-mocked", Kind::Suggestion).fixable(Fixable::Code);
    const ON: On = On::new().exprs(&[ExprTag::As]);
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        PreferJestMocked
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        jest::mentions_any(file, &const { jest::mention_bits(MOCK_TYPES) }).then_some(())
    }

    fn expr<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        // `jest.Mock`, with or without type arguments
        if let ExprKind::As { expr, ty } = node.kind()
            && let TypeKind::Ref { name, .. } = ty.kind()
            && !ty.is_parenthesized()
            && name.len() == 2
            && name.first().is_some_and(|it| it.bytes().eq_ignore_ascii_case(b"jest"))
            && name.last().is_some_and(|it| it.name().is_any(&MOCK_TYPES))
            && (node.is_angle_bracket_assertion() || !is_operand_of_as(node))
        {
            let report = cx.report(node, USE_JEST_MOCKED);
            if can_fix(node) {
                report.fix(|fixer| {
                    let semicolon = semicolon_in_place_of_type(node);
                    let text = [b"jest.mocked(", get_inner_expression(expr).text(), b")", semicolon.as_bytes()];
                    fixer.replace(node, text.concat())
                });
            }
        }
    }
}

/// True for the `node` in `node as T`, if `node` isn't parenthesized.
fn is_operand_of_as(node: Expr) -> bool {
    !node.is_parenthesized()
        && node.parent().as_expr().is_some_and(|parent| {
            matches!(parent.tag(), ExprTag::As | ExprTag::AsConst) && !parent.is_angle_bracket_assertion()
        })
}

/// False if `node` is an assignment target or part of `a[b]` or `a.#b`.
fn can_fix(node: Expr) -> bool {
    match node.parent().as_expr().map(|parent| (parent, parent.kind())) {
        Some((_, ExprKind::Assign { target, .. })) => target != node,
        Some((_, ExprKind::Index { .. })) => false,
        Some((parent, ExprKind::Dot { .. })) => !parent.is_private_member(),
        _ => true,
    }
}
