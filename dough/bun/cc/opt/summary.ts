// What callers have to know of a function.
import { CALL, CALL_DIRECT, FN_ALLOCA, FN_FRAME, FN_NOINLINE, FN_TWICE, FN_VARARG, GADDR, TierFunction } from "../all.ts";
import { rootOf } from "./alias.ts";
import { Cc, eachOperand, Fl, Fn, Ins, Op } from "./ir.ts";
import { pack, Packed } from "./pack.ts";
import { weightOf } from "./thread.ts";
import { Feature, type World } from "./world.ts";

/** In the frame of a caller it is taken on all ways. */
const MUCH_ROOM = 4096;

export class Summary {
  /** Of what is likely to run, and of all. */
  size: i32 = 0;
  whole: i32 = 0;
  /** Of the first, what has been seen to run in few cases. */
  seldom: i32 = 0;
  callsMade: i32 = 0;
  canBeCopied = true;
  hasToJump = false;
  returns = false;
  /** Another walk is likely to find more. */
  isUnfinished = false;
  /** What it does itself, as flags of a call. */
  effects: u16 = 0;
  /** The functions that it calls, once for each call, and the symbols that it names otherwise. */
  readonly calls: u32[] = [];
  readonly names: u32[] = [];
  /** Places of parameters, and what goes away if they are constant, and if they point to an object in the frame. */
  readonly savings: i32[] = [];

  constructor(
    readonly code: Packed,
    /** If it has not been looked into. */
    readonly source: TierFunction | null,
  ) {}
}

/** What can be told without looking into it. */
export function glance(world: World, f: TierFunction): Summary {
  const [g, first] = [f.header.func, world.firstCounter[f.header.func]];
  const entered = world.isAllShort ? 0 : first >= 0 && world.counts !== null ? world.counts![first] : -1;
  const it = new Summary(new Packed(g, f.header.flags, 0, entered, 0, new Int32Array(0), new Float64Array(0), []), f);
  it.whole = it.size = f.header.node1;
  it.canBeCopied = false;
  it.returns = true;
  it.effects = Fl.Reads | Fl.Writes | Fl.Stays;
  for (const d of f.nodes) {
    if (d.op === CALL && (d.x & CALL_DIRECT) !== 0) it.calls.push(d.a);
    else if (d.op === GADDR) it.names.push(d.a);
  }
  return it;
}

/** So many times tell what part of them comes by a block. */
const OFTEN = 1000;
const SELDOM = 0.03;

/** Needs to know how often blocks run. */
export function summarize(fn: Fn, isUnfinished: boolean): Summary {
  const it = new Summary(pack(fn), null);
  const named = new Set<u32>();
  it.isUnfinished = isUnfinished;
  const save = (v: Ins, ifConstant: int, ifInFrame: int): void => {
    while (v.op === Op.Ext || v.op === Op.Trunc || v.op === Op.Zext || v.op === Op.Sext || (v.op === Op.And && v.b.isConst)) v = v.a;
    if (v.op !== Op.Param) return;
    let at = 0;
    while (at < it.savings.length && it.savings[at] !== v.x) at += 3;
    if (at === it.savings.length) it.savings.push(v.x, 0, 0);
    it.savings[at + 1] += ifConstant;
    it.savings[at + 2] += ifInFrame;
  };
  it.canBeCopied = (fn.flags & (FN_ALLOCA | FN_FRAME | FN_NOINLINE | FN_TWICE | FN_VARARG)) === 0 && fn.above === 0;
  it.canBeCopied &&= fn.slots.reduce<int>((all, slot) => all + slot.size, 0) < MUCH_ROOM;
  it.returns = (fn.features & Feature.Opaque) !== 0;
  if (it.returns) it.effects = Fl.Reads | Fl.Writes | Fl.Stays;
  if (fn.loops.length > 0) it.effects |= Fl.Stays;
  if (fn.slots.some(s => s.incoming >= 0)) it.effects |= Fl.Reads;
  // What is there for the case that something turns out to be constant goes away, or shrinks.
  const counts = fn.blocks.map(b => b === fn.entry);
  for (const b of fn.blocks) {
    const c = b.end.a;
    const ifKnown = b.end.op === Op.Branch && c.op === Op.Cmp && c.a.op === Op.IsKnown ? b.succ[c.x === Cc.Ne ? 0 : 1] : null;
    for (const to of b.succ) counts[to.order] ||= counts[b.order] && to !== ifKnown;
    for (let i = b.first; i !== null; i = i.next) {
      const weight =
        !counts[b.order] || i.op === Op.Param || i.op === Op.Ret || i.op === Op.Jump
          ? 0
          : i.op === Op.Switch
            ? 3 + b.succ.length
            : weightOf(i);
      it.whole += weight;
      if (i.op === Op.Call && !b.isCold && counts[b.order]) it.callsMade++;
      if (!b.isCold) it.size += weight;
      if (!b.isCold && fn.entered >= OFTEN && b.frequency < SELDOM) it.seldom += weight;
      eachOperand(i, v => void (v.op === Op.Global && named.add(v.x)));
      if (i.op === Op.Imported) named.add(i.x);
      if (i.op === Op.Call && (i.fl & Fl.Direct) !== 0) {
        it.calls.push(i.x);
        if ((i.fl & Fl.ThroughWord) !== 0) it.effects |= i.fl & (Fl.Reads | Fl.Writes | Fl.Stays);
      } else if (i.op === Op.Load || i.op === Op.Store || i.op === Op.Fill) {
        if (rootOf(i.a).op !== Op.Slot && (i.fl & Fl.Fixed) === 0) it.effects |= i.fl & (Fl.Reads | Fl.Writes);
        if (!b.isCold) save(rootOf(i.a), 0, 2);
      } else if (i.op !== Op.Ret) it.effects |= i.fl & (Fl.Reads | Fl.Writes | Fl.Stays);
      if ((i.fl & Fl.Volatile) !== 0 || i.op === Op.Trap) it.effects |= Fl.Reads | Fl.Writes | Fl.Stays;
      if (i.op === Op.Call) it.hasToJump ||= (i.fl & Fl.HasToJump) !== 0;
      if (i.op === Op.Call && i.n > 0) save(i.a, 20, 0);
      else if (i.op === Op.Cmp && i.b.isConst) save(i.a, 8, 0);
      else if (i.op === Op.Switch) save(i.a, 10 * b.succ.length, 0);
      else if (i.isPure && i.n > 0 && !b.isCold) eachOperand(i, v => save(v, i.op >= Op.Mul && i.op <= Op.UMod ? 4 : 1, 0));
    }
    it.returns ||= b.end.op === Op.Ret;
  }
  for (const g of named) it.names.push(g);
  return it;
}
