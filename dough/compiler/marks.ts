"use dough";
// What the text of an ordinary module tells ahead of its types
import { asciiLower } from "dough";
import { nameByKey } from "./opened.ts";
import { F, K, Node, PERHAPS, SURELY, T, isReserved, isTaken } from "./ast.ts";
import { BOUND, each } from "./plainer.ts";
import { Scattering } from "./scattering.ts";
import { GOES_BEYOND, IS_WEIGHED, LOOKS_INSIDE, MAY_STRAY, isJson } from "./strays.ts";
import { namesIn, takeOver, yields } from "./sugar.ts";

export const COUNT = "%count";

/** Of a function that has been rewritten */
export const WAS_METHOD = F.Prefix, WAS_ASYNC = F.TypeOnly, WAS_STAR = F.TrailingComma;
/** On an index, a name in a pattern: the program is prepared for `undefined`. */
export const MAY_MISS = F.Shorthand;
/** Likewise, unless the elements are numbers */
export const MAY_END = F.Abstract;
/** On an index that is assigned: it may be the length. */
export const MAY_GROW = F.Star;
/** And beyond it */
export const MAY_SKIP = F.Readonly;
/** On an array: it is a tuple if nothing else is expected. */
export const IS_TUPLE = F.Shorthand;
/** On an array or an object, below `as const` */
export const IS_CONST = F.Readonly;
/** On an array or an object that is written out: the program shows it, or looks for what is missing in it. */
export const IS_SIFTED = F.Abstract;
/** Of a list that is written out only to be read at once */
export const IS_SPENT = F.Derived;
/** Of a member: all that is asked is whether it is there, or what kind of thing it is */
export const IS_PROBE = F.Ctor;

/** On an array or an object that is declared to hold anything */
export const IS_OPEN = F.Star;

/** On a cast that a hint has made */
export const IS_TOLD = F.Star;

/** On a parameter of what has been left to JavaScript */
export const HAD_DEFAULT = F.Star;

/** On a `yield` or a call */
export const IS_UNUSED = F.Shorthand;

/** On a `try`: what it catches has to be of a class of the program, or ends it. */
export const IS_PICKY = F.Readonly;
/** A group may have no part in a match. */
function hasIdleGroup(pattern: string): boolean {
  const CAPTURES = 1, HOLDS = 2, FORKS = 4, open: int[] = [0];
  let isInClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") i++;
    else if (isInClass || c === "[") isInClass = c !== "]";
    else if (c === "|") open[open.length - 1] |= FORKS;
    else if (c === "(") open.push(pattern.startsWith("(?!", i) || pattern.startsWith("(?<!", i) ? FORKS : pattern.startsWith("(?", i) && (!pattern.startsWith("(?<", i) || pattern.startsWith("(?<=", i)) ? 0 : CAPTURES);
    else if (c === ")" && open.length > 1) {
      const group = open.pop()!, has = (group & (CAPTURES | HOLDS)) !== 0;
      if ((group & (HOLDS | FORKS)) === (HOLDS | FORKS) || (has && [")?", ")*", "){0"].some(end => pattern.startsWith(end, i)))) return true;
      if (has) open[open.length - 1] |= HOLDS;
    }
  }
  return (open[0] & (HOLDS | FORKS)) === (HOLDS | FORKS);
}

function textIn(n: Node): string {
  return n.kind === K.Str || n.kind === K.Quasi ? n.str : n.kind === K.Template ? n.list.map(part => textIn(part)).join("") : n.kind === K.Binary ? textIn(n.a!) + textIn(n.b!) : "x";
}

export const CATCHES = "%catches";
export const OVERFLOWS = "%overflows";

/** A test that `undefined` fails, and nobody can tell that it has run */
export function dropsNothing(f: Node | null): boolean {
  if (f?.kind !== K.Func || !f!.has(F.ExprBody) || f!.list.length === 0 || f!.list[0].b !== null) return f?.kind === K.Ident && f!.str === "Boolean";
  const isIt = (e: Node | null): boolean => e !== null && bare(e).kind === K.Ident && bare(e).str === f!.list[0].a!.str;
  const fails = (written: Node): boolean => {
    const e = bare(written);
    if (e.kind === K.Logical) return e.op === T.AndAnd && fails(e.a!);
    if (e.kind === K.Unary) return e.op === T.Bang && e.a!.kind === K.Unary && e.a!.op === T.Bang && isIt(e.a!.a);
    if (e.kind !== K.Binary) return isIt(e);
    if (e.op === T.EqEqEq && e.a!.kind === K.Unary && e.a!.op === T.Typeof) return isIt(e.a!.a) && e.b!.kind === K.Str && e.b!.str !== "undefined";
    return isIt(e.a) && ((e.op === T.NotEq && e.b!.kind === K.Null) || ((e.op === T.NotEq || e.op === T.NotEqEq) && e.b!.kind === K.Ident && e.b!.str === "undefined"));
  };
  return fails(f!.a!);
}

function has(n: Node, fits: (part: Node) => boolean): boolean {
  let isThere = fits(n);
  eachPart(n, part => void (isThere ||= has(part, fits)));
  return isThere;
}

function isPicky(name: string, handler: Node): boolean {
  const asksFor = (isOwn: boolean): boolean => has(handler, n => n.kind === K.Binary && n.op === T.Instanceof && (n.b!.str === "Error" || n.b!.str === "TypeError") !== isOwn);
  if (has(handler, n => n.kind === K.Throw && n.a!.str === name) && asksFor(true) && !asksFor(false)) return true;
  const complains = (n: Node): boolean => n.kind === K.Dot && (n.a!.str === "console" ? n.str === "error" || n.str === "warn" : n.a!.str === "process");
  const ends = (s: Node): boolean => s.kind === K.Expr && (s.a!.kind === K.Call || s.a!.kind === K.Assign) && complains(s.a!.a!);
  return handler.kind === K.Block ? handler.list.length > 0 && handler.list.every(ends) : handler.kind === K.Call ? complains(handler.a!) : complains(handler);
}

/** On a call or a cast of which the result is gone through at once, or asked for a member */
export const IS_DRAINED = F.Readonly;

function drain(n: Node | null): void {
  if (n?.kind === K.As) n!.flags |= IS_DRAINED;
  if (n !== null && bare(n).kind === K.Call) bare(n).flags |= IS_DRAINED;
}

/** On a call that is drained by a method: an element is seen more than once, and it is handed on as a whole */
export const IS_SEEN = F.Accessor, IS_HANDED = F.SimpleParams;

function noteUseBy(call: Node): void {
  const name = call.a!.str, list = bare(call.a!.a!), f = call.list.at(0), reduces = name.startsWith("reduce"), isBegun = reduces && call.list.length > 1;
  if (list.kind !== K.Call || f === undefined) return;
  const items = f.kind !== K.Func ? [] : isBegun ? f.list.slice(1, 2) : f.list.slice(0, reduces || name === "sort" || name === "toSorted" ? 2 : 1);
  const isOpened = f.kind === K.Func && f.has(F.Arrow) && f.list.length <= (reduces ? 3 : 2) && items.every(p => p.a!.kind !== K.Ident);
  if ((reduces && !isBegun) || "filter find findLast sort toSorted fill copyWithin concat with toSpliced".split(" ").includes(name)) list.flags |= IS_SEEN;
  if (!isOpened && !["slice", "at", "join"].includes(name)) list.flags |= IS_HANDED;
}

function spelling(written: Node): string {
  const n = written.kind === K.NonNull ? written.a! : bare(written);
  return n.kind + n.str + (n.kind === K.Num ? n.num : "") + n.op + "(" + [n.a, n.b].map(part => (part === null ? "" : spelling(part))).join() + ")";
}

/** `(place || 0) + 1` */
function fallsBack(written: Node, place: string): boolean {
  const n = bare(written);
  if (n.kind === K.Logical && n.op !== T.AndAnd) return spelling(n.a!) === place;
  return n.kind === K.Binary ? fallsBack(n.a!, place) || fallsBack(n.b!, place) : n.kind === K.Call && n.a!.a?.str === "Math" && n.list.some(e => fallsBack(e, place));
}

