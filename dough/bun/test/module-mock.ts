"use dough";
// What `mock.module()` registers. From jsc/bindings/BunPlugin.cpp
import { atom, EMPTY, stackGuard } from "dough";
import { builtin } from "../../engine/host/builtins.ts";
import { CommonModule, requireAt } from "../../engine/host/commonjs.ts";
import { fieldOf, newFrame, Space, testFile } from "../../engine/host/graphs.ts";
import { moduleOfExports, requireModule } from "../../engine/host/loader.ts";
import { keyOfBuiltin, nameOfBuiltin } from "../../engine/host/resolve.ts";
import { newError } from "../../engine/host/system.ts";
import * as E from "../../engine/index.ts";
import { JSObject, JSPromise, Loose, Module, Namespace, O, P, Prop, realm, State, Status } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";
import { automock, Role } from "./automock.ts";
import { putDirect } from "./direct.ts";
import { boundTo } from "./mock.ts";
import { evictAfterLoading, evictModules } from "./module-eviction.ts";
import { addToImportChain, keyWhileFactoriesRun, redirectedKey, returnTurn } from "./module-turns.ts";

export const enum By {
  MockModule,
  ViMock,
  JestMock,
  ViDoMock,
  JestDoMock,
}

export const enum Stage {
  NotCalled,
  Running,
  Settled,
}

export class Running {
  /** What has been imported from `file`, directly or not, since the factory was called */
  readonly importChain = new Set<string>();
  /** `import()` names its importer without the query. */
  readonly chainWithoutQuery = new Set<string>();
  /** To be evicted when the factory stops */
  readonly givenTheOriginal: string[] = [];
  readonly waitingModules = new Set<string>();

  constructor(
    readonly mock: ModuleMock,
    readonly file: string | null,
  ) {}
}

export class Mocks {
  readonly registered = new Map<string, ModuleMock>();
  /** There have been mocks or virtual modules. */
  areInUse = false;
  looksUpRelative = false;
  readonly running: Running[] = [];
  /** What a load that is under way goes on getting, even if the mock is replaced */
  readonly beingLoaded = new Map<string, ModuleMock>();
  /** Who waits for them has yet to hear of it. */
  readonly justCome = new Set<string>();
  /** Where the loads start that `import()` or a factory has asked for */
  readonly loadRoots = new Set<string>();
  hasNewLoad = false;
  ranksAreStale = false;
  /** Those of preloads that the test file has replaced */
  displaced: ModuleMock[] = [];
  testFile = 1;
  /** It does not have what a preload has loaded. */
  readonly testFileOf = new Map<string, int>();
  readonly mockingModules = new Set<string>();
  readonly loadedByImportActual = new Set<string>();
  toEvictOnceLoaded = new Set<string>();
  loadsAtOnce = 0;

  get space(): Space {
    return testFile.space;
  }

  runningOf(mock: ModuleMock): Running | null {
    return this.running.find(r => r.mock === mock) ?? null;
  }

  /** `jest.resetModules()` puts another one with the same factory in its place. */
  isStillRegistered(key: string, mock: ModuleMock | undefined): boolean {
    const now = this.registered.get(key);
    return now === mock || (now !== undefined && mock !== undefined && now.factory === mock.factory && now.by === mock.by);
  }

  recordOf(key: string): Module | null {
    for (const typed of this.space.keysOf(key)) if (this.space.modules.has(typed)) return this.space.modules.get(typed)!;
    return null;
  }

  /** What has to be waited for until there is a module */
  fetchOf(key: string): JSPromise | null {
    for (const typed of this.space.keysOf(key)) if (this.space.awaited.has(typed)) return this.space.awaited.get(typed)!;
    return null;
  }

  isBeingFetched(key: string): boolean {
    return this.recordOf(key) === null && this.fetchOf(key) !== null;
  }

