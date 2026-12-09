"use dough";
import { Facts, Writes } from "./facts.ts";
import { countDefinitions } from "./inline.ts";
import { Block, Fn, Ins, Op, PK, Place, VK, Var, successors } from "./ir.ts";
import { Layout } from "./layout.ts";
import { bodyOf, isOrderly } from "./order.ts";
import { isUnshared } from "./racing.ts";
import { Memory, Reads } from "./reads.ts";
import { eachOperand } from "./template.ts";
import { Field, TK, Type } from "./types.ts";

const MOST_HELD = 48, MOST_FIELDS = 24, MOST_BLOCKS = 1500;
const OF_ROWS = new Set("typedCopy typedNew typedWider typedLarger typedNear vecPush vecPop fixedNew store16 store32 store64".split(" "));

const enum Is {
  Unknown,
  /** Of `parts` */
  Made,
  /** A union whose member `type` is `inner` */
  Wrapped,
  /** The member `type` of `inner` */
  Member,
}

class Held {
  constructor(
    readonly key: string,
    readonly type: Type,
    readonly value: int,
    readonly reads: Writes,
  ) {}
}

class State {
  /** Of the variables that are set more than once */
  values = new Map<Var, int>();
  held: Held[] = [];
  /** Members that their unions have been seen to hold */
  seen = new Set<int>();

  copy(): State {
    const s = new State();
    s.values = new Map<Var, int>(this.values);
    s.held = this.held.slice();
    s.seen = new Set<int>(this.seen);
    return s;
  }
}

/** As C names them */
export class Change {
  /** That the unions on the way still hold the same members */
  readonly tests: string[] = [];
  /** The numbers that differ */
  readonly parts: string[] = [];
}

/** What is stored where it is already is not stored. What is equal has the same number. */
export class Restated {
  readonly changes: Gc<Map<Ins, Change>> = new Map<Ins, Change>();
  private readonly memory: Memory;
  private kinds: Is[] = [];
  private inner: int[] = [];
  private types: (Type | null)[] = [];
  private made = new Map<int, Gc<int[]>>();
  private readonly named = new Map<string, int>();
  private readonly addresses = new Map<int, string>();
  private readonly fixed = new Map<Var, int>();
  private readonly changing = new Set<Var>();
  private readonly exposed = new Set<Var>();
  private readonly starts = new Map<Block, State>();
  private s = new State();

  constructor(
    private readonly facts: Facts,
    private readonly l: Layout,
  ) {
    this.memory = new Memory(facts);
  }

  private number(kind: Is = Is.Unknown, inner: int = -1, type: Type | null = null): int {
    this.inner.push(inner);
    this.types.push(type);
    return this.kinds.push(kind) - 1;
  }

  private once(name: string, kind: Is = Is.Unknown, inner: int = -1, type: Type | null = null): int {
    let n = this.named.get(name);
    if (n === undefined) this.named.set(name, (n = this.number(kind, inner, type)));
    return n;
  }

  private part(n: int, f: Field): int {
    return this.kinds[n] === Is.Made && this.types[n]!.cls === f.owner ? this.made.get(n)![f.index] : this.once("." + n + " " + f.key);
  }

  private member(n: int, m: Type): int {
    return this.kinds[n] === Is.Wrapped && this.types[n] === m ? this.inner[n] : this.once(":" + n + " " + m.id, Is.Member, n, m);
  }

  private wrapped(n: int, m: Type): int {
    return this.kinds[n] === Is.Member && this.types[n] === m ? this.inner[n] : this.once("<" + n + " " + m.id, Is.Wrapped, n, m);
  }

  private of(t: Type, part: (f: Field) => int): int {
    if (t.cls!.fields.length > MOST_FIELDS) return this.number();
    const parts = t.cls!.fields.map<int>(f => (f.type.isSingleton() ? 0 : part(f))), n = this.once("{" + t.id + " " + parts.join(), Is.Made, -1, t);
    if (!this.made.has(n)) this.made.set(n, parts);
    return n;
  }

