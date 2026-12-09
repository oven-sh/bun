import * as P from "./primitives.ts";
import type { Block, Dir } from "./primitives.ts";
import { enteredCount } from "./heap-spans.ts";
import { entered, nextEpoch } from "./heap-spans.ts";
import { blocksOf, countMarks, DENSE, dropSpan, enterSpan, giveBack, Is, isBeside, isLeftAlone, isLent, isMarked, learnForm, leaveNoTrace, releaseAll } from "./heap-spans.ts";
import { blockOf, holdBack, isEntered, keeps, marks, roomOf, SPARSE, startOf, tidy, traits, wordsInUse } from "./heap-spans.ts";
import { spanCount, spans } from "./heap-spans.ts";
import { about, byDir, places } from "./heap-tables.ts";
import type { Place } from "./heap-tables.ts";
import { accounts, blankAccounts, bolt, getsBolt, unbolt, note, Note, STOCK, stock } from "./heap-accounts.ts";
import type { Holder } from "./heap-accounts.ts";
import { me } from "./heap-work.ts";

// The lists of spans from which the policy of the heap hands out cells.

export let placeCount: Place = 0;

/** By place. */
const marksOfSample = P.$reserve<u64>(8388609 * 32);
export let round = 1;

const reopened = P.$reserve<Block>(34340864);
let reopenedCount: Block = 0;
/** The spans that are empty and that nothing has needed for a while. They are given back when the heap grows. */
const idle = P.$reserve<Block>(34340864);
let idleCount: Block = 0;
let idleFrom: Block = 0;
let idleTo: Block = 0;
let turn: u32 = 1;
/** For every large page: whether a part has been given back, and when too little of it was idle for that. */
const isBroken = P.$reserve<u8>(525312);
const passedIn = P.$reserve<u32>(525312);

export let fullCount: u16 = 0;
/** Some of `spans` have left. */
let hasLost = false;

export function nextRound(): void {
  round++;
}

export function countFull(): void {
  fullCount = (fullCount + 1) & 0xffff;
}

export function lose(head: Block): void {
  dropSpan(head);
  about[head].hasLeft = 1;
  hasLost = true;
}

export function blankPlaces(): void {
  forgetIdle();
  P.$blank(idle);
  nextEpoch();
  P.$blank(entered);
  P.$blank(reopened);
  P.$blank(marksOfSample);
  P.$blank(isBroken);
  P.$blank(passedIn);
  for (let place = 1; place <= placeCount; place++) P.$blankSpares(places[place].dir);
  for (let i = 0; i < spanCount; i++) about[spans[i]].place = about[spans[i]].next = 0;
  P.$blank(places);
  P.$blank(byDir);
  P.$blank(apart);
  blankAccounts();
  placeCount = commonCount = spareCount = apartCount = 0;
  lastSlot = 1023;
  shownSlot[0] = 0;
}

export function forgetSpan(head: Block): void {
  leaveNoTrace(head);
  about[head].next = about[head].lastUse = about[head].isLinked = about[head].isBare = 0;
}

export function strikeOffLost(): void {
  if (hasLost) tidy();
  hasLost = false;
}

export function reopenLater(head: Block): void {
  if (about[head].isLinked === 0) reopened[reopenedCount++] = head;
  about[head].isLinked = 1;
}

export function forgetIdle(): void {
  while (idleCount > 0) about[idle[--idleCount]].isIdle = 0;
  idleFrom = idleTo = reopenedCount = 0;
}

let lastSlot: Int<0, 16777215> = 1023;
let commonCount: Place = 0;
const shownSlot = P.$reserve<u32>(1);

function slotOf(dir: Dir): Int<0, 16777215> {
  let i = (Math.imul(dir, 0x9e3779b1) >>> 8) & lastSlot;
  while (byDir[i] !== 0 && places[byDir[i]].dir !== dir) i = (i + 1) & lastSlot;
  return i;
}

function widen(): void {
  P.$blank(byDir);
  shownSlot[0] = lastSlot = (lastSlot * 4 + 3) & 16777215;
  for (let i = 0; i < lastSlot; i += 1024) byDir[i] = 0;
  for (let place = 1; place <= placeCount; place++) if (places[place].keeper === 0 && places[place].dir !== 0) byDir[slotOf(places[place].dir)] = place;
}

