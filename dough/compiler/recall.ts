"use dough";
import { Ids } from "./effects.ts";
import { isAliased, type Cell, type Facts, type State, type Writes } from "./facts.ts";
import { Block, Fn, Ins, Op, PK, Place, Proj, VK, Var } from "./ir.ts";
import { Paths, SIZE, Step, VALUE } from "./paths.ts";
import { isPrivate } from "./racing.ts";
import { Datum, Term, Terms } from "./terms.ts";
import { Field, LIMIT, TK, Type, Types } from "./types.ts";
import { Order } from "./verify.ts";

export const LENGTH = -1;
export const NUMBER = -2;
/** An index below it leads into the buffer, or faults at null. */
const ROOM = -3;
const TAIL = -4;

/**
 * What was last seen in memory somewhere, and what can change that. Only a variable is sure to hold it still: a cell that was freed too
 * early is cleared, or has a second owner. Until such an owner writes, the length in the header of an array is at most `term`, and that
 * is at most the room.
 */
export class Slot {
  term: Term | null = null;
  /** So the start of the block says, and `term` is what that has. */
  held: Var | null = null;
  isGone = false;
  /** -1 and null until something of the same form is asked for, if it is `unnamed`. */
  name = -1;
  object: Datum | null = null;
  /** The one that had the name before, and stands for it. */
  twin: Slot | null = null;
  readonly root: Var;
  constructor(
    readonly place: Place,
    readonly way: Way,
  ) {
    this.root = place.base;
  }
}

/** What is the same of all slots for the first `steps` steps of a place. */
export class Way {
  readonly keys: int[] = [];
  readonly arrays: int[] = [];
  readonly owners: int[] = [];
  inStruct = false;
  startsWithField = false;
  hasBuffer = false;
  isStorage = false;
  isHeader = false;
  /** Values in objects can only be at the same place if this is the same. */
  form = VALUE;
  /** It belongs to a variable. */
  isLocal = false;
  /** Its variable is never lent. */
  isHidden = false;
  constructor(
    readonly of: Recall,
    readonly steps: int,
    readonly isLength: boolean,
    /** For the same place. */
    readonly other: Way | null,
  ) {}

  isAmong(w: Writes): boolean {
    return this.keys.some(k => w.keys.has(k)) || this.arrays.some(a => w.arrays.has(a));
  }
}

const enum Kind {
  Alias,
  Range,
  Constant,
  Below,
}

/** What the start of a block says of a variable, and where the next such thing is. */
class Mention implements Value {
  constructor(
    readonly kind: Kind,
    readonly a: Var,
    readonly b: Var,
    readonly x: number,
    readonly y: number,
    readonly next: int,
  ) {}
}

export class Entry {
  isDirty = true;
  /** The walk through the only block before it has gone on here, with all that it knew. */
  isCarried = false;
  readonly edits: number[] = [];
  /** Of variables by id, and of what is in variables by name. */
  readonly types = new Map<int, Type>();
  readonly contents = new Map<int, Type>();
  /** The range of the number in the header. */
  readonly stages = new Map<int, Type>();
  constructor(readonly said: State) {}
}

/** What the prover says. None of it is believed. */
export class Certificate {
  readonly starts = new Map<Block, State>();
  /** What a name that the program does not compute stands for. */
  readonly origins = new Map<Var, Cell>();
  /** By the id of a variable: the order of the last block in which it matters. */
  readonly last: int[] = [];
}

/** What variables and memory hold at a point of a block. */
export abstract class Recall extends Terms {
  protected readonly ts: Types;
  protected readonly atStart: (Term | null)[] = [];
  protected readonly now: (Term | null)[] = [];
  protected readonly touched: Var[] = [];
  protected readonly slots: (Slot | null)[] = [];
  protected readonly made: Slot[] = [];
  protected readonly unnamed: Slot[] = [];
  protected readonly paths = new Paths();
  protected readonly studied: Place[] = [];
  /** Those that are not hidden, and by the id of their variable those that are. */
  protected readonly open: Slot[] = [];
  protected readonly hidden = new Map<int, Gc<Slot[]>>();
  protected constants: Var[] = [];
  protected readonly numbers = new Map<Var, int>();
  protected literals: Term;
  /** Data are numbered anew in each walk through a block. */
  protected walks = 0;
  private starts = 0;
  /** The names of what follows from a variable that `atStart` has had. */
  protected readonly entered: Var[] = [];
  protected data = 0;
  /** They can be assigned through an address. */
  protected readonly exposed: Var[] = [];
  protected readonly isExposed = new Ids();
  protected readonly lent = new Ids();
  protected entry: Entry | null = null;
  protected block: Block;
  protected depth = 0;
  /** Memory has been written since the start of the block. */
  protected isChanged = false;
  /** By the id of a variable: the last walk through a block whose start mentions it. */
  private readonly mentionedIn: Int32Array;
  private readonly firstMention: Int32Array;
  private readonly mentions: Mention[] = [];
  /** By the id of a name for what follows from the value of a variable: that variable. */
  private readonly constantOf: (Var | null)[] = [];

