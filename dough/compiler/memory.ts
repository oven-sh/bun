"use dough";
import { Ins, VK, Var } from "./ir.ts";
import { Abs } from "./residual.ts";
import { MARKED, Stages } from "./stages.ts";
import { Field, TK, Type } from "./types.ts";

let MOST: int = 100;

export function rememberAtMost(n: int): void {
  MOST = n;
}

function keepIf<T>(list: T[], keep: (x: T) => boolean): void {
  let n = 0;
  while (n < list.length && keep(list[n])) n++;
  for (let i = n + 1; i < list.length; i++) if (keep(list[i])) list[n++] = list[i];
  list.length = n;
}

export class Mark {
  constructor(
    readonly origin: Var,
    readonly low: number,
    readonly high: number,
    /** It only holds if the object has kept to its stages. */
    readonly isDoubtful: boolean,
  ) {}
}

export const ANY_INDEX = 2147483647;

/** Variables start as `undefined`, or with a symbol. */
function hasBeenSet(t: Type): boolean {
  if (t.kind === TK.Union) return t.members.every(hasBeenSet);
  return t.isNumber() || t.kind === TK.Bool || t.kind === TK.Str || (t.kind === TK.Class && t.cls!.name !== "JSSymbol" && t.cls!.name !== "Uninitialized");
}

/** The value of a field, or of an element of the array in it. */
export class Loaded {
  constructor(
    readonly origin: Var,
    /** Null for a global variable. */
    readonly field: Field | null,
    readonly index: int,
    readonly value: Abs,
    readonly isStable: boolean,
    /** What has the index, if it is `ANY_INDEX`. */
    readonly by: Var | null = null,
  ) {}

  /** It is a variable that is assigned once. */
  isSetOnce = false;

  lasts(): boolean {
    return this.isStable || (this.isSetOnce && hasBeenSet(this.value.v.type));
  }

  isAt(origin: Var, field: Field | null, index: int, by: Var | null): boolean {
    return this.origin === origin && this.field === field && this.index === index && this.by === by;
  }

  isWhere(other: Loaded): boolean {
    return this.isAt(other.origin, other.field, other.index, other.by);
  }

  with(value: Abs): Loaded {
    const l = new Loaded(this.origin, this.field, this.index, value, this.isStable, this.by);
    l.isSetOnce = this.isSetOnce;
    return l;
  }
}

/** As `final` of a string. What has grown on has left no room for another string. */
export const GROWS = 1;
export const HAS_GROWN = 2;
export const IS_BETWEEN = 3;

/** An object that nothing outside the copy has seen, and that need not be made until something does. */
export class Unmade {
  /** The fields, then the elements of the tail or of the list. Null for what has not been set. */
  readonly parts: (Abs | null)[];

  constructor(
    /** Stands for it. */
    readonly v: Var,
    readonly made: Ins,
    /** The instruction of the program that it is made for. */
    readonly site: string,
    readonly size: Abs | null,
    parts: (Abs | null)[],
    readonly stage: int,
    readonly final: int,
  ) {
    this.parts = parts.slice();
  }

  /** The same by the names that objects had before */
  was: Unmade | null = null;

  /** It is a string, and the parts are what it is the sum of. */
  isSum(): boolean {
    return this.v.type.kind === TK.Str;
  }

  /** Its parts are what the function takes that makes it. */
  isCall(): boolean {
    return this.isSum() && this.final !== 0;
  }

  typeOf(part: int): Type {
    if (this.isCall()) return this.made.fn!.params[part].type;
    if (this.isSum()) return this.parts[part]!.v.type;
    const cls = this.v.type.cls!;
    return part < cls.fields.length ? cls.fields[part].type : (cls.tail ?? this.list()!).type.elem!;
  }

  /** The field whose elements are among the parts. */
  list(): Field | null {
    const cls = this.v.type.cls!;
    return cls.tail !== null ? null : (cls.fields.find(f => f.type.kind === TK.Array && this.parts[f.index] !== null) ?? null);
  }

  /** The field whose list is empty, where the parts are those of the tail. */
  emptyList(): Field | null {
    const cls = this.v.type.cls!;
    return cls.tail === null ? null : (cls.fields.find(f => f.type.kind === TK.Array && this.parts[f.index] !== null) ?? null);
  }

  isLike(other: Unmade): boolean {
    return this.v.type === other.v.type && this.stage === other.stage && this.final === other.final && this.parts.length === other.parts.length && (this.isSum() || this.list() === other.list());
  }

  count(): int {
    return this.parts.length - this.v.type.cls!.fields.length;
  }

  with(i: int, value: Abs): Unmade {
    const changed = this.at(this.stage);
    if (i === changed.parts.length) changed.parts.push(value);
    else changed.parts[i] = value;
    return changed;
  }

  withoutLast(): Unmade {
    const changed = this.at(this.stage);
    changed.parts.pop();
    return changed;
  }

  at(stage: int): Unmade {
    return new Unmade(this.v, this.made, this.site, this.size, this.parts, stage, this.final);
  }
}

/** What is known of the heap. */
/** Whether there is a way out for a copy that finds that objects have left their stages. */
export const trust = { inStages: true };

