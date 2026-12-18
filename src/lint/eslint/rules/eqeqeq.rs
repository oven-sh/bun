use bun_core::decimal_options::DecimalOptions;
use bun_lint::prelude::*;

/// Require the use of `===` and `!==`.
pub struct Eqeqeq {
    mode: Mode,
}

#[derive(PartialEq)]
enum Mode {
    Always(Null),
    Smart,
}

#[derive(PartialEq)]
enum Null {
    Always,
    Never,
    Ignore,
}

const UNEXPECTED: &Message = &Message::new(
    "unexpected",
    "Expected '{{expectedOperator}}' and instead saw '{{actualOperator}}'.",
);
const REPLACE_OPERATOR: &Message = &Message::new(
    "replaceOperator",
    "Use '{{expectedOperator}}' instead of '{{actualOperator}}'.",
);

fn is_typeof(e: Expr) -> bool {
    e.unary_op() == Some(UnOp::Typeof)
}

/// Returns `typeof node.value` for ESLint's `Literal`, and for a template without substitutions.
fn literal_type(e: Expr) -> Option<&'static str> {
    Some(match e.kind() {
        ExprKind::String(_) => "string",
        ExprKind::Template(template) if template.exprs().is_empty() => "string",
        ExprKind::Number(_) => "number",
        ExprKind::True | ExprKind::False => "boolean",
        ExprKind::BigInt(_) => "bigint",
        ExprKind::Null | ExprKind::Regex(_) | ExprKind::Decimal(_) => "object",
        _ => return None,
    })
}

/// The kinds of literals that oxlint distinguishes, by syntax. A template can have substitutions.
fn oxlint_literal_type(e: Expr) -> Option<&'static str> {
    match e.kind() {
        _ if e.is_parenthesized() => None,
        ExprKind::Template(_) => Some("template"),
        ExprKind::Null => Some("null"),
        ExprKind::Regex(_) => Some("regex"),
        _ => literal_type(e),
    }
}

/// With operators, `==` compares two Decimals by value.
fn are_compared_by_value(left: Expr, right: Expr) -> bool {
    left.tag() == ExprTag::Decimal
        && right.tag() == ExprTag::Decimal
        && DecimalOptions::of_process().has_operators()
}

impl Eqeqeq {
    fn check<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some((op, left, right)) = e.as_binary() else {
            return;
        };
        let tool = cx.language().tool();
        // oxlint doesn't look inside parentheses.
        let is_seen = |it: Expr<'a>| !(tool == Tool::Oxlint && it.is_parenthesized());
        let is_null = [left, right]
            .into_iter()
            .any(|it| it.tag() == ExprTag::Null && is_seen(it));
        let is_typeof = [left, right]
            .into_iter()
            .any(|it| is_typeof(it) && is_seen(it));
        let literal_type: fn(Expr<'a>) -> Option<&'static str> = if tool == Tool::Oxlint {
            oxlint_literal_type
        } else {
            literal_type
        };
        let are_literals_of_same_type =
            literal_type(left).is_some() && literal_type(left) == literal_type(right);
        let expected = match op {
            BinOp::EqEq | BinOp::NotEq => {
                let is_allowed = match self.mode {
                    Mode::Always(Null::Always) => false,
                    Mode::Always(Null::Never | Null::Ignore) => is_null,
                    Mode::Smart => is_typeof || are_literals_of_same_type || is_null,
                };
                if is_allowed {
                    return;
                }
                if op == BinOp::EqEq { "===" } else { "!==" }
            }
            BinOp::EqEqEq | BinOp::NotEqEq if is_null && self.mode == Mode::Always(Null::Never) => {
                if op == BinOp::EqEqEq { "==" } else { "!=" }
            }
            // oxlint reports this for every operator, and expects the operator minus its last character.
            _ if tool == Tool::Oxlint && is_null && self.mode == Mode::Always(Null::Never) => {
                let text = bin_op_text(op);
                text.get(..text.len().saturating_sub(1)).unwrap_or_default()
            }
            _ => return,
        };
        let Some(operator) = e.operator_span() else {
            return;
        };
        let actual = bin_op_text(op);
        // oxlint reports all of `a === null`, and offers no fix there.
        let is_whole = tool == Tool::Oxlint && !matches!(op, BinOp::EqEq | BinOp::NotEq);
        let report = cx
            .report(if is_whole { e.span() } else { operator }, UNEXPECTED)
            .called_with(e)
            .data("expectedOperator", expected)
            .data("actualOperator", actual);
        if is_whole {
            return;
        }
        // oxlint replaces everything between the operands.
        let change = |fixer: Fixer<'a>| match tool {
            Tool::Oxlint => fixer.replace(
                left.outer_span().between(right.outer_span()),
                [" ", expected, " "].concat(),
            ),
            Tool::Eslint => fixer.replace(operator, expected),
        };
        // The change is safe if both sides are known to have the same type.
        if is_typeof || are_literals_of_same_type && !are_compared_by_value(left, right) {
            report.fix(change);
        } else {
            report.suggest_with(
                REPLACE_OPERATOR,
                &[
                    ("expectedOperator", expected.as_bytes()),
                    ("actualOperator", actual.as_bytes()),
                ],
                change,
            );
        }
    }
}

const OTHERS: [BinOp; 18] = [
    BinOp::Add,
    BinOp::Sub,
    BinOp::Mul,
    BinOp::Div,
    BinOp::Rem,
    BinOp::Pow,
    BinOp::Shl,
    BinOp::Shr,
    BinOp::UShr,
    BinOp::BitAnd,
    BinOp::BitOr,
    BinOp::BitXor,
    BinOp::Lt,
    BinOp::Le,
    BinOp::Gt,
    BinOp::Ge,
    BinOp::In,
    BinOp::Instanceof,
];

impl Rule for Eqeqeq {
    const META: Meta = Meta::eslint("eqeqeq", Kind::Suggestion)
        .fixable(Fixable::Code)
        .has_suggestions();
    const ON: On = On::new()
        .binaries(&[BinOp::EqEq, BinOp::NotEq, BinOp::EqEqEq, BinOp::NotEqEq])
        .binaries(&OTHERS);
    no_state!();

    fn new(options: &Options) -> Self {
        Eqeqeq {
            mode: match options.str(0).unwrap_or("always") {
                "smart" => Mode::Smart,
                "always" => Mode::Always(match options.object(1).str("null") {
                    Some("never") => Null::Never,
                    Some("ignore") => Null::Ignore,
                    _ => Null::Always,
                }),
                _ => Mode::Always(Null::Ignore),
            },
        }
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        let mut on = On::new().binaries(&[BinOp::EqEq, BinOp::NotEq]);
        if self.mode == Mode::Always(Null::Never) {
            on = on.binaries(&[BinOp::EqEqEq, BinOp::NotEqEq]);
        }
        if self.mode == Mode::Always(Null::Never) && file.language().is_oxlint() {
            on = on.binaries(&OTHERS);
        }
        on
    }

    fn binary<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        self.check(e, cx);
    }
}
