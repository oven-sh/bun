"use dough";
"use on demand";
// Finds matches for qualities 10 and 11 of the brotli encoder. From src/jsc/bindings/highway_brotli.cpp
import { add, and, andNot, as32, as8, at128, blocksBefore, check, clz64, eq, equalBits, gt, gtSigned, int, join, load } from "dough";
import { load16, load32, load64, loadBlock, min32, minSigned16, mul, or, permute32, pick32, prefetchU64s, repeat, requires } from "dough";
import { rotl32, rotl32s, shl, shr, shrSigned, shuffle, slide, splat16, store, store16, store32, store64, sub, u16x8, u32x4 } from "dough";
import { u64, u64x2, widenLow8, wrapI64, wrapU64, xor, zipHigh, zipLow } from "dough";
import { all, all16, bitsOfMask, bitsOfMask16, four, halves, iota, lowest, onesOfEight, widened, words } from "../lanes.ts";
import { widenedBytes } from "../lanes.ts";
import type { D } from "../lanes.ts";

const CHUNK = 512;
const SPAN = 32;
const LONGEST = 352;
const RING = 1024;
const PAD = 8;
const MAX_HASHED = 128;
const PREFETCHED = 24;
const COUNT = 7 * (CHUNK + PAD) + PAD + PREFETCHED + 8;
const BATCH = 128;

const SET_BITS = 0;
const FOUND = SET_BITS + 2048 + 32;
const SLOTS = FOUND + 8 * COUNT;
const ENTRIES = SLOTS + 4 * COUNT;
const HASHES = ENTRIES + 4 * COUNT;
const SPARE_HASHES = HASHES + 4 * (CHUNK + MAX_HASHED + 16);
const SEEDS = SPARE_HASHES + 4 * (CHUNK + MAX_HASHED + 16);
const BELOW = SEEDS + 4 * COUNT;
const PLACES = BELOW + 2 * COUNT;
const NEXT_PLACES = PLACES + 2 * (CHUNK + 16);
const RANKS = NEXT_PLACES + 2 * (CHUNK + 16);
const BYTES = RANKS + 2 * (CHUNK + 32);
const BYTES_SIZE = SPAN + CHUNK + LONGEST + SPAN;
const SOME_PLACES = BYTES + BYTES_SIZE;
const DISTANCES = SOME_PLACES + 4 * BATCH;
const THERES = DISTANCES + 4 * BATCH;
const FORTHS = THERES + 4 * BATCH;
const BACKS = FORTHS + 4 * BATCH;
const KEYS = BACKS + 4 * BATCH;
/** Where those of each rung are in the lists, how many they are, and their level */
const LISTS = KEYS + 8 * BATCH;
/** The fields of `Rung`, for tables of the last two positions for each hash */
const RUNGS = LISTS + 64;
/** An index of 16 bits cannot lead out of it. */
const WORK = RUNGS + 65536;

type Entry = Int<0, 4095>;
let work: Lasting<Uint8Array> = new Uint8Array(0);

function newWork(): Lasting<Uint8Array> {
  const w = new Uint8Array(WORK);
  for (let bits = 0; bits < 256; bits++) {
    for (let left = bits, i = 0; left !== 0; left &= left - 1, i++) w[SET_BITS + 8 * bits + i] = lowest(left);
  }
  return w;
}

/** Stores `first` plus the number of each bit that is set. How many */
function append(d: D, w: Uint8Array, bits: u8, to: Int<0, 100000>, first: u16): Int<0, 15> {
  "use inline";
  requires(w.length >= WORK);
  store(w, to, add(widenLow8(load(at128(d), w, SET_BITS + 8 * bits)), splat16(at128(d), first)));
  return onesOfEight(bits);
}

function hashWords(d: D, w: Uint8Array, count: Int<0, 640>, mask: u32, hashes: Int<0, 100000>): void {
  "use inline";
  requires(w.length >= WORK);
  const fours = as8(join(d, u32x4(0x03020100, 0x04030201, 0x05040302, 0x06050403), u32x4(0x07060504, 0x08070605, 0x09080706, 0x0a090807)));
  for (let i = 0; i < count; i += 8) {
    // Many multiplications in a row make some CPUs lower their clock.
    let hash = and(as32(shuffle(loadBlock(d, w, BYTES + SPAN + i), fours)), all(d, mask));
    hash = add(hash, shl(hash, 13));
    hash = xor(hash, shr(hash, 7));
    hash = add(hash, shl(hash, 17));
    hash = xor(hash, shr(hash, 11));
    hash = add(hash, shl(hash, 9));
    store(w, hashes + 4 * i, xor(hash, shr(hash, 15)));
  }
}