function orUndefined(written: Node | null): Node | null {
  if (written === null || written.kind === K.TPred || written.str === "number" || written.has(MAY_END)) return written;
  const type = new Node(K.TUnion, written.pos), nothing = new Node(K.TRef, written.pos);
  nothing.str = "undefined";
  type.list.push(written, nothing);
  type.flags |= MAY_END;
  return type;
}

function withoutCast(n: Node): void {
  const inner = n.a!;
  takeOver(n, inner);
  n.aux = inner.aux;
  if (inner.targs.length > 0) n.more().targs.push(...inner.targs);
}

export function nameOfList(n: Node): string {
  return n.kind === K.As || n.kind === K.NonNull || n.kind === K.OptChain || n.kind === K.Logical ? nameOfList(n.a!) : n.str;
}

const SKIP_HOLES = "forEach map filter reduce reduceRight some every flat flatMap indexOf lastIndexOf sort".split(" ");

function returnsValue(n: Node): boolean {
  let does = n.kind === K.Return && n.a !== null;
  if (n.kind !== K.Func) eachPart(n, part => void (does ||= returnsValue(part)));
  return does;
}

function bare(n: Node): Node {
  return n.kind === K.As || n.kind === K.OptChain ? bare(n.a!) : n;
}

const OF_ALL = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"];

function hasWord(text: string, word: string): boolean {
  const at = text.indexOf(word), isApart = (c: string): boolean => c === "" || " ,;:./[]=&|\"'\n\t".includes(c);
  return at >= 0 && isApart(text.slice(Math.max(at - 1, 0), at)) && isApart(text.slice(at + word.length, at + word.length + 1));
}

/** `a?.b!` is `(a?.b)!`, and who writes it reckons with nothing. */
export function vouchForWholeChains(n: Node): void {
  if (n.kind === K.OptChain && n.a!.kind === K.NonNull) (n.kind = K.NonNull), (n.a!.kind = K.OptChain), (n.flags |= MAY_MISS | MAY_STRAY);
  eachPart(n, part => vouchForWholeChains(part));
}

function isQuotient(n: Node, names: Set<string>, isInLoop: boolean): boolean {
  if (n.kind !== K.Binary) return n.kind === K.Ident && names.has(n.str);
  if (n.op === T.Plus || n.op === T.Minus) return n.b!.kind === K.Num && isQuotient(n.a!, names, isInLoop);
  return n.op === T.Slash || (n.op === T.Star && !isInLoop);
}

export function markHalved(n: Node, isHalved: (pos: i32) => boolean, names: Set<string> = new Set<string>(), isInLoop: boolean = false): void {
  if (n.kind === K.Decl && n.b !== null && isQuotient(n.b, names, isInLoop)) names.add(n.a!.str);
  if (n.kind === K.Index && isQuotient(n.b!, names, isInLoop) && isHalved(n.b!.pos)) n.flags = (n.flags & ~LOOKS_INSIDE) | MAY_STRAY | MAY_MISS | GOES_BEYOND;
  eachPart(n, part => markHalved(part, isHalved, names, isInLoop || (n.kind >= K.For && n.kind <= K.DoWhile)));
}

function isShift(n: Node): boolean {
  return n.kind === K.Binary && (n.op === T.Shr || n.op === T.UShr);
}

function onlyAsked(written: Node | null): void {
  const n = written === null ? null : bare(written);
  if (n?.kind === K.Logical && n!.op !== T.Nullish) for (const side of [n!.a, n!.b]) onlyAsked(side);
  if (n?.kind === K.Dot || (n?.kind === K.Index && n!.b!.kind === K.Dot && n!.b!.a!.str === "Symbol")) n!.flags |= IS_PROBE;
}

const CHANGING = ["push", "unshift", "splice", "fill"];

function isAny(t: Node | null): boolean {
  return t?.kind === K.TRef && t!.str === "any";
}

function isNothing(n: Node): boolean {
  return n.kind === K.Null || (n.kind === K.Ident && n.str === "undefined");
}

function eachPart(n: Node, visit: (part: Node) => void): void {
  for (const part of [n.a, n.b, n.c, n.d]) if (part !== null) visit(part);
  for (const part of n.list) visit(part);
}

const OF_EVENTS = "on once off addListener prependListener removeListener removeAllListeners emit listenerCount emitWarning kill prependOnceListener eventNames listeners getMaxListeners setMaxListeners hasUncaughtExceptionCaptureCallback".split(" ");
/** They test what the function gives, or make text of it. */
const TRY = ["filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex", "replace", "replaceAll", "groupBy"];
const PASS_ON = ["sort", "toSorted", "reverse", "toReversed", "slice", "concat", "flat"];
const REDEFINING = ["defineProperty", "defineProperties", "deleteProperty", "__defineGetter__", "__defineSetter__"];
const SIFTS = ["filter", "some", "every", "find", "findIndex", "includes", "indexOf"];

/** For each object in what looks like JSON: the first letter of the value, and the key */
function objectsIn(text: string): Gc<string[]>[] {
  const all: Gc<string[]>[] = [], open: int[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") open.push(all.push([]) - 1);
    if (text[i] === "}") open.pop();
    if (text[i] !== '"') continue;
    const from = i + 1;
    for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
    const rest = text.slice(i + 1, i + 40).trimStart();
    if (rest.startsWith(":") && open.length > 0) all[open[open.length - 1]].push((rest.slice(1).trimStart() + "?")[0] + text.slice(from, i));
  }
  return all;
}

export class Marks {
  private makesPatterns = false;
  private spellsGaps = false;
  readonly objects: Gc<string[]>[] = [];
  /** Properties of which the program asks what they are */
  readonly probed = new Set<string>();

  private probe(n: Node | null | undefined): void {
    if (n != null && bare(n).kind === K.Dot) this.probed.add(bare(n).str);
    this.query(n);
  }

  /** Names and properties that are asked whether they have a value, or replaced if they have none */
  readonly queried = new Set<string>();

  private query(n: Node | null | undefined): void {
    if (n != null && (bare(n).kind === K.Dot || bare(n).kind === K.Ident)) this.queried.add(bare(n).str);
  }

  /** All names and members that it mentions, `/` for a regular expression and `0n` for a BigInt */
  readonly words = new Set<string>();
  /** Short texts, which may be names, and with `*` what such begin with */
  readonly spelled = new Set<string>();
  private readonly tested = new Set<string>();
  private readonly keys = new Set<Node>();
  private readonly begun = new Set<string>();
  /** `words[i >> 5] |= x << k` */
  private readonly packed = new Set<string>();
  /** Lists in lists that are made when they are needed */
  private readonly lateRows = new Set<string>();
  private readonly counters = new Set<string>();
  private readonly pushed = new Set<string>();
  private readonly vague = new Set<string>();

  /** `isAlone`: a typed executable */
  constructor(
    private readonly asked: Gc<Set<string>>,
    private readonly isAlone: boolean,
  ) {}

  run(program: Node): void {
    for (const s of program.list.map(top => (top.kind === K.ExportDecl ? top.a! : top))) if (s.kind === K.TypeAlias && this.holdsAnything(s.a!)) this.vague.add(s.str);
    this.findSpare(program, "");
    this.findChanged(program);
    this.collect(program);
    for (const name of this.compared) if (this.otherUses.get(name) === 1) this.tested.add(name);
    new Scattering(program).run();
    for (const n of this.sifts) this.sift(n);
    this.mark(program);
    if (this.kept.size > 0) this.passAsAny(program);
    for (let before = -1; before < this.doubted.size + this.widened.size; ) (before = this.doubted.size + this.widened.size), this.widen(program);
  }

  private readonly compared = new Set<string>();
  /** How often a name is written where it is not compared */
  private readonly otherUses = new Map<string, number>();

