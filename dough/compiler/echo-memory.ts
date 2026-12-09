"use dough";
// The variables of a run of `echo.ts`, what it has written, and what others have seen of that.
import { bitsOf, int, u64, wrapU64 } from "dough";
import { Cell, Kind, Thing, Trapped, Undecided, Val, World } from "./echo-world.ts";
import { Facts, Writes } from "./facts.ts";
import { Ins, PK, Place, VK, Var } from "./ir.ts";
import { Field, TK, Type } from "./types.ts";

export const MORE = "more than an answer";

/** It does not show if the place has what it had. */
class Change {
  readonly seen: Gc<Piece[]> = [];
  constructor(
    readonly old: Val,
    public now: Val,
  ) {}
}

type Piece = string | Val | Change;

function told(all: Piece[]): string {
  return all.map(p => (typeof p === "string" ? p + " " : p instanceof Val ? p.describe() + " " : p.old.describe() === p.now.describe() ? "" : told(p.seen))).join("");
}

class Written {
  constructor(
    readonly value: Val,
    /** After so many events. */
    readonly time: int,
    readonly type: Type,
  ) {}
}

function whole(thing: Thing, type: Type): Cell {
  return new Cell(thing, "*", type, w => w.variables || w.structs);
}

function wordOf(digits: string): u64 {
  const isNegative = digits.startsWith("-"), text = digits.slice(isNegative ? 1 : 0), radix = text.startsWith("0x") ? 16 : 10;
  let w: u64 = 0n;
  for (const c of text.slice(radix === 16 ? 2 : 0)) w = wrapU64(w * u64(radix) + u64(parseInt(c, 16) | 0));
  return isNegative ? wrapU64(0n - w) : w;
}

export abstract class Store {
  /** What can be seen at each, in pieces, since some of it is still open. */
  readonly events: Gc<Piece[]>[] = [];
  protected values: Gc<Map<Var, Val>> = new Map<Var, Val>();
  /** Of calls that are tried out. */
  protected depth = 0;
  private readonly memory = new Map<Thing, Gc<Map<string, Written>>>();
  private readonly changed = new Map<string, Change>();
  /** By event. Null: all that can change. */
  private readonly writes: (Writes | null)[] = [];
  private readonly globals: Thing;

  constructor(
    protected readonly w: World,
    protected readonly facts: Facts,
  ) {
    this.globals = new Thing("g", w.ts.any, null, false);
  }

  protected abstract number(v: Var): number;

  protected get(v: Var): Val {
    const w = this.w, t = v.type;
    if (v.kind === VK.Global) return this.read(this.cellOf(v), false);
    if (v.kind !== VK.Const) {
      if (this.homes.has(v)) return this.read(this.homes.get(v)!, false);
      const known = this.values.get(v);
      if (known === undefined && v.zeroed) return this.set(v, this.zero(t));
      if (known === undefined) throw new Undecided("v" + v.id + " is not set");
      return this.mine(known);
    }
    if (t.isWord64()) return w.word(wordOf(v.str), t);
    if (t.kind === TK.Str) return w.decide(w.at("literal " + v.str, w.ts.strLit(v.str)));
    return t.isNumber() || t.isRaw ? w.number(v.num) : t.isSingleton() ? w.decide(new Val(t)) : w.decide(w.at("constant " + v.spelled(), t));
  }

  protected readonly named = new Map<string, Thing>();

  /** What another run has made goes by its name. */
  protected mine(given: Val): Val {
    const v = given.itself(), thing = v.thing;
    if (thing === null || !thing.isNew || thing.name === "") return v;
    const own = this.named.get(thing.name);
    if (own === undefined) throw new Undecided("made by another run");
    return own === thing ? v : this.w.refer(v.kind, own, v.num, v.count);
  }

  protected set(v: Var, value: Val): Val {
    if (this.homes.has(v)) return this.write(this.homes.get(v)!, value);
    this.values.set(v, value);
    return value;
  }

  /** Of variables whose addresses have been taken. */
  protected homes: Gc<Map<Var, Cell>> = new Map<Var, Cell>();

  protected addressOf(place: Place): Val {
    let cell = this.find(place, false);
    if (place.type.kind >= TK.Fixed && place.type.kind <= TK.Slice) {
      const v = this.thingIn(cell === null ? this.get(place.base) : this.read(cell, false));
      return this.w.refer(Kind.View, v.thing!, v.num, v.count);
    }
    if (cell === null) {
      cell = whole(this.fresh(this.w.ts.any), place.type);
      this.write(cell, this.values.get(place.base) ?? this.zero(place.type));
      this.homes.set(place.base, cell);
    }
    const address = this.w.refer(Kind.View, cell.thing);
    address.cell = cell;
    return address;
  }

