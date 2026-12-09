"use dough";
import { Shared } from "./shared.ts";
import { AtOnce } from "./at-once.ts";
import { check, crc32c8, getenv } from "dough";
import { GUEST_CLASSES } from "./guest.ts";
import { Op } from "./ir.ts";
import { only } from "./prune.ts";
import { Reach } from "./reach.ts";
import { Program } from "./program.ts";
import { FIRST_DECLARED, MOST_STAGES, STAGED } from "./stages.ts";
import { ClassInfo, Field, Rep, TK, Type, Types } from "./types.ts";
import { mayLodge, wayToRoom } from "./lodging.ts";

export const enum KindOf {
  Cell,
  /** The elements of an array, or what a `Box` holds. */
  Buffer,
  Fixed,
  Frame,
}

/** Memory that has held one kind of thing never holds another. */
export class Kind {
  trace = "0";
  /** In place of a tracer: a bit for each word of the head with the address of a cell, the same for those that may point into one, and `ROW_FORM`. */
  form = "{0}";
  /** For a large stage: the numbers of these words, and 0. */
  words = "0";
  /** A tracer besides the form, if that has words which may be numbers. */
  exact = "0";
  isVague = false;
  /** 0 if it varies. */
  size: int = 0;
  /** What every cell begins with, or 0. */
  cid: int = 0;
  /** What the collector may put in place of an element, or 0. */
  blank: int = 0;
  hides = false;
  /** Of a frame: it may hold a resource or a secret. */
  owes = false;
  /** What moves and clears elements that `hasTurns`. */
  rows = "0";
  hasTurns = false;
  /** While there are threads, a span of it is for one of them. */
  isPrivate = false;
  /** And the first thread does not get at it when the others have ended. */
  staysBehind = false;
  isRaw = false;
  /** See lodging.ts */
  lodge = "0";
  /** It is the list of a `Map` that may go by addresses. */
  hasKeys = false;
  constructor(
    readonly index: int,
    readonly of: KindOf,
    readonly type: Type | null,
  ) {}
}

export class Shape {
  size: int = 0;
  align: int = 1;
  readonly order: Field[] = [];
  /** Those that are in the room that the one before has to spare */
  readonly guests = new Set<Field>();
}

/** A stretch of bytes that holds a `what`. */
class Part {
  constructor(
    readonly from: int,
    readonly to: int,
    readonly what: string,
  ) {}
}

function roundUp(n: int, to: int): int {
  return (n + to - 1) & -to;
}

/** bun/cc keeps the tokens of all functions if `__COUNTER__` occurs anywhere in the text. */
export function cString(s: string, isWide: boolean = false): string {
  let out = isWide ? 'u"' : '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 32 && c < 127 && c !== 34 && c !== 92 && c !== 63 && !(c === 95 && i >= 6 && s.startsWith("UNTER_", i - 6))) out += s[i];
    else if (c > 255 && isWide) out += "\\x" + c.toString(16) + (i + 1 < s.length && s.charCodeAt(i + 1) < 128 ? '""' : "");
    else if (c < 64 && (i + 1 === s.length || (s.charCodeAt(i + 1) & ~7) !== 48)) out += "\\" + (c < 8 ? "" : String(c >> 3)) + (c & 7);
    else out += "\\" + (c >> 6) + ((c >> 3) & 7) + (c & 7);
  }
  return out + '"';
}

function withoutZeros(s: string): string {
  const all: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c !== 0) all.push(i === 0 || s.charCodeAt(i - 1) === 0 ? "[" + i + "]=" + c : String(c));
  }
  return "{" + (all.length === 0 ? "0" : all.join()) + "}";
}

function checksum(s: string, shift: int, start: i32): i32 {
  const count = s.length, places: int[] = count === 0 ? [] : count < 4 ? [0, count >> 1, count - 1] : count < 8 ? [0, 1, 2, 3, count - 4, count - 3, count - 2, count - 1] : [];
  for (let i = 0; count >= 8 && i < ((count - 1) >> 3) * 8; i++) places.push(i);
  for (let i = count - 8; i >= 0 && i < count; i++) places.push(i);
  let sum = start;
  for (let i = 0; i < Math.max(places.length, 8); i++) sum = crc32c8(sum >>> 0, i < places.length ? (s.charCodeAt(places[i]) >> shift) & 255 : 0) | 0;
  return sum;
}

/** As `computeHash` in lib/string.ts. */
export function hashOf(s: string): u32 {
  const h = Math.imul(checksum(s, 0, s.length) ^ Math.imul(checksum(s, 8, 0), 0x85ebca6b), 0x9e3779b1);
  return (h ^ (h >>> 15) | 0x40000000) & 0x7fffffff;
}

/** The C types, and the functions that follow from a type alone. */
export class Datum {
  constructor(
    readonly name: string,
    /** The type and the name. */
    readonly head: string,
    readonly value: string,
  ) {}
}

/** What stands beside the staged class begins there, so that one byte tells them. No number is larger than those of the stages. */
const HALF = STAGED / 2;

/** How a union that is copied stays sound while several threads write it. */
export const enum Way {
  NotRaced,
  /** What its members share is of the same type in both, or any bits will do. */
  Alike,
  /** One instruction loads or stores it. */
  AtOnce,
  /** Writers take turns, and count them beside the tag. A reader tries again if the count has changed. */
  InTurns,
}

/** What is larger goes between threads in pieces, with its padding. */
export const MOST_IN_LINE = 64;

const TOLD = 60000;

/** No cell has this number. */
export const NOBODY = 15;

export function numberOf(made: ClassInfo): int {
  if (made.cid === NOBODY) throw new Error(made.name + " has no number");
  return made.cid;
}

/** The same marks in less code. */
export function byCalls(marks: string): string {
  return marks.replaceAll("MARK(", "MARK_BY_CALL(").replaceAll("MARK_INSIDE(", "INSIDE_BY_CALL(");
}

/** So far it takes a byte to say where a field is. */
const NEAR = 128;

/** A signalling NaN. No operation gives one, and `number` has none but where buffers are shared. */
const NO_NUMBER = "0x7ff1000000000000ull";

export class Layout {
  readonly ts: Types;
  readonly typeDefs: string[] = [];
  readonly data: Datum[] = [];
  /** So many literals belong to the program that this is added to, or -1. */
  hostLiterals = -1;
  readonly protos: string[] = [];
  readonly helpers: string[] = [];
  readonly tracers: string[] = [];
  readonly kinds: Kind[] = [];
  private kindByKey = new Map<string, Kind>();
  private shapes = new Map<ClassInfo, Shape>();
  private defined = new Set<string>();
  private canon = new Map<Type, Type>();
  private canonByFields = new Map<string, Gc<Type[]>>();
  private literals = new Map<string, int>();
  private readonly texts: string[] = [];
  private tailElems = new Set<Type>();
  /** What may be pinned without a cell for itself. */
  private readonly inOthers = new Set<i32>();
  nextCid: i32 = 16;
  firstKind: int = 0;
  /** What is being written had better be short than fast. */
  isRare = false;

  constructor(
    readonly p: Program,
    reach: Reach,
  ) {
    this.ts = p.types;
    const g = p.guest;
    const mayBeMade = (c: ClassInfo): boolean => reach.liveClasses.has(c) || (c.isClosure ? reach.open.has(c.fnType!) : c === p.staged || c.isStage || (c.module?.isLib === true && c.targs.length === 0));
    for (const c of p.classes) if (g !== null || mayBeMade(c)) for (let at: ClassInfo | null = c; at !== null; at = at.base) this.found.add(at);
    if (p.isHost) this.nextCid += GUEST_CLASSES;
    if (g !== null) this.nextCid += g.from[1];
    if (g !== null) this.firstKind = (Number(g.host.get("kinds")!) | 0) + 4096 + g.from[0];
    for (const c of this.stagedLast(p.classes.filter(c => c.base === null && !c.isValue && !c.isIface))) this.number(c);
    this.found = new Set<ClassInfo>();
    for (const c of p.classes) if (c.tail !== null) this.tailElems.add(c.tail.type.elem!);
    for (const f of p.pinnedFields.values()) this.inOthers.add(p.pinKey(f.type));
    for (const f of p.pinnedFields.values()) if (p.types.isShelf(f.type)) this.inOthers.add(p.pinKey(f.type.elem!));
    for (const l of p.types.lastings) if (!p.types.isCopy(l.elem!)) this.inOthers.add(p.pinKey(l.elem!));
  }

  private stagedLast(classes: ClassInfo[]): ClassInfo[] {
    const leads = (c: ClassInfo): boolean => this.p.staged?.extendsClass(c) === true;
    return [...classes.filter(c => !leads(c)), ...classes.filter(leads)];
  }

  /** The number after those of all other classes. */
  beforeStaged: i32 = 0;

  /** The host has numbered it, or it is numbered like the host's stages. */
  private isNumbered(c: ClassInfo): boolean {
    const g = this.p.guest!, name = g.hostedAs(c);
    if (name === "" && !c.isDeclared) return false;
    const order = g.inOrder();
    const [first, last] = name !== "" ? g.host.get("class " + name)!.split(" ").map(n => Number(n) | 0) : [STAGED + FIRST_DECLARED + g.from[2] + order.indexOf(c), 0];
    c.cid = first;
    c.lastCid = name !== "" ? last : first + order.filter(o => o.extendsClass(c)).length - 1;
    for (const s of c.subs) if (!this.isNumbered(s)) throw new Error(s.name + " has been left out");
    return true;
  }

  /** The classes of which there can be an instance */
  private found = new Set<ClassInfo>();

  private number(c: ClassInfo): void {
    if (this.p.guest !== null && this.isNumbered(c)) return;
    if (!this.found.has(c)) {
      c.cid = c.lastCid = NOBODY;
      return c.subs.forEach(s => this.number(s));
    }
    if (c === this.p.staged) {
      if (this.nextCid >= STAGED) throw new Error("Too many classes");
      this.beforeStaged = this.nextCid;
      this.nextCid = STAGED;
    }
    const isHalved = c === this.p.staged?.base && c.isAbstract && c.subs.length === 2 && this.nextCid < HALF;
    if (isHalved) this.nextCid = HALF - 1;
    c.cid = this.nextCid++;
    for (const s of this.stagedLast([...c.subs.filter(it => it.lodges), ...c.subs.filter(it => !it.lodges)])) this.number(s);
    if (c === this.p.staged) this.nextCid += MOST_STAGES;
    c.lastCid = this.nextCid - 1;
    if (c.lastCid > 65535) throw new Error("Too many classes");
    for (const s of c.subs) if (isHalved && s !== this.p.staged) s.lastCid = STAGED - 1;
  }

  representative(t: Type): Type | null {
    return this.canon.get(t) ?? null;
  }

  forgetAllBut(types: Set<Type>, classes: Set<ClassInfo>, distant: Set<ClassInfo>): void {
    check(this.headers !== null && this.sharing !== null);
    this.shared = null;
    this.aligning = new Set<ClassInfo>([...this.aligning].filter(c => classes.has(c) || distant.has(c)));
    this.whole = new Set<Type>([...this.whole].filter(t => types.has(t)));
    this.mended = new Set<Type>([...this.mended].filter(t => types.has(t)));
    this.lax = new Set<Type>([...this.lax].filter(t => types.has(t)));
    this.shapes = only(this.shapes, c => classes.has(c));
    this.ends = only(this.ends, c => classes.has(c));
    this.canon = only(this.canon, t => types.has(t));
    for (const list of this.canonByFields.values()) list.push(...list.splice(0).filter(t => types.has(t)));
    this.canonByFields = only(this.canonByFields, (_, list) => list.length > 0);
    this.places = only(this.places, t => types.has(t));
    this.ways = only(this.ways, t => types.has(t));
    this.tagPlaces = only(this.tagPlaces, t => types.has(t));
    this.turns = only(this.turns, t => types.has(t));
    this.tags = only(this.tags, t => types.has(t));
    this.tagsIn = new Map<Type, Gc<int[]>>();
    this.tailElems = new Set<Type>([...this.tailElems].filter(t => types.has(t)));
    this.sharing = new Set<ClassInfo>([...this.sharing!].filter(c => classes.has(c)));
    this.kindByKey = only(this.kindByKey, (_, k) => k.type === null || types.has(k.type));
    const nothing = new Kind(-1, KindOf.Buffer, null), left = new Set<Kind>(this.kindByKey.values());
    for (let i = 0; i < this.kinds.length; i++) if (!left.has(this.kinds[i])) this.kinds[i] = nothing;
  }

  /** An addition brings its own, which gives way to that of the host. The names of the others */
  forgetLongAtoms(): Set<string> {
    this.literals = only(this.literals, s => s.length <= 100);
    this.texts.fill("");
    return new Set<string>([...this.literals.values()].map(n => "str" + n));
  }

  /** They may be cut off: see `unnamedIn`. No unit takes more than six in C. */
  forgetLongTexts(): void {
    this.literals = only(this.literals, s => s.length <= 250);
  }

  forgetNames(gone: Set<string>): void {
    this.defined = new Set<string>([...this.defined].filter(name => !gone.has(name)));
  }

  /** True the first time. */
  once(name: string): boolean {
    if (this.defined.has(name)) return false;
    this.defined.add(name);
    return true;
  }

