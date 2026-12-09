"use dough";
// The parser for qualities 10 and 11 of brotli. From src/brotli/encoder/optimal and words.rs, whose loops are too slow as translated
import { lastingOf, store32, storeLatin1 } from "dough";
import { WORDS as DICTIONARY } from "../../brotli/dictionary.ts";
import TABLES from "../../encoders/text/optimal-words.txt" with { type: "text" };

export const BATCH = 64;
export const SPOTS = 4096;
export const MAX_STEPS = 2048;
export const STEP = MAX_STEPS - 1;
export const FREE_BITS = 11;
export const BIT = 1 << 15;
export const CODES = 24;
export const ROWS = 32;
export const RUN_COUNT = 64;
export const TABULATED = 120;
export const LONG = 320;
export const SPAN = 32;
export const MATCH_RING = 1024;

/** The last distances after it, the length and the cost of the run before it, where the copy starts, and the word */
export const STEPS = 0;
export const COSTS = STEPS + 32 * MAX_STEPS;
export const MATCHES = COSTS + 4 * (SPOTS + 16);
export const TRIED = MATCHES + 32 * BATCH;
export const LITERAL_COSTS = TRIED + 32;
export const SUMMARIES = LITERAL_COSTS + 4 * BATCH;
/** The length and the cost */
export const BEST = SUMMARIES + 4 * BATCH;
export const ALIKE = BEST + 8 * BATCH;
export const PREFIXES = ALIKE + 16 * BATCH;
export const BY_LENGTH = PREFIXES + BATCH;
export const AFTER_COPY = BY_LENGTH + 512 * ROWS;
export const DISTANCES = AFTER_COPY + 512;
export const RUNS = DISTANCES + 2048;
export const LONGER_RUNS = RUNS + 4 * RUN_COUNT;
export const BY_CODE = LONGER_RUNS + 4 * RUN_COUNT;
export const LITERALS = BY_CODE + 4 * CODES * ROWS;
export const LITERAL_COUNTS = LITERALS + 2 * SPOTS;
export const LITERAL_TOTALS = LITERAL_COUNTS + 32768;
export const PRIORS = LITERAL_TOTALS + 256;
export const LOG2_TOTALS = PRIORS + 512;
export const ANY_LITERALS = LOG2_TOTALS + 256;
export const COMMAND_COUNTS = ANY_LITERALS + 512;
export const DISTANCE_COUNTS = COMMAND_COUNTS + 4 * 704;
export const DISTANCE_TOTALS = DISTANCE_COUNTS + 2048;
export const MARGINS = DISTANCE_TOTALS + 32;
export const USED = MARGINS + 1024;
/** The current ones of the three */
export const PARTS = USED + 512;
export const LAST = PARTS + 1024;
/** The last distances of the commands so far */
export const COMMITTED = LAST + 16;
export const LOCAL = COMMITTED + 16;

const CONSTANTS = LOCAL + 4096;
export const BARRED = CONSTANTS;
export const INSERT_CODES = BARRED + 192;
export const COPY_CODES = INSERT_CODES + 160;
export const INSERT_EXTRA = COPY_CODES + 160;
export const BASES = INSERT_EXTRA + 32;
export const DELTAS = BASES + 16;
export const CELLS = DELTAS + 16;
/** For each row, the cells of the three groups of copy codes */
export const CELLS_OF_ROWS = CELLS + 352;
export const GUESSES = CELLS_OF_ROWS + 96;
export const ALL_PARTS = GUESSES + 2048;
export const WORK = ALL_PARTS + 3072;

export const INSERTS = 128;
export const KINDS = INSERTS + 4 * CODES;
export const MADE_UP = KINDS + 2;

export const STARTS = 0;
export const RANKS = STARTS + 16384;
export const BOUNDS = RANKS + 4096;
export const PACKED = BOUNDS + 32800;
export const TAGS = PACKED + 65536;
export const TRANSFORMS = TAGS + 65568;
export const ALLOWED = TRANSFORMS + 2048;
export const POSSIBLE = ALLOWED + 256;
/** The text in the high bits, and the length */
export const SUFFIXES = POSSIBLE + 4096;
export const CHANGES = SUFFIXES + 1024;
/** And after them the transform to `ing ` */
export const OMIT_LAST = CHANGES + 128;
export const SIZE_BITS = OMIT_LAST + 32;
export const OFFSETS = SIZE_BITS + 32;
export const SPELLINGS = OFFSETS + 128;
/** No word that is packed in 16 bits leads out of it. */
export const WORDS = SPELLINGS + 131072 + 65536 + 32;

type Bytes = Lasting<Uint8Array>;
let constants: Bytes = new Uint8Array(0);
let words: Bytes = new Uint8Array(0);

export function hasOptimalTables(): boolean {
  return words.length !== 0;
}

/** `small` has all from the insert codes to the cells of the rows. */
export function setOptimalConstants(barred: Lasting<i32[]>, small: Bytes, guesses: Lasting<u32[]>, parts: Lasting<u32[]>): void {
  const w = new Uint8Array(WORK);
  for (let i = 0; i < barred.length; i++) store32(w, BARRED + 4 * i, barred[i] >>> 0);
  w.set(small, INSERT_CODES);
  for (let i = 0; i < guesses.length; i++) store32(w, GUESSES + 4 * i, guesses[i]);
  for (let i = 0; i < parts.length; i++) store32(w, ALL_PARTS + 1024 + 4 * i, parts[i]);
  constants = w.slice(CONSTANTS);
  words = new Uint8Array(WORDS);
  storeLatin1(words, 0, TABLES);
  storeLatin1(words, SPELLINGS, DICTIONARY);
}

export type Position = Int<0, 1099511627775>;
export type Offset = u16;

/** From the start of a stretch of the input to each offset */
export class Paths {
  readonly w: Bytes = new Uint8Array(WORK);
  readonly words: Bytes = words;
  readonly starts: Lasting<i64[]> = lastingOf<i64>(4 * MATCH_RING, 0n);

  mask: u32 = 0;
  blockStart: Position = 0;
  end: Position = 0;
  maxBackward: u32 = 0;
  streamOffset: Position = 0;
  dictionarySize: u32 = 0;
  maxDistance: Position = 0;
  isLast = false;
  hasDictionary = false;
  margin: i32 = 0;
  enough: i32 = 0;
  patience: u32 = 0;

  batchCost: u32 = 0;
  stepCount: u16 = 0;
  /** The position of offset zero */
  base: Int<-128, 1099511627775> = 0;
  origin: u8 = 0;
  far: Offset = 0;
  furthest: Offset = 0;
  longEnd: u32 = 0;
  longCost: i32 = 0;
  searched: Position = 0;
  readonly longEnds: Inline<Lasting<Position[]>, 4> = [0, 0, 0, 0];
  extraMargin: i32 = 0;
  /** Where the path is, and the literals before that */
  offset: u32 = 0;
  cost: i32 = 0;
  length: u32 = 0;

  interest: f32 = 0;
  newLiterals: Position = 0;
  newCommands: Position = 0;
  literalsDue: u16 = 0;
  commandsDue: u16 = 0;
  literalBias: i32 = 0;

  constructor() {
    this.w.set(constants, CONSTANTS);
  }

  maxCopyDistance(position: Position): Position {
    "use inline";
    return Math.min(position + this.streamOffset, this.maxBackward) + this.dictionarySize;
  }
}
