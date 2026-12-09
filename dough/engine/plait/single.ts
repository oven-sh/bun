"use dough";
"use on demand";
// What is rounded to single precision at every step is computed that way, if that takes fewer conversions.
// It is kept in the lower half of a float. The upper half is 0.
import { K, Type } from "./cases.ts";
import { CASES, g, Heap, N, Rep } from "./graph.ts";
import { Why } from "./notes.ts";
import { weightOf } from "./odd.ts";
import { isUsedOnce, usesOf } from "./tidy.ts";

/** By case: the one for what rounding is applied to, and for what needs none */
const rounded = new Uint16Array(CASES);
const alike = new Uint16Array(CASES);
for (const [it, to] of [[K.AddReal, K.AddSingle], [K.SubReal, K.SubSingle], [K.MulReal, K.MulSingle], [K.DivReal, K.DivSingle], [K.Sqrt, K.SqrtSingle]]) rounded[it] = to;
for (const [it, to] of [[K.NegReal, K.NegSingle], [K.AbsReal, K.AbsSingle], [K.MinReal, K.MinSingle], [K.MaxReal, K.MaxSingle]]) alike[it] = to;

/** By node that could be kept that way: another one that has to do with it, or itself */
const ties = new Int32Array(g.MOST);
const gains = new Float64Array(g.MOST);
let marked = 0;

export const isSingle = (n: i32): boolean => n > 0 && n < marked && ties[n] !== 0;
const isAlike = (n: i32): boolean => g.op[n] < CASES && alike[g.op[n]] !== 0;

/** For constant places there are short forms, which go by doubles. */
const isRead = (n: i32): boolean => g.op[n] === K.GetFloat32 && !g.isConstant(g.input[4 * n + 2]);
const isStored = (n: i32): boolean => g.op[n] === K.SetFloat32 && !g.isConstant(g.input[4 * n + 1]) && isSingle(g.input[4 * n + 2]);

const isSupposed = (n: i32): boolean => (g.op[n] === K.AsFraction || g.op[n] === K.AsMixed || g.op[n] === K.AsNumber) && g.unit[8 * n + 7] !== 0 && g.exit[n] !== 0;

function isExact(n: i32): boolean {
  if (n <= 0 || isSingle(n)) return true;
  if (g.isConstant(n)) return g.unit[8 * n + 4] !== 0;
  return g.op[n] === K.GetFloat32 || (g.op[n] === K.IntToReal && g.unit[8 * n + 7] !== 0) || isSupposed(n);
}

const hasExact = (n: i32): boolean => isExact(g.input[4 * n + 1]) && isExact(g.input[4 * n + 2]);

/** The node of which it would take the operands, or 0 */
function stepOf(n: i32): i32 {
  const v = g.input[4 * n + 1];
  if (g.op[n] === K.GetFloat32) return 0;
  if (g.op[n] !== K.Fround || isSingle(v)) return n;
  return g.op[v] < CASES && rounded[g.op[v]] !== 0 && isUsedOnce(v) && hasExact(v) ? v : 0;
}

function lastOf(n: i32): i32 {
  let it = n;
  while (ties[it] !== it) it = ties[it] = ties[ties[it]];
  return it;
}

function eachNode(visit: (n: i32, b: i32) => void): void {
  for (let b = 0; b < g.blocks; b++) for (let n = g.first[b]; n !== 0; n = g.next[n]) visit(n, b);
}

function eachGiven(visit: (phi: i32, from: i32, given: Gc<i32[]>, k: int) => void): void {
  for (let b = 0; b < g.blocks; b++) {
    const [phis, given] = [g.phis[b], g.given[b]];
    for (let k = 0; k < given.length; k++) visit(phis[k % phis.length], g.from[b][Math.trunc(k / phis.length)], given, k);
  }
}

function findExact(): void {
  eachNode(n => void ((g.op[n] === K.Fround || isRead(n) || isAlike(n)) && (ties[n] = n)));
  eachGiven(phi => void (g.isFloat(phi) && (ties[phi] = phi)));
  for (let isNews = true; isNews; ) {
    isNews = false;
    eachNode(n => void (isSingle(n) && isAlike(n) && !hasExact(n) && ((ties[n] = 0), (isNews = true))));
    eachGiven((phi, _, given, k) => void (isSingle(phi) && !isExact(given[k]) && ((ties[phi] = 0), (isNews = true))));
  }
}

/** By node: what it takes the operands of, as `stepOf` has first said. -1 for one that is taken over. */
const steps = new Int32Array(g.MOST);

/** `visit` gets the places in `g.input` that want a double, and what it has last returned for that operand in the block. */
function eachThatMinds(visit: (at: int, last: i32, b: i32) => i32): void {
  for (let b = 0; b < g.blocks; b++) {
    const done = new Map<i32, i32>();
    for (let n = g.first[b]; n !== 0; n = g.next[n]) {
      for (let at = 4 * n; at < 4 * n + 4 && steps[n] === 0 && !isStored(n); at++) {
        const v = g.input[at];
        if (isSingle(v)) done.set(v, visit(at, done.get(v) ?? 0, b));
      }
    }
  }
}

function findSteps(): void {
  steps.fill(0, 0, marked);
  eachNode(n => {
    if (!isSingle(n)) return;
    steps[n] = stepOf(n);
    if (steps[n] !== 0 && steps[n] !== n) steps[steps[n]] = -1;
  });
}