const LEVEL_SHIFT = 12;

/** A third of the places have level 1 or above, a fifth 2, a ninth 3, and half of that 4. */
function mark(d: D, w: Uint8Array, count: Int<0, 512>): void {
  "use inline";
  requires(w.length >= WORK);
  for (let i = 0; i < count + 8; i += 16) {
    const pairs = or(widenedBytes(d, w, BYTES + SPAN + i), shl(widenedBytes(d, w, BYTES + SPAN + i + 1), 8));
    store(w, RANKS + 2 * i, mul(pairs, all16(d, 0x9e37)));
  }
  let place = join(d, u16x8(0, 1, 2, 3, 4, 5, 6, 7), u16x8(8, 9, 10, 11, 12, 13, 14, 15));
  for (let i = 0; i < count; i += 16) {
    const rank = (offset: Int<0, 8>): u16x16 => halves(d, w, RANKS + 2 * (i + offset));
    const middle = rank(4),
      left = minSigned16(rank(2), rank(3)),
      right = minSigned16(rank(5), rank(6));
    const isLeast = (a: u16x16, b: u16x16): u16x16 => andNot(gtSigned(a, middle), gtSigned(middle, b));
    const ninth = isLeast(minSigned16(left, minSigned16(rank(0), rank(1))), minSigned16(right, minSigned16(rank(7), rank(8))));
    const level = add(add(isLeast(rank(3), rank(5)), isLeast(left, right)), add(ninth, and(ninth, gtSigned(rank(8), rank(0)))));
    store(w, PLACES + 2 * i, sub(place, shl(level, LEVEL_SHIFT)));
    place = add(place, all16(d, 16));
  }
}

function differences(d: D, w: Uint8Array, here: u32, ring: Uint8Array, there: usize): u32 {
  "use inline";
  requires(here + 32 <= w.length && there + 32 <= ring.length);
  return ~int(equalBits(load(d, w, here), load(d, ring, there)) & 0xffffffffn) >>> 0;
}

function measureSlowly(d: D, w: Uint8Array, ring: Uint8Array, there: u32, i: u8): void {
  "use noinline";
  requires(w.length >= WORK);
  const here = BYTES + SPAN + load16(w, SOME_PLACES + 4 * i);
  let length = load32(w, FORTHS + 4 * i) & 63;
  if (there < SPAN || there + SPAN > ring.length) {
    let back = 0;
    while (back < Math.min(there, SPAN) && there <= ring.length && w[here - back - 1] === ring[there - back - 1]) back++;
    store32(w, BACKS + 4 * i, back);
    length = 0;
  }
  for (; length < LONGEST && there + length + SPAN <= ring.length; length += SPAN) {
    const some = differences(d, w, here + length, ring, there + length);
    if (some !== 0) return store32(w, FORTHS + 4 * i, length + lowest(some));
  }
  store32(w, FORTHS + 4 * i, length);
}

/** Matches are between `floor` and `end`. Their ends are counted from `origin`. `classes` has the largest distance of each but the last. */
class Chunk {
  ringMask: u32 = 0;
  from: u32 = 0;
  to: u32 = 0;
  floor: u32 = 0;
  end: u32 = 0;
  origin: u32 = 0;
  maxDistance: u32 = 0;
  positionBits: u32 = 0;
  classes: [i32, i32, i32] = [0, 0, 0];
}
const r = new Chunk();

export function setChunk(
  mask: u32,
  from: u32,
  to: u32,
  floor: u32,
  end: u32,
  origin: u32,
  most: u32,
  bits: u32,
  classes: [i32, i32, i32],
): void {
  r.ringMask = mask;
  r.from = from;
  r.to = to;
  r.floor = floor;
  r.end = end;
  r.origin = origin;
  r.maxDistance = most;
  r.positionBits = bits;
  r.classes = classes;
}

export function setRung(n: usize, length: u32, level: u32, start: u32, sizeBits: u32, next: u32): void {
  if (work.length === 0) work = newWork();
  const at = RUNGS + 32 * n;
  store32(work, at, length);
  store32(work, at + 4, level);
  store32(work, at + 8, start);
  store32(work, at + 12, sizeBits);
  store32(work, at + 16, next);
}

export function nextOfRung(n: usize): u32 {
  return load32(work, RUNGS + 32 * n + 16);
}

