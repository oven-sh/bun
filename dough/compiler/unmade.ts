"use dough";
import { countDefinitions } from "./inline.ts";
import { Fn, Ins, Op, Place, Proj, PK, VK, Var } from "./ir.ts";
import { Program } from "./program.ts";
import { eachOperand } from "./template.ts";
import { ClassInfo, TK } from "./types.ts";

/** The variables that pass objects on to each other. */
class Group {
  readonly vars = new Set<Var>();
  isSeen = false;
  isGiven = false;
  isReturned = false;
  isChanged = false;
}

function made(op: Op, dst: Var | null, a: Var | null, place: Place | null, like: Ins): Ins {
  const ins = new Ins(op, like.pos);
  ins.dst = dst;
  ins.a = a;
  ins.place = place;
  ins.module = like.module;
  ins.site = like.site;
  return ins;
}

/** An object that nothing gets to see but the function that makes it is not made. Its fields are variables. */
export class Unmade {
  private readonly groups = new Map<Var, Group>();
  private readonly fields = new Map<Var, Var[]>();

  constructor(private readonly p: Program) {}

  private isPlain(c: ClassInfo): boolean {
    const ts = this.p.types;
    return c.tail === null && !c.isClosure && !c.isStage && c !== this.p.staged && c.fields.length <= 8 && c.fields.every(f => ts.isCopy(f.type) && !ts.holdsSecret(f.type) && f.type.room === 0);
  }

  private groupOf(v: Var): Group {
    if (!this.groups.has(v)) this.groups.set(v, new Group());
    const g = this.groups.get(v)!;
    g.vars.add(v);
    return g;
  }

  private isPassed(ins: Ins): boolean {
    return ins.op === Op.Mov && ins.a!.type === ins.dst!.type && ins.a!.kind < VK.Global;
  }

  /** What is set once to what is set once is another name for that. */
  private first(v: Var): Var {
    return v.defs === 1 && v.def !== null && this.isPassed(v.def) && v.def.a!.defs === 1 ? this.first(v.def.a!) : v;
  }

  private gather(fn: Fn): void {
    for (const b of fn.blocks) for (const ins of b.ins) if (ins.op === Op.New && this.isPlain(ins.dst!.type.cls!)) this.groupOf(ins.dst!);
    for (let size = -1; size < this.groups.size; ) {
      size = this.groups.size;
      for (const b of fn.blocks) {
        for (const ins of b.ins) {
          if (!this.isPassed(ins) || !(this.groups.has(ins.dst!) || (this.groups.has(ins.a!) && ins.a!.kind !== VK.Param))) continue;
          if (ins.a!.kind === VK.Param) continue;
          const into = this.groupOf(ins.dst!);
          for (const v of [...this.groupOf(ins.a!).vars]) this.groups.set(v, into);
          for (const [v, g] of this.groups) if (g === into) into.vars.add(v);
        }
      }
    }
  }

  private isField(ins: Ins): boolean {
    return (ins.op === Op.Load || ins.op === Op.Store) && ins.place!.deref && ins.place!.projs.length === 1 && ins.place!.projs[0].field?.isGhost !== true;
  }

  private judge(fn: Fn): void {
    for (const b of fn.blocks) {
      const fresh = new Set<Var>();
      for (const ins of b.ins) {
        const to = ins.dst === null ? undefined : this.groups.get(ins.dst), passes = to !== undefined && this.isPassed(ins) && this.groups.has(ins.a!);
        if (to !== undefined && ins.op !== Op.New && !passes) to.isGiven = true;
        if (to !== undefined) to.isSeen ||= ins.throws || ins.dst!.addressed || ins.dst!.zeroed || ins.dst!.kind === VK.Param;
        if (ins.op === Op.New) fresh.add(ins.dst!);
        if (passes && this.first(ins.dst!) === ins.dst) for (const v of [ins.a!, ins.dst!]) fresh.delete(this.first(v));
        eachOperand(ins, v => {
          const g = this.groups.get(v);
          if (g === undefined || passes) return;
          if (ins.op === Op.Ret) g.isReturned = true;
          else if (!this.isField(ins) || ins.a === v) g.isSeen = true;
          else if (ins.op === Op.Store) g.isChanged ||= !fresh.has(this.first(v));
        });
      }
    }
    for (const [v, g] of this.groups) {
      const isShared = [...g.vars].some(each => each.defs > 1);
      const lasts = v.type.cls!.fields.every(f => f.readonly);
      g.isSeen ||= (isShared && g.isChanged) || (g.isGiven && (g.isReturned || !lasts)) || (g.isReturned && !isShared);
    }
  }

  private fieldsOf(fn: Fn, given: Var): Var[] {
    const v = this.first(given);
    if (!this.fields.has(v)) {
      const size = fn.vars.length;
      for (const f of v.type.cls!.fields) fn.vars.push(new Var(fn.vars.length, VK.Temp, f.type));
      this.fields.set(v, fn.vars.slice(size));
    }
    return this.fields.get(v)!.slice();
  }

  private placeOf(v: Var, i: int): Place {
    const f = v.type.cls!.fields[i];
    return new Place(v, true, [new Proj(PK.Field, f, null, v.type, f.type)], f.type);
  }

  private replace(fn: Fn, ins: Ins, into: Ins[]): void {
    const isGone = (v: Var | null): boolean => v !== null && this.groups.get(v)?.isSeen === false;
    if (ins.place !== null && isGone(ins.place.base)) {
      const field = this.fieldsOf(fn, ins.place.base)[ins.place.projs[0].field!.index];
      into.push(ins.op === Op.Load ? made(Op.Mov, ins.dst, field, null, ins) : made(Op.Mov, field, ins.a, null, ins));
    } else if (ins.op === Op.Ret && isGone(ins.a)) {
      const all = this.fieldsOf(fn, ins.a!), object = new Var(fn.vars.length, VK.Temp, ins.a!.type);
      fn.vars.push(object);
      into.push(made(Op.New, object, null, null, ins), ...all.map((field, i) => made(Op.Store, null, field, this.placeOf(object, i), ins)), ins);
      ins.a = object;
    } else if (!isGone(ins.dst)) {
      into.push(ins);
    } else if (ins.op !== Op.New && this.first(ins.dst!) === ins.dst) {
      const isCopy = ins.op === Op.Mov && isGone(ins.a), from = isCopy ? this.fieldsOf(fn, ins.a!) : [];
      if (!isCopy) into.push(ins);
      into.push(...this.fieldsOf(fn, ins.dst!).map((field, i) => (isCopy ? made(Op.Mov, field, from[i], null, ins) : made(Op.Load, field, null, this.placeOf(ins.dst!, i), ins))));
    }
  }

  run(fn: Fn): void {
    if (fn.isTable || fn.directives.includes("use threaded") || !fn.blocks.some(b => b.ins.some(ins => ins.op === Op.New && this.isPlain(ins.dst!.type.cls!)))) return;
    countDefinitions(fn);
    this.groups.clear();
    this.fields.clear();
    this.gather(fn);
    this.judge(fn);
    if ([...this.groups.values()].every(g => g.isSeen)) return;
    for (const b of fn.blocks) for (const ins of b.ins.splice(0)) this.replace(fn, ins, b.ins);
  }
}
