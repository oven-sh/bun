"use dough";
import { F, K, Node } from "./ast.ts";
import { kindOf, TYPED, WELL_KNOWN } from "./border.ts";
import { How, Join, Target, Val, Want } from "./builder.ts";
import { Arg, Callee, Calls, Inference } from "./calls.ts";
import { Guest, QUESTIONS } from "./guest.ts";
import { Ins, Module, Op, Place, SK, Signature, Sym, Var, whereIs } from "./ir.ts";
import { LEFT } from "./left.ts";
import { ABOUT } from "./lessons.ts";
import { usesThis } from "./plainer.ts";
import { Site, isRef, parametersOf } from "./program.ts";
import { AROUND } from "./sugar.ts";
import { ClassInfo, TK, Type } from "./types.ts";

const BY_PATTERN = ["replace", "replaceAll", "split"];
const SIZES = [1, 1, 1, 2, 2, 4, 4, 2, 4, 8, 8, 8];

/** What a guest does with values of JavaScript, and what becomes of values that cross. */
export abstract class Crossings extends Calls {
  /** In the constructor of a class that extends one of JavaScript. */
  newTarget: Var | null = null;

  abstract becomes(self: Val, pos: i32): void;

  private get g(): Guest {
    return this.p.guest!;
  }

  private host(name: string, args: Val[], pos: i32): Val {
    return this.callValue(this.functionValue(this.p.exportOf(this.p.lib("$H").from!, name)!, null, pos), this.given(args), pos);
  }

  private generic(name: string, types: Type[], args: Val[], pos: i32): Val {
    const s = this.p.lib(name);
    const env = this.p.bindTypeParams(s.node, types, s.module, this.p.root);
    return this.invoke2(new Callee(s.node, s.module, null, env, name), this.given(args), new Inference([], s.module, env), pos);
  }

  private literal(text: string, pos: i32): Val {
    return this.value(this.string(text), pos);
  }

  /** For a refusal */
  protected about(what: string, pos: i32): Val {
    return this.literal(this.p.lessons !== null && (this.module.origin ?? this.module).seesMore ? what + ABOUT + whereIs(this.module, pos) + ABOUT : what, pos);
  }

  any(val: Val): Val {
    return this.value(this.coerce(val, this.ts.any), val.pos);
  }

  /** A load and a store cannot share one. */
  private cache(name: string, pos: i32, how: string = "get"): Val {
    return this.at(this.varPlace(this.g.site(this.module.path + ":" + pos + how + name, name)), pos);
  }

  private set(s: Sym, pos: i32): Val {
    return this.value(this.convert(this.rvalue(this.at(this.varPlace(s.global!), pos)), this.ts.any, How.Cast, pos), pos);
  }

  private refuse(why: string, pos: i32): void {
    if (why !== "") this.fail("border", why, pos);
  }

  // ── names ──

  isForeign(t: Type): boolean {
    if (t.kind === TK.Static) return t.sym?.kind === SK.Class && this.p.isForeignClass(t.sym);
    return t.kind === TK.Class && t.cls!.isForeign;
  }

  foreignName(name: string, pos: i32): Val | null {
    if (name === LEFT) return this.set(this.g.leftOf(this.module), pos);
    if (this.p.guest !== null && AROUND.includes(name)) this.fail("unsupported", "'" + name + "' is for JavaScript", pos);
    return this.p.guest === null || name.startsWith("$") || name.startsWith("%") ? null : this.host("global", [this.cache(name, pos, "global")], pos);
  }

  private valueVia(via: Sym, pos: i32): Val {
    if (via.kind !== SK.Import) return this.host("global", [this.cache(via.name, pos, "global")], pos);
    const got = this.host("imported", [this.set(this.g.namespaceOf(via.from!), pos), this.cache(via.imported, pos)], pos);
    return this.value(this.convert(this.rvalue(got), this.ts.any, How.Cast, pos), pos);
  }

  foreignSymbol(s: Sym, named: Sym | null, expected: Type | null, pos: i32): Val | null {
    if (this.p.guest === null || s.kind === SK.Enum || s.kind === SK.Module) return null;
    const isAmbient = s.node.has(F.Declare) && !s.module.isForeign && (s.kind === SK.Class || !s.module.isLib);
    const via = this.p.edgeOf(named) ?? (isAmbient ? s : null);
    if (via === null) return null;
    if (s.kind === SK.Class || (s.kind === SK.Func && !s.isOverloaded)) {
      const val = s.kind === SK.Class ? this.staticVal(s, pos) : this.functionValue(s, expected, pos);
      val.via = via;
      return val;
    }
    const declared = s.kind === SK.Global && s.node.kind === K.Decl ? s.node.c : null;
    const got = this.valueVia(via, pos);
    return declared === null ? got : this.found(got, this.p.resolve(declared, new Site(s.module, this.p.root, null)), s.name);
  }

  /** It stays where it is. */
  private found(got: Val, declared: Type, what: string): Val {
    if (this.g.border.hasOriginals(declared)) return got;
    return this.accept(got, declared.has(TK.Typed) ? this.ts.borrowed(declared) : declared, this.about(what, got.pos), false);
  }

