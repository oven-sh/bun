"use dough";
import { countDefinitions } from "./inline.ts";
import { Block, Fn, Ins, Op, successors, Var } from "./ir.ts";
import { Reach } from "./reach.ts";
import { ClassInfo, TK, Type } from "./types.ts";

const MOST = 12;

/** Instances of these classes, and of those that extend them. */
class Thrown {
  readonly classes: ClassInfo[] = [];
  isAnything = false;

  isNothing(): boolean {
    return !this.isAnything && this.classes.length === 0;
  }

  /** These are true if that is more than before. */
  anything(): boolean {
    if (this.isAnything) return false;
    this.classes.length = 0;
    return (this.isAnything = true);
  }

  add(c: ClassInfo): boolean {
    if (this.isAnything || this.classes.some(other => c.extendsClass(other))) return false;
    return this.classes.length === MOST ? this.anything() : this.classes.push(c) > 0;
  }

  addAll(other: Thrown): boolean {
    if (other === this) return false;
    let isMore = other.isAnything && this.anything();
    for (const c of other.classes) isMore = this.add(c) || isMore;
    return isMore;
  }
}

class Left {
  readonly thrown = new Thrown();

  constructor(public caught: Var | null) {}
}

/** `catch (e) { if (!(e instanceof C)) throw e; }` throws nothing if nothing but a `C` arrives. Not trusted: what is found not to run traps. */
export class Caught {
  private readonly leaving = new Map<Fn, Thrown>();
  private readonly woven = new Set<Type>();
  private readonly anything = new Thrown();
  private readonly nothing = new Thrown();
  private arriving = new Map<Block, Thrown>();
  private byVariable = new Map<Var, Thrown>();
  private seen = new Map<Block, Left>();
  private idle = new Set<Ins>();

  constructor(private readonly reach: Reach) {
    this.anything.anything();
  }

  private root(v: Var): Var {
    let at = v;
    while (at.defs === 1 && !at.addressed && at.def?.op === Op.Mov && at.def!.a!.defs === 1 && !at.def!.a!.addressed) at = at.def!.a!;
    return at;
  }

  private thrownBy(ins: Ins, caught: Var | null, left: Thrown): Thrown {
    if (!ins.throws) return this.nothing;
    const all = new Thrown();
    if (ins.op !== Op.Throw) {
      if (ins.op === Op.CallValue && (ins.ty!.lands || this.reach.open.has(ins.ty!) || this.woven.has(ins.ty!))) return this.anything;
      for (const t of this.reach.targets(ins)) if (t.throws) all.addAll(this.leaving.get(t)!);
      return all;
    }
    const v = this.root(ins.a!), def = v.defs === 1 && !v.addressed ? v.def : null;
    if (def?.op === Op.Catch) return v === caught ? left : (this.byVariable.get(v) ?? this.anything);
    if (def?.op !== Op.Conv) return this.anything;
    const from = def!.a!.type;
    for (const t of from.kind === TK.Union ? from.members.slice() : [from]) {
      if (t.kind !== TK.Class) return this.anything;
      all.add(t.cls!);
    }
    return all;
  }

