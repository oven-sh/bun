"use dough";
import { getenv } from "dough";
import { Guess, Guesses, keyOf } from "./surmise.ts";
import { howOften } from "./weigh.ts";
import { B, Block, Fn, Ins, Op, PK, Place, VK, Var, successors, PARSED, STAMPS, siteOf } from "./ir.ts";
import { Program } from "./program.ts";
import { Reach } from "./reach.ts";
import { eachOperand } from "./template.ts";
import { Field, TK, Type } from "./types.ts";

const enum Kind {
  Whole,
  Unknown,
  Fraction,
}

const PLAIN = 2 ** 48;
/** As far as small steps get in the time that a program runs. */
const COUNT = 2 ** 50;
const SAFE = 2 ** 53 - 1;
const LARGE = 2 ** 100;
/** The same for steps up to `LARGE`. */
const SUM = 2 ** 200;
const STEP = 256;
/** What ends as an index does not get far, however large its steps could be. */
const STRIDE = 2 ** 33;
const ABOVE = [COUNT, 2 ** 51, 2 ** 52, SAFE, 2 ** 64, LARGE, SUM, 2 ** 201, 2 ** 400, Infinity];
const ROUNDING = ["floor", "ceil", "trunc", "round"];
const CUT = ["cut", "counted"], TAKEN = ["taken", "tried", "hoped", ...CUT];
const DOUBT = ["isNaN", "isInteger", "isSafeInteger", "isFinite"], LOOK_FOR = ["$truthy", "includes", "has", "indexOf"];
const FROM_TEXT = ["$toNumber", "Number.static $call", "Number$more.static $call"];
const MAY_BE_WHOLE = ["Number$more.static $call", "$toNumber", "Number.static $call", "Math.static sign", "$leastOf", "$mostOf", "Math.static min", "Math.static max"];

/** An upper bound that has been computed with doubles. */
function above(x: number): number {
  if (x <= PLAIN) return x !== x ? Infinity : Math.max(x, -PLAIN);
  if (x <= COUNT) return COUNT;
  if (x <= 2 ** 51) return 2 ** 51;
  return x <= SAFE ? x : x > LARGE && x <= 2 ** 201 ? 2 ** 201 : x * (1 + 2 ** -50);
}

function mostSum(x: number, y: number, step: number): number {
  if (x + y <= PLAIN) return above(x + y);
  const most = Math.max(x, y), least = Math.min(x, y);
  if (least <= 0 && least > -Infinity) return above(most) === 2 ** 201 ? most : above(most);
  if (most <= COUNT && least <= step) return COUNT;
  return x + y > LARGE && most <= SUM && least <= LARGE ? SUM : above(x + y);
}

function widened(x: number, less: number): number {
  if (x <= 0) return x <= -1 ? -1 : 0;
  if (x > PLAIN) return ABOVE.find(each => each >= x)!;
  let p = 2;
  while (p - less < x) p *= 2;
  return Math.min(p - less, PLAIN);
}

/** It may be NaN only if it is not bounded on either side. */
class Span {
  isNotZero = false;
  /** What it is a multiple of. 0: it is zero. */
  step: number = 1;
  /** It comes of what is taken for a number at a look, and is NaN if it stays a double and is none. */
  isClaimed = false;
  /** It rests on a check that the last round may let pass. */
  isHoped = false;
  /** So does `lo`. */
  isLoHoped = false;
  constructor(
    public lo: number,
    public hi: number,
    public kind: Kind,
    /** It may be -0. */
    public isSigned: boolean,
  ) {}

  isEmpty(): boolean {
    return this.lo > this.hi;
  }

  isWild(): boolean {
    return this.lo === -Infinity && this.hi === Infinity;
  }

  isInt(): boolean {
    return this.kind === Kind.Whole && this.lo >= -SAFE && this.hi <= SAFE;
  }

  hasZero(): boolean {
    return this.lo <= 0 && this.hi >= 0 && !this.isNotZero;
  }

  size(): number {
    return Math.max(-this.lo, this.hi);
  }
}

function common(a: number, b: number): number {
  return b === 0 ? a : common(b, a % b);
}

function wild(kind: Kind): Span {
  return new Span(-Infinity, Infinity, kind, true);
}

function among(all: number[], kind: Kind, isSigned: boolean): Span {
  return all.some(x => x !== x) ? wild(kind) : new Span(0 - above(-Math.min(...all)), above(Math.max(...all)), kind, isSigned);
}

class Values extends Span {
  readonly users: Rule[] = [];
  readonly makers: Rule[] = [];
  grown = 0;
  isWanted = false;
  /** As a position, for its bits, or to be compared with such a one */
  isNeeded = false;
  isComputedAsDouble = false;
  /** The sign of zero may show. */
  isShown = false;
  /** An index is computed from it. */
  isAimed = false;
  /** And not by way of a list whose places differ */
  isAimedAlone = false;
  /** And not by way of what makes a large number small */
  isAimedClosely = false;
  /** It is also passed on to what is computed with fractions and leads to no index. */
  strays = false;
  /** Not all that comes out of the same list need be used in the same way. */
  isVaried = false;
  isItem = false;
  /** What is not known about it has been computed here. */
  isMadeHere = false;
  /** The program finds out whether it is of any use. */
  isDoubted = false;
  constructor(readonly guess: Guess | null) {
    super(Infinity, -Infinity, Kind.Whole, false);
    this.step = 0;
  }
}

/** What a test has found out about a variable or a place. `holds`: the way on which the test is true. */
class Limit {
  constructor(
    readonly v: Var | null,
    readonly place: Place | null,
    readonly name: string,
    readonly how: B,
    readonly other: Values,
    readonly holds: boolean,
  ) {}
  isHoped = false;
  /** It counts only if there is no fraction. */
  isCut = false;
  /** It counts only if this is not negative. */
  given: Values | null = null;
  /** It is about the square. */
  isOfSquare = false;
  /** Small steps have been made since. */
  isLoose = false;
  /** `v` is no less than what this has now. */
  than: Var | null = null;
}

/** The program ends unless `v` is an integer in that range. */
class Check {
  constructor(
    readonly v: Var,
    readonly range: Values,
    /** Otherwise only if all of it is done on integers. */
    readonly isSure: boolean,
    readonly isHoped: boolean,
    readonly isCut: boolean = false,
  ) {}
}

class Use {
  constructor(
    readonly of: Values,
    readonly limits: Gc<Limit[]>,
  ) {}
}

class Rule {
  isQueued = false;
  /** Of an operation on doubles: it can be done on integers. */
  isExact = true;
  /** Of a difference: it is not negative. */
  isOrdered = false;
  /** Of a product: one of the two is even, if they are integers. */
  isOfNeighbours = false;
  /** Of a division: nothing remains. */
  divides = true;
  /** The result goes straight to a check, with these added to it. */
  doom: Values | null = null;
  added: Use[] = [];
  isDoomSure = false;
  /** That has made a difference. */
  isCut = false;
  /** An argument, or the length of what is made */
  isHandedOn = false;
  constructor(
    readonly fn: Fn,
    readonly ins: Ins,
    readonly dst: Values | null,
    readonly a: Use,
    readonly b: Use | null,
  ) {}
}

function trimmed(all: Limit[]): Limit[] {
  return all.length > 40 ? [...all.slice(0, 16), ...all.slice(-24)] : all.slice();
}

function numberIn(t: Type): Type | null {
  return t.member(TK.F64) ?? t.member(TK.Int) ?? t.member(TK.F32);
}

function opposite(how: B): B {
  return how === B.Lt ? B.Ge : how === B.Le ? B.Gt : how === B.Gt ? B.Le : how === B.Ge ? B.Lt : how === B.Eq ? B.Ne : B.Eq;
}

function mirrored(how: B): B {
  return how === B.Lt ? B.Gt : how === B.Le ? B.Ge : how === B.Gt ? B.Lt : how === B.Ge ? B.Le : how;
}

