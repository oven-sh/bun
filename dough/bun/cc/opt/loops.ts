// The shape of loops: one way in, the test at the end, and copies of turns.
import { wrapI64 } from "dough";
import { forgetEdge, goOnly, retarget, splitEdge } from "./edges.ts";
import { exitAt, IRREGULAR } from "./induction.ts";
import { Block, Cases, Cc, eachOperand, Fn, Ins, Loop, mapOperands, narrowed, Op } from "./ir.ts";
import { compared, knownOf, SWAPPED } from "./known.ts";
import { findLoops, jumpAt, order } from "./order.ts";
import { copyWithBranch, Repair, usedElsewhere, weightOf, weightOfBlock } from "./thread.ts";

/** Those of `from` go through a new block. */
export function gather(fn: Fn, to: Block, from: Block[]): Block {
  const b = fn.newBlock();
  const places = from.map(it => to.pred.indexOf(it));
  const values = to.phis.map(phi => {
    if (places.every(n => phi.args[n] === phi.args[places[0]])) return phi.args[places[0]];
    const it = fn.phi(b, phi.ty);
    for (const n of places) it.args.push(phi.args[n]);
    for (const v of it.args) v.uses++;
    return it;
  });
  for (const it of from) {
    forgetEdge(it, to);
    retarget(fn, it, to, b);
    b.pred.push(it);
  }
  jumpAt(fn, b, to);
  to.phis.forEach((phi, k) => void phi.args.push(values[k]));
  for (const v of values) v.uses++;
  return b;
}

/** The head of each loop gets two predecessors, of which the first is outside and leads nowhere else. */
export function shapeLoops(fn: Fn): void {
  findLoops(fn);
  let did = false;
  for (const loop of fn.loops) {
    const head = loop.head;
    const outside = head.pred.filter(it => !loop.has(it));
    const inside = head.pred.filter(it => loop.has(it));
    if (outside.length > 1 || outside[0].succ.length > 1) gather(fn, head, outside).loop = loop.outer;
    if (inside.length > 1) gather(fn, head, inside).loop = loop;
    did ||= outside.length > 1 || outside[0].succ.length > 1 || inside.length > 1;
    if (!loop.has(head.pred[0])) continue;
    head.pred.reverse();
    for (const phi of head.phis) phi.args.reverse();
  }
  if (!did) return;
  order(fn);
  findLoops(fn);
}

const MOST_IN_HEAD = 16;
const MOST_AHEAD = 6;
const leavesWarmly = (loop: Loop, b: Block): boolean => b.succ.some(s => !loop.has(s) && !s.isCold);

const counts = (loop: Loop, b: Block): boolean => (exitAt(loop, b)?.stride ?? 0n) !== 0n;

/** The test at the head is made once ahead of the loop, and from then on at its end. Needs the shape, and to know what is cold. */
export function rotateLoops(fn: Fn, only: Loop | null = null): boolean {
  const used = usedElsewhere(fn);
  const repair = new Repair(fn);
  let did = false;
  for (const loop of fn.loops) {
    const [head, from, latch] = [loop.head, loop.head.pred[0], loop.head.pred[1]];
    if (loop.isIrregular || head.isCold || head.end.op !== Op.Branch || (only === null ? !leavesWarmly(loop, head) : loop !== only))
      continue;
    if (only === null && leavesWarmly(loop, latch) && (loop.inner.length > 0 || !counts(loop, head) || counts(loop, latch))) continue;
    if (weightOfBlock(head, MOST_IN_HEAD) > MOST_IN_HEAD || from.copy !== from) continue;
    splitEdge(fn, head, head.succ[loop.has(head.succ[0]) ? 0 : 1]);
    // It may be what leads to an inner loop, which has been dealt with, or to the next one.
    head.copy = copyWithBranch(fn, from, head, used, repair);
    did = true;
  }
  for (const loop of fn.loops) loop.head.copy = loop.head;
  if (did) repair.finish();
  return did;
}

/** What all turns have to get through up to where ways meet behind the first warm way out. Empty if that is much. */
function beginningOf(loop: Loop): Block[] {
  const meetings: Block[] = [];
  for (let b = loop.head.pred[1]; b !== loop.head; b = b.idom) meetings.push(b);
  for (const meeting of meetings.toReversed()) {
    const all = loop.blocks.filter(b => !meeting.dominates(b));
    const weight = all.reduce<int>((sum, b) => sum + weightOfBlock(b, MOST_IN_HEAD), 0);
    const isPlain = (b: Block): boolean => b.loop === loop && (b === loop.head || b.pred.every(p => all.includes(p)));
    if (meeting.loop !== loop || all.length > MOST_AHEAD || weight > 2 * MOST_IN_HEAD || !all.every(isPlain)) break;
    if (all.some(b => !b.isCold && leavesWarmly(loop, b))) return all;
  }
  return [];
}

