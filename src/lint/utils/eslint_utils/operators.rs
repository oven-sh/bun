//! The unary and binary operators on static values.

use super::js_number::to_int32;
use super::static_value::{Eval, MAX_LEN, StaticValue, Stop};
use super::{js_bigint, js_number, js_string};
use crate::ast::{BinOp, UnOp};
use std::cmp::Ordering;

/// `ToNumeric`
enum Numeric {
    Number(f64),
    BigInt(i128),
}

fn to_numeric(value: &StaticValue<'_>) -> Eval<Numeric> {
    match value.to_primitive()? {
        StaticValue::BigInt(n) => Ok(Numeric::BigInt(n)),
        primitive => Ok(Numeric::Number(primitive.to_number()?)),
    }
}

/// `op operand`, for the operators that ESTree calls a `UnaryExpression`, except `delete` and
/// `void`.
pub(super) fn unary<'a>(op: UnOp, operand: &StaticValue<'a>) -> Eval<StaticValue<'a>> {
    Ok(match op {
        UnOp::Minus => match to_numeric(operand)? {
            Numeric::Number(n) => StaticValue::Number(-n),
            Numeric::BigInt(n) => StaticValue::BigInt(n.checked_neg().ok_or(Stop::Abort)?),
        },
        UnOp::Plus => StaticValue::Number(operand.to_number()?),
        UnOp::Not => StaticValue::Bool(!operand.is_truthy()),
        UnOp::BitNot => match to_numeric(operand)? {
            Numeric::Number(n) => StaticValue::Number(f64::from(!to_int32(n))),
            Numeric::BigInt(n) => StaticValue::BigInt(!n),
        },
        UnOp::Typeof => StaticValue::string(operand.type_of().as_bytes()),
        _ => return Err(Stop::NotStatic),
    })
}

/// `left op right`, for the operators that ESTree calls a `BinaryExpression`, except `in` and
/// `instanceof`.
pub(super) fn binary<'a>(
    op: BinOp,
    left: &StaticValue<'a>,
    right: &StaticValue<'a>,
) -> Eval<StaticValue<'a>> {
    let is = |accepts: fn(Ordering) -> bool| -> Eval<StaticValue<'a>> {
        Ok(StaticValue::Bool(left.compare(right)?.is_some_and(accepts)))
    };
    match op {
        BinOp::EqEq => return Ok(StaticValue::Bool(left.loose_equals(right)?)),
        BinOp::NotEq => return Ok(StaticValue::Bool(!left.loose_equals(right)?)),
        BinOp::EqEqEq => return Ok(StaticValue::Bool(left.strict_equals(right)?)),
        BinOp::NotEqEq => return Ok(StaticValue::Bool(!left.strict_equals(right)?)),
        BinOp::Lt => return is(Ordering::is_lt),
        BinOp::Le => return is(Ordering::is_le),
        BinOp::Gt => return is(Ordering::is_gt),
        BinOp::Ge => return is(Ordering::is_ge),
        BinOp::Add => {
            let (left, right) = (left.to_primitive()?, right.to_primitive()?);
            if matches!(left, StaticValue::String(_)) || matches!(right, StaticValue::String(_)) {
                let text = js_string::concat(left.to_string()?, right.to_string()?);
                return if text.len() > MAX_LEN {
                    Err(Stop::Abort)
                } else {
                    Ok(StaticValue::String(text))
                };
            }
        }
        _ => {}
    }
    match (to_numeric(left)?, to_numeric(right)?) {
        (Numeric::Number(a), Numeric::Number(b)) => Ok(StaticValue::Number(
            js_number::binary_operation(op, a, b).ok_or(Stop::NotStatic)?,
        )),
        (Numeric::BigInt(a), Numeric::BigInt(b)) => Ok(StaticValue::BigInt(
            js_bigint::binary_operation(op, a, b).ok_or(Stop::Abort)?,
        )),
        _ => Err(Stop::Abort),
    }
}