  /** What JavaScript has for a function, a class, an enum or a module. */
  private faceOf(val: Val): Val {
    const pos = val.pos;
    if (val.via !== null) return this.valueVia(val.via, pos);
    const proto = val.clo?.proto;
    if (proto?.module.isUsual === true && kindOf(proto!.node) === "f" && usesThis(proto!.node)) this.p.fail("closed", "This may be a constructor", proto!.module, proto!.node.pos);
    if (proto !== undefined && proto.creator !== null) return this.give(this.value(this.closureValue(val, val.ctx ?? this.looseSignature(val)), pos));
    if (proto !== undefined && proto.thisClass !== null) return this.methodOf(proto.thisClass, proto.node, pos);
    const s = val.type.sym !== null && proto === undefined ? val.type.sym : [...this.shared().protos].find(([, p]) => p === proto)![0];
    if (s.kind === SK.Module && s.from!.isForeign) return this.set(this.g.namespaceOf(s.from!), pos);
    if (s.module.isLib && this.p.isGlobal(s)) return this.host("global", [this.cache(s.name, pos, "global")], pos);
    if (s.module.isLib || s.kind === SK.Module) this.fail("border", "JavaScript cannot have '" + s.name + "' from here", pos);
    if (!this.g.entrances.has(this.module)) this.g.early.add(s);
    return s.kind === SK.Class ? this.set(this.g.border.faceOfClass(s, this.module, pos), pos) : this.callLib(this.g.border.face(s), [], pos);
  }

  private methodOf(c: ClassInfo, decl: Node, pos: i32): Val {
    const [name] = [...c.members].find(([, m]) => m.b === decl)!, s = c.module!.isLib ? this.p.lib(c.sym!.name.split("$")[0]) : c.sym!;
    if (!name.startsWith("static ")) this.fail("border", "JavaScript cannot have '" + name + "' from here", pos);
    return this.getNamed(this.any(this.staticVal(s, pos)), name.slice(7).split("$")[0], pos);
  }

  closureValue(val: Val, to: Type | null): Var {
    const proto = val.clo!.proto, isNamed = proto.creator === null && proto.thisClass !== null && this.p.asksJs(proto.module);
    return isNamed ? this.coerce(this.faceOf(val), to?.member(TK.Fn) ?? val.ctx ?? this.looseSignature(val)) : super.closureValue(val, to);
  }

  /** What has no type gets whatever JavaScript passes. */
  private looseSignature(val: Val): Type {
    const proto = val.clo!.proto;
    const at = new Site(proto.module, proto.env, proto.thisClass);
    const params = parametersOf(proto.node);
    const types = params.map(p => (p.c === null ? this.ts.any : p.b === null ? this.p.paramType(p, at) : this.ts.union2(this.p.paramType(p, at), this.ts.undef)));
    const own = params.map(p => isRef(p.c, "Own"));
    const hasRest = params.at(-1)?.has(F.Rest) === true;
    if (hasRest && params.at(-1)!.c === null) types[types.length - 1] = this.ts.borrowed(this.ts.array(this.ts.any));
    if (proto.node.b !== null) return this.ts.fn(types, own, params.length, this.p.resolve(proto.node.b, at), hasRest);
    const isLoose = proto.module.isUsual && !proto.node.has(F.Star), promise = proto.node.has(F.Async) ? this.p.classOf(this.p.lib("Promise"), [isLoose ? this.ts.any : this.ts.undef]) : null;
    return this.ts.fn(types, own, params.length, promise ?? (isLoose ? this.ts.any : this.resultOf(val.clo!, types)), hasRest);
  }

  hasForeign(t: Type): boolean {
    return this.isForeign(t) || t.members.some(m => this.isForeign(m));
  }

  // ── members ──

  private getNamed(obj: Val, name: string, pos: i32): Val {
    if (name.startsWith("@@") && !WELL_KNOWN.includes(name)) this.fail("border", "This symbol is for JavaScript", pos);
    if (name.startsWith("@@")) return this.host("getAt", [obj, this.host("wellKnown", [this.literal(name.slice(2), pos)], pos), this.quotedAccess("g", "", pos)], pos);
    if (name.startsWith("#")) this.fail("border", "An object of JavaScript has no such member for native code", pos);
    if (this.module.isUsual) this.g.sought.add(name);
    return this.host("get", [obj, this.cache(name, pos), this.quotedAccess("g", name, pos)], pos);
  }

  private classIn(t: Type): ClassInfo {
    return t.kind === TK.Static ? this.p.staticsOf(t.sym!) : t.cls!;
  }

  private nameIn(t: Type, name: string): string {
    return t.kind === TK.Static ? "static " + name : name;
  }

  /** Of a field or an accessor. Null if there is none. */
  private typeOfMember(t: Type, how: string, name: string, pos: i32): Type | null {
    const owner = this.p.declarer(this.classIn(t), this.nameIn(t, how + name));
    if (owner === null) return null;
    const m = owner.members.get(this.nameIn(t, how + name))!;
    this.mustBeAccessible(owner, m, name, pos);
    return this.p.typeOfProperty(owner, m);
  }

  private mustHave(t: Type, name: string, pos: i32): void {
    const c = this.classIn(t);
    let isOpen = t.kind === TK.Static || this.p.declarer(c, name) !== null;
    for (let at: ClassInfo | null = c; at !== null; at = at.base) isOpen ||= at.base === null && at.decl!.a !== null;
    if (!isOpen && !["constructor", "toString", "valueOf", "hasOwnProperty"].includes(name)) this.fail("member", t.toString() + " has no member '" + name + "'", pos);
  }

  /** Whether JavaScript has to be asked for the member */
  isUntold(t: Type, name: string, pos: i32): boolean {
    if (t.kind !== TK.Union || this.commonBase(t, name) !== null || !t.members.some(m => this.isForeign(m)) || t.members.filter(m => m.kind === TK.Class || m.kind === TK.Iface).length < 2) return false;
    return this.module.isUsual || this.fail("border", "Only instanceof can tell the members of " + t.toString() + " apart", pos);
  }

