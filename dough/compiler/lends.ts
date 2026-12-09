"use dough";
import { getenv } from "dough";
import { Field } from "./types.ts";
import { Fn, Ins, Op, PK, Place, VK, Var, lineOf } from "./ir.ts";
import { Known, only } from "./prune.ts";
import { Reach } from "./reach.ts";
import { TK, Type } from "./types.ts";

const LAST = 30;
const HARMLESS = [Op.Nop, Op.Drop, Op.Zero, Op.Len, Op.Is, Op.FactDef, Op.FactUse, Op.Assume, Op.Require, Op.Touch, Op.Ret];
/** They tell where the elements are, or keep them. */
const TELLING = ["addressOf", "addressAsName", "typedAddress", "typedOffset", "share", "fence", "unfence", "isFar", "aim", "isAimedAt", "alsoShared", "isShared", "lendPart", "alsoOwned", "lastingAs", "lastingBytes", "spread", "spreadList", "typedSettle"];

class Summary {
  /** Bit `i`: the result may be a part of argument `i`. */
  passes: i32 = 0;
  constructor(
    readonly entries: int[],
    /** What else it may be a part of. */
    public result: int,
  ) {}

  renumber(number: (n: int) => int): void {
    for (let i = 0; i < this.entries.length; i++) this.entries[i] = number(this.entries[i]);
    this.result = number(this.result);
  }
}

/**
 * JavaScript copies the units of a string to an array. The string lends them instead if nothing can tell: the view is never written through.
 * A node is a variable, or a field, a type or a global that stands for all the places of its kind.
 */
export class Lends {
  private sources: int[][] = [];
  private isWritten: boolean[] = [];
  private ofField = new Map<Field, int>();
  private ofType = new Map<Type, int>();
  private ofGlobal = new Map<Var, int>();
  private summaries = new Map<Fn, Summary>();
  private locals = new Map<Var, int>();

  constructor(private readonly reach: Reach) {}

  private isSlice(t: Type): boolean {
    return t.kind === TK.Slice || (t.kind === TK.Union && t.members.some(m => m.kind === TK.Slice));
  }

  private carries(v: Var | null): boolean {
    return v !== null && v.kind !== VK.Const && this.isSlice(v.type);
  }

  private fresh(): int {
    this.isWritten.push(false);
    return this.sources.push([]) - 1;
  }

  private node<K>(all: Map<K, int>, key: K): int {
    const known = all.get(key);
    if (known !== undefined) return known;
    const made = this.fresh();
    all.set(key, made);
    return made;
  }

  private of(v: Var): int {
    return v.kind === VK.Global ? this.node(this.ofGlobal, v) : this.node(this.locals, v);
  }

  /** What the first `steps` steps arrive at. */
  private at(place: Place, steps: int): int {
    if (steps === 0) return place.deref ? this.node(this.ofType, place.base.type.elem!) : this.of(place.base);
    const last = place.projs[steps - 1];
    return last.kind === PK.Field ? this.node(this.ofField, last.field!) : this.node(this.ofType, last.type);
  }

  private flows(from: int, to: int): void {
    this.sources[to].push(from);
    if (this.isWritten[to]) this.write(from);
  }

  private joins(a: int, b: int): void {
    this.flows(a, b);
    this.flows(b, a);
  }

  private write(node: int): void {
    const work = [node];
    while (work.length > 0) {
      const n = work.pop()!;
      if (this.isWritten[n]) continue;
      this.isWritten[n] = true;
      for (const s of this.sources[n]) work.push(s);
    }
  }

  private placesIn(t: Type, all: int[], seen: Set<Type>): void {
    if (seen.has(t)) return;
    seen.add(t);
    for (const m of t.members) this.placesIn(m, all, seen);
    if (t.kind === TK.Ref && this.isSlice(t.elem!)) all.push(this.node(this.ofType, t.elem!));
    if (t.kind === TK.Ref) this.placesIn(t.elem!, all, seen);
    if (t.kind !== TK.Struct) return;
    for (const f of t.cls!.fields) {
      if (this.isSlice(f.type)) all.push(this.node(this.ofField, f));
      this.placesIn(f.type, all, seen);
    }
  }

  private converted = new Set<number>();

