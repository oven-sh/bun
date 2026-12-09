"use dough";
// What ordinary programs write in short is written out.
import { F, K, Node, T, isBare, isTaken } from "./ast.ts";
import { IS_TOLD, IS_UNUSED } from "./marks.ts";
import { declaredNames } from "./names.ts";
import { parseModule } from "./parser.ts";
import { each, namesOfVar } from "./plainer.ts";
import { IS_OUTERMOST } from "./strays.ts";

/** What a module has and the global object has not */
export const AROUND = ["exports", "require", "module", "__filename", "__dirname", "arguments"];
const GLOBALS = ["Array", "Object", "Math", "String"];
const SIZES = new Map<string, int>([["Uint8Array", 1], ["Uint8ClampedArray", 1], ["Int8Array", 1], ["Uint16Array", 2], ["Int16Array", 2], ["Uint32Array", 4], ["Int32Array", 4], ["Float32Array", 4], ["Float64Array", 8], ["BigInt64Array", 8], ["BigUint64Array", 8]]);

export function sizeOfItems(typed: string): int {
  return typed.includes("64") ? 8 : typed.includes("32") ? 4 : typed.includes("16") ? 2 : 1;
}

const UNARY = "decodeURIComponent encodeURIComponent decodeURI encodeURI BigInt Symbol escape unescape atob btoa".split(" ");
export const ABSENT = (
  "window document Deno importScripts XMLHttpRequest location define React jest localStorage sessionStorage history screen requestAnimationFrame cancelAnimationFrame requestIdleCallback " +
  "cancelIdleCallback Image HTMLElement HTMLCanvasElement Element MutationObserver IntersectionObserver ResizeObserver indexedDB caches matchMedia getComputedStyle OffscreenCanvas AudioContext " +
  "WorkerGlobalScope ServiceWorkerGlobalScope DOMParser FileReader chrome browser EventSource Notification customElements devicePixelRatio scheduler"
).split(" ");

/** `"a b".split(" ")` and `/a|b/` may list names, and so may a template for a text: `{a|trim}` */
export function namesIn(n: Node): string[] {
  const isCut = n.kind === K.Call && n.a!.kind === K.Dot && (n.a!.str === "split" || n.a!.str === "match" || n.a!.str === "replace"), head = isCut ? n.a!.a! : n;
  const text = (isCut && head.kind === K.Str) || (n.kind === K.Regex && n.str.includes("|")) ? head.str : isCut && head.kind === K.Template ? head.list.map(part => part.str).join(" ") : isCut ? joined(head).trim() : "";
  const all: string[] = [], isProse = text === "" && (n.kind === K.Str || n.kind === K.Quasi) && n.str.length < 400;
  for (const part of isProse ? n.str.split("|").slice(1) : []) all.push(...wordsIn(part).slice(0, 1));
  if (isProse) all.push(...wordsIn(n.str).filter(name => name.slice(1) !== name.slice(1).toLowerCase() && name.slice(0, 1) !== name.slice(0, 1).toUpperCase()));
  return [...all, ...wordsIn(text)];
}

function joined(n: Node): string {
  return n.kind === K.Binary && n.op === T.Plus ? joined(n.a!) + joined(n.b!) : n.kind === K.Str ? n.str : " ";
}

function wordsIn(text: string): string[] {
  const all: string[] = [];
  let word = "";
  for (const c of text + " ") {
    if ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c === "_") word += c;
    else if (word !== "") all.push(word), (word = "");
  }
  return all;
}

export function partsOf(n: Node): Node[] {
  const all: Node[] = [];
  for (const part of [n.a, n.b, n.c, n.d]) if (part !== null) all.push(part);
  return [...all, ...n.list];
}

/** On a function that stands for one that comes with JavaScript */
export const IS_NATIVE = F.Invalid;

/** `length` is for one that says another than its parameters. */
export function asNative(n: Node, length: int = -1): Node {
  if (n.kind === K.Func) (n.flags |= IS_NATIVE), (n.num = length + 1);
  for (const part of partsOf(n)) asNative(part, length);
  return n;
}

/** `_0`, `_1` ... are replaced by what is given. Other names are out of reach of the program, and those with `$` are the library's. */
function filled(n: Node, holes: Node[], at: Node): Node {
  const name: Node = n.kind === K.Expr ? n.a! : n;
  if (name.kind === K.Ident && name.str.startsWith("_")) return holes[Number(name.str.slice(1)) | 0];
  if (n.kind === K.Ident && !GLOBALS.includes(n.str)) n.str = "%" + n.str + (n.str.startsWith("$") ? "" : String(at.pos));
  n.pos = at.pos;
  n.end = at.end;
  const part = (it: Node | null): Node | null => (it === null ? null : filled(it, holes, at));
  if (n.kind !== K.Prop || n.has(F.Computed)) n.a = part(n.a);
  n.b = part(n.b);
  n.c = part(n.c);
  n.d = part(n.d);
  for (let i = 0; i < n.list.length; i++) n.list[i] = filled(n.list[i], holes, at);
  return n;
}

function become(n: Node, text: string, holes: Node[]): void {
  takeOver(n, filled(parseModule("async function* f() {" + text + "}", true).list[0].a!.a!.list[0], holes, n));
}

export function becomeValue(n: Node, text: string, holes: Node[]): void {
  takeOver(n, statement("(" + text + ");", holes, n).a!);
}

export function copyOf(n: Node): Node {
  const made = new Node(n.kind, n.pos);
  made.end = n.end;
  takeOver(made, n);
  return made;
}

export function takeOver(n: Node, made: Node): void {
  const list = made.list.slice();
  [n.raw, n.num] = [made.raw, made.num];
  [n.kind, n.op, n.flags, n.str] = [made.kind, made.op, made.flags, made.str];
  [n.a, n.b, n.c, n.d] = [made.a, made.b, made.c, made.d];
  n.list.length = 0;
  n.list.push(...list);
}

export function statement(text: string, holes: Node[], at: Node): Node {
  const made = new Node(K.Empty, at.pos);
  made.end = at.end;
  become(made, text, holes);
  return made;
}

function forAwait(loop: Node, whole: Node): void {
  const left = loop.a!, value = statement("step.value;", [], whole), isDeclared = left.kind === K.Var;
  if (isDeclared) left.list[0].b = value.kind === K.Expr ? value.a : value;
  const bind = isDeclared ? left : statement("(_0 = step.value);", [left], whole);
  const round = statement("for (;;) { open = false; const step = await it.next(); if (step.done) break; open = true; _0; _1; }", [bind, loop.d!], whole);
  const labeled = new Node(K.Labeled, whole.pos);
  labeled.str = whole.str;
  labeled.end = whole.end;
  labeled.a = round;
  become(whole, "{ const it = $$asyncIterator($$kept(_0)); let open = false; try { _1; } catch (e) { try { if (open) { open = false; await $$closed(it); } } catch {} throw e; } finally { if (open) $$hasClosed(it, await $$closed(it)); } }", [loop.b!, whole === loop ? round : labeled]);
}

/** `names` may have been given way to those of the library. */
export function importOf(names: string, from: string): Node {
  const made = parseModule("import " + names.split("%own.").join("$own$") + " from " + JSON.stringify(from) + ";", true).list[0];
  for (const spec of made.list) spec.raw = spec.raw.replace("$own$", "%own.");
  return made;
}

export function countOf(name: string, n: Node): int {
  return (n.kind === K.Ident && n.str === name ? 1 : 0) + partsOf(n).reduce<int>((sum, part) => sum + countOf(name, part), 0);
}

function hasFunction(n: Node): boolean {
  return n.kind === K.Func || partsOf(n).some(hasFunction);
}

/** Whether `let` means the same as `var` */
function isLocal(n: Node, scope: Node, body: Node, isInLoop: boolean): boolean {
  const names = new Set<string>(), others = (at: Node, name: string): int => {
    const here = new Set<string>();
    if (at.kind === K.Var || at.kind === K.Param || at.kind === K.FuncDecl) declaredNames(at, here);
    return (here.has(name) ? 1 : 0) + (at.kind === K.Func && at !== body ? 0 : partsOf(at).reduce<int>((sum, part) => sum + others(part, name), 0));
  };
  const isEarly = (at: Node): boolean => (at.kind === K.Ident ? at.pos < n.pos && names.has(at.str) : (at.kind !== K.Func || at === body) && at.kind !== K.Class && partsOf(at).some(isEarly));
  declaredNames(n, names);
  if ((scope === body || scope === body.a) && isEarly(body)) return false;
  if (scope.kind === K.Block && !scope.list.includes(n) && [...names].some(name => countOf(name, body) > countOf(name, partsOf(scope).find(s => s.pos <= n.pos && n.pos < s.end)?.list.find(way => way.list.includes(n)) ?? n))) return false;
  if (isInLoop && (hasFunction(scope) || (scope.kind === K.Block && n.list.some(d => d.b === null)))) return false;
  return [...names].every(name => (scope === body || scope === body.a ? others(body, name) === 1 : countOf(name, body) === varsAround(name, body, body)));
}

/** How often the name is used in the blocks and loops that declare it */
function varsAround(name: string, n: Node, body: Node): int {
  const declares = (s: Node | null): boolean => {
    const names = new Set<string>();
    if (s?.kind === K.Var) declaredNames(s!, names);
    return names.has(name) && (s!.list.every(d => d.b !== null) || n.kind === K.ForIn || n.kind === K.ForOf);
  };
  const isLoop = n.kind === K.For || n.kind === K.ForIn || n.kind === K.ForOf;
  if (n !== body && n !== body.a && (isLoop ? declares(n.a) : n.kind === K.Block && n.list.filter(declares).length === 1)) return countOf(name, n);
  return partsOf(n).reduce<int>((sum, part) => sum + varsAround(name, part, body), 0);
}

/** As it is written, if it is made of names */
export function pathOf(n: Node | null | undefined): string {
  if (n?.kind === K.Ident) return n!.str;
  if (n?.kind === K.This) return "this";
  if (n?.kind === K.As || n?.kind === K.NonNull) return pathOf(n!.a);
  const head = n?.kind === K.Dot && !n!.has(F.Optional) ? pathOf(n!.a) : "";
  return head === "" ? "" : head + "." + n!.str;
}

/** The length of `new Array(n)` */
function holesIn(n: Node | null | undefined): Node | null {
  if (n?.kind === K.As && n!.has(IS_TOLD)) return holesIn(n!.a);
  const isMade = (n?.kind === K.New || n?.kind === K.Call) && pathOf(n!.a) === "Array" && n!.list.length === 1;
  return isMade && ![K.Spread, K.Str, K.Array, K.Object].includes(n!.list[0].kind) ? n!.list[0] : null;
}

export function named(name: string, at: Node): Node {
  const made = new Node(K.Ident, at.pos);
  made.end = at.end;
  made.str = name;
  return made;
}

function spread(list: Node): Node {
  const made = new Node(K.Spread, list.pos);
  made.a = list;
  made.end = list.end;
  return made;
}

