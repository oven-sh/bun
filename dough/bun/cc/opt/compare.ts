// Comparisons.
import { i64, int, wrapI64, wrapU64 } from "dough";
import { computed, isPowerOfTwo } from "./fold.ts";
import { Cc, drop, fits32, Fl, Fn, Ins, insertBefore, isLimited, narrowed, Op, resolved, Ty, unsignedOf } from "./ir.ts";
import {
  bitsIn,
  compared,
  differenceFits,
  leastOf,
  maskOf,
  mostOf,
  productFits,
  signed,
  sumFits,
  sumFitsU,
  SWAPPED,
  unsigned,
} from "./known.ts";
import { oppositeOf, Pass, related, Walk } from "./pass.ts";
import { numberIn, spanOf } from "./spans.ts";
import { Library } from "./world.ts";

export const isFromSingle = (v: Ins): boolean => v.op === Op.F2F && v.ty === Ty.F64 && v.a.ty === Ty.F32;

function isNumber(v: Ins): boolean {
  return v.op === Op.I2F || v.op === Op.U2F || (v.op === Op.FConst && numberIn(v) === numberIn(v));
}

/** It is no NaN that signals. Arithmetic on a double is neither dropped nor made up unless this holds: `__QUIETS_NANS__`. */
export function isQuiet(v: Ins, seen = new Set<Ins>()): boolean {
  if (v.ty !== Ty.F64 || isNumber(v) || (v.op >= Op.Add && v.op <= Op.Div) || v.op === Op.Sqrt || v.op === Op.F2F) return true;
  if (v.op === Op.FConst) return (v.imm & 0x8000000000000n) !== 0n;
  if (seen.has(v) || seen.add(v).size > 16) return seen.size <= 16;
  if (v.op === Op.Phi) return v.args.every(it => isQuiet(resolved(it), seen));
  if (v.op === Op.Select) return isQuiet(v.b, seen) && isQuiet(v.c, seen);
  return (v.op === Op.Neg || v.op === Op.FAbs) && isQuiet(v.a, seen);
}

function become(p: Pass, i: Ins, cc: Cc, a: Ins, b: Ins): Ins {
  p.change(i, Op.Cmp, a, b, i.fl & (a === i.a ? Fl.Tells | Fl.OfTwo : Fl.OfTwo));
  i.x = cc;
  return i;
}

const becomeK = (p: Pass, i: Ins, cc: Cc, a: Ins, k: i64): Ins => become(p, i, cc, a, p.fn.const(a.ty, k));

const EXACT: i64 = 0x20000000000000n;

/** The integer that a double stands for exactly. */
function isExact(p: Pass, v: Ins): boolean {
  if (v.op !== Op.I2F || v.ty !== Ty.F64) return false;
  const isWithin = (n: Ins, more: i64): boolean => p.known(n).low >= -EXACT - more && p.known(n).high <= EXACT - more;
  return isWithin(v.a, 0n) || (v.a.ty === Ty.I64 && v.a.op === Op.Add && v.a.b.isConst && fits32(v.a.b.imm) && isWithin(v.a.a, v.a.b.imm));
}

/** As doubles: beyond all that is exact, within what converts. */
const FAR_ABOVE: i64 = 0x43d0000000000000n;
const FAR_BELOW: i64 = FAR_ABOVE | -0x8000000000000000n;

