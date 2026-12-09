// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf, ch, i64, latin1 } from "dough";
import { NOTHING, isAsciiLetter, isSame, isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { bytesOf32, indexOfChar, stripPrefix, trimAscii } from "../rust/buf.ts";
import { i64OfFloat } from "../rust/integers.ts";
import { LSL } from "./constants-2.ts";
import {
  Arm64Form,
  AsmArm64OperandKind,
  AsmPlace,
  AsmText,
  AsmValue,
  Assembler,
  Attempt,
  Blank,
  copyAsmArm64Operand,
  equalsArrangement,
} from "./records.ts";
import type { Arrangement, AsmArm64Operand } from "./records.ts";
import { FieldKind } from "./records-2.ts";
import { Late } from "./records-4.ts";
import { OffsetKind, OutcomeKind, Part, RelocationKind } from "./records-5.ts";
import type { Offset, Outcome } from "./records-5.ts";
import { Shift } from "./records-6.ts";
import { ThrownString, Vectors } from "./records-8.ts";
import { BYTES_2E, BYTES_2E_REQ } from "./literals.ts";
import {
  asmTextAt,
  asmTextEat,
  asmTextEatWord,
  asmTextExpect,
  asmTextIsOver,
  asmTextItem,
  asmTextPeek,
  asmTextTake,
  asmTextWord,
  lowerDeref,
  newLower,
} from "./asm-text.ts";
import { parseFloat } from "./asm-directive.ts";
import { assemblerLiteral } from "./asm-layout.ts";
import {
  arm64ReadForms,
  arm64StateForgetAlias,
  arm64Words,
  arrangement,
  asmArm64Arm64Condition,
  asmArm64Arm64Register,
  attemptGeneral,
  attemptHasMore,
  attemptNext,
  attemptScalar,
  decimal,
  kindOfShift,
  prefetch,
  systemRegister,
  within,
} from "./asm-arm64.ts";
import { attemptImmediate, attemptLabel, attemptList, attemptMemory, attemptShift, attemptVector } from "./asm-arm64-2.ts";
import {
  asmValueDefault,
  asmValueKnown,
  asmValueOfNumber,
  asmValueOfSymbol,
  assemblerNumber,
  assemblerResolve,
  expression,
} from "./asm-expr.ts";
import { assemblerEmit, assemblerPlace, formsNamedArm64Form } from "./asm.ts";

export function attemptOperand(attempt: Attempt, word: Bytes): true | null {
  if (word.length >= 1 && word[0] === ch("#")) {
    const kind: Bytes = word.subarray(1);
    return attemptImmediate(attempt, kind);
  }
  if (word.length >= 1 && word[0] === ch("[")) return attemptMemory(attempt, word);
  if (word.length >= 1 && word[0] === ch("{")) return attemptList(attempt, word);
  if (word.length >= 1 && word[0] === ch(">")) return attemptLabel(attempt, word);
  if (word.length >= 1 && word[0] === ch("V")) {
    const rest: Bytes = word.subarray(1);
    return attemptVector(attempt, rest);
  }
  if (
    word.length >= 1 &&
    (word[0] === ch("R") || word[0] === ch("S") || word[0] === ch("W") || word[0] === ch("X") || word[0] === ch("Y") || word[0] === ch("Z"))
  ) {
    const kind = word[0];
    const places: Bytes = word.subarray(1);
    return attemptGeneral(attempt, kind, places);
  }
  if (
    (word.length === 2 && word[0] === ch("s") && (word[1] === ch("h") || word[1] === ch("r"))) ||
    (word.length >= 1 && (word[0] === ch("e") || word[0] === ch("l") || word[0] === ch("m")))
  )
    return attemptShift(attempt, word);
  if (isText(word, "sys")) {
    const x: AsmArm64Operand | null = attemptNext(attempt);
    if (x === null) return null;
    if (!(x.kind === AsmArm64OperandKind.SystemRegister)) return null;
    const it = x.value;
    attempt.bits = (attempt.bits | (it << 5)) >>> 0;
    return true;
  }
  if (word.length >= 1 && (word[0] === ch("c") || word[0] === ch("!"))) {
    const x: AsmArm64Operand | null = attemptNext(attempt);
    if (x === null) return null;
    if (!(x.kind === AsmArm64OperandKind.Value)) return null;
    const condition: u32 | null = x.condition;
    const control: u32 | null = x.control;
    let x2: u32;
    if (isText(word, "cc")) {
      if (condition === null) return null;
      x2 = (condition << 12) >>> 0;
    } else if (isText(word, "!cc")) {
      if (!(condition !== null && condition < 14)) return null;
      x2 = ((condition ^ 1) << 12) >>> 0;
    } else {
      if (control === null) return null;
      const x3: u32 | null = decimal(word.subarray(1));
      if (x3 === null) return null;
      x2 = (control << x3) >>> 0;
    }
    attempt.bits = (attempt.bits | x2) >>> 0;
    return true;
  }
  if (word.length >= 1) {
    const kind = word[0];
    const places: Bytes = word.subarray(1);
    return attemptScalar(attempt, kind, places);
  }
  return null;
}

export function attempt(form: Arm64Form, operands: Gc<AsmArm64Operand[]>): Outcome {
  const isOperand = (it: Bytes): boolean => {
    const x2 = it[0];
    let x: boolean;
    switch (x2) {
      case 126:
      case 94:
      case 43:
      case 60:
      case 64:
      case 37:
      case 45:
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
      case 65:
      case 78: {
        x = true;
        break;
      }
      default: {
        x = false;
      }
    }
    return !x;
  };
  const it = new Attempt(form.bits, operands, 0, 0x80000000, form.isWide, NOTHING, null, form.isUpper, 0, false, 0n, null, false);
  const all = arm64Words(form.operands);
  for (const word of all) {
    if (isOperand(word)) continue;
    if (isText(word, "30")) {
      it.bitsForWidth = 0x40000000;
    } else if (word.length === 1 && word[0] === ch("N")) {
      it.bitsForWidth = (it.bitsForWidth | 0x400000) >>> 0;
    } else if (!((word.length === 1 && word[0] === ch("2")) || (word.length === 1 && word[0] === ch("A")))) {
      it.sizes = word;
    }
  }
  const all2 = arm64Words(form.operands);
  let found: boolean = true;
  for (const item of all2) {
    if (!isOperand(item)) continue;
    const x: true | null = attemptOperand(it, item);
    if (x === null) {
      found = false;
      break;
    }
  }
  if (found && !attemptHasMore(it)) {
    return { kind: OutcomeKind.Done, first: (it.bits | (bitOf(it.isFull === true) << 30)) >>> 0, second: it.blank };
  }
  if (!found && it.isLate) {
    return { kind: OutcomeKind.Late };
  }
  return { kind: OutcomeKind.DoesNotFit };
}

export function arm64Register(assembler: Assembler, t: AsmText): AsmArm64Operand | null {
  const behind = t.copy();
  const name = newLower(asmTextWord(behind));
  const dot = indexOfChar(lowerDeref(name), ch(".")) ?? lowerDeref(name).length;
  let found: [Buf, Buf] | null = null;
  for (const item of assembler.shared.arm64.aliases) {
    if (isSame(item[0].bytes(), lowerDeref(name).subarray(0, dot))) {
      found = item;
      break;
    }
  }
  let it: AsmArm64Operand;
  if (found !== null) {
    const to = found[1];
    const all = lowerDeref(name);
    const x: AsmArm64Operand | null = asmArm64Arm64Register(concat(to.bytes(), all.subarray(dot)).bytes());
    if (x === null) return null;
    it = x;
  } else {
    const x: AsmArm64Operand | null = asmArm64Arm64Register(lowerDeref(name));
    if (x === null) return null;
    it = x;
  }
  t.become(behind.copy());
  return copyAsmArm64Operand(it);
}

export function indexOfElement(assembler: Assembler, t: AsmText): u32 | null {
  if (!asmTextEat(t, ch("["))) return null;
  const x: u32 | null = within(assemblerNumber(assembler, t), 4);
  if (x === null) throw new ThrownString("bad index");
  asmTextExpect(t, ch("]"));
  return x;
}

export function listOfVectors(assembler: Assembler, t: AsmText): AsmArm64Operand {
  const vector = (t2: AsmText): Vectors => {
    const x: AsmArm64Operand | null = arm64Register(assembler, t2);
    if (x !== null && x.kind === AsmArm64OperandKind.Vectors) {
      const it = x.value.copy();
      return it.copy();
    }
    throw new ThrownString("vector register expected");
  };
  const base = vector(t);
  const it = new Vectors(base.first, base.count, true, base.arrangement, base.index);
  while (!asmTextEat(t, ch("}"))) {
    const isRange = asmTextEat(t, ch("-"));
    if (!isRange) asmTextExpect(t, ch(","));
    const next = vector(t);
    const count = it.count;
    it.count = ((next.first - it.first) & 31) + 1;
    if (it.count > 4 || (!isRange && it.count !== count + 1) || !equalsArrangement(next.arrangement, it.arrangement))
      throw new ThrownString("bad list of registers");
  }
  if (asmTextAt(t.copy(), 0) === ch(".")) {
    const all = asmTextWord(t);
    const x: Arrangement | null = arrangement(lowerDeref(newLower(all.subarray(1))));
    if (x === null) throw new ThrownString("bad list of registers");
    it.arrangement = x;
  }
  it.index = indexOfElement(assembler, t);
  return { kind: AsmArm64OperandKind.Vectors, value: it.copy() };
}

export function shiftOperand(assembler: Assembler, t: AsmText): Shift | null {
  const behind = t.copy();
  const kind: u32 | null = kindOfShift(lowerDeref(newLower(asmTextWord(behind))));
  if (kind === null) return null;
  t.become(behind.copy());
  asmTextEat(t, ch("#"));
  const x2 = asmTextPeek(t);
  if (x2 === 0 || x2 === 93 || x2 === 44) return new Shift(kind, null);
  const x: u32 | null = within(assemblerNumber(assembler, t), 6);
  if (x === null) throw new ThrownString("bad shift");
  const amount: u32 | null = x;
  return new Shift(kind, amount);
}

/** With the number of the sixteen bits that are asked for. */
export function valueWithModifier(assembler: Assembler, t: AsmText): [AsmValue, u32 | null] {
  asmTextEat(t, ch("#"));
  if (!asmTextEat(t, ch(":"))) return [expression(assembler, t), null];
  const name = newLower(asmTextWord(t));
  asmTextExpect(t, ch(":"));
  const value = expression(assembler, t);
  const x = lowerDeref(name);
  const number: i64 | null = asmValueKnown(value);
  if (isText(x, "lo12") && number !== null) return [asmValueOfNumber(number & 0xfffn), null];
  let part: Part;
  if (isText(x, "lo12")) {
    part = Part.OffsetInPage;
  } else if (isText(x, "pg_hi21") || isText(x, "pg_hi21_nc")) {
    part = Part.Page;
  } else if (isText(x, "got")) {
    part = Part.PageOfWord;
  } else if (isText(x, "got_lo12")) {
    part = Part.OffsetOfWordInPage;
  } else {
    if (
      x.length >= 6 &&
      x[0] === ch("a") &&
      x[1] === ch("b") &&
      x[2] === ch("s") &&
      x[3] === ch("_") &&
      x[4] === ch("g") &&
      x[5] >= ch("0") &&
      x[5] <= ch("3") &&
      number !== null
    ) {
      const group = x[5];
      const group2 = group - ch("0");
      return [asmValueOfNumber((number >> i64(group2 * 16)) & 0xffffn), group2];
    }
    throw new ThrownString(`unsupported: :${latin1(lowerDeref(name))}:`);
  }
  return [new AsmValue(value.plus, value.minus, value.number, part), null];
}

export function addressOperand(assembler: Assembler, t: AsmText): AsmArm64Operand {
  const x: AsmArm64Operand | null = arm64Register(assembler, t);
  let base: u32;
  done: {
    if (x !== null && x.kind === AsmArm64OperandKind.General) {
      const it = x.value;
      if (it.isWide && (it.number !== 31 || it.isStackPointer)) {
        base = it.number;
        break done;
      }
    }
    throw new ThrownString("bad address");
  }
  let offset: Offset = { kind: OffsetKind.Fixed, value: asmValueDefault() };
  if (asmTextEat(t, ch(","))) {
    const x3: AsmArm64Operand | null = arm64Register(assembler, t);
    let x2: Offset;
    done3: {
      if (x3 !== null && x3.kind === AsmArm64OperandKind.General) {
        const index = x3.value;
        if (!index.isStackPointer) {
          x2 = { kind: OffsetKind.In, first: index, second: asmTextEat(t, ch(",")) ? shiftOperand(assembler, t) : null };
          break done3;
        }
      }
      if (x3 !== null) throw new ThrownString("bad address");
      x2 = { kind: OffsetKind.Fixed, value: valueWithModifier(assembler, t)[0] };
    }
    offset = x2;
  }
  asmTextExpect(t, ch("]"));
  return { kind: AsmArm64OperandKind.Memory, base, offset, movesBase: asmTextEat(t, ch("!")) };
}

export function arm64Operand(assembler: Assembler, name: Bytes, t: AsmText, into: AsmArm64Operand[]): void {
  const plain = (value: AsmValue): AsmArm64Operand => ({ kind: AsmArm64OperandKind.Value, value, condition: null, control: null });
  const word = newLower(asmTextWord(t.copy()));
  let operand: AsmArm64Operand;
  if (asmTextEat(t, ch("["))) {
    operand = addressOperand(assembler, t);
  } else if (asmTextEat(t, ch("{"))) {
    operand = listOfVectors(assembler, t);
  } else if (asmTextEat(t, ch("="))) {
    const x = into.length > 0 ? into[into.length - 1] : null;
    const size =
      x !== null && ((x.kind === AsmArm64OperandKind.General && !x.value.isWide) || (x.kind === AsmArm64OperandKind.Scalar && x.log === 2))
        ? 4
        : 8;
    const value = expression(assembler, t);
    operand = plain(asmValueOfSymbol(assemblerLiteral(assembler, value, size)));
  } else {
    const it: AsmArm64Operand | null = arm64Register(assembler, t);
    if (it !== null) {
      let it2: AsmArm64Operand = it;
      const x = it2;
      if (x.kind === AsmArm64OperandKind.Vectors) {
        const it3 = x.value;
        it3.index = indexOfElement(assembler, t);
      }
      asmTextEat(t, ch("!"));
      operand = copyAsmArm64Operand(it2);
    } else if (isText(name, "mrs") || isText(name, "msr")) {
      asmTextWord(t);
      const x: u32 | null = systemRegister(lowerDeref(word));
      if (x === null) throw new ThrownString("unknown system register");
      operand = { kind: AsmArm64OperandKind.SystemRegister, value: x };
    } else {
      const x: i64 | null = prefetch(lowerDeref(word));
      if (x !== null && into.length === 0 && startsWithText(name, "prf")) {
        asmTextWord(t);
        operand = plain(asmValueOfNumber(x));
      } else {
        const it2: Shift | null = into.length > 1 ? shiftOperand(assembler, t) : null;
        if (it2 !== null) {
          operand = { kind: AsmArm64OperandKind.Shift, value: it2 };
        } else {
          const x2: Bytes | null = name[0] === ch("f") ? asmTextItem(t.copy()) : null;
          let x3: [raw64, usize] | null;
          if (x2 !== null) {
            const f = (it3: Bytes): [raw64, usize] | null => {
              const digits: Bytes = trimAscii(stripPrefix(it3, "#") ?? it3);
              const x4: raw64 | null = parseFloat(digits);
              if (!(x4 !== null && !isAsciiLetter(digits[0]))) return null;
              return [x4, it3.length];
            };
            x3 = f(x2);
          } else {
            x3 = null;
          }
          if (x3 !== null) {
            const it3: [raw64, usize] = x3;
            asmTextTake(t, it3[1]);
            const whole: i64 = i64OfFloat(it3[0]);
            if (bitsOf(Number(whole)) === bitsOf(it3[0])) {
              operand = plain(asmValueOfNumber(whole));
            } else {
              operand = { kind: AsmArm64OperandKind.Float, value: it3[0] };
            }
          } else {
            const x4: [AsmValue, u32 | null] = valueWithModifier(assembler, t);
            const value = x4[0];
            const group: u32 | null = x4[1];
            const x5: Bytes | null = stripPrefix(lowerDeref(word), "c");
            const x6: u32 | null = x5 !== null ? decimal(x5) : null;
            const control: u32 | null = x6 !== null && x6 < 16 ? x6 : null;
            into.push({ kind: AsmArm64OperandKind.Value, value, condition: asmArm64Arm64Condition(lowerDeref(word)), control });
            if (group !== null) {
              into.push({ kind: AsmArm64OperandKind.Shift, value: new Shift(LSL, group * 16) });
            }
            return;
          }
        }
      }
    }
  }
  into.push(copyAsmArm64Operand(operand));
}

export function assemblerArm64Instruction(assembler: Assembler, name: Bytes, t: AsmText): void {
  const lower2 = newLower(name);
  if (asmTextEatWord(t, BYTES_2E_REQ)) {
    const to = newLower(asmTextWord(t));
    const aliases = assembler.shared.arm64.aliases;
    let found: [Buf, Buf] | null = null;
    for (const item of aliases) {
      if (isSame(item[0].bytes(), lowerDeref(to))) {
        found = item;
        break;
      }
    }
    const to2 = found !== null ? found[1].clone() : Buf.of(lowerDeref(to));
    arm64StateForgetAlias(assembler.shared.arm64, lowerDeref(lower2));
    assembler.shared.arm64.aliases.push([Buf.of(lowerDeref(lower2)), to2]);
    return;
  }
  let name2: Bytes = lowerDeref(lower2);
  let ofAll: Arrangement | null = null;
  const dot: usize | null = indexOfChar(name2, ch("."));
  if (dot !== null) {
    const it: Arrangement | null = arrangement(name2.subarray(dot + 1));
    if (it !== null) {
      name2 = name2.subarray(0, dot);
      ofAll = it;
    }
  }
  let forms: [usize, usize] = [0, 0];
  if (
    isText(name2, "bti") ||
    isText(name2, "cfp") ||
    isText(name2, "cosp") ||
    isText(name2, "cpp") ||
    isText(name2, "dc") ||
    isText(name2, "dmb") ||
    isText(name2, "dsb") ||
    isText(name2, "dvp") ||
    isText(name2, "gcsb") ||
    isText(name2, "ic") ||
    isText(name2, "isb") ||
    isText(name2, "msr") ||
    isText(name2, "psb") ||
    isText(name2, "smstart") ||
    isText(name2, "smstop") ||
    isText(name2, "tsb")
  ) {
    const behind = t.copy();
    const withWord = concat(name2, BYTES_2E, lowerDeref(newLower(asmTextWord(behind))));
    asmTextEat(behind, ch(","));
    if (!isText(name2, "msr") || arm64Register(assembler, behind.copy()) === null)
      forms = formsNamedArm64Form(assembler.shared.arm64.forms, withWord.bytes(), arm64ReadForms);
    if (!(forms[0] >= forms[1])) t.become(behind.copy());
  }
  const isWithWord = !(forms[0] >= forms[1]);
  if (!isWithWord) forms = formsNamedArm64Form(assembler.shared.arm64.forms, name2, arm64ReadForms);
  if (forms[0] >= forms[1]) throw new ThrownString("unknown instruction");
  const operands: Gc<AsmArm64Operand[]> = [];
  while (!asmTextIsOver(t)) {
    arm64Operand(assembler, isWithWord ? BYTES_2E : name2, t, operands);
    if (!asmTextEat(t, ch(","))) break;
  }
  let found: View<Vectors> | null = null;
  for (let i = 0; i < operands.length; i++) {
    const x2 = operands[i];
    let x: View<Vectors> | null;
    if (x2.kind === AsmArm64OperandKind.Vectors) {
      const it = x2.value;
      x = it;
    } else {
      x = null;
    }
    if (x !== null) {
      found = x.copy();
      break;
    }
  }
  const ofAll2 = ofAll;
  if (found !== null && ofAll2 !== null) found.arrangement = ofAll2;
  const at = assemblerPlace(assembler);
  const origin = assembler.origin;
  const x: u32 | null = encodeArm64(assembler, forms, operands, at);
  let x2: u32;
  if (x !== null) {
    x2 = x;
  } else {
    assembler.late.push(new Late(at, forms, operands, origin));
    x2 = 0;
  }
  assemblerEmit(assembler, bytesOf32(x2));
}

/** None if it is too early. */
export function encodeArm64(assembler: Assembler, forms: [usize, usize], operands: Gc<AsmArm64Operand[]>, at: AsmPlace): u32 | null {
  const from = forms[0];
  const to = forms[1];
  for (let i = from; i < to; i++) {
    const form = assembler.shared.arm64.forms.all[i].copy();
    const x: Outcome = attempt(form, operands);
    switch (x.kind) {
      case OutcomeKind.Done: {
        const bits = x.first;
        const blank: [RelocationKind, AsmValue] | null = x.second;
        const origin = assembler.origin;
        const blank2: Blank | null =
          blank !== null ? new Blank(at, { kind: FieldKind.OfInstruction, value: blank[0] }, blank[1], origin) : null;
        if (blank2 !== null) assembler.blanks.push(blank2);
        return bits;
      }
      case OutcomeKind.Late: {
        return null;
      }
      case OutcomeKind.DoesNotFit: {
        break;
      }
    }
  }
  throw new ThrownString("invalid operands");
}

export function encodeWhatWasLate(assembler: Assembler): void {
  const old = assembler.late;
  assembler.late = [];
  for (const it of old) {
    assembler.origin = it.origin;
    for (let i = 0; i < it.operands.length; i++) {
      const x = it.operands[i];
      if (x.kind === AsmArm64OperandKind.Value) {
        it.operands[i] = {
          kind: AsmArm64OperandKind.Value,
          value: assemblerResolve(assembler, x.value),
          condition: x.condition,
          control: x.control,
        };
      } else if (x.kind === AsmArm64OperandKind.Memory && x.offset.kind === OffsetKind.Fixed) {
        it.operands[i] = {
          kind: AsmArm64OperandKind.Memory,
          base: x.base,
          offset: { kind: OffsetKind.Fixed, value: assemblerResolve(assembler, x.offset.value) },
          movesBase: x.movesBase,
        };
      }
    }
    const x: u32 | null = encodeArm64(assembler, it.forms, it.operands, it.at);
    if (x === null) throw new ThrownString("constant expected");
    const at = it.at.offset;
    const bytes = assembler.sections[it.at.section].bytes;
    const to = at + 4;
    if (!(at <= to && to <= bytes.length)) throw new ThrownString("this holds nothing but zeros");
    bytes.room.set(bytesOf32(x), at);
  }
}
