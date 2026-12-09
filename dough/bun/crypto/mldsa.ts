"use dough";
// ML-DSA-44, ML-DSA-65 and ML-DSA-87 (FIPS 204).
import { add, and, andNot, as32, as64, check, declassify, eq, evenBlocks, gtSigned, int, isZero, load, load32, min32, mul, mulWide32 } from "dough";
import { oddBlocks, or, shl, shr, splat32, splat64, store, store32, sub, u64, wrapU64, zipHigh, zipLow } from "dough";
import type { Cpu } from "dough";
import { concat, isEqual } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { Digest, Hash } from "./hash.ts";
import { shakeEach } from "./keccak.ts";
import { randomSecret } from "./random.ts";
import { fastest } from "./words.ts";

const Q = 8380417;
const N = 256;
const DROPPED = 13;
/** Polynomials, one after the other */
type Polys = Secret<Uint32Array>;
type PolysIn = Readonly<Polys>;

function scaled(x: u32): u32 {
  return int((wrapU64(u64(x) << 32n) / 8380417n) & 0xffffffffn);
}

/** For each of the 8 steps there and of those back: 128 factors, and then 2^32 times each, divided by q. */
let factors = new Uint32Array(0);

function fillFactors(): void {
  const powers = new Uint32Array(256), all = new Uint32Array(16 * 256);
  for (let i = 0, x = 1; i < 256; i++, x = (x * 1753) % Q) powers[i] = x;
  const reversed = (i: int): int => [0, 1, 2, 3, 4, 5, 6, 7].reduce((r: int, bit) => (r << 1) | ((i >> bit) & 1), 0);
  for (let row = 0; row < 16; row++) {
    for (let j = 0, step = row & 7; j < 128; j++) {
      const group = j >> (7 - step);
      const x = powers[reversed(row < 8 ? (1 << step) + group : (2 << step) - 1 - group)];
      all[row * 256 + j] = x;
      all[row * 256 + 128 + j] = scaled(x);
    }
  }
  factors = all;
}

function halves<W extends Width>(d: Cpu<W>, even: U64<W>, odd: U64<W>): U32<W> {
  "use inline";
  return as32(or(shr(even, 32), andNot(odd, splat64(d, 0xffffffffn))));
}

function mulHigh<W extends Width>(d: Cpu<W>, a: U32<W>, b: U32<W>): U32<W> {
  "use inline";
  return halves(d, mulWide32(as64(a), as64(b)), mulWide32(shr(as64(a), 32), shr(as64(b), 32)));
}

/** Less than 2 q, whatever x is. */
function times<W extends Width>(d: Cpu<W>, x: U32<W>, factor: U32<W>, scaledFactor: U32<W>): U32<W> {
  "use inline";
  return sub(mul(x, factor), mul(mulHigh(d, x, scaledFactor), splat32(d, Q)));
}

/** Of what is less than 2 q */
function reduced<W extends Width>(d: Cpu<W>, x: U32<W>): U32<W> {
  "use inline";
  return min32(x, sub(x, splat32(d, Q)));
}

type Two<W extends Width> = [U32<W>, U32<W>];

/** Brings together what is `apart` lanes apart. Twice undoes it. */
function turned<W extends Width>(d: Cpu<W>, x: Two<W>, apart: 1 | 2 | 4): Two<W> {
  "use inline";
  if (apart === 4) return d.bytes === 16 ? x : [evenBlocks(x[0], x[1]), oddBlocks(x[0], x[1])];
  const a = as64(x[0]), b = as64(x[1]);
  return apart === 2 ? [as32(zipLow(a, b)), as32(zipHigh(a, b))] : [as32(or(and(a, splat64(d, 0xffffffffn)), shl(b, 32))), halves(d, a, b)];
}

/** On the way back, each step doubles what a coefficient can be, and 512 q still fits. */
function butterfly<W extends Width>(d: Cpu<W>, x: Two<W>, table: Uint32Array, step: int, at: int, isBack: boolean): Two<W> {
  "use inline";
  const row = (isBack ? 8 + step : step) * 256 + at;
  const factor = load(d, table, row), scaledFactor = load(d, table, row + 128);
  if (isBack) return [add(x[0], x[1]), times(d, add(sub(x[1], x[0]), shl(splat32(d, 2 * Q), (7 - step) & 7)), factor, scaledFactor)];
  const t = times(d, x[1], factor, scaledFactor);
  return [add(x[0], t), add(sub(x[0], t), splat32(d, 2 * Q))];
}

