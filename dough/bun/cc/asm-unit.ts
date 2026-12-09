// Made by tools/from-rust/cc.sh.
import { bitOf, ch, u64 } from "dough";
import { NOTHING, endsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { indexOfChar, memmem } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { positionFrom } from "../rust/lists.ts";
import { A_NAKED, BOL } from "./constants.ts";
import { EOF, EOL, G_POINTED_TO, HASH, KFUNC, K_VOLATILE, LP } from "./constants-2.ts";
import { M_OBJ, RP, SEMI, SF_STATIC, SPACE, SY_GLOBAL } from "./constants-3.ts";
import { Assembled, Assembler, AtKind, Attr, Binding } from "./records.ts";
import { Contents, Failed } from "./records-2.ts";
import { Global } from "./records-3.ts";
import { ObjectPlaceKind, OwnSymbol } from "./records-5.ts";
import { Tu, UnitState } from "./records-7.ts";
import { ThrownString, Within } from "./records-8.ts";
import { BYTES___ASSEMBLER___20_1_A } from "./literals-2.ts";
import { assemblerFinish } from "./asm-layout.ts";
import { isId, lexTextAdd, tokHas, tokK } from "./lex.ts";
import { internStr, lexIdent } from "./lex-2.ts";
import { placeOf, spell } from "./lex-4.ts";
import { arm64StateHasAliases } from "./asm-arm64.ts";
import { localOrGlobal, ownSymbolMayBeNamedElsewhere, symbolOfUnit } from "./object-assembled.ts";
import { exportOnce } from "./program-2.ts";
import { macrosMacroName } from "./asm-macros.ts";
import { asmSharedDefault, assemblerRead, newAssembler } from "./asm.ts";
import { addMacro, directoryOf, dropCtxs, errAt, lexN, nextX } from "./pp.ts";
import { popFile } from "./pp-3.ts";
import { directive } from "./pp-4.ts";
import { textOfAsm } from "./asm-statement.ts";
import { gsymOf } from "./decl-3.ts";
import { kind } from "./types.ts";
import { hash, linkReadFile } from "./link.ts";
import { eat, expect, next, turnInto } from "./unit.ts";

export function unitStateDefault(): UnitState {
  return new UnitState(asmSharedDefault(), null, new Wide(0n, 0n), false, [], []);
}

/** Whether it means the same whatever has been read ahead of it, if it means anything. */
export function unitStateReadsAsItIs(unitState: UnitState, text: Bytes): boolean {
  const it = unitState.shared;
  return (
    !(it.alternateMacros || it.x64.isIntel || arm64StateHasAliases(it.arm64)) &&
    it.macros.every(x => memmem(text, macrosMacroName(x)) === null)
  );
}

/** A definition need not repeat it. */
export function unitStateNoteIfNaked(unitState: UnitState, sym: u32, at: Attr): void {
  "use inline";
  if ((at.fl & A_NAKED) !== 0) {
    unitState.declaredNaked.push(sym);
    return;
  }
  if (unitState.declaredNaked.includes(sym)) {
    at.fl = (at.fl | A_NAKED) >>> 0;
    return;
  }
}

export function isAssembly(path: Bytes): boolean {
  if (
    (path.length >= 2 && path[path.length - 2] === ch(".") && (path[path.length - 1] === ch("s") || path[path.length - 1] === ch("S"))) ||
    (path.length >= 3 && path[path.length - 3] === ch(".") && path[path.length - 2] === ch("s") && path[path.length - 1] === ch("x"))
  )
    return true;
  return false;
}

export function unitReadFile(g: Global, beside: u32, name: Bytes): Buf | null {
  const isAbsolute = (name.length >= 1 && (name[0] === ch("/") || name[0] === ch("\\"))) || (name.length >= 2 && name[1] === ch(":"));
  const all: Bytes[] = [directoryOf(g.files[beside].path.bytes()), NOTHING];
  const from = bitOf(isAbsolute);
  const all2: Gc<Bytes[]> = [];
  for (let i = from; i < 2; i++) {
    all2.push(all[i]);
  }
  for (const item of g.includeDirs) {
    all2.push(item.bytes());
  }
  const all3 = all2;
  let found: [Buf, Buf] | null = null;
  for (const item of all3) {
    const f = (path: Buf): [Buf, Buf] | null => {
      const x: Buf | null = linkReadFile(g.link, path.bytes());
      if (x === null) return null;
      return [x, path];
    };
    const x: [Buf, Buf] | null = f(concat(item, name));
    if (x !== null) {
      found = x;
      break;
    }
  }
  if (found === null) return null;
  const bytes = found[0];
  const path = found[1];
  g.link.objects.files.push([path, hash(bytes.bytes())]);
  return bytes;
}

export function placeInText(tu: Tu): u32 {
  return (tu.ctxs.length === 0 ? placeOf(tu, tu.tok) : tu.macroAt) >>> 0;
}

export function errInAssembly(tu: Tu, origin: u32, message: string): never {
  const file: usize | null = positionFrom(0, tu.g.files.length, i => {
    const it = tu.g.files[i];
    return (origin - it.start) >>> 0 <= it.len;
  });
  tu.file = file !== null ? file >>> 0 : tu.file;
  tu.p = origin;
  dropCtxs(tu);
  return errAt(tu, { kind: AtKind.Text }, message);
}

export function feed(tu: Tu, to: Assembler, text: Bytes): void {
  const g = tu.g;
  const file = tu.file;
  assemblerRead(to, text, (name: Bytes): Buf | null => unitReadFile(g, file, name));
}

export function declaredAtFileScope(tu: Tu, name: Bytes): u32 | null {
  const x: u32 | null = name.every(x => isId(x)) ? internStr(tu, name) : null;
  if (x === null) return null;
  let s: u32 = tu.idents[x].sym;
  while (tu.syms[s].depth !== 0) {
    s = tu.syms[s].prev;
  }
  return tu.syms[s].kind === SY_GLOBAL && tu.syms[s].val === 0n ? s : null;
}

export function connectWithC(tu: Tu, it: Assembled): void {
  for (let i = 0; i < it.symbols.length; i++) {
    const symbol = it.symbols[i];
    if (!ownSymbolMayBeNamedElsewhere(symbol)) continue;
    const declared: u32 | null = declaredAtFileScope(tu, symbol.name.bytes());
    const x = symbol.place;
    if (x.kind === ObjectPlaceKind.Undefined && declared !== null && (tu.syms[declared].fl & SF_STATIC) !== 0) {
      const g = gsymOf(tu, declared);
      tu.g.link.syms[g].fl = (tu.g.link.syms[g].fl | G_POINTED_TO) >>> 0;
      symbol.place = { kind: ObjectPlaceKind.InProgram, first: g, second: 0 };
    } else if (x.kind === ObjectPlaceKind.Undefined && declared === null && symbol.binding !== Binding.Weak) {
      const g = localOrGlobal(tu.g.link, symbol.name.bytes(), tu.index);
      symbol.place = { kind: ObjectPlaceKind.InProgram, first: g, second: 0 };
      if (!tu.g.link.sealed) {
        tu.asm.undeclared.push([symbol.name.clone(), g]);
      }
    } else if ((x.kind === ObjectPlaceKind.In || x.kind === ObjectPlaceKind.SameAs) && symbol.binding === Binding.Local) {
      it.knownAs.push([i, symbolOfUnit(tu.g.link, symbol.name.bytes(), tu.index)]);
      const x2: [usize, u32] | null = declared !== null ? [i, gsymOf(tu, declared)] : null;
      if (x2 !== null) {
        it.knownAs.push(x2);
      }
    } else if (x.kind === ObjectPlaceKind.Absolute && declared !== null) {
      it.knownAs.push([i, gsymOf(tu, declared)]);
    } else if (x.kind === ObjectPlaceKind.In && declared !== null) {
      const section = x.section;
      const g = gsymOf(tu, declared);
      const ty = tu.syms[declared].ty;
      if ((tu.syms[declared].fl & SF_STATIC) !== 0) {
        it.knownAs.push([i, g]);
      } else if (it.sections[section].contents === Contents.Code && kind(tu, ty) === KFUNC && !tu.g.link.sealed) {
        exportOnce(tu, g, ty);
      }
    }
  }
}

export function exportWhatCDeclares(tu: Tu, it: Assembled): void {
  const isFunction = (symbol: OwnSymbol): boolean => {
    const x2 = symbol.place;
    let x: boolean;
    done: {
      if (x2.kind === ObjectPlaceKind.In) {
        const section = x2.section;
        if (it.sections[section].contents === Contents.Code) {
          x = true;
          break done;
        }
      }
      x = false;
    }
    return x && symbol.binding !== Binding.Local;
  };
  const me = tu.index;
  for (let unit = 0; unit < me; unit++) {
    turnInto(tu, unit);
    for (const symbol of it.symbols) {
      if (!isFunction(symbol)) continue;
      const s: u32 | null = declaredAtFileScope(tu, symbol.name.bytes());
      if (s !== null && (tu.syms[s].fl & SF_STATIC) === 0 && kind(tu, tu.syms[s].ty) === KFUNC) {
        const g = gsymOf(tu, s);
        exportOnce(tu, g, tu.syms[s].ty);
      }
    }
  }
  turnInto(tu, me);
}

export function assembleStatement(tu: Tu, text: Bytes): Assembled {
  const it = newAssembler(tu.g.options.target, Within.Function);
  const old = tu.asm.shared;
  tu.asm.shared = asmSharedDefault();
  it.shared = old;
  let result: Assembled | ThrownString;
  try {
    const x = feed(tu, it, text);
    result = assemblerFinish(it);
  } catch (e) {
    if (!(e instanceof ThrownString)) throw e;
    result = e;
  }
  tu.asm.shared = it.shared;
  if (result instanceof ThrownString) throw result;
  const assembled = result;
  connectWithC(tu, assembled);
  return assembled;
}

export function asmAtFileScope(tu: Tu): void {
  "use cold";
  const origin = placeInText(tu);
  next(tu);
  eat(tu, K_VOLATILE);
  expect(tu, LP);
  const text = textOfAsm(tu);
  expect(tu, RP);
  const target = tu.g.options.target;
  const old = tu.asm.outside;
  tu.asm.outside = null;
  const it = old !== null ? old : newAssembler(target, Within.Unit);
  const old2 = tu.asm.shared;
  tu.asm.shared = asmSharedDefault();
  it.origin = origin;
  it.shared = old2;
  let result: true | ThrownString;
  try {
    feed(tu, it, text.bytes());
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownString)) throw e;
    result = e;
  }
  const old3 = it.shared;
  it.shared = asmSharedDefault();
  tu.asm.shared = old3;
  tu.asm.outside = it;
  if (!(result instanceof ThrownString)) {
    expect(tu, SEMI);
    return;
  }
  const message = result.error;
  return errInAssembly(tu, origin, message);
}

