"use dough";
// Classes as values, in ordinary modules. A class that is only known at run time is an object, and what is done with it is written out for each class that it can be.
import { F, K, Node } from "./ast.ts";
import { How, Join, Val, Want } from "./builder.ts";
import { Binding, SK, Sym } from "./ir.ts";
import { Loose } from "./loose.ts";
import { parametersOf } from "./program.ts";
import { named } from "./sugar.ts";
import { ClassInfo, TK, Type } from "./types.ts";

const ERRORS = "Error TypeError RangeError SyntaxError ReferenceError EvalError URIError AggregateError SuppressedError DOMException AssertionError".split(" ");

export abstract class Metas extends Loose {
  isClassName(t: Type): boolean {
    return t.kind === TK.Static && t.sym?.kind === SK.Class && (t.sym!.module.isOrdinary || (this.module.isUsual && this.standsFor(t.sym!) !== t.sym)) && this.p.guest === null;
  }

  private standsFor(s: Sym): Sym {
    return (s.module.isLib ? this.p.makerFor(s.name.replace("$", "")) : null) ?? s;
  }

  metaValue(named: Sym, pos: i32): Val {
    const s = this.standsFor(named), g = this.ts.guesses!, key = s.module.path + ":" + s.name;
    if (s.node.has(F.Moved) && this.p.isUntyped) this.p.asksTooMuch(0, this.module, pos);
    if (s.node.has(F.Moved)) this.fail("unsupported", "Each call of its function makes another '" + s.name + "'", pos);
    if (!g.metas.has(key)) {
      g.metas.add(key);
      for (const other of this.p.isUntyped && s.module.isLib && ERRORS.includes(s.name) ? ERRORS.slice(0, 9).map(name => this.p.prelude.get(name)) : []) if (other !== undefined) g.metas.add(other.module.path + ":" + other.name);
      g.hasNewBearers = true;
      this.fail("class", "'" + s.name + "' is used as a value", pos);
    }
    return this.value(this.convert(this.rvalue(this.at(this.varPlace(this.p.globalOfMeta(s)), pos)), this.p.familyOf(s), How.Implicit, pos), pos);
  }

  /** Below 0 if it is not known */
  lengthOfClass(s: Sym): int {
    if (this.p.usual === null || this.p.guest !== null) return -1;
    if (s.module.isLib) return ERRORS.includes(s.name) ? ("11111112301".charCodeAt(ERRORS.indexOf(s.name)) - 48) | 0 : -1;
    const own = this.p.staticsOf(s).members.get("constructor"), all = own === undefined || !s.module.isUsual ? [] : parametersOf(own.b!), end = all.findIndex(p => p.b !== null || p.has(F.Rest));
    return !s.module.isUsual ? -1 : end < 0 ? all.length : end;
  }

  /** Where the class is declared */
  makeMeta(s: Sym, pos: i32): void {
    if (this.ts.guesses?.metas.has(s.module.path + ":" + s.name) === true) this.store(this.varPlace(this.p.globalOfMeta(s)), this.allocate(this.p.metaOf(s).cls!, null, pos), true, pos);
  }

  private classesIn(t: Type): ClassInfo[] {
    const depth = (c: ClassInfo): int => (c.base === null ? 0 : 1 + depth(c.base));
    const all = [...this.ts.guesses!.metas].map(key => this.p.metaOf(this.p.modules.get(key.slice(0, key.lastIndexOf(":")))!.scope.get(key.slice(key.lastIndexOf(":") + 1))!).cls!);
    const fitting = all.filter(c => c.extendsClass(t.cls!));
    fitting.sort((a, b) => depth(b) - depth(a));
    return fitting;
  }

  private branches(val: Val, each: (s: Sym) => void): void {
    const v = this.rvalue(val);
    for (const c of this.classesIn(val.type)) {
      const yes = this.target(), no = this.target();
      this.instantiate(c);
      this.plainBranch(this.test(v, c.type!, val.pos), yes, no, val.pos);
      if (this.start(yes)) each(c.meta!);
      if (!this.start(no)) break;
    }
    if (!this.dead) this.trapped("what this is cannot be told", val.pos);
  }

