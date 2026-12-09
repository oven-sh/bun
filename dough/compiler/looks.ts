"use dough";
import { Block, Ins, Op, Var } from "./ir.ts";
import { eachOperand } from "./template.ts";
import { TK, Type, Types } from "./types.ts";

/** By variable that is lent: the last instruction, counted from 1, that names something which may lead into it. */
export function lastLooks(ts: Types, blocks: Block[]): Map<Var, int> {
  const above = new Map<Var, Var>(), last = new Map<Var, int>(), found = new Map<Var, int>(), lent: Ins[] = [];
  const top = (v: Var): Var => {
    let at = v;
    for (let up = above.get(at); up !== undefined; up = above.get(at)) at = up;
    if (at !== v) above.set(v, at);
    return at;
  };
  const takesViews = (t: Type): boolean => (t.kind === TK.Ref || t.kind === TK.Slice ? ts.holdsView(t.elem!) : ts.holdsView(t));
  for (const isJoining of [true, false]) {
    let at = 0;
    for (const b of blocks) {
      for (const ins of b.ins) {
        const views: Var[] = [];
        at++;
        eachOperand(ins, v => void (ts.holdsView(v.type) && views.push(v)));
        if (!isJoining) {
          for (const v of views) last.set(top(v), at);
          continue;
        }
        if ((ins.op === Op.Addr || ins.op === Op.Borrow) && !ins.place!.deref) lent.push(ins);
        const isGiven = ins.dst !== null && ts.holdsView(ins.dst.type);
        if (isGiven) views.push(ins.dst!);
        if (isGiven || views.some(v => takesViews(v.type))) for (const v of views) if (top(v) !== top(views[0])) above.set(top(v), top(views[0]));
      }
    }
  }
  for (const ins of lent) found.set(ins.place!.base, Math.max(found.get(ins.place!.base) ?? 0, last.get(top(ins.dst!)) ?? 0));
  return found;
}
