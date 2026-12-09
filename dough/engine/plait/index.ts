"use dough";
// When functions are plaited, how plaits are entered, and when they are given up.
import { leaveRoom, widenTo } from "../../bun/sys/depth.ts";
import { fixed, bar, collectFirstAfter, copyFixed, EMPTY, getenv, isAsked, isPreserved, needsOf, placeOf, priceMemory, roomOnStack, stackPlaceHere, textPlus, traitsOf, unbraid, windowAt, wipeNativeStack } from "dough";
import * as E from "../index.ts";
import { Args, Cache, Closure, Code, JSObject, realm, Resumable, Scope, stack, vm } from "../index.ts";
import type { Entry, JS, Key } from "../index.ts";
import { Handed, K } from "./cases.ts";
import { suits, Takes } from "./cases.ts";
import { passing } from "./far.ts";
import { plaited } from "./forms.ts";
import { caseOfForm } from "./graph.ts";
import type { Plaited } from "./forms.ts";
import { ON_STACK, Place, Plait, plaits, rest, tallies, variableIn, watchClosely } from "./leave.ts";
import { LATER, make, mostItTakes, times } from "./make.ts";
import { familyOf, Jottings, LARGE, littleOf, longestIfStraight, notesOf, Why } from "./notes.ts";
import { isInLoop, sizeOfLoop } from "./terrain.ts";
import { canAfford, caution, hasLostEnough, leftovers, looksForMore, noteLoss, noteMade, noteRun, noteSpent, unitsOfCall, unitsOfRound } from "./worth.ts";

export { isBrief, markBuffers, markBufferTest, markContext, markLittle, markNatives, markSort } from "./natives.ts";
export { Jottings } from "./notes.ts";
export { jumpsBackAround, noteMentioned, sizeAt, noteStoresToThis, startsOf, waysBack } from "./terrain.ts";
export { leftovers, noteBreak, noteNews } from "./worth.ts";

/** In calls. */
const AFTER = Number(getenv("DOUGH_PLAIT_AFTER") ?? 150) | 0;
/** For tests: whatever it costs. */
export const isEager = AFTER <= 100;
export const tune = (getenv("DOUGH_PLAIT_TUNE") ?? "20,2,200,3000,8,100,8,25,60,4,20,300,200,400,240,80,400,60,150,30,72,1,2").split(",").map(n => Number(n) | 0);
const isWanted = AFTER > 0 && !["0", "false"].includes(getenv("BUN_JSC_useJIT") ?? "");
const isPossible = canPlait() && E.canWeave && isWanted && E.profilePath === undefined;
/** `goesWithTiers`: beside copies, and while nothing is observed. `units`: of the code that has been plaited. `isWatched`: now and then. */
export const plaiting = { goesWithTiers: getenv("DOUGH_PLAIT") !== undefined, units: 0, isWatched: false };
const tells = getenv("DOUGH_PLAIT_TELL") !== undefined;
let allowed = Number(getenv("DOUGH_PLAIT_MOST") ?? Infinity);
/** What a plait may use of the stack for registers. */
export const ROOM = 4096;
const MOST_PLAITS = 1 << 14;
const MOST_GATES = 1 << 18;
const MOST_ATTEMPTS = 16;
/** In the number of a call. */
export const IN_PLAIT = 1 << 30;

const enter: Plaited = plaited;

let gates: u32 = 1;

function newGate(): u32 {
  if (gates === MOST_GATES) return 0;
  if (gates === 1) bar<Plaited>(plaited, 0);
  bar<Plaited>(plaited, gates * 8);
  return gates++ * 8;
}

/** There is a second one for the first closure to be named, behind which nobody asks who comes. */
export function gateOf(code: Code, only: Closure | null): u32 {
  const notes = notesOf(code);
  if (only === null || (notes.owner[0] ??= only) !== only) return (notes.gate ||= newGate());
  return (notes.ownGate ||= newGate());
}

export function canBeEntered(code: Code): boolean {
  return code.notes?.isAwkward !== true && code.pending === null && code.parameters <= 32 && !code.isNative && !code.isProgram;
}

/** Its cloth is not going to be worn for long. */
export function expectsPlait(code: Code): boolean {
  return mayBePlaited(code) && canBeEntered(code) && !isEager;
}

export function noteFrozen(code: Code): void {
  notesOf(code).thawsAfter = Math.max(notesOf(code).thawsAfter, 0);
}

function canPlait(): boolean {
  for (let i = 0; needsOf<Plaited>(plaited, i, 5) !== 0; i++) if (caseOfForm(needsOf<Plaited>(plaited, i, 5)) === K.Jump) return traitsOf<Plaited>(plaited, i) !== 0;
  return false;
}

export function mayPlait(): boolean {
  return isPossible;
}

export const mayPack = (): boolean => isPossible && !areCopies && !E.imaging.isOn;

export function tellPacked(family: int, what: string): void {
  try {
    if (tells) E.eachFrame((fn, pc) => (console.error(`plait: lists of family ${family} are ${what}, in ${titleOf(fn.code)}@${pc}`), false));
  } catch {}
}

/** `marks`: see `Plait.kin` */
export function noteUnpacked(marks: i32): void {
  for (const it of plaits) {
    if (it === null || (it.kin & marks) === 0 || it.isVoid) continue;
    if (it.bolt === 0) it.isStale = true;
    else it.code.notes!.attempts--, retire(it, "lists are not packed any more");
  }
}

export function mayBePlaited(code: Code): boolean {
  return isPossible && (plaiting.goesWithTiers || !(E.watching.isOn || areCopies)) && !E.imaging.isOn && code.notes?.isRefused !== true;
}

/** The loop of a twin is worth a plait of its own after so many rounds in calls with so many each. */
const FAR_IN_ALL = isEager ? 8 : 16384;
const FAR = isEager ? 2 : 256;

/** `first` is an argument. */
export function goesFar(twin: Code, self: JS, first: JS): boolean {
  "use inline";
  if (self instanceof E.JSArray) return self.elems.length >= FAR ? hasGoneFar(twin, self.elems.length) : self.hasDoubles && mayGoFar(twin, self, first);
  return self instanceof JSObject && mayGoFar(twin, self, first);
}

function mayGoFar(twin: Code, self: JSObject, first: JS): boolean {
  "use noinline";
  const source = self instanceof E.NativeFunction ? first : self;
  const slot = source instanceof E.PlainObject && source !== self ? source.ownShape.find("length" as Key) : -1;
  const planned = slot >= 0 ? (source as E.PlainObject).slots[slot] : 0;
  const length = source instanceof E.JSArray ? source.length : source instanceof E.TypedArray ? source.usualLength() : typeof planned === "number" ? planned : 0;
  return length >= FAR && hasGoneFar(twin, length);
}

