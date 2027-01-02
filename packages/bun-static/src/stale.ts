// The table from which static_tier/stale.h learns which words of a frame are still needed during a call.

import { BitWriter } from "./bits";

/** One function of what "--assemble --unlinked" gives. See AOTStaticCode.h. */
export interface Unlinked {
  alignment: number;
  saves: Uint32Array;
  fixups: Uint32Array;
  code: Uint8Array;
  /** The size of the frame, then for each call its end and a bit for each word. With an odd size, there are two sets of bits. It may be empty. */
  live: Uint32Array;
}
export function readUnlinked(bytes: Uint8Array) {
  const [words, found] = [new Uint32Array(new Uint8Array(bytes).buffer), [] as Unlinked[]];
  let at = 0;
  const take = (length: number) => words.subarray(at, (at += length));
  while (at < words.length) {
    const [size, packed, saved, count] = take(4);
    const [saves, fixups] = [take(2 * saved), take(4 * count)];
    const code = new Uint8Array(words.buffer, take(Math.ceil(size / 4)).byteOffset, size);
    found.push({ alignment: packed & 255, saves, fixups, code, live: take(packed >>> 8) });
  }
  return found;
}

export const NO_WORDS: Uint32Array = new Uint32Array(0);
const sizeOfSet = (live: Uint32Array) => (live[0] + 120) >> 7;
export const sizeOfRow = (live: Uint32Array) => 1 + (sizeOfSet(live) << (live[0] & 1));

/** Appends the rows of the calls that end in some code, which now ends at "newEnd". */
export function moveRows(live: Uint32Array, start: number, end: number, newEnd: number, out: number[]) {
  if (!live.length) return;
  const size = sizeOfRow(live);
  let low = 0;
  for (let high = (live.length - 1) / size; low < high;) {
    const middle = (low + high) >> 1;
    live[1 + middle * size] > start ? (high = middle) : (low = middle + 1);
  }
  for (let at = 1 + low * size; at < live.length && live[at] <= end; at += size) {
    if (!out.length) out.push(live[0]);
    out.push(live[at] + newEnd - end);
    for (let n = 1; n < size; n++) out.push(live[at + n]);
  }
}

/** For `next_number` of parts.h. */
export function bytesOf(n: number, out: number[] = []) {
  for (; n > 127; n >>>= 7) out.push(n | 128);
  return (out.push(n), out);
}
/** For `next_signed` of parts.h. */
export const zigzag = (n: number) => ((n << 1) ^ (n >> 31)) >>> 0;

/** For a slot: a bit for the word at each offset. The rest of a long one may hold anything. */
export const maskOfWords = (offsets: number[]) =>
  offsets.reduce((mask, at) => (at % 4 || at >= 4 * 53 ? mask : mask + 2 ** (at / 4)), 0);
/** Those of the wholes and of the numbers, for a slot that has only values from that offset on. No high half is an address. */
export function masksOfValues(size: number, from = 0): [number, number] {
  const offsets = Array.from({ length: (size - from) >> 3 }, (_, n) => from + 8 * n);
  return [maskOfWords(offsets), maskOfWords(offsets.map(at => at + 4))];
}
export const slotOfValues = (size: number, from: number, isList = false) =>
  `Slot ${size} ${+isList} ${masksOfValues(size, from).join(" ")}`;

/** Which bits of a pair differ, from the commonest case, with one set and with two. As in `LiveWords`. */
const RANKS = [
  [3, 2, 1],
  [9, 15, 3, 6, 10, 12, 2, 1, 5, 4, 7, 8, 11, 13, 14],
].map(changes => Array.from({ length: 16 }, (_, change) => changes.indexOf(change)));
const bits = new BitWriter();
/**
 * Appends what `LiveWords` reads, unless there is no call. For each call, that is its distance from the last, and the pairs of words
 * that differ. Those are counted from the one before, and as many more times around the frame as the rank of the change.
 */
export function packLive(live: Uint32Array, saves: Uint32Array, out: number[]) {
  if (!live.length) return out;
  const [size, set, pairs, hasTwo] = [sizeOfRow(live), sizeOfSet(live), live[0] >> 3, live[0] & 1];
  let [registers, floats] = [0, 0];
  for (let n = 0; n < saves.length; n += 2) {
    if (saves[n + 1] !== saves[1] - 4 * n || saves[n] <= saves[n - 2]) throw new Error("saved registers out of order");
    if (saves[n] < 32) registers |= 1 << saves[n];
    else floats |= 1 << (saves[n] - 32);
  }
  bytesOf(pairs, out);
  bytesOf(saves.length + hasTwo, out);
  if (saves.length) (bytesOf(saves[1] / 8, out), bytesOf(registers >>> 3, out));
  if (floats) bytesOf(floats >>> 8, out);
  for (let at = 1, end = 0; at < live.length; end = live[at], at += size) {
    if (live[at] <= end) throw new Error("calls out of order");
    bits.number(live[at] - end, 5);
    for (let n = 1, next = 0; n <= set; n++) {
      let first = live[at + n] ^ (end && live[at + n - size]);
      let second = hasTwo && live[at + set + n] ^ (end && live[at + set + n - size]);
      for (let pair = 16 * (n - 1); first | second && pair < pairs; pair++, first >>>= 2, second >>>= 2) {
        const rank = RANKS[hasTwo][(first & 3) | ((second & 3) << 2)];
        if (rank >= 0) (bits.bits(1, 1), bits.number(pair - next + pairs * rank, 0), (next = pair + 1));
      }
    }
    bits.bits(0, 1);
  }
  return (bits.number(0, 5), bits.moveTo(out), out);
}

const MAX_SHARED = 32;
/** The number of entries, the address of the code of each, where its bytes are, and those bytes. */
export class LiveTable {
  #addresses: number[] = [];
  #packed: Uint8Array[] = [];
  /** In the order of the addresses. */
  add(address: number, packed: Uint8Array) {
    if (packed.length) (this.#addresses.push(address), this.#packed.push(packed));
  }
  finish() {
    const count = this.#addresses.length;
    const index = new Uint32Array(1 + 2 * count);
    let size = index.byteLength;
    ((index[0] = count), index.set(this.#addresses, 1));
    // Many small functions are alike.
    const [places, distinct] = [new Map<string, number>(), [] as Uint8Array[]];
    this.#packed.forEach((packed, n) => {
      const text = packed.length <= MAX_SHARED && String.fromCharCode.apply(null, packed as unknown as number[]);
      const place = (index[1 + count + n] = text ? places.getOrInsert(text, size) : size);
      if (place === size) (distinct.push(packed), (size += packed.length));
    });
    // The reader loads eight bytes at a time.
    return new Uint8Array(Bun.concatArrayBuffers([index, ...distinct, new Uint8Array(8 + (-size & 3))]));
  }
}
