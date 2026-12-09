// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, int, latin1, u64, wrapU64 } from "dough";
import { filled } from "../rust/core.ts";
import { NOTHING, isAsciiBlank, isSame, isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import {
  bytesOf64,
  indexOfChar,
  lastIndexOfChar,
  memmem,
  oneByte,
  stripPrefixBytes,
  trimAsciiEnd,
  trimAsciiStart,
  utf8Of,
} from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { at3, positionFrom, retain } from "../rust/lists.ts";
import { nextPowerOfTwo, saturatingAddU64 } from "../rust/integers.ts";
import { ASM_CHAINS, ASM_MOST_BYTES } from "./constants.ts";
import { GIVEN, HOLE } from "./constants-2.ts";
import { Arch, Arm64Form, AsmPlace, AsmSection, AsmShared, AsmSymbol, AsmText, AsmValue, Assembler, Binding, Blank } from "./records.ts";
import { Entries, FieldKind } from "./records-2.ts";
import type { Field, Filling } from "./records-2.ts";
import { FormsArm64Form, FormsX64Form, Gap } from "./records-3.ts";
import { MeaningKind } from "./records-4.ts";
import type { Meaning } from "./records-4.ts";
import { ThrownString, Within, X64Form } from "./records-8.ts";
import { BYTES_20, BYTES_2A_2F, BYTES_2E_TEXT, BYTES_2F_2A, BYTES_3A, BYTES_3B, BYTES_5C_376, BYTES_5C_377 } from "./literals.ts";
import { STATEMENT_TABLE, WITHOUT_MARKS_TABLE } from "./tables.ts";
import {
  asmTextAt,
  asmTextEat,
  asmTextIsOver,
  asmTextName,
  asmTextPeek,
  asmTextTake,
  asmTextTakeWhile,
  isInName,
  lengthOfCharacter,
  lengthOfString,
  lowerDeref,
  newLower,
} from "./asm-text.ts";
import { switchToUsual } from "./asm-directive.ts";
import { assemblerDirective, fillUpTo } from "./asm-directive-2.ts";
import { x64StateDefault } from "./asm-x64.ts";
import { x64Instruction } from "./asm-x64-3.ts";
import { arm64StateDefault, arm64StateForgetAliases, arm64StateHasAliases } from "./asm-arm64.ts";
import { assemblerArm64Instruction } from "./asm-arm64-3.ts";
import { asmValueKnown, asmValueOfNumber, expression, parseNumber } from "./asm-expr.ts";
import { assemblerConditional, assemblerExpand, collect, macroNamed } from "./asm-macros.ts";
import { arm } from "./expr-4.ts";
import { hash } from "./link.ts";

/** These two bytes can only be meant to be in a string. */
export function withoutMarks(text: Buf): Buf {
  if (WITHOUT_MARKS_TABLE.every(x => indexOfChar(text.bytes(), x) === null)) return text;
  const all = new Buf();
  for (const item of text.bytes()) {
    const all2 = item === GIVEN ? BYTES_5C_376 : item === HOLE ? BYTES_5C_377 : oneByte(item);
    for (const item2 of all2) {
      all.push(item2);
    }
  }
  return all;
}

export function asmSharedDefault(): AsmShared {
  return new AsmShared([], 0, false, [], x64StateDefault(), arm64StateDefault());
}

export function asmSharedIsUntouched(asmShared: AsmShared): boolean {
  return (
    asmShared.macros.length === 0 &&
    asmShared.numbers.length === 0 &&
    !(asmShared.alternateMacros || asmShared.x64.isIntel || arm64StateHasAliases(asmShared.arm64))
  );
}

export function asmSharedWithTablesOf(other: AsmShared): AsmShared {
  other.x64.isIntel = false;
  arm64StateForgetAliases(other.arm64);
  const base = asmSharedDefault();
  return new AsmShared(base.macros, base.expansions, base.alternateMacros, base.numbers, other.x64, other.arm64);
}

export function newAssembler(target: Arch, within: Within): Assembler {
  const it = new Assembler(
    target,
    asmSharedDefault(),
    within,
    0,
    new Buf(),
    [],
    filled<u32>(16, 0),
    [],
    [],
    [],
    0,
    0,
    [],
    [],
    [],
    [],
    null,
    [],
    [],
    false,
    false,
    false,
    false,
    0,
    0,
  );
  nameless(it, { kind: MeaningKind.Unknown });
  switchToUsual(it, BYTES_2E_TEXT);
  return it;
}

export function nameOf(assembler: Assembler, symbol: u32): Bytes {
  const x = assembler.symbols[symbol].name;
  const start = x[0];
  const end = x[1];
  return assembler.names.room.subarray(start, end);
}

export function nameless(assembler: Assembler, meaning: Meaning): u32 {
  assembler.symbols.push(new AsmSymbol([0, 0], meaning, Binding.Local));
  return assembler.symbols.length - 1;
}

/** In the table. Holds zero if the name is new. */
export function assemblerEntryFor(assembler: Assembler, name: Bytes): usize {
  const mask = assembler.table.length - 1;
  let i: usize = hash(name) & mask;
  while (assembler.table[i] !== 0 && !isSame(nameOf(assembler, assembler.table[i]), name)) {
    i = (i + 1) & mask;
  }
  return i;
}

export function symbol(assembler: Assembler, name: Bytes): u32 {
  const entry = assemblerEntryFor(assembler, name);
  if (assembler.table[entry] !== 0) return assembler.table[entry];
  let found: [Buf, i64] | null = null;
  for (const item of assembler.shared.numbers) {
    if (isSame(item[0].bytes(), name)) {
      found = item;
      break;
    }
  }
  const number: Meaning | null = found !== null ? { kind: MeaningKind.Equal, value: asmValueOfNumber(found[1]) } : null;
  const symbol = nameless(assembler, number !== null ? number : { kind: MeaningKind.Unknown });
  const start = assembler.names.length >>> 0;
  assembler.names.add(name);
  assembler.symbols[symbol].name = [start, assembler.names.length >>> 0];
  assembler.table[entry] = symbol;
  if (assembler.symbols.length * 2 > assembler.table.length) {
    const old = assembler.table;
    assembler.table = filled<u32>(nextPowerOfTwo(assembler.symbols.length) * 4, 0);
    for (const it of old) {
      if (it === 0) continue;
      const entry2 = assemblerEntryFor(assembler, nameOf(assembler, it));
      assembler.table[entry2] = it;
    }
  }
  return symbol;
}

export function assemblerIsDefined(assembler: Assembler, name: Bytes): boolean {
  const symbol2 = symbol(assembler, name);
  const x2 = assembler.symbols[symbol2].meaning;
  return x2.kind !== MeaningKind.Unknown;
}

export function numberedLabel(assembler: Assembler, number: u32, isAhead: boolean): u32 {
  const known: usize | null = positionFrom(0, assembler.numbered.length, i => assembler.numbered[i][0] === number);
  let x: usize;
  if (known !== null) {
    x = known;
  } else {
    assembler.numbered.push([number, 0, 0]);
    x = assembler.numbered.length - 1;
  }
  if (isAhead && assembler.numbered[x][2] === 0) {
    const next = nameless(assembler, { kind: MeaningKind.Unknown });
    assembler.numbered[x] = [assembler.numbered[x][0], assembler.numbered[x][1], next];
  }
  const label = at3(assembler.numbered[x], 1 + bitOf(isAhead));
  if (label === 0) {
    throw new ThrownString(`there is no label ${number} so far`);
  }
  return label;
}

export function assemblerLabel(assembler: Assembler, name: Bytes): void {
  const x: Wide | null = parseNumber(name);
  let symbol2: u32;
  if (x !== null && name.length >= 1 && name[0] >= ch("0") && name[0] <= ch("9")) {
    const label = numberedLabel(assembler, int(x.low & 0xffffffffn), true);
    for (let i = 0; i < assembler.numbered.length; i++) {
      if (assembler.numbered[i][2] !== label) continue;
      assembler.numbered[i] = [assembler.numbered[i][0], label, assembler.numbered[i][2]];
      assembler.numbered[i] = [assembler.numbered[i][0], assembler.numbered[i][1], 0];
    }
    symbol2 = label;
  } else {
    symbol2 = symbol(assembler, name);
  }
  const x3 = assembler.symbols[symbol2].meaning;
  if (x3.kind !== MeaningKind.Unknown) {
    throw new ThrownString(`"${latin1(name)}" is defined twice`);
  }
  assembler.symbols[symbol2].meaning = assemblerHere(assembler);
}

export function assemblerAssign(assembler: Assembler, name: Bytes, t: AsmText): void {
  const value = expression(assembler, t);
  if (isText(name, ".")) {
    fillUpTo(assembler, value, 0n);
    return;
  }
  const symbol2 = symbol(assembler, name);
  const x = assembler.symbols[symbol2].meaning;
  if (!(x.kind === MeaningKind.Unknown || x.kind === MeaningKind.Equal)) {
    throw new ThrownString(`"${latin1(name)}" is defined twice`);
  }
  assembler.symbols[symbol2].meaning = { kind: MeaningKind.Equal, value };
  const x2: i64 | null = asmValueKnown(value);
  if (x2 !== null && assembler.within !== Within.File) {
    retain(assembler.shared.numbers, (it: [Buf, i64]): boolean => !isSame(it[0].bytes(), name));
    assembler.shared.numbers.push([Buf.of(name), x2]);
  }
}

export function section(assembler: Assembler): AsmSection {
  return assembler.sections[assembler.current];
}

export function assemblerPlace(assembler: Assembler): AsmPlace {
  const it = assembler.sections[assembler.current];
  return new AsmPlace(assembler.current, it.gaps.length, (it.bytes.length >>> 0) + it.zeros);
}

export function assemblerHere(assembler: Assembler): Meaning {
  return { kind: MeaningKind.Label, value: assemblerPlace(assembler) };
}

export function assemblerEmit(assembler: Assembler, bytes: Bytes): void {
  const it = section(assembler);
  if (!it.holdsZeros) {
    it.bytes.add(bytes);
  } else if (bytes.every(x => x === 0)) {
    it.zeros = it.zeros + (bytes.length >>> 0);
  } else {
    throw new ThrownString(`"${latin1(it.name.bytes())}" holds nothing but zeros`);
  }
  assemblerCheckRoom(assembler, 0n);
}

export function assemblerCheckRoom(assembler: Assembler, more: u64): void {
  const x = saturatingAddU64(more, u64(assemblerPlace(assembler).offset)) > u64(ASM_MOST_BYTES);
  if (x) throw new ThrownString("the section is too large");
}

/** `ahead` bytes from here. */
export function leaveBlank(assembler: Assembler, ahead: usize, field: Field, value: AsmValue): void {
  let at: AsmPlace = assemblerPlace(assembler);
  at = at.withOffset(at.offset + (ahead >>> 0));
  assembler.blanks.push(new Blank(at, field, value, assembler.origin));
}

export function emitValue(assembler: Assembler, value: AsmValue, size: u8): void {
  const x: i64 | null = asmValueKnown(value);
  let x2: i64;
  if (x !== null) {
    x2 = x;
  } else {
    leaveBlank(assembler, 0, { kind: FieldKind.Bytes, value: size }, value);
    x2 = 0n;
  }
  assemblerEmit(assembler, bytesOf64(wrapU64(x2)).subarray(0, size));
}

export function leaveGap(assembler: Assembler, size: u32, filling: Filling): void {
  const offset = assemblerPlace(assembler).offset;
  const origin = assembler.origin;
  section(assembler).gaps.push(new Gap(offset, size, 0n, filling, origin));
}

export function startsComment(assembler: Assembler, rest: Bytes, isFirst: boolean): boolean {
  if (rest.length >= 2 && rest[0] === ch("/") && rest[1] === ch("/")) return true;
  if (rest.length >= 1 && rest[0] === ch("#")) return isFirst || assembler.target === Arch.X64;
  if (rest.length >= 1 && rest[0] === ch(";")) return false;
  return false;
}

/** Whole lines. */
export function assemblerRead(assembler: Assembler, text: Bytes, reader: (a: Bytes) => Buf | null): void {
  if (assembler.isInComment || memmem(text, BYTES_2F_2A) !== null) {
    const text2 = withoutBlockComments(assembler, text);
    statements(assembler, text2.bytes(), reader);
    return;
  }
  statements(assembler, text, reader);
}

export function withoutBlockComments(assembler: Assembler, text: Bytes): Buf {
  const kept2 = new Buf(text.length);
  let at: usize = 0;
  for (;;) {
    const rest = text.subarray(at);
    if (!(rest.length >= 1)) break;
    const c = rest[0];
    const rest2 = rest;
    if (assembler.isInComment) {
      const end: usize | null = memmem(rest2, BYTES_2A_2F);
      assembler.isInComment = end === null;
      at += end !== null ? end + 2 : rest2.length;
      continue;
    }
    if (startsWithText(rest2, "/*")) {
      assembler.isInComment = true;
      kept2.push(ch(" "));
      at += 2;
      continue;
    }
    const n = c === ch('"') ? lengthOfString(rest2) : startsComment(assembler, rest2, false) ? (indexOfChar(rest2, 10) ?? rest2.length) : 1;
    kept2.add(rest2.subarray(0, n));
    at += n;
  }
  return kept2;
}

export function statements(assembler: Assembler, text: Bytes, reader: (a: Bytes) => Buf | null): void {
  const separatesWithPercent = startsComment(assembler, BYTES_3B, false);
  let rest: Bytes = trimAsciiStart(text);
  while (rest.length !== 0 && !assembler.leavesMacro && !assembler.isOver) {
    let end: usize = 0;
    let skipped: usize = 1;
    outer2: for (;;) {
      const at = end;
      if (!(at < rest.length)) break;
      const c = rest[at];
      matched: {
        arm: {
          switch (c) {
            case 10: {
              break outer2;
            }
            case ch("/"):
            case ch("#"): {
              if (startsComment(assembler, rest.subarray(end), end === 0)) break arm;
              break;
            }
            case ch(";"): {
              if (startsComment(assembler, rest.subarray(end), end === 0)) break arm;
              break outer2;
            }
            case ch("%"): {
              let holds = separatesWithPercent;
              if (holds) {
                const at6 = end + 1;
                holds = at6 < rest.length && rest[at6] === ch("%");
              }
              if (holds) {
                skipped = 2;
                break outer2;
              }
              break;
            }
            case ch('"'): {
              end += lengthOfString(rest.subarray(end));
              break matched;
            }
            case ch("'"): {
              end += lengthOfCharacter(rest.subarray(end));
              break matched;
            }
          }
          end++;
          break matched;
        }
        const comment: Bytes = rest.subarray(end);
        skipped = indexOfChar(comment, 10) ?? comment.length;
        break;
      }
    }
    const statement: Bytes = trimAsciiEnd(rest.subarray(0, end));
    if (statement.length !== 0) {
      try {
        assemblerStatement(assembler, statement, reader);
      } catch (e) {
        if (!(e instanceof ThrownString)) throw e;
        const it = e.error;
        const x2 = it.endsWith(utf8Of(ch("`")));
        throw new ThrownString(x2 ? it : `${it} in \`${latin1(statement)}\``);
      }
    }
    const from = end + skipped;
    rest = trimAsciiStart(from <= rest.length ? rest.subarray(from) : NOTHING);
  }
}

export function isOn(assembler: Assembler): boolean {
  return !(assembler.conditions.length > 0) || assembler.conditions[assembler.conditions.length - 1].isOn;
}

export function assemblerStatement(assembler: Assembler, statement: Bytes, reader: (a: Bytes) => Buf | null): void {
  if (assembler.collected !== null) {
    collect(assembler, statement, reader);
    return;
  }
  const t = new AsmText(statement);
  let x: Bytes;
  for (;;) {
    let result: Bytes | ThrownString;
    try {
      result = asmTextName(t);
    } catch (e) {
      if (!(e instanceof ThrownString)) throw e;
      result = e;
    }
    if (!!(result instanceof ThrownString)) {
      x = STATEMENT_TABLE;
      break;
    }
    const name: Bytes = result;
    if (!asmTextEat(t, ch(":"))) {
      x = name;
      break;
    }
    const isGlobal = asmTextAt(t, 0) === ch(":");
    asmTextTake(t, bitOf(isGlobal));
    if (isOn(assembler)) {
      assemblerLabel(assembler, name);
      if (isGlobal) {
        const symbol2 = symbol(assembler, name);
        assembler.symbols[symbol2].binding = Binding.Global;
      }
    }
  }
  const lower2 = newLower(x);
  if (!isOn(assembler)) {
    const x2 = assemblerConditional(assembler, lowerDeref(lower2), t);
    return;
  }
  if (asmTextPeek(t) === ch("=") && x.length !== 0) {
    asmTextTakeWhile(t, (c: u8): boolean => c === ch("="));
    assemblerAssign(assembler, x, t);
  } else {
    const it: usize | null = macroNamed(assembler, x);
    if (it !== null) {
      assemblerExpand(assembler, it, t, reader);
      return;
    }
    if (startsWithText(x, ".")) {
      assemblerDirective(assembler, lowerDeref(lower2), t, reader);
    } else if (!(x.length === 0 && asmTextIsOver(t))) {
      const x2 = assembler.target;
      if (x2 === Arch.X64) {
        x64Instruction(assembler, lowerDeref(lower2), t);
      } else {
        assemblerArm64Instruction(assembler, x, t);
      }
    }
  }
  const x2 = asmTextIsOver(t);
  if (x2) return;
  throw new ThrownString(`unexpected "${latin1(t.rest)}"`);
}

/** Of a table of instructions, the lines that start with `=` above the entries for a name, and what follows the name. */
export function asmAsmEntriesOf(table: Bytes, name: Bytes): Gc<[Bytes, Bytes][]> {
  const key = concat(BYTES_20, name, BYTES_3A);
  let from: usize = 0;
  const next = (): [Bytes, Bytes] | null => {
    const x: usize | null = memmem(table.subarray(from), key.bytes());
    if (x === null) return null;
    const at = from + x;
    from = at + key.length;
    const x2: usize | null = lastIndexOfChar(table.subarray(0, at), ch("="));
    if (x2 === null) return null;
    const head: Bytes = table.subarray(x2 + 1);
    const x3: usize | null = indexOfChar(head, 10);
    if (x3 === null) return null;
    const head2: Bytes = head.subarray(0, x3);
    const entry: Bytes = asmTextTakeWhile(new AsmText(table.subarray(from)), (c: u8): boolean => !isAsciiBlank(c));
    return [head2, entry];
  };
  const all: Gc<[Bytes, Bytes][]> = [];
  for (;;) {
    const item = next();
    if (item === null) break;
    all.push(item);
  }
  return all;
}

export function asmEntriesOf(table: Bytes): Entries {
  const all: Gc<u32[]> = filled<u32>(ASM_CHAINS, 0);
  let end: usize = 0;
  const end2 = table.length;
  for (let at = end2 - 1; at >= 0; at--) {
    const x = table[at];
    matched: {
      switch (x) {
        case ch(":"): {
          end = at;
          break matched;
        }
        case 10: {
          end = 0;
          break matched;
        }
        case ch(" "): {
          if (end !== 0) {
            const chain = hash(table.subarray(at + 1, end)) % ASM_CHAINS;
            const next = all[chain];
            all[chain] = all.length;
            all.push((at >>> 0) + 1, next);
            end = 0;
            break matched;
          }
          break;
        }
      }
    }
  }
  return new Entries(all);
}

export function entriesEach(entries: Entries, table: Bytes, name: Bytes, to: (a: [Bytes, Bytes]) => void): void {
  let link: usize = entries.value[hash(name) % ASM_CHAINS];
  while (link !== 0) {
    const at = entries.value[link];
    const ahead = table.subarray(0, at);
    const rest = table.subarray(at);
    const ahead2 = ahead;
    const rest2 = rest;
    link = entries.value[link + 1];
    const x: Bytes | null = stripPrefixBytes(rest2, name);
    if (x !== null && x.length >= 1 && x[0] === ch(":")) {
      const entry: Bytes = x.subarray(1);
      const at6: usize | null = lastIndexOfChar(ahead2, ch("="));
      if (at6 !== null) {
        const head: Bytes = asmTextTakeWhile(new AsmText(ahead2.subarray(at6 + 1)), (c: u8): boolean => c !== 10);
        to([head, asmTextTakeWhile(new AsmText(entry), (c: u8): boolean => !isAsciiBlank(c))]);
      }
    }
  }
}

export function formsDefault(): FormsX64Form {
  return new FormsX64Form(new Buf(), [], 0, []);
}

export function formsDefaultArm64Form(): FormsArm64Form {
  return new FormsArm64Form(new Buf(), [], 0, []);
}

export function formsEntryFor(forms: FormsX64Form, name: Bytes): usize {
  const mask = forms.table.length - 1;
  let i: usize = hash(name) & mask;
  for (;;) {
    const x = forms.table[i];
    const start = x[0];
    const end = x[1];
    if (end === 0 || isSame(forms.names.room.subarray(start, end), name)) return i;
    i = (i + 1) & mask;
  }
}

export function formsEntryForArm64Form(forms: FormsArm64Form, name: Bytes): usize {
  const mask = forms.table.length - 1;
  let i: usize = hash(name) & mask;
  for (;;) {
    const x = forms.table[i];
    const start = x[0];
    const end = x[1];
    if (end === 0 || isSame(forms.names.room.subarray(start, end), name)) return i;
    i = (i + 1) & mask;
  }
}

export function formsNamed(forms: FormsX64Form, name: Bytes, read: (a: Bytes, b: X64Form[]) => void): [usize, usize] {
  if (forms.count * 2 >= forms.table.length) {
    const larger: Gc<[u32, u32, u32, u32][]> = filled<[u32, u32, u32, u32]>(Math.max(forms.table.length * 4, 32), [0, 0, 0, 0]);
    const old = forms.table;
    forms.table = larger;
    for (const it of old) {
      if (it[1] !== 0) {
        const entry = formsEntryFor(forms, forms.names.room.subarray(it[0], it[1]));
        forms.table[entry] = it;
      }
    }
  }
  const entry = formsEntryFor(forms, name);
  if (forms.table[entry][1] === 0 && name.every(x => isInName(x)) && name.length !== 0) {
    const start = forms.names.length;
    const first = forms.all.length;
    forms.names.add(name);
    read(name, forms.all);
    forms.table[entry] = [start >>> 0, forms.names.length >>> 0, first >>> 0, forms.all.length >>> 0];
    forms.count++;
  }
  return [forms.table[entry][2], forms.table[entry][3]];
}

export function formsNamedArm64Form(forms: FormsArm64Form, name: Bytes, read: (a: Bytes, b: Arm64Form[]) => void): [usize, usize] {
  if (forms.count * 2 >= forms.table.length) {
    const larger: Gc<[u32, u32, u32, u32][]> = filled<[u32, u32, u32, u32]>(Math.max(forms.table.length * 4, 32), [0, 0, 0, 0]);
    const old = forms.table;
    forms.table = larger;
    for (const it of old) {
      if (it[1] !== 0) {
        const entry = formsEntryForArm64Form(forms, forms.names.room.subarray(it[0], it[1]));
        forms.table[entry] = it;
      }
    }
  }
  const entry = formsEntryForArm64Form(forms, name);
  if (forms.table[entry][1] === 0 && name.every(x => isInName(x)) && name.length !== 0) {
    const start = forms.names.length;
    const first = forms.all.length;
    forms.names.add(name);
    read(name, forms.all);
    forms.table[entry] = [start >>> 0, forms.names.length >>> 0, first >>> 0, forms.all.length >>> 0];
    forms.count++;
  }
  return [forms.table[entry][2], forms.table[entry][3]];
}
