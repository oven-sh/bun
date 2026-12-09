// Arithmetic on integers.
import { clz64, ctz64, i64, int, mulHigh, u64, wrapI64, wrapU64 } from "dough";
import { Hole } from "./holes.ts";
import { foldHoles } from "./spools.ts";
import { Block, Cc, Fl, Ins, Loop, narrowed, Op, resolved, Ty, signed, inEachByte } from "./ir.ts";
import { bitsIn, differenceFits, leastOf, lowBits, maskOf, ofMemory, productFits, sumFits, unsigned } from "./known.ts";
import { P3A, Shape } from "./lanes.ts";
import { rejoined } from "./parts.ts";
import { Pass, Walk } from "./pass.ts";
import { Feature, isBeside } from "./world.ts";

export const isPowerOfTwo = (u: u64): boolean => u !== 0n && (u & (u - 1n)) === 0n;
export const commutes = (op: Op): boolean =>
  op === Op.Add || op === Op.Mul || (op >= Op.And && op <= Op.Xor) || op === Op.MulHi || op === Op.UMulHi;
const BOTH_FIT = (a: Ins, b: Ins): u16 => a.fl & b.fl & Fl.Fits;

export function computed(op: Op, ty: Ty, a: i64, b: i64): i64 {
  const [ua, ub, by] = [unsigned(ty, a), unsigned(ty, b), u64(int(b & 63n) & (bitsIn(ty) - 1))];
  switch (op) {
    case Op.Add:
      return wrapI64(a + b);
    case Op.Sub:
      return wrapI64(a - b);
    case Op.Mul:
      return wrapI64(a * b);
    case Op.Div:
      return a / b;
    case Op.Mod:
      return a % b;
    case Op.UDiv:
      return wrapI64(ua / ub);
    case Op.UMod:
      return wrapI64(ua % ub);
    case Op.And:
      return a & b;
    case Op.Or:
      return a | b;
    case Op.Xor:
      return a ^ b;
    case Op.Shl:
      return wrapI64(wrapU64(ua << by));
    case Op.Shr:
      return wrapI64(ua >> by);
    case Op.Sar:
      return a >> i64(by);
    case Op.Rol:
      return by === 0n ? a : signed(wrapU64(ua << by) | (ua >> (u64(bitsIn(ty)) - by)));
    case Op.Ror:
      return by === 0n ? a : wrapI64((ua >> by) | wrapU64(ua << (u64(bitsIn(ty)) - by)));
    case Op.UMulHi:
      return wrapI64(mulHigh(ua, ub));
  }
  return wrapI64(wrapI64(mulHigh(ua, ub)) - (a < 0n ? b : 0n) - (b < 0n ? a : 0n));
}

/** The collector has to find an address inside of what is still needed. */
function mayBeAddress(p: Pass, v: Ins): boolean {
  return v.ty === Ty.I64 && !v.floats && p.known(v).high >= 0x10000000000n;
}

function staysInLoop(loop: Loop, v: Ins, depth: int): boolean {
  if (v.floats || !loop.has(v.block)) return true;
  if (depth === 0 || v.op < Op.Add || v.op > Op.Trunc || v.mayTrap || v.n > 2) return false;
  return staysInLoop(loop, v.a, depth - 1) && (v.n === 1 || staysInLoop(loop, v.b, depth - 1));
}

/** In the last walk: the term of the sum that the loop does not change, though it changes the other. Or null. */
export function steadyTerm(p: Pass, sum: Ins): Ins | null {
  const loop = p.block.loop;
  if (p.walk !== Walk.Last || loop === null || sum.op !== Op.Add || sum.uses > 1 || sum.b.isConst) return null;
  const [one, other] = [staysInLoop(loop, sum.a, 4), staysInLoop(loop, sum.b, 4)];
  return one === other ? null : one ? sum.a : sum.b;
}

/** `cut`, one up or down where cutting off has gone the wrong way. */
export function roundedByHand(p: Pass, cut: Ins, isOff: Ins, goesUp: boolean): Ins | null {
  const c = isOff.op === Op.Zext ? isOff.a : isOff;
  if (cut.op !== Op.F2I || c.op !== Op.Cmp || c.x !== (goesUp ? Cc.Lt : Cc.Gt) || c.b !== cut.a || c.a.op !== Op.I2F || c.a.a !== cut)
    return null;
  // In lanes there is no detour over 64 bits.
  if (p.walk !== Walk.Last && (cut.ty !== Ty.I32 || cut.a.ty !== Ty.F32)) return null;
  if (cut.x !== 0 || (cut.fl & Fl.Fits) === 0 || cut.a.ty > Ty.F64 || (p.fn.features & Feature.Sse4) === 0) return null;
  const rounded = p.fn.make1(Op.Lanes, Ty.V128, p.un(Op.Bitcast, Ty.V128, cut.a));
  [rounded.x, rounded.y, rounded.imm] = [P3A | (cut.a.ty === Ty.F32 ? 8 : 9), Shape.Imm8, i64(goesUp ? 10 : 9)];
  const whole = p.un(Op.Bitcast, cut.a.ty, p.value(rounded));
  return cut.ty === Ty.I32 && whole.ty === Ty.F64 ? p.un(Op.Trunc, Ty.I32, p.un(Op.F2I, Ty.I64, whole)) : p.un(Op.F2I, cut.ty, whole);
}

