// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf32, i64, int } from "dough";
import { Wide } from "../rust/wide.ts";
import { AVX512FP16 } from "./constants.ts";
import { F16C, F2F, F32, F64, F80, FCONST, FP16, I32, IR_SHL, KHALF, LEX_LT } from "./constants-2.ts";
import { NEG } from "./constants-3.ts";
import { T_BRAIN, T_DOUBLE, T_FLOAT, T_FP16, T_HALF, T_LDOUBLE, U16, XOR } from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Ex } from "./records-2.ts";
import { LongDouble } from "./records-4.ts";
import { Tu, Type } from "./records-7.ts";
import { lane, tuInsn, tuSameBits } from "./vector-lanes.ts";
import { nodeImm } from "./ir.ts";
import { floatFromHalf, halfFromDouble, longDoubleToHalf } from "./float.ts";
import { knownLongDouble } from "./init.ts";
import { err } from "./pp.ts";
import { comma, convert, fval, iconst, isConst, isStrict, rvx, store, un } from "./expr.ts";
import { addressOfTemp, bin } from "./expr-2.ts";
import { binop, cast, commonType, conv } from "./expr-3.ts";
import { callRuntime } from "./expr-6.ts";
import { isFloat, kind } from "./types.ts";

export function isHalf(tu: Tu, ty: u32): boolean {
  return kind(tu, ty) === KHALF;
}

export function has(tu: Tu, onX64: Wide, onArm64: Wide): boolean {
  const x = tu.g.options.target;
  const wanted = x === Arch.X64 ? onX64 : onArm64;
  return tu.f.features.or(tu.g.featuresOfMachine).and(wanted).equals(wanted);
}

/** Exactly. */
export function halfAsFloat(tu: Tu, e: Ex): Ex {
  const t = tu.types[e.ty >>> 2].copy();
  let n: u32 = e.n;
  if (t.mt === F32) return rvx(n, T_FLOAT);
  if (t.base === T_BRAIN) {
    const by = iconst(tu, I32, 16n);
    n = bin(tu, IR_SHL, I32, n, by);
    return rvx(tuSameBits(tu, n, F32), T_FLOAT);
  }
  if (isConst(tu, n)) {
    const bits = bitsOf32(floatFromHalf(int(nodeImm(tu.ir.nodes[n]) & 0xffffn)));
    const bits2 = iconst(tu, I32, i64(bits));
    return rvx(tuSameBits(tu, bits2, F32), T_FLOAT);
  }
  if (!has(tu, F16C, new Wide(0n, 0n))) return rvx(callRuntime(tu, "__bun_cc_float_from_half", F32, [n]), T_FLOAT);
  n = tuSameBits(tu, n, F32);
  const x = tu.g.options.target;
  const description = x === Arch.X64 ? "=r vcvtph2ps %1,%0" : "=r fcvt %s0,%h1";
  const all: u32[] = [n];
  return rvx(tuInsn(tu, F32, description, all, 0, 1), T_FLOAT);
}

export function halfFrom(tu: Tu, n: u32, isBrain: boolean): u32 {
  const d = tu.ir.nodes[n];
  const x = tu.g.options.target;
  const description: string | null = isBrain
    ? null
    : x === Arch.X64 && d.ty === F32 && has(tu, F16C, new Wide(0n, 0n))
      ? "=r vcvtps2ph $4,%1,%0"
      : x === Arch.X64 && d.ty === F64 && has(tu, AVX512FP16, new Wide(0n, 0n))
        ? "=r vcvtsd2sh %1,%1,%0"
        : x === Arch.Arm64 && d.ty === F32
          ? "=r fcvt %h0,%s1"
          : x === Arch.Arm64 && d.ty === F64
            ? "=r fcvt %h0,%d1"
            : null;
  if (d.op === FCONST && (description === null || !isStrict(tu))) {
    const bits = halfFromDouble(fval(tu, n), isBrain);
    return iconst(tu, I32, i64(bits));
  }
  if (description !== null) {
    const all: u32[] = [n];
    const n2 = tuInsn(tu, F32, description, all, 0, 1);
    return lane(tu, n2, U16, 0);
  }
  const flag = iconst(tu, I32, i64(bitOf(isBrain)));
  if (d.ty !== F80) {
    const n2 = convert(tu, F2F, F64, n);
    const n3 = d.ty === F64 ? tu.ir.nodes[n2].a : n2;
    return callRuntime(tu, "__bun_cc_half_from_double", I32, [n3, flag]);
  }
  const known: LongDouble | null = knownLongDouble(tu, n);
  if (known !== null) return iconst(tu, I32, i64(longDoubleToHalf(known, isBrain)));
  const room = addressOfTemp(tu, T_LDOUBLE);
  const s = store(tu, F80, room, n, false);
  const n2 = callRuntime(tu, "__bun_cc_half_from_long_double", I32, [room, flag]);
  return comma(tu, s, n2);
}