  foreignMember(obj: Val, name: string, pos: i32): Val | null {
    if (this.p.guest === null || obj.clo !== null) return null;
    const t = obj.type;
    if (t.kind === TK.Any) return this.getNamed(obj, name, pos);
    if (this.isUntold(t, name, pos)) return this.getNamed(this.any(obj), name, pos);
    if (!this.isForeign(t) || obj.isExact) return null;
    const declared = this.typeOfMember(t, "get ", name, pos);
    if (declared === null) this.mustHave(t, name, pos);
    const got = this.getNamed(this.any(obj), name, pos);
    return declared === null ? got : this.found(got, declared, this.classIn(t).name + "." + name);
  }

  setForeign(obj: Val, name: string, compute: (old: Val | null, expected: Type | null) => Val, reads: boolean, pos: i32): Val {
    const t = obj.type;
    let declared = t.kind === TK.Any ? null : this.typeOfMember(t, "set ", name, pos);
    if (t.kind !== TK.Any && declared === null) {
      declared = this.typeOfMember(t, "get ", name, pos);
      if (declared === null) this.mustHave(t, name, pos);
      else if (this.newTarget === null && !this.module.isUsual) this.fail("const", "Cannot assign to readonly field '" + name + "'", pos);
    }
    const self = this.settle(obj);
    const there = this.any(self);
    const val = this.settle(compute(reads ? this.member(self, name, null, pos) : null, declared ?? (this.module.isUsual ? this.ts.any : null)));
    if (val.type.kind === TK.Never) return val;
    const stored = this.passed(val, declared);
    if (this.module.isUsual) this.g.sought.add(name);
    this.host("set", [there, this.cache(name, pos, "set"), stored, this.quotedAccess("s", name, pos)], pos);
    return val.clo === null && !val.bigLiteral && this.ts.isCopy(val.type) ? val : stored;
  }

  defineForeign(self: Val, name: string, val: Val, declared: Type): void {
    if (name.startsWith("#")) this.fail("border", "A class that extends one of JavaScript cannot have such a member", val.pos);
    this.host("define", [this.generic("$asObject", [], [this.any(self)], val.pos), this.cache(name, val.pos, "define"), this.passed(val, declared)], val.pos);
  }

  // ── calls ──

  /** It has to be what has been declared. */
  private passed(val: Val, declared: Type | null): Val {
    if (declared === null || declared.kind === TK.Any || (val.type.kind === TK.Any && this.g.border.hasOriginals(declared))) return this.any(val);
    const t = this.ts.owned(declared);
    return this.any(this.fresh(this.coerce(val, t), val.pos));
  }

  private listOf(parts: Val[], args: Arg[], pos: i32): Val {
    const list = this.host("newList", [], pos);
    for (let i = 0; i < parts.length; i++) {
      if (args[i].node?.kind === K.Spread) this.callLib("$appendAll", [list, parts[i]], pos);
      else this.host("append", [list, parts[i]], pos);
    }
    return list;
  }

  listOfJs(n: Node): Val {
    if (n.list.some(e => e.kind === K.Omitted)) this.fail("unsupported", "An array has no holes", n.pos);
    const args = this.written(n);
    return this.any(this.listOf(this.evaluated(args, null), args, n.pos));
  }

  private callWith(f: Val, self: Val, newTarget: Val | null, parts: Val[], args: Arg[], pos: i32): Val {
    const n = newTarget !== null ? this.accessed.get(pos) : this.calling, isIt = n?.pos === pos && n!.kind === (newTarget !== null ? K.New : K.Call) && n!.list.length === args.length;
    const isAlone = newTarget === null || args.length > 0 || (!n?.has(F.Paren) && ";,)]}\n".includes(this.module.src[n?.end ?? 0] ?? ";"));
    const at = this.quoted(newTarget !== null ? "n" : "c", isIt && isAlone ? this.spoken(n!) : "", pos), isShort = parts.length <= 4 && args.every(a => a.node?.kind !== K.Spread);
    if (newTarget !== null) return this.callLib("$word", [this.host("construct", [f, this.listOf(parts, args, pos), newTarget, at], pos)], pos);
    if (isShort) return this.module.isUsual ? this.host("try" + parts.length, [f, self, ...parts, at], pos) : this.host("call" + parts.length, [f, self, ...parts], pos);
    return this.host("apply", [f, self, this.listOf(parts, args, pos), at], pos);
  }

  private evaluated(args: Arg[], type: Type | null): Val[] {
    return args.map((a, i) => {
      if (a.node?.kind === K.Spread) return this.spreadNow(this.withItems(this.expr(a.node.a!, null, Want.Borrow), "a", "...", a.node.pos), args.slice(i + 1).map(b => b.node!));
      const declared = type?.params.at(i) ?? null;
      return this.passed(a.val ?? this.expr(a.node!, declared === null ? this.ts.any : this.ts.owned(declared), Want.Own), declared);
    });
  }

  callAny(f: Val, self: Val, args: Arg[], pos: i32): Val {
    const target = this.settle(f), kept = this.p.usual === null || !this.module.isLib ? -1 : args.findIndex(a => (a.val?.type ?? this.typeOf(a.node!)).isView());
    if (kept > 0) this.callLib("$mustLeaveAlone", [target, this.value(this.number(kept), pos)], pos);
    const given = kept > 0 ? args.slice(0, kept) : args.slice();
    return this.callWith(target, self, null, this.evaluated(given, null), given, pos);
  }