/** `(double)i < n`, in a loop that leaves `n` as it is: the integer with which `i` compares in the same way is found ahead of it. */
function asIntegers(p: Pass, i: Ins, cc: Cc): Ins {
  const [fn, whole, limit] = [p.fn, i.a.a, i.b];
  let loop = p.block.loop;
  if (loop === null || p.block.isCold || cc < Cc.Lt || loop.has(limit.block) || !loop.has(whole.block)) return i;
  while (loop.outer !== null && !loop.outer!.has(limit.block)) loop = loop.outer!;
  const place = loop.head.idom.end;
  if (!limit.block.dominates(place.block) || !place.block.dominates(p.block)) return i;
  const put = (it: Ins): Ins => insertBefore(place, it);
  const clamp = (op: Op, v: Ins): Ins =>
    put(fn.make2(op, Ty.F64, v, fn.float(Op.FConst, Ty.F64, 0, op === Op.FMin ? FAR_ABOVE : FAR_BELOW)));
  // The first takes the place of NaN, with which nothing holds.
  const within = cc === Cc.Lt || cc === Cc.Le ? clamp(Op.FMin, clamp(Op.FMax, limit)) : clamp(Op.FMax, clamp(Op.FMin, limit));
  const cut = put(fn.make1(Op.F2I, Ty.I64, within));
  const goesUp = cc === Cc.Lt || cc === Cc.Ge;
  const isOff = put(fn.compare(goesUp ? Cc.Lt : Cc.Gt, put(fn.make1(Op.I2F, Ty.F64, cut)), within));
  const bound = put(fn.make2(goesUp ? Op.Add : Op.Sub, Ty.I64, cut, put(fn.make1(Op.Zext, Ty.I64, isOff))));
  return become(p, i, i.x >= Cc.Neg ? cc ^ 1 : cc, whole.ty === Ty.I64 ? whole : p.un(Op.Sext, Ty.I64, whole), bound);
}

function floats(p: Pass, i: Ins): Ins {
  if (i.a.op === Op.FConst && i.b.op !== Op.FConst) return become(p, i, SWAPPED[i.x & 15] | (i.x & Cc.Neg), i.b, i.a);
  const [a, b, cc] = [i.a, i.b, i.x & 15];
  if (isFromSingle(a) && isFromSingle(b)) return become(p, i, i.x, a.a, b.a);
  if (isFromSingle(a) && b.op === Op.FConst && Math.fround(numberIn(b)) === numberIn(b))
    return become(p, i, i.x, a.a, p.un(Op.F2F, Ty.F32, b));
  const answer = (holds: boolean): Ins => p.fn.int(holds !== i.x >= Cc.Neg ? 1 : 0);
  if (a.op === Op.FConst) {
    const [x, y] = [numberIn(a), numberIn(b)];
    if (cc >= Cc.Alike) return answer((x < y || x > y) === (cc === Cc.Apart));
    if (cc >= Cc.Unord) return answer((x === x && y === y) === (cc === Cc.Ord));
    return answer(
      cc === Cc.Eq ? x === y : cc === Cc.Ne ? x !== y : cc === Cc.Lt ? x < y : cc === Cc.Ge ? x >= y : cc === Cc.Le ? x <= y : x > y,
    );
  }
  if (cc >= Cc.Alike) {
    if (a === b) return answer(cc === Cc.Alike);
    return spanOf(a, p.block).mayBeNaN || spanOf(b, p.block).mayBeNaN ? i : become(p, i, cc - Cc.Alike, a, b);
  }
  if (a === b && cc < Cc.Unord) {
    if (cc === Cc.Lt || cc === Cc.Gt) return answer(false);
    return become(p, i, (cc === Cc.Ne) !== i.x >= Cc.Neg ? Cc.Unord : Cc.Ord, a, a);
  }
  if (cc >= Cc.Unord) {
    const [one, other] = [spanOf(a, p.block).mayBeNaN, spanOf(b, p.block).mayBeNaN];
    return !one && !other ? answer(cc === Cc.Ord) : a === b || one === other ? i : one ? become(p, i, cc, a, a) : become(p, i, cc, b, b);
  }
  if (cc <= Cc.Ne && !spanOf(a, p.block, 2).mayBeNaN && !spanOf(b, p.block, 2).mayBeNaN) i.fl |= Fl.Fits;
  if (b.op === Op.I2F && a.op !== Op.I2F) return become(p, i, SWAPPED[cc] | (i.x & Cc.Neg), b, a);
  if (!isExact(p, a)) return i;
  const plain = i.x >= Cc.Neg ? cc ^ 1 : cc;
  if (isExact(p, b) && a.a.ty === b.a.ty) return become(p, i, plain, a.a, b.a);
  if (!b.floats) return asIntegers(p, i, cc);
  if (b.op !== Op.FConst || !isNumber(b)) return i;
  const y = numberIn(b);
  const limit = a.a.ty === Ty.I32 ? 2147483647 : 9007199254740991;
  if (y > limit || y < -limit - 1)
    return p.fn.int(plain === Cc.Ne || (plain > Cc.Ne && (plain === Cc.Lt || plain === Cc.Le) === y > 0) ? 1 : 0);
  if (Math.floor(y) === y) return becomeK(p, i, plain, a.a, i64(Math.floor(y)));
  if (plain <= Cc.Ne) return p.fn.int(plain);
  return becomeK(p, i, plain === Cc.Lt || plain === Cc.Le ? Cc.Le : Cc.Gt, a.a, i64(Math.floor(y)));
}

