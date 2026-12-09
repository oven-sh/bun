// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf, ch, ctz64, i64, int, load32, store32, u64, wrapU64 } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { endsWithText, isSame, isText, kept, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { fourBytes, indexOfChar, stripPrefix, stripPrefixBytes, stripSuffix, twoBytes } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { positionFrom, retain } from "../rust/lists.ts";
import { VECTOR0 } from "./constants-4.ts";
import { Arm64Form, Arm64State, ArrangementKind, AsmArm64OperandKind, AsmText, AsmValue, Attempt, copyAsmArm64Operand } from "./records.ts";
import type { Arrangement, AsmArm64Operand } from "./records.ts";
import { General } from "./records-3.ts";
import { RelocationKind } from "./records-5.ts";
import { Shift } from "./records-6.ts";
import { ThrownString, Vectors } from "./records-8.ts";
import {
  BYTES_24,
  BYTES_B,
  BYTES_BC_2E,
  BYTES_BC_2E_CC,
  BYTES_B_2E,
  BYTES_B_2E_CC,
  BYTES_CC,
  BYTES_CS,
  BYTES_EQ,
  BYTES_GE,
  BYTES_H,
  BYTES_HI,
  BYTES_LS,
  BYTES_LT,
  BYTES_MI,
  BYTES_NE,
} from "./literals.ts";
import { BYTES_PL, BYTES_V, BYTES_X } from "./literals-2.ts";
import { ASM_ARM64_TABLE, PREFETCH_TABLE, PREFETCH_TABLE_2, PREFETCH_TABLE_3, SYSTEM_REGISTER_TABLE } from "./tables.ts";
import { CONDITION_ALL, KIND_OF_SHIFT_ALL } from "./tables-2.ts";
import { asmTextEat, asmTextIsOver, asmTextTake, asmTextTakeWhile } from "./asm-text.ts";
import { asmValueKnown, parseNumber } from "./asm-expr.ts";
import { asmAsmEntriesOf, formsDefaultArm64Form } from "./asm.ts";

export function arm64StateDefault(): Arm64State {
  return new Arm64State([], formsDefaultArm64Form());
}

export function arm64StateForgetAlias(arm64State: Arm64State, name: Bytes): void {
  retain(arm64State.aliases, (it: [Buf, Buf]): boolean => !isSame(it[0].bytes(), name));
}

export function arm64StateForgetAliases(arm64State: Arm64State): void {
  arm64State.aliases.length = 0;
}

export function arm64StateHasAliases(arm64State: Arm64State): boolean {
  return arm64State.aliases.length !== 0;
}

export function arm64Words(text: Bytes): Gc<Bytes[]> {
  const t = new AsmText(text);
  const next = (): Bytes | null => (!asmTextIsOver(t) ? asmTextTakeWhile(t, (c: u8): boolean => c !== ch(" ")) : null);
  const all: Gc<Bytes[]> = [];
  for (;;) {
    const item = next();
    if (item === null) break;
    all.push(item);
  }
  return all;
}

export function asmArm64Arm64Condition(name: Bytes): u32 | null {
  const name2 =
    isText(name, "hs") || isText(name, "nlast")
      ? BYTES_CS
      : isText(name, "lo") || isText(name, "ul") || isText(name, "last")
        ? BYTES_CC
        : isText(name, "none")
          ? BYTES_EQ
          : isText(name, "any")
            ? BYTES_NE
            : isText(name, "first")
              ? BYTES_MI
              : isText(name, "nfrst")
                ? BYTES_PL
                : isText(name, "pmore")
                  ? BYTES_HI
                  : isText(name, "plast")
                    ? BYTES_LS
                    : isText(name, "tcont")
                      ? BYTES_GE
                      : isText(name, "tstop")
                        ? BYTES_LT
                        : name;
  const count = Math.trunc(32 / 2);
  const all: Gc<Bytes[]> = [];
  for (let i = 0; i < count; i++) {
    all.push(kept(CONDITION_ALL.subarray(i * 2, i * 2 + 2)));
  }
  const x: usize | null = positionFrom(0, all.length, i => isSame(all[i], name2));
  return x !== null ? x >>> 0 : null;
}

