"use dough";
import * as L from "dough";
import { add, and, andNot, as16, as32, as64, as8, choose, eq, gt, gtSigned, isZero, lane, load, load64, mul, mulAdd16, or, pack16, pack32 } from "dough";
import { shl, shr, shrSigned, shuffle, simd128, splat16, splat32, splat64, splat8, store, sub, topBits, u64, u64x2, withLane, xor } from "dough";
import { zipHigh, zipLow } from "dough";
import { extended, loadSized, low, storeSized } from "./numbers.ts";

type V = u64x2;

function not<T extends Vector>(x: T): T {
  return xor(x, eq(x, x));
}

/** eq, ne, lt, lt, gt, gt, le, le, ge, ge: signed, then unsigned */
function compared<T extends Vector, H extends Exact<int>>(how: H, x: T, y: T): T {
  if (how < 2) return how === 0 ? eq(x, y) : not(eq(x, y));
  const swaps = ((how & 2) === 0) === how >= 6;
  const a = swaps ? y : x;
  const b = swaps ? x : y;
  const isAbove = (how & 1) === 0 ? gtSigned(a, b) : gt(a, b);
  return how < 6 ? isAbove : not(isAbove);
}

/** What all widths have, by the last five bits of the instruction. `top`: the number of the highest bit. */
function integers<T extends Vector, W extends Exact<int>, P extends Exact<u8>>(which: W, x: T, y: T, count: u8, top: P): T {
  switch (which) {
    case 0x00:
      return sub(xor(x, shrSigned(x, top)), shrSigned(x, top));
    case 0x01:
      return sub(xor(x, x), x);
    case 0x0b:
      return shl(x, count);
    case 0x0c:
      return shrSigned(x, count);
    case 0x0d:
      return shr(x, count);
    case 0x0e:
      return add(x, y);
    case 0x11:
      return sub(x, y);
    default:
      return mul(x, y);
  }
}

function bytes<W extends Exact<int>>(which: W, x: u8x16, y: u8x16): u8x16 {
  if (which < 0x12) return which === 0x0f ? L.addSaturatedSigned(x, y) : L.addSaturated(x, y);
  if (which < 0x16) return which === 0x12 ? L.subSaturatedSigned(x, y) : L.subSaturated(x, y);
  if (which < 0x18) return which === 0x16 ? L.minSigned8(x, y) : L.min8(x, y);
  return which === 0x18 ? L.maxSigned8(x, y) : which === 0x19 ? L.max8(x, y) : L.average8(x, y);
}

function halves<W extends Exact<int>>(which: W, x: u16x8, y: u16x8): u16x8 {
  if (which < 0x12) return which === 0x0f ? L.addSaturatedSigned16(x, y) : L.addSaturated16(x, y);
  if (which < 0x16) return which === 0x12 ? L.subSaturatedSigned16(x, y) : L.subSaturated16(x, y);
  if (which < 0x18) return which === 0x16 ? L.minSigned16(x, y) : L.min16(x, y);
  return which === 0x18 ? L.maxSigned16(x, y) : which === 0x19 ? L.max16(x, y) : L.average16(x, y);
}

function words<W extends Exact<int>>(which: W, x: u32x4, y: u32x4): u32x4 {
  if (which < 0x18) return which === 0x16 ? L.minSigned32(x, y) : L.min32(x, y);
  return which === 0x18 ? L.maxSigned32(x, y) : L.max32(x, y);
}

function widenedLanes<T extends Vector, G extends Exact<boolean>, N extends Exact<boolean>, P extends Exact<u8>>(x: T, isHigh: G, isSigned: N, top: P): T {
  const upper = isSigned ? shrSigned(x, top) : xor(x, x);
  return isHigh ? zipHigh(x, upper) : zipLow(x, upper);
}

/** low, high, low, high: signed, then unsigned. `size`: the logarithm of the bytes of a lane of the result. */
function widened<S extends Exact<int>, H extends Exact<int>>(size: S, how: H, x: V): V {
  const isHigh = (how & 1) !== 0;
  const isSigned = how < 2;
  if (size === 1) return as64(widenedLanes(as8(x), isHigh, isSigned, 7));
  return size === 2 ? as64(widenedLanes(as16(x), isHigh, isSigned, 15)) : as64(widenedLanes(as32(x), isHigh, isSigned, 31));
}

function pairsAdded<T extends Vector, F extends Exact<u8>, N extends Exact<boolean>>(x: T, half: F, isSigned: N): T {
  return isSigned ? add(shrSigned(shl(x, half), half), shrSigned(x, half)) : add(shr(shl(x, half), half), shr(x, half));
}

