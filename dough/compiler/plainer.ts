"use dough";
// Writes what ordinary programs say in words that the later passes know. What comes out is checked like anything else.
import { BY_KEY, F, IS_NAMELESS, K, Node, PERHAPS, SURELY, T, isReserved } from "./ast.ts";
import { WAS_METHOD } from "./marks.ts";
import { declaredNames, defaultNameIn } from "./names.ts";
import { parseModule } from "./parser.ts";

export function each(n: Node, visit: (part: Node) => Node): void {
  if (n.a !== null) n.a = visit(n.a);
  if (n.b !== null) n.b = visit(n.b);
  if (n.c !== null) n.c = visit(n.c);
  if (n.d !== null) n.d = visit(n.d!);
  for (let i = 0; i < n.list.length; i++) n.list[i] = visit(n.list[i]);
  for (let i = 0; i < n.targs.length; i++) n.more().targs[i] = visit(n.targs[i]);
  for (let i = 0; i < n.list2.length; i++) n.more().list2[i] = visit(n.list2[i]);
}

function find(n: Node, fits: (part: Node) => boolean, enters: (part: Node) => boolean): Node | null {
  for (const part of [n.a, n.b, n.c, n.d, ...n.list, ...n.targs, ...n.list2]) {
    const found = part === null || fits(part) ? part : enters(part) ? find(part, fits, enters) : null;
    if (found !== null) return found;
  }
  return null;
}

/** The statements of `text`, at the place of `at`, with `parts[i]` for the name `$i` */
function written(text: string, at: Node, parts: Node[]): Node[] {
  const visit = (n: Node): Node => {
    if ((n.kind === K.Ident || n.kind === K.TRef) && n.str.length === 2 && n.str >= "$0" && n.str <= "$9") return parts[n.str.charCodeAt(1) - 48];
    n.pos = at.pos;
    n.end = at.end;
    each(n, visit);
    return n;
  };
  return parseModule(text, true).list.map(visit);
}

function sharesThis(n: Node): boolean {
  return n.kind !== K.Class && (n.kind !== K.Func || n.has(F.Arrow));
}

function thisIn(p: Node): Node | null {
  return p.kind === K.Prop && p.b!.kind === K.Func && !p.b!.has(F.Arrow) ? find(p.b!, n => n.kind === K.This, sharesThis) : null;
}

/** The first `this` that means the literal */
export function firstThis(literal: Node): Node | null {
  return literal.list.map(thisIn).find(n => n !== null) ?? null;
}

function assigns(n: Node, name: string): boolean {
  if (![K.Assign, K.Update, K.ForOf, K.ForIn].includes(n.kind) || n.a!.kind === K.Var) return false;
  return n.a!.str === name || find(n.a!, part => part.str === name, () => true) !== null;
}

/** `let f = () => {}` that is never given anything else */
export function fixFunctions(program: Node): void {
  const isFixed = (d: Node): boolean => d.a!.kind === K.Ident && d.b?.kind === K.Func && find(program, n => assigns(n, d.a!.str), () => true) === null;
  const visit = (n: Node): Node => {
    if (n.kind === K.Var && n.op === T.Let && n.list.every(isFixed)) n.op = T.Const;
    each(n, visit);
    return n;
  };
  visit(program);
}

export function usesThis(decl: Node): boolean {
  const visit = (n: Node | null): boolean => {
    if (n === null || (n.kind === K.Func && n !== decl && !n.has(F.Arrow))) return false;
    return n.kind === K.This || n.kind === K.Super || visit(n.a) || visit(n.b) || visit(n.c) || visit(n.d) || n.list.some(visit);
  };
  return visit(decl);
}

/** Begins `raw` of a function that stands for a bound one. Its length and its kind follow. */
export const BOUND = "%bound ";

/** `x.m.bind(x)`, where `m` can only be a method and `x` stays */
export function isBound(n: Node, program: Node): boolean {
  const method = n.kind === K.Call && n.a!.kind === K.Dot && n.a!.str === "bind" && n.list.length === 1 ? n.a!.a! : null, self = n.list.at(0);
  if (method?.kind !== K.Dot || method!.a!.kind !== self!.kind || method!.a!.str !== self!.str || (self!.kind !== K.This && self!.kind !== K.Ident)) return false;
  const isNamed = (part: Node): boolean => (part.kind === K.Member || part.kind === K.Prop || part.kind === K.TMember || part.kind === K.Param) && part.a?.str === method!.str;
  const isOther = (part: Node): boolean => (isNamed(part) && (part.kind === K.Prop || !part.has(F.Method))) || assigns(part, method!.str) || (self!.kind === K.Ident && part.a?.kind !== K.Dot && part.a?.kind !== K.Index && assigns(part, self!.str));
  const isMade = (part: Node): boolean => part.kind === K.Decl && part.a!.str === self!.str && part.b?.kind === K.New && find(program, other => other !== part && binds(other, self!.str), () => true) === null;
  return find(program, isOther, () => true) === null && find(program, isNamed, () => true) !== null && (self!.kind === K.This || find(program, isMade, () => true) !== null);
}

/** No method that it can mean takes more than `type` passes on. */
export function passesAll(n: Node, type: Node, program: Node): boolean {
  const name = n.a!.a!.str, has = (c: Node): boolean => c.kind === K.Class && c.list.some(m => m.a?.str === name);
  const takesMore = (f: Node): boolean => f.list.filter(p => p.a!.kind !== K.This).length > type.list.length || f.list.some(p => p.has(F.Rest)) || find(f, part => part.kind === K.Ident && part.str === "arguments", () => true) !== null;
  const isAlone = program.list.every(s => (s.kind === K.Import ? !s.str.startsWith(".") && !s.str.startsWith("/") : s.kind !== K.ExportNamed && ((s.kind !== K.ExportDecl && s.kind !== K.ExportDefault) || find(s, has, () => true) === null)));
  return isAlone && (type.list.some(p => p.has(F.Rest)) || find(program, part => part.kind === K.Member && part.a?.str === name && part.b?.kind === K.Func && takesMore(part.b!), () => true) === null);
}

export function withoutBind(n: Node, type: Node, program: Node): Node {
  const f = written(`() => $0(${type.list.map(p => (p.has(F.Rest) ? "..." : "") + p.a!.str).join()});`, n, [n.a!.a!])[0].a!;
  f.list.push(...type.list);
  const name = n.a!.a!.str, sorts = new Set<string>();
  const sortOf = (m: Node): string => {
    const all = m.list.filter(p => p.a!.kind !== K.This), first = all.findIndex(p => p.b !== null || p.has(F.Rest));
    return (first < 0 ? all.length : first) + " " + (m.has(F.Async) ? "Async" : "") + (m.has(F.Star) ? "Generator" : "");
  };
  find(program, part => part.kind === K.Member && part.a?.str === name && part.b?.a != null && sorts.add(sortOf(part.b!)).size < 0, () => true);
  f.raw = BOUND + (sorts.size === 1 ? [...sorts][0] : "?") + ".bound " + name;
  return f;
}

const GLOBALS = ["globalThis", "Symbol", "Reflect", "Object", "Array", "Math", "Number", "String", "JSON", "Promise", "undefined", "NaN", "Infinity"];

