"use on demand";
import { type Bytes, isSame } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { divCeil } from "../../rust/integers.ts";
import { allFrom } from "../../rust/lists.ts";
import { ctz32 } from "../../rust/numbers.ts";
import { loadedAll, storedAll } from "../../rust/pointers.ts";
import { Vec, isSameList, pinned, vecOf } from "../../rust/vec.ts";
import { copyOver, ctz64, int, load64, popcount64, store64, subarray, u64, wrapU64 } from "dough";
import { tryZeroed } from "../bun-core/index.ts";
import type { Handler } from "../bundler/linker-context/compute-chunks.ts";
import { boxU64sDefault } from "../common/answers.ts";
import { filled32U64 } from "../common/members.ts";

function copied4U64(x: Lasting<u64[]>): Lasting<u64[]> {
  "use inline";
  return pinned(new Room4U64(x.slice())).all;
}

export function copyAutoBitSet(autoBitSet: AutoBitSet): AutoBitSet {
  switch (autoBitSet.kind) {
    case AutoBitSetKind.Static:
      return { kind: AutoBitSetKind.Static, value: autoBitSet.value.slice() };
    case AutoBitSetKind.Dynamic:
      return { kind: AutoBitSetKind.Dynamic, value: autoBitSet.value };
  }
}

/** Returns `u64::MAX` if `value`, else `0`. */
function boolMaskUsize(value: boolean): u64 {
  "use inline";
  if (value) return 0xffffffffffffffffn;
  return 0n;
}

/**
 * `1 << (index % usize::BITS)` — selects the bit within a `usize` word.
 * Shared by `ArrayBitSet` and `DynamicBitSet`.
 */
function wordMaskBit(index: usize): u64 {
  "use inline";
  // @truncate
  return wrapU64(1n << u64(index & 63));
}

/**
 * `index / usize::BITS` — selects which `usize` word holds the bit.
 * Shared by `ArrayBitSet` and `DynamicBitSet`.
 */
function wordMaskIndex(index: usize): usize {
  "use inline";
  return int(u64(index) >> u64(ctz32(64)));
}

/**
 * Shared multi-mask implementation of `setRangeValue` over `&mut [u64]`
 * storage. Used by both `ArrayBitSet` and `DynamicBitSet` so the
 * per-word range masking logic lives in one place.
 */
function setRangeValueMasks(masks: Lasting<u64[]>, range: Range, value: boolean): void {
  if (range.start === range.end) return;
  const startMaskIndex = wordMaskIndex(range.start);
  // @truncate
  const startBit = range.start & (MASK_LEN - 1);
  const endMaskIndex = wordMaskIndex(range.end);
  // @truncate
  const endBit = range.end & (MASK_LEN - 1);
  if (startMaskIndex === endMaskIndex) {
    let mask = wrapU64(0xffffffffffffffffn << u64(startBit));
    let mask2: u64 = 0xffffffffffffffffn >> u64((MASK_LEN - 1 - ((endBit - 1) >>> 0)) >>> 0);
    masks[startMaskIndex] &= wrapU64(~(mask & mask2));
    mask = wrapU64(boolMaskUsize(value) << u64(startBit));
    mask2 = boolMaskUsize(value) >> u64((MASK_LEN - 1 - ((endBit - 1) >>> 0)) >>> 0);
    masks[startMaskIndex] |= mask & mask2;
    return;
  }
  let bulkMaskIndex: usize;
  if (startBit > 0) {
    masks[startMaskIndex] =
      (masks[startMaskIndex] & wrapU64(~wrapU64(0xffffffffffffffffn << u64(startBit)))) | wrapU64(boolMaskUsize(value) << u64(startBit));
    bulkMaskIndex = startMaskIndex + 1;
  } else {
    bulkMaskIndex = startMaskIndex;
  }
  for (let i = bulkMaskIndex; i < endMaskIndex; i++) masks[i] = boolMaskUsize(value);
  if (endBit > 0) {
    masks[endMaskIndex] =
      (masks[endMaskIndex] & wrapU64(0xffffffffffffffffn << u64(endBit))) |
      (boolMaskUsize(value) >> u64((MASK_LEN - 1 - ((endBit - 1) >>> 0)) >>> 0));
  }
}

const MASK_LEN: u32 = 64;

/** Creates a bit set with no elements present. */
export function integerBitSetInitEmpty(): u64 {
  return 0n;
}

