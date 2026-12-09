"use dough";
// What only a program without types can do, in terms of what all can
import { F, K, Node, SURELY, T } from "./ast.ts";
import { IS_TOLD } from "./marks.ts";
import { declaredNames } from "./names.ts";
import { ASKS, ERRORS, MADE_PLAINLY, nameOfKey, OPENABLE, TYPED, WRAPPERS } from "./opened.ts";
import { parseModule } from "./parser.ts";
import { each, restores } from "./plainer.ts";
import { isCommonJs, isStrict } from "./printed.ts";
import { declarationsOf, writesTo } from "./probes.ts";
import { asksThis } from "./subset.ts";
import { isStandard, kindOf, otherNameOf } from "./standard.ts";
import { writtenOut } from "./printed.ts";
import { AROUND, AS_VALUE, allDeclared, asNative, copyOf, countOf, named, partsOf, pathOf, sizeOfItems, statement, takeOver, WAS_APPLIED, WAS_VAR, yields } from "./sugar.ts";

const IS = "(x: any) => x instanceof _", NO = "void 0", NEVER = "(x: any) => false", LIST = '(...a: any[]) => (a.length === 1 && typeof a[0] === "number" ? new Array(a[0]) : a)';
const OF_ITEMS = "(a: any, b: any, c: any) => ($$hasBuffers() ? new _(a ?? 0, b, c) : new _(a ?? 0))";
/** Length, `new`, call, `instanceof`, static members */
const CLASSES = new Map<string, string>([
  ...["Map", "Set", "WeakMap", "WeakSet"].map((name): [string, string] => [name, `0, (a: any) => new _(a), ${NO}, ${IS}, {}, (made: any, from: any) => { for (const e of from) made.${name.endsWith("Map") ? "set(e[0], e[1])" : "add(e)"}; }`]),
  ...["WeakRef", "ArrayBuffer"].map((name): [string, string] => [name, `1, (a: any, b: any) => new _(a${name === "WeakRef" ? "" : ", b"}), ${NO}, ${IS}, {}`]),
  ...[...TYPED, "BigInt64Array", "BigUint64Array"].map((name): [string, string] => [name, `3, ${OF_ITEMS}, ${NO}, ${IS}, { BYTES_PER_ELEMENT: ${sizeOfItems(name)}, from(a: any, f: any = void 0, on: any = void 0) { return $$viewFor(this, "from", (): any => (a == null ? null : Array.from(a)), f, on); }, of(...a: any[]) { return $$viewFor(this, "of", (): any => a, void 0, void 0); } }`]),
  ["Object", `1, ${NO}, ${NO}, ${NO}, { keys: (a: any) => _.keys(a), values: (a: any) => _.values(a), entries: (a: any) => _.entries(a), freeze: (a: any) => _.freeze(a), is: (a: any, b: any) => _.is(a, b) }`],
  ["Function", `1, ${NO}, ${NO}, ${NO}, {}`],
  ["Array", `1, ${LIST}, ${LIST}, (x: any) => Array.isArray(x), { isArray: (a: any) => Array.isArray(a), of(...a: any[]) { return $$listFor(this, true, a); }, from(a: any, f: any = void 0, t: any = void 0) { return $$listFor(this, $$isCounted(a), f === void 0 ? Array.from($$toCollect(a)) : ((f = $$mapper(f, t)), Array.from($$toCollect(a), f))); } }`],
  ["Date", `7, (...a: any[]) => (a.length === 0 ? new _() : a.length === 1 ? new _(a[0]) : new _(a[0], a[1], a.length > 2 ? a[2] : 1, a.length > 3 ? a[3] : 0, a.length > 4 ? a[4] : 0, a.length > 5 ? a[5] : 0, a.length > 6 ? a[6] : 0)), () => new _().toString(), ${IS}, { now: () => _.now(), parse: (a: any) => _.parse(a) }`],
  ["RegExp", `2, (a: any, b: any) => new _(a, b), (a: any, b: any) => new _(a, b), ${IS}, {}`],
  ["Promise", `1, (a: any) => new _(a), ${NO}, ${IS}, { ${["resolve", "reject", "all", "allSettled", "race", "any"].map(name => `${name}(a: any) { return $$isPatched("%heirs") && (!$$isPromiseMaker(this) || $$isPatched("%resolve")) ? $$promiseBy(this, "${name}", [a]) : ($$mustMakePromises(this, true), _.${name}(a)); }`).join()}, withResolvers() { return $$isPatched("%heirs") ? $$promiseBy(this, "withResolvers", []) : ($$mustMakePromises(this, false), _.withResolvers()); }, try(f: any, ...a: any[]) { return $$isPatched("%heirs") ? $$promiseBy(this, "try", [f, ...a]) : ($$mustMakePromises(this, true), _.try(f, ...a)); } }`],
  ["String", `1, (...a: any[]) => $$wrapped(a.length === 0 ? "" : $$textFor(a[0])), (...a: any[]) => (a.length === 0 ? "" : _(a[0])), ${NEVER}, {}`],
  ["Number", `1, (...a: any[]) => $$wrapped(a.length === 0 ? 0 : _(a[0])), (...a: any[]) => (a.length === 0 ? 0 : _(a[0])), ${NEVER}, { isInteger: (a: any) => _.isInteger(a), isFinite: (a: any) => _.isFinite(a), isNaN: (a: any) => _.isNaN(a) }`],
  ["Boolean", `1, (a: any) => $$wrapped(!!a), (a: any) => !!a, ${NEVER}, {}`],
  ["BigInt", `1, ${NO}, (a: any) => _(a), ${NEVER}, {}`],
  ["Symbol", `0, ${NO}, (a: any) => _(a), ${NEVER}, {}`],
  ["Iterator", `0, () => $$notDirectly(), ${NO}, (x: any) => $$isIterator(x), { from: (a: any) => _.from(a), concat: (...a: any[]) => _.concat(...a) }`],
  ...MADE_PLAINLY.map(([name, wants, takes]): [string, string] => [name, `${name === "Request" ? 0 : wants}, (...a: any[]) => ($$mustBeEnough(a.length, ${wants}), ${["", "a[0]", "a[0], a[1]", "a[0], a[1], a[2]"].slice(Number(wants) | 0, (Number(takes) | 0) + 1).map((all, i) => (Number(wants) + i < Number(takes) ? `a.length <= ${Number(wants) + i} ? ` : "") + `new _(${all})`).join(" : ")}), ${NO}, ${IS}, {}`]),
]);
const MADE = "1, (a: any, b: any) => new _(a, b), (a: any, b: any) => new _(a, b)", SEVERAL = "2, (a: any, b: any, c: any) => new _(a ?? [], b, c), (a: any, b: any, c: any) => new _(a, b, c)";
const MATH = "E LN2 LN10 LOG2E LOG10E PI SQRT1_2 SQRT2 abs acos asin atan acosh asinh atanh atan2 cbrt ceil clz32 cos cosh exp expm1 floor fround hypot log log10 log1p log2 max min pow random round sign sin sinh sqrt tan tanh trunc imul";
const OBJECTS = new Map<string, string>([
  ["Math", MATH.split(" ").map(name => name + ": _." + name).join()],
  ["console", "log error warn info debug".split(" ").map(name => name + ": (...a: any[]) => _." + name + "(...a)").join()],
  ["JSON", "parse: (a: any, b: any) => $$parsedWith(a, b), stringify: (a: any, b: any, c: any) => _.stringify(a, b, c)"],
]);

const OTHERS = "undefined NaN Infinity BigUint64Array BigInt64Array process Buffer Reflect URL parseInt parseFloat isNaN isFinite setTimeout performance crypto".split(" ");
const READ = "length size description flags source global ignoreCase multiline sticky unicode unicodeSets dotAll hasIndices buffer byteLength byteOffset BYTES_PER_ELEMENT name".split(" ");
const CHANGING = "push pop shift unshift splice sort reverse fill copyWithin".split(" ");

function written(text: string, name: string, at: Node): Node {
  const parts = text.split("_"), holes: Node[] = [];
  let all = parts[0];
  for (const part of parts.slice(1)) {
    const isHole = !(all.at(-1)! >= "A" && all.at(-1)! <= "Z") && !"12".includes(all.at(-1)!);
    all += isHole ? "_" + (holes.push(named(name, at)) - 1) + part : "_" + part;
  }
  return asNative(statement("(" + all + ");", holes, at).a!);
}

function enters(n: Node): boolean {
  return n.kind < K.TypeAlias || n.kind === K.Namespace;
}

export function bare(n: Node): Node {
  return n.kind === K.As || n.kind === K.NonNull ? bare(n.a!) : n;
}

function assignedBy(n: Node): Node | null {
  return n.kind === K.Assign ? n.a : null;
}

function comesWith(owner: string, name: string): boolean {
  if (owner === "Math") return MATH.split(" ").includes(name) || ["f16round", "sumPrecise"].includes(name);
  if (ERRORS.includes(owner) && (name === "stackTraceLimit" || name === "prepareStackTrace")) return false;
  return !CLASSES.has(owner) || isStandard((kindOf(owner) === "$View" ? "$View" : owner) + ".", name);
}