function add(p: Pass, i: Ins): Ins {
  const [a, b, ty] = [i.a, i.b, i.ty];
  if (b.isConst) {
    if (b.imm === 0n) return a;
    if (a.op === Op.Global && isBeside(a.x, a.imm, wrapI64(a.imm + b.imm))) return p.fn.float(Op.Global, ty, a.x, wrapI64(a.imm + b.imm));
    if (a.op === Op.Add && a.b.isConst) {
      const sum = wrapI64(a.b.imm + b.imm);
      const isExact = ty === Ty.I32 ? sum === narrowed(ty, sum) : ((a.b.imm ^ sum) & (b.imm ^ sum)) >= 0n;
      return p.change(i, Op.Add, a.a, p.fn.const(ty, sum), isExact ? BOTH_FIT(i, a) : 0);
    }
    if (a.op === Op.Sub && a.a.isConst) return p.change(i, Op.Sub, p.fn.const(ty, wrapI64(a.a.imm + b.imm)), a.b);
    if (a.op === Op.Not) return p.change(i, Op.Sub, p.fn.const(ty, wrapI64(b.imm - 1n)), a.a);
    if (a.op === Op.Or && (a.fl & Fl.Fits) !== 0 && a.b.isConst) return p.change(i, Op.Add, a.a, p.fn.const(ty, wrapI64(a.b.imm + b.imm)));
  } else {
    for (const [low, high] of [
      [a, b],
      [b, a],
    ])
      if (low.op === Op.Hole && low.x < 7 && high.op === Op.Shl && high.b.is(16n) && high.a.op === Op.Hole && high.a.x === low.x + 1)
        return p.hole(Hole.Pair + low.x);
    if (a === b) return p.change(i, Op.Shl, a, p.fn.int(1), i.fl);
    if (b.op === Op.Neg) return p.change(i, Op.Sub, a, b.a);
    if (a.op === Op.Neg) return p.change(i, Op.Sub, b, a.a);
    if (a.op === Op.Sub && a.b === b) return a.a;
    if (b.op === Op.Sub && b.b === a) return b.a;
    if (a.op === Op.Mul && a.a === b && a.b.isConst) return p.change(i, Op.Mul, b, p.fn.const(ty, wrapI64(a.b.imm + 1n)));
    if (b.op === Op.Mul && b.a === a && b.b.isConst) return p.change(i, Op.Mul, a, p.fn.const(ty, wrapI64(b.b.imm + 1n)));
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      const ceiling = roundedByHand(p, x, y, true);
      if (ceiling !== null) return ceiling;
      if (x.op === Op.Global && x.imm !== 0n && x.x !== 0)
        return p.change(i, Op.Add, p.bin(Op.Add, p.fn.float(Op.Global, ty, x.x, 0n), y), p.fn.const(ty, x.imm));
      const steady = ty === Ty.I64 ? steadyTerm(p, x) : null;
      if (steady !== null && staysInLoop(p.block.loop!, y, 4) && p.known(x.a).low >= 0n && p.known(x.b).low >= 0n && !mayBeAddress(p, x))
        return p.change(i, Op.Add, p.bin(Op.Add, y, steady), steady === x.a ? x.b : x.a);
      if (x.op !== Op.Add || !x.b.isConst || x.uses > 1 || x.block.loop !== i.block.loop) continue;
      const staysInside = mayBeAddress(p, y)
        ? !mayBeAddress(p, x.a) && x.b.imm >= 0n && p.known(x.a).low >= 0n
        : !mayBeAddress(p, x.a) || (x.b.imm >= 0n && p.known(y).low >= 0n);
      if (staysInside) return p.change(i, Op.Add, p.bin(Op.Add, x.a, y), x.b);
    }
  }
  if ((i.fl & Fl.Fits) === 0 && sumFits(ty, p.known(a), p.known(b))) i.fl |= Fl.Fits;
  return i;
}

