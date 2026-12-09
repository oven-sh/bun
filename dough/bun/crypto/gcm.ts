"use dough";
// SP 800-38D. With its bytes reversed, a block is multiplied as in POLYVAL (RFC 8452, appendix A).
import { add, and, as32, as64, as8, at128, block, check, clmul, declassify, isZero, lane, load, loadPart, low64, mask64, mulWide, pick32, repeat, shr128 } from "dough";
import { splat64, splat8, store, storePart, u32x4, u64, u64x2, widestAes, withAes, withLane, wrapU64, xor, xor3, zipHigh, zipLow } from "dough";
import type { Cpu } from "dough";
import { KEYS, counting, encrypted, expand, reversed } from "./aes.ts";
import type { Rounds } from "./aes.ts";
import type { Hidden, In } from "./bytes.ts";

/** After the keys of the rounds come the powers of H for four vectors, down to the first, and zeros for the rest of a vector. */
function endOfPowers<W extends Width>(d: Cpu<W>): Int<304, 496> {
  "use inline";
  return KEYS + 4 * d.bytes;
}

function sizeFor<W extends Width>(d: Cpu<W>): Int<304, 544> {
  "use inline";
  return KEYS + 5 * d.bytes - 16;
}

const FIRST_BLOCK = new BigUint64Array([0xffffffffffffffffn, 0xffffffffffffffffn, 0n, 0n, 0n, 0n, 0n, 0n]);

/** Every fifth bit at a time, so that the carries fall into the holes. */
function withoutCarries(a: u64, b: u64): u64x2 {
  const every = (i: u8): u64 => wrapU64(0x1084210842108421n << u64(i % 5));
  let low: u64 = 0n;
  let high: u64 = 0n;
  for (const i of [0, 1, 2, 3, 4]) {
    for (const j of [0, 1, 2, 3, 4]) {
      const product = mulWide(a & every(i), b & every(j));
      low ^= low64(product) & every(i + j);
      high ^= shr128(product, 64) & every(i + j + 1);
    }
  }
  return u64x2(low, high);
}

function times<W extends Width>(d: Cpu<W>, a: U64<W>, i: 0 | 1, b: U64<W>, j: 0 | 1): U64<W> {
  "use inline";
  const aes = withAes(d);
  return aes !== null ? clmul(aes, a, i, b, j) : repeat(d, withoutCarries(lane(a, i), lane(b, j)));
}

function swapped<W extends Width>(x: U64<W>): U64<W> {
  "use inline";
  return as64(pick32(as32(x), 2, 3, 0, 1));
}

/** `low` times x^-64, added to `high`. */
function folded<W extends Width>(d: Cpu<W>, low: U64<W>, high: U64<W>): U64<W> {
  "use inline";
  return xor3(high, swapped(low), times(d, low, 0, splat64(d, 0xc200000000000000n), 0));
}

function sumOfBlocks<W extends Width>(d: Cpu<W>, all: U64<W>): u64x2 {
  "use inline";
  if (d.bytes === 16) return block(all, 0);
  return d.bytes === 32 ? xor(block(all, 0), block(all, 1)) : xor(xor3(block(all, 0), block(all, 1), block(all, 2)), block(all, 3));
}

function products<W extends Width>(d: Cpu<W>, a: U64<W>, b: U64<W>): U64<W> {
  "use inline";
  return folded(d, folded(d, times(d, a, 0, b, 0), xor(times(d, a, 0, b, 1), times(d, a, 1, b, 0))), times(d, a, 1, b, 1));
}

function product<W extends Width>(d: Cpu<W>, a: U64<W>, b: U64<W>): u64x2 {
  "use inline";
  return sumOfBlocks(d, products(d, a, b));
}

function after<W extends Width>(d: Cpu<W>, sum: u64x2, data: U8<W>): U64<W> {
  "use inline";
  return xor(as64(reversed(d, data)), and(repeat(d, sum), load(d, FIRST_BLOCK, 0)));
}

function withPart<W extends Width>(d: Cpu<W>, key: In, sum: u64x2, data: U8<W>, count: Int<1, 64>): Secret<u64x2> {
  "use inline";
  return product(d, after(d, sum, data), as64(load(d, key, endOfPowers(d) - ((count + 15) & 0x70))));
}

