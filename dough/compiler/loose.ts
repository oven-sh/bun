"use dough";
// Values whose type says little: `any`, and objects whose keys come and go
import { BY_KEY, F, K, Node, PERHAPS, T, isOfSymbol, isReserved } from "./ast.ts";
import { How, Join, Val, Want } from "./builder.ts";
import { Arg, Callee, Inference } from "./calls.ts";
import { INHERITED, Lack, isIndex } from "./exprs.ts";
import { CloProto, Module, Op, Place, Var } from "./ir.ts";
import { FROZEN, MORE, ORDER } from "./program.ts";
import { ClassInfo, Field, TK, Type } from "./types.ts";
import { IS_DRAINED, IS_HANDED, IS_SEEN, IS_SIFTED, IS_UNUSED } from "./marks.ts";
import { faceInNode, isContentWith, isStandard, membersOf, standardNames, WAYS_OF_ALL } from "./standard.ts";
import { IS_NATIVE, partsOf, sizeOfItems } from "./sugar.ts";
import { arityOf, kindOf } from "./border.ts";
import { BOUND } from "./plainer.ts";
import { INVOKES, WHERE, invoker } from "./untyped.ts";
import { ASKS, MADE_PLAINLY, TYPED } from "./opened.ts";
import { BEYOND, hidesMethod, nameOfFunction, Usual } from "./usual.ts";

/** What is known of an object literal so far */
class Parts {
  readonly names: string[] = [];
  readonly values: Val[] = [];
  readonly mayLack: boolean[] = [];
  /** The keys, if that takes running. Those of the names from `counted` on are still to be added. */
  keys: Val | null = null;
  counted = 0;
  /** Something has been spread that only passes for what is declared. */
  isBorne = false;
  /** What has been copied keeps a type of one value. */
  readonly tags = new Set<Val>();
  /** By optional properties */
  readonly replaced = new Set<string>();
  /** What has been added to what is spread, and how many names there were then */
  readonly added: Val[] = [];
  readonly addedAt: int[] = [];
  readonly counts: Val[] = [];
  readonly areFirst: boolean[] = [];
  /** The names in the order in which they are given, with `?` before those that may be missing, and how many had been given then */
  readonly given: string[] = [];
  readonly givenAt: int[] = [];

  clone(): Parts {
    const c = new Parts();
    c.names.push(...this.names);
    c.values.push(...this.values);
    c.mayLack.push(...this.mayLack);
    c.keys = this.keys;
    c.counted = this.counted;
    c.isBorne = this.isBorne;
    for (const tag of this.tags) c.tags.add(tag);
    for (const name of this.replaced) c.replaced.add(name);
    c.added.push(...this.added);
    c.addedAt.push(...this.addedAt);
    c.counts.push(...this.counts);
    c.areFirst.push(...this.areFirst);
    c.given.push(...this.given);
    c.givenAt.push(...this.givenAt);
    return c;
  }
}

/** Its type does not depend on what is read. */
function isMadeHere(n: Node): boolean {
  if (n.kind === K.Array || n.kind === K.Object) return n.list.every(e => isMadeHere(e.kind === K.Prop ? e.b! : e));
  if (n.kind === K.Call && n.a!.kind === K.Dot) return n.a!.a!.kind === K.New ? n.a!.str === "fill" && n.list.every(isMadeHere) : TYPED.includes(n.a!.a!.str);
  if (n.kind === K.Call) return n.a!.str === "Number" || n.a!.str === "String";
  return n.kind === K.Num || n.kind === K.Str || n.kind === K.Template || n.kind === K.New || (n.kind === K.Binary && [T.Minus, T.Star, T.Slash, T.Percent].includes(n.op));
}

/** What they hold is in no property. */
const UNAFFECTED = ["Map", "Set", "WeakMap", "WeakSet", "Date", "Promise"];

const LISTEN = ["on", "once", "addListener", "prependListener", "prependOnceListener", "addEventListener"];
const FILLING = ["push", "unshift", "splice", "fill", "set", "add"];

/** `[]`, `[[], []]` */
function isHollow(n: Node): boolean {
  return n.kind === K.Array && n.list.every(isHollow);
}

export abstract class Loose extends Usual {
  generator: Var | null = null;
  private vague(val: Val): Val {
    return val.type.kind === TK.Never ? val : this.value(this.coerce(val, this.ts.any), val.pos);
  }

  private settledArguments(args: Arg[]): Arg[] {
    return args.map(a => {
      if (a.val !== null || a.node!.kind === K.Func || (a.node!.kind === K.Array && this.p.guest === null && isHollow(a.node!))) return a;
      const given = a.spreads ? this.expr(a.node!.a!, null, Want.Borrow) : this.laxly(a.node!, null, Want.Borrow, Lack.Look), isNew = this.isErased && !a.spreads && given.clo === null && (this.isFresh(given) || this.p.isPassing(given.type));
      const made = new Arg(null, this.settle(isNew ? this.vague(given) : this.lend(given)));
      made.spreads = a.spreads;
      return made;
    });
  }

  private again(args: Arg[]): Arg[] {
    return args.map(a => {
      const copy = new Arg(a.node, a.node === null ? a.val : null);
      copy.spreads = a.spreads;
      return copy;
    });
  }

  private heldIn(t: Type): Type | null {
    return t.cls?.sym === this.p.lib("$Held") ? t.cls!.targs[0] : t.cls?.sym === this.p.lib("$HeldCode") ? this.ts.fn([], [], 0, this.ts.any) : null;
  }

  private isOpen(held: Type | null): boolean {
    return this.p.isUntyped && held !== null && held.cls?.sym === this.p.lib("$Open");
  }

  /** The number for the name that `key` is, or null */
  private atomFor(key: Val): Val | null {
    const atom = key.type.lit && key.type.kind === TK.Str ? this.p.atomOf(key.type.str, isOfSymbol(key.type.str)) : 0;
    return atom === 0 ? null : this.value(this.number(atom), key.pos);
  }

  private propertyOfFunction(held: Val, key: Val): Val {
    const pos = held.pos, atom = this.atomFor(key), f = (): Val => this.member(held, "f", null, pos), name = key.type.lit ? key.type.str : "";
    if (this.isOpen(this.heldIn(held.type))) return atom === null ? this.callLib("$givenTo", [held, key], pos) : this.callMethod(f(), "$read", [atom], pos);
    if ((name === "name" || name === "length") && held.type.cls!.targs.length === 0) return this.dynamic("get", [this.vague(held), key], pos);
    if (name === "name" || name === "length") return this.orTrap(() => this.callLib("$" + name + "OfHeld", [held, this.callLib(name === "name" ? "$markedName" : "$lengthIn", [f()], pos)], pos), pos);
    return atom !== null && isOfSymbol(name) ? this.callLib("$givenAt", [held, atom], pos) : this.callLib("$givenTo", [held, key], pos);
  }

  private withoutTuples(args: Arg[]): Arg[] {
    return args.flatMap<Arg>(a => (a.spreads && a.val !== null && this.shapeOf(a.val.type).cls?.isTuple === true ? this.given(this.shapeOf(a.val.type).cls!.fields.map(f => this.member(a.val!, f.name, null, a.val!.pos))) : [a]));
  }

  /** What is called and the call, as the program has them, or null if nobody asks */
  private whereCalled(call: Node | null, pos: i32): Val | null {
    if (this.fn.name.startsWith(INVOKES)) return this.p.catches() ? this.expr(WHERE, null, Want.Borrow) : null;
    if (!this.isWatched()) return null;
    const texts = call?.kind === K.Call && call!.a !== null ? [this.spoken(call!.a!), this.spoken(call!)] : [""];
    return this.textOf(texts.includes("") ? "" : texts.join("\n"), pos);
  }

  notCallable(made: Val, call: Node | null, pos: i32): Val {
    const where = this.p.isUntyped ? this.whereCalled(call, pos) : null;
    if (where !== null) return this.callLib("$notToCallAt", [this.vague(made), where], pos);
    const shape = this.shapeOf(made.type), isPlain = this.isPrimitive(shape) || shape.isNullish() || shape.kind === TK.Array || this.isRecord(shape) || (shape.kind === TK.Struct && shape.cls!.sym === null);
    if (!this.isWatched() || !isPlain || call?.kind !== K.Call || call!.a === null || (call!.pos !== pos && (call!.a!.a?.kind !== K.As || call!.a!.a!.a!.pos !== pos))) return this.trapped("not a function", pos);
    const texts = [this.spoken(call!.a!), this.spoken(call!)], g = this.ts.guesses!;
    if (texts.includes("") && !g.hasNoMessage) g.hasNoMessage = g.hasNewBearers = true;
    return this.callLib("$notToCall", [made, ...texts.map(text => this.textOf(text, pos))], pos);
  }

  private asAnything(args: Arg[]): Val[] {
    const all = args.some(a => a.spreads) || args.length > 4 ? [this.gathered(this.settledArguments(args)).val!] : args.map(a => a.val ?? this.laxly(a.node!, this.ts.any, Want.Borrow, Lack.Look));
    return all.map((v, i) => (all.length < args.length || args[i].spreads ? this.settle(v) : this.settle(this.vague(v))));
  }

  /** One function for all calls of a method of that name */
  /** If `owner` is given, it is what `ownerOf` says, and the library calls as the program would. */
  private invoked(self: Val, name: string, args: Arg[], call: Node | null, owner: string = ""): Val {
    const module = owner !== "" ? this.p.main! : this.p.isOfNode(this.module) ? (this.shared().homeOfInvokers ??= this.module) : this.module;
    const isList = args.some(a => a.spreads) || args.length > 4, key = module.path + " " + owner + " " + name + (isList ? "*" : String(args.length)), pos = self.pos, names = isList ? ["all"] : args.map((_, i) => "a" + i);
    if (!this.shared().invokers.has(key)) this.shared().invokers.set(key, invoker(name, names, isList, pos));
    const given = this.asAnything(args).map(v => this.vague(v));
    return this.invoke2(new Callee(this.shared().invokers.get(key)!, module, null, this.p.root, INVOKES + name + (owner === "" ? "" : " of " + owner)), this.given([self, this.whereCalled(call, pos) ?? this.textOf("", pos), ...given]), new Inference([], module, this.p.root), pos);
  }

  private answers(t: Type, name: string): boolean {
    return this.offers(t, name) || (name === "push" && this.offers(t, "pop"));
  }

  private aside(made: Val, key: Val): Val {
    const atom = this.atomFor(key);
    if (!key.type.lit) return this.callLib("$beyondUnknown", [this.vague(made), this.vague(key)], key.pos);
    return this.callLib(atom === null ? "$beyond" : "$beyondAt", [this.vague(made), atom ?? key], key.pos);
  }

  private isPlainName(key: Type): boolean {
    return this.p.isUntyped && this.p.guest === null && key.lit && key.kind === TK.Str && !isReserved(key.str) && !isIndex(key.str);
  }

  /** For all that `asMade` has no arm for */
  private ofTheRest(x: Val, key: Val): Val {
    return !this.isPlainName(key.type) ? this.aside(x, key) : this.callLib("$ofTheRest", [this.vague(x), key, this.atomFor(key) ?? this.value(this.number(0), key.pos)], key.pos);
  }

  private isErrorWithRecord(t: Type): boolean {
    return this.p.opensClasses && this.takesProperties(t) && t.cls!.module!.isLib && t.cls!.extendsClass(this.p.classOf(this.p.lib("Error"), []).cls!);
  }

  /** The class itself has nothing by that name, which `ofTheRest` finds out as well. */
  private isLeftOver(t: Type, key: Type, isCalled: boolean): boolean {
    const name = key.str;
    if (!this.isPlainName(key) || t.cls?.module?.isLib !== true) return false;
    if (this.isErrorWithRecord(t)) return isCalled ? !this.offers(t, name) && !INHERITED.includes(name) : this.isInRecord(t, name);
    if (!this.takesSides(t) || INHERITED.includes(name) || name.startsWith("__") || !this.isBuiltIn(this.shapeOf(t), " ")) return false;
    return this.isKept(t, name) || !(this.answers(t, name) || (isCalled && [0, 1, 2, 3, 4].some(count => this.hasMember(t, name + "$" + count))));
  }

  /** What it is most likely to be is asked first. */
  private methodOfUntyped(self: Val, name: string, args: Arg[], isPlain: boolean = false): Val {
    const ts = this.ts, pos = self.pos, call = this.calling, v = this.rvalue(self), isEarly = this.p.words.has("Proxy()") && !isPlain && args.some(a => a.val === null && !this.isCalm(a.node!));
    const replaces = (n: Node): boolean => (n.kind === K.Assign && n.a!.kind === K.Dot && n.a!.str === name) || (n.kind !== K.Func && partsOf(n).some(replaces));
    if (!isPlain && !standardNames().includes(" " + name + " ") && args.some(a => a.val === null && (this.p.computed.has(name) ? a.node!.kind !== K.Func && !this.isCalm(a.node!) : replaces(a.node!)))) {
      const found = this.settle(this.member(this.value(v, pos), name, null, pos)), settled = this.settledArguments(args);
      this.calling = call;
      return this.callLoosely(found, settled, pos, this.value(v, pos));
    }
    const early = isEarly ? this.settle(this.callLib("$wayThrough", [this.value(v, pos), this.textOf(name, pos), this.value(this.boolean(isOfSymbol(name)), pos)], pos)) : null, given = this.settledArguments(args), j = new Join();
    if (early !== null) {
      const yes = this.target(), no = this.target();
      this.branchOnTruth(this.callLib("$isThrough", [this.value(v, pos)], pos), yes, no);
      this.start(yes);
      this.calling = call;
      this.arm(j, this.callLoosely(early, this.again(given), pos, this.value(v, pos)));
      this.start(no);
    }
    const named = self.likely !== null && this.p.declarer(self.likely.cls!, name) !== null && !this.p.isOverridden(name) ? [self.likely] : [];
    const likely = named.length > 0 ? named : [ts.array(ts.any), ts.str, this.p.classOf(this.p.lib("Map"), [ts.any, ts.any])].map(t => this.p.placed(t)).filter(t => this.answers(t, name) && name !== "toString" && !this.isKept(this.shapeOf(t), name));
    if (name === "call" && given.at(0)?.spreads === false) {
      const yes = this.target(), no = this.target();
      this.branchOnTruth(this.callLib("$isCalledPlainly", [this.value(v, pos)], pos), yes, no);
      this.start(yes);
      this.arm(j, this.callLoosely(this.value(v, pos), this.again(given.slice(1)), pos, this.asAnything(this.again(given.slice(0, 1)))[0]));
      this.start(no);
    }
    if (this.p.isOverridden(name) && !isPlain) {
      const yes = this.target(), no = this.target();
      this.branchOnTruth(this.callLib("$isOverriddenIn", [this.value(v, pos), this.textOf(name, pos)], pos), yes, no);
      this.start(yes);
      this.calling = call;
      this.arm(j, this.callLoosely(this.aside(this.value(v, pos), this.textOf(name, pos)), this.again(given), pos, this.value(v, pos)));
      this.start(no);
    }
    for (const t of likely) {
      const yes = this.target(), no = this.target(), made = (): Val => this.value(this.convert(v, t, How.Proven, pos), pos);
      this.plainBranch(this.test(v, t, pos), yes, no, pos);
      this.start(yes);
      this.callsPlainly = true;
      try {
        this.arm(j, this.orElse(() => this.vague(this.method(made(), name, this.again(given), [], null, pos)), () => this.invoked(this.value(v, pos), name, this.again(given), call), true));
      } finally {
        this.callsPlainly = false;
      }
      this.start(no);
    }
    this.arm(j, this.invoked(this.value(v, pos), name, this.again(given), call));
    return this.finish(j, null, Want.Auto, pos);
  }

  callLoosely(f: Val, written: Arg[], pos: i32, self: Val | null): Val {
    const args = this.p.isUntyped ? this.withoutTuples(written) : written;
    if (this.p.isUntyped) {
      const call = this.calling?.pos === pos ? this.calling : null, it = this.settle(this.vague(f)), on = this.settle(this.vague(self ?? this.nothing(pos))), all = this.asAnything(args), where = this.whereCalled(call, pos);
      if (where !== null || (this.module.isLib && this.p.catches())) this.callLib("$mustBeCalled", [it, where ?? this.textOf("", pos)], pos);
      return this.callLib(args.some(a => a.spreads) || args.length > 4 ? "$callAll" : "$call" + args.length, [it, on, ...all], pos);
    }
    const call = this.calling, given = this.settledArguments(args);
    return this.asMade(this.settle(f), made => {
      const type = this.heldIn(made.type);
      if (type?.kind !== TK.Fn) return this.notCallable(made, call, pos);
      const all = this.again(given);
      while (all.length < type.required && !all.some(a => a.spreads)) all.push(new Arg(null, this.nothing(pos)));
      return this.orTrap(() => this.vague(this.callValue(this.member(made, "f", null, pos), all, pos, self)), pos);
    });
  }

