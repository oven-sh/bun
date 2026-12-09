"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, cut, isSame, isText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import {
  numberAbs,
  numberFract,
  numberIsFinite,
  numberIsInfinite,
  numberIsSignNegative,
  numberRemEuclid,
  u32OfFloat,
} from "../../../rust/formatting.ts";
import { isAscii } from "../../../rust/highway.ts";
import { checkedMulU64, orderOfFloats, saturatingAddU32, u64OfFloat } from "../../../rust/integers.ts";
import { type Aim, aim, aimed } from "../../../rust/pointers.ts";
import { wrappingShlI32, wrappingShrI32, wrappingShrU32 } from "../../../rust/rare.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, floatOf, int, rawEquals, subarray, u64, wrapU64 } from "dough";
import { ConstantKind, jsStringToNumber, numberToString, trimJsWhitespace } from "../../ahead.ts";
import { pushWtf8 } from "../../bun-core/string/immutable/wtf8-text.ts";
import type { Interner, SemaAtom } from "../atom.ts";
import type { Constant } from "../fold.ts";
import { BinOp, UnOp } from "../hir.ts";
import "../util/memory.ts";

const TYPE_OF_TABLE: Inline<Lasting<u32[]>, 6> = [6, 102, 99, 98, 96, 100];

const MAX_EXACT_INTEGER: u64 = wrapU64(1n << u64(53));

const UINT32_MODULUS: number = 4294967296;

type ScratchString = u32;

export const enum PrimitiveKind {
  Constant,
  ScratchString,
}
export type Primitive =
  | { readonly kind: PrimitiveKind.Constant; readonly value: Constant }
  | { readonly kind: PrimitiveKind.ScratchString; readonly value: ScratchString };

export const enum ValueKind {
  Unknown,
  Known,
}
export type EvaluateValue = { readonly kind: ValueKind.Unknown } | { readonly kind: ValueKind.Known; readonly value: Primitive };

export function valueFrom(constant: Constant): EvaluateValue {
  "use inline";
  return { kind: ValueKind.Known, value: { kind: PrimitiveKind.Constant, value: constant } };
}

function valueBoolean(value: boolean): EvaluateValue {
  return valueFrom({ kind: ConstantKind.Boolean, value });
}

function valueNumber(number: number): EvaluateValue {
  return valueFrom({ kind: ConstantKind.Number, value: canonicalizeNan(number) });
}

function valueString(text: SemaAtom): EvaluateValue {
  return valueFrom({ kind: ConstantKind.String, value: text });
}

export function valueIsNumber(self: EvaluateValue): boolean {
  "use inline";
  if (self.kind === ValueKind.Known && self.value.kind === PrimitiveKind.Constant && self.value.value.kind === ConstantKind.Number)
    return true;
  return false;
}

export function valueIsBooleanOrFiniteNumber(self: EvaluateValue): boolean {
  if (self.kind === ValueKind.Known && self.value.kind === PrimitiveKind.Constant && self.value.value.kind === ConstantKind.Number) {
    const number = self.value.value.value;
    return numberIsFinite(+number);
  }
  if (self.kind === ValueKind.Known && self.value.kind === PrimitiveKind.Constant && self.value.value.kind === ConstantKind.Boolean)
    return true;
  return false;
}

export function valueIsFiniteNumber(self: EvaluateValue): boolean {
  "use inline";
  if (self.kind === ValueKind.Known && self.value.kind === PrimitiveKind.Constant && self.value.value.kind === ConstantKind.Number) {
    const number = self.value.value.value;
    if (numberIsFinite(+number)) return true;
  }
  return false;
}

export function valueIsNan(self: EvaluateValue): boolean {
  "use inline";
  if (self.kind === ValueKind.Known && self.value.kind === PrimitiveKind.Constant && self.value.value.kind === ConstantKind.Number) {
    const number = self.value.value.value;
    if (!rawEquals(number, number)) return true;
  }
  return false;
}

