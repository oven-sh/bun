// Made by tools/from-rust/cc.sh.
import { int, wrapU64 } from "dough";
import { USIZE_MAX, append, truncate, wrappingSub } from "../rust/core.ts";
import { Wide } from "../rust/wide.ts";
import { anyFrom, appendPart } from "../rust/lists.ts";
import { maxI64 } from "../rust/integers.ts";
import { AGG, A_GPR, COLON } from "./constants.ts";
import {
  EOF,
  FN_LOOPS,
  FN_VLA,
  FRAMEADDR,
  FRAME_FOR_HANDLER,
  F_SIDE,
  HAS_ADDRESS,
  I64,
  IDENT,
  KFUNC,
  K_ASM,
  K_ATTRIBUTE,
  K_EXTENSION,
  K_IF,
  K_LABEL,
  K_RETURN,
  K_STATIC_ASSERT,
  LABELADDR,
  LB,
  LC,
} from "./constants-2.ts";
import { NOREG, RC, RP, SEMI, SPRESTORE, SPSAVE, SY_GLOBAL } from "./constants-3.ts";
import { S_EVAL, S_JMP, S_LABEL, S_NOP, S_SCOPE, T_VOID, VOID, V_SHORT, WAS_LABEL, WEIGHT, X_MADE_HERE, X_TEMP } from "./constants-4.ts";
import { Body } from "./records.ts";
import { Ex, ExKind } from "./records-2.ts";
import { FnState, Head } from "./records-3.ts";
import { Label, Mark } from "./records-4.ts";
import { Reading } from "./records-5.ts";
import { Stmt } from "./records-6.ts";
import { Tu, Unwind, Var } from "./records-7.ts";
import { MT_SIZE } from "./tables.ts";
import { tokK } from "./lex.ts";
import { defineLabel, labelled } from "./stmt-2.ts";
import { statement } from "./stmt-3.ts";
import { alignUp, uVecAddLabel, uVecAddScope, uVecAddStmt, uVecAddU32, uVecAddVar } from "./util.ts";
import { irLastButForScopes, irReset, newScope, nodeImm, vtOf } from "./ir.ts";
import { err } from "./pp.ts";
import { gaddr, isConst, laddr, memx, mk, rvx, setVar, varNode } from "./expr.ts";
import { rv, stash, tuCopy } from "./expr-2.ts";
import { discard, jumpIf } from "./expr-3.ts";
import { addressOf, expr } from "./expr-4.ts";
import { emitCall } from "./expr-6.ts";
import { asmStatements } from "./asm-statement.ts";
import { attrDefault, startsType } from "./decl.ts";
import { gsymOf } from "./decl-3.ts";
import { alloca, localDeclaration } from "./decl-5.ts";
import { kind } from "./types.ts";
import { enterScope, expect, identifier, lookup, next, peek, popSyms } from "./unit.ts";

export function fnStateDefault(): FnState {
  return new FnState(
    0,
    0,
    0,
    0,
    false,
    false,
    false,
    false,
    false,
    0,
    0,
    new Wide(0n, 0n),
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    false,
    0,
    0,
    0,
    0,
    0n,
    0,
    0,
    0,
    [0, 0, 0],
    0,
    0,
    [0, 0, 0],
    0,
    0,
    0,
  );
}

export function readingKeepStateOfFunction(reading: Reading, f: FnState): void {
  reading.f = f.copy();
}

export function mark(tu: Tu): Mark {
  "use inline";
  return new Mark(tu.ir.stmts.length, tu.f.scope, tu.f.exprScope, tu.f.exprMarker, tu.f.folds, tu.ir.vars.length, tu.f.bytesOfObjects);
}

/** Behind what is not evaluated, however the function is read. */
export function rewind(tu: Tu, m: Mark): void {
  dropCodeSince(tu, m);
  tu.f.bytesOfObjects = m.bytesOfObjects;
  const from = m.vars;
  for (let i = from; i < tu.ir.vars.length; i++) {
    const item = tu.ir.vars[i];
    if (item.mt !== AGG) continue;
    item.size = 0;
  }
}

