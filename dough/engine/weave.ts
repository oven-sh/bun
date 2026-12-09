"use dough";
import { getenv, guard, isPreserved, lonely, takeCloth, traitsOf, unweave, weak, weave } from "dough";
import { endChoosing } from "./weave-ways.ts";
import { beginPlan, By, chosen, eachNext, ENTER, exits, guestAt, handlers, Head, head, isDropped, isTarget } from "./weave-plan.ts";
import { giveUpRoom, makeRoom, MOST_CLEARED, NOT_YET, noteGuest, planCloth, size, sketch, stitchAt, work } from "./weave-plan.ts";
import { beginChoosing, Body, choose, frames, hasNotRun, keyed, kindMet, LAST_LEVEL, Lessons, likelyIn, Lists, notePast } from "./index.ts";
import { frameBases, lookAtCall, noteLike, Scope, vm, ways } from "./index.ts";
import { AT_FIRST, Code, collect, countedCall, FIRST_DUE, interpret, isCalm, isTiered, isWorthOrdering, noteActive, noteEffort } from "./index.ts";
import { observing, Op, order, Order, profilePath } from "./index.ts";
import { Closure, dropLonelyPlaits, flight, framePositions } from "./index.ts";
import { dropPlaits, dropPlaitsWith, effort, ending, firstLookAt, grantCalls, mayBePlaited, noteBreak, PIECE, refund, roundsAtATime, setEntry } from "./index.ts";
import { asCache, noteNews, tellWoven, treadFor, unsettleAll, watching, waysBack } from "./index.ts";
import type { Answer, Entry, JS } from "./index.ts";

/** To call it by its name would make another copy of it. */
export const interpreter: { run: Entry } = { run: interpret };

export const canWeave = traitsOf<Entry>(interpret, ENTER) !== 0;

export const enum Heat {
  OfRound = 1,
  OfCall = 32,
}
/** From when a function is first observed, and from when one of its loops has been. */
const UNTIL_SEEN = Number(getenv("DOUGH_WEAVE_AGAIN") ?? 24 * Heat.OfCall) | 0;
const UNTIL_LOOP_SEEN = 64;
const MOST_UNITS = 1 << 20;


/** How many scopes the function has made by then. */
let scopesAt: Gc<Uint8Array> = new Uint8Array(0);
const guests = new Map<u32, Body>();
function reach(pc: u32, by: By, ops: Fixed<u16>, scopes: int): void {
  if (pc + 8 > ops.length) return;
  isTarget[pc] |= by;
  if (stitchAt[pc] !== 0) return;
  work.push(pc);
  stitchAt[pc] = 1;
  scopesAt[pc] = scopes & 255;
}

/** Finds the instructions to which something leads. */
function explore(lessons: Lessons): void {
  const text = lessons.text;
  const ops = text.ops;
  const isPicky = text.code.observed === null && !lessons.isLast;
  const saved = new Map<u16, int>();
  while (work.length > 0) {
    const pc = work.pop()!;
    const op = text.opAt(pc);
    if (isPicky && pc >= lessons.passed && hasNotRun(ops, text.caches, lessons, pc, op)) {
      stitchAt[pc] = NOT_YET;
      continue;
    }
    if (op === Op.SaveScope) saved.set(ops[pc + 1], scopesAt[pc]);
    const more = op === Op.PushScope || op === Op.PushWith ? 1 : op === Op.PopScope ? -1 : 0;
    const scopes = op === Op.RestoreScope ? (saved.get(ops[pc + 1]) ?? 255) : scopesAt[pc] + more;
    eachNext(ops, pc, op, (to, by) => reach(to, by, ops, scopes));
  }
}

function makeAllRoom(units: int): void {
  makeRoom(units);
  if (scopesAt.length >= units) return;
  const scopes = scopesAt;
  (scopesAt = new Uint8Array(units * 2)).set(scopes);
}

/** What is still to be observed is left to the interpreter. */
const isLeft = (code: Code, pc: u32): boolean =>
  stitchAt[pc] === NOT_YET || (pc < code.ops.length && (code.observed?.counts[pc] ?? AT_FIRST) < AT_FIRST);

/** So many instructions may a function have that is put in place of a call, the first time and later. */
const MOST_AT_FIRST = Number(getenv("DOUGH_WEAVE_IN_PLACE") ?? 12) | 0;
const MOST_LATER = 3 * MOST_AT_FIRST;
let outside: Scope | null = null;