function halves<W extends Width>(x: U64<W>, y: U64<W>): U64<W> {
  "use inline";
  return xor(zipLow(x, y), zipHigh(x, y));
}

function power<W extends Width>(d: Cpu<W>, key: In, i: Int<0, 3>): Secret<U64<W>> {
  "use inline";
  check(key.length >= sizeFor(d));
  return as64(load(d, key, KEYS + i * d.bytes));
}

/** Four vectors that are added to the sum in eight steps. */
class Four<W extends Width> implements Value {
  private readonly early: Secret<U64<W>>;
  private readonly late: Secret<U64<W>>;
  private low: Secret<U64<W>>;
  private middle: Secret<U64<W>>;
  private high: Secret<U64<W>>;
  private last: Secret<U64<W>>;

  constructor(
    d: Cpu<W>,
    key: In,
    public sum: Secret<u64x2>,
  ) {
    this.early = halves(power(d, key, 0), power(d, key, 1));
    this.late = halves(power(d, key, 2), power(d, key, 3));
    this.low = this.middle = this.high = this.last = splat64(d, 0n);
  }

  step(d: Cpu<W>, key: In, step: u8, vector: (i: u8) => Secret<U8<W>>): void {
    "use inline";
    const across = (x: U64<W>, y: U64<W>): U64<W> => xor(times(d, x, 0, y, 0), times(d, x, 1, y, 1));
    if (step === 1) {
      this.last = as64(reversed(d, vector(3)));
      this.low = times(d, this.last, 0, power(d, key, 3), 0);
      this.high = times(d, this.last, 1, power(d, key, 3), 1);
    } else if (step <= 5 && step !== 3) {
      const i = step === 2 ? 2 : 5 - step;
      const x = i === 0 ? after(d, this.sum, vector(0)) : as64(reversed(d, vector(i)));
      this.low = xor(this.low, times(d, x, 0, power(d, key, i), 0));
      this.high = xor(this.high, times(d, x, 1, power(d, key, i), 1));
      this.last = i === 1 ? x : halves(x, this.last);
    } else if (step === 3) {
      this.middle = across(this.last, this.late);
    } else if (step === 6) {
      this.middle = xor(this.middle, xor3(this.low, this.high, across(this.last, this.early)));
    } else if (step === 7) {
      this.middle = folded(d, this.low, this.middle);
    } else {
      this.sum = sumOfBlocks(d, folded(d, this.middle, this.high));
    }
  }

  all(d: Cpu<W>, key: In, vector: (i: u8) => Secret<U8<W>>): void {
    "use inline";
    for (const step of [1, 2, 3, 4, 5, 6, 7, 8]) this.step(d, key, step, vector);
  }
}

function withAll<W extends Width>(d: Cpu<W>, key: In, before: Secret<u64x2>, data: In): Secret<u64x2> {
  check(key.length >= sizeFor(d));
  const four = new Four(d, key, before);
  let at = 0;
  for (; at + 4 * d.bytes <= data.length; at += 4 * d.bytes) four.all(d, key, i => load(d, data, at + i * d.bytes));
  for (; at < data.length; at += d.bytes) {
    const n = Math.min(data.length - at, d.bytes);
    four.sum = withPart(d, key, four.sum, loadPart(d, data, at, n), n);
  }
  return four.sum;
}

/** The sum lags behind by four vectors. The first four are zeros. */
function sealed<W extends Width>(d: Cpu<W>, key: In, rounds: Rounds, counter: Secret<u32x4>, before: Secret<u64x2>, input: In, out: Uint8Array): Secret<u64x2> {
  check(key.length >= sizeFor(d) && out.length >= input.length);
  const isLong = input.length >= 4 * d.bytes;
  const four = new Four(d, key, isLong ? u64x2(0n, 0n) : before);
  let missing = before;
  let p = splat8(d, 0), q = p, r = p, s = p;
  const last = (i: u8): U8<W> => (i === 0 ? p : i === 1 ? q : i === 2 ? r : s);
  const one = (at: int, stream: U8<W>): U8<W> => {
    const result = declassify(xor(load(d, input, at), stream));
    store(out, at, result);
    return result;
  };
  counting(
    d,
    key,
    rounds,
    counter,
    input.length,
    (at, step) => four.step(d, key, step, last),
    (at, a, b, c, e) => {
      [p, q, r, s] = [one(at, a), one(at + d.bytes, b), one(at + 2 * d.bytes, c), one(at + 3 * d.bytes, e)];
      four.sum = xor(four.sum, missing);
      missing = u64x2(0n, 0n);
    },
    () => four.all(d, key, last),
    (at, n, a) => {
      storePart(out, at, declassify(xor(loadPart(d, input, at, n), a)), n);
      four.sum = withPart(d, key, four.sum, loadPart(d, out, at, n), n);
    },
  );
  return four.sum;
}

