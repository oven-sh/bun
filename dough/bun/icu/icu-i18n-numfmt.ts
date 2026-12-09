// Made by tools/from-rust/bun.sh.
import { subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom, lastPositionFrom, positionFrom } from "../rust/lists.ts";
import { NOTHING, cut, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, encodeUtf16 } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { STRING_LIMIT } from "./constants-2.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_INVALID_STATE_ERROR, U_INVARIANT_CONVERSION_ERROR } from "./constants-3.ts";
import { DecimalFormat, DecimalFormatProperties } from "./records-3.ts";
import { LocidStorageKind } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { NumberFormatKind } from "./records-7.ts";
import type { NumberFormat } from "./records-7.ts";
import { RuleBasedNumberFormat } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0, BYTES_DECIMALFORMAT } from "./literals.ts";
import { BYTES_SPELLOUTRULES } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { SHARED_INSTANCES } from "./tables-3.ts";
import { NUMBERING_SYSTEM_RULES } from "./tables-5.ts";
import { BOGUS } from "./tables-6.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { decimalFormatChanged, decimalFormatWithPattern } from "./icu-i18n-decimfmt.ts";
import { placesFind_Fn } from "./model-entry.ts";
import { numberingSystemCreateInstanceForLocale } from "./icu-i18n-numsys.ts";
import { loadPattern } from "./icu-i18n-number-patternstring.ts";
import { localeGetName, localeInit } from "./icu-common-locid.ts";
import { ruleBasedNumberFormatTryClone } from "./icu-i18n-rbnf-4.ts";
import { decimalFormatSymbolsNewWithNumberingSystem } from "./icu-i18n-dcfmtsym.ts";
import { localeCacheInsert_NumberFormat1000, ruleBasedNumberFormatNew } from "./model-bun-icu-i18n.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

/** `description` is the name of a rule set, or "locale/group/name". */
export function newRuleBased(description: Lasting<u16[]>, locale: LocidStorage): RuleBasedNumberFormat {
  const isSlash = (given: u16): boolean => given === 47;
  const first: usize | null = positionFrom(0, description.length, i => isSlash(description[i]));
  const x: usize | null = lastPositionFrom(0, description.length, i => isSlash(description[i]));
  const slashes: [usize, usize] | null = first !== null && x !== null ? [first, x] : null;
  let x2: [usize, usize] | null;
  if (slashes !== null) {
    const first2 = slashes[0];
    const last = slashes[1];
    x2 = last > first2 ? slashes : null;
  } else {
    x2 = null;
  }
  if (x2 === null) return ruleBasedNumberFormatNew(locale, NUMBERING_SYSTEM_RULES, description);
  const first2 = x2[0];
  const last = x2[1];
  let x3: Lasting<u16[]>;
  if (first2 <= description.length) {
    const value: Lasting<u16[]> = subarray(description, 0, first2);
    x3 = value;
  } else {
    x3 = [];
  }
  const chars2 = pinned(new Buf());
  if (
    !x3.every(x5 => {
      const at = x5 >>> 5;
      return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (x5 & 31))) !== 0;
    })
  ) {
    throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
  }
  if (chars2.length + x3.length >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  chars2.reserve(x3.length);
  for (const item of x3) {
    chars2.push(item & 255);
  }
  const from = first2 + 1;
  let x4: Lasting<u16[]>;
  if (from <= last && last <= description.length) {
    const value: Lasting<u16[]> = subarray(description, from, last);
    x4 = value;
  } else {
    x4 = [];
  }
  const all: Lasting<u16[]> = encodeUtf16("SpelloutRules");
  const count = x4.length;
  const group: Bytes = count === all.length && allFrom(0, count, i => x4[i] === all[i]) ? BYTES_SPELLOUTRULES : NUMBERING_SYSTEM_RULES;
  const from2 = last + 1;
  let x5: Lasting<u16[]>;
  if (from2 <= description.length) {
    const value: Lasting<u16[]> = subarray(description, from2);
    x5 = value;
  } else {
    x5 = [];
  }
  const name: Lasting<u16[]> = x5;
  const x6: LocidStorage | null = localeInit(cstringSplitOnce(chars2.bytes(), 0)[0]);
  return ruleBasedNumberFormatNew(x6 !== null ? x6 : { kind: LocidStorageKind.Constant, value: BOGUS }, group, name);
}

