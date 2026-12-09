// One walk over the function that applies the rules, numbers values, removes loads and folds branches.
import { findWide } from "./wide.ts";
import { clz64, i64, wrapI64, wrapU64 } from "dough";
import { choiceByPlace } from "./tables.ts";
import { takeFromWays } from "./again.ts";
import { findEscapes } from "./alias.ts";
import { forgetEdge, goOnly } from "./edges.ts";
import {
  Block,
  Cc,
  drop,
  fits32,
  Fl,
  Fn,
  Ins,
  mapOperands,
  narrowed,
  Op,
  replace,
  resolved,
  resolveOperands,
  Ty,
  insertBefore,
} from "./ir.ts";
import {
  anyOf,
  between,
  both,
  compared,
  either,
  given,
  Known,
  knownOf,
  maskOf,
  mostOf,
  leastOf,
  SWAPPED,
  betweenU,
  infer,
  inferWith,
  lowBits,
  withBits,
} from "./known.ts";
import { numberIn, spanOf } from "./spans.ts";
import { Memory } from "./memory.ts";
import { estimate, findLoops, order, RARELY, sweep } from "./order.ts";
import { decided, Pass, related, Walk } from "./pass.ts";
import { merge, passOn } from "./flow.ts";
import { fold, refineSelect } from "./rules.ts";
import { expectSomething, Repair, Shortcut, takeShortcuts, usedElsewhere, warmWayOn } from "./thread.ts";
import { Outcomes } from "./twice.ts";
import { findTrail, takeTrails } from "./trails.ts";
import { World } from "./world.ts";

const UNREACHED = -1;

const FAR: i64 = 0x100000000n;

const MOST_JOINS = 16;

/** Joins that only hand round among themselves what has come from one place */
function isAllFrom(only: Ins, phi: Ins, seen: Ins[]): boolean {
  if (seen.push(phi) > MOST_JOINS) return false;
  return phi.args.map(resolved).every(v => v === only || seen.includes(v) || (v.op === Op.Phi && isAllFrom(only, v, seen)));
}

class Simplifier extends Pass {
  readonly memory: Memory;
  readonly shortcuts: Shortcut[] = [];
  readonly trails: Gc<Block[]>[] = [];
  hasCutEdges = false;
  /** Where it matters. */
  hasCutWarmly = false;
  private readonly constants = new Map<int, Ins>();

  constructor(world: World, fn: Fn, walk: Walk) {
    super(world, fn, walk);
    this.memory = new Memory(this);
  }

  fold(i: Ins): Ins {
    return fold(this, i);
  }

  /** What a test has shown it to be. */
  private operand(v: Ins): Ins {
    v = resolved(v);
    const answer = v.block === this.block ? -1 : decided(v, this.block, null);
    if (answer < 0 && (v.facts === null || !v.isInt || !this.known(v).isOne)) return v;
    v.uses--;
    this.changes++;
    return this.fn.const(v.ty, answer < 0 ? this.known(v).low : i64(answer));
  }

  /** There is one load of it, at the entry. */
  private constant(load: Ins): Ins {
    const key = this.fn.float(Op.Global, Ty.I64, load.a.x, load.a.imm + load.imm).id * 16 + load.x;
    if (!this.constants.has(key))
      this.constants.set(key, load.block.order === 0 ? load : insertBefore(this.fn.entry.end, this.fn.clone(load)));
    return this.constants.get(key)!;
  }

  private readonly outcomes = new Outcomes(this.fn);

  private visit(i: Ins): void {
    this.cursor = i;
    const [address, offset] = [i.a, i.imm];
    mapOperands(i, v => this.operand(v));
    let it = i.op === Op.Add && i.isInt ? this.pushIn(i) : i;
    if (it === i) it = this.settle(i);
    if (it === i && this.fn.isWhole && (it = takeFromWays(this, i)) !== i) return this.standFor(i, it);
    if (it === i && (i.op === Op.Load || i.op === Op.Store)) {
      if (resolved(address) !== i.a || offset !== i.imm) this.memory.note(i);
      if (i.op === Op.Load)
        it =
          i.a.op === Op.Global && (i.fl & (Fl.Fixed | Fl.Safe | Fl.Volatile)) === (Fl.Fixed | Fl.Safe)
            ? this.constant(i)
            : this.memory.valueOf(i);
      else if (this.memory.changesNothing(i)) return drop(i);
    }
    if (it !== i) {
      replace(i, it);
      this.changes++;
    } else if (i.op === Op.Select && i.isInt) refineSelect(this, i);
  }

  /** Who computes the same further down gets the phi. */
  private standFor(i: Ins, phi: Ins): void {
    const ghost = this.fn.clone(i);
    this.inferPhi(phi);
    replace(i, (ghost.to = phi));
    this.number(ghost);
    this.changes++;
  }