  /** The one that stands for all types that are laid out like `t`. */
  canonical(type: Type): Type {
    const t = type.kind === TK.Struct && this.ts.isCopy(type) ? this.ts.plain(type) : type;
    let c = this.canon.get(t);
    if (c === undefined) {
      let key = "u" + t.members.length;
      if (t.kind === TK.Struct) {
        this.p.resolveClass(t.cls!);
        key = t.cls!.sym !== null ? "c" + t.id : t.cls!.fields.map(f => f.name).join(",");
      }
      let list = this.canonByFields.get(key);
      if (list === undefined) {
        list = [];
        this.canonByFields.set(key, list);
      }
      c = list.find(o => this.ts.sameShape(o, t));
      if (c === undefined) {
        list.push(t);
        c = t;
      }
      this.canon.set(t, c);
    }
    return c;
  }

  // ── what threads race for ──

  private readonly raced = new Set<string>();
  shared: Shared | null = null;
  private ways = new Map<Type, Way>();

  private keyOf(t: Type): string {
    if (t.kind === TK.Struct || t.kind === TK.Union) return "c" + this.canonical(t).id;
    if (t.kind === TK.Int) return t.lo + ".." + t.hi;
    return t.elem === null ? String(t.id) : (this.isPair(t) ? "" : t.kind + "," + t.room) + "[" + this.keyOf(t.elem);
  }

  /** An address and a length */
  isPair(t: Type): boolean {
    return t.kind === TK.Array || t.kind === TK.Slice || (t.kind === TK.Typed && t.room === 0);
  }

  isTagged(t: Type): boolean {
    return t.kind === TK.Union && t.rep === Rep.Tagged;
  }

  /** The number, if `t` is that or nothing and takes one word: `undefined` and `null` are what no number is, and the bits are turned so that they are 0 and 1. */
  private foldedIn(t: Type): Type | null {
    if (t.kind !== TK.Union || t.rep !== Rep.Tagged || t.members.length > 3 || this.raced.size > 0 || this.p.guest !== null || this.ts.guesses === null) return null;
    const m = t.members[t.members.length - 1], fits = m.kind === TK.F64 || (m.kind === TK.Int && this.intBytes(m) === 8 && m.lo > -(2 ** 62));
    return fits && !m.isRaw && m.open === null && !m.isSingleton() && t.members.every(o => o === m || o.isNullish()) ? m : null;
  }

  /** Its members lie in it as they are. */
  hasInPlace(t: Type): boolean {
    return this.isTagged(t) && this.ts.isCopy(t) && this.foldedIn(t) === null;
  }

  /** Before anything is laid out */
  race(t: Type): void {
    check(this.shapes.size === 0);
    if (t.room > 0) return this.race(t.elem!);
    if (t.kind === TK.Fixed && !this.rows.includes(t)) this.rows.push(t);
    if (!this.isAggregate(t) || this.isRaced(t)) return;
    this.raced.add(this.keyOf(t));
    if (t.kind === TK.Struct) this.align(this.canonical(t).cls!);
    if (t.kind === TK.Struct) for (const f of this.canonical(t).cls!.fields) this.race(f.type);
    if (this.isTagged(t) && this.ts.isCopy(t) && this.hasSeveral(t)) this.whole.add(this.canonical(t));
    else for (const m of t.members) this.race(m);
  }

  private aligning = new Set<ClassInfo>();

  /** Code for threads can get at the fields that it declares. */
  align(c: ClassInfo): void {
    this.aligning.add(c.isValue ? this.canonical(c.type!).cls! : c);
  }

  isLoose(f: Field): boolean {
    return this.raced.size > 0 && f.type.room === 0 && this.isPair(f.type) && !this.aligning.has(f.owner);
  }

  private alignIn(f: Field): int {
    return f.owner.lodges ? 16 : this.isLoose(f) ? 8 : this.alignOf(f.type);
  }

  /** What a pointer is declared to point to that is not for a race: it may be to a loose field. */
  reached(t: Type): string {
    return t.room === 0 && this.isPair(t) ? this.local(t) : this.stored(t);
  }

  storedIn(f: Field): string {
    if (f.type.kind === TK.Bool && f.owner.isValue && this.isLax(f.owner.type!)) return "u8";
    return this.isLoose(f) ? this.local(f.type) : this.stored(f.type);
  }

  /** They never go by parts, so what is in them is only laid out for threads if it is elsewhere too. */
  private whole = new Set<Type>();

  /** After all of that */
  settleRaces(): void {
    for (let some = [...this.whole]; some.length > 0; ) {
      for (const t of this.whole) if (!this.areAlike(t) && this.endOfMembers(t) + this.bytesOfTag(t) > 8) this.mended.add(t);
      some = [...this.whole].filter(t => this.areAlike(t));
      for (const t of this.whole) if (!some.includes(t)) this.mended.delete(t);
      this.shapes.clear();
      this.ends.clear();
      this.ways.clear();
      this.places.clear();
      this.tagPlaces.clear();
      for (const t of some) this.whole.delete(t);
      for (const t of some) for (const m of t.members) this.race(m);
    }
    for (const t of this.mended) for (const m of t.kind === TK.Struct ? t.cls!.fields.map(f => f.type) : t.members) if (m.kind === TK.Struct || (this.isTagged(m) && !this.ts.holdsAddress(m))) this.mended.add(this.canonical(m));
  }

  private areAlike(t: Type): boolean {
    const taken: Part[] = [];
    return t.members.every(m => m.isSingleton() || this.findsRoom(m, 0, taken, this.mended.has(t)));
  }

  /** Numbers in them can be those of another member, and are made to fit when one is taken out. */
  private mended = new Set<Type>();

  /** Any bits can be in them. */
  private lax = new Set<Type>();

  isLax(t: Type): boolean {
    return this.lax.size > 0 && this.isAggregate(t) && this.lax.has(this.laidOutAs(t));
  }

  laidOutAs(t: Type): Type {
    return t.kind === TK.Struct ? this.canonical(t).cls!.type! : this.canonical(t);
  }

  isNarrow(t: Type): boolean {
    return (t.kind === TK.Bool || t.kind === TK.Int) && !t.isSingleton() && !this.isRaw(t);
  }

  /** `lent`: a number in them can be read by its address. */
  private mayBeLax(t: Type, lent: Set<Type>): boolean {
    if (t.open !== null || this.ts.holdsAddress(t) || this.ts.holdsCpu(t) || this.ts.needsDrop(t) || this.ts.isLinear(t) || this.hasTurns(t)) return false;
    if (t.room > 0) return !this.isNarrow(t.elem!) && this.mayBeLax(t.elem!, lent);
    if (t.kind !== TK.Struct && t.kind !== TK.Union) return t.isUnit() || t.isSingleton() || this.isRaw(t) || this.isNarrow(t);
    if (t.kind === TK.Union) return this.isTagged(t) && this.ts.isCopy(t) && this.foldedIn(t) === null && t.members.every(m => this.mayBeLax(m, lent));
    const c = this.laidOutAs(t);
    return c.cls!.module?.isLib !== true && !lent.has(c) && c.cls!.fields.every(f => this.mayBeLax(f.type, lent));
  }

  /** Before anything is written, and not for an addition. False if that is nothing new. */
  relax(t: Type, lent: Set<Type>): boolean {
    if (this.isWritten || !this.isAggregate(t) || this.isLax(t) || !this.mayBeLax(t, lent)) return false;
    this.lax.add(this.laidOutAs(t));
    for (const part of t.room > 0 ? [t.elem!] : t.kind === TK.Struct ? this.canonical(t).cls!.fields.map(f => f.type) : t.members.slice()) this.relax(part, lent);
    return true;
  }

  /** What has an address in it is as it should be. */
  private needsNoMending(t: Type): boolean {
    return t.isUnit() || t.isSingleton() || this.elementKey(t) === "raw" || (t.kind !== TK.Struct && this.ts.holdsAddress(t));
  }

  private canBeMended(t: Type): boolean {
    if (this.ts.holdsAddress(t) || t.open !== null) return false;
    if (this.needsNoMending(t) || t.kind === TK.Bool || t.kind === TK.Int) return true;
    if (t.kind === TK.Struct) return this.canonical(t).cls!.fields.every(f => this.canBeMended(f.type));
    return this.isTagged(t) && this.nicheIn(t) === null && t.members.every(m => this.canBeMended(m));
  }

  mend(e: string, t: Type): string {
    if (t.kind === TK.Struct) return this.canonical(t).cls!.fields.map(f => this.mend(e + "." + this.fieldName(f), f.type)).join("");
    if (this.needsNoMending(t) || !this.canBeMended(t)) return "";
    if (t.kind === TK.Bool) return "*(u8*)&" + e + "&=1;";
    if (t.kind === TK.Int) return e + "=(u64)" + e + "-(" + t.lo + "ll)>" + (t.hi - t.lo) + "ull?" + t.lo + "ll:" + e + ";";
    return "if(!(" + t.members.map((m, i) => this.hasTag(e, t, i)).join("||") + "))" + e + "=" + this.zero(t) + ";";
  }

  isRaced(t: Type): boolean {
    return this.raced.size > 0 && this.raced.has(this.keyOf(t));
  }

  wayOf(t: Type): Way {
    if (this.raced.size === 0 || !this.isTagged(t) || !this.ts.isCopy(t) || !this.isRaced(t)) return Way.NotRaced;
    const c = this.canonical(t);
    if (this.ways.has(c)) return this.ways.get(c)!;
    this.ways.set(c, !this.whole.has(c) && this.areAlike(c) ? Way.Alike : this.endOfMembers(c) + this.bytesOfTag(c) <= 16 ? Way.AtOnce : Way.InTurns);
    return this.ways.get(c)!;
  }

  hasSeveral(t: Type): boolean {
    return t.members.filter(m => !m.isSingleton()).length > 1;
  }

  /** What lies in a `t` and is no mere word: by where it is. */
  wholesIn(t: Type, at: int, into: Map<int, Type>): void {
    if (this.isPair(t) || this.wayOf(t) >= Way.AtOnce) return void into.set(at, t);
    if (!this.isAggregate(t)) return;
    for (let i = 0; i < t.room && this.isAggregate(t.elem!); i++) this.wholesIn(t.elem!, at + i * this.sizeOf(t.elem!), into);
    const c = this.canonical(t), places = this.ts.isCopy(c) || t.kind !== TK.Union ? null : this.placesIn(c);
    for (let i = 0; i < c.members.length; i++) this.wholesIn(c.members[i], at + (places?.[i] ?? 0), into);
    if (t.kind !== TK.Struct) return;
    let end = 0;
    const s = this.shapeOf(c.cls!);
    for (const f of s.order.filter(g => !s.guests.has(g))) {
      const start = roundUp(end, this.alignIn(f));
      if (!this.isLoose(f)) this.wholesIn(f.type, at + start, into);
      end = start + this.sizeOf(f.type);
    }
  }

  private turns = new Map<Type, boolean>();

  hasTurns(t: Type): boolean {
    if (this.raced.size === 0 || !this.isAggregate(t) || this.isPair(t)) return false;
    if (t.room > 0) return this.hasTurns(t.elem!);
    const c = this.canonical(t);
    if (!this.turns.has(c)) this.turns.set(c, this.wayOf(c) === Way.InTurns || (c.kind === TK.Struct ? c.cls!.fields.map(f => f.type) : c.members.slice()).some(part => this.hasTurns(part)));
    return this.turns.get(c)!;
  }

  private readonly rows: Type[] = [];

  isUnfitRow(elem: Type): boolean {
    return (this.alignOf(elem) > 8 || this.hasTurns(elem)) && this.rows.some(t => this.keyOf(t.elem!) === this.keyOf(elem));
  }

  /** The type of an element of a `Fixed`, whose header has eight bytes */
  inFixed(elem: Type): string {
    const c = this.stored(elem);
    if (this.isUnfitRow(elem)) throw new Error("Threads cannot share a Fixed of " + elem.toString());
    if (this.alignOf(elem) <= 8) return c;
    if (this.once("L" + c)) this.typeDefs.push("typedef " + c + " L" + c + " __attribute__((aligned(8)));");
    return "L" + c;
  }

  // ── sizes ──

  private intBytes(t: Type): int {
    if (t.lo >= 0) return t.hi <= 255 ? 1 : t.hi <= 65535 ? 2 : t.hi <= 4294967295 ? 4 : 8;
    const m = Math.max(-t.lo - 1, t.hi);
    return m <= 127 ? 1 : m <= 32767 ? 2 : m <= 2147483647 ? 4 : 8;
  }

  alignOf(t: Type): int {
    if (t.kind === TK.Struct) return this.shapeOf(this.canonical(t).cls!).align;
    if (t.kind === TK.Union && t.rep === Rep.Tagged) {
      return this.wayOf(t) === Way.AtOnce ? this.sizeOf(t) : this.alignOfMembers(t);
    }
    return t.room > 0 ? this.alignOf(t.elem!) : this.isPair(t) && this.isRaced(t) ? 16 : Math.min(8, this.sizeOf(t));
  }