export function placeFor(dir: Dir, units: u32, is: u8, known: Place): Place {
  if (known !== 0 && places[known].dir === dir) return known;
  if (commonCount * 2 > lastSlot) widen();
  const i = slotOf(dir);
  if (byDir[i] !== 0) return byDir[i];
  commonCount++;
  places[++placeCount].dir = dir;
  learnForm(placeCount, dir, units);
  places[placeCount].traits = is;
  return (byDir[i] = placeCount);
}

/** Without a turn: 0 does not say much. */
export function placeAtHand(dir: Dir): Place {
  const last = (shownSlot[0] | 1023) & 16777215;
  for (let i = (Math.imul(dir, 0x9e3779b1) >>> 8) & last, k = 0; k < 8; i = (i + 1) & last, k++) {
    const place = byDir[i];
    if (place === 0 || places[place].dir === dir) return place;
  }
  return 0;
}

const sparePlaces = P.$reserve<Place>(8388609);
let spareCount: Place = 0;

/** Those that are for one meeting */
const apart = P.$reserve<Place>(8388609);
let apartCount: Place = 0;

function newPlace(): Place {
  if (me === 0) return spareCount > 0 ? sparePlaces[--spareCount] : ++placeCount;
  const a = accounts[me & 1023];
  a.inStock = Math.max(a.inStock - 1, 0);
  return stock[(me & 1023) * STOCK + (a.inStock & 63)];
}

export function stockUp(who: Holder): void {
  const a = accounts[who];
  for (let i = a.inStock; i < STOCK; i++) stock[who * STOCK + i] = newPlace();
  a.inStock = STOCK;
}

export function listApart(place: Place): void {
  apart[apartCount++] = place;
}

/** If any thread may have its spans, so may this one at the next meeting. */
export function isApartFor(place: Place, dir: Dir, keeper: u32): boolean {
  const p = places[place];
  if (p.dir !== dir || ((p.keeper ^ keeper) & 0xffff) !== 0) return false;
  if (p.keeper !== keeper && P.$form(dir, 8) === 0n) p.keeper = keeper;
  return p.keeper === keeper;
}

/** For what the threads of this context keep to themselves */
export function placeApart(dir: Dir, units: u32, is: u8, known: Place, keeper: u32): Place {
  if (isApartFor(known, dir, keeper)) return known;
  const place = newPlace();
  places[place].dir = dir;
  learnForm(place, dir, units);
  places[place].traits = is;
  places[place].keeper = keeper;
  if (keeper >= 0xffff0000) return place;
  if (me !== 0) note(Note.Apart, place);
  else listApart(place);
  return place;
}

/** The threads have parted, and nobody is going to allocate here. */
export function isLeft(place: Place): boolean {
  return places[place].keeper !== 0 && places[place].keeper < 0xffff0000 && u64(places[place].keeper >>> 16) !== P.$form(0, 9);
}

/** No span has it any more. */
export function spare(place: Place): void {
  const p = places[place];
  p.keeper = p.named = p.granted = p.lasting = p.sample = p.dir = p.tried = p.trust = 0;
  sparePlaces[spareCount++] = place;
}

let meeting = 0n;

/** Once the threads have parted, only the first can have its spans. */
function outlives(dir: Dir): boolean {
  const keeper = P.$form(dir, 8);
  return keeper !== 0n && ((keeper >> 32n) & 0xffffn) !== 0xffffn;
}

/** Its place has others that have been given back, and the threads are going to leave more. */
export function isOneTooMany(head: Block): boolean {
  const p = places[about[head].place];
  return p.keeper === 0 && p.away !== 0 && about[p.away].next !== 0 && meeting > 8n && P.$isAway(head) && outlives(p.dir);
}

function passOn(head: Block): Place {
  const p = places[about[head].place];
  if (!isLeft(about[head].place)) return about[head].place;
  p.named = Math.max(p.named - 1, 0);
  return (about[head].place = placeFor(p.dir, p.units, p.traits, 0));
}

