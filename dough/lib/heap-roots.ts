import { drain, drained } from "./heap-mark.ts";
import * as P from "./primitives.ts";
import type { At, Block } from "./primitives.ts";
import { $mark, $markInside, finishMarking, forgetStacks, forgetTables, isStack, markStacks, notePart, $seen, trace, tracePart } from "./heap-mark.ts";
import { markBetween, noteStack, offerParts } from "./heap-mark.ts";
import type { Index } from "./heap-mark.ts";
import { consider, interrupt, isLooking, sabotage } from "./heap-sabotage.ts";
import { bitOf, blockOf, blocksOf, cellAt, countMarks, endLine, frozenEnd, Is, isFrozen, isMarked, isReached } from "./heap-spans.ts";
import { marks, mayBeUsed, roomOf, say, sayNumber, setting, side, spanCount, spans, SMALL, SPARSE, startOf, traits, wordsOf } from "./heap-spans.ts";
import { canTrace, headOf, held, heldCount, heldShort, heldShortCount, hasKept, isReadWhole, keptSpans, learnAbout, lookAhead, markFree, putKeptFirst, long, longCount, longestInstance, noteSpanOfStacks, OTHER } from "./heap-spans.ts";
import { foundOnStack, untoldFrom } from "./heap-own.ts";
import { FRAMES, whose } from "./heap-spans.ts";
import { clearWork, me, push } from "./heap-work.ts";
import { about } from "./heap-tables.ts";

// From where the marking starts.

const parts = P.$reserve<At>(1 << 26);
let partsCount: Index = 0;
/** The objects that the native stack has had at all collections since they were made, and frames. Their makers store without saying so. */
const inHand = P.$reserve<At>(1 << 26);
let inHandCount: Index = 0;
/** Like the marks, but for many cells at once. */
const isInHand = P.$reserve<u64>(4096);
/** One more than where it is if it may be such an object. */
const onStack = P.$reserve<At>(1 << 26);
let onStackCount: Index = 0;
/** The units of old cells that the last collection of the young has traced. */
export let again = 0;
let isVerifying = false;

/** Some of the words, and of the cells as negative numbers, that have been found on the stack. A deep one has the same over and over. */
const met = P.$reserve<int>(1024);

function forgetMet(): void {
  for (let i = 0; i < 1024; i++) met[i] = 0;
}

function isMet(word: int): boolean {
  const i = ((word >> 3) ^ (word >> 13)) & 1023;
  if (met[i] === word) return true;
  met[i] = word;
  return false;
}

function keepInHand(at: At): void {
  const cell = cellAt(at);
  if (cell === 0 || isMet(-cell) || !mayBeUsed(cell)) return;
  const isFrame = P.$form(P.$dirAt(blockOf(cell)), 4) !== 0n;
  const isNew = isFrame || !isMarked(cell) || (isInHand[(cell >> 10) & 4095] & bitOf(cell)) !== 0n;
  onStack[onStackCount] = isNew ? Math.min(cell + 1, 1099511627775) : cell;
  onStackCount = (onStackCount + 1) & 0x3ffffff;
}

let isIgnored = false;

export function ignoreStack(yes: boolean): void {
  isIgnored = yes;
}

/** While the marks still tell what is free. */
export function lookAtStack(): void {
  takeInHand();
  onStackCount = 0;
  forgetMet();
  P.$scanStack();
  if (isIgnored) onStackCount = 0;
}

export const EVERY_PART = 0xffffffffffffffffn;
/** The parts of the constants that may lead to what is not kept */
let news: u64 = EVERY_PART;
let unseen: u64 = 0n;

export function noteNews(more: u64): void {
  news |= more;
}

export function putNewsBack(more: u64): void {
  unseen |= more;
}

export function forgetNews(): void {
  news = 0n;
}

function markStackAndGlobals(all: boolean): void {
  for (let i = 0; i < onStackCount; i++) {
    const cell = Math.max(onStack[i] - (onStack[i] & 1), 0);
    $mark(cell);
    if (cell === onStack[i] || (traits[blockOf(cell)] & (Is.Traced | Is.Instance)) !== (Is.Traced | Is.Instance) || isVerifying) continue;
    isInHand[(cell >> 10) & 4095] |= bitOf(cell);
    inHand[inHandCount] = cell;
    inHandCount = (inHandCount + 1) & 0x3ffffff;
  }
  noteNews(unseen);
  const found = P.$scanGlobals(!all ? unseen : hasKept && !isVerifying ? news : EVERY_PART);
  noteNews(found);
  if (isNoting) partsOnTrial |= found | unseen;
  unseen = isVerifying ? unseen | found : 0n;
}