function overflows(p: Pass, op: Op, a: Ins, b: Ins): Ins {
  const i = p.fn.make2(Op.Overflows, Ty.I32, a, b);
  i.x = op;
  return p.value(i);
}

/** What has been computed with 64 bits from numbers of 32. */
export function isWidened(p: Pass, w: Ins): boolean {
  if (w.ty !== Ty.I64 || w.op < Op.Add || w.op > Op.Mul) return false;
  const fits = (v: Ins, more: i64): boolean => fits32(p.known(v).low + more) && fits32(p.known(v).high + more);
  const isNarrow = (v: Ins): boolean =>
    fits(v, 0n) || (v.op === Op.Add && v.a.op === Op.Sext && v.b.isConst && fits32(v.b.imm) && fits(v.a.a, v.b.imm));
  return isNarrow(w.a) && isNarrow(w.b);
}

const overflowsNarrow = (p: Pass, w: Ins): Ins => overflows(p, w.op, p.un(Op.Trunc, Ty.I32, w.a), p.un(Op.Trunc, Ty.I32, w.b));

/** The bits in which the two stretches of memory differ that the call compares. */
function difference(fn: Fn, call: Ins): Ins {
  const size = int(call.args[2].imm);
  const step = Math.min(1 << (31 - Math.clz32(size)), 8);
  const piece = (at: int): Ins => {
    const of = (v: Ins): Ins => insertBefore(call, fn.load(unsignedOf(step), v, i64(Math.min(at, size - step)), 0));
    const first = of(call.args[0]);
    return insertBefore(call, fn.make2(Op.Xor, first.ty, first, of(call.args[1])));
  };
  let all = piece(0);
  for (let at = step; at < size; at += step) all = insertBefore(call, fn.make2(Op.Or, all.ty, all, piece(at)));
  return all;
}

/** `v` if it is `v < 0 ? -v : v` */
export function magnitudeOf(i: Ins): Ins | null {
  const c = i.a;
  if (i.op !== Op.Select || !i.isInt || c.op !== Op.Cmp || (c.x !== Cc.Lt && c.x !== Cc.Gt)) return null;
  const [turned, v] = c.x === Cc.Lt ? [i.b, i.c] : [i.c, i.b];
  const isAtZero = c.b.is(0n) || c.b.is(c.x === Cc.Lt ? 1n : -1n);
  return isAtZero && turned.op === Op.Neg && turned.a === v && (c.a === v || (v.op === Op.Sext && c.a === v.a)) ? v : null;
}