export function dropCodeSince(tu: Tu, m: Mark): void {
  "use inline";
  truncateStatements(tu, m.stmts);
  tu.f.scope = m.scope;
  tu.f.exprScope = m.exprScope;
  tu.f.exprMarker = m.exprMarker;
  tu.f.folds = m.folds;
}

export function hasEffectsSince(tu: Tu, m: Mark): boolean {
  const from = m.stmts;
  return anyFrom(from, tu.ir.stmts.length, i => {
    const it = tu.ir.stmts[i];
    return !(it.op === S_NOP || it.op === S_SCOPE || it.op === S_LABEL);
  });
}

export function truncateStatements(tu: Tu, n: u32): void {
  truncate(tu.ir.stmts, n);
  const at: u32 | null = irLastButForScopes(tu.ir);
  if (at !== null && tu.ir.stmts[at].op === S_NOP && tu.ir.stmts[at].x === WAS_LABEL) {
    tu.ir.stmts[at] = tu.ir.stmts[at].withOp(S_LABEL);
    tu.ir.stmts[at] = tu.ir.stmts[at].withX(0);
    const label = tu.ir.stmts[at].a;
    tu.ir.alias[label] = 0;
    return;
  }
}

export function stmt(tu: Tu, op: u8, x: u8, a: u32, b: u32): u32 {
  "use inline";
  return uVecAddStmt(tu.ir.stmts, new Stmt(op, x, tu.f.weight & 0xffff, a, b, 0));
}

export function tuEval(tu: Tu, n: u32): void {
  "use inline";
  if ((tu.ir.nodes[n].fl & F_SIDE) !== 0) {
    stmt(tu, S_EVAL, 0, n, 0);
    return;
  }
}

export function label(tu: Tu): u32 {
  "use inline";
  tu.ir.back.push(0);
  return uVecAddU32(tu.ir.alias, 0);
}

export function place(tu: Tu, l: u32): void {
  "use inline";
  if (l !== 0) {
    stmt(tu, S_LABEL, 0, l, 0);
    return;
  }
}

export function jmp(tu: Tu, l: u32): void {
  "use inline";
  const at: u32 | null = irLastButForScopes(tu.ir);
  if (at !== null && tu.ir.stmts[at].op === S_LABEL && tu.ir.stmts[at].x === 0) {
    tu.ir.stmts[at] = tu.ir.stmts[at].withOp(S_NOP);
    tu.ir.stmts[at] = tu.ir.stmts[at].withX(WAS_LABEL);
    const label = tu.ir.stmts[at].a;
    tu.ir.alias[label] = l;
  }
  stmt(tu, S_JMP, 0, 0, l);
}

export function newVar(tu: Tu, mt: u8, size: u32, align: u32): u32 {
  "use inline";
  return uVecAddVar(tu.ir.vars, new Var(mt, 0, NOREG, NOREG, size, align, tu.f.scope, 0, 0, 0, 0, 0));
}

/** A variable that every reading of the function makes, in the same order. */
export function namedVar(tu: Tu, mt: u8, size: u32, align: u32): u32 {
  "use inline";
  const v = newVar(tu, mt, size, align);
  tu.named.push(v);
  return v;
}

export function isOutsideOfCode(tu: Tu): boolean {
  return tu.depth === 0 || tu.inStatic !== 0;
}

export function openScope(tu: Tu, calls: boolean): u32 {
  tu.f.scope = uVecAddScope(tu.ir.scopes, newScope(tu.f.scope, calls));
  return stmt(tu, S_SCOPE, 0, tu.f.scope, 0);
}

export function closeScope(tu: Tu): void {
  const s = tu.ir.scopes[tu.f.scope].copy();
  tu.ir.scopes[s.parent].calls = (tu.ir.scopes[s.parent].calls | s.calls) >>> 0;
  tu.f.scope = s.parent;
  stmt(tu, S_SCOPE, 0, s.parent, 0);
}

