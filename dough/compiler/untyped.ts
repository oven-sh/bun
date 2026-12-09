"use dough";
// The last resort for a program that TypeScript has accepted: it is taken for the JavaScript that it is.
import { F, K, Node, T } from "./ast.ts";
import { IS_TOLD } from "./marks.ts";
import { parseModule } from "./parser.ts";
import { each } from "./plainer.ts";

const enum Sort {
  Unknown,
  Number,
  Text,
  Truth,
}

function named(name: string, at: Node, ...targs: Node[]): Node {
  const t = new Node(K.TRef, at.pos);
  [t.str, t.end] = [name, at.pos];
  if (targs.length > 0) t.more().targs.push(...targs);
  return t;
}

function returnsValue(n: Node | null): boolean {
  if (n === null || n.kind === K.Func || n.kind === K.Class) return false;
  return (n.kind === K.Return && n.a !== null) || [n.a, n.b, n.c, n.d, ...n.list].some(returnsValue);
}

function resultOf(f: Node): Node | null {
  const any = named("any", f);
  if (f.has(F.Ctor | F.Setter)) return null;
  if (f.has(F.Star)) return named(f.has(F.Async) ? "AsyncGenerator" : "Generator", f, any);
  if (f.has(F.Async)) return named("Promise", f, any);
  return f.b?.kind === K.TRef && f.b!.str === "never" && f.a?.kind === K.Block && !returnsValue(f.a) ? f.b : any;
}

/** What it makes, whatever the values are. `x - y` is a number unless the program has bigints. */
function sortOf(e: Node, name: string, own: Sort, hasBig: boolean): Sort {
  const of = (part: Node): Sort => sortOf(part, name, own, hasBig);
  switch (e.kind) {
    case K.Num:
      return Sort.Number;
    case K.Str:
    case K.Template:
      return Sort.Text;
    case K.True:
    case K.False:
      return Sort.Truth;
    case K.Ident:
      return e.str === name ? own : e.str === "Infinity" || e.str === "NaN" ? Sort.Number : Sort.Unknown;
    case K.As:
    case K.NonNull:
      return of(e.a!);
    case K.Cond:
      return of(e.b!) === of(e.c!) ? of(e.b!) : Sort.Unknown;
    case K.Unary:
      return e.op === T.Bang ? Sort.Truth : e.op === T.Plus || ((e.op === T.Minus || e.op === T.Tilde) && (!hasBig || of(e.a!) === Sort.Number)) ? Sort.Number : Sort.Unknown;
    case K.Call:
      return e.a!.kind === K.Dot && e.a!.a!.kind === K.Ident && e.a!.a!.str === "Math" ? Sort.Number : Sort.Unknown;
    case K.Binary: {
      const a = of(e.a!), b = of(e.b!);
      if (e.op === T.Plus) return a === Sort.Text || b === Sort.Text ? Sort.Text : a === Sort.Number && b === Sort.Number ? Sort.Number : Sort.Unknown;
      if (e.op <= T.Caret) return !hasBig || a === Sort.Number || b === Sort.Number ? Sort.Number : Sort.Unknown;
      return Sort.Truth;
    }
    default:
      return Sort.Unknown;
  }
}

function mentions(n: Node | null, fits: (part: Node) => boolean): boolean {
  return n !== null && (fits(n) || [n.a, n.b, n.c, n.d, ...n.list].some(part => mentions(part, fits)));
}

/** All that is assigned to the variable `d` below `scope` is like what it begins with. */
function staysAlike(d: Node, scope: Node, hasBig: boolean): boolean {
  const name = d.a!.str, sort = d.b === null || d.a!.kind !== K.Ident ? Sort.Unknown : sortOf(d.b, "", Sort.Unknown, hasBig);
  const isIt = (n: Node): boolean => n.kind === K.Ident && n.str === name;
  const differs = (n: Node): boolean => {
    if (n.kind === K.ForOf || n.kind === K.ForIn) return n.a!.kind !== K.Var && mentions(n.a, isIt);
    if (n.kind === K.Update) return isIt(n.a!) && sort !== Sort.Number;
    if (n.kind !== K.Assign) return false;
    if (n.a!.kind === K.ArrayPat || n.a!.kind === K.ObjectPat || n.a!.kind === K.As || n.a!.kind === K.NonNull) return mentions(n.a, isIt);
    if (!isIt(n.a!)) return false;
    if (n.op === T.Assign || n.op >= T.AndAndEq) return sortOf(n.b!, name, sort, hasBig) !== sort;
    return n.op === T.PlusEq ? sort === Sort.Truth || (sort === Sort.Number && sortOf(n.b!, name, sort, hasBig) !== sort) : sort !== Sort.Number;
  };
  return sort !== Sort.Unknown && !mentions(scope, differs);
}