function invite(lessons: Lessons, around: Body | null, found: Body[]): void {
  const text = lessons.text;
  const [ops, code] = [text.ops, text.code];
  beginChoosing(Math.max(code.registers, code.extent));
  for (let pc = around?.start ?? 0, end = around?.end ?? code.ops.length; pc < end; pc++) {
    if (stitchAt[pc] === 0 || isLeft(code, pc)) continue;
    const op = text.opAt(pc);
    const level = op === Op.Call || op === Op.CallMethod ? lessons.levelAt(pc) : LAST_LEVEL;
    const most = lessons.isFirst ? MOST_AT_FIRST : MOST_LATER;
    const body = level < LAST_LEVEL ? text.bodyFor(pc, likelyIn(ops[pc + 2]), around, level, most, MOST_LATER) : null;
    notePast(text, pc, op, scopesAt[pc], outside);
    if (body === null) continue;
    guests.set(pc, body);
    noteGuest(pc, body.start + body.end * 65536);
    found.push(body);
    isTarget[pc + (exits(op) & 255)] |= By.Jumping;
  }
}

function exploreAll(lessons: Lessons): void {
  const text = lessons.text;
  const code = text.code;
  text.refresh();
  giveUpRoom(text.ops.length);
  makeAllRoom(text.ops.length);
  for (let i = 2; i < code.handlers.length; i += 4) {
    if (code.observed !== null || lessons.isLast || lessons.hasMissed(code.handlers[i])) reach(code.handlers[i], By.Both, text.ops, 0);
  }
  reach(0, By.Both, text.ops, 0);
  explore(lessons);
  guests.clear();
  const found: Body[] = [];
  if (MOST_AT_FIRST > 0 && code.ops.length < 50000) invite(lessons, null, found);
  while (found.length > 0) {
    text.refresh();
    lessons.grow();
    makeAllRoom(text.ops.length);
    for (const it of found) reach(it.start, By.Falling, text.ops, 0);
    explore(lessons);
    for (const it of found.splice(0)) invite(lessons, it, found);
  }
  lessons.expectsNews ||= lessons.isFirst && text.putOff <= MOST_LATER;
}

function canBeEntered(code: Code): boolean {
  return !code.isResumable && !code.needsArguments && code.registers < 65536 && code.locals <= MOST_CLEARED;
}

function chooseAll(lessons: Lessons, start: u32, end: u32): void {
  const text = lessons.text;
  const [ops, code] = [text.ops, text.code];
  /** Something else says whether it has been here. */
  let isTold = true;
  for (let pc = start; pc < end; pc++) {
    if (stitchAt[pc] === 0) continue;
    isTold &&= pc === start || (isTarget[pc] & By.Jumping) === 0;
    if (isLeft(code, pc)) isTarget[pc] |= By.IsLeft;
    if ((isTarget[pc] & By.IsLeft) !== 0 || isDropped(ops, pc)) continue;
    if (code.observed !== null && pc < code.ops.length) code.observed.isWoven[pc] = 1;
    const [op, guest] = [text.opAt(pc), guestAt[pc]];
    choose(lessons, pc, op, guest === 0 ? null : guests.get(pc)!);
    const [isCall, body] = [op === Op.Call || op === Op.New, start === 0 ? null : text.bodyAt(pc)];
    const number = isCall && !isTold && mayBePlaited(code) ? treadFor(body?.fn.code ?? code, body?.origin(pc) ?? pc) : 0;
    chosen.push(ways.length >>> 0, number === 0 ? (keyed + 1) >>> 0 : number + 1);
    isTold = (isTold || isCall || op === Op.GetProp || op === Op.SetProp || op === Op.GetGlobal) && ((exits(op) >> 8) & 255) === 0;
    if (lessons.isOpen(pc, op)) isTarget[pc] |= By.IsOpen;
    notePast(text, pc, op, scopesAt[pc], outside);
    noteLike(text, pc, op);
    if (guest !== 0) chooseAll(lessons, guest & 0xffff, guest >>> 16);
  }
}