  protected fresh(t: Type): Thing {
    const made = new Thing("", t, t.cls, true);
    made.depth = this.depth;
    return made;
  }

  protected zero(t: Type): Val {
    const w = this.w;
    if (t.isNumber() || t.isRaw) return w.number(0);
    if (t.kind === TK.Bool || t.isWord64()) return t.kind === TK.Bool ? w.truth(false) : w.word(0n, t);
    if (t.kind >= TK.Struct && t.kind <= TK.Box) return w.refer(Kind.Thing, this.fresh(t));
    return w.made(Kind.Unit, t.has(TK.Undef) || !t.has(TK.Null) ? w.ts.undef : w.ts.nul, 0);
  }

  // ── memory ──

  protected cellOf(global: Var): Cell {
    return new Cell(this.globals, global.name + global.id, global.type, w => !global.own && !global.name.startsWith("known") && w.keys.has(global.index));
  }

  protected fieldOf(thing: Thing, f: Field): Cell {
    return new Cell(thing, "." + f.name + f.index, f.type, w => (f.owner.isValue ? w.structs || w.keys.has(f.key) : false) || (!f.readonly && (w.keys.has(f.key) || w.keys.has(f.shadow))));
  }

  protected elementOf(thing: Thing, i: number, from: Type): Cell {
    if (from.elem === null) throw new Undecided("elements of " + from.toString());
    const id = this.facts.idOf(from), isOfStack = from.name === "Window" || from.name === "Stack";
    return new Cell(thing, "[" + i + "]", from.elem!, w => isOfStack || w.arrays.has(id * 2 + 1) || w.arrays.has(id * 2));
  }

  protected lengthOf(v: Val): Val {
    const t = v.thing!.type, id = this.facts.idOf(t);
    if (v.count !== null || t.room > 0) return v.count ?? this.w.number(t.room);
    return this.read(new Cell(v.thing!, "#", this.w.ts.len, w => t.kind === TK.Array && w.arrays.has(id * 2)), false);
  }

  protected read(c: Cell, isStable: boolean): Val {
    let since = isStable || c.thing.isFrozen || c.thing.name === "" ? -1 : this.writes.length - 1;
    const isOwned = c.type.kind >= TK.Struct && c.type.kind <= TK.Box;
    while (since >= 0 && this.writes[since] !== null && !c.isChangedBy(this.writes[since]!)) since--;
    const mine = this.memory.get(c.thing)?.get(c.part);
    if (mine !== undefined && mine.time > since) return mine.value.itself();
    if (c.thing.isNew && since < 0) return this.note(c, this.zero(c.type));
    const v = this.w.at(c.thing.name + c.part + (since < 0 || c.type.kind === TK.Struct ? "" : "@" + since), c.type);
    if (c.type === this.w.ts.u8 && v.kind === Kind.Open) this.makeBytes(c, since);
    return this.mine(isOwned ? this.w.decide(v) : v);
  }

  /** So that they make sensible numbers of all sizes. */
  protected makeBytes(c: Cell, since: int): void {
    const at = Number(c.part.slice(1, -1)), first = at - (at % 8), small = (): u64 => u64(this.w.between(-2147483648, 2147483647) >>> 0);
    const all = this.w.chance(0.5) ? bitsOf(this.w.below(4000) / 16) : small() | wrapU64(small() << 32n);
    for (let i = 0; i < 8 && !isNaN(at); i++) this.w.numberWithin(this.w.at(c.thing.name + "[" + (first + i) + "]" + (since < 0 ? "" : "@" + since), c.type), int((all >> u64(i * 8)) & 255n), int((all >> u64(i * 8)) & 255n));
  }

  protected write(c: Cell, v: Val): Val {
    if (this.depth > 0 && (c.thing.name !== "" || c.thing.depth < this.depth)) throw new Undecided(MORE);
    const name = c.thing.name + c.part;
    if (c.thing.name !== "" && !this.changed.has(name)) this.changed.set(name, new Change(this.read(c, false), v));
    if (c.thing.name !== "") this.changed.get(name)!.now = v;
    return this.note(c, v);
  }

  protected note(c: Cell, v: Val): Val {
    if (!this.memory.has(c.thing)) this.memory.set(c.thing, new Map<string, Written>());
    this.memory.get(c.thing)!.set(c.part, new Written(v, this.events.length, c.type));
    return v;
  }

