"use dough";
// From the ways that have been chosen to a cloth. It is all numbers, so that another thread can do it.
import { fixed, getenv, traitsOf } from "dough";
import { arriveAt, beginHolding, Cut, goByWhatIsHeld, holdIn, holdNothing, holdPast, interpret, isHeldIn, leaveFor } from "./index.ts";
import { Goods, leavePast } from "./index.ts";
import { objectAt, Op, passesOn, spoils, stopHere, unitBy, WAY, ways, waysThatCanHold } from "./index.ts";
import type { Entry, Letter } from "./index.ts";

// As in compiler/stencils.ts and nucleus/runtime.c.
const FORMS = 16;
const AT_LENGTH = 15;
const STEP = 512 * FORMS;
const FETCH = STEP + 1;
export const ENTER = STEP + 2;
const WORDS = 8;
const DOOR = 0x80000000;
const enum Word {
  Place = 4,
  Next,
  Target,
  Again,
}
const enum Trait {
  Gives = 1 << 24,
  GivesUp = 4 << 24,
}

export const MOST_CLEARED = 100;

const traits = (form: u32): u32 => traitsOf<Entry>(interpret, form);
const formAt = (i: u32): u32 => plan[i * WORDS] & 0xffff;

let plan: Gc<Uint32Array> = new Uint32Array(0);
/** By place: one more than the number of the stitch, and whether something jumps there. */
export let stitchAt: Gc<Uint32Array> = new Uint32Array(0);
export let isTarget: Gc<Uint8Array> = new Uint8Array(0);
/** By the place of a call: from where to where what runs instead of it is. */
export let guestAt: Gc<Uint32Array> = new Uint32Array(0);
const sites: u32[] = [];

export function noteGuest(site: u32, range: u32): void {
  sites.push(site, range);
  guestAt[site] = range;
}

/** By stitch: where its `ways` begin. */
let firstWay: Gc<Uint32Array> = new Uint32Array(0);
let count: u32 = 0;
export const work: u32[] = [];
/** For each instruction that is woven: where its `ways` end, and one more than `keyed`. */
export const chosen: u32[] = [];
export const handlers: u32[] = [];

export const enum Head {
  /** Of the function itself */
  Units,
  Registers,
  Parameters,
  Locals,
  IsEntered,
  NeedsArguments,
  DropsLoops,
  IsObserved,
  Size,
}
export const head = new Uint32Array(Head.Size);
let own = fixed<u16>(0, 0);

export const enum By {
  Falling,
  Jumping,
  /** From where it is not known what is held. */
  Surprise,
  Both,
  // Of the instruction itself
  IsOpen,
  IsLeft = 8,
  /** There is no copy that the loop could lead to. */
  IsIdle = 16,
}

export const wide = (ops: Fixed<u16>, at: u32): u32 => ops[at] + ops[at + 1] * 65536;

export const NOT_YET = 2;

export function beginPlan(units: Fixed<u16>, size: u32): void {
  own = units;
  head[Head.Units] = size;
  chosen.length = handlers.length = 0;
}

function opIn(ops: Fixed<u16>, pc: u32): u16 {
  if (pc >= head[Head.Units]) return ops[pc];
  return (own[pc] & 255) === Op.Profile ? own[pc] >> 8 : own[pc] & 255;
}

export function eachNext(ops: Fixed<u16>, pc: u32, op: u16, visit: (to: u32, by: By) => void): void {
  const it = exits(op);
  const jump = (to: u32): void => visit(to, By.Both);
  if ((it & 255) !== 0) visit(pc + (it & 255), By.Falling);
  const to = ((it >> 8) & 255) === 0 ? 0 : wide(ops, pc + ((it >> 8) & 255));
  if (((it >> 8) & 255) !== 0) visit(to, to > pc || pc >= head[Head.Units] ? By.Jumping : By.Both);
  if (op === Op.Switch) for (let i = 0; i <= ops[pc + 3]; i++) jump(wide(ops, pc + 4 + 2 * i));
  else if (op === Op.Pick) for (let i = 0; i <= ops[pc + 3]; i++) jump(i < ops[pc + 3] ? wide(ops, pc + 7 + 5 * i) : pc + 4 + 5 * i);
  else if (op === Op.GetAdded) jump(pc + ops[pc + 4]);
  else if (op === Op.Yield || op === Op.YieldResult) jump(pc + 3);
  else if (op === Op.IterNext || op === Op.StepInner) for (const k of [3, 5]) jump(wide(ops, pc + k + (op === Op.IterNext ? 0 : 1)));
}