  /** The same operation on all ways is done once, behind them. */
  private pullOut(phi: Ins): Ins {
    const first = phi.args[0];
    const isUnary = first.op === Op.Zext || first.op === Op.Sext || first.op === Op.I2F || first.op === Op.Bitcast;
    if (!isUnary && !(first.op >= Op.Add && first.op <= Op.Sar && first.b.isConst && !first.mayTrap)) return phi;
    if (!phi.args.every(v => v.op === first.op && v.uses === 1 && v.a.ty === first.a.ty && (isUnary || v.b === first.b))) return phi;
    const inner = this.fn.phi(phi.block, first.a.ty);
    let fl = first.fl;
    for (const v of phi.args) {
      inner.args.push(resolved(v.a));
      v.a.uses++;
      fl &= v.fl;
    }
    this.cursor = phi.block.first!;
    const i = isUnary ? this.fn.make1(first.op, phi.ty, inner) : this.fn.make2(first.op, phi.ty, inner, first.b);
    i.fl = fl;
    this.inferPhi(inner);
    return this.value(i);
  }

  /** A number that is added behind the ways is added on them, if it meets others there. */
  private pushIn(i: Ins): Ins {
    const [phi, b] = [i.a, i.block];
    if (phi.op !== Op.Phi || phi.block !== b || phi.uses > 1 || !i.b.isConst || b.pred.some(it => it.order >= b.order)) return i;
    const meets = (v: Ins): boolean => v.op === Op.Add && v.b.isConst && v.uses === 1 && v.to === v;
    let [gain, others] = [0.0, 0];
    phi.args.forEach((v, k) => {
      if (meets(v) && narrowed(i.ty, wrapI64(v.b.imm + i.b.imm)) === 0n) gain += v.block.frequency;
      else if (!meets(v) && !v.isConst) [gain, others] = [gain - b.pred[k].frequency, others + 1];
    });
    if (gain <= 0 || others > 1) return i;
    const it = this.fn.phi(b, i.ty);
    phi.args.forEach((v, k) => {
      const from = meets(v) ? resolved(v.a) : resolved(v);
      const number = this.fn.const(i.ty, narrowed(i.ty, wrapI64(i.b.imm + (v.isConst ? v.imm : meets(v) ? v.b.imm : 0n))));
      it.args.push(v.isConst ? number : number.is(0n) ? from : insertBefore(b.pred[k].end, this.fn.make2(Op.Add, i.ty, from, number)));
      it.args[k].uses++;
    });
    this.inferPhi(it);
    return it;
  }

  /** What follows a counter at a distance is not counted by itself. */
  private follow(phi: Ins): Ins {
    const isAhead = (v: Ins): boolean => v.op === Op.Add && v.b.isConst;
    const from = (v: Ins): Ins | null => (v.isConst ? null : isAhead(v) ? resolved(v.a) : v);
    const by = (v: Ins): i64 => (v.isConst ? v.imm : isAhead(v) ? v.b.imm : 0n);
    const lead = from(phi.args[1]);
    if (lead === null || lead === phi || lead.op !== Op.Phi || lead.block !== phi.block || !phi.isInt) return phi;
    const [first, next] = [resolved(lead.args[0]), resolved(lead.args[1])];
    const all = [phi.args[0], phi.args[1], first, next];
    if (!isAhead(next) || from(next) !== lead || from(first) !== from(all[0]) || !all.every(v => fits32(by(v)))) return phi;
    if (by(all[0]) - by(first) !== by(all[1]) - by(next) || knownOf(first, phi.block.pred[0]).high >= 0x10000000000n) return phi;
    this.inferPhi(lead);
    this.cursor = phi.block.first!;
    const i = this.fn.make2(Op.Add, phi.ty, lead, this.fn.const(phi.ty, by(all[0]) - by(first)));
    i.fl = fits32(by(all[0]) - by(first)) && all.every(v => !isAhead(v) || (v.fl & Fl.Fits) !== 0) ? Fl.Fits : 0;
    return this.value(i);
  }

  /** If `seen` do not exceed it, nor does `v`. */
  private staysWithin(v: Ins, most: u64, seen: Ins[]): boolean {
    v = resolved(v);
    if (seen.includes(v) || (v.floats || v.known !== null ? knownOf(v, v.block) : infer(v, v.block)).highU <= most) return true;
    if (seen.length > 12) return false;
    seen.push(v);
    if (v.op === Op.Phi) return v.args.every(it => this.staysWithin(it, most, seen));
    if (v.op === Op.Select) return this.staysWithin(v.b, most, seen) && this.staysWithin(v.c, most, seen);
    if (v.op === Op.Or || v.op === Op.Xor) return this.staysWithin(v.a, most, seen) && this.staysWithin(v.b, most, seen);
    return (v.op === Op.Zext || v.op === Op.Trunc || v.op === Op.Shr) && this.staysWithin(v.a, most, seen);
  }

