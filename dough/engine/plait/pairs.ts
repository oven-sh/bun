"use dough";
"use on demand";
// What lies side by side is read and written at once.
import { K } from "./cases.ts";
import { disturbs, g, givesUp, Heap, IS_AHEAD, MAY_PAIR, MOST_ROOM, N, Rep, sureForm } from "./graph.ts";
import { Why } from "./notes.ts";
import { isField, isWrite } from "./tidy.ts";

const NEAR_ENOUGH = 20;
export const isNumberInField = (op: int): boolean => op >= K.GetSlotFraction && op <= K.GetWithinMixed;

const isFractionStored = (op: int): boolean => (op >= K.SetSlotReal && op <= K.SetSlotSoFar) || (op >= K.SetWithinReal && op <= K.SetWithinSoFar) || (op >= K.PutWithinReal && op <= K.PutWithinSoFar);
const ownerOf = (n: i32): i32 => (g.op[n] === K.SlotsOf ? g.input[4 * n + 1] : n);
const mayBeNew = (op: int): boolean => op === N.Given || (op >= K.Call && op <= K.CallHeard) || op === K.CallMaker || (op >= K.CallAny && op <= K.CallSuper);

function isFoundAlike(a: i32, b: i32, depth: int): boolean {
  return a === b || (depth < 4 && isField(a) && isField(b) && g.unit[8 * a + 5] === g.unit[8 * b + 5] && isFoundAlike(ownerOf(g.input[4 * a + 1]), ownerOf(g.input[4 * b + 1]), depth + 1));
}

function putBeside(n: i32, it: i32, before: i32): void {
  g.next[before] = g.next[it];
  g.unit[8 * it] = g.op[it];
  [g.op[it], g.input[4 * it + 1], g.exit[it], g.next[it], g.next[n]] = [N.Beside, 0, 0, g.next[n], it];
}

const isPairStored = (op: int): boolean => op >= K.SetTwoSlots && op <= K.PutTwoWithinSoFar;
const isReadAsNumber = (n: i32): boolean => g.why[n] === Why.Unboxed && g.rep[n] === Rep.Real;

/** It waits for the store to the other place of its pair, if nothing in between can tell. Returns whether it is gone. */
function storeWithNeighbour(n: i32): boolean {
  const [slot, moved] = [g.unit[8 * n + 5], [] as i32[]];
  for (let it = g.next[n], left = 2 * NEAR_ENOUGH; it !== 0 && left > 0; it = g.next[it], left--) {
    const op = g.op[it];
    if (isFractionStored(op) && g.input[4 * it] === g.input[4 * n] && g.unit[8 * it + 5] === (slot ^ 1)) {
      const [lower, upper] = (slot & 1) === 0 ? [n, it] : [it, n], hopes = givesUp[g.op[n]] !== 0 && givesUp[op] !== 0;
      for (const each of moved) [g.exit[each], g.unit[8 * each]] = [g.exit[n], IS_AHEAD];
      [g.input[4 * it + 1], g.input[4 * it + 2]] = [g.input[4 * lower + 1], g.input[4 * upper + 1]];
      [g.unit[8 * it + 4], g.unit[8 * it + 5], g.unit[8 * it + 6]] = [g.unit[8 * lower + 4], slot | 1, g.unit[8 * upper + 4]];
      [g.exit[it], g.code[it], g.pc[it]] = [hopes ? g.exit[n] : 0, g.code[n], g.pc[n]];
      g.op[it] = K.SetTwoSlots + (g.rep[g.input[4 * n]] === Rep.Part ? 0 : 1) + (hopes ? 3 : 0);
      return true;
    }
    if (op === N.Beside && isReadAsNumber(it)) continue;
    if (g.heap[it] < Heap.Nothing + 2 || op >= N.Constant || disturbs[op] !== 0 || g.rescue[it] !== 0) return false;
    if ((isField(it) || isNumberInField(op)) && g.unit[8 * it + 5] === slot) return false;
    if (g.heap[it] !== Heap.Nothing + 2 && !isField(it) && !isReadAsNumber(it) && op !== K.SlotsOf) return false;
    if (g.exit[it] === 0) continue;
    if (!(isReadAsNumber(it) || op === K.AsFraction || op === K.AsMixed || op === K.AsNumber) || g.code[it] !== g.code[n]) return false;
    moved.push(it);
  }
  return false;
}

const isNumberAtKnownPlace = (n: i32): boolean => (g.op[n] === K.GetAtFraction || g.op[n] === K.GetAtMixed) && g.isConstant(g.input[4 * n + 2]) && g.low[g.input[4 * n + 2]] >>> 15 === 0;

