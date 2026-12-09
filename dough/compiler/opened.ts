"use dough";
// Classes as JavaScript has them: functions with prototypes. See lib/usual/objects.ts.
import { F, IS_NAMELESS, K, Node, T } from "./ast.ts";
import { declaredNames } from "./names.ts";
import { each } from "./plainer.ts";
import { isStandard } from "./standard.ts";
import { allDeclared, named, showsItself, statement } from "./sugar.ts";

export const ERRORS = "Error TypeError RangeError SyntaxError ReferenceError EvalError URIError AggregateError".split(" ");

export const TYPED = "Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array Float32Array Float64Array".split(" ");
/** In the name of a function, where what comes before a point does not count */
export const POINT = "\x01";

export function nameByKey(key: Node): string {
  return key.kind === K.Ident ? key.str : (key.kind === K.Num ? String(key.num) : key.str).replaceAll(".", POINT);
}

export const WRAPPERS = ["String", "Number", "Boolean"];
/** How many arguments they want, and how many they take */
export const MADE_PLAINLY = "EventTarget 0 0,Event 1 2,CustomEvent 1 2,URL 1 2,URLSearchParams 0 1,AbortController 0 0,TextEncoder 0 0,TextDecoder 0 2,DataView 1 3,Blob 0 2,File 2 3,Headers 0 1,Request 1 2,Response 0 2,FormData 0 0".split(",").map(it => it.split(" "));
export const OPENABLE = ["Array", "Map", "Set", "WeakMap", "WeakSet", "WeakRef", "ArrayBuffer", "Date", "RegExp", "Promise", "Function", "Iterator", ...MADE_PLAINLY.map(it => it[0]), ...WRAPPERS, ...TYPED];
export const MAKE_ALIKE = "map filter slice concat splice flat flatMap subarray".split(" ");

/** On a function that begins with asking for `new.target` */
export const ASKS = F.Abstract;

export function nameOfKey(m: Node): string {
  const key = m.a!;
  if (!m.has(F.Computed) || key.kind === K.Str) return key.str;
  if (key.kind === K.Dot && key.a!.str === "Symbol") return "@@" + key.str;
  return (key.kind === K.Dot && key.str === "custom") || key.list.at(0)?.str === "nodejs.util.inspect.custom" ? "@@@inspect" : "";
}

function value(text: string, holes: Node[], at: Node): Node {
  return statement("(" + text + ");", holes, at).a!;
}

function textOf(text: string, at: Node): Node {
  const made = new Node(K.Str, at.pos);
  [made.str, made.end] = [text, at.end];
  return made;
}

function sharesThis(n: Node): boolean {
  return n.kind !== K.Class && (n.kind !== K.Func || n.has(F.Arrow));
}

function mentions(n: Node | null, fits: (part: Node) => boolean, enters: (part: Node) => boolean): boolean {
  return n !== null && n.kind < K.TypeAlias && (fits(n) || (enters(n) && [n.a, n.b, n.c, n.d, ...n.list].some(part => mentions(part, fits, enters))));
}

/** A static block keeps its `var`. */
function byItself(block: Node): Node {
  if (!mentions(block, part => part.kind === K.Var && part.op === T.Var, () => true)) return block;
  const made = statement("(function () {})();", [], block);
  made.a!.a!.a = block;
  return made;
}

function isShared(m: Node): boolean {
  return isMethod(m) || m.has(F.Accessor);
}

function bare(n: Node | null): Node | null {
  return n?.kind === K.As || n?.kind === K.NonNull ? bare(n!.a) : n;
}

function isOdd(name: string): boolean {
  return name === "" || "0123456789".includes(name[0]) || name.includes("\0") || (name.startsWith("@@") && name[2] !== "#");
}

function asKey(e: Node): Node {
  const made = new Node(K.Prop, e.pos);
  [made.a, made.flags] = [e, F.Computed];
  return made;
}

function isMethod(m: Node): boolean {
  return m.has(F.Method | F.Getter | F.Setter);
}

export class Opener {
  private readonly declared = new Set<string>();
  private readonly classes = new Map<string, Node>();
  private readonly imports = new Map<string, Node>();
  private readonly titles = new Map<Node, string>();
  readonly words = new Set<string>();
  readonly opened: i32[] = [];
  /** Of those at the top, with `!` if they are exported */
  readonly names: string[] = [];
  /** What the classes around call their private members */
  private readonly privates: Map<string, string>[] = [];
  /** Each time that they are made, their private names are others. */
  private readonly repeated = new Set<Node>();
  private hasProxies = false;