/** The list that begins with `first`, and then the other one */
function passOnAll(first: Block, rest: Block): Block {
  let at = first;
  for (; at !== 0 && about[at].next !== 0; at = about[at].next) passOn(at);
  if (at === 0) return rest;
  passOn(at);
  about[at].next = rest;
  return first;
}

/** All but the first */
export function shareOut(place: Place): void {
  const p = places[place], rest = about[p.first].next;
  if (p.first === 0 || rest === 0) return;
  const all = placeFor(p.dir, p.units, p.traits, 0);
  about[p.first].next = 0;
  let last = rest;
  for (let at = rest; at !== 0; at = about[at].next) {
    about[(last = at)].place = all;
    p.named = Math.max(p.named - 1, 0);
  }
  about[last].next = places[all].first;
  places[all].first = places[all].cursor = rest;
}

/** After a collection. What the threads have left is for all, or for the system if they cannot have it again. */
export function takeWhatIsLeft(least: int): void {
  if (meeting === P.$form(0, 9)) return;
  meeting = P.$form(0, 9);
  for (let i = 0; i < idleCount; i++) if (isLeft(about[idle[i]].place) && outlives(P.$dirAt(idle[i]))) about[idle[i]].lastUse = (fullCount - 100) & 0xffff;
  for (let i = 0; i < enteredCount; i++) passOn(entered[i]);
  for (let i = apartCount - 1; i >= 0; i--) {
    const place = apart[i], p = places[place];
    if (!isLeft(place)) continue;
    const all = places[placeFor(p.dir, p.units, p.traits, 0)];
    all.first = all.cursor = passOnAll(p.first, all.first);
    all.crowded = passOnAll(p.crowded, all.crowded);
    all.away = passOnAll(p.away, all.away);
    p.first = p.cursor = p.crowded = p.away = 0;
    if (p.named !== 0) continue;
    spare(place);
    apart[i] = apart[--apartCount];
  }
  giveBackUnused(50, least);
}

/** After a full collection no span names them. */
export function spareLeft(): void {
  for (let i = apartCount - 1; i >= 0; i--) {
    const place = apart[i], p = places[place], isForAll = P.$form(p.dir, 8) === 0n;
    if (!isLeft(place) && !(isForAll && (p.keeper & 0xffff) === 1)) continue;
    spare(place);
    apart[i] = apart[--apartCount];
  }
}

export function append(place: Place, head: Block): void {
  const p = places[place];
  about[head].isLinked = 1;
  about[head].next = 0;
  if (p.behind === 0) p.first = head;
  else about[p.behind].next = head;
  p.behind = head;
}

/** The cursor is at the end of the list. */
export function goOnWith(place: Place, head: Block): void {
  const p = places[place];
  const before = p.behind;
  append(place, head);
  p.behind = before;
  p.cursor = head;
}

export function unlink(place: Place, head: Block): void {
  const p = places[place];
  let before: Block = 0;
  for (let at = p.first; at !== head; at = about[at].next) {
    if (at === 0) return;
    before = at;
  }
  if (before === 0) p.first = about[head].next;
  else about[before].next = about[head].next;
  if (p.behind === head) p.behind = before;
  if (p.cursor !== head) return;
  p.cursor = about[head].next;
  p.swept = 0;
}

export function reopen(): void {
  while (reopenedCount > 0) {
    const head = reopened[--reopenedCount];
    about[head].next = places[about[head].place].first;
    places[about[head].place].first = places[about[head].place].cursor = head;
  }
}

export function isDense(head: Block, units: u32, count: u32): boolean {
  return units <= 16 && head >= SPARSE && count * units >= 256;
}

/** Each page of an image costs a copy when it is first written, and what is dead is nobody's business. */
let isForImage = false;

export function setForImage(yes: boolean): void {
  isForImage = yes;
}

/** False if it is good to allocate from. */
export function putsAside(place: Place, head: Block, units: u32, count: u32): boolean {
  const p = places[place];
  const isAway = (traits[head] & Is.GivenBack) !== 0;
  if (!isAway && isLent(head)) {
    about[head].isLinked = 0;
    return true;
  }
  const room = roomOf(head, units);
  if (!isAway && (count === 0 || (!isForImage && (isDense(head, units, count) ? P.$popcount(wordsInUse(head)) <= 28 : count * units * 8 < room * 7)))) return false;
  about[head].isLinked = 0;
  if (!isAway && (units > 2048 || count * units * 8 >= room * 7 || about[head].isOnTrial !== 0)) return true;
  about[head].isLinked = 1;
  about[head].next = isAway ? p.away : p.crowded;
  if (isAway) p.away = head;
  else p.crowded = head;
  return true;
}