  /** The list that `map` makes is new, so it is made as what is wanted. */
  mappedFor(expected: Type | null, self: Val, name: string, args: Arg[]): Val | null {
    const f = args.length === 1 ? args[0].node : null, list = expected === null ? null : this.shapeOf(expected);
    if ((this.p.isUntyped && (!this.p.isMixed || this.isErased || this.isWatched())) || name !== "map" || this.p.words.has("%own map") || f?.kind !== K.Func || f!.b !== null || f!.has(F.Async | F.Star) || !(isMadeHere(f!.a!) || (f!.a!.kind === K.Call && this.module.written >= 0 && !this.module.open.has(f!.a!))) || list?.kind !== TK.Array || list!.elem!.kind === TK.Any || expected!.isView()) return null;
    this.p.givingAny.delete(f!);
    if (this.p.isMixed) return this.value(this.coerce(this.method(this.value(this.coerceHow(self, this.p.placed(this.ts.array(this.ts.any), true), How.Cast), self.pos), name, args, [], list, self.pos), expected!), self.pos);
    return this.asMade(this.settle(self), made => {
      if (this.shapeOf(made.type).kind === TK.Array) return this.value(this.coerce(this.method(made, name, this.again(args), [], list, self.pos), expected!), self.pos);
      return this.hasMember(made.type, name) || this.hasMember(made.type, "$traps") ? this.fail("type", "unknown is not assignable to " + expected!.toString(), self.pos) : this.trapped("map is not a function", self.pos);
    });
  }

  numberSaidAt(n: Node, list: Type): Val {
    const pos = n.pos, obj = this.settle(this.object(n)), at = this.settle(this.expr(n.b!, null, Want.Borrow)), isPlain = !this.isTypedList(list);
    if (!at.type.isNumber() || (isPlain && at.type.kind !== TK.Int) || (obj.type !== list && obj.type.kind !== TK.Any)) return this.element(obj, at, pos);
    if (obj.type === list) return this.callLib("$readNumber", [obj, at], pos);
    const v = this.rvalue(obj), j = new Join(), yes = this.target(), no = this.target();
    this.plainBranch(this.test(v, list, pos), yes, no, pos);
    this.start(yes);
    const made = this.value(this.convert(v, list, How.Proven, pos), pos);
    this.arm(j, this.vague(isPlain ? this.callLib("$readNumber", [made, at], pos) : this.itemOr(made, at, no, pos, n)));
    this.start(no);
    this.cur.cold = true;
    this.arm(j, this.dynamic("get", [obj, this.asKey(at)], pos));
    return this.finish(j, null, Want.Auto, pos);
  }

  asLikely(obj: Val, name: string, value: Val | null): Val {
    const pos = obj.pos, v = this.rvalue(obj), key = this.textOf(name, pos), j = new Join(), yes = this.target(), no = this.target();
    this.plainBranch(this.test(v, obj.likely!, pos), yes, no, pos);
    this.start(yes);
    const made = this.value(this.convert(v, obj.likely!, How.Proven, pos), pos);
    this.arm(j, value === null ? this.vague(this.property(made, key)) : this.setProperty(made, key, value.type.isNumber() && obj.likely!.cls!.field(name)!.type.isNumber() ? value : this.vague(value)));
    this.start(no);
    this.cur.cold = true;
    this.arm(j, value === null ? this.dynamic("get", [this.value(v, pos), key], pos) : this.dynamic("set", [this.value(v, pos), key, this.vague(value)], pos));
    return this.finish(j, null, Want.Auto, pos);
  }

  methodOfAny(self: Val, name: string, args: Arg[]): Val {
    for (const a of ["map", "flatMap", "reduce", "reduceRight"].includes(name) && (!this.isUntyped || this.p.isMixed) ? args : []) if (a.node?.kind === K.Func && a.node!.b === null && !a.node!.has(F.Async | F.Star)) this.p.givingAny.add(a.node!);
    if (this.isUntyped && !this.fn.name.startsWith(INVOKES)) return this.methodOfUntyped(self, name, args);
    if (this.p.isUntyped && this.module.isLib && args.length === 0 && self.clo === null && !this.fn.name.startsWith(INVOKES)) return this.invoked(self, name, args, null);
    if (this.p.isUntyped && this.module.isLib && name === "call" && args.at(0)?.spreads === false) return this.callLoosely(self, args.slice(1), self.pos, this.asAnything(args.slice(0, 1))[0]);
    const call = this.calling, obj = this.settle(self.clo === null ? self : this.value(this.coerce(self, this.ts.any), self.pos)), given = this.settledArguments(args), pos = self.pos;
    const listener = LISTEN.includes(name) && this.p.guest === null ? given.at(1) : undefined;
    if (listener?.val === null && listener!.node!.kind === K.Func) given[1] = new Arg(null, this.settle(this.value(this.rvalue(this.expr(listener!.node!, null, Want.Own)), pos)));
    if (name.startsWith("reduce") && given.length === 2 && given[1].val?.type.isNullish() === true && this.p.guest === null) given[1].val = this.settle(this.vague(given[1].val!));
    const owner = this.fn.name.startsWith(INVOKES) ? (this.fn.name.endsWith(" of _View") ? "$View" : (this.fn.name.split(" of ").at(1) ?? "")) : "", count = args.length;
    const added = (): Val => this.callLoosely(this.ofTheRest(obj, this.textOf(name, pos)), this.again(given), pos, obj), isOfAll = ["hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable"].includes(name);
    return this.asMade(obj, made => {
      if (made.type.isNullish()) return this.trapped("null or undefined", pos);
      this.calling = call;
      if (this.hasMember(made.type, "$traps")) return this.method(made, "$invoke", [...this.given([isOfSymbol(name) ? this.callLib("$symbolThrough", [this.textOf(name, pos)], pos) : this.textOf(name, pos)]), ...this.again(given)], [], null, pos);
      if (this.mayHaveSide(made) && !this.hasMember(made.type, name) && !this.answers(made.type, name) && !this.hasMember(made.type, name + "$" + args.length) && (isOfAll || (isOfSymbol(name) && name !== "@@iterator") || !this.isBuiltIn(this.shapeOf(made.type), name))) return added();
      if (this.isWatched() && !this.isRecord(made.type) && (!this.hasMember(made.type, name) || made.type.kind === TK.Bool) && !this.mayBeAdded(made.type, name) && this.heldIn(made.type) === null && !this.isOpenError(made.type) && !this.isBuiltIn(this.shapeOf(made.type), name)) return this.notCallable(this.nothing(pos), call, pos);
      if (this.isOpenRecord(made.type)) return this.module.isLib ? this.method(made, name, this.again(given), [], null, pos) : this.methodOfRecord(made, name, this.again(given), pos);
      if (this.isUntyped && name.startsWith("$") && this.heldIn(made.type) === null) return this.callLoosely(this.dynamic("get", [this.vague(made), this.textOf(name, pos)], pos), this.again(given), pos, made);
      if (this.isRecord(made.type) && name !== "hasOwnProperty" && name !== "toString") return this.orTrap(() => this.callKept(this.callMethod(made, "$get", [this.textOf(name, pos)], pos), given, made), pos);
      if (this.heldIn(made.type) !== null) return this.onHeld(this.settle(made), name, given);
      if (this.isOpenError(made.type) && !this.offers(made.type, name)) return this.callLoosely(this.dynamic(isOfSymbol(name) ? "bySymbol" : "get", [this.vague(made), this.textOf(name, pos)], pos), this.again(given), pos, made);
      const isSum = name.startsWith("reduce") && given.length === 1 && !given[0].spreads && this.shapeOf(made.type).kind === TK.Array && !this.shapeOf(made.type).elem!.isNumber() && this.shapeOf(made.type).elem!.kind !== TK.Any && this.p.guest === null;
      if (isSum) return this.method(made, "$reduced", [...this.again(given), ...this.given([this.value(this.number(name === "reduce" ? 1 : -1), pos)])], [], null, pos);
      const item = name === "concat" && this.shapeOf(made.type).kind === TK.Array && this.p.guest === null ? this.shapeOf(made.type).elem! : this.ts.any, fits = (t: Type): boolean => this.ts.isSubtype(this.shapeOf(t).kind === TK.Array ? this.shapeOf(t).elem! : this.ts.owned(t), item);
      if (item.kind !== TK.Any && !given.every(a => !a.spreads && a.val !== null && fits(a.val.type))) return this.vague(this.method(made, "$concatAny", this.again(given), [], null, pos));
      this.shared().tentative++;
      try {
        const isUnit = name === "charCodeAt" && made.type.kind === TK.Str && given.length === 1 && this.p.guest === null;
        const call = (): Val => this.vague(this.handedOn(made, name, this.method(made, isUnit ? "$unitOrNaN" : name, this.again(given), [], null, pos)));
        return FILLING.includes(name) && given.at(-1)?.val?.type.isNullish() === true && this.answers(made.type, name) && this.armNow !== "" && this.module.isUsual ? this.orElse(call, () => this.beyondTypes("this does not take such a value", pos, "+*"), false) : this.orTrap(call, pos);
      } finally {
        this.shared().tentative--;
      }
    }, t => this.hasOwnWay(t, name, count, owner), this.p.isUntyped ? added : null, "." + name);
  }

  private hasOwnWay(t: Type, name: string, count: int, owner: string): boolean {
    const isOwned = (by: string): boolean => by === owner || (owner === "$View" && (by === "Buffer" || (by.endsWith("Array") && by !== "Array")));
    if (owner === "" && this.isLeftOver(t, this.ts.strLit(name), true)) return false;
    if (owner === "Array") return t === this.p.placed(this.ts.array(this.ts.any));
    if (owner === "$View" && this.isOnlyForBytes(this.shapeOf(t), name)) return false;
    return owner !== "" ? isOwned(this.ownerOf(t, name)) : this.p.isUntyped && t.kind === TK.Bool && !this.isBuiltIn(t, name) ? false : !this.p.isUntyped || this.hasMember(t, "$traps") || INHERITED.includes(name) || this.isRecord(t) || (this.heldIn(t) !== null && (this.heldIn(t)!.kind !== TK.Fn || ["call", "apply", "bind"].includes(name))) || this.answers(t, name) || this.hasMember(t, name + "$" + count) || this.takesProperties(t) || t.isNullish() || (this.heldIn(t) === null && this.isBuiltIn(this.shapeOf(t), name));
  }

  /** What the library has just made goes over without opening its type. */
  private handedOn(self: Val, name: string, made: Val): Val {
    const generator = this.p.lib("Generator"), isStep = (t: Type): boolean => t.kind === TK.Struct && t.cls!.sym === null;
    if (!this.p.isMixed || this.dead || this.shapeOf(self.type).cls?.module?.isUsual === true) return made;
    if (self.type.cls?.sym === generator) return ["next", "return", "throw"].includes(name) && made.type.kind === TK.Union && made.type.members.some(isStep) ? this.perMember(made, Want.Own, m => this.vague(isStep(m.type) ? this.filledFrom(m, m.type) : m)) : made;
    return made.type.cls?.sym === generator && made.type.cls!.targs[0].kind !== TK.Any && ["keys", "values", "entries", "@@iterator", "matchAll"].includes(name) ? this.callLib("$handedOn", [made], made.pos) : made;
  }

  private filledFrom(val: Val, from: Type): Val {
    const whole = this.settle(val), made = this.createWith(this.p.recordOf(this.ts.any).cls!, [], val.pos);
    this.callGeneric("$fillFrom", [from], [made, whole], val.pos);
    return made;
  }

  /** A record may keep functions among other things. */
  private callKept(f: Val, given: Arg[], self: Val): Val {
    const one = (m: Val): Val => this.vague(this.callValue(m, this.again(given), f.pos, self));
    if (this.p.guest !== null || f.type.members.filter(m => !m.isNullish()).length < 2) return one(f);
    return this.perMember(f, Want.Borrow, m => (m.type.kind === TK.Fn ? this.orTrap(() => one(m), f.pos) : this.trapped("not a function", f.pos)));
  }

  private onHeld(held: Val, name: string, given: Arg[]): Val {
    const pos = held.pos, j = new Join();
    if (this.p.isUntyped && ["call", "apply", "bind"].includes(name)) {
      const yes = this.target(), no = this.target();
      this.branchOnTruth(this.callLib("$hasWay", [held, this.textOf(name, pos)], pos), yes, no);
      this.start(yes);
      this.arm(j, this.callLoosely(this.propertyOfFunction(held, this.textOf(name, pos)), this.again(given), pos, held));
      this.start(no);
    }
    if (name === "call" && given.at(0)?.spreads === true) this.arm(j, this.callLib("$callWith", [held, this.gathered(this.again(given)).val!], pos));
    else if (name === "bind" && this.p.isUntyped) this.arm(j, this.callLib("$bindTo", [this.vague(held), this.gathered(this.again(given)).val!], pos));
    else if (name === "call") this.arm(j, this.callLoosely(held, given.slice(1), pos, given.at(0)?.val ?? null));
    else this.arm(j, this.orTrap(() => this.methodOfHeld(held, name, this.again(given)), pos));
    return this.finish(j, null, Want.Auto, pos);
  }

  private methodOfHeld(held: Val, name: string, args: Arg[]): Val {
    const inner = this.member(held, "f", null, held.pos), isOpen = this.isOpen(inner.type), isReflective = name === "apply" || name === "bind";
    if (this.p.isUntyped && name === "apply" && (isOpen || args.some(a => a.spreads))) return this.callLib("$applyWith", [this.vague(held), this.gathered(args).val!], held.pos);
    if (isOpen && isReflective) return this.vague(this.reflectively(this.settle(this.callGeneric("$calling", [this.ts.fn([this.p.placed(this.ts.array(this.ts.any))], [false], 0, this.ts.any, true)], [held], held.pos)), name, args, held.pos));
    if (isReflective && inner.type.kind === TK.Fn) return this.vague(this.reflectively(inner, name, args, held.pos));
    if ((inner.type.kind !== TK.Fn && !isOpen) || isReflective) return this.vague(this.method(inner, name, args, [], null, held.pos));
    return this.callLoosely(this.p.isUntyped ? this.propertyOfFunction(held, this.textOf(name, held.pos)) : this.callLib("$givenTo", [held, this.textOf(name, held.pos)], held.pos), args, held.pos, held);
  }

  /** `x.name?.()` */
  callIfThere(f: Node, call: Node): Val {
    const self = this.settle(this.vague(this.owner(f))), j = new Join(), yes = this.target(), no = this.target();
    this.branchOnTruth(this.callLib("$isAllItsOwn", [self], f.pos), yes, no);
    this.start(yes);
    this.arm(j, this.callLoosely(this.present(this.settle(this.member(self, f.str, null, f.pos))), this.written(call), call.pos, self));
    this.start(no);
    this.present(this.callLib("$canBeCalled", [self, this.textOf(f.str, f.pos)], f.pos));
    this.calling = call;
    this.arm(j, this.vague(this.method(self, f.str, this.written(call), [], null, call.pos)));
    return this.finish(j, null, Want.Auto, call.pos);
  }

  /** `Array.prototype[name].call(self, ...args)` */
  borrowed(self: Val, name: string, args: Arg[], pos: i32): Val {
    if (this.shapeOf(self.type).kind === TK.Array && !this.p.words.has("%reified Array")) {
      this.callsPlainly = !this.p.words.has("%patch " + name);
      try {
        return this.method(self, name, args, [], null, pos);
      } finally {
        this.callsPlainly = false;
      }
    }
    const obj = this.settle(this.vague(self)), given = this.settledArguments(args), list = this.p.placed(this.ts.array(this.ts.any)), j = new Join(), yes = this.target(), no = this.target();
    this.branchOnTruth(this.callLib("$isPlainList", [obj], pos), yes, no);
    this.start(yes);
    this.arm(j, this.vague(this.method(this.value(this.convert(this.rvalue(obj), list, How.Proven, pos), pos), name, this.again(given), [], null, pos)));
    this.start(no);
    this.arm(j, this.callLoosely(this.memberOf(list, name, pos), this.again(given), pos, obj));
    return this.finish(j, null, Want.Auto, pos);
  }

