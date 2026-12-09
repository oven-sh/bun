import * as P from "./primitives.ts";
import type { At, Block, Dir } from "./primitives.ts";
import { areDone, beginMarking, beginsWithGuarded, blankLists, eraseWeak, finishMarking, forgetStacks, forgetTables, handOver, hasWork, heldBack, isAwaited, isStack, isToBeTaken } from "./heap-mark.ts";
import { compact } from "./heap-moving.ts";
import { excuse, littleHangsOnKept } from "./heap-roots.ts";
export { $moved, $wasUsed } from "./heap-moving.ts";
import { $takeGone, neverAsk, notes, passNotes, settleAll, standIn, takeOver, takeUpNotes, traceFew } from "./heap-mark.ts";
import { again, blankRoots, forgetRoots, keepNothing, lookAtStack, markAll, markYoung, noteFork, noteStacksIn, onYoungCards, rememberNothing, soiledCount } from "./heap-roots.ts";
import { EVERY_PART, forgetNews, ignoreStack, noteNews, takeSnapshot, traceSpecial, verify } from "./heap-roots.ts";
import { arm, armsCopy, chance, dropMarks, forgetsToReset, meddles, meddlesAlone, nextSeed, sabotage } from "./heap-sabotage.ts";
import { addSpan, bitOf, blockOf, blocksOf, bytesInSpans, countMarks, dropSpan, endLine, fresh, bringTables, freshSpan, noteGranted, packAtFirst, spanAtOnce, hasMuchAway } from "./heap-spans.ts";
import { endTable, isVast, takeForTable, VAST } from "./heap-spans.ts";
import { beginSmall, giveBack, releaseAll, Is, isMarked, long, longCount, lookForSettings, marks, roomOf, say, sayNumber, setting } from "./heap-spans.ts";
import { blankGuesses, entered, enteredCount, isLarge, keptSpans, lookAhead, putKeptFirst } from "./heap-spans.ts";
import { DENSE, enterSpan, fill, hadThreads, isEntered, isFrozen, isLeftAlone, nextEpoch, noteThreads, SPARSE, startOf, takeBack, tidy, traits, wordsInUse } from "./heap-spans.ts";
import { beSparing, onlyReserve, mayEndWithin, isHollow, spanCount, spans, takeOffFresh } from "./heap-spans.ts";
import { frozenEnd, headOf, hold, holdNone, hurry, hurryAtOnce, inherit, isHurried, inherited, isBeside, keepReached, markOn, markWhole, OTHER, setAllAside, setBeside, setLent } from "./heap-spans.ts";
import { append, clearSpares, compareSample, countFull, enter } from "./heap-places.ts";
import { fallsBack, forgetIdle, fullCount, giveBackUnused, goOnWith, isDense } from "./heap-places.ts";
import { isHere, learn, lose, makeUpFor, nextRound, nextTurn, noteIdle, placeCount } from "./heap-places.ts";
import { isLeft, isOneTooMany, placeApart, spareLeft, takeWhatIsLeft } from "./heap-places.ts";
import { placeFor, putsAside, reopen, reopenLater, round, sendBack, setForImage, strikeOffLost, trim } from "./heap-places.ts";
import { blankPlaces, forgetSpan, unlink, wipe } from "./heap-places.ts";
import { blankSurvey, checkCopy } from "./heap-survey.ts";
import { about, busy, places } from "./heap-tables.ts";
import { sendWitnessesHome } from "./heap-roots.ts";
import { after, beginTrial, blankTrial, countMarkedAgain, endTrial, firstOnTrial, mayBeTried, noteMarks, spanAt, takeMarksBack } from "./heap-trial.ts";
import { allAreHeard, dismissWitnesses, longOnKept, noteWitnesses, shareOnKept } from "./heap-roots.ts";
import { $addressesLeft } from "./room.ts";
import type { Place } from "./heap-tables.ts";
import { aged, cycle, forgetMine, isNewEpoch, isTimeToRest, isOwn, lasted as lastedHere, lookAtOwnStack, madeHere, markOwn, mine, mineCount, nextCycle, noteMade } from "./heap-own.ts";
import { noteMine, noteSpan, overripe, takeFramesInHand, takeMade, ownCount, ownSpans, ripe, showInHand } from "./heap-own.ts";
export { $about, $heard } from "./heap-own.ts";
import { checkTold } from "./heap-roots.ts";
import { claim, clean, countOwnMarks, epoch, noteKinds, noteKindsForImage, unmarkOwn, whose } from "./heap-spans.ts";
import { actFor, me, takeTold } from "./heap-work.ts";
import { accounts, bolt, unbolt, HOLDERS, ledger, note, Note, NOTES } from "./heap-accounts.ts";
import type { Holder } from "./heap-accounts.ts";
import { countIn, holdBack, listEntered, takeNews, tellNews } from "./heap-spans.ts";
import { isApartFor, keepsHere, listApart, shareOut, placeAtHand, stockUp } from "./heap-places.ts";
export { $hideAll, $paint, $paintAround, $showing, $shownAll, $unshow, $visit } from "./heap-shown.ts";
export { $assist, $mark, $markInside, $pairs, $seen, $stack, $takeGone, $weak } from "./heap-mark.ts";
export { $before, $inheritStacks, $onStack } from "./heap-roots.ts";
export { $spanOfStacks } from "./heap-spans.ts";

// The policy of the allocator and the collector. It knows the heap by offsets, and nothing that it does can break a type or a bound.

let busyCount: Place = 0;

let stress = setting("DOUGH_GC_STRESS=");
let stats = setting("DOUGH_GC_STATS=") >= 0;
const verifies = setting("DOUGH_GC_VERIFY=") >= 0;
const isPlain = setting("DOUGH_GC_PLAIN=") >= 0;
const LEAST = setting("DOUGH_GC_NURSERY=") > 0 ? setting("DOUGH_GC_NURSERY=") : 4 << 20;
const MOST = LEAST * 8;
const ROOMY = Math.trunc((LEAST * 5) / 2);
/** The young get so many times the room of what survives, and what is idle makes up for what is new. */
let thrift: u8 = Math.max(Math.min(setting("DOUGH_GC_THRIFT="), 64), 0);
let isThrifty = thrift > 0;
let granted: int = 0;
let atFirst: int = isThrifty ? 4 << 20 : LEAST * 4;
const LITTLE = isLarge ? LEAST : Math.trunc(LEAST / 4);

/** What is marked, in bytes. */
let old: int = 0;
let inBuffers: int = 0;
/** Cells of more than 4 GB are there to be addressed, not to be filled. They count for little. */
let vast: int = 0;
/** What `roof` and `oldAfter` have of that */
let overlooked: int = 0;
/** Of that, the memories that are addressed with 32 bits */
let inFarBytes: int = 0;
const FAR = 5 << 26;
/** The long cells that take no time to mark. */
let inert: int = 0;
/** What an image has brought, the part of that in short cells, and at which full collection from now it is looked at again. */
let keptAtFirst: int = 0;
let keptAndShort: int = 0;
let keptInBuffers: int = 0;
let keptFor: u8 = 0;
/** It doubles as long as all that was kept is found alive. */
let inVainRead: Int<1, 8> = 1;
let keptSince: number = 0;
let isKeeping = false;
let keepsAgain = false;
let isForNewImage = false;
/** A program can tell whether what it has made ahead of time is collected. */
let mayBeWatched = true;
/** If not, so many ms for each byte go by until it is looked at again on request. */
let rest: number = 1e-5;
/** A full collection waits until `debt` has been allocated, which is about what the last one has marked. */
let debt: int = isLarge ? MOST : LEAST * 2;
/** It then comes if what is old has grown to `limit`, if as much has been traced again as it would trace itself, or if it is overdue. */
let limit: int = LEAST;
/** Or to this, if it takes a small part of the time since the last one. */
let earliest: int = LEAST;
let roof: int = MOST;
/** What has been given back too early. */
let slack: int = 0;
let madeAtFull: number = 0;
let spared: int = 0;
/** If little was left after the last one, it costs no more than to collect the young. */
let wasLive: int = MOST;
let overdue: int = MOST * -7;
/** By how many times what is live the heap may grow. Full collections are to take a thirtieth of the time. */
let ease: number = 1;
let lastBegun: number = 0;
let busyBefore: number = 0;
let lastOver: number = P.$clock(false);
let notBefore: number = 0;
let lastPause: number = lastOver;
/** Of the last full collection: what was old before and after it, how much of that was live, and the share of what had been added that was. */
let oldBefore: int = 0;
let oldAfter: int = 0;
let liveAfter: int = 0;
let inertAfter: int = 0;
let waitedForAll: number = 0;
/** In all. The more, the more rounds would the same memory have to pay for. */
let diedOld: number = 0;
/** One comes just to see what has become of `looksAt` bytes, if so many times what it takes has gone by. Without helpers it has to be worth it. */
let looksAfter: Int<24, 768> = 24;
let looksAt: int = 0;
let oldAtFirst: int = 0;
/** Among threads: the part that has lasted of what was old already, and what they had in hand at the last full collection */
let stayed: number = -1;
let lateAfter: int = 0;
let lasted: number = 1;
/** What a program makes as it gets going lasts, which says little of what follows. */
let lastedBefore: number = 1;
let hasSettled = false;
/** That share, of the last one that the program has not asked for. */
let inVain: number = 0;
let isAsked = false;
let far: int = 0;
/** The threads that have allocated of late. The young get more room for each, so that they wait for a twelfth of the time. */
let atWork: Int<1, 64> = 1;
let forEach: number = LEAST;
let forThreads: int = 0;
/** The room until the next one, for each byte that it has to trace. The ms for such a byte if the program waits, and for one that takes up room. */
let growth: number = 1;
/** The milliseconds of marking from which help is asked for at once. */
const EARLY = 0.5;
/** The blocks, of the 64 in a large page, for which it is broken up. */
let part: u8 = isThrifty ? 0 : 12;
let paceOfAll: number = 1.5e-7;
/** What is marked beside the program takes longer, so that there would be no way back. */
let paceIfStopped: number = 1.5e-7;
let bestPace: number = Infinity;
let blame: number = 5e-8;
/** The ms that a collection of the young takes in any case, and for a byte that survives. How many have of late, in small cells and in long ones. */
let basic: number = 0.2;
let lastTook: number = 1;
/** Without the time that goes by the number of spans that have been used, which is the same in the end however often one collects */
let markedAt: number = 0;
let fullTook: number = 1;
let pace: number = 2.5e-7;
let kept: int = 0;
let keptLong: int = 0;
/** How much is allocated between two of them. */
/** Below `LEAST` while it costs next to nothing to look, and little is found. */
let floor: int = LITTLE;
let least: int = LITTLE;
let wasBusy = 0;
let most: int = MOST;
/** What has been made between two collections, of late. */
let usual: int = MOST;
let freshBefore: int = 0;
/** Until the policy has another look. */
let allowed: int = isLarge ? LEAST * 4 : LITTLE;
let budget: int = stress > 0 ? stress : allowed;
/** Since the last collection: the bytes handed out, those for long cells, and those of the others that will survive if `lasting` is right. */
let made: int = 0;
let madeEarlier: number = 0;
let madeLong: int = 0;
/** In cells that are filled faster than the processor looks ahead */
let madeBulky: int = 0;
let madeInBuffers: int = 0;
let expected: int = 0;
let oldAndLong: int = 0;
/** What is expected to survive may not. That is tried out, and ever more rarely if it does. */
let misses: Int<0, 6> = 0;
let toSkip: int = 0;
let skipped: int = 0;
let isFull = false;
let before: int = 0;
/** Of the collection that goes on beside the program: what that has allocated since, and what has become old without a look. */
let madeBeside: int = 0;
let floating: int = 0;
let wasHeldBack: int = 0;
let isInPieces = false;
let wasBeside = false;
const SLICE = 524288;
/** For how many ms the program may have to wait. To mark beside it takes more of its time in all. */
const PATIENCE = setting("DOUGH_GC_PAUSE=") >= 0 ? setting("DOUGH_GC_PAUSE=") : 16;
const sampled = P.$reserve<Place>(8388609);
let sampledCount: Place = 0;

/** Cells that threads have told of, units that they have made, and how often they have collected by themselves, since all have stood still */
const tally = P.$reserve<u64>(3);
const TOLD = 0, MADE = 1, TIMES = 2;
let paused: number = 0;
let longest: number = 0;

function report(since: number): void {
  "use cold";
  const time = P.$clock(false) - since;
  paused += time;
  longest = Math.max(longest, time);
  if (isBeside) return;
  say(isFull ? "gc full: " : "gc young: ");
  sayNumber(Math.trunc((old - before) / 10000));
  say(" MB marked, ");
  sayNumber(Math.trunc(old / 10000));
  say(" MB old of ");
  sayNumber(Math.trunc(bytesInSpans() / 10000));
  say(" MB, ");
  sayNumber(Math.trunc(again / 625));
  say(" MB again, ");
  sayNumber(Math.trunc(fresh / 10000));
  say(" MB fresh, ");
  sayNumber(Math.trunc(floating / 10000));
  say(" unseen, ");
  sayNumber(Math.trunc(madeBeside / 10000));
  say(" MB made, at most ");
  sayNumber(Math.trunc(longest * 100));
  say(" of ");
  sayNumber(Math.trunc(paused * 100));
  say(" ms");
  endLine();
  paused = longest = 0;
  if (isFull && setting("DOUGH_GC_STATS=") > 1) census();
}

/** What takes more than a hundredth. */
function census(): void {
  for (let place = 1; place <= placeCount; place++) {
    let units = 0;
    for (let i = 0; i < spanCount; i++) if (about[spans[i]].place === place) units += countMarks(spans[i], P.$unitsAt(spans[i])) * P.$unitsAt(spans[i]);
    if (units * 1600 < old - vast) continue;
    say("  kind.class ");
    sayNumber((places[place].dir >> 7) * 100 + (places[place].dir & 127));
    say(" MB ");
    sayNumber(Math.trunc(units / 625));
    endLine();
  }
}

// ── collecting ──

/** Lists the spans that have room, and gives back those that have not been needed for so many full collections. */
/** What a full collection has found where cells have been handed out since the collection before */
let ofLate: int = 0;
let longOfLate: int = 0;

