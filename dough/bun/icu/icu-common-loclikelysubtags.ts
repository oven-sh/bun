// Made by tools/from-rust/bun.sh.
import { load16, load32, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, listed } from "../rust/buf.ts";
import { Vec, madeTimes, pinned } from "../rust/vec.ts";
import { REGION_INDEX_LIMIT } from "./constants-2.ts";
import {
  URES_BINARY,
  URES_INT_VECTOR,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INVALID_FORMAT_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
  U_MISSING_RESOURCE_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { CharstrSpan, Code11Kind, Code3Kind } from "./records-2.ts";
import type { Code11, Code3 } from "./records-2.ts";
import { HashMapSubtag11Code11, HashMapSubtag3Code3 } from "./records-4.ts";
import type { Items } from "./records-4.ts";
import { Lsr, MapEntrySubtag11Code11Kind, MapEntrySubtag3Code3Kind } from "./records-5.ts";
import type { MapEntrySubtag11Code11, MapEntrySubtag3Code3 } from "./records-5.ts";
import {
  MapOccupiedEntrySubtag11Code11,
  MapOccupiedEntrySubtag3Code3,
  MapVacantEntrySubtag11Code11,
  MapVacantEntrySubtag3Code3,
  MaximizedLsr,
} from "./records-6.ts";
import { ResourceArray, ResourceTable, ResourceValue } from "./records-8.ts";
import { Subtag11, Subtag3, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_DISTANCES } from "./literals.ts";
import { BYTES_MATCH, BYTES_PARADIGMNUM, BYTES_PARTITIONS, BYTES_REGIONTOPARTITIONS, BYTES_TRIE } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { SUBTAG_EMPTY_11, SUBTAG_EMPTY_3, SUBTAG_EMPTY_4 } from "./tables-5.ts";
import { equalsSubtag11, equalsSubtag3, filled27Boolean } from "./members.ts";
import { charStringsAddInvariant, charStringsGet, charstrSpanDefault } from "./icu-common-charstr.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import { subtagDefault_11, subtagDefault_3, subtagDefault_4 } from "./icu-common-uloc.ts";
import { uResourceBundleGetByKeyWithFallback } from "./icu-common-uresbund-3.ts";
import { resGetDataString, resourceDataItemAt } from "./icu-common-uresdata.ts";
import { resourceTableGet, resourceValueGetArray, resourceValueGetTable, resourceValuePayload } from "./icu-common-uresdata-2.ts";
import {
  hashMapDefault_Subtag11Code11BuildHasherDefaultOneShotHasher,
  hashMapDefault_Subtag3Code3BuildHasherDefaultOneShotHasher,
} from "./model-hashbrown-map.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function lsrDefault(): Lsr {
  "use inline";
  return new Lsr(subtagDefault_11(), subtagDefault_4(), subtagDefault_3());
}

export function maximizedLsrDefault(): MaximizedLsr {
  "use inline";
  return new MaximizedLsr(lsrDefault(), false, null, null);
}

export function newMaximizedLsr(language: Bytes, script: Bytes, region: Bytes): MaximizedLsr {
  const lsr = pinned(maximizedLsrDefault());
  maximizedLsrSetLanguage(lsr, language);
  maximizedLsrSetScript(lsr, script);
  maximizedLsrSetRegion(lsr, region);
  return lsr.moved();
}

export function maximizedLsrSetLanguage(maximizedLsr: Pinned<MaximizedLsr>, language: Bytes): void {
  const subtag = pinned(SUBTAG_EMPTY_11.copy());
  const all = subtag.bytes;
  const count = Math.min(11, language.length);
  for (let i = 0; i < count; i++) {
    const byte = language[i];
    all[i] = byte;
    subtag.len = (subtag.len + 1) & 255;
  }
  maximizedLsr.short.language.become(subtag);
  maximizedLsr.hasLongLanguage = language.length > 11;
}

