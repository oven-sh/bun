"use dough";
"use on demand";
// What ConsoleObject.rs asks bindings.cpp: names, and the properties to show
import { EMPTY } from "dough";
import { ProxyObject } from "../builtins/proxy.ts";
import * as E from "../index.ts";
import { Accessor, Closure, JSObject, JSSymbol, O, P, realm } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { Attribute } from "../web/dom-exception.ts";
import { CommonModule } from "./commonjs.ts";
import { ImportMeta } from "./import-meta.ts";
import { Named, symPrintAs } from "./printable.ts";
import { eachGlobal, former } from "./renewal.ts";
import { Environment } from "./variables.ts";

/** Their getters are called. */
export let webPrototypes: Gc<Set<JSObject>> = new Set<JSObject>();
eachGlobal<Gc<Set<JSObject>>>(it => former(webPrototypes, (webPrototypes = it)), () => new Set<JSObject>());

/** Runs no code. */
export function dataOf(from: JSObject, key: Key): JS {
  for (let o: JSObject | null = from; o !== null && !(o instanceof ProxyObject); o = o.shape.proto) {
    const p = o.getOwn(key);
    if (p.value !== EMPTY) return (p.flags & P.Accessor) === 0 ? p.value : undefined;
  }
  return undefined;
}

export function ownFormat(from: JSObject): JS {
  for (let o = from.shape.proto; o !== null && o !== realm.objectProto; o = o.shape.proto) {
    const slot = o.shape.find(symPrintAs);
    if (slot >= 0) return o.slot(slot);
  }
  return undefined;
}

/** What is on `Object.prototype` does not count. */
export function propertyOf(o: JSObject, key: Key): JS {
  const v = o.getProp(key);
  return v !== undefined && v === realm.objectProto.getOwn(key).value && !o.hasOwn(key) ? undefined : v;
}

/** Bun has native code for it. */
export function isNative(f: JS): boolean {
  return f instanceof E.NativeFunction || (f instanceof Closure && f.code.source.isNative);
}

/** Their native class has their name. */
export const NAMED_CONSTRUCTORS = new Set<string>(
  (
    "AbortController AbortSignal BroadcastChannel Buffer ByteLengthQueuingStrategy CString CloseEvent CompressionStream Cookie CookieMap " +
    "CountQueuingStrategy CryptoKey CustomEvent DOMException DecompressionStream DiffieHellman Dirent ECDH ErrorEvent Event EventTarget File " +
    "FormData Headers KeyObject MIMEParams MIMEType MessageChannel MessageEvent MessagePort Module ModuleGraph Performance PerformanceEntry " +
    "PerformanceMark PerformanceMeasure PerformanceObserver PerformanceObserverEntryList PerformanceResourceTiming PerformanceServerTiming " +
    "PerformanceTiming Proxy ReadableByteStreamController ReadableStream ReadableStreamBYOBReader ReadableStreamBYOBRequest " +
    "ReadableStreamDefaultController ReadableStreamDefaultReader Script Stats StringDecoder SubtleCrypto TextDecoderStream TextEncoder " +
    "TextEncoderStream TransformStream TransformStreamDefaultController URL URLPattern URLSearchParams WebSocket WebView Worker " +
    "WritableStream WritableStreamDefaultController WritableStreamDefaultWriter X509Certificate"
  ).split(" "),
);

export function isClass(f: JSObject): boolean {
  if (f instanceof Closure) return f.code.isClass || (f.code.source.isNative && f.code.isConstructor && dataOf(f, "prototype") === f.getProp("prototype") && isShared(f));
  return f instanceof E.Builtin && !(f instanceof E.BoundFunction) && !(f instanceof E.OfOld) && E.isConstructor(f) && f !== realm.promiseConstructor && f.ownName() !== "nextTick" && f.ownName() !== "from";
}

