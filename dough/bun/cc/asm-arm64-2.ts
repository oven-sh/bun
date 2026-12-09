// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf, ch, ctz64, i64, int, load32, u64, wrapI64, wrapU64 } from "dough";
import { Ref } from "../rust/core.ts";
import { endsWithText, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { checkedAbsI64, ctz32 } from "../rust/numbers.ts";
import { bytesOf32, bytesOf64, oneByte } from "../rust/buf.ts";
import { checkedSubI64 } from "../rust/integers.ts";
import { ARM64_ROR } from "./constants.ts";
import { I32, I64, LSL } from "./constants-2.ts";
import { MSL, SCALED } from "./constants-3.ts";
import { UXTB } from "./constants-4.ts";
import { ArrangementKind, AsmArm64OperandKind, AsmText, AsmValue, Attempt, equalsArrangement } from "./records.ts";
import type { Arrangement, AsmArm64Operand } from "./records.ts";
import { OffsetKind, Part, RelocationKind } from "./records-5.ts";
import type { Offset } from "./records-5.ts";
import { Shift } from "./records-6.ts";
import { ThrownString, Vectors } from "./records-8.ts";
import { BYTES_16B } from "./literals.ts";
import { BYTES_T } from "./literals-2.ts";
import { asmTextEat, asmTextTake, asmTextTakeWhile } from "./asm-text.ts";
import {
  aim,
  arm64Agree,
  arrangement,
  attemptHasMore,
  attemptKnown,
  attemptNext,
  attemptNumber,
  attemptOptionalShift,
  attemptPut,
  attemptSetElement,
  attemptValue,
  attemptWidth,
  decimal,
  scaled,
  smallFloat,
  within,
  withinSigned,
} from "./asm-arm64.ts";
import { asmValueKnown } from "./asm-expr.ts";
import { bitmask } from "./a64.ts";

export function attemptArranged(attempt: Attempt, it: Vectors, wanted: Bytes): true | null {
  const x = it.arrangement;
  if (!(x.kind === ArrangementKind.Of)) return true;
  const count = x.first;
  const log = x.second;
  const bytes = (count << log) >>> 0;
  if (((wanted.length === 1 && wanted[0] === ch("T")) || (wanted.length === 1 && wanted[0] === ch("P"))) && it.index !== null)
    return attemptSetElement(attempt, log);
  if ((wanted.length === 1 && wanted[0] === ch("T")) || (wanted.length === 1 && wanted[0] === ch("P"))) {
    const y = bitOf(isText(wanted, "P"));
    if (!(log >= y)) return null;
    const x2: true | null = attemptSetElement(attempt, log - y);
    if (x2 === null) return null;
    const mayBeOne = isText(wanted, "P") || endsWithText(attempt.sizes, "1");
    const lent = new Ref<boolean | null>(attempt.isFull);
    const result = arm64Agree(lent, bytes === 16);
    attempt.isFull = lent.value;
    return result !== null && (bytes === 16 || (bytes === 8 && (count > 1 || mayBeOne))) ? result : null;
  }
  if (wanted.length === 1 && wanted[0] === ch("L")) {
    if (!(log >= 1)) return null;
    const x2: true | null = attemptSetElement(attempt, log - 1);
    return x2 !== null && bytes === 16 ? x2 : null;
  }
  const x2: Arrangement | null = arrangement(wanted);
  if (x2 === null) return null;
  return equalsArrangement(x2, it.arrangement) ? true : null;
}

export function attemptVector(attempt: Attempt, word: Bytes): true | null {
  const x: AsmArm64Operand | null = attemptNext(attempt);
  if (x === null) return null;
  if (!(x.kind === AsmArm64OperandKind.Vectors && !x.value.isList)) return null;
  const it = x.value.copy();
  const t = new AsmText(word);
  const places: Bytes = asmTextTakeWhile(t, (c: u8): boolean => c !== ch("."));
  asmTextTake(t, 1);
  const wanted: Bytes = asmTextTakeWhile(t, (c: u8): boolean => c !== ch("["));
  const x2: true | null = attemptArranged(attempt, it, wanted);
  if (x2 === null) return null;
  const x3: true | null = attemptPut(attempt, it.first, places);
  if (x3 === null) return null;
  const index = it.index;
  if (index === null) return t.rest.length === 0 ? true : null;
  let log: u32;
  if (wanted.length === 1 && wanted[0] === ch("T")) {
    const x4: u8 | null = attempt.element;
    if (x4 === null) return null;
    log = x4;
  } else if (wanted.length === 1 && wanted[0] === ch("P")) {
    const x4: u8 | null = attempt.element;
    if (x4 === null) return null;
    log = x4 + 1;
  } else if (wanted.length === 1 && wanted[0] === ch("h")) {
    log = 1;
  } else if (wanted.length === 1 && wanted[0] === ch("d")) {
    log = 3;
  } else {
    log = 2;
  }
  const x4: u32 | null = within(wrapI64(i64(index) << i64(log)), 4);
  if (x4 === null) return null;
  const x6 = t.rest;
  if (isText(x6, "[]") && log === 1 && it.first > 15) return null;
  let x5: u32;
  if (isText(x6, "[]")) {
    const spread = (index << (log - 1)) >>> 0;
    x5 = (((spread >>> 2) << 11) | ((spread & 3) << 20)) >>> 0;
  } else if (isText(x6, "[5]")) {
    x5 = (index << (17 + log)) >>> 0;
  } else if (isText(x6, "[4]")) {
    x5 = (index << (11 + log)) >>> 0;
  } else if (isText(x6, "[12]")) {
    x5 = (index << 12) >>> 0;
  } else if (isText(x6, "[1]") && index === 1) {
    x5 = 0;
  } else {
    return null;
  }
  attempt.bits = (attempt.bits | x5) >>> 0;
  return true;
}

export function attemptList(attempt: Attempt, word: Bytes): true | null {
  const x: AsmArm64Operand | null = attemptNext(attempt);
  if (x === null) return null;
  if (!(x.kind === AsmArm64OperandKind.Vectors && x.value.isList)) return null;
  const it = x.value.copy();
  if (isText(word, "{t}")) {
    attempt.bits = (attempt.bits | (((it.count - 1) << 13) | (it.first << 5))) >>> 0;
    return attemptArranged(attempt, it, BYTES_16B);
  }
  if (it.count !== word[1] - ch("0") || (it.index !== null) !== endsWithText(word, "[]")) return null;
  const x2: true | null = attemptArranged(attempt, it, BYTES_T);
  if (x2 === null) return null;
  const x3: u8 | null = attempt.element;
  if (x3 === null) return null;
  attempt.bits = (attempt.bits | it.first) >>> 0;
  let x4: i64;
  if (word.length === 3) {
    const x5: boolean | null = attempt.isFull;
    if (x5 === null) return null;
    x4 = wrapI64(i64(it.count) << i64(3 + bitOf(x5)));
  } else {
    x4 = wrapI64(i64(it.count) << i64(x3));
  }
  attempt.bytesOfList = x4;
  const index = it.index;
  if (index !== null) {
    const x5: u32 | null = within(wrapI64(i64(index) << i64(x3)), 4);
    if (x5 === null) return null;
    const lane = (x5 | bitOf(x3 === 3)) >>> 0;
    attempt.bits = (attempt.bits | ((Math.min(x3, 2) << 14) | ((lane >>> 3) << 30) | ((lane & 7) << 10))) >>> 0;
  }
  return true;
}

export function attemptLoadOrStore(attempt: Attempt, offset: Offset, movesBase: boolean): true | null {
  const x = (attempt.bits & 0xc4800000) >>> 0;
  const log = x === 0x4800000 ? 4 : attempt.bits >>> 30;
  let value: AsmValue;
  switch (offset.kind) {
    case OffsetKind.In: {
      const index = offset.first;
      const shift = offset.second;
      const x2 = shift ?? new Shift(LSL, null);
      const kind = x2.kind;
      const amount: u32 | null = x2.amount;
      let option: u32;
      if (kind === LSL) {
        option = 3;
      } else {
        if (!(kind >= UXTB)) return null;
        option = kind - UXTB;
      }
      const scales = amount === log;
      attempt.bits = ((attempt.bits & ~SCALED) | 0x200000 | (index.number << 16) | (option << 13) | (bitOf(scales) << 12) | 0x800) >>> 0;
      const isSound = (option & 2) !== 0 && index.isWide === ((option & 1) !== 0) && !movesBase;
      return isSound && (scales || (amount ?? 0) === 0) ? true : null;
    }
    case OffsetKind.Fixed: {
      const value2 = offset.value;
      if (attemptHasMore(attempt)) {
        const x2: AsmValue | null = attemptValue(attempt);
        if (!(x2 !== null && asmValueKnown(value2) === 0n)) return null;
        value = x2;
        break;
      }
      const value3 = offset.value;
      if (movesBase) {
        attempt.bits = (attempt.bits | 0x800) >>> 0;
        value = value3;
        break;
      }
      const value4 = offset.value;
      if (value4.part !== Part.All) {
        attempt.blank = [RelocationKind.OffsetInPage, value4];
        return true;
      }
      const value5 = offset.value;
      const x2: i64 | null = attemptKnown(attempt, value5);
      if (x2 === null) return null;
      const x4: i64 | null = scaled(x2, log);
      const it: u32 | null = x4 !== null ? within(x4, 12) : null;
      let x3: u32;
      if (it !== null) {
        x3 = (attempt.bits | (it << 10)) >>> 0;
      } else {
        const x5: u32 | null = withinSigned(x2, 9);
        if (x5 === null) return null;
        x3 = ((attempt.bits & ~SCALED) | (x5 << 12)) >>> 0;
      }
      attempt.bits = x3;
      return true;
    }
  }
  const x4 = (attempt.bits & ~SCALED) >>> 0;
  const x2: i64 | null = attemptKnown(attempt, value);
  if (x2 === null) return null;
  const x3: u32 | null = withinSigned(x2, 9);
  if (x3 === null) return null;
  attempt.bits = (x4 | (x3 << 12) | 0x400) >>> 0;
  return true;
}

export function attemptMemory(attempt: Attempt, word: Bytes): true | null {
  const x: AsmArm64Operand | null = attemptNext(attempt);
  if (x === null) return null;
  if (!(x.kind === AsmArm64OperandKind.Memory)) return null;
  const base = x.base;
  const offset: Offset = x.offset;
  const movesBase = x.movesBase;
  if (word.length === 4 && word[0] === ch("[") && word[2] === ch("]") && word[3] === ch("!")) {
    const place = word[1];
    const x2: true | null = attemptPut(attempt, base, oneByte(place));
    return x2 !== null && movesBase ? x2 : null;
  }
  attempt.bits = (attempt.bits | (base << 5)) >>> 0;
  if (isText(word, "[*]")) return attemptLoadOrStore(attempt, offset, movesBase);
  if (!(offset.kind === OffsetKind.Fixed)) return null;
  const value = offset.value;
  const x2: i64 | null = attemptKnown(attempt, value);
  if (x2 === null) return null;
  let number: i64 = x2;
  const movesBehind = attemptHasMore(attempt);
  if (
    (movesBehind && (number !== 0n || movesBase || isText(word, "[a]"))) ||
    ((movesBehind || movesBase) && !(isText(word, "[p]") || isText(word, "[t]") || isText(word, "[a]") || isText(word, "[v]")))
  )
    return null;
  if (isText(word, "[v]")) {
    const x4: AsmArm64Operand | null = attemptNext(attempt);
    let x3: u32;
    if (x4 === null) {
      x3 = 0;
    } else {
      done3: {
        if (x4 !== null && x4.kind === AsmArm64OperandKind.General) {
          const it = x4.value;
          if (it.isWide && it.number !== 31) {
            x3 = (0x800000 | (it.number << 16)) >>> 0;
            break done3;
          }
        }
        done4: {
          if (x4 !== null && x4.kind === AsmArm64OperandKind.Value) {
            const value2 = x4.value;
            const x5: i64 | null = attemptKnown(attempt, value2);
            if (x5 === null) return null;
            if (x5 === attempt.bytesOfList) {
              x3 = 0x9f0000;
              break done4;
            }
          }
          return null;
        }
      }
    }
    attempt.bits = (attempt.bits | x3) >>> 0;
    return number === 0n && !movesBase ? true : null;
  }
  if (movesBehind) {
    const x3: i64 | null = attemptNumber(attempt);
    if (x3 === null) return null;
    number = x3;
  }
  const mode = movesBehind ? 1 : 2 + bitOf(movesBase);
  let x3: u32;
  if (isText(word, "[0]") && number === 0n) {
    x3 = 0;
  } else if (isText(word, "[9]")) {
    const x4: u32 | null = withinSigned(number, 9);
    if (x4 === null) return null;
    x3 = (x4 << 12) >>> 0;
  } else if (isText(word, "[g]")) {
    const x4: i64 | null = scaled(number, 4);
    if (x4 === null) return null;
    const x5: u32 | null = withinSigned(x4, 9);
    if (x5 === null) return null;
    x3 = (x5 << 12) >>> 0;
  } else if (isText(word, "[t]")) {
    const x4: i64 | null = scaled(number, 4);
    if (x4 === null) return null;
    const x5: u32 | null = withinSigned(x4, 9);
    if (x5 === null) return null;
    x3 = ((x5 << 12) | (mode << 10)) >>> 0;
  } else if (isText(word, "[a]")) {
    const x4: i64 | null = scaled(number, 3);
    if (x4 === null) return null;
    const x5: u32 | null = withinSigned(x4, 10);
    if (x5 === null) return null;
    x3 = (((x5 >>> 9) << 22) | ((x5 & 0x1ff) << 12) | (bitOf(movesBase) << 11)) >>> 0;
  } else if (isText(word, "[p]") || isText(word, "[np]")) {
    const bits = (attempt.bits & 0xc4400000) >>> 0;
    const log = bits === 0x40000000 ? 4 : (bits & 0x4000000) !== 0 ? 2 + (bits >>> 30) : 2 + (bits >>> 31);
    const x4: i64 | null = scaled(number, log);
    if (x4 === null) return null;
    const x5: u32 | null = withinSigned(x4, 7);
    if (x5 === null) return null;
    x3 = ((x5 << 15) | (isText(word, "[p]") ? mode << 23 : 0)) >>> 0;
  } else {
    return null;
  }
  attempt.bits = (attempt.bits | x3) >>> 0;
  return true;
}

export function attemptLabel(attempt: Attempt, word: Bytes): true | null {
  const x: AsmValue | null = attemptValue(attempt);
  if (x === null) return null;
  const kind = isText(word, ">26")
    ? RelocationKind.Branch26
    : isText(word, ">19")
      ? RelocationKind.Branch19
      : isText(word, ">14")
        ? RelocationKind.Branch14
        : isText(word, ">adr")
          ? RelocationKind.Near21
          : RelocationKind.Page21;
  const distance: i64 | null = asmValueKnown(x);
  if (distance === null) {
    attempt.blank = [kind, x];
    return true;
  }
  const code: Bytes = bytesOf32(attempt.bits);
  let result: true | null;
  try {
    let x2: i64;
    if (kind === RelocationKind.Page21) {
      const x3: i64 | null = scaled(distance, 12);
      if (x3 === null) return null;
      x2 = x3;
    } else {
      x2 = distance;
    }
    aim(code, kind, x2);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownString)) throw e;
    result = null;
  }
  if (result === null) return null;
  attempt.bits = load32(code, 0);
  return true;
}