  /** `staysThere` is asked about a class of another module of the program. */
  constructor(
    private readonly program: Node,
    private readonly id: int,
    private readonly staysThere: (from: Node, name: string) => boolean,
    /** In any module of the program */
    private readonly heard: Own<Set<string>>,
    /** For what extends nothing */
    private readonly isClosed: (c: Node) => boolean,
  ) {
    this.hasProxies = this.heard.has("Proxy()");
    allDeclared(program, this.declared);
    for (const s of program.list) for (const spec of s.kind === K.Import ? s.list : []) this.imports.set(spec.raw, s);
    let depth = 0;
    const all: Node[] = [], bound = new Set<string>();
    const bind = (target: Node, isAgain: boolean): void => {
      const names = new Set<string>();
      declaredNames(target, names);
      for (const name of names) (isAgain || bound.has(name) ? this.unsure : bound).add(name);
    };
    const note = (n: Node): Node => {
      if (n.kind === K.Class) all.push(n);
      if (n.kind === K.Class || (n.kind === K.Func && !n.has(F.Method))) bind(named(n.str, n), false);
      if (n.kind === K.Param || (n.kind === K.Decl && !(bare(n.b)?.kind === K.Class && bare(n.b)!.str === n.a!.str))) bind(n, false);
      if (n.kind === K.Assign || n.kind === K.Update || ((n.kind === K.ForIn || n.kind === K.ForOf) && n.a!.kind !== K.Var)) bind(n.a!, true);
      if (n.kind === K.Try && n.b !== null) bind(n.b, false);
      this.rebases ||= n.str === "setPrototypeOf" || n.str === "__proto__";
      const repeats = n.kind === K.Func || n.kind === K.Member || (n.kind >= K.For && n.kind <= K.DoWhile) ? 1 : 0;
      if (n.kind === K.Class && depth > 0) this.repeated.add(n);
      this.hasProxies ||= n.str === "Proxy";
      if (n.kind === K.Class && n.str !== "" && !this.classes.has(n.str)) this.classes.set(n.str, n);
      if (n.kind === K.Decl && n.a!.kind === K.Ident && bare(n.b)?.kind === K.Class) this.classes.set(n.a!.str, bare(n.b)!);
      depth += repeats;
      if (n.kind < K.TypeAlias || n.kind === K.Namespace) each(n, note);
      depth -= repeats;
      return n;
    };
    note(program);
    for (const c of all) if (showsItself(c, all)) this.showing.add(c);
  }

  private readonly showing = new Set<Node>();
  private readonly unsure = new Set<string>();
  private rebases = false;

  /** The class, if the name cannot mean anything else */
  private meantBy(n: Node | null): Node | undefined {
    return n?.kind === K.Ident && !this.unsure.has(n!.str) ? this.classes.get(n!.str) : undefined;
  }

  /** It neither throws nor runs anything of the program. */
  private isInert(e: Node | null): boolean {
    const n = bare(e);
    if (n === null || n.kind === K.Func || [K.Num, K.Str, K.BigInt, K.Regex, K.Null, K.True, K.False, K.Data].includes(n.kind)) return true;
    if (n.kind === K.Ident || n.kind === K.New) return n.list.length === 0 && (n.a === null ? ["undefined", "NaN", "Infinity"] : ["Map", "Set"]).includes((n.a ?? n).str) && !this.declared.has((n.a ?? n).str);
    if (n.kind === K.Unary) return n.a!.kind === K.Num || (n.op === T.Minus && n.a!.str === "Infinity" && this.isInert(n.a));
    return n.kind === K.Array ? n.list.every(part => this.isInert(part)) : n.kind === K.Object && n.list.every(p => p.kind === K.Prop && !p.has(F.Computed) && p.b !== null && this.isInert(p.b));
  }

  /** What it extends may have shown the object to others. */
  private mayBeSeen(c: Node, depth: int = 0): boolean {
    const base = bare(c.a), known = this.meantBy(base);
    if (base === null || depth > 50 || this.makersReturn || this.rebases) return base !== null;
    if (known !== undefined) return this.showing.has(known) || this.mayBeSeen(known, depth + 1);
    return base.kind !== K.Ident || this.declared.has(base.str) || (base.str !== "Object" && !ERRORS.includes(base.str));
  }

