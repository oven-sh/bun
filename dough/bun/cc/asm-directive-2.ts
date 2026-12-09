// Made by tools/from-rust/cc.sh.
import { bitsOf, bitsOf32, ch, i64, int, latin1, u64, wrapU64 } from "dough";
import { USIZE_MAX } from "../rust/core.ts";
import { isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { bytesOf32, bytesOf64, memmem, stripPrefix } from "../rust/buf.ts";
import { Wide, bytesOf128 } from "../rust/wide.ts";
import { maxI64, minI64, usizeOf } from "../rust/integers.ts";
import { refuse } from "./own/host.ts";
import { Arch, AsmPatternKind, AsmPlace, AsmText, AsmValue, Assembler, Binding } from "./records.ts";
import type { AsmPattern } from "./records.ts";
import { Contents } from "./records-2.ts";
import { MacrosBlockKind, MeaningKind } from "./records-4.ts";
import { Operator, Part } from "./records-5.ts";
import { ThrownString } from "./records-8.ts";
import { BYTES_2E_FRAMEWORK, BYTES_INDIRECT__FUNCTION } from "./literals.ts";
import {
  asmTextEat,
  asmTextExpect,
  asmTextIsOver,
  asmTextItem,
  asmTextName,
  asmTextString,
  asmTextTake,
  asmTextWord,
  lowerDeref,
  newLower,
} from "./asm-text.ts";
import {
  alignAsTold,
  common,
  forEachItem,
  forEachSymbol,
  fromBase64,
  nameVersion,
  namedSection,
  optionalNumber,
  parseFloat,
  strings,
  subsection,
  switchToUsual,
  values,
  zeroFill,
} from "./asm-directive.ts";
import { assemblerLeb128, assemblerRepeat, placeLiterals } from "./asm-layout.ts";
import { arm64StateForgetAlias } from "./asm-arm64.ts";
import { asmValueKnown, asmValueOfNumber, asmValueOfSymbol, assemblerNumber, combine, expression, parseNumber } from "./asm-expr.ts";
import { assemblerConditional, beginBlock, nested, purgeMacro } from "./asm-macros.ts";
import {
  assemblerAssign,
  assemblerEmit,
  assemblerHere,
  assemblerIsDefined,
  assemblerPlace,
  nameless,
  section,
  symbol,
  withoutMarks,
} from "./asm.ts";

export function assemblerDirective(assembler: Assembler, name: Bytes, t: AsmText, reader: (a: Bytes) => Buf | null): void {
  const isX64 = assembler.target === Arch.X64;
  const file = (t2: AsmText, reader2: (a: Bytes) => Buf | null): Buf => {
    const path = asmTextString(t2);
    const x: Buf | null = reader2(path.bytes());
    if (x === null) {
      throw new ThrownString(`could not read "${latin1(path.bytes())}"`);
    }
    return x;
  };
  if (
    (isText(name, ".byte") ||
      isText(name, ".short") ||
      isText(name, ".hword") ||
      isText(name, ".value") ||
      isText(name, ".word") ||
      isText(name, ".long") ||
      isText(name, ".quad") ||
      isText(name, ".xword") ||
      isText(name, ".2byte") ||
      isText(name, ".4byte") ||
      isText(name, ".8byte") ||
      isText(name, ".uleb128") ||
      isText(name, ".sleb128") ||
      isText(name, ".secrel32") ||
      isText(name, ".secidx")) &&
    section(assembler).contents === Contents.Ignored
  ) {
    asmTextTake(t, USIZE_MAX);
  } else if (isText(name, ".byte") || isText(name, ".dc.b")) {
    values(assembler, t, 1, null);
  } else if (
    isText(name, ".short") ||
    isText(name, ".hword") ||
    isText(name, ".value") ||
    isText(name, ".2byte") ||
    isText(name, ".dc.w")
  ) {
    values(assembler, t, 2, null);
  } else if (isText(name, ".word")) {
    values(assembler, t, isX64 ? 2 : 4, null);
  } else if (isText(name, ".long") || isText(name, ".int") || isText(name, ".4byte") || isText(name, ".inst") || isText(name, ".dc.l")) {
    values(assembler, t, 4, null);
  } else if (isText(name, ".quad") || isText(name, ".8byte") || isText(name, ".xword") || isText(name, ".dword") || isText(name, ".dc.a")) {
    values(assembler, t, 8, null);
  } else if (isText(name, ".rva")) {
    values(assembler, t, 4, Part.FromStartOfProgram);
  } else if (isText(name, ".octa")) {
    forEachItem(assembler, t, (it: Bytes): Buf | null => {
      const x: Wide | null = parseNumber(it);
      if (x === null) return null;
      return Buf.of(bytesOf128(x));
    });
  } else if (isText(name, ".float") || isText(name, ".single") || isText(name, ".dc.s")) {
    forEachItem(assembler, t, (it: Bytes): Buf | null => {
      const x: raw64 | null = parseFloat(it);
      if (x === null) return null;
      return Buf.of(bytesOf32(bitsOf32(Math.fround(x))));
    });
  } else if (isText(name, ".double") || isText(name, ".dc.d")) {
    forEachItem(assembler, t, (it: Bytes): Buf | null => {
      const x: raw64 | null = parseFloat(it);
      if (x === null) return null;
      return Buf.of(bytesOf64(bitsOf(x)));
    });
  } else if (isText(name, ".ascii")) {
    strings(assembler, t, 1, false);
  } else if (isText(name, ".asciz") || isText(name, ".string") || isText(name, ".string8")) {
    strings(assembler, t, 1, true);
  } else if (isText(name, ".string16")) {
    strings(assembler, t, 2, true);
  } else if (isText(name, ".string32")) {
    strings(assembler, t, 4, true);
  } else if (isText(name, ".string64")) {
    strings(assembler, t, 8, true);
  } else if (isText(name, ".base64")) {
    forEachItem(assembler, t, fromBase64);
  } else if (isText(name, ".uleb128") || isText(name, ".sleb128")) {
    while (!asmTextIsOver(t)) {
      const value = expression(assembler, t);
      assemblerLeb128(assembler, value, isText(name, ".sleb128"));
      asmTextEat(t, ch(","));
    }
  } else if (isText(name, ".skip") || isText(name, ".space") || isText(name, ".zero") || isText(name, ".ds.b")) {
    const count = expression(assembler, t);
    const value: u64 = wrapU64(optionalNumber(assembler, t) ?? i64(0));
    assemblerRepeat(assembler, count, { kind: AsmPatternKind.Number, value, size: 1 });
  } else if (isText(name, ".nops")) {
    const count = expression(assembler, t);
    optionalNumber(assembler, t);
    assemblerRepeat(assembler, count, { kind: AsmPatternKind.NoOperation });
  } else if (isText(name, ".fill")) {
    const count = expression(assembler, t);
    const size = int(minI64(maxI64(optionalNumber(assembler, t) ?? i64(1), 0n), 8n) & 255n);
    const value: u64 = u64(int((optionalNumber(assembler, t) ?? i64(0)) & 0xffffffffn));
    assemblerRepeat(assembler, count, { kind: AsmPatternKind.Number, value, size });
  } else if (isText(name, ".org")) {
    const end = expression(assembler, t);
    const value: i64 = optionalNumber(assembler, t) ?? i64(0);
    fillUpTo(assembler, end, wrapU64(value));
  } else if (isText(name, ".align")) {
    alignAsTold(assembler, t, !isX64, 1);
  } else if (isText(name, ".p2align")) {
    alignAsTold(assembler, t, true, 1);
  } else if (isText(name, ".prefalign")) {
    alignAsTold(assembler, new AsmText(asmTextItem(new AsmText(asmTextTake(t, USIZE_MAX)))), true, 1);
  } else if (isText(name, ".p2alignw")) {
    alignAsTold(assembler, t, true, 2);
  } else if (isText(name, ".p2alignl")) {
    alignAsTold(assembler, t, true, 4);
  } else if (isText(name, ".balign")) {
    alignAsTold(assembler, t, false, 1);
  } else if (isText(name, ".balignw")) {
    alignAsTold(assembler, t, false, 2);
  } else if (isText(name, ".balignl")) {
    alignAsTold(assembler, t, false, 4);
  } else if (isText(name, ".incbin")) {
    const bytes = file(t, reader);
    const from = usizeOf(wrapU64(optionalNumber(assembler, t) ?? i64(0)));
    if (!(from <= bytes.length)) throw new ThrownString("the file is not that long");
    const rest: Bytes = bytes.room.subarray(from, bytes.length);
    const x: i64 | null = optionalNumber(assembler, t);
    const count = x !== null ? usizeOf(wrapU64(x)) : rest.length;
    if (!(count <= rest.length)) throw new ThrownString("the file is not that long");
    assemblerEmit(assembler, rest.subarray(0, count));
  } else if (isText(name, ".include")) {
    nested(assembler, withoutMarks(file(t, reader)).bytes(), reader);
  } else if (isText(name, ".text") || isText(name, ".data") || isText(name, ".bss")) {
    switchToUsual(assembler, name);
    if (!asmTextIsOver(t)) {
      const previous = assembler.previous;
      subsection(assembler, t);
      assembler.previous = previous;
    }
  } else if (isText(name, ".section")) {
    namedSection(assembler, t);
  } else if (isText(name, ".pushsection")) {
    assembler.pushed.push([assembler.current, assembler.previous]);
    namedSection(assembler, t);
  } else if (isText(name, ".popsection")) {
    const x: [u32, u32] | null = assembler.pushed.length > 0 ? assembler.pushed.pop()! : null;
    if (x === null) throw new ThrownString("there is no .pushsection");
    const lhs = x[0];
    const lhs2 = x[1];
    assembler.current = lhs;
    assembler.previous = lhs2;
  } else if (isText(name, ".previous")) {
    const old = assembler.current;
    assembler.current = assembler.previous;
    assembler.previous = old;
  } else if (isText(name, ".subsection")) {
    subsection(assembler, t);
  } else if (isText(name, ".zerofill")) {
    zeroFill(assembler, t);
  } else if (isText(name, ".linkonce")) {
    const name2 = section(assembler).name.clone();
    section(assembler).group = name2;
    asmTextTake(t, USIZE_MAX);
  } else if (isText(name, ".ltorg") || isText(name, ".pool")) {
    placeLiterals(assembler);
  } else if (isText(name, ".globl") || isText(name, ".global")) {
    forEachSymbol(assembler, t, Binding.Global);
  } else if (
    isText(name, ".weak") ||
    isText(name, ".weak_definition") ||
    isText(name, ".weak_reference") ||
    isText(name, ".weak_def_can_be_hidden")
  ) {
    forEachSymbol(assembler, t, Binding.Weak);
  } else if (isText(name, ".local")) {
    while (!asmTextIsOver(t)) {
      const symbol2 = symbol(assembler, asmTextName(t));
      assembler.declaredLocal.push(symbol2);
      asmTextEat(t, ch(","));
    }
  } else if (isText(name, ".comm")) {
    common(assembler, t, false);
  } else if (isText(name, ".lcomm")) {
    common(assembler, t, true);
  } else if (isText(name, ".set") || isText(name, ".equ") || isText(name, ".equiv") || isText(name, ".eqv") || isText(name, ".weakref")) {
    const symbol2: Bytes = asmTextName(t);
    asmTextExpect(t, ch(","));
    if (isText(name, ".equiv") && assemblerIsDefined(assembler, symbol2)) {
      throw new ThrownString(`"${latin1(symbol2)}" is defined twice`);
    }
    assemblerAssign(assembler, symbol2, t);
  } else if (isText(name, ".symver")) {
    nameVersion(assembler, t);
  } else if (isText(name, ".linker_option")) {
    const first = asmTextString(t);
    const library: Bytes | null = stripPrefix(first.bytes(), "-l");
    if (library !== null) {
      assembler.libraries.push(Buf.of(library));
    } else if (isText(first.bytes(), "-framework") && asmTextEat(t, ch(","))) {
      assembler.libraries.push(concat(asmTextString(t).bytes(), BYTES_2E_FRAMEWORK));
    }
    asmTextTake(t, USIZE_MAX);
  } else if (isText(name, ".macro")) {
    beginBlock(assembler, { kind: MacrosBlockKind.Macro }, t);
  } else if (isText(name, ".rept") || isText(name, ".rep")) {
    const count: u64 = wrapU64(maxI64(assemblerNumber(assembler, t), 0n));
    beginBlock(assembler, { kind: MacrosBlockKind.Repeated, value: count }, t);
  } else if (isText(name, ".irp")) {
    beginBlock(assembler, { kind: MacrosBlockKind.ForEachArgument }, t);
  } else if (isText(name, ".irpc")) {
    beginBlock(assembler, { kind: MacrosBlockKind.ForEachCharacter }, t);
  } else if (isText(name, ".exitm")) {
    assembler.leavesMacro = assembler.levels !== 0;
  } else if (isText(name, ".purgem")) {
    purgeMacro(assembler, asmTextName(t));
  } else if (isText(name, ".altmacro") || isText(name, ".noaltmacro")) {
    assembler.shared.alternateMacros = isText(name, ".altmacro");
  } else if (isText(name, ".end")) {
    assembler.isOver = true;
  } else {
    if (isText(name, ".err") || isText(name, ".abort")) throw new ThrownString("error");
    if (isText(name, ".error")) throw new ThrownString(asmTextIsOver(t) ? "error" : latin1(asmTextString(t).bytes()));
    if ((isText(name, ".intel_syntax") || isText(name, ".att_syntax")) && isX64) {
      assembler.shared.x64.isIntel = isText(name, ".intel_syntax");
      asmTextWord(t);
    } else if (isText(name, ".unreq") && !isX64) {
      arm64StateForgetAlias(assembler.shared.arm64, lowerDeref(newLower(asmTextWord(t))));
    } else {
      if (
        isText(name, ".code16") ||
        isText(name, ".code32") ||
        isText(name, ".code16gcc") ||
        isText(name, ".tbss") ||
        isText(name, ".reloc") ||
        isText(name, ".secrel32") ||
        isText(name, ".secidx") ||
        isText(name, ".tlsdesccall") ||
        isText(name, ".dtpreldword") ||
        isText(name, ".indirect_symbol")
      )
        throw new ThrownString("unsupported");
      if (isText(name, ".type") && memmem(t.rest, BYTES_INDIRECT__FUNCTION) !== null) throw new ThrownString("unsupported");
      if (
        isText(name, ".type") ||
        isText(name, ".size") ||
        isText(name, ".hidden") ||
        isText(name, ".protected") ||
        isText(name, ".internal") ||
        isText(name, ".private_extern") ||
        isText(name, ".extern") ||
        isText(name, ".def") ||
        isText(name, ".scl") ||
        isText(name, ".endef") ||
        isText(name, ".file") ||
        isText(name, ".ident") ||
        isText(name, ".loc") ||
        isText(name, ".line") ||
        isText(name, ".version") ||
        isText(name, ".arch") ||
        isText(name, ".arch_extension") ||
        isText(name, ".cpu") ||
        isText(name, ".code64") ||
        isText(name, ".addrsig") ||
        isText(name, ".addrsig_sym") ||
        isText(name, ".subsections_via_symbols") ||
        isText(name, ".build_version") ||
        isText(name, ".macosx_version_min") ||
        isText(name, ".data_region") ||
        isText(name, ".end_data_region") ||
        isText(name, ".loh") ||
        isText(name, ".variant_pcs") ||
        isText(name, ".no_dead_strip") ||
        isText(name, ".alt_entry") ||
        isText(name, ".desc") ||
        isText(name, ".reference") ||
        isText(name, ".lazy_reference") ||
        isText(name, ".cold") ||
        isText(name, ".warning") ||
        isText(name, ".print") ||
        isText(name, ".func") ||
        isText(name, ".endfunc") ||
        isText(name, ".stabs") ||
        isText(name, ".stabn") ||
        isText(name, ".stabd") ||
        isText(name, ".list") ||
        isText(name, ".nolist") ||
        isText(name, ".title") ||
        isText(name, ".sbttl") ||
        isText(name, ".psize") ||
        isText(name, ".eject") ||
        isText(name, ".gnu_attribute") ||
        isText(name, ".aeabi_subsection") ||
        isText(name, ".aeabi_attribute") ||
        isText(name, ".safeseh") ||
        isText(name, ".symidx")
      ) {
        asmTextTake(t, USIZE_MAX);
      } else if (startsWithText(name, ".cfi_") || startsWithText(name, ".cv_")) {
        asmTextTake(t, USIZE_MAX);
      } else if (startsWithText(name, ".seh_")) {
        refuse("unsupported: .seh_ directives");
      } else if (!assemblerConditional(assembler, name, t)) {
        throw new ThrownString("unknown directive");
      }
    }
  }
}

export function fillUpTo(assembler: Assembler, end: AsmValue, value: u64): void {
  const with_: AsmPattern = { kind: AsmPatternKind.Number, value, size: 1 };
  const base = assemblerPlace(assembler);
  const start = new AsmPlace(base.section, 0, 0);
  const start2 = nameless(assembler, { kind: MeaningKind.Label, value: start });
  const here = nameless(assembler, assemblerHere(assembler));
  const number: i64 | null = asmValueKnown(end);
  let end2: AsmValue;
  if (number !== null) {
    const base2 = asmValueOfNumber(number);
    end2 = new AsmValue(start2, base2.minus, base2.number, base2.part);
  } else {
    end2 = end;
  }
  const count = combine(assembler, Operator.Subtract, end2, asmValueOfSymbol(here));
  const x: i64 | null = asmValueKnown(count);
  if (x !== null && x < 0n) throw new ThrownString("this lies behind");
  assemblerRepeat(assembler, count, with_);
}
