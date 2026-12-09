import * as P from "./primitives.ts";
import type { At, Block } from "./primitives.ts";
import { forgetSpan, placeCount } from "./heap-places.ts";
import { wordsOnStack, atFork } from "./heap-roots.ts";
import { mislead, misleads } from "./heap-sabotage.ts";
import { addSpan, bitOf, blockOf, blocksOf, cellAt, countMarks, endLine, headOf, Is, isMarked, marks, OTHER, roomOf } from "./heap-spans.ts";
import { DENSE, Region, say, sayNumber, spanCount, SMALL, spanFor, spans, SPARSE, startOf, takeBack, tidy, traits, wordsOf } from "./heap-spans.ts";
import { clearWork, pending, pop, push } from "./heap-work.ts";
import { about, places } from "./heap-tables.ts";
import type { Place } from "./heap-tables.ts";

// What is marked moves together, in the order in which it is found. It comes between two full collections.

const REACHED = 1;
const isLeaving = P.$reserve<u8>(34340864);
/** The marked cells of these spans have numbers. The other table of marks has the first one for each word. Of the other spans it has what has been found. */
const movedTo = P.$reserve<At>(1 << 27);
/** By place, of those that have been hashed and of the others. Until a cell has moved, `movedTo` has the next one. */
const found = P.$reserve<{ first: At; last: At; left: int }>(8388609 * 2);
/** By page: the first trial of an image that has touched it. By place, trial and whether they have been hashed: the cells that lie there. */
const firstUse = P.$reserve<u8>(1 << 28);
const used = P.$reserve<{ first: At; last: At; left: int }>(65536 * 32);
let hasUses = false;
/** Of a span that has to stay, only what has been used leaves. */
const PARTLY = 2;
let isOrdering = false;
let isNoting = false;
/** All that is short goes to short blocks. */
let isTight = false;
/** By place: where the next cell may go and up to where, and the spans that stay and have gaps. */
const moves = P.$reserve<{ from: At; to: At; gaps: Block }>(8388609);
const nextGap = P.$reserve<Block>(34340864);

function numberOf(cell: At): int {
  const word = Math.trunc(cell / 1024);
  return int(marks[OTHER + word] & 0x7ffffffn) + P.$popcount(marks[word] & (bitOf(cell) - 1n));
}

export function $wasUsed(page: u32, trial: u8): void {
  "use noinline";
  firstUse[page & 0xfffffff] = trial & 15;
  hasUses = true;
}

function useOf(cell: At): Int<0, 15> {
  const units = P.$unitsAt(blockOf(cell));
  let first = 16;
  if (!hasUses || units > 2048 || about[headOf(cell)].place > 65535) return 0;
  for (let page = Math.trunc(cell / 4096); page * 4096 < cell + units * 16; page++) first = Math.min(first, firstUse[page & 0xfffffff] || 16);
  return first & 15;
}

/** A key may lie within a cell. */
function isHashed(cell: At, units: int): boolean {
  return isNoted(cell, units, false);
}

function isNoted(cell: At, units: int, asPointedAt: boolean): boolean {
  const end = Math.min(cell + units * 16, 1099511627775);
  let before = bitOf(cell) - 1n;
  for (let w = Math.trunc(cell / 1024); w * 1024 < end; w++, before = 0n) {
    const upTo = (w + 1) * 1024 > end ? bitOf(end) - 1n : 0xffffffffffffffffn;
    if (((asPointedAt ? P.$stays(w) : P.$hashed(w)) & upTo & (before ^ 0xffffffffffffffffn)) !== 0n) return true;
  }
  return false;
}

function mayLeave(head: Block): boolean {
  const units = P.$unitsAt(head);
  if ((traits[head] & (Is.Mine | Is.Received)) !== Is.Mine) return false;
  if (countMarks(head, units) === 0) return true;
  if (units >= 1 << 20) return false;
  const end = Math.min(startOf(head) + roomOf(head, units) * 16, 1099511627775);
  for (let at = startOf(head); at + units * 16 <= end; at += units * 16) if (isMarked(Math.min(at, end)) && isNoted(Math.min(at, end), units, true)) return false;
  return P.$isPreserved() || !isHashed(startOf(head), roomOf(head, units));
}

function pin(at: At): void {
  const cell = cellAt(at);
  if (cell !== 0 && countMarks(headOf(cell), P.$unitsAt(headOf(cell))) !== 0) isLeaving[headOf(cell)] = 0;
}

