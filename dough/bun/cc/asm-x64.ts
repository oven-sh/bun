// Made by tools/from-rust/cc.sh.
import { bitOf, ch } from "dough";
import { NOTHING, isAsciiAlphanumeric, isAsciiUpper, isSame, isText, kept, lower } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { memmem, stripPrefix, stripPrefixBytes, stripSuffixBytes, twoBytes, zeros } from "../rust/buf.ts";
import { positionFrom, with5 } from "../rust/lists.ts";
import { toDigit } from "../rust/integers.ts";
import { MASK0, MMX0 } from "./constants-3.ts";
import { VECTOR0, X87_0 } from "./constants-4.ts";
import { AsmText } from "./records.ts";
import { Class, Encoding, Entries } from "./records-2.ts";
import { Memory } from "./records-4.ts";
import { Register } from "./records-5.ts";
import { X64Form, X64Instruction, X64State } from "./records-8.ts";
import { BYTES_132, BYTES_213, BYTES_231, BYTES_CC, BYTES_CMOV, BYTES_CMP, BYTES_J, BYTES_N8 } from "./literals.ts";
import {
  BYTES_P8,
  BYTES_PCLMUL,
  BYTES_PCLMULQDQ,
  BYTES_Q0,
  BYTES_SET,
  BYTES_VCMP,
  BYTES_VPCMP,
  BYTES_VPCOM,
  BYTES_XADD,
} from "./literals-2.ts";
import { ASM_X64_TABLE, PREFIX_FOR_TABLE } from "./tables.ts";
import { CONDITIONS, FLOATS, INTEGERS, OF_FLOATS, OF_INTEGERS, OF_INTEGERS_IN_XOP, REGISTER_OLD } from "./tables-2.ts";
import { asmTextAt, asmTextEat, asmTextIsOver, asmTextTake, asmTextTakeWhile } from "./asm-text.ts";
import { asmValueDefault } from "./asm-expr.ts";
import { entriesEach, formsDefault } from "./asm.ts";

export function x64StateDefault(): X64State {
  return new X64State(false, formsDefault(), null);
}

export function memoryDefault(): Memory {
  return new Memory(0, null, null, 0, asmValueDefault(), 0, null, false);
}

export function x64InstructionDefault(): X64Instruction {
  return new X64Instruction([], 0, false, null, null, false, false, 0, null);
}

export function x64FormDefault(): X64Form {
  return new X64Form([zeros(2), zeros(2), zeros(2), zeros(2), zeros(2)], 0, 0, Encoding.Legacy, zeros(2), false, 0, 0, 0, null, null, 0, 0);
}

export function numberOf(name: Bytes, among: Gc<Bytes[]>[]): u8 | null {
  const x: usize | null = positionFrom(0, among.length, i => among[i].some(other => isSame(other, name)));
  return x !== null ? x & 255 : null;
}