/** The classes and objects of the library, where they are taken for values */
function reify(program: Node, isOpened: boolean, isOfProgram: boolean, words: Set<string>, applies: (top: Node) => boolean): void {
  const declared = new Set<string>(), patched = new Set<string>(), stored = new Set<Node>(), made = new Set<string>(["Array", "Object"]);
  const isFixed = new Set<string>(program.list.map(s => (s.kind === K.ExportDecl ? s.a! : s)).map(s => (s.kind === K.FuncDecl || s.kind === K.ClassDecl ? s.a!.str : s.kind === K.Var && s.op === T.Const && ["%$$class", ""].includes(s.list[0].b?.kind === K.Func ? "" : (s.list[0].b?.a?.str ?? "?")) ? s.list[0].a!.str : "?")));
  let asksForMakers = false, goesUp = false, makesAnything = false;
  allDeclared(program, declared);
  const look = (n: Node): Node => {
    if (n.kind === K.Ident && CLASSES.has(n.str)) made.add(n.str);
    if (n.kind === K.Regex || n.has(F.Async)) made.add(n.kind === K.Regex ? "RegExp" : "Promise");
    if (n.kind === K.Member && nameOfKey(n) === "@@iterator") words.add("%declared @@iterator");
    asksForMakers ||= n.kind !== K.Binary && !(n.kind === K.Dot && n.str === "name") && [n.a, n.b, ...n.list].some(part => part !== null && bare(part).kind === K.Dot && bare(part).str === "constructor" && bare(bare(part).a!).kind !== K.This && part !== assignedBy(n));
    makesAnything ||= n.kind === K.New ? bare(n.a!).kind !== K.Ident || (declared.has(bare(n.a!).str) && !isFixed.has(bare(n.a!).str)) : n.kind === K.Dot && n.str === "construct";
    const left = n.kind === K.Assign ? bare(n.a!) : null;
    if (left !== null) stored.add(left);
    if ((left?.kind === K.Dot || left?.kind === K.Index) && OBJECTS.has(bare(left!.a!).str)) patched.add(bare(left!.a!).str);
    const on = left?.kind === K.Dot || left?.kind === K.Index ? bare(left!.a!) : n.kind === K.Call && ["assign", "defineProperty", "defineProperties"].includes(n.a!.str) && n.list.length > 1 ? bare(n.list[0]) : null;
    const isPrototype = on?.kind === K.Dot && on!.str === "prototype", word = isPrototype && declared.has(bare(on!.a!).str) ? "%over " : "%patch ";
    if (on !== null && left !== null && (isPrototype || (bare(n.b!).kind === K.Func && on.kind !== K.This))) words.add(word + (left.kind === K.Dot ? left.str : left.b!.kind === K.Dot && left.b!.a!.str === "Symbol" ? "@@" + left.b!.str : left.b!.str));
    if (n.kind === K.Dot && (n.str === "prototype" ? !declared.has(bare(n.a!).str) : n.str === "getPrototypeOf" || n.str === "__proto__")) words.add("%prototypes");
    if (n.kind === K.Dot && bare(n.a!).str === "Symbol" && ["match", "matchAll", "replace", "search", "split"].includes(n.str)) words.add("%protocols").add("RegExp");
    goesUp ||= n.str === "getPrototypeOf" || n.str === "__proto__" || (n.kind === K.Dot && n.str === "prototype" && !isFixed.has(bare(n.a!).str) && (bare(n.a!).kind !== K.Ident || declared.has(bare(n.a!).str)));
    const keys = on === null || left !== null ? null : bare(n.list[1]);
    if (keys?.kind === K.Str) words.add(word + keys!.str);
    const isTaken = on?.kind === K.Call && on!.a!.str === "getPrototypeOf", key = pathOf(left?.kind === K.Index ? left!.b : keys), isWay = key === "Symbol.iterator";
    if (isTaken ? isWay || left?.str === "next" : isWay && isPrototype && word === "%patch " && isStandard(kindOf(bare(on!.a!).str), "@@iterator")) words.add("%other ways");
    for (const p of keys?.kind === K.Object ? keys!.list : []) if (p.kind === K.Prop && (isPrototype || (p.b !== null && bare(p.b).kind === K.Func))) words.add(word + nameOfKey(p));
    if (enters(n)) each(n, look);
    return n;
  };
  look(program);
  const early = new Set<Node>();
  for (const name of made) if (asksForMakers && !declared.has(name)) early.add(statement("void _0;", [named(name, program)], program));
  for (const s of early) program.list.splice(program.list[0].a?.kind === K.Str ? 1 : 0, 0, s);
  for (const word of words) if (word.startsWith("%patch ")) patched.add("." + word.slice(7));
  const isTrap = (n: Node): boolean => (n.kind === K.Prop && n.a!.str === "getPrototypeOf") || (n.kind === K.New && n.a!.str === "Proxy" && bare(n.list.at(1) ?? n).kind !== K.Object) || (enters(n) && partsOf(n).some(isTrap));
  const isOwn = (e: Node): boolean => e.kind === K.Null || e.kind === K.Object || (e.kind === K.Dot && e.str === "prototype" && declared.has(bare(e.a!).str));
  const givenIn = (n: Node): Node | undefined => (n.kind === K.Assign ? (n.a!.str === "__proto__" ? n.b! : undefined) : n.kind !== K.Call ? undefined : n.a!.str === "setPrototypeOf" ? n.list.at(1) : pathOf(n.a) === "Object.create" ? n.list.at(0) : undefined);
  const lendsPrototype = (n: Node): boolean => !isOwn(bare(givenIn(n) ?? new Node(K.Null, n.pos))) || (enters(n) && partsOf(n).some(lendsPrototype));
  const quiet = new Set<Node>(), places = new Set<i32>(), tellsAbove = (isOfProgram && words.has("%tells above")) || isTrap(program) || (words.has("%prototypes") && lendsPrototype(program));
  if (tellsAbove && isOfProgram) words.add("%tells above");
  const isError = (n: Node): boolean => isOpened && (ERRORS.includes(n.str) || n.str === "DOMException" || n.str === "SuppressedError") && n.kind === K.Ident;
  const isTested = (n: Node): boolean => n.kind === K.Binary && n.op === T.Instanceof;
  const isToldByType = (c: Node): boolean => !isError(c) && !(tellsAbove && CLASSES.has(c.str)) && !"Array Object Function String Number Boolean Symbol BigInt Iterator".split(" ").includes(c.str);
  const visit = (n: Node, isNamed: boolean, isTest: boolean = false): Node => {
    if (!enters(n)) return n;
    if (n.kind === K.As && n.has(IS_TOLD) && isNamed && bare(n).kind === K.Ident && (CLASSES.has(bare(n).str) || OBJECTS.has(bare(n).str))) return visit(bare(n), true);
    if (n.kind === K.Ident && !declared.has(n.str) && !(isNamed && !patched.has(n.str))) {
      if (OPENABLE.includes(n.str) && !isTest && !WRAPPERS.includes(n.str) && n.str !== "Function") words.add("%reified").add(n.str.endsWith("Array") ? "%reified Array" : "%reified");
      if (CLASSES.has(n.str)) places.add(n.pos);
      if (makesAnything && !isTest && WRAPPERS.includes(n.str)) words.add("%wraps").add("%lends string").add("%lends number").add("%lends boolean");
      if (CLASSES.has(n.str) && goesUp) words.add("%lends " + kindOf(n.str));
      if (CLASSES.has(n.str)) return written(`$$library("${n.str}", ${CLASSES.get(n.str)!})`, n.str, n);
      if (isError(n)) return written(`$$library("${n.str}", ${n.str === "AggregateError" ? SEVERAL : n.str === "SuppressedError" ? MADE.replaceAll("b: any", "b: any, c: any").replaceAll("b)", "b, c)") : MADE}, ${NO}, { captureStackTrace: (a: any) => $$noteStack(a), stackTraceLimit: 10 })`, n.str, n);
      if (OBJECTS.has(n.str)) return written(`$$namespace("${n.str}", ${n.str !== "console"}, () => ({ ${OBJECTS.get(n.str)!} }))`, n.str, n);
    }
    const revives = n.kind === K.Call && n.list.length === 2 && n.a!.kind === K.Dot && n.a!.str === "parse" && n.a!.a!.kind === K.Ident && n.a!.a!.str === "JSON" && n.list.every(it => it.kind !== K.Spread);
    if (revives && !declared.has("JSON") && !patched.has("JSON")) return statement("$$parsedWith(_0, _1);", n.list.map(it => visit(it, false)), n).a!;
    const owner = n.kind === K.Dot && bare(n.a!).kind === K.Dot && bare(n.a!).str === "prototype" ? bare(bare(n.a!).a!) : null;
    if (owner?.kind === K.Ident && CLASSES.has(owner!.str) && owner!.str !== "Function" && (owner!.str !== "Iterator" || n.str !== "toString") && !declared.has(owner!.str) && !stored.has(n) && n.str !== "constructor" && (isStandard(kindOf(owner!.str), n.str) || n.str === "toString" || n.str === "valueOf") && !READ.includes(n.str)) {
      const member = "$$member(" + JSON.stringify(otherNameOf(kindOf(owner!.str), n.str)) + ", " + JSON.stringify(kindOf(owner!.str)) + ")";
      words.add("%may lend " + kindOf(owner!.str) + " " + n.str);
      quiet.add(bare(n.a!));
      return statement("$$isPatched(" + JSON.stringify(n.str) + ") ? _0." + n.str + " : " + member + ";", [visit(n.a!, false)], n).a!;
    }
    if (goesUp && n.kind === K.Call && n.a!.str === "%$$library") words.add("%lends " + kindOf(n.list[0].str));
    const isLooked = (n.kind === K.Binary && n.op !== T.In) || n.kind === K.Dot || n.kind === K.Class;
    if (isLooked) for (const part of [n.a, n.b]) if (part !== null) quiet.add(bare(part));
    if (n.kind === K.Index && stored.has(n) && (n.b!.kind === K.Str || (n.b!.kind === K.Dot && n.b!.a!.str === "Symbol"))) quiet.add(bare(n.a!));
    if (n.kind === K.Call && ["assign", "defineProperty", "defineProperties"].includes(n.a!.str) && n.list.length > 1 && bare(n.list[1]).kind !== K.Ident) quiet.add(bare(n.list[0]));
    const maker = n.kind === K.Dot && n.str === "prototype" ? bare(n.a!) : null;
    if (maker?.kind === K.Ident && CLASSES.has(maker!.str) && !declared.has(maker!.str) && !quiet.has(n)) words.add("%escapes").add("%escapes " + kindOf(maker!.str)).add("%lends " + kindOf(maker!.str));
    const head0 = n.kind === K.New || n.kind === K.Class || n.kind === K.Call ? n.a : null, wraps = head0 !== null && bare(head0).kind === K.Ident && !declared.has(bare(head0).str) && (bare(head0).str === "Object" ? n.kind !== K.Class && n.list.length > 0 : n.kind !== K.Call && WRAPPERS.includes(bare(head0).str));
    const extended = n.kind === K.Call && n.a!.str === "%$$class" ? bare(n.list[3]).str.replace("%global_", "") : "";
    if (wraps || WRAPPERS.includes(extended)) words.add("%wraps").add("%lends string").add("%lends number").add("%lends boolean");
    const isOfPromises = maker?.kind === K.Ident && maker!.str === "Promise" && !declared.has("Promise") && (patched.has(".then") || (!quiet.has(n) && hasText(program, "then")));
    if (isOfPromises) words.add("%then").add("%lends Promise");
    const handsOn = words.has("%extends anything") && !declared.has("Promise") && (n.kind === K.Call || n.kind === K.New || n.kind === K.Array ? n.list : n.kind === K.Decl || n.kind === K.Prop || n.kind === K.Assign ? [n.b ?? n] : []).some(part => bare(part).kind === K.Ident && bare(part).str === "Promise");
    if (isOfPromises || handsOn || (extended === "Promise" && !declared.has("Promise"))) words.add("%heirs").add("%patch %heirs").add("%patch then").add("%patch catch").add("%patch finally").add("species").add("then()").add("AggregateError");
    if (wraps && bare(head0!).str === "Object") return statement("$$wrapped(_0);", [visit(n.list[0], false)], n).a!;
    const isKey = (n.kind === K.Prop || n.kind === K.Member) && !n.has(F.Computed), isOwn = n.kind === K.Dot && !["prototype", "name", "length", "call", "apply", "bind"].includes(n.str) && comesWith(bare(n.a!).str, n.str) && (isNamed || !asksThis(n));
    if (n.kind === K.NewTarget) return statement("void 0;", [], n).a!;
    const isCalled = n.kind === K.Call && !(OPENABLE.includes(bare(n.a!).str) && !["Array", "Date", "RegExp", "Function", ...WRAPPERS].includes(bare(n.a!).str)) && !["Promise", "WeakRef", "ArrayBuffer"].includes(bare(n.a!).str);
    const isSpreadOver = bare(n.a ?? n).str.endsWith("Array") && bare(n.a ?? n).str !== "Array" && n.list.some(e => e.kind === K.Spread);
    const isMade = n.kind === K.New && !isSpreadOver && !["Symbol", "BigInt", "Iterator", ...WRAPPERS].includes(bare(n.a!).str), isAsked = isTested(n) && isToldByType(bare(n.b!));
    const head = isKey || isOwn || isCalled || isMade || n.kind === K.Class ? n.a : isAsked ? n.b : null;
    each(n, part => (isKey && part === head ? part : visit(part, part === head, n.kind === K.Binary)));
    if (n.kind === K.Prop && n.b?.kind !== K.Ident) n.flags &= ~F.Shorthand;
    return n;
  };
  const onlyTests = (n: Node): Node => {
    if (enters(n)) each(n, onlyTests);
    if (isTested(n) && !isToldByType(bare(n.b!))) n.b = visit(n.b!, false, true);
    return n;
  };
  each(program, top => (patched.size > 0 || early.has(top) || applies(top) ? visit(top, false) : isOpened ? onlyTests(top) : top));
  const byThen = (n: Node): Node => {
    if (!enters(n)) return n;
    each(n, byThen);
    const isMeant = n.kind === K.Call && n.a!.kind === K.Dot && bare(n.a!.a!).kind === K.Ident && bare(n.a!.a!).str === "Promise" && ["all", "allSettled", "race", "any"].includes(n.a!.str) && n.list.length === 1 && !places.has(n.pos);
    return isMeant ? statement("$$promiseBy($$promiseMaker(), _0, [_1]);", [textOf(n.a!.str, n), n.list[0]], n).a! : n;
  };
  if (words.has("%then")) byThen(program);
}

