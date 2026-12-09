"use dough";
import { getenv } from "dough";
import { Fn, Ins, Op, PK, Place, Var, VK } from "./ir.ts";
import { Reach } from "./reach.ts";
import { Field, TK, Type } from "./types.ts";

class Holder {
  readonly from: Holder[] = [];
  readonly made: Fn[] = [];
  isUnknown = false;
  seen = 0;
  all: Gc<Set<Fn>> | null = null;
  name = "";
}

function isFunction(t: Type): boolean {
  return t.has(TK.Fn) || (t.kind === TK.Union ? t.members.some(isFunction) : t.kind === TK.Class && t.cls!.isClosure);
}

/** Which functions a variable can hold, by the variables, fields, parameters and results that they go through. Not trusted. */
export class Origins {
  private readonly ofVars = new Map<Var, Holder>();
  private readonly ofFields = new Map<Field, Holder>();
  private readonly ofResults = new Map<Fn, Holder>();
  private readonly byName = new Map<string, Holder>();
  /** Those that stay in the function, and the views of them */
  private readonly lists = new Map<Var, Holder>();
  private round = 0;
  /** Where the trace has last been lost among much else */
  loose = "";

  /** `goesByType`: what comes from nobody knows where is one of those of its type. */
  constructor(
    private readonly reach: Reach,
    private readonly goesByType: boolean,
  ) {
    for (const fn of reach.fns) {
      if (fn.indirect && fn.params.at(0)?.type.cls?.code === fn) this.of(fn.params[0]).made.push(fn);
      if (fn.isEntry) for (const v of fn.params) if (isFunction(v.type)) this.lose(v);
      this.findLists(fn.blocks.flatMap(b => b.ins.slice()));
      for (const b of fn.blocks) for (const ins of b.ins) this.note(fn, ins);
    }
    for (const [name, h] of this.byName) h.name = name;
  }

  private findLists(all: Ins[]): void {
    for (const made of all.filter(ins => ins.op === Op.Zero && ins.dst!.type.kind === TK.Array && isFunction(ins.dst!.type.elem!))) {
      const views = new Set<Var>([made.dst!]);
      let stays = made.dst!.kind !== VK.Global;
      for (const v of views) {
        for (const ins of all) {
          const isWhole = ins.place?.base === v && ins.place!.projs.length === 0;
          if ((isWhole && ins.op === Op.Borrow) || (ins.a === v && ins.op === Op.Mov) || (ins.name === "elementsOf" && ins.args[0] === v)) views.add(ins.dst!);
          else if (ins.place?.base === v) stays &&= ins.op === Op.Len || (!isWhole && ins.op === Op.Load);
          else if (ins.a === v || ins.b === v || ins.args.includes(v)) stays &&= ins.op === Op.Drop || ins.name === "vecReserve" || (ins.name === "vecPush" && ins.args[1] !== v);
        }
        stays &&= all.filter(ins => ins.dst === v).length === 1;
      }
      if (stays) for (const v of views) this.lists.set(v, this.among(this.ofVars, made.dst!));
    }
  }

  private among<K>(all: Map<K, Holder>, key: K): Holder {
    let h = all.get(key);
    if (h === undefined) all.set(key, (h = new Holder()));
    return h;
  }

  private of(v: Var): Holder {
    const h = this.among(this.ofVars, v);
    if (v.kind === VK.Const && v.cell?.isClosure === true && h.made.length === 0) h.made.push(v.cell!.code!);
    return h;
  }

  private at(place: Place): Holder {
    const last = place.projs.at(-1);
    if (last === undefined) return place.deref ? this.among(this.byName, "cells") : this.of(place.base);
    if (last.kind !== PK.Field) return this.lists.get(place.base) ?? this.among(this.byName, last.kind === PK.Index ? "elements" : "cells");
    const f = last.field!;
    return f.owner.isValue && f.owner.sym === null ? this.among(this.byName, "." + f.name) : this.among(this.ofFields, f);
  }

  private ofType(t: Type): Fn[] {
    if (t.kind === TK.Union) return t.members.flatMap(it => this.ofType(it));
    return t.cls?.isClosure === true ? [t.cls!.code!] : (this.reach.closures.get(t)?.slice() ?? []);
  }

  private lose(v: Var): void {
    if (this.goesByType) this.of(v).made.push(...this.ofType(v.type));
    else this.of(v).isUnknown = true;
  }

  private inside(v: Var): Holder {
    return this.among(this.byName, v.type.has(TK.Box) || v.type.has(TK.Ref) ? "cells" : "anything");
  }

