"use dough";
// Which reads of elements the text of an ordinary module keeps inside
import { F, K, Node, T } from "./ast.ts";

/** On an index, and on `charCodeAt` where `NaN` would do: nothing in the text keeps it inside. On a declaration: what comes next can do without the value. On a call: the program is prepared for that. */
export const MAY_STRAY = F.Asserts;
/** On a declaration without a value: the program says that it has one where it is used. */
export const IS_PROMISED = F.Abstract;
/** On a declaration, a name in a pattern: the value is looked at before anything is computed with it, or it is only used on a condition. On a property: what gets its value is asked whether it has one. */
export const IS_WEIGHED = F.IndexSig;
/** On a variable that begins as an element of a list, which is gone through next */
export const IS_FIRST = F.CallSig;
/** On an array pattern: it takes apart what has been cut out of a text. */
export const IS_PARSED = F.CallSig;
/** On an index that is assigned, as in marks.ts */
const MAY_GROW = F.Star, MAY_SKIP = F.Readonly;
/** On a declaration: Bun's transpiler puts the value in the place of the one use, or it may. */
export const IS_MOVED = F.CallSig;
export const MAY_BE_MOVED = F.Derived;
/** Of the block that has the rest of a module */
export const IS_OUTERMOST = F.Derived;
/** On an index: it has `MAY_STRAY` only because that is cheap. */
export const LOOKS_INSIDE = F.Derived;
/** On an index: it may be below zero. */
export const MAY_SINK = F.Getter;
/** On a call: JavaScriptCore puts it in the place of the function that it ends. */
export const IS_LAST = F.CallSig;
/** On a function: it returns such a read. */
export const GIVES_STRAY = F.Asserts;
/** Not that, but what it has computed from one */
export const GIVES_NAN = F.IndexSig;
/** On `charCodeAt`: it is compared with a unit, and a number below or above all units does for `NaN`. */
export const IS_LESS = F.IndexSig;
export const IS_MORE = F.Abstract;
/** On an index that is counted through the list, and is beside the count */
export const GOES_BEYOND = F.IndexSig;
/** On an index that is counted through another list, and on any `charCodeAt` that nothing keeps inside */
export const GOES_ALONG = F.CallSig;

/** `i<a`: how far `i` is from the last place, `i<`: from some count, `i>`: the least `i`, `#a`: the least length, `=a`: that with which it began, `!a`: and which it still has, `@a[i]`: it is there */
type Known = Map<string, number>;

const COUNTS = ["map", "forEach", "filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex", "flatMap"];
const SEARCHES = ["indexOf", "lastIndexOf", "findIndex", "findLastIndex"];
const SHRINKS = ["pop", "shift", "splice"];

class Sum {
  constructor(
    readonly base: string,
    readonly more: number,
  ) {}
}

function bare(n: Node): Node {
  return n.kind === K.As || n.kind === K.NonNull ? bare(n.a!) : n;
}

export function spell(written: Node): string {
  const n = bare(written);
  if (n.kind === K.Ident) return n.str;
  if (n.kind === K.This) return "this";
  if (n.kind === K.Num) return String(n.num);
  if (n.kind === K.Str) return JSON.stringify(n.str);
  if (n.kind === K.Dot) return spell(n.a!) + "." + n.str;
  if (n.kind === K.Index) return spell(n.a!) + "[" + spell(n.b!) + "]";
  return n.kind === K.Binary ? "(" + spell(n.a!) + " " + n.op + " " + spell(n.b!) + ")" : "?";
}

/** `i++ + k` is `i + k` until it has run. */
function spellBefore(n: Node): string {
  const side = (e: Node): string => spell(bare(e).kind === K.Update && !bare(e).has(F.Prefix) ? bare(e).a! : e);
  return "(" + side(n.a!) + " " + n.op + " " + side(n.b!) + ")";
}

function spellAll(n: Node): string {
  return n.kind === K.Call || n.kind === K.Binary || n.kind === K.Logical ? partsOf(n).map(spellAll).join(" ") : spell(n);
}

function isLetter(s: string, at: int): boolean {
  const c = at < 0 || at >= s.length ? 32 : s.charCodeAt(at);
  return c === 36 || c === 95 || (c >= 48 && c <= 57) || ((c | 32) >= 97 && (c | 32) <= 122);
}

function mentions(key: string, name: string): boolean {
  for (let at = key.indexOf(name); at >= 0; at = key.indexOf(name, at + 1)) if (!isLetter(key, at - 1) && !isLetter(key, at + name.length)) return true;
  return false;
}

function partsOf(n: Node): Node[] {
  const all: Node[] = [];
  for (const part of [n.a, n.b, n.c, n.d]) if (part !== null && part.kind < K.TypeAlias) all.push(part);
  return [...all, ...n.list.filter(part => part.kind < K.TypeAlias)];
}

function leaves(n: Node): boolean {
  if (n.kind === K.Block) return n.list.length > 0 && leaves(n.list[n.list.length - 1]);
  if (n.kind === K.If) return n.c !== null && leaves(n.b!) && leaves(n.c);
  return n.kind === K.Return || n.kind === K.Break || n.kind === K.Continue || n.kind === K.Throw;
}

function uses(n: Node, name: string): boolean {
  return (n.kind === K.Ident && n.str === name) || partsOf(n).some(part => uses(part, name));
}

function vouchesFor(n: Node, name: string): boolean {
  return (n.kind === K.NonNull && n.a!.kind === K.Ident && n.a!.str === name) || partsOf(n).some(part => vouchesFor(part, name));
}

