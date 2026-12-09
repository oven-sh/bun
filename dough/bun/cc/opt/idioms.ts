// What takes several steps in C, and fewer or narrower ones in lanes.
import { i64, int } from "dough";
import { Block, Cc, Fl, Ins, Op, Ty } from "./ir.ts";
import { knownOf } from "./known.ts";
import { lanesFor, widthOf } from "./rows.ts";

export const enum Kind {
  Least,
  Most,
  /** `a`, but no less than `b` and no more than `c`. */
  Between,
  Magnitude,
  Distance,
  // What does not fit becomes the least or the greatest number.
  LimitedSum,
  LimitedDifference,
  /** From lanes of `by` bits. */
  Packed,
  /** From a sum or a difference of `a` and `b` in 16 bits, which `c` is. */
  PackedTwice,
  Average,
  AverageDown,
  /** The upper half of the product, moved down `by` bits. */
  High,
  /** The product, moved down `by` bits, which are fewer than half. */
  Middle,
  /** (a * b + 16384) >> 15 */
  Rounded,
}

export class Idiom {
  c: Ins;
  by = 0;
  /** What comes out. */
  hasSign: boolean;

  constructor(
    readonly kind: Kind,
    readonly bits: int,
    readonly isSigned: boolean,
    readonly a: Ins,
    readonly b: Ins,
  ) {
    this.c = a;
    this.hasSign = isSigned && kind !== Kind.Magnitude && kind !== Kind.Distance;
  }
}

type Arrival = (v: Ins) => int;
const fit = (a: Ins, b: Ins, at: Block, isSigned: boolean): int => Math.max(lanesFor(a, at, isSigned), lanesFor(b, at, isSigned));

const limitIn = (i: Ins): Ins => (i.b.isConst ? i.b : i.c);
const otherIn = (i: Ins): Ins => (i.b.isConst ? i.c : i.b);

/** What `Select` makes of two values that it compares: 1 the least, 2 the greatest, plus 4 without a sign. */
export function extremeOf(i: Ins): int {
  const c = i.a;
  if (i.op !== Op.Select || c.op !== Op.Cmp || c.x <= Cc.Ne || !i.isInt || !((c.a === i.b && c.b === i.c) || (c.a === i.c && c.b === i.b)))
    return 0;
  const isBelow = c.x === Cc.Lt || c.x === Cc.Le || c.x === Cc.B || c.x === Cc.Be;
  return (isBelow === (c.a === i.b) ? 1 : 2) | (c.x >= Cc.B ? 4 : 0);
}

/** In lanes that hold both, and in which they can be compared as `withSign` says. */
export function extremeIn(kind: Kind, withSign: boolean, a: Ins, b: Ins, at: Block, least: int): Idiom {
  const [signed, plain] = [Math.max(fit(a, b, at, true), least), Math.max(fit(a, b, at, false), least)];
  const it = new Idiom(kind, Math.min(signed, plain), withSign && signed <= plain, a, b);
  it.hasSign = signed < plain && kind !== Kind.Distance;
  return it;
}

/** The value that a choice replaces by a constant where it is beyond that. `isUpper`: on which side. */
function limited(i: Ins, isUpper: boolean): Ins | null {
  const c = i.a;
  if (i.op !== Op.Select || c.op !== Op.Cmp || !c.b.isConst || i.b.isConst === i.c.isConst) return null;
  const [limit, cc] = [limitIn(i).imm, i.b.isConst ? c.x : c.x ^ 1];
  const isPlain = knownOf(c.a, i.block).low >= 0n && c.b.imm >= 0n;
  const signed = cc >= Cc.B && cc <= Cc.A && isPlain ? cc - 4 : cc;
  // The first value that is replaced.
  const first = signed === Cc.Gt ? c.b.imm + 1n : signed === Cc.Lt ? c.b.imm - 1n : c.b.imm;
  if (isUpper ? signed !== Cc.Gt && signed !== Cc.Ge : signed !== Cc.Lt && signed !== Cc.Le) return null;
  return first === limit || first === limit + (isUpper ? 1n : -1n) ? c.a : null;
}

