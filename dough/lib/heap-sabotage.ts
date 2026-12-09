import * as P from "./primitives.ts";
import type { At, Block, Dir } from "./primitives.ts";
import { blockOf, bringTables, cellAt, giveBack, headOf, Is, marks, OTHER, releaseAll, roomOf, setting, spanCount, spans, SPARSE, startOf, traits, whose, wordsOf } from "./heap-spans.ts";

// Being wrong on purpose, once in `sabotage` times.

export let sabotage = setting("DOUGH_GC_SABOTAGE=");
let seed = Math.max(setting("DOUGH_GC_SEED="), 0);
/** 0 or 2: forgets marks. 1: hands out what the program is working with. 2 or 3: calls the mechanism at random. */
let way = seed & 3;
export let isLooking = false;
let wanted: Dir = 0;
let victim: At = 0;
let candidates = 0;

function random(below: int): int {
  seed = (seed + 0x9e3779b9) % 4294967296;
  const x = Math.imul(seed ^ (seed >>> 16), 0x21f0aaad);
  return (Math.imul(x ^ (x >>> 15), 0x735a2d97) >>> 0) % below;
}

export function chance(times: int): boolean {
  return random(times) === 0;
}

export function dropMarks(): void {
  "use cold";
  if ((way & 1) !== 0) return;
  for (let i = 0; i < spanCount; i++) {
    const head = spans[i];
    const from = Math.trunc(startOf(head) / 1024);
    for (let w = from + wordsOf(head, P.$unitsAt(head)) - 1; w >= from; w--) {
      for (let rest = marks[w]; rest !== 0n; rest &= rest - 1n) if (chance(sabotage)) marks[w] ^= wrapU64(1n << u64(P.$ctz64(rest)));
    }
  }
}

export function forgetsToReset(): boolean {
  return sabotage > 1 && way === 0 && chance(16);
}

function weigh(at: At): void {
  const cell = cellAt(at);
  if (cell !== 0 && P.$dirAt(blockOf(cell)) === wanted && chance(++candidates)) victim = cell;
}

export function consider(at: At): void {
  "use cold";
  weigh(at);
  for (let e = at; e < at + 64; e += 8) weigh(P.$refAt(e));
}

export function meddles(dir: Dir, units: u32): boolean {
  "use cold";
  if (!chance(sabotage) || spanCount === 0) return false;
  if (way >= 2) callAtRandom();
  if (way !== 1) return false;
  wanted = dir;
  candidates = 0;
  isLooking = true;
  P.$scanStack();
  isLooking = false;
  if (candidates > 0) P.$run(victim, victim + units * 16, victim + units * 16, chance(2));
  return candidates > 0;
}

/** Without its turn */
export function meddlesAlone(dir: Dir, units: u32): boolean {
  "use cold";
  if (way === 1 || chance(256)) return meddles(dir, units);
  if (way < 2 || !chance(sabotage) || spanCount === 0) return false;
  const head = spans[random(spanCount)], size = P.$unitsAt(head), other = Math.min(dir + random(8), 8388607);
  if (size === 0) return false;
  const from = startOf(head) + random(Math.trunc(roomOf(head, size) / size)) * size * 16;
  const what = random(9);
  if (what === 8) P.$grant(1 + random(5));
  if (what === 0 && !P.$isAway(head) && P.$form(P.$dirAt(head), 8) === 0n) P.$run(from, from + size * 16, from + size * 16, chance(2));
  if (what === 1) P.$setCard(from, random(9));
  if (what === 2) whose[head] = random(8) | (random(4) << 16);
  if (what === 3) P.$useUp(P.$dirAt(head));
  if (what === 4) P.$dropRuns(), P.$fill(head);
  if (what === 5) P.$restAt(random(4096));
  if (what === 6) marks[(chance(2) ? OTHER : 0) + (Math.trunc(from / 1024) & 0x3fffffff)] ^= wrapU64(1n << u64(random(64)));
  if (what === 7 && (chance(64) || (other > dir && other <= (dir | 127) && P.$noteOf(other) !== 0 && P.$rest(other, false) > units * 4))) P.$borrowCell(dir, other);
  return false;
}

/** The program is in the middle of a store. */
export function interrupt(): void {
  "use cold";
  if (way >= 2 && spanCount > 0 && chance(sabotage * 8)) callAtRandom();
}