const enum OperandTag {
  Undefined,
  Null,
  Boolean,
  Number,
  String,
  BigInt,
}
type Operand =
  | { readonly kind: OperandTag.Undefined }
  | { readonly kind: OperandTag.Null }
  | { readonly kind: OperandTag.Boolean; readonly value: boolean }
  | { readonly kind: OperandTag.Number; readonly value: number }
  | { readonly kind: OperandTag.String; readonly value: Bytes }
  | { readonly kind: OperandTag.BigInt; readonly value: Bytes };

export class Evaluator implements Value {
  constructor(
    public atoms: Pinned<Interner>,
    readonly maxStringBytes: usize,
    readonly maxPatternBytes: usize,
    readonly overLimitCount: Aim<u32>,
    public scratchStrings: Pinned<Vec<Bytes>> | null,
  ) {}

  getScratchStrings(this: Pinned<Evaluator>): Pinned<Vec<Bytes>> {
    return (this.scratchStrings ??= new Vec<Bytes>());
  }

  withMaxPatternBytes(this: Pinned<Evaluator>, maxPatternBytes: usize): Evaluator {
    "use inline";
    return new Evaluator(
      this.atoms,
      this.maxStringBytes,
      Math.max(maxPatternBytes, this.maxStringBytes),
      this.overLimitCount,
      this.scratchStrings,
    );
  }

  getOverLimitCount(this: Pinned<Evaluator>): u32 {
    return aimed<u32>(this.overLimitCount);
  }

  noteOverLimit(this: Pinned<Evaluator>): void {
    "use inline";
    const count = aimed<u32>(this.overLimitCount);
    aim<u32>(this.overLimitCount, saturatingAddU32(count, 1));
  }

  toConstant(this: Pinned<Evaluator>, primitive: Primitive): Constant {
    if (primitive.kind === PrimitiveKind.Constant) return primitive.value;
    const index = primitive.value;
    return { kind: ConstantKind.String, value: this.atoms.intern(this.getScratchStrings().room[index]) };
  }

  unary(this: Pinned<Evaluator>, op: UnOp, operand: EvaluateValue): EvaluateValue {
    switch (op) {
      case UnOp.Void:
        return valueFrom({ kind: ConstantKind.Undefined });
      case UnOp.Plus:
        if (operand.kind === ValueKind.Known) {
          const operand2 = operand.value;
          return this.unaryNumeric(operand2, number => number);
        }
        if (operand.kind === ValueKind.Unknown) return { kind: ValueKind.Unknown };
        unreachable();
      case UnOp.Minus:
        if (operand.kind === ValueKind.Known) {
          const operand2 = operand.value;
          return this.unaryNumeric(operand2, number => -number);
        }
        if (operand.kind === ValueKind.Unknown) return { kind: ValueKind.Unknown };
        unreachable();
      case UnOp.BitNot:
        if (operand.kind === ValueKind.Known) {
          const operand2 = operand.value;
          return this.unaryNumeric(operand2, number => ~toInt32(number));
        }
        if (operand.kind === ValueKind.Unknown) return { kind: ValueKind.Unknown };
        unreachable();
      case UnOp.Not:
        if (operand.kind === ValueKind.Known) {
          const operand2 = operand.value;
          return valueBoolean(!this.toBoolean(operand2));
        }
        if (operand.kind === ValueKind.Unknown) return { kind: ValueKind.Unknown };
        unreachable();
      case UnOp.Typeof:
        if (operand.kind === ValueKind.Known) {
          const operand2 = operand.value;
          return valueString(evaluateTypeOf(this.operand(operand2)));
        }
        if (operand.kind === ValueKind.Unknown) return { kind: ValueKind.Unknown };
        unreachable();
      default:
        return { kind: ValueKind.Unknown };
    }
  }

