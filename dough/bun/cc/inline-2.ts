// Made by tools/from-rust/cc.sh.
import { i64, u64, wrapI64, wrapU64 } from "dough";
import { filled, truncate, unreachable } from "../rust/core.ts";
import { appendPart, positionFrom } from "../rust/lists.ts";
import { AGG, CALL, CALL_NORETURN, COME_BACK_TO, CONST } from "./constants.ts";
import { F80, FCONST, FN_INLINED, FN_STRICT, GADDR, I32, I64, LADDR, LEX_COMMA } from "./constants-2.ts";
import { ONCE, PASSED_ON, RP } from "./constants-3.ts";
import {
  S_BRF,
  S_BRT,
  S_EVAL,
  S_JMP,
  S_LABEL,
  S_NOP,
  S_RET,
  S_SCOPE,
  S_SWITCH,
  TRAP,
  VAR,
  V_ESCAPES,
  V_VOLATILE,
  V_ZEXT,
  WRITTEN,
  X_TEMP,
} from "./constants-4.ts";
import { Cloner, Ex, ExKind } from "./records-2.ts";
import { Scope } from "./records-5.ts";
import { Template } from "./records-6.ts";
import { Tu, Var } from "./records-7.ts";
import { MT_SIZE } from "./tables.ts";
import { loadWide } from "./wide.ts";
import { tokK } from "./lex.ts";
import { exprScope, label, newVar, place, stmt, tuEval } from "./stmt.ts";
import { nodeImm, vtOf } from "./ir.ts";
import { tuBytesOfConstant } from "./vector-2.ts";
import { err } from "./pp.ts";
import { fconst, iconst, isConst, laddr, memx, rvx, setVar, varNode } from "./expr.ts";
import { rv, tempAgg } from "./expr-2.ts";
import { cast, conv, discard, hold, release } from "./expr-3.ts";
import { arm, assign, assignment } from "./expr-4.ts";
import { takeFromFrame } from "./decl-3.ts";
import { cloneNode } from "./inline-3.ts";
import { isWide } from "./types.ts";
import { eat, expect, next } from "./unit.ts";

