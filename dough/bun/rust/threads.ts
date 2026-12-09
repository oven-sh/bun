// The threads of a pool. For what tools/from-rust/exact makes.
import { addressOfElement, Atomic, beginOneGo, endOneGo, isWithThreads, mostThreads, Ordered, Relaxed, spin, Threads, waitWhile, wakeUp, withThreads } from "dough";
import { crc32 } from "../hash/checksums.ts";
import { countBuilds, deepenStack, OF_POOL } from "../sys/depth.ts";
import { Shared } from "../sys/sharing.ts";
import { takeTurn } from "../net/poller.ts";
import { bytesWaiting } from "./bodies.ts";
import { NOTHING } from "./bytes.ts";
import { forgetWhatWasSeen } from "./foreseen.ts";
import { hangOwnBell, ringOwnBell } from "./polling.ts";

/** So that what is put off has a type of its own */
export const enum Join {
  Done,
}
type PutOff = Gc<((at: Join) => void)[]>;

let putOff: PerThread<PutOff | null> = null;

function atOnce(it: (at: Join) => void): void {
  "use first";
  it(Join.Done);
}

/** The first thread does it when the task is over. */
export function afterTasks(it: Own<(at: Join) => void>): void {
  if (putOff === null) atOnce(it);
  else putOff.push(it);
}

function puttingOff(to: PutOff | null, run: () => void): void {
  const outer = putOff;
  putOff = to;
  try {
    run();
  } finally {
    putOff = outer;
  }
}

/** For a lock that no other thread is meant to take */
export function takeLock(): true {
  "use first";
  return true;
}

/** What is loaded at once */
export function lockToRead(): void {
  if (!isWithThreads()) takeLock();
}

export const isInTask = (): boolean => putOff !== null;

function whatIsPutOff(run: () => void): PutOff {
  const mine: PutOff = [];
  puttingOff(mine, run);
  return mine;
}

export const enum Installing {
  Now,
}

class Work<Kind> {
  constructor(readonly run: Own<(at: Kind) => void>) {}
}

/** For a task that waits: what happens meanwhile is not its doing. */
export function meanwhile(run: () => void): void {
  "use first";
  puttingOff(null, run);
}

export const loadWord = (word: Atomic): u64 => word.load();
export const swapWord = (word: Atomic, value: u64): u64 => word.exchange(value);
export const swapWordIf = (word: Atomic, old: u64, value: u64): u64 => word.compareExchange(old, value);
export const addToWord = (word: Atomic, more: u64): u64 => word.add(more);

export function updateWord(word: Atomic, change: (old: u64) => u64): u64 {
  for (;;) {
    const old = word.load(), value = change(old);
    if (value === old || word.compareExchange(old, value) === old) return old;
  }
}

type Word = Lasting<u32[]>;
const enum Lock {
  Free,
  Taken,
  Wanted,
}

function waitForLock(word: Word): void {
  "use noinline";
  for (let i = 0; i < 100; i++) {
    spin();
    if (Relaxed.load(word, 0) === Lock.Free && Ordered.compareExchange(word, 0, Lock.Free, Lock.Taken) === Lock.Free) return;
  }
  while (Ordered.exchange(word, 0, Lock.Wanted) !== Lock.Free) waitWhile(word, 0, Lock.Wanted);
}

export function lock(word: Word): void {
  if (!isWithThreads()) takeLock();
  else if (Ordered.compareExchange(word, 0, Lock.Free, Lock.Taken) !== Lock.Free) waitForLock(word);
}

export function unlock(word: Word): void {
  if (!isWithThreads() && word[0] === Lock.Free) return;
  if (Relaxed.exchange(word, 0, Lock.Free) === Lock.Wanted) wakeUp(word, 0, 1);
}

const WRITER = 0x40000000, AWAITED = 0x80000000;

function lockUnless(word: Word, taken: u32, more: u32): void {
  if (!isWithThreads()) return void takeLock();
  for (;;) {
    const now = Relaxed.load(word, 0);
    if ((now & taken) === 0) {
      if (Ordered.compareExchange(word, 0, now, now + more) === now) return;
    } else if (now >= AWAITED || Ordered.compareExchange(word, 0, now, now + AWAITED) === now) {
      waitWhile(word, 0, (now | AWAITED) >>> 0);
    }
  }
}

