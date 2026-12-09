"use dough";
import { check, getenv } from "dough";
import { breathe } from "./breath.ts";
import { Certifier } from "./certify.ts";
import { lap } from "./clock.ts";
import { instruction } from "./dump.ts";
import { Ids } from "./effects.ts";
import { leastProduct, leastSum, mostProduct, mostSum } from "./exprs.ts";
import { countDefinitions } from "./inline.ts";
import { insist } from "./insist.ts";
import { B, Block, Diag, Fn, Ins, NO_CHECK, Op, PK, Place, Proj, VK, Var } from "./ir.ts";
import { mayGetStuck } from "./jam.ts";
import { Paths, SIZE, Step, VALUE } from "./paths.ts";
import { Program } from "./program.ts";
import { only } from "./prune.ts";
import { isRoot, startsThreads } from "./racing.ts";
import { Reach } from "./reach.ts";
import { Certificate } from "./recall.ts";
import { ClassInfo, Field, LIMIT, Slot, TK, Type } from "./types.ts";
import { apply, Edit, inParallel, summaryOf } from "./verdict.ts";
import { Order } from "./verify.ts";

/** What a function may overwrite, by the last step of the place. */
export class Writes {
  readonly keys = new Ids();
  /** `2 * id` of a type of array whose length changes, one more if an element is assigned. */
  readonly arrays = new Ids();
  structs = false;
  variables = false;
  /** What other threads have written can be seen from then on. */
  meets = false;
  /** Their types. */
  readonly wholes = new Ids();
  /** The types of the arrays and boxes in the heap that change, also in what is new: if a cell was freed too early, it is someone else's too. */
  readonly owners = new Ids();

  copy(): Writes {
    const w = new Writes();
    w.addAll(this);
    return w;
  }

  /** What was last found to have all of this, and how often this had grown by then. */
  private whole: Writes | null = null;
  private changes = 0;

  isPartOf(other: Writes): boolean {
    if ((this.structs && !other.structs) || (this.variables && !other.variables)) return false;
    const changes = this.wholes.changes + this.owners.changes + this.keys.changes + this.arrays.changes;
    if (other === this || (other === this.whole && changes === this.changes)) return true;
    if (!(other.wholes.hasAll(this.wholes) && other.owners.hasAll(this.owners) && other.keys.hasAll(this.keys) && other.arrays.hasAll(this.arrays))) return false;
    this.whole = other;
    this.changes = changes;
    return true;
  }

  /** With other `numbers` for the types, of which those with -1 are left out, as are all other keys. */
  within(numbers: Int32Array, keys: Set<int>): Writes {
    const w = new Writes();
    w.structs = this.structs;
    w.variables = this.variables;
    this.keys.each(key => void (keys.has(key) && w.keys.add(key)));
    this.arrays.each(n => void (numbers[n >> 1] >= 0 && w.arrays.add(numbers[n >> 1] * 2 + (n & 1))));
    this.wholes.each(n => void (numbers[n] >= 0 && w.wholes.add(numbers[n])));
    this.owners.each(n => void (numbers[n] >= 0 && w.owners.add(numbers[n])));
    for (const ids of [w.keys, w.arrays, w.wholes, w.owners]) ids.shrink();
    return w;
  }

  spelled(): string {
    return [this.structs, this.variables].join() + [this.keys, this.arrays, this.wholes, this.owners].map(ids => ids.spelled()).join(";");
  }

  /** True if that is more than before. */
  addAll(other: Writes): boolean {
    const isMore = (other.structs && !this.structs) || (other.variables && !this.variables) || (other.meets && !this.meets);
    this.meets ||= other.meets;
    this.structs ||= other.structs;
    this.variables ||= other.variables;
    return [this.wholes.addAll(other.wholes), this.owners.addAll(other.owners), this.keys.addAll(other.keys), this.arrays.addAll(other.arrays), isMore].includes(true);
  }
}

/** A value in memory, or a length. */
export class Cell {
  readonly vars: Var[] = [];
  readonly keys: int[] = [];
  readonly arrays: int[] = [];
  inStruct = false;
  isVariable = false;
  /** If it can only change with `base`: its value. */
  constant: Var | null = null;
  /**
   * False if it is in the heap. If the cell is freed too early, it becomes 0 or what the next owner makes of it. A name that the program does not
   * compute then stands for the room that there is, and what is loaded is at most that.
   */
  isExact = false;
  /** For the length of a buffer whose address is loaded again: the types of the arrays and boxes in the heap that lead to it. */
  readonly owners: int[] = [];

  get isHeader(): boolean {
    return this.owners.length > 0;
  }

  constructor(
    readonly base: Var,
    readonly inLocal: boolean,
    /** The length of an object is that of its tail. */
    readonly place: Place,
    readonly steps: int,
    readonly isLength: boolean,
  ) {}
}

/** Something else can lead to the same elements. */
export function isAliased(p: Program, t: Type): boolean {
  return t.kind === TK.Slice || (t.kind === TK.Typed && (p.guest !== null || (p.sharesBytes && t.name === "Uint8Array")));
}

function goesThroughView(p: Program, place: Place, steps: int): boolean {
  for (let i = 0; i < steps; i++) if (isAliased(p, place.projs[i].from)) return true;
  return false;
}

class Range implements Value {
  constructor(
    readonly v: Var,
    readonly lo: number,
    readonly hi: number,
  ) {}
}

/** `a - b <= c`, or as an alias `a = b + c`. */
export class Difference implements Value {
  constructor(
    readonly a: Var,
    readonly b: Var,
    readonly c: number,
  ) {}
}

class Held implements Value {
  constructor(
    readonly cell: Cell,
    readonly v: Var,
  ) {}
}

class Known implements Value {
  constructor(
    readonly v: Var,
    readonly type: Type,
  ) {}
}

const MOST = 32;
/** No difference is kept that is larger, so that sums of a few are exact. */
const FAR = 2 ** 49;
/** More than a few lengths come to. */
const WIDE = 2 ** 50;

function keepIf<T>(list: T[], keep: (x: T) => boolean): void {
  let n = 0;
  while (n < list.length && keep(list[n])) n++;
  for (let i = n + 1; i < list.length; i++) if (keep(list[i])) list[n++] = list[i];
  list.length = n;
}

function addBounded<T>(most: int, list: T[], x: Own<T>): void {
  if (list.length >= most) list.shift();
  list.push(x);
}

export function dropsSign(ins: Ins, al: number, ah: number, bl: number, bh: number): boolean {
  if (ins.negates) return bl <= 0 && bh >= 0;
  if (ins.sub === B.Mul) return (al <= 0 && ah >= 0 && bl < 0) || (bl <= 0 && bh >= 0 && al < 0);
  if (ins.sub === B.Mod) return al < 0 && (al !== ah || bl !== bh || al % bl === 0);
  if (ins.sub === B.IDiv) return (al < 0 && Math.min(ah, -1) > -bh) || (ah >= 0 && Math.max(al, 0) < -bl);
  return ins.sub === B.FloorDiv && al <= 0 && ah >= 0 && bl < 0;
}

export class State {
  ranges: Range[] = [];
  below: Difference[] = [];
  aliases: Difference[] = [];
  held: Held[] = [];
  known: Known[] = [];
  visits: int = 0;
  dirty = true;

  assign(s: State): void {
    this.ranges = s.ranges.slice();
    this.below = s.below.slice();
    this.aliases = s.aliases.slice();
    this.held = s.held.slice();
    this.known = s.known.slice();
  }
}

/** The types say as much as `a - b <= c`. */
function isIdle(a: Var, b: Var, c: number): boolean {
  return mostSum(a.type.hi, -b.type.lo) <= c;
}

class Exit {
  constructor(
    readonly to: Block,
    readonly state: State,
  ) {}
}

class Prover {
  private readonly cells: (Cell | null)[] = [];
  private readonly paths = new Paths();
  readonly said = new Certificate();
  /** By the id of a variable that is set once: what holds wherever it is used. */
  private readonly lo: number[] = [];
  private readonly hi: number[] = [];
  private readonly base: (Var | null)[] = [];
  private readonly offset: number[] = [];
  /** Links a variable to the names of what can only change with it. */
  private readonly nextConstant: (Var | null)[] = [];
  /** How far above the variable that question number `aboveFor` is about. */
  private readonly above: number[] = [];
  private readonly aboveFor: int[] = [];
  private asked: int = 0;
  /** What is not noted for this state is not mentioned in it. */
  private readonly notedFor: int[] = [];
  private constantsFor: int = 0;
  private states: int = 1;
  /** What the function starts with. What relates these is the last to be given up for lack of room. */
  private readonly early = new Set<Var>();
  private most = MOST;
  /** An inner loop of up to so many blocks is looked at afresh in each round. */
  private small = 40;
  private s = new State();
  private final = false;
  /** This is the last time through the block. */
  private claims = false;
  /** In place of loads. */
  private readonly reused: Var[] = [];
  private unreachable = false;
  private loop: Block | null = null;
  private readonly exits: Exit[] = [];
  /** What `resolve` found. */
  private off: number = 0;

  constructor(
    readonly all: Facts,
    readonly fn: Fn,
    readonly order: Order,
    /** No one has written it. Its loops are many, and one in the other. */
    readonly isTangled: boolean,
    /** After so many blocks it is content with less. */
    private patience: number,
  ) {}

  // ── questions ──

  private note(v: Var): Var {
    if (v.kind < VK.Global) this.notedFor[v.id] = this.states;
    else this.constantsFor = this.states;
    return v;
  }

  private noteAll(s: State): void {
    for (const r of s.ranges) this.note(r.v);
    for (const d of s.below) this.noteBoth(d);
    for (const d of s.aliases) this.noteBoth(d);
    for (const h of s.held) this.noteHeld(h);
    for (const k of s.known) this.note(k.v);
  }

  private noteBoth(d: Difference): void {
    this.note(d.a);
    this.note(d.b);
  }

  private noteHeld(h: Held): void {
    if (h.v.kind < VK.Global) this.note(h.v);
    for (const v of h.cell.vars) if (v.kind < VK.Global) this.note(v);
  }

  private isNew(v: Var): boolean {
    return v.kind < VK.Global ? this.notedFor[v.id] !== this.states : v.kind === VK.Const && this.constantsFor !== this.states;
  }

  private turnTo(s: State): void {
    this.s = s;
    this.states++;
    this.noteAll(s);
  }

  private resolve(v: Var): Var {
    let at = v;
    let off: number = 0;
    for (;;) {
      const b = at.kind === VK.Const ? null : this.base[at.id];
      if (b === null) break;
      off += this.offset[at.id];
      at = b;
    }
    this.off = off;
    if (this.isNew(at)) return at;
    for (const d of this.s.aliases) {
      if (d.a !== at) continue;
      off += d.c;
      at = d.b;
      break;
    }
    this.off = off;
    return at;
  }

  private loOfBase(v: Var): number {
    if (v.kind === VK.Const) return v.num;
    if (!this.isNew(v)) for (const r of this.s.ranges) if (r.v === v) return r.lo;
    return this.lo[v.id];
  }

  private hiOfBase(v: Var): number {
    if (v.kind === VK.Const) return v.num;
    if (!this.isNew(v)) for (const r of this.s.ranges) if (r.v === v) return r.hi;
    return this.hi[v.id];
  }

  private loOf(v: Var): number {
    const b = this.resolve(v);
    let lo = this.loOfBase(b);
    if (!this.isNew(b)) for (const d of this.s.below) if (d.b === b) lo = Math.max(lo, leastSum(this.loOfBase(d.a), -d.c));
    return Math.max(leastSum(lo, this.off), v.type.lo);
  }

  private hiOf(v: Var): number {
    const b = this.resolve(v);
    let hi = this.hiOfBase(b);
    if (!this.isNew(b)) for (const d of this.s.below) if (d.a === b) hi = Math.min(hi, mostSum(this.hiOfBase(d.b), d.c));
    return Math.min(mostSum(hi, this.off), v.type.hi);
  }

  private gapOfBases(a: Var, b: Var): number {
    if (a === b) return 0;
    let best = mostSum(this.hiOfBase(a), -this.loOfBase(b));
    if (this.isNew(a) || this.isNew(b)) return best;
    const asked = ++this.asked;
    for (const d of this.s.below) {
      if (d.a !== a) continue;
      if (d.b === b) best = Math.min(best, d.c);
      if (d.b.kind === VK.Const) continue;
      this.above[d.b.id] = this.aboveFor[d.b.id] === asked ? Math.min(this.above[d.b.id], d.c) : d.c;
      this.aboveFor[d.b.id] = asked;
    }
    for (const e of this.s.below) if (e.b === b && e.a.kind !== VK.Const && this.aboveFor[e.a.id] === asked) best = Math.min(best, this.above[e.a.id] + e.c);
    return best;
  }

  /** The least `c` that is known for `a - b <= c`. */
  private gap(a: Var, b: Var): number {
    const x = this.resolve(a);
    const dx = this.off;
    const y = this.resolve(b);
    return mostSum(this.gapOfBases(x, y), dx - this.off);
  }

