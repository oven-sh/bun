"use dough";
import { collectFirstAfter, cycles, Descriptor, economize, excused, extend, i64, ifShort, isWithThreads, Path, sleep, sys, tidyUp, untilIdle, whenResumed } from "dough";
import { isSwitchedOn } from "../sys/switches.ts";

export const enum Ready {
  ToRead = 1,
  ToWrite = 4,
  Failed = 8,
  HungUp = 16,
  /** After one event it has to be asked for again. */
  Once = 1 << 30,
}

const enum Change {
  Add = 1,
  Remove,
  Modify,
}

const NEVER = 1 << 30;

class Loop {
  /** Milliseconds that are said to have passed */
  skipped: number = 0;
  /** How many things keep the process alive. */
  alive = 0;
  /** How many descriptors the kernel watches for us. */
  watching = 0;
  /** Those of them that can wait a moment */
  bystanders = 0;
  /** The time in seconds, as of the last wait. */
  second: u32 = 1;
  timeouts = 0;
  /** Timeouts are looked at once in a period. How often that has been, and when last */
  tick: u32 = 1;
  sweptAt: number = 0;
  isSweeping = false;
  /** For chores */
  isAboutToWait = false;
  /** When those that rest go on */
  retryAt: number = Infinity;
  turns = 0;
  events = 0;
  /** After how many the clock is asked whether they come in crowds */
  asksAt = NEVER;
  /** What other threads are doing for this one */
  errands = 0;
  /** How often what is queued has been run */
  drains = 0;
  polledAt: number = 0;
  /** How many more costly reads this turn has room for */
  budget = 0;
  /** How long it has taken to accept connections, all in all */
  accepting: number = 0;
  /** Connections accepted, less those that may have come from this process */
  guests = 0;
  afterEvent: Task | null = null;
  /** Between two rounds of tasks */
  afterRound: Task | null = null;
  /** Something has come from another thread since it has last waited. */
  isWoken = false;
  /** It is not worth tidying up. */
  isEnding = false;
  /** For when a text has got too long */
  afterExcess: Task | null = null;
  driver: Driver | null = null;
  /** Null until there is an `Owner`. */
  owners: Owners | null = null;
  /** In the place of the current one */
  actingFor: Owner | null | undefined = undefined;
}

/** What has clocks of its own, and sends for many at once */
export abstract class Driver {
  /** How long the loop may wait */
  abstract beforePoll(): number;
  abstract afterPoll(): void;
  /** Whether it has done something */
  abstract afterJobs(): boolean;
  abstract beforeExit(): void;
}

class Both extends Driver {
  constructor(
    private readonly one: Driver,
    private readonly other: Driver,
  ) {
    super();
  }

  beforePoll(): number {
    return Math.min(this.one.beforePoll(), this.other.beforePoll());
  }

  afterPoll(): void {
    this.one.afterPoll();
    this.other.afterPoll();
  }

  afterJobs(): boolean {
    const hasActed = this.one.afterJobs();
    return this.other.afterJobs() || hasActed;
  }

  beforeExit(): void {
    this.one.beforeExit();
    this.other.beforeExit();
  }
}

export function drive(driver: Driver): void {
  const before = loop.driver;
  loop.driver = before === null ? driver : new Both(before, driver);
}

export const loop = new Loop();

/** False if it has been cut short. */
function goesThrough(body: () => void): boolean {
  try {
    ifShort(body);
    return true;
  } catch {
    tellOfExcess();
    return false;
  }
}

function tellOfExcess(): void {
  try {
    ifShort(() => loop.afterExcess?.run());
  } catch {}
}

/** Cycles that have gone by in the kernel, as long as somebody wants to know */
export const away = { isMeasured: false, working: 0 as number, waiting: 0 as number };

export function leaving(): number {
  "use inline";
  return away.isMeasured ? cycles() : 0;
}

export function back(since: number, result: int): int {
  "use inline";
  if (away.isMeasured) away.working += cycles() - since;
  return result;
}

