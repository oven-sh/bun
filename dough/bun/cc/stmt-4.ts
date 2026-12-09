// Made by tools/from-rust/cc.sh.
import { bitOf, ch, u64 } from "dough";
import { Ref, truncate, wrappingSub } from "../rust/core.ts";
import { Buf } from "./own/buf.ts";
import { appendPart, resize } from "../rust/lists.ts";
import { BATCH, B_READ, DONE } from "./constants.ts";
import { EOF, FN_ADDS_TO_SET, G_DEFINED, LC } from "./constants-2.ts";
import { NOEXP, PACK, RC, SF_ALWAYS_INLINE } from "./constants-3.ts";
import { TOK_END } from "./constants-4.ts";
import { AtKind, Body } from "./records.ts";
import { Ctx } from "./records-2.ts";
import { PpFrame, Reading } from "./records-5.ts";
import { Tu } from "./records-7.ts";
import { identSetFl, newTok, tokK, tokPlus, tokV, tokWithK } from "./lex.ts";
import { skipNested } from "./lex-2.ts";
import { placeOf } from "./lex-4.ts";
import { finishAsmAtFileScope } from "./asm-unit.ts";
import { beginBody } from "./stmt.ts";
import { bodyHere, compile, functionBody } from "./stmt-3.ts";
import { uVecAddBody } from "./util.ts";
import { dropCtxs, errAt, nextX, readTop } from "./pp.ts";
import { popFile } from "./pp-3.ts";
import { directive } from "./pp-4.ts";
import { defineWeakAliases, externalDeclaration, finishTentative } from "./decl-4.ts";
import { checkDepth, checkSizes, next, turnInto, unit } from "./unit.ts";

/** Remembers where a body starts and moves on to its `}`. */
export function skipBody(tu: Tu, sym: u32, ty: u32): u32 {
  const fromText = tu.ctxs.length === 0 && (tu.cp === tu.ce || tokV(tu.tok) === tu.idBrace);
  if (fromText && tu.cp !== tu.ce) {
    tu.p = placeOf(tu, tu.tok) + 1;
    tu.cp = tu.ce;
  }
  const b = bodyHere(tu, sym, ty);
  truncate(tu.captured, tu.tokensOfBodies);
  const frames = tu.frames.length;
  let depth: i32 = 1;
  let end: usize = 0;
  let hasAllTokens: boolean = true;
  let isInFile: boolean = fromText;
  const includedAt = (it: Tu): usize | null | undefined => {
    if (!(frames <= it.frames.length)) return undefined;
    return frames > 0 ? it.frames[frames - 1].p : null;
  };
  const fromWhere: usize | null | undefined = includedAt(tu);
  while (depth !== 0) {
    if (!fromText || tu.unbalanced.length !== 0 || tu.g.expandsBodies) {
      checkSizes(tu);
      const pack = tu.pack;
      const t: u64 = nextX(tu);
      if (pack !== tu.pack) tu.captured.push(newTok(PACK, 0, tu.pack));
      depth += bitOf(tokK(t) === LC) - bitOf(tokK(t) === RC);
      const x: usize | null | undefined = includedAt(tu);
      isInFile &&= x === undefined || fromWhere === undefined ? x === undefined && fromWhere === undefined : x === fromWhere;
      if (tokK(t) === EOF || !(isInFile || hasAllTokens)) {
        return errAt(tu, { kind: AtKind.Text }, "unexpected end");
      }
      tu.captured.push(tokPlus(t, NOEXP));
      const x3 = tu.ctxs.length === 0;
      end = x3 ? placeOf(tu, t) + 1 : tu.p;
      continue;
    }
    hasAllTokens = false;
    const lent = new Ref<i32>(depth);
    const result = skipNested(tu.g.text.bytes(), tu.p, ch("{"), ch("}"), lent);
    depth = lent.value;
    tu.p = result;
    end = tu.p;
    if (depth !== 0) {
      if (tu.g.text.room[tu.p] !== 0) {
        directive(tu);
      } else if (tu.frames.length <= frames || !popFile(tu)) {
        return errAt(tu, { kind: AtKind.Text }, "unexpected end");
      }
    }
  }
  b.toks = tu.tokensOfBodies;
  if (isInFile) {
    b.bytes = wrappingSub(end, b.p) >>> 0;
  } else {
    tu.tokensOfBodies = tu.captured.length;
    b.ntoks = tu.tokensOfBodies - b.toks;
    b.bytes = b.ntoks * 4;
  }
  tu.tok = tokWithK(tu.tok, RC);
  return uVecAddBody(tu.g.bodies, b);
}

