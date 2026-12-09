"use dough";
// What ordinary programs take for granted. TypeScript has let it pass, so what is not proved is tested.
import { BY_KEY, F, IS_NAMELESS, K, Node, PERHAPS, SURELY, T, isBare, isOfSymbol, isReserved } from "./ast.ts";
import { How, Join, Target, Val, Want } from "./builder.ts";
import { Callee, Inference } from "./calls.ts";
import { INHERITED, isIndex, Lack } from "./exprs.ts";
import { Crossings } from "./foreign.ts";
import { Fn, B, Block, Diag, Ins, Op, SK, Sym, Var } from "./ir.ts";
import { leadToIndexes } from "./ends.ts";
import { POINT, TYPED } from "./opened.ts";
import { membersOf, standardNames, titleInLibrary } from "./standard.ts";
import { isAbsurd } from "./moot.ts";
import { MAY_END, MAY_GROW, MAY_MISS, MAY_SKIP, nameOfList } from "./marks.ts";
import { nameOfClass } from "./plainer.ts";
import { Failure, memberName, MORE, ORDER, parametersOf } from "./program.ts";
import { GOES_BACK } from "./asking.ts";
import { GOES_ALONG, GOES_BEYOND, LOOKS_INSIDE, MAY_SINK } from "./strays.ts";
import { WAS_ASSIGNED } from "./sugar.ts";
import { keyOf, Stage } from "./surmise.ts";
import { isPrepared, isQuestion } from "./untyped.ts";
import { ClassInfo, Glance, TK, Type } from "./types.ts";

/** As `$Kind` in lib/usual/kinds.ts */
const enum Kind {
  Primitive,
  List,
  Typed,
  Map,
  Set,
  Record,
  Object,
  Instance,
  Function,
  Class,
  OfLibrary,
  Error,
  Foreign,
  Open,
}

const KINDS = "Primitive List Typed Map Set Record Object Instance Function Class OfLibrary Error Foreign Open".split(" ");

export function nameOfFunction(decl: Node): string {
  const name = decl.str || decl.raw;
  if (decl.raw.startsWith(BY_KEY)) return "";
  if (name.startsWith("@@#") && name.includes("@", 2)) return name.slice(2, name.indexOf("@", 2));
  return decl.has(F.Method) ? name.replaceAll(POINT, ".") : name.startsWith(SURELY) || name.startsWith(PERHAPS) ? name.slice(1) : name.slice(name.lastIndexOf(".") + 1).replaceAll(POINT, ".");
}

/** Begins the words of a trap that a program without types would not need */
export const BEYOND = "beyond types: ", SHUT = "beyond classes: ";

/** The field for what is assigned to a method */
export function hidesMethod(name: string): boolean {
  return name.startsWith("own ") && !name.startsWith("own #");
}

function isNameless(f: Node): boolean {
  return f.kind === K.As || f.kind === K.NonNull ? isNameless(f.a!) : f.kind === K.Func ? nameOfFunction(f) === "" : f.has(IS_NAMELESS);
}

/** See `withoutAccessors`. */
function isAccessor(p: Node): boolean {
  return p.has(F.Getter | F.Setter) || (p.a!.kind === K.Ident && p.a!.str.includes(" "));
}

function hasOtherAbove(c: ClassInfo | null, than: ClassInfo): boolean {
  return c !== null && (c.sym === than.sym ? c !== than : hasOtherAbove(c.base, than));
}

function namedAbove(c: ClassInfo | null, name: string): ClassInfo | null {
  return c === null || (c.sym?.name === name && c.module!.isUsual && !c.isMeta) ? c : namedAbove(c.base, name);
}

export abstract class Usual extends Crossings {
  textOf(s: string, pos: i32): Val {
    return this.value(this.string(s), pos);
  }

  trapped(why: string, pos: i32): Val {
    this.emit(Op.Trap, pos).name = why;
    this.die();
    return this.value(this.singleton(this.ts.never), pos);
  }

  private readonly cuts: Ins[] = [];

  /** JavaScript would go on here. */
  beyondTypes(why: string, pos: i32, arm: string = this.armNow || this.fn.arm): Val {
    const cut = this.emit(Op.Trap, pos);
    cut.name = (arm.startsWith("+*") ? BEYOND : "") + why;
    this.cuts.push(cut);
    this.die();
    return this.value(this.singleton(this.ts.never), pos);
  }

  /** For one of the names that a key may stand for */
  protected beyondFor(name: string, why: string, pos: i32): Val {
    return this.module.isUsual && this.p.guest === null && !this.p.isUntyped && this.mayBeSpelled(name) ? this.trapped(BEYOND + why, pos) : this.beyondTypes(why, pos);
  }

  leaveTypes(why: string, pos: i32): Val {
    const isSure = this.armNow + this.fn.arm === "" && this.p.guest === null && (!this.p.isUntyped || this.p.isMixed);
    return isSure ? this.fail("erased", why, pos) : this.beyondTypes(why, pos);
  }

  isRecord(t: Type): boolean {
    return this.p.usual !== null && this.p.isRecordClass(this.shapeOf(t).cls);
  }

  /** The class in lib/usual that has more methods for instances of `c`, among them `name`. */
  moreFor(c: ClassInfo | null, name: string): ClassInfo | null {
    if (!this.module.seesMore) return null;
    for (let at = c; at !== null; at = at.base) {
      if (at.module?.isLib !== true && at.members.has(name)) return null;
      if (at.module?.seesMore === true && name.includes("$", 1) && at.members.has(name)) return at;
      if (at.module?.isLib !== true && at.type !== this.p.big) continue;
      const targs = at.targs;
      if (at.more === null) at.more = (this.p.more.get(at.sym?.name ?? "")?.slice() ?? []).map(s => this.p.classOf(s, targs).cls!);
      for (const more of at.more!) if (more.members.has(name)) return more;
    }
    return null;
  }

  bigOf(digits: string, pos: i32): Val {
    if (digits.length <= 15 && String(Number(digits)) === digits) return this.callLib("$bigOfInt", [this.value(this.number(Number(digits)), pos)], pos);
    return this.callLib("$bigOfText", [this.textOf(digits, pos)], pos);
  }

  /** Only `String.raw` is left. */
  tagged(n: Node, expected: Type | null): Val {
    if (!this.module.isUsual) this.fail("unsupported", "This expression is not supported", n.pos);
    const made = new Node(K.Template, n.pos);
    for (const part of n.b!.list.slice()) {
      const text = new Node(K.Quasi, part.pos);
      text.str = part.raw;
      made.list.push(part.kind === K.Quasi ? text : part);
    }
    return this.expr(made, expected, Want.Borrow);
  }

  /** The console is given the text for a function or a class. */
  shown(val: Val, to: Callee): Val {
    if (this.p.guest !== null && val.clo === null && val.type.sym?.kind === SK.Class) return this.value(this.coerce(val, this.ts.any), val.pos);
    if ((!to.name.startsWith("console$") && to.name !== "$toldTo") || val.clo?.proto.module.isLib === true || (val.clo !== null && this.p.isUntyped && this.p.words.has("%ways"))) return val.clo !== null ? this.value(this.rvalue(val), val.pos) : val;
    if (val.type.sym?.kind === SK.Enum && val.clo === null) return this.enumObject(val.type.sym!, val.pos);
    if (val.clo === null) return this.callLib("$verbatim", [this.titleOfClass(val.type.sym!, val.pos)], val.pos);
    const name = this.nameOf(val), decl = val.clo.proto.node;
    if (name === "default") this.fail("unsupported", "Bun has another name for this", val.pos);
    return this.callLib("$verbatim", [this.textOf("[" + (decl.has(F.Async) ? "Async" : "") + (decl.has(F.Star) ? "Generator" : "") + "Function" + (name === "" ? "]" : ": " + name + "]"), val.pos)], val.pos);
  }

  private titleOfClass(s: Sym, pos: i32): Val {
    if (s.module.isLib) return titleInLibrary(s.name.replace("$", "")) === "" ? this.beyondTypes("a class of the library is shown", pos) : this.textOf(titleInLibrary(s.name.replace("$", "")), pos);
    const base = s.node.a, known = base === null ? null : this.p.superclass(base, s.module), name = nameOfClass(s.node);
    const above = known?.kind !== SK.Class ? (base?.str ?? "") : known!.module.isLib ? known!.name.replace("$", "") : nameOfClass(known!.node);
    return this.textOf("[class " + (name === "default" ? "starDefault" : name || "(anonymous)") + (above === "" ? "]" : " extends " + (above === "default" ? "starDefault" : above) + "]"), pos);
  }

  standIn(v: Var, to: Type, pos: i32): Var | null {
    const promise = this.p.lib("Promise"), wanted = (to.kind === TK.Union ? to.members.slice() : [to]).find(m => m.cls?.sym === promise);
    if (v.type.kind === TK.Union && wanted !== undefined) return this.rvalue(this.perMember(this.value(v, pos), Want.Borrow, m => this.value(this.coerce(m, to), pos)));
    const above = wanted === undefined || v.type.kind !== TK.Class ? null : this.promiseIn(v.type);
    if (above !== null && above !== v.type) return this.convert(v, above, How.Implicit, pos);
    if (v.type.cls?.sym === promise && wanted !== undefined) {
      this.takesRoomOf(wanted, 0, wanted.cls!.targs[0], v.type.cls!.targs[0], pos);
      return this.rvalue(this.createWith(this.p.classOf(this.p.lib("$Widened"), [wanted.cls!.targs[0], v.type.cls!.targs[0]]).cls!, [this.value(v, pos)], pos));
    }
    const later = [to, ...to.members].find(m => m.cls?.sym?.name === "AsyncGenerator" && m.cls!.module!.isLib);
    if (later !== undefined && v.type.kind === TK.Class && this.hasMember(v.type, "$hasGivenAll")) return this.p.adapted.add(later), this.rvalue(this.callGeneric("$chunksAs", [later.cls!.targs[0]], [this.value(v, pos)], pos));
    const generator = to.members.find(m => m.cls?.sym === this.p.lib("Generator")) ?? to;
    const isCursor = v.type.kind === TK.Struct && this.hasMember(v.type, "$next");
    if (generator.cls?.sym === this.p.lib("Generator")) this.p.adapted.add(generator);
    if (generator.cls?.sym === this.p.lib("Generator") && isCursor) return this.coerce(this.callLib("$lasting", [this.fresh(v, pos)], pos), to);
    if (generator.cls?.sym === this.p.lib("Generator") && v.type.cls?.sym === generator.cls!.sym) this.takesRoomOf(generator, 0, generator.cls!.targs[0], v.type.cls!.targs[0], pos);
    if (generator.cls?.sym === this.p.lib("Generator") && v.type.kind > TK.Any && this.shapeOf(v.type).kind === TK.Array) this.takesRoomOf(generator, 0, generator.cls!.targs[0], this.shapeOf(v.type).elem!, pos);
    if (generator.cls?.sym === this.p.lib("Generator") && v.type.cls?.sym === generator.cls!.sym) return this.rvalue(this.callGeneric("$generatorFor", [generator.cls!.targs[0], v.type.cls!.targs[0]], [this.value(v, pos)], pos));
    if (generator.cls?.sym === this.p.lib("Generator") && v.type.kind > TK.Any && !v.type.isView()) return this.rvalue(this.callGeneric("$generatorOver", [generator.cls!.targs[0], v.type], [this.value(v, pos)], pos));
    const type = to.member(TK.Fn), isOtherFunction = (m: Type): boolean => m.kind === TK.Fn && !this.ts.isSubtype(m, to);
    const isMissing = (m: Type): boolean => (m.kind === TK.Undef || m.kind === TK.Null) && !this.ts.isSubtype(m, to);
    if (type !== null && this.p.guest === null && v.type.members.some(isOtherFunction) && v.type.members.some(isMissing)) return this.conv(v, this.ts.filter(v.type, m => !isMissing(m)), true, pos);
    if (type !== null && this.p.guest === null && v.type.members.some(isOtherFunction) && v.type.members.every(m => m.kind === TK.Fn || this.ts.isSubtype(m, to))) {
      return this.coerce(this.perMember(this.value(v, pos), Want.Borrow, m => this.value(this.coerce(m, to), pos)), to);
    }
    const isOtherTuple = (m: Type): boolean => m.kind === TK.Struct && m.cls!.isTuple && !this.ts.isSubtype(m, to) && to.members.some(t => t.kind === TK.Struct && t.cls!.isTuple && t.cls!.fields.length === m.cls!.fields.length);
    if (v.type.members.some(isOtherTuple) && v.type.members.every(m => isOtherTuple(m) || this.ts.isSubtype(m, to))) {
      return this.coerce(this.perMember(this.value(v, pos), Want.Borrow, m => this.value(this.coerce(m, to), pos)), to);
    }
    if (v.type.kind !== TK.Fn || type === null) return null;
    const isKept = this.ts.guesses?.keepsStandIns === true;
    if (!isKept) this.p.adapted.add(type);
    if (this.p.isTold(v.type)) this.p.tell(type);
    this.p.standing.push([v.type, type]);
    if (!type.hasRest && v.type.hasRest && v.type.params.length <= type.params.length) this.p.counted.add(type);
    if (!type.hasRest && (v.type.hasRest || v.type.params.slice(type.params.length).some(it => it.kind !== TK.Undef))) this.p.cut.add(type);
    if (isKept) return this.rvalue(this.callGeneric("$standIn", [v.type, type], [v, this.number(v.type.id), this.number(type.id)].map(part => this.value(part, pos)), pos));
    return this.rvalue(this.callGeneric("$passingOn", [v.type, type], [this.value(v, pos)], pos));
  }