export function readEntry(given: [Bytes, Bytes], isForVex: boolean, into: X64Form[]): void {
  const head = given[0];
  const entry = given[1];
  const form = x64FormDefault();
  const head2 = new AsmText(head);
  while (!asmTextIsOver(head2)) {
    const x = asmTextTakeWhile(head2, (c: u8): boolean => c !== ch(" "));
    if (x.length === 1) {
      const sizes = x[0];
      form.sizes = sizes;
    } else if (x.length === 2 && x[0] === ch("L") && (x[1] === ch("1") || x[1] === ch("2"))) {
      const length = x[1];
      form.length = length - ch("0");
    } else if (x.length >= 2) {
      const place = x[0];
      const size = x[1];
      const element: Bytes = x.subarray(2);
      const at = form.count;
      form.operands = with5(form.operands, at, twoBytes(place, size));
      form.count++;
      form.scale = element.length > 0 ? element[0] - ch("0") : form.scale;
      if (
        isAsciiUpper(place) &&
        place !== ch("I") &&
        (size === 115 || size === 117 || size === 118 || size === 121) &&
        place !== ch("K") &&
        place !== ch("T")
      )
        form.sizes = size;
    }
  }
  const entry2 = new AsmText(entry);
  const byte = (t: AsmText): u8 | null => {
    const digit = (c: u8): u8 | null => {
      const x: u32 | null = toDigit(c, 16);
      return x !== null ? x & 255 : null;
    };
    const x: u8 | null = digit(asmTextAt(t.copy(), 0));
    if (x === null) return null;
    const x3 = (x << 4) & 255;
    const x2: u8 | null = digit(asmTextAt(t.copy(), 1));
    if (x2 === null) return null;
    const value = x3 | x2;
    asmTextTake(t, 2);
    return value;
  };
  let prefixes: usize = 0;
  for (;;) {
    const hasMore = isAsciiAlphanumeric(asmTextAt(entry2, 2));
    if (asmTextEat(entry2, ch("m"))) form.map = (toDigit(asmTextTake(entry2, 1)[0], 16) ?? 0) & 255;
    const prefix = byte(entry2) ?? 0;
    matched: {
      switch (prefix) {
        case 102:
        case 103:
        case 155:
        case 242:
        case 243: {
          if (hasMore && form.map === 0) {
            form.prefixes[prefixes] = prefix;
            prefixes++;
            break matched;
          }
          break;
        }
        case 72: {
          if (form.map === 0) {
            form.isWide = true;
            break matched;
          }
          break;
        }
        case 15: {
          if (form.map === 0) {
            form.map = 1;
            break matched;
          }
          break;
        }
        case 56: {
          if (form.map === 1 && hasMore) {
            form.map = 2;
            break matched;
          }
          break;
        }
        case 58: {
          if (form.map === 1 && hasMore) {
            form.map = 3;
            break matched;
          }
          break;
        }
      }
      form.opcode = prefix;
      break;
    }
  }
  form.tail = byte(entry2);
  if (asmTextEat(entry2, ch("/"))) form.digit = asmTextTake(entry2, 1)[0] - ch("0");
  if (!asmTextEat(entry2, ch(","))) {
    if (!isForVex) into.push(form.copy());
    return;
  }
  const x = entry2.rest;
  const hasSse = (x.length >= 1 && x[0] === ch("s")) || (x.length >= 2 && x[0] === ch("m") && x[1] === ch("s"));
  if (entry2.rest.length > 0 && entry2.rest[entry2.rest.length - 1] === ch("h")) {
    form.element = 2;
  } else if (entry2.rest.length > 0 && entry2.rest[entry2.rest.length - 1] >= ch("1") && entry2.rest[entry2.rest.length - 1] <= ch("8")) {
    const digit = entry2.rest[entry2.rest.length - 1];
    form.scale = digit - ch("0");
  }
  for (const kind of entry2.rest) {
    const it = form.copy();
    const x2 = lower(kind);
    matched: {
      switch (x2) {
        case ch("m"):
        case ch("s"): {
          if (!isForVex) {
            const all: Bytes[] = [
              kept(form.operands[0]),
              kept(form.operands[1]),
              kept(form.operands[2]),
              kept(form.operands[3]),
              kept(form.operands[4]),
            ];
            const x3: [[Bytes, Bytes, Bytes, Bytes, Bytes], u8] = [[zeros(2), zeros(2), zeros(2), zeros(2), zeros(2)], 0];
            const x4 = x3[0];
            const lhs: [Bytes, Bytes, Bytes, Bytes, Bytes] = [kept(x4[0]), kept(x4[1]), kept(x4[2]), kept(x4[3]), kept(x4[4])];
            const lhs2 = x3[1];
            it.operands = [kept(lhs[0]), kept(lhs[1]), kept(lhs[2]), kept(lhs[3]), kept(lhs[4])];
            it.count = lhs2;
            for (const item of all) {
              if (item[0] === ch("H")) continue;
              if (item[0] === 0) break;
              const place = item[0];
              const size = item[1];
              const at = it.count;
              it.operands = with5(
                it.operands,
                at,
                kind === ch("m") && place === ch("V")
                  ? kept(BYTES_P8)
                  : kind === ch("m") && place === ch("W")
                    ? kept(BYTES_Q0)
                    : kind === ch("m") && place === ch("U")
                      ? kept(BYTES_N8)
                      : twoBytes(place, size),
              );
              it.count++;
            }
            it.prefixes[0] = kind === ch("m") ? 0 : form.prefixes[0];
            it.isWide = [
              kept(form.operands[0]),
              kept(form.operands[1]),
              kept(form.operands[2]),
              kept(form.operands[3]),
              kept(form.operands[4]),
            ].some(other => isText(other, "E8"));
            break matched;
          }
          break;
        }
        case ch("v"):
        case ch("x"):
        case ch("e"): {
          if (isForVex === hasSse) {
            it.isWide = isAsciiUpper(kind);
            const x4 = kind | 32;
            it.encoding = x4 === ch("v") ? Encoding.Vex : x4 === ch("x") ? Encoding.Xop : Encoding.Evex;
            break matched;
          }
          break;
        }
      }
      continue;
    }
    into.push(it.copy());
  }
}

