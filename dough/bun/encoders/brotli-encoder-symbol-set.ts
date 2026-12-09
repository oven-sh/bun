// Made by tools/from-rust/bun.sh.
import { bitOf, ctz64, popcount64, subarray, u64, wrapU64 } from "dough";
import { Ref, wrappingSub } from "../rust/core.ts";
import { lastPositionFrom } from "../rust/lists.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { filledFew, pinned } from "../rust/vec.ts";
import { divCeil, log64, nextMultipleOf } from "../rust/integers.ts";
import { Wide } from "../rust/wide.ts";
import { differentAmong, notZeroAmong, sameAmong } from "../highway/optimal/literals.ts";
import { MARGIN, SYMBOL_SET_GROUP, SYMBOL_SET_WORD } from "./constants.ts";
import { SymbolSet, Symbols } from "./records-3.ts";
import { splitOffFirst_U64 } from "./encoders-core-slice.ts";

/** A bit for each index below `count`, which is up to [`GROUP`]. */
export function groupWhere_Fn(cpu: D, count: usize, test: (a: usize) => boolean): u64 {
  "use inline";
  let bits: u16 = 0;
  for (let i = 0; i < count; i++) {
    const more = (bitOf(test(i)) << i) & 0xffff;
    bits |= more;
  }
  return u64(bits);
}

export function symbolSetMatching_U32Fn(cpu: D, values: Lasting<u32[]>, test: (a: u32) => boolean): Pinned<SymbolSet> {
  "use inline";
  const words: Lasting<u64[]> = filledFew<u64>(11, 0n);
  const length = values.length;
  const count = Math.trunc(length / 16);
  const from = length - (length % 16);
  const groups: Lasting<u32[]> = subarray(values, 0, count * 16);
  const rest: Lasting<u32[]> = subarray(values, from);
  const to = Math.trunc(groups.length / 16);
  for (let index = 0; index < to; index++) {
    const group: Lasting<u32[]> = subarray(groups, index * 16, index * 16 + 16);
    const first = index * SYMBOL_SET_GROUP;
    const more: u64 = wrapU64(notZeroAmong(cpu, group) << u64(first & 63));
    words[first >>> 6] |= more;
  }
  if (rest.length !== 0) {
    const first = Math.trunc(groups.length / 16) * SYMBOL_SET_GROUP;
    const more: u64 = wrapU64(groupWhere_Fn(cpu, rest.length, (i: usize): boolean => test(rest[i])) << u64(first & 63));
    words[first >>> 6] |= more;
  }
  return pinned(new SymbolSet(words.slice(), divCeil(values.length, SYMBOL_SET_WORD)));
}

/** The symbols whose value passes `test` together with the next one. */
export function symbolSetMatchingNext_U32Fn(cpu: D, values: Lasting<u32[]>, test: (a: u32, b: u32) => boolean): Pinned<SymbolSet> {
  "use inline";
  const words: Lasting<u64[]> = filledFew<u64>(11, 0n);
  const length = values.length - 1;
  const units: Lasting<u32[]> = subarray(values, 1);
  const count = Math.trunc(length / 16);
  const from = 1 + (length - (length % 16));
  const nextGroups: Lasting<u32[]> = subarray(units, 0, count * 16);
  const nextRest: Lasting<u32[]> = subarray(values, from);
  const length3 = values.length;
  const count3 = Math.trunc(length3 / 16);
  const to = Math.trunc(nextGroups.length / 16);
  const count4 = Math.min(count3, to);
  for (let index = 0; index < count4; index++) {
    const group: Lasting<u32[]> = subarray(values, index * 16, index * 16 + 16);
    const next: Lasting<u32[]> = subarray(nextGroups, index * 16, index * 16 + 16);
    const first = index * SYMBOL_SET_GROUP;
    const more: u64 = wrapU64(
      sameAmong(cpu, group, next) << u64(first & 63),
    );
    words[first >>> 6] |= more;
  }
  if (nextRest.length !== 0) {
    const first = Math.trunc(nextGroups.length / 16) * SYMBOL_SET_GROUP;
    const bits: u64 = groupWhere_Fn(cpu, nextRest.length, (i: usize): boolean => test(values[first + i], nextRest[i]));
    words[first >>> 6] |= wrapU64(bits << u64(first & 63));
  }
  return pinned(new SymbolSet(words.slice(), divCeil(values.length - 1, SYMBOL_SET_WORD)));
}