  /** What is small at first and only gets small values stays small. */
  private bounded(phi: Ins, next: Ins, start: Known): Known {
    const told = next.known ?? anyOf(phi.ty);
    const shrinks =
      next.op === Op.Shr || next.op === Op.Sar || ((next.op === Op.Div || next.op === Op.UDiv) && next.b.isConst && next.b.imm > 0n);
    if (shrinks && resolved(next.a) === phi && start.low >= 0n) return between(phi.ty, 0n, start.high);
    if (next.op !== Op.Phi && next.op !== Op.Select && next.op !== Op.Or && next.op !== Op.Xor) return told;
    for (const bits of [1, 8, 16, 31, 32]) {
      const most = lowBits(bits);
      if (told.highU <= most) break;
      if (start.highU <= most && this.staysWithin(next, most, [phi])) return betweenU(phi.ty, 0n, most);
    }
    return told;
  }

  /** A variable that only counts in one direction stays on its side of where it starts. */
  private counted(phi: Ins, next: Ins, start: Known, latch: Block): Known {
    if (next.op !== Op.Add || resolved(next.a) !== phi || !next.b.isConst) return this.bounded(phi, next, start);
    const ty = phi.ty;
    const multiples = withBits(ty, lowBits(Math.min(start.alignment, knownOf(next.b, latch).alignment)) & maskOf(ty), 0n);
    return both(ty, multiples, this.countedBy(phi, next, start, latch));
  }

  private countedBy(phi: Ins, next: Ins, start: Known, latch: Block): Known {
    const [ty, goesUp] = [phi.ty, next.b.imm > 0n];
    let k = anyOf(ty);
    let fits = (next.fl & Fl.Fits) !== 0;
    const test = resolved(latch.end.a);
    if (latch.end.op === Op.Branch && test.op === Op.Cmp && test.a.ty === ty) {
      const [a, b] = [resolved(test.a), resolved(test.b)];
      const holds = latch.succ[0] === phi.block ? test.x : test.x ^ 1;
      const [cc, limit] = [a === next ? holds : SWAPPED[holds], a === next ? b : a];
      if (a === phi && holds === Cc.Ne && b.isConst && goesUp && start.low >= 0n && start.high <= b.imm && b.imm <= mostOf(ty) - next.b.imm)
        if (next.b.imm === 1n || (start.isOne && (b.imm - start.low) % next.b.imm === 0n)) return between(ty, start.low, b.imm);
      if ((a === next || b === next) && limit.block.dominates(phi.block) && limit.block !== phi.block) {
        const end = knownOf(limit, phi.block);
        const hits =
          next.b.imm === 1n || (goesUp && start.isOne && end.isOne && start.low >= 0n && wrapI64(end.low - start.low) % next.b.imm === 0n);
        if (cc === Cc.Ne && hits && start.high < end.low) return between(ty, start.low, end.high - next.b.imm);
        k = given(ty, cc, k, end);
        if (goesUp && cc === Cc.B && k.low >= 0n) return either(ty, start, k);
        fits ||= goesUp
          ? k.high <= mostOf(ty) - next.b.imm && start.high <= mostOf(ty) - next.b.imm
          : k.low >= leastOf(ty) - next.b.imm && start.low >= leastOf(ty) - next.b.imm;
      }
    }
    return fits ? both(ty, k, goesUp ? between(ty, start.low, mostOf(ty)) : between(ty, leastOf(ty), start.high)) : k;
  }

  /** A counter that cannot get far tells how far the others get. */
  private boundCounters(b: Block): void {
    const back = b.pred[0].order >= b.order ? 0 : 1;
    const isNear = (v: i64, bits: i64): boolean => v >> bits === 0n || v >> bits === -1n;
    const stepOf = (phi: Ins): i64 => {
      const next = phi.op === Op.Phi ? phi.args[back] : phi;
      return next.op === Op.Add && next !== phi && resolved(next.a) === phi && next.b.isConst && isNear(next.b.imm, 20n) ? next.b.imm : 0n;
    };
    let turns: i64 = -1n;
    for (const phi of b.phis) {
      const [step, k] = [stepOf(phi), phi.known];
      if (step === 0n || k === null || !isNear(k.low, phi.ty === Ty.I32 ? 30n : 48n) || !isNear(k.high, phi.ty === Ty.I32 ? 30n : 48n))
        continue;
      const most = (k.high - k.low) / (step < 0n ? -step : step);
      if (turns < 0n || most < turns) turns = most;
    }
    for (const phi of turns < 0n ? [] : b.phis) {
      const step = phi.op === Op.Phi && phi.isInt ? this.addedTo(phi, phi.args[back], 6) : null;
      const bits = i64(clz64(wrapU64(turns) | 1n) - 4);
      if (step === null || !isNear(step.low, bits) || !isNear(step.high, bits)) continue;
      const start = knownOf(phi.args[1 - back], b.pred[1 - back], b);
      if (!isNear(start.low, 60n) || !isNear(start.high, 60n)) continue;
      const any = either(Ty.I64, step, between(Ty.I64, 0n, 0n));
      const [low, high] = [start.low + turns * any.low, start.high + turns * any.high];
      if (low >= leastOf(phi.ty) && high <= mostOf(phi.ty)) phi.known = both(phi.ty, phi.known!, between(phi.ty, low, high));
    }
  }

