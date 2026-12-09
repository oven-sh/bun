"use dough";
import { check } from "dough";
import { Node } from "./ast.ts";
import { Guess, Guesses, Stage } from "./surmise.ts";
import type { Clo, Fn, Module, Sym, Var } from "./ir.ts";

export const enum TK {
  Never,
  Undef,
  Null,
  /** The hole of an array, a variable in its temporal dead zone. No member of `any`. */
  Empty,
  Bool,
  Int,
  F64,
  F32,
  I64,
  U64,
  /** `hi` bits in lanes of `lo` bits. */
  Simd,
  Str,
  Any,
  Class,
  /** A function that lives in the heap. */
  Fn,
  Iface,
  /** An array of fixed length that lives in the heap. */
  Fixed,
  Struct,
  Array,
  /** Owns a buffer of fixed length. */
  Typed,
  Box,
  /** The borrowed form of `Typed`. */
  Slice,
  /** The borrowed form of the other owned types, or the address of a variable. */
  Ref,
  Union,
  /** Known while compiling: a closure, a class, a module, an enum. */
  Static,
  /** An alias that is being resolved. */
  Shell,
}

/** With the number of a class of a guest, it is the origin of that. */
export const OF_GUEST = 0x7fff0000;

export function originFrom(hash: i32): u32 {
  const origin = ((hash >>> 2) | 0x40000000) >>> 0;
  return origin >= OF_GUEST ? origin - 0x10000 : origin;
}

export const enum Rep {
  /** One word: an address, 0 for the first of `undefined` and `null`, 2 for `null` beside `undefined`. */
  Ptr,
  Tagged,
  /** One word, as for `any`. */
  Slot,
}

export const SAFE = 9007199254740992;
export const LIMIT = 9223372036854775808;

function isTiny(t: Type): boolean {
  return t.isNullish() || t.kind === TK.Bool || (t.kind === TK.Int && t.lo >= -32768 && t.hi < 65536);
}

export class Field {
  /** Its type is being found */
  isUntold = false;
  /** What can write the field with this key can write this one, or -1. */
  shadow: i32 = -1;
  readonly = false;
  /** In an object that a guest has laid out. */
  at: int = -1;
  storedAs = "";
  optional = false;
  /** What is written, if it is `undefined` until it is set */
  meant: Type | null = null;
  isTail = false;
  /** If its owner stays where it is, what refers to it does not die. */
  isPinned = false;
  isParameter = false;
  isGhost = false;
  isHint = false;
  /** By `in` */
  isAskedFor = false;
  /** How much the program that is written makes use of it */
  uses: i32 = 0;
  index: i32 = 0;
  /** What effects call this field. */
  key: i32 = 0;
  init: Node | null = null;
  /** The member or the parameter of a class that declares it. */
  decl: Node | null = null;
  constructor(
    readonly name: string,
    public type: Type,
    readonly owner: ClassInfo,
  ) {}
}

export class TypeEnv {
  readonly names = new Map<string, Type>();
  constructor(readonly parent: TypeEnv | null) {}

  get(name: string): Type | null {
    for (let e: TypeEnv | null = this; e !== null; e = e.parent) {
      const t = e.names.get(name);
      if (t !== undefined) return t;
    }
    return null;
  }
}

/** A method that is called through a table. */
export class Slot {
  impls = new Map<ClassInfo, Fn>();
  /** Of a generic method */
  targs: Type[] = [];
  hasRest = false;
  written: Type | null = null;
  /** See `Demand.noteWhoHas`. */
  usableIn: u16 = 0;
  constructor(
    readonly id: i32,
    readonly owner: ClassInfo,
    readonly name: string,
    readonly prefix: string,
    readonly params: Type[],
    readonly own: boolean[],
    public ret: Type,
  ) {}

  isForgotten = false;
  /** It could not be filled, so that nothing calls through it. */
  isGivenUp = false;

  forget(nothing: Type): void {
    this.isForgotten = true;
    this.params.length = 0;
    this.written = null;
    this.ret = nothing;
  }
}

export class ClassInfo {
  decl: Node | null = null;
  module: Module | null = null;
  sym: Sym | null = null;
  env: TypeEnv = new TypeEnv(null);
  readonly targs: Type[] = [];
  base: ClassInfo | null = null;
  readonly subs: ClassInfo[] = [];
  isValue = false;
  isTuple = false;
  isIface = false;
  isAbstract = false;
  /** `Gc<T>` and the cell of a captured variable: one field that stands for the object. */
  transparent = false;
  /** A cell that has not been asked for: see `Program.placed`. */
  isPlaced = false;
  /** Its instance is a class: that one, or for null any. */
  isMeta = false;
  meta: Sym | null = null;
  /** Fields of a base that get another first value */
  get again(): Gc<Map<Field, Node>> {
    return (this.againSoFar ??= new Map<Field, Node>());
  }
  private againSoFar: Gc<Map<Field, Node>> | null = null;
  /** Fields that a base reaches by accessors */
  get promised(): Gc<Set<string>> {
    return (this.promisedSoFar ??= new Set<string>());
  }
  private promisedSoFar: Gc<Set<string>> | null = null;
  isClosure = false;
  /** Of what `bind` makes: how many arguments it holds */
  boundTo: int = -1;
  /** See `Demand.noteWhoHas`. */
  usableIn: u16 = 0;
  /** Must be consumed exactly once. */
  isResource = false;
  isShared = false;
  /** See `Alone`. */
  isAlone = false;
  /** See lodging.ts */
  lodges = false;
  /** See `Stages`. */
  isStage = false;
  /** In a guest. Its instances are objects of JavaScript: by a header, or of which only the types are known. */
  isDeclared = false;
  isForeign = false;
  /** JavaScript cannot add to an instance. */
  isClosed = false;
  /** It stands for the private methods, which an object gets once `super()` has returned. */
  brand: Field | null = null;
  /** JavaScript gets something else that stands for an instance. */
  needsFace = false;
  /** What is of this class now need not be later. It remains of the base class. */
  isPassing = false;
  /** Beside other values in a union it is in a box, so that they do not take as much room. */
  isBulky = false;
  /** Of a `Cpu`: what an instance proves that the processor has, or -1. */
  cpu: i32 = -1;
  instantiated = false;
  /** It has only been made as the round before had it. */
  isPresumed = false;
  /** It is a value as long as nothing speaks against that. */
  isGuessed = false;
  resolved = false;
  resolving = false;
  /** All fields, those of the base first. */
  readonly fields: Field[] = [];
  /** For an object type: the names in the order in which they are declared. */
  readonly order: string[] = [];
  /** By name; accessors have the prefix "get " or "set ", statics "static ". */
  members = new Map<string, Node>();
  get overloaded(): Gc<Set<string>> {
    return (this.overloadedSoFar ??= new Set<string>());
  }
  private overloadedSoFar: Gc<Set<string>> | null = null;
  readonly slots: Slot[] = [];
  readonly implementers: ClassInfo[] = [];
  /** See `moreFor` */
  more: Gc<ClassInfo[]> | null = null;
  tail: Field | null = null;
  tailParam: i32 = -1;
  tailLeast: i32 = 0;
  /** `this.tail = fixed(...)` */
  tailSetter: Node | null = null;
  /** It is left to who makes the object. */
  tailIsZero = false;
  /** At least the size of its fields. */
  words: number = -1;
  /** The field of the base class that is the length of the tail. */
  tailLength: Field | null = null;
  type: Type | null = null;
  cid: i32 = 0;
  lastCid: i32 = 0;
  /** What runs a closure of this class. */
  code: Fn | null = null;
  fnType: Type | null = null;

  constructor(
    readonly id: i32,
    readonly name: string,
  ) {}

  /** They take no room. */
  readonly ghosts: Field[] = [];

  field(name: string): Field | null {
    for (const f of this.fields) if (f.name === name) return f;
    for (const f of this.ghosts) if (f.name === name) return f;
    return null;
  }