function farSteps<W extends Width>(d: Cpu<W>, f: Polys, table: Uint32Array, isBack: boolean): void {
  "use inline";
  for (let i = 0; i < 5; i++) {
    const step = isBack ? 4 - i : i, apart = 128 >> step;
    for (let j = 0; j < 128; j += d.bytes >> 2) {
      const at = j + (j & -apart);
      const [a, b] = butterfly(d, [load(d, f, at), load(d, f, at + apart)], table, step, j, isBack);
      store(f, at, a);
      store(f, at + apart, b);
    }
  }
}

/** From what is less than 2 q to what is less than 2 q */
function transform<W extends Width>(d: Cpu<W>, f: Polys): void {
  const table = factors, n = d.bytes >> 2;
  check(f.length >= N && table.length >= 4096);
  farSteps(d, f, table, false);
  for (let j = 0; j < 128; j += n) {
    let x: Two<W> = [load(d, f, 2 * j), load(d, f, 2 * j + n)];
    for (const apart of [4, 2, 1] as const) x = butterfly(d, turned(d, x, apart), table, apart === 4 ? 5 : apart === 2 ? 6 : 7, j, false);
    for (const apart of [1, 2, 4] as const) x = turned(d, x, apart);
    store(f, 2 * j, sub(x[0], mul(shr(x[0], 23), splat32(d, Q))));
    store(f, 2 * j + n, sub(x[1], mul(shr(x[1], 23), splat32(d, Q))));
  }
}

function transformAll<W extends Width>(d: Cpu<W>, f: Polys): void {
  for (let at = 0; at < f.length; at += N) transform(d, f.subarray(at));
}

/** Times 2^32, and less than q */
function transformBack<W extends Width>(d: Cpu<W>, f: Polys): void {
  const table = factors, n = d.bytes >> 2;
  check(f.length >= N && table.length >= 4096);
  for (let j = 0; j < 128; j += n) {
    let x: Two<W> = [load(d, f, 2 * j), load(d, f, 2 * j + n)];
    for (const apart of [4, 2, 1] as const) x = turned(d, x, apart);
    for (const apart of [1, 2, 4] as const) x = turned(d, butterfly(d, x, table, apart === 4 ? 5 : apart === 2 ? 6 : 7, j, true), apart);
    store(f, 2 * j, x[0]);
    store(f, 2 * j + n, x[1]);
  }
  farSteps(d, f, table, true);
  const factor = splat32(d, (1 << 24) % Q), scaledFactor = splat32(d, scaled((1 << 24) % Q));
  for (let at = 0; at < N; at += n) store(f, at, reduced(d, times(d, load(d, f, at), factor, scaledFactor)));
}

/** The sum of the products of those in `b`, which are at most 8, with as many in `a`. They are transformed, and the sum is not. */
function products<W extends Width>(d: Cpu<W>, a: PolysIn, b: PolysIn, out: Polys): void {
  check(out.length >= N);
  const multiple = (x: U64<W>): U64<W> => add(x, mulWide32(mulWide32(x, splat64(d, 4236238847n)), splat64(d, 8380417n)));
  for (let at = 0; at < N; at += d.bytes >> 2) {
    let even = splat64(d, 0n), odd = even;
    for (let i = at; i < b.length; i += N) {
      const x = as64(load(d, a, i)), y = as64(load(d, b, i));
      even = add(even, mulWide32(x, y));
      odd = add(odd, mulWide32(shr(x, 32), shr(y, 32)));
    }
    store(out, at, halves(d, multiple(even), multiple(odd)));
  }
  transformBack(d, out);
}

/** Of each in `a` with `c` */
function eachTimes<W extends Width>(d: Cpu<W>, a: PolysIn, c: PolysIn, out: Polys): void {
  for (let at = 0; at < a.length; at += N) products(d, a.subarray(at), c, out.subarray(at));
}