function relist(patience: int, hadOwn: boolean): void {
  ofLate = longOfLate = 0;
  for (let place = 1; place <= placeCount; place++) {
    const p = places[place];
    p.first = p.behind = p.crowded = p.away = p.neighbours = 0;
    if (isForAWhile(place)) p.named = 0;
    trim(place);
  }
  old = keptAndShort;
  let keptInAll = 0;
  let isAllKept = isKeeping;
  inBuffers = keptInBuffers;
  forgetIdle();
  holdNone();
  for (let i = keptSpans; i < spanCount; i++) {
    lookAhead(spans, i, spanCount);
    if (i + 3 < spanCount) P.$expectIn(places, about[spans[i + 3]].place);
    const head = spans[i];
    const units = P.$unitsAt(head), had = about[head].place;
    if (isLeft(about[head].place) || (isForAWhile(about[head].place) && !staysWithThread(head, units))) about[head].place = placeFor(P.$dirAt(head), units, places[about[head].place].traits, 0);
    if (about[head].isKept !== 0 && units <= 2048) {
      hold(head);
      continue;
    }
    const count = countMarks(head, units);
    about[head].isLinked = 0;
    about[head].isBare = count === 0 ? 1 : 0;
    old += count * units * 16;
    if (units <= 2048 && isEntered(head)) ofLate += count * units * 16;
    if (units > 2048 && isEntered(head)) longOfLate += count * units * 16;
    const isToKeep = count !== 0 && (isKeeping || about[head].wasKept !== 0);
    about[head].wasKept = 0;
    if (isToKeep && units > 2048) about[head].isKept = 1;
    if (isToKeep && !isVast(head)) keptInAll += count * units * 16;
    if (count === 0) endTable(head);
    if ((traits[head] & Is.Instance) === 0 && units !== FAR && about[head].isTable === 0) inBuffers += count * units * 16;
    if ((traits[head] & Is.Received) !== 0) {
      if (count === 0 && !P.$isSewn(head)) sendBack(head);
      else if (about[head].isKept === 0) isAllKept = false;
      continue;
    }
    wipe(head, verifies || P.$isSewn(head));
    if (count !== 0) hold(head);
    if (isToKeep && units <= 2048) {
      about[head].isKept = about[head].isLinked = 1;
      keptAndShort += count * units * 16;
      if ((traits[head] & Is.Instance) === 0) keptInBuffers += count * units * 16;
      continue;
    }
    if (about[head].place === 0 && about[head].isKept === 0) about[head].place = placeFor(P.$dirAt(head), units, traits[head] & ~(Is.GivenBack | Is.Mine) & 255, 0);
    const isSpare = hadOwn && (isThrifty || stress > 0) && head >= SPARSE && isToSpare(head, units, count, had);
    if (isSpare) about[head].lastUse = (fullCount - 100) & 0xffff;
    const isInUse = !isSpare && head < DENSE && units <= 2048 && isEntered(head) && places[about[head].place].behind < SPARSE;
    const isIn = count !== 0 || head < SPARSE || isInUse || (traits[head] & Is.GivenBack) !== 0;
    if (!isIn && (patience < 0 || head < DENSE) && ((fullCount - about[head].lastUse) & 0xffff) > patience) giveBack(head);
    else if (!isIn) noteIdle(head);
    if (isOneTooMany(head)) lose(head);
    else if (!putsAside(about[head].place, head, units, count)) append(about[head].place, head);
  }
  spareLeft();
  giveBackUnused(patience, part);
  countFull();
  if (!isKeeping && !keepsAgain) return;
  inVainRead = keptInAll < keptAtFirst ? 1 : Math.min(inVainRead * 2, 8);
  keptAtFirst = keptInAll;
  keptFor = stress > 0 ? 3 : isAwaited ? inVainRead : 9;
  keptSince = stress > 0 ? Infinity : P.$clock(false);
  if (isAllKept) forgetNews();
  else if (isKeeping) noteNews(EVERY_PART);
  isKeeping = false;
  putKeptFirst(true);
}

function isLittleAtStake(): boolean {
  return littleHangsOnKept || ((oldAfter - keptAtFirst) * shareOnKept + longOnKept) * 2 < keptAtFirst;
}

let isCounted = false;

/** From now on somebody looks at what is alive. Whether a collection is owed to him. */
export function $beginToCount(): boolean {
  "use noinline";
  look();
  const was = isCounted;
  isCounted = true;
  if (!was && stress <= 0) keptSince = -Infinity;
  return !was && keptFor > 0;
}

/** The thread that has had it has not needed that kind of late, or not so much of it. */
function isToSpare(head: Block, units: u32, count: u32, had: Place): boolean {
  const p = places[had];
  if (p.keeper === 0 || P.$threads() === 0) return false;
  if (count === 0 && p.listedIn !== epoch) return true;
  if (isForAWhile(had)) return false;
  if (count === 0 && p.neighbours > p.ownHunger * 2) return true;
  p.neighbours = (p.neighbours + roomOf(head, units) - count * units) | 0;
  return false;
}

/** As much room as it has used of late */
function staysWithThread(head: Block, units: u32): boolean {
  const p = places[about[head].place];
  if ((p.keeper & 0xffff) === 1 || units > 2048 || p.neighbours > p.ownHunger || !isEntered(head) || P.$threads() === 0) return false;
  const free = roomOf(head, units) - countMarks(head, units) * units;
  if (free * 2 < roomOf(head, units)) return false;
  p.neighbours = (p.neighbours + free) | 0;
  p.named = (p.named + 1) >>> 0;
  return true;
}

/** Any thread may have its spans. */
function isForAWhile(place: Place): boolean {
  return places[place].keeper !== 0 && P.$form(places[place].dir, 8) === 0n;
}

/** Before a full collection. What is kept may be dead, and hold on to more. */
function reconsider(must: boolean): void {
  if (keptFor === 0) return;
  if (!must && !isAwaited && stress <= 0 && (oldAfter * 2 < keptAtFirst * 3 || (isLittleAtStake() && !mayBeWatched))) return;
  keptFor--;
  if (!must && keptFor > 0 && old - vast <= keptAtFirst * 5 && P.$clock(false) - keptSince < keptAtFirst * 2.5e-5) return;
  keptFor = keptAndShort = keptInBuffers = 0;
  keepNothing(verifies, (keepsAgain = !isKeeping && !isForNewImage && (stress <= 0 || chance(2))));
}

function unmarkSpares(side: Int<0, 1073741312>): void {
  for (let place = 1; place <= placeCount && keptFor > 0; place++) {
    if ((places[place].dir & 127) === 0) continue;
    for (let k = 0, at = P.$spare(places[place].dir, 0); at !== 0; at = P.$spare(places[place].dir, ++k)) {
      const size = P.$unitsAt(blockOf(at)) * 16;
      if (about[headOf(at)].isKept === 0 || !isMarked(at)) continue;
      if (verifies) excuse(at);
      if (size > 32768) about[headOf(at)].isKept = 0;
      if (size > 32768) marks[OTHER + Math.trunc(at / 1024)] = 0n;
      else marks[side + Math.trunc(at / 1024)] ^= bitOf(at);
      if (size <= 32768) keptAndShort -= size;
    }
  }
}

function addNeighbours(head: Block, count: int): void {
  const p = places[about[head].place];
  p.neighbours = (p.neighbours + count) | 0;
}

function rewind(place: Place, resets: boolean = true): void {
  const p = places[place];
  const next = P.$threads() > 0 ? 0 : P.$next(p.dir);
  const used = Math.trunc((next - startOf(p.cursor)) / 16);
  if (p.handed > 0 || isFull) p.hunger = (p.handed - p.unused - (used < 0 ? 0 : Math.max(p.swept - used, 0))) | 0;
  if (resets && next !== 0 && !forgetsToReset()) P.$reset(p.dir);
  if (isFull && P.$threads() === 0 && (p.dir & 127) !== 0 && P.$spare(p.dir, 0) !== 0) P.$dropSpares(p.dir);
  p.cursor = p.first;
  p.behind = p.swept = p.isBusy = p.unused = p.handed = p.neighbours = 0;
}

function countSurvivors(areAll: boolean): void {
  for (let i = 0; i < enteredCount; i++) {
    lookAhead(entered, i, enteredCount);
    const at = entered[i];
    if (P.$unitsAt(at) > 2048 || (traits[at] & Is.Mine) === 0) continue;
    const count = countMarks(at, P.$unitsAt(at));
    about[at].isBare = count === 0 ? 1 : 0;
    if (count !== 0) hold(at);
    else if (at >= SPARSE) noteIdle(at);
    addNeighbours(at, 0 - count);
  }
  for (let i = 0; i < busyCount; i++) {
    const p = places[busy[i]];
    const marked = (0 - p.neighbours) * p.units;
    old += Math.max(marked, 0) * 16;
    if (p.handed - p.unused >= 1024 && areAll) learn(busy[i], marked, p.handed - p.unused);
  }
}

/** A few of the cells that their owners have freed stay at hand until the next full collection. */
function keepSpares(place: Place): void {
  for (let k = 0; ; k++) {
    const at = P.$spare(places[place].dir, k);
    if (at === 0) return;
    if (isMarked(at)) continue;
    old += P.$unitsAt(blockOf(at)) * 16;
    marks[Math.trunc(at / 1024)] |= bitOf(at);
    about[headOf(at)].isBare = 0;
    hold(headOf(at));
  }
}

/** If they are many, they are left to be swept. So are those for references: kept, they would be old, and all that their next owner puts into them would outlive it. */
function keepsSpares(place: Place): boolean {
  return P.$spare(places[place].dir, (places[place].traits & Is.Traced) !== 0 ? 0 : 16) === 0;
}

function unmarkFreed(at: At, otherwise: Place): void {
  if (!isMarked(at)) return;
  const head = headOf(at);
  if ((traits[head] & (Is.Received | Is.Mine)) !== Is.Mine) return;
  if (about[head].place === 0) about[head].place = otherwise;
  if (about[head].place === 0) return;
  const size = P.$unitsAt(head) * 16;
  marks[Math.trunc(at / 1024)] ^= bitOf(at);
  old -= size;
  if (verifies) excuse(at);
  if (size > 32768) oldAndLong -= size;
  if (size > 32768) about[head].isKept = 0;
  else if (about[head].isKept !== 0) keptAndShort -= size;
  if (isEntered(head)) addNeighbours(head, -1);
  reopenLater(head);
}

function dropSpares(place: Place): void {
  const p = places[place];
  if (keepsSpares(place)) return;
  for (let k = 0, at = P.$spare(p.dir, 0); at !== 0; at = P.$spare(p.dir, ++k)) unmarkFreed(at, place);
  if (!verifies) P.$dropSpares(p.dir);
}

/** By a thread that does not have it at hand any more. */
export function $freed(at: At): void {
  look();
  if (!verifies && me === 0) unmarkFreed(at, 0);
}

/** A collection that gives up may have marked some of them, and not what these refer to. */
function clearAndDropSpares(count: Place): void {
  "use cold";
  clearSpares();
  for (let i = 0; i < count; i++) if (!keepsSpares(busy[i])) P.$dropSpares(places[busy[i]].dir);
}

function markedAndLong(): int {
  let all = 0;
  vast = inFarBytes = 0;
  inert = keptAndShort;
  for (let i = 0; i < longCount; i++) {
    const head = long[i];
    if (!isMarked(startOf(head)) || (traits[head] & Is.Mine) === 0) continue;
    const size = P.$unitsAt(head) * 16;
    all += size;
    if (size === FAR * 16 || about[head].isTable !== 0) inFarBytes += size;
    if (isVast(head)) vast += size;
    else if ((traits[head] & Is.Traced) === 0 || about[head].isKept !== 0 || isStack(startOf(head))) inert += size;
  }
  return all;
}

/** The system may have had other things to do. */
function towards(known: number, measured: number): number {
  return (known + Math.min(measured, known * 2)) / 2;
}

/** For all spans. What has become old is garbage in part only. */
function roofNow(): int {
  const more = Math.max(old - oldAfter, 0);
  return roof + forThreads + Math.max(Math.min(bytesOf(more * Math.min(lasted, 0.5)), 128 << 20), Math.min(bytesOf(more * inVain), far));
}

function bytesOf(n: number): int {
  return ((n / 4096) | 0) * 4096;
}

/** A large heap may double if little of what is added is garbage, and the machine has room. */
function farFrom(live: int, room: int): int {
  const atMost = Math.min((int(P.$memory() & 0xffffffffffffn) / 2 - live) / 2, $addressesLeft() / 4, live);
  return bytesOf(Math.max(Math.min(room / 2 / Math.max(1 - inVain, 0.01), atMost), 0));
}

let stopsInVain: Int<0, 3> = 0;

