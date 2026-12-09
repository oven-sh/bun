"use dough";
import { getenv } from "dough";
import { Effects, Ids } from "./effects.ts";
import { Block, Diag, Fn, Ins, lineOf, Op, VK, Var, successors } from "./ir.ts";
import { Bits } from "./moves.ts";
import { ClassInfo, Field, TK } from "./types.ts";

/** Checks that no field and no global is read before it is set. */
export class Inits {
  /** The classes whose constructors store `this` somewhere. */
  private readonly published = new Map<ClassInfo, boolean>();

  constructor(readonly e: Effects) {}

  private report(fn: Fn, message: string, pos: i32, unset: Field[] = [], isByThrow: boolean = false): void {
    for (const f of unset) this.e.p.beginUnset(f, isByThrow && f.owner === fn.cls);
    this.e.p.diags.push(new Diag("uninitialized", message, fn.module, pos, []));
  }

  private check(g: Var, through: Fn, where: string): void {
    if (!g.checkedInit && getenv("DOUGH_DUMP") === "unset") console.error(where + " may read " + g.name + " through " + this.wayTo(g, through));
    g.checkedInit = true;
  }

  private wayTo(g: Var, from: Fn): string {
    const before = new Map<Fn, string>([[from, from.name]]);
    for (const [fn, way] of before) {
      if (fn.blocks.some(b => b.ins.some(ins => ins.place?.base === g))) return way;
      for (const t of this.e.reach.callees.get(fn)!) if (!before.has(t)) before.set(t, way + " > " + t.name);
    }
    return "";
  }

  private fieldsBelow(c: ClassInfo, into: Field[]): void {
    for (const sub of c.subs) {
      for (const f of [...sub.fields, ...this.hintsOf(sub)]) if (f.owner === sub) into.push(f);
      if (sub.brand !== null) into.push(sub.brand);
      this.fieldsBelow(sub, into);
    }
  }

  /** They count as unset until the constructor is through. */
  private hintsOf(c: ClassInfo): Field[] {
    return c.ghosts.filter(f => f.isHint && f.owner === c);
  }

  /** A field that has been declared is `undefined`. */
  private needsValue(f: Field): boolean {
    return (f.type.kind !== TK.Undef || ((f.isParameter || this.hasInitializer(f)) && this.e.p.mustBeThere(f))) && f.name !== "$final";
  }

  /** The field of `self` that `ins` reads or sets. */
  private fieldIn(fn: Fn, ins: Ins): Field | null {
    const isSelf = (v: Var): boolean => this.e.originOf(fn, v) === fn.params[0];
    if (ins.op === Op.Touch) return ins.a !== null && isSelf(ins.a) ? (fn.cls!.fields.find(f => f.key === ins.token) ?? null) : null;
    if (ins.op === Op.Prim) return ins.name === "tail" && isSelf(ins.args[0]) ? fn.cls!.tail : null;
    const place = ins.place;
    return place !== null && ins.op !== Op.FactDef && place.projs.length > 0 && isSelf(place.base) ? place.projs[0].field : null;
  }

  /** What `c.init` sets. */
  private hasInitializer(f: Field): boolean {
    return f.init !== null || (!f.isParameter && (f.optional || (f.owner.module!.isUsual && (f.type.has(TK.Undef) || f.type.kind === TK.Any))));
  }