/** Whether JavaScript throws where the name is first used, if it is `undefined` */
function isNeeded(name: string, next: Node[], list: string = "?"): boolean {
  const n = next.find(each => uses(each, name));
  if (n === undefined) return true;
  const over = n.kind === K.For || n.kind === K.ForOf ? n.b : n.kind === K.While ? n.a : null;
  if (over !== null && !uses(over, name) && mentions(spellAll(over), list)) return false;
  const isIt = (part: Node | null): boolean => part !== null && bare(part).kind === K.Ident && bare(part).str === name;
  if ((n.kind === K.Dot || n.kind === K.Index || n.kind === K.Call || n.kind === K.Spread) && isIt(n.a)) return !n.has(F.Optional);
  if (n.kind === K.ForOf && isIt(n.b)) return true;
  if (n.kind === K.Decl && isIt(n.b)) return n.a!.kind !== K.Ident;
  if (n.kind === K.If || n.kind === K.Cond || n.kind === K.Logical || n.kind === K.Switch) return uses(n.a!, name) && isNeeded(name, [n.a!]);
  if (n.kind === K.Ident || n.kind === K.Func || n.kind === K.Class || n.kind === K.OptChain || n.kind === K.Try) return false;
  return isNeeded(name, n.kind === K.For ? partsOf(n).filter(part => part !== n.c) : partsOf(n));
}

/** There is no text for `undefined`. */
export function isJson(n: Node): boolean {
  return n.kind === K.Call && n.a!.str === "stringify" && n.a!.a?.str === "JSON";
}

function strays(n: Node): boolean {
  return n.kind === K.As ? strays(n.a!) : isJson(n) || ((n.kind === K.Index || n.kind === K.NonNull) && n.has(MAY_STRAY));
}

/** `list[i]?.part` */
function asksForItem(n: Node): boolean {
  return n.a !== null && n.kind !== K.Ident && ((n.has(F.Optional) && n.a.kind === K.Index) || asksForItem(n.a!));
}

function calls(n: Node, name: string): boolean {
  return (n.kind === K.Call && n.a!.str === name && !(n.a!.a?.kind === K.Dot && ["pop", "shift", "at", "get"].includes(name))) || partsOf(n).some(part => calls(part, name));
}

function givesStray(n: Node, isResult: boolean, names: Set<string>): boolean {
  if (isResult && n.kind === K.Cond) return givesStray(n.b!, true, names) || givesStray(n.c!, true, names);
  if (isResult && n.kind === K.Logical) return givesStray(n.b!, true, names);
  const isRead = (e: Node): boolean => strays(e) || (e.kind === K.OptChain && asksForItem(e.a!)) || (e.kind === K.As && bare(e).kind === K.Call && bare(e).a!.str === "get") || (e.kind === K.Call && (names.has("(?" + e.a!.str) || (names.has("(=" + e.a!.str) && e.list.some(isRead))));
  if (isResult) return isRead(n) || (bare(n).kind === K.Ident && names.has(bare(n).str));
  if (n.kind === K.Var) for (const d of n.list) if (d.b !== null && isRead(d.b)) names.add(d.a!.str);
  return n.kind >= K.Program && n.kind !== K.FuncDecl && partsOf(n).some(part => givesStray(part, n.kind === K.Return, names));
}

/** `names` has the variables that hold such a read, those that hold what has been computed from one with a `+`, and functions that return that with a `(` */
function reckons(written: Node, names: Set<string>): boolean {
  const n = bare(written), lacks = (e: Node): boolean => strays(e) || (bare(e).kind === K.Cond && (lacks(bare(e).b!) || lacks(bare(e).c!))) || (bare(e).kind === K.Ident && names.has(bare(e).str)) || (bare(e).kind === K.Call && names.has("(?" + bare(e).a!.str)) || reckons(e, names);
  if (n.kind === K.Cond) return reckons(n.b!, names) || reckons(n.c!, names);
  if (n.kind === K.Ident) return names.has("+" + n.str);
  if (n.kind === K.Binary) return n.op >= T.Plus && n.op <= T.StarStar && !isText(n) && (lacks(n.a!) || lacks(n.b!));
  if (n.kind === K.Unary) return (n.op === T.Minus || n.op === T.Plus) && lacks(n.a!);
  return n.kind === K.Call && ((n.a!.kind === K.Dot && n.a!.has(GOES_ALONG)) || names.has("(" + n.a!.str) || ((n.a!.a?.str === "Math" || names.has("(+" + n.a!.str)) && n.list.some(lacks)));
}

function givesNaN(n: Node, isResult: boolean, names: Set<string>): boolean {
  if (isResult) return reckons(n, names);
  for (const d of n.kind === K.Var ? n.list : []) if (d.b !== null && (strays(d.b) || reckons(d.b!, names))) names.add((strays(d.b!) ? "" : "+") + d.a!.str);
  const e = n.kind === K.Expr && n.a!.kind === K.Assign && n.a!.a!.kind === K.Ident ? n.a : null;
  if (e !== null && (reckons(e.b!, names) || (e.op !== T.Assign && (strays(e.b!) || names.has(bare(e.b!).str))))) names.add("+" + e.a!.str);
  return n.kind >= K.Program && n.kind !== K.FuncDecl && partsOf(n).filter(part => givesNaN(part, n.kind === K.Return, names)).length > 0;
}

/** Without end if it cannot be lowered twice */
function sizeOf(n: Node): number {
  return n.kind === K.Func || n.kind === K.Class || n.kind === K.Labeled ? Infinity : partsOf(n).reduce<number>((sum, part) => sum + sizeOf(part), 1);
}

function isFirst(s: Node, next: Node[]): boolean {
  const d = s.list.find(each => each.b?.kind === K.Index && each.a!.kind === K.Ident), n = d === undefined ? undefined : next.find(each => uses(each, d.a!.str));
  const over = n?.kind === K.For || n?.kind === K.ForOf ? n!.b : n?.kind === K.While ? n!.a : null;
  return s.op === T.Let && over !== null && mentions(spellAll(over), spell(d!.b!.a!)) && s.list.every(each => each === d || !uses(each, d!.a!.str));
}

function isText(n: Node): boolean {
  return n.kind === K.Str || n.kind === K.Template || (n.kind === K.Binary && n.op === T.Plus && (isText(n.a!) || isText(n.b!)));
}

function doesWithout(body: Node, name: string): boolean {
  const all = body.kind === K.Block ? body.list.slice() : [body], first = all.findIndex(each => uses(each, name));
  const ends = (n: Node): boolean => n.kind === K.Return || n.kind === K.Throw || n.kind === K.Call || partsOf(n).some(ends);
  return first < 0 || all.slice(0, first).some(ends) || !isNeeded(name, all);
}

