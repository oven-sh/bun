"use dough";
// For each position, where the bytes that end there came last
import { add, and, andNot, as16, as8, at128, blend32, check, choose, eq, equalBits, evenBlocks, evens32, gtSigned, int } from "dough";
import { isInside, isZero, join, load, load16, load32, load64, loadBlock, loadSplat32, min32, min8, mul, mulAdd16, oddBlocks } from "dough";
import { or, partOf, permute32, repeat, requires, shlEach32, shr, shuffle, splat16, splat32, splat8, store, store16, store32 } from "dough";
import { shl, store64, sub, u64, u8x16, widenLow8, widenTwice, wrapU64, xor, zipHigh, zipLow } from "dough";
import { all, bitsOfMask, bytesOfMasks, concatEven, four, iota, narrowedHalf, onesOfEight, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { BATCH, CHUNK, DISTANCES, FIRST, FIRST_FOUR, LIST, LOCAL, PAIRS, PREVIOUS, SET_BITS, SOURCES, SPARE_SLOTS } from "./layout.ts";
import { COPY, IN_FRONT, NEARBY, ROOMY, STARTS, VALID, WORK } from "./layout.ts";
import type { Length, Position } from "./layout.ts";
import { FIRST_TABLE } from "./state.ts";
import type { Kind, Quick } from "./state.ts";

/** The chunk and a little around it. No position of 13 bits leads out of that. */
export function nearby(w: Uint8Array, bytes: Uint8Array, chunk: Position): View<Uint8Array> {
  "use inline";
  requires(w.length >= WORK);
  if (chunk >= IN_FRONT && chunk - IN_FRONT + NEARBY <= bytes.length) return partOf(bytes, chunk - IN_FRONT, NEARBY);
  const before = Math.min(chunk, IN_FRONT);
  w.set(bytes.subarray(chunk - before, chunk + CHUNK + 224), COPY + IN_FRONT - before);
  return partOf(w, COPY, NEARBY);
}

/** A bit for each of the 64 bytes from `here` on that is like the one as far from `there` */
export function equalNearby(d: D, near: Uint8Array, here: Int<0, 8223>, bytes: Uint8Array, there: u32): u64 {
  "use inline";
  requires(near.length >= NEARBY);
  check(isInside(there, bytes.length - 63));
  const low = equalBits(load(d, near, here), load(d, bytes, there));
  return low | wrapU64(equalBits(load(d, near, here + 32), load(d, bytes, there + 32)) << 32n);
}

/** Moves the lanes that have their bit to the front. */
export function orderOf(d: D, w: Uint8Array, table: u16, bits: u8): u32x8 {
  "use inline";
  requires(w.length >= WORK);
  return widenTwice(d, load(at128(d), w, table + 8 * bits));
}

export function appendSetBits(d: D, w: Uint8Array, eight: u8, first: u16, list: Int<0, 524288>): Int<0, 15> {
  "use inline";
  requires(w.length >= WORK);
  store(w, list, add(widenLow8(load(at128(d), w, SET_BITS + 8 * eight)), splat16(at128(d), first)));
  return onesOfEight(eight);
}

/**
 * Each pair has an offset in `table` above the entry to put there, `gap` bits apart. By how much it exceeds what was there.
 * What is left of it behind a gap does not lead out of `ROOMY` bytes.
 */
function exchange<O extends Exact<boolean>, G extends Exact<0 | 12>>(
  d: D, table: Uint8Array, w: Uint8Array, pairs: Int<0, 786432>, isInOrder: O, gap: G,
): u32x8 {
  "use inline";
  requires(w.length >= WORK);
  check(gap === 0 || table.length >= ROOMY);
  const one = (k: Int<0, 7>): u32x8 => {
    "use inline";
    const pair = load64(w, pairs + 8 * k);
    const offset = gap === 0 ? int(pair >> 32n) : int(pair >> 44n);
    if (gap === 0) check(isInside(offset, table.length - 3));
    const old = loadSplat32(d, table, offset);
    store32(table, offset, int(pair & 0xffffffffn));
    return old;
  };
  let old = one(0);
  old = blend32(d, old, one(1), 2);
  old = blend32(d, old, one(isInOrder ? 2 : 4), 4);
  old = blend32(d, old, one(isInOrder ? 3 : 5), 8);
  old = blend32(d, old, one(isInOrder ? 4 : 2), 16);
  old = blend32(d, old, one(isInOrder ? 5 : 3), 32);
  old = blend32(d, old, one(6), 64);
  old = blend32(d, old, one(7), 128);
  const low = words(d, w, pairs),
    high = words(d, w, pairs + 32);
  return sub(isInOrder ? concatEven(low, high) : evens32(low, high), old);
}

/** A pair that puts zero into the last slot after the table */
function spare(bits: u32, gap: u8): u64 {
  return wrapU64(u64((1 << bits) + SPARE_SLOTS - 1) << u64((34 + gap) & 63));
}

/** Which of the last eight bytes to hash, for three and more */
const LAST_BYTES = [0x07060705, 0x07060504, 0x07060504, 0x07060504, 0x07060504, 0x07060504] as const;
const REST_BYTES = [0x06070506, 0x06070405, 0x06070503, 0x05070302, 0x03020701, 0x03020100] as const;

export function mix(d: D, bytes: u8x32, indices: u8x32, factors: u32): u32x8 {
  "use inline";
  return mulAdd16(as16(shuffle(bytes, indices)), as16(splat32(d, factors)));
}

/** Which four bytes to take for each of eight positions */
export function choice(d: D, first: u32): u8x32 {
  "use inline";
  return as8(add(mul(iota(d, 0), all(d, 0x01010101)), all(d, first)));
}

function maskOf(d: D, q: Quick, table: Kind): u32x8 {
  "use inline";
  return all(d, (4 << Math.min(q.usedBits, q.tableBits[table])) - 4);
}

export function index<T extends Exact<Int<1, 3>>, G extends Exact<0 | 12>>(
  d: D,
  q: Quick,
  w: Uint8Array,
  bytes: Uint8Array,
  at: Position,
  length: Length,
  tables: T,
  gap: G,
): void {
  "use noinline";
  requires(w.length >= WORK);
  const up = all(d, q.positionBits),
    step = all(d, 8);
  const tableA = gap === 0 ? q.table(FIRST_TABLE) : q.tables.subarray(q.tableStarts[FIRST_TABLE]),
    tableB = q.table(tables > 1 ? FIRST_TABLE + 1 : FIRST_TABLE),
    tableC = q.table(tables > 2 ? FIRST_TABLE + 2 : FIRST_TABLE);
  const maskA = shl(maskOf(d, q, 0), gap),
    maskB = maskOf(d, q, 1),
    maskC = maskOf(d, q, 2);
  const last = choice(d, LAST_BYTES[q.gram(0) - 3]),
    rest = choice(d, REST_BYTES[q.gram(0) - 3]),
    firstFour = choice(d, 0x03020100),
    lastFour = choice(d, 0x07060504);
  const second = q.gram(1),
    third = q.gram(2),
    reach = q.reach;
  let position = iota(d, q.lowPositionOf(at)),
    relative = iota(d, 0);
  let count: Int<0, 128> = 0;
  for (let done = 0; done < length; done += count) {
    // Where it starts limits the distances.
    count = Math.min(at + done < 32 + BATCH ? 32 : BATCH, (length - done + 31) & ~31);
    const near = bytes.subarray(at + done - 32);
    const distance = done !== 0 ? done - 1 - (load32(w, SOURCES + 4 * done - 4) | 0) : 0;
    // The middle of a long run adds nothing new.
    if (distance >= 1 && distance <= 16 && count === BATCH && done + BATCH + 32 <= length) {
      check(near.length >= 192);
      let differs = splat8(d, 0);
      for (let i = 24; i < 24 + BATCH + 32; i += 32) differs = or(differs, xor(load(d, near, i), load(d, near, i - distance)));
      if (isZero(differs)) {
        for (let i = 0; i < BATCH; i += 8) {
          store(w, SOURCES + 4 * (done + i), sub(relative, all(d, distance)));
          relative = add(relative, step);
        }
        for (let i = 0; i < BATCH; i += 32) store(w, VALID + done + i, splat8(d, 255));
        position = add(position, all(d, BATCH));
        continue;
      }
    }
    check(count + 48 <= near.length);
    for (let i = 0; i < count; i += 8) {
      const put = (table: Kind, hash: u32x8, mask: u32x8): void => {
        "use inline";
        const offset = and(gap === 0 ? shr(hash, 6) : shl(hash, 6), mask),
          entry = add(shlEach32(d, hash, up), position);
        store(w, LOCAL + 1024 * table + 8 * i, zipLow(entry, offset));
        store(w, LOCAL + 1024 * table + 8 * i + 32, zipHigh(entry, offset));
      };
      const eight = loadBlock(d, near, i + 25);
      let hash = add(mix(d, eight, last, 0x4f1b79b1), mix(d, eight, rest, 0x62b5356d));
      put(0, hash, maskA);
      if (tables > 1) {
        hash = add(hash, mix(d, loadBlock(d, near, i + 33 - second), firstFour, 0x72b32e3d));
        put(1, hash, maskB);
      }
      if (tables > 2) {
        const more = loadBlock(d, near, i + 33 - third);
        put(2, add(hash, add(mix(d, more, firstFour, 0x27d56b2f), mix(d, more, lastFour, 0x565767b1))), maskC);
      }
      position = add(position, step);
    }
    // What is past the end goes to a spare slot.
    for (let i = length - done; i < count; i++) {
      const slot = (i & ~7) + (i & 1) + ((i >> 1) & 2) + ((i << 1) & 4);
      for (let t = 0; t < tables; t++) store64(w, LOCAL + 1024 * t + 8 * slot, spare(q.tableBits[t], gap));
    }
    const limit = all(d, Math.min(at + done + 1 - 32, reach));
    const lookUp = (i: u8): u32x8 => {
      "use inline";
      const distance = exchange(d, tableA, w, LOCAL + 8 * i, false, gap);
      let any = eq(min32(distance, limit), distance);
      let best = and(any, distance);
      if (tables > 1) {
        const other = exchange(d, tableB, w, LOCAL + 1024 + 8 * i, false, 0);
        const good = eq(min32(other, limit), other);
        best = choose(good, other, best);
        any = or(any, good);
      }
      if (tables > 2) {
        const other = exchange(d, tableC, w, LOCAL + 2048 + 8 * i, false, 0);
        const good = eq(min32(other, limit), other);
        best = choose(good, other, best);
        any = or(any, good);
      }
      store(w, SOURCES + 4 * (done + i), sub(relative, best));
      relative = add(relative, step);
      return any;
    };
    for (let i = 0; i < count; i += 32) {
      const a = lookUp(i);
      const b = lookUp(i + 8);
      const c = lookUp(i + 16);
      store(w, VALID + done + i, bytesOfMasks(d, a, b, c, lookUp(i + 24)));
    }
  }
}

export function scramble(d: D): u8x32 {
  "use inline";
  return repeat(d, u8x16(0x9c, 0x35, 0xe2, 0x4b, 0x71, 0xd8, 0x0f, 0xa6, 0x63, 0xca, 0x1d, 0xb4, 0x8e, 0x27, 0xf0, 0x59));
}

/** The same for one position in 16, as a list of those that have a source */
export function indexSome(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, at: Position, length: Length): void {
  "use noinline";
  requires(w.length >= WORK);
  const near = bytes.subarray(at - 32);
  check(length + 112 <= near.length);
  const ranks = FIRST + 32;
  for (let i = 16; i < length + 48; i += 32) {
    const here = load(d, near, i),
      before = load(d, near, i - 1);
    const sum = add(here, add(before, before));
    store(w, ranks + i - 32, add(shuffle(scramble(d), and(sum, splat8(d, 15))), xor(here, before)));
  }
  // A bit for each position, and never two in a row
  for (let i = 0; i < length; i += 32) {
    const here = load(d, w, ranks + i),
      before = load(d, w, ranks + i - 2);
    const rise = sub(sub(here, before), splat8(d, 1));
    const chosen = equalBits(min8(rise, splat8(d, 15)), rise) | (equalBits(here, before) & 0x00010001n);
    store32(w, LIST + (i >> 3), int((chosen ^ (chosen & wrapU64(chosen << 1n) & 0xfefefefen)) & 0xffffffffn));
  }
  w[LIST + (length >> 3)] &= (1 << (length & 7)) - 1;
  store(w, LIST + (length >> 3) + 1, splat8(d, 0));
  const groups = (length + 7) >> 3;
  let groupCount: u16 = 0;
  for (let i = 0; i < groups; i += 8) {
    const empty = equalBits(load(at128(d), w, LIST + i), splat8(at128(d), 0));
    groupCount = (groupCount + appendSetBits(d, w, int((empty ^ 255n) & 255n), i, PREVIOUS + 2 * groupCount)) & 1023;
  }
  store16(w, PREVIOUS + 2 * groupCount, groups);
  const last = as8(all(d, LAST_BYTES[q.gram(0) - 3])),
    rest = as8(all(d, REST_BYTES[q.gram(0) - 3]));
  const up = all(d, q.positionBits),
    mask = maskOf(d, q, 0);
  const first = q.lowPositionOf(at);
  const start = all(d, first);
  let count: Int<0, 4095> = 0;
  for (let i = 0; i < groupCount; i += 2) {
    const group = load16(w, PREVIOUS + 2 * i),
      next = load16(w, PREVIOUS + 2 * i + 2);
    const low = w[LIST + group],
      high = w[LIST + next];
    const offsets = join(d, four(d, w, FIRST_FOUR + 16 * low), four(d, w, FIRST_FOUR + 16 * high));
    const some = join(d, load(at128(d), near, 8 * group + 25), load(at128(d), near, 8 * next + 25));
    const base = add(start, join(d, splat32(at128(d), 8 * group), splat32(at128(d), 8 * next)));
    const hash = add(mix(d, some, add(last, as8(offsets)), 0x4f1b79b1), mix(d, some, add(rest, as8(offsets)), 0x62b5356d));
    const offset = and(shr(hash, 6), mask),
      entry = add(add(shlEach32(d, hash, up), base), shr(offsets, 24));
    const a = zipLow(entry, offset),
      b = zipHigh(entry, offset);
    store(w, PAIRS + 8 * count, evenBlocks(a, b));
    const middle = count + onesOfEight(low);
    store(w, PAIRS + 8 * middle, oddBlocks(a, b));
    count = (middle + onesOfEight(high)) & 4095;
  }
  for (let i = 0; i < 8; i++) store64(w, PAIRS + 8 * (count + i), spare(q.tableBits[0], 0));
  const table = q.table(FIRST_TABLE);
  for (let i = 0; i < count; i += 8) store(w, DISTANCES + 4 * i, exchange(d, table, w, PAIRS + 8 * i, true, 0));
  // Prefers a distance as long as it finds what the table has forgotten.
  let { favorite, trust } = q;
  for (let i = 0; i < count && isInside(favorite - 1, at - 32); favorite = trust !== 0 ? favorite : 0) {
    trust = Math.max(trust - 1, 0);
    for (const end = Math.min(i + 64, count); i < end; i++) {
      const eight = at + ((load32(w, PAIRS + 8 * i) - first) & (CHUNK - 1)) - 7;
      const isSame = load64(bytes, eight) === load64(bytes, eight - favorite);
      const distance = load32(w, DISTANCES + 4 * i);
      trust = isSame && distance > at + CHUNK ? 4 : trust;
      store32(w, DISTANCES + 4 * i, isSame ? favorite : distance);
    }
  }
  q.favorite = favorite;
  q.trust = trust;
  const before = all(d, at - 32),
    maxBackward = all(d, q.maxBackward),
    dictionaryLast = all(d, q.dictionaryEnd - 1 - at);
  let found: Int<0, 4095> = 0;
  for (let i = 0; i < count; i += 8) {
    const position = and(sub(concatEven(words(d, w, PAIRS + 8 * i), words(d, w, PAIRS + 8 * i + 32)), start), all(d, CHUNK - 1));
    const distance = words(d, w, DISTANCES + 4 * i);
    const less = sub(distance, all(d, 1)),
      source = sub(position, distance);
    const hasLeft = and(gtSigned(distance, maxBackward), gtSigned(source, dictionaryLast));
    const good = bitsOfMask(andNot(eq(min32(less, add(position, before)), less), hasLeft));
    const order = orderOf(d, w, SET_BITS, good);
    store(w, SOURCES + 4 * found, permute32(d, source, order));
    store(w, STARTS + 2 * found, narrowedHalf(permute32(d, position, order)));
    found = (found + onesOfEight(good)) & 4095;
  }
  q.listed = found;
}
