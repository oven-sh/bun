// Made by tools/from-rust/bun.sh.
import { load16, subarray } from "dough";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { U_MILLIS_PER_SECOND } from "./constants-3.ts";
import { DynTextBuf } from "./abstract.ts";
import { ArrayVecU8129 } from "./records.ts";
import { NameType } from "./records-7.ts";
import { TimeZoneGenericNames, TimeZoneKind, TimeZoneRule, TimeZoneTransition } from "./records-10.ts";
import type { TimeZone } from "./records-10.ts";
import { ThrownUErrorCode, ZoneIdKind } from "./records-11.ts";
import { DST_CHECK_RANGE } from "./tables-3.ts";
import { UNKNOWN_ZONE_ID } from "./tables-5.ts";
import { VecU16AsTextBuf } from "./behind-2.ts";
import { equalsTimeZoneRule } from "./members.ts";
import { equalsIgnoringCase } from "./icu-common-ustrcase.ts";
import { olsonTimeZoneGetNextTransition, olsonTimeZoneGetPreviousTransition } from "./icu-i18n-olsontz.ts";
import { getCanonicalCountry } from "./icu-i18n-zonemeta.ts";
import { getMetazoneId, getZoneIdByMetazone } from "./icu-i18n-zonemeta-2.ts";
import { timeZoneNamesDisplayName, timeZoneNamesFind, timeZoneNamesLoadMetaZone, timeZoneNamesLoadTimeZone } from "./icu-i18n-tznames.ts";
import { timeZoneGenericNamesAppendCached, timeZoneGenericNamesCountryOrCity } from "./icu-i18n-tzgnames.ts";
import { createSystemTimeZone, customId, timeZoneGetOffset } from "./icu-i18n-timezone.ts";
import { parseCustomId } from "./icu-i18n-timezone-2.ts";
import { formatParts } from "./icu-common-simpleformatter.ts";
import { deferOom_VecU16 } from "./icu-common-memory.ts";

