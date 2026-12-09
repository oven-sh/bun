"use dough";
// Patching modules that are loaded, and making them load again. From jsc/bindings/BunPlugin.cpp
import { EMPTY } from "dough";
import { stringify } from "../../engine/builtins/json.ts";
import { CommonModule } from "../../engine/host/commonjs.ts";
import { typeOfFile } from "../../engine/host/loader.ts";
import * as E from "../../engine/index.ts";
import { JSArray, Module, Namespace, Status } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";
import { exportsOfCommon, isInPackage, keyOfUnwaited, Loaded, mocks, ModuleMock, namesOf, originalKey, Saved, Stage } from "./module-mock.ts";
import { Importers, pathsKnown } from "./module-turns.ts";
import { runner } from "./runner.ts";

let patches = 0;

function variableIn(namespace: Namespace, name: Key): E.Import | null {
  const i = namespace.exports.get(name);
  return i === undefined || i instanceof E.Unchanging ? null : i;
}

/** Empty if it has none yet. What a built-in module has put off stays so. */
export function valueOfVariable(namespace: Namespace, name: Key): JS | Empty {
  const i = variableIn(namespace, name);
  return i === null || E.isUnset(i) || E.isUnread(i) ? EMPTY : i.vars[i.index];
}

/** False if a getter has mocked the module anew, which wins. */
function patchNamespace(mock: ModuleMock, namespace: Namespace): boolean {
  const registered = mocks.registered.get(mock.key);
  const result = mock.result!;
  const from = result instanceof CommonModule ? exportsOfCommon(result.exports, result.ignoresMark) : result;
  const names = namesOf(from);
  const values = names.map<JS>(name => from.getProp(name));
  if (!mocks.isStillRegistered(mock.key, registered)) return false;
  const saved = mock.originalExports;
  if (saved !== null) {
    mock.patchOrder ||= ++patches;
    for (const name of names) {
      if (!saved.values.has(name) && variableIn(namespace, name) !== null) saved.values.set(name, valueOfVariable(namespace, name));
    }
    if (mock.originalOfEvicted === null) mock.patchedNamespace = namespace;
  }
  for (let i = 0; i < names.length; i++) namespace.override(names[i], values[i]);
  return true;
}

export function patch(mock: ModuleMock, loaded: Loaded): void {
  const { namespace, common } = loaded;
  if (namespace?.of.isLive === true) namespace!.of.liveSource = mock;
  else if (namespace !== null && !patchNamespace(mock, namespace)) return;
  if (common === null || mocks.required(mock.key) !== common) return;
  const result = mock.result;
  common.finish(result instanceof CommonModule ? result.exports : result);
}

function restore(namespace: Namespace, saved: Saved): void {
  for (const [name, original] of [...saved.values]) {
    if (original !== EMPTY) namespace.override(name, original);
    else namespace.readAgain(name);
  }
}

/** Node loads these for Vitest, outside of what that mocks and resets. */
export function isExternal(key: string): boolean {
  if (!isInPackage(key)) return false;
  return mocks.recordOf(key)?.isCyclic() !== true || typeOfFile(key.includes("?") ? key.slice(0, key.indexOf("?")) : key) === "module";
}

export class Eviction {
  readonly modules: string[] = [];
  /** They stay, and those that import them go. */
  readonly patched: string[] = [];
  readonly patchedCommon: string[] = [];
  /** What waits for their factories waits for good. */
  readonly abandoned: string[] = [];
  readonly toRestore: string[] = [];
  readonly toStash: string[] = [];
  isOfAll = false;
  sparesPackages = false;
  sparesThisFile = false;
  isEndOfFile = false;
  hasLoadSettled = false;

  get isEmpty(): boolean {
    const count = this.modules.length + this.patched.length + this.patchedCommon.length + this.abandoned.length + this.toRestore.length;
    return count === 0 && !this.isOfAll && !this.isEndOfFile && !this.hasLoadSettled;
  }
}

const evictedOfPreload = new Map<string, Module>();
const evictedCommonOfPreload = new Map<string, JS>();

export function forgetEvicted(): void {
  evictedOfPreload.clear();
  evictedCommonOfPreload.clear();
}

