"use dough";
// `mock.module()`, `vi.mock()` and their like. From jsc/bindings/BunPlugin.cpp
import { atom, EMPTY } from "dough";
import { isBuiltin } from "../../engine/host/commonjs.ts";
import { moduleOfObject } from "../../engine/host/loader.ts";
import { keyOfBuiltin } from "../../engine/host/resolve.ts";
import { askPlugins, resolveIfThere, resolveImport } from "../../engine/host/resolving.ts";
import { pathOfURL } from "../../engine/host/system.ts";
import * as E from "../../engine/index.ts";
import { Args, JSObject, JSPromise, Module, O, P, realm, State, Status } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { automock, Role } from "./automock.ts";
import { putDirect } from "./direct.ts";
import { originalsAskedFor } from "./factory-source.ts";
import { boundTo } from "./mock.ts";
import { evict, Eviction, evictModules, giveBackModulesOfPreload, giveBackToMockOfPreload, isExternal } from "./module-eviction.ts";
import { keepInFlight, patch, stash, unmock, unmockInto, valueOfVariable } from "./module-eviction.ts";
import { noteImportCall, relativePath } from "./module-hooks.ts";
import { anyUnevaluatedImport, By, exportsOfCommon, importKey, isInPackage, Loaded, mockLoaded, mocks, ModuleMock } from "./module-mock.ts";
import { namesOf, requireKey, Saved, Stage, then } from "./module-mock.ts";
import { forgetTurns } from "./module-turns.ts";
import { runner } from "./runner.ts";
import { forgetImports } from "./vi-utils.ts";

export function callerPath(): string {
  const path = E.runningSource()?.base ?? "";
  return path.startsWith("/") ? path : ".";
}

class Named {
  key: string;
  exists = false;
  /** It is only found by looking at where a relative name leads. */
  isRelative = false;

  constructor(
    readonly written: string,
    readonly from: string,
  ) {
    this.key = written;
    if (written.startsWith("file:")) this.takeURL();
    else if (from !== ".") this.resolve();
  }

  private takeURL(): void {
    const url = this.written.split("?")[0].split("#")[0];
    const path = E.attempt<string>(
      () => (url.startsWith("file://") && url.includes("/", 7) ? pathOfURL(url) : relativePath(this.from, url.slice(5))),
      () => "\0",
    );
    if (path.includes("\0")) E.throwType('Invalid "file:" URL');
    this.key = path;
    this.isRelative = true;
  }

  private resolve(): void {
    const found = resolveIfThere(this.written, this.from);
    this.exists = found !== null && found !== "";
    this.isRelative = found === null && (this.written.startsWith("./") || this.written.startsWith(".."));
    if (this.exists) this.key = found!;
    else if (this.isRelative) this.key = relativePath(this.from, this.written);
  }

  /** The file in `__mocks__` */
  manualMock(): string | null {
    const { key, written } = this;
    const slash = key.lastIndexOf("/") + 1;
    if (key.startsWith("/") && !isInPackage(key)) return resolveIfThere(key.slice(0, slash) + "__mocks__/" + key.slice(slash), this.from);
    if (written.startsWith(".") || written.startsWith("/")) return null;
    return resolveIfThere(process.cwd() + "/__mocks__/" + (written.startsWith("node:") ? written.slice(5) : written), this.from);
  }
}

function named(given: JS, signature: string): Named {
  if (typeof given !== "string" || given === "") E.throwType(signature + " requires a module name string");
  if (given.includes("\0")) E.throwType(signature + " requires a module name without null bytes");
  return new Named(given, callerPath());
}

function needsOriginal(factory: JS, name: Named): boolean {
  if (!(factory instanceof E.Closure) || factory.code.source.isInternal) return !E.isCallable(factory);
  if (factory.code.arity > 0) return true;
  return originalsAskedFor(factory)?.some(other => !isBuiltin(other) && new Named(other, name.from).key === name.key) ?? true;
}

function importFrom(from: string, name: string): JSPromise {
  const promise = E.newPromise();
  E.attempt(
    () => {
      const key = resolveImport(name, from, true, from);
      noteImportCall(key);
      E.importInto(mocks.space, key, "", E.Phase.Evaluation, promise, null, 1);
    },
    thrown => promise.reject(thrown),
  );
  return promise;
}

