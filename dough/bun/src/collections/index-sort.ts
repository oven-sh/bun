"use on demand";
import { Buf, orderOfBytes } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, orderOf } from "../../rust/core.ts";
import { defined, givenUp } from "../../rust/pointers.ts";
import { swapBytes } from "../../rust/rare.ts";
import { Records, swapRecords } from "../../rust/records.ts";
import { Vec, pinned, rotate, sortPart } from "../../rust/vec.ts";
import { bitOf, copyOver, int, subarray, swap, u64 } from "dough";
import { reasonCmp } from "../ahead.ts";
import { optionUsizeCmp, u32Cmp } from "../common/answers.ts";
import type { UpdateRequest } from "../install/package-manager/update-request.ts";
import type { Reason } from "../lint/driver/doctor.ts";
import type { ModuleId } from "../lint/modules.ts";
import type { Rule } from "../lint/oxlint-order.ts";

abstract class Compare {
  abstract compare(a: u32, b: u32): int;
}

class FnAsCompare extends Compare {
  constructor(readonly it: (a: u32, b: u32) => int) {
    super();
  }

  compare(a: u32, b: u32): int {
    return compare(this.it, a, b);
  }
}

function compare(self: (a: u32, b: u32) => int, a2: u32, b2: u32): int {
  return self(a2, b2);
}

/** Either kind of comparison, so that both go through the same two instances of the standard library's sorts. */
const enum ByCase {
  Function,
  Comparison,
}
type By =
  | { readonly kind: ByCase.Function; readonly value: (a: u32, b: u32) => int }
  | { readonly kind: ByCase.Comparison; readonly value: Compare };

function byCompare(self: Ref<By>, a: u32, b: u32): int {
  "use inline";
  const x = self.value;
  if (x.kind === ByCase.Function) {
    const cmp = x.value;
    return cmp(a, b);
  }
  return x.value.compare(a, b);
}

function sortStable(indices: Lasting<u32[]>, by: By): void {
  "use noinline";
  sortPart(indices, 0, indices.length, (x, y) => {
    const ref = new Ref<By>(by);
    const result = byCompare(ref, x, y);
    by = ref.value;
    return result;
  });
}

function sortUnstable(indices: Lasting<u32[]>, by: By): void {
  "use noinline";
  sortPart(indices, 0, indices.length, (x, y) => {
    const ref = new Ref<By>(by);
    const result = byCompare(ref, x, y);
    by = ref.value;
    return result;
  });
}

/**
 * The standard library sorts up to this many items by insertion too. So the result for those is what it gives, and what the tools
 * that are written in Rust give, even if the comparison isn't a total order.
 */
const INSERTION_RUN: usize = 20;

/** Each item goes to the left for as long as it is less than the one before it. The standard library's and Go's ask the same. */
function insertionSort(run: Lasting<u32[]>, by: Ref<By>): void {
  const end = run.length;
  for (let end2 = 1; end2 < end; end2++) {
    let from: usize = end2;
    while (from > 0 && byCompare(by, run[end2], run[from - 1]) === -1) from--;
    const to = end2 + 1;
    rotate(run, from, to, to - from - 1);
  }
}

/** See `mergeSortIndices`. */
function mergeSort(indices: Lasting<u32[]>, by: By): void {
  "use noinline";
  const count = Math.trunc((indices.length + INSERTION_RUN - 1) / INSERTION_RUN);
  for (let i = 0; i < count; i++) {
    const from = i * INSERTION_RUN;
    const to = Math.min(i * INSERTION_RUN + INSERTION_RUN, indices.length);
    const run = subarray(indices, from, to);
    const ref = new Ref<By>(by);
    insertionSort(run, ref);
    by = ref.value;
  }
  const left = pinned(new Vec<u32>());
  let width: usize = INSERTION_RUN;
  while (width < indices.length) {
    const size = 2 * width;
    const count = Math.trunc((indices.length + size - 1) / size);
    for (let i = 0; i < count; i++) {
      const from = i * size;
      const to = Math.min(i * size + size, indices.length);
      const both = subarray(indices, from, to);
      const ref = new Ref<By>(by);
      merge(both, width, left, ref);
      by = ref.value;
    }
    width *= 2;
  }
}