/** Where what is not woven leads back. */
function findReturns(ops: Fixed<u16>): void {
  for (const pc of handlers) stitchAt[pc] ||= NOT_YET;
  for (let pc = 0; pc < ops.length; pc++) if (stitchAt[pc] === NOT_YET || (isTarget[pc] & By.IsLeft) !== 0) work.push(pc);
  const visit = (to: u32): void => {
    if (to + 8 > ops.length) return;
    isTarget[to] |= By.Surprise;
    if (stitchAt[to] !== 0) return;
    stitchAt[to] = NOT_YET;
    work.push(to);
  };
  while (work.length > 0) {
    const pc = work.pop()!;
    eachNext(ops, pc, opIn(ops, pc), visit);
  }
}

/** Between two functions. What a very large one has needed is not kept. */
export function giveUpRoom(size: int): void {
  if (firstWay.length > 8192 && firstWay.length > 8 * size) plan = firstWay = new Uint32Array(0);
  if (stitchAt.length <= 8192 || stitchAt.length <= 8 * size) return;
  stitchAt = new Uint32Array(0);
  guestAt = new Uint32Array(0);
  isTarget = new Uint8Array(0);
}

export function makeRoom(size: int): void {
  if (stitchAt.length >= size) return;
  const [places, targets, guests] = [stitchAt, isTarget, guestAt];
  (stitchAt = new Uint32Array(size * 2)).set(places);
  (isTarget = new Uint8Array(size * 2)).set(targets);
  (guestAt = new Uint32Array(size * 2)).set(guests);
}

function makeRoomForPlan(size: int): void {
  if (firstWay.length >= size + MOST_CLEARED + 2) return;
  const more = size + (size >> 2);
  firstWay = new Uint32Array(more + MOST_CLEARED + 2);
  plan = new Uint32Array((more * 3 + MOST_CLEARED + 8) * WORDS);
}

function stitch(stencil: u32, place: u32, first: u16, second: u16 = 0, third: u16 = 0): u32 {
  const at = count * WORDS;
  plan[at] = stencil + first * 65536;
  plan[at + 1] = second + third * 65536;
  plan[at + Word.Place] = place;
  plan[at + Word.Next] = count + 1;
  plan[at + Word.Target] = plan[at + Word.Again] = 0;
  return count++;
}

function copied(stencil: u32, place: u32, ops: Fixed<u16>, pc: u32): u32 {
  plan[count * WORDS + 2] = wide(ops, pc + 4);
  plan[count * WORDS + 3] = wide(ops, pc + 6);
  return stitch(stencil, place, ops[pc + 1], ops[pc + 2], ops[pc + 3]);
}

const isIdle = (pc: u32): boolean => head[Head.DropsLoops] !== 0 || (isTarget[pc] & By.IsIdle) !== 0;
export const isDropped = (ops: Fixed<u16>, pc: u32): boolean =>
  pc + 8 <= ops.length && (ops[pc] === Op.Jump || (ops[pc] === Op.Loop && isIdle(pc)));

/** What can be jumped to. */
function door(pc: u32, ops: Fixed<u16>, otherwise: u32): u32 {
  for (let n = 0; n < 8 && isDropped(ops, pc); n++) pc = ops[pc] === Op.Jump ? wide(ops, pc + 1) : pc + 1;
  if (pc + 8 > ops.length) return stitch(STEP, 0, 0);
  if (stitchAt[pc] === 0) stitchAt[pc] = stitch(otherwise, pc + DOOR, 0) + 1;
  return stitchAt[pc] - 1;
}

/** For tests: once in so many words the plan is wrong. */
const sabotage = Number(getenv("DOUGH_WEAVE_SABOTAGE") ?? 0) >>> 0;
let seed = (Number(getenv("DOUGH_WEAVE_SEED") ?? 1) | 1) >>> 0;

function below(n: u32): u32 {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return (seed >>> 8) % n;
}