  constructor(
    protected readonly all: Facts,
    protected readonly fn: Fn,
    protected readonly said: Certificate,
    protected readonly order: Order,
  ) {
    super();
    this.ts = all.p.types;
    this.block = fn.blocks[0];
    this.literals = this.fresh(this.ts.never);
    this.mentionedIn = new Int32Array(said.last.length);
    this.firstMention = new Int32Array(said.last.length);
    for (let i = 0; i < said.last.length; i++) this.constantOf.push(null);
    for (const [g, c] of said.origins) if (g.isGhost && this.follows(g)) this.constantOf[g.id] = c.place.base;
  }

  private mention(v: Var, kind: Kind, a: Var, b: Var, x: number, y: number): void {
    if (v.kind >= VK.Global) return;
    const next = this.mentionedIn[v.id] === this.starts ? this.firstMention[v.id] : -1;
    this.mentionedIn[v.id] = this.starts;
    this.firstMention[v.id] = this.mentions.push(new Mention(kind, a, b, x, y, next)) - 1;
  }

  /** From the last to the first. */
  protected noteMentions(said: State): void {
    this.mentions.length = 0;
    this.starts++;
    for (const d of said.below.toReversed()) {
      this.mention(d.a, Kind.Below, d.a, d.b, d.c, 0);
      if (d.b !== d.a) this.mention(d.b, Kind.Below, d.a, d.b, d.c, 0);
    }
    for (const g of this.constants.toReversed()) this.mention(this.constantOf[g.id]!, Kind.Constant, g, g, 0, 0);
    for (const r of said.ranges.toReversed()) this.mention(r.v, Kind.Range, r.v, r.v, r.lo, r.hi);
    for (const d of said.aliases.toReversed()) this.mention(d.a, Kind.Alias, d.a, d.b, d.c, 0);
  }

  /** The value of `ins.dst`. */
  protected abstract result(ins: Ins): Term;

  // ── values ──

  protected fresh(t: Type): Term {
    return new Term(new Datum(this.ts.borrowed(t), t.kind === TK.Int ? t.lo : -Infinity, t.kind === TK.Int ? t.hi : Infinity), 0);
  }

  protected part(of: Term, key: int, type: Type): Term {
    const parts = (of.d.parts ??= new Map<int, Term>());
    let t = parts.get(key);
    if (t === undefined) parts.set(key, (t = this.fresh(type)));
    return t;
  }

  protected setPart(of: Term, key: int, t: Term): void {
    (of.d.parts ??= new Map<int, Term>()).set(key, t);
  }

  protected numbered(c: Var): int {
    if (!this.numbers.has(c)) this.numbers.set(c, this.numbers.size);
    return this.numbers.get(c)!;
  }

  protected term(v: Var): Term {
    return v.kind >= VK.Global ? this.entryOf(v) : (this.now[v.id] ?? this.entryOf(v));
  }

  protected set(v: Var, t: Term): void {
    this.touched.push(v);
    this.now[v.id] = t;
  }

  /** It names something that follows from the value of a variable. */
  protected isConstant(g: Var): boolean {
    return g.isGhost && this.constantOf[g.id] !== null;
  }

  private follows(g: Var): boolean {
    const c = this.said.origins.get(g);
    if (c === undefined || c.constant !== g || c.place.base.kind === VK.Global || c.place.base.type.kind === TK.Ref) return false;
    return c.isLength ? c.steps === 0 && this.typeAt(c.place, 0).kind !== TK.Array : this.measures(c.place, c.steps);
  }