/** Merges `both[..middle]` with `both[middle..]`. `left` is for the copy of the first. */
function merge(both: Lasting<u32[]>, middle: usize, left: Pinned<Vec<u32>>, by: Ref<By>): void {
  if (middle >= both.length || byCompare(by, both[middle], both[middle - 1]) !== -1) return;
  left.length = 0;
  left.add(subarray(both, 0, middle));
  let fromLeft: usize = 0;
  let fromRight: usize = middle;
  let to: usize = 0;
  while (fromLeft < middle && fromRight < both.length) {
    if (byCompare(by, both[fromRight], left.room[fromLeft]) === -1) {
      both[to] = both[fromRight];
      fromRight++;
    } else {
      both[to] = left.room[fromLeft];
      fromLeft++;
    }
    to++;
  }
  copyOver(both, to, subarray(left.room, fromLeft, left.length));
}

/** Go's `blockSize`. */
const GO_BLOCK: usize = 20;

/** Go's `stableCmpFunc`. See `goStableSortSliceBy`. */
function goStableSort(indices: Lasting<u32[]>, by: By): void {
  "use noinline";
  const count = Math.trunc((indices.length + GO_BLOCK - 1) / GO_BLOCK);
  for (let i = 0; i < count; i++) {
    const from = i * GO_BLOCK;
    const to = Math.min(i * GO_BLOCK + GO_BLOCK, indices.length);
    const block = subarray(indices, from, to);
    const ref = new Ref<By>(by);
    insertionSort(block, ref);
    by = ref.value;
  }
  let width: usize = GO_BLOCK;
  while (width < indices.length) {
    const size = 2 * width;
    const count = Math.trunc((indices.length + size - 1) / size);
    for (let i = 0; i < count; i++) {
      const from = i * size;
      const to = Math.min(i * size + size, indices.length);
      const both = subarray(indices, from, to);
      if (width < both.length) {
        const ref = new Ref<By>(by);
        symMerge(both, width, ref);
        by = ref.value;
      }
    }
    width *= 2;
  }
}

/**
 * Go's `symMergeCmpFunc`: merges `both[..middle]` with `both[middle..]`, neither of which is empty. It moves items by rotating
 * alone, which asks nothing, so a rotation of the standard library stands for Go's `rotateCmpFunc` and for its loops of swaps.
 *
 * Whatever `by` answers: a search halves a range that lies in `both`, so it ends and reads nothing outside. After the last one
 * `start <= middle <= end`, `start <= half <= end` and `end <= both.len()`. A half that is merged again is shorter than `both` and
 * is cut where neither part is empty.
 */
function symMerge(both: Lasting<u32[]>, middle: usize, by: Ref<By>): void {
  const len = both.length;
  if (middle === 1) {
    // The first goes before the first of the others that is not less than it.
    let low: usize = 1;
    let high: usize = len;
    while (low < high) {
      const at = Math.trunc((low + high) / 2);
      if (byCompare(by, both[at], both[0]) < 0) low = at + 1;
      else high = at;
    }
    rotate(both, 0, low, 1);
    return;
  }
  if (middle + 1 === len) {
    // The last goes before the first of the others that it is less than.
    let low: usize = 0;
    let high: usize = middle;
    while (low < high) {
      const at = Math.trunc((low + high) / 2);
      if (byCompare(by, both[middle], both[at]) < 0) high = at;
      else low = at + 1;
    }
    rotate(both, low, both.length, both.length - low - 1);
    return;
  }
  // `both[start..middle]` and `both[middle..end]` change places. Then `both[..half]` is two sorted parts that meet at `start`,
  // and `both[half..]` two that meet at `end`.
  const half = Math.trunc(len / 2);
  const sum = half + middle;
  let start: usize;
  let stop: usize;
  if (middle > half) {
    start = sum - len;
    stop = half;
  } else {
    start = 0;
    stop = middle;
  }
  let from: usize = start;
  let stop2: usize = stop;
  while (from < stop2) {
    const at = Math.trunc((from + stop2) / 2);
    if (byCompare(by, both[sum - 1 - at], both[at]) < 0) stop2 = at;
    else from = at + 1;
  }
  const end = sum - from;
  if (from < middle && middle < end) rotate(both, from, end, middle - from);
  const first = subarray(both, 0, half);
  const second = subarray(both, half);
  if (0 < from && from < half) symMerge(first, from, by);
  if (half < end && end < len) symMerge(second, end - half, by);
}