/** Mostly so that it is not refused. */
function tamper(): void {
  const takes = (i: u32): boolean => i < count && ((traits(formAt(i)) >> 16) & 255) !== 0;
  for (let at = WORDS; at < count * WORDS; at++) {
    if (below(sabotage) !== 0) continue;
    const [word, other] = [at % WORDS, 1 + below(count - 1)];
    const form = below(Op.SetFloat64 + 1) * FORMS + (below(4) === 0 ? AT_LENGTH : below(3) * 4);
    if (word > Word.Place) plan[at] = takes(other) ? plan[at] : other;
    else if (word === Word.Place) plan[at] = (plan[at] >= DOOR ? DOOR : 0) + (plan[other * WORDS + word] & 0xffffff);
    else if (word > 0)
      plan[at] = below(3) === 0 ? plan[other * WORDS + word] : (plan[at] ^ (below(4 << below(15)) << (16 * below(2)))) >>> 0;
    else if (traits(form) !== 0 && !takes(plan[at + Word.Next]) && !takes(other)) {
      plan[at] = form + (plan[at] >>> 16) * 65536;
      for (let k = Word.Next; k <= Word.Again; k++) plan[at + k] ||= other;
    }
  }
}

function formOf(op: u16, cut: Cut, takes: u32): u32 {
  for (let form = op * FORMS + cut * 4 + takes; form >= op * FORMS; form -= 4) if (traits(form) !== 0) return form;
  return STEP;
}

const allExits = new Uint32Array(512);
export const exits = (op: u16): u32 => (allExits[op & 511] ||= traits(formOf(op, Cut.All, 0)));
/** It only goes the long way if the instruction is wrong. */
const isSure = (form: u32): boolean => (form >= Op.GetScoped0 * FORMS && form < (Op.GetScoped + 1) * FORMS) || form >> 4 === Op.GetKept;
export const hasResult = (op: u16): boolean => (exits(op) & Trait.Gives) !== 0 || op === Op.Call || op === Op.CallMethod || op === Op.New;
const gives = (form: u32): boolean => (traits(form) & Trait.Gives) !== 0;

const canGiveUp = (i: u32): boolean => (traits(formAt(i)) & Trait.GivesUp) !== 0 && !isSure(formAt(i));

/** By one of `ways`. */
function going(at: int, takes: u32, place: u32, ops: Fixed<u16>, pc: u32): u32 {
  const it = copied(formOf(ways[at] & 0xffff, ways[at + 1], takes), place, ops, pc);
  for (let k = at + 2; k < at + WAY && ways[k] !== 0; k++) {
    const [word, shift] = [it * WORDS + (ways[k] >>> 17), (ways[k] >>> 12) & 16];
    plan[word] = ((plan[word] & ~(0xffff << shift)) | ((ways[k] & 0xffff) << shift)) >>> 0;
  }
  return it;
}

/** The register whose value is handed on to the instruction at `given`. */
let latest = -1;
let given = -1;

const AHEAD = 14;

/** Before long, and before the register changes. */
function isUsedAgain(ops: Fixed<u16>, pc: u32, register: int): boolean {
  for (let [n, copy] = [0, register]; n < AHEAD; n++) {
    const [op, guest] = [opIn(ops, pc), guestAt[pc] & 0xffff];
    if (n > 0 && (objectAt(ops, pc, op) === register || objectAt(ops, pc, op) === copy)) return true;
    if (guest === 0 && spoils(ops, pc, op, register >>> 0)) return false;
    if (passesOn(op) && ops[pc + 2] === register) copy = ops[pc + 1];
    if (op !== Op.Jump && (exits(op) & 255) === 0) return false;
    pc = guest || (op === Op.Jump ? wide(ops, pc + 1) : pc + (exits(op) & 255));
    if (stitchAt[pc] !== 1 || (isTarget[pc] & By.Surprise) !== 0) return false;
  }
  return false;
}

/** Of the ways that begin at `from`. */
function ahead(op: u16, pc: u32, register: u16, more: u16, isFirst: boolean, from: int): void {
  const takes = given === pc && (isTarget[pc] & By.Both) === 0 && latest === register ? 1 : 0;
  stitch(formOf(op, Cut.All, takes), takes === 0 && isFirst ? pc + DOOR : pc, register, more);
  firstWay[count] = from >>> 0;
  given = -1;
}

/** In `chosen` and in `ways` */
let seen = 0;
let used: u32 = 0;

