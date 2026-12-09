"use dough";
// Where a number may be whole against all odds, or may not be. Each such spot counts its surprises.
import * as E from "../index.ts";
import { K } from "./cases.ts";
import { g, Rep } from "./graph.ts";
import { Plait, plaits, surprises } from "./leave.ts";
import { Mixture, notesOf } from "./notes.ts";

/** Since the last count. Ahead of the spots of a plait: its calls. */
export const startled = new Int32Array(65536);

export function bears(kind: Int<0, 2>, spot: u16): boolean {
  "use inline";
  startled[spot]++;
  return --surprises[kind] >= 0;
}

const enum Spot {
  Code,
  Pc,
  Mixture,
  /** The nodes of the loop around it, or 0 */
  Among,
  Strikes,
  Size,
}
const MOST_SPOTS = 1024;
/** Smaller loops are watched as a whole. */
const [FEWEST_AMONG, MOST_AMONG] = [24, 600];
let next: int = 1;

function newSpot(it: Plait, at: i32, which: int, among: int): int {
  if (it.spots.length === MOST_SPOTS * Spot.Size) return 0;
  if (it.spots.length === 0) {
    it.calledAt = next + MOST_SPOTS >= 65536 ? 1 : next;
    startled[it.calledAt & 0xffff] = 0;
    next = it.calledAt + 1;
  }
  it.spots.push(g.code[at], g.pc[at], which | 0, among | 0, 0);
  it.countsCalls ||= among === 0;
  startled[next & 0xffff] = 0;
  return next++;
}

function mixtureMetBy(n: i32): int {
  const op = g.op[n], from = g.input[4 * n + 1];
  if (op === K.AsFraction || op === K.AsNumber) return g.op[from] === K.GetAt && !g.isConstant(g.input[4 * from + 2]) ? 0 : op === K.AsNumber ? Mixture.Fractions : Mixture.Integers;
  return op === K.OfFractionSoFar || op === K.SetSlotSoFar || op === K.SetWithinSoFar || (op === K.SetAtFraction && g.isConstant(from)) ? Mixture.Results : 0;
}

export function noteSpots(it: Plait): void {
  const [upTo, found, isCalled] = [new Int32Array(g.blocks + 1), [] as i32[], it.loop < 0 && !it.isResumed];
  for (let b = 0; b < g.blocks; b++) {
    let count = upTo[b];
    it.hasLoops ||= g.loop[b] >= 0;
    for (let n = g.first[b]; n !== 0; n = g.next[n], count++) if (mixtureMetBy(n) !== 0) found.push(n);
    upTo[b + 1] = count | 0;
  }
  for (const n of found) {
    const head = g.loop[g.block[n]], among = head < 0 ? 0 : upTo[g.end[head] + 1] - upTo[head], from = g.input[4 * n + 1];
    const isRead = g.rep[n] === Rep.Real && (g.op[from] === K.GetWithin || g.op[from] === K.GetSlot || g.op[from] === K.GetAt), at = isRead ? from : n;
    if ((head < 0 ? isCalled : among >= FEWEST_AMONG) && g.code[at] < it.codes.length) g.unit[8 * n + 4] = newSpot(it, at, mixtureMetBy(n), Math.min(among, MOST_AMONG));
  }
}

/** In ms: what a surprise costs, and the least that a node takes */
const [STARTLE, NODE] = [3e-6, 0.2e-6];
/** To be ready pays from one in so many on. */
const ONE_IN = 8;
const FEWEST = 32;
let countedAt: number = 0;

/** In ms: what it has lost where it would pay to be ready */
function lostBy(it: Plait, took: number): number {
  const [calls, spots] = [startled[it.calledAt & 0xffff], it.spots];
  let lost = 0;
  startled[it.calledAt & 0xffff] = 0;
  for (let at = 0, spot = it.calledAt + 1; at < spots.length; at += Spot.Size, spot++) {
    const [times, among] = [startled[spot & 0xffff], spots[at + Spot.Among]];
    startled[spot & 0xffff] = 0;
    if (times < FEWEST || times * ONE_IN < (among === 0 ? calls : took / (among * NODE))) continue;
    lost += times * STARTLE;
    if (++spots[at + Spot.Strikes] !== 2) continue;
    const isBoth = spots[at + Spot.Mixture] === Mixture.Fractions && (among > 0 || times * 10 < calls * 9);
    notesOf(it.codes[spots[at + Spot.Code]]).addMixture(spots[at + Spot.Pc] >>> 0, isBoth ? Mixture.Integers : spots[at + Spot.Mixture]);
    it.hasLearned = true;
  }
  return lost;
}

/** What is made from now on knows better, and what has lost its price is made anew. Whether any has lost something. */
export function countSpots(now: number): boolean {
  const took = now - countedAt;
  if (took < 0.2 + next * 2e-5) return false;
  countedAt = now;
  let found = false;
  for (const it of plaits) {
    if (it === null || it.isVoid || it.bolt === 0 || it.code.notes === null) continue;
    if (it.isMisjudged && it.code.notes.isOrdered) E.noteMisjudged(it);
    if (it.isMisjudged || it.spots.length === 0) continue;
    const lost = lostBy(it, took);
    found ||= lost > 0;
    it.startledFor = lost > 0 ? it.startledFor + lost : it.startledFor / 2;
    if (!it.hasLearned || it.startledFor < 0.02 + it.cost) continue;
    const home = notesOf(it.code);
    if (++home.misjudged > 3) home.mixture |= Mixture.Integers | Mixture.Results;
    E.noteMisjudged(it);
  }
  return found;
}
