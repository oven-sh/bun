// Made by tools/from-rust/cc.sh.
import { i64, int } from "dough";
import { Ref } from "../rust/core.ts";
import { maxI64 } from "../rust/integers.ts";
import { AGG, ALLOCA, AND, ASSIGN, A_AUTOTYPE, A_CONSTEXPR, A_THREAD, CONST } from "./constants.ts";
import {
  FCONST,
  FN_ALLOCA,
  F_CALL,
  F_SIDE,
  GADDR,
  I32,
  I64,
  KARRAY,
  KFUNC,
  KVLA,
  K_ASM,
  K_ATTRIBUTE,
  K_EXTERN,
  K_STATIC,
  K_STATIC_ASSERT,
  K_TYPEDEF,
  LC,
  LEX_COMMA,
} from "./constants-2.ts";
import { Q_CONST, Q_VOL, RC, SEMI, SY_AGG } from "./constants-3.ts";
import { SY_TLS, SY_VAR, SY_VLA, TF_ATOMIC, VOID, V_VOLATILE } from "./constants-4.ts";
import { Attr } from "./records.ts";
import { Ex, ExKind } from "./records-2.ts";
import type { Initializer } from "./records-4.ts";
import { Tu } from "./records-7.ts";
import { checkGlobal, checkParameters, checkStorageOfLocal, errAboutTrue, requireNewName } from "./checks.ts";
import { tokK } from "./lex.ts";
import { addCleanup, endExpr, namedVar, newVar, saveStack, tuEval } from "./stmt.ts";
import { localInit } from "./init-2.ts";
import { err } from "./pp.ts";
import { ofType } from "./more.ts";
import { addOff, hasOnlyReadConstants, iconst, laddr, memx, mk, rvx, setVar, varNode } from "./expr.ts";
import { bin, noteCall } from "./expr-2.ts";
import { conv, discard } from "./expr-3.ts";
import { assign, assignment } from "./expr-4.ts";
import { callRuntime } from "./expr-6.ts";
import { pinVariable } from "./asm-statement-3.ts";
import { specifiers, specifiersBehind } from "./decl-2.ts";
import { adjustParameter, declarator, declareGlobal, staticAssert, takeFromFrame } from "./decl-3.ts";
import {
  afterDeclarator,
  beginInitializer,
  declareStatic,
  noteAlignment,
  staticLocal,
  symFlags,
  typedef,
  valueWithType,
} from "./decl-4.ts";
import { kind, requireInitializableType, withFixedLength } from "./types.ts";
import { declare, eat, enterScope, expect, next, popSyms } from "./unit.ts";

export function oldParameters(tu: Tu, f: u32): void {
  "use cold";
  const first = tu.types[f >>> 2].first;
  const n = tu.types[f >>> 2].nall;
  const base = tu.paramStack.length;
  const mark = tu.syms.length;
  enterScope(tu);
  while (tokK(tu.tok) !== LC && tokK(tu.tok) !== SEMI && tokK(tu.tok) !== LEX_COMMA) {
    const s = specifiers(tu);
    while (tokK(tu.tok) !== SEMI) {
      let name: u32 = 0;
      const at = s.at.copy();
      const lent = new Ref<u32>(name);
      const result = declarator(tu, s.ty, lent, at);
      name = lent.value;
      let ty: u32 = result;
      const lent2 = new Ref<u32>(ty);
      afterDeclarator(tu, lent2, at);
      ty = lent2.value;
      const ty2 = adjustParameter(tu, ty);
      const end = first + n;
      let found: u32 | null = null;
      for (let item = first; item < end; item++) {
        if (tu.params[item].name === name) {
          found = item;
          break;
        }
      }
      if (found === null) return err(tu, "no such parameter");
      tu.params[found] = tu.params[found].withTy(ty2);
      tu.paramStack.push(tu.params[found]);
      if (!eat(tu, LEX_COMMA)) break;
    }
    expect(tu, SEMI);
  }
  checkParameters(tu, base);
  tu.depth--;
  popSyms(tu, mark);
  while (tu.paramStack.length > base) {
    const p = tu.paramStack.pop()!;
    const to = first + n;
    for (let i = first; i < to; i++) {
      tu.params[i] = tu.params[i].withVar(tu.params[i].name === p.name ? p.var_ : tu.params[i].var_);
    }
  }
}