  callGeneric(name: string, targs: Type[], args: Val[], pos: i32): Val {
    const s = this.p.lib(name), env = this.p.bindTypeParams(s.node, targs, s.module, this.p.root);
    return this.invoke2(new Callee(s.node, s.module, null, env, s.name), this.given(args), new Inference([], s.module, env), pos);
  }

  lacksOrder(c: ClassInfo, pos: i32): void {
    this.failLater("order", "The type does not tell which fields a " + c.name + " has", pos, this.teaches(() => this.p.needsOrder(c)), false);
  }

  isInstanceOf(val: Val, s: Sym | null, typed: Type | null): Val {
    return this.asMade(this.settle(val), made => {
      const shape = this.shapeOf(made.type);
      let is = typed !== null && shape === typed;
      for (let c = shape.cls; c !== null && s !== null; c = c.base) is ||= this.p.isOrStandsFor(c, s);
      return this.value(this.boolean(is || (s?.name === "Array" && s!.module.isLib && this.kindOf(made) === Kind.List)), val.pos);
    });
  }

  // ── what may be missing ──

  private isList(t: Type): boolean {
    return t.kind === TK.Str || (t.elem !== null && t.name !== "Window");
  }

  /** `n` is `a[i]`. It goes to `miss` if there is no such element. */
  elementOr(n: Node, miss: Target): Val {
    const given = this.changesNothing(n.b!) ? this.object(n) : this.settle(this.lend(this.object(n)));
    const index = this.keyOr(n.b!, given, miss), obj = this.existing(this.late(given, n), "[]", n.pos);
    if (n.has(MAY_MISS) && this.shapeOf(obj.type).kind === TK.Struct && !this.isRecord(obj.type) && this.typeOfAll(this.shapeOf(obj.type).cls!).members.every(m => m.kind !== TK.Bool && !m.isNullish())) this.p.distrust(index.type);
    this.doubtIfInherited(obj, index);
    return this.itemOr(obj, index, miss, n.pos, n);
  }

  private typeOfAll(c: ClassInfo): Type {
    this.p.resolveClass(c);
    return this.ts.union([this.ts.empty, ...c.fields.map(f => f.type)]);
  }

  /** A key may be missing as well. */
  private keyOr(n: Node, list: Val, miss: Target | null): Val {
    if (!this.isList(this.shapeOf(list.type))) return this.laxly(n, null, Want.Borrow, Lack.Look);
    if (miss === null) return this.expr(n, null, Want.Borrow);
    const outer = this.nowhere;
    this.nowhere = miss;
    const index = this.numeric(n, null, B.Sub, miss, false, true);
    this.nowhere = outer;
    return index;
  }

  stray(n: Node, expected: Type | null, lack: Lack, astray: Target | null): Val {
    const given = this.changesNothing(n.b!) ? this.object(n) : this.settle(this.lend(this.object(n))), pos = n.pos;
    const shape = this.shapeOf(this.ts.nonNullish(given.type)), item = (shape.kind === TK.Class ? shape.cls!.field("$items")?.type.elem : null) ?? shape.elem;
    const read = (miss: Target | null, isTrying = false): Val => {
      const index = this.keyOr(n.b!, given, miss), obj = this.existing(this.late(given, n), "[]", pos);
      if (miss !== null) return this.itemOr(obj, index, miss, pos, n);
      this.isTrying = isTrying;
      const found = this.element(obj, index, pos);
      this.isTrying = false;
      for (const step of found.place?.projs.slice(-1) ?? []) step.isStray = true;
      return found;
    };
    if (this.isRecord(shape)) return this.remote(this.lax(read(null), this.hidesNothing(shape) ? this.ts.undef : null), true);
    if (shape.kind === TK.Struct && !shape.cls!.isTuple && shape.cls!.fields.some(f => f.optional)) return this.lax(read(null), this.ts.undef);
    if ((item?.isNumber() === true ? !item!.isRaw : n === this.away && this.isList(shape)) && astray !== null) return this.rarely(astray, !n.has(GOES_BEYOND), miss => read(miss));
    if ((n === this.onlyCounted || (n.has(GOES_BACK) && !n.has(GOES_BEYOND | GOES_ALONG) && item?.has(TK.Undef) !== true) || (n.has(LOOKS_INSIDE) && (lack !== Lack.Look || shape.kind === TK.Str))) && !this.ts.nonNullish(item ?? this.ts.any).isNumber() && (item?.has(TK.Undef) !== true || this.p.isRoomy(shape))) return read(null);
    const find = (miss: Target): Val => ((miss.block.cold = !n.has(GOES_BEYOND) && item?.isNumber() !== true), read(miss));
    if (item?.isNumber() === true && !item!.isRaw && lack === Lack.Look) {
      let none: Block | null = null;
      const found = this.orNothing(miss => ((none = miss.block), find(miss)), expected, pos);
      if (n === this.onlyCounted && !n.has(GOES_BEYOND) && none!.ins.length > 0) none!.last().mayTrapInstead = true;
      return this.remote(this.lax(found, this.ts.undef), !n.has(GOES_BEYOND));
    }
    const staysWhole = item?.isNumber() === true && lack !== Lack.Bits && !n.has(GOES_BEYOND) && (lack === Lack.Anything || item!.kind !== TK.F64 || this.ts.guesses!.stage === Stage.Look);
    if (item?.has(TK.Undef) === true && !this.p.isRoomy(shape)) return this.orNothing(find, expected, pos);
    if (staysWhole || item?.isRaw === true || item?.isWord64() === true) return read(null, lack !== Lack.Anything && item!.kind === TK.F64 && !item!.isRaw);
    if (item?.isNumber() !== true || lack === Lack.Anything) return this.remote(this.lax(this.orNothing(find, expected, pos), this.p.isRoomy(shape) ? this.ts.union2(this.ts.nul, this.ts.undef) : this.ts.undef), !n.has(item?.isNumber() === true ? GOES_BEYOND : GOES_BEYOND | GOES_ALONG));
    const miss = this.target(), j = new Join();
    this.arm(j, read(miss));
    miss.block.cold = lack === Lack.Bits && !n.has(GOES_BEYOND);
    if (this.start(miss)) this.arm(j, this.value(lack === Lack.Bits ? this.number(0) : this.p.constant(this.ts.f64, NaN, ""), pos));
    return this.finish(j, null, Want.Borrow, pos);
  }

  itemOfNumbers(n: Node, lack: Lack, astray: Target | null): Val {
    const find = (miss: Target): Val => {
      const item = this.elementOr(n, miss);
      return item.type.isRaw ? this.value(this.coerce(item, this.ts.f64), n.pos) : item;
    };
    if (astray !== null) return this.rarely(astray, true, find);
    const miss = this.target(), j = new Join();
    miss.block.cold = true;
    this.arm(j, find(miss));
    if (this.start(miss)) this.arm(j, lack === Lack.Bits ? this.value(this.number(0), n.pos) : lack === Lack.Number ? this.value(this.p.constant(this.ts.f64, NaN, ""), n.pos) : this.nothing(n.pos));
    return this.finish(j, null, Want.Borrow, n.pos);
  }

  /** An index that is taken for an integer is much faster. */
  private mayBeOdd(n: Node, index: Val): boolean {
    return n.has(MAY_MISS | GOES_BEYOND) || n.b!.kind === K.Call || this.fn.isSpare || !this.isInLoop() || !this.ts.guesses!.taken.has(keyOf(this.module.path, this.here(index.pos), 0));
  }

  itemOr(obj: Val, index: Val, miss: Target, pos: i32, written?: Node): Val {
    const shape = this.shapeOf(obj.type), items = shape.kind === TK.Class ? shape.cls!.field("$items") : null;
    if (items !== null && this.isUntyped && !this.module.isLib && !index.type.isNumber()) return this.element(obj, index, pos);
    if ((this.areNames(index.type) && (items !== null || this.isList(shape))) || (items !== null && this.takesText(obj, index))) return this.element(obj, index, pos);
    if (items !== null) return this.itemOr(this.fieldOf(obj, items, pos), index, miss, pos, written);
    if (shape.cls?.isTuple === true && index.type.isSingleton() && index.type.lo >= shape.cls!.fields.length) {
      this.jump(miss, pos);
      return this.value(this.singleton(this.ts.never), pos);
    }
    if (obj.type.kind === TK.Union && obj.type.members.every(m => this.isList(this.shapeOf(m)))) {
      const at = this.settle(index);
      return this.perMember(obj, Want.Borrow, m => this.itemOr(m, at, miss, pos, written));
    }
    if (index.type.kind === TK.Union && index.type.has(TK.Str) && (shape.kind === TK.Array || shape.kind === TK.Str) && this.module.isUsual && this.p.guest === null && !this.isErased) {
      const list = this.settle(this.lend(obj));
      return this.perMember(index, Want.Borrow, m => (m.type.kind === TK.Str || m.type.isNumber() ? this.itemOr(list, m, miss, pos, written) : m.type.isNullish() || m.type.kind === TK.Bool ? (this.jump(miss, pos), this.value(this.singleton(this.ts.never), pos)) : this.trapped("no such member", pos)));
    }
    if (!this.isList(shape) || (index.type.kind === TK.Str && (index.type.lit || !this.isUntyped || !this.isTypedList(shape))) || (this.isUntyped && (this.isErased || shape.elem?.kind === TK.Any) && (index.type.kind !== TK.Int || (index.type.lo < 0 && this.mayHaveSide(obj))) && shape.kind !== TK.Typed && !this.isTypedList(shape))) return this.element(obj, index, pos);
    const isOdd = index.type.kind === TK.F64 && ((this.isErased && (index.type.isRaw || this.ts.guesses!.stage !== Stage.Look)) || (!index.type.isRaw && this.module.isUsual && this.ts.guesses!.stage !== Stage.Look && (written === undefined || this.mayBeOdd(written, index))));
    const isVague = this.isUntyped ? !index.type.isNumber() : index.type.kind === TK.Any && this.module.isUsual && this.p.guest === null;
    this.isTrying = this.module.isUsual;
    const i = index.type.kind === TK.Int && !index.type.isRaw && index.type.open === null && index.type.enm === null ? this.rvalue(index) : this.coerce(isVague ? this.callLib("$placeAmongNumbers", [this.value(this.coerce(index, this.ts.any), pos)], pos) : isOdd ? this.callLib("$placeInList", [index], pos) : index, this.ts.int), go = this.target();
    this.isTrying = false;
    if (written?.has(MAY_MISS) === true && this.cur.ins.at(-1)?.name === "tried") this.p.passing.prepared.add(this.cur.last());
    const far = shape.kind === TK.Array && i.type.lo < 0 && this.module.isUsual && this.p.guest === null && !this.p.isLookedAt && !this.isStoring ? this.target() : miss;
    this.plainBranch(this.bin(B.Inside, i, this.rvalue(this.member(obj, "length", null, pos)), this.ts.bool, pos), go, far, pos);
    if (far !== miss && this.start(far)) this.callLib("$mustNotBeSunk", [this.value(this.number(this.kindOfItems(shape)), pos), this.value(i, pos)], pos), this.jump(miss, pos);
    this.start(go);
    return this.element(obj, this.value(i, pos), pos, true);
  }

  orNothing(find: (miss: Target) => Val, expected: Type | null, pos: i32): Val {
    const miss = this.target(), j = new Join(), found = find(miss);
    if (miss.froms.length === 0) return found;
    this.arm(j, found);
    if (this.start(miss)) this.arm(j, this.nothing(pos));
    return this.noteMissed(this.finish(j, expected === null || expected.isUnit() ? null : this.ts.union2(expected, this.ts.undef), Want.Borrow, pos));
  }