  /** By how much `v` is more than the phi in the same turn, if nothing overflows. */
  private addedTo(phi: Ins, it: Ins, depth: int): Known | null {
    const v = resolved(it);
    if (v === phi) return between(Ty.I64, 0n, 0n);
    if (depth === 0 || v.ty !== phi.ty) return null;
    if (v.op === Op.Select || (v.op === Op.Phi && !v.block.headsLoop)) {
      let all: Known | null = null;
      for (const one of v.op === Op.Phi ? v.args.slice() : [v.b, v.c]) {
        const added = this.addedTo(phi, one, depth - 1);
        if (added === null) return null;
        all = all === null ? added : either(Ty.I64, all, added);
      }
      return all;
    }
    if (v.op !== Op.Add && v.op !== Op.Sub) return null;
    const first = this.addedTo(phi, v.a, depth - 1);
    const before = first ?? (v.op === Op.Add ? this.addedTo(phi, v.b, depth - 1) : null);
    const more = knownOf(resolved(first === null ? v.a : v.b), v.block);
    if (before === null || more.low < -FAR || more.high > FAR) return null;
    return v.op === Op.Add
      ? between(Ty.I64, before.low + more.low, before.high + more.high)
      : between(Ty.I64, before.low - more.high, before.high - more.low);
  }

  private inferPhi(phi: Ins): void {
    if (!phi.isInt) return;
    const b = phi.block;
    let k: Known | null = null;
    for (let n = 0; n < b.pred.length; n++) {
      const v = phi.args[n];
      if (b.pred[n].order >= b.order || v.op === Op.Undef) continue;
      const it = knownOf(v, b.pred[n], b);
      k = k === null ? it : either(phi.ty, k, it);
    }
    const start = k ?? anyOf(phi.ty);
    k = start;
    for (let n = 0; n < b.pred.length; n++)
      if (b.pred[n].order >= b.order && phi.args[n] !== phi) k = either(phi.ty, k, this.counted(phi, phi.args[n], start, b.pred[n]));
    phi.known = b.headsLoop ? narrower(phi, k) : k;
    this.settleUnset(phi);
  }

  /** What has not been set could be anything, but what is known has to hold of it from now on. */
  private settleUnset(phi: Ins): void {
    const k = phi.known!;
    if (!phi.args.some(v => v.op === Op.Undef) || isAny(phi.ty, k)) return;
    const it = [i64(0), k.low, k.high, narrowed(phi.ty, wrapI64(k.ones))].find(v => k.has(phi.ty, v));
    if (it === undefined) phi.known = anyOf(phi.ty);
    else mapOperands(phi, v => (v.op === Op.Undef ? this.fn.const(phi.ty, it) : v));
  }

  /** Of all that comes to it, also by way of others. What has not been set is taken for zero. */
  private arriving(phi: Ins, seen: Ins[]): Known | null {
    let all: Known | null = null;
    seen.push(phi);
    for (let n = 0; n < phi.args.length; n++) {
      const v = resolved(phi.args[n]);
      if (seen.includes(v)) continue;
      const there = v.op === Op.Undef ? between(phi.ty, 0n, 0n) : knownOf(v, phi.block.pred[n], phi.block);
      const isOpen = there.low === leastOf(v.ty) && there.high === mostOf(v.ty);
      const k = v.op === Op.Phi && seen.length < 8 && isOpen ? this.arriving(v, seen) : there;
      if (k !== null) all = all === null ? k : either(phi.ty, all, k);
    }
    return all;
  }

  /** What has been tested in a turn holds when the next begins. */
  private lookBack(b: Block): void {
    for (const phi of b.phis) {
      const seen: Ins[] = [];
      const k = phi.op === Op.Phi && phi.isInt ? this.arriving(phi, seen) : null;
      if (k === null || isAny(phi.ty, k)) continue;
      phi.known = narrower(phi, k);
      for (const it of seen) mapOperands(it, v => (resolved(v).op === Op.Undef ? this.fn.const(it.ty, 0n) : v));
    }
  }