  /** True if more arrives at a handler than the last time. */
  private walk(fn: Fn, leaves: Thrown): boolean {
    let isMore = false;
    const work: Block[] = [];
    const visit = (b: Block, caught: Var | null, left: Thrown): void => {
      const old = this.seen.get(b);
      if (old === undefined) this.seen.set(b, new Left(caught));
      const now = this.seen.get(b)!, isSame = now.caught === caught;
      if (old !== undefined && (isSame ? !now.thrown.addAll(left) : now.caught === null)) return;
      if (old === undefined) now.thrown.addAll(left);
      if (!isSame) now.caught = null;
      work.push(b);
    };
    this.seen = new Map<Block, Left>();
    this.idle = new Set<Ins>();
    visit(fn.blocks[0], null, this.nothing);
    while (work.length > 0) {
      const b = work.pop()!;
      let caught = this.seen.get(b)!.caught, left = this.seen.get(b)!.thrown;
      for (const ins of b.ins) {
        if (ins.op === Op.Catch) {
          caught = ins.dst;
          left = this.arriving.get(b) ?? this.anything;
          this.byVariable.set(ins.dst!, left);
        }
        const what = this.thrownBy(ins, caught, left), to = ins.handler;
        if (ins.op === Op.Throw && what.isNothing()) this.idle.add(ins);
        if (what.isNothing()) continue;
        this.idle.delete(ins);
        if (to === null) {
          leaves.addAll(what);
          continue;
        }
        if (!this.arriving.has(to)) this.arriving.set(to, new Thrown());
        isMore = this.arriving.get(to)!.addAll(what) || isMore;
        visit(to, null, this.nothing);
      }
      const last = b.last(), test = last.op === Op.Br && last.a!.defs === 1 ? last.a!.def : null, here = caught, rest = left;
      if (test?.op !== Op.Is || test!.name !== "" || test!.ty!.kind !== TK.Class || rest.isAnything || this.root(test!.a!) !== here || !b.ins.includes(test!)) {
        successors(last, to => visit(to, here, rest));
        continue;
      }
      const wanted = test!.ty!.cls!, yes = new Thrown(), no = new Thrown();
      for (const c of rest.classes) {
        if (c.extendsClass(wanted)) yes.add(c);
        else no.add(c);
        if (wanted.extendsClass(c)) yes.add(wanted);
      }
      if (!yes.isNothing()) visit(last.to!, here, yes);
      if (!no.isNothing()) visit(last.other!, here, no);
    }
    return isMore;
  }

  private follow(fn: Fn): boolean {
    const leaves = new Thrown();
    this.arriving = new Map<Block, Thrown>();
    this.byVariable = new Map<Var, Thrown>();
    while (this.walk(fn, leaves));
    return this.leaving.get(fn)!.addAll(leaves);
  }

  run(): void {
    const isCatch = (b: Block): boolean => b.reachable && b.ins[0].op === Op.Catch;
    const isOpen = (fn: Fn): boolean => fn.blocks.length === 0 || fn.directives.some(d => d === "use model" || d === "use replaceable");
    const work = this.reach.fns.filter(fn => fn.throws).toReversed(), waiting = new Set<Fn>(work), catching = this.reach.fns.filter(fn => fn.blocks.some(isCatch));
    for (const fn of this.reach.fns) for (const b of fn.blocks) for (const ins of b.ins) if (ins.op === Op.Prim && ins.name === "weave") this.woven.add(ins.ty!);
    for (const fn of new Set<Fn>([...work, ...catching])) if (fn.blocks.some(b => b.reachable && (b.last().op === Op.Throw || isCatch(b)))) countDefinitions(fn);
    for (const fn of work) this.leaving.set(fn, isOpen(fn) ? this.anything : new Thrown());
    for (let i = 0; i < work.length; i++) {
      const fn = work[i];
      waiting.delete(fn);
      if (this.leaving.get(fn)!.isAnything || !this.follow(fn)) continue;
      for (const c of this.reach.callers.get(fn)!) {
        if (!c.throws || waiting.has(c)) continue;
        waiting.add(c);
        work.push(c);
      }
    }
    for (const fn of catching) {
      if (!fn.throws) this.leaving.set(fn, new Thrown());
      this.follow(fn);
      for (const b of fn.blocks) {
        if (!b.reachable || (this.seen.has(b) && !this.idle.has(b.last()))) continue;
        const trap = new Ins(Op.Trap, b.last().pos);
        trap.module = b.last().module;
        trap.name = "unreachable";
        b.ins = [...(this.seen.has(b) ? b.ins.slice(0, -1) : []), trap];
      }
      countDefinitions(fn);
    }
    this.reach.findThrowsAgain();
  }
}