function sew(ops: Fixed<u16>, start: u32, end: u32): void {
  for (let pc = start; pc < end; pc++) {
    if (stitchAt[pc] === 0) continue;
    const op = opIn(ops, pc);
    const isOut = stitchAt[pc] === NOT_YET || (isTarget[pc] & By.IsLeft) !== 0;
    if (isOut || (isTarget[pc] & By.Surprise) !== 0 || op === Op.Loop) holdNothing();
    else arriveAt(pc);
    if (isOut || isDropped(ops, pc)) {
      if (!isOut && op === Op.Jump) leaveFor(wide(ops, pc + 1));
      if (op !== Op.Loop) stopHere();
      stitchAt[pc] = 0;
      continue;
    }
    const [from, to, keyed, guest] = [(firstWay[count] = used), (used = chosen[seen]), chosen[seen + 1], guestAt[pc]];
    seen += 2;
    const [object, begins] = [head[Head.NeedsArguments] === 0 ? objectAt(ops, pc, op) : -1, count];
    if (keyed > 0 && (op === Op.Call || op === Op.New)) ahead(Op.Tread, pc, 0xffff, (keyed - 1) & 0xffff, true, from);
    else if (keyed > 0) ahead(Op.IsKey, pc, ops[pc + 4], (keyed - 1) & 0xffff, true, from);
    const holding = object < 0 ? 0 : waysThatCanHold(from, to);
    if (holding > 0 && !isHeldIn(object & 0xffff) && (holding > 1 || isUsedAgain(ops, pc, object))) {
      ahead(Op.Hold, pc, object & 0xffff, 0, begins === count, from);
      holdIn(object & 0xffff);
    }
    if (holding > 0 && isHeldIn(object & 0xffff)) goByWhatIsHeld(from, to);
    const isTaken = (k: u32): boolean => unitBy(from, k, ops[pc + k]) === latest && formOf(ways[from] & 0xffff, ways[from + 1], k) !== STEP;
    const takes = given !== pc || (isTarget[pc] & By.Jumping) !== 0 ? 0 : isTaken(1) ? 1 : isTaken(2) ? 2 : isTaken(3) ? 3 : 0;
    const it = going(from, takes, takes === 0 && begins === count ? pc + DOOR : pc, ops, pc);
    if (formAt(it) === STEP || op === Op.Out) plan[it * WORDS] = op * FORMS + AT_LENGTH + ops[pc + 1] * 65536;
    let allGive = gives(formAt(it));
    for (let at = from + WAY; at < to; at += WAY) allGive &&= gives(formOf(ways[at] & 0xffff, ways[at + 1], 0));
    latest = plan[it * WORDS] >>> 16;
    given = allGive ? pc + (exits(op) & 255) : -1;
    stitchAt[pc] = begins + 1;
    if (guest === 0) holdPast(ops, pc, op);
    else {
      leavePast(ops, pc, op, pc + (exits(op) & 255));
      sew(ops, guest & 0xffff, guest >>> 16);
    }
    const target = (exits(op) >> 8) & 255;
    if (target !== 0) leaveFor(wide(ops, pc + target));
    if ((exits(op) & 255) === 0) stopHere();
  }
}

/** How many stitches stand for instructions */
export let size = 0;