/** A function that is written to be constructed has more on its prototype than it was born with. */
function isShared(f: Closure): boolean {
  const proto = dataOf(f, "prototype");
  return proto instanceof JSObject && (proto.shape.count > 1 || proto.shape.proto !== realm.objectProto);
}

const WITH_WORD =
  " [Symbol.species] [Symbol.toStringTag] byteLength detached maxByteLength resizable growable disposed size __proto__ " +
  "dotAll flags global hasIndices ignoreCase multiline source sticky unicode unicodeSets ";

/** Most of Bun's getters and setters go without the word in front. */
function nameOfNative(f: JSObject, name: string): string {
  if (!E.isPart(name)) return name;
  const bare = name.slice(4);
  if (f instanceof Closure) return bare === "offset" || bare === "parent" ? name : bare;
  if (bare === "JSTag" || bare === "exports" || (f.flags & O.Constructor) !== 0) return name;
  if (!(f instanceof E.NativeFunction) || !f.isOfLanguage) return bare;
  const ofTyped = realm.typedShapes[0].proto!.shape.proto!.getOwn(E.keyOfString(bare)).value;
  return WITH_WORD.includes(" " + bare + " ") || (ofTyped instanceof Accessor && ofTyped.getter === f) ? name : bare;
}

function declaredName(f: JS): string {
  if (f instanceof E.BoundFunction) return isBoundToNameless(f) ? "" : f.targetName;
  if (f instanceof E.Builtin) return E.isUnnamed(f) ? "" : nameOfNative(f, f.ownName());
  if (!(f instanceof Closure)) return "";
  const { source, start, isClass } = f.code;
  if (source.head >= 0 && start === 1) return "anonymous";
  const name = source.isNative ? dataOf(f, "name") : f.code.mayBeMoved ? E.host.nameOfMoved(f.code) : f.code.name;
  if (typeof name !== "string") return "";
  if (!source.isInternal && E.isPart(name) && !"'\"".includes(source.slice(start, start + 1))) return name.slice(4);
  if (!source.isInternal && source.slice(Math.max(start - 9, 0), start).replaceAll(" ", "").endsWith("]:") && E.isNamedAfterPlace(f.code)) return "";
  if (source.isNative) return nameOfNative(f, name);
  if (!source.isInternal) return E.starred(f.code, name);
  if (dataOf(f, "name") === "") return "";
  if (isClass) return E.isNamedAfterPlace(f.code) ? "" : name;
  const head = source.slice(start, start + name.length + 24).replace("static ", "").replace("*", " ").replace("async ", "").replaceAll('"', "").trimStart();
  return !E.isPart(name) && ["function ", "function  ", ""].some(word => head.startsWith(word + name + "(")) ? name : "";
}

/** As long as nobody has asked for its name */
function isBoundToNameless(f: E.BoundFunction): boolean {
  const target = f.target;
  return (f.flags & E.O.Lazy) !== 0 && target instanceof Closure && f.targetName === target.code.name && E.isNamedAfterPlace(target.code);
}

function displayName(f: JS): string {
  if (!(f instanceof E.JSFunction)) return "";
  const shown = f.getOwn("displayName").value;
  return typeof shown === "string" && shown !== "" ? shown : declaredName(f);
}

function tagOf(o: JSObject): string {
  const tag = o.getProp(E.symToStringTag);
  return typeof tag === "string" ? tag : "";
}

/** `getName` */
export function nameOf(v: JS): string {
  return v instanceof JSObject ? displayName(v) || tagOf(v) : "";
}

/** `getNameProperty` */
export function namePropertyOf(o: JSObject): string {
  return tagOf(o) || (o instanceof Closure && E.isNamedAfterPlace(o.code) ? "" : declaredName(o));
}

