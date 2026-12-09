"use dough";
"use on demand";
// From a function to a plait.
import { fixed, plait, settle, takePlait, yarn } from "dough";
import { allPatienceOf, Args, Closure, deepestFor, isKin, isWorthOrdering, kin, makeWayFor, markOfKin, noteEffort, order, Order, realms, receive, Scope } from "../index.ts";
import type { Answer, JS } from "../index.ts";
import { Builder } from "./build.ts";
import { K, Real } from "./cases.ts";
import { pack, Term, terms } from "./draft.ts";
import { plaited } from "./forms.ts";
import type { Plaited } from "./forms.ts";
import { g, Heap, N, Rep, STAYS, Unfit } from "./graph.ts";
import { Plait } from "./leave.ts";
import { notesOf, overlooked } from "./notes.ts";
import { planned } from "./planning.ts";
import { showGraph, showPlan } from "./show.ts";
import { noteSpots } from "./spots.ts";
import { shown } from "./tamper.ts";

const MOST_ROUNDS = 10;
const builder = new Builder();

/** When it has begun, been built, planned and put together, and how often it has begun anew. */
export const times = new Float64Array(5);
export const LATER = "later";

/** What has kept it from being made, if anything, or `LATER`. */
export function make(it: Plait, fn: Closure, self: JS, given: Args, scope: Scope, mayWait: boolean): string {
  const trouble = attempt(it, fn, self, given, scope, mayWait);
  builder.letGo();
  builder.toPack.length = builder.toRelease.length = 0;
  return trouble;
}

function lengthSeen(n: i32): int {
  const [seen, op] = [g.sample[n], g.op[n]];
  if (typeof seen === "string") return seen.length;
  if (op === K.ConcatFew || op === K.Concat3Few) return lengthOfSum(n);
  return n === 0 ? 0 : op === K.FromCharCode ? 1 : op === K.TextOfInt ? 3 : 99;
}

const lengthOfSum = (n: i32): int => lengthSeen(g.input[4 * n + 1]) + lengthSeen(g.input[4 * n + 2]) + lengthSeen(g.input[4 * n + 3]);

/** It is stored where its first part has come from. */
function isCollected(n: i32): boolean {
  const from = g.input[4 * n + 1], isStored = (it: i32): boolean => g.rep[it] === Rep.None && g.unit[8 * it + 5] === g.unit[8 * from + 5] && (g.input[4 * it] === n || g.input[4 * it + 1] === n);
  for (let it = g.next[n], left = 3; it !== 0 && left > 0 && g.heap[from] > Heap.Nothing + 2; it = g.next[it], left--) if (isStored(it)) return true;
  return false;
}

/** Its first part is what the last round has left, or has been added to that. */
function goesRound(n: i32): boolean {
  let from = g.input[4 * n + 1];
  while (g.op[from] === K.ConcatMore) from = g.input[4 * from + 1];
  return g.op[from] === N.Phi;
}

/** With so many nodes it serves until its successor has come. */
const WORTH_KEEPING = 80;

function noteTerms(it: Plait): void {
  const { code, loop } = it, isAmong = realms.count > 1;
  terms.size = 0;
  terms.take(Term.Registers + it.codes.length);
  const all = terms.all;
  [all[Term.Id], all[Term.Gate], all[Term.OwnGate], all[Term.Deepest]] = [it.id, it.gate | 0, it.ownGate | 0, deepestFor(code)];
  all[Term.IsDeep] = builder.isDeep || loop >= 0 || isAmong ? 1 : 0;
  all[Term.IsCalled] = loop < 0 || it.isResumed ? 1 : 0;
  all[Term.Realm] = isAmong ? builder.sew(it.realm) + 1 : 0;
  all[Term.AdmitsOwner] = it.sole === null || it.sole !== code.notes!.owner[0] ? 1 : 0;
  all[Term.Enough] = loop < 0 && code.parameters > 4 && !code.needsArguments ? code.parameters : 0;
  all[Term.Takes] = loop < 0 && !it.isResumed && code.needsArguments ? (it.takes + 3) | 0 : 0;
  all[Term.DropsDoubts] = !builder.relies ? 1 : 0;
  all[Term.KeepsRows] = builder.keepsRows || builder.readAt.size === 0 ? 1 : 0;
  all[Term.KeepsApart] = builder.overlaps ? 0 : 1;
  if (builder.maySurprise) noteSpots(it);
  const mayBeReplaced = !it.isResumed && (it.spots.length > 0 || g.count >= WORTH_KEEPING);
  all[Term.Tallies] = loop < 0 && (it.passedOver + it.hoped.length > 0 || it.hasEars || mayBeReplaced) ? 1 : 0;
  it.hasTally = all[Term.Tallies] !== 0 && !it.isResumed;
  all[Term.CalledAt] = it.countsCalls ? it.calledAt | 0 : 0;
  all[Term.Sewn] = builder.constants.length | 0;
  for (const [i, each] of it.codes.entries()) all[Term.Registers + i] = each.registers | 0;
  if (kin.hasPacked) for (const seen of g.sample) if (isKin(seen) && seen.hasDoubles) it.kin |= markOfKin(seen);
  it.inPlace = builder.inPlace;
  it.overdue = loop < 0 ? Math.min(allPatienceOf(it) >> 6, 65535) & 0xffff : 0;
  for (let b = 1; b < g.blocks; b++) {
    for (let n = g.loop[b] < 0 ? 0 : g.first[b]; n !== 0; n = g.next[n]) {
      if (g.op[n] === K.TallyRound) [g.unit[8 * n + 6], g.unit[8 * n + 7]] = [(it.overdue * -64) & 0xffff, (it.overdue * -64) >>> 16];
      if ((g.op[n] === K.Concat || g.op[n] === K.Concat3) && lengthOfSum(n) <= 14 && !isCollected(n)) g.op[n]++;
      if (g.op[n] === K.Concat && (isCollected(n) || goesRound(n))) g.op[n] = K.ConcatMore;
      if (g.heap[n] !== 0 && g.exit[n] !== 0 && notesOf(it.codes[g.code[n]]).hasBeenEarly(g.pc[n], g.op[n])) g.heap[n] = STAYS;
    }
  }
}

