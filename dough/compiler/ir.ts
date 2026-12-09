"use dough";
import { getenv } from "dough";
import { Node } from "./ast.ts";
import type { Way } from "./recall.ts";
import { Remains } from "./left.ts";
import { ClassInfo, EnumInfo, Field, Slot, TK, Type, TypeEnv, Types, originFrom } from "./types.ts";

export const enum SK {
  Func,
  Class,
  Alias,
  Iface,
  Enum,
  Global,
  Import,
  Module,
  /** An export of a module of JavaScript, of which nothing is known. */
  Open,
}

export class Sym {
  /** For `Import`: resolved on first use. */
  target: Sym | null = null;
  from: Module | null = null;
  imported = "";
  global: Var | null = null;
  /** The type of a variable as the type checker sees it */
  meant: Type | null = null;
  constant: Var | null = null;
  enm: EnumInfo | null = null;
  isConst = false;
  /** Imported with `type: "file"`: to JavaScript it is a path. */
  isPath = false;
  /** A variable that the compiler has made for the text that it writes. */
  isMade = false;
  /** JavaScript does not throw if it is used before it has a value. */
  isEverThere = false;
  wasVar = false;
  isOverloaded = false;
  /** The declaration with the pattern that has the name */
  pattern: Node | null = null;
  resolving = false;
  needsItself = false;
  /** A type and a value may share a name. */
  typeTwin: Sym | null = null;
  env: TypeEnv | null = null;
  staticType: Type | null = null;
  private instancesSoFar: Gc<Map<string, Type>> | null = null;

  get instances(): Gc<Map<string, Type>> {
    return (this.instancesSoFar ??= new Map<string, Type>());
  }

  forgetInstancesBut(types: Set<Type>): void {
    const left = [...this.instances].filter(([, t]) => types.has(t));
    this.instancesSoFar = left.length === 0 ? null : new Map<string, Type>(left);
  }

  constructor(
    readonly id: i32,
    readonly kind: SK,
    readonly name: string,
    readonly node: Node,
    readonly module: Module,
  ) {}
}

export class Found {
  constructor(
    readonly type: Type,
    readonly env: TypeEnv,
    readonly self: ClassInfo | null,
  ) {}
}

export function placeOfHint(kind: string, start: int, end: int): number {
  return kind === "x" ? start * 2 ** 26 + end : -1 - "drRec".indexOf(kind) - 8 * (kind === "e" || kind === "R" ? end : start);
}

export class Module {
  scope = new Map<string, Sym>();
  exports = new Map<string, Sym>();
  readonly stars: Module[] = [];
  deps: Module[] = [];
  /** What JavaScript loads for it, by what follows `from`. */
  requests = new Map<string, Module>();
  /** By position: what `import()` or `require()` asks for */
  readonly wanted = new Map<string, Module>();
  readonly heads = new Set<Node>();
  /** Where the parts that are strict begin and end, if not all is */
  strict: i32[] | null = null;

  isLaxAt(pos: i32): boolean {
    const all = this.strict;
    if (all === null) return false;
    for (let i = 0; i < all.length && all[i] <= pos; i += 2) if (pos < all[i + 1]) return false;
    return true;
  }

  /** Its statements run when it is asked for. */
  isLate = false;
  /** It has no types, in a program that has some beside open classes. */
  isLoose = false;
  isWrapped = false;
  /** May call the primitives. */
  trusted = false;
  isLib = false;
  isPolicy = false;
  /** Of an isolate: it may begin with a copy of what the modules have made */
  hasPattern = false;
  /** Part of this project */
  isOwn = false;
  /** It names no type of integers, so that all of its numbers are JavaScript's. */
  hasOnlyNumbers = false;
  /** Nor does it say who owns what, so that a value which cannot have one owner is left to the collector. */
  isOrdinary = false;
  /** What follows in `src` are hints. `anchors` has where each is, and what it is about. */
  written: int = -1;
  anchors: int[] = [];
  readonly expected = new Map<Node, Node>();
  /** The types of calls of what may be a generic function in an object literal */
  readonly direct = new Map<Node, Node>();
  /** What is `unknown` or `any` for TypeScript, or may be: then with the name of its type */
  readonly open = new Map<Node, string>();
  /** The types of what `var` declares, by the places of the names */
  readonly vars = new Map<i32, Node>();
  /** It has only numbers, and is no part of this project: it gets lib/usual. */
  isUsual = false;
  /** Where each statement at the top begins and ends */
  readonly tops: int[] = [];
  /** So does what is there. */
  seesMore = false;
  remains: Remains | null = null;
  /** What has been found where there may be a hint. See `placeOfHint` */
  seen: Gc<Map<number, Gc<Found[]>>> | null = null;
  /** What `typeof` names in a type */
  readonly asked: Gc<Set<string>> = new Set<string>();
  /** Its functions are written once, for where there are threads. */
  isForThreads = false;
  /** JavaScript runs it. Only its types are of use. */
  isForeign = false;
  /** Of text that the compiler has written: what for. */
  origin: Module | null = null;
  originPos: i32 = 0;
  init: Fn | null = null;
  /** Each sets a constant that is made on demand. */
  pieces: Fn[] = [];
  /** What a thread calls that has been started with this module. */
  enter: Fn | null = null;
  lines: i32[] = [];
  /** Its functions can be lowered again. */
  hasBodies = true;
  /** By position: why a narrowing does not hold there. */
  stale = new Map<i32, string>();
  constructor(
    readonly path: string,
    public src: string,
    readonly ast: Node,
  ) {}

  saw(kind: string, start: int, end: int, t: Type, env: TypeEnv, self: ClassInfo | null): void {
    const all = this.seen!.get(placeOfHint(kind, start, end));
    if (all === undefined) this.seen!.set(placeOfHint(kind, start, end), [new Found(t, env, self)]);
    else if (!all.some(each => each.type === t)) all.push(new Found(t, env, self));
  }

  /** All but where its lines begin, if that is going to be asked. */
  forgetText(isQuoted: boolean): void {
    if (isQuoted) lineOf(this, 0);
    this.lines = isQuoted ? this.lines.slice() : [0];
    this.src = "";
    this.ast.forget();
  }

  /** The names too */
  forget(isQuoted: boolean): void {
    this.forgetText(isQuoted);
    this.deps = [];
    this.requests = new Map<string, Module>();
    this.scope = new Map<string, Sym>();
    this.exports = new Map<string, Sym>();
    this.stale = new Map<i32, string>();
    this.seen = null;
  }
}

export const enum VK {
  Temp,
  Local,
  Param,
  Global,
  Const,
}