export function fallsBack(place: Place, isTight: boolean, takesBack: boolean): boolean {
  const p = places[place];
  const isShort = p.crowded !== 0 && (isTight || p.lasting >= 16);
  const head = isShort ? p.crowded : takesBack ? p.away : 0;
  if (head === 0 || (!isShort && P.$isOut() && (p.traits & Is.Instance) !== 0 && (p.keeper === 0 || P.$form(p.dir, 8) === 0n))) return false;
  if (isShort) p.crowded = about[head].next;
  else p.away = about[head].next;
  goOnWith(place, head);
  return true;
}

export function enter(place: Place, head: Block): void {
  const p = places[place];
  enterSpan(head);
  about[head].lastUse = fullCount;
  if (isBeside || head < SPARSE) return;
  if (p.sampledIn !== (round | 0)) p.sample = head;
  p.sampledIn = round | 0;
}

export function noteIdle(head: Block): void {
  if (about[head].isIdle !== 0 || idleCount >= 33000000 || keeps) return;
  about[head].isIdle = 1;
  idle[idleCount++] = head;
}

/** Each idle span is looked at once between two collections. */
export function nextTurn(): void {
  for (let i = idleFrom; i < idleCount && idleFrom > 0; i++) idle[i - idleFrom] = idle[i];
  idleTo = idleCount = Math.max(idleCount - idleFrom, 0);
  idleFrom = 0;
  turn = (turn + 1) >>> 0;
}

export function isHere(head: Block): boolean {
  return (traits[head] & (Is.Mine | Is.GivenBack | Is.Received)) === Is.Mine;
}

/** The mechanism keeps the others. */
function mayGoUnseen(head: Block): boolean {
  return (traits[head] & Is.Instance) === 0 && P.$form(P.$dirAt(head), 8) === 0n;
}

/** Another thread may be about to give it back. */
export function keepsHere(head: Block): boolean {
  "use noinline";
  if (head < SPARSE || !mayGoUnseen(head)) return true;
  bolt(P.$dirAt(head));
  holdBack(head);
  const is = isHere(head);
  unbolt(P.$dirAt(head));
  return is;
}

function giveBackIfLeft(head: Block): void {
  "use noinline";
  if (!getsBolt(P.$dirAt(head))) return;
  if (isLeftAlone(head)) giveBack(head);
  unbolt(P.$dirAt(head));
}

/** If it has not been needed for more than so many full collections, or else of late. */
function mayGo(head: Block, patience: int): boolean {
  if (about[head].isIdle === 0 || !isHere(head) || (P.$isOut() && P.$threads() > 0 && !mayGoUnseen(head))) return false;
  return (patience < 0 ? isLeftAlone(head) : ((fullCount - about[head].lastUse) & 0xffff) > patience) && countMarks(head, P.$unitsAt(head)) === 0;
}

function aliveAround(from: Block): int {
  let units = 0;
  for (let at = from; at < from + 64; at++) if (traits[at] !== 0 && P.$unitsAt(at) !== 0 && P.$backAt(at) === 0) units += countMarks(at, P.$unitsAt(at)) * P.$unitsAt(at);
  return units;
}

/** What is left of a large page is slower to get at, so it is not broken up for less than `least` blocks, nor for less than is alive there. */
function giveBackAround(head: Block, least: int, patience: int): int {
  const from = Math.max(head - (head & 63), 0);
  let blocks = 0;
  for (let at = from; at < from + 64; at++) if (mayGo(at, patience)) blocks += blocksOf(at, P.$unitsAt(at));
  if (least > 0 && head >= DENSE && isBroken[head >> 6] === 0 && (blocks < least || blocks * 2048 < aliveAround(from))) {
    passedIn[head >> 6] = turn;
    return 0;
  }
  isBroken[head >> 6] = 1;
  for (let at = from; at < from + 64; at++) {
    if (!mayGo(at, patience)) continue;
    if (patience < 0 && P.$threads() > 0) giveBackIfLeft(at);
    else giveBack(at);
  }
  return blocks;
}

