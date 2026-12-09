import * as P from "./primitives.ts";
import type { At, Block } from "./primitives.ts";
import { $mark, markBetween, markWords, trace, traceOwn } from "./heap-mark.ts";
import { bitOf, blockOf, canTrace, cellBy, cuts, forms, headOf, Is, isMarked, markOn, marks, OTHER, roomOf, SMALL, startOf, traits, whose, WORDS } from "./heap-spans.ts";
import { FRAMES, PRIVATE } from "./heap-spans.ts";
import { chance, interrupt, sabotage } from "./heap-sabotage.ts";
import { about } from "./heap-tables.ts";
import type { Place } from "./heap-tables.ts";
import { actFor, clearWork, me, pending, pop, push, told } from "./heap-work.ts";

// What a thread has made and not stored where others can find it, it collects by itself. Each thread has these variables.
// A cell is fixed if it is not in a span of this thread, or has the other mark as well. Unless it is private, it then leads to fixed cells only.

type Index = Int<0, 4194303>;

/** The places in which it has a run, and the spans that it has entered */
export const mine = P.$reserve<Place>(1 << 22);
export let mineCount: Index = 0;
export const ownSpans = P.$reserve<Block>(1 << 22);
export let ownCount: Index = 0;
export let cycle: u32 = 1;
/** In units: since it has last collected, what has survived since it has last looked at all, and what was left then */
export let madeHere: int = 0;
export let aged: int = 0;
export let lasted: int = 0;
/** When it is time to collect between two jobs, and anywhere */
export let ripe: int = 0;
export let overripe: int = 0;
let begunIn: u32 = 0;
let toldBefore: u32 = 0;
/** The cards that have been written since it has last collected, and those of fixed cells since all have stood still */
const listed = P.$reserve<At>(1 << 22);
let listedCount: Index = 0;
const soiled = P.$reserve<At>(1 << 22);
let soiledCount: Index = 0;
const isSoiled = P.$reserve<u64>(33554432);
const inHand = P.$reserve<At>(1 << 22);
let inHandCount: Index = 0;
const onStack = P.$reserve<At>(1 << 22);
let onStackCount: Index = 0;
const met = P.$reserve<int>(256);

export function isNewEpoch(epoch: u32, meeting: u64, least: int, most: int): boolean {
  if (metIn !== meeting) low = UNKNOWN;
  metIn = meeting;
  lookOut();
  if (begunIn === epoch) return false;
  begunIn = epoch;
  while (soiledCount > 0) isSoiled[Math.trunc(soiled[--soiledCount] / 32768)] = 0n;
  listedCount = inHandCount = mineCount = ownCount = aged = lasted = madeHere = 0;
  ripe = Math.max(ripe, least);
  overripe = Math.max(overripe, most);
  cycle = (cycle + 64) >>> 0;
  lookOut();
  return true;
}

/** The less it has found, the longer it waits. */
export function nextCycle(survived: int, traced: int, wasFull: boolean, wasAtRest: boolean, least: int, most: int): void {
  const wasEarly = (traced + ((told - toldBefore) >>> 0)) * 3 > madeHere || survived * 8 > madeHere * 7;
  if (wasAtRest) ripe = wasEarly ? Math.min(ripe * 2, least * 8) : Math.max(ripe - (ripe >> 2), least);
  else overripe = wasEarly ? Math.min(overripe * 2, most * 8) : overripe;
  if (wasAtRest) overripe = Math.max(overripe - (overripe >> 2), most);
  aged = wasFull ? 0 : aged + survived;
  if (wasFull) lasted = survived;
  madeHere = 0;
  toldBefore = told;
  cycle = (cycle + 1) >>> 0;
  inVain = wasAtRest ? 0 : inVain + 1;
  if (inVain > 3) low = UNKNOWN;
  lookOut();
}

export function noteMine(place: Place): void {
  mine[mineCount] = place;
  mineCount = (mineCount + 1) & 0x3fffff;
}

export function forgetMine(i: Index): void {
  mine[i] = mine[--mineCount];
}

export function noteSpan(head: Block): void {
  ownSpans[ownCount] = head;
  ownCount = (ownCount + 1) & 0x3fffff;
}

let unreported: int = 0;

export function takeMade(): u32 {
  const all = Math.max(unreported, 0) >>> 0;
  unreported = 0;
  return all;
}

export function noteMade(units: int): void {
  madeHere += units;
  unreported += units;
  if (madeHere >= ripe) lookOut();
}