function sub(p: Pass, i: Ins): Ins {
  const [a, b, ty] = [i.a, i.b, i.ty];
  if (a === b) return p.fn.const(ty, 0n);
  if (b.isConst) return p.change(i, Op.Add, a, p.fn.const(ty, wrapI64(-b.imm)), b.imm === leastOf(ty) ? 0 : i.fl);
  if (a.is(0n)) return p.change(i, Op.Neg, b, null);
  if (a.is(-1n)) return p.change(i, Op.Not, b, null);
  if (a.op === Op.Global && b.op === Op.Global && a.x === b.x && isBeside(a.x, a.imm, b.imm)) return p.fn.const(ty, wrapI64(a.imm - b.imm));
  if (b.op === Op.Neg) return p.change(i, Op.Add, a, b.a);
  if (b.op === Op.Sub && b.a === a) return b.b;
  if (a.op === Op.Sub && a.a === b) return p.change(i, Op.Neg, a.b, null);
  if (a.op === Op.Add) {
    if (a.a === b) return a.b;
    if (a.b === b) return a.a;
    if (b.op === Op.Add && a.a === b.a) return p.change(i, Op.Sub, a.b, b.b);
    if (b.op === Op.Add && a.b === b.b) return p.change(i, Op.Sub, a.a, b.a);
    if (a.b.isConst && a.uses === 1 && !mayBeAddress(p, a.a)) return p.change(i, Op.Add, p.bin(Op.Sub, a.a, b), a.b);
  }
  if (b.op === Op.Add) {
    if (b.a === a) return p.change(i, Op.Neg, b.b, null);
    if (b.b === a) return p.change(i, Op.Neg, b.a, null);
    if (b.b.isConst && a.isConst) return p.change(i, Op.Sub, p.fn.const(ty, wrapI64(a.imm - b.b.imm)), b.a);
    if (b.b.isConst && b.uses === 1 && !mayBeAddress(p, a))
      return p.change(i, Op.Add, p.bin(Op.Sub, a, b.a), p.fn.const(ty, wrapI64(-b.b.imm)));
  }
  if (a.isConst && isPowerOfTwo(wrapU64(wrapI64(a.imm + 1n))) && p.known(b).highU <= unsigned(ty, a.imm)) return p.change(i, Op.Xor, b, a);
  const floor = roundedByHand(p, a, b, false);
  if ((i.fl & Fl.Fits) === 0 && differenceFits(ty, p.known(a), p.known(b))) i.fl |= Fl.Fits;
  return floor ?? i;
}

/** A multiple of it costs nothing more, or is a counter. */
const takesFactor = (v: Ins): boolean => (v.op === Op.Phi && v.block.headsLoop) || ((v.op === Op.Mul || v.op === Op.Shl) && v.b.isConst);

function mul(p: Pass, i: Ins): Ins {
  const [a, b, ty] = [i.a, i.b, i.ty];
  if (b.isConst) {
    if (b.imm === 1n) return a;
    if (b.imm === -1n) return p.change(i, Op.Neg, a, null);
    const u = unsigned(ty, b.imm);
    if (isPowerOfTwo(u)) return p.change(i, Op.Shl, a, p.fn.int(ctz64(u)), b.imm > 0n ? i.fl : 0);
    if (a.op === Op.Mul && a.b.isConst) return p.change(i, Op.Mul, a.a, p.fn.const(ty, wrapI64(a.b.imm * b.imm)));
    if (a.op === Op.Shl && a.b.isConst) return p.change(i, Op.Mul, a.a, p.fn.const(ty, computed(Op.Shl, ty, b.imm, a.b.imm)));
    if (a.op === Op.Add && a.b.isConst && (a.uses === 1 || takesFactor(a.a)))
      return p.change(i, Op.Add, p.bin(Op.Mul, a.a, b), p.fn.const(ty, wrapI64(a.b.imm * b.imm)));
  }
  if ((i.fl & Fl.Fits) === 0 && productFits(ty, p.known(a), p.known(b))) i.fl |= Fl.Fits;
  return i;
}

/** The upper half of the product with a number of as many bits. */
function highOfProduct(p: Pass, a: Ins, by: u64): Ins {
  if (a.ty === Ty.I64) return p.binK(Op.UMulHi, a, wrapI64(by));
  return p.un(Op.Trunc, Ty.I32, p.binK(Op.Shr, p.binK(Op.Mul, p.un(Op.Zext, Ty.I64, a), i64(by)), 32n));
}

/** The least number above 2^(bits + more) / d, without its bits from `bits` on, and by how much d times it is above that power. */
export function reciprocal(bits: int, more: int, d: u64): [u64, u64] {
  let [q, r]: [u64, u64] = [0n, 1n];
  for (let k = 0; k < bits + more; k++) {
    const carries = r >= d - r;
    r = carries ? r - (d - r) : r + r;
    q = wrapU64(q + q + (carries ? 1n : 0n));
  }
  return [wrapU64(q + 1n) & lowBits(bits), d - r];
}

function divideByConstant(p: Pass, a: Ins, d: u64): Ins {
  const [bits, zeros] = [bitsIn(a.ty), ctz64(d)];
  const width = 64 - clz64(p.known(a).highU);
  const log = 63 - clz64(d);
  for (let more = 0; more <= log; more++) {
    const [m, error] = reciprocal(bits, more, d);
    if (64 - clz64(error - 1n) + width <= bits + more) return p.binK(Op.Shr, highOfProduct(p, a, m), i64(more));
  }
  if (zeros > 0) return divideByConstant(p, p.binK(Op.Shr, a, i64(zeros)), d >> u64(zeros));
  const high = highOfProduct(p, a, reciprocal(bits, log + 1, d)[0]);
  return p.binK(Op.Shr, p.bin(Op.Add, p.binK(Op.Shr, p.bin(Op.Sub, a, high), 1n), high), i64(log));
}

