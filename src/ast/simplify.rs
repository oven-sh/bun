//! Shorter expressions with the same meaning.
//!
//! Nothing here mutates its input: the uses of an inlined constant share its node, and chunks share the files they print.

use crate::expr::PrimitiveType;
use crate::known_value::{Known, to_boolean_with_side_effects};
use crate::{
    E, Expr, ExprData, ExprNodeList, G, Loc, OpCode, OptionalChain, Ref, StoreRef, StoreSlice,
    flags,
};
use bun_alloc::{ArenaVec, AstArena};
use bun_collections::smallvec::SmallVec;
use bun_core::StackCheck;

pub trait HelperContext<'a> {
    fn arena(&self) -> &'a AstArena<'a>;
    fn stack_check(&self) -> StackCheck;
    fn is_unbound(&self, ref_: Ref) -> bool;
    fn must_keep_read(&self, ref_: Ref) -> bool {
        self.is_unbound(ref_)
    }
    fn ends_script(&self, _: &E::Call) -> bool {
        false
    }
    /// Whether `expr` starts with a variable whose value may yet be inlined there, and bundled as a result.
    fn awaits_inlining(&self, _expr: Expr) -> bool {
        false
    }
    fn can_be_removed_if_unused(&mut self, expr: &Expr) -> bool;
    /// False leaves out the rules that only save bytes. `bun run` uses the others to remove dead code.
    fn should_mangle(&self) -> bool;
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

pub fn binary(arena: &AstArena, op: OpCode, left: Expr, right: Expr) -> Expr {
    Expr::allocate(arena, E::Binary { op, left, right }, left.loc)
}

pub fn unary(arena: &AstArena, op: OpCode, value: Expr, loc: Loc) -> Expr {
    let flags = E::UnaryFlags::empty();
    Expr::allocate(arena, E::Unary { op, value, flags }, loc)
}

pub fn join_with_and(arena: &AstArena, left: Expr, right: Expr) -> Expr {
    Expr::join_with_left_associative_op(arena, OpCode::BinLogicalAnd, left, right)
}

pub fn join_with_or(arena: &AstArena, left: Expr, right: Expr) -> Expr {
    Expr::join_with_left_associative_op(arena, OpCode::BinLogicalOr, left, right)
}

