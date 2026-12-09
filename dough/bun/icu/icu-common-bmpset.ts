// Made by tools/from-rust/bun.sh.
import { subarray, u64, wrapU64 } from "dough";
import { filled, pinned } from "../rust/vec.ts";
import { divCeil } from "../rust/integers.ts";
import { BMPSet } from "./records.ts";
import { findCodePoint } from "./icu-common-uniset.ts";

/** Flips the bits of `words` from bit index `start` to the end of the word that contains `start`. */
export function flipFrom(words: Lasting<u64[]>, start: u32): void {
  const at = 0 + Math.trunc(start / 64);
  let x: u64;
  if (at < words.length) {
    const value = words[at];
    x = value;
  } else {
    x = 0n;
  }
  const word: u64 = x ^ wrapU64(0xffffffffffffffffn << u64(start % 64));
  const at6 = 0 + Math.trunc(start / 64);
  if (at6 < words.length) words[at6] = word;
}

/** Extends each earlier `flip_from` to the end of `words`. */
export function propagateFlips(words: Lasting<u64[]>): void {
  "use inline";
  let carry: u64 = 0n;
  for (let i = 0; i < words.length; i++) {
    words[i] ^= carry;
    carry = ((words[i] >> u64(63 & 63)) & 1n) !== 0n ? 0xffffffffffffffffn : 0n;
  }
}

export function newBMPSet(list: Lasting<u32[]>): BMPSet {
  const set = pinned(
    new BMPSet(
      filled<boolean>(256, false),
      new Array<u64>(32).fill(0n),
      new Array<u64>(16).fill(0n),
      new Array<u64>(17).fill(0n),
      new Array<u32>(18).fill(list.length),
    ),
  );
  let start: usize = 0;
  const count = Math.min(17, 18);
  for (let i = 0; i < count; i++) {
    let x: Lasting<u32[]>;
    if (start <= list.length) {
      const value: Lasting<u32[]> = subarray(list, start);
      x = value;
    } else {
      x = [];
    }
    start += findCodePoint(x, Math.max(0x800, (i << 12) >>> 0));
    set.list4kStarts[i] = start >>> 0;
  }
  const length = list.length;
  const count2 = Math.trunc(length / 2);
  for (let i = 0; i < count2; i++) {
    const item = [list[i * 2], list[i * 2 + 1]];
    const start2 = item[0];
    if (!(start2 < 0x100)) break;
    const start3 = item[0];
    const limit = item[1];
    const to = Math.min(limit, 0x100);
    let x: Lasting<boolean[]>;
    if (start3 <= to && to <= 256) {
      const value: Lasting<boolean[]> = subarray(set.latin1Contains, start3, to);
      x = value;
    } else {
      x = [];
    }
    x.fill(true);
  }
  for (const boundary of list) {
    if (!(boundary < 0x800)) break;
    flipFrom(set.table7ff, boundary);
  }
  propagateFlips(set.table7ff);
  const from = 0 + Math.trunc(set.list4kStarts[0] / 2);
  const rows: Lasting<u32[]> = from <= count2 ? subarray(list, from * 2, count2 * 2) : [];
  const to = Math.trunc(rows.length / 2);
  for (let i = 0; i < to; i++) {
    const item = [rows[i * 2], rows[i * 2 + 1]];
    const start2 = item[0];
    if (!(start2 < 0x10000)) break;
    const start3 = item[0];
    const limit = item[1];
    const limit2 = Math.min(limit, 0x10000);
    bmpSetMarkMixed(set, start3);
    bmpSetMarkMixed(set, limit2);
    if ((limit2 - start3) >>> 0 >= 64) {
      flipFrom(set.fullBlocks, divCeil(start3, 64));
      flipFrom(set.fullBlocks, 0 + Math.trunc(limit2 / 64));
    }
  }
  propagateFlips(set.fullBlocks);
  return set.moved();
}

/** Marks the block of `boundary` as mixed unless `boundary` is the start of the block. */
export function bmpSetMarkMixed(bmpSet: Pinned<BMPSet>, boundary: u32): void {
  if ((boundary & 63) !== 0) {
    const lead = (boundary >>> 12) & 15;
    let x: u64;
    if (lead < 16) {
      const value = bmpSet.mixedBlocks[lead];
      x = value;
    } else {
      x = 0n;
    }
    const word: u64 = x | wrapU64(1n << u64((boundary >>> 6) & 63));
    if (lead < 16) bmpSet.mixedBlocks[lead] = word;
    return;
  }
}

/** Searches the part of `list` for the 4k block of `c`, which is at least U+0800. */
export function bmpSetContainsSlow(bmpSet: Pinned<BMPSet>, list: Lasting<u32[]>, c: u32): boolean {
  const lead = Math.min(c >>> 12, 16);
  let x: u32;
  if (lead < 18) {
    const value = bmpSet.list4kStarts[lead];
    x = value;
  } else {
    x = 0;
  }
  const at = lead + 1;
  let x2: u32;
  if (at < 18) {
    const value = bmpSet.list4kStarts[at];
    x2 = value;
  } else {
    x2 = 0;
  }
  const start = x as usize;
  const limit = x2 as usize;
  let x3: Lasting<u32[]>;
  if (start <= limit && limit <= list.length) {
    const value: Lasting<u32[]> = subarray(list, start, limit);
    x3 = value;
  } else {
    x3 = [];
  }
  return ((start + findCodePoint(x3, c)) & 1) !== 0;
}

export function bmpSetContains(bmpSet: Pinned<BMPSet>, list: Lasting<u32[]>, c: u32): boolean {
  "use inline";
  if (c <= 255) {
    let x: boolean;
    if (c < 256) {
      const value = bmpSet.latin1Contains[c];
      x = value;
    } else {
      x = false;
    }
    return x;
  }
  if (c >= 0x100 && c <= 0x7ff) {
    const at = c >>> 6;
    let x: u64;
    if (at < 32) {
      const value = bmpSet.table7ff[at];
      x = value;
    } else {
      x = 0n;
    }
    return ((x >> u64(c & 63)) & 1n) !== 0n;
  }
  if (c >= 0x800 && c <= 0xffff) {
    const at = c >>> 12;
    let x: u64;
    if (at < 16) {
      const value = bmpSet.mixedBlocks[at];
      x = value;
    } else {
      x = 0n;
    }
    if (!(((x >> u64((c >>> 6) & 63)) & 1n) !== 0n)) {
      const at6 = c >>> 12;
      let x2: u64;
      if (at6 < 17) {
        const value = bmpSet.fullBlocks[at6];
        x2 = value;
      } else {
        x2 = 0n;
      }
      return ((x2 >> u64((c >>> 6) & 63)) & 1n) !== 0n;
    }
  }
  return bmpSetContainsSlow(bmpSet, list, c);
}
