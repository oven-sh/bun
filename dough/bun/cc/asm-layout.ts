// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, int, latin1, u64, wrapI64, wrapU64 } from "dough";
import { filled, unreachable } from "../rust/core.ts";
import { isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { bytesOf32, bytesOf64, stripPrefixBytes } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { maxI64, maxU64, minU64, nextMultipleOfU64, saturatingMulU64, usizeOf } from "../rust/integers.ts";
import { ARM64_NOP, ASM_MOST_BYTES } from "./constants.ts";
import { GIVEN } from "./constants-2.ts";
import { MOST_ROUNDS } from "./constants-3.ts";
import { Arch, AsmPatternKind, AsmPlace, AsmSection, AsmValue, Assembled, Assembler, Binding, Blank } from "./records.ts";
import type { AsmPattern } from "./records.ts";
import { Contents, FieldKind, FillingKind } from "./records-2.ts";
import type { Field } from "./records-2.ts";
import { Gap } from "./records-3.ts";
import { MeaningKind } from "./records-4.ts";
import type { Meaning } from "./records-4.ts";
import { ObjectPlaceKind, Output, OwnSection, OwnSymbol, Part, Pending, RelocationKind } from "./records-5.ts";
import type { ObjectPlace } from "./records-5.ts";
import { ThrownString, Within } from "./records-8.ts";
import { loadAddress, noOperation, writeJump } from "./asm-x64-2.ts";
import { aim } from "./asm-arm64.ts";
import { encodeWhatWasLate } from "./asm-arm64-3.ts";
import { sortIndices } from "./util.ts";
import { assembledDefault } from "./object-assembled.ts";
import { asmValueKnown, asmValueOfSymbol, assemblerResolve, parseNumber } from "./asm-expr.ts";
import { assemblerCheckRoom, assemblerEmit, assemblerHere, assemblerPlace, emitValue, leaveGap, nameOf, nameless, section } from "./asm.ts";
import { targetPrefixOfLabels } from "./target.ts";

export function layoutFits(number: i64, bits: u32): boolean {
  return number >> i64(bits - 1) === number >> 63n;
}

export function layoutLeb128(number: i64, isSigned: boolean): Buf {
  const all = new Buf();
  for (;;) {
    const byte = int(number & 255n) & 127;
    number = isSigned ? number >> 7n : wrapI64(wrapU64(number) >> 7n);
    const isLast = number === -i64(bitOf(isSigned && (byte & 64) !== 0));
    all.push(byte | (bitOf(!isLast) << 7));
    if (isLast) return all;
  }
}

export function fill(bytes: Buf, size: usize, with_: AsmPattern, arch: Arch): void {
  const end = bytes.length + size;
  if (!((with_.kind === AsmPatternKind.Number && with_.value === 0n) || (with_.kind === AsmPatternKind.Number && with_.size === 0))) {
    if (with_.kind === AsmPatternKind.Number) {
      const value = with_.value;
      const unit = with_.size;
      const unit2: Bytes = bytesOf64(value).subarray(0, unit);
      const count = unit2.length;
      for (let i = 0; i < size; i++) {
        bytes.push(unit2[i % count]);
      }
    } else if (with_.kind === AsmPatternKind.NoOperation && arch === Arch.X64) {
      while (bytes.length < end) {
        bytes.add(noOperation(end - bytes.length));
      }
    } else {
      bytes.resize(bytes.length + (size % 4), 0);
      const all = bytesOf32(ARM64_NOP);
      const count = int(u64(size) & wrapU64(~u64(3)) & 0x7fffffffffffn);
      for (let i = 0; i < count; i++) {
        bytes.push(all[i % 4]);
      }
    }
  }
  bytes.resize(end, 0);
}

export function bytesToAlign(offset: u64, to: u32, most: u32): u32 {
  const bytes = int(wrapU64(0n - offset) & (u64(to) - 1n));
  if (bytes > most) return 0;
  return bytes;
}

export function asmSectionOffsetOf(asmSection: AsmSection, at: AsmPlace): u64 {
  const to = at.gaps;
  const ahead: u64 = to > 0 ? asmSection.gaps[to - 1].total : 0n;
  return asmSection.start + u64(at.offset) + ahead;
}

export function asmSectionSize(asmSection: AsmSection): u64 {
  return (
    u64(asmSection.bytes.length) +
    u64(asmSection.zeros) +
    (asmSection.gaps.length > 0 ? asmSection.gaps[asmSection.gaps.length - 1].total : 0n)
  );
}

export function firstAndOffset(assembler: Assembler, at: AsmPlace): [u32, u64] {
  const section = assembler.sections[at.section];
  return [section.first, asmSectionOffsetOf(section, at)];
}

export function distance(assembler: Assembler, from: u32, to: u32): i64 | null {
  if (from === to) return 0n;
  const meanings: Meaning = assembler.symbols[from].meaning;
  const meanings2: Meaning = assembler.symbols[to].meaning;
  if (!(meanings.kind === MeaningKind.Label && meanings2.kind === MeaningKind.Label)) return null;
  const from2 = meanings.value;
  const to2 = meanings2.value;
  if (from2.section === to2.section && from2.gaps === to2.gaps) return i64(to2.offset) - i64(from2.offset);
  if (!assembler.isLaidOut) return null;
  const from3: [u32, u64] = firstAndOffset(assembler, from2);
  const to3: [u32, u64] = firstAndOffset(assembler, to2);
  return from3[0] === to3[0] ? wrapI64(to3[1]) - wrapI64(from3[1]) : null;
}

/** To what no other object can take the place of. */
export function distanceFrom(assembler: Assembler, at: AsmPlace, to: AsmValue): i64 | null {
  const target = assembler.symbols[to.plus];
  const x = target.meaning;
  if (!(x.kind === MeaningKind.Label)) return null;
  const targetAt = x.value;
  const from: [u32, u64] = firstAndOffset(assembler, at);
  const there: [u32, u64] = firstAndOffset(assembler, targetAt);
  return to.minus === 0 && to.part === Part.All && target.binding !== Binding.Weak && from[0] === there[0]
    ? wrapI64(to.number + (wrapI64(there[1]) - wrapI64(from[1])))
    : null;
}

export function fillNow(assembler: Assembler, size: u64, with_: AsmPattern): void {
  assemblerCheckRoom(assembler, size);
  const arch = assembler.target;
  const it = section(assembler);
  if (it.holdsZeros) {
    it.zeros += int(size & 0xffffffffn);
  } else {
    fill(it.bytes, usizeOf(size), with_, arch);
  }
}

export function align(assembler: Assembler, to: u32, most: u32, with_: AsmPattern): void {
  const at = assemblerPlace(assembler);
  const next = Math.max(section(assembler).align, to);
  section(assembler).align = next;
  if (at.gaps === 0) {
    fillNow(assembler, u64(bytesToAlign(u64(at.offset), to, most)), with_);
    return;
  }
  leaveGap(assembler, 0, { kind: FillingKind.Alignment, to, most, with_ });
}

export function assemblerBytesOf(count: i64, with_: AsmPattern): u64 {
  let unit: u8;
  if (with_.kind === AsmPatternKind.Number) {
    const size = with_.size;
    unit = size;
  } else {
    unit = 1;
  }
  return saturatingMulU64(wrapU64(maxI64(count, 0n)), u64(unit));
}

export function assemblerRepeat(assembler: Assembler, count: AsmValue, with_: AsmPattern): void {
  const count2: i64 | null = asmValueKnown(count);
  if (count2 !== null) {
    fillNow(assembler, assemblerBytesOf(count2, with_), with_);
    return;
  }
  leaveGap(assembler, 0, { kind: FillingKind.Repeated, count, with_ });
}

export function assemblerLeb128(assembler: Assembler, value: AsmValue, isSigned: boolean): void {
  const number: i64 | null = asmValueKnown(value);
  if (number !== null) {
    assemblerEmit(assembler, layoutLeb128(number, isSigned).bytes());
    return;
  }
  leaveGap(assembler, 1, { kind: FillingKind.Leb128, value, isSigned });
}

/** For `ldr x0, =value`. Returns its label. */
export function assemblerLiteral(assembler: Assembler, value: AsmValue, size: u8): u32 {
  const label = nameless(assembler, { kind: MeaningKind.Unknown });
  section(assembler).literals.push([label, value, size]);
  return label;
}

export function placeLiterals(assembler: Assembler): void {
  const section2 = section(assembler);
  const old = section2.literals;
  section2.literals = [];
  for (const item of old) {
    const label = item[0];
    const value = item[1];
    const size = item[2];
    align(assembler, size, 0xffffffff, { kind: AsmPatternKind.Number, value: 0n, size: 1 });
    assembler.symbols[label].meaning = assemblerHere(assembler);
    emitValue(assembler, value, size);
  }
}

export function sizeOfGap(assembler: Assembler, at: AsmPlace, gap: Gap): u64 {
  const x = gap.filling;
  switch (x.kind) {
    case FillingKind.Alignment: {
      return u64(gap.size);
    }
    case FillingKind.Jump: {
      const condition = x.condition;
      const to = x.to;
      const distance: i64 | null = distanceFrom(assembler, at, assemblerResolve(assembler, to));
      if (distance !== null && gap.size === 2 && layoutFits(wrapI64(distance - 2n), 8)) return 2n;
      return 5n + u64(bitOf(condition !== null));
    }
    case FillingKind.Repeated: {
      const count = x.count;
      const with_ = x.with_;
      return assemblerBytesOf(asmValueKnown(assemblerResolve(assembler, count)) ?? i64(0), with_);
    }
    case FillingKind.Leb128: {
      const value = x.value;
      const isSigned = x.isSigned;
      const number: i64 = asmValueKnown(assemblerResolve(assembler, value)) ?? i64(0);
      return u64(layoutLeb128(number, isSigned).length);
    }
  }
}

/** Of the sections, those with the same name one behind another. */
export function order(assembler: Assembler): Gc<usize[]> {
  const end = assembler.sections.length;
  const all: Gc<usize[]> = [];
  for (let item = 0; item < end; item++) {
    all.push(item);
  }
  sortIndices(all, (i: usize): u64 => {
    const it = assembler.sections[i];
    return wrapU64(u64(it.first) << 16n) | wrapU64(wrapI64(i64(it.subsection) - -0x8000n));
  });
  return all;
}

export function addUp(assembler: Assembler, order: usize[]): void {
  let first: u32 = 0xffffffff;
  let end: u64 = 0n;
  for (const item of order) {
    const it = assembler.sections[item];
    let total: u64 = 0n;
    for (const gap of it.gaps) {
      const x = gap.filling;
      if (x.kind === FillingKind.Alignment) {
        const to = x.to;
        const most = x.most;
        gap.size = bytesToAlign(u64(gap.offset) + total, to, most);
      }
      total += u64(gap.size);
      gap.total = total;
    }
    const old = first;
    first = it.first;
    if (old !== it.first) end = 0n;
    it.start = nextMultipleOfU64(end, u64(it.align));
    end = it.start + asmSectionSize(it);
    if (end > u64(ASM_MOST_BYTES)) throw new ThrownString("the section is too large");
  }
}

export function assemblerLayOut(assembler: Assembler, order: usize[]): void {
  assembler.isLaidOut = true;
  for (let i = 0; i < MOST_ROUNDS; i++) {
    addUp(assembler, order);
    let isSettled: boolean = true;
    const end = assembler.sections.length;
    for (let section = 0; section < end; section++) {
      const end2 = assembler.sections[section].gaps.length;
      for (let i2 = 0; i2 < end2; i2++) {
        const gap = assembler.sections[section].gaps[i2];
        const at = new AsmPlace(section, i2, gap.offset);
        const size = int(minU64(sizeOfGap(assembler, at, gap), u64(ASM_MOST_BYTES) + 1n));
        const old = assembler.sections[section].gaps[i2].size;
        assembler.sections[section].gaps[i2].size = size;
        isSettled &&= size === old;
      }
    }
    if (isSettled) return;
  }
  throw new ThrownString("the sizes of what has been assembled depend on each other");
}

export function fillGap(assembler: Assembler, bytes: Buf, at: AsmPlace): void {
  const gap = assembler.sections[at.section].gaps[at.gaps];
  const size = gap.size;
  const origin = gap.origin;
  assembler.origin = origin;
  const number = (value: AsmValue): i64 => {
    const x: i64 | null = asmValueKnown(assemblerResolve(assembler, value));
    if (x === null) throw new ThrownString("constant expected");
    return x;
  };
  const x = gap.filling;
  switch (x.kind) {
    case FillingKind.Alignment: {
      const with_ = x.with_;
      fill(bytes, size, with_, assembler.target);
      break;
    }
    case FillingKind.Repeated: {
      const count = x.count;
      const with_ = x.with_;
      number(count);
      fill(bytes, size, with_, assembler.target);
      break;
    }
    case FillingKind.Leb128: {
      const value = x.value;
      const isSigned = x.isSigned;
      const buffer = layoutLeb128(number(value), isSigned);
      bytes.add(buffer.bytes());
      break;
    }
    case FillingKind.Jump: {
      const condition = x.condition;
      const value = x.to;
      const x2: [u32, Field] = writeJump(bytes, condition, size === 2);
      const ahead = x2[0];
      const field: Field = x2[1];
      const at6 = new AsmPlace(at.section, at.gaps, at.offset + ahead);
      assembler.blanks.push(new Blank(at6, field, value, origin));
      break;
    }
  }
}

export function assemblerContentsOf(assembler: Assembler, section: usize, bytes: Buf): void {
  const old = assembler.sections[section].bytes;
  assembler.sections[section].bytes = new Buf();
  let from: usize = 0;
  const end = assembler.sections[section].gaps.length;
  for (let i = 0; i < end; i++) {
    const offset = assembler.sections[section].gaps[i].offset;
    bytes.add(old.room.subarray(from, offset));
    from = offset;
    fillGap(assembler, bytes, new AsmPlace(section >>> 0, i, offset));
  }
  bytes.add(old.room.subarray(from, old.length));
}

export function assemblerUnknown(assembler: Assembler, symbol: u32): string {
  const name: Bytes = nameOf(assembler, symbol);
  if (name.length === 0) return "this is no address, or a label is missing";
  return `"${latin1(name)}" is not defined`;
}

export function isPrivate(assembler: Assembler, name: Bytes): boolean {
  return startsWithText(name, ".L");
}

export function describe(assembler: Assembler, symbol: u32, into: Output): usize {
  const x = into.indexOf[symbol];
  if (x >= 1) {
    const known = x - 1;
    return known;
  }
  const name: Bytes = nameOf(assembler, symbol);
  const it = assembler.symbols[symbol];
  let binding: Binding = it.binding;
  const x2 = it.meaning;
  let place: ObjectPlace;
  switch (x2.kind) {
    case MeaningKind.Label: {
      const at = x2.value;
      const x3: [u32, u64] = firstAndOffset(assembler, at);
      const first = x3[0];
      const offset: u64 = x3[1];
      place = { kind: ObjectPlaceKind.In, section: first, offset };
      break;
    }
    case MeaningKind.Common: {
      const size = x2.size;
      const align = x2.align;
      place = { kind: ObjectPlaceKind.Common, size, align };
      break;
    }
    case MeaningKind.Unknown: {
      if (name.length === 0 || (isPrivate(assembler, name) && assembler.within === Within.File))
        throw new ThrownString(assemblerUnknown(assembler, symbol));
      if (name[0] === GIVEN && assembler.within === Within.Function) {
        const x3: Wide | null = parseNumber(name.subarray(2));
        const number = int((x3 !== null ? x3 : new Wide(0n, 0n)).low & 0xffffffffn);
        const x4 = name[1];
        if (x4 === ch("g")) {
          place = { kind: ObjectPlaceKind.InProgram, first: number, second: 0 };
        } else if (x4 === ch("l")) {
          place = { kind: ObjectPlaceKind.OfLabel, value: number };
        } else {
          place = { kind: ObjectPlaceKind.OfOperand, value: number };
        }
        break;
      }
      binding = binding === Binding.Weak ? binding : Binding.Global;
      place = { kind: ObjectPlaceKind.Undefined };
      break;
    }
    case MeaningKind.Equal:
    case MeaningKind.Computed: {
      const value = assemblerResolve(assembler, asmValueOfSymbol(symbol));
      const number: i64 | null = asmValueKnown(value);
      const x3 = assembler.symbols[value.plus].meaning;
      if (number !== null) {
        place = { kind: ObjectPlaceKind.Absolute, value: wrapU64(number) };
      } else {
        if (value.minus !== 0 || value.plus === symbol) throw new ThrownString(assemblerUnknown(assembler, symbol));
        if (x3.kind === MeaningKind.Label) {
          const at = x3.value;
          const x4: [u32, u64] = firstAndOffset(assembler, at);
          const first = x4[0];
          const offset: u64 = x4[1];
          const offset2: u64 = wrapU64(offset + wrapU64(value.number));
          place = { kind: ObjectPlaceKind.In, section: first, offset: offset2 };
        } else if (x3.kind === MeaningKind.Unknown) {
          place = { kind: ObjectPlaceKind.SameAs, first: describe(assembler, value.plus, into), second: value.number };
        } else {
          throw new ThrownString(assemblerUnknown(assembler, symbol));
        }
      }
      break;
    }
  }
  const prefix: Bytes = targetPrefixOfLabels(assembler.target);
  const name2 = name.length >= 1 && name[0] === GIVEN ? new Buf() : Buf.of(stripPrefixBytes(name, prefix) ?? name);
  into.object.symbols.push(new OwnSymbol(name2, binding, place));
  into.indexOf[symbol] = into.object.symbols.length;
  return into.object.symbols.length - 1;
}

export function fillIn(assembler: Assembler, blank: Blank, into: Output): void {
  const x: [u32, u64] = firstAndOffset(assembler, blank.at);
  const section = x[0];
  const offset: u64 = x[1];
  let value: AsmValue = assemblerResolve(assembler, blank.value);
  let field: Field = blank.field;
  if (field.kind === FieldKind.NumberOrAddress && asmValueKnown(value) === null) {
    const all = into.object.sections[section].bytes;
    loadAddress(all.room.subarray(usizeOf(offset) - 3, all.length));
    field = { kind: FieldKind.Operand32, ahead: 3, behind: 4 };
  }
  const x2 = field;
  let behind: i64;
  switch (x2.kind) {
    case FieldKind.Operand32: {
      const behind2 = x2.behind;
      behind = i64(behind2);
      break;
    }
    case FieldKind.Branch32: {
      behind = 4n;
      break;
    }
    case FieldKind.Branch8: {
      behind = 1n;
      break;
    }
    default: {
      behind = 0n;
    }
  }
  const write = (into2: Output, number: i64, size: usize): void => {
    const bytes = into2.object.sections[section].bytes;
    const from = usizeOf(offset);
    const to = usizeOf(offset) + size;
    if (!(from <= to && to <= bytes.length)) throw new ThrownString("this holds nothing but zeros");
    const room: Bytes = bytes.room.subarray(from, to);
    room.set(bytesOf64(wrapU64(number)).subarray(0, size));
    const x3 = size === 8 || layoutFits(number, (size >>> 0) * 8 + 1);
    if (x3) return;
    throw new ThrownString(`${number} does not fit`);
  };
  const x3: i64 | null = distanceFrom(assembler, blank.at, value);
  const distance: i64 | null = x3 !== null ? wrapI64(x3 - behind) : null;
  let kind: RelocationKind;
  let isIndirect: boolean;
  const x4 = field;
  const number: i64 | null = asmValueKnown(value);
  if (x4.kind === FieldKind.Bytes && number !== null) {
    const size = x4.value;
    write(into, number, size);
    return;
  }
  if ((x4.kind === FieldKind.Operand32 || x4.kind === FieldKind.NumberOrAddress) && number !== null) {
    write(into, number, 4);
    return;
  }
  if (number !== null) throw new ThrownString("unsupported: a fixed address");
  if ((x4.kind === FieldKind.Operand32 || x4.kind === FieldKind.Branch32) && distance !== null) {
    write(into, distance, 4);
    return;
  }
  if (x4.kind === FieldKind.Branch8 && distance !== null && layoutFits(distance, 8)) {
    write(into, distance, 1);
    return;
  }
  if (x4.kind === FieldKind.Branch8) throw new ThrownString("the target is out of reach");
  if (x4.kind === FieldKind.Bytes && x4.value === 8) {
    kind = RelocationKind.Address64;
    isIndirect = false;
  } else if (x4.kind === FieldKind.Bytes && x4.value === 4 && value.part === Part.FromStartOfProgram) {
    kind = RelocationKind.Offset32;
    isIndirect = false;
  } else if (x4.kind === FieldKind.Bytes && x4.value === 4) {
    kind = RelocationKind.Address32;
    isIndirect = false;
  } else {
    if (x4.kind === FieldKind.Bytes || x4.kind === FieldKind.NumberOrAddress) throw new ThrownString("constant expected");
    if (x4.kind === FieldKind.Operand32 && value.part === Part.Word) {
      kind = RelocationKind.Near32;
      isIndirect = true;
    } else if (x4.kind === FieldKind.Operand32) {
      const ahead = x4.ahead;
      const place: ObjectPlace = { kind: ObjectPlaceKind.In, section, offset: offset - u64(ahead) };
      into.object.symbols.push(new OwnSymbol(new Buf(), Binding.Local, place));
      kind = RelocationKind.Operand32;
      isIndirect = false;
    } else if (x4.kind === FieldKind.Branch32) {
      kind = RelocationKind.Branch32;
      isIndirect = false;
    } else {
      if (x4.kind === FieldKind.OfInstruction && distance !== null) {
        const kind2 = x4.value;
        if (!(kind2 === RelocationKind.Page21 || kind2 === RelocationKind.OffsetInPage)) {
          const bytes = into.object.sections[section].bytes;
          aim(bytes.room.subarray(usizeOf(offset), bytes.length), kind2, distance);
          return;
        }
      }
      if (!(x4.kind === FieldKind.OfInstruction)) unreachable();
      const kind2 = x4.value;
      kind = kind2;
      isIndirect = false;
    }
  }
  const x6 = value.part;
  isIndirect ||= x6 === Part.Word || x6 === Part.PageOfWord || x6 === Part.OffsetOfWordInPage;
  value = value.withNumber(wrapI64(value.number - behind));
  const relocate = (into2: Output, kind2: RelocationKind, isIndirect2: boolean, symbol: u32, addend: i64): void => {
    const symbol2 = describe(assembler, symbol, into2);
    const pending = new Pending(offset, kind2, isIndirect2, symbol2, addend);
    into2.object.sections[section].relocations.push(pending);
  };
  if (value.minus !== 0) {
    let isLong: boolean;
    if ((kind === RelocationKind.Address32 || kind === RelocationKind.Address64) && value.plus !== 0) {
      isLong = kind === RelocationKind.Address64;
    } else {
      throw new ThrownString("this is no address");
    }
    const distance2: i64 | null = distanceFrom(assembler, blank.at, asmValueOfSymbol(value.minus));
    if (distance2 !== null) {
      value = value.withNumber(wrapI64(value.number - distance2));
      kind = isLong ? RelocationKind.Distance64 : RelocationKind.Near32;
    } else {
      write(into, value.number, isLong ? 8 : 4);
      value = value.withNumber(0n);
      const subtract = isLong ? RelocationKind.Subtract64 : RelocationKind.Subtract32;
      relocate(into, subtract, false, value.minus, 0n);
      kind = isLong ? RelocationKind.Add64 : RelocationKind.Add32;
    }
  } else if (kind === RelocationKind.Address32 && isIndirect) {
    kind = RelocationKind.Near32;
  }
  relocate(into, kind, isIndirect, value.plus, value.number);
}

export function assemblerFinish(assembler: Assembler): Assembled {
  if (assembler.collected !== null) throw new ThrownString("there is no .endm or .endr");
  if (assembler.conditions.length !== 0) throw new ThrownString("there is no .endif");
  const end = assembler.sections.length;
  for (let section = 0; section < end; section++) {
    assembler.current = section;
    placeLiterals(assembler);
  }
  const order2: Gc<usize[]> = order(assembler);
  assemblerLayOut(assembler, order2);
  encodeWhatWasLate(assembler);
  const output = new Output(assembledDefault(), filled<u32>(assembler.symbols.length, 0));
  const old = assembler.libraries;
  assembler.libraries = [];
  output.object.libraries = old;
  const old2 = assembler.alternates;
  assembler.alternates = [];
  output.object.alternates = old2;
  for (let i = 0; i < assembler.sections.length; i++) {
    const it = assembler.sections[i];
    output.object.sections.push(
      new OwnSection(it.name.clone(), it.first === i ? it.contents : Contents.Ignored, new Buf(), 0n, 1n, it.group.clone(), []),
    );
  }
  for (const item of order2) {
    const it = assembler.sections[item];
    const at = it.first;
    const whole = output.object.sections[at];
    const next: u64 = maxU64(whole.align, u64(it.align));
    whole.size = it.start + asmSectionSize(it);
    whole.align = next;
    if (!it.holdsZeros && (it.contents !== Contents.Ignored || isText(it.name.bytes(), ".drectve"))) {
      const x = it.contents;
      const with_: AsmPattern =
        x === Contents.Code ? { kind: AsmPatternKind.NoOperation } : { kind: AsmPatternKind.Number, value: 0n, size: 1 };
      const room = usizeOf(it.start) - whole.bytes.length;
      fill(whole.bytes, room, with_, assembler.target);
      assemblerContentsOf(assembler, item, whole.bytes);
    }
  }
  const old3 = assembler.blanks;
  assembler.blanks = [];
  for (const blank of old3) {
    assembler.origin = blank.origin;
    if (assembler.sections[blank.at.section].contents !== Contents.Ignored) fillIn(assembler, blank, output);
  }
  const end2 = assembler.symbols.length;
  for (let symbol = 1; symbol < end2; symbol++) {
    const it = assembler.symbols[symbol];
    let holds = it.name[1] !== 0;
    if (holds) {
      const x2 = it.meaning;
      let x: boolean;
      if (x2.kind === MeaningKind.Label) {
        x = assembler.within !== Within.File;
      } else if (x2.kind === MeaningKind.Equal && assembler.within === Within.Unit) {
        const value = assemblerResolve(assembler, asmValueOfSymbol(symbol));
        x = asmValueKnown(value) !== null || (value.minus === 0 && value.plus !== symbol);
      } else {
        x = false;
      }
      holds = x;
    }
    const isForC = holds;
    let holds2 = isForC;
    if (!holds2) {
      let holds3 = it.binding !== Binding.Local;
      if (holds3) {
        const x2 = it.meaning;
        holds3 = x2.kind !== MeaningKind.Unknown;
      }
      holds2 = holds3;
    }
    if (holds2) describe(assembler, symbol, output);
  }
  return output.object;
}
