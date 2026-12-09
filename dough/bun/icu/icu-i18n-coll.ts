// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import { positionFrom } from "../rust/lists.ts";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { eqIgnoreAsciiCase } from "../rust/formatting.ts";
import { MAX_VALUE_LENGTH } from "./constants.ts";
import { STRING_LIMIT } from "./constants-2.ts";
import { UCOL_REORDER_CODE_FIRST, U_ILLEGAL_ARGUMENT_ERROR, U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { DynTextSink } from "./abstract.ts";
import { AvailableLocalesKind } from "./records.ts";
import type { AvailableLocales } from "./records.ts";
import { CharstrSpan } from "./records-2.ts";
import { LocidFields, LocidStorageKind } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { RuleBasedCollator, SmallChars, SplitIterator } from "./records-9.ts";
import { UResourceBundle } from "./records-10.ts";
import { ThrownFromBytesUntilNulError, ThrownUErrorCode } from "./records-11.ts";
import { BYTES_2D, BYTES_COLHIRAGANAQUATERNARY, BYTES_COLREORDER, BYTES_KV } from "./literals.ts";
import { BYTES_VARIABLETOP } from "./literals-2.ts";
import { REORDER_CODE_TABLE } from "./tables-2.ts";
import { ATTRIBUTE_VALUES, COLL_ATTRIBUTES } from "./tables-5.ts";
import { BOGUS, DEFAULT_LOCALE } from "./tables-6.ts";
import { SmallCharsAsTextSink } from "./behind.ts";
import { charStringsAdd, charStringsGetCStr } from "./icu-common-charstr.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { uresGetNextString } from "./icu-common-uresimp.ts";
import { loadTailoring } from "./icu-i18n-ucol-res.ts";
import { ulocimpGetKeywordValueTo } from "./icu-common-uloc-2.ts";
import {
  ruleBasedCollatorSetAttribute,
  ruleBasedCollatorSetMaxVariable,
  ruleBasedCollatorSetReorderCodes,
} from "./icu-i18n-rulebasedcollator.ts";
import { uscriptGetCode } from "./icu-common-propname.ts";
import { localeGetBaseName, localeGetName, localeInit } from "./icu-common-locid.ts";
import { initDefaultLocale } from "./icu-common-locid-2.ts";
import { resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { fromBytesUntilNul } from "./model-core-ffi.ts";
import { tryCollectResults_I32MapSplitIteratorFn } from "./icu-common-memory.ts";
import { splitIteratorNext } from "./core-string-immutable.ts";

export function collOpen(localeId2: Bytes): RuleBasedCollator {
  let x: LocidStorage;
  if (localeId2.length > STRING_LIMIT) {
    x = { kind: LocidStorageKind.Constant, value: BOGUS };
  } else {
    const x2: LocidStorage | null = localeInit(cstringSplitOnce(localeId2, 0)[0]);
    x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
  }
  const x3 = x as LocidStorage;
  let x2: Pinned<LocidFields>;
  if (x3.kind === LocidStorageKind.Constant) {
    const fields = x3.value;
    x2 = fields;
  } else {
    const fields = x3.value;
    x2 = fields;
  }
  if (x2.isBogus) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const tailoring = loadTailoring(x);
  const coll = pinned(new RuleBasedCollator(tailoring.settings, tailoring));
  if (localeGetName(x).length !== localeGetBaseName(x).length) setAttributesFromKeywords(x, coll);
  return coll.moved();
}

export function reorderCode(name: Bytes): i32 {
  "use inline";
  const x: usize | null = positionFrom(0, 5, i => eqIgnoreAsciiCase(name, REORDER_CODE_TABLE[i]));
  if (x === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  return (UCOL_REORDER_CODE_FIRST + (x | 0)) | 0;
}

export function setAttributesFromKeywords(locale: LocidStorage, coll: Pinned<RuleBasedCollator>): void {
  const valueOf = (keyword: Bytes): Pinned<Buf> => {
    let result: Pinned<Buf> | null;
    try {
      const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
      const sink: DynTextSink = new SmallCharsAsTextSink(chars2);
      ulocimpGetKeywordValueTo(localeGetName(locale), keyword, sink);
      let x2: Pinned<Buf>;
      if (chars2.len <= 64) {
        x2 = pinned(Buf.of(cut(chars2.inline, 0, chars2.len)));
      } else {
        const result2 = chars2.heap;
        if (result2 instanceof ThrownUErrorCode) throw result2;
        x2 = result2;
      }
      const x22: Pinned<Buf> = x2;
      result = x22;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = null;
    }
    const result2: Pinned<Buf> | null = result;
    if (!(result2 !== null && result2.length <= MAX_VALUE_LENGTH)) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    return result2;
  };
  for (const keyword of [BYTES_COLHIRAGANAQUATERNARY, BYTES_VARIABLETOP] as const) {
    if (!(valueOf(keyword).length === 0)) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  }
  for (const item of COLL_ATTRIBUTES) {
    const keyword = item[0];
    const attribute = item[1];
    const name = valueOf(keyword);
    if (name.length !== 0) {
      let found: [Bytes, i32] | null = null;
      for (const item2 of ATTRIBUTE_VALUES) {
        const known = item2[0];
        if (eqIgnoreAsciiCase(name.bytes(), known)) {
          found = item2;
          break;
        }
      }
      const result: [Bytes, i32] | null = found;
      if (result === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
      ruleBasedCollatorSetAttribute(coll, attribute, result[1]);
    }
  }
  const names = valueOf(BYTES_COLREORDER);
  if (names.length !== 0) {
    const code = (name: Bytes): i32 => {
      if (name.length === 4) {
        const x: i32 | null = uscriptGetCode(name);
        if (x === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        return x;
      }
      return reorderCode(name);
    };
    let iterator: Pinned<SplitIterator> = pinned(new SplitIterator(names.bytes(), 0, BYTES_2D));
    const all2: Pinned<Vec<i32 | ThrownUErrorCode>> = pinned(new Vec<i32 | ThrownUErrorCode>());
    for (;;) {
      const next: Bytes | null = splitIteratorNext(iterator);
      if (next === null) break;
      let result: i32 | ThrownUErrorCode;
      try {
        result = code(next);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      const result2: i32 | ThrownUErrorCode = result;
      all2.push(result2);
    }
    ruleBasedCollatorSetReorderCodes(coll, pinned(tryCollectResults_I32MapSplitIteratorFn(all2.all())).all());
  }
  const name = valueOf(BYTES_KV);
  if (name.length !== 0) ruleBasedCollatorSetMaxVariable(coll, reorderCode(name.bytes()));
}

export function availableLocalesNamed(installed: Pinned<UResourceBundle>): AvailableLocales {
  "use cold";
  const names = pinned(new Buf());
  const spans = pinned(new Vec<CharstrSpan>());
  while (installed.next < installed.size) {
    const x: [Bytes | null, Bytes | null] = uresGetNextString(installed);
    const key: Bytes | null = x[1];
    let x2: LocidStorage;
    if (key !== null) {
      let x3: LocidStorage;
      if (key.length > STRING_LIMIT) {
        x3 = { kind: LocidStorageKind.Constant, value: BOGUS };
      } else {
        const x4: LocidStorage | null = localeInit(cstringSplitOnce(key, 0)[0]);
        x3 = x4 !== null ? x4 : { kind: LocidStorageKind.Constant, value: BOGUS };
      }
      x2 = x3;
    } else {
      const x3: Gc<Ref<Gc<Ref<LocidStorage>> | null>> | null = DEFAULT_LOCALE.value;
      x2 = x3 !== null ? x3.value!.value : initDefaultLocale();
    }
    spans.push(charStringsAdd(names, localeGetName(x2)));
  }
  return { kind: AvailableLocalesKind.Named, first: names, second: spans };
}

export function availableLocalesGet(availableLocales: AvailableLocales, index: usize): Bytes | null {
  if (availableLocales.kind === AvailableLocalesKind.Linked) {
    const table = availableLocales.value;
    const x2 = table.items;
    const length = x2.second;
    let x: Bytes | null;
    if (index < length) {
      let result: Bytes | null;
      try {
        result = fromBytesUntilNul(resourceDataKeyAt(table.origin.entry.data, table.keys, index));
      } catch (e) {
        if (!(e instanceof ThrownFromBytesUntilNulError)) throw e;
        result = null;
      }
      let x3: Bytes;
      if (result !== null) {
        const value: Bytes = result as Bytes;
        x3 = value;
      } else {
        x3 = NOTHING;
      }
      x = x3;
    } else {
      x = null;
    }
    return x;
  }
  const names = availableLocales.first;
  const spans = availableLocales.second;
  return index < spans.length ? charStringsGetCStr(names, spans.room[index]) : null;
}