function hasText(n: Node, text: string): boolean {
  return (n.kind === K.Str && n.str === text) || (enters(n) && partsOf(n).some(part => hasText(part, text)));
}

function sharesScope(n: Node): boolean {
  return n.kind !== K.Func && n.kind !== K.Class && enters(n);
}

/** Bun has `null` at the top of a module. */
export function withoutThis(n: Node): Node {
  if (n.kind === K.This) return statement("null;", [], n).a!;
  if (enters(n) && n.kind !== K.Class && n.kind !== K.Param && (n.kind !== K.Func || n.has(F.Arrow))) each(n, withoutThis);
  return n;
}

/** What `var` declares is there from the start of the function. */
function hoist(f: Node, body: Node, applies: (top: Node) => boolean = () => true): void {
  const names = new Set<string>(), there = new Set<string>();
  const assigned = (n: Node): Node => {
    declaredNames(n, names);
    const all = new Node(K.Seq, n.pos);
    all.end = n.end;
    for (const d of n.list) if (d.b !== null) all.list.push(statement("(_0 = _1);", [d.a!, d.b], d).a!);
    if (all.list.length === 0) all.list.push(statement("void 0;", [], n).a!);
    return all.list.length === 1 ? all.list[0] : all;
  };
  const isVar = (n: Node | null): boolean => n?.kind === K.Var && n!.op === T.Var && !n!.has(F.Declare);
  const visit = (n: Node): Node => {
    if (!sharesScope(n) || n.kind === K.ExportDecl) return n;
    if (n.kind === K.For && isVar(n.a)) n.a = assigned(n.a!);
    if ((n.kind === K.ForIn || n.kind === K.ForOf) && isVar(n.a)) declaredNames(n.a!, names), (n.a = n.a!.list[0].a);
    if (isVar(n)) {
      const made = new Node(K.Expr, n.pos);
      [made.a, made.end] = [assigned(n), n.end];
      return made;
    }
    each(n, visit);
    return n;
  };
  each(body, s => (applies(s) ? visit(s) : s));
  for (const p of f.kind === K.Func ? f.list : []) declaredNames(p, there);
  const at = body.list.findIndex(s => s.kind !== K.Import && !(s.kind === K.Expr && s.a!.kind === K.Str));
  for (const name of names) if (!there.has(name)) body.list.splice(at, 0, statement("let _0: any;", [named(name, body)], body.list[at]));
}

function gather(f: Node): void {
  const name = "%arguments" + f.pos, uses: Node[] = [], shares = (n: Node): boolean => n.kind !== K.Class && (n.kind !== K.Func || n.has(F.Arrow)) && enters(n);
  let listDoes = true;
  const visit = (n: Node, isChanged: boolean): Node => {
    if (!shares(n)) return n;
    const method = n.kind === K.Call && n.a!.kind === K.Dot ? n.a!.str : "", isBorrowed = n.kind === K.Call && n.a!.str === "%$$listToUse" && n.list[1].kind === K.False;
    const isLooked = !isChanged && (n.kind === K.Index || n.kind === K.Spread || (n.kind === K.Dot && n.str === "length"));
    const isRead = (part: Node): boolean => (n.kind === K.ForOf ? part === n.b : method === "apply" ? part === n.list.at(1) : isBorrowed || (method === "from" && n.a!.a!.str === "Array") ? part === n.list.at(0) : isLooked && part === n.a);
    const changes = n.kind === K.Assign || n.kind === K.Update || n.kind === K.ForIn || n.kind === K.ForOf || (n.kind === K.Unary && n.op === T.Delete) || (n.kind === K.Call && n.a!.kind === K.Index), isPattern = n.kind === K.ArrayPat || n.kind === K.ObjectPat || n.kind === K.Rest;
    each(n, part => {
      if (isKeyOf(n, part)) return part;
      if (part.kind === K.Ident && part.str === "%count") return statement("_0.length;", [uses[uses.push(named(name, part)) - 1]], part).a!;
      if (bare(part).kind !== K.Ident || bare(part).str !== "arguments") return visit(part, isPattern || (part === n.a && (changes || n.kind === K.AssignPat)) || (isChanged && n.kind !== K.Index && n.kind !== K.Dot));
      listDoes &&= isRead(part);
      n.flags &= n.kind === K.Prop ? ~F.Shorthand : -1;
      return uses[uses.push(named(name, part)) - 1];
    });
    return n;
  };
  visit(f.a!, false);
  for (const p of f.list) visit(p, false);
  if (uses.length === 0 || (f.has(F.Star | F.Async) && f.list.some(p => p.b !== null || p.a!.kind > K.This))) return;
  if (f.a!.list.some(s => s.kind === K.FuncDecl && f.list.some(p => countOf(s.a!.str, p.a!) > 0))) return;
  const self = f.list.filter(p => p.a!.kind === K.This), params = f.list.filter(p => p.a!.kind !== K.This), first = params.findIndex(p => p.b !== null || p.has(F.Rest));
  const taken = statement("let [] = _0;", [named(name, f)], f);
  for (const p of params) {
    const part = new Node(p.has(F.Rest) ? K.Rest : K.AssignPat, p.pos);
    [part.a, part.b, part.end] = [p.a, p.b, p.end];
    taken.list[0].a!.list.push(p.has(F.Rest) || p.b !== null ? part : p.a!);
  }
  f.num = first < 0 ? params.length : first;
  f.list.length = 0;
  f.list.push(...self, statement("(function (..._0: any[]) {});", [named(name, f)], f).a!.list[0]);
  const tied = f.a!.list.findIndex(s => s.kind === K.Expr && pathOf(s.a!.a) === "%$$tied");
  if (tied >= 0) f.a!.list.splice(tied, 1);
  for (const [i, p] of tied < 0 ? [] : [...params.entries()]) f.a!.list.unshift(statement("$$tie(_0, " + i + ", () => _1, (_2: any) => void (_3 = _4));", [named("%given" + f.pos, f), named(p.a!.str, f), named("%to", f), named(p.a!.str, f), named("%to", f)], f));
  if (params.length > 0) f.a!.list.unshift(taken);
  if (listDoes && tied < 0) return;
  for (const use of uses) use.str = "%given" + f.pos;
  f.a!.list.unshift(statement("const _0 = $$arguments(_1);", [named("%given" + f.pos, f), named(name, f)], f));
}

/** It need not stay a list. */
function freeRest(f: Node): void {
  const p = f.list.at(-1);
  if (p?.has(F.Rest) !== true || p!.a!.kind !== K.Ident || writesTo(p!.a!.str, f.a!) === 0 || f.list.some(other => other !== p && countOf(p!.a!.str, other) > 0)) return;
  f.a!.list.unshift(statement("let _0: any = _1;", [p!.a!, named("%rest" + f.pos, p!)], p!));
  p!.a = named("%rest" + f.pos, p!);
}

function askForTarget(f: Node): void {
  const name = "%target" + f.pos;
  const visit = (n: Node): Node => {
    if (n.kind === K.NewTarget) return (f.flags |= ASKS), named(name, n);
    if (n.kind !== K.Class && (n.kind !== K.Func || n.has(F.Arrow)) && enters(n)) each(n, visit);
    return n;
  };
  visit(f.a!);
  if (!f.has(ASKS)) return;
  const late = f.list.filter(p => p.b !== null || p.a!.kind > K.This);
  for (const p of late.slice().reverse()) {
    const given = named("%given" + p.pos, p), taken = statement("let [] = [_0];", [given], p), part = new Node(K.AssignPat, p.pos);
    [part.a, part.b, part.end] = [p.a, p.b, p.end];
    taken.list[0].a!.list.push(p.b === null ? p.a! : visit(part));
    p.a = named(given.str, p);
    if (p.b !== null) p.b = statement("void 0;", [], p).a;
    f.a!.list.unshift(taken);
  }
  f.a!.list.unshift(statement("const _0 = $$target();", [named(name, f)], f));
}

/** Whether it has worked */
function qualify(f: Node, exported: Set<string>): boolean {
  const inner = new Set<string>(), home = f.list[0].a!.str;
  allDeclared(f, inner);
  for (const s of f.a!.list.filter(s => s.kind === K.Empty)) f.a!.list.splice(f.a!.list.indexOf(s), 1);
  const here = new Set<string>();
  for (const s of f.a!.list) s.kind === K.Namespace || s.kind === K.Enum ? here.add(s.str) : declaredNames(s, here);
  if ([...exported].some(name => inner.has(name) && !here.has(name))) return false;
  const visit = (n: Node): Node => {
    if (!enters(n)) return n;
    if (n.kind === K.Ident && exported.has(n.str) && !here.has(n.str)) {
      const made = statement("_0.a;", [named(home, n)], n).a!;
      made.str = n.str;
      return made;
    }
    const key = (n.kind === K.Prop || n.kind === K.Member) && !n.has(F.Computed) ? n.a : null;
    each(n, part => (part === key ? part : visit(part)));
    if (n.kind === K.Prop && n.b?.kind !== K.Ident && n.b?.kind !== K.AssignPat) n.flags &= ~F.Shorthand;
    return n;
  };
  visit(f.a!);
  return true;
}

/** On the constant for an enum or a namespace: to use it too early does not do what it does for others. */
export const IS_OTHERWISE = F.Readonly;

/** Bun writes values in the place of what reads an enum, so a change would give another answer. */
function keepEnums(program: Node): void {
  const names = new Set<string>(), members = new Set<string>();
  const note = (n: Node): void => void (n.kind === K.Enum ? (names.add(n.str), n.list.forEach(m => void members.add(m.str))) : (enters(n) || n.kind === K.ExportDecl) && partsOf(n).forEach(note));
  const aims = (n: Node): boolean => (n.kind === K.Dot || n.kind === K.Index ? names.has(bare(n.a!).str) && bare(n.a!).kind !== K.Str : n.kind !== K.Func && partsOf(n).some(aims));
  const visit = (n: Node): Node => {
    if (enters(n) || n.kind === K.ExportDecl) each(n, visit);
    if ((n.kind !== K.Assign && n.kind !== K.Update && (n.kind !== K.Unary || n.op !== T.Delete)) || !aims(n.a!)) return n;
    return statement(bare(n.a!).kind === K.Dot && !members.has(bare(n.a!).str) ? "($$enumGrows(), _0);" : "($$enumChanges(), _0);", [n], n).a!;
  };
  note(program);
  if (names.size > 0) visit(program);
}