/**
 * Returns true if the bit at the specified index
 * is present in the set, false otherwise.
 */
export function integerBitSetIsSet<SIZE extends Exact<number>>(self: u64, index: usize, size: SIZE): boolean {
  "use inline";
  return (self & integerBitSetMaskBit(index, size)) !== 0n;
}

/** Returns the total number of set bits in this bit set. */
export function integerBitSetCount(self: u64): usize {
  return popcount64(self);
}

/** Adds a specific bit to the bit set */
export function integerBitSetSet<SIZE extends Exact<number>>(self: u64, index: usize, size: SIZE): u64 {
  "use inline";
  self |= integerBitSetMaskBit(index, size);
  return self;
}

/**
 * Changes the value of all bits in the specified range to
 * match the passed boolean.
 */
export function integerBitSetSetRangeValue(self: u64, range: Range, value: boolean): u64 {
  if (range.start === range.end) return self;
  const startBit = range.start as u32;
  let mask = wrapU64(0xffffffffffffffffn << u64(startBit));
  if (range.end !== 64) {
    const endBit = range.end as u32;
    // `~0 >> (usize::BITS - end_bit)` yields the low `endBit` bits.
    mask &= 0xffffffffffffffffn >> u64((64 - endBit) >>> 0);
  }
  // also clear bits above SIZE since the backing `usize` may be wider than SIZE bits
  mask &= 0xffffffffffffffffn;
  self &= wrapU64(~mask);
  let mask2 = wrapU64(boolMaskUsize(value) << u64(startBit));
  if (range.end !== 64) {
    const endBit = range.end as u32;
    mask2 &= boolMaskUsize(value) >> u64((64 - endBit) >>> 0);
  }
  mask2 &= 0xffffffffffffffffn;
  self |= mask2;
  return self;
}

/** Removes a specific bit from the bit set */
export function integerBitSetUnset(self: u64, index: usize): u64 {
  "use inline";
  self &= wrapU64(~integerBitSetMaskBit(index, 64));
  return self;
}

/**
 * Iterates through the items in the set, according to the options.
 * The default options (.{}) will iterate indices of set bits in
 * ascending order.  Modifications to the underlying bit set may
 * or may not be observed by the iterator.
 */
function integerBitSetIterator(self: u64): SingleWordIterator {
  return new SingleWordIterator(self);
}

/**
 * Iterate indices of set bits in ascending order.
 * Convenience wrapper for `iterator::<true, true>()`.
 */
export function integerBitSetIterSet(self: u64): SingleWordIterator {
  return integerBitSetIterator(self);
}

function integerBitSetMaskBit<SIZE extends Exact<number>>(index: usize, size: SIZE): u64 {
  "use inline";
  if (size === 0) return 0n;
  return wrapU64(1n << u64(index));
}

/** Iterator over a single-word `IntegerBitSet`. */
class SingleWordIterator implements Value {
  constructor(public bitsRemain: u64) {}

  /**
   * Returns the index of the next unvisited set bit
   * in the bit set, in ascending order.
   */
  next(this: Pinned<SingleWordIterator>): usize | null {
    "use inline";
    if (this.bitsRemain === 0n) return null;
    const nextIndex = ctz64(this.bitsRemain);
    this.bitsRemain &= wrapU64(this.bitsRemain - 1n);
    return nextIndex;
  }
}

/** Number of `usize` masks needed to hold `bitLength` bits. */
function numMasksFor(bitLength: usize): usize {
  return divCeil(bitLength, 64);
}

export function arrayBitSetOf(bytes: Bytes): Lasting<u64[]> {
  const set = arrayBitSetInitEmpty();
  let i: usize = 0;
  while (i < bytes.length) {
    arrayBitSetSet(set, bytes[i], 4);
    i++;
  }
  return copied4U64(set);
}

/** Also adds `first..=last`. */
export function arrayBitSetWithRange(arrayBitSet: Lasting<u64[]>, first: u8, last: u8): Lasting<u64[]> {
  const self = copied4U64(arrayBitSet);
  let byte: usize = first;
  while (byte <= last) {
    arrayBitSetSet(self, byte, 4);
    byte++;
  }
  return copied4U64(self);
}

export function arrayBitSetHas(self: Lasting<u64[]>, byte: u8): boolean {
  "use inline";
  return arrayBitSetIsSet(self, byte, 4);
}

