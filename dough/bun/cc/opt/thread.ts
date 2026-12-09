// Copies of blocks, and ways around tests whose outcome is known.
import { forgetEdge, link, retarget } from "./edges.ts";
import { chanceTo } from "./flow.ts";
import { Block, Cc, Fl, Fn, Ins, insertBefore, mapOperands, Op, Ty } from "./ir.ts";
import { order, RARELY, sweep } from "./order.ts";
import { promote } from "./promote.ts";

/**
 * A value that has got copies turns into a variable, which each copy sets. Until `finish`, `mark` of such a value is the epoch plus the
 * number of the variable.
 */
export class Repair {
  private readonly first: i32;

  constructor(private readonly fn: Fn) {
    this.first = fn.epoch + 1;
    fn.epoch += fn.values + 1;
  }

  private set(variable: i32, value: Ins, b: Block): void {
    insertBefore(b.end, this.fn.make1(Op.Set, Ty.Void, value)).x = variable;
  }

  /** At the end of `b`, `copy` stands for `v`. */
  add(v: Ins, copy: Ins, b: Block): void {
    if (v.mark < this.first) {
      v.mark = this.first + this.fn.variables.push(v.ty) - 1;
      v.hasCopies = true;
      this.set(v.mark - this.first, v, v.block);
    }
    this.set(v.mark - this.first, copy, b);
  }

  private get(v: Ins, ahead: Ins): Ins {
    for (; v.mark < this.first || (v.block === ahead.block && !v.hasCopies); v = v.to) if (v.to === v) return v;
    const it = insertBefore(ahead, this.fn.make(Op.Get, v.ty));
    it.x = v.mark - this.first;
    return it;
  }

  finish(): void {
    const fn = this.fn;
    order(fn);
    if (fn.variables.length > 0) {
      for (const b of fn.blocks) {
        // Blocks have been joined, so a value may be used ahead of where it is made. What was a phi stands for what has arrived.
        for (const phi of b.phis) phi.hasCopies = false;
        for (let i = b.first; i !== null; i = i.next) {
          const user = i;
          mapOperands(user, v => this.get(v, user));
          if (i.to !== i) i.to = this.get(i.to, i);
          i.hasCopies = false;
        }
      }
      for (const b of fn.blocks)
        for (const phi of b.phis) for (let k = 0; k < phi.args.length; k++) phi.args[k] = this.get(phi.args[k], b.pred[k].end);
      promote(fn);
    }
    sweep(fn);
  }
}

/** By value: one if another block or a phi uses it. */
export function usedElsewhere(fn: Fn): Uint8Array {
  const used = new Uint8Array(fn.values);
  for (const b of fn.blocks) {
    for (const phi of b.phis) for (const v of phi.args) used[v.id] = 1;
    for (let i = b.first; i !== null; i = i.next) {
      if (i.n > 0 && i.a.block !== b) used[i.a.id] = 1;
      if (i.n > 1 && i.b.block !== b) used[i.b.id] = 1;
      if (i.n > 2 && i.c.block !== b) used[i.c.id] = 1;
      const list = i.list;
      if (list !== null) for (const v of list) if (v.block !== b) used[v.id] = 1;
    }
  }
  return used;
}

/** Roughly in instructions. */
export function weightOf(i: Ins): int {
  if (
    i.op === Op.Trunc ||
    i.op === Op.Param ||
    i.op === Op.Result ||
    i.op === Op.Jump ||
    i.op === Op.Set ||
    i.op === Op.Get ||
    i.op === Op.Opaque
  )
    return 0;
  return i.op === Op.Call || i.op === Op.Tail
    ? 2 + i.args.length
    : i.op === Op.Switch
      ? 4
      : i.op === Op.Lookup
        ? 2 + (i.args.length >> 5)
        : 1;
}

export function weightOfBlock(b: Block, most: int): int {
  let weight = 0;
  for (let i = b.first; i !== null && weight <= most; i = i.next)
    weight += i.op === Op.Alloca || (i.op === Op.Insn && (i.fl & Fl.Stays) !== 0) ? 1000 : weightOf(i);
  return weight;
}

/** Of `b` but for its end, for who comes from `from`. The map gets what stands for each value. */
export function copyForEdge(fn: Fn, from: Block, b: Block, map: Map<Ins, Ins>): Block {
  const copy = fn.newBlock();
  const n = b.pred.indexOf(from);
  for (const phi of b.phis) map.set(phi, map.get(phi.args[n]) ?? phi.args[n]);
  for (let i = b.first; i !== null && i !== b.last; i = i.next) {
    if (i.op === Op.Set) continue;
    const twin = copy.append(fn.cloneForWay(i));
    mapOperands(twin, v => map.get(v) ?? v);
    map.set(i, twin);
  }
  copy.isCold = b.isCold;
  return copy;
}