/** Nobody can tell whether it has been evaluated, if `__PURE__` is believed. */
export function isPure(n: Node, src: string, isSet: (name: string) => boolean): boolean {
  const all = (parts: Node[]): boolean => parts.every(part => isPure(part, src, isSet));
  if (n.kind <= K.Str || n.kind === K.Regex || n.kind === K.Func || (n.kind >= K.Null && n.kind <= K.False)) return true;
  if (n.kind === K.Ident) return GLOBALS.includes(n.str) || isSet(n.str);
  if (n.kind === K.Dot) return n.a!.kind === K.Ident && GLOBALS.includes(n.a!.str) && n.a!.str !== "undefined" && !isSet(n.a!.str);
  if (n.kind === K.As) return all([n.a!]);
  if (n.kind === K.Array) return all(n.list);
  if (n.kind === K.Object) return n.list.every(p => p.kind === K.Prop && !p.has(F.Computed) && all([p.b!]));
  if (n.kind === K.Unary) return n.op === T.Typeof ? n.a!.kind === K.Ident || all([n.a!]) : n.op === T.Bang ? all([n.a!]) : n.a!.kind === K.Num && n.op !== T.Delete;
  if (n.kind === K.Logical) return n.op === T.AndAnd && n.a!.kind === K.Binary && n.a!.a!.op === T.Typeof && n.b!.kind === K.Binary && n.b!.op === T.In ? all([n.a!, n.b!.a!, n.b!.b!]) : all([n.a!, n.b!]);
  if (n.kind === K.Binary) return (n.op === T.EqEqEq || n.op === T.NotEqEq) && all([n.a!, n.b!]);
  if (n.kind === K.Cond) return all([n.a!, n.b!, n.c!]);
  return saysPure(n, src) && all(n.list);
}

function saysPure(n: Node, src: string): boolean {
  const before = src.slice(Math.max(0, n.pos - 24), n.pos).trimEnd();
  return (n.kind === K.Call || n.kind === K.New) && ["@__PURE__ */", "#__PURE__ */", "@__PURE__*/", "#__PURE__*/"].some(end => before.endsWith(end));
}

/** A call that Bun may leave out, as nothing is done with its value */
export function leftOut(n: Node, src: string, isUnused: boolean): Node | null {
  if (isUnused && saysPure(n, src)) return n;
  let found: Node | null = null;
  const keeps = [K.Call, K.New, K.Assign, K.Func, K.Class, K.Await, K.Yield, K.Tagged].includes(n.kind);
  if (n.kind < K.TypeAlias) each(n, part => ((found ??= leftOut(part, src, n.kind === K.Expr || (n.kind === K.Unary && n.op === T.Void) || (n.kind === K.Seq && part !== n.list.at(-1)) || (n.kind === K.For && part !== n.b) || (isUnused && !keeps))), part));
  return found;
}

function binds(n: Node, name: string): boolean {
  if (n.kind === K.Func || n.kind === K.Class) return n.str === name;
  const isPattern = n.kind === K.Decl || n.kind === K.Param, target = isPattern ? n.a! : n.kind === K.Try ? n.b : null;
  return target !== null && ((target.kind === K.Ident && target.str === name) || (target.kind !== K.Ident && find(target, part => part.kind === K.Ident && part.str === name, () => true) !== null));
}

/** The statement of `block` that declares `name` and nothing else */
export function declarationOf(block: Node, name: string): Node | null {
  return block.list.find(s => s.kind === K.Var && s.list.length === 1 && s.list[0].a!.kind === K.Ident && s.list[0].a!.str === name && s.list[0].b !== null) ?? null;
}

/** A function keeps `name` before it has a value, so that is tested where it is used. */
export function declareEarly(block: Node, name: string): void {
  const s = declarationOf(block, name), d = s?.list[0];
  if (s === null || s.op !== T.Const || d!.c === null || find(block, n => n !== d && binds(n, name), () => true) !== null) return;
  const visit = (n: Node): Node => {
    if (n.kind === K.Ident && n.str === name) return written("$0!;", n, [n])[0].a!;
    if (n.kind === K.Prop && n.has(F.Shorthand)) n.flags &= ~F.Shorthand;
    if (n.kind === K.Prop && !n.has(F.Computed)) n.b = visit(n.b!);
    else if ((n.kind === K.Assign || n.kind === K.Decl) && n.a!.kind === K.Ident) n.b = n.b === null ? null : visit(n.b);
    else if (n.kind === K.Member && !n.has(F.Computed)) n.b = n.b === null ? null : visit(n.b);
    else if (n.kind < K.TRef) each(n, visit);
    return n;
  };
  each(block, visit);
  block.list[block.list.indexOf(s)] = written(`${name} = $0;`, s, [d!.b!])[0];
  block.list.unshift(written(`let ${name}: $0 | undefined;`, d!, [d!.c!])[0]);
}

export const UNBORN = "%unborn";

export function namesOfVar(n: Node): Node[] {
  const inPattern = (p: Node | null): Node[] => (p === null || p.kind === K.Omitted ? [] : p.kind === K.Ident ? [p] : p.kind === K.ArrayPat || p.kind === K.ObjectPat ? p.list.flatMap<Node>(inPattern) : inPattern(p.kind === K.Prop ? p.b : p.a));
  return n.kind === K.Var && n.op === T.Var && !n.has(F.Declare) ? n.list.flatMap<Node>(d => inPattern(d.a)) : [];
}

/** Where a statement of `block` declares `name` */
export function nameIn(block: Node, name: string): Node | null {
  const inPattern = (p: Node | null): Node | null => {
    if (p === null || p.kind === K.Ident) return p?.str === name ? p : null;
    if (p.kind !== K.ArrayPat && p.kind !== K.ObjectPat) return inPattern(p.kind === K.Prop ? p.b : p.a);
    return inPattern(p.list.find(part => inPattern(part) !== null) ?? null);
  };
  for (const s of block.list) for (const d of s.kind === K.Var && (s.op === T.Const || s.op === T.Let) ? s.list.slice() : []) if (inPattern(d.a) !== null) return inPattern(d.a);
  return null;
}

/** It is declared where the block begins, with a value that no use lets pass. */
export function declareAhead(block: Node, name: string, told: Node | null): void {
  const it = nameIn(block, name), s = block.list.find(each => each.kind === K.Var && (each.list.some(d => d.a === it) || find(each, n => n === it, () => true) !== null));
  if (it === null || s === undefined) return;
  const target = written(name + ";", it, [])[0].a!, parts: Node[] = [];
  target.flags |= F.Declare;
  let type = told ?? written("let it: any;", it, [])[0].list[0].c!;
  for (const d of s.list.slice()) {
    const one = new Node(K.Var, d.pos);
    [one.op, one.end] = [s.op, d.end];
    one.list.push(d);
    if (d.a === it) type = d.b === null ? written("let it: $0 | undefined;", d, [d.c ?? type])[0].list[0].c! : (d.c ?? type);
    if (d.a === it) parts.push(written(d.b === null ? "$0 = void 0;" : "$0 = $1;", d, [target, d.b ?? d])[0]);
    else parts.push(one);
    if (d.a === it || find(d, n => n === it, () => true) === null) continue;
    const short = find(d, n => n.kind === K.Prop && (n.b === it || n.b!.a === it), () => true), taken = written(name + ";", it, [])[0].a!;
    if (short !== null) short.flags &= ~F.Shorthand;
    it.str = taken.str = "%" + name;
    parts.push(written("$0 = $1;", d, [target, taken])[0]);
  }
  const first = written(`let ${name}: $0 | it = it;`, it, [type])[0], all = block.list.splice(0);
  first.list[0].c!.list[1].str = first.list[0].b!.str = UNBORN;
  block.list.push(first);
  for (const each of all) block.list.push(...(each === s ? parts : [each]));
}

const OF_FUNCTIONS = ["name", "length", "prototype", "caller", "arguments", "call", "apply", "bind", "toString"];

function givenTo(s: Node, name: string): Node | null {
  const target = s.kind === K.Expr && s.a!.kind === K.Assign && s.a!.op === T.Assign ? s.a!.a! : null;
  return target?.kind === K.Dot && target!.a!.kind === K.Ident && target!.a!.str === name ? target : null;
}

/** `const f = () => ...; f.x = ...;` */
export function withProperties(block: Node): Node[] {
  for (const [i, s] of block.list.entries()) {
    const f = s.kind === K.FuncDecl ? s.a! : null, mentions = (n: Node): boolean => find(n, part => part.kind === K.Ident && part.str === f!.str, () => true) !== null;
    if (f === null || !block.list.some(other => givenTo(other, f.str) !== null) || mentions(f) || f.targs.length > 0) continue;
    if (block.list.some((other, j) => (j < i && mentions(other)) || (j !== i && other.kind === K.FuncDecl && (mentions(other) || other.a!.str === f.str)))) continue;
    block.list[i] = written(`const ${f.str} = $0;`, s, [f])[0];
    f.raw = f.str;
    f.str = "";
  }
  return block.list.map(s => (s.kind === K.ExportDecl ? s.a! : s)).filter(s => s.kind === K.Var && s.op === T.Const && s.list.length === 1 && s.list[0].b?.kind === K.Func && block.list.some(other => givenTo(other, s.list[0].a!.str) !== null));
}