/** By what has become of the small cells, which are what takes time. */
function plan(survived: int, hasGivenUp: boolean = false): void {
  oldAndLong = markedAndLong();
  if (!isFull) (roof += vast - overlooked), (oldAfter += vast - overlooked);
  overlooked = vast;
  const filled = old - vast;
  const now = P.$clock(false);
  // On a busy machine most of the time goes by waiting for a processor.
  if (busyBefore >= 0) lastBegun = Math.max(lastBegun, now - (P.$busy() - busyBefore));
  busyBefore = -1;
  if (isFull) {
    const isLetGo = oldBefore - old >= wasHeldBack;
    wasHeldBack = heldBack;
    const live = Math.max(filled - floating - (isLetGo ? heldBack : 0), Math.trunc(filled / 2));
    lastedBefore = hasSettled ? lasted : 0.5;
    hasSettled = true;
    lasted = Math.min(Math.max(live + soiledCount * 512 - liveAfter, 0) / Math.max(oldBefore - oldAfter, 1), 1);
    wasLive = live + soiledCount * 512;
    const late = atWork > 1 ? ofLate + longOfLate : 0, tried = oldAtFirst - oldAfter + lateAfter;
    if (atWork === 1) stayed = -1;
    else if (tried > 1 << 20) stayed = Math.min(Math.max(wasLive - late - liveAfter + lateAfter, 0) / tried, 1);
    lateAfter = late;
    const took = now - Math.max(lastBegun, lastOver);
    ease = Math.min(Math.max((ease * 32 * took) / Math.max(now - lastOver, 0.001), 1), 3);
    const wait = wasBeside ? took - took / Math.min(P.$crewSize(), 8) : took;
    if (live - inert > LEAST && !keepsAgain) paceOfAll = towards(paceOfAll, wait / (live - inert));
    if (live - inert > LEAST * 4 && !keepsAgain && !wasBeside) bestPace = Math.min(bestPace, wait / (live - inert));
    paceIfStopped = wasBeside ? Math.min(Math.max(paceIfStopped * 0.9375, bestPace), paceOfAll) : paceOfAll;
    if (!keepsAgain) waitedForAll = wait;
    if (looksAt > 0 && P.$crewSize() <= 1) looksAfter = looksAt * (1 - lasted) * price > wait * 2 ? Math.max(looksAfter >> 1, 24) : Math.min(looksAfter * 2, 768);
    looksAt = 0;
    keepsAgain = false;
    diedOld += Math.max(oldAtFirst - old, 0);
    inertAfter = inert;
    liveAfter = wasLive;
    oldAfter = old;
    lastOver = now;
    notBefore = now + took * 64;
    const wanted = Math.trunc((Math.max(wasLive - (keptFor > 0 ? keptAtFirst : 0), LEAST) * (Math.trunc(ease * 8) & 31)) / 8);
    const room = Math.min(wanted, Math.trunc(live / 2) + (128 << 20), Math.trunc(live / 4) + (384 << 20), Math.max(live, (160 << 20) - live), Math.trunc($addressesLeft() / 4));
    debt = Math.max(live + room - filled, LEAST * 4) + forThreads;
    growth = Math.min(Math.max(room, MOST) / Math.max(wasLive - inert, 1), 3);
    limit = live + Math.min(bytesOf(Math.max(room, LEAST) / (2 - Math.min(lasted * 2, 1))), Math.trunc(room / 2) + (128 << 20));
    if (!isAsked) inVain = lasted;
    far = live < 256 << 20 ? 0 : farFrom(live, room);
    limit = Math.max(limit, live + far);
    earliest = live + Math.min(Math.trunc(Math.max(room, LEAST) / 2), Math.max(wasLive - inert, LEAST * 2));
    blame = (paceOfAll * Math.max(wasLive - inert, 0)) / (limit - live);
    roof = live + vast + Math.max(room, LEAST * 12);
    slack -= bytesOf(slack * Math.min(Math.max(madeEarlier + made - madeAtFull, 0) / (MOST * 8), 1 / 8));
    madeAtFull = madeEarlier + made;
    spared = filled + soiledCount * 512;
    overdue = Math.max(room, MOST) * -7;
  } else if (!isBeside && !hasGivenUp) {
    const all = Math.max(markedAt - lastBegun, 0.02), took = Math.max(all - onYoungCards, all / 4);
    if (survived < 262144) basic = towards(basic, took);
    else pace = towards(pace, Math.max(took - basic, 0) / survived);
  }
  lastTook = towards(lastTook, now - lastBegun);
  if (isFull) fullTook = towards(fullTook, now - lastBegun);
  forEach = Math.min(Math.max(towards(forEach, (forEach * 12 * (now - lastBegun)) / Math.max(now - lastPause, 0.001)), LEAST), LEAST * 4);
  freshBefore = fresh;
  stopsInVain = ((isFull ? oldAtFirst : before) + made - old) * 8 < made ? Math.min(stopsInVain + 1, 3) : 0;
  if (isFull) surprise -= surprise / 32;
  else if (made - madeLong > LEAST && !isBeside && !hasGivenUp) surprise = Math.min(survived / (made - madeLong), 1);
  if (!isFull) kept = Math.max(survived, kept >> 1);
  else if (atWork > 1) kept = Math.max(ofLate, kept - (kept >> 2));
  const isCheap = made > survived * 16 && (now - lastBegun) * 32000 + wasBusy * 32 < (now - lastPause) * 1000 && atWork === 1;
  const isScattered = slack > made && madeBulky * 2 > made && made > survived * 16 && lastTook * 12e6 < made && atWork === 1;
  floor = isCheap || isScattered ? Math.max(floor >> 1, LITTLE) : Math.min(floor * 2, LEAST);
  const took = Math.min(lastTook, now - lastBegun), between = Math.max(lastBegun - lastPause, 0.01);
  lastPause = now;
  least = Math.max(floor, Math.trunc(filled / 64));
  if (!isCheap && !isScattered && round < 5 && stress <= 0 && !isLarge) least = Math.max(least, bytesOf(Math.min((madeEarlier + made) * 3, atFirst)));
  most = Math.max(least * 8, Math.min(Math.trunc(((roofNow() - forThreads - old) * 5) / 8), MOST * 4)) + forThreads;
  if (isThrifty && forThreads === 0) most = Math.min(most, Math.max(least, atFirst, granted, kept * thrift, Math.trunc((filled - keptAtFirst) / 8)));
  if (atWork === 1 && P.$threads() === 0 && stress <= 0) fitRoom(isCheap || isScattered || took < 0.5 ? 0 : took, between, filled);
  // A stack may be very deep.
  most = Math.max(most, bytesOf(Math.min(Math.max(basic - 0.5, 0), 32) * (8 << 20)));
  skipped = 0;
  allowed = isPlain ? debt : least;
  budget = stress > 0 ? stress : allowed;
  madeEarlier += made;
  usual = Math.max(made, usual - Math.trunc(usual / 8), LEAST * 2);
  made = madeLong = madeBulky = madeInBuffers = expected = 0;
}

/** A twelfth of the time is enough for the collector, and an eighth is not too much for a program that may soon be over. */
function fitRoom(took: number, between: number, filled: int): void {
  const forAsLong = (made * took) / between;
  most = Math.min(most, bytesOf(Math.max(ROOMY + Math.max(filled - inert, 0) / 8, madeEarlier / 8, Math.min(forAsLong * 8, most))));
  if (took > 0) least = Math.max(least, bytesOf(Math.min(forAsLong * 12, ROOMY, Math.sqrt(((madeEarlier + made) * took * 4) / price))));
  most = Math.max(most, least);
}

/** All that has survived so far is old for good. */
function acquit(): void {
  endTrial();
  dismissWitnesses();
  spent = trials = paidAt = onTrial = takenBack = 0;
}

/** There have been tasks. */
let hasLent = false;
let trials = 0;
let paidAt = 0;
let spent: number = 0;
let untried = 0;
let inVainTried = 0;
let takenBack = 0;
/** In short cells, and the share of it that has died of late */
let onTrial: int = 0;
let dies: number = 0.5;

/** What has just been made is there to stay: the next collection does not put what survives it on trial. */
export function expectToLast(): void {
  "use noinline";
  untried = Math.max(untried, 1);
}

let areTables = false;

/** Until further notice, long cells are there to be addressed. They are going to stay, and little of them is ever touched. */
export function expectTables(isSo: boolean): void {
  "use noinline";
  look();
  onlyReserve((areTables = isSo));
}

function makeOld(head: Block, size: int): void {
  takeForTable(head);
  marks[Math.trunc(startOf(head) / 1024)] |= bitOf(startOf(head));
  old += size;
  oldAndLong += size;
  inFarBytes += size;
  overlook(size);
}

function getReadyForTrial(): void {
  for (let at = firstOnTrial(); spanAt(at) !== 0; at = after(at)) {
    const place = about[spanAt(at)].place;
    if (places[place].isBusy !== 0 || place === 0) continue;
    busy[busyCount++] = place;
    places[place].isBusy = 1;
  }
}

function makeYoungAgain(): void {
  takenBack = 0;
  for (let at = firstOnTrial(); spanAt(at) !== 0; at = after(at)) {
    const head = spanAt(at);
    if (!mayBeTried(head)) continue;
    const units = P.$unitsAt(head);
    const count = takeMarksBack(at);
    takenBack += count * units * 16;
    if (units > 2048) oldAndLong -= count * units * 16;
    else addNeighbours(head, isEntered(head) ? 0 - count : countMarks(head, units));
    enterSpan(head);
  }
  before = old -= takenBack;
}

function tryThem(isCounted: boolean): void {
  onTrial = beginTrial(isCounted) * 16;
  if (trials === 1) dies = Math.max(dies, 0.5);
}

/** It goes on for as long as what has died is worth more than the time for what has not, and a while longer for long buffers. */
function judge(isNoted: boolean): void {
  let lasts = 0;
  let plain = 0;
  let traced = again * 16;
  for (let at = firstOnTrial(); spanAt(at) !== 0; at = after(at)) {
    const head = spanAt(at);
    const bytes = countMarkedAgain(at) * P.$unitsAt(head) * 16;
    lasts += bytes;
    if ((traits[head] & Is.Traced) !== 0) traced += bytes;
    else if (P.$unitsAt(head) > 2048) plain += bytes;
    if (!mayBeTried(head) || !isHere(head)) continue;
    wipe(head, verifies || P.$isSewn(head));
    reopenLater(head);
  }
  const cost = traced * pace, atStake = plain * (price + blame);
  spent += cost;
  if (takenBack > 1 << 20) dies = (dies + (takenBack - lasts) / takenBack) / 2;
  if (cost < (takenBack - lasts) * (price + blame) && (takenBack - lasts) * 2 > traced - again * 16) paidAt = trials;
  const pays = stress > 0 ? !chance(4) : paidAt === trials || (trials - paidAt < 16 && cost * 8 < atStake);
  endTrial();
  if (isNoted && allAreHeard() && (trials++ === 0 || (pays && (trials < 32 || spent < atStake)))) return tryThem(true);
  if (isNoted) untried = inVainTried = paidAt > 0 || stress > 0 ? 0 : Math.min(inVainTried * 2 + 1, 31);
  acquit();
}

/** It has arrived young, and has not been found. */
function reclaim(head: Block): void {
  const place = about[head].place, isShared = (traits[head] & Is.Shared) !== 0;
  if (place === 0 || isBeside || P.$threads() > 0 || P.$isTask() || P.$isSewn(head)) return;
  if (about[head].isFromHere === 0) return sendBack(head);
  about[head].isFromHere = 0;
  lose(head);
  if (isShared && !P.$letGo(head)) return;
  addSpan(head, place, 0);
  reopenLater(head);
  if (places[place].isBusy === 0) busy[busyCount++] = place;
  places[place].isBusy = 1;
}

function afterYoung(isNoted: boolean, hadOwn: boolean): void {
  spared -= again * 16;
  countSurvivors(true);
  const survived = old - before;
  keptLong = markedAndLong() - oldAndLong;
  old += keptLong;
  for (let i = 0; i < longCount; i++) {
    if ((traits[long[i]] & Is.Received) !== 0 && !isMarked(startOf(long[i]))) reclaim(long[i]);
    if ((traits[long[i]] & (Is.Mine | Is.GivenBack | Is.Received)) !== Is.Mine || isMarked(startOf(long[i]))) continue;
    if (P.$isSewn(long[i])) wipe(long[i], true);
    noteIdle(long[i]);
  }
  for (let i = 0; i < busyCount && P.$threads() === 0; i++) keepSpares(busy[i]);
  for (let i = 0; i < busyCount; i++) {
    const p = places[busy[i]];
    for (let at = p.first; at !== 0; at = at === p.cursor ? 0 : about[at].next) wipe(at, verifies || P.$isSewn(at));
  }
  for (let i = 0; i < enteredCount && verifies && hadThreads; i++) wipe(entered[i], true);
  judge(isNoted);
  reopen();
  for (let i = 0; i < busyCount; i++) rewind(busy[i]);
  for (let i = 0; i < busyCount && !hadOwn; i++) if (isForAWhile(busy[i])) shareOut(busy[i]);
  takeWhatIsLeft(part);
  if (atWork > 1 && made >= MOST && slack <= made) giveBackUnused(3, part), countFull();
  goOn(survived);
  while (hasPlenty() && makeUpFor(1, part));
}

function afterFull(patience: int, hadOwn: boolean = false): void {
  relist(patience > 0 && stress <= 0 && slack > made ? 40 : patience, hadOwn);
  for (let place = 1; place <= placeCount; place++) rewind(place);
  isAsked = patience <= 0;
  goOn(0);
  if (patience > 0) return;
  nextEpoch();
  while (bytesInSpans() > old + (patience < 0 ? 0 : MOST * 2) && makeUpFor(1, patience < 0 ? 0 : part));
}

function goOn(survived: int, hasGivenUp: boolean = false): void {
  forgetStacks(false);
  if (tells) say("END]"), endLine();
  wasBusy = busyCount;
  busyCount = 0;
  nextRound();
  nextEpoch();
  nextTurn();
  plan(survived, hasGivenUp);
  standAloof();
}

/** Threads have collected by themselves since all have last stood still. */
let wereAloof = false;
let mayBeAloof = true;
/** Bytes until they begin, and units until one does between two jobs, and anywhere */
let beforeAloof = 0, leastRipe = 0, mostRipe = 0;
/** All stand still when so much has been added to the spans for each of them, or four times that while they get what they need. */
const GROWTH = 6 << 20;
/** What has been made from one meeting to the next, if it is less than that */
const SHORT = 16 << 20;
let spell: int = 0;
let madeAloof: int = 0;

function settingOr(name: string, otherwise: int): int {
  return setting(name) >= 0 ? setting(name) : otherwise;
}

function readSettingsForThreads(): void {
  mayBeAloof = setting("DOUGH_GC_ALOOF=") !== 0;
  beforeAloof = settingOr("DOUGH_GC_BEFORE=", 3 << 20);
  leastRipe = stress > 0 ? stress >> 6 : settingOr("DOUGH_GC_RIPE=", 1 << 17) >> 4;
  mostRipe = settingOr("DOUGH_GC_OVERRIPE=", 1 << 20) >> 4;
}
readSettingsForThreads();

function comeBack(full: boolean): void {
  wereAloof = false;
  goesOnAfter ||= graceUntil !== 0;
  haveParted = false;
  mayEndWithin(0);
  graceUntil = 0;
  if (stats) say("gc alone: "), sayNumber(int(tally[TIMES] & 0xffffffn) * 100), endLine();
  madeAloof += int(tally[MADE] & 0xffffffffffn) * 16;
  tally.fill(0n);
  if (verifies && P.$threads() > 0 && P.$isAloof()) checkTold();
  for (let i = 0; i < enteredCount; i++) {
    lookAhead(entered, i, enteredCount);
    const head = entered[i];
    if ((whose[head] & 0xffff) === 0) continue;
    claim(head, 0);
    if (!full && countMarks(head, P.$unitsAt(head)) !== 0) hold(head, false);
  }
}

/** For so many stops they do not, unless they part. To go back and forth costs more than either way. */
let together = 0;

/** To tell costs more than it saves. */
function isMuchTold(): boolean {
  if (stress > 0) return chance(256);
  return tally[TOLD] > 32768n && tally[TOLD] * 16n > tally[MADE];
}

function standTogether(): void {
  if (!stopsAll(true)) return;
  P.$setAloof(false);
  P.$goOn();
  together = 64;
}

let isAboutToMeet = false;

function standAloof(): void {
  if (P.$threads() === 0 && !isAboutToMeet) return;
  wereAloof = mayBeAloof && frozenEnd === 0 && (stress > 0 ? !chance(4) : oneGoes <= 0 && together-- <= 0);
  for (let i = 0; i < longCount; i++) wereAloof &&= P.$unitsAt(long[i]) < 1 << 25 || (traits[long[i]] & Is.Traced) === 0;
  if (wereAloof) acquit(), noteKinds();
  P.$showOwners(whose);
  P.$setAloof(wereAloof);
}

