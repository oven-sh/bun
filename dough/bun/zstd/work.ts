"use dough";
// Where what a decoder needs for a block is, in bytes. All decoders of a thread take turns with it.

/** For each kind, the predefined table and then another */
export const TABLES = 0;
export const PER_KIND = 4736;
export const OWN = 576;
/** Two records, which take turns */
export const SUMS = 3 * PER_KIND;
export const BITS = SUMS + 64;
export const LITERAL_LENGTHS = BITS + 64;
export const MATCH_LENGTHS = LITERAL_LENGTHS + 32;
export const OFFSETS = MATCH_LENGTHS + 32;
/** From the start of the group: in the literals, and above that in the output. A zero is in front. */
export const ENDS = OFFSETS + 64;
export const STARTS = ENDS + 32;
/** Where matches copy from, or more than can be if it takes a closer look */
export const SOURCES = STARTS + 32;
export const RECORD = 352;
/** The sums and bits that are being worked out */
export const ASIDE = SUMS + 2 * RECORD;
/** By the next bits: one literal, and up to two */
export const SINGLES = ASIDE + RECORD;
export const PAIRS = SINGLES + 16384 + 64;
/** For each of eight lanes: where it is, the entries that it has just looked up, and the first ones */
export const POSITIONS = PAIRS + 16384 + 64;
export const STAGE = POSITIONS + 64;
export const PER_LANE = 1088;
export const FIRST = STAGE + 8 * PER_LANE;
export const LITERALS = FIRST + 8 * PER_LANE;
/** A copy of the block */
export const BLOCK = LITERALS + 131072 + 256;
/** No state reaches further either. */
export const WORK = BLOCK + 131072 + 64;