/** The name in the table, and the immediate that the name stands for. */
export function comparison(name: Bytes): [Buf, u8] | null {
  const families: [
    [Bytes, Gc<Bytes[]>, Gc<Gc<Bytes[]>[]>],
    [Bytes, Gc<Bytes[]>, Gc<Gc<Bytes[]>[]>],
    [Bytes, Gc<Bytes[]>, Gc<Gc<Bytes[]>[]>],
    [Bytes, Gc<Bytes[]>, Gc<Gc<Bytes[]>[]>],
  ] = [
    [BYTES_CMP, FLOATS, OF_FLOATS.slice(0, 8)],
    [BYTES_VCMP, FLOATS, OF_FLOATS],
    [BYTES_VPCMP, INTEGERS, OF_INTEGERS],
    [BYTES_VPCOM, INTEGERS, OF_INTEGERS_IN_XOP],
  ];
  const at: usize | null = memmem(name, BYTES_PCLMUL);
  if (at !== null) {
    const x = name.subarray(at + 6);
    if (
      x.length === 6 &&
      (x[0] === ch("l") || x[0] === ch("h")) &&
      x[1] === ch("q") &&
      (x[2] === ch("l") || x[2] === ch("h")) &&
      x[3] === ch("q") &&
      x[4] === ch("d") &&
      x[5] === ch("q")
    ) {
      const a = x[0];
      const b = x[2];
      const halves = bitOf(a === ch("h")) | (bitOf(b === ch("h")) << 4);
      return [concat(name.subarray(0, at), BYTES_PCLMULQDQ), halves];
    }
  }
  const all: [Bytes, Gc<Bytes[]>, Gc<Gc<Bytes[]>[]>][] = [families[0], families[1], families[2], families[3]];
  let found: [Buf, u8] | null = null;
  for (const item of all) {
    const f = (given: [Bytes, Gc<Bytes[]>, Gc<Gc<Bytes[]>[]>]): [Buf, u8] | null => {
      const start = given[0];
      const ends = given[1];
      const names = given[2];
      const x: Bytes | null = stripPrefixBytes(name, start);
      if (x === null) return null;
      let found2: [Buf, u8] | null = null;
      for (const item2 of ends) {
        const f = (end: Bytes): [Buf, u8] | null => {
          const x2: Bytes | null = stripSuffixBytes(x, end);
          if (x2 === null) return null;
          const x3: u8 | null = numberOf(x2, names);
          if (x3 === null) return null;
          return [concat(start, end), x3];
        };
        const x2: [Buf, u8] | null = f(item2);
        if (x2 !== null) {
          found2 = x2;
          break;
        }
      }
      return found2;
    };
    const x: [Buf, u8] | null = f(item);
    if (x !== null) {
      found = x;
      break;
    }
  }
  return found;
}

