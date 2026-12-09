// One instruction for vectors does the work of two.
import { i64, wrapI64 } from "dough";
import { eachOperand, Fn, Ins, insertBefore, mapOperands, Op, resolved, Ty } from "../ir.ts";
import { inEachLane, Shape } from "../lanes.ts";
import * as N from "./neon.ts";
import { codeOf, isAll, isMask, Q, SIZE, U } from "./neon.ts";

const sizeIn = (code: int): int => (code >> 22) & 3;
/** Whatever the size of the lanes */
const isKind = (code: int, kind: int): boolean => (code & ~SIZE) === kind;
const long = (opcode: int, size: int): int => 0x0e200000 | (size << 22) | (opcode << 12);
const isLong = (code: int, opcode: int): boolean => isKind(code & ~(Q | U), long(opcode, 0));
const amountIn = (code: int): int => (code >> 16) & 127;
const shifts = (code: int, opcode: int): boolean => (code & 0x9f80fc00) === N.shifting(opcode, 0) && amountIn(code) >= 8;
const bitsIn = (shift: int): int => 1 << (31 - Math.clz32(amountIn(shift)));
const extendsTo = (code: int, size: int): boolean => size > 0 && (code & ~(Q | U)) === N.extending(size - 1);
const copies = (code: int, kind: int): boolean => (code & ~(31 << 16)) === kind;
/** Of an instruction that names a lane */
const sizeOfLane = (code: int): int => 31 - Math.clz32((code >> 16) & -(code >> 16));
const numberOfLane = (code: int): int => ((code >> 16) & 31) >> (sizeOfLane(code) + 1);
/** With the opcode of what also adds */
const adding = (code: int, from: int, to: int, by: int): int => code ^ ((from ^ to) << by);

function drop(v: Ins): void {
  if (--v.uses === 0 && (v.op === Op.Lanes || v.op === Op.Bitcast)) eachOperand(v, drop);
}

function become(i: Ins, code: int, shape: int, a: Ins, b: Ins | null = null, c: Ins | null = null): boolean {
  const before: Ins[] = [];
  eachOperand(i, v => void before.push(v));
  [i.op, i.x, i.y, i.n] = [Op.Lanes, code, shape | Shape.Native, c !== null ? 3 : b !== null ? 2 : 1];
  [i.a, i.b, i.c] = [a, b ?? i, c ?? i];
  eachOperand(i, v => void v.uses++);
  before.forEach(drop);
  return true;
}

function giveUp(i: Ins, to: Ins): boolean {
  i.to = to;
  to.uses += i.uses;
  i.uses = 1;
  drop(i);
  return true;
}

/** What is in the same register */
function behind(v: Ins): Ins {
  while (v.op === Op.Bitcast && !v.isInt && !v.a.isInt) v = v.a;
  return v;
}

class Joiner {
  constructor(
    private readonly fn: Fn,
    private readonly i: Ins,
  ) {}

  /** The instruction, if nothing else needs what it yields */
  private own(v: Ins): int {
    return this.givesWay(v) ? codeOf(v) : 0;
  }

  private givesWay(v: Ins): boolean {
    return v.uses === 1 && !v.floats && v.block.depth >= this.i.block.depth;
  }

  private ofNarrowLanes(opcode: int, size: int): boolean {
    const [a, b] = [this.i.a, this.i.b];
    if (!extendsTo(codeOf(a), size) || codeOf(b) !== a.x) return false;
    return become(this.i, long(opcode, size - 1) | (a.x & (Q | U)), 0, a.a, b.a);
  }

  private byNarrowNumber(size: int): boolean {
    const [a, b, bits] = [this.i.a, this.i.b, 8 << size];
    if (!extendsTo(this.own(a), size) || !isAll(b, b.imm) || b.imm !== inEachLane(bits, b.imm)) return false;
    const [number, least] = [wrapI64(b.imm << i64(64 - bits)) >> i64(64 - bits), (a.x & U) === 0 ? -(i64(1) << i64((bits >> 1) - 1)) : i64(0)];
    if (number < least || number >= least + (i64(1) << i64(bits >> 1))) return false;
    return become(this.i, long(12, size - 1) | (a.x & (Q | U)), 0, a.a, this.fn.float(Op.FConst, Ty.V128, 0, inEachLane(bits >> 1, b.imm)));
  }

