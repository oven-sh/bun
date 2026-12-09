"use dough";
// What a module finds out about its surroundings is known ahead.
import { F, K, Node, T } from "./ast.ts";
import { parseModule } from "./parser.ts";
import { each } from "./plainer.ts";
import { asksThis } from "./subset.ts";
import { REQUIRE, isCommonJs } from "./printed.ts";
import { canBeImported } from "./reified.ts";
import { ABSENT, allDeclared, becomeValue, copyOf, countOf, importOf, mayBeUsedEarly, named, partsOf, pathOf, statement, takeOver } from "./sugar.ts";

const ROOTS = ["globalThis", "global", "self"];
const OBJECTS = "Bun crypto navigator performance process Reflect JSON Math Atomics WebAssembly console Intl process.env process.versions process.stdout process.stderr crypto.subtle Object.prototype Array.prototype";
const FUNCTIONS =
  "atob btoa clearImmediate clearInterval clearTimeout fetch queueMicrotask setImmediate setInterval setTimeout structuredClone require File Blob Buffer Request Response TextDecoder TextEncoder " +
  "AbortController AbortSignal CustomEvent DOMException Event EventTarget FormData Headers MessageChannel ReadableStream TransformStream WritableStream URL URLSearchParams WebSocket Worker " +
  "ArrayBuffer SharedArrayBuffer DataView AggregateError SuppressedError Proxy Int8Array Int16Array Int32Array Uint8Array Uint8ClampedArray Uint16Array Uint32Array Float32Array Float64Array " +
  "BigInt64Array BigUint64Array Date Error TypeError RangeError SyntaxError Map Set WeakMap WeakSet WeakRef FinalizationRegistry Object Function Array RegExp String Number Boolean Promise BigInt Symbol " +
  "performance.now performance.mark performance.measure process.emitWarning process.nextTick process.hrtime process.cwd process.exit process.on process.memoryUsage process.uptime " +
  "console.log console.warn console.error console.info console.debug console.trace crypto.getRandomValues crypto.randomUUID Date.now Error.captureStackTrace Symbol.for Buffer.from Buffer.isBuffer " +
  "Object.assign Object.create Object.entries Object.freeze Object.fromEntries Object.hasOwn Object.is Object.keys Object.values Object.defineProperty Object.getPrototypeOf Object.setPrototypeOf " +
  "Object.getOwnPropertyNames Object.getOwnPropertySymbols Object.getOwnPropertyDescriptor Array.from Array.isArray Array.of ArrayBuffer.isView Reflect.ownKeys Reflect.apply " +
  "Number.isFinite Number.isInteger Number.isNaN Number.isSafeInteger Math.imul Math.clz32 Math.fround Math.trunc Math.sign Math.log2 Math.hypot String.fromCodePoint String.fromCharCode " +
  "Object.prototype.toString Object.prototype.hasOwnProperty Object.prototype.propertyIsEnumerable";
const SYMBOLS = "iterator asyncIterator dispose asyncDispose toPrimitive toStringTag hasInstance species";
const types = new Map<string, string>();
for (const name of [...ROOTS, ...OBJECTS.split(" ")]) types.set(name, "object");
for (const name of FUNCTIONS.split(" ")) types.set(name, "function");
for (const name of SYMBOLS.split(" ")) types.set("Symbol." + name, "symbol");

function declaresVar(n: Node): boolean {
  return (n.kind === K.Var && n.op === T.Var) || (n.kind !== K.Func && partsOf(n).some(declaresVar));
}

export function writesTo(name: string, n: Node): int {
  const target = n.kind === K.Assign || n.kind === K.Update || n.kind === K.ForOf || n.kind === K.ForIn ? n.a! : null;
  const isIt = target !== null && target.kind !== K.Dot && target.kind !== K.Index && target.kind !== K.Var && countOf(name, target) > 0;
  return (isIt ? 1 : 0) + partsOf(n).reduce<int>((sum, part) => sum + writesTo(name, part), 0);
}