  /** What extends a class of the library remains a class. */
  private stays(c: Node, depth: int = 0): boolean {
    const base = bare(c.a), head = base?.kind === K.Dot ? base!.a! : base;
    if (c.has(F.Declare) || (base === null && this.isClosed(c))) return true;
    if (head?.kind !== K.Ident || depth > 50) return false;
    const from = this.imports.get(head!.str), known = head === base ? this.classes.get(head!.str) : undefined;
    if (from !== undefined) return !(from.str.startsWith(".") || from.str.startsWith("/")) || this.staysThere(from, head === base ? from.list.find(spec => spec.raw === head!.str)!.str : base!.str);
    if (known !== undefined) return this.stays(known, depth + 1);
    return !this.declared.has(head!.str) && head!.str !== "Object" && !ERRORS.includes(head!.str) && !(head === base && OPENABLE.includes(head!.str));
  }

  private mayBeOfLibrary(c: Node, depth: int = 0): boolean {
    const base = bare(c.a), known = this.meantBy(base);
    if (base === null || base.kind === K.Null || depth > 50) return false;
    if (known !== undefined) return this.mayBeOfLibrary(known, depth + 1);
    return base.kind !== K.Ident || this.declared.has(base.str) || (base.str !== "Object" && !ERRORS.includes(base.str));
  }

  private readonly named = new Set<string>();
  private makersReturn = false;

  /** What the class replaces, and what it asks of the one that it extends */
  private borrowed(c: Node): Node[] {
    const names = new Set<string>();
    if (!this.mayBeOfLibrary(c)) return [];
    if (bare(c.a)!.kind !== K.Ident || (this.declared.has(bare(c.a)!.str) && this.meantBy(bare(c.a)) === undefined)) this.words.add("%extends anything");
    for (const name of [...MAKE_ALIKE, ...c.list.filter(m => m.kind === K.Member && !m.has(F.Static)).map(nameOfKey)]) this.words.add("%over " + name);
    for (const m of c.list) mentions(m.b?.kind === K.Func ? m.b!.a : m.b, part => part.a?.kind === K.Super && part.kind !== K.Call && names.add(part.kind === K.Dot ? part.str : nameOfKey(asKey(part.b!))).size < 0, sharesThis);
    const lent = [...names].filter(name => name !== "size" && name !== "length" && (name === "toString" || name === "valueOf" || ["Array", "Map", "Set", "Date", "$View", "WeakMap", "WeakSet", "WeakRef", "ArrayBuffer", ...MADE_PLAINLY.map(it => it[0]).filter(it => this.named.has(it))].some(kind => isStandard(kind, name))));
    const lend = (name: string, isAlike: boolean): Node => {
      const call = (args: string): string => "$$plainly(self, " + JSON.stringify(name) + args + ")";
      return statement(`if ($$lends(${JSON.stringify(name)}, ${isAlike})) $$lend(${JSON.stringify(name)}, (self: any, a: any) => (a.length === 0 ? ${call("")} : a.length === 1 ? ${call(", a[0]")} : a.length === 2 ? ${call(", a[0], a[1]")} : a.length === 3 ? ${call(", a[0], a[1], a[2]")} : ${call(", ...a")}));`, [], c);
    };
    const base = bare(c.a)!;
    if (base.kind === K.Ident && base.str === "Iterator") return [];
    return [...MAKE_ALIKE.map(name => lend(name, true)), ...lent.map(name => lend(name, false)), ...(names.has("size") ? [statement("$$lendSize();", [], c)] : [])];
  }

  /** The names of those that remain */
  run(): Set<string> {
    const kept = new Set<string>();
    mentions(this.program, part => part.kind === K.Ident && this.named.add(part.str).size < 0, () => true);
    this.makersReturn = this.heard.has("%makers return") || mentions(this.program, part => part.kind === K.Member && part.has(F.Ctor) && mentions(part.b!.a, it => it.kind === K.Return && it.a !== null, it => it.kind !== K.Func), () => true);
    if (this.makersReturn) this.words.add("%makers return");
    for (const [name, c] of this.classes) if (this.stays(c)) kept.add(name);
    for (const s of this.program.list) if (s.kind === K.ExportDefault && s.a!.kind === K.ClassDecl && this.stays(s.a!.a!)) kept.add("default");
    this.kept = new Set<Node>([...this.classes.values()].filter(c => this.stays(c)));
    this.visit(this.program);
    return kept;
  }

  private kept = new Set<Node>();

