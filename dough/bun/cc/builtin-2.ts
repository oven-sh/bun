// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, latin1, rawOf, wrapI64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { Wide, bytesOf128 } from "../rust/wide.ts";
import { parseU128 } from "../rust/integers.ts";
import { ADD, AGG, ATOMIC, A_LOAD_N, BAR, CMPXCHG, C_NE } from "./constants.ts";
import {
  F32,
  F64,
  F80,
  F_SIDE,
  F_TRAP,
  I32,
  I64,
  IR_OPAQUE,
  KARRAY,
  KCHAR,
  KPTR,
  KVOID,
  LEX_NE,
  LEX_SHL,
  LEX_SHR,
  LP,
} from "./constants-2.ts";
import { MINUS, MUL, PLUS, RP, SEQUENTIALLY_CONSISTENT, STAR, STR, SUB } from "./constants-3.ts";
import { S_RELEASE, T_BOOL, T_I128, T_INT, T_LLONG, T_VOID, X_BITFIELD, X_TEMP } from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Convention, Ex, ExKind } from "./records-2.ts";
import { Tu } from "./records-7.ts";
import { BYTES___BUN__CC__ADD__OVERFLOW, BYTES___BUN__CC__MUL__OVERFLOW, BYTES___BUN__CC__SUB__OVERFLOW } from "./literals-2.ts";
import { NOT_A_NUMBER_TABLE } from "./tables.ts";
import { toWide, wideBinop } from "./wide.ts";
import { tuSameBits } from "./vector-lanes.ts";
import { rounded } from "./half.ts";
import { tokK } from "./lex.ts";
import { applyGeneric, keptValue } from "./intrinsic-generic.ts";
import { nodeImm, vtOf } from "./ir.ts";
import { fromBits } from "./sroa.ts";
import { literal } from "./init.ts";
import { err } from "./pp.ts";
import { fconst, gaddr, iconst, isConst, load, memx, mk, mk2, rvx } from "./expr.ts";
import { addressOfTemp, bin, cmp, rv, stash, tuCopy } from "./expr-2.ts";
import { binop, cast, conv, discard, tuExt } from "./expr-3.ts";
import { addressOf, assign, assignment, tuTypeOf } from "./expr-4.ts";
import { stringBytes } from "./expr-5.ts";
import { callRuntime } from "./expr-6.ts";
import { compatible, isInt, isUnsigned, isWide, kind, ptrTo, withoutAtomic } from "./types.ts";
import { arg, endOfArg, keptArg, keptPointerArg, pointer, pointerArg } from "./builtin.ts";
import { builtinValue } from "./builtin-3.ts";
import { atomicBuiltin } from "./builtin-4.ts";
import { expect } from "./unit.ts";

export function mayLeaveErrno(tu: Tu): boolean {
  return tu.g.options.noMathErrno;
}

/** The address of a `va_list`, and what it follows. */
export function listArg(tu: Tu): [u32, Convention] {
  const e = assignment(tu);
  endOfArg(tu);
  if (kind(tu, tu.tValist) !== KARRAY) {
    if (!compatible(tu, (e.ty & 0xfffffffc) >>> 0, tu.tValist)) return err(tu, "va_list required");
    return [addressOf(tu, e).n, tu.convention];
  }
  if (kind(tu, e.ty) === KPTR && kind(tu, tu.types[e.ty >>> 2].base) === KCHAR) return [addressOf(tu, e).n, Convention.WindowsX64];
  const e2 = rv(tu, e);
  return [pointer(tu, e2).n, tu.convention];
}

/** The strongest if it is not known. */
export function orderArg(tu: Tu): i64 {
  const e = arg(tu);
  if (isConst(tu, e.n)) return nodeImm(tu.ir.nodes[e.n]);
  discard(tu, e);
  return SEQUENTIALLY_CONSISTENT;
}

export function dropArgs(tu: Tu): void {
  while (tokK(tu.tok) !== RP) {
    const e = arg(tu);
    discard(tu, e);
  }
}

export function longLike(tu: Tu, ty: u32): u32 {
  return T_LLONG + bitOf(isUnsigned(tu, ty)) * 4;
}

/** What a bit-field keeps of a value. */
export function lowestBits(tu: Tu, e: Ex, width: u8): Ex {
  const unused = rvx(iconst(tu, I32, 64n - i64(width)), T_INT);
  const e2 = cast(tu, e, longLike(tu, e.ty));
  const e3 = binop(tu, LEX_SHL, e2, unused);
  return binop(tu, LEX_SHR, e3, unused);
}