export function attemptAddend(attempt: Attempt): true | null {
  const x: AsmValue | null = attemptValue(attempt);
  if (x === null) return null;
  const shift: Shift | null = attemptOptionalShift(attempt);
  if (x.part === Part.OffsetInPage) {
    attempt.blank = [RelocationKind.OffsetInPage, x];
    return shift === null ? true : null;
  }
  const x2: i64 | null = attemptKnown(attempt, x);
  if (x2 === null) return null;
  let number: i64 = x2;
  if (attemptWidth(attempt) === 32 && number >> 31n === 1n) number = i64(int(number & 0xffffffffn) | 0);
  attempt.bits = (attempt.bits ^ (bitOf(number < 0n) << 30)) >>> 0;
  const x3: i64 | null = checkedAbsI64(number);
  if (x3 === null) return null;
  number = x3;
  let x4: u32;
  if (shift !== null && shift.kind === LSL && shift.amount !== null && shift.amount === 12) {
    const x5: u32 | null = within(number, 12);
    if (x5 === null) return null;
    x4 = (0x400000 | (x5 << 10)) >>> 0;
  } else if (shift !== null && shift.kind === LSL && shift.amount !== null && shift.amount === 0) {
    const x5: u32 | null = within(number, 12);
    if (x5 === null) return null;
    x4 = (x5 << 10) >>> 0;
  } else if (shift === null && number >> 12n === 0n) {
    x4 = (int(number & 0xffffffffn) << 10) >>> 0;
  } else if (shift === null) {
    const x5: i64 | null = scaled(number, 12);
    if (x5 === null) return null;
    const x6: u32 | null = within(x5, 12);
    if (x6 === null) return null;
    x4 = (0x400000 | (x6 << 10)) >>> 0;
  } else {
    return null;
  }
  attempt.bits = (attempt.bits | x4) >>> 0;
  return true;
}

