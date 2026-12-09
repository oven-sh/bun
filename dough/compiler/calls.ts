"use dough";
import { isContentWith, isStandard } from "./standard.ts";
import { Stage, keyOf } from "./surmise.ts";
import { check } from "dough";
import { F, K, Node, T, isOfSymbol } from "./ast.ts";
import { isOnlyReturned } from "./dropped.ts";
import { How, Join, Restart, Target, Val, Want } from "./builder.ts";
import { Comparators, Term } from "./comparators.ts";
import { Exprs, Lack, roomFor, isIndex } from "./exprs.ts";
import { COUNT_AGAIN, IS_COUNTED_AGAIN, IS_FILLED } from "./fillings.ts";
import { B, BK, Binding, Clo, CloProto, Diag, Fn, FnState, Ins, Module, Op, Place, SK, Scope, Sym, Var, VK, isFixed, Signature } from "./ir.ts";
import { COUNT, IS_TOLD, IS_UNUSED, MAY_MISS, dropsNothing } from "./marks.ts";
import { Names } from "./names.ts";
import { IS_ASKED } from "./asking.ts";
import { INVOKES } from "./untyped.ts";
import { GIVES_NAN, GIVES_STRAY, GOES_ALONG, IS_LAST, IS_LESS, IS_MORE, IS_WEIGHED, LOOKS_INSIDE, MAY_STRAY, asksIfThere } from "./strays.ts";
import { isTried, usesThis, restores, restoresInVain } from "./plainer.ts";
import { countOf, named, partsOf } from "./sugar.ts";
import { fileAskedBy, isScript } from "./files.ts";
import { asksAbout } from "./untyped.ts";
import { Cpu, Failure, INTEGERS, Site, isRef, laneOf, mentions, passesThrough, parametersOf, AS_FUNCTION, IF_OPEN } from "./program.ts";
import { ClassInfo, Rep, SAFE, Slot, TK, Type, TypeEnv } from "./types.ts";
import { isAtomic } from "./verify.ts";

export const enum Mode {
  Value,
  Omitted,
  Clo,
  Static,
}

export class ParamSpec {
  proto: CloProto | null = null;
  isLeftOut = false;
  isRemote = false;
  isClaimed = false;
  isSure = false;
  isNaN = false;
  constructor(
    readonly mode: Mode,
    readonly type: Type,
    readonly own: boolean,
  ) {}
}

/** What tells one instance of a function from another. */
function isGeneric(type: Node | null): boolean {
  return type !== null && type.kind === K.TFunc && type.targs.length > 0;
}

export class Spec {
  isVague = false;
  thisType: Type | null = null;
  thisOwn = false;
  readonly params: ParamSpec[] = [];
  /** Parameters that the caller passes and the function does not declare. */
  readonly extra: Type[] = [];
  proto: CloProto | null = null;
  /** The class of the cell, for a closure that lives in the heap. */
  cell: ClassInfo | null = null;
  result: Type | null = null;
  passesAs: Type | null = null;
  mayLapse = false;
  isLooked = false;
  isTested = false;
  isLiedTo = false;
  /** It gets what has no type for a parameter that has one. */
  isOpen = false;
  isReckoned = false;
  isSpare = false;
  /** `arguments.length`, if it asks */
  count: int = -1;
  /** It passes its arguments on to the function, which takes them in another way. */
  adapts: Type | null = null;
  /** It finds out first whether they are what the function says. */
  sorts = false;
  /** Nothing has been seen to call it. */
  isIdle = false;
  /** See `Guesses.notLent`. */
  readonly lent: string[] = [];
  /** It gets a secret that it has not asked for. */
  hides = false;
  constructor(
    readonly decl: Node,
    readonly module: Module,
    readonly env: TypeEnv,
    readonly cls: ClassInfo | null,
    readonly name: string,
  ) {}
}

const WITH_THIS = "forEach map filter some every find findIndex findLast findLastIndex flatMap".split(" ");

/** They take the nearest position for any number. */
/** Who wants the items of what may have none */
export const enum Asker {
  Library,
  Loop,
  Spread,
  /** It can do without. */
  Maker,
}

const BY_ATOM = new Map<string, string>(
  "get read,bySymbol read,methodByName method,methodBySymbol method,set write,setSymbol write,define defineAt,defineSymbol defineAt,defineAccessorSymbol defineAccessorAt,has hasAt,hasSymbol hasAt,hasOwn hasOwnAt,own ownAt".split(",").map(each => ["$" + each.split(" ")[0], "$" + each.split(" ")[1]]),
);
const CHANGING = "copyWithin fill pop push reverse shift sort splice unshift".split(" ");
const LENIENT = ["then", "catch", "finally", "parse", "stringify", "try", "addEventListener", "removeEventListener"];
const OF_LANGUAGE = "Array String Number Math Object Map Set WeakMap WeakSet JSON Promise RegExp Symbol parseInt parseFloat isNaN isFinite encodeURI encodeURIComponent decodeURI decodeURIComponent".split(" ");

function ownName(name: string): string {
  return name.slice(name.lastIndexOf(".") + 1).split("$")[0];
}

function ownerName(name: string): string {
  return name.split(".")[0].split("<")[0].split("$")[0];
}

/** What JavaScript says if it gets no function. Empty if that is not known. */
function complaintAbout(name: string, isTyped: boolean): string {
  const own = ownName(name), owner = isTyped ? "TypedArray" : ownerName(name), isList = isTyped || owner === "Array";
  if (own === "setTimeout" || own === "setInterval" || own === "setImmediate") return own + " expects a function";
  if (own === "groupBy") return owner + ".groupBy requires that the second argument must be a function";
  if (owner === "Promise" && own === "constructor") return "Promise constructor takes a function argument";
  if (isList && own === "from") return owner + ".from requires that the second argument, when provided, be a function";
  if (isList && (own === "sort" || own === "toSorted")) return owner + ".prototype." + own + " requires the comparator argument to be a function or undefined";
  if (owner === "Generator") return own === "forEach" || own === "reduce" ? "" : "Iterator.prototype." + own + " callback must be a function.";
  return isList || ((owner === "Map" || owner === "Set") && own === "forEach") ? owner + ".prototype." + own + " callback must be a function" : "";
}

/** By the look of what it returns */
function givesNumber(f: Node | null): boolean {
  const isNumber = (e: Node): boolean => {
    if (e.kind === K.Cond) return isNumber(e.b!) && isNumber(e.c!);
    if (e.kind === K.Logical) return isNumber(e.a!) && isNumber(e.b!);
    if (e.kind === K.Unary) return e.op === T.Minus || e.op === T.Plus;
    return e.kind === K.Num || (e.kind === K.Binary && (e.op === T.Minus || e.op === T.Star || e.op === T.Slash)) || (e.kind === K.Call && e.a!.str === "localeCompare");
  };
  const returns = (s: Node | null): boolean => s === null || s.kind === K.Func || (s.kind === K.Return ? s.a !== null && isNumber(s.a) : [s.a, s.b, s.c, s.d, ...s.list].every(returns));
  return f !== null && f.a !== null && !f.has(F.Async | F.Star) && (f.has(F.ExprBody) ? isNumber(f.a) : f.a.list.at(-1)?.kind === K.Return && returns(f.a));
}

const BY_PATTERN = ["match", "matchAll", "replace", "replaceAll", "search", "split", "startsWith", "endsWith", "includes"];
const WAYS = new Map<string, string>([["keys", "$lastingKeys"], ["values", "$lastingValues"], ["entries", "$lastingEntries"], ["@@iterator", "$lastingItems"]]);
const CUT = "slice substring substr at charAt indexOf lastIndexOf includes startsWith endsWith fill splice toSpliced copyWithin subarray padStart padEnd repeat with asIntN asUintN toFixed toPrecision toExponential toString charCodeAt codePointAt $madeTimes $unitOrNaN $unitOrZero $unitOrLess $unitOrMore".split(" ");

function methodIn(name: string): string {
  return name.slice(Math.max(name.lastIndexOf("."), name.lastIndexOf(" ")) + 1);
}

function cuts(name: string): boolean {
  const method = name.slice(name.lastIndexOf(".") + 1);
  return CUT.includes(method) || CUT.includes(method.slice(method.lastIndexOf("$") + 1)) || CUT.includes(method.split("$")[0]);
}

/** They take `undefined` for its name. */
const SPELL = "String.includes String.indexOf String.lastIndexOf String.startsWith String.endsWith parseInt parseFloat".split(" ");
/** They make numbers and text of what they get. */
const CONVERT = "Math String String$more String$regexp String$locale RegExp Symbol btoa Number Number$more Date parseInt parseFloat isNaN isFinite encodeURI encodeURIComponent decodeURI decodeURIComponent Error TypeError RangeError SyntaxError JSON URLSearchParams".split(" ");
function converts(name: string): boolean {
  return CONVERT.includes(name.split(".")[0]) || name.endsWith(".join");
}

const HAND_ON = ["setTimeout.setTimeout", "setInterval.setInterval", "setImmediate.setImmediate", "Promise.resolve", "Array.of", "Array.reduce", "Array.reduceRight"];
const GIVE_BACK = ["copyWithin", "fill", "reverse", "sort"];
const REFUSE = ["values", "entries", "assign", "keys", "getOwnPropertyNames", "hasOwn"];
const SPELL_OUT = ["JSON$parse.static parse$1", "JSON$parse.static parse", "URL.new"];
const KEEP = "set add unshift splice toSpliced fill with".split(" ");
/** They take it as it is. */
const LOOK = "includes indexOf lastIndexOf test exec isArray isNaN isInteger isFinite isSafeInteger stringify is".split(" ");

/** What a `Buffer` does in another way than a `Uint8Array` */
const OF_BUFFERS = "slice toString indexOf lastIndexOf includes fill map filter".split(" ");
const COPYING = ["slice", "filter", "toSorted", "toReversed"];
const OPENING = "getPrototypeOf setPrototypeOf freeze seal preventExtensions defineProperty defineProperties".split(" ");
const REFLECTING = "getPrototypeOf setPrototypeOf create seal preventExtensions defineProperty defineProperties".split(" ");
const LISTING = "getOwnPropertyNames getOwnPropertyDescriptor getOwnPropertyDescriptors".split(" ");
const SEEKING = "includes indexOf lastIndexOf has get delete".split(" ");
const CALLING = "every filter find findIndex findLast findLastIndex flatMap forEach map some reduce reduceRight".split(" ");

export class Arg {
  spreads: boolean;
  constructor(
    readonly node: Node | null,
    public val: Val | null,
  ) {
    this.spreads = node?.kind === K.Spread;
  }

  having(val: Val): Arg {
    const made = new Arg(null, val);
    made.spreads = this.spreads;
    return made;
  }
}

/** The parameters, -1 for `this`, of which it returns a copy that TypeScript takes to be of their class */
function copies(f: Node): int[] {
  const last = f.a?.kind === K.Block ? f.a!.list.at(-1) : f.a, all: int[] = [];
  let made = last?.kind === K.Return ? last!.a : last;
  if (made?.kind === K.Ident && last !== f.a) made = f.a!.list.flatMap(s => (s.kind === K.Var ? s.list.slice() : [])).find(d => d.a!.str === made!.str)?.b ?? null;
  while (made?.kind === K.As) made = made!.a;
  for (const part of made?.kind === K.Object ? made!.list.filter(each => each.kind === K.Spread) : []) {
    if (part.a!.kind === K.This) all.push(-1);
    else all.push(...parametersOf(f).flatMap((p, i) => (part.a!.kind === K.Ident && p.a!.str === part.a!.str && f.targs.some(t => isRef(p.c, t.str)) ? [i] : [])));
  }
  return all;
}

export class Callee {
  /** The function of JavaScript that has this signature. */
  target: Val | null = null;
  newTarget: Val | null = null;
  self: Val | null = null;
  /** What `clo` is called on */
  receiver: Val | null = null;
  clo: Clo | null = null;
  ctx: Type | null = null;
  slot: Slot | null = null;
  /** Only to see what it returns. */
  isTrial = false;
  /** The object that a constructor fills in is made once the arguments are known. */
  makes: ClassInfo | null = null;
  constructor(
    readonly decl: Node,
    readonly module: Module,
    readonly cls: ClassInfo | null,
    readonly env: TypeEnv,
    readonly name: string,
  ) {}
}

export class Inference {
  readonly found = new Map<string, Type>();
  readonly hints = new Map<string, Type>();
  readonly fixed = new Set<string>();
  /** The hint says what comes of awaiting it. */
  readonly awaited = new Set<string>();
  /** Of the call */
  pos: i32 = 0;
  constructor(
    readonly tparams: Gc<Node[]>,
    readonly module: Module,
    readonly parent: TypeEnv,
  ) {}

  param(name: string): Node | null {
    return this.tparams.find(p => p.str === name) ?? null;
  }

  /** Whether `n` mentions a type parameter that is still unknown. */
  isOpen(n: Node | null, hinted: boolean): boolean {
    if (n === null) return false;
    if (n.kind === K.TRef && this.param(n.str) !== null && !this.found.has(n.str) && !(hinted && this.hints.has(n.str))) return true;
    if (this.isOpen(n.a, hinted) || this.isOpen(n.b, hinted) || this.isOpen(n.c, hinted)) return true;
    return n.list.some(m => this.isOpen(m, hinted)) || n.targs.some(m => this.isOpen(m, hinted));
  }

  env(): TypeEnv {
    if (this.tparams.length === 0) return this.parent;
    const env = new TypeEnv(this.parent);
    for (const p of this.tparams) {
      const t = this.found.get(p.str) ?? this.hints.get(p.str);
      if (t !== undefined) env.names.set(p.str, t);
    }
    return env;
  }
}

export class Shared {
  comparators: Comparators | null = null;
  names = new Names();
  protos = new Map<Sym, CloProto>();
  methods = new Map<string, CloProto>();
  withThis = new Map<Node, boolean>();
  thunks = new Map<string, ClassInfo>();
  /** What functions have been found to return when they were first made values */
  readonly results = new Map<string, Type>();
  /** In a call that traps if it does not fit */
  tentative = 0;
  readonly globalNames = new Scope(null);
  /** The variables and parameters that hold their function in the heap, so that it has one identity. */
  heapClosures = new Set<Node>();
  /** Those of them that are needed before the place where they are declared */
  raised = new Set<Node>();
  endless = new Set<Node>();
  /** They have an instance. */
  begun = new Set<Node>();
  inits = new Map<Type, Fn>();
  statics = new Map<Node, Var>();
  nextProto: i32 = 0;
  /** Functions that call a method of anything */
  invokers = new Map<string, Node>();
  /** Where those are that the modules of Node share */
  homeOfInvokers: Module | null = null;
  asked = new Map<Node, boolean>();
}

const BY_KEY = ["get", "has", "set", "add"];

export function cutOf(n: Node): string {
  const isCut = n.kind === K.Call && n.a!.kind === K.Dot && !n.has(F.Optional) && !n.a!.has(F.Optional) && ["slice", "substring", "trim"].includes(n.a!.str);
  return isCut ? n.a!.str : "";
}

/** As if it had been left out */
function takesUndefined(p: Node): boolean {
  return (p.b !== null || p.has(F.Optional)) && !isRef(p.c, "Definite");
}

export abstract class Calls extends Exprs {
  callPos: i32 = 0;

  abstract shared(): Shared;

  isTentative(): boolean {
    return this.shared().tentative > 0;
  }
  abstract instance(spec: Spec): Fn;
  abstract lowerNow(fn: Fn): void;
  abstract initFields(c: ClassInfo, self: Var): void;
  abstract callForeign(c: Callee, args: Arg[], at: Site, pos: i32): Val;
  abstract callAny(f: Val, self: Val, args: Arg[], pos: i32): Val;
  abstract foreignMethod(self: Val, name: string, args: Arg[], targs: Node[], expected: Type | null, pos: i32): Val | null;
  abstract foreignNew(target: Val, n: Node, expected: Type | null): Val | null;
  abstract foreignSuper(n: Node, expected: Type | null): Val;
  abstract atBorder(s: Sym, n: Node): Val | null;
  abstract aboutTypes(name: string, n: Node): Val | null;
  abstract shown(val: Val, to: Callee): Val;
  abstract withHoles(n: Node, type: Type | null): Val;
  abstract callLoosely(f: Val, args: Arg[], pos: i32, self: Val | null): Val;
  abstract methodOfAny(self: Val, name: string, args: Arg[]): Val;
  abstract mappedFor(expected: Type | null, self: Val, name: string, args: Arg[]): Val | null;
  abstract methodByClass(self: Val, name: string, args: Arg[], targs: Node[], expected: Type | null): Val;

  // ── closures ──

  closure(n: Node, expected: Type | null): Val {
    const proto = new CloProto(this.shared().nextProto++, n, this.module, this.site.env, this.scope);
    proto.thisClass = this.lexical;
    proto.creator = this.fn;
    proto.born = this.fn.attempts;
    for (const [key, narrow] of this.env.map) if (narrow.token < 0) proto.narrowed.set(key, narrow.type);
    return this.cloVal(new Clo(proto), expected, n.pos);
  }

  private cloVal(clo: Clo, expected: Type | null, pos: i32): Val {
    const val = new Val(this.ts.undef, pos);
    val.ctx = expected === null ? null : expected.member(TK.Fn);
    val.type = val.ctx ?? this.staticFunction();
    val.clo = clo;
    return val;
  }

  staticFunction(): Type {
    return this.p.staticType(this.p.lib("Function"));
  }

  functionValue(s: Sym, expected: Type | null, pos: i32): Val {
    let proto = this.shared().protos.get(s);
    if (proto === undefined) {
      proto = new CloProto(this.shared().nextProto++, s.node, s.module, this.p.root, this.shared().globalNames);
      this.shared().protos.set(s, proto);
    }
    return this.cloVal(new Clo(proto), expected, pos);
  }

  methodValue(owner: ClassInfo, decl: Node, expected: Type | null, pos: i32): Val {
    const key = this.p.idOf(decl) + ":" + owner.type!.id;
    let proto = this.shared().methods.get(key);
    if (proto === undefined) {
      proto = new CloProto(this.shared().nextProto++, decl, owner.module!, owner.env, this.shared().globalNames);
      proto.thisClass = owner;
      this.shared().methods.set(key, proto);
    }
    return this.cloVal(new Clo(proto), expected, pos);
  }

  usesThis(decl: Node): boolean {
    return usesThis(decl);
  }

  /** Its `this` is what it is called on. */
  takesReceiver(proto: CloProto): boolean {
    if (!proto.module.isOrdinary || proto.node.has(F.Arrow)) return false;
    const known = this.shared().withThis;
    if (!known.has(proto.node)) known.set(proto.node, this.usesThis(proto.node));
    return known.get(proto.node)!;
  }

  private typeOfThis(proto: CloProto): Type {
    const declared = proto.node.list.find(p => p.a!.kind === K.This)?.c ?? null, isMethod = proto.thisClass?.decl?.list.some(m => m.b === proto.node && m.has(F.Method)) === true;
    return declared !== null ? this.p.resolve(declared, new Site(proto.module, proto.env, proto.thisClass)) : isMethod ? proto.thisClass!.type! : this.ts.any;
  }

  /** What the call of the function value has been made on */
  received(proto: CloProto, pos: i32): Val {
    const told = this.typeOfThis(proto);
    return this.callLib(this.p.guest === null || !told.mayNeedFace() ? "$receiver" : this.p.guest!.border.receiver(told, this.module, pos), [], pos);
  }

  private passReceiver(self: Val, pos: i32): Val {
    if (self.type.kind === TK.Union && self.type.mayNeedFace()) return this.perMember(self, Want.Borrow, m => this.passReceiver(m, pos));
    if (self.type.mayNeedFace()) return this.callLib(this.p.guest!.border.holder("$pass", self.type, this.module, pos), [self], pos);
    return this.callLib("$passing", [this.value(this.coerce(self, this.ts.any), pos)], pos);
  }

  receiverFor(proto: CloProto, val: Val): Val {
    if (val.type.kind !== TK.Any) return val;
    const told = this.typeOfThis(proto);
    if (!this.overlaps(val.type, told)) this.p.bear(val.type, told);
    return told.kind === TK.Any ? val : this.value(this.coerceHow(val, this.ts.union2(told, this.ts.undef), How.Cast), val.pos);
  }

  private slotFor(proto: CloProto, origin: Binding): i32 {
    const known = proto.origins.indexOf(origin);
    if (known >= 0) return known;
    let kind = origin.kind;
    let type = origin.v!.type;
    if (kind === BK.Var && (origin.shared || !this.ts.isCopy(type))) {
      kind = BK.Indirect;
      type = this.ts.ref(type);
    } else if (kind === BK.Var && (!origin.assigned || this.isSettled(proto, origin))) {
      type = proto.narrowed.get(origin.key) ?? type;
    }
    proto.origins.push(origin);
    proto.slotKinds.push(kind);
    proto.slotTypes.push(type);
    return proto.origins.length - 1;
  }

  private isSettled(proto: CloProto, origin: Binding): boolean {
    return this.shared().names.of(proto.node).settled.has(origin.name) && proto.scope.find(origin.name) === origin;
  }

  /** Finds the variables that the closure needs. */
  bindClosure(clo: Clo): void {
    if (clo.bound) return;
    clo.bound = true;
    const proto = clo.proto;
    if (!proto.computed) {
      proto.computed = true;
      try {
        this.capture(proto, proto, []);
      } catch (e) {
        clo.bound = proto.computed = false;
        throw e;
      }
    }
    for (const o of proto.origins) clo.slots.push(o);
  }

  raise(b: Binding): void {
    if (b.decl?.kind !== K.FuncDecl || !b.owner!.module.isUsual || this.p.guest !== null || this.shared().raised.has(b.decl!)) return;
    this.shared().raised.add(b.decl!);
    throw new Restart(b.owner!);
  }

  private capture(into: CloProto, of: CloProto, seen: CloProto[]): void {
    seen.push(of);
    for (const name of this.shared().names.of(of.node).used) {
      const b = of.scope.find(name);
      if (b === null) continue;
      if (b.kind === BK.Pending && this.p.leftOut.has(name)) this.fail("unsupported", this.p.leftOut.get(name)!, of.node.pos);
      if (b.kind === BK.Pending) this.raise(b);
      for (const each of b.kind === BK.Pending ? this.shared().names.of(of.node).used.slice() : []) if (of.scope.find(each)?.kind === BK.Pending) this.p.hints?.noteEarly(of.module, of.node, each);
      if (b.kind === BK.Pending) this.fail("tdz", "This function runs before '" + name + "' has a value", of.node.pos);
      const inner = b.clo;
      if (b.kind !== BK.Clo) {
        if (!isFixed(b)) this.slotFor(into, b);
      } else if (inner!.bound && inner!.proto !== into) {
        for (const s of inner!.slots) this.slotFor(into, s);
      } else if (!seen.includes(inner!.proto)) {
        this.capture(into, inner!.proto, seen);
      }
    }
  }

  slotOperand(b: Binding, kind: BK, type: Type, pos: i32): Var {
    if (b.kind === BK.Indirect || kind !== BK.Indirect) return this.convert(b.v!, type, How.Proven, pos);
    const ins = this.emitTo(Op.Addr, type, pos);
    ins.place = this.placeOf(b);
    ins.dst!.isAddress = true;
    return ins.dst!;
  }

  /** There is no parameter for what has just one value. */
  private pushSlots(clo: Clo, into: Var[], pos: i32, isForFields: boolean = false): void {
    this.bindClosure(clo);
    const { slotKinds, slotTypes } = clo.proto;
    for (let i = 0; i < clo.slots.length; i++) if (isForFields || !slotTypes[i].isUnit()) into.push(isForFields && clo.proto.inCell.includes(i) ? clo.slots[i].v! : this.slotOperand(clo.slots[i], slotKinds[i], slotTypes[i], pos));
  }

  /** A function of the library that has no type but that of each call */
  private fitsItsCalls(proto: CloProto): boolean {
    return this.p.isUntyped && proto.module.isLib && proto.creator === null && proto.thisClass === null && (proto.node.targs.length > 0 || parametersOf(proto.node).some(p => p.c === null && p.b === null));
  }

  /** `isOpen`: nobody counts the arguments. */
  signatureOf(val: Val, isOpen: boolean = false): Type {
    const proto = val.clo!.proto;
    const around = new Site(proto.module, proto.env, proto.thisClass), at = proto.node.targs.length > 0 && this.servesUsual ? new Site(proto.module, this.p.bounds(proto.node, around), proto.thisClass) : around;
    if (this.fitsItsCalls(proto)) {
      const all = parametersOf(proto.node);
      return this.ts.fn(all.map(p => (p.has(F.Rest) ? this.ts.borrowed(this.ts.array(this.ts.any)) : this.ts.any)), all.map(p => false), 0, this.ts.any, all.some(p => p.has(F.Rest)));
    }
    if (proto.node.b !== null) return this.p.signature(proto.node, proto.node.b, at, isOpen);
    const t = this.p.signature(proto.node, null, at, isOpen);
    const result = this.shared().results.get(proto.id + ":" + t.id) ?? this.loosenedResult(this.resultOf(val.clo!, t.params, t.hasRest), proto);
    if (this.p.isMixed && proto.creator === null) this.shared().results.set(proto.id + ":" + t.id, result);
    const isApart = this.p.isMixed && proto.module.isUsual && (result.kind === TK.Never || (result.kind === TK.Undef && this.ts.guesses!.keepsResults));
    const made = this.ts.fn(t.params, t.own, t.required, isApart ? this.ts.any : result, t.hasRest);
    return !proto.module.isUsual || t.hasRest || t.params.length !== proto.node.list.length ? made : this.p.passing.alike(t, made, proto.node.list.map(p => keyOf(proto.module.path, p.pos, 2)));
  }

  /** Another function may take its place, and return other integers. */
  private loosenedResult(result: Type, proto: CloProto): Type {
    const number = result.member(TK.Int);
    if (number === null || number.enm !== null || !proto.module.isUsual || this.p.guest !== null) return result;
    return this.ts.union2(this.ts.filter(result, m => m !== number), this.p.loosened(number, proto.module, proto.node.pos, -8));
  }

  private specOfClosure(clo: Clo, ctx: Type): Spec {
    const proto = clo.proto;
    const name = proto.node.str !== "" ? proto.node.str : "arrow in " + (proto.creator?.name.replace("arrow in ", "").split("<")[0] ?? proto.module.path.slice(proto.module.path.lastIndexOf("/") + 1));
    const spec = new Spec(proto.node, proto.module, proto.env, proto.thisClass, name);
    spec.proto = proto;
    spec.passesAs = ctx;
    const params = parametersOf(proto.node);
    if (params.length < (this.p.passing.fewest.get(ctx) ?? ctx.params.length) && !params.some(p => p.has(F.Rest))) this.p.passing.fewest.set(ctx, params.length);
    if ((this.module.seesMore || this.module.origin?.isUsual === true) && (ctx.hasRest || proto.node.targs.length > 0 || params.some(p => p.has(F.Rest)) || (ctx.ret!.kind === TK.Any && this.fitsItsCalls(proto)))) return (spec.adapts = ctx), spec;
    this.mustBePlain(proto.node, proto.module);
    for (let i = 0; i < Math.max(params.length, ctx.params.length); i++) {
      if (i >= params.length) spec.extra.push(ctx.params[i]);
      else if (i >= ctx.params.length) spec.params.push(new ParamSpec(Mode.Omitted, this.ts.undef, false));
      else spec.params.push(new ParamSpec(Mode.Value, ctx.params[i], ctx.own[i] && !this.ts.isCopy(ctx.params[i])));
      if (i < params.length) spec.params[i].isRemote = spec.params[i].isLeftOut = this.p.passing.leftOut.has(ctx.id + ":" + i);
      if (i >= params.length || params[i].has(MAY_STRAY | F.Optional) || params[i].b !== null) this.p.passing.spare(ctx, i);
    }
    return spec;
  }

  protected isToBeSorted(f: Node, p: Node | undefined, given: Type | undefined): boolean {
    if (given?.kind !== TK.Any || p?.c == null || isRef(p!.c, "any") || isRef(p!.c, "unknown")) return false;
    return p!.a!.kind !== K.Ident || (countOf(p!.a!.str, f) > 1 && !this.shared().names.of(f).anyAssigned.has(p!.a!.str));
  }

  /** To be called through an address. */
  private mustBePlain(decl: Node, m: Module): void {
    if (decl.has(F.Declare)) this.p.fail("trusted", "This is not a function that can be passed on", m, decl.pos);
    if (decl.list.some(p => p.has(F.Rest))) this.p.fail("unsupported", "A function with a rest parameter can only be called by its name", m, decl.pos);
  }

  /** What the closure returns when it is called with values of these types. */
  resultOf(clo: Clo, params: Type[], hasRest: boolean = false): Type {
    const callee = this.calleeOf(clo, null);
    callee.isTrial = true;
    const args = params.map(t => new Arg(null, this.value(this.temp(t), 0))), blocks = this.fn.blocks.length;
    if (hasRest) args[args.length - 1].spreads = true;
    const before = this.cur.ins.length;
    const cleanups = this.scope.cleanups.length;
    const dead = this.dead;
    const cur = this.cur;
    this.dead &&= !this.module.isUsual;
    const type = this.invoke(callee, args, [], null, clo.proto.node.pos).type;
    this.cur = cur;
    this.dead = dead;
    cur.ins.length = before;
    if (this.module.seesMore) this.fn.blocks.length = blocks;
    this.scope.cleanups.length = cleanups;
    return type;
  }

  private takesMore(clo: Clo, type: Type): boolean {
    const params = parametersOf(clo.proto.node);
    return params.length > type.params.length || params.some(p => p.has(F.Rest)) || this.shared().names.of(clo.proto.node).used.includes(COUNT);
  }

  /** Puts the closure in the heap. */
  closureValue(val: Val, to: Type | null): Var {
    const clo = val.clo!;
    const named = val.binding;
    if (named !== null && clo.proto.creator !== null) {
      this.shared().heapClosures.add(named.decl!);
      throw new Restart(clo.proto.creator);
    }
    if (this.p.mixesOpen && to?.kind === TK.Any && clo.proto.module.isUsual && this.p.isParticular(val.ctx ?? this.signatureOf(val)) && this.isPutOff(this.p.doubts(clo.proto.module, clo.proto.node, AS_FUNCTION), val.pos)) return this.temp(this.signatureOf(val));
    const found = (to === null ? null : to.member(TK.Fn)) ?? (this.p.isDoubtedAt(clo.proto.module, clo.proto.node, AS_FUNCTION) ? null : val.ctx) ?? this.signatureOf(val, to?.kind === TK.Any && clo.proto.module.isUsual && this.p.guest === null);
    const isApart = (to === null ? this.module.seesMore && (this.module.isLib || clo.proto.module.isLib) : to.kind === TK.Any) && found.ret!.kind === TK.Undef && this.p.isUntyped && !this.p.isMixed && this.p.guest === null;
    const type = isApart ? this.ts.fn(found.params.slice(), found.own.slice(), found.required, this.ts.any, found.hasRest) : found, place = keyOf(clo.proto.module.path, clo.proto.node.pos, 0);
    const own = this.p.isMixed && clo.proto.module.isUsual && this.takesMore(clo, type) && !type.hasRest ? this.signatureOf(val) : clo.proto.creator === null && (this.ts.guesses?.keepsStandIns === true || this.ts.guesses?.versatile.has(place) === true) && clo.proto.module.isOrdinary ? this.signatureOf(val) : type;
    if (own !== type) return this.convert(this.closureValue(this.cloVal(clo, own, val.pos), own), type, How.Implicit, val.pos);
    if (this.p.guest === null && clo.proto.module.isUsual && !clo.proto.node.has(F.Arrow) && this.shared().names.of(clo.proto.node).used.includes(COUNT)) this.p.fail(this.p.isMixed ? "erased" : "unsupported", "'arguments' is not supported", clo.proto.module, clo.proto.node.pos);
    if (this.p.mixesOpen && clo.proto.module.isUsual && !clo.proto.module.isLoose && this.p.isParticular(type)) this.p.passing.particular.push([type, clo.proto.module, clo.proto.node]);
    if (this.takesReceiver(clo.proto)) this.p.tell(type);
    this.bindClosure(clo);
    const key = clo.proto.id + ":" + type.id;
    let cell = this.shared().thunks.get(key);
    if (cell === undefined) {
      for (let i = 0; i < clo.slots.length; i++) this.mustLast(clo.proto, i, val.pos);
      cell = this.p.newClass("closure" + clo.proto.id);
      cell.isClosure = true;
      if (!clo.proto.module.isLib) this.p.closures.set(cell, clo.proto.node), this.p.homesOfClosures.set(cell, clo.proto.module);
      this.p.makers.set(cell, clo.proto);
      const takesMore = this.takesMore(clo, type);
      if (!type.hasRest && (!clo.proto.module.isLib || clo.proto.creator === null) && parametersOf(clo.proto.node).slice(0, type.params.length).some(p => p.has(F.Rest))) this.p.counted.add(type);
      if (takesMore && !type.hasRest && (!clo.proto.module.isLib || clo.proto.creator === null)) this.p.cut.add(type), this.p.cutting.set(cell, null);
      else if (takesMore && !type.hasRest) this.p.cutting.set(cell, this.site.env.get("From") ?? this.site.env.get("F") ?? type);
      if (this.passesOn() && this.site.env.get("From") !== type) this.p.standIns.add(cell);
      else if (this.p.usual !== null && (this.passesOn() || (this.module.isLib && this.fn.name.startsWith("$boundTo")))) cell.boundTo = this.site.env.get("First")?.cls?.fields.length ?? 0;
      cell.fnType = type;
      cell.resolved = true;
      this.p.typeFor(cell, TK.Class);
      for (let i = 0; i < clo.slots.length; i++) this.p.addField(cell, clo.slots[i].name, clo.proto.inCell.includes(i) ? clo.slots[i].type : clo.proto.slotTypes[i]).readonly = !clo.proto.inCell.includes(i);
      this.shared().thunks.set(key, cell);
      const first = this.shared().thunks.get(String(clo.proto.id)) ?? cell;
      this.shared().thunks.set(String(clo.proto.id), first);
      if (clo.proto.creator === null && clo.proto.module.isOrdinary && !this.ts.sameShape(first.fnType!, type)) this.p.adapted.add(type).add(first.fnType!);
      if (clo.proto.creator === null && clo.proto.module.isOrdinary && this.p.isMixed && first !== cell && !this.ts.guesses!.versatile.has(place)) this.ts.guesses!.versatile.add(place), (this.ts.guesses!.hasNewBearers = true);
      const spec = this.specOfClosure(clo, type), f = clo.proto.node;
      spec.sorts = spec.adapts === null && clo.proto.module.isUsual && clo.proto.module.isOrdinary && this.p.guest === null && !this.p.isUntyped && (!f.has(F.Async | F.Star) || type.ret!.kind === TK.Any) && parametersOf(f).some((p, i) => this.isToBeSorted(f, p, type.params.at(i)));
      if (spec.sorts) (spec.adapts = type), (spec.params.length = spec.extra.length = 0);
      spec.cell = cell;
      spec.result = type.ret;
      const asleep = keyOf(clo.proto.module.path, clo.proto.node.pos, -12);
      spec.isIdle = clo.proto.node.targs.length > 0 && clo.proto.module.direct.size > 0 && spec.adapts !== null && !this.ts.guesses!.literal.has(asleep);
      cell.code = this.instance(spec);
      if (spec.isIdle) this.p.idle.set(cell.code, asleep);
      this.lowerNow(cell.code);
    }
    if (clo.proto.creator === null) {
      this.instantiate(cell);
      const c = this.p.constant(type, 0, "");
      c.cell = cell;
      return c;
    }
    const slots: Var[] = [];
    this.pushSlots(clo, slots, val.pos, true);
    const made = this.allocate(cell, null, val.pos);
    for (let i = 0; i < slots.length; i++) this.store(this.fieldPlace(new Place(made, true, [], made.type), cell.fields[i]), slots[i], true, val.pos);
    return this.conv(made, type, false, val.pos);
  }