  private visitPhi(phi: Ins, seen: int): void {
    resolveOperands(phi);
    const b = phi.block;
    let only: Ins | null = null;
    let [isSame, hasUndef] = [true, false];
    const differ = phi.args.some(v => v !== phi.args[0]);
    for (let n = 0; n < phi.args.length; n++) {
      let v = phi.args[n];
      if (differ && v.facts !== null && v.isInt && b.pred[n].order < b.order && knownOf(v, b.pred[n], b).isOne)
        phi.args[n] = v = this.fn.const(v.ty, knownOf(v, b.pred[n], b).low);
      else if (
        v.op === Op.Cmp &&
        b.pred[n].end.op === Op.Branch &&
        resolved(b.pred[n].end.a) === v &&
        b.pred[n].succ[0] !== b.pred[n].succ[1]
      )
        phi.args[n] = v = this.fn.int(b.pred[n].succ[0] === b ? 1 : 0);
      if (v.op === Op.Undef) hasUndef = true;
      else if (v !== phi && only !== v) {
        isSame &&= only === null;
        only = v;
      }
    }
    let it = phi;
    if (isSame && (only === null || (only.block.order < b.order && (!hasUndef || only.block.dominates(b)))))
      it = only ?? this.fn.undef(phi.ty);
    else {
      for (let k = Math.max(seen - 24, 0); k < seen && it === phi; k++) {
        const other = b.phis[k];
        if (
          other.op === Op.Phi &&
          other.ty === phi.ty &&
          other.args.every((v, n) => v === phi.args[n] || (v === other && phi.args[n] === phi))
        )
          it = other;
      }
      if (it === phi && only?.op === Op.Phi && b.pred[0].order < b.order && phi.args[0].op !== Op.Undef && isAllFrom(phi.args[0], phi, []))
        it = phi.args[0];
      if (it === phi) it = this.outcomes.number(phi);
      if (it === phi) it = this.pullOut(phi);
      if (it === phi && b.pred.length === 2 && b.pred[1].order >= b.order && b.pred[0].order < b.order) it = this.follow(phi);
    }
    if (it === phi) {
      this.inferPhi(phi);
      if (!phi.isInt || !phi.known!.isOne) return;
      it = this.fn.const(phi.ty, phi.known!.low);
    }
    replace(phi, it);
    this.changes++;
  }

  private cut(b: Block, to: Block): void {
    if (!b.isCold && to.isCold && this.fn.entered < 0 && !this.fn.isStencil) warmWayOn(to);
    goOnly(b, to);
    this.hasCutEdges = true;
    this.hasCutWarmly ||= !b.isCold;
    this.changes++;
  }

  /** On the way to `to`. */
  private teach(b: Block, to: Block, learn: (at: Block, before: Block | null) => void): void {
    if (to.pred.length === 1) learn(to, null);
    else learn(b, to);
  }

  private endBranch(b: Block): void {
    const c = b.end.a;
    if (c.floats) return this.cut(b, b.succ[c.is(0n) || c.op === Op.Undef ? 1 : 0]);
    for (let k = 0; k < 2; k++) {
      if (b.succ[k].first!.op !== Op.Unreachable) continue;
      this.learn(c, k === 1, b, null);
      return this.cut(b, b.succ[1 - k]);
    }
    if (c.op === Op.Cmp && c.x === Cc.Eq && c.b.is(0n) && c.a.op === Op.Overflows) {
      this.setA(b.end, c.a);
      b.succ.reverse();
      b.chance = 1 - b.chance;
    } else if (c.op === Op.Cmp && c.x === Cc.Ne && c.b.is(0n) && c.a.op === Op.Overflows) this.setA(b.end, c.a);
    expectSomething(this.fn, b, c);
    for (let k = 0; k < 2; k++) this.teach(b, b.succ[k], (at, before) => this.learn(b.end.a, k === 0, at, before));
    for (const to of b.succ) if (to.pred.length === 1 && !to.isCold) this.lookBehind(b, to);
  }