function narrowed16(x: u32x4, y: u32x4): V {
  return as64(L.packSigned32(x, y));
}

function q15(x: V, y: V): V {
  const half = (how: int): u32x4 => shrSigned(add(mul(as32(widened(2, how, x)), as32(widened(2, how, y))), splat32(simd128(), 0x4000)), 15);
  return narrowed16(half(0), half(1));
}

function dot8(x: V, y: V): V {
  const half = (how: int): u32x4 => mulAdd16(as16(widened(1, how, x)), as16(widened(1, how, y)));
  return narrowed16(half(0), half(1));
}

function bitsSet(x: u8x16): u8x16 {
  const d = simd128();
  const twos = sub(x, and(shr(x, 1), splat8(d, 0x55)));
  const fours = add(and(twos, splat8(d, 0x33)), and(shr(twos, 2), splat8(d, 0x33)));
  return and(add(fours, shr(fours, 4)), splat8(d, 15));
}

function signs<S extends Exact<int>>(size: S, x: V): u64 {
  if (size === 0) return topBits(as8(x));
  if (size === 1) return topBits(L.packSigned16(as16(x), as16(x))) & 255n;
  return size === 2 ? L.topBits32(as32(x)) : L.topBits32(L.pick32(as32(x), 1, 3, 1, 3)) & 3n;
}

function swizzled(x: V, index: u8x16): V {
  return as64(shuffle(as8(x), L.addSaturated(index, splat8(simd128(), 0x70))));
}

function scalar(x: u64): V {
  return u64x2(x, 0n);
}

function bySize<S extends Exact<int>, W extends Exact<int>>(size: S, which: W, x: V, y: V): V {
  const count = low(lane(y, 0)) & 63;
  if (which === 0x0f || which === 0x10 || which === 0x12 || which === 0x13 || which > 0x15) {
    return size === 0 ? as64(bytes(which, as8(x), as8(y))) : size === 1 ? as64(halves(which, as16(x), as16(y))) : as64(words(which, as32(x), as32(y)));
  }
  if (size === 0) return as64(integers(which, as8(x), as8(y), count, 7));
  if (size === 1) return as64(integers(which, as16(x), as16(y), count, 15));
  return size === 2 ? as64(integers(which, as32(x), as32(y), count, 31)) : integers(which, x, y, count, 63);
}

function isAllTrue<S extends Exact<int>>(size: S, x: V): boolean {
  const zero = xor(x, x);
  if (size === 0) return isZero(eq(as8(x), as8(zero)));
  return size === 1 ? isZero(eq(as16(x), as16(zero))) : size === 2 ? isZero(eq(as32(x), as32(zero))) : isZero(eq(x, zero));
}

/** abs, neg, -, sqrt, add, sub, mul, div, min, max, pmin, pmax */
function singles<W extends Exact<int>>(which: W, x: u32x4, y: u32x4): u32x4 {
  if (which < 2) return which === 0 ? and(x, splat32(simd128(), 0x7fffffff)) : xor(x, splat32(simd128(), 0x80000000));
  if (which < 6) return which === 3 ? L.sqrtFloats(x) : which === 4 ? L.addFloats(x, y) : L.subFloats(x, y);
  if (which < 8) return which === 6 ? L.mulFloats(x, y) : L.divFloats(x, y);
  if (which > 9) return which === 10 ? L.lesserFloats(y, x) : L.greaterFloats(y, x);
  const found = which === 8 ? or(L.lesserFloats(x, y), L.lesserFloats(y, x)) : and(L.greaterFloats(x, y), L.greaterFloats(y, x));
  return choose(and(L.eqFloats(x, x), L.eqFloats(y, y)), found, splat32(simd128(), 0x7fc00000));
}

function doubles<W extends Exact<int>>(which: W, x: V, y: V): V {
  if (which < 2) return which === 0 ? and(x, splat64(simd128(), 0x7fffffffffffffffn)) : xor(x, splat64(simd128(), 0x8000000000000000n));
  if (which < 6) return which === 3 ? L.sqrtDoubles(x) : which === 4 ? L.addDoubles(x, y) : L.subDoubles(x, y);
  if (which < 8) return which === 6 ? L.mulDoubles(x, y) : L.divDoubles(x, y);
  if (which > 9) return which === 10 ? L.lesserDoubles(y, x) : L.greaterDoubles(y, x);
  const found = which === 8 ? or(L.lesserDoubles(x, y), L.lesserDoubles(y, x)) : and(L.greaterDoubles(x, y), L.greaterDoubles(y, x));
  return choose(and(L.eqDoubles(x, x), L.eqDoubles(y, y)), found, splat64(simd128(), 0x7ff8000000000000n));
}