  /** One half after the other, each out of what one of the operands is made of */
  private byHalves(code: int, low: Ins, high: Ins): boolean {
    const first = low.n === 1 || shifts(code, 17) ? this.fn.make1(Op.Lanes, Ty.V128, low.a) : this.fn.make2(Op.Lanes, Ty.V128, low.a, low.b);
    [first.x, first.y, first.uses] = [code, Shape.Native, 0];
    eachOperand(insertBefore(this.i, first), v => void v.uses++);
    return become(this.i, code | Q, Shape.Tied, first, high.a, first.n > 1 ? high.b : null);
  }

  private shiftedDown(size: int): boolean {
    const [a, b, it] = [this.i.a, this.i.b, this.own(this.i.a)];
    const by = (32 << size) - amountIn(it);
    if (!shifts(it & ~U, 0) || bitsIn(it) !== 16 << size || this.own(b) !== it || by > 8 << size) return false;
    const rounds = (v: Ins): boolean => this.own(v) === N.adding(size + 1) && isAll(v.b, inEachLane(16 << size, i64(1) << i64(by - 1)));
    return rounds(a.a) && rounds(b.a) ? this.byHalves(N.shifting(17, (16 << size) - by), a.a, b.a) : this.byHalves(N.shifting(16, (16 << size) - by), a, b);
  }

  /** `opcode`: of the shift that does it as well */
  private limitedAfterShift(opcode: int, size: int, sign: int): boolean {
    const [i, from] = [this.i, this.i.n === 1 ? this.i.a : this.i.b];
    const it = this.own(from);
    const by = (32 << size) - amountIn(it);
    if (!shifts(it & ~U, 0) || (it & U) !== sign || bitsIn(it) !== 16 << size || by > 8 << size) return false;
    const code = (i.x & (Q | U)) | N.shifting(opcode, (16 << size) - by);
    return i.n === 1 ? become(i, code, 0, from.a) : become(i, code, Shape.Tied, i.a, from.a);
  }

  private limited(size: int): boolean {
    const [i, low] = [this.i, this.i.a];
    if (i.n === 2 && this.own(low) === (i.x ^ Q) && (i.x & U) === 0 && Math.min(N.sizeOfMask(low.a), N.sizeOfMask(i.b)) > size)
      return become(i, N.unzipping(size, 0), 0, low.a, i.b);
    return this.limitedAfterShift(18, size, i.x & U);
  }

  private bothInverted(): boolean {
    const [i, a, b] = [this.i, this.i.a, this.i.b];
    if (this.own(a) !== N.NOT || this.own(b) !== N.NOT) return false;
    const it = insertBefore(i, this.fn.make2(Op.Lanes, Ty.V128, a.a, b.a));
    [it.x, it.y, it.uses] = [i.x, Shape.Native, 0];
    eachOperand(it, v => void v.uses++);
    return become(i, N.NOT, 0, it);
  }

  private upperHalvesOfSums(size: int): boolean {
    const [a, b, it] = [this.i.a, this.i.b, this.own(this.i.a)];
    return (it & ~U) === N.adding(size + 1) && this.own(b) === it && this.byHalves(long((it & U) === 0 ? 4 : 6, size), a, b);
  }

  /** The products of bytes fit into lanes of twice the size. */
  private pairsOfProducts(): boolean {
    const [low, high] = [this.i.a, this.i.b];
    if (this.own(low) !== long(12, 1) || this.own(high) !== (Q | low.x) || low.a !== high.a || low.b !== high.b) return false;
    if (!extendsTo(codeOf(low.a), 1) || codeOf(low.b) !== low.a.x) return false;
    const products = insertBefore(this.i, this.fn.make2(Op.Lanes, Ty.V128, low.a.a, low.b.a));
    [products.x, products.y, products.uses] = [long(12, 0) | (low.a.x & (Q | U)), Shape.Native, 0];
    eachOperand(products, v => void v.uses++);
    return become(this.i, (N.addingPairs(1) ^ U) | (low.a.x & U), 0, products);
  }

  private inPairs(code: int, size: int): boolean {
    const [a, b] = [this.i.a, this.i.b];
    const isHalf = (v: Ins): boolean => this.own(v) === N.unzipping(size, 0) || this.own(v) === N.unzipping(size, 1);
    return isHalf(a) && isHalf(b) && a.x !== b.x && a.a === b.a && a.b === b.b && become(this.i, code, 0, a.a, a.b);
  }

  private spliced(): boolean {
    const [up, down] = shifts(this.own(this.i.a), 10) ? [this.i.a, this.i.b] : [this.i.b, this.i.a];
    const [x, y] = [this.own(up), this.own(down)];
    if (!shifts(x, 10) || !shifts(y, 0) || (x & (Q | U)) !== Q || (y & (Q | U)) !== (Q | U) || amountIn(x) !== amountIn(y)) return false;
    return become(this.i, adding(y, 0, 8, 11), Shape.Tied, up, down.a);
  }