const QUESTIONS = "$kindOf $hasMember $isPromise $takes $isIterable $classNameOf $orderOf $inheritedBy $isClass $hasOwn $hasAnywhere $numberOfClass $fits $visitFields".split(" ");

export function isQuestion(name: string): boolean {
  return QUESTIONS.includes(name);
}

export function isPrepared(f: Node | null): boolean {
  return mentions(f, n => n.kind === K.Ident && n.str === "$isDynamic");
}

/** The function of the library wants to know of a parameter what only a type can tell. */
export function asksAbout(f: Node, name: string): boolean {
  const isIt = (n: Node | null | undefined): boolean => n?.kind === K.Ident && n!.str === name;
  if (mentions(f, n => n.kind === K.Call && n.a!.str === "$isDynamic" && isIt(n.list.at(0)))) return false;
  return mentions(f.a, n => (n.kind === K.Call ? (isQuestion(n.a!.str) || n.a!.str === "isArray") && isIt(n.list.at(0)) : n.kind === K.Binary && n.op === T.In && n.a!.kind === K.Str && n.a!.str.startsWith("$") && isIt(n.b)));
}

const COMMON =
  "constructor length name prototype value done next return throw then get set writable enumerable configurable toString valueOf toJSON toLocaleString hasOwnProperty isPrototypeOf propertyIsEnumerable __proto__ message status reason " +
  "@@iterator @@asyncIterator @@dispose @@asyncDispose @@toPrimitive @@toStringTag @@hasInstance @@species @@@inspect";

/** `groups` gets the names that are found in one object. */
export function namesOfProperties(program: Node, into: Set<string>, groups: string[][]): void {
  const isPlain = (name: string): boolean => name !== "" && !"0123456789".includes(name[0]) && !name.startsWith("@@") && !name.includes("\0");
  const nameOf = (n: Node): string => {
    const isDefined = n.kind === K.Call && (n.a!.str === "%$$define" || n.a!.str === "%$$initialize");
    const key = (n.kind === K.Prop || n.kind === K.Member) && !n.has(F.Computed) ? n.a : n.kind === K.Index ? n.b : n.kind === K.Binary && n.op === T.In ? n.a : isDefined ? n.list[1] : null;
    if (n.kind === K.Dot) return n.str;
    if (key?.kind === K.Ident && n.kind !== K.Index && n.kind !== K.Binary) return key!.str.slice(key!.str.startsWith("get ") || key!.str.startsWith("set ") ? 4 : 0);
    return key?.kind === K.Str && (isPlain(key!.str) || key!.has(F.Private) || isDefined) ? key!.str : "";
  };
  const families = new Map<string, string[]>(), bases = new Map<string, string>(), methods = new Set<string>();
  const gather = (n: Node | null, all: string[]): void => {
    if (n === null || n.kind >= K.TypeAlias) return;
    if (n.kind === K.Dot && n.a!.kind === K.This) all.push(n.str);
    for (const part of [n.a, n.b, n.c, n.d, ...n.list]) gather(part, all);
  };
  const visit = (n: Node): Node => {
    if (n.kind === K.Interface || n.kind === K.TObject) groups.push(n.list.filter(m => m.a?.kind === K.Ident && !m.has(F.Computed)).map(m => m.a!.str));
    if (n.kind === K.TypeAlias) each(n, visit);
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return n;
    into.add(nameOf(n));
    if (n.kind === K.Object) groups.push(n.list.map(nameOf));
    if ((n.kind === K.Decl || n.kind === K.Assign) && n.b?.kind === K.Call && n.b!.a!.str === "%$$class") bases.set(n.a!.str, n.b!.list[3].str);
    if (n.kind === K.Call && n.a!.str === "%$$fill") {
      const all = n.list[5].str.split("\0");
      for (const name of all) into.add(name);
      for (const m of n.list[1].list) methods.add(nameOf(m));
      gather(n, all);
      for (const name of families.get(bases.get(n.list[0].str) ?? "") ?? []) all.push(name);
      groups.push(all.filter(name => !methods.has(name)));
      families.set(n.list[0].str, all);
    }
    each(n, visit);
    return n;
  };
  visit(program);
  for (const name of COMMON.split(" ")) into.add(name);
}