function hasGoneFar(twin: Code, rounds: number): boolean {
  "use noinline";
  return mayBePlaited(twin) && (notesOf(twin).rounds += rounds) >= FAR_IN_ALL;
}

export function closureOfTwin(twin: Code): Closure {
  const only = twin.notes?.only ?? null;
  if (only !== null && only.realm === realm) return only;
  const made = E.newClosure(twin, realm.globalScope);
  if (twin.notes !== null) twin.notes!.only ??= made;
  return made;
}

/** For who observes from now on. */
export function stopPlaiting(): void {
  plaiting.goesWithTiers = false;
  plaiting.isWatched = true;
  dropPlaits("the program is observed");
  E.unpackKin(false);
}

/** It has got something better. */
export function notePreferred(code: Code): void {
  breakAll("there is a copy", it => it.codes.includes(code));
}

function hasRoom(base: u32): boolean {
  if (base + ROOM > E.STACK_LIMIT) return false;
  if (base + ROOM > E.ready) E.makeReady(base + ROOM);
  return true;
}

export function throughGate(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  const [gate, base, depth, count] = [fn.code.anyGate, vm.top, vm.depth, args.length];
  const isUsual = gate !== 0 && co === null && newTarget === undefined && (fn.code.needsArguments ? count : fn.code.parameters) <= 4;
  if (!isUsual || base + ROOM > E.ready) return withCare(fn, self, args, newTarget, co);
  const given = windowAt(stack, args.base);
  const at = (i: u16): JS => (i < count ? given.get(i) : undefined);
  const result = enter(gate, windowAt(stack, base), depth & 0xffff, Math.min(count, 4), self, fn, at(0), at(1), at(2), at(3));
  vm.depth = depth;
  return result;
}

/** The arguments are at `from`, and stay there. */
export function callLaid(gate: u32, f: JS, self: JS, from: u32, handed: u16): JS {
  const [fn, count, depth, given] = [f as Closure, handed & Handed.Count, vm.depth, windowAt(stack, from)];
  const at = (i: u16): JS => (i < count ? given.get(i) : undefined);
  const base = from + count, R = windowAt(stack, base);
  let result: JS;
  E.setTop(base);
  if (base + ROOM <= E.ready || hasRoom(base)) {
    for (let i = 4; i < fn.code.parameters; i++) R.set(i & 0xffff, at(i & 0xffff));
    [passing.from, passing.given] = [from, count];
    result = enter(gate, R, depth & 0xffff, handed - count + Handed.AreLaid, self, fn, at(0), at(1), at(2), at(3));
  } else if (handed === count) result = fn.code.call(fn, self, new Args(from, count), undefined, null);
  else result = fn.code.entry(fn, self, new Args(from, count), (handed & Handed.ForTarget) !== 0 ? (passing.target as JSObject) : fn, null);
  vm.depth = depth;
  E.setTop(from);
  return result;
}

export function isOpen(fn: Closure): boolean {
  "use inline";
  return fn.code.anyGate !== 0 && vm.top + ROOM <= E.ready;
}

export function straightIn(fn: Closure, self: JS, count: u32, a: JS, b: JS, c: JS, d: JS): JS {
  "use inline";
  const [base, depth] = [vm.top, vm.depth];
  const result = enter(fn.code.anyGate, windowAt(stack, base), depth & 0xffff, count, self, fn, a, b, c, d);
  vm.depth = depth;
  E.setTop(base);
  return result;
}

/** `new`, or empty if there is more to it */
export function madeStraight(fn: Closure, args: Args, born: u16): JS | Empty {
  "use inline";
  const [code, shape, base, depth] = [fn.code, fn.usualShape(), vm.top, vm.depth];
  const isUsual = code.entry === throughGate && code.isBase && !code.needsArguments && code.parameters <= 4 && shape !== E.NO_SHAPE;
  if (!isUsual || born >= E.Born.Fits || fn.realm !== realm || base + ROOM > E.ready) return EMPTY;
  const it = code.notes!.plait!;
  if (it.realm !== realm) return EMPTY;
  const made = E.ordinary(shape, Math.max(code.room, shape.room), born), count = Math.min(args.length, 4) + Handed.ForCallee;
  const result = enter(it.gate, windowAt(stack, base), depth & 0xffff, count, made, fn, args.at(0), args.at(1), args.at(2), args.at(3));
  vm.depth = depth;
  if (made.shape.count > code.room) code.room = Math.min(made.shape.count, 64);
  return result instanceof JSObject ? result : made;
}

/** One less than a power of two */
export const MADE_UNSEEN: i32 = isEager ? 3 : 1023;

/** Where `new` cannot foresee it, it may call a script that can, and has the object made with all that the constructor gives it. */
export function wantMaker(f: Closure, args: Args): void {
  const [code, rare] = [f.code, f.ownRare()], counts = code.needsArguments || code.isDerived;
  rare.madeBlindly = (rare.madeBlindly + (code.newGate !== 0 ? MADE_UNSEEN : 3)) >>> 0;
  if (rare.madeBlindly < MADE_UNSEEN << 2) return;
  rare.madeBlindly = (rare.madeBlindly - MADE_UNSEEN) >>> 0;
  if (!code.isConstructor || code.isNative || f.realm !== realm || !mayBePlaited(code)) return;
  if (rare.maker === null) {
    if ((counts ? args.length : code.parameters) > 4) return;
    const twin = E.scriptToMake(code, counts ? args.length : code.parameters);
    E.compile(twin, twin.pending!);
    notesOf(twin).isRich = true;
    [rare.maker, rare.makesWith] = [E.newClosure(twin, realm.globalScope), counts ? (1 << args.length) & 255 : 255];
  }
  const its = rare.maker!.code, notes = notesOf(its);
  if (notes.isOrdered) E.collect(false);
  else if (mayBePlaited(its) && canBeEntered(its) && isPlainEntry(its) && ((rare.makesWith >> args.length) & 1) !== 0 && notes.wait-- <= 0) plaitEntry(rare.maker!, f, args);
}

function callWith(most: u32, fn: Closure, self: JS, args: Args): JS {
  "use inline";
  const [base, depth] = [vm.top, vm.depth];
  if (base + ROOM > E.ready) return withCare(fn, self, args, undefined, null);
  const [first, second] = [most > 0 ? args.at(0) : undefined, most > 1 ? args.at(1) : undefined];
  const result = enter(fn.code.anyGate, windowAt(stack, base), depth & 0xffff, most, self, fn, first, second, undefined, undefined);
  vm.depth = depth;
  return result;
}

/** By the number of parameters. */
const shortWays: Entry[] = [(fn, self, args) => callWith(0, fn, self, args), (fn, self, args) => callWith(1, fn, self, args), (fn, self, args) => callWith(2, fn, self, args)];

