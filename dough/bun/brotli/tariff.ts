"use dough";
"use on demand";
import { add, and, check, load, max32, pick32, shl, simd128, splat32, store, store32, sub, u32x4 } from "dough";
import { LONGEST } from "../lz/ladder.ts";
import { logarithms, total } from "../lz/lengths.ts";
import type { Frequencies } from "../lz/packer.ts";
import {
  KIND_BITS,
  MOST_ROWS,
  NEAR,
  OF_FAR,
  OF_REPEAT,
  PER_ROW,
  priceLengths,
  priceRuns,
  rounded,
  ROWS,
  TAG_BITS,
  TARIFF,
} from "../lz/tariff.ts";
import { copyCodeOf, EXTRA, insertCodeOf, Lengths } from "./format.ts";
import { CELLS, COMMAND_SYMBOLS, DISTANCE_SYMBOLS } from "./gathering.ts";

/** By the code for the insert length, and from 40 on by that for the copy length */
const sums: Inline<Uint32Array, 80> = new Uint32Array(80);
const marginal: Inline<Uint32Array, 80> = new Uint32Array(80);

function commandOf(insert: Int<0, 23>, copy: Int<0, 23>, isImplied: boolean): Int<0, 1008> {
  return Math.min(
    COMMAND_SYMBOLS + 64 * (isImplied ? copy >> 3 : CELLS[4 * (insert >> 3) + (copy >> 3)]) + 8 * (insert & 7) + (copy & 7),
    1008,
  );
}

/** How many of 1000 commands have each code for the insert length and for the copy length, with another distance and with the last one, and each short code. In binary data, and in text. */
const USUAL: Inline<Uint16Array, 224> = new Uint16Array(224);
USUAL.set([150, 150, 45, 55, 25, 45, 60, 27, 40, 25, 28, 18, 22, 16, 22, 12, 10, 10, 8, 8, 4, 2, 2, 1, 1, 100, 43, 19, 11, 8, 24, 6]);
USUAL.set(
  [
    38, 300, 135, 93, 45, 50, 17, 15, 14, 11, 14, 14, 7, 5, 4, 3, 3, 2, 2, 5, 2, 2, 1, 1, 45, 78, 15, 15, 10, 13, 3, 3, 6, 3, 12, 3, 3, 1,
    1, 1,
  ],
  48,
);
USUAL.set([25, 80, 48, 34, 9, 6, 20, 14, 8, 3, 5, 5, 11, 11, 4, 2], 96);
USUAL.set([510, 137, 92, 56, 38, 25, 30, 17, 14, 7, 4, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 34, 13, 5, 3, 1, 1, 1], 112);
USUAL.set(
  [
    5, 30, 180, 128, 120, 110, 51, 51, 67, 41, 40, 28, 34, 18, 14, 6, 7, 3, 3, 2, 1, 1, 1, 1, 4, 4, 6, 3, 3, 2, 2, 2, 2, 2, 9, 4, 7, 3, 5,
    2,
  ],
  160,
);
USUAL.set([4, 10, 6, 5, 13, 13, 8, 8, 6, 5, 5, 6, 4, 5, 4, 5], 208);
let guesses = new Uint32Array(0);

export function guess(into: Uint32Array, isText: boolean): void {
  if (guesses.length === 0) {
    guesses = new Uint32Array(2048);
    for (let kind = 0; kind < 4; kind++) {
      const first = 112 * (kind >> 1) + 24 * (kind & 1),
        isImplied = (kind & 1) === 1;
      let sum = 0;
      for (let i = 0; i < 24; i++) sum += USUAL[first + i];
      for (let insert = 0; insert < (isImplied ? 8 : 24); insert++) {
        for (let copy = 0; copy < (isImplied ? 16 : 24); copy++)
          guesses[1024 * (kind >> 1) + commandOf(insert, copy, isImplied)] =
            Math.trunc((USUAL[first + insert] * USUAL[first + 48 + copy]) / (4 * sum)) >>> 0;
      }
      for (let i = 0; i < 48; i++)
        guesses[1024 * (kind >> 1) + DISTANCE_SYMBOLS + i] = (i < 16 ? USUAL[112 * (kind >> 1) + 96 + i] : 35) >> 1;
    }
  }
  into.set(guesses.subarray(isText ? 1280 : 256, isText ? 2048 : 1024), 256);
}

