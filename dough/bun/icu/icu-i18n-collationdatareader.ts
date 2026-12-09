// Made by tools/from-rust/bun.sh.
import { load16, load32 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, pinned, vecCopied } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import {
  COLLATIONFASTLATIN_VERSION,
  IX_INDEXES_LENGTH,
  IX_JAMO_CE32S_START,
  IX_OPTIONS,
  JAMO_CE32S_LENGTH,
  MAX_NUM_SCRIPT_RANGES,
  MAX_VARIABLE_MASK,
  MAX_VARIABLE_SHIFT,
} from "./constants.ts";
import { MERGE_SEPARATOR_BYTE, NUM_FAST_CHARS, TRAIL_WEIGHT_BYTE } from "./constants-2.ts";
import { UCOL_REORDER_CODE_FIRST, U_COLLATOR_VERSION_MISMATCH, U_INVALID_FORMAT_ERROR, U_IS_BIG_ENDIAN } from "./constants-3.ts";
import { CollationData, CollationSettings, CollationTailoring } from "./records-2.ts";
import { Image } from "./records-4.ts";
import { UDataInfo, UTrie2, UTrie2ValueBits, UnicodeSet } from "./records-10.ts";
import { ThrownUErrorCode, UnsafeSetKind } from "./records-11.ts";
import type { UnsafeSet } from "./records-11.ts";
import { BYTES_ICU } from "./literals.ts";
import { BYTES_UCADATA } from "./literals-2.ts";
import { UNSAFE_SERIALIZED_DATA, U_ICUDATA_COLL } from "./tables-3.ts";
import {
  CE32S,
  CES,
  COLLATIONDATAREADER_REORDER_CODES,
  COLLATIONDATAREADER_TRIE,
  CONTEXTS,
  FAST_LATIN_TABLE,
  REORDER_TABLE,
  SCRIPTS,
  UNSAFE_BWD,
} from "./tables-5.ts";
import { BYTES_VIEW_EMPTY_I324, BYTES_VIEW_EMPTY_U162 } from "./tables-6.ts";
import { unpack4 } from "./members.ts";
import {
  bytesViewSlice_I324RangeUsize,
  bytesViewSlice_U162RangeFromUsize,
  bytesViewSlice_U162RangeUsize,
  bytesViewSlice_U324RangeFromUsize,
  bytesViewTryFromOffset_I324,
} from "./icu-common-bytes.ts";
import { unicodeSetAddSerialized_CopiedIterU16, unicodeSetAddSerialized_MapIterU8s2Fn } from "./icu-common-uniset.ts";
import { collationDataEmpty, collationDataForTailoring, collationDataLastPrimaryForGroup, newUnsafeSet } from "./icu-i18n-collationdata.ts";
import { doOpenChoice } from "./model-bun-icu-common.ts";
import { uTrie2OpenFromSerialized } from "./icu-common-utrie2.ts";
import { collationSettingsSetReorderArrays, collationSettingsTryClone, newCollationSettings } from "./icu-i18n-collationsettings.ts";
import { uDataInfoWithHeaderSize } from "./icu-common-udata.ts";
import { collationfastlatinSetOptions, optionsAreCurrent } from "./icu-i18n-collationfastlatin.ts";
import { deferOom_VecU32 } from "./icu-common-memory.ts";

export function ucaVersion(info: UDataInfo): u16 {
  const x: Bytes = unpack4(info.dataVersion);
  const v1 = x[1];
  const v2 = x[2];
  return (v1 << 4) | (v2 >> 6);
}