function equality(p: Pass, i: Ins): Ins {
  const [a, b, cc, ty] = [i.a, i.b, i.x, i.a.ty];
  const compares = a.op === Op.Call && (a.fl & Fl.Direct) !== 0 && p.world.library[a.x] === Library.Memcmp && a.args.length === 3;
  if (compares && a.uses === 1 && b.is(0n) && a.args[2].isConst && a.args[2].imm > 0n && a.args[2].imm <= 32n) {
    const bits = difference(p.fn, a);
    p.change(i, Op.Cmp, bits, p.fn.const(bits.ty, 0n));
    drop(a);
    p.again = true;
    return i;
  }
  if (!b.isConst) {
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      if (x.op === Op.Sext && isWidened(p, y) && x.a === p.un(Op.Trunc, Ty.I32, y))
        return cc === Cc.Ne ? overflowsNarrow(p, y) : p.opposite(overflowsNarrow(p, y));
      if (
        ty === Ty.I64 &&
        x.op === Op.Sar &&
        x.a.op === Op.Shl &&
        x.a.a === y &&
        x.b.isConst &&
        x.a.b.is(x.b.imm) &&
        x.b.imm > 0n &&
        x.b.imm < 31n
      ) {
        const loses = overflows(p, Op.Mul, y, p.fn.const(ty, 1n << x.b.imm));
        return cc === Cc.Ne ? loses : p.opposite(loses);
      }
      if ((x.op === Op.Add || x.op === Op.Xor || x.op === Op.Sub) && x.a === y) return becomeK(p, i, cc, x.b, 0n);
      if ((x.op === Op.Add || x.op === Op.Xor) && x.b === y) return becomeK(p, i, cc, x.a, 0n);
    }
    if (
      a.op === b.op &&
      (a.op === Op.Add || a.op === Op.Xor || a.op === Op.Or) &&
      a.b === b.b &&
      (a.op !== Op.Or || (a.fl & b.fl & Fl.Fits) !== 0)
    )
      return become(p, i, cc, a.a, b.a);
    if (a.op === b.op && (a.op === Op.Add || a.op === Op.Xor || a.op === Op.Sub) && a.a === b.a) return become(p, i, cc, a.b, b.b);
    const isApart = (x: Ins, y: Ins): boolean => x.op === Op.Slot && (y.op === Op.Global || y.op === Op.Slot);
    if (isApart(a, b) || isApart(b, a) || (a.op === Op.Global && b.op === Op.Global && a.x === b.x)) return p.fn.int(cc);
    return i;
  }
  const c = b.imm;
  if (c === 0n && (a.op === Op.Slot || (a.op === Op.Global && !p.world.mayBeNull(a.x)))) return p.fn.int(cc);
  const k = p.known(a);
  if (k.highU === 1n) {
    if (a.op === Op.Cmp && (c === 0n) === (cc === Cc.Ne)) return a;
    if (a.op === Op.Cmp) {
      become(p, i, oppositeOf(a), a.a, a.b).fl = a.fl & Fl.Tells;
      return i;
    }
    if (c === 1n) return becomeK(p, i, cc ^ 1, a, 0n);
  }
  switch (a.op) {
    case Op.Add:
      if (a.b.isConst) return becomeK(p, i, cc, a.a, wrapI64(c - a.b.imm));
      break;
    case Op.Xor:
      if (a.b.isConst) return becomeK(p, i, cc, a.a, c ^ a.b.imm);
      if (c === 0n) return become(p, i, cc, a.a, a.b);
      break;
    case Op.Or:
      if (a.b.isConst && (a.fl & Fl.Fits) !== 0) return becomeK(p, i, cc, a.a, c ^ a.b.imm);
      break;
    case Op.Sub:
      if (c === 0n) return become(p, i, cc, a.a, a.b);
      if (a.a.isConst) return becomeK(p, i, cc, a.b, wrapI64(a.a.imm - c));
      break;
    case Op.Select: {
      const v = magnitudeOf(a);
      if (v !== null && c > 0n && p.known(v).high < c) return becomeK(p, i, cc, v, -c);
      break;
    }
    case Op.Neg:
      return becomeK(p, i, cc, a.a, wrapI64(-c));
    case Op.Not:
      return becomeK(p, i, cc, a.a, ~c);
    case Op.And: {
      if (!a.b.isConst) break;
      if (a.b.imm === leastOf(ty)) return becomeK(p, i, (c === 0n) === (cc === Cc.Eq) ? Cc.Ge : Cc.Lt, a.a, 0n);
      if (c === a.b.imm && isPowerOfTwo(unsigned(ty, c))) return becomeK(p, i, cc ^ 1, a, 0n);
      if (c !== 0n) break;
      if (a.uses === 1 && a.b.imm < 0n && isPowerOfTwo(unsigned(ty, ~a.b.imm) + 1n) && fits32(a.b.imm))
        return becomeK(p, i, cc === Cc.Eq ? Cc.B : Cc.Ae, a.a, -a.b.imm);
      const inner = a.a;
      if (a.uses > 1 || (inner.op !== Op.Shr && inner.op !== Op.Sar) || !inner.b.isConst || inner.uses > 1) break;
      const moved = narrowed(ty, computed(Op.Shl, ty, a.b.imm, inner.b.imm));
      if (narrowed(ty, computed(Op.Shr, ty, moved, inner.b.imm)) === a.b.imm) return become(p, i, cc, p.binK(Op.And, inner.a, moved), b);
      break;
    }
    case Op.Shr:
      if (c === 0n && a.b.isConst && a.uses === 1 && a.b.imm < 31n) return becomeK(p, i, cc === Cc.Eq ? Cc.B : Cc.Ae, a.a, 1n << a.b.imm);
      if (a.b.is(i64(bitsIn(ty) - 1))) return becomeK(p, i, cc === Cc.Eq ? Cc.Ge : Cc.Lt, a.a, 0n);
      break;
    case Op.Shl:
      if (c === 0n && (a.fl & Fl.Fits) !== 0) return become(p, i, cc, a.a, b);
      break;
    case Op.Bswap:
    case Op.Rol:
      if (c === 0n && a.x !== Ty.U16) return become(p, i, cc, a.a, b);
  }
  return i;
}

