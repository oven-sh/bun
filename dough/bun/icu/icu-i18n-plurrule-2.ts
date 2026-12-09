// Made by tools/from-rust/bun.sh.
import { bitOf, i64, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, pinned, splitInclusiveList } from "../rust/vec.ts";
import { i64OfFloat } from "../rust/integers.ts";
import { numberPowf } from "../rust/formatting.ts";
import { INFINITY_FLAG } from "./constants.ts";
import { NAN_FLAG, STRING_LIMIT } from "./constants-2.ts";
import { DynIFixedDecimal } from "./abstract.ts";
import { CowCStrKind } from "./records-2.ts";
import type { CowCStr } from "./records-2.ts";
import { DecimalQuantity, FixedDecimal } from "./records-3.ts";
import { HashMapVecU8VecRule, ItemKind } from "./records-4.ts";
import type { Item } from "./records-4.ts";
import { LocidFields, LocidStorageKind, MapEntryVecU8ResultArcPluralRulesUErrorCodeKind } from "./records-5.ts";
import type { LocidStorage, MapEntryVecU8ResultArcPluralRulesUErrorCode } from "./records-5.ts";
import { MapOccupiedEntryVecU8ResultArcPluralRulesUErrorCode, MapVacantEntryVecU8ResultArcPluralRulesUErrorCode } from "./records-6.ts";
import { PluralKeywordEnumeration, PluralOperand, PluralRules, Relation } from "./records-8.ts";
import { Rule } from "./records-9.ts";
import { UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0 } from "./literals.ts";
import { BYTES_LOCALES, BYTES_PLURALS, BYTES_RULES } from "./literals-2.ts";
import { DECIMALS_TABLE } from "./tables.ts";
import { BOGUS, CARDINAL_CACHE, ORDINALS, OTHER_RULE, PARSED } from "./tables-6.ts";
import { DecimalQuantityAsIFixedDecimal } from "./behind.ts";
import { magnitudeOfLastDigit } from "./icu-i18n-double-conversion.ts";
import { standardPluralRangesForLanguage } from "./icu-i18n-pluralranges.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { placesAdd, placesClear, placesFind_Fn } from "./model-entry.ts";
import { localeGetBaseName, localeGetName, localeInit } from "./icu-common-locid.ts";
import { findSet, joinRules, plurruleParse, relationIsFulfilled, ruleIsOther } from "./icu-i18n-plurrule.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKey, uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { staticMapWithReserved_VecU8VecRuleVecRuleAndOptionVecU8AndFnFn } from "./icu-common-static-map.ts";
import { hashMapInsert_VecU8VecRuleBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

/** Without data there are no rules, and every number is "other". */
export function plurruleLoadRules(baseName: Bytes, table: Bytes): Lasting<Rule[]> {
  const noRules = (): Lasting<Rule[]> => [];
  let result: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    const x = entryOpenDirect(null, BYTES_PLURALS);
    result = pinned(uResourceBundleRoot(x, x));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!!(result instanceof ThrownUErrorCode)) return noRules();
  const plurals = result as Pinned<UResourceBundle>;
  let result2: Pinned<Buf> | ThrownUErrorCode;
  try {
    result2 = pinned(findSet(plurals, baseName, table));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = e;
  }
  if (!!(result2 instanceof ThrownUErrorCode)) return noRules();
  const name = result2 as Pinned<Buf>;
  let state: u32 = 0;
  state = Math.imul((state ^ name.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, name.bytes());
  state = lent.value;
  const x: usize | null = placesFind_Fn(PARSED.places, u64(state), (i: usize): boolean =>
    isSame(name.bytes(), PARSED.keys.room[i].bytes()),
  );
  if (x !== null) {
    const parsed = PARSED.values.room[x];
    return parsed.all();
  }
  let result3: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    result3 = pinned(uResourceBundleGetByKey(plurals, BYTES_RULES));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = e;
  }
  let result4: Pinned<UResourceBundle> | ThrownUErrorCode;
  try {
    if (result3 instanceof ThrownUErrorCode) throw result3;
    result4 = pinned(uResourceBundleGetByKey(result3, name.bytes()));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result4 = e;
  }
  if (!!(result4 instanceof ThrownUErrorCode)) return noRules();
  const set = result4 as Pinned<UResourceBundle>;
  const parsed = pinned(plurruleParse(pinned(joinRules(set)).bytes()));
  let result5: [Pinned<Vec<Rule>>, [Pinned<Buf>, () => Pinned<Vec<Rule>>] | null] | ThrownUErrorCode;
  try {
    result5 = staticMapWithReserved_VecU8VecRuleVecRuleAndOptionVecU8AndFnFn(
      PARSED,
      (map: Pinned<HashMapVecU8VecRule>): [Pinned<Vec<Rule>>, [Pinned<Buf>, () => Pinned<Vec<Rule>>] | null] => {
        let state2: u32 = 0;
        state2 = Math.imul((state2 ^ name.length) >>> 0, 0x1000193) >>> 0;
        const lent2 = new Ref<u32>(state2);
        oneShotHasherWrite(lent2, name.bytes());
        state2 = lent2.value;
        const x3: usize | null = placesFind_Fn(map.places, u64(state2), (i: usize): boolean =>
          isSame(name.bytes(), map.keys.room[i].bytes()),
        );
        if (x3 !== null) {
          const found = map.values.room[x3];
          return [found, [name, (): Pinned<Vec<Rule>> => parsed]];
        }
        const finish = (): Pinned<Vec<Rule>> => parsed;
        const value = finish();
        hashMapInsert_VecU8VecRuleBuildHasherDefaultOneShotHasher(map, name, value);
        return [value, null];
      },
    );
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result5 = e;
  }
  if (result5 instanceof ThrownUErrorCode) throw result5;
  const x2 = result5[0];
  return x2.all();
}