function unsignedOfSingles(x: u32x4): u32x4 {
  const d = simd128();
  const [some, half] = [L.greaterFloats(x, xor(x, x)), splat32(d, 0x4f000000)];
  const large = or(add(L.intsOfFloats(L.subFloats(some, half)), splat32(d, 0x80000000)), L.leFloats(splat32(d, 0x4f800000), some));
  return choose(L.leFloats(half, some), large, L.intsOfFloats(some));
}

function singlesOfUnsigned(x: u32x4): u32x4 {
  return L.addFloats(L.mulFloats(L.floatBits(shr(x, 16)), splat32(simd128(), 0x47800000)), L.floatBits(shr(shl(x, 16), 16)));
}

function converted<O extends Exact<u32>>(op: O, x: V): V {
  const [d, a] = [simd128(), as32(x)];
  const wholeFrom = splat64(d, 0x4330000000000000n);
  if (op < 0x60) return op === 0x5e ? as64(L.floatsOfDoubles(x)) : L.doublesOfFloats(a);
  if (op === 0xf8) return as64(xor(and(L.intsOfFloats(a), L.eqFloats(a, a)), L.leFloats(splat32(d, 0x4f000000), a)));
  if (op < 0xfc) return as64(op === 0xf9 ? unsignedOfSingles(a) : op === 0xfa ? L.floatBits(a) : singlesOfUnsigned(a));
  if (op === 0xfc) return as64(L.intsOfDoubles(L.lesserDoubles(and(x, L.eqDoubles(x, x)), splat64(d, 0x41dfffffffc00000n))));
  if (op > 0xfd) return op === 0xfe ? L.doublesOfInts(a) : L.subDoubles(as64(zipLow(a, splat32(d, 0x43300000))), wholeFrom);
  const within = L.lesserDoubles(L.greaterDoubles(x, xor(x, x)), splat64(d, 0x41efffffffe00000n));
  return as64(L.mix32(as32(L.addDoubles(L.roundDoubles(within, 3), wholeFrom)), xor(a, a), 0, 2, 0, 0));
}

function splat<S extends Exact<int>>(size: S, x: u64): V {
  const d = simd128();
  return size === 0 ? as64(splat8(d, low(x) & 255)) : size === 1 ? as64(splat16(d, low(x) & 0xffff)) : size === 2 ? as64(splat32(d, low(x))) : splat64(d, x);
}

export function extracted<S extends Exact<int>, I extends Exact<u8>>(size: S, x: V, i: I): u64 {
  return size === 0 ? u64(lane(as8(x), i)) : size === 1 ? u64(lane(as16(x), i)) : size === 2 ? u64(lane(as32(x), i)) : lane(x, i);
}

function replaced<S extends Exact<int>, I extends Exact<u8>>(size: S, x: V, i: I, by: u64): V {
  if (size === 0) return as64(withLane(as8(x), i, low(by) & 255));
  return size === 1 ? as64(withLane(as16(x), i, low(by) & 0xffff)) : size === 2 ? as64(withLane(as32(x), i, low(by))) : withLane(x, i, by);
}

function lanes<O extends Exact<u32>, I extends Exact<u8>>(op: O, i: I, x: V, y: V): V {
  if (op < 0x15) return splat(op < 0x13 ? op - 0x0f : op - 0x11, lane(x, 0));
  if (op === 0x15) return scalar(extended((lane(as8(x), i) << 24) >> 24));
  if (op === 0x18) return scalar(extended((lane(as16(x), i) << 16) >> 16));
  const size = op < 0x18 ? 0 : op < 0x1b ? 1 : 2 + (((op - 0x1b) >> 1) & 1);
  return op === 0x16 || (op > 0x18 && (op & 1) !== 0) ? scalar(extracted(size, x, i)) : replaced(size, x, i, lane(y, 0));
}

/** eq, ne, lt, gt, le, ge */
function compared32<H extends Exact<int>>(how: H, x: u32x4, y: u32x4): u32x4 {
  if (how < 2) return how === 0 ? L.eqFloats(x, y) : not(L.eqFloats(x, y));
  return how === 2 ? L.ltFloats(x, y) : how === 3 ? L.ltFloats(y, x) : how === 4 ? L.leFloats(x, y) : L.leFloats(y, x);
}