/** Turns to a body that has been skipped, whatever is being read at the moment. */
export function beginLate(tu: Tu, b: Body): Reading {
  checkDepth(tu);
  let stacks: [Gc<Ctx[]>, Buf, Gc<PpFrame[]>] | null = null;
  if (tu.ctxs.length !== 0 || tu.conds.length !== 0 || tu.frames.length !== 0) {
    for (const c of tu.ctxs) {
      tu.macros[c.mac].busy = false;
    }
    const old = tu.ctxs;
    tu.ctxs = [];
    const old2 = tu.conds;
    tu.conds = new Buf();
    const old3 = tu.frames;
    tu.frames = [];
    stacks = [old, old2, old3];
  }
  const top = tu.toks.length;
  const brace: u64 = tokWithK(tu.tok, LC);
  resize(tu.toks, top + BATCH, TOK_END);
  const old = tu.p;
  tu.p = b.p;
  const old2 = tu.macroAt;
  tu.macroAt = b.p;
  const old3 = tu.endOfBody;
  tu.endOfBody = b.p + b.bytes + 1;
  const old4 = tu.cp;
  tu.cp = 0;
  const old5 = tu.ce;
  tu.ce = 0;
  const old6 = tu.batch;
  tu.batch = top;
  const old7 = tu.sbase;
  tu.sbase = top + BATCH;
  const old8 = tu.collecting;
  tu.collecting = 0;
  const old9 = tu.tok;
  tu.tok = brace;
  const old10 = tu.macLimit;
  tu.macLimit = b.macros;
  const old11 = tu.hide0;
  tu.hide0 = b.syms;
  const old12 = tu.hideN;
  tu.hideN = Math.max(tu.syms.length - b.syms, 0);
  const old13 = tu.onceHidden;
  tu.onceHidden = [b.once, tu.once.length];
  const old14 = tu.file;
  tu.file = b.file;
  const old15 = tu.dir;
  tu.dir = b.dir;
  const old16 = tu.guard;
  tu.guard = 0;
  const old17 = tu.presumed;
  tu.presumed = b.presumed;
  const old18 = tu.levelsLeft;
  tu.levelsLeft = b.level;
  const old19 = tu.packPushed;
  tu.packPushed = b.packPushed;
  const old20 = tu.pushed;
  tu.pushed = [];
  const old21 = tu.namedBase;
  tu.namedBase = tu.named.length;
  const old22 = tu.counter;
  tu.counter = b.counter;
  const old23 = tu.endsSeen;
  tu.endsSeen = 0;
  const old24 = tu.expansions;
  tu.expansions = 0;
  const x = tu.initDepth;
  const x2 = tu.inStatic;
  const old25 = tu.depth;
  tu.depth = 0;
  const old26 = tu.sp;
  tu.sp = 0;
  const old27 = tu.pack;
  tu.pack = b.pack;
  const outer = new Reading(
    [old, old2, old3],
    [old4, old5, old6, old7, old8, old9],
    [old10, old11, old12, old13],
    [old14, old15, old16, old17],
    old18,
    [old19, old20],
    [old21, old22, old23, old24, x, x2, old25],
    [old26, old27, identSetFl(tu.idents[tu.idBrace], DONE)],
    tu.f.copy(),
    stacks,
  );
  if (b.ntoks !== 0) {
    const start = tu.toks.length;
    appendPart(tu.toks, tu.captured, b.toks, b.toks + b.ntoks);
    readTop(tu, start, start, 0);
  }
  return outer;
}