/** The symbols whose value passes `test` together with the next one. */
export function symbolSetMatchingNext_U8Fn(cpu: D, values: Bytes, test: (a: u8, b: u8) => boolean): Pinned<SymbolSet> {
  "use inline";
  const words: Lasting<u64[]> = filledFew<u64>(11, 0n);
  const length = values.length - 1;
  const units: Bytes = values.subarray(1);
  const count = Math.trunc(length / 16);
  const nextRest = values.subarray(1 + (length - (length % 16)));
  const nextGroups: Bytes = units.subarray(0, count * 16);
  const nextRest2 = nextRest;
  const length3 = values.length;
  const count3 = Math.trunc(length3 / 16);
  const to = Math.trunc(nextGroups.length / 16);
  const count4 = Math.min(count3, to);
  for (let index = 0; index < count4; index++) {
    const first = index * SYMBOL_SET_GROUP;
    const more: u64 = wrapU64(
      differentAmong(cpu, values, first) << u64(first & 63),
    );
    words[first >>> 6] |= more;
  }
  if (nextRest2.length !== 0) {
    const first = Math.trunc(nextGroups.length / 16) * SYMBOL_SET_GROUP;
    const bits: u64 = groupWhere_Fn(cpu, nextRest2.length, (i: usize): boolean => test(values[first + i], nextRest2[i]));
    words[first >>> 6] |= wrapU64(bits << u64(first & 63));
  }
  return pinned(new SymbolSet(words.slice(), divCeil(values.length - 1, SYMBOL_SET_WORD)));
}

/** The symbols below [`end`](Self::end) but for runs of five zeros or seven other counts. `self` has the others. */
export function symbolSetOutsideLongRuns(cpu: D, symbolSet: Pinned<SymbolSet>, counts: Lasting<u32[]>): Pinned<SymbolSet> {
  "use inline";
  const last: usize | null = lastPositionFrom(0, 11, i => symbolSet.words[i] !== 0n);
  const end = last !== null ? last * SYMBOL_SET_WORD + log64(symbolSet.words[last]) + 1 : 0;
  const wholeGroups: Lasting<u32[]> = subarray(counts, 0, Math.min(counts.length, nextMultipleOf(end, SYMBOL_SET_GROUP) + 1));
  const sameAsNext = symbolSetMatchingNext_U32Fn(cpu, wholeGroups, (count: u32, next: u32): boolean => count === next);
  const words: Lasting<u64[]> = filledFew<u64>(11, 0n);
  const wordCount = divCeil(end, SYMBOL_SET_WORD);
  for (let i = 0; i < wordCount; i++) {
    const around = (set: Pinned<SymbolSet>): Wide => {
      const at = (i2: usize): Wide => new Wide(i2 < 11 ? set.words[i2] : 0n, 0n);
      return at(wrappingSub(i, 1))
        .shr(SYMBOL_SET_WORD - MARGIN)
        .or(at(i).shl(MARGIN))
        .or(at(i + 1).shl(SYMBOL_SET_WORD + MARGIN));
    };
    const two = around(sameAsNext);
    const three = two.and(two.shr(1));
    const five = three.and(three.shr(2));
    const seven = five.and(three.shr(4));
    const first = five.and(around(symbolSet).not()).or(seven).or(seven.shl(2));
    const firstTwo = first.or(first.shl(1));
    words[i] = firstTwo.or(firstTwo.shl(2)).or(first.shl(4)).shr(MARGIN).not().low;
  }
  words[wordCount - 1] &= 0xffffffffffffffffn >> u64(wrappingSub(0, end) % SYMBOL_SET_WORD);
  return pinned(new SymbolSet(words.slice(), wordCount));
}

export function symbolSetLen(cpu: D, symbolSet: Pinned<SymbolSet>): usize {
  "use inline";
  const to = symbolSet.wordCount;
  let sum: usize = 0;
  for (let i = 0; i < to; i++) {
    sum = sum + popcount64(symbolSet.words[i]);
  }
  return sum;
}

export function symbolsNext(cpu: D, symbols: Pinned<Symbols>): usize | null {
  "use inline";
  while (symbols.bits === 0n) {
    const lent = new Ref<Lasting<u64[]>>(symbols.rest);
    const result = splitOffFirst_U64(cpu, lent);
    symbols.rest = lent.value;
    if (result === null) return null;
    symbols.bits = result;
    symbols.nextBase += SYMBOL_SET_WORD;
  }
  const symbol = (symbols.nextBase - SYMBOL_SET_WORD + ctz64(symbols.bits)) & 1023;
  symbols.bits &= wrapU64(symbols.bits - 1n);
  return symbol;
}
