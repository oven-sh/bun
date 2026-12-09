"use dough";
// P-224, P-256, P-384 and P-521 (SP 800-186): ECDH (SEC 1) and ECDSA (FIPS 186-5).
import { addWords, at256, declassify, fillRandomly, mask64, simd512, subWords, u64, wrapAddWords, wrapSubWords } from "dough";
import type { Cpu } from "dough";
import { fromHex } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { Digest, Hash } from "./hash.ts";
import { ladderInLanes, ROUNDS, ROWS, timesBaseInLanes, WIDTH } from "./lanes256.ts";
import { pickRow, signedDigit, sparseDigits, spread } from "./table.ts";
import type { Row } from "./table.ts";
import { Modulus, chosen, constantsFor, fastest, isBelow, isZero, read, readBig, reduced, small, write, writeBig } from "./words.ts";
import type { Four, Nine, Six } from "./words.ts";

/** (x / z^2, y / z^3), or the point at infinity if z is 0. */
class Point<T extends u64[]> implements Value {
  constructor(
    readonly x: T,
    readonly y: T,
    readonly z: T,
  ) {}
}

function doubled<T extends u64[], D>(f: Modulus<T, D>, p: Point<T>): Point<T> {
  const y2 = f.twice(p.y);
  const zz = f.squared(p.z), yy4 = f.squared(y2);
  const m = f.times(f.plus(p.x, zz), f.minus(p.x, zz));
  const s = f.times(yy4, p.x);
  const m3 = f.plus(f.twice(m), m);
  const x = f.minus(f.squared(m3), f.twice(s));
  return new Point(x, f.minus(f.times(f.minus(s, x), m3), f.half(f.squared(yy4))), f.times(y2, p.z));
}

/** The sum of (u, s) and (u + h, s + r), which have z / h in common. It is all zeros if they are the same. */
function joined<T extends u64[], D>(f: Modulus<T, D>, u: T, s: T, h: T, r: T, z: T): Point<T> {
  "use inline";
  const hh = f.squared(h);
  const hhh = f.times(hh, h), v = f.times(hh, u);
  const x = f.minus(f.minus(f.squared(r), hhh), f.twice(v));
  return new Point(x, f.minus(f.times(f.minus(v, x), r), f.times(hhh, s)), z);
}

function added<T extends u64[], D>(f: Modulus<T, D>, p: Point<T>, q: Point<T>): Point<T> {
  const pp = f.squared(p.z), qq = f.squared(q.z);
  const u = f.times(p.x, qq), s = f.times(p.y, f.times(qq, q.z));
  const h = f.minus(f.times(q.x, pp), u);
  return joined(f, u, s, h, f.minus(f.times(q.y, f.times(pp, p.z)), s), f.times(f.times(p.z, q.z), h));
}

function addedAffine<T extends u64[], D>(f: Modulus<T, D>, p: Point<T>, x: T, y: T): Point<T> {
  const pp = f.squared(p.z);
  const h = f.minus(f.times(x, pp), p.x);
  return joined(f, p.x, p.y, h, f.minus(f.times(y, f.times(pp, p.z)), p.y), f.times(p.z, h));
}

/** `sum`, unless one of the two is at infinity. */
function unlessInfinite<T extends u64[]>(sum: Point<T>, p: Point<T>, q: Point<T>): Point<T> {
  "use inline";
  const first = mask64(isZero(p.z)), second = mask64(isZero(q.z));
  return new Point(chosen(second, p.x, chosen(first, q.x, sum.x)), chosen(second, p.y, chosen(first, q.y, sum.y)), chosen(second, p.z, chosen(first, q.z, sum.z)));
}

/** The same for what is public, and `q` is finite, but may be `p`. */
function withCare<T extends u64[], D>(f: Modulus<T, D>, sum: Point<T>, p: Point<T>, q: Point<T>): Point<T> {
  "use inline";
  if (!isZero(sum.z)) return sum;
  return isZero(p.z) ? q : isZero(sum.x) ? doubled(f, q) : sum;
}

export abstract class Curve {
  constructor(
    readonly name: string,
    readonly bits: u16,
    /** Of a coordinate and of a private key. */
    readonly size: int,
    /** p, a, b, x, y and n. */
    readonly domain: Lasting<Uint8Array>[],
  ) {}