  // ── what is learned ──

  private narrowBase(v: Var, lo: number, hi: number): void {
    const l = Math.max(lo, this.loOfBase(v));
    const h = Math.min(hi, this.hiOfBase(v));
    if (l > h) this.unreachable = true;
    if (v.kind === VK.Const || (l === this.loOfBase(v) && h === this.hiOfBase(v))) return;
    keepIf(this.s.ranges, r => r.v !== v);
    addBounded(this.most, this.s.ranges, new Range(this.note(v), l, h));
  }

  private narrow(v: Var, lo: number, hi: number): void {
    const b = this.resolve(v);
    this.narrowBase(b, leastSum(lo, -this.off), mostSum(hi, -this.off));
  }

  private learn(a: Var, b: Var, c: number): void {
    const x = this.resolve(a);
    const dx = this.off;
    const y = this.resolve(b);
    const k = mostSum(c, this.off - dx);
    if (x === y) {
      if (k < 0) this.unreachable = true;
      return;
    }
    this.narrowBase(x, -Infinity, mostSum(this.hiOfBase(y), k));
    this.narrowBase(y, leastSum(this.loOfBase(x), -k), Infinity);
    if (x.kind === VK.Const || y.kind === VK.Const || Math.abs(k) > FAR) return;
    if (this.s.below.some(d => d.a === x && d.b === y && d.c <= k)) return;
    for (const d of this.s.below.filter(e => e.a === y && e.b !== x)) {
      if (!this.s.below.some(e => e.a === x && e.b === d.b && e.c <= k + d.c)) this.addBelow(x, d.b, k + d.c);
    }
    this.addBelow(x, y, k);
    for (const d of this.s.below) {
      if (d.b === x) this.narrowBase(d.a, -Infinity, mostSum(this.hiOfBase(x), d.c));
      if (d.a === y) this.narrowBase(d.b, leastSum(this.loOfBase(y), -d.c), Infinity);
    }
  }

  private addBelow(a: Var, b: Var, c: number): void {
    if (Math.abs(c) > FAR || isIdle(a, b, c)) return;
    const below = this.s.below;
    keepIf(below, d => d.a !== a || d.b !== b);
    if (below.length >= this.most) below.splice(this.leastNeeded(), 1);
    below.push(new Difference(this.note(a), this.note(b), c));
  }

  /** What the ranges say as well, or else the oldest. What holds between values that a loop does not change is needed in the next round. */
  private leastNeeded(): int {
    const below = this.s.below;
    const idle = below.findIndex(d => mostSum(this.hiOfBase(d.a), -this.loOfBase(d.b)) <= d.c);
    if (idle >= 0) return idle;
    const lasts = (v: Var): boolean => this.early.has(v) || (this.loop !== null && v.defs <= 1 && !this.isSetInside(v, this.loop));
    const passing = below.findIndex(d => !lasts(d.a) || !lasts(d.b));
    return Math.max(passing, 0);
  }

  /** `v` is about to get another value. */
  private forget(v: Var): void {
    const s = this.s;
    if (!v.isGhost) for (let g = this.nextConstant[v.id]; g !== null; g = this.nextConstant[g.id]) this.forget(g);
    if (this.isNew(v)) return;
    const heir = s.aliases.find(d => d.b === v);
    if (heir !== undefined) this.rename(v, heir.a, heir.c);
    if (s.ranges.length > 0) keepIf(s.ranges, r => r.v !== v);
    if (s.below.length > 0) this.bypass(v);
    if (s.aliases.length > 0) keepIf(s.aliases, d => d.a !== v);
    if (s.held.length > 0) keepIf(s.held, h => h.v !== v && !h.cell.vars.includes(v));
    if (s.known.length > 0) keepIf(s.known, k => k.v !== v);
  }

  /** Keeps what follows from the differences that mention `v`. */
  private bypass(v: Var): void {
    const below = this.s.below;
    if (!below.some(d => d.a === v || d.b === v)) return;
    const under = below.filter(d => d.b === v);
    const over = below.filter(d => d.a === v);
    keepIf(below, d => d.a !== v && d.b !== v);
    for (const d of under) {
      for (const e of over) {
        if (d.a !== e.b && !below.some(o => o.a === d.a && o.b === e.b && o.c <= d.c + e.c)) this.addBelow(d.a, e.b, d.c + e.c);
      }
    }
  }

  /** What is known of `from` is said of `to`, which is `from + c`. */
  private rename(from: Var, to: Var, c: number): void {
    const s = this.s;
    const lo = leastSum(this.loOfBase(from), c);
    const hi = mostSum(this.hiOfBase(from), c);
    keepIf(s.ranges, r => r.v !== from);
    addBounded(this.most, s.ranges, new Range(this.note(to), lo, hi));
    for (let i = 0; i < s.below.length; i++) {
      const d = s.below[i];
      if (d.a === from) s.below[i] = new Difference(to, d.b, d.c + c);
      else if (d.b === from) s.below[i] = new Difference(d.a, to, d.c - c);
    }
    keepIf(s.below, d => Math.abs(d.c) <= FAR);
    keepIf(s.aliases, d => d.a !== to);
    for (let i = 0; i < s.aliases.length; i++) {
      const d = s.aliases[i];
      if (d.b === from) s.aliases[i] = new Difference(d.a, to, d.c - c);
    }
    keepIf(s.aliases, d => Math.abs(d.c) <= FAR);
  }

  private define(dst: Var, lo: number, hi: number): void {
    this.forget(dst);
    const l = Math.max(lo, dst.type.lo);
    const h = Math.min(hi, dst.type.hi);
    if (l > dst.type.lo || h < dst.type.hi) addBounded(this.most, this.s.ranges, new Range(this.note(dst), l, h));
  }

  /** `dst` becomes `a + c`. `always`: whatever else is known. */
  private defineAs(dst: Var, a: Var, c: number, always: boolean): void {
    if (dst.addressed) return this.forget(dst);
    const from = this.resolve(a);
    const off = this.off + c;
    if (Math.abs(c) > FAR || Math.abs(off) > FAR) {
      this.define(dst, leastSum(this.loOf(a), c), mostSum(this.hiOf(a), c));
    } else if (from === dst && !this.s.aliases.some(d => d.b === dst && this.early.has(d.a))) {
      keepIf(this.s.held, h => h.v !== dst && !h.cell.vars.includes(dst));
      this.rename(dst, dst, off);
    } else if (always && dst.defs === 1 && a.defs === 1 && !a.addressed) {
      this.forget(dst);
      this.base[dst.id] = a;
      this.offset[dst.id] = c;
    } else if (from.kind === VK.Const || from.addressed) {
      this.define(dst, leastSum(this.loOfBase(from), off), mostSum(this.hiOfBase(from), off));
    } else if (dst.defs === 1) {
      this.forget(dst);
      addBounded(this.most, this.s.aliases, new Difference(this.note(dst), this.note(from), off));
    } else {
      this.forget(dst);
      const now = this.resolve(a);
      const shift = this.off + c;
      this.define(dst, leastSum(this.loOfBase(now), shift), mostSum(this.hiOfBase(now), shift));
      for (const d of this.s.below.slice()) {
        if (d.a === now) this.addBelow(dst, d.b, d.c + shift);
        else if (d.b === now) this.addBelow(d.a, dst, d.c - shift);
      }
      this.addBelow(dst, now, shift);
      this.addBelow(now, dst, -shift);
    }
  }

  // ── memory ──

  /** The first variable in a chain of copies. */
  private source(v: Var): Var {
    let at = v;
    while (at.defs === 1 && at.def !== null && (at.def.op === Op.Mov || at.def.op === Op.Conv || at.def.name === "atLeast")) {
      const from = at.def.a ?? at.def.args[0];
      if (from.defs !== 1) break;
      const isUnboxed = from.type.kind === TK.Any && at.type.isCell();
      if (!(from.type.isCell() || from.type.kind === TK.Union || from.type.kind === at.type.kind || isUnboxed) || !this.all.p.types.isCopy(from.type)) break;
      at = from;
    }
    return at;
  }

  private cellAt(key: int): Cell | null {
    while (this.cells.length <= key) this.cells.push(null);
    return this.cells[key];
  }

  /** The first `steps` steps of `place`. */
  private cellOf(place: Place, steps: int, length: boolean): Cell {
    let base = this.source(place.base);
    const tail = base.def !== null && base.defs === 1 && base.def.name === "tail" ? base.def : null;
    const paths = this.paths;
    let key = length ? SIZE : VALUE;
    let isNamed = false;
    let lasting = place.base.type.kind === TK.Fixed || (!place.deref && place.base.type.kind === TK.Slice);
    if (tail !== null && steps === 0) {
      base = this.source(tail.args[0]);
      const same = tail.ty!.cls!.tailLength;
      key = same === null ? paths.after(SIZE, Step.Tail, 0) : paths.after(paths.after(VALUE, Step.Variable, base.id), Step.Field, same.key);
      isNamed = same !== null;
    }
    const hasForms = base.type.kind >= TK.Union && place.base.type.kind !== TK.Class;
    if (hasForms) key = paths.after(key, Step.Type, place.base.type.id);
    if (hasForms || !isNamed) key = base.kind === VK.Const ? paths.afterText(key, base.str) : paths.after(key, base.kind === VK.Global ? Step.Global : Step.Variable, base.id);
    for (let i = 0; i < steps; i++) {
      const s = place.projs[i];
      if (s.kind === PK.Field) key = paths.after(key, Step.Field, s.field!.key);
      else if (s.kind === PK.Index) key = s.index!.kind === VK.Const ? paths.after(key, Step.Number, s.index!.num) : paths.after(key, Step.Datum, s.index!.id);
    }
    let cell = this.cellAt(key);
    if (cell === null) {
      let from = base.type === place.base.type || place.deref ? new Place(base, place.deref, place.projs.slice(), place.type) : place;
      if (tail !== null && steps === 0) from = new Place(base, true, [], tail.ty!);
      cell = new Cell(base, !place.deref && base.kind !== VK.Global && !goesThroughView(this.all.p, place, steps), from, steps, length);
      this.cells[key] = cell;
      cell.vars.push(base);
      if (base.kind === VK.Global) cell.keys.push(base.index);
      for (let i = 0; i < steps; i++) {
        const s = place.projs[i];
        lasting = false;
        if (s.kind === PK.Index) {
          cell.vars.push(s.index!);
          cell.arrays.push(this.all.idOf(s.from) * 2, this.all.idOf(s.from) * 2 + 1);
        } else if (s.kind === PK.Field) {
          if (!s.field!.readonly || this.fn.isCtor || s.field!.owner.isValue) cell.keys.push(s.field!.key);
          if (s.field!.shadow >= 0) cell.keys.push(s.field!.shadow);
          cell.inStruct ||= s.field!.owner.isValue;
        }
      }
      const type = steps === place.projs.length ? place.type : place.projs[steps].from;
      cell.isExact = place.isInVariable(steps) && !(this.fn.races && base.isRaced);
      if (length && !cell.isExact && type.kind !== TK.Fixed) {
        cell.owners.push(this.all.idOf(type));
        for (let i = 0; i < steps; i++) if (place.projs[i].kind !== PK.Field) cell.owners.push(this.all.idOf(place.projs[i].from));
      }
      if (length && type.kind === TK.Array) cell.arrays.push(this.all.idOf(type) * 2);
      cell.isVariable = steps === 0 && !lasting && (place.deref || base.addressed);
      const fixed = cell.keys.length + cell.arrays.length + cell.owners.length === 0 && !cell.isVariable && !cell.inStruct && base.defs === 1;
      if (fixed && (lasting || !cell.inLocal) && (length || cell.isExact || this.all.tailLengths.has(place.projs[steps - 1].field!)) && (length || type.kind === TK.Int)) {
        const ts = this.all.p.types, isWide = type.kind === TK.Typed || type.kind === TK.Slice;
        this.nameConstant(cell, !length ? type : type.isPart() ? ts.arrayLen : isWide ? ts.len : ts.vecLen);
        if (length) this.lo[cell.constant!.id] = this.leastLength(place, steps, true);
        const from = base.def?.place;
        cell.isExact &&= this.lo[cell.constant!.id] <= 0 || from == null || from.type.room > 0;
      }
    }
    return cell;
  }

  private heldIn(cell: Cell): Var | null {
    for (const h of this.s.held) if (h.cell === cell) return h.v;
    return cell.constant;
  }

  private nameConstant(cell: Cell, type: Type): void {
    const g = this.newGhost(type);
    cell.constant = g;
    this.said.origins.set(g, cell);
    if (this.early.has(cell.base)) this.early.add(g);
    this.nextConstant[g.id] = this.nextConstant[cell.base.id];
    this.nextConstant[cell.base.id] = g;
  }