function takeInHand(cell: At): void {
  inHand[inHandCount] = cell;
  inHandCount = (inHandCount + 1) & 0x3fffff;
}

export function isOwn(block: Block): boolean {
  return (whose[block] & 0xffff) === me;
}

/** Without the list of long cells, which others change */
function cellHere(at: At): At {
  const cut = cuts[Math.trunc(at / 32768)];
  if (cut !== 0n) return cellBy(cut, u64(at));
  const block = blockOf(at);
  const units = traits[block] === 0 || block >= SMALL ? 0 : P.$unitsAt(block);
  if (units === 0) return 0;
  const head = headOf(at);
  const cell = Math.trunc((((at - startOf(head)) >> 4) & 0xfffff) / units) * units;
  return cell + units <= roomOf(head, units) ? Math.min(startOf(head) + cell * 16, at) : 0;
}

function showCards(cell: At, always: boolean): void {
  const end = cell + P.$unitsAt(blockOf(cell)) * 16;
  for (let card: int = cell - (cell & 511); card < end; card += 512) {
    const at = Math.min(Math.max(card, 0), 1099511627775);
    if (always || P.$cardAt(at) === Card.Written) P.$setCard(at, Card.Clean);
  }
}

function heed(card: At): void {
  P.$setCard(card, Card.Clean);
  for (let at = card; at < card + 512; ) {
    const cell = cellHere(at);
    if (cell === 0) return;
    const size = P.$unitsAt(blockOf(cell)) * 16;
    const to = Math.min(cell + size, Math.max(card, cell) + 512, 1099511627775);
    if (to <= at) return;
    if (isMarked(cell) && size <= 1024) push(cell);
    else if (isMarked(cell)) markBetween(at, to);
    at = to;
  }
}

function hasAny(side: Int<0, 1073741312>, card: At): boolean {
  if (((marks[side + Math.trunc(card / 1024)] >> u64((card >> 4) & 32)) & 0xffffffffn) !== 0n) return true;
  const before = cellHere(card);
  return (marks[side + Math.trunc(before / 1024)] & bitOf(before)) !== 0n;
}

function list(card: At, lasts: boolean): void {
  if (listedCount === 0 || listed[listedCount - 1] !== card) listed[listedCount++] = card;
  if (listedCount === 1 << 20) noteMade(overripe + ripe * 2);
  const bit = wrapU64(1n << u64((card >> 9) & 63));
  // It is read by writing: see `fill`.
  if (!lasts || (P.$fetchAdd(isSoiled, Math.trunc(card / 32768), 0n) & bit) !== 0n) return;
  isSoiled[Math.trunc(card / 32768)] |= bit;
  soiled[soiledCount++] = card;
}

export const enum Stored {
  Unknown,
  WhatWasInTheCell,
  Known,
  NothingNew,
}

const enum Card {
  Written = 1,
  Clean = 2,
  /** There is a fixed cell. */
  Watched = 4,
  /** And it is going to be looked at. */
  Listed = 8,
}

/** What the card of `key` is to say, or 0 if others can find what is stored there. */
export function $about(key: At, what: u8, who: u16): u8 {
  if (sabotage > 0 && chance(64)) interrupt();
  actFor(who);
  const whoseIt = whose[blockOf(key)];
  const cell = (whoseIt & 0xffff) === who ? cellHere(key) : 0;
  const isFixed = cell === 0 || (marks[OTHER + Math.trunc(cell / 1024)] & bitOf(cell)) !== 0n;
  if (isFixed && whoseIt < PRIVATE && what === Stored.Known) {
    markOn(OTHER);
    return 0;
  }
  const card = Math.max(key - (key & 511), 0);
  const isNearFixed = isFixed || hasAny(OTHER, card);
  const isFree = whoseIt >= PRIVATE || !isNearFixed;
  const matters = isFree ? isNearFixed || hasAny(0, card) : isFixed ? what === Stored.Unknown && key !== 0 : what !== Stored.NothingNew && isMarked(cell);
  if (matters) list(card, isFree ? isNearFixed : isFixed);
  if (!isFree && !isFixed && about[headOf(cell)].inVain < 255) about[headOf(cell)].inVain++;
  actFor(0);
  if (isFree) return Card.Written;
  return (whoseIt & 0xffff) === who && (matters || P.$cardAt(card) === Card.Listed) ? Card.Listed : Card.Watched;
}