export function handToLinker(tu: Tu, it: Assembler): void {
  let result: Assembled | ThrownString;
  try {
    result = assemblerFinish(it);
  } catch (e) {
    if (!(e instanceof ThrownString)) throw e;
    result = e;
  }
  let assembled: Assembled;
  if (!(result instanceof ThrownString)) {
    const assembled2 = result;
    assembled = assembled2;
  } else {
    const message = result.error;
    return errInAssembly(tu, it.origin, message);
  }
  if (tu.asm.isFileOfAssembly) {
    exportWhatCDeclares(tu, assembled);
  } else {
    connectWithC(tu, assembled);
  }
  const path = tu.g.files[tu.main].path.clone();
  tu.g.link.objects.assembled.push([path, assembled, tu.index]);
}

export function finishAsmAtFileScope(tu: Tu): void {
  const old = tu.asm.undeclared;
  tu.asm.undeclared = [];
  for (const item of old) {
    const name = item[0];
    const g = item[1];
    const declared: u32 | null = declaredAtFileScope(tu, name.bytes());
    if (declared !== null && (tu.syms[declared].fl & SF_STATIC) !== 0) {
      const to = gsymOf(tu, declared);
      tu.g.link.syms[g].alias = to;
      tu.g.link.syms[to].fl = (tu.g.link.syms[to].fl | G_POINTED_TO) >>> 0;
    }
  }
  const old2 = tu.asm.outside;
  tu.asm.outside = null;
  if (old2 === null) return;
  const old3 = tu.asm.shared;
  tu.asm.shared = asmSharedDefault();
  old2.shared = old3;
  let result: true | Failed;
  try {
    handToLinker(tu, old2);
    result = true;
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result = e;
  }
  tu.asm.shared = old2.shared;
  if (result instanceof Failed) throw result;
}