  protected isSetHere(v: Var): boolean {
    return v.kind < VK.Global && (this.now[v.id] !== null || (this.isConstant(v) && this.isSetHere(this.constantOf[v.id]!)));
  }

  /** `v` has had its value since before `user` got its own. */
  protected isStable(v: Var | null, user: Var): boolean {
    return (
      v === null ||
      v.kind === VK.Const ||
      (v.defs === 1 && v.kind !== VK.Global && !v.zeroed && !this.isExposed.has(v.id) && this.order.isSetBefore(v, user))
    );
  }

  /** The result follows from the operands, whenever it is asked for. */
  protected isTimeless(ins: Ins): boolean {
    const v = ins.dst!;
    const place = ins.place;
    if (!this.isStable(ins.a, v) || !this.isStable(ins.b, v) || !ins.args.every(a => this.isStable(a, v))) return false;
    if (ins.held !== null) return this.isStable(ins.held, v);
    if (place === null) return ins.op !== Op.Zero && (ins.op < Op.Call || ins.op === Op.Prim);
    return place.isVar() && this.isStable(place.base, v) && ins.op !== Op.MoveOut && place.type.kind !== TK.Array;
  }

  protected entryOf(v: Var): Term {
    if (v.kind === VK.Const && v.type.kind === TK.Int) return new Term(new Datum(v.type, v.num, v.num), 0);
    if (v.kind === VK.Const) return this.part(this.literals, this.numbered(v), v.type);
    const known = this.atStart[v.id];
    if (known !== null) return known;
    const said = this.entry!.said;
    const def =
      v.defs === 1 && !v.zeroed && this.depth < 16 && !this.isExposed.has(v.id) && this.order.isSetAt(v, this.block) ? v.def : null;
    const first = this.mentionedIn[v.id] === this.starts ? this.firstMention[v.id] : -1;
    const same = first >= 0 && this.depth < 16 && this.mentions[first].kind === Kind.Alias ? this.mentions[first] : undefined;
    const held =
      this.depth < 16 && v.addressed ? said.held.find(h => h.cell.place.base === v && h.cell.place.isVar() && !h.cell.isLength) : undefined;
    const depth = this.depth++;
    let t: Term;
    if (this.isConstant(v)) this.entered.push(v);
    if (this.isConstant(v)) t = this.named(this.said.origins.get(v)!, true);
    else if (same !== undefined) t = this.plus(this.entryOf(same.b), same.x, v.type);
    else if (held !== undefined) t = this.entryOf(held.v);
    else t = def !== null && this.isTimeless(def) ? this.result(def) : this.fresh(v.type);
    t = this.atStart[v.id] ?? t;
    this.atStart[v.id] = t;
    this.touched.push(v);
    this.depth = 0;
    t.d.isGiven ||= v.kind === VK.Param && v.defs === 1 && v.type.kind === TK.Ref && !this.isExposed.has(v.id);
    if (def?.op === Op.Borrow && this.isStable(def!.place!.base, v)) t.d.isGiven ||= this.isOutside(def!.place!);
    if (def !== null && def.place !== null && this.isStable(def.place.base, v)) this.isWithin(t, def);
    if (def !== null && (def.op === Op.Load || def.op === Op.Borrow)) this.isLong(t, def.place!, def.place!.projs.length);
    if (def?.op === Op.Len) this.isUsual(t, def);
    if (v.type.kind === TK.Int) this.bound(t, v.type.lo, v.type.hi);
    const type = this.entry!.types.get(v.id);
    if (type !== undefined) t.d.type = this.meet(t.d.type, type);
    for (let at = first; at >= 0; at = this.mentions[at].next) this.recall(v, t, this.mentions[at]);
    this.depth = depth;
    return t;
  }

  private recall(v: Var, t: Term, m: Mention): void {
    if (m.kind === Kind.Range) this.bound(t, m.x, m.y);
    if (m.kind === Kind.Constant) this.entryOf(m.a);
    if (m.kind !== Kind.Below) return;
    const other = m.a === v ? m.b : m.a;
    if (other.kind !== VK.Const && this.atStart[other.id] === null) this.entryOf(other);
    else this.grant(this.entryOf(m.a), this.entryOf(m.b), m.x);
  }