export function attemptImmediate(attempt: Attempt, kind: Bytes): true | null {
  if (isText(kind, "add")) return attemptAddend(attempt);
  if ((kind.length === 1 && kind[0] === ch("f")) || isText(kind, "fv") || isText(kind, "0.0")) {
    const x: AsmArm64Operand | null = attemptNext(attempt);
    if (x === null) return null;
    let value: raw64;
    if (x.kind === AsmArm64OperandKind.Float) {
      const it: raw64 = x.value;
      value = it;
    } else if (x.kind === AsmArm64OperandKind.Value) {
      const value2 = x.value;
      const x2: i64 | null = asmValueKnown(value2);
      if (x2 === null) return null;
      value = Number(x2);
    } else {
      return null;
    }
    if (isText(kind, "0.0")) return bitsOf(value) === 0n ? true : null;
    const x2: u32 | null = smallFloat(value);
    if (x2 === null) return null;
    attempt.bits = (attempt.bits | (isText(kind, "f") ? (x2 << 13) >>> 0 : (((x2 >>> 5) << 16) | ((x2 & 31) << 5)) >>> 0)) >>> 0;
    return true;
  }
  const x: i64 | null = attemptNumber(attempt);
  if (x === null) return null;
  const width = attemptWidth(attempt);
  const bitsOfElement: i64 = wrapI64(8n << i64(attempt.element ?? 0));
  const ofWidth = (it: i64): u64 | null => {
    if (width === 32) {
      const x3: i64 = x >> 32n;
      return x3 === 0n || x3 === -1n ? u64(int(it & 0xffffffffn)) : null;
    }
    return wrapU64(it);
  };
  const oneHalf = (it: u64): u32 | null => {
    const half = 0 + Math.trunc((ctz64(it) & 63) / 16);
    const x2: u32 | null = within(wrapI64(it >> u64(half * 16)), 16);
    if (x2 === null) return null;
    return ((half << 21) | (x2 << 5)) >>> 0;
  };
  const logOfWidth = ctz32(width);
  let x2: u32;
  if (kind.length === 1 && kind[0] === ch("0") && x === 0n) {
    x2 = 0;
  } else if (isText(kind, "all") && x === bitsOfElement) {
    x2 = 0;
  } else if (isText(kind, "log") || isText(kind, "nlog")) {
    const x3: u64 | null = ofWidth(isText(kind, "log") ? x : ~x);
    if (x3 === null) return null;
    const x4: u32 | null = bitmask(width === 64 ? I64 : I32, wrapI64(x3));
    if (x4 === null) return null;
    x2 = x4;
  } else if (isText(kind, "movz")) {
    const x3: u64 | null = ofWidth(x);
    if (x3 === null) return null;
    const x4: u32 | null = oneHalf(x3);
    if (x4 === null) return null;
    x2 = x4;
  } else if (isText(kind, "movn")) {
    const x3: u64 | null = ofWidth(~x);
    if (x3 === null) return null;
    const x4: u32 | null = oneHalf(x3);
    if (x4 === null) return null;
    x2 = x4;
  } else if (isText(kind, "lsl")) {
    const x3: u32 | null = within(x, logOfWidth);
    if (x3 === null) return null;
    x2 = ((((0 - x3) & (width - 1)) << 16) | ((width - 1 - x3) << 10)) >>> 0;
  } else if (isText(kind, "lsr")) {
    const x3: u32 | null = within(x, logOfWidth);
    if (x3 === null) return null;
    x2 = ((x3 << 16) | ((width - 1) << 10)) >>> 0;
  } else if (isText(kind, "ins") || isText(kind, "ext")) {
    const x3: u32 | null = within(x, logOfWidth);
    if (x3 === null) return null;
    const x4: i64 | null = attemptNumber(attempt);
    if (x4 === null) return null;
    const x5: i64 | null = checkedSubI64(x4, 1n);
    if (x5 === null) return null;
    const x6: u32 | null = within(x5, logOfWidth);
    if (x6 === null) return null;
    if (x3 + x6 >= width) return null;
    if (isText(kind, "ins")) {
      x2 = ((((0 - x3) & (width - 1)) << 16) | (x6 << 10)) >>> 0;
    } else {
      x2 = ((x3 << 16) | ((x3 + x6) << 10)) >>> 0;
    }
  } else if (isText(kind, "bit")) {
    const x3: u32 | null = within(x, 5 + bitOf(attempt.isLastWide));
    if (x3 === null) return null;
    x2 = (((x3 >>> 5) << 31) | ((x3 & 31) << 19)) >>> 0;
  } else if (isText(kind, "tag")) {
    const x3: i64 | null = scaled(x, 4);
    if (x3 === null) return null;
    const x4: u32 | null = within(x3, 6);
    if (x4 === null) return null;
    x2 = (x4 << 16) >>> 0;
  } else if (isText(kind, "fix") && x >= 1n && x <= i64(width)) {
    x2 = (64 - int(x & 0xffffffffn)) << 10;
  } else if (isText(kind, "shl") && x >= 0n && x < bitsOfElement) {
    x2 = (int((bitsOfElement + x) & 0xffffffffn) << 16) >>> 0;
  } else if (isText(kind, "shr") && x >= 1n && x <= bitsOfElement) {
    x2 = (int((2n * bitsOfElement - x) & 0xffffffffn) << 16) >>> 0;
  } else if ((isText(kind, "rot11") || isText(kind, "rot13")) && x % 90n === 0n) {
    const x3: u32 | null = within(x / 90n, 2);
    if (x3 === null) return null;
    const x4: u32 | null = decimal(kind.subarray(3));
    if (x4 === null) return null;
    x2 = (x3 << x4) >>> 0;
  } else if (isText(kind, "rot12") && (x === 90n || x === 270n)) {
    x2 = ((0 + Math.trunc(int(x & 0xffffffffn) / 180)) << 12) >>> 0;
  } else if (isText(kind, "m8") || isText(kind, "m64")) {
    let it: u32;
    if (isText(kind, "m8")) {
      const x3: u32 | null = within(x, 8);
      const x4: u32 | null = x3 !== null ? x3 : withinSigned(x, 8);
      if (x4 === null) return null;
      it = x4;
    } else {
      const all = bytesOf64(wrapU64(x));
      let found: boolean = true;
      for (let i = 8 - 1; i >= 0; i--) {
        const byte = all[i];
        if (!(byte === 0 || byte === 255)) {
          found = false;
          break;
        }
      }
      let x3: u32 | null;
      if (found) {
        let sum: i64 = 0n;
        for (let item = 0; item < 8; item++) {
          sum = sum | wrapI64(((x >> i64(0 + item * 8)) & 1n) << i64(item));
        }
        x3 = int(sum & 0xffffffffn);
      } else {
        x3 = null;
      }
      if (x3 === null) return null;
      it = x3;
    }
    x2 = (((it >>> 5) << 16) | ((it & 31) << 5)) >>> 0;
  } else {
    const t = new AsmText(kind);
    const isSigned = asmTextEat(t, ch("s"));
    const x3: u32 | null = decimal(asmTextTakeWhile(t, (c: u8): boolean => c !== ch(":")));
    if (x3 === null) return null;
    if (!(1 <= t.rest.length)) return null;
    const bits = decimal(t.rest.subarray(1)) ?? logOfWidth;
    let x4: u32;
    if (isSigned) {
      const x5: u32 | null = withinSigned(x, bits);
      if (x5 === null) return null;
      x4 = x5;
    } else {
      const x5: u32 | null = within(x, bits);
      if (x5 === null) return null;
      x4 = x5;
    }
    x2 = (x4 << x3) >>> 0;
  }
  attempt.bits = (attempt.bits | x2) >>> 0;
  return true;
}

