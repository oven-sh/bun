"use dough";
// RFC 8439, section 2.5.
import { add, add128, addCarry, and, as64, check, chooseBits, high, lane, load, load64, low, low64, mask64, mulAdd52High, mulAdd52Low, mulWide, or, shl, shr } from "dough";
import { shr128, simd512, splat64, store64, wide, withLane, wrapU64, zipHigh, zipLow } from "dough";
import type { Cpu } from "dough";
import type { Hidden, In } from "./bytes.ts";

type Wide = Cpu<512, "avx512">;
const BITS_44: u64 = 0xfffffffffffn;

/** Eight numbers in 44, 44 and 42 bits. */
class Eight implements Value {
  constructor(
    readonly a: Secret<u64x8>,
    readonly b: Secret<u64x8>,
    readonly c: Secret<u64x8>,
  ) {}

  static of(d: Wide, low: Secret<u64x8>, middle: Secret<u64x8>, top: Secret<u64x8>): Eight {
    "use inline";
    const mask = splat64(d, BITS_44);
    return new Eight(and(low, mask), and(or(shr(low, 44), shl(middle, 20)), mask), or(shr(middle, 24), shl(top, 40)));
  }

  static read(d: Wide, data: In, at: int): Eight {
    "use inline";
    const first = as64(load(d, data, at)), second = as64(load(d, data, at + 64));
    return Eight.of(d, zipLow(first, second), zipHigh(first, second), splat64(d, 1n));
  }

  plus(d: Wide, o: Eight): Eight {
    "use inline";
    return new Eight(add(this.a, o.a), add(this.b, o.b), add(this.c, o.c));
  }

  or(d: Wide, bits: u64, o: Eight): Eight {
    "use inline";
    return new Eight(chooseBits(d, bits, this.a, o.a), chooseBits(d, bits, this.b, o.b), chooseBits(d, bits, this.c, o.c));
  }

  times(d: Wide, r: Eight): Eight {
    "use inline";
    const { a, b, c } = this;
    const zero = splat64(d, 0n);
    const times5 = (x: u64x8): u64x8 => add(x, shl(x, 2));
    const b20 = shl(times5(r.b), 2), c20 = shl(times5(r.c), 2);
    const lows = (x: u64x8, y: u64x8, z: u64x8): u64x8 => mulAdd52Low(d, mulAdd52Low(d, mulAdd52Low(d, zero, a, x), b, y), c, z);
    const highs = (x: u64x8, y: u64x8, z: u64x8): u64x8 => mulAdd52High(d, mulAdd52High(d, mulAdd52High(d, zero, a, x), b, y), c, z);
    const p = lows(r.a, c20, b20);
    const q = add(add(lows(r.b, r.a, c20), shl(highs(r.a, c20, b20), 8)), shr(p, 44));
    const s = add(add(lows(r.c, r.b, r.a), shl(highs(r.b, r.a, c20), 8)), shr(q, 44));
    const t = add(and(p, splat64(d, BITS_44)), times5(add(shl(highs(r.c, r.b, r.a), 10), shr(s, 42))));
    return new Eight(and(t, splat64(d, BITS_44)), add(and(q, splat64(d, BITS_44)), shr(t, 44)), and(s, splat64(d, BITS_44 >> 2n)));
  }
}

export class Poly1305 implements Value {
  private h0: Secret<u64> = 0n;
  private h1: Secret<u64> = 0n;
  private h2: Secret<u64> = 0n;
  private readonly r0: Secret<u64>;
  private readonly r1: Secret<u64>;

  constructor(
    r0: Secret<u64>,
    r1: Secret<u64>,
    private readonly s0: Secret<u64>,
    private readonly s1: Secret<u64>,
  ) {
    this.r0 = r0 & 0x0ffffffc0fffffffn;
    this.r1 = r1 & 0x0ffffffc0ffffffcn;
  }

