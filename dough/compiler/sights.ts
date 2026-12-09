"use dough";
import { Border, quoted } from "./border.ts";
import { Guest } from "./guest.ts";
import { Fn } from "./ir.ts";
import { Field, TK, Type, Types } from "./types.ts";

/** What a view, a box or a slice is of. */
export function shapeOf(t: Type): Type {
  return t.kind === TK.Ref || t.kind === TK.Box ? shapeOf(t.elem!) : t;
}

/** What a function does that reads a field or an item, and tests it by no more than its result type says. */
export class Glance {
  constructor(
    readonly how: string,
    readonly type: Type,
    /** The name of the field, if it is one, what it is called if it does not fit, and what it should have been. */
    readonly texts: string[],
  ) {}
}

/** Writes, in Dough, what deals with an array or an object of JavaScript as if it had a type. See `Seeing`. */
export class Sights {
  private readonly ts: Types;
  private readonly done = new Set<Type>();
  private readonly unions: Type[] = [];
  readonly names: string[] = [];
  readonly fns = new Map<string, Fn>();
  private readonly glances = new Map<string, Glance>();

  private text = "";
  private depth = 0;

  constructor(private readonly g: Guest) {
    this.ts = g.p.types;
  }

  private get border(): Border {
    return this.g.border;
  }

  isList(t: Type): boolean {
    return t.kind === TK.Array || (t.kind === TK.Slice && t.name === "");
  }

  isTree(t: Type): boolean {
    const shape = shapeOf(t);
    return shape.kind === TK.Union ? shape.members.some(m => this.isTree(m)) : this.isList(shape) || (shape.kind === TK.Struct && shape.cls!.sym === null && !this.ts.holdsView(shape));
  }

  /** What stands for a `t`. Null if nothing does. */
  seenAs(t: Type): Type | null {
    const shape = shapeOf(t);
    if (!this.isTree(t)) return t === shape && this.ts.isCopy(t) && !this.ts.holdsView(t) ? t : null;
    if (shape.kind !== TK.Union) return this.g.p.classOf(this.g.p.lib("JSObject"), []);
    return shape.members.every(m => this.isTree(m) || this.border.isPlain(m)) ? this.ts.union(shape.members.map(m => this.seenAs(m) ?? this.ts.any)) : null;
  }

  /** It has no limit. */
  isLarge(t: Type, within: Type[] = []): boolean {
    const shape = shapeOf(t);
    if (this.isList(shape) || within.includes(shape)) return true;
    const parts = shape.kind === TK.Union ? shape.members.slice() : this.isTree(shape) ? shape.cls!.fields.map(f => f.type) : [];
    return parts.some(part => this.isLarge(part, [...within, shape]));
  }

  /** The object types in it. */
  recordsIn(t: Type): Type[] {
    const all = new Set<Type>([shapeOf(t)]), partsOf = (s: Type): Type[] => (s.kind === TK.Union ? s.members.slice() : this.isList(s) ? [s.elem!] : s.cls!.fields.map(f => f.type));
    for (const each of all) for (const part of partsOf(each)) if (this.isTree(part)) all.add(shapeOf(part));
    return [...all].filter(each => each.kind === TK.Struct && !each.cls!.isTuple);
  }

  private write(name: string, params: string, result: string, body: string, how: string = "inline"): void {
    this.names.push(name);
    this.text += "export function " + name + "(" + params + "): " + result + '{ "use ' + how + '";' + body + "}\n";
  }

  private testing(t: Type): string {
    const shape = shapeOf(t), c = shape.cls;
    if (!this.isTree(t)) return "return $in<" + this.g.nameOfType(t) + ">(v, what, 0);";
    if (shape.kind === TK.Union) return this.border.byMember(shape, part => this.seer(part) + "(v, what)");
    if (this.isList(shape)) return "return $mustBeList(v, what);";
    if (c!.isTuple) return "const o = $mustBeList(v, what); if ($count(o) !== " + c!.fields.length + ") $refused(v, what, " + quoted(c!.name) + "); return o;";
    return "const o = $mustBeObject(v, what, " + quoted(c!.name) + "); if ($isListed<" + this.g.nameOfType(shape) + ">()) { $mustBeOrdinary(v, what, " + quoted(c!.name) + ");" + this.border.exactly(c!) + "} return o;";
  }

  canSee(t: Type): boolean {
    return this.seenAs(t) !== null && this.border.whyNot(t, false) === "";
  }

  /** It is a view that JavaScript can have if it is of what is its own. */
  isSight(t: Type): boolean {
    return t.isView() && this.isTree(t) && this.seenAs(t) !== null;
  }

  original(t: Type, e: string): string {
    return this.isSight(t) ? "$original<" + this.g.nameOfType(this.ts.owned(t)) + ">(" + e + ")" : e;
  }

  /** The name of the function that tests a value as far as it takes to stand for a `t`, which has to be possible. */
  seer(t: Type): string {
    const name = "$see" + t.id;
    if (this.done.has(t)) return name;
    if (this.done.size === 0) this.names.push("$count", "$countNumbers", "$swapIn", "$cutTo", "$noItems");
    this.done.add(t);
    this.depth++;
    this.describe(t, name);
    if (--this.depth === 0) this.g.write(this.text, this.g.modules[0], 0), (this.text = "");
    return name;
  }