  /** By type and key */
  entriesOf(key: string): string[] {
    const { modules, awaited, failures, throws } = this.space;
    return this.space.keysOf(key).filter(typed => modules.has(typed) || awaited.has(typed) || failures.has(typed) || throws.has(typed));
  }

  hasEntry(key: string): boolean {
    return this.entriesOf(key).length > 0;
  }

  removeEntry(key: string): void {
    this.space.forget(key);
    for (const typed of this.space.keysOf(key)) this.space.awaited.delete(typed);
  }

  required(key: string): JS {
    return this.space.required.get(E.keyOfString(key));
  }
}
export let mocks = new Mocks();

export function forgetMocks(): void {
  mocks = new Mocks();
}

// ── keys ──

export function originalKey(key: string): string {
  return key + (key.includes("?") ? "&" : "?") + "actual";
}

export function withoutOriginalQuery(key: string): string {
  let path = key.endsWith("&spy") ? key.slice(0, -4) : key;
  while (path.endsWith("?actual") || path.endsWith("&actual")) path = path.slice(0, -7);
  return path;
}

/** Of a module that has the exports of the mock and waits for nothing */
export function unwaitedKey(key: string): string {
  return key + (key.includes("?") ? "&" : "?") + "mocked";
}

export function keyOfUnwaited(key: string): string | null {
  return key.endsWith("?mocked") || key.endsWith("&mocked") ? key.slice(0, -7) : null;
}

export function isModuleOrCopy(key: string, module: string): boolean {
  let copy = module;
  while (copy.length < key.length) copy = originalKey(copy);
  return copy === key;
}

export function builtinOfOriginalKey(key: string): string | null {
  return key.endsWith("?actual") ? keyOfBuiltin(key.slice(0, -7)) : null;
}

export function exportsOfBuiltin(key: string): JS | Empty {
  const name = nameOfBuiltin(keyOfBuiltin(key) ?? "/");
  return name === null ? EMPTY : builtin(name);
}

export function isInPackage(path: string): boolean {
  return path.includes("/node_modules/");
}

// ── promises ──

export function pipe(from: JSPromise, to: JSPromise): void {
  from.whenSettled(
    value => to.fulfill(value),
    reason => to.reject(reason),
  );
}

export function pipeResult(make: () => JSPromise, to: JSPromise): void {
  E.attempt(
    () => pipe(make(), to),
    thrown => to.reject(thrown),
  );
}

export function rethrow(reason: JS): never {
  throw reason;
}

export function then(promise: JSPromise, fulfilled: Own<(value: JS) => JS>, rejected: Own<(reason: JS) => JS> = reason => rethrow(reason)): JSPromise {
  const next = E.newPromise();
  const settle = (handle: (value: JS) => JS, value: JS): void =>
    E.attempt(
      (): void => next.resolve(handle(value)),
      thrown => next.reject(thrown),
    );
  promise.whenSettled(
    value => settle(fulfilled, value),
    reason => settle(rejected, reason),
  );
  return next;
}

/** For what `next` gives once `loading` is over, one way or the other */
function after(loading: JSPromise, next: Own<() => JSPromise>): JSPromise {
  const result = E.newPromise();
  const go = (): void => pipeResult(next, result);
  loading.whenSettled(
    () => go(),
    () => go(),
  );
  return result;
}

// ── what is loaded ──

export class Loaded {
  namespace: Namespace | null = null;
  common: CommonModule | null = null;
  /** There is an entry, and nothing to patch. */
  isStale = false;
  isStaleInCache = false;

  constructor(key: string) {
    const entries = mocks.entriesOf(key);
    const m = entries.length === 1 ? mocks.space.modules.get(entries[0]) : undefined;
    if (m !== undefined && m.status >= Status.Linked) this.namespace = m.getNamespace();
    this.isStale = entries.length > 0 && this.namespace === null;
    const required = mocks.required(key);
    if (required instanceof CommonModule) this.common = required;
    else this.isStaleInCache = required !== undefined;
  }

