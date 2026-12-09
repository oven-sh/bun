"use dough";
// What kind of data it is, and the upkeep of the tables
import { add, and, as64, at128, bitOf, check, choose, eq, equalBits, int, isInside, lane, load, load16, load32, load64, max8 } from "dough";
import { gtSigned, min8, or, requires, shuffle, slide, splat8, store16, store32, sub, sum8, u64, wrapU64, xor } from "dough";
import { equal, log2, matchEnd, ones, signed32 } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { index, indexSome, scramble } from "./index.ts";
import { BATCH, CHUNK, FAR, FIRST_NODE, LOCAL, PATH_DISTANCES, PATH_ENDS, PATH_START, PICKS, SOURCES, SPARE_SLOTS } from "./layout.ts";
import { ROOMY, STEPS, VALID, WORK } from "./layout.ts";
import type { Length, Path, Position, Step } from "./layout.ts";
import { baseOf, filter, pick, swap, tryRuns } from "./pick.ts";
import { putMatch } from "./repeat.ts";
import { FIRST_TABLE, LANDMARKS } from "./state.ts";
import type { Quick } from "./state.ts";

/** Looks for a better stride among the shortest distances. How many of 128 bytes it covers */
export function findStride(d: D, q: Quick, bytes: Uint8Array, at: Position, least: Int<3, 8>): int {
  "use noinline";
  const covered = (distance: u32, from: Int<0, 4>, to: Int<0, 4>): int => {
    let total = 0;
    for (let i = from; i < to; i++) {
      const same = equal(d, bytes, at + 512 + 1001 * i, at + 512 + 1001 * i - distance);
      const three = (same & (same >>> 1) & (same >>> 2)) >>> 0;
      const starts = three & (three >>> (least - 3));
      total += ones((starts | (starts << 1) | (starts << 2) | (starts << (least - 1))) >>> 0);
    }
    return total;
  };
  let most = q.stride <= at - q.origin ? covered(q.stride, 0, 4) : 0;
  for (let distance = 1; distance <= 32; distance += distance < 16 ? 1 : 4) {
    const some = covered(distance, 3, 4);
    if (some < 8) continue;
    const total = some + covered(distance, 0, 3);
    if (total + bitOf(distance < q.stride) * 4 > most + 3 && total >= 40) {
      most = total;
      q.stride = distance;
    }
  }
  // What is left of a counter is its slower byte.
  const slower = 256 * q.stride;
  if (most >= 64 && slower <= Math.min(CHUNK, Math.min(at - q.origin, q.maxBackward)) && covered(slower, 0, 4) >= most) q.stride = slower;
  return most;
}

/** How many of the last 1024 bytes the path leaves out although copies of four bytes from nearby would cover them */
export function missedBy(w: Uint8Array, bytes: Uint8Array, stop: Position, path: Path, first: Step, to: Step): int {
  "use noinline";
  requires(w.length >= WORK);
  w.fill(0, LOCAL, LOCAL + 4096);
  let missed = 0,
    from = first;
  for (let at = stop - 1024, end = at; at < stop - (missed !== 0 ? 4 : 700); at++) {
    while (from < to && load32(w, path + PATH_ENDS + 4 * from) <= at) from++;
    const hash = Math.imul(load32(bytes, at), 0x9e3779b1) >>> 0;
    const slot = LOCAL + 2 * (hash >>> 21),
      tag = (hash >>> 5) & 0xffff;
    const isSame = load16(w, slot) === tag && (from === to || at + 4 <= load32(w, path + 4 * from));
    store16(w, slot, tag);
    missed += isSame ? at + 4 - Math.max(at, end) : 0;
    end = isSame ? at + 4 : end;
  }
  return missed;
}

/** How many of the eight are not the same in all bytes */
export function bitsInUse(d: D, bytes: Uint8Array, at: Position, length: u32): int {
  const e = at128(d);
  let differs = splat8(e, 0);
  for (let i = 0; i < length; i += (length >>> 6) + 16) differs = or(differs, xor(load(e, bytes, at + i), splat8(e, bytes[at])));
  let any = lane(as64(or(differs, slide(differs, differs, 8))), 0);
  any |= any >> 32n;
  any |= any >> 16n;
  return ones(int((any | (any >> 8n)) & 255n));
}