  alignOfMembers(t: Type): int {
    if (this.wayOf(t) === Way.InTurns) return 8;
    let a = this.nicheIn(t) === null ? this.bytesOfTag(t) : 1;
    for (const m of t.members) if (!m.isSingleton()) a = Math.max(a, this.alignOf(m));
    return a;
  }

  bytesOfTag(t: Type): int {
    if (!this.ts.isCopy(t)) return 4;
    const most = this.isSteady(t) ? this.tagsOf(t).reduce<int>((a, b) => Math.max(a, b), 0) : t.members.length;
    return most < 256 ? 1 : most < 65536 ? 2 : 4;
  }

  /** What comes after is padding, or the two bytes that a length does without. */
  private usedOf(t: Type): int {
    if (this.foldedIn(t) !== null) return 8;
    if (this.isTagged(t) && this.ts.isCopy(t) && this.wayOf(t) !== Way.InTurns) {
      if (this.nicheIn(t) === null) return this.placeOfTag(t) + this.bytesOfTag(t);
      return this.endOfMembers(t) + (t.members.some(m => this.lastIn(m)[1].kind === TK.Slice) ? 2 : 0);
    }
    if (t.kind !== TK.Struct) return t.isUnit() ? 0 : this.sizeOf(t) - (t.kind === TK.Slice ? 2 : 0);
    const s = this.shapeOf(this.canonical(t).cls!), last = s.order.findLast(f => !s.guests.has(f)), end = this.endOf(this.canonical(t).cls!);
    return last === undefined ? 0 : last !== s.order.at(-1) ? end : end - this.sizeOf(last.type) + this.usedOf(last.type);
  }

  /** The way to it, and its type */
  private lastIn(t: Type): [string, Type] {
    const last = t.kind === TK.Struct ? this.shapeOf(this.canonical(t).cls!).order.at(-1) : undefined;
    if (last === undefined) return ["", t];
    const [rest, type] = this.lastIn(last.type);
    return ["." + this.fieldName(last) + rest, type];
  }

  private hasTagInLengthOf(t: Type, m: Type): boolean {
    return this.ts.isCopy(t) && this.lastIn(m)[1].kind === TK.Slice && this.nicheIn(t) === null && this.placeOfTag(t) < this.usedOf(m) + 2;
  }

  hasTagInLength(t: Type): boolean {
    if (!this.isTagged(t) || !this.ts.isCopy(t) || this.nicheIn(t) !== null) return false;
    return t.members.some(m => this.hasTagInLengthOf(t, m) || (this.hasTagInLength(this.lastIn(m)[1]) && this.placeOfTag(t) >> 3 === (this.usedOf(m) - 1) >> 3));
  }

  private endOfMembers(t: Type): int {
    return this.canonical(t).members.reduce<int>((end, m) => (m.isSingleton() ? end : Math.max(end, this.usedOf(m))), 0);
  }

  private tagPlaces = new Map<Type, int>();

  /** Of a union that is copied */
  private placeOfTag(t: Type): int {
    let at = this.tagPlaces.get(t);
    if (at === undefined) this.tagPlaces.set(t, (at = roundUp(this.endOfMembers(t), this.wayOf(t) === Way.InTurns ? 8 : this.bytesOfTag(t))));
    return at;
  }

  private tightSize(t: Type): int {
    if (this.foldedIn(t) !== null) return 8;
    if (this.nicheIn(t) !== null) return this.sizeOf(t.members.find(m => !m.isSingleton())!);
    const a = this.alignOfMembers(t);
    if (this.ts.isCopy(t)) return roundUp(this.placeOfTag(t) + (this.wayOf(t) === Way.InTurns ? 8 : this.bytesOfTag(t)), a);
    const places = this.placesIn(this.canonical(t));
    let end = a + 1;
    for (let i = 0; i < t.members.length; i++) if (!t.members[i].isSingleton()) end = Math.max(end, places[i] + this.sizeOf(this.canonical(t).members[i]));
    return roundUp(end, a);
  }

  sizeOf(t: Type): int {
    if (t.room > 0) return t.room * this.sizeOf(t.elem!);
    switch (t.kind) {
      case TK.Bool:
        return 1;
      case TK.Int:
        return this.intBytes(t);
      case TK.F32:
        return 4;
      case TK.Simd:
        return t.hi >> 3;
      case TK.Array:
      case TK.Typed:
      case TK.Slice:
        return 16;
      case TK.Struct:
        return this.shapeOf(this.canonical(t).cls!).size;
      case TK.Union: {
        if (t.rep !== Rep.Tagged) return 8;
        return this.wayOf(t) === Way.AtOnce ? [2, 4, 8, 16].find(n => n >= this.tightSize(t))! : this.tightSize(t);
      }
      default:
        return t.isUnit() ? 1 : 8;
    }
  }

  private partsOf(t: Type, at: int, into: Part[], mends: boolean): void {
    if (mends && this.canBeMended(t)) return void into.push(new Part(at, at + this.sizeOf(t), "raw"));
    if (t.kind !== TK.Struct || this.shapeOf(this.canonical(t).cls!).guests.size > 0) return void into.push(new Part(at, at + this.sizeOf(t), this.elementKey(t.room > 0 && this.isRaw(t.elem!) ? t.elem! : t)));
    let end = 0;
    const s = this.shapeOf(this.canonical(t).cls!);
    for (const f of s.order) {
      if (s.guests.has(f)) continue;
      const start = roundUp(end, this.alignIn(f));
      if (start > end) into.push(new Part(at + end, at + start, "raw"));
      this.partsOf(f.type, at + start, into, mends);
      end = start + this.sizeOf(f.type);
    }
    if (this.sizeOf(t) > end) into.push(new Part(at + end, at + this.sizeOf(t), "raw"));
  }

  private places = new Map<Type, Gc<int[]>>();

  /** Where the members are. What they share is of the same type in both, or any bits will do, so a view stays one of its type if the tag changes. */
  placesIn(t: Type): Gc<int[]> {
    let places = this.places.get(t);
    if (places !== undefined) return places;
    this.places.set(t, (places = t.members.map<int>(() => 0)));
    const taken: Part[] = [];
    const largest = t.members.filter(m => !m.isSingleton()).sort((a, b) => this.sizeOf(b) - this.sizeOf(a));
    for (const m of largest) {
      let at = roundUp(4, this.alignOf(m));
      while (!this.findsRoom(m, at, taken)) at += this.alignOf(m);
      places[t.members.indexOf(m)] = at;
    }
    return places;
  }

  private findsRoom(m: Type, at: int, taken: Part[], mends: boolean = false): boolean {
    const parts: Part[] = [];
    this.partsOf(m, at, parts, mends);
    const agree = (p: Part, q: Part): boolean => p.to <= q.from || q.to <= p.from || (p.what === q.what && (p.what === "raw" || p.from === q.from));
    if (!parts.every(p => taken.every(q => agree(p, q)))) return false;
    taken.push(...parts);
    return true;
  }

  shapeOf(c: ClassInfo): Shape {
    const known = this.shapes.get(c);
    if (known !== undefined) return known;
    check(!c.isForgotten);
    const s = new Shape();
    this.shapes.set(c, s);
    if (c.decl !== null) this.p.resolveClass(c);
    if (c.base !== null) {
      const b = this.shapeOf(c.base);
      for (const f of b.order) s.order.push(f);
      for (const f of b.guests) s.guests.add(f);
      s.size = this.endOf(c.base);
    } else if (!c.isValue) {
      s.size = this.faceAt(c) > 0 ? this.faceAt(c) + 8 : c.isClosure || c.isDeclared ? 16 : 4;
    }
    const later = c.fields.filter(f => f.owner === c && !f.isTail && !f.type.isSingleton()).reverse();
    const isLarge = !c.isStage && !c.isDeclared && c.module?.isLib === false && later.reduce<int>((n, f) => n + this.sizeOf(f.type), s.size) > NEAR;
    if (isLarge) later.sort((a, b) => b.uses * this.sizeOf(a.type) - a.uses * this.sizeOf(b.type) || a.index - b.index);
    const rest = isLarge ? [] : later.splice(0);
    while (rest.length + later.length > 0) {
      const fits = rest.length > 0 ? -1 : later.findIndex(f => roundUp(s.size, this.alignIn(f)) + this.sizeOf(f.type) <= roundUp(s.size + 1, NEAR));
      if (fits > 0) later.unshift(later.splice(fits, 1)[0]);
      for (let room = rest.length > 0 ? 0 : NEAR - (s.size % NEAR); later.length > 0 && (rest.length === 0 || (room -= this.sizeOf(rest.at(-1)!.type)) >= this.sizeOf(later[0].type)); ) rest.push(later.shift()!);
      let best = 0;
      let bestAlign = -16;
      for (let i = 0; i < rest.length; i++) {
        const a = this.alignIn(rest[i]);
        const score = s.size % a === 0 ? a + 16 : 8 - a;
        if (score > bestAlign) {
          best = i;
          bestAlign = score;
        }
      }
      const f = rest.splice(best, 1)[0];
      const a = this.alignIn(f);
      s.size = roundUp(s.size, a) + this.sizeOf(f.type);
      s.align = Math.max(s.align, a);
      s.order.push(f);
      const takesGuests = this.hasSpare(f.type) && (this.wayOf(f.type) < Way.AtOnce || (c.isValue && this.ts.isCopy(c.type!)));
      for (let room = takesGuests ? 4 : 0; room > 0; room >>= 1) {
        for (let left = 4 - this.guestsAfter(s, f); left >= room; left -= room) {
          const i = rest.findIndex(g => this.sizeOf(g.type) === room && !this.isAggregate(g.type) && g !== c.tailLength);
          if (i < 0) break;
          s.guests.add(rest[i]);
          s.order.push(rest.splice(i, 1)[0]);
        }
      }
    }
    this.ends.set(c, s.size);
    if (!c.isValue) s.align = Math.max(s.align, c.isClosure || c.isDeclared || this.faceAt(c) > 0 ? 8 : 4, c.base === null ? 4 : this.shapeOf(c.base).align);
    const tail = c.tail;
    if (tail !== null && !this.overlays(c, s)) {
      s.align = Math.max(s.align, this.alignOf(tail.type.elem!));
      s.size = roundUp(s.size, Math.min(s.align, 8)) + 8;
    }
    s.size = Math.max(1, roundUp(s.size, s.align));
    return s;
  }

  /** Where it has what JavaScript knows it by, or 0. */
  faceAt(c: ClassInfo): int {
    return this.p.guest === null ? 0 : c.isClosure ? 16 : c.transparent && c.needsFace ? 8 : 0;
  }

  /** The first word of an instance: number, flags of the engine, and number again. */
  headerOf(c: ClassInfo): string {
    return "(" + c.cid + "ull|" + this.p.guest!.host.get("flags")! + "ull<<32|" + (c.cid - STAGED) + "ull<<48)";
  }

  /** Its last four bytes are no part of it, and are not written. */
  hasSpare(t: Type): boolean {
    return t.kind === TK.Union && t.rep === Rep.Tagged && this.ts.isCopy(t) && this.alignOf(t) >= 8 && this.nicheIn(t) === null && (this.wayOf(t) === Way.AtOnce || (this.wayOf(t) < Way.AtOnce && this.alignOf(t) === 8 && (this.raced.size === 0 || this.sizeOf(t) <= MOST_IN_LINE))) && this.sizeOf(t) - this.usedOf(t) >= 4;
  }

  /** It goes at once, and other fields go with it. */
  carries(f: Field): boolean {
    if (this.wayOf(f.type) !== Way.AtOnce || !f.owner.isValue) return false;
    const s = this.shapeOf(this.canonical(f.owner.type!).cls!);
    return this.guestsAfter(s, s.order.find(g => g.index === f.index)!) > 0;
  }

  isCarried(f: Field): boolean {
    const s = this.shapeOf(f.owner);
    return s.guests.has(f) && this.carries(s.order.slice(0, s.order.indexOf(f)).findLast(g => !s.guests.has(g))!);
  }

  private guestsAfter(s: Shape, f: Field): int {
    let size = 0;
    for (let i = s.order.indexOf(f) + 1; i < s.order.length && s.guests.has(s.order[i]); i++) size += this.sizeOf(s.order[i].type);
    return size;
  }

  /** The field that says how long the tail is comes last, so it can be the header of the tail. */
  private overlays(c: ClassInfo, s: Shape): boolean {
    const f = c.tailLength;
    if (f === null || s.order[s.order.length - 1] !== f || this.sizeOf(f.type) !== 4) return false;
    return this.endOf(c) >= 8 && this.endOf(c) % Math.max(s.align, this.alignOf(c.tail!.type.elem!)) === 0;
  }

  isHeader(c: ClassInfo, f: Field): boolean {
    return f === c.tailLength && this.overlays(c, this.shapeOf(c));
  }

  private headers: Gc<Set<Field>> | null = null;

  /** C takes for granted that what is named in two ways is in two places. */
  /** Of a field of a class that is declared, or -1. */
  offsetOf(f: Field): int {
    const s = this.shapeOf(f.owner);
    let at = 16;
    for (const each of s.order.filter(g => !s.guests.has(g))) {
      at = roundUp(at, this.alignIn(each));
      if (each === f) return at;
      at += this.sizeOf(each.type);
    }
    return -1;
  }