export function newImage(bytes: Bytes): Image {
  const length = bytes.length;
  const count = Math.trunc(length / 4);
  const count2 = IX_INDEXES_LENGTH < count ? Math.max(load32(bytes, IX_INDEXES_LENGTH * 4) | 0, 0) : 0;
  if (!(count2 > IX_OPTIONS)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const x: Bytes | null = bytesViewTryFromOffset_I324(bytes, 0, count2);
  if (x === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return new Image(bytes, x);
}

export function imageHas(image: Image, given: [usize, i32]): boolean {
  const index = given[0];
  const minLength = given[1];
  const to = Math.trunc(image.indexes.length / 4);
  const at = index + 1;
  const to2 = Math.trunc(image.indexes.length / 4);
  return (
    (((at < to ? load32(image.indexes, at * 4) | 0 : -1) - (index < to2 ? load32(image.indexes, index * 4) | 0 : -1)) | 0) >= minLength
  );
}

export function imagePart(image: Image, part: [usize, i32]): Bytes | null {
  if (!imageHas(image, part)) return null;
  const to = Math.trunc(image.indexes.length / 4);
  const at = part[0];
  const to2 = Math.trunc(image.indexes.length / 4);
  const at6 = part[0] + 1;
  const offset = usizeOfInt(at < to ? load32(image.indexes, at * 4) | 0 : -1);
  const limit = usizeOfInt(at6 < to2 ? load32(image.indexes, at6 * 4) | 0 : -1);
  if (!(offset <= limit && limit <= image.bytes.length)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return cut(image.bytes, offset, limit);
}

/** `bytes` includes the header. */
export function readTailoring(base: Pinned<CollationTailoring>, bytes: Bytes): CollationTailoring {
  const x: [UDataInfo, usize] | null = uDataInfoWithHeaderSize(bytes);
  let x2: [UDataInfo, usize] | null;
  if (x !== null) {
    const info = x[0];
    x2 = isAcceptable(info) ? x : null;
  } else {
    x2 = null;
  }
  if (x2 === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const info = x2[0];
  const headerSize = x2[1];
  if (base.ucaVersion !== ucaVersion(info)) throw new ThrownUErrorCode(U_COLLATOR_VERSION_MISMATCH);
  if (!(headerSize <= bytes.length)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const image = newImage(cut(bytes, headerSize));
  const codesAndRanges: Bytes = imagePart(image, COLLATIONDATAREADER_REORDER_CODES) ?? NOTHING;
  const isRange = (entry: Bytes): boolean => load32(entry, 0) > 0xffff;
  const length = codesAndRanges.length;
  const count = Math.trunc(length / 4);
  let count2 = 0;
  for (let i = count - 1; i >= 0; i--) {
    const item = cut(codesAndRanges, i * 4, i * 4 + 4);
    if (!isRange(item)) break;
    count2++;
  }
  const codesLength = 0 + Math.trunc(codesAndRanges.length / 4) - count2;
  const x3: Bytes | null = imagePart(image, REORDER_TABLE);
  const reorderTable: Bytes | null = x3 !== null ? (x3.length >= 256 ? cut(x3, 0, 256) : null) : null;
  if (!((codesLength !== 0) === (reorderTable !== null))) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const to = Math.trunc(image.indexes.length / 4);
  if (!(((IX_OPTIONS < to ? load32(image.indexes, IX_OPTIONS * 4) | 0 : -1) & 0xff000000) >>> 0 === base.data.numericPrimary))
    throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const trie: Bytes | null = imagePart(image, COLLATIONDATAREADER_TRIE);
  const data = trie !== null ? readData(pinned(collationDataForTailoring(base.data)), trie, image) : base.data;
  let settings: Pinned<CollationSettings> = base.settings;
  const to2 = Math.trunc(image.indexes.length / 4);
  const options = (IX_OPTIONS < to2 ? load32(image.indexes, IX_OPTIONS * 4) | 0 : -1) & 0xffff;
  if (options !== settings.options || reorderTable !== null || !optionsAreCurrent(data, settings)) {
    settings = pinned(collationSettingsTryClone(settings));
    const settings2 = settings;
    collationdatareaderSetOptions(settings2, options, data);
    if (reorderTable !== null) {
      const length2 = codesAndRanges.length;
      const count3 = Math.trunc(length2 / 4);
      const ranges: Bytes = bytesViewSlice_U324RangeFromUsize(codesAndRanges.subarray(0, count3 * 4), [codesLength, codesLength]);
      const to3 = Math.trunc(ranges.length / 4);
      const all = pinned(new Vec<u32>());
      all.reserve(0 + to3);
      for (let i = 0; i < to3; i++) {
        all.push(load32(ranges, i * 4));
      }
      collationSettingsSetReorderArrays(settings2, codesLength, all, reorderTable);
    }
    collationfastlatinSetOptions(data, settings2);
  }
  const length2 = codesAndRanges.length;
  const count3 = Math.trunc(length2 / 4);
  return new CollationTailoring(
    data,
    settings,
    bytesViewSlice_I324RangeUsize(codesAndRanges.subarray(0, count3 * 4), [0, codesLength]),
    base.ucaVersion,
  );
}

export function loadRoot(): CollationTailoring {
  const item = doOpenChoice(U_ICUDATA_COLL, BYTES_ICU, BYTES_UCADATA, isAcceptable);
  const image = newImage(item.memory);
  const x: Bytes | null = imagePart(image, COLLATIONDATAREADER_TRIE);
  if (x === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const to = Math.trunc(image.indexes.length / 4);
  if (!((IX_JAMO_CE32S_START < to ? load32(image.indexes, IX_JAMO_CE32S_START * 4) | 0 : -1) >= 0 && imageHas(image, UNSAFE_BWD)))
    throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const data = pinned(collationDataEmpty());
  const to2 = Math.trunc(image.indexes.length / 4);
  data.numericPrimary = ((IX_OPTIONS < to2 ? load32(image.indexes, IX_OPTIONS * 4) | 0 : -1) & 0xff000000) >>> 0;
  const data2 = readData(data, x, image);
  const settings = pinned(newCollationSettings());
  const to3 = Math.trunc(image.indexes.length / 4);
  collationdatareaderSetOptions(settings, (IX_OPTIONS < to3 ? load32(image.indexes, IX_OPTIONS * 4) | 0 : -1) & 0xffff, data2);
  collationfastlatinSetOptions(data2, settings);
  const lent: Gc<Ref<Pinned<CollationSettings> | ThrownUErrorCode>> = new Ref<Pinned<CollationSettings> | ThrownUErrorCode>(settings);
  const value = lent.value;
  let x2: Pinned<CollationSettings>;
  if (!(value instanceof ThrownUErrorCode)) {
    x2 = value;
  } else {
    const code = value.error;
    throw new ThrownUErrorCode(code);
  }
  return new CollationTailoring(data2, x2, BYTES_VIEW_EMPTY_I324, ucaVersion(item.info));
}

export function collationdatareaderSetOptions(settings: Pinned<CollationSettings>, options: i32, data: Pinned<CollationData>): void {
  "use inline";
  settings.options = options;
  settings.variableTop = collationDataLastPrimaryForGroup(
    data,
    (UCOL_REORDER_CODE_FIRST + ((settings.options & MAX_VARIABLE_MASK) >> MAX_VARIABLE_SHIFT)) | 0,
  );
  if (settings.variableTop === 0) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
}

/** Overwrites the defaults in `data` with the parts that `image` has. */
export function readData(data: Pinned<CollationData>, trie: Bytes, image: Image): Pinned<CollationData> {
  const x: UTrie2 | null = uTrie2OpenFromSerialized(UTrie2ValueBits.Bits32, trie);
  if (x === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  data.trie = x;
  const all = imagePart(image, CES) ?? NOTHING;
  const length = all.length;
  const count = Math.trunc(length / 8);
  data.ces = all.subarray(0, count * 8);
  const all2 = imagePart(image, CE32S) ?? NOTHING;
  const length2 = all2.length;
  const count2 = Math.trunc(length2 / 4);
  data.ce32s = all2.subarray(0, count2 * 4);
  const to = Math.trunc(image.indexes.length / 4);
  const x2 = IX_JAMO_CE32S_START < to ? load32(image.indexes, IX_JAMO_CE32S_START * 4) | 0 : -1;
  if (x2 >= 0) {
    if (!(x2 + JAMO_CE32S_LENGTH <= Math.trunc(data.ce32s.length / 4))) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    data.jamoCe32s = bytesViewSlice_U324RangeFromUsize(data.ce32s, [x2, x2]);
  }
  const all3 = imagePart(image, CONTEXTS) ?? NOTHING;
  const length3 = all3.length;
  const count3 = Math.trunc(length3 / 2);
  data.contexts = all3.subarray(0, count3 * 2);
  const bytes: Bytes | null = imagePart(image, UNSAFE_BWD);
  if (bytes !== null) {
    const length4 = bytes.length;
    const count4 = Math.trunc(length4 / 2);
    data.unsafeBackwardSet = unsafeBackwardSet(data.base, bytes.subarray(0, count4 * 2));
  }
  const to2 = Math.trunc(image.indexes.length / 4);
  if ((((IX_OPTIONS < to2 ? load32(image.indexes, IX_OPTIONS * 4) | 0 : -1) >> 16) & 255) === COLLATIONFASTLATIN_VERSION) {
    const bytes2: Bytes | null = imagePart(image, FAST_LATIN_TABLE);
    let x3: Bytes;
    if (bytes2 !== null) {
      const length4 = bytes2.length;
      const count4 = Math.trunc(length4 / 2);
      x3 = fastLatinTable(bytes2.subarray(0, count4 * 2));
    } else {
      const x4: Pinned<CollationData> | null = data.base;
      x3 = x4 !== null ? x4.fastLatinTable : BYTES_VIEW_EMPTY_U162;
    }
    data.fastLatinTable = x3;
  }
  const bytes2: Bytes | null = imagePart(image, SCRIPTS);
  if (bytes2 !== null) {
    const length4 = bytes2.length;
    const count4 = Math.trunc(length4 / 2);
    readScripts(bytes2.subarray(0, count4 * 2), data);
  }
  const lent: Gc<Ref<Pinned<CollationData> | ThrownUErrorCode>> = new Ref<Pinned<CollationData> | ThrownUErrorCode>(data);
  const value = lent.value;
  let x3: Pinned<CollationData>;
  if (!(value instanceof ThrownUErrorCode)) {
    x3 = value;
  } else {
    const code = value.error;
    throw new ThrownUErrorCode(code);
  }
  return x3;
}

export function unsafeBackwardSet(base: Pinned<CollationData> | null, own: Bytes): UnsafeSet {
  let set: Pinned<UnicodeSet>;
  if (base !== null) {
    const x2 = base.unsafeBackwardSet;
    let x: Pinned<UnicodeSet>;
    if (x2.kind === UnsafeSetKind.Own) {
      const set2 = x2.value;
      x = set2;
    } else {
      const set2 = x2.value;
      x = set2;
    }
    let result: Pinned<Vec<u32>> | ThrownUErrorCode;
    try {
      result = pinned(vecCopied<u32>(x.list.all()));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const list = deferOom_VecU32(result) ?? pinned(new Vec<u32>());
    set = pinned(new UnicodeSet(list.moved(), null));
  } else {
    const set2 = pinned(new UnicodeSet(new Vec<u32>(), null));
    unicodeSetAddSerialized_CopiedIterU16(set2, UNSAFE_SERIALIZED_DATA);
    set = set2;
  }
  const to = Math.trunc(own.length / 2);
  const all: Pinned<Vec<u16>> = pinned(new Vec<u16>());
  all.reserve(0 + to);
  for (let i = 0; i < to; i++) {
    all.push(load16(own, i * 2));
  }
  if (!(unicodeSetAddSerialized_MapIterU8s2Fn(set, all.all()) !== null)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return newUnsafeSet(set);
}

export function fastLatinTable(table: Bytes): Bytes {
  const to = Math.trunc(table.length / 2);
  let x: u16;
  if (0 < to) {
    const bytes = cut(table, 0, 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  if (!(x >> 8 === COLLATIONFASTLATIN_VERSION && Math.trunc(table.length / 2) >= (x & 255) + NUM_FAST_CHARS))
    throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return table;
}

export function readScripts(scripts: Bytes, data: Pinned<CollationData>): void {
  const to = Math.trunc(scripts.length / 2);
  let x: u16;
  if (0 < to) {
    const bytes = cut(scripts, 0, 2);
    x = load16(bytes, 0);
  } else {
    x = 0;
  }
  const startsBegin = 1 + x + 16;
  const startsLength = Math.max(Math.trunc(scripts.length / 2) - startsBegin, 0);
  if (!(startsLength >= 3 && startsLength <= MAX_NUM_SCRIPT_RANGES)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  data.numScripts = x;
  data.scriptsIndex = bytesViewSlice_U162RangeUsize(scripts, [1, startsBegin]);
  data.scriptStarts = bytesViewSlice_U162RangeFromUsize(scripts, [startsBegin, startsBegin]);
  const to2 = Math.trunc(data.scriptStarts.length / 2);
  let x2: u16;
  if (0 < to2) {
    const bytes = cut(data.scriptStarts, 0, 2);
    x2 = load16(bytes, 0);
  } else {
    x2 = 0;
  }
  let holds: boolean = x2 === 0;
  if (holds) {
    const to3 = Math.trunc(data.scriptStarts.length / 2);
    let x3: u16;
    if (1 < to3) {
      const bytes = cut(data.scriptStarts, 2, 4);
      x3 = load16(bytes, 0);
    } else {
      x3 = 0;
    }
    holds = x3 === (MERGE_SEPARATOR_BYTE + 1) << 8;
  }
  let holds2: boolean = holds;
  if (holds2) {
    const to3 = Math.trunc(data.scriptStarts.length / 2);
    const at = startsLength - 1;
    let x3: u16;
    if (at < to3) {
      const bytes = cut(data.scriptStarts, at * 2, at * 2 + 2);
      x3 = load16(bytes, 0);
    } else {
      x3 = 0;
    }
    holds2 = x3 === TRAIL_WEIGHT_BYTE << 8;
  }
  let holds3: boolean = holds2;
  if (holds3) {
    const to3 = Math.trunc(data.scriptsIndex.length / 2);
    holds3 = allFrom(0, to3, i => load16(data.scriptsIndex, i * 2) + 1 < startsLength);
  }
  if (!holds3) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
}

export function isAcceptable(info: UDataInfo): boolean {
  let holds: boolean =
    info.size >= 20 && info.isBigEndian === U_IS_BIG_ENDIAN && info.charsetFamily === 0 && isText(unpack4(info.dataFormat), "UCol");
  if (holds) {
    const all = unpack4(info.formatVersion);
    holds = 4 > 0 && all[0] === 5;
  }
  return holds;
}