  /** The names of functions of which a result is tested */
  private readonly doubted = new Set<string>();
  private readonly widened = new Set<string>();

  /** `peek() { return this.tokens[this.at]; }` returns `undefined` at the end. */
  private widen(n: Node): void {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return;
    const isNamed = (n.kind === K.Decl || n.kind === K.Member || n.kind === K.Prop) && n.b?.kind === K.Func, f = isNamed ? n.b! : n.kind === K.FuncDecl ? n.a! : null;
    if (f?.a != null && this.doubted.has(isNamed ? n.a!.str : f!.str) && !f!.has(F.Star | F.Getter | F.Setter) && this.endsIn(f!.a!, true)) {
      if (!f!.has(F.Async)) f!.b = orUndefined(f!.b);
      else if (f!.b?.targs.length === 1) f!.b!.targs[0] = orUndefined(f!.b!.targs[0])!;
      if (f!.b?.str !== "number") this.widened.add(isNamed ? n.a!.str : f!.str);
      if (n.c?.kind === K.TFunc && !f!.has(F.Async)) n.c!.a = orUndefined(n.c!.a);
    }
    eachPart(n, part => this.widen(part));
  }

  private endsIn(n: Node, isResult: boolean, mark: number = MAY_END): boolean {
    if (isResult && (n.kind === K.Index || ((n.kind === K.NonNull || isJson(n)) && mark === MAY_MISS))) return (n.flags |= mark), true;
    if (isResult && n.kind === K.Call && mark === MAY_END) return this.doubted.add(n.a!.str), (n.flags |= MAY_STRAY), this.widened.has(n.a!.str);
    if (isResult && n.kind === K.Dot && mark === MAY_MISS) n.flags |= MAY_MISS;
    if (isResult && n.kind === K.Await) return this.endsIn(n.a!, true, mark);
    if (isResult && n.kind === K.As && n.has(IS_TOLD)) return this.endsIn(n.a!, true, mark) && (withoutCast(n), true);
    if (n.kind === K.Func || n.kind === K.Class) return false;
    let does = false;
    eachPart(n, part => void (does = this.endsIn(part, n.kind === K.Return || (isResult && n.kind === K.Cond && part !== n.a), mark) || does));
    return does;
  }

  private test(written: Node | null, isOfName: boolean = true): void {
    const n = written === null ? null : bare(written);
    if (n?.kind === K.Ident) n!.flags |= MAY_MISS;
    if (n?.kind === K.Ident && isOfName) this.tested.add(n!.str);
    if (n?.kind === K.Assign && n!.op === T.Assign) for (const side of [n!.a, n!.b]) this.test(side);
    if (n?.kind === K.Logical) this.test(n!.b, isOfName);
    if (n?.kind === K.Await) this.test(n!.a, isOfName);
    if (n?.kind === K.Cond) for (const way of [n!.b, n!.c]) this.test(way, isOfName);
    if (n?.kind === K.Call) this.doubted.add(n!.a!.str), (n!.flags |= MAY_STRAY);
    if (n?.kind === K.Call && n!.a!.kind === K.Func && !n!.a!.has(F.Async | F.Star) && this.endsIn(n!.a!.a!, true)) n!.a!.b = orUndefined(n!.a!.b);
    if (n?.kind === K.NonNull) n!.flags |= MAY_MISS;
    if (n?.kind === K.Update && isOfName) n!.a!.flags |= MAY_MISS;
    if (n?.kind === K.Dot) (n!.flags |= MAY_MISS), this.doubtedProperties.add(n!.str);
    if ((n?.kind === K.Index || n?.kind === K.Dot) && n!.a!.kind === K.Ident && isOfName) this.testedInside.add(n!.a!.str);
    if (n?.kind !== K.Index) return;
    n!.flags |= MAY_MISS;
    this.missed.add(spelling(n!));
    this.test(n!.b, false);
  }

  /** It has been `undefined` as the program ran. `holder` has it, in the function `within`. */
  doubt(n: Node, holder: Node, within: string): void {
    const target = holder.kind === K.Decl || (holder.kind === K.Assign && holder.b === n) ? holder.a! : holder.kind === K.ArrayPat ? n : null;
    if (target?.kind === K.Ident) this.tested.add(target!.str);
    if (target?.kind === K.Dot || holder.kind === K.Prop) this.doubtedProperties.add((target ?? holder.a!).str);
    if (holder.kind === K.Return || holder.kind === K.Func) this.doubted.add(within);
    if (holder.kind === K.Assign && holder.a === n) n.flags |= MAY_GROW | MAY_SKIP;
    else this.test(n);
  }

  private readonly testedInside = new Set<string>();
  private readonly missed = new Set<string>();
  readonly doubtedProperties = new Set<string>();

  /** `name i` for parameters, and the names of properties, that take `undefined` */
  private readonly spare = new Set<string>();

  private findSpare(n: Node, name: string): void {
    const takesNothing = (d: Node): boolean => d.has(F.Optional) || (d.c?.kind === K.TUnion && d.c!.list.some(t => t.str === "undefined"));
    if (n.kind === K.Func) n.list.forEach((p, i) => void (p.b !== null || takesNothing(p) ? this.spare.add((n.has(F.Ctor) ? name : n.str || name) + " " + i) : null));
    if ((n.kind === K.TMember || n.kind === K.Member) && n.a !== null && takesNothing(n)) this.spare.add(n.a.str);
    const isNamed = n.kind === K.Decl || n.kind === K.Prop || (n.kind === K.Member && !n.has(F.Ctor)), own = n.kind === K.Class ? n.str : isNamed ? (n.a?.str ?? "") : n.kind === K.Member ? name : "";
    for (const part of [n.a, n.b, n.c, n.d, ...n.list, ...n.list2]) if (part !== null) this.findSpare(part, own);
  }

  private testSpare(n: Node): void {
    if (n.kind === K.Call || n.kind === K.New) n.list.forEach((e, i) => void (this.spare.has(n.a!.str + " " + i) ? this.test(e) : null));
    if (n.kind === K.Prop && !n.has(F.Computed) && this.spare.has(n.a!.str)) this.test(n.b);
    if (n.kind === K.Assign && n.a!.kind === K.Dot && this.spare.has(n.a!.str)) this.test(n.b);
  }

  private readonly sifts: Node[] = [];
  /** The names of arrays in which the program looks for what is missing */
  private readonly sifted = new Set<string>();

  private sift(n: Node): void {
    const by = n.list[0].kind === K.NonNull ? n.list[0].a! : bare(n.list[0]), first = by.kind === K.Func ? (by.list.at(0)?.a ?? null) : null;
    const isItself = first !== null && by.has(F.ExprBody) && bare(by.a!).kind === K.Ident && bare(by.a!).str === first.str;
    const list = bare(n.a!.a!);
    const result = first !== null && by.has(F.ExprBody) ? bare(by.a!) : null, isTested = (name: string): boolean => this.tested.has(name) || (result?.kind === K.Ident && result!.str === name);
    const isPart = first?.kind === K.Ident && (((result?.kind === K.Index || result?.kind === K.Dot) && result!.a!.str === first!.str) || this.testedInside.has(first!.str));
    if (isPart || ((first?.kind === K.ArrayPat || first?.kind === K.ObjectPat) && first!.list.some(e => isTested((e.kind === K.Prop ? e.b! : e).str)))) list.kind === K.Ident ? this.siftedByParts.add(list.str) : this.partsMayLack(list);
    if (!(by.kind === K.Ident ? by.str === "Boolean" || by.str === "undefined" : isItself || (first?.kind === K.Ident && this.tested.has(first!.str)))) return;
    if (n.a!.str === "then") this.test(list);
    else if (list.kind === K.Ident) this.sifted.add(list.str);
    else this.mayLack(list);
  }

  private readonly siftedByParts = new Set<string>();
  private readonly usedUp = new Set<Node>();