/** Stable sort of `indices` by `cmp` (called with the two indices being compared). */
export function sortIndices(indices: Lasting<u32[]>, cmp: (a: u32, b: u32) => int): void {
  sortStable(indices, { kind: ByCase.Function, value: cmp });
}

/** Unstable sort of `indices` by `cmp`. */
export function sortIndicesUnstable(indices: Lasting<u32[]>, cmp: (a: u32, b: u32) => int): void {
  sortUnstable(indices, { kind: ByCase.Function, value: cmp });
}

/**
 * `sortIndices` for a `cmp` that may not be a total order: one that goes in a circle (`a < b < c < a`), as ports of other people's
 * comparisons do. The sorts of the standard library may panic on it. This one moves the items by counting alone, so it ends with
 * the same items whatever `cmp` answers.
 *
 * If `cmp` is a total order, the result is that of `sortIndices`. If it is not, but says the opposite of `(b, a)` for `(a, b)`, then
 * still no item is less than the one before it: each pair of neighbors was compared, or was a pair of neighbors before. What
 * is like that already stays as it is, so to sort a second time changes nothing.
 */
export function mergeSortIndices(indices: Lasting<u32[]>, cmp: (a: u32, b: u32) => int): void {
  mergeSort(indices, { kind: ByCase.Function, value: cmp });
}

/** `0..len` in the order of `cmp`, ties in their order. */
function sorted(len: usize, cmp: Compare): Vec<u32> {
  "use noinline";
  const order = pinned(identity(len));
  sortStable(order.all(), { kind: ByCase.Comparison, value: cmp });
  return order.moved();
}

/** `0..len` in the order of `cmp`, ties in any order. */
function sortedUnstable(len: usize, cmp: Compare): Vec<u32> {
  "use noinline";
  const order = pinned(identity(len));
  sortUnstable(order.all(), { kind: ByCase.Comparison, value: cmp });
  return order.moved();
}

function trySortedUnstable(len: usize, cmp: Compare): Vec<u32> {
  "use noinline";
  if (len > 0xffffffff) givenUp();
  const order = pinned(new Vec<u32>());
  order.reserve(len);
  for (let item = 0; item < len; item++) order.push(item);
  sortUnstable(order.all(), { kind: ByCase.Comparison, value: cmp });
  return order.moved();
}

/**
 * `0..len` as a `Vec<u32>`, the usual starting point for the sorts above. Out of line: its vectorized loop is bigger than most
 * of what calls it.
 */
export function identity(len: usize): Vec<u32> {
  "use noinline";
  const all = pinned(new Vec<u32>());
  all.reserve(len);
  for (let item = 0; item < len; item++) all.push(item);
  return all.moved();
}

/**
 * Reorders `items` in place so that `items[i]` becomes the element that was at `order[i]`;
 * `order` must be a permutation of `0..items.len()`.
 */
function applyPermutation2<T extends { moved(): T; become(other: T): void }>(
  items: Pinned<Records<Inline<T>>>,
  order: Lasting<u32[]>,
): void {
  const all = items.drainFrom(0);
  const taken = pinned(new Vec<T | null>());
  taken.reserve(all.length);
  for (const item of all) taken.push(item.moved());
  for (const item of order) {
    const old = taken.room[item];
    taken.room[item] = null;
    items.push(old!);
  }
}

/**
 * Reorders `items` in place so that `items[i]` becomes the element that was at `order[i]`;
 * `order` must be a permutation of `0..items.len()`.
 */
function applyPermutation<T>(items: Pinned<Vec<T>>, order: Lasting<u32[]>): void {
  const all = items.drainFrom(0);
  const taken = pinned(new Vec<T | null>());
  taken.reserve(all.length);
  for (const item of all) taken.push(item);
  for (const item of order) {
    const old = taken.room[item];
    taken.room[item] = null;
    items.push(old!);
  }
}

/**
 * Reorders `items` in place so that `items[i]` becomes the element that was at `order[i]`;
 * `order` must be a permutation of `0..items.len()`.
 */
function applyPermutation_OptionU64(items: Pinned<Vec<u64 | null>>, order: Lasting<u32[]>): void {
  const all = items.drainFrom(0);
  const taken = pinned(new Vec<u64 | null | undefined>());
  taken.reserve(all.length);
  for (const item of all) taken.push(item);
  for (const item of order) {
    const old = taken.room[item];
    taken.room[item] = undefined;
    items.push(defined(old));
  }
}