export function asksIfThere(n: Node, name: string): boolean {
  const isIt = (part: Node | null): boolean => part?.kind === K.Ident && part!.str === name, isNothing = (part: Node): boolean => part.kind === K.Null || (part.kind === K.Ident && part.str === "undefined");
  if (n.kind === K.Binary && n.op >= T.EqEq && n.op <= T.NotEqEq && [n.a!, n.b!].some(isIt) && [n.a!, n.b!].some(isNothing)) return true;
  if ((n.kind === K.If || n.kind === K.Cond || n.kind === K.Logical || (n.kind === K.Unary && (n.op === T.Bang || n.op === T.Typeof))) && isIt(n.a)) return true;
  return partsOf(n).some(part => asksIfThere(part, name));
}

function isWeighed(name: string, next: Node[]): boolean {
  const n = next.find(each => uses(each, name));
  if (n === undefined || n.kind === K.Ident || n.kind === K.Func || n.kind === K.Class || (n.kind >= K.For && n.kind <= K.DoWhile)) return false;
  const isIt = (part: Node | null): boolean => part !== null && bare(part).kind === K.Ident && bare(part).str === name;
  if (n.kind === K.Binary && n.op >= T.Lt && n.op <= T.NotEqEq && (isIt(n.a) || isIt(n.b))) return true;
  if (n.kind === K.If || n.kind === K.Cond || n.kind === K.Logical || n.kind === K.Switch) return !uses(n.a!, name) || isIt(n.a) || isWeighed(name, [n.a!]);
  if (n.kind === K.Binary && (isIt(n.a) || isIt(n.b)) && isText(n)) return true;
  const shows = n.kind === K.Template || (n.kind === K.Call && (n.a!.str === "String" || n.a!.str === "isNaN" || ["console", "JSON", "Number"].includes(n.a!.a?.str ?? "")));
  return (shows && n.list.some(isIt)) || (n.kind === K.Unary && (n.op === T.Typeof || n.op === T.Bang) && isIt(n.a)) || isWeighed(name, partsOf(n));
}

function countUses(n: Node, name: string): number {
  return partsOf(n).reduce<number>((sum, part) => sum + countUses(part, name), n.kind === K.Ident && n.str === name ? 1 : 0);
}

function beginsWith(n: Node, name: string): boolean {
  if (n.kind === K.Ident) return n.str === name;
  if (n.kind === K.Var) return n.list[0].a!.kind === K.Ident && n.list[0].b !== null && beginsWith(n.list[0].b!, name);
  return [K.Return, K.Expr, K.Dot, K.Index, K.Call, K.As, K.NonNull].includes(n.kind) && n.a !== null && beginsWith(n.a, name);
}

function isLiteral(e: Node): boolean {
  return e.kind <= K.Template || (e.kind >= K.Null && e.kind <= K.False) || e.str === "undefined" || ((e.kind === K.Unary || e.kind === K.Binary) && partsOf(e).every(part => part.kind === K.Ident || isLiteral(part)));
}

/** Of the constants of a module, those that nothing else comes before */
export function markConstants(program: Node): void {
  for (const top of program.list) {
    const s = top.kind === K.ExportDecl ? top.a! : top, isConst = s.kind === K.Var && s.op === T.Const;
    if (!isConst && s.kind < K.TypeAlias && s.kind !== K.Empty && s.a?.kind !== K.Str && !s.has(F.Declare | F.TypeOnly) && !(s.kind === K.FuncDecl && s.a!.a === null)) return;
    for (const d of isConst ? s.list : []) if (d.b !== null && (isLiteral(bare(d.b)) || bare(d.b).kind === K.Ident || bare(d.b).kind === K.Dot)) d.flags |= MAY_BE_MOVED;
  }
}

function howMoved(s: Node, d: Node, next: Node[]): number {
  if (d.b === null || d.a!.kind !== K.Ident || s.op === T.Var) return 0;
  const name = d.a!.str;
  if (bare(d.b).kind === K.Ident ? ["undefined", "NaN", "Infinity"].includes(bare(d.b).str) : isLiteral(bare(d.b))) return MAY_BE_MOVED;
  if ([...s.list, ...next].reduce<number>((sum, each) => sum + countUses(each, name), 0) !== 2) return 0;
  const at = next.findIndex(each => uses(each, name));
  const isCalled = (n: Node): boolean => (n.kind === K.Call && bare(n.a!).kind === K.Ident && bare(n.a!).str === name) || partsOf(n).some(isCalled);
  if (at >= 0 && isCalled(next[at]) && [K.Dot, K.Index].includes(bare(d.b).kind)) return 0;
  if (at === 0 && d === s.list.at(-1) && beginsWith(next[0], name)) return IS_MOVED;
  return next.slice(0, Math.max(at, 0)).every(each => each.kind === K.Var || each.kind >= K.TypeAlias) ? MAY_BE_MOVED : 0;
}

function markLast(n: Node, isResult: boolean): void {
  if (isResult && n.kind === K.Call) n.flags |= IS_LAST;
  else if (isResult && (n.kind === K.Cond || n.kind === K.Logical)) for (const way of [n.b, n.c]) way === null ? 0 : markLast(way, true);
  else if (isResult && (n.kind === K.As || n.kind === K.NonNull)) markLast(n.a!, true);
  else if (n.kind >= K.Program && n.kind !== K.FuncDecl && n.kind !== K.Try && n.kind !== K.ForOf) for (const part of partsOf(n)) markLast(part, n.kind === K.Return);
}

function doubtAll(n: Node): void {
  if (n.kind === K.Index && !n.has(MAY_STRAY)) n.flags |= MAY_STRAY | LOOKS_INSIDE;
  if (n.kind === K.Call && n.a!.kind === K.Dot && n.a!.str === "charCodeAt" && !n.a!.has(GOES_ALONG)) n.a!.flags |= GOES_ALONG | LOOKS_INSIDE;
  if (n.kind < K.TypeAlias || n.kind === K.Namespace) partsOf(n).forEach(doubtAll);
}

function weighAll(pattern: Node, next: Node[]): void {
  for (const e of pattern.kind === K.ArrayPat ? pattern.list : []) if (e.kind === K.Ident && isWeighed(e.str, next)) e.flags |= IS_WEIGHED;
}