export function x64ReadForms(entries: Entries, name: Bytes, into: X64Form[]): void {
  const first = into.length;
  const rest: Bytes | null = stripPrefix(name, "v");
  if (rest !== null) {
    entriesEach(entries, ASM_X64_TABLE, rest, (it: [Bytes, Bytes]): void => {
      readEntry(it, true, into);
    });
  }
  entriesEach(entries, ASM_X64_TABLE, name, (it: [Bytes, Bytes]): void => {
    readEntry(it, false, into);
  });
  if (into.length !== first) return;
  const families: [[Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes]] = [
    [BYTES_J, NOTHING],
    [BYTES_SET, NOTHING],
    [BYTES_CMOV, NOTHING],
    [BYTES_CMP, BYTES_XADD],
  ];
  let found: [Buf, u8] | null = null;
  for (const item of [families[0], families[1], families[2], families[3]] as const) {
    const f = (given: [Bytes, Bytes]): [Buf, u8] | null => {
      const start = given[0];
      const end = given[1];
      const x: Bytes | null = stripPrefixBytes(name, start);
      if (x === null) return null;
      const x2: Bytes | null = stripSuffixBytes(x, end);
      if (x2 === null) return null;
      const x3: u8 | null = numberOf(x2, CONDITIONS);
      if (x3 === null) return null;
      return [concat(start, BYTES_CC, end), x3];
    };
    const x: [Buf, u8] | null = f(item);
    if (x !== null) {
      found = x;
      break;
    }
  }
  const all2: [Bytes, u8][] = [
    [BYTES_213, 16],
    [BYTES_231, 32],
  ];
  let found2: [Buf, u8] | null = null;
  for (const item of all2) {
    const f = (given: [Bytes, u8]): [Buf, u8] | null => {
      const order = given[0];
      const more = given[1];
      const x: usize | null = memmem(name, order);
      if (x === null) return null;
      return [concat(name.subarray(0, x), BYTES_132, name.subarray(x + 3)), more];
    };
    const x: [Buf, u8] | null = f(item);
    if (x !== null) {
      found2 = x;
      break;
    }
  }
  const x: [Buf, u8] | null = found !== null ? found : found2;
  if (x !== null) {
    const name2 = x[0];
    const more = x[1];
    x64ReadForms(entries, name2.bytes(), into);
    for (let i = first; i < into.length; i++) {
      const it = into[i];
      it.opcode += more;
    }
    return;
  }
  const x2: [Buf, u8] | null = comparison(name);
  if (x2 !== null) {
    const name2 = x2[0];
    const immediate = x2[1];
    x64ReadForms(entries, name2.bytes(), into);
    for (let i = first; i < into.length; i++) {
      const it = into[i];
      it.count--;
      it.tail = immediate;
    }
    return;
  }
}