  /** A method of strings that may leave it to its first argument */
  byProtocol(self: Val, name: string, args: Arg[], pos: i32): Val {
    const obj = this.settle(self), given = this.settledArguments(args), plainly = (all: Arg[]): Val => {
      this.hasAskedPattern = true;
      return this.method(obj, name, all, [], null, pos);
    };
    const first = this.settle(this.vague(given[0].val!)), key = "@@" + (name === "replaceAll" ? "replace" : name);
    if (!isStandard("RegExp", key)) return plainly([new Arg(null, this.callLib("$noPattern", [first, this.textOf(name, pos)], pos)), ...this.again(given.slice(1))]);
    const way = this.settle(this.callLib("$protocolOf", [first, this.textOf(name, pos), this.textOf(key, pos)], pos)), j = new Join(), yes = this.target(), no = this.target();
    this.branchOnTruth(way, yes, no);
    this.start(yes);
    this.arm(j, this.callLoosely(way, [new Arg(null, obj), ...this.again(given.slice(1, 2))], pos, first));
    this.start(no);
    this.arm(j, this.vague(plainly(this.again(given))));
    return this.finish(j, null, Want.Auto, pos);
  }

  /** `use` gets the class that `val` is. */
  classHeldBy(val: Val, use: (meta: Val) => Val, making: Node | null = null): Val {
    const held = this.settle(val), text = making !== null && this.isWatched() ? this.spokenNew(making) : "";
    const otherwise = (): Val => (text === "" ? this.trapped("not a class", val.pos) : this.callLib("$makesNothing", [held, this.textOf(text, val.pos)], val.pos));
    return this.asMade(held, made => (this.heldIn(made.type)?.cls?.isMeta === true ? use(this.settle(this.member(made, "f", null, val.pos))) : otherwise()), t => this.heldIn(t)?.cls?.isMeta === true, otherwise);
  }

  /** What replaces a method of the library has types of its own. */
  methodByClass(self: Val, name: string, args: Arg[], targs: Node[], expected: Type | null): Val {
    const obj = this.settle(self), given = this.settledArguments(args);
    return this.asMade(obj, made => this.method(made, name, this.again(given), targs, expected, self.pos));
  }

  /** `made[key]` */
  private property(made: Val, key: Val): Val {
    if (!key.type.lit || key.type.kind !== TK.Str || !this.p.isOverridden(key.type.str) || !this.mayHaveSide(made)) return this.propertyAsMade(made, key);
    const j = new Join(), yes = this.target(), no = this.target();
    this.branchOnTruth(this.callLib("$isOverriddenIn", [this.vague(made), key], made.pos), yes, no);
    if (this.start(yes)) this.arm(j, this.aside(made, key));
    if (this.start(no)) this.arm(j, this.vague(this.propertyAsMade(made, key)));
    return this.finish(j, this.ts.any, Want.Borrow, made.pos);
  }

  private isUnheardOf(t: Type, key: Val): boolean {
    const shape = this.shapeOf(t), name = key.type.str;
    if (this.hasMember(t, "$traps")) return false;
    if (this.heldIn(t)?.kind === TK.Fn) return !key.type.lit || (name !== "name" && name !== "length");
    if (!key.type.lit || key.type.kind !== TK.Str || isIndex(name) || t.isNullish() || this.isRecord(t) || this.heldIn(t) !== null || this.takesProperties(t)) return false;
    return shape.cls?.module?.isUsual === true ? !this.hasMember(shape, name) && !this.isBuiltIn(shape, name) : name.startsWith("$") || (!this.isBuiltIn(shape, name) && (this.isKept(shape, name) || !this.hasMember(shape, name)));
  }

  private propertyAsMade(made: Val, key: Val): Val {
    const shape = this.shapeOf(made.type), pos = made.pos, isName = key.type.lit && key.type.kind === TK.Str;
    if (shape.isNullish()) return this.trapped("null or undefined", pos);
    made.isExact ||= this.takesProperties(shape);
    if (this.p.isUntyped && (this.heldIn(shape)?.kind === TK.Fn || this.isOpen(this.heldIn(shape)))) return this.propertyOfFunction(made, key);
    if (isName && key.type.str === "prototype" && this.heldIn(shape)?.cls?.isMeta === true && this.p.words.has("%asks for a prototype")) this.p.asksTooMuch(0, this.module, pos);
    if (isName && this.heldIn(shape)?.cls?.isMeta === true && !isStandard("function", key.type.str)) return this.callLib("$givenTo", [made, key], pos);
    const held = this.heldIn(shape), isOwn = held !== null && isName && (held.kind !== TK.Fn || key.type.str === "name" || key.type.str === "length");
    if (held !== null) return isOwn ? this.orTrap(() => this.vague(held.kind === TK.Fn ? this.callLib("$" + key.type.str + "In", [this.member(made, "f", null, pos)], pos) : this.member(this.member(made, "f", null, pos), key.type.str, null, pos)), pos) : this.callLib("$givenTo", [made, key], pos);
    if (this.isRecord(shape)) return this.vague(this.callMethod(made, "$get", [this.plainKey(key)], pos));
    if (isName && this.p.opensClasses && this.takesProperties(shape) && this.isInRecord(shape, key.type.str)) return this.callMethod(made, "$addedBy", [key], pos);
    const isList = shape.kind === TK.Str || shape.elem !== null || shape.cls?.isTuple === true;
    const items = shape.kind === TK.Class ? shape.cls!.field("$items") : null, list = this.shapeOf(items?.type ?? shape);
    if (!isName && items !== null && !key.type.isNumber() && this.p.guest === null && list.kind === TK.Array) return this.callLib("$partOfMatch", [made, key, this.value(this.boolean(this.mayHaveSide(made)), pos)], pos);
    if (!isName && (isList || items !== null) && this.mayHaveSide(made)) return this.callLib("$itemOrMore", [items === null ? made : this.fieldOf(made, items, pos), key, this.vague(made), made], pos);
    if (!isName && this.isPrimitive(shape) && this.mayHaveSide(made)) return this.callLib("$memberOrMore", [made, key, this.vague(made)], pos);
    if (!isName && !isList && !key.type.isNumber() && this.isPrimitive(shape) && !this.p.isUntyped && this.p.guest === null) return this.callLib("$mustNotBeAmong", [this.text(key), this.textOf(this.namesBuiltInto(shape), pos)], pos), this.vague(this.nothing(pos));
    if ((!isName || isIndex(key.type.str)) && (isList || items !== null)) return this.callLib("$itemOfAny", [items === null ? made : this.fieldOf(made, items, pos), isName ? this.value(this.number(Number(key.type.str)), pos) : key], pos);
    if (!isName && key.type.isNumber() && this.isPrimitive(shape)) return this.vague(this.nothing(pos));
    if (!isName) return this.orTrap(() => this.vague(this.byKey(made, key, pos) ?? this.trapped("no such member", pos)), pos);
    const name = key.type.str, isKept = this.isKept(shape, name);
    if (name === "constructor" && this.p.isUntyped) return this.vague(this.makerOf(made, pos) ?? this.callLib("$constructorOf", [made], pos));
    if (this.heldIn(made.type) !== null && (name === "name" || name === "length")) return this.vague(this.callLib(name === "name" ? "$nameIn" : "$lengthIn", [this.member(made, "f", null, pos)], pos));
    if (this.mayHaveSide(made) && (name.startsWith("$") || name.startsWith("__") || ["hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable"].includes(name)) && !this.hasMember(shape, name)) return this.aside(made, key);
    if (this.mayHaveSide(made) && WAYS_OF_ALL.includes(name) && this.isOnLoan(made.type, name)) return this.memberOf(made.type, name, pos);
    if (isKept && shape.cls?.module?.isLib !== true) return this.trapped("this member is private", pos);
    if ((name === "length" && isList) || (!isKept && !this.isInternal(shape, name) && (this.hasMember(shape, name) || (name === "length" && this.offers(shape, name))))) return this.orTrap(() => this.vague(this.member(made, name, null, pos)), pos);
    if (this.mayBeAdded(shape, name)) return this.member(made, name, null, pos);
    if (this.p.isUntyped && this.isOnLoan(made.type, name)) return this.memberOf(made.type, name, pos);
    let top = shape.cls;
    while (top?.base != null) top = top!.base;
    if (this.p.isUntyped && WAYS_OF_ALL.includes(name) && this.p.isOwnClass(top)) return this.callLib("$ofAllObjects", [key], pos);
    const isMaker = name === "constructor" && this.p.words.has("maker()") && this.p.guest === null && this.isBuiltIn(shape, name);
    if (isMaker) this.p.asksTooMuch(0, this.module, pos);
    return this.isBuiltIn(shape, name) ? this.trapped((isMaker ? BEYOND : "") + "the library lacks this member", pos) : this.mayHaveSide(made) ? this.aside(made, key) : this.nothing(pos);
  }

  private isMethod(t: Type, name: string): boolean {
    const shape = this.shapeOf(t), c = this.methodsOf(t);
    if (shape.isNullish() || name === "length" || name === "__proto__" || shape.cls?.field(name) != null || this.hasMember(t, "get " + name) || (c !== null && (this.p.declarer(c, "get " + name) !== null || this.moreFor(c, "get " + name) !== null))) return false;
    if (c !== null && this.p.declarer(c, name)?.module?.isLib === false) return true;
    return this.isBuiltIn(shape, name) && (INHERITED.includes(name) || name.startsWith("@@") || (this.heldIn(shape) !== null && ["call", "apply", "bind"].includes(name)) || this.answers(t, name) || [0, 1, 2, 3, 4].some(count => this.hasMember(t, name + "$" + count)));
  }

  /** The library has it for itself. */
  private isInternal(shape: Type, name: string): boolean {
    const c = this.methodsOf(shape);
    return this.p.guest === null && c !== null && shape.cls?.field(name) == null && this.p.declarer(c, name)?.module?.isLib === true && !this.isBuiltIn(shape, name);
  }

  private hasPlaceFor(shape: Type, name: string): boolean {
    const items = shape.kind === TK.Class ? shape.cls!.field("$items") : null;
    if (name === "length" && (items === null ? shape : this.shapeOf(items.type)).elem !== null) return true;
    return shape.cls?.module?.isLib === true ? !this.isKept(shape, name) && (shape.cls!.field(name) !== null || this.hasMember(shape, "set " + name)) : shape.cls !== null && this.hasMember(shape, name);
  }

  private isSetBeyond(t: Type, key: Type): boolean {
    if (!this.isPlainName(key)) return false;
    return this.isErrorWithRecord(t) ? t.cls!.field(key.str) === null : this.takesSides(t) && !this.hasPlaceFor(this.shapeOf(t), key.str);
  }

  private setProperty(made: Val, key: Val, value: Val): Val {
    const shape = this.shapeOf(made.type), pos = made.pos, left = new Node(K.Index, pos);
    const items = shape.kind === TK.Class ? shape.cls!.field("$items") : null, list = items === null ? shape : this.shapeOf(items.type);
    left.flags = F.Star;
    if (shape.isNullish()) return this.trapped("null or undefined", pos);
    made.isExact ||= this.takesProperties(shape);
    const isCalled = this.heldIn(shape)?.kind === TK.Fn || (this.p.isUntyped && (shape.kind === TK.Fn || this.heldIn(shape)?.cls?.isMeta === true)) || this.isOpen(this.heldIn(shape));
    if (isCalled) return this.p.isUntyped && key.type.lit && isOfSymbol(key.type.str) ? this.callLib("$giveAt", [made, this.atomFor(key) ?? this.value(this.number(0), pos), value], pos) : this.callLib("$giveTo", [made, key, value], pos);
    if (this.p.opensClasses && this.takesProperties(shape) && key.type.lit && shape.cls!.field(key.type.str) === null) return this.callMethod(made, "$add", [key, value], pos);
    const name = key.type.lit && key.type.kind === TK.Str ? key.type.str : null, isCell = this.mayHaveSide(made);
    if (isCell && list.elem !== null && shape.kind !== TK.Str && (name === null || isIndex(name)) && (list.elem.kind === TK.Any || list.kind !== TK.Array) && !list.elem.isWord64()) return this.orTrap(() => this.callLib("$putOrMore", [items !== null && list.kind === TK.Array ? this.fieldOf(made, items, pos) : made, key, this.vague(value), this.vague(made)], pos), pos);
    const isThere = name !== null && this.hasPlaceFor(shape, name);
    const atom = name !== null && isOfSymbol(name) ? this.atomFor(key) : null;
    if (isCell && (this.isPrimitive(shape) || (name !== null && !isThere && !isIndex(name)))) return this.callLib(atom === null ? "$setBeyond" : "$setBeyondAt", [this.vague(made), atom ?? key, this.vague(value)], pos);
    if (list.kind === TK.Array && !this.p.isUntyped && name === null && value.clo === null && !this.overlaps(value.type, list.elem!) && !(value.type.isNumber() && list.elem!.isNumber())) this.p.mixListsOf(list.elem!);
    return this.orTrap(() => {
      if (key.type.lit && key.type.kind === TK.Str && !this.isRecord(shape)) this.assignMember(made, key.type.str, value);
      else if (list.elem?.isWord64() === true && this.p.big !== null && !value.type.isWord64()) this.callLib("$putAt", [made, key, this.callLib(list.elem!.kind === TK.U64 ? "$wordOfBig" : "$signedWordOfBig", [this.value(this.coerceHow(value, this.p.big, How.Cast), pos)], pos)], pos);
      else if (list.elem !== null) this.callLib("$putAt", [items !== null && list.kind === TK.Array ? this.fieldOf(made, items, pos) : made, key, this.p.isUntyped && list.elem.isNumber() && (items !== null || list.kind !== TK.Array) ? this.asNumber(value) : this.p.guest === null && list.elem.isNumber() && list.kind !== TK.Array && value.type.kind > TK.Never && value.type.kind <= TK.Any && !value.type.isNumber() && !value.type.isWord64() ? this.counted(this.vague(value)) : this.value(this.coerceHow(value, list.kind === TK.Array || list.elem.isWord64() ? list.elem : this.ts.f64, How.Cast), pos)], pos);
      else if (this.setByKey(left, made, key, false, () => (this.canGetMore(shape) ? this.settle(this.vague(value)) : value)) === null) return this.beyondTypes("this cannot be assigned", pos);
      return this.nothing(pos);
    }, pos);
  }

  private assignMember(made: Val, name: string, value: Val): void {
    if (this.isKept(this.shapeOf(made.type), name)) this.fail("member", "'" + name + "' is private", made.pos);
    if (this.isOnlyRead(made.type, name)) return void this.callLib("$isReadonly", [], made.pos);
    const c = this.shapeOf(made.type).cls;
    if (this.p.isOwnClass(c) && this.p.declarer(c!, name) !== null && c!.field(name) === null && this.p.words.has("%replaces " + name)) this.p.asksTooMuch(0, this.module, made.pos);
    if (name === "length") this.mustTakeLength(made, value);
    if (name === "lastIndex" && this.p.isUntyped && this.hasMember(made.type, "$willMove")) this.callMethod(made, "$willMove", [], made.pos);
    if (name === "length" && this.shapeOf(made.type).kind === TK.Array) this.callLib(this.p.isUntyped || this.tellsHoles(this.shapeOf(made.type)) ? "$setLength" : "$truncate", [made, value], made.pos);
    else this.setMember(made, name, value, made.pos, true);
  }

  /** What holds a function where it may be anything, and the way back */
  standIn(v: Var, to: Type, pos: i32): Var | null {
    if (this.p.guest !== null) return super.standIn(v, to, pos);
    if (to.kind === TK.Any && v.type.kind === TK.Fn && this.p.isMixed) return this.rvalue(this.callGeneric("$held", [v.type], [this.value(v, pos)], pos));
    if (to.kind === TK.Any && (v.type.kind === TK.Fn || v.type.cls?.isMeta === true)) return this.rvalue(this.createWith(this.p.classOf(this.p.lib("$Held"), [v.type]).cls!, [this.value(v, pos)], pos));
    if (to.kind === TK.Any && v.type.cls?.sym === this.p.lib("Promise")) return this.rvalue(this.callMethod(this.value(v, pos), "$face", [], pos));
    if (to.kind === TK.Any && v.type.kind === TK.Union) return this.rvalue(this.perMember(this.value(v, pos), Want.Borrow, m => this.vague(m)));
    // The program keeps none of its own in this form, so it is from the library and new.
    const kept = to.kind === TK.Any && v.type.kind === TK.Struct && v.type.cls!.isTuple && !this.ts.holdsView(v.type) ? this.p.placed(v.type, true) : null;
    if (kept?.cls?.isPlaced === true) return this.coerce(this.fresh(v, pos), kept!);
    return super.standIn(v, to, pos);
  }

  classOutOf(v: Var, to: Type, pos: i32): Var {
    const isHeld = (t: Type): boolean => this.heldIn(t)?.cls?.isMeta === true, as = (made: Val): Val => this.value(this.convert(this.rvalue(made), to, How.Cast, pos), pos);
    const found = this.asMade(this.value(v, pos), made => (isHeld(made.type) ? as(this.member(made, "f", null, pos)) : as(made)), t => isHeld(t) || (t.isNullish() && to.has(t.kind)), () => this.trapped("not a class", pos));
    return this.convert(this.rvalue(found), to, How.Cast, pos);
  }