  get isAny(): boolean {
    return this.namespace !== null || this.common !== null;
  }

  becomeStale(): void {
    this.isStale ||= this.namespace !== null;
    this.isStaleInCache ||= this.common !== null;
    this.namespace = this.common = null;
  }
}

export function noteLoadRoot(key: string): void {
  if (!mocks.loadRoots.has(key)) mocks.hasNewLoad = true;
  mocks.loadRoots.add(key);
}

export function importKey(key: string): JSPromise {
  noteLoadRoot(key);
  const promise = E.newPromise();
  E.importInto(mocks.space, key, "", E.Phase.Evaluation, promise, null, 2);
  return promise;
}

export function requireKey(from: string, key: string): JS {
  return E.call1(requireAt(from, mocks.space), undefined, key);
}

/** Not what `require` leaves in the cache for an ES module */
function loadedCommon(key: string): CommonModule | null {
  const m = mocks.required(key);
  return m instanceof CommonModule && !(m.exports instanceof Namespace) ? m : null;
}

function commonModuleWith(key: string, exports: JS): CommonModule {
  const m = new CommonModule(key, key, "", mocks.space);
  m.finish(exports);
  return m;
}

export function namesOf(o: JSObject): Key[] {
  const names = o.ownKeys().filter(key => !(key instanceof E.JSSymbol));
  return o instanceof Namespace || o instanceof ModuleMock ? names : names.filter(key => E.isEnumerable(o, key));
}

export function exportsOfCommon(exports: JS, ignoresMark: boolean): JSObject {
  const o = E.newObject();
  for (const [name, i] of moduleOfExports("", exports, ignoresMark).locals) o.create(E.keyOfString(name), i.vars[i.index]);
  return o;
}

const MISSING = '" export is defined on the mock of "';

function ownMessage(error: JS): string {
  const message = error instanceof E.ErrorObject ? error.getOwn("message").value : undefined;
  return typeof message === "string" ? message : "";
}

function isAboutUninitialized(error: JS): boolean {
  if (!(error instanceof E.ErrorObject) || error.shape.proto !== realm.referenceErrorProto) return false;
  const message = ownMessage(error);
  return message.startsWith("Cannot access ") && (message.endsWith("before initialization.") || message.endsWith("uninitialized variable."));
}

/** To spread a namespace throws for what has no value yet, and for what a factory has left out. */
function withoutUninitialized(namespace: JSObject): JSObject {
  const copy = E.newObject();
  let isComplete = true;
  for (const name of namespace.ownKeys()) {
    if (name instanceof E.JSSymbol) continue;
    const value = E.attempt<JS>(
      () => namespace.getProp(name),
      thrown => {
        if (!isAboutUninitialized(thrown) && !ownMessage(thrown).includes(MISSING)) throw thrown;
        return void (isComplete = false);
      },
    );
    copy.create(name, value);
  }
  return isComplete ? namespace : copy;
}

/** Of the modules that evaluating `start` would evaluate too, or find in the middle of it */
export function anyUnevaluatedImport(start: Module, test: (m: Module) => boolean): boolean {
  const seen = new Set<Module>();
  const work = [start];
  for (let m = work.pop(); m !== undefined; m = work.pop()) {
    for (const imported of m.modulesImported()) {
      if (imported.isDone() || seen.has(imported)) continue;
      seen.add(imported);
      if (test(imported)) return true;
      work.push(imported);
    }
  }
  return false;
}

/** The innermost first */
export function factoriesInContext(): ModuleMock[] {
  const all: ModuleMock[] = [];
  for (let frame = E.asyncContext.current; frame instanceof JSObject; frame = fieldOf(frame, "prev")) {
    const storage = fieldOf(frame, "storage");
    if (storage instanceof ModuleMock) all.push(storage);
  }
  return all;
}

