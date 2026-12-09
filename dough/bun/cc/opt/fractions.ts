// The rules for floating point numbers.
import { bitsOf, bitsOf32, i64, int, wrapI64 } from "dough";
import { isQuiet } from "./compare.ts";
import { Cc, fits32, Fl, Ins, Op, ROUNDS, Ty } from "./ir.ts";
import type { Pass } from "./pass.ts";
import { numberIn, ofInteger, spanOf } from "./spans.ts";

export const float = (p: Pass, ty: Ty, v: number): Ins =>
  p.fn.float(Op.FConst, ty, 0, ty === Ty.F32 ? i64(bitsOf32(Math.fround(v))) : wrapI64(bitsOf(v)));
export const signOf = (ty: Ty): i64 => (ty === Ty.F32 ? 0x80000000n : -0x8000000000000000n);

/** The sum of two such is exact. */
function isWhole(p: Pass, v: Ins): boolean {
  if (v.op === Op.I2F) return p.known(v.a).low >= -0x10000000000000n && p.known(v.a).high <= 0x10000000000000n;
  return v.op === Op.FConst && Math.floor(numberIn(v)) === numberIn(v) && Math.abs(numberIn(v)) < 1e15 && v.imm !== signOf(v.ty);
}

function addsWholes(p: Pass, i: Ins): boolean {
  const isWide = (v: Ins): boolean => v.op === Op.I2F && v.a.ty === Ty.I64;
  if (i.ty !== Ty.F64 || i.op > Op.Sub || !(isWide(i.a) || isWide(i.b)) || !isWhole(p, i.a) || !isWhole(p, i.b)) return false;
  return i.a.floats || i.b.floats || i.a.uses === 1 || i.b.uses === 1;
}

const wholeIn = (p: Pass, v: Ins): Ins =>
  v.floats ? p.fn.const(Ty.I64, i64(0 + Math.trunc(numberIn(v)))) : v.a.ty === Ty.I64 ? v.a : p.un(Op.Sext, Ty.I64, v.a);

/** By what a whole number is divided, or zero. Rounding does not take the quotient to the next whole number. */
function divisorIn(p: Pass, v: Ins): i64 {
  if (v.ty !== Ty.F64 || (v.op !== Op.Mul && v.op !== Op.Div) || v.a.op !== Op.I2F || v.b.op !== Op.FConst || !isWhole(p, v.a)) return 0n;
  const by = v.op === Op.Div ? numberIn(v.b) : (v.b.imm & 0xfffffffffffffn) === 0n ? 1 / numberIn(v.b) : 0.5;
  return Math.floor(by) === by && Math.abs(by) > 1 && Math.abs(by) < 0x7fffffff ? i64(0 + Math.trunc(by)) : 0n;
}

/** What is behind the point has no room in the sum. */
const isRoundedBySum = (v: Ins): boolean =>
  v.ty === Ty.F64 &&
  v.op === Op.Add &&
  v.b.imm === -0x3cd0000000000000n &&
  v.a.op === Op.Add &&
  v.a.b.imm === 0x4330000000000000n &&
  v.b.op === Op.FConst &&
  v.a.b.op === Op.FConst;

const isExtreme = (v: Ins): boolean => v.op === Op.FMin || v.op === Op.FMax;
const isAllWhole = (p: Pass, v: Ins, depth: int): boolean =>
  isExtreme(v) ? depth > 0 && isAllWhole(p, v.a, depth - 1) && isAllWhole(p, v.b, depth - 1) : isWhole(p, v);

function allWholeIn(p: Pass, v: Ins): Ins {
  if (!isExtreme(v)) return wholeIn(p, v);
  const [a, b] = [allWholeIn(p, v.a), allWholeIn(p, v.b)];
  return p.select(p.cmp(v.op === Op.FMin ? Cc.Lt : Cc.Gt, a, b), a, b);
}

export function extreme(p: Pass, i: Ins): Ins {
  const [a, b] = [spanOf(i.a, p.block), spanOf(i.b, p.block)];
  if (a.mayBeNaN || b.mayBeNaN) return i;
  if (a.high < b.low || a.low > b.high) return a.high < b.low === (i.op === Op.FMin) ? i.a : i.b;
  if (i.ty === Ty.F64 && i.a.op === Op.I2F && i.b.op === Op.I2F && isAllWhole(p, i, 1)) return p.change(i, Op.I2F, allWholeIn(p, i), null);
  if (i.a.op === Op.FConst && a.low !== 0) [i.a, i.b] = [i.b, i.a];
  return i;
}