export function declarationsOf(name: string, n: Node): int {
  const isIt = n.kind === K.Decl || n.kind === K.Param ? countOf(name, n.a!) > 0 : n.kind === K.Try ? n.b !== null && countOf(name, n.b) > 0 : n.kind === K.ImportSpec ? n.raw === name : (n.kind === K.Func || n.kind === K.Class || n.kind === K.Enum) && n.str === name;
  return (isIt ? 1 : 0) + partsOf(n).reduce<int>((sum, part) => sum + declarationsOf(name, part), 0);
}

function missesOwner(name: string, path: string, n: Node): boolean {
  if (!["performance.m", "process.on", "crypto.", "Object.prototype."].some(start => path.replace("globalThis.", "").startsWith(start))) return false;
  return ((n.kind === K.Call || n.kind === K.Tagged) && pathOf(n.a) === name) || partsOf(n).some(part => missesOwner(name, path, part));
}

function bare(n: Node): Node {
  return n.kind === K.As || n.kind === K.NonNull ? bare(n.a!) : n;
}

/** `(() => { const C = function () {}; C.prototype = Object.create(null); return C; })()` */
function makesHeirs(n: Node): boolean {
  const body = n.kind === K.Call && n.list.length === 0 && n.a!.kind === K.Func ? n.a!.a : null;
  if (body?.kind !== K.Block || body!.list.length !== 3 || body!.list[0].kind !== K.Var || body!.list[1].kind !== K.Expr || body!.list[2].kind !== K.Return) return false;
  const made = body!.list[0].list[0], f = made.b === null ? null : bare(made.b), set = body!.list[1].a!, to = set.kind === K.Assign ? bare(set.b!) : null, name = pathOf(made.a);
  const isEmpty = f?.kind === K.Func && !f!.has(F.Arrow) && f!.list.length === 0 && f!.a!.list.length === 0;
  return isEmpty && pathOf(set.a) === name + ".prototype" && to?.kind === K.Call && pathOf(to!.a) === "Object.create" && to!.list.at(0)?.kind === K.Null && pathOf(body!.list[2].a) === name;
}

const PLACES = new Map<string, string>([["url", "url"], ["path", "path"], ["filename", "path"], ["__filename", "path"], ["dir", "directory"], ["dirname", "directory"], ["__dirname", "directory"], ["file", "file"]]);
const OF_META = ["url", "path", "filename", "dir", "dirname", "file", "main", "env"], LACKED = ["require", "resolve", "resolveSync"];
const BUILT_IN =
  " assert assert/strict async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns dns/promises domain events fs fs/promises http http2 https inspector inspector/promises module net os path path/posix path/win32 perf_hooks process punycode" +
  " querystring readline readline/promises repl stream stream/consumers stream/promises stream/web string_decoder timers timers/promises tls trace_events tty url util util/types v8 vm wasi worker_threads zlib node-fetch isomorphic-fetch abort-controller utf-8-validate ";

/** What `require("fs")` or `await import("fs")` asks for, if that is built in */
function askedBy(e: Node | null, declared: Set<string>): string {
  const n = e === null ? null : bare(e), call = n?.kind === K.Await ? n!.a : n;
  const what = n?.kind === K.Await ? (call!.kind === K.ImportCall ? call!.a : null) : call?.kind === K.Call && ["require", REQUIRE, "process.getBuiltinModule"].includes(pathOf(call!.a)) && !declared.has(pathOf(call!.a).split(".")[0]) ? call!.list.at(0) : null;
  return what?.kind === K.Str && canBeAsked(what!.str) ? what!.str : "";
}

export function canBeAsked(spec: string): boolean {
  return BUILT_IN.includes(" " + spec.replace("node:", "") + " ");
}

export function withoutMadeRequire(program: Node): void {
  const made = program.list.findIndex(s => s.kind === K.Var && s.list.length === 1 && s.list[0].a!.str === "require" && pathOf(s.list[0].b?.a ?? null).endsWith("createRequire"));
  if (made >= 0) program.list.splice(made, 1);
}

