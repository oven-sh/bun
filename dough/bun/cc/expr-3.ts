// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf, ctz64, i64, int, rawOf32, u64, wrapI64, wrapU64 } from "dough";
import { Wide } from "../rust/wide.ts";
import { rotate } from "../rust/lists.ts";
import { i128OfFloat, i32OfFloat, i64OfFloat, isPowerOfTwoU64, u64OfFloat } from "../rust/integers.ts";
import { ADD, AGG, AMP, AND, BITCAST, CARET, CMP, CONST, COPY, C_NE, DIV } from "./constants.ts";
import {
  EXACT,
  EXT,
  F2F,
  F2I,
  F2U,
  F32,
  F80,
  FCONST,
  FOR_32_BITS,
  F_SIDE,
  F_VOL,
  GADDR,
  I16,
  I2F,
  I32,
  I64,
  I8,
  IR_COMMA,
  IR_SHL,
  IR_SHR,
  KBOOL,
  KCOMPLEX,
  KFUNC,
  KHALF,
  KI128,
  KINT,
  KLDOUBLE,
  KPTR,
  KSTRUCT,
  KU128,
  KUNION,
  KVECTOR,
  KVLA,
  KVOID,
  LADDR,
  LEX_EQ,
  LEX_LT,
  LEX_SHL,
  LEX_SHR,
  LOAD,
} from "./constants-2.ts";
import {
  MINUS,
  MOD,
  MUL,
  NEVER,
  OR,
  PERCENT,
  PLUS,
  POINTS,
  Q_VOL,
  SAR,
  SETVAR,
  SEXT,
  SIGNALS,
  SLASH,
  STAR,
  STEPS_OF_CHANCE,
  STORE,
  SUB,
} from "./constants-3.ts";
import {
  S_BRF,
  S_BRT,
  S_EVAL,
  S_NOP,
  TF_TRANSPARENT,
  TF_UNSIGNED,
  TRUNC,
  T_I128,
  T_INT,
  T_LLONG,
  T_U128,
  T_ULLONG,
  T_VOID,
  U16,
  U2F,
  U8,
  UDIV,
  UMOD,
  VAR,
  V_ZEXT,
  WRAPS,
  XOR,
  X_BITFIELD,
  X_LIKELY,
  X_TEMP,
  X_UNLIKELY,
  ZERO,
  ZEXT,
} from "./constants-4.ts";
import { Ex, ExKind } from "./records-2.ts";
import { Format } from "./records-3.ts";
import { Stmt } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { BINOP_TABLE, BINOP_TABLE_2, EXT_TABLE, MT_SIZE } from "./tables.ts";
import { SPELL } from "./tables-2.ts";
import { toWide, wideBinop, wideShift, wideToFloat } from "./wide.ts";
import { badConversion, badConversionU32, errAboutEx, errAboutU32, invalidOperands } from "./checks.ts";
import { binopWithHalf, commonTypeWithHalf, convWithHalf, isHalf } from "./half.ts";
import { jmp, place, stmt, temp, tuEval } from "./stmt.ts";
import { uVecAddStmt } from "./util.ts";
import { nodeImm } from "./ir.ts";
import { castVector } from "./vector.ts";
import { binopOfVectors } from "./vector-2.ts";
import { longDoubleFromInteger } from "./float.ts";
import { binopOfComplex, commonComplexType, convFromComplex, isComplex, toComplex, truthOfComplex } from "./complex.ts";
import {
  addOff,
  comma,
  convert,
  fconst,
  fval,
  iconst,
  isConst,
  isStrict,
  laddr,
  load,
  mayFoldToInteger,
  memx,
  rvx,
  setVar,
  store,
  un,
  varNode,
} from "./expr.ts";
import { bin, binWith, cmp, extractBits, isSimple, rv, stash, tempAgg, twice } from "./expr-2.ts";
import { assign } from "./expr-4.ts";
import { longDouble } from "./expr-5.ts";
import { targetLongDouble } from "./target.ts";
import { compatible, holdTheSame, isIncomplete, isInt, isUnsigned, isVector, kind, sizeNode, withoutAtomic } from "./types.ts";