  private opens(c: Node): boolean {
    const waits = (n: Node | null): boolean => mentions(n, part => part.kind === K.Await || part.kind === K.Yield, part => part.kind !== K.Func);
    return !this.kept.has(c) && (c.str !== "" || !this.stays(c)) && !waits(c.a) && !c.list.some(m => m.has(F.Computed) && waits(m.a));
  }

  private visit(n: Node): Node {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return n;
    const isNamed = n.kind === K.Decl || n.kind === K.Param || n.kind === K.AssignPat || n.kind === K.Assign || ((n.kind === K.Prop || n.kind === K.Member) && !n.has(F.Computed));
    if (isNamed && (n.a!.kind === K.Ident || n.a!.kind === K.Str) && bare(n.b)?.kind === K.Class) this.titles.set(bare(n.b)!, n.a!.str);
    if (n.kind === K.Class && n.str === "" && n.raw !== "") this.titles.set(n, n.raw.slice(1));
    if (n.kind === K.Class) return this.opens(n) ? this.expression(n) : this.inside(n, false);
    if (n.kind === K.Assign && n.op === T.Assign) this.written.add(n.a!);
    if (n.kind === K.Dot && n.has(F.Private) && this.privateName(n.str) !== "") n.a = this.bearing(n, n.str, n.a!);
    if (n.kind === K.Binary && n.a!.kind === K.PrivateName && this.privateName(n.a!.str) !== "") n.b = this.bearing(n, n.a!.str, n.b!);
    if (n.kind === K.Dot && n.has(F.Private) && this.privateName(n.str) !== "") (n.str = this.privateName(n.str)), (n.flags &= ~F.Private);
    if (n.kind === K.PrivateName && this.privateName(n.str) !== "") (n.str = this.privateName(n.str + "?")), (n.kind = K.Str), (n.flags = F.Private);
    if (n.kind === K.Program || n.kind === K.Block || n.kind === K.Case) return this.statements(n);
    each(n, part => this.visit(part));
    if (n.kind !== K.Object || !n.list.some(p => p.kind === K.Prop && isMethod(p) && mentions(p.b!.a, part => part.kind === K.Super, sharesThis))) return n;
    const home = "%home" + n.pos;
    for (const p of n.list) if (p.kind === K.Prop && isMethod(p)) each(p.b!, part => this.withoutSuper(part, home, false));
    return value("(() => { let _0: any; return (_1 = _2); })()", [named(home, n), named(home, n), n], n);
  }

  private privateName(name: string): string {
    return this.privates.findLast(all => all.has(name))?.get(name) ?? "";
  }

  private readonly written = new Set<Node>();

  /** A private member is not inherited. */
  private bearing(n: Node, name: string, of: Node): Node {
    if (this.privateName(name + "!") === "") return of;
    const [kind, brand, maker] = this.privateName(name + "!").split(" "), path = (part: Node | null): string => (part?.kind === K.This ? "this." : part?.kind === K.Ident && !part!.str.startsWith("%") ? part!.str + "." : "");
    const told = n.kind !== K.Dot || this.written.has(n) || n.has(F.Optional) || path(bare(of)) === "" ? "" : " (evaluating '" + path(bare(of)) + name + "')", how = n.kind === K.Dot ? "" : "If";
    const text = kind === "static" ? "Cannot access static private method or accessor" : told === "" ? "" : (kind === "method" ? "Cannot access private method or acessor" : "Cannot access invalid private field") + told;
    const branded = maker === "" ? of : value("$$branded" + how + "(_0, _1, _2, _3)", [of, textOf(brand, n), named(maker, n), textOf(text, n)], n);
    return value("$$bearing" + how + "(_0, _1, _2)", [branded, textOf(this.privateName(name + "?"), n), textOf(text, n)], n);
  }

  private inside(c: Node, isOpened: boolean): Node {
    const names = new Map<string, string>(), mark = "@" + c.pos + "_" + this.id;
    for (const m of c.list) {
      if (m.has(F.Accessor) && isOpened) names.set(m.raw, "@@" + m.raw + mark);
      if (m.kind !== K.Member || !m.has(F.Private)) continue;
      names.set(m.a!.str, isOpened ? "@@" + m.a!.str + mark : "");
      names.set(m.a!.str + "?", "@@" + (isShared(m) && !m.has(F.Static) ? "#" : m.a!.str) + mark);
      names.set(m.a!.str + "!", (!isShared(m) ? "field" : m.has(F.Static) ? "static" : "method") + (m.has(F.Static) ? " @@##" : " @@#") + mark + (this.repeated.has(c) ? " %brand" + c.pos : " "));
    }
    if (c.a !== null) c.a = this.visit(c.a);
    if (c.c !== null) c.c = this.visit(c.c);
    this.privates.push(names);
    for (const m of c.list) this.visit(m);
    for (const m of c.list) if (isOpened && m.kind === K.Member && m.has(F.Private)) m.a!.str = this.privateName(m.a!.str);
    this.privates.pop();
    return c;
  }

