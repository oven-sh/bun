"use dough";
import { countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, PK, Place, Proj, VK, Var } from "./ir.ts";
import { Program } from "./program.ts";
import { eachOperand } from "./template.ts";
import { Rep, TK, Type } from "./types.ts";

function made(op: Op, dst: Var | null, a: Var | null, place: Place | null, like: Ins): Ins {
  const ins = new Ins(op, like.pos);
  ins.dst = dst;
  ins.a = a;
  ins.place = place;
  ins.module = like.module;
  ins.site = like.site;
  return ins;
}

function whole(ins: Ins): Var | null {
  return ins.place !== null && ins.place.isVar() && ins.place.base.kind < VK.Global ? ins.place.base : null;
}

function asksForValue(test: Ins): boolean {
  return test.ty!.has(TK.Struct) || test.ty!.has(TK.Ref);
}

/** A value that is set in several places is taken apart into variables, and one that may be missing into a flag and the value. C compilers pass these on through memory. */
export class Parts {
  private readonly parts = new Map<Var, Var[]>();
  private readonly wanted = new Set<Var>();

  constructor(private readonly p: Program) {}

  private isSimple(t: Type): boolean {
    const ts = this.p.types, fields = t.kind === TK.Struct ? t.cls!.fields : [];
    return fields.length > 0 && fields.length <= 8 && !ts.holdsSecret(t) && fields.every(f => ts.isCopy(ts.fieldType(t, f)) && f.type.room === 0 && f.type.kind !== TK.Simd);
  }

  private valueIn(t: Type): Type | null {
    const some = t.kind === TK.Union && t.rep === Rep.Tagged && t.members.length === 2 && t.members.some(m => m.isNullish()) ? t.member(TK.Struct) : null;
    return some !== null && this.isSimple(some) ? some : null;
  }

  private newVar(fn: Fn, type: Type): Var {
    const v = new Var(fn.vars.length, VK.Temp, type);
    fn.vars.push(v);
    return v;
  }

  /** The variable that a view is of. */
  private viewed(v: Var): Var | null {
    const def = v.defs === 1 && !v.addressed && v.kind < VK.Global ? v.def : null;
    if (def === null || !this.p.types.holdsView(v.type)) return null;
    return def.op === Op.Borrow ? whole(def) : def.op === Op.Mov ? this.viewed(def.a!) : null;
  }

  /** What is done through a view of a variable is done to the variable. Copies between variables are all written in one way. */
  private simplify(fn: Fn): void {
    countDefinitions(fn);
    const used = new Set<Var>();
    for (const b of fn.blocks.toReversed()) {
      for (const ins of b.ins.toReversed()) {
        const of = ins.place?.deref === true ? this.viewed(ins.place!.base) : null;
        if (of !== null && this.isSimple(of.type) && ins.place!.base.type.elem === of.type) ins.place = new Place(of, false, ins.place!.projs.slice(), ins.place!.type);
        const v = whole(ins);
        if (v !== null && !v.zeroed && ins.op !== Op.Borrow && ins.op !== Op.Addr && (this.isSimple(v.type) || this.valueIn(v.type) !== null)) {
          if (ins.dst === null) ins.dst = v;
          else ins.a = v;
          ins.op = Op.Mov;
          ins.place = null;
        }
        if (ins.dst !== null && !used.has(ins.dst) && this.viewed(ins.dst) !== null) ins.op = Op.Nop;
        else eachOperand(ins, each => void used.add(each));
      }
      b.ins = b.ins.filter(ins => ins.op !== Op.Nop);
    }
    countDefinitions(fn);
  }

  /** Without those that are copied to or from one that is not among them. */
  private closed(fn: Fn, all: Set<Var>): void {
    for (let size = -1; size !== all.size; ) {
      size = all.size;
      for (const b of fn.blocks) for (const ins of b.ins) if (ins.op === Op.Mov && all.has(ins.a!) !== all.has(ins.dst!)) for (const v of [ins.a!, ins.dst!]) all.delete(v);
    }
  }