/** It is linked to `m` and has yet to run. */
function hasUnevaluatedImporter(m: Module, running: string): boolean {
  for (const [typed, importer] of mocks.space.modules) {
    if (importer.status < Status.Linked || importer.status > Status.Evaluating) continue;
    const key = typed.slice(typed.indexOf(":") + 1);
    if (key !== running && !isExternal(key) && importer.modulesImported().includes(m)) return true;
  }
  return false;
}

/** The exports that had no value have one now. */
function patchedModuleDidRun(mock: ModuleMock): JS {
  if (mocks.registered.get(mock.key) !== mock) return undefined;
  const namespace = new Loaded(mock.key).namespace;
  const saved = mock.originalExports;
  if (namespace !== null && saved !== null) {
    for (const [name, value] of saved.values) if (value === EMPTY) saved.values.set(name, valueOfVariable(namespace, name));
  }
  return mock.run(false) ?? undefined;
}

function patchWhenSettled(mock: ModuleMock, pending: JSPromise): JSPromise {
  const isCurrent = (): boolean => ((mock.hasPendingPatch = false), mocks.registered.get(mock.key) === mock);
  const fail = (reason: JS): JS => {
    if (mocks.registered.get(mock.key) === mock) unmock(mock);
    throw reason;
  };
  mock.hasPendingPatch = true;
  return then(
    pending,
    () => (isCurrent() ? E.attempt<JS>(() => void patch(mock, new Loaded(mock.key)), fail) : undefined),
    reason => (isCurrent() ? fail(reason) : undefined),
  );
}

class Installation {
  private loaded: Loaded;
  private previous: ModuleMock | undefined;
  private keepsLoaded = false;
  private wasInFlight = false;
  private pendingBody: JSPromise | null = null;
  private pendingFactory: JSPromise | null = null;
  /** Not if the factory has mocked the module anew */
  private isCurrent = true;

  constructor(
    private readonly mock: ModuleMock,
    private readonly caller: string,
  ) {
    this.loaded = new Loaded(mock.key);
    this.previous = mocks.registered.get(mock.key);
  }

  private dropPreviousOfFile(): void {
    const previous = this.previous;
    if (previous === undefined || previous.isFromPreload) return;
    unmock(previous);
    this.previous = undefined;
    this.loaded = new Loaded(this.mock.key);
  }

  /** Vitest patches nothing that a preload has loaded, no package and not what `importActual()` has given. */
  private setAsideForVitest(): void {
    const { key, by } = this.mock;
    const loadedBy = mocks.testFileOf.get(key);
    const wasImportedAsActual = mocks.loadedByImportActual.delete(key);
    const remains = wasImportedAsActual || isInPackage(key) || (by === By.ViDoMock && loadedBy === mocks.testFile);
    const isOfFile = this.mock.isOfVitest && runner.isOn && !this.mock.isFromPreload && keyOfBuiltin(key) === null;
    const namespace = this.loaded.namespace;
    this.keepsLoaded = isOfFile && (loadedBy === undefined || remains || by === By.ViDoMock);
    this.keepsLoaded &&= namespace === null || !hasUnevaluatedImporter(namespace.of, this.caller);
    if (this.keepsLoaded) this.dropPreviousOfFile();
    this.wasInFlight = this.loaded.isStale;
    if (!this.keepsLoaded) return;
    if (remains && this.loaded.isAny) {
      if (loadedBy !== mocks.testFile) {
        const what = new Eviction();
        what.sparesThisFile = true;
        for (const list of [what.patched, what.patchedCommon, what.toStash]) list.push(key);
        evict(what);
      }
      stash(key);
      this.mock.didStash = !wasImportedAsActual;
      this.loaded = new Loaded(key);
    }
    this.loaded.becomeStale();
  }

  /** Later on its body would assign over the patch. */
  private evaluateIfLinked(): void {
    const m = this.loaded.namespace?.of ?? null;
    if (m === null || m.status !== Status.Linked || m.isLive || anyUnevaluatedImport(m, it => it.status === Status.Evaluating)) return;
    const evaluating = m.evaluate();
    evaluating.noteHandled();
    if (evaluating.state === State.Rejected) throw evaluating.value;
    if (evaluating.state === State.Pending) this.pendingBody = evaluating;
    this.loaded = new Loaded(this.mock.key);
    this.previous = mocks.registered.get(this.mock.key);
  }