/** The temporaries of a full expression have a scope of their own. */
export function exprScope(tu: Tu): void {
  "use inline";
  if (tu.f.exprScope === 0) {
    tu.f.exprMarker = openScope(tu, tu.f.exprCalls);
    tu.f.exprScope = tu.f.scope;
    return;
  }
}

export function endExpr(tu: Tu): void {
  "use inline";
  if (tu.f.exprScope !== 0) {
    tu.ir.vars[tu.f.short].fl |= V_SHORT;
    tu.f.short = 0;
    closeScope(tu);
    tu.f.exprScope = 0;
  }
  tu.f.exprCalls = false;
}

export function temp(tu: Tu, ty: u8): u32 {
  exprScope(tu);
  return newVar(tu, ty, MT_SIZE[ty], MT_SIZE[ty]);
}

export function beginToplevel(tu: Tu): void {
  irReset(tu.ir);
  truncate(tu.named, tu.namedBase);
  beginFunction(tu);
}

export function beginBody(tu: Tu, b: Body): void {
  beginToplevel(tu);
  const at = wrappingSub(b.head, 1);
  if (at < tu.g.heads.length) {
    const head = tu.g.heads[at];
    tu.ir = head.ir.clone();
    append(tu.named, head.named);
    tu.f = new FnState(
      head.f.weight,
      head.f.scope,
      head.f.exprScope,
      head.f.exprMarker,
      head.f.exprCalls,
      head.f.template,
      head.f.isInBody,
      head.f.atStatement,
      head.f.hasToJump,
      head.f.how,
      head.f.flags,
      head.f.features,
      head.f.nlabels,
      head.f.pointersToTables,
      head.f.name,
      tu.f.paramBase,
      tu.f.labelBase,
      head.f.ret,
      head.f.retPtr,
      head.f.out,
      head.f.brk,
      head.f.cont,
      head.f.brkDepth,
      head.f.contDepth,
      tu.f.unwindBase,
      head.f.default_,
      head.f.switchTy,
      head.f.switchDepth,
      head.f.isAsOnWindows,
      head.f.gprs,
      head.f.fprs,
      head.f.stack,
      head.f.saveArea,
      head.f.bytesOfObjects,
      head.f.body,
      head.f.nextStatic,
      head.f.short,
      head.f.choice,
      head.f.leave,
      head.f.leaveDepth,
      head.f.ofException,
      head.f.loops,
      head.f.nested,
      head.f.folds,
    );
    return;
  }
}

export function keepHead(tu: Tu): u32 {
  if (tu.ir.vars.length === 1) return 0;
  tu.g.heads.push(new Head(tu.ir.clone(), tu.f.copy(), tu.named.slice(tu.namedBase)));
  return tu.g.heads.length;
}

export function beginFunction(tu: Tu): void {
  tu.f = fnStateDefault();
  tu.f.weight = WEIGHT;
  tu.f.labelBase = tu.labels.length;
  tu.f.unwindBase = tu.unwind.length;
  tu.f.paramBase = tu.paramStack.length;
  tu.f.scope = uVecAddScope(tu.ir.scopes, newScope(0, false));
}

export function checkNumberOfLabels(tu: Tu): void {
  if (tu.labels.length >= 0x1000000) return err(tu, "too many labels in one function");
}

export function labelEntry(tu: Tu, id: u32): u32 {
  const e = tu.idents[id].label;
  if (e > tu.f.labelBase) return e - 1;
  const label2 = label(tu);
  checkNumberOfLabels(tu);
  tu.idents[id].label = tu.labels.length + 1;
  return uVecAddLabel(tu.labels, new Label(id, e, label2, 0xffffffff, 0xffffffff));
}

export function userLabel(tu: Tu, id: u32): u32 {
  const e = labelEntry(tu, id);
  const at = tu.labels[e].label;
  tu.ir.back.room[at] |= HAS_ADDRESS;
  return tu.labels[e].label;
}

export function unwindTo(tu: Tu, depth: u32): void {
  unwindBetween(tu, depth, tu.unwind.length);
}

