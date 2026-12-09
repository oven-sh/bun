// Rare ways that join the usual one get a copy of what follows, up to a test that the usual one can then do without.
import { i64, wrapI64 } from "dough";
import { forgetEdge, link, retarget } from "./edges.ts";
import { Block, Fn, Ins, narrowed, Op, resolved, Ty } from "./ir.ts";
import { both, compared, Known, knownOf } from "./known.ts";
import { gather } from "./loops.ts";
import { related } from "./pass.ts";
import { copyForEdge, copyWithBranch, Repair, weightOfBlock } from "./thread.ts";

const MOST_BLOCKS = 4;
const MOST_COPIED = 24;

/** The number of the only predecessor that is not cold, or -1. It does not go round. */
function usualWay(b: Block): int {
  const n = b.pred.findIndex(it => !it.isCold);
  return n < 0 || b.headsLoop || b.pred[n].order >= b.order || n !== b.pred.findLastIndex(it => !it.isCold) ? -1 : n;
}

/** What a value comes to on the usual way through the blocks. */
class Sum {
  readonly terms: Ins[] = [];
  readonly signs: int[] = [];
  number: i64 = 0n;

  constructor(
    private readonly trail: Gc<Block[]>,
    v: Ins,
  ) {
    this.add(v, 1, 5);
  }

  private add(it: Ins, sign: int, depth: int): void {
    const v = resolved(it);
    if (v.isConst) return void (this.number = wrapI64(sign > 0 ? this.number + v.imm : this.number - v.imm));
    if (v.op === Op.Phi && this.trail.includes(v.block)) return this.add(v.args[usualWay(v.block)], sign, depth);
    if (depth > 0 && (v.op === Op.Add || v.op === Op.Sub)) {
      this.add(v.a, sign, depth - 1);
      return this.add(v.b, v.op === Op.Add ? sign : 0 - sign, depth - 1);
    }
    const at = this.terms.findIndex((other, k) => other === v && this.signs[k] !== sign);
    if (at < 0) this.signs.push(sign);
    else this.signs.splice(at, 1);
    if (at < 0) this.terms.push(v);
    else this.terms.splice(at, 1);
  }

  isSame(other: Sum): boolean {
    const isIn = (v: Ins, k: int): boolean => this.terms.indexOf(v) === k && other.signs.at(other.terms.indexOf(v)) === this.signs[k];
    return this.terms.length === other.terms.length && this.terms.every((v, k) => other.terms.includes(v) && isIn(v, k));
  }
}

/** For who takes the usual way: without what is computed on it, if that cancels out. */
function valueOn(fn: Fn, trail: Gc<Block[]>, it: Ins): Ins {
  let v = it;
  while (v.op === Op.Phi && trail.includes(v.block)) v = resolved(v.args[usualWay(v.block)]);
  const sum = new Sum(trail, v);
  if (sum.terms.length === 0) return fn.const(v.ty, narrowed(v.ty, sum.number));
  return sum.terms.length === 1 && sum.signs[0] === 1 && sum.number === 0n ? sum.terms[0] : v;
}

function answerOn(fn: Fn, trail: Gc<Block[]>, c: Ins): int {
  const [x, y] = [new Sum(trail, c.a), new Sum(trail, c.b)];
  if (x.isSame(y) && narrowed(c.a.ty, wrapI64(x.number - y.number)) === 0n)
    return compared(c.x, knownOf(fn.int(0), trail[0]), knownOf(fn.int(0), trail[0]));
  const [a, b] = [valueOn(fn, trail, c.a), valueOn(fn, trail, c.b)];
  let [p, q]: [Known, Known] = [knownOf(a, c.block), knownOf(b, c.block)];
  for (const at of trail) {
    const from = at.pred[usualWay(at)];
    // What is made on the way has not been looked at ahead of it.
    if (!trail.includes(a.block)) p = both(a.ty, p, knownOf(a, from, at));
    if (!trail.includes(b.block)) q = both(b.ty, q, knownOf(b, from, at));
    const answer = trail.includes(a.block) || trail.includes(b.block) ? -1 : related(c.x, a, b, from, at);
    if (answer >= 0) return answer;
  }
  return compared(c.x, p, q);
}

/** The blocks from where it has to begin up to `b`, which ends in a branch. */
export function findTrail(fn: Fn, b: Block): Gc<Block[]> | null {
  const c = b.end.a;
  if (c.op !== Op.Cmp || !c.a.isInt || b.isCold || b.succ[0].isCold === b.succ[1].isCold || b.frequency < 0.5 || fn.isSmall) return null;
  const trail: Gc<Block[]> = [];
  let weight = 0;
  for (let at = b; trail.length < MOST_BLOCKS && usualWay(at) >= 0; at = at.pred[usualWay(at)]) {
    weight += weightOfBlock(at, MOST_COPIED);
    if (weight > MOST_COPIED || at.end.op === Op.Switch) return null;
    trail.unshift(at);
    if (at.pred.length > 1 && answerOn(fn, trail, c) === (b.succ[0].isCold ? 0 : 1)) return trail;
  }
  return null;
}

function copyWithJump(fn: Fn, from: Block, b: Block, used: Uint8Array, repair: Repair): Block {
  const [map, to] = [new Map<Ins, Ins>(), b.succ[0]];
  const copy = copyForEdge(fn, from, b, map);
  copy.append(fn.make(Op.Jump, Ty.Void));
  for (const [v, twin] of map) if (used[v.id] === 1) repair.add(v, twin, copy);
  const n = to.pred.indexOf(b);
  for (const phi of to.phis) phi.args.push(map.get(phi.args[n]) ?? phi.args[n]);
  link(copy, to);
  forgetEdge(from, b);
  retarget(fn, from, b, copy);
  copy.pred.push(from);
  return copy;
}

export function takeTrails(fn: Fn, all: Gc<Block[]>[], used: Uint8Array, repair: Repair): boolean {
  let did = false;
  for (const trail of all) {
    if (trail.some((b, k) => b.order < 0 || b.succ.length === 0 || usualWay(b) < 0 || (k > 0 && !b.pred.includes(trail[k - 1])))) continue;
    if (trail.some(b => new Set(b.pred).size < b.pred.length || new Set(b.succ).size < b.succ.length)) continue;
    for (const b of trail) {
      const rare = b.pred.filter(it => it.isCold);
      if (rare.length === 0) continue;
      const from = rare.length === 1 ? rare[0] : gather(fn, b, rare);
      from.isCold = true;
      (b.succ.length === 1 ? copyWithJump(fn, from, b, used, repair) : copyWithBranch(fn, from, b, used, repair)).isCold = true;
      did = true;
    }
  }
  return did;
}
