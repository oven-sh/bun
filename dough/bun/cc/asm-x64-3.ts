// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, int, latin1, wrapI64 } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { isText, kept, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { listed, oneByte, trimAscii } from "../rust/buf.ts";
import { Cursor, insert, positionFrom, reversePart, with2 } from "../rust/lists.ts";
import { checkedDivU8, saturatingSubI64 } from "../rust/integers.ts";
import { AsmText, AsmValue, Assembler } from "./records.ts";
import { Class, Encoding, FieldKind, FillingKind, equalsField } from "./records-2.ts";
import type { Field } from "./records-2.ts";
import { Lower, MeaningKind, Memory } from "./records-4.ts";
import { Operator, Part, Register } from "./records-5.ts";
import { ThrownString, X64Form, X64Instruction, X64OperandKind } from "./records-8.ts";
import type { X64Operand } from "./records-8.ts";
import { BYTES_BCST, BYTES_FLAT, BYTES_NEAR } from "./literals.ts";
import { BYTES_OFFSET, BYTES_PTR, BYTES_SHORT } from "./literals-2.ts";
import { ASM_X64_TABLE, ENCODE_X64_TABLE, ENCODE_X64_TABLE_2, X64_INSTRUCTION_TABLE } from "./tables.ts";
import {
  asmTextAt,
  asmTextEat,
  asmTextEatWord,
  asmTextExpect,
  asmTextIsOver,
  asmTextPeek,
  asmTextTakeWhile,
  asmTextWord,
  lowerDeref,
  newLower,
} from "./asm-text.ts";
import { distanceFrom } from "./asm-layout.ts";
import { memoryDefault, prefixFor, prefixNamed, sizeNamed, x64InstructionDefault, x64ReadForms } from "./asm-x64.ts";
import {
  asmCodeDefault,
  asmCodePush,
  asmCodePushNumber,
  asmCodePushUnlessZero,
  bytesOfOperand,
  fitsSigned,
  operandOfAtt,
  termsOfAddress,
  writeJump,
  x64InstructionFit,
  x64InstructionIsShorterAsAStore,
  x64InstructionMemory,
  x64Register,
} from "./asm-x64-2.ts";
import { assemblerAddress } from "./asm-x64-4.ts";
import { asmValueKnown, asmValueOfNumber, assemblerNumber, combine, expression } from "./asm-expr.ts";
import { asmEntriesOf, assemblerEmit, assemblerPlace, formsNamed, leaveBlank, leaveGap } from "./asm.ts";
import { arm } from "./expr-4.ts";

export function operandOfIntel(assembler: Assembler, t: AsmText): X64Operand {
  if (asmTextEatWord(t, BYTES_OFFSET)) {
    if (asmTextEatWord(t, BYTES_FLAT)) asmTextExpect(t, ch(":"));
    const x = expression(assembler, t);
    return { kind: X64OperandKind.Immediate, value: x };
  }
  let behind: AsmText = t.copy();
  if (asmTextEat(behind, ch("[")) && sizeNamed(lowerDeref(newLower(asmTextWord(behind)))) !== null && asmTextEatWord(behind, BYTES_PTR)) {
    asmTextEat(t, ch("["));
    const inner: X64Operand = operandOfIntel(assembler, t);
    const x = asmTextExpect(t, ch("]"));
    return inner;
  }
  const base = memoryDefault();
  let it: Memory = new Memory(base.segment, base.base, base.index, base.logOfScale, base.displacement, base.size, base.broadcast, true);
  behind = t.copy();
  done: {
    const size: u8 | null = sizeNamed(lowerDeref(newLower(asmTextWord(behind))));
    if (size !== null) {
      const broadcast: u8 | null = asmTextEatWord(behind, BYTES_BCST) ? 0 : null;
      if (broadcast !== null || asmTextEatWord(behind, BYTES_PTR) || asmTextPeek(behind) === ch("[")) {
        it = it.withSize(size);
        it = it.withBroadcast(broadcast);
        it = it.withIsBare(false);
        t.become(behind.copy());
        break done;
      }
    }
    if (!asmTextEatWord(t, BYTES_SHORT) && asmTextEatWord(t, BYTES_NEAR)) asmTextEatWord(t, BYTES_PTR);
  }
  const register: Register | null = x64Register(assembler, t);
  if (register !== null) {
    if (register.class_ !== Class.Segment || !asmTextEat(t, ch(":"))) {
      return { kind: X64OperandKind.Register, value: register };
    }
    it = it.withSegment(prefixFor(register));
    it = it.withIsBare(false);
  }
  if (asmTextPeek(t) !== ch("[")) {
    const next = expression(assembler, t);
    it = it.withDisplacement(next);
  }
  while (asmTextEat(t, ch("["))) {
    it = it.withIsBare(false);
    const lent = new Ref<Memory>(it);
    termsOfAddress(assembler, t, lent);
    it = lent.value;
    const x2 = asmTextPeek(t);
    if (x2 === 43 || x2 === 45) {
      const more = expression(assembler, t);
      const next = combine(assembler, Operator.Add, it.displacement, more);
      it = it.withDisplacement(next);
    }
  }
  const base2 = it.base;
  const index = it.index;
  if (base2 !== null && index !== null && index.class_ === Class.General && index.number === 4 && it.logOfScale === 0) {
    it = it.withBase(index);
    it = it.withIndex(base2);
  }
  const x2 = (it.isBare && it.displacement.plus === 0) || (it.isBare && it.displacement.minus !== 0);
  return x2 ? { kind: X64OperandKind.Immediate, value: it.displacement } : { kind: X64OperandKind.Memory, value: it };
}

