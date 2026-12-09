"use dough";
// Where the program does not rely on what it has told TypeScript
import { F, K, Node, T } from "./ast.ts";
import { spell } from "./strays.ts";

/** Of a name: it is asked what kind of value it has, or it is only shown. Of a cast: what is around it takes anything. */
export const IS_ASKED = F.Getter;
/** It has been taken out of the list that it is put into, or nothing would be gained by room for nothing in that list. */
export const GOES_BACK = F.Setter;
const ASK = ["isArray", "isInteger", "isSafeInteger", "isFinite", "isNaN"], CONVERT = ["String", "Number", "Boolean", "parseInt", "parseFloat"];

function bare(n: Node): Node {
  return n.kind === K.As || n.kind === K.NonNull ? bare(n.a!) : n;
}

function partsOf(n: Node): Node[] {
  const all: Node[] = [];
  for (const part of [n.a, n.b, n.c, n.d]) if (part !== null && (part.kind < K.TypeAlias || part.kind === K.Namespace)) all.push(part);
  return [...all, ...n.list.filter(part => part.kind < K.TypeAlias || part.kind === K.Namespace)];
}

function isText(n: Node): boolean {
  return n.kind === K.Str || n.kind === K.Template || (n.kind === K.Binary && n.op === T.Plus && (isText(n.a!) || isText(n.b!)));
}

const takers = new Set<string>();

/** Functions that take anything */
function noteTakers(program: Node): void {
  const isOpen = (t: Node | null): boolean => t !== null && (t.kind === K.TArray ? isOpen(t.a) : t.str === "any" || t.str === "unknown");
  takers.clear();
  for (const s of program.list) {
    for (const d of s.kind === K.Var ? s.list.slice() : s.kind === K.FuncDecl ? [s] : []) {
      const f = d.kind === K.FuncDecl ? d.a : d.b === null ? null : bare(d.b);
      if (f !== null && (f.kind === K.Func ? f.list.length > 0 && f.list.every(p => isOpen(p.c)) : f.kind === K.Dot && f.a!.str === "console")) takers.add(d.a!.str);
    }
  }
}

/** Its parts that may be anything */
/** The literal whose items become texts */
function joined(n: Node | null): Node | null {
  return n?.kind === K.Call && n!.a!.str === "flat" ? joined(n!.a!.a) : n?.kind === K.Array ? n : null;
}

function openIn(n: Node): Node[] {
  if (n.kind === K.Template) return n.list.slice();
  if (n.kind === K.Call && n.a!.str === "join" && joined(n.a!.a) !== null) return joined(n.a!.a)!.list.slice();
  if (n.kind === K.Call) return ASK.includes(n.a!.str) || (n.a!.kind === K.Ident && (CONVERT.includes(n.a!.str) || takers.has(n.a!.str))) || n.a!.a?.str === "console" || (n.a!.str === "stringify" && n.list.length === 1) ? n.list.slice() : [];
  if (n.kind === K.Binary) return (n.op >= T.EqEq && n.op <= T.NotEqEq) || isText(n) ? [n.a!, n.b!] : n.op === T.Instanceof ? [n.a!] : [];
  if (n.kind === K.Unary) return n.op === T.Typeof || n.op === T.Bang ? [n.a!] : [];
  return n.kind === K.If || n.kind === K.Cond || n.kind === K.While ? [n.a!] : [];
}

function isNamed(n: Node | null | undefined, name: string): boolean {
  return n != null && bare(n).kind === K.Ident && bare(n).str === name;
}

/** `own`: what makes a value of the type that is written */
function asks(n: Node, name: string, own: string): boolean {
  const isIt = (part: Node | null | undefined): boolean => isNamed(part, name) || (part != null && bare(part).kind === K.Index && isNamed(bare(part).a, name));
  if (n.kind === K.Unary && (n.op === T.Typeof ? isIt(n.a) : n.op === T.Plus && own === "Number" && isNamed(n.a, name))) return true;
  if (n.kind === K.Binary && n.op === T.Instanceof && isNamed(n.a, name)) return true;
  if (n.kind === K.Dot && n.str === own && isNamed(n.a, name)) return true;
  if (n.kind === K.Call && (ASK.includes(n.a!.str) ? isIt(n.list.at(0)) : n.a!.kind === K.Ident && n.a!.str === own && isNamed(n.list.at(0), name))) return true;
  const each = n.kind === K.Call && n.a!.kind === K.Dot && isNamed(n.a!.a, name) ? n.list.at(0) : undefined;
  if (each?.kind === K.Func && each!.a !== null && each!.list.at(0)?.a?.kind === K.Ident && asks(each!.a!, each!.list[0].a!.str, "")) return true;
  if (n.kind === K.ForOf && isNamed(n.b, name) && n.a!.kind === K.Var && asks(n.d!, n.a!.list[0].a!.str, "")) return true;
  return partsOf(n).some(part => asks(part, name, own));
}