  binary(this: Pinned<Evaluator>, op: BinOp, left: EvaluateValue, right: EvaluateValue): EvaluateValue {
    if (!(left.kind === ValueKind.Known && right.kind === ValueKind.Known)) return { kind: ValueKind.Unknown };
    const left2 = left.value;
    const right2 = right.value;
    const left3 = this.operand(left2);
    const right3 = this.operand(right2);
    switch (op) {
      case BinOp.Add:
        return this.addAll([left, right]);
      case BinOp.Lt:
        return evaluateRelational(left3, right3, a => {
          return a < 0;
        });
      case BinOp.Le:
        return evaluateRelational(left3, right3, a => {
          return a <= 0;
        });
      case BinOp.Gt:
        return evaluateRelational(left3, right3, a => {
          return a > 0;
        });
      case BinOp.Ge:
        return evaluateRelational(left3, right3, a => {
          return a >= 0;
        });
      case BinOp.EqEq:
        return evaluateLooseEquality(left3, right3);
      case BinOp.NotEq:
        return this.unary(UnOp.Not, evaluateLooseEquality(left3, right3));
      case BinOp.EqEqEq:
        return valueBoolean(isStrictlyEqual(left3, right3));
      case BinOp.NotEqEq:
        return valueBoolean(!isStrictlyEqual(left3, right3));
      case BinOp.In:
      case BinOp.Instanceof:
      case BinOp.And:
      case BinOp.Or:
      case BinOp.Nullish:
      case BinOp.Comma:
        return { kind: ValueKind.Unknown };
      default:
        return evaluateNumericOperands(op, left3, right3);
    }
  }

  toBoolean(this: Pinned<Evaluator>, primitive: Primitive): boolean {
    const operand = this.operand(primitive);
    switch (operand.kind) {
      case OperandTag.Undefined:
      case OperandTag.Null:
        return false;
      case OperandTag.Boolean:
        return operand.value;
      case OperandTag.Number: {
        const number = operand.value;
        return number !== 0 && rawEquals(number, number);
      }
      case OperandTag.String: {
        const text = operand.value;
        return text.length !== 0;
      }
      case OperandTag.BigInt: {
        const digits = operand.value;
        return !isText(digits, "0");
      }
    }
  }

  isPowerTruthy(this: Pinned<Evaluator>, base: EvaluateValue, exponent: EvaluateValue): boolean | null {
    if (!(base.kind === ValueKind.Known && exponent.kind === ValueKind.Known)) return null;
    const base2 = base.value;
    const exponent2 = exponent.value;
    const operand = this.operand(base2);
    const operand2 = this.operand(exponent2);
    if (operand.kind === OperandTag.Number && operand2.kind === OperandTag.Number) {
      const base3 = operand.value;
      if (!rawEquals(base3, base3)) return false;
    }
    if (operand.kind === OperandTag.Number && operand2.kind === OperandTag.Number) {
      const base3 = operand.value;
      const exponent = operand2.value;
      const powerOfTwo: number = exponent * Math.log2(+numberAbs(+base3));
      if (powerOfTwo > -1000) return true;
      if (powerOfTwo < -1100) return false;
      return null;
    }
    return null;
  }

  isNullish(this: Pinned<Evaluator>, primitive: Primitive): boolean {
    switch (this.operand(primitive).kind) {
      case OperandTag.Undefined:
      case OperandTag.Null:
        return true;
      case OperandTag.Boolean:
      case OperandTag.Number:
      case OperandTag.String:
      case OperandTag.BigInt:
        return false;
    }
  }

  isString(this: Pinned<Evaluator>, primitive: Primitive): boolean {
    return isString(this.operand(primitive));
  }

  isAscii(this: Pinned<Evaluator>, primitive: Primitive): boolean {
    "use inline";
    const operand = this.operand(primitive);
    if (operand.kind === OperandTag.String) {
      const text = operand.value;
      return isAscii(text);
    }
    return true;
  }

  pushText(this: Pinned<Evaluator>, text: Pinned<Buf>, primitive: Primitive): void {
    pushString(text, this.operand(primitive));
  }

