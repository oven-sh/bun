// Who has called something leaves the function by a way of its own, so that the others need not save anything.
import { i64 } from "dough";
import { forgetEdge, link, retarget, splitEdge } from "./edges.ts";
import { Block, Fn, Ins, Loop, mapOperands, Op, replace, resolveOperands } from "./ir.ts";
import { gathers } from "./itself.ts";
import { gather } from "./loops.ts";
import { sweep } from "./order.ts";
import { copyForEdge, Repair, usedElsewhere, weightOf, weightOfBlock } from "./thread.ts";

const MOST_ON_THE_WAY = 24;

function calls(b: Block): boolean {
  for (let i = b.first; i !== null; i = i.next) if (i.op === Op.Call) return true;
  return false;
}

/** The blocks from `b` on, if it is not far to the end, and only what is cold branches off. */
function wayOut(b: Block): Block[] {
  const way: Block[] = [];
  for (let weight = 0; ;) {
    weight += 1 + weightOfBlock(b, 100) - weightOf(b.end);
    if (weight > MOST_ON_THE_WAY || b.headsLoop || b.end.op === Op.Switch || calls(b)) return [];
    way.push(b);
    if (b.succ.length === 0) return way;
    const warm = b.succ.filter(it => !it.isCold);
    if (warm.length !== 1) return [];
    b = warm[0];
  }
}

function copyWay(fn: Fn, start: Block, way: Block[], used: Uint8Array, repair: Repair): void {
  const map = new Map<Ins, Ins>();
  let from = start;
  way.forEach((b, k) => {
    const copy = copyForEdge(fn, k === 0 ? start : way[k - 1], b, map);
    mapOperands(copy.append(fn.clone(b.end)), v => map.get(v) ?? v);
    copy.chance = b.chance;
    copy.isChanceTold = b.isChanceTold;
    for (const [v, twin] of map) if (v.block === b && v.id < used.length && used[v.id] === 1) repair.add(v, twin, copy);
    for (const to of b.succ.slice()) {
      if (to === way.at(k + 1)) copy.succ.push(to);
      else {
        for (const phi of to.phis) phi.args.push(map.get(phi.args[to.pred.indexOf(b)]) ?? phi.args[to.pred.indexOf(b)]);
        link(copy, to);
        // What is brought can be computed on the way.
        for (const it of [copy, b]) splitEdge(fn, it, to).isCold = true;
      }
    }
    if (k === 0) forgetEdge(start, b);
    retarget(fn, from, b, copy);
    copy.pred.push(from);
    from = copy;
  });
}

/** What has become known on a way of its own. */
function dropNeutral(fn: Fn): void {
  for (const b of fn.blocks) {
    for (let i = b.first, next = i; i !== null; i = next) {
      next = i.next;
      resolveOperands(i);
      const none: i64 = i.op === Op.Mul ? 1n : i.op === Op.And ? -1n : 0n;
      if (gathers(i) && (i.a.is(none) || i.b.is(none))) replace(i, i.a.is(none) ? i.b : i.a);
    }
  }
  sweep(fn);
}

/** Needs the loops, and to know what is cold. */
export function separateExits(fn: Fn): boolean {
  const all = fn.blocks.slice();
  const hasCalled = all.map(b => !b.isCold && calls(b));
  if (!hasCalled.includes(true)) return false;
  const calling = new Set<Loop>();
  for (const b of all) for (let loop = hasCalled[b.order] ? b.loop : null; loop !== null; loop = loop.outer) calling.add(loop);
  const [used, repair] = [usedElsewhere(fn), new Repair(fn)];
  let did = false;
  for (const b of all) {
    if (b.isCold) continue;
    const after = b.pred.filter(from => !from.isCold && hasCalled[from.order]);
    const way = after.length > 0 && b.pred.some(from => !from.isCold && !hasCalled[from.order]) ? wayOut(b) : [];
    if (way.length > 0) copyWay(fn, after.length > 1 ? gather(fn, b, after) : after[0], way, used, repair);
    else hasCalled[b.order] ||= after.length > 0 || (b.headsLoop && calling.has(b.loop!));
    did ||= way.length > 0;
  }
  if (did) repair.finish();
  if (did) dropNeutral(fn);
  return did;
}
