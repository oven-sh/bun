"use dough";
import { check, latin1 } from "dough";
import { Block, Fn, Ins, Op, VK, Var, isForked, successors } from "./ir.ts";
import { Program } from "./program.ts";
import { only } from "./prune.ts";
import { ClassInfo, Slot, TK, Type } from "./types.ts";

/** The functions and classes that the program can get to, and who can call whom. */
export class Reach {
  fns: Fn[] = [];
  liveClasses = new Set<ClassInfo>();
  liveSlots = new Set<Slot>();
  /** The code of the closures of a type of function. */
  closures = new Map<Type, Gc<Fn[]>>();
  impls = new Map<Slot, Gc<Fn[]>>();
  callers = new Map<Fn, Gc<Fn[]>>();
  callees = new Map<Fn, Gc<Fn[]>>();
  private readonly none: Fn[] = [];
  /** What an addition can put something else in the place of, and the types of the functions that come in that way. */
  readonly replaceable: Fn[] = [];
  readonly open = new Set<Type>();

  constructor(readonly p: Program) {}

  private add(fn: Fn): void {
    if (fn.reachable) return;
    fn.reachable = true;
    fn.order = this.fns.length;
    this.fns.push(fn);
  }

  private addClosure(type: Type, fn: Fn): void {
    let list = this.closures.get(type);
    if (list === undefined) {
      check(!this.forgotten.has(type.id));
      list = [];
      this.closures.set(type, list);
    }
    if (!list.includes(fn)) list.push(fn);
    fn.indirect = true;
    this.add(fn);
  }

  /** They lack an entry for a class that can get there. */
  readonly gaps: Slot[] = [];

  private addImpl(slot: Slot, c: ClassInfo): void {
    const fn = slot.impls.get(c);
    if (fn === undefined && (c.extendsClass(slot.owner) || slot.owner.implementers.some(it => c.extendsClass(it)))) this.gaps.push(slot);
    if (fn === undefined) return;
    const list = this.impls.get(slot)!;
    if (!list.includes(fn)) list.push(fn);
    fn.indirect = true;
    this.add(fn);
  }

  makeLive(c: ClassInfo): void {
    if (c.isStage) return this.makeLive(c.base!);
    if (this.liveClasses.has(c)) return;
    this.liveClasses.add(c);
    if (c.isClosure) this.addClosure(c.fnType!, c.code!);
    for (const slot of this.liveSlots) this.addImpl(slot, c);
  }

  private see(v: Var | null): void {
    if (v !== null && v.kind === VK.Const && v.cell !== null) this.makeLive(v.cell!);
  }

  private scan(ins: Ins): void {
    this.see(ins.a);
    this.see(ins.b);
    for (const a of ins.args) this.see(a);
    if (ins.op === Op.Call) {
      this.add(ins.fn!);
    } else if (ins.op === Op.New) {
      this.makeLive(ins.dst!.type.cls!);
    } else if (ins.op === Op.Prim && ins.fn !== null) {
      this.addClosure(ins.dst!.type, ins.fn);
    } else if (ins.op === Op.CallSlot && !this.liveSlots.has(ins.slot!)) {
      this.liveSlots.add(ins.slot!);
      this.impls.set(ins.slot!, []);
      for (const c of this.liveClasses) this.addImpl(ins.slot!, c);
    }
  }

  run(entries: Fn[]): void {
    for (const fn of this.p.fns.left) {
      fn.reachable = false;
      fn.throws = false;
      fn.usesCx = false;
      fn.indirect = false;
    }
    this.more(entries);
  }

  /** Woven code does what the function does that it is made from. */
  allowWeaving(): void {
    for (const fn of this.fns) for (const b of fn.blocks) for (const ins of b.ins) if (ins.op === Op.Prim && ins.name === "weave") this.open.add(ins.ty!);
  }

  allowAdditions(): void {
    for (const [type, list] of this.closures) if (list.some(fn => fn.directives.includes("use model"))) this.open.add(type);
    for (const fn of this.fns) {
      if (!fn.directives.includes("use replaceable")) continue;
      this.replaceable.push(fn);
      fn.indirect = true;
      const type = fn.ret!.member(TK.Fn);
      if (type !== null) this.open.add(type);
    }
  }

  /** The types of functions that are called by what nobody knows any more. */
  private readonly forgotten = new Set<int>();

