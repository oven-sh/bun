// Made by tools/from-rust/cc.sh.
import { bitOf, i64, u64, wrapI64 } from "dough";
import { unboundedShrU64 } from "../rust/integers.ts";
import { ADD, AGG, AMP, AND, ASSIGN, ATOMIC, BAR, CARET, COLON } from "./constants.ts";
import {
  EXACT,
  F32,
  F64,
  F_POST,
  F_SIDE,
  F_TRAP,
  I32,
  I64,
  INHERITED,
  IR_SHL,
  KARRAY,
  KBOOL,
  KFUNC,
  KHALF,
  KPTR,
  KSTRUCT,
  KUNION,
  KVECTOR,
  KVLA,
  KVOID,
  K_SIZEOF,
  K_TYPEOF,
  LC,
  LEX_COMMA,
  LP,
} from "./constants-2.ts";
import { MINUS, MULEQ, OR, OREQ, OROR, PLUS, POINTS, POSTSET, QUEST, Q_VOL, RMW, RP, STAR, SUB, SY_AGG } from "./constants-3.ts";
import {
  S_EVAL,
  S_NOP,
  TF_ATOMIC,
  TF_NULLPTR,
  T_BOOL,
  T_INT,
  T_LLONG,
  T_VOID,
  VOID,
  WRAPS,
  XOR,
  X_BITFIELD,
  X_FOLDED,
  X_LIKELY,
  X_MADE_HERE,
  X_NO_LVALUE,
  X_TEMP,
  X_UNLIKELY,
} from "./constants-4.ts";
import { Ex, ExKind } from "./records-2.ts";
import { Spec, Stmt } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { setPair, storeWide } from "./wide.ts";
import { errAboutEx, invalidOperandsU32, requireModifiable } from "./checks.ts";
import { tokK } from "./lex.ts";
import { dropCodeSince, exprScope, jmp, label, mark, place, rewind, temp, tuEval } from "./stmt.ts";
import { uVecAddStmt } from "./util.ts";
import { nodeImm, vtOf } from "./ir.ts";
import { objectForLiteral } from "./vector.ts";
import { updateVector } from "./vector-2.ts";
import { compoundLiteral } from "./init-2.ts";
import { isComplex, setParts, storeComplex } from "./complex.ts";
import { err } from "./pp.ts";
import { tagOf } from "./more.ts";
import {
  comma,
  escapes,
  iconst,
  isConst,
  laddr,
  mayRaiseException,
  memx,
  mk2,
  pair,
  prec,
  rvx,
  setVar,
  store,
  storeAtomic,
  storeLargeAtomic,
  updateAtomic,
  varNode,
} from "./expr.ts";
import { bin, copyHereAndNow, disguised, extractBits, rv, shortLived, stash, tempAgg, tuCopy, twice } from "./expr-2.ts";
import {
  binop,
  cast,
  commonType,
  conv,
  discard,
  hold,
  jumpIf,
  loadUnit,
  ptrAdd,
  release,
  storeUnit,
  truth,
  tuExt,
  tuResize,
} from "./expr-3.ts";
import { unary } from "./expr-5.ts";
import { postfix } from "./expr-6.ts";
import { startsType } from "./decl.ts";
import { typeNameWithStorage } from "./decl-3.ts";
import { alignmentAskedFor, hasVolatileParts, qualifiersOfElements } from "./decl-4.ts";
import {
  compatible,
  holdTheSame,
  isIncomplete,
  isInt,
  isPair,
  isRecord,
  isUnsigned,
  isVariablyModified,
  isVector,
  isWide,
  kind,
  ptrTo,
  sizeNode,
  withoutAtomic,
} from "./types.ts";
import { select } from "./builtin.ts";
import { expect, lookup, next, peek } from "./unit.ts";

export function binary(tu: Tu, l: Ex, min: u8): Ex {
  for (;;) {
    const k = tokK(tu.tok);
    const p = prec(k);
    if (p < min) return l;
    next(tu);
    if (p <= 2) {
      l = logical(tu, l, k === OROR, p);
      continue;
    }
    l = rv(tu, l);
    const slot = hold(tu, l.n);
    let r: Ex = unary(tu);
    if (prec(tokK(tu.tok)) > p) r = binary(tu, r, p + 1);
    r = rv(tu, r);
    const next2 = release(tu, slot, l.n);
    l = l.withN(next2);
    l = binop(tu, k, l, r);
  }
}