/** It becomes an object, when all of its parts are there. */
export function gatherProperties(block: Node, s: Node): void {
  const d = s.list[0], name = d.a!.str, from = block.list.findIndex(other => other === s || other.a === s), to = block.list.findLastIndex(other => givenTo(other, name) !== null);
  const isUsed = (n: Node): boolean => find(n, part => part.kind === K.Ident && part.str === name, part => part.kind !== K.Func) !== null;
  const between = block.list.slice(from + 1, to + 1), keys = between.map(other => givenTo(other, name)?.str ?? "").filter(key => key !== "");
  if ((d.c === null && (d.b!.raw !== name || d.b!.has(F.Arrow))) || (d.c?.kind === K.TRef && d.c!.str === "any") || from > to || new Set<string>(keys).size < keys.length || keys.some(key => OF_FUNCTIONS.includes(key)) || between.some(other => isUsed(givenTo(other, name) === null ? other : written("$0;", other, [other.a!.b!])[0]))) return;
  for (const [i, other] of between.entries()) if (givenTo(other, name) !== null) block.list[from + 1 + i] = written(`const ${name}$${givenTo(other, name)!.str} = $0;`, other, [other.a!.b!])[0];
  const whole = written(`({ _: $0, ${keys.map(key => key + ": " + name + "$" + key).join()} });`, d, [d.b!])[0].a!;
  whole.list[0].a!.str = "()";
  d.b!.raw ||= SURELY + name;
  d.b = whole;
  block.list.splice(to, 0, block.list.splice(from, 1)[0]);
}

/** `Object.assign(f, { x })` */
export function assignedTo(n: Node, type: Node, around: Node | null): Node {
  const isNamed = (part: Node): boolean => part.kind === K.Ident && part.str === n.list[0].str, made = around === null || n.list.length !== 2 || n.a!.str !== "assign" ? null : find(around, part => part.kind === K.Decl && isNamed(part.a!), () => true);
  const isCalled = (part: Node): boolean => find(around!, call => call.kind === K.Call && call.a === part, () => true) !== null;
  const isNew = (f: Node): boolean => f.kind === K.Func || (f.kind === K.Ident && made?.b?.kind === K.Func && around!.list.some(s => s.kind === K.Var && s.op === T.Const && s.list.includes(made!)) && find(around!, part => isNamed(part) && part !== f && part !== made!.a && !isCalled(part), () => true) === null);
  const isCallable = type.kind === K.TObject && type.list.some(m => m.a?.str === "()"), parts = n.list.at(1);
  if (!isCallable || n.a!.kind !== K.Dot || n.a!.str !== "assign" || n.a!.a!.str !== "Object" || n.list.length !== 2 || !isNew(n.list[0]) || parts!.kind !== K.Object) return n;
  if (parts!.list.some(p => p.kind !== K.Prop || p.has(F.Computed) || isReserved(p.a!.str) || OF_FUNCTIONS.includes(p.a!.str))) return n;
  parts!.list.unshift(written("({ _: $0 });", n, [n.list[0]])[0].a!.list[0]);
  parts!.list[0].a!.str = "()";
  if (n.list[0].kind === K.Func) n.list[0].raw ||= SURELY;
  return parts!;
}

/** The accessors that an abstract field stands for, or those by which a field is what they promise */
export function accessorsOf(name: string, type: Node, isAbstract: boolean, at: Node): Node[] {
  const text = isAbstract ? `abstract get ${name}(): $0; abstract set ${name}(value: $0);` : `get ${name}(): $0 { return this.${name}; } set ${name}(value: $0) { this.${name} = value as $1; }`;
  return written(`abstract class $ { ${text} }`, at, [type, at.c ?? type])[0].a!.list.slice();
}

/** A constant or a parameter that nothing assigns, declared before `at` */
function settledIn(top: Node, name: string, at: Node): Node | null {
  const d = find(top, part => binds(part, name), part => part !== at), isAssigned = (n: Node): boolean => n.a?.kind !== K.Dot && n.a?.kind !== K.Index && assigns(n, name);
  if (d === null || d.a?.kind !== K.Ident || d.end > at.pos || find(top, part => part !== d && binds(part, name), () => true) !== null) return null;
  return find(top, isAssigned, () => true) === null && find(top, part => part.kind === K.ArrayPat || part.kind === K.ObjectPat ? find(part, each => each.str === name, () => true) !== null : false, () => true) === null ? d : null;
}

/** Its instances keep what the class uses of the function around it. */
function keepVariables(block: Node, c: Node, kept: Node[]): void {
  const names = kept.map(d => d.a!.str);
  if (!c.list.some(m => m.has(F.Ctor))) c.list.push(written("class $ { constructor() {} }", c, [])[0].a!.list[0]);
  const inside = (n: Node): Node => {
    if (n.kind === K.Ident && names.includes(n.str)) return written(`this.#${n.str};`, n, [])[0].a!;
    if (n.kind === K.Prop && n.has(F.Shorthand)) n.flags &= ~F.Shorthand;
    if ((n.kind === K.Prop || n.kind === K.Member) && !n.has(F.Computed)) n.b = n.b === null ? null : inside(n.b);
    else if (n.kind < K.TRef) each(n, inside);
    return n;
  };
  const made = (n: Node): Node => {
    each(n, made);
    if (n.kind === K.New && n.a!.kind === K.Ident && n.a!.str === c.str) for (const name of names.slice().reverse()) n.list.unshift(written(name + ";", n, [])[0].a!);
    return n;
  };
  made(block);
  for (const m of c.list) inside(m);
  const ctor = c.list.find(m => m.has(F.Ctor))!.b!;
  for (const d of kept.slice().reverse()) {
    const parts = written(`class $ { readonly #${d.a!.str}: $0; constructor(${d.a!.str}$: $0) { this.#${d.a!.str} = ${d.a!.str}$; } }`, d, [d.c!])[0].a!.list;
    c.list.unshift(parts[0]);
    ctor.list.unshift(parts[1].b!.list[0]);
    ctor.a!.list.unshift(parts[1].b!.a!.list[0]);
  }
}