export function decorations(assembler: Assembler, t: AsmText, of: X64Instruction): void {
  while (asmTextEat(t, ch("{"))) {
    const word = newLower(trimAscii(asmTextTakeWhile(t, (c: u8): boolean => c !== ch("}"))));
    asmTextExpect(t, ch("}"));
    const last = of.operands.length - 1;
    const x = lowerDeref(word);
    const x2 = of.operands.length > 0 ? of.operands[last] : null;
    if (x.length === 1 && x[0] === ch("z")) {
      of.zeroes = true;
    } else if (isText(x, "rn-sae") || isText(x, "sae")) {
      of.rounding = 0;
    } else if (isText(x, "rd-sae")) {
      of.rounding = 1;
    } else if (isText(x, "ru-sae")) {
      of.rounding = 2;
    } else if (isText(x, "rz-sae")) {
      of.rounding = 3;
    } else if (
      (x.length === 3 && x[0] === ch("%") && x[1] === ch("k") && x[2] >= ch("1") && x[2] <= ch("7")) ||
      (x.length === 2 && x[0] === ch("k") && x[1] >= ch("1") && x[1] <= ch("7"))
    ) {
      const it =
        x.length === 3 && x[0] === ch("%") && x[1] === ch("k") && x[2] >= ch("1") && x[2] <= ch("7")
          ? x[2]
          : x.length === 2 && x[0] === ch("k") && x[1] >= ch("1") && x[1] <= ch("7")
            ? x[1]
            : unreachable();
      of.mask = it - ch("0");
    } else if (
      x.length >= 3 &&
      x[0] === ch("1") &&
      x[1] === ch("t") &&
      x[2] === ch("o") &&
      x2 !== null &&
      x2.kind === X64OperandKind.Memory
    ) {
      const count: Bytes = x.subarray(3);
      const next = int(assemblerNumber(assembler, new AsmText(count)) & 255n);
      of.operands[last] = { kind: X64OperandKind.Memory, value: x2.value.withBroadcast(next) };
    } else {
      throw new ThrownString(`unexpected "${latin1(lowerDeref(word))}"`);
    }
  }
}