function divideSigned(p: Pass, a: Ins, d: u64): Ins {
  const bits = bitsIn(a.ty);
  const log = 63 - clz64(d);
  if (isPowerOfTwo(d))
    return p.binK(Op.Sar, p.bin(Op.Add, a, p.binK(Op.Shr, p.binK(Op.Sar, a, i64(log === 1 ? 0 : bits - 1)), i64(bits - log))), i64(log));
  let more = 0;
  while (more < log && 64 - clz64(reciprocal(bits, more, d)[1] - 1n) > more + 1) more++;
  const m = reciprocal(bits, more, d)[0];
  const sign = p.binK(Op.Shr, a, i64(bits - 1));
  if (bits === 32)
    return p.bin(Op.Add, p.un(Op.Trunc, Ty.I32, p.binK(Op.Sar, p.binK(Op.Mul, p.un(Op.Sext, Ty.I64, a), i64(m)), i64(32 + more))), sign);
  const high = p.binK(Op.MulHi, a, wrapI64(m));
  return p.bin(Op.Add, p.binK(Op.Sar, wrapI64(m) < 0n ? p.bin(Op.Add, high, a) : high, i64(more)), sign);
}

function divide(p: Pass, i: Ins): Ins {
  const [a, b, ty] = [i.a, i.b, i.ty];
  const [ka, kb] = [p.known(a), p.known(b)];
  const isSigned = i.op === Op.Div || i.op === Op.Mod;
  const isQuotient = i.op <= Op.UDiv;
  if (isSigned && ka.low >= 0n && kb.low >= 0n) return p.change(i, i.op + 1, a, b);
  if (b.is(1n)) return isQuotient ? a : p.fn.const(ty, 0n);
  if (!isSigned && ka.highU < kb.lowU) return isQuotient ? p.fn.const(ty, 0n) : a;
  if (!isSigned && ty === Ty.I64 && ka.highU <= 0xffffffffn && kb.highU <= 0xffffffffn) {
    return p.change(i, Op.Zext, p.bin(i.op, p.un(Op.Trunc, Ty.I32, a), p.un(Op.Trunc, Ty.I32, b)), null);
  }
  const areNarrow = ka.low >= -0x80000000n && ka.high <= 0x7fffffffn && kb.low >= -0x80000000n && kb.high <= 0x7fffffffn;
  if (isSigned && ty === Ty.I64 && areNarrow && (ka.low > -0x80000000n || kb.low > -1n || kb.high < -1n)) {
    return p.change(i, Op.Sext, p.bin(i.op, p.un(Op.Trunc, Ty.I32, a), p.un(Op.Trunc, Ty.I32, b)), null);
  }
  const quotient = isQuotient || b.isConst ? null : p.existing(i.op - 2, ty, a, b);
  if (quotient !== null) return p.change(i, Op.Sub, a, p.bin(Op.Mul, quotient, b));
  if (!b.isConst || b.imm === 0n) return i;
  const u = unsigned(ty, b.imm);
  if (!isSigned && isPowerOfTwo(u))
    return isQuotient ? p.change(i, Op.Shr, a, p.fn.int(ctz64(u))) : p.change(i, Op.And, a, p.fn.const(ty, signed(u - 1n)));
  if (isSigned && b.imm === -1n) return isQuotient ? p.change(i, Op.Neg, a, null) : p.fn.const(ty, 0n);
  if (p.walk === Walk.Early || b.imm === leastOf(ty)) return i;
  if (!isQuotient) return p.change(i, Op.Sub, a, p.bin(Op.Mul, p.bin(i.op - 2, a, b), b));
  if (!isSigned) return b.imm < 0n ? widened(p, ty, p.cmp(Cc.Ae, a, b)) : divideByConstant(p, a, u);
  return b.imm > 0n ? divideSigned(p, a, u) : p.un(Op.Neg, ty, divideSigned(p, a, u64(-b.imm)));
}

export const widened = (p: Pass, ty: Ty, v: Ins): Ins => (ty === Ty.I64 ? p.un(Op.Zext, ty, v) : v);

const isBehindAll = (b: Block): boolean => b.pred.every(it => it.order < b.order);

