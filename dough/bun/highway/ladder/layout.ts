"use dough";
// The search for matches of the higher levels of zstd. From src/jsc/bindings/highway_zstd_ladder.cpp
import { add, at128, load, permute32, requires, store, store32, store64, u64, widenLow8, widenTwice, wrapU64 } from "dough";
import { onesOfEight } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { Rungs } from "./rungs.ts";

export const CHUNK = 2048;
export const BEHIND = 320;
export const AHEAD = 320;
export const SPAN = BEHIND + CHUNK + AHEAD;
export const NEVER = 1 << 30;
export const DEAREST = (NEVER >> 2) * 3;
export const NEAR = 18;
export const LONGEST = 255;
/** Of the exponents of floats */
export const BIAS = 127;
export const FAR = (1 << 24) - (1 << 12);
export const BACK = 8;
/** A third of the span */
export const PATH = 896;
export const GUARD = 16;
export const COVERED_MIN = 256;

export const enum Parser {
  Brief,
  Linked,
  LinkedWithRepeats,
  LinkedExactly,
  OptimalOfOne,
  OptimalOfTwo,
  OptimalOfThree,
}

// For the optimal parsers
/** By length, from -1 for those above `NEAR` on */
export const NEAR_PRICES = 0;
export const LITERAL_PRICES = NEAR_PRICES + 64 * (NEAR + 2);
export const ONE_MORE_LITERAL = LITERAL_PRICES + 1024;
export const MATCH_PRICES = ONE_MORE_LITERAL + 256;
export const OFFSET_PRICES = MATCH_PRICES + 4 * 272;
/** How much more a run of literals may have cost than a new one, which has yet to pay for getting long */
export const LEEWAY = OFFSET_PRICES + 3 * 128 + 4;
/** The number of literals since the last match, the recent distances, 0, and the distances of matches that can start here, negated */
export const NODES = 4416;
/** By class of distances */
export const PAINTED = NODES + 32 * SPAN;
/** Likewise: the code of the offset, the length, and where its row of prices is */
export const OFFERS = PAINTED + 12 * SPAN;
/** What tells if long matches have to be looked at */
export const ALARMS = OFFERS + 12 * SPAN;
export const LONGEST_AT = ALARMS + 4 * SPAN;
export const ARRIVALS = LONGEST_AT + 4 * SPAN;
export const SHORTEST = ARRIVALS + 4 * SPAN;
export const FAR_ONES = SHORTEST + 4 * SPAN;
/** The positions that have got to a rung, and what the one below has found */
export const CLIMBERS = FAR_ONES + 4 * 4096;
export const BELOW = CLIMBERS + 4 * SPAN;
export const SEEDS = BELOW + 4 * SPAN;
export const SEED_DISTANCES = SEEDS + 4 * SPAN;
export const WAY_STARTS = SEED_DISTANCES + 4 * SPAN;
export const WAY_ENDS = WAY_STARTS + 4 * PATH;
export const WAY_DISTANCES = WAY_ENDS + 4 * PATH;

