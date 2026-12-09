"use on demand";
"use among threads";
import { holdsFor } from "../../../rust/core.ts";
import { Vec, pinned, reversePart, vecCopied } from "../../../rust/vec.ts";
import { copyOver, int, subarray, u64 } from "dough";

/**
 * `items.sort(compare)`, where `isBefore(a, b)` is `compare(a, b) < 0`.
 *
 * The algorithm matters for a `compare` that isn't a consistent order. `(a, b) => a > b ? 1 : -1`
 * in the fixes of `sort-imports` and `sort-vars` never returns 0, and `import/order`'s isn't
 * transitive. Where the items end up then depends on the algorithm. This is V8 14's, used by
 * Node.js 25 and 26, and it makes the same comparisons in the same order.
 */
export function arraySortBy<T>(items: Lasting<T[]>, isBefore: (a: T, b: T) => boolean): void {
  const original = pinned(vecCopied(items));
  const end = original.length;
  const indices = pinned(new Vec<u32>());
  indices.reserve(end);
  for (let item = 0; item < end; item++) indices.push(item);
  sortIndices(indices.all(), (a, b) => isBefore(original.room[a], original.room[b]));
  const all = indices.all();
  const count = Math.min(items.length, all.length);
  for (let i = 0; i < count; i++) {
    const sourceIndex = all[i];
    items[i] = original.room[sourceIndex];
  }
}

const MIN_GALLOP_WINS: usize = 7;

/** `ArrayTimSort` */
function sortIndices(work: Lasting<u32[]>, isBefore: (a: u32, b: u32) => boolean): void {
  const length = work.length;
  if (length < 8) {
    binaryInsertionSort(work, 0, isBefore);
    return;
  }
  // `ComputeMinRunLength`
  let minRun: usize = length;
  let carry: usize = 0;
  while (minRun >= 64) {
    carry = int(u64(carry) | u64(minRun & 1));
    minRun = int(u64(minRun) >> 1n);
  }
  minRun += carry;
  const runs = pinned(new Runs(work, /* pending */ new Vec<Run>(), MIN_GALLOP_WINS, isBefore));
  let low: usize = 0;
  while (low < length) {
    let counted: usize = countAndMakeRun(subarray(runs.work, low), runs.isBefore);
    if (counted < minRun) {
      const forced = Math.min(minRun, length - low);
      binaryInsertionSort(subarray(runs.work, low, low + forced), counted, runs.isBefore);
      counted = forced;
    }
    runs.pending.push(new Run(low, counted));
    runs.mergeCollapse(Collapse.WhatIsOutOfBalance);
    low += counted;
  }
  runs.mergeCollapse(Collapse.All);
}

/** `BinaryInsertionSort`. `run[..sorted]` is sorted. */
function binaryInsertionSort(run: Lasting<u32[]>, sorted: usize, isBefore: (a: u32, b: u32) => boolean): void {
  const from = Math.max(sorted, 1);
  const end = run.length;
  for (let next = from; next < end; next++) {
    const pivot = run[next];
    let left: usize = 0;
    let right: usize = next;
    while (left < right) {
      const middle = left + Math.trunc((right - left) / 2);
      if (isBefore(pivot, run[middle])) right = middle;
      else left = middle + 1;
    }
    run.copyWithin(left + 1, left, next);
    run[left] = pivot;
  }
}

/**
 * `CountAndMakeRun`: the number of items at the start of `rest` that ascend, or that descend and
 * get reversed.
 */
function countAndMakeRun(rest: Lasting<u32[]>, isBefore: (a: u32, b: u32) => boolean): usize {
  if (rest.length < 2) return rest.length;
  const isDescending = isBefore(rest[1], rest[0]);
  let length: usize = 2;
  while (length < rest.length && isBefore(rest[length], rest[length - 1]) === isDescending) length++;
  if (isDescending) reversePart(rest, 0, length);
  return length;
}

const enum Side {
  /** `GallopLeft`: before the items equal to the key. */
  Left,
  /** `GallopRight`: after them. */
  Right,
}

