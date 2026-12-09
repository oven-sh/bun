"use dough";
// What is hot is ordered from the compiler that waits. What it has made with care is kept under the digest of the module.
import { atOnce, getenv, loadForAll, processorsAtHand, sys, takesAdditions, writeNewFile } from "dough";
import { existsSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { Lines } from "../../bun/net/lines.ts";
import { claim } from "../../bun/net/processors.ts";
import * as E from "../index.ts";
import { allKnown, Body, Callers, canBraid, Census, goesFar, Kind, Known, knownAs, Module, partOf } from "./index.ts";
import { LONGER, LONGER_WITH_REFS } from "./index.ts";
import { countAtWork, isEquipped, isLoadedFor, looks, nextBatch, noteLoad, noteWork, othersWantPlaces, Place, placeOfLoop, Row, TESTED, Whole } from "./index.ts";

const tells = getenv("DOUGH_TELL") !== undefined;
/** For tests: all is ordered as soon as it has run, or before that if the number is odd, and the program waits. */
export const trial = Number(getenv("DOUGH_WASM_TRIAL") ?? getenv("DOUGH_TRIAL") ?? 0) | 0;
function setting(name: string, usual: number, inTrial: number): number {
  return trial > 0 ? inTrial : Number(getenv("DOUGH_WASM_" + name) ?? usual);
}
/** How often the interpreter has to ask until a compiler is engaged */
const WARM = setting("WARM", 25, 0);
/** In calls and rounds of loops: until a function is ordered, or fetched if it is there. */
const HOT = setting("HOT", 2000, 1 - (trial & 1));
/** And so many have to be saved for each byte: while they work, the compilers are in the way. Half as many from so many processors on. */
const FOR_A_BYTE = setting("BYTE", 20, 0);
const WITH_ROOM = 4;
/** What it costs to get from a braid to a copy or back, and how much longer the interpreter takes */
const WAY = setting("WAY", 1.3, 0);
const WITHOUT_A_BRAID = 10;
/** By which the worth has to grow if it has not been enough */
const GROWTH = 1.3;
/** If so much is done in copies, all that has a braid is ordered. */
const MOSTLY = setting("MOSTLY", 0.6, Infinity);
/** Workers that have nothing to do make what has a braid and has done so much. */
const AHEAD = setting("AHEAD", 0, (trial & 256) === 0 ? Infinity : 0);
/** By which what is long goes ahead: others wait for it. */
const FOR_THE_LONG = setting("FOR_LONG", 4, 1);
/** What the interpreter has counted is looked at in one of so many choices. */
const THOROUGH = 16;
/** Of the whole, in bytes in a millisecond. It is not ordered before the program has run for as long as it takes. */
const RATE = setting("RATE", 300, Infinity);
const WORTH_FETCHING = setting("FETCH", 200, 1 - (trial & 1));
/** In bytes of code: of the first batch of a worker, and of the largest. */
const FIRST_BATCH = setting("FIRST", 1500, 50 * trial);
const LAST_BATCH = setting("LAST", 24000, 50 * trial);
/** The most that may be waiting if a batch is to be made with care. That is of no use to code about objects. */
const WITH_CARE = setting("CARE", 40000, 0);
/** What is as long and made with care is also made in haste, if nothing else is to be done. */
const LONG = setting("LONG", 5000, (trial & 4) === 0 ? Infinity : 0);
/** In milliseconds: from one look to the next, in a loop that no copy can begin at, and without news until the whole is ordered. */
const PULSE = setting("PULSE", 1, 0);
const PATIENCE = setting("PATIENCE", 20, 0);
const CALM = setting("CALM", 300, Infinity);
/** Of work, when the interpreter does not ask */
const PAUSE = 4;
const LAZY_PAUSE = 16;
const LONG_PAUSE = 100;
/** Braids do not count. After a pause so many calls and rounds are looked at, each of which stands for many. */
const CENSUS = setting("CENSUS", 256, (trial & 16) === 0 ? 3 : 1 << 30) | 0;
const WEIGHT = setting("WEIGHT", 700, 1);
/** The way from a copy to a braid is long. So a copy waits until so much of what it can get to has copies. */
const ENOUGH = setting("ENOUGH", 0.9, (trial & 32) / 64);
/** What a census that finds something counts for `WARM` */
const AS_LOOKS = 10;
/** So many times as long as it takes to look for what is hot passes until the next look. */
const SPARING = setting("SPARING", 30, 0);
const TUNING = "\t--tune=" + (getenv("DOUGH_WASM_TUNE") ?? "");
const MOST_WHOLES = 8;
const MOST_ENGAGED = 1000;

function tell(what: string): void {
  if (tells) console.error("wasm: " + performance.now().toFixed(0) + " ms: " + what);
}

function load(path: string): boolean {
  const began = performance.now(), name = path.slice(path.lastIndexOf("/") + 1), digest = name.slice(0, 64);
  const number = atOnce<int>(() => {
    const it = loadForAll(path);
    if (it >= 0) noteLoad(it >>> 0, digest);
    return it;
  });
  E.modules.areTiered ||= number >= 0;
  if (number >= 0) knownAs(digest).catchUp();
  else if (takesAdditions()) E.remove(path);
  tell((number >= 0 ? "loaded " : "refused ") + name + " in " + (performance.now() - began).toFixed(1));
  return number >= 0;
}

function baseOf(digest: string, isFar: boolean = goesFar()): string {
  return E.placeOfModules() + (isFar ? "/" : "/" + TESTED + "/") + digest;
}

const sought = new Set<string>();

export function loadKept(digest: string): void {
  if (E.placeOfModules() === "" || sought.has(digest)) return;
  sought.add(digest);
  if (isLoadedFor(digest)) knownAs(digest).catchUp();
  else if (E.isIntact(baseOf(digest) + ".so")) load(baseOf(digest) + ".so");
}

let processors = 0;
let mostWorkers = 0;

class Worker {
  /** What it is making, or "". */
  batch = "";
  /** What is lost if it fails */
  items: string[] = [];
  customer: Customer | null = null;
  size: number = FIRST_BATCH;
  constructor(
    readonly lines: Lines,
    readonly place: Place,
  ) {}

  close(): void {
    this.lines.close();
    this.place.leave();
  }
}

let workers: Worker[] = [];
let engaged = 0;
let busy = 0;
let orderedAt: number = 0;

function idleWorker(): Worker | null {
  mostWorkers ||= Math.min(Math.max((processors ||= processorsAtHand()) - 1, 1), 6);
  const found = workers.find(w => w.batch === "");
  if (found !== undefined || workers.length >= mostWorkers || engaged >= MOST_ENGAGED) return found ?? null;
  const place = Place.among(Math.min(Math.max(processors - countAtWork(), 1), mostWorkers));
  if (place === null) return null;
  engaged++;
  const lines = E.toCompiler(E.placeOfModules(), mostWorkers);
  if (lines === null) return place.leave(), null;
  lines.send("\t--module\t--claim=" + claim() + TUNING + (trial > 0 ? "\t--wait" : ""));
  return workers[workers.push(new Worker(lines, place)) - 1];
}

function receive(waits: boolean): void {
  for (const w of workers.slice()) {
    if (!w.place.keep() && w.batch === "") w.close();
    const said = w.batch === "" ? null : w.lines.next(waits);
    if (w.batch === "" || (said === null && !w.lines.isClosed)) continue;
    const made = w.batch + ".so";
    w.batch = "";
    busy--;
    if ((said?.startsWith("+") === true && !load(made)) || said?.endsWith(".") !== false) w.close();
    if (said?.startsWith("!") === true) w.customer!.takeBack(w.items);
    else w.customer!.writeOff(w.items);
    E.remove(made);
  }
  workers = workers.filter(w => !w.lines.isClosed);
}

function dismiss(): void {
  for (const w of workers.splice(0)) w.close();
  busy = 0;
}

function replace(path: string, write: (scratch: string) => void): void {
  const scratch = path + "." + sys.processNumber() + "." + nextBatch();
  E.remove(scratch);
  write(scratch);
  renameSync(scratch, path);
}

/** Of all that has run, now or before. */
function orderWhole(row: Row, base: string): void {
  if (E.isBeingMade(base) || !row.turn(Whole.IsDue, false)) return;
  const before = E.linesIn(base + ".used"), count = Number(before.shift() ?? 0);
  if (!(count < MOST_WHOLES)) return;
  const used = new Set<int>(before.map<int>(n => Number(n) | 0));
  row.addUsed(used);
  if (used.size === before.length && E.isIntact(base + ".so")) return;
  replace(base + ".used", scratch => writeNewFile(scratch, [count + 1, ...used].join("\n")));
  using compiler = E.toCompiler(E.placeOfModules());
  if (compiler !== null) writeFileSync(base + ".so.busy", "");
  compiler?.send(base + ".so\t--whole-module=" + base + "\t--claim=" + claim() + TUNING);
  row.turn(Whole.IsAwaited, true);
  tell("ordered the whole: " + used.size + " functions");
}

/** From one census to the next. It is doubled while nothing new is found, or nobody has time for it. */
let pauseForBraids = Infinity;
let censusAt: number = 0;
let weight = WEIGHT;

const enum Stage {
  Unknown,
  Sought,
  Hot,
  Ordered,
  /** It cannot be made. */
  Lost,
}

class Customer {
  private readonly base: string;
  private readonly module: Module;
  private hasLeftBytes = false;
  /** By function */
  private readonly stages: Uint8Array;
  private readonly partsTried = new Set<int>();
  /** The loops that have been asked for by name, and where the interpreter has been lately */
  private readonly loops = new Set<i32>();
  private readonly lastRounds: Uint32Array;
  private readonly isCalled: Uint8Array;
  /** The last function in which a census has found it, if possible one that has a copy */
  private seen: int = -1;
  private seenIn: Module;
  private readonly row: Row;
  /** What other isolates have ordered */
  private readonly awaited: u32[] = [];
  private readonly isNoted: Uint8Array;
  private lingersIn: int = -1;
  private lingersSince: number = 0;
  private looks = 0;
  private notBefore: number = 0;
  private newsAt: number = 0;
  private wholeAt: number = 0;
  private readonly since: number = performance.now();
  private readonly census: Census;
  /** Those to which braids are to yield, and until that is so what they can get to */
  private readonly isChosen: Uint8Array;
  private readonly companies = new Map<u32, Gc<u32[]>>();
  private readonly isComplete: Uint8Array;
  /** JavaScript is not to call its copy before it is chosen. */
  private readonly isEarly: Uint8Array;
  private readonly isExported: Uint8Array;
  private readonly braided: u32[] = [];
  private aheadAt: number = 0;
  private readonly notBelow: Float64Array;
  private readonly marks: Uint32Array;
  private mark: u32 = 0;
  private queue: u32[] = [];
  private noRoomUntil: number = 0;
  private takesAll = false;
  private choices = 0;
  /** Of what a census sees */
  private inCopies: number = 0;
  private restAt: number = 0;
  private pause: number = PAUSE;
  private stamp: string;
  private hasNews = false;

  constructor(readonly known: Known) {
    this.base = baseOf(known.digest);
    this.module = this.seenIn = known.modules[0];
    this.stages = new Uint8Array(this.module.funcs.length);
    this.isCalled = new Uint8Array(this.module.funcs.length);
    this.isChosen = new Uint8Array(this.module.funcs.length);
    this.isComplete = new Uint8Array(this.module.funcs.length);
    this.isEarly = new Uint8Array(this.module.funcs.length);
    this.isExported = new Uint8Array(this.module.funcs.length);
    for (const e of this.module.exports) if (e.kind === Kind.Func) this.isExported[e.index] = 1;
    this.notBelow = new Float64Array(this.module.funcs.length);
    this.notBelow.fill(HOT);
    this.marks = new Uint32Array(this.module.funcs.length);
    this.census = new Census(this.module.funcs.length);
    this.lastRounds = new Uint32Array(this.module.funcs.length);
    this.stamp = E.stampOf(this.base + ".so");
    this.row = Row.of(known.digest, goesFar(), this.module.funcs.length);
    this.isNoted = new Uint8Array(this.module.funcs.length);
    for (const func of known.calls.keys()) this.isChosen[func] = 1;
    known.callersOf = func => this.callersOf(func);
    known.receive = (funcs, isBatch, isPart) => this.accept(funcs, isBatch, isPart);
  }

  private accept(funcs: u32[], isBatch: boolean, isPart: boolean): void {
    if (isBatch) for (const func of funcs) this.stages[func] = Stage.Ordered;
    this.takesAll = !isBatch && !isPart;
    this.known.take(funcs, funcs.length > 0);
    this.takesAll = false;
  }

  /** It has not been seen to begin. */
  private goesRound(func: u32): boolean {
    return this.lastRounds[func] !== 0 && this.isCalled[func] === 0;
  }

  private callersOf(func: u32): Callers {
    if (this.takesAll) this.companies.delete(func);
    if (this.takesAll || this.stages[func] < Stage.Ordered) this.isChosen[func] = 1;
    if (this.isChosen[func] === 0) return this.isEarly[func] !== 0 ? Callers.Copies : Callers.AllButBraids;
    return this.isReady(func) ? Callers.All : Callers.Copies;
  }

  private isReady(func: u32): boolean {
    const company = this.companies.get(func);
    if (company === undefined) return true;
    let [done, all] = [0, 0];
    for (const f of company) {
      if (this.stages[f] !== Stage.Lost) all += this.workIn(f);
      if (this.known.calls.has(f)) done += this.workIn(f);
    }
    if (done < ENOUGH * all) return false;
    for (const f of company) this.isComplete[f] = 1;
    return this.companies.delete(func);
  }

  private bodyOf(func: u32): Body {
    return this.seenIn.bodies[func - (this.module.funcs.length - this.module.bodies.length)];
  }

  private lacks(func: u32): boolean {
    return this.stages[func] < Stage.Ordered && !this.known.calls.has(func) && !this.known.refused.has(func);
  }

  private priceOf(func: u32): number {
    const body = this.bodyOf(func);
    return canBraid() ? (FOR_A_BYTE * (body.end - body.start)) / ((processors ||= processorsAtHand()) < WITH_ROOM ? 1 : 2) : 0;
  }

  /** What would have been saved so far, if it had been a copy with all that it calls */
  private worthOf(func: u32): number {
    if (!canBraid() || trial > 0) return this.workIn(func);
    const body = this.bodyOf(func), { within, byBraids, byOthers } = this.census;
    const more = body.isPlainForGood ? WITHOUT_A_BRAID * this.workIn(func) : 0;
    return (body.hasRefs ? LONGER_WITH_REFS : LONGER) * within[func] + WAY * (byOthers[func] - byBraids[func]) + more;
  }

  /** Nothing if it costs too much */
  private companyOf(func: u32, means: number): u32[] | null {
    const all: u32[] = [func], mark = ++this.mark;
    this.marks[func] = mark;
    for (let i = 0; i < all.length; i++) {
      if (this.lacks(all[i]) && (means -= this.priceOf(all[i])) < 0) return null;
      if (i > 0 && this.isComplete[all[i]] !== 0) continue;
      for (const g of this.bodyOf(all[i]).callees) {
        if (this.marks[g] === mark) continue;
        this.marks[g] = mark;
        if (this.stages[g] === Stage.Ordered || this.workIn(g) >= HOT) all.push(g);
      }
    }
    return all;
  }

  private workIn(func: u32): number {
    let sum = 0;
    for (const m of this.known.modules) sum += m.work[func];
    return sum;
  }

  private leaveBytes(): void {
    if (this.hasLeftBytes) return;
    if (!existsSync(this.base.slice(0, -65))) ifPossible(() => mkdirSync(this.base.slice(0, -65), 0o700));
    if (!existsSync(this.base + ".wasm")) replace(this.base + ".wasm", scratch => writeNewFile(scratch, this.module.bytes));
    this.hasLeftBytes = true;
  }

  private send(w: Worker, items: string[]): void {
    const all = [...this.queue, ...items.map<u32>(item => parseInt(item) >>> 0)].map(func => this.bodyOf(func));
    const size = (some: Body[]): number => some.reduce<number>((sum, b) => sum + b.end - b.start, 0);
    const isHasty = trial > 0 ? this.orders++ % 2 === 0 : size(all) > WITH_CARE || 2 * size(all.filter(b => b.hasRefs)) > size(all);
    const isLong = !isHasty && !this.known.calls.has(parseInt(items[0]) >>> 0) && size(all.slice(this.queue.length)) >= LONG, gap = items.map(item => String(parseInt(item)));
    if (isLong && (trial & 8) !== 0) this.post(w, gap, "stopgap");
    if (w.lines.isClosed) return this.writeOff(items);
    this.post(w, items, isHasty ? "haste" : "care");
    if (isLong) [this.long, this.longAt] = [gap, orderedAt];
  }

  private orders = 0;
  private long: string[] = [];
  private longAt: number = 0;

  private fillTheGap(now: number): void {
    const w = this.long.length > 0 && this.queue.length === 0 && (trial > 0 || now - this.longAt < 3 * PAUSE) ? idleWorker() : null;
    if (w !== null) this.post(w, this.long.splice(0), "stopgap");
  }

  private post(w: Worker, items: string[], manner: string): void {
    const number = nextBatch();
    this.leaveBytes();
    w.batch = this.base + "." + sys.processNumber() + "." + number;
    w.items = manner === "stopgap" ? [] : items.slice();
    w.customer = this;
    busy++;
    orderedAt = performance.now();
    w.lines.send([w.batch, String(this.row.slot), manner, claim(), ...items].join("\t"));
    tell("ordered " + number + ": " + items.length + " functions, " + items.slice(0, 8).join());
    if (trial > 0) receive(true);
  }

  /** The compiler has had no room. */
  takeBack(items: string[]): void {
    for (const item of items) this.queue.push(parseInt(item) >>> 0);
    for (const item of items) this.row.giveUp(parseInt(item) >>> 0);
    mostWorkers = Math.max(mostWorkers - 1, 1);
    this.noRoomUntil = performance.now() + LONG_PAUSE;
  }

  writeOff(items: string[]): void {
    for (const func of items.map<u32>(item => parseInt(item) >>> 0)) if (!this.known.calls.has(func)) this.stages[func] = Stage.Lost;
  }

  private fetch(body: Body): boolean {
    const part = partOf(this.module, body);
    if (this.partsTried.has(part)) return false;
    this.partsTried.add(part);
    return E.isIntact(this.base + ".part" + part) && load(this.base + ".part" + part);
  }

  private choose(now: number): void {
    const worthy: u32[] = [], seen = this.census.takeSeen(), looksAtAll = !canBraid() || trial > 0 || this.choices++ % THOROUGH === 0;
    for (const func of looksAtAll ? this.module.bodies.map<u32>(b => b.index) : seen) {
      if (this.isChosen[func] !== 0) continue;
      if (this.stages[func] === Stage.Unknown && this.workIn(func) >= WORTH_FETCHING) {
        this.stages[func] = Stage.Sought;
        if (this.lacks(func) && this.fetch(this.bodyOf(func))) this.hasNews = true;
      }
      if (this.stages[func] === Stage.Sought && this.workIn(func) >= HOT) {
        this.stages[func] = Stage.Hot;
        if (this.lacks(func)) [this.hasNews, this.newsAt] = [true, now];
      }
      const isPossible = this.stages[func] !== Stage.Unknown && this.stages[func] !== Stage.Lost;
      if (isPossible && this.worthOf(func) >= this.notBelow[func]) worthy.push(func);
    }
    const promoted: u32[] = [];
    for (const func of worthy.sort((a, b) => this.worthOf(b) - this.worthOf(a))) {
      const company = this.companyOf(func, this.worthOf(func) - HOT);
      this.notBelow[func] = GROWTH * this.worthOf(func);
      if (company === null) continue;
      if ((trial & 128) === 0 || func % 3 !== 0) this.isChosen[func] = 1;
      if (this.stages[func] === Stage.Ordered && this.known.calls.has(func)) promoted.push(func);
      for (const f of company.filter(f => this.lacks(f))) {
        this.stages[f] = Stage.Ordered;
        this.queue.push(f);
      }
      if (tells) tell("chose " + func + ", worth " + this.worthOf(func).toFixed(0) + ", with " + (company.length - 1) + " more");
      if (canBraid()) this.companies.set(func, company);
    }
    this.known.take(promoted, false);
  }

  /** What is left is mostly called by copies, and a census is slow to find it. */
  private chooseTheRest(now: number): void {
    this.restAt = now + LONG_PAUSE;
    for (const { index } of this.seenIn.bodies.filter(b => b.isBraided && this.lacks(b.index))) {
      this.stages[index] = Stage.Ordered;
      this.isChosen[index] = 1;
      this.queue.push(index);
    }
    const promoted = [...this.known.calls.keys()].filter(func => this.isChosen[func] === 0);
    for (const func of promoted) this.isChosen[func] = 1;
    this.known.take(promoted, false);
  }

  private chooseAhead(now: number): void {
    if (now < this.aheadAt || AHEAD === Infinity || (trial === 0 && processors < WITH_ROOM) || engaged === 0 || busy >= mostWorkers) return;
    this.aheadAt = now + 2 * PAUSE;
    const means = this.means(now);
    for (const m of this.known.modules) this.braided.push(...m.braided.splice(0));
    for (const func of this.braided.splice(0)) {
      if (!this.lacks(func)) continue;
      if (this.workIn(func) < AHEAD || this.priceOf(func) > means) {
        this.braided.push(func);
        continue;
      }
      this.stages[func] = Stage.Ordered;
      this.isEarly[func] = this.isExported[func];
      this.queue.push(func);
    }
    if (this.queue.length > 0) tell("ahead: " + this.queue.length);
  }

  /** What would have been saved so far, if all were copies */
  private means(now: number): number {
    return ((this.module.hasStructs ? LONGER_WITH_REFS : LONGER) * (now - this.since) * CENSUS * WEIGHT) / PAUSE;
  }

  private rankOf(func: u32): number {
    const body = this.bodyOf(func);
    return this.workIn(func) * (body.end - body.start >= LONG ? FOR_THE_LONG : 1);
  }

  private leaveToOthers(): void {
    const all = [...this.queue.splice(0), ...this.awaited.splice(0)];
    for (const func of all) if (!this.known.calls.has(func)) (this.row.isClaimed(func) ? this.awaited : this.queue).push(func);
  }

  /** The hottest first */
  private order(now: number): void {
    if (this.queue.length === 0) this.chooseAhead(now);
    if (this.row.isShared) this.leaveToOthers();
    while (this.queue.length > 0 && now >= this.noRoomUntil) {
      const w = idleWorker(), items: string[] = [];
      if (w === null) return;
      this.queue.sort((a, b) => this.rankOf(a) - this.rankOf(b));
      for (let size = 0; this.queue.length > 0; ) {
        const next = this.bodyOf(this.queue[this.queue.length - 1]);
        if (size > 0 && size + next.end - next.start > w.size) break;
        this.queue.pop();
        if (!this.row.claims(next.index)) {
          this.awaited.push(next.index);
          continue;
        }
        size += next.end - next.start + 40;
        items.push(next.index + ((trial & 2) !== 0 || this.goesRound(next.index) ? "@" : ""));
      }
      if (items.length === 0) return;
      w.size = Math.min(2 * w.size, LAST_BATCH);
      this.newsAt = now;
      this.hasNews = true;
      this.send(w, items);
    }
    this.fillTheGap(now);
  }

  private isYielded(func: u32): boolean {
    return this.isChosen[func] !== 0 && this.known.calls.has(func);
  }

  /** The function has a copy, and goes on without. */
  private helpOut(func: u32, place: i32, now: number): void {
    if (place === 0 || !this.isYielded(func) || workers.some(w => w.batch !== "" && w.items.includes(func + "@"))) return void (this.lingersIn = -1);
    if (this.lingersIn !== func) this.lingersSince = now;
    this.lingersIn = func;
    const w = now - this.lingersSince < PATIENCE || this.loops.has(place) || !this.isReady(func) ? null : idleWorker();
    if (w === null || !this.row.claimsLoop(place)) return;
    this.loops.add(place);
    this.send(w, [func + "@" + place]);
  }

  private takeWhole(): void {
    if (!this.row.is(Whole.IsAwaited) || E.isBeingMade(this.base) || !this.row.turn(Whole.IsAwaited, false)) return;
    if (E.stampOf(this.base + ".so") === this.stamp || !E.isIntact(this.base + ".so")) return;
    this.stamp = E.stampOf(this.base + ".so");
    const apart = this.base + "." + sys.processNumber() + "." + nextBatch() + ".so";
    symlinkSync(this.base + ".so", apart);
    load(apart);
    E.remove(apart);
  }

  note(module: Module, func: u32, round: u32, base: u32, isByOthers: boolean): void {
    this.seenIn = module;
    this.census.note(module, func, round === 0, base, isByOthers, weight);
    if (this.isChosen[func] === 0) pauseForBraids = Math.min(pauseForBraids, this.pause);
    if (round === 0) this.isCalled[func] = 1;
    this.lastRounds[func] = round;
    if (this.seen < 0 || this.isYielded(func) || !this.isYielded(this.seen >>> 0)) this.seen = func;
  }

  look(module: Module, func: u32, round: u32, weight: int): void {
    if (round !== 0) this.lastRounds[func] = round;
    if ((this.looks += weight) < WARM && this.known.calls.size === 0) return;
    const now = performance.now();
    if (now < this.notBefore) return;
    loadKept(this.known.digest);
    this.hasNews ||= this.known.calls.size === 0;
    if (engaged === 0 && this.hasNews && idleWorker() !== null) orderedAt = now;
    receive(false);
    this.known.catchUp();
    const began = performance.now();
    this.choose(now);
    this.notBefore = began + Math.max(PULSE, SPARING * (performance.now() - began));
    this.helpOut(func, round === 0 ? 0 : placeOfLoop(module, func, round), now);
    this.order(now);
    if (!this.hasNews || E.modules.pause <= (busy > 0 ? PAUSE : LONG_PAUSE)) return;
    E.modules.pause = PAUSE;
    E.askForModules();
  }

  /** In how many ms it wants to look again */
  lookOut(): number {
    const now = performance.now(), seen = this.seen;
    this.seen = -1;
    if (isEquipped()) this.known.catchUp();
    const inBraids = this.census.end();
    const byCopies = inBraids > 0 || this.known.calls.size > 0 ? looks.byCopies : 0;
    if (byCopies + inBraids > 0) this.inCopies += (byCopies / (byCopies + inBraids) - this.inCopies) / 8;
    this.pause = Math.min(Math.max((now - this.since) / 20, PAUSE), LAZY_PAUSE);
    if (seen >= 0) this.look(this.seenIn, seen >>> 0, this.lastRounds[seen], AS_LOOKS);
    if (this.inCopies >= MOSTLY && this.queue.length === 0 && now >= this.restAt) this.chooseTheRest(now);
    this.order(now);
    if (now >= this.wholeAt) this.seeToWhole(now);
    if (busy > 0 || this.queue.length + this.awaited.length > 0) return PAUSE;
    return this.hasNews || this.row.is(Whole.IsAwaited) || workers.length > 0 ? LONG_PAUSE : Infinity;
  }

  private seeToWhole(now: number): void {
    this.wholeAt = now + LONG_PAUSE / 2;
    this.takeWhole();
    if (this.hasNews && this.hasLeftBytes && !takesAdditions()) this.tellOthers();
    if (!this.hasNews || busy > 0 || now - this.since <= CALM) return;
    const size = this.module.bodies.reduce<number>((sum, b) => (this.workIn(b.index) > 0 ? sum + b.end - b.start : sum), 0);
    const isCalm = now - (this.newsAt ||= now) > CALM;
    if (now - this.since > (isCalm ? 0 : 2 * CALM) + size / RATE) this.orderWhole();
  }

  /** A worker may be ended at any time. */
  private tellOthers(): void {
    for (const { index } of this.module.bodies) {
      if (this.isNoted[index] !== 0 || this.workIn(index) === 0) continue;
      this.isNoted[index] = 1;
      this.row.noteUsed(index);
      this.row.turn(Whole.IsDue, true);
    }
  }

  orderWhole(): void {
    if (!this.hasNews || E.isBeingMade(this.base)) return;
    this.hasNews = false;
    this.leaveBytes();
    this.tellOthers();
    orderWhole(this.row, this.base);
  }
}

const customers = new Map<Known, Customer>();

/** The files are in a directory that others can change. */
function ifPossible(act: () => void): void {
  try {
    act();
  } catch {}
}

let latest: Customer | null = null;

function customerFor(module: Module): Customer {
  const known = allKnown[module.known];
  if (latest?.known === known) return latest;
  if (!customers.has(known)) {
    if (isEquipped()) loadKept(known.digest);
    customers.set(known, new Customer(known));
  }
  return (latest = customers.get(known)!);
}

export function lookAround(module: Module, func: u32, round: u32): void {
  if (trial > 0 && module.known > 40 && module.bytes.length < 400) return;
  ifPossible(() => customerFor(module).look(module, func, round, 1));
}

export function noteSeen(module: Module, func: u32, round: u32, base: u32, isByOthers: boolean): void {
  module.work[func] += weight;
  customerFor(module).note(module, func, round, base, isByOthers);
  if (trial > 0) lookAround(module, func, round);
}

export function noteBraid(): void {
  pauseForBraids = pauseForBraids === Infinity ? PAUSE : Math.min(pauseForBraids, LAZY_PAUSE);
  if (E.modules.pause <= pauseForBraids || E.placeOfModules() === "") return;
  E.modules.pause = pauseForBraids;
  E.modules.census = CENSUS;
  E.askForModules();
}

E.modules.look = () => {
  if (E.placeOfModules() === "") return void (E.modules.pause = Infinity);
  noteWork();
  let pause = pauseForBraids;
  const since = performance.now() - censusAt;
  if (since + PAUSE > pause || trial > 0) {
    E.modules.census = CENSUS;
    weight = WEIGHT * Math.max(Math.min(since, pause) / PAUSE, 1);
    censusAt += since;
    pauseForBraids = pause < LONG_PAUSE ? 2 * pause : pause;
  }
  ifPossible(() => receive(false));
  for (const each of customers.values()) ifPossible(() => void (pause = Math.min(pause, each.lookOut())));
  looks.byCopies = 0;
  if (busy === 0 && (performance.now() - orderedAt > CALM || othersWantPlaces())) dismiss();
  E.modules.pause = pause;
};

E.modules.end = () => {
  dismiss();
  if ((trial !== 0 && (trial & 8) === 0) || E.placeOfModules() === "") return;
  for (const each of customers.values()) ifPossible(() => each.orderWhole());
  const due = takesAdditions() ? Row.all().filter(row => row.is(Whole.IsDue)) : [];
  for (const row of due) ifPossible(() => orderWhole(row, baseOf(row.digest, row.isFar)));
};