function change<W extends Width>(d: Cpu<W>, f: Polys, other: PolysIn, how: (x: U32<W>, y: U32<W>) => U32<W>): void {
  "use inline";
  for (let at = 0; at < f.length; at += d.bytes >> 2) store(f, at, how(load(d, f, at), load(d, other, at)));
}

function addTo<W extends Width>(d: Cpu<W>, f: Polys, more: PolysIn): void {
  change(d, f, more, (x, y) => reduced(d, add(x, y)));
}

/** `from` minus each */
function mirror<W extends Width>(d: Cpu<W>, f: Polys, from: u32): void {
  change(d, f, f, x => reduced(d, sub(splat32(d, (from + Q) >>> 0), x)));
}

/** All that shows is whether there is a coefficient that far from zero. */
function reaches<W extends Width>(d: Cpu<W>, f: PolysIn, bound: u32): boolean {
  let most = splat32(d, 0);
  for (let at = 0; at < f.length; at += d.bytes >> 2) {
    const x = load(d, f, at);
    most = or(most, gtSigned(add(min32(x, sub(splat32(d, Q), x)), splat32(d, 1)), splat32(d, bound)));
  }
  return !declassify(isZero(most));
}

function pack(f: PolysIn, bits: u8, out: Hidden): void {
  let held: u64 = 0n;
  for (let i = 0, count = 0, o = 0; i < f.length; i++) {
    held |= wrapU64(u64(f[i]) << u64(count & 63));
    count += bits;
    if (count < 32) continue;
    store32(out, o, int(held & 0xffffffffn));
    held >>= 32n;
    count -= 32;
    o += 4;
  }
}

function unpack(bytes: In, bits: u8, f: Polys): void {
  for (let i = 0, bit = 0; i < f.length; i++, bit += bits) {
    const at = Math.min(bit >> 3, bytes.length - 4);
    f[i] = (load32(bytes, at) >>> (bit - 8 * at)) & ((1 << bits) - 1);
  }
}

function shake(length: int, a: In, b: In, c: In): Hidden {
  const h = new Hash(Digest.Shake256), out: Hidden = new Uint8Array(length);
  h.update(a);
  h.update(b);
  h.update(c);
  h.squeeze(out);
  return out;
}

const NOTHING = new Uint8Array(0);

/** `take` says whether it has had enough of the bytes for the one it is told. */
function sampleEach(rate: 136 | 168, blocks: int, seed: In, ends: Uint32Array, take: (chance: In, i: int) => boolean): void {
  "use inline";
  const size = blocks * rate;
  const chance: Hidden = new Uint8Array(ends.length * size);
  shakeEach(rate, seed, ends, chance);
  for (let i = 0; i < ends.length; i++) {
    let isFull = take(chance.subarray(i * size, (i + 1) * size), i);
    for (let times = 2; !isFull; times *= 2) {
      const more: Hidden = new Uint8Array(times * size);
      shakeEach(rate, seed, ends.subarray(i, i + 1), more);
      isFull = take(more, i);
    }
  }
}

function takeBelowQ(chance: Uint8Array, out: Uint32Array): boolean {
  let o = 0;
  for (let i = 0; i + 3 <= chance.length && o < N; i += 3) {
    const x = chance[i] | (chance[i + 1] << 8) | ((chance[i + 2] & 127) << 16);
    if (x < Q) out[o++] = x;
  }
  return o === N;
}

/** Plus q. Which ones are left out says nothing about the others. */
function takeSmall(chance: In, eta: 2 | 4, out: Polys): boolean {
  let o = 0;
  for (let i = 0; i < 2 * chance.length && o < N; i++) {
    const x = (chance[i >> 1] >> ((i & 1) * 4)) & 15;
    if (declassify(x < (eta === 2 ? 15 : 9))) out[o++] = Q + eta - (eta === 2 ? x - 5 * ((205 * x) >> 10) : x);
  }
  return o === N;
}

function takePlaces(chance: Uint8Array, count: int, c: Uint32Array): boolean {
  let at = 8;
  c.fill(0);
  for (let i = N - count, sign = 0; i < N; i++, sign++) {
    while (at < chance.length && chance[at] > i) at++;
    if (at >= chance.length) return false;
    const j = chance[at++];
    c[i] = c[j];
    c[j] = ((chance[sign >> 3] >> (sign & 7)) & 1) === 0 ? 1 : Q - 1;
  }
  return true;
}

