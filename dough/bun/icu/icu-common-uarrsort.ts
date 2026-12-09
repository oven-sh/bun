// Made by tools/from-rust/bun.sh.
import { subarray } from "dough";
import { MIN_QSORT } from "./constants-2.ts";
import { SingleUnitImpl } from "./records-9.ts";
import { fnsRotateAt_UsizeAndSingleUnitImpl, fnsSwapSoft_UsizeAndSingleUnitImpl } from "./icu-common-slice-ext.ts";

export function uarrsortInsertionSort_UsizeAndSingleUnitImplFn(
  array: Lasting<[usize, SingleUnitImpl][]>,
  cmp: (a: [usize, SingleUnitImpl], b: [usize, SingleUnitImpl]) => i32,
): void {
  const end = array.length + 1;
  for (let end2 = 2; end2 < end; end2++) {
    let x: Lasting<[usize, SingleUnitImpl][]>;
    if (end2 <= array.length) {
      const value: Lasting<[usize, SingleUnitImpl][]> = subarray(array, 0, end2);
      x = value;
    } else {
      x = [];
    }
    const part: Lasting<[usize, SingleUnitImpl][]> = x;
    const find = (given: [[usize, SingleUnitImpl], Lasting<[usize, SingleUnitImpl][]>]): usize => {
      const item = given[0];
      const sorted: Lasting<[usize, SingleUnitImpl][]> = given[1];
      let count = 0;
      for (const item2 of sorted) {
        if (!(cmp(item, item2) >= 0)) break;
        count++;
      }
      return count;
    };
    const value: usize | null = part.length > 0 ? find([part[part.length - 1], subarray(part, 0, part.length - 1)]) : null;
    const insertionPoint = value !== null ? value : 0;
    let x2: Lasting<[usize, SingleUnitImpl][]>;
    if (insertionPoint <= part.length) {
      const value2: Lasting<[usize, SingleUnitImpl][]> = subarray(part, insertionPoint);
      x2 = value2;
    } else {
      x2 = [];
    }
    fnsRotateAt_UsizeAndSingleUnitImpl(x2, end2 - 1 - insertionPoint);
  }
}

/** Recurses into the smaller part, so the depth is at most `log2(len)`. */
export function quickSort_UsizeAndSingleUnitImplFn(
  array: Lasting<[usize, SingleUnitImpl][]>,
  cmp: (a: [usize, SingleUnitImpl], b: [usize, SingleUnitImpl]) => i32,
): void {
  for (;;) {
    const at = 0 + Math.trunc(array.length / 2);
    if (!(at < array.length && array.length > MIN_QSORT)) break;
    const x: [usize, SingleUnitImpl] = array[at];
    const right = array.length;
    let left: usize = 0 as usize;
    let right2: usize = right as usize;
    while (left < right2) {
      let x2: Lasting<[usize, SingleUnitImpl][]>;
      if (left <= array.length) {
        const value: Lasting<[usize, SingleUnitImpl][]> = subarray(array, left);
        x2 = value;
      } else {
        x2 = [];
      }
      let count = 0;
      for (const item of x2) {
        if (!(cmp(item, x) < 0)) break;
        count++;
      }
      left += count;
      let x3: Lasting<[usize, SingleUnitImpl][]>;
      if (right2 <= array.length) {
        const value: Lasting<[usize, SingleUnitImpl][]> = subarray(array, 0, right2);
        x3 = value;
      } else {
        x3 = [];
      }
      let count2 = 0;
      for (let i = x3.length - 1; i >= 0; i--) {
        const item = x3[i];
        if (!(cmp(x, item) < 0)) break;
        count2++;
      }
      right2 -= count2;
      if (left < right2) {
        right2--;
        fnsSwapSoft_UsizeAndSingleUnitImpl(array, left, right2);
        left++;
      }
    }
    const at6 = left;
    const x2: [Lasting<[usize, SingleUnitImpl][]>, Lasting<[usize, SingleUnitImpl][]>] =
      at6 <= array.length ? [subarray(array, 0, at6), subarray(array, at6)] : [[], []];
    const lower2: Lasting<[usize, SingleUnitImpl][]> = x2[0];
    const upper2: Lasting<[usize, SingleUnitImpl][]> = x2[1];
    let x3: Lasting<[usize, SingleUnitImpl][]>;
    if (right2 <= lower2.length) {
      const value: Lasting<[usize, SingleUnitImpl][]> = subarray(lower2, 0, right2);
      x3 = value;
    } else {
      x3 = [];
    }
    const lower3: Lasting<[usize, SingleUnitImpl][]> = x3;
    let smaller: Lasting<[usize, SingleUnitImpl][]>;
    let larger: Lasting<[usize, SingleUnitImpl][]>;
    if (lower3.length < upper2.length) {
      smaller = lower3;
      larger = upper2;
    } else {
      smaller = upper2;
      larger = lower3;
    }
    quickSort_UsizeAndSingleUnitImplFn(smaller, cmp);
    array = larger;
  }
  uarrsortInsertionSort_UsizeAndSingleUnitImplFn(array, cmp);
}
