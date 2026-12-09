// A function that calls itself last goes round a loop.
import { i64 } from "dough";
import { FN_ALLOCA, FN_FRAME, FN_TWICE, FN_VARARG, SHIFT_OF_RESULT } from "../all.ts";
import { findEscapes, rootOf } from "./alias.ts";
import { Place } from "./build.ts";
import { forgetEdge, splitBehind } from "./edges.ts";
import { Block, Fl, Fn, Ins, insertBefore, mapOperands, Op, sizeOf, Ty, unlink } from "./ir.ts";
import { tidy } from "./flow.ts";
import { rotateLoops, shapeLoops } from "./loops.ts";
import { chanceOf, estimate, findLoops, jumpAt, order, sweep } from "./order.ts";
import type { World } from "./world.ts";

const MOST_TESTS_AHEAD = 4;

export const gathers = (i: Ins): boolean => i.isInt && (i.op === Op.Add || i.op === Op.Mul || (i.op >= Op.And && i.op <= Op.Xor));

/** Without what only changes bits of a result that no caller looks at. */
export function asResult(fn: Fn, v: Ins): Ins {
  const bits = [0, 1, 8, 16][(fn.flags >>> SHIFT_OF_RESULT) & 3];
  if (bits === 0 || v.n === 0 || v.a.ty !== v.ty) return v;
  const isWider =
    v.op === Op.Ext ? sizeOf(v.x) * 8 >= bits : v.op === Op.And && v.b.isConst && (~v.b.imm & ((1n << i64(bits)) - 1n)) === 0n;
  return isWider ? v.a : v;
}

/** What the block returns. */
function returnedBy(b: Block): Ins[] | null {
  if (b.end.op === Op.Ret) return b.end.args.slice();
  if (b.end.op !== Op.Jump || b.succ[0].first!.op !== Op.Ret) return null;
  const to = b.succ[0];
  return to.end.args.map(v => (v.op === Op.Phi && v.block === to ? v.args[to.pred.indexOf(b)] : v));
}

class Last {
  constructor(
    readonly call: Ins,
    /** What joins the result with something else, or the call. */
    readonly join: Ins,
    readonly other: Ins,
  ) {}
}

function lastIn(fn: Fn, b: Block): Last | null {
  const all = returnedBy(b);
  let call = b.end.prev;
  while (call !== null && (call.op === Op.Result || (call.isPure && !call.mayTrap))) call = call.prev;
  if (all === null || call === null || call.op !== Op.Call || call.x !== fn.symbol) return null;
  if ((call.fl & (Fl.Direct | Fl.ThroughWord)) !== Fl.Direct || call.args.some(v => v.ty === Ty.I64 && rootOf(v).op === Op.Slot))
    return null;
  const [it, results] = [call, fn.sites[call.y].results.length];
  if (fn.sites[call.y].places.some(place => (place & Place.Copy) !== 0)) return null;
  if (all.every((v, k) => (results === 1 ? asResult(fn, v) === it : v.op === Op.Result && v.a === it && v.x === k)))
    return new Last(call, call, call);
  const join = asResult(fn, all[0]);
  if (all.length > 1 || call.uses > 1 || all[0].uses > 1 || join.uses > 1 || !gathers(join)) return null;
  const isIt = (v: Ins): boolean => v.uses === 1 && asResult(fn, v) === it;
  return isIt(join.a) ? new Last(call, join, join.b) : isIt(join.b) ? new Last(call, join, join.a) : null;
}

/** What branches out does not go on for long, as other loops do. */
function keepChances(fn: Fn, head: Block): void {
  let branchesOut = false;
  for (const b of fn.blocks)
    for (let i = b.first; i !== null; i = i.next) branchesOut ||= i.op === Op.Call && (i.fl & Fl.Direct) !== 0 && i.x === fn.symbol;
  const inside = new Set<Block>(head.pred);
  for (const b of inside) for (const from of b.pred) inside.add(from);
  for (const b of inside) {
    if (!branchesOut || b.succ.every(to => inside.has(to))) continue;
    b.isChanceTold = true;
    if (b.end.op !== Op.Switch || fn.switches[b.end.y].chances.length > 0) continue;
    const cases = fn.switches[b.end.y];
    cases.chances = cases.to.map(to => chanceOf(fn, b, b.succ.indexOf(to)) / cases.to.filter(it => it === to).length);
  }
}

