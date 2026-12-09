"use dough";
// Finds the copies that engine/aot-wasm.ts has compiled.
import { aimAt, getenv, isAimedAt, isAsked, takesAdditions, takeUpAddition, windowOf, writeNewFile } from "dough";
import { existsSync } from "node:fs";
import { hexText } from "../../bun/simd/hex.ts";
import * as E from "../index.ts";
import { callOut, canBraid, decode, DEPTH, digestOfModule, Func, Instance, Instances, interpret, loadKept, lookAround, machine, Machine, Module, Checkers } from "./index.ts";
import { begin, canGoFar, canSuspend, countLoads, EXIT, loadFor, noteSeen, Op, placeIn, Ranks, tooDeep, Trap, trial } from "./index.ts";
import type { Call } from "./index.ts";

/** The compiler replaces these three. */
function nativeCall(i: int): Call | null {
  "use replaceable";
  return null;
}

/** A line for each module: the digest, and the functions in the order of their copies, each with the loops at which its copy can begin. */
function knownModules(i: int): string | null {
  "use replaceable";
  return null;
}

/** The function with that place in the line goes where copies in other additions look for it. */
function fillSlotInModule(i: i32): void {
  "use replaceable";
}

export function viaRegisters(f: Func, a: u64, b: u64, c: u64, d: u64): u64 {
  return roundabout(f, a, b, c, d);
}

export function roundabout(f: Func, a: u64, b: u64, c: u64, d: u64): u64 {
  "use noinline";
  const m = machine(), at = m.top;
  if (at > DEPTH) tooDeep();
  const R = windowOf(m.words, at);
  R.set(0, a);
  R.set(1, b);
  R.set(2, c);
  R.set(3, d);
  try {
    if (f.entry !== 0 && f.call === viaRegisters) {
      m.leave(at + f.type.link + 1);
      m.waysOut = (m.waysOut + 1) >>> 0;
      begin(m, f, at);
    } else callOut(m, f, at);
  } finally {
    m.leave(at);
  }
  return R.get(0);
}

const OUTSIDE = new Trap("Out of bounds memory access");

function aimAnew(instance: Instance): void {
  "use cold";
  if (instance.memory.isFar) aimAt(instance.view, OUTSIDE);
}

/** Just before a copy is called */
export function aim(instance: Instance): void {
  "use inline";
  if (!isAimedAt(instance.view, false)) aimAnew(instance);
}

function enter(call: Call, f: Func, m: Machine, at: u32): void {
  "use inline";
  const R = windowOf(m.words, at), top = m.top, isBrief = f.type.isBrief, back = R.get(f.type.link);
  if (!isBrief) m.leave(at);
  aim(f.instance!);
  try {
    R.set(0, call(f, R.get(0), R.get(1), R.get(2), R.get(3)));
  } catch (e) {
    R.set(f.type.link, back);
    throw e;
  }
  if (!isBrief) m.leave(top);
}

export function interpretInstead(instance: Instance, func: u32, at: u32): void {
  try {
    interpret(instance.machine, instance.funcs[func], at, true);
  } finally {
    instance.machine.leave(at);
  }
}

/** The way from the interpreter to a copy */
export function entered(instance: Instance, at: u32, func: u32): void {
  if (at > DEPTH) tooDeep();
  const f = instance.funcs[func];
  if (f.call === viaRegisters) withdraw(f);
  enter(f.call, f, instance.machine, at);
}

/** In ns: the ways from a braid to a copy and from a copy to a braid, and back. And how much longer a braid takes. */
const WAY_IN = Number(getenv("DOUGH_WASM_IN") ?? 30);
const WAY_OUT = 30;
export const LONGER = Number(getenv("DOUGH_WASM_LONGER") ?? 0.3);
export const LONGER_WITH_REFS = Number(getenv("DOUGH_WASM_LONGER_REFS") ?? 0.9);
const SAMPLES = 8;
const OFTEN = 16;
const SELDOM = 4096;
const MOST_TRIALS = 4;
let period: i32 = OFTEN;
let toReadClock = Infinity;

export function enteredOnTrial(instance: Instance, at: u32, func: u32): void {
  "use cold";
  const m = instance.machine, before = m.waysOut, rehearsed = performance.now(), began = performance.now();
  m.untilTimed = period;
  entered(instance, at, func);
  const took = performance.now() - began;
  toReadClock = Math.min(toReadClock, began - rehearsed);
  if (instance.module.known >= 0) allKnown[instance.module.known].judge(instance.module, func, 1e6 * (took - toReadClock), (m.waysOut - before) >>> 0);
}

/** Of a copy, by those that are no copies */
class Trial {
  count = 0;
  worth: number = 0;
  most: number = -Infinity;
  hasLeft = false;
  lost = 0;
}