/** It may be the end of the numbers that a loop goes over. The compiler keeps the start of anything else. */
export function $onStack(at: At): void {
  if (isLooking) return consider(at);
  if (me !== 0) return foundOnStack(at);
  if (isCopying) return void (atFork[atForkCount++] = at);
  if (isMet(at)) return;
  keepInHand(at);
  if ((at & 15) !== 0 || at === 0 || (traits[blockOf(at - 1)] & Is.Traced) !== 0) return;
  const before = cellAt(at - 1);
  if ((traits[blockOf(before)] & Is.Traced) === 0) keepInHand(before);
}

// ── what old cells have been given since the last collection ──

let remembered: At = 0;

function rememberWhole(cell: At, units: u32): void {
  push(cell);
  remembered = cell;
  again += units;
}

function rememberCard(card: At): void {
  const units = P.$unitsAt(blockOf(card));
  if (units === 0 || units > 64) return rememberPart(card, false);
  const start = startOf(blockOf(card));
  const before = start + Math.trunc((((card - start) >> 4) & 2047) / units) * units * 16;
  if (before !== remembered && isReached(before)) rememberWhole(before, units);
  let rest = (marks[side + Math.trunc(card / 1024)] >> u64((card >> 4) & 32)) & 0xfffffffen;
  for (; rest !== 0n; rest &= rest - 1n) rememberWhole(card + P.$ctz64(rest) * 16, units);
}

/** The card of an object stands for its fields. That of a witness may have been given back, and what is dead may have marked a cell there since. */
function rememberPart(card: At, isFrozen: boolean): void {
  for (let at = card; at < card + 512; ) {
    const cell = cellAt(at);
    if (cell === 0) return;
    const to = Math.min(cell + P.$unitsAt(blockOf(cell)) * 16, Math.max(card, cell) + 512);
    if (to <= at) return;
    if (isFrozen || (isReached(cell) && canTrace(cell))) partsCount = notePart(parts, partsCount, cell, at, to);
    at = to;
  }
}

/** What may lead to cells that are old on trial: cards with a bit for each, whole cells, and parts of the constants */
const witnesses = P.$reserve<At>(1 << 26);
const MOST_WITNESSES = 67108863;
let witnessCount: Int<0, 67108863> = 0;
const isWitness = P.$reserve<u64>(33554432);
let partsOnTrial: u64 = 0n;
let isNoting = false;

export function noteWitnesses(yes: boolean): void {
  isNoting = yes;
}

export function allAreHeard(): boolean {
  return witnessCount < MOST_WITNESSES;
}

export function dismissWitnesses(): void {
  while (witnessCount > 0) isWitness[Math.trunc(witnesses[--witnessCount] / 32768)] = 0n;
  partsOnTrial = 0n;
}

function remembersAny(card: At): boolean {
  const before = again + partsCount;
  rememberCard(card);
  return again + partsCount !== before || (remembered < card && remembered + 1024 > card);
}

function leadsToYoung(from: At, to: int): boolean {
  for (let e: int = from; e < to; e += 8) {
    const at = P.$refAt(e);
    if (at !== 0 && ((at & 15) !== 0 || !isMarked(at))) return true;
  }
  return false;
}

function hasToTell(card: At): boolean {
  const units = P.$unitsAt(blockOf(card));
  if (units === 0 || units > 64 || (traits[blockOf(card)] & (Is.Special | Is.GivenBack | Is.Mine)) !== Is.Mine) return true;
  const start = startOf(blockOf(card));
  for (let at = start + Math.trunc((((card - start) >> 4) & 2047) / units) * units * 16; at < card + 512; at += units * 16) {
    if (isMarked(at) && leadsToYoung(at, at + units * 16)) return true;
  }
  return false;
}