/** Fails without loading any rules if the numbering system of `locale` is algorithmic. */
export function numberFormatCreateDecimalInstance(locale: LocidStorage): DecimalFormat {
  "use cold";
  const name: Bytes = localeGetName(locale);
  let state: u32 = 0;
  const all = name.length === 0 ? BYTES_0 : name;
  state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, all);
  state = lent.value;
  const x: usize | null = placesFind_Fn(SHARED_INSTANCES.places, u64(state), (i: usize): boolean =>
    isSame(name.length === 0 ? BYTES_0 : name, SHARED_INSTANCES.keys.room[i].bytes()),
  );
  let x2: NumberFormat;
  if (x !== null) {
    const result = SHARED_INSTANCES.values.room[x];
    if (result instanceof ThrownUErrorCode) throw result;
    x2 = result;
  } else {
    let result: NumberFormat | ThrownUErrorCode;
    try {
      let x4: LocidStorage;
      if (name.length > STRING_LIMIT) {
        x4 = { kind: LocidStorageKind.Constant, value: BOGUS };
      } else {
        const x5: LocidStorage | null = localeInit(cstringSplitOnce(name, 0)[0]);
        x4 = x5 !== null ? x5 : { kind: LocidStorageKind.Constant, value: BOGUS };
      }
      result = numberFormatMakeInstance(x4, false);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (result instanceof ThrownUErrorCode && result.error === 27) throw new ThrownUErrorCode(U_INVALID_STATE_ERROR);
    let state2: u32 = 0;
    const all2 = name.length === 0 ? BYTES_0 : name;
    state2 = Math.imul((state2 ^ all2.length) >>> 0, 0x1000193) >>> 0;
    const lent2 = new Ref<u32>(state2);
    oneShotHasherWrite(lent2, all2);
    state2 = lent2.value;
    const x4: usize | null = placesFind_Fn(SHARED_INSTANCES.places, u64(state2), (i: usize): boolean =>
      isSame(name.length === 0 ? BYTES_0 : name, SHARED_INSTANCES.keys.room[i].bytes()),
    );
    let x5: NumberFormat;
    if (x4 !== null) {
      const result2 = SHARED_INSTANCES.values.room[x4];
      if (result2 instanceof ThrownUErrorCode) throw result2;
      x5 = result2;
    } else {
      let result2: NumberFormat | ThrownUErrorCode;
      try {
        const result3 = result as NumberFormat | ThrownUErrorCode;
        if (result3 instanceof ThrownUErrorCode) throw result3;
        result2 = result3;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      x5 = localeCacheInsert_NumberFormat1000(SHARED_INSTANCES, name, result2);
    }
    x2 = x5;
  }
  const x3 = x2 as NumberFormat;
  if (x3.kind === NumberFormatKind.Decimal) {
    const format = x3.value;
    return decimalFormatChanged(format, (given: Pinned<DecimalFormatProperties>): void => {});
  }
  throw new ThrownUErrorCode(U_INVALID_STATE_ERROR);
}

export function numberFormatMakeInstance(locale: LocidStorage, allowsRules: boolean): NumberFormat {
  const system = pinned(numberingSystemCreateInstanceForLocale(locale));
  if (system.isAlgorithmic && !allowsRules) throw new ThrownUErrorCode(U_INVALID_STATE_ERROR);
  const symbols = pinned(decimalFormatSymbolsNewWithNumberingSystem(locale, system));
  if (system.isAlgorithmic as boolean) {
    const x = newRuleBased(system.description.all(), locale);
    return { kind: NumberFormatKind.RuleBased, value: x };
  }
  let x2: Bytes;
  if (system.name.length <= 9) {
    const value: Bytes = cut(system.name.units, 0, system.name.length);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  const pattern = pinned(loadPattern(locale, x2, BYTES_DECIMALFORMAT));
  let result: Pinned<DecimalFormat> | ThrownUErrorCode;
  try {
    result = pinned(decimalFormatWithPattern(pattern, symbols));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let format: Pinned<DecimalFormat> | ThrownUErrorCode = result;
  const value = format;
  let x: Pinned<DecimalFormat>;
  if (!(value instanceof ThrownUErrorCode)) {
    x = value;
  } else {
    const code = value.error;
    throw new ThrownUErrorCode(code);
  }
  return { kind: NumberFormatKind.Decimal, value: x };
}

/** Returns a copy for one user, in which `change` has replaced a decimal format. The linked data need no copy. */
export function numberFormatForOneUser(shared: NumberFormat, change: (a: Pinned<DecimalFormat>) => Pinned<DecimalFormat>): NumberFormat {
  let x: NumberFormat;
  if (shared.kind === NumberFormatKind.Decimal) {
    const format = shared.value;
    let result: Pinned<DecimalFormat> | ThrownUErrorCode;
    try {
      result = change(format);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    let x2: Pinned<DecimalFormat>;
    if (!(result instanceof ThrownUErrorCode)) {
      const value = result as Pinned<DecimalFormat>;
      x2 = value;
    } else {
      const code = result.error;
      throw new ThrownUErrorCode(code);
    }
    x = { kind: NumberFormatKind.Decimal, value: x2 };
  } else {
    const format = shared.value;
    x = { kind: NumberFormatKind.RuleBased, value: ruleBasedNumberFormatTryClone(format) };
  }
  return x;
}