function prepare(full: boolean): void {
  if (wereAloof) comeBack(full);
  if (full) oldAtFirst = old;
  if (tells) say(full ? "[GC: START => FullCollection" : "[GC: START => EdenCollection"), endLine();
  before = full ? 0 : old;
  if (!isBeside) lastBegun = P.$clock(false);
  busyBefore = isBeside ? -1 : P.$busy();
  isFull = full;
  strikeOffLost();
}

/** All that is young is taken to be alive. */
function giveUp(): void {
  noteWitnesses(false);
  acquit();
  countSurvivors(false);
  old += markedAndLong() - oldAndLong;
  const count = busyCount;
  promote();
  if (verifies && !isBeside) clearAndDropSpares(count);
  reopen();
  rememberNothing();
  goOn(old - before, true);
}

function compareSamples(isBefore: boolean): void {
  for (let i = 0, at: Place = 0; i < busyCount; i++) if (compareSample(busy[i], isBefore, at)) at++;
}

function collect(full: boolean, patience: int, most: int = 0): void {
  const hadOwn = wereAloof;
  const mayNote = !(full && hadOwn) && !isBeside && frozenEnd === 0 && !hasLent && !P.$isTask() && price > 0 && (P.$threads() === 0 || stress > 0);
  const mayTry = mayNote && !full && most === 0;
  if (mayTry) getReadyForTrial();
  else if (!full) for (let at = firstOnTrial(); spanAt(at) !== 0; at = after(at)) if (mayBeTried(spanAt(at)) && isHere(spanAt(at))) reopenLater(spanAt(at));
  if (full && trials === 1 && stress <= 0) untried = inVainTried = Math.min(inVainTried * 2 + 1, 31);
  if (!mayTry) acquit();
  if (!full && !isBeside && P.$threads() === 0) for (let i = 0; i < busyCount; i++) dropSpares(busy[i]);
  if (full) oldBefore = old + madeLong + expected;
  if (full) reconsider(isKeeping || isForNewImage);
  if (full) unmarkSpares(0);
  prepare(full);
  if (full && !hadOwn) compareSamples(true);
  const takes = full ? waitForAll() : pace * (kept > 0 ? Math.min(expected, kept * 2) : expected);
  beginMarking(full ? 0 : most, stress > 0 ? chance(16) : takes > EARLY * atWork * atWork, atWork > 1);
  if (!full) lookAtStack();
  if (mayTry) makeYoungAgain();
  if (mayTry && (stress > 0 ? chance(2) : again > 65536 && (trials & (trials - 1)) === 0)) sendWitnessesHome();
  const since = P.$clock(false);
  const isNoted = mayNote && (!full || (patience > 0 && !isKeeping && !isForNewImage && oneGoes <= 0)) && untried-- <= 0 && noteMarks();
  const noting = P.$clock(false) - since;
  noteWitnesses(isNoted);
  if (full) markAll();
  else if (!markYoung()) return giveUp();
  noteWitnesses(false);
  if (sabotage > 0) dropMarks();
  eraseWeak();
  if (full && !hadOwn) compareSamples(false);
  if (full && verifies && keptFor > 0) clearSpares();
  if (full && verifies && keptFor > 0) verify();
  if (full && stress > 0 && keptFor === 0 && frozenEnd === 0 && !P.$isTask() && chance(8)) isKeeping = true;
  if (full && isNoted && allAreHeard() && !isKeeping) (trials = 1), tryThem(false);
  else if (full) acquit();
  if (full) return afterFull(patience, hadOwn);
  if (verifies && !isBeside) clearAndDropSpares(busyCount);
  if (verifies && !isBeside) verify();
  markedAt = P.$clock(false) - noting;
  afterYoung(isNoted, hadOwn);
}

/** To collect the young frees more for the time that it takes than a full collection would. */
function fewSurvive(): boolean {
  return (expected - Math.min(doomed(), expected)) * oddsNeeded() < made - madeLong;
}

/** What is going to die without a full collection */
function doomed(): int {
  return onTrial > 0 && P.$threads() === 0 ? bytesOf((onTrial + expected) * dies) : 0;
}

function oddsNeeded(): number {
  return 1 + growth * (wasBeside ? 2 : 1);
}

/** Or what it frees is worth the time. */
function oddsToGoOn(): number {
  return Math.min(oddsNeeded(), 1 + pace / Math.max(price, 1e-9));
}

/** Up to so much of long buffers is still in the cache when it is used again. */
const CACHED = 8 << 20;
/** So many bytes are written faster by a millisecond if they are in a cache, or less. */
const WARM = (setting("DOUGH_GC_WARM=") > 0 ? setting("DOUGH_GC_WARM=") : 32) * 1e6;

/** The ms that are spent to do without a byte */
let price: number = 0;
let priceAsked: u16 = 1000;

export function priceMemory(microsecondsForMB: u16): void {
  "use noinline";
  priceAsked = microsecondsForMB;
  price = (setting("DOUGH_GC_PRICE=") >= 0 ? setting("DOUGH_GC_PRICE=") : priceAsked) * 1e-9;
}
priceMemory(priceAsked);

export function economize(factor: u8, room: u32 = 0): void {
  "use noinline";
  granted = room;
  thrift = setting("DOUGH_GC_THRIFT=") >= 0 ? Math.min(setting("DOUGH_GC_THRIFT="), 64) & 127 : factor;
  isThrifty = thrift > 0;
  part = isThrifty ? 0 : 12;
  beSparing(isThrifty);
  collectFirstAfter(isThrifty ? 4 << 20 : LEAST * 4);
}

export function reserveSparsely(yes: boolean): void {
  "use noinline";
  onlyReserve(yes);
}

export function collectFirstAfter(bytes: u32): void {
  "use noinline";
  const less = atFirst - settingOr("DOUGH_GC_FIRST=", bytes);
  atFirst -= less;
  if (madeEarlier === 0 && stress <= 0) (allowed -= less), (budget -= less);
}

/** Most of what is alive is what threads have in hand. A full collection finds the same, and does not make it old. Or what it frees besides is worth it. */
function isNoDearer(): boolean {
  if (atWork === 1 || P.$threads() === 0) return false;
  const young = basic + pace * kept, dead = (old - oldAfter + kept) * (1 - (stayed >= 0 ? stayed : lasted));
  return waitInHand(kept) < young * (oldDies() ? 3 : 1.5) || (made >= MOST && (waitInHand(kept * 2) - young) * atWork < dead * price);
}

/** The share that has survived the last collection of the young. What is old and dead holds on to some, which full ones do not tell. */
let surprise: number = 0;

/** The same for a thread that is alone */
function isAsCheap(): boolean {
  const stays = Math.max(expected, (made - madeLong) * surprise);
  return atWork === 1 && stays > LEAST * 2 && waitForAll() < basic + (pace + blame * (1 - lasted) * (onTrial > 0 ? 1 - dies : 1)) * stays;
}

/** Or what it frees besides is worth the difference. Only the young tell what they cost, and a trial would be cut short. */
function isHardlyDearer(aged: int): boolean {
  if (atWork > 1 || P.$threads() > 0 || isFull || untried <= 0) return false;
  const young = basic + pace * Math.min(expected, kept * 2), all = waitForAll();
  if (all < young * 1.5 + 0.3) return true;
  return aged > 1 << 20 && liveAfter - (keptFor > 0 ? keptAtFirst : 0) < MOST * 2 && (all - young) * (1 + diedOld / aged) < aged * (1 - Math.min(lasted, lastedBefore)) * price;
}

function oldDies(): boolean {
  return stayed >= 0 && stayed < 0.5 && P.$threads() > 0;
}

function waitInHand(atMost: int): number {
  return waitForAll(atMost, stayed >= 0 ? stayed : lasted);
}

/** It takes a small part of the time since the last one, or less than the system has taken to come up with more memory. */
function isDue(): boolean {
  if (made - skipped < least) return false;
  if (isThrifty && atWork > 1 && fresh - freshBefore > Math.max(Math.max(MOST, atWork * (6 << 20)), (old - keptAtFirst) / 4) * (1 << stopsInVain)) return true;
  const isDying = onTrial > 0 && dies > 0.6 && P.$threads() === 0;
  const stays = Math.min(expected, isDying ? kept : kept * 2);
  const becomesOld = stays + Math.min(madeLong, keptLong);
  const cost = isNoDearer() ? Math.max(waitInHand(kept), fullTook) : Math.max(basic + pace * stays + blame * becomesOld * (isDying ? 1 - dies : 1), atWork > 1 ? lastTook : 0);
  if (made - skipped <= CACHED && (madeLong * 2 > made || (madeBulky * 2 > made && stays * 8 < made)) && cost * 8e6 < made - skipped) return true;
  if (made - skipped <= CACHED && atWork === 1 && stays * 32 < made && cost * WARM < made - skipped) return true;
  const waiting = stays * 16 < made ? Math.sqrt(atWork) : atWork;
  if ((isDying || oldDies() || isNoDearer() ? Math.min(stays, kept) * 2 : stays * 4) < made && (made - skipped) * price * (made - skipped) > (madeEarlier + made) * cost * waiting) return true;
  const wait = made - skipped < MOST + forThreads ? cost * 64 : Math.min(cost * 64, Math.max(basic * 32, 96));
  return made - skipped >= most || wait < P.$clock(false) - lastPause || (cost * 24e6 * atWork + becomesOld < fresh - freshBefore && stays * 4 < made);
}

// ── a full collection beside the program: what could be reached when it began is marked, and what is made since is left alone ──

/** All that is young becomes old. */
function promote(): void {
  for (let i = 0; i < longCount; i++) if ((traits[long[i]] & Is.Received) !== 0) old += markWhole(long[i], 0) * 16;
  for (let i = 0; i < busyCount; i++) {
    const place = busy[i];
    const p = places[place];
    for (let at = p.first; at !== 0; at = at === p.cursor ? 0 : about[at].next) {
      if (isEntered(at)) old += markWhole(at, at !== p.cursor ? 0 : hadThreads ? Math.min(startOf(at) + p.swept * 16, 1099511627775) : P.$next(p.dir)) * 16;
      if (isEntered(at)) hold(at);
      if (isEntered(at) && P.$form(p.dir, 5) === 10n) noteStacksIn(at, true);
      about[at].isBare = 0;
      if (at !== p.cursor) about[at].isLinked = 0;
    }
    p.first = p.cursor;
    rewind(place);
  }
  busyCount = 0;
  nextEpoch();
}

function begin(): void {
  acquit();
  oldBefore = old + madeLong + expected;
  reconsider(false);
  prepare(false);
  lookAtStack();
  sampledCount = busyCount;
  for (let i = 0; i < busyCount; i++) compareSample((sampled[i] = busy[i]), true, i);
  promote();
  setAllAside();
  unmarkSpares(OTHER);
  for (let place = 1; place <= placeCount; place++) P.$dropSpares(places[place].dir);
  markOn(OTHER);
  standIn(true);
  for (let i = 0; i < longCount; i++) if (P.$form(P.$dirAt(long[i]), 5) === 10n && traits[long[i]] !== 0) markStackAt(startOf(long[i]));
  takeSnapshot();
  madeEarlier += made;
  madeBeside = made = madeLong = madeBulky = madeInBuffers = expected = skipped = 0;
  lastPause = P.$clock(false);
  oldAndLong = markedAndLong();
  isInPieces = stress > 0 && chance(2);
  setBeside((wasBeside = true));
  const isTaken = isInPieces || handOver();
  standIn(false);
  markOn(0);
  if (!isTaken) return finish();
  budget = allowed = stress > 0 ? stress : SLICE;
}

function markStackAt(table: At): void {
  standIn(false);
  if (isMarked(table)) P.$trace(table);
  standIn(true);
}

/** What only guarded tables lead to can be much, and is left to the others as well. */
function leavesGuarded(): boolean {
  if (!beginsWithGuarded(stress > 0 ? -1 : 4096) || !(isInPieces || handOver())) return false;
  forgetTables();
  markOn(0);
  budget = allowed = stress > 0 ? stress : SLICE;
  return true;
}

function finish(mayGoOn: boolean = false): void {
  markOn(OTHER);
  if (!isInPieces) takeOver();
  strikeOffLost();
  forgetTables();
  takeUpNotes();
  settleAll();
  for (let i = 0; i < spanCount; i++) if ((traits[spans[i]] & Is.Special) !== 0) traceSpecial(spans[i]);
  if (mayGoOn && leavesGuarded()) return;
  prepare(true);
  finishMarking(true);
  eraseWeak();
  forgetStacks(false);
  markOn(0);
  setBeside(false);
  const looks = stress > 0 ? chance(2) : fewSurvive();
  floating = looks ? 0 : made;
  if (!looks) lookAtStack();
  if (!looks) promote();
  keepReached();
  for (let i = 0; i < sampledCount; i++) compareSample(sampled[i], false, i);
  if (looks) lookAtStack();
  if (looks) markYoung();
  else rememberNothing();
  eraseWeak();
  if (sabotage > 0) dropMarks();
  if (verifies) clearSpares();
  if (verifies) verify();
  afterFull(3);
}

/** Under stress it is done in pieces, to have the program in between. */
function doPiece(): boolean {
  markOn(OTHER);
  standIn(true);
  takeUpNotes();
  traceFew(Math.trunc(old / 4096), (fullCount & 1) === 0);
  standIn(false);
  markOn(0);
  return !hasWork();
}

function lookIn(spent: int): void {
  madeBeside += spent;
  if (stress > 0 ? chance(128) : madeBeside > Math.max(old - vast, 32 << 20)) return finish();
  if (isInPieces ? doPiece() : areDone()) {
    if (isInPieces || notes() < 4096) return finish(true);
    markOn(OTHER);
    takeOver();
    standIn(true);
    takeUpNotes();
    const isTaken = handOver();
    standIn(false);
    markOn(0);
    if (!isTaken) return finish();
  } else if (!isInPieces) {
    passNotes();
    if (stress > 0 ? chance(4) : isDue() && fewSurvive()) collect(false, 0);
  }
  budget = allowed = stress > 0 ? stress : SLICE;
}

function canBeBeside(): boolean {
  if (P.$isTask() || isPlain || frozenEnd > 0 || P.$threads() > 0) return false;
  if (stress > 0) return chance(2);
  return waitForAll() * paceIfStopped > PATIENCE * paceOfAll && P.$crewSize() > 1;
}

function waitForAll(atMost: int = expected, share: number = lasted): number {
  const more = old + Math.min(expected, atMost) - oldAfter - Math.max(inert - inertAfter, 0);
  return Math.max(paceOfAll * (liveAfter - inertAfter + more * share), Math.min(waitedForAll, 2));
}

