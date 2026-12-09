"use dough";
import { isScript, scriptsOf } from "./scripts.ts";
import { F, K, Node, T } from "./ast.ts";
import { Direct, Door, Parameter, touches } from "./door.ts";
import { Faces } from "./faces.ts";
import { Guest } from "./guest.ts";
import { Diag, Module, SK, Sym } from "./ir.ts";
import { COUNT, HAD_DEFAULT, WAS_ASYNC, WAS_METHOD, WAS_STAR } from "./marks.ts";
import { usesThis } from "./plainer.ts";
import { IS_NATIVE, REST, countOf } from "./sugar.ts";
import { ORDER, Failure, Program, Site, isRef, memberName, parametersOf } from "./program.ts";
import { Sights } from "./sights.ts";
import { keyOf } from "./surmise.ts";
import { FOR_SCRIPTS } from "./translation.ts";
import { ClassInfo, Field, TK, Type, TypeEnv, Types } from "./types.ts";
import { nameOfFunction } from "./usual.ts";

export const TYPED = "Int8Array Uint8Array - Int16Array Uint16Array Int32Array Uint32Array - Float32Array Float64Array BigInt64Array BigUint64Array".split(" ");
/** The symbols that the host knows by name */
export const WELL_KNOWN = "iterator asyncIterator dispose asyncDispose toPrimitive toStringTag".split(" ").map(name => "@@" + name);
export const DOOR = "(self: unknown, args: Args, newTarget: JSObject | undefined): unknown";

export function isName(s: string): boolean {
  return s >= "A" && !s.startsWith("_") && [...s].every(c => c === "_" || (c >= "0" && c <= "9") || (c.toLowerCase() >= "a" && c.toLowerCase() <= "z" && c < "{"));
}

export function quoted(s: string): string {
  return JSON.stringify(s);
}

function isPrivate(decl: Node): boolean {
  return decl.op === T.Private || decl.op === T.Extends;
}

/** See `ofKind` in engine/guest.ts. */
export function kindOf(decl: Node): string {
  const isStar = decl.has(F.Star | WAS_STAR);
  if (isStar && decl.has(F.Method | WAS_METHOD)) return decl.has(F.Async | WAS_ASYNC) ? "A" : "m";
  return decl.has(F.Async | WAS_ASYNC) ? (isStar ? "B" : "a") : isStar ? "g" : decl.has(F.Arrow | F.Method | WAS_METHOD | F.Getter | F.Setter) ? "" : "f";
}

function onlyCalled(door: string): string {
  const at = door.indexOf(";") + 1;
  return door.slice(0, at) + "if (newTarget !== undefined) $H.refuseNew(newTarget);" + door.slice(at);
}

export function arityOf(decl: Node): int {
  if (decl.list.at(-1)?.a!.str.startsWith("%arguments") === true) return decl.num | 0;
  if (decl.has(IS_NATIVE) && decl.num > 0) return (decl.num - 1) | 0;
  const params = parametersOf(decl);
  const first = params.findIndex(a => a.b !== null || a.has(F.Rest | HAD_DEFAULT));
  return Math.min(first < 0 ? params.length : first, 255);
}

/** Writes, in Dough, what stands between a guest and JavaScript. */
export class Border {
  private readonly p: Program;
  private readonly ts: Types;
  private readonly written = new Set<string>();
  private count = 0;
  /** What JavaScript cannot use, and why. */
  readonly closed: string[] = [];
  readonly directs: Direct[] = [];
  private lastDirect: Direct | null = null;
  readonly sights: Sights;
  readonly faces: Faces;

  constructor(private readonly g: Guest) {
    this.p = g.p;
    this.ts = g.p.types;
    this.sights = new Sights(g);
    this.faces = new Faces(g);
  }

  private name(t: Type): string {
    return this.g.nameOfType(t);
  }

  once(name: string, text: () => string, m: Module, pos: i32, among: Set<Module> | null = null): string {
    if (this.written.has(name)) return name;
    const made = text();
    this.written.add(name);
    const written = this.g.write(made, m, pos);
    among?.add(written);
    return name;
  }

  // ── what can cross ──

  private parts(t: Type): Type[] {
    return t.kind === TK.Union ? t.members.slice() : [t];
  }

  /** It is the same word on both sides, and a test tells whether it is one. */
  isPlain(t: Type): boolean {
    return this.ts.fitsAny(t) && !t.has(TK.F32) && !this.parts(t).includes(this.ts.atom);
  }

  /** To look at it tells whether it is one. */
  isWord(t: Type): boolean {
    return this.isPlain(t) && this.parts(t).every(m => !(m.kind === TK.Str && m.lit) && m.cls?.isForeign !== true);
  }

  isOf(t: Type, ...names: string[]): boolean {
    return t.cls?.sym != null && names.some(name => t.cls!.sym === this.p.prelude.get(name));
  }

  whyNotLent(t: Type, seen: Type[]): string {
    if (t.kind === TK.Union) return t.members.map(m => this.whyNotLent(m, seen)).find(why => why !== "") ?? "";
    if (t.kind !== TK.Ref) return this.whyNot(t, false, seen);
    if (this.holds(t.elem!, part => part.kind === TK.Typed, [])) return "The typed arrays in a " + t.elem!.toString() + " that is only lent would have to be copied. Make them Gc";
    return this.whyNot(t.elem!, false, seen) || this.whyNot(t.elem!, true, seen);
  }

  holds(t: Type, isIt: (part: Type) => boolean, seen: Type[]): boolean {
    if (seen.includes(t)) return false;
    seen.push(t);
    if (isIt(t)) return true;
    if (this.isOf(t, "Map", "Set")) return t.cls!.targs.some(a => this.holds(a, isIt, seen));
    if (t.kind === TK.Struct) return t.cls!.fields.some(f => this.holds(f.type, isIt, seen));
    return t.members.some(m => this.holds(m, isIt, seen)) || (t.elem !== null && this.holds(t.elem, isIt, seen));
  }

  /** What native code makes of it cannot be told from it. */
  needsNoFace(t: Type, isNew: boolean): boolean {
    if (this.isPlain(t)) return true;
    if (t.kind === TK.Union) return t.members.every(m => this.needsNoFace(m, isNew)) && this.whyNot(t, false) === "";
    if (this.isOf(t, "Promise")) return this.needsNoFace(t.cls!.targs[0], false);
    const list = this.p.inside(t);
    return isNew && list.kind === TK.Array && this.isPlain(list.elem!);
  }

  /** It crosses as a copy. */
  hasOriginals(t: Type): boolean {
    if (t.kind === TK.Union) return t.members.some(m => this.hasOriginals(m));
    if (t.kind === TK.Ref || t.kind === TK.Box) return this.hasOriginals(t.elem!);
    return t.kind === TK.Array || (t.kind === TK.Struct && (t.cls!.sym === null || this.isOf(t, "Map", "Set", "$Record")));
  }