  abstract isPrivateKey(secret: In): boolean;
  abstract generate(): Hidden;
  /** Not compressed. */
  abstract publicKey(secret: In): Uint8Array;
  /** The form that is not compressed, or null if it is not on the curve. */
  abstract checked(point: Uint8Array): Uint8Array | null;
  /** The x of the product, or null if the point is none. */
  abstract agree(secret: In, point: Uint8Array): Hidden | null;
  /** r and s. */
  abstract sign(secret: In, digest: Uint8Array): Uint8Array;
  abstract verify(point: Uint8Array, digest: Uint8Array, signature: Uint8Array): boolean;
}

const COMB = 6;

function lessThree(p: string): Uint8Array {
  const a = fromHex(p);
  for (let i = a.length - 1, less = 3; i >= 0 && less > 0; i--) {
    const left = a[i] - less;
    a[i] = left & 255;
    less = left < 0 ? 1 : 0;
  }
  return a;
}

class Short<T extends u64[]> extends Curve {
  private readonly p: T;
  private readonly n: T;
  private readonly forP: [u64, T];
  private readonly forN: [u64, T];
  private readonly one: T;
  private readonly b: T;
  private readonly base: Point<T>;
  private comb: BigUint64Array = new BigUint64Array(0);
  private odd: BigUint64Array = new BigUint64Array(0);
  private lanes: BigUint64Array = new BigUint64Array(0);

  constructor(name: string, bits: u16, zero: T, p: string, n: string, b: string, x: string, y: string) {
    super(name, bits, (bits + 7) >> 3, [fromHex(p), lessThree(p), fromHex(b), fromHex(x), fromHex(y), fromHex(n)]);
    this.p = readBig(zero, fromHex(p));
    this.n = readBig(zero, fromHex(n));
    this.forP = constantsFor(this.p);
    this.forN = constantsFor(this.n);
    const f = new Modulus(0, this.p, this.forP[0], this.forP[1]);
    this.one = f.into(small(zero, 1n));
    this.b = f.into(readBig(zero, fromHex(b)));
    this.base = new Point(f.into(readBig(zero, fromHex(x))), f.into(readBig(zero, fromHex(y))), this.one);
  }

  private field<D>(d: D): Modulus<T, D> {
    return new Modulus(d, this.p, this.forP[0], this.forP[1]);
  }

  private scalars<D>(d: D): Modulus<T, D> {
    return new Modulus(d, this.n, this.forN[0], this.forN[1]);
  }

  private width(coordinates: int): int {
    return (this.p.length * coordinates + 7) & -8;
  }

  /** x and y of the base point times 1, 2, 3... or 1, 3, 5... It is doubled `apart` times for the next group. */
  private multiples<D>(f: Modulus<T, D>, groups: int, count: int, isOdd: boolean, apart: int = COMB): BigUint64Array {
    const words = this.p.length;
    const width = this.width(2);
    const table = new BigUint64Array(groups * count * width);
    const rest = new BigUint64Array(groups * count * words * 2);
    let base = this.base;
    let product = this.one;
    for (let group = 0, row = 0; group < groups; group++) {
      const step = isOdd ? doubled(f, base) : base;
      let p = base;
      for (let i = 0; i < count; i++, row++) {
        write(table, row * width, p.x);
        write(table, row * width + words, p.y);
        write(rest, row * words * 2, p.z);
        write(rest, row * words * 2 + words, product);
        product = f.times(product, p.z);
        p = withCare(f, added(f, p, step), p, step);
      }
      for (let i = 0; i < apart; i++) base = doubled(f, base);
    }
    let inverse = f.inverse(product);
    for (let row = groups * count - 1; row >= 0; row--) {
      const over = f.times(inverse, read(product, rest, row * words * 2 + words));
      inverse = f.times(inverse, read(product, rest, row * words * 2));
      const squared = f.squared(over);
      write(table, row * width, f.times(read(product, table, row * width), squared));
      write(table, row * width + words, f.times(read(product, table, row * width + words), f.times(squared, over)));
    }
    return table;
  }

  private tableForLanes<D>(f: Modulus<T, D>): BigUint64Array {
    const points = this.multiples(f, 4 * ROUNDS, ROWS, true, WIDTH), table = new BigUint64Array(points.length);
    const sixteen = f.into(small(this.p, 16n));
    for (let at = 0; at < points.length; at += 4) {
      const group = Math.floor(at / (ROWS * 8));
      let to = ((group % ROUNDS) * ROWS * 8 + (at % (ROWS * 8))) * 4 + Math.floor(group / ROUNDS) - 4;
      for (const word of f.times(read(this.p, points, at), sixteen)) table[(to += 4)] = word;
    }
    return table;
  }

