"use dough";
"use on demand";
// The same with whole numbers in fewer instructions, most of which leave their operands alone.
import { K, Type } from "./cases.ts";
import { g, N, Rep } from "./graph.ts";
import { isUsedOnce } from "./tidy.ts";

const first = (n: i32): i32 => g.input[4 * n + 1];
const second = (n: i32): i32 => g.input[4 * n + 2];
const isOnlyFor = (v: i32, n: i32): boolean => g.block[v] === g.block[n] && isUsedOnce(v);
const byOf = (n: i32): int => (g.isConstant(second(n)) ? g.low[second(n)] & 31 : 0);

function become(n: i32, op: int, b: i32, c: i32 = 0, d: i32 = 0): void {
  [g.op[n], g.input[4 * n + 1], g.input[4 * n + 2], g.input[4 * n + 3]] = [op, b, c, d];
}

let dropped = 0;

function drop(n: i32): void {
  become(n, N.Gone, 0);
  dropped++;
}

function turn(n: i32, v: i32, right: int): void {
  become(n, K.Rotated, v);
  [g.rep[n], g.unit[8 * n + 5]] = [Rep.Int, right];
}

export function whole(v: i32): i32 {
  const n = g.make(N.Constant, Rep.Int, Type.Int);
  g.low[n] = g.high[n] = v;
  g.setWide(n, 1, v >>> 0);
  g.unit[8 * n + 3] = v < 0 ? 1 : 0;
  return n;
}

/** Where in `g.input` they are, and by such a place the one of the node that has it */
const leaves: Gc<i32[]> = [];
const parents = new Map<i32, i32>();

function gather(n: i32, root: i32, at: i32): void {
  parents.set(n, at);
  for (const k of [4 * n + 1, 4 * n + 2]) {
    if (g.op[g.input[k]] === g.op[root] && isOnlyFor(g.input[k], root) && leaves.length < 12) gather(g.input[k], root, k | 0);
    else leaves.push(k | 0);
  }
}

/** The two halves of a rotation, wherever they are in a row of the same operation */
function joinHalves(root: i32): boolean {
  leaves.length = 0;
  gather(root, root, 0);
  for (const at of leaves) {
    const left = g.input[at], by = g.op[left] === K.Shl && isOnlyFor(left, root) ? byOf(left) : 0;
    const isOther = (n: i32): boolean => g.op[n] === K.UShr && first(n) === first(left) && byOf(n) === 32 - by && isOnlyFor(n, root);
    const other = by === 0 ? undefined : leaves.find(k => isOther(g.input[k]));
    if (other === undefined) continue;
    const [parent, beside] = [other >> 2, g.input[other ^ 3]];
    turn(left, first(left), 32 - by);
    drop(g.input[other]);
    if (parent === root) return become(root, K.Move, beside), joinsOn(beside, root);
    g.input[parents.get(parent)!] = beside;
    drop(parent);
    return true;
  }
  return false;
}

function joinsOn(n: i32, from: i32): boolean {
  if ((g.op[n] === K.Xor || g.op[n] === K.Or || g.op[n] === K.AddWrap) && isOnlyFor(n, from)) while (joinHalves(n));
  return false;
}

/** 1 to 3 if it is twice, four or eight times its operand */
function scaleOf(n: i32): int {
  if (g.op[n] === K.Shl) return byOf(n) < 4 ? byOf(n) : 0;
  return g.op[n] === K.MulWrap && g.isConstant(second(n)) ? [2, 4, 8].indexOf(g.low[second(n)]) + 1 : 0;
}

/** The power of two that it multiplies by, but for one. Negative if it is one less. */
function nearOf(n: i32): int {
  const by = g.op[n] === K.MulWrap && g.isConstant(second(n)) ? g.low[second(n)] : 0;
  if (by < 3 || by > 0x40000001) return 0;
  return ((by - 1) & (by - 2)) === 0 ? 31 - Math.clz32(by) : ((by + 1) & by) === 0 ? Math.clz32(by) - 32 : 0;
}