function measure(d: D, w: Uint8Array, ring: Uint8Array, behind: u32, seeds: Int<0, 8191>, starts: Lasting<i64[]>): void {
  "use noinline";
  requires(w.length >= WORK && starts.length >= 4 * RING);
  const last = all(d, Math.min(ring.length - 2 * SPAN, 0xffffffff)),
    from = all(d, r.from),
    mask = all(d, r.ringMask);
  const room = ring.length - 63;
  store(w, SEEDS + 2 * seeds, splat16(at128(d), load16(w, SEEDS)));
  for (let first = 0; first < seeds; first += BATCH) {
    const count = Math.min(BATCH, (seeds - first + 7) & ~7);
    for (let i = 0; i < count; i++) {
      const seed = load16(w, SEEDS + 2 * (first + i)) & 8191;
      store32(w, SOME_PLACES + 4 * i, load32(w, ENTRIES + 4 * (seed >> 1)));
      store32(w, DISTANCES + 4 * i, load32(w, FOUND + 4 * seed));
    }
    for (let i = 0; i < count; i += 8) {
      const place = and(sub(words(d, w, SOME_PLACES + 4 * i), from), all(d, CHUNK - 1));
      store(w, SOME_PLACES + 4 * i, place);
      store(w, THERES + 4 * i, min32(sub(and(sub(add(place, from), words(d, w, DISTANCES + 4 * i)), mask), all(d, SPAN)), last));
    }
    for (let i = 0; i < count; i++) {
      const here = BYTES + load16(w, SOME_PLACES + 4 * i),
        there = load32(w, THERES + 4 * i);
      check(there < room);
      store32(w, BACKS + 4 * i, clz64(u64(2 * differences(d, w, here, ring, there) + 1)) - 31);
      store32(w, FORTHS + 4 * i, lowest(differences(d, w, here + SPAN, ring, there + SPAN)));
    }
    for (let i = 0; i < count; i += 8) {
      const place = words(d, w, SOME_PLACES + 4 * i),
        distance = words(d, w, DISTANCES + 4 * i);
      const isOpen = or(eq(words(d, w, FORTHS + 4 * i), all(d, SPAN)), eq(words(d, w, THERES + 4 * i), last));
      for (let bits: u8 = bitsOfMask(isOpen); bits !== 0; bits &= bits - 1) {
        const k = i + (lowest(bits) & 7);
        measureSlowly(d, w, ring, ((load32(w, SOME_PLACES + 4 * k) + r.from - load32(w, DISTANCES + 4 * k)) & r.ringMask) >>> 0, k);
      }
      const forth = min32(words(d, w, FORTHS + 4 * i), sub(all(d, r.end - r.from), place)),
        back = min32(words(d, w, BACKS + 4 * i), add(place, all(d, behind))),
        negated = sub(all(d, 0), distance);
      const low = add(add(shl(negated, 9), forth), back),
        high = add(shl(add(add(place, forth), all(d, r.from - r.origin)), 7), shrSigned(negated, 23));
      const valid = or(high, gt(distance, add(place, from)));
      store(w, KEYS + 8 * i, zipLow(low, valid));
      store(w, KEYS + 8 * i + 32, zipHigh(low, valid));
      const beyond = (most: i32): u32x8 => gtSigned(distance, all(d, most));
      const slot = sub(shl(sub(add(place, from), back), 2), add(add(beyond(r.classes[0]), beyond(r.classes[1])), beyond(r.classes[2])));
      store(w, THERES + 4 * i, and(slot, all(d, 4 * RING - 1)));
    }
    for (let i = 0; i < count; i += 8) {
      for (const k of [0, 1, 2, 3, 4, 5, 6, 7] as const) {
        const slot = load32(w, THERES + 4 * (i + ((k >> 1) & 2) + ((k << 1) & 4) + (k & 1))) & (4 * RING - 1);
        const key = wrapI64(load64(w, KEYS + 8 * (i + k))),
          best = starts[slot];
        starts[slot] = key > best ? key : best;
      }
    }
  }
}

/** The last two lanes of `a`, and then the first six of `b` */
function twoEarlier(a: u32x8, b: u32x8): u32x8 {
  "use inline";
  return as32(slide(as8(blocksBefore(a, b)), as8(b), 8));
}