export function unwindBetween(tu: Tu, depth: u32, from: u32): void {
  for (let i = from - 1; i >= depth; i--) {
    const u = tu.unwind[i].copy();
    let n: u32;
    if (u.func === 0) {
      n = restoreStackPointer(tu, u.what);
    } else {
      const base = tu.args.length;
      tu.args.push(u.what);
      tu.args.push(A_GPR);
      if (tu.ir.nodes[u.func].op === LABELADDR) passFrame(tu, FRAME_FOR_HANDLER);
      n = emitCall(tu, u.func, base, 0, VOID, 0, 0, 0, 0);
    }
    tuEval(tu, n);
  }
}

/** As the second argument. */
export function passFrame(tu: Tu, how: u8): void {
  const frame = mk(tu, FRAMEADDR, I64, 16, how, 0, 0, 0);
  tu.args.push(frame, A_GPR | 1);
}

export function variableWithStackPointer(tu: Tu): u32 {
  const v = newVar(tu, I64, 8, 8);
  const n = mk(tu, SPSAVE, I64, F_SIDE | 16, 0, 0, 0, 0);
  const n2 = setVar(tu, v, n);
  tuEval(tu, n2);
  return v;
}

export function restoreStackPointer(tu: Tu, v: u32): u32 {
  const v2 = varNode(tu, v);
  return mk(tu, SPRESTORE, VOID, F_SIDE | 16, 0, v2, 0, 0);
}

export function saveStack(tu: Tu): void {
  tu.f.flags = (tu.f.flags | FN_VLA) >>> 0;
  const what = variableWithStackPointer(tu);
  tu.unwind.push(new Unwind(0, what));
}

/** The variable with the stack pointer ahead of the last array of variable length in scope. */
export function newestArray(tu: Tu, from: u32): u32 {
  let found: View<Unwind> | null = null;
  for (let i = tu.unwind.length - 1; i >= from; i--) {
    const item = tu.unwind[i];
    if (item.func === 0) {
      found = item;
      break;
    }
  }
  return found !== null ? found.what : 0;
}

/** What outlives the arrays of variable length that lie above it. */
export function allocaUntilReturn(tu: Tu, size: u32): u32 {
  let address: u32 = alloca(tu, size);
  const end = tu.unwind.length;
  for (let i = tu.f.unwindBase; i < end; i++) {
    if (tu.unwind[i].func === 0) {
      address = stash(tu, address);
      const n = mk(tu, SPSAVE, I64, F_SIDE | 16, 0, 0, 0, 0);
      const n2 = setVar(tu, tu.unwind[i].what, n);
      tuEval(tu, n2);
    }
  }
  return address;
}

export function addCleanup(tu: Tu, name: u32, l: Ex): void {
  const s = lookup(tu, name);
  if (tu.syms[s].kind !== SY_GLOBAL || kind(tu, tu.syms[s].ty) !== KFUNC) return err(tu, "cleanup takes a function");
  const g = gsymOf(tu, s);
  const func = gaddr(tu, g, 0n);
  const what = addressOf(tu, l).n;
  tu.unwind.push(new Unwind(func, what));
}

/** A jump to a label that is yet to come passes through what the blocks that it leaves have to do. */
export function leaveBlock(tu: Tu, depth: u32): void {
  "use cold";
  unwindTo(tu, depth);
  let skip: u32 = 0;
  const end = tu.gotos.length;
  for (let i = 0; i < end; i++) {
    const x = tu.gotos[i];
    const entry = x[0];
    const from = x[1];
    const at = x[2];
    if (at <= depth || at > tu.unwind.length || from === 0) continue;
    if (tu.labels[entry].depth !== 0xffffffff) {
      tu.ir.alias[from] = tu.labels[entry].label;
      tu.gotos[i] = [tu.gotos[i][0], 0, tu.gotos[i][2]];
      continue;
    }
    if (skip === 0) {
      skip = label(tu);
      jmp(tu, skip);
    }
    place(tu, from);
    unwindBetween(tu, depth, at);
    const to = depth > tu.f.unwindBase ? label(tu) : tu.labels[entry].label;
    jmp(tu, to);
    tu.gotos[i] = [entry, depth > tu.f.unwindBase ? to : 0, depth];
  }
  place(tu, skip);
  truncate(tu.unwind, depth);
}