/** `(v << 5) - v` */
function seeProduct(n: i32): void {
  const [op, a, v] = [g.op[n], first(n), second(n)];
  if ((op !== K.SubWrap && op !== K.AddWrap) || g.op[a] !== K.Shl || first(a) !== v || byOf(a) < 4 || byOf(a) > 29 || !isOnlyFor(a, n)) return;
  become(n, K.MulWrap, v, whole(((1 << byOf(a)) + (op === K.AddWrap ? 1 : -1)) | 0));
  drop(a);
}

function shortenProduct(n: i32): void {
  const near = nearOf(n);
  if (near > 0 && near < 4) return become(n, K.AddTwice + near - 1, first(n), first(n));
  become(n, near < 0 ? K.TimesBelow : K.TimesAbove, first(n));
  g.unit[8 * n + 5] = Math.abs(near);
}

function shortenMask(n: i32): void {
  const [v, mask] = [first(n), g.low[second(n)]], by = byOf(v);
  if ((g.op[v] === K.Shr || g.op[v] === K.UShr) && by !== 0 && mask >>> (32 - by) === 0 && isOnlyFor(v, n)) turn(v, first(v), by);
  if (mask === 255 || mask === 65535) become(n, mask === 255 ? K.Low8 : K.Low16, v);
}

function shortenShift(n: i32): void {
  const [v, by] = [first(n), byOf(n)], mask = g.op[v] === K.And && g.isConstant(second(v)) ? g.low[second(v)] : -1;
  if (by > 0 && mask >>> (32 - by) === 0 && mask !== 255 && mask !== 65535 && isOnlyFor(v, n)) {
    turn(v, first(v), 32 - by);
    become(n, K.And, v, whole(mask << by));
  }
}

function shortenSum(n: i32): void {
  const [a, b] = [first(n), second(n)];
  for (const v of [a, b]) if (isOnlyFor(v, n)) seeProduct(v);
  for (const [v, other] of [[b, a], [a, b]]) {
    if (scaleOf(v) === 0 || !isOnlyFor(v, n)) continue;
    const op = K.AddTwice + scaleOf(v) - 1, from = first(v);
    drop(v);
    return become(n, op, from, other);
  }
  for (const [v, other] of [[b, a], [a, b]]) {
    const near = nearOf(v), from = first(v);
    if ((near >= 0 && near < 4) || !isOnlyFor(v, n)) continue;
    drop(v);
    g.unit[8 * n + 5] = Math.abs(near);
    return become(n, near < 0 ? K.AddTimesBelow : K.AddTimesAbove, from, other);
  }
  if (!g.isConstant(b) || g.op[a] !== K.AddWrap || g.isConstant(second(a)) || !isOnlyFor(a, n)) return;
  become(n, K.AddThree, first(a), second(a), b);
  drop(a);
}

/** Whether there are more nodes, or fewer */
export function shorten(): boolean {
  const count = g.count;
  dropped = 0;
  for (let b = 0; b < g.blocks; b++) {
    const all: i32[] = [];
    for (let n = g.loop[b] < 0 ? 0 : g.first[b]; n !== 0; n = g.next[n]) all.push(n);
    for (const n of all.reverse()) {
      if (g.op[n] === K.SubWrap && g.isConstant(second(n))) become(n, K.AddWrap, first(n), whole((0 - g.low[second(n)]) | 0));
      if (g.op[n] === K.Xor || g.op[n] === K.Or || g.op[n] === K.AddWrap) while (joinHalves(n));
      const op = g.op[n];
      if (op === K.UShr && g.isConstant(second(n)) && g.low[second(n)] === 0) become(n, K.Move, first(n));
      if (op === K.AddWrap) shortenSum(n);
      else if (op === K.And && g.isConstant(second(n))) shortenMask(n);
      else if (op === K.Shl) shortenShift(n);
      if (scaleOf(n) !== 0) become(n, K.Twice + scaleOf(n) - 1, first(n));
      else if (nearOf(n) !== 0) shortenProduct(n);
    }
  }
  return dropped > 0 || g.count > count;
}