  concatenate(this: Pinned<Evaluator>, texts: Lasting<SemaAtom[]>, values: Lasting<EvaluateValue[]>): EvaluateValue {
    return this.concatenateWithin(this.maxStringBytes, texts, values);
  }

  concatenateWithin(this: Pinned<Evaluator>, maxBytes: usize, texts: Lasting<SemaAtom[]>, values: Lasting<EvaluateValue[]>): EvaluateValue {
    if (texts.length === 0) return { kind: ValueKind.Unknown };
    const first = texts[0];
    const rest = subarray(texts, 1);
    if (rest.length !== values.length) return { kind: ValueKind.Unknown };
    if (rest.length === 0) return valueString(first);
    const count = Math.min(values.length, rest.length);
    const all: Lasting<EvaluateValue[]> = [valueString(first)];
    const vec = pinned(new Vec<EvaluateValue>());
    vec.add(all);
    for (let i = 0; i < count; i++) {
      const values2: Lasting<EvaluateValue[]> = [values[i], valueString(rest[i])];
      for (const item of values2) vec.push(item);
    }
    return this.join(maxBytes, vec.all());
  }

  addAll(this: Pinned<Evaluator>, addends: [EvaluateValue, EvaluateValue]): EvaluateValue {
    return this.addAllWithin_2(this.maxStringBytes, addends);
  }

  addAllVec(this: Pinned<Evaluator>, addends: Pinned<Vec<EvaluateValue>>): EvaluateValue {
    return this.addAllWithinVec(this.maxStringBytes, addends);
  }

  addAllWithin_2(this: Pinned<Evaluator>, maxBytes: usize, addends: [EvaluateValue, EvaluateValue]): EvaluateValue {
    const all: Lasting<EvaluateValue[]> = [addends[0], addends[1]];
    let addends2 = vecOf(all).all();
    const left = addends2;
    if (left.length > 0) addends2 = subarray(left, 1);
    if (left.length === 0) return { kind: ValueKind.Unknown };
    let sum = left[0];
    for (;;) {
      const left = addends2;
      if (left.length > 0) addends2 = subarray(left, 1);
      if (left.length === 0) break;
      const addend = left[0];
      const value = sum;
      if (!(value.kind === ValueKind.Known && addend.kind === ValueKind.Known)) return { kind: ValueKind.Unknown };
      const left2 = value.value;
      const right = addend.value;
      const left3 = this.operand(left2);
      const right2 = this.operand(right);
      if (isString(left3) || isString(right2)) {
        const values: Lasting<EvaluateValue[]> = [sum, addend];
        const vec = pinned(new Vec<EvaluateValue>());
        vec.add(values);
        vec.add(addends2);
        return this.join(maxBytes, vec.all());
      }
      sum = evaluateNumericOperands(BinOp.Add, left3, right2);
    }
    return sum;
  }

  addAllWithin(this: Pinned<Evaluator>, maxBytes: usize, addends: Lasting<EvaluateValue[]>): EvaluateValue {
    let addends2 = addends;
    const left = addends2;
    if (left.length > 0) addends2 = subarray(left, 1);
    if (left.length === 0) return { kind: ValueKind.Unknown };
    let sum = left[0];
    for (;;) {
      const left = addends2;
      if (left.length > 0) addends2 = subarray(left, 1);
      if (left.length === 0) break;
      const addend = left[0];
      const value = sum;
      if (!(value.kind === ValueKind.Known && addend.kind === ValueKind.Known)) return { kind: ValueKind.Unknown };
      const left2 = value.value;
      const right = addend.value;
      const left3 = this.operand(left2);
      const right2 = this.operand(right);
      if (isString(left3) || isString(right2)) {
        const all: Lasting<EvaluateValue[]> = [sum, addend];
        const vec = pinned(new Vec<EvaluateValue>());
        vec.add(all);
        vec.add(addends2);
        return this.join(maxBytes, vec.all());
      }
      sum = evaluateNumericOperands(BinOp.Add, left3, right2);
    }
    return sum;
  }