  private timesBaseOf256<D>(f: Modulus<T, D>, d: Cpu<256, "avx2" | "avx512">, k: Secret<T>): Secret<Point<T>> {
    if (this.lanes.length === 0) this.lanes = this.tableForLanes(f);
    const { p } = this, isEven = mask64((k[0] & 1n) === 0n);
    const odd = chosen(isEven, wrapSubWords(this.n, k), k);
    const [x, y, z] = timesBaseInLanes(d, this.lanes, [odd[0], odd[1], odd[2], odd[3]], [p[0], p[1], p[2], p[3]]);
    const given = p.map((_, i) => y[i]) as T;
    return new Point(p.map((_, i) => x[i]) as T, chosen(isEven, f.minus(small(p, 0n), given), given), p.map((_, i) => z[i]) as T);
  }

  /** For 0 < k < n no sum is that of a point and itself: what is added is larger than all that came before. */
  private timesBase<D>(f: Modulus<T, D>, k: Secret<T>): Secret<Point<T>> {
    const wide = simd512();
    if (k.length === 4 && this.bits === 256 && wide !== null) return this.timesBaseOf256(f, at256(wide), k);
    const groups = Math.floor(this.bits / COMB) + 1;
    if (this.comb.length === 0) this.comb = this.multiples(f, groups, 1 << (COMB - 1), false);
    const digits = spread(k);
    const row: Row = new BigUint64Array(this.width(2));
    const zero = small(this.p, 0n);
    let p: Secret<Point<T>> = new Point(zero, zero, zero);
    for (let i = 0; i < groups; i++) {
      const [size, isNegative] = signedDigit(digits, i, COMB);
      pickRow(this.comb, i * (row.length << (COMB - 1)), 1 << (COMB - 1), size, row);
      const x = read(zero, row, 0), y = read(zero, row, zero.length);
      const q = new Point(x, chosen(mask64(isNegative), f.minus(zero, y), y), chosen(mask64(size === 0), zero, this.one));
      p = unlessInfinite(addedAffine(f, p, q.x, q.y), p, q);
    }
    return p;
  }

  /**
   * a, b, c and e, where the multiple is (x (1 + a / b), y (1 + c / e)). The bits are those of k + n or k + 2 n, whichever has 257.
   * For k = -2, -1, 0 and 1 the ladder meets the point at infinity, and b is 0. So it is for x = 0.
   */
  private fractions<D>(f: Modulus<T, D>, d: Cpu<256, "avx2" | "avx512">, k: Secret<T>, { x, y }: Point<T>): Secret<[T, T, T, T]> {
    const { p } = this, sixteen = f.into(small(p, 16n)), thrice = (a: T): T => f.plus(f.twice(a), a);
    const [once, carry] = addWords(k, this.n), padded = chosen(mask64(carry === 0n), wrapAddWords(once, this.n), once);
    const bits: Row = new BigUint64Array(4);
    write(bits, 0, padded);
    const slope = thrice(f.minus(f.squared(x), this.one)), zz = f.squared(f.twice(y));
    const rest = f.minus(f.minus(f.squared(slope), f.times(thrice(x), zz)), zz), four = (a: T): Four => [a[0], a[1], a[2], a[3]];
    const into = (a: T): Four => four(f.times(a, sixteen)), like = (a: Four): T => p.map((_, i) => a[i]) as T;
    const all = ladderInLanes(d, bits, into(rest), into(zz), into(slope), four(p));
    const u = like(all[0]), v = like(all[1]), m = like(all[2]), e = f.times(like(all[3]), like(all[4]));
    const wanted = chosen(mask64((padded[0] & 1n) === 1n), u, v), b = f.minus(f.minus(f.squared(m), u), v);
    return [thrice(wanted), b, f.twice(f.times(m, wanted)), e];
  }