export const lockWithOthers = (word: Word): void => lockUnless(word, WRITER, 1);
export const lockOutOthers = (word: Word): void => lockUnless(word, AWAITED - 1, WRITER);

export function unlockForOthers(word: Word, hasWritten: boolean): void {
  if (!isWithThreads() && word[0] === 0) return;
  const held = hasWritten ? WRITER : 1;
  if (Relaxed.sub(word, 0, held) !== AWAITED + held) return;
  Relaxed.and(word, 0, AWAITED - 1);
  wakeUp(word, 0, 0x7fffffff);
}

const wide: Word = [0];
/** For what a processor cannot exchange at once */
export function lockWide(): void {
  if (isWithThreads()) lock(wide);
}
export function unlockWide(): void {
  if (isWithThreads()) unlock(wide);
}

const nothing: Word = [0];
export function fullFence(): void {
  if (isWithThreads()) Ordered.or(nothing, 0, 0);
}

const begun: ForAll<u64[]> = [];
const forBegun: Word = [0], ended: Word = [0];
let isEndAwaited: ForAll<boolean> = false;

function waitForTurn(place: u64): void {
  "use noinline";
  for (;;) {
    lock(forBegun);
    const isFree = !begun.includes(place), known = ended[0];
    if (isFree) begun.push(place);
    else isEndAwaited = true;
    unlock(forBegun);
    if (isFree) return;
    waitWhile(ended, 0, known);
  }
}

function endTurn(place: u64): void {
  "use noinline";
  lock(forBegun);
  begun.splice(begun.indexOf(place), 1);
  ended[0] = (ended[0] + 1) >>> 0;
  const wakes = isEndAwaited;
  isEndAwaited = false;
  unlock(forBegun);
  if (wakes) wakeUp(ended, 0, 0x7fffffff);
}

/** Only one thread at a time sees whether it has to give that place its value. */
export function beginOnce(place: u64): u64 {
  if (!isWithThreads()) return 0n;
  waitForTurn(place);
  return place;
}

export function endOnce(place: u64): void {
  if (place !== 0n) endTurn(place);
}

export function makeOnce<T extends Copy>(cells: Lasting<T[]>, at: usize, make: () => T): void {
  "use inline";
  if (cells[at] !== null) return;
  const turn = beginOnce(addressOfElement(cells, at));
  try {
    if (cells[at] === null) cells[at] = make();
  } finally {
    endOnce(turn);
  }
}

export const enum Pooled {
  Here,
}
let number: PerThread<u32> = 1;
let outermost: ForAll<Threads | null> = null;
let scope: PerThread<Threads | null> = null;
let isScoped: PerThread<boolean> = false;
const lastNumber: Word = [1], busy: Word = [0], stackOfPool: Word = [OF_POOL];

export const setStackOfPool = (bytes: u32): void => Relaxed.store(stackOfPool, 0, bytes);

export const numberOfThread = (): u32 => number;
export const isOfPool = (): boolean => number !== 1 && !isScoped;
export const idleThreads = (): usize => Math.max(mostThreads() - Relaxed.load(busy, 0), 0);

function start(all: Threads, task: Own<(at: Pooled) => void>): boolean {
  Relaxed.add(busy, 0, 1);
  const isStarted = all.start(() => {
    number = Relaxed.add(lastNumber, 0, 1) + 1;
    deepenStack(Relaxed.load(stackOfPool, 0));
    task(Pooled.Here);
    Relaxed.sub(busy, 0, 1);
  });
  if (!isStarted) Relaxed.sub(busy, 0, 1);
  return isStarted;
}

export function giveToPool(task: Own<(at: Pooled) => void>): void {
  if (!start(outermost!, task)) task(Pooled.Here);
}

export const enum Scoping {
  Now,
}

/** `std::thread::scope` */
export function withScope(run: Own<(at: Scoping, here: Pooled) => void>): void {
  if (mostThreads() === 1) return run(Scoping.Now, Pooled.Here);
  withThreads(all => {
    const before = scope;
    outermost ??= all;
    scope = all;
    try {
      run(Scoping.Now, Pooled.Here);
    } finally {
      scope = before;
    }
  });
  if (!isWithThreads()) outermost = null;
}

export function giveToScope(task: Own<(at: Pooled) => void>): void {
  const all = scope;
  if (all === null || !start(all, at => ((isScoped = true), task(at)))) task(Pooled.Here);
}