  addAllWithinVec(this: Pinned<Evaluator>, maxBytes: usize, addends: Pinned<Vec<EvaluateValue>>): EvaluateValue {
    let addends2 = vecOf(addends.all()).all();
    const left = addends2;
    if (left.length > 0) addends2 = subarray(left, 1);
    if (left.length === 0) return { kind: ValueKind.Unknown };
    let sum = left[0];
    for (;;) {
      const left = addends2;
      if (left.length > 0) addends2 = subarray(left, 1);
      if (left.length === 0) break;
      const addend = left[0];
      const value = sum;
      if (!(value.kind === ValueKind.Known && addend.kind === ValueKind.Known)) return { kind: ValueKind.Unknown };
      const left2 = value.value;
      const right = addend.value;
      const left3 = this.operand(left2);
      const right2 = this.operand(right);
      if (isString(left3) || isString(right2)) {
        const values: Lasting<EvaluateValue[]> = [sum, addend];
        const vec = pinned(new Vec<EvaluateValue>());
        vec.add(values);
        vec.add(addends2);
        return this.join(maxBytes, vec.all());
      }
      sum = evaluateNumericOperands(BinOp.Add, left3, right2);
    }
    return sum;
  }

  join(this: Pinned<Evaluator>, maxBytes: usize, parts: Lasting<EvaluateValue[]>): EvaluateValue {
    const text = pinned(new Buf());
    for (const part of parts) {
      if (part.kind !== ValueKind.Known) return { kind: ValueKind.Unknown };
      pushString(text, this.operand(part.value));
      if (text.length > maxBytes) {
        this.noteOverLimit();
        return { kind: ValueKind.Unknown };
      }
    }
    const index = this.getScratchStrings().length;
    this.getScratchStrings().push(text.bytes());
    return { kind: ValueKind.Known, value: { kind: PrimitiveKind.ScratchString, value: index } };
  }

  isComputedByBunRun(this: Pinned<Evaluator>, op: BinOp, left: Primitive, right: Primitive): boolean {
    const operands = this.operand(left);
    const operands2 = this.operand(right);
    switch (op) {
      case BinOp.EqEq:
      case BinOp.NotEq:
      case BinOp.EqEqEq:
      case BinOp.NotEqEq:
        switch (operands.kind) {
          case OperandTag.Undefined:
          case OperandTag.Null:
            return true;
        }
        if (operands2.kind === OperandTag.Undefined || operands2.kind === OperandTag.Null) return true;
        switch (operands.kind) {
          case OperandTag.Boolean:
          case OperandTag.Number:
            if (operands2.kind === OperandTag.Boolean || operands2.kind === OperandTag.Number) return true;
            break;
          case OperandTag.String:
            if (operands2.kind === OperandTag.String) return true;
            if (operands2.kind === OperandTag.Number) {
              const text = operands.value;
              const number = operands2.value;
              return (
                op === BinOp.EqEqEq ||
                op === BinOp.NotEqEq ||
                (number === 0 && (text.length === 0 || (text.length === 1 && text[0] === ch("0")))) ||
                (number === 1 && isText(text, "1"))
              );
            }
            break;
          case OperandTag.BigInt:
            if (operands2.kind === OperandTag.BigInt) return true;
            break;
        }
        return false;
      case BinOp.Add:
        if (operands.kind === OperandTag.Number && operands2.kind === OperandTag.Number) return true;
        if (operands.kind === OperandTag.String && operands.value.length === 0 && operands2.kind === OperandTag.String) return true;
        if (operands.kind === OperandTag.String || operands2.kind === OperandTag.String) return this.isAscii(left) && this.isAscii(right);
        return false;
      case BinOp.Sub:
      case BinOp.Mul:
      case BinOp.Div:
      case BinOp.Rem:
      case BinOp.Pow:
      case BinOp.Shl:
      case BinOp.Shr:
      case BinOp.UShr:
      case BinOp.BitAnd:
      case BinOp.BitOr:
      case BinOp.BitXor:
        if (operands.kind === OperandTag.Number && operands2.kind === OperandTag.Number) return true;
        return false;
      case BinOp.Lt:
      case BinOp.Le:
      case BinOp.Gt:
      case BinOp.Ge:
        if (operands.kind === OperandTag.Number && operands2.kind === OperandTag.Number) {
          const left = operands.value;
          const right = operands2.value;
          return (
            rawEquals(left, left) &&
            rawEquals(right, right) &&
            (numberIsInfinite(+left) ||
              numberIsInfinite(+right) ||
              (numberAbs(+left) < Number(MAX_EXACT_INTEGER) && numberAbs(+right) < Number(MAX_EXACT_INTEGER)))
          );
        }
        if (operands.kind === OperandTag.String && operands2.kind === OperandTag.String) return true;
        return false;
      default:
        return true;
    }
  }