export function readEntries(name: Bytes, isKept: (a: Bytes) => boolean, into: Arm64Form[]): void {
  const all = asmAsmEntriesOf(ASM_ARM64_TABLE, name);
  for (const item of all) {
    if (!isKept(item[0])) continue;
    const operands = item[0];
    const entry = item[1];
    const x: Wide | null = parseNumber(concat(entry, BYTES_H).bytes());
    into.push(
      new Arm64Form(
        operands,
        int((x !== null ? x : new Wide(0n, 0n)).low & 0xffffffffn),
        endsWithText(operands, " 2") ? false : null,
        null,
      ),
    );
  }
}

export function arm64ReadForms(name: Bytes, into: Arm64Form[]): void {
  const first = into.length;
  readEntries(name, (given: Bytes): boolean => true, into);
  const lower2: Bytes | null = stripSuffix(name, "2");
  if (lower2 !== null) {
    const first2 = into.length;
    readEntries(lower2, (it: Bytes): boolean => endsWithText(it, " 2"), into);
    for (let i = first2; i < into.length; i++) {
      const it = into[i];
      it.isUpper = true;
    }
  }
  if (into.length !== first) return;
  const branches: [[Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes]] = [
    [BYTES_B_2E, BYTES_B_2E_CC],
    [BYTES_BC_2E, BYTES_BC_2E_CC],
    [BYTES_B, BYTES_B_2E_CC],
  ];
  let found: [Bytes, u32] | null = null;
  for (const item of [branches[0], branches[1], branches[2]] as const) {
    const f = (given: [Bytes, Bytes]): [Bytes, u32] | null => {
      const start = given[0];
      const entry = given[1];
      const x: Bytes | null = stripPrefixBytes(name, start);
      if (x === null) return null;
      const x2: u32 | null = asmArm64Arm64Condition(x);
      if (x2 === null) return null;
      return [entry, x2];
    };
    const x: [Bytes, u32] | null = f(item);
    if (x !== null) {
      found = x;
      break;
    }
  }
  if (found !== null) {
    const entry = found[0];
    const condition = found[1];
    readEntries(entry, (given: Bytes): boolean => true, into);
    into[first].bits = ((into[first].bits & 0xfffffff0) | condition) >>> 0;
    return;
  }
  let name2: Bytes;
  let size: u32 | null;
  if (name.length >= 1 && name[name.length - 1] === ch("b")) {
    const rest: Bytes = name.subarray(0, name.length - 1);
    name2 = rest;
    size = 0;
  } else if (name.length >= 1 && name[name.length - 1] === ch("h")) {
    const rest: Bytes = name.subarray(0, name.length - 1);
    name2 = rest;
    size = 1;
  } else {
    name2 = name;
    size = null;
  }
  let name3: Bytes;
  let acquires: u32;
  let releases: u32;
  if (name2.length >= 2 && name2[name2.length - 2] === ch("a") && name2[name2.length - 1] === ch("l")) {
    const rest: Bytes = name2.subarray(0, name2.length - 2);
    name3 = rest;
    acquires = 1;
    releases = 1;
  } else if (name2.length >= 1 && name2[name2.length - 1] === ch("a")) {
    const rest: Bytes = name2.subarray(0, name2.length - 1);
    name3 = rest;
    acquires = 1;
    releases = 0;
  } else if (name2.length >= 1 && name2[name2.length - 1] === ch("l")) {
    const rest: Bytes = name2.subarray(0, name2.length - 1);
    name3 = rest;
    acquires = 0;
    releases = 1;
  } else {
    name3 = name2;
    acquires = 0;
    releases = 0;
  }
  readEntries(name3, (it: Bytes): boolean => endsWithText(it, " A"), into);
  for (let i = first; i < into.length; i++) {
    const it = into[i];
    const x2 = startsWithText(name3, "cas");
    it.bits = (it.bits | (x2 ? ((acquires << 22) | (releases << 15)) >>> 0 : ((acquires << 23) | (releases << 22)) >>> 0)) >>> 0;
    if (size !== null) {
      it.bits = ((it.bits & 0x3fffffff) | (size << 30)) >>> 0;
      it.isWide = false;
    }
  }
}

