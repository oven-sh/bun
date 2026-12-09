// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { filled, truncate } from "../rust/core.ts";
import { Wide } from "../rust/wide.ts";
import { anyFrom, at3, sortPart, with3 } from "../rust/lists.ts";
import { ABI_HALVES, ABI_IN_PARTS, ABI_X87, ABI_X87_TWICE, AGG, BEGINS_HANDLER, BOUNDS_TRY, COLON, CONST } from "./constants.ts";
import {
  ENDS_HANDLER,
  F80,
  FN_ALLOCA,
  FN_FRAME,
  FN_LOOPS,
  FN_MAY_NOT_END,
  FN_SAVE_ALL,
  FN_TRY,
  FN_TWICE,
  F_CALL,
  I32,
  I64,
  IDENT,
  IR_OPAQUE,
  JUMPS_TO_ARRAY,
  KCOMPLEX,
  KU128,
  KVECTOR,
  K_ELSE,
  K_EXTENSION,
  K_FOR,
  K_IF,
  K_RETURN,
  K_STATIC_ASSERT,
  K_WHILE,
  LABELADDR,
  LB,
  LC,
  LE,
  LEX_LT,
  LP,
} from "./constants-2.ts";
import { M_TAIL, RC, RP, SEMI, SWIFT } from "./constants-3.ts";
import {
  S_BRF,
  S_BRT,
  S_EXCEPT,
  S_FINALLY,
  S_JMP,
  S_LABEL,
  S_NOP,
  S_RET,
  S_RET2,
  S_SWITCH,
  TF_UNSIGNED,
  T_INT,
  U8,
  VAR,
  VOID,
  V_ADDR,
} from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Case, Ex, ExKind } from "./records-2.ts";
import { Stmt } from "./records-6.ts";
import { Tu, Unwind } from "./records-7.ts";
import { wideBinop } from "./wide.ts";
import { errAboutTrue } from "./checks.ts";
import { tuSameBits } from "./vector-lanes.ts";
import { tokK, tokV } from "./lex.ts";
import {
  closeScope,
  condition,
  dropCodeSince,
  endExpr,
  holdFrom,
  inScope,
  jmp,
  label,
  labelEntry,
  leaveBlock,
  loopBody,
  loopHead,
  mark,
  newVar,
  newestArray,
  openScope,
  place,
  releaseFrom,
  restoreStackPointer,
  stmt,
  tuEval,
  unwindTo,
  variableWithStackPointer,
} from "./stmt.ts";
import { statement } from "./stmt-3.ts";
import { uVecAddU32 } from "./util.ts";
import { irLastButForScopes, nodeImm } from "./ir.ts";
import { abiParts, classifyResultOf, conventionOfFunction, following, typeInCalls } from "./abi.ts";
import { blockVar } from "./init-2.ts";
import { complexInMemory } from "./complex.ts";
import { err } from "./pp.ts";
import { hasToJump, partAt, partsForSwift, wholeParts } from "./more.ts";
import { iconst, load, memx, mk, mk2, pair, setVar, varNode } from "./expr.ts";
import { rv, stash } from "./expr-2.ts";
import { cast, conv, discard, jumpIf, promote } from "./expr-3.ts";
import { assign, expr } from "./expr-4.ts";
import { constWithSign, piece, wholePieces } from "./expr-6.ts";
import { attrDefault, attributes, startsType } from "./decl.ts";
import { localDeclaration } from "./decl-5.ts";
import { isUnsigned, kind } from "./types.ts";
import { eat, expect, next, peek } from "./unit.ts";

