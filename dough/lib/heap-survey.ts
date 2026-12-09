import * as P from "./primitives.ts";
import type { At, Block } from "./primitives.ts";
import { $mark, isStack, listAll, trace } from "./heap-mark.ts";
import { EVERY_PART, putNewsBack } from "./heap-roots.ts";
import { bitOf, blockOf, canTrace, countMarks, headOf, Is, isBeside, isMarked, markOn, marks, OTHER } from "./heap-spans.ts";
import { ASIDE, blocksOf, COPIES, DENSE, endLine, noteEnds, roomOf, say, spanCount, spans, SPARSE, startOf, traits, wordsOf } from "./heap-spans.ts";
import { clearWork, pending, pop } from "./heap-work.ts";

// What is marked, and what refers to what, for `lib/survey.ts`. The second table of marks is free while nobody marks beside the program.

/** For each word of marks, the number of the first cell in it that is marked */
const firsts = P.$reserve<u32>(1 << 27);
/** By the first block of a span: where its words are in `firsts` */
const rows = P.$reserve<u32>(34340864);

function isCounted(head: int): boolean {
  return (traits[head] & (Is.Mine | Is.GivenBack)) === Is.Mine;
}

export function blankSurvey(): void {
  P.$blank(firsts);
  P.$blank(rows);
}

const ends = P.$reserve<Block>(3);

export function noteEndOfHeap(): void {
  "use noinline";
  noteEnds(ends);
}

/** What the last collection has left beyond that. -1 if one is under way. */
export function heapLeftBeyond(): int {
  "use noinline";
  let units: int = 0;
  for (let i = 0; i < spanCount && !isBeside; i++) {
    const head = spans[i];
    if (isCounted(head) && head >= ends[head < SPARSE ? 0 : head < DENSE ? 1 : 2]) units += countMarks(head, P.$unitsAt(head)) * (P.$unitsAt(head) & 0xfffffff);
  }
  return isBeside ? -1 : units * 16;
}

export function $canSurvey(): boolean {
  "use noinline";
  return !isBeside;
}

function listSpansIn(region: Int<0, 4>, first: Block, into: Fixed<int>, from: u32): u32 {
  const last = blockOf(int((P.$usedIn(region) - 1n) & 0xffffffffffn));
  let end = from;
  for (let b = first; b <= last; ) {
    const head = Math.min(b, 34340863);
    const units = P.$unitsAt(head);
    const begins = units !== 0 && P.$backAt(head) === 0;
    b += begins ? blocksOf(head, units) : 1;
    if (!begins) continue;
    if (end + 4 < into.length) {
      const fit = Math.max(Math.trunc(roomOf(head, units) / units), 1);
      const whose = P.$isAway(head) || (traits[head] & Is.GivenBack) !== 0 ? -1 : isCounted(head) ? 1 : 0;
      into[end] = startOf(head);
      into[end + 1] = units * 16;
      into[end + 2] = whose < 0 ? 0 : whose > 0 ? countMarks(head, units) : fit;
      into[end + 3] = fit;
      into[end + 4] = whose;
    }
    end = (end + 5) >>> 0;
  }
  return end;
}

/** As many as fit. How many numbers there are. */
export function $listSpans(into: Fixed<int>): u32 {
  "use noinline";
  return listSpansIn(2, DENSE, into, listSpansIn(1, SPARSE, into, listSpansIn(3, ASIDE, into, listSpansIn(4, COPIES, into, listSpansIn(0, 0, into, 0)))));
}

export function $clearOtherMarks(): void {
  for (let i = 0; i < spanCount && !isBeside; i++) {
    const from = Math.trunc(startOf(spans[i]) / 1024);
    const words = Math.min(wordsOf(spans[i], P.$unitsAt(spans[i])), 256);
    for (let w = 0; w < words; w++) marks[OTHER + from + w] = 0n;
  }
}

/** As many as fit. How many there are. */
export function $listCells(into: Fixed<At>): u32 {
  let count: u32 = 0;
  let row: u32 = 0;
  for (let i = 0; i < spanCount && !isBeside; i++) {
    const head = spans[i];
    const from = Math.trunc(startOf(head) / 1024);
    const words = Math.min(wordsOf(head, P.$unitsAt(head)), 256);
    for (let w = 0; w < words; w++) marks[OTHER + from + w] = 0n;
    if (!isCounted(head)) continue;
    rows[head] = row;
    if (into.length === 0) count = (count + countMarks(head, P.$unitsAt(head))) >>> 0;
    for (let w = 0; w < words && into.length > 0; w++) {
      firsts[row & 0x7ffffff] = count;
      row = (row + 1) >>> 0;
      for (let rest = marks[from + w]; rest !== 0n; rest &= rest - 1n) {
        if (count < into.length) into[count] = (from + w) * 1024 + P.$ctz64(rest) * 16;
        count = (count + 1) >>> 0;
      }
    }
  }
  return count;
}

function numberOf(at: At): int {
  const head = headOf(at);
  if (!isCounted(head) || !isMarked(at)) return -1;
  const word = Math.trunc(at / 1024);
  return firsts[(rows[head] + word - Math.trunc(startOf(head) / 1024)) & 0x7ffffff] + P.$popcount(marks[word] & (bitOf(at) - 1n));
}