/** Of a part of a word: the bits of the word of which one is set if it is not less than `least`. Zero if it does not show that way. */
function upperBitsIn(part: Ins, least: i64): i64 {
  const shift = part.a;
  if (part.op !== Op.And || part.uses > 1 || !part.b.isConst || part.b.imm <= 0n || part.b.imm > 0xffffn) return 0n;
  if (shift.op !== Op.Shr || shift.uses > 1 || !shift.b.isConst || shift.b.imm > 15n || shift.a.uses === 1) return 0n;
  return least > 0n && isPowerOfTwo(unsigned(Ty.I64, least)) ? (part.b.imm & -least) << shift.b.imm : 0n;
}

/** Against a constant. Only `<` and `>` are left. */
function order(p: Pass, i: Ins): Ins {
  const [a, c, ty] = [i.a, i.b.imm, i.a.ty];
  if (i.x === Cc.Le || i.x === Cc.Be) return becomeK(p, i, i.x === Cc.Le ? Cc.Lt : Cc.B, a, wrapI64(c + 1n));
  if (i.x === Cc.Ge || i.x === Cc.Ae) return becomeK(p, i, i.x === Cc.Ge ? Cc.Gt : Cc.A, a, wrapI64(c - 1n));
  const [k, isSigned, isBelow] = [p.known(a), i.x < Cc.B, i.x === Cc.Lt || i.x === Cc.B];
  const [low, high] = [isSigned ? k.low : signed(ty, k.lowU), isSigned ? k.high : signed(ty, k.highU)];
  const [before, behind] = [narrowed(ty, wrapI64(c - 1n)), narrowed(ty, wrapI64(c + 1n))];
  if (isBelow ? low === before : high === behind) return becomeK(p, i, Cc.Eq, a, isBelow ? low : high);
  if (isBelow ? high === c : low === c) return becomeK(p, i, Cc.Ne, a, c);
  if (!isSigned && c === (isBelow ? leastOf(ty) : mostOf(ty))) return becomeK(p, i, isBelow ? Cc.Gt : Cc.Lt, a, isBelow ? -1n : 0n);
  if (a.op === Op.Add && a.b.isConst) {
    const moved = wrapI64(c - a.b.imm);
    const isExact = ty === Ty.I32 ? moved === narrowed(ty, moved) : ((c ^ a.b.imm) & (c ^ moved)) >= 0n;
    if (isSigned && (a.fl & Fl.Fits) !== 0 && isExact) return becomeK(p, i, i.x, a.a, moved);
    if (!isSigned && sumFitsU(ty, p.known(a.a), p.known(a.b)) && unsigned(ty, c) >= unsigned(ty, a.b.imm))
      return becomeK(p, i, i.x, a.a, moved);
    if (
      !isSigned &&
      a.b.imm < 0n &&
      p.known(a.a).lowU >= unsigned(ty, wrapI64(-a.b.imm)) &&
      unsigned(ty, c) <= maskOf(ty) - unsigned(ty, wrapI64(-a.b.imm))
    )
      return becomeK(p, i, i.x, a.a, moved);
    if (a.b.imm === 0x80000000n && isWidened(p, a.a) && (i.x === Cc.B ? c === 0x100000000n : i.x === Cc.A && c === 0xffffffffn))
      return isBelow ? p.opposite(overflowsNarrow(p, a.a)) : overflowsNarrow(p, a.a);
    if (!isSigned && a.a.op === Op.Zext && a.uses === 1 && a.b.imm < 0n && a.b.imm >= -0x80000000n && c >= 0n && c <= 0x7fffffffn)
      return becomeK(p, i, i.x, p.binK(Op.Add, a.a.a, a.b.imm), c);
  }
  if (isSigned && isWidened(p, a) && !a.b.isConst) {
    if (k.low >= -0x80000000n && c === (isBelow ? 0x80000000n : 0x7fffffffn))
      return isBelow ? p.opposite(overflowsNarrow(p, a)) : overflowsNarrow(p, a);
    if (k.high <= 0x7fffffffn && c === (isBelow ? -0x80000000n : -0x80000001n))
      return isBelow ? overflowsNarrow(p, a) : p.opposite(overflowsNarrow(p, a));
  }
  if (a.op === Op.Sub && isSigned && (a.fl & Fl.Fits) !== 0 && (c === 0n || c === (isBelow ? 1n : -1n)))
    return become(p, i, c === 0n ? i.x : isBelow ? Cc.Le : Cc.Ge, a.a, a.b);
  if ((a.op === Op.Shr && !isSigned) || (a.op === Op.Sar && isSigned)) {
    const moved = narrowed(ty, computed(Op.Shl, ty, isBelow ? c : behind, a.b.imm));
    if (a.b.isConst && a.uses === 1 && fits32(moved) && narrowed(ty, computed(a.op, ty, moved, a.b.imm)) === (isBelow ? c : behind))
      return becomeK(p, i, isBelow ? i.x : i.x - 2, a.a, moved);
  }
  const upper: i64 = p.walk === Walk.Last ? upperBitsIn(a, isBelow ? c : behind) : 0n;
  return upper === 0n ? i : becomeK(p, i, isBelow ? Cc.Eq : Cc.Ne, p.binK(Op.And, a.a.a, upper), 0n);
}