export function logical(tu: Tu, l: Ex, isOr: boolean, p: u8): Ex {
  let l2: Ex;
  if (l.k === ExKind.E_COND) {
    l2 = l;
  } else {
    const base = rvx(truth(tu, l), T_INT);
    l2 = new Ex(base.n, base.ty, base.aux, base.path, base.k, l.fl, base.bfo, base.bfw);
  }
  if (l2.k === ExKind.E_RV && isConst(tu, l2.n)) {
    const decided = (nodeImm(tu.ir.nodes[l2.n]) !== 0n) === isOr;
    const mark2 = mark(tu);
    const r = unary(tu);
    const r2 = binary(tu, r, p + 1);
    if (decided) {
      if (r2.k !== ExKind.E_COND) truth(tu, r2);
      dropCodeSince(tu, mark2);
      return rvx(iconst(tu, I32, i64(bitOf(isOr))), T_INT);
    }
    return r2.k === ExKind.E_COND ? r2 : rvx(conv(tu, r2, T_BOOL), T_INT);
  }
  const out = label(tu);
  jumpIf(tu, l2, isOr, out);
  const r = unary(tu);
  const r2 = binary(tu, r, p + 1);
  let n: u32;
  let lt: u32;
  let lf: u32;
  if (r2.k === ExKind.E_COND) {
    n = r2.n;
    lt = r2.aux;
    lf = r2.ty;
  } else {
    n = truth(tu, r2);
    lt = 0;
    lf = 0;
  }
  if ((isOr ? lt : lf) !== 0) {
    const at = isOr ? lt : lf;
    tu.ir.alias[at] = out;
  }
  if (isOr) {
    lt = out;
  } else {
    lf = out;
  }
  return new Ex(
    n,
    lf,
    lt,
    0,
    ExKind.E_COND,
    r2.fl & (X_LIKELY | X_UNLIKELY),
    (r2.fl & (X_LIKELY | X_UNLIKELY)) === (X_LIKELY | X_UNLIKELY) ? r2.bfo : 0,
    0,
  );
}

export function isNull(tu: Tu, e: Ex): boolean {
  return (
    (e.k === ExKind.E_RV &&
      (e.fl & X_FOLDED) === 0 &&
      isConst(tu, e.n) &&
      nodeImm(tu.ir.nodes[e.n]) === 0n &&
      (kind(tu, e.ty) !== KPTR || tu.types[e.ty >>> 2].base === T_VOID)) ||
    (tu.types[e.ty >>> 2].fl & TF_NULLPTR) !== 0
  );
}

export function condType(tu: Tu, a: Ex, b: Ex): u32 {
  const x = kind(tu, a.ty);
  const y = kind(tu, b.ty);
  if (x === KVOID || y === KVOID) return T_VOID;
  if (x === KPTR && y === KPTR) {
    const p = tu.types[a.ty >>> 2].base;
    const q = tu.types[b.ty >>> 2].base;
    let x2: u32;
    if (isNull(tu, b)) {
      x2 = a.ty;
    } else if (isNull(tu, a)) {
      x2 = b.ty;
    } else {
      const hasVoid = kind(tu, p) === KVOID || kind(tu, q) === KVOID;
      const areFunctions = kind(tu, p) === KFUNC && kind(tu, q) === KFUNC;
      if (!hasVoid && !areFunctions && !compatible(tu, (p | 3) >>> 0, (q | 3) >>> 0)) return tu.tVoidp;
      const x3 = hasVoid && !tu.g.options.isC23;
      const qualifiers = x3 ? (p | q) & 3 : (qualifiersOfElements(tu, p) | qualifiersOfElements(tu, q)) >>> 0;
      x2 = ptrTo(
        tu,
        ((kind(tu, q) === KVOID || tu.types[p >>> 2].size < 0n || (kind(tu, p) === KVLA && tu.types[q >>> 2].size > 0n) ? q : p) |
          qualifiers) >>>
          0,
      );
    }
    return x2;
  }
  if (
    x === KPTR
      ? !isInt(tu, b.ty)
      : y === KPTR
        ? !isInt(tu, a.ty)
        : (x === KSTRUCT || x === KUNION || y === KSTRUCT || y === KUNION) && !holdTheSame(tu, a.ty, b.ty)
  )
    return invalidOperandsU32(tu, "?:", a.ty, b.ty);
  if (y === KVECTOR) return b.ty;
  if (x === KPTR || (x >= KSTRUCT && x <= KVECTOR)) return a.ty;
  if (y === KPTR) return b.ty;
  return commonType(tu, a.ty, b.ty);
}

