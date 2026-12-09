"use dough";
"use on demand";
// The graph that is being made or planned. Its lists have a size that the compiler knows, and take memory as far as they are used.
import { EMPTY, heldAsInt32 } from "dough";
import type { JS } from "../index.ts";
import { K, Type } from "./cases.ts";
import { Seen } from "./notes.ts";

/** What has no case. */
export const enum N {
  Constant = 1216,
  Phi,
  /** It arrives in the spool that the first unit names. */
  Given,
  Goto,
  /** What is known from here on is not known ahead of it. */
  Pin,
  /** An argument of the call that follows, for the spool that the first unit names. The second says whether any value will do. */
  Argument,
  Gone,
  /** An object that is only made once it is needed. The unit before the first says by which case. */
  Unborn,
  /** In place of the case, of what goes over a generator. It is never made. */
  Driver,
  /** The second result of the node ahead of it. */
  Beside,
}

/** How a value of JavaScript is held. */
export const enum Rep {
  None,
  Value,
  Int,
  Uint,
  Bool,
  Real,
  Long,
  /** It is none. */
  Part,
}

export class Unfit extends Error {}

/** Of a test in a loop, in its unit 0 */
export const enum Outlook {
  IsOpen,
  IsChance,
  /** It is about the elements of a list that is too short to learn from. */
  IsBrief,
  Holds,
  Fails,
  MostlyHolds,
  MostlyFails,
}

/** In unit 0: it may be done together with its neighbour, or it leaves as a store would that has come ahead of it. */
export const MAY_PAIR = 0xfffd;
export const IS_AHEAD = 0xfffe;

/** Beside these: the collector need not hear of what is written to it. */
export const TOLD = 128 << 6;
export const withMark = (known: int, mark: int): int => (known & (63 | TOLD)) | (mark << 6);
/** Room for more than 64 is noted in eights. */
export const withRoom = (known: int, room: int): int => withMark(known, room <= 64 ? room : (room + 448) >> 3);
/** The first number for bytes that stay where they are */
export const SETTLED = 240;

export const ANYTHING = 0x3fff;
export const kindsOfType = new Uint16Array(32);
kindsOfType.fill(ANYTHING);
kindsOfType[Type.Text] = Seen.Text;
kindsOfType[Type.Closure] = Seen.Closure;
kindsOfType[Type.Plain] = Seen.Plain;
for (const it of [Type.Loose, Type.Array, Type.Doubles, Type.Typed]) kindsOfType[it] = Seen.Object;

function longer(old: Int32Array, size: int): Gc<Int32Array> {
  const made: Gc<Int32Array> = new Int32Array(size);
  made.set(old);
  return made;
}

/** A list of numbers that is used again and again. */
export class Pool {
  all: Gc<Int32Array> = new Int32Array(1024);
  /** Nothing is at 0. */
  size: i32 = 1;

  take(count: int): i32 {
    const at = this.size;
    this.size = (at + count) | 0;
    if (this.size > this.all.length) this.all = longer(this.all, this.size * 2);
    return at;
  }

  push(x: i32): i32 {
    const at = this.take(1);
    this.all[at] = x;
    return at;
  }
}

/** A little more than a power of two, so that what a node has in each list does not meet in the same lines of the cache */
export const MOST = 65536 + 48;
const NONE: Gc<i32[]> = [];

export let count: i32 = 1;
export const op = new Uint16Array(MOST);
export const rep = new Uint8Array(MOST);
/** What it is known to be wherever it is. */
export const type = new Uint8Array(MOST);
/** `Seen`: what it can be at most. */
export const can = new Uint16Array(MOST);
/** Four for each, by unit. */
export const input = new Int32Array(4 * MOST);
/** Eight for each: those that are numbers. */
export const unit = new Uint16Array(8 * MOST);
/** What the interpreter goes on with if it gives up, and why. */
export const exit = new Int32Array(MOST);
export const why = new Uint8Array(MOST);
/** And if it throws, unless nothing here can catch that. */
export const rescue = new Int32Array(MOST);
/** What has to come first. */
export const guard = new Int32Array(MOST);
/** What must not change while it is moved, plus two. 0: it stays where it is. */
export const heap = new Uint8Array(MOST);
export const block = new Int32Array(MOST);
export const next = new Int32Array(MOST);
/** Of whole numbers. For `Long`: `high` has the number of bits. */
export const low = new Int32Array(MOST);
export const high = new Int32Array(MOST);
/** The code and the instruction that it is for. */
export const code = new Uint16Array(MOST);
export const pc = new Int32Array(MOST);
/** What it is, for a constant, or what it has been seen to be. */
export const sample: (JS | Empty)[] = [EMPTY];
/** Each: the one around, the code, the position, what `Framed` has from `Into` on, what `Head` has, a number, and as many registers with their values. */
export const exits = new Pool();