export function timeZoneGenericNamesFormatGenericNonLocationName(
  timeZoneGenericNames: Pinned<TimeZoneGenericNames>,
  tz: TimeZone,
  tzid: Lasting<u16[]>,
  isLong: boolean,
  date: number,
  name: Pinned<Vec<u16>>,
): void {
  let genericType: NameType;
  let standardType: NameType;
  if (isLong) {
    genericType = NameType.LongGeneric;
    standardType = NameType.LongStandard;
  } else {
    genericType = NameType.ShortGeneric;
    standardType = NameType.ShortStandard;
  }
  const names = timeZoneGenericNames.timeZoneNames;
  const x: Bytes | null = timeZoneNamesFind(names, names.loaded.timeZones, tzid, timeZoneNamesLoadTimeZone, genericType);
  const own: Bytes = x !== null ? x : listed([]);
  if (Math.trunc(own.length / 2) !== 0) {
    const to = Math.trunc(own.length / 2);
    for (let i = 0; i < to; i++) {
      name.push(load16(own, i * 2));
    }
    return;
  }
  const mzid: Lasting<u16[]> | null = getMetazoneId(tzid, date);
  if (mzid === null) return;
  let result: TimeZoneRule | ThrownUErrorCode;
  try {
    result = timeZoneGetOffset(tz, date, false);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!!(result instanceof ThrownUErrorCode)) return;
  const offsets = result as TimeZoneRule;
  const x2: Bytes | null = timeZoneNamesFind(names, names.loaded.metaZones, mzid, timeZoneNamesLoadMetaZone, genericType);
  const mzName: Bytes = x2 !== null ? x2 : listed([]);
  let holds: boolean = offsets.dstSavings === 0;
  if (holds) {
    let x3: TimeZoneTransition | null;
    if (tz.kind === TimeZoneKind.Fixed) {
      x3 = null;
    } else {
      const zone = tz.value;
      x3 = olsonTimeZoneGetPreviousTransition(zone, date, true);
    }
    let holds2: boolean;
    if (x3 !== null) {
      const before = x3 as TimeZoneTransition;
      holds2 = date - before.time < DST_CHECK_RANGE && (before.from.dstSavings as i32) !== 0;
    } else {
      holds2 = false;
    }
    holds = !holds2;
  }
  let holds2: boolean = holds;
  if (holds2) {
    const x4 = tz as TimeZone;
    let x3: TimeZoneTransition | null;
    if (x4.kind === TimeZoneKind.Fixed) {
      x3 = null;
    } else {
      const zone = x4.value;
      x3 = olsonTimeZoneGetNextTransition(zone, date);
    }
    let holds3: boolean;
    if (x3 !== null) {
      const after = x3 as TimeZoneTransition;
      holds3 = after.time - date < DST_CHECK_RANGE && (after.to.dstSavings as i32) !== 0;
    } else {
      holds3 = false;
    }
    holds2 = !holds3;
  }
  const useStandard = holds2;
  if (useStandard) {
    const start = name.length;
    const rows: Bytes = timeZoneNamesDisplayName(names, tzid, standardType, date);
    const to = Math.trunc(rows.length / 2);
    for (let i = 0; i < to; i++) {
      name.push(load16(rows, i * 2));
    }
    const end = name.length;
    const to2 = Math.trunc(mzName.length / 2);
    for (let i = 0; i < to2; i++) {
      name.push(load16(mzName, i * 2));
    }
    let holds3: boolean = end > start;
    if (holds3) {
      let x3: Lasting<u16[]>;
      if (start <= end && end <= name.length) {
        const value: Lasting<u16[]> = subarray(name.room, start, end);
        x3 = value;
      } else {
        x3 = [];
      }
      let x4: Lasting<u16[]>;
      if (end <= name.length) {
        const value: Lasting<u16[]> = subarray(name.room, end, name.length);
        x4 = value;
      } else {
        x4 = [];
      }
      holds3 = !equalsIgnoringCase(x3, x4);
    }
    const differs = holds3;
    name.truncate(differs ? end : start);
    if (differs) return;
  }
  if (Math.trunc(mzName.length / 2) === 0) return;
  let x3: Bytes;
  if (timeZoneGenericNames.targetRegion.length <= 129) {
    const value: Bytes = cut(timeZoneGenericNames.targetRegion.units, 0, timeZoneGenericNames.targetRegion.length);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  const goldenId: Bytes | null = getZoneIdByMetazone(mzid, x3);
  let x4: Bytes | null;
  if (goldenId !== null) {
    let holds3: boolean = Math.trunc(goldenId.length / 2) !== 0;
    if (holds3) {
      const to = Math.trunc(goldenId.length / 2);
      holds3 = !(to === tzid.length && allFrom(0, to, i => load16(goldenId, i * 2) === tzid[i]));
    }
    x4 = holds3 ? goldenId : null;
  } else {
    x4 = null;
  }
  if (x4 !== null) {
    const goldenId2: Bytes = x4 as Bytes;
    const to = Math.trunc(goldenId2.length / 2);
    let result2: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      const all = pinned(new Vec<u16>());
      all.reserve(0 + to);
      for (let i = 0; i < to; i++) {
        all.push(load16(goldenId2, i * 2));
      }
      result2 = all;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    const all = deferOom_VecU16(result2) ?? pinned(new Vec<u16>());
    const custom = (given: [boolean, i32]): TimeZone => {
      const isNegative = given[0];
      const seconds = given[1];
      return {
        kind: TimeZoneKind.Fixed,
        id: customId(isNegative, seconds),
        rawOffset: Math.imul(isNegative ? 0 - seconds : seconds, U_MILLIS_PER_SECOND) | 0,
      };
    };
    let result3: TimeZone;
    try {
      const x5 = pinned(createSystemTimeZone(all.all()));
      result3 = { kind: TimeZoneKind.Olson, value: x5 };
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      const x5: [boolean, i32] | null = parseCustomId(all.all());
      result3 =
        x5 !== null ? custom(x5) : { kind: TimeZoneKind.Fixed, id: { kind: ZoneIdKind.Static, value: UNKNOWN_ZONE_ID }, rawOffset: 0 };
    }
    const wall: number = date + (offsets.rawOffset as number) + (offsets.dstSavings as number);
    let result4: TimeZoneRule | ThrownUErrorCode;
    try {
      result4 = timeZoneGetOffset(result3, wall, true);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result4 = e;
    }
    if (!!(result4 instanceof ThrownUErrorCode)) return;
    const golden = result4 as TimeZoneRule;
    if (!equalsTimeZoneRule(golden, offsets)) {
      if (tzid.length !== 0) {
        timeZoneGenericNamesAppendCached(timeZoneGenericNames, [tzid, [mzid, isLong]], name, (new_: Pinned<Vec<u16>>): void => {
          timeZoneGenericNamesPartialLocationName(timeZoneGenericNames, tzid, mzid, mzName, new_);
        });
      }
      return;
    }
  }
  const to = Math.trunc(mzName.length / 2);
  for (let i = 0; i < to; i++) {
    name.push(load16(mzName, i * 2));
  }
}

/** Appends a name such as "Pacific Time (Canada)". */
export function timeZoneGenericNamesPartialLocationName(
  timeZoneGenericNames: Pinned<TimeZoneGenericNames>,
  tzid: Lasting<u16[]>,
  mzid: Lasting<u16[]>,
  mzName: Bytes,
  name: Pinned<Vec<u16>>,
): void {
  const country: Pinned<ArrayVecU8129> | null = getCanonicalCountry(tzid);
  const isGolden = (country2: Pinned<ArrayVecU8129>): boolean => {
    let x: Bytes;
    if (country2.length <= 129) {
      const value: Bytes = cut(country2.units, 0, country2.length);
      x = value;
    } else {
      x = NOTHING;
    }
    const x2: Bytes = x;
    const x3: Bytes | null = getZoneIdByMetazone(mzid, x2);
    let holds: boolean;
    if (x3 !== null) {
      const to = Math.trunc(x3.length / 2);
      holds = to === tzid.length && allFrom(0, to, i => load16(x3, i * 2) === tzid[i]);
    } else {
      holds = false;
    }
    const holds2: boolean = holds;
    return holds2;
  };
  const location = pinned(
    timeZoneGenericNamesCountryOrCity(timeZoneGenericNames, tzid, country !== null && isGolden(country) ? country : null),
  );
  if (location.length === 0 && country === null) location.add(tzid);
  const to = Math.trunc(mzName.length / 2);
  let result: Pinned<Vec<u16>> | ThrownUErrorCode;
  try {
    const all = pinned(new Vec<u16>());
    all.reserve(0 + to);
    for (let i = 0; i < to; i++) {
      all.push(load16(mzName, i * 2));
    }
    result = all;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  const all: Lasting<Lasting<u16[]>[]> = [location.all(), (deferOom_VecU16(result) ?? pinned(new Vec<u16>())).all()];
  const appendTo: DynTextBuf = new VecU16AsTextBuf(name);
  const all2: Lasting<u16[]> =
    timeZoneGenericNames.fallbackFormat.compiledPattern.length === 0 ? [0] : timeZoneGenericNames.fallbackFormat.compiledPattern.all();
  let x: Lasting<u16[]>;
  if (1 <= all2.length) {
    const value: Lasting<u16[]> = subarray(all2, 1);
    x = value;
  } else {
    x = [];
  }
  const x2: Lasting<u16[]> = x;
  formatParts(x2, all, appendTo);
}
