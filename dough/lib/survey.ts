import * as P from "./primitives.ts";
import type { At } from "./primitives.ts";
import { fixed } from "./array.ts";
import { $beginToCount, $look, collectYoung, collectGarbage, roundOfCollector } from "./heap.ts";
import { $canSurvey, $clearOtherMarks, $isStackAt, $listCells, $listReferents, $listSpans, $placeReferents, $sizeAt } from "./heap-survey.ts";
import { $cellsIn, $filledAt, $heldByModules, $setWay, $spanCount, Way } from "./heap-survey.ts";
import { copyFixed, inOneGo } from "./memory.ts";

export { Way };

/** All that is alive. An instance that refers to nothing may still be under construction. */
export class Survey {
  constructor(
    /** Undefined for what is no instance of a class */
    readonly values: Fixed<unknown>,
    /** 0 for a `Stack` */
    readonly sizes: Fixed<int>,
    /** `referents` has those of cell `i` from `starts[i]` to `starts[i + 1]`, and after those of the last cell what the variables of modules refer to. */
    readonly starts: Fixed<u32>,
    readonly referents: Fixed<u32>,
  ) {}
}

function referentsOf(cells: Fixed<At>, starts: Fixed<u32>, into: Fixed<u32>): u32 {
  let end: u32 = 0;
  for (let i = 0; i < cells.length; i++) {
    starts[i] = Math.min(end, into.length);
    if (cells[i] !== 0) end = $listReferents(cells[i], into, end);
  }
  starts[cells.length] = Math.min(end, into.length);
  end = $listReferents(0, into, end);
  starts[cells.length + 1] = Math.min(end, into.length);
  return end;
}

function taken(count: u32): Survey {
  const cells = fixed<At>(count, 0);
  const starts = fixed<u32>(count + 2, 0);
  const values = fixed<unknown>(count, undefined);
  const sizes = fixed<int>(count, 0);
  let referents = fixed<u32>(0, 0);
  for (let needed: u32 = Math.min(count * 3, 0xfffffff); needed > referents.length; ) {
    referents = fixed<u32>(needed, 0);
    $listCells(cells);
    needed = referentsOf(cells, starts, referents);
  }
  for (let i = 0; i < referents.length; i++) if (referents[i] >= count) referents[i] = 0;
  for (let i = 0; i < count; i++) {
    values[i] = P.$valueAt(cells[i]);
    if (!$isStackAt(cells[i])) sizes[i] = $sizeAt(cells[i]);
  }
  return new Survey(values, sizes, starts, referents);
}

/** `first` is for what must not see the tables of the survey. They do not get old if `use` makes little. */
export function survey<R>(first: () => void, use: (all: Survey) => R): R {
  const nowhere = fixed<At>(0, 0);
  $beginToCount();
  collectGarbage();
  first();
  $look();
  if (!$canSurvey()) collectGarbage();
  const count = $listCells(nowhere);
  return inOneGo<R>(Math.min(count * 100 + (1 << 20), 0xfffffff), () => use(taken(count)));
}

/** 0 if it is not in the heap */
function whereIs(value: unknown): At {
  for (let at: int = P.$addressHash(value) * 16; at < 1099511627712; at += 68719476736) if (P.$valueAt(at) === value) return at;
  return 0;
}

let clearIn: int = -1;

function clearOtherMarks(): void {
  if (clearIn !== roundOfCollector()) $clearOtherMarks();
  clearIn = roundOfCollector();
}

/** Null if there is more than `most`, or if a collection has come between */
function takenFrom(start: unknown, most: u32, leadsOn: (value: unknown, depth: int) => boolean): Survey | null {
  const cells = fixed<At>(most, 0), depths = fixed<u8>(most, 0), numbers = fixed<u32>(2 * most, 0), found = fixed<At>(16 * most, 0);
  const all = new Survey(fixed<unknown>(most, undefined), fixed<int>(most, 0), fixed<u32>(most + 2, 0), fixed<u32>(4 * most, 0));
  const since = roundOfCollector();
  clearOtherMarks();
  cells[0] = whereIs(start);
  let count = 1, end: u32 = 0;
  for (let i = 0; i < count && cells[0] !== 0; i++) {
    const value = (all.values[i] = P.$valueAt(cells[i]));
    all.sizes[i] = $isStackAt(cells[i]) ? 0 : $sizeAt(cells[i]);
    all.starts[i] = end;
    const goesOn = i === 0 || leadsOn(value, depths[i]);
    if (roundOfCollector() !== since) return null;
    const more = goesOn ? $placeReferents(cells[i], found) : 0;
    if (more > found.length || end + more > all.referents.length) return null;
    for (let k = 0; k < more; k++) {
      let at = Math.imul(Math.trunc(found[k] / 16) | 0, 0x9e3779b1) & (numbers.length - 1);
      while (numbers[at] !== 0 && cells[numbers[at]] !== found[k]) at = (at + 1) & (numbers.length - 1);
      if (numbers[at] === 0 && found[k] !== cells[0]) {
        if (count === most) return null;
        cells[count] = found[k];
        depths[count] = Math.min(depths[i] + 1, 255);
        numbers[at] = count++ >>> 0;
      }
      all.referents[end++] = numbers[at];
    }
  }
  for (let i = count; i < all.starts.length; i++) all.starts[i] = end;
  return cells[0] === 0 ? null : all;
}