  member(f: Field, object: string): string {
    if (f.isGhost) throw new Error(f.owner.name + "." + f.name + " is a Ghost, and something reads it");
    if (f.at >= 0 && this.stored(f.type) !== f.storedAs) throw new Error(f.name + " is laid out differently");
    if (f.at >= 0) return "(*(" + f.storedAs + "*)((char*)" + object + "+" + f.at + "))";
    this.headers ??= new Set<Field>(this.p.classes.filter(c => c.tail !== null && c.tailLength !== null && this.isHeader(c, c.tailLength)).map(c => c.tailLength!));
    const e = "((" + this.struct(f.owner) + "*)" + object + ")->" + this.fieldName(f);
    return this.headers.has(f) ? "FIXED_LEN((u32*)&" + e + "-1)" : e;
  }

  private ends = new Map<ClassInfo, int>();

  private endOf(c: ClassInfo): int {
    return this.ends.get(c)!;
  }

  // ── names ──

  fitsI32(t: Type): boolean {
    return t.lo >= -2147483648 && t.hi <= 2147483647;
  }

  /** The type of a variable. */
  local(t: Type): string {
    if (t.kind === TK.Int) return this.fitsI32(t) ? "i32" : "i64";
    return this.isPair(t) ? (t.kind === TK.Array ? "Vec" : "Sl") : this.stored(t);
  }

  /** The type of a field or an element. */
  stored(t: Type): string {
    switch (t.kind) {
      case TK.Bool:
        return "bool";
      case TK.Int: {
        const n = this.intBytes(t);
        return (t.lo >= 0 && n < 8 ? "u" : "i") + n * 8;
      }
      case TK.F64:
        return "f64";
      case TK.F32:
        return "f32";
      case TK.I64:
        return "i64";
      case TK.U64:
      case TK.Any:
        return "u64";
      case TK.Simd:
        return t.name;
      case TK.Array:
        return this.isRaced(t) ? "Vec16" : "Vec";
      case TK.Typed:
      case TK.Slice:
        if (t.room > 0 && this.once("I" + t.id)) this.typeDefs.push("typedef struct{" + this.stored(t.elem!) + " p[" + t.room + "];}I" + t.id + ";");
        return t.room > 0 ? "I" + t.id : this.isRaced(t) ? "Sl16" : "Sl";
      case TK.Struct:
        return this.struct(this.canonical(t).cls!);
      case TK.Union:
        return t.rep === Rep.Ptr ? "ptr" : t.rep === Rep.Slot ? "u64" : this.tagged(this.canonical(t));
      default:
        return t.isUnit() ? "u8" : "ptr";
    }
  }

  fieldName(f: Field): string {
    return "f" + f.index;
  }

  struct(c: ClassInfo): string {
    const name = (c.isValue ? "S" : "C") + c.id;
    if (this.once(name)) {
      const s = this.shapeOf(c);
      let text = c.isValue ? "" : c.isClosure ? "u32 cid;ptr code;" : c.isDeclared ? "u32 cid;u32 more;ptr face;" : "u32 cid;";
      if (this.faceAt(c) > 0) text += "u64 face;";
      const declared = (f: Field): string => this.storedIn(f) + " " + this.fieldName(f) + (f.owner.lodges ? " __attribute__((aligned(16)));" : ";");
      for (let i = 0; i < s.order.length; i++) {
        const f = s.order[i];
        let guests = "";
        while (i + 1 < s.order.length && s.guests.has(s.order[i + 1])) guests += declared(s.order[++i]);
        text += guests === "" ? declared(f) : "union{struct{u32 p" + i + "[" + ((this.sizeOf(f.type) >> 2) - 1) + "];" + guests + "};" + declared(f) + "};";
      }
      if (c.tail !== null && !this.overlays(c, s) && s.size - this.endOf(c) >= 16) text += "u64 gap;";
      if (c.tail !== null && !this.overlays(c, s)) text += "struct Fixed tail __attribute__((aligned(" + Math.min(s.align, 8) + ")));";
      this.typeDefs.push("typedef struct" + (this.sharesRoom(c) ? " __attribute__((may_alias)){" : "{") + (text === "" ? "u8 none;" : text) + "}" + name + ";" + sized(name, s.size) + "//" + c.name.replaceAll("\n", " "));
    }
    return name;
  }

  /** The types of its fields, in their order. */
  textOf(c: ClassInfo): string {
    return (c.isValue ? "" : "u32 cid;") + this.shapeOf(c).order.map(f => this.storedIn(f) + " ").join("") + this.shapeOf(c).order.map(f => f.name).join() + this.shapeOf(c).size;
  }

  private sharing: Gc<Set<ClassInfo>> | null = null;

  /** A stale view can take it for another member of a union. */
  private sharesRoom(c: ClassInfo): boolean {
    if (this.sharing !== null) return this.sharing.has(c);
    const unions = this.ts.all.filter(t => t.kind === TK.Union && t.rep === Rep.Tagged && !this.ts.isCopy(t));
    const structs = (types: Type[]): ClassInfo[] => types.filter(t => t.kind === TK.Struct).map(t => this.canonical(t).cls!);
    this.sharing = new Set<ClassInfo>(unions.flatMap(t => structs(t.members)));
    for (const each of this.sharing) for (const inner of structs(each.fields.map(f => f.type))) this.sharing.add(inner);
    return this.sharing.has(c);
  }

  private tagged(t: Type): string {
    const name = "U" + t.id;
    if (this.once(name)) {
      if (this.foldedIn(t) !== null) return this.typeDefs.push("typedef struct{u64 all[1];}" + name + ";"), name;
      const places = this.ts.isCopy(t) ? null : this.placesIn(t), takesTurns = this.wayOf(t) === Way.InTurns;
      const aligned = this.wayOf(t) === Way.AtOnce ? " __attribute__((aligned(" + this.sizeOf(t) + ")))" : "";
      if (takesTurns && t.members.some((m, i) => this.tagOf(t, i) > 0xfffff)) throw new Error("Too many members of unions");
      let text = "";
      for (let i = 0; i < t.members.length; i++) {
        const member = t.members[i].isSingleton() ? "" : (t.members[i].kind === TK.Bool && this.isLax(t) ? "u8" : this.stored(t.members[i])) + " m" + i + ";";
        text += places === null || member === "" ? member : "struct{u8 p" + i + "[" + places[i] + "];" + member + "};";
      }
      if (places !== null) this.typeDefs.push("typedef union{u32 all[" + (this.sizeOf(t) >> 2) + "];u32 tag;union{" + text + "}u;}" + name + ";" + sized(name, this.sizeOf(t)));
      if (places !== null) return name;
      const word = Math.min(this.alignOf(t), 8), tag = takesTurns ? "u64" : "u" + 8 * this.bytesOfTag(t), before = this.placeOfTag(t) === 0 ? "" : "u8 p[" + this.placeOfTag(t) + "];";
      const all = "{u" + 8 * word + " all[" + Math.trunc(this.sizeOf(t) / word) + "];" + (this.nicheIn(t) === null ? "struct{" + before + tag + " tag;};" : "");
      this.typeDefs.push("typedef union" + aligned + all + (takesTurns ? "union __attribute__((packed,aligned(8))){" : "union{") + (text === "" ? "u8 none;" : text) + "}u;}" + name + ";" + sized(name, this.sizeOf(t)));
      if (takesTurns && getenv("DOUGH_DUMP") === ":threads") console.error("turns\t" + this.sizeOf(t) + "\t" + t.toString().slice(0, 300));
    }
    return name;
  }

  /** `isClear`: there are zeros. */
  private putTag(e: string, t: Type, tag: string, isClear: boolean): string {
    if (!this.hasTagInLength(t)) return e + ".tag=" + tag + ";";
    const word = e + ".all[" + (this.placeOfTag(t) >> 3) + "]", by = "<<" + (this.placeOfTag(t) & 7) * 8;
    return (isClear ? "" : word + "&=~(" + (256 ** this.bytesOfTag(t) - 1) + "ull" + by + ");") + word + "|=(u64)" + tag + by + ";";
  }

  private tagAt(e: string, t: Type): string {
    if (this.hasTagInLength(t)) return "(u" + 8 * this.bytesOfTag(t) + ")(" + e + ".all[" + (this.placeOfTag(t) >> 3) + "]>>" + (this.placeOfTag(t) & 7) * 8 + ")";
    return this.wayOf(t) === Way.InTurns ? "((u32)" + e + ".tag&TAGS)" : e + ".tag";
  }

  /** All members but one are constants, and that one has a field with a tag that cannot be theirs. It serves for both. */
  nicheIn(t: Type): Field | null {
    const rest = t.members.filter(m => !m.isSingleton());
    if (rest.length !== 1 || !this.isSteady(t)) return null;
    const isFree = (u: Type): boolean => this.isSteady(u) && this.nicheIn(u) === null && !u.members.some(m => t.members.includes(m)) && t.members.every((m, i) => !m.isSingleton() || this.tagsOf(t)[i] < 256 ** this.bytesOfTag(u));
    return this.shapeOf(this.canonical(rest[0]).cls!).order.find(f => isFree(f.type)) ?? null;
  }

  hasTag(e: string, t: Type, i: int): string {
    if (this.foldedIn(t) !== null) return e + ".all[0]" + (t.members[i].isNullish() ? "==" + i : i === 1 ? "!=0" : ">1");
    const niche = this.nicheIn(t);
    if (niche === null) return this.tagAt(e, t) + "==" + this.tagOf(t, i);
    const tag = this.tagAt(e + ".u.m" + t.members.findIndex(m => !m.isSingleton()) + "." + this.fieldName(niche), niche.type);
    if (t.members[i].isSingleton()) return tag + "==" + this.tagOf(t, i);
    return t.members.map((m, k) => (k === i ? "1" : tag + "!=" + this.tagOf(t, k))).join("&&");
  }

  /** A member has the same tag in all unions of this kind, so narrowing leaves the bits as they are. */
  private isSteady(t: Type): boolean {
    return t.kind === TK.Union && t.rep === Rep.Tagged && this.ts.isCopy(t) && this.tagsOf(t).length > 0;
  }

  private tags = new Map<Type, int>();
  private lastTag: int = TOLD + 3;
  private tagsIn = new Map<Type, Gc<int[]>>();

  /** The number in the field that tells it from its like, if it has one: these are close together. */
  private tagFor(m: Type): int {
    if (m.isNullish()) return m.kind === TK.Null ? 1 : 2;
    if (this.tags.has(m)) return this.tags.get(m)!;
    const tells = (f: Field): boolean => f.type.kind === TK.Int && f.type.isSingleton() && f.type.lo >= 0 && f.type.lo < TOLD;
    if (m.kind === TK.Struct && m.cls!.decl !== null) this.p.resolveClass(m.cls!);
    const told = m.kind === TK.Struct ? m.cls!.fields.filter(tells).sort((a, b) => (a.name < b.name ? -1 : 1)).at(0) : undefined;
    const tag = told === undefined ? ++this.lastTag : (told.type.lo as int) + 3;
    this.tags.set(m, tag);
    return tag;
  }

  private tagsOf(t: Type): Gc<int[]> {
    const known = this.tagsIn.get(t);
    if (known !== undefined) return known;
    const all = t.members.every(m => m.kind === TK.Struct || m.isSingleton()) ? t.members.map<int>(m => this.tagFor(m.kind === TK.Struct ? this.canonical(m) : m)) : [];
    if (new Set<int>(all).size < all.length) all.length = 0;
    const tags: Gc<int[]> = all;
    this.tagsIn.set(t, tags);
    return tags;
  }

  private tagOf(t: Type, i: int): int {
    return this.isSteady(t) ? this.tagsOf(t)[i] : i;
  }

  isAggregate(t: Type): boolean {
    return (t.kind >= TK.Struct && t.kind <= TK.Typed) || t.kind === TK.Slice || (t.kind === TK.Union && t.rep === Rep.Tagged);
  }

  /** Of whole words */
  padded(t: Type): string {
    const inner = this.stored(t);
    if (this.once("W" + inner)) this.typeDefs.push("typedef struct __attribute__((aligned(8))){" + inner + " v;}W" + inner + ";");
    return "W" + inner;
  }

  zero(t: Type): string {
    return this.isAggregate(t) || t.kind === TK.Simd ? "(" + this.stored(t) + "){0}" : "0";
  }

  // ── constants ──

  /** What is no atom has no hash. */
  literal(s: string, isAtom: boolean = true): string {
    const n = (isAtom ? this.literals.get(s) : undefined) ?? this.texts.length, name = "str" + n;
    if (n === this.texts.length) {
      this.texts.push(name);
      if (isAtom) this.literals.set(s, n);
      this.spell(name, s, isAtom ? hashOf(s) + 2147483648 : 0);
    }
    const added = this.hostLiterals < 0 ? -1 : n - this.hostLiterals;
    if (this.p.guest !== null && s.length === 1 && s < "\u0100") return "literals[" + s.charCodeAt(0) + "]";
    return added < 0 ? "(ptr)&" + name : "added[" + added + "]";
  }

