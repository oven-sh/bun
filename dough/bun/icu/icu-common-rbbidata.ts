// Made by tools/from-rust/bun.sh.
import { load16, load32 } from "dough";
import { wrappingAdd } from "../rust/core.ts";
import { cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { pinned } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { DICT_CATEGORIES_START, FORWARD_TABLE, HEADER_LENGTH, LOOK_AHEAD_RESULTS_SIZE, MAGIC } from "./constants.ts";
import { RBBIDATA_TRIE, REVERSE_TABLE, ROW_NEXT_STATE, STATUS_TABLE, STOP_STATE } from "./constants-2.ts";
import { Extras, FastTrieU162, FastTrieU81 } from "./records-3.ts";
import { RBBIData, RBBIStateTable } from "./records-8.ts";
import { Row } from "./records-9.ts";
import { UDataMemory } from "./records-10.ts";
import { FAST_TRIE_EMPTY_U81 } from "./tables-6.ts";
import { unpack4 } from "./members.ts";
import { bytesViewTryFromOffset_U324 } from "./icu-common-bytes.ts";
import { rBBIStateTableRead } from "./model-bun-icu-common.ts";
import { fastTrieOpen_U162, fastTrieOpen_U81 } from "./icu-common-ucptrie.ts";

export function rowDefault(): Row {
  "use inline";
  return new Row(0, 0, 0, 0, 0);
}

/** Returns the target of the transition for `category` in the row at offset `row`, or the stop state if out of bounds. */
export function rbbiStateTableNextState(rbbiStateTable: RBBIStateTable, row: usize, category: usize, isSimple: boolean): usize {
  "use inline";
  const field = ROW_NEXT_STATE + category;
  let state: usize | null;
  if (isSimple || rbbiStateTable.has8Bits) {
    const at = row + field;
    state = at < rbbiStateTable.rows.length ? rbbiStateTable.rows[at] : null;
  } else {
    let x: usize | null;
    if (row <= rbbiStateTable.rows.length) {
      const row2 = cut(rbbiStateTable.rows, row);
      const row3 = row2;
      const length = row3.length;
      const count = Math.trunc(length / 2);
      x = field < count ? load16(row3, field * 2) : null;
    } else {
      x = null;
    }
    state = x;
  }
  return state ?? STOP_STATE;
}

export function rbbiStateTableRow(rbbiStateTable: RBBIStateTable, state: usize, isSimple: boolean): Row {
  "use inline";
  const offset = Math.imul(rbbiStateTable.rowLength, state >>> 0) >>> 0;
  const row = (accepting: usize, lookAhead: usize, tagsIndex: u16): Row => new Row(state, offset, accepting, lookAhead, tagsIndex);
  if (isSimple || rbbiStateTable.has8Bits) {
    const to = offset + ROW_NEXT_STATE;
    if (offset <= to && to <= rbbiStateTable.rows.length && to - offset === 3) {
      const a = rbbiStateTable.rows[offset];
      const b = rbbiStateTable.rows[offset + 1];
      const c = rbbiStateTable.rows[offset + 2];
      return row(a, b, c);
    }
    return rowDefault();
  }
  const to = offset + 2 * ROW_NEXT_STATE;
  let x: Bytes | null;
  if (offset <= to && to <= rbbiStateTable.rows.length) {
    const length = to - offset;
    const units: Bytes = cut(rbbiStateTable.rows, offset, to);
    const count = Math.trunc(length / 2);
    x = units.subarray(0, count * 2);
  } else {
    x = null;
  }
  if (x !== null) {
    const fields: Bytes = x as Bytes;
    const to2 = Math.trunc(fields.length / 2);
    let x2: u16;
    if (0 < to2) {
      const bytes = cut(fields, 0, 2);
      x2 = load16(bytes, 0);
    } else {
      x2 = 0;
    }
    const to3 = Math.trunc(fields.length / 2);
    let x3: u16;
    if (1 < to3) {
      const bytes = cut(fields, 2, 4);
      x3 = load16(bytes, 0);
    } else {
      x3 = 0;
    }
    const to4 = Math.trunc(fields.length / 2);
    let x4: u16;
    if (2 < to4) {
      const bytes = cut(fields, 4, 6);
      x4 = load16(bytes, 0);
    } else {
      x4 = 0;
    }
    return row(x2, x3, x4);
  }
  return rowDefault();
}

export function rbbiDataRead(item: Pinned<UDataMemory>): [Pinned<RBBIData>, Extras | null] | null {
  const x: Bytes | null = bytesViewTryFromOffset_U324(item.memory, 0, HEADER_LENGTH);
  if (x === null) return null;
  const section = (index: usize): Bytes | null => {
    const to = Math.trunc(x.length / 4);
    let x2: u32;
    if (index < to) {
      const bytes = cut(x, index * 4, index * 4 + 4);
      x2 = load32(bytes, 0);
    } else {
      x2 = 0;
    }
    const x22: u32 = x2;
    return x22 <= item.memory.length ? cut(item.memory, x22) : null;
  };
  let holds: boolean = !isText(unpack4(item.info.dataFormat), "Brk ") || unpack4(item.info.formatVersion)[0] !== 6;
  if (!holds) {
    const to = Math.trunc(x.length / 4);
    let x2: u32;
    if (MAGIC < to) {
      const bytes = cut(x, MAGIC * 4, MAGIC * 4 + 4);
      x2 = load32(bytes, 0);
    } else {
      x2 = 0;
    }
    const x22: u32 = x2;
    holds = x22 !== 45472;
  }
  if (holds) return null;
  const x2: Bytes | null = section(FORWARD_TABLE);
  if (x2 === null) return null;
  const x3: Bytes | null = section(RBBIDATA_TRIE);
  if (x3 === null) return null;
  const x4: RBBIStateTable | null = rBBIStateTableRead(x2);
  if (x4 === null) return null;
  const x5: Bytes | null = section(REVERSE_TABLE);
  if (x5 === null) return null;
  const x6: RBBIStateTable | null = rBBIStateTableRead(x5);
  if (x6 === null) return null;
  let trie8: FastTrieU81;
  let trie16: FastTrieU162 | null;
  const trie82: FastTrieU81 | null = fastTrieOpen_U81(x3);
  if (trie82 !== null) {
    trie8 = trie82;
    trie16 = null;
  } else {
    const x7: FastTrieU162 | null = fastTrieOpen_U162(x3);
    if (x7 === null) return null;
    trie8 = FAST_TRIE_EMPTY_U81;
    trie16 = x7;
  }
  const length = x2.length;
  const count = Math.trunc(length / 4);
  if (!(LOOK_AHEAD_RESULTS_SIZE < count)) return null;
  const lookAheadResultsSize = load32(x2, LOOK_AHEAD_RESULTS_SIZE * 4);
  const isSimple = x4.has8Bits && x6.has8Bits && trie16 === null && lookAheadResultsSize === 0;
  const x7: Bytes | null = section(STATUS_TABLE);
  if (x7 === null) return null;
  const length2 = x7.length;
  const count2 = Math.trunc(length2 / 4);
  const to = Math.trunc(x.length / 4);
  const at = STATUS_TABLE + 1;
  let x8: u32;
  if (at < to) {
    const bytes = cut(x, at * 4, at * 4 + 4);
    x8 = load32(bytes, 0);
  } else {
    x8 = 0;
  }
  const length3 = x2.length;
  const count3 = Math.trunc(length3 / 4);
  if (!(DICT_CATEGORIES_START < count3)) return null;
  const data = pinned(
    new RBBIData(x4, x6, trie8, x7.subarray(0, count2 * 4), 0 + Math.trunc(x8 / 4), load32(x2, DICT_CATEGORIES_START * 4)),
  );
  const extras = new Extras(trie16, lookAheadResultsSize);
  return [pinned(data.copy()), !isSimple ? extras : null];
}

/** Returns the last, and largest, value of the record at `index`, which starts with the number of values. */
export function rbbiDataRuleStatus(rbbiData: Pinned<RBBIData>, index: u16): i32 {
  "use inline";
  const at = (index2: usize): i32 => {
    const to = Math.trunc(rbbiData.statusTable.length / 4);
    return index2 < to ? load32(rbbiData.statusTable, index2 * 4) | 0 : 0;
  };
  return at(wrappingAdd(usizeOfInt(at(index)), index));
}

/** The numbers of values count as values. ICU4C: rbbi_cache.cpp, DictionaryCache::reset */
export function rbbiDataIsWordLike(rbbiData: Pinned<RBBIData>): boolean {
  const length = Math.min(Math.trunc(rbbiData.statusTable.length / 4), rbbiData.statusTableLength);
  let found: boolean = false;
  for (let item = length - 1; item >= 0; item--) {
    const to = Math.trunc(rbbiData.statusTable.length / 4);
    let x: i32;
    if (item < to) {
      const bytes = cut(rbbiData.statusTable, item * 4, item * 4 + 4);
      x = load32(bytes, 0) | 0;
    } else {
      x = 0;
    }
    if (x > 100) {
      found = true;
      break;
    }
  }
  return found;
}
