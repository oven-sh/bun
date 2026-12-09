"use dough";
// What who loads modules asks about mocks. From jsc/bindings/BunPlugin.cpp and ModuleLoader.cpp
import { EMPTY } from "dough";
import { stringify } from "../../engine/builtins/json.ts";
import { decode } from "../../engine/builtins/uri.ts";
import { CommonModule } from "../../engine/host/commonjs.ts";
import { Space } from "../../engine/host/graphs.ts";
import { deferReading, moduleOfBuiltin, mustBeImported, parseModuleIn } from "../../engine/host/loader.ts";
import { keyOfBuiltin } from "../../engine/host/resolve.ts";
import { mocking, Mocking } from "../../engine/host/resolving.ts";
import { dirname, join } from "../../engine/host/system.ts";
import * as E from "../../engine/index.ts";
import { HeldBack, JSObject, JSPromise, Module, Namespace, realm } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { awaits } from "./factory-source.ts";
import { evictModules, evictWhatHasLoaded, isExternal, keepInFlight } from "./module-eviction.ts";
import { builtinOfOriginalKey, exportsOfBuiltin, importKey, isInPackage, isModuleOrCopy, keyOfUnwaited, Loaded } from "./module-mock.ts";
import { mocks, ModuleMock, noteLoadRoot, originalKey, pipe, readsExportsOf, rethrow, Stage, then } from "./module-mock.ts";
import { EVALUATOR, forgetLoads, keyWhileFactoriesRun, returnTurn, rootFetches, waitForTurn } from "./module-turns.ts";
import { runner } from "./runner.ts";
import { didStartImport } from "./vi-utils.ts";

/** As a URL is resolved */
export function relativePath(from: string, name: string): string {
  const ends = [name.indexOf("?"), name.indexOf("#")].filter(at => at >= 0);
  const written = name.slice(0, Math.min(name.length, ...ends)).replaceAll("\\", "/");
  const decoded = E.attempt<string>(
    () => decode(written, 0),
    () => written,
  );
  const path = join(dirname(from), decoded);
  return path !== "/" && ["/", "/.", ".."].some(end => written.endsWith(end)) ? path + "/" : path;
}

// ── the module that imports the original and calls the factory ──

function forgetFailed(m: Module): void {
  if (mocks.recordOf(m.path) === m) evictModules([m.path]);
}

/** If the factory has mocked it anew, it goes on reading from that mock. */
function didEvaluate(mock: ModuleMock, m: Module): void {
  const registered = mocks.registered.get(m.path);
  if (registered === undefined || registered === mock || m.liveSource === null) m.liveSource = mock;
}

function evaluateInTurn(mock: ModuleMock, m: Module, dependency: Namespace): JS {
  const giveBack = (): void => (mocks.runningOf(mock) === null ? returnTurn(mock) : undefined);
  const result = E.attempt<JS>(
    () => evaluate(m, dependency),
    thrown => (giveBack(), rethrow(thrown)),
  );
  giveBack();
  return result;
}

function afterFactory(mock: ModuleMock, m: Module): JS {
  if (mock.stage === Stage.Settled) return void didEvaluate(mock, m);
  const original = mock.originalNamespace;
  return original === null ? undefined : evaluate(m, original);
}

function evaluate(m: Module, given: Namespace | null): JS {
  const unwaited = keyOfUnwaited(m.path);
  const key = unwaited ?? m.path;
  const mock = mocks.registered.get(key);
  if (unwaited !== null && mock !== undefined) return void (m.liveSource = mock);
  if (given === null) return then(importKey(originalKey(key)), it => (it instanceof Namespace ? evaluate(m, it) : undefined));
  const dependency = given;
  if (mock === undefined) {
    if (m.liveSource === null && !readsExportsOf(dependency, key, new Set<JSObject>())) m.liveSource = dependency;
    return undefined;
  }
  const keyOfDependency = mocks.recordOf(originalKey(key)) === dependency.of ? originalKey(key) : dependency.of.path;
  if (isModuleOrCopy(keyOfDependency, originalKey(key))) mock.originalNamespace = dependency;
  const turn = mock.stage === Stage.NotCalled && E.isCallable(mock.factory) ? waitForTurn(mock, false) : null;
  if (turn !== null) return then(turn, () => evaluateInTurn(mock, m, dependency));
  const fail = (reason: JS): never => (forgetFailed(m), rethrow(reason));
  const pending = E.attempt<JSPromise | null>(
    () => mock.run(false, isModuleOrCopy(keyOfDependency, mock.dependency) ? dependency : null),
    thrown => fail(thrown),
  );
  return pending === null ? void didEvaluate(mock, m) : then(pending, () => afterFactory(mock, m), reason => fail(reason));
}