function callIn(b: Block): Ins | null {
  let i = b.first;
  while (i !== null && i.op !== Op.Call) i = i.next;
  return i;
}

/** Who has nothing to call does not get as far as the loop, for which registers have to be saved. */
function testAhead(fn: Fn, inside: Ins): boolean {
  shapeLoops(fn);
  estimate(fn);
  let loop = inside.block.loop!;
  while (loop.outer !== null) loop = loop.outer;
  const isFree = (to: Block): boolean => !loop.has(to) && (to.isCold || callIn(to) === null);
  if (callIn(loop.head) !== null || !loop.head.succ.some(isFree) || !rotateLoops(fn, loop)) return false;
  tidy(fn, false);
  return true;
}

/** Needs the uses. */
export function goRound(world: World, fn: Fn): boolean {
  if ((fn.flags & (FN_ALLOCA | FN_FRAME | FN_TWICE | FN_VARARG)) !== 0 || fn.above !== 0 || fn.isStencil) return false;
  const found: Last[] = [];
  for (const b of fn.blocks) {
    const it = lastIn(fn, b);
    if (it !== null) found.push(it);
  }
  found.sort((x, y) => y.call.block.frequency - x.call.block.frequency || x.join.op - y.join.op);
  const like = found.find(it => it.join !== it.call)?.join ?? null;
  const all = found.filter(it => it.join === it.call || it.join.op === like!.op);
  if (all.length === 0 || (like !== null && fn.blocks.some(b => b.end.op === Op.Ret && b.end.args.length !== 1))) return false;
  findEscapes(world, fn);
  if (fn.slots.some(it => it.escapes || it.incoming >= 0)) return false;
  const params: Ins[] = [];
  for (let i = fn.entry.first; i !== null && i.op === Op.Param; i = i.next) params.push(i);
  const given = (call: Ins, to: Ins): Ins | undefined => call.args[fn.sites[call.y].places.findIndex(it => (it & ~Place.Told) === to.x)];
  if (params.length === 0 || all.some(it => params.some(to => given(it.call, to)?.ty !== to.ty))) return false;
  const head = splitBehind(fn, params[params.length - 1]);
  jumpAt(fn, fn.entry, head);
  const now = new Map<Ins, Ins>();
  for (const it of params) if (all.some(({ call }) => given(call, it) !== it)) now.set(it, fn.phi(head, it.ty));
  for (const b of fn.blocks) {
    for (const phi of b.phis) mapOperands(phi, v => now.get(v) ?? v);
    for (let i = b.first; i !== null; i = i.next) mapOperands(i, v => now.get(v) ?? v);
  }
  for (const [it, phi] of now) phi.args.push(it);
  const sum = like === null ? null : fn.phi(head, like.ty);
  sum?.args.push(fn.const(like!.ty, like!.op === Op.Mul ? 1n : like!.op === Op.And ? -1n : 0n));
  for (const { call, join, other } of all) {
    const b = call.block;
    for (const [it, phi] of now) phi.args.push(given(call, it)!);
    if (join !== call) join.become(join.op, sum!, now.get(other) ?? other);
    if (join !== call) join.fl = 0;
    join.known = null;
    sum?.args.push(join === call ? sum : join);
    while (call.next!.op === Op.Result) unlink(call.next!);
    unlink(call);
    unlink(b.end);
    for (const to of b.succ) forgetEdge(b, to);
    b.succ.length = 0;
    jumpAt(fn, b, head);
  }
  for (const b of fn.blocks)
    if (sum !== null && b.end.op === Op.Ret) b.end.args[0] = insertBefore(b.end, fn.make2(like!.op, like!.ty, sum, b.end.args[0]));
  keepChances(fn, head);
  order(fn);
  sweep(fn);
  findLoops(fn);
  estimate(fn);
  const inside = head.loop?.blocks.map(b => (b.isCold ? null : callIn(b))).find(it => it !== null) ?? null;
  for (let turn = 0; turn < MOST_TESTS_AHEAD && inside !== null && testAhead(fn, inside); turn++);
  return true;
}