  private statements(block: Node): Node {
    if (block.a !== null) block.a = this.visit(block.a);
    const all = block.list.splice(0);
    const classIn = (s: Node): Node | null => {
      const d = s.kind === K.ExportDecl || s.kind === K.ExportDefault ? s.a! : s;
      return d.kind === K.ClassDecl && this.opens(d.a!) ? d.a : null;
    };
    const opened = new Set<string>(all.map(s => classIn(s)?.str ?? ""));
    for (const s of all) {
      const c = classIn(s), d = s.kind === K.ExportDecl ? s.a! : s;
      if (d.kind === K.Interface && opened.has(d.str)) continue;
      if (c === null) {
        block.list.push(this.visit(s));
        continue;
      }
      const name = c.str || "%default";
      if (block === this.program && c.str !== "") this.names.push((s.kind === K.ExportDecl ? "!" : "") + c.str);
      this.titles.set(c, "default");
      const made = this.parts(c, name);
      const first = made.findIndex(each => each.list.at(0)?.a?.str === name);
      if (s.kind === K.ExportDecl) (s.a = made[first]), (made[first] = s);
      if (s.kind === K.ExportDefault) (s.a = named(name, c)), made.push(s);
      block.list.push(...made);
    }
    return block;
  }

  private expression(c: Node): Node {
    const name = c.str || "%class" + c.pos, made = value("(() => { return _0; })()", [named(name, c)], c);
    if (c.str === "" && !this.titles.has(c) && !c.list.some(m => m.kind === K.Member && m.has(F.Static) && m.a!.str === "name")) made.flags |= IS_NAMELESS;
    for (const s of this.parts(c, name).reverse()) made.a!.a!.list.unshift(s);
    return made;
  }

  private withoutSuper(n: Node, home: string, isStatic: boolean): Node {
    if (!sharesThis(n) || n.kind >= K.TypeAlias) return n;
    const isAbove = (part: Node | null): boolean => (part?.kind === K.Dot || part?.kind === K.Index) && part!.a!.kind === K.Super;
    if ((n.kind === K.Assign || n.kind === K.Update || n.kind === K.Unary) && isAbove(bare(n.a))) n.a = bare(n.a);
    if (n.kind === K.Assign && n.op >= T.PlusEq && n.op < T.AndAndEq && n.a!.kind === K.Dot && isAbove(n.a)) {
      const read = value("$$above(_0, " + isStatic + ", this, _1)", [named(home, n), textOf(n.a!.str, n)], n), next = value("_0 + _1", [read, n.b!], n);
      next.op = (n.op - T.PlusEq + T.Plus) as T;
      n.op = T.Assign;
      n.b = next;
    }
    if (n.kind === K.Assign && n.op === T.Assign && isAbove(n.a)) return value("$$setAbove(_0, " + isStatic + ", this, _1, _2)", [named(home, n), n.a!.kind === K.Dot ? textOf(n.a!.str, n) : this.withoutSuper(n.a!.b!, home, isStatic), this.withoutSuper(n.b!, home, isStatic)], n);
    if ((n.kind === K.Assign || n.kind === K.Update || (n.kind === K.Unary && n.op === T.Delete)) && isAbove(n.a)) return n;
    const isCalled = n.kind === K.Call && isAbove(n.a);
    if (n.kind === K.Index && isAbove(n)) n.b = this.withoutSuper(n.b!, home, isStatic);
    if (isAbove(n)) return value("$$above(_0, " + isStatic + ", this, _1)", [named(home, n), n.kind === K.Dot ? textOf(n.str, n) : n.b!], n);
    each(n, part => this.withoutSuper(part, home, isStatic));
    if (!isCalled && !(n.kind === K.Call && n.a!.kind === K.Super)) return n;
    const made = isCalled ? value(n.has(F.Optional) ? "_0?.call(this)" : "$$calledOn(_0, this)", [n.a!], n) : value("$$super(_0, _1)", [named(home, n), named("%target" + home, n)], n);
    (made.kind === K.OptChain ? made.a! : made).list.push(...n.list);
    return made.kind === K.OptChain ? made.a! : made;
  }

