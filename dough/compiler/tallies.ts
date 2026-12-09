"use dough";
import { countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { eachNext, layOut } from "./order.ts";
import { Program } from "./program.ts";
import { eachOperand } from "./template.ts";
import { TK } from "./types.ts";

/** The addition in `v = check(v + k)`, if `b` does nothing else */
function stepIn(b: Block, uses: Map<Var, int>): Ins | null {
  const all = b.ins.slice(0, -1).filter(ins => ins.op !== Op.Nop), at = all.findIndex(ins => ins.op === Op.Bin), sum = all.at(at), v: Var | null = all.at(-1)?.dst ?? null;
  if (at < 0 || v === null || v.addressed || v.kind >= VK.Global || sum!.sub !== B.Add || sum!.wraps || sum!.b!.kind !== VK.Const || sum!.b!.num < 1 || sum!.b!.num > 255 || !all.some(ins => ins.checked)) return null;
  const isPassedOn = (ins: Ins, i: int): boolean => (i === at || ins.op === Op.Mov || (ins.op === Op.Conv && i > at && !ins.wraps)) && ins.dst!.type.kind === TK.Int && ins.a === (i === 0 ? v : all[i - 1].dst) && (ins.dst === v || (ins.dst!.defs === 1 && uses.get(ins.dst!) === 1));
  return all.every(isPassedOn) && all.slice(at + 1).every(ins => ins.dst!.type.lo <= v.type.lo && ins.dst!.type.hi >= v.type.hi) ? sum! : null;
}

/** `if (c) n++` adds 1 or 0, so that the check of the sum is not a reason to jump. */
export function tallyWithoutJumps(p: Program, fn: Fn): void {
  if (!fn.module.isUsual || fn.cold || fn.resumable || !fn.blocks.some(b => b.isLoop)) return;
  countDefinitions(fn);
  const ways = new Map<Block, int>(), uses = new Map<Var, int>();
  for (const b of fn.blocks) eachNext(b, to => void ways.set(to, (ways.get(to) ?? 0) + 1));
  for (const b of fn.blocks) for (const ins of b.ins) eachOperand(ins, v => void uses.set(v, (uses.get(v) ?? 0) + 1));
  let isChanged = false, end = 0;
  for (const b of fn.blocks.slice()) {
    if (b.isLoop) end = Math.max(end, b.loopEnd);
    const last = b.last(), leads = (from: Block, to: Block): boolean => from.last().op === Op.Jmp && (from.last().to === to || (to.ins.length === 1 && to.last().op === Op.Jmp && to.last().to === from.last().to));
    if (b.order >= end || b.cold || last.op !== Op.Br || last.to === last.other) continue;
    const adds = [last.to!, last.other!].find(way => ways.get(way) === 1 && !way.cold && !way.isLoop && leads(way, way === last.to ? last.other! : last.to!) && stepIn(way, uses) !== null), sum = adds === undefined ? null : stepIn(adds, uses);
    if (sum === null) continue;
    const k = sum.b!.num, step = new Var(fn.vars.length, VK.Temp, p.types.range(0, k));
    fn.vars.push(step);
    const [yes, no] = [k, 0].map(n => {
      const way = new Block(p.nextVar++), set = new Ins(Op.Conv, last.pos), go = new Ins(Op.Jmp, last.pos);
      set.dst = step;
      set.a = p.constant(p.types.range(n, n), n, "");
      go.to = adds!;
      way.ins.push(set, go);
      fn.blocks.push(way);
      return way;
    });
    sum.b = step;
    sum.dst!.type = p.types.range(sum.a!.type.lo, sum.dst!.type.hi);
    [last.to, last.other] = adds === last.to ? [yes, no] : [no, yes];
    isChanged = true;
  }
  if (!isChanged) return;
  layOut(fn);
  for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.at(b.loopEnd) ?? null) : null;
}
