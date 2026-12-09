// Made by tools/from-rust/cc.sh.
import { bitOf, i64, wrapI64, wrapU64 } from "dough";
import { append } from "../rust/core.ts";
import { Wide } from "../rust/wide.ts";
import { ADD, AMP, AND, BAR, CARET, C_A, C_B, C_EQ, C_GT, C_LT, C_NE } from "./constants.ts";
import { F32, F64, F80, FCONST, I32, I64, IR_SHL, IR_SHR, KFLOAT, LE, LEX_EQ, LEX_LT, LEX_NE, LEX_SHL } from "./constants-2.ts";
import { MINUS, MUL, OR, PERCENT, PLUS, Q_CONST, Q_VOL, SAR, SLASH, STAR, SUB } from "./constants-3.ts";
import { T_DOUBLE, T_INT, T_LLONG, T_U128, T_ULLONG, UMULHI, VOID, XOR } from "./constants-4.ts";
import { Ex, ExKind } from "./records-2.ts";
import { LongDouble } from "./records-4.ts";
import { Tu } from "./records-7.ts";
import { WIDE_BINOP_TABLE } from "./tables.ts";
import { FORMAT_QUADRUPLE } from "./tables-2.ts";
import { halfAsFloat, isHalf } from "./half.ts";
import { tuEval } from "./stmt.ts";
import { nodeImm } from "./ir.ts";
import { castVector } from "./vector.ts";
import { longDoubleFromF64, longDoubleToInteger } from "./float.ts";
import { knownLongDouble } from "./init.ts";
import { realPart } from "./complex.ts";
import { addOff, comma, fconst, fval, iconst, isConst, isStrict, laddr, load, memx, pair, rvx, setVar, store, varNode } from "./expr.ts";
import { bin, cmp, constantAt, isSimple, rv, stash, tempAgg } from "./expr-2.ts";
import { conv, widen } from "./expr-3.ts";
import { callRuntime } from "./expr-6.ts";
import { isFloat, isUnsigned, isVector, kind } from "./types.ts";

export function stashed(tu: Tu, lo: u32, hi: u32, ty: u32): Ex {
  const lo2 = stash(tu, lo);
  const hi2 = stash(tu, hi);
  return pair(lo2, hi2, ty);
}

export function loadWide(tu: Tu, e: Ex): Ex {
  const a = isSimple(tu, e.n) ? e.n : stash(tu, e.n);
  const b = addOff(tu, a, 8n);
  const vol = (e.ty & Q_VOL) !== 0;
  if ((e.ty & 3) === Q_CONST) {
    const lo: u32 | null = constantAt(tu, I64, a);
    const hi: u32 | null = constantAt(tu, I64, b);
    if (lo !== null && hi !== null) return pair(lo, hi, e.ty);
  }
  const lo = load(tu, I64, a, vol);
  const hi = load(tu, I64, b, vol);
  return stashed(tu, lo, hi, e.ty);
}

export function storeWide(tu: Tu, l: Ex, r: Ex): Ex {
  const a = isSimple(tu, l.n) ? l.n : stash(tu, l.n);
  const r2 = toWide(tu, r, l.ty);
  const b = addOff(tu, a, 8n);
  const all: [u32, u32][] = [
    [a, r2.n],
    [b, r2.aux],
  ];
  for (const item of all) {
    const at = item[0];
    const v = item[1];
    const s = store(tu, I64, at, v, (l.ty & Q_VOL) !== 0);
    tuEval(tu, s);
  }
  return r2;
}

/** One node that converts a value and puts it into two variables. */
export function setPair(tu: Tu, lo: u32, hi: u32, e: Ex): u32 {
  if (e.k === ExKind.E_PAIR) {
    const a = setVar(tu, lo, e.n);
    const b = setVar(tu, hi, e.aux);
    return comma(tu, a, b);
  }
  const v = conv(tu, e, T_LLONG);
  const a = setVar(tu, lo, v);
  let top: u32;
  if (isUnsigned(tu, e.ty)) {
    top = iconst(tu, I64, 0n);
  } else {
    const x = varNode(tu, lo);
    const s = iconst(tu, I32, 63n);
    top = bin(tu, SAR, I64, x, s);
  }
  const b = setVar(tu, hi, top);
  return comma(tu, a, b);
}