  // ── types ──

  protected members(t: Type): Type[] {
    return t.kind === TK.Union ? t.members.slice() : [t];
  }

  protected meet(known: Type, t: Type): Type {
    const ts = this.ts;
    const both = (m: Type, u: Type): Type => {
      if (ts.isSubtype(m, u)) return m;
      if (ts.isSubtype(u, m) || ts.isSubtype(ts.plain(m), ts.plain(u))) return u;
      if (m.kind === TK.Int && u.kind === TK.Int) return m.hi < u.lo || u.hi < m.lo ? ts.never : u;
      const isText = m.kind + u.kind === TK.Str + TK.Class && m.isCell() && u.isCell();
      if (isText) return m.cls!.extendsClass(u.cls!) || u.cls!.extendsClass(m.cls!) ? u : ts.never;
      const mayBe = m.kind !== u.kind && (m.isCell() ? u.isCell() : m.isNumber() && u.isNumber());
      return mayBe || m.kind === TK.Iface || m.open !== null || u.open !== null ? u : ts.never;
    };
    if (ts.isSubtype(known, t)) return known;
    return ts.union(this.members(known).flatMap(m => this.members(t).map(u => both(m, u))));
  }

  protected without(known: Type, t: Type): Type {
    const ts = this.ts;
    const left = (m: Type): Type =>
      ts.isSubtype(m, t) ? ts.never : m !== ts.bool ? m : ts.isSubtype(ts.yes, t) ? ts.no : ts.isSubtype(ts.no, t) ? ts.yes : m;
    return ts.union(this.members(known).map(left));
  }

  // ── memory ──

  private via(from: int, t: Term): int {
    if (t.d.lo === t.d.hi) return this.paths.after(from, Step.Number, t.d.lo + t.off);
    if (t.d.namedIn !== this.walks) t.d.name = this.data++;
    t.d.namedIn = this.walks;
    return this.paths.after(this.paths.after(from, Step.Datum, t.d.name), Step.Number, t.off);
  }

  protected from(start: int, v: Var): int {
    return this.paths.after(start, v.kind === VK.Global ? Step.Global : Step.Variable, v.id);
  }

  protected slotAt(name: int): Slot | null {
    while (this.slots.length <= name) this.slots.push(null);
    return this.slots[name];
  }

  private wayTo(place: Place, steps: int, isLength: boolean): Way {
    if (place.ways?.of !== this) place.ways = null;
    if (place.ways === null) this.studied.push(place);
    for (let w = place.ways; w !== null; w = w.other) if (w.steps === steps && w.isLength === isLength) return w;
    const way = (place.ways = new Way(this, steps, isLength, place.ways));
    const base = place.base;
    const type = this.typeAt(place, steps);
    way.hasBuffer = isLength && (type.kind === TK.Class || type.kind === TK.Fixed || this.isValue(place, steps));
    const isFrozen =
      !place.deref &&
      base.defs === 1 &&
      base.type.kind === TK.Struct &&
      !this.lent.has(base.id) &&
      this.ts.isCopy(base.type) &&
      this.isInVariable(place, steps);
    const projs = place.projs.slice(0, way.hasBuffer ? 0 : steps);
    way.isStorage = !way.hasBuffer && !place.deref && !isFrozen && (base.type.kind !== TK.Slice || steps === 0);
    way.isLocal = (way.isStorage || isFrozen) && base.kind !== VK.Global && projs.every(s => !isAliased(this.all.p, s.from));
    if (way.isStorage && base.kind === VK.Global) way.keys.push(base.index);
    way.isHeader = isLength && !way.hasBuffer && !this.isInVariable(place, steps);
    for (const s of projs) {
      if (s.kind === PK.Index) way.arrays.push(this.all.idOf(s.from) * 2, this.all.idOf(s.from) * 2 + 1);
      if (s.kind === PK.Field && (!s.field!.readonly || s.field!.owner.isValue || this.fn.isCtor)) way.keys.push(s.field!.key);
      if (s.kind === PK.Field && s.field!.shadow >= 0) way.keys.push(s.field!.shadow);
      if (s.kind !== PK.Field && way.isHeader) way.owners.push(this.all.idOf(s.from));
      way.form = this.further(way.form, s);
      way.inStruct ||= s.kind === PK.Unbox || s.from.room > 0 || s.field?.owner.isValue === true;
    }
    way.startsWithField = projs.at(0)?.kind === PK.Field;
    if (way.isHeader) way.owners.push(this.all.idOf(type));
    if (isLength && type.kind === TK.Array) way.arrays.push(this.all.idOf(type) * 2);
    way.isHidden = way.isLocal && !this.lent.has(base.id);
    return way;
  }