/** While threads work ahead nobody collects. */
let owed = 0;

/** The ms that it takes until all have come. */
let toStop: number = 0.1;
let hasStopped = false;

function stopsAll(must: boolean): boolean {
  const since = P.$threads() > 0 ? P.$clock(false) : 0;
  const count = P.$stopAll(must ? 1000000 : (toStop * 3000) >>> 0);
  if (since > 0) toStop = Math.min(Math.max(count === 0 ? toStop * 2 : (toStop + P.$clock(false) - since) / 2, 0.1), 20);
  if (count > 0) settleAccounts();
  if (count > 0) atWork = Math.max(since > 0 ? Math.min(count, P.$crewSize(), 64) : 1, 1);
  forThreads = bytesOf((atWork - 1) * forEach);
  return (hasStopped = count > 0);
}

function collectNow(): void {
  "use noinline";
  look();
  P.$hold();
  hasStopped = false;
  collectIfDue();
  if (hasStopped) P.$goOn();
  P.$letBe();
}

let meeting = 0xfffffn;
let madeAtMeeting: number = 0;
let metAt: number = 0;
let isPutOff = false;
let isHighTime = false;
/** After a long meeting of threads that have collected by themselves, the program may well be over before it has made that much. */
let graceUntil: number = 0;
let goesOnAfter = false;
let haveParted = false;

/** Each thread has something in hand of all that it needs. */
function aloofAfter(): int {
  return Math.trunc((beforeAloof * Math.min(Math.max(P.$crewSize(), 4), 64)) / 4);
}

function willPartSoon(): boolean {
  return spell > 0 && stress <= 0 && made < most * 2 && P.$threads() > 0 && heapMade() - metAt < aloofAfter() + spell * 2;
}

/** What the last ones have made may well be dead by now, and nobody has to be stopped. */
export function $beforeThreads(): void {
  "use noinline";
  if (P.$threads() > 0) return;
  settleAccounts();
  const soFar = made + allowed - budget;
  isHighTime = spell > 0 && oneGoes <= 0 && stress <= 0 && !isBeside && soFar >= LEAST * 6 && soFar >= kept * 8;
  if (isPutOff || isHighTime) collectNow();
  isHighTime = false;
}

let areJobsAhead = false;

export function $expectJobs(): void {
  "use noinline";
  areJobsAhead = true;
}

/** It is about to start. If little is young, it is looked at now, and nobody has to be stopped later on. */
export function $beforeFirstThread(): void {
  "use noinline";
  const isAsked = stress > 0 ? chance(4) : areJobsAhead;
  areJobsAhead = false;
  if (!isAsked || isBeside || isPlain) return;
  if (meeting !== P.$form(0, 9)) noteMeeting();
  if (stress <= 0 && (!mayBegin() || graceUntil !== 0 || made + allowed - budget > LEAST * 4)) return;
  const since = stats ? P.$clock(false) : 0;
  P.$hold();
  stopsAll(true);
  debt -= allowed - budget;
  made += allowed - budget;
  madeBeside = floating = 0;
  isAboutToMeet = true;
  collect(false, 3, 0);
  isAboutToMeet = false;
  atWork = Math.min(Math.max(P.$crewSize(), 1), 64);
  P.$letBe();
  if (stats) report(since);
}

/** What is made in one go lasts, and is handed on. */
let oneGoes = 0;

function mayBegin(): boolean {
  return mayBeAloof && stress <= 0 && together <= 0 && oneGoes <= 0 && frozenEnd === 0;
}

function madeAtThisMeeting(): number {
  return Math.max(heapMade() - metAt, madeAloof + int(tally[MADE] & 0xffffffffffn) * 16);
}

function giveGrace(): void {
  if (wereAloof && !haveParted) mayEndWithin(LEAST * 2);
  haveParted = wereAloof;
  if (wereAloof && graceUntil === 0 && stress <= 0 && madeAtThisMeeting() >= SHORT) graceUntil = heapMade() + (goesOnAfter ? LEAST * 2 : Math.max(LEAST * 8, (bytesInSpans() - keptAtFirst) / 4));
}

function noteMeeting(): void {
  settleAccounts();
  giveGrace();
  const soFar = int(tally[MADE] & 0xffffffffffn) * 16, since = madeAtThisMeeting();
  spell = meeting !== 0xfffffn && since < SHORT ? bytesOf(since) + 1 : 0;
  metAt = heapMade();
  madeAloof = 0 - soFar;
  meeting = P.$form(0, 9);
  madeAtMeeting = metAt + spell * 2;
  together = stopsInVain = 0;
  const less = mayBegin() ? Math.max(budget - aloofAfter() - spell * 2, 0) : 0;
  budget -= less;
  allowed -= less;
}

function collectIfDue(): void {
  if (P.$worksBeside(stress > 0 || owed - budget > 32 << 20, owed - budget > 256 << 20)) {
    owed += SLICE - budget;
    budget = SLICE;
    return;
  }
  if (hadThreads && meeting !== P.$form(0, 9)) noteMeeting();
  if (P.$threads() === 0) giveGrace();
  const since = stats ? P.$clock(false) : 0;
  const spent = allowed - budget;
  debt -= spent;
  made += spent;
  if (madeEarlier + made < graceUntil) return void (budget = allowed = LEAST >> 1);
  if (P.$isAloof()) expected = int(tally[TOLD] & 0xffffffffffn) * 64;
  const isOverdue = debt < overdue && P.$clock(false) > notBefore;
  const small = Math.max(made - madeLong, 0);
  const soon = old - vast + madeLong + expected - doomed();
  const affords = (P.$clock(false) - lastOver) / Math.max(waitForAll(), 0.001);
  const isFar = soon >= limit || (soon >= earliest && affords > 32) || (soon - liveAfter > MOST && affords * (soon - liveAfter) > liveAfter * 16);
  const aged = soon - Math.max(madeLong - keptLong, 0) - liveAfter;
  const pays = liveAfter < MOST * 2 && aged > LEAST && made >= kept * 2 && waitForAll() * atWork * (1 + diedOld / aged) < aged * (1 - Math.min(lasted, lastedBefore)) * price;
  const isCheap = (aged > LEAST * 2 && affords > (isThrifty && (lasted <= 0.9 || waitForAll() <= 8) ? 8 : looksAfter) && atWork === 1) || (wasLive < Math.max(expected >> 1, 262144) && (made >= forThreads || isDue()));
  const isTime = pays || isCheap || (isHardlyDearer(aged) && isDue()) || (isNoDearer() && isDue()) || (debt <= 0 && (isFar || spared < 0 || isOverdue));
  const hasGrown = fresh - freshBefore > Math.max(GROWTH * Math.max(atWork, 4) * (isFull ? 1 : 4), old - inert);
  const isWorthAStop = isThrifty && fresh - freshBefore > LEAST * 2 && P.$clock(false) - lastPause > Math.max(fullTook, 1.5) * 32;
  const begins = mayBegin() && !P.$isAloof() && P.$threads() > 0 && heapMade() - madeAtMeeting > aloofAfter();
  const isBetter = isTime ? !(isFull && mayBegin() && P.$threads() > 0) && (begins || isDue() || !fewSurvive()) : isAsCheap() && isDue();
  const full = isPlain || (stress > 0 ? chance(8) : P.$isAloof() ? hasGrown || isWorthAStop : isBetter);
  if (!isBeside) looksAt = full && isCheap && !pays ? aged : 0;
  if (isBeside) {
    lookIn(spent);
  } else if (P.$isAloof() && !full && stress <= 0) {
    budget = allowed = Math.min(least, LEAST) >> 2;
    return;
  } else if (begins && !full) {
    madeAtMeeting = heapMade() + made;
    if (!stopsAll(false)) return void (budget = allowed = 262144);
    collect(false, 3);
  } else if (full && !isTime && debt > 0 && stress <= 0 && !isPlain && P.$threads() === 0) {
    budget = allowed = Math.max(Math.min(debt, LEAST), LEAST >> 1);
    return;
  } else if (full && canBeBeside()) {
    begin();
  } else if ((!full && stress <= 0 && !isHighTime && !isDue()) || (isPutOff = willPartSoon()) || !stopsAll(made > most * 8)) {
    budget = allowed = Math.min(least, LEAST) >> 1;
    return;
  } else if (full || stress > 0 || made < MOST || fewSurvive() || (onTrial > 0 && trials === 1)) {
    madeBeside = floating = 0;
    wasBeside &&= !full;
    collect(full, 3, stress > 0 && chance(8) && !(verifies && wereAloof && (epoch & 1) !== 0) ? 1 : 0);
    if (full && stress > 0 && keptFor === 0 && P.$mayMove() && chance(2)) {
      compact(verifies, setting("DOUGH_GC_STATS=") > 1);
      collect(true, 3);
    }
  } else if (toSkip-- <= 0 || pace * small * 8 < P.$clock(false) - lastPause) {
    collect(false, 3, Math.trunc(small / (toSkip < 0 ? (oddsToGoOn() * 64) | 1 : 512)) + 1);
    if (kept * oddsToGoOn() < small) misses = toSkip = 0;
    else if (toSkip < 0) toSkip = (1 << (misses = Math.min(misses + 1, 6))) - 1;
  } else {
    nextRound();
    skipped = made;
    budget = allowed = Math.min(least, LEAST) >> 1;
    return;
  }
  if (stats) report(since);
}

let sparedIn = 0;

/** What is made from now on stays alive until it is complete, so that it would be traced in vain. */
export function $putOff(bytes: u32, must: boolean): int {
  "use noinline";
  if (stress > 0 && !must) return 0;
  if (budget < 0 || sparedIn === round) collectNow();
  sparedIn = 0;
  if (bytes >= LEAST) oneGoes++;
  allowed += bytes;
  budget += bytes;
  if (bytes >= 1 << 28) hurry(1);
  return round;
}

/** The program may well be over before it has made `grace` more. */
export function $catchUp(bytes: u32, since: int, grace: u32): void {
  "use noinline";
  if (bytes >= 1 << 28 && stress <= 0) hurry(-1);
  if (bytes >= LEAST && stress <= 0) oneGoes--;
  if (round !== since) return;
  const less = Math.min(bytes, Math.max(budget - grace, 0));
  if (grace > 0 && less < bytes) sparedIn = round;
  allowed -= grace > 0 ? less : bytes;
  budget -= grace > 0 ? less : bytes;
}

export function $hurry(more: int, isSure: boolean): void {
  "use noinline";
  hurry(more);
  if (isSure) hurryAtOnce();
}

export function $allowed(): int {
  "use noinline";
  return allowed;
}

/** For who has not got to catch up. */
export function $backTo(before: int): void {
  "use noinline";
  budget -= allowed - before;
  allowed = before;
}

/** About so much of what is old has just become garbage. */
export function abandoned(bytes: int): void {
  debt -= bytes * 2;
  limit -= bytes * 2;
  earliest -= bytes * 2;
  liveAfter = Math.max(liveAfter - bytes, Math.min(liveAfter, inert + LEAST));
  lasted = 0;
}

export function collectGarbage(givesAllBack: boolean = false): void {
  if (P.$isTask() && P.$worksBeside(false, false)) return;
  P.$recall();
  collectAll(sabotage > 0 ? 3 : givesAllBack ? -1 : 0, true);
}

/** What has died old stays marked. */
export function collectYoung(): void {
  "use noinline";
  if (isBeside || isPlain || P.$isTask()) return collectGarbage();
  look();
  P.$recall();
  P.$hold();
  if (!stopsAll(true)) return P.$letBe();
  debt -= allowed - budget;
  made += allowed - budget;
  madeBeside = floating = 0;
  collect(false, 3);
  P.$goOn();
  P.$letBe();
}

function collectAll(patience: int, thaws: boolean = false): void {
  const since = stats ? P.$clock(false) : 0;
  P.$hold();
  settle();
  madeBeside = floating = 0;
  wasBeside = false;
  if (!stopsAll(true)) return P.$letBe();
  const matters = isCounted || isAwaited || stress > 0 || !isLittleAtStake();
  if (thaws && (mayBeWatched || isForNewImage || (matters && P.$clock(false) - keptSince > keptAtFirst * rest))) {
    rest = Math.min(rest * 2, 1e-3);
    reconsider(true);
  }
  madeEarlier += allowed - budget;
  collect(true, patience);
  P.$goOn();
  P.$letBe();
  if (stats) report(since);
}

/** When the program has last made more than a little, in which round, and how much by then. */
let quietSince: number = 0;
let quietIn = 0;
let madeBefore: int = 0;
let isTidy = false;
let longQuiet: number = 5000;
let isTrimmed = false;
let tells = false;

/** Whether each collection is announced, and after how many quiet ms all that is empty is given back */
export function tuneCollector(announces: boolean, quiet: number): void {
  tells = announces;
  longQuiet = quiet;
}

/** The program is going to wait for up to `patience` ms. After how many of them `tidyUp` is worth it, or -1. */
export function untilIdle(patience: number): number {
  "use noinline";
  const now = P.$clock(false);
  const sinceLast = made + allowed - budget;
  if (quietIn !== round || sinceLast > madeBefore + 262144) {
    quietSince = now;
    quietIn = round;
    madeBefore = sinceLast;
    isTidy = isTrimmed = false;
  }
  if (stress > 0 || isTidy || P.$isOut() || (givenCount > 0 && sinceLast < 1 << 19)) return -1;
  const takes = waitForAll();
  const isDue = isBeside || old - oldAfter + sinceLast > Math.max(Math.trunc((wasLive - keptAndShort) / 8), 1 << 20);
  const wait = Math.max(isDue ? Math.max(takes, lastOver + takes * 8 - now) : quietSince + (isTrimmed ? longQuiet : Math.min(longQuiet, 1000)) - now, round === 1 ? 32 : 4);
  return wait + takes * 2 < patience ? wait : -1;
}

/** After a long while, all that is empty is given back. */
export function tidyUp(): void {
  "use noinline";
  P.$recall();
  isTidy = P.$clock(false) >= quietSince + longQuiet;
  isTrimmed = P.$clock(false) >= quietSince + 1000;
  collectAll(isTidy || isTrimmed ? -1 : 0);
  quietIn = round;
  madeBefore = 0;
}

/** What the last collection has left */
export function heapLeft(): int {
  return Math.max(old - inFarBytes, 0);
}

/** What the last full one has left of elements, characters and bytes, and the young ones */
export function heapInBuffers(): int {
  look();
  return inBuffers + madeInBuffers;
}