function weigh(): void {
  const join = (n: i32, v: i32): void => void (isSingle(v) && (ties[lastOf(n)] = lastOf(v)));
  const taken = new Set<number>();
  const take = (n: i32, v: i32): void => {
    if (v <= 0 || isSingle(v) || g.isConstant(v) || taken.has(lastOf(n) * 65536 + v)) return;
    taken.add(lastOf(n) * 65536 + v);
    gains[lastOf(n)] -= (isSupposed(v) ? 2.5 : 1.5) * weightOf(g.block[v]);
  };
  eachNode(n => void (steps[n] > 0 && (join(n, g.input[4 * steps[n] + 1]), join(n, g.input[4 * steps[n] + 2]))));
  eachGiven((phi, _, given, k) => void (isSingle(phi) && join(phi, given[k])));
  eachNode((n, b) => {
    if (isStored(n)) gains[lastOf(g.input[4 * n + 2])] += weightOf(b);
    if (!isSingle(n)) return;
    gains[lastOf(n)] += isAlike(n) ? 0 : steps[n] === 0 ? weightOf(b) / 2 : 2 * weightOf(b);
    if (steps[n] !== 0) take(n, g.input[4 * steps[n] + 1]), take(n, g.input[4 * steps[n] + 2]);
  });
  eachGiven((phi, from, given, k) => void (isSingle(phi) ? take(phi, given[k]) : isSingle(given[k]) && (gains[lastOf(given[k])] -= weightOf(from))));
  eachThatMinds((at, last, b) => (last === 0 && (gains[lastOf(g.input[at])] -= weightOf(b)), 1));
}

function converted(op: K, v: i32, like: i32): i32 {
  const it = g.make(op, Rep.Real, op === K.Widen ? Type.Real : Type.Odd, 0, v);
  [g.code[it], g.pc[it], g.heap[it]] = [g.code[like], g.pc[like], Heap.Nothing + 2];
  return it;
}

function putAhead(it: i32, n: i32): i32 {
  const b = g.block[n];
  let before = 0;
  for (let i = g.first[b]; i !== n; i = g.next[i]) before = i;
  [g.block[it], g.next[it]] = [b, n];
  if (before === 0) g.first[b] = it;
  else g.next[before] = it;
  return it;
}

const isNought = (v: i32): boolean => g.isConstant(v) && g.unit[8 * v] === K.ZeroReal;

function narrowedAtOnce(v: i32): i32 {
  const it = putAhead(converted(isSupposed(v) ? K.NarrowExactly : K.Narrow, v, v), g.next[v]);
  if (isSupposed(v)) [g.exit[it], g.why[it]] = [g.exit[v], Why.Early];
  return it;
}

/** Constants are converted ahead of the loops. */
function narrowed(v: i32, n: i32, made: Map<number, i32>): i32 {
  if (v <= 0 || isSingle(v) || isNought(v)) return v;
  let head = g.isConstant(v) ? g.loop[g.block[n]] : 0;
  while (head > 0 && g.loop[g.from[head][0]] >= 0) head = g.loop[g.from[head][0]];
  if (head < 0) return putAhead(converted(K.Narrow, v, n), n);
  const key = v * 65536 + head;
  if (!made.has(key)) made.set(key, head === 0 ? narrowedAtOnce(v) : putAhead(converted(K.Narrow, v, n), g.last[g.from[head][0]]));
  return made.get(key)!;
}

function convert(): void {
  const [made, count] = [new Map<number, i32>(), marked];
  eachThatMinds((at, last) => (g.input[at] = last || putAhead(converted(K.Widen, g.input[at], at >> 2), at >> 2)));
  eachGiven((phi, from, given, k) => {
    if (isSingle(phi)) given[k] = narrowed(given[k], g.last[from], made);
    else if (isSingle(given[k])) given[k] = putAhead(converted(K.Widen, given[k], g.last[from]), g.last[from]);
  });
  eachNode(n => void (isStored(n) && (g.op[n] = K.SetSingle)));
  for (let n = 1; n < count; n++) {
    if (!isSingle(n)) continue;
    const step = steps[n];
    g.type[n] = Type.Odd;
    if (g.op[n] === N.Phi) continue;
    if (g.op[n] === K.Fround) g.unit[8 * n + 7] = 0;
    if (step !== 0) [g.input[4 * n + 1], g.input[4 * n + 2]] = [narrowed(g.input[4 * step + 1], n, made), narrowed(g.input[4 * step + 2], n, made)];
    if (step === 0) g.op[n] = g.op[n] === K.Fround ? K.Narrow : K.GetSingle;
    else g.op[n] = step !== n ? rounded[g.op[step]] : isAlike(n) ? alike[g.op[n]] : K.Move;
  }
}

/** What `roundedAhead` has done in vain */
function leaveToStore(n: i32): void {
  const v = g.input[4 * n + 2];
  if (g.op[n] !== K.SetFloat32 || g.op[v] !== K.Fround || g.unit[8 * v + 7] === 0) return;
  let uses = 1;
  g.lookAnew();
  g.eachInExits(n, it => void (it === v && uses++));
  if (uses === usesOf(v)) [g.op[v], g.unit[8 * v + 7]] = [K.Move, 0];
}

/** What is left over is to be pruned. */
export function keepSingle(): boolean {
  ties.fill(0, 0, marked);
  marked = 0;
  let isThere = false;
  eachNode(n => void (isThere ||= g.op[n] === K.Fround));
  if (!isThere) return false;
  marked = g.count;
  gains.fill(0, 0, marked);
  findExact();
  findSteps();
  weigh();
  const lost: i32[] = [];
  isThere = false;
  for (let n = 1; n < marked; n++) {
    if (ties[n] !== 0 && gains[lastOf(n)] <= 0) lost.push(n | 0);
    else isThere ||= ties[n] !== 0;
  }
  for (const n of lost) {
    if (steps[n] > 0) steps[steps[n]] = 0;
    steps[n] = ties[n] = 0;
  }
  if (isThere) convert();
  eachNode(leaveToStore);
  return isThere;
}