/** The items of a block, up to its `}`. With `value` the last expression is kept. */
export function block(tu: Tu, value: boolean): Ex | null {
  const syms = tu.syms.length;
  const unwind = tu.unwind.length;
  const nlabels = tu.f.nlabels;
  const outer = tu.f.scope;
  let scoped: boolean = false;
  let localLabels: u32 = 0xffffffff;
  let last: Ex | null = null;
  enterScope(tu);
  next(tu);
  while (tokK(tu.tok) !== RC) {
    const k = tokK(tu.tok);
    if (k === EOF) {
      expect(tu, RC);
    } else if (k === K_EXTENSION) {
      next(tu);
    } else if (k === LB || (startsType(tu, tu.tok) && !(k === IDENT && tokK(peek(tu)) === COLON))) {
      if (!scoped && nlabels === tu.f.nlabels) {
        openScope(tu, false);
        scoped = true;
      }
      if (k === LB || k === K_ATTRIBUTE) {
        labelled(tu);
      } else {
        localDeclaration(tu, attrDefault());
      }
    } else if (k === K_LABEL) {
      localLabels = Math.min(localLabels, tu.labels.length);
      while (tokK(tu.tok) !== SEMI) {
        next(tu);
        const label2 = label(tu);
        const id = identifier(tu);
        checkNumberOfLabels(tu);
        const old = tu.idents[id].label;
        tu.idents[id].label = tu.labels.length + 1;
        tu.labels.push(new Label(id, old, label2, 0xffffffff, 0xffffffff));
        tu.localLabels.push(tu.labels.length - 1);
        next(tu);
      }
      next(tu);
    } else if (k === K_ASM) {
      asmStatements(tu, USIZE_MAX);
    } else if (value && k === IDENT && tokK(peek(tu)) === COLON) {
      defineLabel(tu);
    } else if (value && (k < K_IF || k > K_RETURN) && k !== LC && k !== SEMI && k !== K_STATIC_ASSERT) {
      const e = expr(tu);
      expect(tu, SEMI);
      if (tokK(tu.tok) === RC) {
        last = keep(tu, e, outer);
      } else {
        discard(tu, e);
      }
      endExpr(tu);
    } else {
      statement(tu);
    }
  }
  if (tu.unwind.length !== unwind) leaveBlock(tu, unwind);
  for (;;) {
    let holds = tu.localLabels.length !== 0;
    if (holds) {
      const last2 = tu.localLabels.length - 1;
      holds = tu.localLabels[last2] >= localLabels;
    }
    if (!holds) break;
    const l = tu.labels[tu.localLabels.pop()!].copy();
    tu.idents[l.ident].label = l.prev;
  }
  if (scoped) closeScope(tu);
  tu.depth--;
  popSyms(tu, syms);
  return last;
}