function applied(list: Node): Node {
  const made = spread(list);
  made.flags = WAS_APPLIED;
  return made;
}

function keysOfHoles(n: Node | null | undefined): Node | null {
  if (n?.kind === K.As && n!.has(IS_TOLD)) return keysOfHoles(n!.a);
  return n?.kind === K.Call && n!.a!.kind === K.Dot && n!.a!.str === "keys" ? holesIn(n!.a!.a) : null;
}

/** `"name", { value: ... }` */
function isNaming(key: Node, how: Node): boolean {
  const isPlain = (p: Node): boolean => p.kind === K.Prop && !p.has(F.Computed | F.Method) && (p.a!.str === "value" || p.b!.kind === (p.a!.str === "configurable" ? K.True : K.False));
  return key.kind === K.Str && key.str === "name" && how.kind === K.Object && how.list.every(isPlain) && how.list.some(p => p.a!.str === "value");
}

function isEmpty(n: Node | null | undefined): boolean {
  return n?.kind === K.As ? isEmpty(n!.a) : n?.kind === K.Array && n!.list.length === 0;
}

const NEED_NO_NEW = ["Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError", "EvalError", "URIError", "AggregateError"];

const OF_LAST_MATCH = ["$& $1 $2 $3 $4 $5 $6 $7 $8 $9 $+ $` $' $_".split(" "), "lastMatch - - - - - - - - - lastParen leftContext rightContext input".split(" ")];

function partOfLastMatch(n: Node): int {
  const name = n.kind === K.Dot ? n.str : n.kind === K.Index && n.b!.kind === K.Str ? n.b!.str : "-";
  return name === "-" || pathOf(n.a) !== "RegExp" ? -1 : Math.max(OF_LAST_MATCH[0].indexOf(name), OF_LAST_MATCH[1].indexOf(name));
}

function shortenCall(n: Node, declared: Set<string>): void {
  const f = n.a!, path = pathOf(f), first = n.list.at(0), owner = f.kind === K.Dot && f.a!.kind === K.Dot ? pathOf(f.a!.a) : "";
  const isOnOwner = owner !== "" && (pathOf(first) === owner || (GLOBALS.includes(owner) && (first?.kind === K.Null || pathOf(first) === "undefined")));
  if (path === "Object.values" || path === "Object.entries") n.targs.length = 0;
  if (NEED_NO_NEW.includes(path) && !declared.has(path)) n.kind = K.New;
  if (n.list.length === 0 && ["Number", "String", "Boolean"].includes(path) && !declared.has(path)) return becomeValue(n, path === "Number" ? "0" : path === "String" ? '""' : "false", []);
  if (path === "Object.prototype.hasOwnProperty.call" && n.list.length === 2) becomeValue(n, "Object.hasOwn(_0, _1)", n.list.slice());
  else if (path === "Object.prototype.toString.call" && n.list.length === 1) becomeValue(n, "$$tagOf(_0)", n.list.slice());
  else if (f.kind === K.Dot && f.str === "apply" && (pathOf(f.a) === "Array.prototype.concat" || (f.a!.str === "concat" && isEmpty(f.a!.a))) && n.list.length === 2 && isEmpty(first)) becomeValue(n, "$$joined(_0 ?? [])", [n.list[1]]);
  else if (f.kind === K.Dot && f.str === "concat" && isEmpty(f.a) && n.list.length === 1 && first!.kind === K.Spread) becomeValue(n, "$$joined([..._0])", [first!.a!]);
  else if (f.kind === K.Dot && f.str === "concat" && f.a!.kind === K.Array && f.a!.list.length === 0) becomeValue(f.a!, "[] as any[]", []);
  else if (path.startsWith("Array.prototype.") && (f.str === "apply" ? n.list.length === 2 : f.str === "call" && n.list.length > 0 && first!.kind !== K.Spread)) {
    while (f.a!.kind !== K.Dot) f.a = f.a!.a;
    becomeValue(f.a!.a!, "$$mustBeList(_0)", [first!]);
    n.a = f.a;
    n.list.shift();
    if (f.str === "apply") n.list[0] = applied(n.list[0]);
  }
  else if (path === "Object.assign" && first?.kind === K.Object && !first!.list.some(p => p.has(F.Getter | F.Setter) || isBare(p) || (p.kind === K.Prop && p.a!.kind === K.Ident && p.a!.str.includes(" "))) && !n.list.some(a => a.kind === K.Spread)) assignAll(n);
  else if (path === "Array.from" && keysOfHoles(first) !== null && n.list.length === 1) becomeValue(n, "Array.from({ length: $$holes(_0) }, (x, i) => i)", [keysOfHoles(first)!]);
  else if (path === "Array.apply" && n.list.length === 2 && first!.kind === K.Null && holesIn(n.list[1])?.kind === K.Num && holesIn(n.list[1])!.num > 1) becomeValue(n, "Array.from({ length: _0 })", [holesIn(n.list[1])!]);
  else if (path === "Array.from" && holesIn(first) !== null) becomeValue(first!, "{ length: $$holes(_0) }", [holesIn(first)!]);
  else if (f.kind === K.Dot && f.str === "join" && holesIn(f.a) !== null && n.list.length === 1) becomeValue(n, "$$holesJoined($$holes(_0), _1)", [holesIn(f.a)!, first!]);
  else if (f.kind === K.Dot && f.str === "fill" && holesIn(f.a) !== null && n.list.length === 0) becomeValue(n, "Array.from({ length: $$holes(_0) })", [holesIn(f.a)!]);
  else if (isOnOwner && (f.str === "call" || (f.str === "apply" && n.list.length === 2))) {
    n.a = f.a;
    n.list.shift();
    if (f.str === "apply") n.list[0] = applied(n.list[0]);
  } else if (f.kind === K.Dot && SIZES.has(pathOf(f.a)) && (f.str === "from" || f.str === "of")) {
    const items = statement(f.str === "of" ? "[];" : "Array.from();", [], n).a!;
    items.list.push(...n.list);
    becomeValue(n, "new _0(_1)", [f.a!, items]);
  }
  if (n.kind === K.Call && pathOf(n.a) === "Array.from" && n.list.length === 1 && n.list[0].kind === K.Object && n.list[0].list.length === 1 && n.list[0].list[0].a?.str === "length") {
    n.list.push(statement("(() => void 0);", [], n).a!);
  }
}

/** All arguments are there before the first is looked at. */
function assignAll(n: Node): void {
  const isInTurn = n.list.every((e, i) => i < 2 || isIdle(e, () => false)), all = n.list.slice(isInTurn || n.list[0].list.length > 0 ? 0 : 1), names = all.map((_, i) => "x" + i);
  const made = isInTurn ? all[0] : statement(`((${names.join()}) => ({ ${names.map(x => "..." + x).join()} }))(${names.map((_, i) => "_" + i).join()});`, all, n).a!;
  if (isInTurn) made.list.push(...all.slice(1).map(spread));
  for (const p of (isInTurn ? made : made.a!.a!).list.slice(1 - n.list.length)) p.flags |= n.list.length > 1 ? WAS_ASSIGNED : 0;
  takeOver(n, made);
}

/** `Object.setPrototypeOf(this, new.target.prototype)` once there is a `this` */
function withoutRestoring(ctor: Node): void {
  const body = ctor.a?.list ?? [], first = body.findIndex(s => s.kind === K.Expr && s.a!.kind === K.Call && s.a!.a!.kind === K.Super);
  const visit = (n: Node): void => {
    if (n.kind === K.Call && pathOf(n.a) === "Object.setPrototypeOf" && n.list.length === 2 && n.list[0].kind === K.This && n.list[1].str === "prototype" && n.list[1].a?.kind === K.NewTarget) takeOver(n, n.list[0]);
    else if (n.kind !== K.Class && n.kind !== K.Func) partsOf(n).forEach(visit);
  };
  if (first >= 0 || !ctor.has(F.Derived)) body.slice(first + 1).forEach(visit);
}

function withoutTarget(n: Node): void {
  if (n.kind === K.NewTarget) becomeValue(n, "this.constructor", []);
  else if (n.kind !== K.Class && (n.kind !== K.Func || n.has(F.Arrow))) partsOf(n).forEach(withoutTarget);
}

const CHAINED = "on once off addListener prependListener prependOnceListener removeListener removeAllListeners setMaxListeners".split(" ");

function givesProcess(n: Node | null): boolean {
  return n?.kind === K.Seq ? givesProcess(n!.list.at(-1)!) : n?.kind === K.Call && n!.a!.kind === K.Dot && pathOf(n!.a!.a) === "process" && CHAINED.includes(n!.a!.str);
}

function unchain(n: Node): void {
  if ([K.Call, K.New, K.Decl, K.Assign, K.Binary, K.Array, K.Prop].includes(n.kind)) for (const part of partsOf(n)) if (givesProcess(part)) becomeValue(part, "_0, _1", [copyOf(part), named("process", part)]);
  if (n.kind !== K.Call || n.a!.kind !== K.Dot || !givesProcess(n.a!.a)) return;
  const first = n.a!.a!;
  n.a!.a = named("process", first);
  becomeValue(n, "_0, _1", [first, copyOf(n)]);
}