  whyNot(t: Type, isOut: boolean, seen: Type[] = []): string {
    const first = (all: Type[]): string => all.map(each => this.whyNot(each, isOut, seen)).find(why => why !== "") ?? "";
    if (seen.includes(t)) return "";
    seen.push(t);
    const no = this.p.because(t.toString() + " cannot cross to or from JavaScript", t);
    if (this.ts.holdsSecret(t) || t.isRaw || t.lasts || t.room > 0 || t.kind === TK.Simd || t.kind === TK.Fixed || t.kind === TK.Empty) return no;
    if (t.kind === TK.Union) return first(t.members) || (isOut || this.isPlain(t) ? "" : this.whyNotTold(t));
    if (t.kind === TK.Class && t.cls!.extendsClass(this.ts.str.cls!)) return no;
    if (t.kind === TK.Static && isOut && t.sym?.kind === SK.Class) return "";
    if (this.ts.fitsAny(t)) return t.cls?.tail != null && t.kind === TK.Class ? "A class with a Tail cannot cross to or from JavaScript" : "";
    if (t.isWord64() || t.kind === TK.Typed) return "";
    if (t.kind === TK.Slice && t.name !== "" && !isOut) return "";
    if (t.kind === TK.Ref && !isOut) return first([t.elem!]);
    if (t.isView()) return "JavaScript could keep this view of a " + this.ts.owned(t).toString() + ". Give it a copy, or make it Gc";
    if (t.kind === TK.Array || t.kind === TK.Box) return first([t.elem!]);
    if (t.kind === TK.Fn) return this.whyNotFunction(t.params.map((a, i) => (t.hasRest && !isOut && i === t.params.length - 1 ? this.p.inside(a).elem! : a)), t.ret!, isOut, seen);
    if (t.kind === TK.Iface) return isOut ? "" : this.whyNotAdapted(t.cls!, seen);
    if (t.cls === null) return no;
    if (this.isOf(t, "$Strings")) return isOut ? "" : no;
    if (this.isOf(t, "Promise", "Map", "Set", "$Record") || (isOut && this.isOf(t, "Generator"))) return first(t.cls!.targs);
    if (this.isCallable(this.faces.inside(t) ?? t)) return no;
    if (this.faces.inside(t) !== null && !this.g.isInBun) return this.faces.whyNot(t, isOut);
    if (t.cls!.transparent) return t.cls!.fields[0].type.kind === TK.Typed ? "" : no;
    if (t.kind !== TK.Struct || t.cls!.sym !== null) return no;
    this.p.resolveClass(t.cls!);
    if (isOut && t.cls!.field(ORDER) !== null) return this.p.share(t), no;
    if (isOut && this.whyNoKeys(t) !== "") return no;
    return first(t.cls!.fields.map(f => f.type));
  }

  private isCallable(t: Type): boolean {
    if (t.kind !== TK.Struct) return false;
    this.p.resolveClass(t.cls!);
    return t.cls!.field("()") !== null;
  }

  /** `undefined` does not tell whether an optional field is there. */
  whyNoKeys(t: Type): string {
    const c = t.cls;
    if (this.p.usual === null || c === null || c.sym !== null || c.isTuple || c.field(ORDER) !== null || !c.fields.some(f => f.optional) || this.ts.guesses === null) return "";
    this.p.needsOrder(c);
    return "The type does not tell which fields a " + c.name + " has";
  }

  whyNotFunction(params: Type[], result: Type, isOut: boolean, seen: Type[]): string {
    const each = params.map(a => (isOut ? this.whyNotLent(a, seen.slice()) : this.whyNot(a, true, seen.slice())));
    if (!isOut && this.ts.holdsView(result)) return "A function of JavaScript cannot return a view";
    return each.find(why => why !== "") ?? this.whyNot(result, isOut, seen.slice());
  }

  private methodType(c: ClassInfo, name: string): Type {
    const decl = c.members.get(name)!.c!;
    return this.p.signature(decl, decl.a, new Site(c.module!, c.env, c));
  }

  private whyNotAdapted(c: ClassInfo, seen: Type[]): string {
    return [...c.members.keys()].map(name => (name.startsWith("@@") && !WELL_KNOWN.includes(name) ? "This symbol is for JavaScript" : this.whyNot(this.methodType(c, name), false, seen))).find(why => why !== "") ?? "";
  }

  /** How `v` is found to be meant as this member of a union. "" for what is left. */
  testFor(m: Type, union: Type): string {
    const shapeOf = (t: Type): Type => (t.kind === TK.Ref || t.kind === TK.Box ? t.elem! : t.cls?.isPlaced === true ? t.cls!.fields[0].type : (this.faces.inside(t) ?? t)), shape = shapeOf(m);
    if (this.isPlain(m)) return "$is<" + this.name(m) + ">(v)";
    if (m.kind === TK.F32 || m === this.ts.atom || m.isWord64() || m.kind === TK.Fn) {
      return "typeof v === " + quoted(m.kind === TK.F32 ? "number" : m.kind === TK.Fn ? "function" : m.isWord64() ? "bigint" : "string");
    }
    const typed = shape.cls?.transparent === true ? shape.cls.fields[0].type : shape;
    if (typed.kind === TK.Typed || typed.kind === TK.Slice) return "$H.isOfType(v, " + TYPED.indexOf(typed.name) + ")";
    if (this.isOf(shape, "Promise")) return "$H.isPromise(v)";
    if (this.isOf(shape, "Map", "Set")) return "$H.isTable(v, " + this.isOf(shape, "Map") + ")";
    if (shape.cls?.isTuple === true && union.members.every(o => shapeOf(o).kind !== TK.Array)) return "$H.countIn(v) === " + shape.cls!.fields.length;
    if (shape.kind === TK.Array || shape.cls!.isTuple) return "$H.countIn(v) >= 0";
    if (shape.kind === TK.Iface || this.isOf(shape, "$Record")) return "";
    const others = union.members.filter(o => o !== m).map(shapeOf).filter(o => o.kind === TK.Struct && !o.cls!.isTuple);
    const isTag = (f: Field): boolean => f.type.isSingleton() && others.every(o => o.cls!.field(f.name)?.type !== f.type);
    const tag = shape.cls!.fields.find(isTag);
    if (others.length === 0) return "";
    if (tag !== undefined) return "$is<" + this.name(tag.type) + ">($found(v, $key(" + quoted(tag.name) + ")))";
    const own = shape.cls!.fields.find(f => !f.optional && others.every(o => o.cls!.field(f.name) === null));
    return own === undefined ? "" : "$H.hasOwn(v, $key(" + quoted(own.name) + "))";
  }

  private whyNotTold(t: Type): string {
    const tests = t.members.map(m => this.testFor(m, t));
    const alike = t.members.filter((_, i) => tests.indexOf(tests[i]) !== i || tests.lastIndexOf(tests[i]) !== i);
    return alike.length === 0 || this.widest(alike) !== null ? "" : this.p.because("Nothing tells which member of " + t.toString() + " a value of JavaScript is", ...alike);
  }

  /** The array that can have the items of all the others. Those that have faces are known by them. */
  private widest(all: Type[]): Type | null {
    const items = all.map(m => (this.p.usual === null || this.g.isInBun ? null : (this.faces.inside(m)?.elem ?? null)));
    return all.find((_, i) => items.every(item => item !== null && this.ts.isSubtype(item, items[i]!))) ?? null;
  }

  // ── values ──

  fieldsInOrder(c: ClassInfo): Field[] {
    return this.p.enumerate(c).map(name => c.field(name)!);
  }

