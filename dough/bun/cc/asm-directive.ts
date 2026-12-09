// Made by tools/from-rust/cc.sh.
import { ch, i64, int, latin1, u64, wrapU64 } from "dough";
import { USIZE_MAX } from "../rust/core.ts";
import { NOTHING, endsWithText, isSame, isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { bytesOf64, indexOfChar, stripPrefixBytes } from "../rust/buf.ts";
import { positionFrom } from "../rust/lists.ts";
import { isPowerOfTwoU64, maxI64, minI64, nextPowerOfTwo, parseF64, unboundedShlI64 } from "../rust/integers.ts";
import { Arch, AsmPatternKind, AsmSection, AsmText, AsmValue, Assembler, Binding } from "./records.ts";
import type { AsmPattern } from "./records.ts";
import { Contents } from "./records-2.ts";
import { MeaningKind } from "./records-4.ts";
import { Part } from "./records-5.ts";
import { ThrownString, Version, Within } from "./records-8.ts";
import {
  BYTES_2C,
  BYTES_2E_BSS,
  BYTES_2E_CRT,
  BYTES_2E_CTORS,
  BYTES_2E_DATA,
  BYTES_2E_DTORS,
  BYTES_2E_FINI,
  BYTES_2E_FINI__ARRAY,
  BYTES_2E_INIT,
  BYTES_2E_INIT__ARRAY,
  BYTES_2E_PDATA,
  BYTES_2E_PREINIT__ARRAY,
  BYTES_2E_RDATA,
  BYTES_2E_RODATA,
  BYTES_2E_TBSS,
  BYTES_2E_TDATA,
  BYTES_2E_TEXT,
  BYTES_2E_TLS,
  BYTES_2E_XDATA,
} from "./literals.ts";
import { STATEMENT_TABLE } from "./tables.ts";
import { asmTextEat, asmTextExpect, asmTextIsOver, asmTextItem, asmTextName, asmTextPeek, asmTextString, asmTextTake } from "./asm-text.ts";
import { align, assemblerRepeat } from "./asm-layout.ts";
import { asmValueOfNumber, asmValueOfSymbol, assemblerNumber, expression } from "./asm-expr.ts";
import { versionOf } from "./object.ts";
import { assemblerEmit, assemblerLabel, emitValue, section, symbol } from "./asm.ts";

export function directiveHas(flags: Bytes, flag: u8): boolean {
  return indexOfChar(flags, flag) !== null;
}

/** The contents, and whether those are zeros. */
export function usualFor(name: Bytes): [Contents, boolean] {
  const is = (start: Bytes): boolean => {
    const x: Bytes | null = stripPrefixBytes(name, start);
    return x !== null && (x.length === 0 || (x.length >= 1 && (x[0] === ch(".") || x[0] === ch("$"))));
  };
  if (is(BYTES_2E_TEXT) || is(BYTES_2E_INIT) || is(BYTES_2E_FINI) || isText(name, "__TEXT,__text")) return [Contents.Code, false];
  if (is(BYTES_2E_BSS) || isText(name, "__DATA,__bss") || isText(name, "__DATA,__common")) return [Contents.Data, true];
  if (is(BYTES_2E_TDATA) || is(BYTES_2E_TBSS) || is(BYTES_2E_TLS) || startsWithText(name, "__DATA,__thread"))
    return [Contents.ForEachThread, false];
  if (is(BYTES_2E_PDATA)) return [Contents.Functions, false];
  if (isText(name, ".eh_frame")) return [Contents.Frames, false];
  if (is(BYTES_2E_RODATA) || is(BYTES_2E_RDATA) || is(BYTES_2E_XDATA) || startsWithText(name, "__TEXT,"))
    return [Contents.Constants, false];
  let holds = is(BYTES_2E_DATA) || startsWithText(name, "__DATA");
  if (!holds) {
    const all: Bytes[] = [
      BYTES_2E_INIT__ARRAY,
      BYTES_2E_FINI__ARRAY,
      BYTES_2E_PREINIT__ARRAY,
      BYTES_2E_CTORS,
      BYTES_2E_DTORS,
      BYTES_2E_CRT,
    ];
    holds = all.some(x => is(x));
  }
  if (holds) return [Contents.Data, false];
  return [Contents.Ignored, false];
}

export function parseFloat(text: Bytes): raw64 | null {
  let isNegative: boolean;
  let text2: Bytes;
  if (text.length >= 1 && (text[0] === ch("-") || text[0] === ch("+"))) {
    const sign = text[0];
    const rest: Bytes = text.subarray(1);
    isNegative = sign === ch("-");
    text2 = rest;
  } else {
    isNegative = false;
    text2 = text;
  }
  let text3: Bytes;
  if (
    text2.length >= 2 &&
    text2[0] === ch("0") &&
    (text2[1] === ch("f") ||
      text2[1] === ch("F") ||
      text2[1] === ch("d") ||
      text2[1] === ch("D") ||
      text2[1] === ch("r") ||
      text2[1] === ch("R"))
  ) {
    const rest: Bytes = text2.subarray(2);
    text3 = rest;
  } else {
    text3 = text2;
  }
  const x: raw64 | null = parseF64(latin1(text3));
  if (x === null) return null;
  return isNegative ? -x : x;
}

export function fromBase64(text: Bytes): Buf | null {
  const all = new Buf();
  let bits: u32 = 0;
  let count: i32 = 0;
  for (const c of text) {
    if (!!(c === 34 || c === 61)) continue;
    let digit: u8;
    switch (c) {
      case ch("A"):
      case ch("B"):
      case ch("C"):
      case ch("D"):
      case ch("E"):
      case ch("F"):
      case ch("G"):
      case ch("H"):
      case ch("I"):
      case ch("J"):
      case ch("K"):
      case ch("L"):
      case ch("M"):
      case ch("N"):
      case ch("O"):
      case ch("P"):
      case ch("Q"):
      case ch("R"):
      case ch("S"):
      case ch("T"):
      case ch("U"):
      case ch("V"):
      case ch("W"):
      case ch("X"):
      case ch("Y"):
      case ch("Z"): {
        digit = c - ch("A");
        break;
      }
      case ch("a"):
      case ch("b"):
      case ch("c"):
      case ch("d"):
      case ch("e"):
      case ch("f"):
      case ch("g"):
      case ch("h"):
      case ch("i"):
      case ch("j"):
      case ch("k"):
      case ch("l"):
      case ch("m"):
      case ch("n"):
      case ch("o"):
      case ch("p"):
      case ch("q"):
      case ch("r"):
      case ch("s"):
      case ch("t"):
      case ch("u"):
      case ch("v"):
      case ch("w"):
      case ch("x"):
      case ch("y"):
      case ch("z"): {
        digit = c - ch("a") + 26;
        break;
      }
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"): {
        digit = c - ch("0") + 52;
        break;
      }
      case ch("+"): {
        digit = 62;
        break;
      }
      case ch("/"): {
        digit = 63;
        break;
      }
      default: {
        return null;
      }
    }
    bits = ((bits << 6) | digit) >>> 0;
    count = count + 6;
    if (count >= 8) {
      count -= 8;
      all.push((bits >>> count) & 255);
    }
  }
  return all;
}