function ends(first: int, count: int): Uint32Array {
  const all = new Uint32Array(count);
  for (let i = 0; i < count; i++) all[i] = 0x1f0000 | ((first + i) & 0xffff);
  return all;
}

export type Level = 44 | 65 | 87;

class Sizes implements Value {
  readonly k: Int<4, 8>;
  readonly l: Int<4, 7>;
  readonly eta: 2 | 4;
  readonly tau: Int<39, 60>;
  /** Of a coefficient of the mask */
  readonly bits: 18 | 20;
  /** How many values the high bits have */
  readonly steps: 44 | 16;
  readonly mostHints: Int<55, 80>;
  readonly challenge: Int<32, 64>;

  constructor(level: Level) {
    this.k = level === 44 ? 4 : level === 65 ? 6 : 8;
    this.l = level === 44 ? 4 : level === 65 ? 5 : 7;
    this.eta = level === 65 ? 4 : 2;
    this.tau = level === 44 ? 39 : level === 65 ? 49 : 60;
    this.bits = level === 44 ? 18 : 20;
    this.steps = level === 44 ? 44 : 16;
    this.mostHints = level === 44 ? 80 : level === 65 ? 55 : 75;
    this.challenge = level === 44 ? 32 : level === 65 ? 48 : 64;
  }

  get gamma1(): u32 {
    return this.bits === 18 ? 1 << 17 : 1 << 19;
  }

  get gamma2(): u32 {
    return this.steps === 44 ? 95232 : 261888;
  }

  get beta(): u8 {
    return (this.tau * this.eta) & 255;
  }

  get hintsAt(): int {
    return this.challenge + this.l * 32 * this.bits;
  }

  toHighBits<W extends Width>(d: Cpu<W>, f: Polys): void {
    const half = splat32(d, (this.gamma2 - 1) >>> 0), steps = splat32(d, this.steps);
    const inverse = splat32(d, this.steps === 44 ? 92364889 : 33587233);
    change(d, f, f, x => {
      const high = shr(mulHigh(d, add(x, half), inverse), 12);
      return andNot(high, eq(high, steps));
    });
  }

  /** What is left of `f` without them */
  toLowBits<W extends Width>(d: Cpu<W>, f: Polys, high: PolysIn): void {
    const step = splat32(d, (2 * this.gamma2) >>> 0);
    change(d, f, high, (x, y) => reduced(d, sub(add(x, splat32(d, Q)), mul(y, step))));
  }

  challengeFor(digest: Uint8Array, high: PolysIn): Uint8Array {
    const bits = this.steps === 44 ? 6 : 4;
    const packed: Hidden = new Uint8Array(this.k * 32 * bits);
    pack(high, bits, packed);
    return declassify(shake(this.challenge, digest, packed, NOTHING));
  }

  polyFor(challenge: Uint8Array, c: Polys): void {
    const made = new Uint32Array(N);
    for (let size = 136; !takePlaces(declassify(shake(size, challenge, NOTHING, NOTHING)), this.tau, made); ) size *= 2;
    c.set(made);
  }

  /** There is room for one more at the end of each row. */
  matrixFor(seed: Uint8Array): Uint32Array {
    if (factors.length === 0) fillFactors();
    const { k, l } = this;
    const places = new Uint32Array(k * l), matrix = new Uint32Array(k * (l + 1) * N);
    for (let i = 0; i < places.length; i++) places[i] = (0x1f0000 | (Math.floor(i / l) << 8) | i % l) >>> 0;
    sampleEach(168, 5, seed, places, (chance, i) => takeBelowQ(declassify(chance), matrix.subarray((i + Math.floor(i / l)) * N)));
    return matrix;
  }
}

export class DsaPublicKey {
  readonly sizes: Sizes;
  private readonly digest: Uint8Array;

