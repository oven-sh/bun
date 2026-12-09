"use dough";
"use on demand";
// The kernels of the deflate encoder: src/jsc/bindings/highway_deflate.cpp. Where its arrays are.
import { store16 } from "dough";

export const MAX_BATCH = 8192;
export const MAX_OVERRUN = 288;
export const MAX_MATCH = 258;
export const MAX_DISTANCE = 32768;
/** Positions within a batch count from so far in front of the first that is hashed. */
export const ORIGIN = 64;
export const CURSORS = 5;
export const MAX_STEPS = 2048;
export const STEP_STRIDE = MAX_STEPS + 40;
const MAX_FOUND = MAX_BATCH / 4 + 128;
export const INDEX_BITS = 13;
export const MAX_MATCHES = 8191;
export const TAG_MASK = 0xffff8000;
export const ODD = 0x1e35a7bd;
/** A position, and below it what it is compared with plus `MAX_DISTANCE` */
export const NO_CANDIDATE = (40 << 16) | (40 + MAX_DISTANCE);

/** Where position 0 is in the part of the input that the kernels get, and how long that is */
export const BASE = MAX_DISTANCE + 32;
export const NEAR = BASE + 65536 + 96;
export type Distance = Int<0, 32768>;
export type Position = Int<0, 16383>;
export type Match = Int<0, 8191>;
export type Step = Int<0, 16383>;
export type Place = Int<0, 0x7fffffff>;

/** The two halves and the end of the block */
export const FIXED = 0;
export const CODES = FIXED + 4160;
export const SET_BITS = CODES + 4160;
export const PACKINGS = SET_BITS + 2048;
export const NO_LITERAL = PACKINGS + 4096;
export const TOO_LONG = NO_LITERAL + 64;
/** For each symbol, and for those from 256 on */
export const FIXED_BITS = TOO_LONG + 64;
export const EXTRA_BITS = FIXED_BITS + 640;
/** Within a code */
export const SYMBOLS = 32;
export const LENS = SYMBOLS + 608;
export const UNUSED_BEFORE = LENS + 608;
export const WORDS = UNUSED_BEFORE + 608;
export const COUNTS = WORDS + 1216;
export const USED = COUNTS + 32;
const CODE = 3136;
export const LITLEN = EXTRA_BITS + 128;
export const OFFSET = LITLEN + CODE;
export const PRECODE = OFFSET + CODE;
export const TRIAL = PRECODE + CODE;
export const HEADER = TRIAL + CODE;
/** Frequencies */
export const GIVEN = HEADER + 896;
export const NONE = GIVEN + 640;
export const LATEST = NONE + 640;
export const BOTH = LATEST + 640;
/** Prices */
export const GUESSED = BOTH + 640;
export const PRICES = GUESSED + 640;
export const BEFORE = PRICES + 640;
/** No index of 16 bits leads out of a table with so much room. */
export const ROOMY = 65536;
export type Early = Int<0, 49152>;
export const DISTANCE_COSTS = BEFORE + 640;
export const SHORT_COSTS = DISTANCE_COSTS + 16;
export const LONG_COSTS = SHORT_COSTS + 16;
/** What the C++ has on the stack */
export const LOCAL = DISTANCE_COSTS + 64;

export const CANDIDATES = LOCAL + 20480;
export const BEFORE_STARTS = CANDIDATES;
export const STARTS = BEFORE_STARTS + 64;
export const ENDS = STARTS + 2 * (MAX_BATCH + 96);
const SHARED = CANDIDATES + 4 * (ORIGIN + MAX_BATCH + 128);

const STEPS = CURSORS * STEP_STRIDE + 24;
export const STEP_CANDIDATES = SHARED;
export const STEP_STARTS = STEP_CANDIDATES + 4 * STEPS;
export const STEP_EQUAL = STEP_STARTS + 2 * STEPS;
export const FOLDED = SHARED;
export const POSITIONS = SHARED;
export const EARLIER = POSITIONS + 2 * MAX_FOUND;
export const FOUND_STARTS = EARLIER + 2 * MAX_FOUND;
export const FOUND_ENDS = FOUND_STARTS + 2 * MAX_FOUND + 64;
export const PLACES = FOUND_ENDS + 2 * MAX_FOUND + 64;
export const LITERAL_ENDS = PLACES + 2 * MAX_FOUND;
export const SLOTS = LITERAL_ENDS + 2 * MAX_FOUND;
export const ENTRIES = SLOTS + 8 * MAX_FOUND;
export type Found = Int<0, 4095>;

/** Half of the token, without the length */
export const DISTANCES = SHARED + 8 * STEPS;
export const NEXT = DISTANCES + 4 * (MAX_BATCH + 64);
export const UNFINISHED = NEXT;
export const TOKENS = NEXT + 2 * (MAX_BATCH + 64);
export const LONGER = TOKENS + 4 * (MAX_BATCH / 2 + 256);
export type Token = Int<0, 16383>;
/** An index of 16 bits cannot lead out of it. */
export const WORK = LONGER + 4 * 65536 + 64;

export const enum Finder {
  Nothing,
  Runs,
  Tables,
  Samples,
  Gaps,
  Everything,
}

export class Table {
  entries: Lasting<u32[]> = [];
  mask: u16 = 0;
  gramLen: Int<3, 24> = 3;
}

export class Batch {
  /** What is added to a position within the batch */
  zero: Place = 0;
  /** These are within the batch. */
  from: Position = 0;
  hashed: Position = 0;
  to: Position = 0;
  end: Position = 0;
  history: Place = 0;
  window: u16 = 0;
  /** Of the first position that is hashed */
  stamp: u32 = 0;
  readonly tables: Table[] = [new Table(), new Table(), new Table(), new Table(), new Table(), new Table(), new Table()];
  tableCount: Int<0, 7> = 0;
  isKnown = false;
  pricePerByte: u16 = 0;
  passes: u8 = 0;
  /** A ring with the distance to the candidate of each stamped position */
  links: Lasting<u16[]> = [];
  linkMask: u16 = 0;
  linked: Place = 0;
  depth: u8 = 0;
  endsInput = false;
  expectsFewMatches = false;
  didLinksPay = false;
  wereTokensFew = false;
  isHasty = false;
  isDense = false;

  tokens: Token = 0;
  position: Position = 0;
  candidates: u32 = 0;
  runDistance: u32 = 0;
  isLinked = false;
  doLinksPay = false;
}

export function newWork(): Lasting<Uint8Array> {
  const w = new Uint8Array(WORK);
  for (let byte = 0; byte < 256; byte++) {
    for (let bit = 0, count = 0; bit < 8; bit++) if ((byte >> bit) & 1) w[SET_BITS + 8 * byte + count++] = bit;
    for (let i = 0; i < 8; i++) store16(w, PACKINGS + 16 * byte + 2 * i, w[SET_BITS + 8 * byte + i] * 0x202 + 0x100);
  }
  store16(w, NO_LITERAL + 32, 511);
  w.fill(255, TOO_LONG + 32, TOO_LONG + 64);
  for (let i = 0; i < 320; i++) w[FIXED_BITS + 2 * i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : i < 288 ? 8 : 5;
  for (let i = 0; i < 20; i++) w[EXTRA_BITS + 2 * (9 + i)] = 1 + (i >> 2);
  for (let i = 0; i < 28; i++) w[EXTRA_BITS + 2 * (36 + i)] = 1 + (i >> 1);
  return w;
}