export class Mocked implements Value {
  constructor(
    readonly exports: JS,
    readonly isCommon: boolean,
  ) {}
}

export function mockLoaded(key: string, namespace: JS, spies: boolean): Mocked {
  const common = loadedCommon(key);
  const exports = common !== null ? common.exports : namespace instanceof JSObject ? withoutUninitialized(namespace) : namespace;
  return new Mocked(automock(exports, Role.Exports, spies, false), common !== null);
}

export function readsExportsOf(o: JSObject, key: string, seen: Set<JSObject>): boolean {
  if (!(o instanceof Namespace) || seen.has(o)) return false;
  stackGuard();
  seen.add(o);
  const live = new Set<Module>();
  if (o.of.isLive) live.add(o.of);
  for (const i of o.exports.values()) if (i instanceof E.LiveImport) live.add(i.module);
  for (const m of live) {
    const source = m.liveSource instanceof ModuleMock ? m.liveSource.exports : m.liveSource;
    if (m.path === key || (source !== null && readsExportsOf(source, key, seen))) return true;
  }
  return false;
}

export function holderOfExport(o: JSObject, key: Key): JSObject | null {
  if (!(o instanceof Namespace) || key instanceof E.JSSymbol) return null;
  const i = o.exports.get(key);
  const source = o.of.isLive ? o.of.liveSource : i instanceof E.LiveImport ? i.source : null;
  return source instanceof ModuleMock ? source.exports : null;
}

function getIfThere(from: JSObject, key: Key): JS | Empty {
  for (let o: JSObject | null = from; o !== null; o = o.shape.proto) {
    if (o.hidesProto()) return o.get(key, from);
    if ((o.flags & O.Exotic) !== 0) return o.has(key) ? o.get(key, from) : EMPTY;
    const { value, flags } = o.getOwn(key);
    if (value !== EMPTY) return (flags & P.Accessor) === 0 ? value : E.callGetter(value, from);
  }
  return EMPTY;
}

/** The values that a patch has overwritten. Empty if there was none yet. */
export class Saved {
  readonly values = new Map<Key, JS | Empty>();
}

const HOISTING =
  "\nnote: vi.mock() and jest.mock() are hoisted above the file's imports and top-level variables, so a factory can't use them. " +
  "Declare what it needs with vi.hoisted().";

/** The module that it is loaded as reads its exports from it. */
export class ModuleMock extends Loose {
  stage: Stage = Stage.NotCalled;
  /** The exports, or a `CommonModule` that has them */
  result: JSObject | null = null;
  /** While an asynchronous factory runs */
  pending: JSPromise | null = null;
  /** What `import` sees of the result */
  exports: JSObject | null = null;
  originalExports: Saved | null = null;
  originalCommonExports: JS | Empty = EMPTY;
  originalNamespace: Namespace | null = null;
  /** They outlive the eviction of the module, for those that stay linked to it. */
  patchedNamespace: Namespace | null = null;
  originalOfEvicted: Saved | null = null;
  patchOrder = 0;
  hasPendingPatch = false;
  didStash = false;
  /** It is loaded as a module that imports the original, and calls the factory when it is evaluated. */
  importsOriginal = false;
  readUninitialized = false;

  constructor(
    /** A function, the path of a file in `__mocks__`, or undefined to mock what the original exports */
    readonly factory: JS,
    readonly key: string,
    readonly written: string,
    readonly by: By,
    readonly spies: boolean,
    readonly isFromPreload: boolean,
  ) {
    super(E.rootShape(null).special());
    this.flags = O.Exotic | O.Extensible;
  }

  get isOfJest(): boolean {
    return this.by === By.JestMock || this.by === By.JestDoMock;
  }

  get isOfVitest(): boolean {
    return this.by === By.ViMock || this.by === By.ViDoMock;
  }

  get wasPatchedIn(): boolean {
    return this.originalExports !== null || this.originalCommonExports !== EMPTY;
  }