/** With what a table has: it is told by the place. */
function byPlace(p: Pass, i: Ins): Ins {
  const holds = i.a.args.map(v => compared(i.x, p.known(v), p.known(i.b)) === 1);
  for (const it of [true, false]) {
    const [first, last] = [holds.indexOf(it), holds.lastIndexOf(it)];
    if (first >= 0 && first === last) return becomeK(p, i, it ? Cc.Eq : Cc.Ne, i.a.a, i64(first));
    if (first >= 0 && !holds.slice(first, last).includes(!it))
      return becomeK(p, i, it ? Cc.Be : Cc.A, p.binK(Op.Sub, i.a.a, i64(first)), i64(last - first));
  }
  if (i.a.uses > 1 || holds.length > 64) return i;
  let bits: i64 = 0n;
  holds.forEach((it, k) => void (bits |= it ? wrapI64(1n << i64(k)) : 0n));
  const shifted = p.bin(Op.Shr, p.fn.const(Ty.I64, bits), p.un(Op.Trunc, Ty.I32, i.a.a));
  return becomeK(p, i, Cc.Ne, p.binK(Op.And, shifted, 1n), 0n);
}

/** By what is known of the difference, if that has been computed. Negative if it does not tell. */
function byDistance(p: Pass, cc: Cc, a: Ins, b: Ins): int {
  if (cc >= Cc.B) {
    const [isBelow, isStrict] = [cc === Cc.B || cc === Cc.Be, cc === Cc.B || cc === Cc.Ae];
    if (p.known(a).low >= 0n && byDistance(p, isStrict ? Cc.Lt : Cc.Le, a, b) === 1) return isBelow ? 1 : 0;
    return p.known(b).low >= 0n && byDistance(p, isStrict ? Cc.Le : Cc.Lt, b, a) === 1 ? (isBelow ? 0 : 1) : -1;
  }
  const isMoved = (v: Ins): boolean => v.op === Op.Add && v.b.isConst && (v.fl & Fl.Fits) !== 0 && v.b.imm >> 29n === v.b.imm >> 63n;
  const [x, y] = [isMoved(a) ? a.a : a, isMoved(b) ? b.a : b];
  const by = (v: Ins): i64 => (isMoved(v) ? v.b.imm : 0n);
  const ahead = by(a) - by(b);
  const [up, down] = [p.existing(Op.Sub, a.ty, y, x), p.existing(Op.Sub, a.ty, x, y)];
  if (up !== null && (up.fl & Fl.Fits) !== 0) return compared(cc, p.known(p.fn.const(a.ty, ahead)), p.known(up));
  if (down !== null && (down.fl & Fl.Fits) !== 0) return compared(cc, p.known(down), p.known(p.fn.const(a.ty, -ahead)));
  return -1;
}