function isNeverMinusZero(p: Pass, v: Ins): boolean {
  if (v.op === Op.I2F || v.op === Op.U2F || v.op === Op.FAbs || v.op === Op.FConst) return v.op !== Op.FConst || v.imm !== signOf(v.ty);
  return spanOf(v, p.block).low > 0 || spanOf(v, p.block).high < 0;
}

/** The greater of two, found both ways round so that the signs of zeros can be joined: one way will do. */
export function oneWayOf(p: Pass, i: Ins): Ins {
  const [one, other] = [i.a.a, i.b.a];
  if (one.op !== (i.op === Op.And ? Op.FMax : Op.FMin) || other.op !== one.op || one.a !== other.b || one.b !== other.a) return i;
  if (spanOf(one.a, p.block).mayBeNaN || spanOf(one.b, p.block).mayBeNaN) return i;
  if (isNeverMinusZero(p, one.b)) return i.op === Op.And ? i.a : i.b;
  return isNeverMinusZero(p, one.a) ? (i.op === Op.And ? i.b : i.a) : i;
}

export function toInteger(p: Pass, i: Ins): Ins {
  const a = i.a;
  const cut = (v: Ins): Ins => (i.ty === Ty.I64 ? v : p.change(i, Op.Trunc, v, null));
  if (i.x === 0 && divisorIn(p, a) !== 0n && (i.ty === Ty.I64 || (fits32(p.known(a.a.a).low) && fits32(p.known(a.a.a).high))))
    return cut(p.binK(Op.Div, wholeIn(p, a.a), divisorIn(p, a)));
  if (a.ty === Ty.F64 && isExtreme(a) && isAllWhole(p, a, 3) && ofInteger(i, p.block) !== null) return cut(allWholeIn(p, a));
  if (i.x === 0 && isRoundedBySum(a) && !p.world.isArm64 && spanOf(a.a.a, p.block).low >= 0 && spanOf(a.a.a, p.block).high <= 2 ** 51) {
    p.change(i, Op.F2I, a.a.a, null).x = ROUNDS;
    p.hasRounded = true;
    return i;
  }
  if (a.op !== Op.I2F || a.ty !== Ty.F64) return i;
  if (a.a.ty === Ty.I32) return i.ty === Ty.I32 ? a.a : p.change(i, Op.Sext, a.a, null);
  return i.ty === Ty.I64 && p.known(a.a).low >= -0x20000000000000n && p.known(a.a).high <= 0x20000000000000n ? a.a : i;
}

export function foldFloat(p: Pass, i: Ins): Ins {
  if (isRoundedBySum(i) && i.a.a.op === Op.I2F && isWhole(p, i.a.a)) return i.a.a;
  if (addsWholes(p, i)) return p.change(i, Op.I2F, p.bin(i.op, wholeIn(p, i.a), wholeIn(p, i.b), Fl.Fits), null);
  if ((i.op === Op.Add || i.op === Op.Mul) && i.b.op !== Op.FConst && (i.a.op === Op.FConst || i.a.id > i.b.id)) [i.a, i.b] = [i.b, i.a];
  const [a, b, ty] = [i.a, i.b, i.ty];
  if (b.op !== Op.FConst) return i.op <= Op.Sub && b.op === Op.Neg ? p.change(i, i.op === Op.Add ? Op.Sub : Op.Add, a, b.a) : i;
  const y = numberIn(b);
  if (a.op === Op.FConst) {
    const x = numberIn(a);
    const v = i.op === Op.Add ? x + y : i.op === Op.Sub ? x - y : i.op === Op.Mul ? x * y : x / y;
    return v === v ? float(p, ty, v) : i;
  }
  if ((i.op >= Op.Mul ? y === 1 : b.imm === (i.op === Op.Sub ? 0n : signOf(ty))) && isQuiet(a)) return a;
  if (i.op === Op.Add && y === 0 && a.op === Op.I2F) return a;
  if (i.op === Op.Mul && y === 2) return p.change(i, Op.Add, a, a);
  if (i.op === Op.Sub && y === y) return p.change(i, Op.Add, a, float(p, ty, -y));
  const [digits, most]: [i64, number] = ty === Ty.F64 ? [0xfffffffffffffn, 1e300] : [0x7fffffn, 1e30];
  if (i.op === Op.Div && ty <= Ty.F64 && (b.imm & digits) === 0n && Math.abs(y) > 1 / most && Math.abs(y) < most)
    return p.change(i, Op.Mul, a, float(p, ty, 1 / y));
  return i;
}