  private typeOf(t: Type, f: Field): Type {
    return this.l.ts.fieldType(t, f);
  }

  private holds(s: State, n: int, m: Type): boolean {
    return this.kinds[n] === Is.Wrapped ? this.types[n] === m : s.seen.has(this.member(n, m));
  }

  private valueOf(v: Var): int {
    if (v.kind === VK.Const) return v.cell === null && v.str === "" && (v.type.kind === TK.Int || v.type.kind === TK.Bool) ? this.once("c" + v.type.kind + " " + v.num) : this.number();
    if (v.kind === VK.Global || v.zeroed || this.exposed.has(v)) return this.number();
    const all = this.changing.has(v) ? this.s.values : this.fixed;
    let n = all.get(v);
    if (n === undefined) all.set(v, (n = this.number()));
    return n;
  }

  private set(v: Var, n: int): void {
    (this.changing.has(v) ? this.s.values : this.fixed).set(v, n);
  }

  /** `n` with `now` after the steps of `place` from `at` on */
  private changed(n: int, place: Place, at: int, now: int): int {
    if (at === place.projs.length) return now;
    const s = place.projs[at];
    return s.from.kind !== TK.Struct ? this.number() : this.of(s.from, f => (f === s.field ? this.changed(this.part(n, f), place, at + 1, now) : this.part(n, f)));
  }

  private keysOf(place: Place): string[] {
    const base = place.base.kind === VK.Global ? -1 : this.valueOf(place.base);
    const keys = [base < 0 ? "g" + place.base.id + (place.deref ? "*" : "") : ((place.deref ? this.addresses.get(base) : undefined) ?? "v" + base)];
    for (const s of place.projs) keys.push(keys[keys.length - 1] + (s.kind === PK.Field ? "." + s.field!.key : s.kind === PK.Index ? "[" + this.valueOf(s.index!) : "*"));
    return keys;
  }

  private readsOf(place: Place): Writes {
    const r = this.facts.partsOf(place.type).copy();
    this.facts.ownersIn(place.type, id => void r.owners.add(id));
    for (const s of place.projs) {
      if (s.field !== null) r.keys.add(s.field.key);
      if (s.field !== null && s.field.shadow >= 0) r.keys.add(s.field.shadow);
      if (s.field === null) r.arrays.add(this.facts.idOf(s.from) * 2), r.arrays.add(this.facts.idOf(s.from) * 2 + 1), r.owners.add(this.facts.idOf(s.from));
    }
    return r;
  }

  /** It is only changed by what names one of its fields or its array. */
  private canHold(place: Place): boolean {
    const isRow = (t: Type): boolean => t.kind === TK.Struct || t.kind === TK.Union;
    if (place.projs.length === 0 || place.isWeak() || place.base.kind === VK.Global || this.exposed.has(place.base)) return false;
    return place.projs.every(s => (s.field !== null ? !s.field.isGhost && !s.field.owner.isDeclared && !s.field.owner.isStage && s.field.owner.module?.isLib !== true : s.from.name === "" && isRow(s.type)));
  }

  private inside(key: string, t: Type): int {
    const exact = this.s.held.find(h => h.key === key);
    if (exact !== undefined) return exact.value;
    return t.kind === TK.Struct && this.s.held.some(h => h.key.startsWith(key + ".")) ? this.of(t, f => this.inside(key + "." + f.key, this.typeOf(t, f))) : this.number();
  }

  /** How many steps of it lead to something that is held, or -1 */
  private around(place: Place, keys: string[]): int {
    for (let at = place.projs.length - 1; at > 0 && place.projs[at].kind === PK.Field; at--) if (this.s.held.some(h => h.key === keys[at])) return at;
    return -1;
  }

  private found(place: Place, keys: string[]): int {
    const at = this.around(place, keys);
    if (at < 0) return this.inside(keys[keys.length - 1], place.type);
    return place.projs.slice(at).reduce<int>((n, s) => this.part(n, s.field!), this.s.held.find(h => h.key === keys[at])!.value);
  }