/** What a preload has loaded stays linked to it. */
export function giveBackToMockOfPreload(key: string): void {
  if (mocks.displaced.length === 0 || mocks.testFileOf.has(key)) return;
  const m = mocks.recordOf(key);
  if (m === null || !m.isLive) return;
  for (const mock of mocks.displaced) if (mock.stage === Stage.Settled && mock.key === key) m.liveSource = mock;
}

/** What loads that are under way have asked for, and expect to find again */
function pinned(except: Set<string>): Set<string> {
  const all = new Set<string>(mocks.space.beingMade);
  for (const key of mocks.space.underWay) if (mocks.recordOf(key)?.status === Status.New || mocks.space.isPending(key)) all.add(key);
  for (const typed of mocks.space.awaited.keys()) all.add(typed.slice(typed.indexOf(":") + 1));
  for (const key of except) all.delete(key);
  for (const key of all) {
    const m = mocks.recordOf(key);
    if (m?.status === Status.New) for (const path of pathsKnown(m!)) if (!except.has(path)) all.add(path);
  }
  return all;
}

function move(from: string, to: string): void {
  const space = mocks.space;
  const m = space.find(from);
  const isLoading = m?.status === Status.New ? space.underWay.includes(from) : mocks.justCome.has(from) || space.isPending(from);
  if (m !== undefined && !m.isStranded && !isLoading) {
    space.forget(from);
    if (!space.has(to)) space.provide(to, m);
  }
  const common = mocks.required(from);
  if (!(common instanceof E.JSObject)) return;
  space.required.set(E.keyOfString(to), common);
  space.required.delete(E.keyOfString(from));
}

/** A package is one instance, however often it is mocked. Meanwhile it has the key of the original. */
export function stash(key: string): void {
  if (mocks.hasEntry(originalKey(key))) evictModules([originalKey(key)]);
  move(key, originalKey(key));
}

function childrenOf(m: CommonModule): JS[] {
  const all = m.children.map<JS>(child => child);
  const shown = m.childrenShown;
  if (shown instanceof JSArray && !shown.sparse) for (const child of shown.elems) all.push(E.orUndefined(child));
  return all;
}

function lookAtCache(what: Eviction, keys: string[], importers: Importers): void {
  const keyOf = new Map<JS, string>();
  for (const [key, m] of mocks.space.required) if (!(key instanceof E.JSSymbol) && !keyOf.has(m)) keyOf.set(m, E.keyText(key));
  const add = (importer: CommonModule | null, filename: string | null, imported: JS): void => {
    const [from, to] = [keyOf.get(importer) ?? filename, keyOf.get(imported)];
    if (from !== null && to !== undefined && imported instanceof CommonModule) importers.add(from, to);
  };
  for (const [key, m] of mocks.space.required) {
    if (what.isOfAll && !(key instanceof E.JSSymbol)) {
      const path = E.keyText(key);
      const isAddon = path.endsWith(".node", path.includes("?") ? path.indexOf("?") : path.length);
      if (!isAddon && !(what.sparesPackages && isInPackage(path))) keys.push(path);
    } else if (m instanceof CommonModule) {
      add(m.parent[0] ?? null, m.parentFilename, m);
      for (const child of childrenOf(m)) add(m, m.filename, child);
    }
  }
}

function lookAtRegistry(what: Eviction, keys: string[], importers: Importers): void {
  const keyOf = new Map<Module, string>();
  for (const [typed, m] of mocks.space.modules) if (!keyOf.has(m)) keyOf.set(m, typed.slice(typed.indexOf(":") + 1));
  if (what.isOfAll) for (const typed of mocks.space.awaited.keys()) keys.push(typed.slice(typed.indexOf(":") + 1));
  for (const typed of [...mocks.space.failures.keys(), ...mocks.space.throws.keys()]) keys.push(typed.slice(typed.indexOf(":") + 1));
  for (const [typed, m] of mocks.space.modules) {
    const key = typed.slice(typed.indexOf(":") + 1);
    if ((what.isOfAll && !(what.sparesPackages && isExternal(key))) || m.isStranded || m.hasThrown()) keys.push(key);
    const mocked = keyOfUnwaited(key);
    if (mocked !== null) importers.add(key, mocked);
    for (const path of pathsKnown(m)) importers.add(key, path);
    if (what.isOfAll) continue;
    for (const imported of m.modulesImported()) {
      const registered = keyOf.get(imported);
      if (registered !== undefined) importers.add(key, registered);
      else if (what.isEndOfFile && imported.isLive && mocks.testFileOf.has(key)) keys.push(key);
    }
  }
}