  private withoutThis(n: Node, name: string): Node {
    if (n.kind === K.This) return named(name, n);
    if (n.kind === K.NewTarget) return value("void 0", [], n);
    if (sharesThis(n) && n.kind < K.TypeAlias) each(n, part => this.withoutThis(part, name));
    return n;
  }

  private withoutTarget(n: Node, name: string): Node {
    if (n.kind === K.NewTarget) return named(name, n);
    if (sharesThis(n) && n.kind < K.TypeAlias) each(n, part => this.withoutTarget(part, name));
    return n;
  }

  /** Its `this` is `new.target`. What it makes is in a variable, which `super()` sets. */
  private derived(ctor: Node, home: string, title: string, given: Node[]): void {
    const body = ctor.a!.list, self = "%this" + ctor.pos, isSuper = (n: Node): boolean => n.kind === K.Call && n.a!.str === "%$$super", at = body.findIndex(s => s.kind === K.Expr && isSuper(s.a!));
    let count = 0;
    mentions(ctor.a, part => isSuper(part) && ++count < 0, sharesThis);
    const first = ctor.list.findIndex(p => mentions(p, part => part.kind === K.This || part.kind === K.NewTarget || isSuper(part), sharesThis));
    const isPlain = count === 1 && at >= 0 && first < 0 && !body.slice(0, at + 1).some(s => mentions(s, part => part.kind === K.This || part.kind === K.Return, sharesThis));
    const visit = (n: Node, isInner: boolean): Node => {
      if (n.kind === K.This) return isPlain ? named(self, n) : value("$$self(_0)", [named(self, n)], n);
      if (!sharesThis(n) || n.kind >= K.TypeAlias) return n;
      each(n, part => visit(part, isInner || n.kind === K.Func));
      if (n.kind === K.Return && !isInner) n.a = value("$$returned(_0, _1, _2)", [n.a ?? value("void 0", [], n), named(self, n), textOf(title, n)], n);
      if (isPlain || !isSuper(n)) return n;
      n.a!.str = "%$$construct";
      return value("$$equip(_0, (_1 = $$once(_2, _3)))", [named(home, n), named(self, n), n, named(self, n)], n);
    };
    const rest = body.splice(at + 1);
    body.push(...given, ...rest);
    for (const p of first < 0 ? [] : ctor.list.slice(first).reverse()) {
      if (p.a!.kind !== K.Ident) body.unshift(statement("$$thisInPattern();", [], p));
      else if (p.b !== null) body.unshift(statement("if (_0 === void 0) _1 = _2;", [named(p.a!.str, p), named(p.a!.str, p), p.b], p)), (p.b = null);
    }
    visit(this.withoutTarget(ctor.a!, "%target" + home), false);
    if (isPlain) body[at] = statement("const _0 = _1;", [named(self, ctor), body[at].a!], body[at]);
    else body.unshift(statement("let _0: any = $$unset();", [named(self, ctor)], ctor));
    body.unshift(statement("const _0 = this;", [named("%target" + home, ctor)], ctor));
    const last = statement("(function () { return _0; });", [isPlain ? named(self, ctor) : value("$$self(_0)", [named(self, ctor)], ctor)], ctor).a!.a!.list[0];
    last.pos = last.end = ctor.end - 1;
    body.push(last);
  }