class Shares {
  constructor(
    private readonly all: Threads,
    private readonly count: usize,
    private readonly each: Own<(i: usize, at: Pooled) => void>,
    private readonly isWanted: Own<(at: Pooled) => boolean>,
  ) {}

  /** Whether that leaves nothing to do */
  giveAway(i: usize): boolean {
    return i >= this.count || !this.isWanted(Pooled.Here) || start(this.all, () => this.take(i));
  }

  take(i: usize): void {
    const hasOne = !this.giveAway(2 * i + 1), hasOther = !this.giveAway(2 * i + 2);
    this.each(i, Pooled.Here);
    if (hasOne) this.take(2 * i + 1);
    if (hasOther) this.take(2 * i + 2);
  }
}

/** Each thread starts the next ones. What `isWanted` no more is left out. */
export function shareOut(count: usize, each: Own<(i: usize, at: Pooled) => void>, meanwhile: Own<(at: Pooled) => void>, isWanted: Own<(at: Pooled) => boolean> = () => true): void {
  withThreads(all => {
    outermost ??= all;
    const shares = new Shares(all, count, each, isWanted), isLeft = !shares.giveAway(0);
    meanwhile(Pooled.Here);
    if (isLeft) shares.take(0);
  });
  if (!isWithThreads()) outermost = null;
}

/** The first thread costs more than a few small files. To wake one costs less. */
const WORTH = 65536, WORTH_LATER = 8192, PATIENCE = 1.5;
const cameIn: Word = [0], worth: Word = [WORTH];
const paysOff = (): boolean => Relaxed.load(cameIn, 0) >= worth[0];

class Held {
  isHeld = true;
  readonly since: f64 = performance.now();

  constructor(
    readonly shares: Shares,
    readonly outer: Held | null,
  ) {}
}
let held: PerThread<Held | null> = null;

/** For what `meanwhile` would work off by itself */
export function shareOutIfItPays(count: usize, each: Own<(i: usize, at: Pooled) => void>, meanwhile: Own<(at: Pooled) => void>, isWanted: Own<(at: Pooled) => boolean>): void {
  if (paysOff()) return shareOut(count, each, meanwhile, isWanted);
  withScope(() => {
    const it = (held = new Held(new Shares(scope!, count, each, isWanted), held));
    try {
      meanwhile(Pooled.Here);
    } finally {
      held = it.outer;
    }
    if (it.isHeld) it.shares.take(0);
  });
}

/** Of what is going to be worked on */
export function noteBytes(count: int): void {
  "use inline";
  if (!paysOff()) noteEarly(count);
}

function noteEarly(count: int): void {
  const isLate = held !== null && performance.now() - held.since > PATIENCE;
  Relaxed.add(cameIn, 0, isLate ? WORTH : Math.min(Math.max(count, 0), WORTH));
  if (!paysOff() || !isWithThreads()) return;
  for (let it = held; it !== null; it = it.outer) it.isHeld = !it.shares.giveAway(0);
  for (let left = toParse.size; left > 0 && hireParser(0); ) left--;
}

export function shareItems(count: int, run: Own<(i: int, at: Shared) => void>): void {
  const next: Word = [0], others = Math.min(count >>> 1, mostThreads()) - 1;
  const work = (): void => {
    for (let i = Relaxed.add(next, 0, 1); i < count; i = Relaxed.add(next, 0, 1)) run(i, Shared.Out);
  };
  if (others < 1) work();
  else shareOut(others, () => work(), () => work(), () => Relaxed.load(next, 0) + 1 < count);
}

const ARENAS = 3 << 26;
/** What a build makes is needed until it is over. */
export function putOffCollector(): f64 {
  if (countBuilds(1) === 1 && paysOff()) (worth[0] = WORTH_LATER), (cameIn[0] = 0);
  return beginOneGo(ARENAS);
}

export function recallCollector(since: f64): void {
  countBuilds(-1);
  endOneGo(ARENAS, since | 0);
}

let waitBegan: f64 = 0, answersThen: u32 = 0;
export function beginToWait(answers: u32): void {
  waitBegan = performance.now();
  answersThen = answers;
}