  forgetText(): void {
    for (const n of [this.decl, this.sym?.node, this.tailSetter]) n?.forget();
    this.members = new Map<string, Node>();
    for (const f of [...this.fields, ...this.ghosts]) if (f.owner === this) for (const n of [f.init, f.decl]) n?.forget();
  }

  /** It is made again if it is asked for. */
  forgetNothing(): void {
    if (this.againSoFar?.size === 0) this.againSoFar = null;
    if (this.promisedSoFar?.size === 0) this.promisedSoFar = null;
    if (this.overloadedSoFar?.size === 0) this.overloadedSoFar = null;
  }

  isForgotten = false;

  forgetMembers(): void {
    this.isForgotten = true;
    this.forgetText();
    this.fields.length = this.ghosts.length = this.order.length = this.targs.length = this.slots.length = 0;
    this.tail = this.tailLength = null;
    this.env = new TypeEnv(null);
  }

  /** What `originOfClass` says. */
  origin(): u32 {
    const path = this.module?.path ?? "";
    const text = path.slice(path.lastIndexOf("/", path.lastIndexOf("/") - 1)) + this.name;
    let hash: i32 = 0;
    for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 16777619) ^ text.charCodeAt(i)) | 0;
    return originFrom(hash);
  }

  extendsClass(other: ClassInfo): boolean {
    for (let c: ClassInfo | null = this; c !== null; c = c.base) if (c === other) return true;
    return false;
  }
}

function depthOf(c: ClassInfo): int {
  return c.base === null ? 0 : depthOf(c.base) + 1;
}

/** The classes that a value of some type can have been made as */
export class Kinds {
  /** As they have turned up */
  readonly found: ClassInfo[] = [];
  readonly known = new Set<ClassInfo>();
  deepestFirst: Gc<ClassInfo[]> = [];
  made = 0;
  above = 0;
}

export class Census {
  readonly made: ClassInfo[] = [];
  private readonly byType = new Map<Type, Kinds>();

  /** `above`: how many there are for which `isAbove` holds */
  of(t: Type, above: int, isAbove: (c: ClassInfo) => boolean): Kinds {
    if (!this.byType.has(t)) this.byType.set(t, new Kinds());
    const kinds = this.byType.get(t)!, before = kinds.found.length;
    for (let i = kinds.above === above ? kinds.made : 0; i < this.made.length; i++) {
      let at: ClassInfo | null = this.made[i];
      while (at !== null && !isAbove(at)) at = at.base;
      if (at !== null && kinds.known.size < kinds.known.add(this.made[i]).size) kinds.found.push(this.made[i]);
    }
    kinds.above = above;
    kinds.made = this.made.length;
    if (kinds.found.length === before) return kinds;
    kinds.deepestFirst = kinds.found.slice();
    kinds.deepestFirst.sort((a, b) => depthOf(b) - depthOf(a) || a.id - b.id);
    return kinds;
  }

  keep(stays: (c: ClassInfo) => boolean): void {
    this.made.push(...this.made.splice(0).filter(stays));
    this.byType.clear();
  }
}

/** What has been lowered has gone by the first `seen` of the classes, as far as they matter to it. */
export class Glance {
  constructor(
    readonly of: Type,
    readonly matters: Own<(t: Type) => boolean>,
    public seen: int,
  ) {}
}

export class EnumInfo {
  readonly values = new Map<string, number>();
  readonly texts = new Map<string, string>();
  type: Type | null = null;
  isUsual = false;
  constructor(readonly name: string) {}
}

export class Type implements Alone {
  lo: number = 0;
  hi: number = 0;
  /** A literal string or boolean; a float that has no fraction; a typed array of secrets that is only read. */
  lit = false;
  /** A literal of which each unit fits a byte. */
  isNarrow = false;
  /** Of a literal: it is no atom. */
  isTable = false;
  str = "";
  elem: Type | null = null;
  members: Type[] = [];
  cls: ClassInfo | null = null;
  enm: EnumInfo | null = null;
  params: Type[] = [];
  own: boolean[] = [];
  required: i32 = 0;
  /** The last parameter is the list of the rest. */
  hasRest = false;
  ret: Type | null = null;
  rep: Rep = Rep.Ptr;
  sym: Sym | null = null;
  clo: Clo | null = null;
  /** For `Typed` and `Slice`: the name of the constructor. */
  name = "";
  /** For a `Typed`: it has no buffer, but that many elements in its owner. */
  room: int = 0;
  /** For a `Slice` or a `Ref`: it leads to what belongs to the collector. */
  lasts = false;
  /** A float that may be any NaN, so that it must never be boxed. */
  isRaw = false;
  /** The name of an alias that mentions itself */
  alias = "";
  /** See surmise.ts */
  guess: Guess | null = null;
  /** Of a function: see landing.ts */
  lands = false;
  /** 0 unknown, 1 yes, 2 no, 3 while it is being found out. If it is asked for then, or before the fields are known, it is no. */
  copyState: u8 = 0;
  /** It holds no secret, and that is final. */
  isPlain = false;
  /** What `leadsTo` has found. */
  leads: i32 = 0;
  borrowedForm: Type | null = null;
  /** Of a type that has only one. */
  value: Var | null = null;
  shellUsed = false;
  /** Something has depended on what it is going to be. */
  shellSeenInto = false;
  /** It has become a member of a union. */
  shellJoined = false;
  /** For a secret number, vector or value: the same type without that. */
  open: Type | null = null;

  constructor(
    public kind: TK,
    readonly id: i32,
  ) {}

  become(t: Type): void {
    this.kind = t.kind;
    this.lo = t.lo;
    this.hi = t.hi;
    this.lit = t.lit;
    this.isNarrow = t.isNarrow;
    this.str = t.str;
    this.elem = t.elem;
    this.members = t.members.slice();
    this.cls = t.cls;
    this.enm = t.enm;
    this.params = t.params.slice();
    this.own = t.own.slice();
    this.required = t.required;
    this.hasRest = t.hasRest;
    this.ret = t.ret;
    this.rep = t.rep;
    this.name = t.name;
    this.lasts = t.lasts;
    this.isRaw = t.isRaw;
    this.lands = t.lands;
    this.room = t.room;
  }

  isUnit(): boolean {
    return this.kind <= TK.Empty || this.kind === TK.Static;
  }

  /** The value follows from the type, so a field of it takes no room. */
  isSingleton(): boolean {
    if (this.kind === TK.Int) return this.lo === this.hi;
    if (this.kind === TK.Str || this.kind === TK.Bool) return this.lit;
    return this.isUnit();
  }

  isNullish(): boolean {
    return this.kind === TK.Undef || this.kind === TK.Null;
  }

  isNumber(): boolean {
    return this.kind === TK.Int || ((this.kind === TK.F64 || this.kind === TK.F32) && !this.isRaw);
  }

  hasRaw(): boolean {
    return this.isRaw || this.members.some(m => m.isRaw);
  }

  /** It does not fit `unknown` as it is. */
  mayNeedFace(): boolean {
    return this.cls?.needsFace === true || this.members.some(m => m.cls?.needsFace === true);
  }

  isWord64(): boolean {
    return this.kind === TK.I64 || this.kind === TK.U64;
  }

  /** Has the representation of `any`. */
  isBoxed(): boolean {
    return this.kind === TK.Any || (this.kind === TK.Union && this.rep === Rep.Slot);
  }

  /** The address of a cell with a header. */
  isCell(): boolean {
    return this.kind === TK.Str || (this.kind >= TK.Class && this.kind <= TK.Fixed);
  }

  has(kind: TK): boolean {
    if (this.kind !== TK.Union) return this.kind === kind;
    for (const m of this.members) if (m.kind === kind) return true;
    return false;
  }

  /** It points at what something else owns. */
  isView(): boolean {
    if (this.kind === TK.Union) return this.members.some(m => m.isView());
    return (this.kind === TK.Ref || this.kind === TK.Slice) && !this.lasts;
  }

  /** Some elements of an array that is not typed. */
  isPart(): boolean {
    return this.kind === TK.Slice && this.name === "";
  }

  isPinned(): boolean {
    return this.kind === TK.Ref && this.lasts;
  }