export function switchTo(assembler: Assembler, name: Bytes, group: Bytes, subsection: i16, kind: [Contents, boolean]): void {
  const isSame2 = (it: AsmSection): boolean => isSame(it.name.bytes(), name) && isSame(it.group.bytes(), group);
  const known: usize | null = positionFrom(0, assembler.sections.length, i => {
    const it = assembler.sections[i];
    return isSame2(it) && it.subsection === subsection;
  });
  let x: usize;
  if (known !== null) {
    x = known;
  } else {
    const first: usize | null = positionFrom(0, assembler.sections.length, i => isSame2(assembler.sections[i]));
    const kind2: [Contents, boolean] = first !== null ? [assembler.sections[first].contents, assembler.sections[first].holdsZeros] : kind;
    const first2: usize | null = first !== null && (first !== 0 || assembler.within !== Within.Function) ? first : null;
    assembler.sections.push(
      new AsmSection(
        Buf.of(name),
        subsection,
        (first2 ?? assembler.sections.length) >>> 0,
        kind2[0],
        kind2[1],
        Buf.of(group),
        new Buf(),
        0,
        kind2[0] === Contents.Code && assembler.target === Arch.Arm64 ? 4 : 1,
        [],
        0n,
        [],
      ),
    );
    x = assembler.sections.length - 1;
  }
  const old = assembler.current;
  assembler.current = x >>> 0;
  assembler.previous = old;
}

export function switchToUsual(assembler: Assembler, name: Bytes): void {
  const onMacos: Bytes | null = null;
  const name2: Bytes = onMacos ?? name;
  switchTo(assembler, name2, NOTHING, 0, usualFor(name2));
}