export function logOf(letter: u8): u8 | null {
  const all = "bhsdq";
  const x: usize | null = positionFrom(0, 5, i => all.charCodeAt(i) === letter);
  return x !== null ? x & 255 : null;
}

export function decimal(digits: Bytes): u32 | null {
  const isPlain =
    (digits.length === 1 && digits[0] >= ch("0") && digits[0] <= ch("9")) ||
    (digits.length === 2 && digits[0] >= ch("1") && digits[0] <= ch("9") && digits[1] >= ch("0") && digits[1] <= ch("9"));
  let x: u32 | null;
  if (isPlain) {
    let sum: u32 = 0;
    for (const item of digits) {
      sum = sum * 10 + (item - ch("0"));
    }
    x = sum;
  } else {
    x = null;
  }
  return x;
}

export function arrangement(name: Bytes): Arrangement | null {
  if (!(name.length > 0)) return null;
  const count = name.subarray(0, name.length - 1);
  const letter = name[name.length - 1];
  const count2 = count;
  let count3: u32;
  if (count2.length === 0) {
    count3 = 0;
  } else {
    const x: u32 | null = decimal(count2);
    if (x === null) return null;
    count3 = x;
  }
  const x: u8 | null = logOf(letter);
  if (x === null) return null;
  return { kind: ArrangementKind.Of, first: count3 & 255, second: x };
}

export function asmArm64Arm64Register(name: Bytes): AsmArm64Operand | null {
  const general = (number: u32, isWide: boolean, isStackPointer: boolean): AsmArm64Operand | null => ({
    kind: AsmArm64OperandKind.General,
    value: new General(number, isWide, isStackPointer),
  });
  if (isText(name, "sp") || isText(name, "wsp")) return general(31, isText(name, "sp"), true);
  if (isText(name, "xzr") || isText(name, "wzr")) return general(31, isText(name, "xzr"), false);
  if (isText(name, "fp")) return general(29, true, false);
  if (isText(name, "lr")) return general(30, true, false);
  if (isText(name, "ip0") || isText(name, "ip1")) return general(16 + bitOf(isText(name, "ip1")), true, false);
  if (name.length >= 1 && (name[0] === ch("x") || name[0] === ch("w"))) {
    const kind = name[0];
    const digits: Bytes = name.subarray(1);
    const x: u32 | null = decimal(digits);
    if (!(x !== null && x < 31)) return null;
    return general(x, kind === ch("x"), false);
  }
  if (name.length >= 1 && name[0] === ch("v")) {
    const rest: Bytes = name.subarray(1);
    const dot: usize | null = indexOfChar(rest, ch("."));
    const x: u32 | null = decimal(rest.subarray(0, dot ?? rest.length));
    if (!(x !== null && x < 32)) return null;
    const x2: Arrangement | null = dot !== null ? arrangement(rest.subarray(dot + 1)) : { kind: ArrangementKind.Implied };
    if (x2 === null) return null;
    return { kind: AsmArm64OperandKind.Vectors, value: new Vectors(x, 1, false, x2, null) };
  }
  if (name.length >= 1) {
    const letter = name[0];
    const digits: Bytes = name.subarray(1);
    const x: u32 | null = decimal(digits);
    if (!(x !== null && x < 32)) return null;
    const x2: u8 | null = logOf(letter);
    if (x2 === null) return null;
    return { kind: AsmArm64OperandKind.Scalar, number: x, log: x2 };
  }
  return null;
}

