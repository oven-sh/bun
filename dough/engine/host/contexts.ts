"use dough";
import { atom, EMPTY, stackGuard, weakPairs } from "dough";
import { K, SyntaxErr } from "../../compiler/ast.ts";
import type { Node } from "../../compiler/ast.ts";
import { parse, parseDynamicFunction } from "../../compiler/parser.ts";
import { ProxyObject } from "../builtins/proxy.ts";
import * as E from "../index.ts";
import { JSObject, Loose, O, P, Prop, realm } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { installIntl } from "./builtins.ts";
import { withGlobal } from "./renewal.ts";
import { installShadowRealm } from "./shadow-realm.ts";
import { holdInterruptions, takeInterruption } from "./signals.ts";
import { callback, expose, misplaced, newError, strings, text } from "./system.ts";

function lookUp(from: JSObject, key: Key): Prop {
  for (let o: JSObject | null = from; o !== null; o = o.getProto()) {
    const p = o instanceof ProxyObject ? new Prop(o.get(key, from), P.All) : o.getOwn(key);
    if (p.value !== EMPTY) return p;
  }
  return E.missing();
}

function isDeclared(from: JSObject, key: Key): boolean {
  let left = MOST_NESTED;
  for (let o: JSObject | null = from; o !== null && left-- > 0; o = o.getProto()) if (o.getOwn(key).value !== EMPTY) return true;
  return false;
}

/** A proxy without a trap for it has what its target has. */
function valueIn(from: JSObject, key: Key, receiver: JSObject): JS | Empty {
  stackGuard();
  for (let o: JSObject | null = from; o !== null; o = o.getProto()) {
    if (o instanceof ProxyObject) return o.getIfThere(key, receiver, target => valueIn(target, key, receiver));
    if (o instanceof ContextGlobal) return o.find(key);
    const p = o.getOwn(key);
    if (p.value !== EMPTY) return (p.flags & P.Accessor) === 0 ? p.value : E.callGetter(p.value, receiver);
  }
  return EMPTY;
}

const MOST_NESTED = 500;

function isFixed(o: JSObject, key: Key): boolean {
  const p = o.getOwn(key);
  return p.value !== EMPTY && (p.flags & (P.Configurable | P.Writable)) === 0;
}

/** The global object of a context. `sandbox` comes first, and `builtins` has a copy of what scripts assign. */
export class ContextGlobal extends E.OtherGlobal {
  private readonly depth: int;

  constructor(
    readonly sandbox: JSObject,
    readonly builtins: JSObject,
  ) {
    super(E.rootShape(builtins.getProto()).special());
    this.flags = O.Exotic | O.Extensible;
    this.depth = sandbox instanceof ContextGlobal ? sandbox.depth + 1 : 0;
  }

  private guard(): void {
    stackGuard();
    if (this.depth > MOST_NESTED) E.throwRange("Maximum call stack size exceeded.");
  }

  isExoticAsProto(): boolean {
    return true;
  }

  setProto(proto: JSObject | null): boolean {
    return super.setProto(proto) && this.builtins.setProto(proto);
  }

  getOwn(key: Key): Prop {
    this.guard();
    const p = this.sandbox.getOwn(key);
    return p.value !== EMPTY ? p : this.builtins.getOwn(key);
  }

  /** What counts as declared is up to the global object of who calls. */
  define(key: Key, desc: E.Desc): boolean {
    this.guard();
    const here = realm.global instanceof ContextGlobal ? realm.global.builtins : realm.global;
    if (isFixed(here, key)) return this.builtins.define(key, desc);
    if (desc.isAccessor() || (isDeclared(this.sandbox, key) && !here.hasOwn(key))) return this.sandbox.define(key, desc);
    if (!this.sandbox.define(key, desc)) return false;
    const now = this.sandbox.getOwn(key);
    if (now.value === EMPTY) return this.builtins.define(key, desc);
    const flags = (now.flags & P.All & ~desc.has) | (desc.flags & desc.has & P.All);
    const hasValue = (desc.has & E.Has.Value) !== 0;
    const isNews = !hasValue || flags !== (now.flags & P.All) || !E.sameValue(now.value, desc.value);
    if (desc.has !== 0 && isNews && (now.flags & P.Accessor) === 0) this.builtins.define(key, E.dataDesc(hasValue ? desc.value : now.value, flags));
    else if (hasValue && this.builtins.hasOwn(key)) this.builtins.define(key, desc);
    return true;
  }