/** Where in the module the loop is whose head is at `pc`, or 0. */
export function placeOfLoop(module: Module, func: u32, pc: u32): i32 {
  const rounds = module.bodies[func - (module.funcs.length - module.bodies.length)].rounds;
  for (let i = 0; i + 1 < rounds.length; i += 2) if (rounds[i] === pc) return rounds[i + 1] | 0;
  return 0;
}

/** A copy goes on from the head of a loop, and returns. */
export function takenOver(instance: Instance, at: u32, func: u32, pc: u32): void {
  "use noinline";
  if (at > DEPTH) tooDeep();
  const m = instance.machine, f = instance.funcs[func];
  m.again = placeOfLoop(instance.module, func, pc);
  m.from = at;
  m.leave(at + f.type.link + 1);
  enter(allKnown[instance.module.known].takers.get(m.again)!, f, m, at);
}

/** Who calls a copy */
export const enum Callers {
  /** by number, for now */
  Copies,
  AllButBraids,
  All,
}

/** Of the modules that have the same bytes. */
export class Known {
  /** By function */
  readonly calls = new Map<u32, Call>();
  readonly slots = new Map<u32, u16>();
  /** By loop */
  readonly takers = new Map<i32, Call>();
  readonly refused = new Set<u32>();
  /** Those whose copy has been made in haste, while another is made with care */
  readonly stopgaps = new Set<u32>();
  needsFar = false;
  private ranks: Ranks | null = null;
  readonly modules: Module[] = [];
  readonly instances = new Instances();

  constructor(
    readonly digest: string,
    readonly number: int,
  ) {}

  private tell(module: Module, func: u32): void {
    const m = machine(), body = module.bodies[func - (module.funcs.length - module.bodies.length)];
    m.hasRefs = true;
    m.yieldTo(func + 1, module, body);
    for (let i = 0; i + 1 < body.rounds.length; i += 2) if (this.takers.has(body.rounds[i + 1] | 0)) m.code[body.rounds[i]] = Op.GoOver;
  }

  private equip(instance: Instance, funcs: u32[]): void {
    const all = instance.funcs;
    if (funcs.length > 0 && !instance.isRanked) {
      instance.isRanked = instance.machine.hasRefs = true;
      const ranks = (this.ranks ??= new Ranks(instance.module));
      for (let i = 0; i < all.length; i++) all[i].rank = ranks.of[i];
    }
    for (const func of funcs) all[func].call = this.calls.get(func)!;
    for (const func of funcs) all[func].slot = this.slots.get(func) ?? 0;
  }

  private readonly trials = new Map<u32, Trial>();
  /** What may be worth the way when there are more copies */
  private readonly shunned: u32[] = [];

  judge(module: Module, func: u32, took: number, waysOut: u32): void {
    if (!this.trials.has(func)) this.trials.set(func, new Trial());
    const longer = module.bodies[func - (module.funcs.length - module.bodies.length)].hasRefs ? LONGER_WITH_REFS : LONGER;
    const t = this.trials.get(func)!, worth = longer * (took - waysOut * WAY_OUT) - waysOut * WAY_OUT - WAY_IN;
    t.worth += worth;
    t.most = Math.max(t.most, worth);
    t.hasLeft ||= waysOut > 0;
    if (++t.count < SAMPLES) return;
    if ((trial > 0 ? (trial & 64) === 0 : t.worth >= t.most) || !canBraid()) period = Math.min(2 * period, SELDOM) | 0;
    else this.shun(module, func, t.hasLeft && ++t.lost < MOST_TRIALS);
    t.count = t.worth = 0;
    t.most = -Infinity;
    t.hasLeft = false;
  }

  private shun(seenIn: Module, func: u32, isForNow: boolean): void {
    if (isForNow) this.shunned.push(func);
    for (const module of [seenIn, ...this.modules]) machine().takeBack(module.bodies[func - (module.funcs.length - module.bodies.length)]);
  }

  callersOf: (func: u32) => Callers = () => Callers.All;
  receive: (funcs: u32[], isBatch: boolean, isPart: boolean) => void = funcs => this.take(funcs, funcs.length > 0);
  /** How many of the additions for all isolates have been looked at */
  private loads: u32 = 0;
  /** One may count on those before it. */
  private hasMissedOne = false;

  catchUp(): void {
    for (const count = countLoads(); this.loads < count && !this.hasMissedOne; this.loads++) {
      const number = loadFor(this.digest, this.loads);
      if (number < 0) continue;
      absorb();
      hasTakenUp = true;
      const text = takeUpAddition(number >>> 0);
      if (text === null) this.hasMissedOne = true;
      else absorbFrom(text, true);
    }
  }

