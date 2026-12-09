"use dough";
import { Ins, Var } from "./ir.ts";
import { Pledges } from "./pledges.ts";
import { Program } from "./program.ts";
import { ClassInfo, Field, Rep, TK, Type } from "./types.ts";

/** The number of the class that is `Staged`. Those of the stages follow. */
export const STAGED = 32768;
export const MOST_STAGES = 16383;
/** From here on they are for the classes of guests. */
export const FIRST_DECLARED = 12288;
/** And from here on the numbers of fields. */
export const DECLARED_FIELDS = 1 << 20;
/** What a specializer adds to a stage to tell it from other marks. */
export const MARKED = 1 << 24;

const ANY = [TK.Undef, TK.Null, TK.Bool, TK.F64, TK.Str, TK.Any, TK.Class];

export class Range {
  constructor(
    readonly low: int,
    readonly high: int,
  ) {}
}

/**
 * Classes below the one that is `Staged`. They form a tree, in which each adds fields. An object is made as one of them, which its last
 * stage names for good. Its stage says which of the fields are set. It goes on to stages that have more, or back to 0.
 */
export class Stages {
  readonly base: ClassInfo;
  /** It adds nothing. */
  readonly root: ClassInfo;
  /** By stage: the first class that has the fields that are set. */
  readonly nodes: ClassInfo[];
  /** By stage: the class of all objects that get there. */
  readonly goals: ClassInfo[];
  private readonly parents: int[] = [0];
  readonly furthest: int[] = [0];
  /** By stage: what `isClear` has to say for an object not to have gone back. 0: nothing says so. */
  readonly bits: int[] = [0];

  get pledges(): Pledges {
    return this.p.pledges;
  }

  /** By stage: the number of the field that has been set to get there. */
  readonly added: int[] = [0];
  /** The last stages. */
  readonly finals = new Set<int>();
  /** From 1 on. */
  readonly fields: Field[];
  /** The stages of the objects that were put in a field. */
  readonly held = new Map<Field, Range>();
  private readonly tests = new Map<string, Type>();
  private readonly classes: ClassInfo[] = [];
  /** The plan has been checked, and cannot change. */
  isSealed = false;

  constructor(readonly p: Program) {
    this.base = p.staged!;
    this.root = this.below(this.base, "");
    for (const f of this.base.fields) this.root.fields.push(f);
    this.nodes = [this.base];
    this.goals = [this.base];
    this.fields = [this.base.fields[0]];
  }

  below(parent: ClassInfo, name: string): ClassInfo {
    const c = this.p.newClass("{" + name + "}");
    c.base = parent;
    c.resolved = c.isStage = true;
    this.p.typeFor(c, TK.Class);
    if (!this.isSealed) this.classes.push(c);
    return c;
  }

  private mayChange(c: ClassInfo | null = null): void {
    if (this.isSealed || (c !== null && this.inUse.has(c))) throw new Error("The stages are in use");
  }

  private readonly inUse = new Set<ClassInfo>();
  private stagesInUse = 0;
  /** The identity of what has been added to, or 0. */
  before: number = 0;

  /** More can be added. What there is stays as it is. */
  reopen(): void {
    this.before = this.identity();
    this.stagesInUse = this.nodes.length;
    for (const c of this.classes) this.inUse.add(c);
    this.lasts.clear();
    this.isSealed = false;
  }

  /** Whatever is added later may start from there. */
  keepOpen(stage: int): void {
    this.reach(stage, this.root);
  }

  canMake(final: int): boolean {
    for (let s = final; s !== 0; s = this.parents[s]) if (this.goals[s] === this.base || !this.nodes[final].extendsClass(this.goals[s])) return false;
    return true;
  }

  private addsWords(c: ClassInfo): boolean {
    const isWord = (t: Type): boolean => (t.kind === TK.Union ? t.rep !== Rep.Tagged && t.members.every(isWord) : t.open === null && !t.isRaw && (t === this.p.types.i32 || ANY.includes(t.kind)));
    const inherited = c.base!.fields;
    return c.fields.every((f, i) => (i < inherited.length ? f === inherited[i] : f.owner === c && f.index === i && isWord(f.type))) && c.fields.length >= inherited.length;
  }

  /** The numbers say what the tree says. */
  seal(): void {
    const owners = this.nodes.map(() => this.base);
    let isSound = this.base.tail === null;
    for (const c of this.classes) {
      if (c.fields.length === 0) for (const f of c.base!.fields) c.fields.push(f);
      isSound &&= c.cid > STAGED && c.lastCid >= c.cid && (c.lastCid < STAGED + owners.length || c === this.root) && this.addsWords(c);
      for (let s = c.cid - STAGED; isSound && s <= c.lastCid - STAGED && s < owners.length; s++) {
        isSound = owners[s] === c.base;
        owners[s] = c;
      }
    }
    for (const final of this.finals) isSound &&= final > 0 && owners[final] === this.nodes[final];
    if (!isSound) throw new Error("The stages are not in order");
    this.isSealed = true;
  }

  begin(c: ClassInfo): void {
    this.mayChange(c);
    c.cid = STAGED + this.nodes.length;
  }

  end(c: ClassInfo): void {
    this.mayChange(c);
    c.lastCid = STAGED + (c === this.root ? MOST_STAGES : this.nodes.length - 1);
  }