export function numberOfSubsection(assembler: Assembler, t: AsmText): i16 {
  const x = assemblerNumber(assembler, t);
  if (!(x >= -0x8000n && x <= 0x7fffn)) throw new ThrownString("there is no such subsection");
  return int(x);
}

export function subsection(assembler: Assembler, t: AsmText): void {
  const number = numberOfSubsection(assembler, t);
  const it = section(assembler);
  const name = it.name.clone();
  const group = it.group.clone();
  switchTo(assembler, name.bytes(), group.bytes(), number, [Contents.Ignored, false]);
}

export function namedSection(assembler: Assembler, t: AsmText): void {
  const unquoted = (it: Bytes): Buf => {
    const all = new Buf();
    for (const item of it) {
      if (item === ch('"')) continue;
      all.push(item);
    }
    return all;
  };
  let name: Buf = unquoted(asmTextItem(t));
  let subsection: i16 = 0;
  const x2 = asmTextPeek(t);
  if (!(x2 === 34 || x2 === 35 || x2 === 0)) {
    subsection = numberOfSubsection(assembler, t);
    asmTextEat(t, ch(","));
  }
  const kind: [Contents, boolean] = usualFor(name.bytes());
  const group = new Buf();
  let kind2: [Contents, boolean] = kind;
  let group2: Buf = group;
  if (asmTextPeek(t) === ch('"')) {
    const flags: Bytes = asmTextItem(t);
    const isLoaded = directiveHas(flags, ch("a")) && !startsWithText(name.bytes(), ".note");
    const ofContents: Bytes = asmTextItem(t);
    const special = kind2[0];
    let contents: Contents;
    matched: {
      if (!isLoaded) {
        contents = Contents.Ignored;
        break matched;
      }
      switch (special) {
        case Contents.ForEachThread:
        case Contents.Functions:
        case Contents.Frames: {
          contents = special;
          break matched;
        }
      }
      if (directiveHas(flags, ch("T"))) {
        contents = Contents.ForEachThread;
        break matched;
      }
      if (directiveHas(flags, ch("x"))) {
        contents = Contents.Code;
        break matched;
      }
      if (directiveHas(flags, ch("w"))) {
        contents = Contents.Data;
        break matched;
      }
      contents = Contents.Constants;
    }
    kind2 = [contents, endsWithText(ofContents, "nobits")];
    if (directiveHas(flags, ch("M"))) asmTextItem(t);
    if (directiveHas(flags, ch("G"))) group2 = unquoted(asmTextItem(t));
  }
  asmTextTake(t, USIZE_MAX);
  if (startsWithText(name.bytes(), ".gnu.linkonce.")) group2 = name.clone();
  switchTo(assembler, name.bytes(), group2.bytes(), subsection, kind2);
}

export function forEachSymbol(assembler: Assembler, t: AsmText, binding: Binding): void {
  while (!asmTextIsOver(t)) {
    const symbol2 = symbol(assembler, asmTextName(t));
    assembler.symbols[symbol2].binding = binding;
    asmTextEat(t, ch(","));
  }
}

export function nameVersion(assembler: Assembler, t: AsmText): void {
  const name: Bytes = asmTextName(t);
  asmTextExpect(t, ch(","));
  const x: [Bytes, Version] = versionOf(asmTextItem(t));
  const plain: Bytes = x[0];
  const version = x[1];
  t.rest = STATEMENT_TABLE;
  if (!isSame(plain, name)) {
    if (version === Version.Default) {
      const alias = symbol(assembler, plain);
      const value = asmValueOfSymbol(symbol(assembler, name));
      const it = assembler.symbols[alias];
      it.binding = Binding.Global;
      it.meaning = { kind: MeaningKind.Equal, value };
    } else {
      assembler.alternates.push([Buf.of(name), Buf.of(plain)]);
    }
  }
}

export function values(assembler: Assembler, t: AsmText, size: u8, part: Part | null): void {
  while (!asmTextIsOver(t)) {
    const value = expression(assembler, t);
    const part2 = part ?? value.part;
    emitValue(assembler, new AsmValue(value.plus, value.minus, value.number, part2), size);
    if (!asmTextEat(t, ch(","))) break;
  }
}

export function forEachItem(assembler: Assembler, t: AsmText, bytesOf2: (a: Bytes) => Buf | null): void {
  while (!asmTextIsOver(t)) {
    const x: Buf | null = bytesOf2(asmTextItem(t));
    if (x === null) throw new ThrownString("bad number");
    assemblerEmit(assembler, x.bytes());
  }
}