class Probes {
  private readonly known = new Set<Node>();
  private readonly aliases = new Map<string, Node>();

  private readonly declared = new Set<string>();
  private readonly imports: Node[] = [];
  private readonly patched = new Set<string>();
  private readonly isWrapped: boolean;
  private isSpelled = false;
  private mayExportNothing = false;

  constructor(
    private readonly program: Node,
    /** The way from the directory of the main module, or nothing if this is it */
    private readonly place: string,
    private readonly isChanged: (module: string) => boolean,
  ) {
    withoutMadeRequire(program);
    allDeclared(program, this.declared);
    this.isWrapped = isCommonJs(program);
    const look = (n: Node): void => {
      this.isSpelled ||= (n.kind === K.Str || n.kind === K.Dot || n.kind === K.Prop) && ABSENT.includes((n.kind === K.Prop ? n.a! : n).str);
      this.mayExportNothing ||= n.kind === K.Assign && pathOf(n.a) === "module.exports" && ![K.Object, K.Func, K.Class, K.New, K.Array, K.Ident].includes(bare(n.b!).kind);
      if (n.kind === K.Assign && bare(n.a!).kind === K.Dot) this.patched.add(pathOf(n.a).replace("globalThis.", ""));
      partsOf(n).forEach(look);
    };
    look(program);
  }

  private typeOf(n: Node): string {
    const [head, ...rest] = pathOf(n).split("."), alias = this.aliases.get(head);
    const path = alias === undefined ? [head, ...rest] : [...pathOf(alias).split("."), ...rest];
    const whole = (ROOTS.includes(path[0]) && path.length > 1 ? path.slice(1) : path).join(".");
    return this.declared.has(path[0]) || this.patched.has(whole) ? "" : (types.get(whole) ?? "");
  }

  /** What `typeof` says of a name that depends on who runs the module, and how */
  private typeOfAround(n: Node): string {
    if (n.kind !== K.Ident || this.declared.has(n.str)) return "";
    if (n.str === "module" || n.str === "exports") return this.isWrapped ? "object" : "undefined";
    return ABSENT.includes(n.str) && !this.isSpelled ? "undefined" : "";
  }

  /** Nobody asks for what the main module exports. */
  private unwrap(): void {
    const { program } = this, isAround = (name: string): boolean => (name === "module" || name === "exports") && !this.declared.has(name);
    const atTop = (n: Node): Node => (n.kind === K.This ? named("exports", n) : (n.kind < K.TypeAlias && n.kind !== K.Class && (n.kind !== K.Func || n.has(F.Arrow)) && each(n, atTop), n));
    const isGiven = (n: Node): boolean => n.kind === K.Expr && n.a!.kind === K.Assign && n.a!.op === T.Assign && bare(n.a!.a!).kind === K.Dot && isAround(pathOf(n.a!.a).split(".")[0]);
    const count = (n: Node): int => (isGiven(n) ? 1 : 0) + partsOf(n).reduce<int>((sum, part) => sum + count(part), 0);
    const asksMore = (n: Node): boolean => (n.kind === K.Dot && pathOf(n.a) === "module" && n.str !== "exports") || partsOf(n).some(asksMore);
    const drop = (n: Node): void => {
      if (isGiven(n)) n.a = statement("void _0;", [n.a!.b!], n).a;
      partsOf(n).forEach(drop);
    };
    if (!isAround("module") || !isAround("exports") || asksMore(program)) return;
    atTop(program);
    const all = countOf("module", program) + countOf("exports", program);
    if (all === count(program)) drop(program);
    else program.list.splice(program.list.findIndex(s => s.kind !== K.Import && !(s.kind === K.Expr && s.a!.kind === K.Str)), 0, statement("const _0: any = { exports: {} }, _1: any = _2.exports;", [named("module", program), named("exports", program), named("module", program)], program));
  }