function shorten(n: Node, declared: Set<string>, isGuest: boolean): void {
  const isGlobal = (name: Node | null): boolean => name?.kind === K.Ident && !declared.has(name!.str) && !name!.str.startsWith("%") && !["undefined", "arguments"].includes(name!.str);
  for (const p of n.kind === K.Object ? n.list : []) if (p.kind === K.Prop && p.a!.kind === K.Str && isTaken(p.a!.str) && !p.has(F.Method | F.Getter | F.Setter)) p.flags |= F.Computed;
  for (const p of n.kind === K.Object ? n.list : []) {
    const from = p.kind !== K.Spread ? null : p.a!.kind === K.As && p.a!.has(IS_TOLD) ? p.a!.a : p.a;
    if (from?.kind === K.Logical && from!.op === T.AndAnd) p.a = statement("(_0 ? _1 : void 0);", [from!.a!, from!.b!], from!).a;
  }
  const only = n.kind === K.Array && n.list.length === 1 && n.list[0].kind === K.Spread ? n.list[0].a : null;
  const told = n.kind === K.Call && ["map", "then", "flatMap"].includes(n.a!.str) ? n.list.at(0) : undefined, callback = told?.kind === K.As && told!.has(IS_TOLD) ? told!.a! : told;
  const isUnary = callback?.kind === K.Dot ? pathOf(callback!.a) === "JSON" && !declared.has("JSON") : isGlobal(callback ?? null) && UNARY.includes(callback!.str);
  if (isUnary || (!isGuest && n.a?.str === "map" && isGlobal(callback ?? null) && (callback!.str === "Number" || callback!.str === "parseFloat"))) becomeValue(told!, "it => _0(it)", [copyOf(callback!)]);
  if (n.kind === K.Call && n.a!.kind === K.Ident && n.a!.str === "Array") n.kind = K.New;
  if (n.kind === K.New && n.a!.kind === K.Ident && n.a!.str === "Array" && n.list.length > 1 && n.list.every(e => e.kind !== K.Spread)) (n.kind = K.Array), (n.a = null), (n.targs.length = 0);
  if (n.kind === K.Call && pathOf(n.a) === "process.hrtime.bigint" && !isGuest && !declared.has("process") && !declared.has("BigInt")) becomeValue(n, "_0($$nanoseconds())", [named("BigInt", n)]);
  if (!isGuest && !declared.has("process")) unchain(n);
  if (n.kind === K.Call && pathOf(n.a) === "Object.assign" && !isGuest && n.list.at(-1)?.kind === K.Spread && n.list.filter(e => e.kind === K.Spread).length === 1 && n.list.length > 1) {
    const rest = n.list.pop()!.a!;
    becomeValue(n, "$$assignEach(_0, _1)", [n.list.length === 1 ? n.list[0] : copyOf(n), rest]);
  }
  if (n.kind === K.Call && pathOf(n.a) === "Object.defineProperty" && !isGuest && n.list.length === 3 && isNaming(n.list[1], n.list[2])) becomeValue(n, `$$renamed(_0, _1, "${n.list[2].list.map(p => p.a!.str).join()}")`, [n.list[0], n.list[2].list.find(p => p.a!.str === "value")!.b!]);
  if (n.kind === K.New && pathOf(n.a) === "Proxy" && !declared.has("Proxy") && !isGuest && n.list.length === 2) becomeValue(n, "$$proxied(_0, _1)", n.list.slice());
  if (n.kind === K.Call && pathOf(n.a) === "Proxy.revocable" && !declared.has("Proxy") && !isGuest && n.list.length === 2) becomeValue(n, "$$revocable(_0, _1)", n.list.slice());
  if (n.kind === K.Member && n.has(F.Ctor)) withoutRestoring(n.b!);
  if (n.kind === K.Call && !n.has(F.Optional)) {
    shortenCall(n, declared);
    for (const e of n.list) if (isGuest && e.kind === K.Spread && e.has(WAS_APPLIED) && e.a!.kind !== K.Array) e.a = statement("$$applied(_0);", [e.a!], e).a;
  }
  else if (keysOfHoles(only) !== null) becomeValue(n, "Array.from({ length: $$holes(_0) }, (x, i) => i)", [keysOfHoles(only)!]);
  else if (holesIn(only) !== null) becomeValue(n, "Array.from({ length: $$holes(_0) }, () => void 0)", [holesIn(only)!]);
  else if (n.kind === K.Member && n.has(F.Ctor) && !isGuest) partsOf(n.b!).forEach(withoutTarget);
  else if (n.kind === K.Dot && n.str === "BYTES_PER_ELEMENT" && SIZES.has(pathOf(n.a))) becomeValue(n, String(SIZES.get(pathOf(n.a))!), []);
  else if (n.kind === K.Unary && n.op === T.Typeof && isGuest && isGlobal(n.a) && !AROUND.includes(n.a!.str)) (n.a!.a = named("globalThis", n)), (n.a!.kind = K.Dot);
  else if (n.kind === K.Unary && n.op === T.Typeof && !isGuest && ABSENT.includes(pathOf(n.a)) && isGlobal(n.a)) becomeValue(n, '"undefined"', []);
  else if (n.kind === K.Dot && pathOf(n.a) === "Intl" && ["NumberFormat", "Collator", "DateTimeFormat", "PluralRules", "ListFormat", "RelativeTimeFormat", "Segmenter", "DisplayNames"].includes(n.str) && isGlobal(n.a) && !isGuest) becomeValue(n, "$$" + n.str, []);
  else if (partOfLastMatch(n) >= 0 && !declared.has("RegExp") && !isGuest) becomeValue(n, `$$lastMatch(${partOfLastMatch(n)})`, []);
  else if (n.kind === K.Dot && n.str === "length" && pathOf(n.a) === "arguments") takeOver(n, named("%count", n));
  else if (n.kind === K.Dot && pathOf(n.a) === "globalThis" && !n.has(F.Optional) && !isGuest && !declared.has(n.str)) (n.kind = K.Ident), (n.a = null);
}

/** A function that is an expression and calls itself by its name */
function declareNamed(n: Node): void {
  const inner = copyOf(n), decl = new Node(K.FuncDecl, n.pos), name = new Node(K.Ident, n.pos);
  inner.more().targs.push(...n.targs);
  decl.a = inner;
  decl.flags = WAS_VAR;
  decl.end = name.end = n.end;
  name.str = n.str;
  n.targs.length = 0;
  becomeValue(n, "(() => { _0; return _1; })()", [decl, name]);
}

export function allDeclared(n: Node, into: Set<string>): void {
  if (n.kind === K.Decl || n.kind === K.Param) declaredNames(n, into);
  if (n.kind === K.ImportSpec) into.add(n.raw);
  if (n.kind === K.Func || n.kind === K.Class || n.kind === K.Enum) into.add(n.str);
  if (n.kind === K.Try && n.b?.kind === K.Ident) into.add(n.b!.str);
  if (!(n.kind === K.Var && n.has(F.Declare))) for (const part of partsOf(n)) allDeclared(part, into);
}

function shortenAll(n: Node, isDeclared: boolean, declared: Set<string>, isGuest: boolean): void {
  if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return;
  for (const part of partsOf(n)) shortenAll(part, n.kind === K.FuncDecl, declared, isGuest);
  if (n.kind === K.Func && !isDeclared && n.str !== "" && !n.has(F.Method) && countOf(n.str, n) > 0) declareNamed(n);
  else shorten(n, declared, isGuest);
}

const PASS_ON = "let sent: any, isThrown = false; try { sent = yield step.value; } catch (e) { isThrown = true; sent = e; } open = false; step = isThrown ? $$thrownInto(it, sent) : it.next(sent); open = true;";
const PASS_BACK = "if (how === 2 && $$canReturn(it)) { step = $$returnedInto(it, $$returning()); if (step.done) return step.value; continue; }";
const PASS_ALL = "let sent: any, how = 2; try { sent = yield step.value; how = 0; } catch (e) { how = 1; sent = e; } finally { " + PASS_BACK + " } step = $$stepIn(how === 1 ? $$thrownInto(it, sent) : it.next(sent));";
const DELEGATE = "let step = $$stepIn(it.next(void 0)), open = true; if ($$passesAll()) while (!step.done) { " + PASS_ALL + " } else try { while (!step.done) { " + PASS_ON + " } } finally { if (open && !step.done) $$left(it); }";

const LISTEN = "for (const each of it) { let sent: any, how = 2; try { sent = yield each; how = 0; } catch { how = 1; } finally { if (how === 2 && $$passesAll()) $$unheard(it, 0, false); } $$unheard(it, sent, how === 1); }";

const PASS_LATER = "let sent: any, isThrown = false; try { sent = yield step.value; } catch (e) { isThrown = true; sent = e; } open = false; step = await $$told(it, sent, isThrown); open = true;";
const BACK_LATER = "if (how === 2) { if ($$returnsLater(it)) { const back = await $$returnedLater(it, $$returning()); if (back.done) return $$settled(back.value); step = back; continue; } await $$closed(it); }";
const ALL_LATER = "let sent: any, how = 2; try { sent = yield step.value; how = 0; } catch (e) { how = 1; sent = e; } finally { " + BACK_LATER + " } step = await $$told(it, sent, how === 1);";
const DELEGATE_LATER = "const it = $$asyncIterator($$kept(_0)); let step = await it.next(), open = true; if ($$passesAll()) while (!step.done) { " + ALL_LATER + " } else try { while (!step.done) { " + PASS_LATER + " } } finally { if (open && !step.done) await $$closed(it); }";

/** On a `yield` that does not wait for what it passes on */
export const IS_PASSED_ON = F.Static;

export function yields(n: Node | null): boolean {
  return n !== null && n.kind !== K.Func && (n.kind === K.Yield || partsOf(n).some(yields));
}

function markYields(n: Node): void {
  if (n.kind === K.Yield) n.flags |= IS_UNUSED | IS_PASSED_ON;
  partsOf(n).forEach(markYields);
}

function delegateLater(n: Node): void {
  become(n, "{ " + DELEGATE_LATER + " }", [n.a!.a!]);
  markYields(n.list[2]);
}

function delegateAll(n: Node): void {
  const from = n.a!.a!;
  become(n, "{ const it = $$opened(_0); if ($$isAsked(it)) { " + DELEGATE + " step.value; } else if ($$mayBeTold(it)) " + LISTEN + " else for (const each of it) yield each; }", [from]);
  markYields(n.list[1]);
}

/** The value of `yield*` is what the other one returns. */
function delegate(n: Node, isAsync: boolean): void {
  const holder = n.kind === K.Return ? n : n.kind === K.Expr && n.a!.kind === K.Assign ? n.a! : n.kind === K.Var && n.list.length === 1 ? n.list[0] : null;
  const value = holder === n ? n.a : (holder?.b ?? null);
  if (value?.kind !== K.Yield || !value!.has(F.Star)) return;
  const from = value!.a!, rest = copyOf(n);
  becomeValue(value!, "step.value", []);
  value!.a!.str = "%step" + n.pos;
  become(n, "{ " + (isAsync ? DELEGATE_LATER : "const it = $$delegated($$kept(_0)); " + DELEGATE) + " _1; }", [from, rest]);
  if (isAsync) markYields(n.list[2]);
  if (rest.kind === K.Var) n.flags |= IS_SEAMLESS;
}

/** Elsewhere it keeps the statements that do it in `b`, and its value in `c`. */
function delegateInside(n: Node, isAsync: boolean): void {
  n.b = statement("{ " + (isAsync ? DELEGATE_LATER : "const it = $$delegated($$kept(_0)); " + DELEGATE) + " }", [n.a!], n);
  if (isAsync) markYields(n.b.list[2]);
  n.c = statement("(step.value);", [], n).a;
  n.a = null;
}

/** On a block whose statements belong to the one around it */
const IS_SEAMLESS = F.Star;

function withoutSeams(n: Node): void {
  if (n.kind >= K.TypeAlias) return;
  const all = n.list.flatMap<Node>(s => (s.kind === K.Block && s.has(IS_SEAMLESS) ? s.list.slice() : [s]));
  n.list.length = 0;
  n.list.push(...all);
  partsOf(n).forEach(withoutSeams);
}

function leaves(n: Node): boolean {
  return n.kind === K.Break || n.kind === K.Continue || n.kind === K.Return || n.kind === K.Func || partsOf(n).some(leaves);
}

function isOnlyIndexed(path: string, n: Node): boolean {
  if (n.kind === K.Index && pathOf(n.a) === path) return isOnlyIndexed(path, n.b!);
  return pathOf(n) !== path && partsOf(n).every(part => isOnlyIndexed(path, part));
}

function assigns(name: string, n: Node): boolean {
  return ((n.kind === K.Assign || n.kind === K.Update) && countOf(name, n.a!) > 0 && n.a!.kind !== K.Index) || partsOf(n).some(part => assigns(name, part));
}