  member(kind: TK): Type | null {
    if (this.kind !== TK.Union) return this.kind === kind ? this : null;
    for (const m of this.members) if (m.kind === kind) return m;
    return null;
  }

  private isBeingWritten = false;

  toString(): string {
    if (this.isBeingWritten) return "...";
    this.isBeingWritten = true;
    const text = this.written();
    this.isBeingWritten = false;
    return text;
  }

  private written(): string {
    if (this.open !== null) return "Secret<" + this.open.toString() + ">";
    switch (this.kind) {
      case TK.Never:
        return "never";
      case TK.Undef:
        return "undefined";
      case TK.Null:
        return "null";
      case TK.Empty:
        return "Empty";
      case TK.Bool:
        return this.lit ? (this.lo === 1 ? "true" : "false") : "boolean";
      case TK.Int:
        return this.intName();
      case TK.F64:
        return this.isRaw ? "raw64" : "number";
      case TK.F32:
        return this.isRaw ? "raw32" : "f32";
      case TK.I64:
        return "i64";
      case TK.U64:
        return "u64";
      case TK.Simd:
        return this.name;
      case TK.Str:
        return this.lit ? JSON.stringify(this.str) : this.name === "" ? "string" : this.name;
      case TK.Any:
        return "unknown";
      case TK.Class:
      case TK.Iface:
      case TK.Struct:
        return this.cls!.name;
      case TK.Fn:
        return "(" + this.params.map(p => p.toString()).join(", ") + ") => " + this.ret!.toString();
      case TK.Fixed:
        return (this.name === "" ? "Fixed" : this.name) + "<" + this.elem!.toString() + ">";
      case TK.Array:
        return this.elem!.kind === TK.Union ? "(" + this.elem!.toString() + ")[]" : this.elem!.toString() + "[]";
      case TK.Typed:
        return this.room > 0 ? "Inline<" + this.typedName() + ", " + this.room + ">" : this.typedName();
      case TK.Box:
        return "Box<" + this.elem!.toString() + ">";
      case TK.Slice:
        return (this.lasts ? "Lasting<" : "View<") + this.typedName() + ">";
      case TK.Ref:
        return (this.lasts ? "Pinned<" : "View<") + this.elem!.toString() + ">";
      case TK.Union:
        return this.members.slice(0, 12).map(m => m.toString()).join(" | ") + (this.members.length > 12 ? " | ..." : "");
      case TK.Static:
        return this.sym !== null ? "typeof " + this.sym.name : "function";
      case TK.Shell:
        return "(recursive type)";
    }
  }

  private typedName(): string {
    if (this.name === "") return this.isView() ? "..." + this.elem!.toString() : this.elem!.toString() + "[]";
    return this.lit ? "Readonly<Secret<" + this.name + ">>" : this.elem!.open !== null ? "Secret<" + this.name + ">" : this.name;
  }

  private intName(): string {
    if (this.enm !== null) return this.enm.name;
    if (this.lo === this.hi) return String(this.lo);
    if (this.lo === -SAFE && this.hi === SAFE - 1) return "int";
    for (const bits of [8, 16, 32]) {
      if (this.lo === 0 && this.hi === 2 ** bits - 1) return "u" + bits;
      if (this.lo === -(2 ** (bits - 1)) && this.hi === 2 ** (bits - 1) - 1) return "i" + bits;
    }
    return "int[" + this.lo + ".." + this.hi + "]";
  }
}

/** Raises an upper bound where a float is no longer exact. */
function snap(x: number): number {
  if (x <= SAFE) return Math.max(x, -SAFE);
  let p = SAFE * 2;
  while (p <= x) p *= 2;
  return p;
}

const FEW = 8192;

/** The members of unions are in one order. */
function areAmong(some: Type, all: Type): boolean {
  let at = 0;
  for (const m of some.members) {
    while (at < all.members.length && all.members[at] !== m) at++;
    if (at === all.members.length) return false;
  }
  return true;
}

export class Types {
  readonly census = new Census();
  readonly all: Type[] = [];
  interned = new Map<string, Type>();
  /** Of integers: by the lower bound and the upper, and by the only value. */
  private ranges = new Map<number, Gc<Map<number, Type>>>();
  private readonly few: (Type | null)[] = [];
  private exact: Gc<Map<number, Type>> = new Map<number, Type>();
  readonly never: Type;
  readonly undef: Type;
  readonly nul: Type;
  readonly empty: Type;
  readonly bool: Type;
  readonly yes: Type;
  readonly no: Type;
  readonly f64: Type;
  readonly whole: Type;
  /** See `Mostly`. */
  readonly mostly: Type;
  hasMostly = false;
  readonly f32: Type;
  readonly raw64: Type;
  readonly raw32: Type;
  readonly i64: Type;
  readonly u64: Type;
  readonly str: Type;
  /** A string of which there is one copy, so that its address stands for its text. */
  readonly atom: Type;
  readonly any: Type;
  readonly int: Type;
  readonly i32: Type;
  readonly u32: Type;
  readonly u8: Type;
  readonly len: Type;
  readonly vecLen: Type;
  readonly arrayLen: Type;

  /** The program mentions a secret. */
  hasSecrets = false;

  constructor(
    readonly resolve: (c: ClassInfo) => void,
    readonly tuple: (parts: Type[]) => Type,
  ) {
    for (let i = 0; i < FEW; i++) this.few.push(null);
    this.never = this.make(TK.Never);
    this.undef = this.make(TK.Undef);
    this.nul = this.make(TK.Null);
    this.empty = this.make(TK.Empty);
    this.bool = this.make(TK.Bool);
    this.no = this.make(TK.Bool);
    this.no.lit = true;
    this.yes = this.make(TK.Bool);
    this.yes.lit = true;
    this.yes.lo = 1;
    this.f64 = this.make(TK.F64);
    this.whole = this.make(TK.F64);
    this.mostly = this.make(TK.F64);
    this.whole.lit = true;
    this.f32 = this.make(TK.F32);
    this.raw64 = this.make(TK.F64);
    this.raw32 = this.make(TK.F32);
    this.raw64.isRaw = this.raw32.isRaw = true;
    this.i64 = this.make(TK.I64);
    this.u64 = this.make(TK.U64);
    this.str = this.make(TK.Str);
    this.atom = this.make(TK.Str);
    this.atom.name = "Atom";
    this.any = this.make(TK.Any);
    this.int = this.range(-SAFE, SAFE - 1);
    this.i32 = this.range(-2147483648, 2147483647);
    this.u32 = this.range(0, 4294967295);
    this.u8 = this.range(0, 255);
    this.len = this.range(0, 140737488355328);
    this.vecLen = this.u32;
    this.arrayLen = this.range(0, 2147483647);
    this.basics = this.all.length;
  }

  private basics = 0;

  basic(): Type[] {
    return this.all.slice(0, this.basics);
  }

  forgetAllBut(known: Set<Type>): void {
    const left = <K>(all: Map<K, Type>): Map<K, Type> => new Map<K, Type>([...all].filter(([, t]) => known.has(t)));
    for (let i = 0; i < this.all.length; i++) if (!known.has(this.all[i])) this.all[i] = this.never;
    for (let i = 0; i < FEW; i++) if (this.few[i] !== null && !known.has(this.few[i]!)) this.few[i] = null;
    this.compared = new Map<number, boolean>();
    this.placed = new Map<number, Type | null>();
    this.told = new Map<number, boolean>();
    this.interned = left(this.interned);
    this.literals = left(this.literals);
    this.exact = left(this.exact);
    for (const [low, from] of this.ranges) this.ranges.set(low, left(from));
    this.ranges = new Map<number, Gc<Map<number, Type>>>([...this.ranges].filter(([, from]) => from.size > 0));
    this.lastings.push(...this.lastings.splice(0).filter(t => known.has(t)));
  }

  make(kind: TK): Type {
    check(this.all.length < 2 ** 25); // Answers are remembered by two numbers in one.
    const t = new Type(kind, this.all.length);
    this.all.push(t);
    return t;
  }

