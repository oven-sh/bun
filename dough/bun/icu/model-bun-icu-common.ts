// Made by tools/from-rust/bun.sh.
import { ch, int, load16, load32, subarray, u64, wrapU64 } from "dough";
import { Ref, wrappingAdd } from "../rust/core.ts";
import { positionFrom } from "../rust/lists.ts";
import { NOTHING, endsWithText, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat, orderOfBytes, trimAsciiEnd } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { itemOfIcu } from "../rust/icu.ts";
import {
  IX_EXTRA_DATA_OFFSET,
  IX_LIMIT_NO_NO,
  IX_MIN_MAYBE_NO,
  IX_MIN_MAYBE_YES,
  IX_NORM_TRIE_OFFSET,
  MAPPING_LENGTH_MASK,
} from "./constants.ts";
import { MIN_NORMAL_MAYBE_YES, RBBIDATA_FLAGS, RBBI_8BITS_ROWS, ROW_LENGTH, START_STATE, TABLE_DATA } from "./constants-2.ts";
import {
  UPROPS_NTV_DIGIT_START,
  UPROPS_NTV_NONE,
  UPROPS_NTV_NUMERIC_START,
  UPROPS_NUMERIC_TYPE_VALUE_SHIFT,
  U_FILE_ACCESS_ERROR,
  U_INVALID_FORMAT_ERROR,
  U_NT_DECIMAL,
  U_NT_DIGIT,
  U_NT_NONE,
  U_NT_NUMERIC,
} from "./constants-3.ts";
import { CodePoints } from "./records-2.ts";
import { DecompositionKindKind } from "./records-3.ts";
import type { DecompositionKind } from "./records-3.ts";
import { Normalizer2Impl } from "./records-7.ts";
import { RBBIStateTable } from "./records-8.ts";
import { UDataInfo, UDataMemory } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_2E, BYTES_2F } from "./literals.ts";
import { BYTES_NRM } from "./literals-2.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { PROPS_TRIE } from "./tables-6.ts";
import { filled21U32, unpack4 } from "./members.ts";
import { codePointsNext } from "./icu-common-utf16.ts";
import { bytesViewCopyTo_U324 } from "./icu-common-bytes.ts";
import {
  normalizer2ImplGetCcFromYesOrMaybeYesCp,
  normalizer2ImplInit,
  normalizer2ImplIsMostDecompYesAndZeroCc,
} from "./icu-common-normalizer2impl.ts";
import { normalizer2ImplDecompositionKind } from "./icu-common-normalizer2impl-2.ts";
import { fastTrieU16Next_U162, indexBmp } from "./icu-common-ucptrie.ts";
import { rbbiStateTableNextState } from "./icu-common-rbbidata.ts";
import { uDataInfoSplitItem } from "./icu-common-udata.ts";
import { ucharGet16 } from "./icu-common-uchar.ts";

export function undefined_VecU8UErrorCodeFn(f: () => Pinned<Buf>): Buf {
  "use inline";
  return f().moved();
}