/** Creates a bit set with no elements present. */
function arrayBitSetInitEmpty_1272(): Lasting<u64[]> {
  return [0n, 0n];
}

/** Creates a bit set with no elements present. */
export function arrayBitSetInitEmpty_204832(): Lasting<u64[]> {
  return filled32U64(0n);
}

/** Creates a bit set with no elements present. */
export function arrayBitSetInitEmpty(): Lasting<u64[]> {
  return [0n, 0n, 0n, 0n];
}

/**
 * Returns true if the bit at the specified index
 * is present in the set, false otherwise.
 */
export function arrayBitSetIsSet<NUM_MASKS extends Exact<number>>(self: Lasting<u64[]>, index: usize, numMasks: NUM_MASKS): boolean {
  "use inline";
  // doesn't compile in this case
  if (numMasks === 0) return false;
  return (self[wordMaskIndex(index)] & wordMaskBit(index)) !== 0n;
}

/** Returns the total number of set bits in this bit set. */
function arrayBitSetCount(self: Lasting<u64[]>): usize {
  "use inline";
  let total: usize = 0;
  for (const mask of self) total += popcount64(mask);
  return total;
}

/** Adds a specific bit to the bit set */
export function arrayBitSetSet<NUM_MASKS extends Exact<number>>(self: Lasting<u64[]>, index: usize, numMasks: NUM_MASKS): void {
  "use inline";
  // doesn't compile in this case
  if (numMasks === 0) return;
  self[wordMaskIndex(index)] |= wordMaskBit(index);
}

/** Removes a specific bit from the bit set */
function arrayBitSetUnset(self: Lasting<u64[]>, index: usize): void {
  "use inline";
  self[wordMaskIndex(index)] &= wrapU64(~wordMaskBit(index));
}

/** Sets all bits */
function arrayBitSetSetAll(self: Lasting<u64[]>, value: boolean): void {
  "use inline";
  self.fill(value ? 0xffffffffffffffffn : 0n);
  // Zero the padding bits
  if (2 > 0) self[2 - 1] &= 0x7fffffffffffffffn;
}

/**
 * Performs a union of two bit sets, and stores the
 * result in the first one.  Bits in the result are
 * set if the corresponding bits were set in either input.
 */
function arrayBitSetSetUnion(self: Lasting<u64[]>, other: Lasting<u64[]>): void {
  "use inline";
  for (let i = 0; i < 2; i++) {
    const alt = other[i];
    self[i] |= alt;
  }
}

/**
 * Performs a union of two bit sets, and stores the
 * result in the first one.  Bits in the result are
 * set if the corresponding bits were set in either input.
 */
export function arrayBitSetSetUnion_2564(self: Lasting<u64[]>, other: Lasting<u64[]>): void {
  "use inline";
  for (let i = 0; i < 4; i++) {
    const alt = other[i];
    self[i] |= alt;
  }
}

/** Returns true iff the first bit set is the subset of the second one. */
function arrayBitSetSubsetOf(self: Lasting<u64[]>, other: Lasting<u64[]>): boolean {
  "use inline";
  return allFrom(0, 2, i => {
    const a = self[i];
    return (a & other[i]) === a;
  });
}

/**
 * Finds the index of the first set bit.
 * If no bits are set, returns null.
 */
function arrayBitSetFindFirstSet(self: Lasting<u64[]>): usize | null {
  "use inline";
  let offset: usize = 0;
  let mask: u64;
  block: {
    for (const mask2 of self) {
      if (mask2 !== 0n) {
        mask = mask2;
        break block;
      }
      offset += 64;
    }
    return null;
  }
  return offset + ctz64(mask);
}

function arrayBitSetHasIntersection(self: Lasting<u64[]>, other: Lasting<u64[]>): boolean {
  "use inline";
  for (let i = 0; i < 2; i++) {
    const a = self[i];
    const b = other[i];
    if ((a & b) !== 0n) return true;
  }
  return false;
}

/**
 * Iterates through the items in the set, according to the options.
 * The default options (.{}) will iterate indices of set bits in
 * ascending order.  Modifications to the underlying bit set may
 * or may not be observed by the iterator.
 */
function arrayBitSetIterator(self: Lasting<u64[]>): BitSetIterator {
  return BitSetIterator.init(self, 0x7fffffffffffffffn);
}