export function maximizedLsrSetScript(maximizedLsr: Pinned<MaximizedLsr>, script: Bytes): void {
  const subtag = pinned(SUBTAG_EMPTY_4.copy());
  const all = subtag.bytes;
  const count = Math.min(4, script.length);
  for (let i = 0; i < count; i++) {
    const byte = script[i];
    all[i] = byte;
    subtag.len = (subtag.len + 1) & 255;
  }
  maximizedLsr.short.script.become(subtag);
  maximizedLsr.longScript = script.length > 4 ? script : null;
}

export function maximizedLsrSetRegion(maximizedLsr: Pinned<MaximizedLsr>, region: Bytes): void {
  const subtag = pinned(SUBTAG_EMPTY_3.copy());
  const all = subtag.bytes;
  const count = Math.min(3, region.length);
  for (let i = 0; i < count; i++) {
    const byte = region[i];
    all[i] = byte;
    subtag.len = (subtag.len + 1) & 255;
  }
  maximizedLsr.short.region.become(subtag);
  maximizedLsr.longRegion = region.length > 3 ? region : null;
}

export function maximizedLsrIsEmpty(maximizedLsr: Pinned<MaximizedLsr>): boolean {
  const short = maximizedLsr.short;
  let x: Bytes;
  if (short.language.len <= 11) {
    const value: Bytes = cut(short.language.bytes, 0, short.language.len);
    x = value;
  } else {
    x = NOTHING;
  }
  let holds: boolean = x.length === 0;
  if (holds) {
    let x2: Bytes;
    if (short.script.len <= 4) {
      const value: Bytes = cut(short.script.bytes, 0, short.script.len);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    holds = x2.length === 0;
  }
  let holds2: boolean = holds;
  if (holds2) {
    let x2: Bytes;
    if (short.region.len <= 3) {
      const value: Bytes = cut(short.region.bytes, 0, short.region.len);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    holds2 = x2.length === 0;
  }
  return holds2;
}

/** Fails if a subtag is too long. ICU4C: loclikely.cpp, createTagStringWithAlternates */
export function maximizedLsrIntoLsr(maximizedLsr: Pinned<MaximizedLsr>): Lsr {
  "use inline";
  if (maximizedLsr.hasLongLanguage || (maximizedLsr.longScript ?? maximizedLsr.longRegion) !== null)
    throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return maximizedLsr.short.moved();
}

/** For the linked data, in which each code is short and invariant. */
export function readSubtag_11(value: ResourceValue): Subtag11 {
  const x: Bytes | null = resGetDataString(value.entry.data, value.res);
  if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  const to = Math.trunc(x.length / 2);
  let x2: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units: Bytes = x.subarray(0, to2 * 2);
    x2 = units;
  } else {
    x2 = listed([]);
  }
  const to2 = Math.trunc(x2.length / 2);
  const subtag = pinned(SUBTAG_EMPTY_11.copy());
  const all = subtag.bytes;
  const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  for (let i = 0; i < to2; i++) {
    const u = load16(x2, i * 2);
    const at = u >>> 5;
    const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
    if (item === 0) break;
    all2.push(item);
  }
  const all3 = all2;
  const all4: Lasting<u8[]> = all3.all();
  const count = Math.min(11, all4.length);
  for (let i = 0; i < count; i++) {
    const byte = all4[i];
    all[i] = byte;
    subtag.len = (subtag.len + 1) & 255;
  }
  return subtag.copy();
}

/** For the linked data, in which each code is short and invariant. */
export function readSubtag_3(value: ResourceValue): Subtag3 {
  const x: Bytes | null = resGetDataString(value.entry.data, value.res);
  if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  const to = Math.trunc(x.length / 2);
  let x2: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units: Bytes = x.subarray(0, to2 * 2);
    x2 = units;
  } else {
    x2 = listed([]);
  }
  const to2 = Math.trunc(x2.length / 2);
  const subtag = pinned(SUBTAG_EMPTY_3.copy());
  const all = subtag.bytes;
  const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  for (let i = 0; i < to2; i++) {
    const u = load16(x2, i * 2);
    const at = u >>> 5;
    const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
    if (item === 0) break;
    all2.push(item);
  }
  const all3 = all2;
  const all4: Lasting<u8[]> = all3.all();
  const count = Math.min(3, all4.length);
  for (let i = 0; i < count; i++) {
    const byte = all4[i];
    all[i] = byte;
    subtag.len = (subtag.len + 1) & 255;
  }
  return subtag.copy();
}