const PERIOD = 4000;
const BUDGET = 5;
const MOST_TICKS_PARKED = 30;
const ENDED = 0x2000;
let started = excused(() => performance.now());
whenResumed(() => void (started = performance.now()));

export function now(): number {
  return performance.now() + loop.skipped - started;
}

/** It is never early. What a handler of a timeout asks for counts from now. */
function tickAfter(seconds: u32): u32 {
  if (loop.isSweeping) loop.sweptAt = now();
  const since = loop.isSweeping ? 0 : seconds % 4 === 0 ? 1 : Math.min(now() - loop.sweptAt + 10, PERIOD);
  return Math.min(loop.tick + Math.ceil((seconds * 1000 + since) / PERIOD), 4294967295) >>> 0;
}

/** A part of the program that can be ended while the rest goes on. */
export class Owner {
  isStopped = false;
  private alive = 0;
  private isDue = false;
  private first: Possession | null = null;
  private last: Possession | null = null;

  count(more: int): void {
    this.alive += more;
    if (!this.isStopped) loop.alive += more;
  }

  add(it: Possession): void {
    if (it.before !== null || it === this.first) return;
    const last = this.last;
    if (last === null) this.first = it;
    else last.after = it;
    it.before = last;
    this.last = it;
    if (!this.isStopped || this.isDue) return;
    this.isDue = true;
    soon(new StopAgain(this), null);
  }

  remove(it: Possession): void {
    const { before, after } = it;
    if (before !== null) before.after = after;
    else if (it === this.first) this.first = after;
    else return;
    if (after !== null) after.before = before;
    else this.last = before;
    it.before = it.after = null;
  }

  /** What it has now goes. It can get more. */
  clearOut(): void {
    const all: Possession[] = [];
    for (let it = this.first; it !== null; it = it.after) all.push(it);
    for (const it of all) {
      if (it.before === null && it !== this.first) continue;
      this.remove(it);
      it.abandon();
    }
  }

  stop(): void {
    if (!this.isStopped) loop.alive -= this.alive;
    this.isStopped = true;
    this.isDue = false;
    for (let it = this.first; it !== null; it = this.first) {
      this.remove(it);
      it.abandon();
    }
  }
}

export abstract class Owners {
  /** Of the code that is running. Null for the program itself. */
  abstract current(): Owner | null;
  /** What runs next does so for `owner`. False if nothing is to run for it any more. */
  abstract enter(owner: Owner | null): boolean;
  /** Before something happens to a thing of `owner`. True if `depart` has to follow. */
  abstract arrive(owner: Owner | null): boolean;
  abstract depart(): void;
  /** Runs `owner.stop()`, of which nobody hears. */
  abstract stop(owner: Owner): void;
}

export function currentOwner(): Owner | null {
  const owners = loop.owners;
  return owners === null ? null : loop.actingFor !== undefined ? loop.actingFor : owners.current();
}

/** What `body` opens is not for who happens to be running. It must neither throw nor run a script. */
export function openFor<T>(owner: Owner | null, body: () => T): T {
  const before = loop.actingFor;
  loop.actingFor = owner;
  const result = body();
  loop.actingFor = before;
  return result;
}

/** The code that is running is what is left of a part that has been ended. What it begins is to come to nothing. */
export function isLeftOver(): boolean {
  return currentOwner()?.isStopped === true;
}

/** What goes when its owner stops */
export abstract class Possession {
  private holder: Owner | null = currentOwner();
  /** In the list of the owner */
  before: Possession | null = null;
  after: Possession | null = null;

  /** Nobody is to be told. */
  abstract abandon(): void;

  get ownedBy(): Owner | null {
    return this.holder;
  }

  get isForsaken(): boolean {
    return this.holder?.isStopped === true;
  }

  enlist(): void {
    this.holder?.add(this);
  }

  delist(): void {
    this.holder?.remove(this);
  }

  giveTo(owner: Owner | null): void {
    if (owner === this.holder) return;
    this.delist();
    this.holder = owner;
    this.enlist();
  }
}