  has(key: Key): boolean {
    this.guard();
    return (this.sandbox instanceof ProxyObject ? this.sandbox.has(key) : this.sandbox.hasOwn(key)) || this.builtins.has(key);
  }

  find(key: Key, receiver: JS = this): JS | Empty {
    this.guard();
    const v = valueIn(this.sandbox, key, this.sandbox);
    if (v !== EMPTY) return v === this.sandbox ? this : v;
    return this.builtins.has(key) ? this.builtins.get(key, receiver) : EMPTY;
  }

  findName(key: Key): JS | Empty {
    if (key === "NaN" || key === "Infinity") return key === "NaN" ? NaN : Infinity;
    if (this.sandbox instanceof ProxyObject && !this.builtins.hasOwn(key)) this.sandbox.has(key);
    return this.find(key);
  }

  get(key: Key, receiver: JS): JS {
    const v = this.find(key, receiver);
    return v === EMPTY ? undefined : v;
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    this.guard();
    if (isFixed(this.builtins, key)) return false;
    const known = lookUp(this.sandbox, key);
    if ((receiver !== this || value instanceof E.JSSymbol) && known.value === EMPTY) {
      return this.setInBuiltins(key, value, receiver);
    }
    if (!this.sandbox.set(key, value, this.sandbox)) return false;
    if ((known.flags & (P.Accessor | P.Enumerable)) === (P.Accessor | P.Enumerable)) return true;
    return this.setInBuiltins(key, value, receiver);
  }

  private setInBuiltins(key: Key, value: JS, receiver: JS): boolean {
    if (receiver !== this) return this.builtins.set(key, value, receiver);
    for (let o = this.builtins.hasOwn(key) ? null : this.builtins.getProto(); o !== null; o = o.getProto()) {
      if ((o.flags & O.Exotic) !== 0) return o.set(key, value, this);
      const p = o.getOwn(key);
      if (p.value instanceof E.Accessor) return E.callSetter(p.value, this, value);
      if (p.value !== EMPTY) break;
    }
    return this.builtins.set(key, value, this.builtins);
  }

  delete(key: Key): boolean {
    this.guard();
    return (this.sandbox instanceof ProxyObject || this.sandbox.delete(key)) && this.builtins.delete(key);
  }

  ownKeys(): Key[] {
    this.guard();
    const [keys, more] = [this.sandbox.ownKeys(), new Set<Key>(this.builtins.ownKeys())];
    if (E.isOrdinary(this.sandbox)) return keys.concat([...more].filter(key => !this.sandbox.hasOwn(key)));
    for (const key of keys) more.delete(key);
    return keys.concat([...more]);
  }
}

class Context extends Loose {
  constructor(readonly realm: E.Realm) {
    super(E.rootShape(null));
  }
}

export function inRealm(other: E.Realm, run: () => JS): JS {
  const isLasting = other === E.outlasting.realm;
  if (isLasting ? E.outlasting.other === null : other === E.outlasting.other) return E.withHost<JS>(isLasting, () => inRealm(other, run));
  const before = realm;
  E.setRealm(other);
  try {
    return run();
  } finally {
    E.setRealm(before);
  }
}

function inContext(context: JS, run: () => JS): JS {
  return inRealm(context instanceof Context ? context.realm : realm, run);
}

const SILENT =
  "debug error log info warn clear dir dirxml table trace assert count countReset profile profileEnd time timeLog timeEnd timeStamp " +
  "takeHeapSnapshot group groupCollapsed groupEnd record recordEnd screenshot";

function silentConsole(): JSObject {
  const console = E.newObject();
  console.renewShape();
  for (const name of SILENT.split(" ")) expose(console, atom(name), 0, () => undefined);
  E.tag(console, "console");
  return console;
}

/** The sandbox, whether strings and WebAssembly are compiled, whether jobs wait, what `import()` calls, and `gc` */
function newContext(args: E.Args): Context {
  const made = new E.Realm();
  const sandbox = args.at(0);
  E.installBuiltins(made);
  made.compilesStrings = args.at(1) !== false && E.strictness.level < 2;
  made.compilesWasm = args.at(2) !== false;
  if (args.at(3) === true) made.queue = new E.Queue();
  made.importer = args.at(4);
  const collect = args.at(5);
  inRealm(made, () => {
    installIntl();
    installShadowRealm();
    E.global("console", silentConsole());
    if (collect !== undefined) expose(realm.global, "gc", 0, () => E.call0(collect, undefined));
    return undefined;
  });
  if (!(sandbox instanceof JSObject)) return new Context(made);
  const builtins = made.global;
  const global = new ContextGlobal(sandbox, builtins);
  made.global = global;
  made.variables = made.behind = builtins;
  made.sandbox = sandbox instanceof E.PlainObject ? sandbox : null;
  made.find = key => global.findName(key);
  builtins.setProp("globalThis", global);
  return new Context(made);
}