// Blocks, in their order.
export let blocks: i32 = 0;
export const first = new Int32Array(MOST);
export const last = new Int32Array(MOST);
/** Where it leads: if it branches, otherwise, or by rows. */
export const ways: Gc<i32[]>[] = [];
export const from: Gc<i32[]>[] = [];
export const phis: Gc<i32[]>[] = [];
/** For each of `from`: what the phis get. */
export const given: Gc<i32[]>[] = [];
/** It is seldom run. */
export const isAside: boolean[] = [];
export const above = new Int32Array(MOST);
export const level = new Int32Array(MOST);
/** The first block of the innermost loop that it is in, or -1. */
export const loop = new Int32Array(MOST);
/** Of the first block of a loop: the loop around, the last block, what is changed in it, whether it calls, and how to leave ahead of it. */
export const outer = new Int32Array(MOST);
export const end = new Int32Array(MOST);
export const changes = new Int32Array(MOST);
export const calls: boolean[] = [];
/** The parts of the heap with elements that it changes in another way than by the store of one */
export const wild: int[] = [];
/** Among them: it has not been seen to go round often. */
export const MAY_BE_BRIEF = 1 << 8;
export const exitAhead = new Int32Array(MOST);

export function begin(): void {
  const used = count;
  exit.fill(0, 0, used);
  rescue.fill(0, 0, used);
  guard.fill(0, 0, used);
  next.fill(0, 0, used);
  heap.fill(0, 0, used);
  why.fill(0, 0, used);
  unit.fill(0, 0, 8 * used);
  count = 1;
  sample.length = 1;
  exits.size = 1;
  blocks = 0;
  phis.length = given.length = calls.length = wild.length = isAside.length = 0;
}

/** It is in no block yet. */
export function make(which: int, held: Rep, known: int, a: i32 = 0, b: i32 = 0, c: i32 = 0, d: i32 = 0): i32 {
  if (count >= 65535) throw new Unfit("too large");
  const n = count++ & 0xffff;
  op[n] = which;
  rep[n] = held;
  type[n] = isShort(n) ? Type.Int : known;
  input[4 * n] = a;
  input[4 * n + 1] = b;
  input[4 * n + 2] = c;
  input[4 * n + 3] = d;
  block[n] = -1;
  can[n] = held === Rep.Value ? kindsOfType[known] : held === Rep.Int ? Seen.Int : held === Rep.Bool ? Seen.Bool : Seen.Number;
  low[n] = -2147483648;
  high[n] = 2147483647;
  sample.push(EMPTY);
  return n;
}

export function append(b: i32, n: i32): void {
  block[n] = b;
  next[n] = 0;
  if (first[b] === 0) first[b] = n;
  else next[last[b]] = n;
  last[b] = n;
}

/** Ahead of what ends the block. */
export function insert(b: i32, n: i32): void {
  let before = 0;
  for (let i = first[b]; i !== last[b]; i = next[i]) before = i;
  block[n] = b;
  next[n] = last[b];
  if (before === 0) first[b] = n;
  else next[before] = n;
}

/** So many have been written into the lists. */
export function hasNodes(all: i32): void {
  count = all;
}

/** The lists of ways are used again. */
export function addBlock(): i32 {
  if (blocks >= 65535) throw new Unfit("too large");
  if (blocks < ways.length) ways[blocks].length = from[blocks].length = 0;
  else ways.push([]), from.push([]);
  phis.push(NONE);
  given.push(NONE);
  isAside.push(false);
  calls.push(false);
  wild.push(0);
  return blocks++;
}

/** The last, which is empty */
export function dropBlock(): void {
  phis.length = given.length = isAside.length = calls.length = wild.length = --blocks;
}

export function newBlock(below: i32, inLoop: i32): i32 {
  const b = addBlock() & 0xffff;
  first[b] = last[b] = changes[b] = exitAhead[b] = 0;
  above[b] = below;
  level[b] = below < 0 ? 0 : level[below] + 1;
  loop[b] = inLoop;
  outer[b] = end[b] = -1;
  return b;
}

/** From which it comes round again. Of rounds that are written out: the last, and what leads to it. */
export function onTheWay(head: i32): Set<i32> {
  const all = new Set<i32>([head]);
  const latest = loop[head] === head ? head : 0 - input[4 * last[from[head][0]] + 1];
  for (let b = latest; loop[head] !== head && b <= end[head]; b++) all.add(b);
  for (const work = from[latest].slice(latest === head ? 1 : 0); work.length > 0; ) {
    const b = work.pop()!;
    if (!all.has(b)) all.add(b), work.push(...from[b]);
  }
  return all;
}

export function commonlyAbove(a: i32, b: i32): i32 {
  let [x, y] = [a, b];
  while (x !== y) {
    if (level[x] < level[y]) y = above[y];
    else x = above[x];
  }
  return x;
}

/** Its units say what planning has to know: the case that makes it, if there is one, 32 bits, the sign, and whether single precision will do. */
export function makeConstant(v: JS, held: Rep, known: int): i32 {
  const n = make(N.Constant, held, known);
  sample[n] = v;
  unit[8 * n] = v === undefined ? K.Undefined : v === null ? K.Null : v === true ? K.True : v === false ? K.False : held === Rep.Real && heldAsInt32(v) && v === 0 ? K.ZeroReal : 0;
  setWide(n, 1, (numberOf(n) | 0) >>> 0);
  unit[8 * n + 3] = numberOf(n) < 0 ? 1 : 0;
  unit[8 * n + 4] = Math.fround(numberOf(n)) === numberOf(n) ? 1 : 0;
  return n;
}

