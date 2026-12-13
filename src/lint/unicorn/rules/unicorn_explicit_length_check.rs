use crate::unicorn::{
    expression_uses_optional_chain, get_boolean_ancestor, is_boolean_node, is_number_value,
    is_unary_expression, pad_fix_with_token_boundary,
};
use bun_lint_oxlint::ast_util::{PRECEDENCE_COMPARE, PRECEDENCE_EQUALS, get_precedence_without_parentheses};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint::utils::ancestor_memo::AncestorMemo;

/// The option `non-zero`.
#[derive(Clone, Copy, PartialEq, Eq)]
enum NonZero {
    /// `> 0`
    GreaterThan,
    /// `!== 0`
    NotEqual,
}

/// Enforce explicitly comparing the `length` or `size` property of a value.
pub struct ExplicitLengthCheck {
    non_zero: NonZero,
}

const NON_ZERO: &Message = &Message::new(
    "",
    "Use `.{{prop_name}} {{op_and_rhs}}` when checking {{prop_name}} is not zero.",
);
const ZERO: &Message = &Message::new(
    "",
    "Use `.{{prop_name}} {{op_and_rhs}}` when checking {{prop_name}} is zero.",
);

/// Returns `true` if `comparison` checks that a length is zero and `false` if it checks that it isn't: `a.length == 0`,
/// `1 <= a.length`.
fn is_zero_length_check(comparison: Expr) -> Option<bool> {
    let ExprKind::Binary { op, left, right } = comparison.kind() else {
        return None;
    };
    let (zero_right, one_right) = (is_number_value(right, 0.0), is_number_value(right, 1.0));
    let (zero_left, one_left) = (is_number_value(left, 0.0), is_number_value(left, 1.0));
    match op {
        BinOp::EqEqEq | BinOp::EqEq if zero_right || zero_left => Some(true),
        BinOp::NotEqEq | BinOp::NotEq if zero_right || zero_left => Some(false),
        BinOp::Lt if one_right => Some(true),
        BinOp::Lt if zero_left => Some(false),
        BinOp::Gt if one_left => Some(true),
        BinOp::Gt if zero_right => Some(false),
        BinOp::Ge if one_right => Some(false),
        BinOp::Le if one_left => Some(false),
        _ => None,
    }
}

/// True if an unparenthesized operand `a === 0` of `parent` would be split up: `b == a === 0`, `a === 0 as T`.
fn binds_tighter_than(parent: Expr, operator: BinOp) -> bool {
    let precedence = if operator == BinOp::Gt { PRECEDENCE_COMPARE } else { PRECEDENCE_EQUALS };
    match parent.kind() {
        ExprKind::Binary { .. } => get_precedence_without_parentheses(parent).is_some_and(|it| it >= precedence),
        _ => matches!(parent.tag(), ExprTag::As | ExprTag::AsConst | ExprTag::Satisfies | ExprTag::NonNull),
    }
}

/// True if `node` is a comparison with the precedence of `operator`.
fn binds_like(node: Expr, operator: BinOp) -> bool {
    let is_equality = |op| matches!(op, BinOp::EqEq | BinOp::NotEq | BinOp::EqEqEq | BinOp::NotEqEq);
    node.binary_op().is_some_and(|op| is_equality(op) == is_equality(operator))
}

/// True for the `a.length` in `Boolean(a.length > 5)` or `Boolean(b(a.length))`, where more than its truthiness matters.
/// See [`is_boolean_node`].
fn is_boolean_only_to_oxlint(node: Expr) -> bool {
    if node.member_name().is_none() {
        return false;
    }
    let mut at = node;
    while let Node::Expr(parent) = at.parent() {
        match parent.kind() {
            ExprKind::Binary { op: BinOp::And | BinOp::Or, .. } => at = parent,
            ExprKind::Cond { test, .. } => return test != at,
            ExprKind::Unary { op: UnOp::Not, .. } => return false,
            ExprKind::Call(call) => return !call.callee().is_ident("Boolean"),
            _ => return true,
        }
    }
    false
}

