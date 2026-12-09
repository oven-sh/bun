// Made by tools/from-rust/bun.sh.
import { bitOf, ch, i64, int, load16, subarray, u64 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar, listed, orderOfBytes } from "../rust/buf.ts";
import { Vec, partitionPoint, pinned, sortPart } from "../rust/vec.ts";
import { u64OfFloat, usizeOfInt } from "../rust/integers.ts";
import { orderOfOptions } from "../rust/formatting.ts";
import { ALIAS_OFFSET, AND, INITIAL_PER } from "./constants.ts";
import { MEASUNIT_EXTRA_PER, POWER_OFFSET, PREFIX_OFFSET, SIMPLE_UNIT_OFFSET, SYNTAX_ERROR, TIMES } from "./constants-2.ts";
import {
  UMEASURE_PREFIX_INTERNAL_ONE_BIN,
  UMEASURE_PREFIX_ONE,
  URES_ALIAS,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INVALID_FORMAT_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
  U_MISSING_RESOURCE_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { CharstrSpan, Complexity, CowU8sKind } from "./records-2.ts";
import type { CowU8s } from "./records-2.ts";
import { HashMapU8sU32 } from "./records-4.ts";
import type { Items } from "./records-4.ts";
import { MapEntryU8sU32Kind } from "./records-5.ts";
import type { MapEntryU8sU32 } from "./records-5.ts";
import { MapOccupiedEntryU8sU32, MapVacantEntryU8sU32 } from "./records-6.ts";
import { MeasunitExtraParser, MeasunitExtraTokenKind, MeasureUnitImpl, Opened } from "./records-7.ts";
import type { MeasunitExtraToken } from "./records-7.ts";
import { ResourceValue } from "./records-8.ts";
import { SimpleUnit, SingleUnitImpl, SingleUnitOrConstantKind, Stem } from "./records-9.ts";
import type { SingleUnitOrConstant } from "./records-9.ts";
import { UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode, UnitExtras } from "./records-11.ts";
import { BYTES_2D, BYTES_2D_AND_2D, BYTES_2D_PER_2D, BYTES_ALIAS_2F_UNIT, BYTES_CONVERTUNITS, BYTES_CUBIC_2D } from "./literals.ts";
import {
  BYTES_METADATA,
  BYTES_PER_2D,
  BYTES_REPLACEMENT,
  BYTES_SQUARE_2D,
  BYTES_TARGET,
  BYTES_UNITQUANTITIES,
  BYTES_UNITS,
} from "./literals-2.ts";
import { MEASUNIT_DATA_PREFIXES_AT_HAND, UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { U_ICUDATA_ALIAS } from "./tables-3.ts";
import { POWERS, PREFIX_NAMES } from "./tables-5.ts";
import { UNIT_EXTRAS } from "./tables-6.ts";
import { FnAsResourceSink } from "./behind.ts";
import {
  charStringsAdd,
  charStringsGet,
  charstrDecimal,
  smallCharsAdd,
  smallCharsDefault,
  smallCharsDeref,
  smallCharsReserveAppend,
} from "./icu-common-charstr.ts";
import { packedStrsAt_1576, packedStrsAt_33142 } from "./icu-common-packed-strs.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { stringToDouble } from "./icu-i18n-number-decnum.ts";
import { tryConcat_U8 } from "./model-bun-icu-common.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import { onceBoxGetOrInitCachingErr_UnitExtrasFn } from "./icu-common-umutex-2.ts";
import { measunitExtraParserNextSingleUnitOrConstant, measureUnitImplAppendSingleUnit } from "./icu-i18n-measunit-extra-2.ts";
import { entryOpenDirect, openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKey, uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { putAliasTarget, uresGetAllItemsWithFallback } from "./icu-common-uresbund-4.ts";
import { resGetDataString, resourceDataItemAt, resourceDataKeyAt } from "./icu-common-uresdata.ts";
import { resourceTableGet, resourceValueGetArray, resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import { hashMapDefault_U8sU32BuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

/** Compares by the order of units in an identifier. */
export function singleUnitImplCompareTo(singleUnitImpl: SingleUnitImpl, other: SingleUnitImpl): int {
  const key = (unit: SingleUnitImpl): [boolean, u32, u32, [i32, i32]] => {
    const base = unit.unitPrefix < 0 ? 0x400 : 10;
    const power =
      unit.unitPrefix < 0 ? (unit.unitPrefix - UMEASURE_PREFIX_INTERNAL_ONE_BIN) | 0 : (unit.unitPrefix - UMEASURE_PREFIX_ONE) | 0;
    const size = base === 0x400 ? Math.imul(power, 3) | 0 : power;
    const x = unit.simpleUnit;
    const category = x.category;
    const index = x.index;
    return [unit.dimensionality < 0, category, index, [size, base]];
  };
  const pair: [boolean, u32, u32, [i32, i32]] = key(singleUnitImpl);
  const pair2: [boolean, u32, u32, [i32, i32]] = key(other);
  const x = pair[0];
  const x2 = pair2[0];
  const x3 = pair[1];
  const x4 = pair2[1];
  const x5 = pair[2];
  const x6 = pair2[2];
  const pair3: [i32, i32] = pair2[3];
  const pair4: [i32, i32] = pair[3];
  const x7 = pair3[0];
  const x8 = pair4[0];
  const x9 = pair3[1];
  const x10 = pair4[1];
  return (
    bitOf(x) - bitOf(x2) ||
    (x3 < x4 ? -1 : bitOf(x3 > x4)) ||
    (x5 < x6 ? -1 : bitOf(x5 > x6)) ||
    (x7 < x8 ? -1 : bitOf(x7 > x8)) ||
    (x9 < x10 ? -1 : bitOf(x9 > x10))
  );
}

export function singleUnitImplDiffersOnlyInPower(singleUnitImpl: SingleUnitImpl, other: SingleUnitImpl): boolean {
  "use inline";
  return singleUnitImpl.simpleUnit.index === other.simpleUnit.index && singleUnitImpl.unitPrefix === other.unitPrefix;
}

/** Appends the identifier, ignoring the sign of the dimensionality. */
export function singleUnitImplAppendNeutralIdentifier(singleUnitImpl: SingleUnitImpl, result: Pinned<Buf>): void {
  const power = Math.abs(singleUnitImpl.dimensionality);
  matched: {
    switch (power) {
      case 1: {
        break matched;
      }
      case 2: {
        result.addShort(0x2d657261757173n, 7);
        break matched;
      }
      case 3: {
        result.addShort(0x2d6369627563n, 6);
        break matched;
      }
    }
    if (power <= 15) {
      result.addShort(0x776f70n, 3);
      const result2 = pinned(charstrDecimal(i64(power)));
      let x: Bytes;
      if (result2.length <= 20) {
        const value: Bytes = cut(result2.units, 0, result2.length);
        x = value;
      } else {
        x = NOTHING;
      }
      result.add(x);
      result.push(ch("-"));
      break matched;
    }
    throw new ThrownUErrorCode(SYNTAX_ERROR);
  }
  let found: [Bytes, i32] | null = null;
  for (let i = 0; i < 32; i++) {
    const item: Bytes = packedStrsAt_33142(PREFIX_NAMES, i);
    const item2 = MEASUNIT_DATA_PREFIXES_AT_HAND[i];
    if (item2 === singleUnitImpl.unitPrefix) {
      found = [item, item2];
      break;
    }
  }
  const result2: [Bytes, i32] | null = found;
  if (result2 !== null) {
    const name: Bytes = result2[0];
    result.add(name);
  }
  result.add(singleUnitImpl.simpleUnit.id);
}

export function measureUnitImplDefault(): MeasureUnitImpl {
  "use inline";
  return new MeasureUnitImpl(Complexity.Single, new Vec<SingleUnitImpl>(), new Buf(), 0n);
}

export function stemToken(stem: Stem): MeasunitExtraToken {
  const name = stem.name;
  const value = stem.value;
  const category = stem.category;
  {
    switch (value) {
      case MEASUNIT_EXTRA_PER: {
        return { kind: MeasunitExtraTokenKind.Per };
      }
      case TIMES: {
        return { kind: MeasunitExtraTokenKind.Times };
      }
      case AND: {
        return { kind: MeasunitExtraTokenKind.And };
      }
      case INITIAL_PER: {
        return { kind: MeasunitExtraTokenKind.InitialPer };
      }
    }
    if (value >= 0x100 && value < 0x200) {
      return { kind: MeasunitExtraTokenKind.Power, value: (value - POWER_OFFSET) | 0 };
    }
    if (value >= 0x200 && value < 51200) {
      return { kind: MeasunitExtraTokenKind.SimpleUnit, value: new SimpleUnit(name, ((value - SIMPLE_UNIT_OFFSET) | 0) >>> 0, category) };
    }
    if (value >= 51200) {
      return { kind: MeasunitExtraTokenKind.Alias, value: usizeOfInt((value - ALIAS_OFFSET) | 0) };
    }
    return { kind: MeasunitExtraTokenKind.Prefix, value: (value - PREFIX_OFFSET) | 0 };
  }
}

export function unitExtrasLoad(): UnitExtras {
  const x = entryOpenDirect(null, BYTES_UNITS);
  const units = pinned(uResourceBundleRoot(x, x));
  const quantities = pinned(uResourceBundleGetByKey(units, BYTES_UNITQUANTITIES)).resource;
  const categories: Gc<Ref<HashMapU8sU32>> = new Ref<HashMapU8sU32>(hashMapDefault_U8sU32BuildHasherDefaultOneShotHasher());
  const self = resourceValueGetArray(quantities);
  const origin = self.origin;
  const items = self.items;
  const length = items.second;
  for (let i = 0; i < length; i++) {
    const item = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, i));
    const self2 = resourceValueGetTable(item);
    const origin2 = self2.origin;
    const keys = self2.keys;
    const items2 = self2.items;
    const length2 = items2.second;
    for (let i2 = 0; i2 < length2; i2++) {
      const key: Bytes = resourceDataKeyAt(origin2.entry.data, keys, i2);
      const value = new ResourceValue(origin2.entry, origin2.validLocaleEntry, resourceDataItemAt(origin2.entry.data, items2, i2));
      const value2: usize | null = indexOfChar(key, 0);
      const to = value2 !== null ? value2 : 0;
      let x2: Bytes;
      if (to <= key.length) {
        const value3: Bytes = cut(key, 0, to);
        x2 = value3;
      } else {
        x2 = NOTHING;
      }
      const x22: Bytes = x2;
      let state: u32 = 0;
      state = Math.imul((state ^ x22.length) >>> 0, 0x1000193) >>> 0;
      const lent = new Ref<u32>(state);
      oneShotHasherWrite(lent, x22);
      state = lent.value;
      const hash: u64 = u64(state);
      const at: usize | null = placesFind_Fn(categories.value.places, hash, (i3: usize): boolean =>
        isSame(categories.value.keys.room[i3], x22),
      );
      const x4: MapEntryU8sU32 =
        at !== null
          ? { kind: MapEntryU8sU32Kind.Occupied, value: new MapOccupiedEntryU8sU32(categories, at) }
          : { kind: MapEntryU8sU32Kind.Vacant, value: new MapVacantEntryU8sU32(categories, hash, x22) };
      let x3: u32 | null;
      if (x4.kind === MapEntryU8sU32Kind.Occupied) {
        const it = x4.value;
        const to2 = it.map;
        const at6 = it.at;
        const old = to2.value.values.room[at6];
        to2.value.values.room[at6] = i as u32;
        x3 = old;
      } else {
        const it = x4.value;
        const to2 = it.map;
        const hash2: u64 = it.hash;
        to2.value.keys.push(it.key);
        to2.value.values.push(i);
        placesAdd(to2.value.places, hash2);
        x3 = null;
      }
    }
  }
  const syntax: Lasting<[Bytes, i32][]> = [
    [BYTES_2D_PER_2D, MEASUNIT_EXTRA_PER],
    [BYTES_2D, TIMES],
    [BYTES_2D_AND_2D, AND],
    [BYTES_PER_2D, INITIAL_PER],
    [BYTES_SQUARE_2D, POWER_OFFSET + 2],
    [BYTES_CUBIC_2D, POWER_OFFSET + 3],
  ];
  const from = POWER_OFFSET + 2;
  const stems = pinned(new Vec<Stem>());
  {
    {
      for (let i = 0; i < 32; i++) {
        const name: Bytes = packedStrsAt_33142(PREFIX_NAMES, i);
        const prefix = MEASUNIT_DATA_PREFIXES_AT_HAND[i];
        const value = (PREFIX_OFFSET + prefix) | 0;
        stems.push(new Stem(name, value, 0));
      }
      for (const item of syntax) {
        stems.push(new Stem(item[0], item[1], 0));
      }
    }
    for (let i = 0; i < 14; i++) {
      const name: Bytes = packedStrsAt_1576(POWERS, i);
      const value = from + i;
      stems.push(new Stem(name, value, 0));
    }
  }
  const rates = resourceValueGetTable(pinned(uResourceBundleGetByKey(units, BYTES_CONVERTUNITS)).resource);
  const origin2 = rates.origin;
  const keys = rates.keys;
  const items2 = rates.items;
  const x3 = items2 as Items;
  const length2 = x3.second;
  let count = 0;
  for (let i = 0; i < length2; i++) {
    const key: Bytes = resourceDataKeyAt(origin2.entry.data, keys, i);
    const value = new ResourceValue(origin2.entry, origin2.validLocaleEntry, resourceDataItemAt(origin2.entry.data, items2, i));
    const value2: usize | null = indexOfChar(key, 0);
    const to = value2 !== null ? value2 : 0;
    let x2: Bytes;
    if (to <= key.length) {
      const value3: Bytes = cut(key, 0, to);
      x2 = value3;
    } else {
      x2 = NOTHING;
    }
    const x22: Bytes = x2;
    if (isText(x22, "kilogram")) continue;
    const i2 = count++;
    const x4: ResourceValue | null = resourceTableGet(resourceValueGetTable(value), BYTES_TARGET);
    if (x4 === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    const x5: Bytes | null = resGetDataString(x4.entry.data, x4.res);
    if (x5 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
    const to2 = Math.trunc(x5.length / 2);
    let x6: Bytes;
    if (to2 > 0) {
      const to3 = to2 - 1;
      const units2: Bytes = x5.subarray(0, to3 * 2);
      x6 = units2;
    } else {
      x6 = listed([]);
    }
    const x62: Bytes = x6;
    const to3 = Math.trunc(x62.length / 2);
    const chars2 = pinned(smallCharsDefault());
    if (
      !allFrom(0, to3, i3 => {
        const c = load16(x62, i3 * 2);
        const at = c >>> 5;
        return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
      })
    ) {
      throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
    }
    if (smallCharsDeref(chars2).length + to3 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const x8 = smallCharsReserveAppend(chars2, to3);
    for (let i3 = 0; i3 < to3; i3++) {
      const item = load16(x62, i3 * 2) & 255;
      smallCharsAdd(chars2, item);
    }
    const result: Bytes = smallCharsDeref(chars2);
    let state: u32 = 0;
    state = Math.imul((state ^ result.length) >>> 0, 0x1000193) >>> 0;
    const lent = new Ref<u32>(state);
    oneShotHasherWrite(lent, result);
    state = lent.value;
    const x7: usize | null = placesFind_Fn(categories.value.places, u64(state), (i3: usize): boolean =>
      isSame(result, categories.value.keys.room[i3]),
    );
    if (x7 === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    const category = categories.value.values.room[x7];
    stems.push(new Stem(x22, (SIMPLE_UNIT_OFFSET + i2) | 0, category));
  }
  const replacements = pinned(new Vec<CharstrSpan>());
  const replacementChars = pinned(new Buf());
  let replacementsLength: usize = 0;
  const sink = (name: Bytes, value: ResourceValue): void => {
    stems.push(new Stem(name, (ALIAS_OFFSET + replacements.length) | 0, 0));
    const x2: ResourceValue | null = resourceTableGet(resourceValueGetTable(value), BYTES_REPLACEMENT);
    if (x2 === null) throw new ThrownUErrorCode(U_MISSING_RESOURCE_ERROR);
    const x4: Bytes | null = resGetDataString(x2.entry.data, x2.res);
    if (x4 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
    const to = Math.trunc(x4.length / 2);
    let x5: Bytes;
    if (to > 0) {
      const to2 = to - 1;
      const units2: Bytes = x4.subarray(0, to2 * 2);
      x5 = units2;
    } else {
      x5 = listed([]);
    }
    const x52: Bytes = x5;
    const to2 = Math.trunc(x52.length / 2);
    const chars2 = pinned(smallCharsDefault());
    if (
      !allFrom(0, to2, i => {
        const c = load16(x52, i * 2);
        const at = c >>> 5;
        return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
      })
    ) {
      throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
    }
    if (smallCharsDeref(chars2).length + to2 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    const x7 = smallCharsReserveAppend(chars2, to2);
    for (let i = 0; i < to2; i++) {
      const item = load16(x52, i * 2) & 255;
      smallCharsAdd(chars2, item);
    }
    replacementsLength += smallCharsDeref(chars2).length + 1;
    const result: Bytes = smallCharsDeref(chars2);
    let count2 = 0;
    for (const item of result) {
      if (item === 0) break;
      count2++;
    }
    let x6: Bytes;
    if (count2 <= result.length) {
      const value2: Bytes = cut(result, 0, count2);
      x6 = value2;
    } else {
      x6 = NOTHING;
    }
    const x62: Bytes = x6;
    replacements.push(charStringsAdd(replacementChars, x62));
  };
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const metadata = pinned(openWithType(U_ICUDATA_ALIAS, BYTES_METADATA, UResOpenType.LocaleDefaultRoot, lent));
  const putChildren = (table: ResourceValue): void => {
    const self2 = resourceValueGetTable(table);
    const origin3 = self2.origin;
    const keys2 = self2.keys;
    const items3 = self2.items;
    const length3 = items3.second;
    for (let i = 0; i < length3; i++) {
      const key: Bytes = resourceDataKeyAt(origin3.entry.data, keys2, i);
      const value = new ResourceValue(origin3.entry, origin3.validLocaleEntry, resourceDataItemAt(origin3.entry.data, items3, i));
      const value2: usize | null = indexOfChar(key, 0);
      const to = value2 !== null ? value2 : 0;
      let x2: Bytes;
      if (to <= key.length) {
        const value3: Bytes = cut(key, 0, to);
        x2 = value3;
      } else {
        x2 = NOTHING;
      }
      const x22: Bytes = x2;
      if (value.res >>> 28 === URES_ALIAS) {
        putAliasTarget(value, (target: ResourceValue): void => {
          sink(x22, target);
        });
      } else {
        sink(x22, value);
      }
    }
  };
  uresGetAllItemsWithFallback(metadata, BYTES_ALIAS_2F_UNIT, new FnAsResourceSink(putChildren));
  sortPart(stems.room, 0, stems.length, (x2, y) => orderOfBytes(x2.name, y.name));
  return new UnitExtras(stems, replacements, replacementChars, replacementsLength);
}

/** Returns the longest token at the start of `text` and its length. */
export function unitExtrasLongestToken(unitExtras: UnitExtras, text: Bytes): [MeasunitExtraToken, usize] | null {
  let found: Stem | null = null as Stem | null;
  let stems: Lasting<Stem[]> = unitExtras.stems.all();
  for (let depth = 0; depth < text.length; depth++) {
    const byte = text[depth];
    const from = partitionPoint(
      stems,
      0,
      stems.length,
      (stem: Stem): boolean =>
        orderOfOptions(depth < stem.name.length ? stem.name[depth] : null, byte, (x, y) => (x < y ? -1 : bitOf(x > y))) < 0,
    );
    let x: Lasting<Stem[]>;
    if (from <= stems.length) {
      const value: Lasting<Stem[]> = subarray(stems, from);
      x = value;
    } else {
      x = [];
    }
    stems = x;
    const to = partitionPoint(stems, 0, stems.length, (stem: Stem): boolean => depth < stem.name.length && stem.name[depth] === byte);
    let x2: Lasting<Stem[]>;
    if (to <= stems.length) {
      const value: Lasting<Stem[]> = subarray(stems, 0, to);
      x2 = value;
    } else {
      x2 = [];
    }
    stems = x2;
    if (!(stems.length > 0)) break;
    const stem = stems[0];
    if (stem.name.length === depth + 1) found = stem;
  }
  const x: Stem | null = found;
  return x !== null ? [stemToken(x), x.name.length] : null;
}

/** Parses an integer from 1 to 2^63. */
export function parseConstant(text: Bytes): u64 {
  const x: number | null = stringToDouble(text);
  if (x === null) throw new ThrownUErrorCode(SYNTAX_ERROR);
  const whole: u64 = u64OfFloat(x);
  if (x >= 1 && x <= Number(0x7fffffffffffffffn) && x - Number(whole) <= 1e-9) return whole;
  throw new ThrownUErrorCode(SYNTAX_ERROR);
}

export function measunitExtraParserParse(source: Bytes): MeasureUnitImpl {
  const parser = pinned(
    new MeasunitExtraParser(
      onceBoxGetOrInitCachingErr_UnitExtrasFn(UNIT_EXTRAS, unitExtrasLoad),
      { kind: CowU8sKind.Borrowed, value: source },
      0,
      false,
      source.length,
      0,
    ),
  );
  const result = pinned(measureUnitImplDefault());
  for (;;) {
    const x3 = parser.index;
    const x2 = parser.source;
    let x: Bytes;
    if (x2.kind === CowU8sKind.Borrowed) {
      const it = x2.value;
      x = it;
    } else {
      const it = x2.value;
      x = it.bytes();
    }
    if (!(x3 < x.length)) break;
    let unit: SingleUnitImpl;
    let sawAnd: boolean;
    const x4: SingleUnitOrConstant = measunitExtraParserNextSingleUnitOrConstant(parser);
    switch (x4.kind) {
      case SingleUnitOrConstantKind.ConstantDenominator: {
        if (result.constantDenominator > 0n) throw new ThrownUErrorCode(SYNTAX_ERROR);
        const constant: u64 = x4.value;
        result.constantDenominator = constant;
        result.complexity = Complexity.Compound as Complexity;
        continue;
      }
      case SingleUnitOrConstantKind.SingleUnit: {
        const unit2 = x4.unit;
        const sawAnd2 = x4.sawAnd;
        unit = unit2;
        sawAnd = sawAnd2;
        break;
      }
    }
    const isAdded = measureUnitImplAppendSingleUnit(result, unit);
    if (sawAnd && !isAdded) throw new ThrownUErrorCode(SYNTAX_ERROR);
    const complexity = sawAnd ? Complexity.Mixed : Complexity.Compound;
    const x5 = result.singleUnits.length;
    if (!(x5 < 2)) {
      if (x5 === 2) {
        result.complexity = complexity as Complexity;
      } else if (result.complexity !== complexity) {
        throw new ThrownUErrorCode(SYNTAX_ERROR);
      }
    }
  }
  if (result.singleUnits.length === 0) throw new ThrownUErrorCode(SYNTAX_ERROR);
  return result.moved();
}

/** Fails at the end of the source. */
export function measunitExtraParserNextToken(measunitExtraParser: Pinned<MeasunitExtraParser>): MeasunitExtraToken {
  const x2 = measunitExtraParser.source;
  let x: Bytes;
  if (x2.kind === CowU8sKind.Borrowed) {
    const it = x2.value;
    x = it;
  } else {
    const it = x2.value;
    x = it.bytes();
  }
  let x3: Bytes;
  if (measunitExtraParser.index <= x.length) {
    const value: Bytes = cut(x, measunitExtraParser.index);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  const x4: [MeasunitExtraToken, usize] | null = unitExtrasLongestToken(measunitExtraParser.extras, x3);
  if (x4 === null) {
    const x5: [Bytes, Bytes | null] = cstringSplitOnce(x3, ch("-"));
    const constant: Bytes = x5[0];
    measunitExtraParser.index += constant.length;
    const x6: u64 = parseConstant(constant);
    return { kind: MeasunitExtraTokenKind.ConstantDenominator, value: x6 };
  }
  const token: MeasunitExtraToken = x4[0];
  const length = x4[1];
  measunitExtraParser.index += length;
  return token;
}

export function measunitExtraParserProcessAlias(measunitExtraParser: Pinned<MeasunitExtraParser>, alias: usize): void {
  if (!(alias < measunitExtraParser.extras.replacements.length)) throw new ThrownUErrorCode(SYNTAX_ERROR);
  const replacement: Bytes = charStringsGet(
    measunitExtraParser.extras.replacementChars,
    measunitExtraParser.extras.replacements.room[alias],
  );
  const x2 = measunitExtraParser.source;
  let x: Bytes;
  if (x2.kind === CowU8sKind.Borrowed) {
    const it = x2.value;
    x = it;
  } else {
    const it = x2.value;
    x = it.bytes();
  }
  const remaining = x.length - measunitExtraParser.index;
  if (remaining < measunitExtraParser.callerLength) {
    measunitExtraParser.callerLength = remaining;
    measunitExtraParser.nestedAliasBudget = measunitExtraParser.extras.replacementsLength;
  } else {
    if (!(measunitExtraParser.nestedAliasBudget >= replacement.length)) throw new ThrownUErrorCode(SYNTAX_ERROR);
    measunitExtraParser.nestedAliasBudget = measunitExtraParser.nestedAliasBudget - replacement.length;
  }
  const x4 = measunitExtraParser.source as CowU8s;
  let x3: Bytes;
  if (x4.kind === CowU8sKind.Borrowed) {
    const it = x4.value;
    x3 = it;
  } else {
    const it = x4.value;
    x3 = it.bytes();
  }
  let x5: Bytes;
  if (measunitExtraParser.index <= x3.length) {
    const value: Bytes = cut(x3, measunitExtraParser.index);
    x5 = value;
  } else {
    x5 = NOTHING;
  }
  measunitExtraParser.source = { kind: CowU8sKind.Owned, value: pinned(tryConcat_U8([replacement, x5])) } as CowU8s;
  measunitExtraParser.index = 0;
}