function stay(head: Block): void {
  if (isLeaving[head] !== 0) isLeaving[head] = hasUses && P.$unitsAt(head) <= 2048 ? PARTLY : 0;
}

function bringBack(head: Block): void {
  const end = startOf(head) + P.$unitsAt(head) * 16;
  P.$run(startOf(head), end, end, true);
  P.$reset(P.$dirAt(head));
  takeBack(head);
}

/** Each gap costs whoever starts from the image two calls of the system. */
function pinBetween(first: Block, region: Int<0, 2>, least: int): void {
  const end = blockOf(int((P.$usedIn(region) - 1n) & 0xffffffffffn));
  let since = first;
  for (let b = first; b <= end; ) {
    const head = Math.min(b, 34340863);
    b += isLeaving[head] !== 0 || traits[head] !== 0 ? blocksOf(head, P.$unitsAt(head)) : 1;
    if (isLeaving[head] !== 0 || traits[head] === 0) continue;
    for (let each = since; each < head && startOf(head) - startOf(since) < least; each++) {
      if (isLeaving[each] !== 0 && (traits[each] & Is.GivenBack) !== 0) bringBack(each);
      stay(each);
    }
    since = Math.min(b, 34340863);
  }
}

/** What shares pages leaves together, or not at all. The largest page that there may be has `count` blocks. */
function pinNeighbours(first: Block, region: Int<0, 2>, count: int): void {
  const end = blockOf(int((P.$usedIn(region) - 1n) & 0xffffffffffn)) + 1;
  for (let b = first; b < end; ) {
    const since = b;
    let leaves = b % count === 0;
    do {
      const head = Math.min(b, 34340863);
      leaves &&= isLeaving[head] === 1;
      b += isLeaving[head] !== 0 || traits[head] !== 0 ? blocksOf(head, P.$unitsAt(head)) : 1;
    } while (b < end && b % count !== 0);
    for (let each = since; each < b && !(leaves && b % count === 0); each++) {
      const head = Math.min(each, 34340863);
      if (isLeaving[head] !== 0 && (traits[head] & Is.GivenBack) !== 0) bringBack(head);
      stay(head);
    }
  }
}

function sortOut(onStack: int): void {
  for (let i = 0; i < spanCount; i++) isLeaving[spans[i]] = mayLeave(spans[i]) ? 1 : 0;
  for (let i = 0; i < onStack; i++) {
    const at = atFork[i];
    pin(at);
    if ((at & 15) === 0 && at > 0) pin(at - 1);
  }
  const least = P.$isPreserved() && !isTight ? 1 << 19 : 0;
  pinBetween(1, 0, least);
  pinBetween(SPARSE, 1, least);
  pinBetween(DENSE, 2, least);
  const page = int((P.$form(0, 11) >> 10n) & 127n) || 1;
  pinNeighbours(1, 0, page);
  if (page > 32) pinNeighbours(SPARSE, 1, page >> 5), pinNeighbours(DENSE, 2, page >> 5);
  let count = 0;
  for (let i = 0; i < spanCount; i++) {
    const head = spans[i];
    const units = P.$unitsAt(head);
    const first = Math.trunc(startOf(head) / 1024);
    for (let w = first; w < first + wordsOf(head, units); w++) {
      marks[OTHER + w] = isLeaving[head] === 0 ? 0n : u64(count);
      if (isLeaving[head] !== 0) count += P.$popcount(marks[w]);
    }
    if (isLeaving[head] !== 0 || units > 2048 || (traits[head] & (Is.Mine | Is.Received | Is.GivenBack)) !== Is.Mine) continue;
    nextGap[head] = moves[about[head].place].gaps;
    moves[about[head].place].gaps = head;
  }
}

/** There is a word with this address. */
export function $moved(at: At): void {
  if (misleads) return mislead(at);
  const cell = cellAt(at);
  if (cell === 0 || !isMarked(cell) || (traits[blockOf(cell)] & Is.Mine) === 0 || at >= cell + P.$unitsAt(blockOf(cell)) * 16) return;
  if (isNoting) return P.$noteHashed(at);
  const word = Math.trunc(cell / 1024);
  if (isLeaving[headOf(cell)] !== 0) {
    const known = movedTo[numberOf(cell)];
    if (!isOrdering && known !== 0) P.$pointTo(cell, known);
    if (!isOrdering || known !== 0) return;
    movedTo[numberOf(cell)] = REACHED;
    push(cell);
  } else if (isOrdering && (marks[OTHER + word] & bitOf(cell)) === 0n) {
    marks[OTHER + word] |= bitOf(cell);
    push(cell);
  }
}