export function inlineCall(tu: Tu, t: Template, fty: u32): Ex {
  const ft = tu.types[fty >>> 2].copy();
  const ret = (ft.base & 0xfffffffc) >>> 0;
  const rmt = tu.types[ret >>> 2].mt;
  takeFromFrame(tu, wrapI64(t.bytesOfVariables));
  exprScope(tu);
  const outer = tu.f.scope;
  const scope0 = tu.ir.scopes.length - t.f.scope0;
  const var0 = tu.ir.vars.length - 1;
  const label0 = tu.ir.alias.length - 1;
  const from = t.f.scope0;
  const to = t.f.scope1;
  for (let i = from; i < to; i++) {
    const s = t.ir.scopes[i];
    tu.ir.scopes.push(new Scope(s.parent === 0 ? outer : s.parent + scope0, 0, s.own, s.down, s.bytes));
  }
  const to2 = t.f.var1;
  for (let i = 1; i < to2; i++) {
    const v = t.ir.vars[i];
    tu.ir.vars.push(
      new Var(
        v.mt,
        v.fl & (V_VOLATILE | V_ESCAPES | V_ZEXT),
        v.reg,
        v.hint,
        v.size,
        v.align,
        v.scope + scope0,
        0,
        v.off,
        v.same !== 0 ? v.same + var0 : 0,
        0,
        v.numbers,
      ),
    );
  }
  const end = t.f.label1;
  for (let l = 1; l < end; l++) {
    tu.ir.alias.push(t.ir.alias[l] !== 0 ? t.ir.alias[l] + label0 : 0);
    tu.ir.back.push(t.ir.back.room[l]);
  }
  const map = tu.subst.length;
  const end2 = t.f.var1 + t.f.label1;
  for (let i = 0; i < end2; i++) {
    tu.subst.push(0);
  }
  let param: u32 = t.f.params;
  let result: u32 = 0;
  if (rmt === AGG) {
    result = tempAgg(tu, ret);
    const next2 = laddr(tu, result, 0);
    const at = map + t.ir.extra[param];
    tu.subst[at] = next2;
    param += 4;
  }
  next(tu);
  const endOfParams = t.f.params + t.f.nparams * 4;
  let i: u32 = 0;
  const slots: Gc<u32[]> = filled<u32>(16, 0xffffffff);
  while (tokK(tu.tok) !== RP) {
    const a = assignment(tu);
    const a2 = rv(tu, a);
    if (i >= ft.n || param >= endOfParams) return err(tu, "too many arguments");
    const pty = tu.params[ft.first + i].ty;
    const v = t.ir.extra[param];
    const new_ = v + var0;
    const uses = t.uses.room[v];
    tu.ir.vars[new_].scope = outer;
    if (tu.types[pty >>> 2].mt < AGG) {
      const n = conv(tu, a2, pty);
      const d = tu.ir.nodes[n];
      const fixed = (uses & WRITTEN) === 0 && (tu.ir.vars[new_].fl & V_VOLATILE) === 0;
      if (
        fixed &&
        (d.op === CONST ||
          d.op === FCONST ||
          d.op === LADDR ||
          d.op === GADDR ||
          (uses === ONCE && i < 16) ||
          (d.ty > F80 && tuBytesOfConstant(tu, n) !== null))
      ) {
        const at = map + v;
        tu.subst[at] = n;
        if (i < 16) {
          const next2 = hold(tu, n);
          slots[i] = next2;
        }
      } else if (uses === 0) {
        tuEval(tu, n);
      } else {
        if (fixed && d.op === VAR && d.x === tu.ir.vars[new_].mt) tu.ir.vars[new_].same = d.a;
        const s = setVar(tu, new_, n);
        tuEval(tu, s);
      }
    } else {
      const a3 = cast(tu, a2, pty);
      const to3 = laddr(tu, new_, 0);
      const d = tu.ir.nodes[a3.n];
      if (a3.k === ExKind.E_MEM && (uses & WRITTEN) === 0 && d.op === LADDR) {
        tu.ir.vars[new_].same = d.a;
        tu.ir.vars[new_].off = d.b | 0;
      }
      const s = assign(tu, memx(to3, (pty & 0xfffffffc) >>> 0), a3);
      discard(tu, s);
    }
    param += 4;
    i++;
    if (!eat(tu, LEX_COMMA)) break;
    if (tokK(tu.tok) === RP) return err(tu, "expression expected");
  }
  if (param !== endOfParams) return err(tu, "too few arguments");
  expect(tu, RP);
  const end3 = Math.min(i, 16);
  for (let i2 = end3 - 1; i2 >= 0; i2--) {
    const v = t.ir.extra[endOfParams - (ft.n - i2) * 4];
    if (slots[i2] !== 0xffffffff) {
      const next2 = release(tu, slots[i2], tu.subst[map + v]);
      const at = map + v;
      tu.subst[at] = next2;
    }
  }
  const end4 = t.f.var1;
  for (let v = 1; v < end4; v++) {
    if (tu.subst[map + t.ir.vars[v].same] !== 0) tu.ir.vars[v + var0].same = 0;
  }
  tu.f.flags = (tu.f.flags | (t.f.flags & FN_STRICT)) >>> 0;
  const c = new Cloner(t, map, var0, label0, map + t.f.var1, tu.assigned.length);
  const stmts = t.ir.stmts;
  const real = positionFrom(0, stmts.length, i2 => {
    const s = stmts[i2];
    return !(s.op === S_NOP || s.op === S_SCOPE);
  })!;
  let value: u32;
  if (stmts[real].op === S_RET && rmt !== AGG) {
    tu.f.scope = outer;
    const from2 = var0 + 1;
    const end5 = var0 + t.f.var1;
    for (let v = from2; v < end5; v++) {
      tu.ir.vars[v].scope = outer;
    }
    value = cloneNode(tu, c, stmts[real].a);
  } else {
    const vt = vtOf(rmt);
    if (rmt < AGG) result = newVar(tu, vt, MT_SIZE[vt], MT_SIZE[vt]);
    const known = cloneStmts(tu, c, scope0, rmt < AGG ? result : 0);
    const from2 = t.f.scope0 + scope0;
    const end5 = t.f.scope1 + scope0;
    for (let s = end5 - 1; s >= from2; s--) {
      const d = tu.ir.scopes[s].copy();
      tu.ir.scopes[d.parent].calls = (tu.ir.scopes[d.parent].calls | d.calls) >>> 0;
    }
    tu.f.scope = outer;
    stmt(tu, S_SCOPE, 0, outer, 0);
    if (known !== 0) {
      value = known;
    } else if (rmt < AGG) {
      value = varNode(tu, result);
    } else {
      value = 0;
    }
  }
  tu.f.flags = (tu.f.flags | ((t.f.flags & PASSED_ON) | FN_INLINED)) >>> 0;
  tu.f.folds = (tu.f.folds + 1) >>> 0;
  truncate(tu.subst, map);
  truncate(tu.assigned, c.assigned);
  if (rmt === AGG) {
    const base = memx(laddr(tu, result, 0), ret);
    const e = new Ex(base.n, base.ty, base.aux, base.path, base.k, X_TEMP, base.bfo, base.bfw);
    return isWide(tu, ret) ? loadWide(tu, e) : e;
  }
  if (value === 0 && rmt < AGG) {
    const vt = vtOf(rmt);
    return rvx(vt <= I64 ? iconst(tu, vt, 0n) : fconst(tu, vt, 0), ret);
  }
  return rvx(value, ret);
}

/** What has been assigned is only known as far as no other way leads. */
export function forgetAssigned(tu: Tu, c: Cloner): void {
  const end = tu.assigned.length;
  for (let i = c.assigned; i < end; i++) {
    const at = tu.assigned[i];
    tu.subst[at] = 0;
  }
  truncate(tu.assigned, c.assigned);
}