export function toWide(tu: Tu, e: Ex, to: u32): Ex {
  const e2 = rv(tu, e);
  const e3 = realPart(tu, e2);
  if (e3.k === ExKind.E_PAIR) return pair(e3.n, e3.aux, to);
  if (isVector(tu, e3.ty)) return castVector(tu, e3, to);
  if (isHalf(tu, e3.ty)) {
    const e4 = halfAsFloat(tu, e3);
    return toWide(tu, e4, to);
  }
  if (isFloat(tu, e3.ty)) {
    const it: LongDouble | null = knownLongDouble(tu, e3.n);
    const known: LongDouble | null =
      it === null && tu.ir.nodes[e3.n].op === FCONST ? longDoubleFromF64(FORMAT_QUADRUPLE, fval(tu, e3.n)) : it;
    if (known !== null) {
      const v = longDoubleToInteger(known, 128);
      const low: i64 = wrapI64(v.low);
      const high: i64 = wrapI64(v.sar(64).low);
      return pair(iconst(tu, I64, low), iconst(tu, I64, high), to);
    }
    if (tu.types[e3.ty >>> 2].mt !== F80) {
      const x = conv(tu, e3, T_DOUBLE);
      return wideCall(tu, "__bun_cc_double_to_int128", [x], to);
    }
    const v = tempAgg(tu, T_U128);
    const a = laddr(tu, v, 0);
    const s = store(tu, F80, a, e3.n, false);
    tuEval(tu, s);
    const bits = loadWide(tu, memx(a, T_U128));
    const halves = bits.n;
    const halves2 = bits.aux;
    return wideCall(tu, "__bun_cc_long_double_to_int128", [halves, halves2], to);
  }
  const lo = conv(tu, e3, T_LLONG);
  const lo2 = stash(tu, lo);
  if (isUnsigned(tu, e3.ty)) return pair(lo2, iconst(tu, I64, 0n), to);
  const s = iconst(tu, I32, 63n);
  const hi = bin(tu, SAR, I64, lo2, s);
  return pair(lo2, hi, to);
}

export function wideCall(tu: Tu, name: string, args: u32[], ty: u32): Ex {
  const v = tempAgg(tu, T_U128);
  const a = laddr(tu, v, 0);
  const all: Gc<u32[]> = [];
  all.push(a);
  append(all, args);
  const c = callRuntime(tu, name, VOID, all);
  tuEval(tu, c);
  return loadWide(tu, memx(a, ty));
}

export function wideToFloat(tu: Tu, e: Ex, to: u32): u32 {
  const isUnsigned2 = isUnsigned(tu, e.ty);
  if (tu.types[to >>> 2].mt === F80) {
    const high = rvx(e.aux, isUnsigned2 ? T_ULLONG : T_LLONG);
    const low = conv(tu, rvx(e.n, T_ULLONG), to);
    const high2 = conv(tu, high, to);
    const weight = fconst(tu, F80, 18446744073709552000);
    const high3 = bin(tu, MUL, F80, high2, weight);
    return bin(tu, ADD, F80, high3, low);
  }
  if (isConst(tu, e.n) && isConst(tu, e.aux) && !isStrict(tu)) {
    const v = Wide.signed(nodeImm(tu.ir.nodes[e.aux]))
      .shl(64)
      .or(new Wide(wrapU64(nodeImm(tu.ir.nodes[e.n])), 0n));
    const mt = tu.types[to >>> 2].mt;
    const near: raw64 =
      mt === F32 && isUnsigned2
        ? +v.number()
        : mt === F32 && !isUnsigned2
          ? +v.signedNumber()
          : isUnsigned2
            ? v.number()
            : v.signedNumber();
    return fconst(tu, mt, near);
  }
  const u = iconst(tu, I32, i64(bitOf(isUnsigned2)));
  if (kind(tu, to) === KFLOAT) return callRuntime(tu, "__bun_cc_int128_to_float", F32, [e.n, e.aux, u]);
  return callRuntime(tu, "__bun_cc_int128_to_double", F64, [e.n, e.aux, u]);
}

export function wideShift(tu: Tu, k: u8, l: Ex, s: u32): Ex {
  const op = k === LEX_SHL ? IR_SHL : isUnsigned(tu, l.ty) ? IR_SHR : SAR;
  if (!isConst(tu, s)) {
    const o = iconst(tu, I32, i64(op - IR_SHL));
    return wideCall(tu, "__bun_cc_shift128", [l.n, l.aux, s, o], l.ty);
  }
  const c: i64 = nodeImm(tu.ir.nodes[s]) & 127n;
  if (c === 0n) return l;
  const near = iconst(tu, I32, c & 63n);
  const far = iconst(tu, I32, 64n - (c & 63n));
  const zero = iconst(tu, I64, 0n);
  let lo: u32;
  let hi: u32;
  if (op === IR_SHL) {
    if (c >= 64n) {
      const next = bin(tu, op, I64, l.n, near);
      lo = zero;
      hi = next;
    } else {
      const a = bin(tu, op, I64, l.aux, near);
      const b = bin(tu, IR_SHR, I64, l.n, far);
      const next = bin(tu, op, I64, l.n, near);
      const next2 = bin(tu, OR, I64, a, b);
      lo = next;
      hi = next2;
    }
  } else if (c >= 64n) {
    const s2 = iconst(tu, I32, 63n);
    const next = bin(tu, op, I64, l.aux, near);
    const next2 = op === SAR ? bin(tu, SAR, I64, l.aux, s2) : zero;
    lo = next;
    hi = next2;
  } else {
    const a = bin(tu, IR_SHR, I64, l.n, near);
    const b = bin(tu, IR_SHL, I64, l.aux, far);
    const next = bin(tu, OR, I64, a, b);
    const next2 = bin(tu, op, I64, l.aux, near);
    lo = next;
    hi = next2;
  }
  return stashed(tu, lo, hi, l.ty);
}

