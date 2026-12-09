// What has just been stored is handed on to a load that lies within it. Any other load waits until it has arrived.
import { i64, int, wrapI64 } from "dough";
import { rootOf } from "./alias.ts";
import { Block, Ins, Loop, Op, resolvedSoFar, sizeOf } from "./ir.ts";
import { stepOf } from "./loops.ts";

const DEPTH = 6;
const MOST_STORES = 48;
const BLOCKS_AHEAD = 4;
/** In bytes: what a loop with few turns gets to */
const REACH: i64 = 128n;

/** The distance between two addresses in the first turn. It is a guess: that anything wraps around is not reckoned with. */
class Distance {
  readonly terms = new Map<Ins, i64>();
  offset: i64 = 0n;

  constructor(readonly loop: Loop) {}

  add(of: Ins, factor: i64, depth: int = DEPTH): void {
    const v = resolvedSoFar(of);
    if (v.isConst) this.offset = wrapI64(this.offset + v.imm * factor);
    else if (v.op === Op.Phi && v.block === this.loop.head) this.add(v.args[0], factor, depth);
    else if (depth > 0 && (v.op === Op.Zext || v.op === Op.Sext || v.op === Op.Trunc)) this.add(v.a, factor, depth - 1);
    else if (depth > 0 && v.op === Op.Shl && v.b.isConst && v.b.imm < 16n) this.add(v.a, wrapI64(factor << v.b.imm), depth - 1);
    else if (depth > 0 && v.op === Op.Mul && v.b.isConst) this.add(v.a, wrapI64(factor * v.b.imm), depth - 1);
    else if (depth > 0 && (v.op === Op.Add || v.op === Op.Sub)) {
      this.add(v.a, factor, depth - 1);
      this.add(v.b, v.op === Op.Add ? factor : wrapI64(-factor), depth - 1);
    } else this.terms.set(v, wrapI64((this.terms.get(v) ?? 0n) + factor));
  }

  get left(): Ins[] {
    return [...this.terms.keys()].filter(v => this.terms.get(v)! !== 0n);
  }

  /** It leads from one row of a table to another. */
  isOfRows(v: Ins): boolean {
    if (v.op !== Op.Phi || !v.block.headsLoop) return v.op === Op.Mul;
    const step = wrapI64(stepOf(v) * this.terms.get(v)!);
    return step === 0n || step >= REACH / 2n || step <= -REACH / 2n;
  }
}

function between(loop: Loop, load: Ins, store: Ins): Distance {
  const it = new Distance(loop);
  it.offset = store.imm - load.imm;
  it.add(store.a, 1n);
  it.add(load.a, -1n);
  return it;
}

function storesAround(loop: Loop): Ins[] {
  const [blocks, all]: [Block[], Ins[]] = [[], []];
  for (let b = loop.head.pred[0], k = 0; loop.outer === null && k < BLOCKS_AHEAD && b.loop === null && b.order > 0; b = b.idom, k++)
    blocks.push(b);
  for (const b of loop.outer?.blocks ?? blocks)
    for (let i = b.isCold || b.loop !== loop.outer ? null : b.first; i !== null && all.length < MOST_STORES; i = i.next)
      if (i.op === Op.Store) all.push(i);
  // These may come to be one.
  const isBeside = (x: Ins, y: Ins): boolean => x.a === y.a && x.block === y.block && x.imm + i64(sizeOf(x.x)) === y.imm;
  return all.filter(x => !all.some(y => isBeside(x, y) || isBeside(y, x)));
}

function isReached(loop: Loop, load: Ins, store: Ins, goesUp: boolean): boolean {
  const it = between(loop, load, store);
  if (it.left.length > 0) return rootOf(load.a) === rootOf(store.a) && !it.left.some(v => it.isOfRows(v));
  return goesUp ? it.offset > -i64(sizeOf(store.x)) && it.offset < REACH : it.offset < i64(sizeOf(load.x)) && it.offset > -REACH;
}

/** What the loop has stored when it last ran begins elsewhere. */
function isShifted(loop: Loop, load: Ins, store: Ins): boolean {
  const [it, outer, start] = [between(loop, load, store), loop.outer, new Distance(loop)];
  if (outer === null || it.left.length > 0 || it.offset >= REACH || it.offset <= -REACH) return false;
  start.add(load.a, 1n);
  const moving = start.left.filter(v => outer.has(v.block));
  if (moving.some(v => v === rootOf(load.a) || start.isOfRows(v))) return false;
  return moving.length > 0 || (it.offset & 15n) !== 0n;
}

/** `strideAt`: of the accesses, which are those of the loop. */
export function waitsForStores(loop: Loop, accesses: Ins[], strideAt: (i: Ins) => i64): boolean {
  const moving = accesses.filter(i => strideAt(i) !== 0n);
  const loads = moving.filter(i => i.op === Op.Load);
  if (loads.some(i => moving.some(it => it.op === Op.Store && isShifted(loop, i, it)))) return true;
  return loads.length > 0 && storesAround(loop).some(it => loads.some(i => isReached(loop, i, it, strideAt(i) > 0n)));
}
