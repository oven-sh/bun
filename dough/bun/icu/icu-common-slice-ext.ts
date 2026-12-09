// Made by tools/from-rust/bun.sh.
import { copyOver, subarray, swap, u64 } from "dough";
import { NOTHING, cut, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, isSameList, pinned, rotate } from "../rust/vec.ts";
import { DecimalFormat } from "./records-3.ts";
import { NFRule, NFRuleSet } from "./records-7.ts";
import { SingleUnitImpl, SkippedMarks } from "./records-9.ts";
import { UCPTrie } from "./records-10.ts";

export function fnsCopyAt_F32(self: Lasting<f32[]>, at: usize, source: Lasting<f32[]>): void {
  "use inline";
  let x: Lasting<f32[]>;
  if (at <= self.length) {
    const value: Lasting<f32[]> = subarray(self, at);
    x = value;
  } else {
    x = [];
  }
  const dest: Lasting<f32[]> = x;
  const fits = Math.min(source.length, dest.length);
  copyOver(dest, 0, subarray(source, 0, fits));
}

export function fnsCopyAt_FormattedStringBuilderField(self: Bytes, at: usize, source: Bytes): void {
  "use inline";
  let x: Bytes;
  if (at <= self.length) {
    const value: Bytes = cut(self, at);
    x = value;
  } else {
    x = NOTHING;
  }
  const fits = Math.min(source.length, x.length);
  x.set(cut(source, 0, fits));
}

export function fnsCopyAt_U16(self: Lasting<u16[]>, at: usize, source: Lasting<u16[]>): void {
  "use inline";
  let x: Lasting<u16[]>;
  if (at <= self.length) {
    const value: Lasting<u16[]> = subarray(self, at);
    x = value;
  } else {
    x = [];
  }
  const dest: Lasting<u16[]> = x;
  const fits = Math.min(source.length, dest.length);
  copyOver(dest, 0, subarray(source, 0, fits));
}

export function fnsCopyAt_U64(self: Lasting<u64[]>, at: usize, source: Lasting<u64[]>): void {
  "use inline";
  let x: Lasting<u64[]>;
  if (at <= self.length) {
    const value: Lasting<u64[]> = subarray(self, at);
    x = value;
  } else {
    x = [];
  }
  const dest: Lasting<u64[]> = x;
  const fits = Math.min(source.length, dest.length);
  copyOver(dest, 0, subarray(source, 0, fits));
}

export function fnsCopyAt_U8(self: Bytes, at: usize, source: Bytes): void {
  "use inline";
  let x: Bytes;
  if (at <= self.length) {
    const value: Bytes = cut(self, at);
    x = value;
  } else {
    x = NOTHING;
  }
  const fits = Math.min(source.length, x.length);
  x.set(cut(source, 0, fits));
}

export function fnsSwapSoft_UsizeAndSingleUnitImpl(self: Lasting<[usize, SingleUnitImpl][]>, a: usize, b: usize): void {
  const to = Math.max(a, b) + 1;
  const part: Lasting<[usize, SingleUnitImpl][]> | null = optionSoftSome_MutUsizeAndSingleUnitImpls(
    to <= self.length ? subarray(self, 0, to) : null,
  );
  if (part !== null) {
    swap(part, a, b);
    return;
  }
}

export function fnsRotateAt_UsizeAndSingleUnitImpl(self: Lasting<[usize, SingleUnitImpl][]>, mid: usize): void {
  "use noinline";
  rotate(self, 0, self.length, Math.min(mid, self.length));
}

/** Like `vec.drain(range)` with the result dropped. Clamps the range. Inlined, it keeps some of std's checks. */
export function removeRange_U16(vec: Pinned<Vec<u16>>, range: [usize, usize]): void {
  "use noinline";
  const end = Math.min(range[1], vec.length);
  const list = pinned(vec.drain(Math.min(range[0], end), end));
  const all: Lasting<u16[]> = list.all();
}

export function optionSoftSome_BoxDecimalFormat(self: Pinned<DecimalFormat> | null): Pinned<DecimalFormat> | null {
  "use inline";
  return self;
}

export function optionSoftSome_DecimalFormat(self: Pinned<DecimalFormat> | null): Pinned<DecimalFormat> | null {
  "use inline";
  return self;
}

export function optionSoftSome_MutSkippedMarks(self: Pinned<SkippedMarks> | null): Pinned<SkippedMarks> | null {
  "use inline";
  return self;
}

export function optionSoftSome_MutUsizeAndSingleUnitImpls(
  self: Lasting<[usize, SingleUnitImpl][]> | null,
): Lasting<[usize, SingleUnitImpl][]> | null {
  "use inline";
  return self;
}

export function optionSoftSome_MutVecU16(self: Pinned<Vec<u16>> | null): Pinned<Vec<u16>> | null {
  "use inline";
  return self;
}

export function optionSoftSome_NFRule(self: Pinned<NFRule> | null): Pinned<NFRule> | null {
  "use inline";
  return self;
}

export function optionSoftSome_NFRuleSet(self: Pinned<NFRuleSet> | null): Pinned<NFRuleSet> | null {
  "use inline";
  return self;
}

export function optionSoftSome_OptionBoxNFRule(self: Pinned<NFRule> | null | undefined): Pinned<NFRule> | null | undefined {
  "use inline";
  return self;
}

export function optionSoftSome_OptionBytesViewU162(self: Bytes | null | undefined): Bytes | null | undefined {
  "use inline";
  return self;
}

export function optionSoftSome_OptionVecU16(self: Pinned<Vec<u16>> | null | undefined): Pinned<Vec<u16>> | null | undefined {
  "use inline";
  return self;
}

export function optionSoftSome_U16(self: u16 | null): u16 | null {
  "use inline";
  return self;
}

export function optionSoftSome_UCPTrie(self: Pinned<UCPTrie> | null): Pinned<UCPTrie> | null {
  "use inline";
  return self;
}

export function optionSoftSome_VecU16AndBytesViewU162s7(
  self: [Pinned<Vec<u16>>, Lasting<Bytes[]>] | null,
): [Pinned<Vec<u16>>, Lasting<Bytes[]>] | null {
  "use inline";
  return self;
}

/** Returns `a == b`. Empty slices do not reach `bcmp`: some processors stall on their dangling pointers. */
export function slicesEqual_U16(a: Lasting<u16[]>, b: Lasting<u16[]>): boolean {
  "use inline";
  return a.length === b.length && (a.length === 0 || isSameList<u16>(a, b, (x, y) => x === y));
}

/** Returns `a == b`. Empty slices do not reach `bcmp`: some processors stall on their dangling pointers. */
export function slicesEqual_U8(a: Bytes, b: Bytes): boolean {
  "use inline";
  return a.length === b.length && (a.length === 0 || isSame(a, b));
}