class Claim extends Possession {
  constructor(private readonly giveUp: () => void) {
    super();
  }

  abandon(): void {
    this.giveUp();
  }
}

/** To be delisted once there is nothing to give up. Null for the program itself. */
export function claim(giveUp: Own<() => void>): Possession | null {
  if (currentOwner() === null) return null;
  const made = new Claim(giveUp);
  made.enlist();
  return made;
}

export class KeepAlive implements Value {
  private isOn = false;
  private owner: Owner | null = currentOwner();

  set(yes: boolean): void {
    if (yes === this.isOn) return;
    this.isOn = yes;
    const owner = this.owner;
    if (owner === null) loop.alive += yes ? 1 : -1;
    else owner.count(yes ? 1 : -1);
  }

  giveTo(owner: Owner | null): void {
    const was = this.isOn;
    this.set(false);
    this.owner = owner;
    this.set(was);
  }
}

let poll: Descriptor | null = null;
let whyNot: int = 0;
/** By the number of the descriptor. */
const watched: (Watched | null)[] = [];
let lastSerial: u32 = 0;
const change = new Uint32Array(3);

/** It leaves 0, 1 and 2 alone, which may have been closed. */
export function raised(fd: Own<Descriptor>): Descriptor {
  const copy = fd.number > 2 ? -1 : sys.duplicate(fd.number, 1030, 3);
  if (typeof copy === "number") return fd;
  fd[Symbol.dispose]();
  return copy;
}

function fillStandardDescriptors(): void {
  for (let number = 0; number < 2; ) {
    const nothing = sys.open(-100, Path.of("/dev/null")!, 2, 0);
    if (typeof nothing === "number") return;
    number = nothing.number;
    if (number > 2) nothing[Symbol.dispose]();
    else nothing.release();
  }
}

/** Whether there has been a gap among those three */
function openPoll(): boolean {
  if (poll !== null) return false;
  const made = sys.newPoll(0o2000000);
  if (typeof made === "number") return (whyNot = made), false;
  const isLow = made.number < 3;
  poll = raised(made);
  return isLow;
}

let isCoarse = false;

/** Before a file can take the place of one of those three */
export function openPollFirst(): void {
  if (openPoll()) fillStandardDescriptors();
}

export function openPollAtStart(): int {
  isCoarse = isSwitchedOn("BUN_FEATURE_FLAG_DISABLE_EPOLL_PWAIT2");
  openPollFirst();
  return poll === null ? whyNot : 0;
}

function tell(how: Change, fd: Descriptor, events: u32, serial: u32): int {
  openPoll();
  if (poll === null) return whyNot;
  change[0] = events;
  change[1] = fd.number;
  change[2] = serial;
  return back(leaving(), sys.changePoll(poll, how, fd, change));
}

/** The owner of a descriptor that the loop waits for. */
export abstract class Watched extends Possession {
  /** What tells its events from those of an earlier owner of the same number. 0 while the kernel does not watch it. */
  private serial: u32 = 0;
  private events: u32 = 0;
  /** The kernel is yet to hear of it. */
  private isUntold = false;
  /** It has had the one event. */
  private isSpent = false;
  /** In terms of `loop.tick`. 0: never. */
  private deadline: u32 = 0;
  private isListed = false;
  /** Its owner has let go of it, and does not put off the end. */
  protected keepsDeadline = false;
  protected isParked = false;
  private ticksParked: u8 = 0;

  constructor(private fd: Descriptor | null) {
    super();
  }

  abandon(): void {
    this.dispose();
  }

  /** `events` is a hint: what counts is what the next system call says. */
  abstract ready(events: u32): void;

  timedOut(): void {}

  /** A text has got too long in the middle of what it did. */
  cutShort(): void {}

  /** Null once it is closed. */
  descriptor(): View<Descriptor> | null {
    return this.fd;
  }

  get isWatched(): boolean {
    return this.serial !== 0;
  }