/** The test of a loop goes behind its body. */
export function testedLoop(tu: Tu, isFor: boolean): void {
  const top = label(tu);
  const cont = label(tu);
  const end = label(tu);
  const weight = tu.f.weight;
  tu.f.weight = Math.min(weight * 8, 60000);
  const at = tu.ir.stmts.length;
  let mayHold: boolean = true;
  if (isFor && tokK(tu.tok) === SEMI) {
    jmp(tu, top);
  } else {
    mayHold = condition(tu, true, top) !== false;
  }
  const test = holdFrom(tu, at);
  let step: u32 = tu.held.length;
  if (isFor) {
    expect(tu, SEMI);
    if (tokK(tu.tok) !== RP) {
      const e = expr(tu);
      discard(tu, e);
      endExpr(tu);
      step = holdFrom(tu, at);
    }
  }
  expect(tu, RP);
  let entry: u32 = 0;
  const only = step === test + 1 ? tu.held[test] : new Stmt(S_NOP, 0, 0, 0, 0, 0);
  if (only.op === S_BRT && (tu.ir.nodes[only.a].fl & 241) <= 32 && (tu.ir.nodes[only.a].fl & F_CALL) === 0) {
    stmt(tu, S_BRF, 0, only.a, end);
  } else if (only.op !== S_JMP) {
    entry = label(tu);
    stmt(tu, S_JMP, 0, 0, entry);
  }
  loopHead(tu, top, bitOf(mayHold) * entry);
  tu.f.flags = (tu.f.flags | (FN_LOOPS | (bitOf(only.op === S_JMP) * FN_MAY_NOT_END))) >>> 0;
  const nlabels = tu.f.nlabels;
  loopBody(tu, end, cont);
  tu.ir.back.room[top] = bitOf(nlabels !== tu.f.nlabels);
  place(tu, cont);
  releaseFrom(tu, step);
  place(tu, entry);
  releaseFrom(tu, test);
  place(tu, end);
  tu.f.weight = weight;
}

export function tuSwitch(tu: Tu): void {
  next(tu);
  expect(tu, LP);
  const e = expr(tu);
  const e2 = promote(tu, e);
  if (kind(tu, e2.ty) > KU128) {
    errAboutTrue(tu, "integer required, not", e2.ty);
    return;
  }
  expect(tu, RP);
  let halves: [u32, u32] = [0, 0];
  let slot: u32 = 0;
  if (e2.k === ExKind.E_PAIR) {
    const half = e2.n;
    const v = blockVar(tu, I64, 8, 8);
    const n = setVar(tu, v, half);
    tuEval(tu, n);
    const half2 = e2.aux;
    const v2 = blockVar(tu, I64, 8, 8);
    const n2 = setVar(tu, v2, half2);
    tuEval(tu, n2);
    halves = [v, v2];
  } else {
    slot = stmt(tu, S_SWITCH, bitOf(isUnsigned(tu, e2.ty)), e2.n, 0);
  }
  endExpr(tu);
  const body = tu.ir.stmts.length;
  const f = tu.f.copy();
  const base = tu.cases.length;
  const end = label(tu);
  tu.f.brk = end;
  tu.f.brkDepth = tu.unwind.length;
  tu.f.default_ = 0;
  tu.f.switchTy = e2.ty;
  tu.f.switchDepth = tu.unwind.length;
  tu.f.weight = Math.max(0 + Math.trunc(f.weight / 2), 1);
  inScope(tu, statement);
  const default_ = tu.f.default_ !== 0 ? tu.f.default_ : end;
  tu.f.brk = f.brk;
  tu.f.brkDepth = f.brkDepth;
  tu.f.default_ = f.default_;
  tu.f.switchTy = f.switchTy;
  tu.f.weight = f.weight;
  tu.f.switchDepth = f.switchDepth;
  tu.f.nlabels -= tu.cases.length - base + bitOf(default_ !== end);
  sortPart(tu.cases, base, tu.cases.length, (x, y) => (x.lo.isLess(y.lo) ? -1 : bitOf(y.lo.isLess(x.lo))));
  const count = Math.max(tu.cases.length - base + 1 - 2, 0);
  if (
    anyFrom(0, count, i => {
      const from = base + i;
      const to = from + 2;
      const a = tu.cases[from];
      const b = tu.cases[from + 1];
      return !a.hi.isLess(b.lo);
    })
  ) {
    return err(tu, "duplicate case value");
  }
  if (e2.k === ExKind.E_PAIR) {
    const held = holdFrom(tu, body);
    tryCasesInTurn(tu, halves, e2.ty, base);
    jmp(tu, default_);
    releaseFrom(tu, held);
    tu.f.choice = [0, 0, 0];
  } else {
    const d = tu.ir.nodes[e2.n];
    if (d.op === CONST) {
      const bits: u64 = 0xffffffffffffffffn >> u64(bitOf(d.ty === I32) * 32);
      const isHit = (it: Case): boolean => (wrapU64(wrapU64(nodeImm(d)) - it.lo.low) & bits) <= it.hi.sub(it.lo).low;
      const at = slot;
      tu.ir.stmts[at] = tu.ir.stmts[at].withOp(S_JMP);
      tu.ir.stmts[at] = tu.ir.stmts[at].withX(0);
      tu.ir.stmts[at] = tu.ir.stmts[at].withA(0);
      let found: Case | null = null;
      for (let i = base; i < tu.cases.length; i++) {
        const item = tu.cases[i];
        if (isHit(item)) {
          found = item;
          break;
        }
      }
      tu.ir.stmts[at] = tu.ir.stmts[at].withB(found !== null ? found.label : default_);
    } else {
      const at = uVecAddU32(tu.ir.extra, tu.cases.length - base);
      for (let i = base; i < tu.cases.length; i++) {
        const x = tu.cases[i];
        const lo = x.lo;
        const hi = x.hi;
        const label2 = x.label;
        const words = int(lo.low & 0xffffffffn);
        const words2 = int(lo.sar(32).low & 0xffffffffn);
        const words3 = int(hi.low & 0xffffffffn);
        const words4 = int(hi.sar(32).low & 0xffffffffn);
        tu.ir.extra.push(words, words2, words3, words4);
        tu.ir.extra.push(label2);
      }
      const at8 = slot;
      tu.ir.stmts[at8] = tu.ir.stmts[at8].withB(at);
      const at10 = slot;
      tu.ir.stmts[at10] = tu.ir.stmts[at10].withC(default_);
    }
  }
  truncate(tu.cases, base);
  place(tu, end);
}