fn join_with_comma(arena: &AstArena, left: Option<Expr>, right: Option<Expr>) -> Option<Expr> {
    match (left, right) {
        (Some(left), Some(right)) => Some(left.join_with_comma(arena, right)),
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

fn with_operands(arena: &AstArena, expr: Expr, e: &E::Binary, left: Expr, right: Expr) -> Expr {
    if is_unchanged(e.left, left) && is_unchanged(e.right, right) {
        return expr;
    }
    Expr::allocate(arena, E::Binary { left, right, ..*e }, expr.loc)
}

fn with_branches(arena: &AstArena, expr: Expr, e: &E::If, yes: Expr, no: Expr) -> Expr {
    if is_unchanged(e.yes, yes) && is_unchanged(e.no, no) {
        return expr;
    }
    Expr::allocate(arena, E::If { yes, no, ..*e }, expr.loc)
}

/// Simplifies an expression of which only the truthiness is used.
pub fn simplify_boolean_expr<'a>(ctx: &mut impl HelperContext<'a>, expr: Expr) -> Expr {
    let arena = ctx.arena();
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
                return unary(arena, OpCode::UnNot, value, expr.loc);
            }
        }

        ExprData::EBinary(e) if matches!(e.op, OpCode::BinLogicalAnd | OpCode::BinLogicalOr) => {
            // "if (anything && truthyNoSideEffects)" => "if (anything)"
            // "if (anything || falsyNoSideEffects)" => "if (anything)"
            let is_neutral = |right| constant(right) == Some(e.op == OpCode::BinLogicalAnd);
            if is_neutral(e.right) {
                return simplify_boolean_expr(ctx, e.left);
            }

            // "if (!!a && !!b)" => "if (a && b)"
            if ctx.should_mangle() {
                let left = simplify_boolean_expr(ctx, e.left);
                let right = simplify_boolean_expr(ctx, e.right);
                return if is_neutral(right) {
                    left
                } else {
                    with_operands(arena, expr, &e, left, right)
                };
            }
        }

        _ if !ctx.should_mangle() => {}

        ExprData::EBinary(e) => {
            if e.right.data.extract_numeric_value() == Some(0.0)
                && is_int32_or_uint32(e.left, stack_check)
            {
                match e.op {
                    // "if ((a >>> b) !== 0)" => "if (a >>> b)"
                    OpCode::BinStrictNe | OpCode::BinLooseNe => return e.left,
                    // "if ((a >>> b) === 0)" => "if (!(a >>> b))"
                    OpCode::BinStrictEq | OpCode::BinLooseEq => return e.left.not(arena),
                    _ => {}
                }
            }
        }

        ExprData::EIf(e) if !is_nested_too_deep(expr) => {
            // "if (a ? !!b : !!c)" => "if (a ? b : c)"
            let yes = simplify_boolean_expr(ctx, e.yes);
            let no = simplify_boolean_expr(ctx, e.no);
            return match (constant(yes), constant(no)) {
                // "if (a ? true : b)" => "if (a || b)"
                (Some(true), _) => join_with_or(arena, e.test, no),
                // "if (a ? false : b)" => "if (!a && b)"
                (Some(false), _) => join_with_and(arena, e.test.not(arena), no),
                // "if (a ? b : true)" => "if (!a || b)"
                (None, Some(true)) => join_with_or(arena, e.test.not(arena), yes),
                // "if (a ? b : false)" => "if (a && b)"
                (None, Some(false)) => join_with_and(arena, e.test, yes),
                (None, None) => with_branches(arena, expr, &e, yes, no),
            };
        }

        // "1" is shorter than "!0"
        ExprData::ENumber(e) if e.value() == 0.0 || e.value() == 1.0 => {}

        _ => {
            // "if ([])" => "if (true)"
            if let Some(known) = to_boolean_with_side_effects(&expr.data, stack_check)
                && (known.without_side_effects().is_some() || ctx.can_be_removed_if_unused(&expr))
            {
                return Expr::init(E::Boolean { value: known.value }, expr.loc);
            }
        }
    }

    expr
}

fn is_int32_or_uint32(expr: Expr, stack_check: StackCheck) -> bool {
    let (left, right) = match expr.data {
        // The other bitwise operators can return a bigint
        ExprData::EBinary(e) if e.op == OpCode::BinUShr => return true,
        ExprData::EBinary(e) if matches!(e.op, OpCode::BinLogicalAnd | OpCode::BinLogicalOr) => {
            (e.left, e.right)
        }
        ExprData::EIf(e) => (e.yes, e.no),
        _ => return false,
    };
    stack_check.is_safe_to_recurse()
        && is_int32_or_uint32(right, stack_check)
        && is_int32_or_uint32(left, stack_check)
}