  callForeign(c: Callee, args: Arg[], at: Site, pos: i32): Val {
    const params = parametersOf(c.decl);
    const last = params.at(-1);
    const required = params.map(p => p.b === null && !p.has(F.Optional | F.Rest)).lastIndexOf(true) + 1;
    if (args.length < required && args.every(a => a.node?.kind !== K.Spread)) this.fail("arity", "An argument for '" + params[args.length].a!.str + "' is missing", pos);
    const parts = args.map((a, i) => {
      const p = params.at(i) ?? last;
      if (a.node?.kind === K.Spread) return a.val!;
      if (p === undefined) return this.passed(a.val!, null);
      let declared = p.c === null || (c.module.isLib && this.module.isUsual) ? null : this.p.resolve(p.c, at);
      if (declared !== null && p.has(F.Rest)) declared = declared.elem;
      if (declared !== null && (p.b !== null || p.has(F.Optional))) declared = this.ts.union2(declared, this.ts.undef);
      return this.passed(a.val!, declared);
    });
    const got = this.callWith(c.target!, c.self ?? this.nothing(pos), c.newTarget, parts, args, pos);
    if (c.newTarget !== null || c.decl.b === null) return got;
    const result = this.p.resolve(c.decl.b, at);
    return result.kind === TK.Undef ? this.nothing(pos) : this.accept(got, result, this.about("The result of " + c.name, pos), false);
  }

  private callMember(t: Type, f: Val, self: Val, name: string, args: Arg[], targs: Node[], expected: Type | null, pos: i32): Val {
    const owner = this.p.declarer(this.classIn(t), this.nameIn(t, name));
    const m = owner?.members.get(this.nameIn(t, name));
    if (m !== undefined && m.has(F.Method) && !owner!.overloaded.has(this.nameIn(t, name))) {
      this.mustBeAccessible(owner!, m, name, pos);
      const callee = new Callee(m.b!, owner!.module!, owner, owner!.env, owner!.name + "." + name);
      callee.self = self;
      callee.target = f;
      return this.invoke(callee, args, targs, expected, pos);
    }
    const field = this.typeOfMember(t, "get ", name, pos);
    if (field === null) this.mustHave(t, name, pos);
    const type = field?.member(TK.Fn) ?? null;
    const got = this.callWith(f, self, null, this.evaluated(args, type), args, pos);
    return type === null ? got : type.ret!.kind === TK.Undef ? this.nothing(pos) : this.accept(got, type.ret!, this.about("The result of " + name, pos), false);
  }

  foreignMethod(self: Val, name: string, args: Arg[], targs: Node[], expected: Type | null, pos: i32): Val | null {
    if (this.p.guest === null) return null;
    const t = self.type;
    if (this.isUntold(t, name, pos)) return this.foreignMethod(this.any(self), name, args, targs, expected, pos);
    const first = args.at(0), isByPattern = t.kind === TK.Str && this.module.isUsual && BY_PATTERN.includes(name) && first !== undefined && !first.spreads && (first.val?.type ?? this.typeOf(first.node!)).kind !== TK.Str;
    const isMissing = this.isPrimitive(t) && (isByPattern || !this.hasMember(t, name)) && !this.module.isLib;
    if (t.kind !== TK.Any && !isMissing && !(this.isForeign(t) && !self.isExact)) return null;
    const there = this.settle(this.any(self));
    const f = this.getNamed(there, name, pos);
    if (this.isForeign(t)) return this.callMember(t, f, there, name, args, targs, expected, pos);
    const result = this.callAny(f, there, args, pos);
    result.isNew = isMissing;
    return result;
  }

  private made(c: ClassInfo, f: Val, newTarget: Val, args: Arg[], pos: i32): Val {
    const owner = this.p.declarer(c, "constructor");
    if (owner === null || owner.overloaded.has("constructor")) return this.callWith(f, this.nothing(pos), newTarget, this.evaluated(args, null), args, pos);
    const callee = new Callee(owner.members.get("constructor")!.b!, owner.module!, owner, owner.env, owner.name);
    callee.target = f;
    callee.newTarget = newTarget;
    return this.invoke2(callee, args, new Inference([], owner.module!, owner.env), pos);
  }

  private asObject(val: Val, c: ClassInfo): Val {
    return this.dead ? val : this.value(this.convert(this.rvalue(val), c.type!, How.Cast, val.pos), val.pos);
  }

  foreignNew(target: Val, n: Node, expected: Type | null): Val | null {
    if (this.p.guest === null) return null;
    const s = target.type.sym;
    const args = this.written(n);
    const isMissing = s !== null && s.module.isLib && s.node.has(F.Abstract) && !(s.name === "Array" && (n.targs.length > n.list.length || (this.module.isUsual && (n.targs.length > 0 || this.literalTypes(expected).some(t => t.kind === TK.Array)))));
    if (target.type.kind !== TK.Any && !isMissing && !this.isForeign(target.type) && target.via === null) return null;
    const f = this.settle(this.any(target));
    this.accessed.set(n.pos, n);
    if (!this.isForeign(target.type)) return this.callWith(f, this.nothing(n.pos), f, this.evaluated(args, null), args, n.pos);
    const isVague = n.targs.length === 0 && expected?.member(TK.Class)?.cls!.sym !== s;
    const c = this.p.classOf(s!, isVague ? s!.node.targs.map(() => this.ts.any) : this.classArguments(s!, n, args, expected)).cls!;
    if (c.isAbstract) this.fail("class", "Cannot create an instance of an abstract class", n.pos);
    return this.asObject(this.made(c, f, f, args, n.pos), c);
  }

