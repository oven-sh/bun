"use dough";
// `bun test --isolate=modules`: what a file has done to the global object, the built-ins, `process.env` and the listeners of `process` is undone.
import { EMPTY, stackGuard } from "dough";
import { builtin } from "../../engine/host/builtins.ts";
import * as E from "../../engine/index.ts";
import { Accessor, JSObject, JSSymbol, P, Prop, realm } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";

/** They make streams and clients, or depend on the file. */
const LEFT_ALONE = "stdin stdout stderr sql postgres redis s3 secrets argv mainModule".split(" ");

class Saved {
  readonly properties = new Map<Key, Prop>();
  constructor(readonly of: JSObject) {}
}

function partsOf(p: Prop): JS[] {
  return p.value instanceof Accessor && (p.flags & P.Accessor) !== 0 ? [undefined, p.value.getter, p.value.setter] : [p.value as JS, undefined, undefined];
}

function isSame(a: Prop, b: Prop): boolean {
  const [x, y] = [partsOf(a), partsOf(b)];
  return E.sameValue(x[0], y[0]) && x[1] === y[1] && x[2] === y[2];
}

export class Snapshot {
  private readonly isOfEnvironment: JS = E.getV(builtin("internal/bun/test/environment"), "isEnvironmentGlobal");
  private readonly process: JSObject = E.toObject(builtin("process"));
  private readonly bun: JS = builtin("bun");
  private readonly eventNames: JS = this.process.getProp("eventNames");
  private readonly rawListeners: JS = this.process.getProp("rawListeners");
  private readonly removeListener: JS = this.process.getProp("removeListener");
  private readonly all: Saved[] = [];
  private readonly seen = new Set<JSObject>();
  private readonly variables = new Map<Key, JS>();
  private readonly listeners = new Map<JS, Gc<JS[]>>();

  constructor() {
    for (const addsToBuiltins of ["perf_hooks", "worker_threads"]) builtin(addsToBuiltins);
    this.save(realm.global);
    const env = E.toObject(this.process.getProp("env"));
    for (const key of env.ownKeys()) if (!(key instanceof JSSymbol) && env.getProp(key) !== undefined) this.variables.set(key, env.getProp(key));
    for (const name of this.events()) this.listeners.set(name, this.listenersFor(name));
  }

  private events(): JS[] {
    return E.listFrom(E.call0(this.eventNames, this.process));
  }

  private listenersFor(name: JS): JS[] {
    return E.listFrom(E.call1(this.rawListeners, this.process, name));
  }

  private isTracked(o: JSObject, key: Key): boolean {
    if (o === realm.global || typeof key !== "string") return true;
    return !key.startsWith("_") && !((o === this.process || o === this.bun) && LEFT_ALONE.includes(key));
  }

  private save(o: JSObject): void {
    stackGuard();
    if (this.seen.has(o)) return;
    this.seen.add(o);
    const saved = new Saved(o);
    this.all.push(saved);
    for (const key of o.ownKeys()) {
      const p = this.isTracked(o, key) ? E.attempt(() => o.getOwn(key), E.missing) : E.missing();
      if (p.value === EMPTY) continue;
      saved.properties.set(key, p);
      for (const part of partsOf(p)) if (part instanceof JSObject && (E.isCallable(part) || o === realm.global || key === "prototype")) this.save(part);
    }
    const above = o.getProto();
    if (above !== null) this.save(above);
  }

  private restoreProperties(saved: Saved): void {
    const o = saved.of;
    for (const key of o.ownKeys()) {
      if (o === realm.global && E.call1(this.isOfEnvironment, undefined, E.keyToValue(key)) === true) continue;
      const before = saved.properties.get(key);
      if (before === undefined) {
        if (this.isTracked(o, key)) o.deleteByForce(key);
        continue;
      }
      const now = o.getOwn(key);
      if (isSame(now, before)) continue;
      if ((now.flags & P.Configurable) === 0) {
        if ((before.flags & P.Configurable) !== 0) o.deleteByForce(key);
        else if ((now.flags & P.Writable) === 0) continue;
      }
      o.defineOrThrow(key, E.descOf(before));
    }
    for (const [key, before] of [...saved.properties]) if (!o.hasOwn(key)) o.defineOrThrow(key, E.descOf(before));
  }

  restore(): void {
    for (const saved of this.all.slice()) {
      E.attempt(
        () => this.restoreProperties(saved),
        () => {},
      );
    }
    const env = E.toObject(this.process.getProp("env"));
    for (const key of env.ownKeys()) if (!(key instanceof JSSymbol) && !this.variables.has(key) && env.getProp(key) !== undefined) env.delete(key);
    for (const [key, value] of [...this.variables]) if (!E.strictEquals(env.getProp(key), value)) env.setProp(key, value);
    for (const name of this.events()) {
      const before = this.listeners.get(name);
      for (const f of this.listenersFor(name)) if (before?.includes(f) !== true) E.call2(this.removeListener, this.process, name, f);
    }
  }
}