  /** What can be gone through passes for an `Iterable`. */
  iterates(from: Type, to: Type): void {
    const list = this.p.iterableIn(to), isMeant = (t: Type): boolean => t.kind === TK.Class && t.cls!.instantiated && !this.isRecord(t) && [this.elementOf(this.shapeOf(t))].some(item => item !== null && item.kind !== TK.Never && this.p.mayPassFor(item, list!.elem!, 0));
    const all = list === null ? [] : from.kind !== TK.Any ? (from.kind === TK.Union ? from.members.slice() : [from]) : [...this.candidates(from, isMeant), ...(list.elem!.has(TK.Str) || list.elem!.kind === TK.Any ? [this.ts.str] : [])];
    for (const m of all) {
      const shape = this.shapeOf(m), isCursor = shape.kind === TK.Struct && this.hasMember(shape, "$next");
      if (this.ts.isSubtype(m, to) || shape.kind === TK.Array || !(shape.elem !== null || ["$items", "$iter", "$next", "@@iterator"].some(name => this.hasMember(shape, name)))) continue;
      this.p.passForIterable(isCursor ? this.p.classOf(this.p.lib("Generator"), [list!.elem!]) : shape.kind === TK.Str ? this.ts.str : shape, list!);
    }
  }

  private noteMissed(val: Val): Val {
    this.p.missed.add(this.ts.owned(val.type));
    return val;
  }

  mayMiss(n: Node, expected: Type | null): boolean {
    if (n.kind !== K.Index || !this.module.isUsual || this.tested.has(n)) return false;
    return n.has(MAY_MISS) || expected?.has(TK.Undef) === true || expected?.kind === TK.Any || (n.has(MAY_END) && expected === null && this.shapeOf(this.typeOfOwner(n.a!)).elem?.isNumber() !== true);
  }

  // ── keys that are not constant ──

  /** The names of the enumerable properties of its own, in the order of JavaScript */
  namesIn(c: ClassInfo, isUnseen: boolean = false): string[] {
    this.p.resolveClass(c);
    if (this.p.hasMore(c)) this.fail("unsupported", "Not all properties of a " + c.name + " are known", this.fn.pos);
    this.p.list(c, isUnseen);
    const all = this.p.enumerate(c);
    if (c.field(ORDER) !== null && (c.field(MORE) !== null || this.p.guest !== null) && all.some(isIndex)) this.fail("unsupported", "Make this a Record<number, ...>", this.fn.pos);
    return c.isTuple ? all : [...all.filter(isIndex).sort((a, b) => Number(a) - Number(b)), ...all.filter(name => !isIndex(name) && !isReserved(name))];
  }

  byName(key: Val, names: string[], want: Want, each: (name: string) => Val, otherwise: () => Val): Val {
    if (this.p.namesBySymbols && !key.type.isNumber() && !this.ts.isSubtype(key.type, this.ts.str)) key = this.plainKey(key);
    const isNumber = key.type.isNumber(), v = isNumber ? this.rvalue(key) : this.rvalue(key.type.has(TK.Str) && this.ts.isSubtype(key.type, this.ts.str) ? key : this.nameOfKey(key));
    const j = new Join(), found = names.map(() => this.target()), oneByOne = this.target(), likely = names.filter(name => this.overlaps(v.type, this.ts.strLit(name)));
    const isAny = v.type === this.ts.str;
    if (likely.length > (isAny ? 5 : 8) && this.ts.isSubtype(v.type, this.ts.str)) {
      this.byHash(this.value(v, key.pos), likely, (i, next) => this.plainBranch(this.equals(v, this.string(likely[i]), key.pos), found[names.indexOf(likely[i])], next, key.pos), oneByOne);
      for (let i = 0; isAny && i < names.length; i++) if (this.start(found[i])) this.arm(j, each(names[i]));
      this.start(oneByOne);
    }
    let rest = v.type;
    for (const [i, name] of names.entries()) {
      if (isAny && names.length > 5) break;
      if (isNumber && String(Number(name)) !== name) continue;
      const wanted = isNumber ? this.number(Number(name)) : this.string(name), yes = found[i], no = this.target();
      rest = this.subtract(rest, wanted.type);
      this.plainBranch(rest.kind === TK.Never ? this.boolean(true) : this.equals(v, wanted, key.pos), yes, no, key.pos);
      if (this.start(yes)) this.arm(j, each(name));
      if (!this.start(no)) break;
    }
    if (!this.dead) this.arm(j, otherwise());
    return this.finish(j, null, want, key.pos);
  }

  private nameOfKey(key: Val): Val {
    if (this.p.asksJs(this.module) && this.module.src.startsWith("Symbol.", key.pos)) this.fail("unsupported", "A symbol is the key", key.pos);
    if (this.p.guest !== null && this.mayBeSymbol(key.type)) return this.callLib("$keyOfJs", [key, this.about("A symbol is the key", key.pos)], key.pos);
    return this.p.isUntyped && this.mayBeSymbol(key.type) ? this.callLib("$nameOfKey", [key], key.pos) : this.text(key);
  }

  protected propertiesOf(c: ClassInfo, isWritten: boolean = false): string[] {
    this.p.resolveClass(c);
    const all = c.fields.map(f => f.name).filter(name => !isReserved(name));
    for (let at: ClassInfo | null = c; at !== null; at = at.base) for (const name of at.members.keys()) if (name.startsWith("get ") || (isWritten && name.startsWith("set "))) all.push(name.slice(4));
    return [...new Set<string>(all)].filter(name => !this.isKept(c.type!, name));
  }

  /** The library goes by keys of the program, which do not get at this. */
  isKept(t: Type, name: string): boolean {
    if (name === ORDER || name === MORE || (isReserved(name) && !name.startsWith("@@"))) return true;
    const c = t.cls;
    if (c === null) return false;
    this.p.resolveClass(c);
    const f = c.field(name), accessor = ["get " + name, name].find(each => this.p.declarer(c, each) !== null) ?? "set " + name, owner = f?.owner ?? this.p.declarer(c, accessor);
    if (owner === null || owner.sym === null || owner.module!.isOrdinary) return false;
    const op = (f !== null ? f.decl : owner.members.get(accessor))?.op;
    return name.startsWith("$") || op === T.Private || op === T.Extends || t === this.p.big || c.sym?.name.startsWith("$Held") === true || (f !== null && this.p.usual !== null && this.isUnknownToJs(t, owner, name));
  }

  /** What JavaScript gives every list, text or other primitive of the kind */
  namesBuiltInto(shape: Type): string {
    if (this.isPrimitive(shape)) return membersOf(this.typeofName(shape)) ?? "";
    return shape.kind === TK.Typed || shape.kind === TK.Slice ? membersOf("$View") + " " + membersOf("Buffer") : membersOf("Array") + " raw index input groups indices";
  }

  /** What the type does not list may still be there. */
  protected mayBeHeir(obj: Val): boolean {
    const c = obj.type.kind === TK.Class ? obj.type.cls! : null;
    return c !== null && !obj.isExact && !c.isPlaced && c.sym !== null && c.decl !== null && this.p.guest === null && (!this.p.isUntyped || (this.p.closesClasses && !c.isMeta && (this.p.isOwnClass(c) || (!this.p.opensClasses && this.takesProperties(obj.type))))) && this.p.isExtended(c.decl);
  }

  /** What it has from JavaScript's own classes. Null if that is not listed */
  protected standardIn(c: ClassInfo | null): string | null {
    const all: string[] = [];
    for (let at = c; at !== null; at = at.base) {
      const name = (at.sym?.name ?? "").replace("$MapBelow", "Map").replace("$SetBelow", "Set"), names = at.module?.isUsual === true || (name.startsWith("$") && at.base !== null) ? "" : membersOf(name);
      if (names === null) return null;
      if (names !== "") all.push(names);
    }
    return all.join(" ");
  }

  private unlisted(c: ClassInfo, key: Val, obj: Val): Val {
    if (c.isTuple && !this.p.isUntyped && this.p.guest === null) return this.byName(key, ["length"], Want.Borrow, name => this.member(obj, name, null, key.pos), () => (this.callLib("$mustNotBeAmong", [this.text(key), this.textOf(this.namesBuiltInto(c.type!), key.pos)], key.pos), this.nothing(key.pos)));
    const isTyped = c.sym !== null && c.decl !== null && !this.p.isUntyped && this.p.guest === null, chain: ClassInfo[] = [];
    if (this.mayBeHeir(obj)) return this.asMade(obj, made => this.byKey(made, key, key.pos)!);
    for (let at: ClassInfo | null = c; at !== null; at = at.base) chain.push(at);
    const taken = this.standardIn(c);
    if (isTyped && (obj.isExact || c.type!.kind === TK.Struct || !this.p.isExtended(c.decl!)) && taken !== null) {
      const methods = [...new Set<string>(chain.filter(at => at.module?.isUsual === true).flatMap(at => [...at.members.keys()]))].filter(name => !name.includes(" "));
      const none = (): Val => (this.p.list(c), this.callLib("$mustNotBeAmong", [this.text(key), this.value(this.string(taken), key.pos)], key.pos), this.nothing(key.pos));
      return this.byName(key, methods, Want.Borrow, name => (this.module.isLib || this.p.declarer(c, name)!.members.get(name)!.b!.targs.length > 0 || name === "constructor" ? (c.base === null || this.mayBeSpelled(name) ? this.beyondFor(name, "a method as a value", key.pos) : this.trapped("a method as a value", key.pos)) : this.value(this.rvalue(this.member(obj, name, null, key.pos)), key.pos)), none);
    }
    if (this.mayHaveSide(obj)) return this.p.list(c), this.callLib("$beyondUnknown", [this.value(this.coerce(obj, this.ts.any), key.pos), this.value(this.coerce(key, this.ts.any), key.pos)], key.pos);
    let isOwn = this.p.isUntyped;
    for (let at: ClassInfo | null = c; at !== null; at = at.base) isOwn &&= at.module?.isUsual === true;
    if (c.sym !== null && !isOwn) return this.trapped("no such field", key.pos);
    this.p.list(c);
    if (!key.type.isNumber()) this.callLib("$mustNotBeInherited", [this.nameOfKey(key)], key.pos);
    return this.nothing(key.pos);
  }

  /** What is converted by code of the program is converted once. */
  plainKey(key: Val, of: Type | null = null): Val {
    const isPlain = (t: Type): boolean => t.kind === TK.Str || t.isNumber();
    if (this.module.isUsual && (!this.p.isUntyped || (of !== null && !this.isOpenRecord(of))) && this.p.guest === null && key.type.cls?.sym?.name === "Symbol" && key.type.cls!.module!.isLib) this.fail("erased", "A symbol that has no name is the key", key.pos);
    if (this.p.guest !== null && this.mayBeSymbol(key.type)) return this.settle(this.nameOfKey(key));
    return (key.type.kind === TK.Union ? key.type.members.every(isPlain) : isPlain(key.type)) ? key : this.settle(this.callLib(this.p.isUntyped && (of === null || this.isOpenRecord(of)) ? "$keyOf" : "$keyText", [key], key.pos));
  }

  isInRecord(error: Type, name: string): boolean {
    const c = error.cls!;
    return c.field(name) === null && !(c.sym!.name !== "Error" && this.p.declarer(c, "get " + name)?.sym?.name === c.sym!.name);
  }

  /** `obj[key]`, or null if this is not about such a thing */
  byKey(obj: Val, key: Val, pos: i32): Val | null {
    if (!this.module.seesMore && !(this.servesUsual && this.isRecord(obj.type))) return null;
    if (this.isRecord(obj.type)) return this.noteMissed(this.callMethod(obj, "$get", [this.plainKey(key, obj.type)], pos));
    const isEnum = obj.type.sym?.kind === SK.Enum, self = isEnum ? this.enumObject(obj.type.sym!, pos) : obj, shape = this.shapeOf(self.type);
    if ((shape.kind !== TK.Struct && shape.kind !== TK.Class) || (key.type.isSingleton() && !isEnum && (key.type.kind === TK.Str || shape.cls!.isTuple))) return null;
    const held = this.settle(this.lend(self)), at = this.settle(key);
    if (this.p.guest === null && shape.cls!.fields.some(f => f.isUntold && this.overlaps(key.type, this.ts.strLit(f.name)))) return this.value(this.temp(this.ts.any), pos);
    const isAdded = (name: string): boolean => this.p.opensClasses && this.takesProperties(shape) && this.isInRecord(shape, name);
    const methods = this.p.isUntyped && shape.cls!.module?.isUsual === true ? this.inherited(shape.cls!).split(",").map(name => name.slice(name.indexOf("*") + 1)).filter(name => name !== "" && !name.includes(" ") && (!isReserved(name) || (isOfSymbol(name) && this.mayBeSymbol(key.type)))) : this.p.isUntyped ? this.lentBy(shape) : [];
    return this.byName(at, [...this.propertiesOf(shape.cls!), ...methods], Want.Borrow, name => (isAdded(name) ? this.callMethod(held, "$addedBy", [at], pos) : this.member(held, name, null, pos)), () => (this.takesProperties(shape) && obj.isExact ? this.callMethod(held, "$addedBy", [this.plainKey(at)], pos) : this.addedOr(held, at, () => this.unlisted(shape.cls!, at, held))));
  }