  private hold(h: Held): void {
    this.s.held = this.s.held.filter(each => each.key !== h.key);
    if (this.s.held.length >= MOST_HELD) this.s.held.shift();
    this.s.held.push(h);
  }

  /** Null for anything */
  private writesOf(ins: Ins): Writes | null {
    const w = new Writes(), isCall = ins.op >= Op.Call && ins.op <= Op.CallValue;
    if (ins.op === Op.Catch || ins.op === Op.Suspend || ins.op === Op.Drop || (ins.op === Op.MoveIn && !ins.init)) return null;
    if (isCall && (ins.races || ins.op !== Op.Call || ins.fn!.isCtor || !this.facts.knowsWritesOf(ins.fn!))) return null;
    if (ins.dst !== null && this.exposed.has(ins.dst)) w.addAll(this.facts.partsOf(ins.dst.type));
    if (ins.op === Op.Prim && !OF_ROWS.has(ins.name)) return this.memory.note(ins, new Reads()) ? w : null;
    if (isCall) w.addAll(this.facts.writesBehind(ins));
    else if (ins.op === Op.Prim || ins.dst === null || ins.op === Op.MoveOut) this.memory.noteWrites(ins, w);
    if (ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut) w.addAll(this.facts.partsOf(ins.place!.type));
    if (ins.op === Op.Prim && ins.ty !== null) w.addAll(this.facts.partsOf(ins.ty));
    const shadow = ins.place?.projs.at(-1)?.field?.shadow ?? -1;
    if (shadow >= 0) w.keys.add(shadow);
    return w.meets || w.variables || w.structs ? null : w;
  }

  private mayWrite(ins: Ins): boolean {
    if (ins.dst !== null && this.exposed.has(ins.dst)) return true;
    if (ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut) return !this.isInside(ins.place!);
    return ins.op === Op.Drop || (ins.op >= Op.Call && ins.op <= Op.Prim) || ins.op === Op.Catch || ins.op === Op.Suspend;
  }

  private forget(ins: Ins): void {
    if (this.s.held.length === 0 || !this.mayWrite(ins)) return;
    const w = this.writesOf(ins);
    this.s.held = w === null ? [] : this.s.held.filter(h => !h.reads.keys.meets(w.keys) && !h.reads.arrays.meets(w.arrays) && !h.reads.owners.meets(w.owners));
  }

  private isInside(place: Place): boolean {
    return place.isInVariable(place.projs.length) && place.base.kind < VK.Global && !this.exposed.has(place.base);
  }

  /** False if a part cannot be stored by itself */
  private differences(old: int, now: int, t: Type, name: string, into: Change): boolean {
    if (old === now) return true;
    if (t.kind === TK.Struct && this.kinds[now] === Is.Made && this.types[now] === t)
      return t.cls!.fields.every(f => f.type.isSingleton() || this.differences(this.part(old, f), this.part(now, f), this.typeOf(t, f), name + "." + this.l.fieldName(f), into));
    const m = t.kind === TK.Union && this.kinds[now] === Is.Wrapped ? this.types[now] : null;
    if (m?.kind === TK.Struct && t.members.includes(m!) && this.l.hasInPlace(t) && this.holds(this.s, old, m!)) {
      into.tests.push(this.l.hasTag("(*at)" + name, t, t.members.indexOf(m!)));
      return this.differences(this.member(old, m!), this.inner[now], m!, name + ".u.m" + t.members.indexOf(m!), into);
    }
    into.parts.push(name);
    return name !== "" && !this.l.isAggregate(t) && !this.l.ts.holdsAddress(t);
  }

  private numbersIn(t: Type): int {
    return t.kind === TK.Struct ? t.cls!.fields.reduce<int>((sum, f) => sum + (f.type.isSingleton() ? 0 : this.numbersIn(f.type)), 0) : t.members.reduce<int>((most, m) => Math.max(most, this.numbersIn(m) + 1), 1);
  }