function compared64<H extends Exact<int>>(how: H, x: V, y: V): V {
  if (how < 2) return how === 0 ? L.eqDoubles(x, y) : not(L.eqDoubles(x, y));
  return how === 2 ? L.ltDoubles(x, y) : how === 3 ? L.ltDoubles(y, x) : how === 4 ? L.leDoubles(x, y) : L.leDoubles(y, x);
}

function comparisons<O extends Exact<u32>>(op: O, x: V, y: V): V {
  if (op < 0x2d) return as64(compared(op - 0x23, as8(x), as8(y)));
  if (op < 0x37) return as64(compared(op - 0x2d, as16(x), as16(y)));
  if (op < 0x41) return as64(compared(op - 0x37, as32(x), as32(y)));
  return op < 0x47 ? as64(compared32(op - 0x41, as32(x), as32(y))) : compared64(op - 0x47, x, y);
}

function relaxed<O extends Exact<u32>>(op: O, x: V, y: V, z: V): V {
  if (op === 0x100) return swizzled(x, as8(y));
  if (op <= 0x104) return converted(op < 0x103 ? op - 9 : op - 7, x);
  if (op <= 0x106) return as64(singles(4, singles(6, op === 0x105 ? as32(x) : singles(1, as32(x), as32(x)), as32(y)), as32(z)));
  if (op <= 0x108) return doubles(4, doubles(6, op === 0x107 ? x : doubles(1, x, x), y), z);
  if (op <= 0x10c) return choose(z, x, y);
  if (op <= 0x110) return op < 0x10f ? as64(singles(op - 0x105, as32(x), as32(y))) : doubles(op - 0x107, x, y);
  if (op <= 0x112) return op === 0x111 ? q15(x, y) : dot8(x, y);
  return as64(add(pairsAdded(as32(dot8(x, y)), 16, true), as32(z)));
}

function regular<O extends Exact<u32>>(op: O, x: V, y: V): V {
  const size = (op - 0x60) >> 5;
  const which = op & 31;
  if (which === 3 || which === 4) return scalar(which === 4 ? signs(size, x) : isAllTrue(size, x) ? 1n : 0n);
  if (which >= 7 && which <= 10) return widened(size, which - 7, x);
  if (which >= 0x1e && size === 3) return L.mulWide32(widened(size, which - 0x1c, x), widened(size, which - 0x1c, y));
  if (which >= 0x1c && size === 3) return L.mulWideSigned32(widened(size, which - 0x1a, x), widened(size, which - 0x1a, y));
  return which >= 0x1c ? bySize(size, 0x15, widened(size, which - 0x1c, x), widened(size, which - 0x1c, y)) : bySize(size, which, x, y);
}

/** ceil, floor, trunc, nearest */
function rounded32<H extends Exact<int>>(how: H, x: u32x4): u32x4 {
  return how === 0 ? L.roundFloats(x, 2) : how === 1 ? L.roundFloats(x, 1) : how === 2 ? L.roundFloats(x, 3) : L.roundFloats(x, 0);
}

function rounded64<H extends Exact<int>>(how: H, x: V): V {
  return how === 0 ? L.roundDoubles(x, 2) : how === 1 ? L.roundDoubles(x, 1) : how === 2 ? L.roundDoubles(x, 3) : L.roundDoubles(x, 0);
}

/** From 0x60 to 0xdf. */
function mostlyIntegers<O extends Exact<u32>>(op: O, x: V, y: V): V {
  if (op === 0x62) return as64(bitsSet(as8(x)));
  if (op === 0x65 || op === 0x66) return op === 0x65 ? as64(L.packSigned16(as16(x), as16(y))) : as64(pack16(as16(x), as16(y)));
  if (op === 0x85 || op === 0x86) return op === 0x85 ? narrowed16(as32(x), as32(y)) : as64(pack32(as32(x), as32(y)));
  if (op >= 0x67 && op <= 0x6a) return as64(rounded32(op - 0x67, as32(x)));
  if (op === 0x74 || op === 0x75) return rounded64(op - 0x74, x);
  if (op === 0x7a || op === 0x94) return rounded64(op === 0x7a ? 2 : 3, x);
  if (op === 0x7c || op === 0x7d) return as64(pairsAdded(as16(x), 8, op === 0x7c));
  if (op === 0x7e || op === 0x7f) return as64(pairsAdded(as32(x), 16, op === 0x7e));
  if (op === 0x82) return q15(x, y);
  if (op === 0xba) return as64(mulAdd16(as16(x), as16(y)));
  return op >= 0xd6 && op <= 0xdb ? compared(op < 0xd8 ? op - 0xd6 : (op - 0xd7) * 2, x, y) : regular(op, x, y);
}

