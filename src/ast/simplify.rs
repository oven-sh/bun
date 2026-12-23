//! Shorter expressions with the same meaning.
//!
//! Nothing here mutates its input: the uses of an inlined constant share its node.

use crate::expr::PrimitiveType;
use crate::known_value::{Known, to_boolean_with_side_effects};
use crate::{E, Expr, ExprData, ExprNodeList, G, Loc, OpCode, Ref, StoreRef, flags};
use bun_alloc::AstAlloc;
use bun_collections::smallvec::SmallVec;
use bun_core::StackCheck;

pub trait HelperContext {
    fn stack_check(&self) -> StackCheck;
    fn is_unbound(&self, ref_: Ref) -> bool;
    fn can_be_removed_if_unused(&mut self, expr: &Expr) -> bool;
}

/// The operands of `expr`, if its operator is `op`.
#[inline]
pub fn operands_of(expr: Expr, op: OpCode) -> Option<(Expr, Expr)> {
    let e = expr.data.e_binary()?;
    (e.op == op).then_some((e.left, e.right))
}

/// The operand of `expr`, if its operator is `op`.
#[inline]
pub fn operand_of(expr: Expr, op: OpCode) -> Option<Expr> {
    let e = expr.data.e_unary()?;
    (e.op == op).then_some(e.value)
}

pub(crate) fn binary(op: OpCode, left: Expr, right: Expr) -> Expr {
    Expr::init(E::Binary { op, left, right }, left.loc)
}

fn unary(op: OpCode, value: Expr, loc: Loc) -> Expr {
    let flags = E::UnaryFlags::empty();
    Expr::init(E::Unary { op, value, flags }, loc)
}

fn join_with_and(left: Expr, right: Expr) -> Expr {
    Expr::join_with_left_associative_op(OpCode::BinLogicalAnd, left, right)
}

fn join_with_or(left: Expr, right: Expr) -> Expr {
    Expr::join_with_left_associative_op(OpCode::BinLogicalOr, left, right)
}

fn join_with_comma(left: Option<Expr>, right: Option<Expr>) -> Option<Expr> {
    match (left, right) {
        (Some(left), Some(right)) => Some(left.join_with_comma(right)),
        _ => left.or(right),
    }
}

/// Whether simplifying `before` gave the same node back.
fn is_unchanged(before: Expr, after: Expr) -> bool {
    fn same<T>(a: StoreRef<T>, b: StoreRef<T>) -> bool {
        core::ptr::eq(a.get(), b.get())
    }
    match (before.data, after.data) {
        (ExprData::EArray(a), ExprData::EArray(b)) => same(a, b),
        (ExprData::EBinary(a), ExprData::EBinary(b)) => same(a, b),
        (ExprData::ECall(a), ExprData::ECall(b)) => same(a, b),
        (ExprData::EIf(a), ExprData::EIf(b)) => same(a, b),
        (ExprData::ENew(a), ExprData::ENew(b)) => same(a, b),
        (ExprData::EObject(a), ExprData::EObject(b)) => same(a, b),
        (ExprData::EString(a), ExprData::EString(b)) => same(a, b),
        (ExprData::ETemplate(a), ExprData::ETemplate(b)) => same(a, b),
        (ExprData::EUnary(a), ExprData::EUnary(b)) => same(a, b),
        (a, b) => a.tag() == b.tag(),
    }
}

fn with_operands(expr: Expr, e: &E::Binary, left: Expr, right: Expr) -> Expr {
    if is_unchanged(e.left, left) && is_unchanged(e.right, right) {
        return expr;
    }
    Expr::init(E::Binary { left, right, ..*e }, expr.loc)
}

fn with_branches(expr: Expr, e: &E::If, yes: Expr, no: Expr) -> Expr {
    if is_unchanged(e.yes, yes) && is_unchanged(e.no, no) {
        return expr;
    }
    Expr::init(E::If { yes, no, ..*e }, expr.loc)
}