/** They come so fast that there will soon be many more. */
export function isWorthWaiting(answers: u32): boolean {
  const ms = performance.now() - waitBegan;
  return ms < 4 || (answers - answersThen) >>> 0 >= 8 * ms;
}

export const enum Parsing {
  Now,
}
export const enum Leading {
  Now,
}

class Line<Kind> {
  private all: Work<Kind>[] = [];
  private head = 0;

  get size(): int {
    return this.all.length - this.head;
  }

  add(it: Work<Kind>): void {
    this.all.push(it);
  }

  addFirst(it: Work<Kind>): void {
    if (this.head > 0) this.all[--this.head] = it;
    else this.all.unshift(it);
  }

  take(): Work<Kind> | null {
    if (this.head === this.all.length) return null;
    const it = this.all[this.head++];
    if (this.head === this.all.length) ((this.all = []), (this.head = 0));
    return it;
  }
}

const toParse = new Line<Parsing>(), parsed = new Line<Leading>(), left = new Line<Join>();
const forLines: Word = [0], news: Word = [0], idle: Word = [0], asleep: Word = [0];
let parsers: ForAll<int> = 0, mostParsers: ForAll<int> = 0, parsing: ForAll<int> = 0, isLed: ForAll<boolean> = false;

function add<Kind>(to: Line<Kind>, it: Work<Kind>): void {
  lock(forLines);
  to.add(it);
  unlock(forLines);
}

function tell(count: i32): void {
  Ordered.add(news, 0, 1);
  if (Ordered.load(asleep, 0) > 0) wakeUp(news, 0, count);
}

function waitForNews(known: u32): void {
  lookWhile(news, known);
  if (Relaxed.load(news, 0) !== known) return;
  Ordered.add(asleep, 0, 1);
  waitWhile(news, 0, known);
  Ordered.sub(asleep, 0, 1);
}

/** The size of what has come since the parsers have last ended, and of what they have been called for */
let sizeToParse: ForAll<usize> = 0, sizeAtFirst: ForAll<usize> = 0;
let sizeToCome: usize = 0;

export const areParsersOut = (): boolean => parsers > 0;
export const mayCallParsers = (): boolean => parsers === 0 && mostThreads() > 1;

/** How much the parsers can be expected to have to do */
export function parseAhead(size: usize, isNext: boolean, run: Own<(at: Parsing) => void>): usize {
  const it = new Work<Parsing>(run);
  lock(forLines);
  if (isNext) toParse.addFirst(it);
  else toParse.add(it);
  const all = (sizeToParse += size), ahead = parsers === 0 ? all : all >= 3 * sizeAtFirst ? 5 * all : 0;
  unlock(forLines);
  if (isWithThreads()) (tell(1), hireParser(1));
  return ahead;
}

/** Whoever asks is going to take `mine`. */
function hireParser(mine: int, coming: int = 0): boolean {
  lock(forLines);
  const all = toParse.size + coming;
  const isWanted = parsers > 0 && parsers < mostParsers && all > mine + Relaxed.load(idle, 0) && (paysOff() || all >= 8);
  if (isWanted) parsers++;
  unlock(forLines);
  return isWanted && start(outermost!, parseOrLead);
}

function callParsers(mine: int): void {
  "use first";
  [sizeAtFirst, sizeToCome, parsers, mostParsers] = [sizeToParse + sizeToCome, 0, 1, mostThreads()];
  const coming = parsed.size;
  for (let left = toParse.size + coming; left > mine && hireParser(mine, coming); ) left--;
}

function parseWithOthers(): void {
  callParsers(1);
  parseOrLead();
  parsers = 0;
}

/** One after the other */
export const giveToLeader = (run: Own<(at: Leading) => void>): void => add(parsed, new Work<Leading>(run));
export const isLeaderWanted = (): boolean => parsed.size > 0;

/** Before the parsers are called, for what gives them work of that size. How much they can be expected to have to do */
export function leaveToLeader(size: usize, run: Own<(at: Leading) => void>): usize {
  "use alone";
  giveToLeader(run);
  return sizeToParse + (sizeToCome += size);
}

export const afterParsers = (run: Own<(at: Join) => void>): void => add(left, new Work<Join>(run));