/** A unit of 3, 5, 6 or 7 bytes is read in two halves that may overlap. */
export function loadUnit(tu: Tu, unit: u8, a: u32, vol: boolean): u32 {
  if (unit < 16) return load(tu, unit, a, vol);
  const a2 = isSimple(tu, a) ? a : stash(tu, a);
  let mt: u8;
  let at: i64;
  if (unit === 19) {
    mt = U16;
    at = 1n;
  } else {
    mt = I32;
    at = i64(unit) - 20n;
  }
  const b = addOff(tu, a2, at);
  const lo = load(tu, mt, a2, vol);
  const hi = load(tu, mt, b, vol);
  const lo2 = widen(tu, lo, true);
  const hi2 = widen(tu, hi, true);
  const s = iconst(tu, I32, at * 8n);
  const hi3 = bin(tu, IR_SHL, I64, hi2, s);
  return bin(tu, OR, I64, lo2, hi3);
}

export function storeUnit(tu: Tu, unit: u8, a: u32, v: u32, vol: boolean): u32 {
  if (unit < 16) return store(tu, unit, a, v, vol);
  let mt: u8;
  let at: i64;
  if (unit === 19) {
    mt = U16;
    at = 1n;
  } else {
    mt = I32;
    at = i64(unit) - 20n;
  }
  const x: [u32, u32] = twice(tu, v);
  const first = x[0];
  const again = x[1];
  const b = addOff(tu, a, at);
  const s = iconst(tu, I32, at * 8n);
  const hi = bin(tu, IR_SHR, I64, again, s);
  const lo = trunc(tu, first);
  const hi2 = trunc(tu, hi);
  const x2 = store(tu, mt, a, lo, vol);
  const y = store(tu, mt, b, hi2, vol);
  return comma(tu, x2, y);
}

/** An integer in the width of another one, whatever the upper bits become. */
export function tuResize(tu: Tu, n: u32, vt: u8): u32 {
  if (tu.ir.nodes[n].ty === vt) return n;
  if (vt === I32) return trunc(tu, n);
  return widen(tu, n, true);
}

export function discard(tu: Tu, e: Ex): void {
  const x = e.k;
  matched: {
    switch (x) {
      case ExKind.E_COND: {
        tuEval(tu, e.n);
        place(tu, e.aux);
        place(tu, e.ty);
        break matched;
      }
      case ExKind.E_PAIR: {
        break matched;
      }
      case ExKind.E_RV: {
        const n = unused(tu, e.n);
        tuEval(tu, n);
        break matched;
      }
    }
    if ((e.ty & Q_VOL) !== 0 && tu.types[e.ty >>> 2].mt < AGG) {
      const v = rv(tu, e);
      tuEval(tu, v.n);
      break matched;
    }
    switch (x) {
      case ExKind.E_MEM: {
        const n = unused(tu, e.n);
        tuEval(tu, n);
        break matched;
      }
    }
  }
}

/** An address that was kept for the sake of the value need not be kept if nothing uses the value. */
export function unused(tu: Tu, n: u32): u32 {
  "use inline";
  const d = tu.ir.nodes[n];
  let holds = d.op !== IR_COMMA;
  if (!holds) {
    const x2 = tu.ir.nodes[d.a].op;
    holds = !(x2 === COPY || x2 === ZERO || x2 === STORE);
  }
  if (holds || (tu.ir.nodes[d.b].fl & F_SIDE) !== 0) return n;
  const first = tu.ir.nodes[tu.ir.nodes[d.a].a];
  const again = tu.ir.nodes[d.b];
  if (first.op === SETVAR && again.op === VAR && again.a === first.a) {
    tu.ir.vars[first.a].weight = 0;
    const at = d.a;
    tu.ir.nodes[at] = tu.ir.nodes[at].withA(first.b);
  }
  return d.a;
}

