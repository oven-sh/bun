"use dough";
import { errorOf, flat, isInt32 } from "dough";
import { ProxyObject } from "../builtins/proxy.ts";
import { decode } from "../builtins/uri.ts";
import * as E from "../index.ts";
import { P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { eachGlobal, former } from "./renewal.ts";

let protosOfCodes: Gc<Map<string, Map<string, E.JSObject>>> = new Map<string, Map<string, E.JSObject>>();
eachGlobal<Gc<Map<string, Map<string, E.JSObject>>>>(it => former(protosOfCodes, (protosOfCodes = it)), () => new Map<string, Map<string, E.JSObject>>());

function textOfCoded(self: JS): JS {
  const [name, code, message] = [E.getV(self, "name"), E.getV(self, "code"), E.getV(self, "message")];
  return E.concat(E.concatFew(E.toStr(name), " [", E.toStr(code), "]: ", ""), E.toStr(message));
}

function protoOfCode(base: E.JSObject, name: string, code: string): E.JSObject {
  const known = protosOfCodes.get(name)?.get(code);
  if (known?.shape.proto === base) return known;
  const proto = E.newProto(base);
  proto.append("name", name, P.All);
  proto.append("code", code, P.All);
  proto.append("toString", E.newNative("toString", 0, textOfCoded), P.All);
  if (!protosOfCodes.has(name)) protosOfCodes.set(name, new Map<string, E.JSObject>());
  protosOfCodes.get(name)!.set(code, proto);
  return proto;
}

const UNLISTED = ["ERR_OSSL_", "ERR_SSL_", "ERR_IMAGE_", "ERR_OUT_OF_MEMORY", "ERR_DOUGH_"];

/** Null if the error has the code itself */
function protoWithCode(base: E.JSObject | null, code: string, message: JS): E.JSObject | null {
  if (!code.startsWith("ERR_") || UNLISTED.some(start => code.startsWith(start))) return null;
  if (base === null || message === "Not enough arguments" || message === "Invalid URL") return null;
  const name = base === realm.typeErrorProto ? "TypeError" : base === realm.rangeErrorProto ? "RangeError" : base === realm.errorProto ? "Error" : "";
  return name === "" ? null : protoOfCode(base, name, code);
}

export function errorWithCode(proto: E.JSObject, code: string, message: string): E.ErrorObject {
  const coded = protoWithCode(proto, code, message);
  const e = realm.newError(coded ?? proto, message);
  e.trace = E.captureTrace(undefined);
  if (coded === null) e.append("code", code, P.All);
  return e;
}

/** The prototype of its class, its name, code, message and options, and the function whose call is left out of the trace */
export function newCoded(args: E.Args): E.ErrorObject {
  const base = E.toObject(args.at(0)), message = args.at(3), options = args.at(4);
  const e = new E.ErrorObject(E.rootShape(protoOfCode(base, E.toStr(args.at(1)), E.toStr(args.at(2)))));
  if (base === realm.syntaxErrorProto) e.isAboutSyntax();
  if (message !== undefined) e.append("message", E.toStr(message), P.Hidden);
  if (options instanceof E.JSObject && options.has("cause")) e.append("cause", options.getProp("cause"), P.Hidden);
  e.trace = E.captureTrace(E.isCallable(args.at(5)) ? args.at(5) : undefined, false, null, 0, true);
  return e;
}

export function giveCode(e: E.JSObject, code: string): E.JSObject {
  const coded = protoWithCode(e.getProto(), code, e.getProp("message"));
  if (coded === null) e.create("code", code);
  else e.setProto(coded);
  return e;
}

export function systemError(from: SystemError, fd: i32 = -1): E.ErrorObject {
  const isTold = from.path !== undefined || from.dest === undefined;
  const e = realm.newError(realm.errorProto, isTold ? from.message : errorOf(from.errno, from.syscall, "").message);
  const fixed = P.Writable | P.Enumerable;
  e.trace = E.captureTrace(undefined);
  e.append("code", from.code, fixed);
  if (from.path !== undefined) e.append("path", from.path, fixed);
  if (from.dest !== undefined) e.append("dest", from.dest, fixed);
  if (fd >= 0) e.append("fd", fd, fixed);
  e.append("syscall", from.syscall, fixed);
  e.append("errno", from.errno, fixed);
  return e;
}

/** What is empty is left out. */
export function errorOfSystem(proto: E.JSObject, message: string, code: string, path: string, call: string, hostname: string, errno: int): E.ErrorObject {
  const e = newError(message, proto);
  const texts = [code, path, call, hostname];
  const names: Atom[] = ["code", "path", "syscall", "hostname"];
  for (let i = 0; i < 4; i++) if (texts[i] !== "") e.append(names[i], texts[i], P.Writable | P.Enumerable);
  e.append("errno", errno, P.Writable | P.Enumerable);
  return e;
}

/** Passes on to JavaScript what `node:fs` throws. */
export function system<T>(call: () => T): T {
  try {
    return call();
  } catch (e) {
    throw e instanceof Error && e.name === "Error" ? systemError(e as SystemError) : e;
  }
}

/** `specificType` as far as it can be told without running code */
function quietType(v: JS): string {
  if (v == null) return String(v);
  if (typeof v === "string") {
    const shown = v.length > 28 ? v.slice(0, 25) + "..." : v;
    return "type string (" + (v.includes("'") ? '"' + shown.replaceAll('"', '\\"') + '"' : "'" + shown + "'") + ")";
  }
  if (!(v instanceof E.JSObject)) return "type " + E.typeOf(v) + " (" + E.describe(v) + (v instanceof E.JSBigInt ? "n)" : ")");
  if ((v.flags & E.O.Callable) !== 0) return "function " + (v instanceof E.Closure ? v.name : v instanceof E.NativeFunction ? v.name : "");
  let shown = v;
  for (let target = v.proxyTarget(); target !== null; target = target.proxyTarget()) shown = target;
  return shown.shape.proto === null && !shown.hidesProto() ? "[Object: null prototype] {}" : "an instance of " + E.classNameOf(shown);
}

/** What comes after "Received" in a message */
export function specificType(v: JS): string {
  if (!(v instanceof E.JSObject) || (v.flags & E.O.Callable) !== 0) return quietType(v);
  const maker = v.getProp("constructor");
  return E.toBoolean(maker) ? "an instance of " + E.toStr(E.getV(maker, "name")) : E.host.onOneLine(v);
}

export function newError(message: string, proto: E.JSObject = realm.errorProto): E.ErrorObject {
  const e = realm.newError(proto, message);
  e.trace = E.captureTrace(undefined);
  return e;
}

export function typeError(message: string): E.ErrorObject {
  return errorWithCode(realm.typeErrorProto, "ERR_INVALID_ARG_TYPE", message);
}

function refuseType(name: string, expected: string, received: string): never {
  throw typeError('The "' + name + (name.includes("Options.") ? '" property' : '" argument') + " must be " + expected + ". Received " + received);
}

export function invalidArgument(name: string, expected: string, v: JS): never {
  refuseType(name, expected, specificType(v));
}

export function text(v: JS, name: string): string {
  if (typeof v !== "string") refuseType(name, "of type string", quietType(v));
  return v;
}

export function integer(v: JS, name: string, least: int, most: int): int {
  if (isInt32(v) && v >= least && v <= most) return v;
  if (typeof v !== "number") refuseType(name, "of type number", quietType(v));
  if (Number.isInteger(v) && v >= least && v <= most) return (v + 0) as int;
  const range = Number.isInteger(v) ? ">= " + least + " && <= " + most : "an integer";
  const message = 'The value of "' + name + '" is out of range. It must be ' + range + ". Received " + v;
  throw errorWithCode(realm.rangeErrorProto, "ERR_OUT_OF_RANGE", message);
}

export function callback(v: JS, name: string): E.JSObject {
  if (!E.isCallable(v)) invalidArgument(name, "of type function", v);
  return v;
}

/** What is on `Object.prototype` does not count. */
export function optionOf(o: JS, name: E.Key): JS {
  if (!(o instanceof E.JSObject)) return undefined;
  for (let at: E.JSObject | null = o; at !== null && (at === o || at !== realm.objectProto); at = at.shape.proto) {
    if ((at.flags & (E.O.Exotic | E.O.Virtual | E.O.Lazy)) !== 0) {
      if (at instanceof ProxyObject || at.hasOwn(name)) return o.getProp(name);
      continue;
    }
    const slot = at.shape.find(name);
    if (slot >= 0) return (at.shape.flagsAt(slot) & P.Accessor) === 0 ? at.slot(slot) : o.getProp(name);
  }
  return undefined;
}

const USUAL: E.Key[] = "constructor toString toLocaleString valueOf hasOwnProperty isPrototypeOf propertyIsEnumerable __proto__ __defineGetter__ __defineSetter__ __lookupGetter__ __lookupSetter__"
  .split(" ")
  .map(E.keyOfString);

/** What shows `o` the way `optionOf` sees it */
export function unpolluted(o: JS): JS {
  if (!(o instanceof E.JSObject) || realm.objectProto.ownKeys().every(key => USUAL.includes(key))) return o;
  const traps = new E.Loose(E.rootShape(null));
  expose(traps, "get", 2, (self, args) => optionOf(args.at(0), E.toKey(args.at(1))));
  return new ProxyObject(o, traps);
}

/** Of a typed array, a `DataView` or a buffer. */
export function bytesOf(v: JS, name: string): View<Uint8Array> {
  if (v instanceof E.TypedArray) return v.bytes();
  if (v instanceof E.BufferObject) return v.block.bytes.subarray(0, v.byteLength());
  if (!(v instanceof E.BufferView)) refuseType(name, "an instance of Buffer, TypedArray, or DataView", quietType(v));
  if (v.isOutOfBounds()) return v.block.bytes.subarray(0, 0);
  return v.block.bytes.subarray(v.offset, v.tracksLength ? v.block.byteLength : v.offset + v.fixedBytes);
}

/** A script has come between those of the host and what they hand over. */
export function misplaced(): never {
  return E.throwType("Illegal invocation");
}

class Afterwards {
  constructor(readonly run: () => void) {}
}

class Finalizer extends E.Loose {
  constructor() {
    super(E.rootShape(null));
    this.flags |= E.O.Callable;
  }

  call(self: JS, args: E.Args): JS {
    return void (args.at(0) as Afterwards).run();
  }
}
let finalizers: E.Registry | null = null;
let counters: E.Registry | null = null;

/** `then` must not refer to `target`. */
export function whenCollected(target: E.JSObject, then: Own<() => void>): void {
  finalizers ??= new E.Registry(E.rootShape(null), new Finalizer(), null);
  finalizers.register(target, new Afterwards(then), undefined);
}

/** For what can be done in the middle of a script */
export function onceCollected(target: E.JSObject, then: Own<() => void>): void {
  counters ??= new E.Registry(E.rootShape(null), new Finalizer(), null);
  counters.isPrompt = true;
  counters.register(target, new Afterwards(then), undefined);
}

export function strings(all: string[]): E.JSArray {
  return E.arrayOf(all.map<JS>(s => s));
}

/** An enumerable method, as those of the modules are. */
export function expose(on: E.JSObject, name: Atom, arity: u8, body: Own<E.Native>): void {
  on.append(name, E.newNative(name, arity, body), P.All);
}

export function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i <= 0 ? "/" : path.slice(0, i);
}