function parseOrLead(): void {
  for (;;) {
    lock(forLines);
    const known = Relaxed.load(news, 0), done = isLed ? null : parsed.take(), next = done === null ? toParse.take() : null;
    if (done !== null) isLed = true;
    else if (next !== null) parsing++;
    else if (!isLed && parsing === 0) return (unlock(forLines), tell(0x7fffffff));
    else Ordered.add(idle, 0, 1);
    unlock(forLines);
    if (done !== null) done.run(Leading.Now);
    else if (next !== null) next.run(Parsing.Now);
    else waitForNews(known);
    lock(forLines);
    if (done !== null) isLed = false;
    else if (next !== null) parsing--;
    else Ordered.sub(idle, 0, 1);
    unlock(forLines);
  }
}

/** Whether there has been anything */
export function finishParsers(): boolean {
  "use first";
  if (toParse.size + parsed.size + left.size === 0) return false;
  withoutThreads(() => {
    const count = toParse.size, isMuch = installs || sizeToParse >= (paysOff() ? worth[0] >>> 1 : worth[0]);
    const isShared = isLeaderWanted() || (count > 1 && mostThreads() > 1 && isMuch);
    if (isShared) shareOut(0, () => {}, parseWithOthers);
    if (isShared && !installs && countBuilds(0) === 0) worth[0] = WORTH_LATER;
    sizeToParse = isShared || count < 2 ? 0 : sizeToParse - Math.trunc(sizeToParse / count);
    if (!isShared) toParse.take()?.run(Parsing.Now);
    finishWhatIsLeft();
  });
  return true;
}

export function finishWhatIsLeft(): void {
  "use alone";
  for (let it = left.take(); it !== null; it = left.take()) it.run(Join.Done);
}

export const enum Looking {
  Up,
}

class Long {
  isGivenUp = false;
  isLooking = false;
  asked = 0;
  due: f64 = 0;

  constructor(
    readonly all: Threads,
    readonly look: Own<(at: Looking) => f64>,
  ) {}
}
let long: Long | null = null;
let mayLookUp: PerThread<boolean> = false;

export const mayParseLong = (): boolean => long === null && !installs && !isWithThreads() && mostThreads() > 1;

/**
 * The others parse what comes meanwhile. Once they have ended, `run` is left where it is for a `look`, which may take scripts
 * and says in how many milliseconds the next is due.
 */
export function parseLong(run: Own<(at: Parsing) => void>, look: Own<(at: Looking) => f64>): void {
  "use alone";
  try {
    withThreads(all => {
      long = new Long((outermost = all), look);
      callParsers(0);
      mayLookUp = true;
      run(Parsing.Now);
      mayLookUp = false;
      parseOrLead();
    });
  } finally {
    [long, mayLookUp, outermost, parsers, sizeToParse] = [null, false, null, 0, 0];
  }
  finishWhatIsLeft();
}

/** Who parses asks now and then. Whether it is no use to go on */
export function isParsingGivenUp(): boolean {
  "use inline";
  return mayLookUp && lookUp();
}

function lookUp(): boolean {
  "use noinline";
  "use standstill";
  "use first";
  const it = long!;
  if (it.isGivenUp || Ordered.load(busy, 0) > 0) return it.isGivenUp;
  if (parsers === 1 && left.size === 0 && ((++it.asked & 15) !== 0 || performance.now() < it.due)) return false;
  [mayLookUp, outermost, parsers, sizeToParse, it.isLooking] = [false, null, 0, 0, true];
  try {
    it.all.alone(() => void (it.due = it.look(Looking.Up) + performance.now()));
  } finally {
    [mayLookUp, outermost, it.isLooking] = [true, it.all, false];
    callParsers(0);
  }
  // Who has been woken on this processor gets to move on.
  for (let i = 0; i < 256; i++) spin();
  if (it.isGivenUp) putOffParsing();
  return it.isGivenUp;
}

/** Whether the parsers are called when it is over */
export function isLookingUp(): boolean {
  "use first";
  return long !== null && long.isLooking;
}

/** The look does not end soon. */
export function lingerInLook(): void {
  "use first";
  if (long !== null) long.isLooking = false;
}

export function giveUpLong(): void {
  "use first";
  if (long !== null) long.isGivenUp = true;
}

