// Made by tools/from-rust/cc.sh.
import { bitOf, ch, int, latin1, u64 } from "dough";
import { USIZE_MAX, madeTimes, truncate } from "../rust/core.ts";
import { NOTHING, bytesOf, isSame, isSameLowered, isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { indexOfChar, oneByte, stripPrefix, trimAscii, trimAsciiEnd } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { positionFrom, resize, swapRemove } from "../rust/lists.ts";
import { ASM_MOST_BYTES } from "./constants.ts";
import { MOST_NESTED_EXPANSIONS } from "./constants-3.ts";
import { AsmText, Assembler } from "./records.ts";
import { Collected, Condition, Definition } from "./records-2.ts";
import { MacrosBlockKind, MacrosMacro } from "./records-4.ts";
import type { MacrosBlock } from "./records-4.ts";
import { Parameter } from "./records-5.ts";
import { ThrownString, Within } from "./records-8.ts";
import { BYTES_LOCAL } from "./literals.ts";
import {
  asmTextAt,
  asmTextEat,
  asmTextEatWord,
  asmTextExpect,
  asmTextIsOver,
  asmTextItem,
  asmTextName,
  asmTextPeek,
  asmTextString,
  asmTextTake,
  asmTextTakeWhile,
  asmTextWord,
  isInName,
  lengthOfString,
  lowerDeref,
  newLower,
} from "./asm-text.ts";
import { assemblerNumber } from "./asm-expr.ts";
import { assemblerIsDefined, assemblerRead, isOn } from "./asm.ts";

export function macrosMacroName(macrosMacro: MacrosMacro): Bytes {
  return macrosMacro.definition.name.bytes();
}

export function isOperator(c: u8): boolean {
  switch (c) {
    case 43:
    case 45:
    case 126:
    case 47:
    case 42:
    case 61:
    case 124:
    case 94:
    case 38:
    case 33:
    case 60:
    case 62: {
      return true;
    }
    default: {
      return false;
    }
  }
}

export function macrosSubstitute(body: Bytes, pairs: [Bytes, Bytes][], given: [u32, u32], needsBackslash: boolean): Buf {
  const expansions = given[0];
  const uses = given[1];
  const all = new Buf(body.length * 2);
  const t = new AsmText(body);
  const find = (name: Bytes): Bytes | null => {
    let found: [Bytes, Bytes] | null = null;
    for (const item of pairs) {
      if (isSame(item[0], name)) {
        found = item;
        break;
      }
    }
    return found !== null ? found[1] : null;
  };
  const isInParameter = (c: u8): boolean => isInName(c) && c !== ch(".");
  for (;;) {
    const x = t.rest;
    if (!(x.length >= 1)) break;
    const c = x[0];
    if (c === ch("\\")) {
      asmTextTake(t, 1);
      if (startsWithText(t.rest, "()")) {
        asmTextTake(t, 2);
      } else {
        const x3 = asmTextAt(t, 0);
        if (x3 === 64 || x3 === 43) {
          const number = isText(asmTextTake(t, 1), "@") ? expansions : uses;
          const text = String(number);
          for (let i = 0; i < text.length; i++) {
            all.push(text.charCodeAt(i));
          }
        } else {
          const value: Bytes | null = find(asmTextTakeWhile(new AsmText(t.rest), isInName));
          if (value !== null) {
            asmTextTakeWhile(t, isInName);
            all.add(value);
          } else {
            const value2: Bytes | null = find(asmTextTakeWhile(new AsmText(t.rest), isInParameter));
            if (value2 !== null) {
              asmTextTakeWhile(t, isInParameter);
              all.add(value2);
            } else {
              all.push(c);
              all.add(asmTextTake(t, bitOf(asmTextAt(t, 0) === ch("\\"))));
            }
          }
        }
      }
    } else if (needsBackslash) {
      all.add(asmTextTakeWhile(t, (c2: u8): boolean => c2 !== ch("\\")));
    } else if (isInParameter(c)) {
      const word: Bytes = asmTextTakeWhile(t, isInParameter);
      const value: Bytes | null = find(word);
      if (value !== null) {
        all.length > 0 && all.room[all.length - 1] === ch("&") ? (() => all.pop())() : null;
        asmTextTake(t, bitOf(asmTextAt(t, 0) === ch("&")));
      }
      all.add(value ?? word);
    } else {
      all.add(asmTextTake(t, 1));
    }
  }
  return all;
}

export function beginBlock(assembler: Assembler, block: MacrosBlock, t: AsmText): void {
  assembler.collected = new Collected(block, Buf.of(asmTextTake(t, USIZE_MAX)), new Buf(), 0);
}

export function collect(assembler: Assembler, statement: Bytes, reader: (a: Bytes) => Buf | null): void {
  const old = assembler.collected;
  assembler.collected = null;
  if (old === null) return;
  const t = new AsmText(statement);
  let first: Bytes = asmTextWord(t);
  while (asmTextEat(t, ch(":"))) {
    first = asmTextWord(t);
  }
  const x = lowerDeref(newLower(first));
  const x2 = old.block.kind === MacrosBlockKind.Macro;
  if ((isText(x, ".macro") && x2) || ((isText(x, ".rept") || isText(x, ".rep") || isText(x, ".irp") || isText(x, ".irpc")) && !x2)) {
    old.depth++;
  } else {
    if ((((isText(x, ".endm") || isText(x, ".endmacro")) && x2) || (isText(x, ".endr") && !x2)) && old.depth === 0) {
      const labels = statement.length - t.rest.length - first.length;
      old.body.add(statement.subarray(0, labels));
      endBlock(assembler, old, reader);
      return;
    }
    if (((isText(x, ".endm") || isText(x, ".endmacro")) && x2) || (isText(x, ".endr") && !x2)) old.depth--;
  }
  old.body.add(statement);
  old.body.push(10);
  assembler.collected = old;
}

export function endBlock(assembler: Assembler, it: Collected, reader: (a: Bytes) => Buf | null): void {
  const t = new AsmText(it.head.bytes());
  const block = it.block;
  if (block.kind === MacrosBlockKind.Macro) {
    defineMacro(assembler, t, it.body.bytes());
    return;
  }
  if (block.kind === MacrosBlockKind.Repeated) {
    const count = block.value;
    if (new Wide(0x40000000n, 0n).isBelow(new Wide(count, 0n).mul(new Wide(u64(it.body.length), 0n).add(new Wide(1n, 0n)))))
      throw new ThrownString("too many repetitions");
    const hasEscapes = indexOfChar(it.body.bytes(), ch("\\")) !== null;
    for (let i: u64 = 0n; i < count; i++) {
      if (hasEscapes) {
        const counts = assembler.shared.expansions;
        const counts2 = int(i & 0xffffffffn);
        nested(assembler, macrosSubstitute(it.body.bytes(), [], [counts, counts2], true).bytes(), reader);
      } else {
        nested(assembler, it.body.bytes(), reader);
      }
    }
    return;
  }
  asmTextName(t);
  asmTextEat(t, ch(","));
  let all: Gc<Buf[]> = [];
  while (!asmTextIsOver(t)) {
    all.push(argument(assembler, t));
  }
  if (block.kind === MacrosBlockKind.ForEachCharacter) {
    const all2 = new Buf();
    for (const item of all) {
      all2.add(item.bytes());
    }
    const all3: Gc<Buf[]> = [];
    for (const item of all2.bytes()) {
      all3.push(Buf.of(oneByte(item)));
    }
    all = all3;
  }
  resize(all, Math.max(all.length, 1), new Buf());
  const values: Gc<Buf[]> = all;
  const name: Bytes = asmTextName(new AsmText(it.head.bytes()));
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    const counts = assembler.shared.expansions;
    const counts2 = i >>> 0;
    const alternate = assembler.shared.alternateMacros;
    nested(assembler, macrosSubstitute(it.body.bytes(), [[name, value.bytes()]], [counts, counts2], !alternate).bytes(), reader);
  }
}