export function planCloth(ops: Fixed<u16>): View<Uint32Array> {
  makeRoomForPlan(ops.length);
  findReturns(ops);
  count = seen = used = 0;
  if (head[Head.IsEntered] !== 0) {
    stitch(ENTER, 0, head[Head.Registers] & 0xffff, head[Head.Parameters] & 0xffff);
    for (let r = head[Head.Parameters]; r < head[Head.Locals]; r++) stitch(Op.LoadUndefined * FORMS, 0, r & 0xffff);
  }
  const first = count;
  given = -1;
  beginHolding();
  sew(ops, 0, head[Head.Units]);
  const end = count;
  firstWay[end] = ways.length;
  const never = stitch(formOf(Op.Never, Cut.All, 0), 0, 0);
  for (let i = 1; i < first; i++) plan[i * WORDS + Word.Again] = never;
  const left = head[Head.IsObserved] === 0 ? Op.Missed * FORMS + AT_LENGTH : STEP;
  if (first > 0) plan[(first - 1) * WORDS + Word.Next] = door(0, ops, left);
  for (const pc of handlers) door(pc, ops, left);
  for (let i = first; i < end; i++) {
    const [pc, form] = [plan[i * WORDS + Word.Place] & 0xffffff, formAt(i)];
    const [op, isAhead] = [opIn(ops, pc), form >> 4 === Op.Hold || form >> 4 === Op.IsKey || form >> 4 === Op.Tread];
    const atLength = (): u32 => stitch(((isTarget[pc] & By.IsOpen) !== 0 ? Op.Missed : op) * FORMS + AT_LENGTH, pc, ops[pc + 1]);
    if (isAhead && form % 4 === 1 && canGiveUp(i - 1)) plan[stitch(FETCH, pc + DOOR, plan[i * WORDS] >>> 16) * WORDS + Word.Next] = i;
    if (form >> 4 === Op.IsKey) plan[i * WORDS + Word.Again] = atLength();
    if (isAhead) continue;
    const [step, target] = [exits(op) & 255, (exits(op) >> 8) & 255];
    const next = step === 0 ? 0 : door(pc + step, ops, left);
    if (target !== 0) plan[i * WORDS + Word.Target] = door(wide(ops, pc + target), ops, left);
    let last = i;
    for (let at = firstWay[i] + WAY; at < firstWay[i + 1]; at += WAY) {
      plan[last * WORDS + Word.Next] = next;
      last = plan[last * WORDS + Word.Again] = going(at, 0, pc, ops, pc);
    }
    plan[last * WORDS + Word.Next] = next;
    if (guestAt[pc] !== 0) plan[i * WORDS + Word.Next] = door(guestAt[pc] & 0xffff, ops, left);
    if (isSure(form)) plan[last * WORDS + Word.Again] = never;
    else if ((traits(formAt(last)) & Trait.GivesUp) !== 0) plan[last * WORDS + Word.Again] = atLength();
    const taken = form % 4;
    if (taken === 0 || plan[i * WORDS + Word.Place] >= DOOR || !canGiveUp(i - 1)) continue;
    plan[stitch(FETCH, pc + DOOR, unitBy(firstWay[i], taken, ops[pc + taken])) * WORDS + Word.Next] = i;
  }
  forget(ops.length);
  size = end - first;
  if (sabotage > 0) tamper();
  return plan.subarray(0, count * WORDS);
}

function forget(units: int): void {
  stitchAt.fill(0, 0, units);
  isTarget.fill(0, 0, units);
  for (let i = 0; i < sites.length; i += 2) guestAt[sites[i]] = 0;
  sites.length = 0;
}

/** Instead of `planCloth` */
export function sketch(ops: Fixed<u16>): Letter {
  const n = ops.length, numbers = handlers.length + chosen.length + ways.length + sites.length;
  const words = new Int32Array(Head.Size + 4 + numbers), halves = new Uint16Array(n), bytes = new Uint8Array(n);
  let at = 0;
  for (; at < Head.Size; at++) words[at] = head[at] | 0;
  for (const it of [handlers, chosen, ways, sites]) {
    words[at++] = it.length | 0;
    for (let i = 0; i < it.length; i++) words[at++] = it[i] | 0;
  }
  for (let pc = 0; pc < n; pc++) {
    halves[pc] = ops[pc];
    bytes[pc] = isTarget[pc] | ((stitchAt[pc] & 3) << 5);
  }
  forget(n);
  return { what: Goods.Cloth, ticket: 0, words, halves, bytes };
}

/** Returns units like those of the function. */
export function readSketch(letter: Letter): Fixed<u16> {
  const { words, halves, bytes } = letter;
  const ops = fixed<u16>(halves.length, 0);
  giveUpRoom(ops.length);
  makeRoom(ops.length);
  beginPlan(ops, words[Head.Units] >>> 0);
  ways.length = 0;
  let at = 0;
  for (; at < Head.Size; at++) head[at] = words[at] >>> 0;
  for (const it of [handlers, chosen, ways, sites]) for (let left = words[at++]; left > 0; left--) it.push(words[at++] >>> 0);
  for (let i = 0; i < sites.length; i += 2) guestAt[sites[i]] = sites[i + 1];
  for (let pc = 0; pc < ops.length; pc++) {
    ops[pc] = halves[pc];
    isTarget[pc] = bytes[pc] & 31;
    stitchAt[pc] = bytes[pc] >> 5;
  }
  return ops;
}
