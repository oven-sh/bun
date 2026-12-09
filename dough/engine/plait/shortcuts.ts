"use dough";
"use on demand";
// A truth value that is only made to be tested is not made.
import { K } from "./cases.ts";
import { g, N, Outlook } from "./graph.ts";
import { isUsedOnce } from "./tidy.ts";

const JUMPS: int[] = [K.JLt, K.JLe, K.JEq, K.JNe, K.JLtReal, K.JLeReal, K.JEqReal, K.JNeReal, K.JSame, K.JOther];
const isOfNumber = (n: i32): boolean => g.op[n] === K.JNought || g.op[n] === K.JNotNought;
const isOfValue = (n: i32): boolean => g.op[n] >= K.JTruthy && g.op[n] <= K.JNothing;

/** The way that the test takes with that, or -1 */
function wayWith(n: i32, v: i32): int {
  if (!g.isConstant(v)) return -1;
  if (isOfNumber(n)) return (g.low[v] !== 0) === (g.op[n] === K.JNotNought) ? 0 : 1;
  const [which, isTurned] = [g.unit[8 * v], (g.op[n] - K.JTruthy) & 1];
  return which === K.True ? isTurned : which === K.False || which === K.Null || which === K.Undefined ? 1 - isTurned : -1;
}

/** Nothing leads there any more. */
function close(b: i32, last: i32): void {
  [g.op[last], g.first[b], g.last[b], g.block[last], g.next[last], g.isAside[b]] = [N.Goto, last, last, b, 0, true];
  g.input.fill(0, 4 * last, 4 * last + 4);
  g.from[b].length = g.ways[b].length = g.phis[b].length = g.given[b].length = 0;
}

function takeOut(b: i32, n: i32, instead: i32): void {
  let before = 0;
  for (let it = g.first[b]; it !== n; it = g.next[it]) before = it;
  if (before === 0) g.first[b] = instead;
  else g.next[before] = instead;
}

/** Into the one block that leads there, where it may become one with what it tests */
function moveUp(b: i32): void {
  const [n, above] = [g.last[b], g.from[b][0]], [jump, v] = [g.last[above], g.input[4 * n]];
  if (g.op[jump] !== N.Goto) return;
  takeOut(above, jump, n);
  [g.last[above], g.block[n]] = [n, above];
  g.ways[above][0] = g.ways[b][0];
  g.ways[above].push(g.ways[b][1]);
  for (const to of g.ways[b]) g.from[to][g.from[to].indexOf(b)] = above;
  close(b, jump);
  if (!isOfNumber(n) || g.op[v] < K.Lt || g.op[v] > K.Other || g.block[v] !== above || !isUsedOnce(v) || g.isConstant(g.input[4 * v + 1])) return;
  takeOut(above, v, g.next[v]);
  g.op[n] = K.JLt + ((JUMPS[g.op[v] - K.Lt] - K.JLt) ^ (g.op[n] === K.JNought ? 1 : 0));
  [g.input[4 * n], g.input[4 * n + 1], g.unit[8 * n]] = [g.input[4 * v + 1], g.input[4 * v + 2], Outlook.IsOpen];
}

function passBy(b: i32): void {
  const [n, phis, from, given, ways] = [g.first[b], g.phis[b], g.from[b], g.given[b], g.ways[b]];
  if (phis.length !== 1 || n !== g.last[b] || !(isOfNumber(n) || isOfValue(n)) || g.input[4 * n] !== phis[0] || !isUsedOnce(phis[0]) || g.loop[b] === b) return;
  if (ways.some(to => to < b || g.loop[to] === to || g.phis[to].length > 0) || from.some((it, k) => from.indexOf(it) !== k || ways.some(to => g.ways[it].includes(to)))) return;
  const taken = given.map<int>(v => wayWith(n, v));
  if (taken.every(way => way === taken[0])) return;
  for (let k = from.length; k-- > 0; ) {
    if (taken[k] < 0) continue;
    g.ways[from[k]][g.ways[from[k]].indexOf(b)] = ways[taken[k]];
    g.from[ways[taken[k]]].push(from[k]);
    from.splice(k, 1);
    given.splice(k, 1);
  }
  if (from.length > 1) return;
  if (from.length === 0) {
    for (const to of ways) g.from[to].splice(g.from[to].indexOf(b), 1);
    return close(b, n);
  }
  g.input[4 * n] = given[0];
  phis.length = given.length = 0;
  moveUp(b);
}

export function takeShortcuts(): void {
  for (let b = g.blocks - 1; b > 0; b--) passBy(b);
}