  /** Only the last sum can be that of a point and itself, for k = n - 2 (n mod 32), if there is such a digit. */
  private times<D>(f: Modulus<T, D>, k: Secret<T>, point: Point<T>): Secret<Point<T>> {
    const words = this.p.length;
    const row: Row = new BigUint64Array(this.width(3));
    const table = new BigUint64Array(16 * row.length);
    const rowAt = (i: int): Point<T> => new Point(read(this.p, table, i * row.length), read(this.p, table, i * row.length + words), read(this.p, table, i * row.length + words * 2));
    for (let i = 0; i < 16; i++) {
      const p = i === 0 ? point : (i & 1) === 1 ? doubled(f, rowAt(i >> 1)) : addedAffine(f, rowAt(i - 1), point.x, point.y);
      write(table, i * row.length, p.x);
      write(table, i * row.length + words, p.y);
      write(table, i * row.length + words * 2, p.z);
    }
    const digits = spread(k);
    const zero = small(this.p, 0n);
    const top = Math.floor(this.bits / 5);
    let p: Secret<Point<T>> = new Point(zero, zero, zero);
    for (let i = top; i >= 0; i--) {
      if (i < top) for (let twice = 0; twice < 5; twice++) p = doubled(f, p);
      const [size, isNegative] = signedDigit(digits, i, 5);
      pickRow(table, 0, 16, size, row);
      const y = read(zero, row, words);
      const q = new Point(read(zero, row, 0), chosen(mask64(isNegative), f.minus(zero, y), y), read(zero, row, words * 2));
      const sum = added(f, p, q);
      p = unlessInfinite(sum, p, q);
      if (i > 0 || (this.n[0] & 31n) > 16n) continue;
      const twice = doubled(f, q), isSame = mask64(isZero(sum.x)) & mask64(isZero(p.z));
      p = new Point(chosen(isSame, twice.x, p.x), chosen(isSame, twice.y, p.y), chosen(isSame, twice.z, p.z));
    }
    return p;
  }

  /** If there is one. Tonelli and Shanks, for P-224: p - 1 is 2^96 (2^128 - 1), and 11 is no square. */
  private root<D>(f: Modulus<T, D>, a: T): T {
    if (this.bits !== 224) return f.power(a, f.half(f.half(small(this.p, 1n))));
    const odd = this.p.map((_, i) => (i < 2 ? 0xffffffffffffffffn : 0n)) as T;
    let c = f.power(f.into(small(this.p, 11n)), odd), t = f.power(a, odd);
    let y = f.power(a, this.p.map((_, i) => (i === 1 ? 0x8000000000000000n : 0n)) as T);
    for (let i = 95; i > 0; i--) {
      let b = t;
      for (let k = 1; k < i; k++) b = f.squared(b);
      const isOne = isZero(f.minus(b, this.one));
      if (!isOne) y = f.times(y, c);
      c = f.squared(c);
      if (!isOne) t = f.times(t, c);
    }
    return y;
  }

  private decoded<D>(f: Modulus<T, D>, bytes: Uint8Array): Point<T> | null {
    const isShort = bytes.length === 1 + this.size && (bytes[0] === 2 || bytes[0] === 3);
    if (!isShort && (bytes.length !== 1 + 2 * this.size || bytes[0] !== 4)) return null;
    const givenX = readBig(this.p, bytes.subarray(1, 1 + this.size)), givenY = readBig(this.p, bytes.subarray(1 + this.size));
    if (!isBelow(givenX, this.p) || !isBelow(givenY, this.p)) return null;
    const x = f.into(givenX);
    const yy = f.plus(f.times(f.minus(f.squared(x), f.plus(f.plus(this.one, this.one), this.one)), x), this.b);
    let y = f.into(givenY);
    if (isShort) {
      y = this.root(f, yy);
      if ((f.outOf(y)[0] & 1n) !== u64(bytes[0] & 1)) y = f.minus(small(this.p, 0n), y);
    }
    return isZero(f.minus(f.squared(y), yy)) ? new Point(x, y, this.one) : null;
  }

  private encoded(x: T, y: T): Uint8Array {
    const out = new Uint8Array(1 + 2 * this.size);
    out[0] = 4;
    writeBig(out.subarray(1, 1 + this.size), x);
    writeBig(out.subarray(1 + this.size), y);
    return out;
  }

  /** The first bits, as many as n has, modulo n. */
  private truncated(digest: Uint8Array): T {
    return reduced(readBig(this.n, digest.subarray(0, this.size)), 0n, this.n);
  }

  isPrivateKey(secret: In): boolean {
    if (secret.length !== this.size) return false;
    const k = readBig(this.n, secret);
    return declassify(mask64(isZero(k)) & 1n) === 0n && declassify(isBelow(k, this.n));
  }

  generate(): Hidden {
    const secret: Hidden = new Uint8Array(this.size);
    do {
      fillRandomly(secret);
      secret[0] &= 255 >> (this.size * 8 - this.bits);
    } while (!this.isPrivateKey(secret));
    return secret;
  }