function opened<W extends Width>(d: Cpu<W>, key: In, rounds: Rounds, counter: Secret<u32x4>, before: Secret<u64x2>, input: Uint8Array, out: Uint8Array): Secret<u64x2> {
  check(key.length >= sizeFor(d) && out.length >= input.length);
  const four = new Four(d, key, before);
  const one = (at: int, stream: U8<W>): void => store(out, at, declassify(xor(load(d, input, at), stream)));
  counting(
    d,
    key,
    rounds,
    counter,
    input.length,
    (at, step) => four.step(d, key, step, i => load(d, input, at + i * d.bytes)),
    (at, a, b, c, e) => {
      one(at, a);
      one(at + d.bytes, b);
      one(at + 2 * d.bytes, c);
      one(at + 3 * d.bytes, e);
    },
    () => {},
    (at, n, a) => {
      const given = loadPart(d, input, at, n);
      storePart(out, at, declassify(xor(given, a)), n);
      four.sum = withPart(d, key, four.sum, given, n);
    },
  );
  return four.sum;
}

function withLengths<W extends Width>(d: Cpu<W>, key: In, sum: u64x2, extra: int, length: int): Secret<u64x2> {
  "use inline";
  return product(at128(d), xor(sum, u64x2(u64(length) * 8n, u64(extra) * 8n)), as64(load(at128(d), key, endOfPowers(d) - 16)));
}

/** The first counter, reversed. */
function start<W extends Width>(d: Cpu<W>, key: In, nonce: In): Secret<u32x4> {
  if (nonce.length === 12) return withLane(as32(reversed(at128(d), loadPart(at128(d), nonce, 0, 12))), 0, 1);
  return as32(withLengths(d, key, withAll(d, key, u64x2(0n, 0n), nonce), 0, nonce.length));
}

function tagOf<W extends Width>(wide: Cpu<W>, key: In, rounds: Rounds, first: u32x4, sum: u64x2, extra: int, length: int): Secret<u8x16> {
  "use inline";
  check(key.length >= sizeFor(wide));
  const d = at128(wide);
  return xor(reversed(d, as8(withLengths(wide, key, sum, extra, length))), encrypted(d, key, rounds, reversed(d, as8(first))));
}

export class Gcm implements Value {
  readonly key: Hidden = new Uint8Array(widestAes<int>(d => sizeFor(d)));
  readonly rounds: Rounds;

  constructor(key: In) {
    const rounds = (this.rounds = expand(key, this.key));
    const all = this.key;
    widestAes(wide => {
      check(all.length >= sizeFor(wide));
      const d = at128(wide);
      const h = as64(reversed(d, encrypted(d, all, rounds, splat8(d, 0))));
      const over = mask64(lane(h, 1) >> 63n === 1n);
      const first = xor(u64x2(wrapU64(lane(h, 0) << 1n), wrapU64(lane(h, 1) << 1n) | (lane(h, 0) >> 63n)), u64x2(over & 1n, over & 0xc200000000000000n));
      let power = first;
      store(all, endOfPowers(wide) - 16, power);
      for (let at = endOfPowers(wide) - 32; at >= KEYS + 3 * wide.bytes; at -= 16) store(all, at, (power = product(d, power, first)));
      let powers = as64(load(wide, all, KEYS + 3 * wide.bytes));
      for (const i of [2, 1, 0]) store(all, KEYS + i * wide.bytes, (powers = products(wide, powers, repeat(wide, power))));
    });
  }

