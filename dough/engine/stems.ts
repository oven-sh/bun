"use dough";
// Objects that last get more properties by and by. A shape says from which of some shapes it has been found to have grown.
import { weak } from "dough";
import { dropPlaitsFrom, Shape } from "./index.ts";
import type { Key } from "./index.ts";

export class Stem {
  /** What has been found to be added to it */
  readonly added = new Set<Key>();
  /** What plaits count on not being */
  readonly missed = new Set<Key>();

  constructor(readonly bit: i32) {}
}

/** By bit. What has grown from a shape keeps it alive. */
const owners = weak<Shape>(32);

/** Null if there are too many */
export function stemAt(shape: Shape): Stem | null {
  for (let k = 0; k < 32 && shape.stem === null; k++) {
    if (owners[k] != null) continue;
    owners[k] = shape;
    shape.stem = new Stem(1 << k);
  }
  return shape.stem;
}

export function hasGrownFrom(shape: Shape, root: Shape): boolean {
  "use noinline";
  let [at, isAsExpected]: [Shape | null, boolean] = [shape, true];
  while (at !== null && at.count > root.count) at = at.above;
  if (at !== root) return false;
  const stem = root.stem!;
  shape.isGrowing = false;
  for (let i = root.count; i < shape.count; i++) {
    const key = shape.table.keys[i] as Key;
    stem.added.add(key);
    if (stem.missed.delete(key)) isAsExpected = false;
  }
  if (!isAsExpected) dropPlaitsFrom(root);
  shape.stems |= stem.bit;
  return isAsExpected;
}

/** The last shape that leads to both */
export function forkOf(a: Shape, b: Shape): Shape | null {
  let [x, y]: [Shape | null, Shape | null] = [a, b];
  while (x !== null && y !== null && x !== y) {
    if (x.count >= y.count) x = x.above;
    else y = y.above;
  }
  return x === y ? x : null;
}