/**
 * Sorts a `Vec` of arbitrary elements through the shared index sort: one driftsort instance
 * per program instead of one per element type, at the cost of an index array and one pass to reorder.
 */
export function sortVecBy2<T extends { moved(): T; become(other: T): void }>(
  items: Pinned<Records<Inline<T>>>,
  cmp: (a: T, b: T) => int,
): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(sorted(items.length, new FnAsCompare((a, b) => cmp(items.room[a], items.room[b]))));
  applyPermutation2<T>(items, order.all());
}

/**
 * Sorts a `Vec` of arbitrary elements through the shared index sort: one driftsort instance
 * per program instead of one per element type, at the cost of an index array and one pass to reorder.
 */
export function sortVecBy<T>(items: Pinned<Vec<T>>, cmp: (a: T, b: T) => int): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(sorted(items.length, new FnAsCompare((a, b) => cmp(items.room[a], items.room[b]))));
  applyPermutation(items, order.all());
}

/** Unstable counterpart of `sortVecBy`. */
export function sortVecUnstableBy<T>(items: Pinned<Vec<T>>, cmp: (a: T, b: T) => int): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(sortedUnstable(items.length, new FnAsCompare((a, b) => cmp(items.room[a], items.room[b]))));
  applyPermutation(items, order.all());
}

/** Unstable counterpart of `sortVecBy`. */
export function sortVecUnstableBy_OptionU64Fn(items: Pinned<Vec<u64 | null>>, cmp: (a: u64 | null, b: u64 | null) => int): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(sortedUnstable(items.length, new FnAsCompare((a, b) => cmp(items.room[a], items.room[b]))));
  applyPermutation_OptionU64(items, order.all());
}

/**
 * Reorders `items` in place so that `items[i]` becomes the element that was at `order[i]`,
 * without a scratch `Vec`; `order` must be a permutation of `0..items.len()` and is consumed.
 */
export function applyPermutationInPlace<T>(items: Lasting<T[]>, order: Lasting<u32[]>): void {
  const end = items.length;
  for (let start = 0; start < end; start++) {
    if (order[start] === DONE) continue;
    // Walk the cycle starting at `start`; each swap puts the right element into `cur`
    // and carries the displaced one forward until it lands back at `start`.
    let cur: usize = start as usize;
    for (;;) {
      const next = order[cur];
      order[cur] = DONE;
      if (next === start) break;
      swap(items, cur, next);
      cur = next;
    }
  }
}

/**
 * Reorders `items` in place so that `items[i]` becomes the element that was at `order[i]`,
 * without a scratch `Vec`; `order` must be a permutation of `0..items.len()` and is consumed.
 */
export function applyPermutationInPlace2<T extends { moved(): T; become(other: T): void }>(
  items: Lasting<Inline<T>[]>,
  order: Lasting<u32[]>,
): void {
  const end = items.length;
  for (let start = 0; start < end; start++) {
    if (order[start] === DONE) continue;
    // Walk the cycle starting at `start`; each swap puts the right element into `cur`
    // and carries the displaced one forward until it lands back at `start`.
    let cur: usize = start as usize;
    for (;;) {
      const next = order[cur];
      order[cur] = DONE;
      if (next === start) break;
      swapRecords(items, cur, next);
      cur = next;
    }
  }
}

/**
 * Reorders `items` in place so that `items[i]` becomes the element that was at `order[i]`,
 * without a scratch `Vec`; `order` must be a permutation of `0..items.len()` and is consumed.
 */
function applyPermutationInPlace_U8(items: Bytes, order: Lasting<u32[]>): void {
  const end = items.length;
  for (let start = 0; start < end; start++) {
    if (order[start] === DONE) continue;
    // Walk the cycle starting at `start`; each swap puts the right element into `cur`
    // and carries the displaced one forward until it lands back at `start`.
    let cur: usize = start;
    for (;;) {
      const next = order[cur];
      order[cur] = DONE;
      if (next === start) break;
      swapBytes(items, cur, next);
      cur = next;
    }
  }
}

/**
 * Reorders `items` in place so that `items[i]` becomes the element that was at `order[i]`,
 * without a scratch `Vec`; `order` must be a permutation of `0..items.len()` and is consumed.
 */