export function withCare(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  "use noinline";
  const [code, base, depth] = [fn.code, vm.top, vm.depth];
  const it = code.notes!.plait!;
  if (co !== null || realm !== it.realm || !hasRoom(base)) return E.interpreter.run(fn, self, args, newTarget, co);
  const [R, areLaid] = [windowAt(stack, base), code.needsArguments && it.takes === Takes.Laid];
  const all = code.needsArguments && !areLaid ? args.length : code.parameters;
  if (code.needsArguments && !areLaid && !suits(it.takes, all)) {
    if (++code.notes!.misfits >= 2) retire(it, "another number of arguments");
    return E.interpreter.run(fn, self, args, newTarget, co);
  }
  for (let i = 4; i < all; i++) R.set(i & 0xffff, args.at(i));
  if (newTarget !== undefined) passing.target = newTarget;
  if (areLaid) [passing.from, passing.given] = [args.base, args.length];
  const count = (areLaid ? Handed.AreLaid : all) + (newTarget !== undefined ? Handed.ForTarget : 0);
  const result = enter(it.gate, R, depth & 0xffff, count, self, fn, args.at(0), args.at(1), args.at(2), args.at(3));
  vm.depth = depth;
  return result;
}

/** No less than Bun gets if it calls itself: a frame there has some words besides the registers. */
export const deepestFor = (code: Code): int => Math.min(Math.max(Math.trunc(E.STACK_LIMIT / (notesOf(code).terrain.firstGiven + 8)), 30000), 60000);

/** In bytes. The depth does not get to 2^16 with that. */
const LITTLE_ROOM = 192 << 10;

/** Plaits have small frames. What they have saved is given up here, so that the end comes as it does without them. */
function nearTheEnd(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  "use noinline";
  if (roomOnStack() <= LITTLE_ROOM) return E.interpreter.run(fn, self, args, newTarget, co);
  const before = leaveRoom(LITTLE_ROOM);
  try {
    return E.interpreter.run(fn, self, args, newTarget, co);
  } finally {
    widenTo(before);
  }
}

/** What runs a function that its plait does not want. */
export function turnedAway(fn: Closure): Entry {
  "use noinline";
  const notes = fn.code.notes!;
  if (vm.depth >= deepestFor(fn.code)) return nearTheEnd;
  const it = notes.plait!;
  if (tallies[it.id] < 0 && (it.sole ?? fn) === fn && fn.realm === realm && !isAsked()) return ripen;
  if ((it.sole ?? fn) !== fn && ++notes.strangers >= 4) {
    notes.isShared = true;
    retire(it, "another closure");
  }
  return E.interpreter.run;
}

export const entering = { plait: null as Plait | null };

function makeWhatIsLate(fn: Closure, args: Args, base: u32): void {
  const { lateRest, lateArguments } = fn.code.notes!.terrain;
  if (lateRest >= 0) stack[base + lateRest] ??= E.newArrayFrom(args.from(fn.code.parameters));
  if (lateArguments >= 0) stack[base + lateArguments] ??= E.argumentsOf(fn, args);
}

/** The registers are at the top of the stack. */
export function enterAtLoop(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, from: Resumable): JS {
  const [it, base, depth] = [entering.plait!, vm.top, vm.depth];
  entering.plait = null;
  if (it.isVoid) return E.HANDED_OVER;
  [passing.from, passing.given] = [args.base, args.length];
  E.setTop(base + fn.code.registers);
  if (fn.code.notes!.makesAfter >= 0) makeWhatIsLate(fn, args, base);
  noteLoss(fn.code, 0.15);
  if ((++it.entered & 127) === 0 && (it.entered & (it.entered - 1)) === 0) lookAround(it);
  const held = it.held.map<JS>(r => stack[base + r]);
  E.setTop(base);
  const result = enter(it.gate, windowAt(stack, base), depth & 0xffff, 0, self, fn, newTarget, from.scope, from, undefined);
  held.length = 0;
  vm.depth = depth;
  // The frame of what goes on has words that it never writes.
  if (result === E.HANDED_OVER && it.entered < 16) wipeNativeStack();
  if (result === E.HANDED_OVER) [from.pc, from.scope, from.isInPlace, from.gate, rest.scope] = [(rest.pc + 1) >>> 0, rest.scope!, true, 0, null];
  return result;
}

const NEVER = 255;
const MOST_RESUMPTIONS = 64;

let turn = 0;

/** It has often gone on after a stop. If each call has a stop, a count that is always the same would never run out at a call. */
export function noteResumed(code: Code): void {
  if (!mayBePlaited(code)) return;
  turn = code.isResumable ? 0 : (turn + 1) & 3;
  code.due = Math.min(code.due, Math.max((AFTER >> 2) - turn, 0)) | 0;
  if (code.isResumable && code.resumed === E.interpret) code.resumed = resumeInPlait;
}

function resumeInPlait(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, from: Resumable | null): JS {
  const [co, base, depth] = [from!, vm.top, vm.depth];
  const gate = co.gate || (fn.code.notes?.resumptions.at(co.pc)?.gate ?? 0);
  if (gate === 0 || co.mode !== E.Mode.Next || fn.realm !== realm || base + ROOM > E.ready) return resumeWithout(co);
  const sent = co.sent;
  co.sent = undefined;
  const result = enter(gate, windowAt(stack, base), depth & 0xffff, Handed.Resumes, self, fn, undefined, co.scope, co, sent);
  vm.depth = depth;
  return result !== E.HANDED_OVER ? result : goOnWithout(co);
}

export function goesOnStraight(co: Resumable): boolean {
  "use inline";
  return co.gate !== 0 && co.fn.realm === realm && vm.top + ROOM <= E.ready;
}

export function resumeStraight(co: Resumable, sent: JS): JS {
  "use inline";
  const [base, depth] = [vm.top, vm.depth];
  co.how = E.Suspension.None;
  const result = enter(co.gate, windowAt(stack, base), depth & 0xffff, Handed.Resumes, co.self, co.fn, undefined, co.scope, co, sent);
  vm.depth = depth;
  return result !== E.HANDED_OVER ? result : goOnWithout(co);
}

/** Its plait has been left. */
export function goOnWithout(co: Resumable): JS {
  const scope = rest.scope!;
  rest.scope = null;
  return E.takeOver(co.fn, co.self, new Args(vm.top, 0), undefined, scope, rest.pc, co);
}

export function resumeElsewhere(co: Resumable, sent: JS, base: u32, depth: u16): JS {
  vm.depth = depth;
  E.setTop(base);
  co.sent = sent;
  return resumeWithout(co);
}

function resumeWithout(co: Resumable): JS {
  "use noinline";
  const [fn, base] = [co.fn, vm.top];
  co.gate = 0;
  if (mayBePlaited(fn.code) && co.mode === E.Mode.Next && !isAsked() && hasRoom(base)) countResumption(fn, co.self, co);
  return (vm.depth >= deepestFor(fn.code) ? nearTheEnd : E.interpreter.run)(fn, co.self, new Args(base, 0), undefined, co);
}