/** For a number of 128 bits, whose halves are in the variables. */
export function tryCasesInTurn(tu: Tu, halves: [u32, u32], ty: u32, base: u32): void {
  "use cold";
  const moved = isUnsigned(tu, ty) ? new Wide(0n, 0x8000000000000000n) : new Wide(0n, 0n);
  const end = tu.cases.length;
  for (let i = base; i < end; i++) {
    const x = tu.cases[i];
    const next = label(tu);
    const lo = x.lo;
    const hi = x.hi;
    const label2 = x.label;
    const all: [u8, Wide, u32][] = [
      [LEX_LT, lo.xor(moved), next],
      [LE, hi.xor(moved), label2],
    ];
    for (const item of all) {
      const k = item[0];
      const bound = item[1];
      const to = item[2];
      const it = halves[0];
      const x2 = varNode(tu, it);
      const it2 = halves[1];
      const x3 = varNode(tu, it2);
      const x4 = iconst(tu, I64, wrapI64(bound.low));
      const it3 = bound.sar(64);
      const x5 = iconst(tu, I64, wrapI64(it3.low));
      const holds = wideBinop(tu, k, pair(x2, x3, ty), pair(x4, x5, ty), ty);
      jumpIf(tu, holds, true, to);
      endExpr(tu);
    }
    place(tu, next);
  }
}

/** As `Case` has it. */
export function caseValue(tu: Tu): Wide {
  const v = constWithSign(tu);
  const t = tu.types[tu.f.switchTy >>> 2];
  const x2 = (t.fl & TF_UNSIGNED) !== 0;
  return t.size === 4n && !x2
    ? Wide.signed(i64(int(v.low & 0xffffffffn) | 0))
    : t.size === 4n && x2
      ? new Wide(u64(int(v.low & 0xffffffffn)), 0n)
      : t.size === 8n && !x2
        ? Wide.signed(wrapI64(v.low))
        : t.size === 8n && x2
          ? new Wide(v.low, 0n)
          : !x2
            ? v
            : v.xor(new Wide(0n, 0x8000000000000000n));
}

