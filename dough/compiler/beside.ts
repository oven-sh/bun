"use dough";
import { getenv } from "dough";
import { isAloneAltogether } from "./alone.ts";
import { Diag, Fn, Ins, isOfCrew, Op, Place, VK, Var } from "./ir.ts";
import { Sight } from "./showing.ts";
import { Common, Step, Tasks, UNGUARDED } from "./tasks.ts";
import { TK, Type } from "./types.ts";

function writes(ins: Ins): boolean {
  return ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut;
}

function wayTo(fn: Fn, ways: Map<Fn, Step | null>): string {
  const step = ways.get(fn) ?? null;
  return (step === null ? "" : wayTo(step.from, ways) + " > ") + fn.name;
}

/**
 * A function that says "use beside" is run by other threads while the one that has called it goes on with what a function that says "use meanwhile" calls.
 * They try tasks. What these can load is marked before they begin, and who is about to change that stops them.
 */
export class Beside {
  private readonly sight: Sight;
  private readonly common: Common;
  private readonly copied = new Set<Type>();

  constructor(
    private readonly tasks: Tasks,
    private readonly work: Fn,
  ) {
    const crew = work.params[0].type.cls!;
    this.sight = new Sight(tasks.p.sights.length, crew.field("task")!.type, work);
    this.common = new Common(tasks.reach, tasks.facts, tasks.p.isHost, this.sight);
    tasks.p.sights.push(this.sight);
  }

  private each(fns: Fn[], visit: (fn: Fn, ins: Ins) => void): void {
    for (const fn of fns) {
      if (isOfCrew(fn) || (fn.module.isLib && fn.directives.includes("use shared"))) continue;
      this.tasks.define(fn);
      for (const ins of this.tasks.alone.before(fn, false)) if (!this.tasks.p.isPolicy(ins.module ?? fn.module)) visit(fn, ins);
    }
  }

  private copies(t: Type): void {
    if (this.copied.has(t)) return;
    this.copied.add(t);
    if (t.room > 0) this.copies(t.elem!);
    for (const m of t.members) this.copies(m);
    if (t.kind === TK.Struct) for (const f of t.cls!.fields) this.sight.keys.add(f.key), this.copies(f.type);
  }

  /** A write comes after its test. */
  private noteLoads(ins: Ins): void {
    if (ins.op === Op.Prim) for (const a of ins.args) for (let t = a.type.elem; t !== null; t = t.kind === TK.Array ? t.elem : null) this.copies(t);
    if (ins.op === Op.Conv && ins.a!.type.has(TK.Ref) && !ins.dst!.type.has(TK.Ref)) for (const m of [ins.a!.type, ...ins.a!.type.members]) if (m.elem !== null) this.copies(m.elem);
    const place = ins.place;
    if (place === null || ins.op === Op.FactDef || ins.op === Op.FactUse || ins.op === Op.Nop) return;
    const holder = this.tasks.holder(place), steps = writes(ins) ? holder : place.projs.length;
    if (place.base.kind === VK.Global && !place.base.isPerThread && (place.base.isCache || !writes(ins) || holder !== -2)) this.sight.globals.add(place.base);
    for (let i = 0; i < steps; i++) if (place.projs[i].field !== null) this.sight.keys.add(place.projs[i].field!.key);
    if (ins.op === Op.Load) this.copies(place.type);
  }

  /** By the names of the fields that lead there. */
  private canBeLoaded(place: Place): boolean {
    const holder = this.tasks.holder(place);
    if (holder === -2 && !this.sight.globals.has(place.base)) return false;
    const pin = holder === -2 ? -1 : place.innermostPin(holder + 1, this.tasks.p.types);
    for (let i = Math.max(pin, holder + 1, 0); i < place.projs.length; i++) if (place.projs[i].field !== null && !this.sight.follows(place.projs[i].field!)) return false;
    return holder !== -1 || pin >= 0 || this.canLeadThere(place.base);
  }

  private canLeadThere(v: Var): boolean {
    const def = v.defs === 1 && v.kind < VK.Param ? v.def : null;
    if (def === null || v.type.lasts) return true;
    if (def.op === Op.Mov) return this.canLeadThere(def.a!);
    if (def.op !== Op.Borrow && def.op !== Op.Addr) return true;
    const there = def.place!.type, isPart = v.type.kind === TK.Ref ? there === v.type.elem : v.type.kind === TK.Slice && there.kind === TK.Typed;
    return !isPart || this.canBeLoaded(def.place!);
  }

  private needsTest(fn: Fn, v: Var | null, type: Type): boolean {
    return this.tasks.needsTest(fn, fn.resumable || this.tasks.showing.has(fn) ? null : v, type, this.common);
  }

