use bun_lint::prelude::*;
use bun_lint_oxlint::text::best_match;

/// Enforce comparing `typeof` expressions against valid strings.
pub struct ValidTypeof {
    require_string_literals: bool,
}

const INVALID_VALUE: &Message = &Message::new("invalidValue", "Invalid typeof comparison value.");
const NOT_STRING: &Message =
    &Message::new("notString", "Typeof comparisons should be to string literals.");
const SUGGEST_STRING: &Message =
    &Message::new("suggestString", "Use `\"{{type}}\"` instead of `{{type}}`.");

const VALID_TYPES: [&str; 8] = [
    "symbol",
    "undefined",
    "object",
    "boolean",
    "number",
    "string",
    "function",
    "bigint",
];

fn is_typeof_expression(e: Expr) -> bool {
    e.unary_op() == Some(UnOp::Typeof)
}

/// oxlint's `help` suggests the valid type closest to `value`.
fn report_invalid_value<'a>(at: Expr<'a>, value: &[u8], cx: &Cx<'a, ValidTypeof>) {
    let report = cx.report(at, INVALID_VALUE).hint_with(|| {
        Some(match best_match(value, &VALID_TYPES, 2) {
            Some(suggestion) => format!("Did you mean \"{suggestion}\"?"),
            None => "typeof never returns this string.".to_owned(),
        })
    });
    if cx.language().is_oxlint() {
        report.help_with(|| match best_match(value, &VALID_TYPES, 2) {
            Some(suggestion) => format!("Did you mean `\"{suggestion}\"`?"),
            None => String::new(),
        });
    }
}

impl Rule for ValidTypeof {
    const META: Meta = Meta::eslint("valid-typeof", Kind::Problem)
        .has_suggestions()
        .recommended()
        .hints();
    const ON: On = On::new().unaries(&[UnOp::Typeof]);
    no_state!();

    fn new(options: &Options) -> Self {
        ValidTypeof {
            require_string_literals: options.object(0).bool_or("requireStringLiterals", false),
        }
    }

    fn unary<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if !is_typeof_expression(e) {
            return;
        }
        let Node::Expr(parent) = e.parent() else {
            return;
        };
        let ExprKind::Binary {
            op: BinOp::EqEq | BinOp::EqEqEq | BinOp::NotEq | BinOp::NotEqEq,
            left,
            right,
        } = parent.kind()
        else {
            return;
        };
        let sibling = if left == e { right } else { left };
        match sibling.kind() {
            ExprKind::String(value) => {
                if !value.is_any(&VALID_TYPES) {
                    report_invalid_value(sibling, value.bytes(), cx);
                }
            }
            ExprKind::Template(template) if template.exprs().is_empty() => {
                if !template.as_static().is_some_and(|value| value.is_any(&VALID_TYPES)) {
                    report_invalid_value(sibling, template.as_static().map_or(&[][..], Name::bytes), cx);
                }
            }
            ExprKind::Number(_)
            | ExprKind::BigInt(_)
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Null
            | ExprKind::Regex(_)
                // oxlint treats them like any other expression.
                if !cx.language().is_oxlint() =>
            {
                cx.report(sibling, INVALID_VALUE).hint("typeof always returns a string.");
            }
            ExprKind::Ident(name) if name.is("undefined") && ast_utils::is_global_reference(sibling) => {
                let message = if self.require_string_literals { NOT_STRING } else { INVALID_VALUE };
                let report = cx.report(sibling, message).hint("typeof returns the string \"undefined\".");
                // A fix in oxlint 1.87, but the comparison is always false without it.
                if cx.language().is_oxlint() {
                    report
                        .help("Use `\"undefined\"` instead of `undefined`.")
                        .suggest_fix(|fixer| fixer.replace(sibling, "\"undefined\""));
                    return;
                }
                report.suggest_with(SUGGEST_STRING, &[("type", "undefined".as_bytes())], |fixer| {
                    fixer.replace(sibling, "\"undefined\"")
                });
            }
            _ => {
                if self.require_string_literals && !is_typeof_expression(sibling) {
                    cx.report(sibling, NOT_STRING);
                }
            }
        }
    }
}
