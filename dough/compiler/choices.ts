"use dough";
import { B, Block, Ins, Op, Var } from "./ir.ts";
import { Rep, TK, Type } from "./types.ts";

const LONGEST = 5, RESULTS = 3;

function isWhole(t: Type): boolean {
  return (t.kind === TK.Int || t.kind === TK.Bool) && !t.isRaw;
}

export function isCheap(ins: Ins): boolean {
  if (ins.checked || ins.dst === null || ins.dst.addressed || ins.dst.zeroed || ins.a === null || ins.a.zeroed) return false;
  const from = ins.a.type, to = ins.dst.type;
  if (ins.op === Op.Mov) return isWhole(to) || to.isWord64() || to.isCell();
  if (to.kind === TK.I64 && to.open === null) return ins.op === Op.Conv ? from.kind === TK.Int : ins.op === Op.Bin && ins.sub === B.Add && ins.wraps;
  const isTakenOut = from.kind === TK.Union && from.rep !== Rep.Tagged && (to.kind === TK.Int ? to.lo <= 0 && to.hi >= 0 : to.kind === TK.Bool || (to.isCell() && !to.lit));
  if (ins.op === Op.Conv) return isTakenOut || (isWhole(from) && from.kind === to.kind) || (from.kind === TK.Str && to.kind === TK.Str && !to.lit);
  return ins.op === Op.Bin && from.kind === TK.Int && isWhole(to) && (ins.sub <= B.Sub || (ins.sub >= B.And && ins.sub <= B.UShr) || (ins.sub >= B.Lt && ins.sub <= B.Ne));
}

/** A branch whose ways only compute a little, and meet again. It can be written with `?:`, of which Bun's C compiler makes no branch. */
export class Choice implements Value {
  constructor(
    readonly ways: Block[],
    readonly join: Block,
  ) {}
}

export function choiceAt(end: Ins, isIdle: (ins: Ins) => boolean, isPutOff: (v: Var) => boolean): Choice | null {
  if (end.op !== Op.Br || end.to === end.other || (end.chance >= 0 && Math.abs(end.chance - 0.5) > 0.4)) return null;
  const isWay = (b: Block): boolean => {
    const work = b.ins.slice(0, -1).filter(ins => !isIdle(ins));
    return b.refs === 1 && !b.cold && !b.isLoop && b.last().op === Op.Jmp && work.length <= LONGEST && work.every(ins => isCheap(ins) && (ins.dst!.defs > 1 || isPutOff(ins.dst!)));
  };
  const sides = [end.to!, end.other!], both = sides.every(isWay) && end.to!.last().to === end.other!.last().to;
  const ways = both ? sides.slice() : sides.filter((b, i) => isWay(b) && b.last().to === sides[1 - i]), results = new Set<Var>();
  for (const b of ways) for (const ins of b.ins) if (!isIdle(ins) && ins.dst !== null && ins.dst.defs > 1) results.add(ins.dst);
  return ways.length === 0 || results.size === 0 || results.size > RESULTS ? null : new Choice(ways, ways[0].last().to!);
}