export function arm64NumberOfRegister(name: Bytes): u8 | null {
  let name2: Buf;
  if (name.length >= 1 && name[0] === ch("r")) {
    const digits: Bytes = name.subarray(1);
    name2 = concat(BYTES_X, digits);
  } else if (name.length >= 1 && name[0] === ch("z")) {
    const digits: Bytes = name.subarray(1);
    name2 = concat(BYTES_V, digits);
  } else {
    name2 = Buf.of(name);
  }
  const x2: AsmArm64Operand | null = asmArm64Arm64Register(name2.bytes());
  if (x2 === null) return null;
  let x: u8;
  done: {
    if (x2.kind === AsmArm64OperandKind.General) {
      const it = x2.value;
      if (it.number !== 31 || it.isStackPointer) {
        x = it.number & 255;
        break done;
      }
    }
    if (x2.kind === AsmArm64OperandKind.Scalar || x2.kind === AsmArm64OperandKind.Vectors) {
      const number =
        x2.kind === AsmArm64OperandKind.Scalar ? x2.number : x2.kind === AsmArm64OperandKind.Vectors ? x2.value.first : unreachable();
      x = VECTOR0 + (number & 255);
    } else {
      return null;
    }
  }
  return x;
}

export function kindOfShift(name: Bytes): u32 | null {
  const x: usize | null = positionFrom(0, 16, i => isSame(KIND_OF_SHIFT_ALL[i], name));
  return x !== null ? x >>> 0 : null;
}

export function prefetch(name: Bytes): i64 | null {
  if (!(name.length >= 7 && name[0] === ch("p"))) return null;
  const a = name[1];
  const b = name[2];
  const c = name[name.length - 4];
  const d = name[name.length - 3];
  const e = name[name.length - 2];
  const f = name[name.length - 1];
  const level: Bytes = name.subarray(3, name.length - 4);
  const find = (among: Bytes[], it: Bytes): usize | null => positionFrom(0, among.length, i => isSame(among[i], it));
  const x: usize | null = find(PREFETCH_TABLE, twoBytes(a, b));
  if (x === null) return null;
  const x2: usize | null = find(PREFETCH_TABLE_2, level);
  if (x2 === null) return null;
  const x4 = int(u64(x * 8) | u64(x2 * 2));
  const x3: usize | null = find(PREFETCH_TABLE_3, fourBytes(c, d, e, f));
  if (x3 === null) return null;
  return i64(int(u64(x4) | u64(x3)));
}

export function systemRegister(name: Bytes): u32 | null {
  const all = asmAsmEntriesOf(ASM_ARM64_TABLE, concat(BYTES_24, name).bytes());
  if (0 < all.length) {
    const entry = all[0][1];
    const x: Wide | null = parseNumber(concat(entry, BYTES_H).bytes());
    return x !== null ? int(x.low & 0xffffffffn) : null;
  }
  const x: Bytes | null = stripPrefix(name, "s");
  if (x === null) return null;
  const t = new AsmText(x);
  let all2: u32 = 0;
  for (const bits of SYSTEM_REGISTER_TABLE) {
    asmTextEat(t, ch("c"));
    const x3 = (all2 << bits) >>> 0;
    const x2: u32 | null = decimal(asmTextTakeWhile(t, (c: u8): boolean => c !== ch("_")));
    if (x2 === null) return null;
    all2 = (x3 | x2) >>> 0;
    asmTextTake(t, 1);
  }
  return all2 & 0x7fff;
}

/** What eight bits can hold. */
export function smallFloat(value: raw64): u32 | null {
  const bits: u64 = bitsOf(value);
  const exponent = int((bits >> 52n) & 0x7ffn) - 0x3ff;
  return wrapU64(bits << 16n) === 0n && exponent >= -3 && exponent <= 4
    ? ((int(bits >> 63n) << 7) | (((exponent + 3) ^ 4) << 4) | (int(bits >> 48n) & 15)) >>> 0
    : null;
}

export function within(number: i64, bits: u32): u32 | null {
  return number >> i64(bits) === 0n ? int(number & 0xffffffffn) : null;
}

export function withinSigned(number: i64, bits: u32): u32 | null {
  return number >> i64(bits - 1) === number >> 63n ? (int(number & 0xffffffffn) & (((1 << bits) >>> 0) - 1)) >>> 0 : null;
}

export function scaled(number: i64, log: u32): i64 | null {
  return ctz64(wrapU64(number)) >= log ? number >> i64(log) : null;
}