export function attemptShift(attempt: Attempt, word: Bytes): true | null {
  const shift: Shift | null = attemptOptionalShift(attempt);
  const x = shift ?? new Shift(LSL, null);
  const kind = x.kind;
  const amount: u32 | null = x.amount;
  const amount2 = amount ?? 0;
  const width = attemptWidth(attempt);
  let x2: u32;
  if ((isText(word, "sh") || isText(word, "sr")) && kind < ARM64_ROR + bitOf(isText(word, "sr")) && amount2 < width) {
    x2 = ((kind << 22) | (amount2 << 10)) >>> 0;
  } else if (isText(word, "ex") && amount2 <= 4) {
    let option: u32;
    if (kind === LSL) {
      option = 2 + bitOf(attempt.isLastWide);
    } else {
      if (!(kind >= UXTB)) return null;
      option = kind - UXTB;
    }
    if (attempt.isLastWide !== (width === 64 && (option & 3) === 3)) return null;
    x2 = ((option << 13) | (amount2 << 10)) >>> 0;
  } else if (isText(word, "l16") && kind === LSL && amount2 % 16 === 0 && amount2 < width) {
    x2 = ((0 + Math.trunc(amount2 / 16)) << 21) >>> 0;
  } else {
    done4: {
      if (isText(word, "l8")) {
        let holds = kind === LSL && amount2 % 8 === 0;
        if (holds) {
          const x3: u8 | null = attempt.element;
          if (x3 === null) return null;
          holds = amount2 < (8 << x3) >>> 0;
        }
        if (holds) {
          x2 = ((0 + Math.trunc(amount2 / 8)) << 13) >>> 0;
          break done4;
        }
      }
      if (isText(word, "msl") && kind === MSL && (amount2 === 8 || amount2 === 16)) {
        x2 = ((0 + Math.trunc(amount2 / 16)) << 12) >>> 0;
      } else {
        return null;
      }
    }
  }
  attempt.bits = (attempt.bits | x2) >>> 0;
  return true;
}