class ModuleHandle extends Loose {
  constructor(
    readonly m: E.Module,
    readonly source: E.Source | null,
  ) {
    super(E.rootShape(null));
    m.isMadeByScript = true;
  }
}

function moduleIn(v: JS): E.Module {
  if (!(v instanceof ModuleHandle)) E.throwType("Not a module");
  return v.m;
}

/** The text, its name, how many lines and columns come before it, and what `import()` calls */
function sourceIn(args: E.Args): E.Source {
  const source = new E.Source(text(args.at(1), "filename"), text(args.at(0), "code"));
  source.linesBefore = E.toInt32(args.at(2));
  source.columnsBefore = E.toInt32(args.at(3));
  source.importer = args.at(4);
  source.isAsWritten = true;
  return source;
}

function describeRequest(s: Node): JS {
  const attributes = new Loose(E.rootShape(null));
  for (const p of s.a?.list ?? s.list2) attributes.setProp(E.keyOfString(p.a!.str), p.b!.str);
  return E.arrayOf([s.str, attributes, s.kind === K.Import]);
}

function drainOwnJobs(): undefined {
  const queue = realm.queue;
  if (queue !== null && !E.ending.isOn) E.drainQueue(queue);
}

/** To wait for `promise` would take a job in the queue of its realm. */
function settledLike(promise: E.JSPromise): E.JSPromise {
  if (promise.state === E.State.Pending) return promise;
  const copy = E.newPromise();
  promise.handled = true;
  if (promise.state === E.State.Rejected) copy.reject(promise.value);
  else copy.resolve(promise.value);
  return copy;
}

function exposeModules(b: JSObject): void {
  expose(b, "newModule", 7, (self, args) => {
    const source = sourceIn(args);
    source.meta = args.at(6);
    const context = args.at(5), m = E.Module.parse(source, "", (context instanceof Context ? context.realm : realm).globalScope);
    return inContext(context, () => new ModuleHandle(m, source));
  });
  expose(b, "blameModule", 2, (self, args) => void moduleIn(args.at(0)).blame(args.at(1)));
  expose(b, "newSyntheticModule", 3, (self, args) => {
    const names = E.iterableToList(args.at(1)).map(name => text(name, "exportNames"));
    return new ModuleHandle(E.Module.synthetic(text(args.at(0), "identifier"), names, callback(args.at(2), "steps")), null);
  });
  expose(b, "requestsOf", 1, (self, args) => E.arrayOf(moduleIn(args.at(0)).requests().map(describeRequest)));
  expose(b, "supplyModule", 4, (self, args) => {
    const key = text(args.at(1), "specifier") + "\0" + text(args.at(2), "type");
    return void moduleIn(args.at(0)).supplied.set(key, moduleIn(args.at(3)));
  });
  expose(b, "renewModule", 2, (self, args) => {
    const handle = args.at(0);
    if (!(handle instanceof ModuleHandle)) misplaced();
    const { m, source } = handle;
    if (source === null) return undefined;
    return inContext(args.at(1), () => {
      const fresh = E.Module.parse(source);
      for (const [key, other] of m.supplied) fresh.supplied.set(key, other);
      return void m.become(fresh);
    });
  });
  expose(b, "instantiate", 2, (self, args) => {
    const m = moduleIn(args.at(0));
    return inContext(args.at(1), () => (m.load(), void m.link()));
  });
  expose(b, "evaluateModule", 2, (self, args) => {
    const m = moduleIn(args.at(0));
    if (m.statusName() === "unlinked" || m.statusName() === "linking") E.throwType("The module is not linked");
    const context = args.at(1);
    const promise = inContext(context, () => {
      const made = m.evaluate();
      drainOwnJobs();
      return made;
    }) as E.JSPromise;
    return context instanceof Context && context.realm.queue !== null ? settledLike(promise) : promise;
  });
  expose(b, "markAsHandled", 1, (self, args) => {
    const promise = args.at(0);
    return void (promise instanceof E.JSPromise && (promise.handled = true));
  });
  expose(b, "stateOfModule", 1, (self, args) => {
    const m = moduleIn(args.at(0));
    return E.arrayOf([m.statusName(), m.error(), m.hasAwait()]);
  });
  expose(b, "namespaceOf", 1, (self, args) => moduleIn(args.at(0)).getNamespace());
  expose(b, "setExport", 3, (self, args) => {
    const i = moduleIn(args.at(0)).locals.get(text(args.at(1), "name"));
    if (i !== undefined && i.variable === null) E.overrideExport(i, args.at(2));
    return i?.variable === null;
  });
}

