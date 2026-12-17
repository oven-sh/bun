use bun_lint_oxlint::ast_util::{get_inner_expression, iter_outer_expressions};
use bun_lint_oxlint::same_expression::{is_same_expression, is_same_inner_expression};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use smallvec::{SmallVec, smallvec};
use std::cmp::Ordering;

/// Checks for redundant or logically impossible comparisons.
pub struct ConstComparisons;

const REDUNDANT_LEFT_HAND_SIDE: &Message = &Message::new("", "Left-hand side of `&&` operator has no effect.");
const REDUNDANT_RIGHT_HAND_SIDE: &Message = &Message::new("", "Right-hand side of `&&` operator has no effect.");
const IMPOSSIBLE: &Message = &Message::new("", "Unexpected constant comparison");
const CONSTANT_COMPARISON: &Message = &Message::new("", "This comparison will always evaluate to {{evaluates_to}}");
const IDENTICAL_EXPRESSIONS_LOGICAL_OPERATOR: &Message = &Message::new("", "Both sides of the logical operator are the same");
const EQUIVALENT_EXPRESSIONS_LOGICAL_OPERATOR: &Message = &Message::new("", "Both sides of the logical operator are equivalent");
const COMPLEMENTARY_EXPRESSIONS_LOGICAL_OPERATOR: &Message = &Message::new("", "Unexpected constant comparison");

impl Rule for ConstComparisons {
    const META: Meta = Meta::oxlint(Plugin::Oxc, "const-comparisons", Kind::Problem);
    const ON: On = On::new()
        .binaries(&[BinOp::And, BinOp::Or])
        .binaries(&[BinOp::Lt, BinOp::Le, BinOp::Gt, BinOp::Ge])
        .finish();
    /// Comparisons of an expression with itself, reported in `finish`. In `a < a && a < a` the `&&` is reported at the
    /// same offset, and has to come first.
    type State<'a> = Vec<Expr<'a>>;

    fn new(_: &Options) -> Self {
        ConstComparisons
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<Self::State<'a>> {
        file.has_exprs([ExprTag::Binary]).then(Vec::new)
    }

    fn binary<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some((op, left, right)) = e.as_binary() else {
            return;
        };
        if !matches!(op, BinOp::And | BinOp::Or) {
            if is_same_inner_expression(left, right) {
                cx.state.push(e);
            }
            return;
        }
        if op == BinOp::Or {
            return check_redundant_logical_expression(left, right, LogicalOp::Or, cx);
        }
        // All the `&&` in `a && b && c` are checked together, starting from the outermost.
        let is_and = |it: Node| matches!(it, Node::Expr(parent) if parent.binary_op() == Some(BinOp::And));
        if !iter_outer_expressions(e).next().is_some_and(is_and) {
            check_logical_expressions(e, cx);
        }
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        for &e in &cx.state {
            if let Some((op, left, _)) = e.as_binary() {
                let is_const_truthy = matches!(op, BinOp::Le | BinOp::Ge);
                cx.report(e, CONSTANT_COMPARISON)
                    .data("evaluates_to", if is_const_truthy { "true" } else { "false" })
                    .data("left", cx.slice(left.outer_span()))
                    .data("how_often", if is_const_truthy { "always" } else { "never" })
                    .data("relation", match op {
                        BinOp::Lt => "less then",
                        BinOp::Gt => "greater than",
                        _ => "equal to",
                    });
            }
        }
    }
}

/// `expr op constant`
#[derive(Copy, Clone)]
struct ComparisonToConst<'a> {
    op: CmpOp,
    expr: Expr<'a>,
    constant: f64,
    /// The constant as written.
    literal: Expr<'a>,
    whole: Expr<'a>,
}

enum Step<'a> {
    Visit(Expr<'a>),
    /// Marks the point between the operands of the `&&` with this index.
    EndOfLeft(usize),
}

struct And<'a> {
    left: Expr<'a>,
    right: Expr<'a>,
    /// The range in the root's list of comparisons that are joined by `&&` in `left`.
    left_comparisons: std::ops::Range<usize>,
}

