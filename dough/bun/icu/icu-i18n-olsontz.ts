// Made by tools/from-rust/bun.sh.
import { i64, int, load32, wrapI64 } from "dough";
import { Ref, unreachable, wrappingSub } from "../rust/core.ts";
import { cut, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed, zeros } from "../rust/buf.ts";
import { Pulled, Vec, pinned } from "../rust/vec.ts";
import { checkedAddI32, i64OfFloat, saturatingSubI64 } from "../rust/integers.ts";
import { timeForIcu } from "../rust/icu.ts";
import { DAYS_FROM_1_TO_1970 } from "./constants.ts";
import { OLSONTZ_MAX_LENGTH, SECONDS_PER_DAY } from "./constants-2.ts";
import {
  URES_BINARY,
  URES_INT_VECTOR,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INVALID_FORMAT_ERROR,
  U_MILLIS_PER_DAY,
  U_MILLIS_PER_HOUR,
  U_MILLIS_PER_SECOND,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { AnnualRules, AnnualTimeZoneRule } from "./records.ts";
import { DateTimeRule } from "./records-2.ts";
import { FinalZone } from "./records-3.ts";
import { History } from "./records-4.ts";
import { LocalOptions } from "./records-5.ts";
import { OlsonTimeZone } from "./records-7.ts";
import { TimeZoneRule, TimeZoneTransition, UResourceBundle } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_FINALRAW, BYTES_FINALRULE, BYTES_FINALYEAR } from "./literals.ts";
import { BYTES_TRANS, BYTES_TRANSPOST32, BYTES_TRANSPRE32, BYTES_TYPEMAP, BYTES_TYPEOFFSETS } from "./literals-2.ts";
import { ALL_LOCALES_TABLE } from "./tables.ts";
import { ONE_DAY } from "./tables-3.ts";
import { BYTES_VIEW_EMPTY_I324, LOCAL_OPTIONS_DEFAULT } from "./tables-6.ts";
import { equalsTimeZoneRule } from "./members.ts";
import {
  annualRulesNextTransition,
  annualRulesPreviousTransition,
  newSimpleRules,
  simpleRulesGetOffset,
  simpleRulesGetOffsetFromLocal,
} from "./icu-i18n-simpletz.ts";
import { fieldsToDay, yearAndDay } from "./icu-i18n-gregoimp.ts";
import { getCanonicalCldrId } from "./icu-i18n-zonemeta.ts";
import { timeZoneLoadRule } from "./icu-i18n-timezone.ts";
import { uResourceBundleGetValueByKey } from "./icu-common-uresbund-3.ts";
import { resGetDataString } from "./icu-common-uresdata.ts";
import { resourceValueGetInt, resourceValuePayload } from "./icu-common-uresdata-2.ts";

export function intVector(zone: Pinned<UResourceBundle>, key: Bytes): Bytes {
  const x: Bytes = resourceValuePayload(uResourceBundleGetValueByKey(zone, key), URES_INT_VECTOR, 4);
  const length = x.length;
  const count = Math.trunc(length / 4);
  return x.subarray(0, count * 4);
}

