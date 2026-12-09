// What each operation becomes in lanes.
import { clz64, ctz64, i64, int, u64, wrapI64 } from "dough";
import { MEANING, MEANS_FUNCTION, SHIFT_OF_SIZE } from "../all.ts";
import { isPowerOfTwo, reciprocal } from "./fold.ts";
import { Idiom, idiomOf, Kind } from "./idioms.ts";
import { Block, Cc, Ins, Op, ROUNDS, Ty } from "./ir.ts";
import { knownOf, SWAPPED } from "./known.ts";
import * as N from "./arm64/neon.ts";
import { logOf, P, P38, P3A, Shape } from "./lanes.ts";
import { Code } from "./machine.ts";
import { bitsAt, lanesFor, Packing, Rows, widthOf } from "./rows.ts";

/** How `roundps` rounds for `floor`, `ceil`, `trunc`, `rint`, `nearbyint` and `roundeven`. */
/** As the first lane of a vector. */
const isRounded = (v: Ins): boolean =>
  v.op === Op.Bitcast &&
  v.a.op === Op.Lanes &&
  v.a.x === (P3A | (v.ty === Ty.F32 ? 8 : 9)) &&
  v.a.a.op === Op.Bitcast &&
  v.a.a.a.ty === v.ty;
const ROUNDINGS = [9, 10, 11, 4, 12, 8];
const F3 = Code.Sse | Code.X0f | Code.Pf3;
const jointly = (a: Ins, b: Ins, at: Block): int =>
  Math.min(Math.max(lanesFor(a, at, true), lanesFor(b, at, true)), Math.max(lanesFor(a, at, false), lanesFor(b, at, false)));
const isBool = (v: Ins, at: Block): boolean => v.isInt && knownOf(v, at).highU <= 1n;

export const priceOfQuotient = (ty: Ty, bytes: int): int => ((ty === Ty.F32 ? 10 : ty === Ty.F64 ? 14 : 20) * (bytes > 16 ? 3 : 2)) >> 1;

/** All ones where something holds, or where it does not. */
export class Mask {
  constructor(
    readonly v: Ins,
    readonly isInverted: boolean,
  ) {}

  get not(): Mask {
    return new Mask(this.v, !this.isInverted);
  }
}

export abstract class Widener extends Rows {
  private readonly arrivals = new Map<Ins, int>();
  private readonly idioms = new Map<Ins, Idiom>();
  private readonly masks = new Map<string, Mask>();
  /** Numbers that become integers of 32 bits where it counts. */
  private readonly small = new Set<Ins>();

  abstract effectsOf(pattern: Ins): u32;
  /** Of a phi where ways meet. */
  abstract meet(phi: Ins, bits: int, k: int): Ins;

  /** Numbers for which nothing goes on unless they become integers of 32 bits. */
  private readonly tested = new Set<Ins>();

  /** The answer in lanes of 32 bits, if it asks whether a number fits 64: what does not fit 32 is taken not to. */
  isTooLarge(c: Ins, isIfHolds: boolean, k: int): Mask | null {
    if (c.op !== Op.Cmp || c.x !== (isIfHolds ? Cc.Eq : Cc.Ne) || !c.b.is(-0x8000000000000000n) || this.isArm64) return null;
    if (c.a.op !== Op.F2I || c.a.x !== 0 || c.a.a.ty > Ty.F64 || !this.changes(c.a)) return null;
    this.tested.add(c.a);
    return new Mask(this.compare(Cc.Eq, 32, this.part(c.a, 32, k), this.all(32, 0x80000000n)), !isIfHolds);
  }

  forgetMasks(): void {
    this.masks.clear();
  }

  arrives(v: Ins): int {
    if (!this.changes(v) || v.op === Op.Cmp || (v.op === Op.Insn && v.isInt) || this.stepOf(v) !== 0n) return 0;
    if (v.op === Op.Load) return bitsAt(v);
    if (!v.isInt) return widthOf(v);
    if (v.op === Op.Phi && v.block === this.loop.head) return this.own.get(v) ?? 0;
    if (!this.arrivals.has(v)) {
      let most = 0;
      if (v.op === Op.Phi) for (const it of v.args) most = Math.max(most, this.arrives(it));
      else if (v.op === Op.Select) most = Math.max(this.arrives(v.b), this.arrives(v.c));
      else if (v.op === Op.Ext) most = Math.min(this.arrives(v.a), Math.max(bitsAt(v), this.lowestArrive(v.a, 4)));
      else most = v.op === Op.F2I ? 32 : Math.max(this.arrives(v.a), v.n > 1 ? this.arrives(v.b) : 0);
      const whole = Math.min(lanesFor(v, v.block, true), lanesFor(v, v.block, false));
      const usual = most === 0 ? 0 : Math.min(widthOf(v), Math.max(most, whole));
      this.arrivals.set(v, idiomOf(v, 64, it => this.arrives(it))?.bits ?? usual);
    }
    return this.arrivals.get(v)!;
  }