/** `getClassName` */
export function classOf(o: JSObject): string {
  if (o instanceof E.JSFunction) return namePropertyOf(o);
  if (o instanceof Named) return o.nativeName();
  if (o instanceof E.GlobalObject && dataOf(o, E.symToStringTag) === "process") return "process";
  const first = dataOf(o, "constructor");
  const isNamed = displayName(first) !== "";
  const above = o.shape.proto;
  const c = isNamed || above === null ? first : dataOf(above, "constructor");
  const name = displayName(c);
  const isOwn = c instanceof E.JSFunction && name !== "Object";
  if (isOwn && (name !== "" || E.isOrdinary(o) || o.className() !== "Object")) return name || o.className();
  const tag = dataOf(o, E.symToStringTag);
  return typeof tag === "string" && tag !== "" ? tag : o instanceof E.OtherGlobal ? "JSGlobalProxy" : o.className();
}

export function objectName(o: JSObject): string {
  const name = classOf(o);
  if (o === realm.global || o instanceof E.OtherGlobal) return ["Object", "JSGlobalProxy", o.className()].includes(name) ? "" : name;
  if (name !== "Object") return name;
  if (o instanceof Environment) return "ProcessEnv";
  return o instanceof ImportMeta ? "ImportMeta" : o instanceof CommonModule ? "Module" : o.getProto() === null ? "[Object: null prototype]" : "";
}

function quietly(get: () => JS, otherwise: JS): JS {
  return E.attempt<JS>(get, () => otherwise);
}

function showsValues(holder: JSObject, getter: JS): boolean {
  if (!(getter instanceof E.NativeFunction)) return getter instanceof Closure && getter.code.source.isNative && getter.code.source.path !== "node:bun:wrap";
  const tag = dataOf(holder, E.symToStringTag);
  if (typeof tag !== "string") return false;
  return ["Intl.", "Temporal.", "WebAssembly.Memory", "WebAssembly.Table", "WebAssembly.Exception", "Symbol"].some(start => tag.startsWith(start));
}

/** The value, or the `Accessor` if that is what is shown. */
function shownValue(o: JSObject, holder: JSObject, key: Key, own: JS, callsOwn: boolean): JS {
  if (!(own instanceof Accessor)) return own;
  const isCustom = own instanceof Attribute || webPrototypes.has(holder) || showsValues(holder, own.getter);
  if (isCustom) return quietly(() => E.callGetter(own, o), undefined);
  return callsOwn && holder === o ? quietly(() => E.callGetter(own, o), own) : own;
}

/** Missing if it cannot be had */
function ownOf(holder: JSObject, key: Key): E.Prop {
  const isField = (holder.flags & O.Declared) !== 0 && E.isEnumerable(holder, key);
  if (isField) return E.attempt(() => new E.Prop(E.seen(holder, key), P.All), E.missing);
  return E.isOrdinary(holder) ? holder.getOwn(key) : E.attempt(() => holder.getOwn(key), E.missing);
}

/** In the order in which they have been added, if there is nothing special about them */
function keysOfValues(o: JSObject): Key[] | null {
  const shape = o.shape;
  if (!E.isOrdinary(o) || shape.hasIndices || shape.find("__proto__") >= 0 || (o.flags & O.Declared) !== 0) return null;
  const keys: Key[] = [];
  for (let i = 0; i < shape.count; i++) {
    const key = shape.table.keys[i];
    if (key === EMPTY) continue;
    if ((shape.flagsAt(i) & P.Accessor) !== 0) return null;
    keys.push(key as Key);
  }
  return keys;
}

function endsWalk(o: JSObject): boolean {
  if (o === realm.objectProto || o === realm.functionProto || o instanceof E.OtherGlobal) return true;
  return o.shape.proto === null ? E.isObjectPrototype(o) : o instanceof E.NativeFunction && o === o.realm.functionProto;
}