impl ExplicitLengthCheck {
    /// `node` is replaced with a comparison of `member`.
    fn report<'a>(
        &self,
        node: Expr<'a>,
        is_zero: bool,
        member: Expr<'a>,
        auto_fix: bool,
        cx: &Cx<'a, Self>,
    ) {
        let (operator, check_code) = match (is_zero, self.non_zero) {
            (true, _) => (BinOp::EqEqEq, "=== 0"),
            (false, NonZero::GreaterThan) => (BinOp::Gt, "> 0"),
            (false, NonZero::NotEqual) => (BinOp::NotEqEq, "!== 0"),
        };
        if matches!(node.kind(), ExprKind::Binary { op, right, .. } if op == operator && is_number_value(right, 0.0))
        {
            return;
        }
        let Some(property) = member.member_name() else {
            return;
        };
        // oxlint's rule is called with the `.length`.
        cx.report(node, if is_zero { ZERO } else { NON_ZERO })
            .called_with(member)
            .data("prop_name", property)
            .data("op_and_rhs", check_code)
            // With a fix, oxlint prints its generic help instead.
            .help_with(|| match (auto_fix, std::str::from_utf8(property.bytes())) {
                (false, Ok(property)) => format!("Replace `.{property}` with `.{property} {check_code}`."),
                _ => String::new(),
            })
            .fix_where_safe(|| !is_boolean_only_to_oxlint(node), |fixer| {
                if !auto_fix {
                    return None;
                }
                let need_paren = !node.is_parenthesized()
                    && match node.parent() {
                        Node::Expr(it) if is_unary_expression(it) || it.tag() == ExprTag::Await => {
                            is_unary_expression(node) || node.tag() == ExprTag::Call
                        }
                        Node::Expr(it) if it.object() == Some(node) => true,
                        Node::Expr(it) => binds_tighter_than(it, operator) && !binds_like(node, operator),
                        _ => false,
                    };
                let (open, close): (&[u8], &[u8]) = if need_paren { (b"(", b")") } else { (b"", b"") };
                let mut fixed = [open, member.text(), b" ", check_code.as_bytes(), close].concat();
                pad_fix_with_token_boundary(fixer.file().text(), node.span(), &mut fixed);
                Some(fixer.replace(node, fixed))
            });
    }
}

impl Rule for ExplicitLengthCheck {
    const META: Meta = Meta::oxlint(Plugin::Unicorn, "explicit-length-check", Kind::Suggestion)
        .fixable(Fixable::Code);
    const ON: On = On::new().members_named(&["length", "size"]);
    /// See [`is_boolean_node`].
    type State<'a> = AncestorMemo<'a, bool>;

    fn new(options: &Options) -> Self {
        ExplicitLengthCheck {
            non_zero: match options.object(0).str("non-zero") {
                Some("not-equal") => NonZero::NotEqual,
                _ => NonZero::GreaterThan,
            },
        }
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        if file.mentions_any(&["length", "size"]) {
            Self::ON
        } else {
            On::new()
        }
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<Self::State<'a>> {
        Some(AncestorMemo::default())
    }

    fn expr<'a>(&self, member: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some((obj, name, Chain::No)) = member.as_dot() else {
            return;
        };
        if !name.name().is_any(&["length", "size"])
            || obj.tag() == ExprTag::This && !obj.is_parenthesized()
            || expression_uses_optional_chain(obj)
            || member.is_jsx_tag_name()
            || member.is_in_type_query()
        {
            return;
        }
        // `member`'s direct parent, unless `member` is parenthesized.
        let parent = member
            .parent()
            .as_expr()
            .filter(|_| !member.is_parenthesized());
        if let Some(comparison) = parent
            && let Some(is_zero) = is_zero_length_check(comparison)
        {
            let (ancestor, is_negative) = get_boolean_ancestor(comparison);
            self.report(ancestor, is_zero != is_negative, member, true, cx);
            return;
        }
        let (ancestor, is_negative) = get_boolean_ancestor(member);
        if is_boolean_node(ancestor, &mut cx.state) {
            self.report(ancestor, is_negative, member, true, cx);
            return;
        }
        // `a.length && b`, `a.length || b`, not `a.length || 1`
        if let Some(ExprKind::Binary { op, right, .. }) = parent.map(Expr::kind)
            && (op == BinOp::And
                || op == BinOp::Or && (right.tag() != ExprTag::Number || right.is_parenthesized()))
        {
            self.report(ancestor, is_negative, member, false, cx);
        }
    }
}