/** An integer that is not zero where the value is true. */
export function truth(tu: Tu, e: Ex): u32 {
  const e2 = rv(tu, e);
  if (e2.k === ExKind.E_MEM || e2.ty === T_VOID) return errAboutU32(tu, "scalar required, not", e2.ty);
  if (e2.k === ExKind.E_PAIR && isComplex(tu, e2.ty)) return truthOfComplex(tu, e2);
  if (e2.k === ExKind.E_PAIR) return bin(tu, OR, I64, e2.n, e2.aux);
  const ty = tu.ir.nodes[e2.n].ty;
  if (ty === I32 && isHalf(tu, e2.ty)) {
    const allButSign = iconst(tu, I32, 0x7fffn);
    return bin(tu, AND, I32, e2.n, allButSign);
  }
  if (ty >= F32) {
    if (ty > F80 || e2.k !== ExKind.E_RV || isVector(tu, e2.ty)) return errAboutU32(tu, "scalar required, not", e2.ty);
    const z = fconst(tu, ty, 0);
    return cmp(tu, C_NE, e2.n, z);
  }
  const x2 = tu.ir.nodes[e2.n].op;
  if (x2 === GADDR || x2 === LADDR) {
    const z = iconst(tu, I64, 0n);
    return cmp(tu, C_NE, e2.n, z);
  }
  return e2.n;
}

export function jumpIf(tu: Tu, e: Ex, want: boolean, to: u32): void {
  let n: u32;
  let lt: u32;
  let lf: u32;
  if (e.k === ExKind.E_COND) {
    n = e.n;
    lt = e.aux;
    lf = e.ty;
  } else {
    n = truth(tu, e);
    lt = 0;
    lf = 0;
  }
  const hint =
    (e.fl & (X_LIKELY | X_UNLIKELY)) === (X_LIKELY | X_UNLIKELY)
      ? want || e.bfo < NEVER
        ? e.bfo
        : NEVER + STEPS_OF_CHANCE - (e.bfo - NEVER)
      : (e.fl & X_LIKELY) !== 0
        ? 2 - bitOf(want)
        : (e.fl & X_UNLIKELY) !== 0
          ? 1 + bitOf(want)
          : 0;
  if (isConst(tu, n)) {
    if ((nodeImm(tu.ir.nodes[n]) !== 0n) === want) {
      jmp(tu, to);
    }
  } else {
    stmt(tu, want ? S_BRT : S_BRF, hint, n, to);
  }
  let same: u32;
  let other: u32;
  if (want) {
    same = lt;
    other = lf;
  } else {
    same = lf;
    other = lt;
  }
  if (same !== 0) tu.ir.alias[same] = to;
  if (other !== 0) place(tu, other);
}

export function tuExt(tu: Tu, mt: u8, n: u32): u32 {
  const d = tu.ir.nodes[n];
  {
    switch (d.op) {
      case CONST: {
        const v: i64 = nodeImm(d);
        let x: i64;
        switch (mt) {
          case I8: {
            x = i64((int(v & 255n) << 24) >> 24);
            break;
          }
          case U8: {
            x = i64(int(v & 255n));
            break;
          }
          case I16: {
            x = i64((int(v & 0xffffn) << 16) >> 16);
            break;
          }
          default: {
            x = i64(int(v & 0xffffn));
          }
        }
        return iconst(tu, I32, x);
      }
      case CMP: {
        return n;
      }
      case LOAD:
      case VAR: {
        if (d.x === mt) return n;
        break;
      }
      case AND: {
        let holds = isConst(tu, d.b);
        if (holds) {
          const x = nodeImm(tu.ir.nodes[d.b]);
          holds = x >= 0n && x < EXT_TABLE[mt];
        }
        if (holds) return n;
        break;
      }
      case EXT: {
        if (MT_SIZE[d.x] >= MT_SIZE[mt]) return un(tu, EXT, I32, mt, d.a);
        break;
      }
    }
    return un(tu, EXT, I32, mt, n);
  }
}

export function widen(tu: Tu, n: u32, unsigned: boolean): u32 {
  const d = tu.ir.nodes[n];
  if (d.op === CONST) {
    const v: i64 = nodeImm(d);
    return iconst(tu, I64, unsigned ? i64(int(v & 0xffffffffn)) : v);
  }
  const unsigned2 = unsigned || ((d.op === LOAD || d.op === VAR || d.op === EXT) && (d.x === U8 || d.x === U16)) || d.op === CMP;
  if (unsigned2 && d.op === VAR) {
    const v = d.a;
    tu.ir.vars[v].fl |= V_ZEXT;
  }
  return un(tu, unsigned2 ? ZEXT : SEXT, I64, 0, n);
}