function exchange<P extends Exact<boolean>>(d: D, w: Uint8Array, tables: Lasting<u64[]>, total: Entry, prefetches: P): void {
  "use noinline";
  requires(w.length >= WORK);
  for (let first = PAD; first < total; first += 4) {
    for (const i of [first, first + 1, first + 2, first + 3] as const) {
      if (prefetches) prefetchU64s(d, tables, load32(w, SLOTS + 4 * (i + PREFETCHED)));
      const slot = load32(w, SLOTS + 4 * i);
      const old = tables[slot];
      store64(w, FOUND + 8 * i, old);
      tables[slot] = wrapU64(old << 32n) | u64(load32(w, ENTRIES + 4 * i));
    }
  }
}

function pickSeeds(d: D, w: Uint8Array, rungs: Int<0, 7>, maxDistance: u32): Int<0, 8191> {
  "use inline";
  requires(w.length >= WORK);
  let seeds: Int<0, 8191> = 0;
  const most = all(d, maxDistance),
    twice = join(d, u32x4(0, 0, 1, 1), u32x4(2, 2, 3, 3));
  for (let n = 0; n < rungs; n++) {
    const first = load16(w, LISTS + 8 * n) & 4095,
      count = load16(w, LISTS + 8 * n + 2) & 1023,
      lower = FOUND + 8 * (load16(w, LISTS + 8 * Math.max(n - 1, 0)) & 4095);
    store(w, FOUND + 8 * (first + count), all(d, 0));
    let previous = all(d, 0);
    const pick = (i: Int<0, 1023>, known: u32x8): void => {
      "use inline";
      const distance = sub(permute32(d, repeat(d, four(d, w, ENTRIES + 4 * (first + i))), twice), words(d, w, FOUND + 8 * (first + i)));
      store(w, FOUND + 8 * (first + i), distance);
      const isAmong = (pairs: u32x8): u32x8 => or(eq(distance, pairs), eq(distance, pick32(pairs, 1, 0, 3, 2)));
      const isOld = or(or(isAmong(twoEarlier(previous, distance)), isAmong(known)), eq(distance, all(d, 0)));
      previous = distance;
      const isNew = bitsOfMask(andNot(eq(min32(distance, most), distance), isOld));
      seeds = (seeds + append(d, w, isNew, SEEDS + 2 * seeds, 2 * (first + i))) & 8191;
    };
    const below = (i: Int<0, 1030>): u64 => load64(w, lower + 8 * (load16(w, BELOW + 2 * (first + i)) & 1023));
    if (n === 0) for (let i = 0; i < count; i += 4) pick(i, all(d, 0));
    else if (load16(w, LISTS + 8 * n + 4) === 0) for (let i = 0; i < count; i += 4) pick(i, words(d, w, lower + 8 * i));
    else for (let i = 0; i < count; i += 4) pick(i, as32(join(d, u64x2(below(i), below(i + 1)), u64x2(below(i + 2), below(i + 3)))));
  }
  return seeds;
}

