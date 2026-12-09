"use dough";
// RFC 9106. But for Argon2i, where it reads depends on the password, by its design.
import { add, as64, as8, check, declassify, int, load, load64, mulWide32, rotl64s, simd128, simd256, early512, at128, slide, store, store32, store64, u64, xor } from "dough";
import type { Cpu } from "dough";
import type { Hidden, In } from "./bytes.ts";
import { Hash } from "./hash.ts";

export const enum Kind {
  D,
  I,
  Id,
}

const BLOCK = 1024;
type Eight = [u64x2, u64x2, u64x2, u64x2, u64x2, u64x2, u64x2, u64x2];

function mixed(a: u64x2, b: u64x2, c: u64x2, d: u64x2): [u64x2, u64x2, u64x2, u64x2] {
  "use inline";
  const sum = (x: u64x2, y: u64x2): u64x2 => add(add(x, y), add(mulWide32(x, y), mulWide32(x, y)));
  a = sum(a, b);
  d = rotl64s(xor(d, a), 32);
  c = sum(c, d);
  b = rotl64s(xor(b, c), 40);
  a = sum(a, b);
  d = rotl64s(xor(d, a), 48);
  c = sum(c, d);
  return [a, rotl64s(xor(b, c), 1), c, d];
}

function permuted(v: Eight): Eight {
  "use inline";
  const across = (p: u64x2, q: u64x2): u64x2 => as64(slide(as8(p), as8(q), 8));
  const [a, b, c, d] = mixed(v[0], v[2], v[4], v[6]), [e, f, g, h] = mixed(v[1], v[3], v[5], v[7]);
  const [i, j, k, l] = mixed(a, across(b, f), g, across(h, d)), [m, n, o, p] = mixed(e, across(f, b), c, across(d, h));
  return [i, m, across(n, j), across(j, n), o, k, across(l, p), across(p, l)];
}

/** `room` has two blocks. */
function compress(d: Cpu<128>, x: In, y: In, out: Hidden, adds: boolean, room: Hidden): void {
  check(x.length >= BLOCK && y.length >= BLOCK && out.length >= BLOCK && room.length >= 2 * BLOCK);
  for (let at = 0; at < BLOCK; at += 16) {
    const both = xor(load(d, x, at), load(d, y, at));
    store(room, at, both);
    store(room, BLOCK + at, adds ? xor(both, load(d, out, at)) : both);
  }
  for (const outer of [128, 16] as const) {
    const inner = 144 - outer;
    for (let i = 0; i < 8; i++) {
      const part = (k: Int<0, 7>): u64x2 => as64(load(d, room, i * outer + k * inner));
      let at = i * outer - inner;
      for (const v of permuted([part(0), part(1), part(2), part(3), part(4), part(5), part(6), part(7)])) store(room, (at += inner), v);
    }
  }
  for (let at = 0; at < BLOCK; at += 16) store(out, at, xor(load(d, room, at), load(d, room, BLOCK + at)));
}

function compressWell(x: In, y: In, out: Hidden, adds: boolean, room: Hidden): void {
  const most = early512(), more = simd256();
  if (most !== null) compress(at128(most), x, y, out, adds, room);
  else if (more !== null) compress(at128(more), x, y, out, adds, room);
  else compress(simd128(), x, y, out, adds, room);
}

function number(h: Hash, n: u32): void {
  const bytes = new Uint8Array(4);
  store32(bytes, 0, n);
  h.update(bytes);
}

/** H' */
function longHash(input: In, out: Hidden): void {
  let h = Hash.blake2b(Math.min(out.length, 64));
  number(h, out.length);
  h.update(input);
  let at = 0;
  for (; out.length - at > 64; at += 32) {
    out.set(h.finish(), at);
    h = Hash.blake2b(Math.min(out.length - at - 32, 64));
    h.update(out.subarray(at, at + 64));
  }
  out.set(h.finish().subarray(0, out.length - at), at);
}

/** `memory` is in blocks, at least 8 for each lane. */
export function argon2(kind: Kind, password: In, salt: In, secret: In, extra: In, lanes: u32, memory: u32, passes: u32, out: Hidden): void {
  const h = Hash.blake2b(64);
  for (const n of [lanes, out.length, memory, passes, 0x13, kind]) number(h, n);
  const sized = (part: In): void => (number(h, part.length), h.update(part));
  sized(password);
  sized(salt);
  sized(secret);
  sized(extra);
  const seed: Hidden = new Uint8Array(72);
  seed.set(h.finish());
  const segment = Math.max(Math.floor(memory / (4 * lanes)), 2), columns = segment * 4;
  const all: Hidden = new Uint8Array(lanes * columns * BLOCK);
  const block = (lane: int, column: int): View<Hidden> => all.subarray((lane * columns + column) * BLOCK, (lane * columns + column + 1) * BLOCK);
  const room: Hidden = new Uint8Array(2 * BLOCK), counter: Hidden = new Uint8Array(BLOCK), zero: Hidden = new Uint8Array(BLOCK), places: Hidden = new Uint8Array(BLOCK);
  for (let i = 0; i < 2 * lanes; i++) {
    store32(seed, 64, i & 1);
    store32(seed, 68, i >>> 1);
    longHash(seed, block(i >> 1, i & 1));
  }
  for (let step = 0, lane = 0; step < passes * 4; lane = (lane + 1) % lanes, step += lane === 0 ? 1 : 0) {
    const slice = step % 4, pass = Math.floor(step / 4);
    const isBlind = kind === Kind.I || (kind === Kind.Id && pass === 0 && slice < 2);
    const first = pass === 0 && slice === 0 ? 2 : 0;
    let at = -8;
    for (const n of [pass, lane, slice, lanes * columns, passes, kind]) store64(counter, (at += 8), u64(n));
    for (let i = first; i < segment; i++) {
      const column = slice * segment + i;
      const before = block(lane, (column + columns - 1) % columns);
      if (isBlind && (i === first || i % 128 === 0)) {
        store64(counter, 48, u64((i >> 7) + 1));
        compressWell(zero, counter, places, false, room);
        compressWell(zero, places, places, false, room);
      }
      const random = declassify(isBlind ? load64(places, (i % 128) * 8) : load64(before, 0));
      const other = first > 0 ? lane : int(random >> 32n) % lanes;
      const done = pass === 0 ? slice * segment : columns - segment;
      const area = other === lane ? done + i - 1 : done - (i === 0 ? 1 : 0);
      const low = random & 0xffffffffn;
      const back = int((u64(area) * ((low * low) >> 32n)) >> 32n);
      compressWell(before, block(other, ((pass === 0 ? 0 : (slice + 1) * segment) + area - 1 - back) % columns), block(lane, column), pass > 0, room);
    }
  }
  const last = block(0, columns - 1);
  for (let lane = 1; lane < lanes; lane++) for (let i = 0, more = block(lane, columns - 1); i < BLOCK; i++) last[i] ^= more[i];
  longHash(last, out);
}
