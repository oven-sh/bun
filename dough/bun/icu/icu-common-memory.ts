// Made by tools/from-rust/bun.sh.
import { copyOver, subarray } from "dough";
import { wrappingAdd, wrappingSub } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { Records } from "../rust/records.ts";
import { AlgorithmicRange } from "./records.ts";
import { ConstantMultiFieldModifier } from "./records-2.ts";
import { DecimalFormat } from "./records-3.ts";
import { MetaZonePeriod, NFRuleSet } from "./records-7.ts";
import type { NumberLongnamesNames } from "./records-7.ts";
import { Subtag24 } from "./records-10.ts";
import { ThrownUErrorCode, UnitsComplexconverterPart } from "./records-11.ts";

/** Drops an allocation error. The C entry point still reports it, because the flag is set. */
export function deferOom_Bool(result: boolean | ThrownUErrorCode): boolean | null {
  "use inline";
  let result2: boolean | null;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  return result2;
}

/** Drops an allocation error. The C entry point still reports it, because the flag is set. */
export function deferOom_MetaZonePeriods(result: Lasting<MetaZonePeriod[]> | ThrownUErrorCode): Lasting<MetaZonePeriod[]> | null {
  "use inline";
  let result2: Lasting<MetaZonePeriod[]> | null;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  return result2;
}

/** Drops an allocation error. The C entry point still reports it, because the flag is set. */
export function deferOom_U16s(result: Lasting<u16[]> | ThrownUErrorCode): Lasting<u16[]> | null {
  "use inline";
  let result2: Lasting<u16[]> | null;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  return result2;
}

/** Drops an allocation error. The C entry point still reports it, because the flag is set. */
export function deferOom_VecU16(result: Pinned<Vec<u16>> | ThrownUErrorCode): Pinned<Vec<u16>> | null {
  "use inline";
  let result2: Pinned<Vec<u16>> | null;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  return result2;
}

/** Drops an allocation error. The C entry point still reports it, because the flag is set. */
export function deferOom_VecU32(result: Pinned<Vec<u32>> | ThrownUErrorCode): Pinned<Vec<u32>> | null {
  "use inline";
  let result2: Pinned<Vec<u32>> | null;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  return result2;
}

/** Drops an allocation error. The C entry point still reports it, because the flag is set. */
export function deferOom_VecU8(result: Pinned<Buf> | ThrownUErrorCode): Pinned<Buf> | null {
  "use inline";
  let result2: Pinned<Buf> | null;
  try {
    if (result instanceof ThrownUErrorCode) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result2 = null;
  }
  return result2;
}

/** `slice.copy_within(source, to)`, or `None`. The ranges begin or end with `part`, so that the compiler removes std's checks. */
export function checkedCopyWithin_FormattedStringBuilderField(slice: Bytes, source: [usize, usize], to: usize): true | null {
  const count = wrappingSub(source[1], source[0]);
  if (to <= source[0]) {
    const to2 = source[1];
    let x: true | null;
    if (to <= to2 && to2 <= slice.length) {
      const part = cut(slice, to, to2);
      const part2 = part;
      part2.copyWithin(0, Math.max(part2.length - count, 0), part2.length);
      x = true;
    } else {
      x = null;
    }
    return x;
  }
  const from = source[0];
  const to2 = wrappingAdd(to, count);
  let x: true | null;
  if (from <= to2 && to2 <= slice.length) {
    const part = cut(slice, from, to2);
    const part2 = part;
    const shift = Math.max(part2.length - count, 0);
    part2.copyWithin(shift, 0, part2.length - shift);
    x = true;
  } else {
    x = null;
  }
  return x;
}

/** `slice.copy_within(source, to)`, or `None`. The ranges begin or end with `part`, so that the compiler removes std's checks. */
export function checkedCopyWithin_Subtag24AndOptionU8s(
  slice: Lasting<[Pinned<Subtag24>, Bytes | null][]>,
  source: [usize, usize],
  to: usize,
): true | null {
  const count = wrappingSub(source[1], source[0]);
  if (to <= source[0]) {
    const to2 = source[1];
    let x: true | null;
    if (to <= to2 && to2 <= slice.length) {
      const part: Lasting<[Pinned<Subtag24>, Bytes | null][]> = subarray(slice, to, to2);
      copyOver(
        part,
        0,
        subarray(part, Math.max(part.length - count, 0)).map(x => [pinned(x[0].copy()), x[1]]),
      );
      x = true;
    } else {
      x = null;
    }
    return x;
  }
  const from = source[0];
  const to2 = wrappingAdd(to, count);
  let x: true | null;
  if (from <= to2 && to2 <= slice.length) {
    const part: Lasting<[Pinned<Subtag24>, Bytes | null][]> = subarray(slice, from, to2);
    const shift = Math.max(part.length - count, 0);
    copyOver(
      part,
      shift,
      subarray(part, 0, part.length - shift).map(x => [pinned(x[0].copy()), x[1]]),
    );
    x = true;
  } else {
    x = null;
  }
  return x;
}