/** All that this thread has made so far */
export function heapMade(): number {
  "use noinline";
  return madeEarlier + made + allowed - budget;
}

/** `heapLeft`, and what has been made since */
export function heapInUse(): int {
  return heapLeft() + made + allowed - budget;
}

function settle(): void {
  look();
  if (isBeside) finish();
}

export function $beforeFork(): u32 {
  "use noinline";
  P.$recall();
  settle();
  return nextSeed();
}

export function $forked(isCopy: boolean, seed: u32): void {
  "use noinline";
  if (!isCopy) return;
  look();
  inherit();
  noteFork();
  neverAsk();
  least = Math.min(Math.max(Math.trunc(inherited() / 128), LEAST), MOST);
  if (stress <= 0) budget = allowed = least;
  if (armsCopy(seed)) budget = stress = setting("DOUGH_GC_STRESS_COPIES=");
}

export function $setLent(yes: boolean): void {
  "use noinline";
  setLent(yes && setting("DOUGH_GC_LENDS=") !== 0);
}

export function roundOfCollector(): int {
  return round;
}

/** At the last collection. The heap is smaller than 64 GB. */
export function $wasThere(place: u32): boolean {
  "use noinline";
  look();
  return isMarked(place * 16);
}

export function $isHandedDown(place: u32): boolean {
  "use noinline";
  return isFrozen(blockOf(place * 16));
}

export function $collectForImage(hasProgram: boolean): void {
  "use noinline";
  mayBeWatched = hasProgram;
  isForNewImage = true;
  collectGarbage();
  isForNewImage = false;
}

/** They could not leave the next time, nor could their neighbours. */
const forgotten = P.$reserve<Block>(4096);
let forgottenCount: Int<0, 4096> = 0;

export function $beforeImage(isLast: boolean): void {
  "use noinline";
  look();
  while (forgottenCount > 0) {
    const head = forgotten[--forgottenCount];
    $allotted(head, int(P.$form(P.$dirAt(head), 6) & 255n), false, 64);
  }
  P.$blank(forgotten);
  if (P.$mayMove() && setting("DOUGH_GC_STAYS=") < 0) compact(verifies, setting("DOUGH_GC_STATS=") > 1);
  setForImage((isKeeping = true));
  collect(true, -1);
  setForImage(false);
  for (let i = 0; i < spanCount; i++) {
    if (about[spans[i]].isKept !== 0) continue;
    if (!isLast && forgottenCount < 4096) forgotten[forgottenCount++] = spans[i];
    forgetSpan(spans[i]);
  }
  tidy();
  blankLists();
  blankTrial();
  blankRoots();
  blankPlaces();
  blankGuesses();
  blankSurvey();
  P.$blank(busy);
  P.$blank(unlisted);
  P.$blank(rests);
  P.$blank(sampled);
  sampledCount = 0;
  putKeptFirst(true);
  noteKindsForImage();
}

export function $beforePattern(): void {
  "use noinline";
  look();
  if (P.$mayMove()) compact(verifies, setting("DOUGH_GC_STATS=") > 1, true);
  setForImage((isKeeping = true));
  collect(true, -1);
}

export function $afterCopy(): void {
  "use noinline";
  packAtFirst();
  if (!verifies || (stress > 0 && chance(2))) return;
  collectGarbage();
  checkCopy();
}

export function $hasTrial(): boolean {
  "use noinline";
  return setting("DOUGH_GC_TRIAL=") > 0;
}

export function $restored(): void {
  "use noinline";
  lookForSettings();
  beginSmall();
  arm();
  isBeginning = true;
  if (isToBeTaken() || (sabotage > 0 && chance(2))) look();
  stress = setting("DOUGH_GC_STRESS=");
  readSettingsForThreads();
  priceMemory(priceAsked);
  stats = setting("DOUGH_GC_STATS=") >= 0;
  lastBegun = lastOver = lastPause = keptSince = lastForked = P.$clock(false);
  forTasks = 0;
  rest = 1e-5;
  isCounted = false;
  inVainRead = 1;
  notBefore = 0;
  madeEarlier = 0;
  hasSettled = false;
  untried = inVainTried = 0;
  looksAfter = 24;
  allowed = atFirst;
  budget = stress > 0 ? stress : allowed;
  economize(thrift);
}

function forgetAll(): void {
  acquit();
  isFull = true;
  for (let place = 1; place <= placeCount; place++) {
    const p = places[place];
    p.first = p.crowded = p.away = 0;
    rewind(place, false);
  }
  forgetIdle();
  old = vast = overlooked = far = inFarBytes = busyCount = keptFor = keptAndShort = 0;
  putKeptFirst(false);
  holdNone();
  plan(0);
}

// ── allocation ──

/** The long cells with which a program starts are mostly its tables. */
function priceOf(units: u32, count: int): int {
  return units >= VAST ? 1 << 20 : count * (units > 2048 && round === 1 ? 4 : 16);
}

function charge(place: Place, units: u32, count: int): void {
  if (me !== 0) return chargeAlone(place, units, count);
  const bytes = isHollow(place, units) ? count * 2 : priceOf(units, count);
  budget -= bytes;
  if ((places[place].traits & Is.Instance) === 0) madeInBuffers += bytes;
  if (units > 2048) return void (madeLong += P.$isAloof() ? 0 : bytes);
  if (units >= 32) madeBulky += bytes;
  places[place].handed = (places[place].handed + count) | 0;
  if (!P.$isAloof()) expected += Math.trunc((count * places[place].lasting) / 8);
}

function freeBetween(words: int, from: u32, to: u32, units: u32): int {
  let used = P.$popcount(marks[words + (from >> 6)] >> u64(from & 63));
  for (let w = (from >> 6) + 1; w * 64 < to; w++) used += P.$popcount(marks[words + w]);
  return Math.max(to - from - used * units, 0);
}

/** Hands out the next free cells in the span at `head`, from `from` units on. The mechanism finds those after the first run. Where it goes on, or 0. */
function sweep(place: Place, head: Block, from: u32, units: u32, most: u32, isEmpty: boolean): u32 {
  const start = startOf(head);
  const room = roomOf(head, units);
  const words = Math.trunc(start / 1024);
  const passed = about[head].passedOver;
  let at = from;
  let end = room;
  if (passed !== 0n) {
    const clear = ((from >>> 6) & 63) + P.$ctz64((passed >> u64((from >>> 6) & 63)) ^ 0xffffffffffffffffn);
    at = Math.max(from, Math.trunc((clear * 64 + units - 1) / units) * units);
    end = Math.min((clear + P.$ctz64(passed >> u64(clear & 63))) * 64 + units - 1, room);
  }
  while (at + units <= room && isMarked(start + at * 16)) at += units;
  if (at + units > end) return 0;
  const stop = at + Math.trunc(Math.min(end - at, Math.max(most, units)) / units) * units;
  const isFree = isEmpty || (passed !== 0n && !wereAloof);
  let word = (isFree ? stop : at) >>> 6;
  let rest = isFree ? 0n : marks[words + word] >> u64(at & 63);
  let to = at + P.$ctz64(rest);
  if (rest === 0n) {
    while (rest === 0n && units <= 2048 && ++word * 64 < stop) rest = marks[words + word];
    to = rest !== 0n ? word * 64 + P.$ctz64(rest) : stop;
  }
  to = Math.min(to, stop);
  const last = to < stop && P.$form(places[place].dir, 4) === 0n ? stop : to;
  P.$run(start + at * 16, start + to * 16, start + last * 16, sabotage > 0 && chance(2));
  charge(place, units, to - at + (last > to ? freeBetween(words, to, last, units) : 0));
  return last;
}

/** What tasks have handed over in one go, of late. The next ones are going to want as much. */
let forTasks: int = 0;
let handedOver: int = 0;
let lastForked: number = 0;
let lastJoined: number = 0;

function hasPlenty(): boolean {
  if (forTasks > 0 && lastPause - lastJoined < 250) return bytesInSpans() > roofNow() + slack + forTasks;
  const more = isThrifty ? Math.trunc((old - vast - keptAtFirst) / 8) : Math.trunc((old - vast) / 8) + Math.min(most, usual) * 2;
  return bytesInSpans() > Math.min(roofNow(), old + more) + slack;
}

/** The heap is as large as it may get, and nothing can be given back to make up for another span. */
function isTight(blocks: u32): boolean {
  if (stress > 0 ? chance(2) : !hasPlenty()) return false;
  return !makeUpFor(blocks, stress > 0 ? 0 : part) && (stress > 0 || bytesInSpans() > roofNow() + slack);
}

/** Something has been given back too early. */
function slacken(bytes: int): void {
  if (me !== 0) return void (accounts[me & 1023].slack += bytes);
  slack = Math.min(slack + bytes, Math.max(Math.min(Math.trunc(roof / 4), usual, 128 << 20), MOST) * (isThrifty ? 3 : 1));
}

/** Small pages take six times as long to get as what has never been used, which costs addresses. */
function takesBack(units: u32): boolean {
  return stress > 0 ? chance(2) : sabotage > 0 || units >= 131072 || hasMuchAway();
}

export function $expect(place: Place, head: u32): void {
  P.$expectIn(places, place);
  P.$expectIn(about, head);
  P.$expectIn(traits, head);
}

export function $unused(place: Place, units: u16): void {
  look();
  places[place].unused = (places[place].unused + units) >>> 0;
  places[place].ownHanded = (places[place].ownHanded - units) | 0;
}

/** The first spans are entered when somebody looks at the tables. The program may be over by then. What has to do with tasks comes after `$forking`, which looks. */
const unlisted = P.$reserve<{ head: Block; is: u8; isNew: boolean }>(4096);
let unlistedCount: Int<0, 4096> = 0;
let isBeginning = sabotage <= 0 || chance(2);

/** Those of a copy are not even needed to allocate. */
const given = P.$reserve<{ head: Block; is: u8; isNew: boolean }>(65536);
let givenCount: u16 = 0;

function look(): void {
  if (isBeginning) enterAll();
  if (givenCount > 0) enterGiven();
  if (holderCount > 0 && me === 0 && P.$threads() === 0) settleAccounts();
}

function enterGiven(): void {
  "use noinline";
  for (let i = 0; i < givenCount; i++) list(given[i].head, given[i].is, given[i].isNew);
  givenCount = 0;
}

export function $look(): void {
  "use noinline";
  look();
}

function enterAll(): void {
  "use noinline";
  isBeginning = false;
  if (sabotage <= 0 || chance(2)) bringTables();
  for (let i = 0; i < unlistedCount; i++) list(unlisted[i].head, unlisted[i].is, unlisted[i].isNew);
  unlistedCount = 0;
}

function list(head: Block, is: u8, isNew: boolean): void {
  const units = P.$unitsAt(head), place = placeFor(P.$dirAt(head), units, is, 0), p = places[place];
  if (p.isBusy === 0) busy[busyCount++] = place;
  p.isBusy = 1;
  noteGranted(place, head, units);
  p.behind = p.cursor;
  addSpan(head, place, is, isNew);
  goOnWith(place, head);
  p.swept = roomOf(head, units);
  budget += priceOf(units, p.swept);
  charge(place, units, p.swept);
  enter(place, head);
}

function listLater(head: Block, is: u8, isNew: boolean): void {
  unlisted[unlistedCount].head = head;
  unlisted[unlistedCount].isNew = isNew;
  unlisted[unlistedCount++].is = is;
}

/** By kind and class, unless another one has come later: a short block that has been given, and how much of it is in use */
const rests = P.$reserve<{ head: u32; inUse: u8 }>(2048);
const restFor = (dir: Dir): Int<0, 2047> => (Math.imul(dir, 0x9e3779b1) >>> 21) & 2047;

export function $inUse(head: Block): u8 {
  let last = 64;
  for (let rest = head < SPARSE ? marks[head] : 0n; rest !== 0n; rest &= rest - 1n) last = P.$ctz64(rest);
  return Math.min(last + P.$unitsAt(head), 64);
}

function handOutAll(head: Block, from: u8, clears: boolean): void {
  const units = Math.max(P.$unitsAt(head), 1), room = roomOf(head, units), end = Math.min(startOf(head) + (units > 2048 ? units : room - (room % units)) * 16, 1099511627775);
  P.$run(Math.min(startOf(head) + from * 16, end), end, end, clears);
}

function takesRest(dir: Dir): boolean {
  const rest = rests[restFor(dir)], head = Math.min(rest.head, 34340863);
  if (head === 0 || P.$dirAt(head) !== dir) return false;
  rest.head = 0;
  handOutAll(head, rest.inUse, false);
  P.$goesOnWith(head, 0);
  return true;
}

export function $allotted(head: Block, is: u8, isNew: boolean, inUse: u8): void {
  if (inUse + P.$unitsAt(head) <= 64) {
    const rest = rests[restFor(P.$dirAt(head))];
    rest.head = head;
    rest.inUse = inUse;
  }
  if (!isBeginning) return list(head, is, isNew);
  given[givenCount].head = head;
  given[givenCount].isNew = isNew;
  given[givenCount++].is = is;
}

function handsOutAtOnce(dir: Dir, units: u32, is: u8, before: Int<0, 127>): boolean {
  const isAlone = !hadThreads && !P.$isTask() && unlistedCount < 4096, used = isAlone ? P.$take(dir) : 0;
  const head = isAlone && used === 0 ? spanAtOnce(units, before) : used;
  if (head === 0) return enterAll(), false;
  if (used !== 0) handOutAll(head, 0, true);
  listLater(head, is, used === 0);
  budget -= priceOf(units, roomOf(head, units));
  P.$goesOnWith(head, Math.min(before + 1, 127));
  return true;
}

/** The first thread goes on with what it has had among the others. */
function isOpenHere(place: Place): boolean {
  return places[place].keeper === 0 || ((places[place].keeper & 0xffff) === 1 && P.$threads() === 0 && isForAWhile(place));
}

function goesApart(dir: Dir, units: u32, known: Place): boolean {
  if (P.$threads() === 0) return false;
  return isApartFor(known, dir, int(P.$form(0, 12) & 0xffffffffn)) || (units <= 2048 && stress > 0 && chance(4));
}