export function strings(assembler: Assembler, t: AsmText, bytesOfCharacter: usize, endsWithZero: boolean): void {
  while (!asmTextIsOver(t)) {
    const all = asmTextString(t);
    while (asmTextPeek(t) === ch('"') && endsWithZero) {
      const buffer = asmTextString(t);
      all.add(buffer.bytes());
    }
    if (endsWithZero) all.push(0);
    for (const c of all.bytes()) {
      assemblerEmit(assembler, bytesOf64(u64(c)).subarray(0, bytesOfCharacter));
    }
    asmTextEat(t, ch(","));
  }
}

/** Behind a comma, unless it is left out. */
export function optionalNumber(assembler: Assembler, t: AsmText): i64 | null {
  let holds = !asmTextEat(t, ch(","));
  if (!holds) {
    const x2 = asmTextPeek(t);
    holds = x2 === 44 || x2 === 0;
  }
  if (holds) return null;
  const x: i64 = assemblerNumber(assembler, t);
  return x;
}

export function assemblerAlignment(assembler: Assembler, number: i64, isPower: boolean): u32 {
  const bytes: i64 = isPower ? unboundedShlI64(1n, int(number & 0xffffffffn)) : maxI64(number, 1n);
  const x = isPowerOfTwoU64(wrapU64(bytes)) && wrapU64(bytes) <= 0x200000n;
  if (x) return int(bytes & 0xffffffffn);
  throw new ThrownString("bad alignment");
}

export function alignAsTold(assembler: Assembler, t: AsmText, isPower: boolean, size: u8): void {
  const number: i64 = asmTextIsOver(t) ? i64(0) : assemblerNumber(assembler, t);
  const to = assemblerAlignment(assembler, number, isPower);
  const value: i64 | null = optionalNumber(assembler, t);
  const most: i64 | null = optionalNumber(assembler, t);
  const isCode = section(assembler).contents === Contents.Code;
  const with_: AsmPattern =
    value === null && isCode
      ? { kind: AsmPatternKind.NoOperation }
      : value !== null && value === 144n && isCode && size === 1 && assembler.target === Arch.X64
        ? { kind: AsmPatternKind.NoOperation }
        : { kind: AsmPatternKind.Number, value: wrapU64(value ?? i64(0)), size };
  align(assembler, to, most !== null ? int(most & 0xffffffffn) : 0xffffffff, with_);
}

export function assemblerReserve(assembler: Assembler, name: Bytes, size: i64, align2: u32): void {
  align(assembler, align2, 0xffffffff, { kind: AsmPatternKind.Number, value: 0n, size: 1 });
  assemblerLabel(assembler, name);
  assemblerRepeat(assembler, asmValueOfNumber(size), { kind: AsmPatternKind.Number, value: 0n, size: 1 });
}

export function common(assembler: Assembler, t: AsmText, isLocal: boolean): void {
  const name: Bytes = asmTextName(t);
  asmTextExpect(t, ch(","));
  const size: i64 = assemblerNumber(assembler, t);
  const number: i64 | null = optionalNumber(assembler, t);
  const align =
    number !== null ? assemblerAlignment(assembler, number, false) : nextPowerOfTwo(int(minI64(maxI64(size, 1n), 16n) & 0xffffffffn));
  const symbol2 = symbol(assembler, name);
  if (!isLocal && !assembler.declaredLocal.includes(symbol2)) {
    const it = assembler.symbols[symbol2];
    it.meaning = { kind: MeaningKind.Common, size: wrapU64(size), align };
    it.binding = Binding.Global;
    return;
  }
  const sections = assembler.current;
  const sections2 = assembler.previous;
  switchToUsual(assembler, BYTES_2E_BSS);
  assemblerReserve(assembler, name, size, align);
  assembler.current = sections;
  assembler.previous = sections2;
}

export function zeroFill(assembler: Assembler, t: AsmText): void {
  const section = concat(asmTextItem(t), BYTES_2C, asmTextItem(t));
  const sections = assembler.current;
  const sections2 = assembler.previous;
  switchTo(assembler, section.bytes(), NOTHING, 0, [Contents.Data, true]);
  if (!asmTextIsOver(t)) {
    const name: Bytes = asmTextName(t);
    const size: i64 = optionalNumber(assembler, t) ?? i64(0);
    const align: i64 = optionalNumber(assembler, t) ?? i64(0);
    assemblerReserve(assembler, name, size, assemblerAlignment(assembler, align, true));
  }
  assembler.current = sections;
  assembler.previous = sections2;
}