  private unwrap(fn: Fn): void {
    const ts = this.p.types, all = new Set<Var>(fn.vars.filter(v => this.valueIn(v.type) !== null && v.kind !== VK.Param && !v.zeroed));
    for (const b of all.size === 0 ? [] : fn.blocks) {
      for (const ins of b.ins) {
        const isWrapped = ins.op === Op.Conv && !ins.checked && (ins.a!.type.isNullish() || ins.a!.type === this.valueIn(ins.dst!.type));
        if (ins.dst !== null && !isWrapped && (ins.op !== Op.Mov || ins.a!.type !== ins.dst.type)) all.delete(ins.dst);
        eachOperand(ins, v => {
          const of = this.viewed(v) ?? v, value = this.valueIn(of.type), isView = of !== v;
          const isTaken = ins.op === Op.Conv && !ins.checked && value !== null && ins.dst!.type === (isView ? ts.borrowed(value) : value);
          const isPassed = isView ? ins.op === Op.Mov && this.viewed(ins.dst!) === of : ins.op === Op.Mov || (ins.op === Op.Borrow && this.viewed(ins.dst!) === v);
          const isAsked = ins.op === Op.Is && ins.name === "" && asksForValue(ins) !== of.type.members.some(m => m.isNullish() && ins.ty!.has(m.kind));
          if (!isTaken && !isPassed && !isAsked) all.delete(of);
        });
      }
    }
    this.closed(fn, all);
    const flags = new Map<Var, Var>(), values = new Map<Var, Var>();
    const flagOf = (v: Var): Var => flags.get(v) ?? flags.set(v, this.newVar(fn, ts.bool)).get(v)!;
    for (const v of all) this.wanted.add(values.set(v, this.newVar(fn, this.valueIn(v.type)!)).get(v)!);
    for (const b of all.size === 0 ? [] : fn.blocks) {
      for (const ins of b.ins.splice(0)) {
        const from = ins.a ?? whole(ins), of = from === null ? null : (this.viewed(from) ?? from), to = ins.dst;
        if (to !== null && all.has(to) && ins.op === Op.Conv) {
          const isSome = !from!.type.isNullish(), says = isSome ? ts.yes : ts.no;
          b.ins.push(made(Op.Conv, flagOf(to), this.p.constant(says, says.lo, ""), null, ins), made(isSome ? Op.Mov : Op.Zero, values.get(to)!, isSome ? from : null, null, ins));
        } else if (of === null || !all.has(of)) {
          b.ins.push(ins);
        } else if (ins.op === Op.Is) {
          b.ins.push(made(asksForValue(ins) ? Op.Mov : Op.Un, to, flagOf(from!), null, ins));
          if (!asksForValue(ins)) b.last().sub = B.Not;
        } else if (ins.op === Op.Conv) {
          const value = values.get(of)!;
          b.ins.push(of === from ? made(Op.Mov, to, value, null, ins) : made(Op.Borrow, to, null, new Place(value, false, [], value.type), ins));
        } else {
          b.ins.push(made(Op.Mov, flagOf(to!), flagOf(from!), null, ins));
          if (all.has(to!)) b.ins.push(made(Op.Mov, values.get(to!)!, values.get(of)!, null, ins));
        }
      }
    }
  }

  private field(v: Var, i: int): Place {
    const f = v.type.cls!.fields[i], t = this.p.types.fieldType(v.type, f);
    return new Place(v, false, [new Proj(PK.Field, f, null, v.type, t)], t);
  }

  /** Something for the fields that are not set at once. */
  private clear(fn: Fn, b: Block, ins: Ins, after: Ins[]): void {
    const v = ins.dst!, parts = this.parts.get(v)!.slice(), isAbout = (each: Ins, i: int): boolean => each.a === v || each.args.includes(v) || (each.place?.base === v && each.place!.projs[0].field!.index === i);
    const open = parts.filter((part, i) => {
      const next = after.find(each => isAbout(each, i));
      return !part.type.isSingleton() && (next?.op !== Op.Store || next!.a === v || next!.place!.projs.length > 1);
    });
    if (open.some(part => part.type.kind !== TK.Int)) b.ins.push(ins);
    if (open.some(part => part.type.kind !== TK.Int)) ins.dst = this.newVar(fn, v.type);
    for (const part of open) {
      const n = part.type.lo <= 0 && part.type.hi >= 0 ? 0 : part.type.lo;
      if (part.type.kind === TK.Int) b.ins.push(made(Op.Mov, part, this.p.constant(this.p.types.range(n, n), n, ""), null, ins));
      else b.ins.push(made(Op.Load, part, null, this.field(ins.dst!, parts.indexOf(part)), ins));
    }
  }

  private rewrite(fn: Fn, b: Block, ins: Ins, after: Ins[]): void {
    const to = ins.dst === null ? undefined : this.parts.get(ins.dst)?.slice(), inner = ins.place === null ? undefined : this.parts.get(ins.place.base)?.slice();
    if (to !== undefined && ins.op === Op.Zero) return this.clear(fn, b, ins, after);
    if (to !== undefined && ins.op === Op.Mov && ins.a!.type === ins.dst!.type) {
      const from = this.parts.get(ins.a!)?.slice();
      for (let i = 0; i < to.length; i++) if (!to[i].type.isSingleton()) b.ins.push(from !== undefined ? made(Op.Mov, to[i], from[i], null, ins) : made(Op.Load, to[i], null, this.field(ins.a!, i), ins));
      return;
    }
    const assembled = (v: Var): Var => {
      const from = this.parts.get(v)?.slice();
      if (from === undefined) return v;
      const all = this.newVar(fn, v.type);
      b.ins.push(made(Op.Zero, all, null, null, ins), ...from.map((part, i) => made(Op.Store, null, part, this.field(all, i), ins)).filter(each => !each.a!.type.isSingleton()));
      return all;
    };
    if (ins.a !== null) ins.a = assembled(ins.a);
    ins.args = ins.args.map(assembled);
    const part = inner?.at(ins.place!.projs[0].field!.index);
    if (part !== undefined && ins.place!.projs.length > 1) ins.place = new Place(part, false, ins.place!.projs.slice(1), ins.place!.type);
    else if (part !== undefined) return this.rewrite(fn, b, ins.op === Op.Load ? made(Op.Mov, ins.dst, part, null, ins) : made(Op.Mov, part, ins.a, null, ins), []);
    b.ins.push(ins);
    if (to === undefined) return;
    ins.dst = this.newVar(fn, ins.dst!.type);
    for (let i = 0; i < to.length; i++) if (!to[i].type.isSingleton()) b.ins.push(made(Op.Load, to[i], null, this.field(ins.dst, i), ins));
  }