export function convWithHalf(tu: Tu, e: Ex, to: u32): u32 {
  "use cold";
  const from = tu.types[e.ty >>> 2].copy();
  const t = tu.types[to >>> 2].copy();
  const isNumber = (it: Type): boolean => {
    switch (it.kind) {
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case 7:
      case 8:
      case 9:
      case 10:
      case 11:
      case 12:
      case 13:
      case 14:
      case 15:
      case 16:
      case 17:
      case KHALF: {
        return true;
      }
      default: {
        return false;
      }
    }
  };
  if (!isNumber(from) || !isNumber(t)) return err(tu, "bad conversion");
  if (from.kind === KHALF) {
    const isBrain = (it: Type): boolean => it.base === T_BRAIN;
    if (t.kind === KHALF && from.mt === t.mt && isBrain(from) === isBrain(t)) return e.n;
    e = halfAsFloat(tu, e);
  }
  if (t.kind !== KHALF) return conv(tu, e, to);
  if (t.mt === F32) return conv(tu, e, T_FLOAT);
  const isBrain = t.base === T_BRAIN;
  const x = isFloat(tu, e.ty);
  const n = x ? e.n : conv(tu, e, isBrain ? T_DOUBLE : T_FLOAT);
  return halfFrom(tu, n, isBrain);
}

/** One of them is of this kind. */
export function commonTypeWithHalf(tu: Tu, a: u32, b: u32): u32 {
  "use cold";
  const promoted = (ty: u32): u32 => {
    const t = tu.types[ty >>> 2];
    if (t.kind === KHALF && t.base === T_FP16) return T_FLOAT;
    return (ty & 0xfffffffc) >>> 0;
  };
  const a2 = promoted(a);
  const b2 = promoted(b);
  let half: u32;
  let other: u32;
  if (isHalf(tu, a2)) {
    half = a2;
    other = b2;
  } else {
    half = b2;
    other = a2;
  }
  const t = tu.types[half >>> 2].copy();
  const o = tu.types[other >>> 2].copy();
  switch (o.kind) {
    case KHALF: {
      if (o.base !== t.base) return T_FLOAT;
      return t.base + bitOf(Math.max(t.mt, o.mt) === F32) * 4;
    }
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9:
    case 10:
    case 11:
    case 12:
    case 13:
    case 14: {
      if (t.kind !== KHALF) return commonType(tu, a2, b2);
      return t.base + bitOf(t.mt === F32) * 4;
    }
    case 15:
    case 16:
    case 17: {
      if (t.kind !== KHALF) return commonType(tu, a2, b2);
      return other;
    }
    default: {
      return err(tu, "arithmetic type required");
    }
  }
}

/** Where the processor cannot compute with them, rounding waits for an assignment or a cast. */
export function binopWithHalf(tu: Tu, k: u8, l: Ex, r: Ex): Ex {
  "use cold";
  const ty = commonTypeWithHalf(tu, l.ty, r.ty);
  if (!isHalf(tu, ty)) {
    const l2 = cast(tu, l, ty);
    const r2 = cast(tu, r, ty);
    return binop(tu, k, l2, r2);
  }
  const base = tu.types[ty >>> 2].base;
  const rounds = base === T_HALF && has(tu, AVX512FP16, FP16);
  let l2: Ex;
  let r2: Ex;
  if (rounds) {
    l2 = cast(tu, l, base);
    r2 = cast(tu, r, base);
  } else {
    l2 = l;
    r2 = r;
  }
  const l3 = cast(tu, l2, T_FLOAT);
  const r3 = cast(tu, r2, T_FLOAT);
  const e = binop(tu, k, l3, r3);
  if (k >= LEX_LT) return e;
  if (rounds) return cast(tu, e, base);
  return rvx(e.n, base + 4);
}

export function negativeOfHalf(tu: Tu, e: Ex): Ex {
  const x = tu.types[e.ty >>> 2].mt;
  let n: u32;
  if (x === F32) {
    n = un(tu, NEG, F32, 0, e.n);
  } else {
    const sign = iconst(tu, I32, 0x8000n);
    n = bin(tu, XOR, I32, e.n, sign);
  }
  return rvx(n, e.ty);
}

/** For where the value counts as it is, with no type to convert it to. */
export function rounded(tu: Tu, e: Ex): Ex {
  const t = tu.types[e.ty >>> 2].copy();
  if (t.kind === KHALF && t.mt === F32) return cast(tu, e, t.base);
  return e;
}