export function nested(assembler: Assembler, text: Bytes, reader: (a: Bytes) => Buf | null): void {
  assembler.bytesExpanded += text.length + 1;
  if (assembler.levels >= MOST_NESTED_EXPANSIONS || assembler.bytesExpanded > ASM_MOST_BYTES)
    throw new ThrownString("macros do not come to an end");
  assembler.levels++;
  let result: true | ThrownString;
  try {
    assemblerRead(assembler, text, reader);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownString)) throw e;
    result = e;
  }
  assembler.levels--;
  if (result instanceof ThrownString) throw result;
}

export function defineMacro(assembler: Assembler, t: AsmText, body: Bytes): void {
  const t2 = t.copy();
  const name: Bytes = asmTextName(t2);
  asmTextEat(t2, ch(","));
  const parameters: Gc<Parameter[]> = [];
  while (!asmTextIsOver(t2)) {
    const name2 = Buf.of(asmTextName(t2));
    const kind: Bytes = asmTextEat(t2, ch(":")) ? asmTextWord(t2) : NOTHING;
    const hasDefault = asmTextEat(t2, ch("="));
    parameters.push(new Parameter(name2, hasDefault ? argument(assembler, t2) : new Buf(), isText(kind, "req"), isText(kind, "vararg")));
    if (!hasDefault) asmTextEat(t2, ch(","));
  }
  if (macroNamed(assembler, name) !== null && assembler.within === Within.File) {
    throw new ThrownString(`the macro "${latin1(name)}" is defined twice`);
  }
  purgeMacro(assembler, name);
  const name2 = Buf.of(name);
  const body2 = Buf.of(body);
  assembler.shared.macros.push(new MacrosMacro(new Definition(name2, parameters, body2), 0));
}