  /** What passes for another type has the views in the places of that. */
  private converts(from: Type, to: Type): void {
    if (from === to || from.kind < TK.Struct || to.kind < TK.Struct || this.converted.has(from.id * 2 ** 26 + to.id)) return;
    this.converted.add(from.id * 2 ** 26 + to.id);
    const before: int[] = [];
    const after: int[] = [];
    this.placesIn(from, before, new Set<Type>());
    if (before.length > 0) this.placesIn(to, after, new Set<Type>());
    if (after.every(b => before.includes(b)) || before.every(a => after.includes(a))) return;
    for (const a of before) for (const b of after) this.joins(a, b);
  }

  private moves(from: Var, type: Type, to: int): void {
    this.converts(from.type, type);
    if (!this.carries(from)) return;
    if (this.isSlice(type)) this.flows(this.of(from), to);
    else if (type.kind === TK.Typed || type.kind === TK.Any || type.members.some(m => m.kind === TK.Typed)) this.write(this.of(from));
  }

  private access(ins: Ins, place: Place): void {
    const reads = ins.op === Op.Load;
    for (let i = 0; i < place.projs.length; i++) if (!reads && place.projs[i].from.kind === TK.Slice) this.write(this.at(place, i));
    const isSlice = this.isSlice(place.type);
    if (ins.op === Op.Store || ins.op === Op.MoveIn) return this.moves(ins.a!, place.type, isSlice ? this.at(place, place.projs.length) : -1);
    const to = ins.dst!.type;
    this.converts(place.type, to.kind === TK.Ref ? to.elem! : to);
    if (!isSlice) return;
    if (this.isSlice(to)) this.flows(this.at(place, place.projs.length), this.of(ins.dst!));
    else if (to.kind === TK.Ref) this.joins(this.at(place, place.projs.length), this.node(this.ofType, to.elem!));
    else this.write(this.at(place, place.projs.length));
  }

  private primitive(ins: Ins): void {
    const keeps = TELLING.includes(ins.name) || (ins.ty !== null && this.isSlice(ins.ty));
    for (let i = 0; i < ins.args.length; i++) {
      if (!this.carries(ins.args[i])) continue;
      if (keeps || (ins.cases.at(i) ?? 1) !== 0) this.write(this.of(ins.args[i]));
      if (this.carries(ins.dst)) this.flows(this.of(ins.args[i]), this.of(ins.dst!));
    }
    if (keeps && this.carries(ins.dst)) this.joins(this.node(this.ofType, ins.dst!.type), this.of(ins.dst!));
  }

  private call(ins: Ins): void {
    for (const t of this.reach.targets(ins)) {
      const s = this.summaries.get(t);
      for (let i = 0; i < ins.args.length; i++) {
        if (s === undefined && this.carries(ins.args[i])) this.write(this.of(ins.args[i]));
        if (s === undefined) continue;
        this.moves(ins.args[i], t.params[i].type, s.entries[i]);
        if (((s.passes >> Math.min(i, LAST)) & 1) !== 0 && this.carries(ins.args[i]) && this.carries(ins.dst)) this.flows(this.of(ins.args[i]), this.of(ins.dst!));
      }
      if (ins.dst !== null) this.converts(t.ret!, ins.dst.type);
      if (s !== undefined && this.carries(ins.dst)) this.flows(s.result, this.of(ins.dst!));
    }
  }

  private step(ins: Ins): void {
    if (HARMLESS.includes(ins.op)) return;
    if (ins.place !== null) this.access(ins, ins.place);
    else if (ins.op === Op.Mov || ins.op === Op.Conv) this.moves(ins.a!, ins.dst!.type, this.carries(ins.dst) ? this.of(ins.dst!) : -1);
    else if (ins.op === Op.Prim) this.primitive(ins);
    else if (ins.op >= Op.Call && ins.op <= Op.CallValue) this.call(ins);
    else for (const v of [ins.a, ins.b]) if (this.carries(v)) this.write(this.of(v!));
  }