export function aim(code: Bytes, kind: RelocationKind, distance: i64): void {
  const words: i64 | null = scaled(distance, 2);
  let bits: u32 | null;
  switch (kind) {
    case RelocationKind.Branch26: {
      bits = words !== null ? withinSigned(words, 26) : null;
      break;
    }
    case RelocationKind.Branch19: {
      let x: u32 | null;
      if (words !== null) {
        const f = (it: i64): u32 | null => {
          const x2: u32 | null = withinSigned(it, 19);
          if (x2 === null) return null;
          return (x2 << 5) >>> 0;
        };
        x = f(words);
      } else {
        x = null;
      }
      bits = x;
      break;
    }
    case RelocationKind.Branch14: {
      let x: u32 | null;
      if (words !== null) {
        const f = (it: i64): u32 | null => {
          const x2: u32 | null = withinSigned(it, 14);
          if (x2 === null) return null;
          return (x2 << 5) >>> 0;
        };
        x = f(words);
      } else {
        x = null;
      }
      bits = x;
      break;
    }
    default: {
      const x: u32 | null = withinSigned(distance, 21);
      bits = x !== null ? (((x & 3) << 29) | ((x >>> 2) << 5)) >>> 0 : null;
    }
  }
  if (!(code.length >= 4)) throw new ThrownString("this holds nothing but zeros");
  const word: Bytes = code.subarray(0, 4);
  if (bits === null) throw new ThrownString("the target is out of reach");
  store32(word, 0, (load32(word, 0) | bits) >>> 0);
}

export function arm64Agree(known: Ref<boolean | null>, value: boolean): true | null {
  if (known.value === null) known.value = value;
  return known.value! === value ? true : null;
}

export function arm64AgreeU8(known: Ref<u8 | null>, value: u8): true | null {
  if (known.value === null) known.value = value;
  return known.value! === value ? true : null;
}

export function attemptNext(attempt: Attempt): AsmArm64Operand | null {
  const at = attempt.taken;
  if (!(at < attempt.operands.length)) return null;
  const first = copyAsmArm64Operand(attempt.operands[at]);
  attempt.taken++;
  return copyAsmArm64Operand(first);
}

export function attemptHasMore(attempt: Attempt): boolean {
  return attempt.taken < attempt.operands.length;
}

export function attemptValue(attempt: Attempt): AsmValue | null {
  const x: AsmArm64Operand | null = attemptNext(attempt);
  if (x === null) return null;
  if (x.kind === AsmArm64OperandKind.Value) {
    const value = x.value;
    return value;
  }
  return null;
}

export function attemptKnown(attempt: Attempt, value: AsmValue): i64 | null {
  attempt.isLate ||= asmValueKnown(value) === null;
  return asmValueKnown(value);
}

export function attemptNumber(attempt: Attempt): i64 | null {
  const x: AsmValue | null = attemptValue(attempt);
  if (x === null) return null;
  return attemptKnown(attempt, x);
}

export function attemptOptionalShift(attempt: Attempt): Shift | null {
  const at = attempt.taken;
  if (!(at < attempt.operands.length)) return null;
  const x = attempt.operands[at];
  if (!(x.kind === AsmArm64OperandKind.Shift)) return null;
  const it = x.value;
  attemptNext(attempt);
  return it;
}

export function attemptWidth(attempt: Attempt): u32 {
  return 32 << bitOf(attempt.isWide === true);
}