  operand(this: Pinned<Evaluator>, primitive: Primitive): Operand {
    switch (primitive.kind) {
      case PrimitiveKind.Constant: {
        const x = primitive.value;
        switch (x.kind) {
          case ConstantKind.Undefined:
            return { kind: OperandTag.Undefined };
          case ConstantKind.Null:
            return { kind: OperandTag.Null };
          case ConstantKind.Boolean:
            return { kind: OperandTag.Boolean, value: x.value };
          case ConstantKind.Number: {
            const number = x.value;
            return { kind: OperandTag.Number, value: number };
          }
          case ConstantKind.String: {
            const text = x.value;
            return { kind: OperandTag.String, value: this.atoms.bytes(text) };
          }
          case ConstantKind.BigInt: {
            const digits = x.value;
            return { kind: OperandTag.BigInt, value: this.atoms.bytes(digits) };
          }
        }
        unreachable();
      }
      case PrimitiveKind.ScratchString: {
        const index = primitive.value;
        return { kind: OperandTag.String, value: this.getScratchStrings().room[index] };
      }
    }
  }

  unaryNumeric(this: Pinned<Evaluator>, operand: Primitive, operation: (a: number) => number): EvaluateValue {
    const number = toNumber(this.operand(operand));
    if (number !== null) return valueNumber(operation(number));
    return { kind: ValueKind.Unknown };
  }
}

function evaluateNumeric(op: BinOp, left: number, right: number): number | null {
  let result: number;
  switch (op) {
    case BinOp.Add:
      result = left + right;
      break;
    case BinOp.Sub:
      result = left - right;
      break;
    case BinOp.Mul:
      result = left * right;
      break;
    case BinOp.Div:
      result = left / right;
      break;
    case BinOp.Rem:
      result = left % right;
      break;
    case BinOp.Pow: {
      const leftExponentiate = exponentiate(left, right);
      if (leftExponentiate === null) return null;
      result = leftExponentiate;
      break;
    }
    case BinOp.Shl:
      result = wrappingShlI32(toInt32(left), toUint32(right));
      break;
    case BinOp.Shr:
      result = wrappingShrI32(toInt32(left), toUint32(right));
      break;
    case BinOp.UShr:
      result = wrappingShrU32(toUint32(left), toUint32(right));
      break;
    case BinOp.BitAnd:
      result = toInt32(left) & toInt32(right);
      break;
    case BinOp.BitOr:
      result = toInt32(left) | toInt32(right);
      break;
    case BinOp.BitXor:
      result = toInt32(left) ^ toInt32(right);
      break;
    default:
      return null;
  }
  return canonicalizeNan(result);
}

function toInt32(number: number): i32 {
  return toUint32(number) | 0;
}

function toUint32(number: number): u32 {
  "use inline";
  if (numberIsFinite(+number)) return u32OfFloat(numberRemEuclid(+Math.trunc(+number), +UINT32_MODULUS));
  return 0;
}