  /** Null if `key` is new. */
  private literals = new Map<string, Type>();

  private find(key: string): Type | null {
    return this.interned.get(key) ?? null;
  }

  private add(key: string, kind: TK): Type {
    const t = this.make(kind);
    this.interned.set(key, t);
    return t;
  }

  /** The type of that integer alone. */
  just(n: int): Type {
    return n >= -16 && n < FEW - 16 ? (this.few[n + 16] ??= this.range(n, n)) : this.range(n, n);
  }

  range(lo: number, hi: number): Type {
    const l = 0 - snap(-lo);
    const h = snap(hi) + 0;
    let from = l === h ? this.exact : this.ranges.get(l);
    if (from === undefined) this.ranges.set(l, (from = new Map<number, Type>()));
    let t = from.get(h);
    if (t === undefined) {
      from.set(h, (t = this.make(TK.Int)));
      t.lo = l;
      t.hi = h;
    }
    return t;
  }

  guesses: Guesses | null = null;
  private readonly ofGuesses = new Map<Guess, Type>();

  guessed(g: Guess): Type {
    if (g.isOpen) return this.any;
    if (this.guesses!.stage !== Stage.Look) return !g.isNumber ? this.int : g.isWhole ? this.range(g.lo, g.hi) : g.isMostly && !this.guesses!.isMostlyRefused ? ((this.hasMostly = true), this.mostly) : this.f64;
    let t = this.ofGuesses.get(g);
    if (t === undefined || (t.kind === TK.F64) !== g.isNumber) {
      this.ofGuesses.set(g, (t = this.make(g.isNumber ? TK.F64 : TK.Int)));
      t.guess = g;
      if (!g.isNumber) [t.lo, t.hi] = [this.int.lo, this.int.hi];
    }
    return t;
  }

  usual(t: Type): Type {
    return t.guess === null ? t : t.kind === TK.Int ? this.int : this.f64;
  }

  /** Of a list that takes the place of a tuple */
  itemFor(parts: Type[]): Type {
    return parts.length > 1 && parts.every(t => t.guess !== null && this.agree(parts[0], t)) ? parts[0] : this.union(parts);
  }

  /** Types are compared between which nothing flows. */
  isMusing = false;

  /** Whether two numbers, of which one is a guess, can be of the same type. From now on they are. */
  private agree(a: Type, b: Type): boolean {
    if (this.isMusing || this.isTrying) return a.isNumber() && b.isNumber();
    if (a.guess !== null && b.guess !== null) return this.guesses!.unite(a.guess, b.guess);
    const isSame = a.kind === b.kind && a.lo === b.lo && a.hi === b.hi && !a.isRaw && !b.isRaw && a.open === null && b.open === null;
    if (isSame) (a.guess ?? b.guess!).root().isPinned = true;
    return isSame;
  }

  private isTrying = false;

  /** Guesses are united only if nothing else differs. */
  private areAlike(a: Type, b: Type, assumed: Type[]): boolean {
    const was = this.isTrying, tries = this.unitesCarefully && a !== b && a.kind === b.kind && a.kind >= TK.Class && this.guesses?.stage === Stage.Look;
    if (!was && !tries) return this.alike(a, b, assumed);
    try {
      this.isTrying = tries;
      if (tries && !this.alike(a, b, assumed)) return false;
      assumed.length = 0;
      this.isTrying = false;
      return this.alike(a, b, assumed);
    } finally {
      this.isTrying = was;
    }
  }

  unitesCarefully = false;

  private differInGuesses(a: Type, b: Type, assumed: Type[]): boolean {
    if (this.guesses?.stage !== Stage.Look) return false;
    const all = (x: Type[], y: Type[]): boolean => x.length === y.length && x.every((t, i) => this.alike(t, y[i], assumed));
    if (a.kind === TK.Fixed) return a.name === b.name && this.alike(a.elem!, b.elem!, assumed);
    if (a.kind === TK.Fn) return a.required === b.required && a.hasRest === b.hasRest && a.own.join() === b.own.join() && all(a.params, b.params) && a.ret !== null && b.ret !== null && this.alike(a.ret, b.ret, assumed);
    const c = a.cls, d = b.cls;
    if (c === null || d === null || c.decl !== d.decl) return false;
    if (c.transparent && d.transparent) return this.alike(c.fields[0].type, d.fields[0].type, assumed);
    if (c.isIface) return all([...c.env.names.values()], [...d.env.names.values()]);
    return c.targs.length > 0 && all(c.targs, d.targs);
  }

  /** Not a bit wider. */
  exactly(lo: number, hi: number): Type {
    const near = this.range(lo, hi);
    if (near.lo === lo && near.hi === hi) return near;
    let t = this.find("x" + lo + ":" + hi);
    if (t === null) {
      t = this.add("x" + lo + ":" + hi, TK.Int);
      t.lo = lo;
      t.hi = hi;
    }
    return t;
  }

  simd(lane: int, bits: int, name: string = lane === bits ? "u128" : "u" + lane + "x" + bits / lane): Type {
    let t = this.find(name);
    if (t === null) {
      t = this.add(name, TK.Simd);
      t.lo = lane;
      t.hi = bits;
      t.name = name;
    }
    return t;
  }

  private readonly tables = new Map<string, Type>();

  /** One that is only looked into. */
  table(s: string): Type {
    if (s.length < 16) return this.strLit(s);
    const t = this.strLit(s, this.tables);
    t.isTable = true;
    return t;
  }

  strLit(s: string, known: Map<string, Type> = this.literals): Type {
    let t = known.get(s);
    if (t === undefined) {
      known.set(s, (t = this.make(TK.Str)));
      t.lit = t.isNarrow = true;
      t.str = s;
      t.cls = this.str.cls;
      for (let i = 0; i < s.length && t.isNarrow; i++) t.isNarrow = s.charCodeAt(i) <= 255;
    }
    return t;
  }

  /** An `Inline` has been made a part of another type. */
  isInlineMisplaced = false;

  /** `t` is an array, typed or not. */
  inline(t: Type, room: int): Type {
    const key = "I" + room + (t.name === "" ? ":" + t.elem!.id : t.name);
    let made = this.find(key);
    if (made === null) {
      made = this.add(key, TK.Typed);
      made.elem = t.elem;
      made.name = t.name;
      made.room = room;
    }
    return made;
  }

  private of(kind: TK, elem: Type, name: string, isOnlyRead: boolean = false): Type {
    this.isInlineMisplaced ||= elem.room > 0 && kind !== TK.Ref;
    const key = "e" + kind + ":" + elem.id + name + (isOnlyRead ? "!" : "");
    let t = this.find(key);
    if (t === null) {
      t = this.add(key, kind);
      t.elem = elem;
      t.name = name;
      t.lit = isOnlyRead;
    }
    return t;
  }

  /** `t` with all that it has inline, or in a buffer, as a secret. What cannot be one stays as it is. */
  secret(t: Type): Type {
    if (t.open !== null || t.isSingleton() || t.isPart() || t.isPinned() || this.leadsTo(t, TK.Typed)) return t;
    if (t.kind === TK.Union) return this.union(t.members.map(m => this.secret(m)));
    if (t.elem !== null) return this.of(t.kind, this.secret(t.elem), t.name, t.lit);
    if (t.kind === TK.Struct && t.cls!.isTuple) return this.tuple(t.cls!.fields.map(f => this.secret(f.type)));
    if (t.kind === TK.Struct ? t.cls!.cpu >= 0 || this.needsDrop(t) : !(t.kind === TK.Bool || t.kind === TK.Int || t.isWord64() || t.kind === TK.Simd)) return t;
    let s = this.find("S" + t.id);
    if (s === null) {
      s = this.add("S" + t.id, t.kind);
      s.become(t);
      s.open = t;
      this.hasSecrets = true;
    }
    return s;
  }