  /** The next stage. */
  stage(node: ClassInfo, parent: int): int {
    this.mayChange();
    if (this.nodes.length > FIRST_DECLARED) throw new Error("Too many stages");
    for (let s = parent; s !== 0; s = this.parents[s]) this.furthest[s] = this.nodes.length;
    this.furthest.push(this.nodes.length);
    this.parents.push(parent);
    this.goals.push(this.base);
    this.bits.push(0);
    this.added.push(0);
    return this.nodes.push(node) - 1;
  }

  private common(a: ClassInfo, b: ClassInfo): ClassInfo {
    let c = a;
    while (!b.extendsClass(c)) c = c.base!;
    return c;
  }

  makes(final: int): void {
    this.finals.add(final);
    this.reaches(final, final);
  }

  /** An object with this last stage can get there. */
  reaches(final: int, stage: int): void {
    this.mayChange();
    for (let s = stage; s !== 0; s = this.parents[s]) this.reach(s, this.nodes[final]);
  }

  private reach(stage: int, c: ClassInfo): void {
    const goal = this.goals[stage] === this.base ? c : this.common(this.goals[stage], c);
    if (stage < this.stagesInUse && goal !== this.goals[stage]) throw new Error("The stage is in use");
    this.goals[stage] = goal;
  }

  firstOf(final: int): int {
    let s = final;
    while (this.parents[s] !== 0) s = this.parents[s];
    return s;
  }

  /** Those after the first */
  stepsTo(final: int): int[] {
    const all: int[] = [];
    for (let s = final; this.added[s] !== 0; s = this.parents[s]) all.unshift(s);
    return all;
  }

  /** Parents come first. The number of the field. */
  add(c: ClassInfo, type: Type, held: Range | null): int {
    this.mayChange(c);
    if (c.fields.length === 0) for (const f of c.base!.fields) c.fields.push(f);
    const f = this.p.addField(c, "$" + c.fields.length, type);
    f.shadow = this.changes().key;
    if (held !== null) this.held.set(f, held);
    return this.fields.push(f) - 1;
  }

  /** The fields that are set at the stage, in the order in which they were. */
  setAt(stage: int): Field[] {
    const all: Field[] = [];
    for (let s = stage; this.added[s] !== 0; s = this.parents[s]) all.unshift(this.fields[this.added[s]]);
    return all.every(f => this.goals[stage].extendsClass(f.owner)) ? all : [];
  }

  /** What is read from a field that is not set. */
  unsetOf(f: Field): Type | null {
    return f.type.kind === TK.Union ? (f.type.member(TK.Undef) ?? f.type.member(TK.Null)) : null;
  }

  /** What can write this field can write the added ones, and change the stage. */
  changes(): Field {
    return this.base.fields[this.base.fields.length - 2];
  }

  private readonly lasts = new Map<int, int>();
  private readonly allBits = new Map<int, int>();

  /** With all that can follow. */
  closed(low: int, high: int): Range {
    const known = this.lasts.get(low * 65536 + high);
    if (known !== undefined) return new Range(low, known);
    let last = high;
    for (let s = low; s <= last; s++) last = Math.max(last, this.furthest[s]);
    this.lasts.set(low * 65536 + high, last);
    return new Range(low, last);
  }

  bitsOf(low: int, high: int): int {
    let all = this.allBits.get(low * 65536 + high) ?? -1;
    if (all >= 0) return all;
    all = this.bits.slice(low, high + 1).includes(0) ? 0 : this.pledges.uniteAll(this.bits.slice(low, high + 1));
    this.allBits.set(low * 65536 + high, all);
    return all;
  }

  /** The class of all that is ever in the range. */
  roomIn(r: Range): ClassInfo {
    let c = this.goals[r.low];
    for (let s = r.low + 1; s <= r.high && c !== this.root; s++) c = this.common(c, this.goals[s]);
    return c;
  }

  /** For what can be put in the field. */
  testFor(f: Field): Type {
    const held = this.held.get(f);
    if (held === undefined) return f.type;
    return f.type.kind === TK.Union ? this.p.types.union(f.type.members.map(m => (m.kind === TK.Class ? this.test(held) : m))) : this.test(held);
  }

  enter(primitive: Ins, object: Var, stage: int): void {
    primitive.name = "enterStage";
    primitive.args = [object];
    primitive.stage = stage;
  }

  /** Of all that the collector and compiled code take for granted. */
  identity(): number {
    const name = (t: Type): string => (t.kind === TK.Union ? t.members.map(name).join("|") : t.cls?.isStage === true ? t.cls.cid + ":" + t.cls.lastCid : t.toString());
    const text = [...this.finals].join() + this.goals.map((c, s) => name(c.type!) + name(this.nodes[s].type!) + this.added[s]).join() + this.fields.map(f => name(f.owner.type!) + f.index + name(f.type)).join();
    let one = 1;
    let other = 0;
    for (let i = 0; i < text.length; i++) {
      one = (Math.imul(one, 31) + text.charCodeAt(i)) | 0;
      other = Math.imul(other ^ text.charCodeAt(i), 16777619);
    }
    return (one >>> 12) * 4294967296 + (other >>> 0) + 1;
  }

  /** For an `Is` that asks for the stage. No variable has this type. */
  test(r: Range): Type {
    let t = this.tests.get(r.low + ":" + r.high);
    if (t === undefined) {
      if (!this.isSealed || r.low < 0 || r.high < r.low || r.high >= this.nodes.length) throw new Error("There are no such stages");
      const c = this.below(this.roomIn(r), r.low + ":" + r.high);
      c.cid = STAGED + r.low;
      c.lastCid = STAGED + r.high;
      c.isPassing = true;
      this.tests.set(r.low + ":" + r.high, (t = c.type!));
    }
    return t;
  }
}