export function trunc(tu: Tu, n: u32): u32 {
  const d = tu.ir.nodes[n];
  if (d.op === CONST) return iconst(tu, I32, nodeImm(d));
  if (d.op === SEXT || d.op === ZEXT) return d.a;
  return un(tu, TRUNC, I32, 0, n);
}

/** The value of a scalar as a node of another scalar type. */
export function conv(tu: Tu, e: Ex, to: u32): u32 {
  "use inline";
  const e2 = rv(tu, e);
  if (e2.ty >>> 2 === to >>> 2 && e2.k === ExKind.E_RV) return e2.n;
  return convSlow(tu, e2, to);
}

export function convSlow(tu: Tu, e: Ex, to: u32): u32 {
  "use noinline";
  const t = tu.types[to >>> 2];
  const f = tu.types[e.ty >>> 2];
  const fu = (f.fl & TF_UNSIGNED) !== 0;
  const tu2 = (t.fl & TF_UNSIGNED) !== 0;
  const tm = t.mt;
  const fm = f.mt;
  const tk = t.kind;
  if ((tk === KPTR && ((f.kind >= 15 && f.kind <= 17) || f.kind >= 25)) || (((tk >= 15 && tk <= 17) || tk >= 25) && f.kind === KPTR))
    return badConversionU32(tu, e.ty, to);
  if (Math.max(tk, f.kind) >= KVECTOR) {
    if (tk === KVECTOR || f.kind === KVECTOR) return castVector(tu, e, to).n;
    if (f.kind === KCOMPLEX) return convFromComplex(tu, e, to);
    return convWithHalf(tu, e, to);
  }
  if (tk === KBOOL) {
    const n = truth(tu, e);
    const z = iconst(tu, tu.ir.nodes[n].ty, 0n);
    return cmp(tu, C_NE, n, z);
  }
  if (e.k === ExKind.E_PAIR && tm < AGG) {
    if (tm >= F32) return wideToFloat(tu, e, to);
    return convSlow(tu, rvx(e.n, T_ULLONG), to);
  }
  if (tm === fm && tm < AGG) return e.n;
  if (tm >= AGG || fm >= AGG) return badConversionU32(tu, e.ty, to);
  const n = e.n;
  if (tm <= I64) {
    let n2: u32;
    if (fm >= F32) {
      const big = tm === I64 || (tm === I32 && tu2);
      let r: u32;
      if (tu.ir.nodes[n].op === FCONST && mayFoldToInteger(tu, big ? I64 : I32, fval(tu, n))) {
        const v: raw64 = fval(tu, n);
        r = iconst(tu, big ? I64 : I32, tm === I64 && tu2 && v >= 0 ? wrapI64(u64OfFloat(v)) : big ? i64OfFloat(v) : i64(i32OfFloat(v)));
      } else {
        const r2 = convert(tu, tm === I64 && tu2 ? F2U : F2I, big ? I64 : I32, n);
        if (big && tm === I32 && tu.ir.nodes[r2].op === F2I) tu.ir.nodes[r2] = tu.ir.nodes[r2].withX(FOR_32_BITS);
        r = r2;
      }
      if (tm === I64) return r;
      if (big) {
        n2 = trunc(tu, r);
      } else {
        n2 = r;
      }
    } else {
      if (tm === I64) return widen(tu, n, fu);
      if (fm === I64) {
        n2 = trunc(tu, n);
      } else {
        n2 = n;
      }
    }
    if (tm === I32 || (fm === U8 && tm >= I16) || (fm === I8 && tm === I16)) return n2;
    return tuExt(tu, tm, n2);
  }
  if (fm >= F32) {
    const isSingle = (v: raw64): boolean => bitsOf(+Math.fround(v)) === bitsOf(v);
    if (tu.ir.nodes[n].op === FCONST && (tm !== F32 || !isStrict(tu) || isSingle(fval(tu, n)))) return fconst(tu, tm, fval(tu, n));
    if (tu.ir.nodes[n].op === BITCAST && fm === F32 && isConst(tu, tu.ir.nodes[n].a)) {
      const notANumber: raw32 = rawOf32(tu.ir.nodes[tu.ir.nodes[n].a].b);
      return fconst(tu, tm, +notANumber);
    }
    return convert(tu, F2F, tm, n);
  }
  if (isConst(tu, n)) {
    const v: i64 = nodeImm(tu.ir.nodes[n]);
    const v2: i64 = fm === I32 && fu ? i64(int(v & 0xffffffffn)) : v;
    const exact = fu ? new Wide(wrapU64(v2), 0n) : Wide.signed(v2);
    const near: raw64 = tm === F32 ? +exact.signedNumber() : exact.signedNumber();
    if (i128OfFloat(near).equals(exact) || (tm !== F80 && !isStrict(tu))) return fconst(tu, tm, near);
    const format: Format | null = targetLongDouble(tu.g.options.target);
    if (tm === F80 && format !== null) {
      const it = longDoubleFromInteger(format, exact.isLess(new Wide(0n, 0n)), exact.unsignedAbs().low);
      return longDouble(tu, it);
    }
  }
  if (fu && fm === I64) return convert(tu, U2F, tm, n);
  const n2 = fu && fm === I32 ? widen(tu, n, true) : n;
  return convert(tu, I2F, tm, n2);
}