/** The mechanism keeps the result, and has it for the next time. */
export function $refill(dir: Dir, units: u32, is: u8, known: Place, before: Int<0, 127>): Place {
  if (budget < 0) collectNow();
  noteThreads();
  if ((givenCount > 0 && takesRest(dir)) || (isBeginning && handsOutAtOnce(dir, units, is, before))) return 0;
  if (sabotage > 0 && meddles(dir, units)) return known;
  if (hadThreads && meeting !== P.$form(0, 9)) noteMeeting();
  if (wereAloof && !haveParted && P.$threads() === 0 && !P.$isAloof()) giveGrace();
  if (P.$isAloof() && ((units >= 1 << 25 && (is & Is.Traced) !== 0) || isMuchTold())) standTogether();
  const who = P.$isAloof() || goesApart(dir, units, known) ? int(P.$form(0, 12) & 0xffffffffn) : 0;
  if (P.$isAloof() && unneeded[(who & 0xffff) * 64] !== 0) giveBackUnneeded(who & 0xffff);
  if (P.$threads() > 0) keepAccount(int(P.$form(0, 12) & 0xffffn));
  const keeper = hadThreads ? P.$form(dir, 8) : 0n;
  const stamp = keeper !== 0n ? int(keeper & 0xffffn) : who & 0xffff;
  const place = stamp === 0 ? placeFor(dir, units, is, isOpenHere(known) ? known : 0) : placeApart(dir, units, is, known, keeper !== 0n ? int((keeper >> 16n) & 0xffffffffn) : who);
  const isOpen = stamp === 0 && keeper === 0n && P.$threads() > 0;
  if (isOpen) bolt(dir);
  const has = handOut(place, units, is, before, who, keeper, P.$isAloof());
  if (isOpen) unbolt(dir);
  if (has) return place;
  collectGarbage();
  return $refill(dir, units, is, place, 0);
}

const enum Found {
  Nothing,
  Others,
  PutAside,
  NeedsTurn,
}

/** The list is at its end. */
function lookElsewhere(place: Place, units: u32, isForAll: boolean): Found {
  const p = places[place], all = !isForAll ? 0 : me === 0 ? placeFor(p.dir, units, p.traits, 0) : placeAtHand(p.dir);
  if (toBorrow(all) !== 0 && borrows(place, all)) return Found.Others;
  if (me === 0) return fallsBack(place, isTight(blocksOf(SPARSE, units)), takesBack(units)) ? Found.PutAside : Found.Nothing;
  const a = accounts[me & 1023];
  if (p.away !== 0 && a.takesBack !== 0) return Found.NeedsTurn;
  return fallsBack(place, a.isTight !== 0, false) ? Found.PutAside : a.mayGrow !== 0 ? Found.Nothing : Found.NeedsTurn;
}

/** False if addresses are short, or if a thread by itself needs its turn */
function handOut(place: Place, units: u32, is: u8, before: Int<0, 127>, who: u32, keeper: u64, isAloof: boolean): boolean {
  "use noinline";
  const p = places[place], dir = p.dir;
  const stamp = keeper !== 0n ? int(keeper & 0xffffn) : who & 0xffff;
  if (p.isBusy === 0 && me !== 0) note(Note.Busy, place);
  else if (p.isBusy === 0) busy[busyCount++] = place;
  p.isBusy = 1;
  const times = P.$next(dir) === 0 ? 0 : Math.min(before + 1, 7);
  const asked = Math.max(128 << times, Math.min(p.hunger - p.handed, p.keeper !== 0 || keeper !== 0n ? 16384 : Math.trunc(p.hunger / atWork), isAloof ? p.ownHunger : 16384));
  // What a thread has not used up at the end is lost, on large pages for good.
  const wanted = !hadThreads || stamp !== 0 || keeper !== 0n ? asked : Math.min(asked, Math.max(units > 128 ? units * 2 : p.granted * 128, Math.trunc((p.hunger - p.handed) / (P.$threads() * 2 + 2)), 128));
  const most = sabotage > 0 && (sabotage === 1 || chance(2)) ? 0 : stress > 0 && (isBeside || chance(2)) ? (stress >> 4) & 16383 : wanted;
  for (let at = p.cursor, found = Found.Nothing; at !== 0 || (found = lookElsewhere(place, units, stamp !== 0 && keeper === 0n)) !== Found.Nothing; ) {
    if (found === Found.NeedsTurn) return false;
    at = p.cursor;
    const isLast = found === Found.PutAside;
    const done = p.swept;
    const after = about[at].next;
    const isEmpty = units <= 2048 && about[at].isBare !== 0 && !isLeftAlone(at) && !isEntered(at);
    const marked = done === 0 && !isEmpty ? countMarks(at, units) : 0;
    if (me !== 0 && done === 0 && marked === 0 && p.keeper !== 0 && isLeftAlone(at) && !keepsHere(at)) return false;
    const isTooSmall = done === 0 && at < SPARSE && after !== 0 && p.hunger >= 1024;
    if (isTooSmall) about[at].isLinked = 0;
    const isAside = isTooSmall || (done === 0 && !isLast && putsAside(place, at, units, marked));
    if (done === 0) about[at].passedOver = !isAside && !isLast && isDense(at, units, marked) ? wordsInUse(at) : 0n;
    const to = isAside || done + units > roomOf(at, units) ? 0 : sweep(place, at, done, units, most, done === 0 && marked === 0);
    p.swept = to;
    if (to !== 0) {
      if (!isEntered(at)) p.neighbours = (p.neighbours + marked) | 0;
      takeBack(at);
      if (done === 0) enter(place, at);
      if (isAloof && (whose[at] & 0xffff) === 0 && units < 1 << 25) claim(at, who & 0xffff), (about[at].hadMarked = about[at].inVain = 0);
      P.$expect(after);
      P.$goesOnWith(to + units > roomOf(at, units) ? after : at, times);
      if (isLast && marked === 0) slacken(roomOf(at, units) * 16);
      return true;
    }
    if (done === 0 && !isAside) about[at].isLinked = 0;
    if (done !== 0) p.behind = at;
    else if (p.behind === 0) p.first = after;
    else about[p.behind].next = after;
    at = p.cursor = after;
  }
  if (me === 0 && stress <= 0 && made + allowed - budget > 1 << 20 && $addressesLeft() < units * 128 + (8 << 20) && !P.$isTask()) return false;
  let used = me === 0 ? P.$take(dir) : 0;
  while (used !== 0 && isFrozen(used)) used = P.$take(dir);
  if (used !== 0) hasTaken = true;
  const head = used !== 0 ? used : freshSpan(place, units, !P.$isTask(), stamp !== 0 || who !== 0);
  if (head === 0) return false;
  const room = roomOf(head, units);
  if (me !== 0) accounts[me & 1023].left -= room * 16;
  if (p.away !== 0) slacken(room * 16);
  addSpan(head, place, is, used === 0);
  p.named = (p.named + 1) >>> 0;
  if (units > 2048 && (is & Is.Traced) !== 0) fill(head);
  goOnWith(place, head);
  const isWhole = P.$isTask() && (stress <= 0 || chance(2)) && most < room && units <= 2048;
  if (isWhole && stress <= 0) budget += (room - most) * 16;
  if (used !== 0 || (most < room && units <= 2048 && !isWhole)) {
    p.swept = sweep(place, head, 0, units, isWhole ? 16384 : most, true);
    takeBack(head);
  } else if (areTables && units > 2048 && units < VAST && is === 0 && !isBeside && P.$threads() === 0 && !P.$isTask()) {
    p.swept = room;
    makeOld(head, units * 16);
    P.$goesOnWith(head, times);
    return true;
  } else {
    p.swept = room;
    charge(place, units, room);
  }
  enter(place, head);
  if (isAloof && units < 1 << 25) claim(head, who & 0xffff), (about[head].hadMarked = about[head].inVain = 0);
  P.$goesOnWith(head, times);
  return true;
}

/** For each thread: how many, and the places for long rows that it has not needed for a while */
const unneeded = P.$reserve<Place>(65536 * 64);

function noteUnneeded(place: Place): void {
  const count = unneeded[me * 64] & 63;
  if (count === 63 || places[place].units <= 2048 || (places[place].traits & (Is.Instance | Is.Special)) !== 0) return;
  unneeded[me * 64 + count + 1] = place;
  unneeded[me * 64] = count + 1;
}

function giveBackUnneeded(who: u16): void {
  for (let i = unneeded[who * 64] & 63; i > 0; i--) {
    const place = unneeded[who * 64 + i], p = places[place];
    for (let at = p.listedIn === epoch ? 0 : p.first, after: Block = 0; at !== 0; at = after) {
      after = about[at].next;
      if ((whose[at] & 0xffff) !== who || about[at].notedIn !== epoch || at < SPARSE || countMarks(at, p.units) !== 0) continue;
      unlink(place, at);
      claim(at, 0);
      giveBack(at);
      putsAside(place, at, p.units, 0);
      freshBefore += roomOf(at, p.units) * 16;
    }
  }
  unneeded[who * 64] = 0;
  releaseAll();
}

/** A span that nobody has entered, from those for all threads */
function toBorrow(all: Place): Block {
  const at = places[all].cursor, head = at !== 0 && isEntered(at) ? about[at].next : at;
  return isEntered(head) ? 0 : head;
}

function borrows(place: Place, all: Place): boolean {
  "use noinline";
  bolt(places[place].dir);
  const head = toBorrow(all);
  if (head !== 0) unlink(all, head), holdBack(head);
  unbolt(places[place].dir);
  if (head === 0) return false;
  about[head].place = place;
  places[place].named = (places[place].named + 1) >>> 0;
  goOnWith(place, head);
  return true;
}

// ── accounts ──

const holders = P.$reserve<Holder>(HOLDERS);
let holderCount: Int<0, 1024> = 0;
/** Others have left spans. */
let hasTaken = false;

function listApartAndAll(place: Place): void {
  const p = places[place];
  listApart(place);
  if (p.units > 2048) placeFor(p.dir, p.units, p.traits, 0);
}

/** The bytes that it has handed out */
function settleWith(who: Holder): int {
  const a = accounts[who], spent = a.spent;
  for (let i = 0; i < a.noted && i < NOTES; i++) {
    const it = ledger[who * NOTES + i], what = it >>> 26, head = Math.min(it & 0x3ffffff, 34340863);
    if (what === Note.Fresh) countIn(head);
    else if (what === Note.Entered) listEntered(head);
    else if (what === Note.Busy) busy[busyCount++] = Math.min(head, 8388608);
    else listApartAndAll(Math.min(head, 8388608));
  }
  madeInBuffers += a.madeInBuffers;
  madeBulky += a.madeBulky;
  madeLong += a.madeLong;
  expected += a.expected;
  slacken(a.slack);
  takeOffFresh(a.hollow);
  tellNews(a.busy);
  a.left = a.spent = a.madeInBuffers = a.madeBulky = a.madeLong = a.expected = a.slack = a.hollow = a.busy = a.noted = 0;
  return spent;
}

/** None of them is by itself. */
function settleAccounts(): void {
  while (holderCount > 0) {
    const who = holders[--holderCount], spent = settleWith(who);
    accounts[who].isListed = 0;
    made += spent;
    debt -= spent;
  }
}

function isInCredit(who: Holder): boolean {
  return accounts[who].left > 0 && accounts[who].noted < NOTES - 8 && accounts[who].inStock > 0;
}

function keepAccount(who: u16): void {
  if (who >= HOLDERS || isInCredit(who) || frozenEnd > 0) return;
  const a = accounts[who], had = bytesInSpans();
  budget -= settleWith(who);
  if (a.isListed === 0) holders[holderCount++] = who;
  a.isListed = 1;
  stockUp(who);
  a.isTight = isTight(Math.max((bytesInSpans() - had + 32767) >> 15, 0) & 0xffff) ? 1 : 0;
  a.takesBack = takesBack(0) ? 1 : 0;
  a.mayGrow = hasLent || hasTaken || $addressesLeft() < 256 << 20 ? 0 : 1;
  a.left = budget < 0 ? 0 : stress > 0 ? (stress >> 1) + 1 : LEAST >> (mayBegin() && !P.$isAloof() ? 6 : 4);
}

// ── a thread by itself, with a copy of these variables ──

let owes = false;

function chargeAlone(place: Place, units: u32, count: int): void {
  const p = places[place];
  if (!owes || units <= 2048) p.handed = (p.handed + count) | 0;
  if (!owes) return;
  const a = accounts[me & 1023], bytes = isHollow(place, units) ? count * 2 : priceOf(units, count);
  a.left -= bytes;
  a.spent += bytes;
  if ((p.traits & Is.Instance) === 0) a.madeInBuffers += bytes;
  if (units > 2048) return void (a.madeLong += P.$isAloof() ? 0 : bytes);
  if (units >= 32) a.madeBulky += bytes;
  if (!P.$isAloof()) a.expected += Math.trunc((count * p.lasting) / 8);
}

/** What `$refill` does, as far as that goes without a turn */
function refillOnAccount(dir: Dir, units: u32, is: u8, known: Place, before: Int<0, 127>, isAloof: boolean): Place {
  if (me >= HOLDERS || units >= 131072 || (is & Is.Special) !== 0 || !isInCredit(me) || (isAloof && unneeded[me * 64] !== 0)) return known;
  const keeper = P.$form(dir, 8), isOpen = keeper === 0n && !isAloof && !isApartFor(known, dir, int(P.$form(0, 12) & 0xffffffffn));
  if (isOpen && goesApart(dir, units, known)) return known;
  const who = isAloof || (keeper === 0n && !isOpen) ? int(P.$form(0, 12) & 0xffffffffn) : 0;
  const apartFor = keeper === 0n ? who : (keeper & 0xffffn) === 0n ? 0 : int((keeper >> 16n) & 0xffffffffn);
  const isKnown = isApartFor(known, dir, apartFor);
  if (!isKnown && apartFor !== 0 && accounts[me].mayGrow === 0) return known;
  const place = isKnown ? known : apartFor === 0 ? placeAtHand(dir) : placeApart(dir, units, is, known, apartFor);
  if (place === 0) return known;
  owes = true;
  if (isOpen) bolt(dir);
  const has = handOut(place, units, is, before, who, keeper, isAloof);
  if (isOpen) unbolt(dir);
  owes = false;
  if (has && isAloof) noteGot(place, P.$next(dir));
  return place;
}

function noteHanded(place: Place, units: int): void {
  const p = places[place];
  if (p.listedIn !== epoch) noteMine(place), (p.ownHanded = p.ownCounted = 0);
  p.listedIn = epoch;
  p.ownIn = cycle;
  const used = p.ownHanded + (p.units > 2048 ? units : 0);
  noteMade((used - p.ownCounted) >> (isHollow(place, p.units) ? 3 : 0));
  p.ownCounted = used | 0;
  p.ownHanded = (p.ownHanded + units) | 0;
}

export function $got(place: Place, from: At, begins: boolean, who: u16): void {
  takeNews();
  if (!P.$isAloof()) return;
  actFor(who);
  if (begins && isNewEpoch(epoch, meeting, leastRipe, mostRipe)) takeFramesInHand();
  reportToAll();
  noteGot(place, from);
  actFor(0);
}