  private endSwitch(b: Block): void {
    if (b.end.a.op === Op.Lookup) this.setA(b.end, choiceByPlace(this.fn, b));
    const [v, cases] = [b.end.a, this.fn.switches[b.end.y]];
    if (v.isConst || v.op === Op.Undef) return this.cut(b, cases.targetOf(v.imm));
    if (v.op === Op.Slot && cases.low.every(it => it >= 0n) && cases.high.every(it => it < 4096n)) return this.cut(b, cases.otherwise);
    const k = this.known(v);
    const isWeighed = cases.chances.length > 0;
    let kept = 0;
    let covered: i64 = k.low;
    for (let n = 0; n < cases.to.length; n++) {
      const [low, high] = [cases.low[n] < k.low ? k.low : cases.low[n], cases.high[n] > k.high ? k.high : cases.high[n]];
      if (low > high || (low === high && (!k.has(v.ty, low) || related(Cc.Ne, v, this.fn.const(v.ty, low), b, null) === 1))) continue;
      if (low === covered && high < mostOf(v.ty)) covered = high + 1n;
      if (cases.to[n] === cases.otherwise) continue;
      const joins = kept > 0 && cases.to[kept - 1] === cases.to[n] && cases.high[kept - 1] + 1n === low;
      if (isWeighed) cases.chances[joins ? kept - 1 : kept] = cases.chances[n] + (joins ? cases.chances[kept - 1] : 0);
      if (!joins) cases.low[kept] = low;
      if (!joins) cases.to[kept++] = cases.to[n];
      cases.high[kept - 1] = high;
    }
    cases.low.length = cases.high.length = cases.to.length = kept;
    if (isWeighed) cases.chances.length = kept;
    if (covered > k.high && kept > 0 && cases.otherwise.first!.op !== Op.Unreachable && !this.isCaseOfOtherwise(b, k)) {
      const nowhere = this.fn.newBlock();
      nowhere.append(this.fn.make(Op.Unreachable, Ty.Void));
      nowhere.pred.push(b);
      nowhere.order = b.order;
      this.added.push(nowhere);
      b.succ.push(nowhere);
      cases.otherwise = nowhere;
    }
    const epoch = ++this.fn.epoch;
    cases.otherwise.mark = epoch;
    for (const to of cases.to) to.mark = epoch;
    if (b.succ.some(s => s.mark !== epoch)) {
      for (const s of b.succ) if (s.mark !== epoch) forgetEdge(b, s);
      b.succ = b.succ.filter(s => s.mark === epoch);
      this.hasCutEdges = true;
    }
    const isOpen = cases.otherwise.first!.op !== Op.Unreachable;
    if (kept === 0) return this.cut(b, cases.otherwise);
    if (!isOpen && b.succ.length === 2) return this.cut(b, cases.to[0]);
    if (kept === 1) return this.branchInstead(b);
    for (let n = 0; n < kept; n++) {
      const to = cases.to[n];
      if (cases.to.indexOf(to) === n && cases.to.lastIndexOf(to) === n)
        this.teach(b, to, (at, before) => this.narrow(v, both(v.ty, k, between(v.ty, cases.low[n], cases.high[n])), at, before, 2));
    }
  }

  private isCaseOfOtherwise(b: Block, k: Known): boolean {
    const cases = this.fn.switches[b.end.y];
    return (
      cases.low[0] > k.low ||
      cases.high[cases.high.length - 1] < k.high ||
      cases.low.some((low, n) => n > 0 && cases.high[n - 1] + 1n !== low)
    );
  }

  private branchInstead(b: Block): void {
    const [end, cases] = [b.end, this.fn.switches[b.end.y]];
    this.cursor = end;
    const [low, high] = [cases.low[0], cases.high[0]];
    const test =
      low === high ? this.cmpK(Cc.Eq, end.a, low) : this.bin(Op.And, this.cmpK(Cc.Ge, end.a, low), this.cmpK(Cc.Le, end.a, high));
    this.change(end, Op.Branch, test, null);
    if (b.succ[0] !== cases.to[0]) b.chance = 1 - b.chance;
    if (cases.chances.length > 0) b.chance = Math.min(Math.max(cases.chances[0], RARELY), 1 - RARELY);
    b.isChanceTold ||= cases.chances.length > 0;
    b.succ = [cases.to[0], cases.otherwise];
    this.changes++;
  }

  /** What an integer in block `b`, or in the one that is being visited, is for who comes from predecessor number `n` of `b`. */
  private comingFrom(v: Ins, b: Block, n: int, depth: int): Known {
    const from = b.pred[n];
    if (v.block !== b && v.block !== this.block) {
      const answer = decided(v, from, b);
      return knownOf(answer < 0 ? v : this.fn.int(answer), from, b);
    }
    if (v.op === Op.Phi) return knownOf(resolved(v.args[n]), from, b);
    if (v.op === Op.Cmp && (v.x === Cc.Ord || v.x === Cc.Unord) && !v.a.isInt) return this.orderFrom(v, b, n);
    if (depth === 0 || !v.isPure || !v.a.isInt) return this.known(v);
    if (v.op !== Op.Cmp) return inferWith(v, o => this.comingFrom(o, b, n, depth - 1));
    const [x, y] = [this.broughtFor(v.a, b, n), this.broughtFor(v.b, b, n)];
    let answer =
      x === y && x !== null
        ? compared(v.x, this.known(this.fn.int(0)), this.known(this.fn.int(0)))
        : compared(v.x, this.comingFrom(v.a, b, n, depth - 1), this.comingFrom(v.b, b, n, depth - 1));
    if (answer < 0 && x !== null && y !== null) answer = related(v.x, x, y, from, b);
    if (answer < 0) {
      const narrow = (o: Ins, w: Ins | null): Ins | null =>
        w === null ? (o.op === Op.Zext ? this.broughtFor(o.a, b, n) : null) : w.op === Op.Zext ? resolved(w.a) : null;
      const [p, q] = [narrow(v.a, x), narrow(v.b, y)];
      if (p !== null && q !== null) answer = related(v.x >= Cc.Lt && v.x <= Cc.Gt ? v.x + 4 : v.x, p, q, from, b);
    }
    return answer < 0 ? this.known(v) : this.known(this.fn.int(answer));
  }