  protected thingIn(given: Val): Val {
    const v = this.w.decide(given);
    if (v.thing === null) throw v.kind === Kind.Text ? new Undecided("the inside of a text") : new Trapped("nothing there");
    return v;
  }

  protected inside(v: Val, index: Val, size: number): number {
    const w = this.w, length = this.lengthOf(v), i = w.numberWithin(index, 0, length.kind === Kind.Open ? 12 : length.num - size);
    if (i < 0 || !(w.narrow(length, i + size, Infinity) || i + size <= w.numberWithin(length, 0, Infinity))) throw new Trapped("out of bounds");
    return v.num + i;
  }

  /** Null for the variable itself. */
  protected find(place: Place, isStable: boolean): Cell | null {
    let cell = place.base.kind === VK.Global ? this.cellOf(place.base) : null;
    if (place.deref && place.base.type.kind === TK.Ref) {
      const address = this.thingIn(this.get(place.base)), kind = place.base.type.elem!.kind;
      cell = address.cell ?? (kind >= TK.Fixed && kind <= TK.Slice ? null : whole(address.thing!, place.base.type.elem!));
    } else if (!place.deref) cell ??= this.homes.get(place.base) ?? null;
    for (const s of place.projs) {
      const from = this.thingIn(cell === null ? this.get(place.base) : this.read(cell, isStable));
      if (s.kind === PK.Field) cell = this.fieldOf(from.thing!, s.field!);
      else if (s.kind === PK.Unbox) cell = whole(from.thing!, s.type);
      else cell = this.elementOf(from.thing!, s.from.name === "Window" ? from.num + this.number(s.index!) : this.inside(from, this.get(s.index!), 1), s.from);
    }
    return cell;
  }

  private nameOf(place: Place): string {
    const f = place.projs[0].field;
    if (f === null) throw new Undecided("the inside of a text");
    return f.name;
  }

  protected valueAt(ins: Ins): Val {
    const place = ins.place!, base = place.projs.length === 1 && place.deref ? this.w.decide(this.get(place.base)) : null;
    if (base?.kind === Kind.Text) return this.w.at("text " + base!.text + this.nameOf(place) + (ins.isStable || place.projs[0].field!.readonly ? "" : this.events.length), place.type);
    const cell = this.find(place, ins.isStable);
    return cell === null ? this.get(place.base) : this.read(cell, ins.isStable);
  }

  protected copied(given: Val): Val {
    const v = given.type.has(TK.Struct) ? this.w.decide(given) : given;
    if (v.kind !== Kind.Thing || v.thing!.type.kind !== TK.Struct) return v;
    const made = this.fresh(v.thing!.type);
    for (const f of made.cls!.fields) this.write(this.fieldOf(made, f), this.copied(this.read(this.fieldOf(v.thing!, f), false)));
    return this.w.refer(Kind.Thing, made);
  }

  // ── what can be seen ──

  protected show(given: Val, into: Gc<Piece[]>): void {
    const v = given.itself(), thing = v.thing;
    into.push(v);
    if (thing === null || thing.name !== "") return;
    thing.name = "new" + this.events.length + "." + this.shown++;
    this.named.set(thing.name, thing);
    const parts = this.memory.has(thing) ? [...this.memory.get(thing)!.keys()] : ([] as string[]);
    parts.sort();
    for (const part of parts) {
      const { value: content, type } = this.memory.get(thing)!.get(part)!;
      const change = new Change(content.thing === null ? this.zero(type) : this.w.truth(false), content);
      into.push(change);
      change.seen.push(part);
      this.show(content, change.seen);
    }
    into.push(";");
  }

  protected shown = 0;

  protected spelled(given: Val): string {
    const v = this.w.decide(given), thing = v.thing;
    return thing?.type.kind === TK.Struct ? "{" + thing!.cls!.fields.map(f => this.spelled(this.read(this.fieldOf(thing!, f), false))).join() + "}" : v.describe();
  }

  protected happens(what: string, given: Val[], writes: Writes | null): void {
    if (this.depth > 0) throw new Undecided(MORE);
    const seen: Gc<Piece[]> = [what];
    this.shown = 0;
    for (const v of given) this.show(v, seen);
    const names = [...this.changed.keys()];
    names.sort();
    for (const name of names) {
      const change = this.changed.get(name)!;
      seen.push(change);
      change.seen.push(name);
      this.show(change.now, change.seen);
    }
    this.changed.clear();
    this.events.push(seen);
    this.writes.push(writes);
  }

  tells(event: int): string {
    return event < this.events.length ? told(this.events[event]) : "nothing";
  }
}