/** `const a = new Array(n); for (let i = 0; i < n; i++) a[i] = ...` never sees a hole. */
function fillInOrder(all: Node[], at: int): void {
  const s = all[at], loop = all[at + 1];
  const holder = s.kind === K.Var && s.list.length === 1 ? s.list[0] : null;
  const count = holesIn(holder?.b), path = pathOf(holder?.a), i = loop.kind === K.For && loop.a?.kind === K.Var && loop.a!.list.length === 1 ? loop.a!.list[0] : null;
  if (count === null || path === "" || i === null || i.b?.kind !== K.Num || i.b!.num !== 0 || loop.b?.op !== T.Lt || loop.c?.kind !== K.Update || loop.c!.op !== T.Inc) return;
  const name = pathOf(i.a), first = loop.d!.kind === K.Block ? loop.d!.list.at(0) : loop.d!, store = first?.kind === K.Expr ? first!.a! : null;
  const isBound = count.kind === K.Ident ? pathOf(loop.b!.b) === count.str && !assigns(count.str, loop) : count.kind === K.Num && loop.b!.b!.kind === K.Num && loop.b!.b!.num === count.num;
  if (!isBound || pathOf(loop.b!.a) !== name || pathOf(loop.c!.a) !== name || assigns(name, loop.d!) || leaves(loop.d!) || !isOnlyIndexed(path, loop.d!)) return;
  if (store?.kind !== K.Assign || store!.op !== T.Assign || store!.a!.kind !== K.Index || pathOf(store!.a!.a) !== path || pathOf(store!.a!.b) !== name) return;
  if (s.op === T.Var || all.some((other, place) => other.kind === K.ExportNamed || ((place < at || other.kind === K.FuncDecl || other.kind === K.ExportDecl) && countOf(path, other) > 0))) return;
  holder!.b!.kind = K.New;
  holder!.b!.list.length = 0;
  if (count.kind === K.Num && Number.isInteger(count.num)) return;
  all.splice(at + 2, 0, statement("$$mustFill(_0.length, count);", [named(path, s)], s));
  all.splice(at, 0, statement("const count = $$holes(_0);", [count], s));
}

/** What `s` puts everywhere in the list `name` before it looks at it. `blank` is as good as anything else. */
function fillingBy(s: Node, name: string, blank: Node | null): Node | null {
  const call = s.kind === K.Expr && s.a!.kind === K.Call && pathOf(s.a!.a) === name + ".fill" && s.a!.list.length === 1 ? s.a!.list[0] : null;
  if (call !== null) return countOf(name, call) > 0 ? null : (blank ?? ([K.Num, K.Str, K.Null, K.True, K.False].includes(call.kind === K.Unary && call.op === T.Minus ? call.a!.kind : call.kind) ? call : null));
  const i = s.kind === K.For && s.a?.kind === K.Var && s.a!.list.length === 1 ? s.a!.list[0] : null, store = s.d?.kind === K.Block && s.d!.list.length === 1 ? s.d!.list[0].a : (s.d?.a ?? null);
  if (i === null || i.b?.kind !== K.Num || i.b!.num !== 0 || s.b?.op !== T.Lt || s.c?.kind !== K.Update || s.c!.op !== T.Inc || pathOf(s.b!.a) !== pathOf(i.a) || pathOf(s.c!.a) !== pathOf(i.a) || pathOf(s.b!.b) !== name + ".length") return null;
  const isStore = (s.d!.kind === K.Expr || s.d!.list.at(0)?.kind === K.Expr) && store?.kind === K.Assign && store!.op === T.Assign && store!.a!.kind === K.Index && pathOf(store!.a!.a) === name && pathOf(store!.a!.b) === pathOf(i.a);
  return isStore && countOf(name, store!.b!) === 0 && !assigns(pathOf(i.a), s.d!) ? blank : null;
}

function fillingAmong(all: Node[], name: string, blank: Node | null): Node | null {
  const users = all.filter(s => countOf(name, s) > 0), outermost = (n: Node): Node[] => (n.kind === K.Func ? [n] : partsOf(n).flatMap(outermost));
  const only = users.length === 1 ? outermost(users[0]).find(f => countOf(name, f) === countOf(name, users[0])) : undefined;
  if (only !== undefined) return only.has(F.ExprBody | F.Async | F.Star) || only.a === null || only.list.some(p => countOf(name, p) > 0) ? null : fillingAmong(only.a.list, name, blank);
  return users.length === 0 || users.some(s => s.kind === K.FuncDecl) ? null : fillingBy(users[0], name, blank);
}

/** `const a = new Array<number>(n)` shows no hole if the block, or the one function that uses it, begins by filling it. */
function fillAhead(block: Node): void {
  for (const [at, s] of block.list.entries()) {
    for (const d of s.kind === K.Var && s.op === T.Const ? s.list.slice() : []) {
      const name = d.a!.str, item = (d.b?.kind === K.As ? d.b!.a : d.b)?.targs.at(0) ?? (d.c?.kind === K.TArray ? d.c!.a : null);
      if (holesIn(d.b) === null || d.a!.kind !== K.Ident || countOf(name, s) !== 1 || block.list.some((other, i) => (i < at && countOf(name, other) > 0) || other.kind === K.ExportNamed)) continue;
      const text = item?.kind !== K.TRef ? "" : item!.str === "number" ? "0" : item!.str === "boolean" ? "false" : item!.str === "string" ? '""' : "";
      const value = fillingAmong(block.list.slice(at + 1), name, text === "" ? null : statement("(" + text + ");", [], d).a);
      if (value !== null) d.b = statement("_0.fill(_1);", [d.b!, copyOf(value)], d.b!).a;
    }
  }
}

function rename(n: Node, to: (name: Node) => string): void {
  if (n.kind === K.Prop && n.has(F.Shorthand) && n.b!.kind === K.Ident && to(n.b!) !== "") n.flags &= ~F.Shorthand;
  const isKey = (n.kind === K.Prop || n.kind === K.Member) && !n.has(F.Computed);
  if ((n.kind === K.Ident || n.kind === K.Dot) && to(n) !== "") return takeOver(n, named(to(n), n));
  if (n.kind < K.TypeAlias) for (const part of partsOf(n)) if (!isKey || part !== n.a) rename(part, to);
}

/** Outside of classes, where it could mean a namespace */
function saysThis(n: Node): boolean {
  return n.kind === K.This || (n.kind !== K.Class && n.kind !== K.Object && partsOf(n).some(saysThis));
}

function names(n: Node, name: string): boolean {
  let does = n.str === name && n.kind !== K.Dot && n.kind !== K.Str;
  each(n, part => ((does ||= names(part, name)), part));
  return does;
}

function rests(e: Node | null): boolean {
  if (e === null || e.kind === K.Func) return true;
  return e.kind === K.As ? rests(e.a) : e.kind === K.Object ? e.list.every(p => p.kind === K.Prop && !p.has(F.Computed) && rests(p.b)) : isIdle(e, () => false);
}

function setBy(s: Node): Node | null {
  return s.kind === K.Expr && s.a!.kind === K.Assign && s.a!.op === T.Assign ? s.a! : null;
}

/** The parts of a statement that may set something going */
function running(s: Node, shown: Set<string>): Node[] {
  if (s.kind === K.ExportDecl) return running(s.a!, shown);
  if (s.kind === K.Var) return s.list.filter(d => d.a!.kind !== K.Ident || !rests(d.b));
  if (setBy(s)?.a!.kind === K.Ident) return rests(s.a!.b) ? [] : [s.a!.b!];
  if (s.kind !== K.ClassDecl) return [K.FuncDecl, K.Empty, K.TypeAlias, K.Interface].includes(s.kind) || (s.kind >= K.Import && s.kind <= K.ExportAll) ? [] : [s];
  const c = s.a!, parts = [c.a, c.c].filter(part => part !== null && (part.kind !== K.Ident || shown.has(part.str))).map(part => part!);
  for (const m of c.list) parts.push(...m.list, ...(m.has(F.Computed) ? [m.a!] : []), ...(m.kind === K.StaticBlock || (m.has(F.Static) && !rests(m.b)) ? [m.b!] : []));
  return parts.some(saysThis) ? [s] : parts;
}

/** Something runs that may get at a member which is not on the object yet. */
function mayLackMember(space: Node, body: Node[], program: Node): boolean {
  const all: Node[] = [], given: string[][] = [], users = new Map<string, Gc<int[]>>(), needs = new Map<string, int>(), shown = new Set<string>(space.list.map(name => name.str));
  const own = new Set<string>(body.map(s => s.str));
  for (const s of body) declaredNames(s, own);
  let isInside = false;
  const nameOf = (n: Node): string => (n.kind === K.Dot && pathOf(n.a) === space.str ? "." + n.str : n.kind !== K.Ident ? "" : (!isInside ? "" : shown.has(n.str) ? "." : own.has(n.str) ? "%" : "") + n.str);
  const any = (n: Node, test: (name: string) => boolean): boolean => (nameOf(n) !== "" ? test(nameOf(n)) : (n.kind < K.TypeAlias || n.kind <= K.Namespace) && partsOf(n).some(part => any(part, test)));
  for (const outer of program.list) {
    const inner = outer.kind === K.ExportDecl ? outer.a! : outer;
    isInside = outer === space;
    for (const s of outer === space ? body : inner.kind === K.Namespace ? inner.a!.a!.list : [outer]) {
      const names = new Set<string>([isInside ? "" : inner.str, s.str]), at = all.push(s) - 1;
      declaredNames(s.kind === K.ExportDecl || s.kind === K.ExportDefault ? s.a! : (setBy(s)?.a ?? s), names);
      given.push([...names].flatMap(name => (isInside ? ["%" + name, "." + name] : [name])));
      any(setBy(s)?.a!.kind === K.Ident ? s.a!.b! : s, name => (users.get(name)?.push(at) ?? users.set(name, [at])) === null);
    }
  }
  for (let i = all.length - 1; i >= 0; i--) {
    const names = new Set<string>(given[i].filter(name => name.startsWith(".") && !needs.has(name)));
    for (const name of names) {
      needs.set(name, i);
      users.get(name)?.forEach(user => given[user].forEach(each => void (needs.has(each) || names.add(each))));
    }
  }
  return all.some((s, i) => ((isInside = body.includes(s)), running(s, shown).some(part => any(part, name => (needs.get(name) ?? -1) >= i))));
}

function acts(n: Node): boolean {
  return n.kind !== K.Func && ([K.Call, K.New, K.Tagged, K.Assign, K.Update, K.Await, K.Yield].includes(n.kind) || (n.kind === K.Unary && n.op === T.Delete) || partsOf(n).some(acts));
}

function runs(s: Node): boolean {
  if (s.kind !== K.ClassDecl) return acts(s);
  return (s.a!.a !== null && s.a!.a.kind !== K.Ident) || s.a!.list.some(m => m.kind === K.StaticBlock || m.has(F.Computed) || m.a!.str.startsWith(BLOCK) || (m.has(F.Static) && m.b !== null && m.b.kind > K.Str && m.b.kind !== K.Func));
}