/** Those that are more than a table of constants */
function openEnums(block: Node): void {
  const all = block.list.splice(0), inner = (s: Node): Node => (s.kind === K.ExportDecl ? s.a! : s), members = new Map<string, Set<string>>();
  const runs = (n: Node | null): boolean => n !== null && (n.kind === K.Call || n.kind === K.Index || (n.kind === K.Dot && n.str === "length") || [n.a, n.b, ...n.list].some(runs));
  const isWhole = (n: Node, d: Node): boolean => {
    if (n.kind === K.Num) return Number.isSafeInteger(n.num);
    if (n.kind === K.Ident) return d.list.some(m => m.str === n.str && m.a?.kind !== K.Str);
    if (n.kind === K.Dot) return all.some(s => inner(s).kind === K.Enum && inner(s).str === n.a!.str && inner(s).list.some(m => m.str === n.str && (m.a === null || isWhole(m.a, inner(s)))));
    return (n.kind === K.Unary || (n.kind === K.Binary && n.op !== T.Slash && n.op !== T.StarStar)) && partsOf(n).every(part => isWhole(part, d));
  };
  const isValue = (n: Node, d: Node): boolean => (n.kind === K.Dot && n.a!.kind === K.Ident && d.list.some(m => m.str === n.str) ? false : n.kind === K.Ident || n.kind === K.ExportSpec ? n.str === d.str : enters(n) && partsOf(n).some(part => isValue(part, d)));
  for (const s of all) {
    const d = inner(s), isMerged = members.has(d.str) || all.some(other => other !== s && inner(other).str === d.str);
    if (d.kind !== K.Enum || d.has(F.Declare) || (block.kind === K.Program && !isMerged && !d.list.some(m => runs(m.a) || (m.a !== null && m.a.kind !== K.Str && !isWhole(m.a, d))))) {
      block.list.push(s);
      if (d.kind !== K.Enum || d.has(F.Declare) || (s === d && !all.some(other => isValue(other, d)))) continue;
      block.list.push(statement("const _0: any = {};", [named(d.str + AS_VALUE, d)], d));
      for (const m of d.list) {
        const read = statement("_0.it;", [named(d.str, m)], m).a!;
        read.str = m.str;
        block.list.push(statement("$$enumerate(_0, _1, _2);", [named(d.str + AS_VALUE, m), textOf(m.str, m), read], m));
      }
      continue;
    }
    if (!members.has(d.str)) {
      const made = d.raw.startsWith("%") ? statement("const _0: any = (_1[_2] ??= {});", [named(d.str, d), named(d.raw, d), textOf(d.str, d)], d) : statement("const _0: any = {};", [named(d.str, d)], d);
      made.flags |= IS_OTHERWISE;
      if (s !== d) s.a = made;
      block.list.push(s === d ? made : s);
      members.set(d.str, new Set<string>());
    }
    const own = (n: Node): Node => (n.kind === K.Ident && members.get(d.str)!.has(n.str) ? statement("_0[_1];", [named(d.str, n), textOf(n.str, n)], n).a! : (each(n, own), n));
    for (const [i, m] of d.list.entries()) {
      const next = i === 0 ? statement("0;", [], m) : statement("_0[_1] + 1;", [named(d.str, m), textOf(d.list[i - 1].str, m)], m);
      block.list.push(statement("$$enumerate(_0, _1, _2);", [named(d.str, m), textOf(m.str, m), m.a === null ? next.a! : own(m.a)], m));
      members.get(d.str)!.add(m.str);
    }
  }
}

function openNamespaces(block: Node): void {
  const known = new Set<string>(), all = block.list.splice(0), inner = (s: Node): Node => (s.kind === K.ExportDecl ? s.a! : s);
  for (const s of all) {
    const d = inner(s), exported = new Set<string>();
    for (const other of d.kind === K.Namespace ? all.map(inner) : []) if (other.kind === K.Namespace && other.str === d.str) for (const name of [...other.list, ...other.list2]) exported.add(name.str);
    if (d.kind !== K.Namespace) declaredNames(d, known);
    if (d.kind !== K.Namespace || d.has(F.Declare) || !qualify(d.a!, exported)) {
      block.list.push(s);
      continue;
    }
    if (!known.has(d.str)) {
      const made = d.raw === "" ? statement("const _0: any = {};", [named(d.str, d)], d) : statement("const _0: any = (_1[_2] ??= {});", [named(d.str, d), named(d.raw, d), textOf(d.str, d)], d);
      made.flags |= block.kind === K.Program ? WAS_VAR : IS_OTHERWISE;
      if (s !== d) s.a = made;
      block.list.push(s === d ? made : s);
    }
    known.add(d.str);
    d.a!.flags = (d.a!.flags & ~F.Method) | F.Arrow;
    block.list.push(statement("_0(_1);", [d.a!, named(d.str, d)], d));
  }
}

function textOf(text: string, at: Node): Node {
  const made = new Node(K.Str, at.pos);
  [made.str, made.end] = [text, at.end];
  return made;
}

export function hides(n: Node, name: string): boolean {
  const names = new Set<string>();
  if (n.kind === K.Func || n.kind === K.Class) names.add(n.str);
  if (n.kind === K.Func && !n.has(F.Arrow)) names.add("arguments");
  if (n.kind === K.Func || n.kind === K.Block || n.kind === K.Case) for (const part of n.list) if (part.kind >= K.Param) declaredNames(part, names);
  if ((n.kind === K.For || n.kind === K.ForIn || n.kind === K.ForOf) && n.a?.kind === K.Var) declaredNames(n.a!, names);
  if (n.kind === K.Try && n.b !== null) declaredNames(n.b, names);
  return names.has(name);
}

export function isKeyOf(n: Node, part: Node | null): boolean {
  return (n.kind === K.Prop || n.kind === K.Member) && !n.has(F.Computed) && part === n.a;
}

export function uses(n: Node | null, name: string): boolean {
  if (n === null || !enters(n) || hides(n, name)) return false;
  return n.kind === K.Ident ? n.str === name : [n.a, n.b, n.c, n.d, ...n.list].some(part => !isKeyOf(n, part) && uses(part, name));
}

function passes(n: Node | null, name: string): boolean {
  if (n === null || !enters(n) || hides(n, name)) return false;
  return n.kind === K.Ident ? n.str === name : [n.a, n.b, n.c, n.d, ...n.list].some(part => !isKeyOf(n, part) && !(n.kind === K.Call && part === n.a && part!.kind === K.Ident) && passes(part, name));
}

function isShared(n: Node, name: string): boolean {
  if (n.kind === K.ExportNamed) return n.list.some(spec => spec.str === name);
  return n.kind === K.Func || n.kind === K.Class ? uses(n, name) : enters(n) && !hides(n, name) && partsOf(n).some(part => isShared(part, name));
}

function withTests(n: Node, name: string, isLocal: boolean): Node {
  if (!enters(n) || hides(n, name)) return n;
  const test = (): Node => statement(n.kind === K.Update ? "$$readyToCount(_0);" : "$$ready(_0, _1);", [named(name, n), textOf(name, n)], n).a!;
  if (n.kind === K.Ident) return n.str === name ? test() : n;
  const left = n.kind === K.Assign || n.kind === K.Update || n.kind === K.ForIn || n.kind === K.ForOf ? bare(n.a!) : null, isSet = left !== null && left.kind !== K.Dot && left.kind !== K.Index;
  each(n, part => (isKeyOf(n, part) || (left?.kind === K.Ident && part === n.a) ? part : isSet && part === n.a ? asTarget(part, name, isLocal) : withTests(part, name, isLocal)));
  if (n.kind === K.Prop && n.b?.kind === K.Call) n.flags &= ~F.Shorthand;
  if (left?.kind !== K.Ident || left!.str !== name || n.kind >= K.Program) return n;
  if (!isLocal || n.kind !== K.Assign || n.op !== T.Assign) return statement("(_0, _1);", [test(), n], n).a!;
  [n.a, n.b] = [asTarget(left!, name, isLocal), calledAfter(n.b!, name)];
  return n;
}

/** What a loop goes through sees what the loop declares, without a value. */
function neverReady(n: Node, name: string): Node {
  if (!uses(n, name)) return n;
  if (n.kind === K.Ident) return statement("$$ready($$unset(), _0);", [textOf(name, n)], n).a!;
  each(n, part => (isKeyOf(n, part) ? part : neverReady(part, name)));
  if (n.kind === K.Prop) n.flags &= ~F.Shorthand;
  return n;
}

function calledAfter(f: Node, name: string): Node {
  if ((bare(f).kind !== K.Func && bare(f).kind !== K.Class) || bare(f).str !== "") return f;
  const made = statement("({ it: _0 }).it;", [f], f).a!;
  made.str = bare(made.a!).list[0].a!.str = name;
  return made;
}

function asTarget(n: Node, name: string, isLocal: boolean): Node {
  if (n.kind === K.Ident) return n.str === name ? statement("({ set it(v: any) { $$ready(_0, _1); _2 = v; } }).it;", [named(name, n), textOf(name, n), n], n).a! : n;
  if (![K.ArrayPat, K.ObjectPat, K.AssignPat, K.Prop, K.Rest, K.As, K.NonNull].includes(n.kind)) return withTests(n, name, isLocal);
  if (n.kind === K.AssignPat && n.a!.kind === K.Ident && n.a!.str === name) n.b = calledAfter(n.b!, name);
  if (n.kind === K.Prop) n.flags &= ~F.Shorthand;
  each(n, part => (isKeyOf(n, part) ? part : part === (n.kind === K.Prop ? n.a : n.b) ? withTests(part, name, isLocal) : asTarget(part, name, isLocal)));
  return n;
}

function alone(s: Node, d: Node): Node {
  const made = new Node(K.Var, d.pos);
  [made.op, made.end, made.flags] = [s.op, d.end, s.flags];
  made.list.push(d);
  return made;
}

/** By what runs before `s`, or is made before it */
export function isSeenBefore(program: Node, s: Node, name: string): boolean {
  const all = program.list.map(each => (each.kind === K.ExportDecl ? each.a! : each)), waiting = all.filter(each => each.kind === K.FuncDecl && each.a!.a !== null);
  const before = [...all.slice(0, all.indexOf(s)).filter(each => each.kind !== K.FuncDecl), ...s.list.filter(d => d.b !== null).map(d => d.b!)];
  for (let i = 0; i < before.length; i++) {
    const it = before[i];
    if (uses(it, name)) return true;
    for (const f of waiting.filter(each => uses(it, each.a!.str))) waiting.splice(waiting.indexOf(f), 1), before.push(f.a!);
  }
  return false;
}

/** What `s` declares is not named before it has its value, so it may as well be there from the start. It makes way for what else has the name. */
export function canBeImported(program: Node, s: Node): boolean {
  const holderIn = (n: Node): Node | null => (n.list.includes(s) ? n : partsOf(n).reduce<Node | null>((found, part) => found ?? holderIn(part), null));
  const holder = holderIn(program), names = new Set<string>();
  declaredNames(s, names);
  const others = [...names].filter(name => holder !== program && uses(program, name));
  if (holder === null || [...names].some(name => isSeenBefore(holder, s, name)) || (holder.kind !== K.Block && others.length > 0)) return false;
  for (const name of others) renamed(holder, name, "%own." + name);
  return true;
}