/** Names that are found together differ in their last four bits, where that can be had. */
export function numbered(names: Set<string>, groups: string[][], into: Map<string, int>): void {
  const near = new Map<string, Set<string>>(), colors = new Map<string, int>(), counts = new Int32Array(16);
  for (const group of groups) {
    for (const name of group.length > 100 ? [] : group) {
      if (!near.has(name)) near.set(name, new Set<string>());
      for (const other of group) near.get(name)!.add(other);
    }
  }
  counts[0] = 1;
  for (const name of [...names].filter(it => it !== "").sort((a, b) => (near.get(b)?.size ?? 0) - (near.get(a)?.size ?? 0))) {
    const taken = new Int32Array(16);
    for (const other of near.get(name) ?? new Set<string>()) if (colors.has(other)) taken[colors.get(other)!]++;
    let best = 0;
    for (let color = 1; color < 16; color++) if (taken[color] < taken[best] || (taken[color] === taken[best] && counts[color] < counts[best])) best = color;
    colors.set(name, best);
    into.set(name, counts[best]++ * 16 + best);
  }
}

export const INVOKES = "%invoke ";
export const WHERE = new Node(K.Ident, 0);
WHERE.str = "%where";

/** What calls the method `name` of its first argument */
export function invoker(name: string, names: string[], isList: boolean, pos: i32): Node {
  const f = parseModule(`function f(it: any, where: string, ${names.map(each => each + ": any").join()}): any { return it.m(${(isList ? "..." : "") + names.join()}); }`, true).list[0].a!;
  const place = (n: Node): Node => {
    n.pos = n.end = pos;
    if (n.kind === K.Dot || n.kind === K.Ident) n.str = n.kind === K.Dot ? name : "%" + n.str;
    each(n, place);
    return n;
  };
  return place(f);
}

const PLAIN = "number string boolean Int8Array Uint8Array Int16Array Uint16Array Int32Array Uint32Array Float32Array Float64Array".split(" ");

/** What takes one test to find out. Null for all other types. */
function plainType(t: Node | null, program: Node, depth: int = 0): Node | null {
  if (t === null || depth > 6) return null;
  if (t.kind === K.TLit) return t.a!.kind === K.Str ? named("string", t) : t.a!.kind === K.Num ? named("number", t) : null;
  if (t.kind === K.TUnion) {
    const isNothing = (m: Node): boolean => m.kind === K.TRef && (m.str === "null" || m.str === "undefined"), some = t.list.filter(m => !isNothing(m)).map(m => plainType(m, program, depth + 1));
    if (some.length === 0 || some.some(m => m?.kind !== K.TRef || m!.str !== some[0]!.str)) return null;
    if (some.length === t.list.length) return some[0];
    const either = new Node(K.TUnion, t.pos);
    either.end = t.end;
    either.list.push(some[0]!, ...t.list.filter(isNothing));
    return either;
  }
  if (t.kind !== K.TRef || t.targs.length > 0) return null;
  const all = program.list.map(s => (s.kind === K.ExportDecl ? s.a! : s)).filter(s => (s.kind === K.ClassDecl ? s.a!.str : s.kind === K.TypeAlias || s.kind === K.Interface || s.kind === K.Enum ? s.str : "") === t.str);
  if (all.length === 0) return PLAIN.includes(t.str) ? t : null;
  if (all.length > 1 || mentions(program, n => n.targs.some(p => p.kind === K.TParam && p.str === t.str))) return null;
  return all[0].kind === K.TypeAlias ? plainType(all[0].a, program, depth + 1) : all[0].kind === K.ClassDecl && all[0].a!.targs.length === 0 ? t : null;
}

