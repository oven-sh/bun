// Made by tools/from-rust/bun.sh.
import { load16, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat, listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { Records } from "../rust/records.ts";
import { MEIJI, NO_ERA } from "./constants-2.ts";
import { U_RESOURCE_TYPE_MISMATCH } from "./constants-3.ts";
import { ArrayVecU831, BinaryHeapReverseU32, Builder } from "./records.ts";
import { EraRules, Eras, Formats } from "./records-3.ts";
import { HashMapVecU8ResultArcNumberFormatUErrorCode } from "./records-4.ts";
import { List } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { Mark } from "./records-6.ts";
import { Opened } from "./records-7.ts";
import type { NumberFormat } from "./records-7.ts";
import { ResourceArray, ResourceValue } from "./records-8.ts";
import { RuleBasedNumberFormat, Rules, SkippedMarks, StringTrieBytesViewU162 } from "./records-9.ts";
import { UResOpenType, UResourceBundle, UStringTrieResult } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0, BYTES_2F, BYTES_AMPMMARKERS, BYTES_AMPMMARKERSABBR } from "./literals.ts";
import { BYTES_RBNFRULES } from "./literals-2.ts";
import { U_ICUDATA_RBNF } from "./tables-3.ts";
import { arrayVecExtend_U831 } from "./icu-common-arrayvec.ts";
import { erasLoad } from "./icu-i18n-erarules.ts";
import { stringTrieNextForCodePoint } from "./icu-common-ucharstrie.ts";
import { placesClear, placesFind_Fn } from "./model-entry.ts";
import { markDefault, skippedMarksIndexMark, skippedMarksIsUnblocked } from "./icu-i18n-collationiterator.ts";
import { listDefault } from "./icu-i18n-dtfmtsym.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { newRules } from "./icu-i18n-rbnf-3.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByIndex, uResourceBundleGetByKeyWithFallback, uResourceBundleGetNextResource } from "./icu-common-uresbund-3.ts";
import { resGetDataString, resourceDataItemAt } from "./icu-common-uresdata.ts";
import { hashMapInsert_VecU8ResultArcNumberFormatUErrorCodeBuildHas2498sj } from "./model-hashbrown-map.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";
import { binaryHeapPop_ReverseU32 } from "./model-alloc-collections.ts";

export function firstMatch(it: Pinned<SkippedMarks>, after: usize, suffixes: StringTrieBytesViewU162): usize {
  const matches = (c: u32): boolean => {
    const lent = new Ref<StringTrieBytesViewU162>(suffixes);
    const result = stringTrieNextForCodePoint(lent, c);
    suffixes = lent.value;
    return result >= UStringTrieResult.FinalValue;
  };
  const from = Math.max(it.indexed, after);
  const end = it.marks.length;
  let index: usize = after;
  while (it.tested < Math.max(end - from, 0) + it.unblocked.length) {
    const at = index;
    let x: Mark;
    if (at < it.marks.length) {
      const value = it.marks.room[at];
      x = value;
    } else {
      x = markDefault();
    }
    index = x.next;
    it.tested = it.tested + 1;
    const at6 = index;
    if (!(at6 < it.marks.length)) return end;
    const mark = it.marks.room[at6];
    if (skippedMarksIsUnblocked(it, mark) && matches(mark.c)) return index;
  }
  for (let index2 = from; index2 < end; index2++) {
    skippedMarksIndexMark(it, index2);
  }
  it.indexed = end as usize;
  it.tested = 0;
  let found: usize = end as usize;
  const all: Lasting<[u32, Pinned<BinaryHeapReverseU32>][]> = it.unblocked.all();
  for (let i = 0; i < all.length; i++) {
    const x = all[i];
    const heap = x[1];
    while (heap.all.length > 0) {
      const index2 = heap.all.room[0];
      if (index2 > after && index2 < it.marks.length && it.marks.room[index2].c === all[i][0]) {
        if (index2 < found && matches(all[i][0])) found = index2 as usize;
        break;
      }
      binaryHeapPop_ReverseU32(heap);
    }
  }
  it.unblocked.retain((given: [u32, Pinned<BinaryHeapReverseU32>]): boolean => {
    const heap = given[1];
    return heap.all.length > 0;
  });
  return found;
}