  /** The other way round. What a class declares as secret stays so. */
  plain(t: Type): Type {
    if (t.open !== null || !this.hasSecrets) return t.open ?? t;
    if (t.kind === TK.Union) return this.holdsSecret(t) ? this.union(t.members.map(m => this.plain(m))) : t;
    if (t.elem !== null) return this.holdsSecret(t) ? this.of(t.kind, this.plain(t.elem), t.name) : t;
    return t.kind === TK.Struct && t.cls!.isTuple && this.holdsSecret(t) ? this.tuple(t.cls!.fields.map(f => this.plain(f.type))) : t;
  }

  /** Not counting what is behind a reference to an instance of a class. */
  holdsSecret(t: Type): boolean {
    if (t.open !== null || !this.hasSecrets || t.isPlain) return t.open !== null;
    if (t.elem === null && t.kind !== TK.Union && t.kind !== TK.Struct && t.kind !== TK.Shell) return false;
    const seen = new Set<Type>([t]);
    let isFinal = true;
    for (const each of seen) {
      if (each.open !== null) return true;
      if (each.isPlain) continue;
      if (each.elem !== null) seen.add(each.elem);
      else if (each.kind === TK.Union) for (const m of each.members) seen.add(m);
      else if (each.kind === TK.Struct) {
        this.resolve(each.cls!);
        for (const f of each.cls!.fields) seen.add(f.type);
      }
      isFinal &&= each.kind !== TK.Shell && (each.kind !== TK.Struct || each.cls!.resolved);
    }
    if (isFinal) for (const each of seen) each.isPlain = true;
    return false;
  }

  /** In the bytes of the value itself. */
  isSecret(t: Type): boolean {
    if (t.kind === TK.Union) return t.members.some(m => this.isSecret(m));
    return t.open !== null || (t.kind === TK.Struct && this.holdsSecret(t) && t.cls!.fields.some(f => this.isSecret(f.type)));
  }

  /** A view that takes secrets and what is public alike. */
  onlyRead(t: Type): Type {
    if (t.lasts) return this.viewed(t);
    return (t.kind === TK.Typed || t.kind === TK.Slice) && t.elem!.open !== null ? this.of(t.kind, t.elem!, t.name, true) : t;
  }

  readonly lastings: Type[] = [];

  /** `t` is an array, typed or not. */
  lasting(t: Type): Type {
    const key = "L" + (t.name === "" ? String(t.elem!.id) : t.name);
    let l = this.find(key);
    if (l === null) {
      l = this.add(key, TK.Slice);
      l.elem = t.elem;
      l.name = t.name;
      l.lasts = true;
      this.lastings.push(l);
    }
    return l;
  }

  /** Whether what is a `from` can be left to the collector as a `to`, which is lasting. */
  canLeave(from: Type, to: Type): boolean {
    if (to.kind === TK.Ref) return from.kind === TK.Box && this.sameShape(from.elem!, to.elem!) && this.canPin(to.elem!);
    if (from.kind !== TK.Array) return from.kind === TK.Typed && from.room === 0 && this.borrowed(from) === this.viewed(to);
    return to.name === "" && this.sameShape(from.elem!, to.elem!) && this.canLast(to.elem!);
  }

  holdsCpu(t: Type, around: Type[] = []): boolean {
    if (around.includes(t)) return false;
    if (t.kind === TK.Struct) this.resolve(t.cls!);
    around.push(t);
    const does = t.kind === TK.Struct ? t.cls!.cpu >= 0 || t.cls!.fields.some(f => this.holdsCpu(f.type, around)) : t.room > 0 ? this.holdsCpu(t.elem!, around) : t.members.some(m => this.holdsCpu(m, around));
    around.pop();
    return does;
  }

  /** An element that can be copied may be replaced. Any other stays. */
  canLast(elem: Type): boolean {
    return this.isCopy(elem) ? !this.holdsView(elem) && !this.holdsSecret(elem) : this.canPin(elem);
  }

  /** It has one owner, so that its address can stand for its identity. */
  canPin(t: Type): boolean {
    return (t.kind === TK.Struct || t.kind === TK.Array) && !this.isCopy(t) && !this.holdsView(t) && !this.holdsSecret(t) && !this.isLinear(t);
  }

  pinned(t: Type): Type {
    let p = this.find("P" + t.id);
    if (p === null) {
      p = this.add("P" + t.id, TK.Ref);
      p.elem = t;
      p.lasts = true;
    }
    return p;
  }

  /** An `Inline` array of what can be pinned */
  isShelf(t: Type): boolean {
    return t.room > 0 && !this.isCopy(t.elem!);
  }

  /** What refers to a `t` that stays where it is. */
  lent(t: Type): Type {
    return t.room > 0 ? this.lasting(t) : this.pinned(t);
  }

  /** What an index finds in a `t`. */
  item(t: Type): Type {
    return t.lasts && !this.isCopy(t.elem!) ? this.pinned(t.elem!) : t.elem!;
  }

  /** The view that it passes for if it lasts. */
  viewed(t: Type): Type {
    return t.lasts ? this.of(t.kind, t.elem!, t.name) : t;
  }

  writable(t: Type): Type {
    if (t.isPinned()) return t;
    if (t.lasts || t.room > 0) return this.owned(this.viewed(this.borrowed(t)));
    return t.elem !== null && t.lit ? this.of(t.kind, t.elem, t.name) : t;
  }

  fieldType(of: Type, f: Field): Type {
    return of.open !== null ? this.secret(f.type) : f.type;
  }

  /** What was declared as `to` and is given a `from`, if only secrecy stands in the way. */
  upgraded(to: Type, from: Type): Type {
    if (!this.holdsSecret(from) || this.isSubtype(from, to)) return to;
    if (to.kind === TK.Union) return this.union(to.members.map(m => this.upgraded(m, from)));
    if (from.kind === TK.Union) return from.members.reduce((t, m) => this.upgraded(t, m), to);
    const given = this.owned(from);
    if (to.kind === TK.Struct && this.isSubtype(given, to)) return to;
    if (to.kind === TK.Ref || to.kind === TK.Slice) return this.plain(given) === this.plain(this.owned(to)) && !to.lit ? this.borrowed(given) : to;
    if (to.elem !== null) return this.plain(given) === this.plain(to) && !to.lit ? given : to;
    return given.kind === to.kind || (to.kind <= TK.U64 && given.kind <= TK.U64) ? this.secret(to) : to;
  }

  array(elem: Type): Type {
    return this.of(TK.Array, elem, "");
  }

  /** Where the elements of an array lie at present, and how many there are. No program can name this. */
  elementsOf(array: Type): Type {
    return this.of(TK.Slice, array.elem!, "");
  }

  fixed(elem: Type): Type {
    return this.of(TK.Fixed, elem, "");
  }

  /** 65536 elements somewhere in a `Fixed`. */
  window(elem: Type): Type {
    return this.of(TK.Fixed, elem, "Window");
  }

  /** The collector goes through it every time, so it need not be told of what is stored. */
  stack(): Type {
    return this.of(TK.Fixed, this.any, "Stack");
  }

  /** The collector clears an element that nothing else refers to. */
  weak(elem: Type): Type {
    return this.of(TK.Fixed, elem, "Weak");
  }

  box(elem: Type): Type {
    return this.of(TK.Box, elem, "");
  }

  ref(elem: Type): Type {
    return this.of(TK.Ref, elem, "");
  }

  typed(elem: Type, name: string): Type {
    return this.of(TK.Typed, elem, name);
  }

  fn(params: Type[], own: boolean[], required: i32, ret: Type, hasRest: boolean = false): Type {
    let key = (hasRest ? "r" : "f") + ret.id + ":" + required;
    for (let i = 0; i < params.length; i++) key += (own[i] ? "!" : ",") + params[i].id;
    let t = this.find(key);
    if (t === null) {
      t = this.add(key, TK.Fn);
      t.params = params.slice();
      t.own = own.slice();
      t.required = required;
      t.hasRest = hasRest;
      t.ret = ret;
    }
    return t;
  }

  /** `() => void`, for generators of `item`. */
  stepOf(item: Type): Type {
    let t = this.find("step" + item.id);
    if (t === null) {
      t = this.add("step" + item.id, TK.Fn);
      t.ret = this.undef;
    }
    return t;
  }