function applyPermutationInPlace_Usize(items: Lasting<usize[]>, order: Lasting<u32[]>): void {
  const end = items.length;
  for (let start = 0; start < end; start++) {
    if (order[start] === DONE) continue;
    // Walk the cycle starting at `start`; each swap puts the right element into `cur`
    // and carries the displaced one forward until it lands back at `start`.
    let cur: usize = start;
    for (;;) {
      const next: usize = order[cur];
      order[cur] = DONE;
      if (next === start) break;
      swap(items, cur, next);
      cur = next;
    }
  }
}

const DONE: u32 = 0xffffffff;

/** `sortVecBy` for a slice. */
export function sortSliceBy<T>(items: Lasting<T[]>, cmp: (a: T, b: T) => int): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(sorted(items.length, new FnAsCompare((a, b) => cmp(items[a], items[b]))));
  applyPermutationInPlace<T>(items, order.all());
}

/** `sortVecBy` for a slice. */
export function sortSliceBy2<T extends { moved(): T; become(other: T): void }>(
  items: Lasting<Inline<T>[]>,
  cmp: (a: T, b: T) => int,
): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(sorted(items.length, new FnAsCompare((a, b) => cmp(items[a], items[b]))));
  applyPermutationInPlace2<T>(items, order.all());
}

/** `sortVecBy` for a slice. */
function sortSliceBy_U8Fn(items: Bytes, cmp: (a: u8, b: u8) => int): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(sorted(items.length, new FnAsCompare((a, b) => cmp(items[a], items[b]))));
  applyPermutationInPlace_U8(items, order.all());
}

/** `sortVecBy` for a slice. */
export function sortSliceBy3(items: Lasting<usize[]>, cmp: (a: usize, b: usize) => int): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(sorted(items.length, new FnAsCompare((a, b) => cmp(items[a], items[b]))));
  applyPermutationInPlace_Usize(items, order.all());
}

/** `0..len` as `mergeSortIndices` sorts it. */
function mergeSorted(len: usize, cmp: Compare): Vec<u32> {
  "use noinline";
  const order = pinned(identity(len));
  mergeSort(order.all(), { kind: ByCase.Comparison, value: cmp });
  return order.moved();
}

/** `sortSliceBy` for a `cmp` that may not be a total order. See `mergeSortIndices`. */
export function mergeSortSliceBy<T>(items: Lasting<T[]>, cmp: (a: T, b: T) => int): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(mergeSorted(items.length, new FnAsCompare((a, b) => cmp(items[a], items[b]))));
  applyPermutationInPlace<T>(items, order.all());
}

/** `sortSliceBy` for a `cmp` that may not be a total order. See `mergeSortIndices`. */
export function mergeSortSliceBy2<T extends { moved(): T; become(other: T): void }>(
  items: Lasting<Inline<T>[]>,
  cmp: (a: T, b: T) => int,
): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(mergeSorted(items.length, new FnAsCompare((a, b) => cmp(items[a], items[b]))));
  applyPermutationInPlace2<T>(items, order.all());
}

/** `0..len` as `goStableSortSliceBy` sorts it. */
function goStableSorted(len: usize, cmp: Compare): Vec<u32> {
  "use noinline";
  const order = pinned(identity(len));
  goStableSort(order.all(), { kind: ByCase.Comparison, value: cmp });
  return order.moved();
}

/**
 * Go's `slices.SortStableFunc`: it asks `cmp` the same questions in the same order. That matters for a port of a program in Go
 * whose `cmp` isn't a total order, because then the result depends on what is asked. Like `mergeSortSliceBy` it takes every
 * `cmp`, and for a total order the result is that of `sortSliceBy`. Unlike it, it can move what has no item less than the one
 * before it.
 */
export function goStableSortSliceBy<T>(items: Lasting<T[]>, cmp: (a: T, b: T) => int): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(goStableSorted(items.length, new FnAsCompare((a, b) => cmp(items[a], items[b]))));
  applyPermutationInPlace<T>(items, order.all());
}

/**
 * Go's `slices.SortStableFunc`: it asks `cmp` the same questions in the same order. That matters for a port of a program in Go
 * whose `cmp` isn't a total order, because then the result depends on what is asked. Like `mergeSortSliceBy` it takes every
 * `cmp`, and for a total order the result is that of `sortSliceBy`. Unlike it, it can move what has no item less than the one
 * before it.
 */
