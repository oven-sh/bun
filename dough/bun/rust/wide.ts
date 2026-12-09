// `u128` and `i128`. Everything wraps.
import { bitOf, clz64, ctz64, int, load64, mulHigh, popcount64, store64, u64, wrapI64, wrapU64 } from "dough";
import type { Bytes } from "./bytes.ts";

export class Wide implements Value {
  constructor(
    readonly low: u64,
    readonly high: u64,
  ) {}

  static signed(x: i64): Wide {
    return new Wide(wrapU64(x), wrapU64(x >> 63n));
  }

  static load(bytes: Uint8Array, at: usize): Wide {
    return new Wide(load64(bytes, at), load64(bytes, at + 8));
  }

  toLeBytes(): Bytes {
    const bytes: Bytes = new Uint8Array(16);
    store64(bytes, 0, this.low);
    store64(bytes, 8, this.high);
    return bytes;
  }

  number(): number {
    return Number(this.high) * 2 ** 64 + Number(this.low);
  }

  signedNumber(): number {
    return this.high >> 63n === 0n ? this.number() : -this.neg().number();
  }

  text(): string {
    if (this.high === 0n) return String(this.low);
    const [most, last] = this.divided(new Wide(10n, 0n));
    return most.text() + String(last.low);
  }

  signedText(): string {
    return (this.high >> 63n === 0n ? "" : "-") + this.magnitude().text();
  }

  isZero(): boolean {
    return (this.low | this.high) === 0n;
  }

  equals(b: Wide): boolean {
    return ((this.low ^ b.low) | (this.high ^ b.high)) === 0n;
  }

  isBelow(b: Wide): boolean {
    return this.high === b.high ? this.low < b.low : this.high < b.high;
  }

  isLess(b: Wide): boolean {
    return this.high === b.high ? this.low < b.low : wrapI64(this.high) < wrapI64(b.high);
  }

  and(b: Wide): Wide {
    return new Wide(this.low & b.low, this.high & b.high);
  }

  or(b: Wide): Wide {
    return new Wide(this.low | b.low, this.high | b.high);
  }

  xor(b: Wide): Wide {
    return new Wide(this.low ^ b.low, this.high ^ b.high);
  }

  not(): Wide {
    return new Wide(wrapU64(~this.low), wrapU64(~this.high));
  }

  neg(): Wide {
    return new Wide(0n, 0n).sub(this);
  }

  add(b: Wide): Wide {
    const low = wrapU64(this.low + b.low);
    return new Wide(low, wrapU64(this.high + b.high + u64(bitOf(low < b.low))));
  }

  sub(b: Wide): Wide {
    return new Wide(wrapU64(this.low - b.low), wrapU64(this.high - b.high - u64(bitOf(this.low < b.low))));
  }

  mul(b: Wide): Wide {
    "use inline";
    return new Wide(wrapU64(this.low * b.low), wrapU64(mulHigh(this.low, b.low) + this.low * b.high + this.high * b.low));
  }

  shl(by: int): Wide {
    "use inline";
    if (by >= 64) return new Wide(0n, wrapU64(this.low << u64(by & 63)));
    return new Wide(wrapU64(this.low << u64(by & 63)), wrapU64(this.high << u64(by & 63)) | ((this.low >> 1n) >> u64(63 - (by & 63))));
  }

  shr(by: int): Wide {
    "use inline";
    if (by >= 64) return new Wide(this.high >> u64(by & 63), 0n);
    return new Wide((this.low >> u64(by & 63)) | wrapU64(wrapU64(this.high << 1n) << u64(63 - (by & 63))), this.high >> u64(by & 63));
  }

  sar(by: int): Wide {
    return this.high >> 63n === 0n ? this.shr(by) : this.not().shr(by).not();
  }

  unboundedShl(by: u32): Wide {
    return by >= 128 ? new Wide(0n, 0n) : this.shl(by);
  }

  unboundedShr(by: u32): Wide {
    return by >= 128 ? new Wide(0n, 0n) : this.shr(by);
  }

  checkedShr(by: u32): Wide | null {
    return by >= 128 ? null : this.shr(by);
  }

  checkedIlog2(): u32 | null {
    const zeros = this.leadingZeros();
    return zeros < 128 ? 127 - zeros : null;
  }

  leadingZeros(): u32 {
    return this.high === 0n ? 64 + clz64(this.low) : clz64(this.high);
  }

  trailingZeros(): u32 {
    return this.low === 0n ? 64 + ctz64(this.high) : ctz64(this.low);
  }

  countOnes(): u32 {
    return popcount64(this.low) + popcount64(this.high);
  }

  /** The quotient and the remainder. */
  private divided(b: Wide): [Wide, Wide] {
    if ((this.high | b.high) === 0n) return [new Wide(this.low / b.low, 0n), new Wide(this.low % b.low, 0n)];
    let quotient = new Wide(0n, 0n);
    let rest = this as Wide;
    for (let by = b.leadingZeros() - this.leadingZeros(); by >= 0; by--) {
      if (rest.isBelow(b.shl(by))) continue;
      rest = rest.sub(b.shl(by));
      quotient = quotient.or(new Wide(1n, 0n).shl(by));
    }
    return [quotient, rest];
  }

  unsignedAbs(): Wide {
    return this.magnitude();
  }

  private magnitude(): Wide {
    return this.isNegative() ? this.neg() : this;
  }

  isNegative(): boolean {
    return this.high >> 63n !== 0n;
  }