/** Returns the result if it is a constant. */
export function cloneStmts(tu: Tu, c: Cloner, scope0: u32, result: u32): u32 {
  const t = c.t;
  const weight = tu.f.weight;
  const end = label(tu);
  const resolve = (l: u32): u32 => {
    while (t.ir.alias[l] !== 0) {
      l = t.ir.alias[l];
    }
    return l;
  };
  tu.f.scope = t.f.scope0 + scope0;
  stmt(tu, S_SCOPE, 0, tu.f.scope, 0);
  let live: boolean = true;
  let leftFor: u32 = 0;
  let returns: i32 = 0;
  let returned: u32 = 0;
  for (const s of t.ir.stmts) {
    {
      switch (s.op) {
        case S_NOP: {
          continue;
        }
        case S_SCOPE: {
          tu.f.scope = s.a + scope0;
          stmt(tu, S_SCOPE, 0, tu.f.scope, 0);
          continue;
        }
        case S_LABEL: {
          const jumps = tu.subst[c.seen + s.a];
          const isMet = t.ir.back.room[s.a] !== 0 || (s.b !== 0 && tu.subst[c.seen + resolve(s.b)] !== 0);
          const isHead = s.x !== 0 || (t.places.room[s.a] & COME_BACK_TO) !== 0;
          if (isMet || isHead || (jumps !== 0 && (live || jumps > 1 || leftFor !== s.a))) forgetAssigned(tu, c);
          live ||= isMet || jumps !== 0;
          if (live) {
            leftFor = 0;
            stmt(tu, S_LABEL, s.x, s.a + c.label0, s.b !== 0 ? s.b + c.label0 : 0);
          }
          continue;
        }
      }
      if (!live) continue;
    }
    tu.f.weight = Math.min(Math.max(0 + Math.trunc((weight * s.pad) / 16), 1), 60000);
    const n = s.op === S_JMP ? 0 : cloneNode(tu, c, s.a);
    const jump = (me: Tu, l: u32): u32 => {
      const at = c.seen + resolve(l);
      me.subst[at]++;
      return l + c.label0;
    };
    matched: {
      arm: {
        switch (s.op) {
          case S_EVAL: {
            tuEval(tu, n);
            const d = tu.ir.nodes[n];
            live = !(d.op === TRAP || (d.op === CALL && (d.x & CALL_NORETURN) !== 0));
            break matched;
          }
          case S_BRT:
          case S_BRF: {
            if (!isConst(tu, n)) {
              const l = jump(tu, s.b);
              stmt(tu, s.op, s.x, n, l);
              break matched;
            }
            if ((nodeImm(tu.ir.nodes[n]) !== 0n) !== (s.op === S_BRT)) break matched;
            break arm;
          }
          case S_JMP: {
            break arm;
          }
          case S_RET: {
            returns = returns + 1;
            returned = n;
            leftFor = 0;
            const n2 = result !== 0 && n !== 0 ? setVar(tu, result, n) : n;
            tuEval(tu, n2);
            stmt(tu, S_JMP, 0, 0, end);
            live = false;
            break matched;
          }
          default: {
            const count = t.ir.extra[s.b];
            const case_ = (i: u32, k: u32): i64 =>
              wrapI64(u64(t.ir.extra[s.b + 1 + i * 5 + k]) | wrapU64(u64(t.ir.extra[s.b + 2 + i * 5 + k]) << 32n));
            if (isConst(tu, n)) {
              const v: i64 = s.x !== 0 && tu.ir.nodes[n].ty === I32 ? i64(tu.ir.nodes[n].b) : nodeImm(tu.ir.nodes[n]);
              let found: u32 | null = null;
              for (let item = 0; item < count; item++) {
                if (wrapU64(wrapI64(v - case_(item, 0))) <= wrapU64(wrapI64(case_(item, 2) - case_(item, 0)))) {
                  found = item;
                  break;
                }
              }
              const l = jump(tu, found !== null ? t.ir.extra[s.b + 5 + found * 5] : s.c);
              stmt(tu, S_JMP, 0, 0, l);
            } else {
              const at = tu.ir.extra.length;
              appendPart(tu.ir.extra, t.ir.extra, s.b, s.b + 1 + count * 5);
              for (let i = 0; i < count; i++) {
                const next = jump(tu, t.ir.extra[s.b + 5 + i * 5]);
                const at6 = at + 5 + i * 5;
                tu.ir.extra[at6] = next;
              }
              const slot = stmt(tu, S_SWITCH, s.x, n, at);
              const next = jump(tu, s.c);
              tu.ir.stmts[slot] = tu.ir.stmts[slot].withC(next);
            }
            live = false;
            leftFor = 0;
            break matched;
          }
        }
        unreachable();
      }
      const l = jump(tu, s.b);
      stmt(tu, S_JMP, 0, 0, l);
      const next = resolve(s.b);
      live = false;
      leftFor = next;
    }
  }
  tu.f.weight = weight;
  place(tu, end);
  const isKnown = result !== 0 && returns === 1 && !live && isConst(tu, returned);
  if (isKnown) return returned;
  return 0;
}