  private addedOr(obj: Val, key: Val, rest: () => Val): Val {
    if (!this.hasMore(obj.type)) return rest();
    const yes = this.target(), no = this.target(), j = new Join(), name = this.plainKey(key);
    this.branchOnTruth(this.callLib("$hasAdded", [this.moreOf(obj), name], key.pos), yes, no);
    if (this.start(yes)) this.arm(j, this.callLib("$addedIn", [this.moreOf(obj), name], key.pos));
    if (this.start(no)) this.arm(j, this.value(this.coerce(rest(), this.ts.any), key.pos));
    return this.finish(j, null, Want.Borrow, key.pos);
  }

  private addByKey(obj: Val, key: Val, val: Val, isExact: boolean): Val {
    const c = this.shapeOf(obj.type).cls!;
    let isOwn = this.canGetMore(obj.type) && (c.sym === null || isExact || !this.p.isExtended(c.decl!)) && (this.module.isLib || !this.isAmong(key.type, c));
    for (let at: ClassInfo | null = c; at !== null && at.sym !== null; at = at.base) isOwn &&= at.module!.isUsual;
    this.doubtIfReplaced(c, key, val);
    if (this.p.isMixed && this.p.isOwnClass(c) && !this.isAmong(key.type, c) && this.p.staysTyped(obj.type) && this.p.opensUp(obj.type)) this.fail("type", obj.type.toString() + " meets unknown", key.pos);
    if (!isOwn) return this.trapped("no such field", key.pos);
    return this.addTo(obj, this.plainKey(key), val, c.sym === null ? "" : "," + this.inheritedNames(c).join() + ",", this.fn.name.startsWith("$copyMore"));
  }

  /** `replaced`: by what follows. `doubted`: perhaps. `count`: of the declared keys that come before, if others follow. `isFirst`: those are the keys of the source. */
  copyMore(into: Val, more: Val, dropped: string[], replaced: string[], doubted: string[], count: Val, isFirst: boolean): void {
    const pos = into.pos, c = this.shapeOf(into.type).cls!, list = (names: string[]): Val => this.textOf("\0" + names.join("\0") + "\0", pos);
    if (this.canGetMore(into.type) && this.p.extend(c, null)) this.fail("member", "This adds a property to a " + c.name, pos);
    this.callLib("$copyMore", [this.lend(into), more, list(dropped), list(replaced), list(doubted), count, this.value(this.boolean(isFirst), pos)], pos);
  }

  private isAmong(key: Type, c: ClassInfo): boolean {
    return (key.kind === TK.Union ? key.members.slice() : [key]).every(m => m.lit && c.field(m.str) !== null);
  }

  private setOrAdd(left: Node, list: Val, key: Val, val: Val): void {
    const outside = this.target(), after = this.target(), end = this.target(), before = this.target(), shape = this.shapeOf(list.type), pos = left.pos;
    this.isStoring = true;
    const place = this.itemOr(list, key, outside, pos, left);
    this.isStoring = false;
    this.put(place, val, false);
    this.jump(after, pos);
    this.start(outside);
    this.cur.cold = !left.has(MAY_GROW);
    if (this.maySink(left, shape, key)) {
      this.plainBranch(this.bin(B.Lt, this.rvalue(key), this.number(0), this.ts.bool, pos), before, end, pos);
      if (this.start(before)) this.sink(shape, key), this.jump(after, pos);
      this.start(end);
    }
    if (shape.room === 0) this.callMethod(list, left.has(MAY_GROW) ? "$set" : "$add", [key, val], pos);
    else this.put(this.element(list, key, pos), val, false);
    this.jump(after, pos);
    this.start(after);
  }

  /** Assigns to `obj[key]`, unless that is a place. */
  setByKey(left: Node, obj: Val, written: Val, reads: boolean, compute: (old: Val | null, expected: Type | null) => Val): Val | null {
    if (!this.module.seesMore) return null;
    const shape = this.shapeOf(obj.type), pos = left.pos, isRecord = this.isRecord(obj.type), key = isRecord ? this.plainKey(written, obj.type) : written;
    if (shape.kind === TK.Class) this.p.resolveClass(shape.cls!);
    const mayAdd = shape.kind === TK.Array && shape.room === 0 && !left.has(MAY_GROW) && !reads && this.module.isUsual && this.p.guest === null && !this.isErased && shape.elem!.kind !== TK.Any && this.ts.isCopy(shape.elem!) && this.mayStray(left) && !this.p.isFreezable(shape);
    const sinks = !reads && this.maySink(left, shape, key) && this.ts.isCopy(shape.elem!);
    if (isRecord || (shape.kind === TK.Array && (left.has(MAY_GROW) || mayAdd || sinks || (this.isUntyped && shape.elem!.kind === TK.Any) || (this.module.isUsual && this.tellsHoles(shape) && !reads && this.ts.isCopy(shape.elem!))))) {
      const lacksRoom = !isRecord && left.has(MAY_SKIP) && this.p.guest === null && !this.ts.isSubtype(this.ts.undef, shape.elem!);
      if (!isRecord && left.has(MAY_SKIP) && shape.elem!.kind === TK.Any && this.module.isUsual && this.p.guest === null && !this.p.isUntyped && this.p.words.has("%holes of " + nameOfList(left.a!))) this.fail("erased", "This may make a hole in a list of anything", pos);
      if (shape.kind === TK.Array && left.has(MAY_SINK) && shape.elem!.kind === TK.Any && this.module.isUsual && this.p.guest === null && !this.p.isUntyped) this.fail("erased", "This may give a list a property", pos);
      if (lacksRoom) this.failLater("unsupported", "This may make a hole", pos, this.teaches(() => this.p.hasHolesAt(this.keyOfList(left.a!, obj), this.ts.owned(shape))), false);
      const item = isRecord ? shape.cls!.targs[0] : shape.elem!, held = this.settle(this.lend(obj));
      const old = !reads ? null : isRecord ? this.byKey(held, key, pos) : this.orNothing(miss => this.itemOr(held, key, miss, pos), null, pos);
      this.expects(left, item);
      const val = this.settle(this.partFor(this.ts.owned(shape), 0, item, compute(old, item)));
      if (val.type.kind === TK.Never) return val;
      const kept = this.ts.isCopy(item) ? this.value(this.coerce(val, item), pos) : val;
      if (this.isUntyped && !isRecord && item.kind === TK.Any && (key.type.kind !== TK.Int || key.type.lo < 0) && this.mayHaveSide(held)) return this.callLib("$writeList", [held, this.asKey(key), kept], pos), this.ts.isCopy(val.type) && !val.bigLiteral && val.clo === null ? val : kept;
      if (mayAdd || sinks) this.setOrAdd(left, held, this.settle(key), kept);
      else this.callMethod(held, this.isUntyped && item.kind === TK.Any && !isRecord && key.type.kind !== TK.Int ? "$setKey" : "$set", [key, kept], pos);
      if (this.ts.isCopy(item)) return this.ts.isCopy(val.type) && !val.bigLiteral && val.clo === null ? val : kept;
      const stored = this.element(held, key, pos);
      return item.has(TK.Undef) ? stored : this.asOwner(pos, () => this.value(this.coerceHow(stored, this.ts.borrowed(item), How.Cast), pos));
    }
    if ((shape.kind !== TK.Struct && shape.kind !== TK.Class) || (key.type.isSingleton() && key.type.kind === TK.Str) || shape.cls!.field("$items") !== null) return null;
    if (shape.cls!.isTuple && key.type.isSingleton() && this.module.isOrdinary) return null;
    if (shape.cls!.isTuple && this.module.isOrdinary) this.p.useAsList(shape);
    if (shape.cls!.isTuple) this.fail("unsupported", "A tuple cannot be changed. Make it an array", pos);
    const asKept = (given: Val, types: Type[]): Val => this.settle(this.module.isUsual && this.p.guest === null && given.type.kind === TK.Array && this.isFresh(given) && !types.some(t => [t, ...t.members].some(m => this.shapeOf(m).kind === TK.Array)) ? this.value(this.coerce(given, this.ts.any), pos) : given);
    const once = (old: Val | null, types: Type[]): Val => {
      const expected = types.length > 0 ? this.ts.union(types) : null, before = this.onlyAHint;
      this.onlyAHint = this.p.guest === null && !this.isAmong(key.type, shape.cls!) ? expected : null;
      try {
        return asKept(compute(old, expected), types);
      } finally {
        this.onlyAHint = before;
      }
    };
    if (this.mayBeHeir(obj) && !this.isAmong(key.type, shape.cls!)) {
      const it = this.settle(obj), at = this.settle(key), all = this.candidates(obj.type, () => true).flatMap(t => t.cls!.fields.filter(f => !isReserved(f.name) && this.overlaps(key.type, this.ts.strLit(f.name))).map(f => f.type));
      const given = once(reads ? this.byKey(it, at, pos) : null, all);
      if (given.type.kind !== TK.Never) this.asMade(it, made => (this.setByKey(left, made, at, false, () => given), this.nothing(pos)));
      return given;
    }
    const held = this.settle(this.lend(obj)), names = this.propertiesOf(shape.cls!, this.p.guest === null && this.p.isOwnClass(shape.cls)).filter(name => shape.cls!.sym?.module.isLib !== true || shape.cls!.field(name)?.readonly === false || (!(this.takesProperties(shape) && this.p.opensClasses) && this.hasMember(shape, "set " + name)));
    const types = shape.cls!.fields.filter(f => names.includes(f.name) && this.overlaps(key.type, this.ts.strLit(f.name))).map(f => f.type);
    const val = once(reads ? this.byKey(held, key, pos) : null, types);
    if (val.type.kind === TK.Never) return val;
    const isKnown = this.p.guest === null && !this.isErased && (this.module.isUsual || this.fn.name === "$assignByKey");
    if (isKnown && key.type === this.ts.str && this.ts.nonNullish(val.type) === this.ts.str && types.some(t => !this.overlaps(this.ts.str, t))) this.takesTextAnywhere(shape, pos);
    if (val.type.kind === TK.Any && this.p.guest === null && !key.type.lit && this.p.isOwnClass(shape.cls)) this.p.passing.filled.add(shape.cls!);
    const fits = (name: string): boolean => !this.takesProperties(shape) || this.overlaps(val.type, shape.cls!.field(name)?.type ?? (name === "stack" ? this.ts.str : this.ts.any));
    const one = (name: string): Val => (this.isOnlyRead(held.type, name) ? this.callLib("$isReadonly", [], pos) : (this.setMember(held, name, val, pos), this.nothing(pos))), arm = this.module.isLib && this.p.guest === null && !this.p.isUntyped ? this.armNow || this.fn.arm || this.p.armFor(this.module, pos, shape) : "";
    this.byName(key, names, Want.Borrow, name => (!fits(name) ? this.beyondTypes("this cannot be assigned", pos) : arm !== "" ? this.inArm(arm + "." + name, pos, () => this.orTrap(() => one(name), pos)) : this.p.isUntyped ? this.orTrap(() => one(name), pos) : one(name)), () => (this.takesProperties(shape) && obj.isExact ? this.addTo(held, this.plainKey(key), val) : this.mayHaveSide(held) ? this.setAside(held, key, val) : this.addByKey(held, key, val, obj.isExact)));
    return val;
  }

  takesTextAnywhere(shape: Type, pos: i32): void {
    if (shape.cls!.sym !== null && shape.cls!.module!.isUsual) this.ts.guesses!.isSuspect = this.ts.guesses!.liesPlainly = this.ts.guesses!.isUnreliable = true;
    else if (shape.cls!.sym !== null) return;
    else if (!this.p.isUntyped) this.ts.guesses!.goesBeyondTypes = this.ts.guesses!.mustOpenObjects = true;
    else if (this.p.giveUpShape(shape)) this.failLater("type", "Text may get into any of these", pos, true);
  }

  isOnlyRead(t: Type, name: string): boolean {
    const c = this.shapeOf(t).cls;
    return this.p.isUntyped && this.p.isOwnClass(c) && c!.field(name) === null && this.p.declarer(c!, "get " + name) !== null && !this.hasMember(t, "set " + name);
  }

  /** Something may have been put on it where it was `any`. */
  mustHaveNoSide(val: Val): void {
    const cell = val.type.isView() ? this.value(this.temp(this.ts.owned(val.type)), val.pos) : val;
    if (this.isUntyped && this.mayHaveSide(cell) && this.candidates(this.ts.any, t => t.cls === cell.type.cls).length > 0) this.fail("erased", "The type does not tell all that this has", val.pos);
  }