function newEvaluator(): Module {
  const f = E.newNative("", 2, (self, args) => {
    const [namespace, dependency] = [args.at(0), args.at(1)];
    if (!(namespace instanceof Namespace) || !namespace.of.isLive) return undefined;
    if (dependency instanceof Namespace) return evaluate(namespace.of, dependency);
    return keyOfUnwaited(namespace.of.path) === null ? undefined : evaluate(namespace.of, null);
  });
  return Module.of(EVALUATOR, ["default"], [f]);
}

function generated(mock: ModuleMock, key: string, type: string, space: Space): Module {
  const quoted = (text: string): string => E.toStr(stringify(text, undefined, undefined));
  const from = (path: string): string => " from " + quoted("\0" + path) + (type === "" ? "" : " with{type:" + quoted(type) + "}") + ";";
  const isUnwaited = keyOfUnwaited(key) !== null;
  const original = isUnwaited ? "" : "import * as original" + from(mock.dependency) + "export *" + from(mock.dependency);
  const call = isUnwaited ? "await evaluate(mock);" : (E.isCallable(mock.factory) ? "await " : "") + "evaluate(mock, original);";
  return live(parseModuleIn(space, key, "import * as mock" + from(key) + original + "import evaluate from " + quoted("\0" + EVALUATOR) + ";" + call));
}

function live(m: Module): Module {
  m.isLive = true;
  return m;
}

/** If it has been replaced by one that has not settled, only this load gets it. */
function ofSettled(given: ModuleMock, key: string): Module {
  const registered = mocks.registered.get(given.key);
  const mock = registered?.stage === Stage.Settled && !mocks.beingLoaded.has(given.key) ? registered! : given;
  if (registered !== mock) evictModules([given.key]);
  const names = mock.ownKeys().map(E.keyText);
  const m = Module.of(key, names, names.map<JS>(() => undefined));
  m.liveSource = mock;
  return live(m);
}

function moduleOf(mock: ModuleMock, key: string, type: string, space: Space): Module {
  return mock.stage === Stage.Settled ? ofSettled(mock, key) : generated(mock, key, type, space);
}

// ── calling the factory for a load ──

function runInTurn(mock: ModuleMock, settled: JSPromise): void {
  const isInUse = mock.isInUse;
  const turn = isInUse && mock.stage === Stage.NotCalled ? waitForTurn(mock, true) : null;
  const again = (): void => runInTurn(mock, settled);
  if (turn !== null) {
    return turn.whenSettled(
      () => again(),
      () => again(),
    );
  }
  if (mocks.beingLoaded.get(mock.key) === mock && (!isInUse || mocks.registered.get(mock.key) === mock)) mocks.beingLoaded.delete(mock.key);
  const giveBack = (): void => (mocks.runningOf(mock) === null ? returnTurn(mock) : undefined);
  E.attempt(
    () => {
      const pending = isInUse ? mock.run(false) : null;
      giveBack();
      if (pending !== null) pipe(pending, settled);
      else settled.fulfill(undefined);
    },
    thrown => (giveBack(), settled.reject(thrown)),
  );
}

function runFor(key: string, mock: ModuleMock, atOnce: boolean): JSPromise | null {
  if (keyOfUnwaited(key) !== null) return null;
  if (atOnce || mock.stage !== Stage.NotCalled) return mock.run(atOnce);
  if (mock.importsOriginal) return null;
  if (!mocks.beingLoaded.has(key)) mocks.beingLoaded.set(key, mock);
  const settled = E.newPromise();
  E.inAJob(() => runInTurn(mock, settled));
  return settled;
}

class Fetch {
  readonly done = new HeldBack(realm.promiseShape);

  constructor(
    private mock: ModuleMock,
    private readonly key: string,
    private readonly type: string,
    private readonly space: Space,
    /** Nobody is going to make a module of it. */
    private readonly isInVain: boolean = false,
  ) {}

  after(pending: JSPromise): JSPromise {
    const fail = (reason: JS): void => this.done.reject(reason);
    pending.whenSettled(() => E.attempt(() => this.goOn(), fail), fail);
    return this.done;
  }

  /** If it is not mocked any more, who loads asks again. */
  private goOn(): void {
    const { key, type, space } = this, isInUse = this.mock.isInUse;
    const mock = isInUse ? this.mock : mockFor(key);
    if (mock === undefined) return this.done.fulfill(undefined);
    const pending = runFor(key, (this.mock = mock), isInUse);
    if (pending !== null) return void this.after(isInUse ? pending : then(pending, () => undefined));
    if (this.isInVain) return this.done.fulfill(undefined);
    void this.soon(mock.stage === Stage.Settled ? null : generated(mock, key, type, space));
  }

  /** `made`, or what has settled */
  soon(made: Module | null): JSPromise {
    E.inAJob(() => this.enter(made));
    return this.done;
  }

