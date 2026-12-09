// Made by tools/from-rust/cc.sh.
import { ch, u64 } from "dough";
import { filled, reserve } from "../rust/core.ts";
import { bytesOf } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { utf8Of } from "../rust/buf.ts";
import { resize, resizeWith } from "../rust/lists.ts";
import { checkedAddU16, nextPowerOfTwo } from "../rust/integers.ts";
import { stackIsExhausted } from "./own/host.ts";
import { ATTR0, BATCH, BYTES_PER_IDENTIFIER, B_FILE, DONE } from "./constants.ts";
import { EOF, IDENT, IDENTIFIERS_AHEAD, KW0 } from "./constants-2.ts";
import {
  MOST_BYTES_OF_TEXT,
  MOST_EXPANSIONS,
  MOST_IDENTIFIERS,
  MOST_NODES,
  MOST_SYMBOLS,
  MOST_TOKENS,
  M_BUILTIN,
  M_UNDEF,
  SOFT,
  SY_BUILTIN,
} from "./constants-3.ts";
import { SY_TAG, SY_TYPEDEF, S_VA_ARGS, TOK_END, T_VOID } from "./constants-4.ts";
import { Arg } from "./records.ts";
import { Case, Ctx, Cut, DeclSectionKind } from "./records-2.ts";
import type { DeclOp, DeclSection } from "./records-2.ts";
import { Global } from "./records-3.ts";
import { Ident, Ir, Label, Level } from "./records-4.ts";
import { Param, PpFrame, PpMacro } from "./records-5.ts";
import { SroaPiece, Stmt, Sym } from "./records-6.ts";
import { Tu, Type, TypesMember, Unwind } from "./records-7.ts";
import { ATTRIBUTES, BUILTINS } from "./tables.ts";
import { KEYWORDS, SPELL } from "./tables-2.ts";
import { ALIASES, IDENT_FREE, IDENT_RESERVED, LIBC, SOFT_KEYWORDS, SPECIALS } from "./tables-3.ts";
import { identSetKind, identSetTag, identStopBatch, identTag, lexTextAdd, tokHas, tokK, tokPlus, tokV, tokWithAux } from "./lex.ts";
import { internPunctuators, lexIdent } from "./lex-2.ts";
import { placeOf } from "./lex-4.ts";
import { unitStateDefault } from "./asm-unit.ts";
import { fnStateDefault } from "./stmt.ts";
import { uVecAddSym, uVecAddU64 } from "./util.ts";
import { vectorStateDefault } from "./vector.ts";
import { intrinsicStateDefault } from "./intrinsic.ts";
import { newFeaturesState } from "./features.ts";
import { addMacro, err, ppNext, presumedDefault, readTop } from "./pp.ts";
import { targetConvention } from "./target.ts";
import { initTypes } from "./types.ts";