export function returnsAddressOfResult(tu: Tu): boolean {
  return !tu.f.template && tu.f.how !== SWIFT && tu.g.options.target === Arch.X64;
}

export function returnStatement(tu: Tu): void {
  const old = tu.f.hasToJump;
  tu.f.hasToJump = false;
  next(tu);
  const convention = conventionOfFunction(tu);
  const ret = tu.f.ret;
  const t = tu.types[ret >>> 2].copy();
  let a: u32 = 0;
  let more: [u32, u32, u32] = [0, 0, 0];
  if (tokK(tu.tok) !== SEMI) {
    const e = expr(tu);
    if (old) hasToJump(tu, e.n);
    if (t.mt === VOID) {
      discard(tu, e);
    } else if (t.mt < AGG) {
      a = conv(tu, e, ret);
      if (t.kind >= KVECTOR && !tu.f.template) {
        const mt = following(tu, convention, (it: Tu): u8 => typeInCalls(it, ret));
        a = tuSameBits(tu, a, mt);
      }
      const x = tu.f.choice;
      const v = x[0];
      const slot = x[1];
      const end = x[2];
      const d = tu.ir.nodes[a];
      if (
        d.op === VAR &&
        d.a === v &&
        end === tu.ir.stmts.length &&
        tu.unwind.length === tu.f.unwindBase &&
        !tu.f.template &&
        tu.ir.stmts[end - 1].op === S_LABEL
      ) {
        const first = tu.ir.nodes[tu.ir.stmts[slot].a].b;
        const lhs = S_RET;
        const lhs2 = S_NOP;
        tu.ir.stmts[slot] = tu.ir.stmts[slot].withOp(lhs);
        tu.ir.stmts[slot] = tu.ir.stmts[slot].withA(first);
        const at6 = slot + 1;
        tu.ir.stmts[at6] = tu.ir.stmts[at6].withOp(lhs2);
        a = tu.ir.nodes[tu.ir.stmts[end - 2].a].b;
        truncate(tu.ir.stmts, end - 2);
        tu.ir.vars[v].weight = 0;
      }
    } else if (tu.f.retPtr !== 0) {
      const to = memx(varNode(tu, tu.f.retPtr), (ret & 0xfffffffc) >>> 0);
      const e2 = rv(tu, e);
      const s = assign(tu, to, e2);
      discard(tu, s);
      a = returnsAddressOfResult(tu) ? to.n : 0;
    } else {
      const e2 = cast(tu, e, ret);
      const how = tu.f.how;
      let e3: Ex = e2;
      const abi = following(tu, convention, (it: Tu): u8 => classifyResultOf(it, how, ret));
      if (t.kind === KCOMPLEX && abi !== ABI_X87_TWICE) e3 = complexInMemory(tu, e3);
      if (e3.k === ExKind.E_PAIR) {
        const next2 = e3.aux;
        a = e3.n;
        more = [next2, more[1], more[2]];
      } else {
        const x: Gc<[u32, u8][]> | null = partsForSwift(tu, ret);
        const all: Gc<[u32, u8][]> | null = x !== null && abi === ABI_IN_PARTS ? x : null;
        if (all !== null && all.length !== 0) {
          const at = wholeParts(tu, e3, all);
          let count = 0;
          outer: {
            for (let i = 0; i < 1; i++) {
              if (!(count < all.length)) break outer;
              const i2 = count++;
              const part = all[i2];
              a = partAt(tu, at, part);
            }
            for (let i = 0; i < 3; i++) {
              if (!(count < all.length)) break outer;
              const i2 = count++;
              const part = all[i2];
              const next2 = partAt(tu, at, part);
              more = with3(more, i, next2);
            }
          }
        } else if (abi === ABI_X87) {
          a = load(tu, F80, e3.n, false);
        } else {
          const all2 = abiParts(abi);
          if (!(0 < all2.length)) {
            discard(tu, e3);
          } else {
            let holds = abi < ABI_HALVES;
            if (holds) {
              const all3 = abiParts(abi);
              holds = all3.length === 1;
            }
            const isReadOnce = holds;
            const at = isReadOnce && (t.size === 1n || t.size === 2n || t.size === 4n || t.size === 8n) ? e3.n : wholePieces(tu, e3, abi);
            const all3 = abiParts(abi);
            let count = 0;
            outer: {
              for (let i = 0; i < 1; i++) {
                if (!(count < all3.length)) break outer;
                const i2 = count++;
                const part = all3[i2];
                a = piece(tu, at, part, t.size);
              }
              for (let i = 0; i < 3; i++) {
                if (!(count < all3.length)) break outer;
                const i2 = count++;
                const part = all3[i2];
                const next2 = piece(tu, at, part, t.size);
                more = with3(more, i, next2);
              }
            }
          }
        }
      }
    }
  }
  if (tu.unwind.length !== tu.f.unwindBase) {
    {
      for (let i = 0; i < 1; i++) {
        if (a !== 0) a = stash(tu, a);
      }
      for (let i = 0; i < 3; i++) {
        if (at3(more, i) !== 0) {
          const next2 = stash(tu, at3(more, i));
          more = with3(more, i, next2);
        }
      }
    }
    unwindTo(tu, tu.f.unwindBase);
  }
  const x = more;
  let b: u32 = x[0];
  const c = x[1];
  const d = x[2];
  if (c !== 0) {
    const ty = tu.ir.nodes[a].ty;
    a = mk2(tu, IR_OPAQUE, ty, 0, 0, a, b, 0);
    b = mk2(tu, IR_OPAQUE, ty, 0, 0, c, d, 0);
  }
  stmt(tu, b !== 0 ? S_RET2 : S_RET, 0, a, b);
  endExpr(tu);
  expect(tu, SEMI);
}