/** `slice.copy_within(source, to)`, or `None`. The ranges begin or end with `part`, so that the compiler removes std's checks. */
export function checkedCopyWithin_U16(slice: Lasting<u16[]>, source: [usize, usize], to: usize): true | null {
  const count = wrappingSub(source[1], source[0]);
  if (to <= source[0]) {
    const to2 = source[1];
    let x: true | null;
    if (to <= to2 && to2 <= slice.length) {
      const part: Lasting<u16[]> = subarray(slice, to, to2);
      part.copyWithin(0, Math.max(part.length - count, 0), part.length);
      x = true;
    } else {
      x = null;
    }
    return x;
  }
  const from = source[0];
  const to2 = wrappingAdd(to, count);
  let x: true | null;
  if (from <= to2 && to2 <= slice.length) {
    const part: Lasting<u16[]> = subarray(slice, from, to2);
    const shift = Math.max(part.length - count, 0);
    part.copyWithin(shift, 0, part.length - shift);
    x = true;
  } else {
    x = null;
  }
  return x;
}

/** `slice.copy_within(source, to)`, or `None`. The ranges begin or end with `part`, so that the compiler removes std's checks. */
export function checkedCopyWithin_U32(slice: Lasting<u32[]>, source: [usize, usize], to: usize): true | null {
  const count = wrappingSub(source[1], source[0]);
  if (to <= source[0]) {
    const to2 = source[1];
    let x: true | null;
    if (to <= to2 && to2 <= slice.length) {
      const part: Lasting<u32[]> = subarray(slice, to, to2);
      part.copyWithin(0, Math.max(part.length - count, 0), part.length);
      x = true;
    } else {
      x = null;
    }
    return x;
  }
  const from = source[0];
  const to2 = wrappingAdd(to, count);
  let x: true | null;
  if (from <= to2 && to2 <= slice.length) {
    const part: Lasting<u32[]> = subarray(slice, from, to2);
    const shift = Math.max(part.length - count, 0);
    part.copyWithin(shift, 0, part.length - shift);
    x = true;
  } else {
    x = null;
  }
  return x;
}

/** `vec.splice(start..limit, replacement.iter().copied())`. The range is clamped to the length. */
export function trySplice_U16(vec: Pinned<Vec<u16>>, start: usize, limit: usize, replacement: Lasting<u16[]>): void {
  const length = vec.length;
  const start2 = Math.min(start, length);
  const limit2 = Math.min(Math.max(limit, start2), length);
  const from = limit2 - start2;
  vec.add(from <= replacement.length ? subarray(replacement, from) : []);
  const moved: true | null = checkedCopyWithin_U16(vec.all(), [limit2, length], start2 + replacement.length);
  vec.truncate(start2 + replacement.length + (length - limit2));
  const gap: Lasting<u16[]> = start2 <= vec.length ? subarray(vec.room, start2, vec.length) : [];
  const fits = Math.min(replacement.length, gap.length);
  copyOver(gap, 0, subarray(replacement, 0, fits));
}

/** `vec.splice(start..limit, replacement.iter().copied())`. The range is clamped to the length. */
export function trySplice_U32(vec: Pinned<Vec<u32>>, start: usize, limit: usize, replacement: Lasting<u32[]>): void {
  const length = vec.length;
  const start2 = Math.min(start, length);
  const limit2 = Math.min(Math.max(limit, start2), length);
  const from = limit2 - start2;
  vec.add(from <= replacement.length ? subarray(replacement, from) : []);
  const moved: true | null = checkedCopyWithin_U32(vec.all(), [limit2, length], start2 + replacement.length);
  vec.truncate(start2 + replacement.length + (length - limit2));
  const gap: Lasting<u32[]> = start2 <= vec.length ? subarray(vec.room, start2, vec.length) : [];
  const fits = Math.min(replacement.length, gap.length);
  copyOver(gap, 0, subarray(replacement, 0, fits));
}

/** `items.collect::<Result<Vec<_>, _>>()` */
export function tryCollectResults_AdoptingSignumModifierStoreMapTakeIntoIterPlso3f18(
  items: Lasting<(Lasting<Pinned<ConstantMultiFieldModifier>[]> | ThrownUErrorCode)[]>,
): Vec<Lasting<Pinned<ConstantMultiFieldModifier>[]>> {
  const vec = pinned(new Vec<Lasting<Pinned<ConstantMultiFieldModifier>[]>>());
  for (const item of items) {
    const result = item as Lasting<Pinned<ConstantMultiFieldModifier>[]> | ThrownUErrorCode;
    if (result instanceof ThrownUErrorCode) throw result;
    vec.push(result);
  }
  return vec.moved();
}