/// Simplifies an expression of which only the truthiness is used.
pub fn simplify_boolean_expr(ctx: &mut impl HelperContext, expr: Expr) -> Expr {
    let stack_check = ctx.stack_check();
    if !stack_check.is_safe_to_recurse() {
        return expr;
    }
    let constant = |expr: Expr| {
        // These never are, and finding that out walks all of their right side
        if let ExprData::EBinary(e) = operand_of(expr, OpCode::UnNot).unwrap_or(expr).data
            && matches!(e.op, OpCode::BinLogicalAnd | OpCode::BinLogicalOr)
        {
            return None;
        }
        to_boolean_with_side_effects(&expr.data, stack_check).and_then(Known::without_side_effects)
    };

    match expr.data {
        ExprData::EUnary(e) if e.op == OpCode::UnNot => {
            // "!!a" => "a"
            if let Some(value) = operand_of(e.value, OpCode::UnNot) {
                return simplify_boolean_expr(ctx, value);
            }

            let value = simplify_boolean_expr(ctx, e.value);
            if !is_unchanged(e.value, value) {
                return unary(OpCode::UnNot, value, expr.loc);
            }
        }

        ExprData::EBinary(e) if matches!(e.op, OpCode::BinLogicalAnd | OpCode::BinLogicalOr) => {
            // "if (anything && truthyNoSideEffects)" => "if (anything)"
            // "if (anything || falsyNoSideEffects)" => "if (anything)"
            if constant(e.right) == Some(e.op == OpCode::BinLogicalAnd) {
                return simplify_boolean_expr(ctx, e.left);
            }
        }

        _ => {}
    }

    expr
}

/// The side effects of an expression whose value is not used, if it has any.
pub fn simplify_unused_expr(ctx: &mut impl HelperContext, expr: Expr) -> Option<Expr> {
    if !ctx.stack_check().is_safe_to_recurse() {
        return Some(expr);
    }

    match expr.data {
        ExprData::ENull(_)
        | ExprData::EUndefined(_)
        | ExprData::EMissing(_)
        | ExprData::EBoolean(_)
        | ExprData::EBranchBoolean(_)
        | ExprData::ENumber(_)
        | ExprData::EBigInt(_)
        | ExprData::EString(_)
        | ExprData::ERegExp(_)
        | ExprData::EFunction(_)
        | ExprData::EArrow(_)
        | ExprData::EImportMeta(_)
        | ExprData::EInlinedEnum(_) => None,

        // It throws before "super()".
        ExprData::EThis(_) if ctx.can_be_removed_if_unused(&expr) => None,

        ExprData::EDot(e) if e.can_be_removed_if_unused => None,

        ExprData::EIdentifier(e)
            if !e.must_keep_due_to_with_stmt()
                && (e.can_be_removed_if_unused() || !ctx.is_unbound(e.ref_)) =>
        {
            None
        }

        ExprData::EArray(e) => {
            if !e.items.iter().any(is_spread) {
                return simplify_unused_args(ctx, &e.items);
            }

            // Arrays with "..." spread expressions can't be unwrapped because the
            // "..." triggers code evaluation via iterators. In that case, just trim
            // the holes instead and leave the array expression there.
            let is_present = |item: &Expr| !matches!(item.data, ExprData::EMissing(_));
            // esbuild always copies, but here a copy is not freed
            if e.items.iter().all(is_present) {
                return Some(expr);
            }
            let items = AstAlloc::vec_from_iter(e.items.iter().copied().filter(is_present));
            Some(Expr::init(E::Array { items, ..*e }, expr.loc))
        }

        ExprData::EObject(e) => simplify_unused_object(ctx, expr, &e),

        ExprData::EIf(e) => match (
            simplify_unused_expr(ctx, e.yes),
            simplify_unused_expr(ctx, e.no),
        ) {
            // "foo() ? 1 : 2" => "foo()"
            (None, None) => simplify_unused_expr(ctx, e.test),
            // "foo() ? 1 : bar()" => "foo() || bar()"
            (None, Some(no)) => Some(join_with_or(e.test, no)),
            // "foo() ? bar() : 2" => "foo() && bar()"
            (Some(yes), None) => Some(join_with_and(e.test, yes)),
            (Some(yes), Some(no)) => Some(with_branches(expr, &e, yes, no)),
        },

        ExprData::EUnary(e) => match (e.op, e.value.data) {
            // "typeof x" must not be transformed into if "x" since doing so could
            // cause an exception to be thrown. Instead we can just remove it since
            // "typeof x" is special-cased in the standard to never throw.
            (OpCode::UnTypeof, ExprData::EIdentifier(_))
                if e.flags
                    .contains(E::UnaryFlags::WAS_ORIGINALLY_TYPEOF_IDENTIFIER) =>
            {
                None
            }
            // These operators must not have any type conversions that can execute code
            // such as "toString" or "valueOf". They must also never throw any exceptions.
            (OpCode::UnVoid | OpCode::UnNot | OpCode::UnTypeof, _) => {
                simplify_unused_expr(ctx, e.value)
            }
            _ => Some(expr),
        },

        ExprData::EBinary(e) => simplify_unused_binary(ctx, expr, &e),

        // A call that has been marked "__PURE__" can be removed if all arguments
        // can be removed. The annotation causes us to ignore the target.
        ExprData::ECall(e) if can_unwrap(e.can_be_unwrapped_if_unused, &e.args) => {
            simplify_unused_args(ctx, &e.args)
        }
        ExprData::ETemplate(e) if e.tag.is_some_and(|tag| tag.can_be_unwrapped_if_unused) => {
            e.parts().iter().fold(None, |result, part| {
                join_with_comma(result, simplify_unused_expr(ctx, part.value))
            })
        }
        ExprData::ENew(e) if can_unwrap(e.can_be_unwrapped_if_unused, &e.args) => {
            simplify_unused_args(ctx, &e.args)
        }

        _ => Some(expr),
    }
}