  forgetAllBut(fns: Set<Fn>, slots: Set<Slot>, types: Set<Type>, stays: (c: ClassInfo) => boolean): void {
    this.liveClasses = new Set<ClassInfo>([...this.liveClasses].filter(stays));
    this.liveSlots = new Set<Slot>([...this.liveSlots].filter(slot => slots.has(slot)));
    this.fns = this.fns.filter(fn => fns.has(fn));
    this.callers = new Map<Fn, Gc<Fn[]>>();
    this.callees = new Map<Fn, Gc<Fn[]>>();
    for (const fn of this.fns) this.callers.set(fn, []);
    this.impls = only(this.impls, slot => slots.has(slot));
    for (const type of this.closures.keys()) if (!types.has(type)) this.forgotten.add(type.id);
    this.closures = only(this.closures, type => types.has(type));
  }

  /** Null if what was there before cannot stay as it is. */
  addition(entries: Fn[], pure: Set<string>): Fn[] | null {
    const old = this.fns.length;
    this.takeStock();
    this.more(entries);
    this.findCx(pure, old);
    return this.state(old) === this.stock ? this.fns.slice(old) : null;
  }

  private stock = "";
  private inStock = 0;

  /** Of what an addition has to leave as it is. */
  takeStock(): void {
    if (this.inStock !== this.fns.length) this.stock = this.state(this.fns.length);
    this.inStock = this.fns.length;
  }

  private state(count: int): string {
    const marks = new Uint8Array(count);
    for (let i = 0; i < count; i++) marks[i] = Number(this.fns[i].throws) + 2 * Number(this.fns[i].usesCx) + 4 * Number(this.isCalledBlindly(this.fns[i]));
    let text = latin1(marks);
    for (const [type, list] of this.closures) if (!this.open.has(type)) text += type.id + ":" + list.length + ",";
    for (const c of this.liveClasses) if (!c.isClosure) text += c.id + ",";
    return text;
  }

  private more(entries: Fn[]): void {
    const old = this.fns.length;
    for (const e of entries) this.add(e);
    const calls: Ins[] = [], starts: int[] = [];
    for (let i = old; i < this.fns.length; i++) {
      starts.push(calls.length);
      for (const b of this.fns[i].blocks) {
        for (const ins of b.ins) {
          this.scan(ins);
          if ((ins.op >= Op.Call && ins.op <= Op.CallValue) || this.calledBack(ins).length > 0) calls.push(ins);
        }
      }
    }
    starts.push(calls.length);
    const added = this.fns.slice(old);
    for (const fn of added) this.callers.set(fn, []);
    for (let i = 0; i < added.length; i++) {
      const fn = added[i], seen = new Set<Fn>();
      for (let k = starts[i]; k < starts[i + 1]; k++) for (const t of this.targets(calls[k])) seen.add(t);
      for (let k = starts[i]; k < starts[i + 1]; k++) for (const t of this.calledBack(calls[k])) seen.add(t);
      for (const t of seen) this.callers.get(t)!.push(fn);
      this.callees.set(fn, [...seen]);
    }
    this.findThrows(added);
  }

  targets(ins: Ins): View<Fn[]> {
    if (ins.op === Op.Call) return ins.fn!.alone;
    if (ins.op === Op.CallSlot) return this.impls.get(ins.slot!)!;
    if (ins.op === Op.CallValue) return this.closures.get(ins.ty!) ?? (check(!this.forgotten.has(ins.ty!.id)), this.none);
    return this.none;
  }

  calledBack(ins: Ins): View<Fn[]> {
    if (ins.op !== Op.Prim) return this.none;
    if (ins.name === "seal" || ins.name === "open" || ins.name === "discard") return this.p.forLetters;
    return ins.name.startsWith("scan") || ins.name === "trace" || ins.name === "putRight" || ins.name === "stopAll" || ins.name === "dropRuns" ? this.p.tracers : this.none;
  }

  mayThrow(ins: Ins): boolean {
    if (ins.op === Op.Throw) return true;
    if (ins.op < Op.Call || ins.op > Op.CallValue) return false;
    for (const t of this.targets(ins)) if (t.throws) return true;
    return false;
  }

