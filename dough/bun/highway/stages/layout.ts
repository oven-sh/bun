"use dough";
"use on demand";
// The search for matches of the lower levels of zstd. From src/jsc/bindings/highway_zstd_stages.cpp
import { at128, load, permute32, requires, store, store64, u64, widenTwice, wrapU64 } from "dough";
import { around } from "../../lz/staging.ts";
import type { D } from "../lanes.ts";

export const INDEX_BITS = 24;
export const MATCH_MIN = 4;
export const UNKNOWN = 0xffffffff;
export const MULTIPLIER = 0xcf1bbcdcb7a56463n;
export const FIRST_SYMBOLS = (64 << 8) | (128 << 16);
export const CHUNK = 4096;
/** How far positions start before their chunk */
export const MARGIN = 32;
export const END_MAX = 0xf000;
/** How far before their position the two rounds compare, and a third of how far from it on */
export const BACK_LONG = 16;
export const BACK_SHORT = 8;

export const ROOM = CHUNK + 5 * MARGIN;
const FEWER = (ROOM >> 2) + 72;
export const SET_BITS = 0;
export const COUNTS = SET_BITS + 2048 + 32;
export const MORE = COUNTS + 1024;
export const SEEN = MORE + 768;
export const LOCAL = SEEN + 160;
/** With an entry of four bytes for each position or match */
export const POSITIONS = LOCAL + 448;
export const DISTANCES = POSITIONS + 4 * ROOM;
export const OFFSETS = DISTANCES + 4 * ROOM;
/** The start in the low half, and the end in the high one */
export const SPANS = OFFSETS + 4 * ROOM;
export const CHOSEN_SPANS = SPANS + 4 * ROOM;
export const CHOSEN_OFFSETS = CHOSEN_SPANS + 4 * FEWER;
export const SYMBOLS = CHOSEN_OFFSETS + 4 * FEWER;
export const RANKS = SYMBOLS + 4 * FEWER;
/** A bit for each position, which tells whether it is listed, and how many are before those of a word */
export const MASKS = RANKS + ROOM;
export const LISTED = OFFSETS;
export const LENS = POSITIONS;
export const VALUES = DISTANCES;
/** No index of 16 bits leads out of it. */
export const WORK = MASKS + 65536 + 256;

/** Where the origin is in what is near, out of which no position leads */
export const ORIGIN = 16;
export const NEAR = ORIGIN + 65536 + 128;

type Bytes = Lasting<Uint8Array>;
export type Position = Int<0, 1099511627775>;
export type Count = Int<0, 8191>;
/** Four times the number of an entry */
export type Entry = Int<0, 32767>;
export const ENTRY = 32767;
/** An entry or a little more, in a type that is not cut to 16 bits */
export type Far = Int<0, 65600>;
export type List = Int<16, 90000>;
export const NOTHING: Bytes = new Uint8Array(0);

export class Effort {
  isSingle = false;
  isHasty = false;
  isNarrow = false;
  shortLen: Int<4, 8> = 4;
  cut: u8 = 0;
  wideBelow: u8 = 0;
  narrowFrom: u16 = 0;
  allFrom: u16 = 0;
  secondFrom: u16 = 0;
  repeatsFrom: u16 = 0;
  recordsFrom: u16 = 0;
}

/** What is asked for, where it goes, and the chunk. Positions in lists count from the origin on. */
export class Stages {
  readonly w: Bytes = new Uint8Array(WORK);
  bytes: Bytes = NOTHING;
  long: Lasting<u32[]> = [];
  short: Lasting<u32[]> = [];
  firstIndex: u32 = 0;
  maxDistance: Int<0, 8388608> = 0;

  sequences: Lasting<u32[]> = [];
  sequenceCount: u32 = 0;
  /** Where the first of them goes */
  firstSequence: u32 = 0;
  literals: Bytes = NOTHING;
  literalsEnd: u32 = 0;
  anchor: Position = 0;
  recent: u32 = 0;
  second: u32 = 0;
  third: u32 = 0;

  near: Bytes = NOTHING;
  /** How many bytes are before the origin, and from it on */
  base: Position = 0;
  limit: Position = 0;
  /** 8 bytes follow the end. */
  start: Int<0, 32> = 0;
  end: Int<0, 40000> = 0;
  /** Of the origin */
  index: u32 = 0;

  private padded: Bytes = NOTHING;
  private readonly copy: Bytes = new Uint8Array(2 * NEAR);
  private copiedFrom: Position = 0;
  private copiedTo: Position = 0;

  constructor() {
    for (let bits = 0; bits < 256; bits++) {
      let all = 0n;
      for (let bit = 7; bit >= 0; bit--) if (((bits >> bit) & 1) !== 0) all = wrapU64(all << 8n) | u64(bit);
      store64(this.w, SET_BITS + 8 * bits, all);
    }
  }

  lookAt(bytes: Bytes): void {
    this.bytes = bytes;
    this.padded = around(bytes, ORIGIN);
    this.near = NOTHING;
    this.copiedFrom = this.copiedTo = 0;
  }

  aim(from: Position, len: u16): void {
    const bytes = this.bytes,
      base = Math.max(from - MARGIN, 0);
    this.base = base;
    this.limit = bytes.length - base;
    this.index = (this.firstIndex + base) >>> 0;
    this.start = from - base;
    this.end = Math.min(this.limit - 8, this.start + len);
    if (base >= ORIGIN && this.limit + ORIGIN >= NEAR) {
      this.near = bytes.subarray(base - ORIGIN);
      return;
    }
    if (base + NEAR <= this.padded.length) {
      this.near = this.padded.subarray(base);
      return;
    }
    const needed = Math.min(bytes.length, base + this.end + 256);
    if (base < this.copiedFrom || needed > this.copiedTo) {
      this.copiedFrom = base;
      this.copiedTo = this.limit < NEAR ? bytes.length : needed;
      this.copy.set(bytes.subarray(base, this.copiedTo), ORIGIN);
    }
    this.near = this.copy.subarray(base - this.copiedFrom);
  }

  /** Whether what gets compared around positions may be outside of the input */
  get isAtEdge(): boolean {
    return this.base === 0 || this.end + 80 > this.limit;
  }

  get longest(): u16 {
    return Math.min(this.limit, END_MAX);
  }
}

export function setBits(d: D, w: Uint8Array, mask: u8): u32x8 {
  "use inline";
  requires(w.length >= WORK);
  return widenTwice(d, load(at128(d), w, SET_BITS + 8 * mask));
}

/** Eight lanes, in the order of `kept` */
export function put(d: D, w: Uint8Array, at: int, kept: u32x8, all: u32x8): void {
  "use inline";
  requires(at >= 0 && at + 32 <= w.length);
  store(w, at, permute32(d, all, kept));
}