/** In percent of a sample, what text does not have */
export function oddBytes(d: D, bytes: Uint8Array, at: usize, length: u32): int {
  "use noinline";
  const e = at128(d);
  const part = bytes.subarray(at, at + length);
  // Less 128, numbers without a sign are in order as numbers with one.
  const above = (x: u8x16, less: u8, than: u8): u8x16 => gtSigned(add(x, splat8(e, 128 - less)), splat8(e, than ^ 128));
  const below = (x: u8x16, less: u8, than: u8): u8x16 => gtSigned(splat8(e, than ^ 128), add(x, splat8(e, 128 - less)));
  let odd = splat8(e, 0),
    seen: i32 = 0;
  for (let i = 0; i + 16 < part.length; i += (length >>> 6) + 32, seen = (seen + 16) | 0) {
    const v = load(e, part, i);
    odd = sub(odd, or(above(v, 9, 0xf4 - 9), below(v, 14, 18)));
    odd = sub(odd, choose(below(load(e, part, i + 1), 128, 0x40), gtSigned(v, splat8(e, 255)), eq(max8(v, splat8(e, 0xc0)), v)));
  }
  const sums = sum8(odd);
  return Math.trunc((int((lane(sums, 0) & 0xffffn) + (lane(sums, 1) & 0xffffn)) * 100) / (seen | 1));
}

export function dropWhatLeftTheWindow(q: Quick, w: Uint8Array, at: Position, length: Length): void {
  "use noinline";
  requires(w.length >= WORK);
  const end = q.dictionaryEnd - at,
    reach = q.maxBackward;
  for (let i = 0; i < length; i++) {
    const source = signed32(w, SOURCES + 4 * i);
    if (source < end || i - source <= reach) continue;
    store32(w, SOURCES + 4 * i, i);
    w[VALID + i] = 0;
  }
  if (q.favorite > q.maxBackward && q.dictionaryEnd + q.favorite < at) q.favorite = q.trust = 0;
}

/** A copy cannot go on from the dictionary into the stream. Where the result ends in `out`, where it starts at `PATH_START` */
export function splitAtDictionaryEnd(q: Quick, w: Uint8Array, path: Path, from: Step, to: Step, out: Path, first: Position): Step {
  "use noinline";
  requires(w.length >= WORK);
  let count: Step = PATH_START;
  let at: u32 = first;
  for (let i = from; i < to; i++) {
    const start = Math.max(load32(w, path + 4 * i), at),
      end = load32(w, path + PATH_ENDS + 4 * i),
      distance = load32(w, path + PATH_DISTANCES + 4 * i);
    const border = q.dictionaryEnd + distance;
    const middle = border < start ? start : Math.min(border, end);
    putMatch(w, out, count, start, middle, distance);
    count += bitOf(middle >= start + 2);
    putMatch(w, out, count, middle, end, distance);
    count += bitOf(end >= middle + 2 && distance <= q.maxBackward);
    at = end;
  }
  return count;
}

/** One position in 2048 or so, or more if there are none, which is remembered for much longer than the others */
function findLandmarks(d: D, q: Quick, bytes: Uint8Array, at: Position, length: Length): void {
  "use noinline";
  const reach = Math.min(at - 32, q.reach);
  const mask = splat8(d, 7 >> q.leniency),
    table = scramble(d),
    zero = splat8(d, 0);
  const near = bytes.subarray(at - 3);
  check(length + 3 <= near.length);
  let count = 0;
  for (let i = 0; i + BATCH <= length; i += BATCH) {
    const mixed = (j: Int<0, 96>): u8x32 => {
      "use inline";
      const here = load(d, near, i + j + 3),
        before = load(d, near, i + j + 2);
      const other = xor(here, load(d, near, i + j));
      return or(add(add(shuffle(table, and(other, splat8(d, 15))), here), add(before, before)), and(add(other, before), mask));
    };
    if (equalBits(min8(min8(mixed(0), mixed(32)), min8(mixed(64), mixed(96))), zero) === 0n) continue;
    count++;
    let found = at + i;
    for (let j = 0; j < BATCH; j += 32) {
      const zeros = int(equalBits(mixed(j), zero) & 0xffffffffn);
      found = zeros !== 0 ? at + i + j + log2(zeros) : found;
    }
    let hash = 0n;
    for (let j = 0; j < 32; j += 8) hash = wrapU64((hash + load64(bytes, found - 31 + j)) * 0x1fe35a7bd3579bd3n);
    const landmarks = q.table(LANDMARKS);
    const position = q.lowPositionOf(found),
      slot = 4 * int((hash >> u64((64 - q.landmarkBits) & 63)) & 0xffffffn);
    const distance = (position - load32(landmarks, slot)) >>> 0;
    store32(landmarks, slot, position);
    const end = distance > FAR ? found : found + 256;
    if (distance <= CHUNK || distance > reach || q.trust !== 0) continue;
    if (matchEnd(d, bytes, found - 31, distance, Math.min(end, at + length)) !== end) continue;
    q.favorite = distance;
    q.trust = 16;
  }
  if (length === CHUNK) q.leniency = Math.min(Math.max(q.leniency + bitOf(count === 0) - bitOf(count > 6), 0), 3);
}