  private takeApart(fn: Fn): boolean {
    const kept = new Set<Var>(), set = new Map<Var, Block>();
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if (ins.dst !== null && set.has(ins.dst)) this.wanted.add(ins.dst);
        if (ins.dst !== null) set.set(ins.dst, b);
        if (ins.op === Op.Store && !ins.place!.deref && set.get(ins.place!.base) !== b) this.wanted.add(ins.place!.base);
        const place = ins.place, isField = place !== null && place.projs.length > 0 && (place.projs.length === 1 ? ins.op === Op.Load || ins.op === Op.Store : place.projs[1].from.kind === TK.Struct);
        if (place !== null && !isField) kept.add(place.base);
        if (ins.op === Op.Drop || ins.op === Op.Is || (ins.op > Op.Prim && ins.op < Op.Jmp)) eachOperand(ins, v => void kept.add(v));
      }
    }
    const isFit = (v: Var): boolean => v.kind < VK.Global && v.kind !== VK.Param && !v.zeroed && !kept.has(v) && this.isSimple(v.type);
    for (let size = -1; size !== this.wanted.size; ) {
      size = this.wanted.size;
      for (const b of fn.blocks) for (const ins of b.ins) if (ins.op === Op.Mov && [ins.a!, ins.dst!].some(v => this.wanted.has(v) && isFit(v))) this.wanted.add(ins.a!).add(ins.dst!);
    }
    this.parts.clear();
    for (const v of this.wanted) if (isFit(v)) this.parts.set(v, v.type.cls!.fields.map(f => this.newVar(fn, this.p.types.fieldType(v.type, f))));
    this.wanted.clear();
    for (const list of this.parts.values()) for (const part of list) this.wanted.add(part);
    for (const b of this.parts.size === 0 ? [] : fn.blocks) {
      const all = b.ins.splice(0);
      for (let i = 0; i < all.length; i++) this.rewrite(fn, b, all[i], all[i].op === Op.Zero ? all.slice(i + 1) : []);
    }
    return this.parts.size > 0;
  }

  /** To read at once what has just been written field by field takes long. */
  swapByFields(fn: Fn): void {
    const isSwap = (ins: Ins): boolean => ins.op === Op.Prim && ins.name === "vecSwap" && this.isSimple(ins.ty!);
    const isChanged = (t: Type): boolean => fn.blocks.some(b => b.ins.some(ins => ins.op === Op.Store && ins.place!.projs.at(-1)?.from === t && !ins.place!.isInVariable(ins.place!.projs.length)));
    for (const b of fn.blocks.filter(each => each.ins.some(ins => isSwap(ins) && isChanged(ins.ty!)))) {
      for (const ins of b.ins.splice(0)) {
        if (!isSwap(ins)) {
          b.ins.push(ins);
          continue;
        }
        const t = ins.ty!, ts = this.p.types, fields = t.cls!.fields.filter(f => !f.type.isSingleton()).map(f => new Proj(PK.Field, f, null, t, ts.fieldType(t, f)));
        const element = (i: Var): Place => new Place(ins.args[0], true, [new Proj(PK.Index, null, i, ins.args[0].type.elem!, t)], t);
        const views = ins.args.slice(1).map(i => made(Op.Borrow, this.newVar(fn, ts.borrowed(t)), null, element(i), ins));
        const values = views.map(v => fields.map(f => made(Op.Load, this.newVar(fn, f.type), null, new Place(v.dst!, true, [f], f.type), ins)));
        b.ins.push(...views, ...values[0], ...values[1]);
        for (const i of [0, 1]) b.ins.push(...fields.map((f, k) => made(Op.Store, null, values[i][k].dst, new Place(views[1 - i].dst!, true, [f], f.type), ins)));
      }
    }
  }

  run(fn: Fn): void {
    if (fn.isTable || fn.cold || fn.resumable || fn.directives.includes("use threaded") || !fn.vars.some(v => this.isSimple(v.type))) return;
    this.wanted.clear();
    this.simplify(fn);
    this.unwrap(fn);
    for (let round = 0; round < 3; round++) {
      this.simplify(fn);
      if (!this.takeApart(fn)) return;
    }
    countDefinitions(fn);
  }
}
