// What is known of an integer: between which numbers it lies, with and without a sign, and some of its bits.
import { clz64, ctz64, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { knownOfHole } from "./holes.ts";
import { Block, Cc, Fl, Ins, narrowed, Op, sizeOf, Ty } from "./ir.ts";
import { lanesIn, Shape, SHIFT_OF_LANE } from "./lanes.ts";

const ALL: u64 = 0xffffffffffffffffn;
export const maskOf = (ty: Ty): u64 => (ty === Ty.I64 ? ALL : 0xffffffffn);
export const mostOf = (ty: Ty): i64 => (ty === Ty.I64 ? 0x7fffffffffffffffn : 0x7fffffffn);
export const leastOf = (ty: Ty): i64 => (ty === Ty.I64 ? -0x8000000000000000n : -0x80000000n);
export const bitsIn = (ty: Ty): i32 => (ty === Ty.I64 ? 64 : 32);
export const unsigned = (ty: Ty, v: i64): u64 => wrapU64(v) & maskOf(ty);
export const signed = (ty: Ty, v: u64): i64 => narrowed(ty, wrapI64(v));
export const lowBits = (n: int): u64 => (n >= 64 ? ALL : (1n << u64(n)) - 1n);
const min = (a: i64, b: i64): i64 => (a < b ? a : b);
const max = (a: i64, b: i64): i64 => (a > b ? a : b);
const minU = (a: u64, b: u64): u64 => (a < b ? a : b);
const maxU = (a: u64, b: u64): u64 => (a > b ? a : b);

export class Known {
  constructor(
    readonly low: i64,
    readonly high: i64,
    readonly lowU: u64,
    readonly highU: u64,
    readonly zeros: u64,
    readonly ones: u64,
  ) {}

  get isOne(): boolean {
    return this.low === this.high;
  }

  /** How many of the lowest bits are zero. */
  get alignment(): int {
    return this.zeros === ALL ? 64 : ctz64(wrapU64(~this.zeros));
  }

  has(ty: Ty, v: i64): boolean {
    const u = unsigned(ty, v);
    return this.low <= v && v <= this.high && this.lowU <= u && u <= this.highU && (u & this.zeros) === 0n && (u & this.ones) === this.ones;
  }
}

const ANY_32 = new Known(-0x80000000n, 0x7fffffffn, 0n, 0xffffffffn, 0n, 0n);
const ANY_64 = new Known(-0x8000000000000000n, 0x7fffffffffffffffn, 0n, ALL, 0n, 0n);
const BOOL = new Known(0n, 1n, 0n, 1n, 0xfffffffen, 0n);
export const anyOf = (ty: Ty): Known => (ty === Ty.I64 ? ANY_64 : ANY_32);

/** Each part tells something about the others. */
export function known(ty: Ty, low: i64, high: i64, lowU: u64, highU: u64, zeros: u64, ones: u64): Known {
  const [mask, most] = [maskOf(ty), u64(mostOf(ty))];
  lowU = maxU(lowU, ones);
  highU = minU(highU, mask ^ zeros);
  if (low >= 0n || high < 0n) {
    lowU = maxU(lowU, unsigned(ty, low));
    highU = minU(highU, unsigned(ty, high));
  }
  if ((zeros & 1n) !== 0n) {
    const multiples = ALL ^ lowBits(zeros === ALL ? 64 : ctz64(ALL ^ zeros));
    highU &= multiples;
    high &= wrapI64(multiples);
    if (low < 0n) low = wrapI64(-(wrapI64(-low) & wrapI64(multiples)));
  }
  if (highU <= most || lowU > most) {
    low = max(low, signed(ty, lowU));
    high = min(high, signed(ty, highU));
  } else {
    low = max(low, signed(ty, ones | (most + 1n)));
    high = min(high, i64((mask ^ zeros) & most));
  }
  if (lowU <= highU) {
    const same = mask ^ (lowBits(64 - clz64(lowU ^ highU)) & mask);
    zeros |= same & (mask ^ lowU);
    ones |= same & lowU;
  }
  if (zeros === 0n && ones === 0n && low === leastOf(ty) && high === mostOf(ty) && lowU === 0n && highU === mask) return anyOf(ty);
  return new Known(low, high, lowU, highU, zeros, ones);
}

export const between = (ty: Ty, low: i64, high: i64): Known => known(ty, low, high, 0n, maskOf(ty), 0n, 0n);
export const betweenU = (ty: Ty, low: u64, high: u64): Known => known(ty, leastOf(ty), mostOf(ty), low, high, 0n, 0n);
export const withBits = (ty: Ty, zeros: u64, ones: u64): Known => known(ty, leastOf(ty), mostOf(ty), 0n, maskOf(ty), zeros, ones);

export function both(ty: Ty, a: Known, b: Known): Known {
  if (a === anyOf(ty)) return b;
  return known(
    ty,
    max(a.low, b.low),
    min(a.high, b.high),
    maxU(a.lowU, b.lowU),
    minU(a.highU, b.highU),
    a.zeros | b.zeros,
    a.ones | b.ones,
  );
}

export function either(ty: Ty, a: Known, b: Known): Known {
  if (a === b || a === anyOf(ty)) return a;
  return known(
    ty,
    min(a.low, b.low),
    max(a.high, b.high),
    minU(a.lowU, b.lowU),
    maxU(a.highU, b.highU),
    a.zeros & b.zeros,
    a.ones & b.ones,
  );
}

/** What holds where a block dominates, or on the way from `block` to `before`. */
export class Fact {
  constructor(
    readonly block: Block,
    readonly before: Block | null,
    /** With all that is known ahead of it. Or else how it compares with `other`. */
    readonly known: Known | null,
    readonly cc: Cc,
    readonly other: Ins,
    readonly next: Fact | null,
  ) {}

  holdsAt(at: Block, before: Block | null): boolean {
    return this.before === null ? this.block.dominates(at) : this.block === at && this.before === before;
  }
}
export const MOST_FACTS = 48;

/** Without a sign. What a loop passes on or replaces is no higher than what it is replaced by. */
export function highestOf(v: Ins, seen: Ins[] = []): u64 {
  const most = knownOf(v, v.block).highU;
  if (most <= 0xffffn || (v.op !== Op.Select && v.op !== Op.Phi) || seen.length === 64) return most;
  if (seen.includes(v)) return 0n;
  seen.push(v);
  let all: u64 = 0n;
  for (const it of v.op === Op.Phi ? v.args.slice() : [v.b, v.c]) {
    const high = highestOf(it, seen);
    if (high > all) all = high;
  }
  return all;
}

export function knownOf(v: Ins, at: Block, before: Block | null = null): Known {
  let left = MOST_FACTS;
  for (let f = v.facts; f !== null && left-- > 0; f = f.next) {
    const it = f.known;
    if (it !== null && f.holdsAt(at, before)) return it;
  }
  const it = v.known;
  if (it !== null) return it;
  if ((v.op === Op.Load || v.op === Op.Ext || v.op === Op.Bswap) && v.x < Ty.I32) return OF_MEMORY[v.x];
  if (v.op !== Op.Const) return v.op === Op.Cmp ? BOOL : anyOf(v.ty);
  const u = unsigned(v.ty, v.imm);
  return (v.known = new Known(v.imm, v.imm, u, u, maskOf(v.ty) ^ u, u));
}

export function ofMemory(mt: Ty): Known {
  if (mt === Ty.U8 || mt === Ty.U16) return betweenU(Ty.I32, 0n, mt === Ty.U8 ? 255n : 65535n);
  return mt === Ty.I8 ? between(Ty.I32, -128n, 127n) : between(Ty.I32, -32768n, 32767n);
}
const OF_MEMORY = [ofMemory(Ty.I8), ofMemory(Ty.U8), ofMemory(Ty.I16), ofMemory(Ty.U16)];

/** -1 or 1 if the sum lies outside of the type. */
function sideOfSum(ty: Ty, a: i64, b: i64): int {
  if (ty === Ty.I32) return a + b < leastOf(ty) ? -1 : a + b > mostOf(ty) ? 1 : 0;
  const sum = wrapI64(a + b);
  return ((a ^ sum) & (b ^ sum)) >= 0n ? 0 : a < 0n ? -1 : 1;
}

export const sumFits = (ty: Ty, a: Known, b: Known): boolean => sideOfSum(ty, a.low, b.low) === 0 && sideOfSum(ty, a.high, b.high) === 0;
export const differenceFits = (ty: Ty, a: Known, b: Known): boolean =>
  b.low !== leastOf(ty) && sideOfSum(ty, a.low, -b.high) === 0 && sideOfSum(ty, a.high, -b.low) === 0;
export const sumFitsU = (ty: Ty, a: Known, b: Known): boolean => a.highU <= maskOf(ty) - b.highU;
const widthOf = (k: Known): int => 64 - clz64(wrapU64(k.low ^ (k.low >> 63n)) | wrapU64(k.high ^ (k.high >> 63n)));
export const productFits = (ty: Ty, a: Known, b: Known): boolean =>
  widthOf(a) + widthOf(b) < bitsIn(ty) - 1 || (ty === Ty.I32 && corners(a, b).every(it => it === narrowed(ty, it)));
const corners = (a: Known, b: Known): i64[] => [
  wrapI64(a.low * b.low),
  wrapI64(a.low * b.high),
  wrapI64(a.high * b.low),
  wrapI64(a.high * b.high),
];

export function sum(ty: Ty, a: Known, b: Known, fits: boolean): Known {
  const mask = maskOf(ty);
  const [below, above] = [sideOfSum(ty, a.low, b.low), sideOfSum(ty, a.high, b.high)];
  const low = below === above || (fits && below === 0) ? narrowed(ty, wrapI64(a.low + b.low)) : leastOf(ty);
  const high = below === above || (fits && above === 0) ? narrowed(ty, wrapI64(a.high + b.high)) : mostOf(ty);
  const wrapsAlike = a.lowU > mask - b.lowU === a.highU > mask - b.highU;
  const [most, least] = [wrapU64((mask ^ a.zeros) + (mask ^ b.zeros)), wrapU64(a.ones + b.ones)];
  const sure = (a.zeros | a.ones) & (b.zeros | b.ones) & (wrapU64(~(most ^ a.zeros ^ b.zeros)) | (least ^ a.ones ^ b.ones)) & mask;
  return known(
    ty,
    low,
    high,
    wrapsAlike ? wrapU64(a.lowU + b.lowU) & mask : 0n,
    wrapsAlike ? wrapU64(a.highU + b.highU) & mask : mask,
    sure & wrapU64(~most),
    sure & least,
  );
}

export function inverted(ty: Ty, a: Known): Known {
  return new Known(~a.high, ~a.low, maskOf(ty) ^ a.highU, maskOf(ty) ^ a.lowU, a.ones, a.zeros);
}

function difference(ty: Ty, a: Known, b: Known, fits: boolean): Known {
  const mask = maskOf(ty);
  const isPlain = b.low !== leastOf(ty);
  const [below, above] = [isPlain ? sideOfSum(ty, a.low, -b.high) : -1, isPlain ? sideOfSum(ty, a.high, -b.low) : 1];
  const low = below === above || (fits && below === 0) ? narrowed(ty, wrapI64(a.low - b.high)) : leastOf(ty);
  const high = below === above || (fits && above === 0) ? narrowed(ty, wrapI64(a.high - b.low)) : mostOf(ty);
  const wrapsAlike = a.lowU < b.highU === a.highU < b.lowU;
  const zeros = lowBits(Math.min(a.alignment, b.alignment)) & mask;
  return known(
    ty,
    low,
    high,
    wrapsAlike ? wrapU64(a.lowU - b.highU) & mask : 0n,
    wrapsAlike ? wrapU64(a.highU - b.lowU) & mask : mask,
    zeros,
    0n,
  );
}

function product(ty: Ty, a: Known, b: Known, fits: boolean): Known {
  const zeros = lowBits(a.alignment + b.alignment) & maskOf(ty);
  if (productFits(ty, a, b)) {
    const all = corners(a, b);
    return known(
      ty,
      min(min(all[0], all[1]), min(all[2], all[3])),
      max(max(all[0], all[1]), max(all[2], all[3])),
      0n,
      maskOf(ty),
      zeros,
      0n,
    );
  }
  const low: i64 = fits && a.low >= 0n && b.low >= 0n ? 0n : leastOf(ty);
  if (clz64(a.highU) + clz64(b.highU) >= 128 - bitsIn(ty)) return known(ty, low, mostOf(ty), a.lowU * b.lowU, a.highU * b.highU, zeros, 0n);
  return known(ty, low, mostOf(ty), 0n, maskOf(ty), zeros, 0n);
}

function shifted(i: Ins, a: Known, b: Known): Known {
  const [ty, mask] = [i.ty, maskOf(i.ty)];
  if (b.highU >= u64(bitsIn(ty)) && !b.isOne)
    return i.op === Op.Shl
      ? withBits(ty, lowBits(a.alignment) & mask, 0n)
      : i.op === Op.Shr
        ? betweenU(ty, 0n, a.highU >> (b.ones & u64(bitsIn(ty) - 1)))
        : between(ty, min(a.low, 0n), max(a.high, -1n));
  const [least, most] = [b.lowU & u64(bitsIn(ty) - 1), b.highU & u64(bitsIn(ty) - 1)];
  if (i.op === Op.Shr) {
    const [zeros, ones]: [u64, u64] = b.isOne ? [(a.zeros >> least) | (mask ^ (mask >> least)), a.ones >> least] : [0n, 0n];
    return known(ty, leastOf(ty), mostOf(ty), a.lowU >> most, a.highU >> least, zeros, ones);
  }
  if (i.op === Op.Sar) {
    const [zeros, ones]: [u64, u64] = b.isOne
      ? [unsigned(ty, signed(ty, a.zeros) >> i64(least)), unsigned(ty, signed(ty, a.ones) >> i64(least))]
      : [0n, 0n];
    return known(ty, a.low >> i64(a.low < 0n ? least : most), a.high >> i64(a.high < 0n ? most : least), 0n, mask, zeros, ones);
  }
  const zeros = b.isOne ? (wrapU64(a.zeros << least) | lowBits(int(least))) & mask : lowBits(a.alignment + int(least)) & mask;
  const ones: u64 = b.isOne ? wrapU64(a.ones << least) & mask : 0n;
  const low: i64 = (i.fl & Fl.Fits) !== 0 && a.low >= 0n ? 0n : leastOf(ty);
  if (a.highU <= mask >> most) return known(ty, low, mostOf(ty), a.lowU << least, a.highU << most, zeros, ones);
  if (widthOf(a) + int(most) >= bitsIn(ty)) return known(ty, low, mostOf(ty), 0n, mask, zeros, ones);
  return known(ty, a.low << i64(a.low < 0n ? most : least), a.high << i64(a.high < 0n ? least : most), 0n, mask, zeros, ones);
}

function binary(i: Ins, a: Known, b: Known): Known {
  const [ty, mask] = [i.ty, maskOf(i.ty)];
  switch (i.op) {
    case Op.Add:
      return sum(ty, a, b, (i.fl & Fl.Fits) !== 0);
    case Op.Sub:
      return difference(ty, a, b, (i.fl & Fl.Fits) !== 0);
    case Op.Mul:
      return product(ty, a, b, (i.fl & Fl.Fits) !== 0);
    case Op.And:
      return known(ty, leastOf(ty), mostOf(ty), 0n, minU(a.highU, b.highU), a.zeros | b.zeros, a.ones & b.ones);
    case Op.Or:
      return known(ty, leastOf(ty), mostOf(ty), maxU(a.lowU, b.lowU), mask, a.zeros & b.zeros, a.ones | b.ones);
    case Op.Xor:
      return withBits(ty, (a.zeros & b.zeros) | (a.ones & b.ones), (a.zeros & b.ones) | (a.ones & b.zeros));
    case Op.Shl:
    case Op.Shr:
    case Op.Sar:
      return shifted(i, a, b);
    case Op.UDiv:
      return betweenU(ty, b.highU === 0n ? 0n : a.lowU / b.highU, a.highU / maxU(b.lowU, 1n));
    case Op.UMod:
      return betweenU(ty, 0n, minU(a.highU, maxU(b.highU, 1n) - 1n));
    case Op.Div:
      if (b.low <= 0n) return anyOf(ty);
      return between(ty, a.low / (a.low < 0n ? b.low : max(b.high, 1n)), a.high / (a.high < 0n ? max(b.high, 1n) : b.low));
    case Op.Mod: {
      const most = b.low === leastOf(ty) ? mostOf(ty) : max(max(-b.low, b.high), 1n) - 1n;
      return between(ty, a.low >= 0n ? 0n : max(a.low, -most), a.high <= 0n ? 0n : min(a.high, most));
    }
    case Op.UMulHi:
      return withBits(ty, mask ^ lowBits(Math.max(64 - clz64(a.highU) - clz64(b.highU), 0)), 0n);
  }
  return anyOf(ty);
}

export function truncated(a: Known): Known {
  const [fits, fitsU] = [a.low >= -0x80000000n && a.high <= 0x7fffffffn, a.lowU >> 32n === a.highU >> 32n];
  const mask: u64 = 0xffffffffn;
  return known(
    Ty.I32,
    fits ? a.low : -0x80000000n,
    fits ? a.high : 0x7fffffffn,
    fitsU ? a.lowU & mask : 0n,
    fitsU ? a.highU & mask : mask,
    a.zeros & mask,
    a.ones & mask,
  );
}
export const extended = (a: Known): Known =>
  known(Ty.I64, a.low, a.high, 0n, ALL, unsigned(Ty.I64, signed(Ty.I32, a.zeros)), unsigned(Ty.I64, signed(Ty.I32, a.ones)));
export const extendedU = (a: Known): Known => known(Ty.I64, 0n, 0xffffffffn, a.lowU, a.highU, a.zeros | 0xffffffff00000000n, a.ones);

/** Of an integer that is computed in this block. */
function unary(i: Ins, a: Known): Known {
  switch (i.op) {
    case Op.Cmp:
    case Op.Overflows:
      return BOOL;
    case Op.Load:
      return (i.fl & Fl.Bool) !== 0 ? BOOL : i.x < Ty.I32 ? OF_MEMORY[i.x] : anyOf(i.ty);
    case Op.Ext: {
      const low = lowBits(i.x <= Ty.U8 ? 8 : 16);
      return both(Ty.I32, OF_MEMORY[i.x], withBits(Ty.I32, a.zeros & low, a.ones & low));
    }
    case Op.Sext:
      return extended(a);
    case Op.Zext:
      return extendedU(a);
    case Op.Trunc:
      if ((i.fl & Fl.Fits) === 0 || a.low > 0x7fffffffn || a.high < -0x80000000n) return truncated(a);
      return both(Ty.I32, truncated(a), between(Ty.I32, max(a.low, -0x80000000n), min(a.high, 0x7fffffffn)));
    case Op.Not:
      return inverted(i.ty, a);
    case Op.Neg: {
      return known(
        i.ty,
        a.low === leastOf(i.ty) ? a.low : -a.high,
        a.low === leastOf(i.ty) ? mostOf(i.ty) : -a.low,
        0n,
        maskOf(i.ty),
        lowBits(a.alignment) & maskOf(i.ty),
        0n,
      );
    }
    case Op.Clz:
      return between(Ty.I32, i64(clz64(a.highU | 1n) - 64 + bitsIn(i.a.ty)), i64(bitsIn(i.a.ty) - (a.has(i.a.ty, 0n) ? 0 : 1)));
    case Op.Ctz:
      return between(Ty.I32, 0n, i64(a.has(i.a.ty, 0n) ? bitsIn(i.a.ty) : 63 - clz64(a.highU | 1n)));
    case Op.Lookup: {
      if (!i.args[0].isConst) return anyOf(i.ty);
      const last = a.highU < u64(i.args.length) ? int(a.highU) : i.args.length - 1;
      let k = knownOf(i.args[last], i.block);
      for (let n = a.lowU < u64(last) ? int(a.lowU) : last; n < last; n++) k = either(i.ty, k, knownOf(i.args[n], i.block));
      return k;
    }
    case Op.Lanes:
      if ((i.y & Shape.Native) !== 0) return anyOf(i.ty);
      if ((i.y & Shape.Overlaps) !== 0) return betweenU(i.ty, 0n, 1n);
      if ((i.y & Shape.Compares) !== 0) return betweenU(i.ty, 0n, lowBits(lanesIn(i.a.ty, (i.y >> SHIFT_OF_LANE) & 3)));
      if ((i.x & 0x3ff) === 0x150) return betweenU(i.ty, 0n, lowBits(sizeOf(i.a.ty) >> ((i.x & 0xc00) === 0 ? 2 : 3)));
      if ((i.x & 254) === 0x14) return OF_MEMORY[(i.x & 1) === 0 ? Ty.U8 : Ty.U16];
      return i.a.ty === Ty.V128 && (i.x & 255) !== 0x16 ? between(Ty.I32, 0n, 0xffffn) : anyOf(i.ty);
    case Op.IsKnown:
      return BOOL;
    case Op.Popcnt:
      return between(Ty.I32, 0n, i64(64 - clz64(a.highU)));
    case Op.CtzOrAll:
      return between(Ty.I32, 0n, i64(a.lowU === 0n ? bitsIn(i.a.ty) : 63 - clz64(a.highU)));
    case Op.ClzOrAll:
      return between(Ty.I32, 0n, i64(bitsIn(i.a.ty)));
    case Op.Bswap:
      return i.x === Ty.U16 ? OF_MEMORY[Ty.U16] : anyOf(i.ty);
  }
  return anyOf(i.ty);
}

/** `of`: what is known of an operand. */
export function inferWith(i: Ins, of: (v: Ins) => Known): Known {
  "use inline";
  if (i.op >= Op.Add && i.op <= Op.UMulHi) return binary(i, of(i.a), of(i.b));
  if (i.op === Op.Select) {
    const [c, yes, no] = [i.a, of(i.b), of(i.c)];
    if (c.op !== Op.Cmp || c.a.ty !== i.ty) return either(i.ty, yes, no);
    const [a, b] = [of(c.a), of(c.b)];
    return either(i.ty, chosenIf(c.x, c, a, b, i.b, yes), chosenIf(c.x ^ 1, c, a, b, i.c, no));
  }
  if (i.op === Op.Hole) return knownOfHole(i) ?? anyOf(i.ty);
  if (i.op === Op.Param && i.imm !== 0n) return betweenU(i.ty, 0n, wrapU64(i.imm));
  return unary(i, i.n === 1 && i.op !== Op.Load && i.a.isInt ? of(i.a) : ANY_32);
}

/** What is known of `v` where the operands of `c` compare as `cc` says. */
function chosenIf(cc: Cc, c: Ins, a: Known, b: Known, v: Ins, k: Known): Known {
  if (v === c.a) return given(v.ty, cc, a, b);
  if (v === c.b) return given(v.ty, SWAPPED[cc], b, a);
  const [isBelow, isAbove] = [cc === Cc.Lt || cc === Cc.Le, cc === Cc.Gt || cc === Cc.Ge];
  if (v.op === Op.Select && v.b.isConst && v.c === c.a) return either(v.ty, v.b.known ?? k, both(v.ty, k, given(v.ty, cc, a, b)));
  const isDifference = (d: Ins): boolean => d.op === Op.Sub && (d.fl & Fl.Fits) !== 0 && d.a === c.a && d.b === c.b;
  const isOpposite = v.op === Op.Neg && k.low > leastOf(v.ty) && (isDifference(v.a) || (v.a === c.a && c.b.is(0n)));
  if (isOpposite ? isBelow : isAbove && isDifference(v)) return both(v.ty, k, between(v.ty, 0n, mostOf(v.ty)));
  return k;
}

export const infer = (i: Ins, at: Block): Known => inferWith(i, v => knownOf(v, at));

export const SWAPPED: Cc[] = [Cc.Eq, Cc.Ne, Cc.Gt, Cc.Le, Cc.Ge, Cc.Lt, Cc.A, Cc.Be, Cc.Ae, Cc.B, Cc.Unord, Cc.Ord, Cc.Alike, Cc.Apart];

/** 1 if it holds, 0 if it does not, -1 if that is open. */
export function compared(cc: Cc, a: Known, b: Known): int {
  switch (cc) {
    case Cc.Eq:
      if (a.isOne && b.isOne) return a.low === b.low ? 1 : 0;
      return a.high < b.low || b.high < a.low || a.highU < b.lowU || b.highU < a.lowU || ((a.ones & b.zeros) | (a.zeros & b.ones)) !== 0n
        ? 0
        : -1;
    case Cc.Lt:
      return a.high < b.low ? 1 : a.low >= b.high ? 0 : -1;
    case Cc.Le:
      return a.high <= b.low ? 1 : a.low > b.high ? 0 : -1;
    case Cc.B:
      return a.highU < b.lowU ? 1 : a.lowU >= b.highU ? 0 : -1;
    case Cc.Be:
      return a.highU <= b.lowU ? 1 : a.lowU > b.highU ? 0 : -1;
  }
  const opposite = compared(cc ^ 1, a, b);
  return opposite < 0 ? -1 : 1 - opposite;
}

/** What a is, if it compares with b in this way. */
export function given(ty: Ty, cc: Cc, a: Known, b: Known): Known {
  let [low, high, lowU, highU] = [a.low, a.high, a.lowU, a.highU];
  switch (cc) {
    case Cc.Eq:
      return both(ty, a, b);
    case Cc.Ne:
      if (!b.isOne) return a;
      if (low === b.low && low < high) low++;
      else if (high === b.low && low < high) high--;
      if (lowU === b.lowU && lowU < highU) lowU++;
      else if (highU === b.lowU && lowU < highU) highU--;
      break;
    case Cc.Lt:
      high = min(high, max(b.high, leastOf(ty) + 1n) - 1n);
      break;
    case Cc.Le:
      high = min(high, b.high);
      break;
    case Cc.Gt:
      low = max(low, min(b.low, mostOf(ty) - 1n) + 1n);
      break;
    case Cc.Ge:
      low = max(low, b.low);
      break;
    case Cc.B:
      highU = minU(highU, maxU(b.highU, 1n) - 1n);
      break;
    case Cc.Be:
      highU = minU(highU, b.highU);
      break;
    case Cc.A:
      lowU = maxU(lowU, minU(b.lowU, maskOf(ty) - 1n) + 1n);
      break;
    case Cc.Ae:
      lowU = maxU(lowU, b.lowU);
  }
  if (low === a.low && high === a.high && lowU === a.lowU && highU === a.highU) return a;
  return known(ty, low, high, lowU, highU, a.zeros, a.ones);
}
