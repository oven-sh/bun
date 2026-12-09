"use dough";
import { countDefinitions } from "./inline.ts";
import { Block, Fn, Ins, Op, PK, Place, Proj, successors, Var, VK } from "./ir.ts";
import { Program } from "./program.ts";
import { eachOperand } from "./template.ts";
import { Field, TK } from "./types.ts";

function isSame(a: Place, b: Place): boolean {
  return a.base === b.base && a.deref === b.deref && a.projs.length === b.projs.length && a.projs.every((s, i) => s.kind === b.projs[i].kind && s.field === b.projs[i].field && s.index === b.projs[i].index);
}

class Held {
  constructor(
    readonly place: Place,
    readonly v: Var,
  ) {}
}

/** `place = place.withX(x)` stores `x`, and leaves alone what is there already. All that reasons about memory takes a value to be stored whole, so this comes later. */
export class Amend {
  /** What places outside of variables have now. */
  private held: Held[] = [];
  private readonly first = new Map<Var, Var>();
  /** Fields of variables, and what has been loaded from them or put there. */
  private loaded: Held[] = [];
  private put: Held[] = [];
  private readonly exposed = new Set<Var>();

  constructor(private readonly p: Program) {}

  private isWanted(ins: Ins): boolean {
    return ins.op === Op.Store && !ins.init && !ins.place!.isInVariable(ins.place!.projs.length) && !ins.place!.isWeak() && ins.a!.type === ins.place!.type;
  }

  private root(v: Var): Var {
    return this.first.get(v) ?? v;
  }

  private named(place: Place): Place {
    return new Place(this.root(place.base), place.deref, place.projs.map(s => (s.index === null ? s : new Proj(s.kind, null, this.root(s.index), s.from, s.type))), place.type);
  }

  private fieldOf(all: Held[], of: Var[], f: Field): Var[] {
    return all.filter(h => of.includes(h.place.base) && h.place.projs[0].field === f).map(h => h.v);
  }

  private forget(v: Var): void {
    const stays = (h: Held): boolean => h.v !== v && h.place.base !== v && !h.place.projs.some(s => s.index === v);
    this.held = this.held.filter(stays);
    this.loaded = this.loaded.filter(stays);
    this.put = this.put.filter(stays);
    this.first.delete(v);
    for (const [copy, from] of this.first) if (from === v) this.first.delete(copy);
  }

  /** The ways to what differs between `now` and what is in `place`, which `old` has too. */
  private changes(now: Var | undefined, place: Place, old: Var[]): Proj[][] {
    const same = [...old, ...this.held.filter(h => isSame(h.place, place)).map(h => h.v)];
    if (now !== undefined && same.includes(now)) return [];
    if (now === undefined || now.type.kind !== TK.Struct) return [new Array<Proj>()];
    const all: Proj[][] = [], fields = now.type.cls!.fields.filter(f => !f.type.isSingleton());
    for (const f of fields) {
      const step = new Proj(PK.Field, f, null, now.type, this.p.types.fieldType(now.type, f));
      const part = this.fieldOf(this.put, [now], f).at(0), before = [...this.fieldOf(this.loaded, same, f), ...this.fieldOf(this.put, same, f)];
      for (const way of this.changes(part, place.extend(step), before)) all.push([step, ...way]);
    }
    return all.length >= fields.length ? [new Array<Proj>()] : all;
  }

  private amended(fn: Fn, ins: Ins, into: Ins[]): boolean {
    const place = ins.place!, ways = this.changes(this.root(ins.a!), this.named(place), []);
    if (ways.length === 1 && ways[0].length === 0) return false;
    for (const way of ways) {
      const load = new Ins(Op.Load, ins.pos), store = ins.clone(), type = way.at(-1)!.type;
      fn.vars.push((load.dst = new Var(fn.vars.length, VK.Temp, type)));
      load.place = new Place(ins.a!, false, way.slice(), type);
      load.origin = store.origin = ins.origin;
      store.a = load.dst;
      const steps = place.projs.map(s => {
        const copy = new Proj(s.kind, s.field, s.index, s.from, s.type);
        copy.checked = s.checked;
        return copy;
      });
      store.place = new Place(place.base, place.deref, [...steps, ...way], type);
      into.push(load, store);
    }
    return true;
  }