export function arm(tu: Tu, read: (a: Tu) => Ex): Ex {
  "use inline";
  const folds = tu.f.folds;
  const e = read(tu);
  let e2: Ex = rv(tu, e);
  if (folds !== tu.f.folds) e2 = e2.withFl(e2.fl | X_FOLDED);
  return e2;
}

export function ternary(tu: Tu, c: Ex): Ex {
  "use noinline";
  let c2: Ex = c;
  let first: Ex | null = null;
  if (tokK(tu.tok) === COLON) {
    c2 = rv(tu, c2);
    if (c2.k === ExKind.E_RV) {
      const next = stash(tu, c2.n);
      c2 = c2.withN(next);
    }
    first = c2;
  }
  if (c2.k !== ExKind.E_COND) {
    const base = rvx(truth(tu, c2), T_INT);
    c2 = new Ex(base.n, base.ty, base.aux, base.path, base.k, c2.fl, base.bfo, base.bfw);
    if (isConst(tu, c2.n)) {
      const yes = nodeImm(tu.ir.nodes[c2.n]) !== 0n;
      const mark2 = mark(tu);
      const x: Ex | null = first;
      const a = x !== null ? x : arm(tu, (it: Tu): Ex => expr(it));
      if (!yes) dropCodeSince(tu, mark2);
      expect(tu, COLON);
      const mark3 = mark(tu);
      const b = arm(tu, conditional);
      if (yes) dropCodeSince(tu, mark3);
      const ty = condType(tu, a, b);
      return cast(tu, yes ? a : b, ty);
    }
  }
  const hadScope = tu.f.exprScope !== 0;
  const hadCalls = tu.f.exprCalls;
  const mark2 = mark(tu);
  exprScope(tu);
  const start = tu.ir.stmts.length;
  const other = label(tu);
  const end = label(tu);
  jumpIf(tu, c2, false, other);
  const x: Ex | null = first;
  const a = x !== null ? x : arm(tu, (it: Tu): Ex => expr(it));
  const slot = uVecAddStmt(tu.ir.stmts, new Stmt(S_NOP, 0, 0, 0, 0, 0));
  jmp(tu, end);
  place(tu, other);
  expect(tu, COLON);
  const b = arm(tu, conditional);
  const ty = condType(tu, a, b);
  const mt = tu.types[ty >>> 2].mt;
  if (mt === AGG && (a.k !== ExKind.E_MEM || b.k !== ExKind.E_MEM) && !isPair(tu, ty)) return err(tu, "the operands do not go together");
  let first2: u32;
  let result: Ex;
  if (mt === VOID) {
    first2 = a.k === ExKind.E_PAIR ? 0 : a.n;
    discard(tu, b);
    result = rvx(0, T_VOID);
  } else if (isWide(tu, ty)) {
    const lo = temp(tu, I64);
    const hi = temp(tu, I64);
    first2 = setPair(tu, lo, hi, a);
    const s = setPair(tu, lo, hi, b);
    tuEval(tu, s);
    result = pair(varNode(tu, lo), varNode(tu, hi), ty);
  } else if (isComplex(tu, ty)) {
    const vt = vtOf(tu.types[tu.types[ty >>> 2].base >>> 2].mt);
    const parts = temp(tu, vt);
    const parts2 = temp(tu, vt);
    first2 = setParts(tu, [parts, parts2], a, ty);
    const s = setParts(tu, [parts, parts2], b, ty);
    tuEval(tu, s);
    result = pair(varNode(tu, parts), varNode(tu, parts2), ty);
  } else if (mt === AGG && tu.types[ty >>> 2].size <= 32n) {
    const t = tempAgg(tu, ty);
    const size: i64 = tu.types[ty >>> 2].size;
    const to = laddr(tu, t, 0);
    first2 = tuCopy(tu, to, a.n, size);
    const s = tuCopy(tu, to, b.n, size);
    tuEval(tu, s);
    const base = memx(to, ty);
    result = new Ex(base.n, base.ty, base.aux, base.path, base.k, X_TEMP, base.bfo, base.bfw);
  } else {
    let x2: u32;
    let y: u32;
    if (mt === AGG) {
      x2 = a.n;
      y = b.n;
    } else {
      x2 = conv(tu, a, ty);
      y = conv(tu, b, ty);
    }
    const fx = tu.ir.nodes[x2].fl;
    const fy = tu.ir.nodes[y].fl;
    if (
      mt <= I64 &&
      c2.k !== ExKind.E_COND &&
      tu.ir.stmts.length === start + 4 &&
      ((fx | fy) & INHERITED) === 0 &&
      Math.max(fx, fy) < 32 &&
      (c2.fl & (X_LIKELY | X_UNLIKELY)) === 0 &&
      !mayRaiseException(tu, x2) &&
      !mayRaiseException(tu, y)
    ) {
      dropCodeSince(tu, mark2);
      if (!hadScope) tu.f.exprScope = 0;
      return rvx(select(tu, c2.n, x2, y), ty);
    }
    const t = temp(tu, mt === AGG ? I64 : vtOf(mt));
    first2 = setVar(tu, t, x2);
    const s = setVar(tu, t, y);
    tuEval(tu, s);
    const n = varNode(tu, t);
    shortLived(tu, t, hadCalls);
    tu.f.choice = [t, slot, tu.ir.stmts.length + 1];
    let x3: Ex;
    if (mt === AGG) {
      const base = memx(n, ty);
      x3 = new Ex(base.n, base.ty, base.aux, base.path, base.k, X_TEMP, base.bfo, base.bfw);
    } else {
      x3 = rvx(n, ty);
    }
    result = x3;
  }
  tu.ir.stmts[slot] = new Stmt(S_EVAL, 0, tu.f.weight & 0xffff, first2, 0, 0);
  place(tu, end);
  return result;
}