export function cast(tu: Tu, e: Ex, to: u32): Ex {
  const x = kind(tu, to);
  switch (x) {
    case KVOID: {
      if (e.k !== ExKind.E_RV) {
        discard(tu, e);
        return rvx(0, T_VOID);
      }
      return rvx(e.n, T_VOID);
    }
    case KVECTOR: {
      return castVector(tu, e, to);
    }
    case KI128:
    case KU128: {
      return toWide(tu, e, to);
    }
    case KCOMPLEX: {
      return toComplex(tu, e, to);
    }
    case KSTRUCT:
    case KUNION: {
      return toRecord(tu, e, to, false);
    }
    default: {
      return rvx(conv(tu, e, to), withoutAtomic(tu, to));
    }
  }
}

export function toRecord(tu: Tu, e: Ex, to: u32, isAskedFor: boolean): Ex {
  const e2 = rv(tu, e);
  if (holdTheSame(tu, e2.ty, to)) return e2;
  const t = tu.types[to >>> 2].copy();
  const isTransparent = (t.fl & TF_TRANSPARENT) !== 0;
  const end = t.n * bitOf(t.kind === KUNION && (isAskedFor || isTransparent));
  for (let i = 0; i < end; i++) {
    const m = tu.members[t.first + i];
    if (holdTheSame(tu, m.ty, e2.ty) || (isTransparent && (kind(tu, e2.ty) === KPTR || isConst(tu, e2.n)))) {
      const v = tempAgg(tu, to);
      const a = laddr(tu, v, 0);
      const s = assign(tu, memx(a, (m.ty & 0xfffffffc) >>> 0), e2);
      discard(tu, s);
      const base = memx(a, to);
      return new Ex(base.n, base.ty, base.aux, base.path, base.k, X_TEMP, base.bfo, base.bfw);
    }
  }
  return badConversion(tu, e2.ty, to);
}

export function promote(tu: Tu, e: Ex): Ex {
  "use inline";
  let e2: Ex = rv(tu, e);
  if (kind(tu, e2.ty) < KINT) {
    if (kind(tu, e2.ty) === KVOID) return errAboutEx(tu, "arithmetic type required, not", e2.ty);
    e2 = e2.withTy(T_INT);
  }
  return e2;
}

export function commonType(tu: Tu, a: u32, b: u32): u32 {
  "use inline";
  const x = kind(tu, a);
  const y = kind(tu, b);
  if (x > KLDOUBLE || y > KLDOUBLE || x === KVOID || y === KVOID) {
    if (x === KCOMPLEX || y === KCOMPLEX) return commonComplexType(tu, a, b);
    if (x === KHALF || y === KHALF) return commonTypeWithHalf(tu, a, b);
    const other = x > KLDOUBLE || x === KVOID ? a : b;
    return errAboutU32(tu, "arithmetic type required, not", other);
  }
  const hi = Math.max(Math.max(x, y), KINT);
  const lo = Math.min(x, y);
  const takesUnsigned = lo === tu.asLargeAsNext && hi === lo + 1;
  return (hi + bitOf(takesUnsigned)) << 2;
}

