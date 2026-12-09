import * as P from "./primitives.ts";
import type { Block } from "./primitives.ts";
import { countMarks, entered, enteredCount, Is, marks, startOf, traits, wordsOf } from "./heap-spans.ts";
import { about } from "./heap-tables.ts";

// What survives a collection of the young is old on trial: the next one may take its marks back. Who does not want that only has to end the trial.

type Where = Int<0, 67108863>;
const HALF = 1 << 25, QUARTER = 1 << 24, ALL = 0xffffffffffffffffn;

/** For each span its first block, then the marks: those that it has had before, if any, and further on those that are new when the collection is over. The halves take turns. */
const noted = P.$reserve<u64>(1 << 26);
let from: Where = 0;
let to: Where = 0;
let next: Where = 0;

/** For going through those that are on trial */
export function firstOnTrial(): Where {
  return from;
}

export function spanAt(at: Where): Block {
  return at < to ? int(noted[at] & 0x1ffffffn) : 0;
}

export function after(at: Where): Where {
  return (at + 1 + int(noted[at] >> 32n)) & 67108863;
}

export function endTrial(): void {
  for (let at = from; at < to; at = after(at)) about[spanAt(at)].isOnTrial = 0;
  to = from;
}

export function blankTrial(): void {
  endTrial();
  P.$blank(noted);
}

export function mayBeTried(head: Block): boolean {
  const isStack = (traits[head] & Is.Special) !== 0 && P.$form(P.$dirAt(head), 5) === 10n;
  if ((traits[head] & Is.Received) !== 0 && P.$form(P.$dirAt(head), 6) !== 0n) return false;
  return (traits[head] & (Is.Mine | Is.GivenBack)) === Is.Mine && about[head].isKept === 0 && !isStack;
}

/** How many it has taken. */
export function takeMarksBack(at: Where): u32 {
  const first = Math.trunc(startOf(spanAt(at)) / 1024);
  let count: u32 = 0;
  for (let w = int((noted[at] >> 32n) & 511n) - 1; w >= 0; w--) {
    const taken = (noted[at + 1 + w] &= marks[first + w]);
    marks[first + w] ^= taken;
    count = (count + P.$popcount(taken)) >>> 0;
  }
  return count;
}

export function countMarkedAgain(at: Where): u32 {
  const first = Math.trunc(startOf(spanAt(at)) / 1024);
  let count: u32 = 0;
  for (let w = int((noted[at] >> 32n) & 511n) - 1; w >= 0; w--) count = (count + P.$popcount(noted[at + 1 + w] & marks[first + w])) >>> 0;
  return count;
}

function otherHalf(): Where {
  return from < HALF ? HALF : 0;
}

/** Before the young are marked. False if there is no room. */
export function noteMarks(): boolean {
  if (enteredCount * 257 >= QUARTER) return false;
  next = otherHalf();
  for (let i = 0; i < enteredCount; i++) {
    const head = entered[i];
    if (!mayBeTried(head)) continue;
    const first = Math.trunc(startOf(head) / 1024);
    const words = countMarks(head, P.$unitsAt(head)) === 0 ? 0 : wordsOf(head, P.$unitsAt(head));
    noted[next] = u64(head) | (u64(words & 511) << 32n);
    for (let w = 0; w < words; w++) noted[next + 1 + w] = marks[first + w];
    next = (next + 1 + words) & 67108863;
  }
  return true;
}

/** After that. The last trial is over. How many units are on trial. */
export function beginTrial(isCounted: boolean): int {
  let all = 0;
  const start = otherHalf();
  let into = from = to = (start + QUARTER) & 67108863;
  for (let at = start; at < next; ) {
    const what = noted[at];
    const head = int(what & 0x1ffffffn);
    const before = at + 1, had = int((what >> 32n) & 511n), units = P.$unitsAt(head);
    at = (before + had) & 67108863;
    if (isCounted && units <= 2048 && about[head].isBare !== 0) continue;
    const words = wordsOf(head, units) & 511;
    const first = Math.trunc(startOf(head) / 1024);
    let count = 0;
    for (let w = 0; w < words; w++) count += P.$popcount((noted[into + 1 + w] = marks[first + w] & (had === 0 ? ALL : noted[before + w] ^ ALL)));
    noted[into] = u64(head) | (u64(words) << 32n);
    if (count === 0) continue;
    if (units <= 2048) all += count * units;
    about[head].isOnTrial = 1;
    into = (into + 1 + words) & 67108863;
  }
  to = into;
  return all;
}