  private newGhost(type: Type): Var {
    const g = new Var(this.lo.length, VK.Temp, type);
    g.defs = 1;
    g.isGhost = true;
    this.register(g);
    this.said.last[g.id] = this.fn.blocks.length;
    return g;
  }

  private register(v: Var): void {
    this.lo.push(v.type.lo);
    this.hi.push(v.type.hi);
    this.base.push(null);
    this.offset.push(0);
    this.nextConstant.push(null);
    this.above.push(0);
    this.aboveFor.push(0);
    this.notedFor.push(0);
    this.said.last.push(0);
  }

  private findLast(): void {
    const loops: Block[] = [];
    for (const b of this.fn.blocks) {
      while (loops.length > 0 && loops[loops.length - 1].loopEnd <= b.order) loops.pop();
      if (b.isLoop) loops.push(b);
      const see = (v: Var | null): void => {
        if (v === null || v.kind >= VK.Global) return;
        const around = loops.find(l => v.defs > 1 || v.slot < l.order);
        this.said.last[v.id] = Math.max(this.said.last[v.id], around === undefined ? b.order : around.loopEnd);
      };
      for (const ins of b.ins) {
        see(ins.a);
        see(ins.b);
        ins.args.forEach(see);
        see(ins.place?.base ?? null);
        if (ins.place !== null) for (const s of ins.place.projs) see(s.index);
      }
    }
    for (const b of this.fn.blocks.toReversed()) {
      for (const ins of b.ins.toReversed()) {
        for (const v of [ins.a, ins.b]) {
          if (v !== null && v.kind < VK.Global && ins.dst?.defs === 1) this.said.last[v.id] = Math.max(this.said.last[v.id], this.said.last[ins.dst.id]);
        }
      }
    }
  }

  /** Makes room. */
  private forgetDead(b: Block): void {
    const s = this.s;
    if (Math.max(s.held.length, s.known.length, s.aliases.length, s.below.length, s.ranges.length) <= MOST / 2) return;
    const isDead = (v: Var): boolean => v.kind < VK.Global && this.said.last[v.id] < b.order;
    keepIf(s.held, h => !h.cell.vars.some(isDead));
    for (const h of s.held) for (let v: Var | null = h.v; v !== null && v.kind < VK.Global; v = this.base[v.id]) this.said.last[v.id] = Math.max(this.said.last[v.id], b.order);
    keepIf(s.known, k => !isDead(k.v));
    keepIf(s.aliases, d => !isDead(d.a));
    for (const d of s.below.slice()) for (const v of [d.a, d.b]) if (isDead(v)) this.forget(v);
    keepIf(s.ranges, r => !isDead(r.v) || s.aliases.some(d => d.b === r.v));
  }

  private hold(cell: Cell, v: Var): void {
    keepIf(this.s.held, h => h.cell !== cell);
    const constant = cell.constant;
    if (constant !== null && this.resolve(v) !== constant) {
      if (cell.isExact) this.learn(constant, v, 0);
      this.learn(v, constant, 0);
    }
    if (this.s.held.length >= this.most) this.s.held.splice(Math.max(this.s.held.findIndex(h => !h.cell.isLength && (h.cell.inLocal || h.v.type.kind !== TK.Slice)), 0), 1);
    if (v.addressed) return;
    this.s.held.push(new Held(cell, v));
    this.noteHeld(new Held(cell, v));
  }

  /** A name for a length that no variable holds. */
  private ghost(ins: Ins, type: Type, cell: Cell): Var {
    const g = (ins.ghost ??= this.newGhost(type));
    this.said.origins.set(g, cell);
    this.forget(g);
    return g;
  }

  /** `always`: not only by what is known here. */
  private leastLength(place: Place, steps: int, always: boolean): number {
    if (place.base.type.name === "Window") return 65536;
    const room = (steps < place.projs.length ? place.projs[steps].from : place.type).room;
    if (room > 0) return room;
    if (steps > 0) return place.projs[steps - 1].kind === PK.Field ? this.all.leastLength(place.projs[steps - 1].field!.key) : 0;
    if (place.base.kind === VK.Global) return this.all.leastLength(place.base.index);
    for (let at = place.base; at.defs === 1 && at.def !== null; at = at.def.a!) {
      if (at.def.op === Op.Prim && at.def.name === "atLeast") return this.leastOf(at.def.args[1], always);
      if (at.def.op !== Op.Mov) break;
    }
    const def = this.source(place.base).def;
    const from = def !== null && def.dst!.defs === 1 && (def.op === Op.Load || def.op === Op.Borrow) ? def.place : null;
    return from === null || (from.projs.length === 0 && from.base.kind !== VK.Global && from.type.room === 0) ? 0 : this.leastLength(from, from.projs.length, always);
  }

  private leastOf(v: Var, always: boolean): number {
    return v.kind === VK.Const ? v.num : always || v.defs > 1 || v.addressed ? v.type.lo : this.loOf(v);
  }

  /** No index of the instruction needs a check. */
  private allFit = true;

  private indices(ins: Ins): void {
    const place = ins.place!;
    this.allFit = true;
    for (let i = 0; i < place.projs.length; i++) {
      const s = place.projs[i];
      if (s.kind !== PK.Index || !s.checked) continue;
      const index = s.index!;
      const cell = this.cellOf(place, i, true);
      let length = this.heldIn(cell);
      const room = cell.constant;
      const isBelow = (length !== null && this.gap(index, length) < 0) || (room !== null && room !== length && this.gap(index, room) < 0);
      const fits = this.loOf(index) >= 0 && (isBelow || this.hiOf(index) < this.leastLength(place, i, false));
      if (fits && this.claims) ins.claimed |= 1 << i;
      this.allFit &&= fits || !ins.checksStep(i);
      if (length !== null && !length.isGhost && !cell.isExact && (fits || !cell.isHeader)) length = room;
      if (length === null && this.heldIn(cell) !== null) {
        this.narrow(index, 0, Infinity);
        continue;
      }
      if (length === null && i === place.projs.length - 1) {
        length = this.ghost(ins, this.all.p.types.len, cell);
        this.hold(cell, length);
      }
      this.narrow(index, 0, Infinity);
      if (length !== null) this.learn(index, length, -1);
    }
  }

  private overwritten(place: Place): void {
    const s = this.s;
    if (s.held.length === 0) return;
    const last = place.projs.length > 0 ? place.projs[place.projs.length - 1] : null;
    const whole = place.type.kind >= TK.Struct, parts = this.all.partsOf(place.type);
    const isPart = (c: Cell): boolean => c.keys.some(k => parts.keys.has(k)) || c.arrays.some(a => parts.arrays.has(a));
    if (!place.deref && place.base.kind !== VK.Global && !place.projs.some(step => step.kind === PK.Index)) {
      keepIf(s.held, h => h.cell.base !== place.base && (h.cell.inLocal || !place.base.addressed || !h.cell.base.type.has(TK.Ref) || !h.cell.base.type.isView()));
    } else if (last === null) {
      const key = place.base.kind === VK.Global ? place.base.index : -1;
      keepIf(s.held, h => !h.cell.isVariable && !h.cell.keys.includes(key) && !(place.deref && whole && h.cell.inStruct) && !isPart(h.cell));
    } else if (last.kind === PK.Field) {
      keepIf(s.held, h => !h.cell.keys.includes(last.field!.key) && !isPart(h.cell));
    } else {
      keepIf(s.held, h => !h.cell.arrays.includes(this.all.idOf(last.from) * 2 + 1) && !(last.kind === PK.Unbox && whole && h.cell.inStruct) && !isPart(h.cell));
    }
    if (last === null && place.deref) this.forgetAddressed();
  }

  private forgetAddressed(): void {
    for (const v of this.addressed) this.forget(v);
  }

  private addressed: Var[] = [];

  private called(ins: Ins): void {
    this.after(this.all.writesBehind(ins));
    if (ins.op === Op.Call && ins.fn!.isCtor) {
      const self = this.source(ins.args[0]);
      keepIf(this.s.held, h => h.cell.base !== self && !h.cell.inLocal);
    }
  }

  private after(w: Writes): void {
    if (w.variables) this.forgetAddressed();
    keepIf(this.s.held, h => {
      const c = h.cell;
      if (c.owners.some(t => w.owners.has(t))) return false;
      if (c.inLocal && !c.base.addressed) return true;
      if ((w.structs && c.inStruct) || (w.variables && c.isVariable)) return false;
      return !c.keys.some(k => w.keys.has(k)) && !c.arrays.some(a => w.arrays.has(a));
    });
  }

  private ownersChange(ins: Ins): void {
    if (this.s.held.some(h => h.cell.isHeader)) this.all.eachOwner(ins, t => keepIf(this.s.held, h => !h.cell.owners.includes(t)));
  }

  /** The place that the view `v` stands for. */
  private viewed(v: Var): Place {
    const def = v.defs === 1 ? v.def : null;
    const inner = def !== null && def.op === Op.Borrow ? def.place : null;
    const lasts = inner !== null && inner.projs.every(s => s.kind === PK.Field) && (!inner.deref || inner.base.defs === 1);
    if (v.type.kind === TK.Ref) return lasts && inner!.type === v.type.elem ? inner! : new Place(v, true, [], v.type.elem!);
    return new Place(v, v.type.kind === TK.Fixed, [], v.type);
  }

  private lengthCell(v: Var): Cell {
    const place = this.viewed(v);
    return this.cellOf(place, place.projs.length, true);
  }

  private atLeast(ins: Ins): void {
    const [a, count] = ins.args;
    const cell = this.lengthCell(a);
    let length = this.heldIn(cell);
    if (length === null) {
      length = this.ghost(ins, this.all.p.types.len, cell);
      this.hold(cell, length);
    }
    const room = length.isGhost ? length : cell.constant;
    const holds = this.gap(count, length) <= 0 || (room !== null && this.gap(count, room) <= 0);
    if (room !== null) this.learn(count, room, 0);
    this.copied(ins.dst!, a);
    if (holds && this.claims) ins.claimed = NO_CHECK;
  }

  /** `from + count` is at most the length of `a`. */
  private hasRoom(a: Var, from: Var, count: Var | null): boolean {
    const length = this.heldIn(this.lengthCell(a));
    if (length === null || count === null) return false;
    const end = this.newGhost(this.all.p.types.int);
    this.define(end, leastSum(this.loOf(from), this.loOf(count)), mostSum(this.hiOf(from), this.hiOf(count)));
    this.learn(end, from, this.hiOf(count));
    this.learn(end, count, this.hiOf(from));
    this.sumOf(end, from, count);
    this.sumOf(end, count, from);
    const fits = this.gap(end, length) <= 0;
    this.forget(end);
    return fits;
  }

  private satisfies(ins: Ins): boolean {
    const fits = (of: int, from: int, count: int): boolean => this.hasRoom(ins.args[of], ins.args[from], ins.args[count]);
    const has = (from: int, count: Var | null): boolean => this.hasRoom(ins.args[0], ins.args[from], count);
    switch (ins.name) {
      case "vecPop":
        return this.hasRoom(ins.args[0], this.all.zero, this.all.one);
      case "vecTruncate":
      case "vecInsert":
      case "vecInsertAll":
        return has(1, this.all.zero);
      case "vecSwap":
        return has(1, this.all.one) && has(2, this.all.one);
      case "vecRemove":
        return has(1, this.all.one);
      case "vecDrain":
      case "typedSub":
        return fits(0, 1, 2);
      case "vecAppendCopies":
        return fits(1, 2, 3);
      case "vecMove":
        return fits(0, 1, 3) && fits(0, 2, 3);
      case "typedCopy":
      case "typedSame":
        return has(1, this.heldIn(this.lengthCell(ins.args[2])));
      case "fixedLoad":
        return this.hasRoom(ins.args[1], ins.args[2], this.heldIn(this.lengthCell(ins.args[0])));
      case "fixedCopy":
      case "fixedSame":
        return fits(0, 1, 4) && fits(2, 3, 4);
      default:
        return ins.name !== "windowAt" && ins.name !== "abort" && ins.name !== "atLeast";
    }
  }