/** Something simpler with the same bits under the mask. */
export function demanded(p: Pass, v: Ins, mask: u64, depth: int = 2): Ins {
  const { zeros, ones } = p.known(v);
  if (!v.isConst && ((zeros | ones) & mask) === mask) return p.fn.const(v.ty, narrowed(v.ty, signed(ones & mask)));
  for (;;) {
    const c = unsigned(v.ty, v.b.imm);
    if (v.op === Op.Ext && (mask & (maskOf(v.ty) ^ lowBits(v.x <= Ty.U8 ? 8 : 16))) === 0n) v = v.a;
    else if (v.op === Op.Phi && depth > 0 && v.args.length <= 3 && isBehindAll(v.block)) {
      const all = v.args.map(it => demanded(p, resolved(it), mask, depth - 1));
      return all.length > 0 && all.every(it => it === all[0]) ? all[0] : v;
    } else if (v.n !== 2) return v;
    else if (!v.b.isConst) {
      if (v.op !== Op.Or && v.op !== Op.Xor && v.op !== Op.Add) return v;
      const [a, b] = [p.known(v.a).zeros, p.known(v.b).zeros];
      const seen = v.op !== Op.Add || (a | b) === maskOf(v.ty) ? mask : lowBits(64 - clz64(mask));
      if ((a & seen) !== seen && (b & seen) !== seen) return v;
      v = (b & seen) === seen ? v.a : v.b;
    } else if (v.op === Op.And && (mask & c) === mask) v = v.a;
    else if ((v.op === Op.Or || v.op === Op.Xor) && (mask & c) === 0n) v = v.a;
    else if (v.op === Op.Add && (c & lowBits(64 - clz64(mask))) === 0n) v = v.a;
    else return v;
  }
}

/** The same, also of what has been moved down. */
export function demandedBelow(p: Pass, v: Ins, mask: u64): Ins {
  v = demanded(p, v, mask);
  const moved = v.op === Op.Trunc ? v.a : v;
  if (moved.op !== Op.Shr || !moved.b.isConst || p.fn.isStencil) return v;
  const inner = demanded(p, moved.a, wrapU64(mask << u64(moved.b.imm & i64(bitsIn(moved.ty) - 1))) & maskOf(moved.ty));
  if (inner === moved.a) return v;
  const it = p.bin(Op.Shr, inner, moved.b);
  return moved === v ? it : p.un(Op.Trunc, v.ty, it);
}

/** `Or` if the test says that the upper bits are zeros, `And` if ones. */
function upperBits(cc: Cc, ty: Ty, k: i64): Op {
  if (cc === Cc.Eq) return k === 0n ? Op.Or : k === -1n ? Op.And : Op.Nop;
  if (cc < Cc.B)
    return k !== (cc === Cc.Lt || cc === Cc.Ge ? 0n : -1n) || cc === Cc.Ne ? Op.Nop : cc === Cc.Lt || cc === Cc.Le ? Op.And : Op.Or;
  const edge = cc === Cc.B || cc === Cc.Ae ? k : wrapI64(k + 1n);
  if (cc === Cc.B || cc === Cc.Be) return isPowerOfTwo(unsigned(ty, edge)) ? Op.Or : Op.Nop;
  return isPowerOfTwo(unsigned(ty, wrapI64(-edge))) ? Op.And : Op.Nop;
}

/** Two tests against constants, as one. */
function bothTests(p: Pass, i: Ins): Ins {
  const [a, b] = [i.a, i.b];
  if (!a.a.isInt || !b.a.isInt || a.uses > 1 || b.uses > 1 || !a.b.isConst || !b.b.isConst) return i;
  const isAnd = i.op === Op.And;
  const [ca, cb] = [isAnd ? a.x : a.x ^ 1, isAnd ? b.x : b.x ^ 1];
  const joins = a.b === b.b && ca === cb ? upperBits(ca, a.a.ty, a.b.imm) : Op.Nop;
  if (joins !== Op.Nop) return p.cmpK(a.x, p.bin(joins, a.a, b.a), a.b.imm);
  if (a.a !== b.a) return i;
  if (ca === Cc.Ne && cb === Cc.Ne && isPowerOfTwo(unsigned(a.a.ty, a.b.imm ^ b.b.imm)))
    return p.cmpK(a.x, p.binK(Op.Or, a.a, a.b.imm ^ b.b.imm), a.b.imm | b.b.imm);
  const [above, below] = ca === Cc.Gt || ca === Cc.Ge ? [a, b] : [b, a];
  if (above.x !== (isAnd ? Cc.Gt : Cc.Lt) || below.x !== (isAnd ? Cc.Lt : Cc.Gt) || above.b.imm >= below.b.imm) return i;
  if (!isAnd) return p.cmpK(Cc.A, p.binK(Op.Add, a.a, wrapI64(-above.b.imm)), wrapI64(below.b.imm - above.b.imm));
  return p.cmpK(Cc.B, p.binK(Op.Add, a.a, wrapI64(-above.b.imm - 1n)), wrapI64(below.b.imm - above.b.imm - 1n));
}

/** The last of several tests is of the same value as the one before. */
const goesWithLast = (i: Ins): boolean =>
  i.b.op === Op.Cmp && i.a.op === i.op && i.a.uses === 1 && i.a.b.op === Op.Cmp && i.a.b.a === i.b.a && i.a.b.b.isConst && i.b.b.isConst;