/** There are millions of variables, and few of them need these. */
class OfFewVars {
  /** A string, or the digits of a 64-bit constant. */
  str = "";
  /** A global that may be read before its module has set it. */
  checkedInit = false;
  /** Where a global is declared. */
  home: Module | null = null;
  /** A global of which a thread that runs tasks may change its copy. */
  isCache = false;
  isPerThread = false;
  isSeenByTasks = false;
  /** By other threads than the first */
  isSeenByOthers = false;
  /** A global of which threads have no copies. */
  isRaced = false;
  isScratch = false;
  /** One that threads would change, and that does not say so. */
  isChanged = false;
  isSeenAhead = false;
  /** Of a typed array whose elements lie among the globals: how many have room. */
  room = 0;
  /** Of one whose elements lie on the stack: how many, or 0 if it has taken them over from another variable. */
  nearby: i32 = -1;
  /** How many assignments to it have been lowered. */
  writes: i32 = 0;
  original: Var | null = null;
  /** It stands for a value that never changes. How to get that from `a`, once it is needed. */
  recipe: Ins | null = null;
  /** A static closure cell. */
  cell: ClassInfo | null = null;
}
const USUAL_VAR = new OfFewVars();

export class Var {
  name = "";
  num: number = 0;
  index: i32 = -1;
  /** Free for the pass that runs. */
  slot: i32 = -1;
  defs: i32 = 0;
  uses: i32 = 0;
  /** For who runs its function on what is partly known: where `Env` has it, and what `Outline` and `Template` have found. */
  seat: i32 = -1;
  /** The stretch of instructions that mentions it, or -2 if there are several. */
  stretch: i32 = -1;
  /** The last instruction that sets it. */
  def: Ins | null = null;
  role: u8 = 0;
  pos: i32 = 0;
  private flags: u16 = 0;
  private seldom: OfFewVars = USUAL_VAR;
  constructor(
    public id: i32,
    readonly kind: VK,
    public type: Type,
  ) {}

  /** No other variable or constant is spelled so, and where it ends can be told. */
  spelled(): string {
    if (this.kind !== VK.Const) return (this.kind === VK.Global ? "g" : "v") + this.id + " ";
    const text = this.type.kind === TK.Str && this.type.lit ? "" : this.str;
    return "c" + this.type.id + ":" + (Object.is(this.num, -0) ? "-0" : this.num) + ":" + (this.cell?.id ?? "") + ":" + text.length + ":" + text + " ";
  }

  private apart(): OfFewVars {
    return this.seldom === USUAL_VAR ? (this.seldom = new OfFewVars()) : this.seldom;
  }

  get str(): string { return this.seldom.str; }
  set str(v: string) { if (v !== this.seldom.str) this.apart().str = v; }
  /** A parameter that takes over its argument, or a global that is assigned once. */
  get own(): boolean { return (this.flags & 1) !== 0; }
  set own(is: boolean) { this.flags = is ? this.flags | 1 : this.flags & ~1; }
  /** Disposed of at the end of its scope. */
  get using(): boolean { return (this.flags & 2) !== 0; }
  set using(is: boolean) { this.flags = is ? this.flags | 2 : this.flags & ~2; }
  /** Holds the address of a variable, which an assignment to the variable does not change. */
  get isAddress(): boolean { return (this.flags & 4) !== 0; }
  set isAddress(is: boolean) { this.flags = is ? this.flags | 4 : this.flags & ~4; }
  get addressed(): boolean { return (this.flags & 8) !== 0; }
  set addressed(is: boolean) { this.flags = is ? this.flags | 8 : this.flags & ~8; }
  get zeroed(): boolean { return (this.flags & 16) !== 0; }
  set zeroed(is: boolean) { this.flags = is ? this.flags | 16 : this.flags & ~16; }
  get named(): boolean { return (this.flags & 32) !== 0; }
  set named(is: boolean) { this.flags = is ? this.flags | 32 : this.flags & ~32; }
  /** An integer that is on its way into an address. It is computed as wide as that. */
  get isWide(): boolean { return (this.flags & 64) !== 0; }
  set isWide(is: boolean) { this.flags = is ? this.flags | 64 : this.flags & ~64; }
  /** Stands for a value that the program does not compute. */
  get isGhost(): boolean { return (this.flags & 128) !== 0; }
  set isGhost(is: boolean) { this.flags = is ? this.flags | 128 : this.flags & ~128; }
  get checkedInit(): boolean { return this.seldom.checkedInit; }
  set checkedInit(v: boolean) { if (v !== this.seldom.checkedInit) this.apart().checkedInit = v; }
  get home(): Module | null { return this.seldom.home; }
  set home(v: Module | null) { if (v !== this.seldom.home) this.apart().home = v; }
  get isCache(): boolean { return this.seldom.isCache; }
  set isCache(v: boolean) { if (v !== this.seldom.isCache) this.apart().isCache = v; }
  get isPerThread(): boolean { return this.seldom.isPerThread; }
  set isPerThread(v: boolean) { if (v !== this.seldom.isPerThread) this.apart().isPerThread = v; }
  get isSeenByOthers(): boolean { return this.seldom.isSeenByOthers; }
  set isSeenByOthers(v: boolean) { if (v !== this.seldom.isSeenByOthers) this.apart().isSeenByOthers = v; }
  get isSeenByTasks(): boolean { return this.seldom.isSeenByTasks; }
  set isSeenByTasks(v: boolean) { if (v !== this.seldom.isSeenByTasks) this.apart().isSeenByTasks = v; }
  /** A typed array of which each thread has its own */
  get isScratch(): boolean { return this.seldom.isScratch; }
  set isScratch(v: boolean) { if (v !== this.seldom.isScratch) this.apart().isScratch = v; }
  get isRaced(): boolean { return this.seldom.isRaced; }
  set isRaced(v: boolean) { if (v !== this.seldom.isRaced) this.apart().isRaced = v; }
  get isChanged(): boolean { return this.seldom.isChanged; }
  set isChanged(v: boolean) { if (v !== this.seldom.isChanged) this.apart().isChanged = v; }
  get isSeenAhead(): boolean { return this.seldom.isSeenAhead; }
  set isSeenAhead(v: boolean) { if (v !== this.seldom.isSeenAhead) this.apart().isSeenAhead = v; }
  get room(): int { return this.seldom.room; }
  set room(v: int) { if (v !== this.seldom.room) this.apart().room = v; }
  get nearby(): i32 { return this.seldom.nearby; }
  set nearby(v: i32) { if (v !== this.seldom.nearby) this.apart().nearby = v; }
  get writes(): i32 { return this.seldom.writes; }
  set writes(v: i32) { if (v !== this.seldom.writes) this.apart().writes = v; }
  get original(): Var | null { return this.seldom.original; }
  set original(v: Var | null) { if (v !== this.seldom.original) this.apart().original = v; }
  get isUsed(): boolean { return (this.flags & 256) !== 0; }
  set isUsed(is: boolean) { this.flags = is ? this.flags | 256 : this.flags & ~256; }
  /** Something uses its address. */
  get isPinned(): boolean { return (this.flags & 512) !== 0; }
  set isPinned(is: boolean) { this.flags = is ? this.flags | 512 : this.flags & ~512; }
  /** It keeps its value from one instruction of the interpreted program to the next. */
  get lasts(): boolean { return (this.flags & 1024) !== 0; }
  set lasts(is: boolean) { this.flags = is ? this.flags | 1024 : this.flags & ~1024; }
  /** It needs storage in a copy. */
  get isSolid(): boolean { return (this.flags & 2048) !== 0; }
  set isSolid(is: boolean) { this.flags = is ? this.flags | 2048 : this.flags & ~2048; }
  /** There is more to do than to look it up, or to note what it stands for. */
  get isPeculiar(): boolean { return (this.flags & 4096) !== 0; }
  set isPeculiar(is: boolean) { this.flags = is ? this.flags | 4096 : this.flags & ~4096; }
  /** In a copy: it has one value after another. */
  get isSetAgain(): boolean { return (this.flags & 8192) !== 0; }
  set isSetAgain(is: boolean) { this.flags = is ? this.flags | 8192 : this.flags & ~8192; }
  get recipe(): Ins | null { return this.seldom.recipe; }
  set recipe(v: Ins | null) { if (v !== this.seldom.recipe) this.apart().recipe = v; }
  get cell(): ClassInfo | null { return this.seldom.cell; }
  set cell(v: ClassInfo | null) { if (v !== this.seldom.cell) this.apart().cell = v; }
}