  protected further(name: int, s: Proj): int {
    return s.kind === PK.Field ? this.paths.after(name, Step.Field, s.field!.key) : this.paths.after(name, Step.Type, s.from.id);
  }

  private along(first: int, place: Place, steps: int, atStart: boolean): int {
    let name = first;
    for (let i = 0; i < steps; i++) {
      const s = place.projs[i];
      name = this.further(name, s);
      if (s.kind !== PK.Field && s.index !== null) name = this.via(name, atStart ? this.entryOf(s.index) : this.term(s.index));
    }
    return name;
  }

  private enter(slot: Slot, name: int, object: Term | null): void {
    slot.name = name;
    slot.object = object?.d ?? null;
    this.slots[name] = slot;
    this.made.push(slot);
  }

  /** For a value in an object, at the start of the block. What can change it does not depend on which object that is. */
  protected slotInObject(place: Place, steps: int): Slot {
    const slot = new Slot(place, this.wayTo(place, steps, false));
    this.open.push(slot);
    this.unnamed.push(slot);
    return slot;
  }

  /** To those of that form, or to all. */
  protected giveNames(form: int = -1): void {
    for (let i = 0; i < this.unnamed.length; ) {
      const slot = this.unnamed[i];
      if (form >= 0 && slot.way.form !== form) {
        i++;
        continue;
      }
      this.unnamed.splice(i, 1);
      if (slot.isGone) continue;
      const object = this.entryOf(slot.root);
      const name = this.along(this.via(VALUE, object), slot.place, slot.way.steps, true);
      const twin = (slot.twin = this.slotAt(name));
      i = 0;
      if (twin === null) {
        this.enter(slot, name, object);
        continue;
      }
      slot.isGone = true;
      twin.held = slot.held;
      twin.term = null;
    }
  }

  protected slot(place: Place, steps: int, isLength: boolean): Slot {
    const base = place.base;
    const type = this.typeAt(place, steps);
    const way = this.wayTo(place, steps, isLength);
    const buffer = way.hasBuffer ? this.buffer(place, steps) : null;
    const object = buffer ?? (way.isStorage ? null : place.deref ? this.term(base) : this.content(place, 0));
    if (this.unnamed.length > 0 && object !== null && !isLength) this.giveNames(way.form);
    const first = object !== null ? this.via(isLength ? SIZE : VALUE, object) : this.from(isLength ? SIZE : VALUE, base);
    let name = this.along(first, place, buffer === null ? steps : 0, false);
    if (isLength && buffer === null) name = this.paths.after(name, Step.Type, type.id);
    if (buffer !== null && buffer.d.lengthIn >= 0) name = this.paths.after(this.via(VALUE, buffer.d.a!), Step.Field, buffer.d.lengthIn);
    let slot = this.slotAt(name);
    if (slot !== null) return slot;
    slot = new Slot(place, way);
    this.enter(slot, name, object);
    if (!way.isHidden || way.isHeader) this.open.push(slot);
    else if (this.hidden.has(base.id)) this.hidden.get(base.id)!.push(slot);
    else this.hidden.set(base.id, [slot]);
    const known = this.isChanged ? undefined : this.entry!.contents.get(name);
    if (known !== undefined) (slot.term = this.fresh(type)).d.type = known;
    return slot;
  }

  protected isInVariable(place: Place, steps: int): boolean {
    return this.fn.races ? isPrivate(place, steps) : place.isInVariable(steps);
  }

  protected typeAt(place: Place, steps: int): Type {
    return steps === place.projs.length ? place.type : place.projs[steps].from;
  }

  protected filled(slot: Slot, type: Type): Term {
    return (slot.term ??= slot.held !== null ? this.entryOf(slot.held) : this.fresh(type));
  }

