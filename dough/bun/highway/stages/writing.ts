"use dough";
"use on demand";
// The streams of bits
import { add, and, andNot, check, gtSigned, int, isInside, join, lane, load16, load32, load64, loadU16s } from "dough";
import { max32, or, shl, shlEach32, shr, shrEach32, shrEach64, splat16, splat64, store, store16, store32 } from "dough";
import { store64, sub, u64, u64x2, unzip64, wrapU64, zipHigh, zipLow } from "dough";
import { all, bitsOfMask, log2, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { columns } from "./emit.ts";

/** The three states of the stream of sequences go ahead by a batch, and vectors put together what they leave behind. */
const BATCH = 64;
const STATES = 4 * (BATCH + 8);
const COUNTS = 3 * STATES;
const LOW = COUNTS + 4 * BATCH;
const HIGH = LOW + 4 * BATCH;
/** By symbol. The lowest 5 bits of a place tell how far to shift a cell for the index of the next one. */
const ROWS = HIGH + 4 * BATCH;
/** The words of the sequences of the batch */
const EXTRA = ROWS + 1024;
const ABOVE = EXTRA + 4 * BATCH;
const SYMBOLS = ABOVE + 4 * BATCH;
/** A code takes up to 31 bytes, and 4 per state. */
const CELLS = SYMBOLS + 4 * BATCH;
/** What eight entries could take if their counts were anything */
const GROUP_ROOM = 8 * 32 + 8;
/** No row leads out of it. */
const WORK = 3 << 16;
/** A cell has the next state above this many bits, which tell how many bits of the old one to write. */
const STATE_SHIFT = 4;
const LOG_MAX = 9;
let work: Lasting<Uint8Array> = new Uint8Array(0);

class Progress {
  logs: [u32, u32, u32] = [0, 0, 0];
  states: [u32, u32, u32] = [0, 0, 0];
  position: usize = 0;
  bits: u64 = 0n;
  bitCount: u32 = 0;
}
const progress = new Progress();

export function startSequences(logs: [u32, u32, u32], states: [u32, u32, u32], position: usize, bits: u64, bitCount: u32): void {
  progress.logs = logs;
  progress.states = states;
  progress.position = position;
  progress.bits = bits;
  progress.bitCount = bitCount;
}

export function stateOfSequences(kind: usize): u32 {
  return kind === 0 ? progress.states[0] : kind === 1 ? progress.states[1] : progress.states[2];
}

export function endOfSequences(): usize {
  return progress.position;
}

export function bitsOfSequences(): u64 {
  return progress.bits;
}

export function bitCountOfSequences(): u32 {
  return progress.bitCount;
}

/** Where the cells of the next kind may start, or 0 */
function fill(d: D, w: Uint8Array, nextStates: Lasting<u16[]>, ranges: Lasting<u16[]>, kind: Int<0, 2>, logOfAll: u32, from: u16): u16 {
  if (logOfAll > LOG_MAX - (kind === 1 ? 1 : 0)) return 0;
  const size = 1 << logOfAll,
    none = from + ((31 - from) & 31);
  let unused = none + 2,
    sum = 0;
  store16(w, none, size << STATE_SHIFT);
  for (let code = 0; code < 64; code++) {
    const first = ranges[128 * kind + 2 * code],
      count = ranges[128 * kind + 2 * code + 1];
    store32(w, ROWS + 256 * kind + 4 * code, none);
    if (count === 0) continue;
    if ((sum += count) > size || first + count + 16 > 2048) return 0;
    const log = log2(2 * count - 1);
    const len = 1 << log,
      bits = logOfAll - log;
    const start = unused + ((bits + STATE_SHIFT + 2 * len - unused) & 31);
    unused = start + 2 * len;
    store32(w, ROWS + 256 * kind + 4 * code, start - 2 * len);
    const cells = (at: int, some: int): u16x16 =>
      or(
        shl(and(loadU16s(d, nextStates, first + at), splat16(d, size - 1)), STATE_SHIFT),
        splat16(d, ((size << STATE_SHIFT) | some) & 0xffff),
      );
    // From the higher states, a bit more is written, which makes no difference for the next one.
    const once = 2 * count - len,
      twice = len - count;
    for (let at = 0; at < once; at += 16) store(w, start + 2 * at, cells(twice + at, bits));
    for (let at = 0; at < twice; at += 8) {
      const some = unzip64(cells(at, bits + 1));
      store(w, start + 2 * once + 4 * at, zipLow(some, some));
    }
  }
  return unused;
}

/** From the last on. How many are left */
export function writeSequences(
  d: D,
  nextStates: Lasting<u16[]>,
  ranges: Lasting<u16[]>,
  sequences: Lasting<u32[]>,
  out: Uint8Array,
): usize {
  if (work.length < WORK) work = new Uint8Array(WORK);
  const w = work,
    [x, y, z] = progress.logs;
  let left = Math.trunc(sequences.length / 3);
  check(w.length >= WORK);
  const second = fill(d, w, nextStates, ranges, 0, x, CELLS);
  const third = second === 0 ? 0 : fill(d, w, nextStates, ranges, 1, y, second);
  if (progress.position > out.length || third === 0 || fill(d, w, nextStates, ranges, 2, z, third) === 0) return left;
  const cellOf = (state: u32, log: u32): u16 => (((state & ((1 << log) - 1)) | (1 << log)) << STATE_SHIFT) & 0xffff;
  let a = cellOf(progress.states[0], x),
    b = cellOf(progress.states[1], y),
    c = cellOf(progress.states[2], z),
    to: u32 = progress.position,
    bits = progress.bits,
    bitCount: Int<0, 7> = progress.bitCount & 7,
    hasPending = false;
  const room = out.length - 7;
  w.fill(0, COUNTS, ROWS);
  // Up to 56
  const append = (more: u64, count: u8): void => {
    "use inline";
    const total = bitCount + count;
    bits |= wrapU64(more << u64(bitCount));
    check(isInside(to, room));
    store64(out, to, bits);
    to = (to + (total >> 3)) >>> 0;
    bits >>= u64(total & 56);
    bitCount = total & 7;
  };
  const entry = (group: Int<0, 224>, i: Int<0, 7>): u64 => {
    "use inline";
    return load64(w, ((i & 2) !== 0 ? HIGH : LOW) + group + (i >> 2) * 16 + (i & 1) * 8);
  };
  const next = (cell: u16, symbol: u8): u16 => {
    "use inline";
    const row = load16(w, ROWS + 4 * symbol);
    return load16(w, row + 2 * (cell >>> row));
  };
  // With room for this batch, and for the one before
  for (; left >= BATCH && out.length - to >= BATCH * (7 + 12) + 8; left -= BATCH, hasPending = true) {
    const first = 3 * (left - BATCH);
    for (let at = 0; at < BATCH; at += 8) {
      const [extra, above, symbols] = columns(d, sequences, first + 3 * at);
      store(w, EXTRA + 4 * at, extra);
      store(w, ABOVE + 4 * at, above);
      store(w, SYMBOLS + 4 * at, symbols);
    }
    store32(w, 4 * BATCH, a);
    store32(w, STATES + 4 * BATCH, b);
    store32(w, 2 * STATES + 4 * BATCH, c);
    for (let group = 4 * BATCH - 32; group >= 0; group -= 32) {
      const part = out.subarray(to, to + GROUP_ROOM);
      check(part.length >= GROUP_ROOM);
      let ahead = 0;
      for (const i of [7, 6, 5, 4, 3, 2, 1, 0] as const) {
        store32(w, group + 4 * i, (a = next(a, w[SYMBOLS + group + 4 * i])));
        store32(w, STATES + group + 4 * i, (b = next(b, w[SYMBOLS + group + 4 * i + 1])));
        store32(w, 2 * STATES + group + 4 * i, (c = next(c, w[SYMBOLS + group + 4 * i + 2])));
        const total = bitCount + w[COUNTS + group + 4 * i];
        bits |= wrapU64(entry(group, i) << u64(bitCount));
        store64(part, ahead, bits);
        ahead += total >> 3;
        bits >>= u64(total & 56);
        bitCount = total & 7;
      }
      to = (to + ahead) >>> 0;
    }

    let most = all(d, 0);
    for (let at = 0; at < BATCH; at += 8) {
      let value = all(d, 0),
        count = value;
      for (const kind of [STATES, 2 * STATES, 0] as const) {
        const more = and(words(d, w, kind + 4 * at), all(d, 15));
        value = or(value, shlEach32(d, andNot(shr(words(d, w, kind + 4 * at + 4), STATE_SHIFT), shlEach32(d, all(d, -1), more)), count));
        count = add(count, more);
      }
      const extra = words(d, w, EXTRA + 4 * at);
      const high = or(shrEach32(d, extra, sub(all(d, 32), count)), shlEach32(d, words(d, w, ABOVE + 4 * at), count)),
        low = or(value, shlEach32(d, extra, count));
      count = add(count, shr(words(d, w, SYMBOLS + 4 * at), 24));
      most = max32(most, count);
      store(w, COUNTS + 4 * at, count);
      store(w, LOW + 4 * at, zipLow(low, high));
      store(w, HIGH + 4 * at, zipHigh(low, high));
    }
    if (bitsOfMask(gtSigned(most, all(d, 56))) === 0) continue;
    for (let at = BATCH - 1; at >= 0; at--) {
      for (const kind of [STATES, 2 * STATES, 0] as const) {
        const count = w[kind + 4 * at] & 15;
        append(u64((load16(w, kind + 4 * at + 4) >> STATE_SHIFT) & ((1 << count) - 1)), count);
      }
      const count = w[SYMBOLS + 4 * at + 3] & 63;
      append(u64(load32(w, EXTRA + 4 * at)), Math.min(count, 32));
      append(u64(load32(w, ABOVE + 4 * at)), Math.max(count, 32) - 32);
    }
    w.fill(0, COUNTS, ROWS);
  }
  for (let group = 4 * BATCH - 32; hasPending && group >= 0; group -= 32)
    for (const i of [7, 6, 5, 4, 3, 2, 1, 0] as const) append(entry(group, i), w[COUNTS + group + 4 * i]);
  progress.states = [a >> STATE_SHIFT, b >> STATE_SHIFT, c >> STATE_SHIFT];
  progress.position = to;
  progress.bits = bits;
  progress.bitCount = bitCount;
  return left;
}

/** Each of the four streams of literals has a lane, and a quarter of the room until it is complete. How long they are, or 0 */
export function writeFourStreams(d: D, symbols: Uint8Array, codes: Lasting<u64[]>, out: Uint8Array): usize {
  const GROUP = 5,
    GROUP_LEN_MAX = 10,
    JUMPS_LEN = 6,
    RESERVE = 32,
    len = symbols.length;
  if (len < 12 || out.length < 256) return 0;
  check(codes.length >= 256);
  const each = (len + 3) >>> 2,
    share = (Math.min(out.length, 1 << 18) - JUMPS_LEN) >>> 2,
    room = out.length - 7;
  const last = len - 3 * each,
    second = symbols.subarray(each),
    third = symbols.subarray(2 * each),
    fourth = symbols.subarray(3 * each),
    starts = join(d, u64x2(u64(JUMPS_LEN), u64(JUMPS_LEN + share)), u64x2(u64(JUMPS_LEN + 2 * share), u64(JUMPS_LEN + 3 * share))),
    lens = splat64(d, 15n);
  let to = starts,
    bits = splat64(d, 0n),
    count = bits;
  const append = (more: u64x4, isRoomy: boolean): void => {
    "use inline";
    const some = and(more, lens);
    bits = or(shrEach64(d, bits, some), isRoomy ? more : andNot(more, lens));
    count = add(count, some);
  };
  const laneOf = (v: u64x4, i: Int<0, 3>): u32 => int(lane(v, i) & 0xffffffffn);
  const flush = (): void => {
    "use inline";
    const ready = shrEach64(d, bits, sub(splat64(d, 64n), count));
    for (const i of [0, 1, 2, 3] as const) {
      const at = laneOf(to, i);
      check(isInside(at, room));
      store64(out, at, lane(ready, i));
    }
    to = add(to, shr(count, 3));
    count = and(count, splat64(d, 7n));
  };
  let left = each;
  for (const whole = last - (last % GROUP); left > whole; flush()) {
    left--;
    append(
      join(d, u64x2(codes[symbols[left]], codes[second[left]]), u64x2(codes[third[left]], left < last ? codes[fourth[left]] : 0n)),
      false,
    );
  }
  while (left > 0) {
    const used = sub(to, starts);
    const most = Math.max(laneOf(used, 0), laneOf(used, 1), laneOf(used, 2), laneOf(used, 3)) + RESERVE;
    const groups = Math.min(Math.trunc(left / GROUP), Math.trunc(Math.max(share - most, 0) / GROUP_LEN_MAX));
    if (groups === 0) return 0;
    const end = Math.max(left - GROUP * groups, 0);
    check(left <= symbols.length && left <= second.length && left <= third.length && left <= fourth.length);
    for (let at = left; at >= end + GROUP; at -= GROUP) {
      for (const i of [1, 2, 3, 4, 5] as const) {
        append(
          join(d, u64x2(codes[symbols[at - i]], codes[second[at - i]]), u64x2(codes[third[at - i]], codes[fourth[at - i]])),
          i !== GROUP,
        );
      }
      flush();
    }
    left = end;
  }
  append(splat64(d, 0x8000000000000001n), false);
  flush();
  const sizes = add(sub(to, starts), shr(add(count, splat64(d, 7n)), 3));
  let written = JUMPS_LEN + laneOf(sizes, 0);
  for (const i of [0, 1, 2] as const) store16(out, 2 * i, laneOf(sizes, i) & 0xffff);
  for (const i of [1, 2, 3] as const) {
    out.copyWithin(written, JUMPS_LEN + i * share, JUMPS_LEN + i * share + laneOf(sizes, i));
    written += laneOf(sizes, i);
  }
  return written;
}