  foreignSuper(n: Node, expected: Type | null): Val {
    const c = this.cls!;
    const pos = n.pos;
    const above = this.any(this.expr(c.decl!.a!, null, Want.Borrow));
    const args = this.written(n);
    if (n.a!.kind === K.Super) {
      if (this.newTarget === null) this.fail("unsupported", "Call 'super' in the constructor itself", pos);
      const newTarget = this.value(this.newTarget, pos);
      const made = c.base === null ? this.callWith(above, newTarget, newTarget, this.evaluated(args, null), args, pos) : this.made(c.base, above, newTarget, args, pos);
      this.becomes(this.asObject(made, c), pos);
      return this.nothing(pos);
    }
    const self = this.any(this.self(pos));
    const f = this.getNamed(this.getNamed(above, "prototype", pos), n.a!.str, pos);
    return c.base === null ? this.callAny(f, self, args, pos) : this.callMember(c.base.type!, f, self, n.a!.str, args, n.targs, expected, pos);
  }

  /** `instanceof` is asked, and not believed. */
  foreignTest(val: Val, right: Val, yes: Target, no: Target): boolean {
    if (this.p.guest === null) return false;
    const s = right.type.sym;
    const isBuiltIn = s !== null && s.module.isLib && !this.module.isLib && (val.type.kind === TK.Any || (this.module.isUsual && s.node.has(F.Abstract)));
    const parts = val.type.kind === TK.Union ? val.type.members.slice() : [val.type];
    const isAsked = right.type.kind === TK.Any || this.isForeign(right.type) || isBuiltIn || right.via !== null;
    const isVague = (m: Type): boolean => (isAsked ? !this.ts.fitsAny(m) && !m.isWord64() : this.isForeign(m));
    const isUntold = val.type.kind === TK.Any && s?.kind === SK.Class && (s!.node.targs.length > 0 || this.p.isExtendedByJs(s!));
    if ((isUntold || parts.some(isVague)) && this.module.isUsual) return this.branchOnTruth(this.host("isInstance", [this.any(val), this.any(right)], val.pos), yes, no), true;
    if (parts.some(isVague) && !this.module.isLib) this.fail("border", "The type does not tell whether a " + parts.find(isVague)!.toString() + " is one", val.pos);
    if (!isAsked) return false;
    const others = this.ts.union(parts.filter(m => !this.ts.fitsAny(m)));
    const said = this.target(), denied = this.target(), lied = this.target(), asks = this.target();
    this.branchOnType(val, others, no, asks);
    if (!this.start(asks)) return true;
    const rest = this.subtract(val.type, others);
    const v = this.convert(this.rvalue(val), rest, How.Proven, val.pos);
    this.plainBranch(this.rvalue(this.host("isInstance", [this.value(v, val.pos), right], val.pos)), said, denied, val.pos);
    const isClass = this.isForeign(right.type);
    const claimed = !isClass ? rest : (parts.find(m => m.cls?.sym === s) ?? this.p.classOf(s!, s!.node.targs.map(() => this.ts.any)));
    const left = isClass ? this.subtract(rest, claimed) : rest;
    if (this.start(said)) this.narrowTo(val, v, this.intersect(rest, claimed), yes, lied);
    if (this.start(denied)) this.narrowTo(val, v, left, no, lied);
    if (this.start(lied)) {
      this.emit(Op.Trap, val.pos).name = "instanceof";
      this.dead = true;
    }
    return true;
  }

  private narrowTo(val: Val, v: Var, t: Type, yes: Target, no: Target): void {
    if (t.kind === TK.Never) return this.jump(yes, val.pos);
    this.branch(this.test(v, t, val.pos), yes, this.narrowed(val, t, this.witness(val)), no, this.env.clone(), val.pos);
  }

  // ── conversions ──

  crossed(val: Val, to: Type, how: How): Var | null {
    const from = val.type;
    if (to.has(TK.Any)) {
      if (val.bigLiteral) return this.crossed(this.value(this.coerce(val, val.v!.str.startsWith("-") ? this.ts.i64 : this.ts.u64), val.pos), to, how);
      if (val.clo === null && from.kind !== TK.Static && (this.ts.isSubtype(from, to) || from.has(TK.Any))) return null;
      const there = val.clo !== null || from.kind === TK.Static ? this.faceOf(val) : this.give(val);
      return this.convert(this.rvalue(there), to, How.Implicit, val.pos);
    }
    if (val.via !== null && val.clo !== null && to.has(TK.Fn)) return this.coerce(this.accept(this.faceOf(val), to, this.about(val.via.name, val.pos), false), to);
    if (from.kind === TK.Any && how === How.Implicit && this.module.isLib && !this.module.seesMore && this.p.usual !== null && to.isNumber()) return this.convert(this.rvalue(val), to, How.Cast, val.pos);
    if (from.kind !== TK.Any || how === How.Proven || (this.module.isLib && !this.module.seesMore && how === How.Implicit) || (how === How.Cast && this.g.border.isPlain(to))) return null;
    return this.dead ? this.temp(to) : this.coerce(this.accept(val, to, this.about("This value", val.pos), false), to);
  }

  taken(val: Val, to: Type): Val | null {
    if (this.p.guest === null || val.type.kind !== TK.Any || val.clo !== null || this.g.border.isPlain(to)) return null;
    return this.accept(val, to, this.about("This value", val.pos), false);
  }