export function isKeywordOfMicrosoft(tu: Tu, special: u8): boolean {
  return false;
}

export function beginHandler(tu: Tu, label: u32, mt: u8, labels: [u32, u32, u32]): [u32, u32] {
  const x = newVar(tu, mt, 8, 8);
  const mt2 = I64;
  const x2 = newVar(tu, mt2, 8, 8);
  for (const v of [x, x2] as const) {
    tu.ir.vars[v].fl |= V_ADDR;
  }
  const s = stmt(tu, S_LABEL, BEGINS_HANDLER, label, 0);
  tu.ir.stmts[s] = tu.ir.stmts[s].withC(tu.ir.extra.length);
  tu.ir.extra.push(x, x2);
  tu.ir.extra.push(labels[0], labels[1], labels[2]);
  return [x, x2];
}

export function compoundStatement(tu: Tu): void {
  if (tokK(tu.tok) !== LC) expect(tu, LC);
  statement(tu);
}

export function tryStatement(tu: Tu): void {
  "use cold";
  tu.f.flags = (tu.f.flags | (FN_TRY | FN_TWICE | FN_SAVE_ALL | FN_FRAME)) >>> 0;
  tu.f.nlabels++;
  const all: Gc<true[]> = filled<true>(7, true);
  const x8 = label(tu);
  const x9 = label(tu);
  const x10 = label(tu);
  const x11 = label(tu);
  const x12 = label(tu);
  const x13 = label(tu);
  const x14 = label(tu);
  for (const l of [x8, x9, x11, x12, x13] as const) {
    tu.ir.back.room[l] = 1;
  }
  const depth = tu.unwind.length;
  const outer = tu.f.copy();
  const cleanup = new Unwind(mk(tu, LABELADDR, I64, 16, 0, x11, 0, 0), iconst(tu, I32, 1n));
  tu.unwind.push(cleanup.copy());
  tu.f.leave = x10;
  tu.f.leaveDepth = depth + 1;
  tu.f.flags = (tu.f.flags & ~FN_ALLOCA) >>> 0;
  next(tu);
  const stackPointer = variableWithStackPointer(tu);
  stmt(tu, S_LABEL, BOUNDS_TRY, x8, 0);
  compoundStatement(tu);
  place(tu, x10);
  stmt(tu, S_LABEL, BOUNDS_TRY, x9, 0);
  const allocates = (tu.f.flags & FN_ALLOCA) !== 0;
  tu.f.flags = (tu.f.flags | (outer.flags & FN_ALLOCA)) >>> 0;
  tu.f.leave = outer.leave;
  tu.f.leaveDepth = outer.leaveDepth;
  const isFinally = isKeywordOfMicrosoft(tu, S_FINALLY);
  if (isFinally) {
    const next2 = iconst(tu, I32, 0n);
    const old = cleanup.what;
    cleanup.what = next2;
    tu.unwind[depth] = cleanup.copy();
    unwindTo(tu, depth);
    tu.unwind[depth].what = old;
  } else if (!isKeywordOfMicrosoft(tu, S_EXCEPT)) {
    return err(tu, "__except or __finally expected");
  }
  jmp(tu, x14);
  leaveBlock(tu, depth);
  next(tu);
  if (isFinally) {
    const x15: [u32, u32] = beginHandler(tu, x11, U8, [x8, x9, 0]);
    const isAbnormal = x15[0];
    const sp = x15[1];
    tu.f.ofException = [tu.f.ofException[0], tu.f.ofException[1], isAbnormal];
    compoundStatement(tu);
    stmt(tu, S_RET, ENDS_HANDLER, 0, sp);
  } else {
    const x15: [u32, u32] = beginHandler(tu, x11, U8, [0, 0, 0]);
    const sp = x15[1];
    stmt(tu, S_RET, ENDS_HANDLER, 0, sp);
    const x16: [u32, u32] = beginHandler(tu, x12, I64, [x8, x9, x13]);
    const information = x16[0];
    const sp2 = x16[1];
    const code = newVar(tu, I32, 4, 4);
    const n = varNode(tu, information);
    const n2 = load(tu, I64, n, false);
    const n3 = load(tu, I32, n2, false);
    const n4 = setVar(tu, code, n3);
    tuEval(tu, n4);
    tu.f.ofException = [information, tu.f.ofException[1], tu.f.ofException[2]];
    tu.f.ofException = [tu.f.ofException[0], code, tu.f.ofException[2]];
    expect(tu, LP);
    const verdict = expr(tu);
    const verdict2 = conv(tu, verdict, T_INT);
    stmt(tu, S_RET, ENDS_HANDLER, verdict2, sp2);
    endExpr(tu);
    expect(tu, RP);
    tu.f.ofException = [outer.ofException[0], tu.f.ofException[1], tu.f.ofException[2]];
    stmt(tu, S_LABEL, 2, x13, 0);
    if (!allocates) {
      const n5 = restoreStackPointer(tu, stackPointer);
      tuEval(tu, n5);
    }
    compoundStatement(tu);
  }
  tu.f.ofException = outer.ofException;
  place(tu, x14);
}