  private partsMayLack(written: Node): void {
    const n = bare(written), item = (e: Node): void => this.show(e);
    for (const e of n.kind === K.Array ? n.list : []) e.kind === K.Spread ? this.partsMayLack(e.a!) : item(e);
    if (n.kind === K.Logical) for (const side of [n.a!, n.b!]) this.partsMayLack(side);
    if (n.kind === K.OptChain) this.partsMayLack(n.a!);
    const make = n.kind === K.Call && n.a!.kind === K.Dot ? n.list.at(-1) : undefined;
    if (make?.kind === K.Func && make!.has(F.ExprBody) && ["map", "from"].includes(n.a!.str)) item(make!.a!);
    else if (make?.kind === K.Func && make!.has(F.ExprBody) && n.a!.str === "flatMap") this.partsMayLack(make!.a!);
    else if (n.kind === K.Call && ["filter", "sort", "toSorted", "slice", "reverse", "concat"].includes(n.a!.str)) this.partsMayLack(n.a!.a!);
  }

  private mayLack(n: Node): void {
    if (n.kind === K.Array) n.flags |= IS_SIFTED;
    const make = n.kind === K.Call && ["map", "from", "flatMap"].includes(n.a!.str) ? n.list.at(-1) : undefined;
    if (n.kind === K.Call && n.a!.kind === K.Dot && PASS_ON.includes(n.a!.str)) this.mayLack(bare(n.a!.a!));
    if (make?.kind === K.Func && !make!.has(F.Async | F.Star) && this.endsIn(make!.a!, make!.has(F.ExprBody), MAY_MISS)) (make!.b = orUndefined(make!.b)), (n.flags |= make!.b?.str === "number" ? 0 : MAY_END);
  }

  private show(written: Node): void {
    const n = bare(written), make = n.kind === K.Call && ["map", "from", "flatMap"].includes(n.a!.str) ? n.list.at(-1) : undefined;
    if (make?.kind === K.Func && make!.has(F.ExprBody) && make!.b === null && [K.Array, K.Object].includes(make!.a!.kind)) return this.show(make!.a!);
    if (make?.kind === K.Func && make!.has(F.ExprBody) && make!.b === null && make!.a!.kind === K.Call) this.show(make!.a!);
    if (n.kind === K.Spread || (n.kind === K.Call && n.a!.kind === K.Dot && PASS_ON.includes(n.a!.str))) this.show(n.kind === K.Spread ? n.a! : n.a!.a!);
    if ((n.kind === K.New && (n.a!.str === "Set" || n.a!.str === "Map")) || (n.kind === K.Call && ["concat", "fromEntries", "values", "entries", "structuredClone", "of"].includes(n.a!.str))) for (const e of n.list) this.test(e, false), this.show(e);
    if (n.kind !== K.Array && n.kind !== K.Object) return this.mayLack(n);
    n.flags |= IS_SIFTED;
    for (const part of n.list.map(e => (e.kind === K.Prop ? e.b! : e))) this.test(part, false), this.show(part);
  }

  private pairs(written: Node | null): void {
    const n = written === null ? null : bare(written);
    if (n === null) return;
    if (n.kind === K.Array) for (const e of n.list) e.kind === K.Spread ? this.pairs(e.a) : this.pair(e);
    const make = n.kind === K.Call && n.a!.kind === K.Dot ? n.list.at(-1) : undefined;
    if (make?.kind === K.Func && ["map", "from"].includes(n.a!.str)) this.results(make!.a!, make!.has(F.ExprBody));
    else if (make !== undefined && ["filter", "sort", "toSorted", "slice"].includes(n.a!.str)) this.pairs(n.a!.a);
  }

  private pair(written: Node): void {
    const n = bare(written);
    if (n.kind === K.Array && n.list.length === 2) n.flags |= IS_TUPLE;
    const value = n.has(IS_TUPLE) && n.kind === K.Array ? bare(n.list[1]) : null;
    if (value !== null && n.list[1].kind === K.NonNull) n.list[1].flags |= MAY_MISS;
    if (value?.kind === K.Index || value?.kind === K.Ident) value!.flags |= value!.kind === K.Index ? MAY_END : MAY_MISS;
    if (n.kind === K.Cond) for (const way of [n.b!, n.c!]) this.pair(way);
  }

  /** Rows of numbers that nobody gets to see as a whole */
  private takenApart(pattern: Node | null, rows: Node): void {
    const isNumber = (e: Node): boolean => e.kind === K.Num || ((e.kind === K.Unary || e.kind === K.Binary) && [T.Minus, T.Plus, T.Star, T.Slash, T.StarStar].includes(e.op) && isNumber(e.a!) && (e.b === null || isNumber(e.b)));
    if (pattern?.kind !== K.ArrayPat || rows.kind !== K.Array || !pattern!.list.every(e => e.kind === K.Ident)) return;
    if (rows.list.every(row => row.kind === K.Array && row.list.length === pattern!.list.length && row.list.every(isNumber))) for (const row of rows.list) row.flags |= IS_TUPLE;
  }

  /** What `Promise.all([a, b])` gives goes to `pattern`. */
  private awaitedApart(pattern: Node | null, call: Node | null): void {
    const items = call?.kind === K.Call && call!.a!.str === "all" && call!.a!.a?.str === "Promise" ? call!.list.at(0) : undefined;
    if (!this.isAlone || pattern?.kind !== K.ArrayPat || items?.kind !== K.Array || items!.list.length > 8 || items!.list.length < pattern!.list.length) return;
    if (pattern!.list.every(e => e.kind !== K.Rest) && items!.list.every(e => e.kind === K.Call || e.kind === K.Ident)) items!.flags |= IS_TUPLE;
  }

  private results(body: Node, isValue: boolean): void {
    if (isValue) return this.pair(body);
    if (body.kind === K.Return && body.a !== null) this.pair(body.a);
    else if (body.kind >= K.Program && body.kind !== K.FuncDecl && body.kind < K.Import) eachPart(body, part => this.results(part, false));
  }

  private constant(n: Node): void {
    const isRow = (e: Node): boolean => e.kind === K.Object || e.kind === K.Array;
    if (n.kind === K.Object || (n.kind === K.Array && (n.list.length === 0 || !n.list.every(isRow)))) n.flags |= IS_CONST;
    for (const e of n.kind === K.Array ? n.list : []) if (e.kind === K.Array) e.flags |= IS_TUPLE;
    for (const p of n.kind === K.Object ? n.list : []) if (p.kind === K.Prop && p.b!.kind === K.Array) this.constant(p.b!);
  }

  private name(f: Node | null, name: Node): void {
    if (f?.kind === K.Func && f!.str === "" && (name.kind === K.Ident || name.kind === K.Str || name.kind === K.Num) && !f!.raw.startsWith("%bound ") && !f!.raw.startsWith(SURELY) && !f!.raw.startsWith(PERHAPS)) f!.raw = nameByKey(name);
  }

  private begins(name: Node, value: Node | null): void {
    const v = value === null ? null : bare(value);
    if (v?.kind === K.Array ? v!.list.length <= 2 : v?.kind === K.New && v!.a!.str === "Array" && v!.list.length === 0) this.begun.add(name.str);
  }

  private holdsAnything(t: Node): boolean {
    const isVague = (item: Node | null | undefined): boolean => item?.kind === K.TRef && (item!.str === "any" || item!.str === "unknown");
    if (t.kind === K.TArray) return isVague(t.a);
    if (t.kind === K.TObject) return t.list.some(m => m.has(F.IndexSig) && isVague(m.c));
    return t.kind === K.TRef && (this.vague.has(t.str) || (["Record", "Array"].includes(t.str) && isVague(t.targs.at(-1))));
  }

  /** The names by way of which something is changed, and those that are declared `any` */
  private readonly changed = new Set<string>();
  private readonly anything = new Set<string>();