  private note(fn: Fn, ins: Ins): void {
    const dst = ins.dst, takes = dst !== null && isFunction(dst.type), gives = ins.a !== null && isFunction(ins.a.type);
    if (ins.op === Op.Mov || ins.op === Op.Conv) {
      if (takes) this.of(dst!).from.push(gives ? this.of(ins.a!) : this.inside(ins.a!));
      else if (gives) this.inside(dst!).from.push(this.of(ins.a!));
    } else if (ins.op === Op.Store || ins.op === Op.MoveIn) {
      if (gives) this.at(ins.place!).from.push(this.of(ins.a!));
    } else if (ins.op >= Op.Load && ins.op <= Op.MoveOut) {
      if (takes) return void this.of(dst!).from.push(this.at(ins.place!));
      if (!isFunction(ins.place!.type)) return;
      this.among(this.byName, "cells").from.push(this.at(ins.place!));
      this.at(ins.place!).from.push(this.among(this.byName, "cells"));
    } else if (ins.op === Op.New) {
      if (takes) this.of(dst!).made.push(dst!.type.cls!.code!);
    } else if (ins.op === Op.Prim) {
      const inner = ins.fn;
      if (inner !== null) this.of(dst!).made.push(inner);
      else if (takes) this.of(dst!).from.push(this.among(this.byName, "elements"), this.among(this.byName, "anything"));
      for (const [i, a] of ins.args.entries()) if (isFunction(a.type)) (inner !== null && ins.name === "frame" ? this.of(inner.params[i + 1]) : (this.lists.get(ins.args[0]) ?? this.among(this.byName, "elements"))).from.push(this.of(a));
    } else if (ins.op >= Op.Call && ins.op <= Op.CallValue) {
      const isPassed = (a: Var, i: int): boolean => (i > 0 || ins.op !== Op.CallValue) && isFunction(a.type);
      if (!takes && !ins.args.some(isPassed)) return;
      for (const t of this.reach.targets(ins)) {
        if (takes) this.of(dst!).from.push(this.among(this.ofResults, t));
        if (takes && t.blocks.length === 0) this.lose(dst!);
        for (const [i, a] of ins.args.entries()) if (i < t.params.length && isPassed(a, i)) this.of(t.params[i]).from.push(this.of(a));
      }
    } else if (ins.op === Op.Ret) {
      if (gives) this.among(this.ofResults, fn).from.push(this.of(ins.a!));
    } else if (takes && ins.op !== Op.Zero) {
      this.lose(dst!);
    }
  }

  private gather(start: Holder): Gc<Set<Fn>> | null {
    const all = new Set<Fn>(), left = [start];
    start.seen = ++this.round;
    for (let h = left.pop(); h !== undefined; h = left.pop()) {
      if (h.isUnknown) return (this.loose = "unknown"), null;
      for (const fn of h.made) all.add(fn);
      this.loose ||= h.name;
      for (const next of h.from) {
        if (next.seen === this.round) continue;
        next.seen = this.round;
        if (next.all === null) left.push(next);
        else for (const fn of next.all) all.add(fn);
      }
    }
    return all;
  }

  private readonly forgets: i32 = Number(getenv("DOUGH_FORGETS") ?? 0) | 0;

  private said(h: Holder): Gc<Set<Fn>> | null {
    const all = (h.all ??= this.gather(h));
    return all === null || this.forgets === 0 ? all : new Set<Fn>([...all].filter(fn => fn.module.isLib || (fn.id + this.forgets) % 3 !== 0));
  }

  inVariable(v: Var): Gc<Set<Fn>> | null {
    return this.said(this.of(v));
  }

  inField(f: Field): Gc<Set<Fn>> | null {
    return this.said(f.owner.isValue && f.owner.sym === null ? this.among(this.byName, "." + f.name) : this.among(this.ofFields, f));
  }

  inRowsOrCells(): Gc<Set<Fn>> | null {
    const h = this.among(this.byName, "either");
    if (h.from.length === 0) h.from.push(this.among(this.byName, "elements"), this.among(this.byName, "cells"));
    return this.said(h);
  }

  targets(call: Ins): Fn[] {
    if (call.op !== Op.CallValue) return this.reach.targets(call).slice();
    let start = this.of(call.args[0]);
    for (let left = 8; left > 0 && start.from.length === 1 && start.made.length === 0 && !start.isUnknown; left--) start = start.from[0];
    const all = (start.all ??= this.gather(start));
    return this.reach.targets(call).filter(t => all === null || all.has(t));
  }
}