export function newHistory(zone: Pinned<UResourceBundle>): History {
  const times = (key: Bytes, step: usize): Bytes => {
    let result: Bytes | ThrownUErrorCode;
    try {
      result = intVector(zone, key);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const result2: Bytes | ThrownUErrorCode = result;
    if (!(result2 instanceof ThrownUErrorCode)) {
      const times: Bytes = result2 as Bytes;
      if (Math.trunc(times.length / 4) <= OLSONTZ_MAX_LENGTH && Math.trunc(times.length / 4) % step === 0) return times;
    }
    if (!(result2 instanceof ThrownUErrorCode)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    if (result2 instanceof ThrownUErrorCode && result2.error === 2) return BYTES_VIEW_EMPTY_I324;
    if (!(result2 instanceof ThrownUErrorCode)) unreachable();
    const code = result2.error as i32;
    throw new ThrownUErrorCode(code);
  };
  const rows: Bytes = times(BYTES_TRANSPRE32, 2);
  const to = Math.trunc(rows.length / 4) * 4;
  const units: Bytes = cut(rows, 0, to);
  const count = Math.trunc(to / 4);
  const units2: Bytes = units.subarray(0, count * 4);
  const count2 = Math.trunc(count / 2);
  const rows2: Bytes = times(BYTES_TRANS, 1);
  const to2 = Math.trunc(rows2.length / 4) * 4;
  const units3: Bytes = cut(rows2, 0, to2);
  const count3 = Math.trunc(to2 / 4);
  const pre32: Bytes = units2.subarray(0, count2 * 8);
  const times32: Bytes = units3.subarray(0, count3 * 4);
  const rows3: Bytes = times(BYTES_TRANSPOST32, 2);
  const to3 = Math.trunc(rows3.length / 4) * 4;
  const units4: Bytes = cut(rows3, 0, to3);
  const count4 = Math.trunc(to3 / 4);
  const units5: Bytes = units4.subarray(0, count4 * 4);
  const count5 = Math.trunc(count4 / 2);
  const post32: Bytes = units5.subarray(0, count5 * 8);
  const total = Math.trunc(pre32.length / 8) + Math.trunc(times32.length / 4) + Math.trunc(post32.length / 8);
  const count6 = total <= OLSONTZ_MAX_LENGTH ? total : 0;
  const typeOffsets: Bytes = intVector(zone, BYTES_TYPEOFFSETS);
  const x = Math.trunc(typeOffsets.length / 4);
  if (!(x >= 2 && x < OLSONTZ_MAX_LENGTH) || !(Math.trunc(typeOffsets.length / 4) % 2 === 0))
    throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  let typeMap2: Bytes = ALL_LOCALES_TABLE;
  if (count6 > 0) {
    typeMap2 = resourceValuePayload(uResourceBundleGetValueByKey(zone, BYTES_TYPEMAP), URES_BINARY, 1);
    if (typeMap2.length !== count6) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  }
  const to4 = Math.trunc(typeOffsets.length / 4) * 4;
  const units6: Bytes = cut(typeOffsets, 0, to4);
  const count7 = Math.trunc(to4 / 4);
  const units7: Bytes = units6.subarray(0, count7 * 4);
  const count8 = Math.trunc(count7 / 2);
  return new History(pre32, times32, post32, units7.subarray(0, count8 * 8), typeMap2);
}

export function historySeconds(history: Pinned<History>, index: usize): i64 {
  "use inline";
  const to = Math.trunc(history.times32.length / 4);
  const at = wrappingSub(index, Math.trunc(history.pre32.length / 8));
  if (at < to) {
    const time = kept(cut(history.times32, at * 4, at * 4 + 4));
    return i64(load32(time, 0) | 0);
  }
  return historySeconds64(history, index);
}

export function historySeconds64(history: Pinned<History>, index: usize): i64 {
  const to = Math.trunc(history.pre32.length / 8);
  let x: Bytes;
  if (index < to) {
    const time: Bytes = history.pre32.subarray(index * 2 * 4, (index * 2 + 2) * 4).slice();
    x = time.slice();
  } else {
    const to2 = Math.trunc(history.post32.length / 8);
    const at = wrappingSub(index, Math.trunc(history.pre32.length / 8) + Math.trunc(history.times32.length / 4));
    let x2: Bytes;
    if (at < to2) {
      const value: Bytes = history.post32.subarray(at * 2 * 4, (at * 2 + 2) * 4).slice();
      x2 = value.slice();
    } else {
      x2 = zeros(8);
    }
    x = x2;
  }
  const high = kept(cut(x, 0, 4));
  const low = kept(cut(x, 4, 8));
  return wrapI64(i64(load32(high, 0) | 0) << 32n) | i64(load32(low, 0));
}

/** Returns the last index before `end` for whose time in seconds `predicate` holds. The times need not be sorted. */
export function historyRfind_Fn(history: Pinned<History>, end: usize, predicate: (a: i64) => boolean): usize | null {
  const start32 = Math.min(end, Math.trunc(history.pre32.length / 8));
  const end32 = Math.min(end, Math.trunc(history.pre32.length / 8) + Math.trunc(history.times32.length / 4));
  const find64 = (range: [usize, usize]): usize | null => {
    const from = range[0];
    const end2 = range[1];
    const all: Pinned<Vec<usize>> = pinned(new Vec<usize>());
    all.reserve(Math.max(end2 - from, 0));
    for (let item = from; item < end2; item++) {
      all.push(item);
    }
    const range2 = new Pulled<usize>(all.all());
    let found: usize | null = null;
    for (;;) {
      if (!range2.has()) break;
      const item = range2.takeLast();
      if (predicate(historySeconds64(history, item))) {
        found = item;
        break;
      }
    }
    const result: usize | null = found;
    return result;
  };
  const to = Math.trunc(history.times32.length / 4);
  const to2 = end32 - start32;
  let x: Bytes;
  if (to2 <= to) {
    const value: Bytes = history.times32.subarray(0, to2 * 4);
    x = value;
  } else {
    x = listed([]);
  }
  const times32: Bytes = x;
  const find32 = (): usize | null => {
    const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, Math.trunc(times32.length / 4)]);
    const from = lent.value[0];
    const end2 = lent.value[1];
    let found: usize | null = null;
    for (let item = end2 - 1; item >= from; item--) {
      const to3 = Math.trunc(times32.length / 4);
      let x2: Bytes;
      if (item < to3) {
        const value = kept(cut(times32, item * 4, item * 4 + 4));
        x2 = kept(value);
      } else {
        x2 = zeros(4);
      }
      const x22: Bytes = x2;
      if (predicate(i64(load32(x22, 0) | 0))) {
        found = item;
        break;
      }
    }
    const result: usize | null = found;
    return result;
  };
  const x2: usize | null = find64([end32, end]);
  let x3: usize | null;
  if (x2 !== null) {
    x3 = x2;
  } else {
    const x4: usize | null = find32();
    x3 = x4 !== null ? start32 + x4 : null;
  }
  return x3 !== null ? x3 : find64([0, start32]);
}