  union2(a: Type, b: Type): Type {
    if (a === b || b.kind === TK.Never) return a;
    if (a.kind === TK.Never) return b;
    if (a.members.length + b.members.length > 16 && a.kind === TK.Union && b.kind === TK.Union && (areAmong(a, b) || areAmong(b, a))) return a.members.length > b.members.length ? a : b;
    return this.union([a, b]);
  }

  private addMember(into: Type[], t: Type): void {
    if (t.kind === TK.Never) return;
    if (t.kind === TK.Shell && t.copyState === 0) t.shellJoined = true;
    if (t.kind === TK.Union) {
      for (const m of t.members) this.addMember(into, m);
      return;
    }
    for (let i = 0; i < into.length; i++) {
      const merged = this.merge(into[i], t);
      if (merged !== null) {
        into.splice(i, 1);
        this.addMember(into, merged);
        return;
      }
    }
    into.push(t);
  }

  /** The one type that stands for both, if they are not told apart at run time. */
  private merge(a: Type, b: Type): Type | null {
    if (a === b) return a;
    if (a.open !== null || b.open !== null) {
      const both = this.merge(a.open ?? a, b.open ?? b);
      return both === null ? null : this.secret(both);
    }
    if (a.kind === TK.Any && b.kind !== TK.Empty) return a;
    if (b.kind === TK.Any && a.kind !== TK.Empty) return b;
    if (a.isRaw || b.isRaw) return this.isSubtype(a, b) ? b : this.isSubtype(b, a) ? a : null;
    if (a.isNumber() && b.isNumber()) {
      if (a.kind !== TK.Int || b.kind !== TK.Int) return this.f64;
      if (a.lo <= b.lo && a.hi >= b.hi) return a;
      if (b.lo <= a.lo && b.hi >= a.hi) return b;
      return this.range(Math.min(a.lo, b.lo), Math.max(a.hi, b.hi));
    }
    if (a.kind !== b.kind) return null;
    if (this.guesses?.stage === Stage.Look && a.kind >= TK.Class && a.kind !== TK.Struct && this.areAlike(a, b, [])) return a;
    if (a.kind === TK.Bool) return this.bool;
    if ((a.kind === TK.Struct || a.kind === TK.Slice) && this.plain(a) === this.plain(b)) return this.onlyRead(this.secret(a));
    if (a.lasts !== b.lasts && this.viewed(a) === this.viewed(b)) return this.viewed(a);
    if (a.kind === TK.Str) return a.lit && b.lit ? null : a === this.str || b === this.str ? this.str : this.atom;
    if (a.kind === TK.Class) {
      if (a.cls!.extendsClass(b.cls!)) return b;
      if (b.cls!.extendsClass(a.cls!)) return a;
    }
    return null;
  }

  /** Of such types no two become one. */
  private staysItself(t: Type): boolean {
    if (t.kind === TK.Union) return t.members.every(m => this.staysItself(m));
    const inner = t.kind === TK.Box ? t.elem! : t;
    return t.kind <= TK.Empty || (t.kind === TK.Str && t.lit && t.open === null && !t.lasts && !t.isRaw) || (inner.kind === TK.Struct && inner.open === null && t.open === null && !inner.cls!.isTuple && !t.lasts && !t.isRaw);
  }

  union(parts: Type[]): Type {
    if (parts.length === 1 && parts[0].kind === TK.Shell) return parts[0];
    const known = parts.length > 16 ? this.find("u" + parts.filter(p => p.kind !== TK.Never).map(p => p.id + ",").join("")) : null;
    if (known !== null) return known;
    const ms: Type[] = [];
    if (parts.every(p => this.staysItself(p))) for (const m of new Set(parts.flatMap(p => (p.kind === TK.Union ? p.members.slice() : p.kind === TK.Never ? [] : [p])))) ms.push(m);
    else for (const p of parts) this.addMember(ms, p);
    if (ms.length === 0) return this.never;
    if (ms.length === 1) return ms[0];
    if (ms.includes(this.mostly)) return this.union(ms.map(m => (m === this.mostly ? this.f64 : m)));
    const isBulky = (m: Type): boolean => m.kind === TK.Struct && m.cls!.isBulky;
    if (ms.some(isBulky) && ms.filter(m => !m.isSingleton()).length > 1) return this.union(ms.map(m => (isBulky(m) ? this.box(m) : m)));
    this.isInlineMisplaced ||= ms.some(m => m.room > 0);
    ms.sort((a, b) => (a.isUnit() === b.isUnit() ? a.id - b.id : a.isUnit() ? -1 : 1));
    let key = "u";
    for (const m of ms) key += m.id + ",";
    let t = this.find(key);
    if (t === null) {
      t = this.add(key, TK.Union);
      t.members = ms.slice();
      t.rep = this.repOf(t);
    }
    return t;
  }

  private repOf(u: Type): Rep {
    if (u.has(TK.Any)) return Rep.Slot;
    let cells = 0;
    let opaque = 0;
    for (const m of u.members) {
      if (m.isNullish()) continue;
      if (m.kind === TK.Str || m.kind === TK.Class) cells++;
      else if (m.isCell() || m.kind === TK.Ref || m.kind === TK.Box) opaque++;
      else return u.members.every(o => this.fitsWord(o)) && !u.members.every(isTiny) ? Rep.Slot : Rep.Tagged;
    }
    return opaque === 0 || (opaque === 1 && cells === 0) ? Rep.Ptr : Rep.Tagged;
  }

  private fitsWord(t: Type): boolean {
    if (t.open !== null) return false;
    if (t.kind === TK.Int) return t.lo >= -2147483648 && t.hi <= 2147483647;
    return t.kind <= TK.Bool || t.kind === TK.Str || t.kind === TK.Class;
  }

  /** An alias that mentions itself has turned out to be `t`. */
  fillShell(shell: Type, t: Type): void {
    shell.become(t);
    for (const [key, value] of this.interned) if (value === t) this.interned.set(key, shell);
    if (t.cls !== null && t.cls.type === t) t.cls.type = shell;
  }

  filter(t: Type, keep: (m: Type) => boolean): Type {
    if (t.kind !== TK.Union) return keep(t) ? t : this.never;
    const ms = t.members.filter(keep);
    return ms.length === t.members.length ? t : this.union(ms);
  }

  /** What a value that is found to be a `t` remains. */
  remaining(t: Type): Type {
    if (t.kind === TK.Union) return t.members.some(m => m.cls?.isPassing === true) ? this.union(t.members.map(m => this.remaining(m))) : t;
    return t.cls?.isPassing === true ? t.cls.base!.type! : t;
  }

  nonNullish(t: Type): Type {
    return this.filter(t, m => !m.isNullish());
  }

  isCopy(t: Type): boolean {
    if (t.kind < TK.Struct || t.kind === TK.Slice || t.kind === TK.Ref || t.kind === TK.Static) return true;
    if (t.kind === TK.Array || t.kind === TK.Typed || t.kind === TK.Box) return false;
    if (t.kind === TK.Shell && t.copyState === 0) return (t.shellSeenInto = true);
    if (t.copyState === 3) t.copyState = 2;
    if (t.copyState === 0) {
      t.copyState = 3;
      let yes = true;
      if (t.kind === TK.Union) {
        for (const m of t.members) yes &&= this.isCopy(m);
      } else {
        const c = t.cls!;
        this.resolve(c);
        yes = c.resolved && !c.isResource;
        for (const f of c.fields) yes &&= (f.readonly || f.type.isSingleton()) && this.isCopy(f.type);
      }
      t.copyState = yes && t.copyState !== 2 ? 1 : 2;
    }
    return t.copyState === 1;
  }

  borrowed(t: Type): Type {
    if (this.isCopy(t)) return t;
    let b = t.borrowedForm;
    if (b === null) {
      if (t.kind === TK.Union) b = this.union(t.members.map(m => this.borrowed(m)));
      else if (t.kind === TK.Typed) b = this.of(TK.Slice, t.elem!, t.name, t.lit);
      else if (t.kind === TK.Box) b = this.isCopy(t.elem!) ? this.ref(t.elem!) : this.borrowed(t.elem!);
      else b = this.ref(t);
      t.borrowedForm = b;
    }
    return b;
  }

