"use dough";
import { countDefinitions } from "./inline.ts";
import { Fn, Ins, Op, PK, Place, Var, VK } from "./ir.ts";
import { Program } from "./program.ts";
import { TK, Type } from "./types.ts";

/** A slice in the heap is loaded before it is used. The prover merges such loads, and what it knows of the length of a variable lasts. */
export function unfold(p: Program, fn: Fn): void {
  if (fn.isTable || fn.cold) return;
  let isChanged = false;
  for (const b of fn.blocks) {
    for (let i = 0; i < b.ins.length; i++) {
      const ins = b.ins[i], place = ins.place;
      if (place === null || ins.op === Op.FactDef || ins.op === Op.FactUse || ins.op === Op.Touch || ins.op === Op.Nop || p.isPolicy(ins.module ?? fn.module)) continue;
      const isFit = (t: Type, steps: int): boolean => t.kind === TK.Slice && t.room === 0 && t.lasts && steps > 0 && !place.isInVariable(steps);
      let at = place.projs.findIndex((s, k) => s.kind === PK.Index && isFit(s.from, k));
      if (at < 0 && ins.op === Op.Len && isFit(place.type, place.projs.length)) at = place.projs.length;
      if (at < 0) continue;
      const from = at < place.projs.length ? place.projs[at].from : place.type, load = new Ins(Op.Load, ins.pos);
      load.origin = ins.origin;
      load.isInHole = ins.isInHole;
      load.isPlaced = ins.isPlaced;
      fn.vars.push((load.dst = new Var(fn.vars.length, VK.Temp, from)));
      load.place = new Place(place.base, place.deref, place.projs.slice(0, at), from);
      load.proven = ins.proven & ((1 << at) - 1);
      ins.proven >>>= at;
      ins.place = new Place(load.dst, false, place.projs.slice(at), place.type);
      b.ins.splice(i, 0, load);
      isChanged = true;
    }
  }
  if (isChanged) countDefinitions(fn);
}