export function wideBinop(tu: Tu, k: u8, l: Ex, r: Ex, ty: u32): Ex {
  const l2 = toWide(tu, l, ty);
  const r2 = toWide(tu, r, ty);
  const u = isUnsigned(tu, ty);
  let lo: u32;
  let hi: u32;
  switch (k) {
    case PLUS:
    case MINUS: {
      const op = k === PLUS ? ADD : SUB;
      const x = bin(tu, op, I64, l2.n, r2.n);
      lo = stash(tu, x);
      const carry = k === PLUS ? cmp(tu, C_B, lo, l2.n) : cmp(tu, C_B, l2.n, r2.n);
      const carry2 = widen(tu, carry, true);
      const x2 = bin(tu, op, I64, l2.aux, r2.aux);
      hi = bin(tu, op, I64, x2, carry2);
      const hi2 = stash(tu, hi);
      return pair(lo, hi2, ty);
    }
    case STAR: {
      lo = bin(tu, MUL, I64, l2.n, r2.n);
      const a = bin(tu, UMULHI, I64, l2.n, r2.n);
      const b = bin(tu, MUL, I64, l2.n, r2.aux);
      const c = bin(tu, MUL, I64, l2.aux, r2.n);
      const x = bin(tu, ADD, I64, a, b);
      hi = bin(tu, ADD, I64, x, c);
      break;
    }
    case SLASH:
    case PERCENT: {
      const all: u32[] = [l2.n, l2.aux, r2.n, r2.aux];
      if (all.every(x => isConst(tu, x))) {
        const v = (e: Ex): Wide =>
          Wide.signed(nodeImm(tu.ir.nodes[e.aux]))
            .shl(64)
            .or(new Wide(wrapU64(nodeImm(tu.ir.nodes[e.n])), 0n));
        const a = v(l2);
        const b = v(r2);
        const x = k === SLASH;
        let q: Wide | null;
        if (x && u) {
          const x2: Wide | null = a.checkedUnsignedDiv(b);
          q = x2 !== null ? x2 : null;
        } else if (x && !u) {
          q = a.checkedDiv(b);
        } else if (!x && u) {
          const x2: Wide | null = a.checkedUnsignedRem(b);
          q = x2 !== null ? x2 : null;
        } else {
          q = a.checkedRem(b);
        }
        if (q !== null) {
          const q2 = q;
          const lo2: i64 = wrapI64(q2.low);
          const hi2: i64 = wrapI64(q2.sar(64).low);
          return pair(iconst(tu, I64, lo2), iconst(tu, I64, hi2), ty);
        }
      }
      const o = iconst(tu, I32, i64(bitOf(k === PERCENT)) * 2n + i64(bitOf(u)));
      return wideCall(tu, "__bun_cc_divide128", [l2.n, l2.aux, r2.n, r2.aux, o], ty);
    }
    case AMP:
    case CARET:
    case BAR: {
      const op = k === AMP ? AND : k === BAR ? OR : XOR;
      const next = bin(tu, op, I64, l2.n, r2.n);
      const next2 = bin(tu, op, I64, l2.aux, r2.aux);
      lo = next;
      hi = next2;
      break;
    }
    case LEX_EQ:
    case LEX_NE: {
      const a = bin(tu, XOR, I64, l2.n, r2.n);
      const b = bin(tu, XOR, I64, l2.aux, r2.aux);
      const x = bin(tu, OR, I64, a, b);
      const z = iconst(tu, I64, 0n);
      return rvx(cmp(tu, k === LEX_EQ ? C_EQ : C_NE, x, z), T_INT);
    }
    default: {
      const strict = k === LEX_LT || k === LE ? (u ? C_B : C_LT) : u ? C_A : C_GT;
      const a = cmp(tu, strict, l2.aux, r2.aux);
      const e = cmp(tu, C_EQ, l2.aux, r2.aux);
      const b = cmp(tu, WIDE_BINOP_TABLE[k - LEX_LT], l2.n, r2.n);
      const x = bin(tu, AND, I32, e, b);
      return rvx(bin(tu, OR, I32, a, x), T_INT);
    }
  }
  return stashed(tu, lo, hi, ty);
}