  /** What is spied on is changed, so that gets an instance of its own. */
  get dependency(): string {
    return typeof this.factory === "string" ? this.factory : originalKey(this.key) + (this.spies ? "&spy" : "");
  }

  // ── as what exports are read from ──

  private isItsOwnDefault(exports: JSObject, key: Key): boolean {
    return this.isOfJest && key === "default" && !E.toBoolean(exports.getProp("__esModule"));
  }

  has(key: Key): boolean {
    const exports = this.exports;
    return exports !== null && (exports.has(key) || this.isItsOwnDefault(exports, key));
  }

  get(key: Key, receiver: JS): JS {
    const exports = this.exports;
    if (exports === null) return undefined;
    const value = getIfThere(exports, key);
    if (value !== EMPTY) return value;
    if (this.isItsOwnDefault(exports, key)) return exports;
    if (!this.isOfVitest || !E.isCallable(this.factory) || key instanceof E.JSSymbol || key === "then" || key === "__esModule") return undefined;
    const f = this.by === By.ViMock ? "vi.mock" : "vi.doMock";
    const advice = "To keep the exports of the original module, spread them:\n\n" + f + '("' + this.written + '", async importOriginal => ({\n';
    const question = '". Did you forget to return it from the ' + f + "() factory?\n";
    throw newError('No "' + E.keyInMessage(key) + MISSING + this.written + question + advice + "  ...(await importOriginal()),\n}));\n");
  }

  getOwn(key: Key): Prop {
    return this.has(key) ? new Prop(this.getProp(key), P.All) : E.missing();
  }

  ownKeys(): Key[] {
    return this.exports === null ? [] : namesOf(this.exports);
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    const exports = this.exports;
    return exports !== null && exports.set(key, value, exports);
  }

  define(key: Key, desc: E.Desc): boolean {
    return this.exports?.define(key, desc) === true;
  }

  delete(key: Key): boolean {
    return this.exports?.delete(key) !== false;
  }

  // ── the original ──

  private exportsBeforePatches(): JSObject | null {
    const saved = this.originalExports;
    if (saved === null || keyOfBuiltin(this.key) !== null) return null;
    const namespace = new Loaded(this.key).namespace;
    if (namespace === null) return null;
    const o = E.newObject();
    for (const name of namesOf(namespace)) {
      const value = saved.values.has(name) ? saved.values.get(name) : namespace.getProp(name);
      if (value !== EMPTY) o.create(name, value);
    }
    return o;
  }

  private patchesModuleBeingEvaluated(): boolean {
    const m = this.originalExports === null ? undefined : mocks.space.find(this.key);
    return m !== undefined && !m.isLive && m.status >= Status.Linked && !m.isDone();
  }

  /** A cycle is entered by the mock, which would otherwise be evaluated before the original. */
  private importAfterItsImports(): JSPromise {
    const original = mocks.recordOf(originalKey(this.key));
    const importsMock = this.stage === Stage.NotCalled && original !== null && anyUnevaluatedImport(original, m => m.path === this.key);
    return importsMock ? after(importKey(this.key), () => this.importOriginal(false, null)) : this.importOriginal(false, null);
  }