  get isClosed(): boolean {
    return this.fd === null;
  }

  /** `Failed` and `HungUp` are reported whatever it asks for. */
  want(events: u32): int {
    const fd = this.fd;
    if (fd === null) return -9;
    if (this.serial !== 0 && events === this.events && events < Ready.Once) return 0;
    const isNew = this.serial === 0;
    if (isNew && this.ownedBy !== null && (this.enlist(), this.isForsaken)) return 0;
    return this.register(events, isNew);
  }

  private register(events: u32, isNew: boolean): int {
    const fd = this.fd;
    if (fd === null) return -9;
    const serial = isNew ? (lastSerial = (lastSerial % 4294967295) + 1) : this.serial;
    const mayWait = this.isUntold && (events & ~Ready.ToRead) === 0;
    const result = mayWait ? 0 : tell(isNew || this.isUntold ? Change.Add : Change.Modify, fd, events, serial);
    if (result < 0) return result;
    this.isUntold = mayWait;
    this.events = events;
    if (this.isSpent) loop.watching++;
    this.isSpent = false;
    if (!isNew) return 0;
    this.serial = serial;
    this.list();
    loop.watching++;
    return 0;
  }

  /** It may be over before the next wait. If not, `introduce` has to be called by then. */
  protected keepQuiet(): void {
    this.isUntold = true;
  }

  protected introduce(): int {
    const fd = this.fd, isDue = this.isUntold && this.serial !== 0;
    this.isUntold = false;
    return fd !== null && isDue ? tell(Change.Add, fd, this.events, this.serial) : 0;
  }

  /** So that it can have a deadline */
  protected list(): void {
    const number = this.fd!.number;
    extend<Watched | null>(watched, number + 1, null);
    watched[number] = this;
    this.isListed = true;
  }

  /** Until `want` is called again. */
  ignore(): void {
    const fd = this.fd;
    if (fd === null || this.serial === 0) return;
    if (!this.isUntold) tell(Change.Remove, fd, 0, 0);
    this.isUntold = false;
    this.serial = 0;
    if (!this.isSpent) loop.watching--;
    this.isSpent = false;
  }

  private unlist(): void {
    const fd = this.fd;
    this.ignore();
    if (fd === null || !this.isListed) return;
    this.expireAfter(0);
    watched[fd.number] = null;
    this.isListed = false;
  }

  /** They are told its number. */
  protected get isKnownToScripts(): boolean {
    return false;
  }

  /** Who has it is not told, and is left with something else that it hears nothing from. Whether it could be done. */
  static closeNumber(number: i32): boolean {
    const w = number >= 0 && number < watched.length ? watched[number] : null;
    if (w === null || !w.isKnownToScripts) return false;
    const instead = sys.newTimer(1, 0o4000);
    if (typeof instead === "number") return false;
    const wasWatched = w.isWatched;
    w.renew(instead);
    if (wasWatched) w.register(w.events, true);
    return true;
  }

  /** It only works once it is listed. 0: never. */
  setTimeout(seconds: u32): void {
    if (this.keepsDeadline) return;
    this.ticksParked = 0;
    this.expireAfter(seconds);
  }

  private expireAfter(seconds: u32): void {
    const deadline = seconds === 0 || !this.isListed ? 0 : tickAfter(seconds);
    if ((deadline === 0) !== (this.deadline === 0)) loop.timeouts += deadline === 0 ? -1 : 1;
    this.deadline = deadline;
  }

  /** It hears nothing until a moment has passed, or a descriptor is free. Then it gets `rested`. */
  protected rest(): void {
    this.want(0);
    resting.push(this);
    loop.retryAt = Math.min(loop.retryAt, now() + 10);
  }

  rested(): void {}

  /** The thread ends, and its descriptors are closed without a word. */
  static leaveAll(): void {
    for (const w of watched) w?.leftBehind();
  }

  leftBehind(): void {}

  /** Whether its descriptor is better spent on something else. */
  isDispensable(): boolean {
    return false;
  }