  private letOut(held: Var, type: Type, pos: i32): Val {
    const g = this.ts.guesses!;
    if (!g.keepsStandIns) this.p.adapted.add(type);
    if (g.holdsTold) this.p.tell(type);
    if (!type.hasRest) this.p.cut.add(type), this.p.letOut.add(type);
    this.p.standing.push([this.ts.fn([this.p.placed(this.ts.array(this.ts.any))], [false], 0, this.ts.any, true), type]);
    return this.callGeneric("$letOut", [type], [held, this.number(g.keepsStandIns ? type.id : -1)].map(part => this.value(part, pos)), pos);
  }

  /** What stands in for a function is that function to those who know nothing of types. */
  private originOf(f: Val): Val {
    const pos = f.pos, j = new Join(), v = this.rvalue(f), g = this.ts.guesses!;
    for (const c of this.closuresOf(f.type, t => this.p.standIns.has(t.cls!))) {
      const yes = this.target(), no = this.target(), test = this.emitTo(Op.Is, this.ts.bool, pos);
      test.a = v;
      test.ty = c.type;
      test.name = "exact";
      this.plainBranch(test.dst!, yes, no, pos);
      this.start(yes);
      this.arm(j, this.value(this.coerce(this.fieldOf(this.value(this.convert(v, c.type!, How.Proven, pos), pos), c.field("f")!, pos), this.ts.any), pos));
      this.start(no);
    }
    if (!g.holdsTold && this.p.mustBeTold(f.type)) g.holdsTold = g.hasNewBearers = true;
    this.arm(j, this.createWith(this.p.classOf(this.p.lib("$Held"), [f.type]).cls!, [this.value(v, pos)], pos));
    return this.finish(j, this.ts.any, Want.Borrow, pos);
  }

  functionIn(v: Var, to: Type, pos: i32): Var {
    const rest = this.ts.filter(to, m => m.kind !== TK.Fn);
    if (this.p.isUntyped) {
      const j = new Join(), yes = this.target(), no = this.target();
      this.branchOnTruth(this.callLib("$isHeld", [this.value(v, pos)], pos), yes, no);
      if (this.start(yes)) this.arm(j, this.value(this.coerce(this.p.isMixed ? this.letOut(v, to.member(TK.Fn)!, pos) : this.callGeneric("$calling", [to.member(TK.Fn)!], [this.value(v, pos)], pos), to), pos));
      if (this.start(no)) this.arm(j, rest.kind === TK.Never ? this.trapped("not a function", pos) : this.value(this.coerce(this.value(this.convert(v, rest, How.Cast, pos), pos), to), pos));
      return this.rvalue(this.finish(j, to, Want.Borrow, pos));
    }
    const each = (made: Val): Val => {
      const held = this.heldIn(made.type), wanted = to.member(TK.Fn)!;
      if (held?.kind === TK.Fn && this.module.isLib && this.p.guest === null && !wanted.hasRest && held!.params.slice(wanted.params.length, held!.required).some(t => !this.ts.isSubtype(this.ts.undef, t))) return this.beyondTypes("this does not apply to such a value", pos);
      if (held !== null) return this.orTrap(() => this.value(this.coerce(this.member(made, "f", null, pos), to), pos), pos);
      return this.ts.isSubtype(made.type, rest) ? this.value(this.coerce(made, to), pos) : this.trapped("not a " + to.toString(), pos);
    };
    return this.coerce(this.asMade(this.value(v, pos), each, () => true, null, ">"), to);
  }

  // ── what is new can be given another form ──

  private tries(options: Type[], fits: (t: Type) => Val | null, make: (t: Type) => Val, to: Type, pos: i32): Val {
    const j = new Join();
    for (const t of options) {
      const yes = this.target(), no = this.target(), answer = fits(t);
      if (answer === null) this.jump(yes, pos);
      else this.branchOnTruth(answer, yes, no);
      if (this.start(yes)) this.arm(j, this.value(this.coerce(make(t), to), pos));
      if (!this.start(no)) break;
    }
    if (!this.dead) this.trapped("not a " + to.toString(), pos);
    return this.finish(j, to, Want.Own, pos);
  }

  private fitsShape(record: Val, c: ClassInfo): Val {
    const told = c.fields.filter(f => f.name !== ORDER && !f.optional && !f.type.has(TK.Undef) && f.type.kind !== TK.Any), pos = record.pos, no = this.target(), j = new Join();
    for (const f of told) {
      const next = this.target(), found = this.rvalue(this.callMethod(record, "$own", [this.textOf(f.name, pos)], pos));
      if (f.type.isSingleton()) this.plainBranch(this.equals(found, this.singleton(f.type), pos), next, no, pos);
      else this.plainBranch(this.test(found, this.ts.undef, pos), no, next, pos);
      this.start(next);
    }
    this.arm(j, this.value(this.boolean(true), pos));
    if (this.start(no)) this.arm(j, this.value(this.boolean(false), pos));
    return this.finish(j, null, Want.Borrow, pos);
  }

  /** Nothing else refers to `record`, nor to what is in it if it `isParsed`. */
  private shapedLike(record: Val, t: Type, isParsed: boolean): Val {
    const c = t.cls!, pos = record.pos, made = this.blank(t, pos), names = c.fields.map(f => f.name).filter(name => name !== ORDER && name !== MORE), isDeep = this.p.guest === null && this.shapeOf(record.type).cls!.targs[0].kind === TK.Any;
    this.looksAtClasses();
    if (isDeep) this.p.parsedInto.add(c);
    if (this.p.isEnumerated(c)) this.p.needsOrder(c);
    if (c.field(ORDER) === null && this.p.isEnumerated(c)) this.fail("order", "The order of these keys is not known", pos);
    for (const f of c.fields) {
      const found = f.name === ORDER ? this.callMethod(record, "$order", [this.textOf(names.join("\0"), pos), this.textOf(this.p.codesOf(names), pos)], pos) : f.name === MORE ? this.nothing(pos) : this.callMethod(record, "$own", [this.textOf(f.name, pos)], pos);
      const isOpen = isDeep && f.name !== ORDER && f.name !== MORE, mayBeShared = isOpen && !isParsed && [f.type, ...f.type.members].some(m => m.kind > TK.Any && m.kind !== TK.Union);
      if (mayBeShared && !this.p.isUntyped) this.ts.guesses!.goesBeyondTypes = this.ts.guesses!.mustOpenObjects = true;
      const part = mayBeShared ? this.value(this.coerceHow(found, f.type, How.Cast), pos) : isOpen ? this.callGeneric("$converted", [f.type], [found], pos) : found;
      this.store(this.fieldPlace(this.varPlace(made.v!), f), this.coerce(part, f.type), true, pos);
    }
    return made;
  }

  /** What `JSON.parse` has made, as a `to` */
  private reformed(given: Val, to: Type): Val {
    const ts = this.ts, pos = given.pos, x = this.settle(given), inside = (t: Type): Type => this.shapeOf(t);
    const all = to.kind === TK.Union ? to.members.slice() : [to], plain = all.filter(m => m.kind <= TK.Any || (this.p.isMixed && (m.kind === TK.Fn || (m.kind === TK.Class && !m.cls!.isPlaced))));
    if (plain.length === all.length) return this.value(this.coerceHow(x, to, How.Cast), pos);
    const list = this.p.placed(ts.array(ts.any), true), record = this.p.placed(this.p.recordOf(ts.any), true), v = this.rvalue(x), is = (t: Type): Val => this.value(this.test(v, t, pos), pos);
    const as = (t: Type): Val => this.value(this.convert(v, t, How.Proven, pos), pos), isList = (m: Type): boolean => inside(m).kind === TK.Array || inside(m).cls?.isTuple === true;
    const isShape = (m: Type): boolean => inside(m).kind === TK.Struct && inside(m).cls!.sym === null && !isList(m);
    for (const t of [list, record]) if (t.kind !== TK.Class) this.p.blame(t);
    if (list.kind !== TK.Class || record.kind !== TK.Class) this.fail("copy", "This cannot be in 'unknown'", pos);
    const object = (): Val => {
      const from = as(record), options = [...all.filter(isShape), ...all.filter(m => this.isRecord(m))];
      for (const m of options) this.p.resolveClass(inside(m).cls!);
      const fits = (m: Type): Val | null => (isShape(m) && options.length > 1 ? this.fitsShape(from, inside(m).cls!) : null);
      return this.tries(options, fits, m => (isShape(m) ? this.shapedLike(from, inside(m), true) : this.callGeneric("$convertedValues", inside(m).cls!.targs, [from], pos)), to, pos);
    };
    const items = (m: Type): Val => {
      const from = as(list), c = inside(m).cls, at = (i: int): Val => this.callMethod(from, "at", [this.value(this.number(i), pos)], pos);
      if (c === null) return this.callGeneric("$convertedItems", [inside(m).elem!], [from], pos);
      this.callLib("$mustBeAtMost", [from, this.value(this.number(c.fields.length), pos)], pos);
      return this.pack(inside(m), c.fields.map((f, i) => this.coerce(this.callGeneric("$converted", [f.type], [at(i)], pos), f.type)), pos);
    };
    const rest = ts.union(plain), ways = [...(all.some(isList) ? [list] : []), ...(all.some(m => isShape(m) || this.isRecord(m)) ? [record] : []), ...(plain.length > 0 ? [rest] : [])];
    return this.tries(ways, t => (t === rest ? null : is(t)), t => (t === list ? items(all.find(isList)!) : t === record ? object() : this.value(this.coerceHow(x, rest, How.Cast), pos)), to, pos);
  }

  /** What JavaScript makes of an argument, where the library says what it takes */
  asTaken(val: Val, declared: Type, mayLack: boolean, isCut: boolean): Val {
    const ts = this.ts, pos = val.pos, wanted = this.shapeOf(ts.nonNullish(declared)), from = this.shapeOf(val.type), isOpen = val.type.kind === TK.Any;
    if (val.clo !== null || declared.has(TK.Any)) return val;
    if (isOpen && (wanted.isNumber() || wanted === ts.str) && !declared.has(TK.Null)) return this.callLib((wanted === ts.str ? "$text" : isCut ? "$whole" : wanted.kind === TK.Int ? "$count" : "$number") + (mayLack || declared.has(TK.Undef) ? "OrNothing" : "For"), [val], pos);
    if (isOpen && wanted.kind === TK.Typed) return this.asMade(this.settle(val), made => (this.offersItems(made.type, wanted) ? this.value(this.coerce(this.offeredItems(made), ts.borrowed(wanted)), pos) : made.type.kind === TK.Undef && mayLack ? made : this.trapped("not a " + wanted.toString(), pos)));
    const isData = wanted.kind === TK.Array || (wanted.kind === TK.Struct && (wanted.cls!.sym === null || this.isRecord(wanted)));
    if (!this.p.isUntyped || !isData || wanted === from || !(isOpen || from.kind === TK.Array || this.isRecord(from))) return val;
    if (this.p.isMixed && this.p.withAnything(from) !== from && this.p.withAnything(wanted) !== wanted) return val;
    if (wanted === this.p.withAnything(wanted) && wanted.cls?.sym !== null) return this.value(this.coerceHow(val, ts.union2(this.p.placed(wanted), mayLack ? ts.undef : ts.never), How.Cast), pos);
    return this.callGeneric("$converted", [mayLack ? ts.union2(declared, ts.undef) : declared], [val], pos);
  }

  offersItems(t: Type, typed: Type): boolean {
    const shape = this.shapeOf(t), items = shape.kind === TK.Class ? shape.cls!.field("$items") : null;
    return shape === typed || (items !== null && this.ts.isSubtype(items.type, this.ts.borrowed(typed)));
  }

  private offeredItems(made: Val): Val {
    const items = made.type.cls?.field("$items") ?? null;
    return items === null ? made : this.fieldOf(made, items, made.pos);
  }

  /** What the library has made, as the program has such things */
  private untyped(val: Val, from: Type, to: Type): Val | null {
    const ts = this.ts, pos = val.pos, plain = this.p.withAnything(from), cell = this.p.placed(plain, true), isTaken = to.kind === TK.Any || to === cell || to.members.includes(cell);
    if (this.p.isMixed && to.kind === TK.Any && from.kind === TK.Struct && from.cls!.sym === null && !from.cls!.isTuple && (this.isFresh(val) || ts.isCopy(from))) {
      if (ts.isCopy(from) && this.p.opensUp(from)) this.fail("type", from.toString() + " meets " + to.toString(), pos);
      return this.filledFrom(val, from);
    }
    if (from.kind === TK.Union && this.fn.diag === null && !ts.isSubtype(from, to) && this.p.isPassing(from) && (to.kind === TK.Any || [to, ...to.members].some(m => m.cls?.isPlaced === true))) return this.perMember(val, Want.Own, m => this.value(this.coerce(this.isFresh(val) && m.type.isView() ? this.fresh(this.convert(val.v!, ts.owned(m.type), How.Proven, pos), pos) : m, to), pos));
    if (plain === from) return to.kind === TK.Any && from.kind === TK.Struct && from.cls!.sym === null && ts.isCopy(from) && cell.cls?.isPlaced === true ? this.putIn(this.fresh(this.rvalue(val), pos), cell) : null;
    if (!isTaken && to !== plain) return null;
    if (this.p.isMixed && !this.isFresh(val) && this.p.opensUp(from)) return this.failLater("type", from.toString() + " meets " + to.toString(), pos, true), this.value(this.temp(to), pos);
    if (this.p.isMixed && !this.isFresh(val) && this.module.isUsual && !this.isErased && !ts.isCopy(from)) this.fail("type", from.toString() + " meets " + to.toString(), pos);
    const whole = this.settle(val);
    if (plain.kind !== TK.Array) return this.isRecord(plain) ? this.callLib("$recordOfAny", [whole], pos) : this.createWith(plain.cls!, [whole], pos);
    if (from.kind === TK.Array) return this.respread(whole, plain);
    const list = this.blankFor(plain, from.cls!.fields.length, pos);
    for (const f of from.cls!.fields) this.callLib("$push", [list, this.fieldOf(whole, f, pos)], pos);
    return list;
  }