  private primitive(ins: Ins): void {
    if (ins.name === "atLeast") return this.atLeast(ins);
    if (this.claims) ins.isSatisfied = this.satisfies(ins);
    for (const t of this.all.reach.calledBack(ins)) this.after(this.all.writesOf(t));
    if (ins.name === "writeFar") keepIf(this.s.held, h => h.cell.arrays.length === 0);
    const first = ins.args.length > 0 ? ins.args[0] : null;
    const resizes = ins.name === "vecPush" || ins.name === "vecPop" || ins.name === "vecReserve";
    const before = resizes && (ins.name === "vecPop" || this.lengthCell(first!).isExact) ? this.heldIn(this.lengthCell(first!)) : null;
    for (let i = 0; i < ins.cases.length; i++) {
      if (ins.cases[i] === 0) continue;
      const target = this.viewed(ins.args[i]);
      const isView = isAliased(this.all.p, target.type);
      const own = !target.deref && target.base.kind !== VK.Global && !isView;
      const id = this.all.idOf(target.type) * 2;
      const parts = this.all.partsOf(target.type.elem!);
      const root = this.source(target.base);
      const isGiven = target.base.type.kind !== TK.Ref || (root.kind === VK.Param && root.defs === 1);
      keepIf(this.s.held, h => {
        const c = h.cell;
        if (own ? c.base !== target.base && (c.inLocal || c.base.kind === VK.Param || !c.base.type.has(TK.Ref) || !c.base.type.isView()) : c.inLocal && !isView && (isGiven || !c.base.addressed)) return true;
        return !c.arrays.includes(id + 1) && !(ins.cases[i] === 2 && c.arrays.includes(id)) && !c.keys.some(k => parts.keys.has(k)) && !c.arrays.some(a => parts.arrays.has(a));
      });
    }
    this.ownersChange(ins);
    const dst = ins.dst;
    if (dst !== null) this.forget(dst);
    if (before !== null) {
      const now = this.ghost(ins, this.all.p.types.arrayLen, this.lengthCell(first!));
      if (now !== before) {
        addBounded(this.most, this.s.aliases, new Difference(this.note(now), this.note(this.resolve(before)), this.off + (ins.name === "vecPush" ? 1 : ins.name === "vecPop" ? -1 : 0)));
        this.hold(this.lengthCell(first!), now);
      }
    } else if (ins.name === "vecTruncate") {
      this.hold(this.lengthCell(first!), ins.args[1]);
    } else if (ins.name === "typedLarger" || ins.name === "typedWider" || ins.name === "typedMoved") {
      const cell = this.lengthCell(dst!), length = this.heldIn(cell) ?? this.ghost(ins, this.all.p.types.arrayLen, cell);
      this.hold(cell, length);
      this.learn(ins.args[1], length, 0);
    } else if (ins.name === "typedNew" || ins.name === "typedStale" || ins.name === "fixedNew" || ins.name === "typedSub") {
      this.hold(this.cellOf(new Place(dst!, dst!.type.kind === TK.Fixed, [], dst!.type), 0, true), ins.args[ins.name === "typedSub" ? 2 : 0]);
    } else if (ins.name === "typedOne") {
      this.hold(this.lengthCell(dst!), this.all.p.constant(this.all.p.types.range(1, 1), 1, ""));
    }
  }

  private load(ins: Ins, length: boolean): void {
    const place = ins.place!;
    const dst = ins.dst!;
    const cell = this.cellOf(place, place.projs.length, length);
    const held = this.heldIn(cell);
    const isReplaced = held !== null && !held.isGhost && (held.type === dst.type || (dst.type.kind === TK.Int && this.hiOf(held) <= dst.type.hi)) && this.allFit;
    if (held !== null && held !== dst && (cell.isExact || isReplaced)) {
      if (this.claims && isReplaced) ins.held = held;
      if (this.claims && isReplaced && held.kind < VK.Global) this.reused.push(held);
      if (dst.type.kind === TK.Int) this.defineAs(dst, held, 0, held === cell.constant);
      else this.copied(dst, held);
      if (held.isGhost) this.hold(cell, dst);
      return;
    }
    this.forget(dst);
    if (held !== null && held.isGhost) this.learn(dst, held, 0);
    if (!cell.vars.includes(dst)) this.hold(cell, dst);
  }

  private copied(dst: Var, from: Var): void {
    const known = this.s.known.find(k => k.v === from);
    const isSequence = from.type.elem !== null && from.type.kind !== TK.Ref && dst.type === from.type;
    const cell = isSequence ? this.cellOf(new Place(from, from.type.kind === TK.Fixed, [], from.type), 0, true) : null;
    const length = cell === null ? null : this.heldIn(cell);
    this.forget(dst);
    if (known !== undefined && !dst.addressed) addBounded(this.most, this.s.known, new Known(this.note(dst), known.type));
    if (length !== null) this.passOn(cell!, this.cellOf(new Place(dst, dst.type.kind === TK.Fixed, [], dst.type), 0, true), length);
  }

  private passOn(from: Cell, to: Cell, length: Var): void {
    to.isExact &&= from.isExact;
    this.hold(to, length);
  }

  // ── instructions ──

  private conversion(ins: Ins): void {
    const a = ins.a!;
    const dst = ins.dst!;
    const to = dst.type;
    if (a.type.kind === TK.Int && to.kind === TK.Int) {
      const fits = this.loOf(a) >= to.lo && this.hiOf(a) <= to.hi;
      if (fits && this.claims && ins.checked) ins.claimed = NO_CHECK;
      if (ins.checked) this.narrow(a, to.lo, to.hi);
      if (fits || ins.checked) this.defineAs(dst, a, 0, ins.checked || (a.type.lo >= to.lo && a.type.hi <= to.hi));
      else this.forget(dst);
      return;
    }
    ins.dropsSign = to.has(TK.Int) && !to.has(TK.F64) && (a.type.has(TK.F64) || a.type.has(TK.F32) || (a.type.kind === TK.Any && ins.checked));
    if (to.kind === TK.Box) this.ownersChange(ins);
    if (this.claims && ins.checked && a.type.kind === TK.Int && to.kind === TK.U64 && this.loOf(a) >= 0) ins.claimed = NO_CHECK;
    if (ins.checked && a.type.kind === TK.Int && to.kind === TK.U64) this.narrow(a, 0, Infinity);
    if (ins.checked && !a.addressed && !a.type.isWord64()) {
      const isKnown = this.s.known.some(k => k.v === a && this.all.p.types.isSubtype(k.type, to));
      if (!isKnown) addBounded(this.most, this.s.known, new Known(this.note(a), to));
      else if (this.claims) ins.claimed = NO_CHECK;
    }
    this.forget(dst);
  }

  /** By instruction: earlier ones that look the same. */
  private readonly repeated = new Map<Ins, Gc<Ins[]>>();

  private findRepeats(): void {
    const seen = new Map<string, Gc<Ins[]>>();
    const name = (v: Var): string => {
      let at = v;
      while (at.defs === 1 && (at.def?.op === Op.Mov || (at.def?.op === Op.Conv && at.def!.a!.type.kind === TK.Int))) at = at.def!.a!;
      return at.kind === VK.Const ? "c" + at.num : String(at.id);
    };
    for (const b of this.fn.blocks) {
      for (const ins of b.ins) {
        if (ins.op !== Op.Bin || ins.sub >= B.Lt || ins.dst!.type.kind !== TK.Int || ins.dst!.addressed) continue;
        if (ins.sub <= B.Sub && ins.b!.kind === VK.Const) continue;
        const key = ins.sub + " " + name(ins.a!) + " " + name(ins.b!);
        if (ins.dst!.defs !== 1) continue;
        const before: Gc<Ins[]> = seen.get(key)?.filter(o => this.order.isSetBefore(o.dst!, ins.dst!)).slice(-2) ?? [];
        if (before.length > 0) this.repeated.set(ins, before);
        for (const o of before) for (const v of [o.dst!, o.a!, o.b!]) if (v.kind < VK.Global) this.said.last[v.id] = Math.max(this.said.last[v.id], b.order);
        if (seen.has(key)) seen.get(key)!.push(ins);
        else seen.set(key, [ins]);
      }
    }
  }

  private isSame(a: Var, b: Var): boolean {
    return (a.defs === 1 || a.kind === VK.Const) && !a.addressed && this.gap(a, b) <= 0 && this.gap(b, a) <= 0;
  }

  private arithmetic(ins: Ins): void {
    const a = ins.a!;
    const b = ins.b!;
    const dst = ins.dst!;
    const al = this.loOf(a);
    const ah = this.hiOf(a);
    const bl = this.loOf(b);
    const bh = this.hiOf(b);
    let lo = -Infinity;
    let hi = Infinity;
    let atMost: Var | null = null;
    let below: Var | null = null;
    let halved: Var | null = null;
    switch (ins.sub) {
      case B.Add:
        lo = leastSum(al, bl);
        hi = mostSum(ah, bh);
        break;
      case B.Sub:
        lo = Math.max(leastSum(al, -bh), -this.gap(b, a));
        hi = Math.min(mostSum(ah, -bl), this.gap(a, b));
        if (bl >= 0) atMost = a;
        break;
      case B.Mul:
        lo = leastProduct(al, ah, bl, bh);
        hi = mostProduct(al, ah, bl, bh);
        break;
      case B.Mod:
        if (al >= 0 && bl > 0) {
          lo = 0;
          hi = Math.min(ah, bh - 1);
          below = b;
        }
        break;
      case B.IDiv:
      case B.FloorDiv:
        if (al >= 0 && bl > 0) {
          lo = Math.floor(al / bh);
          hi = Math.floor(ah / bl);
          if (al >= 1 && bl >= 2) below = a;
          else atMost = a;
          if (bl === 2 && bh === 2) halved = a;
        }
        break;
      case B.And: {
        const mask = b.defs === 1 && b.def !== null && b.def.op === Op.Un && b.def.sub === B.ToInt32 ? b.def.a! : b;
        if (al >= 0 || bl >= 0) lo = 0;
        if (al >= 0) hi = ah;
        if (bl >= 0) hi = Math.min(hi, bh);
        if (mask.type.kind === TK.Int && mask.defs === 1 && this.loOf(mask) >= 0 && lo === 0) atMost = mask;
        break;
      }
      case B.Or:
      case B.Xor:
        if (al >= 0 && bl >= 0) {
          lo = 0;
          hi = 2 ** (32 - Math.clz32(Math.max(ah, bh))) - 1;
        }
        break;
      case B.Shl:
        if (al >= 0 && bl >= 0 && bh <= 31 && ah * 2 ** bh <= 2147483647) {
          lo = al;
          hi = ah * 2 ** bh;
        }
        break;
      case B.Shr:
      case B.UShr:
        if (al >= 0 && bl >= 0 && bh <= 31) {
          lo = Math.floor(al / 2 ** bh);
          hi = Math.floor(ah / 2 ** bl);
          if (al >= 1 && bl >= 1) below = a;
          else atMost = a;
          if (bl === 1 && bh === 1) halved = a;
        } else if (ins.sub === B.UShr && bl === 0 && bh === 0) {
          atMost = this.maskOf(a);
        } else if (ins.sub === B.UShr && bl === 1 && bh === 1 && a.defs === 1 && a.def?.op === Op.Un && a.def!.sub === B.ToInt32) {
          const whole = a.def!.a!;
          if (whole.type.kind === TK.Int && whole.defs === 1 && this.loOf(whole) >= 0 && this.hiOf(whole) <= 4294967295) halved = whole;
        }
        break;
      case B.Min:
        lo = Math.min(al, bl);
        hi = Math.min(ah, bh);
        break;
      case B.Max:
        lo = Math.max(al, bl);
        hi = Math.max(ah, bh);
        break;
      default:
        break;
    }
    if (this.claims) ins.dropsSign = dropsSign(ins, al, ah, bl, bh);
    const safe = ins.sub <= B.Mul ? lo > -LIMIT && hi < LIMIT : bl > 0 || bh < 0;
    if (this.claims && ins.checked && safe) ins.claimed = NO_CHECK;
    if (ins.sub <= B.Sub && bl === bh) return this.defineAs(dst, a, ins.sub === B.Add ? bl : -bl, b.kind === VK.Const);
    if (ins.sub === B.Add && al === ah) return this.defineAs(dst, b, al, a.kind === VK.Const);
    const shared = ins.sub === B.Max ? this.boundsOfBoth(a, b) : [];
    const same = this.repeated.get(ins)?.findLast(o => (o.dst!.type === dst.type || (!o.wraps && !ins.wraps && o.dst!.type.lo >= dst.type.lo && o.dst!.type.hi <= dst.type.hi)) && this.isSame(o.a!, a) && this.isSame(o.b!, b))?.dst ?? null;
    if (this.claims) ins.held = same;
    if (same !== null) this.narrow(same, lo, hi);
    if (same !== null) this.defineAs(dst, same, 0, false);
    else this.define(dst, lo, hi);
    if (dst.addressed || dst === a || dst === b) return;
    if (atMost !== null) this.learn(dst, atMost, 0);
    if (below !== null) this.learn(dst, below, -1);
    for (const bound of shared) if (bound !== dst) this.learn(dst, bound, 0);
    if (halved !== null) this.between(dst, this.resolve(halved));
    if (ins.sub === B.Min) {
      this.learn(dst, a, 0);
      this.learn(dst, b, 0);
    } else if (ins.sub === B.Max) {
      this.learn(a, dst, 0);
      this.learn(b, dst, 0);
    } else if (ins.sub === B.Add) {
      this.sumOf(dst, a, b);
      this.sumOf(dst, b, a);
    } else if (ins.sub === B.Sub && b.kind !== VK.Const) {
      this.differenceOf(dst, a, b);
    } else if (ins.sub === B.Mul && b.kind === VK.Const) {
      this.scaled(dst, a, b.num);
    }
  }

