"use dough";
// Where what is needed for a batch is, in bytes

export const BATCH = 8192;
/** Positions count from so far in front of the first. */
export const ORIGIN = 64;
export const MOST_MATCHES = 8000;
/** No match spans more others. */
export const SPANNED = 448;
const ROOM = BATCH + 256;

/** What comes before is for those who write the matches. */
export const RINGS = 16896;
/** For each of three parts */
export const SAVED = RINGS + 9 * 512;
export const PREPARED = SAVED + 3 * 4096;
/** A copy of the bytes */
export const NEAR = PREPARED + 3 * 1024;
/** Where a match starts, above where it ends */
export const SPANS = NEAR + ROOM + 512 + 2048;
export const NEXT = SPANS + 4 * ROOM;
export const FARS = NEXT + 2 * ROOM;
export const NEWS_AT = FARS + 4 * ROOM;
export const NEWS_FAR = NEWS_AT + 4 * ROOM;
export const EQUAL = NEWS_FAR + 4 * ROOM;
export const TAKEN_SPANS = NEWS_AT;
export const TAKEN_FARS = NEWS_FAR;
export const WORK = EQUAL + 8 * ROOM;

export function newWork(more: int): Uint8Array {
  const work = new Uint8Array(WORK + more);
  work.fill(0x7f, SPANS - 2048, SPANS);
  return work;
}