  /** The name of the function that makes a `t` of a value of JavaScript. */
  taker(t: Type, isSteady: boolean, m: Module, pos: i32): string {
    const name = (isSteady ? "$steady" : "$take") + t.id;
    const head = "export function " + name + "(v: unknown, what: string, how: u8): " + this.name(t) + " {";
    const take = (part: Type, e: string, what: string): string => (isSteady ? "$inSteady<" : "$in<") + this.name(part) + ">(" + e + ", " + what + ", how)";
    return this.once(name, () => head + this.taking(t, take) + "}" + (t.kind === TK.Iface ? this.adapter(t) : ""), m, pos);
  }

  byMember(t: Type, take: (part: Type) => string): string {
    const lists = t.members.filter(m => this.faces.inside(m)?.kind === TK.Array), widest = lists.length > 1 ? this.widest(lists) : null;
    const all = t.members.filter(m => widest === null || m === widest || !lists.includes(m)).sort((a, b) => Number(this.testFor(a, t) === "") - Number(this.testFor(b, t) === "") || Number(a.cls?.isForeign === true) - Number(b.cls?.isForeign === true));
    const each = all.map(part => (this.testFor(part, t) === "" ? "" : "if (" + this.testFor(part, t) + ") ") + "return " + take(part) + ";");
    return each.join("") + (this.testFor(all[all.length - 1], t) === "" ? "" : "$refused(v, what, " + quoted(t.toString()) + ");");
  }

  /** `o` has just these fields. */
  exactly(c: ClassInfo): string {
    return "{ let at = 0;" + this.fieldsInOrder(c).map(f => "at = $H.afterKey(o, at, $key(" + quoted(f.name) + "), " + f.optional + ");").join("") + "$mustEnd(o, at, what, " + quoted(c.name) + "); }";
  }

  private taking(t: Type, take: (part: Type, e: string, what: string) => string): string {
    if (t.kind === TK.Union) return this.faces.recalled(t) + this.byMember(t, part => take(part, "v", "what"));
    const known = "const known = $recall<" + this.name(t) + ">(f); if (known !== null) return known;";
    if (t.kind === TK.Fn) return "const f = $mustBeFunction(v, what);" + known + this.mustSuit(t, "f", "what") + "return $remember<" + this.name(t) + ">(f, " + this.caller(t, "f") + ");";
    const c = t.cls!;
    if (t.kind === TK.Iface) {
      const own = this.g.candidatesFor(c).map(i => "if ($is<" + this.name(i.type!) + ">(v)) return v as " + this.name(i.type!) + ";");
      const adapter = "$recall<Adapter>(f) ?? $rememberObject<Adapter>(f, new Adapter(f))";
      return own.join("") + "const f = $mustBeObject(v, what, " + quoted(c.name) + "); $mustBeAdaptable(f, what, " + quoted(c.name) + "); if ($comparesInterfaces()) return " + adapter + "; return new Adapter(f);";
    }
    const fields = this.fieldsInOrder(c), label = (f: Field): string => quoted(c.name + "." + f.name);
    const end = "if (how !== 0) $treat(o, how, " + this.ts.isCopy(t) + ", what); return made;";
    if (c.isTuple) {
      const items = fields.map(f => take(f.type, "$item(o, " + f.name + ", what)", label(f)));
      return "const o = $mustBeTuple(v, " + fields.length + ", what, " + quoted(c.name) + "); const made: " + this.name(t) + " = [" + items.join() + "];" + end;
    }
    const each = fields.map(f => quoted(f.name) + ": " + take(f.type, "$data(o, $key(" + quoted(f.name) + "), " + label(f) + ")", label(f)));
    const start = "const o = $mustBeOrdinary(v, what, " + quoted(c.name) + "); const made: " + this.name(t) + " = {" + each.join() + "};";
    if (this.p.usual !== null && c.field(ORDER) !== null) return start + this.notingKeys(t) + end;
    return start + (this.p.usual === null ? "" : this.notingKeys(t)) + "if ($isListed<" + this.name(t) + ">() || (how & 3) !== 0)" + this.exactly(c) + end;
  }

  notingKeys(t: Type): string {
    return "$noteKeys(made, o, $isListed<" + this.name(t) + ">() ? true : false);";
  }

  mustSuit(t: Type, f: string, what: string): string {
    const more = t.hasRest ? "" : "if ($isPassedOn<" + this.name(t) + ">()) $mustTakeAtMost(" + f + ", " + t.params.length + ", " + what + ");";
    this.p.mayOffer(t, 1);
    const looks = this.p.isTold(t) ? "const " + f + "Looks = $mayLookAtThis(" + f + ");" : "";
    return more + looks + "if ($isCalledOn<" + this.name(t) + ">()) $mustIgnoreThis(" + f + ", " + what + ");";
  }

  /** `method`: what `f` is called in `self`, if that is all. */
  private calling(t: Type, f: string, self: string, method: string = "@@"): string {
    const names = t.params.map((a, i) => this.sights.original(a, "b" + i)), rest = t.hasRest ? "b" + (names.length - 1) : "";
    const list = "$H.apply(" + f + ", " + self + ", " + (rest === "" ? "$listOf(" + names.join() + ")" : "$followedBy($listOf(" + names.slice(0, -1).join() + "), " + rest + ")") + ", 0)";
    let call = names.length > 4 || rest !== "" ? list : "$H.call" + names.length + "(" + [f, self, ...names].join() + ")";
    if (names.length <= (this.g.isInBun ? 4 : 3) && !method.startsWith("@@") && rest === "") {
      const keys = ["$key(" + this.title("method" + names.length, method) + ")", "$key(" + quoted("method" + names.length + " " + method) + ")"];
      call = "$H.invoke" + names.length + "(" + [self, ...keys.slice(0, this.g.isInBun ? 1 : 2), ...names].join() + ")";
    }
    return t.ret!.kind === TK.Undef ? "{ return " + call + ";}" : "{ return $in<" + this.name(t.ret!) + ">(" + call + ', "The result of a function"); }';
  }

  private declared(t: Type): string {
    return t.params.map((a, i) => (t.hasRest && i === t.params.length - 1 ? "...b" : "b") + i + ": " + (t.own[i] ? "Own<" + this.name(a) + ">" : this.name(a))).join();
  }

  caller(t: Type, f: string): string {
    const head = "(" + this.declared(t) + "): " + this.name(t.ret!) + " => ";
    return this.p.isTold(t) ? head + "{ const on = " + f + "Looks ? $receiver() : undefined;" + this.calling(t, f, "on").slice(1) : head + this.calling(t, f, "undefined");
  }

  asksForThis(decl: Node, m: Module): boolean {
    return m.isOrdinary && !decl.has(F.Arrow) && usesThis(decl);
  }

  declaredThis(decl: Node, at: Site): Type {
    const declared = decl.list.find(p => p.a!.kind === K.This)?.c ?? null;
    return declared === null ? this.ts.any : this.p.resolve(declared, at);
  }