  /** `dst` is `a - b`. If `a` is at most `n + b`, it is at most `n`. */
  private differenceOf(dst: Var, a: Var, b: Var): void {
    const x = this.resolve(a);
    for (const c of this.s.below.filter(d => d.a === x).map(d => d.b)) {
      const def = c.defs === 1 ? c.def : null;
      if (def?.op !== Op.Bin || def!.sub !== B.Add || def!.wraps || def!.a!.defs !== 1 || def!.b!.defs !== 1) continue;
      const k = this.gap(a, c) + this.gap(def!.b!, b);
      if (Math.abs(k) < 4294967296) this.learn(dst, def!.a!, k);
    }
  }

  /** `dst` is `a * k`. If `a` is at most `n / k + c`, it is at most `n + c * k`. */
  private scaled(dst: Var, a: Var, k: number): void {
    const x = this.resolve(a);
    for (const d of this.s.below.filter(e => e.a === x)) {
      if (k > 0 && this.divisorOf(d.b) === k) for (const n of this.andAbove(d.b.def!.a!)) this.learn(dst, n, this.gap(a, d.b) * k);
    }
  }

  /** 0 if it is no quotient of something that is not negative by a constant. */
  private divisorOf(q: Var): number {
    const def = q.defs === 1 && q.def?.op === Op.Bin && q.def.sub === B.IDiv ? q.def : null;
    return def !== null && def.b!.kind === VK.Const && def.a!.defs === 1 && !def.a!.addressed && def.a!.type.lo >= 0 ? Math.max(def.b!.num, 0) : 0;
  }

  private andAbove(n: Var): Var[] {
    return n.defs === 1 && n.def?.op === Op.Bin && n.def.sub === B.Min && n.def.a!.defs === 1 && !n.def.a!.addressed ? [n, n.def.a!] : [n];
  }

  /** `v` is `x & mask`, so its bits spell no more than that. */
  private maskOf(v: Var): Var | null {
    const and = v.defs === 1 && v.def?.op === Op.Bin && v.def.sub === B.And ? v.def.b! : null;
    const mask = and?.defs === 1 && and!.def?.op === Op.Un && and!.def!.sub === B.ToInt32 ? and!.def!.a! : null;
    return mask?.defs === 1 && mask!.type.kind === TK.Int && this.loOf(mask!) >= 0 ? mask : null;
  }

  /** `dst` is half of `whole`. If that is `x + y`, it lies between them. */
  private between(dst: Var, whole: Var): void {
    const def = whole.defs === 1 && this.off === 0 ? whole.def : null;
    if (def === null || def.op !== Op.Bin || def.sub !== B.Add || def.a!.defs !== 1 || def.b!.defs !== 1) return;
    const gap = this.gap(def.a!, def.b!);
    if (gap > 0) return;
    this.learn(def.a!, dst, 0);
    this.learn(dst, def.b!, gap < 0 ? -1 : 0);
  }

  private boundsOfBoth(a: Var, b: Var): Var[] {
    const x = this.resolve(a);
    return this.s.below.filter(d => d.a === x && this.gap(a, d.b) <= 0 && this.gap(b, d.b) <= 0).map(d => d.b);
  }

  /** `dst` is `a + b`. If `b` is at most `n - a`, it is at most `n`. It is at most the sum of two that are no less. */
  private sumOf(dst: Var, a: Var, b: Var): void {
    if (this.loOf(b) >= 0) this.learn(a, dst, -this.loOf(b));
    const x = this.resolve(a);
    if (this.hiOf(b) <= 0 || (this.hiOf(b) <= (this.most > MOST ? 1 << 24 : 256) && this.s.below.some(d => d.a === x))) this.learn(dst, a, this.hiOf(b));
    const y = this.resolve(b);
    const candidates = [y];
    for (const d of this.s.below) if (d.a === y) candidates.push(d.b);
    for (const c of candidates) {
      const def = c.defs === 1 ? c.def : null;
      if (def === null || def.op !== Op.Bin || def.sub > B.Sub || def.a!.defs !== 1 || def.b!.defs !== 1 || c === dst) continue;
      const isSum = def.sub === B.Add;
      const k = !isSum ? this.gap(b, c) + this.gap(a, def.b!) : Math.min(this.gap(a, def.a!) + this.gap(b, def.b!), this.gap(a, def.b!) + this.gap(b, def.a!));
      if (Math.abs(k) < 4294967296) this.learn(dst, isSum ? c : def.a!, k);
    }
  }

  private step(ins: Ins): void {
    if (ins.place !== null) this.indices(ins);
    const dst = ins.dst;
    switch (ins.op) {
      case Op.Mov:
        if (dst!.type.kind === TK.Int && ins.a!.type.kind === TK.Int) return this.defineAs(dst!, ins.a!, 0, true);
        return this.copied(dst!, ins.a!);
      case Op.Conv:
        return this.conversion(ins);
      case Op.Load:
      case Op.Len:
        return this.load(ins, ins.op === Op.Len);
      case Op.Borrow: {
        const place = ins.place!;
        const cell = place.type.kind === TK.Typed || (place.type.kind === TK.Array && dst!.type.kind === TK.Slice) ? this.cellOf(place, place.projs.length, true) : null;
        const length = cell === null ? null : this.heldIn(cell);
        this.forget(dst!);
        const room = place.type.room;
        if (room > 0) this.hold(this.lengthCell(dst!), this.all.p.constant(this.all.p.types.range(room, room), room, ""));
        else if (length !== null) this.passOn(cell!, this.lengthCell(dst!), length);
        return;
      }
      case Op.Store:
      case Op.MoveIn: {
        const place = ins.place!;
        const a = ins.a!;
        const length = a.type.kind === TK.Typed || a.type.kind === TK.Array ? this.heldIn(this.cellOf(new Place(a, false, [], a.type), 0, true)) : null;
        if (place.isVar() && place.base.kind !== VK.Global) this.forget(place.base);
        this.overwritten(place);
        this.ownersChange(ins);
        if (length !== null) this.hold(this.cellOf(place, place.projs.length, true), length);
        else if (ins.op === Op.Store && a.type === place.type) this.hold(this.cellOf(place, place.projs.length, false), a);
        return;
      }
      case Op.MoveOut:
        this.overwritten(ins.place!);
        break;
      case Op.Zero:
        this.forget(dst!);
        if (dst!.type.kind === TK.Array) this.hold(this.cellOf(new Place(dst!, false, [], dst!.type), 0, true), this.all.zero);
        return;
      case Op.Bin:
        if (ins.a!.type.kind === TK.Int && ins.sub < B.Lt) return this.arithmetic(ins);
        break;
      case Op.Un:
        if (ins.sub === B.ToInt32 && ins.a!.type.kind === TK.Int && this.loOf(ins.a!) >= -2147483648 && this.hiOf(ins.a!) <= 2147483647) {
          return this.defineAs(dst!, ins.a!, 0, false);
        }
        break;
      case Op.New:
        this.forget(dst!);
        if (ins.a !== null) this.newTail(ins);
        return;
      case Op.Prim:
        return this.primitive(ins);
      case Op.Suspend:
        keepIf(this.s.held, h => !h.cell.isHeader && (h.cell.keys.length + h.cell.arrays.length === 0 || h.cell.inLocal));
        return;
      case Op.Call:
      case Op.CallSlot:
      case Op.CallValue:
        this.called(ins);
        if (dst !== null) this.forget(dst);
        if (ins.throws && ins.handler !== null) this.flow(ins.handler);
        break;
      case Op.Throw:
        if (ins.handler !== null) this.flow(ins.handler);
        return;
      default:
        break;
    }
    if (dst !== null) this.forget(dst);
  }

  private newTail(ins: Ins): void {
    const same = ins.dst!.type.cls!.tailLength, paths = this.paths;
    const first = paths.after(same === null ? paths.after(SIZE, Step.Tail, 0) : VALUE, Step.Variable, ins.dst!.id);
    const key = same === null ? first : paths.after(first, Step.Field, same.key);
    let cell = this.cellAt(key);
    if (cell === null) {
      cell = new Cell(ins.dst!, false, new Place(ins.dst!, true, [], ins.dst!.type), 0, true);
      cell.vars.push(ins.dst!);
      this.cells[key] = cell;
    }
    this.hold(cell, ins.a!);
  }

  // ── control flow ──

  /** At the start of the loop, it has the value of the round before, or none. */
  private isSetInside(v: Var, head: Block): boolean {
    return head.isLoop && v.defs === 1 && v.slot >= head.order;
  }

  private join(old: State, to: Block): boolean {
    const widen = to.isLoop && old.visits >= 2;
    const s = this.s;
    let changed = false;
    this.noteAll(old);
    const ranges: Range[] = [];
    for (const r of old.ranges) {
      let lo = Math.min(r.lo, this.loOf(r.v));
      let hi = Math.max(r.hi, this.hiOf(r.v));
      if (widen && lo < r.lo) lo = lo < -WIDE ? r.v.type.lo : Math.max(-WIDE, r.v.type.lo);
      if (widen && hi > r.hi) hi = hi > WIDE ? r.v.type.hi : Math.min(WIDE, r.v.type.hi);
      changed ||= lo !== r.lo || hi !== r.hi;
      if (lo > r.v.type.lo || hi < r.v.type.hi) ranges.push(new Range(r.v, lo, hi));
    }
    const below: Difference[] = [];
    for (const d of old.below) {
      const c = Math.max(d.c, this.gap(d.a, d.b));
      changed ||= c !== d.c;
      if (c === d.c || (!widen && c < 65536 && !isIdle(d.a, d.b, c))) below.push(new Difference(d.a, d.b, c));
    }
    if (old.visits === 1 || (old.visits === 2 && to.isLoop)) {
      const mine = s.below.slice();
      for (const d of s.below) if (this.isSetInside(d.b, to)) for (const e of s.below) if (e.a === d.b && e.b !== d.a) mine.push(new Difference(d.a, e.b, d.c + e.c));
      this.s = old;
      for (const d of mine) {
        const c = Math.max(d.c, this.gap(d.a, d.b));
        if (c > 1 || below.some(e => e.a === d.a && e.b === d.b) || old.aliases.some(e => e.a === d.a || e.a === d.b)) continue;
        if (this.isSetInside(d.a, to) || this.isSetInside(d.b, to)) continue;
        below.push(new Difference(d.a, d.b, c));
        changed = true;
      }
      this.s = s;
    }
    const before = old.aliases.length + old.held.length + old.known.length;
    const lost = old.aliases.filter(d => !s.aliases.some(e => e.a === d.a && e.b === d.b && e.c === d.c));
    for (const d of lost) {
      const lo = this.loOf(d.a);
      const hi = this.hiOf(d.a);
      const up = Math.max(d.c, this.gap(d.a, d.b));
      const down = Math.max(-d.c, this.gap(d.b, d.a));
      this.s = old;
      ranges.push(new Range(d.a, Math.min(lo, this.loOf(d.a)), Math.max(hi, this.hiOf(d.a))));
      this.s = s;
      if (up < 65536) below.push(new Difference(d.a, d.b, up));
      if (down < 65536) below.push(new Difference(d.b, d.a, down));
    }
    keepIf(old.aliases, d => s.aliases.some(e => e.a === d.a && e.b === d.b && e.c === d.c));
    keepIf(old.held, h => s.held.some(o => o.cell === h.cell && o.v === h.v) && !(h.v.isGhost && lost.some(d => d.a === h.v)));
    keepIf(old.known, k => s.known.some(e => e.v === k.v && e.type === k.type));
    old.ranges = ranges;
    if (below.length > 2 * this.most) below.splice(0, below.length - 2 * this.most);
    old.below = below;
    return changed || before !== old.aliases.length + old.held.length + old.known.length;
  }

  private copyOfState(): State {
    const copy = new State();
    copy.assign(this.s);
    return copy;
  }

  /** `isLast`: the state is not needed any more. */
  private flow(to: Block, isLast: boolean = false): void {
    if (this.unreachable || this.final) return;
    const loop = this.loop;
    if (loop !== null && (to.order < loop.order || to.order >= loop.loopEnd)) {
      this.exits.push(new Exit(to, isLast ? this.s : this.copyOfState()));
      return;
    }
    let old = this.said.starts.get(to);
    if (old === undefined) {
      this.said.starts.set(to, (old = isLast ? this.s : this.copyOfState()));
    } else if (this.join(old, to)) {
      old.dirty = true;
    }
    old.visits++;
  }

  /** Until what holds at its start settles. What leaves it counts from the last round only. */
  private rounds(head: Block, depth: int): void {
    const outer = this.loop;
    const mark = this.exits.length;
    this.loop = head;
    this.patience -= head.loopEnd - head.order;
    if ((this.isTangled || this.patience < 0) && (depth >= 3 || (depth >= 1 && head.loopEnd - head.order > 40))) this.settle(head);
    else this.repeat(head, depth, mark);
    this.loop = outer;
    for (const e of this.exits.splice(mark)) {
      this.turnTo(e.state);
      this.unreachable = false;
      this.flow(e.to, true);
    }
  }