const toInstall = new Line<Installing>(), urgent = new Line<Installing>(), installed: ForAll<PutOff[]> = [];
const forInstallers: Word = [0], hired: Word = [0], looking: Word = [0], resting: Word = [0], firstSleeps: Word = [0], endedTasks: Word = [0];
const enum Sleeps {
  Not,
  InTheLoop,
  ForAMoment,
  Outside,
}
let haveToEnd: ForAll<boolean> = false, areAwaited: ForAll<boolean> = false, many: ForAll<int> = 0;
let installers: Threads | null = null, hands = 1, unfinished = 0, installs = false;
/** A processor is left to the first thread until it is seen to sleep. */
let wanted: ForAll<int> = 1;
let saved: (() => void) | null = null;

export const isInstalling = (): boolean => installs;
export const isWaitedFor = (): boolean => installs;

const queued = (): int => toInstall.size + urgent.size;

/** Whether there is no hurry to tell */
function install(it: Work<Installing>): boolean {
  const list = whatIsPutOff(() => it.run(Installing.Now));
  lock(forLines);
  installed.push(list);
  const canWait = installed.length < 16 && queued() >= many;
  unlock(forLines);
  return canWait;
}

function nextToInstall(): Work<Installing> | null {
  lock(forLines);
  const next = urgent.take() ?? toInstall.take();
  unlock(forLines);
  return next;
}

/** It takes long to wake who sleeps. */
function lookWhile(word: Word, known: u32): void {
  for (let i = 0; i < 200 && Relaxed.load(word, 0) === known; i++) spin();
}

function hire(all: Threads): void {
  if (Ordered.add(hired, 0, 1) >= wanted || !start(all, () => beInstaller(all))) Ordered.sub(hired, 0, 1);
}

/** The first thread has no time for it. */
function callAnother(all: Threads, left: int): void {
  if (Ordered.load(looking, 0) > 0) return;
  if (Ordered.load(resting, 0) > 0) wakeUp(forInstallers, 0, 1);
  else if (areAwaited || left >= Relaxed.load(hired, 0) * 8 || Relaxed.load(firstSleeps, 0) !== Sleeps.Not) hire(all);
}

function beInstaller(all: Threads): void {
  for (;;) {
    lock(forLines);
    const known = Relaxed.load(forInstallers, 0), isLast = haveToEnd, next = isLast ? null : (urgent.take() ?? toInstall.take()), left = queued();
    if (next === null && !isLast) Ordered.add(looking, 0, 1);
    unlock(forLines);
    if (isLast) return;
    if (next === null) {
      lookWhile(forInstallers, known);
      Ordered.add(resting, 0, 1);
      Ordered.sub(looking, 0, 1);
      if (Ordered.load(forInstallers, 0) === known) waitWhile(forInstallers, 0, known);
      Ordered.sub(resting, 0, 1);
    } else {
      if (left > 0) callAnother(all, left);
      const canWait = install(next);
      Ordered.add(endedTasks, 0, 1);
      if (canWait && Ordered.load(firstSleeps, 0) === Sleeps.ForAMoment) continue;
      const how = Ordered.exchange(firstSleeps, 0, Sleeps.Not);
      if (how === Sleeps.Outside) wakeUp(endedTasks, 0, 1);
      else if (how !== Sleeps.Not) ringOwnBell();
    }
  }
}

function callInstallers(needed: int): void {
  const all = installers;
  if (all === null) return;
  Ordered.add(forInstallers, 0, 1);
  if (Ordered.load(looking, 0) > 0) return;
  if (Ordered.load(resting, 0) > 0) wakeUp(forInstallers, 0, 1);
  else if (Relaxed.load(hired, 0) < needed) hire(all);
}

function dismissInstallers(): void {
  lock(forLines);
  haveToEnd = true;
  unlock(forLines);
  Ordered.add(forInstallers, 0, 1);
  wakeUp(forInstallers, 0, 0x7fffffff);
}

export function installAhead(run: Own<(at: Installing) => void>, isUrgent: boolean = false): void {
  "use first";
  add(isUrgent ? urgent : toInstall, new Work<Installing>(run));
  unfinished++;
  callInstallers(1);
}

export const installNext = (run: Own<(at: Installing) => void>): void => installAhead(run, true);

/** For what gains by waiting: it is run before the first thread waits, unless all others have work. */
export function onceIdle(run: Own<() => void>): void {
  "use first";
  saved = run;
}