  /** The nodes of its variables are made anew each time. True if the callers have to know more. */
  private follow(fn: Fn, lent: Map<Ins, int>): boolean {
    const mine = this.summaries.get(fn)!;
    this.locals = new Map<Var, int>();
    for (let i = 0; i < fn.params.length; i++) if (this.carries(fn.params[i])) this.flows(mine.entries[i], this.of(fn.params[i]));
    const made: int[] = [];
    const work: int[] = [];
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        this.step(ins);
        if (ins.op === Op.Prim && ins.name === "lent") made.push(this.of(ins.dst!));
        if (ins.op === Op.Prim && ins.name === "lent") lent.set(ins, this.of(ins.dst!));
        if (ins.op === Op.Ret && ins.a !== null) this.converts(ins.a.type, fn.ret!);
        if (ins.op === Op.Ret && this.carries(ins.a)) work.push(this.of(ins.a!));
      }
    }
    const before = mine.passes;
    const own = new Set<int>();
    if (work.length > 0) for (const n of this.locals.values()) own.add(n);
    const seen = new Set<int>();
    while (work.length > 0) {
      const n = work.pop()!;
      if (seen.has(n)) continue;
      seen.add(n);
      const entry = mine.entries.indexOf(n);
      if (entry >= 0) mine.passes |= 1 << Math.min(entry, LAST);
      else if (!own.has(n) || made.includes(n)) this.flows(n, mine.result);
      if (own.has(n)) for (const s of this.sources[n]) work.push(s);
    }
    return mine.passes !== before;
  }

  forgetAllBut(known: Known): void {
    const numbers = new Map<int, int>();
    const number = (n: int): int => {
      if (n >= 0 && !numbers.has(n)) numbers.set(n, numbers.size);
      return numbers.get(n) ?? -1;
    };
    const left = <K>(all: Map<K, int>, stays: (key: K) => boolean): Map<K, int> => new Map<K, int>([...all].filter(([key]) => stays(key)).map(([key, n]): [K, int] => [key, number(n)]));
    this.ofField = left(this.ofField, f => known.classes.has(f.owner));
    this.ofType = left(this.ofType, t => known.types.has(t));
    this.ofGlobal = left(this.ofGlobal, v => known.globals.has(v));
    this.summaries = only(this.summaries, fn => known.fns.has(fn));
    for (const s of this.summaries.values()) s.renumber(number);
    this.locals = new Map<Var, int>();
    this.converted = new Set<number>();
    const sources: int[][] = [], isWritten: boolean[] = [];
    for (const n of numbers.keys()) {
      const all = new Set<int>([n]);
      for (const on of all) if (on === n || !numbers.has(on)) for (const s of this.sources[on]) if (!this.isWritten[s]) all.add(s);
      isWritten.push(this.isWritten[n]);
      sources.push([...all].filter(s => s !== n && numbers.has(s)).map(number));
    }
    this.sources = sources;
    this.isWritten = isWritten;
  }

  run(fns: Fn[]): void {
    for (const fn of fns) if (!fn.isElsewhere) this.summaries.set(fn, new Summary(fn.params.map(v => (this.carries(v) ? this.fresh() : -1)), this.fresh()));
    const lent = new Map<Ins, int>();
    const work = fns.filter(fn => !fn.isElsewhere).reverse();
    const given = new Set<Fn>(work);
    const waiting = new Set<Fn>(work);
    for (let i = 0; i < work.length; i++) {
      waiting.delete(work[i]);
      if (!this.follow(work[i], lent)) continue;
      for (const c of this.reach.callers.get(work[i])!) {
        if (!given.has(c) || waiting.has(c)) continue;
        work.push(c);
        waiting.add(c);
      }
    }
    for (const fn of given) this.decide(fn, lent);
  }

  private decide(fn: Fn, lent: Map<Ins, int>): void {
    const all = fn.blocks.flatMap(b => b.ins.filter(ins => ins.op === Op.Prim));
    const spoiled = all.filter(ins => ins.name === "lent" && this.isWritten[lent.get(ins)!]);
    const areApart = (a: Ins, b: Ins): boolean => a.askedIn !== null && b.askedIn !== null && (a.askedIn !== b.askedIn || a.askedAt !== b.askedAt);
    for (const ins of all) {
      if (ins.name !== "mayLend") continue;
      if (spoiled.every(other => areApart(ins, other))) ins.name = "doesLend";
      else if (getenv("DOUGH_COPIES") !== undefined) console.error("copies a string: " + lineOf(ins.askedIn ?? fn.module, ins.askedIn === null ? fn.pos : ins.askedAt) + " " + fn.name);
    }
  }
}