/** The lower halves, then the upper, by the size of the lanes. */
export function zipped<H extends Exact<u32>>(how: H, x: V, y: V): V {
  if ((how & 3) === 0) return as64(how < 4 ? zipLow(as8(x), as8(y)) : zipHigh(as8(x), as8(y)));
  if ((how & 3) === 1) return as64(how < 4 ? zipLow(as16(x), as16(y)) : zipHigh(as16(x), as16(y)));
  if ((how & 3) === 2) return as64(how < 4 ? zipLow(as32(x), as32(y)) : zipHigh(as32(x), as32(y)));
  return how < 4 ? zipLow(x, y) : zipHigh(x, y);
}

/** A number is the first lane. */
export function simd<O extends Exact<u32>, I extends Exact<u8>>(op: O, i: I, x: V, y: V, z: V): V {
  if (op >= 0x100) return relaxed(op, x, y, z);
  if (op >= 0xf8 || op === 0x5e || op === 0x5f) return converted(op, x);
  if (op >= 0xe0) return op < 0xec ? as64(singles(op - 0xe0, as32(x), as32(y))) : doubles(op - 0xec, x, y);
  if (op === 0x0d) return or(swizzled(x, as8(z)), swizzled(y, sub(as8(z), splat8(simd128(), 16))));
  if (op === 0x0e) return swizzled(x, as8(y));
  if (op < 0x23) return lanes(op, i, x, y);
  if (op < 0x4d) return comparisons(op, x, y);
  if (op < 0x50) return op === 0x4d ? not(x) : op === 0x4e ? and(x, y) : andNot(x, y);
  if (op < 0x54) return op === 0x50 ? or(x, y) : op === 0x51 ? xor(x, y) : op === 0x52 ? choose(z, x, y) : scalar(isZero(x) ? 0n : 1n);
  return mostlyIntegers(op, x, y);
}

function givesNumber(op: u32): boolean {
  "use inline";
  if (op < 0x23) return op === 0x15 || op === 0x16 || op === 0x18 || (op > 0x18 && (op & 1) !== 0);
  return op === 0x53 || (op >= 0x60 && op < 0xe0 && ((op & 31) === 3 || (op & 31) === 4));
}

export function vector(R: Window<u64>, op: u16, i: u8, to: u16, a: u16, b: u16, c: u16): void {
  "use noinline";
  const at = (r: u16): V => u64x2(R.get(r), R.get((r + 1) & 0xffff));
  const result = simd(op, i, at(a), at(b), at(c));
  R.set(to, lane(result, 0));
  if (!givesNumber(op)) R.set((to + 1) & 0xffff, lane(result, 1));
}

/** For those that take a lane, `x` is the vector. */
export function loaded<O extends Exact<u32>, I extends Exact<u8>>(bytes: Uint8Array, address: int, op: O, i: I, x: V): V {
  if (op === 0) return as64(load(simd128(), bytes, address));
  if (op < 7) return spread(op, i, x, load64(bytes, address));
  return spread(op, i, x, loadSized(bytes, address, op < 11 ? 1 << (op - 7) : op < 0x5c ? 1 << (op & 3) : op === 0x5c ? 4 : 8));
}

/** `word`: what has been loaded */
export function spread<O extends Exact<u32>, I extends Exact<u8>>(op: O, i: I, x: V, word: u64): V {
  if (op < 7) return widened((op + 1) >> 1, (op & 1) === 0 ? 2 : 0, scalar(word));
  if (op < 11) return splat(op - 7, word);
  return op >= 0x5c ? scalar(word) : replaced(op & 3, x, i, word);
}

export function stored<O extends Exact<u32>, I extends Exact<u8>>(bytes: Uint8Array, address: int, op: O, i: I, x: V): void {
  if (op === 11) store(bytes, address, as8(x));
  else storeSized(bytes, address, 1 << (op & 3), extracted(op & 3, x, i));
}

export function bytesAccessed(op: u32): Int<1, 16> {
  return op === 0 || op === 11 ? 16 : op < 7 ? 8 : op < 11 ? 1 << ((op - 7) & 3) : op < 0x5c ? 1 << (op & 3) : op === 0x5c ? 4 : 8;
}

export function accessVector(bytes: Uint8Array, address: int, op: u32, i: u8, words: Fixed<u64>, at: u32): void {
  const given = u64x2(words[at + 1], words[at + 2]);
  if (op === 11 || (op >= 0x58 && op < 0x5c)) return stored(bytes, address, op, i, given);
  const result = loaded(bytes, address, op, i, given);
  words[at] = lane(result, 0);
  words[at + 1] = lane(result, 1);
}