/** For what stops to go on there, in eights. */
export function gateToResume(code: Code, pc: u32): u16 {
  const gates = notesOf(code).gates;
  if (!gates.has(~pc) && gates.size < MOST_RESUMPTIONS) gates.set(~pc, newGate());
  const gate = gates.get(~pc) ?? 0;
  noteResumed(code);
  return gate >>> 3 < 65536 ? gate >>> 3 : 0;
}

function countResumption(fn: Closure, self: JS, co: Resumable): void {
  const [code, notes, base] = [fn.code, notesOf(fn.code), vm.top];
  if (notes.resumed.length === 0) [notes.resumed, notes.resumptions] = [new Uint8Array(code.ops.length + 1), new Array<Plait | null>(code.ops.length + 1).fill(null)];
  const it = notes.resumptions[co.pc];
  if (it !== null && (it.sole ?? fn) !== fn && ++notes.strangers >= 4) {
    notes.isShared = true;
    retire(it, "another closure");
  }
  if (it !== null || notes.resumed[co.pc] === NEVER) return;
  notes.resumed[co.pc] = (notes.resumed[co.pc] + 1) & 127;
  if ((notes.resumed[co.pc] !== 0 && !isEager) || !isRipe(code, isEager ? AFTER : 512, 64 * unitsOfCall(code))) return;
  copyFixed(stack, base, co.registers, 0, code.registers);
  stack[base + co.into] = co.sent;
  E.setTop(base + code.registers + 2);
  notes.resumptions[co.pc] = plaitFor(fn, (co.pc - 1) | 0, self, new Args(base, code.registers), co.scope, true);
  if (notes.resumptions[co.pc] === null) notes.resumed[co.pc] = NEVER;
  E.setTop(base);
}

/** What is often entered lies in a loop or a function that is as busy. */
function lookAround(it: Plait): void {
  "use gate";
  const [code, notes, top] = [it.code, it.code.notes!, vm.top];
  E.setTop(top + code.registers);
  const outer = notes.terrain.rounds.find(round => round.from <= it.loop && it.loop < round.to && !notes.atLoops.has(round.test));
  [notes.wanted, notes.patience] = [outer?.test ?? -1, 0];
  if (outer === undefined && notes.plait === null) lookAtSoon(code);
  E.setTop(top);
}

function lookAtSoon(code: Code): void {
  if (isEager) return plaitAtNextCall(code);
  code.busy = AFTER;
  code.formerDue = code.due = Math.min(code.due, 8) | 0;
}

function plaitAtNextCall(code: Code): void {
  notesOf(code).isDue = true;
  code.formerDue = code.due = Math.min(code.due, 1) | 0;
}

// ── for how long they last ──

/** They may still be running. */
const retired: Plait[] = [];
const spare: u16[] = [];

function sweep(it: Plait): void {
  unbraid(it.bolt);
  it.giveBack();
  plaits[it.id] = null;
  spare.push(it.id);
}

/** In milliseconds. */
const SHELF_LIFE = 20000;
let lookedAt: number = 0;

/** Nothing is running. */
export function sweepPlaits(): void {
  if (plaits.length === 1) return;
  E.doubt[0] = 0xffffffffffffffffn;
  if (performance.now() - lookedAt > SHELF_LIFE) dropPerishables();
  for (const it of retired.splice(0)) sweep(it);
}

/** What is still needed is soon made again. */
function dropPerishables(): void {
  if (plaits.length === 1) return;
  lookedAt = performance.now();
  E.dismissIdleHelper();
  for (const it of plaits) {
    if (it === null || it.isVoid || !it.isPerishable || it.bolt === 0) continue;
    it.code.notes!.attempts--;
    retire(it, "it keeps too much alive");
  }
  sweepWhatRests();
}

function sweepWhatRests(): void {
  const running = new Set<int>();
  const note = (at: u32): void => void (at >= E.IN_COPY + IN_PLAIT && running.add((at >>> 16) & (MOST_PLAITS - 1)));
  for (let depth = 0; depth <= vm.depth; depth++) note(E.framePositions[depth]);
  if (E.isInFlight()) for (const at of E.flight.positions) note(at);
  for (const it of retired.splice(0)) {
    if (running.has(it.id)) retired.push(it);
    else sweep(it);
  }
  for (const known of reliances.values()) known.keep(() => true);
  passing.target = undefined;
}

/** Nothing else leads to something that they count on. */
export function dropLonelyPlaits(ids: u32[]): void {
  for (const id of ids) {
    const it = id < plaits.length ? plaits[id] : null;
    if (it === null || it.isVoid || it.bolt === 0) continue;
    const [notes, sole] = [it.code.notes!, it.sole];
    notes.attempts--;
    notes.isWary = true;
    notes.isShared ||= sole !== null && E.isMadeAnew(sole);
    retire(it, "it alone keeps something alive");
  }
  sweepWhatRests();
}

E.asCache(dropPerishables);

function tellRetired(it: Plait, why: string): void {
  try {
    console.error(`plait: ${titleOf(it.code)}@${it.loop} is given up: ${why}`);
  } catch {}
}

function retire(it: Plait, why: string): void {
  if (it.isVoid) return;
  if (tells) tellRetired(it, why);
  const [code, notes] = [it.code, it.code.notes!];
  it.isStale = true;
  if (it.bolt === 0) return void notes.atLoops.delete(it.loop);
  it.isVoid = true;
  bar<Plaited>(plaited, it.gate);
  bar<Plaited>(plaited, it.ownGate);
  retired.push(it);
  notes.wait = notes.attempts >> 1;
  if (it.isResumed) return void (notes.resumptions[it.loop + 1] = null);
  if (it.loop >= 0) return void notes.atLoops.delete(it.loop);
  notes.plait = null;
  code.anyGate = code.newGate = 0;
  code.due = Math.min(code.due, AFTER >> 2) | 0;
  code.busy = (AFTER - (AFTER >> 2)) | 0;
  if (code.entry !== throughGate) return;
  E.setEntry(code, E.interpret);
  code.chill = Math.max(code.chill, 1) | 0;
}

/** What it counts on no longer holds. */
function letDown(it: Plait, why: string): void {
  it.isStale = true;
  if (it.bolt === 0) return;
  retire(it, why);
  E.doubt[0] = stackPlaceHere();
}

function breakAll(why: string, isMeant: (it: Plait) => boolean): void {
  for (const it of plaits) if (it !== null && isMeant(it)) letDown(it, why);
}

function titleOf(code: Code): string {
  return `${code.name}:${E.lineAndColumn(code.source, code.start)}`;
}

export function tellWoven(code: Code): void {
  if (tells) console.error(`woven: ${titleOf(code)} ${code.ops.length} units`);
}

let left = 0;