function asksLength(n: Node, name: string): boolean {
  return (n.kind === K.Dot && n.str === "length" && spell(n.a!) === name) || partsOf(n).some(part => asksLength(part, name));
}

function isParsed(written: Node): boolean {
  const n = bare(written), method = n.kind === K.Call && n.a!.kind === K.Dot ? n.a!.str : "";
  if (n.kind === K.OptChain || n.kind === K.Logical) return isParsed(n.a!);
  return ["split", "match", "exec"].includes(method) || (["map", "filter", "slice", "reverse"].includes(method) && isParsed(n.a!.a!));
}

export class Strays {
  constructor(
    private readonly getters: Gc<Set<string>>,
    private readonly reckoning: Gc<Set<string>>,
  ) {}

  private readonly callable = new Map<Node, string>();

  private readonly functions = new Map<Node, string>();

  /** Names for the lengths of lists */
  private readonly lengths = new Map<string, string>();

  run(program: Node, believes: boolean): void {
    this.findGiven(program, new Set<string>());
    this.visit(program, new Map<string, number>());
    for (const [f, name] of this.callable) this.reckoning.add("(" + name);
    for (const [f, name] of this.callable) if (givesNaN(f.a!, f.has(F.ExprBody), new Set<string>(f.list.map(p => p.a!.str)))) this.reckoning.add("+" + name);
    for (const [f, name] of this.callable) if (givesStray(f.a!, f.has(F.ExprBody), new Set<string>(f.list.map(p => p.a!.str)))) this.reckoning.add("=" + name);
    for (let before = -1; before < this.reckoning.size; ) {
      before = this.reckoning.size;
      for (const [f, name] of [...this.functions]) if (givesStray(f.a!, f.has(F.ExprBody), new Set<string>([...this.reckoning].map(each => "(" + each)))) (f.flags |= GIVES_STRAY), this.reckoning.add("?" + name), this.functions.delete(f);
    }
    for (let before = -1; before < this.reckoning.size; ) {
      before = this.reckoning.size;
      for (const [f, name] of this.functions) if (givesNaN(f.a!, f.has(F.ExprBody), new Set<string>([...this.reckoning].map(each => "(" + each)))) (f.flags |= GIVES_NAN), this.reckoning.add(name);
    }
    if (!believes) doubtAll(program);
  }

  private sum(written: Node): Sum {
    const n = bare(written);
    if (n.kind === K.Num) return new Sum("", n.num);
    if (n.kind === K.Unary && n.op === T.Minus && n.a!.kind === K.Num) return new Sum("", 0 - n.a!.num);
    if (n.kind === K.Update) return new Sum(spell(n.a!), n.has(F.Prefix) ? 0 : n.op === T.Inc ? -1 : 1);
    if (n.kind !== K.Binary || (n.op !== T.Plus && n.op !== T.Minus) || n.b!.kind !== K.Num) return new Sum(spell(n), 0);
    const left = this.sum(n.a!);
    return new Sum(left.base, left.more + (n.op === T.Plus ? n.b!.num : 0 - n.b!.num));
  }

  private listOf(base: string): string | undefined {
    return base.endsWith(".length") ? base.slice(0, -7) : this.lengths.get(base);
  }

  /** After its parts have run */
  private isInside(within: Node, at: Node, known: Known): boolean {
    const list = spell(within), index = bare(at), { base, more } = this.sum(index);
    if (known.has("@" + list + "[" + spell(at) + "]")) return true;
    if (base === "") return more < (within.kind === K.Str ? within.str.length : (known.get("#" + list) ?? 0));
    if (this.listOf(base) === list) return more < 0 && 0 - more <= (known.get("#" + list) ?? 0);
    if ((index.kind === K.Call && index.a!.a?.str === "Math") || (index.kind === K.Binary && (index.op === T.Percent || (index.op >= T.Shr && index.op <= T.Bar)))) return true;
    const isCounted = (e: Node): boolean => (known.get(this.sum(e).base + "<") ?? -Infinity) >= this.sum(e).more && (known.get(this.sum(e).base + ">") ?? 0) + this.sum(e).more >= 0;
    if (index.kind === K.Binary && index.op === T.Plus && bare(index.a!).op === T.Star && isCounted(index.b!) && (isCounted(bare(index.a!).a!) || isCounted(bare(index.a!).b!))) return true;
    if (known.get(base + "<" + list) === -Infinity) return false;
    return Math.max(known.get(base + "<" + list) ?? -Infinity, known.get(base + "<") ?? -Infinity) >= more && (known.get(base + ">") ?? 0) + more >= 0;
  }

  /** Of what the list began with */
  private isBeyond(n: Node, known: Known): boolean {
    const list = spell(n.a!), { base, more } = this.sum(n.b!), isRow = this.rows.has(list) && base === "" && more >= this.rows.get(list)!;
    if (isRow || (this.filled.has(list) && !known.has(base + "<" + list) && !known.has("@" + spell(n)))) return true;
    return !known.has(base + "<" + list) && (base === "" ? more : (known.get(base + ">") ?? -Infinity) + more) >= (known.get("=" + list) ?? Infinity);
  }

  /** Names for the items of lists of lists that have been written out, with the length of the first */
  private readonly rows = new Map<string, number>();
  private readonly tables = new Map<string, number>();
  /** `name i` for parameters that get a list which is written out, and the names of those of the function at hand */
  private readonly given = new Set<string>();
  private filled: Gc<Set<string>> = new Set<string>();

  private findGiven(n: Node, written: Set<string>): void {
    if (n.kind === K.Decl && n.b !== null && bare(n.b).kind === K.Array) written.add(n.a!.str);
    if (n.kind === K.Call && n.a!.kind === K.Dot && ["push", "unshift"].includes(n.a!.str)) written.delete(n.a!.a!.str);
    if (n.kind === K.Call || n.kind === K.New) n.list.forEach((e, i) => void (bare(e).kind === K.Array || (e.kind === K.Ident && written.has(e.str)) ? this.given.add(n.a!.str + " " + i) : 0));
    for (const part of partsOf(n)) this.findGiven(part, written);
  }