  private typed(name: string, t: Type, v: Val, what: Val | null): Val {
    const kind = TYPED.indexOf(t.name);
    const args = [v, this.value(this.number(kind), v.pos)];
    if (what !== null) args.push(this.value(this.number(SIZES[kind]), v.pos), what);
    this.g.seesFloats ||= t.elem!.kind !== TK.Int && !t.elem!.isWord64();
    return this.generic(name, [t.elem!, this.ts.owned(t)], args, v.pos);
  }

  private isOf(t: Type, name: string): boolean {
    return t.cls !== null && t.cls.sym === this.p.lib(name);
  }

  /** `isSteady`: nothing can take a typed array away while the view is in use. `treated`: see `$treat`. */
  private accept(val: Val, to: Type, what: Val, isSteady: boolean, treated: Val | null = null): Val {
    const pos = val.pos, how = treated ?? this.value(this.number(3), pos);
    if (to.kind === TK.Any || this.dead) return val;
    if (to.kind === TK.Never && this.p.left !== null && (this.module.origin ?? this.module).isUsual) this.fail("border", "What JavaScript has is taken for never", pos);
    if (this.p.left !== null && this.p.usual !== null && this.ts.guesses !== null) {
      const c = this.p.inside(to).cls, isCast = this.module.origin === null && this.module.seesMore && !val.isNew;
      if (isCast) this.p.eraseAll(to);
      if (isCast || (this.p.left.isUsed && c?.sym === null && !c!.isTuple && this.p.isMetByClass(c!))) this.p.blur(to);
    }
    if (treated === null && (this.module.origin ?? this.module).isOrdinary) this.p.share(to);
    this.refuse(this.g.border.whyNot(to, false), pos);
    if (this.g.border.isPlain(to)) {
      this.g.crosses(to);
      const v = this.rvalue(val), ok = this.target(), bad = this.target();
      this.plainBranch(this.test(v, to, pos), ok, bad, pos);
      if (this.start(bad)) {
        this.cur.cold = true;
        this.callLib("$refused", [this.value(v, pos), what, this.literal(to.toString(), pos)], pos);
      }
      if (!this.start(ok)) this.die();
      return this.value(this.convert(v, to, How.Proven, pos), pos);
    }
    if (to === this.ts.atom) return this.callLib("atom", [this.accept(val, this.ts.str, what, false)], pos);
    if (to.kind === TK.F32 || to.isWord64()) return this.callLib(to.kind === TK.F32 ? "$inF32" : to.kind === TK.U64 ? "$inU64" : "$inI64", [val, what], pos);
    if (to.kind === TK.Slice) return this.typed(isSteady ? "$steadyViewOf" : "$viewOf", to, val, what);
    this.g.sharesBuffers ||= to.kind === TK.Typed;
    if (to.kind === TK.Typed) return this.typed("$takeTyped", to, val, what);
    if (to.kind === TK.Ref) return this.value(this.coerce(this.accept(val, to.elem!, what, false, how), to), pos);
    if (to.kind === TK.Box) return this.fresh(this.coerce(this.accept(val, to.elem!, what, false, how), to), pos);
    if (to.kind === TK.Array) return this.generic("$inList", [to.elem!], [val, what, how], pos);
    if (this.g.border.faces.inside(to) !== null) return this.callLib(this.g.border.faces.taker(to, this.module, pos), [val, what, how], pos);
    if (this.isRecord(to)) return this.generic("$inRecord", to.cls!.targs, [val, what, how], pos);
    if (to.cls?.transparent === true) return this.typed("$cellOfTyped", to.cls.fields[0].type, val, what);
    if (this.isOf(to, "Promise")) return this.generic("$promiseOf", to.cls!.targs, [val, what], pos);
    if (this.isOf(to, "Map") || this.isOf(to, "Set")) return this.generic("$in" + to.cls!.sym!.name, to.cls!.targs, [val, what, how], pos);
    return this.callLib(this.g.border.taker(to, isSteady, this.module, pos), [val, what, how], pos);
  }

  private give(val: Val): Val {
    const pos = val.pos;
    const t = val.type;
    if (t.kind === TK.Static) return this.faceOf(val);
    if (this.ts.fitsAny(t)) return this.any(val);
    if (t.kind === TK.Union && !this.ts.isCopy(t)) return this.giveMember(val);
    if (t.kind === TK.Union) return this.perMember(val, Want.Own, m => (m.type.kind === TK.Empty ? m : this.give(m)));
    const shape = this.ts.owned(t);
    const isKept = t.isView() || (this.ts.isCopy(t) && (val.place !== null || val.binding !== null || val.nowhere !== null));
    if ((this.module.isUsual || (this.module.seesMore && t.isView())) && isKept && this.g.border.hasOriginals(shape)) this.p.blame(shape), this.fail("border", "JavaScript would get a copy of this " + shape.toString(), pos);
    this.refuse(this.g.border.whyNot(shape, true), pos);
    if (t.kind === TK.Fn) this.overfeeds(t, pos);
    if (t.cls?.sym?.name === "$Strings" && t.cls!.module!.isLib) return this.callMethod(val, "$face", [], pos);
    if (t.isWord64()) return this.host(t.kind === TK.U64 ? "bigOfU64" : "bigOfI64", [val], pos);
    if (shape.kind === TK.Typed) return this.typed("$giveTyped", shape, val, null);
    if (shape.kind === TK.Box) return this.give(this.fresh(this.coerce(val, shape.elem!), pos));
    if (this.p.isSparse(this.g.border.faces.inside(t) ?? shape)) this.callLib("$mustBeDense", [(val = this.settle(val))], pos);
    if (shape.kind === TK.Array) return this.generic("$outList", [shape.elem!], [val], pos);
    if (this.g.border.faces.inside(t) !== null) return this.callLib(this.g.border.faces.giver(t, this.module, pos), [val], pos);
    if (this.isRecord(shape)) return this.callLib("$outRecord", [this.fresh(this.coerce(val, shape), pos)], pos);
    if (t.cls?.transparent === true) return this.typed("$faceOfTyped", t.cls.fields[0].type, val, null);
    if (this.isOf(shape, "Map") || this.isOf(shape, "Set")) return this.copied(this.fresh(this.coerce(val, shape), pos));
    for (const [name, how] of [["Promise", "$faceOfPromise"], ["Generator", "$faceOfGenerator"]]) if (this.isOf(t, name)) return this.generic(how, t.cls!.targs, [val], pos);
    const giver = this.g.border.giver(shape, false, this.module, pos);
    if (shape.kind !== TK.Struct || !this.ts.isCopy(shape)) return this.callLib(giver, [val], pos);
    const v = this.rvalue(val), yes = this.target(), no = this.target(), j = new Join();
    const isNew = this.question("isNew", [v], pos).dst!;
    this.plainBranch(isNew, yes, no, pos);
    if (this.start(yes)) this.arm(j, this.callLib(giver, [this.value(v, pos)], pos));
    if (this.start(no)) this.arm(j, this.callLib(this.g.border.fixedGiver(shape, this.module, pos), [this.value(v, pos)], pos));
    return this.finish(j, null, Want.Own, pos);
  }