export function giveBackUnused(patience: int, least: int): void {
  turn = (turn + 1) >>> 0;
  for (let i = 0; i < idleCount && patience >= 0; i++) if (passedIn[idle[i] >> 6] !== turn && mayGo(idle[i], patience)) giveBackAround(idle[i], least, patience);
  releaseAll();
}

export function makeUpFor(blocks: u32, least: int): boolean {
  let owed: int = blocks;
  while (owed > 0 && idleFrom < idleTo && !isBeside) {
    const head = idle[idleFrom++];
    const isPassed = passedIn[head >> 6] === turn;
    if (!isPassed && mayGo(head, -1)) owed -= giveBackAround(head, least, -1);
    about[head].isIdle = 0;
    if (isHere(head) && (isPassed || !isLeftAlone(head) || countMarks(head, P.$unitsAt(head)) === 0)) noteIdle(head);
  }
  releaseAll();
  return owed <= 0;
}

export function sendBack(head: Block): void {
  const isShared = (traits[head] & Is.Shared) !== 0;
  about[head].isFromHere = 0;
  lose(head);
  if (isShared && !P.$letGo(head)) return;
  P.$offer(head);
  places[about[head].place].returned++;
}

/** Gives back to the system what nobody has taken since the last full collection. */
export function trim(place: Place): void {
  const p = places[place];
  let taken: Block = 0;
  for (; p.returned > 0; p.returned--) {
    const head = P.$take(p.dir);
    if (head === 0) break;
    if (!P.$isAway(head)) P.$release(head, head);
    about[head].next = taken;
    taken = head;
  }
  p.returned = 0;
  for (; taken !== 0; taken = about[taken].next) P.$offer(taken);
}

/** Secrets do not wait for the next use of their cells. The check would follow what is left in a cell that counts as old without having been used. */
export function wipe(head: Block, always: boolean): void {
  if ((traits[head] & (Is.Mine | Is.GivenBack | Is.Shared)) !== Is.Mine || ((traits[head] & Is.Secret) === 0 && !isForImage && !always)) return;
  const start = startOf(head);
  const units = P.$unitsAt(head);
  for (let at = 0, to = 0; at + units <= roomOf(head, units); at = to += units) {
    while (to + units <= roomOf(head, units) && !isMarked(start + to * 16)) to += units;
    if (to > at) P.$run(start + at * 16, start + to * 16, start + to * 16, true);
  }
  P.$reset(P.$dirAt(head));
}

/** What they refer to need not be marked. */
export function clearSpares(): void {
  "use cold";
  for (let place = 1; place <= placeCount; place++) {
    const p = places[place];
    for (let k = 0, at = P.$spare(p.dir, 0); at !== 0; at = P.$spare(p.dir, ++k)) {
      const end = at + P.$unitsAt(blockOf(at)) * 16;
      P.$run(at, end, end, true);
    }
    P.$reset(p.dir);
  }
}

export function learn(place: Place, survivors: int, of: int): void {
  if (of > 0) places[place].lasting = (places[place].lasting + 3 * Math.max(Math.min(Math.trunc((survivors * 128) / of), 128), 0)) >> 2;
}

/** Whether it has one, whose marks are kept at `at` */
export function compareSample(place: Place, isBefore: boolean, at: Place): boolean {
  if (isBefore && !isEntered(places[place].sample)) places[place].sample = 0;
  const head = places[place].sample;
  if (head < SPARSE || head === places[place].cursor || traits[head] === 0) return false;
  const from = Math.trunc(startOf(head) / 1024);
  let survivors = 0;
  let free = Math.trunc(2048 / P.$unitsAt(head));
  for (let w = 0; w < 32; w++) {
    if (isBefore) marksOfSample[at * 32 + w] = marks[from + w];
    survivors += P.$popcount(marks[from + w] & (marksOfSample[at * 32 + w] ^ 0xffffffffffffffffn));
    free -= P.$popcount(marksOfSample[at * 32 + w]);
  }
  if (!isBefore) learn(place, survivors, free);
  return true;
}