export function newTu(g: Global, ir: Ir, bytes: u32): Tu {
  const entries = Math.min(
    nextPowerOfTwo(0 + Math.trunc(bytes / BYTES_PER_IDENTIFIER) + IDENTIFIERS_AHEAD - g.identifiersSpared),
    0 + Math.trunc(MOST_IDENTIFIERS / 16),
  );
  const oneIn = (n: u32): usize => 0x400 + (0 + Math.trunc(bytes / n));
  reserve(g.bodies, 2 * oneIn(4000));
  reserve(g.link.syms, oneIn(2000));
  const index = g.tus.length;
  const convention = targetConvention(g.options.target);
  const pack = g.options.pack;
  const features = newFeaturesState(g.options.features);
  const toks: Gc<u64[]> = [];
  const section: DeclSection = { kind: DeclSectionKind.Other };
  const sectionsDeclared: Gc<[u32, DeclSection][]> = [];
  const tableMask = entries - 1;
  const room = (0 + Math.trunc(entries / 8)) * 5;
  const idents: Gc<Ident[]> = [];
  const longNames = new Buf(40 * oneIn(0xa00));
  const macros: Gc<PpMacro[]> = [];
  const macroToks: Gc<u64[]> = [];
  const macroArgs: Gc<Arg[]> = [];
  const macroParams: Gc<u32[]> = [];
  const ctxs: Gc<Ctx[]> = [];
  const sbase = 1 + BATCH;
  const xout: Gc<u64[]> = [];
  const frames: Gc<PpFrame[]> = [];
  const conds = new Buf(32);
  const packs: Gc<[u8, u32][]> = [];
  const once: Gc<u32[]> = [];
  const unbalanced: Gc<u32[]> = [];
  const pushed: Gc<[u32, u32][]> = [];
  const presumed = presumedDefault();
  const types: Gc<Type[]> = [];
  const members: Gc<TypesMember[]> = [];
  const memberNames: Gc<u32[]> = [];
  const memberTable: Gc<u32[]> = [];
  const membersInTable: Gc<u32[]> = [];
  const memberStack: Gc<TypesMember[]> = [];
  const params: Gc<Param[]> = [];
  const paramStack: Gc<Param[]> = [];
  const ops: Gc<DeclOp[]> = [];
  const syms: Gc<Sym[]> = [];
  const complexTypes: Gc<u32[]> = filled<u32>(23, 0);
  const alignments: Gc<[u32, u32, u32][]> = [];
  const tentative: Gc<u32[]> = [];
  const f = fnStateDefault();
  const held: Gc<Stmt[]> = [];
  const cases: Gc<Case[]> = [];
  const args: Gc<u32[]> = [];
  const levels: Gc<Level[]> = [];
  const labels: Gc<Label[]> = [];
  const localLabels: Gc<u32[]> = [];
  const unwind: Gc<Unwind[]> = [];
  const gotos: Gc<[u32, u32, u32][]> = [];
  const captured: Gc<u64[]> = [];
  const subst: Gc<u32[]> = [];
  const assigned: Gc<u32[]> = [];
  const cuts: Gc<Cut[]> = [];
  const pieces: Gc<SroaPiece[]> = [];
  const copiesBetweenCuts: Gc<[u32, u32, u32, u32, u32][]> = [];
  const named: Gc<u32[]> = [];
  const userLabels: Gc<u32[]> = [];
  const asm = unitStateDefault();
  const vectors = vectorStateDefault();
  const intrinsics = intrinsicStateDefault();
  const declaredInline: Gc<u32[]> = [];
  const weakNames: Gc<u32[]> = [];
  const weakAliases: Gc<[u32, u32][]> = [];
  const externalNames: Gc<[u32, u32][]> = [];
  const atomicButIncomplete: Gc<u32[]> = [];
  const realigned: Gc<u32[]> = [];
  const tu = new Tu(
    g,
    0,
    0,
    0,
    TOK_END,
    toks,
    1,
    0,
    0n,
    0n,
    0,
    0,
    0,
    0,
    false,
    pack,
    false,
    0,
    section,
    sectionsDeclared,
    tableMask,
    0xffffffff,
    0,
    0,
    0,
    room,
    idents,
    longNames,
    macros,
    macroToks,
    macroArgs,
    macroParams,
    ctxs,
    0,
    0,
    sbase,
    0,
    xout,
    TOK_END,
    frames,
    0,
    conds,
    0,
    0,
    declaredInline,
    packs,
    0,
    once,
    [0, 0],
    unbalanced,
    pushed,
    0,
    0,
    -1,
    0,
    0,
    0,
    presumed,
    0,
    0,
    0,
    index,
    types,
    members,
    memberNames,
    memberTable,
    membersInTable,
    memberStack,
    params,
    paramStack,
    ops,
    syms,
    0,
    0,
    0,
    0,
    0,
    0,
    complexTypes,
    0,
    convention,
    0,
    tentative,
    alignments,
    ir,
    f,
    held,
    cases,
    args,
    0,
    [0xffffffff, [0, 0, 0]],
    0,
    0,
    levels,
    labels,
    localLabels,
    unwind,
    gotos,
    captured,
    0,
    subst,
    assigned,
    cuts,
    pieces,
    copiesBetweenCuts,
    named,
    0,
    userLabels,
    asm,
    vectors,
    intrinsics,
    weakNames,
    weakAliases,
    externalNames,
    atomicButIncomplete,
    features,
    realigned,
  );
  reserve(tu.macros, 2 * oneIn(3000));
  reserve(tu.macroToks, 5000);
  reserve(tu.toks, 5000);
  reserve(tu.types, 2 * oneIn(800));
  reserve(tu.params, 5 * oneIn(2000));
  reserve(tu.syms, 2 * oneIn(2000));
  tu.g.tus.push(null);
  resize(tu.toks, tu.sbase, TOK_END);
  resizeWith(tu.idents, entries, () => IDENT_FREE.copy());
  tu.idents[0] = IDENT_RESERVED.copy();
  tu.idents[1] = IDENT_RESERVED.copy();
  internPunctuators(tu);
  if (tu.g.lazy) {
    const brace = tu.idBrace;
    identStopBatch(tu.idents[brace]);
  }
  tu.macros.push(new PpMacro(0, 0, 0, 0, 0, 0, 0, M_UNDEF, true, false, false, false, false));
  tu.syms.push(new Sym(0, 0, 0, 0, 0n, 0, 0, 0, 0));
  if (tu.g.knownNames === 0) {
    let s: string = "";
    const all: Gc<string[]> = [];
    for (const item of KEYWORDS) {
      all.push(item);
    }
    for (const item of ALIASES) {
      all.push(item[0]);
    }
    const all2 = all;
    const all3: Gc<string[]> = [];
    for (const item of all2) {
      all3.push(item);
    }
    for (const item of SPECIALS) {
      all3.push(item[0]);
    }
    const all4 = all3;
    const all5: Gc<string[]> = [];
    for (const item of all4) {
      all5.push(item);
    }
    for (const item of BUILTINS) {
      all5.push(item);
    }
    const all6 = all5;
    const all7: Gc<string[]> = [];
    for (const item of all6) {
      all7.push(item);
    }
    for (const item of ATTRIBUTES) {
      all7.push(item);
    }
    const all8 = all7;
    const all9: Gc<string[]> = [];
    for (const item of all8) {
      all9.push(item);
    }
    for (const item of LIBC) {
      all9.push(item[0]);
    }
    const all10 = all9;
    const all11: Gc<string[]> = [];
    for (const item of all10) {
      all11.push(item);
    }
    for (const item of SOFT_KEYWORDS) {
      all11.push(item[0]);
    }
    const all12 = all11;
    for (const n of all12) {
      s += n;
      s += utf8Of(ch(" "));
    }
    tu.g.knownNames = lexTextAdd(tu.g.text, [bytesOf(s)]);
  }
  let p: usize = tu.g.knownNames;
  const next = (tu2: Tu): u32 => {
    const x: [u32, usize] = lexIdent(tu2, p);
    const id = x[0];
    const q = x[1];
    p = q + 1;
    return id;
  };
  const end = KEYWORDS.length;
  for (let i = 0; i < end; i++) {
    const id = next(tu);
    identSetKind(tu.idents[id], KW0 + i);
  }
  for (const a of ALIASES) {
    const id = next(tu);
    identSetKind(tu.idents[id], a[1]);
  }
  for (const a of SPECIALS) {
    const id = next(tu);
    tu.idents[id].special = a[1];
    if (a[1] >= B_FILE) addMacro(tu, id, M_BUILTIN, 0);
    if (a[1] === S_VA_ARGS) tu.idVaArgs = id;
  }
  const end2 = BUILTINS.length;
  for (let i = 0; i < end2; i++) {
    const id = next(tu);
    const next2 = uVecAddSym(tu.syms, new Sym(id, 0, 0, i, 0n, SY_BUILTIN, 0, 0, 0));
    tu.idents[id].sym = next2;
  }
  const end3 = ATTRIBUTES.length;
  for (let i = 0; i < end3; i++) {
    const id = next(tu);
    tu.idents[id].special = ATTR0 + (0 + Math.trunc(i / 2));
  }
  for (const a of LIBC) {
    const id = next(tu);
    tu.idents[id].special = a[1];
  }
  for (const a of SOFT_KEYWORDS) {
    const id = next(tu);
    tu.idents[id].special = SOFT;
    declare(tu, id, SY_TYPEDEF, T_VOID, a[1]);
  }
  initTypes(tu);
  return tu;
}

