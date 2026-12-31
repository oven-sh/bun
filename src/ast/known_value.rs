//! What is known about the value of an expression before it runs.
//!
//! Nothing here mutates its input, so it can be called after the parser has finished.

use crate::{E, Expr, ExprData, Loc, OpCode};
use bun_alloc::Arena;
use bun_core::StackCheck;
use core::cmp::Ordering;

#[derive(Clone, Copy, Debug)]
pub struct Known {
    pub value: bool,
    pub could_have_side_effects: bool,
}

impl Known {
    const fn constant(value: bool) -> Self {
        Self {
            value,
            could_have_side_effects: false,
        }
    }

    const fn with_side_effects(value: bool) -> Self {
        Self {
            value,
            could_have_side_effects: true,
        }
    }

    pub fn without_side_effects(self) -> Option<bool> {
        (!self.could_have_side_effects).then_some(self.value)
    }
}

pub fn to_null_or_undefined_with_side_effects(
    data: &ExprData,
    stack_check: StackCheck,
) -> Option<Known> {
    Some(match data {
        ExprData::ENull(_) | ExprData::EUndefined(_) => Known::constant(true),
        ExprData::EBoolean(_)
        | ExprData::EBranchBoolean(_)
        | ExprData::ENumber(_)
        | ExprData::EString(_)
        | ExprData::ERegExp(_)
        | ExprData::EDecimal(_)
        | ExprData::EFunction(_)
        | ExprData::EArrow(_)
        | ExprData::EBigInt(_) => Known::constant(false),
        ExprData::EObject(_) | ExprData::EArray(_) | ExprData::EClass(_) => {
            Known::with_side_effects(false)
        }
        ExprData::EUnary(e) => Known::with_side_effects(e.op == OpCode::UnVoid),
        ExprData::EBinary(e) => match e.op {
            OpCode::BinComma if stack_check.is_safe_to_recurse() => Known::with_side_effects(
                to_null_or_undefined_with_side_effects(&e.right.data, stack_check)?.value,
            ),
            // These return one of their operands
            OpCode::BinComma
            | OpCode::BinAssign
            | OpCode::BinLogicalAnd
            | OpCode::BinLogicalOr
            | OpCode::BinNullishCoalescing
            | OpCode::BinLogicalAndAssign
            | OpCode::BinLogicalOrAssign
            | OpCode::BinNullishCoalescingAssign => return None,
            _ => Known::with_side_effects(false),
        },
        ExprData::EInlinedEnum(e) => {
            to_null_or_undefined_with_side_effects(&e.value.data, stack_check)?
        }
        _ => return None,
    })
}

pub fn to_boolean_with_side_effects(data: &ExprData, stack_check: StackCheck) -> Option<Known> {
    if !stack_check.is_safe_to_recurse() {
        return None;
    }
    let to_boolean = |expr: &Expr| to_boolean_with_side_effects(&expr.data, stack_check);

    Some(match data {
        ExprData::ENull(_) | ExprData::EUndefined(_) => Known::constant(false),
        ExprData::EBoolean(e) | ExprData::EBranchBoolean(e) => Known::constant(e.value),
        ExprData::ENumber(e) => Known::constant(e.value() != 0.0 && !e.value().is_nan()),
        ExprData::EBigInt(e) => Known::constant(!E::BigInt::check_equality(&e.value, b"0")?),
        ExprData::EString(e) => Known::constant(e.is_present()),
        ExprData::EFunction(_)
        | ExprData::EArrow(_)
        | ExprData::ERegExp(_)
        | ExprData::EDecimal(_) => Known::constant(true),
        ExprData::EObject(_) | ExprData::EArray(_) | ExprData::EClass(_) => {
            Known::with_side_effects(true)
        }
        ExprData::EUnary(e) => match e.op {
            OpCode::UnVoid => Known::with_side_effects(false),
            // Never an empty string
            OpCode::UnTypeof => Known::with_side_effects(true),
            OpCode::UnNot => {
                let known = to_boolean(&e.value)?;
                Known {
                    value: !known.value,
                    ..known
                }
            }
            _ => return None,
        },
        ExprData::EBinary(e) => {
            let order =
                || (e.left.data.to_finite_number()?).partial_cmp(&e.right.data.to_finite_number()?);
            match e.op {
                OpCode::BinLogicalOr if to_boolean(&e.right)?.value => {
                    Known::with_side_effects(true)
                }
                OpCode::BinLogicalAnd if !to_boolean(&e.right)?.value => {
                    Known::with_side_effects(false)
                }
                OpCode::BinComma => Known::with_side_effects(to_boolean(&e.right)?.value),
                OpCode::BinGt => Known::constant(order()?.is_gt()),
                OpCode::BinLt => Known::constant(order()?.is_lt()),
                OpCode::BinLe => Known::constant(order()?.is_le()),
                OpCode::BinGe => Known::constant(order()?.is_ge()),
                _ => return None,
            }
        }
        ExprData::EInlinedEnum(e) => to_boolean(&e.value)?,
        ExprData::ESpecial(special) => match special {
            E::Special::ModuleExports
            | E::Special::ResolvedSpecifierString(_)
            | E::Special::InlinedMacroResult
            | E::Special::HotData => return None,
            E::Special::HotAccept | E::Special::HotAcceptVisited | E::Special::HotEnabled => {
                Known::constant(true)
            }
            E::Special::HotDisabled => Known::constant(false),
        },
        _ => return None,
    })
}