/** `forEachProperty`: the enumerable ones of its own, and all that it inherits from up to four others */
export function eachProperty(o: JSObject, callsOwn: boolean, visit: (key: Key, value: JS) => void): void {
  const seen = new Set<Key>();
  const isAlone = o.shape.proto === realm.objectProto;
  const above = o.shape.count === 0 && E.isOrdinary(o) ? o.shape.proto : null;
  let holder: JSObject | null = above ?? o;
  let count = above === null ? 0 : 1;
  for (let keys = keysOfValues(holder); keys !== null; keys = keysOfValues(holder)) {
    let hasAny = false;
    for (const key of keys) {
      if (key === "constructor" || key === E.symToStringTag || (key === "__esModule" && holder !== o)) continue;
      if (key instanceof JSSymbol && key.isPrivate) {
        hasAny ||= key.description?.startsWith("#") === true;
        continue;
      }
      if (!isAlone && seen.has(key)) continue;
      const p = holder.getOwn(key);
      const isHidden = holder === o && (p.flags & P.Enumerable) === 0;
      if (!isAlone || isHidden) seen.add(key);
      if (p.value === EMPTY || isHidden) continue;
      hasAny = true;
      visit(key, p.value);
    }
    if (!hasAny) break;
    holder = count++ < 5 ? holder.getProto() : null;
    if (holder === null || endsWalk(holder)) return;
  }
  /** It is asked for all that is not found before it. */
  let proxy: ProxyObject | null = null;
  const before = new Set<Key>();
  for (; holder !== null && (holder === o || !endsWalk(holder)) && count++ < 5; holder = holder.getProto()) {
    const from = holder;
    if (proxy === null && from instanceof ProxyObject) {
      proxy = from;
      for (const key of seen) before.add(key);
    }
    const asked = proxy;
    for (const key of from.ownKeys()) {
      if (key === "constructor" || (asked === null ? seen : before).has(key)) continue;
      const p = asked !== null ? E.attempt(() => new E.Prop(asked.get(key, o), P.All), E.missing) : ownOf(from, key);
      if (p.value === EMPTY || seen.has(key)) continue;
      const isHidden = (p.flags & P.Enumerable) === 0;
      if (isHidden && (key === E.symToStringTag || key === "__proto__" || key === "__esModule")) continue;
      seen.add(key);
      if (from !== o || !isHidden) visit(key, shownValue(o, from, key, p.value, callsOwn));
    }
    if ((from.flags & O.Callable) !== 0 || from === realm.global || from instanceof E.OtherGlobal) break;
  }
}

export function eachNamedProperty(o: JSObject, visit: (key: Key, value: JS) => void): void {
  const keys: Key[] = [];
  for (let i = 0; i < o.shape.count; i++) {
    const key = o.shape.table.keys[i];
    if (typeof key === "string" && key !== "constructor" && E.indexOfKey(key) < 0) keys.push(key);
  }
  for (let i = 0; i < o.shape.count; i++) {
    const key = o.shape.table.keys[i];
    if (key instanceof JSSymbol && !key.isPrivate) keys.push(key);
  }
  for (const key of keys) {
    const { value, flags } = o.getOwn(key);
    if (value !== EMPTY && (flags & P.Enumerable) !== 0) visit(key, shownValue(o, o, key, value, false));
  }
}

export function textOfKey(key: Key): string {
  return key instanceof JSSymbol ? (key.description ?? "") : E.keyText(key);
}

function byCodePoints(a: string, b: string): int {
  for (let i = 0; i < a.length && i < b.length; i++) {
    if (a.charCodeAt(i) !== b.charCodeAt(i)) return a.codePointAt(i)! - b.codePointAt(i)!;
  }
  return a.length - b.length;
}

export function eachPropertyInOrder(o: JSObject, visit: (key: Key, value: JS) => void): void {
  const keys = o.ownKeys().filter(key => key !== "constructor" && (ownOf(o, key).flags & P.Enumerable) !== 0);
  keys.sort((a, b) => byCodePoints(textOfKey(a), textOfKey(b)));
  for (const key of keys) {
    const own = ownOf(o, key).value;
    if (own !== EMPTY) visit(key, shownValue(o, o, key, own, false));
  }
}