export function asmX64X64Register(name: Bytes): Register | null {
  const old = (name2: Bytes): u8 | null => {
    const x: usize | null = positionFrom(0, 8, i => isSame(REGISTER_OLD[i], name2));
    return x !== null ? x & 255 : null;
  };
  const below = (limit: u8, digits: Bytes): u8 | null => {
    if (digits.length === 1 && digits[0] >= ch("0") && digits[0] <= ch("9")) {
      const a = digits[0];
      const it = a - ch("0");
      return it < limit ? a - ch("0") : null;
    }
    if (digits.length === 2 && digits[0] >= ch("1") && digits[0] <= ch("9") && digits[1] >= ch("0") && digits[1] <= ch("9")) {
      const a = digits[0];
      const b = digits[1];
      const it = (a - ch("0")) * 10 + b - ch("0");
      return it < limit ? (a - ch("0")) * 10 + b - ch("0") : null;
    }
    return null;
  };
  let class_: Class;
  let number: u8;
  let size: u8;
  if (isText(name, "rip")) {
    class_ = Class.InstructionPointer;
    number = 5;
    size = 8;
  } else if (isText(name, "eip")) {
    class_ = Class.InstructionPointer;
    number = 5;
    size = 4;
  } else if (isText(name, "st")) {
    class_ = Class.X87;
    number = 0;
    size = 10;
  } else if (name.length >= 2 && name[0] === ch("r") && (name[1] === ch("8") || name[1] === ch("9") || name[1] === ch("1"))) {
    let digits: Bytes;
    let size2: u8;
    if (name.length >= 1 && (name[name.length - 1] === ch("b") || name[name.length - 1] === ch("l"))) {
      const digits2: Bytes = name.subarray(0, name.length - 1);
      digits = digits2;
      size2 = 1;
    } else if (name.length >= 1 && name[name.length - 1] === ch("w")) {
      const digits2: Bytes = name.subarray(0, name.length - 1);
      digits = digits2;
      size2 = 2;
    } else if (name.length >= 1 && name[name.length - 1] === ch("d")) {
      const digits2: Bytes = name.subarray(0, name.length - 1);
      digits = digits2;
      size2 = 4;
    } else {
      digits = name;
      size2 = 8;
    }
    const x: u8 | null = below(16, digits.subarray(1));
    if (!(x !== null && x >= 8)) return null;
    class_ = Class.General;
    number = x;
    size = size2;
  } else if (name.length >= 1 && name[0] === ch("r")) {
    const rest: Bytes = name.subarray(1);
    const x: u8 | null = old(rest);
    if (x === null) return null;
    class_ = Class.General;
    number = x;
    size = 8;
  } else if (isText(name, "es")) {
    class_ = Class.Segment;
    number = 0;
    size = 2;
  } else if (name.length >= 1 && name[0] === ch("e")) {
    const rest: Bytes = name.subarray(1);
    const x: u8 | null = old(rest);
    if (x === null) return null;
    class_ = Class.General;
    number = x;
    size = 4;
  } else if (name.length >= 3 && name[0] >= ch("x") && name[0] <= ch("z") && name[1] === ch("m") && name[2] === ch("m")) {
    const c = name[0];
    const digits: Bytes = name.subarray(3);
    const x: u8 | null = below(32, digits);
    if (x === null) return null;
    class_ = Class.Vector;
    number = x;
    size = (16 << (c - ch("x"))) & 255;
  } else if (name.length >= 2 && name[0] === ch("m") && name[1] === ch("m")) {
    const digits: Bytes = name.subarray(2);
    const x: u8 | null = below(8, digits);
    if (x === null) return null;
    class_ = Class.Mmx;
    number = x;
    size = 8;
  } else if (name.length >= 3 && name[0] === ch("t") && name[1] === ch("m") && name[2] === ch("m")) {
    const digits: Bytes = name.subarray(3);
    const x: u8 | null = below(8, digits);
    if (x === null) return null;
    class_ = Class.Tile;
    number = x;
    size = 0;
  } else if (name.length >= 1 && name[0] === ch("k")) {
    const digits: Bytes = name.subarray(1);
    const x: u8 | null = below(8, digits);
    if (x === null) return null;
    class_ = Class.Mask;
    number = x;
    size = 8;
  } else if (name.length >= 2 && name[0] === ch("c") && name[1] === ch("r")) {
    const digits: Bytes = name.subarray(2);
    const x: u8 | null = below(16, digits);
    if (x === null) return null;
    class_ = Class.Control;
    number = x;
    size = 8;
  } else if (name.length >= 2 && name[0] === ch("d") && (name[1] === ch("r") || name[1] === ch("b"))) {
    const digits: Bytes = name.subarray(2);
    const x: u8 | null = below(16, digits);
    if (x === null) return null;
    class_ = Class.Debug;
    number = x;
    size = 8;
  } else if (name.length === 2 && name[1] === ch("l")) {
    const c = name[0];
    const x: u8 | null = old(twoBytes(c, ch("x")));
    if (x === null) return null;
    class_ = Class.General;
    number = x;
    size = 1;
  } else if (name.length === 2 && name[1] === ch("h")) {
    const c = name[0];
    const x: u8 | null = old(twoBytes(c, ch("x")));
    if (x === null) return null;
    class_ = Class.High;
    number = x + 4;
    size = 1;
  } else if (name.length === 2 && name[1] === ch("s")) {
    const c = name[0];
    const all = "ecsdfg";
    const x: usize | null = positionFrom(0, 6, i => all.charCodeAt(i) === c);
    if (x === null) return null;
    class_ = Class.Segment;
    number = x & 255;
    size = 2;
  } else if (name.length >= 1 && name[name.length - 1] === ch("l")) {
    const rest: Bytes = name.subarray(0, name.length - 1);
    const x: u8 | null = old(rest);
    if (!(x !== null && x >= 4)) return null;
    class_ = Class.General;
    number = x;
    size = 1;
  } else {
    const x: u8 | null = old(name);
    if (x === null) return null;
    class_ = Class.General;
    number = x;
    size = 2;
  }
  return new Register(class_, number, size);
}

