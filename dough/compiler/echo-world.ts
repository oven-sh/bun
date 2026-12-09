"use dough";
// Made-up values and memory for `echo.ts`. What nobody has asked about is left open, and once it has been decided it stays so for all runs.
import { bitsOf } from "dough";
import { Writes } from "./facts.ts";
import { ClassInfo, TK, Type, Types } from "./types.ts";

export const enum Kind {
  Open,
  Unit,
  Bool,
  /** `num`, an integer or not. */
  Number,
  Word,
  Text,
  Thing,
  /** `count` elements of `thing` from `num` on, or all of it if `count` is null. */
  View,
}

/** The run cannot go on, and nothing follows from that. */
export class Undecided extends Error {}

export class Trapped extends Error {}

/** An object, an array or a structure. */
export class Thing {
  /** It is known not to be of these. */
  readonly not: ClassInfo[] = [];
  isFrozen = false;
  /** Of the call that has made it. */
  depth = 0;
  constructor(
    /** "" as long as only the function can know it. */
    public name: string,
    readonly type: Type,
    /** It is of this class, or of one below. */
    public cls: ClassInfo | null,
    readonly isNew: boolean,
  ) {}

  canBe(c: ClassInfo): boolean {
    return this.cls !== null && (this.cls.extendsClass(c) || (!this.isNew && c.extendsClass(this.cls) && !this.not.some(n => c.extendsClass(n))));
  }
}

/** A place in a thing, and what a call has to write to change it. */
export class Cell {
  constructor(
    readonly thing: Thing,
    readonly part: string,
    readonly type: Type,
    readonly isChangedBy: (w: Writes) => boolean,
  ) {}
}

export class Val {
  kind = Kind.Open;
  num: number = 0;
  /** The low 32 bits of an integer that `num` rounds. */
  low: i32 = 0;
  word: u64 = 0n;
  text = "";
  thing: Thing | null = null;
  count: Val | null = null;
  same: Val | null = null;
  /** What it is the address of. */
  cell: Cell | null = null;
  /** As long as it is open. */
  readonly not: Type[] = [];
  constructor(
    public type: Type,
    readonly name: string = "",
  ) {}

  itself(): Val {
    return this.same?.itself() ?? this;
  }

  describe(): string {
    const v = this.itself();
    if (v.kind === Kind.Open) return "?" + v.name;
    if (v.kind === Kind.Unit) return v.type.toString();
    if (v.kind === Kind.Bool || v.kind === Kind.Number) return (v.kind === Kind.Bool ? "b" : "") + (Object.is(v.num, -0) ? "-0" : v.num);
    if (v.kind === Kind.Word) return v.word + "n";
    if (v.kind === Kind.Text) return JSON.stringify(v.text);
    return "<" + v.thing!.name + (v.cell?.part ?? "") + (v.kind === Kind.View ? "+" + v.num + ":" + (v.count?.describe() ?? "") : "") + ">";
  }
}

const EDGES = [0, 1, -1, 2, 3, 7, 8, 15, 16, 31, 32, 255, 256, 65535, 65536, 2147483647, -2147483648, 2147483646, 4294967295];
const FRACTIONS = [0.5, -0.5, 1.5, -0, NaN, Infinity, 1e21, 2147483648, -2147483649, 4294967296.5, 3.25];

export class World {
  /** What is done in lanes is not worked out, so it can only be compared with itself. */
  hasNewLanes = false;
  private readonly cells = new Map<string, Val>();
  private readonly things: Thing[] = [];
  private state: u32;

  constructor(
    readonly ts: Types,
    seed: int,
    /** The share of tests that lead on the usual way, if that is open. */
    readonly usually: number,
  ) {
    this.state = (Math.imul(seed | 0, 747796405) + 1) >>> 0;
  }

  below(n: number): number {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0;
    return Math.floor(((this.state >>> 4) / 268435456) * n);
  }

  chance(share: number): boolean {
    return this.below(1000) < share * 1000;
  }

  at(name: string, type: Type): Val {
    let v = this.cells.get(name);
    if (v === undefined) this.cells.set(name, (v = new Val(type, name)));
    return v;
  }

  made(kind: Kind, type: Type, num: number): Val {
    const v = new Val(type);
    v.kind = kind;
    v.num = num;
    return v;
  }

  number(n: number): Val {
    return this.made(Kind.Number, this.ts.f64, n);
  }

  truth(is: boolean): Val {
    return this.made(Kind.Bool, this.ts.bool, Number(is));
  }

  word(w: u64, type: Type): Val {
    const v = this.made(Kind.Word, type, 0);
    v.word = w;
    return v;
  }

  refer(kind: Kind, thing: Thing, from: number = 0, count: Val | null = null): Val {
    const v = this.made(kind, thing.type, from);
    v.thing = thing;
    v.count = count;
    return v;
  }