/// Equivalent of esbuild's js_ast_helpers.ToInt32
pub fn to_int32(f: f64) -> i32 {
    // Special-case non-finite numbers
    if !f.is_finite() {
        return 0;
    }

    // The `%` keeps the value in [0, u32::MAX], so the `as u32` cast is exact
    // (and would saturate rather than be UB if it weren't).
    let uint: u32 = (f.abs() % (u32::MAX as f64 + 1.0)) as u32;
    let int: i32 = uint as i32; // bitcast (same-width int cast reinterprets bits)
    if f < 0.0 { 0i32.wrapping_sub(int) } else { int }
}

/// The result of an arithmetic or relational operator on two constants.
#[inline(never)]
pub fn fold_binary_operator(loc: Loc, e: &E::Binary, arena: &Arena) -> Option<Expr> {
    let compare = |holds: fn(Ordering) -> bool| {
        let (left, right) = (&e.left.data, &e.right.data);
        let order = match Expr::extract_numeric_values_in_safe_range(left, right) {
            Some([left, right]) => left.partial_cmp(&right)?,
            None => {
                let left = ExprData::extract_string_value(*left)?;
                let right = ExprData::extract_string_value(*right)?;
                if left.is_utf8() != right.is_utf8() {
                    return None;
                }
                left.flattened(arena).order(&right.flattened(arena))
            }
        };
        Some(Expr::init(
            E::Boolean {
                value: holds(order),
            },
            loc,
        ))
    };
    match e.op {
        OpCode::BinLt => return compare(Ordering::is_lt),
        OpCode::BinGt => return compare(Ordering::is_gt),
        OpCode::BinLe => return compare(Ordering::is_le),
        OpCode::BinGe => return compare(Ordering::is_ge),
        _ => {}
    }

    let [left, right] = Expr::extract_numeric_values(&e.left.data, &e.right.data)?;
    let value = match e.op {
        OpCode::BinAdd => left + right,
        OpCode::BinSub => left - right,
        OpCode::BinMul => left * right,
        OpCode::BinDiv => left / right,
        // Rust `%` on f64 has libc fmod semantics (LLVM frem),
        // which matches what JavaScriptCore does:
        // https://github.com/oven-sh/WebKit/blob/7a0b13626e5db69aa5a32d037431d381df5dfb61/Source/JavaScriptCore/runtime/MathCommon.cpp#L574-L597
        OpCode::BinRem => left % right,
        OpCode::BinPow => crate::math::pow(left, right),
        OpCode::BinShl => to_int32(left).wrapping_shl(to_int32(right) as u32).into(),
        OpCode::BinShr => to_int32(left).wrapping_shr(to_int32(right) as u32).into(),
        OpCode::BinUShr => (to_int32(left) as u32)
            .wrapping_shr(to_int32(right) as u32)
            .into(),
        OpCode::BinBitwiseAnd => (to_int32(left) & to_int32(right)).into(),
        OpCode::BinBitwiseOr => (to_int32(left) | to_int32(right)).into(),
        OpCode::BinBitwiseXor => (to_int32(left) ^ to_int32(right)).into(),
        _ => return None,
    };
    Some(Expr::init(E::Number::new(value), loc))
}

/// "false && a" => "false", "null ?? a" => "a"
pub fn fold_logical_operator(e: &E::Binary, stack_check: StackCheck) -> Option<Expr> {
    let (left, is_short_circuit) = match e.op {
        OpCode::BinLogicalOr => (
            to_boolean_with_side_effects(&e.left.data, stack_check)?,
            true,
        ),
        OpCode::BinLogicalAnd => (
            to_boolean_with_side_effects(&e.left.data, stack_check)?,
            false,
        ),
        OpCode::BinNullishCoalescing => (
            to_null_or_undefined_with_side_effects(&e.left.data, stack_check)?,
            false,
        ),
        _ => return None,
    };
    if left.value == is_short_circuit {
        Some(e.left)
    } else {
        left.without_side_effects().map(|_| e.right)
    }
}