  importOriginal(mayLoadFirst: boolean, from: string | null): JSPromise {
    const namespace = this.originalNamespace;
    if (namespace === null && mayLoadFirst && this.patchesModuleBeingEvaluated()) {
      return after(importKey(this.key), () => this.importOriginal(false, null));
    }
    let exports = namespace !== null ? withoutUninitialized(namespace) : this.exportsBeforePatches();
    const common = this.originalCommonExports;
    if (exports === null && common !== EMPTY) exports = exportsOfCommon(common, false);
    if (exports !== null) return E.toPromise(exports);
    let key = originalKey(this.key);
    const running = mocks.runningOf(this);
    const mayBeAnotherFactory = running === null && from !== null && mocks.running.length > 0;
    if (mayLoadFirst && !mayBeAnotherFactory && this.importsOriginal && this.stage === Stage.NotCalled && this.dependency === key) {
      const loading = E.newPromise();
      const done = (): void => loading.fulfill(undefined);
      E.host.defer(this.dependency, mocks.space, () =>
        E.loadInTime(
          mocks.space,
          this.dependency,
          "",
          () => done(),
          () => done(),
        ),
      );
      return after(loading, () => this.importAfterItsImports());
    }
    if (running === null) return importKey(mayBeAnotherFactory ? keyWhileFactoriesRun(key, from!, true) : key);
    addToImportChain(running, (key = redirectedKey(running, key)));
    for (const factory of factoriesInContext()) {
      const asking = mocks.runningOf(factory);
      if (asking !== null && asking !== running) addToImportChain(asking, (key = redirectedKey(asking, key)));
    }
    return importKey(key);
  }

  private willLoad(key: string): void {
    const running = mocks.runningOf(this);
    if (running === null) return;
    redirectedKey(running, key);
    addToImportChain(running, key);
  }

  requireOriginal(): JS {
    const common = this.originalCommonExports;
    if (common !== EMPTY && !(common instanceof Namespace)) return common;
    const before = this.exportsBeforePatches();
    if (before !== null) return before;
    const key = originalKey(this.key);
    const namespace = this.originalNamespace;
    if (namespace !== null) {
      const loaded = loadedCommon(key);
      return loaded === null ? withoutUninitialized(namespace) : loaded.exports;
    }
    const ofBuiltin = exportsOfBuiltin(this.key);
    if (ofBuiltin !== EMPTY) return ofBuiltin;
    this.willLoad(key);
    return requireKey(this.key, key);
  }

  // ── the factory ──

  private automockExports(namespace: JS): JS {
    if (typeof this.factory === "string") return loadedCommon(this.factory) ?? namespace;
    const { exports, isCommon } = mockLoaded(this.dependency, namespace, this.spies);
    return isCommon ? commonModuleWith(this.key, exports) : exports;
  }

  /** What it imports after an `await` is known by the context. */
  private callFunction(): JS {
    const importOriginal = boundTo(this, () => this.importOriginal(true, null), "importOriginal");
    const before = E.asyncContext.current;
    const frame = newFrame(this, before, before instanceof JSObject ? fieldOf(before, "masked") : undefined);
    return E.inContext<JS>(frame, () => E.call1(this.factory, undefined, importOriginal));
  }

  private mockWhatIsLoaded(): JS | Empty {
    let common = this.originalCommonExports;
    if (common === EMPTY || common instanceof Namespace) {
      const before = this.exportsBeforePatches();
      if (before !== null) return automock(before, Role.Exports, this.spies, true);
      common = exportsOfBuiltin(this.key);
    }
    return common === EMPTY ? EMPTY : commonModuleWith(this.key, automock(common, Role.Exports, this.spies, true));
  }

  private callFactory(atOnce: boolean, given: Namespace | null): JS {
    if (E.isCallable(this.factory)) return this.callFunction();
    const dependency = given ?? (this.factory === undefined && !this.spies ? this.originalNamespace : null);
    if (dependency !== null) return this.automockExports(dependency);
    const mocked = this.factory === undefined ? this.mockWhatIsLoaded() : EMPTY;
    if (mocked !== EMPTY) return mocked;
    this.willLoad(this.dependency);
    if (!atOnce) return importKey(this.dependency);
    noteLoadRoot(this.dependency);
    const original = mocks.recordOf(this.dependency);
    if (original?.hasThrown() === true) E.newPromise().reject(original.error());
    return this.automockExports(requireModule(this.dependency, mocks.space));
  }

  /** Gives the modules that are linked to the original for its sake. */
  private stopRunning(): string[] {
    const at = mocks.running.findIndex(r => r.mock === this);
    return at < 0 ? [] : mocks.running.splice(at, 1)[0].givenTheOriginal.slice();
  }