/** Classes in functions are moved out, to where they can first be declared. `ask` is told of variables whose types it takes. */
export function hoistClasses(program: Node, used: (c: Node) => string[], ask: (d: Node) => void): void {
  for (const top of program.list.slice()) {
    const visit = (n: Node): Node => {
      for (const s of n.kind === K.Block ? n.list.filter(s => s.kind === K.ClassDecl) : []) {
        const c = s.a!, isAlone = find(program, part => part !== c && (binds(part, c.str) || (part.kind >= K.TypeAlias && part.kind <= K.Enum && part.str === c.str)), () => true) === null;
        const isOuter = (name: string): boolean => name === c.str || find(top, part => binds(part, name), part => part !== c) === null;
        const made = new Set<Node>(), early = [c.str, ...n.list.filter(other => other.kind === K.FuncDecl).map(other => other.a!.str)];
        find(n, part => (part.kind === K.New || part.kind === K.Class) && part.a !== null && made.add(part.a).size < 0, () => true);
        const isNamed = (part: Node): boolean => part.kind === K.Ident && part.str === c.str;
        const isSeen = find(n, part => isNamed(part) && !made.has(part), () => true) !== null || find(program, isNamed, part => part !== n) !== null;
        const isEarly = n.list.slice(0, n.list.indexOf(s)).some(other => other.kind !== K.FuncDecl && find(other, part => part.kind === K.Ident && early.includes(part.str), () => true) !== null);
        if (!isAlone || isSeen || isEarly || c.list.some(m => m.has(F.Static | F.Computed) || m.kind !== K.Member || m.a!.str.startsWith("#")) || (c.a !== null && c.a.kind !== K.Ident)) continue;
        const kept = used(c).filter(name => !isOuter(name)).map(name => settledIn(top, name, c));
        const isSimple = c.a === null && find(n, part => part.kind === K.Class && part.a?.str === c.str, () => true) === null && c.list.every(m => m.b === null || m.b.kind === K.Func || !used(m.b).some(name => !isOuter(name)));
        if (kept.includes(null) || (kept.length > 0 && (!isSimple || find(c, part => (part.kind === K.Func && !part.has(F.Arrow | F.Method)) || (part.kind === K.Ident && part.str === "arguments") || (part.kind === K.Prop && part.has(F.Method | F.Getter | F.Setter)), () => true) !== null))) continue;
        for (const d of kept) if (d!.c === null) ask(d!);
        if (kept.some(d => d!.c === null)) continue;
        if (kept.length > 0) keepVariables(n, c, kept.map(d => d!));
        const base = program.list.findIndex(other => (other.kind === K.ClassDecl ? other : other.a)?.a?.kind === K.Class && (other.kind === K.ClassDecl ? other : other.a!).a!.str === c.a?.str);
        n.list.splice(n.list.indexOf(s), 1);
        c.flags |= F.Moved;
        program.list.splice(base >= 0 ? base + 1 : program.list.findIndex(other => other.kind !== K.Expr || other.a!.kind !== K.Str), 0, s);
      }
      each(n, visit);
      return n;
    };
    visit(top);
  }
}

/** No array, tuple or object type in the class has elements of the type of that name. */
export function standsAlone(c: Node, name: string): boolean {
  const isIt = (n: Node): boolean => n.kind === K.TRef && n.str === name, holds = (n: Node): boolean => find(n, isIt, part => part.kind !== K.TFunc) !== null;
  return find(c, n => (n.kind === K.TArray || n.kind === K.TTuple || n.kind === K.TObject || (n.kind === K.TRef && HOLDERS.includes(n.str))) && holds(n), () => true) === null;
}

/** No instance keeps anything whose type depends on it. */
export function isPhantom(c: Node, name: string): boolean {
  const names = (n: Node | null): boolean => n !== null && ((n.kind === K.TRef && n.str === name) || find(n, part => part.kind === K.TRef && part.str === name, () => true) !== null);
  const keeps = (m: Node): boolean => (m.has(F.Ctor) ? m.b!.list.some(p => p.has(F.ParamProp) && names(p.c)) : !m.has(F.Method | F.Getter | F.Setter | F.Declare) && (names(m.c) || (m.b?.kind !== K.Func && names(m.b))));
  return c.a === null && !c.list.some(m => m.kind === K.Member && keeps(m));
}

/** Members that are only declared */
export function withoutPhantoms(n: Node, isSet: (name: string) => boolean): Node {
  if (n.kind === K.Class) for (const m of n.list.filter(each => each.kind === K.Member && each.has(F.Declare) && !each.has(F.Computed | F.Static) && !isSet(each.a!.str))) n.list.splice(n.list.indexOf(m), 1);
  each(n, part => withoutPhantoms(part, isSet));
  return n;
}

const HOLDERS = ["Array", "ReadonlyArray", "Map", "Set", "Record", "ReadonlyMap", "ReadonlySet"];

/** The first `this` of a function that has its own, unless that is declared */
export function ownThis(f: Node): Node | null {
  return f.kind !== K.Func || f.has(F.Arrow) || f.list.at(0)?.a!.kind === K.This ? null : find(f, n => n.kind === K.This, sharesThis);
}

/** `this` is used for more than to get at a member or to make an instance. */
export function handsOnThis(n: Node): boolean {
  const all = new Set<Node>();
  find(n, part => (part.kind === K.Dot || part.kind === K.New) && part.a!.kind === K.This && all.add(part.a!).size < 0, () => true);
  return find(n, part => part.kind === K.This && !all.has(part), () => true) !== null;
}

const TRYING = "isArray isInteger isSafeInteger isFinite isNaN".split(" ");

/** It is asked what kind of value the variable has. */
export function isTried(name: string, body: Node): boolean {
  const isIt = (n: Node | null | undefined): boolean => n?.kind === K.Ident && n!.str === name;
  const asks = (n: Node): boolean => (n.kind === K.Unary ? n.op === T.Typeof && isIt(n.a) : n.kind === K.Binary ? n.op === T.Instanceof && isIt(n.a) : n.kind === K.Call && n.a!.kind === K.Dot && TRYING.includes(n.a!.str) && isIt(n.list.at(0)));
  return asks(body) || find(body, asks, part => part.kind !== K.Func) !== null;
}

/** `Object.setPrototypeOf(this, name.prototype)` */
export function restores(n: Node | null, name: string): boolean {
  return n?.kind === K.Call && n!.a!.str === "setPrototypeOf" && n!.list.length === 2 && n!.list[0].kind === K.This && n!.list[1].kind === K.Dot && n!.list[1].str === "prototype" && n!.list[1].a!.kind === K.Ident && n!.list[1].a!.str === name;
}

/** Among `parts` nothing looks at what `this` inherits. */
function onlyFill(parts: Node[]): boolean {
  const targets = new Set<Node>(), isRun = (part: Node): boolean => part.kind !== K.Func && part.kind !== K.Class;
  for (const s of parts) if (s.a?.kind === K.Assign && s.a!.op === T.Assign && s.a!.a!.kind === K.Dot && s.a!.a!.a!.kind === K.This) targets.add(s.a!.a!.a!);
  return parts.every(s => s.kind !== K.This && (!isRun(s) || find(s, part => (part.kind === K.This && !targets.has(part)) || (part.kind === K.Dot && part.a!.kind === K.Super), isRun) === null));
}

/** The statements of its constructor before and behind the one that gives `this` the prototype of the class */
function aroundRestoring(c: Node): Node[][] | null {
  const body = c.list.find(m => m.has(F.Ctor) && m.b?.a != null)?.b!.a!.list ?? [], at = body.findIndex(s => s.kind === K.Expr && restores(s.a, c.str));
  return at < 0 || c.str === "" ? null : [body.slice(0, at), body.slice(at + 1)];
}

/** `call` is that statement, and it makes no difference, as all heirs take it back before it shows. */
export function restoresInVain(c: Node, call: Node, heirsOf: (c: Node) => Node[]): boolean {
  const isSet = (at: Node): boolean => at.list.some(m => m.has(F.Setter)) || heirsOf(at).some(isSet);
  const isTakenBack = (at: Node): boolean => {
    const around = aroundRestoring(at), heirs = heirsOf(at);
    if (around === null || (at !== c && !onlyFill([...around[0], ...at.list.filter(m => !m.has(F.Static) && m.b !== null).map(m => m.b!)]))) return false;
    return heirs.length === 0 || (onlyFill(around[1]) && heirs.every(isTakenBack));
  };
  return c.list.some(m => m.has(F.Ctor) && m.b?.a?.list.some(s => s.a === call) === true) && (heirsOf(c).length === 0 || !isSet(c)) && isTakenBack(c);
}

export function declareThis(f: Node, type: Node): void {
  f.list.unshift(written("(function (this: $0) {});", f, [type])[0].a!.list[0]);
}

/** An accessor is a function in a field. */
export function withoutAccessors(literal: Node): Node {
  const isAccessor = (p: Node): boolean => p.kind === K.Prop && p.has(F.Getter | F.Setter);
  if (literal.list.some(p => isAccessor(p) && (p.has(F.Computed) || literal.list.some(q => !isAccessor(q) && (q.kind !== K.Prop || q.a!.str === p.a!.str))))) return literal;
  for (const p of literal.list.filter(isAccessor)) {
    p.a!.str = (p.has(F.Getter) ? "get " : "set ") + (p.a!.kind === K.Num ? String(p.a!.num) : p.a!.str);
    p.a!.kind = K.Ident;
    p.flags &= ~(F.Getter | F.Setter);
    p.b!.flags &= ~(F.Getter | F.Setter);
  }
  return literal;
}