  private giveMember(val: Val): Val {
    const pos = val.pos;
    const whole = this.fresh(this.consume(val), pos), seen = this.rvalue(this.at(this.varPlace(whole.v!), pos)), j = new Join();
    for (const m of val.type.members) {
      const yes = this.target(), no = this.target();
      this.plainBranch(m === val.type.members.at(-1) ? this.boolean(true) : this.test(seen, this.ts.borrowed(m), pos), yes, no, pos);
      if (this.start(yes)) this.arm(j, this.give(this.fresh(this.convert(whole.v!, m, How.Proven, pos), pos)));
      if (!this.start(no)) break;
    }
    return this.finish(j, null, Want.Own, pos);
  }

  private copied(val: Val): Val {
    const pos = val.pos;
    const t = this.ts.borrowed(val.type);
    if (val.clo !== null || val.bigLiteral || !this.ts.holdsView(t)) return this.any(val);
    if (t.kind === TK.Union) return this.perMember(val, Want.Borrow, m => this.copied(m));
    const shape = this.shapeOf(t);
    if (shape.kind === TK.Slice || shape.kind === TK.Typed) return this.give(this.callMethod(val, "slice", [], pos));
    this.refuse(this.g.border.whyNot(shape, true), pos);
    if (shape.kind === TK.Array) return this.generic("$copyList", [shape.elem!], [val], pos);
    if (shape.kind === TK.Union) return this.copied(this.at(this.aggregate(val), pos));
    if (this.isOf(shape, "Map") || this.isOf(shape, "Set")) return this.generic("$copy" + shape.cls!.sym!.name, shape.cls!.targs, [val], pos);
    return this.callLib(this.g.border.giver(shape, true, this.module, pos), [val], pos);
  }

  private faceIfAny(val: Val): Val {
    const t = val.type;
    if (this.ts.fitsAny(t)) return this.any(val);
    if (t.kind === TK.Union) return this.perMember(val, Want.Own, m => this.faceIfAny(m));
    return t.kind === TK.Fn || t.cls?.transparent === true ? this.generic("$faceOf", [t], [val], val.pos) : this.value(this.singleton(this.ts.empty), val.pos);
  }

  /** The field at `place` has been assigned to. */
  appeared(place: Place, pos: i32): void {
    const f = place.projs.at(-1)!.field!, base = place.base.type;
    if (!this.g.border.faces.mayLack(f)) return;
    const isViewed = base.kind === TK.Ref && place.projs.length === 1;
    if (isViewed && this.fn.lentFrom().length > 0) this.fail("border", "This has to be in the heap", pos);
    if (isViewed) this.g.growUnseen.add(this.p.namesOf(f.owner));
    if (place.projs.length === 2 && base.cls?.needsFace === true && !this.g.isInBun) this.generic("$appeared", [base], [this.value(place.base, pos), this.cache(f.name, pos)], pos);
  }

  private putBack(into: Val, val: Val): Val {
    const t = this.ts.borrowed(val.type);
    if (!this.ts.holdsView(t) || !this.g.border.hasOriginals(t)) return this.nothing(val.pos);
    if (t.kind === TK.Union) return this.perMember(val, Want.Borrow, m => this.putBack(into, m));
    const shape = this.shapeOf(t);
    if (shape.kind === TK.Union) return this.putBack(into, this.at(this.aggregate(val), val.pos));
    if (shape.kind === TK.Array) return this.generic("$putBackList", [shape.elem!], [into, val], val.pos);
    if (this.isOf(shape, "Map") || this.isOf(shape, "Set")) return this.generic("$putBack" + shape.cls!.sym!.name, shape.cls!.targs, [into, val], val.pos);
    return this.callLib(this.g.border.returner(shape, this.module, val.pos), [into, val], val.pos);
  }

  // ── what lib/guest declares ──

  private question(name: string, args: Var[], pos: i32): Ins {
    const ins = this.emitTo(Op.Prim, this.ts.bool, pos);
    ins.name = name;
    ins.args = args.slice();
    ins.signature = new Signature(ins, args.map(a => a.type), this.ts.bool);
    return ins;
  }