  private isWanted(ins: Ins): boolean {
    if (ins.op !== Op.Store || ins.init || ins.a!.type !== ins.place!.type || ins.place!.isInVariable(ins.place!.projs.length)) return false;
    const last = ins.place!.projs.at(-1)?.field ?? null, t = ins.place!.type;
    return t.kind === TK.Struct || (t.kind === TK.Union && t.has(TK.Struct)) || (last !== null && last.readonly && last.owner.isValue && t.elem === null);
  }

  private store(ins: Ins): void {
    const place = ins.place!, now = this.valueOf(ins.a!);
    if (!this.canHold(place) || ins.a!.type.kind !== place.type.kind) return this.forget(ins);
    const keys = this.keysOf(place), at = this.around(place, keys), whole = at < 0 ? undefined : this.s.held.find(h => h.key === keys[at]), change = new Change();
    if (this.isWanted(ins) && ins.guarded === 0 && ins.watched === 0 && this.differences(this.found(place, keys), now, place.type, "", change)) {
      if (change.parts.length === 0 && ins.isProven()) {
        ins.op = Op.Nop;
        ins.a = ins.place = null;
        return;
      }
      if (change.parts.length < this.numbersIn(place.type) && !(ins.races && !isUnshared(place)) && !this.l.ts.holdsAddress(place.type)) this.changes.set(ins, change);
    }
    this.forget(ins);
    if (whole !== undefined) this.hold(new Held(whole.key, whole.type, this.changed(whole.value, place, at, now), whole.reads));
    else this.hold(new Held(keys[keys.length - 1], place.type, now, this.readsOf(place)));
  }

  private loaded(ins: Ins): int {
    const place = ins.place!;
    if (this.isInside(place)) return place.projs.reduce<int>((n, s) => this.part(n, s.field!), this.valueOf(place.base));
    if (!this.canHold(place)) return this.number();
    const keys = this.keysOf(place), isAnew = ins.races && place.projs.some((_, i) => !isUnshared(place, i + 1)), key = keys[keys.length - 1];
    if (isAnew) this.s.held = this.s.held.filter(h => !keys.includes(h.key) && !h.key.startsWith(key + "."));
    const n = this.found(place, keys);
    if (this.around(place, keys) < 0) this.hold(new Held(key, place.type, n, this.readsOf(place)));
    return n;
  }

  private converted(ins: Ins): int {
    const from = ins.a!.type, to = ins.dst!.type, n = this.valueOf(ins.a!);
    if (from.kind === to.kind) return (to.kind === TK.Int && !ins.wraps) || to.kind === TK.Class || (to.kind === TK.Union && (from.members.every(m => to.members.includes(m)) || to.members.every(m => from.members.includes(m)))) ? n : this.number();
    if (to.kind === TK.Union && to.members.includes(from)) return from.isSingleton() ? this.once("s" + from.id) : this.wrapped(n, from);
    if (from.kind !== TK.Union || to.kind !== TK.Struct || !from.members.includes(to)) return this.number();
    this.s.seen.add(this.member(n, to));
    return this.member(n, to);
  }

  private resultOf(ins: Ins): int {
    if (ins.op === Op.Mov) return ins.a!.type === ins.dst!.type || ins.dst!.type.kind === TK.Int ? this.valueOf(ins.a!) : this.number();
    if (ins.op === Op.Conv) return this.converted(ins);
    if (ins.op === Op.Load) return this.loaded(ins);
    if (ins.op === Op.Bin && ins.dst!.type.kind === TK.Int) return this.once("b" + ins.sub + (ins.wraps ? "w" + ins.dst!.type.id : "") + " " + this.valueOf(ins.a!) + " " + this.valueOf(ins.b!));
    const n = this.number(), place = ins.place;
    const isAddress = (ins.op === Op.Addr || ins.op === Op.Borrow) && ins.dst!.type.kind === TK.Ref && ins.dst!.type.elem === place!.type && place!.type.kind === TK.Struct;
    if (isAddress && this.canHold(place!) && place!.projs.every((s, i) => (s.kind === PK.Field ? i > 0 || place!.deref : i === 0 && !place!.deref && s.from.kind === TK.Slice))) this.addresses.set(n, this.keysOf(place!).at(-1)!);
    return n;
  }