  private truthOf(n: Node): boolean | null {
    if (this.isWrapped && !this.mayExportNothing && pathOf(n) === "module.exports" && !this.declared.has("module")) return true;
    return this.known.has(n) && (n.kind === K.True || n.kind === K.False) ? n.kind === K.True : this.typeOf(n) !== "" ? true : null;
  }

  private settle(n: Node, text: string): void {
    becomeValue(n, text, []);
    this.known.add(n);
  }

  private replace(n: Node, by: Node): void {
    if (this.known.has(by)) this.known.add(n);
    [n.pos, n.end] = [by.pos, by.end];
    n.more().targs.push(...by.targs);
    n.more().list2.push(...by.list2);
    takeOver(n, by);
  }

  private compare(n: Node): void {
    const a = n.a!, b = n.b!, isSame = n.op === T.EqEq || n.op === T.EqEqEq, isNothing = (e: Node): boolean => e.kind === K.Null || (pathOf(e) === "undefined" && !this.declared.has("undefined"));
    if (a.kind === K.Str && b.kind === K.Str && (this.known.has(a) || this.known.has(b))) this.settle(n, String((a.str === b.str) === isSame));
    else if ((isNothing(b) && this.typeOf(a) !== "") || (isNothing(a) && this.typeOf(b) !== "")) this.settle(n, String(!isSame));
  }

  private spellMeta(n: Node): boolean {
    const isMeta = (e: Node | null): boolean => e !== null && bare(e).kind === K.ImportMeta, all = [...OF_META, ...LACKED];
    if ((n.kind === K.Assign || n.kind === K.Update || (n.kind === K.Unary && n.op === T.Delete)) && isMeta(bare(n.a!).a)) return true;
    if (n.kind === K.Dot && isMeta(n.a)) return !all.includes(n.str) && (becomeValue(n, "void 0", []), true);
    if (n.kind === K.Unary && n.op === T.Typeof && isMeta(n.a)) return becomeValue(n, '"object"', []), true;
    if (n.kind === K.Binary && n.op === T.In && n.a!.kind === K.Str && isMeta(n.b)) return becomeValue(n, String(all.includes(n.a!.str)), []), true;
    const names = n.kind === K.Decl && n.a!.kind === K.ObjectPat && isMeta(n.b) ? n.a!.list.map(p => (p.kind === K.Prop && !p.has(F.Computed) ? p.a!.str : "")) : [""];
    const read = (name: string): Node => {
      const dot = statement("_0.it;", [new Node(K.ImportMeta, n.pos)], n).a!;
      dot.str = name;
      this.locate(dot);
      return dot;
    };
    if (names.every(name => OF_META.includes(name))) n.b = statement("({ " + names.map((name, i) => name + ": _" + i).join() + " });", names.map(read), n.b!).a;
    if (n.kind !== K.ImportMeta || this.declared.has("Object")) return false;
    becomeValue(n, "Object.defineProperties(Object.create(null), { " + [...OF_META.map((name, i) => name + ": { value: _" + i + " }"), ...LACKED.map(name => name + ": { get: () => $$unreached(0) }")].join() + " })", OF_META.map(read));
    return true;
  }