function needs(n: Node, name: string): boolean {
  if (n.kind === K.Ident) return n.str === name;
  const open = openIn(n);
  return partsOf(n).some(part => !(open.includes(part) && isNamed(part, name)) && !(n.kind === K.Prop && part === n.a && !n.has(F.Computed | F.Shorthand)) && needs(part, name));
}

function isIdle(name: Node, written: Node | null, scope: Node[]): boolean {
  const own = written?.str === "string" ? "String" : written?.str === "number" ? "Number" : written?.kind === K.TTuple ? "length" : "";
  return name.kind === K.Ident && (scope.some(n => asks(n, name.str, own)) || !scope.some(n => needs(n, name.str)));
}

function declares(s: Node, scope: Node[]): void {
  for (const d of s.kind === K.Var ? s.list : []) {
    const cast = d.b?.kind === K.As && d.c === null ? d.b : null;
    if (d.b !== null && d.b.kind !== K.Func && !(d.c !== null && d.b.kind === K.Call && d.b.list.some(e => e.kind === K.Func)) && isIdle(d.a!, d.c ?? cast?.b ?? null, scope)) (cast ?? d).flags |= IS_ASKED;
    for (const part of d.a!.kind === K.ObjectPat ? d.a!.list.flatMap<Node>(each => (each.b === null ? [] : [each.b!])) : d.a!.list.slice()) {
      const name = part.kind === K.AssignPat ? part.a! : part;
      if (isIdle(name, null, scope)) name.flags |= IS_ASKED;
    }
  }
}

const VISIT = ["forEach", "map", "flatMap", "some", "every", "findIndex"];

function isEntered(part: Node, by: Node): boolean {
  return ((by.kind === K.Dot || by.kind === K.Index || by.kind === K.Call) && by.a === part && !by.has(F.Optional)) || (by.kind === K.ForOf && by.b === part) || by.kind === K.Spread;
}

function enters(n: Node, name: string): boolean {
  return partsOf(n).some(part => (isNamed(part, name) && isEntered(part, n)) || enters(part, name));
}

function tests(n: Node, name: string): boolean {
  const isBlank = (e: Node): boolean => e.kind === K.Null || e.str === "undefined";
  const tested = n.kind === K.For ? [n.b] : n.kind === K.Binary ? (isBlank(n.a!) || isBlank(n.b!) ? [n.a, n.b] : []) : n.kind === K.Logical ? [n.a, n.b] : [K.If, K.While, K.DoWhile, K.Cond, K.Unary].includes(n.kind) || n.has(F.Optional) ? [n.a] : [];
  return tested.some(e => isNamed(e, name)) || partsOf(n).some(part => tests(part, name));
}

/** It throws if it gets nothing. */
function isStrict(name: Node, scope: Node): boolean {
  return name.kind !== K.Ident ? name.kind !== K.AssignPat : enters(scope, name.str) && !tests(scope, name.str);
}

/** The names of lists whose items can be nothing without that anything throws */
const tolerant = new Set<string>();
/** And of those whose items are read */
const visited = new Set<string>();

/** `part`, which is in `around[at]`, is the list `name` or an item of it. */
function isCalm(name: string, around: Node[], at: int, part: Node, isItem: boolean): boolean {
  const by = around[at], scope = around.findLast(outer => outer.kind === K.Func) ?? around[0];
  if (by.kind === K.NonNull || by.kind === K.As) return isCalm(name, around, at - 1, by, isItem);
  if (by.a === part && [K.Assign, K.Decl, K.Param, K.Member, K.Prop].includes(by.kind)) return true;
  if (isItem || by.kind === K.ForOf || VISIT.includes(by.str)) visited.add(name);
  if (isItem) return isEntered(part, by) || ((by.kind === K.Decl || (by.kind === K.Assign && by.a!.kind === K.Ident)) && isStrict(by.a!, scope)) || (by.kind === K.Assign && by.a!.kind === K.Index && by.a!.a!.str === name);
  if (by.kind === K.Index) return by.a === part && isCalm(name, around, at - 1, by, true);
  if (by.kind === K.ForOf) return by.b === part && by.a!.kind === K.Var && isStrict(by.a!.list[0].a!, by.d!);
  if (by.kind === K.Prop || by.kind === K.Assign) return by.a!.str === name;
  if (by.kind !== K.Dot) return false;
  if (["length", "push", "unshift"].includes(by.str)) return true;
  const call = around[at - 1], f = call.kind === K.Call && call.a === by ? call.list.at(0) : undefined;
  if (["pop", "shift", "at"].includes(by.str)) return call.kind === K.Call && (around[at - 2].kind === K.Expr || isCalm(name, around, at - 2, call, true));
  return VISIT.includes(by.str) && f?.kind === K.Func && f!.list.length > 0 && isStrict(f!.list[0].a!, f!);
}