  private set(h0: Secret<u64>, h1: Secret<u64>, h2: Secret<u64>): void {
    "use inline";
    const [a, c] = addCarry(h0, wrapU64((h2 >> 2n) + (h2 & ~3n)), 0n);
    const [b, e] = addCarry(h1, 0n, c);
    this.h0 = a;
    this.h1 = b;
    this.h2 = wrapU64((h2 & 3n) + e);
  }

  /** `top` is the bit after the 128. */
  block(low: Secret<u64>, high: Secret<u64>, top: u64): void {
    "use inline";
    const { r0, r1 } = this;
    const folded = wrapU64(r1 + (r1 >> 2n));
    const [h0, c] = addCarry(this.h0, low, 0n);
    const [h1, e] = addCarry(this.h1, high, c);
    const h2 = wrapU64(this.h2 + top + e);
    const first = add128(mulWide(h0, r0), mulWide(h1, folded));
    const second = add128(add128(mulWide(h0, r1), mulWide(h1, r0)), add128(wide(wrapU64(h2 * folded)), wide(shr128(first, 64))));
    this.set(low64(first), low64(second), wrapU64(h2 * r0 + shr128(second, 64)));
  }

  /** Lane `i` has the blocks `(i >> 1) + (i & 1) * 4` of every eight. */
  private eights(d: Wide, data: In): int {
    check(data.length >= 128);
    const zero = splat64(d, 0n);
    const one = new Eight(splat64(d, 1n), zero, zero);
    const r = Eight.of(d, splat64(d, this.r0), splat64(d, this.r1), zero);
    const r2 = r.times(d, r);
    const r4 = r2.times(d, r2);
    const r8 = r4.times(d, r4);
    const last = r2.or(d, 0x33n, r).times(d, r2.or(d, 0x0fn, one)).times(d, r4.or(d, 0x55n, one));
    let h = Eight.of(d, withLane(zero, 0, this.h0), withLane(zero, 0, this.h1), withLane(zero, 0, this.h2)).plus(d, Eight.read(d, data, 0));
    let at = 128;
    for (; at + 128 <= data.length; at += 128) h = h.times(d, r8).plus(d, Eight.read(d, data, at));
    h = h.times(d, last);
    const sum = (x: u64x8): u64 => {
      const four = add(low(x), high(x));
      const two = add(low(four), high(four));
      return wrapU64(lane(two, 0) + lane(two, 1));
    };
    const a = sum(h.a);
    const b = wrapU64(sum(h.b) + (a >> 44n));
    const c = wrapU64(sum(h.c) + (b >> 44n));
    this.set((a & BITS_44) | wrapU64(b << 44n), ((b & BITS_44) >> 20n) | wrapU64(c << 24n), c >> 40n);
    return at;
  }

  /** The whole blocks. It returns where they end. */
  blocks(data: In): int {
    const d = data.length >= 384 ? simd512() : null;
    let at = d === null ? 0 : this.eights(d, data);
    for (; at + 16 <= data.length; at += 16) this.block(load64(data, at), load64(data, at + 8), 1n);
    return at;
  }

  /** What is left after the whole blocks, in `room`, which has 16 bytes. */
  private rest(data: In, room: Hidden): int {
    const at = this.blocks(data);
    room.fill(0);
    room.set(data.subarray(at));
    return data.length - at;
  }

  padded(data: In, room: Hidden): void {
    if (this.rest(data, room) > 0) this.block(load64(room, 0), load64(room, 8), 1n);
  }

  last(data: In, room: Hidden): void {
    const left = this.rest(data, room);
    if (left === 0) return;
    room[left] = 1;
    this.block(load64(room, 0), load64(room, 8), 0n);
  }

  finish(tag: Hidden): void {
    const [g0, c] = addCarry(this.h0, 5n, 0n);
    const [g1, e] = addCarry(this.h1, 0n, c);
    const isOver = mask64(wrapU64(this.h2 + e) >> 2n !== 0n);
    const [low, carry] = addCarry(this.h0 ^ ((this.h0 ^ g0) & isOver), this.s0, 0n);
    store64(tag, 0, low);
    store64(tag, 8, wrapU64((this.h1 ^ ((this.h1 ^ g1) & isOver)) + this.s1 + carry));
  }
}