export const enum PK {
  Field,
  Index,
  /** Into a `Box`. */
  Unbox,
}

export class Proj {
  checked = true;
  /** Only a look checks it for sure. */
  isTried = false;
  isStray = false;
  /** Likewise, but it is taken to hold when integers are looked for. */
  isHoped = false;
  constructor(
    readonly kind: PK,
    readonly field: Field | null,
    readonly index: Var | null,
    /** Of what the step starts from, and of what it arrives at. */
    readonly from: Type,
    readonly type: Type,
  ) {}
}

/** `base`, or what `base` points to, and steps from there. */
export class Place {
  /** What the certifier has found out about it. */
  ways: Way | null = null;
  /** See `Shared`. */
  apart: i32 = 0;
  constructor(
    readonly base: Var,
    readonly deref: boolean,
    readonly projs: Proj[],
    readonly type: Type,
  ) {}

  extend(p: Proj): Place {
    const projs = this.projs.slice();
    projs.push(p);
    return new Place(this.base, this.deref, projs, p.type);
  }

  /** The first `steps` steps stay in a variable, which no collector can give to another owner. */
  isInVariable(steps: int): boolean {
    for (let i = 0; i < steps; i++) if (this.projs[i].kind !== PK.Field) return false;
    return !this.deref;
  }

  private isPinnedAt(step: int, types: Types): boolean {
    return this.projs[step].field?.isPinned === true || types.isShelf(this.projs[step].from);
  }

  /** The first `steps` steps lead to what lies in the heap, and is there until the collector frees it. */
  staysPut(types: Types, steps: int = this.projs.length): boolean {
    let i = steps - 1;
    while (i >= 0 && this.isPinnedAt(i, types)) i--;
    if (i >= 0) return this.projs[i].kind === PK.Index && this.projs[i].from.lasts;
    return this.deref && (this.base.type.isPinned() || (this.base.type.kind === TK.Class && steps > 0));
  }

  /** After how many steps it has got to the innermost part that can be pinned, going on from step `first`. -1 if that is what step `first - 1` starts from. */
  innermostPin(first: int, types: Types): int {
    const from = first === 0 && !this.deref ? 1 : first;
    if (from > 0 && (this.projs[from - 1].from.kind !== TK.Slice || types.isCopy(this.projs[from - 1].type))) return -1;
    let end = from;
    while (end < this.projs.length && this.isPinnedAt(end, types)) end++;
    return end > 0 ? end : -1;
  }

  /** Likewise, to the last place in the same cell. */
  endOfCell(first: int, types: Types): int {
    let end = Math.max(this.innermostPin(first, types), first === 0 && this.deref ? 0 : -1);
    while (end >= 0 && this.projs.at(end)?.kind === PK.Field) end++;
    return end;
  }

  mayBePut(types: Types): boolean {
    const isInVariable = !this.deref && this.projs.every(s => s.kind === PK.Field || s.from.room > 0);
    return this.staysPut(types) || (!isInVariable && this.projs.length > 0 && this.isPinnedAt(this.projs.length - 1, types));
  }

  isWeak(): boolean {
    return this.projs.length > 0 && this.projs[this.projs.length - 1].from.name === "Weak";
  }

  isVar(): boolean {
    return !this.deref && this.projs.length === 0;
  }
}

export const enum Op {
  Nop,
  Mov,
  /** Changes the representation. `checked`: traps unless the value fits. */
  Conv,
  Load,
  Store,
  Borrow,
  /** The address of a variable, for a closure that assigns it. */
  Addr,
  MoveOut,
  /** Drops what `place` holds, unless `init`. */
  MoveIn,
  Drop,
  Zero,
  Len,
  Bin,
  Un,
  /** Whether `a` is a value of `ty`. */
  Is,
  New,
  Call,
  CallSlot,
  CallValue,
  Prim,
  FactDef,
  FactUse,
  /** Takes the exception that is pending. */
  Catch,
  Suspend,
  Assume,
  Require,
  /** Needs the field or global whose key is `token` to be set, or sets it if `init`, where that takes no code. `a`: the object. `place`: the flag of a global. */
  Touch,
  // terminators
  Jmp,
  Br,
  Switch,
  Ret,
  Throw,
  Trap,
}

export const enum B {
  Add,
  Sub,
  Mul,
  Div,
  Mod,
  Pow,
  And,
  Or,
  Xor,
  Shl,
  Shr,
  UShr,
  IDiv,
  FloorDiv,
  IMul,
  Min,
  Max,
  Lt,
  Le,
  Gt,
  Ge,
  Eq,
  Ne,
  /** `0 <= a < b`, where `b` is not negative. */
  Inside,
  // unary
  Neg,
  Not,
  BitNot,
  Abs,
  ToInt32,
}

export const NO_CHECK = 1 << 30;
/** Of a place. There is a bit for each. */
export const MOST_STEPS = 15;