  /** There are no more descriptors: the oldest of those that only wait for their end get it now. */
  protected static makeRoom(): void {
    let oldest: Watched[] = [];
    for (const w of watched) {
      if (w === null || !w.keepsDeadline || (oldest.length > 0 && w.deadline > oldest[0].deadline) || !w.isDispensable()) continue;
      if (oldest.length > 0 && w.deadline < oldest[0].deadline) oldest = [];
      oldest.push(w);
    }
    for (const w of oldest.sort((a, b) => a.serial - b.serial).slice(0, 32)) if (w.isDispensable()) w.timedOut();
  }

  /** It does not read until a later turn has room for that. */
  protected park(): void {
    this.isParked = true;
    parked.push(this);
  }

  protected unparked(): void {}

  static unpark(): void {
    loop.budget = BUDGET;
    while (loop.budget > 0) {
      const w = parked.pop();
      if (w === undefined) return;
      if (w.isClosed) continue;
      loop.budget--;
      w.isParked = false;
      w.unparked();
    }
  }

  /** It is not the fault of the other side that nothing is read. */
  private putOffDeadline(): void {
    const fd = this.fd;
    if (fd === null || this.keepsDeadline || this.ticksParked >= MOST_TICKS_PARKED) return;
    if (sys.pollNumbers(new Int32Array([fd.number, ENDED]), 0) !== 0) return;
    this.ticksParked++;
    if (this.deadline !== 0) this.deadline = (this.deadline + 1) >>> 0;
  }

  static has(number: i32): boolean {
    return number >= 0 && number < watched.length && watched[number] !== null;
  }

  static count(isSought: (w: Watched) => boolean): int {
    return watched.filter(w => w !== null && isSought(w)).length;
  }

  release(): Descriptor | null {
    this.unlist();
    this.delist();
    const fd = this.fd;
    this.fd = null;
    return fd;
  }

  protected renew(fd: Own<Descriptor>): void {
    const { deadline, isListed } = this;
    this.unlist();
    const old = this.fd;
    this.fd = fd;
    old?.[Symbol.dispose]();
    if (isListed) this.list();
    this.deadline = deadline;
    if (deadline !== 0) loop.timeouts++;
  }

  protected dispose(): void {
    const since = leaving();
    this.release()?.[Symbol.dispose]();
    back(since, 0);
    if (loop.retryAt !== Infinity) loop.retryAt = 0;
  }

  static deliver(number: u32, serial: u32, events: u32): void {
    const w = number < watched.length ? watched[number] : null;
    if (w === null || w.serial !== serial) return;
    if (w.events >= Ready.Once && !w.isSpent) (w.isSpent = true), loop.watching--;
    if (loop.owners?.enter(w.ownedBy) === false) return;
    const isAway = loop.owners?.arrive(w.ownedBy) === true;
    if (!goesThrough(() => w.ready(events))) w.cutShort();
    if (isAway) loop.owners?.depart();
    loop.afterEvent?.run();
  }

  static sweep(): void {
    loop.sweptAt = now();
    loop.tick++;
    loop.isSweeping = true;
    for (const w of parked) w.putOffDeadline();
    for (let i = 0; loop.timeouts > 0 && i < watched.length; i++) {
      const w = watched[i];
      if (w === null || w.deadline === 0 || w.deadline > loop.tick) continue;
      w.expireAfter(0);
      if (loop.owners?.enter(w.ownedBy) === false) continue;
      if (!goesThrough(() => w.timedOut())) w.cutShort();
      loop.afterEvent?.run();
    }
    loop.isSweeping = false;
  }
}

const resting: Watched[] = [];
const parked: Watched[] = [];

export abstract class Task {
  abstract run(): void;

  /** In the place of `run`, if its owner has stopped */
  dropped(): void {}

  /** It has been posted, and is now among the tasks. */
  broughtIn(): void {}
}

class StopAgain extends Task {
  constructor(private readonly owner: Owner) {
    super();
  }

  run(): void {
    loop.owners?.stop(this.owner);
  }
}