  private findChanged(n: Node): void {
    const isCall = n.kind === K.Call && n.a!.kind === K.Dot, sets = n.kind === K.Assign || n.kind === K.Update || (n.kind === K.Unary && n.op === T.Delete);
    let holder = isCall && n.a!.str === "assign" ? (n.list.at(0) ?? null) : (isCall && CHANGING.includes(n.a!.str)) || (sets && (n.a!.kind === K.Dot || n.a!.kind === K.Index)) ? n.a!.a : null;
    if (isCall && CHANGING.includes(n.a!.str)) this.pushed.add(holder!.str);
    for (; holder !== null && [K.Ident, K.Dot, K.Index, K.NonNull, K.As].includes(holder.kind); holder = holder.a) this.changed.add(holder.str);
    if ((n.kind === K.Decl || n.kind === K.Member) && isAny(n.c)) this.anything.add(n.a!.str);
    this.notePassed(n);
    if (n.kind < K.TypeAlias || n.kind === K.Namespace) eachPart(n, part => this.findChanged(part));
  }

  /** The names of what is used as a whole, of what may be given something else than an object literal, and of what stays a table */
  private readonly passed = new Set<string>();
  private readonly replaced = new Set<string>();
  private readonly kept = new Set<string>();
  private readonly declarations = new Map<string, int>();

  /** The reference that `part` of `n` is, if it uses the whole */
  private wholeIn(n: Node, part: Node): Node | null {
    const isTold = (it: Node): boolean => it.kind === K.As && it.has(IS_TOLD), it = isTold(part) ? part.a! : part;
    const isOpened = n.kind === K.ForIn || (n.kind === K.Binary && n.op === T.In) ? part === n.b : part === n.a && (n.kind === K.Assign ? n.op === T.Assign && n.b!.kind === K.Object : [K.Dot, K.Index, K.Decl, K.Member].includes(n.kind));
    const isLookedAt = n.kind === K.Call && part !== n.a && n.a!.kind === K.Dot && ["Object.keys", "Object.values", "Object.entries", "JSON.stringify", "console.log"].includes(n.a!.a!.str + "." + n.a!.str);
    return isTold(n) || isOpened || isLookedAt || (it.kind !== K.Ident && it.kind !== K.Dot) ? null : it;
  }

  private notePassed(n: Node): void {
    const isValue = (part: Node): boolean => (part !== n.a || ![K.Assign, K.Update, K.Prop, K.Param, K.AssignPat, K.Rest, K.ForOf, K.ForIn, K.Call, K.New].includes(n.kind)) && n.kind !== K.ArrayPat && !(n.kind === K.Try || (n.kind === K.Prop && n.has(F.Shorthand)));
    eachPart(n, part => void (isValue(part) ? this.passed : this.replaced).add(this.wholeIn(n, part)?.str ?? ""));
    if (n.kind === K.ObjectPat) for (const p of n.list) this.replaced.add(p.b?.str ?? "");
    if (n.kind === K.Decl || n.kind === K.Member || n.kind === K.Func || n.kind === K.Class) this.declarations.set((n.kind === K.Decl || n.kind === K.Member ? n.a : n)?.str ?? "", (this.declarations.get((n.kind === K.Decl || n.kind === K.Member ? n.a : n)?.str ?? "") ?? 0) + 1);
  }

  /** There it is `any` after all. */
  private passAsAny(n: Node): void {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return;
    each(n, part => {
      this.passAsAny(part);
      if (!this.kept.has(this.wholeIn(n, part)?.str ?? "")) return part;
      const cast = new Node(K.As, part.pos);
      [cast.a, cast.b, cast.end] = [part, new Node(K.TRef, part.pos), part.end];
      cast.b!.str = "%any";
      return cast;
    });
  }

  /** Such a type takes objects of all kinds, and so it is `any`. Not if it only gets literals. */
  private keepOpen(n: Node): void {
    const isVague = (t: Node | null | undefined): boolean => (t?.kind === K.TRef ? ["any", "unknown", "Function"].includes(t!.str) || (t!.str === "Array" && isVague(t!.targs.at(0))) || isTable(t!) : t?.kind === K.TArray ? isVague(t!.a) : t != null && isTable(t));
    const isTable = (t: Node): boolean => (t.kind === K.TObject ? t.list.length === 1 && t.list[0].has(F.IndexSig) && isVague(t.list[0].c) : t.kind === K.TRef && t.str === "Record" && t.targs.at(0)?.str === "string" && isVague(t.targs.at(1)));
    const value = n.b, type = n.c;
    if (!this.isAlone || type === null || n.a!.kind !== K.Ident || value?.kind !== K.Object || !(value!.has(IS_OPEN) || value!.list.length === 0) || this.replaced.has(n.a!.str) || (this.passed.has(n.a!.str) && this.declarations.get(n.a!.str) !== 1) || !(isAny(type) || isTable(type))) return;
    if (this.passed.has(n.a!.str)) this.kept.add(n.a!.str);
    n.c = new Node(K.TRef, type.pos);
    [n.c.str, n.c.end] = ["%record", type.end];
  }

  private openAll(n: Node | null): void {
    if (n?.kind === K.Cond || n?.kind === K.Logical) return [n!.kind === K.Cond ? n!.c : n!.a, n!.b].forEach(way => this.openAll(way));
    if (n?.kind === K.As && isAny(n!.b)) return this.openAll(n!.a);
    if ((n?.kind !== K.Object && n?.kind !== K.Array) || n!.list.some(p => p.kind === K.Prop && (p.has(F.Getter | F.Setter) || isReserved(p.a!.str)))) return;
    n!.flags |= IS_OPEN;
    for (const part of n!.list) this.openAll(part.kind === K.Prop ? part.b : part);
  }

  private openIfChanged(n: Node): void {
    const isDeclared = n.kind === K.Assign ? n.op === T.Assign && this.anything.has(n.a!.str) : isAny(n.c) || (n.c === null && n.b?.kind === K.As && isAny(n.b!.b));
    if (isDeclared && this.changed.has(n.a!.str)) this.openAll(n.b);
  }

  private opens(value: Node | null, type: Node | null): void {
    if (type !== null && (value?.kind === K.Object || value?.kind === K.Array) && this.holdsAnything(type)) value!.flags |= IS_OPEN;
  }

  private callsByName(f: Node): void {
    const key = f.kind === K.Index ? bare(f.b!) : null, first = key?.kind === K.Template ? key!.list[0] : key?.kind === K.Binary && key!.op === T.Plus ? key!.a : null;
    if (key !== null && key.kind !== K.Num && key.kind !== K.Str) this.words.add("[]()");
    if ((first?.kind === K.Quasi || first?.kind === K.Str) && first!.str !== "" && !isTaken(first!.str)) this.spelled.add(first!.str + "*");
  }