/** `export default` gets a name to export. */
export function nameDefault(program: Node, path: string): void {
  const at = program.list.findIndex(s => s.kind === K.ExportDefault), s = program.list.at(at), a = at < 0 ? null : s!.a!;
  if (a === null || a.kind === K.Interface) return;
  if (a.kind === K.FuncDecl || a.kind === K.ClassDecl) return void (a.a!.str ||= a.kind === K.ClassDecl ? "default" : defaultNameIn(path));
  const isFixed = (d: Node): boolean => (d.kind === K.Var ? d.op === T.Const && d.list.some(each => each.a!.str === a.str) : (d.kind === K.FuncDecl || d.kind === K.ClassDecl) && d.a!.str === a.str);
  if (a.kind === K.Ident && program.list.some(d => isFixed(d.kind === K.ExportDecl ? d.a! : d))) return void ((program.list[at] = written("export { it as default };", s!, [])[0]).list[0].str = a.str);
  let value = a;
  while (value.kind === K.As || value.kind === K.NonNull) value = value.a!;
  if ((value.kind === K.Func || value.kind === K.Class) && value.str === "") value.raw = SURELY + "default";
  const [constant, name] = written("const $default = $0; export { $default as default };", s!, [a]);
  program.list[at] = constant;
  program.list.push(name);
}

/** A function expression that calls itself by its name */
export function callsItself(n: Node): boolean {
  return n.kind === K.Func && n.str !== "" && !n.has(F.Arrow | F.Method | F.Getter | F.Setter | F.Ctor) && find(n, part => part.kind === K.Ident && part.str === n.str, () => true) !== null;
}

export function declared(f: Node): Node {
  const all = written(`(() => { function ${f.str}() {} return ${f.str}; })();`, f, [])[0].a!;
  const decl = find(all, n => n.kind === K.FuncDecl, () => true)!;
  decl.a = f;
  decl.flags |= F.Static;
  return all;
}

/** `(function f() {})()`, once `declared` has been put in the place of the function */
export function callByName(call: Node, name: string): void {
  const isBound = (n: Node): boolean => n.kind === K.Await || n.kind === K.Yield || (n.kind === K.Ident && n.str === name);
  if (call.has(F.Optional) || call.a!.kind !== K.Call || call.list.some(arg => isBound(arg) || find(arg, isBound, () => true) !== null)) return;
  const around = call.a!.a!, back = around.a!.list[1];
  back.a = written(name + "();", call, [])[0].a!;
  back.a.list.push(...call.list.splice(0));
  call.a = around;
}

/** What happens if nothing defines an abstract method */
export function fillAbstract(program: Node): void {
  for (const s of program.list) {
    const d = s.kind === K.ExportDecl || s.kind === K.ExportDefault ? s.a! : s;
    for (const m of d.kind === K.ClassDecl ? d.a!.list : []) {
      if (!m.has(F.Abstract) || !m.has(F.Method | F.Setter) || m.b!.a !== null) continue;
      m.b!.a = written('{ throw new TypeError("Nothing defines this member"); }', m, [])[0];
      m.b!.flags &= ~F.Declare;
    }
  }
}

/** The types in a namespace that has nothing else become those of the module, as `Namespace.Name`. */
export function withoutNamespaces(program: Node): void {
  for (const s of program.list.slice()) {
    const n = s.kind === K.ExportDecl ? s.a! : s;
    if (n.kind !== K.Empty || n.str === "") continue;
    if ([".", "/", ":", "-", "@", "*"].some(it => n.str.includes(it))) {
      program.list.splice(program.list.indexOf(s), 1);
      continue;
    }
    const types = n.targs.filter(d => d.kind === K.TypeAlias || d.kind === K.Interface), names = types.map(d => d.str);
    const visit = (part: Node): Node => {
      if (part.kind === K.TRef && names.includes(part.str)) part.str = n.str + "." + part.str;
      each(part, visit);
      return part;
    };
    for (const d of types) (d.str = n.str + "." + d.str), each(d, visit);
    program.list.splice(program.list.indexOf(s), 1);
    program.list.push(...types);
    const isMerged = program.list.some(d => [d, d.a, d.a?.a].some(part => part?.str === n.str));
    if (!isMerged) program.list.push(written(`export type ${n.str} = never;`, s, [])[0]);
  }
}

/** The names of members that are changed. Those of `this` that a statement of a constructor sets go apart. */
export function changedIn(program: Node, into: Set<string>, apart: Set<string>): void {
  const first = new Set<Node>();
  const target = (n: Node): Node => {
    if (n.kind === K.Dot) into.add(n.str);
    else if (n.kind !== K.Index) each(n, target);
    return n;
  };
  const visit = (n: Node): Node => {
    if (n.kind === K.Func && n.has(F.Ctor)) for (const s of n.a?.list.slice() ?? []) if (s.a?.kind === K.Assign && s.a!.op === T.Assign && s.a!.a!.a?.kind === K.This) first.add(s.a!), apart.add(s.a!.a!.str);
    const changes = n.kind === K.Assign || n.kind === K.Update || n.kind === K.ForOf || n.kind === K.ForIn || (n.kind === K.Unary && n.op === T.Delete);
    if (changes && !first.has(n)) target(n.a!);
    each(n, visit);
    return n;
  };
  visit(program);
}

/** Null if there is more to its instances than a few fields */
export function fieldsOfSmall(c: Node): string[] | null {
  const isPlain = (t: Node | null): boolean => t === null || t.kind === K.TLit || (t.kind === K.TRef && t.targs.length === 0 && t.str !== c.str && t.str !== "any" && t.str !== "unknown") || (t.kind === K.TUnion && t.list.every(isPlain));
  const own = c.list.filter(m => !m.has(F.Static)), ctor = own.find(m => m.has(F.Ctor) && !m.b!.has(F.Declare));
  const fields = [...(ctor?.b!.list.filter(p => p.has(F.ParamProp)) ?? []), ...own.filter(m => !m.has(F.Method | F.Getter | F.Setter | F.Ctor))];
  const fits = ctor !== undefined && c.a === null && c.list2.length === 0 && !c.has(F.Abstract) && fields.length > 0 && fields.length <= 6 && !own.some(m => m.has(F.Setter));
  return fits && fields.every(f => isPlain(f.c) && (f.kind === K.Param || f.b === null)) ? fields.map(f => f.a!.str) : null;
}

function named(text: string): string {
  return "@@@" + Array.from(text, c => c.codePointAt(0)!.toString(36)).join("_");
}

const INSPECT = "@@@inspect";

/** `Symbol.for("a")` */
function registered(n: Node | null): string {
  if (n?.kind === K.Dot && n!.str === "custom" && n!.a!.str === "inspect" && n!.a!.a?.str === "Bun") return INSPECT;
  const isIt = n?.kind === K.Call && n!.a!.kind === K.Dot && n!.a!.str === "for" && n!.a!.a!.str === "Symbol" && n!.list.at(0)?.kind === K.Str;
  return !isIt ? "" : n!.list[0].str === "nodejs.util.inspect.custom" ? INSPECT : named("for " + n!.list[0].str);
}

/** The name for members whose key is the value of the constant `d`, if that is a symbol */
export function nameOfSymbol(d: Node, path: string): string {
  const isNew = d.b?.kind === K.Call && d.b!.a!.kind === K.Ident && d.b!.a!.str === "Symbol";
  return isNew ? named(d.pos + path) : registered(d.b);
}