/** Returns the raw offset and the DST savings, in seconds, after the first `passed` transitions. */
export function historyOffsetsAfter(history: Pinned<History>, passed: usize): [i32, i32] {
  const at = wrappingSub(passed, 1);
  const typeIndex = at < history.typeMap.length ? history.typeMap[at] : 0;
  const to = Math.trunc(history.typeOffsets.length / 8);
  const x: Bytes = typeIndex < to ? history.typeOffsets.subarray(typeIndex * 2 * 4, (typeIndex * 2 + 2) * 4).slice() : zeros(8);
  const raw = kept(cut(x, 0, 4));
  const dst = kept(cut(x, 4, 8));
  return [load32(raw, 0) | 0, load32(dst, 0) | 0];
}

/** Returns the offset in seconds that converts the time of a transition to wall time. */
export function historyWallOffset(history: Pinned<History>, index: usize, options: LocalOptions): i32 {
  const x: [i32, i32] = historyOffsetsAfter(history, index);
  const x2: [i32, i32] = historyOffsetsAfter(history, index + 1);
  const rawBefore = x[0];
  const dstBefore = x[1];
  const rawAfter = x2[0];
  const dstAfter = x2[1];
  const before = (rawBefore + dstBefore) | 0;
  const after = (rawAfter + dstAfter) | 0;
  const isGap = ((after - before) | 0) >= 0;
  if ((isGap ? options.skippedIsLatter : options.repeatedIsLatter) === isGap) return before;
  return after;
}

