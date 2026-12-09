"use dough";
"use on demand";
// How a test is going to come out, to judge by what it is about.
import { EMPTY } from "dough";
import * as E from "../index.ts";
import type { JS } from "../index.ts";
import { K } from "./cases.ts";
import { g, N, Outlook, Rep } from "./graph.ts";

/** By what reads bytes: the typed array */
export const views = new Map<i32, i32>();

const ROUNDS = 32;
const FEWEST_TURNS = 7;
const SELDOM = 2;
/** What is longer is taken for the memory of a program, whose middle tells nothing. */
const LONGEST = 1 << 20;
const isAmong = (op: int, first: K, last: K): boolean => op >= first && op <= last;
const stepOf = (i: i32): int => (g.isConstant(g.input[4 * i + 2]) && (g.op[i] === K.Add || g.op[i] === K.AddWrap) ? g.low[g.input[4 * i + 2]] : 0);
const isCounter = (i: i32): boolean => g.op[i] === N.Phi || ((isAmong(g.op[i], K.Add, K.Sub) || isAmong(g.op[i], K.AddWrap, K.And)) && g.isConstant(g.input[4 * i + 2]) && isCounter(g.input[4 * i + 1]));

/** In the middle, or -1 */
const placeIn = (size: int, more: int): int => (size < 2 * ROUNDS || size > LONGEST || Math.abs(more) > ROUNDS + 8 ? -1 : Math.min(((size - ROUNDS) >> 1) + more, size - 1));

let hasLooked = false;

function elementOf(list: JS | Empty, more: int): JS | Empty {
  hasLooked = true;
  if (list instanceof E.TypedArray) return placeIn(list.usualLength(), more) < 0 ? EMPTY : list.at(placeIn(list.usualLength(), more));
  if (list instanceof E.DoubleArray && list.doubles.length > 0) return list.doubles.at(placeIn(list.doubles.length, more) >>> 0) ?? EMPTY;
  if (!(list instanceof E.JSArray) || placeIn(list.elems.length, more) < 0) return EMPTY;
  return list.elems[placeIn(list.elems.length, more)];
}

/** What it would be in that round of the loop that begins with `head` */
function valueOf(n: i32, round: int, head: i32, depth: int): JS | Empty {
  const [op, b, c] = [g.op[n], g.input[4 * n + 1], g.input[4 * n + 2]];
  if (g.isConstant(n) && g.rep[n] !== Rep.Value) return g.numberOf(n);
  if (g.isConstant(n) || g.block[n] < head) return g.sample[n];
  if (depth > 6 || b <= 0) return EMPTY;
  if (op === K.GetAt || op === K.GetDouble) return isCounter(c) ? elementOf(g.sample[b], round + stepOf(c)) : EMPTY;
  if (isAmong(op, K.GetInt8, K.GetFloat64)) return isCounter(c) && views.has(n) ? elementOf(g.sample[views.get(n)!], round + stepOf(c)) : EMPTY;
  if (op === K.StepArray) return g.sample[b] instanceof E.ArrayIter ? elementOf((g.sample[b] as E.ArrayIter).array, round) : EMPTY;
  const x = valueOf(op === K.GetSlot && !g.isConstant(b) ? g.input[4 * b + 1] : b, round, head, depth + 1);
  if (op === K.GetWithin || op === K.GetSlot) return x instanceof E.PlainObject && g.unit[8 * n + 5] < x.slots.length ? x.slots[g.unit[8 * n + 5]] : EMPTY;
  if (typeof x !== "number") return EMPTY;
  if (op === K.Move || isAmong(op, K.AsInt, K.LongToBits)) return x;
  const y = c > 0 ? valueOf(c, round, head, depth + 1) : EMPTY;
  if (typeof y !== "number") return EMPTY;
  if (op === K.Add || op === K.AddWrap || op === K.AddReal || op === K.AddLong) return x + y;
  if (op === K.Sub || op === K.SubWrap || op === K.SubReal || op === K.SubLong) return x - y;
  if (op === K.Mul || op === K.MulAnySign || op === K.MulReal) return x * y;
  return op === K.And ? x & y : op === K.Shr ? x >> y : op === K.Mod ? x % y : EMPTY;
}

function holds(test: int, x: number, y: number): boolean {
  if (test === K.JLt || test === K.JLtReal) return x < y;
  if (test === K.JLe || test === K.JLeReal) return x <= y;
  return test === K.JAnd ? (x & y) !== 0 : x === y;
}

const SHORT = 16;

function isOfShortList(n: i32, head: i32, depth: int): boolean {
  if (n <= 0 || depth > 9 || g.isConstant(n) || g.block[n] < head || g.op[n] === N.Phi) return false;
  const [op, b, c] = [g.op[n], g.input[4 * n + 1], g.input[4 * n + 2]];
  const from = op === K.StepArray || (op === K.GetAt && isCounter(c)) ? g.sample[b] : EMPTY, list = from instanceof E.ArrayIter ? from.array : from;
  if (list instanceof E.JSArray) return list.elems.length <= SHORT;
  return isOfShortList(b, head, depth + 1) || (isAmong(op, K.AddReal, K.MulReal) && isOfShortList(c, head, depth + 1));
}

export function outlookOf(test: int, a: i32, b: i32, head: i32): Outlook {
  if (isAmong(test, K.JBelow, K.JNotBelow) || isAmong(test, K.JLtLong, K.JNeLong)) return Outlook.IsOpen;
  if (isAmong(test, K.JLtReal, K.JNeReal) && (isOfShortList(a, head, 0) || isOfShortList(b, head, 0))) return Outlook.IsBrief;
  let [turns, held, last, sum, isVaried] = [0, 0, false, NaN, false];
  hasLooked = false;
  for (let round = 0; round < ROUNDS; round++) {
    const [x, y] = [valueOf(a, round, head, 0), b > 0 ? valueOf(b, round, head, 0) : 0];
    if (typeof x !== "number" || typeof y !== "number") return Outlook.IsOpen;
    const now = holds(test - ((test - K.JLt) & 1), x, y) === (((test - K.JLt) & 1) === 0);
    if (!hasLooked) return now ? Outlook.Holds : Outlook.Fails;
    if (round > 0 && now !== last) turns++;
    if (now) held++;
    isVaried ||= round > 0 && x + y !== sum;
    sum = x + y;
    last = now;
  }
  if (isVaried && (held <= SELDOM || held >= ROUNDS - SELDOM)) return held > SELDOM ? Outlook.MostlyHolds : Outlook.MostlyFails;
  return turns >= FEWEST_TURNS && turns <= ROUNDS - FEWEST_TURNS ? Outlook.IsChance : Outlook.IsOpen;
}