export function conditional(tu: Tu): Ex {
  "use inline";
  let e: Ex = unary(tu);
  if (prec(tokK(tu.tok)) !== 0) e = binary(tu, e, 1);
  if (tokK(tu.tok) === QUEST) {
    next(tu);
    return ternary(tu, e);
  }
  return e;
}

export function assignment(tu: Tu): Ex {
  let l: Ex = conditional(tu);
  const k = tokK(tu.tok);
  if (k < ASSIGN || k > OREQ) return l;
  requireModifiable(tu, l);
  if (l.k === ExKind.E_RV && (l.fl & X_TEMP) !== 0) l = objectForLiteral(tu, l);
  next(tu);
  const slot = l.k === ExKind.E_MEM ? hold(tu, l.n) : 0xffffffff;
  const r = assignment(tu);
  const r2 = rv(tu, r);
  const next2 = release(tu, slot, l.n);
  l = l.withN(next2);
  if (k === ASSIGN) return assign(tu, l, r2);
  return assignOp(tu, l, k - MULEQ + STAR, r2, false);
}

export function expr(tu: Tu): Ex {
  let e: Ex = assignment(tu);
  while (tokK(tu.tok) === LEX_COMMA) {
    discard(tu, e);
    next(tu);
    e = assignment(tu);
    if (tokK(tu.tok) !== LEX_COMMA && e.k !== ExKind.E_COND) e = rv(tu, e);
  }
  return e;
}

export function storeBits(tu: Tu, l: Ex, first: u32, again: u32, val: u32): Ex {
  const mt = l.aux & 255;
  const vt = mt >= 16 ? I64 : vtOf(mt);
  const val2 = tuResize(tu, val, vt);
  const vol = (l.ty & Q_VOL) !== 0;
  const mask: i64 = wrapI64(unboundedShrU64(0xffffffffffffffffn, 64 - l.bfw));
  const x: [u32, u32] = twice(tu, val2);
  const v1 = x[0];
  const v2 = x[1];
  const m = iconst(tu, vt, mask);
  const bits = bin(tu, AND, vt, v2, m);
  const s = iconst(tu, I32, i64(l.bfo));
  const bits2 = bin(tu, IR_SHL, vt, bits, s);
  const old = loadUnit(tu, mt, again, vol);
  const keep = iconst(tu, vt, ~wrapI64(mask << i64(l.bfo)));
  const old2 = bin(tu, AND, vt, old, keep);
  const new_ = bin(tu, OR, vt, old2, bits2);
  const st = storeUnit(tu, mt, again, new_, vol);
  let r: Ex = extractBits(tu, v2, l, 0);
  const next = comma(tu, st, r.n);
  r = r.withN(next);
  const next2 = comma(tu, v1, r.n);
  r = r.withN(next2);
  const next3 = comma(tu, first, r.n);
  r = r.withN(next3);
  return r;
}