  signum(): Wide {
    return Wide.signed(this.isNegative() ? -1n : this.isZero() ? 0n : 1n);
  }

  hex(): string {
    return this.high === 0n ? this.low.toString(16) : this.high.toString(16) + this.low.toString(16).padStart(16, "0");
  }

  sdiv(b: Wide): Wide {
    const size = this.magnitude().udiv(b.magnitude());
    return (this.high ^ b.high) >> 63n === 0n ? size : size.neg();
  }

  absDiff(b: Wide): Wide {
    return this.isLess(b) ? b.sub(this) : this.sub(b);
  }

  overflowingAdd(b: Wide): [Wide, boolean] {
    const sum = this.add(b);
    return [sum, sum.isBelow(this)];
  }

  checkedUnsignedAdd(b: Wide): Wide | null {
    const sum = this.add(b);
    return sum.isBelow(b) ? null : sum;
  }

  checkedUnsignedMul(b: Wide): Wide | null {
    const [low, high] = this.carryingMul(b, new Wide(0n, 0n));
    return high.isZero() ? low : null;
  }

  udiv(b: Wide): Wide {
    return this.divided(b)[0];
  }

  urem(b: Wide): Wide {
    return this.divided(b)[1];
  }

  /** Of signed numbers. */
  checkedDiv(b: Wide): Wide | null {
    if (b.isZero() || (this.low === 0n && this.high === 0x8000000000000000n && b.not().isZero())) return null;
    const quotient = this.magnitude().udiv(b.magnitude());
    return (this.high ^ b.high) >> 63n === 0n ? quotient : quotient.neg();
  }

  checkedAdd(b: Wide): Wide | null {
    const sum = this.add(b);
    return this.isNegative() === b.isNegative() && sum.isNegative() !== b.isNegative() ? null : sum;
  }

  checkedSub(b: Wide): Wide | null {
    const rest = this.sub(b);
    return this.isNegative() !== b.isNegative() && rest.isNegative() === b.isNegative() ? null : rest;
  }

  checkedNeg(): Wide | null {
    return new Wide(0n, 0n).checkedSub(this);
  }

  checkedMul(b: Wide): Wide | null {
    const size = this.magnitude().checkedUnsignedMul(b.magnitude());
    if (size === null) return null;
    if (this.isNegative() === b.isNegative()) return size.isNegative() ? null : size;
    return size.isZero() || size.neg().isNegative() ? size.neg() : null;
  }

  checkedPow(by: u32): Wide | null {
    let [made, base] = [new Wide(1n, 0n), this as Wide];
    for (let left = by; left > 0; left >>>= 1) {
      const product = (left & 1) === 0 ? made : made.checkedMul(base);
      const square = left === 1 ? base : base.checkedMul(base);
      if (product === null || square === null) return null;
      [made, base] = [product, square];
    }
    return made;
  }

  checkedShl(by: u32): Wide | null {
    return by >= 128 ? null : this.shl(by);
  }

  saturatingSub(b: Wide): Wide {
    return this.checkedSub(b) ?? (b.isNegative() ? LEAST.not() : LEAST);
  }

  checkedRem(b: Wide): Wide | null {
    const quotient = this.checkedDiv(b);
    return quotient === null ? null : this.sub(quotient.mul(b));
  }

  checkedUnsignedDiv(b: Wide): Wide | null {
    return b.isZero() ? null : this.udiv(b);
  }

  checkedUnsignedRem(b: Wide): Wide | null {
    return b.isZero() ? null : this.urem(b);
  }

  /** The low and the high half of an unsigned product. */
  carryingMul(b: Wide, carry: Wide): [Wide, Wide] {
    const part = (x: u64, y: u64): Wide => new Wide(wrapU64(x * y), mulHigh(x, y));
    const low = part(this.low, b.low).add(new Wide(carry.low, 0n));
    const middle = part(this.high, b.low).add(new Wide(low.high, 0n)).add(new Wide(carry.high, 0n));
    const more = part(this.low, b.high).add(new Wide(middle.low, 0n));
    return [new Wide(low.low, more.low), part(this.high, b.high).add(new Wide(middle.high, 0n)).add(new Wide(more.high, 0n))];
  }

  saturatingUnsignedMul(b: Wide): Wide {
    return this.checkedUnsignedMul(b) ?? MOST;
  }

  saturatingUnsignedAdd(b: Wide): Wide {
    return this.checkedUnsignedAdd(b) ?? MOST;
  }

  saturatingUnsignedSub(b: Wide): Wide {
    return this.isBelow(b) ? new Wide(0n, 0n) : this.sub(b);
  }
}

const MOST = new Wide(0xffffffffffffffffn, 0xffffffffffffffffn);
const LEAST = new Wide(0n, 0x8000000000000000n);

export const load128 = (bytes: Uint8Array, at: usize): Wide => Wide.load(bytes, at);
export const bytesOf128 = (x: Wide): Bytes => x.toLeBytes();
export const minU128 = (a: Wide, b: Wide): Wide => (b.isBelow(a) ? b : a);
export const minI128 = (a: Wide, b: Wide): Wide => (b.isLess(a) ? b : a);
export const maxI128 = (a: Wide, b: Wide): Wide => (b.isLess(a) ? a : b);

export const halvesOf = (x: u64): [u32, u32] => [int(x & 0xffffffffn), int(x >> 32n)];
export const wholeOf = (x: [u32, u32]): u64 => u64(x[0]) | wrapU64(u64(x[1]) << 32n);