/** A variable in the frame, declared under its name. */
export function declareLocal(tu: Tu, name: u32, ty: u32, align: u32): Ex {
  const t = tu.types[ty >>> 2].copy();
  const align2 = Math.max(t.align, align);
  requireInitializableType(tu, ty);
  takeFromFrame(tu, t.size);
  if (align2 > 16) takeFromFrame(tu, i64(align2));
  const v = namedVar(tu, t.mt, int(maxI64(t.size, 0n) & 0xffffffffn), align2);
  ofType(tu, v, ty);
  return declareVariable(tu, name, ty, v);
}

export function declareVariable(tu: Tu, name: u32, ty: u32, v: u32): Ex {
  "use inline";
  const t = tu.types[ty >>> 2];
  if (t.mt < AGG && (t.fl & TF_ATOMIC) === 0) {
    if ((ty & Q_VOL) !== 0) tu.ir.vars[v].fl |= V_VOLATILE;
    declare(tu, name, SY_VAR, ty, v);
    const base = rvx(v, ty);
    return new Ex(base.n, base.ty, base.aux, base.path, ExKind.E_VAR, base.fl, base.bfo, base.bfw);
  }
  declare(tu, name, SY_AGG, ty, v);
  return memx(laddr(tu, v, 0), ty);
}