  private orderFrom(c: Ins, b: Block, n: int): Known {
    const all = [this.broughtFor(c.a, b, n), this.broughtFor(c.b, b, n)];
    if (all.some(v => v?.op === Op.FConst && numberIn(v) !== numberIn(v))) return this.known(this.fn.int(c.x === Cc.Unord ? 1 : 0));
    return all.every(v => v !== null && !spanOf(v, b.pred[n]).mayBeNaN) ? this.known(this.fn.int(c.x === Cc.Ord ? 1 : 0)) : this.known(c);
  }

  /** The value that it is going to equal. What is yet to be computed is not what it may have been the last time. */
  private broughtFor(v: Ins, b: Block, n: int): Ins | null {
    if (v.block !== b && v.block !== this.block) return v;
    if (v.op === Op.Phi) return v.block === b ? resolved(v.args[n]) : null;
    const from = v.op === Op.Trunc || (v.op === Op.Add && v.b.isConst) ? this.broughtFor(v.a, b, n) : null;
    if (from === null) return null;
    if (v.op === Op.Trunc) return from.op === Op.Zext || from.op === Op.Sext ? resolved(from.a) : null;
    return from.op === Op.Add && from.b.isConst && wrapI64(from.b.imm + v.b.imm) === 0n ? resolved(from.a) : null;
  }

  /** The branch goes by the result of a comparison, which the predecessor has made for it. */
  private bringsTest(b: Block, n: int): boolean {
    const c = b.end.a;
    const phi = c.op === Op.Cmp && c.b.is(0n) && c.x <= Cc.Ne ? c.a : c;
    if (phi.op !== Op.Phi || phi.block !== b || phi.uses > 1 || b.pred[n].succ.length > 1) return false;
    const v = resolved(phi.args[n]);
    return (v.op === Op.Cmp || v.op === Op.Overflows) && v.uses === 1 && v.block === b.pred[n];
  }

  /** The test is decided by how the block ahead has been reached. */
  private findLongerShortcuts(b: Block, via: Block): void {
    if (via.order >= b.order || via.pred.length < 2 || via.headsLoop) return;
    if (via.end.op !== Op.Branch || b.end.op !== Op.Branch || b.end.a.block !== b) return;
    via.pred.forEach((from, n) => {
      if (!from.isCold && this.comingFrom(b.end.a, via, n, 3).isOne) this.shortcuts.push(new Shortcut(from, via, via));
    });
  }

  /** Who comes back to the head only to leave the loop. */
  private findLastTurns(b: Block): void {
    const c = b.end.a;
    if (b.end.op !== Op.Branch || c.op !== Op.Cmp || c.a.op !== Op.Phi || c.a.block !== b || !c.b.isConst || b.loop!.isIrregular) return;
    b.pred.forEach((from, n) => {
      const v = resolved(c.a.args[n]);
      const to = v.isConst ? b.succ[1 - compared(c.x, this.known(v), this.known(c.b))] : b;
      if (from.order > b.order && !b.loop!.has(to)) this.shortcuts.push(new Shortcut(from, b, to));
    });
  }

  private findShortcuts(b: Block): void {
    if (b.pred.length === 1 && !b.isCold) return this.findLongerShortcuts(b, b.pred[0]);
    if (b.headsLoop) return this.findLastTurns(b);
    if (b.pred.length < 2) return;
    const v = b.end.a;
    for (let n = 0; n < b.pred.length; n++) {
      if (b.pred[n].order >= b.order) continue;
      const k = this.comingFrom(v, b, n, 4);
      if (b.end.op === Op.Branch) {
        if (k.isOne || k.lowU > 0n) this.shortcuts.push(new Shortcut(b.pred[n], b, b.succ[k.lowU > 0n ? 0 : 1]));
        else if (this.bringsTest(b, n)) this.shortcuts.push(new Shortcut(b.pred[n], b, b));
      } else if (k.isOne) this.shortcuts.push(new Shortcut(b.pred[n], b, this.fn.switches[b.end.y].targetOf(k.low)));
    }
  }