  /** The same, if only the lowest bits count. */
  private lowestArrive(v: Ins, depth: int): int {
    const keeps = v.op === Op.Add || v.op === Op.Sub || (v.op >= Op.And && v.op <= Op.Xor);
    if (!keeps || depth === 0 || !this.changes(v)) return this.arrives(v);
    return Math.max(this.lowestArrive(v.a, depth - 1), this.lowestArrive(v.b, depth - 1));
  }

  /** In which lanes it is made. Everything that uses it has asked. */
  decide(i: Ins): int {
    const [needed, at, arrives] = [this.needed.get(i)!, i.block, this.arrives(i)];
    if (i.op === Op.Load || !i.isInt) return arrives;
    const idiom = idiomOf(i, needed, v => this.arrives(v));
    if (idiom !== null) this.idioms.set(i, idiom);
    else this.idioms.delete(i);
    if (idiom !== null) return idiom.bits;
    let bits = arrives === 0 ? needed : Math.min(needed, arrives);
    if (i.op >= Op.Add && i.op <= Op.Xor) bits = Math.max(bits, Math.min(this.arrives(i.a), this.arrives(i.b)));
    if (i.op === Op.Select) bits = Math.max(bits, Math.min(this.arrives(i.b), this.arrives(i.c)));
    if (i.op >= Op.Div && i.op <= Op.UMod)
      return i.b.isConst ? Math.max(bits, 16, lanesFor(i.a, at, i.op === Op.Div || i.op === Op.Mod)) : widthOf(i);
    if (i.op === Op.F2I) return this.isArm64 && i.ty === Ty.I64 && i.x === 0 ? 64 : 32;
    if (i.op === Op.Rol || i.op === Op.Ror) return widthOf(i);
    if (i.op === Op.Clz || i.op === Op.ClzOrAll) return widthOf(i.a);
    if (i.op === Op.Bswap) return bitsAt(i);
    if (i.op === Op.Popcnt) return lanesFor(i.a, at, false);
    if (i.op < Op.Shl || i.op > Op.Sar) return bits;
    if (this.changes(i.b)) return Math.max(bits, i.op === Op.Shl ? 32 : widthOf(i));
    const least = i.b.isConst ? 8 : 16;
    if (i.op === Op.Shl) return Math.max(bits, least);
    const whole = Math.max(lanesFor(i.a, at, !this.isLogical(i)), least, Math.min(this.arrives(i.a), widthOf(i)));
    return arrives === 0 ? Math.max(whole, needed) : whole;
  }

  hasSign(v: Ins, bits: int): boolean {
    return this.idioms.get(v)?.hasSign ?? lanesFor(v, v.block, false) > bits;
  }

  private isLogical(i: Ins): boolean {
    return i.op === Op.Shr || knownOf(i.a, i.block).low >= 0n;
  }

  both(op: Op, a: Mask, b: Mask): Mask {
    if (op === Op.Xor) return new Mask(this.logic(op, a.v, b.v), a.isInverted !== b.isInverted);
    if (op === Op.Or) return this.both(Op.And, a.not, b.not).not;
    if (a.isInverted === b.isInverted) return new Mask(this.logic(a.isInverted ? Op.Or : Op.And, a.v, b.v), a.isInverted);
    return new Mask(a.isInverted ? this.two(P | 0xdf, a.v, b.v) : this.two(P | 0xdf, b.v, a.v), false);
  }

  /** Where it is not zero. */
  mask(c: Ins, at: Block, bits: int, k: int): Mask {
    const key = `${c.id} ${bits} ${k}`;
    if (!this.masks.has(key)) this.masks.set(key, this.test(c, at, bits, k));
    return this.masks.get(key)!;
  }