/** `items.collect::<Result<Vec<_>, _>>()` */
export function tryCollectResults_AlgorithmicRangeMapMapWhileTakeSuccessorsU8sFnFnFn(
  items: Lasting<(AlgorithmicRange | ThrownUErrorCode)[]>,
): Vec<AlgorithmicRange> {
  "use inline";
  const vec = pinned(new Vec<AlgorithmicRange>());
  for (const item of items) {
    const result = item as AlgorithmicRange | ThrownUErrorCode;
    if (result instanceof ThrownUErrorCode) throw result;
    vec.push(result);
  }
  return vec.moved();
}

/** `items.collect::<Result<Vec<_>, _>>()` */
export function tryCollectResults_DecimalFormatMapIterDecimalFormatFn(
  items: Lasting<(Pinned<DecimalFormat> | ThrownUErrorCode)[]>,
): Vec<Pinned<DecimalFormat>> {
  const vec = pinned(new Vec<Pinned<DecimalFormat>>());
  for (const item of items) {
    const result = item as Pinned<DecimalFormat> | ThrownUErrorCode;
    if (result instanceof ThrownUErrorCode) throw result;
    vec.push(result);
  }
  return vec.moved();
}

/** `items.collect::<Result<Vec<_>, _>>()` */
export function tryCollectResults_I32MapSplitIteratorFn(items: Lasting<(i32 | ThrownUErrorCode)[]>): Vec<i32> {
  "use inline";
  const vec = pinned(new Vec<i32>());
  for (const item of items) {
    const result = item as i32 | ThrownUErrorCode;
    if (result instanceof ThrownUErrorCode) throw result;
    vec.push(result);
  }
  return vec.moved();
}

/** `items.collect::<Result<Vec<_>, _>>()` */
export function tryCollectResults_NFRuleSetMapEnumerateIterU16sAndU16sFn(
  items: Lasting<(Pinned<NFRuleSet> | ThrownUErrorCode)[]>,
): Records<NFRuleSet> {
  "use inline";
  const vec = pinned(new Records<NFRuleSet>());
  for (const item of items) {
    const result = item as Pinned<NFRuleSet> | ThrownUErrorCode;
    if (result instanceof ThrownUErrorCode) throw result;
    vec.push(result);
  }
  return vec.moved();
}

/** `items.collect::<Result<Vec<_>, _>>()` */
export function tryCollectResults_NumberLongnamesNamesMapIterSingleUnitImplFn(
  items: Lasting<(NumberLongnamesNames | ThrownUErrorCode)[]>,
): Vec<NumberLongnamesNames> {
  "use inline";
  const vec = pinned(new Vec<NumberLongnamesNames>());
  for (const item of items) {
    const result = item as NumberLongnamesNames | ThrownUErrorCode;
    if (result instanceof ThrownUErrorCode) throw result;
    vec.push(result);
  }
  return vec.moved();
}

/** `items.collect::<Result<Vec<_>, _>>()` */
export function tryCollectResults_U16sAndU16sMapFromFnFnFn(
  items: Lasting<([Lasting<u16[]>, Lasting<u16[]>] | ThrownUErrorCode)[]>,
): Vec<[Lasting<u16[]>, Lasting<u16[]>]> {
  const vec = pinned(new Vec<[Lasting<u16[]>, Lasting<u16[]>]>());
  for (const item of items) {
    const result = item as [Lasting<u16[]>, Lasting<u16[]>] | ThrownUErrorCode;
    if (result instanceof ThrownUErrorCode) throw result;
    vec.push(result);
  }
  return vec.moved();
}

/** `items.collect::<Result<Vec<_>, _>>()` */
export function tryCollectResults_UnitsComplexconverterPartMapZipChainOnceSing3glunb(
  items: Lasting<(UnitsComplexconverterPart | ThrownUErrorCode)[]>,
): Vec<UnitsComplexconverterPart> {
  "use inline";
  const vec = pinned(new Vec<UnitsComplexconverterPart>());
  for (const item of items) {
    const result = item as UnitsComplexconverterPart | ThrownUErrorCode;
    if (result instanceof ThrownUErrorCode) throw result;
    vec.push(result);
  }
  return vec.moved();
}

/** `items.collect::<Result<Vec<_>, _>>()` */
export function tryCollectResults_VecU16MapEnumerateZipIterI64IterNumberLongna3rmxtb(
  items: Lasting<(Pinned<Vec<u16>> | ThrownUErrorCode)[]>,
): Vec<Pinned<Vec<u16>>> {
  const vec = pinned(new Vec<Pinned<Vec<u16>>>());
  for (const item of items) {
    const result = item as Pinned<Vec<u16>> | ThrownUErrorCode;
    if (result instanceof ThrownUErrorCode) throw result;
    vec.push(result);
  }
  return vec.moved();
}