// For the others, in the same place
export const FOUND_DISTANCES = 0;
export const DISTANCES = FOUND_DISTANCES + 4 * SPAN;
export const FOUND_SAME = DISTANCES + 4 * SPAN;
export const SAME = FOUND_SAME + 4 * SPAN;
export const FOUND_STARTS = SAME + 4 * SPAN;
export const FOUND_ENDS = FOUND_STARTS + 2 * SPAN;
export const STARTS = FOUND_ENDS + 2 * SPAN + 2 * GUARD;
export const ENDS = STARTS + 2 * SPAN;
export const REPEAT_STARTS = ENDS + 2 * SPAN;
export const REPEAT_ENDS = REPEAT_STARTS + 2 * SPAN;
export const OWN = REPEAT_ENDS + 2 * SPAN;
export const INSIDE = OWN + 4 * SPAN + 8;
export const BEFORE = INSIDE + 4 * SPAN + 8;
export const REPEAT_PRICE = BEFORE + 4 * SPAN;
export const REST = REPEAT_PRICE + 4 * SPAN;
export const LAST = REST + 4 * SPAN;
export const REPEAT_LAST = LAST + 2 * SPAN;
export const NEXT = REPEAT_LAST + 2 * SPAN;
export const PATH_STARTS = NEXT + 2 * SPAN;
export const PATH_ENDS = PATH_STARTS + 8 * SPAN + 32;
export const PATH_DISTANCES = PATH_STARTS + 16 * SPAN;
export const CUTS = PATH_DISTANCES + 8 * SPAN + 32;
export const ROUGH_MATCH_LEN = CUTS + 4 * SPAN;
export const ROUGH_OFFSET = ROUGH_MATCH_LEN + 32;
export const ROUGH_LITERALS = ROUGH_OFFSET + 32;

// For all
export const FIRST = WAY_DISTANCES + 4 * PATH;
export const ATTACHED = FIRST + 4 * SPAN;
export const SLOTS = ATTACHED + 4 * SPAN;
/** Each is compared to the one before. */
export const ENTRIES = SLOTS + 4 * SPAN + 32;
export const TAGS = ENTRIES + 4 * SPAN;
export const PICKED = TAGS + 2 * SPAN;
export const RANKS = PICKED + 2 * SPAN;
export const LEVELS = RANKS + SPAN;
export const VALID = LEVELS + SPAN;
export const ATTACHED_VALID = VALID + (SPAN >> 3);
export const ALL_SLOTS = ATTACHED_VALID + (SPAN >> 3);
export const ALL_ENTRIES = ALL_SLOTS + 4 * SPAN;
export const PADDED = ALL_ENTRIES + 4 * SPAN;
export const LOCAL = PADDED + 128;
/** How often symbols are expected, and how many bits they take */
export const COUNTS = LOCAL + 256;
export const BITS = COUNTS + 1536;
export const LITERALS = 0;
export const LITERAL_LENS = LITERALS + 4 * 256;
export const MATCH_LENS = LITERAL_LENS + 4 * 40;
export const OFFSETS = MATCH_LENS + 4 * 56;
export const SET_BITS = BITS + 1536;
export const TO_FRONT = SET_BITS + 2048 + 16;
export const AFTER = TO_FRONT + 256;
export const LITERAL_CODES = AFTER + 256;
export const MATCH_CODES = LITERAL_CODES + 64;
/** A copy of the span */
export const TEXT = MATCH_CODES + 256;
/** No number of 16 bits leads out of it. */
export const WORK = TEXT + SPAN + (4 << 16);

type Bytes = Lasting<Uint8Array>;
export const NOTHING: Bytes = new Uint8Array(0);
export type Position = Int<0, 1099511627775>;
export type Origin = Int<-320, 1099511627775>;
/** From the origin on */
export type Place = Int<0, 4095>;
export const PLACE = 4095;
const NOWHERE = -BEHIND - 1;
export type List = Int<16, 350000>;

export const LITERAL_BITS: Inline<Uint8Array, 36> = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
]);
export const MATCH_BITS: Inline<Uint8Array, 53> = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9,
  10, 11, 12, 13, 14, 15, 16,
]);
const LANES_AFTER = [4, 5, 1, 2, 4, 6, 1, 2, 4, 7, 1, 2, 4, 4, 4, 4, 4, 1, 2, 3, 4, 2, 1, 3, 4, 3, 1, 2, 4, 4, 4, 4];

function listCodes(w: Uint8Array, to: int, count: int, bits: Uint8Array): void {
  for (let len = 0, code = 0, end = 1; len < count; len++) {
    if (len === end) end += 1 << bits[++code];
    w[to + len] = code;
  }
}