function reportToAll(): void {
  P.$fetchAdd(tally, TOLD, u64(takeTold()));
  P.$fetchAdd(tally, MADE, u64(takeMade()));
}

function noteGot(place: Place, from: At): void {
  const head = headOf(from);
  if (isOwn(head) && about[head].notedIn !== epoch) noteSpan(head);
  about[head].notedIn = epoch;
  if (isOwn(head)) noteHanded(place, P.$rest(places[place].dir, true));
}

export function $meanwhileAlone(depth: u32, who: u16): void {
  if (!isTimeToRest(depth)) return;
  actFor(who);
  collectAlone(true);
  actFor(0);
}

function makeOwnYoung(): void {
  for (let i = 0; i < ownCount; i++) {
    const head = ownSpans[i], p = places[about[head].place];
    if (!isOwn(head)) continue;
    unmarkOwn(head);
    about[head].hadMarked = 0;
    if (p.listedIn !== epoch) noteMine(about[head].place), (p.ownHanded = p.ownCounted = 0);
    p.listedIn = epoch;
    if (about[head].isLinked !== 0) continue;
    about[head].isLinked = 1;
    about[head].next = p.first;
    p.first = head;
  }
}

let survivedHere: int = 0;
let tracedHere: int = 0;
/** The check clears what is free, but not each time. */
let spoils = false;

/** Whether it has marks */
function lookAtOwn(head: Block, units: u32): boolean {
  wipe(head, spoils);
  if (countMarks(head, units) === 0) return false;
  const count = countOwnMarks(head, units);
  const more = Math.max(count - about[head].hadMarked, 0) * units;
  survivedHere += more;
  about[head].hadMarked = count;
  if ((traits[head] & Is.Traced) === 0) return true;
  tracedHere += more;
  clean(head);
  return true;
}

function collectAlone(isBetween: boolean): void {
  const full = stress > 0 ? chance(4) : isBetween && (aged > Math.max(lastedHere, leastRipe >> 1) || (isThrifty && (cycle & 7) === 7 && aged + lastedHere > 65536));
  lookAtOwnStack();
  spoils = verifies && (full || (cycle & epoch & 1) === 0);
  if (full || spoils) P.$dropRuns();
  if (full) makeOwnYoung();
  markOwn(full);
  if (sabotage > 0) dropMarks();
  survivedHere = tracedHere = 0;
  for (let i = 0; i < mineCount; i++) {
    const p = places[mine[i]];
    if (p.ownHanded !== P.$rest(p.dir, true)) P.$expect(p.first), P.$expectIn(about, p.first);
  }
  for (let i = 0; i < ownCount && full; i++) lookAtOwn(ownSpans[i], P.$unitsAt(ownSpans[i]));
  for (let i = mineCount - 1; i >= 0; i--) {
    const place = mine[i], p = places[place];
    const rest = P.$rest(p.dir, true), used = p.ownHanded - rest;
    if (used === 0 && !full) {
      if ((cycle - p.ownIn) >>> 0 < (p.units > 2048 ? 3 : 8)) continue;
      P.$useUp(p.dir);
      noteUnneeded(place);
      p.listedIn = 0;
      forgetMine(i);
      continue;
    }
    let isBare = true;
    for (let at = p.first; at !== 0 && isOwn(at) && !full; at = at === p.cursor ? 0 : about[at].next) if (lookAtOwn(at, p.units)) isBare = false;
    if (used !== 0) p.ownIn = cycle;
    p.ownHunger = Math.max(used | 0, p.ownHunger >> 1);
    p.ownCounted = 0;
    p.ownHanded = P.$rest(p.dir, true) | 0;
    if ((p.dir & 127) !== 0) P.$dropSpares(p.dir);
    if (isBare && p.first === p.cursor && p.swept <= 256 && p.ownHanded > used * 2) continue;
    P.$useUp(p.dir);
    p.cursor = p.first;
    p.behind = p.swept = 0;
    p.ownHanded = used > 0 && p.units <= 128 ? Math.max(handOwn(place, 0) | 0, 0) : 0;
  }
  showInHand();
  reportToAll();
  if (stats) P.$fetchAdd(tally, TIMES, 1n);
  nextCycle(survivedHere, tracedHere, full, isBetween, leastRipe, mostRipe);
}

/** The units that the thread has got from a span that it has entered, or -1 */
function handOwn(place: Place, times: Int<0, 7>): int {
  const p = places[place], units = p.units;
  const most = Math.max(128 << times, Math.min(p.ownHunger + (p.ownHunger >> 2) - p.ownHanded, 16384));
  for (let at = p.cursor; at !== 0 && isOwn(at); ) {
    const done = p.swept;
    const after = about[at].next;
    const marked = done === 0 ? countMarks(at, units) : 0;
    const isFull = marked * units * 8 >= roomOf(at, units) * 7 || (marked !== 0 && (units > 2048 || (at < SPARSE && about[at].inVain === 255)));
    const passed = done !== 0 ? about[at].passedOver : !isFull && isDense(at, units, marked) ? wordsInUse(at) : 0n;
    if (passed !== about[at].passedOver) about[at].passedOver = passed;
    const to = isFull || done + units > roomOf(at, units) ? 0 : sweep(place, at, done, units, most, done === 0 && marked === 0);
    p.swept = to;
    if (to !== 0) return P.$rest(p.dir, true);
    if (done === 0) about[at].isLinked = 0;
    if (done !== 0) p.behind = at;
    else if (p.behind === 0) p.first = after;
    else about[p.behind].next = after;
    at = p.cursor = after;
  }
  return -1;
}

export function $refillAlone(dir: Dir, units: u32, is: u8, known: Place, before: Int<0, 127>, who: u16): Place {
  actFor(who);
  const isAloof = P.$isAloof();
  const isDone = (sabotage > 0 && meddlesAlone(dir, units)) || (isAloof && goesOnAloof(dir, units, known, before));
  const place = isDone ? known : refillOnAccount(dir, units, is, known, before, isAloof);
  actFor(0);
  return place;
}

function goesOnAloof(dir: Dir, units: u32, place: Place, before: Int<0, 127>): boolean {
  if (madeHere >= (stress > 0 ? stress >> 4 : Math.max(overripe, ripe * 2))) collectAlone(false);
  const p = places[place];
  const times = p.ownCounted === 0 ? 0 : Math.min(before + 1, 7);
  const isReady = P.$rest(dir, false) >= units;
  const got = p.dir !== dir || isReady ? -1 : handOwn(place, times);
  if (got >= 0) noteHanded(place, got);
  if (got >= 0) P.$goesOnWith(p.cursor, times);
  if (got < 0 && !isReady && units > 64) makeDo(dir);
  return P.$rest(dir, false) >= units;
}

/** With a buffer that is larger than it has asked for */
function makeDo(dir: Dir): void {
  for (let other = dir + 1; other <= Math.min(dir + 4, dir | 127) && (dir & 127) !== 0; other++) {
    const place = P.$noteOf(other) & 0x7fffff, p = places[place];
    if (p.dir !== other || p.first === 0 || !isOwn(p.first) || (p.traits & Is.Instance) !== 0) continue;
    if (P.$rest(other, false) < p.units) {
      const got = handOwn(place, 0);
      if (got < 0) continue;
      noteHanded(place, got);
    }
    return P.$borrowCell(dir, other);
  }
}

// ── tasks, which other threads run while this one waits ──

function lend(place: Place, head: Block): void {
  const end = startOf(head) + P.$unitsAt(head) * 16;
  if (P.$isAway(head) && (traits[head] & Is.Instance) !== 0) P.$run(startOf(head), end, end, false);
  dropSpan(head);
  P.$offer(head);
  places[place].lent++;
}

/** Lends spans that have stayed empty since the last collection. The result: how many KB the tasks may make in one go. */
export function $forking(): u32 {
  hasLent = true;
  acquit();
  settle();
  const now = P.$clock(false);
  let unasked = Math.min((now - lastForked) * 250, 65536) | 0;
  lastForked = now;
  for (let place = 1; place <= placeCount; place++) {
    const p = places[place];
    if (p.keeper !== 0 || P.$threads() > 0) continue;
    let before = p.cursor;
    for (let at = before === 0 ? 0 : about[before].next; at !== 0 && (p.lent < p.demand || unasked-- > 0); at = about[before].next) {
      if (at < SPARSE || countMarks(at, P.$unitsAt(at)) !== 0 || P.$isSewn(at)) {
        before = at;
        continue;
      }
      about[before].next = about[at].next;
      lend(place, at);
    }
    for (let at = p.away; at !== 0 && p.lent < p.demand && !P.$isSewn(at); at = p.away = about[at].next) lend(place, at);
    p.demand >>>= 1;
  }
  tidy();
  return isHurried ? Math.min(Math.max(Math.trunc(budget / 1024), 0), 4194303) : 0;
}

export function $enlisted(share: u32): void {
  hurry(Math.min(share, 1), true);
  lastPause = P.$clock(false);
  if (share > 0) budget = allowed = Math.max(budget, share * 1024);
}

/** All that is in it is young. The thread may use the `rest` for its next tasks. */
export function $adopt(head: Block, is: u8, known: Place, rest: u32): Place {
  const place = placeFor(P.$dirAt(head), P.$unitsAt(head), is, places[known].keeper === 0 ? known : 0);
  const p = places[place];
  const units = P.$unitsAt(head);
  addSpan(head, place, is);
  enterSpan(head);
  if (P.$threads() > 0) bolt(p.dir);
  about[head].lastUse = fullCount;
  about[head].isLinked = 1;
  about[head].next = p.first;
  p.first = head;
  if (p.behind === 0) p.behind = head;
  if (p.isBusy === 0) busy[busyCount++] = place;
  p.isBusy = 1;
  p.demand++;
  handedOver += roomOf(head, units) * 16;
  charge(place, units, Math.max(roomOf(head, units) - rest, 1));
  if (P.$threads() > 0) unbolt(p.dir);
  return place;
}

/** So many units of such rests have been used. */
export function $joined(used: u32): void {
  budget -= owed;
  owed = 0;
  budget -= used * 16;
  expected += used * 8;
  forTasks = Math.max(handedOver, forTasks - Math.trunc(forTasks / 32));
  handedOver = 0;
  lastJoined = P.$clock(false);
  for (let place = 1; place <= placeCount; place++) {
    const p = places[place];
    for (; p.lent > 0; p.lent--) {
      const head = P.$take(p.dir);
      if (head === 0) continue;
      addSpan(head, place, p.traits);
      if (p.cursor === 0) {
        goOnWith(place, head);
        continue;
      }
      about[head].isLinked = 1;
      about[head].next = about[p.cursor].next;
      about[p.cursor].next = head;
    }
  }
  if (budget < 0) collectNow();
}

/** The thread that runs tasks has to hand over all that it has. */
export function $retire(): void {
  look();
  owed = 0;
  for (let i = 0; i < spanCount; i++) dropSpan(spans[i]);
  tidy();
  forgetRoots();
  forgetAll();
}

/** The isolate is over. The next one on this thread gets what is there, unless that is too much. */
export function $vacated(): boolean {
  look();
  if ((stress > 0 && chance(2)) || isBeside || bytesInSpans() > 64 << 20) return false;
  hurry(0, true);
  forgetRoots();
  ignoreStack(true);
  collectAll(65535);
  ignoreStack(false);
  if (keptFor > 0) return false;
  for (let i = 0; i < longCount; i++) if ((traits[long[i]] & (Is.Mine | Is.GivenBack | Is.Shared)) === Is.Mine && P.$unitsAt(long[i]) >= 8192) giveBack(long[i]);
  releaseAll();
  while ($takeGone() !== 0);
  debt = wasLive = MOST;
  allowed = LEAST * 4;
  budget = stress > 0 ? stress : allowed;
  return true;
}

// ── long cells without references, which go to other threads as they are ──

/** The last to depart, unless it was young */
let leftOld: Block = 0;

/** Another thread has told of it, and drops what is marked. */
function takeOut(head: Block): void {
  "use noinline";
  const place = about[head].place, dir = P.$dirAt(head);
  if (P.$isAloof() && places[place].keeper !== 0 && (places[place].keeper & 0xffff) !== int(P.$form(0, 12) & 0xffffn)) return;
  if (P.$threads() > 0) bolt(dir);
  if (about[head].isLinked !== 0) unlink(place, head);
  about[head].isLinked = 0;
  if (P.$threads() > 0) unbolt(dir);
}

export function $depart(head: Block): void {
  look();
  leftOld = head;
  if ((traits[head] & Is.Mine) === 0) return;
  if ((traits[head] & Is.Received) === 0) about[head].isFromHere = 1;
  about[head].leftKept = about[head].isKept | about[head].wasKept;
  takeOut(head);
  const size = P.$unitsAt(head) * 16;
  if (isMarked(startOf(head))) {
    old -= size;
    oldAndLong -= size;
    madeEarlier += size;
    if (isVast(head)) overlook(-size);
  } else {
    leftOld = 0;
    madeLong = Math.max(madeLong - size, 0);
    madeInBuffers = Math.max(madeInBuffers - size, 0);
  }
  budget += size;
  lose(head);
}

/** What is shared where it is has the age that it had. */
function arrivesYoung(head: Block, size: int): boolean {
  if (head === leftOld || isBeside || wereAloof || P.$threads() > 0 || size >= VAST * 16 || P.$form(P.$dirAt(head), 6) !== 0n) return false;
  return (about[head].isKept | about[head].leftKept) === 0;
}

export function $arrive(head: Block, isShared: boolean, known: Place): Place {
  look();
  const place = placeFor(P.$dirAt(head), P.$unitsAt(head), 0, places[known].keeper === 0 ? known : 0);
  const size = P.$unitsAt(head) * 16;
  addSpan(head, place, isShared ? Is.Received | Is.Shared : Is.Received);
  budget -= size;
  if (arrivesYoung(head, size)) {
    const more = Math.min(size, Math.max(made + allowed - budget - madeLong, 0));
    madeLong += more;
    madeInBuffers += more;
    enterSpan(head);
    return place;
  }
  if (keptFor > 0) about[head].isKept = about[head].leftKept;
  else if (keepsAgain) about[head].wasKept = about[head].leftKept;
  marks[Math.trunc(startOf(head) / 1024)] |= bitOf(startOf(head));
  old += size;
  if (size === FAR * 16) inFarBytes += size;
  if (size >= VAST * 16) overlook(size);
  oldAndLong += size;
  return place;
}

function overlook(size: int): void {
  vast += size;
  overlooked += size;
  roof += size;
  oldAfter += size;
}

export function $arrived(): void {
  if (budget < 0) collectNow();
}