  /** It is known that it is on its way. */
  enter(made: Module | null): void {
    const { key, type, space, done } = this, typed = E.keyOfModule(key, type), other = space.awaited.get(typed);
    if ((done.wasThere = space.modules.has(typed))) return done.fulfill(undefined);
    if (other !== undefined && other !== done) return pipe(other, done);
    if (space.failures.has(typed)) return done.reject(space.failures.get(typed));
    if (other === undefined) space.await(typed, done, false);
    const provide = (): void => {
      if (!space.modules.has(typed)) space.provide(key, made ?? ofSettled(this.mock, key), type);
      done.fulfill(undefined);
    };
    const come = (): void => (done.state === E.State.Pending ? E.attempt(provide, thrown => done.reject(thrown)) : undefined);
    done.comeNow = come;
    E.inAJob(() => {
      if (done.state !== E.State.Pending) return;
      come();
      mocks.justCome.add(key);
      E.afterJobs(3, () => void mocks.justCome.delete(key));
    });
  }
}

function hasUncalledAsyncFactory(mock: ModuleMock): boolean {
  const f = mock.factory;
  return mock.stage === Stage.NotCalled && f instanceof E.Closure && f.code.kind === E.Kind.Async && awaits(f);
}

function canRequireOriginal(mock: ModuleMock): boolean {
  const key = originalKey(mock.key);
  return hasUncalledAsyncFactory(mock) && (!mocks.hasEntry(key) || mocks.recordOf(key)?.isDone() === true);
}

function asRequired(result: JSObject): JS {
  if (result instanceof CommonModule) return result.exports;
  const ifThere = (name: Atom): JS => (result.has(name) ? result.getProp(name) : undefined);
  const main = E.toBoolean(ifThere("__esModule")) ? ifThere("default") : undefined;
  return main === undefined ? result : main;
}

function noteWhoLoads(key: string): void {
  if (!runner.isOn || runner.isInPreload() || mocks.recordOf(key) !== null) return;
  const cached = mocks.required(key);
  if (!(cached instanceof CommonModule && cached.isLoaded)) mocks.testFileOf.set(key, mocks.testFile);
}

function mockFor(key: string): ModuleMock | undefined {
  if (!runner.isOn && keyOfBuiltin(key) !== null) return undefined;
  const kept = mocks.beingLoaded.get(key);
  if (kept !== undefined && kept.stage !== Stage.NotCalled) {
    if (mocks.isBeingFetched(key)) return kept;
    mocks.beingLoaded.delete(key);
  }
  return mocks.registered.get(keyOfUnwaited(key) ?? key) ?? mocks.registered.get(key);
}

function importsByKey(key: string): boolean {
  return keyOfUnwaited(key) !== null || (mocks.registered.get(key) ?? mocks.beingLoaded.get(key))?.importsOriginal === true;
}

/** What Vitest leaves to Node gets the original. */
function keyForPackage(key: string, importer: string, isImport: boolean): string {
  if (!isInPackage(importer) || keyOfBuiltin(key) !== null) return key;
  const mock = mocks.registered.get(key);
  const hasOriginal = mock !== undefined && mock.isOfVitest && !mock.wasPatchedIn;
  return hasOriginal && (!isImport || isExternal(importer)) ? originalKey(key) : key;
}

class Hooks extends Mocking {
  virtualKey(name: string, from: string): string | null {
    if (mocks.registered.size === 0) return null;
    const key = mocks.looksUpRelative && (name.startsWith("./") || name.startsWith("..")) ? relativePath(from, name) : name;
    return mocks.registered.has(key) ? key : null;
  }

  keyIn(name: string, importer: string): string | null {
    if (!importsByKey(importer)) return null;
    return mocks.running.length > 0 ? keyWhileFactoriesRun(name.slice(1), importer, true) : name.slice(1);
  }

  redirect(key: string, importer: string, isImport: boolean): string {
    const given = mocks.registered.size > 0 ? keyForPackage(key, importer, isImport) : key;
    const found = mocks.running.length > 0 ? keyWhileFactoriesRun(given, importer, isImport) : given;
    if (isImport && mocks.areInUse && mocks.space.keysOf(found).some(typed => mocks.space.throws.has(typed))) evictModules([found]);
    return found;
  }

  defer(key: string, from: E.Modules, todo: Own<() => void>): void {
    if (!mocks.areInUse || from.has(key)) return deferReading(key, from, todo);
    if (mockFor(key) !== undefined) return todo();
    const begun = E.newPromise();
    if (mocks.loadRoots.has(key)) rootFetches.set(key, begun);
    deferReading(key, from, () => (begun.fulfill(undefined), todo()));
  }

  isMocked(key: string): boolean {
    return (mocks.areInUse || mocks.beingLoaded.size > 0) && mockFor(key) !== undefined;
  }