  /** After it has run */
  private isThere(n: Node, known: Known): boolean {
    const method = n.kind === K.Call && n.a!.kind === K.Dot ? n.a!.str : "";
    return method === "get" && n.list.length === 1 ? known.has(spell(n.list[0]) + "<" + spell(n.a!.a!)) : n === this.takes;
  }

  /** What the function that comes next is called */
  private named = "";

  private readonly parsed = new Set<string>();
  private readonly sheets = new Set<string>();

  /** A list of what has been parsed */
  private isSheet(written: Node): boolean {
    const n = bare(written), method = n.kind === K.Call && n.a!.kind === K.Dot ? n.a!.str : "", make = method === "map" || method === "from" ? n.list.at(-1) : undefined;
    if (make?.kind === K.Func) return make!.has(F.ExprBody) && isParsed(make!.a!);
    return n.kind === K.Ident ? this.sheets.has(n.str) : method === "matchAll" || (["filter", "slice", "sort", "toSorted", "reverse"].includes(method) && this.isSheet(n.a!.a!));
  }

  private isRow(n: Node): boolean {
    return isParsed(n) || this.parsed.has(spell(n)) || (bare(n).kind === K.Index && this.isSheet(bare(n).a!));
  }

  private takesRow(name: Node): void {
    if (name.kind === K.ArrayPat) name.flags |= IS_PARSED;
    else this.parsed.add(name.str);
  }
  private readonly sifted = new Set<string>();

  /** From a list that was not empty */
  private takes: Node | null = null;

  /** Calls of `charCodeAt` that nothing keeps inside */
  private readonly units = new Set<Node>();
  private isInTest = false;

  private endsOfText(n: Node): void {
    const mark = (part: Node | null, flags: number): void => void (part !== null && this.units.has(bare(part)) && (bare(part).a!.flags |= flags));
    const isUnit = (e: Node): boolean => e.kind === K.Num && e.num >= 0 && e.num < 65536;
    if (n.kind === K.Binary && n.op >= T.EqEq && n.op <= T.NotEqEq) for (const [x, y] of [[n.a!, n.b!], [n.b!, n.a!]]) if (isUnit(y)) mark(x, MAY_STRAY | IS_LESS);
    const areUnits = n.kind === K.Binary && n.op >= T.Lt && n.op <= T.NotEqEq && [n.a!, n.b!].every(e => e.kind === K.Call && e.a!.str === "charCodeAt"), isUp = n.op === T.Lt || n.op === T.Le;
    if (areUnits) mark(n.a, MAY_STRAY | (isUp ? IS_MORE : IS_LESS)), mark(n.b, MAY_STRAY | (isUp ? IS_LESS : IS_MORE));
    if (n.kind === K.Binary && n.op >= T.Lt && n.op <= T.Ge && isUnit(n.b!)) mark(n.a, MAY_STRAY | (n.op === T.Lt || n.op === T.Le ? IS_MORE : IS_LESS));
    if (n.kind === K.Binary && n.op >= T.Lt && n.op <= T.Ge && isUnit(n.a!)) mark(n.b, MAY_STRAY | (n.op === T.Lt || n.op === T.Le ? IS_LESS : IS_MORE));
    if (n.kind === K.Switch && n.list.every(c => c.a === null || isUnit(c.a))) mark(n.a, MAY_STRAY | IS_LESS);
    if (n.kind === K.Binary && n.op >= T.Shl && n.op <= T.Caret) for (const side of [n.a, n.b]) mark(side, MAY_STRAY);
    if (n.kind === K.Logical || (n.kind === K.Unary && n.op === T.Bang)) mark(n.a, MAY_STRAY);
    if (n.kind === K.Call && (this.isInTest || n.a!.str === "isNaN")) for (const arg of n.list) mark(arg, MAY_STRAY);
    if (n.kind === K.Assign && this.isInTest) mark(n.b, MAY_STRAY);
  }

  private test(n: Node, known: Known): void {
    this.isInTest = true;
    this.visit(n, known);
    this.isInTest = false;
  }

  private raise(known: Known, key: string, to: number): void {
    if (!key.includes("?")) known.set(key, Math.max(known.get(key) ?? -Infinity, to));
  }

  /** `x < y + more` */
  private less(x: string, y: string, more: number, known: Known): void {
    const list = this.listOf(y);
    if (x === "") return list !== undefined ? this.raise(known, "#" + list, 1 - more) : this.raise(known, y + ">", 1 - more);
    if (this.listOf(x) !== undefined) return;
    if (list !== undefined) this.raise(known, x + "<" + list, 0 - more), this.raise(known, "#" + list, (known.get(x + ">") ?? 0) + 1 - more);
    else this.raise(known, x + "<", y === "" ? 0 : Math.max(0, 0 - more));
    if (list === undefined && y !== "") this.raise(known, y + ">", (known.get(x + ">") ?? 0) + 1 - more);
  }

  /** Names for the greatest of some numbers */
  private readonly longest = new Map<string, Gc<Node[]>>();

  private mostOf(n: Node): Node[] {
    return n.kind === K.Call && n.a!.str === "max" && n.a!.a?.str === "Math" ? n.list.slice() : [];
  }

  private mayExceed(name: string, lengths: Node[], known: Known): void {
    for (const each of lengths) if (this.listOf(spell(each)) !== undefined) this.raise(known, name + "<" + this.listOf(spell(each))!, -Infinity);
  }