  private accumulated(rest: Ins, more: Ins, subtracts: int, size: int): boolean {
    const [i, it] = [this.i, this.own(more)];
    if (extendsTo(it, size)) return become(i, long(subtracts === 0 ? 1 : 3, size - 1) | (it & (Q | U)), 0, rest, more.a);
    if (!this.givesWay(rest) && (it === 0 || more.a !== rest || rest.uses > 2 || rest.block !== i.block)) return false;
    const onto = (code: int): boolean => become(i, code, Shape.Tied, rest, more.a, more.n > 1 ? more.b : null);
    if (it === N.multiplying(size)) return onto(subtracts | N.ofTwo(18, size));
    if (isLong(it, 12) && sizeIn(it) === size - 1) return onto(adding(it, 12, subtracts === 0 ? 8 : 10, 12));
    if (subtracts !== 0) return false;
    if (shifts(it, 0) && (it & Q) !== 0 && bitsIn(it) === 8 << size) return onto(adding(it, 0, 2, 11));
    if ((it | U) === (U | N.ofTwo(14, size))) return onto(adding(it, 14, 15, 11));
    if (isLong(it, 7) && sizeIn(it) === size - 1) return onto(adding(it, 7, 5, 12));
    return size > 0 && (it | U) === N.addingPairs(size - 1) && onto(adding(it, 2, 6, 12));
  }

  private sum(subtracts: int, size: int): boolean {
    const i = this.i;
    if (subtracts !== 0 && isAll(i.a, 0n)) return become(i, U | N.ofOne(11, size), 0, i.b);
    if (this.ofNarrowLanes(subtracts === 0 ? 0 : 2, size) || this.accumulated(i.a, i.b, subtracts, size)) return true;
    return subtracts === 0 && (this.accumulated(i.b, i.a, 0, size) || this.inPairs(N.ofTwo(23, size), size) || this.spliced());
  }

  /** `size`: of the lane */
  private byLane(code: int, size: int): boolean {
    const i = this.i;
    const [rest, factor] = copies(codeOf(i.b), N.REPEAT_LANE) ? [i.a, i.b] : [i.b, i.a];
    if (size < 2 || !copies(codeOf(factor), N.REPEAT_LANE) || sizeOfLane(factor.x) !== size) return false;
    const k = numberOfLane(factor.x) << (size - 2);
    return become(i, code | ((k & 1) << 21) | ((k >> 1) << 11), 0, rest, factor.a);
  }

  private fromUpperHalves(): boolean {
    const i = this.i;
    const isUpper = (v: Ins): boolean =>
      codeOf(v) === (N.REPEAT_LANE | N.laneAt(3, 1)) || codeOf(v) === (N.SLIDE | (8 << 11)) || codeOf(v) === (N.LANE_ALONE | N.laneAt(3, 1));
    const [a, b] = [behind(i.a), i.n > 1 ? behind(i.b) : null];
    return isUpper(a) && (b === null || isUpper(b)) && become(i, i.x | Q, 0, a.a, b?.a ?? null);
  }

  private compared(opcode: int, size: int, swapped: int): boolean {
    const i = this.i;
    if (isAll(i.b, 0n)) return become(i, (i.x & U & (opcode === 9 ? 0 : U)) | N.ofOne(opcode, size), 0, i.a);
    return isAll(i.a, 0n) && become(i, swapped, 0, i.b);
  }

  /** It is the least, or the greatest, of two. */
  private isExtreme(size: int): boolean {
    const [x, v] = (this.own(this.i.a) | U | (1 << 11)) === (U | N.ofTwo(13, size)) ? [this.i.a, this.i.b] : [this.i.b, this.i.a];
    const it = this.own(x);
    if ((it | U | (1 << 11)) !== (U | N.ofTwo(13, size)) || (x.a !== v && x.b !== v)) return false;
    const [code, other] = [(it & U) | N.ofTwo(7, size), x.a === v ? x.b : x.a];
    return (it & (1 << 11)) !== 0 ? become(this.i, code, 0, other, v) : become(this.i, code, 0, v, other);
  }