/** To find out whether a product gets too large, programs divide the limit. It is much faster to multiply. */
function byProduct(p: Pass, cc: Cc, x: Ins, y: Ins): Ins | null {
  const q = y.op === Op.Neg ? y.a : y;
  if (q.op !== Op.UDiv || q.ty !== Ty.I64 || !q.a.isConst || q.b.isConst || q.a.imm >> 32n === 0n) return null;
  const isAbove = (v: Ins): Ins => p.bin(Op.Or, p.cmpK(Cc.Ne, p.bin(Op.UMulHi, v, q.b), 0n), p.cmp(Cc.A, p.bin(Op.Mul, v, q.b), q.a));
  const unless = (is: boolean, c: Ins): Ins => (is ? p.opposite(c) : c);
  if (q === y && (cc === Cc.A || cc === Cc.Be)) return unless(cc === Cc.Be, isAbove(x));
  if (q === y && (cc === Cc.Gt || cc === Cc.Le) && q.a.imm > 0n)
    return unless(cc === Cc.Le, p.bin(Op.And, p.cmpK(Cc.Ge, x, 0n), isAbove(x)));
  if (q !== y && (cc === Cc.Lt || cc === Cc.Ge) && (q.a.imm > 0n || q.a.imm === leastOf(Ty.I64)))
    return unless(cc === Cc.Ge, p.bin(Op.And, p.cmpK(Cc.Lt, x, 0n), isAbove(p.un(Op.Neg, Ty.I64, x))));
  return null;
}