/** Those loads are given up. */
function neverLoaded(what: Eviction, keys: string[], importers: Importers): Set<string> {
  const never = new Set<string>();
  const underWay = mocks.space.underWay;
  for (const key of what.abandoned) if (mocks.isBeingFetched(key)) never.add(key);
  for (const key of never) keys.push(key);
  for (const key of never) for (const importer of importers.of(key)) if (mocks.recordOf(importer)?.status === Status.New) never.add(importer);
  for (let i = underWay.length - 1; i >= 0; i--) if (never.has(underWay[i])) underWay.splice(i, 1);
  return never;
}

function leaveCache(key: string, isFileRunning: boolean): void {
  const m = evictedOfPreload.get(key) ?? mocks.recordOf(key);
  const common = mocks.required(key);
  if (isFileRunning && (m === null || (!m.isLive && !m.isCyclic())) && !mocks.testFileOf.has(key)) {
    if (common instanceof E.JSObject && !evictedCommonOfPreload.has(key)) evictedCommonOfPreload.set(key, common);
    const original = mocks.registered.get(key)?.originalCommonExports;
    if (mocks.registered.has(key) && original !== EMPTY && common instanceof CommonModule) common.exports = original;
  }
  mocks.space.required.delete(E.keyOfString(key));
}

function leaveRegistry(key: string, isFileRunning: boolean): void {
  giveBackToMockOfPreload(key);
  const m = mocks.space.find(key);
  if (isFileRunning && m !== undefined && !m.isStranded && !mocks.testFileOf.has(key) && !evictedOfPreload.has(key)) evictedOfPreload.set(key, m);
  mocks.removeEntry(key);
  mocks.ranksAreStale = true;
  mocks.beingLoaded.delete(key);
  mocks.loadedByImportActual.delete(key);
}

function forgetOriginal(mock: ModuleMock): void {
  if (mock.patchedNamespace !== null) mock.originalOfEvicted ??= mock.originalExports;
  mock.originalExports = mock.originalNamespace = null;
}

/** With those that import them, but for what preloads have loaded. What is being loaded has to wait. */
export function evict(what: Eviction): void {
  const named = what.modules.splice(0).filter(key => !mocks.toEvictOnceLoaded.has(key));
  for (const key of named) what.modules.push(key);
  if (what.isEmpty) return;
  const found = [...named, ...mocks.toEvictOnceLoaded, ...what.patched, ...what.patchedCommon];
  const [staysInRegistry, staysInCache] = [new Set<string>(what.patched), new Set<string>(what.patchedCommon)];
  const importers = new Importers();
  lookAtRegistry(what, found, importers);
  lookAtCache(what, found, importers);
  const loading = pinned(neverLoaded(what, found, importers));
  const evicted = new Set<string>(found);
  const keys = [...evicted];
  for (let i = 0; i < keys.length && !what.isOfAll; i++) {
    const key = keys[i];
    const stays = staysInRegistry.has(key) || staysInCache.has(key);
    for (const importer of importers.of(key)) {
      const testFile = mocks.testFileOf.get(importer);
      if ((what.toRestore.includes(key) || what.toStash.includes(key)) && isExternal(importer)) continue;
      if (testFile === undefined || importer === key || (stays && what.sparesThisFile && testFile === mocks.testFile)) continue;
      const stayed = [staysInRegistry.delete(importer), staysInCache.delete(importer)].includes(true);
      if (!evicted.has(importer) || stayed) keys.push(importer);
      evicted.add(importer);
    }
  }
  const isFileRunning = runner.isOn && !runner.isInPreload();
  const stay = new Set<string>();
  for (const key of keys) {
    if (loading.has(key)) {
      stay.add(key);
      continue;
    }
    if (!staysInRegistry.has(key)) leaveRegistry(key, isFileRunning);
    if (!staysInCache.has(key)) leaveCache(key, isFileRunning);
    const mock = mocks.registered.get(key);
    if (mock !== undefined && !staysInRegistry.has(key)) forgetOriginal(mock);
    if (mock !== undefined && !staysInCache.has(key)) mock.originalCommonExports = EMPTY;
  }
  for (const key of what.toRestore) if (!stay.has(key)) move(originalKey(key), key);
  mocks.toEvictOnceLoaded = stay;
}