/** No function of the module can run before `d` has its value. */
export function comesFirst(program: Node, d: Node): boolean {
  const hides = (n: Node): boolean => (n.kind === K.Prop || n.kind === K.Member ? n.has(F.Getter | F.Setter | F.Computed) : n.str === "toString" || n.str === "valueOf" || n.str.startsWith("@@"));
  const asks = (n: Node): boolean => (n.kind === K.Assign ? n.a!.kind !== K.Ident : n.kind === K.Binary && n.op === T.Instanceof);
  const isEmpty = (n: Node): boolean => n.list.length === 0 && ["Map", "Set", "WeakMap", "WeakSet"].includes(n.a!.str) && find(program, part => binds(part, n.a!.str) || (part.kind === K.Import && part.list.some(each => each.str === n.a!.str || each.a?.str === n.a!.str)), () => true) === null;
  const runs = (n: Node): boolean => hides(n) || asks(n) || (n.kind === K.New && !isEmpty(n)) || n.kind === K.Tagged || n.kind === K.StaticBlock || n.kind === K.Await || (n.kind === K.Call && (n.a!.kind === K.Dot ? n.a!.a! : n.a!).str !== "Symbol");
  const isQuiet = (e: Node): boolean => e.kind === K.Func || (!runs(e) && find(e, runs, part => part.kind !== K.Func) === null);
  for (const top of program.list) {
    const s = top.kind === K.ExportDecl ? top.a! : top;
    if (s.kind === K.Var && s.list.includes(d)) return s.list.slice(0, s.list.indexOf(d)).every(isQuiet);
    const isClass = s.kind === K.ClassDecl, members = isClass ? s.a!.list.filter(m => m.kind !== K.Member || m.has(F.Static | F.Computed)) : [];
    if (isClass ? !members.every(isQuiet) || (s.a!.a !== null && !isQuiet(s.a!.a)) : s.kind !== K.FuncDecl && !isQuiet(s)) return false;
  }
  return false;
}

const KNOWN = ["iterator", "asyncIterator", "dispose", "asyncDispose"];

function innerNames(program: Node): Gc<Set<string>> {
  const inner: Gc<Set<string>> = new Set<string>(), top = new Set<Node>(program.list.map(s => (s.kind === K.ExportDecl ? s.a! : s)));
  const collect = (n: Node): Node => {
    if (n.kind === K.Param || n.kind === K.Try || (!top.has(n) && (n.kind === K.Var || n.kind === K.FuncDecl || n.kind === K.ClassDecl))) for (const part of [n, n.b ?? n]) declaredNames(part, inner);
    if (!top.has(n) && !n.has(F.Method) && (n.kind === K.Enum || n.kind === K.Func || n.kind === K.Class)) inner.add(n.str);
    each(n, collect);
    return n;
  };
  collect(program);
  return inner;
}

function valueIn(n: Node): Node {
  return n.kind === K.As || n.kind === K.NonNull ? valueIn(n.a!) : n;
}

/** What a function is called under a key with this value, if one can see that */
function titleBy(key: Node): string | null {
  if (key.kind === K.Str || key.kind === K.Num) return key.kind === K.Str ? key.str : String(key.num);
  if (key.kind === K.Template) return key.list.length === 1 ? key.list[0].str : null;
  if (key.kind === K.Dot) return key.a!.kind === K.Ident && key.a!.str === "Symbol" ? "[Symbol." + key.str + "]" : null;
  const isNew = key.kind === K.Call && key.a!.kind === K.Ident && key.a!.str === "Symbol";
  return isNew && key.list.length === 0 ? "" : (isNew || registered(key) !== "") && key.list[0].kind === K.Str ? "[" + key.list[0].str + "]" : null;
}

function titleByMember(e: Node, name: string): string | null {
  let next = 0.0;
  for (const m of e.list) {
    if (m.str === name) return m.a === null ? String(next) : titleBy(m.a);
    if (m.a !== null && m.a.kind !== K.Num && m.a.kind !== K.Str) return null;
    next = (m.a?.num ?? next) + 1;
  }
  return null;
}

/** `find` has the constants and the enums of the module. */
export function nameByKeys(program: Node, words: Set<string>, find: (name: string) => Node | null): void {
  const inner = innerNames(program);
  const visit = (n: Node): Node => {
    const f = (n.kind === K.Member || n.kind === K.Prop) && n.has(F.Computed) && !n.has(F.Getter | F.Setter) && n.b !== null ? valueIn(n.b) : null;
    if (f?.kind === K.Func && (f!.str === "" || f!.has(F.Method))) {
      const key = valueIn(n.a!), head = key.kind === K.Dot ? key.a! : key, d = head.kind === K.Ident && !inner.has(head.str) ? find(head.str) : null;
      const title = d === null ? titleBy(key) : head !== key ? (d.kind === K.Enum ? titleByMember(d, key.str) : null) : d.b !== null ? titleBy(valueIn(d.b)) : null;
      f!.raw = BY_KEY + (title === null ? PERHAPS : SURELY + title);
      if (title === null) words.add("%by unknown key");
    }
    each(n, visit);
    return n;
  };
  visit(program);
}

/** Members of classes and of their instances get such names. */
export function nameSymbols(program: Node, nameOf: (name: string) => string, leavesFunctions: boolean): void {
  const inner = innerNames(program);
  const of = (key: Node): string => (key.kind !== K.Ident ? registered(key) : inner.has(key.str) ? "" : nameOf(key.str));
  const visit = (n: Node): Node => {
    const isKey = (n.kind === K.Member || n.kind === K.TMember || n.kind === K.Prop) && n.has(F.Computed), isKnown = isKey && n.kind === K.Prop && n.a!.kind === K.Dot && n.a!.a!.str === "Symbol" && KNOWN.includes(n.a!.str);
    const isLeft = leavesFunctions && n.kind === K.Prop && ((n.b?.kind === K.Func && n.b!.str === "") || (n.b?.kind === K.Call && n.b!.has(IS_NAMELESS)));
    const name = isKnown ? "@@" + n.a!.str : isKey ? (isLeft ? "" : of(n.a!)) : n.kind === K.Index ? of(n.b!) : "";
    if (name !== "" && isKey) (n.a = new Node(K.Ident, n.a!.pos)), (n.a.str = name), (n.flags &= ~F.Computed);
    else if (name !== "") (n.kind = K.Dot), (n.str = name), (n.b = null);
    const asked = n.kind !== K.Binary || n.op !== T.In ? "" : n.a!.kind === K.Dot && n.a!.a!.str === "Symbol" && KNOWN.includes(n.a!.str) ? "@@" + n.a!.str : of(n.a!);
    if (asked !== "") (n.a = new Node(K.Str, n.a!.pos)), (n.a.str = asked), (n.a.flags = F.Private);
    each(n, visit);
    return n;
  };
  visit(program);
}

/** A member whose key is only declared is never there. */
export function withoutBrands(program: Node): void {
  const names = new Set<string>();
  for (const s of program.list.map(top => (top.kind === K.ExportDecl ? top.a! : top))) if (s.kind === K.Var && s.has(F.Declare)) declaredNames(s, names);
  const visit = (n: Node): Node => {
    const kept = n.kind === K.TObject || n.kind === K.Interface || n.kind === K.Class ? n.list.filter(m => !(m.has(F.Computed) && m.a?.kind === K.Ident && names.has(m.a!.str) && (m.kind !== K.Member || m.b === null))) : null;
    if (kept !== null) (n.list.length = 0), n.list.push(...kept);
    each(n, visit);
    return n;
  };
  if (names.size > 0) visit(program);
}

/** A type that only says in which ways it can be called is the union of these. */
export function uniteSignatures(n: Node): Node {
  const isGiven = (m: Node): boolean => !m.has(F.CallSig) && (m.a?.str === "name" || m.a?.str === "length");
  if ((n.kind === K.TObject || n.kind === K.Interface) && n.list.some(m => m.has(F.CallSig)) && n.list.every(m => m.has(F.CallSig) || isGiven(m))) n.list.push(...n.list.splice(0).filter(m => !isGiven(m)));
  if ((n.kind === K.TObject || n.kind === K.Interface) && n.list.length > 1 && n.list2.length === 0 && n.list.every(m => m.has(F.CallSig) && !m.has(F.Ctor))) {
    const all = new Node(K.TUnion, n.pos);
    all.end = n.end;
    all.list.push(...n.list.map(m => m.c!));
    n.list[0].c = all;
    n.list.length = 1;
  }
  each(n, uniteSignatures);
  return n;
}