fn can_unwrap(unwrap: E::CallUnwrap, args: &[Expr]) -> bool {
    match unwrap {
        E::CallUnwrap::Never => false,
        E::CallUnwrap::IfUnused => true,
        E::CallUnwrap::IfUnusedAndToStringSafe => {
            args.first().is_none_or(|it| it.data.is_safe_to_string())
        }
    }
}

fn is_spread(expr: &Expr) -> bool {
    matches!(expr.data, ExprData::ESpread(_))
}

fn simplify_unused_args(ctx: &mut impl HelperContext, args: &[Expr]) -> Option<Expr> {
    args.iter().fold(None, |result, &arg| {
        let effects = if is_spread(&arg) {
            let array = E::Array {
                items: AstAlloc::vec_from_iter([arg]),
                is_single_line: true,
                ..Default::default()
            };
            Some(Expr::init(array, arg.loc))
        } else {
            simplify_unused_expr(ctx, arg)
        };
        join_with_comma(result, effects)
    })
}

#[inline(never)]
fn simplify_unused_object(ctx: &mut impl HelperContext, expr: Expr, e: &E::Object) -> Option<Expr> {
    let is_computed = |property: &G::Property| property.flags.contains(flags::Property::IsComputed);

    // "..." runs getters and a computed key runs "toString". No operator does the
    // same to a key, which can be a symbol. Trim the rest and leave the object there.
    if e.properties.iter().any(|property| {
        property.kind == G::PropertyKind::Spread
            || (is_computed(property)
                && !property.key.is_some_and(|key| key.is_primitive_literal()))
    }) {
        let mut is_changed = false;
        let properties = Vec::from_iter(e.properties.iter().filter_map(|&property| {
            if property.kind == G::PropertyKind::Spread
                || (is_computed(&property) && property.value.is_some_and(is_zero))
            {
                return Some(property);
            }
            let original = property.value?;
            let value = simplify_unused_expr(ctx, original);
            is_changed |= !value.is_some_and(|value| is_unchanged(original, value));
            match value {
                None => is_computed(&property).then(|| G::Property {
                    flags: flags::Property::IsComputed.into(),
                    key: property.key,
                    value: Some(Expr::init(E::Number::new(0.0), original.loc)),
                    ..Default::default()
                }),
                value => Some(G::Property { value, ..property }),
            }
        }));
        if !is_changed {
            return Some(expr);
        }
        let properties = AstAlloc::vec_from_slice(&properties);
        return Some(Expr::init(E::Object { properties, ..*e }, expr.loc));
    }

    (e.properties.iter())
        .filter_map(|property| property.value)
        .fold(None, |result, value| {
            join_with_comma(result, simplify_unused_expr(ctx, value))
        })
}

fn is_zero(expr: Expr) -> bool {
    matches!(expr.data, ExprData::ENumber(number) if number.value() == 0.0)
}