  private test(c: Ins, at: Block, bits: int, k: int): Mask {
    const isInside = this.changes(c);
    if (isInside && c.op >= Op.And && c.op <= Op.Xor && isBool(c.a, at) && isBool(c.b, at))
      return c.op === Op.Xor && c.b.is(1n)
        ? this.mask(c.a, at, bits, k).not
        : this.both(c.op, this.mask(c.a, at, bits, k), this.mask(c.b, at, bits, k));
    if (isInside && c.op === Op.Select && c.b.isConst && c.c.isConst && c.b.is(0n) !== c.c.is(0n))
      return c.c.is(0n) ? this.mask(c.a, at, bits, k) : this.mask(c.a, at, bits, k).not;
    if (isInside && c.op === Op.Cmp && c.x <= Cc.Ne && c.b.is(0n) && c.a.op !== Op.Load && isBool(c.a, at) && this.arrives(c.a) === 0)
      return c.x === Cc.Ne ? this.mask(c.a, at, bits, k) : this.mask(c.a, at, bits, k).not;
    const isTest = isInside && c.op === Op.Cmp;
    const [a, b] = [isTest ? c.a : c, isTest ? c.b : this.fn.const(c.ty, 0n)];
    if (a.ty > Ty.F64) return new Mask(this.giveUp(), false);
    if (isTest) at = c.block;
    const arrives = Math.max(this.arrives(a), this.arrives(b));
    const width = !a.isInt ? widthOf(a) : Math.max(jointly(a, b, at), arrives === 0 ? Math.min(bits, widthOf(a)) : arrives);
    if (bits < width) {
      let isInverted = false;
      const wider = (n: int): Ins => {
        const it = this.mask(c, at, bits * 2, n);
        isInverted = it.isInverted;
        return it.v;
      };
      const v = this.joined(bits, k, wider, (low, high) => this.pack(bits, true, low, high));
      return new Mask(v, isInverted);
    }
    if (bits > width) {
      const [size, it] = [this.bytesIn(bits) >> 1, this.mask(c, at, bits >> 1, this.count(bits) > this.count(bits >> 1) ? k >> 1 : k)];
      const isUpper = this.count(bits) > this.count(bits >> 1) && (k & 1) === 1;
      if (size === 16) return new Mask(this.extend(true, bits >> 1, bits, this.half(it.v, isUpper ? 1 : 0), Ty.V256), it.isInverted);
      return new Mask(this.two(P | ((isUpper ? 0x68 : 0x60) + logOf(bits >> 1)), it.v, it.v), it.isInverted);
    }
    let cc: int = isTest ? c.x : Cc.Ne;
    const [x, y] = [this.part(a, bits, k), this.part(b, bits, k)];
    if (!a.isInt) return new Mask(this.compareNumbers(a.ty, cc, x, y), false);
    const isInverted = cc === Cc.Ne || cc === Cc.Ge || cc === Cc.Le || cc === Cc.Ae || cc === Cc.Be;
    if (isInverted) cc ^= 1;
    const swaps = cc === Cc.Lt || cc === Cc.B;
    if (swaps) cc = SWAPPED[cc];
    const fitSigned = Math.max(lanesFor(a, at, true), lanesFor(b, at, true)) <= bits;
    if (cc === Cc.Gt && !fitSigned) cc = Cc.A;
    else if (cc === Cc.A && fitSigned && knownOf(a, at).low >= 0n && knownOf(b, at).low >= 0n) cc = Cc.Gt;
    const [one, other] = swaps ? [y, x] : [x, y];
    if (cc !== Cc.A || bits === 64 || this.isArm64) return new Mask(this.compare(cc, bits, one, other), isInverted);
    return new Mask(this.compare(Cc.Eq, bits, this.extreme(true, false, bits, one, other), one), !isInverted);
  }

  select(mask: Mask, yes: Ins, no: Ins, bits: int): Ins {
    return mask.isInverted ? this.choose(mask.v, no, yes, bits < 32) : this.choose(mask.v, yes, no, bits < 32);
  }

  anyExtreme(isLeast: boolean, isSigned: boolean, bits: int, a: Ins, b: Ins): Ins {
    if (bits < 64) return this.extreme(isLeast, isSigned, bits, a, b);
    return this.choose(this.compare(isSigned ? Cc.Gt : Cc.A, 64, a, b), isLeast ? b : a, isLeast ? a : b, false);
  }

  anyProduct(bits: int, a: Ins, b: Ins): Ins {
    if (bits === 16 || bits === 32) return this.product(bits, a, b, -1);
    if (bits === 8 && this.isArm64) return this.native(N.multiplying(0), a, b);
    if (bits === 8) {
      const odd = this.product(16, this.shift(Op.Shr, 16, a, 8), this.logic(Op.And, b, this.same(16, 0xff00n, a.ty)), -1);
      return this.logic(Op.Or, this.logic(Op.And, this.product(16, a, b, -1), this.same(16, 255n, a.ty)), odd);
    }
    const across = (x: Ins, y: Ins): Ins => this.product(64, this.shift(Op.Shr, 64, x, 32), y, 0);
    const upper = this.shift(Op.Shl, 64, this.integers(Op.Add, 64, across(a, b), across(b, a)), 32);
    return this.integers(Op.Add, 64, this.product(64, a, b, 0), upper);
  }

  /** The upper halves of the products. */
  high(bits: int, isSigned: boolean, a: Ins, b: Ins): Ins {
    const long = N.longProduct(logOf(bits)) | (isSigned ? 0 : N.U);
    if (this.isArm64) return this.native(N.unzipping(logOf(bits), 1), this.native(long, a, b), this.native(N.Q | long, a, b));
    if (bits === 16) return this.two(P | (isSigned ? 0xe5 : 0xe4), a, b, Shape.Commutes);
    const odd = (v: Ins): Ins => (v.op === Op.FConst && v === this.same(32, v.imm, v.ty) ? v : this.words(v, 0xf5));
    const even = this.words(this.product(64, a, b, isSigned ? 1 : 0), 0xf5);
    const others = this.product(64, odd(a), odd(b), isSigned ? 1 : 0);
    return this.two(Code.Sse | Code.X0f3a | Code.P66 | 0x0c, even, others, Shape.Imm8, 0xaa);
  }