/** What an alias in a function stands for is written where it is used. */
export function withoutLocalAliases(n: Node, expected: Map<Node, Node>): Node {
  for (const alias of n.kind === K.Block ? n.list.filter(s => s.kind === K.TypeAlias && s.targs.length === 0) : []) {
    const isIt = (part: Node): boolean => part.kind === K.TRef && part.str === alias.str;
    if (find(alias, isIt, () => true) !== null || find(n, part => part !== alias && part.str === alias.str && part.kind !== K.TRef, () => true) !== null) continue;
    const visit = (part: Node): Node => {
      if (isIt(part)) return alias.a!;
      if (expected.has(part)) expected.set(part, visit(expected.get(part)!));
      each(part, visit);
      return part;
    };
    each(n, visit);
  }
  each(n, part => withoutLocalAliases(part, expected));
  return n;
}

/** The types that are left in functions become those of the module, if they mean the same there. */
export function hoistTypes(program: Node): void {
  const isType = (n: Node): boolean => n.kind === K.Interface || n.kind === K.TypeAlias, counts = new Map<string, number>();
  const count = (n: Node): Node => {
    if (isType(n) || n.kind === K.Class || n.kind === K.Enum || n.kind === K.TParam) counts.set(n.str, (counts.get(n.str) ?? 0) + 1);
    each(n, count);
    return n;
  };
  count(program);
  for (const s of program.list) if (s.kind === K.Import) for (const spec of s.list) counts.set(spec.raw || spec.str, 2);
  const visit = (n: Node, around: string[]): Node => {
    const inside = isType(n) ? around : [...around, ...n.targs.filter(t => t.kind === K.TParam).map(t => t.str), ...(n.kind === K.Block ? n.list.filter(s => s.kind === K.ClassDecl).map(s => s.a!.str) : [])];
    const types = n.kind === K.Block ? n.list.filter(isType) : [], stays = (d: Node): boolean => counts.get(d.str) !== 1 || find(d, part => part.kind === K.TTypeof || (part.kind === K.TRef && inside.includes(part.str)), () => true) !== null;
    if (types.some(stays)) inside.push(...types.map(d => d.str));
    else for (const d of types) n.list.splice(n.list.indexOf(d), 1), program.list.push(d);
    each(n, part => visit(part, inside));
    return n;
  };
  for (const s of program.list.slice()) visit(s, []);
}

/** The members of a constant object with functions, of which nothing is done but to read them by name, become constants of the module. */
export function withoutTables(program: Node): void {
  const declared = new Set<string>();
  for (const s of program.list) s.kind === K.Import ? s.list.forEach(spec => declared.add(spec.raw || spec.str)) : declaredNames(s.kind === K.ExportDecl ? s.a! : s, declared);
  const rootOf = (n: Node): string => (n.kind === K.Ident ? n.str : n.a === null ? "" : rootOf(n.a)), runs = (n: Node): boolean => n.kind === K.Await || ((n.kind === K.Call || n.kind === K.New || n.kind === K.Tagged) && (declared.has(rootOf(n.a!)) || n.list.some(e => declared.has(rootOf(e)) || e.kind === K.Func)));
  const isSly = find(program, n => (n.kind === K.Prop || n.kind === K.Member) && (n.has(F.Getter | F.Setter | F.Computed) || ["toString", "valueOf", "toJSON"].includes(n.a!.str)), () => true) !== null;
  for (const s of program.list.filter(each => each.kind === K.Var && each.op === T.Const && each.list.length === 1 && !each.has(F.Declare))) {
    const d = s.list[0], name = d.a!.str, table = d.b?.kind === K.As && d.b!.b === null ? d.b!.a : d.b;
    if (d.a!.kind !== K.Ident || d.c !== null || table?.kind !== K.Object) continue;
    const members = table!.list, keys = members.map(p => p.a?.str ?? "");
    const fits = (p: Node): boolean => p.kind === K.Prop && p.a!.kind === K.Ident && !p.has(F.Computed | F.Getter | F.Setter) && p.a!.str !== "__proto__" && (p.b!.kind === K.Func ? find(p.b!, part => part.kind === K.This || part.kind === K.Super, () => true) === null : table === d.b && !runs(p.b!) && find(p.b!, runs, part => part.kind !== K.Func) === null);
    if (!members.every(fits) || !members.some(p => p.b!.kind === K.Func) || new Set<string>(keys).size < keys.length) continue;
    const [code, data] = [true, false].map(is => members.filter(p => (p.b!.kind === K.Func) === is));
    if (isSly && data.slice(1).some(p => p.b!.kind > K.Str && p.b!.kind !== K.Ident)) continue;
    const reads = new Set<Node>(), changed = new Set<Node>(), called = new Set<Node>();
    const note = (n: Node): Node => {
      if (n.kind === K.Assign || n.kind === K.Update || n.kind === K.ForOf || n.kind === K.ForIn || n.kind === K.AssignPat || n.kind === K.Rest || (n.kind === K.Unary && n.op === T.Delete)) changed.add(n.a!);
      if (n.kind === K.ArrayPat || n.kind === K.ObjectPat) for (const part of n.list) changed.add(part.kind === K.Prop ? part.b! : part);
      if (n.kind === K.As || n.kind === K.NonNull) if (changed.has(n)) changed.add(n.a!);
      if (n.kind === K.Call || n.kind === K.Tagged || ((n.kind === K.As || n.kind === K.NonNull) && called.has(n))) called.add(n.a!);
      if (called.has(n) && data.some(p => p.a!.str === n.str)) changed.add(n);
      if (n.kind === K.New || n.kind === K.Class) if (n.a !== null) changed.add(n.a);
      if (n.kind === K.Dot && n.a!.kind === K.Ident && n.a!.str === name && keys.includes(n.str) && !changed.has(n) && !n.has(F.Optional)) return reads.add(n), n;
      each(n, note);
      return n;
    };
    note(program);
    const isElse = (n: Node): boolean => n !== d.a && !reads.has(n) && (n.kind === K.TTypeof ? n.str.split(".")[0] === name : n.str === name && n.kind !== K.Str && n.kind !== K.Dot && n.kind !== K.Template);
    const isKey = (n: Node): boolean => find(program, part => (part.kind === K.Prop || part.kind === K.Member || part.kind === K.TMember) && part.a === n && part.b !== n && !part.has(F.Computed | F.Shorthand), () => true) !== null;
    if (find(program, n => isElse(n) && !isKey(n), n => !reads.has(n)) !== null) continue;
    for (const n of reads) (n.kind = K.Ident), (n.str = "%" + name + "." + n.str), (n.a = null);
    const constants = [...data, ...code].map(p => {
      const made = written("const it = 0;", p, [])[0], value = p.b!;
      if (value.has(F.Method)) value.flags |= WAS_METHOD;
      value.flags &= ~F.Method;
      made.list[0].a = new Node(K.Ident, p.a!.pos);
      made.list[0].a!.str = "%" + name + "." + p.a!.str;
      made.list[0].a!.end = p.a!.end;
      made.list[0].b = value;
      return made;
    });
    const all = program.list.flatMap<Node>(each => (each === s ? constants.slice() : [each]));
    program.list.length = 0;
    program.list.push(...all);
  }
}

function duplicate(n: Node): Node {
  const made = new Node(n.kind, n.pos), part = (it: Node | null): Node | null => (it === null ? null : duplicate(it));
  [made.str, made.raw, made.num, made.op, made.flags, made.end, made.aux] = [n.str, n.raw, n.num, n.op, n.flags, n.end, n.aux];
  [made.a, made.b, made.c, made.d] = [part(n.a), part(n.b), part(n.c), part(n.d)];
  made.list.push(...n.list.map(duplicate));
  for (const each of n.targs) made.more().targs.push(duplicate(each));
  for (const each of n.list2) made.more().list2.push(duplicate(each));
  return made;
}