export function tellLeaving(it: Plait, why: Why, code: Code, pc: u32): void {
  if (!tells || ((++left & 255) !== 0 && (it.left >= 3 || why <= Why.Doubt))) return;
  console.error(`plait: ${titleOf(it.code)}@${it.loop} is left: ${why} at ${titleOf(code)}@${pc} O${E.opAt(code, pc)}${(left & 255) === 0 ? " (and 255 more, somewhere)" : ""}`);
}

export function noteLeaving(it: Plait, why: Why, code: Code): void {
  if (it.isOutdated && !it.isVoid) {
    it.code.notes!.attempts--;
    retire(it, "an object has got another property");
    if (it.loop < 0) lookAtSoon(it.code);
  }
  if (it.loop < 0 && it.code.notes!.cause >= 0) {
    [it.code.notes!.wanted, it.code.notes!.patience] = [it.code.notes!.cause, 32];
    lookAtNextRound(it.code);
  }
  const often = isEager ? Math.min(AFTER, 4 << it.code.notes!.attempts) : Math.max(8, it.size >> tune[1]);
  if (++it.left < often || it.isVoid) return;
  if (it.left === often && it.hasTally && !it.isMisjudged && why !== Why.Unknown && canAfford(1)) return (it.startledFor = -1), noteMisjudged(it);
  if (it.left < 2 * often && it.isMisjudged) return it.code.notes!.isOrdered ? noteMisjudged(it) : undefined;
  retire(it, "it is often left");
  noteSpent(it.cost);
  if (why !== Why.Unknown) return;
  notesOf(code).isAwkward = true;
  if (code === it.code && it.isResumed) code.notes!.resumed[it.loop + 1] = NEVER;
  else if (code === it.code && it.loop >= 0) code.notes!.atLoops.set(it.loop, null);
}

/** It could do better with what is known by now. The next call sees to its successor. */
export function noteMisjudged(it: Plait): void {
  it.isMisjudged = true;
  if (it.hasTally) tallies[it.id] = -1;
}

const LOOKS = 8;
const NEVER_AGAIN = 0x7fffffff;
export const allPatienceOf = (it: Plait): int => (isEager ? AFTER : tune[17] * (it.code.ops.length + Math.min(it.inPlace + it.passedOver, tune[3])));
const patienceOf = (it: Plait): i32 => Math.max(allPatienceOf(it) / (isEager ? 1 : LOOKS), 1) | 0;

/** Whether it has often enough called what it could have in place, or soon will have at this pace. */
function isWorthMore(it: Plait): boolean {
  const now = performance.now();
  const isQuick = (now - it.lookedAt) * LOOKS < tune[19];
  it.lookedAt = now;
  tallies[it.id] = patienceOf(it);
  const looks = ++it.looks - (0.75 * it.roundsForSplits) / patienceOf(it);
  return isEager || (looks >= looksForMore() && (looks >= LOOKS || isQuick) && canAfford(1));
}

function enrich(notes: Jottings, it: Plait): void {
  if (!notes.isRich || it.heard > 0) notes.attempts--;
  if (it.heard > 0) notes.hearings++;
  else notes.isRich = true;
  it.heard = 0;
}

/** It goes on serving until its successor has come. */
function ripen(fn: Closure, self: JS, args: Args, newTarget: JSObject | undefined, co: Resumable | null): JS {
  const [code, notes] = [fn.code, fn.code.notes!];
  const it = notes.plait!;
  if (notes.isOrdered) {
    tallies[it.id] = 16 * SOON;
    E.collect(false);
  } else if (it.isMisjudged) {
    if (it.startledFor >= 0) notes.attempts--;
    it.startledFor = -1;
    tallies[it.id] = NEVER_AGAIN;
    plaitEntry(fn, self, args);
    if (notes.isOrdered) tallies[it.id] = 16 * SOON;
  } else if (it.heard === 0 && it.passedOver === 0 && it.hoped.length > 0 && !it.hoped.some(other => (other.notes?.size ?? Infinity) <= littleOf(other))) {
    tallies[it.id] = ++it.looks < 2 * LOOKS ? patienceOf(it) : NEVER_AGAIN;
  } else if (!notes.isRich && it.heard === 0 && it.hasCalledOften) {
    tallies[it.id] = NEVER_AGAIN;
  } else if (notes.isRich || it.heard > 0 || isWorthMore(it)) {
    enrich(notes, it);
    tallies[it.id] = NEVER_AGAIN;
    plaitEntry(fn, self, args);
    if (notes.isOrdered) tallies[it.id] = 16 * SOON;
  }
  return code.entry(fn, self, args, newTarget, co);
}

export function makeWayFor(it: Plait): void {
  const former = it.code.notes!.plait;
  if (it.loop < 0 && !it.isResumed && former !== null) retire(former, "it is worth more");
}

/** It stays in a loop. */
export function noteOverdue(it: Plait): void {
  const isHopeless = it.heard === 0 && it.hasCalledOften;
  tallies[it.id] = isHopeless ? NEVER_AGAIN : patienceOf(it);
  if (isHopeless || it.isVoid || (it.loop >= 0 && it.heard === 0 && !isWorthMore(it))) return lookAtNextRound(it.code);
  const notes = it.code.notes!;
  enrich(notes, it);
  retire(it, "its loop is worth more");
  notes.wait = 0;
  if (it.loop < 0) plaitAtNextCall(it.code);
  else [notes.wanted, notes.patience, it.code.lost] = [it.loop, 0, Infinity];
  lookAtNextRound(it.code);
}

export function plaitedInto(code: Code): Code[] {
  return plaits.flatMap<Code>(it => (it !== null && it.code === code && !it.isVoid ? it.codes.filter(other => other !== code && !other.source.isInternal) : []));
}

/** It, or what one of its plaits has in place, has got busy since then. */
export function hasGotBusySince(code: Code, time: number): boolean {
  const notes = code.notes, isNew = (it: Plait | null): boolean => it?.codes.some(other => !other.source.isInternal && (other.notes?.begunAt ?? 0) > time) === true;
  return notes !== null && (notes.begunAt > time || isNew(notes.plait) || [...notes.atLoops.values()].some(isNew));
}

/** What all plaits count on has changed. */
export function dropPlaits(why: string): void {
  if (plaits.length > 1) breakAll(why, () => true);
}

export function dropPlaitsWith(code: Code): void {
  if (code.notes?.isUsed !== true) return;
  breakAll("its code changes", it => it.codes.includes(code));
  code.notes = null;
}

let areCopies = false;

/** They do not announce what they assign. */
export function hasCopies(): boolean {
  return areCopies;
}

export function noteCopies(): void {
  if (!areCopies) dropPlaits("copies come"), E.unpackKin(true);
  areCopies = true;
  setPriceOfMemory();
}

/** Without copies there is less time to spare. */
export function setPriceOfMemory(): void {
  priceMemory(areCopies ? 1000 : 550);
  if (areCopies) collectFirstAfter(4 << 20);
}