/** Before the statement `at`, which gives it its value */
export function mayBeUsedEarly(it: string, at: Node, program: Node): boolean {
  const leading = new Set<string>([it]), leads = (s: Node): boolean => [...leading].some(name => countOf(name, s) > 0), inner = (s: Node): Node => (s.kind === K.ExportDecl ? s.a! : s);
  for (const name of leading) for (const s of program.list) if (countOf(name, s) > 0) declaredNames(inner(s), leading);
  return program.list.slice(0, program.list.indexOf(at)).some(s => runs(inner(s)) && leads(s));
}

/** What a namespace declares becomes the module's. */
function liftNamespace(space: Node, program: Node): Node[] {
  const body = space.a!.a!.list.filter(s => !(s.kind === K.Expr && s.a!.kind === K.Assign && pathOf(s.a!.a).startsWith("%"))), own = new Set<string>(space.list.map(name => name.str));
  for (const s of body) s.kind === K.Var ? declaredNames(s, own) : s.kind === K.FuncDecl ? own.add(s.a!.str) : own;
  const inner = new Set<string>(), isFirst = (s: Node): boolean => s.kind === K.Expr && s.a!.kind === K.Assign && space.list.some(name => name === s.a!.a);
  for (const s of body) for (const part of s.kind === K.FuncDecl ? partsOf(s.a!) : partsOf(s).flatMap(partsOf)) allDeclared(part, inner);
  const types = [...space.targs, ...body].filter(s => s.kind === K.TypeAlias || s.kind === K.Interface), typeNames = types.map(s => s.str);
  const kept = body.filter(s => s.kind === K.ClassDecl || s.kind === K.Enum).map(s => (s.kind === K.Enum ? s.str : s.a!.str));
  const isTaken = (n: Node): boolean => (n.kind === K.Ident && n.str === space.str) || (n.kind === K.Unary && n.op === T.Delete && countOf(space.str, n) > 0) || (n.kind < K.TypeAlias && !(n.kind === K.Dot && n.a!.kind === K.Ident) && partsOf(n).some(isTaken));
  if (program.list.some(s => (s !== space && kept.some(name => names(s, name))) || isTaken(s)) || body.filter(isFirst).length < space.list.length || mayLackMember(space, body, program)) return [space];
  if (body.some(s => s.kind >= K.Import && s.kind !== K.Enum && !types.includes(s)) || saysThis(program) || [...own].some(name => inner.has(name)) || program.list.filter(s => s.str === space.str || s.a?.str === space.str).length > 1) return [space];
  for (const s of body.filter(isFirst)) become(s, "let _0 = _1;", [s.a!.a!, s.a!.b!]);
  for (const s of body) rename(s, n => (n.kind === K.Ident && own.has(n.str) ? "%" + space.str + "." + n.str : ""));
  for (const s of body) if (s.kind === K.FuncDecl) s.a!.str = "%" + space.str + "." + s.a!.str;
  for (const s of [...program.list, ...body]) rename(s, n => (n.kind === K.Dot && n.a!.kind === K.Ident && n.a!.str === space.str && own.has(n.str) ? "%" + space.str + "." + n.str : ""));
  for (const s of body) if (s.kind === K.Enum) s.raw = "";
  const shorten = (n: Node): Node => {
    if (n.kind === K.TRef && kept.some(name => n.str === space.str + "." + name || n.str.startsWith(space.str + "." + name + "."))) n.str = n.str.slice(space.str.length + 1);
    each(n, shorten);
    return n;
  };
  for (const s of kept.length === 0 ? [] : [...program.list, ...types]) shorten(s), rename(s, n => (n.kind === K.Dot && pathOf(n.a) === space.str && kept.includes(n.str) ? n.str : ""));
  const qualify = (n: Node): Node => {
    if (n.kind === K.TRef && typeNames.includes(n.str)) n.str = space.str + "." + n.str;
    each(n, qualify);
    return n;
  };
  for (const s of types) s.str = space.str + "." + s.str;
  const all = [...types.filter(s => !body.includes(s)), ...body];
  all.forEach(s => void qualify(s));
  return types.length === 0 ? all : [filled(parseModule(`type ${space.str} = never;`, true).list[0], [], space), ...all];
}

/** By the constructor, before anything can see the object */
export function isSetAtOnce(c: Node, name: string): boolean {
  const shows = (n: Node | null): boolean => n !== null && pathOf(n) !== "this.constructor" && (n.kind === K.This || n.kind === K.Super || partsOf(n).some(shows));
  const body = c.list.find(m => m.has(F.Ctor))?.b?.a?.list ?? [], first = body.findIndex(s => s.kind === K.Expr && s.a!.kind === K.Call && s.a!.a!.kind === K.Super);
  if (first < 0 || c.list.some(m => m.kind === K.Member && !m.has(F.Method | F.Getter | F.Setter | F.Static | F.Ctor) && shows(m.b))) return false;
  for (const s of body.slice(first + 1)) {
    const set = s.kind === K.Expr && s.a!.kind === K.Assign && s.a!.op === T.Assign && s.a!.a!.kind === K.Dot && s.a!.a!.a!.kind === K.This ? s.a! : null;
    if (set === null || shows(set.b) || c.list.some(m => m.has(F.Setter) && m.a!.str === set.a!.str)) return false;
    if (set.a!.str === name) return true;
  }
  return false;
}

function privateNames(c: Node): string[] {
  return c.list.filter(m => m.kind === K.Member && !m.has(F.Computed) && m.a!.str.startsWith("#")).map(m => m.a!.str);
}

/** Whether something can get at an instance before it has its fields */
export function showsItself(c: Node, classes: Node[]): boolean {
  const isPlain = (target: Node): boolean => target.kind === K.Dot && target.a!.kind === K.This && !classes.some(other => other.list.some(m => m.has(F.Setter) && m.a!.str === target.str));
  const shows = (n: Node): boolean => (n.kind === K.Assign && n.op === T.Assign && isPlain(n.a!) ? shows(n.b!) : n.kind === K.This || (n.kind === K.Dot && n.a!.kind === K.Super) || partsOf(n).some(shows));
  return c.list.some(m => m.kind === K.Member && m.b !== null && !m.has(F.Static | F.Getter | F.Setter) && (m.has(F.Ctor) || !m.has(F.Method)) && shows(m.b));
}

/** `#x in o` */
function testBrands(n: Node, c: Node, classes: Node[]): void {
  for (const part of partsOf(n)) if (part.kind !== K.Class) testBrands(part, c, classes);
  if (n.kind !== K.Binary || n.a!.kind !== K.PrivateName || c.str === "" || c.list.some(m => m.a?.str === n.a!.str && m.has(F.Static)) || !privateNames(c).includes(n.a!.str)) return;
  const inner = new Set<string>(), fields = new Node(K.Class, c.pos);
  for (const m of c.list) allDeclared(m, inner);
  fields.list.push(...c.list.filter(m => !m.has(F.Ctor)));
  let isEarly = showsItself(fields, classes) || inner.has(c.str);
  for (let at = c, depth = 0; at.a !== null && !isEarly; depth++) {
    const above = classes.filter(other => other.str === pathOf(at.a));
    isEarly = above.length !== 1 || depth > 50 || showsItself(above[0], classes);
    if (!isEarly) at = above[0];
  }
  if (isEarly) return;
  [n.a, n.b, n.op] = [n.b, named(c.str, n), T.Instanceof];
  n.flags |= F.Private;
}

/** A class and the one that it extends can each have their `#x`. */
export function keepApart(program: Node, isUntyped: boolean): void {
  const classes: Node[] = [];
  const find = (n: Node): void => {
    if (n.kind === K.Class) classes.push(n);
    partsOf(n).forEach(find);
  };
  const rename = (n: Node, name: string, c: Node): void => {
    if (n.kind === K.Class && n !== c && privateNames(n).includes(name)) return n.a === null ? undefined : rename(n.a, name, c);
    if (n.str === name && n.kind !== K.Str && n.kind !== K.Quasi) n.str += "#" + c.pos;
    for (const part of partsOf(n)) if (n !== c || part !== c.a) rename(part, name, c);
  };
  find(program);
  for (const c of isUntyped ? [] : classes.slice()) testBrands(c, c, classes);
  for (const c of classes.filter(it => it.a !== null).toReversed()) {
    const isKnown = classes.some(other => other.str === pathOf(c.a));
    for (const name of new Set<string>(privateNames(c))) if (!isKnown || classes.some(other => other !== c && privateNames(other).includes(name))) rename(c, name, c);
  }
}

const TYPED = [...SIZES.keys()];
const ERRORS = "EvalError RangeError ReferenceError SyntaxError TypeError URIError".split(" ");
export const MAKERS = [...TYPED, ...ERRORS, "Error", "Array", "Map", "Set", "WeakMap", "WeakSet", "Date"];

/** What stands for these where they are values */
export function makersOf(isUsed: (name: string) => boolean): string {
  const size = (name: string): int => SIZES.get(name)!;
  const one = (name: string): string => (TYPED.includes(name) ? `class Own${name} extends OwnTypedArray { static readonly BYTES_PER_ELEMENT = ${size(name)}; }` : `class Own${name} ${ERRORS.includes(name) ? "extends OwnError" : ""} {}`);
  return "class OwnTypedArray {} class OwnError {}" + MAKERS.filter(name => name !== "Error" && isUsed(name)).map(one).join("");
}

/** On such a name */
export const IS_MAKER = F.Ctor;

export function markMakers(n: Node, declared: Set<string>, words: Set<string>): void {
  const isAsked = (part: Node): boolean => (part === n.a ? [K.New, K.Dot, K.Call, K.Class, K.Member].includes(n.kind) || (n.kind === K.Prop && !n.has(F.Computed)) || (n.kind === K.Unary && n.op === T.Typeof) : part === n.b && n.kind === K.Binary && n.op === T.Instanceof);
  const made = n.kind === K.New ? n.a! : null, maker = made?.kind === K.As ? (made!.a!.kind === K.As ? made!.a!.a : made!.a) : made;
  if (maker?.kind === K.Dot && maker!.str === "constructor" && maker!.a!.kind !== K.This) words.add("%makers");
  for (const part of n.kind >= K.TypeAlias && n.kind !== K.Namespace ? [] : partsOf(n)) {
    if (part.kind === K.Ident && MAKERS.includes(part.str) && !declared.has(part.str) && !isAsked(part)) (part.flags |= IS_MAKER), words.add("%makers");
    markMakers(part, declared, words);
  }
}

/** `WAS_VAR` on the declaration of a function: it was an expression. */
export const BLOCK = "#block", AS_VALUE = "%value", WAS_VAR = F.Static, WAS_APPLIED = F.Static, WAS_ASSIGNED = F.Async;

/** It is called where the static fields are set. */
function asMethod(block: Node): void {
  block.kind = K.Member;
  block.flags = F.Static | F.Method;
  block.a = named(BLOCK + block.pos, block);
  block.b!.b = new Node(K.TRef, block.pos);
  block.b!.b!.str = "void";
}