/** All that depends on what the program has done. */
function survey(code: Code, lessons: Lessons, by: Heat, self: JS): void {
  const running = frames[vm.depth & 0xffff];
  outside = running?.code === code ? running.scope : null;
  beginPlan(code.ops, code.ops.length >>> 0);
  exploreAll(lessons);
  const registers = Math.max(code.registers, code.extent);
  [head[Head.Registers], head[Head.Parameters], head[Head.Locals]] = [registers >>> 0, code.parameters >>> 0, code.locals >>> 0];
  head[Head.IsEntered] = canBeEntered(code) ? 1 : 0;
  head[Head.NeedsArguments] = code.needsArguments ? 1 : 0;
  head[Head.DropsLoops] = code.reentry === null && lessons.isLast && !ending.isExpected && !mayBePlaited(code) ? 1 : 0;
  head[Head.IsObserved] = code.observed !== null ? 1 : 0;
  if (code.reentry === countedCall && !watching.takesNotes && code.ops.length > PIECE) {
    for (const pc of waysBack(code)) isTarget[pc] |= By.IsIdle;
  }
  for (let i = 2; i < code.handlers.length; i += 4) handlers.push(code.handlers[i]);
  beginChoosing(registers);
  const known = by === Heat.OfCall ? code.parameters : code.locals;
  if (outside !== null && code.observed === null) lookAtCall(registers, frameBases[vm.depth & 0xffff], known, self);
  chooseAll(lessons, 0, code.ops.length >>> 0);
  endChoosing();
  outside = null;
}

function woven(lessons: Lessons): Entry | null {
  const plan = planCloth(lessons.text.ops);
  lessons.begin(size);
  (lessons.worn = new Lists(lessons)).name();
  noteEffort(lessons.text.ops.length);
  return weave<Entry>(interpret, plan, lessons.text.ops);
}

/** Meanwhile the function keeps the cloth that it has. */
class Ordered extends Order {
  private readonly lists: Lists;

  constructor(private readonly code: Code) {
    super();
    this.lists = new Lists(code.lessons!);
  }

  receive(answer: Answer | null): void {
    "use gate";
    const [code, lessons] = [this.code, this.code.lessons!];
    const [isWanted, old] = [lessons.order === this, code.cloth];
    this.lists.name();
    const made = takeCloth<Entry>(interpret, this.ticket, isWanted, this.lists.units);
    if (!isWanted) return;
    lessons.order = null;
    staysHere ||= made === null;
    if (made === null || answer === null) return weaveAgain(code);
    lessons.begin(answer.size >>> 0);
    lessons.worn = this.lists;
    keep(code, (code.cloth = made));
    if (code.entry === old) setEntry(code, made);
  }
}

const FEWEST_UNITS = 20;
let staysHere = false;

/** All that has been woven and not given back, and for what. */
let owners = weak<Code>(64);
let cloths: Entry[] = [];

export function hasWoven(): boolean {
  return cloths.length > 0;
}

function keep(code: Code, cloth: Entry): void {
  if (cloths.length === owners.length) {
    const [old, all] = [owners, cloths.splice(0)];
    const isInUse = (i: int): boolean => old[i]?.cloth === all[i];
    owners = weak<Code>(2 * all.filter((_, i) => isInUse(i)).length + 64);
    for (let i = 0; i < all.length; i++) old[i]?.lessons?.text.forgetHosts();
    for (const [i, it] of all.entries()) {
      if (isInUse(i)) keep(old[i]!, it);
      else unweave<Entry>(it);
    }
  }
  code.lessons!.text.noteHost((code.lessons!.number = cloths.length >>> 0));
  owners[cloths.push(cloth) - 1] = code;
}

/** What `lonely` returns after a full collection. Below are plaits. */
const COLLECTED = 65536;
const ATTEMPTS = 64;
class Sign {}
let sign = weak<Sign>(0);
/** They have a guest that may be of no more use, and have been running. */
const wasteful: Code[] = [];
let attempts = 0;
let looks: u32 = 0;

function setSign(): void {
  guard<Sign>((sign = weak<Sign>(2)), COLLECTED);
  sign[1] = new Sign();
}

function noteRunning(): void {
  looks = (looks + 1) >>> 0;
  for (let depth = 0; depth <= vm.depth + 1; depth++) noteSeen(frames[depth & 0xffff] ?? null);
  for (let i = 0; i < flight.frames.length; i++) noteSeen(flight.frames[i]);
}

function noteSeen(fn: Closure | null): void {
  const lessons = fn?.code.lessons;
  if (lessons != null) lessons.seenAt = looks;
}

