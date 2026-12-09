"use dough";
// X25519 (RFC 7748) and Ed25519 (RFC 8032).
import { at256, declassify, mask64, simd512, subWords, u64, wrapAddWords, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { isEqual } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { add, addNarrow, inverse, least, mul, nearlyRoot, scaled, squared, sub, subNarrow, withoutTop } from "./field25519.ts";
import { Digest, Hash } from "./hash.ts";
import { ladderInLanes, timesBaseInLanes } from "./lanes25519.ts";
import { pickRow, signedDigit, sparseDigits, spread } from "./table.ts";
import type { Row } from "./table.ts";
import { Modulus, chosen, fastest, isBelow, isZero, read, readLittle, write, writeLittle } from "./words.ts";
import type { Four } from "./words.ts";

const ZERO: Four = [0n, 0n, 0n, 0n];
const ONE: Four = [1n, 0n, 0n, 0n];
const D: Four = [0x75eb4dca135978a3n, 0x700a4d4141d8abn, 0x8cc740797779e898n, 0x52036cee2b6ffe73n];
const TWICE_D = add(D, D);
const ROOT_OF_MINUS_ONE: Four = [0xc4ee1b274a0ea0b0n, 0x2f431806ad2fe478n, 0x2b4d00993dfbd7a7n, 0x2b8324804fc1df0bn];
const ORDER: Four = [0x5812631a5cf5d3edn, 0x14def9dea2f79cd6n, 0n, 0x1000000000000000n];

function order<C>(d: C): Modulus<Four, C> {
  return new Modulus<Four, C>(d, ORDER, 0xd2b51da312547e1bn, [0xa40611e3449c0f01n, 0xd00e1ba768859347n, 0xceec73d217f5be65n, 0x399411b7c309a3dn]);
}

function clamped(k: Four): Four {
  return [k[0] & 0xfffffffffffffff8n, k[1], k[2], (k[3] & 0x7fffffffffffffffn) | 0x4000000000000000n];
}

/** (x / z, y / z), and t = x y / z */
class Point implements Value {
  constructor(
    readonly x: Four,
    readonly y: Four,
    readonly z: Four,
    readonly t: Four,
  ) {}
}

/** (e / g, h / f) */
class Sum implements Value {
  constructor(
    readonly e: Four,
    readonly f: Four,
    readonly g: Four,
    readonly h: Four,
  ) {}

  point<C>(d: C): Point {
    return new Point(mul(d, this.e, this.f), mul(d, this.g, this.h), mul(d, this.f, this.g), mul(d, this.e, this.h));
  }

  doubled<C>(d: C): Sum {
    return doubled(d, mul(d, this.e, this.f), mul(d, this.g, this.h), mul(d, this.f, this.g));
  }
}

function doubled<C>(d: C, x: Four, y: Four, z: Four): Sum {
  "use inline";
  const a = squared(d, x), b = squared(d, y), c = squared(d, z);
  const h = add(a, b), g = sub(a, b);
  return new Sum(sub(h, squared(d, add(x, y))), add(add(c, c), g), g, h);
}

/** The other point is given as y + x, y - x and 2 d t, and `zz` is twice the product of the two z. */
function added<C>(d: C, p: Point, more: Four, less: Four, t: Four, zz: Four): Sum {
  const a = mul(d, sub(p.y, p.x), less), b = mul(d, add(p.y, p.x), more), c = mul(d, p.t, t);
  return new Sum(sub(b, a), sub(zz, c), add(zz, c), add(b, a));
}

const WIDTH = 16;

function putRow<C>(d: C, table: BigUint64Array, at: int, p: Point): void {
  write(table, at, add(p.y, p.x));
  write(table, at + 4, sub(p.y, p.x));
  write(table, at + 8, mul(d, p.t, TWICE_D));
}

/** Rows with z = 1 for the points, of which `all` has x, y and z. */
function rowsFor<C>(d: C, all: BigUint64Array): BigUint64Array {
  const count = Math.floor(all.length / 16);
  const table = new BigUint64Array(count * WIDTH);
  let product = ONE;
  for (let i = 0; i < count; i++) {
    write(all, i * 16 + 12, product);
    product = mul(d, product, read(ONE, all, i * 16 + 8));
  }
  let rest = inverse(d, product);
  for (let i = count - 1; i >= 0; i--) {
    const over = mul(d, rest, read(ONE, all, i * 16 + 12));
    rest = mul(d, rest, read(ONE, all, i * 16 + 8));
    const x = mul(d, read(ONE, all, i * 16), over), y = mul(d, read(ONE, all, i * 16 + 4), over);
    putRow(d, table, i * WIDTH, new Point(x, y, ONE, mul(d, x, y)));
  }
  return table;
}

function plus<C>(d: C, p: Point, q: Point): Point {
  const zz = mul(d, p.z, q.z);
  return added(d, p, add(q.y, q.x), sub(q.y, q.x), mul(d, q.t, TWICE_D), add(zz, zz)).point(d);
}

/** In each group `first`, `first + step`... times the base point, which is multiplied by 256 for the next group. */
function multiplesOfBase<C>(d: C, groups: int, count: int, isOdd: boolean): BigUint64Array {
  const x: Four = [0xc9562d608f25d51an, 0x692cc7609525a7b2n, 0xc0a4e231fdd6dc5cn, 0x216936d3cd6e53fen];
  const y: Four = [0x6666666666666658n, 0x6666666666666666n, 0x6666666666666666n, 0x6666666666666666n];
  const all = new BigUint64Array(groups * count * 16);
  let base = new Point(x, y, ONE, mul(d, x, y));
  for (let group = 0; group < groups; group++) {
    const step = isOdd ? plus(d, base, base) : base;
    let p = base;
    for (let i = 0; i < count; i++) {
      const at = (group * count + i) * 16;
      write(all, at, p.x);
      write(all, at + 4, p.y);
      write(all, at + 8, p.z);
      p = plus(d, p, step);
    }
    for (let i = 0; i < 8; i++) base = doubled(d, base.x, base.y, base.z).point(d);
  }
  return rowsFor(d, all);
}

let comb: BigUint64Array = new BigUint64Array(0);
let odd: BigUint64Array = new BigUint64Array(0);
let lanes: BigUint64Array = new BigUint64Array(0);

function tableForLanes<C>(d: C): BigUint64Array {
  const rows = multiplesOfBase(d, 32, 8, true), table = new BigUint64Array(rows.length - (rows.length >> 2));
  for (let i = 0; i < table.length; i++) {
    const row = Math.floor(i / 48);
    table[i] = rows[((i & 3) * 64 + row) * WIDTH + ((i % 48) >> 2)];
  }
  return table;
}

function timesBaseAtOnce<C>(d: C, wide: Cpu<256, "avx2" | "avx512">, k: Secret<Four>): Secret<Point> {
  if (lanes.length === 0) lanes = tableForLanes(d);
  const [x, y, z, t] = timesBaseInLanes(wide, lanes, chosen(mask64((k[0] & 1n) === 0n), wrapAddWords(k, ORDER), k), TWICE_D);
  return new Point(x, y, z, t);
}

/** `k` is less than 2^255. */
function timesBase<C>(d: C, k: Secret<Four>): Secret<Point> {
  const wide = simd512();
  if (wide !== null) return timesBaseAtOnce(d, at256(wide), k);
  if (comb.length === 0) comb = multiplesOfBase(d, 32, 8, false);
  const digits = spread(k);
  const row: Row = new BigUint64Array(WIDTH);
  let p: Secret<Point> = new Point(ZERO, ONE, ONE, ZERO);
  for (const first of [1, 0]) {
    for (let i = first; i < 64; i += 2) {
      const [size, isNegative] = signedDigit(digits, i, 4);
      pickRow(comb, (i >> 1) * 8 * WIDTH, 8, size, row);
      const nothing = mask64(size === 0) & 1n;
      row[0] |= nothing;
      row[4] |= nothing;
      const flip = mask64(isNegative);
      const more = read(ONE, row, 0), less = read(ONE, row, 4), t = read(ONE, row, 8);
      p = added(d, p, chosen(flip, less, more), chosen(flip, more, less), chosen(flip, sub(ZERO, t), t), add(p.z, p.z)).point(d);
    }
    if (first === 1) p = doubled(d, p.x, p.y, p.z).doubled(d).doubled(d).doubled(d).point(d);
  }
  return p;
}

function ladder<C>(d: C, k: Secret<Four>, u: Four): Secret<Four> {
  const bits: Row = new BigUint64Array(4);
  write(bits, 0, k);
  const wide = simd512();
  if (wide !== null) {
    const [x, z] = ladderInLanes(at256(wide), bits, u, ONE);
    return least(mul(d, x, inverse(d, z)));
  }
  let x2 = ONE, z2 = ZERO, x3 = u, z3 = ONE;
  let swapped: u64 = 0n;
  for (let i = 254; i >= 0; i--) {
    const now = mask64(((bits[i >> 6] >> u64(i & 63)) & 1n) === 1n);
    const swap = now ^ swapped;
    swapped = now;
    const a0 = addNarrow(x2, z2), b0 = subNarrow(x2, z2), c0 = addNarrow(x3, z3), d0 = subNarrow(x3, z3);
    const aa = squared(d, chosen(swap, c0, a0)), bb = squared(d, chosen(swap, d0, b0));
    const da = mul(d, d0, a0), cb = mul(d, c0, b0);
    const e = subNarrow(aa, bb);
    x3 = squared(d, addNarrow(da, cb));
    z3 = mul(d, u, squared(d, subNarrow(da, cb)));
    x2 = mul(d, aa, bb);
    z2 = mul(d, e, addNarrow(aa, scaled(e, 121665n)));
  }
  return least(mul(d, x2, inverse(d, z2)));
}

/** False if the point has a small order. */
export function x25519(secret: In, point: Uint8Array, out: Hidden): boolean {
  const shared = fastest(d => ladder(d, clamped(readLittle(secret, 0)), withoutTop(readLittle(point, 0))));
  writeLittle(out, 0, shared);
  return !declassify(isZero(shared));
}

export function x25519Public(secret: In, out: Uint8Array): void {
  fastest(d => {
    const p = timesBase(d, clamped(readLittle(secret, 0)));
    writeLittle(out, 0, declassify(least(mul(d, add(p.z, p.y), inverse(d, sub(p.z, p.y))))));
  });
}

function encoded<C>(d: C, x: Four, y: Four, z: Four): Four {
  const over = inverse(d, z);
  const w = least(mul(d, y, over));
  return [w[0], w[1], w[2], w[3] | wrapU64(least(mul(d, x, over))[0] << 63n)];
}

/** Its negative. */
function decoded<C>(d: C, w: Four): Point | null {
  const y = withoutTop(w);
  if (!isZero(subWords(y, least(y))[0])) return null;
  const yy = squared(d, y);
  const u = sub(yy, ONE), v = add(mul(d, yy, D), ONE);
  const v3 = mul(d, squared(d, v), v);
  let x = mul(d, mul(d, u, v3), nearlyRoot(d, mul(d, mul(d, squared(d, v3), v), u)));
  const vxx = mul(d, squared(d, x), v);
  if (!isZero(least(sub(vxx, u)))) {
    if (!isZero(least(add(vxx, u)))) return null;
    x = mul(d, x, ROOT_OF_MINUS_ONE);
  }
  if (isZero(least(x)) && w[3] >> 63n === 1n) return null;
  if ((least(x)[0] & 1n) === w[3] >> 63n) x = sub(ZERO, x);
  return new Point(x, y, ONE, mul(d, x, y));
}

/** The digest modulo the order, times R. */
function scalarOf<C>(d: C, h: Hash): Secret<Four> {
  const digest = h.finish();
  return order(d).intoFromWide(readLittle(digest, 0), readLittle(digest, 32));
}

function expanded(seed: In): Hidden {
  const h = new Hash(Digest.Sha512);
  h.update(seed);
  return h.finish().slice();
}

export function ed25519Public(seed: In, out: Uint8Array): void {
  fastest(d => {
    const p = timesBase(d, clamped(readLittle(expanded(seed), 0)));
    writeLittle(out, 0, declassify(encoded(d, p.x, p.y, p.z)));
  });
}

export function ed25519Sign(seed: In, publicKey: Uint8Array, message: Uint8Array, out: Uint8Array): void {
  const key = expanded(seed);
  fastest(d => {
    const l = order(d);
    const first = new Hash(Digest.Sha512);
    first.update(key.subarray(32));
    first.update(message);
    const r = l.outOf(scalarOf(d, first));
    const p = timesBase(d, r);
    writeLittle(out, 0, declassify(encoded(d, p.x, p.y, p.z)));
    const second = new Hash(Digest.Sha512);
    second.update(out.subarray(0, 32));
    second.update(publicKey);
    second.update(message);
    writeLittle(out, 32, declassify(l.plus(r, l.times(scalarOf(d, second), clamped(readLittle(key, 0))))));
  });
}

function addedRow<C>(d: C, p: Point, table: BigUint64Array, isAffine: boolean, digit: Int<-128, 127>): Sum {
  const at = (Math.abs(digit) >> 1) * WIDTH;
  const more = read(ONE, table, at), less = read(ONE, table, at + 4), t = read(ONE, table, at + 8);
  const z = isAffine ? p.z : mul(d, p.z, read(ONE, table, at + 12));
  return digit > 0 ? added(d, p, more, less, t, add(z, z)) : added(d, p, less, more, sub(ZERO, t), add(z, z));
}

/** Four times such a point has x = 0. */
function hasSmallOrder(fourTimes: Sum): boolean {
  return isZero(least(fourTimes.e));
}

/** By way of the other form of the curve, which gives the y of the multiple and of the next. `x` is not 0. */
function timesAtOnce<C>(d: C, wide: Cpu<256, "avx2" | "avx512">, k: Four, { x, y }: Point): Point {
  const bits: Row = new BigUint64Array(4);
  write(bits, 0, k);
  const all = ladderInLanes(wide, bits, add(ONE, y), sub(ONE, y));
  const first = [declassify(all[0]), declassify(all[1])] as const, second = [declassify(all[2]), declassify(all[3])] as const;
  const [[u, w], [nextU, nextW]] = (k[0] & 1n) === 0n ? [first, second] : [second, first];
  const a = sub(u, w), b = add(u, w), c = sub(nextU, nextW), e = add(nextU, nextW), ya = mul(d, y, a);
  const above = sub(mul(d, c, b), mul(d, ya, e)), below = mul(d, x, add(mul(d, b, e), mul(d, D, mul(d, ya, c))));
  return new Point(mul(d, above, b), mul(d, a, below), mul(d, below, b), mul(d, above, a));
}

function timesBoth<C>(d: C, s: Four, k: Four, a: Point): Sum {
  const wide = simd512();
  if (wide !== null) {
    const p = timesAtOnce(d, at256(wide), k, a), hidden = timesBaseAtOnce(d, at256(wide), s);
    const q = new Point(declassify(hidden.x), declassify(hidden.y), declassify(hidden.z), declassify(hidden.t)), zz = mul(d, p.z, q.z);
    return added(d, p, add(q.y, q.x), sub(q.y, q.x), mul(d, q.t, TWICE_D), add(zz, zz));
  }
  if (odd.length === 0) odd = multiplesOfBase(d, 1, 64, true);
  const ofKey = sparseDigits(k, 5);
  const ofBase = sparseDigits(s, 8);
  const table = new BigUint64Array(8 * 16);
  const twice = doubled(d, a.x, a.y, a.z).point(d);
  for (let i = 0, p = a; i < 8; i++, p = plus(d, p, twice)) {
    putRow(d, table, i * 16, p);
    write(table, i * 16 + 12, p.z);
  }
  let sum = new Sum(ZERO, ONE, ONE, ONE);
  let i = 256;
  while (i > 0 && ofKey[i] === 0 && ofBase[i] === 0) i--;
  for (; i >= 0; i--) {
    sum = sum.doubled(d);
    if (ofKey[i] !== 0) sum = addedRow(d, sum.point(d), table, false, ofKey[i]);
    if (ofBase[i] !== 0) sum = addedRow(d, sum.point(d), odd, true, ofBase[i]);
  }
  return sum;
}

function verify<C>(d: C, publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  const s = readLittle(signature, 32);
  const a = decoded(d, readLittle(publicKey, 0));
  if (a === null || !isBelow(s, ORDER) || hasSmallOrder(doubled(d, a.x, a.y, a.z).doubled(d))) return false;
  const h = new Hash(Digest.Sha512);
  h.update(signature.subarray(0, 32));
  h.update(publicKey);
  h.update(message);
  const sum = timesBoth(d, s, declassify(order(d).outOf(scalarOf(d, h))), a);
  const found = new Uint8Array(32);
  writeLittle(found, 0, encoded(d, mul(d, sum.e, sum.f), mul(d, sum.g, sum.h), mul(d, sum.f, sum.g)));
  return isEqual(found, signature.subarray(0, 32)) && !hasSmallOrder(sum.doubled(d).doubled(d));
}

export function ed25519Verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  return publicKey.length === 32 && signature.length === 64 && fastest(d => verify(d, publicKey, message, signature));
}