/** What the declaration of a primitive says. */
export class Signature {
  private readonly name: string;
  private readonly ty: Type | null;
  private readonly cases: number[];
  private readonly immediates: i32;
  constructor(
    ins: Ins,
    readonly takes: Type[],
    readonly gives: Type,
  ) {
    this.name = ins.name;
    this.ty = ins.ty;
    this.cases = ins.cases.slice();
    this.immediates = ins.immediates;
  }

  types(): (Type | null)[] {
    return [this.ty, this.gives, ...this.takes];
  }

  spelled(): string {
    return [this.name, this.cases.join(), this.immediates].join(" ") + this.types().map(t => " " + (t?.id ?? -1)).join("");
  }

  isOf(ins: Ins): boolean {
    if (ins.name !== this.name || ins.ty !== this.ty || ins.immediates !== this.immediates || ins.args.length !== this.takes.length) return false;
    if (ins.impossible && this.gives.kind !== TK.Never) return false;
    return ins.cases.length === this.cases.length && ins.cases.every((c, i) => c === this.cases[i]);
  }
}

/** Likewise */
class OfFewIns {
  mayTrapInstead = false;
  /** The global that has room for what this makes. */
  home: Var | null = null;
  slot: Slot | null = null;
  /** See `Stages`. The one that an object gets to, and the last one of a new object. */
  stage: i32 = 0;
  final: i32 = 0;
  token: i32 = -1;
  /** For a `FactDef` without a place: the token that it continues, -1 for a proof that lasts, -2 for none. */
  source: i32 = -1;
  /** What the prover says: the bits that `proven` could have, or `NO_CHECK`; the variable that has what this loads; the only way that this goes; a name for a length. */
  claimed: i32 = 0;
  held: Var | null = null;
  goes: Block | null = null;
  ghost: Var | null = null;
  targets: Block[] = [];
  /** What has to belong to the thread, in a task. Bit `i`: argument `i`, or what step `i - 1` of the place starts from. */
  guarded: i32 = 0;
  /** Those of `guarded` that threads which work ahead may be looking at. */
  watched: i32 = 0;
  /** Of a `Br`: what is known to hold no resource at `to`, and at `other`. */
  vacantAtTo: Place | null = null;
  vacantAtOther: Place | null = null;
  /** Of a `Br`: how often it has been seen to go to `to`, from 0 to 1, or -1. */
  chance: number = -1;
}
const USUAL_INS = new OfFewIns();

/** Copies of an instruction share it. */
class Named {
  name = "";
  cases: number[] = [];
  signature: Signature | null = null;
  /** Bit `i`: argument `i` is part of the instruction. */
  immediates: i32 = 0;
  /** Bit `i`: neither time nor addresses depend on argument `i`, or on what it holds. */
  blind: i32 = 0;

  clone(): Named {
    const c = new Named();
    c.name = this.name;
    c.cases = this.cases.slice();
    c.signature = this.signature;
    c.immediates = this.immediates;
    c.blind = this.blind;
    return c;
  }
}
const NAMELESS = new Named();
const NAMED_ALONE = 1 << 30;

export class Origin {
  constructor(
    /** For an instruction that was copied from another function: where it is written, and the call that it replaces. */
    readonly module: Module | null,
    readonly site: Ins | null,
    /** Where the program calls the library function that it is from. */
    readonly askedIn: Module | null,
    readonly askedAt: i32,
  ) {}
}
const HERE = new Origin(null, null, null, 0);

export class Ins {
  dst: Var | null = null;
  a: Var | null = null;
  b: Var | null = null;
  place: Place | null = null;
  args: Var[] = [];
  sub: B = B.Add;
  fn: Fn | null = null;
  ty: Type | null = null;
  private named: Named = NAMELESS;
  /** Where an exception goes. Null: to the caller. */
  handler: Block | null = null;
  to: Block | null = null;
  other: Block | null = null;
  private within: u16 = 0;
  origin: Origin = HERE;
  private flags: i32 = 32;
  private seldom: OfFewIns = USUAL_INS;
  constructor(
    public op: Op,
    readonly pos: i32,
  ) {}

  private apart(): OfFewIns {
    return this.seldom === USUAL_INS ? (this.seldom = new OfFewIns()) : this.seldom;
  }

  private rename(): Named {
    if ((this.flags & NAMED_ALONE) === 0) this.named = this.named.clone();
    this.flags |= NAMED_ALONE;
    return this.named;
  }