  /** `$pass` has a cell be what the next call is made on, and `$passed` returns it if it is. See lib/guest/receiver.ts. */
  holder(which: string, cell: Type, m: Module, pos: i32): string {
    const text = (): string => {
      const t = this.name(cell), held = this.g.variable("receiver " + cell.id, this.ts.union2(cell, this.ts.nul)).name, why = this.whyNot(cell, true);
      const give = "function give(): unknown {" + (why === "" ? "return " + held + "!;" : "$closed(" + quoted(why) + ");") + "}";
      const pass = "export function $pass" + cell.id + "(x: " + t + '): void { "use inline";' + held + " = x; $passingBy(give); }";
      return give + pass + "export function $passed" + cell.id + "(): " + t + ' | null { "use inline"; return $isPassedBy(give) ? ' + held + " : null; }";
    };
    this.once("$pass" + cell.id, text, m, pos);
    return which + cell.id;
  }

  /** The name of the function that returns what the call has been made on, as a `t` */
  receiver(t: Type, m: Module, pos: i32): string {
    const name = "$received" + t.id, result = this.name(this.ts.union2(t, this.ts.undef));
    const each = this.parts(t).filter(it => it.mayNeedFace()).map(it => "{ const it = " + this.holder("$passed", it, m, pos) + "(); if (it !== null) return it; }");
    return this.once(name, () => "export function " + name + "(): " + result + "{" + each.join("") + "return $in<" + result + '>($receiver(), "this", 3); }', m, pos);
  }

  private adapter(t: Type): string {
    const c = t.cls!;
    const method = (name: string): string => {
      const type = this.methodType(c, name);
      const key = name.startsWith("@@") ? "[Symbol." + name.slice(2) + "]" : quoted(name);
      const f = name.startsWith("@@") ? "this.of[$H.wellKnown(" + quoted(name.slice(2)) + ")]" : "this.of[" + key + "]";
      return key + "(" + this.declared(type) + "): " + this.name(type.ret!) + this.calling(type, f, "this.of", name);
    };
    const adapt = "export function $adapt" + t.id + "(o: JSObject): " + this.name(t) + '{ "use inline"; return new Adapter(o); }';
    return "class Adapter extends $Adapter {" + [...c.members.keys()].map(method).join("") + "}" + adapt;
  }

  /** `copies`: it is only lent. */
  giver(t: Type, copies: boolean, m: Module, pos: i32): string {
    const name = (copies ? "$copy" : "$give") + t.id;
    const head = "export function " + name + "(x: " + (copies ? this.name(t) : "Own<" + this.name(t) + ">") + "): unknown {";
    if (t.kind === TK.Fn) return this.once(name, () => this.functionGiver(t, head), m, pos);
    if (t.kind === TK.Iface) this.g.shown.add(t.cls!);
    if (t.kind === TK.Iface) return this.once(name, () => head + "return $objectBehind<" + this.name(t) + ">(x);}", m, pos);
    const c = t.cls!;
    const add = (f: Field): string => {
      const part = c.isTuple ? "x[" + f.name + "]" : "x[" + quoted(f.name) + "]";
      const value = (copies ? "$copied(" : "$moved(") + part + ")";
      if (c.isTuple) return "$H.append(o, " + value + ");";
      return f.optional ? "{ const part: unknown = " + value + "; if (part !== undefined) $add(o, " + quoted(f.name) + ", part); }" : "$add(o, " + quoted(f.name) + ", " + value + ");";
    };
    const fields = this.fieldsInOrder(c), names = fields.map(f => f.name).join();
    if (!c.isTuple && fields.length > 0 && fields.length <= 4 && fields.every(f => !f.optional && isName(f.name))) {
      const parts = fields.map(f => (copies ? "$copied(x." : "$moved(x.") + f.name + ")");
      this.titles.add("record " + names);
      return this.once(name, () => head + "return $H.record" + fields.length + "($key(" + quoted("record " + names) + ")," + parts.join() + ");}", m, pos);
    }
    return this.once(name, () => head + "const o = $H." + (c.isTuple ? "newList" : "newObject") + "();" + fields.map(add).join("") + "return o;}", m, pos);
  }

  /** Of a value that native code may have elsewhere. */
  fixedGiver(t: Type, m: Module, pos: i32): string {
    const name = "$giveFixed" + t.id;
    return this.once(name, () => "export function " + name + "(x: " + this.name(t) + "): unknown { return $fixedForGood(" + this.giver(t, false, m, pos) + "(x)); }", m, pos);
  }

  private functionGiver(t: Type, head: string): string {
    const params = t.params.map((a, i) => new Parameter(a, t.own[i], "argument " + (i + 1)));
    if (t.hasRest) params[params.length - 1].isRest = true;
    const isTold = this.p.isTold(t), call = (args: string): string => (isTold ? "$callOn(" + ["x", "on", args].filter(part => part !== "").join() : "x(" + args) + ")";
    const [helpers, body] = this.door("a function", "x: " + this.name(t) + (isTold ? ", on: unknown" : ""), isTold ? "const on: unknown = self;" : "", params, t.ret!, call);
    const face = "const face = " + (this.p.usual === null ? '$H.newFunction("", ' + t.required : "$newFunctionLike(x") + ", " + DOOR + " => {" + (this.p.usual === null ? body : onlyCalled(body)) + "});";
    return helpers + head + "const known = $faceOf(x); if (known !== EMPTY) return known;" + face + "$remember<" + this.name(t) + ">(face, x); return face;}";
  }

  isGiven(t: Type): boolean {
    return this.written.has("$give" + t.id);
  }

  isTaken(t: Type): boolean {
    return this.written.has("$take" + t.id) || this.written.has("$steady" + t.id);
  }

  /** Of the function that puts what has become of a copy in the original. */
  returner(t: Type, m: Module, pos: i32): string {
    const name = "$return" + t.id;
    const put = (f: Field): string => {
      const key = "$key(" + quoted(f.name) + ")", part = t.cls!.isTuple ? "x[" + f.name + "]" : "x[" + quoted(f.name) + "]";
      if (this.hasOriginals(f.type)) return "$putBack(" + (t.cls!.isTuple ? "$item(o, " + f.name + ', "")' : "$found(o, " + key + ")") + ", " + part + ");";
      return f.readonly ? "" : "$H.putField(o, " + key + ", $copied(" + part + "));";
    };
    return this.once(name, () => "export function " + name + "(o: unknown, x: " + this.name(t) + "): void {" + this.fieldsInOrder(t.cls!).map(put).join("") + "}", m, pos);
  }

  // ── doors ──

  private shut(what: string, why: string): string {
    this.closed.push(what + ": " + why);
    return '"use door"; $closed(' + quoted(what + " is not for JavaScript: " + why) + ");";
  }

  private door(what: string, subject: string, finds: string, params: Parameter[], result: Type, call: (args: string) => string): [string, string] {
    const door = new Door(this.g, this.count++, what, subject, finds, params, result), why = door.whyNot();
    this.lastDirect = null;
    if (why !== "") return ["", this.shut(what, why)];
    const written = door.write(call(door.passed()));
    this.lastDirect = door.direct;
    return written;
  }

  /** What functions and classes are called. */
  readonly titles = new Set<string>();

  private title(kind: string, name: string): string {
    this.titles.add(kind + " " + name);
    return quoted(kind === "class" && name === "default" ? "*default*" : name);
  }

  private branchOff(forFaces: Direct | null, faces: int[]): void {
    const d = this.lastDirect;
    if (d === null || forFaces === null) return void (this.lastDirect = null);
    d.forFaces = forFaces;
    d.faces = faces.slice();
  }