function settleOn(it: Plait, fn: Closure, self: JS, given: Args, scope: Scope): void {
  builder.forgetDriven();
  for (let [left, spare, isFirst] = [MOST_ROUNDS, 8, true]; ; isFirst = false, times[4]++) {
    try {
      builder.hasMadeRoom = false;
      [it.kin, builder.hasSplit, builder.maySurprise] = [0, false, false];
      if (builder.build(it, fn, self, given, scope, isFirst)) return;
      if (builder.hasSplit && spare > 0) left = MOST_ROUNDS;
      if ((builder.seeToLists() || builder.hasSplit) && spare-- > 0) continue;
      if (!builder.hasMadeRoom && left-- === 0) throw new Unfit("it does not settle");
    } catch (e) {
      overlooked.pc = -1;
      if (!(e instanceof Unfit) || !(builder.givesUpCarrying() || builder.givesUpDriving())) throw e;
      left = MOST_ROUNDS;
    }
  }
}

function attempt(it: Plait, fn: Closure, self: JS, given: Args, scope: Scope, mayWait: boolean): string {
  const shows = shown === "" || shown === fn.name;
  try {
    [times[0], times[4]] = [performance.now(), 0];
    settleOn(it, fn, self, given, scope);
    noteTerms(it);
  } catch (e) {
    if (e instanceof Unfit) return e.message;
    throw e;
  }
  times[1] = performance.now();
  if (mayWait && !shows && isWorthOrdering(g.count >= FEWEST_NODES)) {
    order(new Ordered(it), pack(), false, it.loop >= 0);
    times[2] = times[3] = performance.now();
    return LATER;
  }
  const sewn = planned(0, () => void (shows && showGraph(it)));
  if (shows) showPlan(sewn.plan);
  times[2] = performance.now();
  const trouble = finish(it, builder.constants, g.sample, sewn, 0);
  times[3] = performance.now();
  noteEffort(FOR_A_NODE * g.count);
  return trouble;
}

function finish(it: Plait, constants: JS[], samples: (JS | Empty)[], sewn: Answer, ticket: u32): string {
  if (sewn.trouble !== "") return sewn.trouble;
  it.size = sewn.size >>> 0;
  it.exits = sewn.exits.slice();
  const all = fixed<JS>(constants.length + sewn.wanted.length, undefined);
  for (const [i, v] of constants.entries()) all[i] = v;
  for (let i = 0; i < sewn.wanted.length; i++) {
    const v = samples[sewn.wanted[i] >> 1] as JS;
    all[constants.length + i] = (sewn.wanted[i] & 1) === 0 ? v : new Real(v as number);
  }
  makeWayFor(it);
  yarn<JS>(0, all);
  for (const [i, block] of it.blocks.entries()) settle(i & 255, block.bytes);
  it.bolt = sewn.plan.length === 0 ? takePlait(ticket, true) : plait<Plaited>(plaited, sewn.plan, sewn.known);
  it.keep(all);
  return it.bolt === 0 ? "no room" : "";
}

const FEWEST_NODES = 16;
/** What it costs, in units that are woven */
const FOR_A_NODE = 6;

/** In milliseconds. If it has taken longer, the thread has been kept waiting. */
export function mostItTakes(): number {
  return 0.5 + 0.005 * g.count * (1 + times[4]);
}

class Ordered extends Order {
  private readonly constants: JS[] = builder.constants.slice();
  private readonly samples: (JS | Empty)[] = g.sample.slice();

  constructor(private readonly it: Plait) {
    super();
  }

  receive(answer: Answer | null): void {
    "use gate";
    if (answer !== null && !this.it.isStale) receive(this.it, finish(this.it, this.constants, this.samples, answer, this.ticket));
    else takePlait(this.ticket, false), receive(this.it, LATER);
    this.constants.length = this.samples.length = 0;
  }
}