/** `x` comes from lanes that are wider. */
function packed(x: Ins, bits: int, isSigned: boolean, at: Block, arrives: Arrival): Idiom | null {
  const isSum = (x.op === Op.Add || x.op === Op.Sub) && ((x.fl & Fl.Fits) !== 0 || fit(x.a, x.b, at, true) < widthOf(x));
  const least = isSum ? Math.max(arrives(x.a), arrives(x.b)) : 64;
  if (least <= bits && fit(x.a, x.b, at, isSigned) <= bits)
    return new Idiom(x.op === Op.Add ? Kind.LimitedSum : Kind.LimitedDifference, bits, isSigned, x.a, x.b);
  const isTwice = bits === 8 && least <= 16 && fit(x.a, x.b, at, true) <= 16;
  const it = isTwice ? new Idiom(Kind.PackedTwice, bits, isSigned, x.a, x.b) : new Idiom(Kind.Packed, bits, isSigned, x, x);
  it.c = x;
  it.by = Math.max(lanesFor(x, at, true), arrives(x), bits * 2);
  return it.by <= 32 ? it : null;
}

/** x & ~255 ? -x >> 31 & 255 : x, and (x + 32768) & ~65535 ? x >> 31 ^ 32767 : x */
function clipped(i: Ins, arrives: Arrival): Idiom | null {
  const [c, x, limit] = [i.a, i.c, i.b];
  if (c.op !== Op.Cmp || c.x !== Cc.A || i.ty !== Ty.I32 || limit.n !== 2 || limit.a.op !== Op.Sar || !limit.a.b.is(31n)) return null;
  const sign = limit.a.a;
  for (const bits of [8, 16]) {
    const most = (i64(1) << i64(bits)) - 1n;
    if (!c.b.is(most)) continue;
    const isPlain = c.a === x && limit.op === Op.And && limit.b.is(most) && sign.op === Op.Neg && sign.a === x;
    if (isPlain && knownOf(x, i.block).low > -0x80000000n) return packed(x, bits, false, i.block, arrives);
    const isMoved = c.a.op === Op.Add && c.a.a === x && c.a.b.is((most + 1n) >> 1n) && limit.op === Op.Xor && limit.b.is(most >> 1n);
    if (isMoved && (sign === x || (x.op === Op.Sar && x.a === sign))) return packed(x, bits, true, i.block, arrives);
  }
  return null;
}

function clamped(i: Ins, arrives: Arrival): Idiom | null {
  const [isUpper, at] = [limited(i, true) !== null, i.block];
  let x = limited(i, isUpper);
  if (x === null || Math.abs(Number(limitIn(i).imm)) > 0x7fffffff) return null;
  const inner = otherIn(i);
  const within = inner === x && x.uses > 2 ? null : limited(inner, !isUpper);
  const isBoth = within !== null && otherIn(inner) === within && (within === x || inner === x);
  if (!isBoth && inner !== x) return null;
  if (isBoth) x = within!;
  const k = knownOf(x, at);
  const low = !isUpper ? limitIn(i).imm : isBoth ? limitIn(inner).imm : k.low;
  const high = isUpper ? limitIn(i).imm : isBoth ? limitIn(inner).imm : k.high;
  if (low > high) return null;
  for (const bits of [8, 16]) {
    for (const isSigned of [false, true]) {
      const most = (i64(1) << i64(isSigned ? bits - 1 : bits)) - 1n;
      const least: i64 = isSigned ? ~most : 0n;
      if ((low !== least && (isBoth || !isUpper || low < least)) || (high !== most && (isBoth || isUpper || high > most))) continue;
      const it = packed(x, bits, isSigned, at, arrives);
      if (it !== null) return it;
    }
  }
  if (!isBoth) return extremeIn(isUpper ? Kind.Least : Kind.Most, true, x, limitIn(i), at, arrives(x));
  const [lower, upper] = isUpper ? [limitIn(inner), limitIn(i)] : [limitIn(i), limitIn(inner)];
  const it = new Idiom(Kind.Between, Math.max(fit(x, lower, at, true), lanesFor(upper, at, true), arrives(x)), true, x, lower);
  it.c = upper;
  return it;
}