  protected content(place: Place, steps: int, atStart: boolean = false): Term {
    const isBase = steps === 0 && place.base.kind !== VK.Global && (!place.deref || place.base.type.kind !== TK.Ref);
    if (isBase) return atStart ? this.entryOf(place.base) : this.term(place.base);
    return this.filled(this.slot(place, steps, false), this.typeAt(place, steps));
  }

  /** An address and a length that lie in a variable, and only change together. */
  protected isValue(place: Place, steps: int): boolean {
    const type = this.typeAt(place, steps);
    return (type.kind === TK.Typed || type.kind === TK.Slice) && type.room === 0 && this.isInVariable(place, steps);
  }

  /** The value whose length is asked for, unless that is in the header of an array. A class stands for its tail. */
  protected buffer(place: Place, steps: int, atStart: boolean = false): Term | null {
    const type = this.typeAt(place, steps);
    if (type.kind === TK.Class) return this.tail(this.content(place, 0, atStart), type);
    if (type.kind === TK.Fixed && steps > 0) return this.fresh(type);
    return type.kind === TK.Fixed || this.isValue(place, steps) ? this.content(place, steps, atStart) : null;
  }

  protected room(buffer: Term): Term {
    const isNew = buffer.d.parts?.has(ROOM) !== true;
    const room = this.part(buffer, ROOM, buffer.d.type.kind === TK.Fixed ? this.ts.vecLen : this.ts.len);
    if (isNew && buffer.d.type.kind !== TK.Fixed) this.learn(this.part(buffer, LENGTH, this.ts.len), room, 0);
    return room;
  }

  /** What the field can say without saying too much of a tail. */
  protected roomFor(object: Term, length: Field): Term {
    return this.part(object, length.key, this.ts.range(0, LIMIT));
  }

  protected tail(object: Term, type: Type): Term {
    const c = type.cls!;
    const t = this.part(object, TAIL - c.tail!.owner.id, c.tail!.type);
    if (c.tailLength === null) return t;
    t.d.a = object;
    t.d.lengthIn = c.tailLength.key;
    this.setPart(t, ROOM, this.roomFor(object, c.tailLength));
    this.bound(this.room(t), 0, this.ts.vecLen.hi);
    return t;
  }

  protected measures(place: Place, steps: int): boolean {
    return steps === 1 && place.deref && place.projs[0].kind === PK.Field && this.all.tailLengths.has(place.projs[0].field!);
  }

  /** If what is there says how much of a cell is used: how much there is. */
  protected roomAt(place: Place, steps: int, isLength: boolean, atStart: boolean): Term | null {
    if (!isLength && this.measures(place, steps)) return this.roomFor(this.content(place, 0, atStart), place.projs[0].field!);
    const buffer = isLength && !this.isValue(place, steps) ? this.buffer(place, steps, atStart) : null;
    return buffer === null ? null : this.room(buffer);
  }

  protected lengths(place: Place, steps: int): Type {
    const type = this.typeAt(place, steps);
    return type.kind === TK.Array || type.isPart() ? this.ts.arrayLen : this.ts.len;
  }

  /** The length is at most this. */
  protected length(place: Place, steps: int, atStart: boolean = false): Term {
    const room = this.typeAt(place, steps).room;
    if (room > 0) return this.fresh(this.ts.range(room, room));
    if (this.isValue(place, steps)) return this.part(this.content(place, steps, atStart), LENGTH, this.lengths(place, steps));
    const known = this.roomAt(place, steps, true, atStart);
    if (known === null && this.fn.races && !this.isInVariable(place, steps)) return this.fresh(this.lengths(place, steps));
    return known ?? this.filled(this.slot(place, steps, true), this.lengths(place, steps));
  }

  /** What the length is if the collector is right. It is at most the room. */
  protected seen(place: Place, steps: int): Term {
    const slot = this.slot(place, steps, true);
    if (slot.term === null && slot.held === null && this.isValue(place, steps)) return this.length(place, steps);
    const isNew = slot.term === null && slot.held === null;
    const t = this.filled(slot, this.lengths(place, steps));
    if (isNew) this.learn(t, this.length(place, steps), 0);
    return t;
  }