/** After the marks have been taken back. They are heard again if they are written to. */
export function sendWitnessesHome(): void {
  let kept: Int<0, 67108863> = 0;
  for (let i = 0; i < witnessCount; i++) {
    const card = witnesses[i];
    if ((card & 1) !== 0 || hasToTell(card)) witnesses[kept++] = card;
    else isWitness[Math.trunc(card / 32768)] ^= wrapU64(1n << u64((card >> 9) & 63));
  }
  witnessCount = kept;
}

function hearWitnesses(): void {
  putNewsBack(partsOnTrial);
  for (let i = 0; i < witnessCount; i++) {
    remembered = 0;
    if ((witnesses[i] & 1) === 0) rememberCard(witnesses[i]);
    else if (isReached(witnesses[i] - 1)) rememberWhole(witnesses[i] - 1, P.$unitsAt(blockOf(witnesses[i])));
  }
}

let heeded = 0;
let useless = 0;
/** The ms that have gone by over cards of what is young. A longer round has more of them. */
export let onYoungCards: number = 0;

function heed(card: At, matters: boolean, lasts: boolean): void {
  if (lasts) isNewlySoiled(card);
  if (!matters) return;
  const bit = wrapU64(1n << u64((card >> 9) & 63));
  if ((isWitness[Math.trunc(card / 32768)] & bit) !== 0n) return;
  const isOfUse = remembersAny(card);
  heeded++;
  if (!isOfUse) useless++;
  if (!isOfUse || !isNoting || !allAreHeard()) return;
  isWitness[Math.trunc(card / 32768)] |= bit;
  witnesses[witnessCount++] = card;
}

/** A page has eight cards. */
function cleanPages(from: int, to: int, matters: boolean, lasts: boolean): void {
  for (let page = from; page < to; page++) {
    let cards = P.$cards(page);
    if (cards === 0n) continue;
    if (matters || lasts) for (; cards !== 0n; cards &= cards - 1n) heed(page * 4096 + (P.$ctz64(cards) >> 3) * 512, matters, lasts);
    P.$clean(page);
  }
}

function isDirty(page: int): boolean {
  let all = 0n;
  for (let i = 0; i < 8; i++) all |= P.$cards(page + i);
  return all !== 0n;
}

/** It has two. */
function cleanSmall(block: P.Small, matters: boolean, lasts: boolean): void {
  const cards = P.$cardsOf(block);
  if (cards === 0) return;
  if ((cards & 255) !== 0) heed(block * 1024, matters, lasts);
  if (cards > 255) heed(block * 1024 + 512, matters, lasts);
  P.$cleanSmall(block);
}

function cleanSpan(head: Block, matters: boolean): void {
  if ((traits[head] & (Is.Traced | Is.Mine)) !== (Is.Traced | Is.Mine)) return;
  const units = P.$unitsAt(head);
  if (matters && units > 2048 && isStack(startOf(head))) return;
  const lasts = (about[head].isKept | about[head].wasKept) !== 0 && !isReadWhole(head);
  for (let b = head + blocksOf(head, units) - 1; b >= head; b--) {
    const page = (b - SMALL) * 8;
    if (b < SPARSE) cleanSmall(b, matters, lasts);
    else if (isDirty(page)) cleanPages(page, page + 8, matters, lasts);
  }
}

function cleanAll(matters: boolean): void {
  remembered = 0;
  for (let i = 0; i < heldShortCount; i++) {
    const head = heldShort[i];
    if (head < SPARSE ? P.$cardsOf(head) !== 0 : isDirty((head - SMALL) * 8)) cleanSpan(head, matters);
  }
  for (let i = 0; i < heldCount; i++) cleanSpan(held[i], matters);
  for (let i = 0; i < longCount; i++) cleanSpan(long[i], matters);
}

function markParts(): void {
  for (let i = 0; i < partsCount; i += 3) again += (parts[i + 2] - parts[i + 1]) >> 4;
  partsCount = offerParts(parts, partsCount);
  for (let i = 0; i < partsCount; i += 3) {
    if ((traits[blockOf(parts[i])] & Is.Special) === 0) markBetween(parts[i + 1], parts[i + 2]);
    else if (!isStack(parts[i])) tracePart(parts[i], parts[i + 1], parts[i + 2]);
  }
  partsCount = 0;
}

// ── what the program does while other threads mark ──