export const time: { now: int; ofLoop: int } = { now: 0, ofLoop: 0 };

export class Memory {
  marks: Mark[] = [];
  loaded: Loaded[] = [];
  unmade: Unmade[] = [];
  /** What stood for an object, then the object. */
  made: Var[] = [];
  /** What stands for a value that never changes, then the value. */
  fetched: Var[] = [];
  /** A value, then the variable that has it with the best type. */
  typed: Var[] = [];
  /** The bits that `isClear` has found to be so. */
  clear: int = 0;
  /** When that has last been forgotten */
  upsetAt: int = ++time.now;
  calledAt: int = 0;
  /** Where the frame says that the function is. */
  position: number = -1;
  /** How much has had to be forgotten on the way here. */
  losses = 0;
  hasFrame = false;
  isInnermost = false;
  /** The function that runs in place has done nothing that its caller could notice. */
  isUntouched = false;

  /** For as long as they are being asked for together */
  keepsMarks = false;

  copy(): Memory {
    const m = new Memory();
    m.marks = this.marks.slice();
    m.loaded = this.loaded.slice();
    m.unmade = this.unmade.slice();
    m.made = this.made.slice();
    m.fetched = this.fetched.slice();
    m.typed = this.typed.slice();
    m.losses = this.losses;
    m.clear = this.clear;
    m.upsetAt = this.upsetAt;
    m.calledAt = this.calledAt;
    m.position = this.position;
    m.hasFrame = this.hasFrame;
    m.isInnermost = this.isInnermost;
    m.isUntouched = this.isUntouched;
    return m;
  }

  /** What was known `before` and still holds. */
  leftOf(before: Memory): Memory {
    const m = new Memory();
    m.unmade = before.unmade.filter(u => this.unmade.includes(u));
    m.marks = before.marks.filter(k => this.marks.includes(k));
    m.loaded = before.loaded.filter(l => l.isStable || this.loaded.includes(l));
    m.losses = this.losses + this.loaded.length - m.loaded.length;
    m.clear = before.clear & this.clear;
    m.upsetAt = this.upsetAt;
    m.calledAt = this.calledAt;
    m.isUntouched = before.isUntouched && this.isUntouched;
    return m;
  }

  objects(): Memory {
    const m = new Memory();
    m.unmade = this.unmade.slice();
    m.isUntouched = false;
    return m;
  }

  /** Tells it from whatever else may be left of `before`. */
  nameIn(before: Memory): string {
    const unmade = before.unmade.map(u => Number(this.unmade.includes(u))).join("");
    const marks = before.marks.map(k => Number(this.marks.includes(k))).join("");
    return unmade + marks + before.loaded.map(l => Number(this.loaded.includes(l))).join("") + this.clear + this.isUntouched;
  }

  unmadeAs(v: Var): Unmade | null {
    return this.unmade.find(u => u.v === v) ?? null;
  }

  madeFor(v: Var): Var | null {
    for (let i = 0; i < this.made.length; i += 2) if (this.made[i] === v) return this.made[i + 1];
    return null;
  }

  knows(v: Var): boolean {
    return this.unmadeAs(v) !== null || this.madeFor(v) !== null;
  }

  /** With other names for objects that are not made. */
  renamed(names: Map<Var, Abs>): Memory {
    const m = this.copy();
    m.unmade = this.unmade.map(u => new Unmade(names.get(u.v)?.v ?? u.v, u.made, u.site, u.size, u.parts.map(part => part?.renamed(names) ?? null), u.stage, u.final));
    for (let i = 0; i < m.unmade.length; i++) m.unmade[i].was = this.unmade[i];
    const given = [...names.values()].map(a => a.v);
    m.marks = this.marks.filter(k => !given.includes(k.origin)).map(k => new Mark(names.get(k.origin)?.v ?? k.origin, k.low, k.high, k.isDoubtful));
    return m;
  }

  fetchedFor(v: Var): Var | null {
    for (let i = 0; i < this.fetched.length; i += 2) if (this.fetched[i] === v) return this.fetched[i + 1];
    return null;
  }

  typedFor(origin: Var): Var | null {
    for (let i = 0; i < this.typed.length; i += 2) if (this.typed[i] === origin) return this.typed[i + 1];
    return null;
  }

  forgetTyped(isLost: (origin: Var) => boolean): void {
    for (let i = this.typed.length - 2; i >= 0; i -= 2) if (isLost(this.typed[i])) this.typed.splice(i, 2);
  }

  update(u: Unmade): void {
    this.unmade[this.unmade.findIndex(old => old.v === u.v)] = u;
  }

  /** Forgets the objects that `roots` do not lead to. */
  /** That are not made yet, or have been made late. */
  hasObjects(): boolean {
    return this.unmade.length + this.made.length > 0;
  }

  prune(roots: (Abs | null)[], isKept: (v: Var) => boolean): void {
    const reached = this.reachedFrom([...roots, ...this.unmade.filter(u => isKept(u.v)).map(u => new Abs(u.v))]);
    for (const a of roots) if (a !== null && this.madeFor(a.origin) !== null) reached.add(a.origin);
    this.forgetOthers(reached, isKept);
  }