  private noteOriginal(): void {
    const { mock, previous, loaded } = this;
    if (previous === undefined || this.keepsLoaded) {
      if (loaded.namespace !== null) mock.originalExports = new Saved();
      if (loaded.common !== null) mock.originalCommonExports = loaded.common.exports;
      return;
    }
    mock.originalExports = previous.originalExports;
    mock.originalNamespace = previous.originalNamespace;
    mock.patchedNamespace = previous.patchedNamespace;
    mock.originalOfEvicted = previous.originalOfEvicted;
    mock.patchOrder = previous.patchOrder;
    mock.originalCommonExports = previous.originalCommonExports;
  }

  /** A hoisted factory that reads a variable from further down waits for the first import. */
  private putOff(thrown: JS): void {
    const mock = this.mock;
    if (!mock.readUninitialized) throw thrown;
    this.dropPreviousOfFile();
    this.loaded = new Loaded(mock.key);
    this.loaded.becomeStale();
    mock.originalExports = mock.originalNamespace = mock.patchedNamespace = mock.originalOfEvicted = this.pendingBody = null;
    mock.originalCommonExports = EMPTY;
    mock.patchOrder = 0;
  }

  private patchLoaded(): void {
    const mock = this.mock;
    E.attempt(
      () => void (this.pendingFactory = mock.run(false)),
      thrown => this.putOff(thrown),
    );
    const before = this.loaded;
    if (!before.isAny) return;
    this.isCurrent = mocks.isStillRegistered(mock.key, this.previous);
    this.loaded = new Loaded(mock.key);
    if (this.loaded.namespace !== before.namespace) {
      mock.originalExports = mock.originalNamespace = null;
      if (this.previous !== undefined) mock.originalOfEvicted = this.previous.originalOfEvicted;
    }
    if (before.common !== null && this.loaded.common !== before.common) mock.originalCommonExports = EMPTY;
    if (this.pendingFactory !== null || !this.isCurrent) return;
    patch(mock, this.loaded);
    this.isCurrent = mocks.isStillRegistered(mock.key, this.previous);
  }

  private register(): void {
    const { mock, previous, loaded } = this;
    mocks.areInUse = true;
    mocks.registered.set(mock.key, mock);
    askPlugins("forgetVirtual", mock.key);
    if (previous !== undefined && this.wasInFlight) keepInFlight(previous, loaded);
    if (previous?.isFromPreload === true && !mock.isFromPreload) mocks.displaced.push(previous!);
    const isFirstOfFile = !mock.isFromPreload && previous?.isFromPreload !== false;
    const isFromEarlier = mock.wasPatchedIn && isFirstOfFile && mocks.testFile > 1 && mocks.testFileOf.get(mock.key) !== mocks.testFile;
    if (!isFromEarlier && !loaded.isStale && !loaded.isStaleInCache) return;
    const what = new Eviction();
    what.sparesThisFile = true;
    if (loaded.namespace !== null) what.patched.push(mock.key);
    if (loaded.common !== null) what.patchedCommon.push(mock.key);
    if (!loaded.isAny) what.modules.push(mock.key);
    evict(what);
  }

  /** Gives a promise if the module is patched later. */
  run(): JSPromise | null {
    const mock = this.mock;
    this.setAsideForVitest();
    this.evaluateIfLinked();
    this.noteOriginal();
    if (this.loaded.isAny) this.patchLoaded();
    if (!this.isCurrent) return null;
    if (this.pendingBody !== null) this.pendingFactory = then(this.pendingBody, () => patchedModuleDidRun(mock));
    this.register();
    return this.pendingFactory === null ? null : patchWhenSettled(mock, this.pendingFactory);
  }
}