/** Who comes from `from` gets a copy of `b`, which ends in a branch. */
export function copyWithBranch(fn: Fn, from: Block, b: Block, used: Uint8Array, repair: Repair): Block {
  const map = new Map<Ins, Ins>();
  const copy = copyForEdge(fn, from, b, map);
  copy.append(fn.make1(Op.Branch, Ty.Void, map.get(b.end.a) ?? b.end.a));
  copy.chance = b.chance;
  copy.isChanceTold = b.isChanceTold;
  for (const [v, twin] of map) if (used[v.id] === 1) repair.add(v, twin, copy);
  for (const to of b.succ) {
    const n = to.pred.indexOf(b);
    for (const phi of to.phis) phi.args.push(map.get(phi.args[n]) ?? phi.args[n]);
    link(copy, to);
  }
  forgetEdge(from, b);
  retarget(fn, from, b, copy);
  copy.pred.push(from);
  return copy;
}

export class Shortcut {
  constructor(
    readonly from: Block,
    readonly via: Block,
    /** Or `via`, if the test is only easier to make. */
    readonly to: Block,
  ) {}
}

const MOST_COPIED = 8;

const MOST_WARMED = 16;

/** The usual way has turned out to pass the loop by, so what has been said to be rare is the only way to it. */
function warmWayToLoop(via: Block, passed: Block): void {
  let next = via.succ[via.succ[0] === passed ? 1 : 0];
  while (!next.headsLoop && next.succ.length === 1 && next.succ[0].order > next.order) next = next.succ[0];
  if (via.isCold || next.isCold || !next.headsLoop || next.depth <= via.depth || !via.pred.every(it => it.isCold)) return;
  const way = via.pred.slice();
  for (let k = 0; k < way.length && way.length <= MOST_WARMED; k++)
    for (const from of way[k].isCold ? way[k].pred : []) if (!way.includes(from)) way.push(from);
  if (way.length > MOST_WARMED) return;
  for (const b of way) {
    for (let i = b.isCold ? b.first : null; i !== null; i = i.next) if (i.op === Op.Call) i.fl |= Fl.Usual;
    if (b.end.op === Op.Branch && (!b.isCold || b.succ.every(it => way.includes(it)))) b.chance = 0.5;
  }
}

/** What has been said to be rare has turned out to be the way on. */
export function warmWayOn(first: Block): void {
  let b = first;
  for (let k = 0; k < MOST_WARMED && b.isCold && !b.headsLoop; k++) {
    for (let i = b.first; i !== null; i = i.next) if (i.op === Op.Call) i.fl |= Fl.Usual;
    if (b.end.op !== Op.Jump && b.end.op !== Op.Branch) break;
    b = b.succ[b.end.op === Op.Jump || b.chance >= 0.5 ? 0 : 1];
  }
}

/** It has been said that what is wanted seldom exceeds what there is. Here there is nothing. */
export function expectSomething(fn: Fn, b: Block, c: Ins): void {
  if (c.op !== Op.Cmp || (c.fl & Fl.OfTwo) === 0 || !c.b.is(0n) || c.x === Cc.Lt || c.x === Cc.Ge) return;
  const way = c.x === Cc.Ne || c.x === Cc.Gt || c.x === Cc.A ? 0 : 1;
  if (b.isCold || !b.succ[way].isCold || fn.entered >= 0 || fn.isStencil) return;
  warmWayOn(b.succ[way]);
  b.chance = way === 0 ? 0.9 : 0.1;
  fn.estimateOf = -1;
}

/** Returns whether any has been taken. */
export function takeShortcuts(fn: Fn, all: Shortcut[], used: Uint8Array, repair: Repair): boolean {
  let taken = 0;
  for (const { from, via, to } of all) {
    if (
      from.order < 0 ||
      via.order < 0 ||
      !via.pred.includes(from) ||
      !(to === via || via.succ.includes(to)) ||
      via.succ.length < 2 ||
      via.pred.length < 2
    )
      continue;
    if (weightOfBlock(via, 100) > (from.isCold || (fn.isSmall && !(fn.turnsTightly && from.depth > 0)) ? 3 : MOST_COPIED)) continue;
    const back = via.pred.indexOf(from);
    if (via.phis.some(phi => phi.args[back].block === via)) continue;
    taken++;
    if (to === via) {
      copyWithBranch(fn, from, via, used, repair);
      continue;
    }
    const isRare = via.end.op === Op.Branch && via.isChanceTold && chanceTo(via, to) <= 2 * RARELY;
    if (isRare && fn.entered < 0 && from.end.op === Op.Branch && from.isChanceTold && chanceTo(from, via) < 0.5)
      from.chance = from.succ[0] === via ? RARELY : 1 - RARELY;
    const map = new Map<Ins, Ins>();
    const copy = copyForEdge(fn, from, via, map);
    copy.append(fn.make(Op.Jump, Ty.Void));
    for (const [v, twin] of map) if (used[v.id] === 1) repair.add(v, twin, copy);
    const n = to.pred.indexOf(via);
    for (const phi of to.phis) phi.args.push(map.get(phi.args[n]) ?? phi.args[n]);
    forgetEdge(from, via);
    retarget(fn, from, via, copy);
    copy.pred.push(from);
    copy.succ.push(to);
    to.pred.push(copy);
    if (fn.entered < 0 && via.succ.length === 2) warmWayToLoop(via, to);
  }
  return taken > 0;
}