export function foldCompare(p: Pass, i: Ins): Ins {
  if (!i.a.isInt) return floats(p, i);
  if (!i.b.isConst && (i.a.isConst || i.a.id > i.b.id)) {
    [i.a, i.b] = [i.b, i.a];
    i.x = SWAPPED[i.x];
  }
  const [a, b, cc] = [i.a, i.b, i.x];
  if (a === b) return p.fn.int(cc === Cc.Eq || cc === Cc.Ge || cc === Cc.Le || cc === Cc.Ae || cc === Cc.Be ? 1 : 0);
  const [ka, kb] = [p.known(a), p.known(b)];
  let answer = compared(cc, ka, kb);
  if (answer < 0 && a.facts !== null) answer = related(cc, a, b, p.block, null);
  if (answer < 0 && !b.isConst && cc > Cc.Ne) answer = byDistance(p, cc, a, b);
  if (answer >= 0) return p.fn.int(answer);
  if (a.op === Op.Lookup && b.isConst && a.args[0].isConst) return byPlace(p, i);
  if (cc <= Cc.Ne && b === a.c && isLimited(a)) return cc === Cc.Ne ? a.a : p.opposite(a.a);
  if (cc <= Cc.Ne && b.isConst && isLimited(a) && unsigned(a.ty, b.imm) < unsigned(a.ty, a.c.imm)) return become(p, i, cc, a.b, b);
  if (a.op === Op.Zext && (b.op === Op.Zext || ((b.isConst || b.op === Op.Hole) && kb.highU <= 0xffffffffn)))
    return become(p, i, cc >= Cc.Lt && cc <= Cc.Gt ? cc + 4 : cc, a.a, p.un(Op.Trunc, Ty.I32, b));
  if (a.op === Op.Hole && b.op === Op.Zext && ka.highU <= 0xffffffffn)
    return become(p, i, cc >= Cc.Lt && cc <= Cc.Gt ? cc + 4 : cc, p.un(Op.Trunc, Ty.I32, a), b.a);
  const isSigned = (v: Ins): boolean => v.op === Op.Sext || (v.isConst && fits32(v.imm)) || (v.op === Op.Zext && p.known(v.a).low >= 0n);
  if (a.ty === Ty.I64 && isSigned(a) && isSigned(b)) return become(p, i, cc, a.a, p.un(Op.Trunc, Ty.I32, b));
  if (a.op === Op.Select && b.isConst && (a.b.isConst || a.c.isConst)) {
    const [yes, no] = [compared(cc, p.known(a.b), kb), compared(cc, p.known(a.c), kb)];
    if (yes >= 0 && no >= 0) return yes === no ? p.fn.int(yes) : yes === 1 ? p.cmpK(Cc.Ne, a.a, 0n) : p.opposite(a.a);
  }
  if (cc <= Cc.Ne) return equality(p, i);
  if (b.isConst) return order(p, i);
  const isNext = (v: Ins): boolean => v.a.op === Op.Phi && v.a.args.includes(v);
  if (cc < Cc.B && a.op === Op.Add && b.op === Op.Add && (a.fl & b.fl & Fl.Fits) !== 0 && a.b === b.b && !isNext(a) && !isNext(b))
    return become(p, i, cc, a.a, b.a);
  if (cc < Cc.B && a.op === Op.Add && a.b.is(1n) && (a.fl & Fl.Fits) !== 0 && a.uses === 1 && (cc === Cc.Le || cc === Cc.Gt))
    return become(p, i, cc - 2, a.a, b);
  for (const [x, y, how] of [
    [a, b, cc],
    [b, a, SWAPPED[cc]],
  ] as [Ins, Ins, Cc][]) {
    const product = byProduct(p, how, x, y);
    if (product !== null) return product;
    if (how < Cc.B && x.op === Op.Add && x.a === y && (x.fl & Fl.Fits) !== 0) return becomeK(p, i, how, x.b, 0n);
    if (how >= Cc.B && x.op === Op.Add && x.a === y && x.b.isConst && sumFitsU(x.ty, p.known(y), p.known(x.b)))
      return becomeK(p, i, how, x.b, 0n);
  }
  return i;
}

export function foldOverflows(p: Pass, i: Ins): Ins {
  if (i.x !== Op.Sub && !i.b.isConst && (i.a.isConst || i.a.id > i.b.id)) [i.a, i.b] = [i.b, i.a];
  const [a, b, ty] = [i.a, i.b, i.a.ty];
  const [ka, kb] = [p.known(a), p.known(b)];
  if (i.x === Op.Add ? sumFits(ty, ka, kb) : i.x === Op.Sub ? differenceFits(ty, ka, kb) : productFits(ty, ka, kb)) return p.fn.int(0);
  if (i.x !== Op.Sub || !b.isConst || b.imm === leastOf(ty)) return i;
  p.change(i, Op.Overflows, a, p.fn.const(ty, -b.imm));
  i.x = Op.Add;
  return i;
}