export function mockModule(self: JS, args: Args, by: By): JS {
  const [written, given] = [args.at(0), args.at(1)];
  if (args.length < 1 || written === "") E.throwType("mock(module, fn) requires a module and function");
  if (typeof written !== "string") E.throwType("mock(module, fn) requires a module name string");
  if (written.includes("\0")) E.throwType("mock(module, fn) requires a module name without null bytes");
  const isFactory = given instanceof JSObject && (given.flags & O.Callable) !== 0;
  if (!isFactory && (by === By.MockModule || !(given === undefined || given instanceof JSObject))) E.throwType("mock(module, fn) requires a function");
  const caller = callerPath();
  const spies = !isFactory && given instanceof JSObject && E.toBoolean(given.getProp("spy"));
  const name = new Named(written, caller);
  mocks.looksUpRelative ||= name.isRelative;
  const factory = isFactory ? given : spies ? undefined : (name.manualMock() ?? undefined);
  const mock = new ModuleMock(factory, name.key, written, by, spies, runner.isInPreload());
  if (!mock.isFromPreload) mocks.mockingModules.add(caller);
  mock.importsOriginal = name.exists && keyOfBuiltin(name.key) === null && needsOriginal(factory, name);
  const patched = new Installation(mock, caller).run();
  if (mock.isOfJest) return self;
  if (by !== By.ViDoMock) return patched ?? undefined;
  const disposable = patched ?? E.newObject();
  const dispose = boundTo(mock, () => (mocks.registered.get(mock.key) === mock ? void unmock(mock) : undefined), "[Symbol.dispose]");
  putDirect(disposable, E.symDispose, dispose, P.Hidden);
  return disposable;
}

function unmockNamed(given: JS): void {
  const mock = mocks.registered.get(named(given, "unmock(module)").key);
  if (mock === undefined) return;
  if (mock.isFromPreload && !runner.isInPreload()) mocks.displaced.push(mock);
  unmock(mock);
}

function importActual(given: JS): JS {
  const { key, from } = named(given, "importActual(module)");
  const mock = mocks.registered.get(key);
  if (mock !== undefined) return mock.importOriginal(true, from);
  const loaded = new Loaded(key);
  if (!loaded.isAny && !loaded.isStale && !loaded.isStaleInCache && !runner.isInPreload()) mocks.loadedByImportActual.add(key);
  return importFrom(from, key);
}

function requireActual(given: JS): JS {
  const { key, from } = named(given, "requireActual(module)");
  const mock = mocks.registered.get(key);
  return mock === undefined ? requireKey(from, key) : mock.requireOriginal();
}

function importMock(given: JS): JS {
  const name = named(given, "importMock(module)");
  if (mocks.registered.has(name.key)) return importFrom(name.from, name.key);
  const manual = name.manualMock();
  if (manual !== null) return importKey(manual);
  const mockIt = (namespace: JS): JS => {
    const { exports, isCommon } = mockLoaded(name.key, namespace, false);
    if (isCommon) return exportsOfCommon(exports, false);
    if (exports instanceof JSObject && exports.shape.proto === null) exports.setProto(realm.objectProto);
    return exports;
  };
  return then(importFrom(name.from, name.key), mockIt);
}

function requireMock(given: JS, signature: string, isFromOriginal: boolean): JS {
  const name = named(given, signature);
  const mock = mocks.registered.get(name.key);
  const ready = isFromOriginal ? null : mock !== undefined ? name.key : name.manualMock();
  if (ready !== null) return requireKey(name.from, ready);
  return automock(mock === undefined ? requireKey(name.from, name.key) : mock.requireOriginal(), Role.Exports, false, false);
}

/** What is linked to a mock goes on reading from it. */
function replaceSettledMocks(): void {
  for (const mock of [...mocks.registered.values()]) {
    if (mock.stage !== Stage.Settled) continue;
    const again = new ModuleMock(mock.factory, mock.key, mock.written, mock.by, mock.spies, mock.isFromPreload && runner.isInPreload());
    if (mock.isFromPreload && !again.isFromPreload) mocks.displaced.push(mock);
    again.importsOriginal = mock.importsOriginal;
    again.patchedNamespace = mock.patchedNamespace;
    again.originalOfEvicted = mock.originalOfEvicted;
    again.patchOrder = mock.patchOrder;
    mocks.registered.set(mock.key, again);
  }
}

function resetModules(isJest: boolean): void {
  const what = new Eviction();
  what.isOfAll = true;
  what.sparesPackages = !isJest;
  evict(what);
  forgetImports();
  if (isJest) replaceSettledMocks();
}