export function pluralRulesCardinal(locale: LocidStorage): Pinned<PluralRules> {
  const name: Bytes = localeGetName(locale);
  const load = (): Pinned<PluralRules> => {
    let x: LocidStorage;
    if (name.length > STRING_LIMIT) {
      x = { kind: LocidStorageKind.Constant, value: BOGUS };
    } else {
      const x2: LocidStorage | null = localeInit(cstringSplitOnce(name, 0)[0]);
      x = x2 !== null ? x2 : { kind: LocidStorageKind.Constant, value: BOGUS };
    }
    const x2: LocidStorage = x;
    return pluralRulesLoad(x2, BYTES_LOCALES);
  };
  let result: Pinned<PluralRules> | ThrownUErrorCode;
  try {
    let state: u32 = 0;
    const all = name.length === 0 ? BYTES_0 : name;
    state = Math.imul((state ^ all.length) >>> 0, 0x1000193) >>> 0;
    const lent = new Ref<u32>(state);
    oneShotHasherWrite(lent, all);
    state = lent.value;
    const x: usize | null = placesFind_Fn(CARDINAL_CACHE.value.places, u64(state), (i: usize): boolean =>
      isSame(name.length === 0 ? BYTES_0 : name, CARDINAL_CACHE.value.keys.room[i].bytes()),
    );
    let x2: Pinned<PluralRules>;
    if (x !== null) {
      const result2 = CARDINAL_CACHE.value.values.room[x];
      if (result2 instanceof ThrownUErrorCode) throw result2;
      x2 = result2;
    } else {
      let result2: Pinned<PluralRules> | ThrownUErrorCode;
      try {
        const x3 = load();
        result2 = x3;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      if (CARDINAL_CACHE.value.keys.length >= 1000) {
        placesClear(CARDINAL_CACHE.value.places);
        CARDINAL_CACHE.value.keys.length = 0;
        CARDINAL_CACHE.value.values.length = 0;
      }
      const key = pinned(Buf.of(name.length === 0 ? BYTES_0 : name));
      let state2: u32 = 0;
      state2 = Math.imul((state2 ^ key.length) >>> 0, 0x1000193) >>> 0;
      const lent2 = new Ref<u32>(state2);
      oneShotHasherWrite(lent2, key.bytes());
      state2 = lent2.value;
      const hash: u64 = u64(state2);
      const at: usize | null = placesFind_Fn(CARDINAL_CACHE.value.places, hash, (i: usize): boolean =>
        isSame(CARDINAL_CACHE.value.keys.room[i].bytes(), key.bytes()),
      );
      const x5: MapEntryVecU8ResultArcPluralRulesUErrorCode =
        at !== null
          ? {
              kind: MapEntryVecU8ResultArcPluralRulesUErrorCodeKind.Occupied,
              value: new MapOccupiedEntryVecU8ResultArcPluralRulesUErrorCode(CARDINAL_CACHE, at),
            }
          : {
              kind: MapEntryVecU8ResultArcPluralRulesUErrorCodeKind.Vacant,
              value: new MapVacantEntryVecU8ResultArcPluralRulesUErrorCode(CARDINAL_CACHE, hash, key),
            };
      let x4: Pinned<PluralRules> | ThrownUErrorCode | null;
      if (x5.kind === MapEntryVecU8ResultArcPluralRulesUErrorCodeKind.Occupied) {
        const it = x5.value;
        let result3: Pinned<PluralRules> | ThrownUErrorCode;
        try {
          const to = it.map;
          const at6 = it.at;
          const old = to.value.values.room[at6];
          to.value.values.room[at6] = result2;
          result3 = old;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result3 = e;
        }
        x4 = result3;
      } else {
        const it = x5.value;
        const to = it.map;
        const hash2: u64 = it.hash;
        to.value.keys.push(it.key);
        to.value.values.push(result2);
        placesAdd(to.value.places, hash2);
        x4 = null;
      }
      if (result2 instanceof ThrownUErrorCode) throw result2;
      x2 = result2;
    }
    result = x2;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode) throw result;
  return result;
}

export function pluralRulesLoad(locale: LocidStorage, table: Bytes): Pinned<PluralRules> {
  const all: Lasting<Rule[]> = plurruleLoadRules(localeGetBaseName(locale), table);
  let x: Pinned<LocidFields>;
  if (locale.kind === LocidStorageKind.Constant) {
    const fields = locale.value;
    x = fields;
  } else {
    const fields = locale.value;
    x = fields;
  }
  let x2: Bytes;
  if (x.language.len <= 11) {
    const value: Bytes = cut(x.language.bytes, 0, x.language.len);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  return pinned(new PluralRules(all, standardPluralRangesForLanguage(x2).slice()));
}

export function pluralRulesOrdinalWithoutRanges(locale: LocidStorage): Pinned<PluralRules> {
  return pinned(
    new PluralRules(plurruleLoadRules(localeGetBaseName(locale), ORDINALS), [
      [null, null, null, null, null, null],
      [null, null, null, null, null, null],
      [null, null, null, null, null, null],
      [null, null, null, null, null, null],
      [null, null, null, null, null, null],
      [null, null, null, null, null, null],
    ]),
  );
}

export function pluralRulesSelectRule(pluralRules: Pinned<PluralRules>, number: Pinned<DecimalQuantity>): Rule {
  if ((number.flags & NAN_FLAG) !== 0 || (number.flags & INFINITY_FLAG) !== 0) return OTHER_RULE;
  const number2: DynIFixedDecimal = new DecimalQuantityAsIFixedDecimal(number);
  const all: Lasting<Rule[]> = pluralRules.rules;
  let found: Rule | null = null;
  for (const item of all) {
    const all2: Lasting<Lasting<Pinned<Relation>[]>[]> = splitInclusiveList(
      item.condition.all(),
      (relation: Pinned<Relation>): boolean => relation.followedByOr,
    );
    if (all2.some(x => x.every(x2 => relationIsFulfilled(x2, number2)))) {
      found = item;
      break;
    }
  }
  const result: Rule | null = found;
  return result ?? OTHER_RULE;
}

export function pluralRulesGetKeywords(pluralRules: Pinned<PluralRules>): PluralKeywordEnumeration {
  const hasOther = pluralRules.rules.length > 0 && ruleIsOther(pluralRules.rules[0]);
  return new PluralKeywordEnumeration(pluralRules.rules, pluralRules.rules.length + bitOf(!hasOther), 0);
}

export function pluralKeywordEnumerationNext(pluralKeywordEnumeration: Pinned<PluralKeywordEnumeration>): Item | null {
  if (pluralKeywordEnumeration.position === pluralKeywordEnumeration.count) return null;
  const at = pluralKeywordEnumeration.position;
  const rule: Rule | null = at < pluralKeywordEnumeration.rules.length ? pluralKeywordEnumeration.rules[at] : null;
  pluralKeywordEnumeration.position++;
  const x2: CowCStr = (rule ?? OTHER_RULE).keyword;
  let x: Bytes;
  if (x2.kind === CowCStrKind.Borrowed) {
    const it = x2.value;
    x = it;
  } else {
    const it = x2.value;
    x = it;
  }
  return { kind: ItemKind.Chars, value: x };
}

export function newFixedDecimal(source: number): FixedDecimal {
  "use inline";
  const fractionDigitCount = fixedDecimalDecimals(source);
  return new FixedDecimal(
    source,
    source > Number(0x7fffffffffffffffn) ? i64(0) : source < 9223372036854776000 ? i64OfFloat(source) : -0x8000000000000000n,
    fractionDigitCount,
    fixedDecimalFractionalDigits(source, fractionDigitCount),
  );
}

/** Returns the number of fraction digits, excluding trailing zeros. */
export function fixedDecimalDecimals(n: number): i32 {
  const count = DECIMALS_TABLE.length;
  for (let i = 0; i < count; i++) {
    const power = DECIMALS_TABLE[i];
    const scaled: number = n * power;
    if (scaled === Math.floor(+scaled)) return i;
  }
  return 0 - magnitudeOfLastDigit(n);
}

/** Returns the first `count` fraction digits as an integer, saturating at `i64::MAX`. */
export function fixedDecimalFractionalDigits(n: number, count: i32): i64 {
  let power: number;
  switch (count) {
    case 0: {
      return 0n;
    }
    case 1: {
      power = 10;
      break;
    }
    case 2: {
      power = 100;
      break;
    }
    case 3: {
      power = 1000;
      break;
    }
    default: {
      power = numberPowf(+10, +(count as number));
    }
  }
  return i64OfFloat((n - Math.floor(+n)) * power + 0.5);
}

export function fixedDecimalGetPluralOperand(fixedDecimal: FixedDecimal, operand: PluralOperand): number {
  switch (operand) {
    case PluralOperand.N: {
      return fixedDecimal.source;
    }
    case PluralOperand.I: {
      return Number(fixedDecimal.intValue);
    }
    case PluralOperand.F: {
      return Number(fixedDecimal.fractionDigits);
    }
    case PluralOperand.T: {
      let digits: i64 = fixedDecimal.fractionDigits;
      while (digits !== 0n && digits % 10n === 0n) {
        digits /= 10n;
      }
      return Number(digits);
    }
    case PluralOperand.V: {
      return fixedDecimal.fractionDigitCount as number;
    }
    default: {
      return 0;
    }
  }
}