  reshaped(val: Val, to: Type): Val | null {
    if (this.p.usual === null || val.clo !== null || this.ts.guesses === null) return null;
    const from = this.ts.owned(val.type), wanted = this.shapeOf(to), plain = this.p.isUntyped ? this.untyped(val, from, to) : null;
    if (plain !== null) return plain;
    if (to.kind === TK.Any && this.p.mixesOpen && from.kind === TK.Typed && this.p.sharesNow(from)) this.fail("type", from.toString() + " meets " + to.toString(), val.pos);
    if (to.kind === TK.Any && this.p.guest === null && from.kind > TK.Fixed && from.kind !== TK.Union && (this.isFresh(val) || (val.v !== null && this.fn.resumable && this.module.isLib && from.cls?.isTuple === true)) && this.p.placed(from, true) !== from && (from.kind !== TK.Typed || this.p.objectFor(from) === null)) return this.putIn(val, this.p.placed(from, true));
    const open = from.kind === TK.Array && from.elem!.kind !== TK.Any && this.p.guest === null && this.isFresh(val) ? [to, ...to.members].find(t => this.p.inside(t).kind === TK.Array && this.p.inside(t).elem!.kind === TK.Any) : undefined;
    if (open !== undefined && this.cellFor(from, to) === null && !this.ts.isSubtype(from, to)) return this.callGeneric("$narrowedList", [from.elem!, this.ts.any], [val], val.pos);
    if (this.isRecord(from) && this.isFresh(val) && wanted.kind === TK.Struct && wanted.cls!.sym === null && !wanted.cls!.isTuple) {
      this.p.resolveClass(wanted.cls!);
      if (this.p.isMixed && wanted.cls!.module?.isLib !== true) this.p.opensUp(wanted), this.fail("type", from.toString() + " meets " + to.toString(), val.pos);
      return this.shapedLike(this.settle(val), wanted, false);
    }
    const isCollection = this.isFresh(val) && from.kind === TK.Struct && this.module.isUsual && (this.isRecord(from) || ["Map", "Set"].some(name => from.cls!.sym === this.p.lib(name)));
    const alike = isCollection ? [to, ...to.members].map(t => this.shapeOf(t)).filter(t => t.cls?.sym === from.cls!.sym) : [];
    if (alike.length === 1 && alike[0] !== from && from === val.type && from.cls!.targs.every((t, i) => this.ts.isSubtype(t, alike[0].cls!.targs[i])) && !this.ts.sameShape(from, alike[0])) {
      return this.isRecord(from) ? this.callGeneric("$widerRecord", [alike[0].cls!.targs[0]], [val], val.pos) : this.createWith(alike[0].cls!, [val], val.pos);
    }
    const records = from.kind === TK.Struct && from.cls!.sym === null && !from.cls!.isTuple && this.module.isUsual && !this.ts.isCopy(from) && from === val.type ? [to, ...to.members].filter(t => this.isRecord(t)) : [];
    if (records.length === 1 && !records[0].isView() && (this.isFresh(val) || this.isOwnedLocal(val)) && this.cellFor(from, to) === null && !this.ts.isSubtype(from, to)) {
      const made = this.createWith(this.shapeOf(records[0]).cls!, [], val.pos);
      this.callMethod(made, "$assign", [this.fresh(this.consume(val), val.pos)], val.pos);
      return made;
    }
    const isLeft = (this.module.isLib || (this.module.isUsual && wanted.kind !== TK.Array && val.type === from && this.ts.isCopy(from))) && val.place === null;
    if (isLeft && this.module.isUsual && this.p.guest === null && wanted === to && wanted.cls?.isTuple === true && from.kind === TK.Union && !this.ts.isSubtype(from, to) && from.members.every(m => m.kind === TK.Struct && m.cls!.isTuple)) return this.perMember(val, Want.Auto, m => this.value(this.coerce(m, to), val.pos));
    if (from.cls?.isTuple === true && wanted !== from && (isLeft || (this.ts.isCopy(from) && this.p.isMisplaced(from))) && (wanted.kind === TK.Array || (wanted.cls?.isTuple === true && wanted.cls!.fields.length === from.cls!.fields.length))) {
      const whole = this.settle(val), parts = from.cls!.fields.map(f => this.fieldOf(whole, f, val.pos));
      if (wanted.kind !== TK.Array) return this.pack(wanted, parts.map((part, i) => this.coerce(part, wanted.cls!.fields[i].type)), val.pos);
      const list = this.blank(wanted, val.pos);
      for (const part of parts) this.callLib("$push", [list, part], val.pos);
      return list;
    }
    const isIterator = (t: Type): boolean => t.cls?.sym === this.p.lib("Generator");
    if (to.kind === TK.Any && this.p.guest === null && from.kind === TK.Struct && from.cls!.module?.isLib === true && this.hasMember(from, "$next")) return this.lasting(val, to);
    if (from.kind === TK.Struct && (isIterator(to) || to.members.some(isIterator)) && this.hasMember(from, "$next")) {
      this.p.adapted.add(to.members.find(isIterator) ?? to);
      return this.lasting(val, (to.members.find(isIterator) ?? to).cls!.targs[0]);
    }
    if (from.kind === TK.Class && from.cls!.module?.isLib === true) this.p.resolveClass(from.cls!);
    const items = from.kind === TK.Class && !this.ts.isSubtype(from, to) ? from.cls!.field("$items") : null;
    if (items !== null && (this.ts.isSubtype(items.type, to) || this.shapeOf(items.type) === wanted)) return this.fieldOf(val, items, val.pos);
    const view = from.kind === TK.Typed && to.kind !== TK.Slice && !to.has(TK.Typed) && !to.has(TK.Slice) && to.member(TK.Box)?.elem!.kind !== TK.Typed ? this.viewObject(val, null) : val;
    if (view !== val) return view;
    return items !== null && wanted.kind === TK.Array && this.shapeOf(items.type).kind === TK.Array ? this.callGeneric("$textsOf", [wanted.elem!], [val], val.pos) : null;
  }

  /** A typed array that the library has made, as the object that the program takes it for */
  viewObject(val: Val, n: Node | null): Val {
    if (n !== null && val.type.kind === TK.Any && !this.p.mixesOpen && !n.has(IS_UNUSED) && n.a?.kind !== K.Super) this.p.hints?.askForCall(this.module, n);
    if (n?.has(IS_DRAINED) === false && this.ts.guesses?.keepsCursors === true && val.type.cls?.isValue === true && val.type.cls!.module?.isLib === true && this.hasMember(val.type, "$next")) return this.lasting(val, null);
    const as = val.type.kind === TK.Typed && this.isFresh(val) ? this.p.objectFor(val.type) : null;
    const isTyped = this.p.isMixed && this.module.isUsual && !this.isErased && val.clo === null;
    if (isTyped && val.type.cls?.sym === this.p.lib("Promise") && this.p.hasOpened(val.type.cls!.targs[0]) && this.p.opensUp(val.type)) this.fail("type", val.type.toString() + " meets unknown", val.pos);
    if (isTyped && this.p.hasOpened(val.type) && this.p.opensUp(val.type)) this.fail("type", val.type.toString() + " meets unknown", val.pos);
    if (as === null && n !== null && !n.has(IS_UNUSED) && val.clo === null && (this.module.isOrdinary || this.isErased)) {
      const isKept = !n.has(IS_DRAINED) || (n.has(IS_SEEN) && this.p.itemsOf(this.ts.owned(val.type)).flatMap(t => (n.has(IS_HANDED) ? [t] : this.p.itemsOf(t))).some(t => this.p.isPassing(t)));
      if ((this.isErased || (isTyped && this.p.hasOpened(val.type))) && isKept && (this.isFresh(val) || this.p.isPassing(val.type))) return val.type.kind === TK.Union || this.ts.isCopy(val.type) ? this.vague(val) : this.putAway(val, null);
      if ((isKept || n.has(IS_HANDED)) && !this.isErased && !val.type.isView() && this.p.isMisplaced(val.type)) return this.value(this.coerce(val, this.p.placed(val.type, true)), val.pos);
    }
    return as === null ? val : this.callStatic(as.cls!, "static $of", [val], val.pos);
  }

  private putIn(val: Val, placed: Type): Val {
    const cell = placed.kind === TK.Union ? placed.members.find(m => m.cls?.isPlaced === true && this.ts.sameShape(m.cls!.fields[0].type, this.ts.owned(val.type))) : placed;
    if (cell === undefined) this.fail("type", val.type.toString() + " has no place in " + placed.toString(), val.pos);
    return this.value(this.coerce(val, cell), val.pos);
  }

  /** `new Array(n)` */
  withHoles(n: Node, told: Type | null): Val {
    const count = n.list.length === 1 ? this.expr(n.list[0], null, Want.Borrow) : null, type = told ?? (this.module.isUsual ? this.ts.array(this.ts.any) : null);
    if (count === null || !count.type.isNumber()) this.fail("unsupported", "Write this as [...]", n.pos);
    if (type === null) this.fail("infer", "This array needs a type", n.pos);
    if (!this.p.isSparse(type)) return this.failLater("unsupported", "An array has no holes. Write new Array(n).fill(value)", n.pos, this.teaches(() => this.p.hasHoles(type)), false), this.blank(type, n.pos);
    return this.callGeneric("$holes", [this.p.withHoles(type).elem!], [count], n.pos);
  }

  // ── keys that come and go ──

  private codeOf(name: string, pos: i32): Val {
    return this.textOf(this.p.codesOf([name]), pos);
  }

  /** Whether it has the field, which is optional */
  isPresent(obj: Val, name: string, pos: i32): Val {
    const c = this.shapeOf(obj.type).cls!, order = c.field(ORDER);
    if (order === null && this.isAlien(c)) return this.trapped("what this has cannot be told", pos);
    if (order === null) return this.lacksOrder(c, pos), this.value(this.temp(this.ts.bool), pos);
    return this.callMethod(this.fieldOf(obj, order, pos), "includes", [this.codeOf(name, pos)], pos);
  }

  private changeKeys(of: Place, how: string, name: string, pos: i32): void {
    const at = this.fieldPlace(of, of.type.cls!.field(ORDER)!);
    this.store(at, this.rvalue(this.callLib(how, [this.at(at, pos), this.codeOf(name, pos)], pos)), false, pos);
  }

  private mustBeOpen(of: Place, pos: i32): void {
    if (this.p.words.has("freeze")) this.callLib("$mustBeOpen", [this.at(this.fieldPlace(of, of.type.cls!.field(ORDER)!), pos)], pos);
  }

  /** `holder` is the cell with the array, or what the array is got to from. `isReady`: the arguments have been evaluated. */
  mustBeThawed(holder: Val, list: Type, how: string, isReady: boolean): void {
    if (!this.p.isFreezable(list)) return;
    if (holder.type.cls?.isPlaced === true && this.shapeOf(holder.type).kind === TK.Array) this.callLib("$mustBeThawed", [holder, this.textOf(isReady ? how : "", holder.pos)], holder.pos);
    else if (this.module.isUsual && holder.type.isView() && (holder.binding?.decl?.has(F.Rest) !== true || holder.v !== null) && this.fn.params.includes(holder.v ?? holder.place!.base)) this.fail("unsupported", "This array may be frozen", holder.pos);
  }

  mustTakeLength(list: Val, length: Val): void {
    if (this.p.words.has("%seals") && this.mayHaveSide(list) && this.p.isFreezable(this.shapeOf(list.type))) this.callLib("$mustTakeLength", [list, length], list.pos);
    else this.mustBeThawed(list, this.shapeOf(list.type), "length", true);
  }

  /** A method that changes a list which may be frozen */
  unlessShut(list: Val, name: string, args: Arg[], targs: Node[], expected: Type | null, pos: i32): Val {
    const shape = this.shapeOf(list.type), isOpen = this.p.isUntyped && shape.elem!.kind === TK.Any, isCalm = args.every(a => a.val !== null || this.changesNothing(a.node!));
    const usual = (given: Arg[]): Val => ((this.isThawed = true), this.method(list, name, given, targs, expected, pos));
    const now = (a: Arg): Arg => new Arg(null, this.settle(a.val ?? this.expr(a.node!, null, Want.Borrow)));
    if (name.startsWith("$")) return this.callLib("$mustHaveRoom", [list, this.asNumber((args[0] = now(args[0])).val!)], pos), usual(args);
    const places = name === "fill" ? [1, 2] : name === "copyWithin" ? [0, 1, 2] : name === "splice" ? [0, 1] : [];
    if (!isOpen && name !== "sort") {
      const isPlain = !args.some(a => a.spreads), isKnown = isPlain || (isCalm && places.length === 0);
      const item = (e: Node): Val => (this.ts.isCopy(shape.elem!) ? this.value(this.operandFor(e, shape, 0, shape.elem!), e.pos) : this.fresh(this.operandFor(e, shape, 0, shape.elem!), e.pos));
      for (let i = 0; isPlain && i < args.length; i++) if (places.includes(i) || (!isCalm && args[i].val === null)) args[i] = places.includes(i) ? now(args[i]) : new Arg(null, item(args[i].node!));
      const told = [0, 1, 2].map(i => (isKnown && places.includes(i) && i < args.length ? args[i].val! : this.nothing(pos)));
      this.callLib("$mustBeThawed", [list, this.textOf(isKnown ? name : "", pos), this.value(this.number(args.length), pos), ...told], pos);
      return usual(args);
    }
    const given = this.settledArguments(args), yes = this.target(), no = this.target(), j = new Join();
    this.branchOnTruth(this.callLib("$isShutList", [list], pos), yes, no);
    if (!isOpen) {
      if (this.start(yes)) this.method(list, "toSorted", this.again(given), targs, null, pos), this.callLib("$mustBeThawed", [list, this.textOf(name, pos)], pos), this.jump(no, pos);
      return this.start(no), usual(this.again(given));
    }
    this.start(no);
    const made = usual(this.again(given)), type = made.type;
    this.arm(j, made);
    this.start(yes);
    const said = this.callLib("$changeShut", [this.textOf(name, pos), this.vague(list), this.gathered(this.again(given).map(a => (a.val === null || a.spreads ? a : new Arg(null, this.vague(a.val)))), pos).val!], pos);
    this.arm(j, type.isNumber() ? this.value(this.length(list, pos), pos) : name === "splice" ? this.callMethod(this.value(this.coerceHow(said, list.type, How.Cast), pos), "slice", [], pos) : type.kind === TK.Any ? said : list);
    return this.finish(j, null, Want.Auto, pos);
  }

  /** Before the store, and after it */
  /** An error has these when it gets them. */
  protected noteKey(e: Val, f: Field, isDefined: boolean): void {
    if (f.owner.field("$built")?.owner === f.owner && ["name", "message", "cause"].includes(f.name)) this.callMethod(e, "$gets", [this.textOf(f.name, e.pos), this.value(this.boolean(isDefined), e.pos)], e.pos);
  }

  assigns(place: Place, isDone: boolean, pos: i32): void {
    const last = place.projs.at(-1), f = last?.field ?? null, flag = f === null || isDone || f.name.startsWith("#") || f.name.startsWith(f.owner.module?.isLib === true ? "$" : "#") ? null : (last!.from.cls?.field(FROZEN) ?? null);
    if (flag !== null) this.callLib(isReserved(f!.name) || (f!.owner.module?.isLib === true && !(f!.owner.sym?.name === "Error" && (this.module.isUsual || this.fn.name === "set"))) ? "$mustNeverBeFrozen" : "$mustBeWarm", [this.at(this.fieldPlace(new Place(place.base, place.deref, place.projs.slice(0, -1), last!.from), flag), pos)], pos);
    if (f !== null && !isDone && this.module !== f.owner.module) this.noteKey(this.value(place.base, pos), f, false);
    if (f !== null && !isDone && this.p.mayBeFrozenTuple(last!.from)) this.p.useAsList(last!.from), this.fail("copy", "This may be frozen", pos);
    if (last !== undefined && f === null && !isDone) this.mustBeThawed(this.value(place.base, pos), last.from, "$set", true);
    if (f === null || f.owner.sym !== null || f.owner.field(ORDER) === null) return;
    const of = new Place(place.base, place.deref, place.projs.slice(0, -1), last!.from);
    if (!isDone) this.mustBeOpen(of, pos);
    else if (f.type.has(TK.Undef) || f.optional) {
      const more = of.type.cls!.field(MORE);
      if (more !== null) this.callLib("$precedeUnless", [this.at(this.fieldPlace(of, more), pos), this.at(this.fieldPlace(of, of.type.cls!.field(ORDER)!), pos), this.codeOf(f.name, pos)], pos);
      this.changeKeys(of, "$withKeys", f.name, pos);
    }
  }

  private tellFace(how: string, obj: Val, more: Val[]): void {
    if (this.p.guest === null || this.p.guest!.isInBun) return;
    if (obj.type.cls?.transparent !== true) this.p.blame(obj.type), this.fail("copy", "This has to be in the heap", obj.pos);
    this.callLib(how, [obj, ...more], obj.pos);
  }

  private freeze(made: Val): Val {
    const shape = this.shapeOf(made.type), c = shape.cls, pos = made.pos;
    this.p.guest?.mustNotBeOpened(c?.sym ?? null);
    if (this.p.guest !== null && c?.isTuple === true) this.fail("unsupported", this.p.because("A " + shape.toString() + " cannot be frozen", made.type), pos);
    if (this.p.guest !== null && (shape.kind === TK.Fn || made.clo !== null || (shape.kind > TK.Str && c?.sym?.module.isLib === true && !this.isRecord(shape)))) return this.callLib("$freezeByJs", [made], pos);
    if (c?.isTuple === true && this.p.willFreezeTuple(shape)) this.fail("copy", "This has to be marked", pos);
    if (this.p.isUntyped && (shape.kind === TK.Fn || made.clo !== null)) return this.callMethod(this.callLib("$propertiesOf", [this.vague(made)], pos), "$freeze", [], pos);
    if (shape.kind <= TK.Str || shape.kind === TK.Fn || made.clo !== null || c?.isTuple === true || (c?.module?.isLib === true && UNAFFECTED.includes(c!.sym?.name ?? ""))) return this.nothing(pos);
    if (this.p.isUntyped && c?.module?.isLib === true && (c!.sym?.name === "RegExp" || c!.sym?.name === "$GlobalRegExp" || (isStandard(c!.sym?.name ?? "", "@@toStringTag") && !isStandard(c!.sym?.name ?? "", " ")))) return this.nothing(pos);
    if (this.isRecord(shape)) return this.callMethod(made, "$freeze", [], pos);
    if (this.p.opensClasses && this.takesProperties(shape)) return this.callMethod(this.member(made, "$more", null, pos), "$freeze", [], pos);
    if (this.p.isUntyped && this.heldIn(shape) !== null) return this.callMethod(this.callLib("$propertiesOf", [made], pos), "$freeze", [], pos);
    if (this.isOfJs(shape)) return this.callLib("$freezeByJs", [made], pos);
    if (this.hasMore(shape)) this.callLib("$freezeMore", [this.moreOf(made)], pos);
    if (c !== null && c.sym !== null && c.fields.every(f => f.readonly) && !this.p.words.has("isFrozen")) return this.nothing(pos);
    let isOwn = c !== null && c.sym !== null;
    for (let at = c; at !== null; at = at.base) isOwn &&= at.module?.isUsual === true || at.extendsClass(this.p.classOf(this.p.lib("Error"), []).cls!);
    if ((isOwn || shape.kind === TK.Array) && this.p.guest === null) {
      const flag = c?.field(FROZEN) ?? null;
      if (!isOwn && this.p.isUntyped && this.p.isFreezable(shape) && made.type.cls?.isPlaced !== true) return this.trapped("a " + made.type.toString() + " cannot be frozen", pos);
      if (isOwn ? flag === null : !this.p.isFreezable(shape) || made.type.cls?.isPlaced !== true) this.p.willFreeze(shape), this.fail("copy", "This has to be marked", pos);
      if (flag === null) return this.callLib("$freezeList", [made], pos);
      this.store(this.fieldPlace(this.aggregate(made), flag), this.coerce(this.value(this.boolean(true), pos), flag.type), false, pos);
      return this.nothing(pos);
    }
    if (c === null || c.sym !== null) return made.isExact || c?.module?.isLib === true ? this.trapped("this cannot be frozen", pos) : this.fail("unsupported", this.p.because("A " + shape.toString() + " cannot be frozen", made.type), pos);
    if (c.field(ORDER) === null && this.isAlien(c)) return this.trapped("this cannot be frozen", pos);
    if (c.field(ORDER) === null) return this.lacksOrder(c, pos), this.nothing(pos);
    const at = this.fieldPlace(this.aggregate(made), c.field(ORDER)!);
    this.store(at, this.rvalue(this.callLib("$frozen", [this.at(at, pos)], pos)), false, pos);
    this.tellFace("$stiffened", made, []);
    return this.nothing(pos);
  }

