// Made by tools/from-rust/bun.sh.
import { bitOf } from "dough";
import { wrappingSub } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { load8, usizeOfInt } from "../rust/integers.ts";
import { ACCEPTING_UNCONDITIONAL, EOF_CATEGORY } from "./constants.ts";
import { START_STATE, STOP_STATE, UBRK_DONE } from "./constants-2.ts";
import { Extras, FastTrieU162 } from "./records-3.ts";
import { General } from "./records-4.ts";
import { RBBIData } from "./records-8.ts";
import { RuleBasedBreakIterator, Segment } from "./records-9.ts";
import { getSupplementary, splitsPair } from "./icu-common-utf16.ts";
import {
  breakCacheCloneAtPosition,
  breakCacheFollowing,
  breakCacheSeekOrPopulate,
  newBreakCache,
  newSegmenter,
} from "./icu-common-rbbi-cache.ts";
import { fastTrieGet_U162, fastTrieGet_U81, indexBmp } from "./icu-common-ucptrie.ts";
import { rbbiStateTableNextState, rbbiStateTableRow } from "./icu-common-rbbidata.ts";

export function newGeneral(extras: Extras): Pinned<General> {
  "use cold";
  const count = Math.min(extras.lookAheadResultsSize, 0x10000);
  const all = pinned(new Vec<i32>());
  all.resize(count, -1);
  return pinned(new General(extras, all.moved(), UBRK_DONE, false));
}

export function rbbiTrie16(general: Pinned<General> | null): FastTrieU162 | null {
  "use inline";
  if (general === null) return null;
  return general.extras.trie16;
}

export function rbbiDataCategory(rbbiData: Pinned<RBBIData>, c: u32, general: Pinned<General> | null): usize {
  "use inline";
  const trie16: FastTrieU162 | null = rbbiTrie16(general);
  if (trie16 !== null) return fastTrieGet_U162(trie16, c);
  return fastTrieGet_U81(rbbiData.trie8, c);
}

export function rbbiDataNextCategory8(rbbiData: Pinned<RBBIData>, text: Lasting<u16[]>, offset: usize): [u8, usize] {
  "use noinline";
  const at = offset;
  let c: u32 = at < text.length ? text[at] : 0;
  offset++;
  if ((c & 0xfffffc00) >>> 0 === 55296) {
    const at6 = offset;
    if (at6 < text.length) {
      const c2 = text[at6];
      if ((c2 & 0xfffffc00) >>> 0 === 56320) {
        offset++;
        c = getSupplementary(c, c2);
      }
    }
  }
  return [fastTrieGet_U81(rbbiData.trie8, c), offset];
}

/** Returns the category of the character at `offset`, and the offset after it. */
export function rbbiDataNextCategory(
  rbbiData: Pinned<RBBIData>,
  text: Lasting<u16[]>,
  offset: usize,
  general: Pinned<General> | null,
): [usize, usize] {
  "use inline";
  const trie16: FastTrieU162 | null = rbbiTrie16(general);
  if (trie16 !== null) {
    const at = offset;
    let c: u32 = at < text.length ? text[at] : 0;
    offset++;
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at6 = offset;
      if (at6 < text.length) {
        const c2 = text[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          offset++;
          c = getSupplementary(c, c2);
        }
      }
    }
    return [fastTrieGet_U162(trie16, c), offset];
  }
  const x: [u8, usize] = rbbiDataNextCategory8(rbbiData, text, offset);
  const category = x[0];
  const offset2 = x[1];
  return [category, offset2];
}

/** Matches the forward rules from `start`, the start of a character. Returns `None` at the end of the text. */
export function rbbiDataHandleNext(
  rbbiData: Pinned<RBBIData>,
  text: Lasting<u16[]>,
  start: i32,
  general: Pinned<General> | null,
): Segment | null {
  "use inline";
  const general2 = general;
  if (general2 !== null) general2.lastEnd = UBRK_DONE;
  return rbbiDataHandleNextSequential(rbbiData, text, start, general);
}

