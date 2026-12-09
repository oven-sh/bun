// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed, stripSuffix } from "../rust/buf.ts";
import { Vec, isSameList, pinned, vecCopied } from "../rust/vec.ts";
import { oneOf } from "../rust/pointers.ts";
import type { One } from "../rust/pointers.ts";
import { NUMBER_LONGNAMES_OTHER, NUMBER_LONGNAMES_PER } from "./constants-2.ts";
import {
  URES_ALIAS,
  U_GC_Z_MASK,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INTERNAL_PROGRAM_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import type { Items } from "./records-4.ts";
import { LocidFields, LocidStorageKind } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { NumberLongnamesNamesKind, Opened } from "./records-7.ts";
import type { NumberLongnamesNames } from "./records-7.ts";
import { Placeholder, PluralForm, ResourceValue } from "./records-8.ts";
import { SimpleFormatter, SimpleModifier, SmallChars } from "./records-9.ts";
import { UResOpenType, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode, UnitWidth, Units } from "./records-11.ts";
import {
  BYTES_2F,
  BYTES_2F_CASE_2F,
  BYTES_2F_REPLACEMENT,
  BYTES_ALIAS_2F_UNIT_2F,
  BYTES_COMPONENT,
  BYTES_COMPOUND_2F,
  BYTES_DERIVATIONS,
  BYTES_GRAMMATICALDATA,
  BYTES_GRAMMATICALFEATURES,
} from "./literals.ts";
import { BYTES_METADATA, BYTES_ROOT, BYTES_UNITSNARROW_2F, BYTES_UNITSSHORT_2F, BYTES_UNITS_2F } from "./literals-2.ts";
import { CREATE_INSTANCE_TABLE } from "./tables.ts";
import { PLURAL_FORM_ALL_AT_HAND, UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { U_ICUDATA_ALIAS, U_ICUDATA_UNIT } from "./tables-3.ts";
import { PROPS_TRIE } from "./tables-6.ts";
import { FnAsResourceSink } from "./behind.ts";
import { smallCharsAdd, smallCharsAddAll, smallCharsDefault, smallCharsDeref, smallCharsReserveAppend } from "./icu-common-charstr.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { newSimpleModifier } from "./icu-i18n-number-modifiers.ts";
import { pluralFormFromKeyword } from "./icu-i18n-standardplural.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { simpleFormatterApplyPatternMinMaxArguments } from "./icu-common-simpleformatter.ts";
import { entryOpenDirect, openWithType } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByKey,
  uResourceBundleGetByKeyWithFallback,
  uResourceBundleGetDataStringByIndex,
  uResourceBundleRoot,
} from "./icu-common-uresbund-3.ts";
import { putAliasTarget, uResourceBundleGetStringByKeyWithFallback, uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resGetDataString, resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import { ucharGet16 } from "./icu-common-uchar.ts";
import { optionSoftSome_OptionBytesViewU162, optionSoftSome_OptionVecU16 } from "./icu-common-slice-ext.ts";

export function trimSpaceChars(text: Lasting<u16[]>): Lasting<u16[]> {
  let count = 0;
  for (const item of text) {
    if (!(((1 << (ucharGet16(PROPS_TRIE, item) & 31)) & U_GC_Z_MASK) !== 0)) break;
    count++;
  }
  const x: [Lasting<u16[]>, Lasting<u16[]>] = count <= text.length ? [subarray(text, 0, count), subarray(text, count)] : [[], []];
  const text2: Lasting<u16[]> = x[1];
  const x2 = text2.length;
  let count2 = 0;
  for (let i = text2.length - 1; i >= 0; i--) {
    const item = text2[i];
    if (!(((1 << (ucharGet16(PROPS_TRIE, item) & 31)) & U_GC_Z_MASK) !== 0)) break;
    count2++;
  }
  const to = x2 - count2;
  let x3: Lasting<u16[]>;
  if (to <= text2.length) {
    const value: Lasting<u16[]> = subarray(text2, 0, to);
    x3 = value;
  } else {
    x3 = [];
  }
  return x3;
}

/** Splits a pattern into core unit, placeholder position and joiner: "{0} foo" gives "foo", `Beginning` and a space. */
export function extractCorePattern(pattern: Lasting<u16[]>): [Lasting<u16[]>, Placeholder, u16 | null] {
  const has = pattern.length >= 3 && isSameList(subarray(pattern, 0, 3), CREATE_INSTANCE_TABLE, (x, y) => x === y);
  if (has) {
    const rest: Lasting<u16[]> = subarray(pattern, 3);
    if (rest.length > 0) {
      const joiner = rest[0];
      const coreUnit: Lasting<u16[]> = subarray(rest, 1);
      if (((1 << (ucharGet16(PROPS_TRIE, joiner) & 31)) & U_GC_Z_MASK) !== 0) return [coreUnit, Placeholder.Beginning, joiner];
    }
    return [rest, Placeholder.Beginning, null];
  }
  const has2 = pattern.length >= 3 && isSameList(subarray(pattern, pattern.length - 3), CREATE_INSTANCE_TABLE, (x, y) => x === y);
  if (has2) {
    const rest: Lasting<u16[]> = subarray(pattern, 0, pattern.length - 3);
    if (rest.length > 0) {
      const joiner = rest[rest.length - 1];
      const coreUnit: Lasting<u16[]> = subarray(rest, 0, rest.length - 1);
      if (((1 << (ucharGet16(PROPS_TRIE, joiner) & 31)) & U_GC_Z_MASK) !== 0) return [coreUnit, Placeholder.End, joiner];
    }
    return [rest, Placeholder.End, null];
  }
  const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, pattern.length]);
  const from = lent.value[0];
  const end = lent.value[1];
  let found: usize | null = null;
  for (let item = from; item < end; item++) {
    let x: Lasting<u16[]>;
    if (item <= pattern.length) {
      const value: Lasting<u16[]> = subarray(pattern, item);
      x = value;
    } else {
      x = [];
    }
    if (x.length >= 3 && isSameList<u16>(subarray(x, 0, 3), CREATE_INSTANCE_TABLE, (x, y) => x === y)) {
      found = item;
      break;
    }
  }
  const result: usize | null = found;
  if (result !== null) return [pattern, Placeholder.Middle, null];
  return [pattern, Placeholder.None, null];
}