export function $heard(): void {
  while (pending() > 0) {
    const at = pop();
    const form = forms[Math.trunc(at / 32768)];
    if (form > WORDS && !canTrace(at)) continue;
    if (whose[blockOf(at)] >= PRIVATE) listWhole(at);
    else showCards(at, false);
    if ((whose[blockOf(at)] & FRAMES) !== 0) takeInHand(at);
    if (form <= WORDS) markWords(at, form, false);
    else trace(at);
  }
  clearWork();
  markOn(0);
  actFor(0);
}

function isEmptyView(e: At): boolean {
  const at = P.$refAt(e);
  return at > 0 && (P.$peek(Math.min(e + 8, 1099511627775)) & 0xffffffffffffn) === 0n && cellHere(at) === at && (P.$dirAt(headOf(cellHere(at - 1))) & 127) !== 0;
}

/** The thread that has kept to itself what the cell refers to, or 0 */
export function untoldFrom(cell: At, most: u16): u16 {
  const end = Math.min(cell + P.$unitsAt(blockOf(cell)) * 16 - 8, 1099511627775);
  let who = most;
  for (let e = cell; e < end; e += 8) {
    const at = P.$refAt(e);
    if (!isEmptyView(e) || (marks[OTHER + Math.trunc(at / 1024)] & bitOf(at)) !== 0n) continue;
    marks[OTHER + Math.trunc(at / 1024)] ^= bitOf(at);
    takeInHand(at);
  }
  for (const before = told; who > 0; who--) {
    actFor(who);
    markOn(OTHER);
    push(cell);
    $heard();
    if (told !== before) break;
  }
  for (; inHandCount > 0; inHandCount--) marks[OTHER + Math.trunc(inHand[inHandCount - 1] / 1024)] ^= bitOf(inHand[inHandCount - 1]);
  return who;
}

function keepInHand(at: At): void {
  const cell = cellHere(at);
  if (cell === 0 || !(isOwn(blockOf(cell)) || ((whose[blockOf(cell)] & FRAMES) !== 0 && isMarked(cell)))) return;
  onStack[onStackCount] = cell;
  onStackCount = (onStackCount + 1) & 0x3fffff;
}

export function foundOnStack(at: At): void {
  const i = ((at >> 3) ^ (at >> 11)) & 255;
  if (met[i] === at) return;
  met[i] = at;
  keepInHand(at);
  if ((at & 15) === 0 && at > 0 && (traits[blockOf(at - 1)] & Is.Traced) === 0) keepInHand(at - 1);
}

export function lookAtOwnStack(): void {
  for (let i = 0; i < 256; i++) met[i] = 0;
  onStackCount = 0;
  P.$scanStack();
}

/** They may have been resumed before it has begun. */
export function takeFramesInHand(): void {
  lookAtOwnStack();
  for (let i = 0; i < onStackCount; i++) if ((whose[blockOf(onStack[i])] & FRAMES) !== 0) takeInHand(onStack[i]);
}

/** It is written to without a word. */
function listWhole(cell: At): void {
  const end = cell + P.$unitsAt(blockOf(cell)) * 16;
  const isFixed = !isOwn(blockOf(cell)) || (marks[OTHER + Math.trunc(cell / 1024)] & bitOf(cell)) !== 0n;
  for (let card: int = cell - (cell & 511); card < end; card += 512) list(Math.min(Math.max(card, 0), 1099511627775), isFixed);
}

export function markOwn(all: boolean): void {
  while (inHandCount > 0) listWhole(inHand[--inHandCount]);
  for (let i = 0; i < onStackCount; i++) {
    const cell = onStack[i];
    $mark(cell);
    if ((whose[blockOf(cell)] & FRAMES) === 0) continue;
    listWhole(cell);
    takeInHand(cell);
  }
  while (listedCount > 0) heed(listed[--listedCount]);
  for (let i = 0; i < soiledCount && all; i++) heed(soiled[i]);
  P.$scanGlobals(0n);
  traceOwn();
}

/** For a collection while all stand still */
export function showInHand(): void {
  for (let i = 0; i < inHandCount; i++) showCards(inHand[i], true);
}

// ── when ──

/** How deep the stack has been at least where the thread has met others. There it is taken to be between two jobs. */
const UNKNOWN = 1 << 30;
let low: Int<0, 1073741824> = UNKNOWN;
let metIn = 0n;
let inVain = 0;

function lookOut(): void {
  P.$restAt(madeHere >= ripe ? low + 256 : Math.max(low - 256, 0));
}

export function isTimeToRest(depth: u32): boolean {
  low = Math.min(low, depth);
  lookOut();
  return madeHere >= ripe;
}