/** Distances are up to `now`, and going to be up to `then`. */
export function tariff(room: Uint8Array, counts: Uint32Array, prices: Frequencies, now: u32, then: u32): void {
  check(room.length >= TARIFF && prices.length >= 1024 && counts.length >= 1024 && EXTRA.length >= 48);
  const small = simd128();
  sums.fill(0);
  let commands = 0;
  for (let at = COMMAND_SYMBOLS; at < DISTANCE_SYMBOLS; at += 8) {
    const low = load(small, counts, at),
      high = load(small, counts, at + 4);
    const copy = 40 + (copyCodeOf(at - COMMAND_SYMBOLS) & 24),
      some = total(small, add(low, high));
    store(sums, copy, add(load(small, sums, copy), low));
    store(sums, copy + 4, add(load(small, sums, copy + 4), high));
    sums[insertCodeOf(at - COMMAND_SYMBOLS)] += some;
    commands += some;
  }
  const whole = logarithms(small, splat32(small, (commands + 2 * 704) >>> 0));
  for (let i = 0; i < 64; i += 4) store(marginal, i, sub(whole, logarithms(small, add(load(small, sums, i), splat32(small, 2 * 29)))));
  priceRuns(room, sums, marginal, EXTRA, 2);
  // What has only just come within reach is going to be used like what is below.
  for (let i = Math.max(2 * (31 - Math.clz32(now + 3)) - 2, 10); i <= 2 * (31 - Math.clz32(then + 3)) + 1 && i < 52; i++)
    prices[DISTANCE_SYMBOLS + 12 + i] = Math.min(prices[DISTANCE_SYMBOLS + 12 + i], prices[DISTANCE_SYMBOLS + 10 + i] + 49);
  for (let i = 4; i < 64; i++)
    store32(room, OF_FAR + 4 * i, rounded(prices[DISTANCE_SYMBOLS + Math.min(12 + i, 63)] + 256 * ((i >> 1) - 1)));
  for (let i = 0; i < 16; i++) store32(room, OF_REPEAT + 4 * i, rounded(prices[DISTANCE_SYMBOLS + i]));
  for (let row = 0; row < MOST_ROWS; row++) {
    const insert = row >> 1,
      isImplied = (row & 1) === 1 && insert < 8;
    const added = marginal[0] - marginal[insert] + ((row & 1) === 1 && !isImplied ? prices[DISTANCE_SYMBOLS] : 0) + 8;
    const put = (part: Int<0, 3>, some: u32x4, extra: u32): void => {
      const price = shl(
        and(max32(add(some, splat32(small, (added + extra + 4096) >>> 0)), splat32(small, 4096)), splat32(small, 0xfff0)),
        TAG_BITS - 4,
      );
      const lengths = shl(add(u32x4(2, 3, 4, 5), splat32(small, 4 * part)), KIND_BITS);
      store(room, ROWS + PER_ROW * row + 16 * part, add(sub(price, splat32(small, 4096 << (TAG_BITS - 4))), lengths));
    };
    const longer = load(small, prices, commandOf(insert, 8, isImplied));
    put(0, load(small, prices, commandOf(insert, 0, isImplied)), 0);
    put(1, load(small, prices, commandOf(insert, 4, isImplied)), 0);
    put(2, pick32(longer, 0, 0, 1, 1), 256);
    put(3, pick32(longer, 2, 2, 2, 2), 512);
  }
  for (let copy = 11, length = NEAR + 1; length <= LONGEST && copy < 24; copy++) {
    const extra = EXTRA[Lengths.Copy + copy];
    length = priceLengths(room, length, 1 << (extra & 7), rounded(marginal[40 + copy] + 256 * extra + marginal[0]));
  }
}