  private asks(name: string, n: Node): Val {
    const ins = this.question(name, [], n.pos);
    if (n.targs.length > 0) ins.ty = this.p.resolve(n.targs[0], this.site);
    else if (n.list.length > 0) ins.token = this.g.asked.push(this.p.lookup(this.module, n.list[0].str)!) - 1;
    ins.stage = (n.list.at(1)?.num ?? ins.token) | 0;
    ins.signature = new Signature(ins, [], this.ts.bool);
    return this.value(ins.dst!, n.pos);
  }

  /** What comes first cannot happen while native code runs. So it is no call that the checker has to reckon with. */
  private begin(m: Module, pos: i32): void {
    if (!this.g.isFirst(m)) return void (this.emit(Op.Call, pos).fn = m.init);
    const ins = this.emit(Op.Prim, pos);
    ins.name = "evaluate";
    ins.token = this.p.order.indexOf(m);
    ins.signature = new Signature(ins, [], this.ts.undef);
  }

  atBorder(s: Sym, n: Node): Val | null {
    const type = (): Type => this.p.resolve(n.targs[0], this.site);
    const arg = (i: int, want: Want = Want.Borrow): Val => this.expr(n.list[i], null, want);
    if (QUESTIONS.includes(s.name.slice(1))) return this.asks(s.name.slice(1), n);
    switch (s.name) {
      case "$in":
      case "$inSteady":
        return this.accept(this.settle(this.any(arg(0))), type(), n.list[1].kind === K.Str ? this.about(n.list[1].str, n.pos) : arg(1), s.name === "$inSteady", n.list.length > 2 ? arg(2) : null);
      case "$closed":
        return n.list[0].kind === K.Str ? this.callLib("$closed", [this.about(n.list[0].str, n.pos)], n.pos) : null;
      case "$copied":
        return this.copied(arg(0));
      case "$sortsOfLists": {
        const ins = this.emitTo(Op.Prim, this.ts.u32, n.pos);
        ins.name = "sortsOfLists";
        ins.signature = new Signature(ins, [], this.ts.u32);
        return this.value(ins.dst!, n.pos);
      }
      case "$spotOf": {
        const ins = this.emitTo(Op.Prim, this.ts.int, n.pos);
        ins.name = "spotOf";
        ins.ty = type();
        ins.stage = n.list[0].num | 0;
        ins.signature = new Signature(ins, [], this.ts.int);
        return this.value(ins.dst!, n.pos);
      }
      case "$callOn":
        return this.callValue(arg(0), this.written(n).slice(2), n.pos, arg(1));
      case "$moved":
        return this.any(arg(0, Want.Own));
      case "$shown": {
        const x = arg(0);
        if (this.p.usual !== null) return this.callLib("$jsCopy", [x, this.value(this.boolean(false), n.pos)], n.pos);
        if (x.type.kind === TK.Fixed) return this.generic("$copyFixed", [x.type.elem!], [x], n.pos);
        return this.copied(x.type.cls?.transparent === true ? this.at(this.aggregate(x), n.pos) : x);
      }
      case "$faceIfAny":
        return this.faceIfAny(arg(0));
      case "$putBack":
        return this.putBack(this.settle(arg(0)), arg(1));
      case "$hasOriginals":
        return this.value(this.boolean(this.g.border.hasOriginals(type())), n.pos);
      case "$isWord":
        return this.value(this.boolean(this.g.border.isWord(type())), n.pos);
      case "$key":
        return this.cache(n.list[0].str, n.pos);
      case "$pinned": {
        const a = arg(0);
        return this.typed("$lendTyped", this.shapeOf(a.type), a, null);
      }
      case "$is":
        return this.value(this.test(this.rvalue(arg(0)), type(), n.pos), n.pos);
      case "$add":
        return this.host("add", [this.settle(arg(0)), this.cache(n.list[1].str, n.pos), this.any(arg(2, Want.Own))], n.pos);
      case "$global":
        return this.host("global", [this.cache(n.list[0].str, n.pos)], n.pos);
      case "$nameOf":
        return this.literal(type().toString(), n.pos);
      case "$exactly": {
        const self = this.settle(arg(0));
        self.isExact = true;
        return self;
      }
      case "$callback": {
        const isKept = this.shared().heapClosures.has(this.g.parameters[n.list[0].num as int]);
        this.g.literals.set(n.list[2], type());
        if (isKept && this.g.border.whyNot(type(), false) !== "") return this.callLib("$closed", [this.literal(this.g.border.whyNot(type(), false), n.pos)], n.pos);
        return isKept ? this.accept(arg(1), type(), this.about("A function", n.pos), false) : this.expr(n.list[2], type(), Want.Borrow);
      }
      case "$evaluate":
        for (const m of n.list[0].kind === K.Num ? [this.g.modules[n.list[0].num as int]] : this.p.order.filter(each => this.g.isOfLibrary(each))) this.begin(m, n.pos);
        return this.nothing(n.pos);
      case "$build":
        return this.build(type().cls!, n);
      default:
        return null;
    }
  }

  /** Runs the constructor of a class that extends one of JavaScript. */
  private build(c: ClassInfo, n: Node): Val {
    const call = n.list[1];
    const callee = new Callee(this.p.constructorOf(c), c.module!, c, c.env, c.name + ".new");
    callee.self = this.expr(n.list[0], null, Want.Borrow);
    return this.invoke2(callee, this.written(call), new Inference([], c.module!, c.env), n.pos);
  }
}