function tidy(code: Code): void {
  const lessons = code.lessons!, isInUse = lessons.seenAt === looks || lessons.order !== null;
  if (!lessons.text.hasWaste) return isInUse ? undefined : lessons.trim();
  if (isInUse) return void wasteful.push(code);
  takeOff(code, UNTIL_SEEN);
  code.cloth = null;
  lessons.forgetFormer();
}

/** A call is about to be made. Whether plaits have kept something alive */
export function letGoOfTheLonely(): boolean {
  let tag = lonely();
  if ((tag === 0 && (wasteful.length === 0 || attempts-- <= 0)) || isPreserved()) return false;
  const plaits: u32[] = [];
  let isCollected = false;
  for (; tag !== 0; tag = lonely()) {
    if (tag === COLLECTED) isCollected = true;
    else plaits.push(tag);
  }
  if (plaits.length > 0 || isCollected) dropLonelyPlaits(plaits);
  noteRunning();
  const waiting = wasteful.splice(0);
  if (!isCollected) for (const code of waiting) tidy(code);
  if (!isCollected) return plaits.length > 0;
  attempts = ATTEMPTS;
  unsettleAll();
  for (let i = 0; i < cloths.length; i++) if (owners[i]?.cloth === cloths[i]) tidy(owners[i]!);
  return plaits.length > 0;
}

let isOff = !canWeave || profilePath !== undefined || (watching.isOn && !isTiered);
/** What may have to be observed again. */
const worn: Code[] = [];

/** At that depth or below */
function isRunning(code: Code, depth: int): boolean {
  for (let i = depth; i >= 0; i--) if (frames[i & 0xffff]?.code === code) return true;
  return false;
}

asCache(() => {
  for (let i = 0; i < cloths.length; i++) {
    const code = owners[i];
    if (code == null || code.cloth !== cloths[i] || !code.lessons!.hasWaste || isRunning(code, vm.depth)) continue;
    takeOff(code);
    code.cloth = null;
    code.lessons!.forgetFormer();
  }
});

function weaveFor(code: Code, by: Heat, self: JS): Entry | null {
  "use gate";
  "use cold";
  code.chill = 1;
  const [isCounted, isSeen] = [isTiered && code.reentry !== null, code.observed !== null];
  if (isPreserved()) return null;
  if (isSeen && !code.isActive) noteActive(code);
  if (isSeen ? !isCalm() : isCounted && observing.isOn && by === Heat.OfCall && code.cloth === null && effort.leastUses === 0) return null;
  collect(false);
  noteBreak();
  code.chill = 0;
  if (isOff || code.ops.length > MOST_UNITS) return null;
  if (code.cloth === null || code.isOutgrown) {
    const [lessons, at] = [(code.more().lessons ??= new Lessons(code)), framePositions[vm.depth & 0xffff]];
    if (by === Heat.OfRound && at < code.ops.length) lessons.passed = Math.max(lessons.passed, at);
    const [isFirst, until] = [code.cloth === null, mayBePlaited(code) ? firstLookAt(code) : MANY_USES];
    if (isFirst) noteNews();
    if (isFirst) lessons.wasFirstCall = code.due >= FIRST_DUE - 1;
    const canForget = lessons.hasWaste && !isRunning(code, vm.depth - 1);
    if (canForget) lessons.forgetFormer();
    const canWait = !isFirst && !canForget && !lessons.isUrgent && !isSeen && !staysHere && isWorthOrdering(code.ops.length >= FEWEST_UNITS);
    survey(code, lessons, by, self);
    lessons.isUrgent = false;
    lessons.order = null;
    if (canWait) {
      lessons.text.noteHost(lessons.number);
      order((lessons.order = new Ordered(code)), sketch(lessons.text.ops));
    } else {
      if (cloths.length === 0) setSign();
      const made = woven(lessons);
      isOff = made === null;
      if (made === null) return (code.cloth = null);
      keep(code, (code.cloth = made));
    }
    code.isOutgrown = false;
    code.due = Math.min(code.due, until) | 0;
    if (isFirst && isCounted) grantCalls(code, until);
    tellWoven(code);
  }
  if (code.entry === interpret && canBeEntered(code)) setEntry(code, code.cloth!);
  if (isCounted) worn.push(code);
  return code.cloth;
}