/** Calls that the mechanism accepts, and now and then one that it should not. */
function callAtRandom(): void {
  const block = spans[random(spanCount)] + random(2);
  const units = P.$unitsAt(block);
  if (units === 0) return;
  const head = block - P.$backAt(block);
  const cells = Math.trunc(roomOf(head, units) / units);
  const from = startOf(head) + random(cells) * units * 16;
  const anywhere = startOf(block) + random(32768);
  if (P.$mayMove() && chance(2)) return moveAtRandom(from, startOf(head) + random(cells) * units * 16, anywhere);
  switch (random(12)) {
    case 0:
      return P.$run(from, from + units * 16, startOf(head) + cells * units * 16, chance(2));
    case 1:
      return P.$run(from, startOf(head) + cells * units * 16, startOf(head) + cells * units * 16, chance(2));
    case 2:
      return chance(2) ? P.$reset(random(8388608)) : P.$dropSpares(random(8388608));
    case 3:
      P.$trace(anywhere);
      return;
    case 4:
      if (chance(16)) P.$grant(random(3));
      if (chance(4)) P.$offer(head);
      if (chance(4)) P.$take(P.$dirAt(head));
      return;
    case 5:
    case 6:
      if ((traits[head] & Is.Special) !== 0) P.$erase(from, from, from + random(16));
      return;
    case 7:
      if (head >= SPARSE && (traits[head] & Is.GivenBack) === 0) giveBack(head);
      return releaseAll();
    case 8:
      return P.$clean(Math.trunc(anywhere / 4096));
    case 9:
      marks[(chance(2) ? OTHER : 0) + (Math.trunc(anywhere / 1024) & 0x3fffffff)] ^= wrapU64(1n << u64(random(64)));
      return;
    case 10:
      return P.$setMarking(chance(2));
    default:
      if (chance(4)) bringTables();
      if (chance(16)) P.$release(block, block + random(4));
      if (chance(16)) P.$run(anywhere, anywhere + random(4096) - 64, anywhere + random(8192), chance(2));
      if (chance(16)) P.$erase(anywhere, anywhere - random(64), anywhere + random(64));
  }
}

export let misleads = false;

function moveAtRandom(from: At, to: At, anywhere: At): void {
  const isWild = chance(32);
  if (P.$isAway(blockOf(from)) && !isWild) return;
  switch (random(8)) {
    case 0:
    case 1:
      if (isWild || (traits[headOf(from)] & Is.Instance) === 0 || (P.$peek(from) & 0xffffffffn) !== 0n) P.$copy(from, isWild && chance(2) ? anywhere : to, chance(2));
      return;
    case 2:
      if (isWild) P.$pointTo(from, to);
      if (chance(16)) P.$want(isWild ? anywhere : from);
      return;
    case 3:
      if (chance(4) && (isWild || from >= 1 << 26)) P.$forsake(headOf(from), headOf(from) + (isWild ? random(4) : 1));
      return;
    default:
      misleads = true;
      P.$putRight(isWild ? anywhere : chance(8) ? 0 : from);
      misleads = false;
  }
}

/** To a neighbour, as a rule one that begins alike. */
export function mislead(at: At): void {
  "use cold";
  const cell = cellAt(at);
  if (cell === 0 || (traits[headOf(cell)] & (Is.Mine | Is.GivenBack | Is.Shared)) !== Is.Mine || P.$isAway(headOf(cell))) return;
  const units = P.$unitsAt(headOf(cell));
  const other = startOf(headOf(cell)) + random(Math.trunc(roomOf(headOf(cell), units) / units)) * units * 16;
  if (chance(64)) P.$trace(Math.min(at + random(8) * 8, 1099511627775));
  if (chance(256)) P.$copy(cell, other, false);
  if (chance(64)) P.$pointTo(chance(2) ? cell : other, chance(2) ? other : at);
  else if ((traits[headOf(cell)] & Is.Instance) === 0 || ((P.$peek(cell) ^ P.$peek(other)) & 0xffffffffn) === 0n) P.$pointTo(cell, other);
}

export function nextSeed(): u32 {
  return (seed = (seed + 1) % 4294967296) >>> 0;
}

export function arm(): void {
  sabotage = setting("DOUGH_GC_SABOTAGE=");
  seed = Math.max(setting("DOUGH_GC_SEED="), 0);
  way = seed & 3;
}

/** So that what runs tests in copies of the process is spared. */
export function armsCopy(from: u32): boolean {
  seed = from;
  if (setting("DOUGH_GC_SABOTAGE_COPIES=") < 0) return false;
  sabotage = setting("DOUGH_GC_SABOTAGE_COPIES=");
  way = seed & 3;
  return true;
}