  /** The door that has been written last goes by that name. */
  private wayPast(door: string, makes: ClassInfo | null, of: ClassInfo | null, key: string): string {
    const d = this.lastDirect;
    if (d === null) return "";
    d.door = door;
    d.makes = makes;
    d.of = of;
    d.key = key;
    this.directs.push(d);
    this.lastDirect = null;
    return "export function $slow" + d.number + DOOR + '{ "use door"; "use noinline"; return ' + door + "(self, args, newTarget); }";
  }

  /** What JavaScript calls has no type arguments. */
  private loosest(decl: Node, m: Module, env: TypeEnv): Type[] {
    const all: Type[] = [];
    for (const t of decl.targs) {
      const isMark = t.a === null || ["Copy", "Zero", "Blank", "Exact"].some(name => isRef(t.a, name));
      all.push(isMark ? this.ts.any : this.p.resolve(t.a!, new Site(m, this.p.bindTypeParams(decl, [...all, ...decl.targs.slice(all.length).map(() => this.ts.any)], m, env), null)));
    }
    return all;
  }

  private parameter(a: Node, at: Site, body: Node | null): Parameter {
    let t = a.c === null ? (a.b === null ? null : this.p.typeOfInitializer(a.b, at, true)) : isRef(a.c, "Each") ? this.ts.any : this.p.resolve(a.c, at);
    if (t !== null && at.module.isUsual && (t.kind === TK.Never || (a.has(F.Rest) && a.c!.kind !== K.TTuple && this.p.inside(t).kind !== TK.Array))) this.p.fail("closed", "The type of this parameter is not known", at.module, a.pos);
    if (t !== null && (a.b !== null || a.has(F.Optional))) t = this.ts.union2(t, this.ts.undef);
    const own = isRef(a.c, "Own") || a.has(F.ParamProp);
    if (own && t !== null && at.module.isOrdinary) this.p.share(t);
    const made = new Parameter(t === null ? this.ts.any : own ? t : this.ts.borrowed(t), own, a.a!.kind === K.Ident ? a.a!.str : "an argument");
    made.isRest = a.has(F.Rest);
    made.isOrdinary = at.module.isOrdinary;
    made.decl = a;
    made.isTouched = body !== null && touches(body, made.name);
    return made;
  }

  /** What JavaScript has need not be adopted for a function that only uses it. */
  private lent(a: Parameter, m: Module): Parameter {
    const inside = a.type.cls?.isPlaced === true && !a.own && !a.isRest && !this.g.isInBun ? this.faces.inside(a.type) : null;
    if (inside === null || !this.sights.canSee(inside) || !this.p.mayBeLent(a.decl!, m)) return a;
    const made = new Parameter(this.ts.borrowed(inside), false, a.name);
    made.decl = a.decl;
    made.isTouched = a.isTouched;
    made.isOrdinary = true;
    made.key = keyOf(m.path, a.decl!.pos, 0);
    return made;
  }

  /** `result` is what `decl` makes, if it does not say so itself. */
  private doorOf(what: string, decl: Node, at: Site, subject: string, finds: string, result: Type | null, call: (targs: string, args: string) => string): [string, string] {
    const isVague = decl.targs.length > 0 || (at.self?.targs.length ?? 0) > 0 || decl.list.some(a => (a.c === null && a.b === null) || isRef(a.c, "Each"));
    try {
      if (at.module.isUsual && !decl.has(F.Arrow) && countOf(COUNT, decl) > 0) this.p.fail("closed", "It counts its arguments", at.module, decl.pos);
      const targs = this.loosest(decl, at.module, at.env);
      const here = new Site(at.module, this.p.bindTypeParams(decl, targs, at.module, at.env), at.self);
      const isVoid = decl.has(F.Async) && isRef(decl.b, "void");
      const params = parametersOf(decl).map(a => this.parameter(a, here, decl.a));
      const tried = (isVague && decl.a !== null && !decl.has(F.Ctor)) || (result === null && decl.b === null) ? this.g.tries!(decl, here, subject.startsWith("me:"), params.map(a => a.type)) : null;
      const made = result ?? (decl.b === null ? tried! : isVoid ? this.ts.undef : this.p.resolve(decl.b, here));
      const names = targs.length === 0 ? "" : "<" + targs.map(t => this.name(t)).join() + ">";
      const closed = this.closed.length, whole = this.door(what, subject, finds, params, made, args => call(names, args));
      if (this.closed.length > closed) this.g.isShut(decl, at, this.closed.at(-1)!);
      const lent = params.map(a => this.lent(a, at.module)), faces = lent.flatMap<string>((a, i) => (a === params[i] ? [] : ["$H.cellOf(args.at(" + i + "), false) !== undefined"]));
      if (faces.length === 0 || finds !== "" || subject !== "") return whole;
      const n = this.count, forFaces = this.lastDirect, [helpers, body] = this.door(what, subject, finds, lent, made, args => call(names, args));
      this.branchOff(forFaces, lent.flatMap<int>((a, i) => (a === params[i] ? [] : [i])));
      const otherwise = "function whole" + n + DOOR + "{" + whole[1] + "}";
      const begins = '"use door";';
      return [whole[0] + otherwise + helpers, begins + "if (" + faces.join(" || ") + ") return whole" + n + "(self, args, newTarget);" + body.slice(begins.length)];
    } catch (e) {
      if (!(e instanceof Failure) || !(isVague || at.module.isUsual)) throw e;
      if (isVague) this.g.isShut(decl, at, e.diag.message);
      else this.p.diags.push(e.diag);
      return ["", this.shut(what, e.diag.message)];
    }
  }

  private lazily(name: string, key: string, make: string): string {
    const known = this.g.unset(key).name;
    return "export function " + name + "(): unknown { const known = " + known + "; if (known !== EMPTY) return known; const made: unknown = " + make + "; " + known + " = made; return made; }";
  }

  /** The name of the function that returns what JavaScript has for a function or an enum at the top level. */
  face(s: Sym): string {
    const name = "$face" + s.id;
    if (s.kind === SK.Enum) return this.once(name, () => this.lazily(name, name, "make()") + this.enumObject(s), s.module, s.node.pos);
    const text = (): string => {
      const asks = this.asksForThis(s.node, s.module), f = this.g.nameOf(s);
      const call = (targs: string, args: string): string => (asks ? "$callOn(" + [f, "target", args].filter(part => part !== "").join() : f + targs + "(" + args) + ")";
      const [helpers, body] = this.doorOf(s.name, s.node, new Site(s.module, this.p.root, null), asks ? "target: unknown" : "", asks ? "const target: unknown = self;" : "", null, call);
      return helpers + this.wayPast("$door" + s.id, null, null, s.name) + "export function $door" + s.id + DOOR + "{" + (s.module.isUsual && kindOf(s.node) === "f" ? onlyCalled(body) : body) + "}" + this.lazily(name, name, (s.module.isUsual && (kindOf(s.node) !== "" || s.name === "$default") ? '$H.newFunctionOf("' + kindOf(s.node) + '", ' : "$H.newFunction(") + this.title("function", s.name === "$default" && s.node.str === "" ? "*default*" : s.module.isUsual && (s.node.str || s.node.raw) !== "" ? nameOfFunction(s.node) : s.name.slice(s.name.lastIndexOf(".") + 1)) + ", " + arityOf(s.node) + ", $door" + s.id + ")");
    };
    return this.once(name, text, s.module, s.node.pos);
  }