  /** Of an address that it can be compared with. */
  private typeAt(place: Place, holder: int): Type {
    const ts = this.tasks.p.types, pin = place.innermostPin(holder + 1, ts);
    return pin > 0 ? ts.borrowed(place.projs[pin - 1].type) : holder < 0 ? place.base.type : place.projs[holder].from;
  }

  private guard(fn: Fn, ins: Ins): void {
    const isOfLibrary = UNGUARDED.includes(ins.name) && ins.askedIn?.isLib !== false && !fn.module.path.endsWith("/shared.ts");
    if (ins.op === Op.Prim && !isOfLibrary) {
      for (let i = 0; i < ins.cases.length; i++) if (ins.cases[i] !== 0 && this.canLeadThere(ins.args[i]) && this.needsTest(fn, ins.args[i], ins.args[i].type)) ins.watched |= 1 << i;
      ins.guarded |= ins.watched;
    }
    ins.halts ||= ins.name === "borrowedChild";
    if (!writes(ins) || !this.canBeLoaded(ins.place!)) return;
    const place = ins.place!, holder = this.tasks.holder(place);
    if (holder !== -2) {
      if (this.needsTest(fn, holder < 0 ? place.base : null, this.typeAt(place, holder))) ins.guarded = ins.watched = 1 << (holder + 1);
    } else if (place.base.isCache && place.isVar() && ins.op !== Op.MoveOut) {
      ins.sparesOld = true;
    } else {
      ins.halts = true;
    }
  }

  run(): void {
    const t = this.tasks, crew = this.work.params[0].type;
    if (this.work.throws) t.p.fail("trusted", "This cannot be run by several threads", this.work.module, this.work.pos);
    const attempt = t.reach.callees.get(this.work)!.filter(fn => fn.directives.includes("use attempt"));
    const ahead = t.calledBy([...attempt, ...t.fromC], false, true);
    const tried = [...ahead.keys()].filter(fn => !t.p.isPolicy(fn.module) && !fn.keepsAway && !fn.directives.includes("use alone"));
    this.each(tried, (fn, ins) => this.noteLoads(ins));
    for (const c of t.reach.liveClasses) if (c.extendsClass(t.p.types.str.cls!)) for (const f of c.fields) this.sight.keys.add(f.key);
    for (const g of this.sight.globals) g.isSeenAhead = true;
    for (const fn of tried) for (const b of fn.blocks) for (const ins of b.ins) if (ins.place !== null) ins.place.base.isSeenByTasks = true;
    for (const c of t.reach.liveClasses) if (isAloneAltogether(c)) this.sight.passed.add(c);
    for (const type of [this.sight.type, ...this.sight.type.params, t.p.types.str, ...[...this.sight.globals].map(g => g.type)]) this.common.add(type);
    for (const left = this.sight.passed; ; ) {
      const seen = [...left].find(c => c.tail !== null && this.common.has(c.tail.type));
      if (seen === undefined) break;
      left.delete(seen);
      this.common.addClass(seen);
    }
    if (t.p.isHost && t.p.staged !== null && this.common.has(t.p.staged.type!)) t.p.fail("task", "Its tasks can get at objects whose classes are added later", this.work.module, this.work.pos);
    t.restrict(tried.filter(fn => !isOfCrew(fn)), this.common, null);
    const roots = t.reach.fns.filter(fn => fn.directives.includes("use meanwhile") && fn.params.at(0)?.type === crew);
    const stops = (fn: Fn): boolean => fn.directives.includes("use standstill") || (fn.directives.includes("use meanwhile") && !roots.includes(fn));
    const meanwhile = t.calledBy([...roots, ...t.fromC], false, true, stops);
    this.each([...meanwhile.keys()].filter(fn => !stops(fn)), (fn, ins) => {
      if (t.callsUnknown(ins)) t.p.diags.push(new Diag("task", "This can call code that is added later, while threads work ahead. Use standstill()", fn.module, fn.pos, ["by way of " + wayTo(fn, meanwhile)]));
      this.guard(fn, ins);
    });
    if (getenv("DOUGH_DUMP") !== ":beside") return;
    for (const fn of ahead.keys()) console.error("ahead: " + wayTo(fn, ahead));
    for (const fn of meanwhile.keys()) console.error("meanwhile: " + wayTo(fn, meanwhile));
    for (const g of this.sight.globals) console.error("seen: " + g.name);
    this.each(tried, (fn, ins) => void (ins.op === Op.CallValue && console.error("value: " + t.reach.targets(ins).length + " " + ins.ty!.name + " in " + fn.name)));
    this.each(tried, (fn, ins) => ins.place?.projs.forEach(s => void (s.field !== null && this.sight.follows(s.field) && console.error("field: " + s.field.owner.name + "." + s.field.name + " in " + fn.name))));
  }
}