function renamed(n: Node, names: Map<string, string>): Node {
  if (n.kind === K.Prop && n.has(F.Shorthand) && n.b!.kind === K.Ident && names.has(n.b!.str)) (n.flags &= ~F.Shorthand), (n.a = duplicate(n.a!));
  const key = (n.kind === K.Prop || n.kind === K.Member || n.kind === K.TMember) && !n.has(F.Computed) ? n.a : null;
  if (n.kind === K.Ident || n.kind === K.TRef) n.str = names.get(n.str) ?? n.str;
  each(n, part => (part === key && part !== n.b ? part : renamed(part, names)));
  return n;
}

/** What `name` of a class says */
export function nameOfClass(c: Node): string {
  return c.raw.startsWith(SURELY) || c.raw.startsWith(PERHAPS) ? c.raw.slice(1) : c.str;
}

/** The class that is all that a function makes */
function classMadeBy(f: Node): Node | null {
  const body = f.has(F.ExprBody) ? [] : f.a!.list.slice(), result = f.has(F.ExprBody) ? f.a : body.at(-1)?.kind === K.Return ? body.at(-1)!.a : null;
  const c = result?.kind === K.Class && body.length <= 1 ? result! : body.length === 2 && body[0].kind === K.ClassDecl && result?.kind === K.Ident && result!.str === body[0].a!.str ? body[0].a! : null;
  if (c === null || f.has(F.Async | F.Star) || f.list.some(p => p.a!.kind !== K.Ident || p.has(F.Rest) || p.b !== null || p.a!.str === "this")) return null;
  const names = [...f.list.map(p => p.a!.str), c.str], isChanged = (n: Node): boolean => (n.kind === K.Assign || n.kind === K.Update || n.kind === K.ForOf || n.kind === K.ForIn) && find(n, part => part.kind === K.Ident && names.includes(part.str), part => part !== n.b && part !== n.d && part.kind !== K.Dot && part.kind !== K.Index) !== null;
  return find(c, part => isChanged(part) || names.some(name => name !== "" && binds(part, name)) || (part.kind === K.Ident && part.str === "arguments"), () => true) === null ? c : null;
}

/** `static Inner = class {}`, which stays that, and runs nothing when it is made */
function isInnerClass(m: Node, c: Node, program: Node): boolean {
  const inner = m.kind === K.Member && m.has(F.Static) && !m.has(F.Computed) && m.c === null && m.b?.kind === K.Class ? m.b! : null;
  if (inner === null || inner.str !== "" || inner.a !== null || inner.c !== null || inner.list.some(part => part.kind !== K.Member || part.has(F.Static | F.Computed))) return false;
  const changes = (n: Node): boolean => (n.kind === K.Assign || n.kind === K.Update || (n.kind === K.Unary && n.op === T.Delete)) && find(n.a!, part => part.kind === K.Dot && part.str === m.a!.str, () => true) !== null;
  return find(program, n => changes(n) || (n !== c && binds(n, c.str)), () => true) === null;
}

/** A class that is made once, at the top of the module, is declared there: one that is given to a constant, or that a call of such a function makes. */
export function withoutMixins(program: Node): void {
  const makers = new Map<string, Node>(), classes = new Set<string>(), all: Node[] = [];
  const inner = (top: Node): Node => (top.kind === K.ExportDecl ? top.a! : top), only = (s: Node): Node | null => (s.kind === K.Var && s.op === T.Const && s.list.length === 1 && s.list[0].a!.kind === K.Ident && s.list[0].c === null ? s.list[0] : null);
  const isFixed = (name: string): boolean => find(program, n => n.kind === K.Assign && n.a!.kind === K.Ident && n.a!.str === name, () => true) === null;
  for (const s of program.list.map(inner)) if (s.kind === K.FuncDecl && s.a!.a !== null && classMadeBy(s.a!) !== null && isFixed(s.a!.str)) makers.set(s.a!.str, s.a!);
  const isFree = (c: Node, ...names: string[]): boolean => find(c, part => names.some(name => name !== "" && binds(part, name)), () => true) === null;
  const canBeMade = (e: Node | null, name: string = ""): boolean => {
    const f = e?.kind === K.Call && e!.a!.kind === K.Ident && !e!.has(F.Optional) ? makers.get(e!.a!.str) : undefined, base = f === undefined ? null : classMadeBy(f)!.a;
    if (f === undefined || e!.list.length !== f.list.length || e!.list.some(arg => arg.kind === K.Spread) || (base !== null && base.kind !== K.Ident)) return false;
    const given = e!.list.find((_, i) => f.list[i].a!.str === base?.str);
    if (!isFree(classMadeBy(f)!, name, given?.str ?? "")) return false;
    return given === undefined || canBeMade(given) || (given.kind === K.Ident && classes.has(given.str));
  };
  const declare = (c: Node, name: string, told: string): Node => {
    const s = new Node(K.ClassDecl, c.pos);
    [s.end, s.a, c.str, c.raw] = [c.end, c, name, "=" + told];
    classes.add(name);
    return s;
  };
  const make = (call: Node, name: string): Node => {
    const f = makers.get(call.a!.str)!, c = classMadeBy(f)!, names = new Map<string, string>([[c.str, name]]), open = f.targs.map(p => p.str);
    names.delete("");
    for (const [i, p] of f.list.entries()) {
      const arg = call.list[i], own = "%" + p.a!.str + call.pos + "." + call.end;
      names.set(p.a!.str, p.a!.str === c.a?.str && arg.kind === K.Ident ? arg.str : own);
      if (p.a!.str === c.a?.str) {
        if (arg.kind !== K.Ident) all.push(make(arg, own));
        continue;
      }
      const constant = written("const it = $0;", arg, [arg])[0], isOpen = (n: Node): boolean => n.kind === K.TRef && open.includes(n.str);
      constant.list[0].a!.str = own;
      if (p.c !== null && !isOpen(p.c) && find(p.c, isOpen, () => true) === null) constant.list[0].c = p.c;
      all.push(constant);
    }
    return declare(renamed(duplicate(c), names), name, c.str);
  };
  for (const top of program.list.slice()) {
    const s = inner(top), d = only(s), value = d?.b ?? null;
    let made: Node | null = null;
    if (s.kind === K.Import) for (const spec of s.list) classes.add(spec.raw);
    if (value?.kind === K.Func && classMadeBy(value!) !== null) makers.set(d!.a!.str, value!);
    if (value?.kind === K.Class && value!.c === null && (value!.str === "" || isFree(value!, value!.str, d!.a!.str))) made = declare(renamed(value!, new Map<string, string>(value!.str === "" ? [] : [[value!.str, d!.a!.str]])), d!.a!.str, value!.str || d!.a!.str);
    else if (canBeMade(value, d?.a!.str)) made = make(value!, d!.a!.str);
    const c = (made ?? s).kind === K.ClassDecl ? (made ?? s).a! : null;
    if (c !== null && canBeMade(c.a)) {
      const base = new Node(K.Ident, c.a!.pos);
      [base.str, base.end] = ["%class" + c.a!.pos, c.a!.end];
      all.push(make(c.a!, base.str));
      c.a = base;
    }
    for (const m of c?.list.filter(m => isInnerClass(m, c!, program)) ?? []) {
      const name = "%" + c!.str + "." + m.a!.str, it = new Node(K.Ident, m.b!.pos), isIt = (n: Node): boolean => n.kind === K.Dot && n.str === m.a!.str && n.a!.kind === K.Ident && n.a!.str === c!.str;
      [it.str, it.end] = [name, m.b!.end];
      all.push(declare(m.b!, name, m.a!.str));
      m.b = it;
      find(program, n => isIt(n) && ((n.kind = K.Ident), (n.str = name), (n.a = null), false), () => true);
    }
    if (c !== null) classes.add(c.str);
    if (made !== null && s !== top) top.a = made;
    all.push(made !== null && s === top ? made : top);
  }
  program.list.length = 0;
  program.list.push(...all);
}