/** Like `handle_next`, but keeps the look-ahead positions if the last match ended at `start`. */
export function rbbiDataHandleNextSequential(
  rbbiData: Pinned<RBBIData>,
  text: Lasting<u16[]>,
  start: i32,
  general: Pinned<General> | null,
): Segment | null {
  "use inline";
  if (general === null) return rbbiDataRunSimple(rbbiData, text, start);
  return rbbiDataRunGeneral(rbbiData, text, start, general);
}

export function rbbiDataRunSimple(rbbiData: Pinned<RBBIData>, text: Lasting<u16[]>, start: i32): Segment | null {
  "use noinline";
  return rbbiDataRun(rbbiData, text, start, null);
}

export function rbbiDataRunGeneral(rbbiData: Pinned<RBBIData>, text: Lasting<u16[]>, start: i32, general: Pinned<General>): Segment | null {
  "use cold";
  if (general.lastEnd !== start && general.lookAheadMatches.length !== 0)
    general.lookAheadMatches.room.fill(-1, 0, general.lookAheadMatches.length);
  const segment: Segment | null = rbbiDataRun(rbbiData, text, start, general);
  general.lastEnd = segment !== null ? segment.end : UBRK_DONE;
  return segment;
}

export function rbbiDataRun(rbbiData: Pinned<RBBIData>, text: Lasting<u16[]>, start: i32, general: Pinned<General> | null): Segment | null {
  "use inline";
  const offset = usizeOfInt(start);
  const table = rbbiData.forwardTable;
  let offset2: usize = offset as usize;
  if (offset2 >= text.length) return null;
  let end: usize = offset2;
  let ruleStatusIndex: u16 = 0 as u16;
  let maxCategory: usize = 0 as usize;
  const row = Math.imul(table.rowLength, START_STATE >>> 0) >>> 0;
  const isSimple = general === null;
  let row2: usize = row as usize;
  const x: Pinned<General> | null = general;
  const hasTrie8 = rbbiTrie16(x !== null ? x : null) === null;
  for (;;) {
    const at = offset2;
    const unit: u16 | null = at < text.length ? text[at] : null;
    let category: usize;
    let lhs: usize;
    let lhs2: usize;
    if (unit !== null && hasTrie8 && unit < 55296) {
      const to = Math.trunc(rbbiData.trie8.data.length / 1);
      const at6 = indexBmp(rbbiData.trie8.index, unit);
      let x2: u8;
      if (at6 < to) {
        const bytes = cut(rbbiData.trie8.data, at6, at6 + 1);
        x2 = load8(bytes, 0);
      } else {
        x2 = 0;
      }
      lhs = x2;
      lhs2 = offset2 + 1;
    } else if (unit !== null) {
      const x2: Pinned<General> | null = general;
      const pair: [usize, usize] = rbbiDataNextCategory(rbbiData, text, offset2, x2 !== null ? x2 : null);
      lhs = pair[0];
      lhs2 = pair[1];
    } else {
      lhs = EOF_CATEGORY;
      lhs2 = offset2;
    }
    category = lhs;
    offset2 = lhs2;
    maxCategory = Math.max(maxCategory, category);
    const next = rbbiStateTableRow(table, rbbiStateTableNextState(table, row2, category, isSimple), isSimple);
    row2 = next.offset;
    let accepts: boolean = next.accepting !== 0;
    const general2 = general;
    if (general2 !== null && next.accepting > ACCEPTING_UNCONDITIONAL) {
      const at6 = next.accepting;
      if (at6 < general2.lookAheadMatches.length) {
        const position = general2.lookAheadMatches.room[at6];
        if (position > start) {
          end = usizeOfInt(position);
          ruleStatusIndex = next.tagsIndex;
          break;
        }
      }
      general2.missedLookAhead = true as boolean;
      accepts = rbbiStateTableRow(table, START_STATE, false).lookAhead !== next.accepting;
    }
    if (accepts) {
      end = offset2;
      ruleStatusIndex = next.tagsIndex;
    }
    const general3 = general;
    if (general3 !== null && next.lookAhead > ACCEPTING_UNCONDITIONAL) {
      const at6 = next.lookAhead;
      if (at6 < general3.lookAheadMatches.length) general3.lookAheadMatches.room[at6] = offset2 | 0;
    }
    if (next.state === STOP_STATE || unit === null) break;
  }
  if (end === usizeOfInt(start)) {
    const at = end;
    let c: u32 = at < text.length ? text[at] : 0;
    end++;
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at6 = end;
      if (at6 < text.length) {
        const c2 = text[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          end++;
          c = getSupplementary(c, c2);
        }
      }
    }
    ruleStatusIndex = 0 as u16;
  }
  return new Segment(end | 0, ruleStatusIndex, maxCategory >= rbbiData.dictCategoriesStart);
}