function and(p: Pass, i: Ins): Ins {
  const [a, b, ty] = [i.a, i.b, i.ty];
  if (a === b) return a;
  const [ka, kb, mask] = [p.known(a), p.known(b), maskOf(ty)];
  if ((ka.zeros | kb.ones) === mask) return a;
  if ((kb.zeros | ka.ones) === mask) return b;
  if (!b.isConst) {
    if (a.op === Op.Cmp && b.op === Op.Cmp) return bothTests(p, i);
    if (goesWithLast(i)) return p.change(i, i.op, a.a, p.bin(i.op, a.b, b));
    if (a.op === Op.Zext && b.op === Op.Zext) return p.change(i, Op.Zext, p.bin(Op.And, a.a, b.a), null);
    if ((a.op === Op.Not && a.a === b) || (b.op === Op.Not && b.a === a)) return p.fn.const(ty, 0n);
    return i;
  }
  const c = unsigned(ty, b.imm);
  const simpler = demandedBelow(p, a, c);
  if (simpler !== a) return p.change(i, Op.And, simpler, b);
  if (a.op === Op.And && a.b.isConst) return p.change(i, Op.And, a.a, p.fn.const(ty, a.b.imm & b.imm));
  if (a.op === Op.Zext || (a.op === Op.Sext && c <= 0xffffffffn)) return p.change(i, Op.Zext, p.binK(Op.And, a.a, b.imm), null);
  if (ty === Ty.I64 && ((c | ka.zeros) & 0xffffffffn) === 0xffffffffn && (c & (mask ^ ka.zeros)) <= 0xffffffffn)
    return p.change(i, Op.Zext, p.un(Op.Trunc, Ty.I32, a), null);
  if (a.op === Op.Sar && a.b.isConst && c <= mask >> (unsigned(ty, a.b.imm) & u64(bitsIn(ty) - 1)))
    return p.change(i, Op.And, p.bin(Op.Shr, a.a, a.b), b);
  if (a.op === Op.Load && a.uses === 1 && !a.writes && ((a.x === Ty.I8 && c <= 255n) || (a.x === Ty.I16 && c <= 65535n))) {
    a.known = ofMemory(++a.x);
    p.again = true;
  }
  return i;
}

/** The distances of a shift to the left and one to the right add up to the width. */
function turns(p: Pass, left: Ins, right: Ins, bits: int): boolean {
  if (left.isConst && right.isConst) return left.imm + right.imm === i64(bits);
  const [l, r] = [demanded(p, left, u64(bits - 1)), demanded(p, right, u64(bits - 1))];
  const negates = (x: Ins, y: Ins): boolean =>
    (x.op === Op.Neg && demanded(p, x.a, u64(bits - 1)) === y) ||
    (x.op === Op.Sub && x.a.isConst && (x.a.imm & i64(bits - 1)) === 0n && demanded(p, x.b, u64(bits - 1)) === y);
  return negates(l, r) || negates(r, l);
}

function orXor(p: Pass, i: Ins): Ins {
  const [a, b, ty] = [i.a, i.b, i.ty];
  if (a === b) return i.op === Op.Or ? a : p.fn.const(ty, 0n);
  const [ka, kb, mask] = [p.known(a), p.known(b), maskOf(ty)];
  if (i.op === Op.Or) {
    if ((kb.zeros | ka.ones) === mask) return a;
    if ((ka.zeros | kb.ones) === mask) return b;
    if (a.op === Op.Cmp && b.op === Op.Cmp) return bothTests(p, i);
    if (goesWithLast(i)) return p.change(i, i.op, a.a, p.bin(i.op, a.b, b));
    if ((ka.zeros | kb.zeros) === mask) i.fl |= Fl.Fits;
  } else {
    if (b.is(0n)) return a;
    if (b.is(-1n)) return p.change(i, Op.Not, a, null);
    if (b.is(1n) && a.op === Op.Cmp) return p.opposite(a);
    if (a.op === Op.Xor && (a.a === b || a.b === b)) return a.a === b ? a.b : a.a;
    if (b.op === Op.Xor && (b.a === a || b.b === a)) return b.a === a ? b.b : b.a;
    if ((ka.zeros | kb.zeros) === mask) return p.change(i, Op.Or, a, b);
    if (b.isConst && a.op === Op.Not) return p.change(i, Op.Xor, a.a, p.fn.const(ty, ~b.imm));
  }
  if (b.isConst && a.op === i.op && a.b.isConst) return p.change(i, i.op, a.a, p.fn.const(ty, computed(i.op, ty, a.b.imm, b.imm)));
  if (a.op === Op.Zext && a.uses === 1 && (b.op === Op.Zext || (b.isConst && kb.highU <= 0xffffffffn)))
    return p.change(i, Op.Zext, p.bin(i.op, a.a, p.un(Op.Trunc, Ty.I32, b)), null);
  const [left, right] = a.op === Op.Shl ? [a, b] : [b, a];
  if (
    left.op === Op.Shl &&
    right.op === Op.Shr &&
    left.a === right.a &&
    (i.op === Op.Or || left.b.isConst) &&
    turns(p, left.b, right.b, bitsIn(ty))
  ) {
    return left.b.op === Op.Neg || left.b.op === Op.Sub ? p.change(i, Op.Ror, left.a, right.b) : p.change(i, Op.Rol, left.a, left.b);
  }
  if (a.op === Op.And && b.op === Op.And && a.uses === 1 && b.uses === 1 && a.b === b.b)
    return p.change(i, Op.And, p.bin(i.op, a.a, b.a), a.b);
  return i.op === Op.Or && !b.isConst ? rejoined(p, i) : i;
}