  private learn(written: Node | null, holds: boolean, known: Known): void {
    if (written === null) return;
    const n = written.kind === K.OptChain ? written.a! : bare(written);
    if (n.kind === K.Unary && n.op === T.Bang) return this.learn(n.a, !holds, known);
    if (n.kind === K.Logical && n.op === (holds ? T.AndAnd : T.OrOr)) for (const side of [n.a, n.b]) this.learn(side, holds, known);
    if (holds && n.kind === K.Logical && n.op === T.OrOr) for (const side of [n.a!, n.b!]) if (side.kind === K.Binary && side.op === T.Lt) this.mayExceed(spell(side.a!), [side.b!], known);
    if (holds && n.kind === K.Binary && (n.op === T.Lt || n.op === T.Le)) this.mayExceed(spell(n.a!), this.longest.get(spell(n.b!)) ?? this.mostOf(n.b!), known);
    if (holds && n.kind === K.Update && n.op === T.Dec) this.raise(known, spell(n.a!) + ">", n.has(F.Prefix) ? 1 : 0);
    if (holds && (n.kind === K.Ident || n.kind === K.Dot) && this.listOf(spell(n)) === undefined) this.raise(known, spell(n) + ">", 1);
    if (holds && n.kind === K.Index) this.raise(known, "@" + spell(n), 0);
    if (holds && this.listOf(spell(n)) !== undefined) this.raise(known, "#" + this.listOf(spell(n))!, 1);
    if (holds && n.kind === K.Call && n.a!.str === "hasOwn" && n.list.length === 2) this.raise(known, spell(n.list[1]) + "<" + spell(n.list[0]), 0);
    if (holds && n.kind === K.Call && n.a!.kind === K.Dot && ["has", "hasOwnProperty"].includes(n.a!.str) && n.list.length === 1) this.raise(known, spell(n.list[0]) + "<" + spell(n.a!.a!), 0);
    if (n.kind !== K.Binary) return;
    if (n.op === T.In && holds) this.raise(known, spell(n.a!) + "<" + spell(n.b!), 0);
    const a = this.sum(n.a!), b = this.sum(n.b!);
    if (n.op >= T.Lt && n.op <= T.Ge) {
      const isUp = (n.op === T.Lt || n.op === T.Le) === holds, isStrict = (n.op === T.Lt || n.op === T.Gt) === holds;
      return isUp ? this.less(a.base, b.base, b.more - a.more + (isStrict ? 0 : 1), known) : this.less(b.base, a.base, a.more - b.more + (isStrict ? 0 : 1), known);
    }
    if (n.op < T.EqEq || n.op > T.NotEqEq) return;
    const isSame = (n.op === T.EqEq || n.op === T.EqEqEq) === holds, isNothing = n.b!.kind === K.Null || b.base === "undefined", list = this.listOf(a.base);
    if (bare(n.a!).kind === K.Index && (isNothing ? !isSame : isSame && n.b!.kind <= K.Str)) this.raise(known, "@" + spell(n.a!), 0);
    if (list !== undefined && b.base === "") this.raise(known, "#" + list, isSame ? b.more : b.more === 0 ? 1 : 0);
    if (!isSame && list === undefined && this.listOf(b.base) !== undefined) this.less(a.base, b.base, b.more - a.more, known);
    if (!isSame && b.base === "" && known.get(a.base + ">") === b.more) known.set(a.base + ">", b.more + 1);
  }

  /** `by` is NaN if nothing is known of the new value, and infinite if only its way is. */
  private written(name: string, by: number, known: Known): void {
    const least = known.get(name + ">") ?? 0;
    for (const [key, value] of [...known]) {
      if (key === name + ">" && by > -Infinity) known.set(key, by === Infinity ? value : value + by);
      else if (key.startsWith(name + "<") && by < Infinity) known.set(key, by === -Infinity ? value : value - by);
      else if (mentions(key, name)) known.delete(key);
    }
    if (by < 0) known.set(name + ">", least + by);
  }

  private stepOf(n: Node): number {
    if (n.kind === K.Update) return n.op === T.Inc ? 1 : -1;
    return n.op === T.PlusEq ? (n.b!.kind === K.Num ? n.b!.num : Infinity) : n.op === T.MinusEq ? (n.b!.kind === K.Num ? 0 - n.b!.num : -Infinity) : NaN;
  }

  /** What may have run any number of times */
  private forget(n: Node, known: Known): void {
    if (n.kind === K.Assign && n.a!.kind === K.Index) known.delete("!" + spell(n.a!.a!));
    if ((n.kind === K.Update || n.kind === K.Assign) && n.a!.kind !== K.Index) this.written(spell(n.a!), this.stepOf(n) * Infinity, known);
    if (n.kind === K.Call) this.called(n, known, false);
    for (const part of partsOf(n)) this.forget(part, known);
  }

  private called(n: Node, known: Known, hasRun: boolean = true): void {
    const shrinks = n.a!.kind === K.Dot && SHRINKS.includes(n.a!.str) ? spell(n.a!.a!) : null, isOwn = n.a!.kind === K.Ident || n.a!.a?.kind === K.This;
    for (const key of [...known.keys()]) if (key.startsWith("!") && n.a!.a?.str !== "console") known.delete(key);
    if (shrinks !== null && (known.get("#" + shrinks) ?? 0) > 0) this.takes = n;
    if (hasRun && n.a!.str === "set" && n.a!.kind === K.Dot && n.list.length === 2) this.raise(known, spell(n.list[0]) + "<" + spell(n.a!.a!), 0);
    for (const key of [...known.keys()]) if ((shrinks !== null && mentions(key, shrinks)) || (isOwn && key.startsWith("this.") && key.includes("<"))) known.delete(key);
  }

  private begins(name: string, value: Node, known: Known): void {
    const v = bare(value), { base, more } = this.sum(v), list = this.listOf(base), method = v.kind === K.Call && v.a!.kind === K.Dot ? v.a!.str : "";
    if (list !== undefined && more === 0) this.lengths.set(name, list);
    else this.lengths.delete(name);
    if (list !== undefined) this.less(name, base, more + 1, known), known.set(name + ">", more + (known.get("#" + list) ?? 0));
    if (base === "") known.set(name + ">", more);
    for (const [key, spare] of base === "" || list !== undefined ? [] : [...known]) {
      if (key.startsWith(base + "<")) known.set(name + key.slice(base.length), spare - more);
      if (key === base + ">") known.set(name + ">", spare + more);
    }
    if (v.kind === K.Array) known.set("#" + name, v.list.filter(e => e.kind !== K.Spread).length), known.set("=" + name, v.list.length);
    if (v.kind === K.Array && v.list.every(e => e.kind !== K.Spread)) known.set("!" + name, v.list.length);
    if (v.kind === K.Array && v.list.at(0)?.kind === K.Array) this.tables.set(name, v.list[0].list.length);
    this.longest.set(name, this.mostOf(v));
    if (["sort", "toSorted", "filter"].includes(method)) this.sifted.add(name);
    else this.sifted.delete(name);
    if (isParsed(v) || (bare(v).kind === K.Index && this.isSheet(bare(v).a!))) this.parsed.add(name);
    else this.parsed.delete(name);
    if (this.isSheet(v)) this.sheets.add(name);
    else this.sheets.delete(name);
    if (method === "split" || method === "exec" || method === "match") known.set("#" + name, 1);
    if (SEARCHES.includes(method)) known.set(name + "<" + spell(v.a!.a!), 0), known.set(name + ">", -1);
    if (v.kind === K.Call ? v.a!.a?.str === "Math" : v.kind === K.Binary && (v.op === T.Percent || (v.op >= T.Shr && v.op <= T.Bar))) known.set(name + "<", 0);
  }