  /** Bit `i`: the index in step `i` of the place is within bounds. */
  get proven(): i32 { return this.within; }
  set proven(bits: i32) { this.within = bits & 0xffff; }
  get name(): string { return this.named.name; }
  set name(v: string) { if (v !== this.named.name) this.rename().name = v; }
  get signature(): Signature | null { return this.named.signature; }
  set signature(v: Signature | null) { if (v !== this.named.signature) this.rename().signature = v; }
  get cases(): View<number[]> { return this.named.cases; }
  set cases(v: Own<number[]>) { if (v.length > 0 || this.named.cases.length > 0) this.rename().cases = v; }
  addCase(n: number): void { this.rename().cases.push(n); }
  get targets(): View<Block[]> { return this.seldom.targets; }
  set targets(v: Own<Block[]>) { if (v.length > 0 || this.seldom.targets.length > 0) this.apart().targets = v; }
  addTarget(b: Block): void { this.apart().targets.push(b); }
  setTarget(i: int, b: Block): void { this.apart().targets[i] = b; }
  dropTarget(): Block { return this.apart().targets.pop()!; }
  get module(): Module | null { return this.origin.module; }
  set module(m: Module | null) { if (m !== this.origin.module) this.origin = new Origin(m, this.site, this.askedIn, this.askedAt); }
  get site(): Ins | null { return this.origin.site; }
  set site(s: Ins | null) { if (s !== this.origin.site) this.origin = new Origin(this.module, s, this.askedIn, this.askedAt); }
  get askedIn(): Module | null { return this.origin.askedIn; }
  get askedAt(): i32 { return this.origin.askedAt; }
  get home(): Var | null { return this.seldom.home; }
  set home(v: Var | null) { if (v !== this.seldom.home) this.apart().home = v; }
  get checked(): boolean { return (this.flags & 1) !== 0; }
  set checked(is: boolean) { this.flags = is ? this.flags | 1 : this.flags & ~1; }
  /** The check can only fail if a cell has been freed too early. */
  get guards(): boolean { return (this.flags & 2) !== 0; }
  set guards(is: boolean) { this.flags = is ? this.flags | 2 : this.flags & ~2; }
  get init(): boolean { return (this.flags & 4) !== 0; }
  set init(is: boolean) { this.flags = is ? this.flags | 4 : this.flags & ~4; }
  /** Of 64-bit arithmetic: modulo 2^64. */
  get wraps(): boolean { return (this.flags & 8) !== 0; }
  set wraps(is: boolean) { this.flags = is ? this.flags | 8 : this.flags & ~8; }
  /** The word whose zeros are counted is not 0. */
  get hasBits(): boolean { return (this.flags & 16) !== 0; }
  set hasBits(is: boolean) { this.flags = is ? this.flags | 16 : this.flags & ~16; }
  get slot(): Slot | null { return this.seldom.slot; }
  set slot(v: Slot | null) { if (v !== this.seldom.slot) this.apart().slot = v; }
  get stage(): i32 { return this.seldom.stage; }
  set stage(v: i32) { if (v !== this.seldom.stage) this.apart().stage = v; }
  get final(): i32 { return this.seldom.final; }
  set final(v: i32) { if (v !== this.seldom.final) this.apart().final = v; }
  get token(): i32 { return this.seldom.token; }
  set token(v: i32) { if (v !== this.seldom.token) this.apart().token = v; }
  get source(): i32 { return this.seldom.source; }
  set source(v: i32) { if (v !== this.seldom.source) this.apart().source = v; }
  /** After `MoveOut`: the source is cleared. */
  get clears(): boolean { return (this.flags & 32) !== 0; }
  set clears(is: boolean) { this.flags = is ? this.flags | 32 : this.flags & ~32; }
  /** Something that others can get at has no value while it runs. */
  get isInHole(): boolean { return (this.flags & 64) !== 0; }
  set isInHole(is: boolean) { this.flags = is ? this.flags | 64 : this.flags & ~64; }
  /** It does after it. */
  get opensHole(): boolean { return (this.flags & 128) !== 0; }
  set opensHole(is: boolean) { this.flags = is ? this.flags | 128 : this.flags & ~128; }
  /** It was there when these were found out. */
  get isPlaced(): boolean { return (this.flags & 256) !== 0; }
  set isPlaced(is: boolean) { this.flags = is ? this.flags | 256 : this.flags & ~256; }
  /** The result of a call that has none, see dropped.ts */
  get isLooked(): boolean { return (this.flags & 67108864) !== 0; }
  set isLooked(is: boolean) { this.flags = is ? this.flags | 67108864 : this.flags & ~67108864; }
  get isPassedOn(): boolean { return (this.flags & 134217728) !== 0; }
  set isPassedOn(is: boolean) { this.flags = is ? this.flags | 134217728 : this.flags & ~134217728; }
  /** Of a call whose result is returned: it may take the place of its function, even if that looks at the stack. */
  get mayJump(): boolean { return (this.flags & 536870912) !== 0; }
  set mayJump(is: boolean) { this.flags = is ? this.flags | 536870912 : this.flags & ~536870912; }
  get throws(): boolean { return (this.flags & 512) !== 0; }
  set throws(is: boolean) { this.flags = is ? this.flags | 512 : this.flags & ~512; }
  get claimed(): i32 { return this.seldom.claimed; }
  set claimed(v: i32) { if (v !== this.seldom.claimed) this.apart().claimed = v; }
  get held(): Var | null { return this.seldom.held; }
  set held(v: Var | null) { if (v !== this.seldom.held) this.apart().held = v; }
  get goes(): Block | null { return this.seldom.goes; }
  set goes(v: Block | null) { if (v !== this.seldom.goes) this.apart().goes = v; }
  get ghost(): Var | null { return this.seldom.ghost; }
  set ghost(v: Var | null) { if (v !== this.seldom.ghost) this.apart().ghost = v; }
  /** Of a primitive: what it requires of its arguments holds. */
  get isSatisfied(): boolean { return (this.flags & 1024) !== 0; }
  set isSatisfied(is: boolean) { this.flags = is ? this.flags | 1024 : this.flags & ~1024; }
  /** So says the certifier, and the primitive need not test it. A clone has to earn it again. */
  get isWithin(): boolean { return (this.flags & 268435456) !== 0; }
  set isWithin(is: boolean) { this.flags = is ? this.flags | 268435456 : this.flags & ~268435456; }
  get immediates(): i32 { return this.named.immediates; }
  set immediates(v: i32) { if (v !== this.named.immediates) this.rename().immediates = v; }
  get blind(): i32 { return this.named.blind; }
  set blind(v: i32) { if (v !== this.named.blind) this.rename().blind = v; }
  get guarded(): i32 { return this.seldom.guarded; }
  set guarded(v: i32) { if (v !== this.seldom.guarded) this.apart().guarded = v; }
  /** The number that it makes or asks for is not likely to be an integer. */
  get isOfFractions(): boolean { return (this.flags & 8388608) !== 0; }
  set isOfFractions(is: boolean) { this.flags = is ? this.flags | 8388608 : this.flags & ~8388608; }
  /** It traps in a task. */
  get alone(): boolean { return (this.flags & 2048) !== 0; }
  set alone(is: boolean) { this.flags = is ? this.flags | 2048 : this.flags & ~2048; }
  /** Of a system call: the task of an eager crew may make it. */
  get isRecorded(): boolean { return (this.flags & 4194304) !== 0; }
  set isRecorded(is: boolean) { this.flags = is ? this.flags | 4194304 : this.flags & ~4194304; }
  get watched(): i32 { return this.seldom.watched; }
  set watched(v: i32) { if (v !== this.seldom.watched) this.apart().watched = v; }
  /** See `Racing`. */
  get races(): boolean { return (this.flags & 16777216) !== 0; }
  set races(is: boolean) { this.flags = is ? this.flags | 16777216 : this.flags & ~16777216; }
  /** Of a call: no other thread shares the heap when it is made. */
  get isSolo(): boolean { return (this.flags & 33554432) !== 0; }
  set isSolo(is: boolean) { this.flags = is ? this.flags | 33554432 : this.flags & ~33554432; }
  /** Threads that work ahead have to stop first. */
  get halts(): boolean { return (this.flags & 4096) !== 0; }
  set halts(is: boolean) { this.flags = is ? this.flags | 4096 : this.flags & ~4096; }
  /** Of a `MoveIn`: in a task, what is there is not its own. */
  get sparesOld(): boolean { return (this.flags & 8192) !== 0; }
  set sparesOld(is: boolean) { this.flags = is ? this.flags | 8192 : this.flags & ~8192; }
  /** It leaves the place where an element is missing, which is not worth a slower loop. */
  get mayTrapInstead(): boolean { return this.seldom.mayTrapInstead; }
  set mayTrapInstead(is: boolean) { if (is !== this.seldom.mayTrapInstead) this.apart().mayTrapInstead = is; }
  /** Of a `Trap`: nothing gets here. */
  get impossible(): boolean { return (this.flags & 16384) !== 0; }
  set impossible(is: boolean) { this.flags = is ? this.flags | 16384 : this.flags & ~16384; }
  /** The certifier took it that this does not throw. */
  get wasQuiet(): boolean { return (this.flags & 32768) !== 0; }
  set wasQuiet(is: boolean) { this.flags = is ? this.flags | 32768 : this.flags & ~32768; }
  get doubted(): boolean { return (this.flags & 65536) !== 0; }
  set doubted(is: boolean) { this.flags = is ? this.flags | 65536 : this.flags & ~65536; }
  /** It has the same result whenever it is done. */
  get isStable(): boolean { return (this.flags & 131072) !== 0; }
  set isStable(is: boolean) { this.flags = is ? this.flags | 131072 : this.flags & ~131072; }
  /** It has been moved before what it may depend on. */
  get isEarly(): boolean { return (this.flags & 262144) !== 0; }
  set isEarly(is: boolean) { this.flags = is ? this.flags | 262144 : this.flags & ~262144; }
  /** Of a subtraction from 0: it is written `-x`. Of a `Mov`: it is written `0 + x`. */
  get negates(): boolean { return (this.flags & 524288) !== 0; }
  set negates(is: boolean) { this.flags = is ? this.flags | 524288 : this.flags & ~524288; }
  /** Its result is an integer, where JavaScript may get -0. */
  get dropsSign(): boolean { return (this.flags & 1048576) !== 0; }
  set dropsSign(is: boolean) { this.flags = is ? this.flags | 1048576 : this.flags & ~1048576; }
  get vacantAtTo(): Place | null { return this.seldom.vacantAtTo; }
  set vacantAtTo(v: Place | null) { if (v !== this.seldom.vacantAtTo) this.apart().vacantAtTo = v; }
  get vacantAtOther(): Place | null { return this.seldom.vacantAtOther; }
  set vacantAtOther(v: Place | null) { if (v !== this.seldom.vacantAtOther) this.apart().vacantAtOther = v; }
  get chance(): number { return this.seldom.chance; }
  set chance(v: number) { if (v !== this.seldom.chance) this.apart().chance = v; }
  /** Of a `MoveIn`: it replaces no resource. */
  get findsVacant(): boolean { return (this.flags & 2097152) !== 0; }
  set findsVacant(is: boolean) { this.flags = is ? this.flags | 2097152 : this.flags & ~2097152; }

