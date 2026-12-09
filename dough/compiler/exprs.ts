"use dough";
import { hashOf } from "./layout.ts";
import { Stage, keyOf } from "./surmise.ts";
import { BY_KEY, F, K, Node, PERHAPS, T, isBare, isOfSymbol, isReserved, isTaken } from "./ast.ts";
import { destine } from "./dropped.ts";
import { Builder, How, Join, Narrow, Restart, Target, Val, Want } from "./builder.ts";
import { Ins, B, BK, Binding, CK, Cleanup, Diag, Module, Op, OPERATES, PK, Place, Proj, SK, Sym, Var, VK, Signature, whereIs, WITH_TYPES } from "./ir.ts";
import { LEFT } from "./left.ts";
import { IS_CONST, IS_DRAINED, IS_OPEN, IS_PROBE, IS_SIFTED, IS_SPENT, IS_TOLD, IS_TUPLE, IS_UNUSED, MAY_END, MAY_GROW, MAY_MISS, MAY_SKIP, nameOfList } from "./marks.ts";
import { TYPED } from "./opened.ts";
import { UNBORN, nameOfClass } from "./plainer.ts";
import { REQUIRE } from "./printed.ts";
import { fileAskedBy, isScript } from "./files.ts";
import { bare } from "./reified.ts";
import { AROUND, AS_VALUE, BLOCK, IS_MAKER, named, pathOf, sizeOfItems } from "./sugar.ts";
import { INVOKES } from "./untyped.ts";
import { GOES_BACK, IS_ASKED } from "./asking.ts";
import { GOES_ALONG, GOES_BEYOND, IS_LAST, IS_LESS, IS_MORE, IS_MOVED, IS_WEIGHED, LOOKS_INSIDE, MAY_BE_MOVED, MAY_SINK, MAY_STRAY, isJson, spell } from "./strays.ts";
import { Ends, isMasked } from "./ends.ts";
import { FROZEN, MORE, ORDER, isRef } from "./program.ts";
import { isStandard, otherNameOf, hasOwnWay, WAYS_OF_ALL } from "./standard.ts";
import { ClassInfo, Field, LIMIT, Rep, SAFE, TK, Type } from "./types.ts";

/** What it is that can do without a value */
const OF_READABLES = "drop take filter map flatMap forEach some every find reduce".split(" ");
const MAY_FIND_NOTHING = ["get", "find", "findLast", "pop", "shift", "at"];

export const enum Lack {
  /** A variable or a parameter */
  Anything,
  /** `NaN` does for it */
  Number,
  /** 0 does for it */
  Bits,
  /** It shows the value or compares it. */
  Look,
}

const OPERATORS = "+ - * / % ** << >> >>> & | ^ < > <= >= == != === !==".split(" ");
const SPREAD_NAN = ["abs", "min", "max", "floor", "ceil", "round", "trunc"];

function arithmeticOf(op: T): B {
  switch (op) {
    case T.Plus:
      return B.Add;
    case T.Minus:
      return B.Sub;
    case T.Star:
      return B.Mul;
    case T.Slash:
      return B.Div;
    case T.Percent:
      return B.Mod;
    case T.StarStar:
      return B.Pow;
    case T.Shl:
      return B.Shl;
    case T.Shr:
      return B.Shr;
    case T.UShr:
      return B.UShr;
    case T.Amp:
      return B.And;
    case T.Bar:
      return B.Or;
    case T.Caret:
      return B.Xor;
    case T.Lt:
      return B.Lt;
    case T.Gt:
      return B.Gt;
    case T.Le:
      return B.Le;
    default:
      return B.Ge;
  }
}

/** The least 2^n - 1 that is not below `x`. */
function mask(x: number): number {
  let m = 1;
  while (m - 1 < x) m *= 2;
  return m - 1;
}

/** For bounds: from 2^53 on, `r` may have been rounded the wrong way. */
function beyond(r: number, way: number): number {
  return Math.abs(r) < SAFE || Math.abs(r) === Infinity ? r : r + way * Math.abs(r) * 2 ** -52;
}

function isExactSum(a: number, b: number): boolean {
  return a === 0 || b === 0 || (Math.abs(a + b) === SAFE && Math.abs(a) < SAFE && Math.abs(b) < SAFE && a + b - a === b);
}

export function leastSum(a: number, b: number): number {
  return Math.abs(a + b) < SAFE || isExactSum(a, b) ? a + b : beyond(a + b, -1);
}

export function mostSum(a: number, b: number): number {
  return Math.abs(a + b) < SAFE || isExactSum(a, b) ? a + b : beyond(a + b, 1);
}

export function leastProduct(al: number, ah: number, bl: number, bh: number): number {
  return beyond(Math.min(al * bl, al * bh, ah * bl, ah * bh), -1);
}

export function mostProduct(al: number, ah: number, bl: number, bh: number): number {
  return beyond(Math.max(al * bl, al * bh, ah * bl, ah * bh), 1);
}

/** What an error of JavaScriptCore tells of where it has been made */
const PLACES = ["line", "column", "sourceURL", "originalLine", "originalColumn"];
export const INHERITED = (
  "constructor toString toLocaleString valueOf hasOwnProperty isPrototypeOf propertyIsEnumerable __proto__ " +
  "__defineGetter__ __defineSetter__ __lookupGetter__ __lookupSetter__"
).split(" ");

export function isIndex(name: string): boolean {
  return String(Number(name) >>> 0) === name && name !== "4294967295";
}

export function isZeroLiteral(n: Node): boolean {
  return n.kind === K.Num && n.num === 0;
}

/** Of a list with these items, at first. */
export function roomFor<T extends Node | null>(items: T[]): int {
  const plain = items.filter(e => e === null || e.kind !== K.Spread).length;
  return plain > 0 && plain < items.length ? plain + 6 : plain;
}

function isEmptyType(t: Node): boolean {
  return t.kind === K.TObject && t.list.length === 0;
}

const KEEP_HOLES = [".slice", "$lengthen", "$appendAsItIs"];

function sets(n: Node): boolean {
  return n.kind === K.Assign || n.kind === K.Update || [n.a, n.b, n.c, ...n.list].some(part => part !== null && sets(part));
}

function isOnce(n: Node): boolean {
  return [K.Func, K.Class, K.Await, K.Yield].includes(n.kind) || [n.a, n.b, n.c, ...n.list].some(part => part !== null && isOnce(part));
}

/** Which is `NaN` if the base is */
function isPower(n: Node): boolean {
  return n.kind === K.Binary && n.op === T.StarStar && n.b!.kind === K.Num && n.b!.num !== 0;
}

function parsesJson(n: Node): boolean {
  return n.kind === K.Call && n.list.length === 1 && n.a!.str === "parse" && n.a!.a?.str === "JSON";
}

function endsInRead(n: Node): boolean {
  return n.kind === K.Cond ? endsInRead(n.b!) || endsInRead(n.c!) : n.kind === K.Logical ? endsInRead(n.b!) : n.kind === K.Index || n.kind === K.NonNull || isJson(n);
}

function givesNothing(n: Node): boolean {
  if (n.kind === K.Cond) return givesNothing(n.b!) || givesNothing(n.c!);
  return n.kind === K.OptChain || (n.kind === K.Ident && n.str === "undefined") || (n.kind === K.Unary && n.op === T.Void);
}

export function mayMiss(n: Node): boolean {
  if (n.kind === K.Logical) return mayMiss(n.b!);
  if (n.kind === K.As && n.has(IS_TOLD)) return mayMiss(n.a!);
  return n.has(MAY_MISS) && (n.kind === K.Dot || n.kind === K.Index);
}

/** By a `?.` further in. `byCall`: and it calls something */
function mayBeCutShort(n: Node, byCall: boolean): boolean {
  if (n.kind !== K.Dot && n.kind !== K.Index && n.kind !== K.Call && n.kind !== K.NonNull && n.kind !== K.As) return false;
  const isHelped = n.kind === K.Call && n.a!.str.startsWith("%$$") && n.list.length > 0;
  return (byCall ? n.kind === K.Call : n.has(F.Optional)) || mayBeCutShort(isHelped ? n.list[0] : n.a!, byCall);
}

export abstract class Exprs extends Builder {
  /** Where an optional chain goes when it is cut short. */
  nil: Target | null = null;
  /** 64-bit arithmetic is modulo 2^64. */
  /** The operations whose result only counts modulo 2^64. */
  readonly modular = new Set<Node>();
  private wrapping = false;
  /** The member that is being looked up is only assigned. */
  isTarget = false;
  /** An expression whose value is not used. */
  unused: Node | null = null;
  calling: Node | null = null;
  /** The function that is being lowered */
  lowered: Node | null = null;

  abstract call(n: Node, expected: Type | null, want: Want): Val;
  abstract construct(n: Node, expected: Type | null): Val;
  abstract callBare(f: Val, pos: i32): Val;
  abstract callLib(name: string, args: Val[], pos: i32): Val;
  abstract callMethod(self: Val, name: string, args: Val[], pos: i32): Val;
  abstract callStatic(c: ClassInfo, name: string, args: Val[], pos: i32): Val;
  abstract closure(n: Node, expected: Type | null): Val;
  abstract functionValue(s: Sym, expected: Type | null, pos: i32): Val;
  abstract methodValue(owner: ClassInfo, decl: Node, expected: Type | null, pos: i32): Val;
  abstract asMade(val: Val, each: (made: Val) => Val, matters?: Own<(t: Type) => boolean>, rest?: (() => Val) | null): Val;
  abstract asHeirOf(val: Val, decl: Node, complaint: string): Val;
  abstract saidToBe(name: Node, loop: Node): Type | null;
  abstract elementOf(t: Type): Type | null;
  abstract classSaidOf(n: Node): Type | null;
  abstract numberSaidAt(n: Node, list: Type): Val;
  abstract isLikelyField(obj: Val, name: string): boolean;
  abstract asLikely(obj: Val, name: string, value: Val | null): Val;
  abstract methodRead(obj: Val, owner: ClassInfo, name: string, isTarget: boolean, expected: Type | null, pos: i32): Val;
  abstract usesThis(decl: Node): boolean;
  abstract accessAbove(name: string, args: Val[], pos: i32): Val;
  abstract isAlone(below: Type, above: Type): boolean;
  abstract globalOf(s: Sym): Var;
  abstract any(val: Val): Val;
  abstract appeared(place: Place, pos: i32): void;
  abstract staticField(c: ClassInfo, name: string, member: Node): Var;
  abstract methodsOf(t: Type): ClassInfo | null;
  abstract predicate(n: Node, yes: Target, no: Target): boolean;
  abstract destructure(pattern: Node, val: Val, each: (target: Node, part: Val) => void, assigns: boolean): void;
  abstract suspend(n: Node, expected: Type | null): Val;
  abstract dynamic(op: string, args: Val[], pos: i32): Val;
  abstract mayHave(t: Type, name: string): boolean;
  abstract isForeign(t: Type): boolean;
  abstract hasForeign(t: Type): boolean;
  abstract foreignName(name: string, pos: i32): Val | null;
  abstract foreignSymbol(s: Sym, via: Sym | null, expected: Type | null, pos: i32): Val | null;
  abstract foreignMember(obj: Val, name: string, pos: i32): Val | null;
  abstract setForeign(obj: Val, name: string, compute: (old: Val | null, expected: Type | null) => Val, reads: boolean, pos: i32): Val;
  abstract foreignTest(val: Val, right: Val, yes: Target, no: Target): boolean;
  abstract isUntold(t: Type, name: string, pos: i32): boolean;
  abstract taken(val: Val, to: Type): Val | null;
  abstract tagged(n: Node, expected: Type | null): Val;
  abstract trapped(why: string, pos: i32): Val;
  abstract orTrap(make: () => Val, pos: i32): Val;
  abstract isRecord(t: Type): boolean;
  abstract listOfJs(n: Node): Val;
  abstract moreFor(c: ClassInfo | null, name: string): ClassInfo | null;
  abstract mayMiss(n: Node, expected: Type | null): boolean;
  abstract isInLoop(): boolean;
  abstract elementOr(n: Node, miss: Target): Val;
  abstract stray(n: Node, expected: Type | null, lack: Lack, astray: Target | null): Val;
  abstract itemOfNumbers(n: Node, lack: Lack, astray: Target | null): Val;
  abstract itemOr(obj: Val, index: Val, miss: Target, pos: i32, written?: Node): Val;
  abstract orNothing(find: (miss: Target) => Val, expected: Type | null, pos: i32): Val;
  abstract byKey(obj: Val, key: Val, pos: i32): Val | null;
  abstract setByKey(left: Node, obj: Val, key: Val, reads: boolean, compute: (old: Val | null, expected: Type | null) => Val): Val | null;
  abstract namesBuiltInto(shape: Type): string;
  abstract takesTextAnywhere(shape: Type, pos: i32): void;
  abstract hasByKey(key: Val, obj: Val, isOwn: boolean, pos: i32): Val | null;
  abstract recordLiteral(n: Node, type: Type): Val;
  abstract spreadLiteral(n: Node, wanted: Type | null, expected: Type | null): Val;
  abstract isInstanceOf(val: Val, s: Sym | null, typed: Type | null): Val;
  abstract viewObject(val: Val, n: Node | null): Val;
  abstract assigns(place: Place, isDone: boolean, pos: i32): void;
  abstract remove(from: Val, key: Val, pos: i32): Val;
  abstract isPresent(obj: Val, name: string, pos: i32): Val;

  // ── references ──

  private withNarrowing(val: Val, key: string): Val {
    val.key = key;
    const n = this.env.map.get(key);
    if (n !== undefined && val.place !== null) {
      const why = n.token < 0 ? undefined : this.module.stale.get(val.pos);
      if (why !== undefined) {
        this.staleNote = why;
        this.stalePos = val.pos;
        return val;
      }
      val.narrow = n;
      val.type = n.type;
    }
    return val;
  }

  placeOf(b: Binding): Place {
    const v = b.v!;
    if (b.kind === BK.Indirect) return new Place(v, true, [], b.type);
    if (b.kind === BK.Boxed) return this.fieldPlace(new Place(v, true, [], v.type), v.type.cls!.fields[b.fieldAt]);
    return this.varPlace(v);
  }

  staticVal(s: Sym, pos: i32): Val {
    return this.value(this.singleton(this.p.staticType(s)), pos);
  }

  abstract forEachClass(val: Val, expected: Type | null, each: (named: Val) => Val): Val;
  abstract classHeldBy(val: Val, use: (meta: Val) => Val, making?: Node | null): Val;
  abstract testAny(val: Val, test: (s: Sym) => void): void;
  abstract makerOf(obj: Val, pos: i32): Val | null;
  abstract lengthOfClass(s: Sym): int;

  hasStatic(s: Sym, name: string): boolean {
    for (let at: ClassInfo | null = this.p.staticsOf(s); at !== null; at = at.base) if (at.module!.isLib && isStandard(at.sym!.name + ".", name)) return true;
    return INHERITED.includes(name) || isStandard("function", name) || ["static ", "static get "].some(kind => this.p.declarer(this.p.staticsOf(s), kind + name) !== null);
  }

  abstract partType(): Type;
  abstract mayBePart(n: Node): boolean;
  abstract part(n: Node): Val;

  /** The function whose parameters are getting their values */
  protected binds: Node | null = null;

  reference(b: Binding, pos: i32): Val {
    if (b.kind === BK.Clo) {
      const val = new Val(b.type, pos);
      val.clo = b.clo;
      val.ctx = b.type.kind === TK.Fn ? b.type : null;
      val.binding = b;
      return val;
    }
    const why = b.kind === BK.Pending ? this.p.leftOut.get(b.name) : undefined;
    if (why !== undefined) this.fail("unsupported", why, pos);
    if (b.kind === BK.Pending && b.decl === this.binds && b.decl !== null && this.isErased && this.p.guest === null) return this.callLib("$notYet", [this.value(this.string(b.name), pos)], pos);
    if (b.kind === BK.Pending) this.raise(b), this.fail("tdz", "'" + b.name + "' is used before it has a value", pos);
    if (b.kind === BK.Static) return this.value(b.v!, pos);
    const val = this.at(this.placeOf(b), pos);
    val.binding = b;
    val.isLoose = b.isLoose;
    val.told = b.told;
    val.root = b.v;
    val.rootWrites = b.v!.writes;
    if (val.place !== null && (b.shared || (b.kind !== BK.Var && b.assigned))) val.deps.push(val.place);
    return this.withNarrowing(val, b.key);
  }

  symbolValue(s: Sym, expected: Type | null, pos: i32, isRead: boolean = false): Val {
    if (s.module.isLib && !this.module.isLib && s.name.startsWith("$") && s.name !== "$called" && s.name !== "$" && !s.name.startsWith("$$") && this.p.lookup(this.module, s.name.slice(1)) !== s) this.fail("trusted", "'" + s.name + "' belongs to the library", pos);
    if (this.p.isForGuests(s.name, s.module, this.fn)) this.fail("trusted", "Only a guest tells of this", pos);
    const isLate = s.kind === SK.Class ? this.lexical?.decl !== s.node : s.kind === SK.Enum ? s.module !== this.module : s.kind === SK.Func && s.isConst;
    if (isLate && !s.module.isLib && !s.module.isForeign && this.module.origin === null) s.kind === SK.Enum ? 0 : this.mustBeSet(s, null, pos), this.touchDeclaration(s.node, s.name, false, pos);
    if (s.kind === SK.Func) return this.functionValue(s, expected, pos);
    const held = s.kind === SK.Enum && this.isErased && !isRead ? s.module.scope.get(s.node.str + AS_VALUE) : undefined;
    if (held !== undefined) return this.symbolValue(held, expected, pos);
    if (s.kind !== SK.Global) return this.staticVal(s, pos);
    const letters = this.p.lettersOf(s);
    if (letters !== null) this.mustBeSet(s, null, pos), this.touchDeclaration(s.node, s.name, false, pos);
    if (letters !== null) return this.callLib("$letters", [this.value(this.string(letters), pos)], pos);
    const g = this.globalOf(s);
    this.mustBeSet(s, g.kind === VK.Const ? null : g, pos);
    if ((g.kind === VK.Const || (g.type.isSingleton() && !s.isMade)) && !s.module.isLib) this.touchDeclaration(s.node, s.name, false, pos);
    const val = g.kind === VK.Const ? this.value(g, pos) : this.at(this.varPlace(g), pos);
    if (s.isConst || (s.module !== this.module && !s.isMade)) val.frozen = "Cannot assign to '" + s.name + "'";
    if (g.kind === VK.Const) return val;
    if (!s.isConst && val.place !== null) val.deps.push(val.place);
    val.told = s.meant;
    return this.withNarrowing(val, "g" + g.id);
  }

  abstract raise(b: Binding): void;

  private isCounting = false;

  /** Throws if the program may go on after that. `g`: null for what is no variable */
  private mustBeSet(s: Sym, g: Var | null, pos: i32): void {
    if (s.wasVar && g !== null && this.p.guest === null) this.p.vars.set(g, s);
    if (this.dead || !s.module.isUsual || !this.module.isUsual || !this.p.catches() || s.isEverThere || s.name.includes("%") || this.p.isOfNode(s.module)) return;
    const key = keyOf(s.module.path, s.node.pos, 0) + s.name, held = g ?? this.p.flagOf(s.node, s.name);
    this.p.late.set(held, key);
    if (!this.ts.guesses!.unproven.has(key) || !this.isWatched() || this.p.lookup(this.module, s.name) !== s) return;
    const ins = this.emit(Op.Prim, pos), early = this.target(), late = this.target();
    ins.name = "hasValue";
    ins.token = this.p.globals.indexOf(held);
    this.plainBranch((ins.dst = this.temp(this.ts.bool)), late, early, pos);
    this.start(early);
    this.notYet(this.isCounting ? "" : s.name, pos);
    this.start(late);
  }

  /** `name`: empty if JavaScript calls it something else */
  private notYet(name: string, pos: i32): void {
    const g = this.ts.guesses!;
    if (name === "" && !g.hasNoMessage) g.hasNoMessage = g.hasNewBearers = true;
    this.callLib("$notYet", [this.value(this.string(name), pos)], pos);
  }

  private mustBeBorn(b: Binding, pos: i32, isCounted: boolean = false): void {
    const val = this.reference(b, pos), early = this.target(), late = this.target();
    if (!val.type.has(TK.Empty)) return;
    this.branchOnType(val, this.ts.empty, early, late);
    if (this.start(early)) this.notYet(isCounted ? "" : b.name, pos);
    this.start(late);
  }

  private identifier(n: Node, expected: Type | null, isLenient: boolean, lack: Lack, astray: Target | null): Val {
    const b = this.scope.find(n.str), unseen = b?.unseen ?? null;
    if (n.str === UNBORN) return this.value(this.singleton(this.ts.empty), n.pos);
    if (n.has(IS_MAKER) && this.p.typedIn(this.module, n.str) !== null && this.p.makerFor(n.str) !== null) return this.staticVal(this.p.makerFor(n.str)!, n.pos);
    if (b?.type.has(TK.Empty) === true && this.module.isUsual && !n.has(F.Declare)) this.mustBeBorn(b!, n.pos);
    if (b?.isNaN === true) return this.reckoned(n, b!, expected, isLenient && (lack === Lack.Number || lack === Lack.Bits), astray);
    if (unseen !== null && b!.isSure && !this.isTarget) return this.surely(this.lax(this.reference(b!, n.pos), unseen));
    if (unseen !== null && isLenient && !(b!.isRemote && lack === Lack.Anything && this.subtract(b!.type, unseen).isNumber())) {
      const val = this.lax(this.reference(b!, n.pos), unseen);
      val.isRemote = b!.isRemote;
      val.isClaimed = b!.isClaimed;
      return val;
    }
    if (b !== null && unseen === null && isLenient && b.kind !== BK.Clo && this.lacksRoomOf(this.ts.nonNullish(b.type), b.type) && this.p.hints?.takesForThere(this.module, n, name => this.site.env.get(name) !== null) === true) return this.remote(this.lax(this.reference(b!, n.pos), this.ts.undef), this.ts.nonNullish(b!.type).kind !== TK.Struct);
    if (unseen !== null && !this.isTarget && !n.has(MAY_MISS) && (expected === null || !this.ts.isSubtype(unseen, expected))) {
      const val = this.reference(b!, n.pos), seen = this.subtract(val.type, unseen);
      val.isAbsent = val.type === this.ts.undef;
      if (seen === val.type || seen.kind === TK.Never) return val;
      val.told = seen;
      return this.asMeant(val);
    }
    if (b?.grows === true) return this.callMethod(this.reference(b!, n.pos), "text", [], n.pos);
    if (b !== null) {
      const val = this.reference(b, n.pos);
      val.isAbsent = unseen !== null && val.type === this.ts.undef;
      return val;
    }
    if (n.str === "EMPTY" && this.isHole()) return this.value(this.singleton(this.ts.empty), n.pos);
    if (this.p.isOnlyType(this.module, n.str)) this.fail("name", "'" + n.str + "' is only a type here", n.pos);
    const s = this.p.lookup(this.module, n.str);
    if (s?.kind === SK.Alias && s!.module.isUsual && this.p.guest !== null) return this.foreignName(n.str, n.pos)!;
    if (s?.kind === SK.Global && (isLenient || (this.isTaught && !this.isTarget))) {
      const val = this.symbolValue(s!, expected, n.pos);
      val.isRemote = s!.pattern === null;
      if (s!.meant === null) return val;
      this.lax(val, this.subtract(val.type, s!.meant!));
      return this.isTaught ? this.surely(val) : val;
    }
    if (s !== null) return this.foreignSymbol(s, this.module.scope.get(n.str) ?? null, expected, n.pos) ?? this.symbolValue(s, expected, n.pos);
    if (n.str === "undefined") return this.nothing(n.pos);
    if (n.str === "NaN") return this.value(this.number(NaN), n.pos);
    if (n.str === "Infinity") return this.value(this.number(Infinity), n.pos);
    const isNowhere = isScript(this.module.path) && !this.p.openGlobalValues().isOfBun(n.str) && !n.str.startsWith("%") && !AROUND.includes(n.str);
    if (this.isUntyped && !this.isTarget && this.p.guest === null && (isNowhere || this.p.openGlobalValues().lacks(n.str))) return this.callLib(this.p.prelude.has("$$free") ? "$$free" : "$isNotDefined", [this.value(this.string(n.str), n.pos)], n.pos);
    if (this.p.opensClasses && !this.isTarget && this.p.guest === null && this.module.isUsual && !this.p.isOfNode(this.module) && this.p.openGlobalValues().isOfBun(n.str)) return isScript(this.module.path) && !["WebAssembly", "Temporal", "onerror", "onmessage"].includes(n.str) ? this.callLib("$$lackedFunction", [this.value(this.string(n.str), n.pos)], n.pos) : this.trapped("an executable has no '" + n.str + "'", n.pos);
    return this.foreignName(n.str, n.pos) ?? this.fail("name", "Cannot find name '" + n.str + "'", n.pos);
  }

  private reckoned(n: Node, b: Binding, expected: Type | null, isOperand: boolean, astray: Target | null): Val {
    const val = this.lax(this.reference(b, n.pos), b.unseen);
    if (val.unseen === null) return val;
    val.isRemote = b.isRemote;
    val.isSure = b.isSure;
    if (astray !== null) return this.unlessAstray(val, astray);
    if (isOperand) return val;
    if (b.isSure || n.has(MAY_MISS) || expected?.kind === TK.Any || (expected?.has(TK.F64) === true && this.ts.guesses!.stage !== Stage.Look) || expected?.has(TK.Undef) === true) return this.orNaN(n);
    val.told = this.subtract(val.type, val.unseen);
    return this.asMeant(val);
  }

  protected unlessAstray(val: Val, astray: Target, nothing: Type = this.ts.undef): Val {
    const v = this.rvalue(val), there = this.target();
    this.branchOnType(val, nothing, astray, there);
    if (!this.start(there)) return this.value(this.singleton(this.ts.never), val.pos);
    return this.value(this.convert(v, this.subtract(v.type, nothing), How.Proven, val.pos), val.pos);
  }

  private isHole(): boolean {
    const s = this.module.scope.get("EMPTY");
    return s === undefined ? this.module.isLib : s.kind === SK.Import && s.from!.isLib && s.imported === "EMPTY";
  }

  /** `decl` is the member or the parameter of `owner` that declares `name`. */
  mustBeAccessible(owner: ClassInfo, decl: Node | null, name: string, pos: i32): void {
    if (decl === null || this.module.isLib || (this.module.isOrdinary && owner.module!.isOrdinary) || (decl.op !== T.Private && decl.op !== T.Extends)) return;
    for (let c = this.lexical; c !== null; c = decl.op === T.Private ? null : c.base) if (c.decl === owner.decl) return;
    this.fail("private", "'" + name + "' belongs to " + owner.name, pos);
  }

  self(pos: i32): Val {
    const b = this.scope.find("this");
    if (b === null) this.fail("name", "There is no 'this' here", pos);
    if (this.fn.isCtor && this.cls?.base != null && !this.cls!.isForeign && !this.dead) this.mov(this.temp(this.fn.params[0].type), this.fn.params[0], pos);
    return this.reference(b, pos);
  }

  fieldOf(obj: Val, f: Field, pos: i32): Val {
    this.mustBeAccessible(f.owner, f.decl, f.name, pos);
    if (f.isTail) {
      const cell = this.rvalue(obj);
      const ins = this.emitTo(Op.Prim, f.type, pos);
      ins.name = "tail";
      ins.ty = f.owner.type;
      ins.args.push(cell);
      return this.value(ins.dst!, pos);
    }
    const whole = this.aggregate(obj);
    if (f.isGhost && !f.isHint) this.coerceHow(this.callLib("isSpecialized", [], pos), this.ts.yes, How.Cast);
    const val = this.inside(obj, this.fieldPlace(whole, f), pos);
    const isSetHere = !f.isGhost && this.fn.isCtor && whole.base === this.fn.params[0] && whole.projs.length === 0 && f.owner === this.cls;
    if (val.place === null) (val.nowhere = this.fieldPlace(whole, f)), this.mustBeThere(obj);
    val.told = f.meant;
    if ((val.place === null || this.module.isOrdinary) && !this.isTarget) this.touchField(whole, f, false, pos);
    if (f.owner.isTuple || f.owner.isGuessed || (f.owner.sym === null && f.owner.isValue)) val.tuple = f.owner.type;
    if (f.readonly && !isSetHere && !(f.owner.isTuple && obj.type.cls?.isPlaced === true)) val.frozen = "Cannot assign to readonly field '" + f.name + "'";
    if (obj.key === "" || val.place === null || this.isRenamed(obj) || this.isLate(obj) || f.name.includes(".")) return val;
    val.root = obj.root;
    val.rootWrites = obj.rootWrites;
    val.deps = obj.deps.slice();
    if (!f.readonly || this.fn.isCtor) val.deps.push(val.place);
    return this.withNarrowing(val, obj.key + "." + f.name);
  }

  private inside(obj: Val, place: Place, pos: i32): Val {
    const val = this.isTarget ? this.at(place, pos) : this.within(place, pos);
    val.startsShared = place.base === obj.place?.base && (obj.startsShared || obj.binding?.shared === true);
    return val;
  }

  length(obj: Val, pos: i32): Var {
    const place = this.aggregate(obj);
    if (place.type.room > 0 && place.projs.every(s => s.kind !== PK.Index)) return this.number(place.type.room);
    const ins = this.emitTo(Op.Len, place.type.kind === TK.Fixed ? this.ts.vecLen : place.type.name === "" ? this.ts.arrayLen : this.ts.len, pos);
    ins.place = place;
    return ins.dst!;
  }

  /** The class below does not inherit it. */
  lacksPrivate(owner: ClassInfo, c: ClassInfo, name: string, isMethod: boolean, pos: i32): Val | null {
    if (!name.startsWith("#") || name.startsWith(BLOCK) || owner.decl === c.decl || !owner.module!.isOrdinary) return null;
    if (this.isTarget || this.p.guest !== null || !this.module.isUsual) this.fail("member", "'" + c.name + "' does not inherit '" + name + "'", pos);
    return this.callLib("$lacksPrivate", [this.value(this.string(isMethod ? "Cannot access static private method or accessor" : ""), pos)], pos);
  }

  private staticMember(s: Sym, name: string, expected: Type | null, pos: i32): Val {
    if (s.kind === SK.Enum) {
      const t = this.p.enumMember(s, name);
      if (t !== null) return this.value(this.singleton(t), pos);
    } else if (s.kind === SK.Module) {
      const e = this.p.exportOf(s.from!, name);
      if (e !== null) return this.foreignSymbol(e, this.p.importOf(s, name), expected, pos) ?? this.symbolValue(e, expected, pos);
    } else if (s.kind === SK.Class) {
      const c = this.p.staticsOf(s);
      if (name === "argv" && s.name === "Bun" && s.module.isLib) return this.member(this.staticVal(this.p.lib("process"), pos), name, expected, pos);
      const gets = this.moreFor(c, "static get " + name) ?? this.p.declarer(c, "static get " + name);
      if (gets !== null) return this.lacksPrivate(gets, c, name, true, pos) ?? this.asCall(this.getterAt(pos), () => this.callStatic(gets, "static get " + name, [], pos));
      const passed = this.module.isUsual ? this.moreFor(c, "static " + name + "$value") : null;
      if (passed !== null) return this.methodValue(passed, passed.members.get("static " + name + "$value")!.b!, expected, pos);
      const owner = this.moreFor(c, "static " + name) ?? this.p.declarer(c, "static " + name);
      if (owner !== null) {
        const member = owner.members.get("static " + name)!, lacks = this.lacksPrivate(owner, c, name, member.has(F.Method), pos);
        if (lacks !== null) return lacks;
        if (member.has(F.Method) && this.module.isUsual && owner.module!.isLib) return this.methodValue(owner, member.b!, expected, pos);
        if (member.has(F.Method) && (this.module.isUsual || (this.module.isOrdinary && owner.module!.isOrdinary) || !owner.module!.isLib) && !this.usesThis(member.b!)) return this.methodValue(owner, member.b!, expected, pos);
        if (member.has(F.Method)) this.fail("unsupported", "Wrap this method in a function", pos);
        this.mustBeAccessible(owner, member, name, pos);
        const g = this.staticField(owner, name, member);
        if ((g.kind === VK.Const || (g.type.isSingleton() && g.type !== this.ts.undef)) && !s.module.isLib) this.touchDeclaration(member, name, false, pos);
        const val = g.kind === VK.Const ? this.value(g, pos) : this.at(this.varPlace(g), pos);
        if (name === "exitCode" && owner.module!.isLib) return val;
        if (member.has(F.Readonly) || owner.decl !== c.decl || (owner.module!.isLib !== this.module.isLib && this.module.origin === null)) val.frozen = "Cannot assign to '" + name + "' here";
        return val;
      }
      if (name === "name" && (!s.module.isLib || this.lengthOfClass(s) >= 0)) return this.value(this.string(nameOfClass(s.node)), pos);
      if (name === "length" && this.lengthOfClass(s) >= 0) return this.value(this.number(this.lengthOfClass(s)), pos);
    }
    if (name === "default" && s.kind === SK.Module && s.from!.isLib && s.from!.seesMore) return this.staticVal(s, pos);
    if (name === "posix" && s.kind === SK.Module && s.from?.path.endsWith("/usual/node-path.ts") === true) return this.staticVal(s, pos);
    if (name === "prototype") this.p.guest?.mustNotBeOpened(s);
    if (this.p.opensClasses && this.p.guest === null && s.module.isLib && isScript(this.module.path)) return this.p.isFunctionInBun(s.name, name) ? this.callLib("$$lackedFunction", [this.value(this.string(s.name + "." + name), pos)], pos) : this.trapped("an executable has no '" + s.name + "." + name + "'", pos);
    if (name === "prototype" && s.kind === SK.Class && s.module.isUsual && this.p.guest === null) this.fail("member", "A class has to be open for its 'prototype'", pos);
    return this.missing(this.staticVal(s, pos), name, pos) ?? this.fail("member", "'" + s.name + "' has no member '" + name + "'" + this.lackedBy(s.module), pos);
  }

  /** In a guest, JavaScript has what the library lacks. */
  missing(obj: Val, name: string, pos: i32): Val | null {
    const isPlain = obj.type.sym?.module.isLib === true || obj.type.isNumber() || obj.type.kind === TK.Str || obj.type === this.p.big || this.typeofName(obj.type) === "symbol";
    return this.p.guest === null || !isPlain ? null : this.member(this.value(this.coerce(obj, this.ts.any), pos), name, null, pos);
  }

  /** The nearest class that all members of the union `u` extend and that has `name`. */
  commonBase(u: Type, name: string): ClassInfo | null {
    if (!u.members.every(m => m.kind === TK.Class)) return null;
    for (let c = u.members[0].cls; c !== null; c = c.base) {
      const base = c;
      if (!u.members.every(m => m.cls!.extendsClass(base))) continue;
      this.p.resolveClass(base);
      const has = base.field(name) !== null || this.p.declarer(base, name) !== null || this.p.declarer(base, "get " + name) !== null;
      return has ? base : null;
    }
    return null;
  }

  mustExist(obj: Val, name: string, pos: i32): void {
    if (obj.type.has(TK.Null) || obj.type.has(TK.Undef)) {
      this.fail("nullish", "Cannot use '" + name + "' of " + obj.type.toString() + ", which may be null or undefined", pos);
    }
  }

  /** `obj`, which is neither null nor undefined */
  existing(obj: Val, name: string, pos: i32): Val {
    if (!this.module.seesMore) this.mustExist(obj, name, pos);
    return obj.clo === null && (obj.type.has(TK.Null) || obj.type.has(TK.Undef)) ? this.asOwner(obj.pos, () => this.nonNull(obj, Want.Borrow)) : obj;
  }

  /** What lacks `name` is not expected, if some have it. */
  isUnexpected(m: Type, all: Type, name: string): boolean {
    const has = (t: Type): boolean => this.offers(t, name) || this.isRecord(t);
    return this.module.seesMore && !has(m) && all.members.some(has);
  }

  /** Itself, or as the list that it is */
  offers(t: Type, name: string): boolean {
    const shape = this.shapeOf(t), items = shape.kind === TK.Class ? shape.cls!.field("$items") : null;
    if (this.hasMember(t, name) || (name === "length" && (shape.elem !== null || shape.kind === TK.Str || shape.cls?.isTuple === true))) return true;
    return items !== null ? this.offers(items.type, name) : shape.cls?.isTuple === true && this.hasMember(this.ts.array(this.ts.any), name);
  }

  /** A method of the library */
  isOnLoan(t: Type, name: string): boolean {
    const c = this.shapeOf(t).cls;
    return (!isReserved(name) || (isOfSymbol(name) && !"#@".includes(name.slice(2, 3)))) && name !== "length" && name !== "constructor" && !name.includes("$") && this.isBuiltIn(this.shapeOf(t), name) && (c === null || (c.module?.isLib === true && c.field(name) === null)) && (this.offers(t, name) || (name === "push" && this.offers(t, "pop")) || (WAYS_OF_ALL.includes(name) && !isStandard(this.ownerOf(t, name), " ")));
  }

  memberOf(t: Type, name: string, pos: i32): Val {
    const first = this.ownerOf(t, name), owner = first === "Generator" && isStandard("Iterator", name) ? "Iterator" : first === "$View" && name === "toString" ? "Array" : first;
    if (WAYS_OF_ALL.includes(name) && !hasOwnWay(owner, name)) return this.callLib("$ofAllObjects", [this.value(this.string(name), pos)], pos);
    return this.callLib("$$member", [this.value(this.string(otherNameOf(owner, name)), pos), this.value(this.string(owner), pos)], pos);
  }

  lentBySome(obj: Val, usual: Val, name: string): Val {
    const varies = name === "next" && this.p.words.has("%iterators") && this.ownerOf(obj.type, name) === "Generator";
    return varies ? this.callLib("$nextIn", [this.value(this.coerce(obj, this.ts.any), obj.pos), usual], obj.pos) : usual;
  }

  ownerOf(t: Type, name: string): string {
    const shape = this.shapeOf(t), kind = this.typeofName(shape), isList = shape.elem !== null || shape.cls?.isTuple === true;
    let owner = kind !== "object" ? kind : !isList ? "" : shape.elem !== null && shape.name !== "" ? "$View" : "Array";
    for (let at = shape.cls; at !== null && owner === ""; at = at.base) {
      const isFirst = at.sym !== null && !(at.sym.name.startsWith("$") && at.base !== null);
      if (isFirst && (isStandard(at.sym!.name, name) || INHERITED.includes(name))) owner = at.sym!.name === "RegExpMatchArray" || at.sym!.name === "Indices" ? "Array" : at.sym!.name;
    }
    return owner;
  }

  protected mayBeSpelled(name: string): boolean {
    const all = this.p.passing.spelled, goesOn = (text: string): boolean => text.endsWith("^") && name.length >= text.length && name.slice(text.length - 1) < "a";
    if (all.has(name) || (all.has(name + ":") && ["keys", "entries", "getOwnPropertyNames", "%for in"].some(word => this.p.words.has(word)))) return true;
    for (let at = 1; at < name.length - 1; at++) if (name[at] < "a" && this.p.words.has("%ends " + name.slice(at))) return true;
    return [...all].some(text => (text.endsWith("*") || goesOn(text)) && name.startsWith(text.slice(0, -1)));
  }

  /** Those which the program may ask for by a name that it has put together */
  lentBy(t: Type): string[] {
    const key = t.id + " " + this.module.isLib + this.module.seesMore + this.p.words.size + " " + this.p.spelled.size;
    if (!this.p.passing.lent.has(key)) this.p.passing.lent.set(key, this.p.words.has("[]()") ? this.findLent(t) : []);
    return this.p.passing.lent.get(key)!.slice();
  }

  private findLent(t: Type): string[] {
    const heads = [...this.p.spelled].filter(text => text.endsWith("*") || text.endsWith("^"));
    const goesOn = (name: string, text: string): boolean => text.endsWith("^") && this.p.isUntyped && name.length >= text.length && name.slice(text.length - 1) < "a";
    const isKey = (name: string): boolean => this.p.isUntyped && this.p.spelled.has(name + ":") && ["keys", "entries", "getOwnPropertyNames", "%for in"].some(word => this.p.words.has(word));
    const isMeant = (name: string): boolean => isKey(name) || heads.some(text => (text.endsWith("*") || goesOn(name, text)) && name.startsWith(text.slice(0, -1)));
    const all = new Set<string>([...this.p.spelled, "@@iterator"]), c = this.methodsOf(t);
    if (this.p.words.has("Proxy()")) for (const name of [...this.p.words, "next", "return", "throw", "then", "toString", "valueOf", "toJSON"]) all.add(name);
    if (c !== null) for (const name of c.members.keys()) if (isMeant(name)) all.add(name);
    if (isKey("push")) all.add("push");
    for (let at = this.p.isUntyped ? c : null; at !== null; at = at.base) {
      for (const s of [at.sym, ...(this.p.more.get(at.sym?.name ?? "")?.slice() ?? [])]) for (const m of s?.node.list ?? []) if (m.kind === K.Member && isMeant(m.a!.str.split("$")[0])) all.add(m.a!.str.split("$")[0]);
    }
    return [...all].filter(name => !name.includes(" ") && !name.includes("$") && this.isOnLoan(t, name) && !this.hasMember(t, "get " + name));
  }

  hasMember(t: Type, name: string): boolean {
    const c = this.methodsOf(t);
    if (c === null) return false;
    if (this.moreFor(c, name) !== null || this.moreFor(c, "get " + name) !== null) return true;
    if (c.type!.kind === this.shapeOf(t).kind) {
      this.p.resolveClass(c);
      if (c.field(name) !== null || c.field("get " + name) !== null) return true;
    }
    return this.p.declarer(c, name) !== null || this.p.declarer(c, "get " + name) !== null;
  }

  takesProperties(t: Type): boolean {
    return this.module.seesMore && this.p.guest === null && t.kind === TK.Class && this.hasMember(t, "$added");
  }

  asKey(index: Val): Val {
    return index.type.kind === TK.Any ? index : this.value(this.coerce(index, !index.type.isNumber() ? this.ts.any : this.ts.isSubtype(index.type, this.ts.int) ? this.ts.int : this.ts.f64), index.pos);
  }

  abstract leaveTypes(why: string, pos: i32): Val;

  /** `const list: any = []; list.name = ...` */
  private beganWithout(e: Node, name: string): boolean {
    const decl = e.kind !== K.Ident ? null : (this.scope.find(e.str)?.decl ?? this.p.lookup(this.module, e.str)?.node ?? null);
    let first = decl?.kind === K.Decl ? decl!.b : null;
    while (first?.kind === K.As) first = first!.a;
    if (first?.kind === K.Call && first!.a!.kind === K.Dot && ["Array", "Promise", "Buffer"].includes(first!.a!.a!.str)) first = first!.a!.a;
    const maker = first?.kind === K.Array ? "Array" : first?.kind === K.Regex ? "RegExp" : first?.kind === K.New ? first!.a!.str : first !== decl?.b && first?.kind === K.Ident ? first!.str : "";
    return (["Array", "Map", "Set", "WeakMap", "Date", "RegExp", "Promise", "Buffer", "ArrayBuffer"].includes(maker) || TYPED.includes(maker)) && this.p.lookup(this.module, maker)?.module.isUsual !== true && name !== "length" && name !== "lastIndex";
  }

  /** The first look counts: it has seen the least. */
  looksAtClasses(): void {
    const whole = this.fn.anchor ?? this.fn;
    if (whole.build !== null && !this.p.open.has(whole)) this.p.open.set(whole, this.p.stateOfClasses());
  }

  looksAtClosures(): void {
    const whole = this.fn.anchor ?? this.fn;
    if (!this.p.openToClosures.has(whole)) this.p.openToClosures.set(whole, this.p.stateOfClosures());
  }

  /** Properties may have been added to it or to its prototype: see `sides` in lib/usual/objects.ts */
  mayHaveSide(val: Val): boolean {
    return val.clo === null && this.takesSides(val.type);
  }

  takesSides(t: Type): boolean {
    if (!this.p.isUntyped || t.isNullish() || t.isView() || (this.p.isMixed && this.p.staysTyped(t))) return false;
    return t.kind === TK.Any || this.isPrimitive(t) || (t.kind === TK.Class && !t.cls!.isMeta && !this.isRecord(t) && t.cls!.sym?.name.startsWith("$Held") !== true && !this.takesProperties(t) && !this.hasMember(t, "$traps"));
  }

  private isGivenAside(obj: Val, name: string): boolean {
    const shape = this.shapeOf(obj.type);
    if (!this.isUntyped || obj.type.kind === TK.Static || obj.type.kind === TK.Any || obj.type.kind === TK.Never || obj.type.cls?.isMeta === true || this.isRecord(shape) || this.takesProperties(obj.type)) return false;
    if (shape.kind === TK.Union && !this.isErased) return !shape.members.every(m => this.shapeOf(m).cls?.module?.isLib !== true && this.shapeOf(m).cls?.field(name)?.readonly === false);
    return shape.kind === TK.Union || !((name === "length" && shape.kind === TK.Array) || this.setterFor(obj, name) || (shape.cls?.module?.isUsual === true && this.hasMember(shape, name)) || shape.cls?.field(name)?.readonly === false);
  }

  /** Its `undefined` is a hole, as long as the program has put none into a list of this kind. */
  tellsHoles(list: Type): boolean {
    return this.p.usual !== null && this.p.guest === null && (!this.p.isUntyped || this.p.isMixed) && list.kind === TK.Array && list.room === 0 && list.elem!.has(TK.Undef);
  }

  keyOfList(n: Node, list: Val): string {
    const d = n.kind === K.Ident ? (this.scope.find(n.str)?.decl ?? null) : null;
    if (d !== null) return d.kind === K.Decl && d.c !== null && d.a!.kind === K.Ident ? keyOf(this.module.path, d.pos, 1) : "";
    return list.place === null ? "" : this.p.keyOfLapse(list.place);
  }

  kindOfHoles(list: Type): Var {
    const name = (t: Type): string => (t.isNumber() ? "n" : t.kind === TK.Class || t.kind === TK.Struct ? (t.cls!.sym?.name ?? t.cls!.fields.map(f => (f.name.startsWith("@@") ? "" : f.name)).sort().join("")) : "k" + t.kind);
    let hash = 0;
    for (const each of new Set<string>((list.elem!.kind === TK.Union ? list.elem!.members.slice() : [list.elem!]).map(m => name(this.shapeOf(m))))) for (let i = 0; i < each.length; i++) hash += each.charCodeAt(i) * (i + 1);
    return this.number(1 << hash % 29);
  }

  kindOfItems(list: Type): i32 {
    const all = list.kind !== TK.Array ? [] : list.elem!.kind === TK.Union ? list.elem!.members.slice() : [list.elem!];
    return all.reduce<i32>((kind, m) => kind | (m.isNullish() ? 0 : m.isNumber() ? 1 : m.kind === TK.Str ? 2 : m.kind === TK.Bool ? 4 : m.kind === TK.Any ? 15 : 8), 0);
  }

  /** A store before the start of a list makes a property. That is noted, and who could see it traps. */
  protected maySink(left: Node, list: Type, key: Val): boolean {
    return key.type.kind === TK.Int && key.type.lo < 0 && (key.type.lo >= -1024 || left.has(MAY_SINK)) && list.kind === TK.Array && list.elem!.kind !== TK.Any && this.module.isUsual && this.p.guest === null && !this.isErased && !this.p.isFreezable(list);
  }

  protected sink(list: Type, key: Val): void {
    this.p.sunk |= this.kindOfItems(list);
    this.callLib("$sink", [this.value(this.number(this.kindOfItems(list)), key.pos), key], key.pos);
  }

  protected isStoring = false;

  /** `given` is an item, or a list with where and how many */
  noteNothing(list: Type, given: Var[], pos: i32): void {
    if (!this.tellsHoles(list) || (this.module.isLib && (this.module.path.endsWith("/sort.ts") || KEEP_HOLES.some(name => this.fn.name.endsWith(name)))) || (given.length === 1 && !given[0].type.has(TK.Undef))) return;
    const args = given.length === 1 ? [this.test(given[0], this.ts.undef, pos)] : given;
    this.callLib(given.length === 1 ? "$noteNothing" : "$noteNothings", [this.kindOfHoles(list), ...args].map(v => this.value(v, pos)), pos);
  }

  mayBeHoley(list: Type): boolean {
    return this.p.isUntyped && list.kind === TK.Array && list.elem!.kind === TK.Any;
  }

  isOpenError(t: Type): boolean {
    return this.p.opensClasses && this.isUntyped && this.takesProperties(t) && t.cls!.module!.isLib;
  }

  /** To an error, whose class does not have it */
  mayBeAdded(t: Type, name: string): boolean {
    return (this.takesProperties(t) ? !PLACES.includes(name) : this.hasMore(t) && this.p.isAdded(name)) && this.isFree(t, name);
  }

  private isFree(t: Type, name: string): boolean {
    return name !== "" && (this.takesProperties(t) || (name !== "then" && name !== "return")) && !this.hasMember(t, name) && !isReserved(name) && !name.startsWith("$") && !INHERITED.includes(name) && !this.hasMember(t, "set " + name);
  }

  canGetMore(t: Type): boolean {
    const shape = this.shapeOf(t), c = shape.cls;
    if (!this.module.seesMore || this.p.guest !== null || this.p.isUntyped || c === null || this.ts.guesses === null) return false;
    if (shape.kind === TK.Struct) return c.isGuessed || (c.sym === null && !c.isTuple && !this.p.isFunctionLike(c));
    return shape.kind === TK.Class && c.sym !== null && c.module!.isUsual && !c.isMeta && c.tail === null && !this.takesProperties(shape);
  }

  hasMore(t: Type): boolean {
    if (this.ts.guesses?.extended.size === 0 || !this.canGetMore(t)) return false;
    this.p.resolveClass(this.shapeOf(t).cls!);
    return this.shapeOf(t).cls!.field(MORE) !== null;
  }

  moreOf(obj: Val): Val {
    return this.hasMore(obj.type) ? this.fieldOf(obj, this.shapeOf(obj.type).cls!.field(MORE)!, obj.pos) : this.nothing(obj.pos);
  }

  private mayBeStored(t: Type, name: string): boolean {
    return this.mayBeAdded(t, name) || (this.canGetMore(t) && this.isFree(t, name));
  }

  isShut(obj: Val): Val {
    const c = this.shapeOf(obj.type).cls!, mark = c.field(FROZEN) ?? (this.p.words.has("freeze") ? c.field(ORDER) : null);
    return mark === null ? this.value(this.boolean(false), obj.pos) : this.callLib("$isShut", [this.fieldOf(obj, mark, obj.pos)], obj.pos);
  }

  private whereAdded(obj: Val, name: string, own: (made: Val) => Val, added: (made: Val) => Val): Val {
    if (obj.isExact || obj.type.kind !== TK.Class || obj.type.cls!.sym === null || !this.p.isRedefined(obj.type.cls!.decl!, name)) return added(obj);
    return this.asMade(this.settle(obj), made => (this.hasMember(made.type, name) ? own(made) : added(made)));
  }

  /** `taken`: the names that it inherits. `isKnown`: it has been added to another object. */
  addTo(error: Val, key: Val, val: Val, taken: string = "", isKnown: boolean = false): Val {
    const g = this.ts.guesses!, c = this.shapeOf(error.type).cls!, pos = key.pos;
    if (!this.takesProperties(error.type)) {
      if (this.p.extend(c, isKnown ? null : key.type.lit && key.type.kind === TK.Str ? key.type.str : "")) this.p.diags.push(new Diag("member", "This adds a property to a " + c.name, this.module, pos, []));
      if (!this.hasMore(error.type) || c.fields.some(f => Number(f.name) >= 0)) return this.trapped("no such field", pos);
      const at = this.fieldPlace(this.aggregate(error), c.field(MORE)!), given = this.value(this.coerce(val, this.ts.any), pos);
      this.store(at, this.coerce(this.callLib("$adding", [this.at(at, pos), this.isShut(error), key, given, this.value(this.string(taken), pos)], pos), at.type), false, pos);
      return this.nothing(pos);
    }
    g.hasNewBearers ||= !g.addsToErrors;
    g.addsToErrors = true;
    return this.callMethod(error, "$add", [key, val], key.pos);
  }

  member(obj: Val, name: string, expected: Type | null, pos: i32): Val {
    const foreign = this.foreignMember(obj, name, pos);
    if (foreign !== null) return foreign;
    if (obj.clo !== null && !this.isUntyped && (name === "prototype" || name === "toString")) this.mustBeData(obj, "This function has no '" + name + "'");
    if (obj.type.kind === TK.Static && obj.type.sym !== null && (obj.clo === null || !this.module.isUsual)) return this.staticMember(obj.type.sym, name, expected, pos);
    if (obj.type.kind === TK.Never) return obj;
    if (obj.type.cls?.isMeta === true) return this.forEachClass(obj, expected, named => (this.hasStatic(named.type.sym!, name) ? this.member(named, name, expected, pos) : this.nothing(pos)));
    if (this.isOpenError(obj.type)) return this.member(this.value(this.coerce(obj, this.ts.any), pos), name, expected, pos);
    if (this.isUntyped && obj.type.kind !== TK.Any && !this.isTarget && !this.isChanging && name !== "length" && this.p.isOverridden(name) && this.mayHaveSide(obj)) return this.member(this.value(this.coerce(obj, this.ts.any), pos), name, expected, pos);
    const maker = name === "constructor" && (this.module.isOrdinary || this.p.isUntyped) ? this.makerOf(obj, pos) : null;
    if (maker !== null) return maker;
    if (this.isLikelyField(obj, name)) return this.asLikely(obj, name, null);
    if (obj.isProbed) return this.dynamic("probe", [obj, this.value(this.string(name), pos)], pos);
    if (obj.type.kind === TK.Any && this.isUntyped) return this.callLib(name === "length" ? "$lengthOfAny" : isOfSymbol(name) ? "$readSymbol" : "$readName", [obj, this.value(this.string(name), pos)], pos);
    if (obj.type.kind === TK.Any && this.module.isLib && this.p.guest === null && name.startsWith("$")) this.fail("trusted", "'" + name + "' cannot be read from what is unknown", pos);
    if (obj.type.kind === TK.Any) return this.dynamic(this.p.isUntyped && isOfSymbol(name) ? "bySymbol" : "get", [obj, this.value(this.string(name), pos)], pos);
    const t = this.shapeOf(obj.type);
    if (isOfSymbol(name) && this.isOpenRecord(t)) return this.callMethod(obj, "$bySymbol", [this.value(this.string(name), pos)], pos);
    if (this.isRecord(t) && (!this.module.isLib || !(this.hasMember(t, name) || name.startsWith("$")))) return this.element(obj, this.value(this.string(name), pos), pos);
    if (!this.isTarget && this.mayBeAdded(obj.type, name)) {
      const own = (made: Val): Val => this.value(this.coerce(this.member(made, name, null, pos), this.ts.any), pos);
      return this.whereAdded(obj, name, own, made => (this.hasMore(made.type) ? this.callLib("$addedIn", [this.moreOf(made), this.value(this.string(name), pos)], pos) : this.callMethod(made, "$added", [this.value(this.string(name), pos)], pos)));
    }
    if (this.isErased && !this.isTarget && !this.isChanging && obj.clo === null && (t.kind === TK.Union ? t.members.some(m => !m.isNullish() && this.lacks(m, name, pos)) : (this.mayHaveSide(obj) || t.elem !== null) && this.lacks(t, name, pos))) return this.p.blame(obj.type), this.member(this.value(this.coerce(obj, this.ts.any), pos), name, expected, pos);
    if ((obj.isLoose || (this.module.isUsual && this.p.guest === null)) && !obj.isExact && !this.isTarget && t.kind === TK.Class && (t.cls!.module?.isOrdinary === true || this.p.hasMore(t.cls!)) && !this.hasMember(t, name) && !INHERITED.includes(name) && this.p.isRedefined(t.cls!.decl!, name)) {
      return this.asMade(obj, made => (this.hasMember(made.type, name) ? this.member(made, name, expected, pos) : this.nothing(pos)));
    }
    if ((obj.isLoose || (this.module.isOrdinary && t.kind === TK.Struct && t.cls!.sym === null && !t.cls!.isTuple)) && obj.clo === null && t.kind !== TK.Union && !this.isTarget && this.lacks(t, name, pos)) return this.isUntyped && !this.isErased && t.kind !== TK.Struct && this.mayHaveSide(obj) ? this.fail("erased", "This may have been put on it", pos) : this.absent(pos);
    if (obj.isLoose && t.kind === TK.Union && t === obj.type && t.members.some(m => this.lacks(m, name, pos))) {
      const there = this.existing(obj, name, pos);
      there.isLoose = true;
      if (there.type.kind !== TK.Union) return this.member(there, name, expected, pos);
      return this.perMember(there, Want.Borrow, m => (!this.mayBeAdded(m.type, name) && this.lacks(m.type, name, pos) ? this.nothing(pos) : this.member(m, name, expected, pos)));
    }
    if (t.kind === TK.Union) {
      const there = this.existing(obj, name, pos);
      if (there !== obj) return this.member(there, name, expected, pos);
      if (t.members.every(m => m.kind === TK.Str)) return this.member(this.value(this.coerce(obj, this.ts.str), pos), name, expected, pos);
      const base = this.commonBase(t, name);
      if (base !== null) return this.member(this.value(this.coerce(obj, base.type!), pos), name, expected, pos);
      const whole = t === obj.type ? obj : this.at(this.aggregate(obj), pos);
      const isOptional = t.members.some(m => this.isRecord(m)) || t.members.some(m => m.cls?.isPlaced === true && this.hasMember(m, name) && this.shapeOf(m).cls?.field(name)?.optional === true);
      return this.perMember(whole, Want.Borrow, m => (this.hasMore(m.type) && this.mayBeAdded(m.type, name) ? this.member(m, name, expected, pos) : isOptional && !this.isRecord(m.type) && !this.hasMember(m.type, name) && !this.hasMember(m.type, "get " + name) && (name !== "length" || this.shapeOf(m.type).elem === null) && !this.tellsOf(m.type, name, true, pos) ? this.nothing(pos) : this.isUnexpected(m.type, t, name) ? (this.isBeingTakenApart && this.lacks(m.type, name, pos) ? this.nothing(pos) : this.trapped("no such member", pos)) : this.member(m, name, expected, pos)));
    }
    if (name === "length" && t.elem !== null && t.name !== "Window") return this.value(this.length(obj, pos), pos);
    if (t.kind === TK.Class || t.kind === TK.Struct || t.kind === TK.Str) {
      const c = t.cls!;
      this.p.resolveClass(c);
      if (name === "bytes" && c.cpu >= 0) return this.value(this.number(c.targs[0].lo / 8), pos);
      if (name === "length" && (c.isTuple || t.lit)) {
        this.mustBeThere(obj);
        const val = this.value(this.number(t.lit ? t.str.length : c.fields.length), pos);
        val.frozen = "Cannot assign to 'length'";
        return val;
      }
      const f = c.field(name), items = c.field("$items");
      if (f?.optional === true && c.sym === null && INHERITED.includes(name)) this.fail("unsupported", "Every object has '" + name + "'", pos);
      const isUnknown = f !== null && this.module.isUsual && !this.module.isLib && this.isUnknownToJs(t, f.owner, name);
      if (isUnknown && !this.isUntyped) this.fail("member", "'" + name + "' belongs to the library", pos);
      if (isUnknown || (name.startsWith("$") && this.isUntyped && f?.owner.sym?.module.isLib === true)) return this.member(this.value(this.coerce(obj, this.ts.any), pos), name, expected, pos);
      if (name.startsWith("$") && !this.module.isLib && f?.owner.sym?.module.isLib === true) this.fail("trusted", "'" + name + "' belongs to the library", pos);
      if (name === "message" && f?.owner.sym === this.p.lib("Error") && this.ts.guesses?.hasNoMessage === true && !this.isChanging) return this.callLib("$known", [this.fieldOf(obj, f!, pos)], pos);
      if (f !== null) return !this.isTarget && !this.isChanging && this.p.isSetSoon(f) ? this.asMeant(this.fieldOf(obj, f, pos)) : this.fieldOf(obj, f, pos);
      if (c.field("get " + name) !== null) return this.asCall(this.getterAt(pos), () => this.callMethod(obj, "get " + name, [], pos));
      if (items !== null && name === "length") return this.member(this.fieldOf(obj, items, pos), name, expected, pos);
    }
    const isLate = name === "name" && (obj.clo !== null || t.kind === TK.Fn) && !this.module.isLib && this.p.words.has("%by unknown key");
    if (isLate && !this.isUntyped) this.fail("unsupported", "What this function is called may not be known", pos);
    if (this.module.isUsual && this.p.guest === null && (name === "name" || name === "length") && (obj.clo !== null || t.kind === TK.Fn) && !(this.isUntyped && (isLate || this.p.words.has("%redefines")))) return this.callLib(name === "name" ? "$nameIn" : "$lengthIn", [obj], pos);
    if (this.isUntyped && (obj.clo !== null || t.kind === TK.Fn)) return this.member(this.value(this.coerce(obj, this.ts.any), pos), name, expected, pos);
    const methods = this.methodsOf(t);
    if (methods !== null && (this.moreFor(methods, "get " + name) ?? this.p.declarer(methods, "get " + name)) !== null) return this.asCall(this.getterAt(pos), () => this.callMethod(obj, "get " + name, [], pos));
    const owner = t.kind === TK.Class && t === obj.type && (this.module.isOrdinary || this.p.isUntyped) && this.p.guest === null && name !== "constructor" ? this.p.declarer(t.cls!, name) : null;
    if (owner?.module!.isOrdinary === true) return this.methodRead(obj, owner!, name, this.isTarget, expected, pos);
    if (this.module.isUsual && t.isNullish()) return this.trapped("null or undefined", pos);
    if (this.module.isUsual && (t.kind === TK.Typed || t.kind === TK.Slice) && t.name.endsWith("Array") && name === "BYTES_PER_ELEMENT") return this.value(this.number(sizeOfItems(t.name)), pos);
    if (this.module.isUsual && t.kind !== TK.Array && t.elem !== null && name === "byteLength") return this.callLib("$byteLength", [obj], pos);
    if (this.module.isUsual && this.p.guest !== null && (this.isPrimitive(t) || t.elem !== null || obj.clo !== null || t.kind === TK.Fn || (t.cls?.module?.isLib === true && !t.cls!.isTuple) || name === "constructor" || (t.kind === TK.Class && this.p.declarer(t.cls!, name) !== null))) {
      this.p.blame(obj.type);
      return this.member(this.value(this.coerce(obj, this.ts.any), pos), name, expected, pos);
    }
    if (this.p.isUntyped && this.module.seesMore && !this.isTarget && this.isOnLoan(t, name)) return this.lentBySome(obj, this.memberOf(t, name, pos), name);
    if (this.isErased) this.p.blame(obj.type);
    if (this.isErased && !this.isTarget) return isIndex(name) ? this.dynamic("get", [this.value(this.coerce(obj, this.ts.any), pos), this.value(this.string(name), pos)], pos) : this.member(this.value(this.coerce(obj, this.ts.any), pos), name, expected, pos);
    this.mustExist(obj, name, pos);
    if (this.module.isOrdinary && !(Number(name) >= 0)) this.p.useAsList(t);
    const lacks = this.p.isOwnClass(t.cls) && this.p.declarer(t.cls!, name) !== null ? " has a method, but no field '" : " has no field '";
    this.fail("member", this.p.because(obj.type.toString() + lacks + name + "'" + this.lackedBy(t.cls?.module, t.cls), obj.type), pos);
  }

  /** Streams only have these methods in the programs that use them, or they would be in the way of what is called on `unknown`. */
  private mayOperate(t: Type, name: string, pos: i32): void {
    const g = this.ts.guesses;
    if (g === null || !this.p.words.has("streams()") || this.p.words.has(OPERATES) || ![t, ...t.members].some(m => this.p.isStream(m.cls) && !this.hasMember(m, name))) return;
    g.hasNewBearers ||= g.outgrown.size < g.outgrown.add(OPERATES).size;
    this.fail("member", "This stream has more methods", pos);
  }

  /** The modules for programs without types have more. */
  protected lackedBy(m: Module | null | undefined, c: ClassInfo | null = null): string {
    const isOfNode = (m?.isLib === true && (m!.path.includes("/usual/node-") || m!.path.includes("/usual/fs-") || m!.path.endsWith("/usual/streams.ts"))) || this.p.isStream(c);
    return isOfNode && this.module.isUsual && !this.module.isLib && !this.p.opensClasses && this.p.guest === null ? WITH_TYPES : "";
  }

  private looksAtGetter = false;

  private getterAt(pos: i32): Node {
    const call = new Node(K.Call, pos);
    if (this.looksAtGetter) this.looked = call;
    return call;
  }

  private isBeingTakenApart = false;

  private arePlain(t: Type): boolean {
    return t.kind === TK.Union && t.members.every(m => this.shapeOf(m).kind === TK.Struct && this.shapeOf(m).cls!.sym === null);
  }

  /** For a name in a pattern */
  protected memberOrNothing(obj: Val, name: string, pos: i32): Val {
    const shape = this.shapeOf(obj.type);
    if (!this.module.isUsual || this.p.guest !== null || !this.arePlain(shape) || shape.members.every(m => this.hasMember(m, name))) return this.member(obj, name, null, pos);
    const isWritten = shape.members.some(m => this.shapeOf(m).cls!.field(name)?.type.has(TK.Undef) === true);
    this.isBeingTakenApart = true;
    const val = this.member(obj, name, null, pos);
    this.isBeingTakenApart = false;
    return isWritten ? val : this.lax(val, this.ts.undef);
  }

  private absent(pos: i32): Val {
    const val = this.nothing(pos);
    val.isAbsent = this.module.isUsual && this.p.guest === null;
    return val;
  }

  asCall(n: Node, call: () => Val): Val {
    const outer = this.calling;
    this.calling = n;
    const result = call();
    this.calling = outer;
    return result;
  }

  protected takesText(match: Val, key: Val): boolean {
    return this.module.isUsual && this.p.guest === null && !this.isTarget && (key.type.kind === TK.Any || (key.type.has(TK.Str) && !this.areNames(key.type))) && this.shapeOf(match.type.cls?.field("$items")?.type ?? this.ts.never).kind === TK.Array;
  }

  private isListInDisguise(n: Node): boolean {
    if (this.module.open.get(n) === "any") return this.isListOfAnyKind(this.typeOfOwner(n));
    if (n.kind !== K.As || !this.module.isUsual) return false;
    return n.has(IS_TOLD) ? this.isListInDisguise(n.a!) : (isRef(n.b, "Record") || n.b?.kind === K.TObject) && !this.waitsForType(n.a!) && this.isListOfAnyKind(this.typeOfOwner(n.a!));
  }

  private isListOfAnyKind(t: Type): boolean {
    return this.shapeOf(t).kind === TK.Array || t.kind === TK.Str || this.isTypedList(t);
  }

  protected areNames(key: Type): boolean {
    return this.module.isUsual && this.p.guest === null && [key, ...key.members].every(m => m.kind === TK.Union || (m.kind === TK.Str && m.lit && !isIndex(m.str)));
  }

  element(obj: Val, index: Val, pos: i32, isInside: boolean = false): Val {
    this.doubtIfInherited(obj, index);
    if (obj.type.kind === TK.Any && this.isUntyped && (index.type.isNumber() || index.type.kind === TK.Any)) return this.callLib("$readItem", [obj, this.asKey(index)], pos);
    if (obj.type.kind === TK.Any || this.isForeign(obj.type)) return this.dynamic("get", [obj, index], pos);
    const t = this.shapeOf(obj.type);
    if (t.kind === TK.Class) this.p.resolveClass(t.cls!);
    const isName = index.type.lit && index.type.kind === TK.Str, isOdd = this.isPrimitive(t) ? t.kind !== TK.Str || !index.type.isNumber() : obj.clo !== null || t.kind === TK.Fn || t.kind === TK.Union || (t.cls?.isTuple === true && !index.type.isSingleton());
    if ((this.isErased || (this.isUntyped && this.isPrimitive(t))) && !this.isTarget && !isInside && !isName && isOdd) return this.element(this.value(this.coerce(obj, this.ts.any), pos), index, pos);
    if (index.type.kind === TK.Union && this.areNames(index.type) && !this.isTarget && !this.isRecord(t) && (t.elem !== null || t.kind === TK.Str || (t.cls?.sym != null && t.cls!.module?.isLib === true))) {
      const held = this.settle(this.lend(obj));
      return this.perMember(index, Want.Borrow, m => this.element(held, m, pos));
    }
    const items = t.kind === TK.Class && !(index.type.lit && index.type.kind === TK.Str) ? t.cls!.field("$items") : null;
    if (items !== null && this.isUntyped && !this.module.isLib && !this.isTarget && !index.type.isNumber()) return this.element(this.value(this.coerce(obj, this.ts.any), pos), index, pos);
    if (t.kind === TK.Class && this.takesText(obj, index)) return this.callLib("$partOfMatch", [obj, index, this.value(this.boolean(this.mayHaveSide(obj)), pos)], pos);
    if (items !== null && this.shapeOf(items.type).kind !== TK.Array) return this.element(this.fieldOf(obj, items, pos), index, pos);
    if (items !== null) return this.callMethod(this.fieldOf(obj, items, pos), "$at", [index], pos);
    const found = this.byKey(obj, index, pos);
    if (found !== null) return found;
    if (index.type.lit && isTaken(index.type.str)) this.fail("unsupported", "This key is not supported", pos);
    if (t.kind === TK.Struct && !t.cls!.isTuple && index.type.kind === TK.Int) return this.member(obj, String(index.type.lo), null, pos);
    if (index.type.kind === TK.Str && index.type.lit) return this.member(obj, index.type.str, null, pos);
    if (t.kind === TK.Struct && t.cls!.isTuple) {
      if (index.type.isSingleton()) return this.member(obj, String(index.type.lo), null, pos);
      if (this.module.isOrdinary) this.p.useAsList(t);
      this.fail("type", "The index of a tuple must be a constant", pos);
    }
    const isHoped = this.p.isLookedAt && !this.isErased && this.module.isUsual && this.p.guest === null && !(this.isTarget && t.kind === TK.Array);
    const isNamed = index.type.kind === TK.Str && this.module.isUsual && !this.isTarget, builtIn = isNamed && !this.p.isUntyped && this.p.guest === null && (t.kind === TK.Str || t.elem !== null) ? this.namesBuiltInto(t) : null;
    if (builtIn !== null && (t.kind === TK.Str || (obj.isLoose && t.elem !== null && this.isPrimitive(t.elem)))) return this.callLib("$itemOfAny", [obj, index], pos);
    if (t.kind === TK.Str && this.module.isUsual && this.p.guest === null && index.type.kind === TK.Union && index.type.has(TK.Str)) {
      const text = this.settle(obj);
      return this.perMember(index, Want.Borrow, m => (m.type.kind === TK.Str || m.type.isNumber() ? this.element(text, m, pos) : this.nothing(pos)));
    }
    if (t.kind === TK.Str) return this.isErased && !isInside ? this.callLib("$itemOfAny", [obj, index], pos) : this.callMethod(obj, "$index", [isHoped && index.type.kind === TK.F64 ? this.value(this.hoping(index), pos) : index], pos);
    if (t.kind === TK.Union) {
      const there = this.existing(obj, "[]", pos), at = this.settle(index);
      return there !== obj ? this.element(there, at, pos) : this.perMember(obj, Want.Borrow, m => this.element(m, at, pos));
    }
    if (t.kind === TK.Never) return obj;
    if ((t.isNumber() || t.kind === TK.Bool) && this.module.isUsual && this.p.guest === null) return this.dynamic("get", [this.value(this.coerce(obj, this.ts.any), pos), index], pos);
    if (t.elem === null || (t.name === "Window" && !this.module.isLib)) this.fail("type", this.p.because("Cannot index " + obj.type.toString(), obj.type), pos);
    if (this.isUntyped && t.elem.kind === TK.Any && !this.isTarget && !isInside && (index.type.kind !== TK.Int || index.type.lo < 0) && this.mayHaveSide(obj)) return this.callLib("$readList", [obj, this.asKey(index)], pos);
    if (this.isUntyped && t.elem.kind === TK.Any && !this.isTarget && !isInside) return this.callMethod(obj, "$atKey", [index], pos);
    if (isNamed) return this.callLib("$itemByName", [obj, index, this.value(this.string(builtIn ?? ""), pos)], pos);
    if (this.module.isUsual && this.p.guest === null && index.type.kind === TK.Union && index.type.has(TK.Str) && !this.isTarget) {
      const list = this.settle(this.lend(obj));
      return this.perMember(index, Want.Borrow, m => (m.type.kind === TK.Str || m.type.isNumber() ? this.element(list, m, pos) : this.trapped("no such member", pos)));
    }
    const i = index.type.kind === TK.Int ? this.rvalue(index) : isHoped ? this.hoping(index) : this.coerce(index, this.ts.int);
    if (t.elem.kind === TK.Never && !this.isTarget && this.p.usual !== null) return this.trapped("index out of bounds", pos);
    const whole = this.aggregate(obj);
    const place = whole.extend(new Proj(PK.Index, null, i, whole.type, t.elem));
    place.projs[place.projs.length - 1].isTried = this.isTrying;
    place.projs[place.projs.length - 1].isHoped = isHoped;
    if (this.mayBeHoley(t) && !this.isTarget) return this.callLib("$filled", [this.inside(obj, place, pos)], pos);
    if (t.elem.isSingleton()) this.emitTo(Op.Load, t.elem, pos).place = place;
    const val = this.inside(obj, place, pos);
    if (this.isPut(val)) val.frozen = "This element stays where it is";
    return val;
  }

  /** `val`, after leaving the chain if it is null or undefined. */
  present(val: Val): Val {
    const rest = this.ts.nonNullish(val.type);
    if (rest === val.type && rest.kind !== TK.Any) return val;
    const v = this.rvalue(val);
    const go = this.target();
    this.branchOnType(val, this.ts.union2(this.ts.nul, this.ts.undef), this.nil!, go);
    if (!this.start(go)) return this.value(this.singleton(this.ts.never), val.pos);
    if (val.key !== "" && val.place !== null) {
      // What has gone stale there is an earlier test. This one can go stale on its own account.
      if (this.stalePos === val.pos) val.pos++;
      val.bornIn = this.cur;
      val.bornAfter = this.cur.ins.at(-1) ?? null;
      return this.withNarrowing(val, val.key);
    }
    if (val.place === null && this.ts.isLinear(val.type)) {
      const owned = this.at(this.varPlace(val.v!), val.pos);
      owned.type = rest;
      return owned;
    }
    return this.value(this.convert(v, this.ts.nonNullish(v.type), How.Proven, val.pos), val.pos);
  }

  reflectsOn(t: Type, name: string, pos: i32): void {
    const error = this.p.classOf(this.p.lib("Error"), []).cls!, g = this.ts.guesses!;
    if (name.startsWith("define") && !g.addsToErrors) g.addsToErrors = g.hasNewBearers = true;
    for (const m of t.kind === TK.Union ? t.members.slice() : [t]) {
      const c = this.shapeOf(m).cls, isError = c !== null && c.extendsClass(error), isClass = c?.isMeta === true || (m.kind === TK.Static && m.sym?.kind === SK.Class && m.sym!.module.isUsual);
      if (this.p.mixesOpen) this.p.leaks(m.kind === TK.Static ? m.sym : c?.isMeta === true ? c!.meta : name.startsWith("getOwn") ? null : (c?.sym ?? null));
      else if (m.kind === TK.Any) this.p.asksTooMuch(name === "getOwnPropertyNames" || name === "getOwnPropertyDescriptors" ? 2 : 1, this.module, pos);
      else if (isError || isClass || (this.p.isOwnClass(c) && !name.startsWith("getOwn"))) this.p.asksTooMuch(0, this.module, pos);
    }
  }

  private readonly heads = new Set<Node>();

  noteHead(n: Node): void {
    if (n.kind === K.As || n.kind === K.NonNull) this.noteHead(n.a!);
    else if (n.kind === K.New) this.heads.add(n);
  }

  spokenNew(n: Node): string {
    const text = this.spoken(n);
    return text !== "" && n.list.length === 0 && this.heads.has(n) ? text + "()" : text;
  }

  object(n: Node): Val {
    this.noteHead(n.a!);
    if (n.str === "__proto__" && n.kind === K.Dot && this.isUntyped) this.reflectsOn(this.typeOf(n.a!), "getPrototypeOf", n.pos);
    const table = this.isErased && n.kind === K.Dot && n !== this.assigned2 && n.a!.kind === K.Ident && this.scope.find(n.a!.str) === null ? this.p.lookup(this.module, n.a!.str) : null;
    if (table?.kind === SK.Enum && this.p.enumMember(table!, n.str) !== null) return this.symbolValue(table!, null, n.a!.pos, true);
    const isAssigned = n === this.assigned2, whole = isAssigned && this.unused?.a === n && this.unused!.kind === K.Assign && this.unused!.op === T.Assign ? this.unused : n;
    const isWatched = !n.has(F.Optional) && this.isWatched() && (n.kind === K.Dot || ((n.a!.kind !== K.Index || this.p.isUntyped || this.tried > 0) && this.isCalm(n.b!))) && (whole === n || this.isCalm(whole!.b!)) && (n.a!.kind !== K.This || this.p.isUntyped);
    if (!isWatched && !n.has(F.Optional) && this.isWatched()) this.putOff.set(n, isAssigned && whole === n ? this.spokenDeletion(n) : this.spokenAccess(whole!));
    if (isWatched && !this.isPeek(n)) this.canDoWithout(n.a!, Lack.Look);
    const given = this.isPeek(n) ? this.loose(this.expr(n.a!.a!, null, Want.Borrow), n.a!, n.has(MAY_MISS) || (isWatched && !this.ts.guesses!.isTimid)) : this.itemClaimed(n) !== null ? this.value(this.coerce(this.expr(n.a!.a!, null, Want.Borrow), this.ts.any), n.pos) : this.asOwner(n.pos, () => this.expr(n.a!, null, Want.Borrow));
    const obj = isWatched ? this.orThrow(given, "$notObject", [isAssigned && whole === n ? this.spokenDeletion(n) : this.spokenAccess(whole!)]) : n.has(F.Optional) ? given : this.stillTold(given);
    if (n.kind === K.Dot && [given.type, ...given.type.members].some(t => t.kind !== TK.Any && !this.isForeign(t) && (t.cls?.module ?? t.sym?.module)?.isUsual !== true)) this.doesAlone(n.str, n.pos);
    if (isAssigned && whole === n) this.accessed.delete(n.pos);
    else if (this.p.guest !== null) this.accessed.set(n.pos, whole!);
    const isBelow = obj.told !== null && n.kind === K.Dot && !this.hasMember(this.ts.nonNullish(obj.type), n.str) && !(n.str === "length" && this.ts.nonNullish(obj.type) === this.ts.str && this.p.guest === null);
    if (isBelow && n.has(MAY_MISS | F.Optional)) obj.isLoose = true;
    const there = this.bearerOf(n, n.has(F.Optional) ? this.present(obj) : isBelow && !obj.isLoose ? this.asMeant(obj) : obj);
    if (n.kind === K.Dot && there.type.kind === TK.Any && this.module.isUsual && this.p.guest === null && !this.isAside) there.likely = this.classSaidOf(n.a!);
    if (n.kind === K.Dot && this.module.isUsual && OF_READABLES.includes(n.str)) this.mayOperate(there.likely ?? there.type, n.str, n.pos);
    if (n.kind === K.Dot && this.module.isUsual && n.str === "eventNames" && this.p.guest === null && [there.likely ?? there.type, ...there.type.members].some(m => this.p.isStream(m.cls))) this.fail("member", "A stream does not know the names of its events" + WITH_TYPES, n.pos);
    there.isProbed = n.has(IS_PROBE) && there.type.kind === TK.Any && this.module.isUsual && this.p.guest === null && !this.p.isUntyped;
    if (n.kind === K.Dot && there.type.kind === TK.Union && this.module.isUsual && (n.has(MAY_MISS) || this.isDeclaredOptional(obj, n.str))) there.isLoose = true;
    if (n.str.startsWith("@@@") && !this.isUntyped && [there.type, ...there.type.members].some(t => t.kind === TK.Any || this.isRecord(t))) this.fail("unsupported", "This key is not supported", n.pos);
    if (!this.watched.has(n)) return there;
    const held = there.clo !== null || there.type.kind === TK.Static ? there : this.settle(this.lend(there));
    held.isLoose = there.isLoose;
    held.isProbed = there.isProbed;
    this.watched.set(n, held);
    return held;
  }

  /** It has to be there, but need not yet be of the class that it is said to be. */
  private stillTold(val: Val): Val {
    if (val.told?.kind !== TK.Class || val.type.kind !== TK.Union || this.ts.nonNullish(val.type).kind !== TK.Class || !this.module.isUsual || this.p.guest !== null) return val;
    const there = this.checkedPart(val, this.ts.nonNullish(val.type), Want.Borrow);
    there.told = val.told;
    return there;
  }

  /** Only objects of the class at hand have its private members. */
  private bearerOf(n: Node, val: Val): Val {
    if (n.kind !== K.Dot || !n.str.startsWith("#") || val.clo !== null || val.type.kind === TK.Static || !this.module.isUsual || this.p.guest !== null) return val;
    const memberIn = (c: Node | null | undefined): Node | undefined => c?.list.find(each => each.kind === K.Member && each.a!.str === n.str);
    const around = (): Node[] => this.p.classes.filter(c => c.module === this.module && c.decl !== null && c.decl.pos <= n.pos && n.pos < c.decl.end && memberIn(c.decl) !== undefined).map(c => c.decl!);
    const c = memberIn(this.lexical?.decl) !== undefined ? this.lexical!.decl : around().sort((a, b) => b.pos - a.pos).at(0), m = memberIn(c);
    if (m === undefined || m.has(F.Static)) return val;
    const spoken = n === this.assigned2 ? "" : this.spoken(n), text = spoken === "" ? "" : (m.has(F.Method | F.Getter | F.Setter) ? "Cannot access private method or acessor" : "Cannot access invalid private field") + " (evaluating '" + spoken + "')";
    return this.asHeirOf(val, c!, text);
  }

  /** By place, what has last been read or assigned there */
  readonly accessed = new Map<int, Node>();

  /** Somebody may replace what is built in. */
  doesAlone(name: string, pos: i32): void {
    if (!this.p.asksJs(this.module) || name.includes(" ")) return;
    if (this.p.lessons?.isReplaced(name) === true) this.fail("lesson", "'" + name + "' gets replaced", pos);
    this.p.guest!.done.add(name);
  }

  /** For the host, which has to throw what JavaScript throws */
  quoted(how: string, text: string, pos: i32): Val {
    return this.value(this.number(this.module.isUsual ? this.p.guest!.say(how, whereIs(this.module, pos), text) : 0), pos);
  }

  /** `name` is empty for a key that is computed. */
  quotedAccess(how: string, name: string, pos: i32): Val {
    const whole = this.accessed.get(pos), n = whole?.kind === K.Assign ? whole!.a! : whole;
    if (n?.kind === K.Prop) return this.quoted(how, "{" + name + "}", pos);
    const isIt = (whole?.kind === K.Assign) === (how === "s") && (n?.kind === K.Dot ? n!.str === name : n?.kind === K.Index && (name === "" || n!.b!.str === name));
    return this.quoted(how, isIt ? this.spokenAccess(whole!) : "", pos);
  }

  /** What is about to be gone through */
  withItems(val: Val, how: string, text: string, pos: i32): Val {
    if (val.type.kind !== TK.Any || !this.p.asksJs(this.module)) return val;
    const held = this.settle(val);
    this.dynamic("mustHaveItems", [held, this.quoted(how, text, pos)], pos);
    return held;
  }

  private readonly putOff = new Map<Node, string>();

  /** JavaScript tests the object of `n` after the key and the value have been computed. */
  protected late(obj: Val, n: Node): Val {
    const text = this.putOff.get(n);
    return text === undefined || obj.type.kind !== TK.Any ? obj : this.orThrow(obj, "$notObject", [text]);
  }

  /** What `=` or `delete` is about */
  private assigned2: Node | null = null;
  /** How many `try` are around that catch everything */
  tried: int = 0;

  /** Whether the program may go on if JavaScript throws here */
  isWatched(): boolean {
    return this.module.isUsual && this.p.catches() && (this.p.isUntyped ? !this.fn.name.startsWith(INVOKES) : this.tried > 0 || this.ts.guesses!.guarded.has(keyOf(this.module.path, this.fn.pos, 0)));
  }

  /** `val`, after `how` has thrown if it is null or undefined */
  orThrow(val: Val, how: string, about: string[]): Val {
    const g = this.ts.guesses!, pos = val.pos, isAny = val.type.kind === TK.Any;
    if (val.clo !== null || this.dead || !(isAny || val.type.has(TK.Null) || val.type.has(TK.Undef))) return val;
    if (about.includes("") && !g.hasNoMessage) g.hasNoMessage = g.hasNewBearers = true;
    g.isBold = true;
    const held = isAny ? this.settle(val) : val, v = this.rvalue(held), outer = this.nil, none = this.target();
    this.nil = none;
    const there = this.present(held), { cur, env, dead } = this;
    this.nil = outer;
    if (this.start(none)) {
      this.cur.cold = true;
      this.callLib(how, [this.value(this.test(v, this.ts.nul, pos), pos), ...about.map(text => this.value(this.string(text), pos))], pos);
      if (!this.dead) this.trapped("null or undefined", pos);
    }
    [this.cur, this.env, this.dead] = [cur, env, dead];
    there.isLoose = val.isLoose;
    there.told = val.told;
    return there;
  }

  /** Where what follows a `new` begins */
  private readonly madeBy = new Set<int>();

  private deleted: Node | null = null;

  private spokenDeletion(n: Node): string {
    const text = n === this.deleted ? this.spokenAccess(n) : "";
    return text === "" ? "" : "delete " + text;
  }

  private spokenAccess(n: Node): string {
    const text = this.spoken(n);
    return !this.madeBy.has(n.pos) ? text : text === "" || text.includes("(") ? "" : "new " + text;
  }

  /** As Bun's transpiler prints it, or empty if that is not sure */
  spoken(n: Node): string {
    if (this.module.path.endsWith("/usual/plain/interpreter.ts")) return "";
    const all = (parts: Node[], make: (texts: string[]) => string): string => {
      const texts = parts.map(part => this.spoken(part));
      return texts.includes("") ? "" : make(texts);
    };
    const isPlain = (s: string): boolean => [...s].every(c => c >= " " && c <= "~" && !"\"'`\\".includes(c)), isName = (s: string): boolean => s !== "" && !(s[0] <= "9") && [...s].every(c => c === "_" || (c >= "0" && c <= "9") || (c >= "a" && c <= "z") || (c >= "A" && c <= "Z"));
    let left = n.kind === K.Dot || n.kind === K.Index || n.kind === K.Call ? n.a! : n;
    while (left !== n && (left.kind === K.As || left.kind === K.NonNull)) left = left.a!;
    const head = (text: string): string => (left.kind === K.Await ? "(" + text + ")" : left.kind === K.New && left.list.length === 0 ? text + "()" : text) + (n.has(F.Optional) ? "?." : n.kind === K.Dot ? "." : "");
    if (left !== n && (left.kind === K.OptChain || left.kind === K.Array || left.kind === K.Object || left.kind === K.Template || left.kind === K.Unary || left.str === "undefined")) return "";
    const src = this.module.src, isOnOneLine = (sign: string): boolean => src.startsWith(sign, n.pos) && !src.slice(n.pos, n.end).includes("\n");
    const isPath = (e: Node): boolean => e.kind === K.Ident || e.kind === K.This || e.kind === K.Call || e.kind === K.Index || (e.kind === K.Dot && e.a!.str !== "globalThis");
    if ((n.kind === K.Call || n.kind === K.New) && [...n.list, null].some((e, i) => e?.kind !== K.Spread && src.slice((i === 0 ? n.a! : n.list[i - 1]).end, e?.pos ?? n.end).includes("..."))) return "";
    switch (n.kind) {
      case K.OptChain:
        return this.spoken(n.a!);
      case K.Await:
        return n.a!.kind === K.Binary || n.a!.kind === K.Func ? "" : all([n.a!], texts => "await " + texts[0]);
      case K.New:
        return !isPath(n.a!) ? "" : all([n.a!, ...n.list], texts => texts[0].includes("(") ? "" : "new " + texts[0] + (texts.length > 1 ? "(" + texts.slice(1).join(", ") + ")" : ""));
      case K.True:
      case K.False:
        return n.kind === K.True ? "!0" : "!1";
      case K.Ident: {
        const b = this.scope.find(n.str), s = b === null ? this.p.lookup(this.module, n.str) : null, d = b?.decl ?? (s?.module === this.module ? s!.node : null);
        if (n.str === "undefined") return "void 0";
        if (n.str.startsWith("%") && isName(n.raw) && src.startsWith(n.raw, n.pos)) return n.raw;
        if (!isName(n.str) || n.str === "Infinity" || !src.startsWith(n.str, n.pos) || s?.kind === SK.Enum || (d?.kind === K.Decl && d!.has(MAY_BE_MOVED))) return "";
        return d?.kind !== K.Decl || !d!.has(IS_MOVED) ? n.str : d!.b!.kind === K.Binary ? "" : this.spoken(d!.b!);
      }
      case K.This:
        return "this";
      case K.Null:
        return "null";
      case K.Num:
        return src[n.pos] <= "9" && n.num < 1e9 && (n.num < 1000 || n.num % 1000 !== 0) && (n.num === 0 || n.num >= 0.01) ? String(n.num) : "";
      case K.Regex:
        return "/" + n.str + "/" + n.raw;
      case K.Spread:
        return !isPath(n.a!) ? "" : all([n.a!], texts => "..." + texts[0]);
      case K.Array:
        return !isOnOneLine("[") ? "" : n.list.length === 0 ? "[]" : all(n.list.slice(), texts => "[" + texts.join(", ") + "]");
      case K.Object:
        if (!isOnOneLine("{") || n.list.some(p => p.kind !== K.Prop || p.has(F.Computed | F.Method | F.Getter | F.Setter) || p.a!.kind !== K.Ident)) return "";
        return n.list.length === 0 ? "{}" : all(n.list.map(p => p.b!), texts => "{ " + texts.map((text, i) => (text === n.list[i].a!.str ? text : n.list[i].a!.str + ": " + text)).join(", ") + " }");
      case K.Str:
        return isPlain(n.str) ? '"' + n.str + '"' : "";
      case K.As:
      case K.NonNull:
        return n.a!.kind === K.Binary ? "" : this.spoken(n.a!);
      case K.Seq:
        return n.list.at(-1)!.a?.str === LEFT ? n.list.at(-1)!.str : "";
      case K.Dot:
        if (n.a!.str === LEFT) return n.str;
        return n.a!.kind === K.Binary || n.a!.kind === K.Func || n.a!.kind <= K.BigInt || (n.a!.kind === K.Str && n.str === "length") || !isName(n.str.replace("#", "")) || !(src.endsWith(n.str, n.end) || src.endsWith(n.str + src[n.end - 2] + "]", n.end)) || (!n.has(F.Optional) && src.startsWith("?.", n.a!.end)) ? "" : all([n.a!], texts => head(texts[0]) + n.str);
      case K.Index:
        if (n.a!.kind === K.Binary || n.a!.kind <= K.Str) return "";
        return n.b!.kind === K.Str && isName(n.b!.str) ? all([n.a!], texts => head(texts[0]) + (n.has(F.Optional) ? "" : ".") + n.b!.str) : n.b!.kind === K.Str && !(Number(n.b!.str) !== Number(n.b!.str)) ? "" : all([n.a!, n.b!], texts => head(texts[0]) + "[" + texts[1] + "]");
      case K.Call:
        return n.a!.kind === K.Func ? "" : all([n.a!, ...n.list], texts => head(texts[0]) + "(" + texts.slice(1).join(", ") + ")");
      case K.ArrayPat:
        return n.list.every(e => e.kind === K.Ident) ? "[" + n.list.map(e => e.str).join(", ") + "]" : "";
      case K.Unary:
        if ((n.op === T.Bang || n.op === T.Typeof) && isPath(n.a!) && n.a!.str !== "undefined") return all([n.a!], texts => (n.op === T.Bang ? "!" : "typeof ") + texts[0]);
        return n.op === T.Minus && n.a!.kind === K.Num && n.a!.num > 0 ? all([n.a!], texts => "-" + texts[0]) : "";
      case K.Assign:
        return all([n.a!, n.b!], texts => texts.join(" = "));
      case K.Binary:
        return n.op > T.NotEqEq || [n.a!, n.b!].some(e => e.kind === K.Binary || e.kind === K.Func) || (n.a!.kind <= K.Str && n.b!.kind <= K.Str) || (n.op >= T.Lt && !isPath(n.a!) && n.a!.op !== T.Typeof) || n.a!.str === "undefined" || [n.a!, n.b!].some(e => e.op === T.Bang) ? "" : all([n.a!, n.b!], texts => texts.join(" " + OPERATORS[n.op - T.Plus] + " "));
      case K.Func: {
        const isSimple = n.has(F.Arrow) && n.has(F.ExprBody) && !n.has(F.Async) && n.list.every(p => p.a!.kind === K.Ident && p.b === null && !p.has(F.Rest) && this.scope.find(p.a!.str) === null);
        return isSimple ? all([n.a!], texts => "(" + n.list.map(p => p.a!.str).join(", ") + ") => " + texts[0]) : "";
      }
      default:
        return "";
    }
  }

  /** What `n` calls, after JavaScript's test */
  callable(f: Val, n: Node | null): Val {
    return n?.kind === K.Call && n!.a !== null && this.isWatched() && n!.list.every(e => e.kind === K.Func || this.isCalm(e)) ? this.orThrow(f, "$notFunction", [this.spoken(n!.a!), this.spoken(n!)]) : f;
  }

  /** By a parameter that has the type of what is passed */
  private isDeclaredOptional(obj: Val, name: string): boolean {
    const p = obj.binding?.decl ?? null, declared = p?.kind === K.Param && p!.c !== null && !p!.has(F.Rest) ? this.p.resolve(p!.c!, this.site) : null;
    return declared !== null && declared !== obj.type && [declared, ...declared.members].some(m => m.kind !== TK.Union && this.hasMember(m, name) && this.shapeOf(m).cls?.field(name)?.optional === true);
  }

  /** The message has the text that Bun's transpiler leaves, which puts some variables in the place of their use. */
  owner(n: Node): Val {
    const obj = this.object(n);
    if (obj.type.kind !== TK.Any || !this.module.isUsual || this.p.guest !== null || n.has(F.Optional)) return obj;
    let text = "", at = n;
    for (; at.kind === K.Dot && !at.has(F.Optional); at = at.a!.kind === K.NonNull ? at.a!.a! : at.a!) text = "." + at.str + text;
    if (at.kind !== K.This && (at.kind !== K.Ident || this.scope.find(at.str)?.decl?.kind !== K.Param || at.str.startsWith("%"))) return obj;
    const held = this.settle(obj);
    held.isProbed = obj.isProbed;
    this.callLib("$throwUnlessObject", [held, this.value(this.string((at.kind === K.This ? "this" : at.str) + text), n.pos)], n.pos);
    return held;
  }

  private hoping(index: Val): Var {
    this.isHoping = true;
    const i = this.coerce(index, this.ts.int);
    this.isHoping = false;
    return i;
  }

  /** What puts back how far the expression has come */
  protected progress(): () => void {
    const { isBeingTakenApart, isHoping, isTrying, isChanging, isStoring, isAside, isTarget, wrapping, looksAtGetter, calling, descent, nil, nowhere } = this, asked = this.asked.length;
    return () => {
      [this.nil, this.nowhere, this.asked.length] = [nil, nowhere, asked];
      [this.isBeingTakenApart, this.isHoping, this.isTrying, this.isChanging, this.isStoring, this.isAside] = [isBeingTakenApart, isHoping, isTrying, isChanging, isStoring, isAside];
      [this.isTarget, this.wrapping, this.looksAtGetter, this.calling, this.descent] = [isTarget, wrapping, looksAtGetter, calling, descent];
    };
  }

  protected forgetExpression(): void {
    this.isHoping = this.isTrying = false;
    this.isTarget = this.wrapping = this.isChanging = false;
    this.watched.clear();
  }

  /** The value of a variable without a type */
  protected lazily: Node | null = null;

  asMeant(val: Val, to: Type = val.told!): Val {
    const isText = this.module.isUsual && this.areLiterals(val.told!) && this.isUntrue(val.type, val.told!), meant = isText && this.areLiterals(to) ? to : isText && this.p.guest === null && this.ts.isSubtype(this.ts.str, to) ? this.intersect(val.type, to) : val.told!;
    if (isText) this.p.noteCast(to, val.type.lit);
    const part = this.checkedPart(val, meant, Want.Borrow);
    if (val.binding !== null && val.key !== "" && !val.binding.shared) this.assume(val.key, meant);
    return part;
  }

  /** The objects of members that are called */
  protected readonly watched = new Map<Node, Val | null>();

  private chain(n: Node, expected: Type | null, want: Want): Val {
    const outer = this.nil;
    const nil = this.target();
    this.nil = nil;
    const j = new Join();
    this.arm(j, n.a!.kind === K.Index ? this.laxly(n.a!, expected, want, Lack.Look) : this.expr(n.a!, expected, want));
    this.nil = outer;
    if (this.start(nil)) this.arm(j, this.nothing(n.pos));
    const isHidden = this.module.isUsual && this.p.guest === null && expected !== null && !expected.isUnit() && !this.ts.isSubtype(this.ts.undef, expected);
    const result = this.finish(j, isHidden ? null : expected, want, n.pos);
    result.isMissed = true;
    return result;
  }

  /** Fixes the value of an operand before the operands after it run. */
  settle(val: Val): Val {
    if (val.place === null || !this.ts.isCopy(val.type)) return val;
    const now = this.value(this.rvalue(val), val.pos);
    now.binding = val.binding;
    now.unseen = val.unseen;
    now.isRemote = val.isRemote;
    now.isClaimed = val.isClaimed;
    now.isSure = val.isSure;
    now.isOdd = val.isOdd;
    now.isNaN = val.isNaN;
    now.likely = val.likely;
    return now;
  }

  /** For an operand that has one owner and stays there: the operands after it must not put something else in its place. */
  lend(val: Val): Val {
    const place = val.place;
    const stays = place === null || this.ts.isCopy(val.type) || (place.isVar() && place.base.kind === VK.Global && place.base.own);
    return stays ? val : this.lax(this.value(this.rvalue(val), val.pos), val.unseen);
  }

  /** For an operand that is given away: it is what is in its place now, whatever the operands after it put there. */
  seize(val: Val): Val {
    const place = val.place;
    if (place === null || this.ts.isCopy(val.type)) return this.settle(val);
    if (!place.isVar()) return this.fresh(this.consume(val), val.pos);
    if (val.binding === null || !val.binding.assigned || place.type !== val.type) return val;
    const ins = this.emitTo(Op.MoveOut, place.type, val.pos);
    ins.place = place;
    return this.fresh(ins.dst!, val.pos);
  }

  /** What `...val` gives now, if it is only taken after `later` has run. */
  spreadNow(val: Val, later: Node[]): Val {
    const keeps = this.isFresh(val) || later.every(n => this.changesNothing(n));
    return keeps ? val : this.callLib("$collect", [val], val.pos);
  }

  changesNothing(n: Node): boolean {
    if (n.kind === K.Spread) return this.changesNothing(n.a!) && (!this.module.isUsual || this.shapeOf(this.typeOf(n.a!)).kind === TK.Array);
    if (n.kind === K.Binary) return this.changesNothing(n.a!) && this.changesNothing(n.b!);
    return n.kind === K.Ident || n.kind === K.Num || n.kind === K.Str;
  }

  // ── expressions ──

  operand(n: Node, to: Type): Var {
    return this.coerce(this.expr(n, to, this.ts.isCopy(to) ? Want.Borrow : Want.Own), to);
  }

  /** It stays secret if it is. */
  operandLike(n: Node, to: Type): Var {
    const val = this.ts.isCopy(to) ? this.expr(n, to, Want.Borrow) : this.seize(this.expr(n, to, Want.Own));
    return this.coerce(val, this.ts.upgraded(to, val.type));
  }

  private lenient: Node | null = null;
  /** A call for whose `NaN` 0 does */
  protected forBits: Node | null = null;
  /** And one of which the result is not computed with at once */
  protected forNaN: Node | null = null;
  private lack = Lack.Anything;
  /** Where to go if it is `NaN` for want of an operand */
  private astray: Target | null = null;
  /** The same for the arguments of a function of `Math` */
  protected astrayIn: Target | null = null;
  /** Where calls go if they give `NaN` */
  protected readonly reckonings = new Map<Node, Target>();

  /** A call whose result need not be a number */
  protected looked: Node | null = null;

  /** For the expression that comes next */
  canDoWithout(n: Node, lack: Lack, astray: Target | null = null): void {
    this.lenient = this.module.isUsual && this.p.guest === null ? n : null;
    this.lack = lack;
    this.astray = astray;
  }

  laxly(n: Node, expected: Type | null, want: Want, lack: Lack = Lack.Anything, astray: Target | null = null): Val {
    if (n.kind === K.NonNull && expected !== null && this.isUnset(n) && this.module.isUsual && this.p.guest === null) return this.placeholder(n)!;
    this.canDoWithout(n, lack, astray);
    const val = this.expr(n, expected, want);
    if (n.has(GOES_BACK) && val.unseen !== null && val.isRemote && !this.ts.nonNullish(val.type).isNumber() && expected?.has(TK.Undef) !== true) return this.seen(val);
    return val.unseen === null && expected !== null && this.lacksRoomOf(expected, val.type) ? this.remote(this.lax(val, this.ts.undef), true) : val;
  }

  lax(val: Val, unseen: Type | null): Val {
    const part = unseen === null || val.clo !== null ? this.ts.never : this.ts.filter(val.type, m => m.isNullish() && unseen.has(m.kind));
    val.unseen = part.kind === TK.Never ? null : part;
    return val;
  }

  /** Some reads have been seen to find nothing. What comes of them is not to trap. */
  get isTaught(): boolean {
    return this.p.lessons?.hasMissed === true && this.module.isUsual && this.p.guest === null;
  }

  surely(val: Val): Val {
    val.isSure = val.unseen !== null;
    val.isRemote &&= !val.isSure;
    return val;
  }

  private isHalved(n: Node): boolean {
    return n.kind === K.Index && n.has(GOES_BEYOND) && n.has(MAY_MISS) && !this.isTarget && this.ts.guesses?.halved.has(keyOf(this.module.path, n.b!.pos, 0)) === true;
  }

  private wasSeen(n: Node): boolean {
    return (this.isTaught || this.isHalved(n)) && n.kind === K.Index && ((n.has(MAY_MISS) && n.has(MAY_STRAY) && n.has(GOES_BEYOND)) || (this.ts.guesses!.roomy.size > 0 && this.p.isRoomy(this.shapeOf(this.typeOfOwner(n.a!)))));
  }

  /** As it is written */
  private mayHoldNothing(list: Node): boolean {
    const shape = this.shapeOf(this.ts.nonNullish(this.typeOf(list))), item = shape.elem ?? (this.isRecord(shape) ? shape.cls!.targs[0] : null);
    return item !== null && (item.kind === TK.Any || (item.has(TK.Undef) && !this.p.isRoomy(shape)));
  }

  /** What JavaScript makes of a number that is missing */
  asReckoned(val: Val): Val {
    return val.isSure && val.unseen !== null && this.subtract(val.type, val.unseen).isNumber() ? this.perMember(val, Want.Borrow, m => (m.type.kind === TK.Undef ? this.value(this.p.constant(this.ts.f64, NaN, ""), val.pos) : m.type.kind === TK.Null ? this.value(this.number(0), val.pos) : m)) : val;
  }

  /** Indexes that have been tested before the loop */
  protected readonly tested = new Set<Node>();

  /** Constants that have a value, likewise */
  protected readonly foundThere = new Map<string, Var>();

  protected mayStray(n: Node): boolean {
    return n.has(MAY_STRAY) && !this.tested.has(n);
  }

  protected keptBelow(v: Var, most: number, miss: Target, pos: i32): Var {
    const t = v.type, part = this.ts.range(Math.max(t.lo, 0 - most), Math.min(t.hi, most));
    if (part === t) return v;
    for (const isAbove of [false, true]) {
      if (this.dead || (isAbove ? t.hi <= most : t.lo >= 0 - most)) continue;
      const on = this.target();
      this.plainBranch(this.bin(isAbove ? B.Le : B.Ge, v, this.number(isAbove ? most : 0 - most), this.ts.bool, pos), on, miss, pos);
      this.start(on);
    }
    return this.convert(v, part, How.Proven, pos);
  }

  /** It cannot end the program. */
  private safely(op: B, a: Var | null, b: Var | null, miss: Target, pos: i32): Var | null {
    if (a === null || b === null) return null;
    if (a.type.kind === TK.F64 || b.type.kind === TK.F64) return this.bin(op === B.FloorDiv ? B.Div : op, this.asFloat(a, pos), this.asFloat(b, pos), this.ts.f64, pos);
    const x = a.type, y = b.type, most = Math.max(-x.lo, x.hi);
    const [lo, hi] = op === B.Add ? [x.lo + y.lo, x.hi + y.hi] : op === B.Sub ? [x.lo - y.hi, x.hi - y.lo] : op === B.Mul ? [leastProduct(x.lo, x.hi, y.lo, y.hi), mostProduct(x.lo, x.hi, y.lo, y.hi)] : [0 - most, most];
    if (Math.max(-lo, hi) <= (op === B.Mul ? 2 ** 62 : SAFE)) return this.intResult(op, a, b, lo, hi, pos);
    const limit = op === B.Mul ? 2 ** 31 - 1 : 2 ** 51;
    if ([x, y].some(t => t.lo > limit || t.hi < 0 - limit)) return null;
    const one = this.keptBelow(a, limit, miss, pos), other = this.keptBelow(b, limit, miss, pos);
    return one === a && other === b ? null : this.safely(op, one, other, miss, pos);
  }

  private objectBefore(n: Node, miss: Target): Val | null {
    const owner = n.kind === K.Dot || n.kind === K.Index ? this.objectBefore(n.a!, miss) : null, shape = owner === null ? null : this.shapeOf(owner.type);
    if (n.kind === K.Dot && (shape?.cls?.field(n.str) == null || shape!.kind === TK.Union) && !(n.str === "length" && shape?.elem != null)) return null;
    if (n.kind === K.Index && (shape?.kind !== TK.Array || this.typeOf(n.b!).kind !== TK.Int)) return null;
    const val = n.kind === K.Dot ? this.member(owner!, n.str, null, n.pos) : n.kind === K.Index ? this.itemOr(owner!, this.expr(n.b!, null, Want.Borrow), miss, n.pos) : this.laxly(n, null, Want.Borrow, Lack.Look);
    if (val.clo !== null || val.type.kind === TK.Any || val.type.kind === TK.Static || this.dead) return null;
    const outer = this.nil, mayLack = this.ts.nonNullish(val.type) !== val.type;
    this.nil = miss;
    const there = this.present(val);
    this.nil = outer;
    if (mayLack && !this.dead && n.kind === K.Ident && this.scope.find(n.str)?.isConst === true && this.ts.isCopy(there.type)) this.foundThere.set(n.str, this.rvalue(there));
    return this.dead ? null : there;
  }

  /** How many have been taken for 0. Below 0: they are taken for as much as they can be. */
  private masks: int = 0;

  private valueIn(written: Node, ends: Ends, counters: Map<string, Var>, miss: Target): Var | null {
    const n = written.kind === K.As || written.kind === K.NonNull ? written.a! : written;
    if (n.kind === K.Num) return this.number(n.num);
    if (n.kind === K.Ident && counters.has(n.str)) return counters.get(n.str)!;
    if (n.kind === K.Ident && ends.constants.has(n.str)) return this.valueIn(ends.constants.get(n.str)!, ends, counters, miss);
    if (isMasked(n)) return this.number(this.masks++ < 0 ? n.b!.num : 0);
    if (n.kind === K.Binary && n.op === T.Shr) {
      const a = this.valueIn(n.a!, ends, counters, miss);
      return a?.type.kind !== TK.Int || n.b!.num > 30 ? null : this.safely(B.FloorDiv, a, this.number(2 ** n.b!.num), miss, n.pos);
    }
    if (n.kind === K.Binary) return this.safely(arithmeticOf(n.op), this.valueIn(n.a!, ends, counters, miss), this.valueIn(n.b!, ends, counters, miss), miss, n.pos);
    const val = n.kind === K.Ident || n.kind === K.Dot ? this.objectBefore(n, miss) : null;
    return (val?.type.kind === TK.Int || val?.type.kind === TK.F64) && !val!.type.isRaw ? this.rvalue(val!) : null;
  }

  /** The prover forgets what a loop does not use. */
  protected readonly rooms: Var[] = [];

  /** It goes to `miss` unless those that it returns are inside in all rounds. */
  protected testEnds(ends: Ends, miss: Target): Node[] {
    const test = ends.test!, pos = test.pos, none = new Map<string, Var>(), first = new Map<string, Var>(), last = new Map<string, Var>(), found: Node[] = [], done = new Set<string>();
    for (const name of ends.steps.keys()) {
      const b = this.scope.find(name), val = b === null ? null : this.lax(this.reference(b, pos), b.unseen), now = val === null ? null : this.rvalue(val.unseen === this.ts.undef ? this.unlessAstray(val, miss) : val);
      if (now === null || (now.type.kind !== TK.Int && now.type.kind !== TK.F64)) return [];
      first.set(name, now);
    }
    const step = ends.steps.get(test.a!.str)!, from = first.get(test.a!.str)!, written = this.valueIn(test.b!, ends, none, miss);
    const limit = written?.type.kind === TK.Int && written!.type.hi > SAFE && written!.type.lo <= 0 ? this.keptBelow(written!, 2 ** 51, miss, pos) : written;
    const unless = (holds: Var): boolean => {
      const on = this.target();
      this.plainBranch(holds, on, miss, pos);
      return this.start(on);
    };
    const isBelow = (i: Var, count: Var): boolean => (i.type.kind === TK.Int ? unless(this.bin(B.Inside, i, count, this.ts.bool, pos)) : unless(this.bin(B.Ge, i, this.asFloat(this.number(0), pos), this.ts.bool, pos)) && unless(this.bin(B.Lt, i, this.asFloat(count, pos), this.ts.bool, pos)));
    const findLast = (): boolean => {
      const way = this.safely(B.Sub, step > 0 ? this.safely(B.Sub, limit, from, miss, pos) : this.safely(B.Sub, from, limit, miss, pos), this.number(test.op === T.Lt || test.op === T.Gt ? 1 : 0), miss, pos);
      const all = Math.abs(step) === 1 ? way : this.safely(B.FloorDiv, way, this.number(Math.abs(step)), miss, pos);
      if (all === null || this.dead || !isBelow(all, this.number(2147483647))) return false;
      const rounds = all.type.kind === TK.F64 ? all : this.convert(all, this.intersect(all.type, this.ts.range(0, 2147483646)), How.Proven, pos);
      for (const [name, by] of ends.steps) {
        const end = this.safely(B.Add, first.get(name)!, this.safely(B.Mul, rounds, this.number(by), miss, pos), miss, pos);
        if (end === null) return false;
        last.set(name, end);
      }
      return true;
    };
    const goesUp = step > 0 && from.type.kind === TK.Int && limit?.type.kind === TK.Int && Math.max(-limit!.type.lo, limit!.type.hi) <= SAFE, lowest = Math.max(from.type.lo, 0);
    const isIndex = ends.indexes.some(n => n.b!.kind === K.Ident && n.b!.str === test.a!.str), startsInside = goesUp && (from.type.lo >= 0 || isIndex);
    if (startsInside && from.type.lo < 0 && !unless(this.bin(B.Ge, from, this.number(0), this.ts.bool, pos))) return [];
    for (const n of ends.indexes) {
      if (done.has(spell(n))) {
        found.push(n);
        continue;
      }
      const list = this.objectBefore(n.a!, miss), shape = list === null ? null : this.shapeOf(list.type), item = shape?.elem ?? shape?.cls?.field("$items")?.type.elem ?? null;
      if (item === null || shape!.kind === TK.Str || (this.isErased && !this.isTypedList(shape!))) continue;
      const sum = startsInside ? ends.beyond(n.b!, test.a!.str) : null, base = sum?.fixed == null || (lowest + sum!.more < 0 && !sum!.isTakenOff) ? null : this.valueIn(sum!.fixed!, ends, none, miss);
      if (startsInside && n.b!.kind === K.Ident && n.b!.str === test.a!.str) {
        const isItsOwn = test.op === T.Lt && test.b!.kind === K.Dot && test.b!.str === "length" && spell(test.b!.a!) === spell(n.a!);
        if (!isItsOwn && !unless(this.bin(test.op === T.Lt ? B.Le : B.Lt, limit!, this.rvalue(this.member(list!, "length", null, pos)), this.ts.bool, pos))) return [];
      } else if (sum !== null && sum.fixed === null) {
        const end = this.safely(B.Add, limit, this.number(sum.more + (test.op === T.Lt ? 0 : 1)), miss, pos);
        if (end === null || this.dead || (lowest + sum.more < 0 && !unless(this.bin(B.Ge, from, this.number(0 - sum.more), this.ts.bool, pos))) || !unless(this.bin(B.Le, end, this.rvalue(this.member(list!, "length", null, pos)), this.ts.bool, pos))) return [];
      } else if (base?.type.kind === TK.Int) {
        const any = this.keptBelow(base!, 2 ** 51, miss, pos), count = this.rvalue(this.member(list!, "length", null, pos));
        if (this.dead || !unless(this.bin(B.Ge, any, this.number(0), this.ts.bool, pos))) return [];
        const at = this.convert(any, this.intersect(any.type, this.ts.range(0, 2 ** 51)), How.Proven, pos);
        const least = sum!.isTakenOff ? this.safely(B.Add, from, this.number(sum!.more), miss, pos) : at;
        if (least === null || this.dead || (least !== at && !unless(this.bin(B.Le, at, least, this.ts.bool, pos)))) return [];
        const room = this.safely(sum!.isTakenOff ? B.Add : B.Sub, count, at, miss, pos), end = this.safely(B.Add, limit, this.number(sum!.more + (test.op === T.Lt ? 0 : 1)), miss, pos);
        const far = end?.type.isSingleton() === true && !sum!.isTakenOff ? this.safely(B.Add, at, end, miss, pos) : null;
        if (far !== null && !unless(this.bin(B.Le, far, count, this.ts.bool, pos))) return [];
        if (room === null || end === null || this.dead || !unless(this.bin(B.Le, end, room, this.ts.bool, pos))) return [];
        this.rooms.push(room, count);
      } else if (n.has(MAY_STRAY) && !this.isErased) {
        if (last.size === 0 && !findLast()) return [];
        const both = (): (Var | null)[] => [this.valueIn(n.b!, ends, first, miss), this.valueIn(n.b!, ends, last, miss)];
        this.masks = 0;
        const places = both(), hasOneMask = this.masks === 2;
        if (this.masks > 2) continue;
        this.masks = -2;
        if (hasOneMask) places.push(...both());
        if (this.dead) return [];
        if (places.includes(null)) continue;
        const count = this.rvalue(this.member(list!, "length", null, pos));
        if (!places.every(i => isBelow(i!, count))) return [];
      } else continue;
      done.add(spell(n));
      found.push(n);
    }
    return [...found, ...ends.others.filter(n => done.has(spell(n)))];
  }

  private vouchedFor(val: Val): Val {
    val.isRemote ||= val.unseen === null && !val.type.isNullish();
    return this.lax(val, this.ts.union2(this.ts.nul, this.ts.undef));
  }

  noteIfUntrue(val: Val, kept: Type): void {
    if (val.told !== null && this.areLiterals(kept) && this.isUntrue(val.type, kept)) this.p.noteCast(kept, true);
  }

  /** What goes into the part `i` of a list, a map, a record or a tuple, which gets room for nothing if that is likely */
  partFor(holder: Type, i: int, part: Type, val: Val): Val {
    if (val.clo === null && this.p.mayBeUntrue(val.type, part, this.module) && this.isPutOff(this.p.opensUp(holder), val.pos)) return this.value(this.temp(part), val.pos);
    this.noteIfUntrue(val, part);
    if (val.unseen === null || part.kind === TK.Any || this.ts.isSubtype(val.unseen, part)) return val;
    const isKey = i === 0 && (holder.cls?.sym === this.p.lib("Map") || holder.cls?.sym === this.p.lib("Set"));
    if (this.isLikely(val, holder.kind === TK.Array) && !(isKey && val.isRemote) && (!part.isNumber() || holder.cls?.isTuple === true || val.isSure || val.type.isNullish()) && this.p.makeRoom(holder, i, val.unseen)) this.failLater("type", "This may be " + val.unseen!.toString(), val.pos, true);
    return this.seen(val, part);
  }

  /** Or room for nothing is cheap: an address has it anyway, and only a list has many items. */
  isLikely(val: Val, isItem: boolean = false): boolean {
    if (val.unseen === null || (!val.isSure && this.ts.guesses!.isTimid) || (isItem && val.isClaimed)) return false;
    return !val.isRemote || (val.type.kind === TK.Union ? val.type.members.slice() : [val.type]).every(m => m.isNullish() || (isItem ? this.ts.owned(m).isCell() : !m.isNumber()));
  }

  /** Likewise for a property, unless all that read it would throw */
  isLikelyIn(name: string, val: Val): boolean {
    return this.isLikely(val) && (!val.isRemote || this.p.catches() || this.p.passing.handedOn.has(name) || !this.p.passing.entered.has(name));
  }

  /** An object that is written out, and on purpose is no such thing */
  private isUnlike(n: Node, type: Type): boolean {
    const shapes = n.kind === K.Object && this.module.isUsual && this.p.guest === null && n.list.length > 0 && n.list.every(p => p.kind === K.Prop && !p.has(F.Computed)) ? this.literalTypes(type).filter(t => t.kind === TK.Struct && t.cls!.sym === null) : [];
    const isPlain = (e: Node): boolean => e.kind <= K.Template || (e.kind >= K.Null && e.kind <= K.False);
    return shapes.length > 0 && !shapes.some(t => this.literalFits(n, t) && n.list.every(p => !isPlain(p.b!) || this.overlaps(this.ts.widen(this.typeOf(p.b!)), t.cls!.field(this.propName(p))!.type)));
  }

  /** Likewise a list or a record */
  private holdsOthers(n: Node, type: Type): boolean {
    const holders = (n.kind === K.Array || n.kind === K.Object) && this.module.isUsual && this.p.guest === null ? this.literalTypes(type).filter(t => (n.kind === K.Array ? t.kind === TK.Array : this.isRecord(t))) : [];
    const isOther = (e: Node): boolean => (e.kind <= K.Template || (e.kind >= K.Null && e.kind <= K.False)) && holders.every(t => !this.overlaps(this.ts.widen(this.typeOf(e)), t.elem ?? this.shapeOf(t).cls!.targs[0]));
    return holders.length > 0 && n.list.some(e => isOther(e.kind === K.Prop ? e.b! : e));
  }

  /** `null as any` and the like */
  private isUnset(n: Node): boolean {
    return n.kind === K.As || n.kind === K.NonNull ? this.isUnset(n.a!) : this.isNullishLiteral(n);
  }

  /** Its value, if it is one */
  protected placeholder(n: Node): Val | null {
    if ((n.kind !== K.As && n.kind !== K.NonNull) || !this.isUnset(n) || !this.module.isUsual || this.p.guest !== null) return null;
    const val = this.placeholder(n.a!) ?? this.expr(n.a!, null, Want.Own);
    return this.surely(this.lax(val, val.type));
  }

  /** Once it is known that it need not be an integer */
  protected asCount(given: Val, by: string): Val {
    const val = this.wholeCount(given, by);
    if (val.type.kind !== TK.Int || val.type.lo > 0 || val.type.isSingleton() || !this.module.isUsual) return val;
    const v = this.rvalue(val), same = this.emitTo(Op.Mov, v.type, val.pos);
    same.a = v;
    same.name = "count";
    return this.value(same.dst!, val.pos);
  }

  private wholeCount(val: Val, by: string): Val {
    if (!val.type.isNumber() || val.type.isRaw || !this.module.isUsual || this.p.guest !== null) return val;
    const isWatched = this.isWatched();
    if (val.type.kind !== TK.F64) return isWatched && val.type.kind === TK.Int && (val.type.lo < 0 || val.type.hi >= 2 ** 32) ? this.callLib(by, [val], val.pos) : val;
    if (this.mayHaveFraction(val) || (isWatched && this.ts.guesses?.stage !== Stage.Look)) return this.callLib(by, [val], val.pos);
    return this.countedAs(isWatched ? "counted" : by === "$lengthOfView" ? "cut" : "taken", val);
  }

  protected countedAs(how: string, val: Val): Val {
    this.countsAs = how;
    const whole = this.coerce(val, this.ts.int);
    this.countsAs = "taken";
    return this.value(whole, val.pos);
  }

  protected mayHaveFraction(val: Val): boolean {
    const g = this.ts.guesses;
    return g !== null && g.stage !== Stage.Look && val.type !== this.ts.whole && !g.taken.has(keyOf(this.module.path, this.here(val.pos), 0));
  }

  /** For a place that has the type of what is put there */
  /** More is known of it than TypeScript knows, which lets anything take its place. */
  asDeclared(n: Node, val: Val): Val {
    const name = val.type.kind === TK.Any || val.type.kind === TK.Never || this.p.isUntyped ? undefined : this.module.open.get(n.kind === K.As && n.has(IS_TOLD) ? n.a! : n);
    return name === "any" || (name !== undefined && this.site.env.get(name)?.kind === TK.Any) ? this.value(this.coerce(val, this.ts.any), val.pos) : val;
  }

  private asItComes(n: Node, want: Want, isItem: boolean = false): Val {
    const val = this.asDeclared(n, this.isUnset(n) ? this.expr(n, null, want) : this.laxly(n, null, want));
    return this.isLikely(val, isItem) ? this.withRoom(val) : this.seen(val);
  }

  /** What goes into the first part of `holder`, or tells what that is */
  protected toKeep(n: Node, holder: Type | null, part: Type | null, want: Want): Val {
    if (!this.module.isUsual || this.p.guest !== null) return this.expr(n, part, want);
    const val = this.laxly(n, part, want, part?.kind === TK.Any ? Lack.Look : Lack.Anything), waits = holder?.cls?.sym === this.p.lib("Promise") && val.type.kind === TK.Any;
    const lacksRoom = waits && part !== null && part.kind >= TK.Str && part.kind !== TK.Any && !(part.has(TK.Undef) && part.has(TK.Null)) && !this.ts.guesses!.isTimid && this.mayComeOutOfAny(n);
    if (lacksRoom && this.p.makeRoom(holder!, 0, this.ts.union2(this.ts.undef, this.ts.nul))) this.failLater("type", "This may be nothing", val.pos, true);
    return this.keptIn(waits || holder === null ? val : this.orUnseenPart(n, val, part, false), holder, part);
  }

  protected keptIn(val: Val, holder: Type | null, part: Type | null): Val {
    return part !== null && holder !== null ? this.partFor(holder, 0, part, val) : part === null && this.isLikely(val, holder?.kind === TK.Array) ? this.withRoom(val) : this.seen(val);
  }

  /** The items of `more` are added to a list of the type `into`. */
  protected pouredInto(into: Type, more: Val): Val {
    const list = this.shapeOf(into), item = this.shapeOf(more.type).elem;
    if (list.kind === TK.Array && item !== null) this.takesRoomOf(list, 0, list.elem!, item, more.pos);
    if (list.kind === TK.Array && (item ?? more.type).kind === TK.Any && list.elem!.kind > TK.Any && this.module.isUsual && this.p.guest === null) this.p.takenBack.add(list.elem!), this.p.putBack.add(list.elem!);
    return more;
  }

  protected takesRoomOf(holder: Type, i: int, part: Type, given: Type, pos: i32): void {
    if (this.lacksRoomOf(part, given) && this.p.makeRoom(holder, i, this.ts.undef)) this.failLater("type", "This may be undefined", pos, true);
  }

  /** `given` has got room for nothing, and `part` has none */
  protected lacksRoomOf(part: Type, given: Type): boolean {
    if (!this.module.isUsual || this.p.guest !== null || !given.has(TK.Undef) || part.has(TK.Undef) || !this.p.missed.has(this.ts.owned(given))) return false;
    return !this.ts.guesses!.isTimid && part.kind !== TK.Any && part.kind !== TK.Never && !part.isNumber();
  }

  private getsFromRoomy(n: Node): boolean {
    return n.kind === K.Call && n.a!.kind === K.Dot && n.a!.str === "get" && this.module.isUsual && this.p.guest === null && this.ts.guesses!.roomy.size > 0 && this.isCalm(n.a!.a!) && this.p.isRoomy(this.shapeOf(this.typeOfOwner(n.a!.a!)));
  }

  private withClaimsOf(items: Node[], list: Type): Type {
    const names = items.flatMap<Binding>(e => (e.kind === K.Ident ? [this.scope.find(e.str)].filter(b => b !== null && b.isClaimed && b.unseen !== null).map(b => b!) : []));
    if (names.length === 0) return list;
    const item = this.ts.union([list.elem!, ...names.map(b => b.unseen!)]);
    this.p.missed.add(item);
    return this.ts.array(item);
  }

  protected noteIfEmptied(f: Field | null, val: Val): void {
    if (f?.optional === true && val.type.has(TK.Undef) && this.module.isUsual && this.p.guest === null && !this.ts.guesses!.isTimid) this.p.passing.emptied.add(f!.name);
  }

  /** The program spells a name that every object has. */
  private givesText(n: Node): boolean {
    return this.ts.nonNullish(this.typeOf(n)) === this.ts.str;
  }

  private holdsNoText(c: ClassInfo): boolean {
    return c.fields.some(f => f.name !== ORDER && f.name !== MORE && !this.overlaps(this.ts.str, f.type));
  }

  /** `(options as any)[key] = text` */
  private doubtIfTextGetsIn(left: Node, right: Node): void {
    let inner = left.a!;
    if (inner.kind !== K.As || inner.has(IS_TOLD) || !this.module.isUsual || this.p.guest !== null || this.isErased) return;
    while (inner.kind === K.As) inner = inner.a!;
    const type = this.typeOf(inner), shape = this.shapeOf(type), isObject = (shape.kind === TK.Struct || shape.kind === TK.Class) && !this.isRecord(type) && !shape.cls!.isTuple;
    if (isObject && this.givesText(left.b!) && this.givesText(right) && (this.p.resolveClass(shape.cls!), this.holdsNoText(shape.cls!))) this.takesTextAnywhere(shape, left.pos);
  }

  protected doubtIfInherited(obj: Val, key: Val): void {
    const shape = this.shapeOf(obj.type), isText = key.type.lit ? INHERITED.includes(key.type.str) && shape.cls?.field(key.type.str) == null : key.type.kind === TK.Any || key.type.has(TK.Str);
    if (this.p.words.has("%inherited") && !["%wary", "hasOwn", "hasOwnProperty"].some(word => this.p.words.has(word)) && isText && (shape.kind === TK.Struct || shape.kind === TK.Any) && this.module.isUsual && this.p.guest === null && (!this.p.isUntyped || this.p.isMixed)) this.ts.guesses!.isSuspect = this.ts.guesses!.isUnreliable = true;
  }

  private withRoom(val: Val): Val {
    if (val.unseen === null) return val;
    this.p.missed.add(this.ts.widen(this.ts.owned(val.type)));
    this.ts.guesses!.isBold = true;
    return val;
  }

  operandFor(n: Node, holder: Type, i: int, part: Type, isSifted: boolean = false): Var {
    if (!this.module.isUsual) return this.ts.isCopy(part) ? this.operand(n, part) : this.operandLike(n, part);
    const isCopy = this.ts.isCopy(part), given = this.orUnseenPart(n, this.laxly(n, part, isCopy ? Want.Borrow : Want.Own, part.kind === TK.Any ? Lack.Look : Lack.Anything), part, holder.cls?.isTuple === true);
    if (isSifted) given.isRemote = given.isClaimed = false;
    if (given.unseen === null && n.kind === K.Index && this.p.guest === null) this.lax(given, this.ts.undef);
    const val = this.partFor(holder, i, part, given);
    return isCopy ? this.coerce(val, part) : this.coerce(this.seize(val), this.ts.upgraded(part, val.type));
  }

  /** As the type checker sees it */
  /** But for what `place` has room for */
  seen(val: Val, place?: Type): Val {
    if (val.isSure && val.unseen !== null) this.mustBeWaived(val);
    return val.unseen === null ? val : this.nonNull(val, Want.Borrow, this.subtract(val.type, val.isNaN ? val.unseen : this.ts.filter(val.unseen, m => place?.has(m.kind) !== true)));
  }

  private unlessPrepared(val: Val, isPrepared: boolean, expected: Type | null): Val {
    if (this.isTaught) return this.surely(val);
    return val.unseen === null || isPrepared || expected?.kind === TK.Any || (expected !== null && this.ts.isSubtype(val.unseen, expected)) ? val : this.seen(val, expected ?? undefined);
  }

  unlessMissing(val: Val, there: (val: Val) => Val, otherwise: () => Val): Val {
    const v = this.rvalue(val), yes = this.target(), no = this.target(), j = new Join();
    this.branchOnType(val, this.ts.undef, no, yes);
    if (this.start(yes)) this.arm(j, there(this.value(this.convert(v, this.subtract(v.type, this.ts.undef), How.Proven, val.pos), val.pos)));
    if (this.start(no)) this.arm(j, otherwise());
    return this.finish(j, null, Want.Borrow, val.pos);
  }

  /** An operand of `op` */
  private needsConverting(operand: Val): boolean {
    const t = operand.type;
    return operand.clo !== null || (t.kind !== TK.Any && t.kind !== TK.Never && !this.isPrimitive(t) && !t.isWord64() && !(t.kind === TK.Union && this.ts.nonNullish(t).isNumber()));
  }

  numeric(n: Node, hint: Type | null, op: B, astray: Target | null = null, givesDouble: boolean = false, isKey: boolean = false): Val {
    if (astray === null && op >= B.And && op <= B.UShr && n.kind !== K.Ident && (this.mayBeNaN(n) || this.givesRead(n) || this.mayPassOn(n))) return this.orNaN(n, true);
    if (astray === null && op < B.And && givesDouble && (this.mayBeNaN(n) || this.givesRead(n) || this.mayGetNothing(n) || ((n.kind === K.Index || n.kind === K.Ident) && this.mayLack(n) && this.ts.nonNullish(this.typeOf(n)).kind === TK.Int)) && !this.isErased) {
      const miss = this.target();
      return this.orStandIn(this.numeric(n, hint, op, miss), miss, false);
    }
    const isBits = op >= B.And && op <= B.UShr, isClaim = n.kind === K.As && (isRef(n.b, "number") || isRef(n.b, "any")) && !n.has(IS_TOLD) && op !== B.Add && this.module.isUsual && this.p.guest === null && !this.isErased;
    if (n.kind === K.Binary && n.op === T.Plus && op > B.Add && op < B.Lt && this.p.big === null && !isKey) this.sumsFor.set(n, isBits ? "sumForBits" : "sumForNumber");
    if (op !== B.Add && op <= B.Mod) this.away = n;
    let val = this.laxly(isClaim ? n.a! : n, hint, Want.Borrow, isBits ? Lack.Bits : op >= B.Lt ? Lack.Look : Lack.Number, isBits ? null : astray);
    this.sumsFor.delete(n);
    if (this.isErased && this.needsConverting(val)) return this.value(this.coerce(val, this.ts.any), n.pos);
    if (isClaim && op < B.Lt && val.type.kind === TK.Any) return this.counted(val);
    if (isClaim && isRef(n.b, "number") && val.type.kind === TK.Union && this.isBig(val.type)) val = this.nonNull(val, Want.Borrow, this.subtract(val.type, this.p.big!));
    if (isClaim && op < B.Lt && !isKey && (this.isMixed(val.type) || this.standsForNumbers(val.type))) return this.asNumber(val);
    if (isClaim || ((astray !== null || (isBits && this.module.isUsual && this.p.guest === null)) && val.unseen === null)) val = this.vouchedFor(val);
    const number = val.unseen === null ? this.ts.never : this.subtract(val.type, val.unseen);
    if (val.unseen === this.ts.undef && number.kind === TK.Never && astray !== null && !isBits) return this.jump(astray, n.pos), this.value(this.singleton(number), n.pos);
    if (isKey && val.unseen?.has(TK.Null) === true) return this.unlessAstray(val, astray!, this.ts.union2(this.ts.nul, this.ts.undef));
    if (val.unseen !== null && val.type.kind === TK.Null && op < B.Lt) return this.value(this.number(0), n.pos);
    if (!number.isNumber()) return val;
    if (val.unseen!.has(TK.Null)) {
      const isRemote = val.isRemote;
      val = this.lax(this.perMember(val, Want.Borrow, m => (m.type.kind === TK.Null ? this.value(this.number(0), n.pos) : m)), this.ts.undef);
      val.isRemote = isRemote;
    }
    if (val.unseen === null || (op >= B.Lt && astray === null)) return val;
    if (op <= B.Div && this.isDoubleOrNothing(val.type)) return this.callLib("$doubleIn", [val], n.pos);
    if (astray !== null && !isBits) return this.unlessAstray(val, astray);
    if (val.isRemote && !isBits && (number.kind !== TK.F64 || this.ts.guesses!.stage === Stage.Look)) return this.seen(val);
    return this.unlessMissing(val, there => there, () => this.value(isBits ? this.number(0) : this.p.constant(this.ts.f64, NaN, ""), n.pos));
  }

  private isDoubleOrNothing(t: Type): boolean {
    return t === this.ts.union2(this.ts.undef, this.ts.f64) && this.module.isUsual && this.p.guest === null && this.ts.guesses!.stage !== Stage.Look;
  }

  /** Sums that are made numbers at once */
  private readonly sumsFor = new Map<Node, string>();

  /** What `find` finds. It goes to `to` if there is nothing. */
  rarely(to: Target, isRare: boolean, find: (miss: Target) => Val, onTheWay: Node[] = []): Val {
    if (!isRare) return find(to);
    const miss = this.target(), on = this.target(), val = find(miss), leave = (): void => {
      for (const e of onTheWay) this.numeric(e, null, B.Sub, to);
      this.jump(to, val.pos);
    };
    if (miss.froms.length === 0) return val;
    if (this.dead) return this.start(miss), leave(), val;
    const held = this.settle(val);
    this.jump(on, val.pos);
    this.start(miss);
    this.cur.cold = true;
    leave();
    this.start(on);
    return held;
  }

  /** The constructor of a collection calls `set` or `add`. */
  private filledByProgram(n: Node): Val | null {
    const name = n.a!.str.endsWith("Map") ? "set" : "add";
    if (!this.isUntyped || n.a!.kind !== K.Ident || !["Map", "Set", "WeakMap", "WeakSet"].includes(n.a!.str) || n.list.length !== 1 || n.list[0].kind === K.Spread || !this.p.isOverridden(name) || this.scope.find(n.a!.str) !== null || this.p.lookup(this.module, n.a!.str)?.module.isLib !== true) return null;
    const empty = new Node(K.New, n.pos), from = this.settle(this.value(this.coerce(this.expr(n.list[0], this.ts.any, Want.Own), this.ts.any), n.pos));
    [empty.a, empty.end] = [n.a, n.end];
    return this.callLib("$fillBy", [this.value(this.coerce(this.putAway(this.construct(empty, null), null), this.ts.any), n.pos), from, this.value(this.string(name), n.pos)], n.pos);
  }

  /** What is `later` runs, whether or not `find` finds something. */
  protected ahead(later: Node[], astray: Target | null, find: (miss: Target | null) => Val): Val {
    if (astray === null || later.every(e => this.isIdle(e))) return find(astray);
    return later.some(e => e.kind === K.Spread || isOnce(e)) ? find(null) : this.rarely(astray, true, find, later);
  }

  private descent: Node | null = null;

  private countsCalls(): boolean {
    return this.p.isUntyped ? this.isWatched() && !this.fn.isEntry : this.ts.guesses?.recurring.has(keyOf(this.module.path, this.fn.pos, 0)) === true;
  }

  /** Calls end at about the depth at which they end in Bun. */
  private deeper(n: Node, expected: Type | null, want: Want, isLenient: boolean, lack: Lack): Val {
    const outer = this.descent;
    this.callLib("$deeper", [], n.pos);
    this.descent = n;
    const val = this.settle(isLenient ? this.laxly(n, expected, want, lack) : this.expr(n, expected, want));
    this.descent = outer;
    if (!this.dead) this.callLib("$back", [], n.pos);
    return val;
  }

  /** What makes up for the calls that an exception has left */
  depthNow(pos: i32): () => void {
    if (!this.p.countsDepth() || (this.p.isUntyped && !this.isWatched() && !this.module.path.startsWith(this.p.libDir + "/usual/"))) return () => {};
    const depth = this.settle(this.callLib("$depth", [], pos));
    return () => void this.callLib("$setDepth", [depth], pos);
  }

  protected orNaN(n: Node, isBits: boolean = false): Val {
    this.marked = isBits ? null : n;
    const miss = this.target();
    return this.orStandIn(this.laxly(n, null, Want.Borrow, Lack.Number, miss), miss, isBits);
  }

  private orStandIn(val: Val, miss: Target, isBits: boolean): Val {
    const j = new Join();
    if (miss.froms.length === 0) return val;
    miss.block.cold = isBits && miss.froms.every(b => b.cold);
    this.arm(j, val);
    if (this.start(miss)) this.arm(j, this.value(isBits ? this.number(0) : this.p.constant(this.ts.f64, NaN, ""), val.pos));
    const either = this.finish(j, null, Want.Borrow, val.pos);
    either.isOdd = !isBits;
    return either;
  }

  /** Whether `op` at `pos` gives a double, whatever the other operand is */
  protected isAmongDoubles(op: B, pos: i32, one: Type | null): boolean {
    return this.module.isUsual && this.p.guest === null && this.ts.guesses!.stage !== Stage.Look && ((one?.kind === TK.F64 && one !== this.ts.whole) || one?.kind === TK.F32 || this.isOnDoubles(op, pos));
  }

  private typeAtSight(n: Node): Type | null {
    return n.kind === K.Num ? (Number.isInteger(n.num) ? null : this.ts.f64) : n.kind === K.Ident ? (this.scope.find(n.str)?.type ?? null) : null;
  }

  /** For a constant that stays in its function, so that it is an integer still */
  protected orMissing(n: Node, number: Type | null = null, isExact: boolean = true): Val {
    this.marked = isExact ? n : null;
    return this.orLacking(miss => this.laxly(n, null, Want.Borrow, Lack.Number, miss), number, n.pos, this.isTaught || (this.isUnitOf(n) && !n.a!.has(LOOKS_INSIDE)));
  }

  private orLacking(find: (miss: Target) => Val, number: Type | null, pos: i32, isLikely: boolean = this.isTaught): Val {
    const miss = this.target(), j = new Join(), found = find(miss), val = found.type.kind === TK.F64 && number?.kind === TK.Int && !this.dead ? this.value(this.coerce(this.unlessNaN(found, miss), number!), pos) : found, isWhole = val.type.kind === TK.Int || (val.type.kind === TK.F64 && this.ts.guesses!.stage === Stage.Look);
    if (miss.froms.length === 0) return val;
    this.arm(j, val);
    if (this.start(miss)) this.arm(j, isWhole ? this.nothing(pos) : this.value(this.p.constant(this.ts.f64, NaN, ""), pos));
    const either = this.finish(j, isWhole && number?.kind === TK.Int ? this.ts.union2(number!, this.ts.undef) : null, Want.Borrow, pos);
    if (!isWhole) return either;
    miss.block.last().mayTrapInstead = !isLikely;
    this.lax(either, this.ts.undef).isNaN = either.isRemote = true;
    return this.isTaught ? this.surely(either) : either;
  }

  /** An index that goes astray if there is no value, whatever that would be */
  protected away: Node | null = null;

  /** An index that can do without a value if that is a number */
  protected onlyCounted: Node | null = null;

  private isOfMath(n: Node): boolean {
    return n.kind === K.Call && n.a!.kind === K.Dot && n.a!.a!.str === "Math" && n.a!.a!.kind === K.Ident && SPREAD_NAN.includes(n.a!.str) && this.scope.find("Math") === null && !this.module.scope.has("Math");
  }

  /** Nobody can tell whether it has run. */
  isCalm(n: Node): boolean {
    if (n.kind === K.Ident || n.kind === K.Num || n.kind === K.Str || n.kind === K.This) return true;
    if (n.kind === K.Dot) return !this.p.computed.has(n.str) && this.isCalm(n.a!);
    if (n.kind === K.As || n.kind === K.NonNull || (n.kind === K.Unary && (n.op === T.Minus || n.op === T.Plus))) return this.isCalm(n.a!);
    if (n.kind === K.Cond) return this.isCalm(n.a!) && this.isCalm(n.b!) && this.isCalm(n.c!);
    if (n.kind === K.Index || n.kind === K.Logical || (n.kind === K.Binary && n.op !== T.In && n.op !== T.Instanceof)) return this.isCalm(n.a!) && this.isCalm(n.b!);
    return (this.isOfMath(n) || (this.isUnitOf(n) && this.isCalm(n.a!.a!))) && n.list.every(e => this.isCalm(e));
  }

  /** Nothing comes of it but a value that is no object, so it can be left out. `coming`: the names of such values */
  isIdle(n: Node, coming: string[] = []): boolean {
    const typeOf = (e: Node): Type => this.typeMadeBy(() => this.laxly(e, null, Want.Borrow, Lack.Look));
    const isPlain = (t: Type): boolean => (t.kind === TK.Union ? t.members.every(isPlain) : t.isNumber() || t.isNullish() || t.kind === TK.Bool || t.kind === TK.Str);
    const isSure = (t: Type): boolean => t.kind !== TK.Any && !t.isNullish() && this.shapeOf(t).kind !== TK.Union;
    const isThere = (e: Node): boolean => (e.kind === K.Dot ? isThere(e.a!) : e.kind === K.This || (e.kind === K.Ident && !coming.includes(e.str))) && isSure(typeOf(e));
    const isIdle = (e: Node): boolean => {
      if (e.kind === K.Ident) return coming.includes(e.str) || isPlain(this.typeAtSight(e) ?? typeOf(e));
      if (e.kind === K.Dot) return isThere(e.a!) && isPlain(typeOf(e));
      if (e.kind === K.Index) return isThere(e.a!) && isPlain(this.elementOf(this.shapeOf(typeOf(e.a!))) ?? this.ts.any) && isIdle(e.b!);
      if (e.kind === K.Call) return (e.a!.str !== "charCodeAt" || isThere(e.a!.a!)) && e.list.every(isIdle);
      if ((e.kind === K.Cond || e.kind === K.Logical) && [e.b, e.c].some(way => way !== null && way.kind > K.Ident)) return false;
      return e.kind === K.As ? isIdle(e.a!) : e.kind !== K.This && [e.a, e.b, e.c].every(part => part === null || isIdle(part));
    };
    return this.isCalm(n) && (!this.module.isUsual || this.p.guest !== null || isIdle(n));
  }

  private isUnitOf(n: Node): boolean {
    return n.kind === K.Call && n.a!.kind === K.Dot && n.a!.str === "charCodeAt" && n.list.length === 1 && !n.has(F.Optional) && !n.a!.has(F.Optional) && this.ts.isSubtype(this.typeOfOwner(n.a!.a!), this.ts.str);
  }

  /** It may have no value, which the type checker does not see. */
  protected mayLack(n: Node): boolean {
    if (n.kind === K.As) return this.mayLack(n.a!);
    const b = n.kind === K.Ident ? this.scope.find(n.str) : null;
    if (n.kind === K.Ident) return b !== null && (b.unseen !== null || (b.isConst && b.type.has(TK.Undef) && this.ts.nonNullish(b.type).isNumber()));
    return n.kind === K.Cond || n.kind === K.Call || n.kind === K.Dot || n.kind === K.OptChain || ((n.kind === K.Index || n.kind === K.NonNull) && this.mayStray(n)) || this.wasSeen(n);
  }

  protected givesRead(n: Node): boolean {
    return n.kind === K.Call && this.p.reckoning.has("?" + n.a!.str) && !this.p.isLookedAt && !this.isErased;
  }

  protected lacksNumber(n: Node): boolean {
    const b = n.kind === K.Ident ? this.scope.find(n.str) : null;
    if (b !== null) return b.unseen === this.ts.undef && this.subtract(b.type, b.unseen).isNumber();
    if (n.kind === K.Cond) return (this.lacksNumber(n.b!) || this.lacksNumber(n.c!)) && this.typeOf(n).isNumber();
    if (n.kind !== K.Index) return this.mayBeNaN(n) && this.typeOf(n).isNumber();
    const holder = this.mayStray(n) && !n.has(MAY_MISS) ? this.shapeOf(this.typeOfOwner(n.a!)) : null;
    return holder !== null && (this.isRecord(holder) ? holder.cls!.targs[0] : this.itemIn(holder))?.isNumber() === true;
  }

  private itemIn(list: Type): Type | null {
    return (list.kind === TK.Class ? list.cls!.field("$items")?.type.elem : null) ?? list.elem;
  }

  /** Where a call goes if it would get no number, and null once it is there */
  protected readonly ways = new Map<Node, Target | null>();

  private mayGoTwoWays(n: Node): boolean {
    return this.module.isUsual && this.p.guest === null && !this.p.isLookedAt && !this.isErased && !this.isTaught && !this.ways.has(n) && !n.has(F.Optional) && this.p.reckoning.has("(" + n.a!.str) && this.isCalm(n.a!);
  }

  protected mayGetNothing(n: Node): boolean {
    if (n.kind !== K.Call || !this.mayGoTwoWays(n) || !n.list.some(e => this.givesRead(e) || this.lacksNumber(e) || this.mayPassOn(e))) return false;
    const last = n.list.findLastIndex(e => !this.isCalm(e));
    return n.list.slice(0, last + 1).every(e => this.staysAsItIs(e) || (e.kind !== K.Func && e.kind !== K.Spread && this.typeOf(e).isNumber()));
  }

  private mayPassOn(n: Node): boolean {
    return n.kind === K.Call && this.p.reckoning.has("=" + n.a!.str) && this.mayGetNothing(n);
  }

  private staysAsItIs(n: Node): boolean {
    return n.kind <= K.Str || n.kind === K.This || (n.kind === K.Ident && this.scope.find(n.str)?.isConst === true);
  }

  /** With names for the arguments that cannot be computed twice */
  private withNames(n: Node, call: () => Val): Val {
    const written = n.list.slice(), marked = this.marked;
    try {
      for (const [i, e] of written.slice(0, written.findLastIndex(each => !this.isCalm(each)) + 1).entries()) {
        if (this.staysAsItIs(e)) continue;
        this.onlyCounted = e;
        const val = this.settle(this.mayBeNaN(e) ? this.orMissing(e) : this.laxly(e, null, Want.Borrow, Lack.Look)), b = this.bind(BK.Var, "%" + e.pos, val.type, null, this.rvalue(val));
        b.unseen = val.unseen;
        b.isNaN = val.isNaN;
        b.isRemote = b.isConst = true;
        n.list[i] = named(b.name, e);
      }
      this.marked = marked;
      return call();
    } finally {
      for (const [i, e] of written.entries()) n.list[i] = e;
    }
  }

  /** What is called as a rule does not have to reckon with what is missing. */
  private eitherWay(n: Node, expected: Type | null, want: Want, isLenient: boolean, lack: Lack, astray: Target | null): Val {
    if (!n.list.every(e => this.isCalm(e))) return this.withNames(n, () => (isLenient ? this.laxly(n, expected, want, lack, astray) : this.expr(n, expected, want)));
    const miss = this.target(), j = new Join(), isExact = n === this.marked, isKept = isLenient && n === this.onlyCounted;
    this.ways.set(n, miss);
    try {
      const usual = isLenient ? this.laxly(n, expected, want, lack, astray) : this.expr(n, expected, want), number = this.ts.nonNullish(usual.type);
      if (miss.froms.length === 0) return usual;
      miss.block.cold = true;
      this.arm(j, usual);
      this.ways.set(n, null);
      this.start(miss);
      let spare = this.laxly(n, expected, want, Lack.Anything);
      const isShown = isLenient && lack === Lack.Look && astray === null && !isKept, unseen = this.ts.union2(usual.unseen ?? this.ts.never, (isShown || isKept ? spare.unseen : null) ?? this.ts.never);
      if (isKept && spare.unseen === this.ts.undef && number.isNumber()) {
        const none = this.target(), there = this.unlessAstray(spare, none);
        if (!this.dead) this.arm(j, this.value(this.coerceHow(there, number, How.Cast), n.pos));
        if (this.start(none)) this.arm(j, this.nothing(n.pos));
        if (none.block.ins.length > 0) none.block.last().mayTrapInstead = true;
        return this.remote(this.lax(this.finish(j, null, want, n.pos), unseen), true);
      }
      if (astray !== null && !isExact && spare.unseen === this.ts.undef) spare = this.unlessAstray(spare, astray);
      if (!isShown && (spare.unseen === null || !this.ts.isSubtype(spare.unseen, usual.type))) spare = this.seen(spare);
      if (astray !== null && spare.type.kind === TK.F64 && number.kind === TK.Int && !this.dead) spare = this.unlessNaN(spare, astray);
      if (!this.dead) this.arm(j, !isShown && number.kind === TK.Int && n !== this.unused ? this.value(this.coerceHow(spare, usual.type, How.Cast), n.pos) : spare);
      const either = this.lax(this.finish(j, null, want, n.pos), unseen.kind === TK.Never ? null : unseen);
      either.isRemote = usual.unseen === null || usual.isRemote;
      either.isOdd = isShown;
      return either;
    } finally {
      this.ways.delete(n);
    }
  }

  protected unlessNaN(val: Val, astray: Target): Val {
    const v = this.rvalue(val), there = this.target();
    this.plainBranch(this.bin(B.Eq, v, v, this.ts.bool, val.pos), there, astray, val.pos);
    this.start(there);
    return this.value(v, val.pos);
  }

  protected remote(val: Val, isRemote: boolean): Val {
    val.isRemote = isRemote;
    return val;
  }

  /** `undefined` will stand for `NaN`. */
  protected marked: Node | null = null;

  /** Arithmetic on what may have no value */
  protected mayBeNaN(n: Node): boolean {
    const lacks = (e: Node): boolean => (e.kind === K.As ? lacks(e.a!) : (e.kind !== K.Dot && e.kind !== K.Call && this.mayLack(e)) || (e.kind === K.Dot && this.p.reckoning.has("." + e.str)) || this.givesRead(e) || this.mayPassOn(e) || this.mayBeNaN(e));
    if (!this.module.isUsual || this.p.guest !== null) return false;
    if (n.kind === K.Ident) return this.scope.find(n.str)?.isNaN === true;
    if (n.kind === K.Cond) return [n.b!, n.c!].some(e => this.mayBeNaN(e)) && [n.b!, n.c!].every(e => this.mayBeNaN(e) || !this.mayLack(e));
    if (n.kind === K.Call && n.a!.kind === K.Dot && n.a!.has(GOES_ALONG) && !n.a!.has(IS_LESS | IS_MORE) && !this.isErased) return this.isUnitOf(n);
    if (n.kind === K.Call && this.p.reckoning.has(n.a!.str) && !n.has(F.Optional) && !this.p.isLookedAt && !this.isErased && !this.isTaught) return true;
    if (n.kind === K.Call && this.p.reckoning.has("+" + n.a!.str) && this.mayGetNothing(n)) return true;
    if (isPower(n)) return lacks(n.a!);
    if (n.kind === K.Binary && this.p.big !== null && [n.a!, n.b!].some(e => this.isBig(this.typeAtSight(e.kind === K.As ? e.a! : e) ?? this.ts.never))) return false;
    if (n.kind === K.Binary) return n.op >= T.Plus && n.op <= T.Percent && (lacks(n.a!) || lacks(n.b!) || (n.op === T.Percent && n.b!.kind !== K.Num && !this.p.isLookedAt));
    return n.kind === K.Unary ? (n.op === T.Minus || n.op === T.Plus) && lacks(n.a!) : this.isOfMath(n) && n.list.some(lacks);
  }

  expr(n: Node, expected: Type | null, want: Want): Val {
    if ((this.ts.guesses?.struck.size ?? 0) > 0 && (n.kind === K.Call || n.kind === K.New) && this.isErased) this.forgetAbout(n);
    if (this.module.isUsual && (n.kind === K.Call || n.kind === K.New)) for (const e of n.list) if (e.kind === K.Spread && e.a!.kind !== K.Array) this.spreadInCalls.add(e.a!);
    const isForgotten = this.forgotten.has(n), written = this.asWritten(n, isForgotten ? this.ts.any : expected, want), val = isForgotten && written.type.kind !== TK.Never && written.type.kind !== TK.Static ? this.value(this.coerce(written, this.ts.any), n.pos) : written;
    if (this.module.seen !== null && val.clo === null) this.module.saw(n.kind === K.Call || n.kind === K.New ? "e" : n.kind === K.Array || n.kind === K.Object ? "c" : "x", n.pos, n.end, val.type, this.site.env, this.site.self);
    if (this.spreadInCalls.has(n)) return this.countArguments(this.settle(val));
    if (val.type.kind === TK.Static && this.isWholeFile(val) && !this.module.heads.has(n)) return this.callBare(this.symbolValue(this.p.spaceOf(val.type.sym!.from!, this.module, n.pos), null, n.pos), n.pos);
    return this.p.big !== null && this.module.isUsual ? this.asBig(val) : val;
  }

  private isWholeFile(val: Val): boolean {
    const s = val.type.sym;
    return this.p.opensClasses && this.p.guest === null && val.clo === null && s?.kind === SK.Module && s!.from!.isUsual && !this.p.isOfNode(s!.from!) && !this.p.isOfNode(this.module);
  }

  /** What `import()` or `require()` gives for a file of the program */
  protected fileFor(n: Node): Val {
    const isRequired = pathOf(n.a) === REQUIRE, spec = fileAskedBy(n)!.str, data = isRequired ? this.module.wanted.get(spec + "?required") : undefined;
    if (data !== undefined) return this.symbolValue(this.p.exportOf(data, "default")!, null, n.pos);
    const to = this.module.wanted.get(spec)!, f = this.symbolValue(isRequired ? this.p.loaderOf(to, this.module, n.pos) : this.p.spaceOf(to, this.module, n.pos), null, n.pos);
    if (isRequired && !this.p.isCommon(to)) return this.callLib("$$marked", [this.value(this.coerce(this.callBare(f, n.pos), this.ts.any), n.pos)], n.pos);
    return n.kind === K.ImportCall ? this.callLib("$$importing", [this.value(this.string(to.path), n.pos), this.value(this.boolean(this.p.keyOfArrival(to.path) === ""), n.pos), this.value(this.coerce(f, this.ts.any), n.pos)], n.pos) : this.callBare(f, n.pos);
  }

  private readonly spreadInCalls = new Set<Node>();

  protected countArguments(list: Val): Val {
    if (this.dead || !this.module.isUsual || this.p.guest !== null) return list;
    if (list.type.kind === TK.Any) this.callLib("$mayBeSpread", [list], list.pos);
    else if (this.shapeOf(list.type).kind === TK.Array || this.shapeOf(list.type).kind === TK.Typed) this.callLib("$mayBeArguments", [this.member(list, "length", null, list.pos)], list.pos);
    return list;
  }

  private isUnsure(n: Node): boolean {
    if (n.kind === K.Ident) return this.scope.find(n.str)?.decl?.b != null && this.scope.find(n.str)!.decl!.b!.kind !== K.Ident && this.isUnsure(this.scope.find(n.str)!.decl!.b!);
    if (n.kind === K.Cond || n.kind === K.Logical) return this.isUnsure(n.b!) || (n.c !== null && this.isUnsure(n.c));
    if (n.kind === K.Call) return !this.isErased && n.a!.kind === K.Dot && ["get", "find", "at", "pop", "shift"].includes(n.a!.str);
    return n.kind === K.As ? this.isUnsure(n.a!) : !this.isErased && (n.kind === K.Index || n.kind === K.NonNull) && n.has(MAY_STRAY) && !n.has(LOOKS_INSIDE);
  }

  /** `JSON.parse` is said to have made a `t`. */
  protected doubtIfNoJson(t: Type): void {
    if (this.p.guest === null && (!this.p.isUntyped || this.p.isMixed) && this.p.envKey(this.site.env) === this.p.envKey(this.p.root) && this.isNoJson(t, [])) this.ts.guesses!.isSuspect = this.ts.guesses!.isUnreliable = true;
  }

  private isNoJson(t: Type, seen: Type[]): boolean {
    const all = (t.kind === TK.Union ? t.members.slice() : [t]).filter(m => !m.isNullish());
    return all.length > 0 && all.every(m => {
      const shape = this.shapeOf(m), c = shape.cls;
      if (seen.includes(shape)) return false;
      seen.push(shape);
      if (shape.kind === TK.Array) return this.isNoJson(shape.elem!, seen);
      if (this.isRecord(shape)) return this.isNoJson(c!.targs[0], seen);
      if (shape.kind !== TK.Struct || c!.sym !== null) return shape.kind === TK.Fn || shape.kind === TK.Typed || shape.kind === TK.Class;
      this.p.resolveClass(c!);
      return c!.fields.some(f => f.name !== ORDER && f.name !== MORE && this.isNoJson(f.type, seen));
    });
  }

  protected isPartOfJson(n: Node, steps: int = 0): boolean {
    const b = n.kind === K.Ident ? this.scope.find(n.str) : null, s = n.kind === K.Ident && b === null ? this.p.lookup(this.module, n.str) : null, decl = b?.isConst === true ? b!.decl : s?.isConst === true ? s!.node : null;
    if (n.kind === K.Ident) return steps < 4 && decl?.kind === K.Decl && decl!.b !== null && this.isPartOfJson(decl!.b!, steps + 1);
    if (n.kind === K.Call) return parsesJson(n) || (n.a!.kind === K.Dot && (n.a!.str === "json" ? n.list.length === 0 : ["find", "filter", "slice", "at", "pop", "shift", "sort"].includes(n.a!.str) && this.isPartOfJson(n.a!.a!, steps)));
    return [K.Dot, K.Index, K.NonNull, K.Await, K.OptChain, K.Logical, K.As].includes(n.kind) && this.isPartOfJson(n.a!, steps);
  }

  /** `val` is the value of `n`, which goes where a `place` is kept */
  /** What fields hold, for a key that may name none of them */
  protected onlyAHint: Type | null = null;

  protected orUnseen(n: Node, val: Val, place: Type | null): Val {
    if (place === this.onlyAHint) return val;
    if (place !== null && val.type.kind === TK.Any && this.module.isUsual && this.isPartOfJson(n)) this.doubtIfNoJson(place);
    if (place !== null && place.kind !== TK.Any && val.type.kind === TK.Union && val.unseen === null && this.p.guest === null && this.module.open.get(n) === "any") {
      const none = this.ts.filter(val.type, m => m.isNullish() && !place.has(m.kind));
      return none.kind === TK.Never ? val : this.lax(val, none);
    }
    if (val.type.kind !== TK.Any || place === null || this.p.mixesOpen || this.ts.nonNullish(place).kind === TK.Never || !this.module.isUsual || this.p.guest !== null || (this.ts.guesses!.isTimid && !this.isErased) || ![place, ...place.members].every(m => m.kind === TK.Union || m.kind <= TK.Bool || m.kind === TK.Str || m.kind === TK.Class || (m.kind === TK.F64 && this.isUnsure(n)) || ((m.kind === TK.F64 || m.kind === TK.Fn) && !m.isRaw && this.mayComeOutOfAny(n, m.kind === TK.F64))) || [K.Binary, K.Assign, K.Unary, K.Update].includes(n.kind)) return val;
    const unseen = this.ts.filter(this.ts.union2(this.ts.undef, this.ts.nul), m => !place.has(m.kind));
    if (unseen.kind === TK.Never) return val;
    const told = this.remote(this.lax(this.asTold(val, this.ts.union2(place, unseen), Want.Borrow), unseen), true);
    told.isClaimed = true;
    return told;
  }

  /** TypeScript knows nothing of it, and it looks for something or is tested. A property that is taken for a number is supposed to be whole instead. */
  protected mayComeOutOfAny(n: Node, isNumber: boolean = false): boolean {
    if (n.kind === K.As || n.kind === K.Await) return this.mayComeOutOfAny(n.a!, isNumber);
    if (n.kind === K.Cond) return this.mayComeOutOfAny(n.b!, isNumber) || this.mayComeOutOfAny(n.c!, isNumber);
    if (n.kind === K.Logical) return this.mayComeOutOfAny(n.b!, isNumber) || (n.op === T.AndAnd && this.mayComeOutOfAny(n.a!, isNumber));
    if (this.isErased || this.module.open.get(n.kind === K.OptChain ? n.a! : n) !== "any") return false;
    if (n.kind === K.Call) return n.has(MAY_STRAY) || (n.a!.kind === K.Dot && MAY_FIND_NOTHING.includes(n.a!.str));
    const d = n.kind === K.Ident ? (this.scope.find(n.str)?.decl ?? null) : null;
    return d === null ? (n.kind === K.Dot && (!isNumber || n.has(IS_WEIGHED) || this.isCaught(n.a!))) || n.kind === K.OptChain : d.has(F.Optional) || (d.kind === K.Decl && d.b !== null && d.b.kind !== K.Ident && this.mayComeOutOfAny(d.b, isNumber));
  }

  /** JSON has `null` for what is not there. */
  mayBeParsed(val: Val): boolean {
    return val.unseen?.has(TK.Null) === true && (val.isClaimed || !val.isRemote) && this.p.words.has("parse");
  }

  /** For a place that is asked whether it has one */
  numberOrNothing(val: Val, place: Type): Val {
    if (place.isRaw || this.isErased || this.p.mixesOpen || this.ts.guesses!.isTimid || !this.module.isUsual || this.p.guest !== null) return val;
    const none = this.ts.union2(this.ts.undef, this.ts.nul);
    return this.lax(this.castTo(val, this.ts.union2(place, none), Want.Borrow), none);
  }

  /** Likewise for a part of something, which then gets room for nothing */
  protected orUnseenPart(n: Node, val: Val, place: Type | null, isField: boolean): Val {
    if (place === null || this.p.mixesOpen || place === this.onlyAHint || (val.type.kind !== TK.Any && !val.isClaimed) || !this.module.isUsual || this.p.guest !== null || !this.mayComeOutOfAny(n) || [place, ...place.members].some(m => m.cls?.sym === this.p.lib("Promise"))) return val;
    if (!isField && n.kind === K.As && !n.has(IS_TOLD) && n.a!.kind !== K.Call) return val.isClaimed ? this.seen(val) : val;
    if (isField && place.kind === TK.F64 && n.kind === K.Dot && n.has(IS_WEIGHED)) return val.type.kind === TK.Any ? this.numberOrNothing(val, place) : ((val.isClaimed = false), this.remote(val, false));
    if (val.type.kind === TK.Any && place.kind === TK.F64) return !isField || place.isRaw || this.ts.guesses!.isTimid || !this.mayComeOutOfAny(n, true) ? val : this.lax(this.castTo(val, this.ts.union2(place, this.ts.undef), Want.Borrow), this.ts.undef);
    const lax = this.orUnseen(n, val, place);
    if (!lax.isClaimed || place.isNumber()) return lax;
    lax.isClaimed = false;
    return this.surely(lax);
  }

  private readonly forgotten = new Set<Node>();

  private forgetAbout(call: Node): void {
    const times = Math.max(...[call, call.a!, ...call.list].map(part => this.ts.guesses!.struck.get(keyOf(this.module.path, part.pos, 0)) ?? 0));
    if (times > 0) for (const a of call.list) if (a.kind !== K.Func || times > 1) this.forgotten.add(a.kind === K.Spread ? a.a! : a);
    if (times > 1 && call.kind === K.Call && call.a!.kind === K.Dot && call.a!.a!.kind !== K.Super) this.forgotten.add(call.a!.a!);
  }

  /** Of what has to be there */
  protected typeOfOwner(n: Node): Type {
    return this.ts.nonNullish(this.typeOf(n));
  }

  private holdsWord(t: Type): boolean {
    return t.isWord64() || t.members.some(m => m.isWord64());
  }

  /** What is in a `BigInt64Array` */
  asBig(val: Val): Val {
    if (!this.holdsWord(val.type) || !this.module.isUsual || this.p.big === null || this.p.guest !== null || val.bigLiteral) return val;
    const made = this.value(this.bigOrWord(this.rvalue(val), this.ts.any, val.pos)!, val.pos);
    return val.unseen === null ? made : this.lax(made, val.unseen);
  }

  bigOrWord(v: Var, to: Type, pos: i32): Var | null {
    const from = v.type, val = this.value(v, pos), big = (m: Val): Val => (m.type.isWord64() ? this.callLib(m.type.kind === TK.U64 ? "$bigOfWord" : "$bigOfSignedWord", [m], pos) : m);
    if (this.holdsWord(from) && !this.holdsWord(to) && (this.isBig(to) || to.kind === TK.Any) && this.fn.name !== "$identityOf") return this.rvalue(from.kind === TK.Union ? this.perMember(val, Want.Borrow, big) : big(val));
    return to.isWord64() && (this.isBig(from) || from.kind === TK.Any) ? this.rvalue(this.callLib(to.kind === TK.U64 ? "$wordFor" : "$signedWordFor", [this.value(this.convert(v, this.p.big!, How.Cast, pos), pos)], pos)) : null;
  }

  private asWritten(n: Node, expected: Type | null, want: Want): Val {
    const pos = n.pos, isLenient = n === this.lenient, lack = this.lack, astray = isLenient ? this.astray : null;
    this.lenient = null;
    if (isLenient && lack === Lack.Look && n.kind === K.Binary) this.sumShown = n;
    if (n.kind === K.Call && this.mayGetNothing(n)) return this.eitherWay(n, expected, want, isLenient, lack, astray);
    if (isLenient && lack === Lack.Look && astray === null && this.mayBeNaN(n)) return this.orNaN(n);
    const double = expected?.member(TK.F64) ?? null;
    if ((expected?.kind === TK.Any || (double !== null && this.isAmongDoubles(B.Lt, pos, double))) && astray === null && n.kind !== K.Ident && this.mayBeNaN(n)) return this.orNaN(n);
    if (this.module.written >= 0 && (expected === null || expected.kind === TK.Any || (n.kind <= K.Object && this.ts.owned(expected).kind === TK.Union)) && this.module.expected.has(n) && !(expected !== null && n.kind === K.Object && n.list.length === 0 && isEmptyType(this.module.expected.get(n)!)) && !(expected?.kind === TK.Any && n.kind === K.Array && this.module.expected.get(n)!.kind === K.TTuple && this.p.guest === null)) (this.hinted = expected === null ? n : null), (expected = this.p.resolve(this.module.expected.get(n)!, this.site));
    if (n.kind === K.Call && n.has(MAY_END)) expected = null;
    switch (n.kind) {
      case K.Num:
        return this.value(this.number(n.num), pos);
      case K.Str:
        if (this.isUntyped && n.str.startsWith("@@") && this.module.src.startsWith(n.str, n.pos + 1)) return this.value(this.coerce(this.value(this.string(n.str), pos), this.ts.str), pos);
        return this.value(this.string(n.str), pos);
      case K.True:
      case K.False:
        return this.value(this.boolean(n.kind === K.True), pos);
      case K.Null:
        return this.value(this.singleton(this.ts.nul), pos);
      case K.BigInt:
        return this.bigLiteral(n, n.str, expected);
      case K.Ident: {
        const val = this.identifier(n, expected, isLenient, lack, astray);
        return this.isUntyped && val.type.kind === TK.Class && this.p.isOverridden("@@iterator") && (val.place?.type.kind === TK.Any || (!this.isTarget && this.mayHaveSide(val) && this.hasMember(val.type, "forEach"))) ? this.value(this.coerce(val, this.ts.any), pos) : val;
      }
      case K.This:
        return this.self(pos);
      case K.Template:
        return this.template(n);
      case K.Dot: {
        if (n.a!.kind === K.ImportMeta && n.str === "main") return this.value(this.boolean(this.fn.module === this.p.main), pos);
        if (n.str === "name" && n.a!.kind === K.Dot && n.a!.str === "constructor" && this.module.isUsual && (!this.p.opensClasses || (this.p.isMixed && this.p.isOwnClass(this.typeOf(n.a!.a!).cls)))) return this.callLib("$nameOfMaker", [this.object(n.a!)], pos);
        if (n.a!.kind === K.Super) return this.accessAbove("get " + n.str, [], pos);
        const growing = n.str === "length" ? this.growing(n.a!) : null;
        if (n.str === "length" && !n.has(F.Optional) && this.mayBePart(n.a!)) return this.member(this.part(n.a!), n.str, expected, pos);
        const owner = growing !== null ? this.reference(growing, pos) : this.owner(n);
        this.looksAtGetter = n.has(MAY_MISS) || (isLenient && lack === Lack.Look);
        if (isLenient && lack !== Lack.Bits && !this.isTarget && this.arePlain(this.shapeOf(owner.type)) && this.shapeOf(owner.type).members.some(m => !this.hasMember(m, n.str))) return this.remote(this.memberOrNothing(owner, n.str, pos), !n.has(MAY_MISS));
        const got = this.member(owner, n.str, expected, pos);
        this.looksAtGetter = false;
        if (n.str === "groups" && owner.type.cls?.module?.isLib === true) this.p.missed.add(this.ts.union2(this.ts.str, this.ts.undef));
        if (this.isTaught && !this.isRecord(owner.type) && got.told !== null && got.told.kind !== TK.Fn && !got.isAbsent) return this.surely(this.lax(got, this.ts.filter(got.type, m => !got.told!.has(m.kind))));
        const isHidden = isLenient && (this.isRecord(owner.type) ? this.hidesNothing(owner.type) : got.told !== null && got.told.kind !== TK.Fn);
        got.isRemote = isHidden;
        if (got.isAbsent) return isLenient ? this.lax(got, this.ts.undef) : got;
        return isHidden ? this.lax(got, this.isRecord(owner.type) ? this.ts.undef : this.ts.filter(got.type, m => !got.told!.has(m.kind))) : this.unlessPrepared(got, isLenient || n.has(MAY_MISS), expected);
      }
      case K.Index: {
        if (this.isUntyped && n.b!.kind === K.Dot && n.b!.a!.str === "Symbol" && n.b!.a!.kind === K.Ident && this.p.atomOf("@@" + n.b!.str, false) > 0) return this.member(this.object(n), "@@" + n.b!.str, expected, pos);
        if (n.has(IS_PROBE) && !this.p.isUntyped && this.p.guest === null && this.typeOfOwner(n.a!).kind === TK.Any) return this.member(this.object(n), "@@" + n.b!.str, expected, pos);
        if (this.module.seesMore && this.module.isLib && n.b!.str === "toStringTag") return this.member(this.object(n), "@@toStringTag", expected, pos);
        if (this.isErased && !this.isTarget && this.isTypedList(this.typeOf(n.a!)) && (this.watched.has(n) || this.typeOf(n.b!).has(TK.Str))) return this.dynamic("get", [this.settle(this.value(this.coerce(this.object(n), this.ts.any), pos)), this.expr(n.b!, null, Want.Borrow)], pos);
        if (this.isErased && !n.has(F.Optional) && !this.isTarget && this.isTypedList(this.typeOf(n.a!))) return this.itemOfNumbers(n, isLenient ? lack : Lack.Anything, isLenient ? astray : null);
        if (expected !== null && n === this.stored && ((isLenient && this.mayStray(n)) || n.has(MAY_MISS)) && this.owes(n, expected)) {
          const none = expected.has(TK.Null) || (this.ts.nonNullish(expected).isNumber() && !this.p.words.has("parse")) ? this.ts.undef : this.ts.union2(this.ts.undef, this.ts.nul);
          return this.lax(this.castTo(this.expr(n, null, Want.Borrow), this.ts.union2(this.ts.owned(expected), none), want), none);
        }
        if (this.isUntyped && !n.has(F.Optional) && !this.isTarget && !this.isAside && this.p.hints?.takenFor(this.module, n) === "number" && this.typeOf(n.b!).isNumber()) {
          const t = this.typeOf(n.a!), said = t.kind === TK.Any ? this.saidToBe(n.a!, n) : t;
          if (said !== null && (said === this.p.placed(this.ts.array(this.ts.any)) || (said !== t && this.isTypedList(said)))) return this.numberSaidAt(n, said);
        }
        if (!this.isUntyped && !this.isTarget && !n.has(F.Optional) && this.p.guest === null && n.b!.kind === K.Ident && this.isListInDisguise(n.a!) && this.typeOf(n.b!) === this.ts.str) {
          const list = this.object(n), items = list.type.cls?.isPlaced === false ? list.type.cls!.field("$items") : null;
          if (list.type.kind === TK.Any) return this.element(list, this.expr(n.b!, null, Want.Borrow), pos);
          return this.callLib("$itemOfAny", [items === null ? list : this.fieldOf(list, items, pos), this.expr(n.b!, null, Want.Borrow)], pos);
        }
        const claimed = this.itemClaimed(n);
        if (claimed !== null) {
          const any = this.element(this.late(this.settle(this.object(n)), n), this.laxly(n.b!, null, Want.Borrow, Lack.Look), pos);
          return claimed.kind === TK.Any ? any : this.unlessPrepared(this.lax(this.castTo(any, this.ts.union2(claimed, this.ts.undef), want), claimed.has(TK.Undef) ? null : this.ts.undef), isLenient || n.has(MAY_MISS), expected);
        }
        if (isLenient && n.has(MAY_MISS) && n.has(MAY_STRAY) && n.has(GOES_BEYOND) && expected?.has(TK.Undef) !== true && this.shapeOf(this.typeOfOwner(n.a!)).elem?.isNumber() === true) return this.isTaught || this.isHalved(n) ? this.surely(this.stray(n, expected, lack, astray)) : this.stray(n, expected, lack, astray);
        if (this.wasSeen(n)) return this.surely(this.lax(this.orNothing(miss => this.elementOr(n, miss), expected, pos), this.mayHoldNothing(n.a!) ? null : this.ts.undef));
        if (this.mayMiss(n, expected)) return this.lax(this.orNothing(miss => this.elementOr(n, miss), expected, pos), isLenient && expected?.has(TK.Undef) === false && expected!.kind !== TK.Any && !expected!.isNumber() ? this.ts.undef : null);
        if (n.a!.kind === K.Ident && this.mayBePart(n.a!)) return this.callMethod(this.part(n.a!), "$index", [this.expr(n.b!, null, Want.Borrow)], pos);
        if (isLenient && this.mayStray(n)) return this.stray(n, expected, lack, astray);
        const obj = this.changesNothing(n.b!) ? this.object(n) : this.settle(this.lend(this.object(n)));
        const key = this.expr(n.b!, null, Want.Borrow), found = this.element(this.late(obj, n), key, pos);
        if (isLenient && this.p.isRoomy(this.shapeOf(obj.type))) return (found.isRemote = true), this.lax(found, this.ts.undef);
        return this.isRecord(obj.type) && this.hidesNothing(obj.type) ? this.nonNull(found, Want.Borrow, this.ts.filter(found.type, m => m.kind !== TK.Undef)) : found;
      }
      case K.OptChain: {
        if (this.module.isUsual && this.countsCalls() && n !== this.descent && !this.fn.resumable && mayBeCutShort(n.a!, true) && !n.a!.has(IS_LAST)) return this.deeper(n, expected, want, isLenient, lack);
        const found = this.chain(n, expected, want), isWanted = expected !== null && expected.kind !== TK.Any && !expected.isUnit() && !expected.has(TK.Undef);
        const isHidden = isLenient && (isWanted || this.p.hints?.takesForThere(this.module, n, name => this.site.env.get(name) !== null) === true);
        return isHidden && found.type.has(TK.Undef) ? this.lax(found, this.ts.union2(found.unseen ?? this.ts.undef, this.ts.undef)) : found;
      }
      case K.Call:
        if (!this.module.isUsual) return this.asCall(n, () => this.call(n, expected, want));
        if (isLenient && isJson(n)) return this.remote(this.lax(this.asCall(n, () => this.call(n, expected, want)), this.ts.undef), false);
        if (isLenient && n.a!.kind === K.Dot && n.a!.str === "toJSON" && !n.a!.has(F.Optional) && this.typeOfOwner(n.a!.a!).cls?.sym?.module.isLib === true) return this.remote(this.lax(this.asCall(n, () => this.call(n, expected, want)), this.ts.nul), false);
        if (this.module.isUsual && expected !== null && parsesJson(n)) this.doubtIfNoJson(expected);
        if (this.module.isUsual && n.a!.kind === K.Dot && n.list.at(0)?.kind === K.Func && n.list[0].list.at(0)?.c != null && this.p.words.has("parse") && this.isPartOfJson(n.a!.a!)) this.doubtIfNoJson(this.p.resolve(n.list[0].list[0].c!, this.site));
        if (isLenient && lack === Lack.Bits) this.forBits = n;
        if ((isLenient && (lack === Lack.Look || lack === Lack.Anything)) || n.has(F.Returned)) this.forNaN = n;
        if (this.p.guest === null && n.list.length === 1 && n.list[0].kind !== K.Spread && (n.a!.str.startsWith("rej") || n.a!.str === "throw" || n.a!.str === "abort")) this.p.noteThrown(this.typeOf(n.list[0]));
        if (this.countsCalls() && !n.has(IS_LAST) && n !== this.descent && !this.fn.resumable && !mayBeCutShort(n, false)) return this.deeper(n, expected, want, isLenient, lack);
        if (astray !== null && (this.givesRead(n) ? n !== this.marked && !this.isTaught : this.p.reckoning.has(n.a!.str) && this.mayBeNaN(n))) this.reckonings.set(n, astray);
        else this.reckonings.delete(n);
        this.astrayIn = this.isOfMath(n) || (astray !== null && this.mayBeNaN(n)) ? astray : null;
        if (n.has(MAY_STRAY) || (isLenient && (lack === Lack.Look || ((astray !== null || lack === Lack.Bits) && this.givesRead(n))))) this.looked = n;
        return this.unlessPrepared(this.asCall(n, () => this.viewObject(this.call(n, expected, want), n)), isLenient || n.has(IS_UNUSED | F.Ignored | MAY_STRAY), expected);
      case K.New:
        this.madeBy.add(n.a!.pos);
        if (n.a!.kind === K.Ident) this.doesAlone(n.a!.str, n.pos);
        return this.filledByProgram(n) ?? this.putAway(this.construct(n, expected), expected);
      case K.Func:
        return this.closure(n, expected);
      case K.Array:
        return this.putAway(this.arrayLiteral(n, expected), expected);
      case K.Object:
        return this.putAway(this.objectLiteral(n, expected), expected);
      case K.Unary:
        return this.unary(n, expected, astray);
      case K.Update:
        return this.update(n);
      case K.Binary:
        if (astray === null && this.isAmongDoubles(B.Lt, pos, this.ts.f64) && this.mayBeNaN(n) && this.mayBeNaN(n.a!) && this.typeMadeBy(() => this.laxly(n, null, Want.Borrow, Lack.Number, this.target())).kind === TK.F64) return this.orNaN(n);
        return this.binary(n, expected, astray);
      case K.Logical:
        return this.logical(n, expected, want, isLenient, lack);
      case K.Assign:
        if (n.a!.kind >= K.ArrayPat && n !== this.unused && !this.module.isUsual) this.fail("unsupported", "The value of this assignment cannot be used", pos);
        return this.assignment(n);
      case K.Cond: {
        const yes = this.target(), isExact = n === this.marked, isCounted = n === this.onlyCounted;
        const no = this.target();
        this.cond(n.a!, yes, no);
        const j = new Join();
        const flip = expected === null && n.b!.kind === K.Array && n.b!.list.length === 0, none = isCounted && isLenient && lack === Lack.Look && astray === null ? this.target() : null;
        const way = (e: Node, type: Type | null): Val => {
          if (isExact && astray !== null) this.marked = e;
          if (none !== null && e.kind === K.Index && this.lacksNumber(e)) return this.laxly(e, type, want, Lack.Number, none);
          if (isCounted && e.kind === K.Cond) e.flags |= n.flags & MAY_STRAY;
          if (isCounted && (e.kind !== K.Index || !n.has(MAY_STRAY) || this.lacksNumber(e))) this.onlyCounted = e;
          return isLenient ? this.laxly(e, type, want, lack, isExact && !this.mayBeNaN(e) ? null : astray) : this.expr(e, type, want);
        };
        if (this.start(flip ? no : yes)) this.arm(j, way(flip ? n.c! : n.b!, expected));
        const isBlank = (e: Node): boolean => this.module.isUsual && (e.kind === K.Null || (e.kind === K.Ident && e.str === "undefined"));
        const first = (flip ? n.b! : n.c!).kind === K.Array && !(flip ? n.b! : n.c!).list.some(isBlank) ? j.firstType() : null, pair = first === null || !this.module.isUsual ? null : this.shapeOf(first).cls;
        const isOther = (e: Node, i: int): boolean => i < pair!.fields.length && this.isCalm(e) && !this.overlaps(this.typeOf(e), pair!.fields[i].type);
        const like = (): Type | null => (pair?.isTuple === true && n.c!.list.length === pair!.fields.length && n.c!.list.some(isOther) ? this.p.placed(this.p.tuple(n.c!.list.map((e, i) => (isOther(e, i) ? this.ts.widen(this.ts.owned(this.typeOf(e))) : pair!.fields[i].type))), true) : first);
        if (this.start(flip ? yes : no)) this.arm(j, way(flip ? n.b! : n.c!, expected ?? like()));
        if (none !== null && this.start(none)) this.arm(j, this.remote(this.lax(this.nothing(pos), this.ts.undef), true));
        const either = this.oneOf(j, expected, want, pos);
        if (none !== null && none.block.ins.length > 0) none.block.last().mayTrapInstead = true;
        return either;
      }
      case K.ImportCall:
        return this.module.wanted.size > 0 && fileAskedBy(n) !== null ? this.fileFor(n) : this.fail("unsupported", "It is not known which file this asks for", pos);
      case K.Seq:
        for (let i = 0; i < n.list.length - 1; i++) destine(n.list[i], F.Ignored), this.mustBeThere(this.expr(n.list[i], null, Want.Borrow));
        return isLenient ? this.laxly(n.list[n.list.length - 1], expected, want, lack) : this.expr(n.list[n.list.length - 1], expected, want);
      case K.As:
        return this.cast(n, want, expected, isLenient);
      case K.NonNull:
        if (n.has(MAY_MISS) && n.has(MAY_STRAY) && this.module.isUsual && this.p.guest === null) return this.remote(this.vouchedFor(this.laxly(n.a!, expected, want, isLenient ? lack : Lack.Anything, astray)), false);
        if ((isLenient && (n.has(MAY_STRAY) || this.getsFromRoomy(n.a!))) || (n.has(MAY_MISS) && this.module.isUsual && this.p.guest === null)) return this.vouchedFor(this.laxly(n.a!, expected, want, isLenient ? lack : Lack.Anything, astray));
        return this.asserted(this.expr(n.a!, n.a!.kind === K.Cond ? null : expected, want), expected, want);
      case K.Await:
      case K.Yield:
        return this.suspend(n, expected);
      case K.Tagged:
        return this.tagged(n, expected);
      case K.Regex:
        if (!this.module.isUsual) this.fail("unsupported", "This expression is not supported", pos);
        return this.callLib(n.raw.includes("g") && this.ts.guesses?.wrapsMatches !== true ? "$globalRegexp" : "$regexp", [n.str, n.raw].map(s => this.value(this.string(s), pos)), pos);
      default:
        this.fail("unsupported", n.kind === K.Class ? "A class cannot be declared here" : "This expression is not supported", pos);
    }
  }

  private bigLiteral(n: Node, digits: string, expected: Type | null): Val {
    const pos = n.pos;
    if (this.module.isUsual && (expected?.isWord64() !== true || this.p.guest === null)) return this.bigOf(digits, pos);
    const val = this.value(this.p.constant(this.ts.u64, 0, digits), pos);
    val.bigLiteral = true;
    val.wraps = this.modular.has(n);
    return expected !== null && expected.isWord64() ? this.value(this.coerce(val, expected.open ?? expected), pos) : val;
  }

  /** `val` as a `to`, which is a part of its type. Traps if it is not one. */
  protected checkedPart(val: Val, to: Type, want: Want): Val {
    if (to.kind === TK.Never && this.p.asksJs(this.module)) return this.any(val);
    const taken = this.taken(val, want === Want.Own ? to : this.ts.borrowed(to));
    if (taken !== null) return taken;
    const hasCell = this.module.isUsual && this.isFresh(val) && [to, ...to.members].some(m => m.cls?.isPlaced === true && this.ts.isSubtype(val.type, m.cls!.fields[0].type));
    if (hasCell && this.ts.isCopy(to)) return this.value(this.coerceHow(val, to, How.Cast), val.pos);
    const kept = this.module.isUsual && this.isFresh(val) && !this.ts.isCopy(val.type) && this.ts.isCopy(to) ? this.putAway(val, null) : val;
    if (kept !== val) return this.checkedPart(kept, to, want);
    if (this.isFresh(val) || (want === Want.Own && !this.ts.isCopy(to))) {
      return this.fresh(this.convert(this.coerce(val, this.ts.owned(val.type)), to, How.Cast, val.pos), val.pos);
    }
    return this.value(this.coerceHow(val, this.ts.borrowed(to), How.Cast), val.pos);
  }

  /** A list that comes out of `unknown` may have been made for more than `to` holds. */
  protected castTo(val: Val, to: Type, want: Want): Val {
    const lists = val.type.kind !== TK.Any || !this.module.isUsual || this.p.guest !== null ? [] : (to.kind === TK.Union ? to.members.slice() : [to]).map(t => this.p.inside(t)).filter(t => t.kind === TK.Array);
    if (lists.length !== 1 || !this.ts.isCopy(to)) return this.checkedPart(val, to, want);
    this.looksAtClasses();
    this.isCasting = true;
    try {
      return this.checkedPart(val, this.ts.union([to, ...[...this.p.crossed].filter(c => this.p.mayBeMeant(this.p.inside(c.type!), lists[0])).map(c => c.type!)]), want);
    } finally {
      this.isCasting = false;
    }
  }

  /** `x!` is tested unless nothing depends on it. */
  private asserted(val: Val, expected: Type | null, want: Want): Val {
    if (!this.module.isUsual || val.clo !== null) return this.nonNull(val, want);
    if (this.ts.nonNullish(val.type).kind === TK.Never) return val;
    return this.nonNull(val, want, this.ts.filter(val.type, m => (m.kind !== TK.Null && m.kind !== TK.Undef) || (expected !== null && this.ts.isSubtype(m, expected))));
  }

  nonNull(val: Val, want: Want, rest: Type = this.ts.nonNullish(val.type)): Val {
    if (rest === val.type) return val;
    if (rest.kind === TK.Never) {
      this.emit(Op.Trap, val.pos).name = "null or undefined";
      this.die();
      return this.value(this.singleton(rest), val.pos);
    }
    const there = this.checkedPart(val, rest, want);
    there.key = val.key;
    there.root = val.root;
    there.rootWrites = val.rootWrites;
    there.deps = val.deps.slice();
    return there;
  }

  /** `{ kind: text } as T` */
  private doubtParts(literal: Node, to: Type): void {
    for (const p of literal.list) {
      if (p.kind !== K.Prop || p.has(F.Computed) || p.b === null || p.b.kind === K.Str || !this.isCalm(p.b) || this.typeOf(p.b!) !== this.ts.str) continue;
      for (const t of this.literalTypes(to)) {
        const part = t.kind === TK.Struct ? t.cls!.field(p.a!.str)?.type : undefined;
        if (part?.kind === TK.Union && this.areLiterals(part)) this.p.noteCast(part, true);
      }
    }
  }

  /** `{ kind: text, a } as T` may come to have the tag of a member of `T` that has other fields. */
  private mayBeTagged(literal: Node, to: Type): boolean {
    const ways = this.literalTypes(to).filter(t => t.kind === TK.Struct && t.cls!.sym === null), written = literal.list.filter(p => p.kind === K.Prop && !p.has(F.Computed | F.Method | F.Getter | F.Setter));
    if (ways.length < 2 || written.length < literal.list.length || this.hasMoreThan(literal, to)) return false;
    const tagsOf = (t: Type): Node[] => written.filter(p => [t.cls!.field(this.propName(p))?.type ?? this.ts.any].some(part => part.isSingleton() && !part.isUnit()));
    const isOpen = (p: Node): boolean => !this.typeOf(p.b!).isSingleton();
    return ways.some(t => !this.literalFits(literal, t) && tagsOf(t).some(isOpen) && tagsOf(t).every(p => this.overlaps(this.typeOf(p.b!), t.cls!.field(this.propName(p))!.type)));
  }

  /** `[0, 1] as const` where a list of numbers is expected */
  private isMeantAs(literal: Node, expected: Type | null): boolean {
    const list = expected === null || literal.kind !== K.Array || !this.module.isUsual || this.p.guest !== null ? null : this.shapeOf(this.ts.nonNullish(expected));
    return list?.kind === TK.Array && list!.elem!.kind !== TK.Any && list!.elem!.kind !== TK.Never && !this.ts.isSubtype(this.shapeOf(this.typeOf(literal)), list!);
  }

  private cast(n: Node, want: Want, expected: Type | null, isLenient: boolean): Val {
    const none = isLenient && n.a!.kind === K.As && n.b !== null ? this.placeholder(n.a!) : null;
    if (none !== null) return this.ts.isSubtype(none.type, this.p.resolve(n.b!, this.site)) ? this.value(this.rvalue(none), n.pos) : none;
    if (isLenient && this.isNullishLiteral(n.a!) && n.b !== null && !this.p.resolve(n.b, this.site).has(n.a!.kind === K.Null ? TK.Null : TK.Undef)) return this.surely(this.lax(this.expr(n.a!, null, want), this.ts.union2(this.ts.nul, this.ts.undef)));
    const lack = this.lack;
    if (n.b !== null && n.a!.kind === K.As && (isRef(n.a!.b, "unknown") || isRef(n.a!.b, "any")) && this.holdsOthers(n.a!.a!, this.p.resolve(n.b, this.site))) this.ts.guesses!.isSuspect = this.ts.guesses!.liesPlainly = true;
    if (isLenient) this.canDoWithout(n.a!, lack, this.astray);
    if (n.b === null) return this.expr(n.a!, this.isMeantAs(n.a!, expected) ? expected : null, want);
    if (n.b.str === "%any") return this.value(this.coerce(this.expr(n.a!, null, want), this.ts.any), n.pos);
    if (isRef(n.b, "any") && (n.a!.kind === K.Object || n.a!.kind === K.Array) && n.a!.has(IS_OPEN) && this.p.guest === null) return this.value(this.coerce(this.expr(n.a!, this.ts.any, want), this.ts.any), n.pos);
    if (this.p.isMixed && this.module.isUsual && expected?.kind === TK.Any && (n.a!.kind === K.Object || n.a!.kind === K.Array)) return this.value(this.coerce(this.expr(n.a!, expected, want), expected!), n.pos);
    if (this.isErased && expected !== null && expected.kind !== TK.Any && (n.a!.kind === K.Object || n.a!.kind === K.Array || n.a!.kind <= K.Str || (n.a!.kind >= K.Null && n.a!.kind <= K.False))) {
      const isMade = n.a!.kind === K.Object || n.a!.kind === K.Array, given = this.expr(n.a!, isMade ? this.ts.any : null, want);
      return !isMade && this.ts.isSubtype(given.type, expected) ? given : this.value(this.coerce(given, this.ts.any), n.pos);
    }
    if (this.p.holdsAll && this.isErased) {
      const given = this.expr(n.a!, this.ts.any, want);
      return given.clo !== null || given.type.kind === TK.Static || given.type.kind === TK.Never ? this.loose(given, null) : this.value(this.coerce(given, this.ts.any), n.pos);
    }
    if (this.p.mixesOpen && this.module.isUsual && n.a!.kind !== K.Array && n.a!.kind !== K.Object && !this.waitsForType(n.a!) && this.typeOf(n.a!).kind === TK.Any) return this.expr(n.a!, this.ts.any, want);
    if (this.module.isOrdinary && expected !== null && (isRef(n.b, "any") || (isRef(n.b, "unknown") && expected.kind !== TK.Any && this.p.guest === null)) && (n.a!.kind === K.Object || n.a!.kind === K.Array)) return this.isUnlike(n.a!, expected) ? this.loose(this.expr(n.a!, null, want), null) : this.expr(n.a!, expected, want);
    if (this.module.isUsual && n.a!.kind === K.As && isRef(n.a!.b, "unknown") && this.isUnlike(n.a!.a!, this.p.resolve(n.b!, this.site))) return this.loose(this.expr(n.a!.a!, null, want), null);
    if (this.module.isUsual && this.p.guest === null && isRef(n.b, "any") && expected !== null && this.areLiterals(expected)) this.p.noteCast(expected, false);
    if (this.module.isOrdinary && (isRef(n.b, "any") || isRef(n.b, "unknown")) && !this.waitsForType(n.a!)) return this.loose(this.expr(n.a!, null, want), null);
    const isParsed = parsesJson(n.a!) && this.module.isUsual;
    if (isParsed) this.doubtIfNoJson(this.p.resolve(n.b!, this.site));
    if (this.mayBeNoRecord(n)?.kind === TK.Any && (expected === null || expected.kind === TK.Any)) return this.value(this.coerce(this.expr(n.a!, this.ts.any, want), this.ts.any), n.pos);
    const isCaught = !n.has(IS_TOLD) && this.isCaught(n.a!);
    if (isCaught && this.p.throwsOthers() && (n === this.lazily || isLenient)) return this.expr(n.a!, null, want);
    const isAnything = this.module.isUsual && this.p.guest === null && !n.has(IS_TOLD) && isRef(n.b, "never");
    if (isAnything && (expected === null || expected.kind === TK.Never || expected.kind === TK.Any)) return this.loose(this.expr(n.a!, expected?.kind === TK.Any ? expected : null, want), null);
    if (n.has(IS_TOLD) && (isRef(n.b, "Iterable") || isRef(n.b, "ArrayLike")) && this.module.isUsual && this.p.guest === null) return isLenient ? this.laxly(n.a!, null, want, lack) : this.expr(n.a!, null, want);
    const spelled = isAnything ? this.ts.any : this.p.resolve(n.b!, this.site), isGivenUp = spelled.kind === TK.Any && this.module.isOrdinary && !this.p.isUntyped && !n.has(IS_TOLD) && expected !== null && this.shapeOf(expected).kind === TK.Array;
    const written = isAnything || isGivenUp ? this.ts.owned(expected!) : spelled;
    if (n.a!.kind === K.Object && !n.has(IS_TOLD) && this.module.isUsual) this.doubtParts(n.a!, written);
    if (n.a!.kind === K.Object && !n.has(IS_TOLD) && this.module.isUsual && this.p.guest === null && this.mayBeTagged(n.a!, written)) this.p.giveUpShape(written), this.fail("type", this.p.because("This object is not a " + written.toString(), written), n.a!.pos);
    if (n.has(IS_TOLD) && (n.has(IS_ASKED) || (isLenient && expected?.kind === TK.Any)) && this.canStayOpen(written)) return isLenient ? this.laxly(n.a!, null, want, lack) : this.expr(n.a!, null, want);
    if (n.has(IS_TOLD) && (isLenient || (n.has(IS_ASKED) && n.a!.kind === K.Call && this.p.guest === null))) {
      const given = n.a!.kind !== K.Index && (endsInRead(n.a!) || n.a!.kind === K.Call) && !written.isNumber() ? this.laxly(n.a!, null, want) : this.expr(n.a!, null, want), isPrepared = n.a!.kind === K.Index ? n.a!.has(MAY_MISS) || given.type.has(TK.Undef) : n.a!.kind === K.Dot && n.a!.has(MAY_MISS);
      const lax = isPrepared ? given : this.orUnseen(n.a!, given, written);
      if (lax !== given) return lax;
      if (!isPrepared && (given.type.kind === TK.Any || given.unseen === this.ts.undef) && endsInRead(n.a!) && !written.has(TK.Undef) && !written.isNumber()) return this.remote(this.lax(this.asTold(given, this.ts.union2(written, this.ts.undef), want), this.ts.undef), !isJson(n.a!));
      return this.lax(this.asTold(given, this.ts.union([written, given.unseen ?? this.ts.never, isPrepared ? this.ts.undef : this.ts.never]), want), given.unseen ?? (isPrepared && !written.has(TK.Undef) ? this.ts.undef : null));
    }
    if (n.has(IS_TOLD) && n.a!.kind === K.Ident && this.scope.find(n.a!.str)?.unseen != null) {
      const lax = this.expr(n.a!, expected, want);
      return this.asTold(lax, this.ts.union2(written, this.ts.filter(lax.type, m => m.isNullish())), want);
    }
    if (n.has(IS_TOLD) && n.has(IS_ASKED) && n.a!.kind === K.Ident && this.p.guest === null) {
      const named = this.expr(n.a!, null, want);
      return this.asTold(named, this.ts.union2(written, this.ts.filter(named.type, m => m.isNullish())), want);
    }
    if (n.has(IS_TOLD) && written.kind === TK.Any && n.a!.kind === K.Call && n.a!.a!.str === "fill" && n.a!.a!.a?.kind === K.New) return this.asTold(this.expr(n.a!, written, want), written, want);
    if (n.has(IS_TOLD)) return this.asTold(this.expr(n.a!, null, want), mayMiss(n.a!) ? this.ts.union2(written, this.ts.undef) : written, want);
    if ((n.has(IS_ASKED) || n === this.unasked) && this.canStayOpen(written) && !this.waitsForType(n.a!) && this.isMoreThan(this.typeOf(n.a!), written)) return (this.ts.guesses!.isBold = true), this.loose(this.expr(n.a!, null, want), null);
    const isPoured = n.a!.kind === K.Array && n.a!.list.at(0)?.kind === K.Spread && this.module.isUsual && this.p.guest === null && this.areLiterals(this.ts.nonNullish(this.shapeOf(written).elem ?? this.ts.any));
    const before = isCaught ? this.asError(this.expr(n.a!, null, want), n) : this.expr(n.a!, (isLenient && this.areLiterals(written)) || this.hasMoreThan(n.a!, written) || isPoured ? null : written, want);
    const isOne = this.module.isUsual && this.p.guest === null && before.clo === null && written.isSingleton() && written.enm === null && !written.isUnit();
    const val = isOne && before.type.kind === TK.Any ? this.castTo(before, written.kind === TK.Int ? this.ts.f64 : this.ts.widen(written), want) : before;
    if (isOne && written.kind === TK.Bool && val.type === this.ts.bool) return val;
    if (n.has(IS_DRAINED) && this.module.isUsual && val.clo === null && this.shapeOf(val.type).kind === TK.Array && this.shapeOf(written).cls?.isTuple === true) return val;
    if (isLenient && val.unseen === val.type) return val;
    if (isCaught && this.shapeOf(written).kind === TK.Struct && this.shapeOf(written).cls!.sym === null) return this.loose(val, null);
    const lax = isLenient && !isCaught && !this.areLiterals(written) ? this.orUnseen(n.a!, val, written) : val;
    if (lax !== val) return lax;
    if (isLenient && this.areLiterals(written) && this.isUntrue(val.type, written)) return this.p.noteCast(written, false), (val.told = written), val;
    const isToken = isOne && (written.kind === TK.Str ? this.isUntrue(val.type, written) : written.kind === TK.Int && val.type.isNumber() && !this.ts.isSubtype(val.type, written));
    if (isToken && written.kind === TK.Int && expected !== null) this.p.noteCastOfNumber(expected);
    if (isToken && written.kind === TK.Str && expected !== null && this.areLiterals(expected)) return this.p.noteCast(expected, false), this.castTo(val, expected, want);
    if (isToken) return val;
    if (isLenient && lack === Lack.Look && val.clo === null && this.isPrimitive(written) && val.type.kind === TK.Union && val.type.members.every(m => m.isNullish() || this.isPrimitive(m)) && !this.ts.isSubtype(this.ts.nonNullish(val.type), written)) return val;
    if (this.module.isUsual && written.enm !== null && val.type.isNumber() && !this.ts.isSubtype(val.type, written)) this.p.noteCast(written, false);
    if (isLenient && lack === Lack.Look && written.enm !== null && val.type.isNumber()) return val;
    const isClaimed = this.module.isUsual && val.clo === null, items = this.shapeOf(written).elem, given = this.shapeOf(val.type).elem;
    if (isClaimed && this.areLiterals(written) && (this.isUntrue(val.type, written) || val.type.kind === TK.Any)) this.p.noteCast(written, val.type.lit);
    if (isClaimed && items !== null && given !== null && this.areLiterals(items) && this.isUntrue(given, items) && n.a!.a?.str !== "keys") this.p.noteCast(items, false);
    const named = isClaimed && items !== null && this.areLiterals(items) && n.a!.a?.str === "keys" && n.a!.list.length === 1 && this.isCalm(n.a!.list[0]) ? this.shapeOf(this.typeOf(n.a!.list[0])).cls : null;
    if (named !== null && named.sym === null && named.fields.some(f => !isReserved(f.name) && !this.ts.isSubtype(this.ts.strLit(f.name), items!))) this.p.noteCast(items!, true);
    if (isClaimed && !this.ts.isSubtype(val.type, written)) this.p.noteCastOfNumber(written);
    if (isClaimed && val.type.has(TK.Bool) && !written.has(TK.Bool) && written.has(TK.Str) && written.members.some(m => m.isNumber()) && this.ts.isSubtype(this.ts.nonNullish(val.type), this.ts.union2(written, this.ts.bool))) this.p.noteCastOfBoolean(n.b!, this.module);
    const hidden = isLenient && val.clo === null && val.type.kind === TK.Union && written.kind !== TK.Any ? this.ts.filter(val.type, m => m.isNullish() && !written.has(m.kind)) : this.ts.never;
    if (hidden.kind !== TK.Never && this.ts.isSubtype(this.ts.owned(val.type), this.ts.union2(written, hidden))) return this.lax(val, hidden);
    const to = this.ts.upgraded(written, val.type);
    const isPart = isClaimed && this.p.guest === null && n === this.lazily && val.type.kind === TK.Union && val.type.members.every(m => m.cls?.isPlaced === true) && this.ts.isSubtype(to, val.type) && to !== val.type;
    if (isPart) return (val.told = to), val;
    const ways = this.shapeOf(val.type), isWay = isClaimed && this.p.guest === null && n === this.lazily && this.arePlain(ways) && this.ts.isSubtype(to, this.ts.owned(ways)) && to !== this.ts.owned(ways);
    if (isWay) return (val.told = val.place !== null || val.type.isView() ? this.ts.borrowed(to) : to), val;
    if (val.clo === null && !val.bigLiteral && this.ts.owned(val.type) === to) return val;
    if (to.kind === TK.Never && this.module.isLib && this.module.seesMore) return this.trapped("nothing is expected here", n.pos);
    const isNew = n.a!.kind === K.Array || (n.a!.kind === K.Call && ["split", "map", "filter", "from"].includes(n.a!.a!.str)), made = isClaimed && isNew && this.p.guest === null && val.type.kind !== TK.Array ? this.shapeOf(val.type) : null;
    if (made?.kind === TK.Array && items !== null && this.shapeOf(to).kind === TK.Array && this.areLiterals(items) && this.isUntrue(made!.elem!, items) && this.narrowsTo(made!.elem!, items)) return this.putAway(this.callGeneric("$narrowedList", [made!.elem!, items], [val], n.pos), null);
    const list = this.module.isUsual && val.type.kind === TK.Array && this.isFresh(val) ? this.shapeOf(to) : null;
    if (list?.kind === TK.Array && !this.ts.isSubtype(val.type, list!) && this.narrowsTo(val.type.elem!, list!.elem!)) return this.putAway(this.callGeneric("$narrowedList", [val.type.elem!, list!.elem!], [val], n.pos), null);
    const pairs = list?.kind === TK.Array && this.p.guest === null ? [val.type.elem!, list!.elem!].map(t => this.p.inside(t).cls).filter(c => c?.isTuple === true) : [];
    const bears = (): void => pairs[0]!.fields.forEach((f, i) => (this.narrowsTo(f.type, pairs[1]!.fields[i].type) ? undefined : this.p.bear(f.type, pairs[1]!.fields[i].type)));
    if (pairs.length === 2 && pairs[0]!.fields.length === pairs[1]!.fields.length && this.teaches(bears)) return this.failLater("type", val.type.toString() + " is taken for " + to.toString(), n.pos, true), this.value(this.temp(to), n.pos);
    const above = this.ts.nonNullish(val.type), isDown = this.module.written >= 0 && this.module.isOrdinary && above.kind === TK.Class && to.kind === TK.Class && above !== to && to.cls!.extendsClass(above.cls!);
    if (isDown && (n === this.lazily || (expected !== null && this.ts.isSubtype(val.type, expected)))) return (val.told = to), val;
    const isAdapted = this.module.isUsual && this.p.guest === null && val.type.kind === TK.Fn && to.kind === TK.Fn && this.losesNothing(val.type, to);
    const isLie = this.module.isOrdinary && !isAdapted && val.clo === null && !val.bigLiteral && !this.isFresh(val) && !this.ts.isSubtype(this.ts.owned(val.type), to) && !this.overlaps(this.ts.owned(val.type), to);
    if (isLie) return this.loose(val, null);
    return this.module.isOrdinary && this.module.written >= 0 && this.ts.owned(val.type).kind === TK.Union && (to.kind === TK.Union || (to.kind > TK.Any && this.p.guest === null)) ? this.asTold(val, to, want) : this.castTo(val, to, want);
  }

  /** A cast that is not needed where it stands */
  protected unasked: Node | null = null;

  /** What is said to be a `written` and may be anything need not be tested before it is used as one. */
  protected canStayOpen(written: Type): boolean {
    if (!this.module.isUsual || this.p.guest !== null || (this.ts.guesses!.isTimid && !this.isErased)) return false;
    return [written, ...written.members].every(m => m.kind === TK.Union || m.isNullish() || this.isPrimitive(m) || this.shapeOf(m).kind === TK.Array || this.shapeOf(m).cls?.isTuple === true);
  }

  protected isMoreThan(given: Type, written: Type): boolean {
    return given.kind === TK.Any || (given.kind === TK.Union && !this.ts.isSubtype(this.ts.nonNullish(given), written) && given.members.every(m => m.isNullish() || this.isPrimitive(m)));
  }

  /** It is a literal with all that `written` asks for, and with more */
  private hasMoreThan(n: Node, written: Type): boolean {
    if (n.kind !== K.Object || !this.module.isUsual || this.p.guest !== null || n.list.some(p => p.kind !== K.Prop || p.has(F.Computed) || p.b?.kind === K.Func)) return false;
    const all = this.literalTypes(written), names = n.list.map(p => this.propName(p));
    return all.length === 1 && all[0].kind === TK.Struct && all[0].cls!.sym === null && !this.literalFits(n, all[0]) && all[0].cls!.fields.every(f => f.optional || names.includes(f.name));
  }

  /** What stands in for a `from` as a `to` passes on all arguments and every result. */
  private losesNothing(from: Type, to: Type): boolean {
    return (to.hasRest || (!from.hasRest && from.params.length <= to.params.length)) && (to.ret!.kind === TK.Any || this.ts.isSubtype(from.ret!, to.ret!));
  }

  areLiterals(t: Type): boolean {
    const there = this.ts.nonNullish(t);
    return there.kind === TK.Union ? there.members.every(m => this.areLiterals(m)) : there.kind === TK.Str && there.lit;
  }

  /** It may be another text than the literals. */
  isUntrue(given: Type, literals: Type): boolean {
    const there = this.ts.nonNullish(given);
    return there.kind !== TK.Never && this.isText(there) && !this.ts.isSubtype(there, literals);
  }

  /** By tests, and nobody can tell the copy */
  private narrowsTo(from: Type, to: Type): boolean {
    const isTuple = (t: Type): boolean => t.kind === TK.Struct && t.cls!.isTuple;
    if (isTuple(from) && isTuple(to)) return from.cls!.fields.length === to.cls!.fields.length && from.cls!.fields.every((f, i) => this.narrowsTo(f.type, to.cls!.fields[i].type));
    return this.ts.isCopy(from) && this.ts.isCopy(to) && from.kind !== TK.Struct && (this.ts.isSubtype(this.p.missed.has(to) ? this.subtract(to, this.ts.undef) : to, from) || this.ts.isSubtype(from, to));
  }

  waitsForType(n: Node): boolean {
    return n.kind === K.Object || n.kind === K.Array || n.kind === K.Null || n.kind === K.Func || (n.kind === K.Ident && n.str === "undefined");
  }

  /** `(x as T).name` */
  private isPeek(n: Node): boolean {
    const cast = n.a!;
    return this.module.isOrdinary && n.kind === K.Dot && cast.kind === K.As && cast.b !== null && !cast.has(IS_TOLD) && !this.waitsForType(cast.a!);
  }

  /** A list passes for a record. */
  private mayBeNoRecord(cast: Node): Type | null {
    if (cast.kind !== K.As || cast.b === null || cast.has(IS_TOLD) || !this.module.isUsual || this.p.guest !== null || this.isErased || ![K.TRef, K.TObject, K.TUnion].includes(cast.b.kind) || cast.a!.kind === K.Object) return null;
    const written = this.p.resolve(cast.b!, this.site), record = [written, ...written.members].find(m => this.isRecord(m));
    if (record === undefined || this.waitsForType(cast.a!)) return null;
    const item = this.shapeOf(record).cls!.targs[0], isBoth = cast.a!.kind === K.Cond && [cast.a!.b!, cast.a!.c!].some(e => e.kind === K.Array), given = isBoth ? this.ts.any : this.typeOf(cast.a!);
    return given.kind === TK.Any || [given, ...given.members].some(m => this.shapeOf(m).kind === TK.Array || this.shapeOf(m).cls?.isTuple === true) ? item : null;
  }

  /** `(x as Record<string, T>)[key]` */
  private itemClaimed(n: Node): Type | null {
    return n.kind === K.Index ? this.mayBeNoRecord(n.a!) : null;
  }

  /** What is expected of it is the type of where it goes. */
  protected stored: Node | null = null;

  /** It reads what holds anything, and may find nothing. */
  private owes(n: Node, expected: Type): boolean {
    if (!this.module.isUsual || this.p.guest !== null || this.isTarget || expected.kind === TK.Any || expected.isRaw || expected.has(TK.Undef) || !this.ts.isCopy(expected)) return false;
    const shape = this.shapeOf(this.typeOf(n.a!));
    return (shape.kind === TK.Array ? shape.elem! : this.isRecord(shape) ? shape.cls!.targs[0] : shape).kind === TK.Any;
  }

  /** TypeScript takes the values of the record to be there. */
  protected hidesNothing(record: Type): boolean {
    return !this.shapeOf(record).cls!.targs[0].has(TK.Undef) || this.p.isRoomy(this.shapeOf(record));
  }

  private isCaught(n: Node): boolean {
    return n.kind === K.Ident && this.scope.find(n.str)?.isCaught === true && this.module.isUsual && this.p.guest === null;
  }

  /** Which kind of error it is need not be true. */
  private asError(val: Val, cast: Node): Val {
    const error = this.p.classOf(this.p.lib("Error"), []), to = this.p.resolve(cast.b!, this.site);
    const isShape = this.shapeOf(to).kind === TK.Struct && this.shapeOf(to).cls!.sym === null;
    return val.type.kind !== TK.Any || (isShape && this.p.throwsOthers()) ? val : this.checkedPart(val, isShape || (to.kind === TK.Class && to.cls!.extendsClass(error.cls!)) ? error : to, Want.Borrow);
  }

  /** A cast means nothing in JavaScript. */
  private loose(val: Val, cast: Node | null, mayMiss: boolean = true): Val {
    if (cast !== null && this.isCaught(cast.a!)) return this.p.throwsOthers() ? val : this.loose(this.asError(val, cast), null);
    if (cast !== null && val.type.kind === TK.Any && this.mayBeNoRecord(cast) !== null) return val;
    if (cast !== null && val.type.has(TK.Any)) return isRef(cast.b, "any") || (mayMiss && this.module.isUsual && this.p.guest === null) || (this.module.isUsual && cast.b!.kind === K.TObject && cast.b!.list.every(m => m.has(F.Optional))) ? val : this.castTo(val, this.p.resolve(cast.b!, this.site), Want.Borrow);
    const from = this.ts.nonNullish(val.type), to = cast !== null && from.kind === TK.Class && cast.b!.kind === K.TRef ? this.p.resolve(cast.b!, this.site) : null;
    if (to?.kind === TK.Class && to !== from && to!.cls!.extendsClass(from.cls!) && !mayMiss) return this.checkedPart(val, to!, Want.Borrow);
    val.isLoose = true;
    return val;
  }

  private lacks(m: Type, name: string, pos: i32): boolean {
    const shape = this.shapeOf(m);
    if (shape.kind === TK.Any || shape.isUnit() || this.isRecord(m) || this.hasMember(m, name) || this.isForeign(m)) return false;
    let isOwn = shape.cls !== null && shape.kind !== TK.Str && !shape.cls.isTuple;
    for (let at = shape.cls; at !== null; at = at.base) isOwn &&= at.module?.isLib !== true;
    if (isOwn) return !this.tellsOf(m, name, true, pos);
    if (shape.cls?.sym?.name === "$Uint8Array" && isStandard("Buffer", name)) return false;
    return !this.p.asksJs(this.module) && !this.isBuiltIn(shape, name) && !isReserved(name) && shape.kind !== TK.Static && shape.kind !== TK.Fn && !(shape.kind === TK.Class && this.p.isRedefined(shape.cls!.decl!, name));
  }

  /** JavaScript gives it to what is made as a `shape`, whether the library does or not. */
  /** Only the library has it. */
  isUnknownToJs(t: Type, owner: ClassInfo, name: string): boolean {
    return t === this.p.big || (owner.sym?.module.isLib === true && !name.startsWith("$") && !isStandard(owner.sym!.name, " ") && !this.isBuiltIn(t, name));
  }

  isOnlyForBytes(shape: Type, name: string): boolean {
    return ["toHex", "toBase64", "setFromHex", "setFromBase64"].includes(name) && !["", "Uint8Array"].includes((shape.cls?.field("$items")?.type ?? shape).name);
  }

  isBuiltIn(shape: Type, name: string): boolean {
    const kind = shape.cls?.sym?.name.startsWith("$Held") === true ? "function" : this.typeofName(shape), isList = shape.elem !== null || shape.cls?.isTuple === true;
    if (INHERITED.includes(name) || (isIndex(name) && (isList || kind === "string" || shape.cls?.field("$items") != null))) return true;
    if (kind !== "object") return isStandard(kind, name);
    if (this.isOnlyForBytes(shape, name)) return false;
    if (isList) return isStandard(shape.elem !== null && shape.name !== "" ? "$View" : "Array", name);
    for (let at = shape.cls; at !== null; at = at.base) {
      if (at.sym !== null && at.module!.isLib && !(at.sym.name.startsWith("$") && at.base !== null) && isStandard(at.sym.name, name)) return true;
    }
    return false;
  }

  /** TypeScript knows it for a `to`. */
  asTold(val: Val, to: Type, want: Want): Val {
    const from = this.ts.owned(val.type), isWide = from.kind === TK.Union || from.kind === TK.Class || from.kind === TK.Any;
    if (from.kind === TK.Any && this.p.guest !== null && this.module.isUsual && !this.p.guest.border.needsNoFace(to, val.isNew)) return val;
    if (from.kind === TK.Any && (to.kind === TK.Undef || this.p.mixesOpen)) return val;
    if (from.kind === TK.Any && val.clo === null && !this.overlaps(from, to)) this.p.bear(from, to);
    if (val.clo !== null || !isWide || to.kind === TK.Any || this.ts.isSubtype(from, to) || !this.overlaps(from, to) || to.cls?.isMeta === true) return val;
    for (const t of this.p.guest === null ? from.members : []) if (t.kind === TK.Class) this.p.resolveClass(t.cls!);
    const isNoted = from.kind === TK.Union && this.teaches(() => this.p.bear(from, to));
    if (isNoted || (this.ts.guesses?.hasNewBearers === true && (this.p.guest !== null || (this.p.isUntyped && this.ts.guesses!.stage !== Stage.Look)))) return this.failLater("type", from.toString() + " is taken for " + to.toString(), val.pos, true), this.value(this.temp(to), val.pos);
    for (const t of [to, ...to.members]) if (t.kind === TK.Class) this.p.resolveClass(t.cls!);
    const isList = (t: Type): boolean => (this.shapeOf(t).kind === TK.Array ? this.shapeOf(t).elem!.kind !== TK.Never : t.cls?.field("$items") != null || this.shapeOf(t).cls?.isTuple === true);
    const unmet = from.kind === TK.Union && [to, ...to.members].some(t => isList(t) && !this.overlaps(from, t)) ? this.ts.filter(from, isList) : this.ts.never;
    const isMeant = (m: Type): boolean => this.p.guest === null && [to, ...to.members].some(t => this.p.inside(t).kind === TK.Array && this.p.mayBeMeant(this.p.inside(m), this.p.inside(t)) && !this.ts.isSubtype(this.p.inside(m).elem!, this.ts.str)) && !to.members.includes(m);
    const isPromise = (t: Type): boolean => t.kind === TK.Class && t.cls!.sym === this.p.lib("Promise"), isAwaited = (m: Type): boolean => this.p.guest === null && isPromise(m) && !this.overlaps(m, to) && [to, ...to.members].some(isPromise);
    const isVague = (t: Type): boolean => t.kind === TK.Any || t.kind === TK.Never;
    const isTwin = (m: Type): boolean => this.p.guest === null && m.kind === TK.Class && m.cls!.sym !== null && [to, ...to.members].some(t => t !== m && t.cls?.sym === m.cls!.sym && m.cls!.targs.every((a, i) => a === t.cls!.targs[i] || isVague(a)));
    const isLike = (m: Type): boolean => this.p.guest === null && [to, ...to.members].some(t => !this.overlaps(from, t) && this.p.looksLike(m, t));
    const functions = from.kind === TK.Union ? this.ts.filter(from, m => (m.kind === TK.Fn ? to.has(TK.Fn) : isMeant(m) || isAwaited(m) || isTwin(m) || isLike(m))) : this.ts.never;
    const part = this.castTo(val, from.kind === TK.Union ? this.ts.union([this.intersect(from, to), unmet, functions]) : to, want);
    part.key = val.key;
    part.root = val.root;
    part.rootWrites = val.rootWrites;
    part.deps = val.deps.slice();
    return part;
  }

  text(val: Val): Val {
    if (val.type.kind === TK.Str) return this.settle(val);
    if (this.isUntyped && val.clo !== null) return this.text(this.value(this.coerce(val, this.ts.any), val.pos));
    this.mustBeData(val, "Its text is asked for");
    if (this.hasForeign(val.type)) return this.callLib("$textOfAny", [val], val.pos);
    if (this.isText(val.type)) return this.value(this.coerce(val, this.ts.str), val.pos);
    return this.callLib(this.module.seesMore ? "$textOf" : "$str", [val], val.pos);
  }

  /** The error is where the function or the class has been written. */
  private tester(val: Val): Val {
    return this.isUntyped && (val.clo !== null || (val.type.kind !== TK.Static && val.type.cls?.isMeta !== true)) ? this.settle(this.value(this.coerce(val, this.ts.any), val.pos)) : val;
  }

  mustBeData(val: Val, why: string): void {
    const s = val.type.kind === TK.Static ? val.type.sym : null;
    if (val.clo !== null && val.clo.proto.module.isUsual && !this.isUntyped) this.p.fail("unsupported", why, val.clo.proto.module, val.clo.proto.node.pos);
    if (val.clo === null && s?.kind === SK.Class && s!.module.isUsual) this.p.fail("closed", why, s!.module, s!.node.pos);
  }

  private summand(val: Val): Val {
    if (this.isUntyped && (val.clo !== null || val.type.kind === TK.Fn)) return this.summand(this.value(this.coerce(val, this.ts.any), val.pos));
    if (this.hasMember(val.type, "$primitive")) return this.text(val);
    const isAsked = (name: string): boolean => this.mayHave(val.type, name) || (this.p.isOverridden(name) && !this.isPrimitive(val.type) && this.mayHaveSide(val));
    if (this.servesUsual && (isAsked("valueOf") || isAsked("@@toPrimitive"))) return this.dynamic("summand", [this.value(this.coerce(val, this.ts.any), val.pos)], val.pos);
    if (this.mayHave(val.type, "valueOf")) this.fail("unsupported", "'+' would ask 'valueOf'. Write String(x)", val.pos);
    return this.text(val);
  }

  concat(a: Val, b: Val, pos: i32): Val {
    if (a.type.lit && b.type.lit) return this.value(this.string(a.type.str + b.type.str), pos);
    if (a.type.lit && a.type.str === "") return b;
    if (b.type.lit && b.type.str === "") return a;
    return this.callLib(this.p.runsScripts ? "$addTexts" : "$concat", [a, b], pos);
  }

  /** An integer stands for its digits. */
  private piece(val: Val, otherwise: (val: Val) => Val): Val {
    if (val.type.kind !== TK.Int || val.type.open !== null) return otherwise(val);
    const whole = this.coerce(val, this.ts.int), digits = this.value(this.temp(this.ts.int), val.pos);
    this.mov(digits.v!, whole, val.pos);
    this.cur.last().negates = digits.isSpelled = true;
    return digits;
  }

  private joined(pieces: Val[], pos: i32): Val {
    const all: Val[] = [];
    for (const p of pieces) {
      if (p.type.lit && all.at(-1)?.type.lit === true) all.push(this.concat(all.pop()!, p, pos));
      else if (!p.type.lit || p.type.str !== "") all.push(p);
    }
    if (all.length === 0) return this.value(this.string(""), pos);
    if (all.length === 1) return all[0].isSpelled ? this.text(all[0]) : all[0];
    if (all.length === 2 && !all.some(p => p.isSpelled || p.type.lit)) return this.concat(all[0], all[1], pos);
    const sum = this.callLib("$sum", all.slice(0, 8).map(p => (p.isSpelled ? p : this.value(this.coerce(p, this.ts.str), pos))), pos);
    return this.joined([sum, ...all.slice(8)], pos);
  }

  private piecesOf(n: Node): Val[] {
    return n.list.map(p => (p.kind === K.Quasi ? this.value(this.string(p.str), p.pos) : this.piece(this.laxly(p, null, Want.Borrow, Lack.Look), v => this.text(v))));
  }

  private template(n: Node): Val {
    return this.joined(this.piecesOf(n), n.pos);
  }

  mayBeSymbol(t: Type): boolean {
    return this.module.seesMore && [t, ...t.members].some(m => m.kind === TK.Any || (m.kind === TK.Class && this.typeofName(m) === "symbol"));
  }

  private addend(n: Node, hint: Type | null, beside: Type | null, astray: Target | null, pos: i32): Val {
    const isConversion = n.kind === K.Call && n.a!.kind === K.Ident && n.a!.str === "String" && n.list.length === 1 && n.list[0].kind !== K.Spread;
    if (!isConversion || this.scope.find("String") !== null || this.module.scope.has("String")) return beside === null || (this.isErased ? this.ts.nonNullish(beside) : beside).isNumber() ? this.numeric(n, hint, B.Add, astray, this.isAmongDoubles(B.Add, pos, beside)) : this.isErased ? this.numeric(n, hint, B.Lt) : this.laxly(n, hint, Want.Borrow, Lack.Look);
    return this.piece(this.laxly(n.list[0], null, Want.Borrow, Lack.Look), v => (this.mayBeSymbol(v.type) ? this.callLib("$stringOf", [v], v.pos) : this.text(v)));
  }

  private sumShown: Node | null = null;

  /** The pieces of `a + b + c` if it is text, or else its value. */
  private addends(n: Node, hint: Type | null, astray: Target | null = null): Val[] {
    const isShown = n === this.sumShown, isClaim = (e: Node): boolean => e.kind === K.As && !e.has(IS_TOLD) && isRef(e.b, "number") && (this.typeOf(e.a!).has(TK.Str) || this.typeOf(e.a!).kind === TK.Any);
    if (isShown) this.sumShown = n.a;
    if ((isShown || hint?.has(TK.Str) === true) && [n.a!, n.b!].some(isClaim) && this.module.isUsual && this.p.guest === null) {
      const side = (e: Node): Val => this.expr(isClaim(e) ? e.a! : e, null, Want.Borrow);
      return [this.arithmetic(B.Add, this.settle(side(n.a!)), side(n.b!), n.pos)];
    }
    const isSum = n.a!.kind === K.Binary && n.a!.op === T.Plus, matters = this.module.isUsual && this.p.guest === null && (astray !== null || this.mayBeNaN(n.a!) || (!isSum && (n.a!.kind === K.As || this.mayLack(n.a!))));
    const beside = !matters || n.b!.kind === K.Num ? null : this.typeOf(n.b!), first = beside === null || beside.isNumber() ? astray : null;
    const isOne = isSum && (first !== null ? !this.isIdle(n.b!) : this.mayBeNaN(n.a!) && beside !== null) && this.typeOf(n.a!).isNumber();
    const left = isSum && !isOne ? this.addends(n.a!, hint, first !== null && this.isIdle(n.b!) ? first : null) : [this.settle(this.ahead([n.b!], first, miss => this.addend(n.a!, hint, beside, miss, n.pos)))], before = left[0].isSpelled ? this.ts.str : left[0].type;
    let right = this.addend(n.b!, hint, this.module.isUsual && !(this.isUntyped && this.isBig(before)) ? before : null, before.isNumber() ? astray : null, n.pos);
    for (const v of [left[0], right]) if (v.unseen === null && this.lacksRoomOf(this.ts.str, v.type) && this.isText(this.subtract(v.type, this.ts.undef))) this.lax(v, this.ts.undef);
    const keeps = (): boolean => [left[0], right].some(v => v.isSpelled || this.isText(v.type) || v.type.kind === TK.Any || this.isMixed(v.type) || (v.isSure && v.type.has(TK.Str)) || (v.unseen === null && this.shapeOf(v.type).kind === TK.Array));
    const isDouble = (v: Val): boolean => this.ts.nonNullish(v.type).kind === TK.F64 && this.ts.guesses!.stage !== Stage.Look;
    const isTextOrNothing = (v: Val): boolean => v.unseen !== null && this.isText(this.subtract(v.type, v.unseen));
    if (!keeps() && isShown && [left[0], right].some(isTextOrNothing)) return [this.converting(B.Add, left[0], right, n.pos)];
    if (!keeps() && [left[0], right].every(isTextOrNothing)) {
      const texts = [left[0], this.settle(right)];
      this.callLib("$oneIsText", texts, n.pos);
      return texts.map(v => this.piece(v, w => this.summand(w)));
    }
    if (!keeps() && left[0].unseen !== null && !isDouble(left[0])) left[0] = this.seen(this.settle(this.asReckoned(left[0])));
    if (!keeps() && right.unseen !== null && !isDouble(right)) right = this.seen(this.asReckoned(right));
    const both = [left[0], right];
    if (both.some(v => v.isSpelled || this.isText(v.type)) && !both.some(v => v.type.kind === TK.Never || v.type.kind === TK.Any)) {
      return [...left, right].map(v => (v.isSpelled ? v : this.piece(v, w => this.summand(w))));
    }
    const a = left.length > 1 || left[0].isSpelled ? this.joined(left, n.pos) : left[0], b = right.isSpelled ? this.text(right) : right;
    if (this.sumsFor.has(n) && this.p.guest === null && this.module.isUsual && [a, b].some(v => v.type.kind === TK.Any) && [a, b].every(v => v.clo === null && (v.type.kind === TK.Any || v.type.isNumber()))) return [this.dynamic(this.sumsFor.get(n)!, [a, b], n.pos)];
    this.wrapping = this.modular.has(n);
    const sum = this.arithmetic(B.Add, a, b, n.pos);
    this.wrapping = false;
    return [sum];
  }

  private appended(text: Val, more: Node): Val {
    const isSum = more.kind === K.Binary && more.op === T.Plus, pos = more.pos;
    const given = isSum ? this.addends(more, text.type) : more.kind === K.Template ? this.piecesOf(more) : [this.laxly(more, text.type, Want.Borrow, Lack.Look)];
    if (given.length === 1 && (this.module.isLib || given[0].type.kind !== TK.Str)) return this.arithmetic(B.Add, text, given[0], pos);
    const pieces = given.length > 8 ? [this.joined(given, pos)] : given.filter(p => !p.type.lit || p.type.str !== "").map(p => this.settle(p));
    const j = new Join(), short = this.target(), long = this.target();
    this.plainBranch(this.rvalue(this.callLib("$isShort", [text], pos)), short, long, pos);
    if (this.start(short)) this.arm(j, this.joined([text, ...pieces], pos));
    if (this.start(long)) this.arm(j, this.callLib("$appended", [text, ...pieces.map(p => (p.isSpelled ? p : this.value(this.coerce(p, this.ts.str), pos)))], pos));
    return this.finish(j, null, Want.Borrow, pos);
  }

  /** An empty value that the scope drops. */
  blank(t: Type, pos: i32): Val {
    const ins = this.emitTo(Op.Zero, t, pos);
    return this.fresh(ins.dst!, pos);
  }

  /** An array with room for so many. */
  blankFor(t: Type, count: int, pos: i32): Val {
    const result = this.blank(t, pos);
    if (count > 0) this.callLib("makeRoom", [result, this.value(this.p.constant(this.ts.u32, count, ""), pos)], pos);
    return result;
  }

  private asLoose(val: Val, pos: i32, what: int): Var {
    return val.clo !== null ? this.rvalue(val) : this.coerce(val, this.loosened(this.ts.owned(val.type), pos, what));
  }

  private asKeptConstant(val: Val, pos: i32, what: int): Var {
    return val.clo === null && val.type.isNumber() ? this.coerce(val, this.asConstant(val.type, pos, what)) : this.consume(val);
  }

  /** The map that is made of them */
  protected readonly pairsOf = new Map<Node, Type>();

  private tupleLiteral(n: Node, expected: Type | null): Val {
    const parts: Var[] = [];
    for (let i = 0; i < n.list.length; i++) {
      if (expected !== null) parts.push(this.module.isUsual ? this.operandFor(n.list[i], this.pairsOf.get(n) ?? expected, i, expected.cls!.fields[i].type) : this.operandLike(n.list[i], expected.cls!.fields[i].type));
      else if (n.has(IS_CONST)) parts.push(this.asKeptConstant(this.seize(this.toKeep(n.list[i], null, null, Want.Own)), n.pos, -200 - i));
      else if (n.has(IS_TUPLE)) parts.push(this.asLoose(this.seize(this.asItComes(n.list[i], Want.Own)), n.pos, -200 - i));
      else parts.push(this.rvalue(this.expr(n.list[i], null, Want.Borrow)));
    }
    for (const f of expected?.cls!.fields.slice(parts.length) ?? []) parts.push(this.coerce(this.nothing(n.pos), f.type));
    const fits = expected !== null && parts.every((v, i) => v.type === expected.cls!.fields[i].type || !this.ts.holdsSecret(v.type));
    return this.pack(fits ? expected! : this.p.tuple(parts.map(v => v.type)), parts, n.pos);
  }

  pack(type: Type, parts: Var[], pos: i32): Val {
    const result = this.blank(type, pos);
    for (let i = 0; i < parts.length; i++) {
      this.store(this.fieldPlace(this.varPlace(result.v!), type.cls!.fields[i]), parts[i], true, pos);
    }
    return result;
  }

  /** What a literal in a place that expects `t` should be. */
  literalTypes(t: Type | null): Type[] {
    if (t === null) return [];
    const o = this.ts.owned(t);
    return (o.kind === TK.Union ? o.members.slice() : [o]).map(m => (m.isPart() ? this.ts.writable(m) : this.shapeOf(m)));
  }

  /** A long list of integers is data, not code. */
  private packed(n: Node): string | null {
    if (n.list.length < 16) return null;
    const units: int[] = [];
    for (const e of n.list) {
      if (e.kind !== K.Num || e.num >>> 0 !== e.num) return null;
      units.push(e.num & 0xffff, e.num >>> 16);
    }
    return units.map(u => String.fromCharCode(u)).join("");
  }

  private areOfManyKinds(items: Node[]): boolean {
    if (items.length < 2 || items.length > 8 || !items.every(e => this.isCalm(e)) || !items.some(e => this.mayLack(e))) return false;
    return new Set<string>(items.map(e => this.typeofName(this.ts.nonNullish(this.typeOf(e))))).size > 1;
  }

  /** Only the type checker expects something of it. */
  private hinted: Node | null = null;

  private arrayLiteral(n: Node, expected: Type | null): Val {
    if (expected !== null && expected.room > 0 && expected.name === "" && n.list.every(e => e.kind !== K.Spread)) return this.inlineLiteral(n, expected);
    if (this.module.isUsual && this.p.guest === null && n.list.some(e => e.kind === K.Omitted)) return this.withGaps(n, expected);
    const options = this.literalTypes(expected);
    const tuples = options.filter(t => t.kind === TK.Struct && t.cls!.isTuple && t.cls!.fields.length >= n.list.length && t.cls!.fields.slice(n.list.length).every(f => f.optional));
    const tuple = (tuples.length > 1 && this.module.isUsual ? tuples.find(t => n.list.every((e, i) => !this.isCalm(e) || this.overlaps(this.typeOf(e), t.cls!.fields[i].type))) : undefined) ?? tuples.at(0);
    if (tuple !== undefined) return this.tupleLiteral(n, tuple);
    const fitting = options.filter(t => t.kind === TK.Array), holds = (t: Type): boolean => this.module.isUsual && this.p.guest === null && n.list.every(e => e.kind === K.Spread || !this.isCalm(e) || this.ts.isSubtype(this.ts.owned(this.typeOf(e)), t.elem!));
    let type = options.find(t => t.kind === TK.Array && t.elem!.kind === TK.Any && n.list.length === 0) ?? (fitting.length > 1 ? fitting.find(holds) : undefined) ?? fitting.at(0) ?? (this.isErased ? this.ts.array(this.ts.any) : null);
    if (type === null && n.has(IS_TUPLE) && expected?.kind === TK.Any && this.module.isUsual && this.p.guest === null) type = this.ts.array(expected!);
    if (type !== null && n.has(IS_SIFTED) && n === this.hinted && !type.elem!.isNumber() && this.p.guest === null) type = this.ts.array(this.ts.union2(type.elem!, this.ts.undef));
    if (type !== null && n.has(IS_SIFTED | IS_SPENT) && n === this.hinted && !type.elem!.isNumber()) type = this.withClaimsOf(n.list, type);
    if (type === null && n.has(IS_TUPLE | IS_CONST) && n.list.length <= 64 && n.list.every(e => e.kind !== K.Spread)) return this.tupleLiteral(n, null);
    if (type === null && expected?.kind === TK.Any && this.p.guest !== null && this.module.isUsual) return this.listOfJs(n);
    if (type === null && (n.has(IS_OPEN) || (this.ts.guesses?.vague.size ?? 0) > 0) && expected?.kind === TK.Any) type = this.ts.array(expected!);
    if (type === null && n.list.length === 0 && this.module.isUsual && this.literalTypes(expected).some(t => t.cls?.field("$items") != null)) return this.callLib("$noMatches", [], n.pos);
    if (type === null && n.list.length === 0 && this.module.isUsual) type = this.ts.array(expected?.kind === TK.Any ? expected! : this.ts.never);
    const table = type === null || type.elem!.isNumber() ? this.packed(n) : null;
    if (table !== null) {
      const result = this.blank(type ?? this.ts.array(this.loosened(this.ts.int, n.pos, -6)), n.pos);
      this.callLib("$unpack", [result, this.value(this.string(table), n.pos)], n.pos);
      return result;
    }
    if (type !== null && n.list.length <= 32 && n.list.every(e => e.kind !== K.Spread)) {
      const wanted = type.elem!;
      const given = n.list.map(e => (this.ts.isCopy(wanted) ? this.value(this.operandFor(e, type!, 0, wanted, n.has(IS_SIFTED)), e.pos) : this.fresh(this.operandFor(e, type!, 0, wanted, n.has(IS_SIFTED)), e.pos)));
      const result = this.blankFor(type, given.length, n.pos);
      for (let i = 0; i < given.length; i++) this.callLib("$push", [result, given[i]], n.list[i].pos);
      return result;
    }
    if (type !== null) {
      const result = this.blankFor(type, roomFor(n.list), n.pos);
      for (const e of n.list) {
        if (e.kind === K.Spread) this.callLib("$spread", [result, this.pouredInto(type, this.withItems(this.expr(e.a!, null, Want.Borrow), "a", "...", e.pos))], e.pos);
        else this.callLib("$push", [result, this.toKeep(e, type, type.elem, Want.Own)], e.pos);
      }
      return result;
    }
    if (n.list.length === 0) this.fail("type", "An empty array needs a type", n.pos);
    const parts: Val[] = [], hasRoom = this.module.isUsual && this.p.guest === null && (n.has(IS_SIFTED) || n.list.some(givesNothing) || this.areOfManyKinds(n.list));
    let elem = this.ts.never, isOdd = false;
    const isEmpty = (e: Node): boolean => e.kind === K.Array && e.list.length === 0, full = this.module.isUsual && n.list.some(isEmpty) ? n.list.find(e => e.kind === K.Array && !isEmpty(e)) : undefined;
    const like = full === undefined ? null : this.typeMadeBy(() => this.expr(full, null, Want.Own));
    for (const e of n.list) {
      const isOpen = expected?.kind === TK.Any && this.module.isUsual && this.p.guest === null && (e.kind === K.Array || e.kind === K.Object);
      const found = like !== null && isEmpty(e) ? this.expr(e, like, Want.Own) : isOpen ? this.expr(e, expected, Want.Own) : e.kind === K.Spread ? this.withItems(this.expr(e.a!, null, Want.Own), "a", "...", e.pos) : hasRoom ? this.withRoom(this.laxly(e, null, Want.Own, Lack.Look)) : this.asItComes(e, Want.Own, !n.has(IS_SPENT) || this.scope.find(e.str)?.isClaimed !== true), given = found.clo === null && this.isClassName(found.type) ? this.metaValue(found.type.sym!, e.pos) : found;
      isOdd ||= hasRoom && given.isOdd;
      let part = e.kind === K.Spread ? this.settle(given) : this.seize(given);
      if (e.kind === K.Spread && this.shapeOf(part.type).kind !== TK.Array) part = this.callLib("$collect", [part], e.pos);
      else if (e.kind === K.Spread) part = this.spreadNow(part, n.list.slice(parts.length + 1));
      if (part.clo !== null || part.bigLiteral) part = this.value(this.rvalue(part), e.pos);
      elem = this.ts.union2(elem, e.kind === K.Spread ? (this.shapeOf(part.type).elem ?? (this.p.isMixed ? this.ts.any : this.ts.never)) : this.ts.widen(this.ts.owned(part.type)));
      parts.push(part);
    }
    if (n.list.some(e => e.kind !== K.Spread) && !isOdd) elem = this.loosened(elem, n.pos, -6);
    if (parts.length === 1 && n.list[0].kind === K.Spread && this.isFresh(parts[0]) && !this.tellsHoles(this.shapeOf(parts[0].type))) return parts[0];
    type = this.ts.array(elem);
    const result = this.blankFor(type, roomFor(n.list), n.pos);
    for (let i = 0; i < parts.length; i++) this.callLib(n.list[i].kind === K.Spread ? "$spread" : "$push", [result, parts[i]], n.pos);
    return result;
  }

  /** `[a, , b]` */
  private withGaps(n: Node, expected: Type | null): Val {
    const full = new Node(K.Array, n.pos), list = this.literalTypes(expected).find(t => t.kind === TK.Array);
    full.end = n.end;
    full.list.push(...n.list.map(e => (e.kind === K.Omitted ? named("undefined", e) : e)));
    const make = (): Val => this.arrayLiteral(full, list === undefined ? null : this.p.withHoles(list)), type = this.ts.owned(this.shapeOf(this.typeMadeBy(make)));
    if (this.mayBeHoley(type)) this.fail("erased", "This has holes", n.pos);
    if (!this.tellsHoles(type) || n.list.some(e => e.kind === K.Spread)) return this.callLib("$noteHoles", [], n.pos), make();
    const result = this.blank(type, n.pos);
    this.p.hasHoles(type);
    for (const [i, e] of n.list.entries()) this.callLib(e.kind === K.Omitted ? "$lengthen" : "$push", [result, this.value(e.kind === K.Omitted ? this.number(i + 1) : this.operandFor(e, type, 0, type.elem!), e.pos)], e.pos);
    return result;
  }

  private inlineLiteral(n: Node, t: Type): Val {
    this.coerce(this.value(this.number(n.list.length), n.pos), this.ts.range(t.room, t.room));
    const given = n.list.map(e => this.operand(e, t.elem!)), made = this.blank(t, n.pos);
    for (let i = 0; i < given.length; i++) this.store(this.varPlace(made.v!).extend(new Proj(PK.Index, null, this.number(i), t, t.elem!)), given[i], true, n.pos);
    return made;
  }

  /** Of a key in brackets that is a constant */
  private computedName(key: Node): string | null {
    const isPlain = key.kind === K.Str || key.kind === K.Num || key.kind === K.Ident || (key.kind === K.Dot && key.a!.kind === K.Ident);
    const t = isPlain ? this.expr(key, null, Want.Borrow).type : this.ts.never;
    return !t.isSingleton() || t.isUnit() || t.kind === TK.Bool || isTaken(t.str) ? null : t.kind === TK.Int ? String(t.lo) : t.str;
  }

  /** Without types a function is told its name when it is put under its key. */
  mustHaveName(p: Node): void {
    if (this.p.isMixed && this.p.words.has("name") && p.b !== null && bare(p.b).raw === BY_KEY + PERHAPS) this.fail("unsupported", "What this function is called is not known", p.pos);
  }

  propName(p: Node): string {
    if (p.has(F.Computed)) this.mustHaveName(p);
    if (p.has(F.Computed)) return this.computedName(p.a!) ?? this.fail("unsupported", "A computed key needs a Map", p.pos);
    return p.a!.kind === K.Num ? String(p.a!.num) : p.a!.str;
  }

  literalFits(n: Node, t: Type): boolean {
    if (t.kind !== TK.Struct || t.cls!.sym !== null) return false;
    const c = t.cls!;
    this.p.resolveClass(c);
    let spreads = false;
    for (const p of n.list) {
      if (p.kind === K.Spread) {
        spreads = true;
        continue;
      }
      const f = c.field(this.propName(p));
      if (f === null) return false;
      if (!f.type.isSingleton() || f.type.isUnit() || this.module.origin !== null) continue;
      const v = p.b!, isRead = (this.module.isUsual || !this.module.isLib) && (v.kind === K.Ident || v.kind === K.Dot || v.kind === K.As) && this.p.evaluateIn(this.scope, this.module, v) === null;
      if (isRead && this.overlaps(this.typeOf(v), f.type)) continue;
      if (f.type.kind === TK.Str && (v.kind !== K.Str || v.str !== f.type.str)) return false;
      if (f.type.kind === TK.Bool && v.kind !== (f.type.lo === 1 ? K.True : K.False)) return false;
      if (f.type.kind === TK.Int && this.p.evaluateIn(this.scope, this.module, v) !== f.type.lo) return false;
    }
    return spreads || c.fields.every(f => f.optional || n.list.some(p => this.propName(p) === f.name));
  }

  private recordFor(n: Node, expected: Type | null): Type | null {
    const records = this.literalTypes(expected).filter(t => this.isRecord(t)), wanted = records.find(t => n.list.length > 0 && this.shapeOf(t).cls!.targs[0].kind !== TK.Any) ?? records.at(0);
    if (wanted !== undefined && this.module.isUsual && this.literalTypes(expected).some(t => !this.isRecord(t) && this.p.isBorneByRecord(t) && this.literalFits(n, t))) return null;
    if (wanted !== undefined || !this.module.isUsual) return wanted ?? null;
    const isPlain = (p: Node): boolean => p.kind === K.Spread || p.has(F.Computed) || p.a!.str !== "()";
    if ((this.isErased || (this.isUntyped && (expected?.kind === TK.Any || this.p.isOpenObject(n.list.map(e => e.a?.str ?? ""))))) && n.list.every(isPlain) && !this.literalTypes(expected).some(t => t.kind === TK.Struct)) return this.p.recordOf(this.ts.any);
    if (expected?.kind === TK.Any && (n.list.length === 0 || n.has(IS_OPEN) || (this.p.guest !== null && n.list.every(p => !p.has(F.Getter | F.Setter))))) return this.p.recordOf(expected!);
    if (this.p.guest !== null && ((n.list.length === 0 && expected === null) || n.list.some(p => (p.kind === K.Spread ? this.hasForeign(this.typeOf(p.a!)) : p.has(F.Computed) && !this.isPrintable(this.typeOf(p.a!)))))) return this.p.recordOf(this.ts.any);
    if (n.list.length === 1 && isBare(n.list[0])) return this.p.recordOf(this.ts.any);
    const isOpen = (t: Type): boolean => t.kind === TK.Any || this.isRecord(t) || t.members.some(m => this.isRecord(m));
    if (!n.list.some(p => (p.kind === K.Spread ? isOpen(this.typeOf(p.a!)) : isBare(p) || (p.has(F.Computed) && this.computedName(p.a!) === null)))) return null;
    const shapes = this.literalTypes(expected).filter(t => t.kind === TK.Struct && t.cls!.sym === null && !t.cls!.isTuple), written = n.list.slice(0, -1);
    const isComplete = (c: ClassInfo): boolean => written.every(p => c.field(p.a!.str) !== null) && c.fields.every(f => f.optional || written.some(p => p.a!.str === f.name) || f.name.startsWith("@@"));
    if (shapes.length === 1 && this.p.guest === null && !this.isErased && n.list.at(-1)!.kind === K.Spread && this.typeOf(n.list.at(-1)!.a!).kind !== TK.Any && written.every(p => p.kind === K.Prop && !p.has(F.Computed | F.Getter | F.Setter)) && (this.p.resolveClass(shapes[0].cls!), isComplete(shapes[0].cls!))) return null;
    if (shapes.length === 1 && this.p.guest === null && !this.isErased && n.list.some(p => p.kind === K.Prop && p.has(F.Computed) && this.givesText(p.a!) && this.givesText(p.b!)) && this.holdsNoText(shapes[0].cls!)) this.takesTextAnywhere(shapes[0], n.pos);
    const item = (p: Node): Type => (isBare(p) ? this.ts.never : p.kind === K.Spread ? this.p.valueOf(this.ts.owned(this.typeOf(p.a!)), p, this.site) : this.loosened(this.ts.owned(this.typeOf(p.b!)), p.pos, -9));
    return this.p.recordOf(this.ts.union(n.list.map(item)));
  }

  private isPrintable(key: Type): boolean {
    return (key.kind === TK.Union ? key.members.slice() : [key]).every(m => m.isNumber() || this.isText(m));
  }

  /** Without running it */
  typeOf(n: Node): Type {
    return this.typeMadeBy(() => this.expr(n, null, Want.Borrow));
  }

  typeMadeBy(make: () => Val): Type {
    const { cur, dead, env, effects, lenient, lack, astray, astrayIn, forNaN, forBits, looked, lazily, onlyCounted, marked, sumShown } = this, blocks = this.fn.blocks.length, before = cur.ins.length, cleanups = this.scope.cleanups.length;
    this.env = env.clone();
    const val = make(), type = val.clo !== null ? this.rvalue(val).type : val.type;
    [this.cur, this.dead, this.env, this.effects] = [cur, dead, env, effects];
    [this.lenient, this.lack, this.astray, this.astrayIn] = [lenient, lack, astray, astrayIn];
    [this.forNaN, this.forBits, this.looked, this.lazily, this.onlyCounted, this.marked, this.sumShown] = [forNaN, forBits, looked, lazily, onlyCounted, marked, sumShown];
    cur.ins.length = before;
    this.fn.blocks.length = blocks;
    this.scope.cleanups.length = cleanups;
    return type;
  }

  abstract createWith(c: ClassInfo, args: Val[], pos: i32): Val;

  recordFrom(type: Type, names: string[], values: Val[], pos: i32): Val {
    const made = this.createWith(type.cls!, [], pos);
    for (const [i, name] of names.entries()) this.callMethod(made, "$set", [this.value(this.string(name), pos), values[i]], pos);
    return made;
  }

  private mayPassFor(given: Type, wanted: Type): boolean {
    const result = wanted.member(TK.Fn)?.ret ?? null, name = given.kind === TK.Static ? given.sym!.name : "";
    if (result === null || !["String", "Number", "Boolean"].includes(name)) return this.overlaps(given, wanted);
    return this.overlaps(name === "String" ? this.ts.str : name === "Number" ? this.ts.f64 : this.ts.bool, result);
  }

  /** What is written of the types of a function agrees with `wanted`. */
  private signsAs(f: Node, wanted: Type | null): boolean {
    if (wanted === null || f.kind !== K.Func || f.targs.length > 0) return true;
    const ts = this.ts, isLike = (written: Node, t: Type): boolean => ts.isSubtype(ts.nonNullish(ts.owned(t)), this.p.resolve(written, this.site));
    if (f.b === null && !f.has(F.Async | F.Star)) this.p.hints?.askForResult(this.module, f);
    const result = f.b === null || f.b.kind === K.TPred || wanted.ret === null || wanted.ret.isUnit() ? null : this.p.resolve(f.b, this.site);
    return (result === null || ts.isSubtype(result, ts.owned(wanted.ret!))) && f.list.filter(p => p.a!.str !== "this").every((p, i) => p.c === null || p.has(F.Rest) || i >= wanted.params.length || isLike(p.c, wanted.params[i]));
  }

  private readonly asked: Node[] = [];

  /** Which of them it is turns out as it runs. */
  private byTag(n: Node, tag: Node, ways: Gc<Type[]>, expected: Type | null): Val {
    const written = tag.b!, v = this.rvalue(this.settle(this.seen(this.expr(written, null, Want.Borrow))));
    if (!this.isCalm(written)) (tag.b = named("%tag" + written.pos, written)), this.bind(BK.Var, tag.b.str, v.type, null, v);
    try {
      return this.eachTag(n, tag, ways, expected, v);
    } finally {
      tag.b = written;
    }
  }

  private eachTag(n: Node, tag: Node, ways: Gc<Type[]>, expected: Type | null, v: Var): Val {
    const tagOf = (t: Type): Type => t.cls!.field(this.propName(tag))!.type, j = new Join();
    this.asked.push(tag);
    for (const one of new Set<Type>(ways.map(tagOf))) {
      const yes = this.target(), no = this.target();
      this.plainBranch(this.equals(v, this.singleton(one), n.pos), yes, no, n.pos);
      if (this.start(yes)) this.arm(j, this.putAway(this.objectLiteral(n, this.ts.union(ways.filter(t => tagOf(t) === one).map(t => this.p.placed(t)))), expected));
      this.start(no);
    }
    this.asked.pop();
    if (!this.dead) this.trapped("this is not what is declared", n.pos);
    return this.finish(j, null, Want.Own, n.pos);
  }

  private objectLiteral(n: Node, expected: Type | null): Val {
    const record = this.recordFor(n, expected);
    if (record !== null) return this.recordLiteral(n, record);
    const face = this.module.isOrdinary ? (expected?.member(TK.Iface) ?? null) : null;
    if (face !== null && this.p.opens(face.cls!)) this.fail("type", "This object is not a " + face.toString(), n.pos);
    const isBarren = (t: Type): boolean => t.cls!.fields.some(f => f.type.kind === TK.Never || this.p.inside(f.type).elem?.kind === TK.Never);
    const possible = this.literalTypes(expected).filter(t => this.literalFits(n, t)), fitting = possible.every(isBarren) ? possible : possible.filter(t => !isBarren(t));
    if (fitting.length > 1 && this.p.hints?.askForLiteral(this.module, n) === true) this.fail("type", "This object fits several types", n.pos);
    const known = new Map<Node, Type>(), typeAt = (p: Node): Type => known.get(p) ?? known.set(p, this.typeOf(p.b!)).get(p)!;
    const suits = (t: Type): boolean => n.list.every(p => ![K.Call, K.Ident, K.Dot, K.Str, K.Template, K.Num].includes(p.b?.kind ?? K.Empty) || this.mayPassFor(this.ts.owned(typeAt(p)), t.cls!.field(this.propName(p))!.type));
    const signs = (t: Type): boolean => n.list.every(p => p.kind !== K.Prop || this.signsAs(p.b!, t.cls!.field(this.propName(p))!.type.member(TK.Fn)));
    const holds = (t: Type): boolean => this.p.guest !== null || n.list.every(p => ![K.Call, K.Ident, K.Dot, K.Index, K.As].includes(p.b?.kind ?? K.Empty) || t.cls!.field(this.propName(p))!.type.kind === TK.Any || typeAt(p).kind !== TK.Any);
    const named = fitting.length > 1 && this.p.guest === null && this.module.expected.has(n) ? this.p.meantBy(this.module.expected.get(n)!, this.site).filter(t => fitting.includes(t) && suits(t)) : [];
    const meant = fitting.filter(t => named.includes(t) || !named.some(other => other.cls!.decl === t.cls!.decl));
    let type = (fitting.length > 1 && this.module.isUsual ? (meant.find(t => signs(t) && suits(t) && holds(t)) ?? meant.find(t => signs(t) && suits(t)) ?? meant.find(suits)) : undefined) ?? fitting.at(0) ?? null;
    const tagOf = (t: Type, p: Node): Type => t.cls!.field(this.propName(p))!.type, isTag = (t: Type): boolean => t.isSingleton() && !t.isUnit();
    const tag = fitting.length < 2 || fitting.length > 8 || !this.module.isUsual || this.p.guest !== null ? undefined : n.list.find(p => p.kind === K.Prop && p.b !== null && !this.asked.includes(p) && (this.isCalm(p.b) || n.list[0] === p) && fitting.every(t => isTag(tagOf(t, p))) && fitting.filter(t => this.overlaps(this.typeOf(p.b!), tagOf(t, p))).some(t => tagOf(t, p) !== tagOf(type!, p)));
    if (tag !== undefined) return this.byTag(n, tag, fitting.slice(), expected);
    if (this.module.isUsual && n.list.some(p => p.kind === K.Spread)) return this.spreadLiteral(n, type, expected);
    if (type === null && this.module.isUsual && (expected === null || expected.kind === TK.Any)) type = this.p.roomsFor(n.list.map(p => this.propName(p))).find(t => signs(t) && suits(t) && holds(t) && n.list.every(p => this.p.guest !== null || !isTag(tagOf(t, p)) || this.ts.isSubtype(typeAt(p), tagOf(t, p)))) ?? null;
    const names: string[] = [], claimed = new Map<string, Type>();
    const order: string[] = [];
    const missed: string[] = [];
    const parts: Val[] = [];
    for (const p of n.list) {
      if (p.kind !== K.Spread) {
        const name = this.propName(p);
        const f = type === null ? null : type.cls!.field(name);
        names.push(name);
        if (!order.includes(name)) order.push(name);
        const isOpen = this.module.isUsual && expected?.kind === TK.Any && (p.b!.kind === K.Object || (p.b!.kind === K.Array && p.b!.list.length === 0));
        const lax = f === null ? (isOpen ? this.expr(p.b!, expected, Want.Own) : n.has(IS_SIFTED) && this.p.guest === null ? this.withRoom(this.laxly(p.b!, null, Want.Own, Lack.Look)) : this.asItComes(p.b!, Want.Own)) : (this.placeholder(p.b!) ?? this.orUnseenPart(p.b!, this.laxly(p.b!, this.ts.fieldType(type!, f), Want.Own), this.ts.fieldType(type!, f), true)), isRoomy = lax.unseen === null || f === null || this.ts.isSubtype(lax.unseen, f.type);
        const kept = isRoomy || (this.isLikelyIn(name, lax) && (lax.unseen?.has(TK.Undef) === true || lax.isSure)) || this.p.doubted.has(name) ? lax : this.seen(lax, f!.type);
        const mayBeNull = kept.isSure || this.mayBeParsed(kept);
        const given = !isRoomy && !mayBeNull && kept.unseen?.has(TK.Null) === true && !f!.type.has(TK.Null) ? this.lax(this.nonNull(kept, Want.Own, this.ts.filter(kept.type, m => m.kind !== TK.Null)), this.subtract(kept.unseen!, this.ts.nul)) : kept;
        this.noteIfEmptied(f, given);
        if (f === null && given.isClaimed && given.unseen !== null) claimed.set(name, given.unseen!);
        if (given.isMissed || given.unseen !== null) missed.push(name);
        if (mayBeNull) missed.push("!" + name);
        parts.push(this.seize(given));
        continue;
      }
      const source = this.expr(p.a!, null, Want.Borrow);
      const shape = this.shapeOf(source.type);
      if (this.isRecord(shape) && expected === null && n.list[0] === p) return this.recordLiteral(n, shape);
      if (shape.kind !== TK.Struct || shape.cls!.sym !== null || shape.cls!.isTuple) this.fail("type", "Cannot spread " + source.type.toString(), p.pos);
      this.p.resolveClass(shape.cls!);
      if (expected === null && this.literalFits(n, shape)) type ??= shape;
      this.p.list(shape.cls!);
      for (const name of this.p.enumerate(shape.cls!)) {
        const f = shape.cls!.field(name)!;
        const later = n.list.slice(n.list.indexOf(p) + 1).some(q => q.kind === K.Prop && this.propName(q) === f.name);
        if (f.optional && (later || order.includes(name) || type?.cls!.field(name)?.optional !== true)) this.fail("type", "'" + name + "' may be missing", p.pos);
        if (!order.includes(name)) order.push(name);
        if (later) continue;
        names.push(f.name);
        parts.push(this.settle(this.fieldOf(source, f, p.pos)));
      }
    }
    if (type === null) {
      if (expected !== null && this.literalTypes(expected).some(t => t.kind === TK.Struct) && !names.some(name => name.startsWith("get "))) {
        const only = this.literalTypes(expected).filter(t => t.kind === TK.Struct && t.cls!.sym === null);
        if (only.length === 1 && names.length === 0 && this.module.isUsual) this.p.beginsPartial(only[0].cls!);
        else if (only.length === 1 && this.module.isUsual && this.p.guest === null) this.p.beginsWithout(only[0].cls!, names);
        this.fail("type", this.p.because("This object is not a " + expected.toString(), expected), n.pos);
      }
      const types = parts.map((v, i) => (this.isErased && names[i] !== "()" && !names[i].includes(" ") ? this.ts.any : v.clo !== null ? this.rvalue(v).type : n.has(IS_CONST) ? this.asConstant(v.type, n.pos, -100 - i) : n.has(IS_SIFTED) && v.isOdd ? this.ts.owned(v.type) : this.loosened(this.ts.owned(v.type), n.pos, -100 - i)));
      const last = (_: unknown, i: int): boolean => names.lastIndexOf(names[i]) === i;
      type = this.p.shape(names.filter(last), types.filter(last), false);
      if (!n.has(IS_SIFTED)) for (const [name, unseen] of claimed) this.p.vacate(type.cls!, name, unseen);
      const meant = this.module.isOrdinary ? this.p.meantFor(type) : type, isTold = (t: Type): boolean => names.every((name, i) => !t.cls!.field(name)!.type.isSingleton() || this.overlaps(parts[i].type, t.cls!.field(name)!.type));
      type = meant.kind !== TK.Union ? meant : (this.literalTypes(meant).find(t => this.literalFits(n, t) && isTold(t)) ?? type);
      if (type.kind === TK.Any) type = this.p.recordOf(type);
      if (this.isRecord(type)) return this.recordFrom(type, names, parts, n.pos);
      this.p.resolveClass(type.cls!);
    }
    const extra = names.find(name => type!.cls!.field(name) === null);
    if (extra !== undefined) this.fail("type", this.p.because(type.toString() + " has no field '" + extra + "'", type), n.pos);
    const keys = type.cls!.field(ORDER) === null ? "" : this.p.codesOf(order);
    this.p.noteWritten(type.cls!, order, this.module, n.pos);
    if (parts.some(v => v.type.open !== null)) type = this.ts.secret(type);
    const result = this.blank(type, n.pos);
    for (const f of type.cls!.fields) {
      const i = names.lastIndexOf(f.name);
      if (i < 0 && !f.optional) this.fail("type", "Field '" + f.name + "' is missing", n.pos);
      const lacking = i >= 0 && this.module.isUsual && this.p.guest === null && type.cls!.sym === null ? this.ts.filter(parts[i].type, m => m.isNullish() && (m.kind === TK.Undef || missed.includes("!" + f.name)) && !this.ts.isSubtype(m, f.type)) : this.ts.never;
      if (lacking.kind !== TK.Never && (missed.includes(f.name) || (this.p.doubted.has(f.name) && parts[i].type.kind === TK.Union))) {
        this.failLater("copy", "'" + f.name + "' may be " + lacking.toString(), n.pos, this.teaches(() => this.p.vacate(type.cls!, f.name, lacking)), false);
        continue;
      }
      const part = f.name === ORDER ? this.string(keys) : this.coerce(i < 0 ? this.nothing(n.pos) : parts[i], this.ts.fieldType(type, f));
      this.store(this.fieldPlace(this.varPlace(result.v!), f), part, true, n.pos);
    }
    return result;
  }

  // ── arithmetic ──

  private intResult(op: B, a: Var, b: Var, lo: number, hi: number, pos: i32): Var {
    const hasSign = lo === 0 && op >= B.Mul && op <= B.FloorDiv && (a.type.lo < 0 || b.type.lo < 0);
    if (lo === hi && Math.abs(lo) < SAFE && !hasSign) return this.number(lo + 0);
    const v = this.bin(op, a, b, this.ts.range(Math.max(lo, -LIMIT), Math.min(Math.max(hi, hasSign ? 1 : hi), LIMIT)), pos);
    this.cur.last().checked = lo <= -LIMIT || hi >= LIMIT;
    return v;
  }

  toInt32(v: Var, pos: i32): Var {
    const t = v.type;
    if (this.ts.isSubtype(t.open ?? t, this.ts.i32)) return v;
    if (v.kind === VK.Const) return this.number(v.num | 0);
    if (!t.isNumber()) this.fail("type", "A bitwise operator needs numbers, not " + t.toString(), pos);
    return this.un(B.ToInt32, t.kind === TK.F32 ? this.conv(v, this.ts.f64, false, pos) : this.exact(v, pos), this.ts.i32, pos);
  }

  /** To go on with an integer, it has to be one that JavaScript has not rounded. */
  exact(v: Var, pos: i32): Var {
    const t = v.type;
    return t.kind !== TK.Int || (t.lo >= -SAFE && t.hi <= SAFE) ? v : this.convert(v, this.intersect(t, this.ts.int), How.Implicit, pos);
  }

  /** Rounding does not take a number past one that is closer to zero than 2^53. */
  private comparable(v: Var, other: Var, pos: i32): Var {
    const mayMeet = (v.type.hi > SAFE && other.type.hi >= SAFE) || (v.type.lo < -SAFE && other.type.lo <= -SAFE);
    return mayMeet ? this.exact(v, pos) : v;
  }

  private bitwise(op: B, left: Var, right: Var, pos: i32): Var {
    const ts = this.ts;
    const a = this.toInt32(left, pos);
    const b = this.toInt32(right, pos);
    const x = a.type;
    const y = b.type;
    let result = ts.i32;
    if (op === B.And) {
      if (x.isSingleton() && y.isSingleton()) return this.number(x.lo & y.lo);
      if (x.lo >= 0 || y.lo >= 0) result = ts.range(0, x.lo >= 0 && y.lo >= 0 ? Math.min(x.hi, y.hi) : x.lo >= 0 ? x.hi : y.hi);
    } else if (op === B.Or || op === B.Xor) {
      if (y.isSingleton() && y.lo === 0) return a;
      if (x.isSingleton() && y.isSingleton()) return this.number(op === B.Or ? x.lo | y.lo : x.lo ^ y.lo);
      if (x.lo >= 0 && y.lo >= 0) result = ts.range(0, mask(Math.max(x.hi, y.hi)));
    } else {
      const known = y.lo >= 0 && y.hi <= 31;
      const least = known ? 2 ** y.lo : 1;
      const most = known ? 2 ** y.hi : 2147483648;
      if (op === B.Shl) {
        if (x.lo >= 0 && x.hi * most <= 2147483647) result = ts.range(x.lo * least, x.hi * most);
      } else if (op === B.Shr || x.lo >= 0) {
        result = ts.range(Math.floor(x.lo / (x.lo < 0 ? least : most)), Math.floor(x.hi / (x.hi < 0 ? most : least)));
      } else {
        result = ts.range(0, Math.floor(4294967295 / least));
      }
    }
    return result.isSingleton() ? this.singleton(result) : this.bin(op, a, b, result, pos);
  }

  private integer(op: B, left: Var, right: Var, pos: i32): Var {
    if (op === B.Add && left.type === this.number(0).type && !right.type.isSingleton()) {
      const same = this.temp(right.type);
      this.mov(same, right, pos);
      this.cur.last().negates = true;
      return same;
    }
    const chooses = op === B.Min || op === B.Max;
    const a = chooses ? this.comparable(left, right, pos) : this.exact(left, pos);
    const b = chooses ? this.comparable(right, left, pos) : this.exact(right, pos);
    const x = a.type;
    const y = b.type;
    switch (op) {
      case B.Add:
        return this.intResult(op, a, b, leastSum(x.lo, y.lo), mostSum(x.hi, y.hi), pos);
      case B.Sub:
        return this.intResult(op, a, b, leastSum(x.lo, -y.hi), mostSum(x.hi, -y.lo), pos);
      case B.Mul:
        return this.intResult(op, a, b, leastProduct(x.lo, x.hi, y.lo, y.hi), mostProduct(x.lo, x.hi, y.lo, y.hi), pos);
      case B.Min:
        return this.intResult(op, a, b, Math.min(x.lo, y.lo), Math.min(x.hi, y.hi), pos);
      case B.Max:
        return this.intResult(op, a, b, Math.max(x.lo, y.lo), Math.max(x.hi, y.hi), pos);
      default: {
        let lo = Math.min(0, x.lo);
        let hi = Math.max(0, x.hi);
        if (op === B.Mod) {
          const below = Math.max(Math.abs(y.lo), Math.abs(y.hi), 1) - 1;
          lo = Math.max(lo, -below);
          hi = Math.min(hi, below);
          if (x.isSingleton() && y.isSingleton() && x.lo >= 0 && y.lo > 0) lo = hi = x.lo % y.lo;
        } else if (y.lo > 0 && x.lo >= 0) {
          lo = Math.floor(x.lo / y.hi);
          hi = Math.floor(x.hi / y.lo);
        } else if (y.lo < 0) {
          hi = Math.max(hi, -lo);
          lo = -hi;
        }
        const v = this.bin(op, a, b, this.ts.range(lo, hi), pos);
        this.cur.last().checked = y.lo <= 0 && y.hi >= -1;
        return v;
      }
    }
  }

  private word64(op: B, left: Val, right: Val, pos: i32): Var {
    const first = left.bigLiteral || !left.type.isWord64() ? right.type : left.type;
    const t = left.type.open !== null || right.type.open !== null ? this.ts.secret(first) : first;
    const isShift = op === B.Shl || op === B.Shr;
    const word = (x: Val): Var => {
      if (op < B.Lt || x.type.kind !== TK.Int) return this.coerce(x, t);
      return this.conv(this.exact(this.rvalue(x), pos), t, x.type.lo < 0 && t.kind === TK.U64, pos);
    };
    const a = word(left);
    const b = isShift ? this.coerceHow(right, this.ts.u64, How.Cast) : word(right);
    if (op >= B.Lt) return this.bin(op, a, b, this.ts.bool, pos);
    if (op === B.UShr || op === B.Pow) this.fail("type", "This operator does not apply to " + t.toString(), pos);
    const v = this.bin(op === B.Div ? B.IDiv : op, a, b, t, pos);
    this.cur.last().wraps = this.wrapping;
    this.cur.last().checked = op === B.Div || op === B.Mod || (!this.wrapping && (op <= B.Mul || op === B.Shl));
    return v;
  }

  isBig(t: Type): boolean {
    return this.p.big !== null && (t === this.p.big || t.members.includes(this.p.big));
  }

  private isBigOrNot(t: Type): boolean {
    return this.isBig(t) && this.ts.nonNullish(t) !== this.p.big && this.module.isUsual && this.p.guest === null;
  }

  private isText(t: Type): boolean {
    return this.ts.isSubtype(t, this.ts.str);
  }

  arithmetic(op: B, left: Val, right: Val, pos: i32): Val {
    const ts = this.ts;
    const big = this.asBig(left);
    if (big !== left) return this.arithmetic(op, this.settle(big), right, pos);
    const other = this.asBig(right);
    if (other !== right) return this.arithmetic(op, left, other, pos);
    if (left.type.kind === TK.Never || right.type.kind === TK.Never) return left.type.kind === TK.Never ? left : right;
    const isReckoned = (v: Val): boolean => ts.nonNullish(v.type).isNumber();
    if ((left.isSure || right.isSure) && op < B.Lt && isReckoned(left) && isReckoned(right)) {
      const y = this.settle(right), x = this.settle(this.asReckoned(left));
      x.isSure = false;
      const z = this.asReckoned(y);
      z.isSure = false;
      return this.arithmetic(op, x, z, pos);
    }
    if (op >= B.And && op <= B.UShr && this.module.isUsual && this.p.guest === null && [left, right].every(isReckoned) && ![left, right].every(v => v.type.isNumber())) {
      const y = this.settle(right), bits = (v: Val): Val => (v.type.isNumber() ? v : this.perMember(v, Want.Borrow, m => (m.type.isNumber() ? m : this.value(this.number(0), pos))));
      return this.arithmetic(op, this.settle(bits(left)), bits(y), pos);
    }
    if (this.isErased && [left, right].every(isReckoned) && ![left, right].every(v => v.type.isNumber())) {
      const y = this.settle(right), number = (v: Val): Val => (v.type.isNumber() ? v : this.perMember(v, Want.Borrow, m => (m.type.kind === TK.Undef ? this.value(this.p.constant(ts.f64, NaN, ""), pos) : m.type.kind === TK.Null ? this.value(this.number(0), pos) : m)));
      return this.arithmetic(op, this.settle(number(left)), number(y), pos);
    }
    if (this.isErased && left.type.kind !== TK.Any && right.type.kind !== TK.Any && ![left, right].every(v => v.type.isNumber()) && !(op === B.Add && [left, right].some(v => this.isText(v.type))) && ![left, right].every(v => v.type === this.p.big || this.isText(v.type) === this.isText(left.type) && this.isText(v.type) && op >= B.Lt)) {
      const x = this.settle(this.value(this.coerce(left, ts.any), pos));
      return this.arithmetic(op, x, this.value(this.coerce(right, ts.any), pos), pos);
    }
    if ((left.type.kind === TK.Any || right.type.kind === TK.Any) && this.servesUsual) {
      const other = left.type.kind === TK.Any ? right.type : left.type, x = this.settle(left);
      if (op === B.Add && this.isText(other)) return this.concat(this.settle(this.summand(x)), this.summand(right), pos);
      const isCounted = op > B.Add && op < B.Lt ? other.isNumber() || this.p.big === null : op >= B.Lt && other.isNumber() && this.p.big === null;
      const isBits = op >= B.And && op <= B.UShr, beside = (v: Val): Val => this.callLib(isBits ? "$bitsBeside" : "$numberBeside", [v, this.value(this.number(op), pos)], pos);
      const number = (v: Val): Val => (v.type.kind !== TK.Any ? this.value(this.numberIn(v), pos) : this.p.big !== null && op <= B.UShr ? beside(v) : isBits ? this.callLib("$bitsFor", [v], pos) : this.value(this.numberIn(v), pos));
      if (isCounted) return this.arithmetic(op, this.settle(number(x)), number(right), pos);
      if (op === B.Add && other.kind === TK.Union && this.ts.nonNullish(other).isNumber() && this.p.guest === null) {
        const y = this.settle(right);
        return this.perMember(other === x.type ? x : y, Want.Borrow, m => this.value(this.coerce(other === x.type ? this.arithmetic(op, m, y, pos) : this.arithmetic(op, x, m, pos), ts.any), pos));
      }
      if (op === B.Add && other.kind === TK.Int && this.p.guest === null) return this.dynamic(x.type.kind === TK.Any ? "beforeWhole" : "afterWhole", [x, right], pos);
      if (op === B.Add && other.kind === TK.F64 && this.p.guest === null) return this.dynamic(x.type.kind === TK.Any ? "beforeDouble" : "afterDouble", [x, right], pos);
    }
    if (left.type.kind === TK.Any || right.type.kind === TK.Any) {
      const known = this.p.guest === null || !this.module.seesMore ? ts.any : left.type.kind === TK.Any ? right.type : left.type;
      return this.dynamic(op === B.Add && this.isText(known) ? "joined" : (op > B.Add && op < B.Lt && known.isNumber() ? "number" : "op") + op, [left, right], pos);
    }
    if (op === B.Add && (this.isText(left.type) || this.isText(right.type))) return this.concat(this.summand(left), this.summand(right), pos);
    const isMixed = (t: Type): boolean => t.kind === TK.Union && t.has(TK.Str) && (op === B.Add || !this.isText(ts.nonNullish(t))) && t.members.every(m => m.kind === TK.Str || m.isNumber() || m.kind === TK.Bool || m.isNullish());
    if (this.module.isUsual && this.p.guest === null && op >= B.Lt && isMixed(left.type) && isMixed(right.type) && left.type.members.length * right.type.members.length > 4) return this.converting(op, left, right, pos);
    if (this.module.isUsual && (op === B.Add || op >= B.Lt) && (isMixed(left.type) || isMixed(right.type))) {
      const x = this.settle(left), y = this.settle(right);
      return isMixed(x.type) ? this.perMember(x, Want.Borrow, m => this.arithmetic(op, m, y, pos)) : this.perMember(y, Want.Borrow, m => this.arithmetic(op, x, m, pos));
    }
    const missing = this.module.isUsual && op >= B.Lt && op <= B.Ge ? [left, right].find(v => v.unseen === ts.undef) : undefined;
    if (missing !== undefined && [left, right].every(v => [v.type, ...v.type.members].every(m => m.kind === TK.Union || m.isNullish() || this.isPrimitive(m)))) {
      const x = this.settle(left), y = this.settle(right), isFirst = missing === left;
      return this.unlessMissing(isFirst ? x : y, there => this.arithmetic(op, isFirst ? there : x, isFirst ? y : there, pos), () => this.value(this.boolean(false), pos));
    }
    const mayBeNothing = (t: Type): boolean => t.kind === TK.Union && t.has(TK.Undef) && t.members.every(m => m.kind === TK.Undef || m.isNumber());
    if (this.module.isUsual && op >= B.Lt && [left, right].every(v => v.type.isNumber() || mayBeNothing(v.type)) && [left, right].some(v => mayBeNothing(v.type))) {
      const x = this.settle(left), y = this.settle(right), isFirst = mayBeNothing(x.type);
      return this.perMember(isFirst ? x : y, Want.Borrow, m => (m.type.kind === TK.Undef ? this.value(this.boolean(false), pos) : this.arithmetic(op, isFirst ? m : x, isFirst ? y : m, pos)));
    }
    if (this.module.isUsual && op >= B.Lt && (this.isText(left.type) ? right.type.isNumber() : left.type.isNumber() && this.isText(right.type))) {
      const number = (v: Val): Val => (v.type.isNumber() ? v : this.callLib("$numberOf", [v], pos));
      return this.arithmetic(op, number(left), number(right), pos);
    }
    if (this.isBig(left.type) || this.isBig(right.type)) {
      if (op < B.Lt && this.module.isUsual && this.p.guest === null && [left, right].some(v => v.type.kind === TK.Union && ts.nonNullish(v.type) !== this.p.big)) return this.arithmetic(op, this.settle(this.value(this.coerce(left, ts.any), pos)), this.value(this.coerce(right, ts.any), pos), pos);
      if (op < B.Lt) return this.callLib("$big" + op, [left, right], pos);
      return this.arithmetic(op, this.callLib("$bigOrder", [left, right], pos), this.value(this.number(0), pos), pos);
    }
    if (left.type.isWord64() || right.type.isWord64()) return this.value(this.word64(op, left, right, pos), pos);
    if (this.module.seesMore && op >= B.Lt && left.type !== right.type && [left, right].every(v => this.isText(this.ts.nonNullish(v.type))) && ![left, right].every(v => this.isText(v.type))) {
      if (!this.module.isUsual || this.p.guest !== null) return this.arithmetic(op, this.nonNull(left, Want.Borrow), this.nonNull(right, Want.Borrow), pos);
    }
    if (this.module.isUsual && this.p.guest === null && op >= B.Lt && [left, right].every(v => this.isText(ts.nonNullish(v.type))) && [left, right].some(v => v.type.kind === TK.Union && !this.isText(v.type))) {
      const x = this.settle(left), y = this.settle(right), isFirst = x.type.kind === TK.Union && !this.isText(x.type), v = this.rvalue(isFirst ? x : y), text = this.target(), other = this.target(), j = new Join();
      const go = (part: Type): void => {
        const m = this.value(this.convert(v, part, How.Proven, pos), pos);
        this.arm(j, part.isNullish() || part.members.some(each => each.isNullish()) ? this.converting(op, isFirst ? m : x, isFirst ? y : m, pos) : this.arithmetic(op, isFirst ? m : x, isFirst ? y : m, pos));
      };
      this.branchOnType(isFirst ? x : y, ts.nonNullish(v.type), text, other);
      if (this.start(text)) go(ts.nonNullish(v.type));
      if (this.start(other)) go(ts.filter(v.type, m => m.isNullish()));
      return this.finish(j, null, Want.Borrow, pos);
    }
    if (op >= B.Lt && this.isText(left.type) && this.isText(right.type)) {
      return this.arithmetic(op, this.callLib("$compare", [left, right], pos), this.value(this.number(0), pos), pos);
    }
    const isMotley = (v: Val): boolean => v.clo === null && v.type.kind === TK.Union && v.type.has(TK.Str) && v.type.members.some(m => m.isNumber());
    if (this.module.isUsual && this.p.guest === null && [left, right].some(v => isMotley(v) || (op === B.Add && this.hasMember(v.type, "$number")))) return this.arithmetic(op, this.settle(this.value(this.coerce(left, ts.any), pos)), this.value(this.coerce(right, ts.any), pos), pos);
    if ((op === B.Add || op >= B.Lt) && this.module.isUsual && this.p.guest === null && [left, right].some(v => v.type.kind === TK.Union && v.type.has(TK.Str)) && left.clo === null && right.clo === null) return this.converting(op, left, right, pos);
    const isNone = (v: Val): boolean => !v.type.has(TK.Int) && !v.type.has(TK.F64) && !v.type.isNumber() && v.type.kind !== TK.Any;
    if (this.module.isUsual && this.p.guest === null && left.clo === null && right.clo === null && (([left, right].some(isNone) && [left, right].some(v => v.type.kind === TK.Union && !isNone(v))) || [left, right].some(v => this.standsForNumbers(v.type)))) return this.arithmetic(op, this.settle(this.value(this.coerce(left, ts.any), pos)), this.value(this.coerce(right, ts.any), pos), pos);
    const a = this.numberIn(left);
    const b = this.numberIn(right);
    if ((a.type.isRaw || b.type.isRaw) && (op === B.Add || op === B.Sub || op === B.Mul || op === B.Div || op >= B.Lt)) {
      return this.value(this.bin(op, this.asRaw(a, pos), this.asRaw(b, pos), op >= B.Lt ? ts.bool : ts.raw64, pos), pos);
    }
    if ((!a.type.isNumber() || !b.type.isNumber()) && this.isUntyped) return this.arithmetic(op, this.value(this.coerce(left, ts.any), pos), this.value(this.coerce(right, ts.any), pos), pos);
    if (!a.type.isNumber() || !b.type.isNumber()) {
      if (this.module.isUsual && this.p.guest === null && left.clo === null && right.clo === null) return this.converting(op, left, right, pos);
      this.fail("type", "This operator does not apply to " + a.type.toString() + " and " + b.type.toString(), pos);
    }
    if (op >= B.And && op <= B.UShr) return this.value(this.bitwise(op, a, b, pos), pos);
    const isKnown = a.type.isSingleton() && b.type.isSingleton() && op <= B.Mul && Math.abs(a.type.lo * b.type.lo) < SAFE && a.type.lo * b.type.lo !== 0;
    const ints = a.type.kind === TK.Int && b.type.kind === TK.Int && (isKnown || !this.isOnDoubles(op, pos));
    if (op >= B.Lt) {
      if (!ints) return this.value(this.bin(op, this.asFloat(a, pos), this.asFloat(b, pos), ts.bool, pos), pos);
      const flip = op === B.Gt || op === B.Ge;
      const x = flip ? b.type : a.type;
      const y = flip ? a.type : b.type;
      const strict = op === B.Lt || op === B.Gt;
      if (strict ? x.hi < y.lo : x.hi <= y.lo) return this.value(this.boolean(true), pos);
      if (strict ? x.lo >= y.hi : x.lo > y.hi) return this.value(this.boolean(false), pos);
      return this.value(this.bin(op, this.comparable(a, b, pos), this.comparable(b, a, pos), ts.bool, pos), pos);
    }
    if (ints && op !== B.Div && op !== B.Pow) return this.value(this.integer(op, a, b, pos), pos);
    const isSure = (t: Type): boolean => t.kind === TK.Int && t.isSingleton() && t.lo > 0;
    if (op === B.Div && this.module.isUsual && isSure(a.type) && isSure(b.type) && a.type.lo % b.type.lo === 0) return this.value(this.number(a.type.lo / b.type.lo), pos);
    if (ints && op === B.Div && ts.guesses?.divides.has(keyOf(this.module.path, this.here(pos), op)) === true) {
      const whole = this.integer(B.IDiv, a, b, pos);
      this.conv(this.integer(B.Sub, a, this.integer(B.Mul, whole, b, pos), pos), ts.range(0, 0), true, pos);
      return this.value(whole, pos);
    }
    if (a.kind === VK.Const && b.kind === VK.Const && op === B.Pow) return this.value(this.number(a.num ** b.num), pos);
    const x = this.asFloat(a, pos);
    if (op === B.Mod && b.type.kind === TK.Int && ts.guesses?.ofWords.has(keyOf(this.module.path, this.here(pos), op)) === true) return this.value(this.remainderOfWord(x, b, pos), pos);
    const y = this.asFloat(b, pos);
    if (op === B.Min || op === B.Max) return this.callLib(op === B.Min ? "$min" : "$max", [this.value(x, pos), this.value(y, pos)], pos);
    if (op !== B.Mod && op !== B.Pow) return this.value(this.bin(op, x, y, ts.f64, pos), pos);
    const result = this.callLib(op === B.Pow ? "$power" : this.p.isPlain(this.module) && ts.guesses!.stage !== Stage.Look ? "$modulo" : "$remainder", [this.value(x, pos), this.value(y, pos)], pos);
    return ints && b.type.lo >= 0 ? this.whole(result, "trunc") : result;
  }

  /** Numbers among booleans, dates and the like */
  private standsForNumbers(t: Type): boolean {
    const isOther = (m: Type): boolean => m.kind === TK.Bool || (m.kind === TK.Class && !this.isBig(m) && this.hasMember(m, "valueOf"));
    return t.kind === TK.Union && t.members.some(m => m.isNumber()) && t.members.some(isOther) && t.members.every(m => m.isNumber() || m.isNullish() || isOther(m));
  }

  private isMixed(t: Type): boolean {
    return t.kind === TK.Union && t.has(TK.Str) && !this.isText(this.ts.nonNullish(t)) && t.members.every(m => m.kind === TK.Str || m.isNumber() || m.isNullish() || m.kind === TK.Bool);
  }

  /** What JavaScript does with operands that are no numbers */
  private converting(op: B, left: Val, right: Val, pos: i32): Val {
    const isSimple = (t: Type): boolean => [t, ...t.members].every(m => m.kind === TK.Union || m.isNullish() || m.kind === TK.Bool || m.isNumber());
    if ((op !== B.Add && op < B.Lt) || isSimple(left.type) && isSimple(right.type)) return this.arithmetic(op, this.settle(this.asNumber(left)), this.asNumber(right), pos);
    return this.arithmetic(op, this.value(this.coerce(left, this.ts.any), pos), this.value(this.coerce(right, this.ts.any), pos), pos);
  }

  asNumber(val: Val): Val {
    if (val.type.isNumber() || !this.module.isUsual || this.p.guest !== null || val.clo !== null) return val;
    if (this.isMixed(val.type) || this.standsForNumbers(val.type)) return this.perMember(val, Want.Borrow, m => this.asNumber(m));
    if (val.type.has(TK.Str) && val.type.members.some(m => m.isNumber())) return this.perMember(val, Want.Borrow, m => this.orTrap(() => this.asNumber(m), val.pos));
    return val.type.has(TK.F64) || val.type.has(TK.Int) ? this.value(this.numberIn(val), val.pos) : val.type.kind === TK.Any ? this.counted(val) : this.callLib("$plus", [val], val.pos);
  }

  numberIn(val: Val): Var {
    if (val.isSure && !val.type.isNumber() && this.ts.nonNullish(val.type).isNumber()) return this.rvalue(this.asReckoned(val));
    if (val.type.kind === TK.Any && this.servesUsual) return this.rvalue(this.dynamic("toNumber", [val], val.pos));
    if (!this.module.seesMore || val.type.isNumber()) return this.rvalue(val);
    const part = val.type.member(TK.F64) ?? val.type.member(TK.Int);
    if (this.module.isUsual && this.p.guest === null && part !== null && val.type.has(TK.Str) && val.clo === null) return this.rvalue(this.asNumber(val));
    const isNaN = this.module.isUsual && part?.kind === TK.F64 && this.ts.guesses!.stage !== Stage.Look && val.type.members.every(m => m === part || m.isNullish() || m.kind === TK.Str || m.kind === TK.Bool);
    if (this.isDoubleOrNothing(val.type)) return this.rvalue(this.callLib("$doubleIn", [val], val.pos));
    if (isNaN) return this.rvalue(this.perMember(val, Want.Borrow, m => (m.type.kind === TK.Undef ? this.value(this.p.constant(this.ts.f64, NaN, ""), val.pos) : m.type.isNumber() ? m : this.callLib("$numberOf", [m], val.pos))));
    if (part !== null && val.type.has(TK.Null) && this.module.isUsual && this.p.guest === null) return this.rvalue(this.perMember(val, Want.Borrow, m => this.value(m.type.kind === TK.Null ? this.number(0) : this.coerce(m, part), val.pos)));
    if (part !== null) return this.coerce(val, part);
    if (this.module.isUsual && (val.type.kind === TK.Union ? val.type.members : [val.type]).every(m => this.isText(m) || m.kind === TK.Bool || m.kind === TK.Undef || m.kind === TK.Null)) return this.rvalue(this.callLib("$numberOf", [val], val.pos));
    return this.rvalue(this.hasMember(val.type, "$number") ? this.callMethod(val, "$number", [], val.pos) : val);
  }

  /** `x` is whole, not negative and below 2^63. */
  private remainderOfWord(x: Var, by: Var, pos: i32): Var {
    const word = this.rvalue(this.callLib("$wordOf", [this.value(x, pos)], pos));
    const y = by.kind === VK.Const ? this.p.constant(this.ts.u64, 0, String(by.num)) : this.conv(this.exact(by, pos), this.ts.u64, true, pos);
    const rest = this.bin(B.Mod, word, y, this.ts.u64, pos);
    this.cur.last().checked = true;
    return this.conv(rest, this.ts.range(0, Math.max(Math.min(by.type.hi, SAFE) - 1, 1)), true, pos);
  }

  asFloat(v: Var, pos: i32): Var {
    return this.convert(v, this.ts.f64, How.Implicit, pos);
  }

  asRaw(v: Var, pos: i32): Var {
    return v.type === this.ts.raw32 ? this.conv(v, this.ts.raw64, false, pos) : this.convert(v, this.ts.raw64, How.Implicit, pos);
  }

  mustNotBeRaw(t: Type, pos: i32): void {
    if (t.hasRaw()) this.fail("type", "Use numberOf or rawEquals for " + t.toString(), pos);
  }

  /** `n` rounded towards zero or down. A quotient of integers is divided as integers. */
  rounded(n: Node, op: B, name: string, astray: Target | null = null): Val {
    let x: Val;
    if (n.kind === K.Binary && n.op === T.Slash) {
      const a = this.settle(this.ahead([n.b!], this.isCalm(n.b!) ? astray : null, miss => this.numeric(n.a!, null, B.Div, miss)));
      const b = this.numeric(n.b!, null, B.Div, astray);
      if (a.type.kind === TK.Int && b.type.kind === TK.Int && !this.isOnDoubles(B.Div, n.pos)) {
        if (a.type.isSingleton() && b.type.isSingleton() && a.type.lo >= 0 && b.type.lo > 0) return this.value(this.number((a.type.lo - (a.type.lo % b.type.lo)) / b.type.lo), n.pos);
        const exact = a.type.lo >= 0 && b.type.lo >= 0 ? B.IDiv : op;
        const by = astray !== null && astray === this.nowhere ? this.unlessZero(a, b, B.Div, astray, n.pos) : b;
        return this.value(this.integer(exact, this.rvalue(a), this.rvalue(by), n.pos), n.pos);
      }
      x = this.arithmetic(B.Div, a, b, n.pos);
    } else {
      x = this.numeric(n, null, B.Sub, astray);
    }
    return this.whole(this.asNumber(x), name);
  }

  asOrder(val: Val): Val {
    if (val.type.kind === TK.Any) return this.counted(this.callLib("$lessForFalse", [val], val.pos));
    return val.type.isNumber() || val.type.kind === TK.Never ? val : this.callLib("$orderSaidBy", [val], val.pos);
  }

  counted(val: Val): Val {
    return val.type.kind === TK.Any ? this.value(this.numberIn(val), val.pos) : val;
  }

  whole(x: Val, name: string): Val {
    if (x.type.kind === TK.Int) return x;
    const v = this.coerce(this.asNumber(x), this.ts.f64);
    const ins = this.emitTo(Op.Prim, this.ts.whole, x.pos);
    ins.args.push(v);
    ins.name = name;
    ins.signature = new Signature(ins, [this.ts.f64], this.ts.whole);
    return this.value(ins.dst!, x.pos);
  }

  /** And has been found to stay among the integers that a double holds */
  private wasOnDoubles(op: B, pos: i32): boolean {
    return this.ts.guesses !== null && this.ts.guesses.exact.has(keyOf(this.module.path, this.here(pos), op));
  }

  /** What is no integer of it is dropped, and so is what a division by zero gives. */
  private dividedForBits(n: Node): Val {
    const miss = this.target();
    return this.orStandIn(this.bitsOfDivision(n, miss), miss, true);
  }

  private bitsOfDivision(n: Node, miss: Target): Val {
    const op = arithmeticOf(n.op), a = this.settle(this.ahead([n.b!], this.isCalm(n.b!) ? miss : null, on => this.numeric(n.a!, null, op, on))), b = this.numeric(n.b!, null, op, miss);
    const isSmall = (t: Type): boolean => t.kind === TK.Int && t.lo >= 0 - 2 ** 52 && t.hi <= 2 ** 52;
    return this.ts.guesses!.stage !== Stage.Look && isSmall(a.type) && isSmall(b.type) && !b.type.isSingleton() && this.isOnDoubles(op, n.pos) ? this.callLib(op === B.Div ? "$bitsOfQuotient" : "$bitsOfRemainder", [a, b], n.pos) : this.arithmetic(op, a, b, n.pos);
  }

  /** Where an index leads if it is no place in the list */
  protected nowhere: Target | null = null;

  private unlessZero(a: Val, b: Val, op: B, astray: Target, pos: i32): Val {
    const by = b.type;
    if (a.type.kind !== TK.Int || by.kind !== TK.Int || by.lo > 0 || by.hi < 0 || by.isRaw || this.isOnDoubles(op, pos) || !this.module.isUsual || this.p.guest !== null || this.p.isLookedAt || this.dead) return b;
    return this.rarely(astray, true, miss => {
      const on = this.target(), v = this.exact(this.rvalue(b), pos);
      this.plainBranch(this.bin(by.lo === 0 ? B.Gt : B.Ne, v, this.number(0), this.ts.bool, pos), on, miss, pos);
      this.start(on);
      return this.value(v, b.pos);
    });
  }

  private binary(n: Node, expected: Type | null, astray: Target | null): Val {
    if ((n.op >= T.EqEq && n.op <= T.NotEqEq) || n.op === T.Instanceof || n.op === T.In) return this.decided(n);
    const truncates = (n.op === T.Bar || n.op === T.UShr || n.op === T.Shr) && isZeroLiteral(n.b!);
    const hint = expected !== null && expected.isWord64() ? expected : null;
    const added = n.op === T.Plus ? this.addends(n, hint, astray) : [];
    if (added.length > 0) return added.length === 1 ? added[0] : this.joined(added, n.pos);
    const isQuotient = truncates && n.a!.kind === K.Binary && n.a!.op === T.Slash;
    if (n.op >= T.Lt && n.op <= T.Ge && this.isBeside(n)) return this.decided(n);
    const op = arithmeticOf(n.op);
    const isDivided = op >= B.And && op <= B.UShr && !isQuotient && n.a!.kind === K.Binary && (n.a!.op === T.Slash || n.a!.op === T.Percent) && this.p.isPlain(this.module);
    const on = op <= B.Mod || isPower(n) ? astray : null, a = this.settle(isQuotient ? this.rounded(n.a!, B.IDiv, "trunc") : isDivided ? this.dividedForBits(n.a!) : this.ahead([n.b!], on, miss => this.numeric(n.a!, hint, op, miss, this.isAmongDoubles(op, n.pos, this.typeAtSight(n.b!)))));
    if (op >= B.And && op <= B.UShr && a.type.kind === TK.Int && (a.type.hi > SAFE || a.type.lo < -SAFE) && n.a!.op === T.Star && !this.wasOnDoubles(B.Mul, n.a!.pos)) {
      this.fail("inexact", "A float cannot hold this product exactly. Use Math.imul", n.pos);
    }
    const right = this.numeric(n.b!, hint, op, on, this.isAmongDoubles(op, n.pos, a.type)), b = op === B.Mod && on !== null ? this.unlessZero(a, right, op, on, n.pos) : right;
    this.wrapping = this.modular.has(n);
    const result = this.arithmetic(op, a, b, n.pos);
    this.wrapping = false;
    return result;
  }

  isPrimitive(t: Type): boolean {
    return t.kind === TK.Str || t.isNumber() || t.kind === TK.Bool || t === this.p.big || (t.kind === TK.Class && this.typeofName(t) === "symbol");
  }

  typeofName(t: Type): string {
    if (t.isNumber()) return "number";
    if (t.isWord64() || t === this.p.big || t === this.p.classOf(this.p.lib("BigInt"), [])) return "bigint";
    if (t === this.p.classOf(this.p.lib("Symbol"), [])) return "symbol";
    if (this.isText(t)) return "string";
    if (t.kind === TK.Bool) return "boolean";
    if (t.kind === TK.Undef) return "undefined";
    if (t.kind === TK.Empty) return "symbol";
    return t.kind === TK.Fn || t.kind === TK.Static || t.cls?.isMeta === true || this.shapeOf(t).cls?.field("()") != null ? "function" : "object";
  }

  /** If nothing else asks for it */
  mustBeThere(val: Val): void {
    if (val.place?.projs.some(step => step.kind === PK.Index) === true || (val.place?.base.kind === VK.Global && !this.module.isLib)) this.rvalue(val);
    else this.useFact(val);
  }

  mustHaveKind(val: Val): void {
    if (val.clo === null && val.type.sym === null && this.hasForeign(val.type)) {
      if (!this.ts.fitsAny(val.type)) this.fail("border", "The type does not tell whether this is a function", val.pos);
      this.callLib("$mustBeNoFunction", [val], val.pos);
    }
    if ([val.type, ...val.type.members].some(m => this.isUnits(m))) this.fail("type", "The units of a string cannot be where strings are", val.pos);
    if (val.clo === null) this.mustNotBeRaw(val.type, val.pos);
    const s = val.clo === null ? val.type.sym : null;
    if (s !== null && (s.kind !== SK.Class || s.module.isLib)) this.fail("unsupported", "'typeof' does not apply to this", val.pos);
  }

  private unary(n: Node, expected: Type | null, astray: Target | null): Val {
    const pos = n.pos;
    if (n.op === T.Bang) return this.decided(n);
    if (n.op === T.Minus && n.a!.kind === K.BigInt) return this.bigLiteral(n, "-" + n.a!.str, expected ?? (this.module.isUsual ? null : this.ts.i64));
    if (n.op === T.Delete && this.module.isUsual && (n.a!.kind === K.Dot || n.a!.kind === K.Index)) {
      if (n.a!.str.startsWith("@@@")) this.fail("unsupported", "This key is not supported", pos);
      this.assigned2 = this.deleted = n.a;
      const from = this.settle(this.lend(this.existing(this.object(n.a!), "delete", pos)));
      const key = n.a!.kind === K.Dot ? this.value(this.string(n.a!.str), pos) : this.p.guest === null ? this.laxly(n.a!.b!, null, Want.Borrow, Lack.Look) : this.expr(n.a!.b!, null, Want.Borrow);
      return this.isUntyped && this.module.isLaxAt(pos) ? this.callLib("$removeLaxly", [this.value(this.coerce(from, this.ts.any), pos), key], pos) : this.remove(from, key, pos);
    }
    if (n.op === T.Void) destine(n.a!, F.Ignored);
    const isNowhere = n.op === T.Typeof && n.a!.kind === K.Ident && this.isUntyped && this.p.guest === null && this.scope.find(n.a!.str) === null && this.p.lookup(this.module, n.a!.str) === null && (this.p.openGlobalValues().lacks(n.a!.str) || (isScript(this.module.path) && !this.p.openGlobalValues().isOfBun(n.a!.str) && !AROUND.includes(n.a!.str)));
    if (isNowhere) return this.p.prelude.has("$$lookedFor") ? this.callLib("$typeof", [this.callLib("$$lookedFor", [this.value(this.string(n.a!.str), pos)], pos)], pos) : this.value(this.string("undefined"), pos);
    if (n.op === T.Typeof && this.mayBeNaN(n.a!)) this.canDoWithout(n.a!, Lack.Look);
    const a = n.op === T.Minus || n.op === T.Plus || n.op === T.Tilde ? this.numeric(n.a!, null, n.op === T.Tilde ? B.Xor : B.Sub, astray) : this.expr(n.a!, null, Want.Borrow);
    if (n.op === T.Void) return this.mustBeThere(a), this.nothing(pos);
    if (n.op === T.Typeof) {
      this.mustHaveKind(a);
      const nameOf = (m: Val): Val => (m.type.kind === TK.Any ? this.callLib("$typeof", [m], pos) : this.value(this.string(this.typeofName(m.type)), pos));
      if (a.type.kind === TK.Union) return this.perMember(a, Want.Borrow, nameOf);
      this.mustBeThere(a);
      return a.clo !== null ? this.value(this.string("function"), pos) : nameOf(a);
    }
    if (n.op === T.Delete) this.fail("unsupported", "'delete' needs a Map", pos);
    if ((a.type.kind === TK.Any && (n.op === T.Plus || this.p.big !== null || !this.servesUsual)) || this.isBigOrNot(a.type)) return this.dynamic(n.op === T.Minus ? "neg" : n.op === T.Plus ? "toNumber" : "bitNot", [a], pos);
    if (n.op === T.Plus && this.module.isUsual && !a.type.isNumber() && a.type.kind !== TK.Any) return this.callLib("$plus", [a], pos);
    if (this.isBig(a.type)) return this.callLib(n.op === T.Minus ? "$bigNegated" : "$bigComplement", [a], pos);
    if (a.type.isRaw && n.op !== T.Tilde) {
      const wide = this.asRaw(this.rvalue(a), pos);
      return this.value(n.op === T.Plus ? wide : this.un(B.Neg, wide, this.ts.raw64, pos), pos);
    }
    if (n.op === T.Plus) return a.type.isNumber() ? a : this.callLib(a.type.kind === TK.Bool ? "$bitOf" : "$toNumber", [a], pos);
    const v = this.numberIn(a.type.isWord64() ? a : this.asNumber(a.clo === null ? a : this.value(this.rvalue(a), pos)));
    if (v.type.isWord64()) {
      const r = this.un(n.op === T.Minus ? B.Neg : B.BitNot, v, v.type, pos);
      this.cur.last().checked = !this.modular.has(n) && (n.op === T.Minus || v.type.kind === TK.U64);
      return this.value(r, pos);
    }
    if (n.op === T.Tilde) {
      const x = this.toInt32(v, pos);
      const range = this.ts.range(-x.type.hi - 1, -x.type.lo - 1);
      return this.value(range.isSingleton() ? this.singleton(range) : this.un(B.BitNot, x, range, pos), pos);
    }
    if (v.kind === VK.Const) return this.value(this.number(-v.num), pos);
    if (v.type.isSingleton()) return this.value(this.number(-v.type.lo), pos);
    if (v.type.kind === TK.Int && !this.isOnDoubles(B.Neg, pos)) {
      const r = this.integer(B.Sub, this.number(0), v, pos);
      this.cur.last().negates = true;
      return this.value(r, pos);
    }
    return this.value(this.un(B.Neg, this.asFloat(v, pos), this.ts.f64, pos), pos);
  }

  // ── conditions ──

  /** The value of an expression that `cond` knows how to branch on. */
  private decided(n: Node): Val {
    const yes = this.target();
    const no = this.target();
    const before = this.cur;
    this.cond(n, yes, no);
    if (this.cur === before && before.ended() && before.last().op === Op.Br && yes.froms.length === 1 && no.froms.length === 1) {
      const last = before.ins.pop()!;
      this.dead = false;
      return this.value(last.to === yes.block ? last.a! : this.un(B.Not, last.a!, this.ts.bool, n.pos), n.pos);
    }
    const j = new Join();
    if (this.start(yes)) this.arm(j, this.value(this.boolean(true), n.pos));
    if (this.start(no)) this.arm(j, this.value(this.boolean(false), n.pos));
    return this.finish(j, null, Want.Borrow, n.pos);
  }

  private mayBeFalsy(t: Type): boolean {
    if (t.kind === TK.Bool) return t !== this.ts.yes;
    if (t.kind === TK.Int) return t.lo <= 0 && t.hi >= 0;
    if (t.kind === TK.Str) return !t.lit || t.str === "";
    return t.isNullish() || t.isNumber() || t.isWord64() || t.kind === TK.Any || t === this.p.big;
  }

  private truthyPart(t: Type): Type {
    return this.subtract(this.ts.nonNullish(t), this.ts.no);
  }

  private falsyPart(t: Type): Type {
    return this.subtract(
      this.ts.filter(t, m => this.mayBeFalsy(m)),
      this.ts.yes,
    );
  }

  private truth(v: Var, pos: i32): Var {
    const ts = this.ts;
    const t = v.type;
    if (t.kind === TK.Bool) return v;
    this.mustNotBeRaw(t, pos);
    if (this.falsyPart(t).kind === TK.Never) return this.boolean(true);
    if (this.truthyPart(t).kind === TK.Never || (t.kind === TK.Int && t.lo === 0 && t.hi === 0)) return this.boolean(false);
    if (t.kind === TK.Int) return this.bin(B.Ne, v, this.number(0), ts.bool, pos);
    if (t.kind === TK.Union) {
      if (this.falsyPart(t) === ts.filter(t, m => m.isNullish())) return this.test(v, ts.nonNullish(t), pos);
      return this.rvalue(this.perMember(this.value(v, pos), Want.Borrow, m => this.value(this.truth(m.v!, pos), pos)));
    }
    if (t.kind === TK.Any && this.p.big !== null && this.p.guest === null) return this.rvalue(this.callLib("$truthOfAny", [this.value(v, pos)], pos));
    return this.rvalue(this.callLib(t === this.p.big ? "$isNotZero" : "$truthy", [this.value(v, pos)], pos));
  }

  branchOnTruth(val: Val, yes: Target, no: Target): void {
    if (val.clo !== null) return this.jump(yes, val.pos);
    const v = this.rvalue(val);
    const token = this.witness(val);
    const c = this.truth(v, val.pos);
    const envYes = this.narrowed(val, this.truthyPart(v.type), token);
    this.branch(c, yes, envYes, no, this.narrowed(val, this.falsyPart(v.type), token), val.pos);
  }

  plainBranch(c: Var, yes: Target, no: Target, pos: i32): void {
    this.branch(c, yes, this.env.clone(), no, this.env.clone(), pos);
  }

  cond(n: Node, yes: Target, no: Target): void {
    if (n.kind === K.Unary && n.op === T.Bang) return this.cond(n.a!, no, yes);
    if (n.kind === K.Logical && n.op !== T.Nullish) {
      const next = this.target();
      if (n.op === T.AndAnd) this.cond(n.a!, next, no);
      else this.cond(n.a!, yes, next);
      if (this.start(next)) this.cond(n.b!, yes, no);
      return;
    }
    if (n.kind === K.Seq) {
      for (let i = 0; i < n.list.length - 1; i++) this.expr(n.list[i], null, Want.Borrow);
      return this.cond(n.list[n.list.length - 1], yes, no);
    }
    if (n.kind === K.OptChain) {
      const outer = this.nil;
      this.nil = no;
      this.cond(n.a!, yes, no);
      this.nil = outer;
      return;
    }
    if (n.kind === K.Binary) {
      if (n.op === T.EqEqEq || n.op === T.EqEq) return this.equality(n, yes, no);
      if (n.op === T.NotEqEq || n.op === T.NotEq) return this.equality(n, no, yes);
      if (n.op === T.Instanceof) return this.instanceOf(n, yes, no);
      if (n.op === T.In) return this.hasKey(n, yes, no);
      if (n.op >= T.Lt && n.op <= T.Ge && this.isBeside(n)) return this.order(n, yes, no);
    }
    if (n.kind === K.Call && this.predicate(n, yes, no)) return;
    if (this.mayMiss(n, null)) return this.branchOnTruth(this.elementOr(n, no), yes, no);
    if (this.mayBeNaN(n)) return this.branchOnTruth(this.laxly(n, null, Want.Borrow, Lack.Number, no), yes, no);
    if (n.kind === K.Dot && !n.has(F.Optional) && n.a!.kind !== K.ImportMeta) {
      const obj = this.object(n);
      if (this.discriminate(obj, n.str, this.ts.yes, yes, no)) return;
      return this.branchOnTruth(this.member(obj, n.str, null, n.pos), yes, no);
    }
    this.branchOnTruth(this.expr(n, null, Want.Borrow), yes, no);
  }

  private strays(n: Node): boolean {
    return n.kind === K.Index && this.mayStray(n) && this.module.isUsual && !(n.a!.kind === K.Ident && this.mayBePart(n.a!)) && !(n.has(LOOKS_INSIDE) && this.typeOfOwner(n.a!).kind === TK.Str);
  }

  private isBeside(n: Node): boolean {
    return this.strays(n.a!) || this.strays(n.b!) || [n.a!, n.b!].some(e => this.mayBeNaN(e) || (e.kind === K.Ident && this.mayLack(e)));
  }

  /** Nothing is less or more than `undefined`. */
  private order(n: Node, yes: Target, no: Target): void {
    const op = arithmeticOf(n.op), miss = this.isIdle(n.b!) ? no : this.target();
    const operand = (e: Node, otherwise: Target): Val => (this.strays(e) ? this.lax(this.rarely(otherwise, !e.has(GOES_BEYOND), miss => this.elementOr(e, miss)), this.ts.undef) : this.numeric(e, null, op, otherwise));
    const a = this.settle(operand(n.a!, miss));
    this.branchOnTruth(this.arithmetic(op, a, operand(n.b!, no), n.pos), yes, no);
    if (miss === no || !this.start(miss)) return;
    const b = operand(n.b!, no);
    if (this.mayHave(b.type, "valueOf")) return this.branchOnTruth(this.arithmetic(op, this.nothing(n.pos), this.value(this.coerce(b, this.ts.any), n.pos), n.pos), yes, no);
    this.jump(no, n.pos);
  }

  /** What is found out about `(x = e)` holds for `x`. */
  private subject(n: Node): Val {
    const val = this.expr(n, null, Want.Borrow);
    return n.kind === K.Assign && n.op === T.Assign && n.a!.kind === K.Ident && !this.dead ? this.expr(n.a!, null, Want.Borrow) : val;
  }

  private testFor(val: Val, s: Sym, yes: Target, no: Target): void {
    if (this.p.madeBy(s) === "") return this.branchOnType(val, this.p.staticsOf(s).type!, yes, no);
    const test = new Node(K.Binary, val.pos);
    test.b = named(this.p.madeBy(s), test);
    this.instanceOf(test, yes, no, val);
  }

  /** What has a type may have been given another prototype, if it has been `unknown`. */
  private instanceByType(n: Node, yes: Target, no: Target, subject: Val): void {
    const plain = new Node(K.Binary, n.pos), seems = this.target(), mayBeMoved = (t: Type): boolean => t.kind === TK.Class && !this.p.staysTyped(t);
    [plain.op, plain.end, plain.flags, plain.a, plain.b] = [n.op, n.end, n.flags, n.a, named(n.b!.list[0].str, n.b!)];
    if (!(this.p.words.has("setPrototypeOf") || this.p.words.has("__proto__")) || ![subject.type, ...subject.type.members].some(mayBeMoved)) return this.instanceOf(plain, yes, no, subject);
    const it = this.settle(this.lend(subject)), other = this.target();
    this.instanceOf(plain, seems, no, subject);
    if (!this.start(seems)) return;
    this.branchOnTruth(this.callLib("$instanceOf", [this.value(this.coerce(it, this.ts.any), n.pos), this.expr(n.b!, null, Want.Borrow)], n.pos), yes, other);
    if (this.start(other)) this.trapped("this has been given another prototype", n.pos);
  }

  private instanceOf(n: Node, yes: Target, no: Target, subject: Val = this.subject(n.a!)): void {
    if (this.p.mixesOpen && !this.isErased && !subject.type.has(TK.Any) && subject.clo === null && n.b!.kind === K.Call && n.b!.a!.str === "%$$library") return this.instanceByType(n, yes, no, subject);
    const given = subject.type.kind === TK.Any && this.module.isUsual && this.p.words.has("Proxy()") ? this.settle(subject) : subject;
    const isBehind = given.type.kind === TK.Any && this.module.isUsual && this.p.words.has("Proxy()"), isLate = isBehind && this.isUntyped && this.typeOf(n.b!).kind === TK.Any;
    const val = isBehind && !isLate ? this.settle(this.callLib("$behind", [given], n.pos)) : given;
    if (n.has(F.Private) && [val.type, ...val.type.members].some(t => t.kind <= TK.Any || t.kind === TK.Str)) this.callLib("$mustBeSearched", [this.lend(val)], n.pos);
    const typed = n.b!.kind === K.Ident ? this.p.typedIn(this.module, n.b!.str) : null;
    const seen = this.ts.borrowed(val.type);
    const right = typed !== null && (seen.kind !== TK.Any || (this.module.isUsual && this.p.guest === null)) ? null : this.tester(this.expr(n.b!, null, Want.Borrow));
    if (right !== null && this.foreignTest(val, right, yes, no)) return;
    if (right?.type.cls?.isMeta === true) return this.testAny(right!, each => this.testFor(val, each, yes, no));
    if (right?.type.kind === TK.Any && this.module.isUsual && this.p.guest === null) {
      let it = this.settle(val.clo !== null && this.isUntyped ? this.value(this.coerce(val, this.ts.any), n.pos) : val);
      if (this.p.isUntyped) {
        const open = this.target(), closed = this.target();
        this.branchOnTruth(this.callLib("$makesOpenly", [right!], n.pos), open, closed);
        if (this.start(open)) this.branchOnTruth(this.callLib("$instanceOf", [val === given ? it : given, right!], n.pos), yes, no);
        this.start(closed);
        if (isLate) it = this.settle(this.callLib("$behind", [it], n.pos));
      }
      const plain = it;
      return void this.classHeldBy(right!, meta => (this.testAny(meta, each => this.testFor(plain, each, yes, no)), this.value(this.singleton(this.ts.never), n.pos)));
    }
    const s = right === null ? null : right.type.sym;
    if (s !== null && this.p.madeBy(s) !== "") return this.testFor(val, s, yes, no);
    if (typed === null && (s === null || s.kind !== SK.Class)) this.fail("unsupported", "The right side of instanceof must be a class", n.pos);
    if (val.clo !== null && this.isUntyped) return this.instanceOf(n, yes, no, this.value(this.coerce(val, this.ts.any), n.pos));
    if (val.clo !== null || val.type.kind === TK.Static) this.fail("unsupported", "'instanceof' does not apply to this", n.pos);
    const some = s === null ? null : this.p.staticsOf(s);
    if (this.p.isUntyped && s === this.p.lib("$Record")) return this.branchOnType(val, this.p.recordOf(this.ts.any), yes, no);
    if (some !== null) this.mustHaveInstances(some, n.pos);
    if (some !== null) this.mustNotMix(some.type!, seen, n.pos);
    if (seen.kind === TK.Any && this.module.isUsual && this.p.guest === null && (typed !== null || some!.isValue || s!.node.targs.length > 0)) return this.branchOnTruth(this.isInstanceOf(val, s, typed), yes, no);
    if (some !== null && !some.isValue && s!.node.targs.length === 0) return this.branchOnType(val, some.type!, yes, no);
    let isAsked = false;
    const instances = (m: Type): Type => {
      const shape = this.shapeOf(m);
      if (typed !== null && this.ts.owned(this.ts.viewed(this.ts.borrowed(shape))) === typed) return m;
      for (let c = shape.cls; c !== null && s !== null; c = c.base) if (this.p.isOrStandsFor(c, s)) return m;
      let isOpen = shape.kind === TK.Any || shape.kind === TK.Iface || shape.kind === TK.Union;
      for (let c = some; c !== null; c = c.base) isOpen ||= c.decl === shape.cls?.decl;
      const below = isOpen && m.kind === TK.Class && s!.module.isOrdinary && !some!.isValue ? this.p.onlyBelow(s!, m.cls!) : null;
      if (below !== null && this.isAlone(below, m)) return below;
      if (isOpen && !(this.module.isUsual && this.p.guest === null)) this.fail("unsupported", "Only the types can tell this, and " + m.toString() + " does not", n.pos);
      isAsked ||= isOpen;
      return this.ts.never;
    };
    const found = this.ts.union((seen.kind === TK.Union ? seen.members.slice() : [seen]).map(instances));
    if (isAsked) return this.branchOnTruth(this.isInstanceOf(val, s, typed), yes, no);
    this.branchOnType(val, found, yes, no);
  }

  /** Some classes of the library only hold functions. */
  mustHaveInstances(c: ClassInfo, pos: i32): void {
    if (c.module!.isLib && !this.module.isLib && c.isAbstract) this.fail("unsupported", "'" + c.sym!.name + "' cannot be used like this", pos);
  }

  /** What JavaScript lists for `for...in`. */
  keysOf(t: Type, pos: i32): string[] {
    const c = t.kind === TK.Class || t.kind === TK.Struct ? t.cls! : null;
    if (c === null || c.isForeign) this.fail("unsupported", "for...in needs an object type or a class", pos);
    this.p.resolveClass(c);
    this.p.list(c);
    let root = c;
    for (let b = c.base; b !== null; b = b.base) root = b;
    const isExact = c.sym === null || (!root.module!.isLib && !this.p.isExtended(c.decl!));
    const varies = c.sym === null && c.fields.some(f => f.optional && !(this.module.isLib && f.readonly));
    const isNumbered = !c.isTuple && c.fields.some(f => String(Number(f.name) >>> 0) === f.name);
    if (!isExact || varies || isNumbered || c.ghosts.some(f => f.isHint)) this.fail("unsupported", "The type does not tell which fields a " + c.name + " has, or in which order", pos);
    return this.p.enumerate(c);
  }

  /** A key that is missing is spelled out. */
  protected keyNamed(n: Node): Val {
    const key = this.laxly(n, null, Want.Borrow, Lack.Look);
    return key.unseen !== null || key.isOdd ? this.settle(this.text(key)) : key;
  }

  private hasKey(n: Node, yes: Target, no: Target): void {
    const key = this.keyNamed(n.a!), written = this.expr(n.b!, null, Want.Borrow);
    const val = this.module.isUsual && this.p.guest === null && !this.isWatched() ? this.existing(written, "in", n.pos) : written;
    if (n.a!.kind === K.Str && (n.a!.has(F.Private) || (this.module.isLib && this.p.isUntyped && isOfSymbol(n.a!.str) && (val.type.kind === TK.Any || this.isRecord(val.type))))) return this.branchOnTruth(this.callLib("$hasSymbol", [val, key], n.pos), yes, no);
    if (this.module.isUsual) this.p.distrust(key.type);
    if (val.type.kind === TK.Any && this.isUntyped && this.isWatched()) {
      const held = this.settle(val), texts = [this.spoken(n.a!), this.spoken(n.b!)], isSure = !texts.includes("") && [K.Str, K.Ident, K.Dot].includes(n.a!.kind) && [K.Ident, K.Dot, K.Index].includes(n.b!.kind);
      this.callLib("$mustHaveKeys", [held, this.value(this.string(isSure ? texts[1] + " is not an Object. (evaluating '" + texts.join(" in ") + "')" : ""), n.pos)], n.pos);
      return this.branchOnTruth(this.dynamic("has", [key, held], n.pos), yes, no);
    }
    if (val.type.kind === TK.Any || this.isForeign(val.type)) return this.branchOnTruth(this.dynamic("has", [key, val], n.pos), yes, no);
    const isOpen = (m: Type): boolean => this.isForeign(m) || this.shapeOf(m).elem !== null;
    const isPlain = !this.isErased && val.type.kind === TK.Union && val.type.members.every(m => this.shapeOf(m).cls?.module?.isLib !== true && (this.shapeOf(m).kind === TK.Struct || m.kind === TK.Class));
    if ((this.p.guest !== null || this.isUntyped) && this.module.isUsual && (val.clo !== null || [val.type, ...val.type.members].some(isOpen) || (this.isUntyped && !isPlain && !this.isRecord(val.type) && val.type.cls?.module?.isUsual !== true))) return this.branchOnTruth(this.dynamic("has", [key, this.value(this.coerce(val, this.ts.any), n.pos)], n.pos), yes, no);
    const all = val.type.kind === TK.Union ? val.type.members.slice() : [val.type], tells = (m: Type): boolean => key.type.lit && this.hasMember(m, key.type.str);
    const mayBeAside = this.isUntyped && this.p.guest === null && val.clo === null && all.some(m => !tells(m) && this.mayHaveSide(this.value(this.temp(this.ts.owned(m)), n.pos)));
    if (mayBeAside && !all.some(tells)) return this.branchOnTruth(this.dynamic("has", [key, this.value(this.coerce(val, this.ts.any), n.pos)], n.pos), yes, no);
    if (mayBeAside) this.callLib("$mustNotBeAside", [this.value(this.coerce(val, this.ts.any), n.pos), key], n.pos);
    const answer = key.type.lit && !this.isRecord(val.type) ? null : this.hasByKey(key, val, false, n.pos);
    if (answer !== null) return this.branchOnTruth(answer, yes, no);
    if (!key.type.lit && this.module.isUsual && this.p.guest === null && val.clo === null && val.type.kind !== TK.Static) return this.branchOnTruth(this.callLib("$hasKey", [val, key], n.pos), yes, no);
    if (!key.type.lit) this.fail("unsupported", "The left side of 'in' must be a constant", n.pos);
    const name = key.type.str;
    const varies = (m: Type): boolean => this.shapeOf(m).kind === TK.Struct && this.shapeOf(m).cls!.sym === null && this.shapeOf(m).cls!.field(name)?.optional === true;
    if (this.module.seesMore && varies(val.type)) return this.branchOnTruth(this.isPresent(val, name, n.pos), yes, no);
    if (this.module.isUsual && ([val.type, ...val.type.members].some(m => this.mayBeAdded(m, name)) || val.type.members.some(m => varies(m) || this.isRecord(m)))) return this.branchOnTruth(this.callLib("$hasKey", [val, key], n.pos), yes, no);
    this.mustNotBeAdded(val, name);
    for (const f of all.map(m => m.cls?.field(name))) if (f != null) f.isAskedFor = true;
    this.touchTags(val, name);
    this.branchOnType(val, this.ts.filter(this.ts.borrowed(val.type), m => this.tellsOf(m, key.type.str, key.type.kind === TK.Str, n.pos)), yes, no);
  }

  /** The library goes by the type. */
  mustNotBeAdded(val: Val, name: string): void {
    if (![val.type, ...val.type.members].some(m => this.hasMore(m) && this.mayBeAdded(m, name))) return;
    const one = (m: Val): Val => (this.hasMore(m.type) ? this.callLib("$mustNotBeAdded", [this.moreOf(m), this.value(this.string(name), val.pos)], val.pos) : this.nothing(val.pos));
    if (val.type.kind === TK.Union) this.perMember(this.value(this.rvalue(val), val.pos), Want.Borrow, one);
    else one(val);
  }

  /** Whether all that is of type `m` has such a member. It fails if the type does not tell. */
  private tellsOf(m: Type, name: string, isText: boolean, pos: i32): boolean {
    const found = this.hasMember(m, name);
    const shape = this.shapeOf(m);
    const c = shape.kind === TK.Class || shape.kind === TK.Struct ? shape.cls! : null;
    let isKnown = c !== null && isText && !c.isTuple && !isReserved(name) && !this.setterFor(this.value(this.temp(m), pos), name);
    for (let at = c; at !== null; at = at.base) isKnown &&= at.module?.isLib !== true && !at.ghosts.some(f => f.name === name);
    if (c !== null && c.sym === null) isKnown &&= c.field(name)?.optional !== true;
    if (c?.field(name) != null) isKnown &&= !this.p.comesLater(c!.field(name)!);
    if (isKnown && !found) isKnown = !INHERITED.includes(name) && (c!.sym === null || !this.p.isRedefined(c!.decl!, name));
    if (this.module.isLib) isKnown = c === null || (found ? c.field(name)?.optional !== true : c.sym === null || !this.p.isRedefined(c.decl!, name));
    if (c !== null && !found && !this.module.isLib) this.p.list(c);
    if (!isKnown || c?.isForeign === true) this.fail("unsupported", this.p.because("The type does not tell whether a " + m.toString() + " has '" + name + "'", m), pos);
    return found;
  }

  /** The members of the union in `obj` whose field `name` can only be `wanted`. Null if the field does not tell them apart. */
  variants(obj: Val, name: string, wanted: Type): Type | null {
    if (obj.type.kind !== TK.Union) return null;
    const seen = this.ts.borrowed(obj.type);
    const matching: Type[] = [];
    for (const m of seen.members) {
      const c = this.shapeOf(m).cls;
      if (c === null || m.kind === TK.Str) return null;
      this.p.resolveClass(c);
      const type = name === "length" && c.isTuple && !c.fields.some(f => f.optional) ? this.number(c.fields.length).type : c.field(name)?.type;
      if (type === undefined || !type.isSingleton()) return null;
      if (this.overlaps(type, wanted)) matching.push(m);
    }
    return this.ts.union(matching);
  }

  touchTags(obj: Val, name: string): void {
    for (const m of obj.type.kind === TK.Union ? obj.type.members.slice() : [obj.type]) {
      const f = m.kind === TK.Class && !m.cls!.transparent ? m.cls!.field(name) : null;
      if (f !== null) this.touchField(new Place(this.rvalue(obj), true, [], m), f, false, obj.pos);
    }
  }

  private discriminate(obj: Val, name: string, wanted: Type, yes: Target, no: Target): boolean {
    const t = this.variants(obj, name, wanted);
    if (t === null) return false;
    this.touchTags(obj, name);
    this.branchOnType(obj, t, yes, no);
    return true;
  }

  finished(step: Val, yes: Target, no: Target): void {
    if (!this.discriminate(step, "done", this.ts.yes, yes, no)) this.branchOnTruth(this.member(step, "done", null, step.pos), yes, no);
  }

  /** What `typeof` calls `name` among the values of `t`. Null if only the library can tell. */
  typeofPart(t: Type, name: string): Type | null {
    if (t.kind === TK.Union && t.has(TK.Any)) return name === "symbol" ? this.ts.empty : this.typeofPart(this.ts.any, name);
    if (t.kind !== TK.Any) return this.ts.filter(t, m => this.typeofName(m) === name);
    switch (name) {
      case "number":
        return this.ts.f64;
      case "string":
        return this.ts.str;
      case "boolean":
        return this.ts.bool;
      case "undefined":
        return this.ts.undef;
      case "symbol":
      case "bigint":
      case "function":
        if (this.p.guest !== null) return this.p.guest.asksJs(this.module) || this.module.seesMore ? null : this.ts.never;
        if (name === "bigint" && this.p.big !== null) return this.p.big;
        if (name === "symbol" && this.p.usual !== null && !this.p.classOf(this.p.lib("Symbol"), []).cls!.isAbstract) return this.p.classOf(this.p.lib("Symbol"), []);
        if (name === "function" && this.module.seesMore) return null;
        return this.ts.never;
      default:
        return null;
    }
  }

  protected isNullishLiteral(n: Node): boolean {
    return n.kind === K.Null || (n.kind === K.Ident && n.str === "undefined");
  }

  private equality(n: Node, yes: Target, no: Target): void {
    const flip = this.isNullishLiteral(n.a!) || n.a!.kind === K.Str || n.a!.kind === K.Num;
    const left = flip ? n.b! : n.a!;
    const right = flip ? n.a! : n.b!;
    const loose = n.op === T.EqEq || n.op === T.NotEq;
    if ((this.mayBeNaN(left) || this.mayBeNaN(right)) && !loose) {
      const miss = this.isIdle(right) ? no : this.target();
      const side = (e: Node, otherwise: Target): Val => ((this.marked = e), this.mayBeNaN(e) ? this.laxly(e, null, Want.Borrow, Lack.Number, otherwise) : this.laxly(e, null, Want.Borrow, Lack.Look)), a = this.settle(side(left, miss)), x = this.rvalue(a);
      this.branchOnEquality(a, x, side(right, no), yes, no);
      if (miss !== no && this.start(miss)) side(right, no), this.jump(no, n.pos);
      return;
    }
    if (this.mayMiss(left, null)) {
      const miss = this.target(), there = this.elementOr(left, miss);
      if (there.type.kind === TK.Str && right.kind === K.Index && !this.tested.has(right) && this.ts.isSubtype(this.typeOf(right.a!), this.ts.str)) this.branchOnEquality(there, this.rvalue(there), this.elementOr(right, no), yes, no);
      else this.compare(there, right, loose, yes, no);
      if (this.start(miss)) this.compare(this.nothing(n.pos), right, loose, yes, no);
      return;
    }
    if (left.kind === K.OptChain) {
      const outer = this.nil;
      const flips = this.isNullishLiteral(right) || right.kind <= K.Str || right.kind === K.True || right.kind === K.False;
      const cut = this.target();
      this.nil = !flips ? cut : this.isNullishLiteral(right) && (loose || right.kind !== K.Null) ? yes : no;
      const inner = this.expr(left.a!, null, Want.Borrow);
      this.nil = outer;
      if (!this.dead) this.compare(inner, right, loose, yes, no);
      if (!flips && this.start(cut)) this.compare(this.nothing(n.pos), right, loose, yes, no);
      return;
    }
    if (!loose && this.mayBePart(left) && this.changesNothing(right)) {
      const a = this.part(left), b = a.type === this.partType() ? this.expr(right, this.ts.str, Want.Borrow) : null;
      if (b === null) return this.compare(a, right, loose, yes, no);
      if (b.type.kind === TK.Str) return this.plainBranch(this.rvalue(this.callMethod(a, "is", [b], n.pos)), yes, no, n.pos);
      const text = this.callMethod(a, "text", [], n.pos);
      return this.branchOnEquality(text, this.rvalue(text), b, yes, no);
    }
    if (left.kind === K.Unary && left.op === T.Typeof && right.kind === K.Str) {
      const val = this.expr(left.a!, null, Want.Borrow);
      this.mustHaveKind(val);
      if (val.clo !== null) return this.jump(right.str === "function" ? yes : no, n.pos);
      const part = this.typeofPart(this.ts.borrowed(val.type), right.str);
      if (part !== null) return this.branchOnType(val, part, yes, no);
      return this.compare(this.callLib("$typeof", [val], n.pos), right, false, yes, no);
    }
    if (left.kind === K.Dot && !left.has(F.Optional) && !left.has(F.Private)) {
      const obj = this.object(left);
      if (obj.type.kind === TK.Union && !loose && this.variants(obj, left.str, this.ts.never) !== null) {
        const wanted = this.expr(right, null, Want.Borrow);
        if (wanted.type.isSingleton() && this.discriminate(obj, left.str, wanted.type, yes, no)) return;
        const tag = this.member(obj, left.str, null, left.pos);
        return this.branchOnEquality(tag, this.rvalue(tag), wanted, yes, no);
      }
      return this.compare(this.member(obj, left.str, null, left.pos), right, loose, yes, no);
    }
    if (this.strays(left) && this.p.guest === null) {
      const miss = this.target();
      this.compare(this.rarely(miss, !left.has(GOES_BEYOND), none => this.elementOr(left, none)), right, loose, yes, no);
      if (this.start(miss)) this.compare(this.nothing(n.pos), right, loose, yes, no);
      return;
    }
    if (left.kind === K.Ident || left.kind === K.As || left.kind === K.Call || left.kind === K.Cond) this.canDoWithout(left, Lack.Look);
    this.compare(this.subject(left), right, loose, yes, no);
  }

  private compare(a: Val, right: Node, loose: boolean, yes: Target, no: Target): void {
    if (this.dead) return;
    if (loose && this.isNullishLiteral(right)) return this.branchOnType(a, this.ts.union2(this.ts.nul, this.ts.undef), yes, no);
    if (loose && !this.module.isUsual) this.fail("unsupported", "Use === here", right.pos);
    if (a.clo !== null) {
      if (this.p.asksJs(this.module)) return this.compare(this.any(a), right, loose, yes, no);
      if (this.isUntyped) return this.compare(this.value(this.coerce(a, this.ts.any), a.pos), right, loose, yes, no);
      if (!this.isNullishLiteral(right)) this.fail("unsupported", "Cannot compare this function", right.pos);
      return this.jump(no, right.pos);
    }
    const x = a.bigLiteral ? null : this.rvalue(a);
    if (right.kind === K.Ident || right.kind === K.Index || right.kind === K.As || right.kind === K.Call || right.kind === K.Cond) this.canDoWithout(right, Lack.Look, (right.kind === K.Index || right.kind === K.Call) && x?.type.isNumber() === true ? no : null);
    const b = this.expr(right, x === null ? null : x.type, Want.Borrow);
    if (loose && !this.convertsNothing(a.type, b.type)) return this.branchOnTruth(this.callLib("$looselyEquals", [this.value(x!, a.pos), b], right.pos), yes, no);
    this.branchOnEquality(a, x ?? this.coerce(a, b.type), b, yes, no);
  }

  /** `==` is `===` for these. */
  private convertsNothing(a: Type, b: Type): boolean {
    const kinds = (t: Type): string[] => (t.kind === TK.Union ? t.members.slice() : [t]).filter(m => !m.isNullish()).map(m => (m.kind === TK.Any ? "" : this.typeofName(m)));
    const all = new Set<string>([...kinds(a), ...kinds(b)]);
    return all.size <= 1 && !all.has("") && !(a.has(TK.Null) && b.has(TK.Undef)) && !(a.has(TK.Undef) && b.has(TK.Null));
  }

  /** `x` is the value of `a`. */
  branchOnEquality(a: Val, x: Var, b: Val, yes: Target, no: Target): void {
    const isNamed = (t: Type): boolean => t.kind === TK.Static && this.p.asksJs(this.module);
    if (isNamed(b.type)) return this.branchOnEquality(a, x, this.any(b), yes, no);
    if (isNamed(x.type)) return this.branchOnEquality(this.any(a), this.rvalue(this.any(a)), b, yes, no);
    if (x.type !== b.type && [x.type, b.type].some(t => t.sym?.kind === SK.Module)) this.fail("unsupported", "A module has several names", a.pos);
    const isMaker = (t: Type, other: Type): boolean => t.kind === TK.Static && t.sym?.kind === SK.Class && t.sym!.module.isLib && !this.isClassName(t) && (other.has(TK.Fn) || other.has(TK.Any));
    if (this.module.isUsual && ((b.clo === null && isMaker(b.type, x.type)) || isMaker(x.type, b.type))) this.fail("identity", "Something else passes for this class, so that it cannot be compared", a.pos);
    if (this.isClassName(b.type) && b.clo === null && x.type !== b.type) return this.branchOnEquality(a, x, this.metaValue(b.type.sym!, b.pos), yes, no);
    if (this.isClassName(x.type) && x.type !== b.type) return this.branchOnEquality(a, this.rvalue(this.metaValue(x.type.sym!, a.pos)), b, yes, no);
    const y = b.bigLiteral ? this.coerce(b, x.type) : this.rvalue(b);
    const c = this.equals(x, y, a.pos);
    const isAskedAgain = a.narrow !== null && y.type.isUnit();
    if (x.type.kind !== TK.Union && x.type.kind !== TK.Any && y.type.kind !== TK.Union && !isAskedAgain) return this.plainBranch(c, yes, no, a.pos);
    const token = this.witness(a);
    const doubled = (t: Type): Type => (t.has(TK.F32) ? this.ts.union2(t, this.ts.f64) : t);
    const common = y.type.kind === TK.Any ? x.type : y.type.isNumber() && x.type.kind === TK.Union ? this.ts.filter(x.type, m => m.isNumber()) : this.intersect(x.type, doubled(y.type));
    const envYes = this.narrowed(a, x.type.kind === TK.Any && !y.type.isUnit() ? x.type : common, token);
    if (b.key !== "" && b.place !== null && b.deps.length === 0 && y.type.kind === TK.Union && x.type.kind !== TK.Any) {
      envYes.map.set(b.key, new Narrow(this.intersect(y.type, doubled(x.type)), -1));
    }
    const envNo = this.narrowed(a, y.type.isSingleton() ? this.subtract(x.type, y.type) : x.type, token);
    this.branch(c, yes, envYes, no, envNo, a.pos);
  }

  private isAddress(t: Type): boolean {
    if (t.kind === TK.Union) return t.members.every(m => m.isNullish() || this.isAddress(m));
    return (t.isCell() && t !== this.ts.str) || t.isPinned();
  }

  isBytes(t: Type): boolean {
    return t.kind === TK.Str && t.lit && t.str !== "" && [...t.str].every(c => c < "\xff");
  }

  /** As `$wordOfText`. */
  wordOf(text: string, pos: i32): Var {
    let digits = "";
    for (const c of text.slice(0, 8)) digits = c.charCodeAt(0).toString(16).padStart(2, "0") + digits;
    return this.p.word(this.ts.u64, "0x" + digits, false, this.module, pos);
  }

  /** Asks only about those of `all` that have the hash of `text`, in part. `ask` goes on with `next` if it is another. */
  protected byHash(text: Val, all: string[], ask: (i: int, next: Target) => void, otherwise: Target): void {
    const mask = (4 << (31 - Math.clz32(all.length))) - 1, ins = new Ins(Op.Switch, text.pos), groups = new Map<int, Target>();
    const spread = (by: int): int => new Set<int>(all.map(s => (hashOf(s) >>> by) & mask)).size;
    let shift = 0;
    for (let by = 1; mask * 2 ** by < 2 ** 30; by++) if (spread(by) > spread(shift)) shift = by;
    ins.a = this.rvalue(this.callLib("$partOfHash", [text, this.value(this.number(shift), text.pos), this.value(this.number(mask), text.pos)], text.pos));
    this.cur.ins.push(ins);
    for (const part of new Set<int>(all.map(s => (hashOf(s) >>> shift) & mask))) {
      groups.set(part, this.target());
      ins.addCase(part);
      ins.addTarget(this.edge(groups.get(part)!, this.env.clone()));
    }
    ins.other = this.edge(otherwise, this.env.clone());
    this.dead = true;
    for (const [part, group] of groups) {
      this.start(group);
      for (const [i, s] of all.entries()) {
        if (((hashOf(s) >>> shift) & mask) !== part || this.dead) continue;
        const next = this.target();
        ask(i, next);
        this.start(next);
      }
      if (!this.dead) this.jump(otherwise, text.pos);
    }
  }

  /** `a === b` */
  equals(a: Var, b: Var, pos: i32): Var {
    const ts = this.ts;
    const x = a.type;
    const y = b.type;
    if (y.isUnit()) return this.test(a, y, pos);
    if (x.isUnit()) return this.test(b, x, pos);
    if (x !== y && (this.hasForeign(x) || this.hasForeign(y))) return this.rvalue(this.callLib("$strictEquals", [this.value(a, pos), this.value(b, pos)], pos));
    this.mustNotBeRaw(x, pos);
    this.mustNotBeRaw(y, pos);
    if (x.isNumber() && y.isNumber()) {
      if (x.kind !== TK.Int || y.kind !== TK.Int) return this.bin(B.Eq, this.asFloat(a, pos), this.asFloat(b, pos), ts.bool, pos);
      if (x.hi < y.lo || y.hi < x.lo) return this.boolean(false);
      if (x.isSingleton() && y.isSingleton()) return this.boolean(true);
      return this.bin(B.Eq, this.comparable(a, b, pos), this.comparable(b, a, pos), ts.bool, pos);
    }
    const isTurned = (word: Type, other: Type): boolean => this.p.big !== null && this.servesUsual && this.holdsWord(word) && !this.holdsWord(other) && (this.isBig(other) || other.kind === TK.Any);
    if (isTurned(x, y)) return this.equals(this.bigOrWord(a, ts.any, pos)!, b, pos);
    if (isTurned(y, x)) return this.equals(a, this.bigOrWord(b, ts.any, pos)!, pos);
    if ((x.has(TK.I64) && y.has(TK.U64)) || (x.has(TK.U64) && y.has(TK.I64))) this.fail("type", "Convert one of " + x.toString() + " and " + y.toString(), pos);
    const isByValue = this.p.usual !== null && (this.p.guest === null || (x.kind !== TK.Any && y.kind !== TK.Any)) && (this.module.seesMore || (this.module.isLib && (this.p.big !== null || this.p.guest === null))) && this.fn.name !== "$isSame";
    const known = x.kind === TK.Any ? y : y.kind === TK.Any ? x : ts.never, isCalled = x !== y && (known.has(TK.Fn) || [known, ...known.members].some(t => t.cls?.isMeta === true));
    const hasFace = this.p.guest !== null && this.module.seesMore && x.has(TK.Any) !== y.has(TK.Any) && !this.p.guest.border.isPlain(x.has(TK.Any) ? y : x);
    if (hasFace || (isCalled && this.p.asksJs(this.module))) return this.equals(this.rvalue(this.any(this.value(a, pos))), this.rvalue(this.any(this.value(b, pos))), pos);
    if (isCalled && isByValue) return this.equals(this.convert(a, ts.any, How.Implicit, pos), this.convert(b, ts.any, How.Implicit, pos), pos);
    if (isByValue && x === this.p.big && y === x) return this.rvalue(this.callLib("$bigEquals", [this.value(a, pos), this.value(b, pos)], pos));
    if (isByValue && ((this.isBig(x) && this.isBig(y)) || ([x, y].some(t => t.kind === TK.Any) && [x, y].some(t => t.kind === TK.Union && this.isBig(t))))) {
      return x.kind === TK.Union ? this.rvalue(this.perMember(this.value(a, pos), Want.Borrow, m => this.value(this.equals(m.v!, b, pos), pos))) : this.equals(b, a, pos);
    }
    if (isByValue && (x.kind === TK.Any || y.kind === TK.Any) && [x, y].every(t => t.kind === TK.Any || t === this.p.big)) {
      return this.rvalue(this.callLib("$sameOfAny", [this.value(a, pos), this.value(b, pos)], pos));
    }
    const isPromise = (t: Type): boolean => t.cls?.sym === this.p.lib("Promise"), mayBePromise = (t: Type): boolean => isPromise(t) || t.members.some(isPromise);
    if (isByValue && this.p.guest === null && x.kind === TK.Any && y.members.some(isPromise)) return this.equals(a, this.convert(b, x, How.Implicit, pos), pos);
    if (isByValue && this.p.guest === null && y.kind === TK.Any && x.members.some(isPromise)) return this.equals(b, a, pos);
    if (this.p.usual !== null && mayBePromise(x) && mayBePromise(y)) {
      if (x.kind === TK.Union) return this.rvalue(this.perMember(this.value(a, pos), Want.Borrow, m => this.value(this.equals(m.v!, b, pos), pos)));
      return y.kind === TK.Union ? this.equals(b, a, pos) : this.rvalue(this.callLib("$isSamePromise", [this.value(a, pos), this.value(b, pos)], pos));
    }
    for (const t of this.p.isMixed && this.fn.from?.name.endsWith(".$holdsSame") === true ? [] : [x, y, ...x.members, ...y.members]) {
      if ((t.kind === TK.Fn || t.cls?.sym === this.p.lib("Generator")) && this.p.usual !== null) this.p.compared.set(t, new Diag("identity", "Something of another type passes for one of these, so that they cannot be compared", this.module, pos, []));
    }
    if (x.kind === TK.Fn && y.kind === TK.Fn && x !== y && this.module.seesMore) {
      if (ts.guesses?.keepsStandIns === true) return this.equals(a, this.convert(b, x, How.Implicit, pos), pos);
      this.p.keepStandIns();
    }
    if (x.kind === TK.Fn && y.kind === TK.Fn && x !== y) this.fail("identity", "Functions of different types cannot be compared", pos);
    const isObject = (t: Type): boolean => t.kind === TK.Iface || t.kind === TK.Class || t.kind === TK.Any;
    if ((x.kind === TK.Iface && isObject(y)) || (y.kind === TK.Iface && isObject(x))) {
      if (x.kind === TK.Any || y.kind === TK.Any) this.fail("identity", "Narrow this value before comparing it", pos);
      return this.bin(B.Eq, a, b, ts.bool, pos);
    }
    if (x.has(TK.Iface) || y.has(TK.Iface) || (x !== y && x.has(TK.Fn) && y.has(TK.Fn))) {
      if (x.kind === TK.Union) return this.rvalue(this.perMember(this.value(a, pos), Want.Borrow, m => this.value(this.equals(m.v!, b, pos), pos)));
      if (y.kind === TK.Union) return this.equals(b, a, pos);
    }
    if (ts.holdsView(x) || ts.holdsView(y) || x.has(TK.Struct) || y.has(TK.Struct) || x.has(TK.Slice)) for (const t of [x, y]) this.p.mustBeOne(t), this.p.blame(t);
    const mayBeShown = (t: Type): boolean => ts.holdsView(t) || [t, ...t.members].some(m => m.kind === TK.Any || m.isPinned() || m.cls?.transparent === true);
    if ((ts.holdsView(x) || ts.holdsView(y)) && mayBeShown(x) && mayBeShown(y) && !this.overlaps(x, y)) return ts.holdsView(x) ? this.isViewOf(a, b, pos) : this.isViewOf(b, a, pos);
    const [these, those] = [x, y].map(t => (this.module.isUsual ? [t, ...t.members].map(m => this.p.inside(m)).filter(m => m.cls?.isTuple === true) : []));
    if (these.some(m => those.some(other => other !== m))) {
      for (const t of [...these, ...those]) this.p.useAsList(t);
      this.fail("identity", "One of these may be a copy of the other", pos);
    }
    if (!this.overlaps(x, y) && !(x.kind === TK.Union && y.isNumber()) && !(y.kind === TK.Union && x.isNumber())) return this.boolean(false);
    if (x.isSingleton() && y.isSingleton()) return this.boolean(true);
    if (ts.holdsView(x) || ts.holdsView(y) || x.has(TK.Struct) || y.has(TK.Struct) || x.has(TK.Simd) || x.has(TK.Slice)) {
      if (this.module.trusted && x.kind === TK.Ref && y.kind === TK.Ref) return this.bin(B.Eq, a, b, ts.bool, pos);
      this.fail("identity", "A value that is stored inline has no identity to compare", pos);
    }
    if ((x.kind === TK.Bool && y.kind === TK.Bool) || (x.isWord64() && x.kind === y.kind)) return this.bin(B.Eq, a, b, ts.bool, pos);
    const both = ts.union2(x, y);
    if (this.isAddress(x) && this.isAddress(y) && (both.kind !== TK.Union || both.rep !== Rep.Tagged)) {
      return this.bin(B.Eq, this.convert(a, both, How.Implicit, pos), this.convert(b, both, How.Implicit, pos), ts.bool, pos);
    }
    const exact = (t: Type): boolean => t.kind !== TK.Any && !t.has(TK.Any) && t.member(TK.Str) !== ts.str;
    if (x.isBoxed() && exact(x) && exact(y) && ts.isSubtype(y, x)) return this.bin(B.Eq, a, this.convert(b, x, How.Implicit, pos), ts.bool, pos);
    const args = [this.value(a, pos), this.value(b, pos)];
    if (x === ts.str && y.lit && y.kind === TK.Str && y.str === "") return this.bin(B.Eq, this.rvalue(this.member(args[0], "length", null, pos)), this.number(0), ts.bool, pos);
    if (x === ts.str && this.isBytes(y) && y.str.length <= 8) {
      const given = [args[0], this.value(this.number(y.str.length), pos), this.value(this.wordOf(y.str, pos), pos)];
      return this.rvalue(this.module.isUsual && this.p.guest === null && this.isInLoop() ? this.callLib("$isShortAtom", [...given, args[1]], pos) : this.callLib("$isShortText", given, pos));
    }
    if (this.isText(x) && this.isText(y)) return this.rvalue(this.callLib("$sameText", args, pos));
    if (x.has(TK.Any) || y.has(TK.Any)) {
      if (this.isBig(x) || this.isBig(y)) return this.rvalue(this.callLib("$strictEquals", args, pos));
      if (this.isAddress(y) && !y.has(TK.Str)) return this.bin(B.Eq, a, this.convert(b, x, How.Implicit, pos), ts.bool, pos);
      if (this.isAddress(x) && !x.has(TK.Str)) return this.bin(B.Eq, this.convert(a, y, How.Implicit, pos), b, ts.bool, pos);
      if (y.kind === TK.Bool) return this.bin(B.Eq, a, this.convert(b, x, How.Implicit, pos), ts.bool, pos);
      if (y.kind === TK.Int && y.lo >= -2147483648 && y.hi <= 2147483647) return this.rvalue(this.callLib("$equalsInt32", args, pos));
      return this.rvalue(this.callLib("$strictEquals", args, pos));
    }
    const split = x.kind === TK.Union ? a : b;
    const other = x.kind === TK.Union ? b : a;
    return this.rvalue(this.perMember(this.value(split, pos), Want.Borrow, m => this.value(this.equals(m.v!, other, pos), pos)));
  }

  /** What stays where it is can be told by its address. */
  private isViewOf(view: Var, kept: Var, pos: i32): Var {
    const x = view.type, y = kept.type, [split, other] = x.kind === TK.Union ? [view, kept] : [kept, view];
    if (!this.ts.holdsView(y) && split.type.kind === TK.Union) return this.rvalue(this.perMember(this.value(split, pos), Want.Borrow, m => this.value(this.equals(m.v!, other, pos), pos)));
    if (this.ts.holdsView(y) || x.kind !== TK.Ref || y.kind === TK.Any) this.fail("identity", "A value that is stored inline has no identity to compare", pos);
    return this.ts.sameShape(x.elem!, this.shapeOf(y)) ? this.bin(B.Eq, view, this.coerce(this.value(kept, pos), x), this.ts.bool, pos) : this.boolean(false);
  }

  private isCondition(n: Node): boolean {
    if (n.kind === K.Logical) return n.op !== T.Nullish && this.isCondition(n.a!) && this.isCondition(n.b!);
    if (n.kind === K.Unary) return n.op === T.Bang;
    return n.kind === K.Binary && ((n.op >= T.Lt && n.op <= T.NotEqEq) || n.op === T.Instanceof || n.op === T.In);
  }

  /** The part of the left operand that is the result. */
  private kept(a: Val, v: Var, part: Type): Val {
    if (this.isFresh(a)) return this.fresh(this.convert(a.v!, this.ts.boxedLike(this.ts.owned(part), a.v!.type), How.Proven, a.pos), a.pos);
    return this.value(this.convert(v, part, How.Proven, a.pos), a.pos);
  }

  /** Leaves through `j` if `n` decides the result, and goes on if not. */
  private shortCircuit(op: T, n: Node, j: Join, expected: Type | null): void {
    if (n.kind === K.Logical && n.op === op) {
      this.shortCircuit(op, n.a!, j, expected);
      if (!this.dead) this.shortCircuit(op, n.b!, j, expected);
      return;
    }
    const keep = this.target();
    const other = this.target();
    const yes = op === T.OrOr ? keep : other;
    const no = op === T.OrOr ? other : keep;
    let isBoolean = op !== T.Nullish && this.isCondition(n);
    if (isBoolean) this.cond(n, yes, no);
    else if (op !== T.Nullish && n.kind === K.Call) isBoolean = this.predicate(n, yes, no);
    if (isBoolean) {
      if (this.start(keep)) this.arm(j, this.value(this.boolean(op === T.OrOr), n.pos));
      this.start(other);
      return;
    }
    if (this.mayBeNaN(n)) this.canDoWithout(n, op === T.OrOr ? Lack.Number : Lack.Look, op === T.OrOr ? other : null);
    const a = this.expr(n, op === T.AndAnd ? null : expected, Want.Auto);
    if (a.clo !== null) {
      if (op !== T.AndAnd) this.arm(j, a);
      return;
    }
    const v = this.rvalue(a);
    if (op === T.Nullish) this.branchOnType(a, this.ts.union2(this.ts.nul, this.ts.undef), other, keep);
    else this.branchOnTruth(a, yes, no);
    const part = op === T.Nullish ? this.ts.nonNullish(v.type) : op === T.OrOr ? this.truthyPart(v.type) : this.falsyPart(v.type);
    if (this.start(keep)) this.arm(j, a.isSure ? this.surely(this.lax(this.kept(a, v, part), a.unseen)) : this.kept(a, v, part));
    this.start(other);
  }

  private logical(n: Node, expected: Type | null, want: Want, isLenient: boolean, lack: Lack): Val {
    const j = new Join();
    this.shortCircuit(n.op, n.a!, j, expected);
    const like = n.op === T.AndAnd ? null : j.firstType();
    if (isLenient && (lack === Lack.Look || lack === Lack.Anything) && !this.dead) this.canDoWithout(n.b!, lack);
    if (!this.dead) this.arm(j, this.expr(n.b!, expected ?? (like === null ? null : this.ts.owned(like)), want));
    return this.oneOf(j, expected, want, n.pos);
  }

  private oneOf(j: Join, expected: Type | null, want: Want, pos: i32): Val {
    const isHidden = (m: Type): boolean => j.arms.every(a => a.val.clo !== null || !a.val.type.has(m.kind) || a.val.unseen?.has(m.kind) === true), unseen = this.ts.filter(this.ts.union(j.arms.map(a => a.val.unseen ?? this.ts.never)), isHidden);
    const isRemote = j.arms.every(a => a.val.unseen === null || a.val.isRemote), isClaimed = j.arms.every(a => a.val.unseen === null || a.val.isClaimed), isSure = j.arms.some(a => a.val.isSure), either = this.lax(this.finish(j, expected === null ? null : this.ts.union2(expected, unseen), want, pos), unseen);
    either.isRemote = isRemote;
    either.isClaimed = isClaimed;
    return isSure ? this.surely(either) : either;
  }

  // ── assignment ──

  /** What the declared union `declared` is known to hold after a `given` was assigned. */
  afterAssigning(declared: Type, given: Type): Type {
    if (declared.kind !== TK.Union) return declared;
    const cells = given.kind === TK.Array && this.module.isUsual && !this.ts.isSubtype(given, declared) ? declared.members.filter(m => m.cls?.isPlaced === true && this.ts.isSubtype(given, m.cls!.fields[0].type)) : [];
    if (cells.length === 1) return cells[0];
    const seen = this.ts.isCopy(declared) ? this.ts.borrowed(given) : this.ts.boxedLike(this.ts.owned(given), declared);
    const parts = seen.kind === TK.Union ? seen.members.slice() : [seen];
    const kept = this.ts.filter(declared, m => parts.includes(m) || parts.some(g => this.overlaps(g, m) || (g.isNumber() && m.isNumber())));
    const staysItself = (g: Type): boolean => this.ts.isSubtype(g, declared) || g.isNumber();
    return kept.kind !== TK.Never && parts.every(staysItself) ? kept : this.ts.union2(kept, this.ts.nonNullish(declared));
  }

  isOwnedLocal(val: Val): boolean {
    return val.binding !== null && val.binding.kind === BK.Var && val.place !== null && !this.ts.isCopy(val.type);
  }

  /** A view for the variable `b`. What is made for it lives as long as the variable. */
  viewFor(b: Binding, val: Val, type: Type): Var {
    if (b.scope === null && this.isFresh(val)) this.p.blame(val.type);
    if (b.scope === null && this.isFresh(val)) this.fail("view-escapes", "'" + b.name + "' is only a view, and this ends with the function", val.pos);
    const endsSooner = this.isOwnedLocal(val) && b.scope !== null && val.binding!.scope !== b.scope && val.binding!.scope!.isInside(b.scope);
    if (!endsSooner && (!this.isFresh(val) || b.scope === this.scope)) return this.coerce(val, type);
    const slot = this.variable(VK.Local, val.type, "");
    b.scope!.cleanups.push(new Cleanup(CK.Drop, slot));
    this.store(this.varPlace(slot), this.consume(val), false, val.pos);
    return this.coerce(this.at(this.varPlace(slot), val.pos), type);
  }

  private isTypedElement(place: Place): boolean {
    if (place.projs.length === 0) return false;
    const from = place.projs[place.projs.length - 1].from;
    return (from.kind === TK.Typed || from.kind === TK.Slice) && from.name !== "";
  }

  /** What a typed array makes of a number. */
  private modulo(val: Val, elem: Type): Var {
    if (val.type.kind === TK.Union && val.type.has(TK.Undef) && this.ts.nonNullish(val.type).isNumber() && this.module.isLib && this.servesUsual) return this.modulo(this.callLib("$numberOf", [val], val.pos), elem);
    if (!val.type.isNumber() || this.ts.isSubtype(val.type, elem)) return this.coerce(val, elem);
    this.mustHide(val.type, elem, val.pos);
    const v = this.rvalue(val);
    const stored = this.conv(elem.kind === TK.Int ? this.toInt32(v, val.pos) : v, elem, false, val.pos);
    this.cur.last().wraps = true;
    return stored;
  }

  private converted(target: Val, given: Val): Var {
    let val = given;
    const declared = target.place!.type;
    const b = target.binding;
    const last = target.place!.projs.at(-1);
    if (b === null && this.isTypedElement(target.place!)) val = this.asReckoned(val);
    if (val.clo === null && this.p.mayBeUntrue(val.type, declared, this.module) && this.isPutOff(b === null ? this.p.doubtsPlace(target.place!) : this.p.doubts(b.owner!.module, b.decl), val.pos)) return this.temp(declared);
    if (b === null) this.noteIfEmptied(last?.field ?? null, val);
    if (last?.field != null && this.module.isUsual && this.p.guest === null) this.noteIfUntrue(val, declared);
    if (b === null && last?.kind === PK.Index) val = this.partFor(this.ts.owned(last!.from), 0, declared, val);
    if (b === null && last?.field != null && last!.field!.owner.sym === null && !last!.field!.owner.isTuple && this.isLikelyIn(last!.field!.name, val) && (val.unseen === this.ts.undef || val.isSure || !val.isRemote) && !this.ts.isSubtype(val.unseen!, declared)) this.failLater("type", "This may be " + val.unseen!.toString(), val.pos, this.teaches(() => this.p.vacate(last!.field!.owner, last!.field!.name, this.subtract(val.unseen!, declared))), false);
    if (b === null && val.unseen !== null && !this.ts.isSubtype(val.unseen, declared)) return this.p.lapse(this.p.keyOfLapse(target.place!), val.unseen), this.coerce(this.seen(val, declared), declared);
    if (b === null) return this.isTypedElement(target.place!) ? this.modulo(val, declared) : this.coerce(val, declared);
    if (b.isConst) this.fail("const", "Cannot assign to '" + b.name + "'", val.pos);
    if (b.decl !== null && !b.owner!.learned.secrets.has(b.decl) && this.ts.upgraded(declared, val.type) !== declared) this.restart(b, b.owner!.learned.secrets);
    if (val.isNaN && !b.isNaN) {
      b.owner!.learned.reckoned.add(b.decl!);
      b.owner!.learned.unseen.set(b.decl!, this.ts.undef);
      throw new Restart(b.owner!);
    }
    if (b.isNaN && !val.isNaN && val.type.has(TK.Undef)) return this.convert(this.coerce(this.seen(val), this.subtract(declared, this.ts.undef)), declared, How.Implicit, val.pos);
    if (val.isSure && !b.isSure && b.decl !== null && (b.unseen !== null || !this.ts.isSubtype(val.unseen!, declared))) {
      b.owner!.learned.sure.add(b.decl);
      b.owner!.learned.unseen.set(b.decl, this.ts.union2(b.owner!.learned.unseen.get(b.decl) ?? this.ts.never, val.unseen!));
      throw new Restart(b.owner!);
    }
    const isOpen = this.module.isUsual && this.p.guest === null && val.clo === null && val.type.kind === TK.Union && b.decl?.kind === K.Decl && !this.ts.nonNullish(declared).isNumber();
    const unseen = val.unseen ?? (isOpen ? this.ts.filter(val.type, m => m.isNullish()) : null);
    if (unseen !== null && b.decl !== null && !this.ts.isSubtype(unseen, declared)) {
      b.owner!.learned.unseen.set(b.decl, this.ts.union2(b.owner!.learned.unseen.get(b.decl) ?? this.ts.never, unseen));
      throw new Restart(b.owner!);
    }
    if (b.inferredInt && val.type.has(TK.F64) && val.type !== this.ts.whole) this.restart(b, b.owner!.learned.floats);
    if (b.inferredSingle && (val.type.has(TK.F64) || val.type.has(TK.Int))) this.restart(b, b.owner!.learned.floats);
    if (declared.isView()) return this.viewFor(b, val, declared);
    const isView = val.place !== null ? !this.ts.isCopy(val.type) : val.type.isView();
    if (isView && !this.isOwnedLocal(val) && b.decl !== null && b.kind === BK.Var && !b.owner!.learned.moved.has(b.decl)) this.restart(b, b.owner!.learned.viewed);
    return this.coerce(val, declared);
  }

  private evolve(b: Binding, val: Val): void {
    const ts = this.ts, had = b.owner!.learned.evolved.get(b.decl!) ?? ts.never, counts = had.has(TK.F64) || had.has(TK.Int);
    if (had.kind === TK.Any) return;
    const given = val.clo !== null || val.type.kind === TK.Static || val.bigLiteral ? ts.any : this.loosened(ts.owned(val.type), b.decl!.pos, -3);
    const more = ts.filter(given, m => m.kind !== TK.Undef && !ts.isSubtype(m, had) && !(m.isNumber() && counts));
    if (more.kind === TK.Never) return;
    b.owner!.learned.evolved.set(b.decl!, ts.union2(had, more));
    throw new Restart(b.owner!);
  }

  /** `target` is a variable, a field or an element. */
  protected put(target: Val, val: Val, init: boolean): Var {
    if (target.binding?.evolves === true) this.evolve(target.binding!, val);
    const place = target.place;
    if (target.tuple !== null) this.p.mustBeOne(target.tuple);
    if (target.frozen !== "" && target.tuple !== null) this.p.blame(target.tuple);
    const field = target.place?.projs.at(-1)?.field, g = this.ts.guesses;
    if (target.frozen !== "" && field?.readonly === true && field!.owner.module?.isUsual === true && g?.writable.has(field!.name) === false) g!.writable.add(field!.name), (g!.hasNewBearers = true);
    if (target.frozen !== "") this.fail("const", target.frozen, target.pos);
    if (place === null) {
      const only = target.type.isSingleton() ? this.coerce(val, target.type) : null;
      const there = target.nowhere, isNoted = there !== null && this.p.usual !== null && !init;
      if (isNoted) this.assigns(there!, false, target.pos);
      if (there !== null) this.store(there, only!, init, target.pos);
      if (isNoted) this.assigns(there!, true, target.pos);
      if (only !== null && there === null && target.binding === null && this.module.isUsual) this.trapped("this member cannot be added", target.pos);
      if (only !== null) return only;
      this.fail("assign", "Cannot assign to this " + target.type.toString(), target.pos);
    }
    const isItem = val.type.kind === TK.Any && (this.module.seesMore || this.servesUsual) && place.projs.at(-1)?.from.name.endsWith("Array") === true && place.type.isNumber();
    const isOtherWord = val.type.isWord64() && val.type.kind !== place.type.kind && place.projs.at(-1)?.from.name.endsWith("Array") === true;
    const wraps = place.type.isWord64() && this.servesUsual && this.p.big !== null && this.p.guest === null && (this.isBig(val.type) || val.type.kind === TK.Any || isOtherWord);
    const v = this.converted(target, isItem ? this.dynamic("toNumber", [val], val.pos) : wraps ? this.callLib(place.type.kind === TK.U64 ? "$wordOfBig" : "$signedWordOfBig", [this.value(this.coerceHow(val, this.p.big!, How.Cast), val.pos)], val.pos) : val);
    if (this.p.usual !== null) this.assigns(place, false, target.pos);
    if (place.projs.at(-1)?.kind === PK.Index && val.type.has(TK.Undef)) this.noteNothing(this.shapeOf(place.projs.at(-1)!.from), [v], target.pos);
    const wasLate = this.isLate(target);
    const isRenamed = target.binding === null && this.isRenamed(target);
    const isVacant = this.ts.isLinear(place.type) && !this.ts.isLinear(target.type) && !this.isReassigned(target);
    if (!init && !isVacant && target.binding === null && this.ts.isLinear(place.type) && this.p.usual !== null && this.p.guest === null && !this.fn.optimistic && this.module === this.fn.module) this.fail("nullish", "What this replaces is not released", target.pos);
    const into = this.assigned(target);
    if (isVacant) this.useFact(target);
    this.store(into, v, init, target.pos);
    if (isVacant) this.cur.last().findsVacant = true;
    if (this.p.usual !== null) this.assigns(into, true, target.pos);
    if (this.p.guest !== null && !init && into.projs.at(-1)?.field != null) this.appeared(into, target.pos);
    if (target.key !== "" && !isRenamed) {
      this.env.forget(target.key);
      const now = this.afterAssigning(place.type, val.type);
      if (now !== place.type && !target.binding?.shared) this.env.map.set(target.key, new Narrow(now, this.witnessAssigned(target, wasLate)));
    }
    target.place = into;
    return v;
  }

  protected isCode(val: Val): boolean {
    return val.clo !== null || [val.type, ...val.type.members].some(t => t.kind === TK.Fn || t.cls?.sym?.name.startsWith("$Held") === true);
  }

  /** `a.name` for `a["name"]`, where the type has no such member */
  private asNewName(n: Node): Node | null {
    if (!this.module.isUsual || this.p.guest !== null || this.isErased || (n.b!.kind !== K.Str && n.b!.kind !== K.Ident) || this.waitsForType(n.a!)) return null;
    const key = this.typeOf(n.b!);
    if (!key.lit || key.kind !== TK.Str || isIndex(key.str) || isTaken(key.str)) return null;
    const shape = this.shapeOf(this.typeOf(n.a!));
    if ((shape.kind !== TK.Struct && shape.kind !== TK.Class) || shape.cls!.isTuple || shape.cls!.isMeta || this.isRecord(shape) || this.hasMember(shape, key.str) || this.hasMember(shape, "set " + key.str) || this.hasMember(shape, "$put")) return null;
    const dot = new Node(K.Dot, n.pos);
    [dot.a, dot.str, dot.end] = [n.a, key.str, n.end];
    return dot;
  }

  private needsCell(val: Val): boolean {
    return !this.ts.isCopy(val.type) || this.ts.holdsView(val.type) || (this.module.isUsual && this.p.guest === null && val.type.kind === TK.Struct);
  }

  private forSetter(obj: Val, name: string, val: Val): Val {
    const c = this.p.guest === null && val.type.kind !== TK.Str ? this.p.declarer(this.methodsOf(obj.type)!, "set " + name) : null;
    return c?.sym?.name === "URL" && c!.module!.isLib ? this.text(val) : val;
  }

  protected setterFor(obj: Val, name: string): boolean {
    const c = this.methodsOf(obj.type);
    return c !== null && c.field(name) === null && (this.p.declarer(c, "set " + name) !== null || c.field("set " + name) !== null);
  }

  /** Assigns what `compute` makes of the old value, which it is given only if `reads`. */
  private modify(left: Node, reads: boolean, compute: (old: Val | null, expected: Type | null) => Val, getsObject: boolean = false, isCounted: boolean = false): Val {
    if (left.kind === K.NonNull || left.kind === K.As) return this.modify(left.a!, reads, compute, getsObject, isCounted);
    const named = left.kind === K.Index ? this.asNewName(left) : null;
    if (named !== null) return this.expr(left.b!, null, Want.Borrow), this.modify(named, reads, compute, getsObject);
    if ((left.kind !== K.Dot && left.kind !== K.Index) || !this.module.isLaxAt(left.pos)) return this.modifyNow(left, reads, compute, getsObject, isCounted);
    let isSaid = false;
    const val = this.modifyNow(left, reads, (old, expected) => {
      const made = compute(old, expected), kept = made.clo === null && made.type.kind !== TK.Never ? this.settle(made) : made;
      isSaid = !this.dead;
      if (isSaid) this.beLax(1, left.pos);
      return kept;
    }, getsObject, isCounted);
    if (isSaid && !this.dead) this.beLax(0, left.pos);
    return val;
  }

  private beLax(how: int, pos: i32): void {
    this.callLib("$beLax", [this.value(this.number(how), pos)], pos);
  }

  private modifyNow(left: Node, reads: boolean, compute: (old: Val | null, expected: Type | null) => Val, getsObject: boolean, isCounted: boolean): Val {
    const isLax = this.module.isLaxAt(left.pos), way = isLax && this.isUntyped ? "Laxly" : "";
    let target: Val;
    this.roomFor = null;
    this.assigned2 = reads && (left.kind !== K.Index || left.b!.kind <= K.Str) ? null : left;
    if (left.kind === K.Dot && left.a!.kind === K.Super) {
      const val = this.settle(this.lend(compute(reads ? this.accessAbove("get " + left.str, [], left.pos) : null, null)));
      this.accessAbove("set " + left.str, [val], left.pos);
      return val;
    }
    if (left.kind === K.Dot) {
      const written = this.lend(this.module.isUsual ? this.existing(this.object(left), left.str, left.pos) : this.object(left));
      if (written.type.kind === TK.Never && written.clo === null) return written;
      const isAside = written.clo === null && this.isGivenAside(written, left.str);
      if (isAside) this.p.blame(written.type);
      const obj = this.isUntyped && (isAside || written.clo !== null || written.type.kind === TK.Fn || this.isOpenError(written.type) || (isLax && written.type.kind !== TK.Static)) ? this.value(this.coerce(written, this.ts.any), left.pos) : written;
      const name = left.str;
      if (this.isUntyped && isOfSymbol(name) && (obj.type.kind === TK.Any || this.isOpenRecord(obj.type))) {
        const self = this.settle(this.value(this.coerce(obj, this.ts.any), left.pos)), val = this.settle(this.value(this.coerce(compute(reads ? this.member(self, name, null, left.pos) : null, this.ts.any), this.ts.any), left.pos));
        this.callLib("$writeSymbol" + way, [self, this.value(this.string(name), left.pos), val], left.pos);
        return val;
      }
      if (!this.module.isLib && this.isRecord(obj.type)) return this.setByKey(left, obj, this.value(this.string(name), left.pos), reads, compute)!;
      const bare = left.a!.kind === K.As && this.p.guest !== null ? this.typeOf(left.a!.a!).cls : null;
      if (bare !== null && this.p.declarer(bare, name) !== null) this.p.guest!.mustNotBeOpened(bare.sym);
      const isCalled = this.p.asksJs(this.module) && (obj.clo !== null || obj.type.kind === TK.Fn) && name !== "prototype";
      if (isCalled || (this.p.guest !== null && this.isUntold(obj.type, name, left.pos))) return this.setForeign(this.value(this.coerce(obj, this.ts.any), left.pos), name, compute, reads, left.pos);
      if (this.p.guest !== null && (obj.type.kind === TK.Any || (this.isForeign(obj.type) && !obj.isExact))) return this.setForeign(obj, name, compute, reads, left.pos);
      const named = obj.type.kind === TK.Static && obj.clo === null && obj.type.sym?.kind === SK.Class ? this.p.staticsOf(obj.type.sym!) : null;
      if (named !== null && this.p.hasMore(named) && this.p.declarer(named, "static set " + name)?.module!.isLib === true) {
        const val = this.settle(compute(reads ? this.member(obj, name, null, left.pos) : null, null));
        this.callStatic(named, "static set " + name, [val], left.pos);
        return val;
      }
      if (this.mayBeStored(obj.type, name) || obj.type.members.some(m => this.canGetMore(m) && this.isFree(m, name))) {
        if (!this.mayBeAdded(obj.type, name)) for (const m of [obj.type, ...obj.type.members]) if (this.canGetMore(m) && this.isFree(m, name) && this.p.extend(this.shapeOf(m).cls!, name)) this.fail("member", "This adds a property to a " + m.toString(), left.pos);
        const self = this.settle(this.lend(obj)), val = this.settle(this.value(this.coerce(compute(reads ? this.member(self, name, null, left.pos) : null, this.ts.any), this.ts.any), left.pos));
        if (self.type.kind === TK.Union) this.perMember(self, Want.Borrow, m => (this.setMember(m, name, val, left.pos), this.nothing(left.pos)));
        else this.setMember(self, name, val, left.pos);
        return val;
      }
      if (obj.type.kind === TK.Any && this.module.isUsual && !this.isErased && this.p.guest === null && this.beganWithout(left.a!, name)) return this.leaveTypes("this adds a property to what the library has made", left.pos);
      if (obj.type.kind === TK.Any || this.setterFor(obj, name)) {
        const self = this.settle(obj);
        if (!reads && obj.type.cls?.module?.isUsual === true) (this.roomFor = left), (this.room = Lack.Anything);
        const given = compute(reads ? this.member(self, name, null, left.pos) : null, obj.type.kind === TK.Any && getsObject ? obj.type : null);
        const val = this.settle(obj.type.kind === TK.Any && (given.clo !== null || this.needsCell(given)) ? this.value(this.coerce(given, obj.type), left.pos) : given);
        if (this.p.isMixed && obj.type.kind === TK.Any && given.clo === null && given.type.kind !== TK.Any && (left.a!.kind === K.As || this.module.open.has(left.a!))) this.p.storedBlindly.push([name, given.type]);
        if (this.isLikelyField(self, name) && val.clo === null && !self.likely!.cls!.field(name)!.readonly) this.asLikely(self, name, val);
        else if (obj.type.kind === TK.Any && this.isUntyped) this.callLib("$writeName" + way, [this.late(self, left), this.value(this.string(name), left.pos), this.value(this.coerce(val, obj.type), left.pos)], left.pos);
        else if (obj.type.kind === TK.Any) this.dynamic("set", [this.late(self, left), this.value(this.string(name), left.pos), val], left.pos);
        else this.callMethod(self, "set " + name, [this.forSetter(self, name, this.ts.nonNullish(val.type).isNumber() ? this.seen(val) : val)], left.pos);
        return val;
      }
      if (obj.type.kind === TK.Union && obj.type.members.every(m => m.kind === TK.Class) && this.commonBase(obj.type, name) === null) {
        const self = this.settle(obj), old = reads || !obj.type.members.some(m => this.hasMember(m, "get " + name)) ? this.member(self, name, null, left.pos) : null;
        const val = this.settle(this.putAway(compute(reads ? old : null, old?.type ?? null), null));
        this.perMember(self, Want.Borrow, m => (this.isRecord(m.type) ? this.setByKey(left, m, this.value(this.string(name), left.pos), false, () => val) : this.setterFor(m, name) ? this.callMethod(m, "set " + name, [val], left.pos) : this.put(this.member(m, name, null, left.pos), val, false), this.nothing(left.pos)));
        return val;
      }
      if (name === "lastIndex" && this.isUntyped && this.p.words.has("freeze") && this.hasMember(obj.type, "$willMove")) this.callMethod(obj, "$willMove", [], left.pos);
      if (name === "length" && this.shapeOf(obj.type).kind === TK.Array) {
        if (left.has(MAY_SKIP) && this.module.isUsual && this.p.guest === null && !this.ts.isSubtype(this.ts.undef, this.shapeOf(obj.type).elem!)) this.failLater("unsupported", "This may make a hole", left.pos, this.teaches(() => this.p.hasHolesAt(this.keyOfList(left.a!, obj), this.ts.owned(this.shapeOf(obj.type)))), false);
        const val = compute(reads ? this.member(obj, name, null, left.pos) : null, null);
        this.mustTakeLength(obj, val);
        this.callLib((this.isUntyped && this.shapeOf(obj.type).elem?.kind === TK.Any) || (this.module.isUsual && this.tellsHoles(this.shapeOf(obj.type))) ? "$setLength" : "$truncate", [obj, this.asCount(val, "$lengthOfList")], left.pos);
        return val;
      }
      const isSure = left.a!.kind === K.As && isRef(left.a!.b, "any") && this.module.isUsual && this.p.guest === null && !this.p.isUntyped && obj.clo === null && obj.type.kind > TK.Any, held = this.shapeOf(obj.type);
      if (isSure && ![TK.Union, TK.Fn, TK.Static, TK.Iface].includes(held.kind) && held.cls?.isTuple !== true && !this.isRecord(held) && !this.hasMember(held, name)) this.fail("erased", obj.type.toString() + " has no room for '" + name + "'", left.pos);
      this.isTarget = !reads;
      this.isChanging = true;
      target = this.member(obj, name, null, left.pos);
      this.isTarget = this.isChanging = false;
    } else if (left.kind === K.Index) {
      if (left === this.unused?.a && !reads) this.doubtIfTextGetsIn(left, this.unused!.b!);
      const lent = this.lend(this.module.isUsual ? this.existing(this.object(left), "[]", left.pos) : this.object(left));
      if (lent.type.kind === TK.Never) return lent;
      const isCalled = this.isUntyped && (lent.clo !== null || lent.type.kind === TK.Fn || (this.isErased && this.isPrimitive(lent.type)) || (isLax && this.isRecord(lent.type))), obj = isCalled ? this.settle(this.value(this.coerce(lent, this.ts.any), left.pos)) : this.changesNothing(left.b!) ? lent : this.settle(lent);
      if (left.has(MAY_SKIP) && left.b!.kind === K.As && !left.b!.has(IS_TOLD) && this.module.isUsual && this.areLiterals(this.typeOf(left.b!))) this.p.noteCast(this.typeOf(left.b!), true);
      const isNamed = this.module.isUsual && this.p.guest === null && this.isRecord(obj.type) && this.ts.nonNullish(this.typeOf(left.b!)).kind === TK.Str;
      const key = this.settle(isNamed ? this.keyNamed(left.b!) : this.expr(left.b!, null, Want.Borrow)), isOfJs = obj.type.kind === TK.Any || this.isForeign(obj.type);
      this.doubtIfInherited(obj, key);
      const mayRun = reads && this.module.isUsual && !this.isRecord(obj.type) && !(key.type.kind === TK.Union ? key.type.members.slice() : [key.type]).every(t => t.kind < TK.Any || this.isPrimitive(t));
      const index = mayRun ? this.settle(this.dynamic("keyFor", [isOfJs ? obj : this.value(this.boolean(true), left.pos), key], left.pos)) : key;
      if (isOfJs) {
        const self = this.settle(obj);
        const given = compute(reads ? this.element(this.late(self, left), index, left.pos) : null, this.p.guest === null && !getsObject ? null : this.ts.any);
        if (this.module.isUsual && !index.type.isNumber() && this.isCode(given)) this.p.passing.storesCode = true;
        if (this.module.isUsual && !index.type.isNumber() && !reads && given.type.kind === TK.Any) this.p.passing.storesAnything = true;
        const val = this.settle((this.p.guest === null && given.clo === null && !this.needsCell(given)) || given.type.kind <= TK.Str ? given : this.value(this.coerce(given, this.ts.any), left.pos));
        if (this.isUntyped && (index.type.isNumber() || index.type.kind === TK.Any)) this.callLib("$writeItem", [this.late(self, left), this.asKey(index), this.value(this.coerce(val, this.ts.any), left.pos), this.value(this.boolean(isLax), left.pos)], left.pos);
        else if (way !== "") this.callLib("$setLaxly", [this.late(self, left), index, this.value(this.coerce(val, this.ts.any), left.pos)], left.pos);
        else this.dynamic("set", [this.late(self, left), index, val], left.pos);
        if (left.has(MAY_SKIP) && this.module.isUsual && this.p.guest === null && !this.p.isUntyped && this.p.words.has("%holes of " + nameOfList(left.a!))) this.fail("erased", "This may make a hole in a list of anything", left.pos);
        if (left.has(MAY_SINK) && index.type.kind !== TK.Str && this.module.isUsual && this.p.guest === null && !this.p.isUntyped) this.fail("erased", "This may give a list a property", left.pos);
        return val;
      }
      if (this.module.isUsual && obj.type.cls?.module?.isLib === true && this.hasMember(obj.type, "$put")) {
        const self = this.settle(obj), val = this.settle(compute(reads ? this.element(self, index, left.pos) : null, null));
        this.callMethod(self, "$put", [index, val], left.pos);
        return val;
      }
      if (this.module.isUsual && obj.type.kind === TK.Union && obj.type.members.some(m => this.isRecord(m))) {
        const record = obj.type.members.find(m => this.isRecord(m))!, self = this.settle(obj), item = this.shapeOf(record).cls!.targs[0];
        if (this.p.makesRecords(obj.type, record)) this.fail("type", "This may add a key to what is no record", left.pos);
        const val = this.settle(compute(reads ? this.element(self, index, left.pos) : null, item));
        this.perMember(self, Want.Borrow, m => {
          if (this.setByKey(left, m, index, false, () => val) === null) this.put(this.element(m, index, left.pos), val, false);
          return this.nothing(left.pos);
        });
        return val;
      }
      if (this.module.isUsual && obj.type.kind === TK.Union && obj.type.members.every(m => this.shapeOf(m).kind === TK.Array || this.isTypedList(m))) {
        const self = this.settle(obj), isTyped = obj.type.members.some(m => this.isTypedList(m)), read = (m: Val): Val => (left.has(MAY_GROW) ? this.orNothing(miss => this.itemOr(m, index, miss, left.pos), null, left.pos) : this.element(m, index, left.pos));
        const val = this.settle(compute(reads ? this.perMember(self, Want.Borrow, read) : null, isTyped ? null : this.ts.union(obj.type.members.map(m => this.shapeOf(m).elem!))));
        this.perMember(self, Want.Borrow, m => {
          if (left === this.unused?.a && left.has(MAY_STRAY) && this.isTypedList(m.type)) return this.setInside(left, m, index, false, () => val), this.nothing(left.pos);
          if (this.setByKey(left, m, index, false, () => val) === null) this.put(this.element(m, index, left.pos), val, false);
          return this.nothing(left.pos);
        });
        return val;
      }
      const set = this.setByKey(left, obj, index, reads, compute);
      if (set !== null) return set;
      if ((left === this.unused?.a || left === this.partOfPattern) && ((reads && this.unused!.op < T.AndAndEq && this.maySink(left, this.shapeOf(obj.type), index) && [this.shapeOf(obj.type).elem!].every(t => t.kind === TK.Str || t.kind === TK.Int || t.kind === TK.F64)) || ((this.mayStray(left) || this.isErased) && this.shapeOf(obj.type).kind !== TK.Array && this.isTypedList(obj.type)))) return this.setInside(left, obj, index, reads, compute);
      if (this.isErased && this.isTypedList(obj.type)) {
        const self = this.settle(obj), val = this.settle(compute(reads ? this.orNothing(miss => this.itemOr(self, index, miss, left.pos), null, left.pos) : null, null)), number = this.settle(this.asNumber(val));
        this.orNothing(miss => (this.put(this.itemOr(self, index, miss, left.pos), number, false), this.nothing(left.pos)), null, left.pos);
        return val;
      }
      this.isTarget = this.mayBeHoley(this.shapeOf(obj.type));
      target = this.element(obj, index, left.pos);
      this.isTarget = false;
    } else {
      const b = left.kind === K.Ident ? this.scope.find(left.str) : null;
      this.isCounting = isCounted;
      try {
        target = b?.isNaN === true ? this.lax(this.reference(b!, left.pos), b!.unseen) : this.laxly(left, null, Want.Borrow, Lack.Look);
      } finally {
        this.isCounting = false;
      }
    }
    const declared = target.place === null ? target.type : target.place.type;
    this.room = this.roomIn(target);
    this.roomFor = left;
    if (left.kind === K.Ident && (target.binding?.isConst === true || target.frozen !== "")) this.fail("const", "Cannot assign to '" + left.str + "'", left.pos);
    const field = target.place?.projs.at(-1)?.field ?? null, isDue = field !== null && this.p.isSetSoon(field);
    const given = this.settle(compute(!reads ? null : isDue ? this.asMeant(target) : target.binding?.isNaN === true && this.reckons !== left ? this.seen(target) : target, declared));
    if (given.type.kind === TK.Never) return given;
    const mayBeNone = given.clo === null && this.p.guest === null && (given.type.kind === TK.Any || given.type === this.ts.undef || given.unseen !== null) && declared.has(TK.Undef);
    const val = target.told?.kind === TK.Fn ? this.value(this.coerce(given, mayBeNone ? this.ts.union2(target.told!, this.ts.undef) : target.told!), left.pos) : given;
    const v = this.put(target, val, false);
    if (!this.ts.isCopy(declared)) {
      const now = this.at(target.place!, left.pos);
      now.type = this.afterAssigning(declared, val.type);
      return now;
    }
    if (val.v !== null && !val.bigLiteral && this.ts.isCopy(val.type)) return val;
    const isThere = this.ts.nonNullish(val.type) === val.type;
    return this.value(isThere ? this.convert(v, this.ts.nonNullish(v.type), How.Proven, left.pos) : v, left.pos);
  }

  isTypedList(t: Type): boolean {
    const shape = this.shapeOf(t);
    if (shape.kind === TK.Class) this.p.resolveClass(shape.cls!);
    const list = this.shapeOf(shape.cls?.field("$items")?.type ?? shape);
    return this.module.isUsual && this.p.guest === null && (list.kind === TK.Typed || list.kind === TK.Slice) && list.name !== "" && list.name !== "Window" && (list.elem!.isNumber() || (list.elem!.isRaw && this.isUntyped));
  }

  /** A typed array takes no notice of what is put outside of it. */
  private setInside(left: Node, list: Val, index: Val, reads: boolean, compute: (old: Val | null, expected: Type | null) => Val): Val {
    const outside = this.target(), after = this.target(), right = left === this.partOfPattern ? null : this.unused!.b, isCalm = right === null || this.isIdle(right);
    const shape = this.shapeOf(list.type), item = this.shapeOf(shape.cls?.field("$items")?.type ?? shape).elem!;
    this.room = item.kind === TK.Int ? Lack.Bits : Lack.Number;
    this.roomFor = left;
    const early = reads || isCalm ? null : this.settle(compute(null, null));
    this.isStoring = true;
    const target = this.itemOr(list, index, outside, left.pos, left);
    this.isStoring = false;
    this.room = this.roomIn(target);
    this.roomFor = left;
    const val = early ?? this.settle(compute(reads ? target : null, target.type));
    if (!this.dead) this.put(target, this.isErased || (this.isUntyped && !val.type.isNumber()) ? this.asNumber(val) : val, false), this.jump(after, left.pos);
    if (this.start(outside)) {
      this.cur.cold = !left.has(GOES_BEYOND);
      if (shape.kind === TK.Array) this.sink(shape, index);
      const lost = reads && !isCalm ? this.expr(right!, null, Want.Borrow) : early;
      if (lost !== null && !this.dead && item.isNumber() && (lost.type.kind === TK.Any || !this.isPrimitive(lost.type))) this.asNumber(lost);
      if (!this.dead) this.jump(after, left.pos);
    }
    this.start(after);
    return this.nothing(left.pos);
  }

  private isChanging = false;

  private placeOfMember(obj: Val, name: string, pos: i32): Val {
    this.isChanging = true;
    const place = this.member(obj, name, null, pos);
    this.isChanging = false;
    return place;
  }

  setMember(obj: Val, name: string, val: Val, pos: i32, isNamed: boolean = false): void {
    const owner = name === "code" && this.p.guest === null ? (this.shapeOf(obj.type).cls?.field(name)?.owner ?? null) : null;
    if (owner?.name === "DOMException" && owner!.module!.isLib) this.trapped("this member cannot be assigned to", pos);
    else if (this.mayBeStored(obj.type, name)) this.whereAdded(obj, name, made => (this.setMember(made, name, val, pos), this.nothing(pos)), made => this.addTo(made, this.value(this.string(name), pos), val));
    else if (this.setterFor(obj, name)) this.callMethod(obj, "set " + name, [this.forSetter(obj, name, val)], pos);
    else if (val.type.kind >= TK.Any && this.module.isLib && this.p.guest === null && !this.p.isUntyped && (isNamed || this.mayBeSpelled(name))) {
      const place = this.placeOfMember(obj, name, pos);
      if (val.type.kind === TK.Any) this.p.putBack.add(place.type);
      else if (this.shapeOf(val.type).elem?.kind === TK.Any) this.p.makeRoomAmong(val.type, place.type);
      this.put(place, val, false);
    } else this.put(this.placeOfMember(obj, name, pos), val, false);
  }

  private partOfPattern: Node | null = null;

  assignTo(target: Node, val: Val): void {
    this.partOfPattern = target;
    this.modify(target, false, () => val);
  }

  private update(n: Node): Val {
    let before: Val | null = null;
    const b = n.a!.kind === K.Ident && this.module.isUsual ? this.scope.find(n.a!.str) : null;
    if (b?.type.has(TK.Empty) === true) this.mustBeBorn(b!, n.pos, true);
    if (n === this.unused && this.keptInside(n.a!)?.isNaN === true) return this.recompute(n.a!, old => this.arithmetic(n.op === T.Inc ? B.Add : B.Sub, old(), this.value(this.number(1), n.pos), n.pos));
    const after = this.modify(n.a!, true, old => {
      if (n.a!.has(MAY_MISS) && old!.type.has(TK.Undef) && this.subtract(old!.type, this.ts.undef).isNumber() && this.p.guest === null) old = this.unlessMissing(old!, there => there, () => this.value(this.p.constant(this.ts.f64, NaN, ""), n.pos));
      if (((this.isUntyped && (this.isErased || !this.ts.nonNullish(old!.type).isNumber())) || (this.module.isUsual && this.p.guest === null && (old!.type.kind === TK.Str || old!.type.has(TK.Str)))) && !old!.type.isNumber() && !old!.type.isWord64() && !this.isBig(old!.type)) old = this.value(this.coerce(old!, this.ts.any), n.pos);
      if (this.isBigOrNot(old!.type)) old = this.value(this.coerce(old!, this.ts.any), n.pos);
      if (n === this.unused && n.a!.kind !== K.Ident && old!.type.kind === TK.Any && this.isUntyped && this.p.big === null) return (before = this.dynamic(n.op === T.Inc ? "oneMore" : "oneLess", [old!], n.pos));
      const isOpen = old!.type.kind === TK.Any && this.module.seesMore, isCounted = this.p.big === null && this.servesUsual, now = this.settle(isOpen ? this.dynamic(isCounted ? "toNumber" : "toNumeric", [old!], n.pos) : this.asBig(old!));
      before = now;
      if (isOpen && !isCounted) return this.dynamic("stepped", [now, this.value(this.boolean(n.op === T.Inc), n.pos)], n.pos);
      const one = now.type.isWord64() || this.isBig(now.type) ? this.bigLiteral(n, "1", now.type) : this.value(this.number(1), n.pos);
      return this.arithmetic(n.op === T.Inc ? B.Add : B.Sub, now, one, n.pos);
    }, false, true);
    return n.has(F.Prefix) ? after : before!;
  }

  private growing(n: Node): Binding | null {
    const b = n.kind === K.Ident ? this.scope.find(n.str) : null;
    return b?.grows === true ? b : null;
  }

  private grow(b: Binding, n: Node): Val {
    const right = n.b!, isSum = n.op === T.PlusEq && right.kind === K.Binary && right.op === T.Plus;
    const pieces = isSum ? this.addends(right, this.ts.str) : [n.op === T.PlusEq ? this.laxly(right, this.ts.str, Want.Borrow, Lack.Look) : this.expr(right, this.ts.str, Want.Borrow)];
    for (const p of pieces.map(each => this.summand(each))) this.callMethod(this.reference(b, n.pos), n.op === T.PlusEq ? "add" : "set", [p], n.pos);
    return this.nothing(n.pos);
  }

  /** What the place that is about to be assigned can do without */
  private room: Lack | null = null;
  private roomFor: Node | null = null;

  /** The next value that is assigned to `left` goes into such a place. */
  expects(left: Node, item: Type): void {
    this.room = this.module.isUsual && this.p.guest === null && !this.ts.nonNullish(item).isNumber() ? Lack.Anything : null;
    this.roomFor = left;
  }

  private roomIn(target: Val): Lack | null {
    const place = target.place;
    if (place === null || !this.module.isUsual || this.p.guest !== null) return null;
    if (target.binding !== null) return Lack.Anything;
    if (this.isTypedElement(place)) return place.type.kind === TK.Int ? Lack.Bits : place.type.isNumber() ? Lack.Number : null;
    const isDoubted = this.p.doubted.has(place.projs.at(-1)?.field?.name ?? "") && this.p.keyOfLapse(place) !== "";
    return !this.ts.nonNullish(place.type).isNumber() ? Lack.Anything : isDoubted ? Lack.Look : null;
  }

  protected abstract isCaptured(name: string): boolean;
  abstract bind(kind: BK, name: string, type: Type, decl: Node | null, v: Var | null): Binding;

  /** The target of which the old value is wanted even if it is `NaN` */
  private reckons: Node | null = null;

  private recompute(left: Node, compute: (old: () => Val, miss: Target) => Val): Val {
    this.reckons = left;
    return this.modify(left, true, old => this.orLacking(miss => compute(() => (old!.unseen === null ? this.settle(old!) : this.unlessAstray(old!, miss)), miss), this.ts.nonNullish(old!.binding!.type), left.pos));
  }

  /** A number that no other function sees */
  protected staysInside(name: string, type: Type | null): boolean {
    return this.module.isUsual && this.p.guest === null && !this.p.isLookedAt && !this.isErased && !this.isTaught && !this.fn.resumable && !this.isCaptured(name) && (type === null || this.ts.filter(type, m => m.kind !== TK.Undef).isNumber());
  }

  private keptInside(left: Node): Binding | null {
    const b = left.kind === K.Ident ? this.scope.find(left.str) : null;
    return b !== null && b.kind === BK.Var && b.decl?.kind === K.Decl && b.owner === this.fn && !b.isConst && !b.isSure && (b.unseen !== null || !b.type.has(TK.Undef)) && this.staysInside(b.name, b.type) ? b : null;
  }

  /** Null if it cannot hold what may come of `right` */
  private givenTo(left: Node, right: Node): Val | null {
    const b = this.keptInside(left);
    if (b === null) return null;
    const number = this.ts.nonNullish(b.type);
    if (this.mayBeNaN(right)) return b.isNaN || b.unseen === null ? this.orMissing(right, number) : null;
    if ((right.kind !== K.Index && right.kind !== K.Ident && !this.givesRead(right) && !this.mayGetNothing(right)) || !this.mayLack(right) || right.has(MAY_MISS | GOES_BEYOND)) return null;
    if (b.isNaN) return this.expr(right, number, Want.Auto);
    this.onlyCounted = right;
    return this.laxly(right, number, Want.Auto, Lack.Look);
  }

  private rightSide(n: Node, expected: Type | null): Val {
    const room = this.roomFor === n.a ? this.room : null, right = n.b!;
    const kept = n === this.unused && !(expected?.kind === TK.F64 && this.mayBeNaN(right)) ? this.givenTo(n.a!, right) : null;
    if (kept !== null) return kept;
    if (room === Lack.Look || (room === null && n.a!.kind === K.Dot && right.kind === K.Index && right.has(GOES_BEYOND))) return this.laxly(right, expected, Want.Auto, Lack.Look);
    if (room === null && n.a!.kind === K.Dot) this.forNaN = right;
    if (expected?.kind === TK.F64 && this.isAmongDoubles(B.Lt, n.pos, expected) && this.mayBeNaN(right)) return this.orNaN(right);
    if (room === null || (room !== Lack.Anything && n !== this.unused)) return this.expr(right, expected, Want.Auto);
    if (room !== Lack.Anything) return this.numeric(right, expected, room === Lack.Bits ? B.Or : B.Sub, null, this.isAmongDoubles(B.Lt, n.pos, this.ts.f64));
    this.stored = this.isErased ? null : right;
    const val = this.laxly(right, expected, Want.Auto);
    return right.kind === K.Index && right.has(MAY_MISS) && expected?.has(TK.Undef) === false ? this.lax(val, this.ts.undef) : val;
  }

  private makesNew(n: Node): boolean {
    if (n.kind === K.Object || !this.module.isUsual) return n.kind === K.Object;
    return n.kind === K.Array || ((n.kind === K.Cond || n.kind === K.Logical) && [n.kind === K.Cond ? n.c! : n.a!, n.b!].some(way => this.makesNew(way)));
  }

  /** What is kept in an `any` can be given anything. */
  private openLists(n: Node, expected: Type | null): void {
    if (expected?.kind !== TK.Any || !this.makesNew(n)) return;
    if (n.kind === K.Array) n.flags |= IS_OPEN;
    for (const part of n.kind === K.Array || n.kind === K.Object ? n.list.slice() : [n.kind === K.Cond ? n.c! : n.a!, n.b!]) if (part.kind !== K.Prop) this.openLists(part, expected);
  }

  private assignment(n: Node): Val {
    const left = n.a!, growing = this.growing(left);
    if (growing !== null) return this.grow(growing, n);
    const isPaired = n === this.unused && left.list.length === n.b!.list.length && left.list.every(e => e.kind < K.ArrayPat) && n.b!.list.every(e => e.kind !== K.Spread && e.kind !== K.Omitted);
    if (left.kind === K.ArrayPat && n.b!.kind === K.Array && (isPaired || !this.module.isUsual)) {
      if (left.list.length !== n.b!.list.length) this.fail("arity", "The two sides are not equally long", n.pos);
      const parts = n.b!.list.map((e, i) => {
        const list = left.list[i].kind === K.Index && this.module.isUsual && !this.isErased && this.lacksNumber(e) ? this.shapeOf(this.typeOfOwner(left.list[i].a!)) : null;
        const kept = list !== null && list.kind !== TK.Array && this.isTypedList(list) && this.itemIn(list)!.isNumber() ? this.numeric(e, null, this.itemIn(list)!.kind === TK.Int ? B.Or : B.Sub, null, true) : this.givenTo(left.list[i], e);
        const isLax = kept === null && this.module.isUsual && (e.kind === K.Ident || e.kind === K.Index || e.kind === K.NonNull) && !this.ts.nonNullish(this.typeOf(e)).isNumber();
        return kept === null ? this.seize(isLax ? this.laxly(e, null, Want.Own) : this.expr(e, null, Want.Own)) : this.settle(kept);
      });
      for (let i = 0; i < parts.length; i++) if (left.list[i].kind !== K.Omitted) this.assignTo(left.list[i], parts[i]);
      return this.nothing(n.pos);
    }
    if (left.kind === K.ArrayPat || left.kind === K.ObjectPat) {
      const isUsed = n !== this.unused, whole = isUsed ? this.settle(this.expr(n.b!, null, Want.Own)) : this.expr(n.b!, null, Want.Borrow);
      this.destructure(left, whole, (target, part) => this.assignTo(target, part), true);
      return isUsed ? whole : this.nothing(n.pos);
    }
    const tail = this.fn.isCtor && left.kind === K.Dot && left.a!.kind === K.This ? this.cls!.tail : null;
    if (tail !== null && tail.name === left.str) {
      const elem = tail.type.elem!;
      if (n !== this.cls!.tailSetter || this.scope.find(n.b!.a!.str) !== null) this.fail("class", "A Tail is set once, to fixed(parameter, value)", n.pos);
      if (!this.ts.isCopy(elem) || this.ts.holdsView(elem)) this.p.blame(elem);
      if (!this.ts.isCopy(elem) || this.ts.holdsView(elem)) this.fail("copy", "This would copy a " + elem.toString() + ", which has one owner", n.pos);
      const isStale = n.b!.list[1].a?.str === "$stale";
      const given = isStale ? this.expr(n.b!.list[1].list[0], elem, Want.Borrow) : this.expr(n.b!.list[1], elem, Want.Borrow);
      const fill = this.value(this.coerce(given, elem), n.pos);
      const isZero = given.type.kind === TK.Empty ? elem.isBoxed() : given.type.kind === TK.Int && given.type.lo === 0 && given.type.hi === 0 && elem.isNumber();
      const isZeroWord = n.b!.list[1].kind === K.BigInt && n.b!.list[1].str === "0" && elem.isWord64();
      const all = this.fieldOf(this.self(n.pos), tail, n.pos);
      this.cur.last().init = true;
      this.cls!.tailIsZero = (isZero || isZeroWord) && !isStale;
      if (!isZero && !isZeroWord) this.callLib("$fixedFill", [all, fill], n.pos);
      return this.nothing(n.pos);
    }
    if (n.op === T.Assign) return this.modify(left, false, (_, expected) => (this.openLists(n.b!, expected), left.kind === K.Ident ? this.orUnseen(n.b!, this.rightSide(n, expected), expected) : this.orUnseenPart(n.b!, this.orUnseen(n.b!, this.rightSide(n, expected), expected), expected, left.kind === K.Dot)), this.makesNew(n.b!));
    if (n.op < T.AndAndEq) {
      const op = arithmeticOf((n.op - T.PlusEq + T.Plus) as T);
      const cut = (old: Val): Val => {
        const miss = this.target();
        return this.orStandIn(this.arithmetic(op, old, this.numeric(n.b!, old.type, op, miss), n.pos), miss, true);
      };
      const b = n === this.unused && op <= B.Mod ? this.keptInside(left) : null;
      if (b !== null && b.type.has(TK.Int) && (b.unseen !== null || this.mayBeNaN(n.b!) || this.givesRead(n.b!) || this.mayGetNothing(n.b!) || this.typeAtSight(n.b!)?.kind === TK.F64 || (n.b!.kind !== K.Call && n.b!.kind !== K.Dot && this.mayLack(n.b!))) && (b.isNaN || b.unseen === null) && (this.isCalm(n.b!) || !sets(n.b!))) {
        if (this.isCalm(n.b!)) return this.recompute(left, (old, miss) => this.arithmetic(op, old(), this.numeric(n.b!, null, op, miss), n.pos));
        return this.recompute(left, (old, miss) => {
          const more = this.settle(this.numeric(n.b!, null, op, miss));
          return this.arithmetic(op, old(), more, n.pos);
        });
      }
      return this.modify(left, true, old =>
        this.roomFor === left && this.room === Lack.Bits && op <= B.Mod && n === this.unused ? cut(this.settle(old!)) : op === B.Add && old!.type === this.ts.str ? this.appended(this.settle(old!), n.b!) : this.arithmetic(op, this.settle(old!), op === B.Add && !this.ts.nonNullish(old!.type).isNumber() ? this.laxly(n.b!, old!.type, Want.Borrow, Lack.Look) : this.numeric(n.b!, old!.type, op, null, this.isAmongDoubles(op, n.pos, old!.type)), n.pos),
      );
    }
    const isReckoned = n === this.unused && this.keptInside(left)?.isNaN === true;
    if (isReckoned && n.op === T.NullishEq) return this.nothing(n.pos);
    if (isReckoned) this.reckons = left;
    const j = new Join();
    const assigned = this.modify(left, true, (old, expected) => {
      const keep = this.target();
      const change = this.target();
      const v = this.rvalue(old!);
      if (n.op === T.NullishEq) this.branchOnType(old!, this.ts.union2(this.ts.nul, this.ts.undef), change, keep);
      else if (n.op === T.OrOrEq) this.branchOnTruth(old!, keep, change);
      else this.branchOnTruth(old!, change, keep);
      const part = n.op === T.NullishEq ? this.ts.nonNullish(v.type) : n.op === T.OrOrEq ? this.truthyPart(v.type) : this.falsyPart(v.type);
      if (this.start(keep)) this.arm(j, this.value(this.convert(v, part, How.Proven, n.pos), n.pos));
      this.openLists(n.b!, expected);
      return this.start(change) ? this.expr(n.b!, expected, Want.Auto) : this.value(this.singleton(this.ts.never), n.pos);
    }, this.makesNew(n.b!));
    this.arm(j, assigned);
    return this.finish(j, null, Want.Borrow, n.pos);
  }
}