/// The side effects of an expression whose value is not used, if it has any.
pub fn simplify_unused_expr<'a>(ctx: &mut impl HelperContext<'a>, expr: Expr) -> Option<Expr> {
    let arena = ctx.arena();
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
                && (e.can_be_removed_if_unused() || !ctx.must_keep_read(e.ref_)) =>
        {
            None
        }

        ExprData::ETemplate(e) if e.tag.is_none() && ctx.should_mangle() => {
            simplify_unused_template(ctx, &e)
        }

        ExprData::EArray(e) => {
            if !e.items.iter().any(is_spread) {
                return simplify_unused_args(ctx, &e.items);
            }

            // Arrays with "..." spread expressions can't be unwrapped because the
            // "..." triggers code evaluation via iterators. In that case, just trim
            // the other items instead and leave the array expression there.
            let items: Vec<Expr> = (e.items.iter())
                .filter_map(|&item| match item.data {
                    ExprData::EMissing(_) => None,
                    _ if ctx.should_mangle() => simplify_unused_expr(ctx, item),
                    _ => Some(item),
                })
                .collect();
            // esbuild always copies, but here a copy is not freed
            if items.len() == e.items.len()
                && (e.items.iter().zip(&items)).all(|(&before, &after)| is_unchanged(before, after))
            {
                return Some(expr);
            }
            let items = ExprNodeList::from_slice_in(&items, arena);
            Some(Expr::allocate(arena, E::Array { items, ..*e }, expr.loc))
        }

        ExprData::EObject(e) => simplify_unused_object(ctx, expr, &e),

        ExprData::EIf(e) => match (
            simplify_unused_expr(ctx, e.yes),
            simplify_unused_expr(ctx, e.no),
        ) {
            // "foo() ? 1 : 2" => "foo()"
            (None, None) => simplify_unused_expr(ctx, e.test),
            // "foo() ? 1 : bar()" => "foo() || bar()"
            (None, Some(no)) => Some(join_with_or(arena, e.test, no)),
            // "foo() ? bar() : 2" => "foo() && bar()"
            (Some(yes), None) => Some(join_with_and(arena, e.test, yes)),
            (Some(yes), Some(no)) => Some(with_branches(arena, expr, &e, yes, no)),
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
            (OpCode::UnNeg, ExprData::EBigInt(_)) if ctx.should_mangle() => None,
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
                join_with_comma(arena, result, simplify_unused_expr(ctx, part.value))
            })
        }
        ExprData::ENew(e) if can_unwrap(e.can_be_unwrapped_if_unused, &e.args) => {
            simplify_unused_args(ctx, &e.args)
        }

        // "(function() {})()" => ""
        ExprData::ECall(e) if ctx.should_mangle() && e.args.is_empty() => match e.target.data {
            ExprData::EFunction(f) if f.func.args.is_empty() && f.func.body.stmts.is_empty() => {
                ctx.ends_script(&e).then_some(expr)
            }
            ExprData::EArrow(f) if f.args.is_empty() && f.body.stmts.is_empty() => {
                ctx.ends_script(&e).then_some(expr)
            }
            _ => Some(expr),
        },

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

pub fn simplify_unused_args<'a>(ctx: &mut impl HelperContext<'a>, args: &[Expr]) -> Option<Expr> {
    args.iter().fold(None, |result, &arg| {
        let effects = if is_spread(&arg) {
            let array = E::Array {
                items: ExprNodeList::from_slice_in(&[arg], ctx.arena()),
                is_single_line: true,
                ..Default::default()
            };
            Some(Expr::allocate(ctx.arena(), array, arg.loc))
        } else {
            simplify_unused_expr(ctx, arg)
        };
        join_with_comma(ctx.arena(), result, effects)
    })
}

#[inline(never)]
fn simplify_unused_object<'a>(
    ctx: &mut impl HelperContext<'a>,
    expr: Expr,
    e: &E::Object,
) -> Option<Expr> {
    let arena = ctx.arena();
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
        let properties = G::PropertyList::from_slice_in(&properties, arena);
        return Some(Expr::allocate(
            arena,
            E::Object { properties, ..*e },
            expr.loc,
        ));
    }

    (e.properties.iter())
        .filter_map(|property| property.value)
        .fold(None, |result, value| {
            join_with_comma(arena, result, simplify_unused_expr(ctx, value))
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
fn simplify_unused_binary<'a>(
    ctx: &mut impl HelperContext<'a>,
    expr: Expr,
    e: &E::Binary,
) -> Option<Expr> {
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
            Some(Expr::allocate(
                ctx.arena(),
                E::Binary { right, ..*e },
                expr.loc,
            ))
        }

        OpCode::BinLogicalAnd | OpCode::BinLogicalOr | OpCode::BinNullishCoalescing => {
            // Preserve short-circuit behavior: the left expression is only unused if
            // the right expression can be completely removed. Otherwise, the left
            // expression is important for the branch.
            let Some(right) = simplify_unused_expr(ctx, e.right) else {
                return simplify_unused_expr(ctx, e.left);
            };

            if ctx.should_mangle() && e.op != OpCode::BinNullishCoalescing {
                let left = simplify_boolean_expr(ctx, e.left);

                // "a != null && a.b()" => "a?.b()"
                // "a == null || a.b()" => "a?.b()"
                if let Some((check, is_null)) = null_check(left)
                    && is_null == (e.op == OpCode::BinLogicalOr)
                    && variable_of(check).is_some()
                    && let Some(chain) = try_to_insert_optional_chain(ctx, check, right)
                {
                    return Some(chain);
                }
                return Some(with_operands(ctx.arena(), expr, e, left, right));
            }
            Some(with_operands(ctx.arena(), expr, e, e.left, right))
        }

        OpCode::BinAdd if ctx.should_mangle() => Some(
            simplify_unused_string_addition_chain(ctx.arena(), expr, ctx.stack_check())
                .unwrap_or(expr),
        ),

        _ => Some(expr),
    }
}