export function readCode_11(value: ResourceValue, strings: Pinned<Buf>): Code11 {
  "use cold";
  const x: Bytes | null = resGetDataString(value.entry.data, value.res);
  if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  const span = charStringsAddInvariant(strings, x);
  const code: Bytes = charStringsGet(strings, span);
  let x2: Code11;
  if (code.length > 11) {
    x2 = { kind: Code11Kind.Long, value: span };
  } else {
    const subtag = pinned(SUBTAG_EMPTY_11.copy());
    const all = subtag.bytes;
    const count = Math.min(11, code.length);
    for (let i = 0; i < count; i++) {
      const byte = code[i];
      all[i] = byte;
      subtag.len = (subtag.len + 1) & 255;
    }
    x2 = { kind: Code11Kind.Short, value: pinned(subtag.copy()) };
  }
  return x2;
}

export function readCode_3(value: ResourceValue, strings: Pinned<Buf>): Code3 {
  "use cold";
  const x: Bytes | null = resGetDataString(value.entry.data, value.res);
  if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
  const span = charStringsAddInvariant(strings, x);
  const code: Bytes = charStringsGet(strings, span);
  let x2: Code3;
  if (code.length > 3) {
    x2 = { kind: Code3Kind.Long, value: span };
  } else {
    const subtag = pinned(SUBTAG_EMPTY_3.copy());
    const all = subtag.bytes;
    const count = Math.min(3, code.length);
    for (let i = 0; i < count; i++) {
      const byte = code[i];
      all[i] = byte;
      subtag.len = (subtag.len + 1) & 255;
    }
    x2 = { kind: Code3Kind.Short, value: pinned(subtag.copy()) };
  }
  return x2;
}