/** Absolute, and without `.` or `..` */
export function join(directory: string, relative: string): string {
  const parts = relative.startsWith("/") ? [""] : directory === "/" ? [""] : directory.split("/");
  for (const p of relative.split("/")) {
    if (p === "..") parts.length = Math.max(parts.length - 1, 1);
    else if (p !== "." && p !== "") parts.push(p);
  }
  return parts.length === 1 ? "/" : parts.join("/");
}

export function extensionOf(path: string): string {
  const i = path.lastIndexOf(".");
  return i > path.lastIndexOf("/") ? path.slice(i) : "";
}

const HEX = "0123456789ABCDEF";

const plainInURL = new Uint8Array(256);
for (let c = 33; c < 123; c++) plainInURL[c] = '"#%<>?[\\]^`'.includes(String.fromCharCode(c)) ? 0 : 1;
const isPlainInURL = (c: int): boolean => c < 256 && plainInURL[c] !== 0;

export function fileURL(given: string): string {
  const path = flat(given);
  let plain = 0;
  while (plain < path.length && isPlainInURL(path.charCodeAt(plain))) plain++;
  let url = "file://" + path.slice(0, plain);
  if (plain === path.length) return url;
  for (const b of new TextEncoder().encode(path.slice(plain))) {
    url += isPlainInURL(b) ? String.fromCharCode(b) : "%" + HEX[b >> 4] + HEX[b & 15];
  }
  return url;
}

export function pathOfURL(url: string): string {
  return decode(url.slice(url.indexOf("/", 7)), 0);
}