class OnBehalf extends Task {
  constructor(
    private readonly task: Task,
    private readonly owner: Owner,
  ) {
    super();
  }

  run(): void {
    if (loop.owners?.enter(this.owner) === false) return this.task.dropped();
    const isAway = loop.owners?.arrive(this.owner) === true;
    this.task.run();
    if (isAway) loop.owners?.depart();
  }
}

let tasks: Task[] = [];

/** Before the loop waits again, unless `owner` has stopped by then. */
export function soon(task: Task, owner: Owner | null = currentOwner()): void {
  "use alone";
  "use first";
  tasks.push(owner === null ? task : new OnBehalf(task, owner));
}

const urgent: Task[] = [];

/** The same, but what a task asks for does not wait for the next round. */
export function rightAfter(task: Task, owner: Owner | null = currentOwner()): void {
  "use alone";
  "use first";
  urgent.push(owner === null ? task : new OnBehalf(task, owner));
}

const posted: Task[] = [];

/** As from another thread. It waits until no other task is left, and for the next turn after a number of such rounds. */
export function post(task: Task, owner: Owner | null = currentOwner()): void {
  "use alone";
  "use first";
  posted.push(owner === null ? task : new OnBehalf(task, owner));
  loop.isWoken = true;
}

function bringIn(): void {
  for (const task of posted.splice(0)) task.broughtIn(), urgent.push(task);
}

export function hasTasks(): boolean {
  return countOfTasks() > 0 || owesTurn || parked.length > 0;
}

export function countOfTasks(): int {
  return tasks.length + urgent.length + posted.length;
}

let owesTurn = false;

/** Something has been sent that is for this very loop to receive. */
export function oweTurn(): void {
  owesTurn = true;
}

let hurries = false;

/** There is nothing to wait for in it. */
export function takeTurn(): void {
  owesTurn = hurries = true;
}

const chores: Task[] = [];

/** Each time */
export function beforeWaiting(chore: Task): void {
  chores.push(chore);
}

/** Also before the process ends */
export function doChores(): void {
  loop.owners?.enter(null);
  for (const chore of chores) goesThrough(() => chore.run());
}

export function carryOut(task: Task): void {
  loop.owners?.enter(null);
  goesThrough(() => task.run());
  goesThrough(() => loop.afterEvent?.run());
}

/** From a task that stands for several */
export function atThisPoint(task: Task, owner: Owner): void {
  new OnBehalf(task, owner).run();
}

export function betweenTasks(): void {
  loop.afterEvent?.run();
  loop.owners?.enter(null);
}

export const enum Except {
  Nothing,
  WhatIsPosted,
  WhatIsSoon,
}

/** What it has run is not left in a register of the loop. */
export function runTasks(except: Except = Except.Nothing): void {
  "use no throw";
  "use noinline";
  loop.drains++;
  if (posted.length > 0 && except !== Except.WhatIsPosted) bringIn();
  if (tasks.length > 0 && except !== Except.WhatIsSoon) {
    const all = tasks;
    tasks = [];
    for (const task of all) carryOut(task);
  }
  for (let refills = 0; ; refills++) {
    while (urgent.length > 0) for (const task of urgent.splice(0)) carryOut(task);
    if (posted.length === 0 || refills === 8 || except === Except.WhatIsPosted) return;
    bringIn();
    goesThrough(() => loop.afterRound?.run());
  }
}

const time = new BigInt64Array(2);
/** NOSYS, PERM, NOTSUP, ACCES and FAULT: the kernel is old, or a filter is in the way. */
const NOT_HERE = [-38, -1, -95, -13, -14];

function collect(rows: Uint32Array, ms: number): int {
  if (poll === null) return 0;
  if (ms <= 0) return sys.poll(poll, rows, 0);
  if (isCoarse) return sys.poll(poll, rows, Math.ceil(ms) | 0);
  const whole = Math.floor(ms / 1000);
  time[0] = i64(whole);
  time[1] = i64(Math.floor((ms - whole * 1000) * 1e6));
  const count = sys.pollFor(poll, rows, time, 0, 8);
  if (count >= 0 || !NOT_HERE.includes(count)) return count;
  isCoarse = true;
  return collect(rows, ms);
}