const NAMELESS = "file:///";

/** Puts the line in front of `stack`, with a mark below the place. */
function showLine(e: E.ErrorObject, name: string, source: E.Source, linesBefore: int, position: int): void {
  const stack = E.attempt<JS>(
    () => e.getProp("stack"),
    () => undefined,
  );
  if (typeof stack !== "string") return;
  const line = (Number(E.lineAndColumn(source, position).split(":")[0]) as int) - source.linesBefore;
  const start = source.lineStarts[line - 1];
  const whole = source.slice(start, line < source.lineStarts.length ? source.lineStarts[line] - 1 : source.length);
  const shown = whole.endsWith("\r") ? whole.slice(0, -1) : whole;
  let head = name + ":" + (line + linesBefore) + "\n";
  if (shown.length <= 1024 && position - start <= shown.length) {
    head += shown + "\n";
    for (let i = 0; i < position - start; i++) head += shown[i] === "\t" ? "\t" : " ";
    head += "^\n\n";
  }
  if (head.length + stack.length > E.MAX_STRING_LENGTH) return;
  e.define("stack", E.dataDesc(head + stack, P.Hidden));
  e.showsLine = true;
}

/** `name` and `linesBefore` are for the first line of the complaint. */
function checked(parse: () => E.FuncInfo, source: E.Source, name: JS, linesBefore: JS): E.FuncInfo {
  const f = E.tryParsing(parse);
  return f instanceof SyntaxErr ? refuse(f, source, name, linesBefore) : f;
}

function refuse(f: SyntaxErr, source: E.Source, name: JS, linesBefore: JS): never {
  const error = E.syntaxError(f, source, source.path === NAMELESS ? "" : source.path);
  showLine(error, text(name, "name"), source, E.toInt32(linesBefore), f.pos);
  throw error;
}

function analyzed(source: E.Source): E.FuncInfo {
  const origin = new E.Origin(source, 0);
  return E.findAlias(E.analyze(parse(origin.text), E.Role.Script, origin, null));
}

class Script extends Loose {
  private readonly source: E.Source;
  private readonly comments: Gc<i32[]>;
  /** Global objects, each with the code for its realm */
  private readonly codes: WeakPairs = weakPairs(8);
  private next = 0;
  /** It is good for one run. */
  private fresh: E.FuncInfo | null;

  constructor(f: E.FuncInfo) {
    super(E.rootShape(null));
    this.source = f.origin.source;
    this.comments = [...new Set<i32>(f.origin.text.directives)];
    this.fresh = f;
  }

  /** It has that text. */
  isFrom(args: E.Args): boolean {
    const { path, linesBefore, columnsBefore, importer } = this.source;
    return path === args.at(1) && linesBefore === args.at(2) && columnsBefore === args.at(3) && importer === args.at(4);
  }

  /** What follows the slashes */
  directives(): string[] {
    const text = this.comments.length === 0 ? "" : this.source.plain + "\n";
    return this.comments.map(at => this.source.slice(at + 2, text.indexOf("\n", at + 2)).trimEnd());
  }

  run(): JS {
    for (let i = 0; i < 8; i += 2) if (this.codes[i] === realm.global) return E.runScript(this.codes[i + 1] as E.FuncInfo);
    const first = this.fresh;
    this.fresh = null;
    if (first !== null) return E.runScript(first);
    const f = analyzed(this.source);
    f.runsOnce = false;
    this.codes[this.next] = realm.global;
    this.codes[this.next + 1] = f;
    this.next = (this.next + 2) & 7;
    return E.runScript(f);
  }
}

/** Nothing tells them apart from others that are made of the same. */
const recent = new Map<string, Script>();
const recentFunctions = new Map<string, E.Evaluated>();
let lengthOfRecent: int = 0;
const LONGEST = 1 << 16;