  private readonly held = new Set<u32>();
  private readonly quiet = new Set<u32>();

  /** What is held is looked at again. */
  take(funcs: u32[], areNew: boolean): void {
    const told: u32[] = [], used: u32[] = [];
    for (const func of funcs) this.held.add(func);
    for (const func of [...this.held]) {
      const callers = this.calls.has(func) ? this.callersOf(func) : Callers.Copies;
      if (callers === Callers.Copies) continue;
      this.held.delete(func);
      used.push(func);
      if (callers === Callers.All) told.push(func);
      else this.quiet.add(func);
    }
    if (areNew) told.push(...this.shunned.splice(0).filter(func => this.calls.has(func)));
    if (told.length > 0) machine().untilTimed = period = OFTEN;
    for (const func of told) this.quiet.delete(func);
    for (const module of this.modules) for (const func of told) this.tell(module, func);
    if (used.length > 0) this.instances.each(instance => this.equip(instance, used));
  }

  private get used(): u32[] {
    return [...this.calls.keys()].filter(func => !this.held.has(func) || this.quiet.has(func));
  }

  addModule(module: Module): void {
    module.known = this.number;
    for (const func of this.used) if (!this.quiet.has(func)) this.tell(module, func);
  }

  /** It has a memory that is not far. */
  drop(module: Module): void {
    const m = machine();
    module.known = -1;
    module.work = new Float64Array(0);
    if (this.modules.includes(module)) this.modules.splice(this.modules.indexOf(module), 1);
    for (const body of module.bodies) {
      m.takeBack(body);
      for (let i = 0; i < body.rounds.length; i += 2) m.code[body.rounds[i]] = Op.Round;
    }
  }

  addInstance(instance: Instance): void {
    this.equip(instance, this.used);
    if (instance.module.work.length > 0) this.instances.add(instance);
  }
}

const byDigest = new Map<string, Known>();
export const allKnown: Known[] = [];
let lastSeen = "";

export function knownAs(digest: string): Known {
  if (!byDigest.has(digest)) byDigest.set(digest, allKnown[allKnown.push(new Known(digest, allKnown.length)) - 1]);
  return byDigest.get(digest)!;
}

let mayGoFar: boolean | null = null;

export function goesFar(): boolean {
  return (mayGoFar ??= canGoFar());
}

/** What the latest addition has, before another takes its place. */
export function absorb(): void {
  absorbFrom(knownModules(0) ?? "", false);
}

function absorbFrom(text: string, isForAll: boolean): void {
  "use standstill";
  if (text === "" || text === lastSeen) return;
  lastSeen = text;
  const name = text.slice(0, text.indexOf("\n")), isPart = name.includes(".part"), isFar = name.includes("\tfar"), firstSlot = Number(name.split("\tslots ").at(1) ?? 0) | 0;
  if (isFar !== goesFar() && (isFar || isForAll)) return;
  const isStopgap = name.includes("\tstopgap");
  let count = 0;
  for (const line of text.split("\n").slice(1)) {
    const known = knownAs(line.slice(0, 64)), funcs: u32[] = [];
    for (const item of line.slice(65).split(" ")) {
      const func = parseInt(item) >>> 0, call = nativeCall(count++)!, places = item.includes("@") ? item.split("@").slice(1) : [];
      if (known.refused.has(func)) continue;
      const isBetter = !known.calls.has(func) || (!isStopgap && (known.stopgaps.delete(func) || (places.length === 0 && !isPart)));
      if (isBetter && isStopgap) known.stopgaps.add(func);
      if (isBetter) known.calls.set(func, call);
      if (isBetter && firstSlot !== 0) fillSlotInModule((count - 1) | 0);
      if (isBetter && firstSlot !== 0) known.slots.set(func, (firstSlot + func) & 0xffff);
      for (const place of places) known.takers.set(Number(place) | 0, call);
      funcs.push(func);
    }
    known.needsFar ||= isFar;
    known.receive(funcs, name.includes("\tbatch"), isPart);
  }
}

/** Of bytes. Programs that keep making modules are not followed for ever. */
let room = 1 << 28;

/** If it has been `sent`, another thread has found it valid, and its digest unless that is empty. */
export function decodeKnowing(bytes: Lasting<Uint8Array>, isToRun: boolean, sent: string | null = null): Module {
  if (sent !== null) return decodeWith(bytes, () => true, sent);
  const checkers = Checkers.for(bytes, isToRun);
  try {
    return decodeWith(bytes, m => checkers?.areValid(m) === true);
  } finally {
    checkers?.finish();
  }
}