  private meet(into: Known, a: Known, b: Known): void {
    const both = [...a].filter(([key]) => b.has(key)).map(([key, value]): [string, number] => [key, Math.min(value, b.get(key)!)]);
    into.clear();
    for (const [key, value] of both) into.set(key, value);
  }

  private ways(test: Node, yes: Node | null, no: Node | null, known: Known): void {
    this.visit(test, known);
    const a = new Map<string, number>(known), b = new Map<string, number>(known);
    this.learn(test, true, a);
    this.learn(test, false, b);
    if (yes !== null) this.visit(yes, a);
    if (no !== null) this.visit(no, b);
    this.meet(known, yes !== null && leaves(yes) ? b : a, no !== null && leaves(no) ? a : b);
  }

  private counts(call: Node, f: Node, known: Known): void {
    const method = call.a!.kind === K.Dot ? call.a!.str : "", first = COUNTS.includes(method) || method === "from" ? 1 : method === "reduce" || method === "reduceRight" ? 2 : -1;
    const index = first < 0 ? null : (f.list.at(first)?.a ?? null), all = first < 0 ? null : (f.list.at(first + 1)?.a ?? null);
    if (index?.kind !== K.Ident) return;
    known.set(index!.str + "<" + (method === "from" ? "" : spell(call.a!.a!)), 0);
    if (all?.kind === K.Ident) known.set(index!.str + "<" + all!.str, 0);
  }

  private goesThrough(n: Node, known: Known): void {
    const left = n.a!.kind === K.Var ? n.a!.list[0].a! : n.a!, right = bare(n.b!), method = right.kind === K.Call && right.a!.kind === K.Dot ? right.a!.str : "";
    weighAll(left, [n.d!]);
    if (left.kind === K.Ident && this.tables.has(spell(right))) this.rows.set(left.str, this.tables.get(spell(right))!);
    const name = method === "entries" ? (left.list.at(0) ?? null) : left;
    if (name?.kind !== K.Ident) return;
    this.written(name!.str, NaN, known);
    if (n.kind === K.ForIn) known.set(name!.str + "<" + spell(right), 0);
    else if (method === "keys" || method === "entries") known.set(name!.str + "<" + spell(right.list.at(0) ?? right.a!.a!), 0);
  }

