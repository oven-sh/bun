// Made by tools/from-rust/bun.sh.
import { ch, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { ThrownUsize } from "../rust/lists.ts";
import { NOTHING, cut, isAsciiLetter, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, orderOfBytes, zeros } from "../rust/buf.ts";
import { pinned, searchBy } from "../rust/vec.ts";
import { LOCID_NAME_INLINE_CAPACITY } from "./constants.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_MISSING_RESOURCE_ERROR } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { AliasData, AliasReplacer, ArrayVecU830 } from "./records.ts";
import { CharstrSpan } from "./records-2.ts";
import { Form } from "./records-3.ts";
import { HashMapU8sCharstrSpan } from "./records-4.ts";
import { LikelySubtags, LocidFields, LocidNameKind, LocidStorageKind, Lsr, MapEntryU8sCharstrSpanKind } from "./records-5.ts";
import type { LocidName, LocidStorage, MapEntryU8sCharstrSpan } from "./records-5.ts";
import { MapOccupiedEntryU8sCharstrSpan, MapVacantEntryU8sCharstrSpan } from "./records-6.ts";
import { SmallChars } from "./records-9.ts";
import { ThrownNulError, ThrownUErrorCode } from "./records-11.ts";
import { BYTES_, BYTES_40, BYTES_ALIAS, BYTES_LANGUAGE } from "./literals.ts";
import { BYTES_METADATA, BYTES_REPLACEMENT, BYTES_SCRIPT, BYTES_SUBDIVISION, BYTES_TERRITORY, BYTES_VARIANT } from "./literals-2.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { SUBTAG_EMPTY_11, SUBTAG_EMPTY_3, SUBTAG_EMPTY_4 } from "./tables-5.ts";
import { BOGUS, KNOWN_LANGUAGES, LOCID_ROOT, SINGLETON } from "./tables-6.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { equalsAliasReplacer } from "./members.ts";
import { charStringsAddInvariant, charStringsGet, smallCharsAdd, smallCharsAddAll, smallCharsDeref } from "./icu-common-charstr.ts";
import { replaceLsr } from "./icu-common-loclikely.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { tryConcat_U8 } from "./model-bun-icu-common.ts";
import { likelySubtagsLoad, likelySubtagsMakeMaximizedLsrFrom } from "./icu-common-loclikelysubtags-2.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import { onceBoxGetOrInitCachingErr_LikelySubtagsFn } from "./icu-common-umutex.ts";
import { icuCommonUlocUlocCanonicalize, ulocimpSetKeywordValue } from "./icu-common-uloc-2.ts";
import { aliasReplacerReplaceScript, aliasReplacerReplaceTerritory, replaceAliases } from "./icu-common-locid-2.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByKey,
  uResourceBundleGetDataStringByKey,
  uResourceBundleGetNextResource,
  uResourceBundleRoot,
} from "./icu-common-uresbund-3.ts";
import { fnsCopyAt_U8 } from "./icu-common-slice-ext.ts";
import { hashMapDefault_U8sCharstrSpanBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";
import { newCString_U8s } from "./model-alloc-ffi.ts";

/** Requires that `name` contains no NUL. */
export function newLocidName(name: Bytes): LocidName {
  if (name.length >= LOCID_NAME_INLINE_CAPACITY) {
    let result: Bytes;
    try {
      result = newCString_U8s(name);
    } catch (e) {
      if (!(e instanceof ThrownNulError)) throw e;
      throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    }
    return { kind: LocidNameKind.Heap, value: result };
  }
  const units: Bytes = zeros(30);
  fnsCopyAt_U8(units, 0, name);
  return { kind: LocidNameKind.Inline, value: pinned(new ArrayVecU830(units.slice(), name.length & 255)) };
}

export function locidNameWithNul(locidName: LocidName): Bytes {
  if (locidName.kind === LocidNameKind.Inline) {
    const name = locidName.value;
    const to = name.length + 1;
    let x: Bytes;
    if (to <= 30) {
      const value: Bytes = cut(name.units, 0, to);
      x = value;
    } else {
      x = NOTHING;
    }
    return x;
  }
  const name = locidName.value;
  return name;
}

export function LOCID_EMPTY(): Pinned<LocidFields> {
  return pinned(
    new LocidFields(
      SUBTAG_EMPTY_11.copy(),
      SUBTAG_EMPTY_4.copy(),
      SUBTAG_EMPTY_3.copy(),
      { kind: LocidNameKind.Inline, value: pinned(new ArrayVecU830(new Uint8Array(30), 0)) },
      null,
      false,
    ),
  );
}

/** Returns the start and the bytes of up to four fields separated by '_'. The last field ends at an '@' or a '.'. */
export function splitFields(fullName: Bytes): [[usize, Bytes], [usize, Bytes], [usize, Bytes], [usize, Bytes]] {
  const fields: Lasting<[usize, Bytes][]> = [
    [0, ALL_LOCALES_TABLE],
    [0, ALL_LOCALES_TABLE],
    [0, ALL_LOCALES_TABLE],
    [0, ALL_LOCALES_TABLE],
  ];
  const rest: Bytes = cstringSplitOnce(fullName, ch("@"))[0];
  let start: usize = 0 as usize;
  let rest2: Bytes | null = rest;
  for (let index = 0; index < 4; index++) {
    const text: Bytes | null = rest2;
    if (text === null) break;
    let field: Bytes;
    let lhs: Bytes;
    let lhs2: Bytes | null;
    if (index < 3) {
      const pair: [Bytes, Bytes | null] = cstringSplitOnce(text, ch("_"));
      lhs = pair[0];
      lhs2 = pair[1];
    } else {
      lhs = text;
      lhs2 = null;
    }
    field = lhs;
    rest2 = lhs2;
    const x: Bytes | null = rest2;
    const next = start;
    const next2: Bytes = x !== null ? field : cstringSplitOnce(field, ch("."))[0];
    fields[index] = [next, next2];
    start += field.length + 1;
  }
  return [fields[0], fields[1], fields[2], fields[3]];
}

/** Applies the aliases of `metadata.res` to the locale that has only a language. */
export function localeCreateCanonical(language: Bytes): LocidStorage {
  "use cold";
  const x: LocidStorage | null = localeInit(cstringSplitOnce(language, 0)[0]);
  const locale: LocidStorage = x !== null ? x : { kind: LocidStorageKind.Constant, value: BOGUS };
  if (!(searchBy(KNOWN_LANGUAGES, x2 => orderOfBytes(x2, language)) instanceof ThrownUsize)) return locale;
  let result: Pinned<SmallChars> | null | ThrownUErrorCode;
  try {
    let x2: Pinned<LocidFields>;
    if (locale.kind === LocidStorageKind.Constant) {
      const fields = locale.value;
      x2 = fields;
    } else {
      const fields = locale.value;
      x2 = fields;
    }
    let x3: Bytes;
    if (x2.language.len <= 11) {
      const value: Bytes = cut(x2.language.bytes, 0, x2.language.len);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    result = replaceAliases(x3);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownUErrorCode) && result !== null) {
    const replaced = result as Pinned<SmallChars>;
    const x2: LocidStorage | null = localeInit(cstringSplitOnce(smallCharsDeref(replaced), 0)[0]);
    return x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
  }
  if (!(result instanceof ThrownUErrorCode) && result === null) return locale;
  return { kind: LocidStorageKind.Constant, value: BOGUS };
}

/** Joins the parts and parses the result. `keywords` is empty or contains a '='. */
export function localeFromParts(language: Bytes, country: Bytes, variant: Bytes, keywords: Bytes): LocidStorage {
  for (;;) {
    const x = variant;
    if (!(x.length >= 1 && x[0] === ch("_"))) break;
    const rest: Bytes = cut(x, 1);
    variant = rest;
  }
  for (;;) {
    const x = variant;
    if (!(x.length >= 1 && x[x.length - 1] === ch("_"))) break;
    const rest: Bytes = cut(x, 0, x.length - 1);
    variant = rest;
  }
  const unlessEmpty = (isEmpty: boolean, separator: Bytes): Bytes => {
    if (isEmpty) return NOTHING;
    return separator;
  };
  let result: Pinned<Buf> | ThrownUErrorCode;
  try {
    result = pinned(
      tryConcat_U8([
        language,
        unlessEmpty(country.length === 0 && variant.length === 0, BYTES_),
        country,
        unlessEmpty(variant.length === 0, BYTES_),
        variant,
        unlessEmpty(keywords.length === 0, BYTES_40),
        keywords,
      ]),
    );
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: LocidStorage;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    const x: LocidStorage | null = localeInit(cstringSplitOnce(result.bytes(), 0)[0]);
    result2 = x !== null ? x : { kind: LocidStorageKind.Constant, value: BOGUS };
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = { kind: LocidStorageKind.Constant, value: BOGUS };
  }
  return result2;
}

export function localeInit(localeId2: Bytes): LocidStorage | null {
  const fullName = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  let result: true | null;
  try {
    icuCommonUlocUlocCanonicalize(localeId2, Form.Name, new SmallCharsAsTextSink(fullName));
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  if (result === null) return null;
  if (smallCharsDeref(fullName).length === 0) {
    return { kind: LocidStorageKind.Constant, value: LOCID_ROOT };
  }
  const x: [[usize, Bytes], [usize, Bytes], [usize, Bytes], [usize, Bytes]] = splitFields(smallCharsDeref(fullName));
  const language: Bytes = x[0][1];
  const second: [usize, Bytes] = x[1];
  const third: [usize, Bytes] = x[2];
  const fourth: [usize, Bytes] = x[3];
  if (language.length > 11 || !(fullName.len < 0x7fffffff)) return null;
  let holds: boolean = second[1].length === 4;
  if (holds) {
    const all = second[1];
    holds = all.every(x2 => isAsciiLetter(x2));
  }
  const isScript = holds;
  let script: Bytes;
  let next: [usize, Bytes];
  let after: [usize, Bytes];
  if (isScript) {
    script = second[1];
    next = third;
    after = fourth;
  } else {
    script = ALL_LOCALES_TABLE;
    next = second;
    after = third;
  }
  const x3 = next[1].length;
  const x2: [Bytes, [usize, Bytes]] = x3 === 0 || x3 === 2 || x3 === 3 ? [next[1], after] : [ALL_LOCALES_TABLE, next];
  const region: Bytes = x2[0];
  const variantBegin = x2[1][0];
  const variant: Bytes = x2[1][1];
  const subtag = pinned(SUBTAG_EMPTY_11.copy());
  const all = subtag.bytes;
  const count = Math.min(11, language.length);
  for (let i = 0; i < count; i++) {
    const byte = language[i];
    all[i] = byte;
    subtag.len = (subtag.len + 1) & 255;
  }
  const x4 = pinned(subtag.copy());
  const subtag2 = pinned(SUBTAG_EMPTY_4.copy());
  const all2 = subtag2.bytes;
  const count2 = Math.min(4, script.length);
  for (let i = 0; i < count2; i++) {
    const byte = script[i];
    all2[i] = byte;
    subtag2.len = (subtag2.len + 1) & 255;
  }
  const x5 = pinned(subtag2.copy());
  const subtag3 = pinned(SUBTAG_EMPTY_3.copy());
  const all3 = subtag3.bytes;
  const count3 = Math.min(3, region.length);
  for (let i = 0; i < count3; i++) {
    const byte = region[i];
    all3[i] = byte;
    subtag3.len = (subtag3.len + 1) & 255;
  }
  const x6 = pinned(subtag3.copy());
  let result2: LocidName | null;
  try {
    result2 = newLocidName(smallCharsDeref(fullName));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  if (result2 === null) return null;
  const fields = pinned(new LocidFields(x4.moved(), x5.moved(), x6.moved(), result2, variant.length !== 0 ? variantBegin : null, false));
  let result3: Pinned<LocidFields> | null;
  try {
    result3 = fields;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = null;
  }
  return result3 !== null ? { kind: LocidStorageKind.Shared, value: result3 } : null;
}

export function localeAddLikelySubtags(locale: Ref<LocidStorage>): void {
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
  replaceLsr(localeGetName(locale.value), sink, (localeId2: Bytes, lsr: Pinned<Lsr>): Pinned<Lsr> => {
    let x2: Bytes;
    if (lsr.language.len <= 11) {
      const value: Bytes = cut(lsr.language.bytes, 0, lsr.language.len);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    const x22: Bytes = x2;
    let holds: boolean = x22.length === 4;
    if (holds) {
      let x3: Bytes;
      if (lsr.script.len <= 4) {
        const value: Bytes = cut(lsr.script.bytes, 0, lsr.script.len);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      holds = x3.length !== 0;
    }
    let holds2: boolean = holds;
    if (!holds2) {
      let x3: Bytes;
      if (lsr.language.len <= 11) {
        const value: Bytes = cut(lsr.language.bytes, 0, lsr.language.len);
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      holds2 = x3.length > 8;
    }
    if (holds2) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const x4 = onceBoxGetOrInitCachingErr_LikelySubtagsFn(SINGLETON, (): Pinned<LikelySubtags> => {
      return pinned(likelySubtagsLoad());
    });
    const x3: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
    return pinned(likelySubtagsMakeMaximizedLsrFrom(x4, x3 !== null ? x3 : { kind: LocidStorageKind.Constant, value: BOGUS }));
  });
  let x2: Pinned<Buf>;
  if (chars2.len <= 64) {
    x2 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
  } else {
    const result = chars2.heap;
    if (result instanceof ThrownUErrorCode) throw result;
    x2 = result;
  }
  const x22: Pinned<Buf> = x2;
  const x: LocidStorage | null = localeInit(cstringSplitOnce(x22.bytes(), 0)[0]);
  locale.value = x !== null ? x : { kind: LocidStorageKind.Constant, value: BOGUS };
  const x5 = locale.value as LocidStorage;
  let x4: Pinned<LocidFields>;
  if (x5.kind === LocidStorageKind.Constant) {
    const fields = x5.value;
    x4 = fields;
  } else {
    const fields = x5.value;
    x4 = fields;
  }
  if (x4.isBogus) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const x3: LocidStorage = locale.value;
}

export function localeGetName(locale: LocidStorage): Bytes {
  "use noinline";
  let x: Pinned<LocidFields>;
  if (locale.kind === LocidStorageKind.Constant) {
    const fields = locale.value;
    x = fields;
  } else {
    const fields = locale.value;
    x = fields;
  }
  const x3 = x.fullName;
  let x2: Bytes;
  if (x3.kind === LocidNameKind.Inline) {
    const name = x3.value;
    let x4: Bytes;
    if (name.length <= 30) {
      const value: Bytes = cut(name.units, 0, name.length);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    x2 = x4;
  } else {
    const name = x3.value;
    x2 = cut(name, 0, name.length - 1);
  }
  return x2;
}

/** Without a '=' after it, an '@' begins a POSIX variant, which is part of the base name. */
export function localeGetBaseName(locale: LocidStorage): Bytes {
  let x: Pinned<LocidFields>;
  if (locale.kind === LocidStorageKind.Constant) {
    const fields = locale.value;
    x = fields;
  } else {
    const fields = locale.value;
    x = fields;
  }
  const x3 = x.fullName;
  let x2: Bytes;
  if (x3.kind === LocidNameKind.Inline) {
    const name = x3.value;
    let x4: Bytes;
    if (name.length <= 30) {
      const value: Bytes = cut(name.units, 0, name.length);
      x4 = value;
    } else {
      x4 = NOTHING;
    }
    x2 = x4;
  } else {
    const name = x3.value;
    x2 = cut(name, 0, name.length - 1);
  }
  const x4: [Bytes, Bytes | null] = cstringSplitOnce(x2, ch("@"));
  if (x4[1] !== null) {
    const baseName: Bytes = x4[0];
    const keywords: Bytes = x4[1]!;
    if (indexOfChar(keywords, ch("=")) !== null) return baseName;
  }
  if (x4[0].length === 0 && x4[1] !== null && x2.length > 16) return ALL_LOCALES_TABLE;
  return x2;
}

/** Removes the keyword if `keyword_value` is empty. */
export function localeSetKeywordValue(locale: Ref<LocidStorage>, keywordName: Bytes, keywordValue: Bytes): void {
  const x3 = locale.value;
  let x2: Pinned<LocidFields>;
  if (x3.kind === LocidStorageKind.Constant) {
    const fields = x3.value;
    x2 = fields;
  } else {
    const fields = x3.value;
    x2 = fields;
  }
  if (x2.isBogus) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const name = pinned(Buf.of(localeGetName(locale.value)));
  ulocimpSetKeywordValue(keywordName, keywordValue, name);
  const x4 = locale.value as LocidStorage;
  let x: Pinned<LocidFields>;
  if (x4.kind === LocidStorageKind.Constant) {
    const fields = x4.value;
    x = fields;
  } else {
    const fields = x4.value;
    x = fields;
  }
  const fields = pinned(
    new LocidFields(x.language.copy(), x.script.copy(), x.region.copy(), newLocidName(name.bytes()), x.variantBegin, x.isBogus),
  );
  locale.value = { kind: LocidStorageKind.Shared, value: fields } as LocidStorage;
}

export function aliasDataLoad(): AliasData {
  const x = entryOpenDirect(null, BYTES_METADATA);
  const alias = pinned(uResourceBundleGetByKey(pinned(uResourceBundleRoot(x, x)), BYTES_ALIAS));
  const read = (kind: Bytes, replacements: Pinned<Buf>): HashMapU8sCharstrSpan => {
    const table = pinned(uResourceBundleGetByKey(alias, kind));
    if (table.size === 0) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
    const aliases: Gc<Ref<HashMapU8sCharstrSpan>> = new Ref<HashMapU8sCharstrSpan>(
      hashMapDefault_U8sCharstrSpanBuildHasherDefaultOneShotHasher(),
    );
    while (table.next < table.size) {
      const entry = pinned(uResourceBundleGetNextResource(table));
      const to = charStringsAddInvariant(replacements, uResourceBundleGetDataStringByKey(entry, BYTES_REPLACEMENT));
      const x2: Bytes | null = entry.key;
      let x3: Bytes | null;
      if (x2 !== null) {
        const value: usize | null = indexOfChar(x2, 0);
        const to2 = value !== null ? value : 0;
        let x4: Bytes;
        if (to2 <= x2.length) {
          const value2: Bytes = cut(x2, 0, to2);
          x4 = value2;
        } else {
          x4 = NOTHING;
        }
        const x42: Bytes = x4;
        x3 = x42;
      } else {
        x3 = null;
      }
      const x32: Bytes | null = x3;
      if (x32 !== null) {
        const from: Bytes = x32 as Bytes;
        let state: u32 = 0;
        state = Math.imul((state ^ from.length) >>> 0, 0x1000193) >>> 0;
        const lent = new Ref<u32>(state);
        oneShotHasherWrite(lent, from);
        state = lent.value;
        const hash: u64 = u64(state);
        const at: usize | null = placesFind_Fn(aliases.value.places, hash, (i: usize): boolean => isSame(aliases.value.keys.room[i], from));
        const x5: MapEntryU8sCharstrSpan =
          at !== null
            ? { kind: MapEntryU8sCharstrSpanKind.Occupied, value: new MapOccupiedEntryU8sCharstrSpan(aliases, at) }
            : { kind: MapEntryU8sCharstrSpanKind.Vacant, value: new MapVacantEntryU8sCharstrSpan(aliases, hash, from) };
        let x4: CharstrSpan | null;
        if (x5.kind === MapEntryU8sCharstrSpanKind.Occupied) {
          const it = x5.value;
          const to2 = it.map;
          const at6 = it.at;
          const old = to2.value.values.room[at6];
          to2.value.values.room[at6] = to;
          x4 = old;
        } else {
          const it = x5.value;
          const to2 = it.map;
          const hash2: u64 = it.hash;
          to2.value.keys.push(it.key);
          to2.value.values.push(to);
          placesAdd(to2.value.places, hash2);
          x4 = null;
        }
        const x42: CharstrSpan | null = x4;
      }
    }
    return aliases.value;
  };
  const replacements = pinned(new Buf());
  const language = read(BYTES_LANGUAGE, replacements);
  const script = read(BYTES_SCRIPT, replacements);
  const territory = read(BYTES_TERRITORY, replacements);
  const room = pinned(new Buf());
  read(BYTES_VARIANT, room);
  const room2 = pinned(new Buf());
  read(BYTES_SUBDIVISION, room2);
  return new AliasData(language, script, territory, replacements.moved());
}

export function joinSubtags(language: Bytes | null, others: [Bytes | null, Bytes | null]): SmallChars {
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  smallCharsAddAll(chars2, language ?? NOTHING);
  for (const subtag of [others[0], others[1]] as const) {
    if (subtag === null) continue;
    if (subtag.length === 0) continue;
    smallCharsAdd(chars2, ch("_"));
    smallCharsAddAll(chars2, subtag);
  }
  return chars2.moved();
}

/** Applies one alias, the most specific kind first, and returns whether there was one. */
export function aliasReplacerReplaceOne(aliasReplacer: Pinned<AliasReplacer>, data: Pinned<AliasData>): boolean {
  "use inline";
  return (
    (aliasReplacer.region !== null && aliasReplacerReplaceLanguage(aliasReplacer, data, aliasReplacer.region)) ||
    aliasReplacerReplaceLanguage(aliasReplacer, data, null) ||
    aliasReplacerReplaceTerritory(aliasReplacer, data) ||
    aliasReplacerReplaceScript(aliasReplacer, data)
  );
}

export function aliasReplacerReplaceLanguage(
  aliasReplacer: Pinned<AliasReplacer>,
  data: Pinned<AliasData>,
  withRegion: Bytes | null,
): boolean {
  const key = pinned(joinSubtags(aliasReplacer.language, [withRegion, null]));
  const result: Bytes = smallCharsDeref(key);
  let state: u32 = 0;
  state = Math.imul((state ^ result.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, result);
  state = lent.value;
  const x: usize | null = placesFind_Fn(data.language.places, u64(state), (i: usize): boolean =>
    isSame(result, data.language.keys.room[i]),
  );
  if (x === null) return false;
  const replacement: Bytes = charStringsGet(data.replacements, data.language.values.room[x]);
  const x2: [Bytes, Bytes | null] = cstringSplitOnce(replacement, ch("_"));
  const language: Bytes = x2[0];
  const rest: Bytes | null = x2[1];
  const x3: [Bytes, Bytes | null] | null = rest !== null ? cstringSplitOnce(rest, ch("_")) : null;
  const second: Bytes | null = x3 !== null ? x3[0] : null;
  const rest2: Bytes | null | undefined = x3 !== null ? x3[1] : undefined;
  let script: Bytes | null;
  let region: Bytes | null;
  if (second !== null && (second.length === 2 || second.length === 3)) {
    script = null;
    region = second;
  } else {
    done2: {
      if (second !== null && second.length === 4) {
        const first = second[0];
        if (isAsciiLetter(first)) {
          script = second;
          region = null;
          break done2;
        }
      }
      script = null;
      region = null;
    }
  }
  const new_ = pinned(
    new AliasReplacer(
      !isText(language, "und") ? language : aliasReplacer.language,
      aliasReplacer.script ?? script,
      withRegion !== null && region === null ? null : (aliasReplacer.region ?? region),
    ),
  );
  let holds: boolean = (rest2 !== undefined ? rest2 : null) !== null;
  if (!holds) {
    const x4: Bytes | null = script ?? region;
    holds = !(x4 === null || second === null ? x4 === null && second === null : isSame(x4, second));
  }
  const hasMore = holds;
  const old = pinned(aliasReplacer.moved());
  aliasReplacer.become(new_);
  return !equalsAliasReplacer(old, new_) || hasMore;
}