function noteTolerant(n: Node, around: Node[]): void {
  if ((n.kind === K.Ident || n.kind === K.Dot) && !tolerant.has(n.str) && !isCalm(n.str, around, around.length - 1, n, false)) tolerant.add(n.str);
  around.push(n);
  for (const part of partsOf(n)) noteTolerant(part, around);
  around.pop();
}

function isBroughtIn(index: Node): boolean {
  return index.kind === K.Binary ? [T.Percent, T.Amp, T.Bar, T.Shr, T.UShr].includes(index.op) : index.kind === K.Call && index.a!.a?.str === "Math" && index.list.at(0)?.op === T.Star;
}

function markReturns(n: Node, taken: Map<string, string>): void {
  const origin = (e: Node): string => (e.kind === K.Index ? spell(e.a!) : e.kind === K.Ident ? (taken.get(e.str) ?? "?") : e.kind === K.NonNull && e.a!.kind === K.Call && e.a!.a!.kind === K.Dot ? spell(e.a!.a!.a!) : "?");
  const put = (list: Node, e: Node): void => void (e.flags |= (!origin(e).includes("?") && origin(e) === spell(list)) || (e.kind === K.Index && isBroughtIn(e.b!)) || ((list.kind === K.Ident || list.kind === K.Dot) && visited.has(list.str) && !tolerant.has(list.str) && e.kind !== K.Func) ? GOES_BACK : 0);
  for (const e of [K.Decl, K.Assign, K.Member, K.Prop].includes(n.kind) && n.b?.kind === K.Array && !n.has(F.Computed) ? n.b!.list.slice() : []) put(n.a!, e);
  if (n.kind === K.Decl && n.a!.kind === K.Ident && n.b !== null) taken.set(n.a!.str, origin(n.b));
  if (n.kind === K.Assign && n.op === T.Assign && n.a!.kind === K.Index) put(n.a!.a!, n.b!);
  if (n.kind === K.Assign && n.a!.kind === K.ArrayPat && n.b!.kind === K.Array) n.a!.list.forEach((left, i) => (left.kind === K.Index && i < n.b!.list.length ? put(left.a!, n.b!.list[i]) : undefined));
  if (n.kind === K.Call && n.a!.kind === K.Dot && ["push", "unshift", "splice"].includes(n.a!.str)) for (const e of n.list) put(n.a!.a!, e);
  for (const part of partsOf(n)) markReturns(part, taken);
}

function noteReads(n: Node, isEntered: boolean, entered: Set<string>, others: Set<string>): void {
  if (n.kind === K.Dot) (isEntered ? entered : others).add(n.str);
  if (n.kind === K.ObjectPat) for (const part of n.list) others.add(part.a?.str ?? "");
  const enters = (n.kind === K.Dot || n.kind === K.Index || n.kind === K.Call) && !n.has(F.Optional);
  for (const part of partsOf(n)) {
    if (n.kind === K.Assign && n.op === T.Assign && part === n.a && part.kind === K.Dot) noteReads(part.a!, true, entered, others);
    else noteReads(part, (enters && part === n.a) || (isEntered && n.kind === K.NonNull) || (n.kind === K.ForOf && part === n.b), entered, others);
  }
}

/** `entered` gets the properties that are read to be looked into, `others` those that are read for something else. */
export function markAsked(program: Node, entered: Set<string>, others: Set<string>): void {
  noteTakers(program);
  noteReads(program, false, entered, others);
  tolerant.clear(), visited.clear();
  noteTolerant(program, []);
  markReturns(program, new Map<string, string>());
  mark(program);
}

function mark(n: Node): void {
  for (const part of openIn(n)) if (part.kind === K.As) part.flags |= IS_ASKED;
  if ((n.kind === K.Dot || n.kind === K.Index) && n.has(F.Optional) && n.a!.kind === K.As) n.a!.flags |= IS_ASKED;
  if (n.kind === K.Func && n.a !== null) for (const p of n.list) if (p.c !== null && isIdle(p.a!, p.c, [n.a])) p.flags |= IS_ASKED;
  if (n.kind === K.ForOf && n.b!.kind === K.As && n.a!.kind === K.Var && isIdle(n.a!.list[0].a!, null, [n.d!])) n.b!.flags |= IS_ASKED;
  if (n.kind === K.Program || n.kind === K.Block || n.kind === K.Case) n.list.forEach((s, i) => declares(s, [s, ...n.list.slice(i + 1)].flatMap(each => (each === s ? s.list.flatMap<Node>(d => (d.b === null ? [] : [d.b!])) : [each]))));
  for (const part of partsOf(n)) mark(part);
}