  /** What is known only gets less, which takes fewer rounds. */
  private settle(head: Block): void {
    for (let isFirst = true, again = true; again; isFirst = false) {
      again = false;
      for (let i = head.order; i < head.loopEnd; i++) {
        const known = this.said.starts.get(this.fn.blocks[i]);
        if (known === undefined || !(isFirst || known.dirty)) continue;
        known.dirty = false;
        again = true;
        this.block(this.fn.blocks[i]);
      }
    }
  }

  private repeat(head: Block, depth: int, mark: int): void {
    const sideways: Exit[] = [];
    for (let i = head.order + 1; i < head.loopEnd; i++) {
      const known = this.said.starts.get(this.fn.blocks[i]);
      if (known !== undefined) sideways.push(new Exit(this.fn.blocks[i], known));
    }
    do {
      this.exits.length = mark;
      for (let i = head.order + 1; i < head.loopEnd; i++) {
        const b = this.fn.blocks[i];
        if (!b.isLoop || (depth < 3 && b.loopEnd - b.order <= this.small)) this.said.starts.delete(b);
      }
      for (const e of sideways) this.enterAgain(e);
      const start = this.said.starts.get(head);
      if (start !== undefined) {
        start.dirty = false;
        this.block(head);
      }
      this.stretch(head.order + 1, head.loopEnd, depth + 1);
    } while (this.said.starts.get(head)?.dirty === true);
  }

  /** A jump into the middle of a loop counts in every round. */
  private enterAgain(e: Exit): void {
    if (this.said.starts.has(e.to)) return;
    const copy = new State();
    copy.assign(e.state);
    copy.visits = e.state.visits;
    this.said.starts.set(e.to, copy);
  }

  private isEntered(head: Block): boolean {
    for (let i = head.order; i < head.loopEnd; i++) if (this.said.starts.has(this.fn.blocks[i])) return true;
    return false;
  }

  /** What is in no loop is gone through once. */
  private blockIn(b: Block, depth: int): void {
    this.claims = depth === 0;
    this.block(b);
    this.claims = false;
  }

  private stretch(from: int, to: int, depth: int): void {
    for (let i = from; i < to; ) {
      const b = this.fn.blocks[i];
      const reached = b.isLoop ? this.isEntered(b) : this.said.starts.has(b);
      if (reached && b.isLoop) this.rounds(b, depth);
      else if (reached) this.blockIn(b, depth);
      i = b.isLoop ? b.loopEnd : i + 1;
    }
  }

  /** The comparison in `b` that `c` is the result of, if its operands still have their values. */
  private comparison(b: Block, c: Var): Ins | null {
    const def = c.defs === 1 ? c.def : null;
    if (def === null || (def.op !== Op.Bin && def.op !== Op.Is) || def.sub < (def.op === Op.Bin ? B.Lt : B.Add)) return null;
    const lasts = (v: Var | null): boolean => v === null || (v.defs <= 1 && !v.addressed);
    if (lasts(def.a) && lasts(def.b)) return def;
    for (let i = b.ins.length - 2; i >= 0; i--) {
      const ins = b.ins[i];
      if (ins === def) return def;
      if (ins.op >= Op.Call || ins.op === Op.Store || (ins.dst !== null && (ins.dst === def.a || ins.dst === def.b))) return null;
    }
    return null;
  }

  private assume(test: Ins, holds: boolean): void {
    const a = test.a!;
    if (test.op === Op.Is) {
      const t = test.ty!;
      if (a.type.kind === TK.Int && holds && t.kind === TK.Int) this.narrow(a, t.lo, t.hi);
      const rest = holds ? this.all.p.types.remaining(t) : this.all.p.types.filter(a.type, m => !this.all.p.types.isSubtype(m, t));
      const tells = a.type.kind === TK.Union || (holds && a.type.kind !== TK.Int);
      if (tells && !a.addressed) addBounded(this.most, this.s.known, new Known(this.note(a), rest));
      return;
    }
    const b = test.b!;
    if (a.type.kind !== TK.Int) return;
    switch (test.sub) {
      case B.Lt:
        return holds ? this.learn(a, b, -1) : this.learn(b, a, 0);
      case B.Le:
        return holds ? this.learn(a, b, 0) : this.learn(b, a, -1);
      case B.Gt:
        return holds ? this.learn(b, a, -1) : this.learn(a, b, 0);
      case B.Ge:
        return holds ? this.learn(b, a, 0) : this.learn(a, b, -1);
      case B.Inside:
        if (holds) this.narrow(a, 0, Infinity);
        if (holds) for (const n of this.andAbove(b)) this.learn(a, n, -1);
        else if (this.loOf(a) >= 0) this.learn(b, a, 0);
        if (this.divisorOf(b) > 0) for (const n of this.andAbove(b.def!.a!)) this.narrow(n, this.loOf(b) * this.divisorOf(b), Infinity);
        return;
      default:
        if (holds === (test.sub === B.Eq)) {
          this.learn(a, b, 0);
          this.learn(b, a, 0);
        } else if (this.gap(a, b) === 0) {
          this.learn(a, b, -1);
        } else if (this.gap(b, a) === 0) {
          this.learn(b, a, -1);
        }
    }
  }

  private contradicts(test: Ins, holds: boolean): boolean {
    if (test.op === Op.Is && test.a!.type.kind === TK.Int && test.ty!.kind === TK.Int) {
      const lo = this.loOf(test.a!);
      const hi = this.hiOf(test.a!);
      return holds ? hi < test.ty!.lo || lo > test.ty!.hi : lo >= test.ty!.lo && hi <= test.ty!.hi;
    }
    if (test.op !== Op.Bin || test.a!.type.kind !== TK.Int) return false;
    const up = this.gap(test.a!, test.b!);
    const down = this.gap(test.b!, test.a!);
    switch (test.sub) {
      case B.Lt:
        return holds ? down <= 0 : up < 0;
      case B.Le:
        return holds ? down < 0 : up <= 0;
      case B.Gt:
        return holds ? up <= 0 : down < 0;
      case B.Ge:
        return holds ? up < 0 : down <= 0;
      case B.Inside:
        return holds ? down <= 0 || this.hiOf(test.a!) < 0 : up < 0 && this.loOf(test.a!) >= 0;
      default:
        return holds === (test.sub === B.Eq) ? up < 0 || down < 0 : up <= 0 && down <= 0;
    }
  }

  /** A length is as all are that are stored there, unless the cell has been cleared. That decides a test, and nothing else. */
  private isUsual(v: Var): void {
    const place = this.measured(v);
    if (place !== null) this.narrowBase(this.resolve(v), this.leastLength(place, place.projs.length, false), Infinity);
  }

  private measured(v: Var): Place | null {
    const base = this.resolve(v);
    return base.defs === 1 && base.def?.op === Op.Len ? base.def.place : null;
  }

  private branch(b: Block, end: Ins): void {
    let c = end.a!;
    let flip = false;
    if (c.defs === 1 && c.def !== null && c.def.op === Op.Un && c.def.sub === B.Not) {
      c = c.def.a!;
      flip = true;
    }
    const test = this.comparison(b, c);
    const isOfLength = test?.op === Op.Bin && test.a!.type.kind === TK.Int && (this.measured(test.a!) ?? this.measured(test.b!)) !== null;
    const ranges = isOfLength ? this.s.ranges.slice() : [];
    if (isOfLength) for (const v of [test!.a!, test!.b!]) this.isUsual(v);
    const never = c.kind === VK.Const ? c.type.lo === 0 : test !== null && this.contradicts(test, true);
    const always = c.kind === VK.Const ? c.type.lo === 1 : test !== null && this.contradicts(test, false);
    if (isOfLength) this.s.ranges = ranges;
    this.unreachable = false;
    if (never || always) {
      const to = always !== flip ? end.to! : end.other!;
      end.goes = to;
      return this.flow(to, true);
    }
    end.goes = null;
    if (this.final) return;
    if (test === null) {
      this.flow(end.to!);
      return this.flow(end.other!, true);
    }
    const before = this.copyOfState();
    this.assume(test, !flip);
    this.flow(end.to!, true);
    this.unreachable = false;
    this.s = before;
    this.assume(test, flip);
    this.flow(end.other!, true);
  }

  private show(b: Block): void {
    const s = this.s;
    const ranges = s.ranges.map(r => "v" + r.v.id + " in " + r.lo + ".." + r.hi);
    const below = s.below.map(d => "v" + d.a.id + "<=v" + d.b.id + "+" + d.c);
    const aliases = s.aliases.map(d => "v" + d.a.id + "=v" + d.b.id + "+" + d.c);
    console.error("B" + b.order, ranges.join(), below.join(), aliases.join(), s.held.map(h => "v" + h.v.id).join());
  }

  private block(b: Block): void {
    const start = new State();
    start.assign(this.said.starts.get(b)!);
    this.turnTo(start);
    this.unreachable = false;
    if (this.claims && this.all.traced !== "" && this.fn.name.includes(this.all.traced)) this.show(b);
    this.forgetDead(b);
    for (const ins of b.ins) this.step(ins);
    const end = b.last();
    this.unreachable = false;
    if (end.op === Op.Jmp) this.flow(end.to!, true);
    else if (end.op === Op.Br) this.branch(b, end);
    if (end.op !== Op.Switch || this.final) return;
    const before = new State();
    before.assign(this.s);
    for (let i = 0; i < end.cases.length; i++) {
      this.narrow(end.a!, end.cases[i], end.cases[i]);
      this.flow(end.targets[i]);
      this.unreachable = false;
      this.s.assign(before);
    }
    this.flow(end.other!);
  }

  /** A copy that nothing uses says what is worth remembering. */
  private prefer(v: Var): void {
    if (v.kind === VK.Const || v.defs !== 1 || this.early.has(v)) return;
    if (v.isWide) this.most = 4 * MOST;
    this.early.add(v);
    if (v.def?.op === Op.Len) this.early.add(v.def.place!.base);
    for (const from of v.def?.op === Op.Bin || v.def?.op === Op.Conv || v.def?.op === Op.Mov ? [v.def.a, v.def.b] : []) if (from !== null) this.prefer(from);
  }

  run(isBold: boolean): void {
    for (const v of this.fn.vars) this.register(v);
    for (const v of this.fn.vars) v.slot = -1;
    for (const b of this.fn.blocks) for (const ins of b.ins) if (ins.dst !== null) ins.dst.slot = b.order;
    for (const v of this.fn.params) if (v.defs === 1) this.early.add(v);
    for (const ins of this.fn.blocks[0].ins) if (ins.dst?.defs === 1) this.early.add(ins.dst);
    if (isBold) this.findRepeats();
    this.findLast();
    for (const b of this.fn.blocks) for (const ins of b.ins) if (ins.op === Op.Mov && ins.dst!.defs === 1 && this.said.last[ins.dst!.id] === 0) this.prefer(ins.a!);
    if (this.fn.blocks.some(b => b.leadsAside)) this.most = 4 * MOST;
    if (!isBold) this.most = 10 * MOST;
    if (mayGetStuck(this.fn)) [this.most, this.small] = [10 * MOST, 200];
    this.addressed = this.fn.vars.filter(v => v.addressed && this.all.p.types.isCopy(v.type));
    this.flow(this.fn.blocks[0]);
    this.stretch(0, this.fn.blocks.length, 0);
    this.final = this.claims = true;
    let end = 0;
    for (const b of this.fn.blocks) {
      if (b.isLoop) end = Math.max(end, b.loopEnd);
      if (b.order < end && this.said.starts.has(b)) this.block(b);
    }
    for (const v of this.reused) this.said.last[v.id] = this.fn.blocks.length;
  }
}

/** For testing the prover: what it would remove stays, and says so if it fails. */
function doubt(fn: Fn, said: Certificate): void {
  const wrong = (pos: i32): Ins => {
    const ins = new Ins(Op.Trap, pos);
    ins.doubted = true;
    return ins;
  };
  for (const b of fn.blocks) {
    if (!said.starts.has(b)) b.ins = [wrong(fn.pos)];
    for (const ins of b.ins) {
      ins.doubted ||= ins.claimed !== 0 || ins.held !== null;
      ins.b ??= ins.held;
      ins.ghost = null;
    }
    const end = b.last();
    if (end.goes === null) continue;
    const other = new Block(-1);
    other.ins.push(wrong(end.pos));
    if (end.goes === end.to) end.other = other;
    else end.to = other;
  }
}