  makeAgain(m: Module, type: string): boolean {
    const mock = m.liveSource;
    if (!m.isLive || !(mock instanceof ModuleMock)) return false;
    new Fetch(mock, m.path, type, mocks.space).enter(m.isCyclic() ? generated(mock, m.path, type, mocks.space) : null);
    return true;
  }

  load(key: string, type: string, space: Space, mayWait: boolean, wantsFile: boolean): Module | JSPromise | null {
    noteWhoLoads(key);
    if (!mocks.areInUse && mocks.beingLoaded.size === 0) return null;
    const mock = wantsFile ? undefined : mockFor(key);
    if (mock === undefined) {
      const original = builtinOfOriginalKey(key);
      if (original !== null) return moduleOfBuiltin(key, E.orUndefined(exportsOfBuiltin(original)));
      return key === EVALUATOR ? newEvaluator() : null;
    }
    const pending = runFor(key, mock, !mayWait);
    if (pending !== null) return new Fetch(mock, key, type, space, space.awaited.has(E.keyOfModule(key, type))).after(pending);
    if (!mayWait || !(space.goesByJobs || space.underWay.includes(key))) return moduleOf(mock, key, type, space);
    return new Fetch(mock, key, type, space).soon(mock.stage === Stage.Settled ? null : generated(mock, key, type, space));
  }

  fill(m: CommonModule, key: string): boolean | null {
    noteWhoLoads(key);
    const mock = mocks.areInUse || mocks.beingLoaded.size > 0 ? mockFor(key) : undefined;
    if (mock === undefined) {
      const original = mocks.areInUse ? builtinOfOriginalKey(key) : null;
      return original === null ? null : (m.finish(E.orUndefined(exportsOfBuiltin(original))), true);
    }
    if (canRequireOriginal(mock)) {
      m.finish(mock.requireOriginal());
      m.space.required.delete(E.keyOfString(key));
      return true;
    }
    const pending = runFor(key, mock, true);
    if (pending !== null) new Fetch(mock, key, "", m.space, true).after(pending), mustBeImported(key);
    if (mock.stage !== Stage.Settled) return m.space.has(key) || m.space.provide(key, moduleOf(mock, key, "", m.space)), false;
    m.finish(asRequired(mock.result!));
    return true;
  }

  requireBuiltin(key: string): JS | Empty {
    if (!mocks.areInUse || !runner.isOn) return EMPTY;
    const original = builtinOfOriginalKey(key);
    if (original !== null) return exportsOfBuiltin(original);
    const mock = mocks.registered.get(key);
    if (mock === undefined || mock.pending !== null || hasUncalledAsyncFactory(mock)) return EMPTY;
    return runFor(key, mock, true) === null ? asRequired(mock.result!) : mustBeImported(key);
  }

  loadAtOnce(key: string, space: Space, load: () => Module, evaluate: (m: Module) => JSObject): JSObject {
    const isOver = (): void => (mocks.loadsAtOnce--, evictWhatHasLoaded());
    mocks.loadsAtOnce++;
    space.underWay.push(key);
    const m = E.attempt<Module>(load, thrown => (space.isOver(key), isOver(), rethrow(thrown)));
    space.isOver(key);
    const result = E.attempt<JSObject>(
      () => evaluate(m),
      thrown => (isOver(), rethrow(thrown)),
    );
    isOver();
    return result;
  }

  giveWayTo(key: string): void {
    mocks.areInUse = true;
    mocks.registered.delete(key);
    evictModules([key]);
  }

  clear(): void {
    for (const mock of [...mocks.registered.values()]) keepInFlight(mock, new Loaded(mock.key));
    mocks.registered.clear();
    mocks.areInUse = mocks.looksUpRelative = false;
    mocks.displaced = [];
    mocks.loadedByImportActual.clear();
    forgetLoads();
  }
}

export function noteImportCall(key: string): void {
  if (mocks.areInUse) noteLoadRoot(key);
}

export function hookIntoLoader(): void {
  if (mocking.hooks !== null || E.outlasting.other !== null) return;
  mocking.hooks = new Hooks();
  E.host.notesRequests = true;
  E.host.hasStandIn = key => mocking.hooks?.isMocked(key) === true;
  E.host.makeAgain = (m, type) => mocking.hooks?.makeAgain(m, type) === true;
  E.host.imports = (key, promise) => {
    noteImportCall(key);
    didStartImport(promise, mocks.areInUse ? key : null);
  };
  const evictNow = (): void => E.attempt(evictWhatHasLoaded, thrown => E.host.report(thrown));
  E.host.hasLoaded = isWell => (mocks.toEvictOnceLoaded.size === 0 ? undefined : isWell ? evictNow() : E.inAJob(() => evictNow()));
}
