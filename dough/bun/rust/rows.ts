// Lists that do not change their length: what Rust has as a slice of an arena.
import { fixedOf } from "dough";

export function appended<T>(row: Fixed<T>, x: T): Fixed<T> {
  const all = row.slice();
  all.push(x);
  return fixedOf(all);
}

export function joined<T>(row: Fixed<T>, more: Each<T>): Fixed<T> {
  const all = row.slice();
  for (const x of more) all.push(x);
  return fixedOf(all);
}

export function shortened<T>(row: Fixed<T>, length: usize): Fixed<T> {
  return length === row.length ? row : fixedOf(row, 0, length);
}

export function without<T>(row: Fixed<T>, at: usize): Fixed<T> {
  const all = row.slice();
  all.splice(at, 1);
  return fixedOf(all);
}

export function madeFixed<T>(count: usize, make: (i: usize) => T): Fixed<T> {
  const all: T[] = [];
  for (let i = 0; i < count; i++) all.push(make(i));
  return fixedOf(all);
}

/** Moves all of `from` to the end of `to`. */
export function moveAll<T>(to: T[], from: T[]): void {
  for (const x of from.splice(0)) to.push(x);
}

export function prepend<T>(to: T[], from: T[]): void {
  const rest = to.splice(0);
  moveAll(to, from);
  moveAll(to, rest);
}

export function insertAll<T>(to: T[], at: usize, from: T[]): void {
  const rest = to.splice(at);
  moveAll(to, from);
  moveAll(to, rest);
}

export function retain<T>(items: T[], keeps: (x: T) => boolean): void {
  let end = 0;
  for (let i = 0; i < items.length; i++) if (keeps(items[i])) items[end++] = items[i];
  items.length = end;
}

export function dedup<T>(items: T[], isSame: (x: T, before: T) => boolean): void {
  let end = Math.min(items.length, 1);
  for (let i = 1; i < items.length; i++) if (!isSame(items[i], items[end - 1])) items[end++] = items[i];
  items.length = end;
}

export function swapRemoved<T>(items: T[], at: usize): T {
  const x = items[at];
  items[at] = items[items.length - 1];
  items.pop();
  return x;
}

export function resize<T>(items: T[], length: usize, make: () => T): void {
  while (items.length < length) items.push(make());
  items.length = length;
}

/** Where `order` is 0 in a list along which it grows, or else the complement of where that would be. */
export function placeIn<T, R extends T[]>(items: R, order: (x: T) => int): int {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const o = order(items[middle]);
    if (o === 0) return middle;
    if (o < 0) low = middle + 1;
    else high = middle;
  }
  return -1 - low;
}

export function removed<T>(items: T[], at: usize): T {
  return items.splice(at, 1)[0];
}

export function refill<T>(items: T[], from: T[]): void {
  items.length = 0;
  for (const x of from) items.push(x);
}

export function swapIn<T>(row: Fixed<T>, i: usize, j: usize): void {
  const x = row[i];
  row[i] = row[j];
  row[j] = x;
}

export function copyBack<T>(items: T[], row: Fixed<T>): void {
  for (let i = 0; i < row.length; i++) items[i] = row[i];
}