  private moved(op: Op, bits: int, a: Ins, by: int): Ins {
    if (by === 0) return a;
    if (op !== Op.Sar || bits === 16 || bits === 32 || this.isArm64) return this.shift(op, bits, a, by);
    by = Math.min(by, bits - 1);
    const sign = this.same(bits, wrapI64(i64(1) << i64(bits - 1 - by)), a.ty);
    return this.integers(Op.Sub, bits, this.logic(Op.Xor, this.shift(Op.Shr, bits, a, by), sign), sign);
  }

  private shifted(i: Ins, bits: int, k: int): Ins {
    const [op, a, most] = [i.op === Op.Sar && this.isLogical(i) ? Op.Shr : i.op, this.part(i.a, bits, k), widthOf(i) - 1];
    if (i.b.isConst) return this.moved(op, bits, a, int(i.b.imm) & most);
    if (this.isArm64) {
      // The lowest byte of a lane counts.
      const left = (by: Ins): Ins => (op === Op.Shl ? by : this.integers(Op.Sub, 8, this.all(8, 0n), by));
      const inLanes = (): Ins => (bits === 64 ? this.extended(i.b, 32, 64, false, k) : this.part(i.b, bits, k));
      const by = this.changes(i.b)
        ? left(this.logic(Op.And, inLanes(), this.all(8, i64(most))))
        : this.aheadOfLoop(() => left(this.spread(8, this.put(this.fn.make2(Op.And, Ty.I32, this.fixed(i.b), this.fn.int(most))))));
      return this.native(N.shiftingBy(logOf(bits)) | (op === Op.Sar ? 0 : N.U), a, by);
    }
    if (this.changes(i.b)) {
      if (this.room < 32 || (op === Op.Sar && bits === 64)) return this.giveUp();
      let by = bits === 64 ? this.extended(i.b, 32, 64, false, k) : this.part(i.b, bits, k);
      if (knownOf(i.b, i.block).highU > u64(most)) by = this.logic(Op.And, by, this.all(bits, i64(most)));
      return this.two(P38 | (op === Op.Shl ? 0x47 : op === Op.Shr ? 0x45 : 0x46) | (bits === 64 ? Code.Wide : 0), a, by);
    }
    const by = this.aheadOfLoop(() =>
      this.as(Ty.V128, this.as(Ty.F32, this.put(this.fn.make2(Op.And, Ty.I32, this.fixed(i.b), this.fn.int(most))))),
    );
    if (op !== Op.Sar || bits < 64) return this.shiftBy(op, bits, a, by);
    const sign = this.aheadOfLoop(() => this.shiftBy(Op.Shr, 64, this.all(64, -0x8000000000000000n), by));
    return this.integers(Op.Sub, 64, this.logic(Op.Xor, this.shiftBy(Op.Shr, 64, a, by), sign), sign);
  }

  private quotient(i: Ins, bits: int, a: Ins, d: u64): Ins {
    const log = 63 - clz64(d);
    if (i.op === Op.UDiv || i.op === Op.UMod) {
      const width = 64 - clz64(knownOf(i.a, i.block).highU);
      for (let more = 0; more <= log; more++) {
        const [m, error] = reciprocal(bits, more, d);
        if (64 - clz64(error - 1n) + width <= bits + more)
          return this.moved(Op.Shr, bits, this.high(bits, false, a, this.all(bits, i64(m))), more);
      }
      const high = this.high(bits, false, a, this.all(bits, i64(reciprocal(bits, log + 1, d)[0])));
      const between = this.shift(Op.Shr, bits, this.integers(Op.Sub, bits, a, high), 1);
      return this.moved(Op.Shr, bits, this.integers(Op.Add, bits, between, high), log);
    }
    if (isPowerOfTwo(d)) {
      const up = this.shift(Op.Shr, bits, this.moved(Op.Sar, bits, a, log === 1 ? 0 : bits - 1), bits - log);
      return this.shift(Op.Sar, bits, this.integers(Op.Add, bits, a, up), log);
    }
    let more = 0;
    while (more < log && 64 - clz64(reciprocal(bits, more, d)[1] - 1n) > more + 1) more++;
    const m = i64(reciprocal(bits, more, d)[0]);
    const high = this.high(bits, true, a, this.all(bits, m));
    const whole = m >> i64(bits - 1) !== 0n ? this.integers(Op.Add, bits, high, a) : high;
    return this.integers(Op.Add, bits, this.moved(Op.Sar, bits, whole, more), this.shift(Op.Shr, bits, a, bits - 1));
  }