export function isConstant(n: i32): boolean {
  return op[n] === N.Constant;
}

export function typeOfConstant(n: i32): int {
  return type[n] === Type.Bits ? withMark(Type.Bits, SETTLED + unit[8 * n + 5]) : type[n];
}

/** Of a constant. */
export function constantIn(n: i32): JS {
  const v = sample[n];
  return v === EMPTY ? undefined : v;
}

export function numberOf(n: i32): number {
  const v = constantIn(n);
  return typeof v === "number" ? v : v === true ? 1 : 0;
}

/** Only the lower half of the word counts. Where it has `Type.Int`, the upper half is 0. Where it has `Type.Value`, it is the value. */
export function isShort(n: i32): boolean {
  return rep[n] === Rep.Int || rep[n] === Rep.Uint || rep[n] === Rep.Bool;
}

export function isFloat(n: i32): boolean {
  return rep[n] === Rep.Real;
}

export function setWide(n: i32, k: int, x: int): void {
  unit[8 * n + k] = x & 0xffff;
  unit[8 * n + k + 1] = x >>> 16;
}

/** Where the exit says how to make that object, or 0 if it is there. */
export function recipeFor(way: i32, n: i32): i32 {
  const all = exits.all;
  let at = all[way + At.Recipes];
  while (at !== 0 && (all[at + Recipe.For] !== n || !isToBeMade(at))) at = all[at];
  return at;
}

/** The last version is what has been made, if anything. */
export function isToBeMade(recipe: i32): boolean {
  const n = exits.all[recipe + Recipe.For];
  return op[n] === N.Unborn || low[n] !== exits.all[recipe + Recipe.Version];
}

let survey: i32 = 0;

/** Until the next time, `eachInExits` leaves out what it has been through. */
export function lookAnew(): void {
  survey = (survey + 1) | 0;
}

export function eachInExits(n: i32, visit: (n: i32) => void): void {
  if (exit[n] > 0) eachInExit(exit[n], visit);
  if (rescue[n] > 0) eachInExit(rescue[n], visit);
}

/** `to[n]`, if any, takes the place of `n`. */
export function rename(to: Int32Array): void {
  const all = exits.all;
  const change = (list: Int32Array, start: int, stop: int, step: int = 1): void => {
    for (let k = start; k < stop; k += step) if (list[k] > 0 && to[list[k]] !== 0) list[k] = to[list[k]];
  };
  const inExit = (way: i32): void => {
    for (let at = way; at > 0 && all[at + At.Survey] !== survey; at = all[at]) {
      all[at + At.Survey] = survey;
      change(all, at + At.Head, at + At.Count);
      change(all, at + At.Size + 1, at + At.Size + 1 + 2 * all[at + At.Count], 2);
      for (let it = all[at + At.Recipes]; it !== 0; it = all[it]) change(all, it + Recipe.Size, it + Recipe.Size + all[it + Recipe.Count]);
    }
  };
  lookAnew();
  change(input, 4, 4 * count);
  for (let b = 0; b < blocks; b++) {
    for (const [k, n] of given[b].entries()) if (n > 0 && to[n] !== 0) given[b][k] = to[n];
    for (let n = first[b]; n !== 0; n = next[n]) inExit(exit[n]), inExit(rescue[n]);
    inExit(exitAhead[b]);
  }
}

export function eachInExit(way: i32, visit: (n: i32) => void): void {
  const all = exits.all;
  const isPlain = all[way + At.Recipes] === 0;
  for (let at = way; at !== 0 && all[at + At.Survey] !== survey; at = all[at]) {
    if (isPlain) all[at + At.Survey] = survey;
    for (let k = at + At.Head; k < at + At.Count; k++) if (isPlain || recipeFor(way, all[k]) === 0) visit(all[k]);
    for (let k = at + At.Size + 1, stop = k + 2 * all[at + At.Count]; k < stop; k += 2) if (isPlain || recipeFor(way, all[k]) === 0) visit(all[k]);
  }
  for (let at = all[way + At.Recipes]; at !== 0; at = all[at]) {
    for (let k = at + Recipe.Size, stop = isToBeMade(at) ? k + all[at + Recipe.Count] : k; k < stop; k++) if (recipeFor(way, all[k]) === 0) visit(all[k]);
  }
}

export const enum At {
  Around,
  Code,
  Pc,
  Into,
  Outcome,
  After,
  /** How many arguments come ahead of the registers, which have numbers below zero. */
  Given,
  /** The first of them. */
  Recipes,
  Survey,
  /** Where `Sewing` has noted the last stitch that takes it. */
  Sewn,
  Head,
  Count = Head + 6,
  Size,
}

/** The parts follow. */
export const enum Recipe {
  Next,
  For,
  Version,
  /** The constant that is its shape or its code. */
  What,
  Count,
  Size,
}