export function assign(tu: Tu, l: Ex, r: Ex): Ex {
  if (l.k === ExKind.E_VAR) {
    const v = conv(tu, r, l.ty);
    return rvx(setVar(tu, l.n, v), (l.ty & 0xfffffffc) >>> 0);
  }
  if (l.k !== ExKind.E_MEM) return err(tu, "lvalue required");
  const t = tu.types[l.ty >>> 2];
  const atomic = (t.fl & TF_ATOMIC) !== 0;
  const mt = t.mt;
  const size = t.size;
  if (atomic && mt > F64) return storeLargeAtomic(tu, l, r);
  if (mt < AGG) {
    const v = conv(tu, r, l.ty);
    if ((l.fl & X_BITFIELD) !== 0) {
      const x: [u32, u32] = twice(tu, l.n);
      const first = x[0];
      const again = x[1];
      return storeBits(tu, l, first, again, v);
    }
    if (atomic) {
      const x: [u32, u32] = twice(tu, v);
      const v1 = x[0];
      const v2 = x[1];
      const s = storeAtomic(tu, mt, l.n, v1, false);
      return rvx(comma(tu, s, v2), withoutAtomic(tu, l.ty));
    }
    const s = store(tu, mt, l.n, v, (l.ty & Q_VOL) !== 0);
    tu.ir.nodes[s] = tu.ir.nodes[s].withC(tagOf(tu, l));
    return rvx(s, (l.ty & 0xfffffffc) >>> 0);
  }
  if (isWide(tu, l.ty)) return storeWide(tu, l, r);
  if (isComplex(tu, l.ty)) return storeComplex(tu, l, r);
  if (!(isRecord(tu, l.ty) || isVector(tu, l.ty)) || size < 0n) return errAboutEx(tu, "cannot assign to", l.ty);
  const r2 = cast(tu, r, l.ty);
  const x: [u32, u32] = twice(tu, l.n);
  const first = x[0];
  const again = x[1];
  let c: u32;
  if (hasVolatileParts(tu, l.ty)) {
    const to = disguised(tu, first);
    c = copyHereAndNow(tu, to, r2.n, size);
  } else {
    c = tuCopy(tu, first, r2.n, size);
  }
  const base = memx(comma(tu, c, again), l.ty);
  return new Ex(base.n, base.ty, base.aux, base.path, base.k, X_TEMP, base.bfo, base.bfw);
}