export function goTo(tu: Tu, name: u32): void {
  const e = labelEntry(tu, name);
  const l = tu.labels[e].copy();
  const at = l.label;
  tu.ir.back.room[at] |= bitOf(l.depth !== 0xffffffff);
  tu.f.flags = (tu.f.flags | (bitOf(l.depth !== 0xffffffff) * FN_MAY_NOT_END)) >>> 0;
  if (l.depth === 0xffffffff) {
    tu.labels[e].array = Math.min(l.array, tu.ir.vars.length);
  } else if (l.array !== 0) {
    if (!tu.unwind.some(x => x.func === 0 && x.what === l.array)) return err(tu, JUMPS_TO_ARRAY);
  }
  if (tu.unwind.length === tu.f.unwindBase) {
    jmp(tu, l.label);
  } else if (l.depth !== 0xffffffff) {
    unwindTo(tu, l.depth);
    jmp(tu, l.label);
  } else {
    const from = label(tu);
    tu.gotos.push([e, from, tu.unwind.length]);
    jmp(tu, from);
  }
}

export function defineLabel(tu: Tu): void {
  const e = labelEntry(tu, tokV(tu.tok));
  if (tu.labels[e].depth !== 0xffffffff) return err(tu, "duplicate label");
  const array = newestArray(tu, tu.f.unwindBase);
  if (tu.labels[e].array <= array) return err(tu, JUMPS_TO_ARRAY);
  tu.labels[e].depth = tu.unwind.length;
  tu.labels[e].array = array;
  stmt(tu, S_LABEL, 2, tu.labels[e].label, 0);
  tu.f.nlabels++;
  next(tu);
  next(tu);
}

