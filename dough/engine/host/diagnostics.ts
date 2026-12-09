"use dough";
// What node:diagnostics_channel and node:async_hooks ask of native code
import * as E from "../index.ts";
import { JSObject, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { expose, text } from "./system.ts";
import { eachGlobal, former } from "./renewal.ts";

/** The functions to publish through, by the names in DiagnosticsHook.h. There is one only while somebody is subscribed. */
export let hooks: Gc<Map<string, JSObject>> = new Map<string, JSObject>();
eachGlobal<Gc<Map<string, JSObject>>>(it => former(hooks, (hooks = it)), () => new Map<string, JSObject>());

/** What to print in place of what `method` prints, or null */
export function publishedFrom(name: string, values: JS[], method: JS, callee: JS = undefined): JS[] | null {
  const hook = hooks.get(name);
  const changed = hook === undefined ? undefined : E.call3(hook, undefined, E.arrayOf(values), method, callee);
  if (changed === undefined) return null;
  const list = E.toObject(changed);
  const printed: JS[] = [];
  for (let i = 0, n = Math.min(E.lengthOf(list), 255); i < n; i++) printed.push(E.getIndex(list, i));
  if (printed.length === 0 && (values.length > 0 || method !== undefined)) printed.push("");
  return printed;
}

function calling(f: JS, v: JS): void {
  E.attempt(
    () => void E.call1(f, undefined, v),
    thrown => E.host.report(thrown),
  );
}

function observe(promise: JS, then: JS, fulfilled: JS, rejected: JS): boolean {
  const isUsual = then instanceof E.Builtin && then === then.realm.promiseThen;
  if (!(promise instanceof E.JSPromise) || (promise.shape.proto !== realm.promiseShape.proto && !isUsual)) return false;
  promise.observe(
    value => calling(fulfilled, value),
    reason => calling(rejected, reason),
  );
  return true;
}

const privates = new Map<string, E.JSSymbol>();

/** A key that programs cannot get at */
export function privateName(name: string): E.JSSymbol {
  let made = privates.get(name);
  if (made === undefined) privates.set(name, (made = new E.JSSymbol("$" + name)));
  made.isPrivate = true;
  return made;
}

export function exposeDiagnostics(b: JSObject): void {
  expose(b, "setDiagnosticsHook", 2, (self, args) => {
    const hook = args.at(1);
    return void (hook instanceof JSObject ? hooks.set(text(args.at(0), "name"), hook) : hooks.delete(text(args.at(0), "name")));
  });
  expose(b, "diagnosticsHook", 1, (self, args) => hooks.get(text(args.at(0), "name")));
  expose(b, "observePromise", 4, (self, args) => observe(args.at(0), args.at(1), args.at(2), args.at(3)));
  expose(b, "privateName", 1, (self, args) => privateName(text(args.at(0), "name")));
}