/** A variable that a function can see before it has a value is there from the start of the block. */
function announce(block: Node, counts: (s: Node) => boolean = () => true): void {
  const all = block.list.splice(0), early: Node[] = [], before: Node[] = [], waiting = all.filter(s => s.kind === K.FuncDecl && s.a!.a !== null);
  const note = (n: Node): void => {
    for (let i = before.push(n) - 1; i < before.length; i++) {
      const it = before[i];
      for (const f of waiting.filter(each => uses(it, each.a!.str))) waiting.splice(waiting.indexOf(f), 1), before.push(f.a!.a ?? f.a!, ...f.a!.list);
    }
  };
  const raised = all.filter((s, i) => s.kind === K.FuncDecl && block.kind === K.Block && s.a!.a !== null && all.slice(0, i).some(other => other.kind !== K.FuncDecl && passes(other, s.a!.str)));
  for (const s of raised) note(s.a!);
  for (const s of all) {
    const isPlain = s.kind === K.Var && (s.op === T.Let || s.op === T.Const) && !s.has(F.Declare | IS_OTHERWISE);
    if (!isPlain && !raised.includes(s)) block.list.push(s);
    if (!isPlain && s.kind !== K.FuncDecl) note(s);
    for (const d of isPlain ? s.list.slice() : []) {
      const names = new Set<string>(), f = d.b === null ? null : bare(d.b), isItself = f?.kind === K.Func && d.a!.kind === K.Ident;
      declaredNames(d, names);
      if (!isItself) note(d);
      const isHidden = (n: Node, name: string): boolean => all.some(other => other.kind === K.FuncDecl && (other.a!.a === n || other.a!.list.includes(n)) && hides(other.a!, name));
      const users = (name: string): Node[] => before.filter(n => !isHidden(n, name) && uses(n === d ? d.b : n, name));
      let made = alone(s, d);
      if (counts(s) && [...names].some(name => users(name).length > 0)) {
        for (const name of s.has(WAS_VAR) ? [] : [...names]) {
          const isLocal = !all.some(other => isShared(other, name));
          for (const n of users(name)) each(n, part => (n === d && part === d.a ? part : withTests(part, name, isLocal)));
        }
        for (const name of names) early.push(statement(s.has(WAS_VAR) ? "let _0: any;" : "let _0: any = $$unset();", [named(name, d)], d));
        if (isItself && f!.str === "") f!.raw ||= d.a!.str;
        made = s.has(WAS_VAR) && d.b === null ? statement(";", [], d) : statement("(_0 = _1);", [d.a!, d.b ?? statement("void 0;", [], d).a!], d);
        if (before.includes(d)) before[before.indexOf(d)] = made;
      }
      block.list.push(made);
      if (isItself) note(made);
    }
  }
  const at = Math.max(block.list.findIndex(s => s.kind !== K.Import && !(s.kind === K.Expr && s.a!.kind === K.Str)), 0);
  for (const s of raised) block.list.splice(at, 0, statement("(_0 = _1);", [named(s.a!.str, s), s.a!], s));
  for (const s of raised) block.list.splice(at, 0, statement("let _0: any;", [named(s.a!.str, s)], s));
  for (const f of raised.map(s => s.a!)) [f.raw, f.str] = [f.str, ""];
  for (const s of early) block.list.splice(at, 0, s);
}

function blockOf(all: Node[], at: Node): Node {
  const made = new Node(K.Block, at.pos);
  made.end = at.end;
  made.list.push(...all);
  return made;
}

/** What a case declares and another one uses */
function sharedByCases(n: Node): Set<string> {
  const shared = new Set<string>();
  for (const c of n.list) {
    const names = new Set<string>();
    for (const s of c.list) if (s.kind !== K.Var || s.op !== T.Var) declaredNames(s, names);
    for (const name of names) if (n.list.some(other => uses(other === c ? c.a : other, name))) shared.add(name);
  }
  const before = (c: Node): Node[] => c.list.filter(s => s.kind === K.FuncDecl && shared.has(s.a!.str));
  for (let count = -1; count < shared.size; ) {
    count = shared.size;
    for (const c of n.list) {
      const names = new Set<string>();
      for (const s of c.list) if (s.kind !== K.Var || s.op !== T.Var) declaredNames(s, names);
      for (const name of names) if (before(c).some(s => uses(s.a!.a, name) || s.a!.list.some(p => uses(p.b, name)))) shared.add(name);
    }
  }
  return shared;
}

/** A case that keeps to itself what it declares is a block. */
export function casesApart(n: Node, isOpened: boolean): Node {
  if (!enters(n)) return n;
  each(n, part => casesApart(part, isOpened));
  const declared = new Set<string>();
  if ((n.kind === K.ForOf || n.kind === K.ForIn) && n.a!.kind === K.Var && n.a!.op !== T.Var) declaredNames(n.a!, declared);
  for (const name of declared) if (writesTo(name, n.b!) === 0) n.b = neverReady(n.b!, name);
  if (n.kind !== K.Switch) return n;
  const known = constantsOfCases(n), shared = sharedByCases(n);
  for (const c of n.list.filter(each => each.list.some(s => s.kind === K.ClassDecl || s.kind === K.FuncDecl || !enters(s)))) {
    const names = new Set<string>();
    for (const s of c.list) declaredNames(s, names);
    if (![...names].some(name => shared.has(name))) c.list.push(blockOf(c.list.splice(0), c));
    else if (isOpened) for (const [i, s] of c.list.slice().entries()) if (s.kind === K.ClassDecl) c.list[i] = statement("let _0 = _1;", [named(s.a!.str, s), s.a!], s);
  }
  return behind(known, n);
}

/** Bun writes the value of the constants that begin a switch where they are used, so they are never used too early. */
function constantsOfCases(n: Node): Node[] {
  const shared = sharedByCases(n), first = n.list.find(c => c.list.length > 0), known = new Map<string, int>([["undefined", 1], ["NaN", 2], ["Infinity", 2]]), found: Node[] = [];
  const all = first === undefined || shared.size === 0 ? [] : first.list.slice(), end = all.findIndex(s => s.kind !== K.Var || s.op !== T.Const), constants = all.slice(0, end < 0 ? all.length : end);
  for (const d of constants.flatMap<Node>(s => s.list.slice())) {
    const kind = d.a!.kind === K.Ident && d.b !== null ? writtenOut(d.b, known) : 0;
    if (kind > 0) known.set(d.a!.str, kind), found.push(d);
  }
  if (!found.some(d => shared.has(d.a!.str))) return [];
  return found.map(d => {
    const s = constants.find(each => each.list.includes(d))!;
    s.list.splice(s.list.indexOf(d), 1);
    if (s.list.length === 0) first!.list.splice(first!.list.indexOf(s), 1);
    return alone(s, d);
  });
}

/** The switch in a block that begins with `first`, which what it chooses by does not see */
function behind(first: Node[], n: Node): Node {
  const names = new Set<string>();
  for (const s of [...first, ...n.list.flatMap<Node>(c => c.list.slice())]) declaredNames(s, names);
  if (![...names].some(name => uses(n.a, name))) return first.length === 0 ? n : blockOf([...first, n], n);
  const chosen = statement("const _0 = _1;", [named("%chosen" + n.pos, n), n.a!], n);
  n.a = named("%chosen" + n.pos, n);
  return blockOf([chosen, blockOf([...first, n], n)], n);
}

/** Bun makes a variable of a function in a case, which gets its value where the case begins. */
function aheadOfCases(n: Node): Node {
  const shared = sharedByCases(n), early: Node[] = [], raised: Node[] = [], late = new Set<string>();
  for (const c of n.list) {
    const plain = c.list.filter(s => s.kind === K.FuncDecl && shared.has(s.a!.str) && !s.a!.has(F.Async | F.Star)), all = c.list.splice(0);
    for (const s of plain.filter(each => each.a!.a !== null)) {
      const name = s.a!.str;
      s.a!.str = "";
      c.list.push(statement("let _0 = _1;", [named(name, s), s.a!], s));
    }
    c.list.push(...all.filter(s => !plain.includes(s)));
  }
  const isLate = (s: Node, name: string): boolean => s.kind === K.Var && s.op !== T.Var && binds(s, name);
  for (const name of shared) {
    if (!n.list.some(c => c.list.some(s => isLate(s, name)))) continue;
    late.add(name);
    const isLocal = !n.list.some(c => partsOf(c).some(part => isShared(part, name)));
    for (const c of n.list) {
      const at = c.list.findIndex(s => isLate(s, name));
      if (c.a !== null) c.a = withTests(c.a, name, isLocal);
      for (const [i, s] of c.list.slice().entries()) {
        if (i === at) for (const d of s.list) d.b = d.b === null ? null : withTests(d.b, name, isLocal);
        else if (at < 0 || i < at || s.kind === K.FuncDecl) c.list[i] = withTests(s, name, isLocal);
      }
    }
  }
  for (const c of n.list) {
    for (const s of c.list.splice(0)) {
      if (s.kind === K.FuncDecl && shared.has(s.a!.str)) raised.push(s);
      else if (![...late].some(name => isLate(s, name))) c.list.push(s);
      else {
        for (const d of s.list.slice()) {
          const names = new Set<string>();
          declaredNames(d, names);
          if (![...names].some(name => late.has(name))) {
            c.list.push(alone(s, d));
            continue;
          }
          for (const name of names) early.push(statement("let _0: any = $$unset();", [named(name, d)], d));
          if (d.b !== null && d.a!.kind === K.Ident && bare(d.b).kind === K.Func && bare(d.b).str === "") bare(d.b).raw ||= d.a!.str;
          c.list.push(statement("(_0 = _1);", [d.a!, d.b ?? statement("void 0;", [], d).a!], d));
        }
      }
    }
  }
  return behind([...early, ...raised], n);
}

/** `Array.prototype.slice.call(x, 1)` */
function borrow(n: Node, words: Set<string>): Node {
  const f = n.kind === K.Call ? n.a! : null, method = f?.kind === K.Dot && (f!.str === "call" || (f!.str === "apply" && n.list.length === 2)) ? f!.a! : null, from = method?.kind === K.Dot ? bare(method!.a!) : null;
  const owner = from?.kind === K.Dot && from!.str === "prototype" && from!.a!.kind === K.Ident ? from!.a!.str : from?.kind === K.Array && from!.list.length === 0 ? "Array" : from?.kind === K.Str && from!.str === "" ? "String" : "";
  if ((owner !== "Array" && owner !== "String") || n.list.length === 0 || n.list[0].kind === K.Spread || !isStandard(kindOf(owner), method!.str) || words.has("%patch " + method!.str)) return n;
  const self = n.list.shift()!;
  if (f!.str === "apply") n.list[0] = statement("[...$$likeList(_0)];", [n.list[0]], n).a!.list[0];
  method!.a = statement(owner === "String" ? "$$textToUse(_0);" : "$$listToUse(_0, " + (method!.str === "concat" || CHANGING.includes(method!.str)) + ");", [self], n).a;
  n.a = method;
  return n;
}

const IN_TURN = "for (let it: any = $$nextResource(_2); it !== void 0; it = $$nextResource(_3)) { try { const result: any = $$disposeOf(it); if ($$isWaitedFor(it)) await result; } catch (e) { $$failed(_4, e); } }";