  owned(t: Type): Type {
    if (t.kind === TK.Ref && !t.lasts) return t.elem!;
    if (t.kind === TK.Slice && !t.lasts) return this.of(t.name === "" ? TK.Array : TK.Typed, t.elem!, t.name, t.lit);
    if (t.kind === TK.Union && t.isView()) return this.union(t.members.map(m => this.owned(m)));
    return t;
  }

  /** `t` with what `like` has in a box in that box. */
  boxedLike(t: Type, like: Type): Type {
    if (!like.has(TK.Box)) return t;
    const boxes = like.kind === TK.Union ? like.members.slice() : [like];
    const boxed = (m: Type): Type => boxes.find(b => b === m) ?? boxes.find(b => b.kind === TK.Box && b.elem === m) ?? m;
    return t.kind === TK.Union ? this.union(t.members.map(boxed)) : boxed(t);
  }

  /** The type of a variable that starts with a value of type `t`. */
  widen(t: Type): Type {
    if (t.open !== null) return this.secret(this.widen(t.open));
    if (t.kind === TK.Int) return t.enm !== null ? t.enm.type! : t.guess !== null ? t : this.int;
    if (t.kind === TK.Bool) return this.bool;
    if (t.kind === TK.Str) return t === this.atom ? t : this.str;
    if (t === this.whole || t === this.mostly) return this.f64;
    if (t.kind === TK.Union) return this.union(t.members.map(m => this.widen(m)));
    return t;
  }

  /** Whether a value of `t` holds a view. */
  holdsView(t: Type): boolean {
    return this.leadsTo(t, TK.Ref);
  }

  /** Whether a value of `t` owns memory. */
  needsDrop(t: Type): boolean {
    return !this.isCopy(t) && this.leadsTo(t, TK.Array);
  }

  /** Whether the collector has to look into a value of `t`. */
  holdsAddress(t: Type): boolean {
    return this.leadsTo(t, TK.Class);
  }

  /** The part of `t` that `postMessage` would not deliver as it is. */
  unsendable(t: Type, seen: Type[] = []): Type | null {
    if (t.open !== null || t === this.atom || t.kind === TK.Empty) return t;
    if (t.isSingleton() || t.isNumber() || t.isWord64() || t.kind === TK.Bool || t.kind === TK.Str || seen.includes(t)) return null;
    seen.push(t);
    if (t.kind === TK.Array || t.kind === TK.Typed || t.kind === TK.Box) return this.unsendable(t.elem!, seen);
    const c = t.kind === TK.Struct ? t.cls! : null;
    if (c === null ? t.kind !== TK.Union : c.sym !== null && !(c.module!.isLib && ["Map", "Set", "Entry", "Ticket", "Filling"].includes(c.sym.name))) return t;
    if (c !== null) this.resolve(c);
    for (const part of c === null ? t.members : c.fields.map(f => f.type)) {
      const found = part.kind === TK.Simd && c?.sym != null ? null : this.unsendable(part, seen);
      if (found !== null) return found;
    }
    return null;
  }

  isTicket(t: Type): boolean {
    return t.kind === TK.Struct && t.cls!.sym?.name === "Ticket" && t.cls!.module!.isLib;
  }

  holdsTicket(t: Type, seen: Type[] = []): boolean {
    if (this.isTicket(t) || seen.includes(t)) return this.isTicket(t);
    seen.push(t);
    const parts = t.elem !== null ? [t.elem] : t.kind === TK.Struct ? t.cls!.fields.map(f => f.type) : t.members.slice();
    return parts.some(part => this.holdsTicket(part, seen));
  }

  isLinear(t: Type): boolean {
    return !this.isCopy(t) && this.leadsTo(t, TK.Struct);
  }

  private isUnfinished = false;

  private leadsTo(t: Type, what: TK): boolean {
    if (t.kind !== TK.Struct && t.kind !== TK.Union && t.kind !== TK.Array && t.kind !== TK.Box) return this.reaches(t, what, []);
    const known = 1 << (2 * (what === TK.Class ? 0 : what - TK.Struct + 1));
    if ((t.leads & known) !== 0) return (t.leads & (known << 1)) !== 0;
    const around = this.isUnfinished;
    this.isUnfinished = false;
    const does = this.reaches(t, what, []);
    if (!this.isUnfinished) t.leads |= does ? known * 3 : known;
    this.isUnfinished ||= around;
    return does;
  }

  private reaches(t: Type, what: TK, seen: Type[]): boolean {
    this.isUnfinished ||= t.kind === TK.Shell;
    if (t.isSingleton()) return false;
    switch (t.kind) {
      case TK.Ref:
      case TK.Slice:
        return (what === TK.Ref && !t.lasts) || what === TK.Class;
      case TK.Typed:
        return t.room > 0 ? what === TK.Typed || this.reaches(t.elem!, what, seen) : what === TK.Array || what === TK.Class;
      case TK.Array:
      case TK.Box:
        if (what === TK.Array || what === TK.Class) return true;
        if (seen.includes(t)) return false;
        seen.push(t);
        return this.reaches(t.elem!, what, seen);
      case TK.Union:
        for (const m of t.members) if (this.reaches(m, what, seen)) return true;
        return false;
      case TK.Struct:
        if (what === TK.Struct && t.cls!.isResource) return true;
        if (seen.includes(t)) return false;
        seen.push(t);
        this.resolve(t.cls!);
        this.isUnfinished ||= !t.cls!.resolved;
        for (const f of t.cls!.fields) if (this.reaches(f.type, what, seen)) return true;
        return false;
      default:
        return what === TK.Class && (t.isCell() || t.kind === TK.Any);
    }
  }

  /** Laid out alike, so that the address of one serves as the address of the other. */
  /** What types of the same shape agree in. */
  outline(t: Type, depth: int = 3): i32 {
    if (depth === 0) return t.kind;
    if (t.kind === TK.Int) return ((t.lo % 65521) + (t.hi % 8191) * 7) | 0;
    if (t.kind === TK.Array || t.kind === TK.Ref || t.kind === TK.Box || (t.kind === TK.Slice && t.isPart())) return (Math.imul(this.outline(t.elem!, depth - 1), 31) + t.kind) | 0;
    if (t.kind === TK.Union) return t.members.reduce<i32>((n, m) => (Math.imul(n, 37) + this.outline(m, depth - 1)) | 0, 1);
    if (t.kind !== TK.Struct || t.cls!.sym !== null) return t.id | 0;
    this.resolve(t.cls!);
    return t.cls!.fields.reduce<i32>((n, f) => (Math.imul(n, 41) + this.outline(f.type, depth - 1) + f.name.length) | 0, 2);
  }

  sameShape(a: Type, b: Type): boolean {
    if (a === b || a.kind !== b.kind || a.kind < TK.Struct) return this.areAlike(a, b, []);
    if (a.kind === TK.Struct && !this.haveFieldsAlike(a, b)) return false;
    const key = a.id * 2 ** 26 + b.id, known = this.compared.get(key);
    if (known !== undefined) return known;
    const around = this.isUnfinished, assumed: Type[] = [];
    this.isUnfinished = false;
    const are = this.areAlike(a, b, assumed);
    if (!this.isUnfinished && assumed.length > 2 && !this.isMusing) this.compared.set(key, are);
    this.isUnfinished ||= around;
    return are;
  }

  /** The same for all that have the same shape. Null while that cannot be told. */
  outlineOf(t: Type): string | null {
    if (t.kind === TK.Shell) return null;
    if (t.kind === TK.Int) return t.lo + ".." + t.hi;
    if (t.kind === TK.Union) return "|" + t.members.length;
    if (t.kind === TK.Array || t.kind === TK.Ref || t.kind === TK.Box || t.kind === TK.Slice) {
      const inner = this.outlineOf(t.elem!);
      return inner === null ? null : "[" + inner;
    }
    if (t.kind !== TK.Struct || t.cls!.sym !== null) return "#" + t.id;
    if (!t.cls!.resolved) this.resolve(t.cls!);
    return t.cls!.resolved ? "{" + t.cls!.fields.map(f => f.name).join() : null;
  }