  withdrawClaims(): void {
    this.claimed = 0;
    this.held = this.ghost = this.goes = null;
  }

  checksStep(i: int): boolean {
    const s = this.place!.projs[i];
    return s.kind === PK.Index && s.checked && (this.proven & (1 << i)) === 0;
  }

  /** No index is left to check. */
  isProven(): boolean {
    for (let i = 0; i < this.place!.projs.length; i++) if (this.checksStep(i)) return false;
    return true;
  }

  /** All but the variables and blocks. */
  clone(): Ins {
    const c = new Ins(this.op, this.pos);
    c.sub = this.sub;
    c.checked = this.checked;
    c.guards = this.guards;
    c.init = this.init;
    c.wraps = this.wraps;
    c.fn = this.fn;
    c.slot = this.slot;
    c.ty = this.ty;
    c.named = this.named;
    this.flags &= ~NAMED_ALONE;
    c.clears = this.clears;
    c.isInHole = this.isInHole;
    c.opensHole = this.opensHole;
    c.isPlaced = this.isPlaced;
    c.isSolo = this.isSolo;
    c.mayJump = this.mayJump;
    c.throws = this.throws;
    c.proven = this.proven;
    c.impossible = this.impossible;
    c.mayTrapInstead = this.mayTrapInstead;
    c.isStable = this.isStable;
    c.negates = this.negates;
    c.stage = this.stage;
    c.final = this.final;
    c.chance = this.chance;
    if (this.op === Op.Prim) c.token = this.token;
    return c;
  }
}

/** A binding that needs no value at run time. */
export function isFixed(b: Binding): boolean {
  return b.kind === BK.Static || (b.kind === BK.Var && b.v!.kind === VK.Const);
}

export class Block {
  ins: Ins[] = [];
  order: i32 = -1;
  /** Free for the pass that runs. */
  slot: i32 = -1;
  /** For the `Order` that was made last. */
  stretch: i32 = -1;
  stretchIn: i32 = -1;
  isLoop = false;
  /** To a loop that is there a second time, for when something is missing */
  leadsAside = false;
  /** The order of the first block after the loop that this block heads. */
  loopEnd: i32 = -1;
  reachable = false;
  cold = false;
  /** What is stable elsewhere may not be here. */
  isUnsettled = false;
  after: Block | null = null;
  refs: i32 = 0;
  labeled = false;
  continued = false;
  constructor(readonly id: i32) {}

  last(): Ins {
    return this.ins[this.ins.length - 1];
  }

  ended(): boolean {
    return this.ins.length > 0 && this.last().op >= Op.Jmp;
  }
}

export const enum FnState {
  Queued,
  Lowering,
  Done,
}

export const enum BK {
  Var,
  /** `v` holds the address of the variable. */
  Indirect,
  /** `v` refers to the cell that holds the variable. */
  Boxed,
  Clo,
  /** Declared further down. */
  Pending,
  /** An argument that is known while compiling. */
  Static,
}

export class Binding {
  v: Var | null = null;
  clo: Clo | null = null;
  sym: Sym | null = null;
  decl: Node | null = null;
  isConst = false;
  /** Which field of its box it is */
  fieldAt: int = 0;
  /** Assigned inside a nested function. */
  shared = false;
  /** Assigned after its declaration. */
  assigned = false;
  /** A copy of a variable that the function around goes on assigning. */
  isSnapshot = false;
  inferredInt = false;
  /** It has the types of what is assigned to it. */
  evolves = false;
  inferredSingle = false;
  isLoose = false;
  told: Type | null = null;
  /** It is `undefined` if the array that it is taken from is too short, which the type checker does not see. */
  unseen: Type | null = null;
  isRemote = false;
  isClaimed = false;
  isSure = false;
  /** `undefined` stands for `NaN`. */
  isNaN = false;
  isCaught = false;
  /** A string that is kept as a `Growing`. */
  grows = false;
  /** The initial value came from a place that could be moved from. */
  fromPlace = false;
  /** Names the variable for narrowing. */
  key = "";
  owner: Fn | null = null;
  scope: Scope | null = null;
  constructor(
    public kind: BK,
    readonly name: string,
    public type: Type,
  ) {}
}

export const enum CK {
  Drop,
  Dispose,
  Finally,
  /** Closes the iterator of a `for...of`. */
  Close,
}