/** As `rotateLoops`, where the test lies behind others. What is made once for the loops within then waits until it has passed. */
export function rotateFurther(fn: Fn): boolean {
  const [used, repair] = [usedElsewhere(fn), new Repair(fn)];
  let did = false;
  for (const loop of fn.loops) {
    const [head, from, latch] = [loop.head, loop.head.pred[0], loop.head.pred[1]];
    if (loop.inner.length === 0 || loop.isIrregular || head.isCold || leavesWarmly(loop, head) || leavesWarmly(loop, latch)) continue;
    const blocks = beginningOf(loop);
    if (blocks.length === 0) continue;
    const turn = new Turn(
      fn,
      loop,
      head.phis.map(phi => phi.args[0]),
      used,
      repair,
      blocks,
    );
    forgetEdge(from, head);
    retarget(fn, from, head, turn.head);
    turn.head.pred.push(from);
    did = true;
  }
  if (did) repair.finish();
  return did;
}

/** By value: one if something outside of the innermost loop around it uses it. */
export function usedOutside(fn: Fn): Uint8Array {
  const used = new Uint8Array(fn.values);
  const note = (v: Ins, b: Block): Ins => {
    if (v.block.loop !== null && !v.block.loop!.has(b)) used[v.id] = 1;
    return v;
  };
  for (const b of fn.blocks) {
    for (const phi of b.phis) phi.args.forEach((v, k) => void note(v, b.pred[k]));
    for (let i = b.first; i !== null; i = i.next) mapOperands(i, v => note(v, b));
  }
  return used;
}

/** One turn of a loop that has the shape. What leaves the loop leaves the copy too. */
export class Turn {
  private readonly map = new Map<Ins, Ins>();
  private readonly copies = new Map<Block, Block>();
  readonly head: Block;
  /** Its way back leads to the head of the loop, which does not know of it. */
  readonly latch: Block;

  /** `start`: the values of the phis of the head. `blocks`: all, or those with which it begins. */
  constructor(fn: Fn, loop: Loop, start: Ins[], used: Uint8Array, repair: Repair, blocks: Block[] = loop.blocks) {
    const of = (v: Ins): Ins => this.of(v);
    const isLeft = (b: Block): boolean => b.copy === b;
    for (const b of blocks) b.copy = fn.newBlock();
    loop.head.phis.forEach((phi, k) => void this.map.set(phi, start[k]));
    for (const b of blocks) {
      const copy = b.copy;
      if (b !== loop.head) for (const phi of b.phis) this.map.set(phi, fn.phi(copy, phi.ty));
      for (let i = b.first; i !== null; i = i.next) {
        if (i.op === Op.Set) continue;
        const twin = copy.append(fn.cloneForWay(i));
        mapOperands(twin, of);
        this.map.set(i, twin);
      }
      copy.chance = b.chance;
      copy.isChanceTold = b.isChanceTold;
      copy.isCold = b.isCold;
      copy.frequency = b.frequency;
    }
    const target = (to: Block): Block => (to === loop.head || !loop.has(to) ? to : to.copy);
    for (const b of blocks) {
      const copy = b.copy;
      copy.succ = b.succ.map(target);
      if (b !== loop.head) {
        copy.pred = b.pred.map(it => it.copy);
        for (const phi of b.phis) for (const v of phi.args) of(phi).args.push(of(v));
      }
      for (const to of b.succ) {
        if (loop.has(to) && !isLeft(to)) continue;
        const n = to.pred.indexOf(b);
        for (const phi of to.phis) phi.args.push(of(phi.args[n]));
        to.pred.push(copy);
      }
      if (b.end.op === Op.Switch) {
        const old = fn.switches[b.end.y];
        const cases = new Cases(target(old.otherwise));
        cases.low = old.low.slice();
        cases.high = old.high.slice();
        cases.to = old.to.map(target);
        cases.chances = old.chances.slice();
        copy.end.y = fn.switches.push(cases) - 1;
      }
    }
    for (const [v, twin] of this.map) if (v.id < used.length && used[v.id] === 1) repair.add(v, twin, v.block.copy);
    this.head = loop.head.copy;
    this.latch = loop.head.pred[1].copy;
    for (const b of blocks) {
      this.copies.set(b, b.copy);
      b.copy = b;
    }
  }

  copyOf(b: Block): Block {
    return this.copies.get(b)!;
  }

  of(v: Ins): Ins {
    return this.map.get(v) ?? v;
  }
}

/** The first turn is made ahead of the loop. */
export function peel(fn: Fn, loop: Loop, used: Uint8Array, repair: Repair): Turn {
  const [head, from] = [loop.head, loop.head.pred[0]];
  const turn = new Turn(
    fn,
    loop,
    head.phis.map(phi => phi.args[0]),
    used,
    repair,
  );
  retarget(fn, from, head, turn.head);
  turn.head.pred.push(from);
  head.pred[0] = turn.latch;
  for (const phi of head.phis) phi.args[0] = turn.of(phi.args[1]);
  return turn;
}

/** What the test at the end of a loop counts. The loop goes on if `tested` compares with `limit` by `cc`. */
export class Counter {
  constructor(
    readonly phi: Ins,
    readonly step: i64,
    /** How far what is tested is ahead of the phi. */
    readonly ahead: i64,
    readonly cc: Cc,
    readonly limit: Ins,
    readonly exit: Block,
  ) {}
}