export function goStableSortSliceBy2<T extends { moved(): T; become(other: T): void }>(
  items: Lasting<Inline<T>[]>,
  cmp: (a: T, b: T) => int,
): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(goStableSorted(items.length, new FnAsCompare((a, b) => cmp(items[a], items[b]))));
  applyPermutationInPlace2<T>(items, order.all());
}

/** Unstable counterpart of `sortSliceBy`. */
export function sortSliceUnstableBy<T>(items: Lasting<T[]>, cmp: (a: T, b: T) => int): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(sortedUnstable(items.length, new FnAsCompare((a, b) => cmp(items[a], items[b]))));
  applyPermutationInPlace<T>(items, order.all());
}

/** Unstable counterpart of `sortSliceBy`. */
function sortSliceUnstableBy_OxlintOrderRuleFn(items: Lasting<Rule[]>, cmp: (a: Pinned<Rule>, b: Pinned<Rule>) => int): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(sortedUnstable(items.length, new FnAsCompare((a, b) => cmp(items[a], items[b]))));
  applyPermutationInPlace2<Pinned<Rule>>(items, order.all());
}

/** Unstable counterpart of `sortSliceBy`. */
export function sortSliceUnstableBy2(items: Bytes, cmp: (a: u8, b: u8) => int): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(sortedUnstable(items.length, new FnAsCompare((a, b) => cmp(items[a], items[b]))));
  applyPermutationInPlace_U8(items, order.all());
}

/** Unstable counterpart of `sortSliceBy`. */
export function sortSliceUnstableBy3(items: Lasting<usize[]>, cmp: (a: usize, b: usize) => int): void {
  "use inline";
  if (items.length < 2) return;
  const order = pinned(sortedUnstable(items.length, new FnAsCompare((a, b) => cmp(items[a], items[b]))));
  applyPermutationInPlace_Usize(items, order.all());
}

/** `sortSliceUnstableBy` where untrusted input decides how many items there are. */
export function trySortSliceUnstableBy<T>(items: Lasting<T[]>, cmp: (a: T, b: T) => int): void {
  "use inline";
  const order = pinned(trySortedUnstable(items.length, new FnAsCompare((a, b) => cmp(items[a], items[b]))));
  applyPermutationInPlace<T>(items, order.all());
}

/** `items.sort()` through `sortSliceBy`. */
export function sortSlice<T>(items: Lasting<T[]>, cmp: (optionsModifier: T, other: T) => int): void {
  "use inline";
  sortSliceBy<T>(items, cmp);
}

/** `items.sort()` through `sortSliceBy`. */
export function sortSlice_U32(items: Lasting<u32[]>): void {
  sortSliceBy<u32>(items, (a, b) => {
    return orderOf(a, b);
  });
}

/** `items.sort()` through `sortSliceBy`. */
export function sortSlice_U64AndU32(items: Lasting<[u64, u32][]>): void {
  sortSliceBy<[u64, u32]>(items, (a, b) => {
    const x = a[0];
    const x2 = b[0];
    const x3 = a[1];
    const x4 = b[1];
    return orderOf(x, x2) || orderOf(x3, x4);
  });
}

/** `items.sort()` through `sortSliceBy`. */
export function sortSlice_U8(items: Bytes): void {
  sortSliceBy_U8Fn(items, (a, b) => {
    return orderOf(a, b);
  });
}

/** `items.sort()` through `sortSliceBy`. */
export function sortSlice_U8s(items: Lasting<Bytes[]>): void {
  sortSliceBy<Bytes>(items, (a, b) => {
    return orderOfBytes(a, b);
  });
}

/** `items.sort()` through `sortSliceBy`. */
export function sortSlice_Usize(items: Lasting<usize[]>): void {
  sortSliceBy3(items, (a, b) => {
    return orderOf(a, b);
  });
}

/** `items.sort()` through `sortSliceBy`. */
export function sortSlice_UsizeAndU8sAndU8s(items: Lasting<[usize, Bytes, Bytes][]>): void {
  sortSliceBy<[usize, Bytes, Bytes]>(items, (a, b) => {
    return orderOf(a[0], b[0]) || orderOfBytes(a[1], b[1]) || orderOfBytes(a[2], b[2]);
  });
}

/** `items.sort()` through `sortSliceBy`. */
export function sortSlice_VecU8(items: Lasting<Pinned<Buf>[]>): void {
  sortSliceBy<Pinned<Buf>>(items, (a, b) => {
    return orderOfBytes(a.bytes(), b.bytes());
  });
}