/** It gets another value than the first. */
export function noteChanging(info: E.ScopeInfo, i: int, isAnnounced: boolean = false): void {
  "use noinline";
  if (info.writes === null || info.writes[i] === E.Assigned.Often) return;
  info.writes[i] = isAnnounced && info.byOthers?.[i] === 0 ? E.Assigned.ByOwner : E.Assigned.Often;
  if (info.relied?.has(i) === true) dropPlaitsByVariable(info, i);
}

/** How often plaits have been wrong about an export that is just a value. */
export const supplied = { changes: 0 as int };

export function exportChanges(it: E.Import): void {
  if (it.scope !== null) return noteChanging(it.scope.info, it.index);
  if (it.vars[it.index] === undefined || !plaits.some(each => each?.hasSupplies === true)) return;
  supplied.changes++;
  breakAll("an export changes", each => each.hasSupplies);
}

export function dropPlaitsByVariable(info: E.ScopeInfo, i: int): void {
  info.relied!.delete(i);
  breakAll("a variable changes", it => it.variables.has(variableIn(it.infos.indexOf(info), i)));
}

export function dropPlaitsWithin(shape: E.Shape): void {
  breakAll("an object has grown", it => it.compact.some(other => other.count >= shape.count && !other.isCompact));
}

export function dropPlaitsFrom(stem: E.Shape): void {
  breakAll("an object has got what it used to inherit", it => it.stems.some(other => other === stem));
}

export function dropPlaitsOn(block: E.Block): void {
  breakAll("bytes have moved", it => it.blocks.includes(block));
}

export function dropPlaitsTrusting(shape: E.Shape): void {
  if (!shape.isDict) familyOf(shape).disappoint();
  shape.growsLate ||= shape.count >= LARGE && !shape.isDict;
  for (const it of plaits) {
    if (it === null || it.isStale || !it.trusted.some(other => other === shape)) continue;
    it.code.notes!.attempts--;
    letDown(it, "an object has another shape");
  }
}

export function dropPlaitsBy(info: E.ScopeInfo): void {
  info.isRelied = false;
  info.relied = null;
  breakAll("a scope is not what it was", it => it.infos.includes(info));
}

/** It hears of it if what is inherited under its key changes. */
class Reliance extends Cache {
  plaits: Gc<Plait[]> = [];
  /** For each, where it has begun to look, if that says which changes matter: which of its `starts`, or -1. */
  starts: Gc<int[]> = [];
  tidyAt = 16;

  keep(isKept: (it: Plait, start: JSObject | null) => boolean): void {
    const kept = this.plaits.map((it, i) => plaits[it.id] === it && isKept(it, this.starts[i] < 0 ? null : it.starts.at(this.starts[i] >>> 0)));
    this.plaits = this.plaits.filter((_, i) => kept[i]);
    this.starts = this.starts.filter((_, i) => kept[i]);
    this.tidyAt = 2 * this.plaits.length + 16;
  }
}
const reliances = new Map<Key, Reliance>();
/** How often properties of that name have not kept their values. */
const letDowns = new Map<Key, int>();

export function isUnsteady(key: Key): boolean {
  return (letDowns.get(key) ?? 0) >= 2;
}

export function relyOn(it: Plait, key: Key, start: JSObject | null): void {
  let known = reliances.get(key);
  if (known === undefined) reliances.set(key, (known = new Reliance(key)));
  known.isRelied = true;
  E.dependOnProtos(known);
  const at = start === null ? -1 : it.starts.add(start);
  if (known.plaits.at(-1) === it && known.starts.at(-1) === at) return;
  if (known.plaits.push(it) === known.starts.push(at) && known.plaits.length > known.tidyAt) known.keep(() => true);
}

/** `key`: without coming by a property of that name */
function leadsTo(start: JSObject, o: JSObject, key: Key | null): boolean {
  let at: JSObject | null = start;
  while (at !== null && at !== o && (key === null || at.shape.find(key) < 0)) at = at.shape.proto;
  return at === o;
}

/** `of`: what changes, if that is known. `isNamed`: just the property of that name. */
export function noteLetDown(c: Cache, of: JSObject | null, isNamed: boolean): void {
  const [known, meant] = [c as Reliance, [] as Plait[]];
  known.keep((it, start) => (of !== null && start !== null && !leadsTo(start, of, isNamed ? c.key : null)) || meant.push(it) === 0);
  if (known.plaits.length > 0) E.dependOnProtos(known);
  else reliances.delete(c.key);
  if (isNamed && meant.some(it => !it.isStale)) {
    letDowns.set(c.key, (letDowns.get(c.key) ?? 0) + 1);
    if (of?.shape.isDict === true) of.shape.hasChanged = true;
  }
  for (const it of meant) letDown(it, textPlus("a property changes: ", E.keyText(c.key).slice(0, 200)));
}

// ── when ──

/** If it `mayWait`, it may have no bolt yet. */
function plaitFor(fn: Closure, loop: i32, self: JS, given: Args, scope: Scope, isResumed = false, mayWait = false): Plait | null {
  "use gate";
  const notes = notesOf(fn.code);
  if (isPreserved() || E.debugging.by !== null || E.observing.isOn || fn.realm !== realm) return null;
  if ((spare.length === 0 && plaits.length === MOST_PLAITS) || allowed-- <= 0) return null;
  notes.isShared ||= fn.scope.info.made > 1 && (loop < 0 || isResumed) && !isEager;
  const key = isResumed ? ~loop : loop;
  if (isResumed && !notes.gates.has(key) && notes.gates.size >= MOST_RESUMPTIONS) return null;
  const isNew = (isResumed || loop >= 0) && !notes.begun.has(key);
  if (isNew) notes.attempts = notes.plait === null && !isResumed && callsOf(fn.code) <= 1 ? 0 : Math.max(notes.attempts - 1, 0);
  notes.mayRunOnce = fn.code.runsOnce || (loop >= 0 && (notes.begun.size === 0 ? isFirstCall(fn.code) && isCalledByNoLoop(fn) : notes.mayRunOnce));
  if (isNew) notes.begun.add(key);
  const it = new Plait(fn.code, realm, loop, notes.isShared ? null : fn, isResumed);
  it.id = spare.pop() ?? (plaits.push(null) - 1) & 0xffff;
  if (loop < 0) it.ownGate = gateOf(fn.code, notes.owner[0] ?? fn);
  it.gate = loop < 0 ? gateOf(fn.code, null) : (notes.gates.get(key) ?? newGate());
  if (loop >= 0) notes.gates.set(key, it.gate);
  plaits[it.id] = it;
  E.kin.era = it.serial | 0;
  it.keep(fixed<JS>(0, undefined));
  it.isRich = notes.isRich || isResumed || AFTER === 1;
  const since = performance.now();
  const trouble = it.gate === 0 || ++notes.attempts > MOST_ATTEMPTS ? "enough" : make(it, fn, self, given, scope, mayWait && (!isEager || E.isTried()));
  const took = (k: int): number => Math.round((times[k] - times[k - 1]) * 1000);
  if (tells) console.error(`plait: ${titleOf(fn.code)}@${loop} ${trouble} ${it.codes.length} codes, ${it.size} stitches, ${it.isRich ? "rich" : "lean"}, again ${times[4]}, ${took(1)} + ${took(2)} + ${took(3)} us`);
  noteMade(fn.code, since, (it.cost = Math.min(performance.now() - since, mostItTakes())), it.isRich);
  return trouble === LATER || isMade(it, trouble) ? it : null;
}