function putRight(cell: At): void {
  if ((traits[blockOf(cell)] & Is.Traced) !== 0) P.$putRight(cell);
}

let unitsFound: int = 0;

function findOrder(onStack: int): void {
  unitsFound = 0;
  isOrdering = true;
  P.$putRight(0);
  for (let i = 0; i < onStack; i++) $moved(atFork[i]);
  while (pending() > 0) {
    const cell = pop();
    const use = isLeaving[headOf(cell)] !== 0 ? useOf(cell) : 0;
    unitsFound += P.$unitsAt(blockOf(cell));
    if (use !== 0) {
      const list = used[((about[headOf(cell)].place & 65535) * 16 + use) * 2 + (isHashed(cell, P.$unitsAt(blockOf(cell))) ? 1 : 0)];
      if (list.last === 0) list.first = cell;
      else movedTo[numberOf(list.last)] = cell;
      list.last = cell;
      list.left += P.$unitsAt(blockOf(cell));
    } else if (isLeaving[headOf(cell)] === PARTLY) {
      movedTo[numberOf(cell)] = cell;
    } else if (isLeaving[headOf(cell)] !== 0) {
      const place = about[headOf(cell)].place;
      const list = found[place * 2 + (isHashed(cell, P.$unitsAt(blockOf(cell))) ? 1 : 0)];
      if (list.last === 0) list.first = cell;
      else movedTo[numberOf(list.last)] = cell;
      list.last = cell;
      list.left += P.$unitsAt(blockOf(cell));
    }
    putRight(cell);
  }
  clearWork();
  isOrdering = false;
}

/** Where there are no large pages to be had, a region less makes fewer parts. */
let goesTo = Region.Dense;

function roomFor(cell: At, place: Place, units: u32, fillsGaps: boolean, left: int): At {
  const m = moves[place];
  for (;;) {
    let at: int = m.from;
    while (at + units * 16 <= m.to && isMarked(Math.min(at, 1099511627775))) at += units * 16;
    if (at + units * 16 <= m.to) return Math.min(at, 1099511627775);
    let head = fillsGaps ? m.gaps : 0;
    if (head !== 0) {
      m.gaps = nextGap[head];
    } else {
      head = spanFor(cell, units, isTight ? 0 : left, goesTo);
      addSpan(head, place, places[place].traits);
    }
    m.from = startOf(head);
    m.to = Math.min(startOf(head) + roomOf(head, units) * 16, 1099511627775);
  }
}

/** The next one in its list */
function move(cell: At, copy: At, place: Place, hashed: boolean): At {
  const after = movedTo[numberOf(cell)];
  P.$copy(cell, copy, hashed);
  marks[Math.trunc(copy / 1024)] |= bitOf(copy);
  movedTo[numberOf(cell)] = copy;
  moves[place].from = copy;
  return after;
}

function copyAllOf(place: Place, hashed: boolean): void {
  const list = found[place * 2 + (hashed ? 1 : 0)];
  for (let cell = list.first; cell > REACHED; ) {
    const units = P.$unitsAt(blockOf(cell));
    cell = move(cell, roomFor(cell, place, units, !hashed, list.left), place, hashed);
    list.left -= units;
  }
  list.first = list.last = 0;
}

function copyUsed(hashed: boolean): void {
  for (let use = 1; use < 16 && hasUses; use++) {
    for (let place = 1; place <= Math.min(placeCount, 65535); place++) {
      const list = used[(place * 16 + use) * 2 + (hashed ? 1 : 0)];
      for (let cell = list.first; cell > REACHED; ) {
        const units = P.$unitsAt(blockOf(cell));
        cell = move(cell, roomFor(cell, place, units, false, list.left), place, hashed);
        list.left -= units;
      }
    }
  }
}

function isLong(place: Place, hashed: boolean): boolean {
  return P.$unitsAt(blockOf(found[place * 2 + (hashed ? 1 : 0)].first)) > 2048;
}

function isHollow(place: Place): boolean {
  const cell = found[place * 2].first;
  const end = cell + P.$unitsAt(blockOf(cell)) * 16;
  let at = Math.max(cell + 8, end - 262144);
  while (at < end && P.$peek(at) === 0n) at += 8;
  return at === end && end - cell >= 4096;
}