/** `l op= r`, or with `post` the same that yields the old value. */
export function assignOp(tu: Tu, l: Ex, k: u8, r: Ex, post: boolean): Ex {
  const ty = (l.ty & 0xfffffffc) >>> 0;
  if (l.k === ExKind.E_VAR && !(post && kind(tu, ty) >= KVECTOR)) {
    const old = rv(tu, l);
    const new_ = binop(tu, k, old, r);
    const new2 = conv(tu, new_, ty);
    const s = setVar(tu, l.n, new2);
    if (post) tu.ir.nodes[s] = tu.ir.nodes[s].withOp(POSTSET);
    return rvx(s, ty);
  }
  if (l.k !== ExKind.E_MEM && l.k !== ExKind.E_VAR) return err(tu, "lvalue required");
  const t = tu.types[ty >>> 2].copy();
  if ((t.kind === KVECTOR && (t.fl & TF_ATOMIC) === 0) || l.k === ExKind.E_VAR) return updateVector(tu, l, k, r, post);
  const vol = (l.ty & Q_VOL) !== 0;
  let holds =
    (l.fl & X_BITFIELD) === 0 && (!(vol || tu.g.tier.isOptimizing) || (t.fl & TF_ATOMIC) !== 0) && t.mt <= I64 && t.kind !== KBOOL;
  if (holds) {
    let x: boolean;
    switch (k) {
      case PLUS:
      case MINUS:
      case AMP:
      case CARET:
      case BAR: {
        x = true;
        break;
      }
      default: {
        x = false;
      }
    }
    holds = x;
  }
  if (holds && tu.types[r.ty >>> 2].mt <= I64 && isInt(tu, r.ty) && (t.kind < KPTR || (t.kind === KPTR && k <= MINUS))) {
    const vt = vtOf(t.mt);
    let v: u32;
    if (t.kind === KPTR) {
      const z = iconst(tu, I64, 0n);
      v = ptrAdd(tu, rvx(z, ty), r, ADD).n;
    } else {
      v = conv(tu, r, vt === I64 ? T_LLONG : T_INT);
    }
    let op: u8;
    switch (k) {
      case PLUS: {
        op = ADD;
        break;
      }
      case MINUS: {
        op = SUB;
        break;
      }
      case AMP: {
        op = AND;
        break;
      }
      case CARET: {
        op = XOR;
        break;
      }
      default: {
        op = OR;
      }
    }
    const isSigned = t.mt >= I32 && !isUnsigned(tu, ty) && !isUnsigned(tu, r.ty);
    const x =
      (t.kind === KPTR ? POINTS : op <= SUB && isSigned && tu.types[r.ty >>> 2].size <= t.size ? EXACT : 0) &
      (~(bitOf(!tu.f.features.and(WRAPS).isZero()) * EXACT) & 255);
    if ((t.fl & TF_ATOMIC) !== 0) {
      const ty2 = withoutAtomic(tu, ty);
      const x2: [u32, u32] = twice(tu, v);
      const v1 = x2[0];
      const v2 = x2[1];
      const old = mk2(tu, ATOMIC, vt, F_SIDE | 48, t.mt, l.n, v1, op);
      if (post) return rvx(old, ty2);
      const new_ = bin(tu, op, vt, old, v2);
      return rvx(t.mt < I32 ? tuExt(tu, t.mt, new_) : new_, ty2);
    }
    return rvx(mk2(tu, RMW, vt, F_SIDE | F_TRAP | (post ? F_POST : 0), t.mt, l.n, v, op | (x << 8)), ty);
  }
  if ((t.fl & TF_ATOMIC) !== 0 && (l.fl & X_BITFIELD) === 0) return updateAtomic(tu, l, k, r, post);
  if (isPair(tu, ty) || isPair(tu, r.ty)) {
    const a = new Ex(stash(tu, l.n), l.ty, l.aux, l.path, l.k, l.fl, l.bfo, l.bfw);
    const old = rv(tu, a);
    const new_ = binop(tu, k, old, r);
    const new2 = assign(tu, a, new_);
    return post ? old : new2;
  }
  const x: [u32, u32] = twice(tu, l.n);
  const first = x[0];
  const again = x[1];
  let old: Ex = rv(tu, new Ex(again, l.ty, l.aux, l.path, l.k, l.fl, l.bfo, l.bfw));
  let kept2: Ex = old;
  if (post) {
    const tv = temp(tu, tu.ir.nodes[old.n].ty);
    const next = setVar(tu, tv, old.n);
    old = old.withN(next);
    const next2 = varNode(tu, tv);
    kept2 = kept2.withN(next2);
  }
  const new_ = binop(tu, k, old, r);
  const new2 = conv(tu, new_, ty);
  let x2: Ex;
  if ((l.fl & X_BITFIELD) !== 0) {
    x2 = storeBits(tu, l, first, again, new2);
  } else {
    const s = store(tu, t.mt, again, new2, vol);
    tu.ir.nodes[s] = tu.ir.nodes[s].withC(tagOf(tu, l));
    x2 = rvx(comma(tu, first, s), ty);
  }
  let res: Ex = x2;
  if (post) res = new Ex(comma(tu, res.n, kept2.n), kept2.ty, kept2.aux, kept2.path, kept2.k, kept2.fl, kept2.bfo, kept2.bfw);
  return res;
}

export function deref(tu: Tu, e: Ex): Ex {
  const t = tu.types[e.ty >>> 2];
  if (t.kind !== KPTR || (t.fl & TF_NULLPTR) !== 0) return errAboutEx(tu, "pointer required, not", e.ty);
  return memx(e.n, t.base);
}