function isPlainValue(e: Node): boolean {
  return sortOf(e, "", Sort.Unknown, true) !== Sort.Unknown || (e.kind === K.New && e.a!.kind === K.Ident && PLAIN.includes(e.a!.str));
}

export function withoutDoubted(n: Node, isDoubted: (n: Node) => boolean): Node {
  if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return n;
  if (isDoubted(n) && n.kind === K.Func) n.b = resultOf(n);
  else if (isDoubted(n)) n.c = named("any", n);
  if (isDoubted(n) && n.kind === K.Param && n.has(F.Rest)) {
    const list = new Node(K.TArray, n.pos);
    [list.a, list.end, list.flags] = [n.c, n.pos, F.Rest];
    n.c = list;
  }
  each(n, part => withoutDoubted(part, isDoubted));
  return n;
}

/** `keepsPlain`: what takes one test stays. `applies`: to a statement at the top */
export function withoutTypes(program: Node, holdsAll: boolean, keepsPlain: boolean, applies: (top: Node) => boolean): void {
  const loose: Node[] = [], less = (t: Node | null, at: Node): Node => (keepsPlain ? plainType(t, program) : null) ?? named("any", at);
  const hasBig = mentions(program, n => n.kind === K.BigInt || n.str === "BigInt" || n.str === "bigint");
  const visit = (n: Node, scope: Node): Node => {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return n;
    if (n.kind === K.As && n.has(IS_TOLD)) return visit(n.a!, scope);
    const inner = n.kind === K.Func ? n : scope;
    if (n.kind === K.Var && n.op !== T.Using) for (const d of n.list) d.c = (n.op === T.Const && d.b !== null && !holdsAll) || d.a!.kind !== K.Ident || staysAlike(d, scope, hasBig) ? null : d.b === null ? named("any", d) : less(d.c, d);
    if (n.kind === K.ForOf || n.kind === K.ForIn) {
      if (n.a!.kind === K.Var) for (const d of n.a!.list) visit(d.a!, scope);
      else n.a = visit(n.a!, scope);
      return (n.b = visit(n.b!, scope)), (n.d = visit(n.d!, scope)), n;
    }
    each(n, part => visit(part, inner));
    if (n.kind === K.Func || n.kind === K.Class || n.kind === K.Call || n.kind === K.Tagged) n.more().targs.length = 0;
    if (n.kind === K.Member || n.kind === K.Param) n.flags &= ~F.Readonly;
    if (n.kind === K.Func) n.b = n.has(F.Ctor | F.Setter | F.Star | F.Async) || !keepsPlain ? resultOf(n) : (plainType(n.b, program) ?? resultOf(n));
    else if (n.kind === K.As) n.b = named("any", n);
    else if (n.kind === K.Member && !n.has(F.Method | F.Getter | F.Setter | F.Ctor)) n.c = n.c === null && n.b !== null && keepsPlain && isPlainValue(n.b) ? null : less(n.c, n);
    else if (n.kind === K.Decl && n.c !== null) n.c = less(n.c, n);
    else if (n.kind === K.Class) n.more().list2.length = 0;
    const given = n.kind === K.New ? n : n.kind === K.Class ? n.b : null;
    for (let i = 0; given !== null && i < given.targs.length; i++) given.more().targs[i] = named("any", n);
    if (n.kind !== K.Param) return n;
    n.c = n.has(F.Rest) || n.a!.kind !== K.Ident ? named("any", n) : n.c === null && n.b !== null && keepsPlain && isPlainValue(n.b) ? null : less(n.c, n);
    if (!n.has(F.Rest)) return n;
    const list = new Node(K.TArray, n.pos);
    [list.a, list.end, list.flags] = [n.c, n.pos, F.Rest];
    n.c = list;
    return n;
  };
  for (const top of program.list.filter(applies)) {
    const s = top.kind === K.ExportDecl ? top.a! : top;
    if ((s.kind === K.TypeAlias && plainType(s.a, program) === null) || s.kind === K.Interface) loose.push(s);
    else visit(top, program);
  }
  for (const s of loose) {
    [s.kind, s.a] = [K.TypeAlias, named("any", s)];
    s.list.length = s.more().list2.length = 0;
  }
}