  protected least(place: Place, steps: int): number {
    const type = this.typeAt(place, steps);
    const key = steps > 0 ? (place.projs[steps - 1].field?.key ?? -1) : place.base.kind === VK.Global ? place.base.index : -1;
    return key >= 0 && (type.kind === TK.Typed || type.kind === TK.Fixed || type.lasts) ? this.all.leastLength(key) : 0;
  }

  /** `t` comes from there, so it is as long as all that are ever stored there. */
  protected isLong(t: Term, place: Place, steps: int): void {
    const least = this.least(place, steps);
    if (place.type.room > 0) return this.bound(this.part(t, LENGTH, this.ts.len), place.type.room, place.type.room);
    if (least === 0) return;
    this.bound(this.room(t), least, Infinity);
    this.part(t, LENGTH, this.ts.len).d.usual = least;
  }

  protected isUsual(t: Term, length: Ins): void {
    const place = length.place!;
    const whole = place.projs.length === 0 && place.base.kind !== VK.Global ? this.term(place.base).d.parts?.get(LENGTH) : undefined;
    t.d.usual = Math.max(t.d.usual, (whole?.d.usual ?? this.least(place, place.projs.length)) - t.off);
  }

  protected isWithin(t: Term, load: Ins): void {
    const room =
      load.op === Op.Load || load.op === Op.Len ? this.roomAt(load.place!, load.place!.projs.length, load.op === Op.Len, false) : null;
    if (room !== null) this.learn(t, room, 0);
  }

  /** What a name that the program does not compute stands for. */
  protected named(cell: Cell, atStart: boolean = false): Term {
    const room = this.roomAt(cell.place, cell.steps, cell.isLength, atStart);
    if (room !== null || !cell.isLength) return room ?? this.fresh(this.ts.int);
    const isRoom = !cell.isExact && cell.constant !== null && this.isValue(cell.place, cell.steps);
    return isRoom ? this.room(this.content(cell.place, cell.steps, atStart)) : this.length(cell.place, cell.steps, atStart);
  }

  /** What `v` has to lie between to pass for what is in `cell`. */
  protected span(cell: Cell, v: Var): Term[] {
    const { place, steps } = cell;
    if (v.isGhost && !cell.isExact && this.isValue(place, steps)) return [this.length(place, steps), this.room(this.content(place, steps))];
    const t = v.isGhost
      ? this.named(cell)
      : !cell.isLength
        ? this.content(place, steps)
        : cell.isExact
          ? this.length(place, steps)
          : this.seen(place, steps);
    return [t, t];
  }

  protected drop(s: Slot): void {
    s.isGone = true;
    if (s.name >= 0 && this.slots[s.name] === s) this.slots[s.name] = null;
  }

  private forgetIn(slots: Slot[], isGone: (s: Slot) => boolean): void {
    let kept = 0;
    for (const s of slots) {
      if (s.isGone || isGone(s)) this.drop(s);
      else slots[kept++] = s;
    }
    slots.length = kept;
  }

  /** `named`: the variable that is written by its name. */
  protected forget(isGone: (s: Slot) => boolean, named: Var | null = null): void {
    this.isChanged = true;
    this.forgetIn(this.open, isGone);
    const hidden = named === null || named.kind >= VK.Global ? undefined : this.hidden.get(named.id);
    if (hidden !== undefined) this.forgetIn(hidden, isGone);
  }

  /** It is in no variable of this function. */
  protected isOutside(place: Place): boolean {
    if (place.projs.some(s => s.kind !== PK.Field && s.from.room === 0 && s.from.kind !== TK.Slice)) return true;
    return place.deref && place.projs.every(s => s.kind === PK.Field) && (place.base.type.isCell() || this.term(place.base).d.isGiven);
  }

  /** What an address of a variable or of a value may lead to. */
  protected isAtHand(s: Slot): boolean {
    return !s.way.isStorage ? s.root.type.has(TK.Ref) : s.root.kind !== VK.Global && this.isExposed.has(s.root.id);
  }

  protected mayBeIn(s: Slot, local: Var): boolean {
    return s.root === local || (this.isExposed.has(local.id) && s.object?.isGiven === false && this.isAtHand(s) && (s.way.isStorage || s.root.type.isView()));
  }

  protected variablesChange(isOfType: (id: int) => boolean): void {
    this.forget(s => this.isAtHand(s) && !s.way.startsWithField);
    for (const v of this.exposed) if (isOfType(this.all.idOf(v.type))) this.set(v, this.fresh(v.type));
  }