/** Returns where it starts, unless there is none left. */
export function preprocessLine(tu: Tu, into: Buf): u32 | null {
  for (;;) {
    const t: u64 = lexN(tu);
    if (tokK(t) === EOF) {
      if (!popFile(tu)) {
        return null;
      }
    } else if (tokK(t) === HASH && tokHas(t, BOL)) {
      directive(tu);
    } else {
      tu.p = placeOf(tu, t);
      break;
    }
  }
  const start = tu.p >>> 0;
  tu.inDirective = true;
  for (;;) {
    const t: u64 = nextX(tu);
    if (tokK(t) === EOL) break;
    const word: Bytes = spell(tu, t);
    let holds = tokHas(t, SPACE);
    if (!holds) {
      let holds2: boolean;
      if (into.length > 0) {
        const c = into.room[into.length - 1];
        holds2 = isId(c) && c !== ch("$");
      } else {
        holds2 = false;
      }
      holds = holds2 && isId(word[0]);
    }
    if (holds) into.push(ch(" "));
    into.add(word);
  }
  tu.inDirective = false;
  return start;
}

/** In place of `translation_unit`. */
export function fileOfAssembly(tu: Tu): void {
  tu.asm.isFileOfAssembly = true;
  const it = newAssembler(tu.g.options.target, Within.File);
  const file = tu.g.files[tu.main];
  const at = file.start;
  const end = file.start + file.len;
  let at6: usize = at;
  const isPlain = endsWithText(file.path.bytes(), ".s");
  const definition = lexTextAdd(tu.g.text, [BYTES___ASSEMBLER___20_1_A]);
  const x: [u32, usize] = lexIdent(tu, definition);
  const name = x[0];
  const value = x[1];
  addMacro(tu, name, M_OBJ, value >>> 0);
  const line = new Buf();
  for (;;) {
    line.length = 0;
    if (isPlain && at6 < end) {
      const rest: Bytes = tu.g.text.room.subarray(at6, end);
      line.add(rest.subarray(0, indexOfChar(rest, 10) ?? rest.length));
      it.origin = at6 >>> 0;
      at6 += line.length + 1;
    } else {
      done2: {
        if (!isPlain) {
          const start: u32 | null = preprocessLine(tu, line);
          if (start !== null) {
            it.origin = start;
            break done2;
          }
        }
        handToLinker(tu, it);
        return;
      }
    }
    let result: true | ThrownString;
    try {
      feed(tu, it, line.bytes());
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownString)) throw e;
      result = e;
    }
    if (result instanceof ThrownString) {
      const message = result.error;
      return errInAssembly(tu, it.origin, message);
    }
  }
}