/** The index where `key` belongs in the sorted `run`. The search starts at `hint`. */
function sideGallop(self: Side, run: Lasting<u32[]>, key: u32, hint: usize, isBefore: (a: u32, b: u32) => boolean): usize {
  let last: usize = 0;
  let offset: usize = 1;
  let from: usize;
  let to: usize;
  if (self === Side.Left ? isBefore(run[hint], key) : !isBefore(key, run[hint])) {
    const max = run.length - hint;
    while (offset < max) {
      const at = hint + offset;
      if (!(self === Side.Left ? isBefore(run[at], key) : !isBefore(key, run[at]))) break;
      last = offset;
      offset = offset * 2 + 1;
    }
    from = hint + last + 1;
    to = hint + Math.min(offset, max);
  } else {
    const max = hint + 1;
    while (offset < max) {
      const at = hint - offset;
      if (!!(self === Side.Left ? isBefore(run[at], key) : !isBefore(key, run[at]))) break;
      last = offset;
      offset = offset * 2 + 1;
    }
    from = max - Math.min(offset, max);
    to = hint - last;
  }
  let from2: usize = from;
  let to2: usize = to;
  while (from2 < to2) {
    const middle = from2 + Math.trunc((to2 - from2) / 2);
    if (self === Side.Left ? isBefore(run[middle], key) : !isBefore(key, run[middle])) from2 = middle + 1;
    else to2 = middle;
  }
  return to2;
}

const enum Collapse {
  /** `MergeCollapse` */
  WhatIsOutOfBalance,
  /** `MergeForceCollapse` */
  All,
}

class Run implements Value {
  constructor(
    readonly start: usize,
    readonly length: usize,
  ) {}

  withLength(value: usize): Run {
    "use inline";
    return new Run(this.start, value);
  }
}

/** `SortState` */
class Runs implements Value {
  constructor(
    readonly work: Lasting<u32[]>,
    /** The runs waiting to be merged. */
    readonly pending: Inline<Pinned<Vec<Run>>>,
    public minGallop: usize,
    readonly isBefore: (a: u32, b: u32) => boolean,
  ) {}

  mergeCollapse(this: Pinned<Runs>, which: Collapse): void {
    while (this.pending.length > 1) {
      const n = this.pending.length - 2;
      // `RunInvariantEstablished`
      const holds =
        which === Collapse.All ||
        holdsFor(
          n + 1,
          n2 => !(n2 < 2 || this.pending.room[n2 - 2].length > this.pending.room[n2 - 1].length + this.pending.room[n2].length),
        );
      const isForced = holds || !(n < 2 || this.pending.room[n - 2].length > this.pending.room[n - 1].length + this.pending.room[n].length);
      if (!isForced && this.pending.room[n].length > this.pending.room[n + 1].length) break;
      const isFirstShorter = isForced && n > 0 && this.pending.room[n - 1].length < this.pending.room[n + 1].length;
      this.mergeAt(isFirstShorter ? n - 1 : n);
    }
  }

  /** `MergeAt` */
  mergeAt(this: Pinned<Runs>, at: usize): void {
    const first = this.pending.room[at];
    const second = this.pending.remove(at + 1);
    this.pending.room[at] = this.pending.room[at].withLength(this.pending.room[at].length + second.length);
    const firstOfB = this.work[second.start];
    const lastOfA = this.work[second.start - 1];
    const runA = subarray(this.work, first.start, second.start);
    const inPlace = sideGallop(Side.Right, runA, firstOfB, 0, this.isBefore);
    if (inPlace === first.length) return;
    const runB = subarray(this.work, second.start, second.start + second.length);
    const b = sideGallop(Side.Left, runB, lastOfA, second.length - 1, this.isBefore);
    const a = first.length - inPlace;
    if (b === 0) return;
    if (a <= b) {
      this.mergeLow(first.start + inPlace, a, b);
      return;
    }
    this.mergeHigh(first.start + inPlace, a, b);
  }