export function x64NumberOfRegister(name: Bytes): u8 | null {
  if (
    name.length === 5 &&
    name[0] === ch("s") &&
    name[1] === ch("t") &&
    name[2] === ch("(") &&
    name[3] >= ch("0") &&
    name[3] <= ch("7") &&
    name[4] === ch(")")
  ) {
    const number = name[3];
    return X87_0 + number - ch("0");
  }
  const x: Register | null = asmX64X64Register(name);
  if (x === null) return null;
  const x3 = x.class_;
  let x2: u8;
  switch (x3) {
    case Class.General: {
      x2 = x.number;
      break;
    }
    case Class.High: {
      x2 = x.number - 4;
      break;
    }
    case Class.Vector: {
      x2 = VECTOR0 + x.number;
      break;
    }
    case Class.Mmx: {
      x2 = MMX0 + x.number;
      break;
    }
    case Class.Mask: {
      x2 = MASK0 + x.number;
      break;
    }
    case Class.X87: {
      x2 = X87_0;
      break;
    }
    default: {
      return null;
    }
  }
  return x2;
}

export function prefixFor(segment: Register): u8 {
  return PREFIX_FOR_TABLE[segment.number];
}

export function prefixNamed(name: Bytes): u8 | null {
  let x: u8;
  if (isText(name, "lock")) {
    x = 240;
  } else if (isText(name, "rep") || isText(name, "repe") || isText(name, "repz") || isText(name, "xrelease")) {
    x = 243;
  } else if (isText(name, "repne") || isText(name, "repnz") || isText(name, "xacquire") || isText(name, "bnd")) {
    x = 242;
  } else if (isText(name, "data16")) {
    x = 102;
  } else if (isText(name, "addr32")) {
    x = 103;
  } else if (isText(name, "rex")) {
    x = 64;
  } else if (isText(name, "rex64") || isText(name, "rex.w")) {
    x = 72;
  } else if (isText(name, "notrack")) {
    x = 62;
  } else {
    const x2: Register | null = asmX64X64Register(name);
    if (!(x2 !== null && x2.class_ === Class.Segment)) return null;
    x = prefixFor(x2);
  }
  return x;
}

export function sizeNamed(name: Bytes): u8 | null {
  let x: u8;
  if (isText(name, "byte")) {
    x = 1;
  } else if (isText(name, "word")) {
    x = 2;
  } else if (isText(name, "dword")) {
    x = 4;
  } else if (isText(name, "fword")) {
    x = 6;
  } else if (isText(name, "qword") || isText(name, "mmword")) {
    x = 8;
  } else if (isText(name, "tbyte") || isText(name, "xword")) {
    x = 10;
  } else if (isText(name, "xmmword") || isText(name, "oword")) {
    x = 16;
  } else if (isText(name, "ymmword")) {
    x = 32;
  } else if (isText(name, "zmmword")) {
    x = 64;
  } else {
    return null;
  }
  return x;
}
