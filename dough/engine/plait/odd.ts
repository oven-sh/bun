"use dough";
"use on demand";
// What comes out of a typed array may be any NaN. That is looked at where it matters, if that is less often.
import { K, Type } from "./cases.ts";
import { CASES, g, N, reads, Rep } from "./graph.ts";

/** By case: the one that does not look */
const careless = new Uint16Array(CASES);
for (const [usual, it] of [
  [K.GetFloat32, K.GetOdd32], [K.GetFloat32Near, K.GetOdd32Near], [K.GetFloat32In, K.GetOdd32In], [K.GetFloat32InNear, K.GetOdd32InNear],
  [K.GetFloat64, K.GetOdd64], [K.GetFloat64Near, K.GetOdd64Near], [K.GetFloat64In, K.GetOdd64In], [K.GetFloat64InNear, K.GetOdd64InNear],
  [K.AddReal, K.AddOdd], [K.SubReal, K.SubOdd], [K.MulReal, K.MulOdd], [K.DivReal, K.DivOdd], [K.NegReal, K.NegOdd], [K.Sqrt, K.SqrtOdd],
  [K.Fround, K.FroundOdd], [K.Move, K.Move], [K.Widen, K.WidenOdd],
]) careless[usual] = it;

const handsOn = (n: i32): boolean => g.rep[n] === Rep.Real && g.op[n] < careless.length && careless[g.op[n]] !== 0;
const isRead = (n: i32): boolean => handsOn(n) && g.op[n] > K.Fround && g.op[n] !== K.Move;

/** By node that would be odd: another one that has to do with it, or itself */
const ties = new Int32Array(g.MOST);
/** By the last of these: how much is gained */
const gains = new Float64Array(g.MOST);

function lastOf(n: i32): i32 {
  let it = n;
  while (ties[it] !== it) it = ties[it] = ties[ties[it]];
  return it;
}

/** Whether that is news */
function infect(n: i32, from: i32): boolean {
  if (from <= 0 || ties[from] === 0) return false;
  const isNews = ties[n] === 0;
  if (isNews) ties[n] = n;
  ties[lastOf(n)] = lastOf(from);
  return isNews;
}

function spread(): boolean {
  let isNews = false;
  for (let b = 0; b < g.blocks; b++) {
    const phis = g.phis[b];
    for (const [k, v] of g.given[b].entries()) isNews = infect(phis[k % phis.length], v) || isNews;
    for (let n = g.first[b]; n !== 0; n = g.next[n]) {
      if (handsOn(n)) isNews = [infect(n, g.input[4 * n + 1]), infect(n, g.input[4 * n + 2])].includes(true) || isNews;
    }
  }
  return isNews;
}

export function weightOf(b: i32): number {
  let weight: number = g.isAside[b] ? 0 : 1;
  for (let loop = g.loop[b]; loop >= 0; loop = g.loop[g.from[loop][0]]) weight *= 8;
  return weight;
}

/** `visit` gets the place in `g.input`, the node ahead of the one that has it, and what it has last returned for that operand there. */
function eachThatMinds(b: i32, visit: (at: int, before: i32, last: i32) => i32): void {
  const done = new Map<i32, i32>();
  for (let n = g.first[b], before = 0; n !== 0; before = n, n = g.next[n]) {
    for (let k = 0; k < 4 && !handsOn(n); k++) {
      const v = g.input[4 * n + k];
      if (v <= 0 || ties[v] === 0 || (g.op[n] < N.Constant && reads[g.op[n] * 4 + k] === Type.Odd)) continue;
      done.set(v, visit(4 * n + k, before, done.get(v) ?? 0));
      while ((before === 0 ? g.first[b] : g.next[before]) !== n) before = before === 0 ? g.first[b] : g.next[before];
    }
  }
}

function purify(b: i32, at: int, before: i32): i32 {
  const [n, it] = [at >> 2, g.make(K.Purify, Rep.Real, Type.Real, 0, g.input[at])];
  [g.block[it], g.next[it], g.code[it], g.pc[it], ties[it]] = [b, n, g.code[n], g.pc[n], 0];
  if (before === 0) g.first[b] = it;
  else g.next[before] = it;
  return it;
}

export function letBeOdd(): void {
  const all: i32[] = [];
  for (let b = 0; b < g.blocks; b++) for (let n = g.isAside[b] ? 0 : g.first[b]; n !== 0; n = g.next[n]) if (isRead(n)) all.push(n);
  if (all.length === 0) return;
  const count = g.count;
  ties.fill(0, 0, count);
  gains.fill(0, 0, count);
  for (const n of all) ties[n] = n;
  while (spread());
  for (const n of all) gains[lastOf(n)] += weightOf(g.block[n]);
  for (let b = 0; b < g.blocks; b++) eachThatMinds(b, (at, _, last) => (last === 0 && (gains[lastOf(g.input[at])] -= weightOf(b)), 1));
  const lost: i32[] = [];
  for (let n = 1; n < count; n++) if (ties[n] !== 0 && gains[lastOf(n)] <= 0) lost.push(n | 0);
  for (const n of lost) ties[n] = 0;
  for (let b = 0; b < g.blocks; b++) eachThatMinds(b, (at, before, last) => (g.input[at] = last || purify(b, at, before)));
  for (let n = 1; n < count; n++) {
    if (ties[n] === 0) continue;
    g.type[n] = Type.Odd;
    if (g.op[n] !== N.Phi) g.op[n] = careless[g.op[n]];
  }
}
