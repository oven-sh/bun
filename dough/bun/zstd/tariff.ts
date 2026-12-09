"use dough";
"use on demand";
import { check, store32 } from "dough";
import type { Frequencies } from "../lz/packer.ts";
import { KIND_BITS, NEVER, OF_FAR, OF_LENGTH, OF_REPEAT, PER_ROW, priceLengths, priceRuns, rounded, ROWS, TARIFF } from "../lz/tariff.ts";

const RUNS = 256;
const OFFSETS = 320;
const LENGTHS = 384;
const EXTRA_OF_RUNS: Inline<Uint8Array, 32> = new Uint8Array(32);
EXTRA_OF_RUNS.set([1, 1, 1, 1, 2, 2, 3, 3, 4, 6], 16);
const EXTRA_OF_LENGTHS: Inline<Uint8Array, 16> = new Uint8Array([1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 0, 0, 0, 0]);
/** How often the first symbols of the three kinds tend to occur in binary data, and in text */
const USUAL: Inline<Uint8Array, 84> = new Uint8Array(84);
USUAL.set([64, 64, 24, 20, 16, 12, 10, 10, 6, 6, 4, 4, 1, 1, 48, 20, 8, 12, 28, 36, 44, 44, 32, 24, 16, 16, 16, 16]);
USUAL.set([64, 40, 32, 24, 16, 16, 12, 12, 8, 8, 8, 8, 1, 1, 32, 16, 8, 8, 6, 5, 4, 4, 1, 1, 1, 1, 1, 1], 28);
USUAL.set([24, 8, 2, 2, 4, 8, 12, 16, 16, 16, 12, 8, 8, 8, 8, 16, 16, 12, 8, 8, 6, 6, 4, 4, 4, 4, 1, 1], 56);

export function guess(into: Uint32Array, isText: boolean): void {
  into
    .fill(1, RUNS, RUNS + 36)
    .fill(1, OFFSETS, OFFSETS + 32)
    .fill(1, LENGTHS, LENGTHS + 53);
  for (let i = 0; i < 42; i++) into[RUNS + 64 * Math.trunc(i / 14) + (i % 14)] = USUAL[i + (isText ? 42 : 0)];
}

/** Distances are up to `now`, and going to be up to `then`. */
export function tariff(room: Uint8Array, counts: Uint32Array, prices: Frequencies, now: u32, then: u32): void {
  check(room.length >= TARIFF && prices.length >= 1024);
  // What has only just come within reach is going to be used like what is below.
  for (let code = Math.max(31 - Math.clz32(now + 3), 6) - 1; code <= 31 - Math.clz32(then + 3); code++)
    prices[OFFSETS + code] = Math.min(prices[OFFSETS + code], prices[OFFSETS + code - 1] + 49);
  // Or else matches are cut short just because those before were.
  for (let code = 14; code > 0; code--) prices[RUNS + code] = Math.min(prices[RUNS + code], prices[RUNS + code + 1] + 192);
  for (let code = 40; code > 0; code--)
    prices[LENGTHS + code] = Math.min(prices[LENGTHS + code], 4 * prices[LENGTHS + code - 1] + (code <= 8 ? 640 : 512));
  priceRuns(room, counts.subarray(RUNS), prices.subarray(RUNS), EXTRA_OF_RUNS, 0);
  const added = prices[RUNS] + 30;
  for (let code = 0; code < 32; code++) {
    const price = rounded(prices[OFFSETS + code] + 256 * code + added);
    store32(room, OF_FAR + 8 * code, price);
    store32(room, OF_FAR + 8 * code + 4, price);
    if (code < 2) store32(room, OF_REPEAT + 4 * code, price);
    if (code === 1) store32(room, OF_REPEAT + 8, price);
  }
  store32(room, OF_LENGTH + 8, NEVER);
  for (let code = 0; code < 32; code++)
    store32(room, OF_LENGTH + 4 * code + 12, (rounded(prices[LENGTHS + code]) | ((code + 3) << KIND_BITS)) >>> 0);
  for (let code = 0, length = 35; code < 12; code++)
    length = priceLengths(
      room,
      length,
      1 << (EXTRA_OF_LENGTHS[code] & 7),
      rounded(prices[LENGTHS + 32 + code] + 256 * EXTRA_OF_LENGTHS[code]),
    );
  room.copyWithin(ROWS, OF_LENGTH + 8, OF_LENGTH + 8 + PER_ROW);
}