  /** It is made by code that counts on copying it. */
  private isAlien(c: ClassInfo): boolean {
    return this.p.guest === null && c.fields.some(f => [f.type, ...f.type.members].some(m => m.enm?.isUsual === false));
  }

  private asMadeIfOfLibrary(made: Val): Val {
    made.isExact ||= made.type.cls?.module?.isLib === true;
    return made;
  }

  private isNoField(from: Val, key: Val): boolean {
    const c = from.type.kind === TK.Class ? from.type.cls! : null;
    if (c === null || !this.p.isOwnClass(c) || c.isMeta || this.p.guest !== null || !this.p.closesClasses || this.takesProperties(from.type) || !key.type.lit || key.type.kind !== TK.Str) return false;
    let top = c;
    while (top.base !== null) top = top.base;
    this.p.resolveClass(c);
    return top.module!.isUsual && c.field(key.type.str) === null && c.field("own " + key.type.str) === null;
  }

  private removeFromError(from: Val, key: Val, pos: i32): Val {
    const names = [...new Set<string>([...this.namesIn(from.type.cls!, true), "name", "message", "cause", "stack"])];
    const isMeant = (name: string): boolean => (key.type.lit && key.type.str !== name ? false : this.module.isUsual ? key.type.lit || this.mayBeSpelled(name) : (name === "stack" || (name === "cause" && key.type.lit)) && ((key.type.lit && this.p.words.has("%drops " + name)) || (this.p.passing.spelled.has(name) && this.p.words.has("%drops by key"))));
    if (names.some(isMeant)) this.p.asksTooMuch(0, this.module, pos);
    return this.byName(key, names, Want.Borrow, name => this.trapped((isMeant(name) ? BEYOND : "") + "this cannot be deleted", pos), () => this.callMethod(from, "$remove", [this.text(key)], pos));
  }

  remove(from: Val, key: Val, pos: i32): Val {
    if (this.isOfJs(from.type)) return this.callLib("$removeByJs", [from, key], pos);
    if (from.type.kind === TK.Any) return this.dynamic("remove", [from, key], pos);
    if (this.isErased && !this.isRecord(from.type)) return this.dynamic("remove", [this.vague(from), key], pos);
    if (this.isRecord(from.type)) return this.callMethod(from, "$delete", [this.plainKey(key, from.type)], pos);
    const added = (): Val => (this.hasMore(from.type) ? this.callLib("$removeAdded", [this.moreOf(from), key], pos) : this.value(this.boolean(true), pos));
    const isError = this.takesProperties(from.type) && !key.type.lit && !this.p.opensClasses, isNone = this.isNoField(from, key);
    if ((isError || isNone) && this.mayBeHeir(from)) return this.asMade(from, made => this.remove(made, key, pos));
    if (isNone) return this.mayHaveSide(from) ? this.callLib("$removeAside", [this.vague(from), key], pos) : added();
    if (isError) return this.removeFromError(from, this.settle(key), pos);
    if (this.hasMore(from.type) && from.type.kind === TK.Class && from.type.cls!.sym !== null && (from.isExact || !this.p.isExtended(from.type.cls!.decl!))) return this.byName((key = this.settle(key)), this.namesIn(from.type.cls!, true), Want.Borrow, name => this.beyondFor(name, "this field cannot be deleted", pos), added);
    if (key.type.lit && this.hasMore(from.type) && this.shapeOf(from.type).kind === TK.Struct && this.mayBeAdded(from.type, key.type.str)) return added();
    if (key.type.lit && this.takesProperties(from.type) && this.mayBeAdded(from.type, key.type.str) && !this.p.isRedefined(from.type.cls!.decl!, key.type.str)) return this.callMethod(from, "$remove", [key], pos);
    if (from.type.kind === TK.Union) return this.perMember(from, Want.Borrow, m => this.remove(m, key, pos));
    const c = this.shapeOf(from.type).cls;
    if (c === null || c.sym !== null || c.isTuple) this.fail("unsupported", "'delete' needs an object type", pos);
    if (key.type.lit && this.canGetMore(from.type) && c.field(key.type.str)?.optional === false && this.p.makeOptional(c, key.type.str)) this.fail("type", "'" + key.type.str + "' may be missing", pos);
    if (c.field(ORDER) === null && this.isAlien(c)) return this.trapped("this cannot be deleted", pos);
    if (c.field(ORDER) === null) return this.lacksOrder(c, pos), this.value(this.boolean(true), pos);
    const lost = key.type === this.ts.str && this.module.isUsual && this.canGetMore(from.type) ? this.namesIn(c).filter(name => !c.field(name)!.optional && this.mayBeSpelled(name) && this.p.makeOptional(c, name)) : [];
    if (lost.length > 0) this.fail("type", "'" + lost[0] + "' may be missing", pos);
    const one = (name: string): Val => {
      if (!c.field(name)!.type.has(TK.Undef) && c.field(name)!.type.kind !== TK.Any) return this.beyondFor(name, "this field cannot be deleted", pos);
      if (!c.field(name)!.optional && this.p.guest === null && this.p.makeOptional(c, name)) this.fail("type", "'" + name + "' may be missing", pos);
      if (this.p.words.has("freeze") && this.p.guest === null) this.callLib("$mustLetGo", [this.fieldOf(from, c.field(ORDER)!, pos), this.codeOf(name, pos)], pos);
      this.setMember(from, name, this.nothing(pos), pos);
      if (this.hasMore(from.type)) this.callLib("$closeUp", [this.moreOf(from), this.fieldOf(from, c.field(ORDER)!, pos), this.codeOf(name, pos)], pos);
      this.changeKeys(this.aggregate(from), "$withoutKey", name, pos);
      this.tellFace("$disappeared", from, [this.textOf(name, pos)]);
      return this.value(this.boolean(true), pos);
    };
    const names = this.namesIn(c, this.module.origin !== null).filter(name => !this.ts.isSubtype(key.type, this.ts.str) || this.overlaps(key.type, this.ts.strLit(name)));
    if (this.module.isUsual && this.armNow + this.fn.arm === "" && this.canGetMore(from.type) && names.filter(name => !c.field(name)!.optional && this.p.makeOptional(c, name)).length > 0) this.fail("type", "This may be missing", pos);
    return this.byName((key = this.settle(key)), names, Want.Borrow, one, added);
  }

  private keysSoFar(parts: Parts, pos: i32): Val {
    const fresh = this.textOf(this.p.codesOf(parts.names.slice(parts.counted)), pos);
    return parts.keys === null ? fresh : fresh.type.str === "" ? parts.keys : this.settle(this.callLib("$withKeys", [parts.keys, fresh], pos));
  }

  private put2(parts: Parts, name: string, value: Val, mayLack: boolean): void {
    const at = parts.names.indexOf(name);
    if (at >= 0 && at < parts.counted && parts.mayLack[at] && !mayLack) parts.keys = this.settle(this.callLib("$withKeys", [this.keysSoFar(parts, value.pos), this.codeOf(name, value.pos)], value.pos));
    if (at >= 0 && at < parts.counted && parts.mayLack[at] && !mayLack) parts.counted = parts.names.length;
    if (at < 0) parts.names.push(name), parts.values.push(value), parts.mayLack.push(mayLack);
    else (parts.values[at] = value), (parts.mayLack[at] &&= mayLack);
  }

  private mustIgnoreThis(c: ClassInfo, pos: i32): void {
  }

  private spreadInto(parts: Parts, source: Val, isReplaced: (name: string) => boolean): void {
    const shape = this.shapeOf(source.type), c = shape.cls, pos = source.pos;
    if (shape.kind <= TK.F32 || this.isBig(shape)) return;
    if (shape.kind === TK.Str && this.p.guest === null) return void this.callLib("$hasNoKeys", [source], pos);
    if (c === null || shape.kind === TK.Str || c.isTuple || (c.sym !== null && c.module!.isLib)) this.fail("type", "Cannot spread " + source.type.toString(), pos);
    if (this.takesProperties(shape) && this.ts.guesses!.addsToErrors) this.fail("unsupported", "The type does not tell what has been added to this error", pos);
    this.mustHaveNoSide(source);
    if (this.p.guest === null && c.fields.some(f => hidesMethod(f.name))) this.fail("erased", "A method may be among its properties", pos);
    const names = this.namesIn(c), order = c.field(ORDER), isFirst = parts.given.length + parts.added.length === 0;
    if (c.sym !== null && names.some(name => c.field(name)!.owner.module!.isLib)) this.fail("unsupported", "The type does not tell which of these are its own", pos);
    if (c.fields.some(f => isOfSymbol(f.name))) this.fail("unsupported", "This would copy a member whose key is a symbol", pos);
    this.mustIgnoreThis(c, pos);
    if (order === null && c.sym === null && names.some(name => c.field(name)!.optional)) this.lacksOrder(c, pos);
    const keys = order === null ? null : this.settle(this.callLib("$withKeys", [this.keysSoFar(parts, pos), this.fieldOf(source, order, pos)], pos));
    if (keys !== null) (parts.keys = keys), (parts.counted = Number.MAX_SAFE_INTEGER);
    for (const name of names) {
      const f = c.field(name)!, mayLack = order !== null && f.optional, at = parts.names.indexOf(name);
      let value = isReplaced(name) ? this.nothing(pos) : this.fieldOf(source, f, pos);
      if (mayLack && at >= 0 && !isReplaced(name)) {
        const yes = this.target(), no = this.target(), j = new Join();
        this.p.passing.replacing.add(name);
        parts.replaced.add(name);
        this.branchOnTruth(this.isPresent(source, name, pos), yes, no);
        if (this.start(yes)) this.arm(j, this.fieldOf(source, f, pos));
        if (this.start(no)) this.arm(j, parts.values[at]);
        value = this.finish(j, null, Want.Own, pos);
      }
      value = this.settle(value);
      if ([value.type, ...value.type.members].some(t => t.kind !== TK.Union && t.isSingleton() && !t.isUnit()) && !value.type.has(TK.Int)) parts.tags.add(value);
      if (keys !== null && at >= 0) (parts.values[at] = value), (parts.mayLack[at] &&= mayLack);
      else this.put2(parts, name, value, mayLack);
    }
    if (keys !== null) parts.counted = parts.names.length;
    for (const name of names) parts.given.push((c.field(name)!.optional ? "?" : "!") + name);
    if (!this.hasMore(shape)) return;
    parts.added.push(this.settle(this.value(this.rvalue(this.moreOf(source)), pos)));
    parts.counts.push(parts.keys === null ? this.value(this.number(parts.names.length), pos) : this.settle(this.member(this.keysSoFar(parts, pos), "length", null, pos)));
    parts.addedAt.push(parts.names.length);
    parts.givenAt.push(parts.given.length);
    parts.areFirst.push(isFirst);
  }

  private assemble(n: Node, parts: Parts, wanted: Type | null, expected: Type | null): Val {
    const { names, values } = parts, loosen = (v: Val, i: int): Type => (v.clo !== null ? this.rvalue(v).type : parts.tags.has(v) ? this.ts.owned(v.type) : this.loosened(this.ts.owned(v.type), n.pos, -100 - i));
    const has = (t: Type): boolean => names.every(name => t.cls!.field(name) !== null) && t.cls!.fields.every(f => f.optional || names.includes(f.name));
    const told = (t: Type): boolean => names.every((name, i) => !t.cls!.field(name)!.type.isSingleton() || this.overlaps(values[i].type, t.cls!.field(name)!.type));
    const shapes = this.literalTypes(expected).filter(t => t.kind === TK.Struct && t.cls!.sym === null && !t.cls!.isTuple);
    for (const t of shapes) this.p.resolveClass(t.cls!);
    const agrees = (t: Type): boolean => !parts.isBorne || names.every((name, i) => values[i].clo !== null || this.overlaps(this.ts.owned(values[i].type), t.cls!.field(name)!.type));
    const fitting = this.p.guest === null ? shapes.filter(t => has(t) && told(t) && agrees(t)) : [], tagsOf = (name: string): Type[] => [...new Set<Type>(fitting.map(t => t.cls!.field(name)!.type))];
    const tag = names.findIndex(name => tagsOf(name).length > 1 && tagsOf(name).every(t => t.isSingleton() && !t.isUnit()));
    if (tag >= 0) return this.assembleBy(n, parts, tag, tagsOf(names[tag]), expected);
    const holds = (t: Type): boolean => expected !== null || this.p.guest !== null || names.every((name, i) => !values[i].type.has(TK.Undef) || parts.mayLack[i] || parts.replaced.has(name) || this.ts.isSubtype(this.ts.undef, t.cls!.field(name)!.type));
    const found = [...(wanted === null ? [] : [wanted]), ...shapes].find(t => has(t) && told(t) && agrees(t) && holds(t));
    const isMore = (t: Type): boolean => t.cls!.fields.every(f => f.optional || isReserved(f.name) || names.includes(f.name)) && names.every((name, i) => t.cls!.field(name) === null || values[i].clo !== null || this.overlaps(this.ts.owned(values[i].type), t.cls!.field(name)!.type));
    if (found === undefined && parts.isBorne && shapes.length > 0 && !shapes.some(isMore)) return this.trapped("this is not what is declared", n.pos);
    const meant = (t: Type, i: int): Type => (this.p.guest === null && t.kind === TK.Union && !parts.mayLack[i] && parts.replaced.has(names[i]) && this.mayBeUnset(names[i]) && this.subtract(t, this.ts.undef).isNumber() ? this.subtract(t, this.ts.undef) : t);
    const type = found ?? this.p.shape(names, values.map((v, i) => meant(loosen(v, i), i)), false, parts.mayLack), c = type.cls!;
    if (parts.keys !== null && c.field(ORDER) === null) this.lacksOrder(c, n.pos);
    this.p.noteWritten(c, names.slice(), this.module, n.pos);
    const keys = c.field(ORDER) === null ? null : this.keysSoFar(parts, n.pos), result = this.blank(type, n.pos);
    for (const f of c.fields) {
      const i = names.indexOf(f.name), part = f.name === ORDER ? keys! : i < 0 ? this.nothing(n.pos) : values[i];
      if (this.p.guest === null && part.type.has(TK.Undef) && !this.ts.isSubtype(this.ts.undef, f.type) && (this.mayBeUnset(f.name) || (i >= 0 && !parts.mayLack[i] && !parts.replaced.has(f.name) && this.ts.guesses?.isTimid === false))) this.p.vacate(c, f.name), this.fail("copy", "'" + f.name + "' may be undefined", n.pos);
      if (this.lacksRoomOf(f.type, part.type)) this.mustBeVacant(c, f.name, n.pos);
      this.store(this.fieldPlace(this.varPlace(result.v!), f), this.coerce(part, f.type), true, n.pos);
    }
    for (const [i, more] of parts.added.entries()) {
      const later = parts.given.slice(parts.givenAt[i]), marked = (mark: string): string[] => later.filter(name => name.startsWith(mark)).map(name => name.slice(1));
      const isOld = (name: string): boolean => parts.given.slice(0, parts.givenAt[i]).includes("!" + name.slice(1));
      this.copyMore(result, more, later.filter(name => name.startsWith("!") && isOld(name)).map(name => name.slice(1)), marked("!"), marked("?"), later.every(isOld) ? this.value(this.number(-1), n.pos) : parts.counts[i], parts.areFirst[i]);
    }
    return this.putAway(result, expected);
  }