export function addressOf(tu: Tu, e: Ex): Ex {
  const x = e.k;
  {
    switch (x) {
      case ExKind.E_VAR: {
        return rvx(laddr(tu, e.n, 0), ptrTo(tu, e.ty));
      }
      case ExKind.E_MEM: {
        escapes(tu, e.n);
        return rvx(e.n, ptrTo(tu, e.ty));
      }
      case ExKind.E_RV: {
        if ((e.fl & X_TEMP) !== 0) {
          const object = objectForLiteral(tu, e);
          return addressOf(tu, object);
        }
        break;
      }
    }
    return err(tu, "lvalue required");
  }
}

export function tuTypeOf(tu: Tu, e: Ex): u32 {
  if (e.k === ExKind.E_COND) return T_INT;
  const t = tu.types[e.ty >>> 2];
  if (t.kind === KHALF && t.mt === F32) return t.base;
  return e.ty;
}

/** The operand of this keyword, which is not evaluated unless its type is yet to be computed. */
export function unevaluated(tu: Tu, keyword: u8): Ex {
  const mark2 = mark(tu);
  const e = keyword === K_TYPEOF ? expr(tu) : unary(tu);
  const ty = tuTypeOf(tu, e);
  if (e.k === ExKind.E_MEM && (e.fl & X_BITFIELD) !== 0) return err(tu, "the operand is a bit-field");
  if (keyword === K_TYPEOF ? isVariablyModified(tu, ty) : keyword === K_SIZEOF && kind(tu, ty) === KVLA) {
    discard(tu, e);
  } else {
    rewind(tu, mark2);
  }
  return new Ex(e.n, ty, e.aux, e.path, e.k, e.fl, e.bfo, e.bfw);
}

/** Of a variable or a member. */
export function declaredAlignment(tu: Tu, e: Ex): u32 | null {
  const x = e.k;
  {
    if ((e.fl & X_NO_LVALUE) !== 0) return null;
    switch (x) {
      case ExKind.E_VAR: {
        return tu.ir.vars[e.n].align;
      }
      case ExKind.E_MEM: {
        if (e.bfo !== 0) return (1 << (e.bfo - 1)) >>> 0;
        if (e.aux !== 0) {
          const s = tu.syms[lookup(tu, e.aux)].copy();
          if (s.kind === SY_AGG) return tu.ir.vars[s.v].align;
          return alignmentAskedFor(tu, s.v);
        }
        break;
      }
    }
    return null;
  }
}

/** The keyword has been read. */
export function sizeOrAlign(tu: Tu, keyword: u8): Ex {
  const isSize = keyword === K_SIZEOF;
  let ty: u32;
  let holds = tokK(tu.tok) === LP;
  if (holds) {
    const t: u64 = peek(tu);
    holds = startsType(tu, t);
  }
  if (holds) {
    next(tu);
    const mark2 = mark(tu);
    const s = typeNameWithStorage(tu);
    expect(tu, RP);
    let x: u32;
    if (tokK(tu.tok) === LC) {
      const e = compoundLiteral(tu, s);
      const e2 = postfix(tu, e);
      discard(tu, e2);
      x = e2.ty;
    } else {
      x = s.ty;
    }
    ty = x;
    if (!isSize || kind(tu, ty) !== KVLA) {
      rewind(tu, mark2);
    }
  } else {
    const e = unevaluated(tu, keyword);
    ty = e.ty;
    if (!isSize) {
      const align: u32 | null = declaredAlignment(tu, e);
      if (align !== null) return rvx(iconst(tu, I64, i64(align)), tu.tSize);
    }
  }
  if (isIncomplete(tu, ty) && (isSize || kind(tu, ty) !== KARRAY)) return errAboutEx(tu, "incomplete type", ty);
  if (!isSize) return rvx(iconst(tu, I64, i64(tu.types[ty >>> 2].align)), tu.tSize);
  return rvx(sizeNode(tu, ty), tu.tSize);
}

export function literalMadeHere(tu: Tu, s: Spec): Ex {
  "use noinline";
  let e: Ex = compoundLiteral(tu, s);
  e = e.withFl(e.fl | (bitOf(e.k === ExKind.E_MEM) * X_MADE_HERE));
  return e;
}