  /** One object may get a function in place of a method, which takes classes that are open. */
  private doubtIfReplaced(c: ClassInfo | null, key: Val, val: Val): void {
    if (this.p.guest !== null || !this.p.closesClasses || !this.p.isOwnClass(c) || c!.isMeta || c!.decl === null) return;
    const isCode = this.isCode(val), names = isCode || val.type.kind === TK.Any ? this.inherited(c!).split(",").filter(each => !each.includes(" ") && each !== "").map(each => each.slice(each.indexOf("*") + 1)).filter(name => this.overlaps(key.type, this.ts.strLit(name))) : [];
    const isMeant = names.some(name => (key.type.kind !== TK.Any && key.type !== this.ts.str) || this.mayBeSpelled(name)), isOffered = names.some(name => this.p.words.has("%code for " + name) || this.p.words.has("unset " + name));
    this.p.passing.storesCode ||= (isCode && isMeant) || (isOffered && this.module.isUsual);
    this.p.passing.offersCode ||= isOffered;
    if (isMeant || isOffered) this.p.passing.replaces ??= new Diag("closed", "This may replace a method", this.module, key.pos, []);
  }

  private setAside(obj: Val, key: Val, val: Val): Val {
    this.doubtIfReplaced(this.shapeOf(obj.type).cls, key, val);
    const c = this.shapeOf(obj.type).cls!, pos = key.pos, methods = c.module?.isUsual === true ? this.inheritedNames(c) : [];
    if (methods.length > 0 && this.p.words.has("%replaces by key")) this.p.asksTooMuch(0, this.module, pos);
    return this.byName(key, methods, Want.Borrow, () => this.beyondTypes("this cannot be assigned", pos), () => this.callLib("$setBeyond", [obj, key, val].map(each => this.value(this.coerce(each, this.ts.any), pos)), pos));
  }

  /** `key in obj`, likewise */
  hasByKey(key: Val, obj: Val, isOwn: boolean, pos: i32): Val | null {
    if (!this.module.seesMore) return null;
    if (this.isRecord(obj.type)) return this.callMethod(obj, !isOwn ? "$has" : this.hasMember(obj.type, "$owns") ? "$owns" : "$hasOwn", [this.plainKey(key, obj.type)], pos);
    if (obj.clo === null && obj.type.kind === TK.Static && obj.type.sym?.kind === SK.Class && !isOwn && this.p.guest === null) {
      const names = ["length", "name", "prototype", "apply", "bind", "call", ...INHERITED];
      let at: ClassInfo | null = this.p.staticsOf(obj.type.sym!);
      for (; at !== null && at.module!.isUsual; at = at.base) names.push(...at.decl!.list.filter(m => m.kind === K.Member && m.has(F.Static) && !m.has(F.Declare | F.Computed) && m.b?.has(F.Declare) !== true && !m.a!.str.startsWith("#")).map(m => m.a!.str));
      const rest = (): Val => this.callLib("$isNoStatic", [key], pos);
      return at !== null ? null : this.byName((key = this.settle(key)), [...new Set<string>(names)], Want.Borrow, () => this.value(this.boolean(true), pos), rest);
    }
    const self = obj.type.sym?.kind === SK.Enum ? this.enumObject(obj.type.sym!, pos) : obj, c = this.shapeOf(self.type).cls;
    if (c !== null && this.p.hasMore(c)) this.fail("unsupported", "Not all properties of a " + c.name + " are known", pos);
    if (c !== null && c.sym !== null && (this.kindOf(self) === Kind.Error ? !isOwn : !c.module!.isLib) && (self.isExact || !this.p.isExtended(c.decl!))) {
      const inherited = [...this.inheritedNames(c), ...INHERITED].filter(name => !isOwn && name !== "");
      const replaced = c.fields.filter(f => isOwn && this.p.guest === null && hidesMethod(f.name)).map(f => f.name.slice(4)), held = replaced.length > 0 ? this.settle(this.lend(self)) : self;
      const isSet = (name: string): Val => this.perMember(this.fieldOf(held, c.field("own " + name)!, pos), Want.Borrow, m => this.value(this.boolean(m.type.kind === TK.Fn), pos));
      return this.byName((key = this.settle(key)), [...this.namesIn(c), ...inherited, ...replaced], Want.Borrow, name => (replaced.includes(name) ? isSet(name) : (this.touchTags(held, name), this.value(this.boolean(true), pos))), () => this.hasAdded(held, key));
    }
    if (c === null || c.sym !== null || c.isTuple || this.shapeOf(self.type).kind !== TK.Struct) return null;
    const names = [...this.namesIn(c), ...INHERITED.filter(() => !isOwn)], held = this.settle(this.lend(self));
    const has = (name: string): Val => (c.field(name)?.optional === true ? this.isPresent(held, name, pos) : this.value(this.boolean(true), pos));
    return this.byName((key = this.settle(key)), names, Want.Borrow, has, () => this.hasAdded(held, key));
  }

  private hasAdded(obj: Val, key: Val): Val {
    return this.hasMore(obj.type) ? this.callLib("$hasAdded", [this.moreOf(obj), key], key.pos) : this.value(this.boolean(false), key.pos);
  }

  enumObject(s: Sym, pos: i32): Val {
    if (!s.module.isLib && !s.module.isForeign && this.module.origin === null) this.touchDeclaration(s.node, s.name, false, pos);
    const e = this.p.enumOf(s), names: string[] = [], parts: Var[] = [];
    const put = (name: string, v: Var): void => {
      const at = names.indexOf(name);
      if (at >= 0) parts[at] = v;
      else names.push(name), parts.push(v);
    };
    for (const m of s.node.list) {
      put(m.str, this.singleton(this.p.enumMember(s, m.str)!));
      if (e.values.has(m.str)) put(String(e.values.get(m.str)!), this.string(m.str));
    }
    const type = this.p.shape(names, parts.map(v => v.type), false);
    this.p.noteWritten(type.cls!, names, this.module, pos);
    if (type.cls!.field(ORDER) !== null) this.fail("unsupported", "An object type has the same names as this enum", pos);
    return this.blank(type, pos);
  }

  /** What is declared to hold anything is an object of JavaScript. */
  private literalOfJs(n: Node): Val {
    const f = n.list.at(0)?.a?.str === "()" ? n.list[0].b : null, made = this.settle(f === null ? this.callLib("$newObject", [], n.pos) : this.value(this.coerce(this.expr(f, this.ts.any, Want.Own), this.ts.any), n.pos));
    for (const p of n.list.slice(f === null ? 0 : 1)) {
      if (isAccessor(p) || (p.a!.str === "__proto__" && !p.has(F.Computed))) this.fail("unsupported", "This is for JavaScript", p.pos);
      if (p.kind === K.Spread) this.callLib(p.has(WAS_ASSIGNED) ? "$assignInto" : "$spreadInto", [made, this.expr(p.a!, null, Want.Borrow)], p.pos);
      else if (!p.has(F.Computed) && f === null && !isIndex(this.propName(p))) this.defineForeign(made, this.propName(p), this.expr(p.b!, this.ts.any, Want.Own), this.ts.any);
      else this.dynamic("define", [made, p.has(F.Computed) ? this.settle(this.expr(p.a!, null, Want.Borrow)) : this.textOf(this.propName(p), p.pos), this.expr(p.b!, this.ts.any, Want.Own)], p.pos);
    }
    return made;
  }

  private openLiteral(n: Node, type: Type): Val {
    const any = (e: Node): Val => this.settle(this.value(this.coerce(this.expr(e, this.ts.any, Want.Own), this.ts.any), e.pos)), first = n.list.at(0)?.kind === K.Spread ? any(n.list[0].a!) : null;
    const keys = n.list.map(p => (p.kind === K.Prop && !p.has(F.Computed) && !isAccessor(p) && !isBare(p) && (p.a!.kind === K.Ident || !p.a!.str.startsWith("@@")) && this.p.atomOf(p.a!.str, false) > 0 ? p.a!.str : ""));
    const site = keys.length > 0 && keys.length <= 32 && !keys.includes("") && new Set<string>(keys).size === keys.length ? this.p.literalWith(keys.join("\0")) : -1;
    if (site >= 0) {
      const values = n.list.map(p => any(p.b!)), number = (i: int): Val => this.value(this.number(i), n.pos), whole = this.settle(this.createWith(type.cls!, [number(keys.length)], n.pos));
      this.callMethod(whole, "$become", [number(site), this.textOf(keys.join("\0"), n.pos)], n.pos);
      for (const [i, it] of values.entries()) this.callMethod(whole, "$begin", [number(i), it], n.pos);
      return whole;
    }
    const room = first === null ? this.value(this.number(n.list.length === 0 ? 4 : Math.min(n.list.length, 64)), n.pos) : this.callLib("$roomFor", [first, this.value(this.number(n.list.length - 1), n.pos)], n.pos);
    const made = this.settle(this.createWith(type.cls!, [room], n.pos));
    for (const p of n.list) {
      if (p.kind === K.Spread) {
        const from = p === n.list[0] ? first! : any(p.a!);
        this.callMethod(made, p.has(WAS_ASSIGNED) ? "$takeIn" : "$spread", [from], p.pos);
        continue;
      }
      const runs = isAccessor(p), written = p.a!.kind === K.Num ? String(p.a!.num) : p.a!.str, gets = p.has(F.Getter) || (runs && !p.has(F.Setter) && written.startsWith("get "));
      const name = runs && !p.has(F.Getter | F.Setter) ? written.slice(4) : written, way = !p.has(F.Computed) && p.a!.kind === K.Ident && isOfSymbol(name) ? "Symbol" : "";
      const found = p.has(F.Computed) ? this.settle(this.expr(p.a!, null, Want.Borrow)) : this.textOf(name, p.pos), it = any(p.b!), key = p.has(F.Computed) ? this.plainKey(found) : found;
      if (p.has(F.Computed) && isNameless(p.b!)) this.callLib("$$calledBy", [it, key, this.textOf(!runs ? "" : gets ? "get " : "set ", p.pos)], p.pos);
      if (isBare(p) && !p.has(F.Shorthand | F.Method)) this.callMethod(made, "$inherit", [it], p.pos);
      else if (runs) this.callMethod(made, "$defineAccessor" + way, gets ? [key, it, this.nothing(p.pos)] : [key, this.nothing(p.pos), it], p.pos);
      else this.callMethod(made, "$define" + way, [key, it], p.pos);
    }
    return made;
  }

  recordLiteral(n: Node, type: Type): Val {
    if (this.isOfJs(type.cls!.targs[0])) return this.literalOfJs(n);
    if (this.isOpenRecord(type)) return this.openLiteral(n, type);
    const made = this.createWith(type.cls!, [], n.pos), item = type.cls!.targs[0];
    for (const p of n.list) {
      if (p.kind === K.Spread) {
        this.callMethod(made, "$assign", [this.laxly(p.a!, null, Want.Borrow, Lack.Look)], p.pos);
        continue;
      }
      if (isAccessor(p)) this.fail("unsupported", "An accessor needs a class", p.pos);
      if (p.a!.kind === K.Ident && isOfSymbol(p.a!.str)) this.fail("unsupported", "This key is not supported", p.pos);
      if (isBare(p)) {
        this.callMethod(made, "$makeBare", [], p.pos);
        continue;
      }
      this.mustHaveName(p);
      const key = p.has(F.Computed) ? this.settle(this.keyNamed(p.a!)) : this.textOf(p.a!.kind === K.Num ? String(p.a!.num) : p.a!.str, p.pos);
      const part = this.settle(this.partFor(type, 0, item, this.orUnseenPart(p.b!, this.laxly(p.b!, item, Want.Own), item, false)));
      this.fillsLiteral = true;
      this.callMethod(made, "$set", [this.plainKey(key, type), part], p.pos);
      this.fillsLiteral = false;
    }
    return made;
  }