/** By how much the phi of the head changes in a turn, or zero. */
export function stepOf(phi: Ins): i64 {
  const next = phi.args[1];
  return next.op === Op.Add && next.a === phi && next.b.isConst && next.b.imm !== IRREGULAR ? next.b.imm : 0n;
}

export function counterOf(loop: Loop): Counter | null {
  const latch = loop.head.pred[1];
  const c = latch.end.a;
  if (latch.end.op !== Op.Branch || c.op !== Op.Cmp || !c.a.isInt) return null;
  const goesOn = latch.succ[0] === loop.head;
  const exit = latch.succ[goesOn ? 1 : 0];
  const swaps = !loop.has(c.a.block);
  const [tested, limit, cc] = [swaps ? c.b : c.a, swaps ? c.a : c.b, goesOn ? c.x : c.x ^ 1];
  if (loop.has(exit) || loop.has(limit.block)) return null;
  const whole = tested.op === Op.Trunc ? tested.a : tested;
  const isAhead = whole.op === Op.Add && whole.b.isConst;
  const phi = isAhead ? whole.a : whole;
  if (phi.op !== Op.Phi || phi.block !== loop.head || stepOf(phi) === 0n) return null;
  return new Counter(phi, stepOf(phi), isAhead ? whole.b.imm : 0n, swaps ? SWAPPED[cc] : cc, limit, exit);
}

/** How often the body runs if nothing else ends the loop. Zero if that is not known, or more than `most`. */
export function turnsOf(fn: Fn, it: Counter, most: int): int {
  if (!it.phi.args[0].isConst || !it.limit.isConst) return 0;
  const [ty, limit] = [it.limit.ty, knownOf(it.limit, fn.entry)];
  let at = it.phi.args[0].imm;
  for (let turns = 1; turns <= most; turns++) {
    if (compared(it.cc, knownOf(fn.const(ty, narrowed(ty, wrapI64(at + it.ahead))), fn.entry), limit) === 0) return turns;
    at = wrapI64(at + it.step);
  }
  return 0;
}

/** Of what is likely to run in full, and of the rest a quarter. */
export function weightOfLoop(loop: Loop): int {
  let weight = 0;
  for (const b of loop.blocks) weight += b.isCold ? weightOfBlock(b, 2000) >> 2 : weightOfBlock(b, 2000);
  return weight;
}

/** It comes to an end, as an odd step passes all numbers, and nothing comes of it. */
function isIdle(loop: Loop, used: Uint8Array): boolean {
  const [head, it] = [loop.head, loop.blocks.length === 1 ? counterOf(loop) : null];
  if (it === null || (it.step & 1n) === 0n || ![Cc.Ne, Cc.Lt, Cc.Gt, Cc.B, Cc.A].includes(it.cc)) return false;
  for (let i = head.first; i !== null && i !== head.end; i = i.next) if (!i.isPure || i.mayTrap || used[i.id] !== 0) return false;
  const way = it.exit.pred.indexOf(head);
  return head.phis.every(phi => used[phi.id] === 0) && it.exit.phis.every(phi => phi.args[way].block !== head);
}

const MOST_UNROLLED = 240;

/** Of what is a constant as soon as it is known which turn it is */
function weightOfKnown(loop: Loop): int {
  const known = new Set<Ins>(loop.head.phis.filter(phi => stepOf(phi) !== 0n && phi.args[0].isConst));
  let weight = 0;
  for (const b of loop.blocks)
    for (let i = b.isCold ? null : b.first; i !== null; i = i.next) {
      let isKnown = i.isPure && i.isInt;
      if (isKnown) eachOperand(i, v => void (isKnown &&= v.isConst || known.has(v)));
      if (isKnown && known.add(i).size > 0) weight += weightOf(i);
    }
  return weight;
}

/** Loops with few turns become straight code. Needs the shape. */
export function unrollFully(fn: Fn, isSpared: (loop: Loop, turns: int) => boolean): boolean {
  const used = usedOutside(fn);
  const repair = new Repair(fn);
  let did = false;
  for (const loop of fn.loops) {
    const isVain = isIdle(loop, used);
    const counter = loop.inner.length > 0 || loop.isIrregular || (loop.head.isCold && !isVain) ? null : counterOf(loop);
    const turns = counter === null ? 0 : isVain ? 1 : turnsOf(fn, counter, 32);
    if (turns === 0) continue;
    const left = weightOfLoop(loop) - Math.max(weightOfKnown(loop), 3);
    if (left * (turns - 1) > MOST_UNROLLED || (!isVain && isSpared(loop, turns))) continue;
    for (let k = 1; k < turns; k++) {
      const latch = peel(fn, loop, used, repair).latch;
      forgetEdge(latch, counter!.exit);
      latch.succ = [loop.head];
      latch.end.op = Op.Jump;
      latch.end.n = 0;
    }
    goOnly(loop.head.pred[1], counter!.exit);
    did = true;
  }
  if (did) repair.finish();
  return did;
}