/// Never true for a symbol.
fn is_primitive(expr: Expr) -> bool {
    expr.known_primitive() != PrimitiveType::Unknown
}

#[inline]
fn simplify_unused_binary(ctx: &mut impl HelperContext, expr: Expr, e: &E::Binary) -> Option<Expr> {
    match e.op {
        // These operators must not have any type conversions that can execute code
        // such as "toString" or "valueOf". They must also never throw any exceptions.
        OpCode::BinStrictEq | OpCode::BinStrictNe | OpCode::BinComma => {
            simplify_unused_comma_chain(ctx, expr)
        }

        // We can simplify "==" and "!=" even though they can call "toString" and/or
        // "valueOf" if we can statically determine that the types of both sides are
        // primitives. In that case there won't be any chance for user-defined
        // "toString" and/or "valueOf" to be called.
        OpCode::BinLooseEq
        | OpCode::BinLooseNe
        | OpCode::BinLt
        | OpCode::BinGt
        | OpCode::BinLe
        | OpCode::BinGe
            if is_primitive(e.left) && is_primitive(e.right) =>
        {
            simplify_unused_args(ctx, &[e.left, e.right])
        }

        // "a == 123" => "a == 0"
        OpCode::BinLooseEq | OpCode::BinLooseNe
            if matches!(e.right.data, ExprData::ENumber(_)) && !is_zero(e.right) =>
        {
            let right = Expr::init(E::Number::new(0.0), e.right.loc);
            Some(Expr::init(E::Binary { right, ..*e }, expr.loc))
        }

        OpCode::BinLogicalAnd | OpCode::BinLogicalOr | OpCode::BinNullishCoalescing => {
            // Preserve short-circuit behavior: the left expression is only unused if
            // the right expression can be completely removed. Otherwise, the left
            // expression is important for the branch.
            let Some(right) = simplify_unused_expr(ctx, e.right) else {
                return simplify_unused_expr(ctx, e.left);
            };
            Some(with_operands(expr, e, e.left, right))
        }

        _ => Some(expr),
    }
}

/// A loop, because these chains get too long for the stack.
#[inline(never)]
fn simplify_unused_comma_chain(ctx: &mut impl HelperContext, mut expr: Expr) -> Option<Expr> {
    let mut chain = SmallVec::<[(Expr, StoreRef<E::Binary>); 8]>::new();
    while let ExprData::EBinary(e) = expr.data
        && matches!(
            e.op,
            OpCode::BinStrictEq | OpCode::BinStrictNe | OpCode::BinComma
        )
    {
        chain.push((expr, e));
        expr = e.left;
    }

    let mut result = simplify_unused_expr(ctx, expr);
    while let Some((expr, e)) = chain.pop() {
        result = match (result, simplify_unused_expr(ctx, e.right)) {
            (Some(left), Some(right)) if e.op == OpCode::BinComma => {
                Some(with_operands(expr, &e, left, right))
            }
            (left, right) => join_with_comma(left, right),
        };
    }
    result
}

pub fn can_change_strict_to_loose(left: &ExprData, right: &ExprData) -> bool {
    let right = right.known_primitive();
    !matches!(right, PrimitiveType::Unknown | PrimitiveType::Mixed)
        && left.known_primitive() == right
}

pub fn is_optional_chain(expr: Expr) -> bool {
    match expr.data {
        ExprData::EDot(e) => e.optional_chain.is_some(),
        ExprData::EIndex(e) => e.optional_chain.is_some(),
        ExprData::ECall(e) => e.optional_chain.is_some(),
        _ => false,
    }
}

/// "[1, ...[2, 3], 4]" => "[1, 2, 3, 4]"
pub fn inline_spreads_of_array_literals(values: &[Expr]) -> ExprNodeList {
    let literal_of = |value: &Expr| value.data.e_spread()?.value.data.e_array();
    let mut result = AstAlloc::vec();
    for value in values {
        match literal_of(value) {
            Some(array) => result.extend(array.items.iter().map(|&item| match item.data {
                ExprData::EMissing(_) => Expr::init(E::Undefined {}, item.loc),
                _ => item,
            })),
            None => result.push(*value),
        }
    }
    result
}
