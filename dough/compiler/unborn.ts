"use dough";
import { countDefinitions } from "./inline.ts";
import { Fn, Ins, Op, VK, Var } from "./ir.ts";
import { Program } from "./program.ts";
import { ClassInfo, Slot, TK } from "./types.ts";

function comesByNew(c: ClassInfo): boolean {
  return c.decl !== null && c.cpu < 0 && !(c.isValue || c.isIface || c.isResource || c.isMeta || c.isStage || c.isPassing || c.isGuessed || c.isDeclared || c.isForeign || c.transparent);
}

/** What takes an instance of a class of which none is made traps, so that what only it needs is left out. */
export function emptyWhatNothingFits(p: Program, roots: Fn[]): void {
  const seen = new Set<Fn>(roots), work = roots.slice(), made = new Set<ClassInfo>(), above = new Set<ClassInfo>(), slots = new Set<Slot>(), waiting = new Map<ClassInfo, Gc<Fn[]>>();
  const add = (fn: Fn | null): void => {
    if (fn === null || seen.has(fn)) return;
    if (fn.isCtor && fn.cls !== null) make(fn.cls);
    const lacked = fn.resumable ? undefined : fn.params.map(v => p.types.owned(v.type)).find(t => t.kind === TK.Class && comesByNew(t.cls!) && !above.has(t.cls!));
    if (lacked !== undefined) return void (waiting.get(lacked.cls!) ?? waiting.set(lacked.cls!, []).get(lacked.cls!)!).push(fn);
    seen.add(fn);
    work.push(fn);
  };
  const make = (c: ClassInfo): void => {
    if (made.has(c)) return;
    made.add(c);
    for (let at: ClassInfo | null = c; at !== null && !above.has(at); at = at.base) {
      above.add(at);
      for (const fn of waiting.get(at)?.splice(0) ?? []) add(fn);
    }
    if (c.isStage) make(c.base!);
    if (c.isClosure) add(c.code);
    for (const slot of slots) add(slot.impls.get(c) ?? null);
  };
  const see = (v: Var | null): void => void (v?.kind === VK.Const && v!.cell !== null && make(v!.cell!));
  for (let fn = work.pop(); fn !== undefined; fn = work.pop()) {
    for (const ins of fn.blocks.flatMap(b => b.ins.slice())) {
      for (const v of [ins.a, ins.b, ...ins.args]) see(v);
      if (ins.op === Op.New) make(ins.dst!.type.cls!);
      if (ins.op === Op.Call || ins.op === Op.Prim) add(ins.fn);
      if (ins.op !== Op.CallSlot || slots.has(ins.slot!)) continue;
      slots.add(ins.slot!);
      for (const c of [...made]) add(ins.slot!.impls.get(c) ?? null);
    }
  }
  for (const fn of [...waiting.values()].flatMap(all => all.slice())) {
    if (fn.blocks.length === 0) continue;
    const trap = new Ins(Op.Trap, fn.pos), first = fn.blocks[0];
    trap.name = "unreachable";
    trap.guards = true;
    first.ins = [trap];
    first.isLoop = false;
    first.after = null;
    fn.blocks = [first];
    countDefinitions(fn);
  }
}