/** `items.sort()` through `sortSliceBy`. */
export function sortSlice_VecU8AndU32(items: Lasting<[Pinned<Buf>, u32][]>): void {
  sortSliceBy<[Pinned<Buf>, u32]>(items, (a, b) => {
    const buffer = a[0];
    const buffer2 = b[0];
    const x = a[1];
    const x2 = b[1];
    return orderOfBytes(buffer.bytes(), buffer2.bytes()) || orderOf(x, x2);
  });
}

/** `items.sortUnstable()` through `sortSliceUnstableBy`. */
export function sortSliceUnstable_BoxU8s(items: Lasting<Bytes[]>): void {
  sortSliceUnstableBy<Bytes>(items, (a, b) => {
    return orderOfBytes(a, b);
  });
}

/** `items.sortUnstable()` through `sortSliceUnstableBy`. */
export function sortSliceUnstable_DoctorReasonAndVecU8(items: Lasting<[Reason, Pinned<Buf>][]>): void {
  sortSliceUnstableBy<[Reason, Pinned<Buf>]>(items, (a, b) => {
    const buffer = a[1];
    const buffer2 = b[1];
    return reasonCmp(a[0], b[0]) || orderOfBytes(buffer.bytes(), buffer2.bytes());
  });
}

/** `items.sortUnstable()` through `sortSliceUnstableBy`. */
export function sortSliceUnstable_ReverseU32AndU32AndU32(items: Lasting<[u32, u32, u32][]>): void {
  sortSliceUnstableBy<[u32, u32, u32]>(items, (a, b) => {
    const x = b[0];
    const [x2, x3] = a;
    const x4 = b[1];
    const x5 = a[2];
    const x6 = b[2];
    return orderOf(x, x2) || orderOf(x3, x4) || orderOf(x5, x6);
  });
}

/** `items.sortUnstable()` through `sortSliceUnstableBy`. */
export function sortSliceUnstable2<T>(items: Lasting<T[]>): void {
  sortSliceUnstableBy<T>(items, (a, b) => {
    return orderOf(a, b);
  });
}

/** `items.sortUnstable()` through `sortSliceUnstableBy`. */
export function sortSliceUnstable<U, V>(items: Lasting<[U, V][]>): void {
  sortSliceUnstableBy<[U, V]>(items, (a, b) => {
    const x = a[0];
    const x2 = b[0];
    const x3 = a[1];
    const x4 = b[1];
    return orderOf(x, x2) || orderOf(x3, x4);
  });
}

/** `items.sortUnstable()` through `sortSliceUnstableBy`. */
export function sortSliceUnstable_U8(items: Bytes): void {
  sortSliceUnstableBy2(items, (a, b) => {
    return orderOf(a, b);
  });
}

/** `items.sortUnstable()` through `sortSliceUnstableBy`. */
export function sortSliceUnstable_U8sAndModulesModuleIdAndBool(items: Lasting<[Bytes, ModuleId, boolean][]>): void {
  sortSliceUnstableBy<[Bytes, ModuleId, boolean]>(items, (a, b) => {
    const x = a[2];
    const x2 = b[2];
    return orderOfBytes(a[0], b[0]) || u32Cmp(a[1], b[1]) || bitOf(x) - bitOf(x2);
  });
}

/** `items.sortUnstable()` through `sortSliceUnstableBy`. */
export function sortSliceUnstable_U8sAndU32(items: Lasting<[Bytes, u32][]>): void {
  sortSliceUnstableBy<[Bytes, u32]>(items, (a, b) => {
    const x = a[1];
    const x2 = b[1];
    return orderOfBytes(a[0], b[0]) || orderOf(x, x2);
  });
}

/** `items.sortUnstable()` through `sortSliceUnstableBy`. */
export function sortSliceUnstable_U8sAndU8s(items: Lasting<[Bytes, Bytes][]>): void {
  sortSliceUnstableBy<[Bytes, Bytes]>(items, (a, b) => {
    return orderOfBytes(a[0], b[0]) || orderOfBytes(a[1], b[1]);
  });
}

/** `items.sortUnstable()` through `sortSliceUnstableBy`. */
export function sortSliceUnstable_UsizeAndUsizeAndUsize(items: Lasting<[usize, usize, usize][]>): void {
  sortSliceUnstableBy<[usize, usize, usize]>(items, (a, b) => {
    const x = a[0];
    const x2 = b[0];
    const x3 = a[1];
    const x4 = b[1];
    const x5 = a[2];
    const x6 = b[2];
    return orderOf(x, x2) || orderOf(x3, x4) || orderOf(x5, x6);
  });
}

