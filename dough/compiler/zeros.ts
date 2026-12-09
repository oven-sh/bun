"use dough";
import { Facts } from "./facts.ts";
import { keyOf } from "./surmise.ts";
import { B, Diag, Fn, Ins, Module, Op, PK, Place, VK, Var } from "./ir.ts";
import { Field, TK, Type } from "./types.ts";

const KEEP_THE_SIGN = ["trunc", "floor", "ceil", "round", "sqrt", "toFloat"];

/** Variables, fields, the elements of a type of array, or the results of a function. */
class Values {
  readonly to: Values[] = [];
  readonly from: Values[] = [];
  /** How many of `from` it takes for the sign to differ. */
  missing = 1;
  isShown = false;
  /** The next on the way to where it shows, and the place of a call or a store that leads here */
  onward: Values | null = null;
  place = "";
  /** For a `number`: it can be -0 here too, and those can get it from this. */
  isSigned = false;
  readonly signs: Values[] = [];
}

/** An integer is never -0, but what JavaScript computes in its place can be. Finds where the sign would show. */
export class Zeros {
  private readonly all = new Map<Var | Field | Fn, Values>();
  private readonly elements = new Map<int, Values>();
  private readonly sinks: Values[] = [];
  private readonly signed: Values[] = [];

  constructor(private readonly facts: Facts) {}

  private of(key: Var | Field | Fn): Values {
    let v = this.all.get(key);
    if (v === undefined) this.all.set(key, (v = new Values()));
    return v;
  }

  private inside(t: Type): Values {
    const id = this.facts.idOf(t);
    let v = this.elements.get(id);
    if (v === undefined) this.elements.set(id, (v = new Values()));
    return v;
  }

  private at(place: Place): Values {
    const last = place.projs.at(-1);
    if (last !== undefined) return last.kind === PK.Field ? this.of(last.field!) : this.inside(last.from);
    return place.deref ? this.inside(place.base.type) : this.of(place.base);
  }

  private way(from: Ins): string[] {
    const names: string[] = [];
    for (let v: Values | null = this.of(from.dst!); v !== null; v = v.onward) if (v.place !== "" && v.place !== names.at(-1)) names.push(v.place);
    return ["by way of " + names.join(" > ")];
  }

  private holdsZero(t: Type): boolean {
    if (t.kind === TK.Union) return t.members.some(m => this.holdsZero(m));
    return t.kind === TK.F64 || t.kind === TK.F32 || t === this.facts.p.types.mostly || (t.kind === TK.Int && t.lo <= 0 && t.hi >= 0);
  }

  private link(from: Values, to: Values, signs: boolean = true): void {
    from.to.push(to);
    to.from.push(from);
    if (signs) from.signs.push(to);
  }

  private flow(v: Var | null, to: Values, signs: boolean = true): void {
    if (v === null || !this.holdsZero(v.type)) return;
    if (v.kind !== VK.Const) this.link(this.of(v), to, signs);
    else if (Object.is(v.num, -0)) this.signed.push(to);
  }

  private show(v: Var): void {
    if (v.kind !== VK.Const && this.holdsZero(v.type)) this.sinks.push(this.of(v));
  }

  private readonly united = new Set<number>();

  private unite(a: Type, b: Type): void {
    if (a.kind < TK.Struct || b.kind < TK.Struct || this.united.has(a.id * 2 ** 26 + b.id)) return;
    this.united.add(a.id * 2 ** 26 + b.id);
    for (const x of a.kind === TK.Union ? a.members.slice() : [a]) {
      for (const y of b.kind === TK.Union ? b.members.slice() : [b]) {
        const c = (x.kind === TK.Ref ? x.elem! : x).cls;
        const d = (y.kind === TK.Ref ? y.elem! : y).cls;
        if (c === null || d === null || c === d || !c.isValue || !d.isValue || c.fields.length !== d.fields.length || c.fields.length === 0) continue;
        if (this.of(c.fields[0]).to.includes(this.of(d.fields[0]))) continue;
        for (let i = 0; i < c.fields.length; i++) {
          this.link(this.of(c.fields[i]), this.of(d.fields[i]));
          this.link(this.of(d.fields[i]), this.of(c.fields[i]));
        }
        for (let i = 0; i < c.fields.length; i++) this.unite(c.fields[i].type, d.fields[i].type);
      }
    }
  }

  /** It is -0 only if it differs. */
  private isPlain(v: Var): boolean {
    if (v.kind === VK.Const) return !Object.is(v.num, -0);
    return v.type.kind === TK.Int || (v.defs === 1 && !v.addressed && v.def?.op === Op.Conv && v.def.a!.type.kind === TK.Int);
  }