/** In code that is not strict. Whether there is such a `this` */
export function withObjectForThis(n: Node, root: string): boolean {
  if (!enters(n) || n.kind === K.Class || (n.kind === K.Func && isStrict(n.a))) return false;
  let isUsed = false;
  const visit = (part: Node): Node => {
    if (part.kind === K.This) return (isUsed = true), statement("$$objectFor(this, _0);", [named(root, part)], part).a!;
    if (enters(part) && part.kind !== K.Class && (part.kind !== K.Func || part.has(F.Arrow))) each(part, visit);
    return part;
  };
  const isPlain = n.kind === K.Func && !n.has(F.Arrow) && n.a !== null;
  if (isPlain) visit(n.a!), n.list.forEach(p => void (p.b !== null && (p.b = visit(p.b))));
  const names = new Set<string>();
  for (const p of isPlain ? n.list : []) declaredNames(p, names);
  const isTied = [...names].some(name => uses(n.a, name)) && n.list.every(p => p.b === null && !p.has(F.Rest) && (p.a!.kind === K.Ident || p.a!.kind === K.This));
  if (isTied && uses(n.a, "arguments") && (givesAway(n.a!) || [...names, "arguments"].some(name => isChanged(n.a!, name)))) n.a!.list.unshift(statement("$$tied();", [], n)), (isUsed = true);
  return partsOf(n).filter(part => withObjectForThis(part, root)).length > 0 || isUsed;
}

/** The name of a class is a variable, which the class itself does not see. That of a function is one, too. */
export function withChangedClasses(n: Node): void {
  if (!enters(n)) return;
  partsOf(n).forEach(withChangedClasses);
  for (const s of n.kind === K.Program ? n.list.slice().reverse() : []) {
    const d = s.kind === K.ExportDecl ? s.a! : s, name = d.kind === K.FuncDecl ? d.a!.str : "";
    if (name === "" || writesTo(name, n) === 0) continue;
    n.list.splice(n.list.indexOf(s), 1);
    if (d.a!.a === null || n.list.some(other => other.kind === K.Var && other.num === 1 && other.list[0].a!.str === name)) continue;
    [d.a!.str, d.a!.raw] = ["", SURELY + name];
    takeOver(d, statement("var _0: any = _1;", [named(name, d), d.a!], d));
    d.num = 1;
    n.list.splice(Math.max(n.list.findIndex(other => other.kind !== K.Import && !(other.kind === K.Expr && other.a!.kind === K.Str)), 0), 0, s);
  }
  for (const s of n.kind === K.Program || n.kind === K.Block || n.kind === K.Case ? n.list.slice() : []) {
    const d = s.kind === K.ExportDecl || s.kind === K.ExportDefault ? s.a! : s, name = d.kind === K.ClassDecl ? d.a!.str : "";
    if (name === "" || d.a!.c !== null || d.has(F.Declare) || writesTo(name, n) === 0) continue;
    d.a!.flags &= ~F.Abstract;
    takeOver(d, statement("let _0: any = _1;", [named(name, d), d.a!], d));
    if (s.kind === K.ExportDefault) takeOver(s, s.a!), n.list.push(parseModule("export { it as default };", true).list[0]), (n.list.at(-1)!.list[0].str = name);
    n.list.push(parseModule((s.kind === K.ExportDecl ? "export " : "") + "type " + (name === "default" ? "$default" : name) + " = any;", true).list[0]);
    (n.list.at(-1)!.kind === K.ExportDecl ? n.list.at(-1)!.a! : n.list.at(-1)!).num = 1;
  }
}

/** `arguments.callee`, where the code is not strict. `name`: what a function would be called here */
export function withoutCallee(n: Node, name: string, program: Node): Node {
  if (!enters(n) || n.kind === K.Class || (n.kind === K.Func && isStrict(n.a))) return n;
  const names = (n.kind === K.Decl || n.kind === K.Assign || n.kind === K.AssignPat || (n.kind === K.Prop && !n.has(F.Computed))) && (n.a!.kind === K.Ident || n.a!.kind === K.Str);
  each(n, part => withoutCallee(part, names && part === n.b ? n.a!.str : "", program));
  if (n.kind !== K.Func || n.has(F.Arrow | F.Method | F.Getter | F.Setter) || n.a === null || (n.str !== "" && (declarationsOf(n.str, n) > 1 || writesTo(n.str, program) > 0))) return n;
  const self = n.str || "%callee" + n.pos, visit = (part: Node): Node => (pathOf(part) === "arguments.callee" ? named(self, part) : (enters(part) && (part.kind !== K.Func || part.has(F.Arrow)) && each(part, visit), part));
  visit(n.a);
  if (n.str !== "" || countOf(self, n) === 0) return n;
  n.raw = SURELY + name;
  return statement("((_0: any) => (_1 = _2))(0);", [named(self, n), named(self, n), n], n).a!;
}

/** `delete name`, likewise */
export function withoutDeletedNames(program: Node): void {
  const declared = new Set<string>(AROUND), root = rootIn(program);
  allDeclared(program, declared);
  const visit = (n: Node): Node => {
    if (n.kind === K.Unary && n.op === T.Delete && n.a!.kind === K.Ident) return statement(declared.has(n.a!.str) ? "false;" : "delete _0[_1];", [named(root, n), textOf(n.a!.str, n)], n).a!;
    if (enters(n)) each(n, visit);
    return n;
  };
  visit(program);
}

/** It seems to change a prototype of the library. */
export function patchesLibrary(program: Node): boolean {
  const declared = new Set<string>(), others = new Set<string>();
  allDeclared(program, declared);
  const isBrought = (n: Node, name: string): boolean => (n.kind === K.Decl && n.a!.str === name && n.b?.kind === K.Dot) || partsOf(n).some(part => isBrought(part, name));
  const isOfLibrary = (n: Node): boolean => (CLASSES.has(n.str) || ERRORS.includes(n.str)) && (n.kind === K.Dot || !declared.has(n.str) || isBrought(program, n.str));
  const isIt = (e: Node | null): boolean => {
    const n = bare(e ?? program);
    if (n.kind === K.Ident) return others.has(n.str);
    if (n.kind === K.Logical || n.kind === K.Cond) return partsOf(n).some(isIt);
    return n.kind === K.Dot && n.str === "prototype" && isOfLibrary(bare(n.a!));
  };
  const note = (n: Node): void => {
    if ((n.kind === K.Decl || n.kind === K.Assign) && n.a!.kind === K.Ident && isIt(n.b)) others.add(n.a!.str);
    if (enters(n)) partsOf(n).forEach(note);
  };
  const isThere = (n: Node): boolean => n.kind === K.Dot && isIt(n.a) && bare(n.a!).kind === K.Dot && isStandard(kindOf(bare(bare(n.a!).a!).str), n.str);
  const patches = (n: Node): boolean => {
    if (!enters(n)) return false;
    if (n.kind === K.If && n.a!.kind === K.Unary && n.a!.op === T.Bang && isThere(bare(n.a!.a!))) return n.c !== null && patches(n.c);
    const target = n.kind === K.Assign || n.kind === K.Update || (n.kind === K.Unary && n.op === T.Delete) ? bare(n.a!) : null;
    if ((target?.kind === K.Dot || target?.kind === K.Index) && isIt(target!.a)) return true;
    const f = n.kind === K.Call ? bare(n.a!) : null, isKnown = f?.kind === K.Dot && (["Object", "Reflect"].includes(bare(f!.a!).str) || ["call", "apply", "isPrototypeOf"].includes(f!.str));
    if (f?.kind === K.Dot && f!.str.startsWith("__define") && isIt(f!.a)) return true;
    if (f !== null && (isKnown ? ["defineProperty", "defineProperties", "assign", "set", "deleteProperty", "setPrototypeOf"].includes(f.str) && isIt(n.list.at(0) ?? null) : !LOOKS.some(start => f.str.includes(start)) && n.list.some(isIt))) return true;
    return partsOf(n).some(patches);
  };
  note(program);
  return patches(program);
}

const LOOKS = ["get", "Get", "create", "Create", "has", "Has", "keys", "Keys"];

/** The names stay, and stand for anything. */
export function leaveOutCode(program: Node): void {
  for (const s of program.list.splice(0)) {
    const d = s.kind === K.ExportDecl ? s.a! : s, names = new Set<string>();
    if (d.kind === K.Var || d.kind === K.FuncDecl || d.kind === K.ClassDecl) declaredNames(d, names);
    else if (d.kind === K.ExportDefault) (s.a = statement("$$leftOut();", [], s).a), program.list.push(s);
    else if (d.kind >= K.Import) program.list.push(s);
    for (const name of names) {
      const made = statement("const _0: any = $$leftOut();", [named(name, s)], s), exported = new Node(K.ExportDecl, s.pos);
      exported.a = made;
      program.list.push(d === s ? made : exported);
    }
  }
}

/** A name for the global object */
export function rootIn(program: Node): string {
  const declared = new Set<string>();
  allDeclared(program, declared);
  return ["globalThis", "global", "self"].find(name => !declared.has(name)) ?? "undefined";
}

export function strictIn(n: Node, into: i32[]): void {
  while (n.kind === K.Labeled && (n.a!.kind === K.FuncDecl || (n.a!.kind === K.Labeled && n.a!.a!.kind === K.FuncDecl))) takeOver(n, n.a!.kind === K.Labeled ? n.a! : statement("{ _0; }", [n.a!], n));
  for (const s of n.kind === K.If ? [n.b, n.c] : []) if (s?.kind === K.FuncDecl) takeOver(s!, statement("{ _0; }", [copyOf(s!)], s!));
  if (n.kind === K.Class || (n.kind === K.Func && isStrict(n.a))) into.push(n.pos, n.end);
  else if (enters(n)) for (const part of partsOf(n).sort((a, b) => a.pos - b.pos)) strictIn(part, into);
}

/** Whoever gets `arguments` may change it. */
function givesAway(n: Node): boolean {
  if (!enters(n) || n.kind === K.Class || (n.kind === K.Func && !n.has(F.Arrow))) return false;
  const isIt = (part: Node | null): boolean => part !== null && bare(part).kind === K.Ident && bare(part).str === "arguments", f = n.kind === K.Call || n.kind === K.Tagged ? bare(n.a!) : null;
  const copies = f?.kind === K.Dot && (pathOf(f) === "Array.from" || (f!.str === "call" && bare(f!.a!).kind === K.Dot && bare(f!.a!).str === "slice"));
  const read = n.kind === K.Index || n.kind === K.Spread || (n.kind === K.Dot && n.str === "length") ? n.a : n.kind === K.ForOf ? n.b : copies ? n.list.at(0) : f?.kind === K.Dot && f!.str === "apply" ? n.list.at(1) : null;
  return (f?.kind === K.Index && isIt(f!.a)) || partsOf(n).some(part => !isKeyOf(n, part) && (isIt(part) ? part !== read : givesAway(part)));
}

function isChanged(n: Node, name: string): boolean {
  const target = n.kind === K.Assign || n.kind === K.Update || n.kind === K.ForIn || n.kind === K.ForOf ? n.a : null;
  return enters(n) && ((target !== null && (name === "arguments" || (target.kind !== K.Dot && target.kind !== K.Index)) && uses(target, name)) || partsOf(n).some(part => isChanged(part, name)));
}

function renamed(n: Node, name: string, to: string): Node {
  if (n.kind === K.Import) for (const spec of n.list) if (spec.raw === name) spec.raw = to;
  if (n.kind === K.ExportNamed && !n.has(F.From)) for (const spec of n.list) if (spec.str === name) spec.str = to;
  if (n.kind === K.Enum && n.str === name) n.str = to;
  if (!enters(n) || n.kind === K.Namespace) return n;
  if ((n.kind === K.Ident || n.kind === K.Func || n.kind === K.Class) && n.str === name && !n.has(F.Method | F.Getter | F.Setter)) n.str = to;
  if (n.kind === K.Prop && n.has(F.Shorthand) && n.a!.str === name) (n.flags &= ~F.Shorthand), (n.a = textOf(name, n.a!));
  each(n, part => (isKeyOf(n, part) ? part : renamed(part, name, to)));
  return n;
}