  /** What is left of `whole` without these properties */
  restOf(whole: Val, taken: Val[], pos: i32): Val {
    if (this.isRecord(whole.type)) return this.putAway(this.callMethod(whole, "$without", taken, pos), null);
    if (whole.type.kind === TK.Any) return this.callLib("$restOfAny", [whole, ...taken], pos);
    if (whole.type.kind === TK.Union) return this.perMember(whole, Want.Own, m => this.restOf(m, taken, pos));
    const shape = this.shapeOf(whole.type), c = shape.cls;
    const isOpen = shape.kind !== TK.Struct || c!.sym !== null || !taken.every(key => key.type.lit);
    if (isOpen && this.p.guest === null) return this.callLib("$restOfAny", [this.value(this.coerce(whole, this.ts.any), pos), ...taken], pos);
    if (isOpen) this.fail("unsupported", "The type does not tell what the rest is", pos);
    if (c!.fields.some(f => isOfSymbol(f.name))) this.fail("unsupported", "This would copy a member whose key is a symbol", pos);
    const names = this.namesIn(c!).filter(name => !taken.some(key => key.type.str === name)), fields = names.map(name => c!.field(name)!);
    const type = this.p.shape(names, fields.map(f => f.type), false, fields.map(f => f.optional)), order = c!.field(ORDER), varies = order !== null || fields.some(f => f.optional);
    if (this.hasMore(shape) && this.isRecord(this.p.meantFor(type))) this.fail("unsupported", "The type does not tell what the rest is", pos);
    if (!varies && this.isRecord(this.p.meantFor(type))) return this.putAway(this.recordFrom(this.p.meantFor(type), names, names.map(name => this.viewOf(this.member(whole, name, null, pos))), pos), null);
    const made = this.blank(type, pos);
    for (const each of varies ? [c!, type.cls!] : []) this.p.needsOrder(each);
    if (varies && (order === null || type.cls!.field(ORDER) === null)) this.lacksOrder(c!, pos);
    this.p.noteWritten(type.cls!, names.slice(), this.module, pos);
    const all = this.textOf(this.p.codesOf(names), pos), keys = (): Val => (order === null ? all : this.callLib("$keysAmong", [this.fieldOf(whole, order, pos), all], pos));
    for (const f of type.cls!.fields) this.store(this.fieldPlace(this.varPlace(made.v!), f), this.coerce(f.name === ORDER ? keys() : f.name === MORE ? this.nothing(pos) : this.viewOf(this.member(whole, f.name, null, pos)), f.type), true, pos);
    if (this.hasMore(shape)) this.copyMore(made, this.moreOf(whole), taken.map(key => key.type.str), [], [], this.value(this.number(-1), pos), false);
    return this.putAway(made, null);
  }

  /** JavaScript would have both refer to it. */
  private viewOf(val: Val): Val {
    return this.value(this.rvalue(val), val.pos);
  }

  // ── what the library asks about types ──

  isOfJs(t: Type): boolean {
    return this.p.guest !== null && (t.kind === TK.Any || this.isForeign(t) || (t.kind === TK.Class && this.typeofName(t) !== "object"));
  }

  private kindOf(val: Val): Kind {
    return val.clo !== null ? Kind.Function : this.kindOfType(val.type, val.pos);
  }

  private kindOfType(type: Type, pos: i32): Kind {
    if (this.isOfJs(type)) return Kind.Foreign;
    if (type.kind === TK.Fn || (type.cls?.sym?.name.startsWith("$Held") === true && type.cls!.module!.isLib)) return Kind.Function;
    if (type.kind === TK.Static) return type.sym!.kind === SK.Class ? Kind.Class : Kind.Object;
    if (type.cls?.isMeta === true && !this.p.isUntyped) return Kind.Class;
    const t = this.shapeOf(type), c = t.cls;
    if (t.kind === TK.Any && this.p.isUntyped) return Kind.Open;
    if (t.kind <= TK.Any || (this.typeofName(t) !== "object" && c?.field("()") == null)) return Kind.Primitive;
    if (c?.field("$items") != null) return this.shapeOf(c!.field("$items")!.type).kind === TK.Array ? Kind.List : Kind.Typed;
    if (t.elem === null && c === null) return Kind.Open;
    if (t.elem !== null || c!.isTuple) return t.elem !== null && t.name !== "" ? Kind.Typed : Kind.List;
    if (this.p.isFunctionLike(c)) this.fail("unsupported", "This does not apply to " + t.toString(), pos);
    if (c!.sym === null) return Kind.Object;
    if (c!.extendsClass(this.p.classOf(this.p.lib("Error"), []).cls!)) return Kind.Error;
    if (!c!.module!.isLib) return Kind.Instance;
    return c!.sym!.name === "Map" ? Kind.Map : c!.sym!.name === "Set" ? Kind.Set : this.isRecord(t) ? Kind.Record : Kind.OfLibrary;
  }

  nameOf(val: Val): string {
    if (val.clo !== null) return nameOfFunction(val.clo.proto.node);
    const t = this.shapeOf(val.type);
    const own = t.sym ?? t.cls?.sym ?? null;
    if (own?.kind === SK.Class && !own!.module.isLib) return nameOfClass(own!.node);
    return t.sym?.name ?? (t.elem !== null ? t.name : this.kindOf(val) === Kind.Typed ? t.cls!.sym!.name.replace("$", "") : (t.cls?.sym?.name ?? ""));
  }

  /** What an instance inherits, as `name`, `get name`, `set name` or `both name` */
  private inheritedNames(c: ClassInfo): string[] {
    return this.inherited(c).split(",").filter(each => each !== "").map(each => each.slice(Math.max(each.indexOf(" "), each.indexOf("*")) + 1));
  }

  private inherited(c: ClassInfo, isShown: boolean = false): string {
    const all: string[] = [], seen = new Set<string>(c.fields.map(f => f.name));
    for (const name of isShown ? this.withBound(c, c.fields.map(f => f.name).filter(each => !isReserved(each) && c.field(each)!.owner.module?.isLib !== true)) : []) if (hidesMethod(name)) seen.add(name.slice(4));
    for (let at: ClassInfo | null = c; at !== null && !at.module!.isLib; at = at.base) {
      const isSymbol = (m: Node): boolean => m.kind === K.Member && memberName(m).startsWith("@@");
      for (const m of [...at.decl!.list.filter(each => !isSymbol(each)), ...at.decl!.list.filter(isSymbol)]) {
        const name = m.kind === K.Member ? memberName(m) : "#";
        if (!m.has(F.Method | F.Getter | F.Setter) || m.has(F.Static | F.Ctor | F.Abstract) || m.b?.has(F.Declare) === true || name.startsWith("#") || seen.has(name)) continue;
        seen.add(name);
        const gets = at.members.has("get " + name), sets = at.members.has("set " + name);
        all.push((gets && sets ? "both " : gets ? "get " : sets ? "set " : (m.has(F.Async) ? "Async" : "") + (m.has(F.Star) ? "Generator" : "") + (m.has(F.Async | F.Star) ? "*" : "")) + name);
      }
    }
    return all.join();
  }

  protected closuresOf(f: Type, matters: Own<(t: Type) => boolean>): ClassInfo[] {
    return f.kind === TK.Fn ? this.candidates(f, matters).map(t => t.cls!) : [];
  }

  private candidates(t: Type, matters: Own<(t: Type) => boolean>): Type[] {
    const p = this.p, whole = this.fn.anchor ?? this.fn, kinds = p.kindsOf(t), seen = kinds.found.length, all = kinds.deepestFirst.map(c => c.type!).filter(each => matters(each));
    if (whole.build === null) return all;
    if (t.kind !== TK.Class && t.kind !== TK.Fn && p.guest !== null) this.looksAtClasses();
    if (!p.glances.has(whole)) p.glances.set(whole, []);
    p.glances.get(whole)!.push(new Glance(t, matters, seen));
    return all;
  }

  /** For a name of which only the type checker believes that it knows what it holds */
  saidToBe(name: Node, loop: Node): Type | null {
    const said = this.p.hints?.takenFor(this.module, name) ?? "";
    if (said === "string") return this.ts.str;
    if (said === "number") return leadToIndexes(loop).has(name.str) ? this.ts.i32 : this.ts.f64;
    if (said.endsWith(")[]")) return this.p.isUntyped ? this.p.placed(this.ts.array(this.ts.any)) : null;
    return !TYPED.includes(said) ? null : (this.candidates(this.ts.any, t => this.isTypedList(t) && (t.cls!.isPlaced ? this.shapeOf(t).name === said : t.cls!.sym?.name === "$" + said)).at(0) ?? null);
  }

  classSaidOf(n: Node): Type | null {
    const said = (this.p.hints?.takenFor(this.module, n) ?? "").replace("(undefined)|", "").replace("(null)|", ""), name = said.slice(said.startsWith("(") ? 1 : 0).split("<")[0].replace(")", "");
    if (said === "" || said.includes("|") || this.p.opensClasses) return null;
    return namedAbove(this.candidates(this.ts.any, t => namedAbove(t.cls, name) !== null).at(0)?.cls ?? null, name)?.type ?? null;
  }

  isLikelyField(obj: Val, name: string): boolean {
    const c = obj.type.kind === TK.Any ? (obj.likely?.cls ?? null) : null;
    if (c === null || c.field(name) === null || this.p.isOverridden(name)) return false;
    return this.candidates(c.type!, t => ["get " + name, "set " + name, name, "$traps", "$staysOpen"].some(way => this.p.declarer(t.cls!, way) !== null)).length === 0;
  }

  /** No other instance of its class extends `above`. */
  isAlone(below: Type, above: Type): boolean {
    return this.candidates(above, t => hasOtherAbove(t.cls, below.cls!)).length === 0;
  }

  protected armNow = "";

  /** JavaScript would throw, or go where types cannot follow. */
  orTrap(make: () => Val, pos: i32): Val {
    return this.orElse(make, why => (why.includes(" has no field '") || why.includes("' belongs to ") || why.endsWith("not a function") ? this.trapped(why, pos) : this.beyondTypes(why, pos)), false);
  }

  /** `isAll`: also if a function of the program does not take what it gets */
  orElse(make: () => Val, otherwise: (why: string) => Val, isAll: boolean): Val {
    const { cur, dead, env, effects, scope, handler, p, fillsLiteral, isOdd } = this, blocks = this.fn.blocks.length, before = cur.ins.length, cleanups = scope.cleanups.length, blamed = p.blamed.length, goBack = this.progress();
    this.env = env.clone();
    if (p.isUntyped) this.shared().tentative++;
    try {
      return make();
    } catch (e) {
      if (!(e instanceof Failure) || (this.ts.guesses?.hasNewBearers === true && (p.guest !== null || (p.isUntyped && this.ts.guesses!.stage !== Stage.Look)))) throw e;
      const mayPass = p.isMixed && p.blamed.slice(blamed).flatMap(t => p.outlinesIn(t)).some(each => !this.ts.guesses!.shared.has(each));
      if (p.isUntyped ? (!isAll && e.diag.fn?.module.isUsual === true) || (p.isMixed && (mayPass ? ["copy", "move-from-view", this.module.isUsual ? "view-escapes" : ""] : this.module.isUsual && !e.diag.message.startsWith("Lasting<") ? ["copy", "move-from-view"] : []).includes(e.diag.code)) : !["type", "member", "arity", "const", p.guest === null ? "private" : ""].includes(e.diag.code) || p.blamed.length > blamed || (e.diag.fn?.module.isUsual === true && p.guest === null && p.holdsAnything(this.armNow))) throw e;
      [this.cur, this.dead, this.env, this.effects, this.scope, this.handler] = [cur, dead, env, effects, scope, handler];
      cur.ins.length = before;
      this.fn.blocks.length = blocks;
      scope.cleanups.length = cleanups;
      [this.fillsLiteral, this.isOdd] = [fillsLiteral, isOdd];
      goBack();
      return otherwise((e.diag.code === "shut" && this.module.isUsual && !p.opensClasses && p.guest === null ? SHUT : "") + e.diag.message);
    } finally {
      if (p.isUntyped) this.shared().tentative--;
    }
  }

  protected inArm(arm: string, pos: i32, lower: () => Val): Val {
    if (this.ts.guesses!.unmet.has(arm)) return this.beyondTypes("this does not apply to such a value", pos, arm);
    if (this.p.isUntyped) return this.orTrap(lower, pos);
    const outer = this.armNow, { cur, dead, env, effects, scope, handler } = this, blocks = this.fn.blocks.length, before = cur.ins.length, cleanups = scope.cleanups.length;
    this.armNow = arm;
    this.env = env.clone();
    try {
      return lower();
    } catch (e) {
      if (!(e instanceof Failure)) throw e;
      e.diag.arm ||= arm;
      if (this.ts.guesses!.stage !== Stage.Look || this.fn.build === null || this.p.guest !== null || !isAbsurd(e.diag)) throw e;
      [this.cur, this.dead, this.env, this.effects, this.scope, this.handler] = [cur, dead, env, effects, scope, handler];
      cur.ins.length = before;
      this.fn.blocks.length = blocks;
      scope.cleanups.length = cleanups;
      this.forgetExpression();
      e.diag.fn ??= this.fn;
      if (this.fn.diag === null) this.fn.diag = e.diag;
      else this.p.besides.push(e.diag);
      return this.trapped("this does not apply to such a value", pos);
    } finally {
      this.armNow = outer;
    }
  }

  /** Runs `each` on `val` as what it has been made as. */
  asHeirOf(val: Val, decl: Node, complaint: string): Val {
    const isHeir = (t: Type): boolean => {
      for (let c = this.shapeOf(t).cls; c !== null; c = c.base) if (c.decl === decl) return true;
      return false;
    };
    if ((val.type.kind === TK.Union ? val.type.members.slice() : [val.type]).every(t => t.isNullish() || t.kind === TK.Never || isHeir(t))) return val;
    const refused = (): Val => this.callLib("$lacksPrivate", [this.value(this.string(complaint), val.pos)], val.pos);
    return this.asMade(this.settle(val), made => (isHeir(made.type) ? made : refused()), isHeir, refused);
  }