/// A loop, because these chains get too long for the stack.
#[inline(never)]
fn simplify_unused_comma_chain<'a>(
    ctx: &mut impl HelperContext<'a>,
    mut expr: Expr,
) -> Option<Expr> {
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
                Some(with_operands(ctx.arena(), expr, &e, left, right))
            }
            (left, right) => join_with_comma(ctx.arena(), left, right),
        };
    }
    result
}

/// "`a${b}c${+d}`" => "`${b}`, +d"
#[inline(never)]
fn simplify_unused_template<'a>(ctx: &mut impl HelperContext<'a>, e: &E::Template) -> Option<Expr> {
    let empty = || E::TemplateContents::Cooked(E::String::default());
    let mut result = None;
    for run in e
        .parts()
        .chunk_by(|a, b| !is_primitive(a.value) && !is_primitive(b.value))
    {
        let [first, ..] = run else { continue };
        let effects = if is_primitive(first.value) {
            simplify_unused_expr(ctx, first.value)
        } else {
            // String addition would call "valueOf" instead of "toString"
            let mut parts = ArenaVec::with_capacity_in(run.len(), ctx.arena());
            parts.extend(run.iter().map(|part| E::TemplatePart {
                tail: empty(),
                ..*part
            }));
            let parts = StoreSlice::from_bump(parts);
            Some(Expr::allocate(
                ctx.arena(),
                E::Template {
                    head: empty(),
                    parts,
                    ..*e
                },
                first.value.loc,
            ))
        };
        result = join_with_comma(ctx.arena(), result, effects);
    }
    result
}

/// `None` unless this adds strings.
fn simplify_unused_string_addition_chain(
    arena: &AstArena,
    expr: Expr,
    stack_check: StackCheck,
) -> Option<Expr> {
    match expr.data {
        // "'x' + y" => "'' + y"
        ExprData::EString(e) if e.is_blank() => Some(expr),
        ExprData::EString(_) => Some(Expr::allocate(arena, E::String::default(), expr.loc)),

        ExprData::EBinary(e) if e.op == OpCode::BinAdd && stack_check.is_safe_to_recurse() => {
            let left = simplify_unused_string_addition_chain(arena, e.left, stack_check);
            match (left, e.right.data) {
                // "('' + x) + 'y'" => "'' + x"
                (Some(_), ExprData::EString(_)) => left,
                (Some(left), _) => Some(with_operands(arena, expr, &e, left, e.right)),
                // "x + 'y'" => "x + ''"
                (None, ExprData::EString(_)) => {
                    simplify_unused_string_addition_chain(arena, e.right, stack_check)
                        .map(|right| with_operands(arena, expr, &e, e.left, right))
                }
                (None, _) => None,
            }
        }

        _ => None,
    }
}

/// A name that can be read once instead of twice. Like TypeScript, this ignores getters on the global object.
fn variable_of(expr: Expr) -> Option<Ref> {
    let id = expr.data.e_identifier()?;
    (!id.must_keep_due_to_with_stmt()).then_some(id.ref_)
}

fn is_same_variable(a: Expr, b: Expr) -> bool {
    variable_of(a)
        .zip(variable_of(b))
        .is_some_and(|(a, b)| a.eql(b))
}

/// "a == null" is `(a, true)`, "a != null" is `(a, false)`. The parser has put the constant on the right.
fn null_check(expr: Expr) -> Option<(Expr, bool)> {
    let e = expr.data.e_binary()?;
    (matches!(e.op, OpCode::BinLooseEq | OpCode::BinLooseNe)
        && matches!(e.right.data, ExprData::ENull(_)))
    .then_some((e.left, e.op == OpCode::BinLooseEq))
}