  private compared = new Map<number, boolean>();

  private alike(a: Type, b: Type, assumed: Type[]): boolean {
    if (a === b) return true;
    this.isUnfinished ||= a.kind === TK.Shell || b.kind === TK.Shell;
    if (a.guess !== null || b.guess !== null) return this.agree(a, b);
    if (a.kind !== b.kind || a.lasts !== b.lasts || (a.open === null) !== (b.open === null)) return false;
    if (a.kind === TK.Int) return a.lo === b.lo && a.hi === b.hi;
    if (this.differInGuesses(a, b, assumed)) return true;
    if (a.kind === TK.Array || a.kind === TK.Ref || a.kind === TK.Box) return this.alike(a.elem!, b.elem!, assumed);
    if (a.kind === TK.Slice) return a.isPart() && b.isPart() && this.alike(a.elem!, b.elem!, assumed);
    const x = this.inOrder(a.members), y = this.inOrder(b.members);
    if (a.kind === TK.Union ? !this.mayBeAlike(x, y) : !this.haveFieldsAlike(a, b)) return false;
    for (let i = 0; i < assumed.length; i += 2) if (assumed[i] === a && assumed[i + 1] === b) return true;
    assumed.push(a);
    assumed.push(b);
    if (a.kind === TK.Union) return x.every((m, i) => this.alike(m, y[i], assumed));
    return a.cls!.fields.every((f, i) => this.alike(f.type, b.cls!.fields[i].type, assumed));
  }

  private inOrder(members: Type[]): View<Type[]> {
    if (this.guesses?.stage !== Stage.Look) return members;
    this.ordered.push([...members.filter(m => m.isNumber()), ...members.filter(m => !m.isNumber())]);
    return this.ordered[this.ordered.length - 1];
  }

  private readonly ordered: Gc<Type[]>[] = [];

  private mayBeAlike(a: Type[], b: Type[]): boolean {
    return a.length === b.length && a.every((t, i) => t === b[i] || this.isOfKindAlike(t, b[i]));
  }

  private isOfKindAlike(a: Type, b: Type): boolean {
    this.isUnfinished ||= a.kind === TK.Shell || b.kind === TK.Shell;
    if (a.guess !== null || b.guess !== null) return a.isNumber() && b.isNumber();
    if (this.guesses?.stage === Stage.Look && a.kind === b.kind && a.kind >= TK.Class && a.cls?.sym === b.cls?.sym) return true;
    return a.kind === b.kind && (a.kind === TK.Int ? a.lo === b.lo && a.hi === b.hi : (a.kind >= TK.Struct && (a.kind !== TK.Struct || (a.cls!.sym === null && b.cls!.sym === null))));
  }

  private haveFieldsAlike(a: Type, b: Type): boolean {
    if (a.kind !== TK.Struct || !this.isOfKindAlike(a, b)) return false;
    const x = a.cls!;
    const y = b.cls!;
    if (!x.resolved) this.resolve(x);
    if (!y.resolved) this.resolve(y);
    this.isUnfinished ||= !x.resolved || !y.resolved || a.copyState === 3 || b.copyState === 3;
    if (x.fields.length !== y.fields.length || x.isTuple !== y.isTuple) return false;
    for (let i = 0; i < x.fields.length; i++) {
      const f = x.fields[i];
      const g = y.fields[i];
      if (f.name !== g.name || f.readonly !== g.readonly || f.optional !== g.optional || (f.type !== g.type && !this.isOfKindAlike(f.type, g.type))) return false;
    }
    return this.isCopy(a) === this.isCopy(b);
  }

  fitsAny(t: Type): boolean {
    if (t.kind === TK.Union) return t.members.every(m => this.fitsAny(m));
    return t.kind !== TK.Empty && !t.isWord64() && t.kind !== TK.Simd && !t.isRaw && t.open === null && t.kind <= TK.Class && t.cls?.needsFace !== true;
  }

  /** Whether every value of `a` is a value of `b`, whatever the representation. */
  isSubtype(a: Type, b: Type): boolean {
    if (a === b || a.kind === TK.Never) return true;
    if (a.kind === TK.Union) return a.members.every(m => this.isSubtype(m, b));
    if (b.kind === TK.Union) return this.memberFor(a, b) !== null;
    if (b.kind === TK.Any) return this.fitsAny(a);
    if (a.open !== null || b.open !== null) return b.open !== null && this.isSubtype(a.open ?? a, b.open);
    if (a.lasts) return b.lasts ? this.sameShape(a, b) : (a.kind === TK.Ref || this.isCopy(a.elem!)) && this.isSubtype(this.viewed(a), b);
    if (a.kind === TK.Slice && b.lit) return this.plain(a) === this.plain(b);
    switch (a.kind) {
      case TK.Int:
        return b.kind === TK.F64 || (b.kind === TK.Int && a.lo >= b.lo && a.hi <= b.hi);
      case TK.F32:
      case TK.F64:
        return !a.isRaw && (b === this.f64 || (b === this.mostly && b.kind === TK.F64) || b === this.raw64 || (b === this.raw32 && a === this.f32) || (b.kind === TK.F64 && b.guess !== null));
      case TK.Bool:
        return b === this.bool;
      case TK.Str:
        return b === this.str || (b === this.atom && a.lit);
      case TK.Class:
        if (b.kind === TK.Str) return b === this.str && a.cls!.extendsClass(b.cls!);
        if (b.kind !== TK.Class || a.cls!.extendsClass(b.cls!)) return b.kind === TK.Class;
        for (let c = this.guesses === null ? null : a.cls; c !== null; c = c.base) if (c.type !== null && this.differInGuesses(c.type, b, [])) return true;
        return false;
      case TK.Fn:
      case TK.Iface:
        return a.kind === b.kind && this.differInGuesses(a, b, []);
      case TK.Fixed:
        return (a.name === "Stack" && b === this.fixed(this.any)) || (b.kind === TK.Fixed && this.differInGuesses(a, b, []));
      case TK.Struct:
      case TK.Array:
      case TK.Ref:
      case TK.Box:
        return this.sameShape(a, b);
      default:
        return false;
    }
  }

  /** The member of the union `u` that takes a value of the non-union `t`. */
  memberFor(t: Type, u: Type): Type | null {
    for (const m of u.members) if (m === t) return m;
    if (t.kind !== TK.Struct || u.members.length < 4 || u.has(TK.Any)) return u.members.find(m => this.isSubtype(t, m)) ?? null;
    const key = t.id * 2 ** 26 + u.id, known = this.placed.get(key);
    if (known !== undefined) return known;
    const around = this.isUnfinished;
    this.isUnfinished = false;
    const found = u.members.find(m => ((this.isUnfinished ||= m.kind === TK.Shell), this.isSubtype(t, m))) ?? null;
    if (!this.isUnfinished) this.placed.set(key, found);
    this.isUnfinished ||= around;
    return found;
  }

  private placed = new Map<number, Type | null>();
  private told = new Map<number, boolean>();

  /** Only about unions of many structs, which have nothing to do with classes. */
  remembered(a: Type, b: Type, question: int, answer: () => boolean): boolean {
    const isSimple = (t: Type): boolean => t.kind === TK.Struct || t.isUnit();
    if (a.members.length < 4 || !a.members.every(isSimple) || !(isSimple(b) || (b.kind === TK.Union && b.members.every(isSimple)))) return answer();
    const key = (a.id * 4 + question) * 2 ** 25 + b.id, known = this.told.get(key);
    if (known !== undefined) return known;
    const around = this.isUnfinished;
    this.isUnfinished = false;
    const found = answer();
    if (!this.isUnfinished) this.told.set(key, found);
    this.isUnfinished ||= around;
    return found;
  }
}