  private spell(name: string, s: string, hash: number): void {
    let wide = false, zeros = 0;
    for (let i = 0; i < s.length; i++) wide ||= s.charCodeAt(i) > 255;
    for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 0) zeros++;
    const c = this.p.classOf(this.p.lib(wide ? "Str16" : "Str8"), []).cls!;
    const head = this.struct(c);
    const chars = zeros * 3 > s.length * 2 + 64 ? withoutZeros(s) : cString(s, wide);
    const fields = "." + this.fieldName(c.field("length")!) + "=" + s.length + ",." + this.fieldName(c.field("hash")!) + "=" + hash + "u";
    const type = "struct " + name + "{" + head + " h;" + (wide ? "u16" : "char") + " d[" + (s.length + 1) + "];}";
    if (name.startsWith("tab")) this.typeDefs.push("typedef " + type + "T" + name + ";");
    this.data.push(new Datum(name, "const " + (name.startsWith("tab") ? "T" + name + " " : type.replace(" " + name, "")) + name, "{{" + c.cid + "," + fields + "}," + chars + "}"));
  }

  /** The pieces of an addition have it in common, by its name. */
  private table(s: string): string {
    let sum = 0;
    for (let i = 0; i < s.length; i++) sum = Math.imul(sum ^ s.charCodeAt(i), 16777619);
    const name = "tab" + s.length + "_" + hashOf(s) + "_" + (sum >>> 0);
    if (this.once(name)) this.spell(name, s, 0);
    return "(ptr)&" + name;
  }

  /** The long texts that neither these nor other data speak of */
  unnamedIn(texts: string[]): Set<string> {
    const left = new Set<string>(this.data.filter(d => d.name.startsWith("str") && d.value.length > 2000).map(d => d.name));
    for (const text of [...texts, ...this.data.filter(d => !d.name.startsWith("str")).map(d => d.value)]) {
      for (let at = text.indexOf("str"); at >= 0; at = text.indexOf("str", at + 3)) {
        let end = at + 3;
        while (end < text.length && text.charCodeAt(end) >= 48 && text.charCodeAt(end) <= 57) end++;
        if (end > at + 3) left.delete(text.slice(at, end));
      }
    }
    return left;
  }

  /** Texts need nothing else. Those with these hashes come first, and long ones do not lie between short ones. Those of tools have pages of their own: see tools/fix-address.ts. */
  dataInOrder(hashes: string[], ofTools: Set<string>): Own<Datum[]> {
    const places = new Map<string, int>(hashes.map((hash, i): [string, int] => [hash, i - hashes.length])), ranks = new Map<string, int>();
    if (hashes.length > 0) for (const [s, n] of this.literals) ranks.set("str" + n, places.get(String(hashOf(s) + 2147483648)) ?? 0);
    const marks = (ofTools.size === 0 ? [] : ["texts_of_tools", "after_texts_of_tools"]).map(name => new Datum(name, "_Alignas(65536) const u32 " + name, "0"));
    const rank = (d: Datum): int => (marks.includes(d) ? 2 + 2 * marks.indexOf(d) : ofTools.has(d.name) ? 3 : !d.name.startsWith("str") ? 5 : d.value.length > 400 ? 1 : (ranks.get(d.name) ?? 0));
    const all = [...this.data, ...marks];
    all.sort((a, b) => rank(a) - rank(b));
    return all;
  }

  literalCount(): int {
    return this.texts.length;
  }

  /** By hash: one more than the number of the literal, below the highest bits of its hash. See `literalWith`. */
  placesOfLiterals(): string {
    let size = 1024;
    while (size < this.literals.size * 2) size *= 2;
    const places = new Uint32Array(size), parts: string[] = [];
    for (const [s, n] of this.literals) {
      const hash = hashOf(s);
      let i = hash & (size - 1);
      while (places[i] !== 0) i = (i + 1) & (size - 1);
      places[i] = (n + 1 + (hash >>> 24) * 2 ** 24) >>> 0;
      parts.push("[" + i + "]=" + places[i]);
    }
    return "SHARED const u32 places[" + size + "] IS({" + parts.join() + "});";
  }

  allLiterals(from: int): string {
    return this.texts.slice(from).map(name => "&" + name).join(",");
  }

  integer(n: number): string {
    if (n >= -2147483647 && n <= 2147483647) return n < 0 ? "(" + n + ")" : String(n);
    if (n >= 9223372036854775807) return "INT64_MAX";
    if (n <= -9223372036854775808) return "INT64_MIN";
    return "(" + wholeDigits(n) + "LL)";
  }

  float(n: number): string {
    if (n !== n) return "PURE_NAN";
    if (n === Infinity) return "INFINITY";
    if (n === -Infinity) return "(-INFINITY)";
    if (Object.is(n, -0)) return "(-0.0)";
    const s = String(n);
    return "(" + (s.includes(".") || s.includes("e") ? s : s + ".0") + ")";
  }

  /** The value of a type that has only one. */
  only(t: Type): string {
    if (t.kind === TK.Str) return t.isTable ? this.table(t.str) : this.literal(t.str);
    return t.kind === TK.Int ? this.integer(t.lo) : t.kind === TK.Bool ? String(t.lo) : "0";
  }

  // ── tests ──

  /** What tells the class, among those with which it shares a method. */
  numberIn(e: string, c: ClassInfo): string {
    return c.isDeclared ? "(" + STAGED + "+FINAL(" + e + "))" : "CID(" + e + ")";
  }

  private cidTest(e: string, c: ClassInfo, from: Type | null = null): string {
    if (c.isDeclared) return "IS_DECLARED(" + e + "," + (c.cid - STAGED) + "," + (c.lastCid - c.cid) + ")";
    if (c.isStage && !c.isPassing) return "(i8)(HEAD(" + e + ")>>8)<0&&(u32)(FINAL(" + e + ")-" + (c.cid - STAGED) + ")<=" + (c.lastCid - c.cid) + "u";
    let lo = c.cid;
    if (c.isAbstract && c.lastCid > lo && !c.isForeign && this.p.guest?.hostedAs(c) !== "JSSymbol") lo++;
    if (lo === HALF && c.lastCid === STAGED - 1) return "(i8)(HEAD(" + e + ")>>8)>=" + HALF / 256;
    if (lo === HALF && c.lastCid === STAGED + MOST_STAGES) return "(u8)(HEAD(" + e + ")>>8)>=" + HALF / 256;
    const number = (this.p.guest?.hostedAs(c) || this.p.badged?.extendsClass(c) ? "CID(" : "HEAD(") + e + ")";
    return lo === c.lastCid ? number + "==" + lo : "(u32)(" + number + "-" + lo + ")<=" + (c.lastCid - lo) + "u";
  }

  /** Some of what `Stages.testFor` lets pass, for `taken_by`. */
  takenBy(f: Field): string {
    const [stages, ts] = [this.p.stages!, this.ts];
    let [bits, low, high] = [f.type.isBoxed() ? 0 : 32, NOBODY, NOBODY];
    for (const m of this.membersOf(stages.testFor(f))) {
      const c = m === ts.str || m.kind === TK.Class ? m.cls! : null;
      bits |= m.kind === TK.Any ? 31 : m.kind === TK.Undef ? 1 : m.kind === TK.Null ? 2 : m === ts.bool ? 4 : m === ts.i32 ? 8 : m === ts.f64 ? 24 : 0;
      if (m.kind === TK.Any) [low, high] = [0, 65535];
      else if (c !== null && !c.isDeclared && (!c.isStage || c.isPassing)) [low, high] = [c.cid, c.lastCid];
      else for (let n = c?.isDeclared === false ? c!.cid : 0; n > STAGED && stages.goals.at(n - STAGED)?.extendsClass(c!) === true; n++) [low, high] = [c!.cid, n];
    }
    return bits + "," + (high * 65536 + low) + "u";
  }

  private intTest(e: string, from: Type, t: Type): string {
    if (t.lo === t.hi) return e + "==" + this.integer(t.lo);
    if (from.lo >= t.lo) return e + "<=" + this.integer(t.hi);
    if (from.hi <= t.hi) return e + ">=" + this.integer(t.lo);
    if (t === this.ts.i32) return e + "==(i32)" + e;
    if (t.lo === 0) return "(u64)" + e + "<=" + this.integer(t.hi);
    if (t === this.ts.int) return "IS_SAFE(" + e + ")";
    return "(u64)" + e + "-(u64)" + this.integer(t.lo) + "<=(u64)" + this.integer(t.hi - t.lo);
  }

  private anyTest(e: string, t: Type, mayBeEmpty: boolean): string {
    const cell = (mayBeEmpty ? "IS_CELL0(" : "IS_CELL(") + e + ")&&";
    switch (t.kind) {
      case TK.Undef:
        return e + "==10";
      case TK.Null:
        return e + "==2";
      case TK.Empty:
        return e + "==0";
      case TK.Any:
        return e + "!=0";
      case TK.Bool:
        return t.lit ? e + "==" + (6 + t.lo) : "(" + e + "|1)==7";
      case TK.F64:
        return "IS_NUM(" + e + ")";
      case TK.Int:
        if (t === this.ts.i32) return "IS_I32(" + e + ")";
        if (this.fitsI32(t) && t.lo >= 0) return "(u64)(" + e + ")-BOX_I32(" + t.lo + ")<=" + (t.hi - t.lo) + "u";
        if (this.fitsI32(t)) return "IS_I32(" + e + ")&&" + this.intTest("(i32)" + e, this.ts.i32, t);
        return (t.lo <= -2147483648 && t.hi >= 2147483647 ? "IS_I32(" + e + ")||" : "") + "any_is_int(" + e + "," + this.float(t.lo) + "," + this.float(t.hi) + ")";
      default:
        return cell + this.partTest("(ptr)" + e, null, t);
    }
  }

  /** `e` is a `from`, which is no union, or some cell if that is null. */
  private partTest(e: string, from: Type | null, t: Type): string {
    if (t.kind === TK.Str && t.lit) {
      if (from !== null && from !== this.ts.str) return e + "==" + this.literal(t.str);
      const same = "str_same(" + e + "," + this.literal(t.str) + ")";
      return from === null ? this.cidTest(e, this.ts.str.cls!) + "&&" + same : same;
    }
    if (t === this.ts.atom && from !== t) return this.cidTest(e, t.cls!) + "&&IS_ATOM(" + e + ")";
    if (t.kind === TK.Str || t.kind === TK.Class) return this.cidTest(e, t.cls!, from === t ? null : from);
    if (t.kind === TK.Bool) return t.lo === 1 ? e : "!" + e;
    if (from!.kind === TK.Int) return t.isWord64() ? e + ">=0" : this.intTest(e, from!, t);
    if (from!.kind === TK.U64) return e + "<=(u64)" + this.integer(t.kind === TK.I64 ? 9223372036854775807 : t.hi);
    if (from!.kind === TK.I64) return t.kind === TK.U64 ? e + ">=0" : this.intTest(e, this.ts.range(-1e19, 1e19), t);
    if (t.kind === TK.U64) return "f64_is_u64(" + e + ")";
    if (t.kind === TK.I64) return "f64_is_int(" + e + ",-9223372036854775808.0,9223372036854774784.0)";
    return "f64_is_int(" + e + "," + this.float(t.lo) + "," + this.float(t.hi) + ")";
  }

  private related(a: Type, b: Type): boolean {
    if (this.ts.isSubtype(b, a) || (b.cls?.isPassing === true && this.ts.isSubtype(a, this.ts.remaining(b)))) return true;
    if (a.isNumber() && b.kind === TK.Int) return a.kind !== TK.Int || (a.lo <= b.hi && b.lo <= a.hi);
    return (a.kind === TK.Iface || a.kind === TK.Str) && b.kind === TK.Class && (a.kind === TK.Iface || a.cls!.extendsClass(b.cls!) || b.cls!.extendsClass(a.cls!));
  }

  private nullWord(u: Type): string {
    return u.has(TK.Undef) ? "(ptr)2" : "0";
  }

  private membersOf(t: Type): Type[] {
    return t.kind === TK.Union ? t.members.slice() : [t];
  }

  /** Whether `e`, a variable of type `from`, is a value of `t`. */
  test(e: string, from: Type, t: Type): string {
    if (from.open !== null) return this.test(e, from.open, this.ts.plain(t));
    const parts: string[] = [];
    const wanted = this.membersOf(t);
    if (from.isBoxed()) {
      const nullish = t.has(TK.Null) && t.has(TK.Undef);
      if (nullish) parts.push("!((" + e + "-2)&~8ull)");
      const cells = this.membersOf(from).filter(m => m.isCell());
      for (const m of wanted) {
        if (nullish && m.isNullish()) continue;
        if (cells.length === 1 && cells[0] === m) parts.push((from.has(TK.Empty) ? "IS_CELL0(" : "IS_CELL(") + e + ")");
        else if (m.isNumber() && !from.has(TK.Any) && this.ts.isSubtype(from.member(TK.Int) ?? m, m)) parts.push("IS_I32(" + e + ")");
        else parts.push(this.anyTest(e, m === this.ts.atom && from.member(TK.Str) === m ? this.ts.str : m, from.has(TK.Empty)));
      }
    } else if (from.kind !== TK.Union) {
      for (const m of wanted) if (from.isWord64() || m.isWord64() || this.related(from, m)) parts.push(this.partTest(e, from, m));
    } else if (from.rep === Rep.Tagged) {
      for (let i = 0; i < from.members.length; i++) {
        const m = from.members[i];
        if (this.ts.isSubtype(m, t)) parts.push(this.hasTag(e, from, i));
        else if (wanted.some(w => this.related(m, w))) parts.push(this.hasTag(e, from, i) + "&&" + this.test(this.payload(e, from, m), m, t));
      }
    } else {
      const nulls = from.members.filter(m => m.isNullish());
      const cells = from.members.filter(m => !m.isNullish());
      const there = nulls.length === 0 ? "" : nulls.length === 1 ? e + "!=0" : "(u64)" + e + ">2";
      const taken = nulls.filter(m => t.has(m.kind));
      if (taken.length === 2) parts.push("(u64)" + e + "<=2");
      else if (taken.length === 1) parts.push(e + "==" + (taken[0].kind === TK.Null ? this.nullWord(from) : "0"));
      if (cells.every(m => this.ts.isSubtype(m, t))) {
        parts.push(there);
      } else {
        const some: string[] = [];
        for (const m of cells) {
          if (this.ts.isSubtype(m, t)) {
            some.push(this.partTest(e, m, m));
            continue;
          }
          const first = cells.length > 1 && m.kind === TK.Str && !m.lit ? this.cidTest(e, m.cls!) + "&&" : "";
          for (const w of wanted) if (this.related(m, w)) some.push(first + this.partTest(e, m, w));
        }
        if (some.length > 0) parts.push((there === "" ? "" : there + "&&") + "(" + some.join("||") + ")");
      }
    }
    return parts.length === 0 ? "0" : "(" + parts.join("||") + ")";
  }

  // ── conversions ──

  private toAny(e: string, from: Type): string {
    switch (from.kind) {
      case TK.Undef:
        return "10";
      case TK.Null:
        return "2";
      case TK.Empty:
        return "0";
      case TK.Any:
        return e;
      case TK.Bool:
        return "(u64)(6|" + e + ")";
      case TK.Int:
        if (from.hi === 4294967295 && !this.isRare) return "({i64 w_=" + e + ";u64 d_=bits_of((f64)w_)+TAG_F64,i_=BOX_I32(w_);w_==(i32)w_?i_:d_;})";
        return (this.fitsI32(from) ? "BOX_I32(" : "box_int(") + e + ")";
      case TK.F64:
      case TK.F32:
        return e === "(-0.0)" ? "(TAG_F64|1ull<<63)" : (this.isRare ? "rarely_box_f64(" : "box_f64(") + e + ")";
      default:
        return "(u64)" + e;
    }
  }

  private fromAny(e: string, to: Type): string {
    if (to.isSingleton()) return this.only(to);
    if (to.kind === TK.Bool) return "(bool)(" + e + "&1)";
    if (to.kind === TK.Int) return this.fitsI32(to) ? "(i32)" + e : "unbox_int(" + e + ")";
    if (to.kind === TK.F64) return "unbox_f64(" + e + ")";
    return "(ptr)" + e;
  }

  private intoUnion(e: string, from: Type, to: Type): string {
    if (to.rep === Rep.Slot) return this.toAny(e, from);
    if (to.rep === Rep.Ptr) return from.kind === TK.Undef ? "0" : from.kind === TK.Null ? this.nullWord(to) : e;
    const m = this.ts.memberFor(from, to) ?? to.members.find(w => this.related(from, w) || (w.kind === TK.Iface && from.kind === TK.Class))!;
    const i = to.members.indexOf(m);
    if (this.foldedIn(to) !== null) return "(" + this.stored(to) + "){{" + (m.isNullish() ? String(i) : m.kind === TK.Int ? "(u64)(" + this.convert(e, from, m) + ")^1ull<<63" : "bits_of(" + (this.p.sharesBuffers ? "purified" : "") + "(" + this.convert(e, from, m) + "))^" + NO_NUMBER) + "}}";
    if (!this.ts.isCopy(to)) return "({" + this.stored(to) + " u_={{" + i + "}};" + (m.isSingleton() ? "" : "u_.u.m" + i + "=" + this.convert(e, from, m) + ";") + "u_;})";
    const niche = this.nicheIn(to);
    if (niche !== null && !m.isSingleton()) return "(" + this.stored(to) + "){.u={.m" + i + "=" + this.convert(e, from, m) + "}}";
    const isClear = m.isSingleton() || this.sizeOf(m) <= this.placeOfTag(to);
    const tag = this.putTag(niche === null ? "u_" : "u_.u.m" + to.members.findIndex(o => !o.isSingleton()) + "." + this.fieldName(niche), niche?.type ?? to, String(this.tagOf(to, i)), isClear);
    return "({" + this.stored(to) + " u_={{0}};" + (m.isSingleton() ? "" : "u_.u.m" + i + "=" + this.convert(e, from, m) + ";") + tag + "u_;})";
  }

  /** What stands for `undefined` is a signalling NaN, of which arithmetic makes another. */
  orNaN(e: string, from: Type, isOperand: boolean): string {
    return (isOperand && this.foldedIn(from) !== null && !this.p.sharesBuffers ? "UNQUIET(" : "P_orNaN(") + this.hasTag(e, from, 0) + "," + this.payload(e, from, from.members[1]) + ")";
  }

  payload(e: string, from: Type, m: Type, isInPlace: boolean = false): string {
    if (m.isSingleton()) return this.only(m);
    if (from.isBoxed()) return this.fromAny(e, m);
    if (from.rep === Rep.Ptr) return e;
    if (this.foldedIn(from) !== null) return m.kind === TK.Int ? "(i64)(" + e + ".all[0]^1ull<<63)" : "f64_of(" + e + ".all[0]^" + NO_NUMBER + ")";
    const member = e + ".u.m" + from.members.indexOf(m), isMended = this.mended.has(this.canonical(from)) || (m.kind === TK.Struct ? this.mended.has(this.canonical(m)) : this.isNarrow(m) && this.isLax(from));
    const steps = (this.hasTagInLengthOf(from, m) ? "m_" + this.lastIn(m)[0] + ".len&=0xffffffffffff;" : "") + (isMended ? this.mend("m_", m) : "");
    return steps === "" || isInPlace ? member : "({" + this.stored(m) + " m_=" + member + ";" + steps + "m_;})";
  }

  private fits(m: Type, to: Type): boolean {
    if (this.ts.isSubtype(m, to)) return true;
    return this.membersOf(to).some(w => this.related(m, w) || (w.kind === TK.Iface && m.kind === TK.Class));
  }

  private byCases(e: string, from: Type, to: Type): string {
    const name = "conv" + from.id + "_" + to.id;
    if (this.once(name)) {
      this.isRare = false;
      const options = from.has(TK.Any) ? this.membersOf(to) : from.members.filter(m => this.fits(m, to));
      let text = "INLINE " + this.local(to) + " " + name + "(" + this.local(from) + " x){";
      for (let i = 0; i < options.length; i++) {
        const m = options[i];
        if (i < options.length - 1 || this.isLax(from)) text += "if" + this.test("x", from, m);
        text += "return " + this.convert(this.payload("x", from, m), m, to) + ";";
      }
      this.helpers.push(text + (this.isLax(from) ? 'fatal("freed too early");}' : "}"));
    }
    return name + "(" + e + ")";
  }

  /** `e`, which is known to be a value of both types. */
  convert(e: string, from: Type, to: Type): string {
    if (to.open !== null && from.kind !== TK.Union) return this.convert(e, from.open ?? from, to.open);
    if (to.isSingleton()) return this.only(to);
    if (from === to) return e;
    if (to.kind === TK.Box && from === to.elem) return this.prefixFor(from) + "BOX_NEW(" + this.stored(from) + "," + this.bufferKind(from).index + "," + (this.ts.holdsAddress(from) ? "1," : "0,") + e + ")";
    const interns = to.member(TK.Str)?.lit === true && (from.has(TK.Any) || from.members.includes(this.ts.str));
    if (from.isBoxed()) {
      if (to.isBoxed() && !interns) return e;
      if (to.kind === TK.Union && to.rep === Rep.Ptr && to.members.every(m => m.kind === TK.Class)) return "(ptr)" + e;
      return to.kind === TK.Union ? this.byCases(e, from, to) : this.fromAny(e, to);
    }
    if (from.kind !== TK.Union) {
      if (to.kind === TK.Union) {
        if (from === this.ts.str && to.member(TK.Str)?.lit === true) return this.interned(e, to);
        return this.intoUnion(e, from, to);
      }
      if (to.kind === TK.Any) return this.toAny(e, from);
      if (from.kind === TK.Array && to.kind === TK.Slice) return "left(" + e + ")";
      if (from.kind === TK.F64 && to.kind === TK.U64) return "(u64)" + e;
      if (from.kind === TK.F64 && to.isWord64()) return "(i64)" + e;
      if (from.kind === TK.Int && to.kind === TK.Int && to.hi < 65536 && to.lo >= -32768) return "(i32)(" + this.stored(to) + ")" + e;
      if (from.kind === TK.Int && to === this.ts.u32) return "(i64)(u32)" + e;
      const c = this.local(to);
      return c === this.local(from) ? e : "(" + c + ")" + e;
    }
    if (from.rep === Rep.Ptr) {
      const movesNull = from.has(TK.Null) && to.has(TK.Null) && from.has(TK.Undef) !== to.has(TK.Undef);
      if (to.isBoxed()) return from.has(TK.Null) || from.has(TK.Undef) || interns ? this.byCases(e, from, to) : "(u64)" + e;
      if (to.kind !== TK.Union || (to.rep === Rep.Ptr && !movesNull && !interns)) return e;
      return this.byCases(e, from, to);
    }
    if (to.kind === TK.Union && this.canonical(from) === this.canonical(to)) return e;
    const options = from.members.filter(m => this.fits(m, to));
    if (options.length === 1) return this.convert(this.payload(e, from, options[0]), options[0], to);
    return this.keepsBits(from, to, options) ? this.recast(e, from, to) : this.byCases(e, from, to);
  }

  readonly atOnce: AtOnce = new AtOnce(this);

  /** What goes before the name of a macro that stores a `t` in a new cell. */
  prefixFor(t: Type): string {
    if (!this.isRaced(t) && !(t.room > 0 && this.isRaced(t.elem!))) return "";
    return "/*give_" + this.atOnce.helpersFor(t) + "*/R_";
  }

  private keepsBits(from: Type, to: Type, options: Type[]): boolean {
    if (!this.isSteady(from) || !this.isSteady(to) || this.nicheIn(from) !== null || this.nicheIn(to) !== null) return false;
    if (this.endOfMembers(from) !== this.endOfMembers(to) || this.wayOf(to) === Way.Alike || (this.isLax(from) && !this.isLax(to))) return false;
    if (this.placeOfTag(from) !== this.placeOfTag(to) && (this.hasTagInLength(from) || this.hasTagInLength(to))) return false;
    const there = to.members.map((m, i) => this.tagOf(to, i));
    return options.every(m => there.includes(this.tagOf(from, from.members.indexOf(m))));
  }

  private recast(e: string, from: Type, to: Type): string {
    const name = "conv" + from.id + "_" + to.id;
    if (this.once(name)) {
      const isSame = this.placeOfTag(from) === this.placeOfTag(to) && this.bytesOfTag(from) === this.bytesOfTag(to) && this.wayOf(from) !== Way.InTurns && this.wayOf(to) !== Way.InTurns;
      const copy = "memcpy(&v,&x," + Math.min(this.sizeOf(from), this.sizeOf(to)) + ");" + (isSame ? "" : this.putTag("v", to, this.tagAt("x", from), false));
      this.helpers.push("INLINE " + this.local(to) + " " + name + "(" + this.local(from) + " x){" + this.local(to) + " v={{0}};" + copy + "return v;}");
    }
    return name + "(" + e + ")";
  }

  /** The literal that has the same text. */
  private interned(e: string, to: Type): string {
    const name = "intern" + to.id;
    if (this.once(name)) {
      let text = "static " + this.local(to) + " " + name + "(ptr x){";
      for (const m of to.members) {
        if (m.kind === TK.Str) text += "if(str_same(x," + this.only(m) + "))return " + this.intoUnion(this.only(m), m, to) + ";";
      }
      this.helpers.push(text + 'fatal("not among the literals");}');
    }
    return name + "(" + e + ")";
  }

  /** A view of the variable, field or element `e`. */
  borrow(e: string, t: Type): string {
    if (t.room > 0) return "(Sl){" + e + ".p," + t.room + "}";
    if (this.ts.isCopy(t) || t.kind === TK.Typed) return e;
    if (t.kind === TK.Box) {
      const inner = t.elem!;
      const direct = this.ts.borrowed(t).kind === TK.Ref && inner.kind !== TK.Box;
      return direct ? e : this.borrow("(*(" + this.stored(inner) + "*)" + e + ")", inner);
    }
    if (t.kind !== TK.Union) return "(ptr)&" + e;
    const to = this.ts.borrowed(t);
    if (t.rep === Rep.Ptr && to.rep === Rep.Ptr) return e;
    const name = "borrow" + t.id;
    if (this.once(name)) {
      let text = "INLINE " + this.local(to) + " " + name + "(" + this.stored(t) + "*x){";
      const isInPlace = to.rep === Rep.Tagged && t.members.every((m, i) => m.kind === TK.Struct && to.members.at(i) === this.ts.borrowed(m) && to.members[i].kind === TK.Ref);
      if (isInPlace) text += "static const u32 at[]={" + this.placesIn(this.canonical(t)).join() + "};" + this.local(to) + " v={{0}};v.u.m0=(char*)x+at[x->tag];v.tag=x->tag;return v;";
      const word = isInPlace || t.members.length < 4 ? null : this.wordOf(t, to);
      text += word ?? "";
      for (let i = 0; i < t.members.length && !isInPlace && word === null; i++) {
        const m = t.members[i];
        if (i < t.members.length - 1) text += "if" + this.test("(*x)", t, m);
        text += "return " + this.convert(this.borrow(this.payload("(*x)", t, m), m), this.ts.borrowed(m), to) + ";";
      }
      this.helpers.push(text + "}");
    }
    return name + "(&" + e + ")";
  }

  /** The view of `*x` without branches, if each member is a word or less or is viewed by its address. */
  private wordOf(t: Type, to: Type): string | null {
    if (to.rep !== Rep.Tagged || this.alignOf(to) !== 8 || this.sizeOf(to) !== 16 || this.nicheIn(to) !== null || t.members.length > 30) return null;
    const places = this.placesIn(this.canonical(t)), masks: string[] = [];
    let byAddress = 0;
    for (const [i, m] of t.members.entries()) {
      const isAddress = !m.isSingleton() && this.borrow("", m) === "(ptr)&", isWord = m.kind < TK.Struct ? m.kind !== TK.Simd : m.kind === TK.Box && this.borrow("", m) === "";
      if (to.members.at(i) !== this.ts.borrowed(m) || this.tagOf(to, i) !== i || places[i] + 8 > this.sizeOf(t) || !(isAddress || isWord)) return null;
      masks.push(isAddress || m.isSingleton() ? "0" : "-1ull>>" + (64 - 8 * this.sizeOf(m)));
      if (isAddress) byAddress |= 1 << i;
    }
    const tables = "static const u32 at[]={" + places.join() + "};static const u64 mask[]={" + masks.join() + "};";
    return tables + "u32 t=x->tag;char*p=(char*)x+at[t];u64 w;memcpy(&w,p,8);" + this.local(to) + " v={{(w&mask[t])|((u64)p&-(u64)(" + byAddress + ">>t&1))}};v.tag=t;return v;";
  }

  // ── dropping ──

  /** Frees what the variable, field or element `e` owns. */
  drop(e: string, t: Type): string {
    if (!this.ts.needsDrop(t)) return "";
    if (t.kind === TK.Array && !this.ts.needsDrop(t.elem!)) return "VEC_FREE(" + e + ");";
    if (t.kind === TK.Typed && this.p.guest?.sharesBuffers === true) return "";
    if (t.kind === TK.Typed) return (t.elem!.open !== null ? "WIPE(" + e + "," + this.sizeOf(t.elem!) + ");" : "") + "BUF_FREE(" + e + ".p);";
    if (t.kind === TK.Box) return "if(" + e + ")" + this.boxDropper(t.elem!) + "(cx," + e + ");";
    return this.dropper(t) + "(cx,&" + e + ");";
  }

  /** What is in it comes last, so that a list needs no stack. */
  private boxDropper(elem: Type): string {
    const name = "unbox" + elem.id;
    if (this.once(name)) {
      const head = "static void " + name + "(Cx*cx,ptr p)";
      const c = this.stored(elem);
      this.protos.push(head + ";");
      const text = "if(P_threads())return;" + c + " v=*(" + c + "*)p;BOX_FREE(" + c + "," + this.bufferKind(elem).index + ",p);" + this.drop("v", elem);
      this.helpers.push(head + "{" + text + "}");
    }
    return name;
  }

  dropper(t: Type): string {
    const name = "drop" + t.id;
    if (this.once(name)) {
      const head = "static void " + name + "(Cx*cx," + this.reached(t) + "*x)";
      this.protos.push(head + ";");
      let text = "if(P_threads())return;";
      if (t.kind === TK.Array) {
        text += "for(u32 i=0;i<x->len;i++){" + this.drop("((" + this.stored(t.elem!) + "*)x->p)[i]", t.elem!) + "}VEC_FREE(*x);";
      } else if (t.kind === TK.Typed || t.kind === TK.Box) {
        text += this.drop("(*x)", t);
      } else if (t.kind === TK.Struct) {
        for (const f of this.shapeOf(this.canonical(t).cls!).order) text += this.drop("x->" + this.fieldName(f), f.type);
      } else {
        for (const m of t.members) {
          if (this.ts.needsDrop(m)) text += "if" + this.test("(*x)", t, m) + "{" + this.drop(this.payload("(*x)", t, m), m) + "}";
        }
      }
      this.helpers.push(head + "{" + text + "}");
    }
    return name;
  }

  private carry(e: string, t: Type, texts: boolean): string {
    const name = this.carrier(t, texts);
    return name === "NO_DROP" ? "" : name + "(cx,&" + e + ",step);";
  }

  /** Shows `step` the buffers that a value owns, each before what is in it, and the strings and tickets if asked for. */
  carrier(t: Type, texts: boolean): string {
    if (!(texts ? this.ts.holdsAddress(t) || this.ts.holdsTicket(t) : this.ts.needsDrop(t))) return "NO_DROP";
    const name = (texts ? "carry" : "bring") + t.id;
    if (this.once(name)) {
      const head = "static void " + name + "(Cx*cx," + this.reached(t) + "*x,Step*step)";
      this.protos.push(head + ";");
      const rest = t.elem === null ? "" : "sizeof(" + this.stored(t.elem) + ")," + this.bufferKind(t.elem).index + ");";
      let text = "";
      if (this.ts.isTicket(t)) {
        text = "step(cx,(ptr*)x,0,A_TICKET);";
      } else if (t.kind === TK.Array) {
        const each = this.carry("((" + this.stored(t.elem!) + "*)x->p)[i]", t.elem!, texts);
        text = "step(cx,&x->p,(x->cap=x->len)*" + rest + "for(u32 i=0;i<x->len;i++){" + each + "}";
      } else if (t.room > 0) {
        text = "for(u32 i=0;i<" + t.room + ";i++){" + this.carry("x->p[i]", t.elem!, texts) + "}";
      } else if (t.kind === TK.Typed) {
        text = "step(cx,&x->p,x->len*" + rest;
      } else if (t.kind === TK.Box) {
        text = "if(*x){step(cx,x," + rest + this.carry("(*(" + this.stored(t.elem!) + "*)*x)", t.elem!, texts) + "}";
      } else if (t.kind === TK.Struct) {
        for (const f of this.shapeOf(this.canonical(t).cls!).order) text += this.carry("x->" + this.fieldName(f), f.type, texts);
      } else if (t.kind === TK.Str || t.isBoxed()) {
        text = "if(IS_CELL0((u64)*x))step(cx,(ptr*)x,0,A_STRING);";
      } else {
        for (const m of t.members) {
          const part = m.isSingleton() ? "" : this.carry(this.payload("(*x)", t, m, true), m, texts);
          if (part !== "") text += "if" + this.test("(*x)", t, m) + "{" + part + "}";
        }
      }
      this.helpers.push(head + "{" + text + "}");
    }
    return name;
  }

  // ── tracing ──

  private mayBeInside(t: Type): boolean {
    if (t.kind === TK.Ref) return !t.lasts || this.p.isHost || this.inOthers.has(this.p.pinKey(t.elem!));
    return t.kind === TK.Fixed && (this.tailElems.has(t.elem!) || t.name === "Window");
  }

  mark(e: string, t: Type): string {
    if (!this.ts.holdsAddress(t)) return "";
    if (t.room > 0) return "for(u32 i" + t.id + "=0;i" + t.id + "<" + t.room + ";i" + t.id + "++){" + this.mark(e + ".p[i" + t.id + "]", t.elem!) + "}";
    switch (t.kind) {
      case TK.Array:
      case TK.Typed:
        return "MARK(" + e + ".p);";
      case TK.Slice:
        return "if((u64)" + e + ".len<<16)MARK_INSIDE(" + e + ".p);";
      case TK.Ref:
      case TK.Fixed:
        return (this.mayBeInside(t) ? "MARK_INSIDE(" : "MARK(") + e + ");";
      case TK.Struct:
        return this.markParts(e, t);
      case TK.Union:
        if (t.rep === Rep.Slot) return "MARK(" + e + ");";
        return t.rep === Rep.Ptr ? this.mark(e, t.members.find(m => !m.isSingleton())!) : this.markParts(e, t);
      default:
        return "MARK(" + e + ");";
    }
  }

  /** Whether it holds what has to be released. What it leads to says so itself. */
  owes(e: string, t: Type): string {
    if (!this.ts.isLinear(t) || !this.isAggregate(t)) return "0";
    if (t.room > 0 || t.cls?.isResource === true) return "1";
    if (t.kind === TK.Struct) return this.fieldsOwe(e + ".", this.canonical(t).cls!);
    return "(" + ["0", ...t.members.map<string>((m, i) => (this.ts.isLinear(m) ? this.hasTag(e, t, i) + "&&" + this.owes(e + ".u.m" + i, m) : "0"))].join("||") + ")";
  }

  private fieldsOwe(before: string, c: ClassInfo): string {
    return "(" + ["0", ...this.shapeOf(c).order.filter(f => this.ts.isLinear(f.type)).map<string>(f => this.owes(before + this.fieldName(f), f.type))].join("||") + ")";
  }

  caseOfOwing(k: Kind): string {
    const t = k.type, c = k.of === KindOf.Cell ? t!.cls! : null;
    if (t === null ? !k.owes : c === null ? !this.ts.isLinear(t) : !c.fields.some(f => this.ts.isLinear(f.type))) return "";
    return "case " + k.index + ":return " + (c !== null && c.tail === null ? this.fieldsOwe("((" + this.struct(c) + "*)p)->", c) : c === null && k.size > 0 && t !== null ? this.owes("(*(" + this.stored(t) + "*)p)", t) : "1") + ";";
  }

  /** For audits: what `mark` would find is not on the stack. */
  kept(e: string, t: Type): string {
    if (!this.ts.holdsAddress(t)) return "";
    if (t.room > 0) return "for(u32 i" + t.id + "=0;i" + t.id + "<" + t.room + ";i" + t.id + "++){" + this.kept(e + ".p[i" + t.id + "]", t.elem!) + "}";
    if (t.kind !== TK.Struct && !this.isTagged(t)) return this.mark(e, t).replace("MARK_INSIDE(", "NOT_ON_STACK(").replace("MARK(", "NOT_ON_STACK(");
    const name = "kept" + t.id, head = "static void " + name + "(ptr at," + this.stored(t) + "*y,int where)";
    if (this.once(name)) {
      this.protos.push(head + ";");
      const fields = t.kind === TK.Struct ? this.shapeOf(this.canonical(t).cls!).order.map<string>(f => this.kept("(*y)." + this.fieldName(f), f.type)) : [];
      const members = t.members.map<string>((m, i) => (this.ts.holdsAddress(m) ? "if(" + this.hasTag("(*y)", t, i) + "){" + this.kept("(*y).u.m" + i, m) + "}" : ""));
      this.helpers.push(head + "{" + fields.join("") + members.join("") + "}");
    }
    return name + "(at,&" + e + ",where);";
  }

  private markParts(e: string, t: Type): string {
    const name = "mark" + t.id;
    if (!this.defined.has(name)) {
      let text = "";
      for (const f of t.kind === TK.Struct ? this.shapeOf(this.canonical(t).cls!).order : []) text += this.mark("(*y)." + this.fieldName(f), f.type);
      for (let i = 0; i < t.members.length; i++) {
        const part = this.mark("(*y).u.m" + i, t.members[i]);
        if (part !== "") text += (text === "" ? "if(" : "else if(") + this.hasTag("(*y)", t, i) + "){" + part + "}";
      }
      if (text.length < 200) return text.replaceAll("(*y)", e);
      this.defined.add(name);
      this.tracers.push("NOINLINE void " + name + "(Cx*cx,ptr p,u64 size," + this.stored(t) + "*y){" + byCalls(text) + "}");
    }
    return name + "(cx,p,size,(ptr)&" + e + ");";
  }

  /** Of the kinds of a host, for the next build. See first.ts. */
  readonly namesOfKinds: string[] = [];
  private readonly numbersFor = new Map<string, Gc<int[]>>();

  private stamp = "";
  /** Those that threads have needed: where the kinds of one size end, and where those of rows begin and end. */
  forThreads = "0,0,0";

  /** Other tables go by the kinds of rows than by those of one size. What tells kinds of the same name apart only holds for the same program. */
  keepNumbersFor(lines: string[]): void {
    this.stamp = "\t" + this.p.fns.length + " " + this.p.globals.length;
    const isOfOneSize = (name: string): boolean => "cpqr".includes(name.slice(0, 1));
    const names = lines.filter(line => line !== "-").map(line => (line.endsWith(this.stamp) ? line : line.split("\t")[0]));
    const count = Math.max(lines.indexOf("-"), 0), cells = names.slice(0, count).filter(isOfOneSize).length, rows = this.kinds.length + names.filter(isOfOneSize).length;
    if (count > 0) this.forThreads = [this.kinds.length + cells, rows, rows + count - cells].join();
    for (const name of [...names.filter(isOfOneSize), ...names.filter(name => !isOfOneSize(name))]) {
      (this.numbersFor.get(name) ?? this.numbersFor.set(name, []).get(name)!).unshift(this.kinds.length);
      this.kinds.push(new Kind(this.kinds.length, KindOf.Buffer, null));
    }
  }

  forgetNamesOfKinds(): string {
    this.numbersFor.clear();
    this.isWritten = true;
    return this.namesOfKinds.splice(0).join("\n");
  }

  private isWritten = false;

  private numberFor(key: string, type: Type | null): int {
    if (!this.p.isHost || this.isWritten) return this.kinds.length;
    const name = key[0] + (type === null ? key.slice(0, key.lastIndexOf(" ")) : (type.cls?.code?.name ?? type.toString())).replaceAll("\n", "");
    const exactly = name + "\t" + key + this.stamp, at = (this.numbersFor.get(exactly) ?? this.numbersFor.get(name))?.pop() ?? this.kinds.length;
    while (this.namesOfKinds.length <= at) this.namesOfKinds.push("");
    this.namesOfKinds[at] = exactly;
    return at;
  }

  newKind(key: string, of: KindOf, type: Type | null): Kind {
    const at = this.numberFor(key, type), k = new Kind(this.firstKind + at, of, type);
    k.hides = type !== null && (of === KindOf.Cell ? type.cls!.fields.some(f => this.ts.isSecret(f.type)) : this.ts.isSecret(type));
    k.hasTurns = type !== null && (of === KindOf.Cell ? type.cls!.fields.some(f => this.hasTurns(f.type)) : this.hasTurns(type));
    k.isPrivate = type !== null && this.shared !== null && !this.isRaw(type) && !(of === KindOf.Cell ? this.shared.hasExactly(type.cls!) : this.shared.hasRows(type));
    k.staysBehind = k.isPrivate && !(of === KindOf.Cell ? this.shared!.outlives(type!.cls!) : this.shared!.mayOutlive(type!));
    if (at < this.kinds.length) this.kinds[at] = k;
    else this.kinds.push(k);
    this.kindByKey.set(key, k);
    return k;
  }

  setTrace(k: Kind, text: string): void {
    if (text === "") return;
    if (k.isVague) k.exact = "trace" + k.index;
    else k.trace = "trace" + k.index;
    this.tracers.push("static void trace" + k.index + "(Cx*cx,ptr p,u64 size){" + (k.isVague || text.length > 800 ? byCalls(text) : text) + "}");
  }

  private eachElement(elem: Type, base: string, count: string): string {
    const one = this.mark("e[i]", elem);
    return one === "" ? "" : "{" + this.stored(elem) + "*e=" + base + ";for(u64 i=0,n=" + count + ";i<n;i++){" + one + "}}";
  }

  /** The members of a union that is copied share their room, so what is there may be no address. False if it is too large. */
  private locate(within: string, path: string, t: Type, exact: string[], inside: string[]): boolean {
    if (!this.ts.holdsAddress(t)) return true;
    const below = path === "" ? "" : path + ".";
    const bit = (to: string): string => (to === "" ? "|1" : "|1ull<<__builtin_offsetof(" + within + "," + to + ")/8");
    for (let i = 0; i < t.room; i++) if (i === 56 || !this.locate(within, below + "p[" + i + "]", t.elem!, exact, inside)) return false;
    if (t.room > 0) return true;
    if (t.kind === TK.Struct) return this.shapeOf(this.canonical(t).cls!).order.every(f => this.locate(within, below + this.fieldName(f), f.type, exact, inside));
    if (t.kind === TK.Union && t.rep === Rep.Ptr) return this.locate(within, path, t.members.find(m => !m.isSingleton())!, exact, inside);
    if (t.kind === TK.Union && t.rep === Rep.Tagged) {
      const isVague = this.ts.isCopy(t) && !t.members.every(m => m.isSingleton() || ((m.isCell() || m.isPinned()) && !this.mayBeInside(m)));
      const sure = isVague ? inside : exact;
      this.isVague ||= isVague;
      return this.canonical(t).members.every((m, i) => m.isSingleton() || this.locate(within, below + "u.m" + i, m, sure, inside));
    }
    if (t.kind === TK.Slice) inside.push(bit(below + "p"));
    else if (this.mayBeInside(t)) inside.push(bit(path));
    else exact.push(bit(t.kind === TK.Array || t.kind === TK.Typed ? below + "p" : path));
    return true;
  }

  /** From where to where a `t` has addresses, or 0 for all of it. */
  spanOf(t: Type): string {
    if ((t.kind === TK.Slice || t.kind === TK.Typed || t.kind === TK.Array) && t.room === 0) return "8<<10";
    if ((t.kind !== TK.Struct && t.kind !== TK.Union) || !this.isAggregate(t) || this.sizeOf(t) > 512) return "0";
    const c = this.stored(t), words: string[] = [];
    if (this.once("B" + c)) this.typeDefs.push("enum{B" + c + "=" + (this.locate(c, "", t, words, words) && words.length > 0 ? "SPAN_OF(0" + words.join("") + ")" : "0") + "};");
    return "B" + c;
  }

  private isVague = false;

  /** The fields of `c` come first, and from `first` bytes on there are as many of `row` as fit. False if a tracer is needed. */
  private setForm(k: Kind, c: ClassInfo | null, first: int, row: Type | null): boolean {
    const exact: string[] = c !== null && this.hasFace(c) ? ["|1ull<<__builtin_offsetof(" + this.struct(c) + ",face)/8"] : [];
    const inside: string[] = [];
    const inRow: string[] = [];
    const insideRow: string[] = [];
    this.isVague = false;
    if (first > 448 || (c !== null && !this.shapeOf(c).order.every(f => this.locate(this.struct(c), this.fieldName(f), f.type, c.lodges && mayLodge(f) ? inside : exact, inside)))) return false;
    if (row !== null && (!this.locate(this.stored(row), "", row, inRow, insideRow) || (inRow.length + insideRow.length > 0 && this.sizeOf(row) > 256))) return false;
    const all = inRow.join("") + insideRow.join("");
    const rows = all === "" ? "0" : "ROW_FORM(0" + all + "," + first + "," + this.sizeOf(row!) + "," + Math.min(insideRow.length, 1) + ")";
    k.form = "{0" + exact.join("") + ",0" + inside.join("") + "|" + (c?.lodges === true ? "(129+(" + k.lodge + ")/8+0ull)" : (first >> 3) + "ull") + "<<56," + rows + "}";
    if (inside.length === 0) k.form = "{0" + exact.join("") + ",0," + rows + "}";
    k.isVague = this.isVague;
    return !k.isVague;
  }

  hasFace(c: ClassInfo): boolean {
    return c.isDeclared || this.faceAt(c) > 0;
  }

  /** 0 if it has a tail */
  sizeOfCell(c: ClassInfo): int {
    return c.tail === null ? roundUp(this.shapeOf(c).size, 16) : 0;
  }

  cellKind(c: ClassInfo): Kind {
    let k = this.kindByKey.get("c" + c.id);
    if (k === undefined) {
      k = this.newKind("c" + c.id, KindOf.Cell, c.type);
      const s = this.shapeOf(c);
      k.cid = c.isStage ? STAGED : c.cid;
      k.size = this.sizeOfCell(c);
      if (c.lodges) k.lodge = wayToRoom(this, c);
      const isPart = c.transparent && c.needsFace && c.fields[0].type.kind === TK.Typed;
      if (!isPart && this.setForm(k, c, s.size, c.tail === null ? null : c.tail.type.elem)) return k;
      const cells = s.order.filter(f => this.ts.holdsAddress(f.type));
      if (c.isStage && !k.isVague && cells.every(f => this.mark("", f.type) === "MARK();")) {
        k.trace = "trace_words";
        k.words = "(const u16[]){" + cells.map(f => "__builtin_offsetof(" + this.struct(c) + "," + this.fieldName(f) + ")/8,").join("") + "0}";
        return k;
      }
      let text = this.hasFace(c) ? "MARK(x->face);" : "";
      for (const f of s.order) text += c.lodges && mayLodge(f) ? "MARK_INSIDE(x->" + this.fieldName(f) + ".p);" : this.mark("x->" + this.fieldName(f), isPart ? this.ts.borrowed(f.type) : f.type);
      if (c.tail !== null) text += this.eachElement(c.tail.type.elem!, "(ptr)(x+1)", "FITTING(FIXED_LEN(TAIL(x)),sizeof*x,sizeof*e)");
      this.setTrace(k, text === "" ? "" : this.struct(c) + "*x=p;" + text);
    }
    return k;
  }

  /** Every pattern of bits is a value. */
  isRaw(t: Type): boolean {
    return t.isWord64() || t.kind === TK.Simd || (t.kind === TK.Int && t.hi - t.lo + 1 === 2 ** (8 * this.intBytes(t)));
  }

  /** So it is for all its fields, and it is not the library's, which may rely on more. */
  private isRawRow(t: Type): boolean {
    if (t.kind !== TK.Struct) return this.elementKey(t.room > 0 ? t.elem! : t) === "raw";
    const c = this.canonical(t).cls!, s = this.shapeOf(c);
    return this.ts.isCopy(t) && t.open === null && c.module?.isLib !== true && s.guests.size === 0 && s.order.length > 0 && s.order.every(f => this.isRawRow(f.type));
  }

  private elementKey(t: Type): string {
    if (this.isRaw(t)) return t.open !== null ? "secret" : "raw";
    return String(t.kind === TK.Struct || t.kind === TK.Union ? this.canonical(t).id : t.id);
  }

  /** The kind of a letter says what is in it. */
  bufferKind(elem: Type, isLetter: boolean = false): Kind {
    const ofRaw = (elem.kind === TK.Struct || this.isLax(elem)) && this.shared?.hasRows(elem) === false ? "raw, apart" : "raw";
    const key = "b" + (isLetter && this.isRaw(elem) ? elem.id : !isLetter && (this.isRawRow(elem) || this.isLax(elem)) ? ofRaw : this.elementKey(elem));
    let k = this.kindByKey.get(key);
    if (k === undefined) {
      k = this.newKind(key, KindOf.Buffer, elem);
      k.isRaw = key === "braw";
      k.staysBehind ||= key === "braw, apart";
      if (!this.setForm(k, null, 0, elem)) this.setTrace(k, this.eachElement(elem, "p", "size/" + this.sizeOf(elem)));
      if (this.hasTurns(elem)) k.rows = this.atOnce.wiper(elem);
    }
    const c = elem.kind === TK.Struct ? elem.cls! : null;
    k.hasKeys = c?.sym?.name === "Entry" && c.module!.path === this.p.libDir + "/map.ts" && c.targs[0] !== this.ts.str && this.ts.holdsAddress(c.targs[0]);
    return k;
  }

  /** For a `t` that is pinned, and has a cell for itself. */
  pinKind(t: Type, isOwn: boolean = false): Kind {
    const key = (isOwn ? "q" : "p") + this.elementKey(t);
    let k = this.kindByKey.get(key);
    if (k === undefined) {
      k = this.newKind(key, KindOf.Buffer, t);
      k.size = roundUp(this.sizeOf(t), 16);
      k.isPrivate = isOwn || (k.isPrivate && !this.shared!.hasValues(t));
      k.staysBehind = isOwn ? this.shared!.staysInVariables(t) : k.isPrivate && !this.shared!.mayOutlive(t);
      const isFormed = t.kind === TK.Struct ? this.setForm(k, this.canonical(t).cls, this.sizeOf(t), null) : this.setForm(k, null, 0, t);
      if (!isFormed) this.setTrace(k, this.stored(t) + "*x=p;" + this.mark("(*x)", t));
    }
    return k;
  }

  /** The policy of the collector has a function for it. */
  specialKind(name: string, elem: Type, rows: Type): Kind {
    let k = this.kindByKey.get(name + elem.id);
    if (k === undefined) {
      k = this.newKind(name + elem.id, KindOf.Fixed, elem);
      k.isPrivate = this.shared?.hasRows(rows) === false;
      k.staysBehind = k.isPrivate && !this.shared!.mayOutlive(rows);
      k.blank = name === "stack" ? 10 : 2;
      this.setTrace(k, "TELL(policy_" + name + ",p);");
    }
    return k;
  }

  fixedKind(elem: Type): Kind {
    const key = "f" + this.stored(elem) + this.elementKey(elem);
    let k = this.kindByKey.get(key);
    if (k === undefined) {
      k = this.newKind(key, KindOf.Fixed, elem);
      if (!this.setForm(k, null, 8, elem)) this.setTrace(k, this.eachElement(elem, "(ptr)FIXED_DATA(p)", "FITTING(FIXED_LEN(p),8,sizeof*e)"));
    }
    return k;
  }
}

/** What is allocated goes by this number, and what is accessed by what C makes of the type. */
function sized(name: string, size: int): string {
  return "_Static_assert(sizeof(" + name + ")==" + size + ',"");';
}

function wholeDigits(n: number): string {
  return n.toFixed(0);
}