/// The rules for a binary operator whose operands are not both constant.
#[inline(never)]
pub fn mangle_binary_expr(arena: &AstArena, expr: Expr, e: &E::Binary) -> Expr {
    let (mut op, mut left, mut right) = (e.op, e.left, e.right);
    match op {
        OpCode::BinComma => return expr,

        OpCode::BinLooseEq | OpCode::BinLooseNe | OpCode::BinStrictEq | OpCode::BinStrictNe => {
            if can_change_strict_to_loose(&left.data, &right.data) {
                let is_equal = matches!(op, OpCode::BinLooseEq | OpCode::BinStrictEq);

                // "!a === true" => "!a"
                // "!a === false" => "!!a"
                if let ExprData::EBoolean(boolean) = right.data {
                    return if boolean.value == is_equal {
                        left
                    } else {
                        left.not(arena)
                    };
                }

                // "typeof a === 'string'" => "typeof a == 'string'"
                op = if is_equal {
                    OpCode::BinLooseEq
                } else {
                    OpCode::BinLooseNe
                };
            }
        }

        OpCode::BinLogicalAnd | OpCode::BinLogicalOr | OpCode::BinNullishCoalescing => {
            // "a || (b || c)" => "a || b || c"
            if operands_of(right, op).is_some() {
                return Expr::join_with_left_associative_op(arena, op, left, right);
            }

            // "a === null || a === undefined" => "a == null"
            // "a !== null && a !== undefined" => "a != null"
            for (logical, strict, loose) in [
                (
                    OpCode::BinLogicalOr,
                    OpCode::BinStrictEq,
                    OpCode::BinLooseEq,
                ),
                (
                    OpCode::BinLogicalAnd,
                    OpCode::BinStrictNe,
                    OpCode::BinLooseNe,
                ),
            ] {
                if op == logical
                    && let Some(operands) = is_binary_null_and_undefined(left, right, strict)
                {
                    (op, (left, right)) = (loose, operands);
                }
            }
        }

        _ => {}
    }

    // "(a, b) + c" => "a, b + c"
    if let Some((before, last)) = operands_of(left, OpCode::BinComma) {
        return before.join_with_comma(arena, binary(arena, op, last, right));
    }

    if op == e.op {
        expr
    } else {
        Expr::allocate(arena, E::Binary { op, left, right }, expr.loc)
    }
}

/// The operands of the comparison with null.
fn is_binary_null_and_undefined(left: Expr, right: Expr, op: OpCode) -> Option<(Expr, Expr)> {
    let (a, b) = (operands_of(left, op)?, operands_of(right, op)?);
    match (a.1.data, b.1.data) {
        _ if !is_same_variable(a.0, b.0) => None,
        (ExprData::ENull(_), ExprData::EUndefined(_)) => Some(a),
        (ExprData::EUndefined(_), ExprData::ENull(_)) => Some(b),
        _ => None,
    }
}

pub fn can_change_strict_to_loose(left: &ExprData, right: &ExprData) -> bool {
    let right = right.known_primitive();
    !matches!(right, PrimitiveType::Unknown | PrimitiveType::Mixed)
        && left.known_primitive() == right
}

pub fn values_look_the_same<'a>(ctx: &impl HelperContext<'a>, left: Expr, right: Expr) -> bool {
    if !ctx.stack_check().is_safe_to_recurse() {
        return false;
    }
    let same = |a, b| values_look_the_same(ctx, a, b);

    match (left.unwrap_inlined().data, right.unwrap_inlined().data) {
        (ExprData::EIdentifier(a), ExprData::EIdentifier(b)) => a.ref_.eql(b.ref_),
        (ExprData::EDot(a), ExprData::EDot(b)) => {
            a.optional_chain == b.optional_chain
                && a.can_be_removed_if_unused == b.can_be_removed_if_unused
                && a.name.slice() == b.name.slice()
                && same(a.target, b.target)
        }
        (ExprData::EIndex(a), ExprData::EIndex(b)) => {
            a.optional_chain == b.optional_chain
                && same(a.index, b.index)
                && same(a.target, b.target)
        }
        (ExprData::EIf(a), ExprData::EIf(b)) => {
            same(a.test, b.test) && same(a.yes, b.yes) && same(a.no, b.no)
        }
        (ExprData::EUnary(a), ExprData::EUnary(b)) => {
            a.op == b.op && a.flags == b.flags && same(a.value, b.value)
        }
        (ExprData::EBinary(a), ExprData::EBinary(b)) => {
            a.op == b.op && same(a.right, b.right) && same(a.left, b.left)
        }
        (ExprData::ECall(a), ExprData::ECall(b)) => calls_look_the_same(ctx, &a, &b, 0),
        (ExprData::ENull(_), ExprData::ENull(_))
        | (ExprData::EUndefined(_), ExprData::EUndefined(_)) => true,
        (ExprData::EBoolean(a), ExprData::EBoolean(b)) => a.value == b.value,
        // "-0" is not "0"
        (ExprData::ENumber(a), ExprData::ENumber(b)) => a.value().to_bits() == b.value().to_bits(),
        (ExprData::EBigInt(a), ExprData::EBigInt(b)) => {
            E::BigInt::check_equality(&a.value, &b.value) == Some(true)
        }
        (ExprData::EString(a), ExprData::EString(b)) => {
            a.len() == b.len()
                && a.flattened(ctx.arena())
                    .eql_string(&b.flattened(ctx.arena()))
        }
        _ => false,
    }
}