  /** The end of each row of the matrix is filled in here. */
  constructor(
    level: Level,
    readonly bytes: Uint8Array,
    readonly matrix: Uint32Array,
  ) {
    this.sizes = new Sizes(level);
    this.digest = declassify(shake(64, this.bytes, NOTHING, NOTHING));
    const { k, l } = this.sizes;
    const t: Polys = new Uint32Array(k * N);
    unpack(this.bytes.subarray(32), 10, t);
    fastest(d => {
      change(d, t, t, x => sub(splat32(d, Q), shl(x, DROPPED)));
      transformAll(d, t);
    });
    for (let i = 0; i < k; i++) this.matrix.set(declassify(t).subarray(i * N, (i + 1) * N), (i * (l + 1) + l) * N);
  }

  static of(level: Level, bytes: Uint8Array): DsaPublicKey | null {
    const sizes = new Sizes(level);
    return bytes.length !== 32 + 320 * sizes.k ? null : new DsaPublicKey(level, bytes.slice(), sizes.matrixFor(bytes.subarray(0, 32)));
  }

  /** The context has at most 255 bytes. */
  digestOf(message: Uint8Array, context: Uint8Array): Uint8Array {
    return declassify(shake(64, this.digest, concat(new Uint8Array([0, context.length & 255]), context), message));
  }

  /** The matrix times `v` */
  apply<W extends Width>(d: Cpu<W>, v: PolysIn, out: Polys): void {
    const { k, l } = this.sizes;
    for (let i = 0; i < k; i++) products(d, this.matrix.subarray(i * (l + 1) * N), v, out.subarray(i * N));
  }

  /** False if they are not written in the one way that there is. */
  private useHints(hints: Uint8Array, high: Polys, low: Uint32Array): boolean {
    const { k, mostHints, steps, gamma2 } = this.sizes;
    let at = 0;
    for (let i = 0; i < k; i++) {
      const end = hints[mostHints + i];
      if (end < at || end > mostHints) return false;
      for (const first = at; at < end; at++) {
        if (at > first && hints[at - 1] >= hints[at]) return false;
        const place = i * N + hints[at];
        high[place] = (declassify(high[place] & 63) + (low[place] > 0 && low[place] <= gamma2 ? 1 : steps - 1)) % steps;
      }
    }
    return hints.subarray(at, mostHints).every(x => x === 0);
  }

  verify(message: Uint8Array, context: Uint8Array, signature: Uint8Array): boolean {
    const sizes = this.sizes, { k, l, hintsAt } = sizes;
    if (signature.length !== hintsAt + sizes.mostHints + k) return false;
    const challenge = signature.subarray(0, sizes.challenge);
    const zc: Polys = new Uint32Array((l + 1) * N), low: Polys = new Uint32Array(k * N), high: Polys = new Uint32Array(k * N);
    unpack(signature.subarray(sizes.challenge, hintsAt), sizes.bits, zc.subarray(0, l * N));
    sizes.polyFor(challenge, zc.subarray(l * N));
    const isShort = fastest(d => {
      mirror(d, zc.subarray(0, l * N), sizes.gamma1);
      if (reaches(d, zc.subarray(0, l * N), (sizes.gamma1 - sizes.beta) >>> 0)) return false;
      transformAll(d, zc);
      this.apply(d, zc, low);
      high.set(low);
      sizes.toHighBits(d, high);
      sizes.toLowBits(d, low, high);
      return true;
    });
    if (!isShort || !this.useHints(signature.subarray(hintsAt), high, declassify(low))) return false;
    return isEqual(sizes.challengeFor(this.digestOf(message, context), high), challenge);
  }
}

export class DsaPrivateKey {
  readonly publicKey: DsaPublicKey;
  private readonly key: Hidden;
  /** s1, -s2 and t0, transformed */
  private readonly parts: Polys;

