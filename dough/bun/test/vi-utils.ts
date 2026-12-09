"use dough";
"use on demand";
// `vi.stubEnv()` and its like. From jsc/bindings/ViUtils.cpp
import { EMPTY } from "dough";
import { binding, builtin } from "../../engine/host/builtins.ts";
import { later } from "../../engine/host/loop.ts";
import { expose } from "../../engine/host/system.ts";
import { withGlobal } from "../../engine/host/renewal.ts";
import * as E from "../../engine/index.ts";
import { JSObject, JSPromise, P, Prop, realm, State } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";
import { eachDespiteErrors } from "./direct.ts";
import { isWaitingForFactory } from "./module-turns.ts";
import { runner } from "./runner.ts";

class Stubs {
  private readonly originals = new Map<Key, Prop>();
  readonly ofPreload = new Map<Key, JS>();

  areAny = false;

  remember(key: Key, read: () => Prop): void {
    this.areAny = true;
    if (this.originals.has(key)) return;
    const original = read();
    this.originals.set(key, original);
  }

  didStub(key: Key, value: JS): void {
    if (runner.isInPreload()) this.ofPreload.set(key, value);
  }

  forget(): void {
    this.originals.clear();
    this.ofPreload.clear();
    this.areAny = false;
  }

  restoreAll(restore: (key: Key, original: Prop) => void): void {
    const all = [...this.originals];
    this.originals.clear();
    this.areAny = false;
    if (runner.isLoadingPreload) this.ofPreload.clear();
    eachDespiteErrors(all, entry => restore(entry[0], entry[1]));
  }
}
const globals = new Stubs();
const variables = new Stubs();

function stubGlobal(key: Key, value: JS): void {
  const global = realm.global;
  globals.remember(key, () => global.getOwn(key));
  global.defineOrThrow(key, E.dataDesc(value, P.All));
  globals.didStub(key, value);
}

export function unstubAllGlobals(): void {
  const global = realm.global;
  if (!globals.areAny) return;
  globals.restoreAll((key, p) => (p.value === EMPTY ? void global.delete(key) : global.defineOrThrow(key, E.descOf(p))));
}

export function ownEnvironment(): JSObject {
  builtin("process");
  return E.toObject(E.invoke0(binding(), "ownEnvironment"));
}

/** Tests put copies in its place. */
function processEnv(): JSObject {
  const env = E.getV(builtin("process"), "env");
  return env instanceof JSObject ? env : ownEnvironment();
}

function setVariable(env: JSObject, key: Key, value: JS): void {
  if (value === undefined) env.delete(key);
  else env.setProp(key, value);
}

function stubEnv(name: string, given: JS): void {
  const isFlag = name === "DEV" || name === "PROD" || name === "SSR";
  const value = given === undefined ? undefined : !isFlag ? E.toStr(given) : E.toBoolean(given) ? "1" : "";
  const env = processEnv();
  const key = E.keyOfString(name);
  variables.remember(key, () => {
    const p = env.getOwn(key);
    return p.value instanceof E.Accessor ? new Prop(E.callGetter(p.value, env), 0) : p;
  });
  setVariable(env, key, value);
  variables.didStub(key, value);
}

export function unstubAllEnvs(): void {
  if (!variables.areAny) return;
  const env = processEnv();
  variables.restoreAll((key, p) => setVariable(env, key, E.orUndefined(p.value)));
}

export function stubWhatPreloadStubbed(): void {
  eachDespiteErrors([...variables.ofPreload], entry => stubEnv(E.keyText(entry[0]), entry[1]));
  eachDespiteErrors([...globals.ofPreload], entry => stubGlobal(entry[0], entry[1]));
}

const imports = new Map<JSPromise, string | null>();
withGlobal(() => void (globals.forget(), variables.forget(), imports.clear()));

/** Only modules are waited for, and a factory is none. */
function pendingImport(): JSPromise | null {
  let pending: JSPromise | null = null;
  for (const [promise, key] of [...imports]) {
    if (promise.state !== State.Pending) imports.delete(promise);
    else if (pending === null && !(key !== null && isWaitingForFactory(key))) pending = promise;
  }
  return pending;
}

export function didStartImport(promise: JSPromise, key: string | null): void {
  if (imports.size >= 16 && (imports.size & (imports.size - 1)) === 0) pendingImport();
  imports.set(promise, key);
}

export function forgetImports(): void {
  imports.clear();
}

function fulfillOnceImportsSettle(promise: JSPromise): void {
  const again = (): void => fulfillOnceImportsSettle(promise);
  later(0, () => {
    const pending = pendingImport();
    if (pending === null) return promise.fulfill(undefined);
    const wasHandled = pending.handled;
    pending.whenSettled(
      () => again(),
      () => again(),
    );
    pending.handled = wasHandled;
  });
}

export function putViUtilities(vi: JSObject): void {
  expose(vi, "stubEnv", 2, (self, args) => (stubEnv(E.toStr(args.at(0)), args.at(1)), self));
  expose(vi, "unstubAllEnvs", 0, self => (unstubAllEnvs(), self));
  expose(vi, "stubGlobal", 2, (self, args) => (stubGlobal(E.toKey(args.at(0)), args.at(1)), self));
  expose(vi, "unstubAllGlobals", 0, self => (unstubAllGlobals(), self));
  expose(vi, "dynamicImportSettled", 0, () => {
    const promise = E.newPromise();
    fulfillOnceImportsSettle(promise);
    return promise;
  });
}