fn calls_look_the_same<'a>(
    ctx: &impl HelperContext<'a>,
    a: &E::Call,
    b: &E::Call,
    ignored_args: usize,
) -> bool {
    a.optional_chain == b.optional_chain
        && a.kind == b.kind
        && a.can_be_unwrapped_if_unused == b.can_be_unwrapped_if_unused
        && a.args.len() == b.args.len()
        && values_look_the_same(ctx, a.target, b.target)
        && (a.args.iter().zip(b.args.iter()).skip(ignored_args))
            .all(|(&a, &b)| values_look_the_same(ctx, a, b))
}

pub fn is_optional_chain(expr: Expr) -> bool {
    match expr.data {
        ExprData::EDot(e) => e.optional_chain.is_some(),
        ExprData::EIndex(e) => e.optional_chain.is_some(),
        ExprData::ECall(e) => e.optional_chain.is_some(),
        _ => false,
    }
}

/// "a.b.c" => "a?.b.c" if `test` is "a"
fn try_to_insert_optional_chain<'a>(
    ctx: &impl HelperContext<'a>,
    test: Expr,
    expr: Expr,
) -> Option<Expr> {
    if !ctx.stack_check().is_safe_to_recurse() {
        return None;
    }
    let link = |target: Expr, chain: Option<OptionalChain>| {
        if values_look_the_same(ctx, test, target) {
            return Some((target, Some(OptionalChain::Start)));
        }
        // "(a.b?.c).d" must throw without "b"
        if chain.is_none() && is_optional_chain(target) {
            return None;
        }
        Some((
            try_to_insert_optional_chain(ctx, test, target)?,
            chain.or(Some(OptionalChain::Continuation)),
        ))
    };

    // The linker can replace a property of an import, and decorator lowering a private name.
    match expr.data {
        ExprData::EDot(e) if !e.is_import_property_use => {
            let (target, optional_chain) = link(e.target, e.optional_chain)?;
            Some(Expr::allocate(
                ctx.arena(),
                E::Dot {
                    target,
                    optional_chain,
                    ..*e
                },
                expr.loc,
            ))
        }
        ExprData::EIndex(e)
            if !e.is_import_property_use
                && !matches!(e.index.data, ExprData::EPrivateIdentifier(_)) =>
        {
            let (target, optional_chain) = link(e.target, e.optional_chain)?;
            Some(Expr::allocate(
                ctx.arena(),
                E::Index {
                    target,
                    optional_chain,
                    ..*e
                },
                expr.loc,
            ))
        }
        // An unused pure call leaves its arguments behind, which would then always run.
        ExprData::ECall(e)
            if e.kind != E::CallKind::DirectEval
                && !e.kind.drops_this_of(&e.target)
                && e.can_be_unwrapped_if_unused == E::CallUnwrap::Never =>
        {
            let (target, optional_chain) = link(e.target, e.optional_chain)?;
            Some(Expr::allocate(
                ctx.arena(),
                E::Call {
                    target,
                    optional_chain,
                    args: ExprNodeList::from_slice_in(&e.args, ctx.arena()),
                    ..*e
                },
                expr.loc,
            ))
        }
        _ => None,
    }
}

/// How deep a run of branches is nested. Generated code has thousands in a row, and engines parse nesting with recursion.
pub const MAX_NESTING: usize = 128;

