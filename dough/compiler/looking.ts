"use dough";
import { countDefinitions, Inliner } from "./inline.ts";
import { Block, Fn, Ins, Op, PK, Place, Proj, VK, Var } from "./ir.ts";
import { eachOperand } from "./template.ts";
import { Type } from "./types.ts";

const MOST = 1500;

/** What has made the view. */
function markOf(v: Var | null): Ins | null {
  const def = v !== null && v.defs === 1 && !v.addressed ? v.def : null;
  if (def === null) return null;
  return def.op === Op.Mov ? markOf(def.a) : def.op === Op.Prim && def.name === "asIf" ? def : null;
}

function sourceOf(v: Var): Var {
  return v.kind !== VK.Param && v.def?.op === Op.Mov ? sourceOf(v.def.a!) : v;
}

function isFine(ins: Ins, isNested: boolean): boolean {
  let uses = 0;
  eachOperand(ins, v => void (uses += Number(markOf(v) !== null)));
  if (uses === 0 || (ins.op === Op.Mov && markOf(ins.dst) !== null) || ins.op === Op.Drop) return true;
  const place = ins.place;
  if (place === null || !place.deref || markOf(place.base) === null) return false;
  return ins.op === Op.Len ? place.projs.length === 0 : (ins.op === Op.Load || ins.op === Op.Store) && place.projs.length === 1 && uses === 1 && !isNested;
}

/**
 * `$asIf<T>(items, sample)` takes the items of an array of JavaScript for a `T[]`. What gets that is inlined, and tests each item as the call does that makes the sample.
 * False if it does more than ask for the length, read items and replace them, or if a copy is likely to pay.
 */
export function lookInPlace(fn: Fn, inliner: Inliner): boolean {
  if (!fn.blocks.some(b => b.ins.some(ins => ins.op === Op.Prim && ins.name === "asIf"))) return false;
  const copy = inliner.opened(fn, call => call.args.some(a => markOf(a) !== null));
  const depth = (b: Block): int => copy.blocks.filter(loop => loop.isLoop && loop.order <= b.order && b.order < loop.loopEnd).length;
  if (copy.vars.length > MOST || !copy.blocks.every(b => b.ins.every(ins => isFine(ins, depth(b) > 1)))) return false;
  const marks = copy.blocks.flatMap(b => b.ins.filter(ins => ins.op === Op.Prim && ins.name === "asIf")), samples = marks.map(mark => sourceOf(mark.args[1]).def!);
  const leads = (ins: Ins): boolean => markOf(ins.dst) !== null || (ins.op === Op.Mov && samples.some(call => call.dst === sourceOf(ins.dst!))) || samples.includes(ins);
  const temp = (t: Type): Var => copy.vars[copy.vars.push(new Var(copy.vars.length, VK.Temp, t)) - 1];
  for (const b of copy.blocks) {
    b.ins = b.ins.flatMap(ins => {
      if (leads(ins) || (ins.op === Op.Drop && markOf(ins.a) !== null)) return [];
      const mark = markOf(ins.place?.base ?? null);
      if (mark === null) return [ins];
      const items = sourceOf(mark.args[0]), all = new Place(items, true, [], items.type.elem!);
      if (ins.op === Op.Len) return (ins.place = all), [ins];
      const test = samples[marks.indexOf(mark)].clone(), item = temp(all.type.elem!), at = (): Place => all.extend(new Proj(PK.Index, null, ins.place!.projs[0].index, all.type, item.type));
      test.args = [item, samples[marks.indexOf(mark)].args[1]];
      test.dst = ins.dst ?? temp(ins.place!.type);
      if (ins.op === Op.Load) return (ins.dst = item), (ins.place = at()), [ins, test];
      const load = new Ins(Op.Load, ins.pos), change = new Ins(Op.Conv, ins.pos);
      load.module = change.module = ins.module;
      load.dst = item;
      load.place = at();
      change.a = ins.a;
      ins.a = change.dst = temp(item.type);
      ins.place = at();
      return [load, test, change, ins];
    });
  }
  countDefinitions(copy);
  inliner.inlineInto(copy, call => samples.some(each => each.fn === call.fn));
  countDefinitions(copy);
  fn.params = copy.params.slice();
  fn.vars = copy.vars.slice();
  fn.blocks = copy.blocks.slice();
  return true;
}