/** Whoever goes through it has it for itself, so a turn within a turn cannot overwrite it. */
let spareRows: Uint32Array | null = null;

/** A turn in which nothing is received */
export function withoutLooking(otherwise: () => void): void {
  "use no throw";
  const hadTasks = countOfTasks() > 0;
  if (hadTasks) runTasks();
  doChores();
  if (!hadTasks) goesThrough(otherwise);
}

/** What comes back soon would have to wait. */
function untilTidying(free: number): number {
  const ms = free > 4 && !loop.isEnding && !isWithThreads() ? untilIdle(free) : -1;
  return ms < 0 || ms >= 16 || loop.errands === 0 ? ms : free > 32 ? 16 : -1;
}

/** The tasks that the caller sees to */
export const enum Leaves {
  None,
  New,
  All,
}

const CROWD = 128;
let countedAt: number = -1;

/** What a server makes for a request is dead before long. One that is busy does without the room that other programs take for their speed. */
export function expectCrowds(): void {
  if (countedAt >= 0) return;
  collectFirstAfter(4 << 20);
  countCrowd(Infinity);
}

function countCrowd(time: number): void {
  const isBusy = time - countedAt < 1000;
  if (isBusy) economize(6, 12 << 20);
  loop.asksAt = isBusy ? NEVER : loop.events + CROWD;
  countedAt = now();
}

/** One turn. It waits for at most `ms`, which is at most a second. */
export function wait(most: number, leaves: Leaves = Leaves.None): void {
  "use no throw";
  if (!goesThrough(() => waitOnce(most, leaves))) loop.isSweeping = false;
}

function waitOnce(most: number, leaves: Leaves): void {
  const hadTasks = countOfTasks() > 0;
  Watched.unpark();
  if (hadTasks && leaves !== Leaves.All) runTasks();
  loop.isAboutToWait = most > 0 && !hadTasks && !hurries;
  doChores();
  loop.isAboutToWait = false;
  const ms = Math.min(most, loop.driver?.beforePoll() ?? most);
  const due = Math.min(loop.timeouts > 0 ? loop.sweptAt + PERIOD : Infinity, loop.retryAt);
  const free = hadTasks || hurries || countOfTasks() + parked.length > 0 ? 0 : due - loop.second * 1000 > 2 * ms ? ms : Math.min(ms, due - now());
  const idle = untilTidying(free), patience = idle < 0 ? free : idle;
  owesTurn = hurries = loop.isWoken = false;
  loop.turns++;
  if (loop.watching + loop.timeouts + resting.length === 0) {
    if (patience > 0) sleep(patience);
    return idle < 0 ? undefined : tidyUp();
  }
  let rows = spareRows;
  spareRows = null;
  if (rows === null) rows = new Uint32Array(3 * 1024);
  const since = leaving(), count = collect(rows, patience);
  if (away.isMeasured) away.waiting += cycles() - since;
  loop.events = (loop.events + count) & 0x3fffffff;
  if (count === 0 && idle >= 0) tidyUp();
  const time = (loop.polledAt = now());
  loop.second = (time / 1000 + 1) >>> 0;
  if (loop.events >= loop.asksAt) countCrowd(time);
  for (let i = 0, at = 0; i < count && at + 3 <= rows.length; i++, at += 3) Watched.deliver(rows[at + 1], rows[at + 2], rows[at]);
  spareRows = rows;
  loop.driver?.afterPoll();
  if (time >= loop.sweptAt + PERIOD && !loop.isSweeping) Watched.sweep();
  if (time >= loop.retryAt) {
    loop.retryAt = Infinity;
    for (const w of resting.splice(0)) w.rested();
  }
  if (leaves === Leaves.None && countOfTasks() > 0) runTasks();
}