  /** The tag comes after the text in `out`, which may begin with `input`. If that is whole blocks, the text may be longer, and `out` has the rest. */
  seal(nonce: In, extra: Uint8Array, input: In, out: Uint8Array, length: int = input.length): void {
    widestAes(d => {
      const first = start(d, this.key, nonce);
      let sum = sealed(d, this.key, this.rounds, add(first, u32x4(1, 0, 0, 0)), withAll(d, this.key, u64x2(0n, 0n), extra), input, out);
      const rest = out.subarray(input.length, length);
      if (rest.length > 0) sum = sealed(d, this.key, this.rounds, add(first, u32x4((1 + Math.floor(input.length / 16)) >>> 0, 0, 0, 0)), sum, rest, rest);
      store(out, length, declassify(tagOf(d, this.key, this.rounds, first, sum, extra.length, length)));
    });
  }

  /** `out` may begin where `input` does, or before. If it is not authentic, zeros are left. */
  open(nonce: In, extra: Uint8Array, input: Uint8Array, out: Uint8Array): boolean {
    if (input.length < 16) return false;
    const text = input.subarray(0, input.length - 16);
    const isRight = widestAes(d => {
      const first = start(d, this.key, nonce);
      const sum = opened(d, this.key, this.rounds, add(first, u32x4(1, 0, 0, 0)), withAll(d, this.key, u64x2(0n, 0n), extra), text, out);
      return declassify(isZero(xor(load(at128(d), input, text.length), tagOf(d, this.key, this.rounds, first, sum, extra.length, text.length))));
    });
    if (!isRight) out.fill(0, 0, text.length);
    return isRight;
  }
}

/** One message that comes in parts. */
export class GcmStream implements Value {
  private readonly gcm: Gcm;
  /** The first counter, the sum, and the tag. */
  private readonly state: Hidden = new Uint8Array(48);
  /** What does not fill a block yet, and room for what becomes of it. */
  private readonly pending: Hidden = new Uint8Array(16);
  private readonly result = new Uint8Array(16);
  private extra: int = 0;
  private length: int = 0;

  constructor(
    key: In,
    nonce: In,
    private readonly isSealing: boolean,
  ) {
    this.gcm = new Gcm(key);
    widestAes(d => store(this.state, 0, start(d, this.gcm.key, nonce)));
  }

  /** Before the text. All but the last time, it is whole blocks. */
  authenticate(extra: Uint8Array): void {
    this.extra += extra.length;
    widestAes(d => store(this.state, 16, withAll(d, this.gcm.key, as64(load(at128(d), this.state, 16)), extra)));
  }

  private run(input: In, out: Uint8Array, isKept: boolean): void {
    widestAes(d => {
      const counter = add(as32(load(at128(d), this.state, 0)), u32x4((1 + Math.floor(this.length / 16)) >>> 0, 0, 0, 0));
      const before = as64(load(at128(d), this.state, 16));
      const { key, rounds } = this.gcm;
      const sum = this.isSealing ? sealed(d, key, rounds, counter, before, input, out) : opened(d, key, rounds, counter, before, declassify(input), out);
      if (isKept) store(this.state, 16, sum);
    });
  }

  private runPending(input: In, out: Uint8Array): void {
    const from = this.length & 15;
    this.pending.set(input, from);
    this.run(this.pending.subarray(0, from + input.length), this.result, from + input.length === 16);
    out.set(this.result.subarray(from, from + input.length));
    this.length += input.length;
  }

  update(input: In, out: Uint8Array): void {
    const head = Math.min(-this.length & 15, input.length);
    const tail = input.length - ((input.length - head) & 15);
    if (head > 0) this.runPending(input.subarray(0, head), out);
    this.run(input.subarray(head, tail), out.subarray(head), true);
    this.length += tail - head;
    if (tail < input.length) this.runPending(input.subarray(tail), out.subarray(tail));
  }

  finish(): View<Hidden> {
    this.run(this.pending.subarray(0, this.length & 15), this.result, true);
    const { key, rounds } = this.gcm;
    const state = this.state;
    widestAes(d => store(state, 32, tagOf(d, key, rounds, as32(load(at128(d), state, 0)), as64(load(at128(d), state, 16)), this.extra, this.length)));
    return state.subarray(32);
  }
}