  /** `Math.min` and `max` look at the sign, but only to pass one on. */
  private chooses(m: Module, pos: i32): boolean {
    return ["$min", "$max"].map(name => this.facts.p.lib(name)).some(s => s.module === m && s.node.pos <= pos && pos < s.node.end);
  }

  private arithmetic(fn: Fn, ins: Ins, dst: Values): void {
    const a = ins.a!;
    const b = ins.b!;
    if (ins.name === "sign") return;
    if (ins.sub === B.Div && a.kind === VK.Const && this.chooses(ins.module ?? fn.module, ins.pos)) return;
    if (ins.sub === B.Div || ins.sub === B.Pow) this.show(b);
    if (ins.sub >= B.Lt || (ins.sub >= B.And && ins.sub <= B.UShr) || ins.sub === B.IMul) return;
    if (ins.sub === B.Add && this.isPlain(a) && this.isPlain(b)) {
      const both = new Values();
      both.missing = 2;
      this.flow(a, both);
      this.flow(b, both);
      return this.link(both, dst);
    }
    if (ins.sub === B.Max && [a, b].some(v => v.kind === VK.Const && v.num >= 0)) return;
    const isSum = ins.sub === B.Add || ins.sub === B.Sub;
    if (!isSum && ins.sub < B.Min && a.type.kind !== TK.Int) this.signed.push(dst);
    const signs = ins.sub !== B.Add || !(this.isPlain(a) || this.isPlain(b));
    if (!isSum || b.kind !== VK.Const || (b.num === 0 && (ins.sub === B.Sub) !== Object.is(b.num, -0))) this.flow(a, dst, signs);
    if (!isSum || !(a.kind === VK.Const || (ins.sub === B.Sub && this.isPlain(a))) || Object.is(a.num, -0)) this.flow(b, dst, signs && ins.sub !== B.Sub);
  }

  /** A guest does not take -0 from JavaScript for an integer. */
  private isSigned(v: Var): boolean {
    if (v.type.kind === TK.Any) return this.facts.p.guest === null;
    return v.kind === VK.Const ? Object.is(v.num, -0) : this.of(v).isSigned;
  }

  private primitive(ins: Ins): void {
    const dst = ins.dst;
    if (ins.name === "seal") return this.flow(ins.args[1], this.inside(this.facts.p.types.array(ins.ty!)));
    if (ins.name === "open") return this.link(this.inside(this.facts.p.types.array(ins.ty!)), this.of(dst!));
    const seen = ["viewAs", "ownedAs", "lastingAs"].includes(ins.name) ? dst!.type : ["bytesIn", "ownedBytes", "lastingBytes"].includes(ins.name) ? ins.args[0].type : null;
    if (seen !== null) this.signed.push(this.inside(seen));
    if (seen !== null && ins.ty!.kind !== TK.Int) this.sinks.push(this.inside(seen));
    const made = dst !== null && dst.type.elem !== null ? [dst] : [];
    const holders = ins.args.concat(made).map(a => (a.type.kind === TK.Ref ? a.type.elem! : a.type)).filter(t => t.elem !== null);
    for (const t of holders) if (dst !== null && dst.type === t.elem) this.link(this.inside(t), this.of(dst));
    if (dst !== null && dst.type.kind !== TK.Int && holders.length === 0 && !["floor", "toFloat", "clock"].includes(ins.name)) this.signed.push(this.of(dst));
    for (let i = 0; i < ins.args.length; i++) {
      const a = ins.args[i];
      if (ins.fn !== null) this.flow(a, this.of(ins.fn.params[i + 1]));
      else if (KEEP_THE_SIGN.includes(ins.name)) this.flow(a, this.of(dst!));
      else if (holders.length === 0 && a.type.kind !== TK.Int && ins.name !== "truncated") this.show(a);
      for (const t of holders) if (a.type === t.elem && (t.isPart() || (t.kind !== TK.Typed && t.kind !== TK.Slice))) this.flow(a, this.inside(t));
    }
  }