  private step(fn: Fn, ins: Ins, into: Ins[]): void {
    const place = ins.place, dst = ins.dst, isInside = place !== null && place.isInVariable(place.projs.length) && place.base.kind < VK.Global;
    const isField = isInside && place!.projs.length === 1 && !this.exposed.has(place!.base);
    if (!(this.isWanted(ins) && this.amended(fn, ins, into))) into.push(ins);
    if (dst !== null) this.forget(dst);
    if (ins.op === Op.Store && isInside) {
      const others = this.put.filter(h => h.place.base === place!.base && h.place.projs[0].field !== place!.projs.at(0)?.field);
      this.forget(place!.base);
      if (place!.projs.length > 0) this.put.push(...others);
      if (isField && !this.exposed.has(ins.a!)) this.put.push(new Held(place!, this.root(ins.a!)));
      if (this.exposed.has(place!.base)) this.held = [];
    } else if (ins.op === Op.Load && !this.exposed.has(dst!)) {
      const known = isField ? this.fieldOf(this.put, [this.root(place!.base)], place!.projs[0].field!).at(0) : undefined;
      if (known !== undefined && known.type === dst!.type) this.first.set(dst!, known);
      else if (isField) this.loaded.push(new Held(new Place(this.root(place!.base), false, place!.projs.slice(), place!.type), dst!));
      else if (!isInside && !place!.isWeak() && place!.base !== dst && !place!.projs.some(s => s.index === dst)) this.held.push(new Held(this.named(place!), dst!));
    } else if (ins.op === Op.Mov || (ins.op === Op.Conv && !ins.wraps && ins.a!.type.kind === TK.Int && dst!.type.kind === TK.Int)) {
      if ((ins.a!.type === dst!.type || dst!.type.kind === TK.Int) && ins.a !== dst && !this.exposed.has(dst!) && !this.exposed.has(ins.a!) && ins.a!.kind !== VK.Global) this.first.set(dst!, this.root(ins.a!));
    } else if (ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut || ins.op === Op.Drop || (ins.op >= Op.Call && ins.op <= Op.Prim) || ins.op === Op.Catch || ins.op === Op.Suspend) {
      if (isInside) this.forget(place!.base);
      this.held = [];
      if (this.isWanted(ins) && !this.exposed.has(ins.a!)) this.held.push(new Held(this.named(place!), this.root(ins.a!)));
    }
    if (dst !== null && this.exposed.has(dst)) this.held = [];
  }

  run(fn: Fn): void {
    if (fn.isTable || fn.cold || fn.resumable || !fn.blocks.some(b => b.ins.some(ins => this.isWanted(ins) && ins.a!.type.kind === TK.Struct))) return;
    const used = new Set<Var>(), ways = new Map<Block, int>();
    for (const b of fn.blocks) {
      for (const ins of b.ins) eachOperand(ins, v => void used.add(v));
      for (const ins of b.ins) if (ins.handler !== null) ways.set(ins.handler, 2);
    }
    this.exposed.clear();
    for (const b of fn.blocks) {
      for (const ins of b.ins) if ((ins.op === Op.Addr || ins.op === Op.Borrow) && !ins.place!.deref && used.has(ins.dst!)) this.exposed.add(ins.place!.base);
      successors(b.last(), to => void ways.set(to, (ways.get(to) ?? 0) + 1));
    }
    let before: Block | null = null;
    for (const b of fn.blocks) {
      if (before?.last().op !== Op.Jmp || before.last().to !== b || ways.get(b) !== 1) {
        this.held = [];
        this.loaded = [];
        this.put = [];
        this.first.clear();
      }
      for (const ins of b.ins.splice(0)) this.step(fn, ins, b.ins);
      before = b;
    }
    countDefinitions(fn);
  }
}