const enum Card {
  Written = 1,
  /** And the next time is of interest too, if an address of what is not marked is lost. */
  Watched = 2,
}

function keepWords(from: At, to: int): void {
  for (let e: int = from; e < to; e += 8) {
    const at = P.$refAt(e);
    if (at !== 0) $seen(at);
  }
}

/** Or a weak table, which keeps nothing. */
function beforeLarge(key: At, at: At, size: int): u8 {
  "use noinline";
  const cell = cellAt(at);
  const card = key - (key & 511);
  const isInside = cell <= card && card + 512 <= cell + P.$unitsAt(blockOf(cell)) * 16;
  if (isMarked(cell) && (traits[blockOf(cell)] & Is.Special) === 0) keepWords(isInside ? card : at, isInside ? card + 512 : at + size);
  return isInside ? Card.Written : Card.Watched;
}

/** These bytes are about to be written. What has been in the other cells of the card of `key` is not kept, as they may be dead. */
export function $before(key: At, at: At, size: Int<0, 1023>): u8 {
  if (sabotage > 0) interrupt();
  const units = P.$unitsAt(blockOf(at));
  if (units === 0 || units > 64 || (traits[blockOf(at)] & Is.Special) !== 0) return beforeLarge(key, at, size);
  const here = (at >> 4) & 63;
  if (units - 1 <= here && wrapU64(marks[Math.trunc(at / 1024)] << u64(63 - here)) >> u64(64 - units) === 0n) return Card.Watched;
  keepWords(at, at + size);
  return Card.Watched;
}

/** What is written without a barrier is looked at now. */
export function takeSnapshot(): void {
  startOver();
  for (let i = 0; i < inHandCount; i++) if (canTrace(inHand[i])) trace(inHand[i]);
}

export function traceSpecial(head: Block): void {
  const size = P.$unitsAt(head) * 16;
  const end = startOf(head) + roomOf(head, P.$unitsAt(head)) * 16;
  for (let at = startOf(head); at + size <= end; at += size) if (isReached(at) && mayBeUsed(at)) P.$trace(at);
}

// ── what is kept, and what a copy of the process has inherited ──

/** The cards that have ever been written, and a bit for each. */
const soiled = P.$reserve<At>(1 << 27);
export let soiledCount = 0;
const isSoiled = P.$reserve<u64>(33554432);

function traceFrozen(card: At): void {
  const units = P.$unitsAt(blockOf(card));
  if (units === 0 || units > 64) return rememberPart(card, true);
  const start = startOf(blockOf(card));
  const end = Math.min(card + 512, start + roomOf(blockOf(card), units) * 16 - units * 16 + 1);
  for (let at = start + Math.trunc((((card - start) >> 4) & 2047) / units) * units * 16; at < end; at += units * 16) trace(at);
  again += 32;
}

function isNewlySoiled(card: At): boolean {
  const bit = wrapU64(1n << u64((card >> 9) & 63));
  if ((isSoiled[Math.trunc(card / 32768)] & bit) !== 0n) return false;
  soiled[soiledCount++] = card;
  isSoiled[Math.trunc(card / 32768)] |= bit;
  return true;
}

function soil(card: At, traces: boolean): void {
  if (isNewlySoiled(card)) learnAbout(blockOf(card));
  if (traces) traceFrozen(card);
}

export function keepNothing(verifies: boolean, isForOnce: boolean): void {
  putKeptFirst(false);
  for (let i = 0; i < spanCount; i++) {
    if (verifies && about[spans[i]].isKept !== 0) markFree(spans[i], true);
    about[spans[i]].wasKept = isForOnce ? about[spans[i]].isKept : 0;
    about[spans[i]].isKept = 0;
  }
  while (soiledCount > 0 && !isForOnce) isSoiled[Math.trunc(soiled[--soiledCount] / 32768)] = 0n;
}

/** Beside the program, tables are looked at in the end. */
function rememberKept(): void {
  remembered = 0;
  for (let i = 0; i < soiledCount; i++) {
    const cell = P.$unitsAt(blockOf(soiled[i])) === 0 ? cellAt(soiled[i]) : soiled[i];
    if (about[headOf(cell)].isKept !== 0 && (side === 0 || (traits[headOf(cell)] & Is.Special) === 0)) rememberCard(soiled[i]);
  }
  for (let i = keptSpans; i < spanCount && side === 0; i++) if (isReadWhole(spans[i]) && about[spans[i]].isKept !== 0) traceSpecial(spans[i]);
}