/** The value in which the sums of the bits of each byte, added up by a product, count the ones. Or null. */
function countedIn(product: Ins): Ins | null {
  const is = (v: Ins, op: Op, byte: int): boolean => v.op === op && v.b.is(op === Op.Shr ? i64(byte) : narrowed(v.ty, inEachByte(byte)));
  if (!is(product, Op.Mul, 1) || !is(product.a, Op.And, 15) || product.a.a.op !== Op.Add) return null;
  const nibbles = product.a.a;
  const four = is(nibbles.a, Op.Shr, 4) ? nibbles.b : nibbles.a;
  if (!is(four === nibbles.a ? nibbles.b : nibbles.a, Op.Shr, 4) || (nibbles.a.a !== four && nibbles.b.a !== four)) return null;
  if (four.op !== Op.Add || !is(four.a, Op.And, 0x33) || !is(four.b, Op.And, 0x33)) return null;
  const two = is(four.a.a, Op.Shr, 2) ? four.b.a : four.a.a;
  const moved = two === four.a.a ? four.b.a : four.a.a;
  if (!is(moved, Op.Shr, 2) || moved.a !== two || two.op !== Op.Sub || !is(two.b, Op.And, 0x55)) return null;
  return is(two.b.a, Op.Shr, 1) && two.b.a.a === two.a ? two.a : null;
}