export function x64Instruction(assembler: Assembler, name: Bytes, t: AsmText): void {
  const it = x64InstructionDefault();
  const name2 = newLower(name);
  let name3: Lower = name2;
  for (;;) {
    const prefix: u8 | null = prefixNamed(lowerDeref(name3));
    if (prefix !== null) {
      assemblerEmit(assembler, oneByte(prefix));
      if (asmTextIsOver(t)) {
        return;
      }
    } else {
      if (!(lowerDeref(name3).length === 0)) break;
      try {
        asmTextExpect(t, ch("{"));
      } catch (e) {
        if (!(e instanceof ThrownString)) throw e;
        throw new ThrownString("instruction expected");
      }
      const x = lowerDeref(newLower(asmTextWord(t)));
      if (isText(x, "vex") || isText(x, "vex2")) {
        it.askedFor = Encoding.Vex;
      } else if (isText(x, "vex3")) {
        it.askedFor = Encoding.Vex;
        it.hasLongVex = true;
      } else if (isText(x, "evex")) {
        it.askedFor = Encoding.Evex;
      } else if (isText(x, "disp32")) {
        it.hasLongDisplacement = true;
      } else if (!(isText(x, "disp8") || isText(x, "load") || isText(x, "store") || isText(x, "nooptimize"))) {
        throw new ThrownString("unknown prefix");
      }
      asmTextExpect(t, ch("}"));
    }
    name3 = newLower(asmTextWord(t));
  }
  const isIntel = assembler.shared.x64.isIntel;
  while (!asmTextIsOver(t)) {
    if (asmTextAt(t.copy(), 0) !== ch("{")) {
      const operand: X64Operand = isIntel ? operandOfIntel(assembler, t) : operandOfAtt(assembler, t);
      it.operands.push(operand);
    }
    decorations(assembler, t, it);
    if (!asmTextEat(t, ch(","))) break;
  }
  if (!isIntel && !startsWithText(lowerDeref(name3), "enter")) reversePart(it.operands, 0, it.operands.length);
  done: {
    const item = it.operands.length === 2 ? it.operands[1] : null;
    if (
      it.operands.length === 2 &&
      it.operands[0].kind === X64OperandKind.Register &&
      item !== null &&
      item.kind === X64OperandKind.Immediate
    ) {
      const to = it.operands[0];
      if (startsWithText(lowerDeref(name3), "imul")) {
        insert(it.operands, 1, to);
        break done;
      }
    }
    const item2 = it.operands.length === 1 ? it.operands[0] : null;
    if (it.operands.length === 1 && item2 !== null && item2.kind === X64OperandKind.Immediate) {
      const value = item2.value;
      if (isText(lowerDeref(name3), "int") && asmValueKnown(value) === 3n) {
        assemblerEmit(assembler, X64_INSTRUCTION_TABLE);
        return;
      }
    }
    const item3 = it.operands.length === 2 ? it.operands[0] : null;
    const item4 = it.operands.length === 2 ? it.operands[1] : null;
    if (
      it.operands.length === 2 &&
      item3 !== null &&
      item3.kind === X64OperandKind.Register &&
      item3.value.class_ === Class.General &&
      (item3.value.size === 4 || item3.value.size === 8) &&
      item4 !== null &&
      item4.kind === X64OperandKind.Immediate
    ) {
      const to = item3.value;
      const value = item4.value;
      const x2 = lowerDeref(name3);
      if ((isText(x2, "mov") || isText(x2, "movl") || isText(x2, "movq")) && value.plus !== 0 && value.minus === 0) {
        leaveBlank(assembler, 3, { kind: FieldKind.NumberOrAddress }, value);
        const rex = 64 | (to.size & 8) | (to.number >> 3);
        assemblerEmit(assembler, listed([rex, 199, 192 | (to.number & 7), 0, 0, 0, 0]));
        return;
      }
    }
  }
  let isKnown: boolean = false;
  const all: boolean[] = [false, true];
  for (const hasSuffix of all) {
    let name4: Bytes = lowerDeref(name3);
    if (hasSuffix) {
      if (!(name4.length > 0)) throw new ThrownString("instruction expected");
      const rest = name4.subarray(0, name4.length - 1);
      const last = name4[name4.length - 1];
      const rest2 = rest;
      matched: {
        switch (last) {
          case ch("b"): {
            it.size = 1;
            break matched;
          }
          case ch("w"): {
            it.size = 2;
            break matched;
          }
          case ch("l"): {
            it.size = 4;
            break matched;
          }
          case ch("d"): {
            if (
              isText(rest2, "ins") ||
              isText(rest2, "outs") ||
              isText(rest2, "movs") ||
              isText(rest2, "cmps") ||
              isText(rest2, "stos") ||
              isText(rest2, "lods") ||
              isText(rest2, "scas")
            ) {
              it.size = 4;
              break matched;
            }
            break;
          }
          case ch("q"): {
            it.size = 8;
            break matched;
          }
          case ch("x"):
          case ch("y"):
          case ch("z"): {
            if (name4[0] === ch("v")) {
              it.length = last - ch("x");
              break matched;
            }
            break;
          }
        }
        break;
      }
      name4 = rest2;
    }
    const x64 = assembler.shared.x64;
    if (x64.entries === null) x64.entries = asmEntriesOf(ASM_X64_TABLE);
    const entries = x64.entries!;
    const forms: [usize, usize] = formsNamed(x64.forms, name4, (name5: Bytes, into: X64Form[]): void => {
      x64ReadForms(entries, name5, into);
    });
    isKnown ||= !(forms[0] >= forms[1]);
    const from = forms[0];
    const to = forms[1];
    const all2: Gc<[X64Form, [u8, u8]][]> = [];
    for (let i = from; i < to; i++) {
      const f = (form: X64Form): [X64Form, [u8, u8]] | null => {
        const x: [u8, u8] | null = x64InstructionFit(it, form);
        if (x === null) return null;
        return [form.copy(), x];
      };
      const item2: [X64Form, [u8, u8]] | null = f(assembler.shared.x64.forms.all[i]);
      if (item2 === null) continue;
      all2.push(item2);
    }
    const fitting = new Cursor<[X64Form, [u8, u8]]>(all2);
    const found: [X64Form, [u8, u8]] | null = fitting.next();
    if (found === null) continue;
    let found2: [X64Form, [u8, u8]] = found;
    if (startsWithText(name4, "vmov") && x64InstructionIsShorterAsAStore(it)) {
      let found3: [X64Form, [u8, u8]] | null = null;
      for (;;) {
        const item2 = fitting.next();
        if (item2 === null) break;
        if (item2[0].encoding === found2[0].encoding) {
          found3 = item2;
          break;
        }
      }
      found2 = found3 !== null ? found3 : [found2[0].copy(), found2[1]];
    }
    const x = found2;
    const form = x[0].copy();
    const size = x[1][0];
    const length = x[1][1];
    if (
      !isIntel &&
      (form.opcode === 220 || form.opcode === 222) &&
      name4.length >= 2 &&
      name4[0] === ch("f") &&
      (name4[1] === ch("s") || name4[1] === ch("d"))
    ) {
      const x2: u8 | null = form.tail;
      form.tail = x2 !== null ? x2 ^ 8 : null;
    }
    encodeX64(assembler, form, it, size, length);
    return;
  }
  throw new ThrownString(isKnown ? "invalid operands" : "unknown instruction");
}