let hasTakenUp = false;
/** It takes longer to validate so many bytes than to get equipped. */
const LARGE = 1 << 19;

/** A worker has to make all constants before it takes up its first addition, which takes milliseconds. */
export function isEquipped(): boolean {
  return hasTakenUp || takesAdditions() || trial > 0;
}

function decodeWith(bytes: Lasting<Uint8Array>, areValid: (m: Module) => boolean, sent: string = ""): Module {
  absorb();
  const isWatched = (takesAdditions() ? E.watching.isOn : E.placeOfModules() !== "") && (room -= bytes.length + 65536) > 0;
  if (byDigest.size === 0 && !isWatched) return decode(bytes, false, areValid);
  const digest = sent || digestOfModule(bytes);
  if (isWatched && (isEquipped() || bytes.length > LARGE)) loadKept(digest);
  const isKnown = byDigest.has(digest);
  const module = decode(bytes, isKnown, areValid);
  module.digest = digest;
  if (isKnown || isWatched) knownAs(digest).addModule(module);
  if (!isWatched) return module;
  module.work = new Float64Array(module.funcs.length);
  knownAs(digest).modules.push(module);
  if (trial % 2 === 1 && E.placeOfModules() !== "") lookAround(module, 0, 0);
  return module;
}

export function adoptCopies(instance: Instance): void {
  const module = instance.module, first = module.memories.at(0);
  if (module.known < 0) return;
  const known = allKnown[module.known], isPlain = first !== undefined && !first.is64;
  if (isPlain && !instance.memory.isFar && (instance.memory.limits.isShared || known.needsFar || (module.work.length > 0 && goesFar()))) known.drop(module);
  else known.addInstance(instance);
}

E.modules.findCopies = absorb;

/** A line for each module: where its bytes are, and for each function that has run its index and its work. A rehearsal can make no file, so the bytes follow. */
E.modules.used = path => {
  const lines: string[] = [];
  for (const module of !E.isTiered || E.foresight.isWanted ? allKnown.flatMap(known => known.modules.slice()) : []) {
    const parts = [path.slice(0, path.lastIndexOf("/") + 1) + module.digest + ".wasm"];
    for (const body of module.bodies) {
      const work = body.number !== 0 ? Infinity : module.work[body.index];
      if (work > 0) parts.push(body.index + "\0" + work);
    }
    if (parts.length === 1) continue;
    if (E.foresight.isWanted) parts.push(hexText(module.bytes));
    else if (!existsSync(parts[0])) E.attempt(() => writeNewFile(parts[0], module.bytes), () => {});
    lines.push(parts.join("\0"));
  }
  return lines;
};

export const looks = { byCopies: 0 };

export function answerTimer(): void {
  "use cold";
  "use noinline";
  if (E.isCensus()) looks.byCopies++;
  E.answerInModule();
}

const BATCH = 4096;

/** The interpreter is in `func`, at the head of a loop unless `pc` is 0. */
export function refuel(m: Machine, instance: Instance, func: u32, pc: u32, base: u32): void {
  "use cold";
  m.fuel = trial === 0 ? BATCH : trial & 7;
  m.uses(base + 65536);
  if (isAsked()) answerTimer();
  if (instance.module.known >= 0 && E.placeOfModules() !== "") lookAround(instance.module, func, pc);
  else if (E.isTiered) E.countWork(BATCH);
}

/** The timer has rung in a braid. All registers are in the frame. Where the interpreter is to go on, or 0. */
export function askedIn(m: Machine, instance: Instance, func: u32, pc: u32, base: u32): u32 {
  "use cold";
  const module = instance.module, round = pc === instance.bodyOf(func).plain ? 0 : pc - 5;
  m.uses(base + 65536);
  if (module.work.length > 0 && E.placeOfModules() !== "") {
    if (E.isCensus()) noteSeen(module, func, round, base, round === 0 && placeIn(m.words[base + instance.bodyOf(func).type.link]) === EXIT);
    E.answerInModule();
    return round !== 0 && m.code[round] === Op.GoOver && !canSuspend ? round : 0;
  }
  if (module.work.length > 0) module.work[func] += BATCH * 256;
  E.answerInstead();
  return 0;
}

/** There is only something that stands in for the copy. */
export function withdraw(f: Func): void {
  "use cold";
  const module = f.instance!.module;
  f.call = viaRegisters;
  if (module.known < 0) return;
  const known = allKnown[module.known];
  known.calls.delete(f.index);
  known.refused.add(f.index);
  for (const each of [module, ...known.modules]) machine().takeBack(each.bodies[f.index - (each.funcs.length - each.bodies.length)]);
  known.instances.each(instance => void (instance.funcs[f.index].call = viaRegisters));
}