function soilSmall(block: P.Small, traces: boolean): void {
  const cards = P.$cardsOf(block);
  if ((cards & 255) !== 0) soil(block * 1024, traces);
  if (cards > 255) soil(block * 1024 + 512, traces);
  if (cards !== 0) P.$cleanSmall(block);
}

/** The 32 KB with this number. */
function cleanWritten(part: Int<0, 33554431>, traces: boolean): void {
  if (part < SPARSE - SMALL) for (let b = part * 32; b < part * 32 + 32 && isFrozen(b); b++) soilSmall(b, traces);
  else if (isFrozen(part + SMALL)) {
    for (let page = part * 8; page < part * 8 + 8; page++) {
      let cards = P.$cards(page);
      if (cards !== 0n) P.$clean(page);
      for (; cards !== 0n; cards &= cards - 1n) soil(page * 4096 + (P.$ctz64(cards) >> 3) * 512, traces);
    }
  }
}

function cleanFrozen(traces: boolean): void {
  for (let i = Math.trunc((frozenEnd - 1) / 262144); i >= 0 && frozenEnd > 0; i--) {
    if (P.$isWritten(i)) for (let parts = P.$written(i); parts !== 0n; parts &= parts - 1n) cleanWritten(i * 8 + (P.$ctz64(parts) >> 3), traces);
  }
}

/** What the native stack had. Those who make it may go on storing without saying so. */
export const atFork = P.$reserve<At>(1 << 26);
let atForkCount: Index = 0;
let isCopying = false;

export function noteFork(): void {
  isCopying = true;
  P.$scanStack();
  isCopying = false;
}

/** How many of them there are in `atFork`. */
export function wordsOnStack(): int {
  noteFork();
  const count = atForkCount;
  atForkCount = 0;
  return count;
}

export function $inheritStacks(block: u32): void {
  "use noinline";
  const head = Math.min(block, 34340863);
  learnAbout(head);
  if ((traits[head] & Is.Special) === 0) return;
  noteSpanOfStacks(head);
  noteStacksIn(head, false);
}

export function noteStacksIn(head: Block, areMarked: boolean): void {
  const size = P.$unitsAt(head) * 16;
  const end = startOf(head) + roomOf(head, P.$unitsAt(head)) * 16;
  for (let at = startOf(head); at + size <= end; at += size) if ((!areMarked || isMarked(at)) && P.$peek(at) >> 32n !== 0n) noteStack(at);
}

function takeInHand(): void {
  if (atForkCount > 0) forgetMet();
  while (atForkCount > 0) {
    const at = atFork[--atForkCount];
    learnAbout(blockOf(at), Math.max(blockOf(at) - longestInstance, 0));
    const cell = cellAt(at);
    if (cell === 0 || (traits[blockOf(cell)] & Is.Instance) === 0 || isMet(-cell)) continue;
    inHand[inHandCount] = cell;
    inHandCount = (inHandCount + 1) & 0x3ffffff;
  }
}

// ── all of it ──

function rememberInHand(matters: boolean): void {
  if (isVerifying) return;
  for (let i = 0; i < inHandCount; i++) {
    const cell = inHand[i];
    isInHand[(cell >> 10) & 4095] = 0n;
    const units = P.$unitsAt(blockOf(cell));
    const isMine = (traits[blockOf(cell)] & Is.Mine) !== 0;
    for (let card = cell - (cell & 511); (!isMine || (about[headOf(cell)].isKept | about[headOf(cell)].wasKept) !== 0) && card < cell + units * 16; card += 512) {
      if (isMine) isNewlySoiled(card);
      else soil(card, matters);
    }
    if (!isMine || !matters || !isReached(cell)) continue;
    rememberWhole(cell, units);
    if (isNoting && witnessCount < MOST_WITNESSES) witnesses[witnessCount++] = cell + 1;
  }
  inHandCount = 0;
}