  /** Numbers that have digits to spare give the right quotient. */
  private dividedAsNumbers(i: Ins, k: int): Ins {
    const isSigned = i.op === Op.Div || i.op === Op.Mod;
    const most = Math.max(lanesFor(i.a, i.block, isSigned), lanesFor(i.b, i.block, isSigned));
    if (i.ty === Ty.I64 || (most > 16 && !isSigned)) return this.giveUp();
    const number = (v: Ins): Ins => this.one(Code.Sse | Code.X0f | 0x5b, this.part(v, 32, k));
    const long = (v: Ins, n: int): Ins => this.one(F3 | 0xe6, this.piece(v, 32, 64, n), 0, 0, this.typeOf(64));
    this.price += most > 16 ? priceOfQuotient(Ty.F64, this.bytesIn(64)) * 2 : priceOfQuotient(Ty.F32, this.bytesIn(32));
    const q =
      most > 16
        ? this.shorter(P | 0xe6, n => this.numbers(Op.Div, Ty.F64, long(i.a, n), long(i.b, n)), k)
        : this.one(F3 | 0x5b, this.numbers(Op.Div, Ty.F32, number(i.a), number(i.b)));
    return i.op <= Op.UDiv ? q : this.integers(Op.Sub, 32, this.part(i.a, 32, k), this.product(32, q, this.part(i.b, 32, k), -1));
  }

  private divided(i: Ins, bits: int, k: int): Ins {
    if (!i.b.isConst) return this.dividedAsNumbers(i, k);
    if (bits === 64 || !i.b.isConst || i.b.imm < 2n || i.b.imm >= i64(1) << i64(bits - 1)) return this.giveUp();
    const a = this.part(i.a, bits, k);
    const q = this.quotient(i, bits, a, u64(i.b.imm));
    return i.op <= Op.UDiv ? q : this.integers(Op.Sub, bits, a, this.times(bits, q, i.b.imm));
  }

  private times(bits: int, a: Ins, by: i64): Ins {
    const near = (v: u64): boolean => v > 0n && isPowerOfTwo(v);
    const moved = (v: u64): Ins => this.moved(Op.Shl, bits, a, ctz64(v));
    if (bits !== 16 && by > 0n && (bits === 64 || by < 0x40000000n)) {
      const n = u64(by);
      if (near(n)) return moved(n);
      if (near(n - 1n)) return this.integers(Op.Add, bits, moved(n - 1n), a);
      if (near(n + 1n)) return this.integers(Op.Sub, bits, moved(n + 1n), a);
    }
    return this.anyProduct(bits, a, this.all(bits, by));
  }

  private multiplied(i: Ins, bits: int, k: int): Ins {
    const [a, b, at] = [i.a, i.b, i.block];
    const isHalf = Math.max(lanesFor(a, at, true), lanesFor(b, at, true)) <= bits >> 1;
    if (bits === 32 && isHalf && !this.isArm64) {
      const isPlain = (v: Ins): boolean => knownOf(v, at).low >= 0n;
      const low = (v: Ins): Ins => (this.arrives(v) === 16 ? this.extended(v, 16, 32, false, k) : this.part(v, 32, k));
      if (b.isConst) return this.two(P | 0xf5, low(a), this.all(32, b.imm & 0xffffn), Shape.Commutes);
      if (isPlain(a) || isPlain(b) || this.arrives(a) === 16 || this.arrives(b) === 16)
        return this.two(P | 0xf5, low(a), low(b), Shape.Commutes);
    }
    if (bits === 64 && (isHalf || Math.max(lanesFor(a, at, false), lanesFor(b, at, false)) <= 32))
      return this.product(64, this.part(a, 64, k), this.part(b, 64, k), isHalf ? 1 : 0);
    return b.isConst ? this.times(bits, this.part(a, bits, k), b.imm) : this.anyProduct(bits, this.part(a, bits, k), this.part(b, bits, k));
  }