  /** Which type it is turns out as it runs. */
  private assembleBy(n: Node, parts: Parts, tag: int, ways: Type[], expected: Type | null): Val {
    const v = this.rvalue(parts.values[tag]), j = new Join();
    for (const one of ways) {
      const yes = this.target(), no = this.target(), more = parts.clone();
      this.plainBranch(this.equals(v, this.singleton(one), n.pos), yes, no, n.pos);
      more.values[tag] = this.value(this.singleton(one), n.pos);
      if (this.start(yes)) this.arm(j, this.assemble(n, more, null, expected));
      this.start(no);
    }
    if (!this.dead) this.trapped("this is not what is declared", n.pos);
    return this.finish(j, expected, Want.Own, n.pos);
  }

  private literalFrom(n: Node, first: int, parts: Parts, given: Type | null, expected: Type | null, ways: int): Val {
    let wanted = given;
    for (let i = first; i < n.list.length; i++) {
      const p = n.list[i];
      if (p.kind !== K.Spread) {
        const name = this.propName(p), f = wanted?.cls!.field(name) ?? null;
        this.put2(parts, name, this.seize(f !== null ? this.forField(p.b!, wanted!, f) : this.asDeclared(p.b!, this.toKeep(p.b!, null, null, Want.Own))), false);
        parts.given.push("!" + name);
        continue;
      }
      const isReplaced = (name: string): boolean => n.list.slice(i + 1).some(q => q.kind === K.Prop && this.propName(q) === name);
      const found = this.laxly(p.a!, null, Want.Borrow, Lack.Look), fields = found.unseen === null ? null : this.shapeOf(this.ts.nonNullish(found.type)).cls?.fields;
      const isMissed = fields != null && !n.has(IS_SIFTED) && fields.some(f => !f.optional && !isReserved(f.name) && !isReplaced(f.name) && !parts.names.includes(f.name));
      const source = this.settle(this.lend(isMissed ? this.seen(found) : found));
      const shape = this.shapeOf(source.type), isOpen = shape.kind === TK.Union || (shape.kind === TK.Class && this.p.isExtended(shape.cls!.decl!));
      if (isOpen && ways > 16) this.fail("unsupported", this.p.because("There are too many kinds of objects that this may make", source.type), p.pos);
      const byKey = (from: Parts, record: Val): Val => {
        const made = this.settle(this.putAway(this.assemble(n, from, wanted, expected), expected));
        this.callLib("$assignByKey", [this.lend(made), record], p.pos);
        return made;
      };
      const isLast = i === n.list.length - 1 && wanted !== null && this.p.guest === null;
      if (isLast && this.isRecord(source.type)) return byKey(parts, source);
      if (isOpen) {
        return this.asMade(source, made => {
          const more = parts.clone();
          if (isLast && this.isRecord(made.type)) return byKey(more, made);
          more.isBorne ||= this.p.isBorneIn(made.type, shape);
          this.spreadInto(more, made, isReplaced);
          return this.literalFrom(n, i + 1, more, wanted, expected, ways * Math.max(shape.members.length, 2));
        });
      }
      this.spreadInto(parts, source, isReplaced);
      if (expected === null && shape.kind === TK.Struct && this.literalFits(n, shape)) wanted ??= shape;
    }
    return this.assemble(n, parts, wanted, expected);
  }

  private forField(n: Node, holder: Type, f: Field): Val {
    const none = this.placeholder(n);
    if (f.type.isNumber() && none === null) return this.expr(n, f.type, Want.Own);
    const val = none ?? this.orUnseenPart(n, this.laxly(n, f.type, Want.Own), f.type, true);
    this.noteIfEmptied(f, val);
    if (val.unseen === null || f.type.kind === TK.Any || this.ts.isSubtype(val.unseen, f.type)) return val;
    if (this.isLikelyIn(f.name, val) && (val.unseen === this.ts.undef || val.isSure || !val.isRemote)) this.mustBeVacant(holder.cls!, f.name, n.pos, this.subtract(val.unseen, f.type));
    return this.seen(val, f.type);
  }

  private mustBeVacant(c: ClassInfo, name: string, pos: i32, unseen: Type = this.ts.undef): void {
    const before = this.ts.guesses!.vacant.size;
    this.p.vacate(c, name, unseen);
    if (this.ts.guesses!.vacant.size > before) (this.ts.guesses!.isBold = true), this.failLater("copy", "'" + name + "' may be undefined", pos, true);
  }

  spreadLiteral(n: Node, wanted: Type | null, expected: Type | null): Val {
    return this.literalFrom(n, 0, new Parts(), wanted, expected, 1);
  }

  /** `Object.assign(target, source)`, where both are as they have been made */
  private assignAll(target: Val, source: Val, code: Val | null): Val {
    const pos = target.pos, c = this.shapeOf(source.type).cls;
    if (c !== null) this.mustIgnoreThis(c, pos);
    if (this.isRecord(target.type)) return this.callMethod(target, "$assign", [source], pos);
    if (source.type.kind <= TK.F32) return this.nothing(pos);
    if (source.type.kind === TK.Str && this.p.guest === null && !this.p.isUntyped) return this.callLib("$hasNoKeys", [source], pos);
    if (this.isRecord(source.type)) return this.callLib("$assignByKey", [target, source], pos);
    if (c === null || c.isTuple || this.shapeOf(source.type).kind === TK.Str) this.fail("unsupported", "The type does not tell what a " + source.type.toString() + " has", pos);
    this.mustHaveNoSide(source);
    target.isExact ||= this.p.guest === null && this.takesProperties(this.shapeOf(target.type));
    return this.eachField(source, code, (name, value) => {
      this.makeRoomIn(target, c.field(name), value);
      const isMethod = !this.p.isUntyped && this.p.guest === null && target.type.kind === TK.Class && this.p.isOwnClass(target.type.cls) && target.type.cls!.field(name) === null && target.type.cls!.decl !== null && this.p.declarer(target.type.cls!, name) !== null;
      if (!isMethod) return this.assignMember(target, name, value);
      if (!this.p.passing.spelled.has(name + ":") && c.field(name)!.optional) return void this.trapped("a method is replaced", pos);
      if (this.mayBeUnset(name)) this.fail("erased", "This may hide a method", pos);
      const given = value.type.has(TK.Undef) ? this.checkedPart(value, this.subtract(value.type, this.ts.undef), Want.Borrow) : value;
      this.put(this.methodRead(target, this.p.declarer(target.type.cls!, name)!, name, true, null, pos), given, false);
    });
  }

  private mayBeUnset(name: string): boolean {
    return this.p.words.has("unset " + name) || this.ts.guesses?.vacant.has("~" + name) === true;
  }

  private makeRoomIn(target: Val, from: Field | null, value: Val): void {
    const c = this.shapeOf(target.type).cls, f = from === null ? null : (c?.field(from.name) ?? null);
    if (f === null || this.p.guest !== null || this.ts.guesses?.isTimid !== false || !value.type.has(TK.Undef) || this.ts.isSubtype(this.ts.undef, f.type)) return;
    if (from!.optional) this.p.passing.replacing.add(f.name);
    if (from!.optional && !this.mayBeUnset(f.name)) return;
    if (c!.sym === null) this.mustBeVacant(c!, f.name, target.pos);
    else this.p.lapse(this.p.keyOfLapse(this.fieldPlace(this.aggregate(target), f)), this.ts.undef);
  }

  /** A copy of an object of an object type, with what `change` makes of the values */
  private remade(obj: Val, change: Val): Val {
    const t = this.shapeOf(obj.type), pos = obj.pos, made = this.blank(t, pos);
    this.mustIgnoreThis(t.cls!, pos);
    if (t.cls!.fields.some(f => isOfSymbol(f.name))) return this.beyondTypes("a member whose key is a symbol", pos);
    for (const f of t.cls!.fields) {
      const old = this.value(this.rvalue(this.fieldOf(obj, f, pos)), pos);
      this.store(this.fieldPlace(this.varPlace(made.v!), f), this.coerce(f.name === ORDER ? this.callLib("$withKeys", [this.textOf("", pos), old], pos) : f.name === MORE ? this.callLib("$mappedMore", [old, change], pos) : this.callValue(change, this.given([old]), pos), f.type), true, pos);
    }
    return made;
  }

  /** Nothing of it is known to JavaScript only. */
  private isPlainData(t: Type, seen: Type[]): boolean {
    const shape = this.shapeOf(t), all = (parts: Type[]): boolean => parts.every(part => this.isPlainData(part, seen));
    if (seen.includes(shape)) return true;
    seen.push(shape);
    if (shape.kind === TK.Union) return all(shape.members);
    if (shape.elem !== null) return shape.name === "" && all([shape.elem]);
    if (shape.kind === TK.Struct) return shape.cls!.sym === null ? all(shape.cls!.fields.map(f => f.type)) : this.isRecord(shape) && all(shape.cls!.targs);
    return shape.kind === TK.Str || shape.kind < TK.Any;
  }

  private lendAll(to: Val, kind: string, n: Node): Val {
    const ts = this.ts, s = ["Array", "string", "number", "boolean", "$View"].includes(kind) ? null : kind === "Iterator" ? this.p.lib("Generator") : this.p.lookup(this.p.main!, kind)?.module.isLib === true ? this.p.lookup(this.p.main!, kind) : this.p.lib(kind);
    const t = kind === "Array" ? this.p.placed(ts.array(ts.any)) : kind === "string" ? ts.str : kind === "number" ? ts.f64 : kind === "boolean" ? ts.bool : s === null ? (this.p.objectFor(this.p.typedArray("Uint8Array")!) ?? this.p.placed(this.p.typedArray("Uint8Array")!)) : this.p.classOf(s, s.node.targs.map(() => ts.any));
    for (const each of new Set<string>([...this.p.words, ...this.p.spelled])) {
      if (!each.includes(" ") && (kind !== "Iterator" || isStandard(kind, each)) && !(this.p.words.has("%wraps") && this.isPrimitive(t) && (each === "toString" || each === "valueOf")) && this.isOnLoan(t, each) && !this.hasMember(t, "get " + each)) this.callLib("$lendMember", [to, this.textOf(each, n.pos), this.memberOf(t, each, n.pos)], n.pos);
      else if (each !== "length" && isStandard(kind, each) && this.hasMember(t, kind === "DataView" && each.startsWith("b") ? each : "get " + each)) this.callLib("$lendGetter", [to, this.textOf(each, n.pos), this.callLib("$$getter", [this.value(this.string(each), n.pos), this.value(this.string(kind), n.pos)], n.pos)], n.pos);
    }
    return this.nothing(n.pos);
  }