  private scan(fn: Fn, ins: Ins): void {
    const dst = ins.dst;
    if (dst !== null && this.holdsZero(dst.type)) this.of(dst).place = fn.name;
    switch (ins.op) {
      case Op.Conv:
        if (dst!.type.has(TK.Any)) return this.show(ins.a!);
        if (ins.a!.type.kind === TK.Any && dst!.type.has(TK.F64)) this.signed.push(this.of(dst!));
        this.unite(ins.a!.type, dst!.type);
        if (dst!.type.has(TK.Box)) return this.flow(ins.a, this.inside(dst!.type.member(TK.Box)!));
        if (this.holdsZero(dst!.type)) this.flow(ins.a, this.of(dst!), dst!.type.has(TK.F64) || dst!.type.has(TK.F32));
        return;
      case Op.Mov:
        if (!ins.negates && ins.name !== "count") this.flow(ins.a, this.of(dst!));
        return;
      case Op.Load:
      case Op.MoveOut:
        if (this.holdsZero(dst!.type)) this.link(this.at(ins.place!), this.of(dst!));
        return;
      case Op.Store:
      case Op.MoveIn: {
        const from = ins.place!.projs.at(-1)?.from;
        if (ins.place!.type.kind !== TK.Int || (from?.kind !== TK.Typed && from?.kind !== TK.Slice) || from!.name === "") this.flow(ins.a, this.at(ins.place!));
        return;
      }
      case Op.Addr:
      case Op.Borrow:
        if (!this.holdsZero(ins.place!.type)) return;
        this.link(this.at(ins.place!), this.inside(dst!.type));
        return this.link(this.inside(dst!.type), this.at(ins.place!));
      case Op.Bin:
        if (dst!.type.kind === TK.Bool || this.holdsZero(dst!.type)) this.arithmetic(fn, ins, this.of(dst!));
        return;
      case Op.Un:
        if (ins.sub !== B.Neg) return;
        this.signed.push(this.of(dst!));
        return this.flow(ins.a, this.of(dst!));
      case Op.Prim:
        return this.primitive(ins);
      case Op.Call:
      case Op.CallSlot:
      case Op.CallValue:
        if (ins.fn !== null && this.chooses(ins.fn.module, ins.fn.pos)) {
          const isAbove = ins.fn.name === "$max" && ins.args.some(v => v.kind === VK.Const && v.num >= 0 && this.isPlain(v));
          if (!isAbove) for (const v of ins.args) this.flow(v, this.of(dst!));
          return;
        }
        if (ins.fn?.name === "$integerOf" && ins.fn!.module.isLib) return;
        for (const t of this.facts.reach.targets(ins)) {
          const skip = t.params.length - ins.args.length;
          for (let i = 0; i < ins.args.length; i++) this.flow(ins.args[i], this.of(t.params[i + skip]));
          if (dst !== null && this.holdsZero(dst.type)) this.link(this.of(t), this.of(dst));
        }
        return;
      case Op.Ret:
        return this.flow(ins.a, this.of(fn));
      default:
    }
  }

  /** By wholes.ts or twins.ts */
  private isCleared(ins: Ins, fn: Fn): boolean {
    const guesses = this.facts.p.types.guesses;
    return ins.name === "sign" || (guesses !== null && guesses.unsigned.has(keyOf((ins.module ?? fn.module).path, ins.pos, ins.op === Op.Conv ? 1 : 0)));
  }

  run(): void {
    for (const fn of this.facts.reach.fns) for (const b of fn.blocks) for (const ins of b.ins) this.scan(fn, ins);
    for (let v = this.signed.pop(); v !== undefined; v = this.signed.pop()) {
      if (v.isSigned) continue;
      v.isSigned = true;
      for (const next of v.signs) this.signed.push(next);
    }
    const sources: Ins[] = [];
    const where: Fn[] = [];
    for (const fn of this.facts.reach.fns) {
      for (const b of fn.blocks) {
        for (const ins of b.ins) {
          if (!ins.dropsSign || (ins.module ?? fn.module).isLib || (ins.op === Op.Conv && !this.isSigned(ins.a!)) || this.isCleared(ins, fn)) continue;
          sources.push(ins);
          where.push(fn);
        }
      }
    }
    const work = sources.map(ins => this.of(ins.dst!));
    for (const v of work) v.missing = 0;
    for (let v = work.pop(); v !== undefined; v = work.pop()) for (const next of v.to) if (--next.missing === 0) work.push(next);
    for (const v of this.sinks) work.push(v);
    for (let v = work.pop(); v !== undefined; v = work.pop()) {
      if (v.isShown || v.missing > 0) continue;
      v.isShown = true;
      for (const before of v.from) {
        if (!before.isShown) before.onward = v;
        work.push(before);
      }
    }
    const said = new Set<string>();
    for (let i = 0; i < sources.length; i++) {
      const ins = sources[i];
      const m = ins.module ?? where[i].module;
      if (!this.of(ins.dst!).isShown || said.has(m.path + ins.pos)) continue;
      said.add(m.path + ins.pos);
      this.facts.p.diags.push(new Diag("zero", "In JavaScript this can be -0, and it gets to where that shows. Write '0 + x' or '0 - x'", m, ins.pos, this.way(ins)));
    }
  }
}