function isMade(it: Plait, trouble: string): boolean {
  const notes = notesOf(it.code);
  if (trouble === "" && notes.attempts === 1 && !notes.isRich) plaiting.units += it.code.ops.length;
  if (trouble === "" && E.isTiered) E.notePlaited();
  [tallies[it.id], it.lookedAt] = [patienceOf(it), performance.now()];
  if (trouble === "") return watchClosely(), true;
  plaits[it.id] = null;
  spare.push(it.id);
  notes.isRefused ||= trouble === "enough";
  notes.isAwkward ||= it.loop < 0 && trouble !== LATER && notes.plait === null;
  return false;
}

/** With `LATER`, what it would have counted on has changed meanwhile. */
export function receive(it: Plait, trouble: string): void {
  const [isThere, notes] = [isMade(it, trouble), notesOf(it.code)];
  if (tells) console.error(`plait: ${titleOf(it.code)}@${it.loop} has come: ${trouble} ${it.size} stitches`);
  if (it.loop < 0) [notes.isOrdered, it.code.due] = [false, notes.dueThen];
  if (it.loop < 0 && isThere) wear(it);
  if (it.loop < 0 && notes.plait !== null && !isThere) tallies[notes.plait.id] = trouble === LATER ? -1 : NEVER_AGAIN;
  else if (it.loop < 0 && trouble === LATER) lookAtSoon(it.code);
  if (it.loop < 0 || isThere || notes.atLoops.get(it.loop) !== it) return;
  if (trouble === LATER) notes.atLoops.delete(it.loop);
  else notes.atLoops.set(it.loop, null);
}

/** It has turned out to be busy. */
function reconsider(code: Code): void {
  const by = notesOf(code).passedOverBy.splice(0);
  if (code.ops.length > Math.max(tune[2], longestIfStraight(code)) && !code.source.isInternal && notesOf(code).size > littleOf(code)) return;
  const all = by.filter((id, i) => (i & 1) === 0 && plaits[id]?.serial === by[i + 1] && !plaits[id]!.isVoid && !notesOf(plaits[id]!.code).hasReconsidered);
  const each = new Set<int>(all);
  if (each.size > (code.source.isInternal ? 4 : 1) || !canAfford(tune[9]) || (caution() > 0.4 && !isEager)) return;
  for (const id of each) {
    notesOf(plaits[id]!.code).hasReconsidered = true;
    letDown(plaits[id]!, "it should have " + code.name + " in place");
  }
}

function plaitEntry(fn: Closure, self: JS, given: Args): void {
  const code = fn.code;
  notesOf(code).isDue = false;
  const it = plaitFor(fn, -1, self, given, fn.scope, false, true);
  if (it === null) return;
  if (it.bolt !== 0) return wear(it);
  [code.notes!.isOrdered, code.notes!.dueThen, code.due] = [true, code.due, SOON];
}

/** Calls or rounds */
const SOON: i32 = 4;

/** Whether the count of its calls has only run out to see if the plait has come. */
export function looksOut(code: Code): boolean {
  if (code.notes?.isOrdered !== true) return false;
  code.due = SOON;
  E.collect(false);
  return true;
}

function wear(it: Plait): void {
  const code = it.code;
  code.notes!.plait = it;
  [code.notes!.size, code.notes!.bulk] = [it.size, it.inPlace + it.passedOver];
  if (!isPlainEntry(code)) return retire(it, "it has come too late");
  if (code.isPlain && !(code.needsArguments && it.takes === Takes.Laid)) code.anyGate = it.gate;
  if (code.isBase && !code.needsArguments) code.newGate = it.gate;
  E.setEntry(code, throughGate);
  if (code.anyGate !== 0 && !code.needsArguments && code.parameters < shortWays.length) code.call = shortWays[code.parameters];
  reconsider(code);
}

const WANTED = 1 << 28;

/** After `more` calls, or what comes to as much, in which so many `units` have run */
function isRipe(code: Code, more: int, units: number): boolean {
  noteRun(code, units);
  code.busy = Math.min(code.busy + more, WANTED) | 0;
  if (code.busy < AFTER || !(isEager || hasLostEnough(code))) return false;
  code.busy = 0;
  return notesOf(code).wait-- <= 0;
}

/** How many calls one of it counts for. */
export function weightOf(code: Code): int {
  if (code.ops.length < tune[12]) return 1;
  return (code.weight ||= Math.min(1 + Math.trunc((unitsOfCall(code) - 20) / tune[12]), 4) & 7);
}

/** After how many calls of its cloth */
export function firstLookAt(code: Code): int {
  return Math.trunc(tune[18] / weightOf(code));
}

export function callsBetweenLooks(code: Code): int {
  return mayBePlaited(code) ? Math.min(Math.trunc(AFTER / weightOf(code)) + 1, E.MANY_USES) : E.MANY_USES;
}

/** Roughly. */
export function callsOf(code: Code): int {
  return code.calls + (code.cloth === null ? 0 : Math.max(firstLookAt(code) - code.due, 0));
}

function isFirstCall(code: Code): boolean {
  const lessons = code.lessons;
  return !code.source.isInternal && (lessons === null ? code.due >= E.FIRST_DUE - 1 : lessons.wasFirstCall && callsOf(code) <= 1);
}

function isCalledByNoLoop(fn: Closure): boolean {
  let [seen, holds] = [0, true];
  E.eachFrame((it, pc) => (holds = seen++ === 0 ? it === fn : !isInLoop(it.code, pc)) && !it.code.runsOnce, true);
  return holds;
}

const isPlainEntry = (code: Code): boolean => code.entry === E.interpret || code.entry === code.cloth;

/** It has been called often. Whether it has a plait now, or soon. */
export function noteBusy(fn: Closure, self: JS, args: Args): boolean {
  const code = fn.code;
  if (!mayBePlaited(code)) return false;
  E.collect(false);
  code.due = Math.min(code.due, callsBetweenLooks(code)) | 0;
  code.calls = (code.calls + code.due) | 0;
  if (code.busyAt !== 0 && code.busyAt !== placeOf(fn)) notesOf(code).isShared = true;
  code.busyAt = placeOf(fn);
  const calls = code.due + (code.hasBeenBusy ? 0 : 128.5);
  code.hasBeenBusy = true;
  if (canBeEntered(code) && isPlainEntry(code) && code.notes?.isOrdered !== true && (code.notes?.isDue === true || isRipe(code, code.due * weightOf(code), calls * unitsOfCall(code)))) plaitEntry(fn, self, args);
  return code.notes?.isOrdered === true || code.entry === throughGate;
}