export function evictModules(keys: string[]): void {
  const what = new Eviction();
  for (const key of keys) what.modules.push(key);
  evict(what);
}

export function evictAfterLoading(keys: string[]): void {
  for (const key of keys) mocks.toEvictOnceLoaded.add(key);
}

export function evictWhatHasLoaded(): void {
  if (mocks.toEvictOnceLoaded.size === 0 || mocks.loadsAtOnce > 0) return;
  const what = new Eviction();
  what.hasLoadSettled = true;
  evict(what);
}

/** A load gets the same result each time that it asks. */
export function keepInFlight(mock: ModuleMock, loaded: Loaded): void {
  if (loaded.isStale && mock.stage !== Stage.NotCalled && !mocks.beingLoaded.has(mock.key)) mocks.beingLoaded.set(mock.key, mock);
}

export function unmockInto(what: Eviction, mock: ModuleMock): void {
  const key = mock.key;
  mocks.registered.delete(key);
  const loaded = new Loaded(key);
  keepInFlight(mock, loaded);
  if (mock.didStash || (mock.isOfVitest && isInPackage(key))) what.toRestore.push(key);
  const saved = mock.originalOfEvicted ?? mock.originalExports;
  if (mock.patchedNamespace !== null && saved !== null) restore(mock.patchedNamespace, saved);
  const wasPatched = loaded.namespace?.of.isLive !== true && mock.originalExports !== null;
  const common = mock.originalCommonExports;
  if (common !== EMPTY && loaded.common !== null) loaded.common.exports = common;
  if (wasPatched) what.patched.push(key);
  if (common !== EMPTY) what.patchedCommon.push(key);
  else if (!wasPatched && (loaded.isAny || loaded.isStale)) what.modules.push(key);
}

export function unmock(mock: ModuleMock): void {
  const what = new Eviction();
  unmockInto(what, mock);
  evict(what);
}

export function giveBackModulesOfPreload(): void {
  const keys = [...evictedOfPreload.keys(), ...evictedCommonOfPreload.keys()];
  if (keys.length === 0) return;
  evictModules(keys);
  for (const key of keys) {
    if (mocks.toEvictOnceLoaded.has(key)) continue;
    mocks.testFileOf.delete(key);
    const m = evictedOfPreload.get(key);
    if (m !== undefined && !mocks.space.has(key)) mocks.space.provide(key, m);
    if (evictedCommonOfPreload.has(key)) mocks.space.required.set(E.keyOfString(key), evictedCommonOfPreload.get(key));
    evictedOfPreload.delete(key);
    evictedCommonOfPreload.delete(key);
  }
}

/** Says, in lines that follow others, what they were stuck on. */
export function evictUnfinishedModules(): string {
  const space = mocks.space;
  const fetching = [...space.awaited.keys()].filter(typed => !space.modules.has(typed)).map(typed => typed.slice(typed.indexOf(":") + 1));
  const unfinished = [...space.modules].filter(entry => entry[1].status !== Status.Evaluated && !entry[1].isStranded);
  const awaiting = unfinished.map(entry => entry[1]).filter(m => m.orderOfAwaiting() !== 0);
  awaiting.sort((a, b) => a.orderOfAwaiting() - b.orderOfAwaiting());
  for (const entry of unfinished) space.modules.delete(entry[0]);
  space.awaited.clear();
  space.underWay.length = 0;
  E.attempt(evictWhatHasLoaded, () => {});
  const quoted = (key: string): string => E.toStr(stringify(key, undefined, undefined));
  const notes = awaiting.map(m => "\nnote: unsettled top-level await in " + quoted(m.path));
  for (const key of fetching.sort()) notes.push("\nnote: an onLoad() plugin or a mock.module() factory never settled for " + quoted(key));
  return notes.slice(0, 5).join("") + (notes.length > 5 ? "\nnote: and " + (notes.length - 5) + " more" : "");
}
