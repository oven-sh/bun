// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, int, latin1, u64, wrapI64, wrapU64 } from "dough";
import { isAsciiAlphanumeric, isAsciiDigit, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { lastIndexOfChar } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { positionFrom } from "../rust/lists.ts";
import { checkedDivI64, checkedRemI64, toDigit, unboundedShlI64, unboundedShrU64 } from "../rust/integers.ts";
import { MOST_LEVELS } from "./constants-3.ts";
import { AsmText, AsmValue, Assembler } from "./records.ts";
import { MeaningKind } from "./records-4.ts";
import { Operator, Part } from "./records-5.ts";
import { Steps } from "./records-6.ts";
import { ThrownString } from "./records-8.ts";
import { RANK_TABLE, RANK_TABLE_2, RANK_TABLE_3, RANK_TABLE_4, RANK_TABLE_5, RANK_TABLE_6, RANK_TABLE_7 } from "./tables.ts";
import { OPERATOR_AT_ALL } from "./tables-2.ts";
import {
  asmTextAt,
  asmTextEscaped,
  asmTextExpect,
  asmTextName,
  asmTextPeek,
  asmTextTake,
  asmTextTakeWhile,
  lowerDeref,
  newLower,
} from "./asm-text.ts";
import { distance } from "./asm-layout.ts";
import { assemblerHere, nameless, numberedLabel, symbol } from "./asm.ts";
import { given } from "./asm-statement.ts";
import { newSteps, stepsTake } from "./types.ts";

export function asmValueDefault(): AsmValue {
  return new AsmValue(0, 0, 0n, Part.All);
}

export function asmValueOfNumber(number: i64): AsmValue {
  const base = asmValueDefault();
  return new AsmValue(base.plus, base.minus, number, base.part);
}

export function asmValueOfSymbol(plus: u32): AsmValue {
  const base = asmValueDefault();
  return new AsmValue(plus, base.minus, base.number, base.part);
}

export function asmValueKnown(asmValue: AsmValue): i64 | null {
  return asmValue.plus === 0 && asmValue.minus === 0 ? asmValue.number : null;
}

export function asmValueNegated(asmValue: AsmValue): AsmValue {
  return new AsmValue(asmValue.minus, asmValue.plus, wrapI64(0n - asmValue.number), Part.All);
}

/** None if that takes more than two symbols. */
export function asmValueAnd(asmValue: AsmValue, other: AsmValue): AsmValue | null {
  const either2 = (a: u32, b: u32): u32 | null => (a === 0 || b === 0 ? (a | b) >>> 0 : null);
  const x: u32 | null = either2(asmValue.plus, other.plus);
  if (x === null) return null;
  const x2: u32 | null = either2(asmValue.minus, other.minus);
  if (x2 === null) return null;
  return new AsmValue(x, x2, wrapI64(asmValue.number + other.number), asmValue.plus !== 0 ? asmValue.part : other.part);
}

export function exprCompute(operator: Operator, a: i64, b: i64): i64 {
  switch (operator) {
    case Operator.Multiply: {
      return wrapI64(a * b);
    }
    case Operator.Divide: {
      return checkedDivI64(a, b) ?? a;
    }
    case Operator.Remainder: {
      return checkedRemI64(a, b) ?? i64(0);
    }
    case Operator.ShiftLeft: {
      return unboundedShlI64(a, int(b & 0xffffffffn));
    }
    case Operator.ShiftRight: {
      return wrapI64(unboundedShrU64(wrapU64(a), int(b & 0xffffffffn)));
    }
    case Operator.Or: {
      return a | b;
    }
    case Operator.And: {
      return a & b;
    }
    case Operator.Xor: {
      return a ^ b;
    }
    case Operator.OrNot: {
      return a | ~b;
    }
    case Operator.Add: {
      return wrapI64(a + b);
    }
    case Operator.Subtract: {
      return wrapI64(a - b);
    }
    case Operator.Equal: {
      return -i64(bitOf(a === b));
    }
    case Operator.NotEqual: {
      return -i64(bitOf(a !== b));
    }
    case Operator.Less: {
      return -i64(bitOf(a < b));
    }
    case Operator.LessOrEqual: {
      return -i64(bitOf(a <= b));
    }
    case Operator.Greater: {
      return -i64(bitOf(a > b));
    }
    case Operator.GreaterOrEqual: {
      return -i64(bitOf(a >= b));
    }
    case Operator.Both: {
      return i64(bitOf(a !== 0n && b !== 0n));
    }
    default: {
      return i64(bitOf(a !== 0n || b !== 0n));
    }
  }
}

export function partNamed(name: Bytes): Part | null {
  const x2 = lowerDeref(newLower(name));
  let x: Part;
  if (isText(x2, "plt")) {
    x = Part.All;
  } else if (isText(x2, "gotpcrel") || isText(x2, "gotpcrel_norelax") || isText(x2, "got")) {
    x = Part.Word;
  } else if (isText(x2, "page")) {
    x = Part.Page;
  } else if (isText(x2, "pageoff")) {
    x = Part.OffsetInPage;
  } else if (isText(x2, "gotpage")) {
    x = Part.PageOfWord;
  } else if (isText(x2, "gotpageoff")) {
    x = Part.OffsetOfWordInPage;
  } else if (isText(x2, "imgrel")) {
    x = Part.FromStartOfProgram;
  } else {
    return null;
  }
  return x;
}

/** With its length. */
export function operatorAt(t: AsmText): [Operator, usize] | null {
  const c = asmTextAt(t, 0);
  const x2 = asmTextAt(t, 1);
  let x: [Operator, usize];
  if (c === ch("<") && x2 === ch("<")) {
    x = [Operator.ShiftLeft, 2];
  } else if (c === ch(">") && x2 === ch(">")) {
    x = [Operator.ShiftRight, 2];
  } else if (c === ch("=") && x2 === ch("=")) {
    x = [Operator.Equal, 2];
  } else if ((c === ch("!") && x2 === ch("=")) || (c === ch("<") && x2 === ch(">"))) {
    x = [Operator.NotEqual, 2];
  } else if (c === ch("<") && x2 === ch("=")) {
    x = [Operator.LessOrEqual, 2];
  } else if (c === ch(">") && x2 === ch("=")) {
    x = [Operator.GreaterOrEqual, 2];
  } else if (c === ch("&") && x2 === ch("&")) {
    x = [Operator.Both, 2];
  } else if (c === ch("|") && x2 === ch("|")) {
    x = [Operator.Either, 2];
  } else {
    const all = "*/%|&^!+-<>";
    const x3: usize | null = positionFrom(0, 11, i => all.charCodeAt(i) === c);
    if (x3 === null) return null;
    x = [OPERATOR_AT_ALL[x3], 1];
  }
  return x;
}

export function exprNumberIn(digits: Bytes, base: u32): Wide | null {
  let sum: Wide | null = new Wide(0n, 0n);
  for (const item of digits) {
    if (sum === null) break;
    const f = (all: Wide, it: u32 | null): Wide | null => {
      if (it === null) return null;
      return all.mul(new Wide(u64(base), 0n)).add(new Wide(u64(it), 0n));
    };
    sum = f(sum, toDigit(item, base));
  }
  return sum;
}

export function parseNumber(word: Bytes): Wide | null {
  const x = word.length;
  let count = 0;
  for (let i = word.length - 1; i >= 0; i--) {
    const item = word[i];
    if (!((item | 32) === 117 || (item | 32) === 108)) break;
    count++;
  }
  const digits = word.subarray(0, x - count);
  if (digits.length >= 2 && digits[0] === ch("0") && (digits[1] === ch("x") || digits[1] === ch("X"))) {
    const digits2: Bytes = digits.subarray(2);
    return exprNumberIn(digits2, 16);
  }
  if (digits.length >= 1 && (digits[digits.length - 1] === ch("h") || digits[digits.length - 1] === ch("H"))) {
    const digits2: Bytes = digits.subarray(0, digits.length - 1);
    return exprNumberIn(digits2, 16);
  }
  if (digits.length >= 2 && digits[0] === ch("0") && (digits[1] === ch("b") || digits[1] === ch("B"))) {
    const digits2: Bytes = digits.subarray(2);
    return exprNumberIn(digits2, 2);
  }
  if (digits.length >= 1 && digits[0] === ch("0")) {
    const digits2: Bytes = digits.subarray(1);
    return exprNumberIn(digits2, 8);
  }
  const digits2 = digits;
  return exprNumberIn(digits2, 10);
}

export function rank(assembler: Assembler, operator: Operator): u8 {
  let x: Bytes;
  switch (operator) {
    case Operator.Multiply:
    case Operator.Divide:
    case Operator.Remainder: {
      x = RANK_TABLE;
      break;
    }
    case Operator.ShiftLeft:
    case Operator.ShiftRight: {
      x = RANK_TABLE_2;
      break;
    }
    case Operator.Or:
    case Operator.And:
    case Operator.Xor:
    case Operator.OrNot: {
      x = RANK_TABLE_3;
      break;
    }
    case Operator.Add:
    case Operator.Subtract: {
      x = RANK_TABLE_4;
      break;
    }
    case Operator.Both: {
      x = RANK_TABLE_5;
      break;
    }
    case Operator.Either: {
      x = RANK_TABLE_6;
      break;
    }
    default: {
      x = RANK_TABLE_7;
    }
  }
  const usual = x[0];
  return usual;
}

export function expression(assembler: Assembler, t: AsmText): AsmValue {
  return assemblerBinary(assembler, t, 1);
}

/** One whose value has to be known by now. */
export function assemblerNumber(assembler: Assembler, t: AsmText): i64 {
  const value = expression(assembler, t);
  const x: i64 | null = asmValueKnown(value);
  if (x === null) throw new ThrownString("constant expected");
  return x;
}

/** Without additions and what ranks below them. */
export function assemblerProduct(assembler: Assembler, t: AsmText): AsmValue {
  return assemblerBinary(assembler, t, rank(assembler, Operator.Add) + 1);
}

export function assemblerBinary(assembler: Assembler, t: AsmText, least: u8): AsmValue {
  let left: AsmValue = assemblerUnary(assembler, t);
  for (;;) {
    asmTextPeek(t);
    const x: [Operator, usize] | null = operatorAt(t.copy());
    done: {
      if (x !== null) {
        const operator = x[0];
        const len = x[1];
        if (rank(assembler, operator) >= least) {
          asmTextTake(t, len);
          const right = assemblerBinary(assembler, t, rank(assembler, operator) + 1);
          left = combine(assembler, operator, left, right);
          break done;
        }
      }
      return left;
    }
  }
}

export function combine(assembler: Assembler, operator: Operator, a: AsmValue, b: AsmValue): AsmValue {
  const x: AsmValue | null = tryToCombine(assembler, operator, [a, b], 0, newSteps());
  return x !== null ? x : asmValueOfSymbol(nameless(assembler, { kind: MeaningKind.Computed, first: operator, second: a, third: b }));
}

export function tryToCombine(
  assembler: Assembler,
  operator: Operator,
  given: [AsmValue, AsmValue],
  level: u32,
  steps: Steps,
): AsmValue | null {
  const a = given[0];
  const b = given[1];
  const a2: i64 | null = asmValueKnown(a);
  const b2: i64 | null = asmValueKnown(b);
  if (a2 !== null && b2 !== null) return asmValueOfNumber(exprCompute(operator, a2, b2));
  if (operator === Operator.Add) {
    const x: AsmValue | null = asmValueAnd(a, b);
    if (x === null) return null;
    return simplify(assembler, x, level, steps);
  }
  if (operator === Operator.Subtract) {
    const x: AsmValue | null = asmValueAnd(a, asmValueNegated(b));
    if (x === null) return null;
    return simplify(assembler, x, level, steps);
  }
  if (
    operator === Operator.Equal ||
    operator === Operator.NotEqual ||
    operator === Operator.Less ||
    operator === Operator.LessOrEqual ||
    operator === Operator.Greater ||
    operator === Operator.GreaterOrEqual
  ) {
    const x: AsmValue | null = asmValueAnd(a, asmValueNegated(b));
    if (x === null) return null;
    const x2: i64 | null = asmValueKnown(simplify(assembler, x, level, steps));
    if (x2 === null) return null;
    return asmValueOfNumber(exprCompute(operator, x2, 0n));
  }
  return null;
}

export function meaningOf(assembler: Assembler, symbol: u32, level: u32, steps: Steps): AsmValue | null {
  const x = assembler.symbols[symbol].meaning;
  if (level === MOST_LEVELS || !stepsTake(steps)) return null;
  if (x.kind === MeaningKind.Equal) {
    const value = x.value;
    return simplify(assembler, value, level + 1, steps);
  }
  if (x.kind === MeaningKind.Computed) {
    const operator = x.first;
    const a = x.second;
    const b = x.third;
    const both2 = simplify(assembler, a, level + 1, steps);
    const both3 = simplify(assembler, b, level + 1, steps);
    return tryToCombine(assembler, operator, [both2, both3], level + 1, steps);
  }
  return null;
}

/** By what is known so far. */
export function assemblerResolve(assembler: Assembler, value: AsmValue): AsmValue {
  return simplify(assembler, value, 0, newSteps());
}

export function simplify(assembler: Assembler, value: AsmValue, level: u32, steps: Steps): AsmValue {
  const it: AsmValue | null = meaningOf(assembler, value.plus, level, steps);
  if (it !== null) {
    const part = it.part === Part.All ? value.part : it.part;
    const rest = new AsmValue(0, value.minus, value.number, value.part);
    value = asmValueAnd(new AsmValue(it.plus, it.minus, it.number, part), rest) ?? value;
  }
  const it2: AsmValue | null = meaningOf(assembler, value.minus, level, steps);
  if (it2 !== null) {
    const rest = new AsmValue(value.plus, 0, value.number, value.part);
    value = asmValueAnd(rest, asmValueNegated(it2)) ?? value;
  }
  if (value.minus !== 0 && value.part === Part.All) {
    const distance2: i64 | null = distance(assembler, value.minus, value.plus);
    if (distance2 !== null) return asmValueOfNumber(wrapI64(value.number + distance2));
  }
  return value;
}

export function assemblerUnary(assembler: Assembler, t: AsmText): AsmValue {
  const c = asmTextPeek(t);
  let x: boolean;
  switch (c) {
    case 45:
    case 43:
    case 126:
    case 33:
    case 40:
    case 91: {
      x = true;
      break;
    }
    default: {
      x = false;
    }
  }
  if (!x) return primary(assembler, t);
  if (assembler.levels === MOST_LEVELS) throw new ThrownString("the expression is nested too deeply");
  asmTextTake(t, 1);
  assembler.levels++;
  let operand: AsmValue | ThrownString;
  if (c === ch("(") || c === ch("[")) {
    let result: AsmValue | ThrownString;
    try {
      result = expression(assembler, t);
    } catch (e) {
      if (!(e instanceof ThrownString)) throw e;
      result = e;
    }
    operand = result;
  } else {
    let result: AsmValue | ThrownString;
    try {
      result = assemblerUnary(assembler, t);
    } catch (e) {
      if (!(e instanceof ThrownString)) throw e;
      result = e;
    }
    operand = result;
  }
  assembler.levels--;
  if (operand instanceof ThrownString) throw operand;
  const operand2 = operand;
  let x2: AsmValue;
  switch (c) {
    case ch("-"): {
      x2 = combine(assembler, Operator.Subtract, asmValueDefault(), operand2);
      break;
    }
    case ch("~"): {
      x2 = combine(assembler, Operator.Xor, operand2, asmValueOfNumber(-1n));
      break;
    }
    case ch("!"): {
      const isZero = combine(assembler, Operator.Equal, operand2, asmValueDefault());
      x2 = combine(assembler, Operator.And, isZero, asmValueOfNumber(1n));
      break;
    }
    case ch("+"): {
      x2 = operand2;
      break;
    }
    default: {
      asmTextExpect(t, c === ch("(") ? ch(")") : ch("]"));
      x2 = partBehind(assembler, t, operand2);
    }
  }
  return x2;
}

export function primary(assembler: Assembler, t: AsmText): AsmValue {
  const c = asmTextPeek(t);
  if (c === ch("'")) {
    asmTextTake(t, 1);
    const x = asmTextTake(t, 1);
    let value: u8;
    if (x.length === 1 && x[0] === ch("\\")) {
      value = asmTextEscaped(t);
    } else if (x.length === 1) {
      const c2 = x[0];
      value = c2;
    } else {
      value = 0;
    }
    asmTextTake(t, bitOf(asmTextAt(t.copy(), 0) === ch("'")));
    return asmValueOfNumber(i64(value));
  }
  if (isAsciiDigit(c)) {
    const word: Bytes = asmTextTakeWhile(t, (c2: u8): boolean => isAsciiAlphanumeric(c2));
    if (word.length >= 1 && (word[word.length - 1] === ch("b") || word[word.length - 1] === ch("f"))) {
      const direction = word[word.length - 1];
      const digits: Bytes = word.subarray(0, word.length - 1);
      const number: Wide | null = exprNumberIn(digits, 10);
      if (number !== null) {
        const label = numberedLabel(assembler, int(number.low & 0xffffffffn), direction === ch("f"));
        return partBehind(assembler, t, asmValueOfSymbol(label));
      }
    }
    const x: Wide | null = parseNumber(word);
    if (x === null) {
      throw new ThrownString(`bad number "${latin1(word)}"`);
    }
    return asmValueOfNumber(wrapI64(x.low));
  }
  const whole = t.copy();
  let result: Bytes;
  try {
    result = asmTextName(t);
  } catch (e) {
    if (!(e instanceof ThrownString)) throw e;
    throw new ThrownString("expression expected");
  }
  let name: Bytes = result;
  if (c !== ch('"')) {
    const at: usize | null = lastIndexOfChar(name, ch("@"));
    if (at !== null) {
      t.become(whole.copy());
      name = asmTextTake(t, at);
    }
  }
  const symbol2 = isText(name, ".") || isText(name, "$") ? nameless(assembler, assemblerHere(assembler)) : symbol(assembler, name);
  const value = assemblerResolve(assembler, asmValueOfSymbol(symbol2));
  return partBehind(assembler, t, value);
}

export function partBehind(assembler: Assembler, t: AsmText, value: AsmValue): AsmValue {
  if (asmTextAt(t.copy(), 0) !== ch("@")) return value;
  asmTextTake(t, 1);
  const name: Bytes = asmTextTakeWhile(t, (c: u8): boolean => isAsciiAlphanumeric(c) || c === ch("_"));
  const x: Part | null = partNamed(name);
  if (x === null) {
    throw new ThrownString(`unsupported: @${latin1(name)}`);
  }
  return new AsmValue(value.plus, value.minus, value.number, x);
}