function lookAtNextRound(code: Code): void {
  if (code.reentry === E.countedCall || code.refusedAt !== 0) E.refund(code.wait);
  code.granted = (Math.max(code.granted - code.wait, 0) + 1) & 0xffff;
  code.wait = 0;
}

function noteStranger(notes: Jottings, pc: u32): boolean {
  if (++notes.strangers < 4) return false;
  notes.isShared = true;
  for (const it of [...notes.atLoops.values()]) {
    if (it === null || it.sole === null) continue;
    notes.attempts--;
    retire(it, "another closure");
  }
  [notes.wanted, notes.wait, notes.patience] = [pc, 0, 0];
  return false;
}

/** At a loop. Whether to go on with `entering`. */
export function wantsPlait(fn: Closure, self: JS, pc: u32, base: u32, scope: Scope, isDue: boolean): boolean {
  "use noinline";
  const code = fn.code;
  if (!mayBePlaited(code) || isAsked()) return false;
  E.collect(false);
  let it = code.notes?.atLoops.get(pc);
  if (it === undefined) {
    const isOneByOne = code.notes !== null && code.notes.atLoops.size > 0;
    const rounds = isDue ? code.granted : 1;
    if (isDue) code.granted = code.wait & 0xffff;
    if (isOneByOne && code.cloth !== null) lookAtNextRound(code);
    const isCalled = code.due !== code.formerDue;
    code.formerDue = code.due;
    code.rounds = (code.rounds + rounds) | 0;
    if (code.cloth === null && code.chill > 3 && !isEager) code.chill = (code.chill - 3) | 0;
    const isWanted = code.notes?.wanted === pc;
    if (isWanted && code.notes!.patience-- > 0) {
      lookAtNextRound(code);
      return false;
    }
    if (code.rounds < (isEager ? 1 : 128) && !isWanted) return false;
    const size = sizeOfLoop(code, pc);
    const toACall = isEager ? 1 : Math.min(Math.max(code.ops.length / Math.max(size, tune[5]), 1), 8);
    const more = Math.trunc(isWanted ? WANTED : code.rounds / toACall);
    const units = 0 + code.rounds * (unitsOfRound(code, size) + (isOneByOne ? 40 : 0));
    code.rounds = 0;
    if (!isRipe(code, more, units) || !hasRoom(base)) return false;
    const [notes, given] = [notesOf(code), new Args(base, code.registers)];
    notes.wanted = -1;
    if (isCalled && !notes.isDue && notes.plait === null && !notes.isOrdered && canBeEntered(code) && isPlainEntry(code)) {
      notes.cause = pc;
      plaitAtNextCall(code);
      return false;
    }
    notes.atLoops.set(pc, (it = plaitFor(fn, pc, self, given, scope, false, true)));
  }
  if (it !== null && (it.sole ?? fn) !== fn) return noteStranger(code.notes!, pc);
  if (it === null || it.realm !== realm || !hasRoom(base)) return false;
  lookAtNextRound(code);
  if (it.bolt === 0) code.wait = SOON;
  if (it.bolt === 0) return false;
  entering.plait = it;
  return true;
}

/** Where a copy has handed over. The registers are at the top of the stack. */
export function goOnInPlait(fn: Closure, self: JS, pc: u32, scope: Scope): void {
  "use noinline";
  const [code, base] = [fn.code, vm.top];
  if (!mayBePlaited(code) || code.isResumable || isAsked() || !hasRoom(base)) return;
  E.setTop(base + code.registers);
  const notes = notesOf(code);
  let it = notes.atLoops.get(pc);
  if (it === undefined) {
    const arrivals = (notes.arrivals.get(pc) ?? 0) + 1;
    notes.arrivals.set(pc, arrivals & 255);
    const isDue = (arrivals >= 256 || isEager) && isRipe(code, isEager ? 1 : 1024, leftovers.areExpected ? 256 * unitsOfCall(code) : 1e6);
    if (isDue) notes.atLoops.set(pc, (it = plaitFor(fn, pc, self, new Args(base, code.registers), scope)));
  }
  E.setTop(base);
  if (it != null && it.bolt !== 0 && it.realm === realm && (it.sole ?? fn) === fn) entering.plait = it;
}

/** A copy that has not said where it is may have been left the position of a plait that is no more. */
function plaitAt(position: u32): Plait | null {
  const it = plaits.at((position >>> 16) & (MOST_PLAITS - 1));
  return it != null && it.bolt !== 0 && (position & 0xffff) * Place.Size < it.places.length ? it : null;
}

/** One of many, from a plait */
export function noteCallOfCopy(code: Code): void {
  "use cold";
  if (code.isNative) return code.ops.length <= tune[2] && !code.source.isInternal ? E.blameCalled(code) : undefined;
  const at = E.framePositions[vm.depth & 0xffff], it = at >= E.IN_COPY + IN_PLAIT ? plaitAt(at - E.IN_COPY) : null;
  if (it === null || it.isVoid) return;
  it.code.notes!.attempts--;
  letDown(it, code.name + " has no copy any more");
}

export function callInPlait(i: u32): E.CallInCopy | null {
  const it = plaitAt(i);
  if (it === null) return null;
  const at = (i & 0xffff) * Place.Size;
  const around = it.places[at + Place.Around] === 0 ? 0 : E.IN_COPY + (i & ~0xffff) + it.places[at + Place.Around] - 1;
  const fn = it.places[at + Place.Closure] === 0 ? null : (it.constant(it.places[at + Place.Closure] - 1) as Closure);
  return new E.CallInCopy(it.codes[it.places[at]], it.places[at + Place.Pc], 0, around, fn);
}

/** What has thrown, while the interpreter takes over. */
export const rescue = { thrower: null as JSObject | null, further: null as JSObject | null };

/** What is being called there, unless that has a frame. With `by`, what that has been handed to call. Only plaits say. */
export function nativeInCopy(position: u32, depth: u32, by: JSObject | null): JSObject | null {
  const it = position < E.IN_COPY + IN_PLAIT ? null : plaitAt(position);
  if (it === null) return null;
  const at = (position & 0xffff) * Place.Size, native = it.places[at + Place.Native];
  if (native >= ON_STACK) return E.nativeNotedAt(it.codes[it.places[at]], it.places[at + Place.Pc], E.frameBases[depth & 0xffff], native - ON_STACK, by);
  return native === 0 || by !== null ? null : E.withoutFrame(it.constant(native - 1), E.TDZ);
}