export function warm(code: Code, by: Heat, self: JS): Entry | null {
  "use inline";
  code.chill = (code.chill - by) | 0;
  return code.chill <= 0 ? weaveFor(code, by, self) : null;
}

/** The interpreter takes over at the next call or round. */
export function takeOff(code: Code, until: i32 = 1): void {
  if (isOff && code.cloth === null) return;
  code.chill = Math.max(code.chill, until) | 0;
  if (code.entry === code.cloth) setEntry(code, interpret);
  if (code.cloth === null || code.reentry !== countedCall || !watching.takesNotes) return;
  refund(code.wait);
  code.wait = 0;
}

export function takeOffAll(): void {
  for (const code of worn.splice(0)) takeOff(code);
}

/** The instructions have changed, or are going to be observed. */
export function discard(code: Code): void {
  dropPlaitsWith(code);
  takeOff(code, code.observed === null ? 1 : UNTIL_SEEN);
  code.cloth = null;
  if (code.lessons !== null) code.lessons!.order = null;
  moveOut(code);
}

/** It is to be called again. */
export function moveOut(code: Code): void {
  const hosts = code.hosts;
  if (hosts === null) return;
  code.hosts = null;
  for (const i of hosts) {
    const host = i < cloths.length ? owners[i] : null;
    if (host?.lessons?.text.forget(code) !== true) continue;
    host.lessons!.isUrgent = true;
    host.lessons!.order = null;
    weaveAgain(host);
  }
}

function weaveAgain(code: Code): void {
  code.isOutgrown = true;
  takeOff(code);
}

export function discardAll(): void {
  dropPlaits("all is discarded");
  for (let i = 0; i < cloths.length; i++) {
    const code = owners[i];
    if (code != null) discard(code);
  }
}

/** If so, it can run where it is from now on. If not, the interpreter is not to put the cloth on when it takes over. */
export function hasBeenSeen(code: Code, pc: u32): boolean {
  const has = (code.ops[pc] & 255) !== Op.Profile && code.observed!.counts[pc] >= AT_FIRST;
  if (has) code.lessons!.text.restore(pc);
  else takeOff(code, Heat.OfCall + 1);
  return has;
}

/** An instruction that has been observed often enough. */
export function noteUnwoven(code: Code, isNewLoop: boolean): void {
  if (code.cloth === null || code.lessons!.areOver) return;
  code.isOutgrown = true;
  if (isNewLoop) takeOff(code, UNTIL_LOOP_SEEN);
}

export const MANY_USES = 1000;

function noteUse(code: Code, times: u32): void {
  const lessons = code.lessons!;
  if ((lessons.uses += times) < MANY_USES) return;
  lessons.uses = 0;
  if (lessons.hasNews && !lessons.areOver && lessons.order === null) weaveAgain(code);
}

/** `due` has just been filled up. */
export function noteCalls(code: Code): void {
  if (code.cloth === null || code.lessons!.areOver) return;
  noteUse(code, (code.due = Math.min(code.due, MANY_USES) | 0) >>> 0);
}

export function noteRounds(code: Code): void {
  noteUse(code, (code.reentry === null ? (code.wait = MANY_USES) : roundsAtATime(code)) >>> 1);
}

/** The interpreter goes round where the cloth has nothing. */
export function noteBareRound(code: Code): void {
  if (code.observed === null && code.lessons!.order === null && !code.lessons!.areOver && code.lessons!.tires()) weaveAgain(code);
}

/** Whether to leave it to the interpreter, until it has been woven again. */
export function learn(code: Code, pc: u32, R: Window<JS>): boolean {
  "use inline";
  return !code.lessons!.knowsOf(pc) && learnMore(code, pc, R);
}

function learnMore(code: Code, pc: u32, R: Window<JS>): boolean {
  "use noinline";
  if (code.lessons!.order !== null) {
    code.lessons!.tires();
    collect(false);
    return code.lessons!.order === null;
  }
  code.lessons!.noteStore(pc, R);
  if (code.lessons!.recalls(pc, R) || !code.lessons!.miss(pc, kindMet(code.lessons!.text, pc, R))) return false;
  weaveAgain(code);
  return true;
}

/** What stands in place of the call at `site` has not been enough. */
export function noteWayOut(code: Code, site: u32): void {
  if (code.lessons!.order === null && code.lessons!.miss(site, code.lessons!.met[site])) weaveAgain(code);
}