  private visit(n: Node, known: Known, call: Node | null = null): void {
    switch (n.kind) {
      case K.If:
      case K.Cond:
        return this.ways(n.a!, n.b, n.c, known);
      case K.Logical:
        if (n.op === T.AndAnd) this.ways(n.a!, n.b, null, known);
        else this.ways(n.a!, null, n.b, known);
        return this.endsOfText(n);
      case K.For:
      case K.While:
      case K.DoWhile:
      case K.ForOf:
      case K.ForIn: {
        const test = n.kind === K.For ? n.b : n.kind === K.While ? n.a : null;
        if (n.kind === K.For && n.a !== null) this.visit(n.a, known);
        if (n.kind === K.ForOf || n.kind === K.ForIn) this.visit(n.b!, known), this.goesThrough(n, known);
        if (n.kind === K.ForOf && n.a!.kind === K.Var && this.isSheet(n.b!)) this.takesRow(n.a!.list[0].a!);
        for (const part of partsOf(n)) if (n.kind !== K.For || part !== n.a) this.forget(part, known);
        if (test !== null) this.test(test, known);
        const inside = new Map<string, number>(known);
        this.learn(test, true, inside);
        this.visit(n.d!, inside);
        if (n.kind === K.For && n.c !== null) this.visit(n.c, inside);
        if (n.kind === K.DoWhile) this.test(n.a!, inside);
        return;
      }
      case K.Switch:
      case K.Try:
        for (const part of partsOf(n)) this.visit(part, new Map<string, number>(known));
        this.endsOfText(n);
        return this.forget(n, known);
      case K.Func: {
        const named = this.named, filled = this.filled, inside = new Map<string, number>([...known].filter(([key]) => call !== null || key.startsWith("#") || key.startsWith("=")));
        for (const p of n.list) if (p.a!.kind === K.Ident && n.a !== null && isWeighed(p.a!.str, [n.a])) p.flags |= IS_WEIGHED;
        for (const p of n.list) if (p.a!.kind === K.Ident && n.a !== null && doesWithout(n.a, p.a!.str)) p.flags |= MAY_STRAY;
        for (const p of n.list) if (p.a!.kind === K.Ident) this.written(p.a!.str, NaN, inside), this.lengths.delete(p.a!.str);
        if (call !== null) this.counts(call, n, inside);
        for (const p of n.list) this.parsed.delete(p.a!.str), this.sheets.delete(p.a!.str);
        const row = call !== null && call.a!.kind === K.Dot && this.isSheet(call.a!.a!) ? n.list.at(call.a!.str.startsWith("reduce") ? 1 : 0) : undefined;
        if (row !== undefined) this.takesRow(row!.a!);
        this.filled = new Set<string>([...filled, ...n.list.filter((p, i) => this.given.has((n.str || named) + " " + i) && n.a !== null && !asksLength(n.a, p.a!.str)).map(p => p.a!.str)]);
        for (const p of n.list) if (n.a !== null) weighAll(p.a!, [n.a]);
        if (n.a !== null && !n.has(F.Async | F.Star | F.Ctor)) markLast(n.a, n.has(F.ExprBody));
        for (const part of partsOf(n)) this.visit(part, inside);
        this.named = named;
        this.filled = filled;
        if (n.a !== null && (n.str || named) !== "" && call === null && !n.has(F.Async | F.Star | F.Ctor | F.Getter | F.Setter)) this.callable.set(n, n.str || named);
        if (n.a !== null && !calls(n.a, n.str || this.named) && givesStray(n.a, n.has(F.ExprBody), new Set<string>())) (n.flags |= GIVES_STRAY), this.reckoning.add("?" + (n.str || named));
        else if (n.a !== null && (n.str || named) !== "" && call === null && !n.has(F.Async | F.Star | F.Ctor | F.Getter | F.Setter) && !calls(n.a, n.str || named)) this.functions.set(n, n.str || named);
        return call === null ? undefined : this.forget(n, known);
      }
      case K.Program:
      case K.Block:
      case K.Case:
        n.list.forEach((s, i) => {
          if (s.kind === K.Var) s.list.forEach((d, j) => void (d.flags |= d.a!.kind === K.Ident && !isNeeded(d.a!.str, [...s.list.slice(j + 1), ...n.list.slice(i + 1)], d.b !== null && bare(d.b).kind === K.Index ? spell(bare(d.b).a!) : "?") ? MAY_STRAY : 0));
          if (s.kind === K.Var) s.list.forEach((d, j) => (d.a!.kind === K.ArrayPat ? d.a!.list.slice() : d.a!.kind === K.ObjectPat ? d.a!.list.flatMap<Node>(part => (part.b === null ? [] : [part.b!])) : [d]).forEach(e => void (e.flags |= (e === d ? d.a! : e).kind === K.Ident && isWeighed((e === d ? d.a! : e).str, [...s.list.slice(j + 1), ...n.list.slice(i + 1)]) ? IS_WEIGHED : 0)));
          if (s.kind === K.Var) s.list.forEach((d, j) => (d.a!.kind === K.ArrayPat ? d.a!.list.slice() : []).forEach(e => void (e.flags |= e.kind === K.Ident && !isNeeded(e.str, [...s.list.slice(j + 1), ...n.list.slice(i + 1)]) ? MAY_STRAY : 0)));
          if (s.kind === K.Var && isFirst(s, n.list.slice(i + 1)) && sizeOf(n) < 200) s.flags |= IS_FIRST;
          for (const d of s.kind === K.Var && n.kind !== K.Program && !n.has(IS_OUTERMOST) ? s.list : []) d.flags |= howMoved(s, d, n.list.slice(i + 1));
          for (const d of s.kind === K.Var ? s.list : []) if (d.b === null && n.list.some(each => vouchesFor(each, d.a!.str))) d.flags |= IS_PROMISED;
        });
        break;
      default:
        break;
    }
    if (n.kind >= K.TypeAlias) return;
    if (n.b?.kind === K.Func && (n.kind === K.Member || n.kind === K.Prop || n.kind === K.Decl)) this.named = n.a!.str;
    if ((n.kind === K.Member || n.kind === K.Prop) && (n.has(F.Getter) || n.a!.str.startsWith("get "))) this.getters.add(n.a!.str.replace("get ", ""));
    if (n.kind === K.Index && bare(n.b!).kind === K.Binary && (known.get(spellBefore(bare(n.b!)) + "<" + spell(n.a!)) ?? 0) < 0) n.flags |= MAY_STRAY | GOES_BEYOND;
    for (const part of partsOf(n)) this.visit(part, known, n.kind === K.Call && part !== n.a ? n : null);
    if (n.kind === K.Index && !this.isInside(n.a!, n.b!, known)) n.flags |= known.has(this.sum(n.b!).base + "<" + spell(n.a!)) ? MAY_STRAY | GOES_BEYOND : [...known.keys()].some(key => key.startsWith(this.sum(n.b!).base + "<")) ? MAY_STRAY | GOES_ALONG : MAY_STRAY;
    if (n.kind === K.Index && ((known.get(this.sum(n.b!).base + ">") ?? Infinity) + this.sum(n.b!).more < 0 || (bare(n.b!).kind === K.Call && SEARCHES.includes(bare(n.b!).a!.str)))) n.flags |= MAY_SINK;
    if (n.kind === K.Index && n.has(MAY_STRAY) && n.b!.kind === K.Num && this.isRow(n.a!)) n.flags |= GOES_BEYOND;
    if (n.kind === K.Index && n.has(MAY_STRAY) && this.sifted.has(spell(n.a!)) && (n.b!.kind === K.Num || asksLength(n.b!, spell(n.a!)))) n.flags |= GOES_BEYOND;
    if (n.kind === K.Decl && n.a!.kind === K.ArrayPat && n.b !== null && this.isRow(n.b)) n.a!.flags |= IS_PARSED;
    if (n.kind === K.NonNull && !this.isThere(n.a!, known)) n.flags |= MAY_STRAY;
    if (n.kind === K.Call && n.a!.kind === K.Dot && n.a!.str === "charCodeAt" && n.list.length === 1 && !this.isInside(n.a!.a!, n.list[0], known)) this.units.add(n), (n.a!.flags |= GOES_ALONG);
    this.endsOfText(n);
    if (n.kind === K.Call) this.called(n, known);
    if (n.kind === K.Decl && n.a!.kind === K.Ident) this.written(n.a!.str, NaN, known);
    if (n.kind === K.Decl && n.a!.kind === K.Ident && n.b !== null) this.begins(n.a!.str, n.b, known);
    if (n.kind !== K.Update && n.kind !== K.Assign) return;
    if (n.a!.kind === K.Index && n.op === T.Assign && this.isBeyond(n.a!, known)) n.a!.flags |= n.a!.b!.kind === K.Num && n.a!.b!.num > (known.get("!" + spell(n.a!.a!)) ?? Infinity) ? MAY_GROW | MAY_SKIP : MAY_GROW;
    if (n.a!.kind === K.Index) known.delete("!" + spell(n.a!.a!));
    if (n.a!.kind === K.Index) return this.raise(known, "@" + spell(n.a!), 0);
    this.written(spell(n.a!), this.stepOf(n), known);
    if (n.kind === K.Assign && n.op === T.Assign) this.begins(spell(n.a!), n.b!, known);
  }
}