  reachedFrom(roots: (Abs | null)[]): Set<Var> {
    const reached = new Set<Var>();
    const work = roots.slice();
    while (work.length > 0) {
      const a = work.pop() ?? null;
      if (a === null || reached.has(a.v)) continue;
      reached.add(a.v);
      for (const part of this.unmadeAs(a.v)?.parts.slice() ?? []) work.push(part);
    }
    return reached;
  }

  private forgetOthers(reached: Set<Var>, isKept: (v: Var) => boolean): void {
    this.unmade = this.unmade.filter(u => reached.has(u.v));
    for (let i = this.made.length - 2; i >= 0; i -= 2) {
      const v = this.made[i];
      if (reached.has(v) || isKept(v)) continue;
      this.made.splice(i, 2);
      this.loaded = this.loaded.filter(l => l.value.v !== v && l.value.lore.tailOf !== v);
    }
  }

  forgetMarks(stages: Stages | null): void {
    if (this.marks.length > 0) this.marks = this.marks.filter(m => m.low >= MARKED).map(m => this.later(m, stages!, true)).filter(m => stages!.bitsOf((m.low - MARKED) as int, (m.high - MARKED) as int) !== 0);
    this.clear = 0;
    this.calledAt = this.upsetAt = ++time.now;
  }

  later(m: Mark, stages: Stages, isDoubtful: boolean): Mark {
    return new Mark(m.origin, m.low, MARKED + stages.closed((m.low - MARKED) as int, (m.high - MARKED) as int).high, isDoubtful);
  }

  /** The object has gone on to `stage`. */
  advanced(origin: Var, stage: int, stages: Stages): void {
    this.marks = this.marks.map(m => (m.low >= MARKED && this.mayBeSame(m.origin, origin) ? this.later(m, stages, m.isDoubtful) : m));
    this.mark(origin, MARKED + stage, MARKED + stage);
  }

  markOf(origin: Var): Mark | null {
    const u = this.unmadeAs(origin);
    if (u !== null && u.stage !== 0) return new Mark(origin, MARKED + u.stage, MARKED + u.stage, false);
    return this.marks.find(m => m.origin === origin && (trust.inStages || !m.isDoubtful)) ?? null;
  }

  mark(origin: Var, low: number, high: number, isDoubtful: boolean = false): void {
    keepIf(this.marks, m => m.origin !== origin);
    if (this.marks.length >= MOST && !this.keepsMarks) this.marks.shift();
    this.marks.push(new Mark(origin, low, high, isDoubtful));
  }

  private mayBeSame(a: Var, b: Var): boolean {
    const x = this.markOf(a);
    const y = this.markOf(b);
    if (this.unmadeAs(a) !== null) return false;
    return x === null || y === null || (x.low <= y.high && y.low <= x.high);
  }

  /** `isAlone`: nothing else refers to the object. */
  remark(origin: Var, now: Mark | null, isAlone: boolean): void {
    this.marks = this.marks.filter(m => m.origin !== origin && (isAlone || m.low >= MARKED || !this.mayBeSame(m.origin, origin)));
    if (now !== null) this.mark(origin, now.low, now.high);
  }

  find(origin: Var, field: Field | null, index: int, by: Var | null = null): Abs | null {
    return this.loaded.find(l => l.isAt(origin, field, index, by))?.value ?? null;
  }

  again(l: Loaded): Abs | null {
    return this.find(l.origin, l.field, l.index, l.by);
  }

  note(l: Loaded): void {
    if (this.loaded.length >= MOST) this.loaded.splice(Math.max(this.loaded.findIndex(each => !each.isStable), 0), 1);
    this.loaded.push(l);
  }

  /** It is in a list, and the field that has led to the owner of the list leads there from it as well. */
  leadsBack(origin: Var): void {
    const listed = this.loaded.find(l => l.index >= 0 && l.value.origin === origin);
    const way = this.loaded.find(l => l.index < 0 && l.value.origin === listed?.origin && l.origin.type === origin.type);
    if (way !== undefined && this.find(origin, way.field, way.index) === null) this.note(new Loaded(origin, way.field, way.index, way.value, false));
  }

  replace(old: Var, now: Abs): void {
    for (let i = 0; i < this.loaded.length; i++) {
      const l = this.loaded[i];
      if (l.value.v === old) this.loaded[i] = l.with(now);
    }
  }

  forget(isLost: (l: Loaded) => boolean): void {
    const before = this.loaded.length;
    keepIf(this.loaded, l => l.lasts() || !isLost(l));
    this.losses += before - this.loaded.length;
  }

  /** The variable has another value. */
  assigned(origin: Var): void {
    this.forgetTyped(v => v === origin);
    keepIf(this.loaded, l => l.origin !== origin && l.by !== origin);
    keepIf(this.marks, m => m.origin !== origin);
  }

  stored(origin: Var, field: Field, index: int, isAlone: boolean): void {
    this.forget(l => l.field === field && l.index === index && (l.origin === origin || (!isAlone && this.mayBeSame(l.origin, origin))));
  }
}