export function purgeMacro(assembler: Assembler, name: Bytes): void {
  const it: usize | null = macroNamed(assembler, name);
  if (it !== null) {
    swapRemove(assembler.shared.macros, it);
    return;
  }
}

export function macroNamed(assembler: Assembler, name: Bytes): usize | null {
  return positionFrom(0, assembler.shared.macros.length, i => isSameLowered(assembler.shared.macros[i].definition.name.bytes(), name));
}

/** Ends at a comma, or at blanks that are not next to an operator. */
export function argument(assembler: Assembler, t: AsmText): Buf {
  const all = new Buf();
  let all2: Buf = all;
  let depth: i32 = 0;
  if (assembler.shared.alternateMacros && asmTextEat(t, ch("%"))) {
    all2 = Buf.ofText(String(assemblerNumber(assembler, t)));
  } else if (assembler.shared.alternateMacros && asmTextEat(t, ch("<"))) {
    for (;;) {
      const x2 = asmTextAt(t.copy(), 0);
      if (!!(x2 === 62 || x2 === 0)) break;
      asmTextTake(t, bitOf(asmTextAt(t.copy(), 0) === ch("!")));
      all2.add(asmTextTake(t, 1));
    }
    asmTextExpect(t, ch(">"));
  }
  asmTextPeek(t);
  outer: for (;;) {
    const x = t.rest;
    if (!(x.length >= 1)) break;
    const c = x[0];
    matched: {
      switch (c) {
        case ch(","): {
          if (depth === 0) break outer;
          break;
        }
        case ch(" "):
        case 9: {
          if (depth === 0) {
            const next = asmTextPeek(t);
            if (!isOperator(next) && !(all2.length > 0 && isOperator(all2.room[all2.length - 1]))) break outer;
            continue;
          }
          break;
        }
        case ch('"'): {
          const string_: Bytes = asmTextTake(t, lengthOfString(t.rest));
          let holds = all2.length === 0;
          if (holds) {
            const x3 = asmTextAt(t.copy(), 0);
            holds = x3 === 0 || x3 === 44 || x3 === 32 || x3 === 9;
          }
          const isAll = holds;
          all2.add(isAll ? string_.subarray(1, Math.max(string_.length, 2) - 1) : string_);
          continue;
        }
        case ch("("):
        case ch("["):
        case ch("{"): {
          depth++;
          break matched;
        }
        case ch(")"):
        case ch("]"):
        case ch("}"): {
          depth--;
          break matched;
        }
      }
    }
    all2.add(asmTextTake(t, 1));
  }
  asmTextEat(t, ch(","));
  all2.truncate(trimAsciiEnd(all2.bytes()).length);
  return all2;
}

export function assemblerExpand(assembler: Assembler, which: usize, t: AsmText, reader: (a: Bytes) => Buf | null): void {
  let t2: AsmText = t.copy();
  const it = assembler.shared.macros[which].definition;
  const counts = assembler.shared.expansions;
  const counts2 = assembler.shared.macros[which].uses;
  assembler.shared.macros[which].uses++;
  assembler.shared.expansions++;
  const values: Gc<Buf[]> = madeTimes(it.parameters.length, () => new Buf());
  let next: usize = 0;
  while (!asmTextIsOver(t2)) {
    const behind = t2.copy();
    const word: Bytes = asmTextWord(behind);
    const named: usize | null = positionFrom(0, it.parameters.length, i => isSame(it.parameters[i].name.bytes(), word));
    let at: usize;
    if (named !== null && asmTextEat(behind, ch("=")) && asmTextAt(behind, 0) !== ch("=")) {
      t2 = behind.copy();
      at = named;
    } else {
      next++;
      at = next - 1;
    }
    done: {
      if (at < it.parameters.length) {
        const it2 = it.parameters[at];
        if (it2.takesRest) {
          const next2 = Buf.of(trimAscii(asmTextTake(t2, USIZE_MAX)));
          values[at] = next2;
          break done;
        }
      }
      if (at < it.parameters.length) {
        const next2 = argument(assembler, t2);
        values[at] = next2;
      } else {
        throw new ThrownString("too many arguments");
      }
    }
  }
  const pairs: Gc<[Bytes, Bytes][]> = [];
  const count = Math.min(it.parameters.length, values.length);
  for (let i = 0; i < count; i++) {
    const it2 = it.parameters[i];
    const value = values[i];
    if (value.length === 0 && it2.isRequired) {
      throw new ThrownString(`no value for "${latin1(it2.name.bytes())}"`);
    }
    pairs.push([it2.name.bytes(), value.length === 0 ? it2.default_.bytes() : value.bytes()]);
  }
  const body = new AsmText(it.body.bytes());
  const locals: Gc<[Bytes, string][]> = [];
  while (assembler.shared.alternateMacros && asmTextEatWord(body, BYTES_LOCAL)) {
    const names = new AsmText(asmTextTakeWhile(body, (c: u8): boolean => c !== 10));
    while (!asmTextIsOver(names)) {
      const name: Bytes = asmTextItem(names);
      locals.push([name, `.LL${counts}_${latin1(name)}`]);
    }
  }
  for (const item of locals) {
    pairs.push([item[0], bytesOf(item[1])]);
  }
  let text: Buf = macrosSubstitute(body.rest, pairs, [counts, counts2], !assembler.shared.alternateMacros);
  const conditions = assembler.conditions.length;
  nested(assembler, text.bytes(), reader);
  const old = assembler.leavesMacro;
  assembler.leavesMacro = false;
  if (old) truncate(assembler.conditions, conditions);
}