/** What the program declares by a name that the library has gets another. */
export function withoutShadows(program: Node, isGlobal: (name: string) => boolean): void {
  const declared = new Set<string>();
  allDeclared(program, declared);
  const rename = (n: Node, name: string): Node => renamed(n, name, "%own." + name);
  const visit = (n: Node, name: string): Node => {
    if (!enters(n)) return n;
    const isItsOwn = (n.kind === K.Func || n.kind === K.Class) && n.str === name && (n.has(F.Method | F.Getter | F.Setter) || outer.has(n)) && !n.list.some(p => p.kind === K.Param && binds(p, name));
    if ((hides(n, name) && !isItsOwn) || (n.kind === K.Func && hasVar(n.a, name)) || (n.kind === K.Switch && n.list.some(c => hides(c, name)))) return rename(n, name);
    each(n, part => visit(part, name));
    return n;
  };
  const outer = new Set<Node>(program.list.map(s => (s.kind === K.ExportDecl || s.kind === K.ExportDefault ? s.a! : s)).filter(s => s.kind === K.FuncDecl || s.kind === K.ClassDecl).map(s => s.a!));
  const isOfAll = (name: string): boolean => program.list.some(s => (s.kind === K.Import ? s.list.some(spec => spec.raw === name) : binds(s.kind === K.ExportDecl || s.kind === K.ExportDefault ? s.a! : s, name)));
  const merges = (name: string): boolean => program.list.some(s => (s.kind === K.ExportDecl ? s.a! : s).kind === K.Namespace || ((s.kind === K.ExportDecl ? s.a! : s).has(F.Declare) && binds(s.kind === K.ExportDecl ? s.a! : s, name)));
  for (const name of declared) {
    if (!CLASSES.has(name) && !OBJECTS.has(name) && !ERRORS.includes(name) && !OTHERS.includes(name) && !isGlobal(name)) continue;
    if (!isOfAll(name)) visit(program, name);
    else if (!merges(name)) exportApart(program, name), rename(program, name);
  }
}

function exportApart(program: Node, name: string): void {
  for (const s of program.list.slice()) {
    if (s.kind !== K.ExportDecl || !binds(s.a!, name)) continue;
    const names = new Set<string>(), all = new Node(K.ExportNamed, s.pos);
    declaredNames(s.a!, names);
    for (const one of names.add(name)) {
      const spec = new Node(K.ExportSpec, s.pos);
      spec.str = one;
      spec.raw = one;
      all.list.push(spec);
    }
    program.list.splice(program.list.indexOf(s), 1, s.a!, all);
  }
}

function binds(n: Node, name: string): boolean {
  const names = new Set<string>();
  declaredNames(n, names);
  return names.has(name) || (n.kind === K.Enum && n.str === name);
}

function hasVar(n: Node | null, name: string): boolean {
  if (n === null || !sharesScope(n)) return false;
  return (n.kind === K.Var && n.op === T.Var && binds(n, name)) || [n.a, n.b, n.c, n.d, ...n.list].some(part => hasVar(part, name));
}

function keyAsValue(p: Node): void {
  if (p.a!.kind === K.Ident && p.a!.str !== "__proto__") return;
  if (p.a!.kind === K.Ident) p.a = textOf(p.a!.str, p.a!);
  p.flags = (p.flags | F.Computed) & ~F.Shorthand;
}

/** A function expression cannot assign to its own name. */
function keepName(f: Node, name: string, isLaxAt: (pos: i32) => boolean): void {
  const visit = (n: Node): Node => {
    if (!enters(n) || hides(n, name)) return n;
    each(n, visit);
    const isMeant = (n.kind === K.Assign || n.kind === K.Update) && bare(n.a!).kind === K.Ident && bare(n.a!).str === name && (n.kind === K.Update || n.op === T.Assign);
    if (isMeant && isLaxAt(n.pos)) return n.kind === K.Assign ? n.b! : statement("0 / 0;", [], n).a!;
    return isMeant ? statement("(_0, $$isReadonly());", [n.kind === K.Assign ? n.b! : n.a!], n).a! : n;
  };
  if (f.a !== null && !f.list.some(p => binds(p, name))) f.a = visit(f.a);
}

/** A function in the default of a parameter does not see a `var` of the body. */
function setApart(f: Node): void {
  const names = new Set<string>(), isSeen = (n: Node, name: string): boolean => (n.kind === K.Func ? uses(n, name) : enters(n) && partsOf(n).some(part => isSeen(part, name)));
  for (const p of f.list) declaredNames(p, names);
  for (const name of names) {
    if (!hasVar(f.a, name) || !f.list.some(p => isSeen(p, name))) continue;
    renamed(f.a!, name, "%own." + name);
    f.a!.list.unshift(statement("var _0: any = _1;", [named("%own." + name, f), named(name, f)], f));
  }
}

/** Parameters that a default sees before they have a value are variables. */
function settleInside(f: Node): void {
  const namesOf = (all: Node[]): string[] => {
    const names = new Set<string>();
    for (const p of all) declaredNames(p, names);
    return [...names];
  };
  const inPattern = (p: Node | null, name: string): boolean => p !== null && p.kind !== K.Ident && (p.kind === K.AssignPat ? uses(p.b, name) || inPattern(p.a, name) : p.kind === K.Prop ? (p.has(F.Computed) && uses(p.a, name)) || inPattern(p.b, name) : partsOf(p).some(part => inPattern(part, name)));
  const first = f.list.findIndex((p, i) => namesOf(f.list.slice(i)).some(name => uses(p.b, name) || inPattern(p.a, name)));
  if (first < 0 || f.a === null || f.has(F.Star | F.Ctor)) return;
  const all: Node[] = [];
  for (let i = first; i < f.list.length; i++) {
    const p = f.list[i], given = (): Node => named("%given" + i, p), otherwise = p.b !== null && p.a!.kind === K.Ident ? calledAfter(p.b, p.a!.str) : p.b;
    all.push(otherwise === null ? statement("let _0 = _1;", [p.a!, given()], p) : statement("let _0 = _1 === void 0 ? _2 : _3;", [p.a!, given(), otherwise, given()], p));
    f.list[i] = statement(p.has(F.Rest) ? "((..._0: any[]) => 0);" : otherwise === null ? "((_0?: any) => 0);" : "((_0: any = void 0) => 0);", [given()], p).a!.list[0];
  }
  const body = f.a!.kind === K.Block ? f.a! : blockOf([statement("(() => { return _0; });", [f.a!], f).a!.a!.list[0]], f), marks = body.list.filter(s => s.kind === K.Expr && s.a!.kind === K.Str);
  f.flags &= ~F.ExprBody;
  f.a = blockOf([...marks.map(copyOf), ...all, body], f);
  announce(f.a!);
}

function mentionsChain(n: Node): boolean {
  return n.has(F.Optional) || ((n.kind === K.Dot || n.kind === K.Index || n.kind === K.Call || n.kind === K.NonNull) && mentionsChain(n.a!));
}

/** `a: b: for (;;) {}` */
function withOneLabel(n: Node): Node {
  const inner = n.a!;
  const visit = (part: Node): Node => {
    if ((part.kind === K.Break || part.kind === K.Continue) && part.str === n.str) part.str = inner.str;
    if (sharesScope(part)) each(part, visit);
    return part;
  };
  return visit(inner);
}

export function withoutUsing(n: Node): Node {
  if (!enters(n)) return n;
  const isUsing = (s: Node | null): boolean => s?.kind === K.Var && s!.op === T.Using;
  if (n.kind === K.ForOf && isUsing(n.a)) {
    const d = n.a!.list[0], body = statement("{ _0; _1; }", [alone(n.a!, d), n.d!], n.d!);
    d.b = named("%used" + d.pos, d);
    n.a = statement("const _0 = 0;", [named("%used" + d.pos, d)], d);
    n.a.list[0].b = null;
    n.d = body;
  }
  if (n.kind === K.For && isUsing(n.a)) {
    const first = n.a!;
    n.a = null;
    return withoutUsing(statement("{ _0; _1; }", [first, n], n));
  }
  each(n, withoutUsing);
  const stays = (s: Node): boolean => n.kind === K.Program && (s.kind === K.Import || s.kind === K.ExportNamed || !enters(s) || (s.kind === K.Expr && s.a!.kind === K.Str));
  const isShown = (s: Node): boolean => s.kind === K.ExportDecl || s.kind === K.ExportDefault || (s.kind === K.ExportNamed && s.list.length > 0);
  if ((n.kind !== K.Block && n.kind !== K.Program) || !n.list.some(isUsing) || n.list.some(isShown)) return n;
  const all = n.list.splice(0), first = all.find(isUsing)!, rest = new Node(K.Block, first.pos), waits = all.some(s => isUsing(s) && s.has(F.Async)), name = (): Node => named("%resources" + first.pos, first);
  rest.end = n.end;
  for (const s of all) {
    (stays(s) ? n : rest).list.push(s);
    if (!isUsing(s)) continue;
    for (const d of s.list) d.b = statement("$$use(_0, _1, " + s.has(F.Async) + ");", [name(), d.b!], d).a;
    s.op = T.Const;
    s.flags &= ~F.Async;
  }
  n.list.push(statement("const _0 = $$resources();", [name()], first));
  n.list.push(statement("try { _0; } catch (e) { $$failed(_1, e); } finally { " + IN_TURN.replace(waits ? "if" : "if ($$isWaitedFor(it)) await result;", waits ? "if" : "") + " }", [rest, name(), name(), name(), name()], first));
  return n;
}

/** The functions that a block declares are values in variables. */
function hold(block: Node): void {
  const all = block.list.splice(0), isHeld = (s: Node): boolean => s.kind === K.FuncDecl && s.a!.a !== null, names = new Set<string>(all.filter(isHeld).map(s => s.a!.str));
  for (const name of names) block.list.push(statement("let _0: any;", [named(name, block)], block));
  for (const s of all.filter(isHeld)) {
    const f = s.a!, name = f.str;
    [f.raw, f.str] = [name, ""];
    block.list.push(statement("_0 = _1;", [named(name, s), f], s));
  }
  block.list.push(...all.filter(s => s.kind !== K.FuncDecl));
}

/** Closed classes have no prototypes, but marks that stand for them. */
function onlyCompared(n: Node, scope: Node): void {
  const isAsked = (e: Node | null): boolean => e !== null && bare(e).kind === K.Call && bare(e).a!.kind === K.Dot && bare(e).a!.str === "getPrototypeOf" && bare(e).a!.a!.str === "Object" && bare(e).list.length === 1 && bare(e).list[0].kind !== K.Spread;
  const compares = (e: Node): boolean => (e.kind === K.Binary && e.op >= T.EqEq && e.op <= T.NotEqEq) || (e.kind === K.Unary && e.op === T.Bang);
  const escapes = (e: Node, name: string): boolean => partsOf(e).some(part => enters(part) && part !== (e === n ? n.a : null) && !isKeyOf(e, part) && (bare(part).kind === K.Ident ? bare(part).str === name && !compares(e) : escapes(part, name)));
  const isKept = n.kind === K.Decl && n.a!.kind === K.Ident && isAsked(n.b) && !escapes(scope, n.a!.str);
  for (const part of compares(n) ? [n.a, n.b] : isKept ? [n.b] : []) if (isAsked(part)) bare(part!).a = statement("$$markAbove;", [], part!).a;
  for (const part of partsOf(n)) if (enters(part)) onlyCompared(part, n.kind === K.Func ? n : scope);
}