/**
 * Iterates through the items in the set, according to the options.
 * The default options (.{}) will iterate indices of set bits in
 * ascending order.  Modifications to the underlying bit set may
 * or may not be observed by the iterator.
 */
function arrayBitSetIterator_2564TrueTrue(self: Lasting<u64[]>): BitSetIterator {
  return BitSetIterator.init(self, 0xffffffffffffffffn);
}

/** Iterate indices of set bits in ascending order. */
export function arrayBitSetIterSet(self: Lasting<u64[]>): BitSetIterator {
  return arrayBitSetIterator_2564TrueTrue(self);
}

/** A bit set of runtime-known size. Sets that are copied or combined must be the same length. */
export class DynamicBitSet implements Value {
  constructor(
    /** The number of valid items in this bit set */
    public bitLength: usize,
    /** The bit masks, ordered with lower indices first. Padding bits at the end must be zeroed. */
    public masks: Lasting<u64[]>,
  ) {}

  moved(): DynamicBitSet {
    return new DynamicBitSet(this.bitLength, this.masks);
  }

  become(this: Pinned<DynamicBitSet>, other: DynamicBitSet): void {
    this.bitLength = other.bitLength;
    this.masks = other.masks;
  }

  static default(): DynamicBitSet {
    return new DynamicBitSet(0, boxU64sDefault());
  }

  /** Creates a bit set with no elements present. */
  static initEmpty(bitLength: usize): DynamicBitSet {
    "use noinline";
    const this_ = pinned(DynamicBitSet.default());
    this_.resize(bitLength, false);
    return this_.moved();
  }

  /**
   * Resizes to a new bit_length.  If the new length is larger
   * than the old length, fills any added bits with `fill`.
   */
  resize(this: Pinned<DynamicBitSet>, newLen: usize, fill: boolean): void {
    if (fill && newLen > this.bitLength) {
      const last = this.masks.length - 1;
      if (this.masks.length > 0) this.masks[last] |= wrapU64(~lastItemMask(this.bitLength));
    }
    const newMasks = numMasksFor(newLen);
    const old = this.masks;
    this.masks = [];
    const masks = pinned(vecOf(old));
    masks.reserve(Math.max(newMasks - masks.length, 0));
    masks.resize(newMasks, boolMaskUsize(fill));
    this.bitLength = newLen;
    this.masks = masks.all();
    this.clearPadding();
  }

  clone(this: Pinned<DynamicBitSet>): DynamicBitSet {
    "use inline";
    const masks = pinned(new Vec<u64>());
    masks.reserve(this.masks.length);
    masks.add(this.masks);
    return new DynamicBitSet(this.bitLength, masks.all());
  }

  /** Inverse of `bytes()`. Clears the padding bits, so `bytes` can be untrusted. */
  static fromBytes(bitLength: usize, bytes: Bytes): Pinned<DynamicBitSet> | null {
    const set = pinned(DynamicBitSet.initEmpty(bitLength));
    if (bytes.length !== set.masks.length * 8) return null;
    const all = loadedAll(bytes, 8, (from, at) => load64(from, at));
    copyOver(set.masks, 0, all);
    set.clearPadding();
    return set;
  }

  /**
   * Returns true if the bit at the specified index
   * is present in the set, false otherwise.
   */
  isSet(this: Pinned<DynamicBitSet>, index: usize): boolean {
    "use inline";
    return (this.masks[wordMaskIndex(index)] & wordMaskBit(index)) !== 0n;
  }

  isSetAllowOutOfBound(this: Pinned<DynamicBitSet>, index: usize, outOfBounds: boolean): boolean {
    if (index >= this.bitLength) return outOfBounds;
    return this.isSet(index);
  }

  bytes(this: Pinned<DynamicBitSet>): Bytes {
    "use inline";
    return storedAll<u64>(this.masks, 8, (bytes2, to, at) => {
      store64(to, at, load64(to, at) | bytes2);
    });
  }

  /** Returns the total number of set bits in this bit set. */
  count(this: Pinned<DynamicBitSet>): usize {
    "use inline";
    let total: usize = 0;
    for (const mask of this.masks) {
      // Note: This is where we depend on padding bits being zero
      total += popcount64(mask);
    }
    return total;
  }