  /** Mostly small. */
  between(low: number, high: number): number {
    const how = this.below(20), n = how < 12 ? this.below(9) : how < 15 ? EDGES[this.below(EDGES.length) as int] : how < 17 ? this.below(4294967296) - 2147483648 : Math.max(low, -9) + this.below(9);
    if (how < 3 && Math.abs(how < 2 ? low : high) < 100000) return how < 2 ? low : high;
    return n >= low && n <= high ? 0 + n : how === 19 ? high : low < -100000 && high < 100000 ? Math.max(high - this.below(9), low) : Math.min(low + this.below(9), high);
  }

  private membersOf(t: Type): Type[] {
    const ts = this.ts;
    return t.kind === TK.Union ? t.members.flatMap(m => this.membersOf(m)) : t.kind === TK.Any ? [ts.i32, ts.i32, ts.f64, ts.undef, ts.nul, ts.bool, ts.str, t] : [t];
  }

  /** Null if that is open. */
  is(given: Val, t: Type): boolean | null {
    const v = given.itself();
    if (t.kind === TK.Union) {
      const all = t.members.map(m => this.is(v, m));
      return all.includes(true) ? true : all.includes(null) ? null : false;
    }
    if (v.kind === Kind.Open) return v.not.some(n => this.ts.isSubtype(t, n)) ? false : this.ts.isSubtype(v.type, t) ? true : null;
    if (t.kind === TK.Any) return v.kind !== Kind.Unit || v.type.kind !== TK.Empty;
    if (v.kind === Kind.Unit) return v.type.kind === t.kind;
    if (v.kind === Kind.Bool) return t.kind === TK.Bool && (!t.lit || (t === this.ts.yes) === (v.num === 1));
    if (v.kind === Kind.Number) return t.kind === TK.Int ? Number.isInteger(v.num) && !Object.is(v.num, -0) && v.num >= t.lo && v.num <= t.hi : t.kind === TK.F64 || t.kind === TK.F32;
    if (v.kind === Kind.Word) return t.kind === TK.Int ? Number(v.word) >= t.lo && Number(v.word) <= t.hi : t.isWord64();
    if (v.kind === Kind.Text) return t.kind === TK.Str && t.lit ? t.str === v.text : t.kind === TK.Str || this.answer("form " + t.id + v.text, t.kind === TK.Class && t.cls!.extendsClass(this.ts.str.cls!));
    const thing = v.thing!;
    if (t.kind !== TK.Class) return t.kind === thing.type.kind;
    return t.cls!.isStage || thing.cls?.extendsClass(t.cls!) === true ? true : thing.cls === null && !thing.isNew && thing.type.kind === TK.Any ? null : thing.canBe(t.cls!) ? null : false;
  }

  /** The same each time. */
  answer(question: string, isPossible: boolean, share: number = 0.7): boolean {
    const v = this.at(question, this.ts.bool);
    if (v.kind === Kind.Open) v.num = Number(isPossible && this.chance(share));
    v.kind = Kind.Bool;
    return v.num === 1;
  }

  /** What is open turns out as `wanted`, if it can. */
  test(given: Val, t: Type, wanted: boolean): boolean {
    const v = given.itself(), known = this.is(v, t);
    if (known !== null) return known;
    if (v.kind === Kind.Open && wanted && t.kind === TK.Int && this.narrow(v, t.lo, t.hi)) return true;
    if (v.kind === Kind.Open && wanted) this.decide(v, t);
    else if (v.kind === Kind.Open) v.not.push(t);
    else for (const m of this.membersOf(t)) if (this.is(v, m) === null) this.refine(v.thing!, m.cls!, wanted);
    return this.is(v, t) === true;
  }

  /** It stays open, as an integer from `low` to `high`. False if it is not open or cannot be one. */
  narrow(given: Val, low: number, high: number): boolean {
    const v = given.itself(), own = this.membersOf(v.type).find(m => m.kind === TK.Int || m.kind === TK.F64);
    if (v.kind !== Kind.Open || own === undefined || (own.kind === TK.F64 && v.type.kind === TK.F64 && low !== high)) return false;
    let [from, to] = own.kind === TK.Int && v.type.kind !== TK.Any ? [Math.max(low, own.lo), Math.min(high, own.hi)] : [Math.max(low, -(2 ** 53)), Math.min(high, 2 ** 53)];
    for (let turns = 0; turns < 3; turns++) {
      for (const n of v.not.flatMap(each => this.membersOf(each)).filter(each => each.isNumber())) {
        if (n.kind !== TK.Int || (n.lo <= from && from <= n.hi)) from = n.kind === TK.Int ? n.hi + 1 : Infinity;
        if (n.lo <= to && to <= n.hi) to = n.lo - 1;
      }
    }
    if (from > to || v.not.some(n => n.has(TK.Any) || this.ts.isSubtype(this.ts.range(from, from), n))) return false;
    v.type = this.ts.range(from, to);
    return true;
  }

  private refine(thing: Thing, c: ClassInfo, wanted: boolean): void {
    if (wanted && !thing.not.some(n => c.extendsClass(n))) thing.cls = c;
    else thing.not.push(c);
  }

