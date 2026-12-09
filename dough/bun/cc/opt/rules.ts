// The rest of the rules, and which goes with what.
import { Hole, unitReadBy } from "./holes.ts";
import { foldHoles, isStrand } from "./spools.ts";
import { clz64, ctz64, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { G_DEFINED, H_NUMBER, MEANING, MEANS_FIRST, MEANS_INSERT, MEANS_SPLAT, SHIFT_OF_SIZE, WORDS_OF_PATTERN } from "../all.ts";
import { signsIn } from "./arm64/names.ts";
import { foldBits, foldMasked, inAllBytes, inAllLanes, inAllNarrowLanes } from "./bits.ts";
import { foldCompare, foldOverflows, isFromSingle } from "./compare.ts";
import { computed, demandedBelow, foldInteger, isPowerOfTwo, roundedByHand, steadyTerm, widened } from "./fold.ts";
import { Cc, drop, fits32, Fl, Ins, insertBefore, mapOperands, narrowed, Op, ROUNDS, sizeOf, Ty, unsignedOf, inEachByte } from "./ir.ts";
import { extreme, float, foldFloat, oneWayOf, signOf, toInteger } from "./fractions.ts";
import { numberIn } from "./spans.ts";
import { bitsIn, compared, given, leastOf, lowBits, mostOf, sumFitsU, unsigned } from "./known.ts";
import { extracting, inEachLane, P, P38, Shape } from "./lanes.ts";
import { Code } from "./machine.ts";
import { isBitsOf, withoutWords } from "./halves.ts";
import { insertedAt, withoutCovered } from "./inserts.ts";
import { oppositeOf, Pass, Walk } from "./pass.ts";
import { Feature, Library } from "./world.ts";

const staysInPlace = (v: Ins, ty: Ty): boolean => v.a.op === Op.Bitcast && v.b.op === Op.Bitcast && v.a.a.ty === ty && v.b.a.ty === ty;

/** The number with zeros behind it. */
const isFirst = (p: Pass, v: Ins, ty: Ty): boolean =>
  v.op === Op.Insn && (p.world.link.patterns.words[v.x + 2] & MEANING) === MEANS_FIRST && v.args[0].ty === ty;
const repeatsBlock = (p: Pass, v: Ins): boolean =>
  v.op === Op.Insn && (p.world.link.patterns.words[v.x + 2] & (MEANING | (4 << SHIFT_OF_SIZE))) === (MEANS_SPLAT | (4 << SHIFT_OF_SIZE));
/** A vector, of which the upper eight of sixteen bytes are the number. */
function isSecond(p: Pass, v: Ins): boolean {
  if (v.op !== Op.Insn || v.ty !== Ty.V128) return false;
  const effects = p.world.link.patterns.words[v.x + 2];
  return (effects & MEANING) === MEANS_INSERT && v.args.length === 3 && v.args[1].ty === Ty.I64 && v.args[2].is(1n);
}
const takesSecond = (v: Ins): boolean => v.op === Op.Lanes && v.x === extracting(8) && (v.y & Shape.Extracts) !== 0 && v.imm === 1n;
const firstFrom = (v: Ins): Ins => (v.op === Op.Bitcast && v.a.ty === Ty.F64 && v.a.op === Op.Bitcast ? v.a.a : v);
const isOnlyLoaded = (v: Ins): boolean => v.op === Op.Load && v.uses === 1 && !v.writes && v.x === v.ty;
function loadPart(load: Ins, ty: Ty, at: i64): Ins {
  load.x = load.ty = ty;
  load.imm += at;
  load.known = null;
  return load;
}
const IN_LANES = new Map<int, Op>([
  [0x151, Op.Sqrt],
  [0x158, Op.Add],
  [0x159, Op.Mul],
  [0x15c, Op.Sub],
  [0x15d, Op.FMin],
  [0x15e, Op.Div],
  [0x15f, Op.FMax],
]);

/** It is all that is needed of a vector. */
function firstLane(p: Pass, i: Ins): Ins {
  const [a, isWide] = [i.a, i.ty === Ty.F64];
  const low = (v: Ins): Ins => p.un(Op.Bitcast, i.ty, v);
  const prefix = a.x & Code.Pf2;
  const op = a.op === Op.Lanes && isWide === (prefix === Code.P66 || prefix === Code.Pf2) ? IN_LANES.get(a.x & 0x3ff) : undefined;
  if (op !== undefined) return op === Op.Sqrt ? p.change(i, op, low(a.n === 2 ? a.b : a.a), null) : p.change(i, op, low(a.a), low(a.b));
  const rounds = a.op === Op.Lanes && (a.x & 0xfff) === (Code.X0f3a | Code.P66 | (isWide ? 0x0b : 0x0a));
  if (rounds || (a.op === Op.Insn && p.world.firstOfPattern[a.x] === i.ty))
    mapOperands(a, v => {
      if (!isFirst(p, v, i.ty)) return v;
      const it = insertBefore(a, p.fn.make1(Op.Bitcast, Ty.V128, v.args[0]));
      v.uses--;
      it.uses++;
      return it;
    });
  return i;
}

function trunc(p: Pass, i: Ins): Ins {
  const a = demandedBelow(p, i.a, 0xffffffffn);
  if (a.op === Op.Zext || a.op === Op.Sext) return a.a;
  if (a !== i.a) return p.change(i, Op.Trunc, a, null);
  const isFree = (v: Ins): boolean => v.isConst || v.op === Op.Zext || v.op === Op.Sext;
  const low = (v: Ins): Ins => p.un(Op.Trunc, Ty.I32, v);
  if ((a.op >= Op.Add && a.op <= Op.Mul) || (a.op >= Op.And && a.op <= Op.Xor)) {
    if (isFree(a.a) ? a.uses === 1 || isFree(a.b) : a.uses === 1 && isFree(a.b)) return p.change(i, a.op, low(a.a), low(a.b));
  } else if (a.uses === 1) {
    if (a.op === Op.Shl && a.b.isConst && a.b.imm < 32n) return p.change(i, a.op, low(a.a), a.b);
    if (a.op === Op.Neg || a.op === Op.Not) return p.change(i, a.op, low(a.a), null);
    if (a.op === Op.Select && (isFree(a.b) || isFree(a.c))) return p.select(a.a, low(a.b), low(a.c));
    if (a.op === Op.Load && !a.writes && a.x === Ty.I64 && p.fn.isStencil && isStrand(p.world.stands[p.fn.symbol])) {
      a.x = a.ty = Ty.I32;
      a.known = null;
      return a;
    }
  }
  return i;
}

/** The sum is there already, and it has been tested. */
function wideSum(p: Pass, i: Ins): Ins | null {
  const wide = (v: Ins): Ins | null => p.existing(Op.Sext, Ty.I64, v, null) ?? p.existing(Op.Zext, Ty.I64, v, null);
  const [x, y] = [wide(i.a.a), wide(i.a.b)];
  const it = x === null || y === null ? null : x.id < y.id ? p.existing(Op.Add, Ty.I64, x, y) : p.existing(Op.Add, Ty.I64, y, x);
  if (it === null) return null;
  const k = p.known(it);
  return (i.op === Op.Zext ? k.highU <= 0xffffffffn : fits32(k.low) && fits32(k.high)) ? it : null;
}

function widen(p: Pass, i: Ins): Ins {
  const a = i.a;
  const k = p.known(a);
  const signed = a.op === Op.Load && k.low >= 0n ? p.existing(Op.Sext, Ty.I64, a, null) : null;
  if (signed !== null && signed.uses > 0) return signed;
  if (i.op === Op.Sext && k.low >= 0n) return p.change(i, Op.Zext, a, null);
  if (a.op === Op.Trunc) {
    const wide = p.known(a.a);
    if (i.op === Op.Zext ? wide.highU <= 0xffffffffn : fits32(wide.low) && fits32(wide.high)) return a.a;
  }
  if (a.op === Op.Select && a.uses === 1 && a.b.isConst && a.c.isConst)
    return p.select(a.a, p.un(i.op, Ty.I64, a.b), p.un(i.op, Ty.I64, a.c));
  if (a.op === Op.Shl && a.b.isConst && a.b.imm <= 3n && p.walk === Walk.Last) {
    const fits = (a.fl & Fl.Fits) !== 0;
    if (i.op === Op.Zext ? p.known(a.a).highU <= 0xffffffffn >> u64(a.b.imm) || (fits && p.known(a.a).low >= 0n) : fits)
      return p.change(i, Op.Shl, p.un(i.op, Ty.I64, a.a), a.b, Fl.Fits);
  }
  if (steadyTerm(p, a) !== null && (i.op === Op.Zext ? sumFitsU(Ty.I32, p.known(a.a), p.known(a.b)) : (a.fl & Fl.Fits) !== 0))
    return p.change(i, Op.Add, p.un(i.op, Ty.I64, a.a), p.un(i.op, Ty.I64, a.b), Fl.Fits);
  if (a.op === Op.Add && !a.b.isConst) return wideSum(p, i) ?? i;
  if (a.op !== Op.Add || (a.uses > 1 && a.a.op !== Op.Phi)) return i;
  const staysAbove = p.known(a.a).low >= 0n && (k.low >= 0n || p.known(a.a).low + a.b.imm >= 0n);
  if ((a.fl & Fl.Fits) !== 0 ? i.op === Op.Sext || staysAbove : staysAbove && a.b.imm < 0n)
    return p.change(i, Op.Add, p.un(i.op, Ty.I64, a.a), p.fn.const(Ty.I64, a.b.imm), Fl.Fits);
  if (i.op === Op.Zext && sumFitsU(Ty.I32, p.known(a.a), p.known(a.b)))
    return p.change(i, Op.Add, p.un(i.op, Ty.I64, a.a), p.un(i.op, Ty.I64, a.b), Fl.Fits);
  return i;
}

function ofConstant(p: Pass, i: Ins): Ins {
  const [v, u, ty] = [i.a.imm, unsigned(i.a.ty, i.a.imm), i.ty];
  switch (i.op) {
    case Op.IsKnown:
      return p.fn.int(1);
    case Op.Neg:
      return p.fn.const(ty, wrapI64(-v));
    case Op.Not:
      return p.fn.const(ty, ~v);
    case Op.Clz:
    case Op.ClzOrAll:
      return p.fn.int(clz64(u) - 64 + bitsIn(i.a.ty));
    case Op.Ctz:
    case Op.CtzOrAll:
      return p.fn.int(Math.min(ctz64(u), bitsIn(i.a.ty)));
    case Op.Popcnt: {
      let count = 0;
      for (let rest = u; rest !== 0n; rest &= rest - 1n) count++;
      return p.fn.int(count);
    }
    case Op.Bswap: {
      let swapped: u64 = 0n;
      for (let k = 0; k < sizeOf(i.x); k++) swapped = (swapped << 8n) | ((u >> u64(k * 8)) & 255n);
      return p.fn.const(ty, wrapI64(swapped));
    }
    case Op.Ext:
      return p.fn.const(ty, wrapI64(v << i64(64 - sizeOf(i.x) * 8)) >> i64(64 - sizeOf(i.x) * 8));
    case Op.Sext:
    case Op.Trunc:
      return p.fn.const(ty, v);
    case Op.Zext:
      return p.fn.const(ty, i64(u));
    case Op.I2F:
      return v >= -0x20000000000000n && v < 0x20000000000000n ? float(p, ty, int(v)) : i;
    case Op.Bitcast:
      return ty <= Ty.F64 ? p.fn.float(Op.FConst, ty, 0, ty === Ty.F32 ? i64(u) : v) : i;
  }
  return i;
}

function ofFloat(p: Pass, i: Ins): Ins {
  const [a, x] = [i.a, numberIn(i.a)];
  if (i.op === Op.Bitcast && i.ty === Ty.V128) return p.fn.vector(a.imm, 0n);
  if (i.op === Op.Neg || i.op === Op.FAbs)
    return p.fn.float(Op.FConst, i.ty, 0, i.op === Op.Neg ? a.imm ^ signOf(i.ty) : a.imm & ~signOf(i.ty));
  if (i.op === Op.Bitcast) return i.isInt ? p.fn.const(i.ty, a.imm) : i;
  if (i.op === Op.F2F && x === x) return float(p, i.ty, x);
  if (i.op === Op.F2I && i.x !== ROUNDS && Math.abs(x) < (i.ty === Ty.I32 ? 2147483648 : 9007199254740992))
    return p.fn.const(i.ty, i64(0 + Math.trunc(x)));
  if (i.op === Op.Sqrt && x > 0 && i.ty === Ty.F64) return float(p, i.ty, Math.sqrt(x));
  return i;
}

/** A double has more than twice the digits, so it makes no difference to round twice. */
function single(p: Pass, i: Ins): Ins {
  const a = i.a;
  if (a.op === Op.F2F) return a.a;
  if (a.op === Op.I2F && p.known(a.a).low >= -0x20000000000000n && p.known(a.a).high <= 0x20000000000000n)
    return p.change(i, Op.I2F, a.a, null);
  if (a.op === Op.Sqrt && isFromSingle(a.a)) return p.change(i, Op.Sqrt, a.a.a, null);
  const isBasic = a.op === Op.Add || a.op === Op.Sub || a.op === Op.Mul || a.op === Op.Div;
  const isShort = (v: Ins): boolean =>
    isFromSingle(v) ||
    (v.op === Op.FConst && Math.fround(numberIn(v)) === numberIn(v)) ||
    (v.op === Op.I2F && p.known(v.a).low >= -0x1000000n && p.known(v.a).high <= 0x1000000n);
  return isBasic && isShort(a.a) && isShort(a.b) ? p.change(i, a.op, p.un(Op.F2F, Ty.F32, a.a), p.un(Op.F2F, Ty.F32, a.b)) : i;
}

function unary(p: Pass, i: Ins): Ins {
  const a = i.a;
  if (i.op === Op.Ext && (i.x === Ty.U8 || i.x === Ty.U16)) return p.change(i, Op.And, a, p.fn.int(i.x === Ty.U8 ? 255 : 65535));
  if (a.isConst) return ofConstant(p, i);
  if (a.op === Op.FConst)
    return a.ty <= Ty.F64
      ? ofFloat(p, i)
      : i.op === Op.Bitcast && !i.isInt && (i.ty > Ty.F64 || i.ty === Ty.F64 || a.imm === 0n) && a.x === 0
        ? p.fn.float(Op.FConst, i.ty, 0, a.imm)
        : i;
  if (a.op === Op.Undef) return i.isInt && i.op !== Op.Trunc && i.op !== Op.Bitcast ? p.fn.const(i.ty, 0n) : p.fn.undef(i.ty);
  switch (i.op) {
    case Op.Neg:
      if (a.op === Op.Neg) return a.a;
      return a.op === Op.Sub && a.isInt && a.uses === 1 ? p.change(i, Op.Sub, a.b, a.a) : i;
    case Op.Not:
      if (a.op === Op.Not) return a.a;
      if (a.op === Op.Add && a.b.isConst) return p.change(i, Op.Sub, p.fn.const(i.ty, ~a.b.imm), a.a);
      return a.op === Op.Xor && a.b.isConst ? p.change(i, Op.Xor, a.a, p.fn.const(i.ty, ~a.b.imm)) : i;
    case Op.Ctz:
    case Op.CtzOrAll: {
      if (a.op === Op.Zext && !p.known(a.a).has(Ty.I32, 0n)) return p.change(i, Op.Ctz, a.a, null);
      const stopsAfterHalf = (a.op === Op.Or || a.op === Op.Add) && a.b.is(0x100000000n) && p.known(a.a).highU <= 0xffffffffn;
      return stopsAfterHalf && (p.fn.features & Feature.Bmi) !== 0 ? p.un(Op.CtzOrAll, Ty.I32, p.un(Op.Trunc, Ty.I32, a.a)) : i;
    }
    case Op.FAbs:
      return a.op === Op.FAbs ? a : a.op === Op.Neg ? p.change(i, Op.FAbs, a.a, null) : i;
    case Op.Bswap:
      return a.op === Op.Bswap && i.x !== Ty.U16 && a.x === i.x ? a.a : i;
    case Op.Ext: {
      const [k, most] = [p.known(a), i64(i.x === Ty.I8 ? 127 : 32767)];
      if (k.low >= -most - 1n && k.high <= most) return a;
      if (i.x === Ty.I16 && a.op === Op.Trunc && a.a.op === Op.Hole && a.a.x < Hole.Place)
        return p.un(Op.Trunc, Ty.I32, p.hole(Hole.Signed + a.a.x));
      const simpler = demandedBelow(p, a, lowBits(sizeOf(i.x) * 8));
      return simpler === a ? i : p.change(i, Op.Ext, simpler, null);
    }
    case Op.Trunc:
      return trunc(p, i);
    case Op.Zext:
    case Op.Sext:
      return (p.fn.isStencil ? foldHoles(p, i) : null) ?? widen(p, i);
    case Op.I2F:
      return a.op === Op.Sext || (a.op === Op.Zext && p.known(a.a).low >= 0n) ? p.change(i, Op.I2F, a.a, null) : i;
    case Op.U2F:
      return p.known(a).low >= 0n ? p.change(i, Op.I2F, a, null) : i;
    case Op.F2I:
      if (isFromSingle(a) && i.x === 0) return p.change(i, Op.F2I, a.a, null, i.fl);
      return toInteger(p, i);
    case Op.F2F:
      return i.ty === Ty.F32 ? single(p, i) : i;
    case Op.Bitcast:
      if (a.ty === i.ty) return a;
      if (
        p.walk === Walk.Last &&
        i.ty <= Ty.F64 &&
        !i.isInt &&
        (a.op === Op.And || a.op === Op.Or) &&
        a.uses === 1 &&
        staysInPlace(a, i.ty)
      ) {
        const joined = p.fn.make2(Op.Lanes, Ty.V128, p.un(Op.Bitcast, Ty.V128, a.a.a), p.un(Op.Bitcast, Ty.V128, a.b.a));
        const forNumbers = Code.Sse | Code.X0f | (a.op === Op.And ? 0x54 : 0x56);
        [joined.x, joined.y] = [p.world.isArm64 ? P | (a.op === Op.And ? 0xdb : 0xeb) : forNumbers, Shape.Commutes];
        return p.change(i, Op.Bitcast, p.value(joined), null);
      }
      if (p.walk === Walk.Last && (i.ty === Ty.F32 || i.ty === Ty.F64)) {
        const it = withoutWords(p, i);
        if (it !== null) return p.change(i, Op.Bitcast, it, null);
      }
      if (a.op === Op.Lanes && a.ty === Ty.F32) return signsIn(p, i);
      if ((i.ty === Ty.F32 || i.ty === Ty.F64) && (a.op === Op.Xor || a.op === Op.And) && a.a.op === Op.Bitcast && a.a.a.ty === i.ty) {
        const sign = narrowed(a.ty, signOf(i.ty));
        if (a.b.is(a.op === Op.Xor ? sign : ~sign)) return p.change(i, a.op === Op.Xor ? Op.Neg : Op.FAbs, a.a.a, null);
      }
      if (a.op === Op.Bitcast && a.a.ty === i.ty && sizeOf(a.ty) >= sizeOf(i.ty)) return a.a;
      if (isFirst(p, a, i.ty) || (i.ty === Ty.V128 && repeatsBlock(p, a) && a.args[0].ty === i.ty)) return a.args[0];
      if (i.ty <= Ty.F64 && a.ty > Ty.F64 && a.op === Op.Load && a.a.op === Op.Global && (a.fl & Fl.Safe) !== 0) {
        const bits = bitsAt(p, a, sizeOf(i.ty));
        if (bits !== null) return i.isInt ? p.fn.const(i.ty, narrowed(i.ty, bits)) : p.fn.float(Op.FConst, i.ty, 0, bits);
      }
      if (i.ty === Ty.F64 && isSecond(p, a)) return p.change(i, i.op, a.args[0], null);
      if (i.ty <= Ty.F64 && insertedAt(a, 0, sizeOf(i.ty)) !== null) return p.change(i, i.op, insertedAt(a, 0, sizeOf(i.ty))!, null);
      if (isOnlyLoaded(a) && (sizeOf(a.ty) === sizeOf(i.ty) || a.ty === Ty.V128) && sizeOf(a.ty) >= sizeOf(i.ty))
        return loadPart(a, i.ty, 0n);
      if (i.ty === Ty.F32 && a.op === Op.Trunc && a.uses === 1 && isOnlyLoaded(a.a)) return loadPart(a.a, i.ty, 0n);
      if ((i.ty === Ty.F32 || i.ty === Ty.F64) && a.ty === Ty.V128 && a.uses === 1) return firstLane(p, i);
  }
  return i;
}

/** The constant to which `v` comes if `x` is `given`. */
function valueIf(p: Pass, v: Ins, x: Ins, given: Ins, depth: int): Ins | null {
  if (v === x || v.isConst) return v === x ? given : v;
  if (depth === 0 || !v.isInt || !v.a.isInt || v.mayTrap || (v.fl & Fl.Fits) !== 0) return null;
  const isUnary = v.op === Op.Trunc || v.op === Op.Zext || v.op === Op.Sext;
  if (!isUnary && v.op !== Op.Cmp && (v.op < Op.Add || v.op > Op.Sar)) return null;
  const [a, b] = [valueIf(p, v.a, x, given, depth - 1), isUnary ? v : valueIf(p, v.b, x, given, depth - 1)];
  if (a === null || b === null) return null;
  if (isUnary) return p.fn.const(v.ty, v.op === Op.Zext ? i64(unsigned(Ty.I32, a.imm)) : narrowed(v.ty, a.imm));
  return v.op === Op.Cmp ? p.fn.int(compared(v.x, p.known(a), p.known(b))) : p.fn.const(v.ty, computed(v.op, v.ty, a.imm, b.imm));
}

function select(p: Pass, i: Ins): Ins {
  const [c, yes, no, ty] = [i.a, i.b, i.c, i.ty];
  if (yes === no || no.op === Op.Undef) return yes;
  if (yes.op === Op.Undef) return no;
  if (c.isConst) return c.imm === 0n ? no : yes;
  if (c.op !== Op.Cmp) return p.known(c).lowU > 0n ? yes : p.select(p.cmpK(Cc.Ne, c, 0n), yes, no);
  if (yes.op === Op.Select && yes.a === c) return p.select(c, yes.b, no);
  if (no.op === Op.Select && no.a === c) return p.select(c, yes, no.c);
  const isAgainst = (v: Ins): boolean =>
    v.op === Op.Select && v.a.op === Op.Cmp && v.a.a === c.a && v.a.b === c.b && v.a.x === oppositeOf(c);
  if (isAgainst(yes)) return p.select(c, yes.c, no);
  if (isAgainst(no)) return p.select(c, yes, no.b);
  if (!i.isInt) {
    if (c.x >= Cc.Neg && c.uses === 1) return p.select(p.opposite(c), no, yes);
    const isOrdered = ty <= Ty.F64 && c.a.ty === ty && (c.x === Cc.Lt || c.x === Cc.Gt);
    if (isOrdered && c.a === yes && c.b === no) return p.change(i, c.x === Cc.Lt ? Op.FMin : Op.FMax, yes, no);
    if (isOrdered && c.b === yes && c.a === no) return p.change(i, c.x === Cc.Lt ? Op.FMax : Op.FMin, yes, no);
    const isZero = (v: Ins): boolean => v.op === Op.FConst && v.imm === 0n;
    const isNegative = c.x === Cc.Lt ? c.a === no && isZero(c.b) : c.b === no && isZero(c.a);
    return isOrdered && isNegative && yes.op === Op.Neg && yes.a === no ? p.change(i, Op.FMax, yes, no) : i;
  }
  if (
    c.x <= Cc.Ne &&
    c.b.is(0n) &&
    yes.isConst &&
    no.isConst &&
    p.known(c.a).highU <= 1n &&
    wrapI64(yes.imm - no.imm) === (c.x === Cc.Ne ? 1n : -1n)
  ) {
    const bool = c.a.ty === ty ? c.a : p.un(ty === Ty.I64 ? Op.Zext : Op.Trunc, ty, c.a);
    return p.change(i, Op.Add, bool, c.x === Cc.Ne ? no : yes);
  }
  if (c.x <= Cc.Ne && c.b.isConst) {
    const [ifSame, other] = c.x === Cc.Eq ? [yes, no] : [no, yes];
    if (ifSame.isConst && valueIf(p, other, c.a, c.b, 3) === ifSame) return other;
  }
  if (yes.isConst && no.isConst) {
    if (yes.imm === 1n && no.imm === 0n) return widened(p, ty, c);
    if (yes.imm === 0n && no.imm === 1n) return widened(p, ty, p.opposite(c));
    if (yes.imm === -1n && no.imm === 0n)
      return c.x === Cc.Lt && c.b.is(0n) && c.a.ty === ty ? p.binK(Op.Sar, c.a, i64(bitsIn(ty) - 1)) : p.un(Op.Neg, ty, widened(p, ty, c));
    if (yes.imm === 0n && no.imm === -1n) return p.un(Op.Neg, ty, widened(p, ty, p.opposite(c)));
    if (p.walk === Walk.Early) return i;
    const step = wrapI64(yes.imm - no.imm);
    if (step === 1n || step === 2n || step === 4n || step === 8n) return p.bin(Op.Add, p.binK(Op.Mul, widened(p, ty, c), step), no);
    if (step === -1n || step === -2n || step === -4n || step === -8n)
      return p.bin(Op.Add, p.binK(Op.Mul, widened(p, ty, p.opposite(c)), -step), yes);
    return no.imm === 0n && isPowerOfTwo(unsigned(ty, step)) ? p.binK(Op.Mul, widened(p, ty, c), step) : i;
  }
  if (yes.op === Op.Add && yes.a === no && (yes.b.is(1n) || yes.b.is(-1n))) return roundedByHand(p, no, c, yes.b.is(1n)) ?? steps(p, i);
  return steps(p, i);
}

/** In one of the forms that `v == 0` is given. */
function isTestForZero(c: Ins, v: Ins): boolean {
  if (v === c.a) return c.b.is(0n);
  if (v.op === Op.Sub && ((v.a === c.a && v.b === c.b) || (v.a === c.b && v.b === c.a))) return true;
  if (v.a !== c.a) return false;
  return v.op === Op.Not ? c.b.is(-1n) : v.op === Op.Add && v.b.isConst && c.b.isConst && narrowed(v.ty, wrapI64(c.b.imm + v.b.imm)) === 0n;
}

function steps(p: Pass, i: Ins): Ins {
  const [c, yes, no, ty] = [i.a, i.b, i.c, i.ty];
  if (!c.a.isInt) return i;
  if (c.x <= Cc.Ne) {
    const [same, other] = c.x === Cc.Eq ? [yes, no] : [no, yes];
    if ((same === c.a && other === c.b) || (same === c.b && other === c.a)) return other;
    const count = other.op === Op.Zext ? other.a : other;
    if ((count.op === Op.Ctz || count.op === Op.Clz) && same.is(i64(bitsIn(c.a.ty)))) {
      const turned = count.a !== c.a && count.a.op === Op.Rol ? count.a.a : count.a;
      if (isTestForZero(c, turned)) return widened(p, ty, p.un(count.op === Op.Ctz ? Op.CtzOrAll : Op.ClzOrAll, Ty.I32, count.a));
    }
  }
  if (p.known(yes).highU <= 1n && p.known(no).highU <= 1n && ty === Ty.I32 && (no.isConst || yes.isConst)) {
    const [fixed, other] = [yes.isConst ? yes : no, yes.isConst ? no : yes];
    return p.bin(fixed.imm === 0n ? Op.And : Op.Or, yes.is(1n) || no.is(0n) ? c : p.opposite(c), other);
  }
  if (yes.op === no.op && (yes.op === Op.Zext || yes.op === Op.Sext || yes.op === Op.Trunc) && yes.uses === 1 && no.uses === 1)
    return p.un(yes.op, ty, p.select(c, yes.a, no.a));
  for (let turn = 0; turn < 2; turn++) {
    const [changed, kept] = [turn === 0 ? yes : no, turn === 0 ? no : yes];
    if (changed.uses > 1) continue;
    const isFlip = changed.op === Op.Cmp && changed.x === Cc.Eq && changed.a === kept && changed.b.is(0n) && p.known(kept).highU <= 1n;
    if (isFlip) return p.bin(Op.Xor, kept, turn === 0 ? c : p.opposite(c));
    const isMore = changed.op === Op.Add || changed.op === Op.Or || changed.op === Op.Xor;
    if (!isMore || (changed.a !== kept && changed.b !== kept)) continue;
    const [by, zero] = [changed.a === kept ? changed.b : changed.a, p.fn.const(ty, 0n)];
    if (!by.isConst || by.is(1n) || by.is(-1n)) return p.bin(changed.op, kept, turn === 0 ? p.select(c, by, zero) : p.select(c, zero, by));
  }
  return i;
}

/** What is known of a choice between the two that are compared. */
export function refineSelect(p: Pass, i: Ins): void {
  const c = i.a;
  if (c.op !== Op.Cmp || !c.a.isInt || c.a.ty !== i.ty) return;
  const [ka, kb] = [p.known(c.a), p.known(c.b)];
  const side = (v: Ins, cc: Cc): [i64, i64] => {
    const k = v === c.a ? given(i.ty, cc, ka, kb) : p.known(v);
    return [k.low, k.high];
  };
  const [yes, no] = [side(i.b, c.x), side(i.c, c.x ^ 1)];
  const old = p.known(i);
  const least = p.fn.const(i.ty, yes[0] < no[0] ? yes[0] : no[0]);
  const most = p.fn.const(i.ty, yes[1] > no[1] ? yes[1] : no[1]);
  if (least.imm > leastOf(i.ty) || most.imm < mostOf(i.ty))
    i.known = given(i.ty, Cc.Le, given(i.ty, Cc.Ge, old, p.known(least)), p.known(most));
}

/** Constant distances go into the instruction. */
function address(p: Pass, i: Ins): void {
  for (;;) {
    let a = i.a;
    const scaled = a.op !== Op.Add ? a : a.b.op === Op.Shl ? a.b : a.a;
    if (scaled !== a && scaled.op === Op.Shl && scaled.b.isConst && scaled.b.imm <= 3n && scaled.a.op === Op.Add && scaled.a.b.isConst) {
      const more = scaled.a.b.imm;
      if (!fits32(more) || !fits32(i.imm + (more << scaled.b.imm))) return;
      i.imm += more << scaled.b.imm;
      p.setA(i, p.bin(Op.Add, scaled === a.b ? a.a : a.b, p.bin(Op.Shl, scaled.a.a, scaled.b), Fl.Loose));
      continue;
    }
    if (a.op === Op.Add && !a.b.isConst) {
      const inner = a.b.op === Op.Add && a.b.b.isConst ? a.b : a.a;
      if (inner.op !== Op.Add || !inner.b.isConst || !fits32(inner.b.imm) || !fits32(i.imm + inner.b.imm)) return;
      i.imm += inner.b.imm;
      p.setA(i, (a = p.bin(Op.Add, inner.a, inner === a.b ? a.a : a.b, Fl.Loose)));
    }
    const isSum = (a.op === Op.Add || (a.op === Op.Or && (a.fl & Fl.Fits) !== 0)) && a.b.isConst;
    const offset = wrapI64(i.imm + (isSum ? a.b.imm : a.imm));
    if (!(isSum || (a.op === Op.Global && a.imm !== 0n)) || !fits32(offset)) return;
    i.imm = offset;
    p.setA(i, isSum ? a.a : p.fn.float(Op.Global, Ty.I64, a.x, 0n));
  }
}

function load(p: Pass, i: Ins): Ins {
  address(p, i);
  if (i.writes) return i;
  if (p.fn.isStencil && unitReadBy(i) > 0) return p.un(Op.Trunc, Ty.I32, p.hole(unitReadBy(i)));
  let base = i.a;
  while (base.op === Op.Add) base = base.a.op === Op.Global || base.a.op === Op.Imported || base.a.op === Op.Add ? base.a : base.b;
  if ((base.op === Op.Global || base.op === Op.Imported) && p.world.isReadOnly(base.x, base.x === 0 && base === i.a ? i.imm : base.imm))
    i.fl |= Fl.Fixed;
  const [a, size] = [i.a, sizeOf(i.x)];
  if (a.op === Op.Slot && i.imm >= 0n && i.imm + i64(size) <= i64(p.fn.slots[a.x].size)) i.fl |= Fl.Safe;
  if (a.op !== Op.Global || !p.world.holds(a.x, i.imm, size)) return i;
  i.fl |= Fl.Safe;
  const bits = bitsAt(p, i, Math.min(size, 8));
  if (bits === null || (size > 8 && !repeats(p, i, size))) return i;
  if (!i.isInt) return p.fn.float(Op.FConst, i.ty, 0, bits);
  return p.fn.const(i.ty, i.x === Ty.I8 || i.x === Ty.I16 ? wrapI64(bits << i64(64 - size * 8)) >> i64(64 - size * 8) : bits);
}

function repeats(p: Pass, load: Ins, size: int): boolean {
  const at = (k: int): int => p.world.byteAt(load.a.x, load.imm + i64(k));
  for (let k = 8; k < size; k++) if (at(k) !== at(k - 8)) return false;
  return load.ty >= Ty.V128 && sizeOf(load.ty) === size;
}

/** The first bytes of what it loads from a global, if they are known. */
function bitsAt(p: Pass, load: Ins, size: int, from: int = 0): i64 | null {
  let bits: u64 = 0n;
  for (let k = size - 1; k >= from; k--) {
    const byte = p.world.byteAt(load.a.x, load.imm + i64(k));
    if (byte < 0) return null;
    bits = (bits << 8n) | u64(byte);
  }
  return wrapI64(bits);
}

function store(p: Pass, i: Ins): Ins {
  address(p, i);
  if (i.b.op === Op.Undef && (i.fl & Fl.Volatile) === 0 && !p.world.spoils) {
    drop(i);
    return i;
  }
  if (i.x < Ty.I32) p.setB(i, demandedBelow(p, i.b, lowBits(sizeOf(i.x) * 8)));
  if (i.x === Ty.I8 || i.x === Ty.I16) i.x++;
  const v = i.b;
  if (v.op === Op.Bitcast && sizeOf(v.a.ty) === sizeOf(i.x)) {
    p.setB(i, v.a);
    i.x = v.a.ty;
  } else if (p.walk === Walk.Last && i.x === Ty.I32 && v.op === Op.Trunc && isBitsOf(v.a, Ty.F64)) {
    p.setB(i, p.un(Op.Bitcast, Ty.F32, p.un(Op.Bitcast, Ty.V128, v.a.a)));
    i.x = Ty.F32;
  } else if (v.op === Op.FConst && v.ty <= Ty.F64 && (v.ty === Ty.F32 || fits32(v.imm))) {
    i.x = v.ty - 2;
    p.setB(i, p.fn.const(i.x, v.imm));
  }
  return i;
}

const MOST_BYTES_IN_PLACE: i64 = 256n;

function call(p: Pass, i: Ins): Ins {
  if ((i.fl & Fl.Direct) === 0) {
    if (i.a.op !== Op.Global || i.a.imm !== 0n || i.a.x === 0 || (p.world.link.syms[i.a.x].fl & G_DEFINED) === 0) return i;
    i.x = i.a.x;
    i.n = 0;
    i.fl = (i.fl & ~(Fl.Reads | Fl.Writes)) | Fl.Direct | p.world.effects[i.x];
  }
  const what = p.world.library[i.x];
  if (what < Library.Memcpy || what > Library.Memcmp || i.args.length !== 3 || !i.args[2].isConst) return i;
  const [to, from, size] = [i.args[0], i.args[1], i.args[2].imm];
  if (size === 0n) return what === Library.Memcmp ? p.fn.int(0) : to;
  if (size < 0n || size > MOST_BYTES_IN_PLACE || what === Library.Memcmp || (what === Library.Memset && !from.isConst)) return i;
  if (what === Library.Memmove) {
    if (size > 64n) return i;
    const piece = Math.min(1 << (31 - Math.clz32(int(size))), 16),
      mt = unsignedOf(piece),
      loaded: Ins[] = [];
    const place = (k: int): i64 => i64(Math.min(k * piece, int(size) - piece));
    for (let k = 0; k * piece < int(size); k++) loaded.push(insertBefore(i, p.fn.load(mt, from, place(k), 0)));
    for (let k = 0; k < loaded.length; k++) insertBefore(i, p.fn.store(mt, to, place(k), loaded[k], 0));
    return to;
  }
  // By then, such have been taken apart.
  if (p.walk === Walk.Last) return i;
  const it = insertBefore(i, what === Library.Memcpy ? p.fn.make2(Op.Copy, Ty.Void, to, from) : p.fn.make1(Op.Fill, Ty.Void, to));
  it.imm = size;
  it.x = what === Library.Memcpy ? 0 : int(from.imm & 255n);
  it.fl = what === Library.Memcpy ? Fl.Reads | Fl.Writes : Fl.Writes;
  return to;
}

/** What one instruction can move is a load and a store. */
function copy(p: Pass, i: Ins): Ins {
  const size = int(i.imm);
  if (size === 0 || (i.op === Op.Copy && i.a === i.b)) {
    drop(i);
    return i;
  }
  let before = i.op === Op.Copy ? i.prev : null;
  while (before !== null && !before.writes) before = before.prev;
  if (before?.op === Op.Fill && before!.a === i.b && before!.imm >= i.imm) {
    i.x = before!.x;
    return p.change(i, Op.Fill, i.a, null, i.fl & ~Fl.Reads);
  }
  if (size > 8 || (size & (size - 1)) !== 0) return i;
  const mt = unsignedOf(size);
  const value = i.op === Op.Copy ? p.value(p.fn.load(mt, i.b, 0n, 0)) : p.fn.const(size === 8 ? Ty.I64 : Ty.I32, inEachByte(i.x));
  p.change(i, Op.Store, i.a, value, Fl.Writes);
  i.x = mt;
  i.imm = 0n;
  return i;
}

function fillsAllBytes(i: Ins): boolean {
  let filled = 0;
  for (let v = i; v.op === Op.Lanes && v.x === i.x && v.y === i.y && v.b === i.b; v = v.a) filled |= 1 << int(v.imm);
  return filled === 0xffff;
}

/** A factor of one or two bits, in lanes of 32 */
function timesLittle(p: Pass, i: Ins): Ins {
  const factor = i.b.imm & 0xffffffffn;
  const rest = factor & (factor - 1n);
  if (factor === 0n || inEachLane(32, factor) !== i.b.imm || (rest & (rest - 1n)) !== 0n) return i;
  const made = (it: Ins, code: int, shape: int, imm: int): Ins => {
    [it.x, it.y, it.imm] = [code, shape, i64(imm)];
    return p.value(it);
  };
  const shifted = (by: int): Ins => (by === 0 ? i.a : made(p.fn.make1(Op.Lanes, i.ty, i.a), P | 0x72, Shape.Shift, by | (6 << 8)));
  const first = shifted(ctz64(u64(factor)));
  return rest === 0n ? first : made(p.fn.make2(Op.Lanes, i.ty, first, shifted(ctz64(u64(rest)))), P | 0xfe, Shape.Commutes, 0);
}

function lanes(p: Pass, i: Ins): Ins {
  const [a, b, opcode] = [i.a, i.b, i.x & 0x3ff];
  if ((i.y & Shape.InMemory) !== 0) return i;
  if (opcode === 0x320 && (i.y & Shape.Inserts) !== 0 && i.ty === Ty.V128 && fillsAllBytes(i)) return inAllBytes(p, b);
  const is = (v: Ins, bits: i64): boolean => v.op === Op.FConst && v.x === 0 && v.imm === bits;
  const less = i.y === (Shape.Imm8 | Shape.Inserts) && i.ty === Ty.V128 ? withoutCovered(p, i) : i;
  if (less !== i) return less;
  const size = i.x === extracting(8) ? 8 : i.x === extracting(4) ? 4 : 0;
  const found = size > 0 && (i.y & Shape.Extracts) !== 0 ? insertedAt(a, Math.imul(int(i.imm & 3n), size) & 15, size) : null;
  if (found !== null) return found;
  if (takesSecond(i) && isSecond(p, a)) return a.args[1];
  if (takesSecond(i) && a.op === Op.FConst) return p.fn.const(Ty.I64, a.x === 0 ? a.imm : p.fn.uppers[a.x]);
  if (takesSecond(i) && isOnlyLoaded(a) && a.ty === Ty.V128 && fits32(a.imm + 8n)) return loadPart(a, Ty.I64, 8n);
  if (i.n !== 2 || (i.y & (Shape.Masked | Shape.Compares)) !== 0) return foldMasked(p, i);
  if (opcode === 0x322 && i.imm === 0n && (is(a, 0n) || a.op === Op.Undef)) {
    i.x = (i.x & ~0x3ff) | 0x16e;
    i.y = 0;
    return p.change(i, i.op, b, null);
  }
  if ((i.y & Shape.Commutes) !== 0 && b.op !== Op.FConst && (a.op === Op.FConst || a.id > b.id)) return p.change(i, i.op, b, a);
  const [isAnd, isOr, isXor] = [
    opcode === 0x1db || opcode === 0x154,
    opcode === 0x1eb || opcode === 0x156,
    opcode === 0x1ef || opcode === 0x157,
  ];
  const isSum = (opcode >= 0x1f8 && opcode <= 0x1fe) || opcode === 0x1d4;
  if (a === b && (isAnd || isOr)) return a;
  if (a === b && isXor) return p.fn.float(Op.FConst, i.ty, 0, 0n);
  if (is(b, 0n) && (isAnd || isOr || isXor || isSum)) return isAnd ? b : a;
  if (is(a, 0n) && isSum && (i.y & Shape.Commutes) !== 0) return b;
  if (i.x === (P38 | 0x40) && b.op === Op.FConst && b.x === 0 && i.ty !== Ty.V512) return timesLittle(p, i);
  if (is(b, -1n) && (isAnd || isOr)) return isAnd ? a : b;
  if (a.op !== Op.FConst || b.op !== Op.FConst || !(isAnd || isOr || isXor)) return foldMasked(p, i);
  const joined = (x: i64, y: i64): i64 => (isAnd ? x & y : isOr ? x | y : x ^ y);
  return p.fn.vector(joined(a.imm, b.imm), joined(upperOf(p, a), upperOf(p, b)), i.ty);
}

const upperOf = (p: Pass, v: Ins): i64 => (v.x === 0 ? v.imm : p.fn.uppers[v.x]);

function knownBlocks(p: Pass, i: Ins): Ins {
  const a = i.args[0];
  if (a.op === Op.FConst) return p.fn.vector(a.imm, upperOf(p, a), i.ty);
  if (a.op !== Op.Load || a.x !== Ty.V128 || a.writes || a.a.op !== Op.Global || !p.world.holds(a.a.x, a.imm, 16)) return i;
  const [low, high] = [bitsAt(p, a, 8), bitsAt(p, a, 16, 8)];
  return low === null || high === null ? i : p.fn.vector(low, high, i.ty);
}

const FROM_INTEGERS = Feature.Avx512 | Feature.Avx512bw;

function instruction(p: Pass, i: Ins): Ins {
  const words = p.world.link.patterns.words;
  const effects = words[i.x + 2];
  if (isSecond(p, i) && takesSecond(i.args[1]) && i.args[1].a === firstFrom(i.args[0])) return i.args[1].a;
  if (repeatsBlock(p, i)) return knownBlocks(p, i);
  const isKnown = (v: Ins): boolean => v.ty <= Ty.F64 && (v.isConst || v.op === Op.FConst);
  if ((effects & MEANING) === MEANS_FIRST && i.ty === Ty.V128 && isKnown(i.args[0]))
    return p.fn.vector(wrapI64(wrapU64(i.args[0].imm) & lowBits(8 << ((effects >>> SHIFT_OF_SIZE) & 3))), 0n);
  if ((effects & MEANING) === MEANS_SPLAT && (i.args[0].isConst || i.args[0].op === Op.FConst))
    return p.fn.float(Op.FConst, i.ty, 0, inEachLane(8 << ((effects >>> SHIFT_OF_SIZE) & 3), i.args[0].imm));
  if ((effects & MEANING) === MEANS_SPLAT && i.args[0].isInt) {
    const [lane, v] = [(effects >>> SHIFT_OF_SIZE) & 3, i.args[0]];
    const whole = v.op === Op.And && lane < 2 && v.b.is(lane === 0 ? 255n : 65535n) ? v.a : v;
    if ((p.fn.features & FROM_INTEGERS) === FROM_INTEGERS) return inAllLanes(p, i.ty, lane, whole);
    if (lane < 2 && whole.op === Op.Load && whole.uses === 1 && (p.fn.features & Feature.Avx2) !== 0)
      return inAllNarrowLanes(p, i.ty, lane, whole);
    if (lane === 0 && v.ty === Ty.I32 && (p.fn.features & (Feature.Sse4 | Feature.Avx | Feature.Arm64)) === Feature.Sse4)
      return inAllBytes(p, whole);
  }
  const first = i.x + WORDS_OF_PATTERN + (words[i.x + 3] & 0xffff);
  return i.isPure &&
    i.args.every((v, k) => v.op === Op.Undef || ((words[first + k] & H_NUMBER) !== 0 && v.isConst)) &&
    i.args.some(v => v.op === Op.Undef)
    ? p.fn.undef(i.ty)
    : i;
}

export function fold(p: Pass, i: Ins): Ins {
  if (
    (i.a.op === Op.Or ? i.a.a : i.a).op === Op.Lanes &&
    i.a.isInt &&
    ((i.op >= Op.And && i.op <= Op.Xor) || i.op === Op.Not || i.op === Op.Cmp)
  ) {
    const it = foldBits(p, i);
    if (it !== i) return it;
  }
  if (i.op >= Op.Add && i.op <= Op.UMulHi) {
    if (!i.isInt) return foldFloat(p, i);
    if (i.a.op === Op.Bitcast && i.b.op === Op.Bitcast && (i.op === Op.And || i.op === Op.Or) && oneWayOf(p, i) !== i)
      return oneWayOf(p, i);
    if (i.a.op === Op.Undef) p.setA(i, p.fn.const(i.ty, 0n));
    if (i.b.op === Op.Undef) p.setB(i, p.fn.const(i.b.ty, i.op >= Op.Div && i.op <= Op.UMod ? 1n : 0n));
    return foldInteger(p, i);
  }
  switch (i.op) {
    case Op.Cmp:
      return i.a.op === Op.Undef || i.b.op === Op.Undef ? p.fn.int(0) : foldCompare(p, i);
    case Op.Overflows:
      return foldOverflows(p, i);
    case Op.Select:
      return select(p, i);
    case Op.FMin:
    case Op.FMax:
      return extreme(p, i);
    case Op.Load:
      return load(p, i);
    case Op.Store:
      return store(p, i);
    case Op.Prefetch:
      address(p, i);
      return i;
    case Op.Call:
      return call(p, i);
    case Op.Copy:
    case Op.Fill:
      return copy(p, i);
    case Op.Lanes:
      return lanes(p, i);
    case Op.Lookup:
      return i.a.isConst && i.a.imm >= 0n && i.a.imm < i64(i.args.length) ? i.args[int(i.a.imm)] : i;
    case Op.Insn:
      return instruction(p, i);
    case Op.Opaque:
      return i.a.op === Op.Opaque ? i.a : i;
    case Op.Result: {
      // It has to follow what it is the result of, which may be another by now.
      let k = i.a.next!;
      while (k.op === Op.Result && k.x !== i.x) k = k.next!;
      return k.op === Op.Result ? k : insertBefore(k, p.fn.clone(i));
    }
  }
  return i.op >= Op.Neg && i.op <= Op.CtzOrAll ? unary(p, i) : i;
}