function markInUse(stack: At): void {
  const end = stack + 8 + int(P.$peek(stack) & 0xffffffffn) * 8;
  for (let e = stack + 8; e < end && e < stack + $sizeAt(stack); e += 8) if (P.$refAt(e) !== 0) $mark(P.$refAt(e));
}

function pushReferents(at: At): void {
  markOn(OTHER);
  listAll(true);
  if (at === 0) putNewsBack(P.$scanGlobals(EVERY_PART));
  else if ((traits[blockOf(at)] & Is.Special) === 0) trace(at);
  else if (isStack(at)) markInUse(at);
  listAll(false);
  markOn(0);
}

function checkReferents(at: At): void {
  pushReferents(at);
  while (pending() > 0) {
    const to = pop();
    marks[OTHER + Math.trunc(to / 1024)] = 0n;
    if ((traits[blockOf(to)] & Is.Mine) !== 0) continue;
    say("trap: a copy leads astray");
    endLine();
    P.$abort();
  }
}

/** What is marked leads to nothing of others. */
export function checkCopy(): void {
  "use cold";
  $clearOtherMarks();
  checkReferents(0);
  for (let i = 0; i < spanCount; i++) {
    const first = Math.trunc(startOf(spans[i]) / 1024);
    for (let w = first; w < first + wordsOf(spans[i], P.$unitsAt(spans[i])); w++) {
      for (let rest = marks[w]; rest !== 0n; rest &= rest - 1n) {
        const cell = Math.min(w * 1024 + P.$ctz64(rest) * 16, 1099511627775);
        if (canTrace(cell)) checkReferents(cell);
      }
    }
  }
}

/** The same as below, but where they are. */
export function $placeReferents(at: At, into: Fixed<At>): u32 {
  if (isBeside || (at !== 0 && !canTrace(at))) return 0;
  P.$hold();
  pushReferents(at);
  let end: u32 = 0;
  while (pending() > 0) {
    const to = pop();
    marks[OTHER + Math.trunc(to / 1024)] = 0n;
    if (to === at || !isCounted(headOf(to))) continue;
    if (end < into.length) into[end] = to;
    end = (end + 1) >>> 0;
  }
  clearWork();
  P.$letBe();
  return end;
}

/** The numbers of what the cell refers to, or the variables of modules if `at` is 0. As many as fit, from `from` on. Where they end. */
export function $listReferents(at: At, into: Fixed<u32>, from: u32): u32 {
  if (isBeside || (at !== 0 && !canTrace(at))) return from;
  P.$hold();
  pushReferents(at);
  let end = from;
  while (pending() > 0) {
    const to = pop();
    marks[OTHER + Math.trunc(to / 1024)] = 0n;
    const number = to === at ? -1 : numberOf(to);
    if (number < 0) continue;
    if (end < into.length) into[end] = number >>> 0;
    end = (end + 1) >>> 0;
  }
  clearWork();
  P.$letBe();
  return end;
}

// ── by spans, each of which has one kind ──

export const enum Way {
  LeadsOn,
  Ends,
  /** Each is of interest. */
  Matters,
  /** The same, but not what holds it */
  Counts,
}

/** By the first block of a span */
const ways = P.$reserve<u8>(34340864);

export function $spanCount(): int {
  return spanCount;
}

/** As many of those that are marked as fit. How many there are. */
export function $cellsIn(span: int, into: Fixed<At>, most: u32): u32 {
  if (isBeside || span < 0 || span >= spanCount || !isCounted(spans[span])) return 0;
  const head = spans[span];
  const from = Math.trunc(startOf(head) / 1024);
  const words = Math.min(wordsOf(head, P.$unitsAt(head)), 256);
  let count: u32 = 0;
  for (let w = 0; w < words && count < most; w++) {
    for (let rest = marks[from + w]; rest !== 0n; rest &= rest - 1n) {
      if (count < into.length) into[count] = (from + w) * 1024 + P.$ctz64(rest) * 16;
      count = (count + 1) >>> 0;
    }
  }
  return count < most ? count : countMarks(head, P.$unitsAt(head));
}

export function $setWay(of: At, way: Way): void {
  ways[headOf(of)] = way;
}

/** A bit for each of its first words that is the address of something */
export function $filledAt(at: At): u8 {
  const end = at + Math.min($sizeAt(at), 64);
  let filled: u8 = 0;
  for (let e = at, bit = 1; e < end; e += 8, bit *= 2) if (P.$refAt(e) !== 0) filled |= bit & 255;
  return filled;
}

/** What matters and can be got to from the variables of modules. As many as fit. How many there are. */
export function $heldByModules(into: Fixed<At>): u32 {
  if (isBeside) return 0;
  $clearOtherMarks();
  P.$hold();
  pushReferents(0);
  let end: u32 = 0;
  while (pending() > 0) {
    const to = pop();
    const head = headOf(to);
    if (!isCounted(head) || !isMarked(to)) continue;
    if (ways[head] === Way.LeadsOn && canTrace(to) && (traits[head] & Is.Special) === 0) pushReferents(to);
    if (ways[head] !== Way.Matters) continue;
    if (end < into.length) into[end] = to;
    end = (end + 1) >>> 0;
  }
  clearWork();
  P.$letBe();
  $clearOtherMarks();
  return end;
}

export function $sizeAt(at: At): int {
  const units = P.$unitsAt(blockOf(at));
  return units === 5 << 26 ? 65536 : units * 16;
}

export function $isStackAt(at: At): boolean {
  return isStack(at);
}