/** Reads an array in which each alias is followed by its canonical form. No locale has a long alias. */
export function readAliases_11(
  likely: Pinned<ResourceTable>,
  key: Bytes,
  searchesFiles2: boolean,
  strings: Pinned<Buf>,
): HashMapSubtag11Code11 {
  const aliases: Gc<Ref<HashMapSubtag11Code11>> = new Ref<HashMapSubtag11Code11>(
    hashMapDefault_Subtag11Code11BuildHasherDefaultOneShotHasher(),
  );
  const pairs: ResourceValue | null = resourceTableGet(likely, key);
  if (pairs === null) return aliases.value;
  const pairs2 = resourceValueGetArray(pairs);
  const x2 = pairs2.items;
  const length = x2.second;
  if (!(length % 2 === 0)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const origin = pairs2.origin;
  const items = pairs2.items as Items;
  const length3 = items.second;
  const all: Pinned<Vec<ResourceValue>> = pinned(new Vec<ResourceValue>());
  all.reserve(0 + length3);
  for (let i = 0; i < length3; i++) {
    all.push(new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i)));
  }
  let items2: Lasting<ResourceValue[]> = all.all();
  for (;;) {
    const left: Lasting<ResourceValue[]> = items2;
    if (left.length > 0) items2 = subarray(left, 1);
    const x: ResourceValue | null = left.length > 0 ? left[0] : null;
    const left2: Lasting<ResourceValue[]> = items2;
    if (left2.length > 0) items2 = subarray(left2, 1);
    if (!(x !== null && left2.length > 0)) break;
    const canonical = left2[0];
    if (!searchesFiles2) {
      const canonical2: Code11 = { kind: Code11Kind.Short, value: pinned(readSubtag_11(canonical)) } as Code11;
      const key2 = pinned(readSubtag_11(x));
      let state: u32 = 0;
      let x5: Bytes;
      if (key2.len <= 11) {
        const value: Bytes = cut(key2.bytes, 0, key2.len);
        x5 = value;
      } else {
        x5 = NOTHING;
      }
      state = Math.imul((state ^ x5.length) >>> 0, 0x1000193) >>> 0;
      const lent = new Ref<u32>(state);
      oneShotHasherWrite(lent, x5);
      state = lent.value;
      const hash: u64 = u64(state);
      const at: usize | null = placesFind_Fn(aliases.value.places, hash, (i: usize): boolean =>
        equalsSubtag11(aliases.value.keys.room[i], key2),
      );
      const x6: MapEntrySubtag11Code11 =
        at !== null
          ? { kind: MapEntrySubtag11Code11Kind.Occupied, value: new MapOccupiedEntrySubtag11Code11(aliases, at) }
          : { kind: MapEntrySubtag11Code11Kind.Vacant, value: pinned(new MapVacantEntrySubtag11Code11(aliases, hash, key2.moved())) };
      let x4: Code11 | null;
      if (x6.kind === MapEntrySubtag11Code11Kind.Occupied) {
        const it = x6.value;
        const to = it.map;
        const at6 = it.at;
        const old = to.value.values.room[at6];
        to.value.values.room[at6] = canonical2;
        x4 = old;
      } else {
        const it = x6.value;
        const to = it.map;
        const hash2: u64 = it.hash;
        to.value.keys.push(it.key.copy());
        to.value.values.push(canonical2);
        placesAdd(to.value.places, hash2);
        x4 = null;
      }
    } else {
      const x4: Code11 = readCode_11(x, strings);
      const canonical2: Code11 = readCode_11(canonical, strings);
      if (x4.kind === Code11Kind.Short) {
        const alias = pinned(x4.value.copy());
        const key2 = pinned(alias.copy());
        let state: u32 = 0;
        let x6: Bytes;
        if (key2.len <= 11) {
          const value: Bytes = cut(key2.bytes, 0, key2.len);
          x6 = value;
        } else {
          x6 = NOTHING;
        }
        state = Math.imul((state ^ x6.length) >>> 0, 0x1000193) >>> 0;
        const lent = new Ref<u32>(state);
        oneShotHasherWrite(lent, x6);
        state = lent.value;
        const hash: u64 = u64(state);
        const at: usize | null = placesFind_Fn(aliases.value.places, hash, (i: usize): boolean =>
          equalsSubtag11(aliases.value.keys.room[i], key2),
        );
        const x7: MapEntrySubtag11Code11 =
          at !== null
            ? { kind: MapEntrySubtag11Code11Kind.Occupied, value: new MapOccupiedEntrySubtag11Code11(aliases, at) }
            : { kind: MapEntrySubtag11Code11Kind.Vacant, value: pinned(new MapVacantEntrySubtag11Code11(aliases, hash, key2.moved())) };
        let x5: Code11 | null;
        if (x7.kind === MapEntrySubtag11Code11Kind.Occupied) {
          const it = x7.value;
          const to = it.map;
          const at6 = it.at;
          const old = to.value.values.room[at6];
          to.value.values.room[at6] = canonical2 as Code11;
          x5 = old;
        } else {
          const it = x7.value;
          const to = it.map;
          const hash2: u64 = it.hash;
          to.value.keys.push(it.key.copy());
          to.value.values.push(canonical2);
          placesAdd(to.value.places, hash2);
          x5 = null;
        }
      }
    }
  }
  return aliases.value;
}