  private collect(n: Node): void {
    if (n.kind === K.Class && (n.a?.str === "Map" || n.a?.str === "Set")) this.words.add("%extends");
    if (n.kind === K.Decl || n.kind === K.Member || n.kind === K.Assign) this.openIfChanged(n);
    if (n.kind === K.Decl || n.kind === K.Member) this.opens(n.b, n.c), this.keepOpen(n);
    if (["call", "apply", "bind"].includes(n.kind === K.Str ? n.str : n.kind === K.Prop || n.kind === K.Member || n.kind === K.Assign ? (n.a?.str ?? "") : "") || n.str === "setPrototypeOf" || n.str === "__proto__") this.words.add("%ways");
    if (n.kind === K.Unary && n.op === T.Delete) this.words.add("%deletes");
    if (n.a?.str === "bigint" && (n.kind === K.Prop || n.kind === K.Member || n.kind === K.Assign) && n.b?.kind !== K.True) this.words.add("%maybe big");
    if (REDEFINING.includes(n.str) || (n.kind === K.Unary && n.op === T.Delete && (n.a!.kind !== K.Dot || n.a!.str === "name" || n.a!.str === "length"))) this.words.add("%redefines");
    if ((n.kind === K.Str ? n.str : n.kind === K.Prop || n.kind === K.Member || n.kind === K.Assign ? n.a?.str : "") === "map") this.words.add("%own map");
    for (let i = 0; n.kind === K.Object && i < n.list.length && n.list[i].kind === K.Prop && !n.list[i].has(F.Computed); i++) this.words.add("%slot " + i + " " + n.list[i].a!.str);
    if (n.kind === K.Prop && (n.a?.str === "transfer" || n.a?.str === "maxByteLength")) this.words.add(n.a!.str + "()");
    if (n.kind === K.Call && n.a!.kind === K.Dot && (n.a!.str === "transfer" ? n.list.length < 2 : n.a!.str === "postMessage" && n.list.length > 1)) this.words.add("transfer()");
    if (n.raw === SURELY + "default" || n.str === "%default" || (n.kind === K.Class && n.str === "default")) this.words.add("%default");
    if ((n.kind === K.Prop || n.kind === K.Member) && n.a?.str === "default" && (n.b?.kind === K.Func || n.b?.kind === K.Class)) this.words.add("%key default");
    if (n.kind === K.Regex && n.raw.includes("d")) this.words.add("indices");
    if (n.kind === K.Func && n.raw.startsWith(BOUND)) this.words.add("%bound");
    if (n.kind === K.Dot && n.str.endsWith("_ERR") && n.a!.str !== "DOMException") this.words.add("%_ERR");
    if (n.kind === K.Call && n.list.length > 0 && ["match", "matchAll", "replace", "replaceAll", "search"].includes(n.a!.str)) this.usedUp.add(n.list[0]);
    if (n.kind === K.Dot) this.usedUp.add(n.a!);
    if ((n.kind === K.New || n.kind === K.Call) && n.a!.str === "RegExp" && n.list.length > 0 && hasIdleGroup(textIn(n.list[0]))) this.words.add("%gaps");
    this.makesPatterns ||= n.a?.str === "RegExp" && (n.kind === K.New || n.kind === K.Call);
    this.spellsGaps ||= (n.kind === K.Str || n.kind === K.Template) && hasIdleGroup(textIn(n));
    if (this.makesPatterns && this.spellsGaps) this.words.add("%gaps");
    if (n.kind === K.Str && n.str === "sentence") this.words.add("sentence()");
    if ((n.kind === K.Prop || n.kind === K.Member || n.kind === K.TMember) && n.a !== null) this.keys.add(n.a);
    if ((n.kind === K.Str || n.kind === K.Quasi) && !this.keys.has(n) && OF_ALL.some(name => hasWord(n.str, name))) this.words.add(n.str === "__proto__" ? "%wary" : "%inherited");
    if (n.kind === K.New || n.kind === K.Decl) for (let e = n.kind === K.New ? n.a : n.b; e !== null; e = e.kind === K.As || e.kind === K.NonNull ? e.a : null) if (e.kind === K.Dot && e.str === "constructor") this.words.add("maker()");
    if (n.kind === K.New && n.a!.str.startsWith("TextDecoder") && n.list.length > 0 && !" utf-8 utf8 utf-16le utf-16 utf-16be latin1 ascii windows-1252 iso-8859-1 ".includes(" " + (n.list[0].kind === K.Str ? asciiLower(n.list[0].str) : "") + " ")) this.words.add("label()");
    if (n.kind === K.Prop && n.a?.str === "timeStyle" && n.b?.str !== "short" && n.b?.str !== "medium") this.words.add("timeStyle()");
    if (n.kind === K.Prop && n.b?.kind === K.Ident && n.b!.str === "undefined") this.words.add("unset " + n.a!.str);
    const isOfErrors = (part: Node): boolean => (part.kind === K.Dot || part === n.a) && (part.str === "name" || part.str === "message");
    if ((n.kind === K.Member || n.has(F.ParamProp) && n.kind === K.Param || ([K.Assign, K.ForOf, K.ForIn].includes(n.kind) && n.a!.kind !== K.Ident)) && has(n.a!, isOfErrors)) this.words.add("%named");
    this.testSpare(n);
    for (const name of namesIn(n)) this.spelled.add(name);
    const head = n.kind === K.Template && n.list.length > 1 ? n.list[0] : n.kind === K.Binary && n.op === T.Plus && n.a!.kind === K.Str ? n.a! : null;
    if (head !== null && head.str.length > 1 && head.str.length < 10) this.spelled.add(head.str + "^");
    const tail = n.kind === K.Template && n.list.length > 1 ? n.list.at(-1)! : n.kind === K.Binary && n.op === T.Plus && n.b!.kind === K.Str ? n.b! : null;
    if (tail !== null && tail.str.length > 1 && tail.str.length < 12 && tail.str[0] >= "A" && tail.str[0] <= "_") this.words.add("%ends " + tail.str);
    if (n.kind === K.Unary && n.op === T.Delete) this.words.add("%drops " + (bare(n.a!).kind === K.Index ? "by key" : bare(n.a!).str));
    if (n.kind === K.ForIn) this.words.add("%for in");
    const hasCode = (part: Node | null): boolean => part !== null && (bare(part).kind === K.Func || (bare(part).kind === K.Call && bare(part).list.some(a => a.kind === K.Func)));
    if (n.kind === K.Prop && !n.has(F.Computed | F.Getter | F.Setter) && hasCode(n.b)) this.words.add("%code for " + n.a!.str);
    if (n.kind === K.Call && n.list.some(a => bare(a).kind === K.Func)) for (const a of n.list) if (a.kind === K.Str) this.words.add("%code for " + a.str);
    if (n.kind === K.Prop && !n.has(F.Computed) && n.a!.kind === K.Ident) this.spelled.add(n.a!.str + ":");
    switch (n.kind) {
      case K.Ident:
      case K.TRef:
        this.words.add(n.str);
        this.otherUses.set(n.str, (this.otherUses.get(n.str) ?? 0) + 1);
        if (n.str === "%$$failsBy") this.words.add("process.on");
        if (n.str === "%$$proxied" || n.str === "%$$revocable") this.words.add("Proxy()").add("[]()");
        break;
      case K.Str:
        if (n.str.length < 24 && !isTaken(n.str)) this.spelled.add(n.str);
        if (n.str === "nodejs.util.inspect.custom") this.words.add("custom");
        if (n.str === "then") this.words.add("'then'");
        if (["tack", "verflow", "ecurs", "RangeError", "oo deep"].some(word => n.str.includes(word))) this.words.add(OVERFLOWS);
        if (n.str.includes('":')) this.objects.push(...objectsIn(n.str));
        if ("sdifjoOc".split("").some(c => n.str.includes("%" + c))) this.words.add("%");
        break;
      case K.TTypeof:
        this.asked.add(n.str.split(".")[0]);
        break;
      case K.Func:
        if (n.has(F.Async)) this.words.add("async");
        if (n.has(F.Star)) this.words.add("function*");
        if (n.has(F.Star)) this.words.add(returnsValue(n.a!) ? "sends" : "*");
        break;
      case K.Regex:
        this.words.add("/");
        if (hasIdleGroup(n.str)) n.flags |= MAY_MISS;
        if (n.has(MAY_MISS) && !this.usedUp.has(n)) this.words.add("%gaps");
        break;
      case K.BigInt:
        this.words.add("0n");
        if (n.str.length > 20) this.words.add("%long numbers");
        break;
      case K.Dot:
      case K.Index:
      case K.Call:
        this.words.add(n.str);
        if (n.kind === K.Dot && n.a!.str === "process" && OF_EVENTS.includes(n.str)) this.words.add("process.on");
        if (n.kind === K.Dot && n.str === "dir") this.words.add(".dir");
        if (n.has(F.Optional)) this.test(n.a), this.query(n.a);
        if (n.kind === K.Dot) drain(n.a);
        if (n.kind === K.Dot && bare(n.a!).kind === K.Array) bare(n.a!).flags |= IS_SPENT;
        if (n.kind === K.Dot && n.str === "length" && n.a!.kind === K.Call) this.mayLack(n.a!);
        if (n.kind === K.Dot && (n.str === "size" || n.str === "has") && n.a!.kind === K.New) this.show(n.a!);
        if (bare(n.a!).kind === K.Ident) bare(n.a!).flags |= MAY_MISS;
        if (n.kind !== K.Call) break;
        this.callsByName(bare(n.a!).kind === K.Dot ? bare(bare(n.a!).a!) : bare(n.a!));
        if (n.a!.kind === K.Dot) noteUseBy(n);
        if (n.a!.kind === K.Dot && SKIP_HOLES.includes(n.a!.str)) this.words.add("%holes of " + nameOfList(n.a!.a!));
        if (n.a!.a?.str === "console" || n.a!.a?.str === "Object") for (const e of n.list) this.words.add("%holes of " + nameOfList(e));
        if (n.a!.str === "from" || n.a!.str === "fromEntries") drain(n.list.at(0) ?? null);
        if (n.a!.str === "from" && n.list.at(1)?.list.at(0)?.a?.kind === K.Ident && bare(n.list[0]).kind === K.Call) bare(n.list[0]).flags |= IS_HANDED;
        if (n.a!.str === "String" || n.a!.str === "Number" || n.a!.str === "Boolean" || n.a!.a?.str === "console") for (const e of n.list) this.test(e, false);
        if (n.a!.a?.str === "console" || n.a!.str === "stringify") for (const e of n.list) this.show(e);
        if (n.a!.str === "join" && n.a!.kind === K.Dot) this.show(n.a!.a!);
        if (n.a!.kind === K.Dot && (["includes", "indexOf", "reduce"].includes(n.a!.str) || n.list.at(0)?.str === "String") && n.a!.a!.kind === K.Call) this.mayLack(n.a!.a!);
        if (n.a!.a?.str === "Math") for (const e of n.list) if (e.kind === K.Spread && e.a!.kind === K.Call) this.mayLack(e.a!);
        if (n.a!.str === "from" && n.a!.a?.str.endsWith("Array") === true && n.a!.a!.str !== "Array") this.mayLack(n.list.length > 1 ? n : n.list[0]);
        if (n.a!.a?.str === "console" && n.list.some(e => [e, ...e.list].some(part => "sdifjoOc".split("").some(c => part.str.includes("%" + c))))) this.words.add("%");
        if (n.a!.kind === K.Dot && (n.a!.str === "throw" || (n.a!.str === "return" && n.list.length > 0))) this.words.add("sends");
        if (n.a!.kind === K.Dot && (n.a!.str === "throw" || (n.a!.str === "next" && n.list.length > 0)) && !n.a!.a!.str.startsWith("%")) this.words.add("tells");
        if (n.a!.kind === K.Dot && n.a!.str === "return" && !n.a!.a!.str.startsWith("%")) this.words.add("return()");
        if (["%$$opened", "%$$delegated", "%$$told"].includes(n.a!.str)) this.words.add("yield*");
        if (n.a!.str === "set" && n.list.at(0)?.kind === K.Array && n.list[0].list.some(e => e.kind === K.Index)) this.mayLack(n.list[0]);
        if (n.a!.str === "freeze" && n.list.at(0)?.kind === K.Array) n.list[0].flags |= IS_TUPLE;
        if (n.a!.kind === K.Dot && n.a!.str === "then" && n.list.at(0)?.kind === K.Func) this.awaitedApart(n.list[0].list.at(0)?.a ?? null, n.a!.a);
        if (["allSettled", "throws", "rejects", "any"].includes(n.a!.str)) this.words.add(CATCHES);
        for (const f of n.a!.str === "catch" ? n.list : n.a!.str === "then" ? n.list.slice(1) : []) if (!isPicky(f.list.at(0)?.a?.str ?? "", f.kind === K.Func ? f.a! : f)) this.words.add(CATCHES);
        if (["isArray", "isInteger", "isFinite"].includes(n.a!.str)) this.probe(n.list.at(0));
        if (n.a!.str === "fromEntries") this.pairs(n.list.at(0) ?? null);
        if (n.a!.kind === K.Dot && (SIFTS.includes(n.a!.str) || (["map", "flatMap", "forEach", "then"].includes(n.a!.str) && n.list.at(0)?.kind === K.Func)) && n.list.length > 0) this.sifts.push(n);
        if (n.a!.kind === K.Dot && TRY.includes(n.a!.str) && n.list.at(-1)?.kind === K.Func) this.endsIn(n.list.at(-1)!.a!, n.list.at(-1)!.has(F.ExprBody), MAY_MISS);
        break;
      case K.Try:
        if (n.c !== null && isPicky((n.b?.kind === K.Param ? n.b!.a : n.b)?.str ?? "", n.c)) n.flags |= IS_PICKY;
        else if (n.c !== null) this.words.add(CATCHES);
        if (yields(n.d)) this.words.add("sends").add("return()");
        break;
      case K.ForOf:
        drain(n.b);
        if (bare(n.b!).kind === K.Array) bare(n.b!).flags |= IS_SPENT;
        this.takenApart(n.a!.list.at(0)?.a ?? null, n.b!);
        break;
      case K.Spread:
        drain(n.a);
        break;
      case K.New:
        if (n.a!.str === "Map" || n.a!.str === "Set") drain(n.list.at(0) ?? null);
        if (n.a!.str.endsWith("Array") && n.list.at(0)?.kind === K.Call) this.mayLack(n.list[0]);
        if (n.a!.str === "Map" || n.a!.str === "WeakMap") this.pairs(n.list.at(0) ?? null);
        break;
      case K.If:
      case K.While:
      case K.DoWhile:
      case K.Cond:
      case K.Logical:
        if (n.op === T.Nullish) this.probe(n.a);
        if (n.op === T.OrOr) this.query(n.a);
        if (n.kind !== K.Logical || n.op === T.AndAnd) onlyAsked(n.a);
        this.test(n.a);
        break;
      case K.For:
        this.test(n.b);
        break;
      case K.Switch:
        this.test(n.a, false);
        break;
      case K.Unary:
        if (n.op === T.Bang || n.op === T.Typeof) this.test(n.a), onlyAsked(n.a);
        if (n.op === T.Typeof) this.probe(n.a);
        break;
      case K.Binary:
        if (n.op === T.In && n.a!.kind === K.Str) this.probed.add(n.a!.str);
        if (n.op === T.Instanceof && n.b!.str === "RangeError") this.words.add(OVERFLOWS);
        if (n.op === T.Instanceof && n.b!.str === "Function") onlyAsked(n.a);
        if ((n.op === T.StarStar || n.op === T.Shl) && n.b!.kind === K.BigInt && n.b!.str.length > 2) this.words.add("%long numbers");
        for (const side of n.op >= T.Lt && n.op <= T.Ge ? [n.a!, n.b!] : []) if (side.kind === K.Dot && side.a!.kind === K.As) side.flags |= MAY_MISS;
        if (n.op < T.EqEq || n.op > T.NotEqEq) break;
        if (isNothing(n.b!)) this.probe(n.a), onlyAsked(n.a);
        this.test(n.a, isNothing(n.b!));
        this.test(n.b, isNothing(n.a!));
        for (const side of [n.a!, n.b!]) if (side.kind === K.Ident) this.otherUses.set(side.str, (this.otherUses.get(side.str) ?? 0) - 1), this.compared.add(side.str);
        break;
      case K.Template:
        if (n.list.some(e => e.kind === K.Quasi && e.str.includes('":'))) this.objects.push(...objectsIn(n.list.map(e => (e.kind === K.Quasi ? e.str : "?")).join("")));
        for (const e of n.list) this.test(e, false);
        break;
      case K.Assign:
        if (n.op >= T.AndAndEq) this.test(n.a);
        if (n.op > T.AndAndEq) this.query(n.a);
        if (n.op === T.BarEq && n.a!.kind === K.Index && n.a!.a!.kind === K.Ident && isShift(n.a!.b!) && n.b!.op === T.Shl) this.packed.add(n.a!.a!.str);
        if (n.op === T.Assign) this.begins(n.a!, n.b);
        if (n.op === T.NullishEq || n.op === T.OrOrEq) this.begins(n.a!, n.b), this.probe(n.a);
        if (n.a!.kind === K.Ident) this.name(n.b, n.a!);
        if (n.a!.kind === K.Dot && n.a!.str === "then") this.words.add("'then'");
        break;
      case K.As:
        if (n.b === null) this.constant(n.a!);
        if (n.a!.kind === K.New || n.b?.kind === K.TInter) this.words.add("assign");
        this.opens(n.a, n.b);
        break;
      case K.Param:
        if (n.has(F.Rest) && n.c?.kind === K.TRef && ["Array", "ReadonlyArray"].includes(n.c!.str) && n.c!.targs.length === 1) {
          n.c!.kind = K.TArray;
          n.c!.a = n.c!.targs.pop()!;
        }
        if (n.has(F.Rest) && n.c?.kind === K.TArray) n.c!.flags |= F.Rest;
        if (n.has(F.Rest) && n.a!.kind === K.ArrayPat) n.a!.flags |= F.Rest;
        this.begins(n.a!, n.b);
        this.name(n.b, n.a!);
        break;
      case K.Import:
        for (const word of n.str.replace("node:", "").split("/")) this.words.add(word);
        this.words.add("node:" + n.str.replace("node:", ""));
        break;
      case K.Expr:
        if (n.a!.kind === K.Yield || n.a!.kind === K.Call) n.a!.flags |= IS_UNUSED;
        if (n.a!.kind === K.OptChain && n.a!.a!.kind === K.Call) n.a!.a!.flags |= IS_UNUSED;
        if (n.a!.kind === K.Await && n.a!.a!.kind === K.Call) n.a!.a!.flags |= IS_UNUSED;
        break;
      case K.Yield:
        if (n.has(F.Star)) drain(n.a);
        if (!n.has(IS_UNUSED)) this.words.add("sends");
        break;
      case K.Await:
        this.words.add("async");
        break;
      case K.Decl:
      case K.Member:
      case K.Prop:
      case K.AssignPat:
        if ((n.kind === K.Member || n.kind === K.Prop) && n.a!.str === "next" && (n.b?.kind === K.Func || n.has(F.Shorthand))) this.words.add("next()");
        if ((n.kind === K.Member || n.kind === K.Prop) && n.a!.str === "asyncIterator" && n.has(F.Computed)) this.words.add("next()");
        if ((n.kind === K.Member || n.kind === K.Prop) && n.a!.str === "then") this.words.add(n.has(F.Getter) ? "get then" : "then()"), this.words.add("Promise");
        if (n.a!.kind === K.ArrayPat) drain(n.b);
        if (n.kind === K.Decl && n.c === null && n.b?.kind === K.Await) this.awaitedApart(n.a, n.b!.a);
        this.begins(n.a!, n.b);
        this.opens(n.b, n.c);
        if (!n.has(F.Computed)) this.name(n.b, n.a!);
        else if (n.b !== null && bare(n.b).kind === K.Func) this.words.add("%by key");
        break;
      default:
        break;
    }
    if (n.kind === K.Dot && n.str === "now" && n.a!.str === "Date") return;
    eachPart(n, part => this.collect(part));
    for (const part of n.targs) this.collect(part);
    for (const part of n.list2) this.collect(part);
  }