/** Finds the places that are declared `number` and only ever hold integers. */
export class Wholes {
  private readonly ofGuesses = new Map<Guess, Values>();
  private readonly ofOthers = new Map<Var | Fn, Values>();
  private readonly rules: Rule[] = [];
  private readonly work: Rule[] = [];
  private readonly guesses: Guesses;
  private readonly none: Gc<Limit[]> = [];
  private readonly runsOwn = new Set<Fn>();
  private readonly escaped = new Set<Type>();
  private isCast = false;
  /** Of all typed arrays of a kind */
  private readonly lengths = new Map<string, Values>();
  private readonly scanned = new Set<Fn>();
  /** All that calls them is seen. */
  private readonly followed = new Set<Var>();

  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
  ) {
    this.guesses = p.types.guesses!;
  }

  private ofGuess(g: Guess): Values {
    const root = g.root();
    let v = this.ofGuesses.get(root);
    if (v === undefined) this.ofGuesses.set(root, (v = new Values(root)));
    return v;
  }

  private ofOther(key: Var | Fn): Values {
    let v = this.ofOthers.get(key);
    if (v === undefined) this.ofOthers.set(key, (v = new Values(null)));
    return v;
  }

  /** The library declares positions and counts as `int`. */
  private spanOf(t: Type, otherwise: Kind = Kind.Unknown): Span {
    if (t.isWord64()) return new Span(t.kind === TK.U64 ? 0 : -(2 ** 64), 2 ** 64, Kind.Whole, false);
    if (t.has(TK.Any)) return wild(Kind.Unknown);
    const n = numberIn(t);
    if (n === null) return new Span(Infinity, -Infinity, Kind.Whole, false);
    if (n.kind !== TK.Int) return wild(n.lit ? Kind.Whole : otherwise);
    return n === this.p.types.int ? new Span(-COUNT, COUNT, Kind.Whole, false) : among([n.lo, n.hi], Kind.Whole, false);
  }

  private of(v: Var): Values {
    const isNew = !this.ofOthers.has(v), n = numberIn(v.type);
    if (v.kind !== VK.Const && n !== null && n.guess !== null) return this.ofGuess(n.guess);
    const values = this.ofOther(v);
    if (!isNew) return values;
    if (v.kind === VK.Const && v.type.isNumber()) {
      const x = v.type.isSingleton() ? v.type.lo : v.num;
      const s = Number.isFinite(x) ? among([x], Number.isInteger(x) ? Kind.Whole : Kind.Fraction, Object.is(x, -0)) : x !== x ? wild(Kind.Fraction) : new Span(x > 0 ? PLAIN : x, x > 0 ? x : 0 - PLAIN, Kind.Whole, false);
      if (Number.isInteger(x) && Math.abs(x) <= 2 ** 30) s.step = Math.abs(x);
      this.add(values, s);
      if (!Number.isInteger(x) && Number.isFinite(x)) this.broken.add(values);
      if (Math.abs(x) === Infinity) this.infinite.push(n!.guess === null ? values : this.ofGuess(n!.guess));
      if (n!.guess !== null) this.add(this.ofGuess(n!.guess), values);
    } else if (n === null || (v.kind >= VK.Param && !this.followed.has(v))) {
      this.add(values, this.spanOf(v.type));
      if (values.kind === Kind.Fraction) this.broken.add(values);
    }
    return values;
  }

  private add(to: Values, s: Span): void {
    const step = common(to.step, s.step);
    if (s.isEmpty() || (s.lo >= to.lo && s.hi <= to.hi && s.kind <= to.kind && (to.isSigned || !s.isSigned) && step === to.step && (to.isClaimed || !s.isClaimed) && (to.isHoped || !s.isHoped) && (to.isLoHoped || !s.isLoHoped))) return;
    const isSlow = (s.lo < to.lo || s.hi > to.hi) && ++to.grown > 3;
    to.step = step;
    to.isClaimed ||= s.isClaimed;
    to.isHoped ||= s.isHoped;
    to.isLoHoped ||= s.isLoHoped;
    if (s.lo < to.lo) to.lo = !isSlow ? s.lo : s.lo > 0 ? (s.lo >= 1 ? 1 : 0) : 0 - widened(-s.lo, 0);
    if (s.hi > to.hi) to.hi = !isSlow ? s.hi : widened(s.hi, 1);
    if (s.kind > to.kind) to.kind = s.kind;
    to.isSigned ||= s.isSigned;
    for (const r of to.users) this.queue(r);
  }

  private queue(r: Rule): void {
    if (!r.isQueued) this.work.push(r);
    r.isQueued = true;
  }

  private read(u: Use): Span {
    if (u.limits.length === 0) return u.of;
    const s = new Span(u.of.lo, u.of.hi, u.of.kind, u.of.isSigned);
    s.step = u.of.step;
    s.isClaimed = u.of.isClaimed;
    s.isHoped = u.of.isHoped;
    s.isLoHoped = u.of.isLoHoped;
    for (const l of u.limits) {
      const o = l.other;
      if (o.isEmpty()) return o;
      if (l.isCut && u.of.kind === Kind.Fraction) continue;
      if ((!l.holds && l.how !== B.Ne && (u.of.isWild() || o.isWild())) || (l.given?.lo ?? 0) < 0) continue;
      s.isHoped ||= l.given?.isLoHoped === true || (l.given !== null && l.isHoped && s.hi > o.hi);
      s.isLoHoped ||= l.given?.isLoHoped === true && l.how !== B.Lt && l.how !== B.Le;
      if (l.isOfSquare) s.hi = Math.min(s.hi, Math.ceil(Math.sqrt(Math.max(o.hi, 0))) + 1), (s.isHoped ||= o.isHoped);
      if (l.isLoose && o.hi <= PLAIN && s.hi > COUNT) (s.hi = COUNT), (s.isHoped ||= o.isHoped);
      if (l.isOfSquare || l.isLoose) continue;
      const apart = s.kind === Kind.Whole && o.kind === Kind.Whole && o.size() <= PLAIN ? 1 : 0;
      s.isLoHoped ||= s.lo <= o.lo && l.how !== B.Lt && l.how !== B.Le && (l.how === B.Ne ? o.isHoped : o.isLoHoped || (l.isHoped && s.lo < o.lo));
      s.isHoped ||= o.isHoped || (l.isHoped && (s.lo < o.lo || (l.how === B.Inside && (s.hi > o.hi || s.kind !== Kind.Whole))));
      if (l.how === B.Inside) s.kind = Kind.Whole;
      if (l.how === B.Lt || l.how === B.Le || l.how === B.Eq || l.how === B.Inside) s.hi = Math.min(s.hi, l.how === B.Lt ? o.hi - apart : o.hi);
      if (l.how === B.Gt || l.how === B.Ge || l.how === B.Eq || l.how === B.Inside) s.lo = Math.max(s.lo, l.how === B.Gt ? o.lo + apart : o.lo);
      if (l.how === B.Ne && o.lo === o.hi) s.isNotZero ||= o.lo === 0;
      if (l.how === B.Ne && o.lo === o.hi && s.lo === o.lo) s.lo += apart;
      if (l.how === B.Ne && o.lo === o.hi && s.hi === o.hi) s.hi -= apart;
    }
    s.isSigned &&= s.hasZero();
    return s;
  }

  // ── what leads where ──

  private pinInside(t: Type, isInside: boolean, seen: Set<Type>): boolean {
    if (t.guess !== null) {
      t.guess.root().isPinned ||= isInside;
      return isInside;
    }
    if (t.kind < TK.Class || seen.has(t)) return false;
    seen.add(t);
    let found = false;
    const visit = (part: Type | null, inside: boolean): void => void (found = (part !== null && this.pinInside(part, inside, seen)) || found);
    for (const m of t.members) visit(m, isInside);
    visit(t.elem, true);
    visit(t.ret, true);
    for (const part of t.params) visit(part, true);
    for (const part of t.cls?.targs.slice() ?? []) visit(part, true);
    const isSeenInto = this.p.guest !== null;
    if (t.cls !== null && (t.cls.isValue || t.cls.transparent || isSeenInto)) for (const f of t.cls.fields) visit(f.type, true);
    if (t.cls !== null && isSeenInto) for (const c of [...t.cls.subs, ...t.cls.implementers]) visit(c.type, true);
    return found;
  }

  /** What is told by its type at run time has to keep the type that is asked for. */
  private crosses(ins: Ins): void {
    const from = ins.a!.type, to = ins.op === Op.Is ? ins.ty! : ins.dst!.type;
    const ts = this.p.types, stays = (t: Type): boolean => t.kind !== TK.Class || ts.sameShape(t, to.kind === TK.Union ? ts.memberFor(t, to)! : to);
    const isUp = (to.has(TK.Class) || to.has(TK.Iface)) && ts.isSubtype(from, to);
    if (isUp && !to.has(TK.Any) && !to.has(TK.Iface) && this.p.guest === null && (from.kind === TK.Union ? from.members.every(stays) : stays(from))) return;
    if (to.has(TK.Any) || isUp) this.escaped.add(from);
    else if (from.has(TK.Any) || (to.has(TK.Class) && !this.p.types.isSubtype(from, to) && !from.members.includes(to))) this.isCast = this.pinInside(to, false, new Set<Type>()) || this.isCast;
  }

  private findRunsOwn(): void {
    const work = this.reach.fns.filter(fn => !fn.module.isLib);
    for (let fn = work.pop(); fn !== undefined; fn = work.pop()) {
      if (this.runsOwn.has(fn)) continue;
      this.runsOwn.add(fn);
      for (const c of this.reach.callers.get(fn)?.slice() ?? []) work.push(c);
    }
  }

  private isGuessed(t: Type | undefined): boolean {
    return t !== undefined && (numberIn(t)?.guess ?? null) !== null;
  }

  private matters(fn: Fn): boolean {
    return !fn.module.isLib || fn.blocks.some(b => b.ins.some(ins => this.isGuessed(ins.dst?.type) || this.isGuessed(ins.a?.type) || ins.args.some(v => this.isGuessed(v.type))));
  }

  private kindOf(t: Type): string {
    return (t.member(TK.Typed) ?? t.member(TK.Slice))?.name ?? "";
  }

  private choose(): void {
    const called = new Set<Fn>(), hidden = new Set<Fn>(), makers: Fn[] = [], unknown = new Set<string>();
    for (const fn of this.reach.fns) {
      if (fn.blocks.length > 0 && this.matters(fn)) this.scanned.add(fn);
      for (const b of fn.blocks) {
        for (const ins of b.ins) {
          if ((ins.op === Op.Addr || ins.op === Op.Borrow) && !ins.place!.deref) this.reached.add(ins.place!.base);
          if (ins.op === Op.Call) called.add(ins.fn!);
          else if (ins.fn !== null) hidden.add(ins.fn!);
          if (ins.op === Op.CallSlot || ins.op === Op.CallValue) for (const t of this.reach.targets(ins)) hidden.add(t);
          if (ins.op === Op.Len && !fn.module.isLib && this.kindOf(ins.place!.type) !== "") this.lengths.set(this.kindOf(ins.place!.type), new Values(null));
          const kind = ins.dst === null || (ins.op !== Op.Prim && ins.op !== Op.Conv) ? "" : this.kindOf(ins.dst.type);
          if (ins.name === "typedNew" || ins.name === "typedStale") makers.push(fn);
          else if (kind !== "" && kind !== this.kindOf((ins.a ?? ins.args.at(0))?.type ?? this.p.types.any)) unknown.add(kind);
        }
      }
    }
    for (const kind of unknown) this.lengths.delete(kind);
    for (const fn of makers) if (fn.blocks.some(b => b.ins.some(ins => ins.op === Op.Prim && ins.dst !== null && this.lengths.has(this.kindOf(ins.dst.type))))) this.scanned.add(fn);
    for (const fn of this.scanned) {
      if (called.has(fn) && !hidden.has(fn) && !fn.isEntry && this.reach.callers.get(fn)!.every(c => this.scanned.has(c))) for (const v of fn.params) this.followed.add(v);
    }
  }

  private nameOf(place: Place): string {
    if (place.projs.some(s => s.kind !== PK.Field)) return "";
    return place.base.spelled() + (place.deref ? "*" : "") + place.projs.map(s => s.field!.name).join(".");
  }

  private ends(ins: Ins, l: Limit): boolean {
    const place = l.place;
    const way = place === null ? (this.ways.get(ins) ?? 0) : 0;
    if (l.isLoose && way !== 0 && Math.abs(way) <= STEP) return false;
    if (place === null) return ins.dst === l.v ? !(way > 0 ? l.how === B.Gt || l.how === B.Ge : way < 0 && (l.how === B.Lt || l.how === B.Le)) : ins.dst !== null && ins.dst === l.than && way >= 0;
    if (place.isVar() && place.base.writes <= 1 && !l.name.endsWith("#")) return ins.op === Op.Store && ins.place!.base === place.base;
    if (ins.dst === place.base || ins.op === Op.Suspend || ins.op === Op.CallSlot || ins.op === Op.CallValue) return true;
    if (ins.op === Op.Call || ins.op === Op.Prim) return (ins.fn !== null && this.runsOwn.has(ins.fn!)) || ins.args.some(v => v.type.kind === TK.Ref && (l.name.endsWith("#") || v.type.elem!.kind !== TK.Array));
    if (ins.op !== Op.Store && ins.op !== Op.MoveIn && ins.op !== Op.MoveOut) return false;
    const changed: Field | null = ins.place!.projs.at(-1)?.field ?? null;
    if (ins.place!.type.has(TK.Struct) || ins.place!.type.has(TK.Box)) return true;
    return changed !== null ? place.projs.some(s => s.field === changed) : ins.place!.projs.length === 0;
  }

  /** `v` and what it is a copy of before the instruction `end` of `b`. */
  private limit(b: Block, end: int, v: Var, how: B, bound: Values, holds: boolean, addressed: Set<Var>, into: Limit[]): void {
    let now = v;
    for (let at = end; now.kind !== VK.Const && numberIn(now.type) !== null; ) {
      if (!addressed.has(now)) into.push(new Limit(now, null, "", how, bound, holds));
      const made = b.ins.findLastIndex((ins, i) => i < at && ins.dst === now);
      const ins = made < 0 ? null : b.ins[made];
      if (ins === null || ins.wraps || now.kind !== VK.Temp) return;
      if (ins.op === Op.Bin) return this.limitParts(b, made, end, how, bound, holds, addressed, into);
      const isLoad = ins.op === Op.Load && this.nameOf(ins.place!) !== "";
      if (!isLoad && ins.op !== Op.Mov && (ins.op !== Op.Conv || ins.dst!.type.kind === TK.F32)) return;
      const source = isLoad ? new Limit(null, ins.place, this.nameOf(ins.place!), how, bound, holds) : new Limit(ins.a, null, "", how, bound, holds);
      if (b.ins.some((later, i) => i > made && i < end && this.ends(later, source))) return;
      if (isLoad) return void into.push(source);
      now = ins.a!;
      at = made;
    }
  }

  /** Up or down, for what adds a constant to a variable */
  private readonly ways = new Map<Ins, number>();
  private readonly subtracted = new Set<string>();
  private readonly leaping = new Set<Var>();

  private copiesOf(b: Block, end: int, v: Var, addressed: Set<Var>): Var[] {
    const all: Limit[] = [];
    this.limit(b, end, v, B.Eq, this.of(v), true, addressed, all);
    return all.filter(l => l.v !== null && l.given === null && !l.isOfSquare).map(l => l.v!);
  }

  private lookAtSteps(b: Block, at: int, addressed: Set<Var>): void {
    const ins = b.ins[at], v = ins.dst;
    if (v === null || !v.type.isNumber() || ins.wraps || v.type.kind === TK.F32 || (ins.op !== Op.Mov && ins.op !== Op.Conv && ins.op !== Op.Bin)) return;
    if (ins.op === Op.Bin && ins.sub === B.Sub) for (const x of this.copiesOf(b, at, ins.a!, addressed)) for (const y of this.copiesOf(b, at, ins.b!, addressed)) this.subtracted.add(x.spelled() + y.spelled());
    const sum: Var | null = ins.op === Op.Bin ? v : (this.copiesOf(b, at, ins.a!, addressed).at(-1) ?? null);
    const made = ins.op === Op.Bin ? at : sum?.kind === VK.Temp ? b.ins.findLastIndex((each, i) => i < at && each.dst === sum) : -1, step = made < 0 ? null : b.ins[made];
    if (step === null || step.op !== Op.Bin || step.wraps || (step.sub !== B.Add && step.sub !== B.Sub) || !step.b!.type.isNumber()) return;
    if (step.b!.kind !== VK.Const) return void (this.copiesOf(b, made, step.a!, addressed).includes(v) && this.leaping.add(v));
    if (this.copiesOf(b, made, step.a!, addressed).includes(v) && !b.ins.some((each, i) => i >= made && i < at && each.dst === v)) this.ways.set(ins, step.sub === B.Add ? step.b!.num : 0 - step.b!.num);
  }

  /** `n * (n + 1)` and the like */
  private areNeighbours(b: Block, at: int, addressed: Set<Var>): boolean {
    let apart = 0;
    const [x, y] = [b.ins[at].a!, b.ins[at].b!].map(v => {
      const all = this.copiesOf(b, at, v, addressed), made = b.ins.findLastIndex((each, i) => i < at && each.dst === all.at(-1)), sum = made < 0 ? null : b.ins[made];
      if (sum === null || sum.op !== Op.Bin || sum.wraps || sum.sub > B.Sub || sum.dst!.kind !== VK.Temp || sum.b!.kind !== VK.Const) return all;
      apart += sum.b!.num;
      return this.copiesOf(b, made, sum.a!, addressed).filter(each => !b.ins.some((later, i) => i >= made && i < at && later.dst === each));
    });
    return Math.abs(apart % 2) === 1 && x.some(v => y.includes(v));
  }

  private order(more: Var[], less: Var[], into: Limit[]): void {
    for (const x of more) {
      for (const y of less.filter(each => each !== x && this.subtracted.has(x.spelled() + each.spelled()))) {
        into.push(new Limit(x, null, "", B.Ge, this.of(y), false));
        into[into.length - 1].than = y;
      }
    }
  }

  /** What follows for the operands of the instruction `made` */
  private limitParts(b: Block, made: int, end: int, how: B, bound: Values, holds: boolean, addressed: Set<Var>, into: Limit[]): void {
    const ins = b.ins[made], x = ins.a!, y = ins.b!, isBelow = how !== B.Gt && how !== B.Ge && how !== B.Ne, isAbove = how !== B.Lt && how !== B.Le && how !== B.Ne;
    const add = (v: Var, as: B, other: Values, given: Values | null): void => {
      const all: Limit[] = [];
      this.limit(b, made, v, as, other, holds, addressed, all);
      for (const l of all) {
        if (l.given !== null || l.isOfSquare || b.ins.some((later, i) => i >= made && i < end && this.ends(later, l))) continue;
        l.given = given;
        l.isOfSquare = given === null;
        into.push(l);
      }
    };
    if (!x.type.isNumber() || !y.type.isNumber() || ins.dst!.type.kind === TK.F32) return;
    if (ins.sub === B.Add && isBelow) add(x, how === B.Lt ? how : B.Le, bound, this.of(y)), add(y, how === B.Lt ? how : B.Le, bound, this.of(x));
    if (ins.sub === B.Sub && isAbove) add(x, how === B.Gt ? how : B.Ge, bound, this.of(y)), add(y, B.Le, this.of(x), bound);
    if (ins.sub === B.Mul && isBelow && x === y) add(x, B.Le, bound, null);
  }

  private found(b: Block, c: Var, holds: boolean, addressed: Set<Var>): Limit[] {
    const ins = b.ins.findLast(each => each.dst === c), all: Limit[] = [];
    if (ins === undefined || c.kind !== VK.Temp) return all;
    if (ins.op === Op.Un && ins.sub === B.Not) return this.found(b, ins.a!, !holds, addressed);
    if (ins.op === Op.Bin && ins.sub >= B.Lt && ins.sub <= B.Ne && ins.a!.type.isNumber() && ins.b!.type.isNumber()) {
      const how = holds ? ins.sub : opposite(ins.sub), isSure = holds === (ins.sub !== B.Ne);
      this.limit(b, b.ins.length, ins.a!, how, this.of(ins.b!), isSure, addressed, all);
      this.limit(b, b.ins.length, ins.b!, mirrored(how), this.of(ins.a!), isSure, addressed, all);
      const at = b.ins.indexOf(ins), now = (v: Var): Var[] => this.copiesOf(b, at, v, addressed).filter(each => !b.ins.some((later, i) => i >= at && later.dst === each));
      for (const l of all.filter(each => each.v !== null && this.leaping.has(each.v) && (each.how === B.Lt || each.how === B.Le) && !each.isOfSquare)) {
        all.push(new Limit(l.v, null, "", l.how, l.other, l.holds));
        all[all.length - 1].given = l.given;
        all[all.length - 1].isLoose = true;
      }
      if (how === B.Gt || how === B.Ge) this.order(now(ins.a!), now(ins.b!), all);
      if (how === B.Lt || how === B.Le) this.order(now(ins.b!), now(ins.a!), all);
    } else if (ins.op === Op.Is && ins.ty!.kind === TK.Int && ins.ty!.isSingleton()) {
      this.limit(b, b.ins.length, ins.a!, holds ? B.Eq : B.Ne, this.between(ins.ty!.lo, ins.ty!.lo), holds, addressed, all);
    } else if (ins.op === Op.Call && ins.fn!.module.isLib && holds && ["Number.static isInteger", "Number.static isSafeInteger"].includes(ins.fn!.name)) {
      const most = ins.fn!.name.includes("Safe") ? SAFE : Number.MAX_VALUE;
      this.limit(b, b.ins.length, ins.args[0], B.Inside, this.between(0 - most, most), true, addressed, all);
    } else if (ins.op === Op.Call && ins.fn!.name === "$truthy" && holds) {
      this.limit(b, b.ins.length, ins.args[0], B.Ne, this.between(0, 0), true, addressed, all);
    }
    return all;
  }

  private between(lo: number, hi: number): Values {
    const v = new Values(null);
    v.lo = lo;
    v.hi = hi;
    return v;
  }

  private checksOf(ins: Ins): Check[] {
    const all: Check[] = [], to = ins.op === Op.Conv && ins.checked ? ins.dst!.type : null;
    if (to?.kind === TK.Int && to!.guess === null && ins.a!.type.isNumber()) all.push(new Check(ins.a!, this.between(0 - above(-to!.lo), above(to!.hi)), ins.name !== "tried", ins.name === "hoped", CUT.includes(ins.name)));
    if (ins.op === Op.Call && ins.fn!.name === "$fillNew" && ins.fn!.module.isLib) all.push(new Check(ins.args[1], this.between(0, 2 ** 31 - 1), true, false));
    for (const c of ins.op === Op.Call ? this.atOnce(ins.fn!).slice() : []) all.push(new Check(ins.args[ins.fn!.params.indexOf(c.v) - ins.fn!.params.length + ins.args.length], c.range, c.isSure, c.isHoped, c.isCut));
    for (const s of ins.place?.projs.slice() ?? []) if (s.index !== null && s.checked) all.push(new Check(s.index!, this.between(0, s.from.kind === TK.Array ? 2 ** 31 - 2 : 2 ** 47 - 1), !s.isTried, s.isHoped));
    return all;
  }

  private readonly first = new Map<Fn, Gc<Check[]>>();

  /** The parameters that `fn` checks before all else */
  private atOnce(fn: Fn): View<Check[]> {
    if (this.first.has(fn) || fn.module.isLib || fn.resumable || fn.blocks.length === 0) return this.first.get(fn) ?? this.noChecks;
    const found: Gc<Check[]> = [], b = fn.blocks[0];
    this.first.set(fn, this.noChecks);
    for (const [at, ins] of b.ins.entries()) for (const c of this.checksOf(ins)) for (const v of this.doom(b, at, c, new Map<Ins, Rule>())) if (fn.params.includes(v)) found.push(new Check(v, c.range, c.isSure, c.isHoped, c.isCut));
    this.first.set(fn, found);
    return found;
  }

  private readonly noChecks: Gc<Check[]> = [];

  /** The list whose element or length `place` is, as far as `steps` go */
  private listOf(b: Block, place: Place, steps: int): Place {
    const borrowed = steps === 0 && place.base.kind === VK.Temp ? b.ins.find(ins => ins.dst === place.base && ins.op === Op.Borrow) : undefined;
    return borrowed?.place ?? new Place(place.base, place.deref, place.projs.slice(0, steps), place.type);
  }

  /** What holds once the instruction `at` of `b` is over. */
  private gains(b: Block, at: int, addressed: Set<Var>): Limit[] {
    const ins = b.ins[at], all: Limit[] = [], first = ins.place?.projs.findIndex(s => s.index !== null) ?? -1;
    for (const c of this.checksOf(ins)) {
      const before = all.length;
      if (c.isSure) this.limit(b, at, c.v, B.Inside, c.range, true, addressed, all);
      for (const l of all.slice(before)) (l.isHoped = c.isHoped), (l.isCut = c.isCut);
    }
    const list = first >= 0 && ins.place!.projs[first].checked && !ins.place!.projs[first].isTried ? this.listOf(b, ins.place!, first) : null;
    if (list !== null && this.nameOf(list) !== "" && !addressed.has(list.base)) all.push(new Limit(null, list, this.nameOf(list) + "#", B.Ge, this.between(1, 1), true)), (all[all.length - 1].isHoped = ins.place!.projs[first].isHoped);
    const left = all.filter(l => !this.ends(ins, l));
    if (ins.op !== Op.Mov || addressed.has(ins.dst!) || !ins.dst!.type.isNumber()) return left;
    const same = this.copiesOf(b, at, ins.a!, addressed).filter(v => v !== ins.dst);
    this.order(same, [ins.dst!], left), this.order([ins.dst!], same, left);
    return left;
  }

  private disposes = false;
  /** Variables of which the address is taken */
  private readonly reached = new Set<Var>();

  private runsOwnBelow(fn: Fn): boolean {
    return this.reach.callees.get(fn)!.some(c => this.runsOwn.has(c));
  }

  /** Nothing can be seen of it from outside, and it goes on. */
  private isQuiet(ins: Ins): boolean {
    if (ins.name === "counted") return false;
    if (ins.op === Op.Call && !ins.fn!.module.isLib) return ins.fn!.blocks[0].last().op === Op.Ret && !this.runsOwnBelow(ins.fn!) && ins.fn!.blocks[0].ins.every(each => each.op === Op.Ret || this.isQuiet(each));
    if (ins.op === Op.Drop || ins.op === Op.MoveIn) return !this.disposes;
    return ins.op <= Op.New || ins.op === Op.Touch || ins.op === Op.FactDef || ins.op === Op.FactUse || ROUNDING.includes(ins.name) || (ins.op === Op.Call && ["$remainder", "$min", "$max", "$fillNew", "$push"].includes(ins.fn!.name) && ins.fn!.module.isLib);
  }

  private isProduct(b: Block, before: int, v: Var): boolean {
    const at = b.ins.findLastIndex((ins, i) => i < before && ins.dst === v), ins = at < 0 ? null : b.ins[at];
    if (ins === null || (ins.op > Op.Conv && ins.op !== Op.Bin)) return false;
    return (ins.op === Op.Bin && ins.sub === B.Mul) || this.isProduct(b, at, ins.a!) || (ins.b !== null && this.isProduct(b, at, ins.b!));
  }

  /** The operations in `b` whose results go to the check at `at` with nothing on the way that would be missed if the program ended earlier. Returns what is checked as it is at the start of `b`. */
  private doom(b: Block, at: int, c: Check, rules: Map<Ins, Rule>): Var[] {
    if (b.ins[at].name === "counted") return [];
    const wanted = new Map<Var | string, Gc<Use[]>>();
    const isCopied = new Set<Var | string>([c.v]), left: Var[] = [];
    wanted.set(c.v, []);
    for (let i = at - 1; i >= 0; i--) {
      if (wanted.size === 0 || !this.isQuiet(b.ins[i])) return [];
      const ins = b.ins[i], key = ins.op === Op.Store ? this.nameOf(ins.place!) : ins.dst, added = key === null ? undefined : wanted.get(key), r = rules.get(ins);
      if (ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.Call) for (const other of [...wanted.keys()]) if (typeof other === "string" || this.reached.has(other)) wanted.delete(other);
      if (added === undefined) continue;
      wanted.delete(key!);
      if (ins.op === Op.Load && this.nameOf(ins.place!) !== "") wanted.set(this.nameOf(ins.place!), added);
      else if (ins.op === Op.Store || ins.op === Op.Mov || (ins.op === Op.Conv && !ins.wraps) || ROUNDING.includes(ins.name)) wanted.set(ins.a ?? ins.args[0], added);
      if (r !== undefined && c.isSure && ins.op === Op.Conv && added.length === 0 && isCopied.has(ins.dst!)) (r.doom = c.range), (r.isDoomSure = !c.isHoped);
      if (ins.a !== null && isCopied.has(key!) && !ins.wraps && ins.op <= Op.Store) isCopied.add(ins.a!);
      if (ins.op === Op.Load && isCopied.has(key!)) isCopied.add(this.nameOf(ins.place!));
      if (r?.b == null) continue;
      r!.doom = c.range;
      r!.isDoomSure = c.isSure && !c.isHoped;
      r!.added = added.slice();
      for (const u of added) u.of.users.push(r!);
      if (ins.op !== Op.Bin || ins.sub > B.Sub) continue;
      if (!this.isProduct(b, i, ins.b!)) wanted.set(ins.a!, [...added, r!.b!]);
      if (!this.isProduct(b, i, ins.a!)) wanted.set(ins.b!, [...added, r!.a]);
    }
    for (const v of wanted.keys()) if (typeof v !== "string" && isCopied.has(v)) left.push(v);
    return left;
  }

  private limitsAtStarts(fn: Fn, addressed: Set<Var>, gained: Map<Ins, Gc<Limit[]>>): Map<Block, Gc<Limit[]>> {
    const starts = new Map<Block, Gc<Limit[]>>();
    const onWays = new Map<Block, Gc<Limit[][]>>();
    const homes = new Map<Var, Block>(), abroad = new Set<Var>();
    const meet = (v: Var, b: Block): void => void (homes.has(v) ? homes.get(v) !== b && abroad.add(v) : homes.set(v, b));
    starts.set(fn.blocks[0], this.none);
    for (const b of fn.blocks) {
      for (const ins of b.ins) eachOperand(ins, v => meet(v, b)), ins.dst !== null && meet(ins.dst, b);
      for (const ins of b.ins) if (ins.handler !== null) starts.set(ins.handler, this.none);
      const last = b.ins.at(-1);
      if (last?.op === Op.Br && last!.to !== last!.other) onWays.set(b, [this.found(b, last!.a!, true, addressed), this.found(b, last!.a!, false, addressed)]);
    }
    for (let isSettled = false; !isSettled; ) {
      isSettled = true;
      for (const b of fn.blocks) {
        if (!starts.has(b) || b.ins.length === 0) continue;
        let left = starts.get(b)!.slice();
        for (const ins of b.ins) left = [...left.filter(l => !this.ends(ins, l)), ...(gained.get(ins)?.slice() ?? [])];
        successors(b.last(), to => {
          const more = onWays.get(b), before = starts.get(to);
          const all = more === undefined ? left.slice() : [...left, ...more[to === b.last().to ? 0 : 1]];
          const given = trimmed(all.filter(l => l.v === null || l.v.kind !== VK.Temp || abroad.has(l.v)));
          const common = before === undefined ? given.slice() : before.filter(l => given.includes(l));
          if (before !== undefined && common.length === before.length) return;
          starts.set(to, common);
          isSettled = false;
        });
      }
    }
    return starts;
  }

  private rule(fn: Fn, ins: Ins, dst: Values | null, a: Use, b: Use | null, isHandedOn: boolean = false): void {
    const r = new Rule(fn, ins, dst, a, b);
    r.isHandedOn = isHandedOn;
    for (const u of b === null ? [a] : [a, b]) {
      u.of.users.push(r);
      for (const l of u.limits) l.other.users.push(r), l.given?.users.push(r);
    }
    dst?.makers.push(r);
    this.rules.push(r);
  }

  private scan(fn: Fn): void {
    const addressed = new Set<Var>(), defs = new Map<Var, int>(), born = new Map<Var, Gc<Limit[]>>();
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if ((ins.op === Op.Addr || ins.op === Op.Borrow) && !ins.place!.deref) addressed.add(ins.place!.base);
        if (ins.dst !== null) defs.set(ins.dst, (defs.get(ins.dst) ?? 0) + 1);
      }
    }
    if (this.guesses.refusedFunctions.has(keyOf(fn.module.path, fn.pos, 0))) for (const v of [...fn.params, ...fn.vars]) this.pinInside(v.type, true, new Set<Type>());
    for (const v of addressed) if (!this.isGuessed(v.type)) this.add(this.of(v), this.spanOf(v.type));
    const gained = new Map<Ins, Gc<Limit[]>>();
    this.subtracted.clear();
    for (const b of fn.blocks) for (let at = 0; at < b.ins.length; at++) this.lookAtSteps(b, at, addressed);
    for (const b of fn.blocks) for (const [at, ins] of b.ins.entries()) if (ins.checked || ins.place !== null || ins.op === Op.Call || ins.op === Op.Mov) gained.set(ins, this.gains(b, at, addressed));
    const starts = this.limitsAtStarts(fn, addressed, gained);
    for (const b of fn.blocks) {
      const first = this.rules.length;
      let now = starts.get(b)?.slice() ?? [];
      for (const ins of b.ins) {
        const use = (v: Var): Use => new Use(this.of(v), [...now.filter(l => l.v === v), ...(born.get(v)?.slice() ?? [])]);
        if (ins.op === Op.Len) this.length(fn, ins, now.filter(l => l.name === this.nameOf(this.listOf(b, ins.place!, ins.place!.projs.length)) + "#"));
        else this.follow(fn, ins, use);
        if (ins.op === Op.Bin && ins.sub === B.Mul && !ins.wraps && this.rules.at(-1)?.ins === ins) this.rules[this.rules.length - 1].isOfNeighbours = this.areNeighbours(b, b.ins.indexOf(ins), addressed);
        if (ins.op === Op.Bin && ins.sub === B.Sub && this.rules.at(-1)?.ins === ins && now.some(l => l.than !== null)) {
          const more = this.copiesOf(b, b.ins.indexOf(ins), ins.a!, addressed), less = this.copiesOf(b, b.ins.indexOf(ins), ins.b!, addressed);
          this.rules[this.rules.length - 1].isOrdered = !ins.wraps && now.some(l => l.than !== null && more.includes(l.v!) && less.includes(l.than));
        }
        const dst = ins.dst, isCopy = dst !== null && defs.get(dst) === 1 && !addressed.has(dst) && this.isGuessed(dst.type);
        if (isCopy && ins.op === Op.Mov) born.set(dst!, use(ins.a!).limits);
        if (isCopy && ins.op === Op.Load) born.set(dst!, now.filter(l => l.place !== null && l.name === this.nameOf(ins.place!)));
        now = [...now.filter(l => !this.ends(ins, l)), ...(gained.get(ins)?.slice() ?? [])];
        if (now.length > 48) now = trimmed(now);
      }
      const rules = new Map<Ins, Rule>();
      for (const r of this.rules.slice(first)) if (!r.isHandedOn) rules.set(r.ins, r);
      for (const [at, ins] of b.ins.entries()) for (const c of fn.module.isLib ? [] : this.checksOf(ins)) this.doom(b, at, c, rules);
    }
  }

  private length(fn: Fn, ins: Ins, limits: Own<Limit[]>): void {
    const all = this.lengths.get(this.kindOf(ins.place!.type)) ?? this.between(0, above(ins.dst!.type.hi));
    this.add(all, new Span(0, 0, Kind.Whole, false));
    this.rule(fn, ins, this.of(ins.dst!), new Use(all, limits), null);
  }

  private readonly passed: Var[] = [];
  private readonly indexes = new Set<Var>();

  private follow(fn: Fn, ins: Ins, use: (v: Var) => Use): void {
    const dst = ins.dst !== null && numberIn(ins.dst.type) !== null ? this.of(ins.dst) : null;
    for (const v of ins.args) if (v.kind === VK.Const) this.of(v);
    if (ins.a?.kind === VK.Const) this.of(ins.a!);
    if (ins.b?.kind === VK.Const) this.of(ins.b!);
    if (ins.op === Op.Conv || ins.op === Op.Is) this.crosses(ins);
    const index = ins.place?.projs.at(-1)?.index ?? null;
    if (index !== null) this.indexes.add(index);
    if (ins.op === Op.Bin && ins.sub === B.Inside) this.indexes.add(ins.a!);
    if (dst !== null && index !== null) (dst.isItem = true), (dst.isVaried ||= !fn.module.isLib && index.kind === VK.Const);
    for (const v of fn.module.isLib ? [] : ins.op === Op.Conv && dst === null ? [ins.a!] : ins.op === Op.Call && ins.fn!.module.isLib ? ins.args.slice() : []) if (v.type.has(TK.F64)) this.passed.push(v);
    if (dst !== null && this.claims(ins)) this.presumed.add(this.of(ins.a!));
    if (dst !== null && ins.place?.projs.some(s => s.isTried || s.isHoped) === true) this.presumed.add(dst);
    if (dst !== null && (this.claims(ins) || ins.place?.projs.at(-1)?.isStray === true)) this.tried.add(dst);
    if ((ins.op === Op.Store || ins.op === Op.MoveIn) && (!ins.place!.isVar() || ins.place!.base.kind === VK.Global) && this.isGuessed(ins.a!.type)) this.kept.add(this.of(ins.a!));
    if (ins.op === Op.Load && (!ins.place!.isVar() || ins.place!.base.kind === VK.Global)) this.consider(fn, ins.place!.type);
    if (ins.op === Op.Ret) for (const t of [fn.ret!, ...fn.params.map(v => v.type)]) this.consider(fn, t);
    if (ins.op === Op.Ret && ins.a !== null && fn.from?.module.isLib === true && this.isGuessed(ins.a.type)) this.kept.add(this.of(ins.a));
    for (const v of ins.op === Op.Call && ins.fn!.module.isLib ? ins.args : []) if (this.isGuessed(v.type)) this.kept.add(this.of(v));
    switch (ins.op) {
      case Op.Mov:
        if (dst !== null && dst !== this.of(ins.a!)) this.rule(fn, ins, dst, use(ins.a!), null);
        return;
      case Op.Conv:
        if (dst !== null) this.rule(fn, ins, dst, use(ins.a!), null);
        else if (numberIn(ins.a!.type) !== null) this.of(ins.a!).isShown = true;
        return;
      case Op.Bin:
        if (ins.a!.type.isNumber() && ins.b!.type.isNumber()) this.rule(fn, ins, dst, use(ins.a!), use(ins.b!));
        return;
      case Op.Un:
        if (dst !== null) this.rule(fn, ins, dst, use(ins.a!), null);
        return;
      case Op.Switch:
      case Op.Is:
        if (ins.a!.type.isNumber()) this.rule(fn, ins, null, use(ins.a!), null);
        return;
      case Op.Ret:
        if (ins.a === null || numberIn(ins.a.type) === null || this.isGuessed(ins.a.type)) return;
        if (fn.module.isLib) this.of(ins.a).isShown = true;
        else this.rule(fn, ins, this.ofOther(fn), use(ins.a), null);
        return;
      case Op.Store:
      case Op.MoveIn:
        if (ins.place!.isVar() && numberIn(ins.a!.type) !== null && !this.isGuessed(ins.a!.type)) this.rule(fn, ins, this.of(ins.place!.base), use(ins.a!), null);
        else if (ins.a!.type.has(TK.F64) && !this.isGuessed(ins.a!.type)) this.of(ins.a!).isShown = true;
        return;
      case Op.Zero:
        if (dst !== null) this.add(dst, new Span(0, 0, Kind.Whole, false));
        return;
      default:
    }
    const name = ins.op === Op.Prim ? ins.name : ins.op === Op.Call && ins.fn!.module.isLib ? ins.fn!.name : "";
    const own = name.slice(Math.max(name.lastIndexOf("."), name.lastIndexOf(" ")) + 1), isAsked = DOUBT.includes(own) && (fn.module.isUsual || fn.name.startsWith("Array"));
    for (const v of isAsked || (LOOK_FOR.includes(own) && fn.module.isUsual) ? ins.args : []) if (v.type.kind === TK.F64) (isAsked ? this.asked : this.sought).push(this.of(v));
    if (dst !== null && name.endsWith(".charCodeAt") && fn.module.isUsual) this.presumed.add(dst);
    if (name === "$integerOf") this.rule(fn, ins, null, use(ins.args[0]), null);
    if (name === "$integerOf") return this.add(dst!, this.spanOf(ins.dst!.type));
    if (["$remainder", "$min", "$max", "$power"].includes(name)) return this.rule(fn, ins, dst, use(ins.args[0]), use(ins.args[1]));
    if (dst !== null && ins.args.length === 1 && (ROUNDING.includes(name) || name.endsWith("sqrt"))) return this.rule(fn, ins, dst, use(ins.args[0]), null);
    const made = name === "typedNew" || name === "typedStale" ? this.lengths.get(this.kindOf(ins.dst!.type)) : undefined;
    if (made !== undefined) return this.rule(fn, ins, made, use(ins.args[0]), null, true);
    ins.args.forEach((v, i) => {
      const param = ins.op === Op.Call ? ins.fn!.params[ins.fn!.params.length - ins.args.length + i] : null;
      if (numberIn(v.type) === null) return;
      if (this.isGuessed(v.type)) return;
      if (param !== null && this.followed.has(param)) this.rule(fn, ins, this.of(param), use(v), null, true);
      else this.of(v).isShown ||= name === "" || v.type.kind !== TK.Int;
    });
    if (ins.op === Op.Prim) for (const v of ins.args) if (v.type.has(TK.F64)) this.of(v).isShown ||= ins.args.length === 1;
    if (dst !== null) this.results.add(ins.dst!);
    if (dst === null || dst.guess !== null) return;
    if (ins.op === Op.Call && !ins.fn!.module.isLib) return this.rule(fn, ins, dst, new Use(this.ofOther(ins.fn!), this.none), null);
    if (name.endsWith("parseInt")) this.add(dst, wild(Kind.Whole));
    else if (name === "Math.static random") this.add(dst, new Span(0, 1 - 2 ** -53, Kind.Fraction, false));
    else this.add(dst, this.spanOf(ins.dst!.type, name === "" || MAY_BE_WHOLE.includes(name) ? Kind.Unknown : Kind.Fraction));
    if (dst.kind === Kind.Fraction && (name.startsWith("Math") || name.endsWith("parseFloat") || name.endsWith("now"))) this.broken.add(dst);
    if (!FROM_TEXT.includes(name) && !name.endsWith("parseInt")) this.computed.push(dst);
  }

  // ── what comes of it ──

  private quotient(a: Span, b: Span): Span {
    if (b.hasZero() || a.isWild() || b.isWild()) return wild(Kind.Fraction);
    const isSigned = a.isSigned || a.lo < 0 || b.lo < 0;
    if (b.lo > 0 || b.hi < 0) return among([a.lo / b.lo, a.lo / b.hi, a.hi / b.lo, a.hi / b.hi], Kind.Fraction, isSigned);
    return b.kind === Kind.Whole && b.size() < Infinity ? new Span(-a.size(), a.size(), Kind.Fraction, true) : wild(Kind.Fraction);
  }

  private remainder(a: Span, b: Span, kind: Kind): Span {
    if (b.hasZero() || b.isWild() || a.size() === Infinity) return wild(kind);
    const most = Math.min(a.size(), kind === Kind.Whole && b.size() <= PLAIN ? b.size() - 1 : b.size());
    return new Span(a.lo < 0 ? -most : 0, a.hi > 0 ? most : 0, kind, a.lo < 0 || a.isSigned);
  }

  private rounded(a: Span, name: string): Span {
    if (a.kind === Kind.Whole) return a;
    const isSigned = a.isSigned || (a.lo < 0 && a.hi > -1 && name !== "floor");
    const isUp = name === "ceil" || name === "round";
    return new Span(name === "trunc" ? Math.trunc(a.lo) + 0 : Math.floor(a.lo), isUp ? Math.ceil(a.hi) + 0 : name === "trunc" ? Math.trunc(a.hi) + 0 : Math.floor(a.hi), Kind.Whole, isSigned);
  }

  private bits(op: B, x: Span, y: Span): Span | null {
    const whole = (lo: number, hi: number): Span => new Span(lo, hi, Kind.Whole, false);
    const isShift = y.lo >= 0 && y.hi <= 31;
    if (op === B.And && (x.lo >= 0 || y.lo >= 0)) return whole(0, x.lo >= 0 && y.lo >= 0 ? Math.min(x.hi, y.hi) : x.lo >= 0 ? x.hi : y.hi);
    if (op === B.Or && y.lo === 0 && y.hi === 0) return x;
    if ((op === B.Or || op === B.Xor) && x.lo >= 0 && y.lo >= 0) return whole(0, widened(Math.max(x.hi, y.hi), 1));
    if (op === B.Shl && isShift && x.lo >= 0 && x.hi * 2 ** y.hi <= 2147483647) return whole(0, x.hi * 2 ** y.hi);
    if ((op === B.Shr || op === B.UShr) && isShift && x.lo >= 0) return whole(Math.floor(x.lo / 2 ** y.hi), Math.floor(x.hi / 2 ** y.lo));
    return null;
  }

  private isDoomed(r: Rule, a: Span, b: Span): boolean {
    return r.doom !== null && a.isInt() && b.isInt();
  }

  /** What is beyond it ends the program. */
  private untilDoom(r: Rule, a: Span, b: Span, s: Span): Span {
    if (!this.isDoomed(r, a, b)) return s;
    const most = r.added.reduce<number>((all, u) => all + Math.max(this.read(u).size(), 0), r.doom!.size());
    r.isCut ||= most <= SAFE && s.size() > above(most);
    return most > SAFE ? s : new Span(Math.max(s.lo, 0 - above(most)), Math.min(s.hi, above(most)), s.kind, s.isSigned);
  }

  private divisor(r: Rule, a: Span, b: Span): Span {
    if (!this.isDoomed(r, a, b) || !b.hasZero() || b.size() === 0) return b;
    r.isCut = true;
    const s = new Span(b.lo === 0 ? 1 : b.lo, b.hi === 0 ? -1 : b.hi, b.kind, false);
    s.isNotZero = true;
    return s;
  }

  private readonly places = new Set<Values>();

  /** By a small constant */
  private scales(r: Rule): boolean {
    const ins = r.ins, isSmall = (v: Var | null, most: number): boolean => v?.kind === VK.Const && v!.num >= 1 && v!.num <= most;
    if (ins.op === Op.Un) return ins.sub === B.ToInt32;
    return ins.op === Op.Bin && (ins.sub === B.Mul ? isSmall(ins.a, 64) || isSmall(ins.b, 64) : (ins.sub === B.Shr || ins.sub === B.UShr) && isSmall(ins.b, 5));
  }

  /** The program may be finding out whether it is too large. */
  private isMeasured(product: Values): boolean {
    const all = new Set<Values>([product]), tests: Rule[] = [];
    for (const v of all) {
      for (const r of v.users) {
        const op = this.operationOf(r.ins);
        if (r.a.of !== v && r.b?.of !== v) continue;
        if (r.dst === null && r.b !== null) tests.push(r);
        else if (r.dst !== null && (this.isCopy(r) || op === B.Add || op === B.Sub || op === B.Mul || op === B.Div)) all.add(r.dst);
      }
    }
    const isSmall = (v: Var | null): boolean => v?.kind === VK.Const && Math.abs(v!.num) <= 1;
    return tests.some(r => all.has(r.a.of) !== all.has(r.b!.of) && !isSmall(r.ins.a) && !isSmall(r.ins.b));
  }

  /** And of constants: no word that has been read from somewhere */
  private isOfCounters(product: Rule): boolean {
    const all = new Set<Values>([product.a.of, product.b!.of]);
    for (const v of all) {
      if (all.size > 200 || v.kind !== Kind.Whole || v.hi > COUNT || v.lo < -COUNT || v.lo === -(2 ** 31) || v.hi === 2 ** 32 - 1) return false;
      for (const r of v.makers) {
        const op = this.operationOf(r.ins);
        if (!this.isCopy(r) && op !== B.Add && op !== B.Sub && op !== B.Mul) return false;
        all.add(r.a.of);
        if (r.b !== null) all.add(r.b.of);
      }
    }
    return true;
  }

  /** As in a sieve that goes through all numbers, and not up to `i * i <= n` */
  private isUntriedSquare(product: Rule): boolean {
    const of = this.origin(product.a.of), isSquare = (r: Rule): boolean => this.operationOf(r.ins) === B.Mul && this.origin(r.a.of) === of && this.origin(r.b!.of) === of;
    const isTried = (v: Values): boolean => v.users.some(r => (r.a.of === v || r.b?.of === v) && r.dst === null && r.b !== null);
    return isSquare(product) && !this.rules.some(r => r !== product && r.fn === product.fn && isSquare(r) && isTried(r.dst!));
  }

  private comesBack(r: Rule): boolean {
    const all = new Set<Values>([r.dst!]);
    for (const v of all) for (const next of all.size > 2000 ? [] : v.users) if (next.dst !== null) all.add(next.dst);
    return all.size > 2000 || all.has(r.a.of) || all.has(r.b!.of);
  }

  private binary(r: Rule, op: B, a: Span, b: Span): Span | null {
    const kind = a.kind > b.kind ? a.kind : b.kind;
    switch (op) {
      case B.Add:
      case B.Sub: {
        if (a.isWild() || b.isWild()) return wild(kind);
        const adds = op === B.Add, step = this.places.has(r.dst!) ? STRIDE : STEP, lo = Math.max(0 - mostSum(-a.lo, adds ? -b.lo : b.hi, step), r.isOrdered && b.hi < Infinity && a.lo > -Infinity ? 0 : -Infinity), hi = mostSum(a.hi, adds ? b.hi : -b.lo, step);
        return this.untilDoom(r, a, b, new Span(lo, hi, kind, a.isSigned && (adds ? b.isSigned : b.hasZero())));
      }
      case B.Mul: {
        const isSigned = a.isSigned || b.isSigned || ((a.hasZero() || kind !== Kind.Whole) && b.lo < 0) || ((b.hasZero() || kind !== Kind.Whole) && a.lo < 0);
        return this.untilDoom(r, a, b, among([a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi], kind, isSigned));
      }
      case B.Div:
        r.divides &&= r.fn.module.isUsual && !a.isClaimed && !b.isClaimed && a.isInt() && b.isInt() && b.lo === b.hi && b.lo > 0 && a.step % b.lo === 0;
        return r.divides ? among([Math.trunc(a.lo / b.lo), Math.trunc(a.hi / b.lo)], Kind.Whole, a.isSigned) : this.quotient(a, this.divisor(r, a, b));
      case B.IDiv:
      case B.FloorDiv:
        return b.hasZero() ? new Span(-a.size(), a.size(), Kind.Whole, false) : this.rounded(this.quotient(a, b), op === B.IDiv ? "trunc" : "floor");
      case B.Mod:
        return this.remainder(a, this.divisor(r, a, b), kind);
      case B.Pow:
        if (kind !== Kind.Whole || b.lo < 0) return wild(Kind.Fraction);
        return a.lo < 0 || a.hi === Infinity || b.hi === Infinity ? wild(kind) : among([0, Math.max(a.hi, 1) ** b.hi], kind, a.isSigned);
      case B.Min:
      case B.Max:
        if (a.isWild() || b.isWild()) return wild(kind);
        return op === B.Min ? new Span(Math.min(a.lo, b.lo), Math.min(a.hi, b.hi), kind, a.isSigned || b.isSigned) : new Span(Math.max(a.lo, b.lo), Math.max(a.hi, b.hi), kind, a.isSigned || b.isSigned);
      default:
        return this.bits(op, a, b);
    }
  }

  private stepOf(r: Rule, op: B | null, a: Span, b: Span | null, isInt: boolean): number {
    if (a.kind !== Kind.Whole || r.ins.wraps) return 1;
    if (b === null) return op === B.Neg || op === B.Abs || this.isCopy(r) ? a.step : 1;
    if (b.kind !== Kind.Whole || !isInt) return 1;
    if (op === B.Add || op === B.Sub || op === B.Min || op === B.Max) return common(a.step, b.step);
    if (op === B.Mul) return a.step * b.step <= 2 ** 30 ? a.step * b.step : Math.max(a.step, b.step);
    if (op === B.Shl && b.lo === b.hi && b.lo >= 0 && b.lo <= 30) return 2 ** b.lo;
    return op === B.Div && r.divides ? a.step / b.lo : 1;
  }

  private unary(op: B, a: Span): Span | null {
    if (op === B.Neg) return new Span(0 - a.hi, 0 - a.lo, a.kind, a.hasZero());
    if (op === B.Abs) return a.isWild() ? a : new Span(Math.max(a.lo, -a.hi, 0), a.size(), a.kind, false);
    if (op === B.ToInt32 && a.lo >= -2147483648 && a.hi <= 2147483647) return new Span(Math.trunc(a.lo) + 0, Math.trunc(a.hi) + 0, Kind.Whole, false);
    return null;
  }

  /** Of an operation that `exprs.ts` does on integers if it is given integers. */
  private operationOf(ins: Ins): B | null {
    if (ins.op === Op.Call && !ins.fn!.module.isLib) return null;
    if (ins.op === Op.Call) return ins.fn!.name === "$remainder" ? B.Mod : ins.fn!.name === "$min" ? B.Min : ins.fn!.name === "$max" ? B.Max : ins.fn!.name === "$power" ? B.Pow : null;
    return (ins.op === Op.Bin && ins.sub < B.Lt) || (ins.op === Op.Un && ins.sub !== B.ToInt32) ? ins.sub : null;
  }

  private isRefused(r: Rule): boolean {
    const m = r.ins.module ?? r.fn.module;
    return this.guesses.refused.has(keyOf(m.path, r.ins.pos, 0)) || this.guesses.refusedFunctions.has(keyOf(r.fn.module.path, r.fn.pos, 0));
  }

  private apply(r: Rule): void {
    const ins = r.ins, a = this.read(r.a), b = r.b === null ? null : this.read(r.b);
    if (r.dst === null || a.isEmpty() || b?.isEmpty() === true) return;
    if (r.isHandedOn && r.fn.module.isLib && a.isInt()) {
      const counted = new Span(Math.max(a.lo, -COUNT), Math.min(a.hi, COUNT), a.kind, a.isSigned);
      counted.isHoped = a.isHoped;
      counted.isLoHoped = a.isLoHoped;
      return this.add(r.dst, counted);
    }
    if (r.isHandedOn) return this.add(r.dst, a);
    if (ins.op === Op.Conv && this.guesses.supposed.size > 0 && this.isSupposed(r)) {
      const most = this.guesses.large.has(siteOf(r.fn, ins.module ?? r.fn.module, ins.pos)) ? STAMPS : 2 ** 31;
      return this.add(r.dst, new Span(Math.max(Math.floor(a.lo), -most), Math.min(Math.ceil(a.hi), most - 1), Kind.Whole, false));
    }
    const op = this.operationOf(ins), to = ins.dst === null || ins.op === Op.Call ? null : numberIn(ins.dst.type);
    let s: Span | null = a;
    if (b !== null) s = this.binary(r, op!, a, b);
    else if (ins.op === Op.Un) s = this.unary(ins.sub, a);
    else if (ROUNDING.includes(ins.name)) s = this.rounded(a, ins.name);
    else if (ins.op === Op.Prim || (ins.op === Op.Call && ins.fn!.module.isLib)) s = a.lo >= 0 ? among([0, Math.sqrt(a.hi) + 1], Kind.Fraction, a.isSigned) : wild(Kind.Fraction);
    else if (ins.wraps || to?.kind === TK.F32) s = null;
    s ??= this.spanOf(ins.dst!.type, Kind.Fraction);
    const isRaised = ins.op === Op.Conv && r.doom !== null && !r.isDoomSure && s.lo < r.doom!.lo;
    r.isCut ||= ins.op === Op.Conv && r.doom !== null && (s.kind === Kind.Unknown || s.lo < r.doom!.lo || s.hi > r.doom!.hi);
    if (ins.op === Op.Conv && r.doom !== null && s.kind !== Kind.Fraction) s = new Span(Math.max(s.lo, r.doom!.lo), Math.min(s.hi, r.doom!.hi), Kind.Whole, s.isSigned);
    if (to?.kind === TK.Int) {
      const lo = Math.max(s.lo, 0 - above(-to.lo)), hi = Math.min(s.hi, above(to.hi));
      s = new Span(Math.floor(lo), Math.ceil(hi), Kind.Whole, false);
    } else if (op !== null) {
      r.isExact &&= a.isInt() && (b === null || b.isInt()) && (op === B.Div ? !this.divisor(r, a, b!).hasZero() : s.isInt());
    }
    if (to?.kind !== TK.Int && s.kind === Kind.Whole && this.isRefused(r)) s = new Span(s.lo, s.hi, Kind.Unknown, s.isSigned);
    if (to?.kind !== TK.Int && s.kind === Kind.Whole && s.isSigned && r.dst.isShown) s = new Span(s.lo, s.hi, Kind.Unknown, true);
    r.isExact &&= op === B.Div || op === B.Pow || s.kind === Kind.Whole;
    const result = new Span(s.lo, s.hi, s.kind, s.isSigned);
    result.step = this.stepOf(r, op, a, b, s.isInt());
    if (r.isOfNeighbours && s.isInt() && a.isInt() && b!.isInt() && result.step % 2 === 1) result.step *= 2;
    result.isClaimed = to?.kind !== TK.Int && (a.isClaimed || b?.isClaimed === true || this.claims(ins));
    result.isHoped = a.isHoped || b?.isHoped === true || (r.isCut && !r.isDoomSure);
    const goesByLo = op === B.Add || op === B.Min || op === B.Max || this.isCopy(r) || (a.lo >= 0 && (b === null ? op !== B.Neg && !ins.wraps && ins.sub !== B.ToInt32 : b.lo >= 0 && op !== B.Sub && op! < B.And));
    result.isLoHoped = isRaised || a.isLoHoped || b?.isLoHoped === true || (op === B.Sub ? b!.isHoped : !goesByLo && result.isHoped);
    this.add(r.dst, result);
  }

  /** Marks what leads to what is marked. */
  private back(isMarked: (v: Values) => boolean, mark: (v: Values) => void, passes: (r: Rule, u: Use) => boolean): void {
    const work = [...this.ofGuesses.values(), ...this.ofOthers.values()].filter(isMarked);
    for (let v = work.pop(); v !== undefined; v = work.pop()) {
      for (const r of v.makers) {
        for (const u of r.b === null ? [r.a] : [r.a, r.b]) {
          if (isMarked(u.of) || !passes(r, u)) continue;
          mark(u.of);
          work.push(u.of);
        }
      }
    }
  }

  private isCopy(r: Rule): boolean {
    if (r.isHandedOn) return true;
    return r.b === null && r.ins.op !== Op.Un && r.ins.op !== Op.Prim && !(r.ins.op === Op.Call && r.ins.fn!.module.isLib);
  }

  private origin(v: Values): Values {
    let at = v;
    // What is never made may go in a circle.
    for (let left = 1000; left > 0 && at.guess === null && at.makers.length === 1 && this.isCopy(at.makers[0]); left--) at = at.makers[0].a.of;
    return at;
  }

  private givesInt(r: Rule): boolean {
    return !r.isHandedOn && r.ins.dst !== null && numberIn(r.ins.dst.type)!.kind === TK.Int;
  }

  /** Nothing comes of it but sums that are taken for integers. */
  private endsAsIndex(product: Values): boolean {
    const seen = new Set<Values>([product]), work = [product];
    let ends = 0;
    for (let v = work.pop(); v !== undefined; v = work.pop()) {
      if (v.isShown || v.guess?.isPinned === true || seen.size > 40) return false;
      for (const r of v.users) {
        if (r.a.of !== v && r.b?.of !== v) continue;
        const op = this.operationOf(r.ins);
        if (r.dst === null) return false;
        if (r.ins.op === Op.Conv && TAKEN.includes(r.ins.name)) ends++;
        else if (op !== B.Add && op !== B.Sub && !this.isCopy(r) && !r.isHandedOn) return false;
        else if (!seen.has(r.dst)) seen.add(r.dst), work.push(r.dst);
      }
    }
    return ends > 0;
  }

  /** What is only computed with as a double stays one. */
  private findWanted(): void {
    const isConstant = (v: Values): boolean => v.guess === null && v.makers.length === 0;
    for (const r of this.rules) {
      const op = this.operationOf(r.ins), a = r.a.of, b = r.b?.of ?? null;
      if (r.dst === null) {
        const isWorth = b === null ? r.ins.op !== Op.Is : !isConstant(a) && !isConstant(b) && this.read(r.a).isInt() && this.read(r.b!).isInt();
        a.isWanted ||= isWorth;
        if (b !== null) b.isWanted ||= isWorth;
      } else if (this.givesInt(r)) {
        a.isWanted = true;
      } else if (op === B.Mod) {
        r.dst.isWanted ||= r.isExact;
        b!.isWanted ||= this.isOfWord(r);
      } else if (r.isExact && (op === B.Add || op === B.Sub)) {
        r.dst.isWanted ||= r.dst.users.some(next => this.isCopy(next) && next.dst === this.origin(a));
      }
    }
    for (const r of this.rules) {
      if (r.dst === null || r.dst.kind !== Kind.Fraction || this.isCopy(r)) continue;
      r.a.of.isComputedAsDouble = true;
      if (r.b !== null) r.b.of.isComputedAsDouble = true;
    }
    this.back(
      v => v.isComputedAsDouble,
      v => void (v.isComputedAsDouble = true),
      r => !this.givesInt(r),
    );
    for (const v of this.ofGuesses.values()) v.isWanted ||= !v.isComputedAsDouble && v.isInt();
    for (const r of this.guesses.supposed.size > 0 ? this.rules.slice() : []) if (r.ins.op === Op.Conv && r.dst !== null && this.isSupposed(r)) r.dst.isWanted = true;
    this.back(
      v => v.isWanted,
      v => void (v.isWanted = true),
      r => r.isExact,
    );
  }

  private readonly asked: Values[] = [];
  private readonly sought: Values[] = [];

  private doubt(): void {
    const above = new Set<Values>(), below = new Set<Values>(), sought = this.sought.slice();
    const isRoundedFrom = (v: Values, from: Values): boolean => this.origin(v).makers.some(r => !this.isCopy(r) && this.origin(r.a.of) === this.origin(from) && (ROUNDING.includes(r.ins.fn?.name ?? r.ins.name) || this.operationOf(r.ins) === B.Or));
    for (const r of this.rules) {
      const op = r.b === null || !r.fn.module.isUsual ? null : r.ins.op === Op.Bin ? r.ins.sub : this.operationOf(r.ins), x = r.a.of, y = r.b?.of ?? x, isLow = (v: Values): boolean => v.lo === v.hi && Math.abs(v.lo) <= 1;
      if (this.p.passing.prepared.has(r.ins)) sought.push(x);
      if (op === B.Mod && y.lo === 1 && y.hi === 1) x.isDoubted = true;
      if (op === B.Eq || op === B.Ne) (x.isDoubted ||= r.ins.a === r.ins.b || isRoundedFrom(y, x)), (y.isDoubted ||= isRoundedFrom(x, y));
      if (op === B.Gt || op === B.Ge) isLow(y) ? above.add(this.origin(x)) : below.add(this.origin(y));
      if (op === B.Lt || op === B.Le) isLow(x) ? above.add(this.origin(y)) : below.add(this.origin(x));
    }
    for (const v of this.asked) v.isDoubted = true;
    for (const v of [...sought, ...[...above].filter(each => below.has(each))]) v.isDoubted ||= !v.isMadeHere;
    this.back(
      v => v.isDoubted,
      v => void (v.isDoubted = true),
      r => this.isCopy(r),
    );
  }

  private readonly computed: Values[] = [];
  private readonly results = new Set<Var>();

  private isSupposed(r: Rule): boolean {
    return r.ins.dst!.type.kind === TK.F64 && r.dst!.guess !== null && this.guesses.supposed.has(siteOf(r.fn, r.ins.module ?? r.fn.module, r.ins.pos));
  }

  /** What an index is computed from and nothing is known about is taken for an integer where it is first kept. Whether there is anything new */
  private suppose(): boolean {
    const g = this.guesses, before = g.supposed.size, isOpen = (s: Span): boolean => s.kind !== Kind.Fraction && s.isWild();
    const leads = (r: Rule): boolean => this.isCopy(r) || [B.Add, B.Sub, B.Mul, B.Mod, B.Min, B.Max].includes(this.operationOf(r.ins) ?? B.Div);
    for (const r of this.rules) if (TAKEN.includes(r.ins.name) && !(r.ins.module ?? r.fn.module).isLib && r.a.of.kind !== Kind.Fraction) r.a.of.isAimed = true;
    this.back(
      v => v.isAimed,
      v => void (v.isAimed = true),
      (r, u) => u.of.kind !== Kind.Fraction && leads(r),
    );
    for (const r of this.rules) if (TAKEN.includes(r.ins.name) && r.a.of.isAimed) r.a.of.isAimedAlone = true;
    this.back(
      v => v.isAimedAlone,
      v => void (v.isAimedAlone = true),
      (r, u) => u.of.kind !== Kind.Fraction && leads(r) && !(r.dst!.isItem && r.dst!.isVaried),
    );
    const shrinks = (r: Rule, u: Use, op: B | null): boolean => (op === B.Mod ? u === r.a : op === B.Min || op === B.Max || (op === B.Sub && r.a.of.kind === Kind.Unknown && r.b?.of.kind === Kind.Unknown));
    for (const r of this.rules) if (TAKEN.includes(r.ins.name) && r.a.of.isAimed) r.a.of.isAimedClosely = true;
    this.back(
      v => v.isAimedClosely,
      v => void (v.isAimedClosely = true),
      (r, u) => u.of.kind !== Kind.Fraction && leads(r) && (this.isCopy(r) || !shrinks(r, u, this.operationOf(r.ins))),
    );
    const isUsed = (v: Values): boolean => v.users.some(next => next.dst !== null && !this.isCopy(next)), aimed = new Set<Var>();
    for (const r of this.rules) if (TAKEN.includes(r.ins.name) || (r.dst?.isAimed === true && leads(r))) for (const v of [r.ins.a, r.ins.b, ...r.ins.args]) if (v !== null) aimed.add(v);
    for (const r of this.rules) {
      if (r.dst === null || r.dst.isAimed || this.givesInt(r) || r.fn.module.isLib) continue;
      if (this.isCopy(r) && (r.dst.guess !== null || r.isHandedOn) && r.dst.isComputedAsDouble && isUsed(r.dst)) r.a.of.strays = true;
      for (const v of [r.ins.a, r.ins.b]) if (v !== null && (v.name !== "" || this.results.has(v)) && !aimed.has(v) && v.type.kind === TK.F64 && (!this.isCopy(r) || isUsed(r.dst))) this.of(v).strays = true;
    }
    this.back(
      v => v.strays,
      v => void (v.strays = true),
      r => this.isCopy(r),
    );
    for (const v of this.passed) this.of(v).isVaried ||= !aimed.has(v);
    this.back(
      v => v.isVaried,
      v => void (v.isVaried = true),
      r => this.isCopy(r),
    );
    const made = [...this.computed, ...this.rules.filter(r => r.dst !== null && !this.isCopy(r)).map(r => r.dst!)].filter(v => !v.isInt());
    for (let v = made.pop(); v !== undefined; v = made.pop()) {
      if (v.isMadeHere) continue;
      v.isMadeHere = true;
      for (const r of v.users) if (r.dst !== null && r.a.of === v && this.isCopy(r) && !this.givesInt(r)) made.push(r.dst);
    }
    this.doubt();
    const isFit = (v: Values): boolean => v.isAimed && !v.strays && !v.isDoubted && !v.isMadeHere && v.kind !== Kind.Fraction && v.lo < -SAFE && v.hi >= SAFE && v.guess?.isPinned !== true;
    for (const r of this.rules) {
      const from = this.origin(r.a.of), key = siteOf(r.fn, r.ins.module ?? r.fn.module, r.ins.pos);
      if (key === "" || r.dst === null || (r.fn.module.isLib && r.dst.isVaried && r.dst.isItem) || !isOpen(this.read(r.a)) || (from.makers.length > 0 && isFit(from) && !(from.isVaried && from.isItem)) || ((from.isClaimed || this.missing.has(from)) && !g.countedOn.has(key))) continue;
      if (r.ins.op !== Op.Conv || r.ins.dst!.type.kind !== TK.F64 || r.dst.guess === null || !isFit(r.dst) || this.isRefused(r) || g.doubtful.has(key.startsWith(PARSED) ? PARSED : key)) continue;
      if (r.ins.a!.type.kind === TK.Any && !r.dst.isAimedAlone) continue;
      if (r.dst.isAimedClosely) g.large.delete(key);
      else if (!g.supposed.has(key)) g.large.add(key);
      g.supposed.add(key);
      if (getenv("DOUGH_GUESSES") === "2") console.error("supposed " + key + " in " + r.fn.name);
    }
    for (const r of this.rules) {
      if (!r.fn.module.isUsual || r.isHandedOn || !(TAKEN.includes(r.ins.name) || (r.dst?.isAimed === true && leads(r)))) continue;
      for (const v of [r.ins.a, r.ins.b]) {
        if (v === null || v.name === "" || v.kind >= VK.Param || this.p.types.filter(v.type, m => m.kind !== TK.Undef).kind !== TK.F64) continue;
        const it = this.of(v);
        if (isOpen(it) && !it.isMadeHere && !it.isDoubted && (it.guess === null || !isFit(it) || (it.isVaried && it.isItem)) && g.named.size < g.named.add(keyOf(r.fn.module.path, v.pos, 0)).size) g.isBehind = true;
      }
    }
    return g.supposed.size > before;
  }

  private readonly tried = new Set<Values>();
  private readonly kept = new Set<Values>();
  private readonly infinite: Values[] = [];
  /** What is kept in memory, or handed to a function or back */
  private readonly items = new Set<Values>();

  private consider(fn: Fn, t: Type): void {
    if (t.guess !== null && fn.module.isUsual && this.p.guest === null && getenv("DOUGH_MOSTLY") !== "0") this.items.add(this.ofGuess(t.guess));
  }

  private after(first: Values[]): Set<Values> {
    const all = new Set<Values>(first);
    for (const v of all) for (const r of v.users) if (r.dst !== null && !this.givesInt(r) && (r.a.of === v || r.b?.of === v)) all.add(r.dst);
    return all;
  }

  /** What is kept in memory, and computed from what may be missing, has room for NaN if it can do without being an integer. */
  private makeRoom(): void {
    if (this.p.guest !== null || this.tried.size === 0) return;
    for (const r of this.rules) {
      const op = this.operationOf(r.ins);
      if (r.dst === null ? r.b === null && r.ins.op !== Op.Is : this.givesInt(r)) r.a.of.isNeeded = true;
      if (r.dst !== null && r.b !== null && (this.givesInt(r) || op === B.Mod)) r.b.of.isNeeded = true;
      if (op === B.Mod && r.isExact) r.dst!.isNeeded = true;
    }
    for (let isMore = true; isMore; ) {
      this.back(
        v => v.isNeeded,
        v => void (v.isNeeded = true),
        r => r.isExact,
      );
      const tests = this.rules.filter(r => r.dst === null && r.b !== null && r.a.of.isNeeded !== r.b.of.isNeeded && r.a.of.makers.length > 0 && r.b.of.makers.length > 0);
      for (const r of tests) r.a.of.isNeeded = r.b!.of.isNeeded = true;
      isMore = tests.length > 0;
    }
    for (const v of this.tried) for (const r of v.users) if (r.dst !== null && r.a.of === v && this.isCopy(r) && !this.givesInt(r)) this.tried.add(r.dst);
    const computed = this.rules.filter(r => r.dst !== null && !this.isCopy(r) && !this.givesInt(r) && [r.a, r.b ?? r.a].some(u => this.tried.has(u.of)));
    for (const v of this.after([...this.after(computed.map(r => r.dst!))].filter(each => this.kept.has(each) && !each.isNeeded))) v.isWanted &&= v.isNeeded;
  }

  private describe(v: Values): string {
    const flags = (v.guess!.isPinned ? " pinned" : "") + (v.isSigned ? " -0" : "") + (v.isShown ? " shown" : "") + (v.isWanted ? " wanted" : "") + (v.guess!.isMostly ? " mostly" : "");
    return (v.guess!.isWhole ? "integer " : "double ") + v.lo + ".." + v.hi + " " + ["whole", "unknown", "fraction"][v.kind] + flags;
  }

  private claims(ins: Ins): boolean {
    return ins.op === Op.Conv && ins.checked && ins.a!.type.kind === TK.Union;
  }

  /** What a look takes to be there */
  private readonly presumed = new Set<Values>();
  /** What comes of it where it stays a double: the last round makes it NaN if it is not there. */
  private readonly missing = new Set<Values>();

  private findMissing(): void {
    const work = [...this.presumed];
    for (let v = work.pop(); v !== undefined; v = work.pop()) {
      if ((v.guess?.isWhole === true && this.p.guest !== null) || this.missing.has(v)) continue;
      this.missing.add(v);
      for (const r of v.users) if (r.dst !== null && !this.givesInt(r) && (r.a.of === v || r.b?.of === v)) work.push(r.dst);
    }
  }

  private isOfWord(r: Rule): boolean {
    const a = this.read(r.a), b = this.divisor(r, a, this.read(r.b!));
    return a.kind === Kind.Whole && !a.isHoped && !this.missing.has(r.a.of) && a.lo >= 0 && a.hi < 2 ** 63 && b.isInt() && b.lo >= 1 && r.dst!.kind === Kind.Whole && !r.dst!.isSigned;
  }

  /** What has fractions for a better reason than that integers are divided */
  private readonly broken = new Set<Values>();

  private findBroken(): void {
    const isPlain = (r: Rule): boolean => this.isCopy(r) || (this.operationOf(r.ins) ?? B.Pow) !== B.Pow;
    for (const r of this.rules) if (r.dst?.kind === Kind.Fraction && !isPlain(r)) this.broken.add(r.dst!);
    for (const v of this.broken) for (const r of v.users) if (r.dst?.kind === Kind.Fraction && (r.a.of === v || r.b?.of === v)) this.broken.add(r.dst!);
  }

  private staysWhole(r: Rule): boolean {
    const cuts = (next: Rule): boolean => next.ins.op === Op.Prim ? next.ins.name === "floor" || next.ins.name === "trunc" : next.ins.op === Op.Un && next.ins.sub === B.ToInt32, op = this.operationOf(r.ins);
    if (r.b === null) return r.ins.op === Op.Prim && ["floor", "ceil", "trunc", "round"].includes(r.ins.name);
    return op === B.Div ? r.dst!.users.length === 1 && cuts(r.dst!.users[0]) : op !== null && !this.broken.has(r.dst!) && (op <= B.Mul || op === B.Mod || op === B.Min || op === B.Max);
  }

  private isMadeOf(first: Values, likely: Set<Values>): boolean {
    const seen = new Set<Values>([first]);
    for (const v of seen) {
      if (likely.has(v) || v.isInt()) continue;
      if (seen.size > 40 || v.makers.length === 0 || !v.makers.every(r => this.isCopy(r) || this.staysWhole(r))) return false;
      for (const r of v.makers) seen.add(r.a.of).add((r.b ?? r.a).of);
    }
    return true;
  }

  /** It is often beyond what 31 bits hold. */
  private isWide(items: Values): boolean {
    const seen = new Set<Values>([items]);
    for (const v of seen) {
      if (v.makers.length === 0 && v.lo === v.hi && v.size() >= 2 ** 31) return true;
      for (const r of seen.size > 300 ? [] : v.makers) {
        if ((r.ins.op === Op.Bin && r.ins.sub === B.UShr && r.b!.of.hi === 0) || (this.operationOf(r.ins) === B.Pow && v.hi >= 2 ** 31)) return true;
        if (this.operationOf(r.ins) === B.Mod) seen.add(r.b!.of);
        if (this.isCopy(r) || (r.ins.op === Op.Bin && r.ins.sub <= B.Mul)) seen.add(r.a.of).add((r.b ?? r.a).of);
      }
    }
    return false;
  }

  /** About how many instructions are saved if `items` are integers, less those that look whether they are. `onward`: how often they become others of the kind. */
  private gainOf(items: Values, likely: Set<Values>, often: Map<Ins, number>, onward: (to: Values, times: number) => void): number {
    const seen = new Set<Values>([items]), shares = new Map<Values, number>([[items, 1]]), isWide = this.isWide(items);
    const isSum = (r: Rule): boolean => r.dst!.users.some(next => next.dst !== null && this.isCopy(next) && !likely.has(next.dst) && (next.dst === this.origin(r.a.of) || next.dst === this.origin(r.b!.of)));
    const isConverted = (v: Values): boolean => v.isInt() && v.lo < v.hi && !seen.has(v) && !likely.has(this.origin(v));
    let gain = 0;
    for (const r of items.makers) gain += (often.get(r.ins) ?? 0) * (isConverted(r.a.of) ? 1 : this.isMadeOf(r.a.of, likely) || r.a.of.makers.length === 0 ? 0 : -6);
    for (const v of seen) {
      for (const r of v.users) {
        const times = (often.get(r.ins) ?? 0) * shares.get(v)!, other = r.a.of === v ? (r.b?.of ?? null) : r.a.of, op = this.operationOf(r.ins);
        const follow = (to: Values): void => {
          seen.add(to);
          if (!shares.has(to)) shares.set(to, times / to.makers.reduce((all, m) => all + (often.get(m.ins) ?? 0), 1e-9));
        };
        if (r.a.of !== v && r.b?.of !== v) continue;
        if (r.dst !== null && likely.has(r.dst)) onward(r.dst, times);
        else if (r.dst !== null && this.givesInt(r)) gain += (isWide && r.ins.op !== Op.Un ? -4 : 4) * times;
        else if (r.dst !== null && this.isCopy(r) && r.ins.op !== Op.Store) follow(r.dst);
        else if (isWide || (r.dst !== null && (!this.staysWhole(r) || (r.b === null ? v.kind !== Kind.Whole && !seen.has(this.origin(v.makers.at(0)?.a.of ?? v)) : isSum(r))))) gain -= 3 * times;
        else if (other !== null && !this.isMadeOf(other, likely) && !seen.has(other)) gain -= 3 * times;
        else gain += times * (op === B.Mod || op === B.Div ? 6 : other === null ? (r.dst === null ? 4 : 2) : isConverted(other) ? 1 / 2 : op === B.Min || op === B.Max ? 0 : -1), r.dst !== null && follow(r.dst);
      }
    }
    return gain;
  }

  /** What is handed from one to another has to pay as a whole, and each has to be worth it among the others. */
  private keepWhatPays(likely: Set<Values>): void {
    const often = howOften(this.reach);
    for (let size = 0; size !== likely.size; ) {
      const gains = new Map<Values, number>(), saved = new Map<Values, number>(), above = new Map<Values, Values>(), totals = new Map<Values, number>();
      const top = (v: Values): Values => {
        let at = v;
        while (above.has(at)) at = above.get(at)!;
        return at;
      };
      size = likely.size;
      for (const v of likely) {
        gains.set(v, this.gainOf(v, likely, often, (to, times) => {
          if (to !== v) saved.set(v, (saved.get(v) ?? 0) + 6 * times), saved.set(to, (saved.get(to) ?? 0) + 3 * times);
          if (top(to) !== top(v)) above.set(top(to), top(v));
        }));
      }
      const losers = [...likely].filter(v => gains.get(v)! + (saved.get(v) ?? 0) <= 0);
      for (const v of likely) totals.set(top(v), (totals.get(top(v)) ?? 0) + gains.get(v)!);
      for (const v of losers.length > 0 ? losers : [...likely].filter(each => totals.get(top(each))! <= 0)) likely.delete(v);
    }
  }

  private tell(): void {
    const g = this.guesses, endless = this.after(this.infinite);
    const isForced = getenv("DOUGH_MOSTLY") === "all", likely = new Set<Values>();
    if (this.items.size > 0) this.findBroken();
    for (const [guess, v] of this.ofGuesses) {
      guess.isWhole = guess.isNumber && !guess.isPinned && !v.isEmpty() && v.isInt() && v.isWanted;
      if (guess.isNumber && !guess.isPinned && !guess.isWhole && !v.isEmpty() && this.items.has(v) && (isForced || (!this.broken.has(v) && !endless.has(v)))) likely.add(v);
      guess.lo = v.lo >= 0 ? 0 : v.lo < -PLAIN ? -SAFE - 1 : v.lo === -1 ? -1 : 0 - widened(-v.lo, 0);
      guess.hi = v.hi > PLAIN ? SAFE : widened(Math.max(v.hi, 1), 1);
    }
    if (likely.size > 0 && !isForced) this.keepWhatPays(likely);
    for (const [guess, v] of this.ofGuesses) guess.isMostly = likely.has(v);
    this.findMissing();
    if (getenv("DOUGH_GUESSES") === "all") for (const [key, each] of g.places) if (each.root().isNumber) console.error(key + " " + this.describe(this.ofGuess(each)));
    const signed = new Set<string>(), others = new Set<string>(), refused = new Set<string>();
    for (const r of this.rules) {
      const m = r.ins.module ?? r.fn.module, op = this.operationOf(r.ins);
      if (op !== null && !r.isHandedOn && r.ins.dst!.type.kind === TK.F64 && !m.isLib) {
        (r.isExact ? g.exact : g.onDoubles).add(keyOf(m.path, r.ins.pos, op));
        ((op === B.Div && !r.divides) || r.dst!.isSigned || this.read(r.a).isLoHoped || (r.b !== null && this.read(r.b!).isLoHoped) || (op === B.Neg && r.dst!.isHoped) ? signed : g.unsigned).add(keyOf(m.path, r.ins.pos, 0));
        if (op === B.Div) (r.divides && r.isExact && r.dst!.kind === Kind.Whole ? g.divides : others).add(keyOf(m.path, r.ins.pos, op));
        if (op === B.Mod) (this.isOfWord(r) ? g.ofWords : others).add(keyOf(m.path, r.ins.pos, op));
      }
      if (ROUNDING.includes(r.ins.name) && r.dst!.kind !== Kind.Whole) for (const q of this.origin(r.a.of).makers) g.onDoubles.add(keyOf(m.path, q.ins.pos, B.Div));
      if (r.ins.op === Op.Conv && r.dst!.guess?.isWhole === true) {
        g.taken.add(keyOf(m.path, r.ins.pos, 0));
        (r.dst!.isShown && this.read(r.a).isLoHoped ? signed : g.unsigned).add(keyOf(m.path, r.ins.pos, 1));
      }
      if (r.ins.name === "trial" && !this.read(r.a).isInt() && g.onTrial.size < g.onTrial.add(keyOf(m.path, r.ins.pos, 0)).size) g.isBehind = true;
      if (!TAKEN.includes(r.ins.name)) continue;
      if (this.read(r.a).kind !== Kind.Fraction) g.taken.add(keyOf(m.path, r.ins.pos, 0));
      else if (refused.add(keyOf(m.path, r.ins.pos, 0)).size > 0 && !m.isUsual) g.hasFractions = true;
      else if (this.p.guest === null && this.indexes.has(r.ins.dst!)) g.between.add(keyOf(m.path, r.ins.pos, 0));
    }
    for (const key of signed) g.unsigned.delete(key);
    for (const key of others) g.ofWords.delete(key);
    for (const key of others) g.divides.delete(key);
    for (const key of refused) g.taken.delete(key);
    for (const key of g.onDoubles) g.exact.delete(key);
  }

  /** Whether to do it once more */
  run(): boolean {
    this.guesses.forgetTheLook();
    this.findRunsOwn();
    this.disposes = this.reach.fns.some(fn => fn.isDispose && !fn.module.isLib);
    this.choose();
    for (const fn of this.scanned) this.scan(fn);
    for (const fn of this.reach.fns) if (fn.module.origin !== null && this.p.guest !== null) for (const v of [...fn.params, ...fn.vars]) this.escaped.add(v.type);
    if (this.isCast || this.p.guest !== null) for (const t of this.escaped) this.pinInside(t, false, new Set<Type>());
    for (const r of this.rules) if (this.operationOf(r.ins) === B.Div || this.operationOf(r.ins) === B.Pow) r.b!.of.isShown = true;
    for (const [guess, v] of this.ofGuesses) if (guess.isPinned) this.add(v, guess.isNumber ? wild(Kind.Unknown) : new Span(-SAFE, SAFE, Kind.Whole, false));
    this.back(
      v => v.isShown,
      v => void (v.isShown = true),
      (r, u) => !(this.operationOf(r.ins) === B.Mod && u === r.b) && !(r.ins.op === Op.Un && r.ins.sub !== B.Neg) && !(r.ins.op === Op.Bin && r.ins.sub >= B.And && r.ins.sub <= B.UShr),
    );
    for (const r of this.rules) {
      if ((r.doom?.size() ?? Infinity) <= 2 ** 48 || this.operationOf(r.ins) !== B.Mul || !r.fn.module.isUsual || !this.endsAsIndex(r.dst!)) continue;
      r.doom = this.between(0 - 2 ** 48, 2 ** 48);
      r.added = [];
    }
    for (const r of this.rules) if (TAKEN.includes(r.ins.name) && r.fn.module.isUsual && this.p.guest === null && r.ins.dst!.type.hi > 2 ** 32 && this.indexes.has(r.ins.dst!)) this.places.add(r.a.of);
    for (const r of this.rules) if (r.ins.op === Op.Bin && this.scales(r) && r.fn.module.isUsual && this.p.guest === null && this.indexes.has(r.ins.dst!)) this.places.add(r.dst!);
    this.back(
      v => this.places.has(v),
      v => void this.places.add(v),
      r => this.isCopy(r) || this.operationOf(r.ins) === B.Add || this.operationOf(r.ins) === B.Sub || this.scales(r),
    );
    for (const r of this.rules) {
      if ((r.doom?.size() ?? Infinity) <= 2 ** 48 || this.operationOf(r.ins) !== B.Mul || !r.fn.module.isUsual || !this.places.has(r.dst!) || r.dst!.isShown || this.comesBack(r) || ((this.isUntriedSquare(r) || !this.isOfCounters(r)) && this.isMeasured(r.dst!))) continue;
      r.doom = this.between(0 - 2 ** 48, 2 ** 48);
      r.added = [];
    }
    for (const r of this.rules) this.queue(r);
    for (let r = this.work.pop(); r !== undefined; r = this.work.pop()) {
      r.isQueued = false;
      this.apply(r);
    }
    this.findWanted();
    this.makeRoom();
    this.tell();
    return this.p.guest === null && !this.guesses.isTimid && getenv("DOUGH_SUPPOSE") !== "0" && this.suppose();
  }
}
