use bun_lint::prelude::*;
use bun_lint::utils::text::number_to_string;
use rustc_hash::{FxHashMap, FxHashSet};
use smallvec::SmallVec;

/// Disallow duplicate enum member values.
pub struct NoDuplicateEnumValues;

const DUPLICATE_VALUE: &Message =
    &Message::new("duplicateValue", "Duplicate enum member value {{value}}.");

#[derive(Copy, Clone)]
enum Value<'a> {
    Number(f64),
    String(Name<'a>),
}

impl Value<'_> {
    /// Two values have the same key if and only if `Object.is` says they're the same.
    fn key(self) -> (bool, u64) {
        match self {
            Value::Number(value) => (false, value.to_bits()),
            Value::String(value) => (true, u64::from(value.atom().0)),
        }
    }
}

fn member_value(initializer: Expr<'_>) -> Option<Value<'_>> {
    let (mut operand, mut has_sign, mut is_negated) = (initializer, false, false);
    while let ExprKind::Unary {
        op: op @ (UnOp::Minus | UnOp::Plus),
        operand: inner,
    } = operand.kind()
    {
        (operand, has_sign) = (inner, true);
        is_negated ^= op == UnOp::Minus;
    }
    let value = match operand.kind() {
        ExprKind::String(value) => Value::String(value),
        ExprKind::Number(value) => Value::Number(value),
        ExprKind::Template(template) => Value::String(template.as_static()?),
        _ => return None,
    };
    if !has_sign {
        return Some(value);
    }
    let number = match value {
        Value::Number(value) => value,
        Value::String(value) => bun_core::fmt::js_string_to_number(value.bytes()),
    };
    (!number.is_nan()).then_some(Value::Number(if is_negated { -number } else { number }))
}

fn report<'a>(report_span: Span, value: Value<'a>, cx: &mut Cx<'a, NoDuplicateEnumValues>) {
    let report = cx.report(report_span, DUPLICATE_VALUE);
    match value {
        Value::Number(value) => report.data("value", number_to_string(value)),
        Value::String(value) => report.data("value", value),
    };
}

/// oxlint only looks at number and string literals. It points at the earlier value: for a number the first occurrence,
/// for a string the previous one.
fn check_as_oxlint<'a>(declaration: Enum<'a>, cx: &mut Cx<'a, NoDuplicateEnumValues>) {
    let mut seen: FxHashMap<(bool, u64), Span> = FxHashMap::default();
    for member in declaration.members() {
        let Some(initializer) = member.init().filter(|it| !it.is_parenthesized()) else {
            continue;
        };
        let value = match initializer.kind() {
            ExprKind::Number(value) => Value::Number(value),
            ExprKind::String(value) => Value::String(value),
            _ => continue,
        };
        let here = initializer.span();
        let before = seen.entry(value.key()).or_insert(here);
        if *before != here {
            let report_span = *before;
            let second_name = member.key().and_then(Key::name).map_or(&b""[..], |it| it.bytes());
            let report = cx.report(report_span, DUPLICATE_VALUE).data("second_name", second_name);
            let report = report.label(here, "and is re-used here");
            // A number is printed as written.
            match value {
                Value::Number(_) => report.data("value", initializer.text()),
                Value::String(string) => {
                    *before = here;
                    report.data("value", [&b"'"[..], string.bytes(), b"'"].concat())
                }
            };
        }
    }
}

impl Rule for NoDuplicateEnumValues {
    const META: Meta = Meta::typescript("no-duplicate-enum-values", Kind::Problem).recommended();
    const ON: On = On::new().stmts(&[StmtTag::Enum]);
    no_state!();

    fn new(_: &Options) -> Self {
        NoDuplicateEnumValues
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let StmtKind::Enum(declaration) = stmt.kind() else {
            return;
        };
        if cx.language().is_oxlint() {
            return check_as_oxlint(declaration, cx);
        }
        let mut seen: SmallVec<[(bool, u64); 8]> = SmallVec::new();
        let mut listed = FxHashSet::default();
        for member in declaration.members() {
            let Some(value) = member.init().and_then(member_value) else {
                continue;
            };
            if !utils::is_listed(&seen, &mut listed, value.key()) {
                seen.push(value.key());
                continue;
            }
            report(member.span(), value, cx);
        }
    }
}