/** All that is to be traced if nothing is marked. */
export function startOver(mayWait: boolean = false): void {
  forgetTables();
  if (!isVerifying) cleanAll(false);
  cleanFrozen(false);
  rememberInHand(false);
  markStacks(true);
  markStackAndGlobals(true);
  if (mayWait) drain();
  withoutKept = drained();
  longWithoutKept = mayWait ? longAndMarked() : 0;
  if (frozenEnd > 0) for (let i = 0; i < soiledCount; i++) traceFrozen(soiled[i]);
  else if (!isVerifying) rememberKept();
  markParts();
}

let withoutKept: number = 0;
let longWithoutKept = 0;
/** Only what is kept leads to less than an eighth of the rest, by the number of cells and by the long ones. */
export let littleHangsOnKept = false;
/** The share of that number, and these cells */
export let shareOnKept: number = 1;
export let longOnKept: int = 0;

function longAndMarked(): int {
  let units = 0;
  for (let i = 0; i < longCount; i++) if (about[long[i]].isKept === 0 && isMarked(startOf(long[i]))) units += P.$unitsAt(long[i]);
  return units;
}

export function markAll(): void {
  if (!isVerifying) lookAtStack();
  if (isNoting) {
    cleanAll(true);
    rememberInHand(true);
    clearWork();
    partsCount = 0;
  }
  if (!isVerifying && saved.length > 0 && !hasKept) P.$blank(freed);
  for (let i = isVerifying ? 0 : keptSpans; i < spanCount; i++) {
    lookAhead(spans, i, spanCount);
    const head = spans[i];
    if (about[head].isKept !== 0 && isVerifying) markFree(head, false);
    if (about[head].isKept !== 0) continue;
    const from = Math.trunc(startOf(head) / 1024);
    for (let w = from + wordsOf(head, P.$unitsAt(head)) - 1; w >= from; w--) if (marks[w] !== 0n) marks[w] = 0n;
  }
  const before = drained();
  const measures = hasKept && frozenEnd === 0 && !isVerifying;
  forgetStacks(true);
  startOver(measures);
  finishMarking(!isVerifying);
  if (!measures) return;
  shareOnKept = (drained() - withoutKept) / Math.max(drained() - before, 1);
  longOnKept = (longAndMarked() - longWithoutKept) * 16;
  littleHangsOnKept = shareOnKept * 8 < 1 && longAndMarked() * 7 <= longWithoutKept * 8;
}

/** The look at the stack comes before that. False if it has given up. */
export function markYoung(): boolean {
  again = 0;
  forgetTables();
  hearWitnesses();
  const since = P.$clock(false);
  heeded = useless = 0;
  cleanAll(true);
  onYoungCards = ((P.$clock(false) - since) * useless * 4) / (heeded * 4 + heldShortCount + heldCount + 1);
  cleanFrozen(true);
  rememberInHand(true);
  markParts();
  markStacks(false);
  markStackAndGlobals(false);
  return finishMarking(false);
}

/** After all has been marked as it is. The look at the stack comes before that. */
export function rememberNothing(): void {
  cleanAll(false);
  cleanFrozen(false);
  rememberInHand(false);
  markStacks(false);
  let kept: Index = 0;
  for (let i = 0; i < onStackCount; i++) if (isMarked(onStack[i])) onStack[kept++] = onStack[i];
  onStackCount = kept;
  markStackAndGlobals(false);
  clearWork();
}

export function blankRoots(): void {
  P.$blank(parts);
  P.$blank(witnesses);
  P.$blank(isWitness);
  P.$blank(onStack);
  P.$blank(atFork);
  P.$blank(saved);
  P.$blank(freed);
  P.$blank(met);
  if (inHandCount === 0) P.$blank(inHand);
  for (let i = 0; i < spanCount; i++) {
    const first = OTHER + Math.trunc(startOf(spans[i]) / 1024);
    for (let w = wordsOf(spans[i], P.$unitsAt(spans[i])) - 1; w >= 0; w--) marks[first + w] = 0n;
  }
}

export function forgetRoots(): void {
  forgetStacks(true);
  while (inHandCount > 0) isInHand[(inHand[--inHandCount] >> 10) & 4095] = 0n;
}

// ── checking that a collection of the young has missed nothing ──

const saved = P.$reserve<u64>(setting("DOUGH_GC_VERIFY=") >= 0 ? 1 << 30 : 0);

/** An old buffer that is dead, but for a word on the stack, may still name what its owner has freed. */
const freed = P.$reserve<u64>(1 << 22);