  /** As one of `within`. */
  decide(given: Val, within: Type = given.type): Val {
    const v = given.itself();
    if (v.kind !== Kind.Open) return v;
    const meets = (m: Type, n: Type): boolean => (m.kind === TK.Any ? n.kind !== TK.Empty : m.kind === TK.Int && n.kind === TK.Int ? m.lo <= n.hi && n.lo <= m.hi : this.ts.isSubtype(m, n) || this.ts.isSubtype(n, m));
    const own = v.type.kind === TK.Union ? v.type.members.slice() : [v.type];
    const all = this.membersOf(within).filter(m => own.some(o => meets(o, m)) && !v.not.some(n => this.ts.isSubtype(m, n)));
    for (let tries = 0; all.length > 0 && tries < 12; tries++) {
      const m = all[this.below(all.length) as int], o = own.find(each => meets(each, m))!;
      this.become(v, o.kind !== TK.Any && (m.kind === TK.Any || (m.kind !== TK.Int && this.ts.isSubtype(o, m))) ? o : m, o);
      if (v.not.every(n => !this.test(v, n, false))) return v.itself();
      v.kind = Kind.Open;
      v.same = null;
    }
    throw new Undecided("nothing fits " + within.toString());
  }

  private become(v: Val, t: Type, own: Type): void {
    if (t.isUnit()) {
      v.kind = Kind.Unit;
      v.type = t;
    } else if (t.kind === TK.Bool || t.kind === TK.Int || t.kind === TK.F64 || t.kind === TK.F32) {
      const [low, high] = own.kind === TK.Int && t.kind === TK.Int ? [Math.max(t.lo, own.lo), Math.min(t.hi, own.hi)] : [t.lo, t.hi];
      const float = this.chance(0.5) ? this.between(-99, 99) : this.chance(0.6) ? this.below(4000) / 16 : FRACTIONS[this.below(FRACTIONS.length) as int];
      v.kind = t.kind === TK.Bool ? Kind.Bool : Kind.Number;
      v.num = t.kind === TK.Bool ? (t.lit ? Number(t === this.ts.yes) : this.below(2)) : t.kind === TK.Int ? this.between(low, high) : t.kind === TK.F32 ? Math.fround(float) : float;
    } else if (t.isWord64()) {
      v.kind = Kind.Word;
      v.word = bitsOf(this.below(4000) / 16);
    } else if (t.kind === TK.Str || (t.kind === TK.Class && t.cls!.extendsClass(this.ts.str.cls!))) {
      v.kind = Kind.Text;
      v.text = t.lit ? t.str : "text" + (t.kind === TK.Class ? v.name : this.below(4));
      if (t.kind === TK.Class) for (let c = t.cls; c !== null; c = c.base) this.answer("form " + c.type!.id + v.text, true, 1);
    } else if (t.kind === TK.Simd) {
      v.kind = Kind.Text;
      v.text = v.name.length < 40 ? v.name : "lanes" + this.cells.size + "." + this.below(1e6);
    } else if (t.kind === TK.Never) {
      throw new Undecided("a " + t.toString());
    } else {
      const other = t.kind === TK.Class && this.chance((1 - this.usually) * 3) ? this.things.filter(each => each.canBe(t.cls!)) : [];
      const thing = other.length > 0 ? other[this.below(other.length) as int] : new Thing(v.name, t.kind === TK.Ref ? t.elem! : t, t.cls, false);
      if (other.length === 0) this.things.push(thing);
      else if (!thing.cls!.extendsClass(t.cls!)) thing.cls = t.cls;
      v.kind = t.kind === TK.Slice || t.kind === TK.Ref ? Kind.View : Kind.Thing;
      v.thing = thing;
      v.num = 0;
    }
  }

  /** A number from `low` to `high`, if it is open and can be one. */
  numberWithin(given: Val, low: number, high: number): number {
    const v = given.itself(), t = v.type;
    if (v.kind === Kind.Open && t.kind === TK.Int && Math.max(low, t.lo) <= Math.min(high, t.hi)) {
      const range = this.ts.range(Math.ceil(Math.max(low, t.lo)), Math.floor(Math.min(high, t.hi)));
      if (this.is(v, range) !== false) this.tryToDecide(v, range);
    }
    const decided = this.decide(v);
    if (decided.kind !== Kind.Number && decided.kind !== Kind.Bool) throw new Undecided("not a number");
    return decided.num;
  }

  private tryToDecide(v: Val, t: Type): void {
    try {
      this.decide(v, t);
    } catch (e) {
      if (!(e instanceof Undecided)) throw e;
    }
  }

  /** As words are compared. */
  areSame(x: Val, y: Val, wanted: boolean): boolean {
    const [a, b] = x.itself().kind === Kind.Open ? [x.itself(), this.decide(y)] : [y.itself(), x.itself()];
    if (a === b) return true;
    if (a.kind === Kind.Open && wanted && b.thing?.isNew !== true && a.not.every(n => !this.test(b, n, false)) && this.test(b, a.type, true)) a.same = b;
    return this.decide(a).describe() === b.describe() && a.itself().thing === b.thing;
  }
}