  private mark(n: Node): void {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return;
    for (const d of n.kind === K.For && n.a?.kind === K.Var ? n.a!.list : []) if (d.b?.kind === K.Num && d.b!.num === 0) this.counters.add(d.a!.str);
    for (const f of n.kind === K.Call ? n.list : []) if (f.kind === K.Func && f.list.length === 2) this.counters.add(f.list[1].a!.str);
    if (n.kind === K.Decl && n.a!.kind === K.Ident && this.tested.has(n.a!.str)) this.test(n.b, false);
    if (n.kind === K.Assign && n.op === T.Assign && n.a!.kind === K.Ident && this.tested.has(n.a!.str) && bare(n.b!).kind !== K.Ident) this.test(n.b, false);
    if ((n.kind === K.Decl || (n.kind === K.Assign && n.op === T.Assign) || (n.kind === K.Prop && !n.has(F.Computed))) && n.b !== null && bare(n.b).kind === K.Dot && this.queried.has(n.a!.str)) bare(n.b).flags |= IS_WEIGHED;
    if (n.kind === K.Decl && n.b !== null && this.sifted.has(n.a!.str)) this.mayLack(bare(n.b));
    if (n.kind === K.Decl && n.b !== null && this.siftedByParts.has(n.a!.str)) this.partsMayLack(n.b);
    const isMore = n.kind === K.Update ? n.op === T.Inc : n.kind === K.Assign && (n.op === T.PlusEq || n.op === T.StarEq || (n.op === T.Assign && n.b!.kind === K.Binary && (n.b!.op === T.Star || n.b!.op === T.Shl)));
    if (isMore && n.a!.kind === K.Dot && n.a!.str === "length") n.a!.flags |= MAY_SKIP;
    const key = n.kind === K.Index && n.b!.kind === K.As && !n.b!.has(IS_TOLD) ? n.b!.b : null;
    if (key !== null && (key.kind === K.TLit || (n.has(MAY_MISS) && key.kind === K.TKeyof))) n.b = n.b!.a;
    if (n.kind === K.ArrayPat) for (const e of n.list) if (e.kind === K.Ident && this.tested.has(e.str)) e.flags |= MAY_MISS;
    if (n.kind === K.Prop && !n.has(F.Computed) && this.doubtedProperties.has(n.a!.str) && n.b !== null && bare(n.b).kind === K.Index) this.test(n.b, false);
    for (const e of n.kind === K.ArrayPat || n.kind === K.ObjectPat ? n.list : []) {
      const place = e.kind === K.Prop ? e.b : e;
      if (place?.kind === K.Index && this.begun.has(place!.a!.str)) place!.flags |= MAY_GROW;
    }
    if (n.kind === K.Assign && n.a!.kind === K.Index && (n.op === T.BarEq || n.op === T.CaretEq) && (this.begun.has(n.a!.a!.str) || this.packed.has(n.a!.a!.str)) && !this.pushed.has(n.a!.a!.str)) n.a!.flags |= MAY_GROW;
    if (n.kind === K.Assign && n.a!.kind === K.Index && n.op === T.Assign && this.packed.has(n.a!.a!.str) && has(n.a!.b!, isShift) && n.a!.b!.op === T.Plus) n.a!.flags |= MAY_GROW | MAY_SKIP;
    if (n.kind === K.Assign && n.a!.kind === K.Index && (n.op === T.Assign || n.op >= T.AndAndEq)) {
      const { a, b } = n.a!;
      if (n.op !== T.Assign || this.begun.has(a!.str) || (b!.kind === K.Dot && b!.str === "length")) n.a!.flags |= MAY_GROW;
      const isAtEnd = b!.kind === K.Dot && b!.str === "length" && spelling(b!.a!) === spelling(a!);
      const makes = [K.Array, K.Object, K.New].includes(bare(n.b!).kind), isPrepared = n.op === T.NullishEq || (makes && (n.op === T.OrOrEq || this.missed.has(spelling(n.a!)))) || fallsBack(n.b!, spelling(n.a!));
      if ((isPrepared || (this.begun.has(a!.str) && (n.op !== T.Assign || (this.missed.has(spelling(n.a!)) && !this.pushed.has(a!.str))))) && !isAtEnd) n.a!.flags |= MAY_GROW | MAY_SKIP;
      const isEmpty = (e: Node): boolean => bare(e).kind === K.Array && bare(e).list.length === 0, row = a!.kind === K.NonNull ? a!.a! : bare(a!);
      if (isPrepared && isEmpty(n.b!)) this.lateRows.add(spelling(n.a!));
      if ((row.kind === K.Assign ? row.op >= T.AndAndEq && isEmpty(row.b!) : this.lateRows.has(spelling(row))) && !isAtEnd && !this.counters.has(b!.str)) n.a!.flags |= MAY_GROW | MAY_SKIP;
    }
    eachPart(n, part => this.mark(part));
  }
}