/** Reads an array in which each alias is followed by its canonical form. No locale has a long alias. */
export function readAliases_3(
  likely: Pinned<ResourceTable>,
  key: Bytes,
  searchesFiles2: boolean,
  strings: Pinned<Buf>,
): HashMapSubtag3Code3 {
  const aliases: Gc<Ref<HashMapSubtag3Code3>> = new Ref<HashMapSubtag3Code3>(hashMapDefault_Subtag3Code3BuildHasherDefaultOneShotHasher());
  const pairs: ResourceValue | null = resourceTableGet(likely, key);
  if (pairs === null) return aliases.value;
  const pairs2 = resourceValueGetArray(pairs);
  const x2 = pairs2.items;
  const length = x2.second;
  if (!(length % 2 === 0)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const origin = pairs2.origin;
  const items = pairs2.items as Items;
  const length3 = items.second;
  const all: Pinned<Vec<ResourceValue>> = pinned(new Vec<ResourceValue>());
  all.reserve(0 + length3);
  for (let i = 0; i < length3; i++) {
    all.push(new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i)));
  }
  let items2: Lasting<ResourceValue[]> = all.all();
  for (;;) {
    const left: Lasting<ResourceValue[]> = items2;
    if (left.length > 0) items2 = subarray(left, 1);
    const x: ResourceValue | null = left.length > 0 ? left[0] : null;
    const left2: Lasting<ResourceValue[]> = items2;
    if (left2.length > 0) items2 = subarray(left2, 1);
    if (!(x !== null && left2.length > 0)) break;
    const canonical = left2[0];
    if (!searchesFiles2) {
      const canonical2: Code3 = { kind: Code3Kind.Short, value: pinned(readSubtag_3(canonical)) } as Code3;
      const key2 = pinned(readSubtag_3(x));
      let state: u32 = 0;
      let x5: Bytes;
      if (key2.len <= 3) {
        const value: Bytes = cut(key2.bytes, 0, key2.len);
        x5 = value;
      } else {
        x5 = NOTHING;
      }
      state = Math.imul((state ^ x5.length) >>> 0, 0x1000193) >>> 0;
      const lent = new Ref<u32>(state);
      oneShotHasherWrite(lent, x5);
      state = lent.value;
      const hash: u64 = u64(state);
      const at: usize | null = placesFind_Fn(aliases.value.places, hash, (i: usize): boolean =>
        equalsSubtag3(aliases.value.keys.room[i], key2),
      );
      const x6: MapEntrySubtag3Code3 =
        at !== null
          ? { kind: MapEntrySubtag3Code3Kind.Occupied, value: new MapOccupiedEntrySubtag3Code3(aliases, at) }
          : { kind: MapEntrySubtag3Code3Kind.Vacant, value: pinned(new MapVacantEntrySubtag3Code3(aliases, hash, key2.moved())) };
      let x4: Code3 | null;
      if (x6.kind === MapEntrySubtag3Code3Kind.Occupied) {
        const it = x6.value;
        const to = it.map;
        const at6 = it.at;
        const old = to.value.values.room[at6];
        to.value.values.room[at6] = canonical2;
        x4 = old;
      } else {
        const it = x6.value;
        const to = it.map;
        const hash2: u64 = it.hash;
        to.value.keys.push(it.key.copy());
        to.value.values.push(canonical2);
        placesAdd(to.value.places, hash2);
        x4 = null;
      }
    } else {
      const x4: Code3 = readCode_3(x, strings);
      const canonical2: Code3 = readCode_3(canonical, strings);
      if (x4.kind === Code3Kind.Short) {
        const alias = pinned(x4.value.copy());
        const key2 = pinned(alias.copy());
        let state: u32 = 0;
        let x6: Bytes;
        if (key2.len <= 3) {
          const value: Bytes = cut(key2.bytes, 0, key2.len);
          x6 = value;
        } else {
          x6 = NOTHING;
        }
        state = Math.imul((state ^ x6.length) >>> 0, 0x1000193) >>> 0;
        const lent = new Ref<u32>(state);
        oneShotHasherWrite(lent, x6);
        state = lent.value;
        const hash: u64 = u64(state);
        const at: usize | null = placesFind_Fn(aliases.value.places, hash, (i: usize): boolean =>
          equalsSubtag3(aliases.value.keys.room[i], key2),
        );
        const x7: MapEntrySubtag3Code3 =
          at !== null
            ? { kind: MapEntrySubtag3Code3Kind.Occupied, value: new MapOccupiedEntrySubtag3Code3(aliases, at) }
            : { kind: MapEntrySubtag3Code3Kind.Vacant, value: pinned(new MapVacantEntrySubtag3Code3(aliases, hash, key2.moved())) };
        let x5: Code3 | null;
        if (x7.kind === MapEntrySubtag3Code3Kind.Occupied) {
          const it = x7.value;
          const to = it.map;
          const at6 = it.at;
          const old = to.value.values.room[at6];
          to.value.values.room[at6] = canonical2 as Code3;
          x5 = old;
        } else {
          const it = x7.value;
          const to = it.map;
          const hash2: u64 = it.hash;
          to.value.keys.push(it.key.copy());
          to.value.values.push(canonical2);
          placesAdd(to.value.places, hash2);
          x5 = null;
        }
      }
    }
  }
  return aliases.value;
}