  private step(ins: Ins): void {
    const place = ins.place;
    if (ins.op === Op.Store && this.isInside(place!)) return this.set(place!.base, this.changed(this.valueOf(place!.base), place!, 0, this.valueOf(ins.a!)));
    if (ins.op === Op.Store) return this.store(ins);
    const n = ins.dst === null ? -1 : this.resultOf(ins);
    this.forget(ins);
    if ((ins.op === Op.MoveIn || ins.op === Op.MoveOut) && this.isInside(place!)) this.set(place!.base, this.number());
    if (ins.throws && ins.handler !== null) this.flow(ins.handler);
    if (ins.dst !== null) this.set(ins.dst, n);
  }

  private flow(to: Block): void {
    const old = this.starts.get(to), s = this.s, pairs = new Map<string, int>();
    if (old === undefined) return void this.starts.set(to, s.copy());
    const either = (a: int, b: int, t: Type): int => {
      if (a === b) return a;
      let n = pairs.get(a + " " + b);
      if (n !== undefined) return n;
      const m = this.kinds[a] === Is.Wrapped ? this.types[a] : this.kinds[b] === Is.Wrapped ? this.types[b] : null;
      if (t.kind === TK.Struct && (this.kinds[a] === Is.Made || this.kinds[b] === Is.Made)) n = this.of(t, f => either(this.part(a, f), this.part(b, f), this.typeOf(t, f)));
      else if (t.kind === TK.Union && m !== null && this.holds(old, a, m) && this.holds(s, b, m)) n = this.wrapped(either(this.member(a, m), this.member(b, m), m), m);
      else n = this.number();
      pairs.set(a + " " + b, n);
      return n;
    };
    for (const [v, n] of [...old.values]) s.values.has(v) ? old.values.set(v, either(n, s.values.get(v)!, v.type)) : old.values.delete(v);
    old.held = old.held.flatMap(h => s.held.filter(g => g.key === h.key).map(g => (g.value === h.value ? h : new Held(h.key, h.type, either(h.value, g.value, h.type), h.reads))));
    for (const n of [...old.seen]) if (!s.seen.has(n)) old.seen.delete(n);
  }

  private enterLoop(fn: Fn, head: Block): void {
    for (const b of bodyOf(fn, head)) {
      for (const ins of b.ins) {
        this.forget(ins);
        if (ins.dst !== null) this.s.values.delete(ins.dst);
        if (ins.place !== null && ins.op !== Op.Load) this.s.values.delete(ins.place.base);
      }
    }
  }

  run(fn: Fn): void {
    if (fn.isTable || fn.cold || fn.resumable || fn.blocks.length > MOST_BLOCKS || !fn.blocks.some(b => !b.cold && b.ins.some(ins => this.isWanted(ins))) || !isOrderly(fn)) return;
    countDefinitions(fn);
    this.kinds = [];
    this.inner = [];
    this.types = [];
    for (const all of [this.changing, this.exposed]) all.clear();
    this.made.clear();
    this.named.clear();
    this.addresses.clear();
    this.fixed.clear();
    this.starts.clear();
    this.number();
    const used = new Set<Var>();
    for (const b of fn.blocks) for (const ins of b.ins) eachOperand(ins, v => void used.add(v));
    for (const v of fn.vars) if (v.addressed) this.exposed.add(v);
    for (const v of fn.vars) if (v.defs > 1) this.changing.add(v);
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if ((ins.op === Op.Addr || ins.op === Op.Borrow) && ins.place!.isInVariable(ins.place!.projs.length) && used.has(ins.dst!)) this.exposed.add(ins.place!.base);
        if ((ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut) && !ins.place!.deref) this.changing.add(ins.place!.base);
      }
    }
    this.starts.set(fn.blocks[0], new State());
    for (const b of fn.blocks) {
      this.s = this.starts.get(b) ?? new State();
      if (b.isLoop) this.enterLoop(fn, b);
      for (const ins of b.ins) this.step(ins);
      successors(b.last(), to => void (to.order > b.order && this.flow(to)));
      this.starts.delete(b);
    }
  }
}