/** What is asked for, where it goes, and what a search of up to `CHUNK` positions has in common */
export class Job {
  readonly w: Bytes = new Uint8Array(WORK);
  prefix: Bytes = NOTHING;
  start: Position = 0;
  older: Bytes = NOTHING;
  ladder = new Rungs();
  attached: Rungs | null = null;
  readonly borrowed = new Rungs();
  hints: Lasting<u32[]> = [];
  found: Lasting<u32[]> = [];
  readonly discarded: Lasting<u32[]> = new Array<u32>(SPAN).fill(0);
  firstFound: u32 = 0;
  foundEnd: u32 = 0;
  recent: u32 = 0;
  second: u32 = 0;
  third: u32 = 0;
  maxDistance: Int<8, 2147483647> = 8;
  niceLen: Int<19, 247> = 19;
  caution: Int<3, 128> = 3;
  patience: u32 = 0;
  parser = Parser.Brief;
  anchor: Position = 0;

  origin: Origin = 0;
  /** No match starts before. */
  floor: Position = 0;
  farCount: Place = 0;
  best: u32 = 0;
  /** Above which distances the second and the third class start */
  secondClass: i32 = 0;
  thirdClass: i32 = 0;
  cheapestLiteral: u32 = 0;

  literal: Int<0, 160> = 0;
  firstLiteral: i32 = 0;
  mostlyRepeats = false;
  isExact = false;

  constructor() {
    const w = this.w;
    for (let bits = 0; bits < 256; bits++) {
      let all = 0n;
      for (let bit = 7; bit >= 0; bit--) if (((bits >> bit) & 1) !== 0) all = wrapU64(all << 8n) | u64(bit);
      store64(w, SET_BITS + 8 * bits, all);
      const mask = (bits >> 4) | 8,
        lane = (bits >> 2) & 3;
      const found = 31 - Math.clz32(mask & -mask);
      w[TO_FRONT + bits] = 4 * (lane === 0 ? found : lane <= found ? lane - 1 : lane) + (bits & 3);
    }
    for (let i = 0; i < 32; i++) store32(w, AFTER + 32 * (i >> 2) + 4 * (i & 3), LANES_AFTER[i] >>> 0);
    listCodes(w, LITERAL_CODES, 64, LITERAL_BITS);
    listCodes(w, MATCH_CODES, 129, MATCH_BITS);
  }

  get end(): usize {
    return this.prefix.length;
  }

  private copiedFrom: int = NOWHERE;

  lookAt(prefix: Bytes): void {
    this.prefix = prefix;
    this.copiedFrom = NOWHERE;
  }

  copySpan(origin: Origin): void {
    if (this.copiedFrom === origin) return;
    const from = Math.max(origin, 0);
    this.w.set(this.prefix.subarray(from, origin + SPAN), TEXT + from - origin);
    this.copiedFrom = origin;
  }
}

/** Adds the numbers of the bits that are set to `first`. How many bytes that takes */
export function appendSetBits(d: D, w: Uint8Array, to: int, bits: u8, first: u16x8): Int<0, 30> {
  "use inline";
  requires(w.length >= WORK && to >= 0 && to + 16 <= WORK);
  store(w, to, add(widenLow8(load(at128(d), w, SET_BITS + 8 * bits)), first));
  return 2 * onesOfEight(bits);
}

/** Of two vectors, stores the lanes for which a bit is set. How many */
export function append(d: D, w: Uint8Array, bits: u8, toA: int, a: u32x8, toB: int, b: u32x8): Int<0, 15> {
  "use inline";
  requires(w.length >= WORK && toA >= 0 && toA + 32 <= WORK && toB >= 0 && toB + 32 <= WORK);
  const lanes = widenTwice(d, load(at128(d), w, SET_BITS + 8 * bits));
  store(w, toA, permute32(d, a, lanes));
  store(w, toB, permute32(d, b, lanes));
  return onesOfEight(bits);
}
