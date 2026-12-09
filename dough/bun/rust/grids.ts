// Lists of arrays, of which the numbers are one after the other. For what tools/from-rust/exact makes.
import { copyOver, lastingOf, subarray, swap } from "dough";
import type { Vec } from "./vec.ts";

export function fillRows<T extends Copy>(all: Lasting<T[]>, row: Lasting<T[]>): void {
  if (all.length > 0) copyOver(all, 0, row);
  for (let done = row.length; done < all.length; done *= 2) copyOver(all, done, subarray(all, 0, Math.min(done, all.length - done)));
}

export function repeatedRow<T extends Copy>(row: Lasting<T[]>, count: u32): Lasting<T[]> {
  const all = lastingOf(row.length * count, row[0]);
  fillRows(all, row);
  return all;
}

export function swapRows<T extends Copy>(all: Lasting<T[]>, a: usize, b: usize, size: usize): void {
  for (let i = 0; i < size; i++) swap(all, a + i, b + i);
}

export function resizeRows<T extends Copy>(list: Pinned<Vec<T>>, length: usize, row: Lasting<T[]>): void {
  list.truncate(length);
  list.reserve(length - list.length);
  const room = list.realized(() => row[0]);
  fillRows(subarray(room, list.length, length), row);
  list.length = length;
}
