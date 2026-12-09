"use dough";
// What the ways through the input are weighed by
import { add, as32, check, load, requires, shl, simd128, splat32, store, store16, store32, u32x4 } from "dough";
import { EACH, LADDER } from "./ladder.ts";
import { logarithms } from "./lengths.ts";

/** Prices are in 16ths of a bit, above the length of a match and where its distance is from. */
export const TAG_BITS = 12;
export const KIND_BITS = 4;
export const NEVER = 1 << 30;
/** A row has the prices for the lengths from 2 to this. */
export const NEAR = 17;
export const PER_ROW = 64;
export const MOST_ROWS = 28;
/** Longer runs of literals count as one of so many. */
export const MOST_RUN = 63;
export const OF_LITERAL = LADDER;
/** By how many literals there are in a row: what one more adds, and how much more they may have taken than a new run, which has yet to pay for getting long */
export const OF_RUN = OF_LITERAL + EACH;
/** The same: where the row is. The next one is for the last distance, and includes that. */
export const ROW_OF = OF_RUN + 16384 + 576;
export const ROWS = ROW_OF + 16384 + 576;
export const OF_LENGTH = ROWS + 65536 + 2 * PER_ROW;
/** For each class of distances, by twice the highest bit of the distance plus 3, plus the next bit */
export const OF_FAR = OF_LENGTH + 4 * 320;
export const OF_REPEAT = OF_FAR + 1024;
export const TARIFF = OF_REPEAT + 64;
const atLeast: Inline<Uint32Array, 40> = new Uint32Array(40);

export function rounded(price: int): u32 {
  "use inline";
  return (((price + 8) >> 4) << TAG_BITS) >>> 0;
}

/** From how often the first 36 codes for numbers of literals occur, what they take, and how many extra bits they have */
export function priceRuns(room: Uint8Array, counts: Uint32Array, prices: Uint32Array, extra: Uint8Array, rowsPerCode: Int<0, 2>): void {
  check(room.length >= TARIFF && counts.length >= 36 && prices.length >= 36 && extra.length >= 25);
  const small = simd128();
  atLeast[36] = 0;
  for (let code = 35; code >= 0; code--) atLeast[code] = (atLeast[code + 1] + counts[code] + 2) >>> 0;
  for (let code = 0; code < 28; code += 4) store(atLeast, code, logarithms(small, load(small, atLeast, code)));
  let before = rounded(prices[0]);
  store16(room, ROW_OF, 0);
  for (let code = 1, run = 1; run <= MOST_RUN && code < 25; code++) {
    const all = prices[code] + 256 * extra[code];
    const leeway = rounded((all + atLeast[code] - prices[1] - atLeast[1]) >> 1);
    for (const end = run + (1 << (extra[code] & 7)); run < end && run <= MOST_RUN; run++) {
      store32(room, OF_RUN + 8 * run - 8, (rounded(all) - before) >>> 0);
      store32(room, OF_RUN + 8 * run - 4, leeway);
      store16(room, ROW_OF + 8 * run, PER_ROW * rowsPerCode * code);
      before = rounded(all);
    }
  }
}

/** The same for so many from `first` on. It says where they end. */
export function priceLengths(room: Uint8Array, first: Int<0, 300>, count: Int<1, 128>, price: u32): Int<0, 300> {
  requires(room.length >= TARIFF);
  const small = simd128();
  const end = Math.min(first + count, 300);
  for (let length = first; length < end; length += 4)
    store(room, OF_LENGTH + 4 * length, add(shl(add(u32x4(0, 1, 2, 3), splat32(small, length)), KIND_BITS), splat32(small, price)));
  return end;
}

/** What does not change */
export function priceLongRuns(room: Uint8Array): void {
  check(room.length >= TARIFF);
  for (let run = MOST_RUN; run < 2048; run++) {
    store32(room, OF_RUN + 8 * run + 4, rounded(1024));
    store16(room, ROW_OF + 8 * run, PER_ROW * (MOST_ROWS - 2));
  }
}

/** The other classes of distances, once there is the first */
export function priceClasses(room: Uint8Array): void {
  requires(room.length >= TARIFF);
  const small = simd128();
  for (let i = 0; i < 512; i += 16) store(room, OF_FAR + 256 + i, add(as32(load(small, room, OF_FAR + i)), splat32(small, 1)));
}