pub fn is_nested_too_deep(expr: Expr) -> bool {
    fn is_too_deep(expr: Expr, depth: usize) -> bool {
        let any = |operands: &[Expr]| {
            depth == MAX_NESTING || operands.iter().any(|&e| is_too_deep(e, depth + 1))
        };
        match expr.data {
            ExprData::EIf(e) => any(&[e.no, e.yes, e.test]),
            ExprData::EBinary(e) => any(&[e.left, e.right]),
            _ => false,
        }
    }
    is_too_deep(expr, 0)
}

/// The shortest way to write "test ? yes : no".
pub fn mangle_if_expr<'a>(
    ctx: &mut impl HelperContext<'a>,
    loc: Loc,
    mut test: Expr,
    mut yes: Expr,
    mut no: Expr,
) -> Expr {
    let arena = ctx.arena();
    let conditional = |test, yes, no| Expr::allocate(arena, E::If { test, yes, no }, loc);
    if !ctx.stack_check().is_safe_to_recurse() || is_nested_too_deep(no) {
        return conditional(test, yes, no);
    }

    // "(a, b) ? c : d" => "a, b ? c : d"
    if let Some((before, last)) = operands_of(test, OpCode::BinComma) {
        return before.join_with_comma(arena, mangle_if_expr(ctx, last.loc, last, yes, no));
    }

    // "!a ? b : c" => "a ? c : b"
    if let Some(value) = operand_of(test, OpCode::UnNot) {
        (test, yes, no) = (value, no, yes);
    }

    // "a ? b : b" => "a, b"
    if values_look_the_same(ctx, yes, no) {
        return if ctx.can_be_removed_if_unused(&test) {
            yes
        } else {
            test.join_with_comma(arena, yes)
        };
    }

    // "a ? true : false" => "!!a"
    // "a ? false : true" => "!a"
    if let (ExprData::EBoolean(yes), ExprData::EBoolean(no)) = (yes.data, no.data)
        && yes.value != no.value
    {
        return if yes.value {
            test.not(arena).not(arena)
        } else {
            test.not(arena)
        };
    }

    // "a ? a : b" => "a || b"
    if is_same_variable(test, yes) {
        return join_with_or(arena, test, no);
    }

    // "a ? b : a" => "a && b"
    if is_same_variable(test, no) {
        return join_with_and(arena, test, yes);
    }

    // "a ? b ? c : d : d" => "a && b ? c : d"
    if let ExprData::EIf(inner) = yes.data
        && values_look_the_same(ctx, inner.no, no)
    {
        return conditional(join_with_and(arena, test, inner.test), inner.yes, no);
    }

    // "a ? b : c ? b : d" => "a || c ? b : d"
    if let ExprData::EIf(inner) = no.data
        && values_look_the_same(ctx, yes, inner.yes)
    {
        return conditional(join_with_or(arena, test, inner.test), yes, inner.no);
    }

    // "a ? c : (b, c)" => "(a || b), c"
    // "a ? c : b && c" => "(a || b) && c"
    if let ExprData::EBinary(inner) = no.data
        && matches!(inner.op, OpCode::BinComma | OpCode::BinLogicalAnd)
        && let (b, c) = (inner.left, inner.right)
        && values_look_the_same(ctx, yes, c)
    {
        return binary(arena, inner.op, join_with_or(arena, test, b), c);
    }

    // "a ? (b, c) : c" => "(a && b), c"
    // "a ? b || c : c" => "(a && b) || c"
    if let ExprData::EBinary(inner) = yes.data
        && matches!(inner.op, OpCode::BinComma | OpCode::BinLogicalOr)
        && let (b, c) = (inner.left, inner.right)
        && values_look_the_same(ctx, c, no)
    {
        return binary(arena, inner.op, join_with_and(arena, test, b), c);
    }

    // "a ? b(c, d) : b(e, d)" => "b(a ? c : e, d)"
    if let (ExprData::ECall(y), ExprData::ECall(n)) = (yes.data, no.data)
        && let ([yes_arg, rest @ ..], [no_arg, ..]) = (y.args.slice(), n.args.slice())
        && is_spread(yes_arg) == is_spread(no_arg)
        && calls_look_the_same(ctx, &y, &n, 1)
        // The test moves past the target
        && ctx.can_be_removed_if_unused(&test)
        && ctx.can_be_removed_if_unused(&y.target)
        && !ctx.awaits_inlining(test)
    {
        let first = match (yes_arg.data, no_arg.data) {
            // "a ? b(...c) : b(...e)" => "b(...a ? c : e)"
            (ExprData::ESpread(yes), ExprData::ESpread(no)) => {
                let value = mangle_if_expr(ctx, loc, test, yes.value, no.value);
                Expr::allocate(arena, E::Spread { value }, loc)
            }
            _ => mangle_if_expr(ctx, loc, test, *yes_arg, *no_arg),
        };
        let args =
            ExprNodeList::from_iter_in(core::iter::once(first).chain(rest.iter().copied()), arena);
        return Expr::allocate(arena, E::Call { args, ..*y }, loc);
    }

    if let Some((check, is_null)) = null_check(test)
        && ctx.can_be_removed_if_unused(&check)
    {
        let (when_null, when_non_null) = if is_null { (yes, no) } else { (no, yes) };

        // "a != null ? a : b" => "a ?? b"
        if values_look_the_same(ctx, check, when_non_null) {
            return Expr::join_with_left_associative_op(
                arena,
                OpCode::BinNullishCoalescing,
                check,
                when_null,
            );
        }

        // "a != null ? a.b.c[d](e) : undefined" => "a?.b.c[d](e)"
        if matches!(when_null.data, ExprData::EUndefined(_))
            && let Some(chain) = try_to_insert_optional_chain(ctx, check, when_non_null)
        {
            return chain;
        }
    }

    conditional(test, yes, no)
}

