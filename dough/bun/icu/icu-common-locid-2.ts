// Made by tools/from-rust/bun.sh.
import { ch, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isAsciiLetter, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { boxed } from "../rust/pointers.ts";
import { variableForIcu } from "../rust/icu.ts";
import { MAX_CHANGES } from "./constants.ts";
import { STRING_LIMIT } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_INVALID_FORMAT_ERROR } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { AliasData, AliasReplacer } from "./records.ts";
import { Form } from "./records-3.ts";
import { HashMapU8sLocale } from "./records-4.ts";
import { LocidFields, LocidStorageKind } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { SmallChars } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_, BYTES_C, BYTES_EN__US__POSIX } from "./literals.ts";
import { BYTES_NY, BYTES_UND } from "./literals-2.ts";
import { BYTES__ } from "./literals-3.ts";
import {
  BOGUS,
  BY_NAME,
  CORRECTED,
  DEFAULT_LOCALE,
  EN_US_POSIX,
  LOCID_ROOT,
  SINGLETON_DATA,
  UPRV_GET_DEFAULT_LOCALE_ID___Z,
  UPRV_GET_DEFAULT_LOCALE_ID___Z_1,
  UPRV_GET_DEFAULT_LOCALE_ID___Z_2,
} from "./tables-6.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { charStringsGet, smallCharsDeref } from "./icu-common-charstr.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { tryConcat_U8 } from "./model-bun-icu-common.ts";
import { placesFind_Fn } from "./model-entry.ts";
import {
  onceBoxGetOrInitCachingErr_AliasDataFn,
  onceBoxInitialize_AtomicRefLocaleFn,
  onceBoxInitialize_VecU8Fn,
} from "./icu-common-umutex.ts";
import { checkNotDefault, icuCommonUlocUlocCanonicalize } from "./icu-common-uloc-2.ts";
import {
  aliasDataLoad,
  aliasReplacerReplaceOne,
  joinSubtags,
  localeAddLikelySubtags,
  localeGetName,
  localeInit,
} from "./icu-common-locid.ts";
import { staticMapWithReserved_U8sLocaleLocaleAndOptionBoxLocaleFn } from "./icu-common-static-map.ts";
import { hashMapInsert_U8sLocaleBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";
import { indexOf, rsplitOnceChar } from "./core-string-immutable.ts";

export function aliasReplacerReplaceTerritory(aliasReplacer: Pinned<AliasReplacer>, data: Pinned<AliasData>): boolean {
  const x: Bytes | null = aliasReplacer.region;
  let x2: Bytes | null;
  if (x !== null) {
    let state: u32 = 0;
    state = Math.imul((state ^ x.length) >>> 0, 0x1000193) >>> 0;
    const lent = new Ref<u32>(state);
    oneShotHasherWrite(lent, x);
    state = lent.value;
    const x3: usize | null = placesFind_Fn(data.territory.places, u64(state), (i: usize): boolean =>
      isSame(x, data.territory.keys.room[i]),
    );
    x2 = x3 !== null ? charStringsGet(data.replacements, data.territory.values.room[x3]) : null;
  } else {
    x2 = null;
  }
  if (x2 === null) return false;
  const replacement = x2 as Bytes;
  const x3: [Bytes, Bytes | null] = cstringSplitOnce(replacement, ch(" "));
  let region: Bytes = x3[0];
  const others: Bytes | null = x3[1];
  if (others !== null) {
    const language: Bytes = aliasReplacer.language ?? BYTES_UND;
    const script: Bytes = aliasReplacer.script ?? NOTHING;
    if (
      !(language.length === 0 || (language.length >= 2 && language.length <= 8 && language.every(x4 => isAsciiLetter(x4)))) ||
      !(script.length === 0 || (script.length === 4 && script.every(x4 => isAsciiLetter(x4))))
    )
      throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const result = pinned(joinSubtags(language, [script, null]));
    const result2: Bytes = smallCharsDeref(result);
    let x4: LocidStorage;
    if (result2.length > STRING_LIMIT) {
      x4 = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x5: LocidStorage | null = localeInit(cstringSplitOnce(result2, 0)[0]);
      x4 = x5 !== null ? x5 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    let likely: LocidStorage = x4 as LocidStorage;
    const lent = new Ref<LocidStorage>(likely);
    try {
      localeAddLikelySubtags(lent);
    } finally {
      likely = lent.value;
    }
    const x6 = likely as LocidStorage;
    let x5: Pinned<LocidFields>;
    if (x6.kind === LocidStorageKind.Constant) {
      const fields = x6.value;
      x5 = fields;
    } else {
      const fields = x6.value;
      x5 = fields;
    }
    let x7: Bytes;
    if (x5.region.len <= 3) {
      const value: Bytes = cut(x5.region.bytes, 0, x5.region.len);
      x7 = value;
    } else {
      x7 = NOTHING;
    }
    if (x7.length !== 0) {
      const at: usize | null = indexOf(replacement, x7);
      if (at !== null) {
        const to = at + x7.length;
        let x8: Bytes;
        if (at <= to && to <= replacement.length) {
          const value: Bytes = cut(replacement, at, to);
          x8 = value;
        } else {
          x8 = NOTHING;
        }
        region = x8;
      }
    }
  }
  aliasReplacer.region = region;
  return true;
}

export function aliasReplacerReplaceScript(aliasReplacer: Pinned<AliasReplacer>, data: Pinned<AliasData>): boolean {
  const x: Bytes | null = aliasReplacer.script;
  let x2: Bytes | null;
  if (x !== null) {
    let state: u32 = 0;
    state = Math.imul((state ^ x.length) >>> 0, 0x1000193) >>> 0;
    const lent = new Ref<u32>(state);
    oneShotHasherWrite(lent, x);
    state = lent.value;
    const x3: usize | null = placesFind_Fn(data.script.places, u64(state), (i: usize): boolean => isSame(x, data.script.keys.room[i]));
    x2 = x3 !== null ? charStringsGet(data.replacements, data.script.values.room[x3]) : null;
  } else {
    x2 = null;
  }
  aliasReplacer.script = x2 ?? aliasReplacer.script;
  return x2 !== null;
}

/** Returns `None` if no alias applies. ICU4C: locid.cpp, AliasReplacer::replace */
export function replaceAliases(language: Bytes): Pinned<SmallChars> | null {
  const data = onceBoxGetOrInitCachingErr_AliasDataFn(SINGLETON_DATA, (): Pinned<AliasData> => {
    return pinned(aliasDataLoad());
  });
  const replacer = pinned(new AliasReplacer(language.length !== 0 ? language : null, null, null));
  for (let changes = 0; changes < MAX_CHANGES; changes++) {
    if (!aliasReplacerReplaceOne(replacer, data)) {
      const others: Bytes | null = replacer.script;
      const others2: Bytes | null = replacer.region;
      return changes !== 0 ? pinned(joinSubtags(replacer.language, [others, others2])) : null;
    }
  }
  throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
}

/** Returns a locale that is never freed, because `uloc_getDefault` returns a pointer to its name. */
export function internLocale(name: Bytes): LocidStorage {
  const root: LocidStorage = { kind: LocidStorageKind.Constant, value: LOCID_ROOT } as LocidStorage;
  let x: LocidStorage | null;
  if (name.length === 0) {
    x = root;
  } else {
    let state: u32 = 0;
    state = Math.imul((state ^ name.length) >>> 0, 0x1000193) >>> 0;
    const lent = new Ref<u32>(state);
    oneShotHasherWrite(lent, name);
    state = lent.value;
    const x2: usize | null = placesFind_Fn(BY_NAME.places, u64(state), (i: usize): boolean => isSame(name, BY_NAME.keys.room[i]));
    x = x2 !== null ? BY_NAME.values.room[x2] : null;
  }
  if (x !== null) {
    const known: LocidStorage = x as LocidStorage;
    return known;
  }
  const x2: LocidStorage | null = localeInit(cstringSplitOnce(name, 0)[0]);
  const parsed: LocidStorage = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
  if (localeGetName(parsed).length === 0) {
    let x4: Pinned<LocidFields>;
    if (parsed.kind === LocidStorageKind.Constant) {
      const fields = parsed.value;
      x4 = fields;
    } else {
      const fields = parsed.value;
      x4 = fields;
    }
    return x4.isBogus ? { kind: LocidStorageKind.Constant, value: BOGUS } : root;
  }
  const new_: Gc<Ref<LocidStorage>> = boxed<LocidStorage>(parsed);
  let result: [LocidStorage, Gc<Ref<LocidStorage>> | null] | ThrownUErrorCode;
  try {
    result = staticMapWithReserved_U8sLocaleLocaleAndOptionBoxLocaleFn(
      BY_NAME,
      (map: Pinned<HashMapU8sLocale>): [LocidStorage, Gc<Ref<LocidStorage>> | null] => {
        const result2: Bytes = localeGetName(new_.value);
        let state: u32 = 0;
        state = Math.imul((state ^ result2.length) >>> 0, 0x1000193) >>> 0;
        const lent = new Ref<u32>(state);
        oneShotHasherWrite(lent, result2);
        state = lent.value;
        const x4: usize | null = placesFind_Fn(map.places, u64(state), (i: usize): boolean => isSame(result2, map.keys.room[i]));
        if (x4 !== null) {
          const found = map.values.room[x4];
          return [found, new_];
        }
        const key = localeGetName(new_.value);
        const value = new_.value;
        hashMapInsert_U8sLocaleBuildHasherDefaultOneShotHasher(map, key, value);
        return [value, null];
      },
    );
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode) throw result;
  return result[0];
}

/** Fails if either of the two parses would read the default locale (LANG=i-default_IT, LANG=i_default_IT). */
export function hostLocale(): LocidStorage {
  let result: Pinned<Buf> | ThrownUErrorCode;
  try {
    const x2: Pinned<Buf> | null = CORRECTED.value;
    result =
      x2 !== null
        ? x2
        : onceBoxInitialize_VecU8Fn(CORRECTED, (): Pinned<Buf> => {
            const isNotCLocale = (id: Bytes): boolean => !isText(id, "C") && !isText(id, "POSIX");
            const fromVariables = (): Bytes | null => {
              const all: Lasting<Bytes[]> = [
                UPRV_GET_DEFAULT_LOCALE_ID___Z,
                UPRV_GET_DEFAULT_LOCALE_ID___Z_1,
                UPRV_GET_DEFAULT_LOCALE_ID___Z_2,
              ];
              let found: Bytes | null = null;
              for (const item of [
                UPRV_GET_DEFAULT_LOCALE_ID___Z,
                UPRV_GET_DEFAULT_LOCALE_ID___Z_1,
                UPRV_GET_DEFAULT_LOCALE_ID___Z_2,
              ] as const) {
                const item2: Bytes | null = variableForIcu(item);
                if (item2 === null) continue;
                if (item2.length !== 0) {
                  found = item2;
                  break;
                }
              }
              const result2: Bytes | null = found;
              return result2;
            };
            const current: Pinned<Buf> | null = null as Pinned<Buf> | null;
            const x4: Bytes | null = current !== null && isNotCLocale(current.bytes()) ? current.bytes() : null;
            const x5: Bytes | null = x4 !== null ? x4 : fromVariables();
            const posixId: Bytes = x5 ?? BYTES_C;
            const base2: Bytes = cstringSplitOnce(cstringSplitOnce(posixId, ch("."))[0], ch("@"))[0];
            const base: Bytes = (base2.length === 1 && base2[0] === ch("C")) || isText(base2, "POSIX") ? BYTES_EN__US__POSIX : base2;
            const x6: [Bytes, Bytes] | null = rsplitOnceChar(posixId, ch("@"));
            if (x6 === null) return pinned(Buf.of(base));
            const variant: Bytes = x6[1];
            const variant2: Bytes = isText(variant, "nynorsk") ? BYTES_NY : cstringSplitOnce(variant, ch("."))[0];
            const x8: usize | null = indexOfChar(base, ch("_"));
            return pinned(tryConcat_U8([base, x8 !== null ? BYTES_ : BYTES__, variant2]));
          });
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode) throw result;
  const id: Bytes = result.bytes();
  const x = checkNotDefault(id);
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
  icuCommonUlocUlocCanonicalize(id, Form.Canonical, sink);
  let x3: Pinned<Buf>;
  if (chars2.len <= 64) {
    x3 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
  } else {
    const result2 = chars2.heap;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x3 = result2;
  }
  const x2 = checkNotDefault(x3.bytes());
  return internLocale(x3.bytes());
}

export function initDefaultLocale(): LocidStorage {
  "use cold";
  let result: Gc<Ref<Gc<Ref<LocidStorage>> | null>> | ThrownUErrorCode;
  try {
    const x: Gc<Ref<Gc<Ref<LocidStorage>> | null>> | null = DEFAULT_LOCALE.value;
    result =
      x !== null
        ? x
        : onceBoxInitialize_AtomicRefLocaleFn(DEFAULT_LOCALE, (): Gc<Ref<LocidStorage>> | null => {
            let result2: LocidStorage;
            try {
              result2 = hostLocale();
            } catch (e) {
              if (!(e instanceof ThrownUErrorCode)) throw e;
              result2 = EN_US_POSIX;
            }
            const result22: LocidStorage = result2;
            return boxed<LocidStorage>(result22);
          });
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  return !(result instanceof ThrownUErrorCode) ? result.value!.value : EN_US_POSIX;
}