export function endLate(tu: Tu, outer: Reading): void {
  dropCtxs(tu);
  tu.conds.length = 0;
  tu.frames.length = 0;
  const x = outer.pragmas;
  const lhs = x[0];
  const lhs2 = x[1];
  tu.packPushed = lhs;
  tu.pushed = lhs2;
  truncate(tu.named, tu.namedBase);
  truncate(tu.once, tu.onceHidden[1]);
  truncate(tu.toks, tu.batch);
  const stacks = outer.stacks;
  if (stacks !== null) {
    const lhs3 = stacks[0];
    const lhs4 = stacks[1];
    const lhs5 = stacks[2];
    tu.ctxs = lhs3;
    tu.conds = lhs4;
    tu.frames = lhs5;
    for (const c of tu.ctxs) {
      tu.macros[c.mac].busy = c.mac !== 0;
    }
  }
  const x2 = outer.places;
  const lhs3 = x2[0];
  const lhs4 = x2[1];
  const lhs5 = x2[2];
  tu.p = lhs3;
  tu.macroAt = lhs4;
  tu.endOfBody = lhs5;
  const x3 = outer.tokens;
  const lhs6 = x3[0];
  const lhs7 = x3[1];
  const lhs8 = x3[2];
  const lhs9 = x3[3];
  const lhs10 = x3[4];
  const lhs11 = x3[5];
  tu.cp = lhs6;
  tu.ce = lhs7;
  tu.batch = lhs8;
  tu.sbase = lhs9;
  tu.collecting = lhs10;
  tu.tok = lhs11;
  const x4 = outer.limits;
  const lhs12 = x4[0];
  const lhs13 = x4[1];
  const lhs14 = x4[2];
  const lhs15 = x4[3];
  tu.macLimit = lhs12;
  tu.hide0 = lhs13;
  tu.hideN = lhs14;
  tu.onceHidden = lhs15;
  const x5 = outer.file;
  const lhs16 = x5[0];
  const lhs17 = x5[1];
  const lhs18 = x5[2];
  const lhs19 = x5[3];
  tu.file = lhs16;
  tu.dir = lhs17;
  tu.guard = lhs18;
  tu.presumed = lhs19;
  tu.levelsLeft = outer.levelsLeft;
  const x6 = outer.counts;
  const lhs20 = x6[0];
  const lhs21 = x6[1];
  const lhs22 = x6[2];
  const lhs23 = x6[3];
  const lhs24 = x6[4];
  const lhs25 = x6[5];
  const lhs26 = x6[6];
  tu.namedBase = lhs20;
  tu.counter = lhs21;
  tu.endsSeen = lhs22;
  tu.expansions = lhs23;
  tu.initDepth = lhs24;
  tu.inStatic = lhs25;
  tu.depth = lhs26;
  tu.sp = outer.bytes[0];
  tu.pack = outer.bytes[1];
  identSetFl(tu.idents[tu.idBrace], outer.bytes[2]);
  tu.f = outer.f.copy();
}

export function compileLate(tu: Tu, g: u32): void {
  const body = tu.g.link.syms[g].body;
  const b = tu.g.bodies[body].copy();
  const outer = beginLate(tu, b);
  beginBody(tu, b);
  compile(tu, g, b.sym, b.ty, body);
  endLate(tu, outer);
}

/** Errors count even where nothing calls the function. */
export function checkWhatIsUnused(tu: Tu): void {
  const old = tu.g.toCheck;
  tu.g.toCheck = [];
  for (const body of old) {
    if ((tu.g.bodies[body].state & B_READ) === 0) checkBody(tu, body);
  }
}

/** So that all objects are there. */
export function checkWhatHasBeenNamed(tu: Tu): void {
  let g: u32 = 1;
  while (g < tu.g.link.syms.length) {
    const s = tu.g.link.syms[g].copy();
    const b = tu.g.bodies[s.body];
    if (
      s.body !== 0 &&
      (s.fl & G_DEFINED) === 0 &&
      (unit(tu, b.tu).syms[b.sym].fl & SF_ALWAYS_INLINE) === 0 &&
      (checkBody(tu, s.body) & FN_ADDS_TO_SET) !== 0
    )
      compileLate(tu, g);
    g++;
  }
}

/** Returns the flags of the function. */
export function checkBody(tu: Tu, body: u32): u32 {
  const b = tu.g.bodies[body].copy();
  turnInto(tu, b.tu);
  const outer = beginLate(tu, b);
  beginBody(tu, b);
  const f = functionBody(tu, b.sym, b.ty, body);
  tu.g.link.labels.length = 0;
  endLate(tu, outer);
  return f.flags;
}

export function externalDeclarations(tu: Tu): void {
  next(tu);
  while (tokK(tu.tok) !== EOF) {
    externalDeclaration(tu);
  }
}

export function translationUnit(tu: Tu): void {
  externalDeclarations(tu);
  finishTentative(tu);
  defineWeakAliases(tu);
  finishAsmAtFileScope(tu);
}