/** The value of an expression in a variable of an outer scope. */
export function keep(tu: Tu, e: Ex, scope: u32): Ex {
  const e2 = rv(tu, e);
  const t = tu.types[e2.ty >>> 2].copy();
  if (t.mt === VOID) {
    discard(tu, e2);
    return rvx(0, T_VOID);
  }
  const var_ = (s: Tu, mt: u8, size: u32, align: u32): u32 => {
    const v = newVar(s, mt, size, align);
    s.ir.vars[v].scope = scope;
    return v;
  };
  if (e2.k === ExKind.E_PAIR) {
    const part = e2.n;
    const vt = tu.ir.nodes[part].ty;
    const size = MT_SIZE[vt];
    const v = var_(tu, vt, size, size);
    const s = setVar(tu, v, part);
    tuEval(tu, s);
    const x = varNode(tu, v);
    const part2 = e2.aux;
    const vt2 = tu.ir.nodes[part2].ty;
    const size2 = MT_SIZE[vt2];
    const v2 = var_(tu, vt2, size2, size2);
    const s2 = setVar(tu, v2, part2);
    tuEval(tu, s2);
    const x2 = varNode(tu, v2);
    return new Ex(x, e2.ty, x2, e2.path, e2.k, e2.fl, e2.bfo, e2.bfw);
  }
  if (t.mt === AGG) {
    const v = var_(tu, AGG, int(alignUp(wrapU64(maxI64(t.size, 1n)), 8n) & 0xffffffffn), Math.max(t.align, 8));
    const a = laddr(tu, v, 0);
    const c = tuCopy(tu, a, e2.n, t.size);
    tuEval(tu, c);
    const base = memx(a, e2.ty);
    return new Ex(base.n, base.ty, base.aux, base.path, base.k, X_TEMP | X_MADE_HERE, base.bfo, base.bfw);
  }
  if (isConst(tu, e2.n)) return e2;
  const vt = vtOf(t.mt);
  const v = var_(tu, vt, MT_SIZE[vt], MT_SIZE[vt]);
  const s = setVar(tu, v, e2.n);
  tuEval(tu, s);
  return new Ex(varNode(tu, v), e2.ty, e2.aux, e2.path, e2.k, e2.fl, e2.bfo, e2.bfw);
}

export function stmtExpr(tu: Tu): Ex {
  if (!tu.f.isInBody && tu.builtinsBeingRead === 0) return err(tu, "statements outside of a function");
  exprScope(tu);
  const scope = tu.f.exprScope;
  const marker = tu.f.exprMarker;
  tu.f.exprScope = 0;
  tu.f.exprCalls = false;
  tu.f.nested++;
  const e: Ex | null = block(tu, true);
  tu.f.nested--;
  tu.f.short = 0;
  tu.f.exprScope = scope;
  tu.f.exprMarker = marker;
  next(tu);
  expect(tu, RP);
  return e !== null ? e : rvx(0, T_VOID);
}

export function condition(tu: Tu, want: boolean, to: u32): boolean | null {
  const e = expr(tu);
  const known: boolean | null = e.k === ExKind.E_RV && isConst(tu, e.n) ? nodeImm(tu.ir.nodes[e.n]) !== 0n : null;
  jumpIf(tu, e, want, to);
  endExpr(tu);
  return known;
}

export function holdFrom(tu: Tu, at: u32): u32 {
  const base = tu.held.length;
  appendPart(tu.held, tu.ir.stmts, at, tu.ir.stmts.length);
  truncateStatements(tu, at);
  return base;
}

export function releaseFrom(tu: Tu, base: u32): void {
  appendPart(tu.ir.stmts, tu.held, base, tu.held.length);
  truncate(tu.held, base);
}

export function inScope(tu: Tu, read: (a: Tu) => void): void {
  "use inline";
  const syms = tu.syms.length;
  enterScope(tu);
  read(tu);
  tu.depth--;
  popSyms(tu, syms);
}

export function loopBody(tu: Tu, brk: u32, cont: u32): void {
  const f = tu.f.copy();
  tu.f.brk = brk;
  tu.f.cont = cont;
  tu.f.brkDepth = tu.unwind.length;
  tu.f.contDepth = tu.unwind.length;
  inScope(tu, statement);
  tu.f.brk = f.brk;
  tu.f.cont = f.cont;
  tu.f.brkDepth = f.brkDepth;
  tu.f.contDepth = f.contDepth;
}

/** Loops are numbered, for the function may be entered there. */
export function loopHead(tu: Tu, top: u32, entry: u32): u32 {
  tu.f.loops++;
  const s = stmt(tu, S_LABEL, 1, top, entry);
  tu.ir.stmts[s] = tu.ir.stmts[s].withC(tu.f.nested === 0 ? tu.f.loops : 0);
  return s;
}

export function headOfLoopInExpression(tu: Tu, top: u32): void {
  stmt(tu, S_LABEL, 1, top, 0);
  tu.f.flags = (tu.f.flags | FN_LOOPS) >>> 0;
}