function fetchNextElement(n: i32): void {
  const at = g.low[g.input[4 * n + 2]];
  for (let before = n, it = g.next[n], left = NEAR_ENOUGH; it !== 0 && left > 0; it = g.next[(before = it)], left--) {
    if (isNumberAtKnownPlace(it) && g.input[4 * it + 1] === g.input[4 * n + 1] && g.low[g.input[4 * it + 2]] === (at ^ 1) && g.guard[it] === g.guard[n] && g.code[it] === g.code[n]) {
      for (const each of [n, it]) [g.op[each], g.unit[8 * each + 5], g.input[4 * each + 2]] = [g.op[each] + K.GetNearInt - K.GetAtInt, g.low[g.input[4 * each + 2]], 0];
      return putBeside(n, it, before);
    }
    if (g.op[it] !== N.Beside && (g.heap[it] === 0 || g.op[it] >= N.Constant || disturbs[g.op[it]] !== 0)) return;
  }
}

/** As for fields. See `pairUp`. */
export function pairElements(): void {
  const written: i32[] = [];
  for (let b = 0; b < g.blocks; b++) for (let n = g.isAside[b] ? 0 : g.first[b]; n !== 0; n = g.next[n]) if (isWrite(g.op[n], true)) written.push(g.input[4 * n]);
  for (let b = 0; b < g.blocks; b++) {
    for (let n = g.first[b]; n !== 0; n = g.next[n]) {
      const list = g.input[4 * n + 1];
      if (isNumberAtKnownPlace(n) && g.unit[8 * n] === MAY_PAIR && !mayBeNew(g.op[list]) && !written.some(it => isFoundAlike(it, list, 0))) fetchNextElement(n);
    }
  }
}

function pairStores(): void {
  for (let b = 0; b < g.blocks; b++) {
    for (let n = g.first[b], before = 0; n !== 0; n = g.next[n]) {
      const mayWait = isFractionStored(g.op[n]) && g.unit[8 * n] === MAY_PAIR;
      if (mayWait && before !== 0 && storeWithNeighbour(n)) g.next[before] = g.next[n];
      else before = n;
      if (mayWait) [g.unit[8 * n], g.exit[n]] = [0, givesUp[g.op[n]] === 0 ? 0 : g.exit[n]];
    }
  }
}

function fetchNeighbour(n: i32, stores: i32[]): void {
  const [o, slot] = [ownerOf(g.input[4 * n + 1]), g.unit[8 * n + 5]];
  const cutsAcross = (pair: int, other: int): boolean => other >> 1 !== slot >> 1 && (other >> 1 === pair || slot >> 1 === pair);
  const meets = (s: i32, other: int): boolean => (isPairStored(g.op[s]) ? cutsAcross(g.unit[8 * s + 5] >> 1, other) : g.unit[8 * s + 5] === other);
  const isStored = (it: i32): boolean => stores.some(s => meets(s, g.unit[8 * it + 5]) && isFoundAlike(ownerOf(g.input[4 * s]), o, 0));
  if (mayBeNew(g.op[o]) || isStored(n)) return;
  for (let before = n, it = g.next[n], left = NEAR_ENOUGH; it !== 0 && left > 0; it = g.next[(before = it)], left--) {
    const isIt = isNumberInField(g.op[it]) && g.input[4 * it + 1] === g.input[4 * n + 1] && Math.abs(g.unit[8 * it + 5] - g.unit[8 * n + 5]) === 1 && !isStored(it);
    if (isIt && g.guard[it] === g.guard[n] && g.code[it] === g.code[n] && g.unit[8 * n + 5] + 2 <= Math.max(g.unit[8 * n + 7] & ~7, 64) && g.unit[8 * n + 5] < MOST_ROOM - 1) {
      return putBeside(n, it, before);
    }
    if (g.op[it] !== N.Beside && (g.heap[it] === 0 || g.op[it] >= N.Constant || disturbs[g.op[it]] !== 0)) return;
  }
}

/**
 * The sine and the cosine of an angle are found together, and so are fractions that lie side by side,
 * but for those that may just have been stored: a wide load has to wait until narrow stores have arrived.
 */
export function pairUp(): void {
  const stores: i32[] = [];
  pairStores();
  for (let b = 0; b < g.blocks; b++) for (let n = g.isAside[b] ? 0 : g.first[b]; n !== 0; n = g.next[n]) if (isFractionStored(g.op[n]) || isPairStored(g.op[n])) stores.push(n);
  for (let b = 0; b < g.blocks; b++) {
    for (let n = g.first[b]; n !== 0; n = g.next[n]) {
      if ((g.op[n] === K.CharCodeAt || g.op[n] === K.WideCodeAt) && g.unit[8 * n + 6] !== 0) g.op[n] = K.EitherCodeAt;
      if (isNumberInField(g.op[n]) && sureForm(K.GetTwoWithin, 0, false) !== 0) fetchNeighbour(n, stores);
      if (g.op[n] !== K.Sin && g.op[n] !== K.Cos) continue;
      let before = n, it = g.next[n];
      while (it !== 0 && (g.op[it] + g.op[n] !== K.Sin + K.Cos || g.input[4 * it + 1] !== g.input[4 * n + 1])) it = g.next[(before = it)];
      if (it === 0) continue;
      g.next[before] = g.next[it];
      g.unit[8 * n + 5] = g.op[n] - K.Sin;
      [g.op[n], g.op[it], g.input[4 * it + 1], g.next[it], g.next[n]] = [K.OneOfTwo, K.TheOther, 0, g.next[n], it];
    }
  }
}