/** Not all locales used to have abbreviations for the halves of the day. */
export function loadOptional(it: Pinned<Builder>, path: Bytes): List {
  let first: Bytes;
  let second: Bytes;
  if (isText(path, "AmPmMarkersAbbr")) {
    first = BYTES_AMPMMARKERS;
    second = path;
  } else if (isText(path, "AmPmMarkersNarrow")) {
    first = path;
    second = BYTES_AMPMMARKERSABBR;
  } else {
    first = path;
    second = path;
  }
  const first2: Bytes = first;
  const second2: Bytes = second;
  let state: u32 = 0;
  state = Math.imul((state ^ first2.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, first2);
  state = lent.value;
  const x: usize | null = placesFind_Fn(it.data.arrays.places, u64(state), (i: usize): boolean =>
    isSame(first2, it.data.arrays.keys.room[i].bytes()),
  );
  let x2: ResourceArray | null;
  if (x !== null) {
    x2 = it.data.arrays.values.room[x];
  } else {
    let state2: u32 = 0;
    state2 = Math.imul((state2 ^ second2.length) >>> 0, 0x1000193) >>> 0;
    const lent2 = new Ref<u32>(state2);
    oneShotHasherWrite(lent2, second2);
    state2 = lent2.value;
    const x3: usize | null = placesFind_Fn(it.data.arrays.places, u64(state2), (i: usize): boolean =>
      isSame(second2, it.data.arrays.keys.room[i].bytes()),
    );
    x2 = x3 !== null ? it.data.arrays.values.room[x3] : null;
  }
  if (x2 === null) return listDefault();
  const array = x2 as ResourceArray;
  const origin = array.origin;
  const items = array.items;
  const length = items.second;
  const start = it.names.length;
  for (let i = 0; i < length; i++) {
    const result = resourceDataItemAt(origin.entry.data, items, i);
    let result2: Bytes;
    try {
      const x3: Bytes | null = resGetDataString(
        new ResourceValue(origin.entry, origin.validLocaleEntry, result).entry.data,
        new ResourceValue(origin.entry, origin.validLocaleEntry, result).res,
      );
      if (x3 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      const to = Math.trunc(x3.length / 2);
      let x4: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = x3.subarray(0, to2 * 2);
        x4 = units;
      } else {
        x4 = listed([]);
      }
      result2 = x4;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = listed([]);
    }
    it.names.push(result2);
  }
  return new List(start, (it.names.length - start) >>> 0);
}

/** They used to be in arrays. */
export function erasOfWidth(it: Pinned<Builder>, path: Bytes, calendars: Pinned<UResourceBundle>, rules: EraRules): List {
  const list = loadOptional(it, path);
  const all: Lasting<Eras[]> = rules.inherited.all();
  for (const item of all) {
    if (list.start === 0xffffffff) continue;
    let x: Bytes;
    if (item.calType.length <= 31) {
      const value: Bytes = item.calType.units.subarray(0, item.calType.length);
      x = value;
    } else {
      x = NOTHING;
    }
    const names = pinned(uResourceBundleGetByKeyWithFallback(calendars, pinned(concat(x, BYTES_2F, path)).bytes()));
    const from = item.minEra;
    const end = item.starts.length;
    for (let code = from; code < end; code++) {
      const self = pinned(uResourceBundleGetByIndex(names, code)).resource;
      const x2: Bytes | null = resGetDataString(self.entry.data, self.res);
      if (x2 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      const to = Math.trunc(x2.length / 2);
      let x3: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = x2.subarray(0, to2 * 2);
        x3 = units;
      } else {
        x3 = listed([]);
      }
      it.names.room[list.start + code] = x3;
    }
  }
  return list;
}

/** The eras of Japan used to go further back. */
export function eraRulesLoad(calType: Bytes, includeTentativeEra: boolean): EraRules {
  const new_ = pinned(new ArrayVecU831(new Uint8Array(31), 0));
  arrayVecExtend_U831(new_, calType);
  const x: [Pinned<Eras>, Pinned<ArrayVecU831> | null] = erasLoad(new_, includeTentativeEra);
  const own = x[0];
  const x2 = x[1];
  const next: Pinned<ArrayVecU831> | null = x2 === null ? null : pinned(x2.copy());
  const inherited = pinned(new Records<Eras>());
  if (next !== null) {
    const next2 = pinned(next.copy());
    inherited.push(erasLoad(next2, includeTentativeEra)[0]);
  }
  if (isText(calType, "japanese")) {
    own.starts.room.fill(NO_ERA, 0, MEIJI);
    own.starts.room[MEIJI] = 0x74c0a17;
    own.minEra = MEIJI;
  }
  return new EraRules(own, inherited);
}

/** The rules used to be in an array. */
export function ruleBasedNumberFormatNew(locale: LocidStorage, group: Bytes, name: Lasting<u16[]>): RuleBasedNumberFormat {
  const x2: Bytes = localeGetName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const groups = pinned(
    uResourceBundleGetByKeyWithFallback(pinned(openWithType(U_ICUDATA_RBNF, x2, UResOpenType.LocaleDefaultRoot, lent)), BYTES_RBNFRULES),
  );
  const lines = pinned(uResourceBundleGetByKeyWithFallback(groups, group));
  const description = pinned(new Vec<u16>());
  while (lines.next < lines.size) {
    const self = pinned(uResourceBundleGetNextResource(lines)).resource;
    const x: Bytes | null = resGetDataString(self.entry.data, self.res);
    if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
    const to = Math.trunc(x.length / 2);
    let x3: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units: Bytes = x.subarray(0, to2 * 2);
      x3 = units;
    } else {
      x3 = listed([]);
    }
    const to2 = Math.trunc(x3.length / 2);
    for (let i = 0; i < to2; i++) {
      description.push(load16(x3, i * 2));
    }
  }
  const x: [Pinned<Rules>, Pinned<Formats>] = newRules(description, locale, name);
  const rules = x[0];
  const formats = x[1];
  return new RuleBasedNumberFormat(rules, formats);
}

export function replaceOutsideQuotes(pattern: Lasting<u16[]>, from: u8, to: u8): void {
  "use inline";
  let isQuoted: boolean = false as boolean;
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i] === 39) {
      isQuoted = !isQuoted;
    } else if (!isQuoted && pattern[i] === from) {
      pattern[i] = to;
    }
  }
}

export function localeCacheInsert_NumberFormat1000(
  localeCache: Pinned<HashMapVecU8ResultArcNumberFormatUErrorCode>,
  name: Bytes,
  result: NumberFormat | ThrownUErrorCode,
): NumberFormat {
  if (localeCache.keys.length >= 1000) {
    placesClear(localeCache.places);
    localeCache.keys.length = 0;
    localeCache.values.length = 0;
  }
  hashMapInsert_VecU8ResultArcNumberFormatUErrorCodeBuildHas2498sj(localeCache, pinned(Buf.of(name.length === 0 ? BYTES_0 : name)), result);
  if (result instanceof ThrownUErrorCode) throw result;
  return result;
}