  private mustLast(proto: CloProto, i: int, pos: i32): void {
    const origin = proto.origins[i];
    if (origin.kind === BK.Boxed) return;
    const isScalar = origin.type.isNumber() || origin.type === this.ts.bool;
    if (origin.kind === BK.Var && origin.owner === this.fn && isScalar && origin.v!.type === origin.type && origin.unseen === null && proto.module.isUsual && this.p.guest === null && this.shared().names.of(proto.node).alone.has(origin.name)) return void proto.inCell.push(i);
    if (this.ts.holdsView(origin.type) || (origin.kind === BK.Indirect && origin.decl === null)) {
      const movable = origin.decl !== null && origin.fromPlace && !origin.owner!.learned.moved.has(origin.decl);
      if (movable) this.restart(origin, origin.owner!.learned.moved);
      this.p.blame(origin.type);
      return this.failLater("view-escapes", "This function can outlive '" + origin.name + "', which is only a view", pos);
    }
    if (origin.assigned || origin.isSnapshot || proto.slotKinds[i] === BK.Indirect) this.restart(origin, origin.owner!.learned.boxed);
  }

  // ── inference ──

  protected isOdd = false;

  private note(inf: Inference, p: Node, given: Type, hinting: boolean): void {
    const t = given.room > 0 ? this.ts.borrowed(given) : this.isClassName(given) ? this.p.familyOf(given.sym) : given;
    if (hinting) {
      const isTyped = p.a?.kind === K.TRef && this.p.typedArray(p.a.str) !== null;
      if (!isTyped || t.kind !== TK.Union) inf.hints.set(p.str, this.ts.owned(t));
      return;
    }
    const keepsLiteral = p.a !== null && (p.a.kind === K.TKeyof || isRef(p.a, "Exact"));
    let candidate = keepsLiteral || this.isOdd ? t : this.loosened(this.ts.owned(t), inf.pos, -10 - inf.tparams.indexOf(p));
    const hint = inf.hints.get(p.str);
    if (hint !== undefined && (this.ts.isSubtype(this.ts.owned(t), hint) || (t.kind === TK.Int && hint.has(TK.Int)))) candidate = hint;
    const old = inf.found.get(p.str);
    inf.found.set(p.str, old === undefined ? candidate : this.ts.union2(old, candidate));
  }

  private unify(inf: Inference, n: Node, t: Type, hinting: boolean, exact: boolean): void {
    const o = this.shapeOf(t);
    if (t.kind === TK.Any && (inf.module.isLib ? this.p.isUntyped : inf.module.isUsual && this.p.guest === null && !hinting) && n.kind !== K.TFunc && n.kind !== K.TUnion && inf.param(n.str) === null) {
      for (const part of [n.a, ...n.list, ...n.targs]) if (part !== null) this.unify(inf, part, t, hinting, exact);
      return;
    }
    if (hinting && o.kind === TK.Union && (this.module.isUsual || (!this.module.isLib && !isRef(n, "Pinned"))) && (n.kind === K.TArray || (n.kind === K.TRef && n.targs.length > 0))) {
      const s = n.kind === K.TArray ? null : this.p.typeSym(n, inf.module), like = o.members.filter(m => (n.kind === K.TArray || n.str === "Array" ? this.shapeOf(m).kind === TK.Array : s !== null && this.shapeOf(m).cls?.sym === s));
      if (like.length === 1) return this.unify(inf, n, like[0], hinting, exact);
    }
    switch (n.kind) {
      case K.TRef: {
        const p = inf.param(n.str);
        if (p !== null) {
          if (inf.fixed.has(p.str)) return;
          if (!exact || hinting) return this.note(inf, p, t, hinting);
          inf.found.set(p.str, t);
          inf.fixed.add(p.str);
        } else if (hinting && t.kind === TK.Union && isRef(n, "Pinned")) {
          const pins = t.members.filter(m => m.isPinned());
          if (pins.length === 1) this.unify(inf, n, pins[0], hinting, exact);
        } else if ((passesThrough(n.str) && !n.has(F.Private)) || ["View", "Gc", "Box", "Pinned"].some(name => isRef(n, name))) {
          if (n.targs.length > 0) this.unify(inf, n.targs[0], n.str === "Gc" || n.str === "Box" || n.str === "Pinned" ? o : t, hinting, exact);
        } else if (n.str === "Lasting") {
          this.unify(inf, n.targs[0], this.ts.owned(this.ts.viewed(o)), hinting, true);
        } else if (n.str === "Secret") {
          this.unify(inf, n.targs[0], this.ts.plain(t), hinting, exact);
        } else if (o.kind === TK.Simd) {
          if (n.targs.length > 0) this.unify(inf, n.targs[0], n.str.startsWith("U") ? this.ts.range(o.hi, o.hi) : o, hinting, true);
        } else if (n.str === "Record" && this.isRecord(o)) {
          this.unify(inf, n.targs[0], this.ts.str, hinting, true);
          this.unify(inf, n.targs[1], o.cls!.targs[0], hinting, true);
        } else if ((n.str === "Partial" || n.str === "Required" || (n.str === "Awaited" && hinting)) && this.module.isUsual) {
          if (n.str === "Awaited") for (const part of [n.targs[0], ...n.targs[0].list]) inf.awaited.add(part.str);
          this.unify(inf, n.targs[0], t, hinting, exact);
        } else if (isRef(n, "Each") || ((n.str === "Iterable" || n.str === "ArrayLike") && this.module.isUsual)) {
          const elem = this.elementOf(o);
          if (elem !== null) this.unify(inf, n.targs[0], elem, hinting, true);
        } else if (n.str === "Array" || n.str === "Fixed" || n.str === "Window" || n.str === "ReadonlyArray") {
          if (o.elem !== null) this.unify(inf, n.targs[0], o.elem, hinting, true);
        } else if (n.targs.length > 0) {
          const s = this.p.typeSym(n, inf.module);
          if (s?.kind === SK.Alias && isRef(s!.node.a, "$Placed") && o.cls?.decl === s!.node.a!.targs[0] && this.p.guest === null) for (const [i, each] of n.targs.entries()) this.unify(inf, each, o.cls!.env.get(s!.node.targs[i].str)!, hinting, true);
          if (s?.kind === SK.Alias && this.fn.adapts) for (const [i, each] of this.p.argumentsBehind(s!, t).entries()) if (i < n.targs.length) this.unify(inf, n.targs[i], each, hinting, true);
          for (let c = o.cls; c !== null; c = c.base) {
            if (c.sym !== s || s === null) continue;
            for (let i = 0; i < n.targs.length && i < c.targs.length; i++) this.unify(inf, n.targs[i], c.targs[i], hinting, true);
          }
        }
        return;
      }
      case K.TReadonly:
        return this.unify(inf, n.a!, t, hinting, exact);
      case K.TArray:
        if (o.elem !== null) this.unify(inf, n.a!, o.elem, hinting, true);
        else if (o.cls?.isTuple === true) this.unify(inf, n.a!, this.ts.union(o.cls!.fields.map(f => f.type)), hinting, true);
        return;
      case K.TUnion: {
        const at = new Site(inf.module, inf.parent, null);
        let rest = t;
        for (const m of n.list) if (!mentions(m, inf.tparams.map(each => each.str))) rest = this.subtract(rest, this.p.resolve(m, at));
        if (rest.kind === TK.Never) return;
        for (const m of n.list) this.unify(inf, m, rest, hinting, exact);
        return;
      }
      case K.TTuple:
        if (o.has(TK.Undef) && o.kind === TK.Union && this.module.isUsual) return this.unify(inf, n, this.ts.nonNullish(o), hinting, exact);
        if (o.cls !== null && o.cls.isTuple) {
          for (let i = 0; i < n.list.length && i < o.cls.fields.length; i++) this.unify(inf, n.list[i], o.cls.fields[i].type, hinting, exact);
        } else if (o.kind === TK.Array && this.module.isUsual) {
          for (const part of n.list) this.unify(inf, part, o.elem!, hinting, exact);
        }
        return;
      case K.TObject:
        if (o.cls === null) return;
        for (const m of n.list) {
          if (m.has(F.IndexSig) && this.isRecord(o)) this.unify(inf, m.c!, o.cls.targs[0], hinting, true);
          const f = o.cls.field(m.a!.str);
          if (f !== null && m.c !== null) this.unify(inf, m.c, f.type, hinting, exact);
        }
        return;
      case K.TFunc:
        if (o.kind === TK.Static && o.sym?.kind === SK.Class && o.sym!.module.isLib) return this.unify(inf, n.a!, this.typeMadeBy(() => this.callValue(this.staticVal(o.sym!, n.pos), this.given([this.value(this.string(""), n.pos)]), n.pos)), hinting, exact);
        if (o.kind === TK.Any) return this.unify(inf, n.a!, o, hinting, exact);
        if (o.kind !== TK.Fn) return;
        for (let i = 0; i < n.list.length && i < o.params.length; i++) {
          this.unify(inf, n.list[i].c!, n.list[i].has(F.Rest) && !o.hasRest ? this.p.tuple(o.params.slice(i).map(t => this.ts.owned(t))) : o.params[i], hinting, exact);
        }
        this.unify(inf, n.a!, o.ret!, hinting, exact);
        return;
      default:
        return;
    }
  }

  private returnOf(t: Type, name: string): Type | null {
    const c = this.methodsOf(t);
    const owner = c === null ? null : this.p.declarer(c, name);
    const ret = owner?.members.get(name)!.b!.b;
    return ret == null ? null : this.p.resolve(ret, new Site(owner!.module!, owner!.env, owner));
  }

  /** What `for...of` finds in a `t`. */
  askerFor(asker: Asker, val: Val): Val {
    return this.value(this.number(this.module.isLib && asker !== Asker.Maker ? Asker.Library : asker), val.pos);
  }

  /** It will show whether that is possible. */
  toGoThrough(val: Val): Val {
    const isOdd = this.isUntyped && (val.clo !== null || val.type.kind === TK.Fn || val.type.kind === TK.Null || (this.isPrimitive(val.type) && val.type.kind !== TK.Str));
    return isOdd ? this.settle(this.value(this.coerce(val, this.ts.any), val.pos)) : val;
  }

  /** `isPicky`: it throws at the first that is no object. */
  itemsIn(val: Val, asker: Asker, isAtOnce: boolean, isPicky: boolean = false): Val {
    return this.callLib(!isAtOnce ? "$overMade" : isPicky && this.p.isUntyped ? "$objectsIn" : "$itemsIn", [val, this.askerFor(asker, val)], val.pos);
  }

  elementOf(t: Type): Type | null {
    if (t.elem?.isWord64() === true && this.module.isUsual && this.p.guest === null && this.p.big !== null) return this.p.big;
    if (t.elem !== null) return this.ts.item(t);
    if (t.kind === TK.Class && this.p.usual !== null) this.p.resolveClass(t.cls!);
    if (t.kind === TK.Class && t.cls!.field("$items") !== null) return this.elementOf(this.shapeOf(t.cls!.field("$items")!.type));
    if (t.cls?.isTuple === true) return this.ts.union(t.cls!.fields.map(f => f.type));
    if (t.kind === TK.Union) return this.ts.union(t.members.map(m => this.elementOf(this.shapeOf(m)) ?? this.ts.never));
    if (this.isOpenRecord(t)) return this.ts.any;
    if (this.p.usual !== null && t.cls?.module?.isLib !== true && this.hasMember(t, "@@iterator")) return this.itemOfIterable(t);
    const item = this.returnOf(this.returnOf(t, "$iter") ?? t, "$cur");
    return item === null ? null : this.ts.owned(item);
  }

  private itemOfIterable(t: Type): Type {
    const cell = t.kind === TK.Struct ? this.cellFor(t, this.p.placed(t)) : null;
    const it = this.typeMadeBy(() => this.callMethod(this.value(this.temp(cell ?? this.ts.borrowed(t)), 0), "@@iterator", [], 0));
    return this.ts.union((it.kind === TK.Union ? it.members.slice() : [it]).map(m => this.itemOfIterator(m)));
  }

  private itemOfIterator(it: Type): Type {
    if (it.kind === TK.Any || this.isRecord(it)) return this.ts.any;
    const step = this.hasMember(it, "$cur") ? null : this.typeMadeBy(() => this.callMethod(this.value(this.temp(this.ts.borrowed(it)), 0), "next", [], 0));
    if (step === null) return this.elementOf(this.shapeOf(it))!;
    if (step.kind === TK.Any || [step, ...step.members].some(m => this.isOpenRecord(this.shapeOf(m)))) return this.ts.any;
    const field = (m: Type, name: string): Type => (this.shapeOf(m).cls ?? this.fail("unsupported", "This is no step of an iterator", this.fn.pos)).field(name)?.type ?? this.ts.undef;
    return this.ts.union((step.kind === TK.Union ? step.members.slice() : [step]).filter(m => field(m, "done") !== this.ts.yes).map(m => field(m, "value")));
  }

  private functionTypeIn(n: Node): Node | null {
    if (n.kind === K.TFunc) return n;
    if (isRef(n, "Own")) return this.functionTypeIn(n.targs[0]);
    if (n.kind === K.TUnion) return n.list.find(m => m.kind === K.TFunc) ?? null;
    return null;
  }

  private inferFromClosure(inf: Inference, declared: Node, val: Val): void {
    const f = this.functionTypeIn(declared);
    if (f === null) return this.unify(inf, declared, this.signatureOf(val), false, false);
    if (val.clo!.proto.node.targs.length > 0 && !inf.isOpen(f.a, true)) return;
    const proto = val.clo!.proto;
    const own = new Site(proto.module, proto.env, proto.thisClass);
    const params = parametersOf(proto.node);
    for (let i = 0; i < params.length && i < f.list.length; i++) {
      const annotation = params[i].c;
      if (f.list[i].has(F.Rest) && f.list[i].c!.kind === K.TRef && !params[i].has(F.Rest)) {
        if (inf.isOpen(f.list[i].c, false)) this.unify(inf, f.list[i].c!, this.p.tuple(this.p.signature(proto.node, null, own).params.slice(i).map(t => this.ts.owned(t))), false, true);
        break;
      }
      if (annotation !== null && proto.node.targs.length === 0 && inf.isOpen(f.list[i].c, false)) {
        this.unify(inf, f.list[i].c!, this.p.resolve(annotation, own), false, true);
      }
    }
    const hint = f.a?.kind === K.TRef && !inf.found.has(f.a!.str) && inf.awaited.has(f.a!.str) && this.p.guest === null ? inf.hints.get(f.a!.str) : undefined;
    if (hint !== undefined && (proto.node.b !== null || proto.node.has(F.Async))) inf.hints.delete(f.a!.str);
    else if (hint !== undefined && this.ts.guesses!.promising.has(keyOf(proto.module.path, proto.node.pos, 0))) inf.found.set(f.a!.str, this.ts.union2(hint, this.p.classOf(this.p.lib("Promise"), [hint])));
    if (!inf.isOpen(f.a, true)) return;
    proto.infersResult = true;
    const made = inf.tparams.findIndex(each => each.str === f.a!.str);
    proto.givesDouble = made >= 0 && this.p.isSettled(this.module, inf.pos, -10 - made) && this.loosened(this.ts.f64, inf.pos, -10 - made).kind === TK.F64;
    const at = new Site(inf.module, this.p.bindTypeParams(f, [], inf.module, inf.env()), null);
    const given = f.list.some(p => p.has(F.Rest)) ? this.p.signature(f, null, at) : null;
    proto.fillsList = inf.module.isLib && this.module.isUsual && this.p.guest === null && proto.node.b !== null && f.a!.str === "U" && f.list.at(0)?.c?.str !== "U";
    const result = this.resultOf(val.clo!, given?.params.slice() ?? f.list.map(p => this.p.paramType(p, at)), given?.hasRest === true);
    this.unify(inf, f.a!, inf.module.isLib && this.module.isUsual && proto.node.b !== null && f.a!.str === "U" && !result.isNumber() ? this.roomier(this.ts.array(result)).elem! : result, false, this.ts.holdsView(result));
  }

  /** `reduce((sum: any, x) => …, first)`: a sum need not be like the first. */
  private inferWhatGoesRound(inf: Inference, declared: Node | null, given: Node | null, c: Callee): void {
    const f = declared === null || given?.kind !== K.Func ? null : this.functionTypeIn(declared), result = f?.a ?? null;
    if (result?.kind !== K.TRef || inf.param(result!.str) === null) return;
    const isOpen = (p: Node, i: int): boolean => (isRef(p.c, "any") || isRef(p.c, "unknown")) && isRef(f!.list.at(i)?.c ?? null, result!.str);
    const isAmongAny = c.self !== null && c.name.includes(".reduce") && given!.b === null && this.module.isUsual && this.p.guest === null && this.shapeOf(c.self.type).elem?.kind === TK.Any;
    if (isAmongAny || parametersOf(given!).some(isOpen)) this.unify(inf, result!, this.ts.any, false, true);
  }

  /** Other values are put where the type of this argument is asked for. */
  private canBeReplaced(p: Node, c: Callee, inf: Inference): boolean {
    const item = p.has(F.Rest) && p.c?.kind === K.TArray ? p.c!.a : p.c, bare = isRef(item, "Own") ? item!.targs[0] : item;
    if (bare?.kind !== K.TRef || inf.param(bare!.str) === null) return false;
    const goesRound = (q: Node): boolean => mentions(this.functionTypeIn(q.c!)?.a ?? null, [bare!.str]);
    if (c.decl.has(F.Ctor) || c.decl.list.some(q => q.c !== null && goesRound(q))) return true;
    return c.module.isLib ? c.decl.b?.kind === K.TArray && mentions(c.decl.b, [bare!.str]) : !isRef(c.decl.b, bare!.str) && (c.decl.b === null || mentions(c.decl.b, [bare!.str]));
  }

  private waits(n: Node): boolean {
    if (n.kind === K.Func || (n.kind === K.Array && n.list.length === 0)) return true;
    return n.kind === K.New && n.list.length === 0 && n.targs.length === 0 && this.named(n.a!)?.module.isLib === true;
  }

  private expectation(p: Node, i: int, inf: Inference, c: Callee): Type | null {
    const declared = p.has(F.Rest) && p.c !== null && p.c.kind === K.TArray ? p.c.a : p.c;
    if (declared === null) return c.ctx !== null && i < c.ctx.params.length ? c.ctx.params[i] : null;
    if (c.target !== null && c.module.isLib && this.module.isUsual) return this.ts.any;
    if (isGeneric(declared) || inf.isOpen(declared, true) || (p.has(F.Rest) && declared === p.c)) return null;
    return this.p.resolve(declared, new Site(c.module, inf.env(), c.cls));
  }

  private takesUnseen(p: Node, c: Callee): boolean {
    return c.module.isUsual && this.p.guest === null && c.target === null && p.a!.kind === K.Ident && !p.has(F.Rest | F.ParamProp);
  }

  private mayBeSpare(c: Callee): boolean {
    return c.ctx === null && !c.isTrial && c.makes === null && !c.decl.has(F.Async | F.Star | F.Ctor);
  }

  private argumentOn(way: Target | null, n: Node, expected: Type | null, p: Node, c: Callee): Val {
    const names = this.shared().names.of(c.decl);
    if (way === null && this.mayBeNaN(n)) return names.anyAssigned.has(p.a!.str) || names.captured.has(p.a!.str) || expected?.isNumber() !== true ? this.orNaN(n) : this.orMissing(n);
    const val = this.laxly(n, expected, Want.Borrow, way === null ? Lack.Look : Lack.Number, way);
    if (way !== null && val.type.kind === TK.F64 && expected?.kind === TK.Int) return this.unlessNaN(val, way);
    return way !== null && val.unseen === this.ts.undef ? this.rarely(way, true, miss => this.unlessAstray(val, miss)) : val;
  }

  /** Which type argument of the collection it is that the parameter adds to, or -1 */
  private takesAnything(p: Node, c: Callee): boolean {
    return p.has(IS_ASKED) && this.takesUnseen(p, c) && !this.shared().names.of(c.decl).anyAssigned.has(p.a!.str);
  }

  private partKept(p: Node, c: Callee): int {
    if (c.module.isLib && this.module.isUsual && c.clo !== null && c.cls !== null && ownerName(c.cls.name) === "Promise" && p.a!.str === "value") return 0;
    if (!c.module.isLib || !this.module.isUsual || c.self === null || c.cls === null || p.c === null || !KEEP.includes(c.name.slice(c.name.lastIndexOf(".") + 1).split("$")[0])) return -1;
    const name = p.c.kind === K.TArray ? p.c.a!.str : isRef(p.c, "Own") ? p.c.targs[0].str : p.c.str;
    return c.cls.decl!.targs.findIndex(t => t.str === name);
  }

  /** It is a constant that is searched for what it can hold. */
  private hasAll(list: Val | null, t: Type): boolean {
    const isConstant = list?.place?.base.kind === VK.Global || list?.binding?.isConst === true || list?.v?.kind === VK.Temp;
    return isConstant && this.elementOf(this.shapeOf(list!.type)) === t;
  }

  private takesOver(p: Node, i: int, c: Callee): boolean {
    if (p.c === null && c.ctx !== null && i < c.ctx.own.length) return c.ctx.own[i];
    return isRef(p.c, "Own") || p.has(F.ParamProp) || c.target !== null;
  }

  /** The items of a tuple, or as many of a list as there are parameters left */
  private itemsOf(list: Val, count: int, mayLack: (i: int) => boolean): Arg[] {
    const all = this.settle(this.shapeOf(list.type).elem === null && this.shapeOf(list.type).cls?.isTuple !== true ? this.callLib("$collect", [list], list.pos) : list);
    const c = this.shapeOf(all.type).cls, at = (i: int): Val => this.value(this.number(i), list.pos);
    if (c !== null) return c.fields.map((_, i) => new Arg(null, this.settle(this.element(all, at(i), list.pos))));
    return Array.from({ length: count }, (_, i) => new Arg(null, this.settle(mayLack(i) ? this.orNothing(miss => this.itemOr(all, at(i), miss, list.pos), null, list.pos) : this.element(all, at(i), list.pos))));
  }

  private collected(list: Val): Arg {
    return new Arg(null, this.settle(this.callLib("$collect", [list], list.pos)));
  }

  /** As one list, to be spread */
  gathered(args: Arg[], pos: i32 = 0): Arg {
    const now = (a: Arg, i: int): Val => {
      const val = a.val ?? this.expr(a.spreads ? a.node!.a! : a.node!, null, Want.Borrow);
      return val.clo !== null ? this.value(this.rvalue(val), val.pos) : a.spreads ? this.collected(this.toGoThrough(val).type.kind === TK.Any ? this.itemsIn(this.toGoThrough(val), Asker.Spread, true) : val).val! : this.settle(this.lend(val));
    };
    const parts = args.map(now), item = this.ts.union(parts.map((v, i) => (args[i].spreads ? (this.shapeOf(v.type).elem ?? this.fail("unsupported", "Cannot spread " + v.type.toString(), v.pos)) : this.ts.widen(this.ts.owned(v.type))))), list = this.blank(this.ts.array(parts.length === 0 ? this.ts.any : item), parts.at(0)?.pos ?? pos);
    for (const [i, v] of parts.entries()) this.callLib(args[i].spreads ? "$spread" : "$push", [list, v], v.pos);
    const all = new Arg(null, this.settle(list));
    all.spreads = true;
    return all;
  }

  /** The items of `list` but for the first ones, to be spread */
  private beyond(list: Val, count: int): Arg {
    const more = new Arg(null, this.settle(this.allFrom(list, count, list.pos)));
    more.spreads = true;
    return more;
  }

  /** Puts the items of the argument `i` in its place, unless it is for the rest. */
  private isSpelledOut(c: Callee, args: Arg[], i: int): boolean {
    const params = parametersOf(c.decl), rest = params.findIndex(p => p.has(F.Rest)), isTuple = this.shapeOf(args[i].val!.type).cls?.isTuple === true;
    if (!isTuple && rest >= 0 && i >= rest) return false;
    if (!isTuple && i < args.length - 1) args.push(this.gathered(args.splice(i)));
    if (!isTuple && rest >= 0) args.push(this.beyond((args[i] = this.collected(args[i].val!)).val!, rest - i));
    const left = params.slice(i, rest < 0 ? params.length : rest), mayLack = (k: int): boolean => left[k].b !== null || left[k].has(F.Optional) || left[k].c === null || left[k].c!.str === "unknown" || left[k].c!.str === "any";
    const items = this.itemsOf(args.splice(i, 1)[0].val!, left.length, k => mayLack(k) || this.takesUnseen(left[k], c));
    for (const [k, item] of items.entries()) if (!isTuple && !mayLack(k)) this.remote(this.lax(item.val!, this.ts.undef), true);
    for (const item of items.toReversed()) args.splice(i, 0, item);
    return true;
  }

  private options(n: Node, expected: Type | null): Val {
    this.writesOptions = true;
    try {
      return this.expr(n, expected, Want.Borrow);
    } finally {
      this.writesOptions = false;
    }
  }