  private describe(t: Type, name: string): void {
    const seen = this.g.nameOfType(this.seenAs(t)!), own = this.g.nameOfType(t), shape = shapeOf(t);
    this.write(name, "v: unknown, what: string", seen, this.testing(t));
    if (!this.isTree(t)) return;
    const quietly = (e: string): string => "try { return " + e + "; } catch (e) { $raise(e); }";
    this.write("$taken" + t.id, "x: " + seen, own, quietly("$in<" + own + ">(x, " + quoted("A " + t.toString() + " that is kept") + ", 3)"), "noinline");
    if (this.border.whyNot(t, true) === "") {
      this.write("$made" + t.id, "x: Own<" + own + ">", seen, "return $moved(x) as " + seen + ";");
      this.write("$given" + t.id, "x: Own<" + own + ">", seen, quietly("$made" + t.id + "(x)"), "noinline");
    }
    if (shape !== t) this.seer(shape);
    else if (shape.kind === TK.Union) this.tests(shape);
    else if (this.isList(shape)) this.items(shape.elem!);
    else for (const f of shape.cls!.fields) this.field(shape, f);
  }

  private tests(union: Type): void {
    const trees = union.members.filter(m => this.isTree(m)), tests = trees.map(m => this.border.testFor(m, union));
    this.unions.push(union);
    const others = (i: int): string => ["$is<JSObject>(v)", ...tests.filter((_, k) => k !== i).map(test => "!(" + test + ")")].join(" && ");
    for (let i = 0; i < trees.length; i++) this.write("$tells" + union.id + "_" + shapeOf(trees[i]).id, "v: unknown", "boolean", "return " + (tests[i] || others(i)) + ";");
  }

  /** What tells whether a value that stands for a `from` stands for its member `m`. */
  testOf(from: Type, m: Type): Fn | null {
    const shapes = shapeOf(from).members.filter(each => this.isTree(each)).map(shapeOf);
    const union = this.unions.find(u => shapes.every(s => u.members.some(each => shapeOf(each) === s)));
    return union === undefined ? null : (this.fns.get("$tells" + union.id + "_" + shapeOf(m).id) ?? null);
  }

  /** Null if `fn` is something else, or does more. */
  glanceOf(fn: Fn): Glance | null {
    if (this.fns.get(fn.name) !== fn) return null;
    if (fn.name.startsWith("$count")) return new Glance(fn.name.slice(1), this.ts.undef, []);
    const it = this.glances.get(fn.name), shape = it === undefined ? null : shapeOf(it.type);
    if (shape === null || !this.g.sketch.canName(fn.ret!)) return null;
    const trees = (shape.kind === TK.Union ? shape.members.slice() : [shape]).filter(m => this.isTree(m)).map(shapeOf), one = trees.at(0);
    if (one === undefined) return this.border.isPlain(shape) ? it! : null;
    if (this.isList(one)) return one === shape ? new Glance(it!.how + "List", shape, [...it!.texts.slice(0, -1), "a plain array"]) : null;
    return trees.length === 1 && one.kind === TK.Struct && !one.cls!.isTuple && !this.g.p.isListed(one.cls!) && shape.members.every(m => this.isTree(m) || m.isNullish()) ? it! : null;
  }

  private wanted(t: Type): string {
    const shape = shapeOf(t), tree = shape.members.find(m => this.isTree(m));
    return shapeOf(tree ?? shape).toString();
  }

  private items(t: Type): void {
    if (!this.canSee(t) || this.names.includes("$at" + t.id)) return;
    const seen = this.g.nameOfType(this.seenAs(t)!), what = "An item of a " + t.toString() + "[]", label = quoted(what);
    this.glances.set("$at" + t.id, new Glance("at", t, [what, this.wanted(t)]));
    this.write("$at" + t.id, "list: JSObject, i: int, where: string", seen, "return " + this.seer(t) + "($itemAt(list, i, where), " + label + ");");
    this.write("$put" + t.id, "list: JSObject, i: int, where: string, x: " + seen, "void", "$replaceAt(list, i, x, where);");
    this.write("$push" + t.id, "list: JSObject, x: " + seen, "void", "$pushTo(list, x);");
    this.write("$pop" + t.id, "list: JSObject, where: string", seen, "return " + this.seer(t) + "($popFrom(list, where), " + label + ");");
  }

  private field(of: Type, f: Field): void {
    if (!this.canSee(f.type)) return;
    const seen = this.g.nameOfType(this.seenAs(f.type)!), label = quoted(of.cls!.name + "." + f.name), key = "$key(" + quoted(f.name) + ")", end = of.id + "_" + f.index;
    if (!of.cls!.isTuple) this.glances.set("$get" + end, new Glance("get", f.type, [f.name, of.cls!.name + "." + f.name, this.wanted(f.type)]));
    const read = of.cls!.isTuple ? "$itemAt(o, " + f.name + ", " + label + ")" : "$data(o, " + key + ", " + label + ")";
    this.write("$get" + end, "o: JSObject", seen, "return " + this.seer(f.type) + "(" + read + ", " + label + ");");
    if (f.readonly || this.border.whyNot(f.type, true) !== "") return;
    this.write("$set" + end, "o: JSObject, x: " + seen, "void", of.cls!.isTuple ? "$replaceAt(o, " + f.name + ", x, " + label + ");" : "$putData(o, " + key + ", x, " + label + ");");
  }
}