export function overflow(tu: Tu, k: u8, store: boolean): Ex {
  const a = keptArg(tu);
  const b = keptArg(tu);
  const r = assignment(tu);
  const width = !store && (r.fl & X_BITFIELD) !== 0 ? r.bfw : 0;
  const declared = tuTypeOf(tu, r);
  const r2 = rv(tu, r);
  let ty: u32;
  if (store) {
    pointer(tu, r2);
    ty = (tu.types[r2.ty >>> 2].base & 0xfffffffc) >>> 0;
  } else {
    ty = (declared & 0xfffffffc) >>> 0;
  }
  if (!isInt(tu, ty) || !isInt(tu, a.ty) || !isInt(tu, b.ty)) return err(tu, "integer required");
  if (isWide(tu, ty) || a.k === ExKind.E_PAIR || b.k === ExKind.E_PAIR) {
    const to = store ? stash(tu, r2.n) : addressOfTemp(tu, ty);
    const name =
      k === PLUS ? BYTES___BUN__CC__ADD__OVERFLOW : k === MINUS ? BYTES___BUN__CC__SUB__OVERFLOW : BYTES___BUN__CC__MUL__OVERFLOW;
    const args: Gc<Ex[]> = [a, b, rvx(to, ptrTo(tu, ty))];
    let e: Ex = applyGeneric(tu, name, null, args);
    if (width !== 0) {
      e = keptValue(tu, e);
      const whole = rv(tu, memx(to, ty));
      const whole2 = keptValue(tu, whole);
      const long = longLike(tu, ty);
      const part = lowestBits(tu, whole2, width);
      const whole3 = cast(tu, whole2, long);
      const differs = binop(tu, LEX_NE, part, whole3);
      e = binop(tu, BAR, e, differs);
    }
    return cast(tu, e, T_BOOL);
  }
  const narrow = (s: Tu, t: u32): boolean => s.types[t >>> 2].mt <= I32;
  let val: Ex;
  let flag: u32;
  if (
    narrow(tu, a.ty) &&
    narrow(tu, b.ty) &&
    narrow(tu, ty) &&
    width === 0 &&
    !(k === STAR && isUnsigned(tu, a.ty) && isUnsigned(tu, b.ty))
  ) {
    const x = cast(tu, a, T_LLONG);
    const y = cast(tu, b, T_LLONG);
    const w = binop(tu, k, x, y);
    const w2 = rvx(stash(tu, w.n), T_LLONG);
    val = cast(tu, w2, ty);
    const back = conv(tu, val, T_LLONG);
    flag = cmp(tu, C_NE, back, w2.n);
  } else {
    let holds = tu.g.tier.isOptimizing && width === 0 && tu.types[ty >>> 2].mt === I64;
    if (holds) {
      const all: u32[] = [a.ty, b.ty, ty];
      holds = all.every(x => !isUnsigned(tu, x));
    }
    if (holds) {
      const x = conv(tu, a, ty);
      const y = conv(tu, b, ty);
      const op = k === PLUS ? ADD : k === MINUS ? SUB : MUL;
      const w = bin(tu, op, I64, x, y);
      val = rvx(stash(tu, w), ty);
      flag = mk2(tu, IR_OPAQUE, I32, 0, op, x, y, 0);
    } else {
      const x = toWide(tu, a, T_I128);
      const y = toWide(tu, b, T_I128);
      const w = wideBinop(tu, k, x, y, T_I128);
      val = cast(tu, w, ty);
      let kept2: Ex = val;
      if (width !== 0) kept2 = lowestBits(tu, val, width);
      const back = toWide(tu, kept2, T_I128);
      flag = wideBinop(tu, LEX_NE, back, w, T_I128).n;
    }
  }
  if (store) {
    const s = assign(tu, memx(r2.n, ty), val);
    discard(tu, s);
  } else {
    discard(tu, r2);
  }
  return rvx(flag, T_BOOL);
}

export function atomic(tu: Tu, p: Ex, v: Ex, op: u8): Ex {
  const ty = withoutAtomic(tu, tu.types[p.ty >>> 2].base);
  const mt = tu.types[ty >>> 2].mt;
  const v2 = conv(tu, v, ty);
  return rvx(mk2(tu, ATOMIC, vtOf(mt), F_SIDE | F_TRAP | 48, mt, p.n, v2, op), ty);
}