/** Returns whether the matches from `start` and from `later` are in the same state within 30 characters after `later`. */
export function rbbiDataJoins(
  rbbiData: Pinned<RBBIData>,
  text: Lasting<u16[]>,
  start: i32,
  later: i32,
  general: Pinned<General> | null,
): boolean {
  "use inline";
  const offset = usizeOfInt(start);
  const table = rbbiData.forwardTable;
  let offset2: usize = offset as usize;
  const x = Math.imul(table.rowLength, START_STATE >>> 0) >>> 0;
  let row: usize = x as usize;
  let laterRow: usize = x as usize;
  let shared: i32 = 0 as i32;
  const isSimple = general === null;
  while (shared === 0 || row !== laterRow) {
    if (shared === 30 || offset2 >= text.length) return false;
    const isShared = offset2 >= usizeOfInt(later);
    let category: usize;
    const x2: [usize, usize] = rbbiDataNextCategory(rbbiData, text, offset2, general);
    const lhs = x2[0];
    const lhs2 = x2[1];
    category = lhs;
    offset2 = lhs2;
    const next = rbbiStateTableRow(table, rbbiStateTableNextState(table, row, category, isSimple), isSimple);
    if (next.state === STOP_STATE || (!isSimple && next.accepting > ACCEPTING_UNCONDITIONAL)) return false;
    row = next.offset;
    if (isShared) {
      laterRow = rbbiStateTableRow(table, rbbiStateTableNextState(table, laterRow, category, isSimple), isSimple).offset;
      shared = (shared + 1) | 0;
    }
  }
  return true;
}

export function rbbiDataJoinsGeneral(
  rbbiData: Pinned<RBBIData>,
  text: Lasting<u16[]>,
  start: i32,
  later: i32,
  general: Pinned<General>,
): boolean {
  "use cold";
  return rbbiDataJoins(rbbiData, text, start, later, general);
}

/** Returns the first reliable match after a safe point, with its start. `later` is such a result, of over 30 characters. */
export function rbbiDataHandleNextFromSafePoint(
  rbbiData: Pinned<RBBIData>,
  text: Lasting<u16[]>,
  safePoint: i32,
  later: [i32, Segment] | null,
  general: Pinned<General> | null,
): [i32, Segment] | null {
  const joins = (start: i32, later2: i32, general2: Pinned<General> | null): boolean => {
    if (general2 === null) return rbbiDataJoins(rbbiData, text, start, later2, null);
    return rbbiDataJoinsGeneral(rbbiData, text, start, later2, general2);
  };
  const matchFrom = (start: i32): Segment | null => {
    if (later !== null) {
      const later2 = later[0];
      const segment = later[1];
      const x: Pinned<General> | null = general;
      if (joins(start, later2, x !== null ? x : null)) return segment;
    }
    const x: Pinned<General> | null = general;
    return rbbiDataHandleNext(rbbiData, text, start, x !== null ? x : null);
  };
  const x: Segment | null = matchFrom(safePoint);
  if (x === null) return null;
  let secondCharacter: usize = usizeOfInt(safePoint);
  const at = secondCharacter;
  let c: u32 = at < text.length ? text[at] : 0;
  secondCharacter++;
  if ((c & 0xfffffc00) >>> 0 === 55296) {
    const at6 = secondCharacter;
    if (at6 < text.length) {
      const c2 = text[at6];
      if ((c2 & 0xfffffc00) >>> 0 === 56320) {
        secondCharacter++;
        c = getSupplementary(c, c2);
      }
    }
  }
  if (usizeOfInt(x.end) === secondCharacter) {
    const x3 = x.end;
    const x2: Segment | null = matchFrom(x.end);
    if (x2 === null) return null;
    return [x3, x2];
  }
  return [safePoint, x];
}