function forgetRecent(): void {
  recent.clear();
  recentFunctions.clear();
  lengthOfRecent = 0;
}
withGlobal(forgetRecent);
E.asCache(forgetRecent);

function isToBeKept(f: E.FuncInfo): boolean {
  const { source, text } = f.origin;
  if (source.length > LONGEST || E.debugging.by !== null || E.covering.isOn || text.hasTags) return false;
  if ((lengthOfRecent += source.length + 1024) > 4 * LONGEST) forgetRecent();
  return true;
}

function newScript(args: E.Args): Script {
  const code = args.at(0);
  const known = typeof code === "string" && code.length <= LONGEST ? recent.get(code) : undefined;
  if (known?.isFrom(args) === true) return known!;
  const source = sourceIn(args);
  const f = checked(() => analyzed(source), source, args.at(5), args.at(6));
  const made = new Script(f);
  if (typeof code === "string" && args.at(7) === true && isToBeKept(f)) recent.set(code, made);
  return made;
}

function runShowingLine(script: Script): JS {
  const last = E.lastThrow;
  last.wanted++;
  const result = E.attempt(
    () => script.run(),
    thrown => {
      last.wanted--;
      const from = last.value === thrown ? last.from : null;
      last.value = undefined;
      last.from = null;
      if (from === null || !(thrown instanceof E.ErrorObject) || thrown.internal("name") !== null || thrown.showsLine || E.ending.isOn) throw thrown;
      const source = from.code.source;
      const name = source.path === NAMELESS ? "evalmachine.<anonymous>" : source.path;
      showLine(thrown, name, source, source.linesBefore, E.sourcePosition(from.code, last.pc));
      throw thrown;
    },
  );
  last.wanted--;
  return result;
}

class Run extends E.Watch {
  private readonly deadline: number;
  wasInterrupted = false;

  constructor(
    readonly timeout: number,
    private readonly listens: boolean,
  ) {
    super();
    this.deadline = timeout > 0 ? performance.now() + timeout : Infinity;
  }

  isUp(): boolean {
    return performance.now() >= this.deadline || this.isInterrupted();
  }

  isInterrupted(): boolean {
    return (this.wasInterrupted ||= this.listens && takeInterruption());
  }
}

function firstFired(from: E.Watch | null): Run | null {
  for (let w = from; w !== null; w = w.around) if (w.hasFired && w instanceof Run) return w;
  return null;
}

/** `complain` makes an error of the timeout, or of 0 for SIGINT. It is also called if it is a run around this one that has been cut short. */
function watched(timeout: number, listens: boolean, run: JS, complain: JS): JS {
  if (E.foresight.isWanted || (timeout <= 0 && !listens && E.ending.watch === null)) return E.call0(run, undefined);
  const watch = new Run(timeout, listens);
  if (listens) holdInterruptions(true);
  E.beginWatch(watch);
  let hasThrown = false;
  let result = E.attempt(
    () => E.call0(run, undefined),
    thrown => ((hasThrown = true), thrown),
  );
  watch.hasFired ||= watch.isUp();
  E.endWatch(watch);
  if (listens) holdInterruptions(false);
  const fired = firstFired(watch);
  if (fired !== null) result = E.call1(complain, undefined, fired.wasInterrupted ? 0 : fired.timeout);
  E.goOnEnding();
  if (hasThrown || fired !== null) throw result;
  return result;
}

function within(extensions: JS[]): E.Scope {
  let scope = realm.globalScope;
  for (const o of extensions) {
    scope = new E.Scope(scope, new E.ScopeInfo(E.ScopeKind.With), 1);
    scope.vars[0] = E.toObject(o);
  }
  return scope;
}

const KEPT = "Unterminated,Unexpected EOF,Multiline,Invalid character,Invalid regular,No binary,No octal,No hex,Decimal".split(",");

/** What comes first has to be a script of its own, up to a `return`. */
function expectWhole(first: E.Source, name: JS, linesBefore: JS): void {
  const origin = new E.Origin(first, 0);
  const f = E.tryParsing(() => E.analyze(parse(origin.text), E.Role.Script, origin, null));
  if (!(f instanceof SyntaxErr) || f.message.startsWith("Return statements")) return;
  const word = ["super", "target", "meta"].find(it => f.message.split(" ")[0].endsWith(it));
  const start = word === undefined ? f.start : first.text.indexOf(word, f.pos), end = word === undefined ? f.end : start + word.length;
  const stays = start >= end || KEPT.some(it => f.message.startsWith(it));
  refuse(stays ? f : new SyntaxErr("Unexpected token '" + first.slice(start, end) + "'", start), first, name, linesBefore);
}