export function ptrAdd(tu: Tu, p: Ex, i: Ex, op: u8): Ex {
  const base = tu.types[p.ty >>> 2].base;
  if (!isInt(tu, i.ty)) return invalidOperands(tu, op === ADD ? "+" : "-", p.ty, i.ty);
  if (isIncomplete(tu, base)) return errAboutEx(tu, "arithmetic with a pointer to the incomplete type", base);
  const i2 = tu.types[i.ty >>> 2].mt === I64 ? i.n : conv(tu, i, T_LLONG);
  const bt = tu.types[base >>> 2];
  let off: u32;
  if (bt.kind === KVLA || (bt.size !== 1n && bt.kind !== KFUNC)) {
    const s = sizeNode(tu, base);
    off = bin(tu, MUL, I64, i2, s);
  } else {
    off = i2;
  }
  return rvx(binWith(tu, op, I64, POINTS, p.n, off), p.ty);
}

/** Arithmetic on a bit-field wider than an int wraps at its width. */
export function wrapBits(tu: Tu, r: Ex, w: u8): Ex {
  "use cold";
  return extractBits(tu, r.n, new Ex(r.n, r.ty, r.aux, r.path, r.k, r.fl, r.bfo, w), 0);
}

export function binop(tu: Tu, k: u8, l: Ex, r: Ex): Ex {
  const lk = kind(tu, l.ty);
  const rk = kind(tu, r.ty);
  if (Math.max(lk, rk) >= KPTR) {
    if (lk === KVECTOR || rk === KVECTOR) return binopOfVectors(tu, k, l, r);
    if (lk === KCOMPLEX || rk === KCOMPLEX) return binopOfComplex(tu, k, l, r);
    if (lk === KHALF || rk === KHALF) return binopWithHalf(tu, k, l, r);
    const all: Ex[] = [l, r];
    if (!all.every(x => kind(tu, x.ty) === KPTR || isInt(tu, x.ty))) return invalidOperands(tu, SPELL[k], l.ty, r.ty);
    {
      switch (k) {
        case PLUS: {
          if (lk === KPTR) return ptrAdd(tu, l, r, ADD);
          return ptrAdd(tu, r, l, ADD);
        }
        case MINUS: {
          if (rk !== KPTR) return ptrAdd(tu, l, r, SUB);
          if (lk === KPTR) {
            const base = tu.types[l.ty >>> 2].base;
            const other = tu.types[r.ty >>> 2].base;
            if (tu.types[base >>> 2].size < 0n || !compatible(tu, (base | 3) >>> 0, (other | 3) >>> 0))
              return invalidOperands(tu, "-", l.ty, r.ty);
            const d = bin(tu, SUB, I64, l.n, r.n);
            const s = sizeNode(tu, base);
            const size = tu.types[base >>> 2].size;
            if (isConst(tu, s) && size > 1n && isPowerOfTwoU64(wrapU64(size))) {
              const s2 = iconst(tu, I32, i64(ctz64(wrapU64(size))));
              return rvx(bin(tu, SAR, I64, d, s2), tu.tPtrdiff);
            }
            if (isConst(tu, s) && size > 1n && !isConst(tu, d)) {
              const tz = ctz64(wrapU64(size));
              const odd: u64 = wrapU64(size >> i64(tz));
              let inv: u64 = odd;
              for (let i = 0; i < 5; i++) {
                inv = wrapU64(inv * wrapU64(2n - wrapU64(odd * inv)));
              }
              const s2 = iconst(tu, I32, i64(tz));
              const m = iconst(tu, I64, wrapI64(inv));
              const d2 = bin(tu, SAR, I64, d, s2);
              return rvx(bin(tu, MUL, I64, d2, m), tu.tPtrdiff);
            }
            return rvx(size <= 1n && isConst(tu, s) ? d : bin(tu, DIV, I64, d, s), tu.tPtrdiff);
          }
          break;
        }
        case 46:
        case 47:
        case 48:
        case 49:
        case 50:
        case 51: {
          const a = conv(tu, l, T_ULLONG);
          const b = conv(tu, r, T_ULLONG);
          return rvx(cmp(tu, BINOP_TABLE[k - LEX_LT], a, b), T_INT);
        }
      }
      return invalidOperands(tu, SPELL[k], l.ty, r.ty);
    }
  }
  if (k === LEX_SHL || k === LEX_SHR) {
    if (lk > KU128 || rk > KU128 || lk === KVOID) return invalidOperands(tu, SPELL[k], l.ty, r.ty);
    const l2 = promote(tu, l);
    const s = conv(tu, r, T_INT);
    if (l2.k === ExKind.E_PAIR) return wideShift(tu, k, l2, s);
    const op = k === LEX_SHL ? IR_SHL : isUnsigned(tu, l2.ty) ? IR_SHR : SAR;
    const vt = tu.ir.nodes[l2.n].ty;
    const res = rvx(bin(tu, op, vt, l2.n, s), l2.ty);
    return (l2.fl & X_BITFIELD) !== 0 ? wrapBits(tu, res, l2.bfw) : res;
  }
  const ty = commonType(tu, l.ty, r.ty);
  if (ty === T_I128 || ty === T_U128) return wideBinop(tu, k, l, r, ty);
  const a = conv(tu, l, ty);
  const b = conv(tu, r, ty);
  const t = tu.types[ty >>> 2];
  const u = (t.fl & TF_UNSIGNED) !== 0;
  const vt = t.mt;
  if (vt >= AGG) return invalidOperands(tu, SPELL[k], l.ty, r.ty);
  if (k >= LEX_LT) {
    const cc = (u ? BINOP_TABLE : BINOP_TABLE_2)[k - LEX_LT];
    const n = cmp(tu, cc, a, b);
    if (vt > I64 && k < LEX_EQ && (tu.ir.nodes[n].fl & F_VOL) !== 0) tu.ir.nodes[n] = tu.ir.nodes[n].withC(SIGNALS);
    return rvx(n, T_INT);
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
    case STAR: {
      op = MUL;
      break;
    }
    case SLASH: {
      if (u) {
        op = UDIV;
      } else {
        op = DIV;
      }
      break;
    }
    case PERCENT: {
      if (u) {
        op = UMOD;
      } else {
        op = MOD;
      }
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
  if (vt >= F32 && op >= MOD) return invalidOperands(tu, SPELL[k], l.ty, r.ty);
  const x = bitOf(!u && tu.f.features.and(WRAPS).isZero()) * EXACT;
  const res = rvx(binWith(tu, op, vt, x, a, b), ty);
  if (((l.fl | r.fl) & X_BITFIELD) !== 0 && vt === I64) {
    const w = (e: Ex, s: Tu): u8 => {
      if ((e.fl & X_BITFIELD) !== 0) return e.bfw;
      if (s.types[e.ty >>> 2].mt === I64) return 64;
      return 0;
    };
    const w2 = Math.max(w(l, tu), w(r, tu));
    if (w2 < 64) return wrapBits(tu, res, w2);
  }
  return res;
}

/** What has effects is evaluated ahead of the statements that the rest of the expression may need. */
export function hold(tu: Tu, n: u32): u32 {
  "use inline";
  if ((tu.ir.nodes[n].fl & F_SIDE) === 0) return 0xffffffff;
  return uVecAddStmt(tu.ir.stmts, new Stmt(S_NOP, 0, 0, 0, 0, 0));
}

export function release(tu: Tu, slot: u32, n: u32): u32 {
  "use inline";
  if (slot === 0xffffffff) return n;
  if (slot + 1 === tu.ir.stmts.length) {
    tu.ir.stmts.pop()!;
    return n;
  }
  return releaseSlow(tu, slot, n);
}

export function releaseSlow(tu: Tu, slot: u32, n: u32): u32 {
  "use cold";
  const t = temp(tu, tu.ir.nodes[n].ty);
  const s = setVar(tu, t, n);
  const at = tu.f.exprMarker;
  if (at > slot) {
    const marker = tu.ir.stmts[at];
    tu.ir.stmts.push(marker);
    const n2 = tu.ir.stmts.length;
    rotate(tu.ir.stmts, slot, n2, n2 - slot - 1);
    tu.f.exprMarker = slot;
    const at6 = slot + 1;
    tu.ir.stmts[at6] = new Stmt(S_EVAL, 0, tu.f.weight & 0xffff, s, 0, 0);
  } else {
    tu.ir.stmts[slot] = new Stmt(S_EVAL, 0, tu.f.weight & 0xffff, s, 0, 0);
  }
  return varNode(tu, t);
}