/** Returns a safe point before `from`, or 0. */
export function rbbiDataHandleSafePrevious(
  rbbiData: Pinned<RBBIData>,
  text: Lasting<u16[]>,
  from: i32,
  general: Pinned<General> | null,
): i32 {
  if (general === null) return rbbiDataRunBackward(rbbiData, text, from, null);
  return rbbiDataRunBackwardGeneral(rbbiData, text, from, general);
}

export function rbbiDataRunBackwardGeneral(rbbiData: Pinned<RBBIData>, text: Lasting<u16[]>, from: i32, general: Pinned<General>): i32 {
  "use cold";
  return rbbiDataRunBackward(rbbiData, text, from, general);
}

export function rbbiDataRunBackward(rbbiData: Pinned<RBBIData>, text: Lasting<u16[]>, from: i32, general: Pinned<General> | null): i32 {
  "use inline";
  const offset = usizeOfInt(from);
  const table = rbbiData.reverseTable;
  let offset2: usize = offset as usize;
  offset2 -= bitOf(splitsPair(text, offset2));
  const isSimple = general === null;
  let state: usize = START_STATE as usize;
  while (state !== STOP_STATE) {
    const at = wrappingSub(offset2, 1);
    if (!(at < text.length)) break;
    const unit = text[at];
    let category: usize;
    if (isSimple && unit < 55296) {
      offset2--;
      const to = Math.trunc(rbbiData.trie8.data.length / 1);
      const at6 = indexBmp(rbbiData.trie8.index, unit);
      let x: u8;
      if (at6 < to) {
        const bytes = cut(rbbiData.trie8.data, at6, at6 + 1);
        x = load8(bytes, 0);
      } else {
        x = 0;
      }
      category = x;
    } else {
      offset2 = Math.max(offset2 - 1, 0);
      const at6 = offset2;
      let c: u32 = at6 < text.length ? text[at6] : 0;
      if ((c & 0xfffffc00) >>> 0 === 56320) {
        const at7 = wrappingSub(offset2, 1);
        if (at7 < text.length) {
          const c2 = text[at7];
          if ((c2 & 0xfffffc00) >>> 0 === 55296) {
            offset2--;
            c = getSupplementary(c2, c);
          }
        }
      }
      category = rbbiDataCategory(rbbiData, c, general);
    }
    state = rbbiStateTableNextState(table, Math.imul(table.rowLength, state >>> 0) >>> 0, category, isSimple);
  }
  return offset2 | 0;
}

/** Returns a copy at the current position, with empty caches. */
export function ruleBasedBreakIteratorTryClone(ruleBasedBreakIterator: Pinned<RuleBasedBreakIterator>): RuleBasedBreakIterator {
  const data = ruleBasedBreakIterator.segmenter.data;
  const general = ruleBasedBreakIterator.segmenter.general;
  const breakCache = breakCacheCloneAtPosition(ruleBasedBreakIterator.breakCache);
  const segmenter = pinned(newSegmenter(data, general !== null ? general.extras : null));
  return new RuleBasedBreakIterator(segmenter.moved(), breakCache);
}

export function newRuleBasedBreakIterator(data: Pinned<RBBIData>, extras: Extras | null): RuleBasedBreakIterator {
  const breakCache = newBreakCache();
  const segmenter = pinned(newSegmenter(data, extras));
  return new RuleBasedBreakIterator(segmenter.moved(), breakCache);
}

export function ruleBasedBreakIteratorFollowing(
  ruleBasedBreakIterator: Pinned<RuleBasedBreakIterator>,
  text: Lasting<u16[]>,
  offset: i32,
): i32 {
  if (!(offset >= 0)) {
    breakCacheSeekOrPopulate(ruleBasedBreakIterator.breakCache, ruleBasedBreakIterator.segmenter, text, 0);
    return 0;
  }
  let offset2: usize = Math.min(offset, text.length);
  offset2 -= bitOf(splitsPair(text, offset2));
  return breakCacheFollowing(ruleBasedBreakIterator.breakCache, ruleBasedBreakIterator.segmenter, text, offset2 | 0) ?? UBRK_DONE;
}