  hasIntersection(this: Pinned<DynamicBitSet>, other: Pinned<DynamicBitSet>): boolean {
    const all = this.masks;
    const masks = other.masks;
    const count = Math.min(all.length, masks.length);
    for (let i = 0; i < count; i++) {
      const a = all[i];
      const b = masks[i];
      if ((a & b) !== 0n) return true;
    }
    return false;
  }

  /**
   * Finds the index of the first set bit.
   * If no bits are set, returns null.
   */
  findFirstSet(this: Pinned<DynamicBitSet>): usize | null {
    "use inline";
    let offset: usize = 0;
    for (const mask of this.masks) {
      if (mask !== 0n) return offset + ctz64(mask);
      offset += 64;
    }
    return null;
  }

  /**
   * Returns true iff every corresponding bit in both
   * bit sets are the same.
   */
  eql(this: Pinned<DynamicBitSet>, other: Pinned<DynamicBitSet>): boolean {
    "use inline";
    return this.bitLength === other.bitLength && isSameList(this.masks, other.masks, (x, y) => x === y);
  }

  /**
   * Returns true iff the first bit set is the subset
   * of the second one.
   */
  subsetOf(this: Pinned<DynamicBitSet>, other: Pinned<DynamicBitSet>): boolean {
    if (this.bitLength !== other.bitLength) return false;
    const all = this.masks;
    const masks = other.masks;
    const count = Math.min(all.length, masks.length);
    for (let i = 0; i < count; i++) {
      const a = all[i];
      const b = masks[i];
      if ((a & b) !== a) return false;
    }
    return true;
  }

  /**
   * Iterates through the items in the set, according to the options.
   * The default options (.{}) will iterate indices of set bits in
   * ascending order.
   */
  iterator(this: Pinned<DynamicBitSet>): BitSetIterator {
    return BitSetIterator.init(this.masks, lastItemMask(this.bitLength));
  }

  clearPadding(this: Pinned<DynamicBitSet>): void {
    "use inline";
    const last = this.masks.length - 1;
    if (this.masks.length > 0) this.masks[last] &= lastItemMask(this.bitLength);
  }

  zipMasks(this: Pinned<DynamicBitSet>, other: Pinned<DynamicBitSet>, f: (a: u64, b: u64) => u64): void {
    "use inline";
    const all = this.masks;
    const masks = other.masks;
    const count = Math.min(all.length, masks.length);
    for (let i = 0; i < count; i++) {
      const b = masks[i];
      const next = f(all[i], b);
      all[i] = next;
    }
  }

  /** Adds a specific bit to the bit set */
  set(this: Pinned<DynamicBitSet>, index: usize): void {
    this.masks[wordMaskIndex(index)] |= wordMaskBit(index);
  }

  /** Changes the value of all bits in the specified range to `value`. */
  setRangeValue(this: Pinned<DynamicBitSet>, range: Range, value: boolean): void {
    setRangeValueMasks(this.masks, range, value);
  }

  /** Removes a specific bit from the bit set */
  unset(this: Pinned<DynamicBitSet>, index: usize): void {
    "use inline";
    this.masks[wordMaskIndex(index)] &= wrapU64(~wordMaskBit(index));
  }

  setAll(this: Pinned<DynamicBitSet>, value: boolean): void {
    this.masks.fill(boolMaskUsize(value));
    this.clearPadding();
  }

  /** Flips every bit in the bit set. */
  toggleAll(this: Pinned<DynamicBitSet>): void {
    const all = this.masks;
    for (let i = 0; i < all.length; i++) all[i] = wrapU64(~all[i]);
    this.clearPadding();
  }

  copyFrom(this: Pinned<DynamicBitSet>, other: Pinned<DynamicBitSet>): void {
    copyOver(this.masks, 0, other.masks);
  }

  setUnion(this: Pinned<DynamicBitSet>, other: Pinned<DynamicBitSet>): void {
    this.zipMasks(other, (a, b) => a | b);
  }

  setIntersection(this: Pinned<DynamicBitSet>, other: Pinned<DynamicBitSet>): void {
    this.zipMasks(other, (a, b) => a & b);
  }

  setExclude(this: Pinned<DynamicBitSet>, other: Pinned<DynamicBitSet>): void {
    this.zipMasks(other, (a, b) => a & wrapU64(~b));
  }
}

/** The bits of the last mask that are not padding. */
function lastItemMask(bitLength: usize): u64 {
  "use inline";
  return 0xffffffffffffffffn >> (wrapU64(0n - u64(bitLength)) % 64n);
}