  /**
   * Bit `2i` of the state: field `i` may be unset. Bit `2i + 1`: it may be set. What `super()` does counts as one more field.
   * The next bit: `this` may be stored somewhere.
   */
  private constructorBody(fn: Fn): void {
    const c = fn.cls!;
    const self = fn.params[0];
    const base = c.fields.length * 2;
    const stored = base + 2;
    const later = this.hintsOf(c);
    this.fieldsBelow(c, later);
    const isEarly = (f: Field): boolean => f.isParameter && this.e.p.setsIdleFirst(f.owner);
    if (fn.isInit) for (const f of c.fields) if (f.owner === c && !this.hasInitializer(f) && !isEarly(f)) later.push(f);
    const entry = new Map<Block, Gc<Bits>>();
    const work: Block[] = [];
    const s = new Bits(stored + 2);
    let final = false;
    const flow = (to: Block): void => {
      if (!entry.has(to)) entry.set(to, new Bits(stored + 2));
      if (entry.get(to)!.addAll(s) || !entry.get(to)!.has(stored + 1)) work.push(to);
      entry.get(to)!.add(stored + 1);
    };
    const set = (f: Field): void => {
      s.delete(f.index * 2);
      s.add(f.index * 2 + 1);
    };
    const step = (ins: Ins): void => {
      if (ins.op === Op.Touch && ins.token < 0) {
        if (final && s.has(base + 1)) this.report(fn, "'super' may have been called already", ins.pos);
        s.delete(base);
        s.add(base + 1);
        return;
      }
      const f = this.fieldIn(fn, ins);
      const isSelf = (v: Var | null): boolean => v !== null && this.e.originOf(fn, v) === self;
      const builds = ins.op === Op.Call && ins.fn!.isCtor && isSelf(ins.args[0]);
      if (final && s.has(base)) {
        const uses = builds ? ins.args.slice(1).some(isSelf) : f !== null || ins.args.some(isSelf) || (ins.op === Op.Mov && ins.a === self) || this.e.escapesAt(fn, ins, self);
        if (uses || ins.op === Op.Ret) this.report(fn, "'super' has to be called first", ins.pos);
      }
      if (f !== null && f.index < c.fields.length && c.fields[f.index] === f) {
        const stores = (ins.op === Op.Store || ins.op === Op.MoveIn) && ins.place!.projs.length === 1;
        if (stores || (ins.place === null && ins.init)) {
          const skips = fn.isInit && c.fields.some(g => g.index < f.index && this.hasInitializer(g) && this.needsValue(g) && s.has(g.index * 2));
          if (final && skips && this.e.p.mustBeThere(f)) this.report(fn, "'" + f.name + "' is not there yet", ins.pos);
          if (final && !s.has(f.index * 2 + 1)) ins.init = true;
          else if (final && f.readonly) this.e.p.setsAgain(f), this.report(fn, "'" + f.name + "' is readonly and may have a value already", ins.pos);
          set(f);
        } else if (final && s.has(f.index * 2) && this.needsValue(f)) {
          this.report(fn, "'" + f.name + "' may not have a value yet", ins.pos, [f]);
        }
      } else if (f !== null && final && later.includes(f) && this.needsValue(f)) {
        this.report(fn, "'" + f.name + "' has no value yet", ins.pos);
      }
      if (builds) {
        const callee = ins.fn!;
        if (ins.throws && ins.handler !== null && !final) flow(ins.handler);
        for (const f of final && callee.isInit ? callee.cls!.fields : []) if (f.owner === callee.cls && isEarly(f) && s.has(f.index * 2)) this.report(fn, "'" + f.name + "' may not have a value yet", ins.pos);
        for (const f of callee.cls!.fields) if (!callee.isInit || f.owner !== callee.cls || this.hasInitializer(f)) set(f);
        if (this.isPublished(callee.cls!)) s.add(stored);
      } else {
        const lent = ins.args.some(a => this.e.originOf(fn, a) === self);
        const isPushed = !s.has(stored) && ins.fn?.name === "$push";
        if (this.e.escapesAt(fn, ins, self)) s.add(stored);
        const lacks = final && s.has(stored) && (later.some(g => this.needsValue(g)) || c.fields.some(g => this.needsValue(g) && s.has(g.index * 2)));
        if (isPushed) ins.opensHole ||= lacks;
        else ins.isInHole ||= lacks;
        if (final && (lent || s.has(stored))) this.checkCall(fn, ins, s, later, s.has(stored));
      }
      if (ins.throws && ins.handler !== null && !final) flow(ins.handler);
      if (ins.op !== Op.Ret || !final) return;
      if (s.has(stored)) this.published.set(c, true);
      const missing = fn.isInit ? [] : c.fields.filter(f => this.needsValue(f) && s.has(f.index * 2));
      if (missing.length > 0) this.report(fn, "'" + missing[0].name + "' may not have a value when the constructor returns", ins.pos, missing);
    };
    for (const f of c.fields) s.add(f.index * 2 + (fn.isInit && (f.owner !== c || isEarly(f)) ? 1 : 0));
    s.add(fn.isInit || c.base === null ? base + 1 : base);
    if (fn.isInit && c.base !== null && this.isPublished(c.base)) s.add(stored);
    flow(fn.blocks[0]);
    while (work.length > 0) {
      const b = work.pop()!;
      s.assign(entry.get(b)!);
      for (const ins of b.ins) step(ins);
      successors(b.last(), flow);
    }
    final = true;
    for (const b of fn.blocks) {
      if (!b.reachable) continue;
      s.assign(entry.get(b)!);
      for (const ins of b.ins) step(ins);
    }
  }

  private isPublished(c: ClassInfo): boolean {
    return this.published.get(c) === true || (c.base !== null && this.isPublished(c.base));
  }