  aboutTypes(name: string, n: Node): Val | null {
    if (this.p.usual === null) return null;
    const arg = (i: int): Val => this.settle(this.lend(this.expr(n.list[i], null, Want.Borrow)));
    switch (name) {
      case "$byClosure":
        return this.byClosure(n);
      case "$property":
        return this.property(arg(0), arg(1));
      case "$$lends":
        return this.value(this.boolean(n.list[1].kind === K.True ? this.p.words.has("%reified Array") && this.p.words.has(n.list[0].str) : this.p.words.has("%reified") || this.p.hasWebClasses), n.pos);
      case "$lentTo":
        return this.invoked(arg(0), arg(1).type.str, n.list.slice(3).map(a => new Arg(a, null)), null, arg(2).type.str);
      case "$$plainly":
        return this.methodOfUntyped(arg(0), n.list[1].str, n.list.slice(2).map(a => new Arg(a, null)), true);
      case "$propertyOfAny": {
        const x = arg(0), key = arg(1);
        const isOdd = (t: Type): boolean => this.hasMember(t, "$traps") || this.hasMember(t, "$staysOpen") || (!key.type.lit && this.p.words.has("Proxy()"));
        const isApart = (t: Type): boolean => key.type.kind === TK.Any && t.kind === TK.Class && !this.isRecord(t) && this.heldIn(t) === null && this.shapeOf(t).elem === null;
        return this.asMade(x, it => (isApart(it.type) ? this.callLib(isOdd(it.type) ? "$propertyApart" : "$plainApart", [it, key, x], n.pos) : isOdd(it.type) ? this.callLib("$propertyIn", [it, key, x], n.pos) : this.vague(this.property(it, key))), t => !this.isUnheardOf(t, key) && !this.isLeftOver(t, key.type, false), () => this.ofTheRest(x, key));
      }
      case "$asHeldLike": {
        const like = this.ts.owned(arg(1).type), each = this.expr(n.list[2], null, Want.Borrow);
        return this.asMade(arg(0), made => this.callValue(each, this.given([made]), n.pos), t => this.heldIn(t) !== null && (!this.p.isMixed || this.isAlike(this.heldIn(t)!, like)), () => this.value(this.boolean(false), n.pos));
      }
      case "$setPropertyOfAny": {
        const x = arg(0), key = arg(1), value = arg(2);
        return this.asMade(x, it => (this.hasMember(it.type, "$traps") ? this.callLib("$setThrough", [it, key, value], n.pos) : this.setProperty(it, key, value)), t => !this.isUnheardOf(t, key) && !this.isPrimitive(t) && !this.isSetBeyond(t, key.type), () => this.callLib("$setBeyond", [x, key, this.vague(value)], n.pos));
      }
      case "$setProperty":
        return this.setProperty(arg(0), arg(1), arg(2));
      case "$removed": {
        const from = arg(0), key = arg(1);
        if (this.p.isUntyped && this.heldIn(from.type) !== null) return this.callLib("$takeFrom", [from, key], n.pos);
        const of = this.shapeOf(from.type).cls, isError = this.takesProperties(from.type);
        if (this.p.isOwnClass(of) && (key.type.lit ? of!.field(key.type.str) !== null && [key.type.str, "by key"].some(how => this.p.words.has("%deletes " + how)) : !isError && of!.fields.length > 0 && this.p.words.has("%deletes by key"))) this.p.asksTooMuch(0, this.module, n.pos);
        if (!this.p.opensClasses && isError) return this.removeFromError(from, key, n.pos);
        const form = this.shapeOf(from.type), isBare = this.isPrimitive(form) || form.elem !== null || of?.isTuple === true || (of?.module?.isLib === true && of!.sym !== null && !this.isRecord(form));
        if (!this.p.isUntyped && this.p.guest === null && isBare && key.type.lit && key.type.kind === TK.Str && !isIndex(key.type.str) && !this.hasMember(form, key.type.str) && key.type.str !== "length") return this.value(this.boolean(true), n.pos);
        if (this.isNoField(from, key)) return (from.isExact = true), this.remove(from, key, n.pos);
        if (this.mayHaveSide(from) && !this.mayBeHoley(this.shapeOf(from.type))) return this.callLib("$removeBeyond", [this.vague(from), key], n.pos);
        if (this.mayHaveSide(from)) return this.callLib("$removeFromList", [from, key], n.pos);
        if (this.mayBeHoley(this.shapeOf(from.type))) return this.mustBeThawed(from, this.shapeOf(from.type), "pop", true), this.callLib("$makeHole", [from, key], n.pos);
        if (this.p.opensClasses && this.takesProperties(from.type)) return this.callMethod(from, "$remove", [this.plainKey(key)], n.pos);
        const holder = this.shapeOf(from.type), lost = key.type.lit && this.canGetMore(holder) && holder.cls!.sym === null ? holder.cls!.field(key.type.str) : null;
        if (lost !== null && !lost.optional && this.p.makeOptional(holder.cls!, lost.name)) this.fail("type", "'" + lost.name + "' may be missing", n.pos);
        return this.orTrap(() => (this.isRecord(from.type) || this.hasMore(from.type) || this.shapeOf(from.type).cls?.field(ORDER) != null ? this.remove(from, key, n.pos) : this.beyondTypes("this cannot be deleted", n.pos)), n.pos);
      }
      case "$noteKeys": {
        const made = this.expr(n.list[0], null, Want.Borrow), c = this.shapeOf(made.type).cls!, order = c.field(ORDER), names = c.fields.map(f => f.name).filter(it => it !== ORDER && it !== MORE);
        this.p.taken.add(c);
        if (order !== null) this.store(this.fieldPlace(this.aggregate(made), order), this.rvalue(this.callLib("$orderIn", [arg(1), this.textOf(names.join("\0"), n.pos), this.textOf(this.p.codesOf(names), n.pos), arg(2)], n.pos)), false, n.pos);
        return this.nothing(n.pos);
      }
      case "$mustHaveNoSymbols":
        if (this.shapeOf(arg(0).type).cls?.fields.some(f => isOfSymbol(f.name)) === true) this.p.asksTooMuch(0, this.module, n.pos);
        return this.nothing(n.pos);
      case "$isOnlyRead": {
        const it = arg(0), c = this.shapeOf(it.type).cls;
        return this.byName(arg(1), this.p.isOwnClass(c) ? this.propertiesOf(c!).filter(each => this.isOnlyRead(it.type, each)) : [], Want.Borrow, () => this.value(this.boolean(true), n.pos), () => this.value(this.boolean(false), n.pos));
      }
      case "$isLiteral":
        return this.value(this.boolean(this.expr(n.list[0], null, Want.Borrow).type.lit), n.pos);
      case "$isContentWith": {
        const kind = arg(1).type.str, maker = kind === "$View" ? (this.p.words.has("Buffer") ? "" : "Array") : kind.slice(0, 1).toUpperCase() + kind.slice(1);
        return this.value(this.boolean(isContentWith(maker, arg(0).type.str, n.list[2].num | 0)), n.pos);
      }
      case "$memberFor":
        return this.vague(this.byName(arg(1), this.lentBy(arg(0).type), Want.Borrow, name => this.lentBySome(arg(0), this.memberOf(arg(0).type, name, n.pos), name), () => this.nothing(n.pos)));
      case "$lendOthers": {
        const others = ["WeakMap", "WeakSet", "WeakRef", "ArrayBuffer", ...MADE_PLAINLY.map(it => it[0])].filter(it => this.p.words.has("%lends " + it)), to = arg(0);
        return this.byName(arg(1), others, Want.Borrow, kind => this.lendAll(to, kind, n), () => this.nothing(n.pos));
      }
      case "$lendAll":
        return this.lendAll(arg(0), n.list[1].str, n);
      case "$trapIfCut":
        this.mustGetAll(this.rvalue(this.expr(n.list[0], null, Want.Borrow)), n.pos);
        return this.nothing(n.pos);
      case "$isMarkedFrozen": {
        const it = arg(0), flag = this.shapeOf(it.type).cls?.field(FROZEN) ?? null;
        if (flag !== null) return this.fieldOf(it, flag, n.pos);
        return this.p.isFreezable(this.ts.owned(this.shapeOf(it.type))) && it.type.cls?.isPlaced === true ? this.callLib("$isFrozenList", [it], n.pos) : this.nothing(n.pos);
      }
      case "$hasMethod": {
        const c = this.methodsOf(this.expr(n.list[0], null, Want.Borrow).type), key = this.expr(n.list[1], null, Want.Borrow).type.str;
        return this.value(this.boolean(c !== null && (this.p.declarer(c, key) !== null || this.moreFor(c, key) !== null)), n.pos);
      }
      case "$isMethod":
        return this.value(this.boolean(this.isMethod(this.expr(n.list[0], null, Want.Borrow).type, this.expr(n.list[1], null, Want.Borrow).type.str)), n.pos);
      case "$asKept": {
        const x = this.expr(n.list[0], null, Want.Borrow);
        return this.p.isMisplaced(x.type) ? this.value(this.coerce(x, this.p.placed(x.type)), n.pos) : x;
      }
      case "$tellsHoles":
        return this.value(this.boolean(this.tellsHoles(this.shapeOf(this.expr(n.list[0], null, Want.Borrow).type))), n.pos);
      case "$kindOfHoles":
        return this.value(this.kindOfHoles(this.shapeOf(this.expr(n.list[0], null, Want.Borrow).type)), n.pos);
      case "$membersOfList":
        return this.value(this.string(this.namesBuiltInto(this.shapeOf(this.expr(n.list[0], null, Want.Borrow).type))), n.pos);
      case "$membersOf": {
        const shape = this.shapeOf(this.expr(n.list[0], null, Want.Borrow).type), isTyped = this.isTypedList(shape) || shape.kind === TK.Typed || shape.cls?.field("$liesIn") != null;
        return this.value(this.string((isTyped ? membersOf("$View")!.split(" ").filter(each => !this.isOnlyForBytes(shape, each)).join(" ") + (shape.cls?.sym?.name === "Buffer" ? " " + membersOf("Buffer") : "") : shape.cls === null ? null : this.standardIn(shape.cls)) ?? "?"), n.pos);
      }
      case "$kindOfItems":
        return this.value(this.number(this.kindOfItems(this.shapeOf(this.expr(n.list[0], null, Want.Borrow).type))), n.pos);
      case "$isSparse":
        return this.value(this.boolean(this.p.isSparse(this.ts.owned(this.shapeOf(this.expr(n.list[0], null, Want.Borrow).type)))), n.pos);
      case "$$mayBeTold":
        return this.value(this.boolean(this.p.words.has("tells") && this.p.guest === null), n.pos);
      case "$makesGenerator": {
        const c = this.methodsOf(arg(0).type), owner = c === null ? null : this.p.declarer(c, "@@iterator");
        return this.value(this.boolean(this.p.words.has("sends") && owner?.members.get("@@iterator")!.b!.has(F.Star) === true && !this.p.isRedefined(c!.decl!, "@@iterator")), n.pos);
      }
      case "$$passesAll":
        return this.value(this.boolean((this.p.isUntyped || (this.p.words.has("return()") && this.p.guest === null)) && this.hasMember(this.generator!.type, "$asked")), n.pos);
      case "$isLeftAtOnce":
        return this.callMethod(this.value(this.generator!, n.pos), "$returns", [], n.pos);
      case "$$applied": {
        const it = this.expr(n.list[0], null, Want.Borrow);
        return it.type.kind === TK.Any && this.p.asksJs(this.module) ? this.callLib("$listToApply", [it], n.pos) : it;
      }
      case "$$kept": {
        const it = this.expr(n.list[0], null, Want.Auto);
        return it.type.kind === TK.Struct && it.type.cls!.module?.isLib === true && this.hasMember(it.type, "$next") ? this.lasting(it, null) : it;
      }
      case "$$returning":
        return this.callMethod(this.value(this.generator!, n.pos), "$asked", [], n.pos);
      case "$$isAsked":
      case "$$isSentTo":
        if (name === "$$isAsked" && this.p.words.has("tells") && this.p.guest === null && this.methodsOf(arg(0).type)?.module?.isLib === false && this.hasMember(arg(0).type, "next")) return this.value(this.boolean(true), n.pos);
        return this.value(this.boolean(this.hasMember(arg(0).type, "$sent") || (this.p.isUntyped && arg(0).type.kind === TK.Any && (this.p.computed.has("value") || ["tells", "%redefines", "Proxy()", "arguments"].some(word => this.p.words.has(word))))), n.pos);
      case "$mustBeShared": {
        const t = this.p.resolve(n.targs[0], this.site);
        if (!this.ts.isCopy(t)) this.p.blameForCopy(t), this.failLater("copy", "What a promise holds can be asked for again", n.pos);
        return this.nothing(n.pos);
      }
      case "$isPlainData":
        return this.value(this.boolean(this.isPlainData(this.expr(n.list[0], null, Want.Borrow).type, [])), n.pos);
      case "$sizeOfItems":
        return this.value(this.number(sizeOfItems(this.shapeOf(this.expr(n.list[0], null, Want.Borrow).type).name)), n.pos);
      case "$seenAs": {
        const x = arg(0), isLent = this.p.guest !== null && x.type.isView() && this.canBeSeen(this.p.placed(this.ts.owned(x.type)));
        if (isLent) this.fail("copy", "JavaScript may have added to this", n.pos);
        return this.canBeSeen(x.type) ? this.callLib("$faceOf", [x], n.pos) : this.value(this.singleton(this.ts.empty), n.pos);
      }
      case "$freeze":
        return this.freeze(this.asMadeIfOfLibrary(arg(0)));
      case "$reformed":
        return this.reformed(arg(0), this.p.resolve(n.targs[0], this.site));
      case "$assignAll":
        return this.assignAll(arg(0), arg(1), n.list.length > 2 ? arg(2) : null);
      case "$remade":
        return this.remade(arg(0), this.expr(n.list[1], null, Want.Borrow));
      case "$originOf":
        return this.originOf(this.expr(n.list[0], null, Want.Borrow));
      case "$numberOfType":
        return this.value(this.number(this.expr(n.list[0], null, Want.Borrow).type.id), n.pos);
      case "$sortOfFunction":
        return this.nameOfFunction(this.expr(n.list[0], null, Want.Borrow), false, true, true);
      case "$$noteSource": {
        const printed = this.p.hints?.printedFor(this.module) ?? null, place = printed?.placeOf(n.list[1].num, n.list[2].num);
        return place === undefined ? this.nothing(n.pos) : this.callLib("$wrote", [this.vague(arg(0)), this.textOf(printed!.text, n.pos), this.value(this.number(place[0]), n.pos), this.value(this.number(place[1]), n.pos)], n.pos);
      }
      case "$textOfFunction":
        return this.textOfFunction(this.expr(n.list[0], null, Want.Borrow));
      case "$nameOfFunction":
        return this.nameOfFunction(this.expr(n.list[0], null, Want.Borrow), n.list.length > 1, n.list.length !== 2);
      default:
        return super.aboutTypes(name, n);
    }
  }

  sourceOf(decl: Node, m: Module, pos: i32): Val {
    if (decl.raw.startsWith(BOUND)) return this.textOf("function " + nameOfFunction(decl).slice(6) + "() { [native code] }", pos);
    if (decl.kind === K.Func && decl.has(IS_NATIVE)) return this.textOf("function " + nameOfFunction(decl) + "() { [native code] }", pos);
    const printed = this.p.hints?.printedFor(m) ?? null, place = printed?.placeOf(decl.pos, decl.end);
    if (place === undefined) return this.trapped("the text of this function is not known", pos);
    return this.callLib("$partOfText", [this.textOf(printed!.text, pos), this.value(this.number(place[0]), pos), this.value(this.number(place[1]), pos)], pos);
  }

  private textOfFunction(f: Val): Val {
    if (f.type.kind === TK.Static) return this.sourceOf(f.type.sym!.node, f.type.sym!.module, f.pos);
    if (f.type.cls?.isMeta === true) return this.forEachClass(f, this.ts.str, named => this.sourceOf(named.type.sym!.node, named.type.sym!.module, f.pos));
    if (f.clo !== null) return this.sourceOf(f.clo.proto.node, f.clo.proto.module, f.pos);
    const pos = f.pos, j = new Join(), v = this.rvalue(f);
    for (const c of this.closuresOf(f.type, () => true)) {
      const yes = this.target(), no = this.target(), test = this.emitTo(Op.Is, this.ts.bool, pos), decl = this.p.closures.get(c);
      test.a = v;
      test.ty = c.type;
      test.name = "exact";
      this.plainBranch(test.dst!, yes, no, pos);
      this.start(yes);
      if (this.p.standIns.has(c)) this.arm(j, this.callLib("$textBehind", [this.fieldOf(this.value(this.convert(v, c.type!, How.Proven, pos), pos), c.field("f")!, pos)], pos));
      else this.arm(j, decl === undefined ? this.trapped("the text of this function is not known", pos) : this.sourceOf(decl, this.p.homesOfClosures.get(c)!, pos));
      this.start(no);
    }
    this.trapped("the text of this function is not known", pos);
    return this.finish(j, this.ts.str, Want.Borrow, pos);
  }

  /** The length and the name of a function of the library */
  private faceInLibrary(made: CloProto): [int, string] | null {
    if (made.creator !== null && made.module.isLib && made.module.path.includes("/usual/promise")) return [made.node.list.length, ""];
    if (made.creator !== null || !made.module.isLib) return null;
    const c = made.thisClass, member = c === null ? made.node.str : ([...c.members].find(([, m]) => m.b === made.node)?.[0] ?? ""), name = member.replace("static ", "").split("$")[0];
    const inNode = c === null ? faceInNode(made.module.path, name, arityOf(made.node)) : null, length = this.p.openGlobalValues().lengthOf(c === null ? member : c.name.split("$")[0] + "." + name);
    return inNode ?? (length < 0 || (c !== null && !member.startsWith("static ")) ? null : [length, name]);
  }

  /** `isForFace`: with its length in the place of its kind */
  nameOfFunction(f: Val, isForFace: boolean, isSure: boolean = !isForFace, tellsMakers: boolean = false): Val {
    if (f.type.kind === TK.Any) return this.asMade(this.settle(f), made => this.nameOfFunction(this.member(made, "f", null, f.pos), isForFace, isSure, tellsMakers), t => this.heldIn(t) !== null, () => this.trapped("not a function", f.pos));
    if (this.isOpen(f.type)) return this.callMethod(f, "$about", [this.value(this.boolean(isForFace), f.pos)], f.pos);
    if (f.type.cls?.isMeta === true) return this.trapped("the text of a class", f.pos);
    const pos = f.pos, j = new Join(), unknown = (): void => void (tellsMakers ? this.arm(j, this.textOf("00 ", pos)) : !isSure ? this.arm(j, this.textOf(f.type.required + " ", pos)) : this.trapped("the name of this function is not known", pos));
    const text = (decl: Node, length: int = arityOf(decl), name: string = !tellsMakers && decl.raw.startsWith(BY_KEY) ? decl.raw : nameOfFunction(decl)): Val => this.textOf((tellsMakers ? String(decl.has(F.Star) && !decl.has(F.Method) ? 2 : decl.has(F.Arrow | F.Method | F.Async | F.Getter | F.Setter) ? 0 : decl.has(ASKS) ? 3 : 1) + ((decl.has(F.Async) ? 1 : 0) + (decl.has(F.Star) ? 2 : 0)) : isForFace ? length + kindOf(decl) : (decl.has(F.Async) ? "Async" : "") + (decl.has(F.Star) ? "Generator" : "") + "Function") + " " + name + (tellsMakers && decl.has(F.Star) ? "\0" + (this.p.idOf(decl) + 1) : ""), pos);
    const told = (decl: Node): Val => {
      const [, length, sort] = decl.raw.startsWith(BOUND) ? decl.raw.slice(0, decl.raw.lastIndexOf(".")).split(" ") : ["", "", ""];
      if (length === "?" || (length === "" && this.p.guest === null && nameOfFunction(decl).startsWith("bound "))) return this.trapped("the name of this function is not known", pos);
      return length === "" || tellsMakers ? text(decl) : this.textOf((isForFace ? length : sort + "Function") + " " + nameOfFunction(decl), pos);
    };
    const isGuess = (decl: Node): boolean => isSure && !tellsMakers && this.p.guest === null && !decl.has(F.Method) && decl.raw.startsWith(PERHAPS);
    const own = f.clo?.proto.module.isLib === true && !tellsMakers && this.p.guest === null ? this.faceInLibrary(f.clo!.proto) : undefined;
    if (own != null) return text(f.clo!.proto.node, own[0], own[1]);
    if (own === null && isSure) return this.trapped("the name of this function is not known", pos);
    if (f.clo !== null) return isGuess(f.clo.proto.node) ? this.trapped("the name of this function is not known", pos) : told(f.clo.proto.node);
    const v = this.rvalue(f);
    for (const c of this.closuresOf(f.type, () => true)) {
      const yes = this.target(), no = this.target(), test = this.emitTo(Op.Is, this.ts.bool, pos), decl = this.p.closures.get(c);
      const made = this.p.makers.get(c), face = made === undefined ? null : this.faceInLibrary(made);
      test.a = v;
      test.ty = c.type;
      test.name = "exact";
      this.plainBranch(test.dst!, yes, no, pos);
      this.start(yes);
      if (this.p.standIns.has(c)) this.arm(j, this.callLib(tellsMakers ? "$sortAndName" : !isForFace ? "$kindAndName" : isSure ? "$lengthAndName" : "$lengthOrGuessAndName", [this.fieldOf(this.value(this.convert(v, c.type!, How.Proven, pos), pos), c.field("f")!, pos)], pos));
      else if (c.boundTo >= 0 && (isSure || this.p.guest !== null) && !tellsMakers) this.arm(j, this.callLib("$asBound", [this.callLib(!isForFace ? "$kindAndName" : isSure ? "$lengthAndName" : "$lengthOrGuessAndName", [this.fieldOf(this.value(this.convert(v, c.type!, How.Proven, pos), pos), c.field("f")!, pos)], pos), this.value(this.number(c.boundTo), pos)], pos));
      else if (decl !== undefined && !isGuess(decl)) this.arm(j, told(decl));
      else if (decl !== undefined || face === null || tellsMakers) unknown();
      else this.arm(j, text(made!.node, face[0], isForFace && this.p.guest !== null ? "\x04" + (made!.thisClass === null ? "" : made!.thisClass!.name.split("$")[0] + ".") + face[1] : face[1]));
      this.start(no);
    }
    unknown();
    return this.finish(j, this.ts.str, Want.Borrow, pos);
  }
}