  private saidShortly(it: Idiom, k: int): Ins {
    const bits = it.bits;
    const how = it.isSigned ? Packing.Signed : Packing.Unsigned;
    if (it.kind === Kind.Packed) return this.narrowed(m => this.part(it.a, it.by, m), it.by, bits, how, k);
    const limited = (m: int): Ins => this.two(P | (it.c.op === Op.Add ? 0xed : 0xe9), this.part(it.a, 16, m), this.part(it.b, 16, m));
    if (it.kind === Kind.PackedTwice) return this.narrowed(limited, 16, bits, how, k);
    const [a, b, n] = [this.part(it.a, bits, k), this.part(it.b, bits, k), logOf(bits)];
    const below = (x: Ins, y: Ins): Ins => this.two(P | (0xd8 + n), x, y);
    switch (it.kind) {
      case Kind.Least:
      case Kind.Most:
        return this.anyExtreme(it.kind === Kind.Least, it.isSigned, bits, a, b);
      case Kind.Between:
        return this.anyExtreme(true, it.isSigned, bits, this.anyExtreme(false, it.isSigned, bits, a, b), this.part(it.c, bits, k));
      case Kind.Magnitude:
        return this.one(P38 | (0x1c + n), a);
      case Kind.Distance:
        if (this.isArm64 && bits < 64) return this.native(N.ofTwo(14, n) | (it.isSigned ? 0 : N.U), a, b);
        if (!it.isSigned && bits < 32) return this.logic(Op.Or, below(a, b), below(b, a));
        return this.integers(Op.Sub, bits, this.extreme(false, it.isSigned, bits, a, b), this.extreme(true, it.isSigned, bits, a, b));
      case Kind.LimitedSum:
        return this.two(P | ((it.isSigned ? 0xec : 0xdc) + n), a, b, Shape.Commutes);
      case Kind.LimitedDifference:
        return it.isSigned ? this.two(P | (0xe8 + n), a, b) : below(a, b);
      case Kind.Average:
        return this.two(P | (0xe0 + n * 3), a, b, Shape.Commutes);
      case Kind.AverageDown: {
        if (this.isArm64 && bits < 64) return this.native(N.ofTwo(0, n) | (it.isSigned ? 0 : N.U), a, b);
        const half = this.moved(it.isSigned ? Op.Sar : Op.Shr, bits, this.logic(Op.Xor, a, b), 1);
        return this.integers(Op.Add, bits, this.logic(Op.And, a, b), half);
      }
      case Kind.Middle: {
        const upper = this.shift(Op.Shl, 16, this.high(16, it.isSigned, a, b), 16 - it.by);
        return this.logic(Op.Or, upper, this.shift(Op.Shr, 16, this.product(16, a, b, -1), it.by));
      }
      case Kind.High:
        return this.moved(it.isSigned ? Op.Sar : Op.Shr, bits, this.high(bits, it.isSigned, a, b), it.by);
    }
    return this.two(P38 | 0x0b, a, b, Shape.Commutes);
  }

  /** The integer goes where a large number has its last digits. */
  private fromLong(a: Ins, at: Block, k: int): Ins {
    const [v, known, middle] = [this.part(a, 64, k), knownOf(a, at), this.all(64, 0x4338000000000000n)];
    if (this.isArm64) return this.native(N.toNumbers(1), v);
    if (known.low > -0x8000000000000n && known.high < 0x8000000000000n)
      return this.numbers(Op.Sub, Ty.F64, this.integers(Op.Add, 64, v, middle), middle);
    const upper = this.logic(Op.Xor, this.shift(Op.Shr, 64, v, 32), this.all(64, 0x4530000080000000n));
    const lower = this.two(P3A | 0x0c, v, this.all(64, 0x4330000000000000n), Shape.Imm8, 0xaa);
    return this.numbers(Op.Add, Ty.F64, this.numbers(Op.Sub, Ty.F64, upper, this.all(64, 0x4530000080100000n)), lower);
  }

  private toNumber(i: Ins, k: int): Ins {
    const [a, at, ty] = [i.a, i.block, this.typeOf(widthOf(i))];
    const isSigned = lanesFor(a, at, true) <= 32;
    if (!isSigned && lanesFor(a, at, false) > 32) return i.ty === Ty.F64 ? this.fromLong(a, at, k) : this.giveUp();
    if (i.ty === Ty.F64) {
      if (isSigned) return this.one(F3 | 0xe6, this.piece(a, 32, 64, k), 0, 0, ty);
      if (this.isArm64) return this.native(N.toNumbers(1), this.extended(a, 32, 64, false, k));
      const above = this.all(64, 0x4330000000000000n);
      return this.numbers(Op.Sub, Ty.F64, this.logic(Op.Or, this.extended(a, 32, 64, false, k), above), above);
    }
    const v = this.part(a, 32, k);
    if (isSigned) return this.one(Code.Sse | Code.X0f | 0x5b, v);
    if (this.isArm64) return this.native(N.U | N.toNumbers(0), v);
    const blend = (x: Ins, bits: i64): Ins => this.two(P3A | 0x0e, x, this.all(32, bits), Shape.Imm8, 0xaa);
    const upper = this.numbers(Op.Sub, Ty.F32, blend(this.shift(Op.Shr, 32, v, 16), 0x53000000n), this.all(32, 0x53000080n));
    return this.numbers(Op.Add, Ty.F32, blend(v, 0x4b000000n), upper);
  }

  /** From numbers of 64 bits to something of 32. */
  private shorter(code: int, part: (k: int) => Ins, k: int): Ins {
    const one = (n: int): Ins => this.one(code, part(n), 0, 0, Ty.V128);
    if (this.count(64) === this.count(32)) return one(k);
    return this.room === 32 ? this.pair(one(k * 2), one(k * 2 + 1)) : this.two(P | 0x6c, one(k * 2), one(k * 2 + 1));
  }