  publicKey(secret: In): Uint8Array {
    return fastest(d => {
      const f = this.field(d);
      const p = this.timesBase(f, readBig(this.n, secret));
      const over = f.inverse(p.z);
      const squared = f.squared(over);
      return this.encoded(declassify(f.outOf(f.times(p.x, squared))), declassify(f.outOf(f.times(p.y, f.times(squared, over)))));
    });
  }

  checked(point: Uint8Array): Uint8Array | null {
    return fastest(d => {
      const f = this.field(d);
      const p = this.decoded(f, point);
      return p === null ? null : this.encoded(f.outOf(p.x), f.outOf(p.y));
    });
  }

  agree(secret: In, point: Uint8Array): Hidden | null {
    return fastest(d => {
      const f = this.field(d);
      const given = this.decoded(f, point);
      if (given === null) return null;
      const k = readBig(this.n, secret), wide = simd512();
      const out: Hidden = new Uint8Array(this.size);
      if (k.length === 4 && this.bits === 256 && wide !== null && !isZero(given.x)) {
        const [a, b] = this.fractions(f, at256(wide), chosen(mask64(k[3] >> 63n === 1n), wrapSubWords(this.n, k), k), given);
        writeBig(out, f.outOf(f.times(given.x, f.plus(this.one, f.times(a, f.inverse(b))))));
        return out;
      }
      const p = this.times(f, k, given);
      writeBig(out, f.outOf(f.times(p.x, f.squared(f.inverse(p.z)))));
      return out;
    });
  }

  /** From the key, the message and chance, so that it is enough if chance or the key is unknown. It has 64 bits more than n before it is reduced. */
  private nonce<D>(s: Modulus<T, D>, secret: In, digest: Uint8Array): Secret<T> {
    const wide: Hidden = new Uint8Array(128);
    fillRandomly(wide.subarray(0, 32));
    const h = new Hash(Digest.Sha512);
    h.update(wide.subarray(0, 32));
    h.update(secret);
    h.update(digest);
    const other = h.copy();
    wide.set(h.finish(), 64);
    if (this.bits > 448) {
      other.update(wide.subarray(64));
      wide.set(other.finish());
    }
    const cut = 128 - this.p.length * 8;
    return s.intoFromWide(readBig(this.n, wide.subarray(cut)), readBig(this.n, wide.subarray(cut - 16, cut)));
  }

  sign(secret: In, digest: Uint8Array): Uint8Array {
    return fastest(d => {
      const f = this.field(d), s = this.scalars(d);
      for (;;) {
        const k = this.nonce(s, secret, digest);
        const p = this.timesBase(f, s.outOf(k));
        const r = reduced(declassify(f.outOf(f.times(p.x, f.squared(f.inverse(p.z))))), 0n, this.n);
        const proof = declassify(s.times(s.inverse(k), s.plus(this.truncated(digest), s.times(s.into(r), readBig(this.n, secret)))));
        if (isZero(r) || isZero(proof)) continue;
        const out = new Uint8Array(2 * this.size);
        writeBig(out.subarray(0, this.size), r);
        writeBig(out.subarray(this.size), proof);
        return out;
      }
    });
  }

  private holds<D>(f: Modulus<T, D>, s: Modulus<T, D>, point: Uint8Array, digest: Uint8Array, signature: Uint8Array): boolean {
    const key = this.decoded(f, point);
    const r = readBig(this.n, signature.subarray(0, this.size)), proof = readBig(this.n, signature.subarray(this.size));
    if (key === null || isZero(r) || isZero(proof) || !isBelow(r, this.n) || !isBelow(proof, this.n)) return false;
    const over = s.inverse(s.into(proof));
    const p = this.timesBoth(f, s.times(over, this.truncated(digest)), s.times(over, r), key);
    if (isZero(p.z)) return false;
    const zz = f.squared(p.z);
    if (isZero(f.minus(f.times(f.into(r), zz), p.x))) return true;
    return isBelow(r, subWords(this.p, this.n)[0]) && isZero(f.minus(f.times(f.into(addWords(r, this.n)[0]), zz), p.x));
  }