/** False if the directive has nothing to do with conditions. */
export function assemblerConditional(assembler: Assembler, name: Bytes, t: AsmText): boolean {
  const kind: Bytes | null = stripPrefix(name, ".if");
  if (kind !== null) {
    const isOuterOn = isOn(assembler);
    const isOn2 = isOuterOn && assemblerHolds(assembler, kind, t);
    const hasBeenOn = isOn2 || !isOuterOn;
    assembler.conditions.push(new Condition(isOn2, hasBeenOn));
    return true;
  }
  if (!(isText(name, ".else") || isText(name, ".elseif") || isText(name, ".endif"))) return false;
  if (!(assembler.conditions.length > 0)) throw new ThrownString("there is no .if");
  const it = assembler.conditions.pop()!;
  if (!isText(name, ".endif")) {
    const isOn2 = !it.hasBeenOn && (isText(name, ".else") || assemblerHolds(assembler, NOTHING, t));
    const hasBeenOn = isOn2 || it.hasBeenOn;
    assembler.conditions.push(new Condition(isOn2, hasBeenOn));
  }
  asmTextTake(t, USIZE_MAX);
  return true;
}

export function assemblerHolds(assembler: Assembler, kind: Bytes, t: AsmText): boolean {
  let x: boolean;
  if (kind.length === 0 || isText(kind, "ne")) {
    x = assemblerNumber(assembler, t) !== 0n;
  } else if (isText(kind, "eq")) {
    x = assemblerNumber(assembler, t) === 0n;
  } else if (isText(kind, "lt")) {
    x = assemblerNumber(assembler, t) < 0n;
  } else if (isText(kind, "le")) {
    x = assemblerNumber(assembler, t) <= 0n;
  } else if (isText(kind, "gt")) {
    x = assemblerNumber(assembler, t) > 0n;
  } else if (isText(kind, "ge")) {
    x = assemblerNumber(assembler, t) >= 0n;
  } else if (isText(kind, "def")) {
    x = assemblerIsDefined(assembler, asmTextName(t));
  } else if (isText(kind, "ndef") || isText(kind, "notdef")) {
    x = !assemblerIsDefined(assembler, asmTextName(t));
  } else if ((kind.length === 1 && kind[0] === ch("b")) || isText(kind, "nb")) {
    x = (trimAscii(asmTextTake(t, USIZE_MAX)).length === 0) === isText(kind, "b");
  } else if ((kind.length === 1 && kind[0] === ch("c")) || isText(kind, "nc")) {
    const first: Bytes = asmTextItem(t);
    let x2: Bytes;
    if (
      (first.length >= 2 && first[0] === ch("'") && first[first.length - 1] === ch("'")) ||
      (first.length >= 2 && first[0] === ch('"') && first[first.length - 1] === ch('"'))
    ) {
      const inner: Bytes = first.subarray(1, first.length - 1);
      x2 = inner;
    } else {
      x2 = first;
    }
    const it = trimAscii(asmTextTake(t, USIZE_MAX));
    let x3: Bytes;
    if (
      (it.length >= 2 && it[0] === ch("'") && it[it.length - 1] === ch("'")) ||
      (it.length >= 2 && it[0] === ch('"') && it[it.length - 1] === ch('"'))
    ) {
      const inner: Bytes = it.subarray(1, it.length - 1);
      x3 = inner;
    } else {
      x3 = it;
    }
    x = isSame(x2, x3) === isText(kind, "c");
  } else if (isText(kind, "eqs") || isText(kind, "nes")) {
    const first = asmTextString(t);
    asmTextExpect(t, ch(","));
    const buffer = asmTextString(t);
    x = isSame(first.bytes(), buffer.bytes()) === isText(kind, "eqs");
  } else {
    throw new ThrownString("unknown directive");
  }
  return x;
}