  private enumObject(s: Sym): string {
    const { values, texts } = this.p.enumOf(s);
    const each = s.node.list.map(({ str: key }) => (texts.has(key) ? "o[" + quoted(key) + "] = " + quoted(texts.get(key)!) : "o[(o[" + quoted(key) + "] = " + values.get(key)! + ")] = " + quoted(key)) + ";");
    return "function make(): unknown { const o: unknown = $H.newObject();" + each.join("") + (s.module.isUsual ? "return $fixedForGood(o); }" : "return o; }");
  }

  // ── classes ──

  private loosestInstance(s: Sym): ClassInfo {
    return this.p.classOf(s, this.loosest(s.node, s.module, this.p.root)).cls!;
  }

  /** The variable that holds the constructor. */
  faceOfClass(s: Sym, m: Module, pos: i32): Sym {
    const c = this.loosestInstance(s);
    if (c.isValue || c.tail !== null) this.p.fail("border", "JavaScript cannot have the class " + s.name, m, pos);
    this.g.declare(c);
    return this.g.unset("class " + s.id);
  }

  private keyOf(name: string): string {
    return name.startsWith("@@") ? "[Symbol." + name.slice(2) + "]" : "[" + quoted(name) + "]";
  }

  private access(name: string): string {
    return name.startsWith("@@") ? this.keyOf(name) : "." + name;
  }

  /** One door for all instances of a generic class. */
  private member(s: Sym, instances: ClassInfo[], key: string, into: string[]): string {
    const m = instances[0].members.get(key)!;
    const isStatic = m.has(F.Static), name = memberName(m), what = s.name + "." + name.replace("@@", "Symbol.");
    const isHidden = isPrivate(m) && !instances[0].isForeign && !s.module.isUsual;
    const id = this.count++;
    const use = (on: string, targs: string, args: string): string =>
      m.has(F.Getter) ? on + this.access(name) : m.has(F.Setter) ? "void (" + on + this.access(name) + " = " + args + ")" : on + this.access(name) + targs + "(" + args + ")";
    const each = (isStatic ? instances.slice(0, 1) : instances.slice()).map((c, i) => {
      const t = this.name(c.type!);
      const asks = isStatic && s.module.isUsual && usesThis(m.b!), why = "It asks what it is called on";
      if (asks && this.p.isExtended(s.node)) this.g.noteShut(name, new Diag("closed", why, s.module, s.node.pos, []));
      const finds = asks ? "if (!isSameWord(self, $isSet(" + this.g.unset("class " + s.id).name + "))) $closed(" + quoted(what + ": " + why) + ");" : isStatic ? "" : "const me = $in<" + t + ">(self, " + quoted(what + ": this") + ");";
      const on = isStatic ? "$exactly(" + this.g.nameOf(s) + ")" : "$exactly(me)";
      const [helpers, body] = isHidden
        ? ["", '"use door"; $closed(' + quoted(what + " is private") + ");"]
        : this.doorOf(what, m.b!, new Site(c.module!, c.env, c), isStatic ? "" : "me: " + t, finds, m.has(F.Setter) ? this.ts.undef : null, (targs, args) => use(on, targs, args));
      if (isHidden || (instances.length > 1 && !isStatic) || c.isForeign) this.lastDirect = null;
      into.push(helpers + this.wayPast("door" + id + "_" + i, null, isStatic ? null : c, key) + "function door" + id + "_" + i + DOOR + "{" + body + "}");
      return i === 0 ? "" : "if ($is<" + t + ">(self)) return door" + id + "_" + i + "(self, args, newTarget);";
    });
    if (each.length === 1) return "door" + id + "_0";
    into.push("function door" + id + DOOR + '{ "use door";' + each.join("") + "return door" + id + "_0(self, args, newTarget); }");
    return "door" + id;
  }

  private members(s: Sym, instances: ClassInfo[], into: string[]): string {
    const c = instances[0];
    let text = "", fields = "";
    for (const [key, m] of c.members) {
      if (m.kind !== K.Member || m.has(F.Ctor | F.Abstract) || (c.isForeign && !m.has(F.Getter | F.Setter | F.Method)) || key === "constructor" || memberName(m).startsWith("#")) continue;
      if (memberName(m) === "") this.p.fail("unsupported", "This kind of name is not supported", s.module, s.node.pos);
      const name = memberName(m), about = "(c, " + m.has(F.Static) + ", " + this.title("function", name) + ", ", prefix = m.has(F.Static) ? "static " : "";
      const half = (how: string): string => {
        const it = c.members.get(prefix + how + " " + name);
        return it === undefined ? "undefined" : "$H.newFunction(" + this.title("function", how + " " + name) + ", " + (how === "get" ? 0 : 1) + ", " + this.member(s, instances, prefix + how + " " + name, into) + ")";
      };
      if (m.has(F.Getter) || (m.has(F.Setter) && !c.members.has(prefix + "get " + name))) text += "$H.addAccessor" + about + half("get") + ", " + half("set") + ");";
      else if (m.has(F.Method) && !m.has(F.Setter)) text += (s.module.isUsual && kindOf(m.b!) !== "" ? '$H.addMethodOf("' + kindOf(m.b!) + '", ' + about.slice(1) : "$H.addMethod" + about) + arityOf(m.b!) + ", " + this.member(s, instances, key, into) + ");";
      else if (m.has(F.Static) && !m.has(F.Setter | F.Declare)) fields += this.staticField(s, c, m);
    }
    return text + fields;
  }

  private staticField(s: Sym, c: ClassInfo, m: Node): string {
    const name = memberName(m), place = this.g.nameOf(s) + "." + name, what = s.name + "." + name;
    const t = this.p.typeOfProperty(c, m);
    const isShut = m.has(F.Readonly) || isPrivate(m) || this.whyNot(t, false) !== "";
    const set = isShut ? "$closed(" + quoted(what + " cannot be assigned") + ");" : place + " = $in<" + this.name(t) + ">(args.at(0), " + quoted(what) + "); return undefined;";
    const door = (body: string): string => '$H.newFunction("", 0, ' + DOOR + ' => { "use door";' + body + "})";
    return "$H.addStaticField(c, " + quoted(name) + ", " + door(this.reading(place, t, m.has(F.Readonly), what, this.g.unset(what + s.id).name, s.module)) + ", " + door(set) + ");";
  }

  /** Returns what JavaScript finds at `place`. `face` is where what stands for it is kept. */
  private reading(place: string, t: Type, stays: boolean, what: string, face: string, of: Module): string {
    if (of.isOrdinary) this.p.share(t);
    if (this.ts.isCopy(t) && this.whyNot(t, true) === "") return "return " + place + ";";
    if (t.kind === TK.Typed && stays && this.whyNot(t, true) === "") {
      return "const known = " + face + "; if (known !== EMPTY && known !== undefined) return known; const made = $pinned(" + place + ");" + face + " = made; return made;";
    }
    const why = this.whyNot(t, true) || "It has one owner, which is not JavaScript. Return a copy";
    const inside = t.kind === TK.Fixed ? t.elem! : t.cls?.transparent === true ? t.cls.fields[0].type : t;
    this.closed.push(what + ": " + why);
    return (this.p.usual !== null || this.whyNot(inside, true) === "" ? "if (args.length > 0) return $shown(" + place + ");" : "") + "$closed(" + quoted(what + " is not for JavaScript: " + why) + ");";
  }