/** Or asked for its type, which TypeScript allows before it has a value */
function isKept(name: string, scope: Node): boolean {
  return partsOf(scope).some(part => (part.kind === K.Func ? countOf(name, part) > 0 : (part.kind === K.Unary && part.op === T.Typeof && pathOf(part.a) === name) || isKept(name, part)));
}

function orNothing(written: Node): Node {
  const type = new Node(K.TUnion, written.pos), nothing = new Node(K.TRef, written.pos);
  nothing.str = "undefined";
  type.list.push(written, nothing);
  return type;
}

/** `null!`, `undefined as any` and the like */
function placeholder(n: Node | null): Node | null {
  const inner = n?.kind === K.NonNull || (n?.kind === K.As && n!.b !== null) ? n!.a! : null;
  return inner === null || inner.kind === K.Null || (inner.kind === K.Ident && inner.str === "undefined") ? inner : placeholder(inner);
}

/** What begins with one can hold it. */
function admitPlaceholder(d: Node): void {
  const first = placeholder(d.b), written = d.c ?? (d.b?.kind === K.As ? d.b!.b : null);
  if (first === null || written === null) return;
  d.c = orNothing(written);
  if (first.kind === K.Null) d.c.list[1].str = "null";
  d.b = first;
}

function beginUnset(d: Node): void {
  d.c = orNothing(d.c!);
  d.b = named("undefined", d);
}

/** What follows `using` is tried. */
function disposeAtEnd(block: Node): void {
  const at = block.list.findIndex(s => s.kind === K.Var && s.op === T.Using);
  if (at < 0) return;
  const s = block.list[at], rest = new Node(K.Block, s.pos), later = block.list.slice(at + 1);
  const names = new Set<string>();
  for (const each of [...s.list.slice(1), ...later]) if (each.kind >= K.Var) declaredNames(each, names);
  if ([...block.list.slice(0, at), s.list[0]].some(before => [...names].some(name => countOf(name, before) > 0))) return;
  if (s.list.length > 1) {
    rest.list.push(copyOf(s));
    rest.list[0].list.shift();
    rest.list[0].pos = s.list[1].pos;
    s.list.length = 1;
  }
  rest.list.push(...later);
  rest.end = block.end;
  const dispose = s.has(F.Async) ? "await $$disposed(_1, how);" : "$$dispose(_1, how);";
  const tried = statement("{ const how = $$disposer(_2, " + s.has(F.Async) + "); let failed = false, first: unknown = void 0; try { _0; } catch (e) { failed = true; first = e; throw e; } finally { try { " + dispose + " } catch (e) { if (failed) throw $$suppressed(e, first); throw e; } } }", [rest, named(s.list[0].a!.str, s.list[0]), named(s.list[0].a!.str, s.list[0])], s.list[0]);
  s.op = T.Const;
  s.flags &= ~F.Async;
  block.list.length = at + 1;
  block.list.push(tried);
}

/** From `using` on, a module is a block, if nothing before looks there. */
function blockFromUsing(program: Node): void {
  const at = program.list.findIndex(s => s.kind === K.Var && s.op === T.Using), stays = (s: Node): boolean => [K.Import, K.TypeAlias, K.Interface].includes(s.kind);
  if (at < 0) return;
  const later = program.list.slice(at), block = new Node(K.Block, later[0].pos), names = new Set<string>();
  block.list.push(...later.filter(s => !stays(s)));
  block.end = program.end;
  for (const s of block.list) if (s.kind >= K.Var) declaredNames(s, names);
  if (block.list.some(s => s.kind === K.ClassDecl || s.kind > K.Import) || program.list.slice(0, at).some(before => [...names].some(name => countOf(name, before) > 0))) return;
  program.list.length = at;
  program.list.push(...later.filter(stays), block);
}

/** What is taken apart at once shows no holes. */
function fillGaps(n: Node | null): void {
  if (n?.kind === K.Array) for (const e of n!.list) if (e.kind === K.Omitted) becomeValue(e, "void 0", []);
  if (n?.kind === K.Logical || n?.kind === K.Cond || n?.kind === K.As || n?.kind === K.NonNull) [n!.kind === K.Cond ? null : n!.a, n!.kind === K.As ? null : n!.b, n!.c].forEach(fillGaps);
}

/** `new Array(n)` is told what it is called. */
function nameLists(n: Node, name: string): void {
  if (n.kind === K.New && pathOf(n.a) === "Array") n.raw = name;
  if (n.kind < K.Program) for (const part of partsOf(n)) nameLists(part, name);
}

function visit(n: Node, scope: Node, body: Node, isInLoop: boolean, isAsync: boolean): void {
  if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return;
  if (n.kind === K.StaticBlock && scope.kind === K.Program) asMethod(n);
  if (n.kind === K.Func) return partsOf(n).forEach(part => visit(part, n, n, false, n.has(F.Async)));
  if (n.kind === K.Expr && n.a!.kind === K.Yield && n.a!.has(F.Star)) isAsync ? delegateLater(n) : delegateAll(n);
  if ([K.Decl, K.Param, K.AssignPat].includes(n.kind) && n.a?.kind === K.ArrayPat) fillGaps(n.b);
  if (n.kind === K.Expr && n.a!.kind === K.Assign && n.a!.a!.kind === K.ArrayPat) fillGaps(n.a!.b);
  if ([K.Decl, K.Assign, K.Member, K.Prop].includes(n.kind) && n.b !== null && n.a !== null) nameLists(n.b, n.a.str);
  if (n.kind === K.Return && n.a !== null && body.str !== "") nameLists(n.a, body.str);
  if (n.kind === K.ObjectPat) for (const p of n.list) if (p.kind === K.Prop && p.a!.kind === K.Num) p.flags |= F.Computed;
  if (n.kind === K.Block) disposeAtEnd(n);
  for (const s of n.kind === K.Block || n.kind === K.Case ? n.list : []) {
    for (const d of s.kind === K.Var ? s.list : []) if (d.c?.kind === K.TRef && d.c!.str === "never" && d.b?.kind === K.Ident && !n.list.some(other => other.kind === K.Return && other.a?.str === d.a!.str)) d.c = null;
  }
  if (n.kind === K.Decl && n.b !== null && n.c?.kind === K.TRef && n.c!.str === "never") n.b = statement("$$unreached(_0);", [n.b], n.b).a!;
  if (n.kind === K.Block || n.kind === K.Program) for (let i = 0; i + 1 < n.list.length; i++) fillInOrder(n.list, i);
  if (n.kind === K.Block || n.kind === K.Program) fillAhead(n);
  delegate(n, isAsync);
  if (n.kind === K.Yield && n.has(F.Star) && n.a !== null) delegateInside(n, isAsync);
  if (n.kind === K.Labeled && n.a!.kind === K.ForOf && n.a!.has(F.Async)) forAwait(n.a!, n);
  else if (n.kind === K.ForOf && n.has(F.Async)) forAwait(n, n);
  if (n.kind === K.Var && n.op === T.Var && !n.has(F.Moved) && isLocal(n, scope, body, isInLoop)) (n.op = T.Let), (n.flags |= WAS_VAR);
  if (n.kind === K.Var && n.op === T.Let) n.list.forEach(admitPlaceholder);
  if (n.kind === K.Member && !n.has(F.Method | F.Getter | F.Setter)) admitPlaceholder(n);
  const isAlone = (d: Node): boolean => !scope.list.some(s => s.kind === K.Var && s.list.some(other => other !== d && other.a!.str === d.a!.str));
  if (n.kind === K.Var && n.op === T.Let) for (const d of n.list) if (d.b === null && d.c !== null && isAlone(d) && (isKept(d.a!.str, scope) || d.c.kind === K.TLit || d.c.str === "null")) beginUnset(d);
  const isLoop = n.kind === K.For || n.kind === K.ForIn || n.kind === K.ForOf, repeats = isLoop || n.kind === K.While || n.kind === K.DoWhile;
  for (const part of partsOf(n)) visit(part, isLoop || n.kind === K.Block ? n : scope, body, isInLoop || repeats, isAsync);
}

/** What `var` declares is there from the start of the function. `types`: by the places of the names */
export function hoistVars(f: Node, types: Map<i32, Node>): void {
  if (f.kind >= K.TypeAlias && f.kind !== K.Namespace) return;
  for (const part of partsOf(f)) hoistVars(part, types);
  const body = f.kind === K.Program ? f : f.kind === K.Func && !f.has(F.ExprBody) ? f.a : null, found = new Map<string, Node>(), there = new Set<string>();
  if (body === null) return;
  const note = (n: Node): void => {
    for (const d of n.list) if (d.c !== null && d.a!.kind === K.Ident) types.set(d.a!.pos, d.c);
    for (const it of namesOfVar(n)) if (!found.has(it.str)) found.set(it.str, it);
  };
  const assigned = (n: Node): Node => {
    const all = new Node(K.Seq, n.pos);
    note(n);
    all.end = n.end;
    for (const d of n.list) if (d.b !== null) all.list.push(statement(d.c === null || d.a!.kind === K.Ident ? "(_0 = _1);" : "(_0 = _1 as _2);", [d.a!, d.b, d.c ?? d], d).a!);
    if (all.list.length === 0) all.list.push(statement("void 0;", [], n).a!);
    return all.list.length === 1 ? all.list[0] : all;
  };
  for (const p of f.kind === K.Func ? f.list : []) declaredNames(p, there);
  const keeps = (n: Node): boolean => n.kind === K.Func || partsOf(n).some(keeps), areApart = f.kind === K.Func && f.list.some(keeps);
  const isVar = (n: Node | null): boolean => n !== null && namesOfVar(n).length > 0 && namesOfVar(n).every(it => types.has(it.pos) && !(areApart && there.has(it.str)));
  const visit = (n: Node): Node => {
    if (n.kind === K.Func || n.kind === K.Class || n.kind === K.ExportDecl || n.kind >= K.TypeAlias) return n;
    if (n.kind === K.For && isVar(n.a)) n.a = assigned(n.a!);
    if ((n.kind === K.ForIn || n.kind === K.ForOf) && isVar(n.a)) note(n.a!), (n.a = n.a!.list[0].a);
    if (!isVar(n)) return each(n, visit), n;
    const made = new Node(K.Expr, n.pos);
    [made.a, made.end] = [assigned(n), n.end];
    return made;
  };
  each(body, visit);
  const at = body.list.findIndex(s => s.kind !== K.Import && !(s.kind === K.Expr && s.a!.kind === K.Str));
  for (const [name, it] of found) {
    if (there.has(name)) continue;
    const s = statement("let _0;", [named(name, it)], it);
    s.list[0].c = types.get(it.pos)!;
    if (isKept(name, body)) beginUnset(s.list[0]);
    body.list.splice(at, 0, s);
  }
}