  private didStopRunning(): void {
    evictModules(this.stopRunning());
    returnTurn(this);
  }

  private didFail(error: JS): void {
    this.stage = Stage.NotCalled;
    this.result = this.pending = null;
    this.readUninitialized = (this.by === By.ViMock || this.by === By.JestMock) && isAboutUninitialized(error);
    if (this.readUninitialized) putDirect(E.toObject(error), atom("message"), ownMessage(error) + HOISTING, P.Hidden);
    this.didStopRunning();
  }

  abandon(): void {
    this.stage = Stage.NotCalled;
    this.result = this.pending = null;
    this.detach();
  }

  /** Those who wait go on with whatever the module is now. */
  giveUp(): void {
    const pending = this.pending;
    if (pending === null) return;
    this.abandon();
    pending.fulfill(undefined);
  }

  /** It does not count as running any more. */
  detach(): void {
    evictAfterLoading(this.stopRunning());
    returnTurn(this);
  }

  private settle(value: JS): void {
    if (!(value instanceof JSObject)) E.throwType("mock(module, fn) requires a function that returns an object");
    let exports = value instanceof CommonModule ? exportsOfCommon(value.exports, false) : value;
    while (exports instanceof Namespace) {
      const live = exports.of.liveSource;
      const source = live instanceof ModuleMock ? live.exports : live;
      if (source === null) break;
      exports = source;
    }
    if (readsExportsOf(exports, this.key, new Set<JSObject>())) {
      E.throwType("mock(module, fn): the factory can't return the namespace object of a module that re-exports the mocked module");
    }
    this.stage = Stage.Settled;
    this.pending = null;
    this.result = value;
    this.exports = exports;
    this.didStopRunning();
  }

  private settleWithPromised(value: JS): void {
    this.settle(E.isCallable(this.factory) ? value : this.automockExports(value));
  }

  private await(promise: JSPromise): JSPromise {
    const pending = E.newPromise();
    const fail = (reason: JS): void =>
      E.attempt(
        () => (this.didFail(reason), pending.reject(reason)),
        thrown => E.host.report(thrown),
      );
    const succeed = (value: JS): void => E.attempt(() => (this.settleWithPromised(value), pending.fulfill(undefined)), fail);
    promise.whenSettled(
      value => (this.pending === pending ? succeed(value) : undefined),
      reason => (this.pending === pending ? fail(reason) : undefined),
    );
    return (this.pending = pending);
  }

  private start(atOnce: boolean, dependency: Namespace | null): JSPromise | null {
    const value = this.callFactory(atOnce, dependency);
    if (!(value instanceof JSPromise)) return this.settle(value), null;
    if (value.state === State.Pending) return this.await(value);
    if (value.state === State.Fulfilled) return this.settleWithPromised(value.value), null;
    value.noteHandled();
    throw value.value;
  }

  /** Null once it has settled. `dependency` is the namespace of that, if it is loaded. */
  run(atOnce: boolean, dependency: Namespace | null = null): JSPromise | null {
    if (this.stage === Stage.Settled) return null;
    if (this.stage === Stage.Running) {
      if (this.pending !== null) return this.pending;
      throw newError('Circular import: "' + this.key + '" is imported by a module that its own mock factory loads while it runs');
    }
    this.stage = Stage.Running;
    const file = this.factory instanceof E.Closure ? this.factory.code.source.base : "";
    mocks.running.push(new Running(this, file.startsWith("/") ? file : null));
    return E.attempt<JSPromise | null>(
      () => this.start(atOnce, dependency),
      thrown => {
        this.didFail(thrown);
        throw thrown;
      },
    );
  }

  get isInUse(): boolean {
    return this.stage !== Stage.NotCalled || mocks.registered.get(this.key) === this;
  }
}