  /** Of two choices, one takes what is too large and the other what is too small. */
  private noteLimits(outer: Ins): void {
    const uncut = (v: Ins): Ins => (v.op === Op.Trunc && v.uses === 1 ? v.a : v);
    const inner = uncut(outer.c);
    const whole = inner.op === Op.Select ? uncut(inner.c) : outer;
    if (whole.op !== Op.F2I || inner.uses > 1 || whole.uses > 1) return;
    const of = whole.a.op === Op.Insn ? whole.a.args[0] : whole.a;
    const exponentOf = (v: Ins): int => (v.ty === Ty.F32 ? int((v.imm >> 23n) & 255n) - 127 : int((v.imm >> 52n) & 2047n) - 1023);
    const isNear = (v: Ins): boolean => v.op === Op.FConst && exponentOf(v) < 30;
    const limits = (c: Ins, one: Cc, other: Cc): boolean => c.op === Op.Cmp && c.a === of && isNear(c.b) && (c.x === one || c.x === other);
    const both = (x: Ins, y: Ins): boolean => limits(x, Cc.Ge, Cc.Gt) && limits(y, Cc.Le, Cc.Lt);
    if (both(outer.a, inner.a) || both(inner.a, outer.a)) this.small.add(whole);
  }

  private toInteger(i: Ins, k: int): Ins {
    const [ty, bits] = [i.a.ty, widthOf(i.a)];
    if (this.own.get(i) === 64 && ty <= Ty.F64) {
      const long = (): Ins => this.one(Code.Sse | Code.X0f | 0x5a, this.piece(i.a, 32, 64, k), 0, 0, Ty.V128);
      return this.native(N.toIntegers(1), ty === Ty.F64 ? this.part(i.a, 64, k) : long());
    }
    const isSmall = (this.small.has(i) && this.needed.get(i)! < 32) || this.tested.has(i) || lanesFor(i, i.block, true) <= 32;
    if (ty > Ty.F64 || (i.ty === Ty.I64 && !isSmall && (i.x <= ROUNDS || this.needed.get(i)! > 32))) return this.giveUp();
    const how = i.x === ROUNDS ? Code.Sse | Code.X0f | Code.Pf2 : P;
    const cut = (part: (k: int) => Ins): Ins => (ty === Ty.F32 ? this.one(F3 | 0x5b, part(k)) : this.shorter(how | 0xe6, part, k));
    if (this.isArm64 && i.ty === Ty.I64 && !isSmall) {
      const plain = (n: int): Ins => this.native(N.U | N.toIntegers(bits >> 6), this.part(i.a, bits, n));
      const short = (v: Ins): Ins => this.native(N.U | N.limiting(2), v);
      return ty === Ty.F32 ? plain(k) : this.joined(32, k, plain, (low, high) => this.two(P | 0x6c, short(low), short(high)));
    }
    const small = cut(n => this.part(i.a, bits, n));
    if (i.ty === Ty.I32 || isSmall) return small;
    const half = this.all(bits, ty === Ty.F32 ? 0x4f000000n : 0x41e0000000000000n);
    const large = cut(n => this.numbers(Op.Sub, ty, this.part(i.a, bits, n), half));
    return this.logic(Op.Or, small, this.logic(Op.And, large, this.shift(Op.Sar, 32, small, 31)));
  }

  /** `round`, `fmax`, `fmin`, `fma` */
  private ofArm64(which: int, wide: int, rows: Ins[]): Ins {
    if (which === 0) return this.native(N.ROUND | (wide << 22), rows[0]);
    return which < 3
      ? this.native(N.ofTwo(24, wide + (which & 2)), rows[0], rows[1])
      : this.onto(N.ofTwo(25, wide), rows[2], rows[0], rows[1]);
  }

  private number(i: Ins, bits: int, k: int): Ins {
    if (i.ty > Ty.F64) return this.giveUp();
    if (i.op === Op.I2F) return this.toNumber(i, k);
    if (i.op === Op.U2F && this.isArm64 && widthOf(i.a) === bits) return this.native(N.U | N.toNumbers(bits >> 6), this.part(i.a, bits, k));
    if (i.op === Op.F2F && i.a.ty <= Ty.F64)
      return i.ty === Ty.F32
        ? this.shorter(P | 0x5a, n => this.part(i.a, 64, n), k)
        : this.one(Code.Sse | Code.X0f | 0x5a, this.piece(i.a, 32, 64, k), 0, 0, this.typeOf(64));
    if (i.op === Op.Insn) {
      const effects = this.effectsOf(i);
      const which = (effects >>> SHIFT_OF_SIZE) & 15;
      if ((effects & MEANING) !== MEANS_FUNCTION || (which >= ROUNDINGS.length && !this.isArm64)) return this.giveUp();
      if (which >= ROUNDINGS.length)
        return this.ofArm64(
          which - ROUNDINGS.length,
          bits >> 6,
          i.args.map(v => this.part(v, bits, k)),
        );
      return this.one(P3A | (bits === 32 ? 8 : 9), this.part(i.args[0], bits, k), Shape.Imm8, ROUNDINGS[which]);
    }
    const isKnown = i.op <= Op.Div || i.op === Op.Neg || i.op === Op.FAbs || i.op === Op.Sqrt || i.op === Op.FMin || i.op === Op.FMax;
    if (!isKnown) return this.giveUp();
    if (i.op === Op.Div || i.op === Op.Sqrt) this.price += priceOfQuotient(i.ty, this.bytesIn(bits));
    const a = this.part(i.a, bits, k);
    return this.numbers(i.op, i.ty, a, i.n > 1 ? this.part(i.b, bits, k) : a);
  }