/** `start` comes first, and then what can be got to from it by way of what `leadsOn` accepts. Null if that is a lot. */
export function surveyFrom(start: unknown, leadsOn: (value: unknown, depth: int) => boolean): Survey | null {
  $look();
  if (!$canSurvey()) collectGarbage();
  const upTo = (most: u32): Survey | null => inOneGo<Survey | null>(most * 256, () => takenFrom(start, most, leadsOn));
  return upTo(128) ?? upTo(2048) ?? upTo(32768);
}

function isPart(at: At): boolean {
  return P.$valueAt(at) === undefined && !$isStackAt(at);
}

/** With what it refers to that is no instance of a class, and what the small ones of those refer to. 0 if it is not in the heap. */
export function sizeWithParts(value: unknown): int {
  $look();
  if (!$canSurvey()) collectGarbage();
  const near = fixed<At>(80, 0), far = fixed<At>(8, 0);
  const at = whereIs(value);
  if (at === 0) return 0;
  clearOtherMarks();
  let size = $sizeAt(at);
  for (let i = Math.min($placeReferents(at, near), near.length) - 1; i >= 0; i--) {
    if (!isPart(near[i])) continue;
    size += $sizeAt(near[i]);
    const more = $sizeAt(near[i]) > 32 ? 0 : Math.min($placeReferents(near[i], far), far.length);
    for (let k = 0; k < more; k++) if (isPart(far[k])) size += $sizeAt(far[k]);
  }
  return size;
}

/** They are of one kind. `first` is undefined if that is no class. */
type Many = (first: unknown, count: int, size: int) => Way;
/** It comes once more if the variables of modules lead to it. `filled` shows whether it is under construction: see `bitFor`. */
type One = (value: unknown, filled: u8, isHeld: boolean) => void;

const FEW = 4;

function tellOf(cells: Fixed<At>, count: u32, values: Fixed<unknown>, filled: Fixed<u8>, one: One, areHeld: boolean): void {
  for (let i = 0; i < count && i < cells.length && i < values.length; i++) {
    values[i] = P.$valueAt(cells[i]);
    filled[i] = $filledAt(cells[i]);
  }
  for (let i = 0; i < count && i < values.length; i++) {
    const value = values[i];
    values[i] = undefined;
    one(value, filled[i], areHeld);
  }
}

function counted(many: Many, one: One): boolean {
  const since = roundOfCollector();
  const cells = fixed<At>(16384, 0), values = fixed<unknown>(16384, undefined), filled = fixed<u8>(16384, 0);
  for (let span = 0; span < $spanCount(); span++) {
    const count = $cellsIn(span, cells, FEW);
    if (count === 0) continue;
    let first: unknown = undefined;
    for (let i = 0; i < count && i < FEW && first === undefined; i++) first = P.$valueAt(cells[i]);
    const way = many(first, count, $isStackAt(cells[0]) ? 0 : $sizeAt(cells[0]));
    $setWay(cells[0], way);
    if (way >= Way.Matters) tellOf(cells, $cellsIn(span, cells, 16384), values, filled, one, false);
  }
  const held = $heldByModules(cells);
  if (held <= cells.length) return tellOf(cells, held, values, filled, one, true), roundOfCollector() === since;
  const more = fixed<At>(held, 0), theirValues = fixed<unknown>(held, undefined), theirs = fixed<u8>(held, 0);
  tellOf(more, $heldByModules(more), theirValues, theirs, one, true);
  return roundOfCollector() === since;
}

/** How much is alive of what. `first` is as for `survey`. False if a collection has come between. */
export function census(isThorough: boolean, first: () => void, many: Many, one: One): boolean {
  if ($beginToCount() || isThorough) collectGarbage();
  else collectYoung();
  first();
  $look();
  if (!$canSurvey()) collectGarbage();
  return inOneGo<boolean>(1 << 24, () => counted(many, one) && $canSurvey(), true);
}

/** The bit in `filled` for the field by which `holder` refers to `held` */
export function bitFor(holder: unknown, held: unknown): u8 {
  const at = whereIs(holder);
  for (let w = 0; at !== 0 && w < 8 && w * 8 < $sizeAt(at); w++) {
    const to = P.$refAt(at + w * 8);
    if (to !== 0 && Math.trunc(to / 16) % 4294967296 === P.$addressHash(held)) return (1 << w) & 255;
  }
  return 0;
}

/**
 * For each span of the process: where it is, the size of its cells, how many the last collection has left, how many fit, and
 * whether it is of this thread (1), is of another one or waits for one, and counts as full (0), or has been given back (-1).
 */
export function listSpans(): Fixed<int> {
  const all = fixed<int>($listSpans(fixed<int>(0, 0)) + 320, 0);
  const end = $listSpans(all);
  const exact = fixed<int>(Math.min(end, all.length), 0);
  copyFixed(exact, 0, all, 0, exact.length);
  return exact;
}

/** Where each cell is that the last collection has left, and its size */
export function listCells(): Fixed<int> {
  const cells = fixed<At>($listCells(fixed<At>(0, 0)), 0);
  const all = fixed<int>(Math.min(cells.length, 0x3fffffff) * 2, 0);
  $listCells(cells);
  for (let i = 0; i < cells.length && 2 * i + 1 < all.length; i++) (all[2 * i] = cells[i]), (all[2 * i + 1] = $sizeAt(cells[i]));
  return all;
}
