// Made by tools/from-rust/bun.sh.
import { load16 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { indexOfChar, listed, zeros } from "../rust/buf.ts";
import { Vec, pinned, vecCopied } from "../rust/vec.ts";
import { boxed } from "../rust/pointers.ts";
import { CREATE_INSTANCE_FOR_LOCALE_CAPACITY, MAX_NAME_LENGTH } from "./constants.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { DynStringEnumeration } from "./abstract.ts";
import { ArrayVecU89 } from "./records.ts";
import { CheckedArraySinkU8, CodePoints } from "./records-2.ts";
import type { LocidStorage } from "./records-5.ts";
import { NumberingSystem, NumsysNameEnumeration, Opened } from "./records-7.ts";
import { ResourceValue } from "./records-8.ts";
import { UResOpenType, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_ALGORITHMIC, BYTES_DEFAULT, BYTES_DESC } from "./literals.ts";
import { BYTES_NATIVE, BYTES_NUMBERELEMENTS, BYTES_NUMBERS, BYTES_RADIX } from "./literals-2.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { LATIN_DIGITS, LATN, NUMBERING_SYSTEMS } from "./tables-3.ts";
import { SUBTAG_EMPTY_96 } from "./tables-5.ts";
import { GET_AVAILABLE_NAMES_NAMES } from "./tables-6.ts";
import { CheckedArraySinkU8AsTextSink, NumsysNameEnumerationAsStringEnumeration } from "./behind.ts";
import { codePointsNext } from "./icu-common-utf16.ts";
import { arrayVecExtend_U89 } from "./icu-common-arrayvec.ts";
import { ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { entryOpenDirect, openWithType } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByKey,
  uResourceBundleGetDataStringByKey,
  uResourceBundleGetNextResource,
  uResourceBundleRoot,
} from "./icu-common-uresbund-3.ts";
import { uResourceBundleGetStringByKeyWithFallback } from "./icu-common-uresbund-4.ts";
import { resourceTableGet, resourceValueGetInt, resourceValueGetTable } from "./icu-common-uresdata-2.ts";

export function numberingSystemCreateInstanceForLocale(locale: LocidStorage): NumberingSystem {
  const keyword: Bytes = zeros(96);
  const sink: Gc<Ref<CheckedArraySinkU8>> = new Ref<CheckedArraySinkU8>(new CheckedArraySinkU8(keyword, 0));
  let result: true | ThrownUErrorCode;
  try {
    ulocimpGetKeywordValueTo(localeGetName(locale), BYTES_NUMBERS, new CheckedArraySinkU8AsTextSink(sink));
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let result2: true | null;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  const length: usize | null = result2 !== null ? sink.value.length : null;
  const length2: usize | null = length !== null && length < CREATE_INSTANCE_FOR_LOCALE_CAPACITY ? length : null;
  let x2: Bytes;
  if (length2 !== null) {
    let x3: Bytes;
    if (length2 <= 96) {
      const value: Bytes = cut(keyword, 0, length2);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    x2 = x3;
  } else {
    x2 = ALL_LOCALES_TABLE;
  }
  let x: Bytes;
  if (x2.length === 0) {
    x = BYTES_DEFAULT;
  } else if (isText(x2, "default") || isText(x2, "native") || isText(x2, "traditional") || isText(x2, "finance")) {
    x = x2;
  } else {
    return numberingSystemCreateInstanceByName(x2);
  }
  let kind: Bytes = x;
  let result3: Pinned<UResourceBundle> | null;
  try {
    const x4: Bytes = localeGetName(locale);
    const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
    result3 = pinned(openWithType(null, x4, UResOpenType.LocaleDefaultRoot, lent));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = null;
  }
  let x3: Pinned<UResourceBundle> | null;
  if (result3 !== null) {
    let result4: Pinned<UResourceBundle> | null;
    try {
      result4 = pinned(uResourceBundleGetByKey(result3, BYTES_NUMBERELEMENTS));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result4 = null;
    }
    x3 = result4;
  } else {
    x3 = null;
  }
  for (;;) {
    let x4: Bytes | null;
    if (x3 !== null) {
      let result4: Bytes | null;
      try {
        result4 = uResourceBundleGetStringByKeyWithFallback(x3, kind);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result4 = null;
      }
      x4 = result4;
    } else {
      x4 = null;
    }
    let x5: Bytes | null;
    if (x4 !== null) {
      const to = Math.trunc(x4.length / 2);
      let x6: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = x4.subarray(0, to2 * 2);
        x6 = units;
      } else {
        x6 = listed([]);
      }
      const x7 = Math.trunc(x6.length / 2);
      x5 = x7 >= 1 && x7 < CREATE_INSTANCE_FOR_LOCALE_CAPACITY ? x4 : null;
    } else {
      x5 = null;
    }
    if (x5 !== null) {
      const name: Bytes = x5 as Bytes;
      const to = Math.trunc(name.length / 2);
      let x6: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = name.subarray(0, to2 * 2);
        x6 = units;
      } else {
        x6 = listed([]);
      }
      const to2 = Math.trunc(x6.length / 2);
      const subtag = pinned(SUBTAG_EMPTY_96.copy());
      const all = subtag.bytes;
      const all2: Pinned<Vec<u8>> = pinned(new Vec<u8>());
      for (let i = 0; i < to2; i++) {
        const u = load16(x6, i * 2);
        const at = u >>> 5;
        const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
        if (item === 0) break;
        all2.push(item);
      }
      const all3 = all2;
      const all4: Lasting<u8[]> = all3.all();
      const count = Math.min(96, all4.length);
      for (let i = 0; i < count; i++) {
        const byte = all4[i];
        all[i] = byte;
        subtag.len = (subtag.len + 1) & 255;
      }
      const name2 = pinned(subtag.copy());
      let x7: Bytes;
      if (name2.len <= 96) {
        const value: Bytes = cut(name2.bytes, 0, name2.len);
        x7 = value;
      } else {
        x7 = NOTHING;
      }
      return numberingSystemCreateInstanceByName(x7);
    }
    let x6: Bytes;
    if (isText(kind, "native") || isText(kind, "finance")) {
      x6 = BYTES_DEFAULT;
    } else if (isText(kind, "traditional")) {
      x6 = BYTES_NATIVE;
    } else {
      break;
    }
    kind = x6;
  }
  return new NumberingSystem(vecCopied<u16>(LATIN_DIGITS), 10, false, LATN.copy());
}

export function numberingSystemCreateInstanceByName(name: Bytes): NumberingSystem {
  let result: Pinned<NumberingSystem>;
  try {
    result = pinned(numberingSystemLoad(name));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  }
  const result2: Pinned<NumberingSystem> = result;
  const hasRadixDigits = (): boolean => {
    let iterator: CodePoints = new CodePoints(result2.description.all());
    let count = 0;
    for (;;) {
      const lent = new Ref<CodePoints>(iterator);
      const result3 = codePointsNext(lent);
      iterator = lent.value;
      if (result3 === null) break;
      count++;
    }
    return Math.min(count, 0x7fffffff) === result2.radix;
  };
  if (result2.radix < 2 || (!result2.isAlgorithmic && !hasRadixDigits())) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return result2.moved();
}

export function numberingSystemLoad(name: Bytes): NumberingSystem {
  const x = entryOpenDirect(null, NUMBERING_SYSTEMS);
  const system = pinned(uResourceBundleRoot(x, x));
  const x2 = pinned(uResourceBundleGetByKey(system, NUMBERING_SYSTEMS));
  system.become(x2);
  const x3 = pinned(uResourceBundleGetByKey(system, name));
  system.become(x3);
  const description: Bytes = uResourceBundleGetDataStringByKey(system, BYTES_DESC);
  const items = resourceValueGetTable(system.resource);
  const getInt = (key: Bytes): i32 => {
    const x4: ResourceValue | null = resourceTableGet(items, key);
    let x5: i32 | ThrownUErrorCode | null;
    if (x4 !== null) {
      let result: i32 | ThrownUErrorCode;
      try {
        result = resourceValueGetInt(x4);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      const result2: i32 | ThrownUErrorCode = result;
      x5 = result2;
    } else {
      x5 = null;
    }
    const x52: i32 | ThrownUErrorCode | null = x5;
    if (x52 !== null && !(x52 instanceof ThrownUErrorCode)) {
      const value = x52 as i32;
      return value;
    }
    return resourceValueGetInt(pinned(uResourceBundleGetByKey(system, key)).resource);
  };
  const to = Math.trunc(description.length / 2);
  let x4: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units: Bytes = description.subarray(0, to2 * 2);
    x4 = units;
  } else {
    x4 = listed([]);
  }
  const to2 = Math.trunc(x4.length / 2);
  const all = pinned(new Vec<u16>());
  all.reserve(0 + to2);
  for (let i = 0; i < to2; i++) {
    all.push(load16(x4, i * 2));
  }
  const x6 = getInt(BYTES_RADIX);
  const x7 = getInt(BYTES_ALGORITHMIC) === 1;
  const to3 = Math.min(name.length, MAX_NAME_LENGTH);
  let x5: Bytes;
  if (to3 <= name.length) {
    const value: Bytes = cut(name, 0, to3);
    x5 = value;
  } else {
    x5 = NOTHING;
  }
  const x52: Bytes = x5;
  const new_ = pinned(new ArrayVecU89(new Uint8Array(9), 0));
  arrayVecExtend_U89(new_, x52);
  return new NumberingSystem(all.moved(), x6, x7, new_.copy());
}

export function numberingSystemGetAvailableNames(): DynStringEnumeration {
  const value = GET_AVAILABLE_NAMES_NAMES.value;
  let x: Pinned<Vec<Pinned<Vec<u16>>>> | ThrownUErrorCode;
  if (value !== null) {
    x = value;
  } else {
    let result: Pinned<Vec<Pinned<Vec<u16>>>> | ThrownUErrorCode;
    try {
      result = pinned(loadNames());
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (GET_AVAILABLE_NAMES_NAMES.value === null) {
      GET_AVAILABLE_NAMES_NAMES.value = null as Pinned<Vec<Pinned<Vec<u16>>>> | ThrownUErrorCode | null;
      let result2: Pinned<Vec<Pinned<Vec<u16>>>> | ThrownUErrorCode;
      try {
        const result3 = result as Pinned<Vec<Pinned<Vec<u16>>>> | ThrownUErrorCode;
        if (result3 instanceof ThrownUErrorCode) throw result3;
        result2 = result3;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      GET_AVAILABLE_NAMES_NAMES.value = result2;
    }
    x = GET_AVAILABLE_NAMES_NAMES.value!;
  }
  let result: Pinned<Vec<Pinned<Vec<u16>>>>;
  try {
    const result2 = x as Pinned<Vec<Pinned<Vec<u16>>>> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    const code = e.error;
    throw new ThrownUErrorCode(code);
  }
  return new NumsysNameEnumerationAsStringEnumeration(boxed<NumsysNameEnumeration>(new NumsysNameEnumeration(result.all(), 0)));
}

/** An alias has the name of its target. An item without a key has the empty name. */
export function loadNames(): Vec<Pinned<Vec<u16>>> {
  const x = entryOpenDirect(null, NUMBERING_SYSTEMS);
  const systems = pinned(uResourceBundleGetByKey(pinned(uResourceBundleRoot(x, x)), NUMBERING_SYSTEMS));
  const names = pinned(new Vec<Pinned<Vec<u16>>>());
  while (systems.next < systems.size) {
    let result: Pinned<UResourceBundle> | null;
    try {
      result = pinned(uResourceBundleGetNextResource(systems));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = null;
    }
    let x2: Bytes | null;
    if (result !== null) {
      const x3: Bytes | null = result.key;
      let x4: Bytes | null;
      if (x3 !== null) {
        const value: usize | null = indexOfChar(x3, 0);
        const to = value !== null ? value : 0;
        let x5: Bytes;
        if (to <= x3.length) {
          const value2: Bytes = cut(x3, 0, to);
          x5 = value2;
        } else {
          x5 = NOTHING;
        }
        x4 = x5;
      } else {
        x4 = null;
      }
      x2 = x4;
    } else {
      x2 = null;
    }
    const all = x2 ?? NOTHING;
    const all2 = pinned(new Vec<u16>());
    all2.reserve(0 + all.length);
    for (const item of all) {
      all2.push(item);
    }
    names.push(all2);
  }
  return names.moved();
}