  private checkCall(fn: Fn, ins: Ins, s: Bits, later: Field[], stored: boolean): void {
    const unset = fn.cls!.fields.filter(f => s.has(f.index * 2)).concat(later).filter(f => this.needsValue(f));
    if (unset.length === 0) return;
    const isSet = (f: Field): boolean => (stored && this.e.storedBy(fn, ins) === f) || this.e.reach.targets(ins).some(t => this.e.storesOf(t).has(f.key));
    const early = (fn.isInit ? unset : later).find(f => this.e.p.mustBeThere(f) && isSet(f));
    if (early !== undefined) return this.report(fn, "This may set '" + early.name + "' of the object that is being made, which is not there yet", ins.pos);
    if (stored) {
      this.e.eachRead(fn, ins, key => {
        const f = unset.find(u => u.key === key);
        if (f !== undefined) this.report(fn, "This may be '" + f.name + "' of the object that is being made, which has no value yet", ins.pos, [f]);
      });
    }
    for (const t of this.e.reach.targets(ins)) {
      const read = unset.find(f => this.e.readsOf(t).has(f.key));
      if (read !== undefined) return this.report(fn, t.name + " can read '" + read.name + "' of this object, which has no value yet", ins.pos, [read]);
    }
    if (stored && ins.throws && ins.handler === null) {
      this.report(fn, "If this throws, the object stays reachable and '" + unset[0].name + "' has no value", ins.pos, unset, true);
    }
  }

  private depth(c: ClassInfo): int {
    return c.base === null ? 0 : 1 + this.depth(c.base);
  }

  /** What a thread does not evaluate, it cannot get at. */
  private globals(inits: Fn[]): void {
    const unset = new Set<Var>(this.e.p.globals);
    const evaluated = new Set<Fn>(inits);
    for (const fn of this.e.p.order.flatMap(m => [m.init!, ...m.pieces])) {
      if (!evaluated.has(fn)) for (const b of fn.blocks) for (const ins of b.ins) if (ins.init && ins.place !== null) unset.delete(ins.place.base);
    }
    const trusted = new Ids();
    for (const u of unset) if (!u.checkedInit) trusted.add(u.index);
    for (const fn of inits) {
      for (const b of fn.blocks) {
        if (!b.reachable) continue;
        for (const ins of b.ins) {
          const g = ins.place?.base;
          if (g !== undefined && g.kind === VK.Global && ins.op !== Op.FactDef) {
            if (ins.init && ins.place!.isVar()) {
              unset.delete(g);
              trusted.delete(g.index);
            } else if (unset.has(g) && !g.checkedInit) this.check(g, fn, lineOf(fn.module, ins.pos));
          }
          for (const t of this.e.reach.targets(ins)) {
            if (!this.e.readsOf(t).meets(trusted)) continue;
            for (const u of unset) {
              if (u.checkedInit || !this.e.readsOf(t).has(u.index)) continue;
              this.check(u, t, lineOf(fn.module, ins.pos));
            }
            for (const u of unset) if (u.checkedInit) trusted.delete(u.index);
          }
        }
      }
    }
  }

  private makeReal(fn: Fn, ins: Ins): void {
    const bool = this.e.p.types.bool;
    ins.op = ins.init ? Op.Store : Op.Load;
    if (ins.init) ins.a = this.e.p.constant(bool, 1, "");
    else fn.vars.push((ins.dst = new Var(fn.vars.length, VK.Temp, bool)));
  }

  private takeForGranted(ins: Ins): void {
    ins.op = Op.Mov;
    ins.name = "";
    ins.token = -1;
    ins.a = this.e.p.constant(this.e.p.types.bool, 1, "");
  }

  run(threads: Fn[][]): void {
    const ctors = this.e.reach.fns.filter(fn => fn.isCtor);
    ctors.sort((a, b) => this.depth(a.cls!) * 2 + (a.isInit ? 0 : 1) - this.depth(b.cls!) * 2 - (b.isInit ? 0 : 1));
    for (const fn of ctors) this.constructorBody(fn);
    for (const c of this.e.p.classes) {
      if (c.sym === null || !c.resolved || c.members.has("constructor")) continue;
      const missing = c.fields.find(f => f.owner === c && this.needsValue(f) && !this.hasInitializer(f));
      if (missing !== undefined) this.e.p.beginUnset(missing);
      if (missing !== undefined) this.e.p.diags.push(new Diag("uninitialized", "Nothing sets '" + missing.name + "'", c.module!, c.decl!.pos, []));
    }
    for (const inits of threads) this.globals(inits);
    this.e.p.guest?.checkInits(this.e.reach);
    for (const fn of this.e.reach.fns) {
      for (const b of fn.blocks) for (const ins of b.ins) if (ins.op === Op.Touch && ins.place?.base.checkedInit === true) this.makeReal(fn, ins);
      for (const b of fn.blocks) for (const ins of b.ins) if (ins.op === Op.Prim && ins.name === "hasValue" && !this.e.p.globals[ins.token].checkedInit) this.takeForGranted(ins);
    }
  }
}