/// "[1, ...[2, 3], 4]" => "[1, 2, 3, 4]"
pub fn inline_spreads_of_array_literals(arena: &AstArena, values: &[Expr]) -> Option<ExprNodeList> {
    let literal_of = |value: &Expr| value.data.e_spread()?.value.data.e_array();
    values.iter().find_map(literal_of)?;

    let mut result = ExprNodeList::new();
    for value in values {
        match literal_of(value) {
            Some(array) => result.extend(
                arena,
                array.items.iter().map(|&item| match item.data {
                    ExprData::EMissing(_) => Expr::init(E::Undefined {}, item.loc),
                    _ => item,
                }),
            ),
            None => result.push(arena, *value),
        }
    }
    Some(result)
}

pub fn inline_spreads_in_arguments(arena: &AstArena, args: &[Expr]) -> Option<ExprNodeList> {
    // V8 does not parse a call with 65,535 arguments, but it spreads more than that
    inline_spreads_of_array_literals(arena, args).filter(|args| args.len() < 65_000)
}

/// "{a, ...{b, c}, d}" => "{a, b, c, d}"
pub fn mangle_object_spread(arena: &AstArena, properties: &[G::Property]) -> G::PropertyList {
    // A getter runs during the spread, and reads the other properties of its own object.
    // In a method, "super" is the prototype of the object that it is written in.
    let can_be_inlined = |property: &G::Property| match property.kind {
        G::PropertyKind::Spread => true,
        G::PropertyKind::Normal if !property.flags.contains(flags::Property::IsMethod) => {
            property.flags.contains(flags::Property::IsComputed)
                || !(property.key.and_then(|key| key.data.e_string()))
                    .is_some_and(|key| key.eql_comptime(b"__proto__"))
        }
        _ => false,
    };

    let mut result = G::PropertyList::with_capacity_in(properties.len(), arena);
    for property in properties {
        let spread = property
            .value
            .filter(|_| property.kind == G::PropertyKind::Spread);
        match spread.map(|value| value.data) {
            // These have no enumerable properties of their own
            Some(
                ExprData::EBoolean(_)
                | ExprData::ENull(_)
                | ExprData::EUndefined(_)
                | ExprData::ENumber(_)
                | ExprData::EBigInt(_)
                | ExprData::ERegExp(_)
                | ExprData::EFunction(_)
                | ExprData::EArrow(_),
            ) => {}
            Some(ExprData::EObject(object)) if object.properties.iter().all(can_be_inlined) => {
                result.extend_from_slice(arena, &object.properties);
            }
            _ => result.push(arena, *property),
        }
    }
    result
}