/** Single buffer for multiple bitsets of equal length. */
export class DynamicBitSetList implements Value {
  constructor(
    public buf: Lasting<u64[]>,
    readonly bitLength: u32,
  ) {}

  moved(): DynamicBitSetList {
    return new DynamicBitSetList(this.buf, this.bitLength);
  }

  static initEmpty(n: usize, bitLength: u32): DynamicBitSetList {
    "use inline";
    const buf = pinned(tryZeroed(numMasksFor(bitLength) * n));
    return new DynamicBitSetList(buf.all(), bitLength);
  }

  row(this: Pinned<DynamicBitSetList>, i: u32): [usize, usize] {
    "use inline";
    const len = numMasksFor(this.bitLength);
    return [len * i, len * i + len];
  }

  at(this: Pinned<DynamicBitSetList>, i: u32): DynamicBitSet {
    const row = this.row(i);
    return new DynamicBitSet(this.bitLength, subarray(this.buf, row[0], row[1]));
  }

  atMut(this: Pinned<DynamicBitSetList>, i: u32): DynamicBitSet {
    const row = this.row(i);
    return new DynamicBitSet(this.bitLength, subarray(this.buf, row[0], row[1]));
  }
}

export const enum AutoBitSetKind {
  Static,
  Dynamic,
}
export type AutoBitSet =
  | { readonly kind: AutoBitSetKind.Static; readonly value: Lasting<u64[]> }
  | { readonly kind: AutoBitSetKind.Dynamic; readonly value: Pinned<DynamicBitSet> };

export function autoBitSetNeedsDynamic(bitLength: usize): boolean {
  return bitLength > 127;
}

export function autoBitSetInitEmpty(bitLength: usize): AutoBitSet {
  "use inline";
  if (bitLength <= 127) return { kind: AutoBitSetKind.Static, value: arrayBitSetInitEmpty_1272() };
  return { kind: AutoBitSetKind.Dynamic, value: pinned(DynamicBitSet.initEmpty(bitLength)) };
}

export function autoBitSetIsSet(self: AutoBitSet, index: usize): boolean {
  if (self.kind === AutoBitSetKind.Static) {
    const b = self.value;
    return arrayBitSetIsSet(b, index, 2);
  }
  return self.value.isSet(index);
}

/** Are any of the bits in `this` also set in `other`? */
export function autoBitSetHasIntersection(self: AutoBitSet, other: AutoBitSet): boolean {
  if (self.kind === AutoBitSetKind.Static && other.kind === AutoBitSetKind.Static) {
    const a = self.value;
    const b = other.value;
    return arrayBitSetHasIntersection(a, b);
  }
  if (self.kind === AutoBitSetKind.Dynamic && other.kind === AutoBitSetKind.Dynamic) return self.value.hasIntersection(other.value);
  return false;
}

export function autoBitSetClone(self: AutoBitSet): AutoBitSet {
  if (self.kind === AutoBitSetKind.Static) {
    const s = self.value;
    return { kind: AutoBitSetKind.Static, value: s.slice() };
  }
  return { kind: AutoBitSetKind.Dynamic, value: pinned(self.value.clone()) };
}

export function autoBitSetSet(self: AutoBitSet, index: usize): AutoBitSet {
  if (self.kind === AutoBitSetKind.Static) {
    const b = self.value;
    arrayBitSetSet(b, index, 2);
    return self;
  }
  self.value.set(index);
  return self;
}

export function autoBitSetUnset(self: AutoBitSet, index: usize): AutoBitSet {
  if (self.kind === AutoBitSetKind.Static) {
    const b = self.value;
    arrayBitSetUnset(b, index);
    return self;
  }
  self.value.unset(index);
  return self;
}

/** `self |= other`. Both sets must have the same arm (same bit length). */
export function autoBitSetSetUnion(self: AutoBitSet, other: AutoBitSet): AutoBitSet {
  if (self.kind === AutoBitSetKind.Static && other.kind === AutoBitSetKind.Static) {
    const a = self.value;
    const b = other.value;
    arrayBitSetSetUnion(a, b);
    return self;
  }
  if (self.kind === AutoBitSetKind.Dynamic && other.kind === AutoBitSetKind.Dynamic) {
    self.value.setUnion(other.value);
    return self;
  }
  unreachable();
}