/** For testing the certifier: no check is needed, and what holds somewhere holds elsewhere, or a little more than that. */
function lie(fn: Fn, said: Certificate, seed: int): void {
  let state: u32 = (seed + fn.blocks.length) >>> 0;
  const below = (n: u32): int => ((state = (Math.imul(state, 1103515245) + 12345) >>> 0) >>> 12) % n;
  const states = [...said.starts.values()];
  const source = (v: Var): Var => (v.defs === 1 && v.def?.op === Op.Mov && v.def.a!.kind < VK.Global && v.def.a!.type === v.type ? v.def.a! : v);
  const renamed = new Map<Cell, Cell>();
  const rename = (c: Cell): Cell => {
    if (renamed.has(c)) return renamed.get(c)!;
    const steps = c.place.projs.map(s => new Proj(s.kind, s.field, s.index === null ? null : source(s.index), s.from, s.type));
    const other = new Cell(c.base, c.inLocal, new Place(source(c.place.base), c.place.deref, steps, c.place.type), c.steps, c.isLength);
    other.constant = c.constant;
    other.isExact = c.isExact;
    return renamed.set(c, below(2) === 0 ? c : other).get(c)!;
  };
  for (const g of [...said.origins.keys()]) said.origins.set(g, rename(said.origins.get(g)!));
  for (const s of states) s.held = s.held.flatMap(h => [h, new Held(rename(h.cell), h.v), new Held(h.cell, source(h.v))]);
  const names = new Map<Cell, Var>();
  for (const s of states) {
    for (const h of s.held.filter(each => each.cell.isLength && each.cell.steps === 0 && !each.v.isGhost)) {
      if (!names.has(h.cell)) {
        const g = new Var(said.last.push(fn.blocks.length) - 1, VK.Temp, h.v.type);
        const c = new Cell(h.cell.base, h.cell.inLocal, h.cell.place, 0, true);
        g.isGhost = c.isExact = true;
        said.origins.set((c.constant = g), c);
        names.set(h.cell, g);
      }
      s.below.push(...s.below.filter(d => d.b === h.v).map(d => new Difference(d.a, names.get(h.cell)!, d.c)));
      s.ranges.push(...s.ranges.filter(r => r.v === h.v).map(r => new Range(names.get(h.cell)!, r.lo, r.hi)));
    }
  }
  for (let i = states.length - 1; i >= 0; i--) {
    const s = states[i];
    s.ranges.push(...s.ranges.map(r => new Range(r.v, r.lo + below(2), r.hi - below(2))));
    s.below.push(...s.below.map(d => new Difference(d.a, d.b, d.c - 1)), ...s.below.map(d => new Difference(d.b, d.a, -d.c)));
    for (const other of [states[below(states.length)], ...states.slice(Math.max(i - 4, 0), i)]) {
      s.ranges.push(...other.ranges.slice(0, 20));
      s.below.push(...other.below.slice(0, 20));
      s.aliases.push(...other.aliases.slice(0, 20));
      s.held.push(...other.held.slice(0, 20));
    }
  }
  for (const cell of said.origins.values()) if (below(8) === 0) cell.isExact = !cell.isExact;
  const loaded: Ins[] = [];
  // A copy that is refused has all blocks walked from their starts, which hides what goes wrong from one to the next.
  const copies = below(3) === 0;
  for (const b of fn.blocks) {
    if (b.order > 0 && below(8) === 0) said.starts.delete(b);
    for (const ins of b.ins) {
      ins.claimed = ins.place !== null ? 255 : ins.checked || ins.name === "atLeast" ? NO_CHECK : 0;
      if (ins.op === Op.Br) ins.goes ??= below(2) === 0 ? ins.to : ins.other;
      if (!copies || (ins.op !== Op.Load && ins.op !== Op.Len && (ins.op !== Op.Bin || ins.dst!.type.kind !== TK.Int))) continue;
      ins.held ??= loaded.findLast(o => o.op === ins.op && o.sub === ins.sub && o.place?.type === ins.place?.type && o.dst !== ins.dst)?.dst ?? null;
      loaded.push(ins);
    }
  }
}

class Size {
  constructor(
    readonly index: int,
    readonly field: Field,
  ) {}
}

/** Removes the checks that cannot fail, and the loads whose result is known. */
export class Facts {
  private writes = new Map<Fn, Writes>();
  private lengths = new Map<int, number>();
  readonly zero: Var;
  readonly one: Var;
  readonly tailLengths = new Set<Field>();
  readonly tailed: ClassInfo[];
  /** The checks that are there because the certifier does not see why they could be left out. */
  readonly restored: Diag[] = [];
  paranoid = false;
  lies = 0;
  private lastSaid: Certificate | null = null;
  private readonly meant = new Map<Block, State>();
  private readonly tellsRestored: boolean = getenv("DOUGH_RESTORED") !== undefined;
  traced = "";

  constructor(
    readonly p: Program,
    public reach: Reach,
  ) {
    this.zero = p.constant(p.types.range(0, 0), 0, "");
    this.one = p.constant(p.types.range(1, 1), 1, "");
    this.tailed = p.classes.filter(c => c.tailLength !== null);
    for (const c of this.tailed) this.tailLengths.add(c.tailLength!);
  }

  private sizes = new Map<Fn, Size | null>();