  private inverted(): boolean {
    const [i, a, it] = [this.i, this.i.a, this.own(this.i.a)];
    const size = sizeIn(it);
    if (it === N.ofOne(9, size)) {
      const isBoth = this.own(a.a) === N.AND;
      return become(i, N.ofTwo(17, size), 0, isBoth ? a.a.a : a.a, isBoth ? a.a.b : a.a);
    }
    if ((it | U | (1 << 11)) === (U | N.ofTwo(7, size))) return become(i, it ^ (1 << 11), 0, a.b, a.a);
    if (it === N.ofOne(8, size) || it === (U | N.ofOne(9, size))) return become(i, it ^ U ^ (1 << 12), 0, a.a);
    return (it === N.negative(size) || it === (U | N.ofOne(8, size))) && become(i, it ^ U ^ (2 << 12), 0, a.a);
  }

  private withInverse(): boolean {
    const i = this.i;
    const [rest, other] = this.own(i.b) === N.NOT || i.x === N.AND_NOT ? [i.a, i.b] : [i.b, i.a];
    return this.own(other) === N.NOT && become(i, i.x ^ (1 << 22), 0, rest, other.a);
  }

  private blended(): boolean {
    const [i, mask, yes, no] = [this.i, this.i.a, this.i.b, this.i.c];
    if (yes === no) return giveUp(i, yes);
    if (this.own(mask) === N.NOT) return become(i, N.CHOOSE, Shape.Tied, mask.a, no, yes);
    if (this.givesWay(mask)) return false;
    if (this.givesWay(no)) return become(i, N.PUT_IF, Shape.Tied, no, yes, mask);
    return this.givesWay(yes) && become(i, N.PUT_UNLESS, Shape.Tied, yes, no, mask);
  }

  /** The lowest bits of the integers are behind the point. */
  private withPlaces(conversion: int, places: int, wide: int): boolean {
    const bits = 32 << wide;
    const opcode = (conversion & ~U) === N.toNumbers(wide) ? 28 : 31;
    return places > 0 && places <= bits && become(this.i, (conversion & U) | Q | N.shifting(opcode, bits * 2 - places), 0, this.i.a.a);
  }

  private rounded(wide: int): boolean {
    const [it, kept] = [this.own(this.i.a) ^ (wide << 22), this.i.x & (U | SIZE) & ~(2 << 22)];
    if (it === N.ROUND) return become(this.i, N.ofOne(28, 0) | kept, 0, this.i.a.a);
    return (it & ~0x801000) === (N.ROUND ^ U) && become(this.i, (it + 0x2000) | kept, 0, this.i.a.a);
  }

  private upperHalves(size: int): boolean {
    const [a, b] = [this.i.a, this.i.b];
    const isUpper = (v: Ins): boolean => (this.own(v) | U) === (U | N.right(16 << size, 8 << size));
    return isUpper(a) && isUpper(b) && become(this.i, N.unzipping(size, 1), 0, a.a, b.a);
  }

  /** It takes a lane of a vector that has been made for that. */
  private fromLane(code: int, size: int, k: int): boolean {
    const [i, from] = [this.i, behind(this.i.a)];
    const it = codeOf(from);
    if (!copies(it, N.REPEAT_LANE) || sizeOfLane(it) < size) return false;
    const more = sizeOfLane(it) - size;
    return become(i, code | N.laneAt(size, (numberOfLane(it) << more) | (k & ((1 << more) - 1))), 0, from.a);
  }

  /** The integer comes out of a vector. */
  private withoutDetour(from: Ins): boolean {
    const [i, size] = [this.i, sizeOfLane(this.i.x)];
    const isWhole = from.op === Op.Bitcast && from.a.ty === (size === 3 ? Ty.F64 : Ty.F32) && size >= 2;
    if (!isWhole && !(copies(codeOf(from) & ~Q, N.EXTRACT) && sizeOfLane(from.x) === size)) return false;
    const k = isWhole ? 0 : numberOfLane(from.x);
    if (i.n === 1) return become(i, N.REPEAT_LANE | N.laneAt(size, k), 0, from.a);
    return become(i, N.INSERT_LANE | (i.x & (31 << 16)) | ((k << size) << 11), Shape.Tied, i.a, from.a);
  }