export function withoutOddities(program: Node, isOpened: boolean, holdsAll: boolean, isOfProgram: boolean, words: Set<string>, applies: (top: Node) => boolean, isLaxAt: (pos: i32) => boolean): void {
  const declared = new Set<string>(), isMixed = !program.list.every(applies);
  allDeclared(program, declared);
  const isPrototype = (n: Node | null): boolean => n !== null && bare(n).kind === K.Dot && bare(n).str === "prototype" && CLASSES.has(bare(bare(n).a!).str) && !declared.has(bare(bare(n).a!).str);
  const functions = new Set<string>(program.list.map(s => (s.kind === K.ExportDecl ? s.a! : s)).filter(s => s.kind === K.FuncDecl).map(s => s.a!.str)), stay = new Set<string>();
  const staysFunction = (name: string): boolean => {
    if (functions.delete(name) && writesTo(name, program) === 0 && declarationsOf(name, program) === 1) stay.add(name);
    return stay.has(name);
  };
  const note = (n: Node): Node => {
    if (!enters(n) || (!isOpened && restores(n, n.list.at(1)?.a?.str ?? ""))) return n;
    each(n, note);
    if ((n.kind === K.Dot || n.kind === K.Str) && (n.str === "throw" || n.str === "return" || (n.kind === K.Str ? n.str : n.a!.kind === K.Dot && ["call", "apply", "bind"].includes(n.str) ? n.a!.str : "") === "next")) words.add("tells").add("sends");
    if (n.kind === K.Try && yields(n.d)) words.add("tells").add("sends");
    if (n === bare(n) && n.kind !== K.Dot && n.kind !== K.Binary && [n.a, n.b, n.c, ...n.list].some(isPrototype)) words.add("%prototype taken");
    if (n.kind === K.Call && n.a!.str === "%$$strings") n.a = statement("$$listOfStrings;", [], n).a;
    const gone = n.kind === K.Unary && n.op === T.Delete ? bare(n.a!.kind === K.OptChain ? n.a!.a! : n.a!) : n;
    if (gone !== n || n.str === "deleteProperty") words.add("%deletes " + (gone !== n && gone.kind === K.Dot ? gone.str : gone.kind === K.Index && gone.b!.kind === K.Str ? gone.b!.str : "by key"));
    if (n.str === "prototype" && (n.kind === K.Str || (n.kind === K.Dot && !(bare(n.a!).kind === K.Ident && (declared.has(bare(n.a!).str) ? staysFunction(bare(n.a!).str) : CLASSES.has(bare(n.a!).str)))))) words.add("%asks for a prototype");
    const isUsedUp = (part: Node): boolean => (part === n.a && [K.Dot, K.New, K.Class, K.Call, K.Decl, K.Param, K.Member].includes(n.kind)) || (n.kind === K.Binary && (n.op === T.Instanceof ? part === n.b : n.op >= T.EqEq && n.op <= T.NotEqEq)) || (n.kind === K.Prop && part === n.a && !n.has(F.Shorthand | F.Computed));
    for (const part of partsOf(n)) {
      if (part.kind === K.Ident && !isUsedUp(part)) words.add("%hands on " + part.str);
      if ((part.kind === K.NewTarget || (part.kind === K.Dot && part.str === "constructor")) && !(n.kind === K.Dot && (n.str === "name" || n.str === "prototype")) && n.kind !== K.Binary) words.add("%hands on constructor");
    }
    const stored = n.kind === K.Assign && n.op === T.Assign ? bare(n.a!) : null, value = stored === null ? n : bare(n.b!);
    if (stored?.kind === K.Dot && [K.Func, K.Call, K.Ident, K.Dot].includes(value.kind)) words.add("%replaces " + stored!.str);
    if (stored?.kind === K.Index && stored!.b!.kind !== K.Num && (value.kind === K.Func || (value.kind === K.Call && (value.a!.str === "bind" || value.list.some(e => bare(e).kind === K.Func || (bare(e).kind === K.Index && bare(e).b!.str === stored!.b!.str)))))) words.add("%replaces by key");
    if (n.str === "seal" || n.str === "preventExtensions" || n.str === "defineProperty" || n.str === "defineProperties") words.add("%seals").add("freeze");
    const goesUp = (part: Node): boolean => part.str === "getPrototypeOf" || part.str === "__proto__", isDeep = (part: Node): boolean => goesUp(part) || (part.kind === K.Func && part.has(F.Star)) || (enters(part) && partsOf(part).some(isDeep));
    if (!isMixed || goesUp(n) || ["isPrototypeOf", "toStringTag", "%$$tagOf", "constructor", "Proxy"].includes(n.str) || (n.kind === K.Dot && n.str === "prototype") || (n.str === "Iterator" && n.kind === K.Ident) || (n.kind === K.Binary && n.op === T.Instanceof)) words.add("%kin?");
    if ((n.kind === K.Func && n.has(F.Star)) || (n.kind === K.Dot && ["iterator", "asyncIterator", "keys", "values", "entries", "matchAll"].includes(n.str) && n.a!.str !== "Object") || (n.str === "Iterator" && n.kind === K.Ident)) words.add("%iterators?");
    if ((n.str === "Iterator" && n.kind === K.Ident && !declared.has(n.str)) || (n.kind === K.Call && goesUp(n.a!) && n.list.some(isDeep)) || (n.kind === K.Dot && n.str === "__proto__" && isDeep(n.a!))) words.add("%lends Iterator");
    if (words.has("%kin?") && words.has("%iterators?")) words.add("%iterators").add("sends");
    return n;
  };
  note(program);
  keepEnums(program);
  if (!isOpened && !declared.has("Object")) onlyCompared(program, program);
  const visit = (n: Node): Node => {
    if (!enters(n)) return n;
    if (n.kind === K.As && n.has(IS_TOLD)) return visit(n.a!);
    if (n.kind === K.Switch && sharedByCases(n).size > 0) {
      const made = aheadOfCases(n);
      if (sharedByCases(n).size === 0) return visit(made);
      each(n, visit);
      return made;
    }
    if (n.kind === K.Program || n.kind === K.Block) openEnums(n), openNamespaces(n);
    each(n, part => (n !== program || applies(part) ? visit(part) : part));
    if (n.kind === K.Call && n.a!.str === "%$$renamed" && isOpened) return statement(`Object.defineProperty(_0, "name", { ${n.list[2].str.split(",").map(key => key + ": " + (key === "value" ? "_1" : key === "configurable")).join()} });`, n.list.slice(0, 2), n).a!;
    if (n.kind === K.Dot && n.a!.kind === K.Call && n.a!.a!.str === "%$$mustBeList") n.a = statement("$$listToUse(_0, " + (n.str === "concat" || CHANGING.includes(n.str)) + ");", n.a!.list.slice(), n).a;
    if (n.kind === K.Call && n.a!.kind === K.Dot && n.a!.str === "assign" && bare(n.a!.a!).str === "Object" && !declared.has("Object")) {
      const made = statement("$$assignAll([]);", [], n).a!;
      made.list[0].list.push(...n.list);
      return made;
    }
    if (n.kind === K.Index && n.b!.kind === K.Str && n.b!.str.length < 10 && String(Number(n.b!.str) >>> 0) === n.b!.str) n.b = statement(n.b!.str + ";", [], n.b!).a;
    if (n.kind === K.Call && n.a!.kind === K.Dot && n.a!.str === "from" && n.a!.a!.kind === K.Ident && n.a!.a!.str === "Array" && !declared.has("Array") && n.list.length > 0 && !n.list.some(a => a.kind === K.Spread)) {
      const first = bare(n.list[0]), isCount = first.kind === K.Object && first.list.length === 1 && first.list[0].kind === K.Prop && !first.list[0].has(F.Computed | F.Getter) && first.list[0].a!.str === "length";
      if (!isCount) n.list[0] = statement("$$toCollect(_0);", [n.list[0]], n).a!;
      else n.list[0] = first;
      if (isCount && n.list.length === 1) n.list.push(statement("() => void 0;", [], n).a!);
      if (n.list.length === 3) n.list.push(statement("$$withThis(_0, _1);", n.list.splice(1), n).a!);
    }
    if (n.kind === K.Spread && n.has(WAS_APPLIED) && bare(n.a!).kind !== K.Array) n.a = statement("$$listLike(_0);", [n.a!], n).a;
    if (n.kind === K.Labeled && n.a!.kind === K.Labeled) return withOneLabel(n);
    if (n.kind === K.ObjectPat) for (const p of n.list) if (p.kind === K.Prop && !p.has(F.Computed)) keyAsValue(p);
    if (n.kind === K.Func && n.a?.kind === K.Block) setApart(n);
    if (n.kind === K.FuncDecl && n.has(WAS_VAR)) keepName(n.a!, n.a!.str, isLaxAt);
    if (n.kind === K.Call && n.a!.kind === K.OptChain && !n.has(F.Optional) && (n.a!.a!.kind === K.Dot || n.a!.a!.kind === K.Index) && n.a!.a!.has(F.Optional)) {
      const last = n.a!.a!, made = statement("((it: any, ...a: any[]) => $$calledOn(_0, it, ...a))(_1);", [n.a!, last.a!], n).a!;
      if (!mentionsChain(last.a!) && last.kind === K.Dot) {
        last.a = named(made.a!.list[0].a!.str, n);
        made.list.push(...n.list);
        return made;
      }
    }
    if (n.kind === K.Class && isOpened) for (const m of n.list.filter(each => each.kind === K.Member && each.has(F.Declare))) n.list.splice(n.list.indexOf(m), 1);
    if (n.kind === K.Unary && n.op === T.Delete && bare(n.a!).kind === K.OptChain) {
      const chain = bare(n.a!);
      n.a = chain.a;
      chain.a = n;
      return statement("_0 ?? true;", [chain], n).a!;
    }
    if (n.kind === K.Unary && n.op === T.Delete && bare(n.a!).kind !== K.Dot && bare(n.a!).kind !== K.Index) return statement("(_0, true);", [n.a!], n).a!;
    if (n.kind === K.Unary && n.op === T.Delete) n.a = bare(n.a!);
    if (n.kind === K.Array) for (const [i, e] of n.list.entries()) if (e.kind === K.Omitted) n.list[i] = statement("$$hole();", [], e).a!;
    if (n.kind === K.Func && n.a?.kind === K.Block && !n.has(F.Arrow | F.Ctor)) gather(n);
    if (n.kind === K.Func && n.a?.kind === K.Block) hoist(n, n.a!), freeRest(n);
    if (n.kind === K.Func && n.a?.kind === K.Block && !n.has(F.Arrow | F.Method | F.Getter | F.Setter | F.Async | F.Star)) askForTarget(n);
    if (n.kind === K.Func) settleInside(n);
    if (n.kind === K.Block && holdsAll) hold(n);
    if (n.kind === K.Block) announce(n);
    if (n.kind === K.Dot && n.str === "prototype" && bare(n.a!).kind === K.Ident && bare(n.a!).str === "Object" && !declared.has("Object")) return statement("$$root();", [], n).a!;
    return declared.has("Array") || declared.has("String") ? n : borrow(n, words);
  };
  visit(program);
  if (!isCommonJs(program)) withoutThis(program);
  hoist(program, program, applies);
  if (holdsAll) announce(program);
  else if (program.list.some(s => s.kind === K.Var && s.has(WAS_VAR))) announce(program, s => s.has(WAS_VAR) && applies(s));
  reify(program, isOpened, isOfProgram, words, applies);
}