function finishInstalled(): void {
  lock(forLines);
  const all = installed.splice(0);
  unlock(forLines);
  unfinished -= all.length;
  for (const list of all) for (const it of list) it(Join.Done);
  const run = saved;
  if (run === null || unfinished >= hands) return;
  saved = null;
  run();
}

function awaitInstalled(): void {
  const known = Ordered.load(endedTasks, 0);
  if (installed.length === 0) lookWhile(endedTasks, known);
  Ordered.exchange(firstSleeps, 0, Sleeps.Outside);
  if (installed.length === 0) waitWhile(endedTasks, 0, known);
}

function workOff(): void {
  for (let it = nextToInstall(); it !== null; it = nextToInstall()) install(it);
}

export function finishInstallers(): void {
  "use first";
  for (finishInstalled(); (areAwaited = unfinished > 0); finishInstalled()) {
    if (queued() > 1) callInstallers(unfinished - 1);
    const others = Relaxed.load(hired, 0) > 0 ? 0 : Math.min(unfinished, mostThreads()) - 1;
    if (others > 0) shareOut(others, workOff, workOff, () => queued() > 1);
    else workOff();
    awaitInstalled();
  }
}

/** At least one */
export function finishInstaller(): void {
  "use first";
  const next = installed.length === 0 ? nextToInstall() : null;
  if (next !== null) install(next);
  awaitInstalled();
  finishInstalled();
}

/** Whether there are more, for which the bell is going to ring */
export function finishInstallersThatAreReady(): boolean {
  "use first";
  if (Relaxed.load(hired, 0) === 0) return finishInstallers(), false;
  finishInstalled();
  return unfinished > 0;
}

/** For how many milliseconds at most the first thread may now sleep in the loop */
export function beforeSleeping(): f64 {
  "use first";
  if (unfinished === 0) return Infinity;
  const how = queued() >= many ? Sleeps.ForAMoment : Sleeps.InTheLoop;
  wanted = hands;
  Ordered.exchange(firstSleeps, 0, how);
  if (queued() > 0) callInstallers(unfinished);
  return installed.length > 0 ? 0 : how === Sleeps.ForAMoment ? 1 : Infinity;
}

/** Whether so much has come in that the rest had better stay where it is */
export function isBehind(): boolean {
  "use first";
  return unfinished > 0 && bytesWaiting() > Math.max(hands, 4) << 21;
}

export function awaitInstaller(): void {
  "use first";
  wanted = hands;
  if (queued() > 0) callInstallers(unfinished);
  awaitInstalled();
}

/** The loop goes on while threads are at work. */
export function whileInstalling<R>(run: () => R): R {
  "use alone";
  if (installs) return run();
  const results: R[] = [];
  installs = true;
  hands = mostThreads();
  wanted = hands - 1;
  many = hands * 4;
  crc32(NOTHING, 0); // It fills its tables.
  try {
    if (mostThreads() > 1 && hangOwnBell()) {
      withThreads(all => {
        installers = outermost = all;
        try {
          results.push(run());
          finishInstallers();
        } finally {
          dismissInstallers();
        }
      });
    } else {
      results.push(run());
      finishInstallers();
    }
  } finally {
    forgetWhatWasSeen();
    [installers, outermost, haveToEnd, installs, hired[0]] = [null, null, false, false, 0];
  }
  return results[0];
}

/** For what takes JavaScript or the like */
export function withoutThreads(run: () => void): void {
  "use first";
  const all = installers;
  if (all === null || !isWithThreads()) return alone(run);
  forgetWhatWasSeen();
  dismissInstallers();
  installers = outermost = null;
  try {
    all.alone(run);
  } finally {
    [installers, outermost, haveToEnd] = [all, all, false];
    Ordered.store(hired, 0, 0);
    callInstallers(unfinished);
  }
}

export function aloneIfPossible(run: () => void): void {
  "use first";
  if (installers !== null || !isWithThreads()) withoutThreads(run);
}

function alone(run: () => void): void {
  "use alone";
  run();
}

let isPutOff: PerThread<boolean> = false;

/** A parser has met what takes JavaScript. */
export const putOffParsing = (): void => void (isPutOff = true);
export const isParsingPutOff = (): boolean => isPutOff;
export const goOnParsing = (): void => void (isPutOff = false);

export function unlessPutOff(run: () => void): void {
  if (isWithThreads()) putOffParsing();
  else run();
}