  asMade(val: Val, each: (made: Val) => Val, matters: Own<(t: Type) => boolean> = () => true, rest: (() => Val) | null = null, purpose: string = ""): Val {
    const ts = this.ts, t = val.type;
    if (t.kind === TK.Never) return this.trapped("there is no such value", val.pos);
    if (val.clo !== null || this.isOfJs(t)) return each(val);
    if (this.shapeOf(t).kind === TK.Union) return this.perMember(t.kind === TK.Union ? val : this.at(this.aggregate(val), val.pos), Want.Auto, m => this.asMade(m, each));
    const isOpen = t.kind === TK.Any || t.kind === TK.Iface || (t.kind === TK.Class && t.cls!.decl !== null && this.p.isExtended(t.cls!.decl!));
    if (!isOpen) return each(val);
    const v = this.rvalue(val), j = new Join(), before = this.cuts.length;
    const plain = (t.kind === TK.Any ? [ts.str, ts.f64, ts.bool, ts.undef, ts.nul] : []).filter(each => matters(each)), all = [...plain, ...this.candidates(t, matters)], isLikely = (as: Type): boolean => this.p.isUntyped && (this.isRecord(as) || as.cls?.targs.at(0)?.cls?.sym?.name === "$Open");
    for (const as of [...all.filter(isLikely), ...all.filter(each => !isLikely(each))]) {
      const yes = this.target(), no = this.target();
      this.plainBranch(this.test(v, as, val.pos), yes, no, val.pos);
      if (this.start(yes)) {
        const made = this.value(this.convert(v, as, How.Proven, val.pos), val.pos);
        made.isExact = true;
        this.arm(j, (t.kind === TK.Any || t.cls?.sym?.name === "$HeldCode") && this.p.guest === null && ts.guesses !== null ? this.inArm(this.p.isUntyped ? "" : this.p.armFor(this.module, val.pos, as, purpose), val.pos, () => each(made)) : each(made));
      }
      if (!this.start(no)) break;
    }
    if (!this.dead && rest !== null) this.arm(j, rest());
    if (!this.dead) this.trapped("what this is cannot be told", val.pos);
    if (t.kind === TK.Any && this.module.isUsual && this.p.guest === null && this.armNow + this.fn.arm === "") for (const cut of this.cuts.slice(before)) if (j.arms.length === 0 && !cut.name.startsWith(BEYOND) && !cut.name.startsWith(SHUT)) cut.name = BEYOND + "nothing that this may be can do that";
    return this.finish(j, null, Want.Auto, val.pos);
  }

  private asOr(val: Val, as: Type, each: (made: Val) => Val, otherwise: () => Val): Val {
    const v = this.rvalue(val), j = new Join(), yes = this.target(), no = this.target();
    this.plainBranch(this.test(v, as, val.pos), yes, no, val.pos);
    this.start(yes);
    this.arm(j, this.inArm("", val.pos, () => each(this.value(this.convert(v, as, How.Proven, val.pos), val.pos))));
    this.start(no);
    this.arm(j, otherwise());
    return this.finish(j, null, Want.Auto, val.pos);
  }

  private answersTo(t: Type, words: string[]): boolean {
    const kind = this.kindOfType(t, 0), c = this.methodsOf(t), shape = this.shapeOf(t);
    if (kind === Kind.Primitive || words.includes(KINDS[kind]) || (kind !== Kind.Function && kind !== Kind.Error && !this.takesSides(t) && !this.isRecord(t))) return true;
    for (let at = shape.cls; at !== null; at = at.base) if (at.module?.isLib === true && words.includes(at.sym?.name ?? "")) return true;
    if ((words.includes("Iterable") && this.canBeGoneThrough(shape)) || (words.includes("Promise") && this.promiseIn(t) !== null)) return true;
    return words.some(word => this.hasMember(t, word) || (c !== null && (this.p.declarer(c, word) !== null || this.moreFor(c, word) !== null)) || (this.hasMore(t) && this.mayBeAdded(t, word)));
  }

  private canBeGoneThrough(shape: Type): boolean {
    return (this.isOfJs(shape) && this.typeofName(shape) === "object") || shape.elem !== null || shape.cls?.isTuple === true || ["$items", "$iter", "$next", "@@iterator"].some(it => this.hasMember(shape, it));
  }

  byKindOfList(val: Val, wanted: Type, mayLack: boolean, each: (made: Val) => Val): Val {
    const v = this.rvalue(val), j = new Join(), others = this.p.isMixed ? [this.p.placed(this.ts.array(this.ts.any), true)] : [wanted, ...this.candidates(val.type, t => !this.ts.isSubtype(t, wanted) && this.p.mayPassFor(t, wanted, 0))];
    for (const as of [...others, ...(mayLack ? [this.ts.union2(this.ts.undef, this.ts.nul)] : [])]) {
      const yes = this.target(), no = this.target();
      this.plainBranch(this.test(v, as, val.pos), yes, no, val.pos);
      if (this.start(yes)) {
        const made = this.value(this.convert(v, as, How.Proven, val.pos), val.pos);
        this.arm(j, as === others[0] ? each(made) : as.isNullish() ? this.orTrap(() => this.perMember(made, Want.Auto, each), val.pos) : this.inArm("+" + this.p.armFor(this.module, val.pos, as), val.pos, () => each(made)));
      }
      this.start(no);
    }
    const other = this.value(v, val.pos);
    other.staysOpen = true;
    if (this.p.mixesOpen) this.arm(j, each(other));
    else this.trapped("not a " + wanted.toString(), val.pos);
    return this.finish(j, null, Want.Auto, val.pos);
  }

  byWhatItIs(val: Val, each: (made: Val) => Val): Val {
    return this.asMade(val, each);
  }

  canBeSeen(t: Type): boolean {
    return this.p.guest !== null && this.p.guest.border.faces.inside(t) !== null;
  }

  private skipsSymbols(): boolean {
    for (let f: Fn | null = this.fn; f !== null && f.module.isLib; f = f.from) if (f.module.path.endsWith("/json.ts") || ["keys", "values", "entries"].some(name => f!.name.endsWith(name))) return true;
    return false;
  }

  /** With the methods that constructors make properties of, each behind the fields of its class */
  private withBound(c: ClassInfo, names: string[]): string[] {
    if (this.p.guest !== null || !c.fields.some(f => hidesMethod(f.name)) || names.some(isIndex)) return names.slice();
    const all: string[] = [], chain: ClassInfo[] = [];
    for (let at: ClassInfo | null = c; at !== null && !at.module!.isLib; at = at.base) chain.unshift(at);
    for (const at of chain) {
      all.push(...names.filter(name => c.field(name)!.owner === at));
      for (const s of at.members.get("constructor")?.b?.a?.list ?? []) {
        const e = s.kind === K.Expr ? s.a! : s, to = e.kind === K.Assign && e.op === T.Assign && e.a!.kind === K.Dot && e.a!.a!.kind === K.This ? "own " + e.a!.str : "";
        if (c.field(to) !== null && !all.includes(to)) all.push(to);
        else if (to === "" && !(e.kind === K.Call && e.a!.kind === K.Super)) break;
      }
    }
    return all.filter(name => !hidesMethod(name)).length === names.length ? all : names.slice();
  }

  /** All of them, or the one that `code` stands for */
  eachField(given: Val, code: Val | null, visit: (name: string, value: Val) => void, isUnseen: boolean = false): Val {
    const pos = given.pos, obj = this.settle(this.lend(given.type.kind === TK.Static ? this.enumObject(given.type.sym!, pos) : given)), c = this.shapeOf(obj.type).cls!;
    if (c.fields.some(f => isOfSymbol(f.name)) && !this.skipsSymbols() && (!this.p.isUntyped || this.p.isMixed) && this.p.guest === null && this.armNow + this.fn.arm === "") this.fail("erased", "This would show a member whose key is a symbol", pos);
    if (c.fields.some(f => isOfSymbol(f.name)) && !this.skipsSymbols()) return this.beyondTypes("a member whose key is a symbol", pos);
    const plain = this.namesIn(c, isUnseen).filter(name => c.field(name)!.owner.module?.isLib !== true || c.sym === null), names = code === null ? this.withBound(c, plain) : plain, codes = this.p.codesOf(names);
    const late = c.fields.filter(f => hidesMethod(f.name) && !names.includes(f.name));
    if (late.length > 0) this.p.asksTooMuch(0, this.module, pos);
    if (late.length > 0 && !this.p.isUntyped && this.p.guest === null && this.armNow + this.fn.arm === "") this.fail("erased", "The order of its properties cannot be told", pos);
    for (const f of late) this.perMember(this.fieldOf(obj, f, pos), Want.Borrow, m => (m.type.kind === TK.Fn ? this.beyondTypes("the order of its properties cannot be told", pos) : this.nothing(pos)));
    const bound = (name: string): Val => this.perMember(this.fieldOf(obj, c.field(name)!, pos), Want.Borrow, m => (m.type.kind === TK.Fn && visit(name.slice(4), this.viewOf(m)), this.nothing(pos)));
    const one = (name: string): Val => (hidesMethod(name) ? bound(name) : (visit(name, this.viewOf(this.fieldOf(obj, c.field(name)!, pos))), this.nothing(pos)));
    if (code !== null) return this.byName(code, names.map((_, i) => String(codes.charCodeAt(i))), Want.Borrow, it => one(names[codes.indexOf(String.fromCharCode(Number(it) | 0))]), () => this.trapped("no such field", pos));
    if (c.sym === null && names.some(name => c.field(name)!.optional)) this.lacksOrder(c, pos);
    for (const name of names) one(name);
    return this.nothing(pos);
  }

  /** It may have been made for another type of result. */
  promiseOutOf(v: Var, to: Type, pos: i32): Var {
    const tested = (): Val => this.value(this.conv(v, to, true, pos), pos), cast = (made: Val): Val => this.orTrap(() => this.value(this.coerceHow(made, to, How.Cast), pos), pos);
    return this.coerce(this.asMade(this.value(v, pos), cast, t => t.kind === TK.Class && !this.ts.isSubtype(t, to) && (this.promiseIn(t) !== null || (t.cls!.sym === this.p.lib("Generator") && [to, ...to.members].some(m => m.cls?.sym === t.cls!.sym))), tested), to);
  }

  private promiseIn(t: Type): Type | null {
    for (let c = t.cls; c !== null; c = c.base) if (c.sym === this.p.lib("Promise")) return c.type;
    return null;
  }

  /** `f(first, at(1), at(2), ...)`, of which there are `count` */
  private calledWith(f: Val, first: Val, at: Val, count: Val, self: Val | null, pos: i32): Val {
    const params = f.clo === null ? null : parametersOf(f.clo.proto.node), hasRest = params === null ? f.type.hasRest || f.type.kind === TK.Any : params.at(-1)?.has(F.Rest) === true;
    const named = f.type.kind === TK.Any ? 0 : (params?.length ?? f.type.params.length) - (hasRest ? 1 : 0), plain = hasRest && named === 0 && count.type.isSingleton() && count.type.lo > 0 ? 1 : named, place = (i: int): Val => this.value(this.number(i), pos);
    const args = this.given(Array.from({ length: plain }, (_, i) => (i === 0 ? first : this.settle(this.callValue(at, this.given([place(i)]), pos)))));
    if (hasRest) args.push(...this.given([this.settle(this.callLib("$listFrom", [at, place(plain), count], pos))]));
    if (hasRest) args[plain].spreads = true;
    return this.callValue(f, args, pos, self);
  }

  /** What is missing is `undefined`. */
  private calledLoosely(f: Val, list: Val, self: Val | null, pos: i32): Val {
    const count = this.shapeOf(list.type).cls?.fields.length ?? -1, args = this.given([list]);
    args[0].spreads = true;
    const params = f.clo === null ? null : parametersOf(f.clo.proto.node), wanted = params === null ? f.type.required : params.filter(p => !p.has(F.Rest)).length;
    for (let i = count; i >= 0 && i < wanted; i++) args.push(...this.given([this.nothing(pos)]));
    const converts = (it: Type): boolean => [this.ts.nonNullish(this.ts.owned(it))].some(m => m.kind === TK.Typed || (!this.p.keepsPlain && (m.isNumber() || m === this.ts.str)));
    const t = f.type, isPicky = this.p.isUntyped && f.clo === null && t.kind === TK.Fn && !t.hasRest && t.params.some(converts), item = (i: int): Val => this.callLib("$itemOfAny", [list, this.value(this.number(i), pos)], pos);
    const taken = (): Val[] => t.params.map((it, i) => this.settle(!this.p.keepsPlain || converts(it) ? this.asTaken(item(i), this.ts.owned(it), i >= t.required, false) : item(i)));
    return this.p.isUntyped ? this.orTrap(() => this.callValue(f, isPicky ? this.given(taken()) : args, pos, self), pos) : this.callValue(f, args, pos, self);
  }