function shift(p: Pass, i: Ins): Ins {
  const [a, b, ty, bits] = [i.a, i.b, i.ty, bitsIn(i.ty)];
  if (i.op === Op.Sar && p.known(a).low >= 0n) return p.change(i, Op.Shr, a, b);
  if (!b.isConst) {
    if (i.op === Op.Shr && a.op === Op.Shl && a.b === b && a.a.is(1n)) return a.a;
    const upper = i.op === Op.Shr && a.op === Op.Trunc && a.uses === 1 && b.ty === Ty.I32 ? a.a : a;
    if (upper !== a && upper.op === Op.Shr && upper.b.isConst && upper.b.imm >= 32n && p.known(b).highU <= u64(63 - int(upper.b.imm)))
      return p.change(i, Op.Trunc, p.bin(Op.Shr, upper.a, p.binK(Op.Add, b, upper.b.imm)), null);
    const simpler = demanded(p, b, u64(bits - 1));
    return simpler === b ? i : p.change(i, i.op, a, simpler);
  }
  const by = int(b.imm & 63n) & (bits - 1);
  if (by === 0) return a;
  if (i64(by) !== b.imm) return p.change(i, i.op, a, p.fn.int(by));
  const counted = i.op === Op.Shr && by === bits - 8 && (p.fn.features & Feature.Popcnt) !== 0 ? countedIn(a) : null;
  if (counted !== null) return ty === Ty.I32 ? p.un(Op.Popcnt, ty, counted) : p.un(Op.Zext, ty, p.un(Op.Popcnt, Ty.I32, counted));
  if (i.op === Op.Ror) return p.change(i, Op.Rol, a, p.fn.int(bits - by));
  if (i.op === Op.Rol) return a.op === Op.Rol && a.b.isConst ? p.change(i, Op.Rol, a.a, p.fn.int(by + int(a.b.imm))) : i;
  const simpler = demanded(p, a, i.op === Op.Shl ? lowBits(bits - by) : maskOf(ty) ^ lowBits(by));
  if (simpler !== a) return p.change(i, i.op, simpler, b);
  if (i.op === Op.Shl && ty === Ty.I64 && by <= 3 && steadyTerm(p, a) !== null)
    return p.change(i, Op.Add, p.bin(Op.Shl, a.a, b), p.bin(Op.Shl, a.b, b));
  if (a.n === 2 && a.b.isConst) {
    const inner = int(a.b.imm & 63n);
    if (a.op === i.op && inner + by < bits) return p.change(i, i.op, a.a, p.fn.int(inner + by), BOTH_FIT(i, a));
    if (a.op === i.op && i.op === Op.Sar) return p.change(i, i.op, a.a, p.fn.int(bits - 1));
    const top = i.op === Op.Sar && a.op === Op.Shl && inner === by && a.a.op === Op.Trunc ? a.a.a : a;
    if (top !== a && top.op === Op.Shr && top.b.is(i64(32 + by))) return p.change(i, Op.Trunc, p.bin(Op.Sar, top.a, top.b), null);
    if (i.op === Op.Shl && (a.op === Op.Shr || a.op === Op.Sar) && inner === by)
      return p.change(i, Op.And, a.a, p.fn.const(ty, wrapI64(~lowBits(by))));
    if (i.op === Op.Shl && a.op === Op.Add && (a.uses === 1 || takesFactor(a.a)))
      return p.change(i, Op.Add, p.bin(Op.Shl, a.a, b), p.fn.const(ty, computed(Op.Shl, ty, a.b.imm, b.imm)));
    if (i.op === Op.Shl && a.op === Op.Mul) return p.change(i, Op.Mul, a.a, p.fn.const(ty, computed(Op.Shl, ty, a.b.imm, b.imm)));
    if (i.op === Op.Shr && a.op === Op.Shl && inner === by) return p.change(i, Op.And, a.a, p.fn.const(ty, wrapI64(lowBits(bits - by))));
    if (i.op === Op.Shr && a.op === Op.Sar && by === bits - 1) return p.change(i, Op.Shr, a.a, b);
    if (
      i.op !== Op.Shl &&
      a.op === Op.Shl &&
      inner >= by &&
      (i.op === Op.Sar ? (a.fl & Fl.Fits) !== 0 : p.known(a.a).highU <= maskOf(ty) >> u64(inner))
    )
      return p.change(i, Op.Shl, a.a, p.fn.int(inner - by), a.fl);
    if (i.op === Op.Sar && a.op === Op.Shl && inner === by) {
      if (by === 32) return p.change(i, Op.Sext, p.un(Op.Trunc, Ty.I32, a.a), null);
      if (bits - by === 8 || bits - by === 16) {
        const low = p.fn.make1(Op.Ext, Ty.I32, ty === Ty.I64 ? p.un(Op.Trunc, Ty.I32, a.a) : a.a);
        low.x = bits - by === 8 ? Ty.I8 : Ty.I16;
        return ty === Ty.I64 ? p.un(Op.Sext, ty, p.value(low)) : p.value(low);
      }
    }
  }
  if (i.op === Op.Shr && a.op === Op.Zext && by < 32) return p.change(i, Op.Zext, p.bin(Op.Shr, a.a, b), null);
  if (i.op === Op.Shr && a.op === Op.Trunc && a.a.op === Op.Shr && a.uses === 1 && p.known(a.a).highU <= 0xffffffffn)
    return p.change(i, Op.Trunc, p.bin(Op.Shr, a.a, b), null);
  if (i.op === Op.Sar && a.op === Op.Sext) return p.change(i, Op.Sext, p.binK(Op.Sar, a.a, i64(Math.min(by, 31))), null);
  if (i.op === Op.Shl && (i.fl & Fl.Fits) === 0) {
    const k = p.known(a);
    if (k.low >= leastOf(ty) >> i64(by) && k.high <= ~(leastOf(ty) >> i64(by))) i.fl |= Fl.Fits;
  }
  return i;
}

export function foldInteger(p: Pass, i: Ins): Ins {
  const ty = i.ty;
  if (i.a.isConst && i.b.isConst)
    return i.mayTrap && (i.b.imm === 0n || i.a.imm === leastOf(ty)) ? i : p.fn.const(ty, computed(i.op, ty, i.a.imm, i.b.imm));
  if (commutes(i.op) && !i.b.isConst && (i.a.isConst || i.a.id > i.b.id)) [i.a, i.b] = [i.b, i.a];
  const [a, b] = [i.a, i.b];
  const hole = p.fn.isStencil ? foldHoles(p, i) : null;
  if (hole !== null) return hole;
  if (a.op === Op.Select && b.isConst && a.uses === 1 && a.b.isConst && a.c.isConst && !i.mayTrap)
    return p.select(a.a, p.bin(i.op, a.b, b), p.bin(i.op, a.c, b));
  switch (i.op) {
    case Op.Add:
      return add(p, i);
    case Op.Sub:
      return sub(p, i);
    case Op.Mul:
      return mul(p, i);
    case Op.And:
      return and(p, i);
    case Op.Or:
    case Op.Xor:
      return orXor(p, i);
    case Op.MulHi: {
      const [ka, kb] = [p.known(a), p.known(b)];
      return ka.low >= 0n && kb.low >= 0n ? p.change(i, Op.UMulHi, a, b) : i;
    }
    case Op.UMulHi:
      return b.isConst && isPowerOfTwo(wrapU64(b.imm)) && b.imm !== 1n ? p.change(i, Op.Shr, a, p.fn.int(64 - ctz64(wrapU64(b.imm)))) : i;
  }
  return i.op >= Op.Shl ? shift(p, i) : divide(p, i);
}