  /**
   * `MergeLow` merges from the front. `a` and `b` are how many items of each run are left. The
   * runs end at `end`.
   */
  mergeLow(this: Pinned<Runs>, start: usize, a: usize, b: usize): void {
    const work = this.work;
    const isBefore = this.isBefore;
    let minGallop: usize = this.minGallop;
    const end = start + a + b;
    const temp = pinned(vecCopied(subarray(work, start, start + a)));
    const count = temp.length;
    block: {
      work[end - a - b] = work[end - b];
      b--;
      if (b === 0 || a === 1) break block;
      for (;;) {
        let winsA: usize = 0;
        let winsB: usize = 0;
        while (winsA < minGallop && winsB < minGallop) {
          if (isBefore(work[end - b], temp.room[count - a])) {
            work[end - a - b] = work[end - b];
            b -= 1;
            winsA = 0;
            winsB += 1;
            if (b === 0) break block;
          } else {
            work[end - a - b] = temp.room[count - a];
            a -= 1;
            winsA += 1;
            winsB = 0;
            if (a === 1) break block;
          }
        }
        minGallop++;
        for (;;) {
          minGallop = Math.max(minGallop - 1, 1);
          winsA = sideGallop(Side.Right, subarray(temp.room, count - a, temp.length), work[end - b], 0, isBefore);
          copyOver(work, end - a - b, subarray(temp.room, count - a, count - a + winsA));
          a -= winsA;
          if (a <= 1) break block;
          work[end - a - b] = work[end - b];
          b--;
          if (b === 0) break block;
          winsB = sideGallop(Side.Left, subarray(work, end - b, end), temp.room[count - a], 0, isBefore);
          work.copyWithin(end - a - b, end - b, end - b + winsB);
          b -= winsB;
          if (b === 0) break block;
          work[end - a - b] = temp.room[count - a];
          a--;
          if (a === 1) break block;
          if (winsA < MIN_GALLOP_WINS && winsB < MIN_GALLOP_WINS) break;
        }
        minGallop++;
      }
    }
    this.minGallop = minGallop;
    work.copyWithin(end - a - b, end - b, end);
    copyOver(work, end - a, subarray(temp.room, count - a, temp.length));
  }

  /**
   * `MergeHigh` merges from the back. `a` and `b` are how many items of each run are left. The
   * runs start at `start`.
   */
  mergeHigh(this: Pinned<Runs>, start: usize, a: usize, b: usize): void {
    const work = this.work;
    const isBefore = this.isBefore;
    let minGallop: usize = this.minGallop;
    const temp = pinned(vecCopied(subarray(work, start + a, start + a + b)));
    block: {
      work[start + a + b - 1] = work[start + a - 1];
      a--;
      if (a === 0 || b === 1) break block;
      for (;;) {
        let winsA: usize = 0;
        let winsB: usize = 0;
        while (winsA < minGallop && winsB < minGallop) {
          if (isBefore(temp.room[b - 1], work[start + a - 1])) {
            work[start + a + b - 1] = work[start + a - 1];
            a -= 1;
            winsA += 1;
            winsB = 0;
            if (a === 0) break block;
          } else {
            work[start + a + b - 1] = temp.room[b - 1];
            b -= 1;
            winsA = 0;
            winsB += 1;
            if (b === 1) break block;
          }
        }
        minGallop++;
        for (;;) {
          minGallop = Math.max(minGallop - 1, 1);
          const runA = subarray(work, start, start + a);
          winsA = a - sideGallop(Side.Right, runA, temp.room[b - 1], a - 1, isBefore);
          work.copyWithin(start + a - winsA + b, start + a - winsA, start + a);
          a -= winsA;
          if (a === 0) break block;
          work[start + a + b - 1] = temp.room[b - 1];
          b--;
          if (b === 1) break block;
          const lastOfA = work[start + a - 1];
          winsB = b - sideGallop(Side.Left, subarray(temp.room, 0, b), lastOfA, b - 1, isBefore);
          copyOver(work, start + a + b - winsB, subarray(temp.room, b - winsB, b));
          b -= winsB;
          if (b <= 1) break block;
          work[start + a + b - 1] = work[start + a - 1];
          a--;
          if (a === 0) break block;
          if (winsA < MIN_GALLOP_WINS && winsB < MIN_GALLOP_WINS) break;
        }
        minGallop++;
      }
    }
    this.minGallop = minGallop;
    work.copyWithin(start + b, start, start + a);
    copyOver(work, start, subarray(temp.room, 0, b));
  }
}