export function startTables(q: Quick): void {
  q.usedBits = q.radius !== 0 ? Math.max(q.tableBits[0], 12) : 12;
  q.hasSeams = false;
  q.table(LANDMARKS).fill(0, 0, 4 << q.landmarkBits);
  for (let t = 0; t < q.tableCount; t++) {
    const table = q.table(FIRST_TABLE + t);
    table.fill(0x80, 0, 4 << Math.min(q.usedBits, q.tableBits[t]));
    table.fill(0, 4 << q.tableBits[t], (4 << q.tableBits[t]) + 4 * SPARE_SLOTS);
  }
}

export function isSparse(q: Quick): boolean {
  return q.radius !== 0 && !q.isDense && !q.isFine;
}

function preferFavorite(q: Quick, w: Uint8Array, bytes: Uint8Array, at: Position, base: u32, count: Step): void {
  requires(w.length >= WORK);
  let { favorite, trust } = q;
  for (let i = 0; i < count && isInside(favorite - 1, at - 32); favorite = trust !== 0 ? favorite : 0) {
    trust = Math.max(trust - 1, 0);
    for (const end = Math.min(i + 64, count); i < end; i++) {
      const eight = at + ((load32(w, PICKS + 4 * (FIRST_NODE + i)) - base) >>> 0),
        step = load32(w, STEPS + 4 * (FIRST_NODE + i));
      const isSame = load64(bytes, eight) === load64(bytes, eight - favorite);
      trust = isSame && (0 - step) >>> 0 > at + CHUNK ? 4 : trust;
      store32(w, STEPS + 4 * (FIRST_NODE + i), isSame ? (0 - favorite) >>> 0 : step);
    }
  }
  q.favorite = favorite;
  q.trust = trust;
}

export function indexAll(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, at: Position, length: Length, isBarren: boolean): void {
  requires(w.length >= WORK);
  // The tables are as large as what they have calls for. Both halves start with what there was.
  q.indexed = Math.min(q.indexed + (isBarren ? length >> 4 : length), 1 << 24);
  if (q.usedBits === 0) startTables(q);
  else if ((q.kind === 2 ? q.indexed * 2 : q.indexed >>> 1) > (1 << q.usedBits) >>> 0) {
    for (let t = 0; t < q.tableCount; t++) {
      if (q.usedBits < q.tableBits[t]) q.table(FIRST_TABLE + t).copyWithin(4 << q.usedBits, 0, 4 << q.usedBits);
    }
    q.usedBits++;
  }
  if (q.landmarkBits !== 0) findLandmarks(d, q, bytes, at, length);
  if (isSparse(q)) {
    const base = baseOf(q, at);
    const count = pick(d, w, bytes, at, base, length, isBarren ? 7 : q.radius);
    swap(d, w, bytes, at, base, q.table(FIRST_TABLE), q.tableBits[0], q.gram(0), count);
    preferFavorite(q, w, bytes, at, base, count);
    q.isPlain = count * 5 < length && !isBarren;
    q.listed = filter(d, q, w, at, length, base, q.gram(0), q.isPlain ? tryRuns(d, w, bytes, at, base, count) : count);
  } else if (isBarren) indexSome(d, q, w, bytes, at, length);
  else if (q.mayBeRoomy && q.tableStarts[FIRST_TABLE] + ROOMY <= q.tables.length) index(d, q, w, bytes, at, length, 1, 12);
  else if (q.tableCount === 1) index(d, q, w, bytes, at, length, 1, 0);
  else if (q.tableCount === 2) index(d, q, w, bytes, at, length, 2, 0);
  else index(d, q, w, bytes, at, length, 3, 0);
}

export function matchedBy(w: Uint8Array, path: Path, from: Step, to: Step): u32 {
  requires(w.length >= WORK);
  let total: u32 = 0;
  for (let i = from; i < to; i++) total = (total + load32(w, path + PATH_ENDS + 4 * i) - load32(w, path + 4 * i)) >>> 0;
  return total;
}