  onesInBytes(a: Ins): Ins {
    if (this.isArm64) return this.native(N.COUNT, a);
    const table = this.fn.vector(0x0302020102010100n, 0x0403030203020201n, a.ty);
    const [low, high] = [this.logic(Op.And, a, this.same(8, 15n, a.ty)), this.shift(Op.Shr, 8, a, 4)];
    return this.integers(Op.Add, 8, this.two(P38, table, low), this.two(P38, table, high));
  }

  private counted(i: Ins, bits: int, k: int): Ins {
    const by = wrapI64(this.stepOf(i) * i64((this.isMirrored ? -k : k) * (this.bytesIn(bits) >> logOf(bits))));
    return this.integers(Op.Add, bits, this.part(i, bits, 0), this.all(bits, by));
  }

  widen(i: Ins, bits: int, k: int): Ins {
    if (this.idioms.has(i)) return this.saidShortly(this.idioms.get(i)!, k);
    if (this.stepOf(i) !== 0n) return this.counted(i, bits, k);
    if (i.op === Op.Phi) return this.meet(i, bits, k);
    if (i.op === Op.Cmp) return this.select(this.mask(i, i.block, bits, k), this.all(bits, 1n), this.all(bits, 0n), bits);
    if (i.op === Op.Select) this.noteLimits(i);
    if (i.op === Op.Select) return this.select(this.mask(i.a, i.block, bits, k), this.part(i.b, bits, k), this.part(i.c, bits, k), bits);
    if (isRounded(i)) return this.one(i.a.x, this.part(i.a.a.a, bits, k), Shape.Imm8, int(i.a.imm));
    if (i.op === Op.Bitcast) return widthOf(i.a) === widthOf(i) ? this.part(i.a, bits, k) : this.giveUp();
    if (!i.isInt) return this.number(i, bits, k);
    if (i.op === Op.F2I) return this.toInteger(i, k);
    if (i.op === Op.Mul) return this.multiplied(i, bits, k);
    if (i.op >= Op.Div && i.op <= Op.UMod) return this.divided(i, bits, k);
    if (i.op >= Op.Shl && i.op <= Op.Sar) return this.shifted(i, bits, k);
    if ((i.op === Op.Zext || i.op === Op.Sext) && bits === 64) return this.extended(i.a, 32, 64, i.op === Op.Sext, k);
    const a = this.part(i.a, bits, k);
    switch (i.op) {
      case Op.And: {
        const ones = bits === 64 ? -1n : (i64(1) << i64(bits)) - 1n;
        return i.b.isConst && (i.b.imm & ones) === ones ? a : this.logic(Op.And, a, this.part(i.b, bits, k));
      }
      case Op.Add:
      case Op.Sub:
      case Op.Or:
      case Op.Xor:
        return this.integers(i.op, bits, a, this.part(i.b, bits, k));
      case Op.Neg:
        return this.integers(Op.Sub, bits, this.all(bits, 0n), a);
      case Op.Not:
        return this.not(a);
      case Op.Trunc:
      case Op.Zext:
      case Op.Sext:
        return a;
      case Op.Ext: {
        const kept = bitsAt(i);
        if (kept >= bits) return a;
        if ((i.x & 1) === 1) return this.logic(Op.And, a, this.all(bits, (i64(1) << i64(kept)) - 1n));
        return this.shift(Op.Sar, bits, this.shift(Op.Shl, bits, a, bits - kept), bits - kept);
      }
      case Op.Rol:
      case Op.Ror: {
        if (!i.b.isConst) return this.giveUp();
        const left = (i.op === Op.Rol ? int(i.b.imm) : -int(i.b.imm)) & (bits - 1);
        const size = bits >> 3;
        if ((left & 7) === 0) return this.bytes(a, n => (n & -size) + ((n - (left >> 3)) & (size - 1)));
        return this.logic(Op.Or, this.shift(Op.Shl, bits, a, left), this.shift(Op.Shr, bits, a, bits - left));
      }
      case Op.Clz:
      case Op.ClzOrAll:
        return this.isArm64 && bits === 32 ? this.native(N.U | N.ofOne(4, 2), a) : this.giveUp();
      case Op.Bswap:
        return this.bytes(a, n => n ^ ((bits >> 3) - 1));
      case Op.Popcnt: {
        const inBytes = this.onesInBytes(a);
        if (bits === 64) return this.two(P | 0xf6, inBytes, this.same(64, 0n, a.ty));
        const inPairs =
          bits === 8 ? inBytes : this.isArm64 ? this.native(N.addingPairs(0), inBytes) : this.two(P38 | 4, inBytes, this.same(8, 1n, a.ty));
        return bits < 32 ? inPairs : this.two(P | 0xf5, inPairs, this.same(16, 1n, a.ty));
      }
    }
    return this.giveUp();
  }
}