  improve(): boolean {
    const i = this.i;
    if (i.op === Op.Bitcast) return i.isInt && this.fromLane(N.EXTRACT | (i.ty === Ty.I64 ? Q : 0), i.ty === Ty.I64 ? 3 : 2, 0);
    const [code, size] = [codeOf(i), sizeIn(i.x)];
    if (copies(code & ~Q, N.EXTRACT)) return this.fromLane(code & ~(31 << 16), sizeOfLane(code), numberOfLane(code));
    if (copies(code, N.REPEAT_LANE)) return this.fromLane(N.REPEAT_LANE, sizeOfLane(code), numberOfLane(code));
    if (copies(code, N.REPEAT)) return this.withoutDetour(i.a);
    if (copies(code, N.INSERT)) return this.withoutDetour(i.b);
    if (isKind(code & ~(Q | U), N.limiting(0))) return this.limited(size);
    if (isKind(code & ~Q, U | N.cutting(0))) return this.limitedAfterShift(16, size, 0);
    if ((code & Q) === 0) {
      const widens = shifts(code & ~U, 20) || isKind(code, N.ofOne(23, 0) ^ Q) || [0, 2, 7, 12].some(it => isLong(code, it));
      return widens && this.fromUpperHalves();
    }
    if (isKind(code & ~U, N.adding(0))) return this.sum(code & U, size);
    if (isKind(code, N.multiplying(0))) return this.ofNarrowLanes(12, size) || this.byNarrowNumber(size) || this.byLane(Q | 0x0f008000 | (size << 22), size);
    if (isKind(code, N.equal(0))) return this.compared(9, size, N.ofOne(9, size)) || this.isExtreme(size);
    if (isKind(code, N.exceeding(0))) return this.compared(8, size, N.negative(size));
    if (isKind(code, N.unzipping(0, 0))) return size < 3 && (this.upperHalves(size) || this.shiftedDown(size) || this.bothInverted());
    if (isKind(code, N.unzipping(0, 1))) return size < 3 && this.upperHalvesOfSums(size);
    if (code === N.right(8, 7) || code === N.right(8, 8)) return become(i, N.negative(0), 0, i.a);
    if (code === N.ofTwo(23, 2)) return this.pairsOfProducts();
    if (code === N.negative(0)) return isMask(i.a) && giveUp(i, i.a);
    if (isKind(code, Q | N.cutting(0))) return this.own(i.a) === (code ^ Q) && become(i, N.unzipping(size, 0), 0, i.a.a, i.b);
    if (shifts(code, 10) && (code & U) === 0) {
      const [it, bits] = [this.own(i.a), bitsIn(code)];
      const isShort = extendsTo(it, 28 - Math.clz32(bits)) && amountIn(code) - bits < bits >> 1;
      return isShort && become(i, it + ((amountIn(code) - bits) << 16), 0, i.a.a);
    }
    for (const wide of [0, 1]) {
      if (code === N.ofTwo(26, wide)) return this.inPairs(code | U, wide + 2);
      const [product, lane] = [U | N.ofTwo(27, wide), wide === 0 ? Ty.F32 : Ty.F64];
      if ((code & ~U) === N.toIntegers(wide)) return this.own(i.a) === product ? this.withPlaces(code, N.exponentOf(i.a.b, lane), wide) : this.rounded(wide);
      if (code === product && (this.own(i.a) & ~U) === N.toNumbers(wide) && this.withPlaces(i.a.x, 0 - N.exponentOf(i.b, lane), wide)) return true;
      if (code === product) return this.byLane(Q | 0x0f809000 | (wide << 22), wide + 2);
      if (code === N.magnitude(wide)) return this.own(i.a) === N.ofTwo(26, wide + 2) && become(i, i.a.x | U, 0, i.a.a, i.a.b);
      if (code === N.numbersEqual(wide)) return this.compared(13, wide + 2, N.ofOne(13, wide + 2)) && ((i.x &= ~U), true);
      if (code === N.numbersAtLeast(wide)) return this.compared(12, wide + 2, U | N.ofOne(13, wide + 2));
      if (code === N.numbersExceed(wide)) return isAll(i.b, 0n) ? become(i, N.ofOne(12, wide + 2), 0, i.a) : this.compared(12, 0, N.ofOne(14, wide + 2));
    }
    switch (code) {
      case N.XOR:
        return isAll(i.b, -1n) ? become(i, N.NOT, 0, i.a) : this.spliced();
      case N.OR:
        return this.spliced() || this.withInverse();
      case N.AND:
      case N.AND_NOT:
        return this.withInverse();
      case N.NOT:
        return this.inverted();
      case N.CHOOSE:
        return this.blended();
    }
    return false;
  }
}

export function join(fn: Fn): void {
  for (const b of fn.blocks)
    for (let i = b.first; i !== null; i = i.next) {
      mapOperands(i, resolved);
      for (let turns = 0; turns < 4 && i.uses > 0 && (i.op === Op.Lanes || i.op === Op.Bitcast) && new Joiner(fn, i).improve(); turns++);
    }
}
