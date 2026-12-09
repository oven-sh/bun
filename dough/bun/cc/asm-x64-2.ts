// Made by tools/from-rust/cc.sh.
import { bitOf, ch, ctz64, i64, int, latin1, wrapI64, wrapU64 } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { isAsciiDigit, isSame, isText, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { ctz32 } from "../rust/numbers.ts";
import { Buf } from "./own/buf.ts";
import { bytesOf64, zeros } from "../rust/buf.ts";
import { anyFrom, isSameList } from "../rust/lists.ts";
import { popcount32, unboundedShrI64 } from "../rust/integers.ts";
import { AsmCode, AsmText, AsmValue, Assembler } from "./records.ts";
import { Class, Encoding, FieldKind } from "./records-2.ts";
import type { Field } from "./records-2.ts";
import { Memory } from "./records-4.ts";
import { Operator, Register } from "./records-5.ts";
import { ThrownString, X64Form, X64Instruction, X64OperandKind } from "./records-8.ts";
import type { X64Operand } from "./records-8.ts";
import { BYTES_2A_2A, BYTES_EIZ } from "./literals.ts";
import { BYTES_RIZ } from "./literals-2.ts";
import { NO_OPERATION_ALL } from "./tables-2.ts";
import { asmTextAt, asmTextEat, asmTextEatWord, asmTextExpect, asmTextPeek, asmTextWord, lowerDeref, newLower } from "./asm-text.ts";
import { asmX64X64Register, memoryDefault, prefixFor } from "./asm-x64.ts";
import { asmValueKnown, assemblerNumber, assemblerProduct, combine, expression } from "./asm-expr.ts";
import { arm } from "./expr-4.ts";
import { x } from "./x64-2.ts";

/** In memory. Zero for any. */
export function x64BytesOf(size: u8, operandSize: u8, length: u8): u8 {
  switch (size) {
    case ch("0"):
    case ch("1"):
    case ch("2"):
    case ch("3"):
    case ch("4"):
    case ch("5"):
    case ch("6"):
    case ch("7"):
    case ch("8"): {
      return size - ch("0");
    }
    case ch("t"): {
      return 10;
    }
    case ch("X"):
    case ch("Y"):
    case ch("Z"): {
      return (16 << (size - ch("X"))) & 255;
    }
    case ch("x"): {
      return (16 << length) & 255;
    }
    case ch("h"): {
      return (8 << length) & 255;
    }
    case ch("q"): {
      return (4 << length) & 255;
    }
    case ch("o"): {
      return (2 << length) & 255;
    }
    case ch("s"):
    case ch("u"):
    case ch("v"):
    case ch("y"): {
      return operandSize;
    }
    default: {
      return 0;
    }
  }
}

export function bytesOfOperand(given: Bytes, operandSize: u8, length: u8): u8 {
  const place = given[0];
  const size = given[1];
  if (place === ch("W") && size === ch("d") && length === 0) return 8;
  if (place === ch("W") && size === ch("d")) return (16 << length) & 255;
  if (size === ch("d")) return 4;
  return x64BytesOf(size, operandSize, length);
}

export function fitsSigned(number: i64, bytes: u8): boolean {
  const unused = 64 - bytes * 8;
  return wrapI64(number << i64(unused)) >> i64(unused) === number;
}

/** With or without a sign. */
export function x64Fits(number: i64, bytes: u8): boolean {
  const x2: i64 = unboundedShrI64(number, bytes * 8);
  return (x2 === 0n || x2 === -1n) && (number >= 0n || fitsSigned(number, bytes));
}

export function fitsImmediate(value: AsmValue, size: u8, operandSize: u8): boolean {
  const number: i64 | null = asmValueKnown(value);
  if (number === null) return !(size === 115 || size === 49);
  switch (size) {
    case ch("1"): {
      return number === 1n;
    }
    case ch("b"): {
      return x64Fits(number, 1);
    }
    case ch("w"): {
      return x64Fits(number, 2);
    }
    case ch("d"): {
      return x64Fits(number, 4);
    }
    case ch("q"): {
      return true;
    }
    case ch("z"): {
      if (operandSize === 8) return fitsSigned(number, 4);
      return x64Fits(number, operandSize);
    }
    default: {
      const unused = 64 - operandSize * 8;
      return x64Fits(number, operandSize) && fitsSigned(wrapI64(number << i64(unused)) >> i64(unused), 1);
    }
  }
}

export function x64InstructionIsShorterAsAStore(x64Instruction: X64Instruction): boolean {
  const item = x64Instruction.operands.length >= 2 ? x64Instruction.operands[0] : null;
  const item2 = x64Instruction.operands.length >= 2 ? x64Instruction.operands[x64Instruction.operands.length - 1] : null;
  if (
    x64Instruction.operands.length >= 2 &&
    item !== null &&
    item.kind === X64OperandKind.Register &&
    item2 !== null &&
    item2.kind === X64OperandKind.Register
  ) {
    const to = item.value;
    const from = item2.value;
    if (to.number < 8 && from.number >= 8) return true;
  }
  return false;
}

export function x64InstructionMemory(x64Instruction: X64Instruction): Memory | null {
  let found: Memory | null = null;
  for (const item of x64Instruction.operands) {
    let x: Memory | null;
    if (item.kind === X64OperandKind.Memory) {
      const it = item.value;
      x = it;
    } else {
      x = null;
    }
    if (x !== null) {
      found = x;
      break;
    }
  }
  return found;
}

export function x64InstructionOperandSize(x64Instruction: X64Instruction, form: X64Form): u8 | null {
  const places: Bytes[] = [
    kept(form.operands[0]),
    kept(form.operands[1]),
    kept(form.operands[2]),
    kept(form.operands[3]),
    kept(form.operands[4]),
  ];
  const to = form.count;
  if (form.sizes === 0) {
    const agrees = (it: Bytes): boolean => {
      if (it[0] === ch("J")) return true;
      if ((it[0] === ch("R") || it[0] === ch("G") || it[0] === ch("E")) && it[1] === ch("d")) return x64Instruction.size >= 4;
      if (it[0] === ch("A") || it[0] === ch("E") || it[0] === ch("G") || it[0] === ch("M") || it[0] === ch("R") || it[0] === ch("Z")) {
        const size = it[1];
        return ((size - ch("0")) & 255) === x64Instruction.size;
      }
      return false;
    };
    return x64Instruction.size === 0 || anyFrom(0, to, i => agrees(places[i])) ? 0 : null;
  }
  let size: u8 = x64Instruction.size;
  for (let i = 0; i < x64Instruction.operands.length; i++) {
    const it = x64Instruction.operands[i];
    const isImplied = isSameList<Bytes>(places.slice(0, to), [kept(BYTES_2A_2A)], (x, y) => isSame(x, y));
    let told: u8;
    matched: {
      if (!isImplied && places[i][1] !== form.sizes) {
        told = 0;
        break matched;
      }
      switch (it.kind) {
        case X64OperandKind.Register: {
          const it2 = it.value;
          if (isImplied && it2.number !== 0) {
            told = 0;
            break;
          }
          const it3 = it.value;
          told = it3.size;
          break;
        }
        case X64OperandKind.Memory: {
          const it2 = it.value;
          told = it2.size;
          break;
        }
        case X64OperandKind.Immediate: {
          told = 0;
          break;
        }
      }
    }
    if (told !== 0 && size !== 0 && told !== size) return null;
    size = Math.max(size, told);
  }
  if (form.sizes === ch("u") && size === 0) return 8;
  if (size === 0) return 4;
  if (
    (form.sizes === ch("s") && (size === 1 || size === 2 || size === 4 || size === 8)) ||
    (form.sizes === ch("v") && (size === 2 || size === 4 || size === 8)) ||
    (form.sizes === ch("y") && (size === 4 || size === 8)) ||
    (form.sizes === ch("u") && (size === 2 || size === 8))
  )
    return size;
  return null;
}

/** The operand size and the length of vectors. */
export function x64InstructionFit(x64Instruction: X64Instruction, form: X64Form): [u8, u8] | null {
  const isEvex = form.encoding === Encoding.Evex;
  if (isText(form.operands[0], "**")) {
    const isImplied = (it: X64Operand): boolean => {
      switch (it.kind) {
        case X64OperandKind.Register: {
          const it2 = it.value;
          return it2.class_ === Class.General;
        }
        case X64OperandKind.Memory: {
          const it2 = it.value;
          return !it2.isBare && asmValueKnown(it2.displacement) === 0n;
        }
        case X64OperandKind.Immediate: {
          return false;
        }
      }
    };
    const x: u8 | null = x64InstructionOperandSize(x64Instruction, form);
    if (x === null) return null;
    return x64Instruction.operands.every(x2 => isImplied(x2)) ? [x, 0] : null;
  }
  let holds = x64Instruction.operands.length !== form.count;
  if (!holds) {
    const x: Encoding | null = x64Instruction.askedFor;
    holds = x !== null && x !== form.encoding;
  }
  if (holds || (!isEvex && (x64Instruction.mask !== 0 || x64Instruction.zeroes || x64Instruction.rounding !== null))) return null;
  const x: u8 | null = x64InstructionOperandSize(x64Instruction, form);
  if (x === null) return null;
  const length: u8 | null = form.length ?? x64Instruction.length;
  const x3 = form.encoding;
  let lengths: u8 = (length !== null ? (1 << length) & 255 : x3 === Encoding.Legacy ? 1 : 7) & (isEvex ? 7 : 3);
  const keep = (isKept: (a: u8) => boolean): void => {
    let sum: u8 = 0;
    for (let i = 0; i < 3; i++) {
      sum = sum + ((bitOf(isKept(i)) << i) & 255);
    }
    lengths &= sum;
  };
  const all: Bytes[] = [
    kept(form.operands[0]),
    kept(form.operands[1]),
    kept(form.operands[2]),
    kept(form.operands[3]),
    kept(form.operands[4]),
  ];
  const count = Math.min(5, x64Instruction.operands.length);
  for (let i = 0; i < count; i++) {
    const wanted = all[i];
    const place = wanted[0];
    const size = wanted[1];
    const wanted2 = kept(wanted);
    const operand = x64Instruction.operands[i];
    const bytes = (length2: u8): u8 => bytesOfOperand(wanted2, x, length2);
    let doesFit: boolean;
    switch (operand.kind) {
      case X64OperandKind.Immediate: {
        const value = operand.value;
        doesFit = place === ch("I") && fitsImmediate(value, size, x);
        break;
      }
      case X64OperandKind.Register: {
        const it = operand.value;
        const x2 = it.class_;
        if (x2 === Class.General && (place === ch("G") || place === ch("E") || place === ch("R")) && size === ch("d")) {
          doesFit = it.size >= 4;
        } else if (x2 === Class.General && place === ch("F")) {
          doesFit = it.size >= 4;
        } else if (
          (x2 === Class.General || x2 === Class.High) &&
          (place === ch("G") || place === ch("E") || place === ch("R") || place === ch("B") || place === ch("Z"))
        ) {
          doesFit = it.size === bytes(0);
        } else if (x2 === Class.General && place === ch("A")) {
          doesFit = it.number === 0 && it.size === bytes(0);
        } else if (x2 === Class.General && place === ch("c")) {
          doesFit = size === ch("l") && it.number === 1 && it.size === 1;
        } else if (x2 === Class.General && place === ch("d")) {
          doesFit = size === ch("x") && it.number === 2 && it.size === 2;
        } else if (
          x2 === Class.Vector &&
          (place === ch("V") || place === ch("H") || place === ch("W") || place === ch("U") || place === ch("L"))
        ) {
          keep((length2: u8): boolean => Math.max(bytes(length2), 16) === it.size);
          doesFit = isEvex || it.number < 16;
        } else if (x2 === Class.Vector && place === ch("x")) {
          doesFit = it.number === 0 && it.size === 16;
        } else if (
          (x2 === Class.Mmx && (place === ch("P") || place === ch("Q") || place === ch("N"))) ||
          (x2 === Class.Mask && place === ch("K")) ||
          (x2 === Class.Tile && place === ch("T")) ||
          (x2 === Class.X87 && place === ch("X"))
        ) {
          doesFit = true;
        } else if (x2 === Class.X87 && place === ch("s")) {
          doesFit = size === ch("t") && it.number === 0;
        } else if (x2 === Class.Segment && place === ch("s")) {
          doesFit = size === ch("g");
        } else if (x2 === Class.Segment && (place === ch("f") || place === ch("g"))) {
          doesFit = it.number === place - ch("f") + 4;
        } else if ((x2 === Class.Control && place === ch("c")) || (x2 === Class.Debug && place === ch("d"))) {
          doesFit = size === ch("r");
        } else {
          doesFit = false;
        }
        break;
      }
      case X64OperandKind.Memory: {
        const it = operand.value;
        const x2: Register | null = it.index;
        const hasVector = x2 !== null && x2.class_ === Class.Vector;
        const x4: i64 | null = asmValueKnown(it.displacement);
        let holds2: boolean;
        if (x4 !== null) {
          const x6 = it.base;
          holds2 = x6 !== null && x6.size === 4 ? x64Fits(x4, 4) : fitsSigned(x4, 4);
        } else {
          holds2 = true;
        }
        matched2: {
          arm: {
            switch (place) {
              case ch("J"): {
                doesFit = it.isBare;
                break matched2;
              }
              case ch("O"): {
                doesFit = it.base === null && it.index === null;
                break matched2;
              }
              case ch("D"): {
                keep((length2: u8): boolean => {
                  const x5: Register | null = it.index;
                  return x5 !== null && Math.max(bytes(length2), 16) === x5.size;
                });
                let holds3 = hasVector && holds2;
                if (holds3) {
                  let holds4 = isEvex;
                  if (!holds4) {
                    const x5: Register | null = it.index;
                    holds4 = x5 !== null && x5.number < 16;
                  }
                  holds3 = holds4;
                }
                doesFit = holds3;
                break matched2;
              }
              case ch("K"): {
                if (!isAsciiDigit(size)) {
                  doesFit = false;
                  break matched2;
                }
                if (it.broadcast === null) break arm;
                break;
              }
              case ch("E"):
              case ch("F"):
              case ch("Q"): {
                if (it.broadcast === null) break arm;
                break;
              }
              case ch("M"):
              case ch("W"): {
                if (it.broadcast === null) break arm;
                doesFit = isEvex && holds2;
                break matched2;
              }
            }
            doesFit = false;
            break matched2;
          }
          keep((length2: u8): boolean => it.size === 0 || bytes(length2) === 0 || bytes(length2) === it.size);
          doesFit = !hasVector && holds2;
        }
        break;
      }
    }
    if (!doesFit) return null;
  }
  const x2: Memory | null = x64InstructionMemory(x64Instruction);
  const count2: u8 | null = x2 !== null ? x2.broadcast : null;
  if (count2 !== null && count2 >= 1 && popcount32(lengths) > 1) {
    const element = form.element !== 0 ? form.element : 4 << bitOf(form.isWide);
    lengths &= (0 + Math.trunc((count2 * element) / 16)) & 255;
  }
  let holds2 = x64Instruction.rounding !== null;
  if (holds2) {
    const all2: Bytes[] = [
      kept(form.operands[0]),
      kept(form.operands[1]),
      kept(form.operands[2]),
      kept(form.operands[3]),
      kept(form.operands[4]),
    ];
    holds2 = all2.some(x4 => x4[1] === ch("x"));
  }
  if (holds2) lengths &= 4;
  return lengths !== 0 ? [x, ctz32(lengths | 256)] : null;
}

/** No longer than `room`. */
export function noOperation(room: usize): Bytes {
  return NO_OPERATION_ALL[Math.min(room, 11) - 1];
}

/** Returns where the distance goes. */
export function writeJump(bytes: Buf, condition: u8 | null, isShort: boolean): [u32, Field] {
  if (condition === null && isShort) {
    bytes.pushAll(235, 0);
  } else if (condition !== null && isShort) {
    bytes.pushAll(112 | condition, 0);
  } else if (condition === null && !isShort) {
    bytes.pushAll(233, 0, 0, 0, 0);
  } else {
    if (!(condition !== null && !isShort)) unreachable();
    bytes.pushAll(15, 128 | condition, 0, 0, 0, 0);
  }
  if (isShort) {
    return [1, { kind: FieldKind.Branch8 }];
  }
  return [1 + bitOf(condition !== null), { kind: FieldKind.Branch32 }];
}

/** Turns `mov $0, register` of seven bytes into `lea 0(%rip), register`. */
export function loadAddress(code: Bytes): void {
  code[0] = 72 | ((code[0] & 1) << 2);
  code[1] = 141;
  code[2] = ((code[2] & 7) << 3) | 5;
}

export function asmCodeDefault(): AsmCode {
  return new AsmCode(zeros(24), 0);
}

export function asmCodePush(asmCode: AsmCode, byte: u8): void {
  asmCode.bytes[asmCode.len] = byte;
  asmCode.len++;
}

export function asmCodePushUnlessZero(asmCode: AsmCode, byte: u8): void {
  asmCode.bytes[asmCode.len] = byte;
  asmCode.len += bitOf(byte !== 0);
}

export function asmCodePushNumber(asmCode: AsmCode, number: i64, size: u8): void {
  asmCode.bytes.set(bytesOf64(wrapU64(number)), asmCode.len);
  asmCode.len += size;
}

export function x64Register(assembler: Assembler, t: AsmText): Register | null {
  const behind = t.copy();
  const hasPrefix = asmTextEat(behind, ch("%"));
  if (!hasPrefix && !assembler.shared.x64.isIntel) return null;
  const name: Bytes = asmTextWord(behind);
  const it: Register | null = asmX64X64Register(lowerDeref(newLower(name)));
  if (it === null) {
    if (hasPrefix) {
      throw new ThrownString(`bad register "${latin1(name)}"`);
    }
    return null;
  }
  let it2: Register = it;
  if (it2.class_ === Class.X87 && asmTextEat(behind, ch("("))) {
    const x: i64 = assemblerNumber(assembler, behind);
    if (!(x >= 0n && x < 8n)) throw new ThrownString("bad register");
    it2 = it2.withNumber(int(x & 255n));
    asmTextExpect(behind, ch(")"));
  }
  t.become(behind.copy());
  return it2;
}

export function setIndex(memory: Ref<Memory>, index: Register, scale: i64): void {
  if (!(scale === 1n || scale === 2n || scale === 4n || scale === 8n) || memory.value.index !== null) throw new ThrownString("bad address");
  const next = ctz64(wrapU64(scale));
  memory.value = memory.value.withIndex(index);
  memory.value = memory.value.withLogOfScale(next);
}

export function operandOfAtt(assembler: Assembler, t: AsmText): X64Operand {
  if (asmTextEat(t, ch("$"))) {
    const x = expression(assembler, t);
    return { kind: X64OperandKind.Immediate, value: x };
  }
  const base = memoryDefault();
  let it: Memory = new Memory(
    base.segment,
    base.base,
    base.index,
    base.logOfScale,
    base.displacement,
    base.size,
    base.broadcast,
    !asmTextEat(t, ch("*")),
  );
  const register: Register | null = x64Register(assembler, t);
  if (register !== null) {
    if (register.class_ !== Class.Segment || !asmTextEat(t, ch(":"))) {
      return { kind: X64OperandKind.Register, value: register };
    }
    it = it.withSegment(prefixFor(register));
    it = it.withIsBare(false);
    asmTextEat(t, ch("*"));
  }
  const behind = t.copy();
  let holds = asmTextEat(behind, ch("("));
  if (holds) {
    const x2 = asmTextPeek(behind);
    holds = x2 === 37 || x2 === 44;
  }
  if (!holds) {
    const next = expression(assembler, t);
    it = it.withDisplacement(next);
  }
  if (!asmTextEat(t, ch("("))) {
    return { kind: X64OperandKind.Memory, value: it };
  }
  const next: Register | null = x64Register(assembler, t);
  it = it.withBase(next);
  it = it.withIsBare(false);
  if (asmTextEat(t, ch(","))) {
    const hasNoIndex = asmTextEat(t, ch("%")) && (asmTextEatWord(t, BYTES_RIZ) || asmTextEatWord(t, BYTES_EIZ));
    const index: Register | null = hasNoIndex ? null : asmX64X64Register(lowerDeref(newLower(asmTextWord(t))));
    asmTextEat(t, ch(","));
    const scale: i64 = asmTextPeek(t) === ch(")") ? i64(1) : assemblerNumber(assembler, t);
    if (index !== null) {
      const lent = new Ref<Memory>(it);
      setIndex(lent, index, scale);
      it = lent.value;
    }
  }
  asmTextExpect(t, ch(")"));
  const port = it.base;
  return port !== null && port.size === 2 && port.number === 2 && port.class_ === Class.General
    ? { kind: X64OperandKind.Register, value: port }
    : { kind: X64OperandKind.Memory, value: it };
}

export function termsOfAddress(assembler: Assembler, t: AsmText, it: Ref<Memory>): void {
  for (;;) {
    const operator = asmTextEat(t, ch("-")) ? Operator.Subtract : Operator.Add;
    asmTextEat(t, ch("+"));
    const behind = t.copy();
    const digits: Bytes = asmTextWord(behind);
    const register: Register | null = x64Register(assembler, t);
    if (register !== null) {
      if (register.class_ === Class.Segment) {
        it.value = it.value.withSegment(prefixFor(register));
        asmTextExpect(t, ch(":"));
        continue;
      }
      if (asmTextEat(t, ch("*"))) {
        setIndex(it, register, asmValueKnown(assemblerProduct(assembler, t)) ?? i64(0));
      } else if (it.value.base === null && register.class_ !== Class.Vector) {
        it.value = it.value.withBase(register);
      } else {
        setIndex(it, register, 1n);
      }
    } else {
      done2: {
        if (digits.length === 1 && digits[0] >= ch("1") && digits[0] <= ch("8")) {
          const scale = digits[0];
          if (asmTextEat(behind, ch("*"))) {
            const register2: Register | null = x64Register(assembler, behind);
            if (register2 !== null) {
              setIndex(it, register2, i64(scale - ch("0")));
              t.become(behind.copy());
              break done2;
            }
          }
        }
        const value = assemblerProduct(assembler, t);
        const next = combine(assembler, operator, it.value.displacement, value);
        it.value = it.value.withDisplacement(next);
      }
    }
    if (asmTextEat(t, ch("]"))) return;
    const x2 = asmTextAt(t.copy(), 0);
    if (!(x2 === 43 || x2 === 45)) throw new ThrownString("bad address");
  }
}