/** Returns the index of the last transition that has taken effect at the wall time `seconds`. */
export function historyLastAtWallTime(history: Pinned<History>, seconds: number, options: LocalOptions): usize | null {
  let index: usize = history.typeMap.length;
  for (;;) {
    const x: usize | null = historyRfind_Fn(
      history,
      index,
      (time: i64): boolean => seconds >= Number(saturatingSubI64(time, SECONDS_PER_DAY)),
    );
    if (x === null) return null;
    index = x;
    let time: i64 = historySeconds(history, index);
    if (seconds >= Number(wrapI64(time - SECONDS_PER_DAY))) time = wrapI64(time + i64(historyWallOffset(history, index, options)));
    if (seconds >= Number(time)) return index;
  }
}

/** `date` is a wall time if `local` is `Some`. */
export function historyOffsetsAt(history: Pinned<History>, date: number, local: LocalOptions | null): TimeZoneRule {
  const seconds: number = date / (U_MILLIS_PER_SECOND as number);
  const last: usize | null =
    history.typeMap.length === 0
      ? null
      : local !== null
        ? historyLastAtWallTime(history, seconds, local)
        : local === null && seconds < Number(historySeconds(history, 0))
          ? null
          : historyRfind_Fn(history, history.typeMap.length, (time: i64): boolean => seconds >= Number(time));
  const x: [i32, i32] = historyOffsetsAfter(history, last !== null ? last + 1 : 0);
  const raw = x[0];
  const dst = x[1];
  return new TimeZoneRule(Math.imul(raw, U_MILLIS_PER_SECOND) | 0, Math.imul(dst, U_MILLIS_PER_SECOND) | 0);
}

export function historyTransition(history: Pinned<History>, index: usize): TimeZoneTransition {
  const x: [i32, i32] = historyOffsetsAfter(history, index);
  const raw = x[0];
  const dst = x[1];
  const x2: [i32, i32] = historyOffsetsAfter(history, index + 1);
  const raw2 = x2[0];
  const dst2 = x2[1];
  return new TimeZoneTransition(
    Number(historySeconds(history, index)) * (U_MILLIS_PER_SECOND as number),
    new TimeZoneRule(Math.imul(raw, U_MILLIS_PER_SECOND) | 0, Math.imul(dst, U_MILLIS_PER_SECOND) | 0),
    new TimeZoneRule(Math.imul(raw2, U_MILLIS_PER_SECOND) | 0, Math.imul(dst2, U_MILLIS_PER_SECOND) | 0),
  );
}