/** The strings are made once. */
function callTags(n: Node, isRawKnown: boolean, into: Node[]): void {
  if (n.kind >= K.TypeAlias) return;
  for (const part of partsOf(n)) callTags(part, isRawKnown, into);
  if (n.kind !== K.Tagged || (isRawKnown && pathOf(n.a) === "String.raw")) return;
  const parts = n.b!.list.slice(), listOf = (isRaw: boolean): Node => {
    const list = new Node(K.Array, n.pos);
    for (const part of parts.filter(it => it.kind === K.Quasi)) {
      list.list.push(new Node(K.Str, part.pos));
      list.list.at(-1)!.str = isRaw ? part.raw : part.str;
      if (!isRaw && part.has(F.Invalid)) becomeValue(list.list.at(-1)!, "void 0", []);
    }
    return list;
  };
  into.push(statement("const strings = $$strings(_0, _1);", [listOf(false), listOf(true)], n.b!));
  if (parts.some(it => it.kind === K.Quasi && it.has(F.Invalid))) into.at(-1)!.flags |= F.Invalid;
  n.list.push(named("%strings" + n.b!.pos, n), ...parts.filter(it => it.kind !== K.Quasi));
  n.kind = K.Call;
  n.b = null;
}

function awaits(n: Node): boolean {
  return n.kind === K.Await || (n.kind !== K.Func && n.kind < K.TypeAlias && partsOf(n).some(awaits));
}

export const REST = "%rest";

/** From the first `await` on, the module is the body of a function, whose promise the loader waits for. `ask` is told what needs a type. */
export function waitInside(program: Node, ask: (name: Node) => void): void {
  const first = program.list.findIndex(awaits), inner = (s: Node): Node => (s.kind === K.ExportDecl ? s.a! : s);
  if (first < 0) return;
  const stays = (s: Node): boolean => s.kind >= K.Import || (s.kind === K.ClassDecl && !runs(s));
  const moved = new Set<Node>(program.list.slice(first).filter(s => !stays(inner(s)) && inner(s).kind !== K.FuncDecl)), names = new Set<string>();
  const isUsedOutside = (name: string): boolean => program.list.some(s => !moved.has(s) && (countOf(name, s) > (s.kind === K.FuncDecl && s.a!.str === name ? countOf(name, s) : 0) || s.list.some(e => e.kind === K.ExportSpec && e.str === name)));
  for (let before = -1; before < moved.size; ) {
    before = moved.size;
    for (const s of moved) if (inner(s).kind === K.Var) declaredNames(inner(s), names);
    for (const s of program.list) {
      if (s.kind !== K.FuncDecl || moved.has(s) || ![...names].some(name => countOf(name, s) > 0) || isUsedOutside(s.a!.str)) continue;
      moved.add(s);
    }
  }
  const body: Node[] = [], early: Node[] = [];
  for (const s of program.list.filter(each => moved.has(each))) {
    const v = inner(s), d = v.kind === K.Var && v.list.length === 1 && v.list[0].a!.kind === K.Ident ? v.list[0] : null;
    if (d === null || (v === s && !isUsedOutside(d.a!.str))) {
      body.push(s);
    } else if (d.c === null) {
      return ask(d.a!);
    } else {
      const type = orNothing(d.c);
      if (d.b !== null) body.push(statement("(_0 = _1);", [copyOf(d.a!), d.b], s));
      d.b = null;
      d.c = type;
      v.op = T.Let;
      early.push(s);
    }
  }
  const kept = program.list.filter(s => !moved.has(s)), at = program.list[first], made = parseModule("async function f(): Promise<void> {} export const it = f();", true).list.map(s => filled(s, [], at));
  made[0].a!.str = made[1].a!.list[0].b!.a!.str;
  made[0].a!.a!.list.push(...body);
  made[0].a!.a!.flags |= IS_OUTERMOST;
  made[0].end = made[0].a!.end = made[0].a!.a!.end = program.end;
  made[1].a!.list[0].a!.str = REST;
  program.list.length = 0;
  program.list.push(...early, ...kept, ...made);
}

/** The function is called by its name, so that it needs no type. */
function withoutPromisify(program: Node, declared: Set<string>): void {
  const specs = program.list.filter(s => s.kind === K.Import && s.str.replace("node:", "") === "util").flatMap(s => s.list.slice());
  const paths = specs.map(spec => (spec.str === "promisify" ? spec.raw : spec.str === "*" || spec.str === "default" ? spec.raw + ".promisify" : ""));
  const changes = (n: Node, name: string): boolean => ((n.kind === K.Assign || n.kind === K.Update) && countOf(name, n.a!) > 0) || partsOf(n).some(part => changes(part, name));
  const backwards = specs.map(spec => (spec.str === "callbackify" ? spec.raw : spec.str === "*" || spec.str === "default" ? spec.raw + ".callbackify" : ""));
  const declares = (name: string): boolean => program.list.some(s => (s.kind === K.FuncDecl && s.a!.str === name && !changes(program, name)) || (s.kind === K.Import && s.list.some(spec => spec.raw === name)));
  const namesInfo = (n: Node): boolean => (n.kind === K.Prop || n.kind === K.Assign ? n.a?.str === "info" : false) || partsOf(n).some(namesInfo);
  const isAnswered = (n: Node, name: string): boolean => n.kind === K.Call && !n.has(F.Optional) && n.a!.kind === K.Ident && n.a!.str === name && (n.list.at(-1)?.kind === K.Func || pathOf(n.list.at(-1)) !== "") && !n.list.some(a => a.kind === K.Spread);
  const answers = (n: Node, name: string): int => (isAnswered(n, name) ? 1 : 0) + partsOf(n).reduce<int>((sum, part) => sum + answers(part, name), 0);
  const isToldOf = (n: Node, name: string): boolean => ((n.kind === K.ExportSpec || n.kind === K.TTypeof) && n.str === name) || [...partsOf(n), ...n.targs].some(part => isToldOf(part, name));
  const turned = new Set<string>();
  const find = (n: Node): void => {
    partsOf(n.kind === K.ExportDecl ? n.a! : n).forEach(find);
    for (const d of n.kind === K.Var && n.op === T.Const ? n.list.slice() : []) {
      if (d.a!.kind !== K.Ident || d.c !== null || d.b?.kind !== K.Call || d.b!.list.length !== 1 || pathOf(d.b!.a) === "" || !backwards.includes(pathOf(d.b!.a))) continue;
      const f = d.b!.list[0];
      if (!(f.kind === K.Ident ? declares(f.str) : f.kind === K.Func) || countOf(d.a!.str, program) !== 1 + answers(program, d.a!.str) || isToldOf(program, d.a!.str)) continue;
      turned.add(d.a!.str);
      d.b = f;
    }
  };
  const walk = (n: Node): void => {
    partsOf(n).forEach(walk);
    if (n.kind === K.Call && turned.has(n.a!.str) && isAnswered(n, n.a!.str)) {
      const done = n.list.pop()!;
      return becomeValue(n, "$$calledBack(_0, _1)", [copyOf(n), done]);
    }
    const isCalledBack = n.kind === K.Call && n.a!.kind === K.Call && pathOf(n.a!.a) !== "" && backwards.includes(pathOf(n.a!.a)) && n.a!.list.length === 1;
    if (isCalledBack && n.list.at(-1)?.kind === K.Func && !n.list.some(a => a.kind === K.Spread) && (n.a!.list[0].kind === K.Ident ? declares(n.a!.list[0].str) : n.a!.list[0].kind === K.Func && n.a!.list[0].has(F.Arrow))) {
      const done = n.list.pop()!, call = copyOf(n);
      call.a = n.a!.list[0];
      return becomeValue(n, "$$calledBack(_0, _1)", [call, done]);
    }
    const made = n.kind === K.Call && n.a!.kind === K.Dot && n.list.length > 0 && (n.a!.str === "call" || (n.a!.str === "bind" && n.list.length === 1)) ? n.a!.a! : null, method = made?.kind === K.Call && made!.list.length === 1 ? made!.list[0] : null;
    if (method?.kind === K.Dot && pathOf(made!.a) !== "" && paths.includes(pathOf(made!.a)) && pathOf(n.list[0]) !== "" && pathOf(method) === pathOf(n.list[0]) + "." + method!.str && !changes(program, pathOf(method).split(".")[0])) {
      const promised = "(...args) => $$promised(done => _0(...args, done))";
      if (n.a!.str === "bind") return becomeValue(n, promised, [method!]);
      becomeValue(made!, promised, [method!]);
      n.a = made;
      return void n.list.shift();
    }
    if (n.kind !== K.Call || n.list.length !== 1 || pathOf(n.a) === "" || !paths.includes(pathOf(n.a)) || changes(program, pathOf(n.list[0]))) return;
    const f = n.list[0].kind === K.As ? n.list[0].a! : n.list[0], path = pathOf(f), isGlobal = !declared.has(path);
    const source = program.list.find(s => s.kind === K.Import && s.list.some(spec => spec.raw === path.split(".")[0])), member = path.includes(".") ? f.str : source?.list.find(spec => spec.raw === path)!.str;
    const givesBytes = (source?.str.includes("zlib") === true && !namesInfo(program)) || (source?.str.includes("crypto") === true && ["pbkdf2", "scrypt", "randomBytes"].includes(member!));
    if (givesBytes) return becomeValue(n, "(...args) => $$promisedBytes(done => _0(...args, done))", [f]);
    const ofFiles = program.list.find(s => s.kind === K.Import && s.str.replace("node:", "") === "fs")?.list.find(spec => spec.raw === path.split(".")[0]), name = ofFiles === undefined ? "" : path.includes(".") ? f.str : ofFiles.str;
    const ofChildren = program.list.find(s => s.kind === K.Import && s.str.replace("node:", "") === "child_process")?.list.find(spec => spec.raw === path.split(".")[0]);
    if (path.endsWith("generateKeyPair")) becomeValue(n, '(...args) => $$promisedPair(done => _0(...args, done), "publicKey", "privateKey")', [f]);
    else if (ofChildren !== undefined && (path.includes(".") ? f.str : ofChildren.str).startsWith("exec")) becomeValue(n, "(...args) => $$promisedOutput(done => _0(...args, done))", [f]);
    else if (name === "exists") becomeValue(n, "(...args) => $$promisedAnswer(done => _0(...args, done))", [f]);
    else if (["read", "readv", "write", "writev"].includes(name)) becomeValue(n, `(...args) => $$promisedPair(done => _0(...args, done), "bytes${name[0] === "r" ? "Read" : "Written"}", "buffer${name.endsWith("v") ? "s" : ""}")`, [f]);
    else if (path === "setTimeout" && isGlobal) becomeValue(n, "(delay?: number, value?) => $$after(delay, value)", []);
    else if (path === "setImmediate" && isGlobal) becomeValue(n, "(value?) => $$soon(value)", []);
    else if (f.kind === K.Call && f.a!.str === "bind" && f.list.length === 1 && pathOf(f.list[0]) !== "" && pathOf(f.a!.a) === pathOf(f.list[0]) + "." + f.a!.a!.str) becomeValue(n, "(...args) => $$promised(done => _0(...args, done))", [f.a!.a!]);
    else if (f.kind === K.Func || f.kind === K.Ident || program.list.some(s => s.kind === K.Import && s.list.some(spec => path.startsWith(spec.raw + ".")))) becomeValue(n, "(...args) => $$promised(done => _0(...args, done))", [f]);
  };
  const calls = (s: Node): Node[] => (s.kind === K.Var && s.list.length > 1 ? s.list.filter(d => d.b?.kind === K.Call) : []), before = new Set<Node>(program.list.flatMap(calls));
  if (specs.length > 0) find(program), walk(program);
  for (const s of program.list.filter(it => it.kind === K.Var && it.list.some(d => before.has(d) && d.b!.kind === K.Func))) {
    const alone = (d: Node): Node => {
      const made = copyOf(s);
      made.list.splice(0, made.list.length, d);
      made.pos = d.pos;
      made.end = d.end;
      return made;
    };
    const at = program.list.indexOf(s);
    program.list.splice(at, 1);
    for (const d of s.list.toReversed()) program.list.splice(at, 0, alone(d));
  }
  for (const s of program.list.filter(it => it.kind === K.Import && it.list.length > 1)) {
    for (const name of ["promisify", "callbackify"]) {
      const at = s.list.findIndex(spec => spec.str === name && specs.includes(spec) && countOf(spec.raw, program) === 0);
      if (at >= 0) s.list.splice(at, 1);
    }
  }
}

