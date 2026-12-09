"use dough";
"use on demand";
// `import.meta.env` in tests: `process.env` as it is now, and the variables of Vite. From jsc/bindings/ImportMetaEnv.cpp
import { EMPTY, stackGuard } from "dough";
import { Named } from "../../engine/host/printable.ts";
import * as E from "../../engine/index.ts";
import { JSObject, JSSymbol, O, P, Prop, realm } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";

const OF_VITE: Key[] = ["BASE_URL", "MODE", "DEV", "PROD", "SSR"];

function isBoolean(key: Key): boolean {
  return key === "DEV" || key === "PROD" || key === "SSR";
}

function isOfVite(key: Key): boolean {
  return key === "BASE_URL" || key === "MODE" || isBoolean(key);
}

export class ImportMetaEnv extends Named {
  private readonly isProduction: boolean;

  constructor(
    private readonly process: JSObject,
    private readonly original: JSObject,
  ) {
    super(E.rootShape(realm.objectProto).special());
    this.flags = O.Exotic | O.Extensible;
    this.isProduction = original.getProp("NODE_ENV") === "production";
  }

  nativeName(): string {
    return "ImportMetaEnv";
  }

  passesWritesOn(): boolean {
    return true;
  }

  env(): JSObject {
    stackGuard();
    const env = this.process.getProp("env");
    return env instanceof JSObject && !(env instanceof ImportMetaEnv) ? env : this.original;
  }

  private defaultOf(key: Key): JS {
    if (key === "SSR") return !realm.global.has("document");
    return key === "BASE_URL" ? "/" : key === "MODE" ? "test" : (key === "PROD") === this.isProduction;
  }

  getOwn(key: Key): Prop {
    if (key instanceof JSSymbol && key.isPrivate) return E.missing();
    const env = this.env();
    const p = env.getOwn(key);
    const value = p.value instanceof E.Accessor ? env.getProp(key) : p.value;
    if (value === EMPTY || E.isCallable(value)) return isOfVite(key) ? new Prop(this.defaultOf(key), P.All) : E.missing();
    const flags = p.value instanceof E.Accessor ? (p.flags & P.All) | P.Writable : p.flags;
    return new Prop(isBoolean(key) ? E.toBoolean(value) : value, flags);
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    if (receiver !== this) return super.set(key, value, receiver);
    const env = this.env();
    return env.set(key, !isBoolean(key) ? value : E.toBoolean(value) ? "1" : "", env);
  }

  define(key: Key, desc: E.Desc): boolean {
    return this.env().define(key, desc);
  }

  delete(key: Key): boolean {
    return this.env().delete(key);
  }

  ownKeys(): Key[] {
    const keys = this.env().ownKeys();
    return keys.concat(OF_VITE.filter(key => !keys.includes(key)));
  }

  preventExtensions(): boolean {
    return false;
  }
}