  /** Of what is public */
  private timesBoth<D>(f: Modulus<T, D>, first: T, second: T, key: Point<T>): Point<T> {
    const wide = simd512();
    if (first.length === 4 && this.bits === 256 && wide !== null) {
      const all = this.fractions(f, at256(wide), second, key), hidden = this.timesBaseOf256(f, at256(wide), first);
      const a = declassify(all[0]), b = declassify(all[1]), c = declassify(all[2]), e = declassify(all[3]);
      const p = new Point(declassify(hidden.x), declassify(hidden.y), declassify(hidden.z)), bee = f.times(b, f.squared(e));
      const x = f.times(f.times(key.x, f.plus(a, b)), bee), y = f.times(f.times(key.y, f.plus(c, e)), f.times(bee, f.squared(b)));
      const q = new Point(x, y, f.times(b, e));
      if (!isZero(q.z)) return withCare(f, added(f, p, q), p, q);
    }
    if (this.odd.length === 0) this.odd = this.multiples(f, 1, 64, true);
    const ofBase = sparseDigits(first, 8), ofKey = sparseDigits(second, 5);
    const table: Point<T>[] = [key];
    const twice = doubled(f, key);
    for (let i = 0; i < 7; i++) table.push(added(f, table[i], twice));
    const zero = small(this.p, 0n);
    let p = new Point(zero, zero, zero);
    let i = this.bits;
    while (i > 0 && ofBase[i] === 0 && ofKey[i] === 0) i--;
    for (; i >= 0; i--) {
      p = doubled(f, p);
      if (ofKey[i] !== 0) {
        const row = table[Math.abs(ofKey[i]) >> 1];
        const q = ofKey[i] > 0 ? row : new Point(row.x, f.minus(zero, row.y), row.z);
        p = withCare(f, added(f, p, q), p, q);
      }
      if (ofBase[i] !== 0) {
        const at = (Math.abs(ofBase[i]) >> 1) * this.width(2);
        const x = read(zero, this.odd, at), y = read(zero, this.odd, at + zero.length);
        const q = new Point(x, ofBase[i] > 0 ? y : f.minus(zero, y), this.one);
        p = withCare(f, addedAffine(f, p, q.x, q.y), p, q);
      }
    }
    return p;
  }

  verify(point: Uint8Array, digest: Uint8Array, signature: Uint8Array): boolean {
    return signature.length === 2 * this.size && fastest(d => this.holds(this.field(d), this.scalars(d), point, digest, signature));
  }
}

let least: Curve | null = null;
let first: Curve | null = null;
let second: Curve | null = null;
let third: Curve | null = null;

function p224(): Curve {
  return (least ??= new Short<Four>(
    "secp224r1",
    224,
    [0n, 0n, 0n, 0n],
    "ffffffffffffffffffffffffffffffff000000000000000000000001",
    "ffffffffffffffffffffffffffff16a2e0b8f03e13dd29455c5c2a3d",
    "b4050a850c04b3abf54132565044b0b7d7bfd8ba270b39432355ffb4",
    "b70e0cbd6bb4bf7f321390b94a03c1d356c21122343280d6115c1d21",
    "bd376388b5f723fb4c22dfe6cd4375a05a07476444d5819985007e34",
  ));
}

export function p256(): Curve {
  return (first ??= new Short<Four>(
    "prime256v1",
    256,
    [0n, 0n, 0n, 0n],
    "ffffffff00000001000000000000000000000000ffffffffffffffffffffffff",
    "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551",
    "5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b",
    "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296",
    "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5",
  ));
}

export function p384(): Curve {
  return (second ??= new Short<Six>(
    "secp384r1",
    384,
    [0n, 0n, 0n, 0n, 0n, 0n],
    "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffff",
    "ffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973",
    "b3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef",
    "aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7",
    "3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f",
  ));
}

export function p521(): Curve {
  return (third ??= new Short<Nine>(
    "secp521r1",
    521,
    [0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n],
    "01" + "ff".repeat(65),
    "01" + "ff".repeat(32) + "fa51868783bf2f966b7fcc0148f709a5d03bb5c9b8899c47aebb6fb71e91386409",
    "51953eb9618e1c9a1f929a21a0b68540eea2da725b99b315f3b8b489918ef109e156193951ec7e937b1652c0bd3bb1bf073573df883d2c34f1ef451fd46b503f00",
    "c6858e06b70404e9cd9e3ecb662395b4429c648139053fb521f828af606b4d3dbaa14b5e77efe75928fe1dc127a2ffa8de3348b3c1856a429bf97e7e31c2e5bd66",
    "011839296a789a3bc0045c8a5fb42c7d1bd998f54449579b446817afbd17273e662c97ee72995ef42640c550b9013fad0761353c7086a272c24088be94769fd16650",
  ));
}

export function curveOf(bits: int): Curve | null {
  return bits === 256 ? p256() : bits === 384 ? p384() : bits === 521 ? p521() : bits === 224 ? p224() : null;
}