function canonicalizeNan(number: number): number {
  "use inline";
  if (!rawEquals(number, number)) return floatOf(0x7ff8000000000000n);
  return number;
}

function toNumber(operand: Operand): number | null {
  switch (operand.kind) {
    case OperandTag.Undefined:
      return floatOf(0x7ff8000000000000n);
    case OperandTag.Null:
      return 0;
    case OperandTag.Boolean:
      return bitOf(operand.value) as number;
    case OperandTag.Number:
      return operand.value;
    case OperandTag.String: {
      const text = operand.value;
      return stringToNumber(text);
    }
    case OperandTag.BigInt:
      return null;
  }
}

function evaluateTypeOf(operand: Operand): SemaAtom {
  return TYPE_OF_TABLE[operand.kind];
}

function pushString(text: Pinned<Buf>, operand: Operand): void {
  switch (operand.kind) {
    case OperandTag.Undefined:
      text.addText("undefined");
      return;
    case OperandTag.Null:
      text.addShort(0x6c6c756en, 4);
      return;
    case OperandTag.Boolean:
      if (operand.value) {
        text.addShort(0x65757274n, 4);
        return;
      }
      if (!(operand.value as boolean)) {
        text.addShort(0x65736c6166n, 5);
        return;
      }
      unreachable();
    case OperandTag.Number: {
      const number = operand.value;
      text.add(numberToString(number).bytes());
      return;
    }
    case OperandTag.String:
      pushWtf8(text, operand.value);
      return;
    case OperandTag.BigInt:
      pushWtf8(text, operand.value);
      return;
  }
}

function evaluateNumericOperands(op: BinOp, left: Operand, right: Operand): EvaluateValue {
  const left2 = toNumber(left);
  const right2 = toNumber(right);
  if (left2 !== null && right2 !== null) {
    const numeric = evaluateNumeric(op, left2, right2);
    return numeric !== null ? valueNumber(numeric) : { kind: ValueKind.Unknown };
  }
  return { kind: ValueKind.Unknown };
}

function evaluateRelational(left: Operand, right: Operand, accepts: (a: int) => boolean): EvaluateValue {
  if (left.kind === OperandTag.String && right.kind === OperandTag.String) {
    const left2 = left.value;
    const right2 = right.value;
    if (isAscii(left2) && isAscii(right2)) return valueBoolean(accepts(orderOfBytes(left2, right2)));
    return { kind: ValueKind.Unknown };
  }
  const left2 = toNumber(left);
  const right2 = toNumber(right);
  if (left2 !== null && right2 !== null) {
    const order = orderOfFloats(left2, right2);
    return valueBoolean(order !== null && accepts(order));
  }
  return { kind: ValueKind.Unknown };
}

function evaluateLooseEquality(left: Operand, right: Operand): EvaluateValue {
  switch (left.kind) {
    case OperandTag.Undefined:
    case OperandTag.Null:
      if (right.kind === OperandTag.Undefined || right.kind === OperandTag.Null) return valueBoolean(true);
      return valueBoolean(false);
  }
  if (right.kind === OperandTag.Undefined || right.kind === OperandTag.Null) return valueBoolean(false);
  switch (left.kind) {
    case OperandTag.String:
      if (right.kind === OperandTag.String) {
        const left2 = left.value;
        const right2 = right.value;
        return valueBoolean(isSame(left2, right2));
      }
      break;
    case OperandTag.BigInt:
      if (right.kind === OperandTag.BigInt) {
        const left2 = left.value;
        const right2 = right.value;
        return valueBoolean(isSame(left2, right2));
      }
      return { kind: ValueKind.Unknown };
  }
  if (right.kind === OperandTag.BigInt) return { kind: ValueKind.Unknown };
  switch (left.kind) {
    case OperandTag.Boolean:
    case OperandTag.Number:
    case OperandTag.String:
      if (right.kind === OperandTag.Boolean || right.kind === OperandTag.Number || right.kind === OperandTag.String) {
        const left2 = toNumber(left);
        const right2 = toNumber(right);
        if (left2 !== null && right2 !== null) return valueBoolean(left2 === right2);
        return { kind: ValueKind.Unknown };
      }
      unreachable();
  }
}