/** Those that have been hashed have to lie together. What is much gets large pages of its own, as some kinds are never written to. Zeros tear gaps in the file. */
function copyAll(hashed: boolean): void {
  for (let place = 1; place <= placeCount; place++) if (isLong(place, hashed) ? hashed : found[place * 2 + (hashed ? 1 : 0)].left < 65536 && (hashed || !isHollow(place))) copyAllOf(place, hashed);
  for (let place = 1; place <= placeCount; place++) if (!isLong(place, hashed) && (hashed || !isHollow(place))) copyAllOf(place, hashed);
  for (let place = 1; place <= placeCount; place++) if (!isHollow(place)) copyAllOf(place, hashed);
  for (let place = 1; place <= placeCount; place++) copyAllOf(place, hashed);
}

/** A word that the form does not call an address may be a number, an empty view, or a member of a union that has another one. */
function lookForLeftovers(cell: At, tells: boolean): void {
  "use cold";
  const dir = P.$dirAt(blockOf(cell));
  for (let word = P.$unitsAt(blockOf(cell)) * 2 - 1; word >= 0; word--) {
    const old = cellAt(P.$refAt(cell + word * 8));
    if (old === 0 || isLeaving[headOf(old)] === 0 || !isMarked(old) || movedTo[numberOf(old)] === 0 || movedTo[numberOf(old)] === old) continue;
    const isSure = word < 64 && ((P.$form(dir, 0) >> u64(word & 63)) & 1n) !== 0n;
    if (!isSure && !tells) continue;
    say(isSure ? "trap: not put right: kind.class " : "gc leftover: kind.class ");
    sayNumber((dir >> 7) * 100 + (dir & 127));
    say(" word ");
    sayNumber(word * 100);
    endLine();
    if (isSure) P.$abort();
  }
}

function goThroughAll(checks: boolean, tells: boolean): void {
  for (let i = 0; i < spanCount; i++) {
    const head = spans[i];
    const first = Math.trunc(startOf(head) / 1024);
    if (isLeaving[head] === 1 || (traits[head] & (Is.Mine | Is.GivenBack)) !== Is.Mine || (isNoting && P.$form(P.$dirAt(head), 7) === 0n)) continue;
    for (let w = first; w < first + wordsOf(head, P.$unitsAt(head)); w++) {
      for (let rest = marks[w]; rest !== 0n; rest &= rest - 1n) {
        const cell = Math.min(w * 1024 + P.$ctz64(rest) * 16, 1099511627775);
        if (!checks) putRight(cell);
        else if (P.$unitsAt(head) < 1 << 20) lookForLeftovers(cell, tells);
      }
    }
  }
}

function leave(first: Block, region: Int<0, 2>): void {
  const end = blockOf(int((P.$usedIn(region) - 1n) & 0xffffffffffn));
  let since: Block = 0;
  for (let b = first; b <= end + 1; ) {
    const head = Math.min(b, 34340863);
    if (b <= end && isLeaving[head] === 1) {
      if (since === 0) since = head;
      b += blocksOf(head, P.$unitsAt(head));
      forgetSpan(head);
    } else {
      if (since !== 0) P.$forsake(since, head);
      since = 0;
      b++;
    }
  }
}

export function compact(verifies: boolean, tells: boolean, isForPattern: boolean = false): void {
  isTight = isForPattern;
  isNoting = true;
  goThroughAll(false, false);
  isNoting = false;
  const onStack = wordsOnStack();
  sortOut(onStack);
  findOrder(onStack);
  goesTo = P.$isPreserved() && unitsFound < 1 << 23 && P.$usedIn(Region.Sparse) < 1n << 30n ? Region.Sparse : Region.Dense;
  copyUsed(true);
  copyAll(true);
  copyUsed(false);
  copyAll(false);
  P.$putRight(0);
  goThroughAll(false, false);
  if (verifies || tells) goThroughAll(true, tells);
  leave(1, 0);
  leave(SPARSE, 1);
  leave(DENSE, 2);
  tidy();
  for (let place = 1; place <= placeCount; place++) moves[place].from = moves[place].to = moves[place].gaps = 0;
  P.$blank(isLeaving);
  P.$blank(movedTo);
  P.$blank(found);
  P.$blank(nextGap);
  P.$blank(used);
  P.$blank(firstUse);
  hasUses = false;
}