  protected written(place: Place): void {
    const base = place.base;
    const last = place.projs.at(-1);
    const isWhole = place.type.kind >= TK.Struct;
    if (place.isVar() && base.kind !== VK.Global) this.set(base, this.fresh(base.type));
    if (!place.deref && base.kind !== VK.Global && place.projs.every(s => s.kind === PK.Field)) {
      this.forget(s => this.mayBeIn(s, base), base);
    } else if (last === undefined && place.deref) {
      this.variablesChange(id => id === this.all.idOf(place.type));
      this.forget(s => isWhole && s.way.inStruct && !s.way.isHidden);
    } else {
      const key = last === undefined ? base.index : (last.field?.key ?? -1);
      const id = last?.kind === PK.Index ? this.all.idOf(last.from) * 2 + 1 : -1;
      const parts = this.all.partsOf(place.type);
      const isAnywhere = isWhole && last?.kind === PK.Unbox;
      this.forget(
        s => (!s.way.isHidden || s.root === base) && (s.way.keys.includes(key) || s.way.arrays.includes(id) || (isAnywhere && s.way.inStruct) || s.way.isAmong(parts)),
        base,
      );
    }
  }

  protected after(w: Writes): void {
    if (w.variables) this.variablesChange(id => w.wholes.has(id));
    const changes = (way: Way): boolean =>
(w.structs && way.inStruct) || way.isAmong(w);
    this.forget(s => !s.way.isHidden && changes(s.way));
    this.forget(s => s.way.owners.some(t => w.owners.has(t)));
  }

  /** The place that the view `v` stands for. */
  protected viewed(v: Var): Place {
    const inner = v.defs === 1 && v.def?.op === Op.Borrow && !this.isExposed.has(v.id) ? v.def.place! : null;
    const isSame =
      inner !== null &&
      inner.type === v.type.elem &&
      inner.projs.every(s => s.kind === PK.Field) &&
      (!inner.deref || this.isStable(inner.base, v));
    if (v.type.kind === TK.Ref) return isSame ? inner! : new Place(v, true, [], v.type.elem!);
    return new Place(v, v.type.kind === TK.Fixed, [], v.type);
  }

  protected primitive(ins: Ins): void {
    for (const t of this.all.reach.calledBack(ins)) this.after(this.all.writesOf(t));
    if (ins.name === "writeFar") this.forget(s => !s.way.isHidden && s.way.arrays.length > 0);
    const step = ins.name === "vecPush" ? 1 : ins.name === "vecPop" ? -1 : 0;
    const first = ins.name.startsWith("vec") && ins.args.length > 0 && ins.args[0].type.kind === TK.Ref ? this.viewed(ins.args[0]) : null;
    const grows = (step > 0 || ins.name === "vecReserve") && this.isInVariable(first!, first!.projs.length);
    const before =
      step < 0 || grows ? this.length(first!, first!.projs.length) : ins.name === "vecTruncate" ? this.term(ins.args[1]) : null;
    for (let i = 0; i < ins.cases.length; i++) {
      if (ins.cases[i] === 0) continue;
      const target = this.viewed(ins.args[i]);
      const id = this.all.idOf(target.type) * 2;
      const isOwn = !target.deref && target.base.kind !== VK.Global && !isAliased(this.all.p, target.type);
      const changes = (s: Slot): boolean =>
        s.way.arrays.includes(id + 1) ||
        (ins.cases[i] === 2 && s.way.arrays.includes(id)) ||
        s.way.isAmong(this.all.partsOf(target.type.elem!));
      const isGiven = target.deref
        ? target.base.type.kind !== TK.Ref || this.term(target.base).d.isGiven
        : !isAliased(this.all.p, target.type);
      this.forget(s => (isOwn ? this.mayBeIn(s, target.base) : isGiven ? !s.way.isLocal : !s.way.isHidden) && changes(s), target.base);
    }
    this.all.eachOwner(ins, t => this.forget(s => s.way.owners.includes(t)));
    if (before === null) return;
    const after = this.plus(before, step, this.ts.arrayLen);
    this.bound(after, 0, this.ts.arrayLen.hi);
    this.slot(first!, first!.projs.length, true).term = after;
  }
}