export class Cleanup {
  node: Node | null = null;
  /** Where exceptions went before, and where they go while this is pending. */
  handler: Block | null = null;
  landing: Block | null = null;
  /** How many statements around it can be left with `break`. */
  exits: i32 = 0;
  constructor(
    readonly kind: CK,
    readonly v: Var | null,
  ) {}
}

export class Scope {
  readonly names = new Map<string, Binding>();
  readonly cleanups: Cleanup[] = [];
  constructor(readonly parent: Scope | null) {}

  isInside(other: Scope): boolean {
    for (let s: Scope | null = this; s !== null; s = s.parent) if (s === other) return true;
    return false;
  }

  find(name: string): Binding | null {
    for (let s: Scope | null = this; s !== null; s = s.parent) {
      const b = s.names.get(name);
      if (b !== undefined) return b;
    }
    return null;
  }
}

/** What a function expression mentions of the functions around it. */
export class CloProto {
  computed = false;
  /** The function that evaluates the expression. Null at the top level of a module. */
  creator: Fn | null = null;
  readonly origins: Binding[] = [];
  readonly slotTypes: Type[] = [];
  readonly slotKinds: BK[] = [];
  /** The variables that go on as fields of the closure */
  readonly inCell: int[] = [];
  /** The types that variables were narrowed to where the closure was made. */
  readonly narrowed = new Map<string, Type>();
  thisClass: ClassInfo | null = null;
  /** The context does not say what it returns. */
  infersResult = false;
  /** In which attempt to lower the creator */
  born = 0;
  givesDouble = false;
  fillsList = false;
  constructor(
    readonly id: i32,
    readonly node: Node,
    readonly module: Module,
    readonly env: TypeEnv,
    readonly scope: Scope,
  ) {}
}

/** A closure as the function that is being lowered sees it. */
export class Clo {
  readonly slots: Binding[] = [];
  bound = false;
  constructor(readonly proto: CloProto) {}
}

export const SLOTS = 65536;
/** From there on the program says what has which number. */
export const FIRST_GIVEN = 32768;

export class Filling {
  constructor(
    readonly slot: Fn,
    readonly fn: Fn,
    /** It goes there at once if the slot is empty. */
    readonly isStandIn: boolean,
  ) {}
}

export const PARSED = "parsed ";

/** Names what is at `pos` in `m`, if the program has written it, or the call of the library with a function of its own. */
/** What times and identifiers stay below */
export const STAMPS = 2 ** 51;

export function siteOf(fn: Fn, m: Module, pos: i32): string {
  if (m.isUsual) return m.path + ":" + pos;
  if (fn.module.isLib && fn.name === "$converted") return PARSED + fn.ret!.id;
  const from = fn.from;
  return from !== null && from.module.isUsual && fn.module.isLib && fn.takes.some(proto => proto.creator === from) ? from.module.path + ":" + fn.fromPos + " " + m.path + ":" + pos : "";
}

/** About the variables of a function, in the attempts to lower it */
class Learned {
  readonly boxed = new Set<Node>();
  readonly viewed = new Set<Node>();
  readonly moved = new Set<Node>();
  readonly floats = new Set<Node>();
  readonly unseen = new Map<Node, Type>();
  readonly evolved = new Map<Node, Type>();
  /** They get what has been seen to be missing. */
  readonly sure = new Set<Node>();
  /** `undefined` stands for `NaN` in them. */
  readonly reckoned = new Set<Node>();
  readonly secrets = new Set<Node>();
  /** What `splitAtBorders` has added in vain */
  readonly unsplit = new Set<Node>();
  readonly loopEnv = new Set<string>();

  isEmpty(): boolean {
    const ofValues = this.boxed.size + this.viewed.size + this.moved.size + this.floats.size + this.secrets.size + this.unsplit.size;
    return ofValues + this.sure.size + this.reckoned.size + this.unseen.size + this.evolved.size + this.loopEnv.size === 0;
  }
}

export class Fn implements Alone {
  state: FnState = FnState.Queued;
  params: Var[] = [];
  vars: Var[] = [];
  blocks: Block[] = [];
  ret: Type | null = null;
  infersRet = false;
  /** What it has first been needed for, see `Program.armFor` */
  arm = "";
  /** There is one for each type or function that it is given. */
  isOneOfMany = false;
  /** See dropped.ts */
  drops = false;
  /** It only calls another, for those who know it by another type. */
  adapts = false;
  /** What it is taken to return by who calls it while it is being lowered, and the functions that have gone by that */
  assumed: Type | null = null;
  widened: int = 0;
  leaners: Fn[] = [];
  /** What it has been seen to resolve or to yield */
  gives: Type | null = null;
  /** The class whose fields a constructor sets. */
  cls: ClassInfo | null = null;
  isInit = false;
  tokens: i32 = 0;
  isCtor = false;
  isDispose = false;
  isEntry = false;
  /** See landing.ts */
  isLanded = false;
  /** `summaryOf(fn)` when it was certified. */
  certified: i32 = 0;
  /** See `Demand.noteWhoHas`. */
  usableIn: u16 = 0;
  /** Another process writes it. */
  isElsewhere = false;
  /** And it is known not to throw. */
  isCalm = false;
  /** Unless it is 0, it stands for this one of the places for the address of a function which additions share. */
  slot = 0;
  /** It stands for the one that its last argument numbers, which has to be like this one. */
  anyLike: Fn | null = null;
  /** Given the place of one of these, it makes that change before all else. */
  fills: Filling[] = [];
  reachable = false;
  /** The program gets to it, if only in copies. */
  checked = false;
  throws = false;
  /** Even if no text gets too long */
  throwsIfShort = false;
  usesCx = false;
  /** Called through an address. */
  indirect = false;
  isTable = false;
  /** See `Confined`. What it may remember, put in its first parameter, return, and put in the objects that it makes in room of this size. */
  keeps: i32 = -1;
  /** `keeps`, `holds` and `wraps` for slices that are found there, which leaves the objects around them alone. */
  keepsSlices: i32 = 0;
  holdsSlices: i32 = 0;
  wrapsSlices: i32 = 0;
  holds: i32 = 0;
  passes: i32 = 0;
  wraps: i32 = 0;
  makes: int = 0;
  cName = "";
  /** What a guest says of how it is to be called. */
  convention = "";
  size: int = 0;
  readonly alone: Fn[] = [this];
  inline = false;
  noinline = false;
  cold = false;
  /** What its arguments prove that the processor has. */
  cpu: i32 = 0;
  /** Runs as a state machine. */
  resumable = false;
  testsFrame = false;
  /** To who gives up a task, as the collector refuses a frame that is marked as running. */
  saysThatItRuns = false;
  /** No task has got this far, so one that is run again has no more answers to get. */
  endsRecord = false;
  /** From the start. See `Alone`. */
  keepsAway = false;
  /** See `Racing`. */
  races = false;
  shunsThreads = false;
  /** Of the threads only the first is expected here, */
  isForFirst = false;
  /** and the others have to be kept out. */
  shunsOthers = false;
  shunsTasks = false;
  /** A loop counts on indices being inside, and has not asked before it starts. */
  presumes = false;
  frame: ClassInfo | null = null;
  readonly directives: string[] = [];
  /** See `Early`. */
  rest: Fn | null = null;
  /** How to make the parameters and the body again. */
  build: (() => void) | null = null;
  private learnedSoFar: Learned | null = null;
  /** Likewise in its result, if those who call it can deal with that */
  lapses: Type | null = null;
  mayLapse = false;
  /** The type of function that it is called as */
  passesAs: Type | null = null;
  attempts = 0;
  /** Whatever is thrown */
  catches = false;
  /** Also if it is a number */
  isLooked = false;
  /** It returns `undefined` for `NaN`, so that its result is an integer still. */
  isReckoned = false;
  givesRead = false;
  givesDouble = false;
  fillsList = false;
  /** It is only there for numbers that are missing. */
  isSpare = false;
  /** Why it traps instead */
  excuse: Diag | null = null;
  /** Its result is secret if what it returns is, whatever it declares. */
  hides = false;
  /** Narrowings are assumed to survive loops, but for those in `loopEnv`. */
  optimistic = false;