/** Raises `starts`, which are by position, to the matches through the chunk. They start up to 32 bytes before, and are cut after 352 more. */
export function findMatchesIn(d: D, ring: Uint8Array, rungCount: Int<1, 7>, tables: Lasting<u64[]>, starts: Lasting<i64[]>): void {
  "use noinline";
  const w = work;
  const count: Int<0, 512> = (r.to - r.from) >>> 0,
    start = Math.min((r.from & r.ringMask) >>> 0, ring.length),
    left = (r.end - r.from) >>> 0;
  check(w.length >= WORK && starts.length >= 4 * RING && ring.length >= 64);
  const before = Math.min(start, SPAN),
    after = Math.min(ring.length - start, Math.min(left, count + LONGEST + SPAN));
  w.set(ring.subarray(start - before, start + after), BYTES + SPAN - before);
  w.fill(0, BYTES + SPAN + after, BYTES + SPAN + after + Math.min(BYTES_SIZE - SPAN - after, MAX_HASHED + SPAN));
  mark(d, w, count);
  let total: Entry = PAD,
    hashed: Int<0, 128> = 0,
    marked: Int<0, 1023> = count;
  const reach: Int<0, 640> = count + load32(w, RUNGS + 32 * (rungCount - 1));
  const bits: Int<0, 31> = r.positionBits;
  let hashes: Int<0, 80000> = HASHES,
    places: Int<0, 100000> = PLACES;
  for (let n = 0; n < rungCount; n++) {
    const rung = RUNGS + 32 * n;
    const length: Int<3, 128> = load32(w, rung),
      level = load16(w, rung + 4);
    if (hashed < 4) {
      hashed = Math.min(length, 4);
      hashWords(d, w, reach, 0xffffffff >>> (32 - 8 * hashed), hashes);
    }
    for (; 2 * hashed < length; hashed *= 2) {
      const spare: Int<0, 80000> = HASHES + SPARE_HASHES - hashes;
      for (let i = 0; i + 2 * hashed < reach; i += 8) {
        store(w, spare + 4 * i, add(words(d, w, hashes + 4 * i), rotl32s(words(d, w, hashes + 4 * (i + hashed)), 13)));
      }
      hashes = spare;
    }
    const last: Int<0, 81000> = hashes + 4 * (length - hashed);
    const high: Int<0, 512> = Math.min(count, Math.max((left + 1) >>> 0, length) - length);
    const low: Int<0, 512> = Math.min(high, Math.max(load32(w, rung + 16), r.from) - r.from);
    if (low !== high) store32(w, rung + 16, (r.from + high) >>> 0);
    const shift = (32 - load32(w, rung + 12)) & 31,
      table = all(d, load32(w, rung + 8));
    const slots = SLOTS + 4 * total,
      entries = ENTRIES + 4 * total;
    let listed: Int<0, 1023> = high - low;
    if (level === 0) {
      let previous = all(d, 1),
        position = iota(d, r.from + low);
      const apart = all(d, n === 0 ? 1 : 0);
      for (let i = low, k = 0; i < high; i += 8, k = (k + 32) & 4095) {
        const hash = add(words(d, w, hashes + 4 * i), rotl32s(words(d, w, last + 4 * i), 13));
        // The start of a run is worth more than the rest.
        store(w, slots + k, andNot(add(shr(hash, shift), table), eq(add(hash, apart), twoEarlier(previous, hash))));
        previous = hash;
        store(w, entries + k, add(shl(hash, bits), position));
        position = add(position, all(d, 8));
      }
    } else {
      const below = BELOW + 2 * total,
        next: Int<0, 100000> = PLACES + NEXT_PLACES - places;
      while (marked !== 0 && (load16(w, places + 2 * marked - 2) & (CHUNK - 1)) >= high) marked--;
      store(w, places + 2 * marked, all(d, 0));
      listed = 0;
      const least = all16(d, level << LEVEL_SHIFT);
      for (let i = 0; i < marked; i += 16) {
        const isListed = ~bitsOfMask16(gtSigned(least, halves(d, w, places + 2 * i)));
        const middle = listed + append(d, w, isListed & 255, below + 2 * listed, i);
        listed = (middle + append(d, w, (isListed >> 8) & 255, below + 2 * middle, i + 8)) & 1023;
      }
      store(w, below + 2 * listed, splat16(at128(d), 0));
      for (let i = 0; i < listed; i++) {
        const marking = load16(w, places + 2 * (load16(w, below + 2 * i) & 1023));
        const place = marking & (CHUNK - 1);
        store16(w, next + 2 * i, marking);
        store32(w, entries + 4 * i, Math.imul(load32(w, hashes + 4 * place) + rotl32(load32(w, last + 4 * place), 13), 0x9e3779b1) >>> 0);
      }
      for (let i = 0; i < listed; i += 8) {
        const place = and(widened(d, w, next + 2 * i), all(d, CHUNK - 1)),
          hash = words(d, w, entries + 4 * i);
        // What is known goes to the spare slot.
        store(w, slots + 4 * i, andNot(add(shr(hash, shift), table), gtSigned(all(d, low), place)));
        store(w, entries + 4 * i, add(add(shl(hash, bits), all(d, r.from)), place));
      }
      places = next;
      marked = listed;
    }
    store(w, slots + 4 * listed, all(d, 0));
    store(w, entries + 4 * listed, all(d, 0));
    store16(w, LISTS + 8 * n, total);
    store16(w, LISTS + 8 * n + 2, listed);
    store16(w, LISTS + 8 * n + 4, level);
    total += listed + PAD;
  }
  for (let i = 0; i < PREFETCHED + 8; i += 8) store(w, SLOTS + 4 * (total + i), all(d, 0));
  store(w, ENTRIES + 4 * total, all(d, 0));
  if (bits > 16) exchange(d, w, tables, total, true);
  else exchange(d, w, tables, total, false);
  if (r.maxDistance === 0) return;
  measure(d, w, ring, Math.min((r.from - r.floor) >>> 0, before), pickSeeds(d, w, rungCount, r.maxDistance), starts);
}