  /** The first statement gives `name` its value. */
  private parts(c: Node, name: string): Node[] {
    this.opened.push(c.pos);
    const before = this.borrowed(c);
    this.inside(c, true);
    const self = (): Node => named(name, c), nothing = (): Node => value("void 0", [], c), after: Node[] = [], fields: Node[] = [];
    const members = value("{}", [], c), statics = value("{}", [], c), real = c.list.filter(m => m.kind !== K.Member || !(m.has(F.Abstract | F.Declare | F.IndexSig) || m.b?.has(F.Declare) === true || (m.b?.kind === K.Func && m.b!.a === null)));
    const ctor = real.find(m => m.has(F.Ctor))?.b ?? null, params = ctor?.list ?? [], optional = params.findIndex(p => p.b !== null || p.has(F.Rest));
    const decorated = c.c !== null || real.some(m => m.list.length > 0), notes = "%notes" + c.pos;
    const define = (on: Node, m: Node, key: Node, init: Node): Node => statement((m.has(F.Computed) || key.kind !== K.Str || isOdd(key.str) ? "$$defineBy" : "$$define") + "(_0, _1, _2);", [on, key, init], m);
    const own = real.filter(m => m.kind === K.Member && !isMethod(m) && !m.has(F.Static | F.Ctor)), keys = [...params.filter(p => p.has(F.ParamProp)), ...own].map(m => m.a!.str);
    const isCalm = (m: Node): boolean => {
      const later = keys.slice(keys.indexOf(m.a!.str)), called = new Set<Node>();
      mentions(m.b, part => (part.kind === K.Call || part.kind === K.Tagged) && called.add(bare(part.a)!).size < 0, () => true);
      const isRead = (part: Node): boolean => part.kind === K.Dot && part.a!.kind === K.This && keys.includes(part.str) && !later.includes(part.str) && !called.has(part);
      return bare(m.b)?.kind === K.Func || !mentions(m.b, part => part.kind === K.This || part.kind === K.Super, part => sharesThis(part) && !isRead(part));
    };
    const returns = c.a !== null && this.makersReturn && real.some(m => m.has(F.Private));
    const mayGoOn = c.a !== null && ctor?.a?.list.some(s => s.kind === K.Expr && s.a!.kind === K.Call && s.a!.a!.kind === K.Super) === false;
    const areQuick = !returns && !mayGoOn && (own.every(m => this.isInert(m.b)) || !this.mayBeSeen(c)) && !decorated && !(c.a !== null && this.hasProxies) && keys.length <= 32 && new Set<string>(keys).size === keys.length && own.every(m => !m.has(F.Computed) && !m.has(F.Accessor) && m.a!.kind === K.Ident && isCalm(m));
    const isEarly = real.some(m => m.has(F.Computed) && mentions(m.a, part => [K.Call, K.New, K.Tagged].includes(part.kind) || (part.kind === K.Ident && part.str === name), () => true));
    const first = (): Node => (isEarly ? named("%early" + c.pos, c) : self());
    const isSteady = !isEarly && real.every(m => !m.has(F.Computed) || m.a!.kind <= K.Str || m.a!.kind === K.Ident || (m.a!.kind === K.Dot && m.a!.a!.kind === K.Ident));
    const isBranded = this.repeated.has(c) && real.some(m => m.has(F.Private)), brand = (): Node => named("%brand" + c.pos, c);
    if (isBranded) before.push(statement("const _0 = _1;", [brand(), first()], c), statement("$$brand(_0, _1, _2);", [brand(), textOf("@@##@" + c.pos + "_" + this.id, c), brand()], c));
    if (isBranded) fields.push(statement("$$brand(this, _0, _1);", [textOf("@@#@" + c.pos + "_" + this.id, c), brand()], c));
    else if (real.some(m => m.has(F.Private) && isShared(m) && !m.has(F.Static))) fields.push(statement((returns ? "$$defineOnce" : "$$define") + "(this, _0, true);", [textOf("@@#@" + c.pos + "_" + this.id, c)], c));
    for (const p of params) if (p.has(F.ParamProp) && !areQuick) fields.push(statement("$$define(this, _0, void 0);", [textOf(p.a!.str, p)], p));
    if (decorated) before.push(statement("const _0 = $$notes();", [named(notes, c)], c)), fields.unshift(statement("$$begin(_0, this);", [named(notes, c)], c));
    for (const m of real) {
      const isStatic = m.has(F.Static) || m.kind === K.StaticBlock;
      if (m.b !== null && (isMethod(m) || m.has(F.Ctor) || m.kind === K.StaticBlock)) each(m.b, part => this.withoutSuper(part, name, isStatic));
      else if (m.b !== null) m.b = this.withoutSuper(m.b, name, isStatic);
      if (m.kind === K.StaticBlock) after.push(byItself(this.withoutThis(m.b!.a!, name)));
      if (m.kind === K.StaticBlock || m.has(F.Ctor)) continue;
      const kept = "%key" + m.pos, isKept = m.has(F.Computed) && (!isMethod(m) || m.list.length > 0 || !isSteady);
      if (isKept) before.push(statement("const _0 = $$keyFor(_1);", [named(kept, m), m.a!], m));
      const key = (): Node => (isKept ? named(kept, m) : m.a!.kind === K.Ident ? textOf(m.a!.str, m) : m.a!);
      const kind = m.has(F.Accessor) ? "accessor" : m.has(F.Getter) ? "getter" : m.has(F.Setter) ? "setter" : isMethod(m) ? "method" : "field", place = real.indexOf(m);
      if (m.list.length > 0) {
        const list = value("[]", [], m);
        list.list.push(...m.list);
        before.push(statement("$$note(_0, " + place + ", _1, _2, _3, " + isStatic + ");", [named(notes, c), list, textOf(kind, m), key()], m));
      }
      const property = (flags: int, f: Node): void => {
        const p = new Node(K.Prop, m.pos);
        [p.end, p.flags, p.a, p.b] = [m.end, flags | (m.flags & F.Computed), isKept ? named(kept, m) : m.a!.kind === K.Ident ? named(m.a!.str, m) : m.a!, f];
        (isStatic ? statics : members).list.push(p);
      };
      if (isMethod(m)) {
        if (!m.has(F.Computed)) (m.b!.raw = m.a!.str.startsWith("@@#") ? m.a!.str.slice(2, m.a!.str.indexOf("@", 2)) : nameByKey(m.a!)), (m.b!.str = "");
        property(m.flags & (F.Method | F.Getter | F.Setter), m.b!);
        continue;
      }
      const f = bare(m.b), store = "@@" + m.raw + "@" + c.pos + "_" + this.id;
      if (f?.kind === K.Func && f!.str === "" && !m.has(F.Computed)) f!.raw ||= nameByKey(m.a!);
      const isNameless = m.has(F.Computed) && ((f?.kind === K.Func && f!.str === "") || f?.has(IS_NAMELESS) === true);
      const written = isNameless ? value('$$calledBy(_0, _1, "")', [m.b!, key()], m) : (m.b ?? nothing()), init = m.list.length === 0 ? written : value("$$initial(_0, " + place + ", this, _1)", [named(notes, c), written], m);
      if (m.has(F.Accessor)) property(F.Getter, m.c!), property(F.Setter, m.d!);
      const made = m.has(F.Accessor) ? statement("$$define(this, _0, _1);", [textOf(store, m), init], m) : define(value("this", [], m), m, key(), init);
      if (areQuick && !isStatic) made.a!.a!.str = "%$$initialize";
      else if (returns && !isStatic && m.has(F.Private) && !m.has(F.Accessor)) made.a!.a!.str = "%$$defineOnce";
      const all = areQuick && !isStatic && m.b === null ? [] : m.list.length === 0 ? [made] : [made, statement("$$defined(_0, " + place + ", this);", [named(notes, c)], m)];
      for (const s of all) (isStatic ? after : fields).push(isStatic ? this.withoutThis(s, name) : s);
    }
    if (ctor !== null) {
      const body = ctor.a!.list, given = params.filter(p => p.has(F.ParamProp)).map(p => {
        const s = statement("this.a = _0;", [named(p.a!.str, p)], p);
        s.a!.a!.str = p.a!.str;
        return s;
      });
      for (const p of params) (p.flags &= ~(F.ParamProp | F.Readonly)), (p.op = 0);
      if (c.a !== null) this.derived(ctor, name, c.str || (this.titles.get(c) ?? ""), given);
      else for (const s of given.reverse()) body.unshift(s);
      ctor.flags &= ~(F.Ctor | F.Derived | F.HasSuper | F.Method);
      ctor.str = "";
    }
    const init = fields.length === 0 ? nothing() : value("function (this: any) {}", [], c);
    if (fields.length > 0) init.a!.list.push(...fields);
    const title = textOf((c.str || (this.titles.get(c) ?? "")).replace("%own.", ""), c), begins = (decorated ? "let _0: any" : "const _0") + " = $$class(_1, ";
    const made = [statement(begins + (optional < 0 ? params.length : optional) + ", " + (c.a !== null) + ", _2);", [first(), title, c.a ?? nothing()], c), ...before];
    if (isEarly) made.push(statement((decorated ? "let _0: any" : "const _0") + " = _1;", [self(), first()], c));
    made.push(statement("$$fill(_0, _1, _2, _3, _4, _5);", [self(), members, statics, ctor ?? nothing(), init, textOf(areQuick ? keys.join("\0") : "", c)], c));
    made.push(statement("$$noteSource(_0, " + c.pos + ", " + c.end + ");", [self()], c));
    if (decorated) made.unshift(statement("const _0: any = [];", [named(notes + "of", c)], c)), made[0].list[0].b!.list.push(...(c.c?.list ?? []));
    if (decorated) made.push(statement("_0 = $$decorated(_1, _2, _3);", [self(), self(), named(notes, c), named(notes + "of", c)], c));
    if (decorated) after.push(statement("$$complete(_0, _1);", [named(notes, c), self()], c));
    return [...made, ...after];
  }
}