  /** Marks the blocks that can run. True if an exception can leave `fn`. */
  private walk(fn: Fn): boolean {
    for (const b of fn.blocks) b.reachable = false;
    if (fn.blocks.length === 0) return fn.isElsewhere && !fn.isCalm;
    let escapes = false;
    const work: Block[] = [fn.blocks[0]];
    fn.blocks[0].reachable = true;
    const visit = (b: Block): void => {
      if (b.reachable) return;
      b.reachable = true;
      work.push(b);
    };
    while (work.length > 0) {
      const b = work.pop()!;
      for (const ins of b.ins) {
        ins.throws = this.mayThrow(ins);
        if (ins.throws && ins.handler === null) escapes = true;
        else if (ins.throws) visit(ins.handler!);
      }
      successors(b.last(), visit);
    }
    return escapes;
  }

  findThrowsAgain(): void {
    for (const fn of this.fns) fn.throws = false;
    this.findThrows(this.fns);
  }

  /** As far as they do not call each other */
  calleesFirst(roots: Fn[]): Fn[] {
    const done: Fn[] = [], seen = new Set<Fn>(), path: Fn[] = [], next: int[] = [];
    for (const root of roots) {
      if (!seen.has(root)) seen.add(root), path.push(root), next.push(0);
      while (path.length > 0) {
        const callee = this.callees.get(path[path.length - 1])!.at(next[next.length - 1]++);
        if (callee === undefined) done.push(path.pop()!), next.pop();
        else if (!seen.has(callee)) seen.add(callee), path.push(callee), next.push(0);
      }
    }
    return done;
  }

  private findThrows(fns: Fn[]): void {
    const isForLength = (fn: Fn): boolean => fn.name === "tooLong" && fn.module.isLib;
    this.spreadThrows(fns.filter(fn => !isForLength(fn)).reverse());
    for (const fn of fns) fn.throwsIfShort = fn.throws;
    this.spreadThrows(fns.filter(isForLength));
  }

  private spreadThrows(work: Fn[]): void {
    const waiting = new Set<Fn>(work), known = new Set<Fn>();
    for (let i = 0; i < work.length; i++) {
      const fn = work[i];
      waiting.delete(fn);
      if (fn.throws) known.add(fn);
      if (fn.throws || !this.walk(fn)) continue;
      fn.throws = true;
      for (const c of this.callers.get(fn)!) {
        if (waiting.has(c) || known.has(c)) continue;
        waiting.add(c);
        work.push(c);
      }
    }
    for (const fn of known) this.walk(fn);
  }

  private needsCx(v: Var | null): boolean {
    return v !== null && v.kind === VK.Global;
  }

  private usesCxItself(fn: Fn, pure: Set<string>): boolean {
    if (this.callers.get(fn)!.some(c => c.isTable)) return true;
    if (fn.indirect || fn.isEntry || isForked(fn) || fn.keepsAway || fn.shunsThreads || fn.shunsOthers || fn.directives.includes("use alone")) return true;
    for (const b of fn.blocks) {
      if (!b.reachable) continue;
      for (const ins of b.ins) {
        if (ins.throws || ins.guarded !== 0 || ins.alone || ins.isRecorded || ins.halts || ins.op === Op.New || ins.op === Op.Catch || ins.op === Op.Drop) return true;
        if (ins.op === Op.CallSlot || ins.op === Op.CallValue) return true;
        if (ins.op === Op.Prim && !pure.has(ins.name)) return true;
        if (ins.op === Op.MoveIn && !ins.init) return true;
        if (ins.op === Op.Store && !ins.place!.isInVariable(ins.place!.projs.length) && this.p.types.holdsAddress(ins.place!.type)) return true;
        if (ins.op === Op.Conv && ins.dst!.type.has(TK.Box)) return true;
        if (ins.place !== null && (this.needsCx(ins.place.base) || ins.place.isWeak())) return true;
      }
    }
    return false;
  }

  isCalledBlindly(fn: Fn): boolean {
    return fn.indirect || this.callers.get(fn)!.some(c => c.isTable);
  }

  /** The first `written` have got back bodies that do more than what has been written. */
  findCx(pure: Set<string>, written: int = 0): void {
    const passesIt = (fn: Fn): boolean => written > 0 && this.callees.get(fn)!.some(t => t.usesCx || this.isCalledBlindly(t));
    const work = this.fns.slice(written).filter(fn => this.usesCxItself(fn, pure) || passesIt(fn));
    for (const fn of work) fn.usesCx = true;
    while (work.length > 0) {
      for (const c of this.callers.get(work.pop()!)!) {
        if (c.usesCx) continue;
        c.usesCx = true;
        work.push(c);
      }
    }
  }
}