  /** Runs the arguments, and finds the type arguments. */
  private evaluate(c: Callee, args: Arg[], inf: Inference, pos: i32): TypeEnv {
    const params = parametersOf(c.decl), own = c.decl.list.find(p => p.a!.kind === K.This)?.c ?? null;
    if (own !== null && c.self !== null && inf.tparams.length > 0) this.unify(inf, own, c.self.type, false, true);
    const paramFor = (i: int): Node | null => {
      if (i < params.length) return params[i];
      return params.length > 0 && params[params.length - 1].has(F.Rest) ? params[params.length - 1] : null;
    };
    if (this.module.seesMore) args.forEach((arg, i) => this.inferWhatGoesRound(inf, paramFor(i)?.c ?? null, arg.node, c));
    const way = this.calling?.pos === pos && this.mayBeSpare(c) ? this.ways.get(this.calling!) : undefined;
    for (let i = 0; way !== undefined && i < params.length && i < args.length; i++) {
      const node = args[i].node, p = params[i];
      if (node !== null && this.takesUnseen(p, c) && p.b === null && !p.has(F.Optional) && this.lacksNumber(node)) args[i] = new Arg(null, this.settle(this.argumentOn(way ?? null, node!, this.expectation(p, i, inf, c), p, c)));
    }
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        const p = paramFor(i);
        const node = arg.node;
        if (node !== null && (this.waits(node) ? round === 0 : round === 1)) continue;
        if (node === null && (arg.val!.clo !== null ? round === 0 : round === 1)) continue;
        if (node !== null) {
          if (node.kind === K.As && !node.has(IS_TOLD) && p !== null && this.distrusts(p, c) && this.isCalm(node.a!) && this.typeOf(node.a!).kind === TK.Any) {
            args[i--] = new Arg(null, this.settle(this.expr(node.a!, null, Want.Borrow)));
            continue;
          }
          const inner = node.kind === K.Spread ? node.a! : node;
          const isMixed = this.isUntyped && c.module.isLib && inner.kind === K.Array && inner.list.some(e => e.kind === K.Spread);
          const expected = p === null || inner !== node ? null : isMixed ? this.ts.any : this.expectation(p, i, inf, c);
          const owns = p !== null && (this.takesOver(p, i, c) || isRef(p.c, "Lasting") || isRef(p.c, "Pinned") || expected?.lasts === true) && (expected === null || !expected.isView());
          if (p !== null && inner === node && (c.module.isLib ? c.name.startsWith("console") || (i === 0 && (SPELL.includes(c.name) || c.name === "isNaN" || c.name === "isFinite" || (expected === null && c.name.endsWith("static $call")))) || (i === 0 && (expected === null && LOOK.includes(methodIn(c.name)))) : this.takesUnseen(p, c))) this.canDoWithout(inner, c.module.isLib || p.has(IS_WEIGHED) ? Lack.Look : Lack.Anything);
          if (p !== null && inner === node && c.module.isLib && (expected?.kind === TK.Int ? cuts(c.name) : converts(c.name) && !c.name.startsWith("Math.") && c.name !== "String.split")) this.canDoWithout(inner, Lack.Look);
          const isRefused = inner === node && i === 0 && c.name.startsWith("Object$more.static ") && REFUSE.includes(methodIn(c.name)) && this.isWatched();
          if (isRefused || (inner === node && (i > 0 ? c.name === "Object$more.static assign" || c.name === "Object$more.static $assignToNew" : c.module.isLib && SPELL_OUT.includes(c.name)))) this.canDoWithout(inner, Lack.Look);
          if (inner === node && i === 1 && c.name === "Object$more.static hasOwn") args[i] = new Arg(null, this.keyNamed(inner));
          if (args[i] !== arg) {
            i--;
            continue;
          }
          const isUnit = inner === node && (c.name === "String.static fromCharCode" || c.name === "Math.static clz32") && this.module.isUsual && this.p.guest === null;
          const part = p === null || inner !== node ? -1 : this.partKept(p, c);
          const isKept = p !== null && inner === node && p.has(F.ParamProp) && c.module.isUsual;
          if (part >= 0 || isKept) this.canDoWithout(inner, (isKept ? this.p.doubted.has(p!.a!.str) : this.ts.isSubtype(this.ts.undef, c.cls!.targs[part])) ? Lack.Look : Lack.Anything);
          const isHandedOn = p !== null && inner === node && part < 0 && this.module.isUsual && this.p.guest === null && (c.module.isLib ? HAND_ON.includes(ownerName(c.name) + "." + methodIn(c.name)) && (p.has(F.Rest) || p.a!.str === "value" || p.a!.str === "first") : p.has(F.Rest) && c.module.isUsual && c.target === null);
          if (isHandedOn) this.canDoWithout(inner, Lack.Anything);
          this.unasked = p !== null && this.takesAnything(p, c) ? inner : null;
          if (c.module.isUsual) this.stored = inner;
          const literal = inner.kind === K.As ? inner.a! : inner, isReckoned = inner === node && c.module.isLib && c.name.startsWith("Math.") && expected?.kind === TK.F64 && this.isAmongDoubles(B.Lt, pos, expected);
          let val = isUnit ? this.numeric(inner, null, B.Or) : this.isUntyped && c.module.isLib && p?.a!.str === "options" && literal.kind === K.Object ? this.options(literal, expected) : isReckoned ? this.numeric(inner, expected, B.Sub, null, true) : this.expr(inner, expected, owns ? Want.Own : Want.Borrow);
          if (val.type.kind === TK.Any && c.module.isLib && inner === node && p?.a!.str === "from" && isRef(p!.c, "Each") && this.p.asksJs(this.module)) val = this.callLib("$listToCopy", [val, this.value(this.string(p!.has(F.Optional) ? ownerName(c.name) : "Array"), pos)], pos);
          if (expected === null && p !== null && inner === node && this.canBeReplaced(p, c, inf)) val = this.asDeclared(inner, val);
          if (this.p.holds(c.module) && this.isUntyped && !c.module.isLib && val.clo !== null) val = this.value(this.coerce(val, this.ts.any), val.pos);
          if (this.p.isUntyped && c.module.isLib && p !== null && isRef(p.c, "unknown") && (val.clo !== null || val.type.kind === TK.Fn || val.type.kind === TK.Static)) val = this.value(this.coerce(val, this.ts.any), val.pos);
          if (c.module.isLib && this.module.isUsual && i === 0 && ["includes", "indexOf", "has"].includes(c.name.slice(c.name.lastIndexOf(".") + 1).split("$")[0]) && inner.kind !== K.As && this.hasAll(c.self, val.type)) this.p.distrust(val.type);
          const isPrepared = p !== null && inner === node && p.has(MAY_STRAY) && expected?.kind === TK.F64 && this.takesUnseen(p, c);
          if (val.type.kind === TK.Any && p !== null && inner === node && expected?.kind === TK.F64 && (isKept ? inner.kind === K.Dot && this.p.passing.queried.has(p.a!.str) : this.takesUnseen(p, c) && asksIfThere(c.decl, p.a!.str) && !this.distrusts(p, c))) val = this.numberOrNothing(val, expected!);
          if (isKept || isPrepared || (part >= 0 && c.self !== null) || (isHandedOn && p!.has(F.Rest))) val = this.orUnseenPart(inner, val, expected, isKept || isPrepared);
          if (isKept && expected !== null) this.noteIfUntrue(val, expected);
          const kept = expected ?? (isKept && val.unseen !== null && val.type.kind === TK.Union ? this.subtract(val.type, val.unseen) : null);
          if (isKept && val.unseen !== null && !(val.unseen === this.ts.undef && p!.b !== null) && kept !== null && !this.ts.isSubtype(val.unseen, kept)) {
            if (this.isLikelyIn(p!.a!.str, val) || this.p.doubted.has(p!.a!.str)) this.p.lapse(keyOf(c.module.path, p!.pos, 1), val.unseen);
            if (this.p.lapsesAt(c.module, p!.pos, 1, kept).kind === TK.Never || this.ts.guesses!.hasNewBearers) val = this.seen(val, kept);
          }
          if (isRefused && REFUSE.indexOf(methodIn(c.name)) > 2) val = this.orThrow(val, "$notObject", [this.calling?.pos === pos && !this.calling!.has(IS_LAST) ? this.spoken(this.calling!) : ""]);
          if (part >= 0) val = this.partFor(c.self === null ? this.p.classOf(this.p.lib("Promise"), c.cls!.targs.slice()) : this.shapeOf(c.self.type), part, c.cls!.targs[part], val);
          const keeper = !isHandedOn || expected === null || p!.a!.str === "first" ? null : p!.has(F.Rest) ? this.roomier(this.ts.array(this.ts.owned(expected))) : this.p.classOf(this.p.lib("Promise"), [this.ts.owned(expected)]);
          if (isHandedOn) val = this.keptIn(val, keeper, keeper?.elem ?? expected);
          if (c.self !== null && c.module.isLib && inner !== node && this.partKept(p!, c) === 0) val = this.pouredInto(c.self.type, val);
          if (val.unseen !== null && SPELL.includes(c.name) && c.module.isLib && i === 0) val = this.text(val);
          if (val.unseen === this.ts.undef && (c.name === "isNaN" || c.name === "isFinite") && c.module.isLib) val = this.unlessMissing(val, there => there, () => this.value(this.p.constant(this.ts.f64, NaN, ""), val.pos));
          const isLeftOut = p !== null && (p.b !== null || p.has(F.Optional)) && (c.name === "String.lastIndexOf" || !["plice", "lastIndexOf"].some(part => c.name.includes(part)));
          if (val.type.has(TK.Undef) && this.subtract(val.type, this.ts.undef).isNumber() && c.module.isLib && this.module.isUsual && cuts(c.name) && expected?.kind === TK.Int && !isLeftOut) val = this.unlessMissing(val, there => there, () => this.value(this.number(0), val.pos));
          if (this.p.isMixed && this.isErased && c.module.isLib && p?.c?.kind === K.TRef && inf.param((isRef(p!.c, "Own") ? p!.c!.targs[0] : p!.c!).str) !== null && (val.clo !== null || val.type.kind === TK.Fn)) val = this.value(this.coerce(val, this.ts.any), val.pos);
          if (this.isUntyped && expected?.kind === TK.Any && val.clo === null && (this.isFresh(val) || this.p.isPassing(val.type))) val = this.value(this.coerce(val, expected!), val.pos);
          if (inner !== node) val = this.spreadNow(val, args.slice(i + 1).map(a => a.node!));
          arg.val = i === args.length - 1 ? val : owns ? this.seize(val) : this.settle(this.lend(val));
        }
        if (arg.spreads && this.module.seesMore && this.isSpelledOut(c, args, i)) {
          i--;
          continue;
        }
        if (arg.spreads || isRef(p?.c ?? null, "Each")) arg.val = this.toGoThrough(arg.val!);
        if (i === 0 && c.module.isLib && !arg.spreads && (c.name === "Map" || c.name === "Map.new" || c.name.endsWith(" fromEntries"))) arg.val = this.asPairs(arg.val!, c.name.startsWith("Map"));
        const isOpen = arg.val!.type.kind === TK.Any || this.shapeOf(arg.val!.type).kind === TK.Union;
        if (isOpen && this.module.seesMore && (arg.spreads || isRef(p?.c ?? null, "Each"))) {
          const isSpread = arg.spreads || c.name === "$spread" || c.name === "$collect";
          const isPicky = !isSpread && (p!.c!.targs.at(0)?.kind === K.TTuple || c.name.endsWith("fromEntries") || c.name.startsWith("WeakSet"));
          if (c.name.endsWith("fromEntries") && this.p.isUntyped) this.callLib("$mustHaveEntries", [(arg.val = this.settle(arg.val!))], pos);
          arg.val = this.settle(this.itemsIn(arg.val!, p?.has(F.Optional) === true ? Asker.Maker : isSpread ? Asker.Spread : Asker.Library, isSpread || args.length === 1, isPicky));
        }
        if ((this.isErased || this.callsPlainly) && this.p.guest === null && c.module.isLib && c.name.includes(".reduce") && i === 1 && arg.val!.type.isNullish()) arg.val = this.value(this.coerce(arg.val!, this.ts.any), pos);
        const val = arg.val!;
        if (p === null || p.c === null || inf.tparams.length === 0) continue;
        this.isOdd = c.module.isLib && (val.isOdd || (this.module.isUsual && this.p.guest === null && !this.p.isLookedAt && (c.name === "$textOf" || c.name.startsWith("console") || c.name.endsWith("static $call") || LOOK.includes(methodIn(c.name)))));
        if (p.has(F.Rest)) {
          if (p.c.kind !== K.TArray || (arg.spreads && !this.module.seesMore)) continue;
          if (val.clo !== null && this.module.seesMore) this.inferFromClosure(inf, p.c.a!, val);
          else this.unify(inf, p.c.a!, arg.spreads ? (this.elementOf(this.shapeOf(val.type)) ?? this.ts.never) : val.type, false, false);
        } else if (val.clo !== null) {
          if (inf.isOpen(p.c, false)) this.inferFromClosure(inf, p.c, val);
        } else if (val.type.kind !== TK.Undef || !p.has(F.Optional)) {
          const isTold = val.told !== null && !c.module.isLib && this.areLiterals(val.told) && this.isUntrue(val.type, val.told);
          this.unify(inf, p.c, isTold ? val.told! : val.unseen === null || c.module.isLib || val.type.kind !== TK.Union ? val.type : this.subtract(val.type, val.unseen), false, false);
        }
        this.isOdd = false;
      }
    }
    const last = paramFor(params.length);
    if (last?.c?.kind === K.TRef) inf.found.set(last!.c!.str, this.typeOfRest(args.slice(params.length - 1), c, pos));
    for (const t of inf.tparams) {
      if (inf.found.has(t.str) || inf.hints.has(t.str)) continue;
      if (t.b === null && !this.module.seesMore) this.fail("infer", "Cannot infer '" + t.str + "'", pos);
      inf.found.set(t.str, t.b === null ? ((this.p.isMixed || ((this.fn.adapts || this.fn.module.isLib || (this.calling !== null && this.module.open.get(this.calling) === "any")) && this.p.guest === null)) && c.module.isUsual ? this.ts.any : this.ts.never) : this.p.resolve(t.b, new Site(c.module, inf.env(), c.cls)));
    }
    return inf.env();
  }

  private typeOfRest(parts: Arg[], c: Callee, pos: i32): Type {
    for (const a of parts) if (this.module.seesMore && (a.val!.clo !== null || a.val!.type.kind === TK.Static)) a.val = this.shown(a.val!, c);
    if (!this.module.seesMore || !parts.some(a => a.spreads)) return this.p.tuple(parts.map(a => this.ts.widen(this.ts.borrowed(a.val!.type))));
    return this.ts.array(this.ts.union(parts.map(a => this.ts.widen(this.ts.owned(a.spreads ? this.elementOf(this.shapeOf(a.val!.type))! : a.val!.type)))));
  }

  /** The list has been widened for what others hold. */
  private holdsMoreThan(list: Val, item: Type): boolean {
    const all = item.kind <= TK.Str && this.p.guest === null ? (this.elementOf(this.shapeOf(list.type))?.members.slice() ?? []) : [];
    return all.some(m => (m.isNumber() ? item.isNumber() : m.kind === item.kind)) && !all.every(m => this.ts.isSubtype(m, item));
  }

  /** What is spread has been widened for what others hold. */
  private onlyListsOf(list: Val, item: Type): Val {
    const all = item.kind <= TK.Str && this.p.guest === null && this.module.isUsual && list.type.kind === TK.Union ? list.type.members.slice() : [];
    const fit = all.filter(m => this.shapeOf(m).kind === TK.Array && this.ts.isSubtype(this.ts.item(this.shapeOf(m)), item));
    return fit.length === 0 || !all.every(m => fit.includes(m) || (m.kind <= TK.Str && item.kind !== TK.Str)) || fit.length === all.length ? list : this.value(this.coerceHow(list, this.ts.union(fit), How.Cast), list.pos);
  }

  private restArgument(p: Node, args: Arg[], from: int, at: Site, pos: i32, c: Callee): Val {
    const parts = args.slice(from), isList = p.c === null && c.ctx?.hasRest === true && c.ctx!.params.length === from + 1;
    const type = this.p.inside(p.c !== null ? this.p.restOf(p.c, at) : isList ? this.ts.owned(c.ctx!.params[from]) : this.typeOfRest(parts, c, pos));
    if (parts.some(a => this.p.mayBeUntrue((a.spreads ? this.elementOf(this.shapeOf(a.val!.type)) : null) ?? a.val!.type, type.elem ?? type, c.module)) && this.isPutOff(this.p.doubts(c.module, p), pos)) return this.value(this.temp(type), pos);
    if (type.kind === TK.Struct) {
      const fits = (a: Arg, i: int): boolean => type.cls!.fields.at(i)?.type.kind !== TK.Never && i < type.cls!.fields.length, g = this.ts.guesses;
      const isShort = parts.length < type.cls!.fields.length;
      if (p.c !== null && c.module.isUsual && !c.module.isLib && (isShort || !parts.every(fits))) g!.hasNewBearers ||= g!.literal.size < g!.literal.add(keyOf(c.module.path, p.c.pos, 3)).size;
      if (parts.length > type.cls!.fields.length) this.fail("arity", this.p.because("These are more arguments than a " + type.toString() + " has", type), pos);
      if (isShort) this.fail("arity", "These are fewer arguments than a " + type.toString() + " has", pos);
      return this.pack(
        type,
        parts.map((a, i) => this.coerce(a.val!, type.cls!.fields[i].type)),
        pos,
      );
    }
    const isWhole = parts.length === 1 && parts[0].spreads && !this.tellsHoles(type) && this.shapeOf(parts[0].val!.type) === type;
    if (isWhole && !this.module.seesMore && (at.module.isLib || this.isFresh(parts[0].val!))) return parts[0].val!;
    const array = this.blankFor(type, roomFor(parts.map(a => a.node)), pos);
    const areUnits = c.name === "String.static fromCharCode" && this.module.isUsual && this.p.guest === null;
    for (const a of parts) {
      if (a.spreads && !c.module.isLib && type.elem !== null) a.val = this.pouredInto(type, this.onlyListsOf(a.val!, type.elem));
      const isUnit = !areUnits || (a.spreads ? this.elementOf(this.shapeOf(a.val!.type)) : a.val!.type)?.kind === TK.Int || (this.ts.guesses!.stage === Stage.Look && a.spreads);
      const isReckoned = c.module.isLib && converts(c.name) && type.elem?.kind === TK.F64 && this.module.isUsual && this.p.guest === null, isOther = isReckoned && a.spreads && this.elementOf(this.shapeOf(a.val!.type))?.isNumber() !== true;
      const isAsked = c.module.isLib && p.a!.str.startsWith("$") && this.p.guest === null && (a.spreads ? this.elementOf(this.shapeOf(a.val!.type)) : a.val!.type)?.kind === TK.Any;
      if (isAsked) this.asking(a.spreads ? "$spreadAsked" : "$pushAsked", p, c, [array, a.val!]);
      else if (a.spreads && !isOther && this.module.isUsual && this.holdsMoreThan(a.val!, type.elem!)) this.callLib("$spreadTested", [array, a.val!], pos);
      else if (isUnit) this.callLib(a.spreads ? "$spread" : "$push", [array, isOther ? this.callLib("$numbersIn", [a.val!], pos) : isReckoned && !a.spreads && !this.isBig(a.val!.type) ? this.asNumber(a.val!) : a.val!], pos);
      else if (a.spreads) this.callLib("$spreadUnits", [array, a.val!], pos);
      else this.callLib("$push", [array, this.callLib("$unitOf", [this.asNumber(a.val!)], pos)], pos);
    }
    return array;
  }

  private parameterType(p: Node, i: int, c: Callee, at: Site, given: Val): Type {
    if (isRef(p.c, "Each") || ((isRef(p.c, "Iterable") || isRef(p.c, "ArrayLike")) && c.module.isUsual)) return c.module.isOrdinary && this.p.guest === null && this.shapeOf(given.type).kind === TK.Array && this.isFresh(given) ? this.p.placed(this.ts.owned(given.type), true) : given.type;
    if (isGeneric(p.c) && given.clo !== null) return this.staticFunction();
    if (p.has(F.Rest) && (p.c === null || this.p.resolve(p.c, at).kind === TK.Any)) return c.module.isUsual && given.type.kind === TK.Array ? this.p.placed(given.type) : this.ts.owned(given.type);
    if (p.c !== null) return this.p.resolve(p.c, at);
    if (c.ctx?.hasRest === true && i >= c.ctx!.params.length - 1) return this.shapeOf(c.ctx!.params.at(-1)!).elem!;
    if (c.module.isLib && c.module.seesMore && given.type.cls?.sym === this.p.lib("Promise")) return given.type;
    if (c.ctx !== null && i < c.ctx.params.length) return c.ctx.params[i];
    const takesMore = p.b?.kind === K.Num && c.module.isLib && c.module.seesMore && [given.type, ...given.type.members].some(t => t.kind >= TK.Any && t.kind !== TK.Union);
    if (p.b !== null && !takesMore) return this.p.typeOfInitializer(p.b, at, true) ?? this.ts.widen(given.type);
    if (given.clo !== null) return this.staticFunction();
    return given.type.kind === TK.F64 && !given.isOdd ? this.loosened(given.type, given.pos, -7) : given.type;
  }

  /** It is made in an instance for what the same expression has made. */
  private comesAgain(proto: CloProto, node: Node = proto.node): boolean {
    return proto.creator?.takes.some(o => o.node === node || this.comesAgain(o, node)) === true;
  }

  respread(val: Val, type: Type): Val {
    const from = this.settle(val), result = this.blank(type, val.pos);
    if (this.tellsHoles(this.shapeOf(from.type))) this.callGeneric("$pourAsItIs", [type.elem!, this.ts.owned(from.type)], [result, from], val.pos);
    else this.callLib("$spread", [result, from], val.pos);
    return result;
  }

  /** What going through it gives */
  allFrom(list: Val, first: int, pos: i32): Val {
    return this.callMethod(list, this.tellsHoles(this.shapeOf(list.type)) || this.mayBeHoley(this.shapeOf(list.type)) ? "$filledFrom" : "slice", [this.value(this.number(first), pos)], pos);
  }

  sliceOf(val: Val): Val {
    return this.callMethod(val, "slice", [], val.pos);
  }

  private withRoomFor(list: Val, item: Type): Val {
    return list.type.kind !== TK.Array || list.type.elem === item ? list : this.callGeneric("$narrowedList", [list.type.elem!, item], [list], list.pos);
  }

  /** TypeScript takes the one object for the other. The function is checked for what it gets. */
  private onlyResembles(given: Type, declared: Type, takesUnseen: boolean = false): boolean {
    const takesNothing = takesUnseen || given.members.every(m => !m.isNullish() || declared.has(m.kind));
    const a = this.shapeOf(takesNothing ? this.ts.nonNullish(given) : given), b = this.shapeOf(this.ts.nonNullish(declared));
    const isObject = (t: Type): boolean => t.kind === TK.Struct || t.kind === TK.Class || t.kind === TK.Array || (t.kind === TK.Union && t.members.every(m => m.kind === TK.Class || this.shapeOf(m).kind === TK.Struct));
    return isObject(a) && isObject(b) && !this.ts.isSubtype(a, b) && !this.ts.isSubtype(given, declared) && !b.members.some(m => this.ts.isSubtype(a, this.shapeOf(m))) && !(this.ts.isCopy(a) && a.kind === TK.Struct && this.ts.nonNullish(given).cls?.isPlaced !== true);
  }

  /** It comes from a door. */
  private isLent(val: Val): boolean {
    return this.p.guest !== null && val.type.isView() && (this.module.origin !== null || this.fn.lent.length > 0);
  }

  abstract asTaken(val: Val, declared: Type, mayLack: boolean, isCut: boolean): Val;
  abstract offersItems(t: Type, typed: Type): boolean;

  private canBeOpen(p: Node, c: Callee): boolean {
    return this.takesUnseen(p, c) && p.b === null && !this.shared().names.of(c.decl).anyAssigned.has(p.a!.str);
  }

  private takesItAsItIs(p: Node, i: int, c: Callee, at: Site, written: Val, spec: Spec): boolean {
    if (!this.p.mayBeUntrue(written.type, this.parameterType(p, i, c, at, written), c.module)) return false;
    if (this.canBeOpen(p, c)) return (spec.isOpen = true);
    return this.isPutOff(this.p.doubts(c.module, p), written.pos);
  }

  /** What one test tells of an argument without a type */
  private plainFor(c: Callee, a: Arg, i: int, env: TypeEnv): Type | null {
    const p = parametersOf(c.decl).at(i);
    if (a.val!.type.kind !== TK.Any || a.val!.clo !== null || a.val!.staysOpen || p?.c == null || !this.canBeOpen(p!, c) || this.distrusts(p!, c)) return null;
    const t = this.p.resolve(p!.c!, new Site(c.module, env, c.cls));
    return t.isNumber() && t.enm === null && (isRef(p!.c, "number") || t.kind === TK.F64) ? this.ts.f64 : t === this.ts.str || t === this.ts.bool ? t : null;
  }

  /** `call` is made for what is as the types say, and for anything. */
  private byPlainTypes(given: Arg[], types: (Type | null)[], pos: i32, call: (args: Arg[]) => Val): Val {
    const j = new Join(), no = this.target();
    for (const [i, t] of types.entries()) {
      if (t === null) continue;
      const yes = this.target();
      this.branch(this.test(this.rvalue(given[i].val!), t, pos), yes, this.env.clone(), no, this.env.clone(), pos);
      this.start(yes);
    }
    this.arm(j, call(given.map((a, i) => a.having(types[i] === null ? a.val! : this.value(this.convert(this.rvalue(a.val!), types[i]!, How.Proven, pos), pos)))));
    this.start(no);
    this.cur.cold = true;
    const open = (val: Val): Val => {
      const made = this.value(this.rvalue(val), val.pos);
      made.staysOpen = true;
      return made;
    };
    this.arm(j, call(given.map((a, i) => a.having(types[i] === null ? a.val! : open(a.val!)))));
    return this.finish(j, null, Want.Auto, pos);
  }

  /** The function finds out by itself whether it has got what it says. */
  private distrusts(p: Node, c: Callee): boolean {
    if (!this.takesUnseen(p, c) || p.c === null || c.decl.a === null || this.shared().names.of(c.decl).anyAssigned.has(p.a!.str)) return false;
    const kinds = p.c.kind === K.TUnion ? p.c.list.filter(t => !isRef(t, "null") && !isRef(t, "undefined") && t.kind !== K.Null) : [p.c];
    return kinds.length === 1 && !mentions(p.c, c.decl.targs.map(t => t.str)) && isTried(p.a!.str, c.decl.a);
  }

  private convertedFor(p: Node, c: Callee, type: Type, val: Val): Val {
    const mayLack = takesUndefined(p) && (val.type.has(TK.Undef) || val.type.kind === TK.Any);
    if (val.clo !== null || val.bigLiteral || val.type.kind === TK.Never || p.c === null || mentions(p.c, ["T", "K", "V"])) return val;
    const isConverted = converts(c.name), given = this.ts.filter(type, m => m.kind !== TK.Undef);
    if (mayLack && val.type.kind === TK.Any && given.kind === TK.Int && cuts(c.name) && c.name !== "String.lastIndexOf") return this.callLib("$placeIfGiven", [val], val.pos);
    if (mayLack && val.type.kind === TK.Any && given === this.ts.str && isConverted) return this.callLib("$textIfGiven", [val], val.pos);
    if (mayLack && given === this.ts.int && this.subtract(val.type, this.ts.undef).kind === TK.F64 && cuts(c.name) && c.name !== "String.lastIndexOf") return this.unlessMissing(val, there => this.callLib("$integerOf", [there], val.pos), () => this.nothing(val.pos));
    if (mayLack && given.kind === TK.Int && this.subtract(val.type, this.ts.undef).kind === TK.F64 && (c.name === "String.lastIndexOf" || c.name === "parseInt")) return this.unlessMissing(val, there => there, () => this.value(this.p.constant(this.ts.f64, NaN, ""), val.pos));
    if (mayLack) return val;
    if (type.isNumber() && !val.type.isNumber() && !this.isBig(val.type) && (isConverted || cuts(c.name))) return this.asNumber(val);
    const isText = type === this.ts.str && isConverted && !this.ts.isSubtype(val.type, type);
    if (isText && (this.p.words.has("/") || this.p.words.has("RegExp")) && ["startsWith", "endsWith", "includes"].includes(ownName(c.name)) && ![val.type, ...val.type.members].every(m => m.kind === TK.Union || this.isPrimitive(m))) return this.callLib("$textNotPattern", [this.value(this.coerce(val, this.ts.any), val.pos), this.value(this.string(ownName(c.name)), val.pos)], val.pos);
    return isText ? this.text(val) : val;
  }

  private asking(helper: string, p: Node, c: Callee, args: Val[]): Val {
    const pos = args[args.length - 1].pos;
    return this.callValue(this.functionValue(this.p.lookup(c.module, helper)!, null, pos), this.given([...args, this.value(this.string(p.a!.str.slice(1)), pos)]), pos);
  }

  /** lib/usual/asked.ts */
  private asAsked(p: Node, c: Callee, type: Type, val: Val): Val {
    const wanted = this.shapeOf(this.ts.nonNullish(this.ts.owned(type))), isSure = val.type.kind !== TK.Any && (!this.isUntyped || (wanted.isNumber() && val.type.isNumber()) || this.ts.isSubtype(val.type, type) || this.offersItems(val.type, wanted));
    const isPath = wanted === this.ts.str && val.clo === null && !val.type.has(TK.Undef) && [val.type, ...val.type.members].some(t => t.kind === TK.Class) && c.module.scope.has("$pathGiven");
    if (isPath) return this.asking("$pathGiven", p, c, [val]);
    if (isSure || val.bigLiteral || val.type.kind === TK.Never || p.has(F.Rest)) return val;
    const helper = wanted === this.ts.str ? "$textAsked" : wanted.kind === TK.Typed ? "$bytesAsked" : wanted.kind === TK.F64 ? "$numberAsked" : this.isBig(wanted) ? "$bigAsked" : "$wholeAsked";
    const open = this.value(this.coerce(val, this.ts.any), val.pos);
    return p.b !== null || p.has(F.Optional) ? this.callLib("$unlessMissing", [open, this.functionValue(this.p.lookup(c.module, helper)!, null, val.pos), this.value(this.string(p.a!.str.slice(1)), val.pos)], val.pos) : this.asking(helper, p, c, [open]);
  }

  /** Decides how `val` is passed for `p`. */
  private pass(p: Node, i: int, written: Val, c: Callee, at: Site, spec: Spec, out: Var[]): void {
    if (!this.p.mixesOpen) return this.passTo(p, i, written, c, at, spec, out);
    const was = this.isForLibrary;
    this.isForLibrary = c.module.isLib && !mentions(p.c, ["T", "K", "V", ...c.decl.targs.map(t => t.str)].filter(name => (at.env.get(name) ?? this.ts.any).kind !== TK.Any));
    spec.isOpen ||= written.staysOpen && c.module.isUsual;
    try {
      this.passTo(p, i, written, c, at, spec, out);
    } finally {
      this.isForLibrary = was;
    }
  }

  private passTo(p: Node, i: int, written: Val, c: Callee, at: Site, spec: Spec, out: Var[]): void {
    if (written.clo !== null && p.c === null && this.shared().heapClosures.has(p) && this.parameterType(p, i, c, at, written).kind === TK.Static) return this.pass(p, i, this.value(this.closureValue(written, null), written.pos), c, at, spec, out);
    const own = this.takesOver(p, i, c);
    let type = written.staysOpen || (written.type.kind === TK.Any && (this.distrusts(p, c) || this.takesItAsItIs(p, i, c, at, written, spec))) ? written.type : this.parameterType(p, i, c, at, written);
    const isCutting = type === this.ts.int && c.module.isLib && cuts(c.name), isOfLibrary = c.module.isLib && c.clo?.proto.creator == null && this.p.guest === null;
    const isMisfit = (m: Type): boolean => (m.isNumber() ? !type.has(TK.Int) && !type.has(TK.F64) : !this.overlaps(m, type) && !(m.kind === TK.Undef && takesUndefined(p)));
    if (isOfLibrary && written.isLoose && this.module.isUsual && type.kind !== TK.Any && written.type.members.some(isMisfit) && written.type.members.every(m => m.isNullish() || this.isPrimitive(m))) written = this.value(this.coerce(written, this.ts.any), written.pos);
    const isItem = [this.ts.nonNullish(this.ts.owned(type))].some(t => t.isNumber() || t === this.ts.str) && mentions(p.c, ["T", "K", "V", ...c.decl.targs.map(each => each.str)]) && (c.self === null || this.shapeOf(c.self.type).kind !== TK.Typed);
    const form = this.shapeOf(written.type), isOpen = form.kind === TK.Any || form.elem?.kind === TK.Any || this.isOpenRecord(form);
    if (this.p.isMixed && isOfLibrary && isOpen && written.clo === null && p.c !== null && mentions(p.c, ["T", "K", "V", ...c.decl.targs.map(each => each.str)]) && this.p.opensUp(type)) this.fail("type", written.type.toString() + " meets " + type.toString(), written.pos);
    if (isOfLibrary && c.self !== null && p.c !== null && mentions(p.c, ["T", "K", "V"]) && this.p.mayBeUntrue(form, type, this.module) && this.p.opensUp(c.self.type)) this.fail("type", written.type.toString() + " meets " + type.toString(), written.pos);
    written.isOnlyCalled = isOfLibrary && written.type.kind === TK.Static && p.c?.kind === K.TFunc && ["/array.ts", "/typed.ts", "/iterators.ts", "/collections.ts", "/object.ts"].some(file => c.module.path.endsWith(file));
    const isCalledBack = isOfLibrary && (this.isErased || (this.isUntyped && written.type.kind === TK.Any)) && written.clo === null && written.type.kind !== TK.Fn && written.type.kind !== TK.Static && written.type.kind !== TK.Never && !type.has(TK.Null) && this.ts.nonNullish(this.ts.owned(type)).kind === TK.Fn && !LENIENT.includes(ownName(c.name));
    if (isCalledBack) written = this.callLib("$mustBeCallback", [this.value(this.coerce(written, this.ts.any), written.pos), this.value(this.string(complaintAbout(c.name, c.self !== null && this.isTypedList(c.self.type))), written.pos), this.value(this.boolean(p.b !== null || p.has(F.Optional)), written.pos)], written.pos);
    if (isOfLibrary && this.module.seesMore && p.a!.str.startsWith("$")) written = this.asAsked(p, c, type, written);
    const taken = isOfLibrary && this.module.seesMore && !isItem ? this.asTaken(written, this.ts.owned(type), takesUndefined(p), isCutting && c.name !== "String.lastIndexOf") : written;
    const given = c.module.isLib && this.module.isUsual && this.p.guest === null ? this.convertedFor(p, c, type, taken) : taken;
    const mayBeCut = this.ts.nonNullish(type) === this.ts.int && c.module.isLib && (c.name.startsWith("DataView") || c.name.endsWith("Array.new") || c.name.endsWith(".set")), isPlace = mayBeCut && this.mayHaveFraction(given);
    const isCutLater = mayBeCut && given.type.kind === TK.F64 && !given.type.isRaw && this.module.isUsual && this.p.guest === null && this.ts.guesses!.stage === Stage.Look;
    const isCut = given.type.kind === TK.F64 && !given.type.isRaw && (isCutting || isPlace) && this.p.isPlain(this.module);
    const isUsedUp = own && c.module.isLib && !c.decl.has(F.Declare) && type.kind === TK.Array && given.type.cls?.isPlaced === true;
    const isFree = given.told !== null && (this.areLiterals(given.told) || given.unseen !== null) && this.takesUnseen(p, c) && !this.shared().names.of(c.decl).anyAssigned.has(p.a!.str);
    const isMeant = given.told !== null && !isFree && !this.ts.isSubtype(given.type, type) && this.ts.isSubtype(given.told, type);
    const isCount = !isCut && given.type.kind === TK.F64 && c.module.isLib && this.module.isUsual && this.ts.guesses!.stage !== Stage.Look && type.has(TK.Int) && !type.has(TK.F64) && p.c !== null && mentions(p.c, INTEGERS);
    const val = c.name === "parseInt" && given.type.kind === TK.F64 && this.p.isPlain(this.module) ? this.arithmetic(B.Or, given, this.value(this.number(0), given.pos), given.pos) : isCut ? this.callLib(c.name === "String.lastIndexOf" ? "$lastPlaceOf" : "$integerOf", [given], given.pos) : isCutLater ? this.countedAs("cut", given) : isCount ? this.arithmetic(B.Add, this.value(this.number(0), given.pos), given, given.pos) : isUsedUp ? this.sliceOf(given) : isMeant ? this.asMeant(given, type) : given;
    const isTied = p.c?.kind === K.TInter && val.type.kind === TK.Union && mentions(p.c, c.decl.targs.map(each => each.str));
    const isVague = (type.kind === TK.Any || ((isTied || isRef(p.c, "never")) && c.module.isUsual)) && p.a!.kind === K.Ident && !this.shared().names.of(c.decl).anyAssigned.has(p.a!.str) && !val.bigLiteral && !(this.p.isUntyped && (this.p.isPassing(val.type) || this.p.isOfNode(c.module) || (c.module.isLib && this.p.words.has("plain()")))) && !(this.p.isMixed && [val.type, ...val.type.members].some(m => m.cls?.isPlaced === true || m.isView())) && this.ts.guesses?.literal.has(keyOf(c.module.path, c.decl.pos, 0)) !== true;
    spec.isVague ||= isVague && c.module.isOrdinary && val.type.kind !== TK.Any;
    const isReplaced = c.module.isUsual && this.p.guest === null && p.a!.kind === K.Ident && this.shapeOf(type).kind === TK.Array && this.shared().names.of(c.decl).anyAssigned.has(p.a!.str);
    if (c.module.isOrdinary && val.clo === null && (isVague || (!isReplaced && this.onlyResembles(val.type, type, this.takesUnseen(p, c))))) type = isVague ? this.ts.widen(this.ts.owned(val.type)) : p.has(F.Rest) ? this.p.placed(this.ts.owned(val.type), true) : this.ts.owned(val.type);
    const inside = c.module.isOrdinary && !own && type.cls?.isPlaced === true ? type.cls!.fields[0].type : null;
    if (inside !== null && this.isLent(val) && this.shapeOf(val.type) === inside && !(this.p.isMixed && (this.isErased || this.p.withAnything(inside) === inside)) && this.p.mayBeLent(p, c.module)) {
      type = inside;
      spec.lent.push(keyOf(c.module.path, p.pos, 0));
    }
    if (this.p.guest !== null && c.module.isLib && c.module.seesMore && !own && val.type.kind === TK.Any && type.has(TK.Fn)) type = val.type;
    const isPrim = c.decl.has(F.Declare);
    const isKey = val.clo !== null && type.kind === TK.Any && c.module.isLib && this.module.isUsual && c.cls?.decl?.targs.some(t => isRef(p.c, t.str)) === true;
    const crosses = isKey || (this.p.guest !== null && p.c !== null && type.has(TK.Any));
    if (c.module.isLib && !this.module.isLib) this.p.guest?.passes(c.name, val.type.member(TK.Fn), val.clo?.proto.node ?? null);
    const isGivenUp = this.p.isUntyped && type.kind === TK.Any && this.shared().names.of(c.decl).anyAssigned.has(p.a!.str);
    if (val.clo !== null && !own && !isPrim && !crosses && !isGivenUp && !(c.module.isLib && isRef(p.c, "K") && (type.has(TK.Fn) || type.kind === TK.Any)) && !this.shared().heapClosures.has(p) && !(type.has(TK.Fn) && this.comesAgain(val.clo.proto))) {
      const s = new ParamSpec(Mode.Clo, type.member(TK.Fn) ?? val.ctx ?? this.staticFunction(), false);
      s.proto = val.clo.proto;
      spec.params.push(s);
      this.pushSlots(val.clo, out, val.pos);
      return;
    }
    if (val.type.kind === TK.Static && val.clo === null && !crosses && !(this.isClassName(val.type) && (c.module.isLib || own || this.shared().names.of(c.decl).anyAssigned.has(p.a!.str)))) {
      spec.params.push(new ParamSpec(Mode.Static, val.type, false));
      return;
    }
    if (takesUndefined(p) && (val.type.has(TK.Undef) || val.type.kind === TK.Any)) type = this.ts.union2(type, this.ts.undef);
    else if (p.has(F.ParamProp) && p.has(F.Optional)) type = this.ts.union2(type, this.ts.undef);
    if (p.has(F.ParamProp) && c.module.isUsual) type = this.ts.union2(type, this.p.lapsesAt(c.module, p.pos, 1, type));
    if (type.kind === TK.Int && val.type.has(TK.F64) && this.calling !== null && this.ways.get(this.calling) === null && this.takesUnseen(p, c)) type = this.ts.f64;
    if (this.takesUnseen(p, c) && type.kind !== TK.Never) type = this.ts.union2(type, val.type.kind === TK.Any && this.p.keepsPlain && (this.isPrimitive(type) || (this.isErased && this.ts.nonNullish(type).isCell())) ? this.ts.union2(this.ts.undef, this.ts.nonNullish(type).isNumber() ? this.ts.never : this.ts.nul) : this.ts.filter(val.type, m => m.isNullish()));
    if (this.takesUnseen(p, c) && val.type.kind === TK.Any && (!this.p.isUntyped || this.p.isMixed) && ((type.kind >= TK.Str && this.isWatched()) || (!this.ts.guesses!.isTimid && this.ts.nonNullish(type).kind !== TK.Never && [type, ...type.members].every(m => m.kind === TK.Union || m.kind === TK.Str || m.kind === TK.Bool || m.kind === TK.Class || m.isNullish())))) type = this.ts.union([type, this.ts.undef, this.ts.nul]);
    const isOther = val.told !== null ? this.areLiterals(val.told) && this.areLiterals(type) && this.isUntrue(val.type, type) : val.isLoose && val.clo === null && !val.bigLiteral && this.isPrimitive(val.type) && !this.overlaps(val.type, type);
    if (isOther && this.takesUnseen(p, c) && !this.shared().names.of(c.decl).anyAssigned.has(p.a!.str)) (type = this.ts.union2(this.ts.widen(val.type), this.ts.filter(type, m => m.isNullish()))), (spec.isLiedTo = true);
    if (val.clo === null && this.takesAnything(p, c) && this.canStayOpen(type) && this.isMoreThan(val.type, type)) (type = this.ts.widen(val.type)), (this.ts.guesses!.isBold = true);
    if (val.type.kind === TK.Any && this.module.isLib && this.takesUnseen(p, c) && this.ts.nonNullish(type).kind === TK.Class && !this.shared().names.of(c.decl).anyAssigned.has(p.a!.str)) {
      const error = this.p.classOf(this.p.lib("Error"), []);
      if (this.ts.nonNullish(type).cls!.extendsClass(error.cls!)) type = this.p.throwsOthers() ? val.type : this.ts.union2(error, this.ts.filter(type, m => m.isNullish()));
    }
    if (type.kind === TK.Iface && !val.type.isCell()) type = this.ts.owned(val.type);
    if (!isPrim && c.module.path !== this.p.libDir + "/guest/host.ts" && this.provesMore(val.type, type)) type = val.type;
    if (!own && c.module.seesMore && val.type.kind === TK.Fn && type.has(TK.Fn) && !this.shared().names.of(c.decl).anyAssigned.has(p.a!.str)) type = val.type;
    if (!own) type = this.ts.borrowed(type);
    const declared = type;
    type = this.ts.upgraded(declared, own ? val.type : this.ts.borrowed(val.type));
    spec.hides ||= type !== declared || (c.decl.targs.length > 0 && this.ts.plain(type) !== type);
    spec.params.push(new ParamSpec(Mode.Value, type, own && !this.ts.isCopy(type)));
    spec.params[spec.params.length - 1].isRemote = ((c.module.isUsual && val.type.kind === TK.Any) || (val.unseen !== null ? val.isRemote : this.p.missed.has(val.type) && val.type.members.every(m => m.isNullish() || m.isCell()))) && !c.module.isLib;
    spec.params[spec.params.length - 1].isClaimed = (val.type.kind === TK.Any || val.isClaimed) && type.kind === TK.Union && c.module.isUsual && this.p.guest === null;
    spec.params[spec.params.length - 1].isSure = val.isSure && !c.module.isLib;
    spec.params[spec.params.length - 1].isNaN = val.isNaN && val.unseen !== null;
    try {
      const v = this.coerce(val, type);
      if (!type.isUnit() || isPrim) out.push(v);
    } catch (e) {
      if (e instanceof Failure && c.clo !== null && p.c !== null) this.p.misfits.set(e.diag, [c.module, p.c]);
      throw e;
    }
  }

  private passSelf(c: Callee, spec: Spec, out: Var[]): void {
    const self = c.self;
    if (self === null) return;
    if (self.type.kind === TK.Static) return void (spec.thisType = self.type);
    const declared = c.decl.list.find(p => p.a!.kind === K.This);
    const shape = this.shapeOf(self.type);
    let type: Type;
    if (c.cls?.isForeign === true && this.p.constructorOf(c.cls) === c.decl) {
      type = this.ts.any;
    } else if (c.decl.has(F.Ctor)) {
      type = c.cls!.isValue ? self.type : c.cls!.type!;
    } else if (shape.kind === TK.Class) {
      type = shape.cls!.extendsClass(c.cls!) ? c.cls!.type! : shape;
    } else if (declared !== undefined && isRef(declared.c, "Own")) {
      type = shape;
      spec.thisOwn = !this.ts.isCopy(type);
    } else if (declared !== undefined && isRef(declared.c, "Pinned")) {
      type = this.ts.pinned(shape);
    } else if (self.type.kind === TK.Slice && self.type.lasts) {
      type = self.type;
    } else {
      type = this.ts.borrowed(shape.kind === TK.Str || shape.kind === TK.Int ? this.ts.usual(this.ts.widen(shape)) : shape);
    }
    spec.thisType = type;
    spec.hides ||= this.ts.plain(type) !== type;
    out.push(this.coerce(self, type));
  }

  invoke(c: Callee, args: Arg[], targs: Node[], expected: Type | null, pos: i32): Val {
    const generic = c.makes !== null || c.decl.targs.length === 0 ? [] : c.decl.targs.slice();
    const inf = new Inference(targs.length > 0 ? [] : generic, c.module, c.env);
    inf.pos = pos;
    if (expected !== null && c.decl.b !== null && inf.tparams.length > 0 && !this.isErased) this.unify(inf, c.decl.b, expected, true, false);
    let callee = c;
    if (targs.length > 0) {
      const env = this.p.bindTypeParams(
        c.decl,
        targs.map(t => this.p.resolve(t, this.site)),
        c.module,
        c.env,
      );
      callee = new Callee(c.decl, c.module, c.cls, env, c.name);
      callee.self = c.self;
      callee.receiver = c.receiver;
      callee.clo = c.clo;
      callee.target = c.target;
      return this.invoke2(callee, args, new Inference([], c.module, env), pos);
    }
    return this.invoke2(callee, args, inf, pos);
  }

  /** The list that it wants in the place of what may be anything. A list of another kind gets an instance of its own. */
  private listFor(c: Callee, a: Arg, i: int, env: TypeEnv): Type | null {
    const p = parametersOf(c.decl).at(i);
    if (a.val!.type.kind !== TK.Any || a.spreads || a.val!.staysOpen || p?.c == null || p!.has(F.Rest | F.ParamProp) || isRef(p!.c, "Iterable") || isRef(p!.c, "ArrayLike") || this.shared().names.of(c.decl).anyAssigned.has(p!.a!.str) || mentions(p!.c, c.decl.targs.map(t => t.str))) return null;
    const t = this.ts.nonNullish(this.ts.owned(this.p.resolve(p!.c!, new Site(c.module, env, c.cls)))), isList = (m: Type): boolean => (m.kind === TK.Array && m.elem!.kind !== TK.Any) || m.cls?.isTuple === true;
    return t.kind !== TK.Never && (this.p.isMixed || this.ts.fitsAny(t)) && (t.kind === TK.Union ? t.members : [t]).every(m => isList(this.p.inside(m))) ? t : null;
  }

  abstract byKindOfList(val: Val, wanted: Type, mayLack: boolean, each: (made: Val) => Val): Val;

  /** JavaScript's own functions may make something of an argument more, and pass one more. */
  private mustTake(c: Callee, args: Arg[], pos: i32): void {
    const params = parametersOf(c.decl);
    const hasRest = params.some(p => p.has(F.Rest)), isStep = c.cls !== null && (c.name.endsWith(".next") || c.name.endsWith(".return"));
    if (!this.module.isLib && !c.isTrial && !hasRest && !(this.module.isUsual && (c.module.isUsual || (c.clo !== null && (!c.module.isLib || c.name === "parseFloat" || this.p.isOfNode(this.module))))) && args.length > Math.max(params.length, c.ctx?.params.length ?? 0) && !(this.isUntyped && c.self !== null && isContentWith(ownerName(c.name), ownName(c.name), params.length))) this.fail("arity", "This is an argument too many", pos);
    if (this.module.isLib && !this.isDirecting && this.module.origin === null && (!c.module.isLib || c.name.endsWith("$value")) && (hasRest ? args.at(-1)?.spreads !== true : params.length > args.length && !isStep) && !(c.cls !== null && this.p.hasMore(c.cls))) {
      this.p.fail("arity", "The library does not pass all that this function takes", c.module, c.decl.pos);
    }
    for (let i = 0; i < args.length && i < params.length; i++) {
      if (isRef(params[i].c, "Definite") && args[i].val!.type.has(TK.Undef) && !(cuts(c.name) && this.module.isUsual && this.p.guest === null)) this.fail("type", "This cannot be undefined", pos);
    }
  }

  invoke2(c: Callee, args: Arg[], inf: Inference, pos: i32): Val {
    const ownsSelf = c.decl.list.some(p => p.a!.kind === K.This && isRef(p.c, "Own"));
    if (c.self !== null && args.length > 0) c.self = ownsSelf ? this.seize(c.self) : this.settle(this.lend(c.self));
    const receiver = c.clo !== null && this.takesReceiver(c.clo.proto) ? this.settle(this.lend(this.receiverFor(c.clo.proto, c.isTrial ? this.value(this.temp(this.ts.any), pos) : (c.receiver ?? this.nothing(pos))))) : null;
    for (const p of this.isUntyped && c.module.isLib && OF_LANGUAGE.includes(ownerName(c.name)) && !args.some(a => a.spreads) ? parametersOf(c.decl).slice(args.length) : []) {
      if (p.b !== null || p.has(F.Optional | F.Rest) || !c.decl.targs.some(t => t.a === null && isRef(p.c, t.str))) break;
      args.push(new Arg(null, this.value(this.coerce(this.nothing(pos), this.ts.any), pos)));
    }
    const env = this.evaluate(c, args, inf, pos);
    if (this.dead) return this.value(this.singleton(this.ts.never), pos);
    if (this.p.isMixed && this.module.isUsual && c.module.isUsual && copies(c.decl).some(i => this.p.isOwnClass((i < 0 ? c.self : args.at(i)?.val)?.type.cls ?? null))) this.ts.guesses!.isUnreliable = true;
    const sum = c.module.isLib && c.name.includes(".reduce") ? env.names.get("U") : undefined;
    if (sum !== undefined && this.p.lapsesAt(this.module, pos, 5, sum!).kind !== TK.Never) env.names.set("U", this.ts.union2(sum!, this.ts.undef)), this.p.missed.add(env.names.get("U")!);
    const asked = this.p.isUntyped && c.module.isLib && c.makes === null && !c.isTrial ? args.findIndex((a, i) => a.val!.type.kind === TK.Any && !a.spreads && this.isAskedAbout(c.decl, i)) : -1;
    if (asked >= 0) {
      const given = args.map(a => (a.val!.clo !== null ? a : a.having(this.settle(this.lend(a.val!)))));
      return this.byWhatItIs(given[asked].val!, made => this.invoke2(c, given.map((a, i) => a.having(i === asked ? made : a.val!)), new Inference(inf.tparams.slice(), inf.module, inf.parent), pos));
    }
    const lists = (!this.p.isUntyped || (this.p.isMixed && !this.isWatched())) && this.p.guest === null && c.module.isUsual && c.module.isOrdinary && c.makes === null && !c.isTrial ? args.map((a, i) => this.listFor(c, a, i, env)) : [], open = lists.findIndex(t => t !== null);
    if (open >= 0) {
      const given = args.map(a => (a.val!.clo !== null ? a : a.having(this.settle(this.lend(a.val!))))), call = this.calling;
      return this.byKindOfList(given[open].val!, lists[open]!, parametersOf(c.decl)[open].a!.kind === K.Ident || parametersOf(c.decl)[open].b !== null, made => ((this.calling = call), this.invoke2(c, given.map((a, i) => a.having(i === open ? made : a.val!)), new Inference(inf.tparams.slice(), inf.module, inf.parent), pos)));
    }
    const plain = this.p.mixesOpen && c.module.isUsual && !c.module.isLoose && c.makes === null && !c.isTrial && !c.decl.has(F.Ctor) && !args.some(a => a.spreads) ? args.map((a, i) => this.plainFor(c, a, i, env)) : [];
    if (plain.some(t => t !== null)) {
      const call = this.calling;
      return this.byPlainTypes(args.map(a => (a.val!.clo !== null ? a : a.having(this.settle(this.lend(a.val!))))), plain, pos, given => ((this.calling = call), this.invoke2(c, given, new Inference(inf.tparams.slice(), inf.module, inf.parent), pos)));
    }
    this.mustTake(c, args, pos);
    if (this.p.isForGuests(c.name, c.module, this.fn)) this.fail("trusted", "Only a guest tells of this", pos);
    for (const t of c.decl.targs) {
      if (isRef(t.a, "Function") && env.get(t.str)!.kind !== TK.Fn) this.fail("type", env.get(t.str)!.toString() + " is not a function", pos);
      if (isRef(t.a, "Vector") && env.get(t.str)!.kind !== TK.Simd) this.fail("type", env.get(t.str)!.toString() + " is not a vector", pos);
      if (isRef(t.a, "Zero") && !this.isFilledAtOnce() && !this.hasZero(env.get(t.str)!)) this.fail("type", "Zero is no " + env.get(t.str)!.toString(), pos);
      if (c.module.isLib && ["widened", "widenedWith", "nearby"].includes(c.name) && this.ts.holdsCpu(env.get(t.str)!)) this.fail("trusted", "Only a test of the processor makes a Cpu", pos);
      if (isRef(t.a, "Blank") && !this.isBlank(env.get(t.str)!)) this.fail("policy", "Zero is no " + env.get(t.str)!.toString(), pos);
      if ((isRef(t.a, "Copy") || isRef(t.a, "Zero")) && !this.ts.isCopy(env.get(t.str)!)) {
        this.p.blame(env.get(t.str)!);
        this.failLater("copy", "This would copy a " + env.get(t.str)!.toString() + ", which has one owner", pos);
      }
    }
    const at = new Site(c.module, env, c.cls);
    if (c.target !== null) return this.callForeign(c, args, at, pos);
    const spec = new Spec(c.decl, c.module, env, c.cls, c.name);
    const out: Var[] = [];
    let made: Val | null = null;
    if (c.makes !== null) {
      const isHidden = (p: Node, i: int): boolean => {
        const declared = i < args.length && this.ts.isSecret(args[i].val!.type) ? this.parameterType(p, i, c, at, args[i].val!) : null;
        return declared !== null && this.ts.upgraded(declared, args[i].val!.type) !== declared;
      };
      made = this.makeObject(c.makes, args, parametersOf(c.decl).some(isHidden), pos);
      c.self = made;
    }
    const callsBack = c.clo === null || c.isTrial ? undefined : this.p.guest?.literals.get(c.clo.proto.node);
    const on = callsBack === undefined ? null : this.toPass(callsBack, c.receiver, pos);
    if (on !== null) this.passReceiver(on, pos);
    this.passSelf(c, spec, out);
    const isForAll = this.p.isOfNode(c.module) && c.decl.end - c.decl.pos > 240, isPlain = (v: Val): boolean => v.clo === null && ((v.type.kind <= TK.Str && v.type.kind !== TK.Never) || this.isRecord(v.type));
    if (receiver !== null) spec.thisType = receiver.clo !== null || (isForAll && this.isRecord(receiver.type)) ? this.ts.any : this.ts.borrowed(receiver.type);
    if (receiver !== null && !spec.thisType!.isUnit() && spec.thisType!.kind !== TK.Static) out.push(this.coerce(receiver, spec.thisType!));
    if (c.clo !== null) {
      spec.proto = c.clo.proto;
      this.pushSlots(c.clo, out, pos);
      if (c.ctx !== null && c.ctx.ret!.kind === TK.Any) c.clo.proto.infersResult = true;
      if (c.ctx !== null && ((!c.clo.proto.infersResult && (c.decl.b === null || this.p.passing.givesNothing(c.ctx))) || args.some(a => a.val!.staysOpen))) spec.result = c.ctx.ret;
      spec.passesAs = c.ctx;
      if (c.ctx !== null && c.decl.b !== null && this.module.isLib && c.module.isUsual && this.p.guest === null && this.p.missed.has(c.ctx.ret!) && !c.decl.has(F.Async | F.Star) && this.ts.isSubtype(this.p.resolve(c.decl.b!, new Site(c.module, c.clo.proto.env, c.clo.proto.thisClass)), c.ctx.ret!)) spec.result = c.ctx.ret;
      if (this.p.givingAny.has(c.decl)) spec.result = this.ts.any;
    }
    const params = parametersOf(c.decl);
    if (c.module.isUsual && this.shared().names.of(c.decl).used.includes(COUNT) && !c.decl.has(F.Arrow) && !args.some(a => a.spreads)) spec.count = args.length;
    let eager = c.clo !== null && c.clo.proto.scope !== this.shared().globalNames;
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      if (p.has(F.Rest)) {
        this.pass(p, i, this.restArgument(p, args, i, at, pos, c), c, at, spec, out);
      } else if (isForAll && p.c === null && (i >= args.length || (!args[i].spreads && isPlain(args[i].val!)))) {
        this.pass(p, i, this.value(this.coerce(args.at(i)?.val ?? this.nothing(pos), this.ts.any), pos), c, at, spec, out);
      } else if (i < args.length && isRef(p.c, "Definite") && cuts(c.name) && args[i].val!.type.kind === TK.Undef) {
        this.pass(p, i, this.value(this.number(0), pos), c, at, spec, out);
      } else if (i < args.length && !(args[i].val!.type.kind === TK.Undef && args[i].val!.clo === null && (p.b !== null || p.has(F.Optional)))) {
        if (args[i].spreads) this.fail("unsupported", "Spread needs a rest parameter", pos);
        this.pass(p, i, args[i].val!, c, at, spec, out);
        eager ||= args[i].val!.clo !== null;
      } else if (p.b !== null || p.has(F.Optional)) {
        spec.params.push(new ParamSpec(Mode.Omitted, this.ts.undef, false));
      } else if (this.parameterType(p, i, c, at, this.nothing(pos)).kind === TK.Undef || (this.p.isUntyped && (c.module.isUsual || (c.clo !== null && (this.module.isUsual || this.p.mixesOpen)))) || (this.module.isUsual && this.takesUnseen(p, c))) {
        this.pass(p, i, this.nothing(pos), c, at, spec, out);
      } else if (this.isUntyped && c.module.isLib && OF_LANGUAGE.includes(ownerName(c.name)) && ownName(c.name) !== "splice" && ownName(c.name) !== "toSpliced" && !c.name.includes("$call")) {
        this.pass(p, i, this.value(this.coerce(this.nothing(pos), this.ts.any), pos), c, at, spec, out);
      } else {
        this.fail("arity", "An argument for '" + p.a!.str + "' is missing", pos);
      }
    }
    if (c.decl.has(F.Declare) && c.module.isLib) return this.primitive(c, out, spec, at, pos);
    this.callPos = pos;
    spec.hides ||= eager && this.ts.hasSecrets;
    spec.mayLapse = (this.module.isUsual || this.isDirecting || this.module.path.endsWith("/usual/dynamic.ts")) && c.module.isUsual && this.p.guest === null && c.ctx === null && !c.isTrial && made === null && !c.decl.has(F.Async | F.Star);
    spec.isTested = this.module.isLib && c.module.isUsual && this.p.guest === null && c.ctx?.ret?.kind === TK.Any && ["test", "keep"].includes(this.calling?.a?.str ?? "") && spec.result === null && !c.decl.has(F.Async | F.Star);
    spec.mayLapse ||= spec.isTested;
    spec.isLooked = spec.mayLapse && (this.isTaught || this.isErased || !this.module.isUsual || this.fn.name.startsWith(INVOKES) || (this.looked !== null && this.looked === this.calling && this.looked.pos === pos));
    const astray = spec.mayLapse && this.calling?.pos === pos && c.decl.has(GIVES_NAN | GIVES_STRAY) && !this.p.lowering.some(f => f.pos === c.decl.pos && f.module === c.module) ? this.reckonings.get(this.calling!) : undefined;
    spec.isSpare = spec.mayLapse && this.calling?.pos === pos && this.ways.get(this.calling!) === null;
    spec.isReckoned = astray !== undefined && !spec.isSpare;
    if (spec.isOpen && spec.result === null && this.p.isDoubtedAt(c.module, c.decl, IF_OPEN)) spec.result = this.ts.any;
    const fn = (this.directed = this.instance(spec));
    if (spec.isVague) this.p.vague.set(fn, keyOf(c.module.path, c.decl.pos, 0));
    if (this.shared().tentative > 0 && c.module.isLib) this.tryNow(fn);
    else if (eager || fn.hides || fn.ret === null) this.lowerNow(fn);
    if (fn.ret === null && (this.p.hints?.askForResult(c.module, c.decl) === true || !c.module.seesMore)) this.fail("infer", "'" + c.name + "' is recursive, so it needs a return type", pos);
    const ret = fn.ret ?? this.assumedOf(fn);
    const ins = this.emit(Op.Call, pos);
    ins.fn = fn;
    ins.args = out;
    if (this.isForLibrary && this.isErased) this.p.passing.excused.add(ins);
    if (made !== null) return made;
    this.noteFate(ins, c.ctx === null || c.clo!.proto.infersResult ? ret : c.ctx.ret!);
    const result = this.lax(this.result(ret, pos), c.ctx !== null && this.module.isUsual && this.p.passing.givesNothing(c.ctx) ? this.roomInResult(c.ctx) : fn.lapses);
    if (fn.isReckoned && result.unseen !== null) return this.rarely(astray!, true, miss => this.unlessAstray(result, miss));
    result.isRemote = result.unseen === null || this.p.lapsesAt(c.module, c.decl.pos, 7, this.ts.never).kind === TK.Never;
    if (this.isTaught || (result.unseen !== null && this.p.lapsesAt(c.module, c.decl.pos, 6, this.ts.never).kind !== TK.Never)) this.surely(result);
    if (c.ctx === null || c.ctx.ret === ret || c.clo!.proto.infersResult) return result;
    if (c.ctx.ret!.kind === TK.Undef) return this.nothing(pos);
    if (c.ctx.ret === this.ts.f64 && this.module.isLib && c.module.isUsual && this.p.guest === null && this.calling?.a?.str === "order") return this.asOrder(result);
    const isCounted = this.p.guest !== null || ["order", "strictly"].some(name => this.module.src.startsWith(name, pos)) || (["TypedArray", "$View", "Buffer"].some(name => this.fn.name.startsWith(name)) && !this.fn.name.includes(".reduce"));
    if (c.ctx.ret === this.ts.f64 && this.module.isLib && isCounted) return this.counted(result);
    return this.fresh(this.coerce(result, this.ts.upgraded(c.ctx.ret!, result.type)), pos);
  }

  abstract notCallable(made: Val, call: Node | null, pos: i32): Val;
  abstract byWhatItIs(val: Val, each: (made: Val) => Val): Val;

  private isAskedAbout(f: Node, i: int): boolean {
    const p = parametersOf(f).at(i), known = this.shared().asked;
    if (p === undefined || p.has(F.Rest) || f.a === null || isRef(p.c, "unknown")) return false;
    if (!known.has(p)) known.set(p, asksAbout(f, p.a!.str));
    return known.get(p)!;
  }

  /** What has failed fails each time. */
  private tryNow(fn: Fn): void {
    if (fn.diag !== null && this.p.isUntyped) throw new Failure(fn.diag);
    try {
      this.lowerNow(fn);
    } catch (e) {
      if (e instanceof Failure && this.p.isUntyped) (fn.diag = e.diag), (fn.state = FnState.Done);
      throw e;
    }
  }

  private noteFate(call: Ins, result: Type): void {
    const n = this.calling;
    const mayBeNothing = result.kind === TK.Undef || (call.op !== Op.Call && (result.kind === TK.Any || result.has(TK.Undef)));
    if (!mayBeNothing || n === null || n.pos !== call.pos || n.has(F.Ignored)) return;
    call.isPassedOn = n.has(F.Returned) || (this.lowered !== null && isOnlyReturned(n, this.lowered));
    call.isLooked = !call.isPassedOn;
  }

  private assumedOf(fn: Fn): Type {
    fn.leaners.push(...this.p.lowering.slice(this.p.lowering.lastIndexOf(fn)));
    return (fn.assumed ??= this.ts.never);
  }

  private hasZero(t: Type): boolean {
    if (t.kind === TK.Int) return t.lo <= 0 && t.hi >= 0;
    return t.isNumber() || t.isRaw || t.isWord64() || t === this.ts.bool || (t.isBoxed() && t.has(TK.Empty));
  }

  private isBlank(t: Type): boolean {
    if (t.kind !== TK.Struct) return this.hasZero(t);
    this.ts.resolve(t.cls!);
    return t.cls!.fields.every(f => this.isBlank(f.type));
  }

  private isFilledAtOnce(): boolean {
    return this.module.isLib && (this.fn.name === "fixed" || this.fn.name === "fixedOf");
  }

  /** The value of the call that was just emitted. */
  result(type: Type, pos: i32): Val {
    if (type.kind === TK.Never) {
      this.cur.last().impossible = true;
      this.emit(Op.Trap, pos).impossible = true;
      this.die();
    }
    if (type.isUnit()) return this.value(this.singleton(type), pos);
    const v = this.temp(type);
    this.cur.last().dst = v;
    return this.fresh(v, pos);
  }

  /** What the registers get for a parameter that is not a plain number. `@` stands for the operand. */
  private registersFor(kind: Node, at: Site): string | null {
    const number = (i: int): number => (i < kind.targs.length ? this.p.resolve(kind.targs[i], at).lo : 0);
    if (kind.str === "Bits") return "(@&" + number(0) + "|" + number(1) + ")";
    if (kind.str === "Rows") return "ROWS(@," + number(1) + ")";
    if (kind.str === "Struct") return "STRUCT(@," + number(1) + ")";
    if (kind.str === "Path" || kind.str === "Strings") return "@.p";
    return ["Uint8Array", "Counted", "Cell", "Part"].includes(kind.str) ? kind.str.toUpperCase() + "(@)" : null;
  }

  private rehearsed(c: Callee, out: Var[], pos: i32): Val | null {
    const name = "$rehearsed_" + c.name.replace("$", "");
    return this.module.isLib && this.module.path.includes("/node-fs") && this.p.offers(name) ? this.callLib(name, out.map(v => this.value(v, pos)), pos) : null;
  }

  private systemCall(c: Callee, out: Var[], at: Site, pos: i32): Val {
    if (!c.module.trusted || (c.name.startsWith("$") && !this.module.trusted)) this.fail("trusted", "Only the nucleus may use '" + c.name + "'", pos);
    const operands: Var[] = [];
    let text = "SYS(" + this.p.resolve(c.decl.b!.targs[0], at).lo;
    let most: Val | null = null;
    for (let i = 0; i < out.length; i++) {
      let kind = c.decl.list[i].c!;
      if (isRef(kind, "Writes")) kind = kind.targs[0];
      const alias = this.p.lookup(c.module, kind.str);
      if (alias !== null && isRef(alias.node.a, "Struct")) kind = alias.node.a!;
      const given = this.value(out[i], pos);
      if (kind.str === "Path" || kind.str === "Strings") operands.push(this.rvalue(this.callLib("$of" + kind.str, [given], pos)));
      else operands.push(kind.str !== "Descriptor" ? out[i] : this.rvalue(this.at(this.fieldPlace(this.aggregate(given), this.shapeOf(given.type).cls!.field("number")!), pos)));
      if (kind.str === "Struct") this.callLib("$needs", [given, this.value(this.singleton(this.p.resolve(kind.targs[1], at)), pos)], pos);
      if (kind.str === "Uint8Array") most ??= this.value(this.length(given, pos), pos);
      const registers = this.registersFor(kind, at);
      if (registers === null && operands[i].type.kind !== TK.Int && !operands[i].type.isWord64()) this.fail("type", "The kernel cannot take this", pos);
      text += "," + (registers ?? "@");
    }
    const type = this.p.resolve(c.decl.b!, at);
    const opens = this.ts.isLinear(type);
    const ins = this.emit(Op.Prim, pos);
    const parts = text.split("PART(@)").length - 1;
    ins.name = text.replace(",PART(@)".repeat(parts), parts === 0 ? "" : ",((Sl[]){" + "@,".repeat(parts) + "})," + parts) + (opens ? ")!" : ")");
    ins.args = operands;
    ins.cases = c.decl.list.map((p): number => (isRef(p.c, "Writes") ? 1 : 0));
    ins.signature = new Signature(ins, ins.args.map(v => v.type), opens ? this.ts.i32 : type);
    const result = this.result(opens ? this.ts.i32 : type, pos);
    const owned = opens ? this.callLib("$opened", [result], pos) : null;
    if (owned !== null) return this.callLib("$hasOwner", [], pos), owned;
    return most === null ? result : this.arithmetic(B.Min, result, most, pos);
  }

  private primitive(c: Callee, out: Own<Var[]>, spec: Spec, at: Site, pos: i32): Val {
    if (!c.module.trusted) this.fail("trusted", "Only the nucleus may declare '" + c.name + "'", pos);
    if (c.ctx !== null && c.name.startsWith("$")) this.fail("trusted", "This is not a function that can be passed on", pos);
    if (isRef(c.decl.b, "Call")) return this.rehearsed(c, out, pos) ?? this.systemCall(c, out, at, pos);
    const isInstruction = c.module.path === this.p.libDir + "/simd.ts";
    if (!this.module.trusted && (!isInstruction || c.name.startsWith("$"))) this.fail("trusted", "Only the nucleus may use '" + c.name + "'", pos);
    if (out.length !== c.decl.list.length) this.fail("type", "This is no value that can be kept", pos);
    if (["$vecPush", "$vecInsert", "$vecPut"].includes(c.name)) this.noteNothing(this.shapeOf(out[0].type), [out[out.length - 1]], pos);
    if (c.name === "$vecAppendCopies") this.noteNothing(this.shapeOf(out[0].type), out.slice(1), pos);
    if (c.name === "$vecInsertAll" && this.tellsHoles(this.shapeOf(out[0].type))) this.noteNothing(this.shapeOf(out[0].type), [this.rvalue(this.lend(this.fresh(out[2], pos))), this.number(0), this.number(2147483647)], pos);
    const ins = this.emit(Op.Prim, pos);
    ins.name = isInstruction ? "v_" + c.name.replace("$", "") : c.name.slice(1);
    ins.args = out;
    for (let i = 0; i < c.decl.list.length; i++) if (isRef(c.decl.list[i].c, "Const")) ins.immediates |= 1 << i;
    if (c.decl.targs.length > 0) ins.ty = at.env.get(c.decl.targs[0].str);
    if (ins.name === "seal" || ins.name === "open") this.mustBeSendable(ins.ty!, pos);
    if ((ins.name === "addressHash" || ins.name === "hashOfKey") && ins.ty!.kind === TK.Union && ins.ty!.rep === Rep.Tagged) this.fail("identity", ins.ty!.toString() + " takes more than a word, and cannot be a key", pos);
    if (ins.name === "asWord" && (![TK.Fn, TK.Class, TK.Iface, TK.Any].includes(ins.ty!.kind) || ins.ty!.cls?.isValue === true)) this.fail("identity", ins.ty!.toString() + " is no address", pos);
    if (ins.name.endsWith("Now") && !isAtomic(ins)) this.fail("atomic", "This cannot be done at once to a " + ins.ty!.toString(), pos);
    this.p.sharesBytes ||= ins.name === "share" || ins.name === "fence";
    const isSeenAnew = ins.name === "lastingAs" || ins.name === "lastingBytes";
    if (isSeenAnew && (this.p.usual === null || this.p.guest !== null || this.p.isHost || this.p.isolates.length > 0)) this.fail("unsupported", "Only a Uint8Array or a DataView can lie in a buffer", pos);
    this.p.sharesBuffers ||= isSeenAnew;
    ins.cases = c.decl.list.map((p): number => (isRef(p.c, "Reshapes") ? 2 : isRef(p.c, "Writes") || (isRef(p.c, "Each") && c.decl.list.length > 2) ? 1 : 0));
    for (let i = 0; i < ins.args.length; i++) {
      const declared = c.decl.list[i].c!;
      if (ins.args[i].type.kind !== TK.Simd && isRef(isRef(declared, "Writes") ? declared.targs[0] : declared, "Blind")) ins.blind |= 1 << i;
    }
    const type = this.p.resolve(c.decl.b!, at);
    ins.signature = new Signature(ins, spec.params.filter(s => s.mode === Mode.Value).map(s => s.type), type);
    return this.result(type.elem === null && ins.args.some(v => this.ts.holdsSecret(v.type)) ? this.ts.secret(type) : type, pos);
  }

  private bundled(type: Type, written: Arg[], pos: i32, target: Var | null): Arg[] {
    const plain = type.params.length - (type.hasRest ? 1 : 0), all: Arg[] = [], first = written.findIndex(a => a.spreads), isList = (a: Arg): boolean => this.shapeOf(a.val?.type ?? this.typeOf(a.node!.a!)).cls?.isTuple !== true;
    if (first >= 0 && first < plain && first < written.length - 1 && isList(written[first])) {
      const head = written.slice(0, first).map((a, i) => new Arg(null, a.val ?? this.settle(this.lend(this.expr(a.node!, type.params[i], Want.Borrow)))));
      return this.bundled(type, [...head, this.gathered(written.slice(first))], pos, target);
    }
    const args = written;
    for (const a of args) {
      const isPlain = all.length < plain, list = type.hasRest && !isPlain ? this.shapeOf(type.params[plain]) : null, from = all.length;
      const val = a.val ?? this.expr(a.spreads ? a.node!.a! : a.node!, a.spreads ? null : isPlain ? type.params[from] : (list?.elem ?? null), isPlain && type.own[from] ? Want.Own : Want.Borrow);
      if (a.spreads && (list === null || this.shapeOf(val.type).cls?.isTuple === true)) {
        const isLong = type.hasRest && this.shapeOf(val.type).cls?.isTuple !== true, items = isLong ? this.collected(val).val! : val;
        if (!isLong && this.shapeOf(val.type).cls?.isTuple !== true) this.overfeeds(type, pos, target);
        all.push(...this.itemsOf(items, plain - from, i => from + i >= type.required || type.params[from + i].kind === TK.Any));
        if (isLong) all.push(this.beyond(items, plain - from));
        continue;
      }
      all.push(new Arg(null, this.settle(this.lend(val))));
      all[from].spreads = a.spreads;
    }
    if (!type.hasRest) return all;
    const rest = this.blankFor(this.shapeOf(type.params[plain]), Math.max(all.length - plain, 0), pos);
    const item = this.shapeOf(type.params[plain]).elem!, isVague = (a: Arg): boolean => this.module.seesMore && ((this.shapeOf(a.val!.type).elem?.kind === TK.Any && item.kind !== TK.Any) || this.holdsMoreThan(a.val!, item));
    for (const a of all.slice(plain)) if (a.spreads) a.val = this.pouredInto(type.params[plain], this.onlyListsOf(a.val!, item));
    for (const a of all.splice(plain)) this.callLib(!a.spreads ? "$push" : isVague(a) ? "$spreadTested" : "$spread", [rest, a.val!], pos);
    while (all.length < plain) all.push(new Arg(null, this.nothing(pos)));
    return [...all, new Arg(null, rest)];
  }

  overfeeds(type: Type, pos: i32, target: Var | null = null): void {
    if (this.p.usual === null || (this.p.isMixed && this.module === this.p.lib("$Held").module)) return;
    if (target !== null && this.ts.guesses?.testsCuts === true) return void this.callLib("$mustGetAll", [this.value(target, pos)], pos);
    const d = new Diag(this.p.isMixed ? "erased" : "arity", "A function that takes more arguments passes for a " + type.toString() + ", and would not get them", this.module, pos, []);
    d.fn = this.fn;
    this.p.overfed.set(type, d);
  }

  protected mayBeNothing(t: Type): boolean {
    return t.kind === TK.Any || t.has(TK.Undef);
  }

  private miscounts(all: Gc<Map<Type, Diag>>, type: Type, pos: i32): void {
    if (this.p.usual === null || this.p.guest !== null || (this.p.isMixed && this.module === this.p.lib("$Held").module)) return;
    const d = new Diag(this.p.isMixed ? "erased" : "arity", "A function that counts its arguments passes for a " + type.toString() + ", and would be wrong", this.module, pos, []);
    d.fn = this.fn;
    all.set(type, d);
  }

  mustGetAll(f: Var, pos: i32): void {
    this.looksAtClosures();
    for (const [c, from] of this.p.cutting) {
      const passesAll = from !== null && from.kind === TK.Fn && !from.hasRest && from.params.length <= c.fnType!.params.length;
      if (!c.instantiated || !this.ts.isSubtype(c.fnType!, f.type) || (passesAll && !this.p.isCut(from!))) continue;
      const yes = this.target(), no = this.target(), test = this.emitTo(Op.Is, this.ts.bool, pos);
      test.a = f;
      test.ty = c.type;
      test.name = "exact";
      this.plainBranch(test.dst!, yes, no, pos);
      this.start(yes);
      if (passesAll && this.p.standIns.has(c)) {
        this.callLib("$mustGetAll", [this.fieldOf(this.value(this.convert(f, c.type!, How.Proven, pos), pos), c.field("f")!, pos)], pos);
        this.jump(no, pos);
      } else this.trapped("this function would not get all its arguments", pos);
      this.start(no);
    }
  }

  /** A call whose target is found at run time passes exactly what `type` says. */
  private operandsFor(type: Type, written: Arg[], out: Var[], pos: i32, spelled: Type | null = null): void {
    const target = out.at(0)?.type === type ? out[0] : null;
    const args = type.hasRest || (this.module.seesMore && written.some(a => a.spreads)) ? this.bundled(type, written, pos, target) : written.slice();
    if (args.length < type.required && !this.isUntyped && !(this.module.isUsual && type.params.slice(args.length, type.required).every(t => t.has(TK.Undef) || t.kind === TK.Any))) this.fail("arity", "An argument is missing", pos);
    if (args.length > type.params.length && !this.module.isLib && !this.module.isUsual) this.fail("arity", "This is an argument too many", pos);
    if (args.length > type.params.length) this.overfeeds(type, pos, target);
    if (args.length < type.params.length) this.miscounts(this.p.underfed, spelled ?? type, pos);
    const vals: Val[] = [];
    for (let i = 0; i < args.length; i++) {
      const expected = i < type.params.length ? type.params[i] : null;
      const owns = i < type.own.length && type.own[i];
      const node = args[i].node, isRead = node !== null && expected !== null && i < 30 && this.module.isUsual && this.p.guest === null && (node.kind === K.Index || node.kind === K.NonNull || node.kind === K.Ident) && this.mayLack(node);
      if (isRead && expected!.has(TK.Undef)) this.canDoWithout(node!, Lack.Look);
      else if (isRead) this.p.passing.lacking.set(type, (this.p.passing.lacking.get(type) ?? 0) | (1 << i));
      const isLax = node !== null && expected !== null && i < 30 && this.module.isUsual && this.p.guest === null && !expected.isNumber() && !(isRead && expected.has(TK.Undef));
      let val = args[i].val ?? (isLax ? this.orUnseenPart(node!, this.laxly(node!, expected, owns ? Want.Own : Want.Borrow), owns ? null : expected, false) : this.expr(node!, expected, owns ? Want.Own : Want.Borrow));
      if (target !== null && expected !== null && val.clo === null && this.p.mayBeUntrue(val.type, expected, this.module)) this.p.passing.handedOut.add(type), this.isPutOff(this.p.distrusts(type), pos);
      if (isLax || (node === null && expected !== null)) val = this.forParameter(type, i, val, spelled);
      vals.push(owns ? this.seize(val) : this.settle(this.lend(val)));
    }
    const last = Math.min(vals.length, type.params.length) - 1;
    if (last >= type.required && !type.hasRest && vals[last].clo === null && this.mayBeNothing(vals[last].type) && !this.passesOn()) this.miscounts(this.p.padded, spelled ?? type, pos);
    for (let i = 0; i < type.params.length; i++) {
      const v = this.coerce(i < vals.length ? vals[i] : this.nothing(pos), type.params[i]);
      if (!type.params[i].isUnit()) out.push(v);
    }
  }

  callBare(f: Val, pos: i32): Val {
    return this.callValue(f, [], pos);
  }

  callValue(f: Val, args: Arg[], pos: i32, self: Val | null = null): Val {
    if (f.clo !== null) {
      const callee = this.calleeOf(f.clo, f.ctx);
      callee.receiver = self;
      return this.invoke(callee, args, [], callee.module.isLib && callee.cls !== null ? ((f.ctx ?? this.passesAs)?.ret ?? null) : null, pos);
    }
    if (f.type.kind === TK.Any) return this.dynamicCall(f, self ?? this.nothing(pos), args, pos);
    const there = this.existing(this.callable(f, this.calling?.pos === pos ? this.calling : null), "()", pos);
    if (there !== f) return this.callValue(there, args, pos, self);
    if (f.type.kind === TK.Static && f.type.sym?.kind === SK.Class) return this.direct(this.staticOwner(f.type.sym!, "$call", pos), "static $call", null, args.slice(0, 1), [], null, pos);
    if (this.shapeOf(f.type).kind === TK.Struct) this.p.resolveClass(this.shapeOf(f.type).cls!);
    if (this.shapeOf(f.type).cls?.field("()") != null) return this.callValue(this.member(f, "()", null, pos), args, pos, self);
    if (f.type.kind === TK.Union && this.module.isUsual && f.type.members.every(m => m.kind === TK.Fn || m.kind === TK.Static)) {
      const given = args.map(a => (a.val !== null || a.spreads ? a : new Arg(null, this.settle(this.lend(this.expr(a.node!, null, Want.Borrow))))));
      return this.perMember(f, Want.Borrow, m => this.callValue(m, given, pos, self));
    }
    if (this.dead && (this.isUntyped || (this.module.isUsual && f.type.kind === TK.Never && !this.isWatched()))) return f;
    if (this.isUntyped && f.type.kind <= TK.Str) return this.callLoosely(f, args, pos, self);
    if (this.p.isMixed && this.isUntyped && f.type.kind === TK.Union) return this.callLoosely(this.value(this.coerce(f, this.ts.any), pos), args, pos, self);
    if (f.type.kind !== TK.Fn) this.fail("type", this.p.because(f.type.toString() + " is not a function", f.type), pos);
    const direct = this.module.direct.size > 0 && !this.isErased ? this.directly(f, args, pos, self) : null;
    if (direct !== null) return direct;
    const target = this.rvalue(f);
    const out = [target];
    const on = this.toPass(f.type, self, pos);
    const told = on === null ? null : this.settle(this.value(on.type.mayNeedFace() ? this.rvalue(on) : this.coerce(on, this.ts.any), pos));
    this.operandsFor(f.type, args, out, pos);
    if (told !== null) this.passReceiver(told, pos);
    const ins = this.emit(Op.CallValue, pos);
    ins.ty = f.type;
    ins.args = out;
    this.noteFate(ins, f.type.ret!);
    return this.resultBy(f.type, f.type.ret!, pos);
  }

  private forParameter(type: Type, i: int, val: Val, spelled: Type | null = null): Val {
    const wanted = type.params[i], starved = this.p.passing.starved;
    if (val.unseen === null || wanted.kind === TK.Any || this.ts.isSubtype(val.unseen, wanted)) return val;
    if (type.own[i] && type.params.length === 1) return this.partFor(this.p.classOf(this.p.lib("Promise"), [this.ts.owned(wanted)]), 0, wanted, val);
    if (this.isWatched()) this.p.passing.spare(spelled ?? type, i);
    if (this.mayBeParsed(val)) this.p.passing.gettingNull.add(spelled ?? type);
    if ((this.isLikely(val) || this.isErased) && i < 30) starved.set(spelled ?? type, (starved.get(spelled ?? type) ?? 0) | (1 << i));
    return this.seen(val, wanted);
  }

  private resultBy(written: Type, ret: Type, pos: i32): Val {
    return this.module.isUsual && this.p.passing.givesNothing(written) ? this.remote(this.lax(this.result(ret, pos), this.roomInResult(written)), this.roomInResult(written) === this.ts.undef) : this.result(ret, pos);
  }

  abstract closureIn(proto: CloProto, cell: Var): Clo;
  private isDirecting = false;
  protected passesAs: Type | null = null;

  /** As a value a generic function takes anything for its type parameters. It can be asked which function the value is. */
  private directly(f: Val, args: Arg[], pos: i32, self: Val | null): Val | null {
    const call = this.calling, isTold = this.p.isTold(f.type), key = "direct " + (call?.a?.str ?? "");
    if (call === null || call.pos !== pos || !this.module.direct.has(call) || f.place?.projs.at(-1)?.field?.name !== call.a!.str || this.ts.guesses!.literal.has(key) || args.length > 4 || args.some(a => a.spreads) || (isTold && self === null)) return null;
    const result = this.p.resolve(this.module.direct.get(call)!, this.site), isOpen = (t: Type): boolean => t.toString().includes("unknown");
    if (result.kind === TK.Any || (result.isUnit() && !call.has(F.Ignored)) || ((this.isTaught || this.looked === call) && [result, ...result.members].some(t => t.isNumber()))) return null;
    const target = this.value(this.rvalue(f), pos), on = isTold ? this.settle(this.lend(self!)) : this.nothing(pos), vals: Val[] = [];
    for (const [i, a] of args.entries()) {
      const val = a.val ?? this.expr(a.node!, f.type.hasRest || i >= f.type.params.length || isOpen(f.type.params[i]) ? null : f.type.params[i], Want.Borrow);
      vals.push(val.clo === null ? this.settle(this.lend(val)) : val.binding !== null && val.clo.proto.creator !== null ? this.value(this.rvalue(val), val.pos) : val);
    }
    const found = this.ts.guesses!.lapses.get("direct " + this.ts.nonNullish(result).toString()) ?? 0, unseen = this.ts.filter(this.ts.union2(this.ts.undef, this.ts.nul), t => (found & (t.kind === TK.Undef ? 1 : 2)) !== 0 && !result.has(t.kind));
    try {
      const made = this.callGeneric("$direct" + args.length, [result.isUnit() ? result : this.ts.union2(result, unseen), this.p.tuple(call.targs.map(t => this.p.resolve(t, this.site))), this.ts.strLit(call.a!.str)], [target, on, ...vals], pos);
      this.p.vague.set(this.directed!, key);
      return this.lax(made, unseen);
    } catch (e) {
      if (e instanceof Failure && !this.p.vague.has(e.diag.fn ?? this.fn)) this.p.vague.set(e.diag.fn ?? this.fn, key);
      throw e;
    }
  }

  private directed: Fn | null = null;

  byClosure(n: Node): Val {
    const pos = n.pos, j = new Join(), f = this.expr(n.list[0], null, Want.Borrow), v = this.rvalue(f), self = this.expr(n.list[1], null, Want.Borrow);
    const result = this.site.env.get("R")!, targs = this.site.env.get("A")!.cls!.fields.map(each => each.type);
    const given = (): Arg[] => this.given(n.list.slice(2).map(e => this.expr(e, null, Want.Borrow)).map(a => (a.clo === null ? a : this.cloVal(a.clo, null, pos))));
    const isLeft = (c: ClassInfo): boolean => (this.p.makers.get(c)?.creator?.attempts ?? 0) > (this.p.makers.get(c)?.born ?? 0);
    const name = this.site.env.get("N")!.str, all = [...this.p.members.get(name)!].filter(c => this.ts.isSubtype(c.fnType!, f.type) && !isLeft(c)), isGeneric = (c: ClassInfo): boolean => c.fnType === f.type && (this.p.closures.get(c)?.targs.length ?? 0) > 0;
    const isClosed = all.every(isGeneric) && !this.ts.guesses!.literal.has("open " + name);
    const give = (made: Val): void => {
      if (this.dead || result.isUnit()) return this.arm(j, this.nothing(pos));
      const isOpen = made.type.kind === TK.Any, unseen = isOpen && !this.ts.nonNullish(result).isNumber() ? this.ts.union2(this.ts.undef, this.ts.nul) : (made.unseen ?? this.ts.never), missing = this.ts.filter(unseen, t => !result.has(t.kind));
      this.p.lapse("direct " + this.ts.nonNullish(result).toString(), missing);
      this.arm(j, this.value(this.coerceHow(missing.kind === TK.Never || isOpen ? made : this.seen(made), result, isOpen ? How.Cast : How.Implicit), pos));
    };
    this.p.openToClosures.set(this.fn, this.p.stateOfClosures());
    if (all.filter(isGeneric).length > 6) this.fail("infer", "There are too many such functions", pos);
    for (const c of all.filter(isGeneric)) {
      const yes = this.target(), no = this.target(), test = this.emitTo(Op.Is, this.ts.bool, pos), proto = this.p.makers.get(c)!;
      test.a = v;
      test.ty = c.type;
      test.name = "exact";
      this.plainBranch(test.dst!, yes, no, pos);
      this.start(yes);
      const isBound = targs.length === proto.node.targs.length, env = isBound ? this.p.bindTypeParams(proto.node, targs, proto.module, proto.env) : proto.env;
      const callee = new Callee(proto.node, proto.module, proto.thisClass, env, proto.node.str === "" ? "arrow" : proto.node.str);
      callee.clo = this.closureIn(proto, this.convert(v, c.type!, How.Proven, pos));
      callee.receiver = self;
      this.isDirecting = true;
      try {
        const made = isBound ? this.invoke2(callee, given(), new Inference([], proto.module, env), pos) : this.invoke(callee, given(), [], result, pos);
        give(made);
      } catch (e) {
        if (e instanceof Restart && !this.p.lowering.includes(e.fn) && !this.fn.takes.some(each => each.creator === e.fn)) this.fail("infer", "It is too late for this instance", pos);
        throw e;
      }
      this.isDirecting = false;
      this.start(no);
    }
    if (isClosed) this.trapped("what this is cannot be told", pos);
    else give(this.callValue(f, given(), pos, self));
    return this.finish(j, result, Want.Auto, pos);
  }

  private canBePassed(self: Val): boolean {
    return self.clo !== null || !(this.ts.holdsView(this.ts.borrowed(self.type)) || self.type.has(TK.Struct));
  }

  /** What an `f` that is called on `self` finds in the register, if it looks there */
  private toPass(f: Type, self: Val | null, pos: i32): Val | null {
    const guest = self === null || this.p.mustBeTold(f) ? null : this.p.guest, can = guest !== null && this.canBePassed(self!);
    if (can && this.module.isOrdinary) this.p.mayOffer(f, 2);
    if (guest !== null && !this.module.isLib && !(can && this.p.isTold(f))) guest.calledOn.add(f);
    if (guest !== null && !this.module.isLib && !can) guest.notPassed.add(f);
    if (!this.p.isTold(f) || this.passesOn()) return null;
    return (guest !== null && !can ? null : this.mayBeTold(self)) ?? this.nothing(pos);
  }

  /** The error does not end the function, so that all of them are found at once. */
  private mayBeTold(self: Val | null): Val | null {
    if (this.p.usual !== null && this.p.guest === null && !this.module.isUsual && !this.module.isLib) return null;
    if (self === null || this.canBePassed(self)) return self;
    if (this.p.isUntyped && !this.module.seesMore && !(this.p.isMixed && this.module.isUsual)) return null;
    this.p.mustBeOne(self.type);
    this.p.blame(self.type);
    const wrong = new Diag("copy", self.type.toString() + " is passed as 'this', and it has one owner", this.module, self.pos, []);
    wrong.fn = this.fn;
    this.p.diags.push(wrong);
    return null;
  }

  /** What has been passed to the function that stands in is for the one that it calls. */
  private passesOn(): boolean {
    const s = this.module.isLib && this.p.usual !== null ? this.p.lib("$passingOn") : null;
    return s?.module === this.module && s!.node.pos <= this.fn.pos && this.fn.pos < s!.node.end;
  }

  /** `f` is a member of `self`. */
  callThrough(self: Val, f: Val, args: Arg[], pos: i32): Val {
    const isInside = this.module.isLib ? this.shapeOf(self.type).cls?.module?.isLib === true && !this.isRecord(self.type) : this.p.isUntyped && !this.module.isUsual;
    if (f.type.kind !== TK.Any || this.p.guest === null) return this.callValue(f, args, pos, isInside ? null : self);
    if (this.ts.holdsView(this.ts.borrowed(self.type))) this.p.blame(self.type), this.fail(this.module.isUsual ? "copy" : "border", "This passes its owner as 'this'. Put the function in a variable", pos);
    return this.callAny(f, this.value(this.coerce(self, this.ts.any), pos), args, pos);
  }

  private dynamicCall(f: Val, self: Val, args: Arg[], pos: i32): Val {
    if (this.p.guest !== null) return this.callAny(f, self, args, pos);
    if (this.module.seesMore) return this.callLoosely(f, args, pos, self);
    const target = this.settle(f);
    const list = this.blank(this.ts.array(this.ts.any), pos);
    for (const a of args) this.callLib("$push", [list, a.val ?? this.expr(a.node!, this.ts.any, Want.Borrow)], pos);
    return this.dynamic("call", [target, self, list], pos);
  }

  dynamic(op: string, args: Val[], pos: i32): Val {
    const engine = this.p.modules.get(this.p.libDir + (this.p.guest !== null ? "/guest/dynamic.ts" : this.servesUsual ? "/usual/dynamic.ts" : "/../engine/dynamic.ts"));
    const isWide = op === "get" && this.p.isUntyped && this.p.guest === null && this.servesUsual && [args[1].type, ...args[1].type.members].some(m => !m.lit && !m.isNumber() && m.kind !== TK.Union);
    const s = engine === undefined ? null : this.p.exportOf(engine, isWide ? "getByAny" : op);
    if (s === null) this.fail("dynamic", "Narrow this value before using it", pos);
    const all = this.p.guest !== null && (op === "get" || op === "set") ? [...args, this.quotedAccess(op[0], "", pos)] : args.slice();
    return this.invoke(new Callee(s.node, s.module, null, this.p.root, op), this.given(all), [], null, pos);
  }

  private calleeOf(clo: Clo, ctx: Type | null): Callee {
    const proto = clo.proto;
    const c = new Callee(proto.node, proto.module, proto.thisClass, proto.env, proto.node.str === "" ? "arrow" : proto.node.str);
    if (!proto.node.has(F.Declare)) c.clo = clo;
    c.ctx = ctx;
    return c;
  }

  isAlike(a: Type, b: Type): boolean {
    const plain = (t: Type): Type => (t.isPart() ? t : this.ts.usual(this.ts.plain(this.ts.widen(this.ts.owned(t)))));
    return plain(this.ts.viewed(this.ts.borrowed(a))) === plain(this.ts.viewed(this.ts.borrowed(b)));
  }

  given(args: Val[]): Arg[] {
    return args.map(v => new Arg(null, v));
  }

  written(n: Node): Arg[] {
    return n.list.map(a => new Arg(a, null));
  }

  callLib(name: string, args: Val[], pos: i32): Val {
    return this.callValue(this.functionValue(this.p.lib(name), null, pos), this.given(args), pos);
  }

  // ── methods ──

  methodsOf(t: Type): ClassInfo | null {
    const s = this.shapeOf(t);
    switch (s.kind) {
      case TK.Class:
      case TK.Struct:
      case TK.Iface:
        return s.cls;
      case TK.Str:
        return this.p.classOf(this.p.lib("String"), []).cls;
      case TK.Array:
        return this.p.classOf(this.p.lib("Array"), [s.elem!]).cls;
      case TK.Fixed:
        return this.p.classOf(this.p.lib(s.name === "Window" ? "WindowMethods" : "FixedArray"), [s.elem!]).cls;
      case TK.Typed:
      case TK.Slice:
        if (s.name === "") return this.p.classOf(this.p.lib("LastingArray"), [s.elem!, this.ts.item(s), this.ts.borrowed(s)]).cls;
        return this.p.classOf(this.p.lib("TypedArray"), [s.elem!, this.ts.owned(this.ts.borrowed(s))]).cls;
      default:
        return s.isNumber() || s.isWord64() || s.kind === TK.Bool ? this.p.classOf(this.p.lib("Number"), []).cls : null;
    }
  }

  private isOverridable(c: ClassInfo, name: string): boolean {
    if (c.isValue || name.includes("#")) return false;
    if (this.p.declarer(c, name)?.members.get(name)!.has(F.Abstract) === true) return true;
    return this.p.isRedefined(c.decl!, name.startsWith("get ") || name.startsWith("set ") ? name.slice(4) : name);
  }

  private methodSpec(c: ClassInfo, slot: Slot, pos: i32): Spec {
    const owner = this.p.declarer(c, slot.name);
    if (owner === null) this.fail("member", c.name + " has no method '" + slot.name + "'", pos);
    const decl = owner.members.get(slot.name)!.b!, adapts = owner.module!.isUsual && (slot.hasRest || decl.list.some(p => p.has(F.Rest)));
    if (!adapts) this.mustBePlain(decl, owner.module!);
    if (decl.targs.length > slot.targs.length) this.p.fail("unsupported", "A method that can be overridden cannot be generic", owner.module!, decl.pos);
    if (decl.list.some(p => p.a!.kind === K.This)) this.p.fail("unsupported", "A method that can be overridden cannot declare 'this'", owner.module!, decl.pos);
    const env = decl.targs.length === 0 ? owner.env : this.p.bindTypeParams(decl, slot.targs.slice(0, decl.targs.length), owner.module!, owner.env);
    const spec = new Spec(decl, owner.module!, env, owner, owner.name + "." + slot.name);
    spec.thisType = owner.type;
    if (adapts && !slot.hasRest && slot.written !== null && parametersOf(decl).length <= slot.params.length) this.p.counted.add(slot.written);
    if (adapts) spec.adapts = this.ts.fn(slot.params, slot.own, 0, slot.ret, slot.hasRest);
    const params = parametersOf(decl);
    for (let i = 0; i < (adapts ? 0 : Math.max(params.length, slot.params.length)); i++) {
      if (i >= params.length) spec.extra.push(slot.params[i]);
      else if (i >= slot.params.length) spec.params.push(new ParamSpec(Mode.Omitted, this.ts.undef, false));
      else spec.params.push(new ParamSpec(Mode.Value, slot.params[i], slot.own[i] && !this.ts.isCopy(slot.params[i])));
      if (i < params.length) spec.params[i].isRemote = this.p.passing.leftOut.has(slot.written!.id + ":" + i);
      if (i >= params.length || params[i].has(MAY_STRAY | F.Optional) || params[i].b !== null) this.p.passing.spare(slot.written!, i);
    }
    spec.result = slot.ret;
    spec.passesAs = slot.written;
    return spec;
  }

  private fillSlot(slot: Slot, c: ClassInfo, pos: i32): void {
    if (c.instantiated && !slot.impls.has(c)) slot.impls.set(c, this.instance(this.methodSpec(c, slot, pos)));
    for (const sub of c.subs) this.fillSlot(slot, sub, pos);
  }

  private slotOf(owner: ClassInfo, name: string, pos: i32, targs: Type[] = []): Slot {
    let root = owner;
    const takes = (c: ClassInfo): int => parametersOf(c.members.get(name)!.b!).length;
    for (let c = owner.base; c !== null; c = c.base) if (c.members.has(name) && takes(c) >= takes(owner)) root = c;
    const known = root.slots.find(s => s.name === name && s.targs.every((t, i) => t === targs.at(i)));
    if (known !== undefined) return known;
    const member = root.members.get(name)!;
    const decl = root.isIface ? member.c! : member.b!;
    const ret = root.isIface ? decl.a : decl.b;
    if (decl.targs.length !== targs.length) this.fail("unsupported", "A method that can be overridden cannot be generic", pos);
    const isOpen = ret === null && !member.has(F.Setter);
    const asked = isOpen ? this.p.classes.filter(c => c.members.get(name)?.b != null && c.module !== null && this.p.hints?.askForResult(c.module, c.members.get(name)!.b!) === true) : [];
    if (isOpen && (asked.length > 0 || !root.module!.isUsual)) this.fail("infer", "A method that can be overridden needs a return type", pos);
    const type = this.p.signature(decl, ret, new Site(root.module!, targs.length === 0 ? root.env : this.p.bindTypeParams(decl, targs, root.module!, root.env), root));
    const tried = (): Val => this.direct(root, name, this.value(this.temp(root.type!), pos), type.params.map(t => new Arg(null, this.value(this.temp(t), pos))), [], null, pos);
    const slot = new Slot(this.p.slots.length, root, name, "", type.params.slice(), type.own.slice(), isOpen ? this.p.loosened(this.typeMadeBy(tried), root.module!, decl.pos, -8) : type.ret!);
    slot.targs = targs.slice();
    slot.hasRest = type.hasRest;
    slot.written = type;
    this.p.slots.push(slot);
    root.slots.push(slot);
    try {
      if (!root.isIface) this.fillSlot(slot, root, pos);
      for (const c of root.implementers) this.fillSlot(slot, c, pos);
    } catch (e) {
      root.slots.splice(root.slots.indexOf(slot), 1);
      slot.isGivenUp = true;
      throw e;
    }
    return slot;
  }

  implement(c: ClassInfo, iface: ClassInfo, pos: i32): void {
    if (iface.implementers.includes(c)) return;
    for (const name of iface.members.keys()) {
      const owner = this.p.declarer(c, name);
      const isOwn = owner?.module!.isOrdinary === true && (this.p.resolveClass(c), c.field("own " + name) !== null);
      if (owner === null || isOwn) this.p.bear(c.type!, iface.type!);
      if (owner === null || isOwn || (owner.module!.isLib && owner.module!.origin === null)) this.fail("type", c.name + " lacks '" + name + "' of " + iface.name, pos);
      if (owner.members.get(name)!.op !== T.EOF) this.fail("private", "'" + name + "' belongs to " + owner.name, pos);
    }
    iface.implementers.push(c);
    try {
      for (const slot of iface.slots) this.fillSlot(slot, c, pos);
    } catch (e) {
      iface.implementers.splice(iface.implementers.indexOf(c), 1);
      throw e;
    }
  }

  instantiate(c: ClassInfo): void {
    c.isPresumed = false;
    if (c.instantiated) return;
    c.instantiated = true;
    try {
      if (c.decl !== null) this.p.resolveClass(c);
    } finally {
      this.ts.census.made.push(c);
    }
    if (c.decl === null) return;
    try {
      for (const slot of this.p.slots) {
        const applies = !slot.isGivenUp && (slot.owner.isIface ? slot.owner.implementers.some(i => c.extendsClass(i)) : c.extendsClass(slot.owner));
        check(!applies || !slot.isForgotten);
        if (applies) this.fillSlot(slot, c, c.decl.pos);
      }
    } catch (e) {
      c.instantiated = false;
      throw e;
    }
  }

  private callSlot(self: Val, slot: Slot, args: Arg[], pos: i32): Val {
    check(!slot.isForgotten);
    const isOverfed = args.length > slot.params.length || args.some(a => a.spreads);
    if (isOverfed && !slot.hasRest && !slot.owner.isIface && slot.owner.module!.isUsual && this.p.takesMoreBelow(slot.owner.decl!, slot.name, slot.params.length)) this.fail("arity", "A method further down takes more arguments, and would not get them", pos);
    for (let i = 0; this.p.mixesOpen && slot.owner.module?.isUsual === true && i < Math.min(args.length, slot.params.length); i++) {
      if ([K.Array, K.Object, K.Func].includes(args[i].node?.kind ?? K.Empty) || !this.p.mayBeUntrue(args[i].val?.type ?? this.typeOf(args[i].node!), slot.params[i], this.module)) continue;
      this.isPutOff(slot.owner.isIface ? this.p.opensUp(slot.owner.type!) : this.p.doubts(slot.owner.module, parametersOf(slot.owner.members.get(slot.name)!.b!).at(i) ?? null), pos);
    }
    const out = [this.rvalue(self)];
    let required = 0;
    for (let i = 0; i < slot.params.length; i++) if (!slot.params[i].has(TK.Undef) && slot.params[i].kind !== TK.Any) required = i + 1;
    this.operandsFor(this.ts.fn(slot.params, slot.own, slot.hasRest ? Math.min(required, slot.params.length - 1) : required, slot.ret, slot.hasRest), args, out, pos, slot.written);
    const ins = this.emit(Op.CallSlot, pos);
    ins.slot = slot;
    ins.args = out;
    this.noteFate(ins, slot.ret);
    return this.resultBy(slot.written!, slot.ret, pos);
  }

  /** For more than a look at its items */
  private takesList(f: Arg, at: int): boolean {
    const decl = f.node?.kind === K.Func ? f.node : (f.val?.clo?.proto.node ?? null);
    if (decl === null) return ((f.val?.type ?? this.typeOf(f.node!)).member(TK.Fn)?.params.length ?? 0) > at;
    const list = f.val?.clo?.proto.module.isLib === true ? undefined : parametersOf(decl).at(at)?.a;
    const looks = (n: Node): int => partsOf(n).reduce<int>((sum, part) => sum + looks(part), (n.kind === K.Index || (n.kind === K.Dot && n.str === "length")) && n.a!.kind === K.Ident && n.a!.str === list!.str ? 1 : 0);
    return list != null && (list.kind !== K.Ident || countOf(list.str, decl) > looks(decl) + 1);
  }

  private bound(f: Val, self: Val | null, first: Arg[], pos: i32): Val {
    const whole = this.value(this.rvalue(f), pos), t = whole.type, count = first.length, isTold = this.p.isTold(t), passed = this.toPass(t, self, pos);
    if (t.kind !== TK.Fn && this.p.isUntyped && this.p.guest === null && count === 0) return this.callLib("$boundOn", [this.value(this.coerce(whole, this.ts.any), pos), this.value(this.coerce(self ?? this.nothing(pos), this.ts.any), pos)], pos);
    if (t.kind !== TK.Fn || t.ret === null) return this.methodOfAny(this.value(this.coerce(whole, this.ts.any), pos), "bind", [...this.given([self ?? this.nothing(pos)]), ...first]);
    if (count === 0 && !isTold) return this.callLib("$bound", [whole], pos);
    if (first.some(a => a.spreads) || count > t.params.length - (t.hasRest ? 1 : 0)) this.fail("unsupported", "Wrap this in a function", pos);
    const on = this.value(this.coerce(passed ?? this.nothing(pos), this.ts.any), pos);
    const parts = first.map((a, i) => this.coerce(this.forParameter(t, i, a.val ?? (t.params[i].isNumber() ? this.expr(a.node!, t.params[i], Want.Own) : this.laxly(a.node!, t.params[i], Want.Own))), this.ts.owned(t.params[i])));
    const head = this.pack(this.p.tuple(parts.map(v => v.type)), parts, pos), s = this.p.lib("$boundTo");
    const left = this.ts.fn(t.params.slice(count), t.own.slice(count), Math.max(t.required - count, 0), t.ret!, t.hasRest), env = this.p.bindTypeParams(s.node, [t, left, head.type], s.module, this.p.root);
    return this.invoke2(new Callee(s.node, s.module, null, env, s.name), this.given([whole, on, head]), new Inference([], s.module, env), pos);
  }

  private roomForItems(count: Val, item: Type): Val {
    const bits = item.kind === TK.F32 ? 32 : item.kind !== TK.Int ? 64 : item.hi > 4294967295 ? 64 : item.hi > 65535 ? 32 : item.hi > 255 ? 16 : 8;
    if (!this.module.isUsual || this.p.guest !== null || !count.type.isNumber() || (count.type.kind === TK.Int && count.type.hi <= 2 ** 35 / bits)) return count;
    return this.callLib("$itemsThatFit", [count, this.value(this.number(bits / 8), count.pos)], count.pos);
  }

  reflectively(f: Val, name: string, args: Arg[], pos: i32): Val {
    if (name === "bind" && this.isUntyped) return this.callLib("$bindTo", [this.settle(this.value(this.coerce(f, this.ts.any), pos)), this.gathered(args).val!], pos);
    const self = args.length === 0 ? null : (args[0].val ?? this.settle(this.lend(this.expr(args[0].node!, null, Want.Borrow))));
    if (name === "bind") return this.bound(f, self, args.slice(1), pos);
    if (name === "call" || args.length < 2) return this.callValue(f, args.slice(1), pos, self);
    const given = args[1].val ?? this.settle(this.lend(this.expr(args[1].node!, null, Want.Borrow)));
    const list = new Arg(null, this.p.isUntyped && this.shapeOf(given.type).kind !== TK.Array ? this.settle(this.callLib("$listLike", [this.value(this.coerce(given, this.ts.any), pos)], pos)) : given);
    list.spreads = true;
    this.countArguments(list.val!);
    return this.callValue(f, [list], pos, self);
  }

  /** It has been asked whether something is in the place of the method. */
  protected callsPlainly = false;
  protected hasAskedPattern = false;
  protected fillsLiteral = false;
  abstract byProtocol(self: Val, name: string, args: Arg[], pos: i32): Val;
  abstract borrowed(self: Val, name: string, args: Arg[], pos: i32): Val;
  abstract callIfThere(f: Node, call: Node): Val;

  methodOfRecord(record: Val, name: string, args: Arg[], pos: i32): Val {
    const self = this.settle(record);
    return this.callLoosely(this.callMethod(self, name.startsWith("@@#") ? "$bySymbol" : isOfSymbol(name) ? "$methodBySymbol" : "$methodByName", [this.value(this.string(name), pos)], pos), args, pos, self);
  }

  method(self: Val, name: string, args: Arg[], targs: Node[], expected: Type | null, pos: i32): Val {
    const isMade = this.accessor === name;
    if (self.type.kind === TK.Never) return self;
    const foreign = this.foreignMethod(self, name, args, targs, expected, pos);
    if (foreign !== null) return foreign;
    if (self.type.kind === TK.Any && this.module.seesMore && this.p.guest === null) return this.mappedFor(expected, self, name, args) ?? this.methodOfAny(self, name, args);
    if (this.isOpenRecord(self.type)) {
      if (!name.startsWith("$") && !isMade) return this.methodOfRecord(self, name, args, pos);
      const way = BY_ATOM.get(name), key = way === undefined ? null : (args[0].val ?? this.settle(this.expr(args[0].node!, null, Want.Borrow))), isSure = way !== undefined && name.endsWith("Symbol");
      if (key !== null) args[0] = args[0].having(key);
      const atom = key?.type.lit === true && key!.type.kind === TK.Str && (isSure || !key!.type.str.startsWith("@@")) ? this.p.atomOf(key!.type.str, isSure) : 0;
      if (atom > 0 || isSure) return this.method(self, name === "$bySymbol" && key!.type.str.startsWith("@@#") ? "$privateAt" : way!, [new Arg(null, this.value(this.number(atom), pos)), ...args.slice(1)], targs, expected, pos);
    }
    const named = (name === "$get" || name === "$set") && this.module.isUsual && this.p.guest === null ? (args[0].val?.type ?? null) : null, usual = named?.lit === true && named!.kind === TK.Str && !isIndex(named!.str) && this.hasMember(self.type, "$getUsual") && !this.fillsLiteral ? this.p.usualSlotOf(named!.str) : -1;
    if (usual >= 0) return this.method(self, name + "Usual", [...args, new Arg(null, this.value(this.number(usual), pos))], targs, expected, pos);
    if (this.isUntyped && !this.callsPlainly && !isMade && this.p.isOverridden(name) && this.mayHaveSide(self) && !this.fn.name.startsWith("%invoke ")) return this.methodOfAny(this.value(this.coerce(self, this.ts.any), pos), name, args);
    const lacked = ["includes", "indexOf", "lastIndexOf"].includes(name) ? this.soughtAmongNumbers(self, name, args, pos) : null;
    if (lacked !== null) return lacked;
    const isAsked = this.hasAskedPattern;
    this.hasAskedPattern = false;
    if (this.p.isUntyped && !isAsked && self.type.kind === TK.Str && this.p.words.has("%protocols") && BY_PATTERN.includes(name) && args.at(0)?.spreads === false && !this.isPrimitive(args[0].val?.type ?? this.typeOf(args[0].node!)) && (this.isUntyped || args[0].val?.type.kind === TK.Any)) return this.byProtocol(self, name, args, pos);
    if (this.isUntyped && this.p.guest === null && self.type.kind === TK.Str && BY_PATTERN.slice(-3).includes(name) && (this.p.words.has("/") || this.p.words.has("RegExp")) && args.at(0)?.spreads === false && !this.isPrimitive(args[0].val?.type ?? this.typeOf(args[0].node!))) {
      const text = this.settle(this.lend(self)), sought = this.value(this.coerce(args[0].val ?? this.expr(args[0].node!, null, Want.Borrow), this.ts.any), pos);
      return this.method(text, name, [new Arg(null, this.settle(this.callLib("$textNotPattern", [sought, this.value(this.string(name), pos)], pos))), ...args.slice(1)], targs, expected, pos);
    }
    if (this.p.isUntyped && name === "concat" && (this.p.words.has("isConcatSpreadable") || (this.isUntyped && this.p.words.has("Proxy()"))) && this.shapeOf(self.type).kind === TK.Array && self.type.kind === TK.Class) return this.callLib("$concatOf", [this.settle(this.value(this.coerce(self, this.ts.any), pos)), this.gathered(args).val!], pos);
    if (name === "toString") this.mustBeData(self, "Its text is asked for");
    if (this.module.seesMore && (self.clo !== null || self.type.kind === TK.Fn) && ["call", "apply", "bind"].includes(name) && !(this.isUntyped && this.p.words.has("%ways"))) {
      return this.p.asksJs(this.module) && this.p.words.has("%ways") ? this.method(this.value(this.coerce(self, this.ts.any), pos), name, args, targs, expected, pos) : this.reflectively(self, name, args, pos);
    }
    if (this.isUntyped && (self.clo !== null || self.type.kind === TK.Fn || (this.isOpenError(self.type) && !this.fn.name.startsWith("%invoke ")))) return this.methodOfAny(this.value(this.coerce(self, this.ts.any), pos), name, args);
    if (self.type.kind === TK.Any) {
      const obj = this.settle(self);
      return this.dynamicCall(this.member(obj, name, null, pos), obj, args, pos);
    }
    if (self.type.cls?.isMeta === true) {
      const meta = this.settle(self), written = targs.slice(), settled = args.map(a => new Arg(null, a.val ?? this.settle(this.expr(a.node!, null, Want.Borrow))));
      return this.forEachClass(meta, expected, named => {
        const owner = this.p.declarer(this.p.staticsOf(named.type.sym!), "static " + name);
        if (owner === null) return this.trapped("no such member", pos);
        return owner.members.get("static " + name)!.has(F.Method) ? this.staticOn(named.type.sym!, owner, name, settled, written, expected, pos) : this.callValue(this.member(named, name, null, pos), settled, pos);
      });
    }
    const shape = this.shapeOf(self.type), way = this.module.isUsual && args.every(a => a.val !== null) && self.way === "" ? WAYS.get(name) : undefined;
    const holder = way !== undefined && this.isFresh(self) ? this.p.placed(self.type) : self.type;
    if (way !== undefined && holder.kind === TK.Class && this.methodsOf(shape)?.module?.isLib === true) {
      const source = this.value(this.coerce(self, holder), pos);
      source.way = way;
      const cursor = this.method(source, name, [], targs, expected, pos);
      if (cursor.type.kind === TK.Struct) [cursor.source, cursor.way] = [source, way];
      return cursor;
    }
    if (shape.kind === TK.Union) {
      const there = this.existing(self, name, pos);
      if (there !== self) return this.method(there, name, args, targs, expected, pos);
      const base = shape.members.every(m => m.kind === TK.Str) ? this.ts.str : this.commonBase(shape, name)?.type;
      if (base != null) return this.method(this.value(this.coerce(self, base), pos), name, args, targs, expected, pos);
      const call = this.calling, areWritten = this.module.isUsual && shape.members.every(m => this.shapeOf(m).cls?.module?.isUsual === true);
      const settled = args.map(a => new Arg(null, a.val ?? this.settle(areWritten ? this.toKeep(a.node!, null, null, Want.Borrow) : this.expr(a.node!, null, Want.Borrow))));
      const isCopied = this.module.isUsual && this.p.guest === null && COPYING.includes(name) && shape.members.every(m => this.shapeOf(m).kind === TK.Array);
      if (isCopied) return this.perMember(self, Want.Auto, m => this.withRoomFor(this.method(m, name, settled, targs, expected, pos), this.ts.union(shape.members.map(each => this.shapeOf(each).elem!))));
      const isSum = name.startsWith("reduce") && settled.length === 1 && this.p.guest === null && shape.members.some(each => this.shapeOf(each).elem?.kind === TK.Any), way = (): Arg => new Arg(null, this.value(this.number(name === "reduce" ? 1 : -1), pos));
      if (isSum && shape.members.every(each => this.shapeOf(each).kind === TK.Array)) return this.perMember(self, Want.Auto, m => this.method(m, "$reduced", [...settled, way()], [], null, pos));
      return this.perMember(self, Want.Auto, m => (this.isUnexpected(m.type, shape, name) ? (this.p.guest === null ? this.notCallable(this.nothing(pos), call, pos) : this.trapped("no such method", pos)) : this.method(m, name, settled, targs, expected, pos)));
    }
    const staysSo = shape.cls?.isTuple === true && self.type.cls?.isPlaced !== true && !CHANGING.includes(name);
    if (this.module.isUsual && staysSo) return this.method(this.callLib("$collect", [self], pos), name, args, targs, expected, pos);
    const mayBeShut = this.p.isFreezable(shape) && !this.isThawed && (name === "$set" || name === "$setKey" || CHANGING.includes(name));
    this.isThawed = false;
    if (mayBeShut && self.type.cls?.isPlaced === true && this.module.seesMore && this.p.guest === null) return this.unlessShut(this.settle(this.lend(self)), name, args, targs, expected, pos);
    if (mayBeShut) this.mustBeThawed((self = this.settle(this.lend(self))), shape, name, args.every(a => a.val !== null || this.changesNothing(a.node!)));
    if (name === "concat" && shape.kind === TK.Array && this.module.isUsual && this.p.guest === null && !shape.elem!.has(TK.Undef) && shape.elem!.kind !== TK.Any && args.some(a => a.node !== null) && args.every(a => !a.spreads && a.node?.kind !== K.Spread)) {
      const held = this.settle(this.lend(self)), given = args.map(a => a.val ?? this.settle(this.lend(this.toKeep(a.node!, shape, null, Want.Borrow)))), wide = this.ts.array(this.ts.union2(shape.elem!, this.ts.undef));
      if (!given.some(v => v.type.has(TK.Undef) || this.shapeOf(v.type).elem?.has(TK.Undef) === true)) return this.method(held, name, this.given(given), targs, expected, pos);
      this.p.missed.add(wide.elem!);
      return this.method(this.respread(held, wide), name, this.given(given), targs, expected, pos);
    }
    const mayBeInItself = shape.kind === TK.Array && self.type.cls?.transparent === true && this.module.seesMore && ![shape.elem!, ...shape.elem!.members].every(m => m.kind === TK.Union || m.isNullish() || this.isPrimitive(m));
    if (mayBeInItself && (name === "toString" || (name === "join" && args.every(a => !a.spreads) && args.length < 2))) {
      const list = this.settle(this.lend(self)), between = name === "join" ? args.at(0) : undefined;
      return this.callLib("$joinedOnce", [list, between === undefined ? this.nothing(pos) : (between.val ?? this.expr(between.node!, null, Want.Borrow))], pos);
    }
    if (name === "push" && shape.kind === TK.Array && this.module.seesMore) {
      const list = this.settle(this.lend(self));
      for (const a of args) this.callLib(a.spreads ? "$spread" : "$push", [list, a.val ?? (a.spreads ? this.pouredInto(shape, this.expr(a.node!.a!, null, Want.Borrow)) : this.toKeep(a.node!, shape, shape.elem, Want.Own))], pos);
      return this.value(this.length(list, pos), pos);
    }
    const isTypedCell = this.p.guest !== null && this.module.isUsual && self.type.cls?.isPlaced === true && shape.name !== "" && shape.elem !== null;
    if (isTypedCell && name === "subarray" && expected?.has(TK.Slice) !== true) return this.value(this.coerce(this.method(this.value(this.coerce(self, this.ts.any), pos), name, args, targs, null, pos), self.type), pos);
    if (this.p.guest !== null && this.module.isUsual && (shape.elem !== null || shape.cls?.module?.isLib === true) && CALLING.includes(name) && args.length > 0 && args[0].node?.kind !== K.Func && (args[0].val?.type ?? this.typeOf(args[0].node!)).kind === TK.Any) {
      this.p.blame(self.type);
      return this.method(this.value(this.coerce(self, this.ts.any), pos), name, args, targs, expected, pos);
    }
    if (isTypedCell && OF_BUFFERS.includes(name)) this.callLib("$mustBeNoBuffer", [self], pos);
    const isOrdered = this.isErased && (name === "sort" || name === "toSorted") && args.at(0)?.spreads === false && (shape.elem !== null || shape.cls?.field("$items") != null) && args[0].val?.type.kind !== TK.Fn;
    if (isOrdered && !givesNumber(args[0].node?.kind === K.Func ? args[0].node : (args[0].val ??= this.settle(this.expr(args[0].node!, null, Want.Borrow))).clo?.proto.node ?? null)) {
      const order = this.value(this.coerce(args[0].val ?? this.expr(args[0].node!, this.ts.any, Want.Borrow), this.ts.any), pos), complaint = complaintAbout("Array." + name, this.isTypedList(self.type));
      const list = this.settle(this.lend(self)), made = this.settle(this.callLib("$asOrder", [order, this.value(this.string(complaint), pos)], pos));
      return this.method(list, name, [new Arg(null, made)], targs, expected, pos);
    }
    if (CALLING.includes(name) && args.length === 0 && this.isErased && shape.elem !== null && shape.kind !== TK.Str) return this.method(self, name, this.given([this.value(this.coerce(this.nothing(pos), this.ts.any), pos)]), targs, expected, pos);
    const told = CALLING.includes(name) && args.length > 0 && (this.isErased || (this.p.isMixed && this.module.isUsual && this.isFresh(self) && this.p.hasOpened(self.type)) || (this.isUntyped && !args[0].spreads && args[0].node?.kind !== K.Func && (args[0].val?.type ?? this.typeOf(args[0].node!)).kind === TK.Any)) && this.methodsOf(shape)?.module?.isLib === true && (shape.elem !== null || shape.cls?.isBulky === true || shape.cls?.field("$items") != null) && (self.type.kind === TK.Class || this.isFresh(self)) ? this.toldOf(args[0], name.startsWith("reduce") ? 4 : 3) : null;
    if (told !== null) {
      const complaint = this.value(this.string(complaintAbout(this.methodsOf(shape)!.name.split("<")[0] + "." + name, this.isTypedList(self.type))), pos), isSure = args[0].val!.type.kind !== TK.Any;
      const cell = this.settle(this.putAway(self, null)), f = this.settle(isSure ? told : this.callLib("$mustBeCallback", [told, complaint, this.value(this.boolean(false), pos)], pos)), on = name.startsWith("reduce") ? undefined : args.at(1);
      const tells = this.callLib(name.startsWith("reduce") ? "$tellingFour" : "$tellingThree", [f, cell, on === undefined ? this.nothing(pos) : (on.val ?? this.expr(on.node!, this.ts.any, Want.Borrow))], pos);
      return this.method(cell, name, [new Arg(null, this.settle(tells)), ...args.slice(on === undefined ? 1 : 2)], targs, expected, pos);
    }
    if (this.module.isUsual && args.length === 2 && WITH_THIS.includes(name) && this.methodsOf(shape)?.module?.isLib === true && shape.kind !== TK.Str && !this.p.isStream(shape.cls)) {
      const list = this.settle(this.lend(self)), f = this.settle(args[0].val ?? this.expr(args[0].node!, null, Want.Borrow)), on = this.settle(this.lend(args[1].val ?? this.expr(args[1].node!, null, Want.Borrow)));
      const asks = f.clo === null || this.takesReceiver(f.clo.proto);
      return this.method(list, name, this.given([asks ? this.bound(f, on, [], pos) : f]), targs, expected, pos);
    }
    if (name === "charCodeAt" && (this.isErased || ((self.isLoose || this.callsPlainly) && this.module.isUsual && this.p.guest === null)) && shape.kind === TK.Str && args.length === 1) name = "$unitOrNaN";
    if (this.p.isMixed && this.module.isUsual && !this.isErased && name === "map" && this.mayBeHoley(shape) && this.p.isSparse(shape)) this.fail("erased", "This may have holes", pos);
    if (this.module.isUsual && this.tellsHoles(shape) && args.length === 1 && name === "filter" && dropsNothing(args[0].node)) name = "$sifted";
    if (this.module.isUsual && args.length === 1 && name === "map" && (this.tellsHoles(shape) ? this.p.isSparse(shape) : this.p.isMixed && !this.isErased && shape.kind === TK.Array && shape.elem!.kind === TK.Any && this.ts.guesses!.sparse.size > 0) && !this.ts.guesses!.isTimid && !this.literalTypes(expected).some(t => t.kind === TK.Array && t.elem!.isNumber())) {
      const made = this.method(self, "$mapAroundHoles", args, targs, null, pos);
      this.p.missed.add(this.shapeOf(made.type).elem!);
      this.ts.guesses!.isBold = true;
      return made;
    }
    const looksAtBytes = this.p.words.has("detaches()") && !name.startsWith("$") && !name.includes(" ") && name !== "subarray" && name !== "follow";
    if (looksAtBytes && shape.cls?.module?.isLib === true && this.p.declarer(shape.cls!, "$mustBeThere") !== null) this.callMethod((self = this.settle(self)), "$mustBeThere", [], pos);
    if (name.startsWith("$$") && this.module.isLib) name = name.slice(2);
    else if (this.module.seesMore) {
      const isOfObject = shape.kind === TK.Struct && (shape.cls!.sym === null || this.isRecord(shape)) && name === "hasOwnProperty";
      if (isOfObject) return this.callLib("$has", [self, args[0].val ?? this.keyNamed(args[0].node!)], pos);
      if (name === "split" && shape.kind === TK.Str && args.length > 0 && args.length < 3 && this.mayLeaveGaps(args[0])) name = "$splitWithGaps";
      const counted = name + "$" + args.length, chosen = !args.some(a => a.spreads) && this.moreFor(this.methodsOf(shape), counted) !== null ? counted : name, more = this.moreFor(this.methodsOf(shape), chosen);
      if (more !== null) return this.staying(self, more, chosen, args, targs, expected, pos);
    }
    if (this.module.isUsual && this.p.guest === null && shape.kind === TK.Class && !self.isExact && shape.cls!.module?.isOrdinary === true && shape.cls!.decl !== null && !this.hasMember(shape, name) && this.p.isRedefined(shape.cls!.decl!, name)) {
      const call = this.calling, held = this.settle(self), written = targs.slice(), settled = args.map(a => (a.node === null ? a : new Arg(null, this.settle(this.expr(a.node!, null, Want.Borrow)))));
      return this.asMade(held, made => (this.hasMember(made.type, name) ? this.method(made, name, settled.map(a => new Arg(null, a.val)), written, expected, pos) : this.isWatched() ? this.notCallable(this.nothing(pos), call, pos) : this.trapped(name + " is not a function", pos)));
    }
    if (name === "map" && shape.cls?.isTuple === true && this.ts.isCopy(shape) && args.length === 1) return this.mapped(this.settle(self), shape, args[0], pos);
    if (name === "charCodeAt" && shape === this.ts.str && this.module.hasOnlyNumbers && self.binding === null) return this.method(self, "$unitOfSettled", args, targs, expected, pos);
    const c = this.methodsOf(shape);
    let owner = c === null ? null : this.p.declarer(c, name);
    if (name === "constructor" || name.includes(" ") !== isMade) this.fail("member", "'" + name + "' cannot be called", pos);
    if (name.includes("#")) while (owner !== null && owner.decl !== this.lexical?.decl) owner = owner.base;
    if (owner === null && this.module.seesMore && c?.isValue === true && c!.module?.isLib === true && this.hasMember(shape, "$next")) {
      return name === "next" ? this.callLib("$nextOf", [self], pos) : this.method(this.lasting(self, null), name, args, targs, expected, pos);
    }
    const items = owner === null ? (c?.field("$items") ?? null) : null;
    if (items !== null && name === "valueOf") return self;
    if (items !== null && this.module.seesMore && CALLING.includes(name) && args.length > 0 && !this.isErased && this.takesList(args[0], name.startsWith("reduce") ? 3 : 2)) this.fail("erased", "The function is given the list", pos);
    if (items !== null && this.module.seesMore && GIVE_BACK.includes(name)) {
      const held = this.settle(this.lend(self));
      this.method(this.fieldOf(held, items, pos), name, args, targs, null, pos);
      return held;
    }
    if (items !== null) return this.method(this.fieldOf(self, items, pos), name, args, targs, expected, pos);
    if (owner === null && this.p.guest !== null && this.module.seesMore && this.typeofName(shape) === "symbol") return this.method(this.value(this.coerce(self, this.ts.any), pos), name, args, targs, expected, pos);
    if (owner === null && this.module.seesMore && shape.cls?.field(name) == null && ["toString", "hasOwnProperty", "valueOf"].includes(name)) {
      return name === "valueOf" ? self : name === "toString" ? this.text(self) : this.callLib("$has", [self, args[0].val ?? this.keyNamed(args[0].node!)], pos);
    }
    if (owner === null && this.p.guest !== null && this.module.isUsual && (shape.elem !== null || c?.module?.isLib === true) && shape.cls?.field(name) == null) {
      this.p.blame(self.type);
      return this.method(this.value(this.coerce(self, this.ts.any), pos), name, args, targs, expected, pos);
    }
    if ((owner === null || !owner.members.has(name)) && this.hasReceivers()) {
      const held = this.settle(this.lend(self));
      return this.callThrough(held, this.member(held, name, null, pos), args, pos);
    }
    if (owner === null || !owner.members.has(name)) return this.callThrough(self, this.member(self, name, null, pos), args, pos);
    this.mustBeAccessible(owner, owner.members.get(name)!, name, pos);
    this.touchBrand(self, owner, name, pos);
    const own = shape.kind === TK.Class && owner.module!.isOrdinary ? (this.p.resolveClass(c!), c!.field("own " + name)) : null;
    if (own === null) return this.inheritedCall(self, owner, name, args, targs, expected, pos);
    if (args.length > own.type.member(TK.Fn)!.params.length && !own.type.member(TK.Fn)!.hasRest) this.fail("arity", "This is an argument too many", pos);
    const cell = this.settle(self), f = this.settle(this.fieldOf(cell, own, pos)), params = own.type.member(TK.Fn)!.params;
    for (const [i, a] of args.entries()) a.val ??= this.settle(this.expr(a.spreads ? a.node!.a! : a.node!, a.spreads ? null : (params.at(i) ?? null), Want.Borrow));
    const again = (): Arg[] => args.map(a => {
      const copy = new Arg(null, a.val!.clo === null && a.val!.v !== null ? this.value(a.val!.v!, pos) : a.val);
      copy.spreads = a.spreads;
      return copy;
    });
    return this.perMember(f, Want.Auto, m => (m.type.kind === TK.Fn ? this.callValue(m, again(), pos, cell) : this.inheritedCall(cell, owner!, name, again(), targs, expected, pos)));
  }

  /** The function, if it may want to be told what is gone through */
  /** `list.includes(x as T)` is the way to ask whether `x` is a `T` at all. */
  private sought(self: Val, name: string, n: Node, expected: Type | null, pos: i32): Val | null {
    const shape = this.shapeOf(self.type), key = shape.kind === TK.Array ? shape.elem : (shape.cls?.isBulky === true && !this.isRecord(shape)) || (shape.cls?.module?.isLib === true && ["WeakMap", "WeakSet"].includes(shape.cls!.sym?.name ?? "")) ? shape.cls!.targs[0] : null;
    if (key === null || !this.module.isUsual || this.p.guest !== null || n.kind === K.Spread) return null;
    const isClaim = n.kind === K.As && n.b !== null && !n.has(IS_TOLD), inner = n.kind === K.As || n.kind === K.NonNull ? n.a! : n;
    if (key.kind === TK.Any) return isClaim && !this.waitsForType(inner) && this.typeOf(inner).kind === TK.Any ? this.method(self, name, [new Arg(inner, null)], [], expected, pos) : null;
    if (!isClaim && (this.waitsForType(inner) || this.typeOf(inner).kind !== TK.Any)) return null;
    const kinds = key.kind === TK.Union ? key.members.slice() : [key];
    const given = this.typeOf(inner), isItself = (m: Type): boolean => given.kind === TK.Any && m.kind === TK.Class && !m.cls!.isMeta && m.cls!.sym !== this.p.lib("Promise") && m.cls!.sym !== this.p.lib("Generator");
    if (!kinds.every(m => m.kind === TK.Str || m.kind === TK.Bool || m.isNumber() || m.isNullish() || isItself(m))) return null;
    const isFixed = (m: Type): boolean => given.kind === TK.Any && m.kind === TK.Int && m.guess === null, type = this.ts.union(kinds.map(m => (m.isNumber() && !isFixed(m) ? this.ts.f64 : m)));
    if (given.isNumber() ? kinds.some(m => m.isNumber()) : this.ts.isSubtype(given, type)) return this.method(self, name, [new Arg(inner, null)], [], expected, pos);
    const held = this.settle(this.lend(self)), written = this.expr(inner, null, Want.Borrow), x = this.settle(kinds.some(isFixed) ? this.callLib("$withoutSign", [written], pos) : written), yes = this.target(), no = this.target(), j = new Join();
    this.branchOnType(x, type, yes, no);
    if (this.start(yes)) this.arm(j, this.method(held, name, this.given([this.value(this.convert(this.rvalue(x), type, How.Cast, pos), pos)]), [], expected, pos));
    if (this.start(no)) this.arm(j, name === "get" ? this.nothing(pos) : this.value(name.endsWith("ndexOf") ? this.number(-1) : this.boolean(false), pos));
    return this.finish(j, null, Want.Borrow, pos);
  }

  /** What a typed array cannot hold is not in it. */
  private soughtAmongNumbers(self: Val, name: string, args: Arg[], pos: i32): Val | null {
    if (args.length === 0 || args.some(a => a.spreads || a.node?.kind === K.Spread) || !this.isTypedList(self.type) || this.shapeOf(self.type).cls?.sym?.name === "Buffer") return null;
    const item = this.elementOf(this.shapeOf(self.type))!, given = args[0].val?.type ?? this.typeOf(args[0].node!);
    if (!item.isNumber() && given.kind !== TK.Never && this.isPrimitive(given) && !this.isBig(given) && !given.isWord64() && args.every(a => a.node === null)) return this.value(name === "includes" ? this.boolean(false) : this.number(-1), pos);
    if (!item.isNumber() || this.ts.isSubtype(given, item)) return null;
    const held = this.settle(this.lend(self)), all = args.map(a => this.settle(a.val ?? this.expr(a.node!, null, Want.Borrow))), yes = this.target(), no = this.target(), j = new Join();
    this.branchOnTruth(this.callLib("$fitsInto", [held, all[0]], pos), yes, no);
    if (this.start(yes)) this.arm(j, this.method(held, name, this.given([this.callLib("$fittedInto", [held, all[0]], pos), ...all.slice(1)]), [], null, pos));
    if (this.start(no)) this.arm(j, this.value(name === "includes" ? this.boolean(false) : this.number(-1), pos));
    return this.finish(j, null, Want.Borrow, pos);
  }

  private toldOf(f: Arg, count: int): Val | null {
    const written = f.node?.kind === K.Func ? f.node : (f.val?.clo?.proto.node ?? null), asks = (decl: Node): boolean => parametersOf(decl).length >= count || decl.list.some(p => p.has(F.Rest));
    if (f.spreads || (written !== null && !asks(written))) return null;
    const val = (f.val ??= this.settle(this.expr(f.node!, null, Want.Borrow))), t = val.type;
    const isAsked = val.clo !== null ? !val.clo.proto.module.isLib && asks(val.clo.proto.node) : t.kind === TK.Any || (t.kind === TK.Fn && (t.hasRest || t.params.length >= count));
    return isAsked ? this.value(this.coerce(val, this.ts.any), val.pos) : null;
  }

  private hasReceivers(): boolean {
    return this.module.isOrdinary && this.ts.guesses!.receivers.size + this.ts.guesses!.offered.size > 0;
  }

  /** `obj.name`, where that is a method */
  private touchBrand(self: Val, owner: ClassInfo, name: string, pos: i32): void {
    if (owner.base === null || !owner.members.get(name)!.has(F.Private) || this.dead) return;
    const ins = this.emit(Op.Touch, pos);
    ins.a = self.place === null ? self.v : self.place.projs.length === 0 ? self.place.base : null;
    ins.token = this.p.brandOf(owner).key;
  }

  methodRead(obj: Val, owner: ClassInfo, name: string, isTarget: boolean, expected: Type | null, pos: i32): Val {
    const c = obj.type.cls!, own = c.field("own " + name), decl = owner.members.get(name)!.b!;
    this.touchBrand(obj, owner, name, pos);
    if (isTarget && own === null) this.p.reassign(c, name), this.fail("member", "'" + name + "' is a method", pos);
    if (isTarget) {
      const target = this.fieldOf(obj, own!, pos);
      target.told = own!.type.member(TK.Fn);
      return target;
    }
    const isOpen = !obj.isExact && this.isOverridable(c, name), above = own?.owner.members.get(name)!.b ?? decl;
    if (parametersOf(decl).length > parametersOf(above).length) this.fail("unsupported", "This method takes more than the one that it replaces", pos);
    if (own === null && !isOpen) return this.methodValue(owner, decl, expected, pos);
    const slot = own === null ? this.slotOf(owner, name, pos) : null, written = this.p.signature(decl, null, new Site(owner.module!, owner.env, owner));
    const type = own?.type.member(TK.Fn) ?? this.ts.fn(slot!.params, slot!.own, written.required, slot!.ret, written.hasRest), cell = this.settle(obj);
    const of = (made: Val): Val => {
      const at = this.p.declarer(made.type.cls!, name)!;
      return this.value(this.closureValue(this.methodValue(at, at.members.get(name)!.b!, type, pos), type), pos);
    };
    const inherited = (): Val => (isOpen ? this.asMade(cell, of) : of(cell));
    return own === null ? inherited() : this.perMember(this.fieldOf(cell, own, pos), Want.Auto, m => (m.type.kind === TK.Fn ? m : inherited()));
  }

  private inheritedCall(self: Val, owner: ClassInfo, name: string, args: Arg[], targs: Node[], expected: Type | null, pos: i32): Val {
    const shape = this.shapeOf(self.type), c = this.methodsOf(shape);
    if (owner.isIface || (shape.kind === TK.Class && !self.isExact && this.isOverridable(c!, name))) {
      if (this.p.hasMore(c!)) return this.methodByClass(self, name, args, targs, expected);
      return this.callSlot(self, this.slotOf(owner, name, pos, this.p.guest === null ? targs.map(t => this.p.resolve(t, this.site)) : []), args, pos);
    }
    return this.staying(self, owner, name, args, targs, expected, pos);
  }

  /** What returns `this` returns the cell, or what is new. */
  private staying(self: Val, owner: ClassInfo, name: string, args: Arg[], targs: Node[], expected: Type | null, pos: i32): Val {
    const stays = self.type.cls?.isPlaced === true || (this.module.isOrdinary && owner.module!.isLib && this.isFresh(self));
    if (!stays || owner.members.get(name)!.b!.b?.kind !== K.TThis) return this.direct(owner, name, self, args, targs, expected, pos);
    const cell = this.settle(self);
    this.direct(owner, name, cell, args, targs, null, pos);
    return cell;
  }

  private mapped(tuple: Val, shape: Type, arg: Arg, pos: i32): Val {
    const f = arg.val ?? this.expr(arg.node!, null, Want.Borrow);
    const count = f.clo === null ? 0 : parametersOf(f.clo.proto.node).length;
    if (count !== 1 && count !== 2) this.fail("type", "This takes a closure of the element, and perhaps its index", pos);
    const each = (i: int): Val => {
      const args = [new Arg(null, this.member(tuple, String(i), null, pos))];
      if (count === 2) args.push(new Arg(null, this.value(this.number(i), pos)));
      return this.callValue(f, args, pos);
    };
    const parts = shape.cls!.fields.map((_, i) => this.consume(each(i)));
    return this.pack(this.p.tuple(parts.map(v => v.type)), parts, pos);
  }

  direct(owner: ClassInfo, name: string, self: Val | null, args: Arg[], targs: Node[], expected: Type | null, pos: i32): Val {
    const callee = new Callee(owner.members.get(name)!.b!, owner.module!, owner, owner.env, owner.name + "." + name);
    const stays = self !== null && callee.decl.b?.kind === K.TThis && owner.module!.isLib && this.p.hasMore(owner);
    callee.self = stays ? this.settle(self!) : self;
    const result = this.invoke(callee, args, targs, expected, pos);
    return stays ? callee.self! : result;
  }

  private accessor = "";

  callMethod(self: Val, name: string, args: Val[], pos: i32): Val {
    if (name.includes(" ")) this.accessor = name;
    const result = this.method(self, name, this.given(args), [], null, pos);
    this.accessor = "";
    return result;
  }

  callStatic(c: ClassInfo, name: string, args: Val[], pos: i32): Val {
    return this.direct(this.p.declarer(c, name)!, name, null, this.given(args), [], null, pos);
  }

  private staticOwner(s: Sym, name: string, pos: i32): ClassInfo {
    const c = this.p.staticsOf(s);
    return this.moreFor(c, "static " + name) ?? this.p.declarer(c, "static " + name) ?? this.fail("member", "'" + s.name + "' has no member '" + name + "'" + this.lackedBy(s.module), pos);
  }

  staticCall(s: Sym, name: string, n: Node, expected: Type | null): Val {
    if (name === "$call" && s.imported === "*" && s.node.kind !== K.ExportAll) this.fail("type", "A namespace is not a function", n.pos);
    if (s.kind !== SK.Class) return this.callTarget(this.member(this.staticVal(s, n.pos), name, null, n.pos), n, expected);
    const c = this.p.classOf(
      s,
      s.node.targs.map(() => this.ts.never),
    ).cls!;
    if (this.p.guest !== null && this.module.isUsual && s.module.isLib) {
      const isTold = s.name === "console", isAsked = s.name === "Object" && n.list.length > 0 && n.list[0].kind !== K.Spread && (this.typeOf(n.list[0]).kind === TK.Any || name === "isFrozen" || (name === "create" && (expected === null || !this.isRecord(expected))));
      const self = isTold || isAsked ? this.settle(this.value(this.coerce(this.staticVal(s, n.pos), this.ts.any), n.pos)) : null;
      if (isAsked) return name === "$call" ? this.callAny(self!, this.nothing(n.pos), this.written(n), n.pos) : this.method(self!, name, this.written(n), [], null, n.pos);
      if (OPENING.includes(name) && n.list.length > 0) this.p.guest.mustNotBeOpened(this.typeOf(n.list[0]).cls?.sym ?? null);
      if (isTold) {
        const told = this.p.lib("$toldTo");
        this.invoke(new Callee(told.node, told.module, null, this.p.root, told.name), [...this.given([self!, this.settle(this.member(self!, name, null, n.pos))]), ...this.written(n)], [], null, n.pos);
        return this.nothing(n.pos);
      }
    }
    if (s.module.isLib) this.doesAlone(name, n.pos), this.doesAlone(s.name, n.pos);
    const home = s.module.isLib && s.name === "Object" && name === "setPrototypeOf" && this.p.guest === null ? (this.site.self?.decl ?? null) : null;
    if (home !== null && restores(n, home.str) && this.scope.find(home.str) === null && restoresInVain(home, n, each => this.p.heirsOf(each))) return this.nothing(n.pos);
    if (this.isUntyped && this.p.closesClasses && s.module.isLib && (s.name === "Object" || s.name === "Reflect") && (REFLECTING.includes(name) || LISTING.includes(name))) for (const e of n.list.slice(0, name === "setPrototypeOf" ? 2 : 1).filter(it => it.kind !== K.Object && it.kind !== K.Array && it.kind !== K.Func)) this.reflectsOn(e.kind === K.Spread ? this.ts.any : this.typeOf(e), name, n.pos);
    const made = n.list.at(0), maker = made?.kind === K.New && made!.a!.kind === K.Ident && this.scope.find(made!.a!.str) === null ? this.p.lookup(this.module, made!.a!.str) : null;
    if (s.module.isLib && s.name === "Object" && name === "assign" && this.module.isUsual && this.p.guest === null && !this.isUntyped && maker?.kind === SK.Class && maker!.module.isLib && maker!.name.endsWith("Error")) name = "$assignToNew";
    const counted = "static " + name + "$" + n.list.length, special = n.list.some(e => e.kind === K.Spread) ? null : this.moreFor(c, counted);
    if (special !== null) return this.direct(special, counted, null, this.written(n), n.targs, expected, n.pos);
    const owner = this.moreFor(c, "static " + name) ?? this.p.declarer(c, "static " + name);
    const valued = s.module.isLib && this.module.isUsual && this.p.guest === null && n.list.some(e => e.kind === K.Spread) && owner?.members.get("static " + name)!.b?.list.some(p => p.has(F.Rest)) === false ? this.moreFor(c, "static " + name + "$value") : null;
    if (valued !== null) return this.direct(valued, "static " + name + "$value", null, this.written(n), n.targs, expected, n.pos);
    if (owner === null && this.p.guest !== null && s.module.isLib) {
      const self = this.value(this.coerce(this.staticVal(s, n.pos), this.ts.any), n.pos);
      return name === "$call" ? this.callAny(self, this.nothing(n.pos), this.written(n), n.pos) : this.method(self, name, this.written(n), [], null, n.pos);
    }
    if (owner === null && this.p.opensClasses && s.module.isLib && isScript(this.module.path)) return this.trapped("an executable has no '" + s.name + "." + name + "'", n.pos);
    if (owner === null) this.fail("member", "'" + s.name + "' has no member '" + name + "'" + this.lackedBy(s.module), n.pos);
    this.mustBeAccessible(owner, owner.members.get("static " + name)!, name, n.pos);
    const lacks = this.lacksPrivate(owner, c, name, owner.members.get("static " + name)!.has(F.Method), n.pos);
    if (lacks !== null) return lacks;
    if (!owner.members.get("static " + name)!.has(F.Method)) {
      return this.callThrough(this.staticVal(s, n.pos), this.member(this.staticVal(s, n.pos), name, null, n.pos), this.written(n), n.pos);
    }
    return this.staticOn(s, owner, name, this.written(n), n.targs, expected, n.pos);
  }

  private staticOn(s: Sym, owner: ClassInfo, name: string, args: Arg[], targs: Node[], expected: Type | null, pos: i32): Val {
    const isAsked = owner.module!.isOrdinary && this.usesThis(owner.members.get("static " + name)!.b!);
    return this.direct(owner, "static " + name, isAsked ? this.staticVal(s, pos) : null, args, targs, expected, pos);
  }

  // ── what the compiler knows by name ──

  private extreme(n: Node, op: B, astray: Target | null): Val {
    const isSpread = n.list[0].kind === K.Spread, none = this.p.constant(this.ts.f64, op === B.Min ? Infinity : -Infinity, "");
    const number = (v: Val): Val => (this.module.isUsual && this.p.guest !== null && v.type.kind === TK.Union ? this.value(this.numberIn(v), v.pos) : this.asNumber(v));
    const operand = (e: Node): Val => this.ahead(n.list.slice(n.list.indexOf(e) + 1), astray, miss => this.numeric(e, null, B.Sub, miss));
    let best = isSpread ? this.value(none, n.pos) : this.settle(number(operand(n.list[0])));
    if (!best.type.isNumber()) this.fail("type", best.type.toString() + " is not a number", n.pos);
    for (const e of n.list.slice(isSpread ? 0 : 1)) {
      const next = e.kind === K.Spread ? this.toGoThrough(this.withItems(this.expr(e.a!, null, Want.Borrow), "a", "...", e.pos)) : number(operand(e)), isWhole = best.type.kind === TK.Int && this.shapeOf(next.type).elem?.kind === TK.Int;
      const isMixed = e.kind === K.Spread && this.module.isUsual && this.elementOf(this.shapeOf(next.type))?.isNumber() !== true;
      if (e.kind === K.Spread) best = this.settle(this.callLib((op === B.Min ? "$least" : "$most") + (isWhole ? "Whole" : "Of"), [best, isMixed ? this.callLib("$numbersIn", [next], n.pos) : next], n.pos));
      else if (best.type.kind === TK.Int && next.type.kind === TK.Int) best = this.arithmetic(op, best, next, n.pos);
      else best = this.callLib(op === B.Min ? "$min" : "$max", [best, next], n.pos);
    }
    return best;
  }

  private math(n: Node, name: string): Val | null {
    const isExtreme = name === "min" || name === "max";
    if (n.list.length === 0 || (!isExtreme && n.list.some(e => e.kind === K.Spread)) || (!isExtreme && n.list.length !== (name === "imul" || name === "hypot" ? 2 : 1))) return null;
    const first = n.list[0], astray = this.astrayIn, number = (e: Node): Val => this.counted(this.numeric(e, null, B.Sub, null, this.isAmongDoubles(B.Lt, n.pos, this.ts.f64)));
    this.astrayIn = null;
    switch (name) {
      case "trunc":
        return this.rounded(first, B.IDiv, name, astray);
      case "floor":
        return this.rounded(first, B.FloorDiv, name, astray);
      case "ceil":
      case "round":
        return this.whole(this.asNumber(this.numeric(first, null, B.Sub, astray)), name);
      case "min":
        return this.extreme(n, B.Min, astray);
      case "max":
        return this.extreme(n, B.Max, astray);
      case "hypot":
        return this.callLib("$hypotOfTwo", [this.settle(number(first)), number(n.list[1])], n.pos);
      case "imul": {
        const a = this.toInt32(this.rvalue(this.asNumber(this.numeric(first, null, B.Or))), n.pos);
        const b = this.toInt32(this.rvalue(this.asNumber(this.numeric(n.list[1], null, B.Or))), n.pos);
        return this.value(this.bin(B.IMul, a, b, this.ts.i32, n.pos), n.pos);
      }
      case "fround": {
        const v = this.counted(this.numeric(first, this.ts.f64, B.Sub, null, this.isAmongDoubles(B.Lt, n.pos, this.ts.f64)));
        if (v.type.isRaw) return this.value(this.conv(this.asRaw(this.rvalue(v), n.pos), this.ts.raw32, false, n.pos), n.pos);
        return this.value(this.conv(this.coerce(v, this.ts.f64), this.ts.f32, false, n.pos), n.pos);
      }
      case "abs": {
        const v = this.exact(this.rvalue(this.asNumber(this.numeric(first, null, B.Sub, astray))), n.pos);
        if (v.type.kind !== TK.Int) return this.value(this.un(B.Abs, this.asFloat(v, n.pos), this.ts.f64, n.pos), n.pos);
        return this.value(this.un(B.Abs, v, this.ts.range(0, Math.max(-v.type.lo, v.type.hi)), n.pos), n.pos);
      }
      default:
        return null;
    }
  }

  private markModular(n: Node): void {
    this.modular.add(n);
    const isRing = n.op === T.Plus || n.op === T.Minus || n.op === T.Star || n.op === T.Amp || n.op === T.Bar || n.op === T.Caret;
    if (n.kind === K.Cond) this.markModular(n.c!);
    if (n.kind === K.Cond || (n.kind === K.Binary && isRing)) this.markModular(n.b!);
    if (n.kind === K.Binary ? isRing || n.op === T.Shl : n.kind === K.Unary && (n.op === T.Minus || n.op === T.Tilde)) this.markModular(n.a!);
  }

  private wrapped(n: Node, to: Type): Val {
    this.markModular(n);
    const v = this.rvalue(this.expr(n, to, Want.Borrow));
    if (!v.type.isWord64()) this.fail("type", v.type.toString() + " is neither i64 nor u64", n.pos);
    if (v.type.kind === to.kind) return this.value(v, n.pos);
    const same = this.conv(v, to, false, n.pos);
    this.cur.last().wraps = true;
    return this.value(same, n.pos);
  }

  /** Of a `u64` that has just been masked or shifted. */
  private mostOf(v: Var): number {
    const made = this.cur.ins.at(-1);
    if (made === undefined || made.dst !== v || made.op !== Op.Bin || made.b!.kind !== VK.Const) return Infinity;
    const n = Number(made.b!.str);
    return n < 0 ? Infinity : made.sub === B.And ? n : made.sub === B.Shr ? 2 ** (64 - Math.min(n, 64)) - 1 : Infinity;
  }

  private exactly(n: Node, to: Type): Val {
    const v = this.exact(this.rvalue(this.expr(n, to, Want.Borrow)), n.pos);
    if (!v.type.isNumber() && !v.type.isWord64()) this.fail("type", "Cannot convert " + v.type.toString(), n.pos);
    if (v.kind === VK.Const && v.type.kind === TK.Int && to.isWord64() && v.num >= 0) return this.value(this.p.constant(to, 0, String(v.num)), n.pos);
    const fits = v.type.kind === TK.Int && to.isWord64() && (to.kind === TK.I64 || v.type.lo >= 0);
    const most = to === this.ts.int && v.type.kind === TK.U64 ? this.mostOf(v) : Infinity;
    if (most < SAFE) return this.value(this.conv(v, this.ts.range(0, most), false, n.pos), n.pos);
    return this.value((v.type.open ?? v.type) === to ? v : this.conv(v, to, !fits, n.pos), n.pos);
  }

  private contract(n: Node, op: Op): Val {
    const ok = this.target();
    const broken = this.target();
    this.cond(n.list[0], ok, broken);
    if (this.start(broken)) {
      this.cur.cold = true;
      const ins = this.emit(Op.Trap, n.pos);
      ins.name = this.module.src.slice(n.pos, n.end);
      ins.init = op === Op.Require;
      this.dead = true;
    }
    if (!this.start(ok)) this.die();
    else if (op === Op.Require) this.emit(op, n.pos);
    return this.nothing(n.pos);
  }

  private declassified(val: Val, want: Want): Val {
    const ts = this.ts;
    const t = ts.owned(val.type);
    if (!ts.holdsSecret(t)) return val;
    if (t.kind === TK.Struct && ts.isCopy(t) && ts.plain(t) !== t) {
      const parts = t.cls!.fields.map(f => this.rvalue(this.declassified(this.fieldOf(val, f, val.pos), want)));
      return this.pack(ts.plain(t), parts, val.pos);
    }
    if ((t.open === null && t.kind !== TK.Typed) || t.name === "u128") this.fail("secret", "Cannot declassify " + t.toString(), val.pos);
    const v = this.isFresh(val) || (want === Want.Own && val.place !== null) ? this.consume(val) : this.rvalue(val);
    const ins = this.emitTo(Op.Prim, ts.plain(t.lit && t.kind === TK.Typed ? ts.borrowed(t) : v.type), val.pos);
    ins.name = t.kind === TK.Typed ? "openBytes" : t.kind === TK.Simd ? "openVector" : "openWord";
    ins.args.push(v);
    if (t.kind === TK.Typed) ins.ty = t.elem;
    ins.signature = new Signature(ins, [v.type], ins.dst!.type);
    return this.fresh(ins.dst!, val.pos);
  }

  private mustBeSendable(t: Type, pos: i32): void {
    const part = this.ts.unsendable(t);
    if (part !== null) this.fail("message", "A message cannot hold a " + part.toString(), pos);
  }

  private moduleOfIsolate(n: Node): Module {
    const name = n.list[0];
    const path = name.kind === K.Ident && this.scope.find(name.str) === null ? this.module.scope.get(name.str) : undefined;
    if (path === undefined || !path.isPath || path.imported !== "default") this.fail("isolate", "This takes a module that is imported with { type: \"file\" }", n.pos);
    return path.from!;
  }

  private makePattern(n: Node): Val {
    const m = this.moduleOfIsolate(n);
    m.hasPattern = true;
    return this.callLib("$makePattern", [this.value(this.number(this.p.isolates.indexOf(m)), n.pos)], n.pos);
  }

  private isolate(n: Node): Val {
    const m = this.moduleOfIsolate(n);
    const entry = this.p.exportOf(m, "default");
    const only = entry?.kind === SK.Func && entry.node.list.length === 1 && entry.node.targs.length === 0 ? entry.node.list[0] : null;
    const port = only !== null && isRef(only.c, "Own") ? this.p.paramType(only, new Site(entry!.module, this.p.root, null)).cls : null;
    if (port?.sym !== this.p.lib("Port")) this.fail("isolate", "The default export of that module has to take an Own<Port>", n.pos);
    for (const t of port!.targs) this.mustBeSendable(t, n.pos);
    const index = this.value(this.number(this.p.isolates.indexOf(m)), n.pos);
    this.callLib("$enter", [this.functionValue(entry!, null, n.pos), this.value(this.temp(this.ts.u32), n.pos)], n.pos);
    m.enter = this.cur.ins.pop()!.fn!;
    m.enter.isEntry = true;
    const result = this.p.classOf(port!.sym!, [port!.targs[1], port!.targs[0]]);
    return this.invoke(this.calleeOf(this.functionValue(this.p.lib("$isolate"), null, n.pos).clo!, null), this.given([index]), [], result, n.pos);
  }

  /** Which of the cases it is that `among` stands for. */
  protected chosen = -1;

  private known(s: Sym, n: Node, want: Want): Val | null {
    if (!s.node.has(F.Declare)) return null;
    if ((n.list.length > s.node.list.length && !s.node.list.some(p => p.has(F.Rest))) || n.list.length < s.node.list.filter(p => !p.has(F.Optional | F.Rest)).length) this.fail("arity", "This takes " + s.node.list.length + " arguments", n.pos);
    switch (s.name) {
      case "$goesBeyondTypes":
        return this.leaveTypes(n.list[0].str, n.pos);
      case "$refuse":
      case "$leaveUntyped":
      case "$leaveClosed":
        this.fail(s.name === "$refuse" ? "unsupported" : s.name === "$leaveUntyped" ? "erased" : "shut", n.list[0].str, n.pos);
      case "withAes":
      case "withAvx2":
      case "withAvx3":
      case "withAvx512": {
        const d = this.expr(n.list[0], null, Want.Borrow);
        const c = this.shapeOf(d.type).cls;
        if (c === null || c.cpu < 0) this.fail("type", d.type.toString() + " is not a Cpu", n.pos);
        return (c.cpu & (s.name === "withAes" ? Cpu.Aes : s.name === "withAvx2" ? Cpu.Avx2 : s.name === "withAvx3" ? Cpu.Avx3 : Cpu.Avx512)) !== 0 ? d : this.value(this.singleton(this.ts.nul), n.pos);
      }
      case "isolate":
        return this.isolate(n);
      case "makePattern":
        return this.makePattern(n);
      case "channel":
        for (const t of n.targs) this.mustBeSendable(this.p.resolve(t, this.site), t.pos);
        return this.invoke(this.calleeOf(this.functionValue(this.p.lib("$channel"), null, n.pos).clo!, null), [], n.targs, null, n.pos);
      case "declassify":
        return this.declassified(this.expr(n.list[0], null, want), want);
      case "u64":
        return this.exactly(n.list[0], this.ts.u64);
      case "i64":
        return this.exactly(n.list[0], this.ts.i64);
      case "int":
        return this.exactly(n.list[0], this.ts.int);
      case "wrapU64":
        return this.wrapped(n.list[0], this.ts.u64);
      case "wrapI64":
        return this.wrapped(n.list[0], this.ts.i64);
      case "ch": {
        const unit = this.p.evaluate(this.module, n, null);
        if (unit === null) this.fail("constant", "ch takes a literal of one code unit", n.pos);
        return this.value(this.number(unit), n.pos);
      }
      case "letters": {
        const text = this.expr(n.list[0], null, Want.Borrow), v = text.v;
        if (this.p.guest !== null || v?.kind !== VK.Const || v.type.kind !== TK.Str || [...v.type.str].some(unit => unit > "\xff")) this.fail("constant", "letters takes a constant of units below 256", n.pos);
        return this.callLib("$letters", [text], n.pos);
      }
      case "isInt32": {
        const val = this.expr(n.list[0], null, Want.Borrow);
        const isAsItIs = val.type.isBoxed() || val.type.kind === TK.Int;
        return this.value(this.test(isAsItIs ? this.rvalue(val) : this.coerce(val, this.ts.any), this.ts.i32, n.pos), n.pos);
      }
      case "isInside": {
        const within = (e: Node, t: Type): Var => {
          const val = this.expr(e, t, Want.Borrow);
          return this.ts.isSubtype(val.type, t) ? this.rvalue(val) : this.coerce(val, t);
        };
        const i = within(n.list[0], this.ts.int);
        const count = within(n.list[1], this.ts.len);
        return this.value(this.bin(B.Inside, i, count, this.ts.bool, n.pos), n.pos);
      }
      case "$isUsual":
        return this.value(this.boolean(this.p.usual !== null), n.pos);
      case "$showsTexts":
        if (this.p.guest === null && this.ts.guesses?.showsTexts === false) (this.ts.guesses!.showsTexts = true), (this.ts.guesses!.hasNewBearers ||= this.ts.guesses!.stage !== Stage.Look);
        return this.nothing(n.pos);
      case "$isCopy":
        return this.value(this.boolean(this.ts.isCopy(this.p.resolve(n.targs[0], this.site))), n.pos);
      case "$isObject": {
        const t = this.p.resolve(n.targs[0], this.site);
        if (this.p.mayLeadBack(t)) this.p.mustBeOne(t), this.p.blame(t), this.fail("copy", "A " + t.toString() + " may lead back to itself", n.pos);
        return this.value(this.boolean(t.isPinned() || (t.kind === TK.Class && t !== this.p.big && !this.overlaps(t, this.ts.str))), n.pos);
      }
      case "$isPartOf":
        return this.value(this.boolean(this.ts.isSubtype(this.p.resolve(n.targs[0], this.site), this.p.resolve(n.targs[1], this.site))), n.pos);
      case "$mayHave":
        return this.value(this.boolean(this.mayHave(this.p.resolve(n.targs[0], this.site), n.list[0].str)), n.pos);
      case "$keepsPerThread":
        return this.value(this.boolean([...this.p.modules.values()].some(m => !m.isLib && [...m.scope.values()].some(it => isRef(it.node.c, "PerThread")))), n.pos);
      case "$standsFor": {
        const [a, b] = n.list.map(e => this.settle(this.expr(e, null, Want.Borrow))), number = (f: Val): Val => this.value(this.number(f.type.id), n.pos);
        if (this.p.isMixed || (this.p.isUntyped && (a.type.kind !== TK.Fn || b.type.kind !== TK.Fn))) return this.value(this.boolean(false), n.pos);
        if (this.ts.guesses?.keepsStandIns === true) return this.callLib("$isSameFunction", [a, number(a), b, number(b)], n.pos);
        for (const f of [a, b]) this.p.compared.set(f.type, new Diag("identity", "Something of another type passes for one of these, so that they cannot be compared", this.module, n.pos, []));
        return this.value(this.boolean(false), n.pos);
      }
      case "$sameType": {
        const [a, b] = n.list.map(e => this.expr(e, null, Want.Borrow).type);
        return this.value(this.boolean(this.isAlike(a, b)), n.pos);
      }
      case "$orderIs":
      case "$isUnordered":
      case "$keyOf":
        return this.aboutOrder(s.name, n);
      case "$elementsOf": {
        const list = this.rvalue(this.expr(n.list[0], null, Want.Borrow)), ins = this.emitTo(Op.Borrow, this.ts.elementsOf(list.type.elem!), n.pos);
        ins.place = new Place(list, true, [], list.type.elem!);
        return this.value(ins.dst!, n.pos);
      }
      case "$lanes": {
        const of = this.expr(n.list[0], null, Want.Borrow).type;
        const lane = laneOf(this.expr(n.list[1], null, Want.Borrow).type);
        if (lane === 0) this.fail("type", "A vector needs a typed array of integers", n.pos);
        return this.value(this.number((of.kind === TK.Simd ? of.hi : of.cls!.targs[0].lo) / lane), n.pos);
      }
      case "among":
        return this.fail("weave", "This is only for a case of a table", n.pos);
      case "chosen":
        if (this.chosen < 0) this.fail("weave", "This is only for a case with `among`", n.pos);
        return this.value(this.number(this.chosen), n.pos);
      case "$runsScripts":
        return this.value(this.boolean(this.p.runsScripts), n.pos);
      case "requires":
        return this.contract(n, Op.Require);
      case "check":
        return this.contract(n, Op.Assume);
      default:
        return this.aboutTypes(s.name, n) ?? (this.p.guest === null ? null : this.atBorder(s, n));
    }
  }

  /** The first argument is a call, which is not made. */
  private aboutOrder(question: string, n: Node): Val {
    if (this.p.isUntyped && question === "$orderIs") return this.value(this.boolean(false), n.pos);
    this.expr(n.list[0], null, Want.Borrow);
    if (this.dead) return this.value(this.singleton(this.ts.never), n.pos);
    let at = this.cur.ins.length - 1;
    while (this.cur.ins[at].op < Op.Call || this.cur.ins[at].op > Op.CallValue) at--;
    const call = this.cur.ins.splice(at)[0], comparators = (this.shared().comparators ??= new Comparators(this.p));
    const answer = comparators.about(call, fn => this.lowerNow(fn));
    const compute = (t: Term): Var =>
      comparators.compute(t, call, (ins, type) => {
        this.cur.ins.push(ins);
        return (ins.dst = this.temp(type));
      });
    if (question === "$orderIs") return this.value(this.boolean((answer.kind & this.expr(n.list[1], null, Want.Borrow).type.lo) !== 0), n.pos);
    if (question === "$keyOf") return this.value(compute(answer.keys[this.expr(n.list[1], null, Want.Borrow).type.lo | 0]), n.pos);
    let found = this.boolean(false);
    for (const x of answer.floats.map(compute)) {
      const isNaN = this.bin(B.Ne, x, x, this.ts.bool, n.pos);
      found = found.kind === VK.Const ? isNaN : this.bin(B.Or, found, isNaN, this.ts.bool, n.pos);
    }
    return this.value(found, n.pos);
  }

  mayHave(t: Type, name: string): boolean {
    if (t.kind === TK.Union) return t.members.some(m => this.mayHave(m, name));
    if (t.kind === TK.Any || t.kind === TK.Iface || this.isForeign(t) || this.hasMember(t, name)) return true;
    if (this.isRecord(t)) return [TK.Fn, TK.Any].some(kind => this.shapeOf(t).cls!.targs[0].has(kind));
    return (t.kind === TK.Class || t.kind === TK.Struct) && t.cls!.sym !== null && this.p.isRedefined(t.cls!.decl!, name);
  }

  isThawed = false;
  abstract unlessShut(list: Val, name: string, args: Arg[], targs: Node[], expected: Type | null, pos: i32): Val;

  private pushAll(array: Val, n: Node): Val {
    const elem = this.shapeOf(array.type).elem!;
    const parts = n.list.map(e => {
      if (e.kind !== K.Spread) return this.ts.isCopy(elem) ? this.value(this.operandFor(e, this.shapeOf(array.type), 0, elem), e.pos) : this.fresh(this.operandFor(e, this.shapeOf(array.type), 0, elem), e.pos);
      const all = this.expr(e.a!, null, Want.Borrow);
      const canWait = this.shapeOf(all.type).elem !== null && (n.list.length === 1 || this.isFresh(all));
      return canWait ? all : this.callLib("$collect", [all], e.pos);
    });
    this.mustBeThawed(array, this.shapeOf(array.type), "push", true);
    for (let i = 0; i < parts.length; i++) this.callLib(n.list[i].kind === K.Spread ? "$spread" : "$push", [array, parts[i]], n.list[i].pos);
    return this.value(this.length(array, n.pos), n.pos);
  }

  private superCall(n: Node): Val {
    const self = this.value(this.fn.params[0], n.pos), isUsed = n !== this.unused;
    if (!this.fn.isCtor) this.fail("unsupported", "Call 'super' in the constructor itself", n.pos);
    this.runConstructor(this.cls!.base!, self, this.written(n), n.pos);
    if (!this.dead) this.emit(Op.Touch, n.pos);
    this.initFields(this.cls!, self.v!);
    return isUsed ? self : this.nothing(n.pos);
  }

  private callTarget(target: Val, n: Node, expected: Type | null, want: Want = Want.Borrow, self: Val | null = null): Val {
    const s = target.type.sym;
    const clo = target.clo;
    const reader = clo === null ? (s === this.p.lib("Number") ? "Number" : "") : clo.proto.module.isLib ? clo.proto.node.str : "";
    if (["Number", "parseInt", "parseFloat"].includes(reader) && n.list.length > 0 && this.mayBePart(n.list[0])) {
      const text = this.part(n.list[0]), args = this.written(n);
      args[0] = new Arg(null, text);
      if (text.type === this.partType()) return this.method(text, "$" + reader, args.slice(1), [], expected, n.pos);
      return clo === null ? this.callLib("$toNumber", [text], n.pos) : this.invoke(this.calleeOf(clo, target.ctx), args, n.targs, expected, n.pos);
    }
    if (clo === null) return s !== null ? this.staticCall(s, "$call", n, expected) : this.callValue(target, this.written(n), n.pos, self);
    const proto = clo.proto;
    const named = proto.module.isLib && proto.scope === this.shared().globalNames ? proto.module.scope.get(proto.node.str) : undefined;
    const special = named === undefined ? null : this.known(named, n, want);
    if (special !== null) return special;
    const callee = this.calleeOf(clo, target.ctx);
    callee.receiver = self;
    if (target.via !== null) callee.target = this.value(this.coerce(target, this.ts.any), n.pos);
    const result = this.invoke(callee, this.written(n), n.targs, expected, n.pos);
    this.applyAssertion(n, proto.node);
    return result;
  }

  /** `obj[key]`, where the type of the key lists names, of which some are those of methods */
  private methodsNamedBy(f: Node): string[] {
    const key = this.typeOf(f.b!), keys = key.kind === TK.Union ? key.members.slice() : [key];
    if (!keys.every(k => k.kind === TK.Str && k.lit)) return [];
    const obj = this.typeOfOwner(f.a!);
    if (obj.kind === TK.Static && obj.sym?.kind === SK.Class) return keys.map(k => k.str);
    const isMethod = (t: Type, name: string): boolean => t.kind !== TK.Any && !this.isRecord(t) && this.hasMember(t, name) && this.shapeOf(t).cls?.field(name) == null && name !== "length";
    const table = this.shapeOf(obj), held = table.kind === TK.Struct && table.cls!.sym === null ? keys.map(k => table.cls!.field(k.str)?.type ?? this.ts.never) : [];
    const differ = held.every(t => t.kind === TK.Fn) && held.some(t => t !== held[0]);
    return differ || keys.some(k => [obj, ...obj.members].some(t => t.kind !== TK.Union && isMethod(t, k.str))) ? keys.map(k => k.str) : [];
  }

  call(n: Node, expected: Type | null, want: Want): Val {
    const f = n.a!;
    if (f.kind === K.Ident && this.module.wanted.size > 0 && fileAskedBy(n) !== null) return this.fileFor(n);
    this.noteHead(f);
    if (f.kind === K.NonNull && f.a!.kind === K.Dot && this.isSureMethod(f.a!, true)) return this.method(this.object(f.a!), f.a!.str, this.written(n), n.targs, expected, n.pos);
    if ((f.kind === K.Super || (f.kind === K.Dot && f.a!.kind === K.Super)) && this.cls?.isForeign === true) return this.foreignSuper(n, expected);
    if (f.kind === K.Super) return this.superCall(n);
    if (f.str === COUNT_AGAIN && (this.isErased || !this.isPlainCount(n.list[1]) || this.shapeOf(this.typeOf(n.list[0])).elem?.isNumber() !== true)) return this.nothing(n.pos);
    if (f.str === "%$$mustBeList" && this.isUntyped && !this.isErased && this.typeOf(n.list[0]).has(TK.Any)) this.fail("erased", "This may be no array", n.pos);
    if (f.kind === K.Dot && f.a!.kind === K.Call && f.a!.a!.str === "%$$listToUse") return this.borrowed(this.settle(this.lend(this.expr(f.a!.list[0], null, Want.Borrow))), f.str, this.written(n), n.pos);
    if (f.kind === K.Dot && f.str.startsWith("$") && this.isUntyped && !n.has(F.Optional)) return this.methodOfAny(this.value(this.coerce(this.owner(f), this.ts.any), f.pos), f.str, this.written(n));
    if (f.kind === K.Dot && f.str.startsWith("$") && !this.module.isLib && !this.isUntyped) this.fail("trusted", "'" + f.str + "' belongs to the library", n.pos);
    if (f.kind === K.Index && f.b!.kind === K.Dot && f.b!.a!.kind === K.Ident && f.b!.a!.str === "Symbol") {
      const spelled = named("@@" + f.b!.str.replace("$", "@"), f);
      if (this.module.isUsual && !this.p.isUntyped && this.p.guest === null && (isStandard("RegExp", spelled.str) || isStandard("Date", spelled.str)) && this.typeOf(f.a!).kind === TK.Any) this.ts.guesses!.goesBeyondTypes = true;
      if (!n.has(F.Optional) || !this.module.isUsual || this.p.guest !== null) return this.method(this.object(f), spelled.str, this.written(n), n.targs, expected, n.pos);
      [spelled.kind, spelled.a, spelled.flags] = [K.Dot, f.a, f.flags & F.Optional];
      n.a = spelled;
      try {
        return this.call(n, expected, want);
      } finally {
        n.a = f;
      }
    }
    if (this.p.guest !== null && (f.kind === K.Index || (f.kind === K.Dot && n.has(F.Optional) && f.a!.kind !== K.Super))) {
      const object = this.object(f), isThere = object.type.kind === TK.Any || this.isForeign(object.type);
      const self = isThere || (f.kind === K.Index && !this.changesNothing(f.b!)) ? this.settle(this.lend(object)) : object;
      let target = f.kind === K.Dot ? this.member(self, f.str, null, f.pos) : this.element(self, this.expr(f.b!, null, Want.Borrow), f.pos);
      if (n.has(F.Optional)) target = this.present(target);
      if (n.has(F.Optional) && this.dead) return target;
      const isKnown = target.clo !== null || target.type.sym !== null;
      return isKnown ? this.callTarget(target, n, expected, want) : this.callThrough(self, target, this.written(n), n.pos);
    }
    const names = f.kind === K.Index && this.module.isUsual && !n.has(F.Optional) && !f.has(F.Optional) ? this.methodsNamedBy(f) : [];
    if (names.length === 0 && f.kind === K.Index && this.module.isUsual && !this.p.isUntyped && this.p.guest === null && !this.typeOf(f.b!).isNumber() && this.typeOf(f.a!).kind === TK.Any) {
      const isMember = (text: string): boolean => text.endsWith("*") || text.endsWith("^") || ["Array", "string", "number", "Map", "Set", "Date", "Generator", "Promise", "RegExp"].some(kind => isStandard(kind, text.replace(":", "")));
      this.ts.guesses!.goesBeyondTypes ||= [...this.p.spelled].some(isMember);
    }
    if (names.length > 0) {
      const self = this.settle(this.lend(this.object(f))), key = this.settle(this.expr(f.b!, null, Want.Borrow));
      const spelled = (name: string): Node => {
        const call = new Node(K.Call, n.pos);
        call.end = n.end;
        call.a = new Node(K.Dot, f.pos);
        call.a.str = name;
        call.a.a = f.a;
        call.list.push(...n.list);
        return call;
      };
      const one = (name: string): Val => {
        if (f.b!.kind === K.Dot && f.b!.a!.kind === K.Ident && !f.b!.has(F.Optional)) this.mustBeTagged(this.expr(f.b!.a!, null, Want.Borrow), f.b!.str, name);
        if (this.dead) return this.value(this.singleton(this.ts.never), n.pos);
        return self.type.kind === TK.Static ? this.callOn(self, spelled(name), expected) : this.method(self, name, this.written(n), n.targs, expected, n.pos);
      };
      return this.byName(key, names, want, one, () => this.trapped("no such method", n.pos));
    }
    let bare = f;
    while (bare.kind === K.NonNull || bare.kind === K.As) bare = bare.a!;
    if (f.kind === K.As && f.b !== null && bare.kind === K.Dot && !n.has(F.Optional) && this.module.isUsual && !this.isUntyped && this.p.guest === null && this.isMethodOfLibrary(bare)) return this.throughCast(n, bare, expected, want);
    if (f.kind === K.Dot && n.has(F.Optional) && this.isUntyped && f.a!.kind !== K.Super && [TK.Any, TK.Fn].includes(this.typeMadeBy(() => this.object(f)).kind)) return this.callIfThere(f, n);
    if (f.kind === K.Dot && n.has(F.Optional) && this.module.isUsual && this.p.guest === null && this.typeMadeBy(() => this.object(f)).kind === TK.Any) {
      const self = this.settle(this.owner(f));
      this.present(this.callLib("$canBeCalled", [self, this.value(this.string(f.str), f.pos)], f.pos));
      return this.method(self, f.str, this.written(n), n.targs, expected, n.pos);
    }
    if (f.kind !== K.Dot || (n.has(F.Optional) && !this.isSureMethod(f))) {
      if (bare.kind === K.OptChain && this.hasReceivers()) this.fail("unsupported", "Write ?.() here", n.pos);
      if (this.module.isOrdinary && (bare.kind === K.Dot || bare.kind === K.Index)) this.watched.set(bare, null);
      let target = this.isWatched() && !n.has(F.Optional) ? this.callable(this.laxly(f, null, Want.Borrow), n) : this.expr(f, null, Want.Borrow);
      if (n.has(F.Optional)) target = this.present(target);
      if ((n.has(F.Optional) || target.type.kind === TK.Never) && this.dead) return target;
      const held = this.watched.get(bare) ?? null, isOwnClass = held?.type.sym?.kind === SK.Class && held!.type.sym!.module.isUsual && this.p.guest !== null;
      const self = held?.type.kind !== TK.Static || held!.clo !== null || this.isClassName(held!.type) ? held : isOwnClass ? this.settle(this.value(this.coerce(held!, this.ts.any), n.pos)) : null;
      this.watched.delete(bare);
      return this.callTarget(target, n, expected, want, self);
    }
    const name = f.str;
    if (name === "return" && n.has(F.Optional) && n.has(IS_UNUSED) && n.list.length === 0 && this.hasMember(this.typeOf(f.a!), "$leave")) return this.callMethod(this.object(f), "$leave", [], n.pos);
    if (f.a!.kind === K.Super) {
      if (this.cls?.base == null) this.fail("unsupported", "'super' needs a class", n.pos);
      const owner = this.p.declarer(this.cls!.base!, name);
      if (owner === null || owner.members.get(name)!.has(F.Abstract)) this.fail("member", "The base class has no method '" + name + "'", n.pos);
      this.mustBeAccessible(owner, owner.members.get(name)!, name, n.pos);
      return this.direct(owner, name, this.self(n.pos), this.written(n), n.targs, expected, n.pos);
    }
    const blank = f.a!.kind === K.As && f.a!.has(IS_TOLD) ? f.a!.a! : f.a!;
    if (name === "fill" && (blank.kind === K.New || blank.kind === K.Call) && blank.a!.kind === K.Ident && blank.a!.str === "Array" && blank.list.length === 1 && n.list.length === 1 && blank.list[0].kind !== K.Spread && n.list[0].kind !== K.Spread) {
      return this.filled(blank, n.list[0], expected);
    }
    if (name === "from" && f.a!.kind === K.Ident && f.a!.str === "Array" && n.list.length === 2 && this.named(f.a!)?.module.isLib === true) return this.madeFrom(n, expected);
    const copied = name !== "map" || !this.module.isUsual || n.list.length !== 1 || n.list[0].kind !== K.Func || n.list[0].list.length > 2 ? null : this.copiedBy(blank);
    if (copied !== null && this.tellsHoles(this.shapeOf(this.typeOf(copied)))) {
      const s = this.p.lib("$madeFrom");
      return this.invoke(new Callee(s.node, s.module, null, this.p.root, s.name), [new Arg(null, this.settle(this.sliceOf(this.expr(copied, null, Want.Borrow)))), new Arg(n.list[0], null)], [], expected, n.pos);
    }
    if (f.a!.kind === K.As && !f.a!.has(IS_TOLD) && mentions(f.a!.b, ["any"]) && this.module.isUsual && !this.p.isUntyped && (name === "push" || KEEP.includes(name))) return this.forced(f, n, expected);
    if (f.has(F.Optional) || !this.mayBePart(f.a!) || !this.hasMember(this.partType(), name)) return this.callOn(this.owner(f), n, expected);
    return this.callOn(this.part(f.a!), n, expected);
  }

  /** `(list as any).add(x)` */
  private forced(f: Node, n: Node, expected: Type | null): Val {
    try {
      return this.callOn(this.owner(f), n, expected);
    } catch (e) {
      if (e instanceof Failure && e.diag.code === "type" && e.diag.module === this.module && this.ts.guesses !== null) this.ts.guesses.forcesLies = true;
      throw e;
    }
  }

  /** `super.name` */
  accessAbove(name: string, args: Val[], pos: i32): Val {
    const owner = this.cls?.base == null ? null : this.p.declarer(this.cls!.base!, name), self = owner === null ? null : this.self(pos);
    if (owner === null || self!.type.kind !== TK.Class || self!.type.cls!.isMeta || owner.members.get(name)!.has(F.Abstract)) this.fail("unsupported", "This is no accessor of the base class", pos);
    return this.direct(owner, name, self, this.given(args), [], null, pos);
  }

  private mustBeTagged(subject: Val, field: string, tag: string): void {
    const part = subject.type.kind === TK.Union ? this.variants(subject, field, this.string(tag).type) : null;
    if (part === null) return;
    const yes = this.target(), no = this.target();
    this.branchOnType(subject, part, yes, no);
    if (this.start(no)) this.trapped("the tag has changed", subject.pos);
    this.start(yes);
  }

  private isMethodOfLibrary(f: Node): boolean {
    if (f.has(F.Optional) || f.a!.kind === K.Super) return false;
    const t = this.typeOfOwner(f.a!), c = this.methodsOf(t), owner = c === null ? null : (this.moreFor(c, f.str) ?? this.p.declarer(c, f.str));
    return owner === null ? f.str === "push" && this.shapeOf(t).kind === TK.Array : owner.module?.isLib === true && owner!.members.get(f.str)!.has(F.Method) && c!.field(f.str) === null;
  }

  /** `(list.push as (it: T) => number)(it)` */
  private throughCast(n: Node, method: Node, expected: Type | null, want: Want): Val {
    const f = n.a!, said = f.b!, told = new Node(K.As, n.pos);
    [told.a, told.end, told.b] = [n, n.end, said.kind === K.TFunc && said.targs.length === 0 ? said.a : new Node(K.TRef, said.pos)];
    if (told.b !== said.a) told.b!.str = "any";
    n.a = method;
    try {
      return n.has(IS_UNUSED) || told.b!.str === "void" || told.b!.kind === K.TPred ? this.call(n, expected, want) : this.expr(told, expected, want);
    } finally {
      n.a = f;
    }
  }

  private isSureMethod(f: Node, isClaimed = false): boolean {
    const t = (this.module.isUsual || isClaimed) && !f.has(F.Optional) && this.changesNothing(f.a!) ? this.typeOfOwner(f.a!) : null, c = t === null ? null : this.methodsOf(t);
    if (c === null || (c.module?.isLib !== true && this.shapeOf(t!).kind !== TK.Class && !isClaimed)) return false;
    const member = (this.moreFor(c, f.str) ?? this.p.declarer(c, f.str))?.members.get(f.str);
    return member !== undefined && member.has(F.Method) && !member.has(F.Optional) && c.field(f.str) === null;
  }

  /** A copy of a cursor would go its own way. */
  mustBeNew(cursor: Val): void {
    if (!this.module.isUsual || (cursor.binding === null && cursor.place === null)) return;
    if (cursor.binding?.decl?.a != null) this.p.hints?.askForDeclaration(this.module, cursor.binding!.decl!.a!);
    this.fail("copy", "This iterator cannot be passed on. Declare it an Iterator", cursor.pos);
  }

  /** The cursor as an object that can be kept */
  lasting(cursor: Val, item: Type | null): Val {
    const source = cursor.source;
    this.mustBeNew(cursor);
    if (source === null) return this.callLib("$lasting", [cursor], cursor.pos);
    return this.callGeneric(cursor.way, [item ?? this.p.placed(this.elementOf(cursor.type)!), source.type], [source], cursor.pos);
  }

  private callOn(written: Val, n: Node, expected: Type | null): Val {
    const obj = this.module.isUsual && this.p.guest === null && written.type.kind === TK.Union ? this.existing(written, n.a!.str, n.pos) : written;
    const name = n.a!.str, astray = name === "charCodeAt" && this.ts.isSubtype(obj.type, this.ts.str) ? this.astrayIn : null;
    if (name === "charCodeAt") this.astrayIn = null;
    const first = n.list.at(0);
    if (name === "set" && this.shapeOf(obj.type).kind === TK.Typed && this.p.guest === null && this.isWatched() && first !== undefined && first.kind !== K.Spread && (first.kind === K.Array ? first.list.length > 0 : this.shapeOf(this.typeOf(first)).elem !== null)) {
      const fitted = this.p.lib("$setIfFits");
      return this.invoke(new Callee(fitted.node, fitted.module, null, this.p.root, fitted.name), [new Arg(null, this.settle(obj)), ...this.written(n)], [], expected, n.pos);
    }
    const s = obj.clo === null ? obj.type.sym : null;
    if (s !== null && !(this.isForeign(obj.type) && !obj.isExact)) {
      if (s.module.isLib) {
        const special = s.name === "Math" ? this.math(n, name) : null;
        if (special !== null) return special;
        if (s.name === "Math" && this.module.isUsual && this.p.guest === null && !name.endsWith("$value") && ["floor", "ceil", "round", "trunc", "abs", "imul", "fround"].includes(name)) return this.staticCall(s, name + "$value", n, expected);
        const isWord = s.name === "BigInt" && !this.module.isUsual && n.list.length === 2 && n.list[0].kind === K.Num && n.list[0].num === 64;
        if (isWord && name === "asUintN") return this.wrapped(n.list[1], this.ts.u64);
        if (isWord && name === "asIntN") return this.wrapped(n.list[1], this.ts.i64);
      }
      return this.staticCall(s, name, n, expected);
    }
    if (this.isUntyped && this.p.isOverridden(name) && this.mayHaveSide(obj)) return this.method(obj, name, this.written(n), n.targs, expected, n.pos);
    if (name === "slice" && n.list.length === 0 && expected !== null && expected.room > 0 && this.fillsInline(obj.type, expected)) {
      return this.inlined(expected, this.settle(obj), n);
    }
    if (name === "push" && this.shapeOf(obj.type).kind === TK.Array && !(this.module.seesMore && this.p.words.has("%seals") && this.mayHaveSide(obj))) return this.pushAll(this.lend(obj), n);
    if (BY_KEY.includes(name) && n.list.length > 0 && this.isByText(obj.type) && this.mayBePart(n.list[0])) {
      const held = this.settle(this.lend(obj)), key = this.settle(this.part(n.list[0])), args = this.written(n);
      args[0] = new Arg(null, key);
      return this.method(held, key.type === this.partType() || key.type.elem === this.partType() ? "$" + name : name, args, [], expected, n.pos);
    }
    if (name === "charCodeAt" && astray !== null) return this.unitOr(obj, n, astray);
    if (name === "charCodeAt" && (n.a!.has(MAY_STRAY) || (n.a!.has(GOES_ALONG) && !n.a!.has(LOOKS_INSIDE) && (n === this.forNaN || n === this.forBits))) && this.module.isUsual && this.p.guest === null && (this.ts.isSubtype(obj.type, this.ts.str) || obj.type === this.partType())) return this.method(obj, n.a!.has(IS_LESS) ? "$unitOrLess" : n.a!.has(IS_MORE) ? "$unitOrMore" : n === this.forBits ? "$unitOrZero" : "$unitOrNaN", this.written(n), [], expected, n.pos);
    const found = n.list.length === 1 && SEEKING.includes(name) ? this.sought(obj, name, n.list[0], expected, n.pos) : null;
    if (found !== null) return found;
    const keyed = this.module.isUsual && ["has", "get", "delete"].includes(name) && n.list.length === 1 && n.list[0].kind !== K.Spread ? this.shapeOf(obj.type).cls : null;
    if (keyed !== null && (keyed.sym === this.p.lib("Map") || keyed.sym === this.p.lib("Set")) && !keyed.targs[0].has(TK.Undef) && keyed.targs[0].kind !== TK.Any) {
      const held = this.settle(this.lend(obj)), miss = this.target(), j = new Join(), isNaN = this.mayBeNaN(n.list[0]);
      this.away = this.marked = n.list[0];
      const key = isNaN && keyed.targs[0].has(TK.F64) ? this.orNaN(n.list[0]) : this.laxly(n.list[0], keyed.targs[0], Want.Borrow, isNaN ? Lack.Number : Lack.Anything, miss);
      const answer = this.method(held, name, this.given([key.unseen === this.ts.undef || (key.unseen !== null && !keyed.targs[0].has(TK.Null)) ? this.unlessAstray(key, miss, key.unseen!) : key]), [], expected, n.pos);
      if (miss.froms.length === 0) return answer;
      this.arm(j, answer);
      if (this.start(miss)) this.arm(j, name === "get" ? this.nothing(n.pos) : this.value(this.boolean(false), n.pos));
      return this.finish(j, null, Want.Borrow, n.pos);
    }
    return this.method(obj, name, this.written(n), n.targs, expected, n.pos);
  }

  private fillsInline(from: Type, t: Type): boolean {
    return this.ts.isSubtype(this.ts.borrowed(from), this.ts.borrowed(t)) || this.shapeOf(from) === this.ts.writable(t);
  }

  private isByText(t: Type): boolean {
    const c = this.shapeOf(t).cls;
    return c !== null && (c.sym === this.p.lib("Map") || c.sym === this.p.lib("Set")) && c.targs[0] === this.ts.str;
  }

  partType(): Type {
    return this.p.classOf(this.p.lib("$Part"), []);
  }

  private partNamed(n: Node): Binding | null {
    const b = n.kind === K.Ident ? this.scope.find(n.str) : null;
    return b?.grows === true && b!.type === this.partType() ? b : null;
  }

  mayBePart(n: Node): boolean {
    return !this.module.isLib && (cutOf(n) !== "" || this.partNamed(n) !== null);
  }

  /** The value of `n`, or if that is a part of a string, where it is. */
  part(n: Node): Val {
    const b = this.partNamed(n);
    if (b !== null) return this.reference(b, n.pos);
    const whole = this.mayBePart(n.a!.a!) ? this.part(n.a!.a!) : this.object(n.a!), isText = whole.type.kind === TK.Str || whole.type === this.partType();
    return isText ? this.method(whole, "$" + n.a!.str, this.written(n), [], null, n.pos) : this.callOn(whole, n, null);
  }

  private mayLeaveGaps(by: Arg): boolean {
    if (!(this.p.words.has("%gaps") || (this.isErased && this.p.words.has("RegExp"))) || this.p.guest !== null || by.spreads) return false;
    const e = by.node, b = e?.kind === K.Ident ? this.scope.find(e!.str) : null, s = e?.kind === K.Ident && b === null ? this.p.lookup(this.module, e!.str) : null;
    const decl = b?.isConst === true ? b!.decl : s?.isConst === true ? s!.node : null, made = decl?.kind === K.Decl ? decl!.b : e, type = by.val?.type ?? this.typeOf(e!);
    if (made?.kind === K.Regex ? !made!.has(MAY_MISS) : this.isPrimitive(type) || (!this.module.isUsual && type.kind !== TK.Any)) return false;
    this.p.missed.add(this.ts.union2(this.ts.str, this.ts.undef));
    return true;
  }

  isSplit(n: Node): boolean {
    const isCall = n.kind === K.Call && n.a!.kind === K.Dot && n.a!.str === "split" && !n.has(F.Optional) && !n.a!.has(F.Optional);
    return isCall && !this.module.isLib && n.list.length === 1 && n.list[0].kind === K.Str && n.list[0].str !== "";
  }

  /** The value of the call `n` of `split`, or if that is of a string, what finds one piece after the other. */
  pieces(n: Node): Val {
    const whole = this.mayBePart(n.a!.a!) ? this.part(n.a!.a!) : this.object(n.a!), isText = whole.type.kind === TK.Str || whole.type === this.partType();
    return isText ? this.settle(this.method(whole, "$split", this.written(n), [], null, n.pos)) : this.callOn(whole, n, null);
  }

  /** `[...list]`, `Array.from(list)` */
  private copiedBy(n: Node): Node | null {
    if (n.list.length !== 1 || ![K.Ident, K.Dot].includes((n.list[0].kind === K.Spread ? n.list[0].a! : n.list[0]).kind)) return null;
    if (n.kind === K.Array) return n.list[0].kind === K.Spread ? n.list[0].a : null;
    return n.kind === K.Call && n.a!.kind === K.Dot && n.a!.str === "from" && n.a!.a!.str === "Array" && this.named(n.a!.a!)?.module.isLib === true && n.list[0].kind !== K.Spread ? n.list[0] : null;
  }

  private unitOr(text: Val, n: Node, astray: Target): Val {
    const unit = this.rvalue(this.method(text, "$unitOrLess", this.written(n), [], null, n.pos));
    return this.rarely(astray, true, miss => {
      const there = this.target();
      this.plainBranch(this.bin(B.Ge, unit, this.number(0), this.ts.bool, n.pos), there, miss, n.pos);
      this.start(there);
      return this.value(this.convert(unit, this.ts.range(0, 65535), How.Proven, n.pos), n.pos);
    });
  }

  /** Of lists nothing tells that they have two items. */
  private asPairs(rows: Val, isMap: boolean): Val {
    const row = this.module.isUsual && this.p.guest === null && !this.isErased && !this.ts.guesses!.isTimid ? this.elementOf(this.shapeOf(rows.type)) : null, item = row !== null && this.shapeOf(row).kind === TK.Array ? this.shapeOf(row).elem : null;
    if (item === null || item.kind === TK.Any || item.has(TK.Undef) || item.isNumber() || !this.ts.isCopy(item)) return rows;
    if (this.p.makeRoom(isMap ? this.p.classOf(this.p.lib("Map"), [item, item]) : this.p.recordOf(item), isMap ? 1 : 0, this.ts.undef)) this.failLater("type", "This may be undefined", rows.pos, true);
    return this.settle(this.callGeneric("$pairsIn", [item], [rows], rows.pos));
  }

  private roomInResult(type: Type): Type {
    return this.p.passing.leftOut.has(type.id + ":null") ? this.ts.union2(this.ts.undef, this.ts.nul) : this.ts.undef;
  }

  private lengthAlone(name: Node): Node | null {
    const c = name.kind === K.Ident && this.module.isUsual ? this.shapeOf(this.typeOf(name)).cls : null;
    if (c === null || c.sym !== null || c.fields.length !== 1 || c.fields[0].name !== "length") return null;
    const length = new Node(K.Dot, name.pos);
    length.end = name.end;
    length.a = name;
    length.str = "length";
    return length;
  }

  /** `Array.from(source, make)` */
  private madeFrom(n: Node, expected: Type | null): Val {
    const source = n.list[0], written = source.kind === K.As ? source.a! : source, only = written.kind === K.Object && written.list.length === 1 ? written.list[0] : null;
    const count = only?.kind === K.Prop && !only!.has(F.Computed) && only!.a!.str === "length" ? only!.b : this.lengthAlone(source), s = this.p.lib(count === null ? "$madeFrom" : "$madeTimes");
    const given = count !== null && this.p.guest === null && this.isWatched() ? this.expr(count, null, Want.Borrow) : null;
    const first = given === null ? new Arg(count ?? source, null) : new Arg(null, this.settle(given.type.isNumber() && !(given.type.kind === TK.Int && given.type.hi < 2 ** 32) ? this.callLib("$lengthToMake", [given], given.pos) : given));
    return this.invoke(new Callee(s.node, s.module, null, this.p.root, s.name), [first, new Arg(n.list[1], null)], [], expected, n.pos);
  }

  /** To compute it again runs nothing. */
  private isPlainCount(n: Node): boolean {
    if (n.kind === K.Binary) return this.isPlainCount(n.a!) && this.isPlainCount(n.b!);
    if (n.kind === K.As || n.kind === K.NonNull) return this.isPlainCount(n.a!);
    if (n.kind !== K.Dot) return n.kind === K.Num || (n.kind === K.Ident && this.typeOf(n).isNumber());
    return n.str === "length" && n.a!.kind === K.Ident && [TK.Array, TK.Typed, TK.Slice, TK.Str].includes(this.shapeOf(this.typeOf(n.a!)).kind);
  }

  private filled(made: Node, value: Node, expected: Type | null): Val {
    const isForAny = expected?.kind === TK.Any && this.module.isUsual && this.p.guest === null && made.targs.length === 0;
    const elem = this.isErased || isForAny ? this.ts.any : made.targs.length > 0 ? this.roomier(this.ts.array(this.p.resolve(made.targs[0], this.site))).elem : expected === null ? null : this.shapeOf(this.module.isUsual ? this.ts.nonNullish(expected) : expected).elem;
    const count = this.settle(this.asCount(this.expr(made.list[0], null, Want.Borrow), "$lengthOfNewList"));
    const none = elem !== null && this.isNullishLiteral(value) && this.module.isUsual && this.p.guest === null ? this.expr(value, null, Want.Borrow) : null;
    const val = none !== null ? this.keptIn(this.lax(none, none.type), this.ts.array(elem!), elem) : this.toKeep(value, this.ts.array(elem ?? this.ts.never), elem, Want.Borrow);
    if (expected !== null && expected.room > 0 && expected.name === "" && elem === expected.elem) {
      const fill = this.settle(val), inline = this.inlined(expected, count, made);
      this.callMethod(inline, "fill", [fill], made.pos);
      return inline;
    }
    const first = elem ?? this.loosened(val.type, made.pos, -4), isOpen = elem === null && this.module.isUsual && this.p.guest === null;
    const result = this.blank(this.ts.array(isOpen ? this.p.itemOfFilled(first, this.module, made) : first), made.pos);
    this.callLib("$fillNew", [result, count, val], made.pos);
    return result;
  }

  // ── predicates ──

  private applyAssertion(n: Node, decl: Node): void {
    const r = decl.b;
    if (r === null || r.kind !== K.TPred || !r.has(F.Asserts) || this.dead || (decl.targs.length > 0 && this.module.written >= 0)) return;
    const arg = n.list.at(parametersOf(decl).findIndex(p => p.a!.str === r.str));
    if (arg === undefined || !this.canRepeat(arg)) return;
    const ok = this.target();
    const broken = this.target();
    const claimed = r.a;
    if (claimed === null) this.cond(arg, ok, broken);
    else if ((decl.targs.length > 0 && this.module.isUsual) || (this.p.mixesOpen && this.typeOf(arg).kind === TK.Any)) return;
    else {
      const it = this.expr(arg, null, Want.Borrow), type = this.ts.borrowed(this.p.resolve(claimed, this.site));
      this.noteClaim(it, type);
      this.branchOnType(it, type, ok, broken);
    }
    if (this.start(broken)) {
      this.emit(Op.Trap, n.pos).name = "assertion";
      this.dead = true;
    }
    this.start(ok);
  }

  private noteClaim(it: Val, claimed: Type): void {
    if (it.type.kind === TK.Any && this.module.isOrdinary) this.p.takenBack.add(claimed), this.p.passing.vouched.add(claimed);
  }

  /** Evaluating it once more does nothing. */
  private canRepeat(n: Node): boolean {
    const isPlain = (e: Node): boolean => {
      if (e.kind === K.Binary || e.kind === K.Logical) return e.op >= T.Lt && isPlain(e.a!) && isPlain(e.b!);
      if (e.kind === K.Unary) return (e.op === T.Bang || e.op === T.Typeof) && isPlain(e.a!);
      if (e.kind === K.Dot) return !this.p.isAccessor(e.str) && isPlain(e.a!);
      return e.kind <= K.Str || e.kind === K.Ident || e.kind === K.This || (e.kind >= K.Null && e.kind <= K.False);
    };
    return isPlain(n);
  }

  /** What `f` or `namespace.f` names. */
  private named(f: Node): Sym | null {
    if (f.kind === K.Ident) return this.scope.find(f.str) === null ? this.p.lookup(this.module, f.str) : null;
    const head = f.kind === K.Dot && f.a!.kind === K.Ident ? this.named(f.a!) : null;
    return head !== null && head.kind === SK.Module ? this.p.exportOf(head.from!, f.str) : null;
  }

  /** A predicate is not believed: its `true` is followed by the test that it claims. */
  predicate(n: Node, yes: Target, no: Target): boolean {
    const f = n.a!;
    if (f.kind === K.Dot && f.str === "isArray" && f.a!.kind === K.Ident && f.a!.str === "Array" && n.list.length === 1) {
      this.canDoWithout(n.list[0], Lack.Look);
      const val = this.expr(n.list[0], null, Want.Borrow);
      if (val.type.kind === TK.Any && this.module.isUsual && this.p.guest === null) return false;
      if (val.type.kind === TK.Any && this.p.guest !== null) return this.branchOnTruth(this.callLib("$isList", [val], n.pos), yes, no), true;
      const isList = (m: Type): boolean => {
        const shape = this.shapeOf(m);
        if (shape.kind === TK.Any || shape.kind === TK.Union) this.fail("dynamic", "Narrow this value with instanceof", n.pos);
        return shape.kind === TK.Array || this.ts.borrowed(shape).isPart() || (shape.kind === TK.Fixed && shape.name !== "Window") || shape.cls?.isTuple === true;
      };
      this.branchOnType(val, this.ts.filter(this.ts.borrowed(val.type), isList), yes, no);
      return true;
    }
    const s = this.named(f);
    const r = s !== null && s.kind === SK.Func ? s.node.b : null;
    if (r === null || r.kind !== K.TPred || r.has(F.Asserts)) return false;
    const index = parametersOf(s!.node).findIndex(p => p.a!.str === r.str);
    if (index < 0 || index >= n.list.length || s!.node.targs.length > 0 || !(s!.module.isLib || this.canRepeat(n.list[index]))) return false;
    const claimed = this.ts.borrowed(this.p.resolve(r.a!, new Site(s!.module, this.p.root, null)));
    const given = this.module.isUsual && !s!.module.isLib ? this.ts.borrowed(this.typeOf(n.list[index])) : null;
    if (given !== null && (!this.overlaps(given, claimed) || (given.kind === TK.Any && (this.p.mixesOpen || this.p.guest?.border.isPlain(claimed) === false)))) return false;
    if (!s!.module.isLib) return this.doubt(this.call(n, null, Want.Borrow), () => this.expr(n.list[index], null, Want.Borrow), claimed, yes, no);
    const subject = this.expr(n.list[index], null, Want.Borrow);
    if (subject.type.isBoxed()) {
      const v = this.rvalue(subject);
      const c = this.test(v, claimed, n.pos);
      if (s!.name === "heldAsInt32" && c.kind !== VK.Const) this.cur.last().name = "held";
      if (s!.name === "isIndex" && c.kind !== VK.Const) this.cur.last().name = "index";
      this.branch(c, yes, this.narrowed(subject, claimed, this.witness(subject)), no, this.env.clone(), n.pos);
      return true;
    }
    if (subject.type.kind === TK.Int && claimed === this.ts.i32) return this.branchOnType(subject, claimed, yes, no), true;
    const answer = this.value(this.test(this.coerce(subject, this.ts.any), this.ts.i32, n.pos), n.pos);
    return this.doubt(answer, () => subject, claimed, yes, no);
  }

  private doubt(answer: Val, subject: () => Val, claimed: Type, yes: Target, no: Target): boolean {
    const said = this.target();
    const lied = this.target();
    this.branch(this.rvalue(answer), said, this.env.clone(), no, this.env.clone(), answer.pos);
    if (this.start(said)) {
      const it = subject();
      this.noteClaim(it, claimed);
      this.branchOnType(it, claimed, yes, lied);
    }
    if (this.start(lied)) {
      this.emit(Op.Trap, answer.pos).name = "type predicate";
      this.dead = true;
    }
    return true;
  }

  // ── construction ──

  private makeObject(c: ClassInfo, args: Arg[], isSecret: boolean, pos: i32): Val {
    this.p.resolveClass(c);
    if (c.isAbstract) this.fail("class", "Cannot create an instance of an abstract class", pos);
    if (c.sym!.name === "Cpu" && c.module!.isLib && !this.module.trusted) this.fail("trusted", "Only a test of the processor makes this", pos);
    if (!c.isValue) {
      if (c.tailParam >= args.length) this.fail("arity", "An argument is missing", pos);
      let length = c.tail === null ? null : args[c.tailParam].val!;
      if (c.tailLeast > 0 && !(length!.type.kind === TK.Int && length!.type.lo >= c.tailLeast)) {
        length = this.arithmetic(B.Max, this.value(this.coerce(length!, this.ts.u32), pos), this.value(this.number(c.tailLeast), pos), pos);
      }
      const tail = length === null ? null : this.coerce(length, this.ts.u32);
      return this.value(this.allocate(c, tail, pos), pos);
    }
    this.madeValue = this.blank(isSecret ? this.ts.secret(c.type!) : c.type!, pos);
    return this.addressOf(this.madeValue);
  }

  private madeValue: Val | null = null;

  private addressOf(val: Val): Val {
    const ins = this.emitTo(Op.Addr, this.ts.ref(val.type), val.pos);
    ins.place = this.varPlace(val.v!);
    return this.value(ins.dst!, val.pos);
  }

  private initBetween(c: ClassInfo, done: ClassInfo | null, self: Var): void {
    if (c === done) return;
    if (c.base !== null) this.initBetween(c.base, done, self);
    this.initFields(c, self);
  }

  private constructorOf(owner: ClassInfo): Callee {
    return new Callee(owner.members.get("constructor")!.b!, owner.module!, owner, owner.env, owner.name + ".new");
  }

  private runConstructor(c: ClassInfo, self: Val, args: Arg[], pos: i32): void {
    const owner = this.p.declarer(c, "constructor");
    if (owner !== null) {
      const callee = this.constructorOf(owner);
      callee.self = self;
      this.invoke(callee, args, [], null, pos);
    } else if (args.length > 0) {
      this.fail("arity", "This is an argument too many", pos);
    }
    this.initBetween(c, owner, self.v!);
  }

  classArguments(s: Sym, n: Node, args: Arg[], expected: Type | null): Type[] {
    if (this.isErased) return s.node.targs.map(() => this.ts.any);
    if (n.targs.length > 0 || s.node.targs.length === 0) return this.p.argumentsFor(s, n, this.site);
    if (expected !== null) {
      const o = this.ts.owned(expected);
      for (const m of o.kind === TK.Union ? o.members.slice() : [o]) {
        const c = this.shapeOf(m).cls;
        if (c !== null && c.sym === s) return c.targs.slice();
      }
      const above = this.ts.nonNullish(o), below = above.kind === TK.Class && s.module.isOrdinary ? this.p.argumentsBelow(s, above.cls!) : null;
      if (below !== null) return below;
    }
    const isForAny = expected?.kind === TK.Any && this.p.guest === null && ["Map", "Set", "WeakMap", "WeakSet"].includes(s.name);
    if (((args.length === 0 && s.name.startsWith("Weak")) || isForAny) && s.module.isLib && this.module.isUsual) return s.node.targs.map(() => this.ts.any);
    const ctor = s.node.list.find(m => m.has(F.Ctor) && !m.b!.has(F.Declare));
    if (ctor === undefined) this.fail("infer", "Give the type arguments of '" + s.name + "'", n.pos);
    const inf = new Inference(s.node.targs.slice(), s.module, this.p.root);
    inf.pos = n.pos;
    const env = this.evaluate(new Callee(ctor.b!, s.module, null, this.p.root, s.name), args, inf, n.pos);
    for (let i = 0; i < args.length; i++) args[i] = new Arg(null, args[i].val);
    return s.node.targs.map(t => env.get(t.str)!).map(t => (this.ts.isSecret(t) ? this.ts.plain(t) : t));
  }

  /** `new Uint8Array(from)` or `from.slice()`, without a buffer. */
  private inlined(t: Type, from: Val, n: Node): Val {
    const made = this.settle(this.blank(t, n.pos));
    const length = from.type.isNumber() ? from : this.value(this.length(from, n.pos), n.pos);
    this.coerce(length, this.ts.range(t.room, t.room));
    if (length !== from) this.callMethod(made, t.name === "" ? "$set" : "set", [from], n.pos);
    return made;
  }

  abstract constructAny(val: Val, n: Node, given: Val[], expected: Type | null, make: (s: Sym) => Val): Val;

  construct(n: Node, expected: Type | null): Val {
    const named = n.a!.kind === K.Ident ? this.p.typedIn(this.module, n.a!.str) : null;
    if (named !== null && this.p.guest !== null && this.module.isUsual && n.list.length > 0 && (n.list.length > 1 || this.typeOf(n.list[0]).kind === TK.Any)) {
      if (this.p.placed(named) === named) this.p.blame(named), this.fail("copy", "JavaScript has this as well", n.pos);
      return this.value(this.coerce(this.foreignNew(this.foreignName(n.a!.str, n.pos)!, n, null)!, this.p.placed(named)), n.pos);
    }
    if (named !== null) {
      if (n.list.length > 1) this.fail("arity", "This is an argument too many", n.pos);
      if (expected !== null && expected.room > 0 && this.ts.writable(expected) === named) return this.inlined(expected, this.expr(n.list[0], this.ts.array(named.elem!), Want.Borrow), n.list[0]);
      const wanted = expected === null ? null : this.ts.writable(this.ts.owned(this.shapeOf(this.ts.nonNullish(expected))));
      const typed = wanted !== null && this.ts.plain(wanted) === named ? wanted : named;
      const isComputed = this.module.isUsual && (named.elem!.kind === TK.Int || named.elem!.kind === TK.F32) && !(named.elem!.kind === TK.Int && n.list.at(0)?.kind === K.Array && n.list[0].list.every(e => e.kind === K.Num && e.num >= named.elem!.lo && e.num <= named.elem!.hi));
      const written = n.list.length > 0 ? this.expr(n.list[0], isComputed ? null : this.ts.array(named.elem!), Want.Borrow) : this.value(this.number(0), n.pos);
      const given = this.isUntyped && this.p.guest === null && !written.type.isNumber() && this.shapeOf(written.type).elem === null && this.shapeOf(written.type).cls?.isTuple !== true ? this.callLib("$toFillWith", [this.value(this.coerce(written, this.ts.any), n.pos)], n.pos) : written;
      const list = n.list.at(0), isCounted = list?.kind === K.Array && typed === named && list!.list.every(e => e.kind !== K.Spread);
      if (!isCounted) return this.callStatic(this.methodsOf(typed)!, "static $new", [this.roomForItems(this.asCount(given, "$lengthOfView"), named.elem!)], n.pos);
      const items = this.settle(given), made = this.settle(this.callStatic(this.methodsOf(typed)!, "static $new", [this.value(this.number(list!.list.length), n.pos)], n.pos));
      this.callMethod(made, "set", [items], n.pos);
      return made;
    }
    const bare = n.a!.kind === K.As && this.p.guest !== null && n.a!.a!.kind === K.Ident ? this.expr(n.a!.a!, null, Want.Borrow) : null;
    if (bare?.clo != null) this.mustBeData(bare!, "This function is no constructor");
    const written = this.expr(n.a!, null, Want.Borrow), target = this.isUntyped && (written.clo !== null || (written.type.kind !== TK.Static && written.type.cls?.isMeta !== true)) ? this.value(this.coerce(written, this.ts.any), n.pos) : written;
    const foreign = this.foreignNew(target, n, expected);
    if (foreign !== null) return foreign;
    if (target.type.kind === TK.Any && this.module.isUsual && this.p.guest === null) {
      const some = this.settle(target), given = n.list.map(e => this.settle(this.expr(e.kind === K.Spread ? e.a! : e, this.ts.any, Want.Borrow)));
      const args = (): Arg[] => this.given(given).map((a, i) => ((a.spreads = n.list[i].kind === K.Spread), a));
      const closed = (): Val => this.classHeldBy(some, meta => this.constructAny(meta, n, given, null, each => this.orTrap(() => this.create(this.p.classOf(each, this.classArguments(each, n, args(), null)).cls!, args(), n.pos), n.pos)), n);
      if (!this.p.isUntyped) return closed();
      const j = new Join(), yes = this.target(), no = this.target(), spreads = n.list.some(e => e.kind === K.Spread);
      this.branchOnTruth(this.callLib("$makesOpenly", [some], n.pos), yes, no);
      if (this.start(yes) && this.isWatched()) this.callLib("$mustMake", [some, this.value(this.string(this.spokenNew(n)), n.pos)], n.pos);
      if (!this.dead) this.arm(j, this.callLib(spreads ? "$newOf" : "$new", [some, ...(spreads ? [this.gathered(args()).val!] : given.map(v => this.value(this.coerce(v, this.ts.any), n.pos)))], n.pos));
      if (this.start(no)) this.arm(j, closed());
      return this.finish(j, this.ts.any, Want.Auto, n.pos);
    }
    if (target.type.has(TK.Undef) || target.type.has(TK.Null) || target.type.cls?.isMeta === true) {
      const meta = this.settle(this.existing(target, "new", n.pos)), given = n.list.map(e => this.settle(this.expr(e.kind === K.Spread ? e.a! : e, null, Want.Borrow)));
      const args = (): Arg[] => this.given(given).map((a, i) => ((a.spreads = n.list[i].kind === K.Spread), a));
      if (meta.type.cls?.isMeta === true) return this.constructAny(meta, n, given, expected, each => this.create(this.p.classOf(each, this.classArguments(each, n, args(), expected)).cls!, args(), n.pos));
    }
    if (target.type.kind === TK.Union && target.type.members.every(m => m.cls?.isMeta === true)) {
      const some = this.settle(target), given = n.list.map(e => this.settle(this.expr(e, null, Want.Borrow)));
      return this.perMember(some, Want.Auto, meta => this.constructAny(meta, n, given, expected, each => this.create(this.p.classOf(each, this.classArguments(each, n, this.given(given), expected)).cls!, this.given(given), n.pos)));
    }
    const s = target.type.sym;
    if (s !== null && this.p.madeBy(s) !== "") return this.constructAny(this.metaValue(s, n.pos), n, n.list.map(e => this.settle(this.expr(e.kind === K.Spread ? e.a! : e, null, Want.Borrow))), expected, each => this.trapped(each.name, n.pos));
    if (s === null || s.kind !== SK.Class) this.fail("unsupported", "'new' needs a class", n.pos);
    if (this.isErased && s.module.isLib && s.name.startsWith("$") && s.name.endsWith("Array") && n.list.every(e => e.kind !== K.Spread) && n.list.length > 0 && this.isPrimitive(this.typeOf(n.list[0])) && !this.typeOf(n.list[0]).isNumber()) {
      return this.create(this.p.classOf(s, []).cls!, this.given(n.list.map(e => this.settle(this.value(this.coerce(this.expr(e, null, Want.Borrow), this.ts.any), e.pos)))), n.pos);
    }
    if (s === this.p.lib("Array")) {
      if (n.list.length > 0 && !this.module.isUsual) this.fail("unsupported", "An array has no holes. Write new Array(n).fill(value)", n.pos);
      if (this.isErased && n.list.some(e => e.kind === K.Spread)) return this.invoke(new Callee(this.p.lib("$newList").node, this.p.lib("$newList").module, null, this.p.root, "$newList"), this.written(n), [], null, n.pos);
      if (n.list.some(e => e.kind === K.Spread)) this.fail("erased", "Whether this is a length cannot be told", n.pos);
      if (this.isErased) return n.list.length === 0 ? this.blank(this.ts.array(this.ts.any), n.pos) : this.callLib("$newList", n.list.map(e => this.settle(this.expr(e, this.ts.any, Want.Borrow))), n.pos);
      const told = n.list.length === 0 ? null : n.targs.length > 0 ? this.ts.array(this.p.resolve(n.targs[0], this.site)) : (this.literalTypes(expected).find(t => t.kind === TK.Array) ?? null);
      if (n.has(IS_FILLED) && told?.elem!.isNumber() === true && told!.elem!.lo <= 0 && told!.elem!.hi >= 0 && (!n.has(IS_COUNTED_AGAIN) || this.isPlainCount(n.list[0]))) return this.filled(n, new Node(K.Num, n.pos), expected);
      if (n.list.length > 0) return this.withHoles(n, told);
      const type = n.targs.length > 0 ? this.ts.array(this.p.resolve(n.targs[0], this.site)) : expected === null ? null : this.ts.owned(this.ts.viewed(expected));
      if (type === null || type.kind !== TK.Array) this.fail("type", "An empty array needs a type", n.pos);
      return this.blank(type, n.pos);
    }
    const args = this.written(n);
    const made = this.p.classOf(s, this.classArguments(s, n, args, expected));
    if (s === this.p.lib("Promise") && (this.module.isUsual || (this.module.seesMore && this.p.guest === null)) && args.length === 1) {
      const promise = this.settle(this.create(this.roomier(made).cls!, [], n.pos));
      this.method(promise, "$begin", args, [], null, n.pos);
      return promise;
    }
    if (s.module.isOrdinary && made.cls!.targs.includes(this.ts.never)) this.p.eraseNever(made.cls!);
    const wider = this.module.isOrdinary ? this.p.inside(this.p.placed(made)).cls : null;
    if (s.module.isLib && s.node.targs.length === 2 && args.at(0)?.node?.kind === K.Array) for (const pair of args[0].node!.list) this.pairsOf.set(pair, made);
    return this.create(wider?.sym === s ? wider! : made.cls!, args, n.pos);
  }

  private create(c: ClassInfo, args: Arg[], pos: i32): Val {
    if (this.p.isUntyped && args.length === 0 && c.sym === this.p.lib("$Record")) return this.create(c, this.given([this.value(this.number(4), pos)]), pos);
    const owner = this.p.declarer(c, "constructor");
    let self: Val;
    if (owner === null) {
      if (args.length > 0) this.fail("arity", "This is an argument too many", pos);
      self = this.makeObject(c, args, false, pos);
    } else {
      this.mustBeAccessible(owner, owner.members.get("constructor")!, "constructor", pos);
      const callee = this.constructorOf(owner);
      callee.makes = c;
      self = this.invoke(callee, args, [], null, pos);
      if (this.dead) return self;
    }
    const value = this.madeValue;
    this.initBetween(c, owner, self.v!);
    return c.isValue ? value! : self;
  }

  createWith(c: ClassInfo, args: Val[], pos: i32): Val {
    return this.create(c, this.given(args), pos);
  }
}