  /** Who calls the constructor shows that there is as much room, and the constructor counts on it. */
  sizeGivenTo(fn: Fn): Size | null {
    if (!fn.isCtor) return null;
    if (this.sizes.has(fn)) return this.sizes.get(fn) ?? null;
    const origin = (v: Var): int => (v.defs !== 1 || v.addressed ? -1 : v.def !== null && v.def.op <= Op.Conv ? origin(v.def.a!) : fn.params.indexOf(v));
    let size: Size | null = null;
    this.sizes.set(fn, null);
    countDefinitions(fn);
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        const field = ins.op === Op.Store ? (ins.place!.projs.at(0)?.field ?? null) : null;
        const inner = ins.op === Op.Call ? this.sizeGivenTo(ins.fn!) : null;
        if (field !== null && this.tailLengths.has(field) && origin(ins.place!.base) === 0 && origin(ins.a!) > 0) size = new Size(origin(ins.a!), field);
        if (inner !== null && origin(ins.args[0]) === 0 && origin(ins.args[inner.index]) > 0) size = new Size(origin(ins.args[inner.index]), inner.field);
      }
    }
    this.sizes.set(fn, size);
    return size;
  }

  forgetAllBut(fns: Set<Fn>, types: Set<Type>, keys: Set<int>): void {
    const numbers = new Int32Array(this.shapes.length).fill(-1);
    let next = 0;
    for (let i = 0; i < numbers.length; i++) if (types.has(this.shapes[i])) numbers[i] = next++;
    const left = this.shapes.filter(t => types.has(t));
    this.shapes = [];
    this.similar = new Map<i32, Gc<Type[]>>();
    this.ids = new Map<Type, int>([...this.ids].filter(([t]) => types.has(t)).map(([t, id]): [Type, int] => [t, numbers[id]]));
    for (const id of this.ids.values()) check(id >= 0);
    for (const t of left) this.addShape(t);
    const done = new Map<Writes, Writes>(), byText = new Map<string, Writes>();
    const shorter = (w: Writes): Writes => {
      if (done.has(w)) return done.get(w)!;
      const made = w.within(numbers, keys), text = made.spelled();
      if (!byText.has(text)) byText.set(text, made);
      done.set(w, byText.get(text)!);
      return byText.get(text)!;
    };
    this.writes = new Map<Fn, Writes>([...this.writes].filter(([fn]) => fns.has(fn)).map(([fn, w]): [Fn, Writes] => [fn, shorter(w)]));
    this.lengths = only(this.lengths, key => keys.has(key));
    this.sizes = only(this.sizes, fn => fns.has(fn));
    this.merged = new Map<Slot | Type, Writes>();
    this.withThreads.clear();
    this.parts = new Map<Type, Writes>();
  }

  writesOf(fn: Fn): Writes {
    return this.writes.get(fn)!;
  }

  knowsWritesOf(fn: Fn): boolean {
    return this.writes.has(fn);
  }

  private merged = new Map<Slot | Type, Writes>();

  /** What `reach` does not know of yet does nothing that what it has been adopted by does not do. */
  writesBehind(call: Ins): Writes {
    const own = this.writesOfTargets(call);
    if (!own.meets || call.isSolo) return own;
    let all = this.withThreads.get(own);
    if (all !== undefined) return all;
    this.withThreads.set(own, (all = own.isPartOf(this.ofThreads) ? this.ofThreads : this.ofThreads.copy()));
    all.addAll(own);
    return all;
  }

  private readonly ofThreads = new Writes();
  private readonly withThreads = new Map<Writes, Writes>();

  private writesOfTargets(call: Ins): Writes {
    if (call.op === Op.Call) return this.writesOf(call.fn!);
    let w = this.merged.get(call.slot ?? call.ty!);
    if (w !== undefined) return w;
    this.merged.set(call.slot ?? call.ty!, (w = new Writes()));
    for (const t of this.reach.targets(call)) w.addAll(this.writesOf(t));
    return w;
  }

  /** What every buffer that is ever stored under `key` has at least. */
  leastLength(key: int): number {
    return this.lengths.get(key) ?? 0;
  }

  /** The program tests it. */
  madeLonger(global: Var | null, length: int): void {
    if (global === null) return;
    if (!global.own) throw new Error(global.name + " can change");
    this.p.promised.set(global, length);
    this.lengths.set(global.index, length);
  }

  private isOwn(fn: Fn, place: Place, depth: int = 0): boolean {
    const v = place.base, isFrom = (p: Place): boolean => depth < 8 && this.isOwn(fn, p, depth + 1);
    const isKnown = (part: Var): boolean => (part.type.isPart() || (part.type.kind === TK.Slice && !part.type.lasts)) && part.kind === VK.Temp && !part.addressed;
    if (isKnown(v)) {
      const isPartOf = (whole: Var): boolean => isKnown(whole) && isFrom(new Place(whole, false, [], whole.type));
      const isSo = (ins: Ins): boolean => ins.op === Op.Zero || (ins.op === Op.Borrow && (v.type.isPart() || !isAliased(this.p, ins.place!.type)) && isFrom(ins.place!)) || ((ins.op === Op.Mov || ins.name === "typedSub") && isPartOf(ins.a ?? ins.args[0]));
      const isReplaced = (ins: Ins): boolean => (ins.op === Op.Store || ins.op === Op.MoveIn) && ins.place!.base === v && ins.place!.projs.length === 0;
      return fn.blocks.every(b => b.ins.every(ins => (ins.dst !== v || isSo(ins)) && !isReplaced(ins)));
    }
    if (goesThroughView(this.p, place, place.projs.length)) return false;
    if (!place.deref) return place.base.kind !== VK.Global;
    if (fn.isCtor && place.base === fn.params[0]) return true;
    const def = place.base.defs === 1 ? place.base.def : null;
    const isCopy = (ins: Ins): boolean => ins.op === Op.Mov && isFrom(new Place(ins.a!, true, [], v.type));
    if (def === null) return v.defs > 1 && v.kind === VK.Temp && !v.addressed && fn.blocks.every(b => b.ins.every(ins => ins.dst !== v || isCopy(ins)));
    return (def.op === Op.New && !fn.resumable) || (isCopy(def) && !v.addressed) || ((def.op === Op.Borrow || def.op === Op.Addr) && this.isOwn(fn, def.place!));
  }

  private lengthMade(v: Var): number {
    const def = v.defs === 1 ? v.def : null;
    if (def === null) return 0;
    if (def.op === Op.Mov || (def.op === Op.Conv && v.type.lasts)) return this.lengthMade(def.a!);
    const isMade = def.name === "typedNew" || def.name === "typedStale" || def.name === "fixedNew" || def.name === "stackNew" || def.name === "weakNew" || def.name === "reserve" || (def.fn?.name === "fixed" && def.fn.module.isLib);
    if (!isMade) return 0;
    let n = def.args[0];
    while (n.defs === 1 && n.def !== null && (n.def.op === Op.Mov || (n.def.op === Op.Conv && !n.def.wraps))) n = n.def.a!;
    return n.kind === VK.Const ? n.num : n.type.lo;
  }

  private ids = new Map<Type, int>();
  private shapes: Type[] = [];
  private similar = new Map<i32, Gc<Type[]>>();

  /** The same for types that pass for each other. */
  private plain(type: Type): Type {
    const ts = this.p.types;
    const t = ts.plain(type);
    const isBuffer = (this.p.guest !== null || this.p.sharesBuffers) && (t.kind === TK.Typed || (t.kind === TK.Slice && t.name !== ""));
    const hasBytes = isBuffer || t.kind === TK.Fixed && t.elem!.kind === TK.Int && t.elem!.lo === 0 && (t.elem!.hi === 255 || t.elem!.hi === 65535);
    return hasBytes ? ts.typed(ts.u8, "Uint8Array") : t.kind === TK.Fixed ? ts.fixed(t.elem!) : t.kind === TK.Slice || t.room > 0 ? ts.owned(ts.viewed(ts.borrowed(t))) : t;
  }

  /** The first that has been seen of that shape. */
  representative(type: Type): Type | null {
    const id = this.ids.get(type);
    if (id !== undefined) return this.shapes[id];
    const plain = this.plain(type);
    return this.similar.get(this.p.types.outline(plain))?.find(o => this.p.types.sameShape(o, plain)) ?? null;
  }

  private addShape(t: Type): void {
    const outline = this.p.types.outline(t);
    if (!this.similar.has(outline)) this.similar.set(outline, []);
    this.similar.get(outline)!.push(t);
    this.ids.set(t, this.shapes.push(t) - 1);
  }

  idOf(type: Type): int {
    let id = this.ids.get(type);
    if (id === undefined) {
      const same = this.representative(type) ?? this.plain(type);
      if (!this.ids.has(same)) this.addShape(same);
      id = this.ids.get(same)!;
      this.ids.set(type, id);
    }
    return id;
  }

  ownersIn(t: Type, visit: (id: int) => void): void {
    if (t.kind === TK.Struct) for (const f of t.cls!.fields) this.ownersIn(f.type, visit);
    else if (t.kind === TK.Union) for (const m of t.members) this.ownersIn(m, visit);
    else if (t.kind === TK.Slice || this.p.types.needsDrop(t)) visit(this.idOf(t));
  }

  /** For `Writes.owners`. */
  eachOwner(ins: Ins, visit: (id: int) => void): void {
    if ((ins.op === Op.MoveIn || ins.op === Op.Store) && !ins.place!.isInVariable(ins.place!.projs.length)) this.ownersIn(ins.place!.type, visit);
    if (ins.op === Op.Conv && ins.dst!.type.kind === TK.Box) this.ownersIn(ins.dst!.type.elem!, visit);
    if (ins.op !== Op.Prim) return;
    for (let i = 0; i < ins.cases.length; i++) {
      const a = ins.args[i];
      if (ins.cases[i] === 0) continue;
      this.ownersIn(a.type.kind === TK.Ref ? a.type.elem!.elem! : a.type.elem!, visit);
      if (a.type.kind !== TK.Ref) continue;
      const from = a.defs === 1 && a.def?.op === Op.Borrow ? a.def.place! : null;
      if (ins.cases[i] === 2 && (from === null || !from.isInVariable(from.projs.length))) visit(this.idOf(a.type.elem!));
    }
  }

  private parts = new Map<Type, Writes>();
  private readonly noParts = new Writes();

  /** The fields and elements that are inside of a `t`. */
  partsOf(t: Type): Writes {
    if (t.kind !== TK.Struct && t.kind !== TK.Union && t.room === 0) return this.noParts;
    let w = this.parts.get(t);
    if (w === undefined) {
      w = new Writes();
      if (t.room > 0) w.arrays.add(this.idOf(t) * 2 + 1);
      if (t.room > 0) w.addAll(this.partsOf(t.elem!));
      for (const m of t.members) w.addAll(this.partsOf(m));
      for (const f of t.kind === TK.Struct ? t.cls!.fields : []) {
        w.keys.add(f.key);
        if (f.shadow >= 0) w.keys.add(f.shadow);
        w.addAll(this.partsOf(f.type));
      }
      this.parts.set(t, w);
    }
    return w;
  }

  private note(fn: Fn, ins: Ins, w: Writes): void {
    this.eachOwner(ins, t => void w.owners.add(t));
    if (ins.op === Op.Prim) {
      // See `Stages.changes`.
      if (this.p.staged !== null && (ins.name.endsWith("InField") || ins.name === "goToStage")) w.keys.add(this.p.staged.fields.at(-2)!.key);
      for (let i = 0; i < ins.cases.length; i++) {
        const a = ins.args[i];
        const mayBeShared = this.p.guest !== null || (this.p.sharesBytes && a.type.name === "Uint8Array");
        if (ins.cases[i] === 0 || (!mayBeShared && this.isOwn(fn, new Place(a, true, [], a.type)))) continue;
        const array = a.type.kind === TK.Ref ? a.type.elem! : a.type;
        w.arrays.add(this.idOf(array) * 2 + 1);
        if (ins.cases[i] === 2) w.arrays.add(this.idOf(array) * 2);
        w.addAll(this.partsOf(array.elem!));
      }
    }
    if (ins.op !== Op.Store && ins.op !== Op.MoveIn && ins.op !== Op.MoveOut) return;
    const place = ins.place!;
    const last = place.projs.length > 0 ? place.projs[place.projs.length - 1] : null;
    const key = last === null ? (place.base.kind === VK.Global ? place.base.index : -1) : (last.field?.key ?? -1);
    if (key >= 0 && ins.a !== null && (place.type.kind === TK.Typed || place.type.kind === TK.Fixed || place.type.lasts)) {
      if (this.isSettled) this.isShorter ||= this.lengthMade(ins.a) < this.leastLength(key);
      else this.lengths.set(key, Math.min(this.lengths.get(key) ?? Infinity, this.lengthMade(ins.a)));
    }
    if (this.isOwn(fn, place)) return;
    const isNamed = last === null ? !place.deref : last.kind !== PK.Unbox;
    w.structs ||= !isNamed && place.type.kind >= TK.Struct && (place.type.kind !== TK.Union || place.type.has(TK.Struct));
    w.addAll(this.partsOf(place.type));
    if (key >= 0) w.keys.add((last?.field?.shadow ?? -1) >= 0 ? last!.field!.shadow : key);
    else if (place.projs.at(0)?.field?.owner.isDeclared === true && place.projs[0].field!.shadow >= 0) w.keys.add(place.projs[0].field!.shadow);
    else if (last !== null) w.arrays.add(this.idOf(last.from) * 2 + 1);
    else w.variables = w.wholes.add(this.idOf(place.type)) || true;
  }

  /** A variable of a module that nothing assigns again is its value. */
  private foldGlobals(): void {
    const values = new Map<Var, Var | null>();
    for (const fn of this.reach.fns) {
      for (const b of fn.blocks) {
        for (const ins of b.ins) {
          const g = ins.place?.base;
          if (g === undefined || g.kind !== VK.Global || ins.op === Op.Load) continue;
          const isFirst = !values.has(g) && fn.module.init === fn && ins.op === Op.Store && ins.a!.kind === VK.Const && ins.a!.type.kind === TK.Bool;
          values.set(g, isFirst ? ins.a : null);
        }
      }
    }
    for (const fn of this.reach.fns) {
      for (const b of fn.blocks) {
        for (const ins of b.ins) {
          const value = ins.op === Op.Load ? values.get(ins.place!.base) : null;
          if (value == null || ins.place!.base.checkedInit) continue;
          ins.op = Op.Mov;
          ins.a = value;
          ins.place = null;
        }
      }
    }
  }

  run(groups: Fn[][]): void {
    this.foldGlobals();
    for (const group of groups) {
      const w = new Writes();
      for (const fn of group) this.writes.set(fn, w);
      for (const fn of group) {
        this.reach.callees.get(fn)?.forEach(callee => void (this.writesOf(callee) !== w && w.addAll(this.writesOf(callee))));
        for (const b of fn.blocks) for (const ins of b.ins) this.note(fn, ins, w);
      }
    }
  }

  /** Whatever has become of the calls since the groups were found. */
  follow(reach: Reach): void {
    this.reach = reach;
    this.isSettled = true;
    for (const fn of reach.fns) if (fn.name === "$meanwhile") this.writesOf(fn).meets = startsThreads(reach);
    for (let again = true; again; ) {
      again = false;
      for (const fn of reach.fns) for (const callee of reach.callees.get(fn)!) again = this.writesOf(fn).addAll(this.writesOf(callee)) || again;
    }
    for (const fn of reach.fns) if (isRoot(fn)) this.ofThreads.addAll(this.writesOf(fn));
  }

  /** `fn` does nothing that `like` does not do. */
  adopt(fn: Fn, like: Fn): void {
    this.writes.set(fn, this.writesOf(like));
    this.adopted.add(fn);
  }

  /** What it was known to write until now */
  nowWrites(fn: Fn, all: Writes): Writes {
    const before = this.writesOf(fn);
    this.writes.set(fn, all);
    return before;
  }

  /** It has no body here. */
  adoptAll(fn: Fn, like: Fn[]): void {
    const all = new Writes();
    for (const each of like) all.addAll(this.writesOf(each));
    this.writes.set(fn, all);
    this.adopted.add(fn);
  }

  isAdopted(fn: Fn): boolean {
    return this.adopted.has(fn);
  }

  private readonly adopted = new Set<Fn>();
  private isShorter = false;
  private isSettled = false;

  private tellWhatIsWritten(fn: Fn, known: Writes): void {
    const wasShorter = this.isShorter;
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        const w = new Writes();
        this.isShorter = false;
        this.note(fn, ins, w);
        for (const t of this.reach.targets(ins)) w.addAll(this.writesOf(t));
        if (known.copy().addAll(w) || this.isShorter) console.error("written in " + fn.name + ": " + instruction(ins).trim());
      }
    }
    this.isShorter = wasShorter;
  }

  private keepsWithin(fn: Fn): boolean {
    const w = new Writes();
    this.isShorter = false;
    for (const b of fn.blocks) for (const ins of b.ins) this.note(fn, ins, w);
    const known = this.writesOf(fn);
    let isWithin = w.isPartOf(known) && !this.isShorter;
    for (const b of fn.blocks) for (const ins of b.ins) for (const t of this.reach.targets(ins)) isWithin &&= this.writesOf(t).isPartOf(known);
    if (!isWithin) this.tellWhatIsWritten(fn, known);
    return isWithin;
  }

  nothingKnown(): State {
    return new State();
  }

  private examine(fn: Fn, isMade: boolean, patience: number, isBold: boolean = true): number[] {
    const order = new Order(fn);
    const prover = new Prover(this, fn, order, isMade, patience);
    prover.run(isBold);
    lap("prove");
    if (this.lies > 0) for (const [b, s] of prover.said.starts) this.meant.set(b, new State()).get(b)!.assign(s);
    if (this.lies > 0) lie(fn, prover.said, this.lies);
    if (this.lies > 0) this.lastSaid = prover.said;
    if (this.paranoid) doubt(fn, prover.said);
    const edits = this.paranoid ? [] : new Certifier(this, fn, prover.said, order).run();
    lap("certify");
    if (!this.keepsWithin(fn)) return [Edit.WritesMore, 0, 0];
    if (!isBold || !edits.some((what, i) => i % 3 === 0 && what === Edit.Wrong)) return edits;
    for (const b of fn.blocks) for (const ins of b.ins) ins.withdrawClaims();
    return this.examine(fn, isMade, patience, false);
  }

  /** What is not safe. */
  private conclude(fn: Fn, edits: number[]): Diag[] {
    const wrong: Diag[] = [];
    if (!this.paranoid) apply(fn, edits, this.tellsRestored ? this.restored : null, wrong);
    if (this.lastSaid !== null && !fn.module.isLib) insist(this.p.types, fn, this.lastSaid, this.meant);
    for (const d of wrong) d.fn = fn;
    fn.certified = summaryOf(fn);
    return this.lies === 0 ? wrong : [];
  }

  prove(fn: Fn, patience: number = Infinity): void {
    breathe(1 / 16);
    countDefinitions(fn);
    this.p.diags.push(...this.conclude(fn, this.examine(fn, false, patience)));
  }

  proveAll(fns: Fn[]): void {
    for (const fn of fns) countDefinitions(fn);
    for (const fn of fns) this.sizeGivenTo(fn);
    const all = this.paranoid || this.lies > 0 || this.traced !== "" ? null : inParallel(fns, fn => this.examine(fn, false, Infinity));
    for (let i = 0; i < fns.length; i++) {
      if (all === null) this.prove(fns[i]);
      else this.p.diags.push(...this.conclude(fns[i], all[i]));
    }
  }

  /** For what an extension has written or changed. */
  /** By what is tested on the only way to a place, if that is enough. It takes less time, and leaves more checks. */
  proveBriefly(fn: Fn, patience: number): void {
    if (this.paranoid || this.lies > 0) return this.prove(fn, patience);
    countDefinitions(fn);
    const said = new Certificate();
    for (const v of fn.vars) said.last.push(fn.blocks.length);
    for (const b of fn.blocks) for (const ins of b.ins) if (ins.checked || ins.place !== null) ins.claimed = -1;
    const edits = new Certifier(this, fn, said, new Order(fn)).run();
    lap("certify");
    if (this.keepsWithin(fn) && !edits.some((what, i) => i % 3 === 0 && what === Edit.Wrong)) return void this.conclude(fn, edits);
    for (const b of fn.blocks) for (const ins of b.ins) ins.withdrawClaims();
    this.prove(fn, patience);
  }

  proveTheRest(fns: Fn[]): void {
    this.p.instead?.forEach((other, fn) => this.adopt(other, fn));
    for (const fn of fns) {
      if (fn.isElsewhere || fn.certified === summaryOf(fn)) continue;
      this.adopt(fn, fn);
      this.prove(fn);
    }
  }

  /** For what a program has put together from instructions that have their checks. Why it is not to be used, if it is not. */
  proveMade(fn: Fn): string {
    countDefinitions(fn);
    return this.conclude(fn, this.examine(fn, true, Infinity)).at(0)?.message ?? "";
  }
}