export function labelled(tu: Tu): void {
  const at = attrDefault();
  attributes(tu, at);
  if (tokK(tu.tok) === RC) return;
  if (startsType(tu, tu.tok) && !(tokK(tu.tok) === IDENT && tokK(peek(tu)) === COLON)) {
    localDeclaration(tu, at);
    return;
  }
  tu.f.hasToJump = (at.more & M_TAIL) !== 0 && tokK(tu.tok) === K_RETURN;
  statement(tu);
}

export function choiceOrLoop(tu: Tu): void {
  const x = tokK(tu.tok);
  switch (x) {
    case K_IF: {
      next(tu);
      expect(tu, LP);
      const other = label(tu);
      const known: boolean | null = condition(tu, false, other);
      const mark2 = mark(tu);
      const weight = tu.f.weight;
      expect(tu, RP);
      const nlabels = tu.f.nlabels;
      tu.f.weight = Math.max(0 + Math.trunc((weight * 3) / 4), 1);
      inScope(tu, statement);
      const dropped = known === false && nlabels === tu.f.nlabels;
      if (dropped) {
        dropCodeSince(tu, mark2);
        place(tu, other);
      }
      if (eat(tu, K_ELSE)) {
        const mark3 = mark(tu);
        const nlabels2 = tu.f.nlabels;
        const end = label(tu);
        if (!dropped) {
          jmp(tu, end);
          place(tu, other);
        }
        inScope(tu, statement);
        if (known === true && nlabels2 === tu.f.nlabels) dropCodeSince(tu, mark3);
        place(tu, end);
      } else if (!dropped) {
        place(tu, other);
      }
      tu.f.weight = weight;
      break;
    }
    case K_WHILE: {
      next(tu);
      expect(tu, LP);
      testedLoop(tu, false);
      break;
    }
    case K_FOR: {
      next(tu);
      expect(tu, LP);
      while (eat(tu, K_EXTENSION)) {}
      let holds = startsType(tu, tu.tok);
      if (!holds) {
        const x3 = tokK(tu.tok);
        holds = x3 === LB || x3 === K_STATIC_ASSERT;
      }
      if (holds) {
        const unwind = tu.unwind.length;
        openScope(tu, false);
        localDeclaration(tu, attrDefault());
        testedLoop(tu, true);
        if (tu.unwind.length !== unwind) leaveBlock(tu, unwind);
        closeScope(tu);
        return;
      }
      if (tokK(tu.tok) !== SEMI) {
        const e = expr(tu);
        discard(tu, e);
        endExpr(tu);
      }
      expect(tu, SEMI);
      testedLoop(tu, true);
      break;
    }
    default: {
      next(tu);
      const top = label(tu);
      const cont = label(tu);
      const end = label(tu);
      const weight = tu.f.weight;
      const slot = loopHead(tu, top, 0);
      tu.f.weight = tu.ctxs.length !== 0 ? weight : Math.min(weight * 8, 60000);
      const nlabels = tu.f.nlabels;
      loopBody(tu, end, cont);
      tu.ir.back.room[top] = bitOf(nlabels !== tu.f.nlabels);
      place(tu, cont);
      expect(tu, K_WHILE);
      expect(tu, LP);
      const x2: boolean | null = condition(tu, true, top);
      if (x2 !== null && !x2) {
        tu.ir.stmts[slot] = tu.ir.stmts[slot].withOp(S_NOP);
      } else {
        const last: u32 | null = irLastButForScopes(tu.ir);
        const alwaysRepeats = last !== null && tu.ir.stmts[last].op === S_JMP;
        tu.f.flags = (tu.f.flags | (FN_LOOPS | (bitOf(alwaysRepeats) * FN_MAY_NOT_END))) >>> 0;
      }
      tu.f.weight = weight;
      expect(tu, RP);
      expect(tu, SEMI);
      place(tu, end);
    }
  }
}