export function doOpenChoice(
  path: Bytes | null,
  type_: Bytes,
  name: Bytes,
  isAcceptable2: ((a: UDataInfo) => boolean) | null,
): Pinned<UDataMemory> {
  const path2: Bytes = path ?? NOTHING;
  const x: usize | null = positionFrom(0, path2.length, i => path2[i] === ch("-"));
  const tree: Bytes = x !== null ? path2.subarray(x + 1) : ALL_LOCALES_TABLE;
  const entry = pinned(concat(tree, tree.length === 0 ? NOTHING : BYTES_2F, name, BYTES_2E, type_));
  const x2: Bytes | null = itemOfIcu(entry.bytes());
  const x3: [UDataInfo, Bytes] | null = x2 !== null ? uDataInfoSplitItem(x2) : null;
  if (x3 === null) throw new ThrownUErrorCode(U_FILE_ACCESS_ERROR);
  const info = x3[0];
  const memory: Bytes = x3[1];
  if (isAcceptable2 !== null && !isAcceptable2(info)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return pinned(new UDataMemory(info, memory));
}

export function tryConcat_U16(parts: Lasting<Lasting<u16[]>[]>): Vec<u16> {
  "use inline";
  const all = pinned(new Vec<u16>());
  for (const part of parts) {
    all.add(part);
  }
  return all.moved();
}

export function tryConcat_U8(parts: Lasting<Bytes[]>): Buf {
  "use inline";
  const all = pinned(new Buf());
  for (const part of parts) {
    all.add(part);
  }
  return all.moved();
}

export function numericType(c: u32): i32 {
  const value = ucharGet16(PROPS_TRIE, c) >>> UPROPS_NUMERIC_TYPE_VALUE_SHIFT;
  if (value === UPROPS_NTV_NONE) return U_NT_NONE;
  if (value < UPROPS_NTV_DIGIT_START) return U_NT_DECIMAL;
  if (value < UPROPS_NTV_NUMERIC_START) return U_NT_DIGIT;
  return U_NT_NUMERIC;
}

export function findRow_1013(table: Bytes, key: Bytes): Bytes | null {
  if (key.length > 10 || endsWithText(key, " ")) return null;
  const high = Math.trunc(table.length / 13);
  let low: usize = 0 as usize;
  let high2: usize = high as usize;
  while (low < high2) {
    const middle = 0 + Math.trunc((low + high2) / 2);
    const row: Bytes = table.subarray(middle * 13, (middle + 1) * 13);
    const x = orderOfBytes(trimAsciiEnd(row.subarray(0, 10)), key);
    if (x < 0) {
      low = middle + 1;
    } else if (x > 0) {
      high2 = middle;
    } else {
      return trimAsciiEnd(row.subarray(11));
    }
  }
  return null;
}

export function findRow_26(table: Bytes, key: Bytes): Bytes | null {
  if (key.length > 2 || endsWithText(key, " ")) return null;
  const high = Math.trunc(table.length / 6);
  let low: usize = 0 as usize;
  let high2: usize = high as usize;
  while (low < high2) {
    const middle = 0 + Math.trunc((low + high2) / 2);
    const row: Bytes = table.subarray(middle * 6, (middle + 1) * 6);
    const x = orderOfBytes(trimAsciiEnd(row.subarray(0, 2)), key);
    if (x < 0) {
      low = middle + 1;
    } else if (x > 0) {
      high2 = middle;
    } else {
      return trimAsciiEnd(row.subarray(3));
    }
  }
  return null;
}

export function findRow_37(table: Bytes, key: Bytes): Bytes | null {
  if (key.length > 3 || endsWithText(key, " ")) return null;
  const high = Math.trunc(table.length / 7);
  let low: usize = 0 as usize;
  let high2: usize = high as usize;
  while (low < high2) {
    const middle = 0 + Math.trunc((low + high2) / 2);
    const row: Bytes = table.subarray(middle * 7, (middle + 1) * 7);
    const x = orderOfBytes(trimAsciiEnd(row.subarray(0, 3)), key);
    if (x < 0) {
      low = middle + 1;
    } else if (x > 0) {
      high2 = middle;
    } else {
      return trimAsciiEnd(row.subarray(4));
    }
  }
  return null;
}

export function findRow_38(table: Bytes, key: Bytes): Bytes | null {
  if (key.length > 3 || endsWithText(key, " ")) return null;
  const high = Math.trunc(table.length / 8);
  let low: usize = 0 as usize;
  let high2: usize = high as usize;
  while (low < high2) {
    const middle = 0 + Math.trunc((low + high2) / 2);
    const row: Bytes = table.subarray(middle * 8, (middle + 1) * 8);
    const x = orderOfBytes(trimAsciiEnd(row.subarray(0, 3)), key);
    if (x < 0) {
      low = middle + 1;
    } else if (x > 0) {
      high2 = middle;
    } else {
      return trimAsciiEnd(row.subarray(4));
    }
  }
  return null;
}

export function findRow_39(table: Bytes, key: Bytes): Bytes | null {
  if (key.length > 3 || endsWithText(key, " ")) return null;
  const high = Math.trunc(table.length / 9);
  let low: usize = 0 as usize;
  let high2: usize = high as usize;
  while (low < high2) {
    const middle = 0 + Math.trunc((low + high2) / 2);
    const row: Bytes = table.subarray(middle * 9, (middle + 1) * 9);
    const x = orderOfBytes(trimAsciiEnd(row.subarray(0, 3)), key);
    if (x < 0) {
      low = middle + 1;
    } else if (x > 0) {
      high2 = middle;
    } else {
      return trimAsciiEnd(row.subarray(4));
    }
  }
  return null;
}

export function findRow_612(table: Bytes, key: Bytes): Bytes | null {
  if (key.length > 6 || endsWithText(key, " ")) return null;
  const high = Math.trunc(table.length / 12);
  let low: usize = 0 as usize;
  let high2: usize = high as usize;
  while (low < high2) {
    const middle = 0 + Math.trunc((low + high2) / 2);
    const row: Bytes = table.subarray(middle * 12, (middle + 1) * 12);
    const x = orderOfBytes(trimAsciiEnd(row.subarray(0, 6)), key);
    if (x < 0) {
      low = middle + 1;
    } else if (x > 0) {
      high2 = middle;
    } else {
      return trimAsciiEnd(row.subarray(7));
    }
  }
  return null;
}

/** From the format before, which has the compositions of "maybe yes" in front and knows no "maybe no" */
export function normalizer2ImplLoad(name: Bytes): Normalizer2Impl {
  const data = doOpenChoice(
    null,
    BYTES_NRM,
    name,
    (info: UDataInfo): boolean => isText(unpack4(info.dataFormat), "Nrm2") && unpack4(info.formatVersion)[0] === 4,
  );
  const indexes: Lasting<u32[]> = filled21U32(0);
  const length = data.memory.length;
  const units: Bytes = data.memory;
  const count = Math.trunc(length / 4);
  bytesViewCopyTo_U324(units.subarray(0, count * 4), 0, indexes);
  indexes[IX_MIN_MAYBE_NO] = indexes[IX_MIN_MAYBE_YES];
  const at = indexes[IX_EXTRA_DATA_OFFSET];
  const trie = data.memory.subarray(0, at);
  const extra = data.memory.subarray(at);
  const trie2 = trie;
  const extra2 = extra;
  const at6 = int(u64((MIN_NORMAL_MAYBE_YES - indexes[IX_MIN_MAYBE_YES]) >>> 0) & wrapU64(~u64(1)) & 0x7fffffffffffn);
  const maybe = extra2.subarray(0, at6);
  const rest = extra2.subarray(at6);
  const maybe2 = maybe;
  const rest2 = rest;
  const buffer = pinned(concat(rest2.subarray(0, int(u64(indexes[IX_LIMIT_NO_NO]) & wrapU64(~u64(1)) & 0x7fffffffffffn)), maybe2));
  const extra3: Bytes = buffer.bytes();
  const x: Pinned<Normalizer2Impl> | null = normalizer2ImplInit(indexes, trie2.subarray(indexes[IX_NORM_TRIE_OFFSET]), extra3);
  if (x === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return x.moved();
}

export function nextMarks(it: Pinned<Normalizer2Impl>, s: Lasting<u16[]>, src: Ref<usize>, storage: Lasting<u16[]>): Lasting<u16[]> | null {
  const at = src.value;
  if (!(at < s.length)) return null;
  const start = src.value;
  const unit = s[at];
  const x: [u32, u16] = fastTrieU16Next_U162(it.normTrie, s, src);
  const c = x[0];
  const norm16 = x[1];
  let holds: boolean = unit < Math.max(it.minDecompNoCp, it.minCompNoMaybeCp) || (c & 0xfffff800) >>> 0 === 55296;
  if (!holds) {
    const to = Math.trunc(it.normTrie.data.length / 2);
    const at6 = indexBmp(it.normTrie.index, unit);
    let x2: u16;
    if (at6 < to) {
      const bytes = it.normTrie.data.subarray(at6 * 2, at6 * 2 + 2);
      x2 = load16(bytes, 0);
    } else {
      x2 = 0;
    }
    holds = normalizer2ImplIsMostDecompYesAndZeroCc(it, x2);
  }
  if (
    holds ||
    normalizer2ImplIsMostDecompYesAndZeroCc(it, norm16) ||
    norm16 < it.minNoNoCompNoMaybeCc ||
    (it.limitNoNo <= norm16 && norm16 < it.minMaybeNo)
  )
    return null;
  const x2: DecompositionKind = normalizer2ImplDecompositionKind(it, c, norm16);
  if (x2.kind === DecompositionKindKind.Single && x2.second >= 1) return subarray(s, start, src.value);
  let data: usize;
  if (x2.kind === DecompositionKindKind.Mapping) {
    const data2 = x2.value;
    data = data2;
  } else {
    return null;
  }
  const x4 = data + 1;
  const to = Math.trunc(it.extraData.length / 2);
  let x3: u16;
  if (data < to) {
    const bytes = it.extraData.subarray(data * 2, data * 2 + 2);
    x3 = load16(bytes, 0);
  } else {
    x3 = 0;
  }
  const extraData: Bytes = it.extraData;
  const end = x3 & MAPPING_LENGTH_MASK;
  const count = Math.min(31, end);
  for (let i = 0; i < count; i++) {
    const to2 = Math.trunc(extraData.length / 2);
    const at6 = wrappingAdd(x4, i);
    let x5: u16;
    if (at6 < to2) {
      const bytes = extraData.subarray(at6 * 2, at6 * 2 + 2);
      x5 = load16(bytes, 0);
    } else {
      x5 = 0;
    }
    storage[i] = x5 as u16;
  }
  let least: u8 = 1;
  let iterator: CodePoints = new CodePoints(subarray(storage, 0, end));
  for (;;) {
    const lent = new Ref<CodePoints>(iterator);
    const result = codePointsNext(lent);
    iterator = lent.value;
    if (result === null) break;
    const class_ = normalizer2ImplGetCcFromYesOrMaybeYesCp(it, result);
    if (class_ < least) return null;
    least = class_;
  }
  return subarray(storage, 0, end);
}

/** In the format before, rules may ask for the beginning of the text, which is the category 2. */
export function rBBIStateTableRead(table: Bytes): RBBIStateTable | null {
  const length = table.length;
  const count = Math.trunc(length / 4);
  if (!(ROW_LENGTH < count)) return null;
  const length2 = table.length;
  const count2 = Math.trunc(length2 / 4);
  if (!(RBBIDATA_FLAGS < count2)) return null;
  const rowLength = load32(table, ROW_LENGTH * 4);
  const flags = load32(table, RBBIDATA_FLAGS * 4);
  const from = TABLE_DATA * 4;
  if (!(from <= table.length)) return null;
  let it: RBBIStateTable = new RBBIStateTable(rowLength, (flags & RBBI_8BITS_ROWS) !== 0, table.subarray(from));
  if ((flags & 2) !== 0) {
    const start = Math.imul(it.rowLength, START_STATE >>> 0) >>> 0;
    const rows = pinned(Buf.of(it.rows));
    const begun = Math.imul(it.rowLength, rbbiStateTableNextState(it, start, 2, false) >>> 0) >>> 0;
    rows.room.copyWithin(start, begun, begun + rowLength);
    it = it.withRows(rows.bytes());
  }
  return it;
}