/** An entry has the script code in the high byte, then two digits for the region and three for the language. */
export function languageDigits(encoded: i32): usize {
  "use inline";
  return (encoded & 0xffffff) % 19683;
}

export function regionDigits(encoded: i32): usize {
  "use inline";
  return (0 + Math.trunc((encoded & 0xffffff) / 19683)) % 729;
}

export function checkLsrNumbers(numbers: Bytes, m49Array: ResourceArray, m49: Lasting<CharstrSpan[]>, strings: Pinned<Buf>): void {
  const hasMet: Lasting<boolean[]> = filled27Boolean(false);
  const to = Math.trunc(numbers.length / 4);
  for (let i = 0; i < to; i++) {
    const item = load32(numbers, i * 4) | 0;
    if (!!(item === 0 || item === 1)) continue;
    const language = languageDigits(item);
    const region = regionDigits(item);
    if (language % 27 === 0 || (0 + Math.trunc(language / 27)) % 27 === 0) throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
    if (region < 27 && region < 27) {
      const old = hasMet[region];
      hasMet[region] = true as boolean;
      if (!old) {
        const x2 = m49Array.items;
        const length = x2.second;
        if (!(region < length)) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
        const text: ResourceValue = new ResourceValue(
          m49Array.origin.entry,
          m49Array.origin.validLocaleEntry,
          resourceDataItemAt(m49Array.origin.entry.data, m49Array.items, region),
        );
        const x: Bytes | null = resGetDataString(text.entry.data, text.res);
        if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
        const next = charStringsAddInvariant(strings, x);
        m49[region] = next;
      }
    } else if (region % 27 === 0) {
      throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
    }
  }
}

/** Nothing reads the table `match`, but there are no likely subtags if it is malformed. */
export function checkMatch(langInfo: Pinned<UResourceBundle>, m49Array: ResourceArray): void {
  let result: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    result = pinned(uResourceBundleGetByKeyWithFallback(langInfo, BYTES_MATCH));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode && result.error === 2) return;
  const result2 = result as Pinned<UResourceBundle> | ThrownUErrorCode;
  if (result2 instanceof ThrownUErrorCode) throw result2;
  const table = resourceValueGetTable(result2.resource);
  const strings = pinned(new Buf());
  const trie: ResourceValue | null = resourceTableGet(table, BYTES_TRIE);
  if (trie !== null) resourceValuePayload(trie, URES_BINARY, 1);
  const partitions: ResourceValue | null = resourceTableGet(table, BYTES_REGIONTOPARTITIONS);
  if (partitions !== null && resourceValuePayload(partitions, URES_BINARY, 1).length < REGION_INDEX_LIMIT)
    throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const partitions2: ResourceValue | null = resourceTableGet(table, BYTES_PARTITIONS);
  if (partitions2 !== null) {
    const self = resourceValueGetArray(partitions2);
    const origin = self.origin;
    const items = self.items;
    const length = items.second;
    for (let i = 0; i < length; i++) {
      const partition = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
      const x: Bytes | null = resGetDataString(partition.entry.data, partition.res);
      if (x === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
      charStringsAddInvariant(strings, x);
    }
  }
  const paradigms: ResourceValue | null = resourceTableGet(table, BYTES_PARADIGMNUM);
  if (paradigms !== null) {
    const x: Bytes = resourceValuePayload(paradigms, URES_INT_VECTOR, 4);
    const length = x.length;
    const count = Math.trunc(length / 4);
    const numbers: Bytes = x.subarray(0, count * 4);
    const room: Lasting<CharstrSpan[]> = madeTimes<CharstrSpan>(27, (): CharstrSpan => charstrSpanDefault());
    checkLsrNumbers(numbers, m49Array, room, strings);
  }
  const distances: ResourceValue | null = resourceTableGet(table, BYTES_DISTANCES);
  if (distances !== null) {
    const x: Bytes = resourceValuePayload(distances, URES_INT_VECTOR, 4);
    const length = x.length;
    const count = Math.trunc(length / 4);
    if (count < 4) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  }
}