/** Is every bit of `self` also set in `other`? */
export function autoBitSetSubsetOf(self: AutoBitSet, other: AutoBitSet): boolean {
  if (self.kind === AutoBitSetKind.Static && other.kind === AutoBitSetKind.Static) {
    const a = self.value;
    const b = other.value;
    return arrayBitSetSubsetOf(a, b);
  }
  if (self.kind === AutoBitSetKind.Dynamic && other.kind === AutoBitSetKind.Dynamic) return self.value.subsetOf(other.value);
  unreachable();
}

function autoBitSetRawBytes(self: AutoBitSet): Bytes {
  return storedAll<u64>(autoBitSetWords(self), 8, (bytes, to, at) => {
    store64(to, at, load64(to, at) | bytes);
  });
}

export function autoBitSetBytes(self: AutoBitSet, given: usize): Bytes {
  return autoBitSetRawBytes(self);
}

/**
 * The backing words (bit `i` is `words()[i / usize::BITS] >> (i % usize::BITS) & 1`);
 * bits past the length are zero.
 */
export function autoBitSetWords(self: AutoBitSet): Lasting<u64[]> {
  "use inline";
  if (self.kind === AutoBitSetKind.Static) {
    const b = self.value;
    return b;
  }
  return self.value.masks;
}

export function autoBitSetEql(self: AutoBitSet, b: AutoBitSet): boolean {
  "use inline";
  return isSame(autoBitSetRawBytes(self), autoBitSetRawBytes(b));
}

export function autoBitSetForEach(self: AutoBitSet, ctx: Pinned<Handler>, function_: (a: Pinned<Handler>, b: usize) => void): void {
  "use inline";
  const iter = pinned(autoBitSetIterator(self));
  for (let index: usize | null = iter.next(); index !== null; index = iter.next()) function_(ctx, index);
}

export function autoBitSetSetAll(self: AutoBitSet, value: boolean): AutoBitSet {
  if (self.kind === AutoBitSetKind.Static) {
    const b = self.value;
    arrayBitSetSetAll(b, value);
    return self;
  }
  self.value.setAll(value);
  return self;
}

export function autoBitSetCount(self: AutoBitSet): usize {
  if (self.kind === AutoBitSetKind.Static) {
    const b = self.value;
    return arrayBitSetCount(b);
  }
  return self.value.count();
}

export function autoBitSetFindFirstSet(self: AutoBitSet): usize | null {
  if (self.kind === AutoBitSetKind.Static) {
    const b = self.value;
    return arrayBitSetFindFirstSet(b);
  }
  return self.value.findFirstSet();
}

export function autoBitSetIterator(self: AutoBitSet): BitSetIterator {
  if (self.kind === AutoBitSetKind.Static) {
    const b = self.value;
    return arrayBitSetIterator(b);
  }
  return self.value.iterator();
}

class BitSetIterator implements Value {
  constructor(
    public bitsRemain: u64,
    public wordsRemain: Lasting<u64[]>,
    public bitOffset: usize,
  ) {}

  moved(): BitSetIterator {
    return new BitSetIterator(this.bitsRemain, this.wordsRemain, this.bitOffset);
  }

  static init(masks: Lasting<u64[]>, lastWordMask: u64): BitSetIterator {
    if (masks.length === 0) return new BitSetIterator(0n, [], 0);
    const result = pinned(new BitSetIterator(0n, masks, 0));
    result.nextWord();
    return result.moved();
  }

  /**
   * Returns the index of the next unvisited set bit
   * in the bit set, in ascending order.
   */
  next(this: Pinned<BitSetIterator>): usize | null {
    while (this.bitsRemain === 0n) {
      if (this.wordsRemain.length === 0) return null;
      this.nextWord();
      this.bitOffset += 64;
    }
    const nextIndex = ctz64(this.bitsRemain) + this.bitOffset;
    this.bitsRemain &= wrapU64(this.bitsRemain - 1n);
    return nextIndex;
  }

  nextWord(this: Pinned<BitSetIterator>): void {
    "use inline";
    const word = this.wordsRemain[0];
    this.wordsRemain = subarray(this.wordsRemain, 1);
    this.bitsRemain = word;
  }
}

/** A range of indices within a bitset. */
export class Range implements Value {
  constructor(
    /** The index of the first bit of interest. */
    readonly start: usize,
    /** The index immediately after the last bit of interest. */
    readonly end: usize,
  ) {}
}

class Room4U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 4>) {}
}