  private locate(n: Node): void {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace && n.kind !== K.ExportDecl && n.kind !== K.ExportDefault) return;
    if (n.kind === K.Dot && bare(n.a!).kind === K.ImportMeta) n.a = bare(n.a!);
    if (this.spellMeta(n)) return;
    const isMeta = n.kind === K.Dot && n.a!.kind === K.ImportMeta, way = isMeta || (n.kind === K.Ident && n.str.startsWith("__") && !this.declared.has(n.str)) ? PLACES.get(n.str) : undefined;
    const isFree = !this.declared.has("require") && !this.declared.has("module"), sides = n.kind === K.Binary && n.op >= T.EqEq && n.op <= T.NotEqEq ? [pathOf(n.a), pathOf(n.b)] : [], isStrict = n.op === T.EqEqEq || n.op === T.NotEqEq;
    if (way !== undefined) becomeValue(n, "$$" + way + "Of(" + JSON.stringify(this.place) + ")", []);
    else if (isMeta && n.str === "env" && !this.declared.has("process")) n.a = named("process", n);
    else if (isMeta) return;
    else if (isFree && sides.includes("require.main") && sides.includes("module")) this.settle(n, String((this.place === "") === (n.op === T.EqEq || n.op === T.EqEqEq)));
    else if (n.kind === K.New && pathOf(n.a) === "Object" && !this.declared.has("Object")) (n.kind = K.Call), n.list.forEach(part => this.locate(part));
    else if (sides.length > 0 && isStrict && this.wraps(n.a!, n.b!) !== this.wraps(n.b!, n.a!)) becomeValue(n, (n.op === T.EqEqEq ? "" : "!") + "$$isObject(_0)", [this.wraps(n.a!, n.b!) ? n.b! : n.a!]);
    else if ((n.kind === K.New || n.kind === K.Call) && pathOf(n.a) === "Buffer" && this.isOfNode("Buffer") && n.list.length > 0) (n.kind = K.Call), (n.a = named("%$$bufferOf", n)), n.list.forEach(part => this.locate(part));
    else if (n.kind === K.Call && pathOf(n.a) === "Buffer.isBuffer" && n.list.length === 1 && pathOf(n.list[0]) !== "" && this.isOfNode("Buffer") && !this.patched.has("Buffer.isBuffer")) becomeValue(n, "_0 instanceof _1", [n.list[0], n.a!.a!]);
    else if (n.kind === K.Dot && n.str === "custom" && this.isFrom("util", n.a!, ["inspect", "promisify"]) && !this.declared.has("Symbol")) becomeValue(n, "_0.for(" + JSON.stringify("nodejs.util." + n.a!.str + ".custom") + ")", [named("Symbol", n)]);
    else if (n.str === "captureRejectionSymbol" && (n.kind === K.Ident || n.kind === K.Dot) && (this.isFrom("events", n, [n.str]) || (n.kind === K.Dot && this.isFrom("events", n.a!, ["EventEmitter"]))) && !this.declared.has("Symbol")) becomeValue(n, '_0.for("nodejs.rejection")', [named("Symbol", n)]);
    else if (n.kind === K.Call && n.a!.kind === K.Dot && n.a!.str === "native" && n.list.length === 1 && this.isFrom("fs", n.a!.a!, ["realpathSync"])) this.locate(n.list[0]), becomeValue(n, "$$unfailing(path => _0(path), _1)", [n.a!.a!, n.list[0]]);
    else if (n.kind === K.Var && n.op === T.Const && n.list.length === 1 && askedBy(n.list[0].b, this.declared) !== "" && this.importInstead(n)) return;
    else if (n.kind === K.Call && askedBy(n, this.declared) !== "") this.nameInstead(n);
    else if (n.kind === K.ImportCall && n.a!.kind === K.Str && canBeAsked(n.a!.str) && n.b === null && n.str === "") this.spaceInstead(n);
    else for (const part of (n.kind === K.Prop || n.kind === K.Member) && !n.has(F.Computed) ? partsOf(n).filter(it => it !== n.a || n.has(F.Shorthand)) : partsOf(n)) this.locate(part);
  }

  /** One of these functions of that module */
  private isFrom(module: string, f: Node, names: string[]): boolean {
    const local = (f.kind === K.Dot ? f.a! : f).str, isIt = (spec: Node): boolean => spec.raw === local && (f.kind === K.Dot ? spec.str === "*" || spec.str === "default" : spec.str === local);
    return names.includes(f.str) && this.isOwn(local) && this.program.list.some(s => s.kind === K.Import && s.str.replace("node:", "") === module && s.list.some(isIt));
  }

  private isOfNode(name: string): boolean {
    return !this.declared.has(name) || (this.isOwn(name) && this.program.list.some(s => s.kind === K.Import && s.str.startsWith("node:") && s.list.some(spec => spec.raw === name && spec.str === name)));
  }

  /** `Object(x)` and `x` */
  private wraps(call: Node, x: Node): boolean {
    return call.kind === K.Call && pathOf(call.a) === "Object" && !this.declared.has("Object") && x.kind === K.Ident && call.list.length === 1 && pathOf(call.list[0]) === x.str;
  }

  private importInstead(s: Node): boolean {
    const { a: into, b: from } = s.list[0], isPlain = (p: Node): boolean => p.kind === K.Prop && !p.has(F.Computed) && p.a!.kind === K.Ident && p.b!.kind === K.Ident && this.isOwn(p.b!.str);
    if (into!.kind === K.Ident ? !this.isOwn(into!.str) : into!.kind !== K.ObjectPat || !into!.list.every(isPlain)) return false;
    if (into!.kind !== K.Ident && bare(from!).kind !== K.Await && this.isChanged(askedBy(from, this.declared))) return false;
    if (!canBeImported(this.program, s)) return false;
    const names = into!.kind === K.Ident ? (bare(from!).kind === K.Await ? "* as " : "") + into!.str : "{" + into!.list.map(p => p.a!.str + " as " + p.b!.str).join() + "}";
    const made = importOf(names, askedBy(from, this.declared));
    for (const it of [made, ...made.list]) [it.pos, it.end] = [s.pos, s.end];
    made.num = bare(from!).kind === K.Await ? 0 : 1;
    this.imports.push(made);
    takeOver(s, bare(from!).kind === K.Await ? statement("$$imported(await null);", [], s) : new Node(K.Empty, s.pos));
    return true;
  }

  /** Nobody can tell when a module of Node is evaluated. */
  private nameInstead(call: Node): void {
    const from = askedBy(call, this.declared), name = "%own.required_" + from.replace("node:", "").replaceAll("/", "_");
    if (!this.imports.some(s => s.list[0].raw === name)) this.imports.push(importOf(name, from));
    takeOver(call, named(name, call));
  }

  private spaceInstead(n: Node): void {
    const all = statement("_0(_1);", [named(REQUIRE, n), n.a!], n).a!, name = JSON.stringify(n.a!.str.replace("node:", ""));
    this.nameInstead(all);
    becomeValue(n, "$$importingNode(" + name + ", _0)", [all]);
  }

  private fold(n: Node): void {
    if (n.kind >= K.TypeAlias && n.kind !== K.Namespace) return;
    for (const part of partsOf(n)) this.fold(part);
    const truth = n.kind === K.Unary || n.kind === K.Logical || n.kind === K.Cond || n.kind === K.If ? this.truthOf(n.a!) : null;
    if (n.kind === K.Unary && n.op === T.Typeof && this.typeOf(n.a!) !== "") this.settle(n, JSON.stringify(this.typeOf(n.a!)));
    else if (n.kind === K.Unary && n.op === T.Typeof && this.typeOfAround(bare(n.a!)) !== "") this.settle(n, JSON.stringify(this.typeOfAround(bare(n.a!))));
    else if (n.kind === K.Binary && n.op >= T.EqEq && n.op <= T.NotEqEq) this.compare(n);
    else if (truth === null) return;
    else if (n.kind === K.Unary && n.op === T.Bang) this.settle(n, String(!truth));
    else if (n.kind === K.Logical) this.replace(n, n.op === T.Nullish || truth === (n.op === T.OrOr) ? n.a! : n.b!);
    else if (n.kind === K.Cond) this.replace(n, truth ? n.b! : n.c!);
    else if (n.kind === K.If && !declaresVar(n)) this.replace(n, (truth ? n.b : n.c) ?? new Node(K.Empty, n.pos));
  }

  private substitute(n: Node, name: string, by: Node): Node {
    if (n.kind === K.TTypeof && n.str.split(".")[0] === name) n.str = pathOf(by).replace("globalThis.", "") + n.str.slice(name.length);
    if (n.kind === K.Prop && n.has(F.Shorthand) && pathOf(n.b) === name) (n.a = copyOf(n.a!)), (n.flags &= ~F.Shorthand);
    const key = (n.kind === K.Prop || n.kind === K.Member || n.kind === K.TMember) && !n.has(F.Computed) ? n.a : null;
    if (n.kind !== K.Ident || n.str !== name) return each(n, part => (part === key ? part : this.substitute(part, name, by))), n;
    const at = (part: Node): Node => {
      const made = named(part.str, n);
      if (part.kind === K.Dot) (made.kind = K.Dot), (made.a = at(bare(part.a!)));
      return made;
    };
    return at(by);
  }

  private isOwn(name: string): boolean {
    return name !== "" && declarationsOf(name, this.program) === 1 && !this.program.list.some(s => (s.kind === K.ExportNamed && s.list.some(it => it.str === name)) || (s.kind === K.ExportDefault && pathOf(s.a) === name));
  }

  asGlobal(s: Node, words: Set<string>): void {
    const whole = s.str === "bun" ? "Bun" : s.str.replace("node:", "");
    if (declarationsOf(whole, this.program) !== s.list.filter(spec => spec.raw === whole).length) return;
    for (const spec of s.list.filter(it => !it.has(F.TypeOnly) && it.str !== "Console" && this.isOwn(it.raw))) {
      s.list.splice(s.list.indexOf(spec), 1);
      if (spec.str !== "default") words.add("%imports " + whole + "." + spec.str);
      if (spec.raw !== whole) this.substitute(this.program, spec.raw, spec.str === "default" || spec.str === "*" ? named(whole, s) : statement("_0." + spec.str + ";", [named(whole, s)], s).a!);
    }
    if (s.list.length === 0) takeOver(s, new Node(K.Empty, s.pos));
  }

  private withoutHeirs(s: Node): void {
    const d = s.list[0], name = pathOf(d.a), all: Node[] = [];
    if (s.op !== T.Const || s.list.length > 1 || d.b === null || !makesHeirs(bare(d.b)) || !this.isOwn(name)) return;
    const find = (n: Node): void => void (n.kind === K.New && pathOf(n.a) === name && n.list.length === 0 ? all.push(n) : partsOf(n).forEach(find));
    find(this.program);
    if (countOf(name, this.program) !== all.length + 1) return;
    for (const n of all) becomeValue(n, "Object.create($$heirs)", []);
    takeOver(s, new Node(K.Empty, s.pos));
  }

  /** `const { a, b } = Math` */
  private takeApart(s: Node): void {
    const parts = s.list.flatMap<Node>(d => {
      const isPlain = (p: Node): boolean => p.kind === K.Prop && !p.has(F.Computed) && p.a!.kind === K.Ident && p.b!.kind === K.Ident && types.has(pathOf(d.b) + "." + p.a!.str);
      if (d.a!.kind !== K.ObjectPat || d.b === null || this.typeOf(d.b) === "" || !d.a!.list.every(isPlain)) return [d];
      return d.a!.list.map(p => {
        const one = new Node(K.Decl, p.pos);
        one.end = p.end;
        one.a = p.b;
        one.b = named(p.a!.str, p);
        one.b.kind = K.Dot;
        one.b.a = d.b;
        return one;
      });
    });
    s.list.length = 0;
    s.list.push(...parts);
  }

  run(): void {
    const { program, aliases } = this, waiting = new Map<string, Node>();
    for (const s of program.list) this.locate(s);
    for (const s of this.imports) program.list.splice(program.list[0].a?.kind === K.Str ? 1 : 0, 0, s);
    for (const s of program.list) {
      const ready = [...waiting].filter(([name]) => s.kind === K.If && writesTo(name, s.a!) === 0 && writesTo(name, s) === writesTo(name, program));
      for (const [name, by] of ready) aliases.set(name, by);
      if (ready.length > 0) this.fold(s.a!);
      for (const [name] of ready) aliases.delete(name);
      this.fold(s);
      for (const [name, by] of ready) if (writesTo(name, program) === 0) aliases.set(name, by);
      if (s.kind !== K.Var || s.has(F.Declare)) continue;
      this.withoutHeirs(s);
      this.takeApart(s);
      for (const d of s.list) {
        const name = d.a!.kind === K.Ident ? d.a!.str : "";
        if (d.b !== null && this.typeOf(d.b) !== "" && this.isOwn(name) && !(asksThis(bare(d.b)) && bare(d.b).a!.str !== "Array") && !missesOwner(name, pathOf(d.b), program) && !mayBeUsedEarly(name, s, program)) (writesTo(name, program) === 0 ? aliases : waiting).set(name, bare(d.b));
      }
    }
    if (this.isWrapped && this.place === "") this.unwrap();
    if (aliases.size + this.known.size === 0) return;
    this.declared.clear();
    allDeclared(program, this.declared);
    for (const [name, by] of aliases) {
      const path = pathOf(by).split(".");
      if (this.declared.has(path[0]) || this.declared.has(path.at(ROOTS.includes(path[0]) ? 1 : 0) ?? "")) continue;
      const s = program.list.find(it => it.kind === K.Var && it.list.some(d => pathOf(d.a) === name))!;
      s.list.splice(s.list.findIndex(d => pathOf(d.a) === name), 1);
      if (s.list.length === 0) takeOver(s, new Node(K.Empty, s.pos));
      this.substitute(program, name, by);
    }
    this.fold(program);
  }
}