export function assemblerJump(assembler: Assembler, condition: u8 | null, to: AsmValue, isLong: boolean): void {
  const here = assemblerPlace(assembler);
  const x = assembler.symbols[to.plus].meaning;
  let isNear: boolean | null;
  done: {
    if (x.kind === MeaningKind.Label) {
      const section = x.value.section;
      const gaps = x.value.gaps;
      if (section === here.section && gaps === here.gaps) {
        const x2: i64 | null = distanceFrom(assembler, here, to);
        isNear = x2 !== null ? fitsSigned(saturatingSubI64(x2, 2n), 1) : null;
        break done;
      }
    }
    isNear = null;
  }
  if (isNear === null && !isLong && to.part === Part.All) {
    leaveGap(assembler, 2, { kind: FillingKind.Jump, condition, to });
    return;
  }
  const code = new Buf();
  const x2: [u32, Field] = writeJump(code, condition, isNear === true && !isLong);
  const ahead = x2[0];
  const field: Field = x2[1];
  leaveBlank(assembler, ahead, field, to);
  assemblerEmit(assembler, code.bytes());
}

export function encodeX64(assembler: Assembler, form: X64Form, it: X64Instruction, operandSize: u8, length: u8): void {
  let reg: u8 = form.digit;
  let vvvv: u8 = 0;
  let opcode: u8 = form.opcode;
  let tail: u8 | null = form.tail;
  let rm: [X64Operand, Bytes] | null = null;
  let needsRex: boolean = false;
  let forbidsRex: boolean = false;
  let immediates: [[AsmValue, Field] | null, [AsmValue, Field] | null] = [null, null];
  const add = (value: AsmValue, field: Field): void => {
    const at = bitOf(immediates[0] !== null);
    immediates = with2(immediates, at, [value, field]);
  };
  let inOpcode: u8 = 0;
  const all: Bytes[] = [
    kept(form.operands[0]),
    kept(form.operands[1]),
    kept(form.operands[2]),
    kept(form.operands[3]),
    kept(form.operands[4]),
  ];
  const count = Math.min(5, it.operands.length);
  for (let i = 0; i < count; i++) {
    const wanted = all[i];
    const place = wanted[0];
    const size = wanted[1];
    const wanted2 = kept(wanted);
    const operand = it.operands[i];
    matched: {
      if (isText(form.operands[0], "**")) break matched;
      switch (operand.kind) {
        case X64OperandKind.Immediate: {
          const value = operand.value;
          let bytes: u8;
          switch (size) {
            case ch("1"): {
              continue;
            }
            case ch("b"):
            case ch("s"): {
              bytes = 1;
              break;
            }
            case ch("w"): {
              bytes = 2;
              break;
            }
            case ch("d"): {
              bytes = 4;
              break;
            }
            case ch("q"): {
              bytes = 8;
              break;
            }
            default: {
              bytes = Math.min(operandSize, 4);
            }
          }
          add(value, { kind: FieldKind.Bytes, value: bytes });
          break;
        }
        case X64OperandKind.Memory: {
          const to = operand.value.displacement;
          if (place === ch("J")) {
            if (size === ch("z")) {
              assemblerJump(assembler, opcode !== 235 ? opcode & 15 : null, to, it.hasLongDisplacement);
              return;
            }
            if (size === ch("b")) {
              add(to, { kind: FieldKind.Branch8 });
            } else {
              add(to, { kind: FieldKind.Branch32 });
            }
            break;
          }
          const memory = operand.value;
          if (place === ch("O")) {
            add(memory.displacement, { kind: FieldKind.Bytes, value: 8 });
            break;
          }
          rm = [operand, kept(wanted2)];
          break;
        }
        case X64OperandKind.Register: {
          const register = operand.value;
          needsRex ||= register.class_ === Class.General && register.size === 1 && register.number >= 4;
          forbidsRex ||= register.class_ === Class.High;
          if (place === ch("G") || place === ch("V") || place === ch("P") || size === ch("r") || size === ch("g")) {
            reg = register.number;
          } else if (place === ch("B") || place === ch("H") || ((place === ch("K") || place === ch("T")) && size === ch("v"))) {
            vvvv = register.number;
          } else if (place === ch("Z")) {
            inOpcode = register.number;
          } else if (place === ch("X")) {
            const x: u8 | null = tail;
            tail = x !== null ? x + register.number : null;
          } else if (place === ch("L")) {
            add(asmValueOfNumber(wrapI64(i64(register.number) << 4n)), { kind: FieldKind.Bytes, value: 1 });
          } else if (!(place === ch("A") || (place >= ch("a") && place <= ch("z")))) {
            rm = [operand, kept(wanted2)];
          }
          break;
        }
      }
    }
  }
  const x = immediates;
  if (x[0] !== null && x[1] !== null && form.count === 5) {
    const a = x[0][0];
    const b = x[1][0];
    const field = x[1][1];
    immediates = [[combine(assembler, Operator.Or, a, b), field], null];
  }
  opcode |= bitOf(form.sizes === ch("s") && operandSize !== 1) | (inOpcode & 7);
  const isWide = form.isWide || (operandSize === 8 && form.sizes !== ch("u"));
  let index: u8;
  let base: u8;
  const x2 = rm;
  if (x2 !== null && x2[0].kind === X64OperandKind.Register) {
    const it2 = x2[0].value;
    index = (it2.number >> 1) & 8;
    base = it2.number;
  } else if (x2 !== null && x2[0].kind === X64OperandKind.Memory) {
    const it2 = x2[0].value;
    const x3: Register | null = it2.index;
    const x4: Register | null = it2.base;
    index = x3 !== null ? x3.number : 0;
    base = x4 !== null ? x4.number : 0;
  } else {
    index = 0;
    base = inOpcode;
  }
  const extensions = ((reg >> 1) & 4) | ((index >> 2) & 2) | ((base >> 3) & 1);
  const code = asmCodeDefault();
  if (form.prefixes[0] === 155) asmCodePush(code, 155);
  let hasShortAddress: boolean = false;
  for (const operand of it.operands) {
    if (operand.kind === X64OperandKind.Memory) {
      const memory = operand.value;
      let holds = rm === null;
      if (holds) {
        const x3: Register | null = memory.base;
        holds = x3 !== null && (x3.number === 7 || memory.segment === 62);
      }
      const isUsual = holds;
      asmCodePushUnlessZero(code, isUsual ? 0 : memory.segment);
      const x3: Register | null = memory.base ?? memory.index;
      hasShortAddress ||= x3 !== null && x3.size === 4;
    }
  }
  asmCodePushUnlessZero(code, 103 * bitOf(hasShortAddress));
  const pp = (positionFrom(0, 4, i => ENCODE_X64_TABLE[i] === form.prefixes[0]) ?? 0) & 255;
  const middle = (bitOf(isWide) << 7) | ((~vvvv & 255 & 15) << 3) | pp;
  const x3 = form.encoding;
  matched: {
    arm: {
      switch (x3) {
        case Encoding.Legacy: {
          asmCodePushUnlessZero(code, 102 * bitOf(operandSize === 2));
          for (const item of form.prefixes) {
            if (item === 155) continue;
            asmCodePushUnlessZero(code, item);
          }
          if (isWide || extensions !== 0 || needsRex) {
            if (forbidsRex) throw new ThrownString("ah, bh, ch and dh cannot be used here");
            asmCodePush(code, 64 | (bitOf(isWide) << 3) | extensions);
          }
          asmCodePushUnlessZero(code, 15 * bitOf(form.map !== 0));
          asmCodePushUnlessZero(code, ENCODE_X64_TABLE_2[form.map]);
          break matched;
        }
        case Encoding.Vex: {
          if (form.map === 1 && !isWide && (extensions & 3) === 0 && !it.hasLongVex) {
            asmCodePush(code, 197);
            asmCodePush(code, ((~extensions & 255 & 4) << 5) | middle | ((length << 2) & 255));
            break matched;
          }
          break arm;
        }
        case Encoding.Xop: {
          break arm;
        }
        default: {
          let holds = it.rounding !== null;
          if (!holds) {
            const x4: Memory | null = x64InstructionMemory(it);
            holds = x4 !== null && x4.broadcast !== null;
          }
          const isSpecial = holds;
          asmCodePush(code, 98);
          asmCodePush(code, (((~extensions & 255) << 5) & 255) | (~reg & 255 & 16) | form.map);
          asmCodePush(code, middle | 4);
          asmCodePush(
            code,
            (bitOf(it.zeroes) << 7) |
              (((it.rounding ?? length) << 5) & 255) |
              (bitOf(isSpecial) << 4) |
              ((~(vvvv | index) & 255 & 16) >> 1) |
              it.mask,
          );
          break matched;
        }
      }
      unreachable();
    }
    asmCodePush(code, form.encoding === Encoding.Vex ? 196 : 143);
    asmCodePush(code, (((~extensions & 255) << 5) & 255) | form.map);
    asmCodePush(code, middle | ((length << 2) & 255));
  }
  asmCodePush(code, opcode);
  const reg2 = (reg & 7) << 3;
  let blank: [usize, AsmValue, boolean] | null = null;
  const x4 = rm;
  if (x4 !== null && x4[0].kind === X64OperandKind.Memory) {
    const memory = x4[0].value;
    const wanted = kept(x4[1]);
    const bytes = bytesOfOperand(wanted, operandSize, length);
    const count2 = memory.broadcast;
    const scale =
      form.encoding !== Encoding.Evex
        ? 1
        : count2 !== null
          ? (checkedDivU8(bytes, count2) ?? memory.size)
          : count2 === null && form.scale !== 0
            ? form.scale
            : bytes;
    const needsIndex = wanted[1] === ch("i");
    blank = assemblerAddress(code, reg2, memory, Math.max(scale, 1), it.hasLongDisplacement, needsIndex);
  } else if (x4 !== null) {
    asmCodePush(code, 192 | reg2 | (base & 7));
  } else if (x4 === null && isText(form.operands[0], "Tr")) {
    asmCodePush(code, 192 | reg2);
  }
  const it2 = tail;
  if (it2 !== null) asmCodePush(code, it2);
  const all2: ([AsmValue, Field] | null)[] = [immediates[0], immediates[1]];
  for (const item of all2) {
    if (item === null) continue;
    const value = item[0];
    const field = item[1];
    let size: u8;
    if (field.kind === FieldKind.Bytes) {
      const size2 = field.value;
      size = size2;
    } else if (field.kind === FieldKind.Branch8) {
      size = 1;
    } else {
      size = 4;
    }
    const x5: i64 | null = asmValueKnown(value);
    let x6: i64;
    if (x5 !== null && equalsField(field, { kind: FieldKind.Bytes, value: size })) {
      x6 = x5;
    } else {
      leaveBlank(assembler, code.len, field, value);
      x6 = 0n;
    }
    asmCodePushNumber(code, x6, size);
  }
  const x5 = blank;
  if (x5 !== null) {
    const at = x5[0];
    const value = x5[1];
    const isRelative = x5[2];
    const field: Field = isRelative
      ? { kind: FieldKind.Operand32, ahead: at & 255, behind: (code.len - at) & 255 }
      : { kind: FieldKind.Bytes, value: 4 };
    leaveBlank(assembler, at, field, value);
  }
  assemblerEmit(assembler, code.bytes.subarray(0, code.len));
}
