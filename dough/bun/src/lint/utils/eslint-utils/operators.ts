"use on demand";
"use among threads";
import { bytesNear } from "../../../../rust/bytes.ts";
import { wrappingShlI32 } from "../../../../rust/rare.ts";
import { Wide } from "../../../../rust/wide.ts";
import { bitOf, int } from "dough";
import { callsPow } from "./calls.ts";
import { toInt32, toUint32 } from "./js-number.ts";
import { jsStringConcat } from "./js-string.ts";
import {
  MAX_LEN,
  type StaticValue,
  StaticValueKind,
  Stop,
  ThrownStaticValueStop,
  staticValueCompare,
  staticValueIsTruthy,
  staticValueLooseEquals,
  staticValueStrictEquals,
  staticValueString_U8s,
  staticValueToNumber,
  staticValueToPrimitive,
  staticValueToString,
  staticValueTypeOf,
} from "./static-value.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { BinOp, UnOp } from "../../../sema/hir.ts";

/** `ToNumeric` */
const enum NumericKind {
  Number,
  BigInt,
}
type Numeric = { readonly kind: NumericKind.Number; readonly value: number } | { readonly kind: NumericKind.BigInt; readonly value: Wide };

function toNumeric(value: StaticValue): Numeric | ThrownStaticValueStop {
  const primitive = staticValueToPrimitive(value);
  if (primitive instanceof ThrownStaticValueStop) return primitive;
  if (primitive.kind === StaticValueKind.BigInt) return { kind: NumericKind.BigInt, value: primitive.value };
  const primitiveNumber = staticValueToNumber(primitive);
  if (primitiveNumber instanceof ThrownStaticValueStop) return primitiveNumber;
  return { kind: NumericKind.Number, value: primitiveNumber };
}

/**
 * `op operand`, for the operators that ESTree calls a `UnaryExpression`, except `delete` and
 * `void`.
 */
export function unary(op: UnOp, operand: StaticValue): StaticValue | ThrownStaticValueStop {
  switch (op) {
    case UnOp.Minus: {
      const result = toNumeric(operand);
      if (result instanceof ThrownStaticValueStop) return result;
      if (result.kind === NumericKind.Number) {
        const n = result.value;
        return { kind: StaticValueKind.Number, value: -n };
      }
      const checkedNeg = result.value.checkedNeg();
      if (checkedNeg === null) return new ThrownStaticValueStop(Stop.Abort);
      return { kind: StaticValueKind.BigInt, value: checkedNeg };
    }
    case UnOp.Plus: {
      const operandNumber = staticValueToNumber(operand);
      if (operandNumber instanceof ThrownStaticValueStop) return operandNumber;
      return { kind: StaticValueKind.Number, value: operandNumber };
    }
    case UnOp.Not:
      return { kind: StaticValueKind.Bool, value: !staticValueIsTruthy(operand) };
    case UnOp.BitNot: {
      const numeric = toNumeric(operand);
      if (numeric instanceof ThrownStaticValueStop) return numeric;
      if (numeric.kind === NumericKind.Number) {
        const n = numeric.value;
        return { kind: StaticValueKind.Number, value: ~toInt32(n) };
      }
      return { kind: StaticValueKind.BigInt, value: numeric.value.not() };
    }
    case UnOp.Typeof:
      return staticValueString_U8s(bytesNear(staticValueTypeOf(operand)));
    default:
      return new ThrownStaticValueStop(Stop.NotStatic);
  }
}

function numberOperation(op: BinOp, a: number, b: number): number | ThrownStaticValueStop {
  const shift = toUint32(b) & 31;
  switch (op) {
    case BinOp.Add:
      return a + b;
    case BinOp.Sub:
      return a - b;
    case BinOp.Mul:
      return a * b;
    case BinOp.Div:
      return a / b;
    case BinOp.Rem:
      return a % b;
    case BinOp.Pow:
      return callsPow(a, b);
    case BinOp.Shl:
      return wrappingShlI32(toInt32(a), shift) as number;
    case BinOp.Shr:
      return (toInt32(a) >> shift) as number;
    case BinOp.UShr:
      return (toUint32(a) >>> shift) as number;
    case BinOp.BitAnd:
      return (toInt32(a) & toInt32(b)) as number;
    case BinOp.BitOr:
      return (toInt32(a) | toInt32(b)) as number;
    case BinOp.BitXor:
      return (toInt32(a) ^ toInt32(b)) as number;
    default:
      return new ThrownStaticValueStop(Stop.NotStatic);
  }
}