  aboutTypes(name: string, n: Node): Val | null {
    if (this.p.usual === null || !["$kindOf", "$bypassed", "$isUnlisted", "$isWrittenOver", "$moreOf", "$isMeta", "$titleOfClass", "$addsToErrors", "$isClass", "$aboutClass", "$hasMember", "$classNameOf", "$numberOfClass", "$inheritedBy", "$asMade", "$visitFields", "$orderOf", "$takes", "$hasOwn", "$hasAnywhere", "$mentions", "$pathOfLessons", "$calledWith", "$calledLoosely", "$mayBeAwaited", "$isPromise", "$isTold", "$isTuple", "$isIterable", "$fits", "$isGuest", "$isUntyped", "$isOpened", "$catches", "$throwsUnknown", "$countsDepth", "$hasBigInts", "$$hasBuffers", "$rawAt", "$holdsHoles", "$countOfLiterals", "$standardNames", "$overridden", "$isOverridden", "$$isPatched", "$mayBeAnything", "$quick", "$usualSlot", "$atoms", "$atomOf", "$is"].includes(name)) return null;
    if (name === "$$hasBuffers") return this.value(this.boolean(this.p.typedIn(this.module, "Uint8Array") === null), n.pos);
    if (name === "$hasBigInts") return this.value(this.boolean(this.p.big !== null), n.pos);
    if (name === "$countsDepth") return this.value(this.boolean(this.p.countsDepth()), n.pos);
    if (name === "$catches") return this.value(this.boolean(this.p.catches()), n.pos);
    if (name === "$throwsUnknown") {
      const g = this.ts.guesses, does = this.p.isUntyped || (this.p.guest === null && g !== null && this.p.catches());
      if (does && !g!.hasNoMessage) g!.hasNoMessage = g!.hasNewBearers = true;
      return this.value(this.boolean(does), n.pos);
    }
    if (name === "$isOpened") return this.value(this.boolean(this.p.opensClasses), n.pos);
    if (name === "$standardNames") return this.textOf(standardNames(), n.pos);
    if (name === "$bypassed") return this.textOf(["", ...this.p.openGlobalValues().bypassed(), ""].join(" "), n.pos);
    if (name === "$overridden") return this.textOf(["", ...[...this.p.words].filter(word => word.startsWith("%over ") || word.startsWith("%patch ")).map(word => word.slice(word.indexOf(" ") + 1)).concat([...this.p.spelled]).filter(each => this.p.isOverridden(each)), ""].join(" "), n.pos);
    if (name === "$isOverridden" || name === "$$isPatched") return this.value(this.boolean(this.p.isOverridden(this.expr(n.list[0], null, Want.Borrow).type.str)), n.pos);
    if (name === "$isWrittenOver") return this.value(this.boolean(this.p.isSpelled(this.expr(n.list[0], null, Want.Borrow).type.str.replace("@@@inspect", "custom").replace("@@", ""))), n.pos);
    if (name === "$mayBeAnything") return this.value(this.boolean(this.mayHaveSide(this.expr(n.list[0], null, Want.Borrow))), n.pos);
    if (name === "$quick") {
      const atom = this.expr(n.list[1], null, Want.Borrow).type;
      if (!atom.isSingleton()) this.fail("type", "This has to be a constant", n.pos);
      return this.member(this.expr(n.list[0], null, Want.Borrow), "q" + (atom.lo & 15), null, n.pos);
    }
    if (name === "$usualSlot") return this.value(this.number(this.p.usualSlotOf(this.p.nameOfAtom(this.expr(n.list[0], null, Want.Borrow).type.lo))), n.pos);
    if (name === "$holdsHoles") return this.value(this.boolean(this.mayBeHoley(this.shapeOf(this.expr(n.list[0], null, Want.Borrow).type))), n.pos);
    if (name === "$rawAt") {
      const list = this.expr(n.list[0], null, Want.Borrow), shape = this.shapeOf(list.type);
      if (shape.kind !== TK.Array || shape.elem!.kind !== TK.Any) return this.nothing(n.pos);
      const at = this.expr(n.list[1], null, Want.Borrow);
      this.isTarget = true;
      const found = this.element(list, at, n.pos, true);
      this.isTarget = false;
      return this.value(this.rvalue(found), n.pos);
    }
    if (name === "$atoms") {
      const all: string[] = [];
      for (const [each, atom] of this.p.allAtoms()) {
        while (all.length <= atom) all.push("");
        all[atom] = each;
      }
      return this.textOf(all.join("\0"), n.pos);
    }
    if (name === "$countOfLiterals") return this.p.allAtoms(), this.value(this.number(this.p.mostLiterals), n.pos);
    if (name === "$atomOf") return this.value(this.number(this.p.atomOf(this.expr(n.list[0], null, Want.Borrow).type.str, true)), n.pos);
    if (name === "$is") return this.value(this.test(this.rvalue(this.expr(n.list[0], null, Want.Borrow)), this.p.resolve(n.targs[0], this.site), n.pos), n.pos);
    if (name === "$pathOfLessons") return this.textOf(this.p.lessons!.path, n.pos);
    if (name === "$isUntyped") return this.value(this.boolean(this.p.isUntyped), n.pos);
    if (name === "$addsToErrors") return this.value(this.boolean(this.ts.guesses?.addsToErrors === true || this.p.opensClasses), n.pos);
    if (name === "$isGuest") return this.value(this.boolean(this.p.guest !== null), n.pos);
    if (name === "$fits") return this.value(this.boolean(this.ts.isSubtype(this.ts.owned(this.expr(n.list[0], null, Want.Borrow).type), this.p.resolve(n.targs[0], this.site))), n.pos);
    if (name === "$mayBeAwaited") return this.value(this.boolean(this.mayHave(this.p.resolve(n.targs[0], this.site), "then")), n.pos);
    if (name === "$mentions") return this.value(this.boolean(this.p.words.has(n.list[0].kind === K.Str ? n.list[0].str : this.expr(n.list[0], null, Want.Borrow).type.str)), n.pos);
    const first = this.expr(n.list[0], null, Want.Borrow), second = (): Val => this.expr(n.list[1], null, Want.Borrow);
    if (this.p.isUntyped && first.type.kind === TK.Any && isQuestion(name) && !isPrepared(this.lowered)) this.fail("dynamic", "The type does not tell", n.pos);
    switch (name) {
      case "$kindOf":
        return this.value(this.number(this.kindOf(first)), n.pos);
      case "$classNameOf":
        return this.textOf(this.nameOf(first), n.pos);
      case "$numberOfClass": {
        const s = this.shapeOf(first.type).cls?.sym ?? null;
        return this.value(this.number(s === null || s.module.isLib ? 0 : s.node.has(F.Moved) ? 0 - s.id : s.id), n.pos);
      }
      case "$titleOfClass":
        return this.forEachClass(first, this.ts.str, named => this.titleOfClass(named.type.sym!, n.pos));
      case "$isMeta":
        return this.value(this.boolean(first.type.cls?.isMeta === true), n.pos);
      case "$isClass":
        return this.value(this.boolean(first.clo === null && (first.type.cls?.isMeta === true || (first.type.kind === TK.Static && first.type.sym!.kind === SK.Class))), n.pos);
      case "$aboutClass": {
        const error = this.p.classOf(this.p.lib("Error"), []).cls!, about = (named: Val): Val => this.textOf((this.p.staticsOf(named.type.sym!).extendsClass(error) || this.p.madeBy(named.type.sym!).endsWith("Error") ? "E" : "C") + (this.p.madeBy(named.type.sym!) || named.type.sym!.name), n.pos);
        return first.type.kind === TK.Static ? about(first) : this.forEachClass(first, this.ts.str, about);
      }
      case "$hasMember":
        if (this.isOpenRecord(first.type) && isOfSymbol(second().type.str)) return this.callMethod(first, "$hasSymbol", [second()], n.pos);
        this.mustNotBeAdded(first, second().type.str);
        return this.value(this.boolean(this.hasMember(first.type, second().type.str)), n.pos);
      case "$moreOf":
        return this.moreOf(first);
      case "$inheritedBy":
        return this.textOf(this.inherited(this.shapeOf(first.type).cls!, true), n.pos);
      case "$takes":
        return this.value(this.number(first.clo !== null ? parametersOf(first.clo.proto.node).length : first.type.params.length), n.pos);
      case "$hasOwn":
      case "$hasAnywhere":
        first.isExact = true;
        return this.hasByKey(second(), first, name === "$hasOwn", n.pos) ?? this.fail("unsupported", "The type does not tell what a " + first.type.toString() + " has", n.pos);
      case "$isPromise":
        return this.value(this.boolean(this.promiseIn(first.type) !== null), n.pos);
      case "$isUnlisted":
        return this.value(this.boolean(this.isBuiltIn(this.shapeOf(first.type), " ")), n.pos);
      case "$isIterable": {
        const shape = this.shapeOf(first.type);
        if (this.isOpenRecord(shape)) return this.callMethod(first, "$hasSymbol", [this.textOf("@@iterator", n.pos)], n.pos);
        return this.value(this.boolean(this.canBeGoneThrough(shape)), n.pos);
      }
      case "$isTold":
        return this.value(this.boolean(first.clo !== null || [first.type, ...first.type.members].some(m => m.kind === TK.Any || (m.kind === TK.Fn && this.p.isTold(m)))), n.pos);
      case "$isTuple":
        return this.value(this.boolean(this.shapeOf(first.type).cls?.isTuple === true), n.pos);
      case "$calledWith":
        return this.calledWith(first, this.settle(second()), this.expr(n.list[2], null, Want.Borrow), this.settle(this.expr(n.list[3], null, Want.Borrow)), n.list.length > 4 ? this.expr(n.list[4], null, Want.Borrow) : null, n.pos);
      case "$calledLoosely":
        return this.calledLoosely(first, this.settle(second()), n.list.length > 2 ? this.expr(n.list[2], null, Want.Borrow) : null, n.pos);
      case "$orderOf": {
        const c = this.shapeOf(first.type).cls, order = c?.field(ORDER) ?? null, indexes = order === null ? [] : c!.fields.map(f => f.name).filter(isIndex).sort((a, b) => Number(a) - Number(b));
        if (indexes.length > 0) return this.callLib("$indexesFirst", [this.fieldOf(first, order!, n.pos), this.textOf(this.p.codesOf(indexes), n.pos)], n.pos);
        return order === null ? this.nothing(n.pos) : this.viewOf(this.fieldOf(first, order, n.pos));
      }
      case "$visitFields": {
        if (this.armNow + this.fn.arm !== "" && this.p.isStream(this.shapeOf(first.type).cls)) return this.trapped("what is inside a stream is not shown", n.pos);
        const visit = second(), code = n.list.length > 2 ? this.settle(this.expr(n.list[2], null, Want.Borrow)) : null;
        return this.eachField(first, code, (key, value) => void this.callValue(visit, this.given([this.value(this.coerce(this.textOf(key, n.pos), this.ts.str), n.pos), value]), n.pos), this.canBeSeen(first.type));
      }
      default: {
        const each = second(), x = this.settle(first), arm = (made: Val): Val => this.callValue(each, this.given([made]), n.pos);
        if (n.list.length === 3 && this.expr(n.list[2], null, Want.Borrow).type.str === "new") return (x.isExact = true), arm(x);
        if (x.type.cls?.sym?.name === "$HeldCode") return this.asMade(x, arm, t => t.cls!.targs[0].kind === TK.Fn);
        if (!this.p.isUntyped || this.p.guest !== null || x.type.kind !== TK.Any) return this.asMade(x, arm);
        const code = this.p.classOf(this.p.lib("$HeldCode"), []), said = n.list.length > 2 ? this.expr(n.list[2], null, Want.Borrow).type : null, only = said?.lit === true ? said!.str : "all", words: Gc<string[]> = only.split(" ");
        const otherwise = (): Val => (only === "all" ? this.trapped("what this is cannot be told", n.pos) : this.inArm("", n.pos, () => this.callValue(this.expr(n.list[3], null, Want.Borrow), [], n.pos)));
        const rest = (): Val => (only === "all" || words.includes("Function") ? this.asOr(x, code, arm, otherwise) : otherwise());
        return this.asMade(x, arm, t => (t.cls?.base !== code.cls || t.cls!.targs[0].kind !== TK.Fn) && (only === "all" || this.answersTo(t, words)), rest);
      }
    }
  }
}