/** These modules are the globals of their names. */
export function withoutImportedGlobals(program: Node, words: Set<string>, isOfProgram: boolean): void {
  const all = program.list.filter(s => s.kind === K.Import && !s.has(F.TypeOnly) && ["process", "console", "bun"].includes(s.str.replace("node:", ""))), isFirst = (s: Node): boolean => s.list.some(it => s.str.endsWith(it.raw.replace("Bun", "bun")));
  for (const s of [...all.filter(isFirst), ...all.filter(it => !isFirst(it))]) new Probes(program, "", () => false).asGlobal(s, isOfProgram ? words : new Set<string>());
  const look = (n: Node, around: Node): void => {
    const on = n.kind === K.Assign || n.kind === K.Update || (n.kind === K.Unary && n.op === T.Delete) ? bare(n.a!) : null, owner = pathOf(on?.a).replace("globalThis.", "");
    if (owner === "process" || owner === "console") words.add("%sets " + owner + "." + (on!.kind === K.Dot ? on!.str : "*")).add("%sets " + owner);
    const isRead = around.kind === K.Dot || around.kind === K.Unary || (around.kind === K.Decl && around.a!.kind === K.ObjectPat);
    if (n.kind === K.Ident && (n.str === "process" || n.str === "console") && !isRead) words.add("%sets " + n.str + ".*").add("%sets " + n.str);
    const key = (n.kind === K.Prop || n.kind === K.Member) && !n.has(F.Computed) ? n.a : null;
    for (const part of n.kind < K.TypeAlias ? partsOf(n) : []) if (part !== key) look(part, n === bare(n) ? n : around);
  };
  if (isOfProgram) look(program, program);
}

/** What has been imported by its name stays as it was. */
export function hasChangedImports(words: Set<string>): boolean {
  const isSet = (path: string): boolean => words.has("%sets " + path.replace(".*", "")) || words.has("%sets " + path.split(".")[0] + ".*");
  return [...words].some(word => word.startsWith("%imports ") && isSet(word.slice(9)));
}

export function withoutProbes(program: Node, declared: Set<string>, place: string, isChanged: Own<(module: string) => boolean>): void {
  new Probes(program, place, isChanged).run();
  declared.clear();
  allDeclared(program, declared);
}