export function excuse(cell: At): void {
  freed[Math.trunc(cell / 1024) & 0x3fffff] |= bitOf(cell);
}

function wasMarked(at: At): boolean {
  return (saved[Math.trunc(at / 1024)] & bitOf(at)) !== 0n;
}

/** Whether `to` had all that `from` has. What is shared may be about to arrive once more. */
function copyMarks(from: P.Table<u64>, at: u32, to: P.Table<u64>, into: u32): boolean {
  let more = 0n;
  for (let i = 0; i < spanCount; i++) {
    const head = spans[i];
    const first = Math.trunc(startOf(head) / 1024);
    for (let w = first + wordsOf(head, P.$unitsAt(head)) - 1; w >= first; w--) {
      if ((traits[head] & Is.Shared) === 0 && about[head].isKept === 0) more |= from[at + w] & (to[into + w] ^ 0xffffffffffffffffn);
      to[into + w] = from[at + w];
    }
  }
  return more === 0n;
}

export function verify(): void {
  "use cold";
  copyMarks(marks, 0, saved, 0);
  isVerifying = true;
  markAll();
  isVerifying = false;
  copyMarks(marks, 0, marks, OTHER);
  copyMarks(saved, 0, marks, 0);
  if (!copyMarks(marks, OTHER, saved, 0)) complain();
}

function sayCell(cell: At): void {
  say(" kind.class ");
  sayNumber((P.$dirAt(blockOf(cell)) >> 7) * 100 + (P.$dirAt(blockOf(cell)) & 127));
}

/** What others can find leads to nothing that a thread takes for its own. */
export function checkTold(): void {
  "use cold";
  lookAtStack();
  copyMarks(marks, 0, saved, 0);
  isVerifying = true;
  markAll();
  isVerifying = false;
  let most = 0;
  for (let i = 0; i < spanCount; i++) most = Math.max(most, whose[spans[i]] & 0xffff);
  for (let i = 0; i < spanCount; i++) {
    const head = spans[i], size = P.$unitsAt(head) * 16, isOlder = (whose[head] & 0xffff) === 0;
    if ((traits[head] & (Is.Traced | Is.GivenBack | Is.Special)) !== Is.Traced || whose[head] >= FRAMES) continue;
    for (let k = roomOf(head, P.$unitsAt(head)) * 16 - size; k >= 0; k -= size) {
      const cell = Math.min(startOf(head) + k, 1099511627775);
      const isFixed = isOlder ? wasMarked(cell) : (marks[OTHER + Math.trunc(cell / 1024)] & bitOf(cell)) !== 0n;
      const missed = isFixed && isMarked(cell) ? untoldFrom(cell, most) : 0;
      if (missed === 0) continue;
      say("trap: untold, of thread ");
      sayNumber(missed * 100);
      say(" from");
      sayCell(cell);
      endLine();
      P.$abort();
    }
  }
  copyMarks(saved, 0, marks, 0);
}

function complain(): void {
  let more = 8;
  let isExcused = false;
  for (let i = 0; i < spanCount; i++) {
    const head = spans[i];
    const to = (traits[head] & Is.Traced) === 0 || countMarks(head, P.$unitsAt(head)) === 0 ? 0 : startOf(head) + roomOf(head, P.$unitsAt(head)) * 16;
    for (let e = startOf(head); e < to && more > 0; e += 8) {
      const missed = cellAt(P.$refAt(e));
      if (missed === 0 || isMarked(missed) || !wasMarked(missed) || !wasMarked(cellAt(e)) || !isMarked(cellAt(e))) continue;
      const wasGivenUp = about[headOf(missed)].hasLeft !== 0 || (freed[Math.trunc(missed / 1024) & 0x3fffff] & bitOf(missed)) !== 0n;
      const isFreed = wasGivenUp && (traits[head] & Is.Instance) === 0;
      isExcused ||= isFreed;
      if (isFreed) continue;
      if (more === 8) say("trap: missed");
      sayCell(missed);
      say(" from");
      sayCell(cellAt(e));
      say(" at ");
      sayNumber((e - cellAt(e)) * 100);
      more--;
    }
  }
  if (more === 8 && isExcused) return;
  if (more === 8) say("trap: missed");
  endLine();
  P.$abort();
}