function chosen(i: Ins, arrives: Arrival): Idiom | null {
  const [c, at, found] = [i.a, i.block, clamped(i, arrives) ?? clipped(i, arrives)];
  if (found !== null) return found;
  const extreme = extremeOf(i);
  if (extreme !== 0)
    return extremeIn((extreme & 1) !== 0 ? Kind.Least : Kind.Most, extreme < 4, i.b, i.c, at, Math.max(arrives(i.b), arrives(i.c)));
  if (c.op !== Op.Cmp || c.x <= Cc.Ne) return null;
  const isBelow = c.x === Cc.Lt || c.x === Cc.Le || c.x === Cc.B || c.x === Cc.Be;
  const [below, above] = isBelow ? [i.b, i.c] : [i.c, i.b];
  const least = Math.max(arrives(c.a), arrives(c.b), 8);
  const [plain, signed] = [Math.max(fit(c.a, c.b, at, false), least), Math.max(fit(c.a, c.b, at, true), least)];
  const isDifference = (v: Ins, a: Ins, b: Ins): boolean => v.op === Op.Sub && v.a === a && v.b === b;
  const isOpposite = below.op === Op.Neg && below.a === above;
  if (isOpposite && above === c.a && c.b.is(0n) && c.x < Cc.B) {
    if (above.op !== Op.Sub || fit(above.a, above.b, at, true) >= widthOf(above))
      return signed <= 32 ? new Idiom(Kind.Magnitude, signed, true, above, above) : null;
    return extremeIn(Kind.Distance, true, above.a, above.b, at, Math.max(arrives(above.a), arrives(above.b)));
  }
  if (isDifference(above, c.a, c.b) && (isOpposite || isDifference(below, c.b, c.a)) && Math.min(plain, signed) <= 32)
    return extremeIn(Kind.Distance, c.x < Cc.B, c.a, c.b, at, least);
  if (plain > 16) return null;
  if (isDifference(above, c.a, c.b) && below.is(0n)) return new Idiom(Kind.LimitedDifference, plain, false, c.a, c.b);
  return isDifference(below, c.b, c.a) && above.is(0n) ? new Idiom(Kind.LimitedDifference, plain, false, c.b, c.a) : null;
}

function halved(i: Ins, arrives: Arrival): Idiom | null {
  let [a, b, rounds] = [i.a.a, i.a.b, false];
  if (b.is(1n) && a.op === Op.Add) [a, b, rounds] = [a.a, a.b, true];
  else if (a.op === Op.Add && a.b.is(1n)) [a, rounds] = [a.a, true];
  else if (b.op === Op.Add && b.b.is(1n)) [b, rounds] = [b.a, true];
  const least = Math.max(arrives(a), arrives(b), 8);
  const [plain, signed] = [Math.max(fit(a, b, i.block, false), least), Math.max(fit(a, b, i.block, true), least)];
  if (rounds) return plain <= 16 ? new Idiom(Kind.Average, plain, false, a, b) : null;
  if (plain < widthOf(i) && lanesFor(i.a, i.block, false) > plain) return new Idiom(Kind.AverageDown, plain, false, a, b);
  return i.op === Op.Sar && signed < widthOf(i) && lanesFor(i.a, i.block, true) > signed
    ? new Idiom(Kind.AverageDown, signed, true, a, b)
    : null;
}

function movedDown(i: Ins, needed: int, arrives: Arrival): Idiom | null {
  const [v, by, at] = [i.a, int(i.b.imm & 63n), i.block];
  if (by === 1 && v.op === Op.Add) return halved(i, arrives);
  const isRounded = by === 15 && needed <= 16 && v.op === Op.Add && v.b.is(16384n) && v.a.op === Op.Mul;
  if (isRounded && fit(v.a.a, v.a.b, at, true) <= 16) return new Idiom(Kind.Rounded, 16, true, v.a.a, v.a.b);
  if (v.op !== Op.Mul) return null;
  const isPlain = knownOf(v, at).low >= 0n;
  for (const bits of [16, 32]) {
    if (by >= bits * 2 || bits * 2 > widthOf(v) || Math.max(arrives(v.a), arrives(v.b)) > bits) continue;
    const isSigned = fit(v.a, v.b, at, false) > bits;
    if (by < bits) {
      if (bits > 16 || needed > 16 || by === 0 || lanesFor(v, at, isSigned) <= 16 || fit(v.a, v.b, at, isSigned) > 16) continue;
      const it = new Idiom(Kind.Middle, bits, isSigned, v.a, v.b);
      it.by = by;
      return it;
    }
    if (isSigned ? fit(v.a, v.b, at, true) > bits || (i.op === Op.Shr && !isPlain) : i.op === Op.Sar && !isPlain) continue;
    const it = new Idiom(Kind.High, bits, isSigned, v.a, v.b);
    it.by = by - bits;
    return it;
  }
  return null;
}

/** `needed`: how many of its bits are. */
export function idiomOf(i: Ins, needed: int, arrives: Arrival): Idiom | null {
  if (i.op === Op.Select) return chosen(i, arrives);
  return (i.op === Op.Shr || i.op === Op.Sar) && i.b.isConst && arrives(i.a) > 0 ? movedDown(i, needed, arrives) : null;
}