/** Bun leaves it out where the value is not used, even if a name in it has no value yet. */
function isIdle(e: Node, isBound: (name: string) => boolean): boolean {
  const all = (parts: Node[]): boolean => parts.every(part => isIdle(part, isBound)), isText = (part: Node): boolean => part.kind === K.Str || (part.kind === K.Unary && part.op === T.Typeof);
  if (e.kind === K.Ident) return ["undefined", "NaN", "Infinity"].includes(e.str) || isBound(e.str);
  if (e.kind === K.As || e.kind === K.NonNull) return isIdle(e.a!, isBound);
  if (e.kind === K.Unary) return (e.op === T.Void || e.op === T.Bang || e.op === T.Typeof) && isIdle(e.a!, isBound);
  if (e.kind === K.Binary) return (e.op === T.EqEqEq || e.op === T.NotEqEq || ((e.op === T.EqEq || e.op === T.NotEq) && isText(e.a!) && isText(e.b!))) && all([e.a!, e.b!]);
  if (e.kind === K.Logical || e.kind === K.Cond || e.kind === K.Seq || e.kind === K.Array) return all(partsOf(e));
  if (e.kind === K.Object) return e.list.every(p => p.kind === K.Prop && !p.has(F.Computed) && p.b !== null && isIdle(p.b, isBound));
  return [K.Num, K.Str, K.Null, K.True, K.False, K.Omitted, K.This].includes(e.kind);
}

function boundIn(around: Node[]): Gc<Set<string>> {
  const names: Gc<Set<string>> = new Set<string>();
  const hoist = (n: Node): void => {
    for (const name of namesOfVar(n)) names.add(name.str);
    if (n.kind !== K.Func && n.kind !== K.Class) partsOf(n).forEach(hoist);
  };
  const declare = (s: Node): void => {
    const d = s.kind === K.ExportDecl || s.kind === K.ExportDefault ? s.a! : s;
    if (d.kind === K.Import) for (const spec of d.list) names.add(spec.raw);
    else if (d.kind === K.Enum || d.kind === K.Namespace) names.add(d.str);
    else if (d.kind >= K.Param && !d.has(F.Declare)) declaredNames(d, names);
  };
  for (const [i, n] of around.entries()) {
    if ((n.kind === K.Func && !n.has(F.Method)) || n.kind === K.Class) names.add(n.str);
    if (n.kind === K.Program || n.kind === K.Func) partsOf(n).forEach(hoist);
    if (n.kind === K.Program || n.kind === K.Func || n.kind === K.Block) n.list.forEach(declare);
    if (n.kind === K.Switch && around.at(i + 1)?.kind === K.Case) for (const each of n.list) each.list.forEach(declare);
    if ((n.kind === K.For || n.kind === K.ForIn || n.kind === K.ForOf) && n.a?.kind === K.Var) declare(n.a!);
    if (n.kind === K.Try && n.b !== null && around.at(i + 1) === n.c) declaredNames(n.b, names);
  }
  return names;
}

function withoutIdle(n: Node, declared: Set<string>, around: Node[]): void {
  if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return;
  around.push(n);
  for (const part of partsOf(n)) withoutIdle(part, declared, around);
  const goes = (e: Node): boolean => isIdle(e, name => declared.has(name)) && isIdle(e, name => boundIn(around).has(name));
  const isEmpty = (s: Node | null): boolean => s === null || s.kind === K.Empty || (s.kind === K.Block && s.list.every(isEmpty));
  if (((n.kind === K.If && isEmpty(n.b) && isEmpty(n.c)) || (n.kind === K.Expr && n.a!.kind !== K.Str)) && goes(n.a!)) [n.kind, n.a, n.b, n.c] = [K.Empty, null, null, null];
  if (n.kind === K.Unary && n.op === T.Void && n.a!.kind !== K.Num && goes(n.a!)) becomeValue(n.a!, "0", []);
  for (const e of n.kind === K.Seq ? n.list.slice(0, -1) : []) if (e.kind !== K.Num && goes(e)) becomeValue(e, "0", []);
  around.pop();
}

const BUILT_IN = new Set<string>("length size index input groups indices message name stack cause errors code description source flags global ignoreCase multiline sticky unicode lastIndex buffer byteLength byteOffset prototype constructor __proto__ raw done value".split(" "));
const ALWAYS_THERE = "Math JSON Object Array Number String Boolean Date Promise Reflect Symbol BigInt Intl console Map Set RegExp Error globalThis".split(" ");

/** `x["name"]`, `Math!.floor`, `f(...[a, b])` */
export function withoutDetours(program: Node, isTable: (n: Node) => boolean): void {
  const declared = new Set<string>(), members = new Set<string>();
  const note = (n: Node): Node => {
    if ([K.Prop, K.Member, K.TMember].includes(n.kind) || (n.kind === K.Param && n.has(F.ParamProp))) members.add(n.a?.str ?? "");
    if (n.kind === K.EnumMember) members.add(n.str);
    each(n, note);
    return n;
  };
  const isName = (s: string): boolean => s !== "" && !(s[0] <= "9") && !isTaken(s) && [...s].every(c => c === "_" || (c >= "0" && c <= "9") || (c >= "a" && c <= "z") || (c >= "A" && c <= "Z"));
  const isThere = (n: Node): boolean => n.kind === K.Ident && ALWAYS_THERE.includes(n.str) && !declared.has(n.str), sure = (n: Node): Node => (n.kind === K.NonNull ? sure(n.a!) : n);
  const constant = (e: Node): Node => {
    const made = new Node(K.As, e.pos);
    [made.a, made.end] = [e, e.end];
    return e.kind === K.Object || e.kind === K.Array ? made : e;
  };
  const spelled = (e: Node): Node[] => {
    const isConst = e.kind === K.Spread && e.a!.kind === K.As && e.a!.b === null, list = e.kind !== K.Spread ? null : isConst ? e.a!.a : e.a;
    return list?.kind !== K.Array || list!.list.some(item => item.kind === K.Omitted) ? [e] : list!.list.map(item => (isConst ? constant(item) : item));
  };
  const visit = (n: Node, isCalled: boolean): void => {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return;
    const calls = n.kind === K.Call || n.kind === K.New || n.kind === K.Tagged || (n.kind === K.Dot && ["call", "apply", "bind"].includes(n.str)) || (isCalled && n.kind === K.NonNull);
    for (const part of partsOf(n)) visit(part, calls && part === n.a);
    if ((n.kind === K.Dot || n.kind === K.Index || n.kind === K.New) && isThere(sure(n.a!))) n.a = sure(n.a!);
    if (n.kind === K.Index && n.b!.kind === K.Str && isName(n.b!.str) && (isCalled || isThere(n.a!) || members.has(n.b!.str) || BUILT_IN.has(n.b!.str))) [n.kind, n.str, n.num, n.b] = [K.Dot, n.b!.str, n.b!.pos + 1, null];
    if (n.kind === K.Dot && !isCalled && !members.has(n.str) && isTable(n.a!)) {
      const key = new Node(K.Str, n.num | 0);
      [key.str, key.end] = [n.str, n.end];
      [n.kind, n.str, n.b] = [K.Index, "", key];
    }
    if (n.kind === K.Dot && isThere(n.a!)) n.flags &= ~F.Optional;
    const inner = n.kind === K.OptChain && !isOptional(n.a!) ? n.a : null;
    if (inner !== null) takeOver(n, inner), n.more().targs.push(...inner.targs), (n.aux = inner.aux);
    const given = (n.kind === K.Call || n.kind === K.New) && n.list.some(e => e.kind === K.Spread) ? n.list.flatMap<Node>(spelled) : null;
    if (given !== null) (n.list.length = 0), n.list.push(...given);
  };
  const isOptional = (n: Node): boolean => n.has(F.Optional) || ([K.Dot, K.Index, K.Call, K.NonNull].includes(n.kind) && isOptional(n.a!));
  allDeclared(program, declared);
  note(program);
  visit(program, false);
}

export function writeOut(program: Node, isGuest: boolean, settle: (program: Node, declared: Set<string>) => void): void {
  const declared = new Set<string>(), isReal = (s: Node): boolean => !(s.has(F.Declare) && [K.Var, K.FuncDecl, K.ClassDecl, K.Empty, K.Namespace].includes(s.kind));
  allDeclared(program, declared);
  const all = program.list.filter(s => isGuest || isReal(s));
  program.list.length = 0;
  for (const s of all) {
    program.list.push(s);
    if (s.kind !== K.ExportDefault || s.a!.kind >= K.Program || s.a!.kind === K.Ident) continue;
    const exported = parseModule("export default it;", true).list[0];
    become(s, "const it = _0;", [s.a!]);
    program.list.push(filled(exported, [], s));
  }
  const lifted = program.list.flatMap<Node>(s => (s.kind === K.Namespace && !declared.has(s.str) ? liftNamespace(s, program) : [s]));
  program.list.length = 0;
  program.list.push(...lifted);
  if (!isGuest) settle(program, declared);
  withoutIdle(program, declared, []);
  if (!isGuest) withoutPromisify(program, declared);
  if (![...GLOBALS, "globalThis"].some(name => declared.has(name))) shortenAll(program, false, declared, isGuest);
  const strings: Node[] = [];
  callTags(program, !declared.has("String"), strings);
  if (!isGuest && strings.some(s => s.has(F.Invalid))) program.flags |= F.Invalid;
  for (const s of strings) program.list.splice(program.list[0].a?.kind === K.Str ? 1 : 0, 0, s);
  if (!isGuest) blockFromUsing(program);
  visit(program, program, program, false, true);
  withoutSeams(program);
}