/// Checks every `&&` in `root`, which is one itself, for `x < 42 && x < 42` and `x < 42 && x > 42`. Each right operand
/// is compared with all the comparisons joined by `&&` in the left operand. Those are a range of the list of
/// comparisons in `root`, which is built first.
fn check_logical_expressions<'a>(root: Expr<'a>, cx: &Cx<'a, ConstComparisons>) {
    let mut steps: SmallVec<[Step<'a>; 8]> = smallvec![Step::Visit(root)];
    let mut found: SmallVec<[ComparisonToConst<'a>; 4]> = SmallVec::new();
    // Outer before inner, the order oxlint visits them in, because several can report at the same offset.
    let mut ands: SmallVec<[And<'a>; 4]> = SmallVec::new();
    while let Some(step) = steps.pop() {
        match step {
            Step::Visit(e) => {
                let e = get_inner_expression(e);
                match e.as_binary() {
                    Some((BinOp::And, left, right)) => {
                        steps.push(Step::Visit(right));
                        steps.push(Step::EndOfLeft(ands.len()));
                        steps.push(Step::Visit(left));
                        ands.push(And { left, right, left_comparisons: found.len()..found.len() });
                    }
                    _ => found.extend(comparison_to_const(e)),
                }
            }
            Step::EndOfLeft(index) => {
                if let Some(and) = ands.get_mut(index) {
                    and.left_comparisons.end = found.len();
                }
            }
        }
    }
    for and in &ands {
        if let Some(left_comparisons) = found.get(and.left_comparisons.clone())
            && !left_comparisons.is_empty()
            && let Some(comparison) = comparison_to_const(get_inner_expression(and.right))
        {
            check_right_operand(left_comparisons, comparison, and.right, cx);
        }
        check_redundant_logical_expression(and.left, and.right, LogicalOp::And, cx);
    }
}

fn check_right_operand<'a>(
    left_comparisons: &[ComparisonToConst<'a>],
    right: ComparisonToConst<'a>,
    right_operand: Expr<'a>,
    cx: &Cx<'a, ConstComparisons>,
) {
    for left in left_comparisons {
        let Some(ordering) = left.constant.partial_cmp(&right.constant) else {
            return;
        };
        if matches!((left.op, right.op, ordering), (CmpOp::Le | CmpOp::Ge, CmpOp::Le | CmpOp::Ge, Ordering::Equal)) {
            return;
        }
        if left.expr.is_parenthesized() || right.expr.is_parenthesized() || !is_same_expression(left.expr, right.expr) {
            return;
        }
        if left.op.direction() == right.op.direction() {
            let (left_span, right_span) = (left.whole.span(), right_operand.outer_span());
            let (report, other) = match left_side_is_useless(left.op, ordering) {
                true => (cx.report(right_span, REDUNDANT_LEFT_HAND_SIDE), left_span),
                false => (cx.report(left_span, REDUNDANT_RIGHT_HAND_SIDE), right_span),
            };
            report
                .first_label("If this evaluates to `true`")
                .label(other, "This will always evaluate to true.")
                .data("lhs_str", left.whole.text())
                .data("rhs_str", cx.slice(right_span));
        } else if !comparison_is_possible(left.op.direction(), ordering) {
            let report = cx.report(left.whole, IMPOSSIBLE).labels_with(|labels| {
                let requires = |it: &ComparisonToConst| {
                    let (expr, literal) = (bstr::BStr::new(left.expr.text()), bstr::BStr::new(it.literal.text()));
                    format!("Requires that `{expr} {} {literal}` ", it.op.sign())
                };
                labels.first(requires(left));
                labels.push(right.whole, requires(&right));
            });
            report.help_with(|| {
                let text = |e: Expr<'a>| bstr::BStr::new(e.text());
                let (lhs_str, rhs_str, expr_str) = (text(left.literal), text(right.literal), text(left.expr));
                let sign = match ordering {
                    Ordering::Less => '<',
                    Ordering::Greater => '>',
                    Ordering::Equal => {
                        return format!("`{expr_str}` cannot simultaneously be greater than and less than `{lhs_str}`");
                    }
                };
                format!(
                    "since `{lhs_str}` {sign} `{rhs_str}`, the expression evaluates to false for any value of `{expr_str}`"
                )
            });
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum LogicalOp {
    /// `&&`
    And,
    /// `||`
    Or,
}

fn check_redundant_logical_expression<'a>(
    left: Expr<'a>,
    right: Expr<'a>,
    op: LogicalOp,
    cx: &Cx<'a, ConstComparisons>,
) {
    let complementary = || {
        let (help, left_label, right_label) = match op {
            LogicalOp::Or => (
                "This logical expression will always evaluate to true",
                "If this expression evaluates to false",
                "This expression must evaluate to true",
            ),
            LogicalOp::And => (
                "This logical expression will always evaluate to false",
                "If this expression evaluates to true",
                "This expression cannot also evaluate to true",
            ),
        };
        cx.report(left.outer_span(), COMPLEMENTARY_EXPRESSIONS_LOGICAL_OPERATOR)
            .help(help)
            .first_label(left_label)
            .label(right.outer_span(), right_label);
    };
    if is_same_inner_expression(left, right) {
        cx.report(left.outer_span(), IDENTICAL_EXPRESSIONS_LOGICAL_OPERATOR)
            .first_label("If this expression evaluates to true")
            .label(right.outer_span(), "This expression will always evaluate to true");
        return;
    }
    let (inner_left, inner_right) = (get_inner_expression(left), get_inner_expression(right));
    if let Some(relation) = equality_relation(inner_left, inner_right) {
        match relation {
            EqualityRelation::Equivalent => drop(
                cx.report(left.outer_span(), EQUIVALENT_EXPRESSIONS_LOGICAL_OPERATOR)
                    .first_label("If this expression evaluates to true")
                    .label(right.outer_span(), "This equivalent expression will always evaluate to true"),
            ),
            EqualityRelation::Inverse => complementary(),
        }
        return;
    }
    // `foo && !foo`, `foo || !foo`
    let is_negation_of = |negated: Expr<'a>, other: Expr<'a>| {
        negated.unary_op() == Some(UnOp::Not)
            && negated.operand().is_some_and(|operand| !operand.is_parenthesized() && is_same_expression(operand, other))
    };
    if is_negation_of(inner_left, inner_right) || is_negation_of(inner_right, inner_left) {
        complementary();
    }
}

/// Returns a comparison between a number and something else. `42 < x` is normalized to `x > 42`.
fn comparison_to_const(e: Expr<'_>) -> Option<ComparisonToConst<'_>> {
    let op = CmpOp::from_binary_op(e.binary_op()?)?;
    let (left, right) = (e.left()?, e.right()?);
    let (left_literal, right_literal) = (get_inner_expression(left), get_inner_expression(right));
    if let Some(constant) = left_literal.as_number() {
        return Some(ComparisonToConst { op: op.reverse(), expr: right, constant, literal: left_literal, whole: e });
    }
    let constant = right_literal.as_number()?;
    Some(ComparisonToConst { op, expr: left, constant, literal: right_literal, whole: e })
}

enum EqualityRelation {
    Equivalent,
    Inverse,
}

fn equality_inverse_operator(op: BinOp) -> Option<BinOp> {
    match op {
        BinOp::EqEq => Some(BinOp::NotEq),
        BinOp::NotEq => Some(BinOp::EqEq),
        BinOp::EqEqEq => Some(BinOp::NotEqEq),
        BinOp::NotEqEq => Some(BinOp::EqEqEq),
        _ => None,
    }
}

fn equality_relation<'a>(left: Expr<'a>, right: Expr<'a>) -> Option<EqualityRelation> {
    let (left_op, right_op) = (left.binary_op()?, right.binary_op()?);
    let (inverse_of_left, _) = (equality_inverse_operator(left_op)?, equality_inverse_operator(right_op)?);
    let (left_left, left_right, right_left, right_right) = (left.left()?, left.right()?, right.left()?, right.right()?);
    let same_order = is_same_inner_expression(left_left, right_left) && is_same_inner_expression(left_right, right_right);
    if !same_order && !(is_same_inner_expression(left_left, right_right) && is_same_inner_expression(left_right, right_left)) {
        return None;
    }
    if left_op == right_op {
        Some(EqualityRelation::Equivalent)
    } else if inverse_of_left == right_op {
        Some(EqualityRelation::Inverse)
    } else {
        None
    }
}

fn left_side_is_useless(left_cmp_op: CmpOp, ordering: Ordering) -> bool {
    match ordering {
        // Equal constants with an inclusive comparison.
        Ordering::Equal => matches!(left_cmp_op, CmpOp::Le | CmpOp::Ge),
        Ordering::Less => left_cmp_op.direction() == CmpOpDirection::Greater,
        Ordering::Greater => left_cmp_op.direction() == CmpOpDirection::Lesser,
    }
}

fn comparison_is_possible(left_cmp_direction: CmpOpDirection, ordering: Ordering) -> bool {
    match left_cmp_direction {
        CmpOpDirection::Lesser => ordering == Ordering::Greater,
        CmpOpDirection::Greater => ordering == Ordering::Less,
    }
}

#[derive(PartialEq, Eq, Clone, Copy)]
enum CmpOpDirection {
    Lesser,
    Greater,
}

#[derive(Clone, Copy)]
enum CmpOp {
    Lt,
    Le,
    Ge,
    Gt,
}

impl CmpOp {
    fn from_binary_op(op: BinOp) -> Option<CmpOp> {
        match op {
            BinOp::Lt => Some(CmpOp::Lt),
            BinOp::Le => Some(CmpOp::Le),
            BinOp::Gt => Some(CmpOp::Gt),
            BinOp::Ge => Some(CmpOp::Ge),
            _ => None,
        }
    }

    fn sign(self) -> &'static str {
        match self {
            CmpOp::Lt => "<",
            CmpOp::Le => "<=",
            CmpOp::Ge => ">=",
            CmpOp::Gt => ">",
        }
    }

    fn reverse(self) -> CmpOp {
        match self {
            CmpOp::Lt => CmpOp::Gt,
            CmpOp::Le => CmpOp::Ge,
            CmpOp::Ge => CmpOp::Le,
            CmpOp::Gt => CmpOp::Lt,
        }
    }

    fn direction(self) -> CmpOpDirection {
        match self {
            CmpOp::Lt | CmpOp::Le => CmpOpDirection::Lesser,
            CmpOp::Ge | CmpOp::Gt => CmpOpDirection::Greater,
        }
    }
}