export function cas(tu: Tu, p: Ex, expected: u32, desired: u32): u32 {
  const mt = tu.types[tu.types[p.ty >>> 2].base >>> 2].mt;
  const old = mk(tu, CMPXCHG, vtOf(mt), F_SIDE | F_TRAP | 48, mt, p.n, expected, desired);
  return stash(tu, old);
}

export function bitCast(tu: Tu, e: Ex, ty: u32): Ex {
  const e2 = rounded(tu, e);
  const from = tu.types[e2.ty >>> 2].copy();
  const to = tu.types[ty >>> 2].copy();
  if (from.size !== to.size || from.kind === KVOID || to.kind === KARRAY) return err(tu, "the types differ in size");
  if (Math.max(from.mt, to.mt) < AGG && from.mt !== F80 && to.mt !== F80) {
    const n = tuSameBits(tu, e2.n, to.mt);
    return rvx(to.mt < I32 ? tuExt(tu, to.mt, n) : n, ty);
  }
  const room = addressOfTemp(tu, ty);
  const s = from.kind === KARRAY ? rvx(tuCopy(tu, room, e2.n, from.size), T_VOID) : assign(tu, memx(room, withoutAtomic(tu, e2.ty)), e2);
  discard(tu, s);
  const base = memx(room, ty);
  return rv(tu, new Ex(base.n, base.ty, base.aux, base.path, base.k, X_TEMP, base.bfo, base.bfw));
}

export function notANumber(tu: Tu, ty: u32, isQuiet: boolean): Ex {
  if (tokK(tu.tok) !== STR) {
    const text = pointerArg(tu);
    const mt = tu.types[ty >>> 2].mt;
    const name = NOT_A_NUMBER_TABLE[mt - F32];
    return rvx(callRuntime(tu, name, mt, [text.n]), ty);
  }
  const text = new Buf();
  stringBytes(tu, text);
  let digits: Bytes;
  let radix: u32;
  const digits2 = text.room.subarray(0, Math.max(text.length - 1, 0));
  if (digits2.length >= 2 && digits2[0] === ch("0") && (digits2[1] === ch("x") || digits2[1] === ch("X"))) {
    const digits3: Bytes = digits2.subarray(2);
    digits = digits3;
    radix = 16;
  } else if (digits2.length >= 1 && digits2[0] === ch("0")) {
    const digits3: Bytes = digits2.subarray(1);
    digits = digits3;
    radix = 8;
  } else {
    const digits3 = digits2;
    digits = digits3;
    radix = 10;
  }
  const x: Wide | null = parseU128(latin1(digits), radix);
  const payload = x !== null ? x : new Wide(0n, 0n);
  const mt = tu.types[ty >>> 2].mt;
  let quiet: Wide;
  let infinity: Wide;
  const x2 = tu.g.options.target;
  if (mt === F32) {
    quiet = new Wide(0x400000n, 0n);
    infinity = new Wide(0x7f800000n, 0n);
  } else if (mt === F64) {
    quiet = new Wide(0x8000000000000n, 0n);
    infinity = new Wide(0x7ff0000000000000n, 0n);
  } else if (x2 === Arch.X64) {
    quiet = new Wide(0x4000000000000000n, 0n);
    infinity = new Wide(0x8000000000000000n, 0x7fffn);
  } else {
    quiet = new Wide(0n, 0x800000000000n);
    infinity = new Wide(0n, 0x7fff000000000000n);
  }
  const payload2 = payload.and(quiet.sub(new Wide(1n, 0n)));
  if (payload2.isZero() && isQuiet) return rvx(fconst(tu, mt, rawOf(0x7ff8000000000000n)), ty);
  const bits = isQuiet ? infinity.or(quiet).or(payload2) : payload2.isZero() ? infinity.or(quiet.shr(1)) : infinity.or(payload2);
  if (mt === F80) {
    const at = literal(tu, bytesOf128(bits), 16n);
    const at6 = gaddr(tu, 0, i64(at));
    return rvx(load(tu, F80, at6, false), ty);
  }
  const bits2 = iconst(tu, mt - 2, wrapI64(bits.low));
  return rvx(fromBits(tu, bits2, mt), ty);
}

export function builtin(tu: Tu, id: u32, b: u32): Ex {
  "use noinline";
  expect(tu, LP);
  let e: Ex;
  if (b >= A_LOAD_N && b <= S_RELEASE) {
    const p = keptPointerArg(tu);
    e = atomicBuiltin(tu, id, b, p);
  } else {
    e = builtinValue(tu, b);
  }
  expect(tu, RP);
  return e;
}