/** Returns the key under which the names of `unit` are, which an alias can change. */
export function resolveKey(unit: Bytes): SmallChars {
  "use cold";
  const x: [Bytes, Bytes | null] = cstringSplitOnce(unit, ch("/"));
  const type_: Bytes = x[0];
  const subtype: Bytes | null = x[1];
  const subtype2: Bytes = subtype !== null ? subtype : NOTHING;
  const key = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  for (const item of [BYTES_ALIAS_2F_UNIT_2F, subtype2, BYTES_2F_REPLACEMENT] as const) {
    smallCharsAddAll(key, item);
  }
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const aliases = pinned(openWithType(U_ICUDATA_ALIAS, BYTES_METADATA, UResOpenType.LocaleDefaultRoot, lent));
  let result: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    result = pinned(uResourceBundleGetByKeyWithFallback(aliases, smallCharsDeref(key)));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let replacement: Pinned<SmallChars> | null;
  if (!(result instanceof ThrownUErrorCode)) {
    const found = result as Pinned<UResourceBundle>;
    const x2: Bytes | null = resGetDataString(found.resource.entry.data, found.resource.res);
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
    const to2 = Math.trunc(x3.length / 2);
    const chars2 = pinned(smallCharsDefault());
    if (
      !allFrom(0, to2, i => {
        const c = load16(x3, i * 2);
        const at = c >>> 5;
        return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
      })
    ) {
      throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
    }
    if (smallCharsDeref(chars2).length + to2 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const x5 = smallCharsReserveAppend(chars2, to2);
    for (let i = 0; i < to2; i++) {
      const item = load16(x3, i * 2) & 255;
      smallCharsAdd(chars2, item);
    }
    replacement = chars2;
  } else {
    replacement = null;
  }
  let x2: Bytes;
  if (replacement !== null) {
    const text: Bytes = smallCharsDeref(replacement);
    let count = 0;
    for (const item of text) {
      if (item === 0) break;
      count++;
    }
    let x3: Bytes;
    if (count <= text.length) {
      const value: Bytes = cut(text, 0, count);
      x3 = value;
    } else {
      x3 = NOTHING;
    }
    x2 = x3;
  } else {
    x2 = subtype2;
  }
  const x3: Bytes | null = stripSuffix(x2, "-person");
  const subtype3 = x3 !== null && x3.length !== 0 ? x3 : x2;
  const key2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  for (const item of [type_, BYTES_2F, subtype3] as const) {
    smallCharsAddAll(key2, item);
  }
  return key2.moved();
}

export function loadComponents(locale: LocidStorage): UResourceBundle {
  const x = entryOpenDirect(null, BYTES_GRAMMATICALFEATURES);
  const derivations = pinned(uResourceBundleRoot(x, x));
  const x2 = pinned(uResourceBundleGetByKey(derivations, BYTES_GRAMMATICALDATA));
  derivations.become(x2);
  const x3 = pinned(uResourceBundleGetByKey(derivations, BYTES_DERIVATIONS));
  derivations.become(x3);
  let result: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    let x5: Pinned<LocidFields>;
    if (locale.kind === LocidStorageKind.Constant) {
      const fields = locale.value;
      x5 = fields;
    } else {
      const fields = locale.value;
      x5 = fields;
    }
    let x6: Bytes;
    if (x5.language.len <= 11) {
      const value: Bytes = cut(x5.language.bytes, 0, x5.language.len);
      x6 = value;
    } else {
      x6 = NOTHING;
    }
    result = pinned(uResourceBundleGetByKey(derivations, x6));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let x4: Pinned<UResourceBundle>;
  if (result instanceof ThrownUErrorCode && result.error === 2) {
    x4 = pinned(uResourceBundleGetByKey(derivations, BYTES_ROOT));
  } else {
    const result2 = result as Pinned<UResourceBundle> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    x4 = result2;
  }
  const x5 = pinned(uResourceBundleGetByKey(x4, BYTES_COMPONENT));
  x4.become(x5);
  return x4.moved();
}

export function derivedComponentsLoad(
  components: Pinned<UResourceBundle> | ThrownUErrorCode,
  feature: Bytes,
  structure: Bytes,
): [Bytes | null, Bytes | null] {
  let result: Pinned<UResourceBundle>;
  try {
    const result2 = components as Pinned<UResourceBundle> | ThrownUErrorCode;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    result = result2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    const code = e.error;
    throw new ThrownUErrorCode(code);
  }
  const rule = pinned(uResourceBundleGetByKey(result, feature));
  const x = pinned(uResourceBundleGetByKey(rule, structure));
  rule.become(x);
  return [uResourceBundleGetDataStringByIndex(rule, 0), uResourceBundleGetDataStringByIndex(rule, 1)];
}

export function numberLongnamesNamesHasOwnPattern(numberLongnamesNames: NumberLongnamesNames, form: PluralForm): boolean {
  switch (numberLongnamesNames.kind) {
    case NumberLongnamesNamesKind.BuiltIn: {
      const data: Lasting<(Bytes | null)[]> = numberLongnamesNames.value;
      let x: Bytes | null;
      if (form < 9) {
        const value = data[form];
        x = value;
      } else {
        x = null;
      }
      return x !== null;
    }
    case NumberLongnamesNamesKind.Composed: {
      const patterns: Lasting<(Pinned<Vec<u16>> | null)[]> = numberLongnamesNames.value;
      const x: Pinned<Vec<u16>> | null | undefined = form < 8 ? patterns[form] : undefined;
      if (x !== undefined && x !== null) return true;
      return false;
    }
    case NumberLongnamesNamesKind.Empty: {
      return false;
    }
  }
  unreachable();
}

export function numberLongnamesNamesPattern(numberLongnamesNames: NumberLongnamesNames, form: PluralForm): Vec<u16> {
  switch (numberLongnamesNames.kind) {
    case NumberLongnamesNamesKind.BuiltIn: {
      const data: Lasting<(Bytes | null)[]> = numberLongnamesNames.value;
      const text = (index: usize): Bytes | null => {
        const x2: Bytes | null | undefined = optionSoftSome_OptionBytesViewU162(index < 9 ? data[index] : undefined);
        if (x2 === undefined) return null;
        return x2;
      };
      const x2: Bytes | null = text(form);
      const x3: Bytes | null = x2 !== null ? x2 : text(NUMBER_LONGNAMES_OTHER);
      if (x3 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
      const to = Math.trunc(x3.length / 2);
      const all = pinned(new Vec<u16>());
      all.reserve(0 + to);
      for (let i = 0; i < to; i++) {
        all.push(load16(x3, i * 2));
      }
      return all.moved();
    }
    case NumberLongnamesNamesKind.Composed: {
      const patterns: Lasting<(Pinned<Vec<u16>> | null)[]> = numberLongnamesNames.value;
      const text = (index: usize): Pinned<Vec<u16>> | null => {
        const x2: Pinned<Vec<u16>> | null | undefined = optionSoftSome_OptionVecU16(index < 8 ? patterns[index] : undefined);
        if (x2 === undefined) return null;
        return x2;
      };
      const x2: Pinned<Vec<u16>> | null = text(form);
      const x3: Pinned<Vec<u16>> | null = x2 !== null ? x2 : text(NUMBER_LONGNAMES_OTHER);
      if (x3 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
      return vecCopied<u16>(x3.all());
    }
    case NumberLongnamesNamesKind.Empty: {
      return new Vec<u16>();
    }
  }
  unreachable();
}

/** `complete` makes the final pattern of each pattern in `names`. */
export function toModifiers_Fn(
  field: u8,
  names: NumberLongnamesNames,
  complete: (a: Pinned<Vec<u16>>) => Pinned<Vec<u16>>,
): Lasting<(SimpleModifier | null)[]> {
  const modifiers: Lasting<(SimpleModifier | null)[]> = [null, null, null, null, null, null, null, null];
  for (let i = 0; i < 8; i++) {
    const form = PLURAL_FORM_ALL_AT_HAND[i];
    if (form === PluralForm.Other || numberLongnamesNamesHasOwnPattern(names, form)) {
      const pattern = complete(pinned(numberLongnamesNamesPattern(names, form)));
      const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
      const x2 = simpleFormatterApplyPatternMinMaxArguments(formatter, pattern.all(), 0, 1);
      const next = newSimpleModifier(formatter, field);
      modifiers[i] = next;
    }
  }
  return modifiers.slice();
}

/** `complete` makes the final pattern of each pattern in `names`. */
export function toModifiers_Fn_2(
  field: u8,
  names: NumberLongnamesNames,
  complete: (a: Pinned<Vec<u16>>) => Pinned<Vec<u16>>,
): Lasting<(SimpleModifier | null)[]> {
  const modifiers: Lasting<(SimpleModifier | null)[]> = [null, null, null, null, null, null, null, null];
  for (let i = 0; i < 8; i++) {
    const form = PLURAL_FORM_ALL_AT_HAND[i];
    if (form === PluralForm.Other || numberLongnamesNamesHasOwnPattern(names, form)) {
      const pattern = complete(pinned(numberLongnamesNamesPattern(names, form)));
      const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
      const x2 = simpleFormatterApplyPatternMinMaxArguments(formatter, pattern.all(), 0, 1);
      const next = newSimpleModifier(formatter, field);
      modifiers[i] = next;
    }
  }
  return modifiers.slice();
}

export function newUnits(locale: LocidStorage, width: UnitWidth): Units {
  const x2: Bytes = localeGetName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  return new Units(
    locale,
    width,
    pinned(openWithType(U_ICUDATA_UNIT, x2, UResOpenType.LocaleDefaultRoot, lent)),
    width === UnitWidth.Narrow ? BYTES_UNITSNARROW_2F : width === UnitWidth.Short ? BYTES_UNITSSHORT_2F : BYTES_UNITS_2F,
  );
}

export function unitsLoad(units: Units, unit: Bytes, case_: Bytes): Lasting<(Bytes | null)[]> {
  let resolved: Pinned<SmallChars>;
  const data: Lasting<(Bytes | null)[]> = [null, null, null, null, null, null, null, null, null];
  let unit2: Bytes = unit;
  resolved = pinned(resolveKey(unit2));
  unit2 = smallCharsDeref(resolved);
  const key = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const all: Lasting<Bytes[]> = [units.table, unit2];
  for (const item of all) {
    smallCharsAddAll(key, item);
  }
  if (units.width === UnitWidth.FullName && case_.length !== 0) {
    const key2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    const all2: Lasting<Bytes[]> = [smallCharsDeref(key), BYTES_2F_CASE_2F, case_];
    for (const item of all2) {
      smallCharsAddAll(key2, item);
    }
    let result: true | ThrownUErrorCode;
    try {
      const sink = (key3: Bytes, value: ResourceValue): void => {
        if (isText(key3, "case") || isText(key3, "dnam") || isText(key3, "gender")) return;
        let x: usize;
        if (isText(key3, "per")) {
          x = NUMBER_LONGNAMES_PER;
        } else {
          const x2: PluralForm | null = pluralFormFromKeyword(key3);
          if (x2 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
          x = x2;
        }
        const x2: usize = x;
        const self: One<Bytes | null> | null = x2 < 9 ? oneOf<Bytes | null>(data, x2) : null;
        if (self !== null && !(self[0] !== null)) {
          let result2: Bytes | ThrownUErrorCode;
          try {
            const x3: Bytes | null = resGetDataString(value.entry.data, value.res);
            if (x3 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
            const to = Math.trunc(x3.length / 2);
            let x4: Bytes;
            if (to > 0) {
              const to2 = to - 1;
              const units2: Bytes = x3.subarray(0, to2 * 2);
              x4 = units2;
            } else {
              x4 = listed([]);
            }
            const x42: Bytes = x4;
            result2 = x42;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result2 = e;
          }
          const result22: Bytes | ThrownUErrorCode = result2;
          let result3: Bytes;
          try {
            if (result22 instanceof ThrownUErrorCode) throw result22;
            result3 = result22;
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result3 = listed([]);
          }
          const result32: Bytes = result3;
          self[0] = result32;
          if (result22 instanceof ThrownUErrorCode) throw result22;
          return;
        }
      };
      const putChildren = (table: ResourceValue): void => {
        const self = resourceValueGetTable(table);
        const origin = self.origin;
        const keys = self.keys;
        const items = self.items;
        const length = items.second;
        for (let i = 0; i < length; i++) {
          const key3: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
          const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
          const value2: usize | null = indexOfChar(key3, 0);
          const to = value2 !== null ? value2 : 0;
          let x: Bytes;
          if (to <= key3.length) {
            const value3: Bytes = cut(key3, 0, to);
            x = value3;
          } else {
            x = NOTHING;
          }
          const x2: Bytes = x;
          if (value.res >>> 28 === URES_ALIAS) {
            putAliasTarget(value, (target: ResourceValue): void => {
              sink(x2, target);
            });
          } else {
            sink(x2, value);
          }
        }
      };
      uresGetAllItemsWithFallback(units.bundle, smallCharsDeref(key2), new FnAsResourceSink(putChildren));
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
  }
  let result: true | ThrownUErrorCode;
  try {
    const sink = (key2: Bytes, value: ResourceValue): void => {
      if (isText(key2, "case") || isText(key2, "dnam") || isText(key2, "gender")) return;
      let x: usize;
      if (isText(key2, "per")) {
        x = NUMBER_LONGNAMES_PER;
      } else {
        const x2: PluralForm | null = pluralFormFromKeyword(key2);
        if (x2 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
        x = x2;
      }
      const x2: usize = x;
      const self: One<Bytes | null> | null = x2 < 9 ? oneOf<Bytes | null>(data, x2) : null;
      if (self !== null && !(self[0] !== null)) {
        let result2: Bytes | ThrownUErrorCode;
        try {
          const x3: Bytes | null = resGetDataString(value.entry.data, value.res);
          if (x3 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
          const to = Math.trunc(x3.length / 2);
          let x4: Bytes;
          if (to > 0) {
            const to2 = to - 1;
            const units2: Bytes = x3.subarray(0, to2 * 2);
            x4 = units2;
          } else {
            x4 = listed([]);
          }
          const x42: Bytes = x4;
          result2 = x42;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result2 = e;
        }
        const result22: Bytes | ThrownUErrorCode = result2;
        let result3: Bytes;
        try {
          if (result22 instanceof ThrownUErrorCode) throw result22;
          result3 = result22;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result3 = listed([]);
        }
        const result32: Bytes = result3;
        self[0] = result32;
        if (result22 instanceof ThrownUErrorCode) throw result22;
        return;
      }
    };
    const putChildren = (table: ResourceValue): void => {
      const self = resourceValueGetTable(table);
      const origin = self.origin;
      const keys = self.keys;
      const items = self.items;
      const x2 = items as Items;
      const length = x2.second;
      for (let i = 0; i < length; i++) {
        const key2: Bytes = resourceDataKeyAt(origin.entry.data, keys, i);
        const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
        const value2: usize | null = indexOfChar(key2, 0);
        const to = value2 !== null ? value2 : 0;
        let x: Bytes;
        if (to <= key2.length) {
          const value3: Bytes = cut(key2, 0, to);
          x = value3;
        } else {
          x = NOTHING;
        }
        const x3: Bytes = x;
        if (value.res >>> 28 === URES_ALIAS) {
          putAliasTarget(value, (target: ResourceValue): void => {
            sink(x3, target);
          });
        } else {
          sink(x3, value);
        }
      }
    };
    uresGetAllItemsWithFallback(units.bundle, smallCharsDeref(key), new FnAsResourceSink(putChildren));
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if ((units.width as UnitWidth) === UnitWidth.Short) {
    if (result instanceof ThrownUErrorCode) throw result;
  }
  return data.slice();
}

/** Returns the pattern for a key such as "per", "times" or "10p3". */
export function unitsGetCompoundValue(units: Units, key: Bytes): Vec<u16> {
  const inTable = (table: Bytes): Bytes => {
    const key2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
    const all: Lasting<Bytes[]> = [table, BYTES_COMPOUND_2F, key];
    for (const item of [table, BYTES_COMPOUND_2F, key] as const) {
      smallCharsAddAll(key2, item);
    }
    return uResourceBundleGetStringByKeyWithFallback(units.bundle, smallCharsDeref(key2));
  };
  let result: Bytes;
  try {
    result = inTable(units.table);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = inTable(BYTES_UNITSSHORT_2F);
  }
  const to = Math.trunc(result.length / 2);
  let x: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units2: Bytes = result.subarray(0, to2 * 2);
    x = units2;
  } else {
    x = listed([]);
  }
  const to2 = Math.trunc(x.length / 2);
  const all = pinned(new Vec<u16>());
  all.reserve(0 + to2);
  for (let i = 0; i < to2; i++) {
    all.push(load16(x, i * 2));
  }
  return all.moved();
}