  /** The seed has 32 bytes. */
  constructor(level: Level, seed: In) {
    const sizes = new Sizes(level), { k, l, eta } = sizes;
    const all = shake(128, seed, new Uint8Array([k, l]), NOTHING);
    const matrix = sizes.matrixFor(declassify(all.subarray(0, 32)));
    const parts: Polys = new Uint32Array((l + 2 * k) * N), high: Polys = new Uint32Array(k * N), bytes: Hidden = new Uint8Array(32 + 320 * k);
    sampleEach(136, eta === 2 ? 2 : 3, all.subarray(32, 96), ends(0, l + k), (chance, i) => takeSmall(chance, eta, parts.subarray(i * N)));
    fastest(d => {
      const s1 = parts.subarray(0, l * N), s2 = parts.subarray(l * N, (l + k) * N), t = parts.subarray((l + k) * N);
      transformAll(d, s1);
      for (let i = 0; i < k; i++) products(d, matrix.subarray(i * (l + 1) * N), s1, t.subarray(i * N));
      change(d, t, s2, (x, y) => reduced(d, add(x, reduced(d, y))));
      change(d, high, t, (_, x) => shr(add(x, splat32(d, (1 << (DROPPED - 1)) - 1)), DROPPED));
      change(d, t, high, (x, y) => sub(add(x, splat32(d, Q)), shl(y, DROPPED)));
      mirror(d, s2, Q);
      transformAll(d, parts.subarray(l * N));
    });
    bytes.set(all.subarray(0, 32));
    pack(high, 10, bytes.subarray(32));
    this.publicKey = new DsaPublicKey(level, declassify(bytes), matrix);
    this.key = all.slice(96);
    this.parts = parts;
  }

  /** The places where the two differ. False if there are too many. */
  private putHints(a: PolysIn, b: PolysIn, hints: Uint8Array): boolean {
    const { mostHints } = this.publicKey.sizes;
    let count: u32 = 0;
    for (let i = 0; i < a.length; i++) count = (count + ((-(a[i] ^ b[i]) | 0) >>> 31)) >>> 0;
    if (declassify(count > mostHints)) return false;
    for (let i = 0, at = 0; i < a.length; i++) {
      if (declassify(a[i] !== b[i])) hints[at++] = i & 255;
      if ((i & 255) === 255) hints[mostHints + (i >> 8)] = at;
    }
    return true;
  }

  private attempt<W extends Width>(d: Cpu<W>, digest: Uint8Array, seed: In, round: int, signature: Uint8Array): boolean {
    const known = this.publicKey, sizes = known.sizes, { k, l, bits, gamma1, gamma2, beta } = sizes;
    const chance: Hidden = new Uint8Array(l * 680), packed: Hidden = new Uint8Array(l * 32 * bits);
    const z: Polys = new Uint32Array(l * N), y: Polys = new Uint32Array(l * N), c: Polys = new Uint32Array(N);
    const w: Polys = new Uint32Array(k * N), high: Polys = new Uint32Array(k * N), other: Polys = new Uint32Array(k * N);
    shakeEach(136, seed, ends(round * l, l), chance);
    for (let i = 0; i < l; i++) unpack(chance.subarray(i * 680, (i + 1) * 680), bits, z.subarray(i * N, (i + 1) * N));
    mirror(d, z, gamma1);
    y.set(z);
    transformAll(d, y);
    known.apply(d, y, w);
    high.set(w);
    sizes.toHighBits(d, high);
    const challenge = sizes.challengeFor(digest, high);
    sizes.polyFor(challenge, c);
    transform(d, c);
    eachTimes(d, this.parts.subarray(0, l * N), c, y);
    addTo(d, z, y);
    eachTimes(d, this.parts.subarray(l * N, (l + k) * N), c, other);
    addTo(d, w, other);
    high.set(w);
    sizes.toHighBits(d, high);
    other.set(w);
    sizes.toLowBits(d, other, high);
    if (reaches(d, z, (gamma1 - beta) >>> 0) || reaches(d, other, (gamma2 - beta) >>> 0)) return false;
    eachTimes(d, this.parts.subarray((l + k) * N), c, other);
    if (reaches(d, other, gamma2)) return false;
    addTo(d, w, other);
    sizes.toHighBits(d, w);
    if (!this.putHints(w, high, signature.subarray(sizes.hintsAt))) return false;
    mirror(d, z, gamma1);
    pack(z, bits, packed);
    signature.set(challenge);
    signature.set(declassify(packed), challenge.length);
    return true;
  }

  sign(message: Uint8Array, context: Uint8Array): Uint8Array {
    const { hintsAt, mostHints, k } = this.publicKey.sizes;
    const digest = this.publicKey.digestOf(message, context), signature = new Uint8Array(hintsAt + mostHints + k);
    const seed = shake(64, this.key, randomSecret(32), digest);
    for (let round = 0; !fastest(d => this.attempt(d, digest, seed, round, signature)); ) round = (round + 1) & 0xffff;
    return signature;
  }
}