  forEachClass(val: Val, expected: Type | null, each: (named: Val) => Val): Val {
    const j = new Join();
    this.branches(val, s => this.arm(j, each(this.staticVal(s, val.pos))));
    return this.finish(j, expected, Want.Auto, val.pos);
  }

  /** `new val(...)`. The types say too little of which classes can get here. */
  constructAny(val: Val, n: Node, given: Val[], expected: Type | null, make: (s: Sym) => Val): Val {
    return this.forEachClass(val, null, named => {
      if (this.p.madeBy(named.type.sym!) !== "") return this.constructOwn(this.p.madeBy(named.type.sym!), n, given, expected);
      const s = named.type.sym!, c = this.p.staticsOf(s), owner = this.p.declarer(c, "constructor");
      const params = owner === null ? [] : parametersOf(owner.members.get("constructor")!.b!);
      const lacks = !n.list.some(e => e.kind === K.Spread) && params.some((p, i) => i >= given.length && p.b === null && !p.has(F.Optional | F.Rest) && !this.isUntyped);
      const isBelow = (at: ClassInfo | null): boolean => at !== null && (at.sym === expected!.cls!.sym || isBelow(at.base));
      const isOther = expected?.kind === TK.Class && expected!.cls!.sym !== null && s.node.targs.length === 0 && !isBelow(c);
      return s.node.has(F.Abstract) || lacks || isOther ? this.trapped("not a class that can be made like this", n.pos) : make(s);
    });
  }

  abstract define(name: string, decl: Node, declared: Type | null, given: Val, isConst: boolean): Binding;

  /** As if its name had been written */
  constructOwn(name: string, n: Node, given: Val[], expected: Type | null): Val {
    const made = new Node(K.New, n.pos);
    made.a = named(name, n);
    for (const [i, val] of given.entries()) {
      const arg = named("%given" + i, n), spread = new Node(K.Spread, n.pos);
      this.define(arg.str, arg, null, val, true);
      spread.a = arg;
      made.list.push(n.list[i].kind === K.Spread ? spread : arg);
    }
    if (name === "TypedArray") return this.trapped("not a class that can be made like this", n.pos);
    const result = this.putAway(this.construct(made, expected), expected);
    return expected === null || expected.kind === TK.Any || this.dead || this.overlaps(this.ts.owned(result.type), this.ts.owned(expected)) ? result : this.trapped("not a class that can be made like this", n.pos);
  }

  testAny(val: Val, test: (s: Sym) => void): void {
    this.branches(val, test);
  }

  makerOf(obj: Val, pos: i32): Val | null {
    const typed = (t: Type): Sym | null => this.p.makerFor(this.shapeOf(this.shapeOf(t).cls?.field("$items")?.type ?? t).name), isTyped = (t: Type): boolean => typed(t) !== null && (this.shapeOf(t).elem !== null || this.shapeOf(t).cls!.sym!.name === "$" + this.p.madeBy(typed(t)!));
    if ((obj.type.kind === TK.Union ? obj.type.members.slice() : [obj.type]).every(isTyped)) return obj.type.kind === TK.Union ? this.perMember(obj, Want.Auto, m => this.metaValue(typed(m.type)!, pos)) : this.metaValue(typed(obj.type)!, pos);
    const isError = (t: Type): boolean => this.p.isUntyped && t.cls!.extendsClass(this.p.classOf(this.p.lib("Error"), []).cls!);
    const isOwn = (t: Type): boolean => t.kind === TK.Class && (t.cls!.sym?.module.isOrdinary === true || isError(t));
    const seen = (c: ClassInfo): ClassInfo => (c.module!.isLib && !ERRORS.includes(c.sym!.name) ? seen(c.base!) : c);
    if (this.p.guest !== null || !(obj.type.kind === TK.Union ? obj.type.members.every(isOwn) : isOwn(obj.type))) return null;
    return this.asMade(obj, made => this.metaValue(seen(made.type.cls!).sym!, pos));
  }
}