/** Becomes another translation unit. Returns the number of the one that it has been. */
export function turnInto(tu: Tu, index: u32): u32 {
  const before = tu.index;
  if (index !== before) {
    const old = tu.g.tus[index];
    tu.g.tus[index] = null;
    let other: Tu = old!;
    tu.swapWith(other);
    const old2 = tu.g;
    tu.g = other.g;
    other.g = old2;
    const old3 = tu.ir;
    tu.ir = other.ir;
    other.ir = old3;
    tu.g.tus[before] = other;
  }
  return before;
}

export function unit(tu: Tu, index: u32): Tu {
  return tu.g.tus[index] ?? tu;
}

export function countExpansion(tu: Tu): void {
  "use inline";
  tu.expansions++;
  if (tu.expansions > MOST_EXPANSIONS) return err(tu, "macro expansion is too large");
  checkSizes(tu);
}

/** For everything that calls itself. */
export function checkDepth(tu: Tu): void {
  "use inline";
  if (stackIsExhausted()) return err(tu, "nesting is too deep");
}

export function enterScope(tu: Tu): void {
  "use inline";
  const depth: u16 | null = checkedAddU16(tu.depth, 1);
  if (depth !== null) {
    tu.depth = depth;
  } else {
    return err(tu, "nesting is too deep");
  }
}