  isWritable(f: Field): boolean {
    return !f.readonly && (!isPrivate(f.decl!) || f.owner.module!.isUsual) && this.whyNot(f.type, false) === "";
  }

  /** Of what an instance has from this class. */
  namesIn(c: ClassInfo): string[] {
    const members = [...c.members].filter(([, m]) => m.kind === K.Member && !m.has(F.Static | F.Ctor | F.Abstract)).map(([, m]) => memberName(m));
    return [...new Set<string>([...members, ...c.fields.filter(f => f.owner === c).map(f => f.name)])];
  }

  private fieldsOf(c: ClassInfo, nth: int, face: string, into: string[]): string {
    this.p.resolveClass(c);
    const t = this.name(c.type!), fields = c.fields.filter(f => !f.name.startsWith("#"));
    const isWord = (f: Field): boolean => this.ts.fitsAny(f.type);
    const reads = fields.map((f, i) => (isWord(f) ? "case " + i + ": return me" + this.keyOf(f.name) + ";" : ""));
    const write = (f: Field, i: int): string => {
      const why = this.whyNot(f.type, true) || (f.readonly ? "" : this.whyNot(f.type, false));
      if (why !== "") this.g.noteShut(f.name, new Diag("closed", why, f.owner.module!, f.owner.decl!.pos, []));
      return !this.isWritable(f) ? "" : "case " + i + ": me" + this.keyOf(f.name) + " = $in<" + this.name(f.type) + ">(value, " + quoted(c.name + "." + f.name) + "); return;";
    };
    const wide = (f: Field, i: int): string => {
      const body = this.reading("me" + this.keyOf(f.name), f.type, f.readonly, c.name + "." + f.name, "new $Beside(self as JSObject, " + i + ").face", f.owner.module!);
      return '$H.newFunction("", 0, ' + DOOR + ' => { "use door"; const me = self as ' + t + ";" + body + "})";
    };
    into.push("function read" + nth + '(o: JSObject, i: u32): unknown | Empty { "use reader"; const it = $word(o); if (!$is<' + t + ">(it)) return undefined;");
    into.push("const me = it as " + t + "; switch (i) {" + reads.join("") + "default: return EMPTY; } }");
    into.push("function write" + nth + '(o: JSObject, i: u32, value: unknown): void { "use door"; const me = $word(o) as ' + t + ";");
    into.push("switch (i) {" + fields.map(write).join("") + "default: $closed(" + quoted("This field of " + c.name + " cannot be assigned") + "); } }");
    const list = fields.map((f, i) => "$H.append(fields, " + quoted(f.name) + "); $H.append(fields, " + (isWord(f) ? "undefined" : wide(f, i)) + ");");
    return "{ const fields = $H.newList();" + list.join("") + "$H.declare(" + nth + ", " + face + " as JSObject, fields, read" + nth + ", write" + nth + ", " + this.g.isClosed(c) + "); }";
  }

  private constructorOf(s: Sym, c: ClassInfo, face: string, into: string[]): string {
    const owner = this.p.declarer(c, "constructor");
    const decl = owner?.members.get("constructor")!.b ?? new Node(K.Func, 0);
    const finds = "$mustBeNew(newTarget, " + face + ", " + quoted(s.name) + ");";
    const targs = c.targs.length === 0 ? "" : "<" + c.targs.map(t => this.name(t)).join() + ">";
    const isShut = c.isAbstract || (owner !== null && isPrivate(owner.members.get("constructor")!));
    const [helpers, body] = isShut
      ? ["", this.p.isExtendedByJs(s) ? '"use door"; return $madeFor(newTarget);' : '"use door"; $closed(' + quoted(s.name + " cannot be constructed from JavaScript") + ");"]
      : this.doorOf("new " + s.name, decl, new Site((owner ?? c).module!, (owner ?? c).env, c), "", finds, c.type, (_, args) => "new " + this.g.nameOf(s) + targs + "(" + args + ")");
    into.push(helpers + (isShut ? "" : this.wayPast("make", c, null, c.name.split("<")[0])) + "function make" + DOOR + "{" + body + "}");
    return "$H.newClass(" + this.title("class", s.name) + ", " + arityOf(decl) + ", make, ";
  }

  /** The name of the function that makes the classes of JavaScript for `instances`, which have the numbers from `first` on in `order`. */
  private declaration(s: Sym, order: ClassInfo[], round: int): string {
    const loosest = this.loosestInstance(s);
    const instances = [loosest, ...order.filter(c => c.sym === s && c !== loosest)];
    const face = this.faceOfClass(s, s.module, s.node.pos).name;
    const into: string[] = [];
    const above = loosest.base === null ? "undefined" : "$isSet(" + this.faceOfClass(loosest.base.sym!, s.module, s.node.pos).name + ")";
    let text = "const c = " + this.constructorOf(s, loosest, face, into) + above + ", true);" + face + " = c;" + this.members(s, instances, into);
    for (const c of instances) if (!c.isAbstract && order.includes(c)) text += this.fieldsOf(c, this.g.from[2] + order.indexOf(c), face, into);
    const name = "$declare" + s.id + "_" + round;
    this.g.write(into.join("\n") + "export function " + name + "(): void {" + text + "}", s.module, s.node.pos);
    return name;
  }

  /** Of the function that evaluates the declaration of a class that extends one of JavaScript. It takes what is extended. */
  definition(s: Sym): string {
    const c = this.loosestInstance(s), name = "$define" + s.id;
    const text = (): string => {
      const into: string[] = [];
      const face = this.faceOfClass(s, s.module, s.node.pos).name, decl = this.p.constructorOf(c);
      const finds = "if (newTarget === undefined) $closed(" + quoted("Cannot call a class constructor " + s.name + " without |new|") + "); const target: unknown = newTarget;";
      const call = (_: string, args: string): string => "$build<" + this.name(c.type!) + ">(target, of(" + args + "))";
      const [helpers, body] = this.doorOf("new " + s.name, decl, new Site(s.module, c.env, c), "target: unknown", finds, c.type, call);
      const make = "const c = $H.newClass(" + this.title("class", s.name) + ", " + arityOf(decl) + ", make, above, false);" + face + " = c;" + this.members(s, [c], into);
      return helpers + into.join("\n") + "function make" + DOOR + "{" + body + "} export function " + name + "(above: unknown): void {" + make + "}";
    };
    return this.once(name, text, s.module, s.node.pos);
  }

  // ── modules ──

  private valuesOf(m: Module): [string, Sym][] {
    const isValue = (named: Sym): boolean => !named.node.has(F.TypeOnly) && ![SK.Alias, SK.Iface].includes(this.p.follow(named).kind);
    return [...m.exports].filter(([, named]) => isValue(named) && named.kind !== SK.Module && this.p.edgeOf(named) === null && !named.node.has(F.Declare));
  }

  private isWanted(s: Sym): boolean {
    return this.g.wantedByName.has(s) || this.g.modules.some(m => this.g.wanted.has(m) && this.valuesOf(m).some(([, named]) => this.p.follow(named) === s));
  }