function isString(operand: Operand): boolean {
  "use inline";
  if (operand.kind === OperandTag.String) return true;
  return false;
}

function isStrictlyEqual(left: Operand, right: Operand): boolean {
  switch (left.kind) {
    case OperandTag.Undefined:
      if (right.kind === OperandTag.Undefined) return true;
      return false;
    case OperandTag.Null:
      if (right.kind === OperandTag.Null) return true;
      return false;
    case OperandTag.Boolean:
      if (right.kind === OperandTag.Boolean) {
        const left2 = left.value;
        const right2 = right.value;
        return left2 === right2;
      }
      return false;
    case OperandTag.Number:
      if (right.kind === OperandTag.Number) {
        const left2 = left.value;
        const right2 = right.value;
        return left2 === right2;
      }
      return false;
    case OperandTag.String:
      if (right.kind === OperandTag.String) {
        const left2 = left.value;
        const right2 = right.value;
        return isSame(left2, right2);
      }
      return false;
    case OperandTag.BigInt:
      if (right.kind === OperandTag.BigInt) {
        const left2 = left.value;
        const right2 = right.value;
        return isSame(left2, right2);
      }
      return false;
  }
}

function stringToNumber(text: Bytes): number | null {
  if (!isAscii(text)) return null;
  const rest = trimJsWhitespace(text);
  let integerBits: usize;
  if (rest.length >= 2 && rest[0] === ch("0") && (rest[1] === ch("x") || rest[1] === ch("X"))) {
    const digits = cut(rest, 2);
    integerBits = 4 * digits.length;
  } else if (rest.length >= 2 && rest[0] === ch("0") && (rest[1] === ch("o") || rest[1] === ch("O"))) {
    const digits = cut(rest, 2);
    integerBits = 3 * digits.length;
  } else if (rest.length >= 2 && rest[0] === ch("0") && (rest[1] === ch("b") || rest[1] === ch("B"))) {
    const digits = cut(rest, 2);
    integerBits = digits.length;
  } else {
    integerBits = 0;
  }
  const number = jsStringToNumber(text);
  const isExact = integerBits <= 53;
  return isExact || !rawEquals(number, number) ? number : null;
}

export function isExactPower(base: number, exponent: number): boolean {
  return exponentiate(base, exponent) !== null;
}

function exponentiate(base: number, exponent: number): number | null {
  if (!rawEquals(exponent, exponent)) return floatOf(0x7ff8000000000000n);
  if (exponent === 0) return 1;
  if (numberIsInfinite(+exponent) && numberAbs(+base) === 1) return floatOf(0x7ff8000000000000n);
  if (base < 0 && numberIsFinite(+base) && numberIsFinite(+exponent) && numberFract(+exponent) !== 0) return floatOf(0x7ff8000000000000n);
  const magnitude = numberAbs(+base);
  const isIntegerPower =
    numberFract(+base) === 0 &&
    numberFract(+exponent) === 0 &&
    exponent > 0 &&
    numberIsFinite(+exponent) &&
    magnitude <= Number(MAX_EXACT_INTEGER);
  if (!isIntegerPower) return null;
  let power: number;
  if (magnitude <= 1) {
    power = magnitude;
  } else {
    if (exponent > (53 as number)) return null;
    const factor = u64OfFloat(magnitude);
    let power2: u64 = 1n;
    const end = u32OfFloat(exponent);
    for (let i = 0; i < end; i++) {
      const product = checkedMulU64(power2, factor);
      if (product === null) return null;
      if (product > MAX_EXACT_INTEGER) return null;
      power2 = product;
    }
    power = Number(power2);
  }
  const isNegative = numberIsSignNegative(+base) && exponent % 2 !== 0;
  return isNegative ? -power : power;
}