/** Whether it may be right in a function and wrong as a script */
function mayNotBeWhole(text: string, isParameter: boolean): boolean {
  if (!isParameter) return text.includes("target") || text.includes("using");
  for (let i = 0; i < text.length; i++) if ((text.charCodeAt(i) | 32) < 97 || (text.charCodeAt(i) | 32) > 122) return true;
  return false;
}

/**
 * After what `sourceIn` takes: the context, the parameters, the objects to look into, the name and the line for a complaint,
 * and whether it has nothing of its own.
 */
function compileFunction(args: E.Args): JS {
  const body = sourceIn(args);
  const parameters = E.iterableToList(args.at(6)).map(name => text(name, "params"));
  const [name, linesBefore] = [args.at(8), args.at(9)];
  const check = (): void => expectWhole(parameters.length > 0 ? new E.Source(body.path, parameters[0]) : body, name, linesBefore);
  const isTooLong = parameters.reduce<int>((sum, p) => sum + p.length + 2, body.length + 64) > E.MAX_STRING_LENGTH;
  if (isTooLong || mayNotBeWhole(parameters.at(0) ?? body.text, parameters.length > 0)) check();
  if (isTooLong) E.throwRange("Out of memory");
  const head = "(function (" + parameters.join(", ");
  const source = new E.Source(body.path, head + ") {\n" + body.text + "\n})");
  source.linesBefore = Math.max(body.linesBefore - 1, 0);
  source.importer = body.importer;
  source.isAsWritten = true;
  const isCommon = args.at(10) === true && source.length <= LONGEST, known = isCommon ? recentFunctions.get(source.text) : undefined;
  const before = known?.pc === head.length && known.realm === realm ? known.f.origin.source : null;
  if (before?.path === source.path && before.linesBefore === source.linesBefore) return E.start(known!.f, realm.globalScope, realm.global);
  const origin = new E.Origin(source, 0);
  const [extensions, outer] = [E.iterableToList(args.at(7)), realm];
  return inContext(args.at(5), () => {
    const scope = within(extensions);
    const program = (): Node => parseDynamicFunction(origin.text, head.length);
    const f = E.tryParsing(() => E.analyze(program(), E.Role.Script, origin, E.staticScopes(scope)));
    if (f instanceof SyntaxErr) {
      inRealm(outer, () => void check());
      throw newError("Failed to compile function", outer.errorProto);
    }
    if (isCommon && isToBeKept(f)) (f.runsOnce = false), recentFunctions.set(source.text, new E.Evaluated(f, head.length, realm));
    return E.start(E.findAlias(f), scope, realm.global);
  });
}

export function exposeContexts(b: JSObject): void {
  exposeModules(b);
  expose(b, "newContext", 6, (self, args) => newContext(args));
  expose(b, "globalOf", 1, (self, args) => inContext(args.at(0), () => realm.global));
  expose(b, "newScript", 8, (self, args) => newScript(args));
  expose(b, "runScript", 3, (self, args) => {
    const script = args.at(0) as Script;
    const showsLine = args.at(2) === true;
    return inContext(args.at(1), () => {
      const result = showsLine ? runShowingLine(script) : script.run();
      drainOwnJobs();
      return result;
    });
  });
  expose(b, "directivesOf", 1, (self, args) => strings((args.at(0) as Script).directives()));
  expose(b, "expectWatches", 0, () => void (E.letBeAsked(), (E.ending.isExpected = true), E.discardAll()));
  expose(b, "drainJobsOf", 1, (self, args) => inContext(args.at(0), drainOwnJobs));
  expose(b, "weakly", 1, (self, args) => new E.JSWeakRef(E.rootShape(realm.intrinsic("WeakRef.prototype")), E.toObject(args.at(0)), false));
  expose(b, "watched", 4, (self, args) => watched(E.toNumber(args.at(0)), args.at(1) === true, args.at(2), args.at(3)));
  expose(b, "compileFunction", 11, (self, args) => compileFunction(args));
  expose(b, "importFrom", 3, (self, args) =>
    E.importDynamically(new E.Source(text(args.at(0), "from"), ""), args.at(1), args.at(2), E.Phase.Evaluation),
  );
}