/** Nothing grows much between two calls. */
export function checkSizes(tu: Tu): void {
  "use inline";
  if (
    tu.toks.length + tu.xout.length + tu.captured.length > MOST_TOKENS ||
    tu.g.text.length > MOST_BYTES_OF_TEXT ||
    tu.idents.length > MOST_IDENTIFIERS ||
    tu.syms.length > MOST_SYMBOLS - BATCH ||
    tu.ir.nodes.length + tu.ir.stmts.length > MOST_NODES
  )
    return err(tu, "the program is too large");
}

export function next(tu: Tu): void {
  "use inline";
  const at = tu.cp;
  if (at < tu.toks.length) {
    const t = tu.toks[at];
    if (tokHas(t, DONE)) {
      tu.cp++;
      tu.tok = t;
      return;
    }
  }
  nextSlow(tu);
}

export function nextSlow(tu: Tu): void {
  "use noinline";
  checkSizes(tu);
  const t: u64 = ppNext(tu);
  if (tokK(t) === EOF) {
    tu.endsSeen++;
    if (tu.endsSeen > 8) return err(tu, "unexpected end of file");
  }
  tu.tok = t;
}

/** The current token, which stays. */
export function identifier(tu: Tu): u32 {
  "use inline";
  if (tokK(tu.tok) !== IDENT) return err(tu, "identifier expected");
  return tokV(tu.tok);
}

export function identifierOrKeyword(tu: Tu): u32 {
  if (tokK(tu.tok) >= KW0) return tokV(tu.tok);
  return identifier(tu);
}

export function peek(tu: Tu): u64 {
  "use inline";
  const t = tu.toks[tu.cp];
  if (tokHas(t, DONE)) return t;
  return peekSlow(tu);
}

export function peekSlow(tu: Tu): u64 {
  "use noinline";
  let t: u64 = tu.tok;
  if (tu.ctxs.length !== 0) t = tokWithAux(t, tu.macroAt & 0xffff);
  nextSlow(tu);
  const old = tu.tok;
  tu.tok = t;
  if (tokHas(old, DONE) && tu.ctxs.length === 0 && tu.cp > tu.batch && tu.toks[tu.cp - 1] === old) {
    tu.cp--;
    return old;
  }
  if (tu.ctxs.length === 0) tu.macroAt = placeOf(tu, old);
  const at = uVecAddU64(tu.toks, tokPlus(old, DONE));
  readTop(tu, at, at, 0);
  return old;
}

export function eat(tu: Tu, k: u8): boolean {
  "use inline";
  if (tokK(tu.tok) === k) {
    next(tu);
    return true;
  }
  return false;
}

export function expect(tu: Tu, k: u8): void {
  "use inline";
  if (tokK(tu.tok) !== k) {
    expected(tu, k);
    return;
  }
  next(tu);
}

export function expected(tu: Tu, k: u8): void {
  "use cold";
  return err(tu, `'${k < KW0 ? SPELL[k] : KEYWORDS[k - KW0]}' expected`);
}

/** What an identifier means here. A body that is read late does not see what was declared behind it. */
export function lookup(tu: Tu, id: u32): u32 {
  "use inline";
  return visibleFrom(tu, tu.idents[id].sym);
}

export function visibleFrom(tu: Tu, s: u32): u32 {
  "use inline";
  while (isHidden(tu, s)) {
    s = tu.syms[s].prev;
  }
  return s;
}

export function isHidden(tu: Tu, s: u32): boolean {
  "use inline";
  return (s - tu.hide0) >>> 0 < tu.hideN;
}

export function declare(tu: Tu, ident: u32, kind: u8, ty: u32, v: u32): u32 {
  const s = tu.syms.length;
  const d = tu.idents[ident];
  let prev: u32;
  if (kind === SY_TAG) {
    prev = identTag(d);
  } else {
    const old = d.sym;
    d.sym = s;
    prev = old;
  }
  if (kind === SY_TAG) identSetTag(d, s);
  tu.syms.push(new Sym(ident, prev, ty, v, 0n, kind, 0, tu.depth, 0));
  return s;
}

export function popSyms(tu: Tu, mark: u32): void {
  while (tu.syms.length > mark) {
    const s = tu.syms.pop()!;
    const d = tu.idents[s.ident];
    if (s.kind === SY_TAG) {
      identSetTag(d, s.prev);
    } else {
      d.sym = s.prev;
    }
  }
}