  private visitBlock(b: Block): void {
    this.block = b;
    if (b.order !== 0 && (b.idom.mark === UNREACHED || b.pred.every(from => b.dominates(from)))) {
      for (const s of b.succ) forgetEdge(b, s);
      b.succ.length = 0;
      b.mark = UNREACHED;
      return;
    }
    for (let k = 0, count = b.phis.length; k < count; k++) if (b.phis[k].op === Op.Phi) this.visitPhi(b.phis[k], k);
    if (b.phis.length > 1 && b.pred.length === 2 && b.pred[0].order >= b.order !== b.pred[1].order >= b.order) this.boundCounters(b);
    for (let i = b.first; i !== null; i = i.next) this.visit(i);
    if (b.end.op === Op.Switch) this.endSwitch(b);
    if (b.end.op === Op.Branch) this.endBranch(b);
    if (b.end.op === Op.Branch || b.end.op === Op.Switch) this.findShortcuts(b);
    const trail = b.end.op === Op.Branch && this.walk === Walk.Early ? findTrail(this.fn, b) : null;
    if (trail !== null) this.trails.push(trail);
  }

  run(): void {
    const stack: Block[] = [this.fn.entry];
    const marks: i32[] = [];
    const isOpen = new Uint8Array(this.fn.blocks.length);
    while (stack.length > 0) {
      const b = stack[stack.length - 1];
      if (isOpen[b.order] === 1) {
        stack.pop();
        this.forgetSince(marks.pop()!);
        continue;
      }
      isOpen[b.order] = 1;
      marks.push(this.mark);
      this.visitBlock(b);
      for (let k = b.kids.length - 1; k >= 0; k--) stack.push(b.kids[k]);
    }
    for (const loop of this.fn.loops) if (loop.head.mark !== UNREACHED) this.lookBack(loop.head);
  }
}

const isAny = (ty: Ty, k: Known): boolean =>
  k.low === leastOf(ty) && k.high === mostOf(ty) && k.lowU === 0n && k.highU === anyOf(ty).highU && (k.zeros | k.ones) === 0n;

function narrower(v: Ins, k: Known): Known {
  const it = v.known === null ? k : both(v.ty, v.known, k);
  return it.low > it.high || it.lowU > it.highU ? k : it;
}

/** Without what nothing leads to, and with what is new behind where it is reached from. The dominators have to wait. */
function listAnew(fn: Fn, added: Block[]): void {
  const all: Block[] = [];
  let next = 0;
  added.sort((x, y) => x.order - y.order);
  for (let k = 0; k < fn.blocks.length - added.length; k++) {
    const b = fn.blocks[k];
    if (b.mark !== UNREACHED) all.push(b);
    else b.order = -1;
    for (; next < added.length && added[next].order === k; next++) all.push(added[next]);
  }
  all.forEach((b, k) => void (b.order = k));
  fn.blocks = all;
}

/** Returns what is to be finished, if anything. */
function change(fn: Fn, shortcuts: Shortcut[], trails: Gc<Block[]>[]): Repair | null {
  if (shortcuts.length + trails.length === 0) return null;
  const [used, repair] = [usedElsewhere(fn), new Repair(fn)];
  return [takeShortcuts(fn, shortcuts, used, repair), takeTrails(fn, trails, used, repair)].includes(true) ? repair : null;
}

/** Needs the order and the uses, and leaves them as it has found them. Returns whether another walk is likely to find more. */
export function simplify(world: World, fn: Fn, walk: Walk): boolean {
  findLoops(fn);
  estimate(fn);
  findEscapes(world, fn);
  findWide(fn);
  const pass = new Simplifier(world, fn, walk);
  pass.run();
  const isReshaped = pass.hasCutEdges || pass.added.length > 0;
  if (isReshaped) listAnew(fn, pass.added);
  sweep(fn);
  const canWait = (it: Shortcut): boolean => pass.hasRounded && it.via.end.a.op === Op.Cmp && !it.via.end.a.a.isInt;
  const repair = change(
    fn,
    pass.shortcuts.filter(it => !canWait(it)),
    pass.trails,
  );
  fn.hasLimits = false;
  const isMerged = merge(fn, false);
  if (repair !== null) repair.finish();
  else if (isMerged || isReshaped) order(fn);
  if (repair === null && isMerged) sweep(fn);
  return (
    passOn(fn) ||
    pass.hasCutWarmly ||
    pass.hasRounded ||
    fn.hasLimits ||
    (repair !== null && (pass.trails.length > 0 || pass.shortcuts.some(it => !it.from.isCold)))
  );
}