export function putModuleMockFunctions(jest: JSObject, vi: JSObject): void {
  const put = (on: JSObject, name: string, arity: u8, body: Own<E.Native>): void => putDirect(on, atom(name), E.newNative(name, arity, body), P.All);
  put(vi, "mock", 2, (self, args) => mockModule(self, args, By.ViMock));
  put(vi, "doMock", 2, (self, args) => mockModule(self, args, By.ViDoMock));
  for (const name of ["unmock", "doUnmock"]) put(vi, name, 1, (self, args) => void unmockNamed(args.at(0)));
  put(vi, "importActual", 1, (self, args) => importActual(args.at(0)));
  put(vi, "importMock", 1, (self, args) => importMock(args.at(0)));
  put(vi, "resetModules", 0, self => (resetModules(false), self));
  put(vi, "hoisted", 1, (self, args) => {
    if (!E.isCallable(args.at(0))) E.throwType("vi.hoisted(factory) requires a function");
    return E.call0(args.at(0), undefined);
  });
  put(jest, "mock", 2, (self, args) => mockModule(self, args, By.JestMock));
  put(jest, "doMock", 2, (self, args) => mockModule(self, args, By.JestDoMock));
  for (const name of ["unmock", "dontMock"]) put(jest, name, 1, (self, args) => (unmockNamed(args.at(0)), self));
  put(jest, "requireActual", 1, (self, args) => requireActual(args.at(0)));
  put(jest, "requireMock", 1, (self, args) => requireMock(args.at(0), "requireMock(module)", false));
  put(jest, "createMockFromModule", 1, (self, args) => requireMock(args.at(0), "createMockFromModule(module)", true));
  put(jest, "resetModules", 0, self => (resetModules(true), self));
}

// ── for who runs the files ──

export function hasPendingPatches(): boolean {
  return [...mocks.registered.values()].some(mock => mock.hasPendingPatch);
}

export function forgetPendingPatches(onlyOfVitest: boolean): void {
  for (const mock of mocks.registered.values()) if (!onlyOfVitest || mock.isOfVitest) mock.hasPendingPatch = false;
}

export function hasModulesToEvict(): boolean {
  return mocks.toEvictOnceLoaded.size > 0;
}

function quietly(step: () => void): void {
  E.attempt(step, () => {});
}

function putBackMockOfPreload(mock: ModuleMock, what: Eviction): void {
  mocks.areInUse = true;
  mocks.registered.set(mock.key, mock);
  if (!mock.wasPatchedIn) return void what.modules.push(mock.key);
  if (mock.originalExports !== null) what.patched.push(mock.key);
  if (mock.originalCommonExports !== EMPTY) what.patchedCommon.push(mock.key);
  if (mock.stage === Stage.Settled) quietly(() => patch(mock, new Loaded(mock.key)));
}

export function undoModuleMocksOfFile(nextSharesModules: boolean): void {
  mocks.testFile++;
  mocks.loadedByImportActual.clear();
  const what = new Eviction();
  for (const key of forgetTurns()) what.abandoned.push(key);
  for (let running = mocks.running.at(-1); running !== undefined; running = mocks.running.at(-1)) {
    what.abandoned.push(running.mock.key);
    running.mock.abandon();
  }
  if (!nextSharesModules) return;
  const ofFile = [...mocks.registered.values()].filter(mock => !mock.isFromPreload);
  for (const mock of ofFile.sort((a, b) => b.patchOrder - a.patchOrder)) quietly(() => unmockInto(what, mock));
  quietly(giveBackModulesOfPreload);
  for (const mock of mocks.displaced) giveBackToMockOfPreload(mock.key);
  for (const mock of mocks.displaced.splice(0)) putBackMockOfPreload(mock, what);
  for (const key of mocks.beingLoaded.keys()) what.modules.push(key);
  what.isEndOfFile = mocks.areInUse;
  quietly(() => evict(what));
}

function replaceWithExports(m: Module): void {
  const namespace = m.getNamespace();
  const exports = E.newObject();
  for (const name of namesOf(namespace)) exports.create(name, namespace.getProp(name));
  evictModules([m.path]);
  if (!mocks.hasEntry(m.path)) mocks.space.provide(m.path, moduleOfObject(m.path, exports));
}

/** A file that has mocked modules holds copies of those that import them. Who imports it later is not to run it again. */
export function replaceModuleOfFile(path: string): void {
  quietly(giveBackModulesOfPreload);
  const mocking = [...mocks.mockingModules];
  mocks.mockingModules.clear();
  if (mocking.length === 0) return;
  const m = mocks.recordOf(path);
  if (m !== null && m.isCyclic() && m.hasSucceeded()) quietly(() => replaceWithExports(m));
  quietly(() => evictModules(mocking.filter(key => key !== path && mocks.testFileOf.has(key))));
}