export function localDeclaration(tu: Tu, ahead: Attr): void {
  const s = specifiersBehind(tu, ahead);
  if (eat(tu, SEMI)) return;
  if (tokK(tu.tok) === K_STATIC_ASSERT) {
    staticAssert(tu);
    return;
  }
  for (;;) {
    let name: u32 = 0;
    const at = s.at.copy();
    const lent = new Ref<u32>(name);
    const result = declarator(tu, s.ty, lent, at);
    name = lent.value;
    let ty: u32 = result;
    const x2 = tokK(tu.tok);
    if (x2 === K_ATTRIBUTE || x2 === K_ASM || at.mode !== 0 || (at.fl & A_CONSTEXPR) !== 0) {
      const lent2 = new Ref<u32>(ty);
      afterDeclarator(tu, lent2, at);
      ty = lent2.value;
    }
    const block = tu.f.scope;
    let read: Ex | null = null;
    if ((at.fl & A_AUTOTYPE) !== 0) {
      const lent2 = new Ref<u32>(ty);
      const result2 = valueWithType(tu, lent2, s.storage === K_STATIC);
      ty = lent2.value;
      read = result2;
    }
    if (name === 0) return err(tu, "identifier expected");
    if (kind(tu, ty) === KVLA && (s.storage === K_STATIC || s.storage === K_EXTERN || tokK(tu.tok) === ASSIGN))
      ty = withFixedLength(tu, ty);
    const t = tu.types[ty >>> 2].copy();
    if (s.storage !== 0 || (at.fl & A_THREAD) !== 0) checkStorageOfLocal(tu, s, ty);
    const hasLinkage = t.kind === KFUNC || s.storage === K_EXTERN;
    if (s.storage !== K_TYPEDEF && !hasLinkage) requireNewName(tu, name);
    if (s.storage === K_TYPEDEF) {
      typedef(tu, name, ty, at);
    } else if (hasLinkage) {
      checkGlobal(tu, name, ty, K_EXTERN, at);
      const fl = symFlags(tu, name, at, s.storage);
      const sym = declareGlobal(tu, name, ty, K_EXTERN, fl);
      if (at.asmName !== 0 && tu.syms[sym].v === 0) tu.syms[sym].val = i64(at.asmName);
      if ((at.fl & A_THREAD) !== 0) tu.syms[sym].kind = SY_TLS;
      noteAlignment(tu, sym, at.align);
      if (tokK(tu.tok) === LC) {
        return err(tu, "unsupported: nested function");
      }
    } else if (s.storage === K_STATIC) {
      const sym = declareStatic(tu, name, ty, at);
      const initializer: Initializer = beginInitializer(tu, read);
      staticLocal(tu, sym, at, initializer);
      noteAlignment(tu, sym, at.align);
    } else {
      const e = read;
      if (e !== null) {
        const old = tu.f.scope;
        tu.f.scope = block;
        const l = declareLocal(tu, name, ty, at.align);
        tu.f.scope = old;
        const a = assign(tu, l, e);
        discard(tu, a);
        endExpr(tu);
        if (at.cleanup !== 0) {
          addCleanup(tu, at.cleanup, l);
        }
      } else if (t.kind === KVLA) {
        endExpr(tu);
        saveStack(tu);
        const size = varNode(tu, t.first);
        const align: i64 = i64(Math.max(t.align, at.align));
        const more: i64 = align > 16n ? align - 1n : i64(0);
        const room = addOff(tu, size, more);
        const mask = iconst(tu, I64, ~more);
        const a = alloca(tu, room);
        const a2 = addOff(tu, a, more);
        const a3 = bin(tu, AND, I64, a2, mask);
        const v = newVar(tu, I64, 8, 8);
        const n = setVar(tu, v, a3);
        tuEval(tu, n);
        declare(tu, name, SY_VLA, ty, v);
        if (eat(tu, ASSIGN)) {
          expect(tu, LC);
          expect(tu, RC);
          const args = varNode(tu, v);
          const args2 = iconst(tu, I32, 0n);
          const n2 = callRuntime(tu, "memset", VOID, [args, args2, size]);
          tuEval(tu, n2);
        }
      } else {
        endExpr(tu);
        if (t.size < 0n && !(t.kind === KARRAY && tokK(tu.tok) === ASSIGN)) {
          errAboutTrue(tu, "incomplete type", ty);
          return;
        }
        const l = declareLocal(tu, name, ty, at.align);
        if (at.asmName !== 0) pinVariable(tu, l, at.asmName);
        if (tokK(tu.tok) === ASSIGN) {
          next(tu);
          const sym = tu.syms.length - 1;
          if (l.k === ExKind.E_VAR && tokK(tu.tok) !== LC) {
            const folds = tu.f.folds;
            const e2 = assignment(tu);
            const v = conv(tu, e2, ty);
            let holds = (ty & 3) === Q_CONST;
            if (holds) {
              const x3 = tu.ir.nodes[v].op;
              holds = x3 === CONST || x3 === FCONST || x3 === GADDR;
            }
            if (holds && hasOnlyReadConstants(tu.f.folds, folds) && at.asmName === 0) tu.syms[sym].val = i64(v);
            const n = setVar(tu, l.n, v);
            tuEval(tu, n);
          } else {
            const ty2 = localInit(tu, l);
            tu.syms[sym].ty = ty2;
          }
          endExpr(tu);
        } else if (t.mt < I32 && l.k === ExKind.E_VAR) {
          const z = iconst(tu, I32, 0n);
          const n = setVar(tu, l.n, z);
          tuEval(tu, n);
        }
        if (at.cleanup !== 0) addCleanup(tu, at.cleanup, l);
      }
    }
    if (!eat(tu, LEX_COMMA)) {
      endExpr(tu);
      expect(tu, SEMI);
      return;
    }
  }
}

export function alloca(tu: Tu, size: u32): u32 {
  tu.f.flags = (tu.f.flags | FN_ALLOCA) >>> 0;
  noteCall(tu);
  return mk(tu, ALLOCA, I64, F_CALL | F_SIDE | 16, 0, size, 0, 0);
}