  get learned(): Learned {
    return (this.learnedSoFar ??= new Learned());
  }

  /** It is made again if it is asked for. */
  forgetNothing(): void {
    if (this.learnedSoFar?.isEmpty() === true) this.learnedSoFar = null;
  }

  forgetText(): void {
    this.takes = [];
    this.learnedSoFar = null;
  }

  /** The body of `fn`, and what has been said about it. */
  takeOver(fn: Fn): void {
    this.params = fn.params.slice();
    this.vars = fn.vars.slice();
    this.blocks = fn.blocks.slice();
    this.ret = fn.ret;
    this.anchor = fn.anchor;
    this.cpu = fn.cpu;
    this.isLanded = fn.isLanded;
    this.throws = fn.throws;
    this.checked = true;
    this.noinline = fn.noinline;
    this.cold = fn.cold;
    for (const d of fn.directives.splice(0)) this.directives.push(d);
    fn.noinline = fn.cold = false;
  }

  /** What `originOf` says. */
  origin(): u32 {
    const path = this.module.path;
    let hash: i32 = this.pos;
    for (let i = path.lastIndexOf("/", path.lastIndexOf("/") - 1); i < path.length; i++) hash = (Math.imul(hash, 16777619) ^ path.charCodeAt(i)) | 0;
    return originFrom(hash);
  }

  diag: Diag | null = null;
  /** The call that first asked for this instance. */
  from: Fn | null = null;
  /** What it asks for is asked for once, whoever has led to it. */
  isOnlyInstance = false;
  /** See `Guesses.notLent`. */
  lent: string[] = [];
  /** The functions that it is an instance for. */
  takes: CloProto[] = [];
  fromPos: i32 = 0;

  /** Its own, or those of the function for which it has been made */
  lentFrom(): string[] {
    return this.lent.length > 0 || !this.module.isLib || this.from === null ? this.lent.slice() : this.from.lentFrom();
  }
  /** The function that has to be lowered again for this one to be. */
  anchor: Fn | null = null;
  order: i32 = 0;
  constructor(
    readonly id: i32,
    readonly name: string,
    readonly module: Module,
    readonly pos: i32,
  ) {}
}

export const WITH_TYPES = " in programs with types", OPERATES = "operators()";

export class Diag {
  fn: Fn | null = null;
  /** It may be gone once more is in the heap. */
  mayPass = true;
  isAsked = false;
  /** See `Program.armFor` */
  arm = "";
  readonly pos: i32;
  constructor(
    readonly code: string,
    readonly message: string,
    readonly module: Module,
    pos: i32,
    readonly notes: string[],
  ) {
    this.pos = pos & ~ASIDE;
  }
}

/** An executable does not tell its name, nor that of a directory above it. */
const builtIn = (getenv("DOUGH_HERE") ?? "") + "/";

/** For a message at run time. */
export function whereIs(m: Module, pos: i32): string {
  const where = m.origin === null ? lineOf(m, pos) : lineOf(m.origin, m.originPos);
  const last = where.lastIndexOf("/");
  return where.slice((builtIn.startsWith(where.slice(0, last + 1)) ? last : where.lastIndexOf("/", last - 1)) + 1);
}

/** It is called by the nucleus. */
/** It is trusted with what threads that work ahead share with their parent, so nothing else goes into it. */
export function isOfCrew(fn: Fn): boolean {
  return fn.module.isLib && fn.module.path.endsWith("/beside.ts");
}

/** Each task finds the first value in it. */
export function startsAnew(g: Var, types: Types): boolean {
  return g.isPerThread && g.type.room === 0 && (types.isCopy(g.type) || !types.holdsAddress(g.type));
}

export function isForked(fn: Fn): boolean {
  return fn.directives.includes("use parallel") || ["use attempt", "use beside", "use thread"].some(d => fn.directives.includes(d));
}

/** Added to places in the copy of a loop for the case that the type checker is wrong, of which other things are found out */
export const ASIDE = 1 << 30;

/** What a place in the hints is about */
export function writtenAt(m: Module, at: int): int {
  let pos: int = at & ~ASIDE;
  for (let i = m.anchors.length - 2; i >= 0 && pos >= m.written; i -= 2) if (m.anchors[i] <= pos) pos = m.anchors[i + 1];
  return pos;
}

export function lineOf(m: Module, at: int): string {
  const pos = writtenAt(m, at);
  if (m.lines.length === 0) {
    m.lines.push(0);
    for (let i = 0; i < m.src.length; i++) if (m.src.charCodeAt(i) === 10) m.lines.push((i + 1) | 0);
  }
  let lo = 0;
  let hi = m.lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (m.lines[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return m.path + ":" + (lo + 1) + ":" + (pos - m.lines[lo] + 1);
}

/** The variable that can be given another value through the address that `ins` takes. What has parts stays the same whole. */
export function exposedBy(ins: Ins): Var | null {
  const place = ins.place;
  return ins.op === Op.Addr && place!.isVar() && (place!.type.kind < TK.Struct || place!.type.kind > TK.Box) ? place!.base : null;
}

export function successors(ins: Ins, visit: (b: Block) => void): void {
  if (ins.to !== null) visit(ins.to);
  if (ins.other !== null) visit(ins.other);
  for (const t of ins.targets) visit(t);
}