export function newFinalZone(zone: Pinned<UResourceBundle>): FinalZone | null {
  const find = (): [Bytes, i32, i32] => {
    const self = uResourceBundleGetValueByKey(zone, BYTES_FINALRULE);
    const x: Bytes | null = resGetDataString(self.entry.data, self.res);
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
    const x22: Bytes = x2;
    const rule: Bytes = x22;
    return [
      rule,
      resourceValueGetInt(uResourceBundleGetValueByKey(zone, BYTES_FINALRAW)),
      resourceValueGetInt(uResourceBundleGetValueByKey(zone, BYTES_FINALYEAR)),
    ];
  };
  let rule: Bytes;
  let raw: i32;
  let startYear: i32;
  let result: [Bytes, i32, i32] | ThrownUErrorCode;
  try {
    result = find();
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (result instanceof ThrownUErrorCode && result.error === 2) return null;
  const result2 = result as [Bytes, i32, i32] | ThrownUErrorCode;
  if (result2 instanceof ThrownUErrorCode) throw result2;
  rule = result2[0];
  raw = result2[1];
  startYear = result2[2];
  let result3: Bytes | null;
  try {
    result3 = timeZoneLoadRule(rule);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result3 = null;
  }
  const numbers: Bytes | null = result3 !== null && Math.trunc(result3.length / 4) === 11 ? result3 : null;
  if (numbers === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const start: number = Number(wrapI64(fieldsToDay(startYear, 0, 1) * i64(U_MILLIS_PER_DAY)));
  const x = newSimpleRules(Math.imul(raw, U_MILLIS_PER_SECOND) | 0, numbers);
  return new FinalZone(x, startYear, start);
}

/** Returns the time and the target rule of the first transition. */
export function finalZoneFirstStart(finalZone: FinalZone): [number, TimeZoneRule] | null {
  const startYear = finalZone.startYear;
  const annual = (dstSavings: i32, rule: DateTimeRule): AnnualTimeZoneRule =>
    new AnnualTimeZoneRule(new TimeZoneRule(finalZone.rules.rawOffset, dstSavings), rule, startYear);
  const x: [DateTimeRule, DateTimeRule] | null = finalZone.rules.startAndEnd;
  const rules: AnnualRules | null = x !== null ? new AnnualRules(annual(0, x[1]), annual(finalZone.rules.dstSavings, x[0])) : null;
  if (rules === null) return [finalZone.start, new TimeZoneRule(finalZone.rules.rawOffset, 0)];
  const x2: TimeZoneTransition | null = annualRulesNextTransition(rules, finalZone.start);
  return x2 !== null ? [x2.time, x2.to] : null;
}

export function newOlsonTimeZone(zone: Pinned<UResourceBundle>, id: Lasting<u16[]>, index: usize): OlsonTimeZone {
  "use inline";
  const history = pinned(newHistory(zone));
  const finalZone: FinalZone | null = newFinalZone(zone);
  const all: Lasting<u16[]> = getCanonicalCldrId(id);
  return new OlsonTimeZone(index, all, history.moved(), finalZone);
}

export function olsonTimeZoneGetOffset(olsonTimeZone: Pinned<OlsonTimeZone>, date: number, local: boolean): TimeZoneRule {
  "use inline";
  const x: FinalZone | null = olsonTimeZone.finalZone;
  if (x !== null && date >= x.start) {
    const rules = x.rules;
    return simpleRulesGetOffset(rules, date, local);
  }
  return historyOffsetsAt(olsonTimeZone.history, date, local ? LOCAL_OPTIONS_DEFAULT : null);
}

export function olsonTimeZoneGetOffsetFromLocal(olsonTimeZone: Pinned<OlsonTimeZone>, date: number, options: LocalOptions): TimeZoneRule {
  const x: FinalZone | null = olsonTimeZone.finalZone;
  if (x !== null && date >= x.start) {
    const rules = x.rules;
    return simpleRulesGetOffsetFromLocal(rules, date, options);
  }
  return historyOffsetsAt(olsonTimeZone.history, date, options);
}

/** Returns whether DST is observed at any time in the current year. */
export function olsonTimeZoneUseDaylightTime(olsonTimeZone: Pinned<OlsonTimeZone>): boolean {
  const now: number = timeForIcu();
  const x: FinalZone | null = olsonTimeZone.finalZone;
  if (x !== null && now >= x.start) {
    const rules = x.rules;
    return rules.startAndEnd !== null;
  }
  let result: i32 | ThrownUErrorCode;
  try {
    const x2 = i64OfFloat(Math.floor(+(now / ONE_DAY)));
    let x3: i32;
    if (x2 >= -0x80000000n && x2 <= 0x7fffffffn) {
      x3 = int(x2);
    } else {
      throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    }
    const x4: i32 | null = checkedAddI32(x3, DAYS_FROM_1_TO_1970);
    if (x4 === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
    result = yearAndDay(x4)[0];
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  if (!!(result instanceof ThrownUErrorCode)) return false;
  const year = result as i32;
  const startOf = (year2: i32): i64 => wrapI64(fieldsToDay(year2, 0, 1) * SECONDS_PER_DAY);
  const start: i64 = startOf(year);
  const limit: i64 = startOf((year + 1) | 0);
  const isDaylightAfter = (passed: usize): boolean => historyOffsetsAfter(olsonTimeZone.history, passed)[1] !== 0;
  const last: usize | null = historyRfind_Fn(
    olsonTimeZone.history,
    olsonTimeZone.history.typeMap.length,
    (time: i64): boolean => time >= start,
  );
  const end = last !== null ? last + 1 : 0;
  for (let index = 0; index < end; index++) {
    const time: i64 = historySeconds(olsonTimeZone.history, index);
    if (time >= limit) break;
    if (time >= start && (isDaylightAfter(index + 1) || (time > start && isDaylightAfter(index)))) return true;
  }
  return false;
}

/** Returns 0 if DST is not observed in the current year. */
export function olsonTimeZoneCurrentDstSavings(olsonTimeZone: Pinned<OlsonTimeZone>): i32 {
  "use inline";
  const zone = olsonTimeZone.finalZone;
  if (!olsonTimeZoneUseDaylightTime(olsonTimeZone)) return 0;
  if (zone !== null) return zone.rules.dstSavings;
  return U_MILLIS_PER_HOUR;
}

export function olsonTimeZoneFirstFinalTransition(olsonTimeZone: Pinned<OlsonTimeZone>, given: [number, TimeZoneRule]): TimeZoneTransition {
  const time = given[0];
  const to = given[1];
  const x: [i32, i32] = historyOffsetsAfter(olsonTimeZone.history, olsonTimeZone.history.typeMap.length);
  const raw = x[0];
  const dst = x[1];
  return new TimeZoneTransition(
    time,
    new TimeZoneRule(Math.imul(raw, U_MILLIS_PER_SECOND) | 0, Math.imul(dst, U_MILLIS_PER_SECOND) | 0),
    to,
  );
}

export function olsonTimeZoneGetNextTransition(olsonTimeZone: Pinned<OlsonTimeZone>, base: number): TimeZoneTransition | null {
  const zone = olsonTimeZone.finalZone;
  let x: [FinalZone, [number, TimeZoneRule]] | null | undefined;
  if (zone !== null) {
    const x2: [number, TimeZoneRule] | null = finalZoneFirstStart(zone);
    x = x2 !== null ? [zone, x2] : undefined;
  } else {
    x = null;
  }
  if (x === undefined) return null;
  const history = olsonTimeZone.history;
  const finalStart: [FinalZone, [number, TimeZoneRule]] | null = x as [FinalZone, [number, TimeZoneRule]] | null;
  if (finalStart !== null) {
    const zone2 = finalStart[0];
    const start = finalStart[1];
    if (base >= start[0]) {
      const startYear = zone2.startYear;
      const annual = (dstSavings: i32, rule: DateTimeRule): AnnualTimeZoneRule =>
        new AnnualTimeZoneRule(new TimeZoneRule(zone2.rules.rawOffset, dstSavings), rule, startYear);
      const x2: [DateTimeRule, DateTimeRule] | null = zone2.rules.startAndEnd;
      const x3: AnnualRules | null = x2 !== null ? new AnnualRules(annual(0, x2[1]), annual(zone2.rules.dstSavings, x2[0])) : null;
      if (x3 === null) return null;
      return annualRulesNextTransition(x3, base);
    }
  }
  const all = history.typeMap;
  let count = 0;
  for (const item of all) {
    if (item !== 0) break;
    count++;
  }
  const count2 = history.typeMap.length;
  const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([count, count2]);
  const from = lent.value[0];
  const end = lent.value[1];
  let found: usize | null = null;
  for (let item = end - 1; item >= from; item--) {
    if (base >= Number(historySeconds(history, item)) * (U_MILLIS_PER_SECOND as number)) {
      found = item;
      break;
    }
  }
  const result: usize | null = found;
  if (result === null) return count < count2 ? historyTransition(history, count) : null;
  const lent2: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([result + 1, count2]);
  const from2 = lent2.value[0];
  const end2 = lent2.value[1];
  let found2: usize | null = null;
  for (let item = from2; item < end2; item++) {
    const x2: [i32, i32] = historyOffsetsAfter(history, item);
    const raw = x2[0];
    const dst = x2[1];
    const x3: [i32, i32] = historyOffsetsAfter(history, item + 1);
    const raw2 = x3[0];
    const dst2 = x3[1];
    if (
      !equalsTimeZoneRule(
        new TimeZoneRule(Math.imul(raw, U_MILLIS_PER_SECOND) | 0, Math.imul(dst, U_MILLIS_PER_SECOND) | 0),
        new TimeZoneRule(Math.imul(raw2, U_MILLIS_PER_SECOND) | 0, Math.imul(dst2, U_MILLIS_PER_SECOND) | 0),
      )
    ) {
      found2 = item;
      break;
    }
  }
  const result2: usize | null = found2;
  if (result2 !== null) return historyTransition(history, result2);
  return finalStart !== null ? olsonTimeZoneFirstFinalTransition(olsonTimeZone, finalStart[1]) : null;
}

export function olsonTimeZoneGetPreviousTransition(
  olsonTimeZone: Pinned<OlsonTimeZone>,
  base: number,
  inclusive: boolean,
): TimeZoneTransition | null {
  const history = olsonTimeZone.history;
  const zone = olsonTimeZone.finalZone;
  let x: [FinalZone, [number, TimeZoneRule]] | null | undefined;
  if (zone !== null) {
    const x2: [number, TimeZoneRule] | null = finalZoneFirstStart(zone);
    x = x2 !== null ? [zone, x2] : undefined;
  } else {
    x = null;
  }
  if (x === undefined) return null;
  if (x !== null) {
    const zone2 = x[0];
    const start: [number, TimeZoneRule] = x[1];
    if (inclusive && base === start[0]) return olsonTimeZoneFirstFinalTransition(olsonTimeZone, start);
    if (base > start[0]) {
      const startYear = zone2.startYear;
      const annual = (dstSavings: i32, rule: DateTimeRule): AnnualTimeZoneRule =>
        new AnnualTimeZoneRule(new TimeZoneRule(zone2.rules.rawOffset, dstSavings), rule, startYear);
      const x2: [DateTimeRule, DateTimeRule] | null = zone2.rules.startAndEnd;
      const rules: AnnualRules | null = x2 !== null ? new AnnualRules(annual(0, x2[1]), annual(zone2.rules.dstSavings, x2[0])) : null;
      if (rules !== null) return annualRulesPreviousTransition(rules, base, inclusive);
      return olsonTimeZoneFirstFinalTransition(olsonTimeZone, start);
    }
  }
  const all = history.typeMap;
  let count = 0;
  for (const item of all) {
    if (item !== 0) break;
    count++;
  }
  const isPrevious = (given: usize): boolean => {
    const time: number = Number(historySeconds(history, given)) * (U_MILLIS_PER_SECOND as number);
    let holds: boolean = base > time || (inclusive && base === time);
    if (holds) {
      let holds2: boolean = given === count;
      if (!holds2) {
        const x2: [i32, i32] = historyOffsetsAfter(history, given);
        const raw = x2[0];
        const dst = x2[1];
        const x3: [i32, i32] = historyOffsetsAfter(history, given + 1);
        const raw2 = x3[0];
        const dst2 = x3[1];
        holds2 = !equalsTimeZoneRule(
          new TimeZoneRule(Math.imul(raw, U_MILLIS_PER_SECOND) | 0, Math.imul(dst, U_MILLIS_PER_SECOND) | 0),
          new TimeZoneRule(Math.imul(raw2, U_MILLIS_PER_SECOND) | 0, Math.imul(dst2, U_MILLIS_PER_SECOND) | 0),
        );
      }
      holds = holds2;
    }
    return holds;
  };
  const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([count, history.typeMap.length]);
  const from = lent.value[0];
  const end = lent.value[1];
  let found: usize | null = null;
  for (let item = end - 1; item >= from; item--) {
    if (isPrevious(item)) {
      found = item;
      break;
    }
  }
  const result: usize | null = found;
  return result !== null ? historyTransition(history, result) : null;
}
