"use dough";
// Modules whose exports are looked up in an object each time they are read
import { fixed, stackGuard } from "dough";
import { Desc, JSObject, JSSymbol, missing, Module, Namespace, P, Prop, setOnReceiver, TDZ, Unchanging, uninitialized } from "./index.ts";
import type { JS, Key } from "./index.ts";

export class LiveImport extends Unchanging {
  constructor(
    private readonly of: Module,
    private readonly key: Key,
    name: string,
    /** No other module passes it on. */
    private readonly isDirect: boolean,
  ) {
    super(fixed<JS>(1, TDZ), 0, name);
  }

  get source(): JSObject | null {
    return this.of.liveSource;
  }

  get module(): Module {
    return this.of;
  }

  whenUnset(): JS {
    stackGuard();
    const source = this.of.liveSource;
    if (source === null) uninitialized(this.name);
    return this.isDirect || source.has(this.key) ? source.getProp(this.key) : undefined;
  }
}

export class LiveNamespace extends Namespace {
  private isExported(key: Key): boolean {
    stackGuard();
    return !(key instanceof JSSymbol) && this.of.liveSource?.has(key) === true;
  }

  getOwn(key: Key): Prop {
    if (key instanceof JSSymbol) return super.getOwn(key);
    return this.isExported(key) ? new Prop(this.of.liveSource!.getProp(key), P.All) : missing();
  }

  peek(key: Key): JS {
    return this.of.liveSource === null ? undefined : this.getProp(key);
  }

  has(key: Key): boolean {
    return this.isExported(key) || (key instanceof JSSymbol ? super.has(key) : this.shape.proto?.has(key) === true);
  }

  get(key: Key, receiver: JS): JS {
    if (key instanceof JSSymbol || key === "__esModule") return super.get(key, receiver);
    stackGuard();
    const source = this.of.liveSource;
    if (source === null && key !== "then") uninitialized(String(key));
    return source?.getProp(key);
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    if (key === "__esModule") return super.set(key, value, receiver);
    if (receiver !== this) return this.getOwn(key), setOnReceiver(key, value, receiver);
    stackGuard();
    const source = this.of.liveSource;
    return source !== null && source.set(key, value, source);
  }

  define(key: Key, desc: Desc): boolean {
    if (key instanceof JSSymbol) return super.define(key, desc);
    stackGuard();
    return this.of.liveSource?.define(key, desc) === true;
  }

  delete(key: Key): boolean {
    if (key instanceof JSSymbol) return super.delete(key);
    stackGuard();
    return this.of.liveSource?.delete(key) !== false;
  }

  names(): Key[] {
    stackGuard();
    return this.of.liveSource?.ownKeys().filter(key => !(key instanceof JSSymbol)) ?? [];
  }

  ownKeys(): Key[] {
    return [...this.names(), ...super.ownKeys()];
  }
}
