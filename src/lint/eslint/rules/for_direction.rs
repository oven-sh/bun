use bun_lint::prelude::*;
use bun_lint::utils::eslint_utils::{StaticValue, get_static_value};

/// Enforce `for` loop update clause moving the counter in the right direction.
pub struct ForDirection;

const INCORRECT_DIRECTION: &Message = &Message::new(
    "incorrectDirection",
    "The update clause in this loop moves the variable in the wrong direction.",
);

/// Counts the expressions in the update clause `e` that modify `counter`, and finds the last one. It visits them from
/// last to first.
fn modifying_expressions<'a>(mut e: Expr<'a>, counter: Name<'a>, count: &mut u32, last: &mut Option<Expr<'a>>) {
    if !bun_core::StackCheck::init().is_safe_to_recurse() {
        // Count it as several, so nothing is reported.
        *count += 2;
        return;
    }
    while let ExprKind::Binary {
        op: BinOp::Comma,
        left,
        right,
    } = e.kind()
    {
        modifying_expressions(right, counter, count, last);
        e = left;
    }
    let modified = match e.kind() {
        ExprKind::Unary {
            op: UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec,
            operand,
        } => operand,
        ExprKind::Assign { target, .. } => target,
        _ => return,
    };
    if modified.as_ident() == Some(counter) {
        *count += 1;
        last.get_or_insert(e);
    }
}

/// Returns the sign of the value added to the counter, or 0 if it's unknown.
fn sign_of(value: Expr<'_>) -> i32 {
    let sign = |n: f64| if n > 0.0 { 1 } else if n < 0.0 { -1 } else { 0 };
    match get_static_value(value, Some(value.file().scope())) {
        Some(StaticValue::Number(n)) => sign(n),
        Some(StaticValue::BigInt(n)) => n.signum() as i32,
        Some(StaticValue::Bool(b)) => i32::from(b),
        _ => 0,
    }
}

/// Returns 1 if `update`, which modifies the counter, increments it, -1 if it decrements it, and 0 if that's unknown.
fn direction_of(update: Expr<'_>) -> i32 {
    match update.kind() {
        ExprKind::Unary {
            op: UnOp::PreInc | UnOp::PostInc,
            ..
        } => 1,
        ExprKind::Unary { .. } => -1,
        ExprKind::Assign {
            op: Some(BinOp::Add),
            value,
            ..
        } => sign_of(value),
        ExprKind::Assign {
            op: Some(BinOp::Sub),
            value,
            ..
        } => -sign_of(value),
        _ => 0,
    }
}

/// The side of the test that the counter is on.
#[derive(Copy, Clone)]
enum CounterPosition {
    Left,
    Right,
}

#[derive(Copy, Clone, PartialEq)]
enum UpdateDirection {
    Forward,
    Backward,
}

/// oxlint's rule, which reports at the test. It handles one counter, the left one if both sides are names, and an
/// update clause that's a single expression. It judges the added value by its syntax: a number, or an operator in front
/// of something. It doesn't look inside parentheses.
fn check_as_oxlint<'a>(test: Expr<'a>, update: Expr<'a>, cx: &Cx<'a, ForDirection>) {
    let Some((op, left, right)) = test.as_binary() else {
        return;
    };
    let is_less = match op {
        BinOp::Lt | BinOp::Le => true,
        BinOp::Gt | BinOp::Ge => false,
        _ => return,
    };
    let as_counter = |side: Expr<'a>| side.as_ident().filter(|_| !side.is_parenthesized());
    let (counter, position) = match (as_counter(left), as_counter(right)) {
        (Some(counter), _) => (counter, CounterPosition::Left),
        (None, Some(counter)) => (counter, CounterPosition::Right),
        (None, None) => return,
    };
    if test.is_parenthesized() || update.is_parenthesized() {
        return;
    }
    let direction = match update.kind() {
        ExprKind::Unary { op, operand } if operand.as_ident() == Some(counter) => match op {
            UnOp::PreInc | UnOp::PostInc => UpdateDirection::Forward,
            UnOp::PreDec | UnOp::PostDec => UpdateDirection::Backward,
            _ => return,
        },
        ExprKind::Assign { op: Some(assigned @ (BinOp::Add | BinOp::Sub)), target, value }
            if target.as_ident() == Some(counter) && !value.is_parenthesized() =>
        {
            let is_positive = match value.kind() {
                ExprKind::Number(n) if n != 0.0 => true,
                ExprKind::Unary { op: UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec, .. } => return,
                ExprKind::Unary { op, .. } => op != UnOp::Minus,
                _ => return,
            };
            match is_positive == (assigned == BinOp::Add) {
                true => UpdateDirection::Forward,
                false => UpdateDirection::Backward,
            }
        }
        _ => return,
    };
    let expected = match (position, is_less) {
        (CounterPosition::Left, true) | (CounterPosition::Right, false) => UpdateDirection::Forward,
        (CounterPosition::Left, false) | (CounterPosition::Right, true) => UpdateDirection::Backward,
    };
    if direction != expected {
        // The fix replaces everything between the operands with the opposite operator.
        let report = cx.report(test, INCORRECT_DIRECTION);
        let report = report.first_label("This test moves in the wrong direction").label(update, "with this update");
        report.fix_dangerously(|fixer| match update.kind() {
            ExprKind::Unary { operand, .. } => {
                let (whole, argument) = (update.span(), operand.span());
                let operator = match whole.start == argument.start {
                    true => Span::new(argument.end, whole.end),
                    false => Span::new(whole.start, argument.start),
                };
                let opposite = match direction {
                    UpdateDirection::Forward => "--",
                    UpdateDirection::Backward => "++",
                };
                Some(fixer.replace(operator, opposite))
            }
            ExprKind::Assign { op, target, value } => {
                let other = if op == Some(BinOp::Add) { "-=" } else { "+=" };
                Some(fixer.replace(target.span().between(value.span()), other))
            }
            _ => None,
        });
    }
}

impl Rule for ForDirection {
    const META: Meta = Meta::eslint("for-direction", Kind::Problem).recommended();
    const ON: On = On::new().stmts(&[StmtTag::For]);
    no_state!();

    fn new(_: &Options) -> Self {
        ForDirection
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let StmtKind::For {
            test: Some(test),
            update: Some(update),
            ..
        } = stmt.kind()
        else {
            return;
        };
        if cx.language().is_oxlint() {
            return check_as_oxlint(test, update, cx);
        }
        let Some((op, left, right)) = test.as_binary() else {
            return;
        };
        // The direction that's wrong for a counter on the left.
        let wrong = match op {
            BinOp::Lt | BinOp::Le => -1,
            BinOp::Gt | BinOp::Ge => 1,
            _ => return,
        };
        for (side, wrong) in [(left, wrong), (right, -wrong)] {
            let Some(counter) = side.as_ident() else {
                continue;
            };
            let (mut count, mut last) = (0, None);
            modifying_expressions(update, counter, &mut count, &mut last);
            if count == 1
                && let Some(last) = last
                && direction_of(last) == wrong
            {
                let close_paren = skip_trivia(cx.text(), update.outer_span().end);
                cx.report(Span::new(stmt.span().start, close_paren + 1), INCORRECT_DIRECTION);
            }
        }
    }
}