/** `null` if it throws, or if the result doesn't fit. */
function bigintOperation(op: BinOp, a: Wide, b: Wide): Wide | null {
  switch (op) {
    case BinOp.Add:
      return a.checkedAdd(b);
    case BinOp.Sub:
      return a.checkedSub(b);
    case BinOp.Mul:
      return a.checkedMul(b);
    case BinOp.Div:
      return a.checkedDiv(b);
    case BinOp.Rem:
      return a.checkedRem(b);
    case BinOp.Pow:
      if (!(!b.isLess(new Wide(0n, 0n)) && !new Wide(0xffffffffn, 0n).isLess(b))) return null;
      return a.checkedPow(int(b.low));
    case BinOp.Shl: {
      if (!b.isLess(new Wide(0n, 0n))) {
        const f = (a: Wide, b: Wide): Wide | null => {
          // `a << b` for `b >= 0`
          if (!(!b.isLess(new Wide(0n, 0n)) && !new Wide(0xffffffffn, 0n).isLess(b))) return null;
          const shifted = a.checkedShl(int(b.low));
          if (shifted === null) return null;
          return shifted.sar(int(b.low & 127n)).equals(a) ? shifted : null;
        };
        return f(a, b);
      }
      const checkedNeg = b.checkedNeg();
      if (checkedNeg === null) return null;
      const wide = new Wide(127n, 0n);
      return a.sar(int(((wide.isLess(checkedNeg) ? -1 : bitOf(checkedNeg.isLess(wide))) < 0 ? wide : checkedNeg).low & 127n));
    }
    case BinOp.Shr: {
      if (!b.isLess(new Wide(0n, 0n))) {
        const wide = new Wide(127n, 0n);
        return a.sar(int(((wide.isLess(b) ? -1 : bitOf(b.isLess(wide))) < 0 ? wide : b).low & 127n));
      }
      const checkedNeg = b.checkedNeg();
      if (checkedNeg === null) return null;
      const f = (a: Wide, b: Wide): Wide | null => {
        if (!(!b.isLess(new Wide(0n, 0n)) && !new Wide(0xffffffffn, 0n).isLess(b))) return null;
        const shifted = a.checkedShl(int(b.low));
        if (shifted === null) return null;
        return shifted.sar(int(b.low & 127n)).equals(a) ? shifted : null;
      };
      return f(a, checkedNeg);
    }
    case BinOp.BitAnd:
      return a.and(b);
    case BinOp.BitOr:
      return a.or(b);
    case BinOp.BitXor:
      return a.xor(b);
    default:
      return null;
  }
}

/**
 * `left op right`, for the operators that ESTree calls a `BinaryExpression`, except `in` and
 * `instanceof`.
 */
export function binary(op: BinOp, left: StaticValue, right: StaticValue): StaticValue | ThrownStaticValueStop {
  switch (op) {
    case BinOp.EqEq: {
      const result = staticValueLooseEquals(left, right);
      if (result instanceof ThrownStaticValueStop) return result;
      return { kind: StaticValueKind.Bool, value: result };
    }
    case BinOp.NotEq: {
      const result = staticValueLooseEquals(left, right);
      if (result instanceof ThrownStaticValueStop) return result;
      return { kind: StaticValueKind.Bool, value: !result };
    }
    case BinOp.EqEqEq: {
      const result = staticValueStrictEquals(left, right);
      if (result instanceof ThrownStaticValueStop) return result;
      return { kind: StaticValueKind.Bool, value: result };
    }
    case BinOp.NotEqEq: {
      const result = staticValueStrictEquals(left, right);
      if (result instanceof ThrownStaticValueStop) return result;
      return { kind: StaticValueKind.Bool, value: !result };
    }
    case BinOp.Lt: {
      const result = staticValueCompare(left, right);
      if (result instanceof ThrownStaticValueStop) return result;
      return { kind: StaticValueKind.Bool, value: result !== null && result < 0 };
    }
    case BinOp.Le: {
      const result = staticValueCompare(left, right);
      if (result instanceof ThrownStaticValueStop) return result;
      return { kind: StaticValueKind.Bool, value: result !== null && result <= 0 };
    }
    case BinOp.Gt: {
      const result = staticValueCompare(left, right);
      if (result instanceof ThrownStaticValueStop) return result;
      return { kind: StaticValueKind.Bool, value: result !== null && result > 0 };
    }
    case BinOp.Ge: {
      const result = staticValueCompare(left, right);
      if (result instanceof ThrownStaticValueStop) return result;
      return { kind: StaticValueKind.Bool, value: result !== null && result >= 0 };
    }
    case BinOp.Add: {
      const left2 = staticValueToPrimitive(left);
      if (left2 instanceof ThrownStaticValueStop) return left2;
      const right2 = staticValueToPrimitive(right);
      if (right2 instanceof ThrownStaticValueStop) return right2;
      if (left2.kind === StaticValueKind.String || right2.kind === StaticValueKind.String) {
        const string2 = staticValueToString(left2);
        if (string2 instanceof ThrownStaticValueStop) return string2;
        const string3 = staticValueToString(right2);
        if (string3 instanceof ThrownStaticValueStop) return string3;
        const text = jsStringConcat(string2, string3);
        if (cowDeref_U8s(text).length > MAX_LEN) return new ThrownStaticValueStop(Stop.Abort);
        return { kind: StaticValueKind.String, value: text };
      }
      break;
    }
  }
  const numeric = toNumeric(left);
  if (numeric instanceof ThrownStaticValueStop) return numeric;
  const rightNumeric = toNumeric(right);
  if (rightNumeric instanceof ThrownStaticValueStop) return rightNumeric;
  const numeric2 = numeric;
  if (numeric2.kind === NumericKind.Number && rightNumeric.kind === NumericKind.Number) {
    const a = numeric2.value;
    const b = rightNumeric.value;
    const operation = numberOperation(op, a, b);
    if (operation instanceof ThrownStaticValueStop) return operation;
    return { kind: StaticValueKind.Number, value: operation };
  }
  if (numeric2.kind === NumericKind.BigInt && rightNumeric.kind === NumericKind.BigInt) {
    const operation = bigintOperation(op, numeric2.value, rightNumeric.value);
    if (operation === null) return new ThrownStaticValueStop(Stop.Abort);
    return { kind: StaticValueKind.BigInt, value: operation };
  }
  return new ThrownStaticValueStop(Stop.Abort);
}