export function attemptSetElement(attempt: Attempt, log: u8): true | null {
  const lent = new Ref<u8 | null>(attempt.element);
  const result = arm64AgreeU8(lent, log);
  attempt.element = lent.value;
  if (result === null) return null;
  if (!(attempt.sizes.length > 0)) return null;
  const letters = attempt.sizes.subarray(1);
  const rule = attempt.sizes[0];
  const letters2 = letters;
  const all = "bhsdq";
  if (!(log < 5)) return null;
  const x: usize | null = indexOfChar(letters2, all.charCodeAt(log));
  if (x === null) return null;
  let x2: u32;
  switch (rule) {
    case ch("~"): {
      x2 = log << 22;
      break;
    }
    case ch("^"): {
      x2 = (log & 1) << 22;
      break;
    }
    case ch("+"): {
      x2 = (log - 1) << 22;
      break;
    }
    case ch("<"): {
      x2 = log << 10;
      break;
    }
    case ch("5"): {
      x2 = (1 << (16 + log)) >>> 0;
      break;
    }
    case ch("8"): {
      x2 = (1 << (19 + log)) >>> 0;
      break;
    }
    case ch("@"): {
      x2 = (((log & 3) << 30) | ((log >> 2) << 23)) >>> 0;
      break;
    }
    case ch("%"): {
      x2 = ((log - 2) << 30) >>> 0;
      break;
    }
    default: {
      x2 = 0;
    }
  }
  attempt.bits = (attempt.bits | x2) >>> 0;
  return true;
}

export function attemptPut(attempt: Attempt, number: u32, places: Bytes): true | null {
  for (const place of places) {
    matched: {
      switch (place) {
        case ch("d"): {
          attempt.bits = (attempt.bits | number) >>> 0;
          break matched;
        }
        case ch("n"): {
          attempt.bits = (attempt.bits | (number << 5)) >>> 0;
          break matched;
        }
        case ch("a"): {
          attempt.bits = (attempt.bits | (number << 10)) >>> 0;
          break matched;
        }
        case ch("m"): {
          attempt.bits = (attempt.bits | (number << 16)) >>> 0;
          break matched;
        }
        case ch("+"): {
          if (number !== Math.min(attempt.lastRegister + 1, 31) || (attempt.lastRegister & 1) > 0 + Math.trunc(number / 31)) return null;
          break;
        }
      }
    }
  }
  attempt.lastRegister = number;
  return true;
}

export function attemptGeneral(attempt: Attempt, kind: u8, places: Bytes): true | null {
  const x: AsmArm64Operand | null = attemptNext(attempt);
  if (x === null) return null;
  if (!(x.kind === AsmArm64OperandKind.General)) return null;
  const it = x.value;
  if (it.number === 31 && it.isStackPointer !== (kind === 83 || kind === 89)) return null;
  if (kind === ch("R") || kind === ch("S")) {
    const lent = new Ref<boolean | null>(attempt.isWide);
    const result = arm64Agree(lent, it.isWide);
    attempt.isWide = lent.value;
    if (result === null) return null;
    attempt.bits = (attempt.bits | (attempt.bitsForWidth * bitOf(it.isWide))) >>> 0;
  } else if (kind !== ch("Z")) {
    if (it.isWide !== (kind !== ch("W"))) return null;
  }
  attempt.isLastWide = it.isWide;
  return attemptPut(attempt, it.number, places);
}

export function attemptScalar(attempt: Attempt, kind: u8, places: Bytes): true | null {
  const x: AsmArm64Operand | null = attemptNext(attempt);
  if (x === null) return null;
  if (!(x.kind === AsmArm64OperandKind.Scalar)) return null;
  const number = x.number;
  const log = x.log;
  matched: {
    switch (kind) {
      case ch("E"): {
        const x2: true | null = attemptSetElement(attempt, log);
        if (x2 === null) return null;
        break matched;
      }
      case ch("D"): {
        if (!(log >= 1)) return null;
        const x2: true | null = attemptSetElement(attempt, log - 1);
        if (x2 === null) return null;
        break matched;
      }
      case ch("F"): {
        const lent = new Ref<u8 | null>(attempt.element);
        const result = arm64AgreeU8(lent, log);
        attempt.element = lent.value;
        if (result === null) return null;
        if (!(log >= 1)) return null;
        const all: u32[] = [3, 0, 1];
        const at = log - 1;
        if (!(at < 3)) return null;
        attempt.bits = (attempt.bits | (all[at] << 22)) >>> 0;
        break matched;
      }
    }
    const x2: u8 | null = logOf(kind);
    if (x2 === null) return null;
    if (x2 !== log) return null;
  }
  return attemptPut(attempt, number, places);
}