  private exported(s: Sym): string {
    if (s.name !== REST && !this.isWanted(s)) return "$unusable(" + quoted(s.name + " is not for JavaScript: only Dough imported its module when that was compiled") + ")";
    if (s.kind === SK.Class && (this.loosestInstance(s).isValue || this.loosestInstance(s).tail !== null)) return this.unusable(s, "It is no ordinary class");
    if (s.kind !== SK.Global) return this.g.nameOf(s);
    const g = this.g.globalOf!(s), name = "$value" + s.id;
    if (!s.isConst && this.g.isAssigned(s)) return this.unusable(s, "It changes. Export a function that returns it");
    const closed = this.closed.length;
    const body = this.reading(this.g.nameOf(s), g.type, true, s.name, this.g.unset(name).name, s.module);
    if (this.closed.length > closed) return this.unusable(s, this.closed.pop()!.slice(s.name.length + 2));
    const text = (): string => "function make(): unknown {" + body + "}" + this.lazily(name, "face of " + name, "make()");
    return this.once(name, text, s.module, s.node.pos) + "()";
  }

  private unusable(s: Sym, why: string): string {
    if (s.module.isUsual) this.p.diags.push(new Diag("closed", why, s.module, s.node.pos, []));
    this.closed.push(s.name + ": " + why);
    return "$unusable(" + quoted(s.name + " is not for JavaScript: " + why) + ")";
  }

  /** What JavaScript evaluates in the place of the module. */
  stub(m: Module): string {
    const names = this.g.sketch.scripts.length === 0 ? [] : FOR_SCRIPTS.map(name => ", " + name + " as $$" + name);
    const lines = ["import { enter as $$enter" + names.join("") + ' } from "dough:guest";', ...scriptsOf(this.p, m), ...this.g.sketch.declarations];
    const foreign = this.g.foreignOf(m);
    for (const [spec, from] of m.requests) lines.push(from.isForeign ? "import * as $$n" + foreign.indexOf(from) + " from " + spec + ";" : "import " + spec + ";");
    for (const s of m.ast.list) if (s.kind === K.ExportAll && !s.has(F.TypeOnly)) lines.push(m.src.slice(s.pos, s.end));
    for (const [name, named] of m.exports) {
      const edge = named.node.has(F.TypeOnly) ? null : this.p.edgeOf(named);
      const spec = [...m.requests].find(([, from]) => from === named.from || from === m.scope.get(named.imported)?.from);
      const there = named.from === m ? m.scope.get(named.imported)?.imported : named.imported;
      if (edge !== null && spec !== undefined) lines.push("export { " + there! + " as " + name + " } from " + spec[0] + ";");
    }
    const values = this.valuesOf(m), specOf = (s: Sym): string => [...m.requests].find(([, from]) => from === s.from)![0];
    for (const s of this.g.importsLeftIn(m)) lines.push("import " + (s.kind === SK.Module ? "* as " + s.name : "{ " + s.imported + " as " + s.name + " }") + " from " + specOf(s) + ";");
    const left = m.remains === null ? [] : ["$$left"];
    if (m.remains !== null) lines.push(m.remains.textAfter(lines.splice(0).join(";"), m.src));
    lines.push("const [" + values.map((_, i) => "$$e" + i).join() + "] = $$enter(" + this.g.modules.indexOf(m) + ", [" + [...foreign.map((_, i) => "$$n" + i), ...left].join() + "]" + this.helpers() + ");");
    lines.push("export { " + values.flatMap<string>(([name, named], i) => (isScript(named) || name === REST ? [] : ["$$e" + i + " as " + name])).join() + " };");
    if (m.exports.has(REST)) lines.push("await $$e" + values.findIndex(([name]) => name === REST) + ";");
    return lines.join("\n");
  }

  /** See engine/helpers.ts. */
  private helpers(): string {
    if (this.g.isInBun) return "";
    const write = (title: string): string => {
      const name = title.slice(title.indexOf(" ") + 1), isRecord = title.startsWith("record "), all = isRecord ? name.split(",") : ["a", "b", "c"].slice(0, Number(title[6]) | 0);
      return quoted(title) + (isRecord ? "(" + all.map((_, i) => "a" + i).join() + ") { return {" + all.map((each, i) => each + ": a" + i).join() + "}; }" : "(" + ["o", ...all].join() + ") { return o" + (isName(name) ? "." + name : "[" + quoted(name) + "]") + "(" + all.join() + "); }");
    };
    return ", {" + [...[...this.titles].filter(title => title.startsWith("record ") || title.startsWith("method")).map(write), ...this.g.sketch.scripts].join() + "}";
  }

  private entry(m: Module, i: int): string {
    const state = (of: Module): string => this.g.variable("state of " + of.path, this.ts.u8).name;
    const ready = [state(m) + " === 0", ...this.g.before(m).map(d => state(d) + " === 2")].join(" && ");
    const names = this.g.foreignOf(m).map((from, k) => this.g.namespaceOf(from).name + " = $H.itemIn(args.at(1), " + k + ");");
    if (m.remains !== null) names.push(this.g.leftOf(m).name + " = $H.itemIn(args.at(1), " + names.length + ");");
    for (const [, named] of this.valuesOf(m)) if (isScript(this.p.follow(named)) && !isScript(named)) this.p.fail("script", "This has to be exported where it is declared", m, named.node.pos);
    const values = this.valuesOf(m).map(([, named]) => "$H.append(all, " + this.exported(this.p.follow(named)) + ");");
    return "case " + i + ": check(" + ready + ");" + state(m) + " = 1;" + names.join("") + "$evaluate(" + i + ");" + state(m) + " = 2;" + values.join("") + "return all;";
  }

  /** The name of the function by which the host comes in. It is written again for as long as more classes turn out to cross. */
  entrance(round: int, statics: [Sym, Type][]): string {
    const cases = this.g.modules.map((m, i) => this.entry(m, i));
    this.g.declareRelatives();
    const order = this.g.inOrder();
    const shown = new Set<Sym>(order.filter(c => c.module!.origin === null).map(c => c.sym!));
    const crosses = (t: Type): boolean => this.written.has("$give" + t.id) || this.written.has("$take" + t.id);
    const pair = ([s, t]: [Sym, Type]): string => {
      if (crosses(t) && isScript(s)) this.p.fail("script", "What runs as a script cannot be given to JavaScript as a value", s.module, s.node.pos);
      if (crosses(t)) this.g.early.add(s);
      return crosses(t) ? "$remember<" + this.name(t) + ">(" + this.face(s) + "() as JSObject, " + this.g.nameOf(s) + ");" : "";
    };
    const begun = this.g.variable("begun", this.ts.bool).name;
    const begin = [...shown].map(s => this.declaration(s, order, round) + "();").join("") + statics.map(pair).join("");
    const name = "$enter" + round;
    const body = "if (!" + begun + ") {" + begun + " = true; $evaluate(library); $begins();" + begin + "} const all = $H.newList(); switch (args.at(0) as int) {" + cases.join("\n") + "default: return undefined; }";
    this.g.entrances.add(this.g.write("function door" + DOOR + '{ "use door";' + body + "} export function " + name + "(): Native { return door; }", this.g.modules[0], 0));
    return name;
  }
}