/** `items.sortUnstable()` through `sortSliceUnstableBy`. */
export function sortSliceUnstable_VecU8(items: Lasting<Pinned<Buf>[]>): void {
  sortSliceUnstableBy<Pinned<Buf>>(items, (a, b) => {
    return orderOfBytes(a.bytes(), b.bytes());
  });
}

/** `items.sortUnstable()` through `sortSliceUnstableBy`. */
export function sortSliceUnstable_VecU8AndVecU8(items: Lasting<[Pinned<Buf>, Pinned<Buf>][]>): void {
  sortSliceUnstableBy<[Pinned<Buf>, Pinned<Buf>]>(items, (a, b) => {
    const buffer = a[0];
    const buffer2 = b[0];
    const buffer3 = a[1];
    const buffer4 = b[1];
    return orderOfBytes(buffer.bytes(), buffer2.bytes()) || orderOfBytes(buffer3.bytes(), buffer4.bytes());
  });
}

/** `items.sortByKey(key)` through `sortSliceBy`. */
export function sortSliceByKey<T, K>(items: Lasting<T[]>, key: (a: T) => K, cmp: (self: K, other: K) => int): void {
  sortSliceBy<T>(items, (a, b) => cmp(key(a), key(b)));
}

/** `items.sortByKey(key)` through `sortSliceBy`. */
export function sortSliceByKey2<T extends { moved(): T; become(other: T): void }, K>(
  items: Lasting<Inline<T>[]>,
  key: (a: T) => K,
  cmp: (self: K, other: K) => int,
): void {
  sortSliceBy2(items, (a: T, b: T): int => cmp(key(a), key(b)));
}

/** `items.sortByKey(key)` through `sortSliceBy`. */
export function sortSliceByKey3<K>(items: Lasting<usize[]>, key: (a: usize) => K, cmp: (self: K, other: K) => int): void {
  sortSliceBy3(items, (a, b) => cmp(key(a), key(b)));
}

/** `items.sort_unstable_by_key(key)` through `sortSliceUnstableBy`. */
export function sortSliceUnstableByKey<T, K>(items: Lasting<T[]>, key: (a: T) => K, cmp: (self: K, other: K) => int): void {
  sortSliceUnstableBy<T>(items, (a, b) => cmp(key(a), key(b)));
}

/** `items.sort_unstable_by_key(key)` through `sortSliceUnstableBy`. */
export function sortSliceUnstableByKey_OxlintOrderRuleU32Fn(items: Lasting<Rule[]>, key: (a: Pinned<Rule>) => u32): void {
  sortSliceUnstableBy_OxlintOrderRuleFn(items, (a, b) => u32Cmp(key(a), key(b)));
}

/** `items.sort_unstable_by_key(key)` through `sortSliceUnstableBy`. */
export function sortSliceUnstableByKey_UsizeOptionUsizeFn(items: Lasting<usize[]>, key: (a: usize) => usize | null): void {
  sortSliceUnstableBy3(items, (a, b) => optionUsizeCmp(key(a), key(b)));
}

/** `items.sort_by_cached_key(key)`: stable, and `key` is called once for each element. */
export function sortSliceByCachedKey<T, K>(items: Lasting<T[]>, key: (a: T) => K, cmp: (self: K, other: K) => int): void {
  if (items.length < 2) return;
  const keys = pinned(new Vec<K>());
  keys.reserve(items.length);
  for (const item of items) keys.push(key(item));
  const order = pinned(sorted(items.length, new FnAsCompare((a, b) => cmp(keys.room[a], keys.room[b]))));
  applyPermutationInPlace<T>(items, order.all());
}

/** Stable partition: elements for which `pred` is true move to the front, relative order preserved. */
export function stablePartition(items: Lasting<Pinned<UpdateRequest>[]>, pred: (a: Pinned<UpdateRequest>) => boolean): usize {
  let front: usize = 0;
  const end = items.length;
  for (let i = 0; i < end; i++) {
    if (pred(items[i])) {
      const to = i + 1;
      rotate(items, front, to, to - front - 1);
      front++;
    }
  }
  return front;
}
