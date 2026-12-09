"use dough";
import { ctz64, EMPTY, isInt32, Narrow, TextBuilder, unitsOf, withKeptUnits } from "dough";
import { eq, gt, load, loadPart, or, simd128, splat8, sub, topBits } from "dough";
import { parseForm } from "../../bun/url/form.ts";
import { isPlainAscii } from "../../bun/url/sets.ts";
import { DataViewObject } from "../builtins/data-view.ts";
import { DateObject } from "../builtins/date.ts";
import { ProxyObject } from "../builtins/proxy.ts";
import { isOfSort, Sort } from "../builtins/sorts.ts";
import { addComponent } from "../builtins/uri.ts";
import { JSWeakMap, JSWeakSet } from "../builtins/weak.ts";
import * as E from "../index.ts";
import { JSObject } from "../index.ts";
import type { JS } from "../index.ts";
import { DOMExceptionObject } from "../web/dom-exception.ts";
import { dataOf } from "./inspect-names.ts";
import { TYPED, typedName } from "./inspect.ts";
import { isListFull, outOfMemory } from "./limits.ts";
import { Named } from "./printable.ts";
import { bytesOf, expose, optionOf, unpolluted } from "./system.ts";

function linesOf(text: string): JS[] {
  const all: JS[] = [];
  let from = 0;
  for (let end = text.indexOf("\n"); end >= 0; end = text.indexOf("\n", from)) {
    if (isListFull(all.length, 24)) throw outOfMemory();
    all.push(text.slice(from, (from = end + 1)));
  }
  if (from < text.length || from === 0) all.push(text.slice(from));
  return all;
}

/** `querystring.parse` with its usual signs, of text that is ASCII, into an object that is empty */
function parseQuery(into: JSObject, text: string, most: number): boolean {
  if (!isPlainAscii(text)) return false;
  let end = -1;
  for (let left = most <= text.length && Number.isInteger(most) ? most : 0; left > 0 && (end = text.indexOf("&", end + 1)) >= 0; left--);
  const pairs = parseForm(end < 0 ? text : text.slice(0, end), 0);
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const key = E.keyOfString(pairs[i]), before = into.getProp(key);
    if (before instanceof E.JSArray) before.push(pairs[i + 1]);
    else into.create(key, before === undefined ? pairs[i + 1] : E.arrayOf([before, pairs[i + 1]]));
  }
  return true;
}

function addPair(out: TextBuilder, name: string, v: JS | Empty): boolean {
  if (out.length > 0) out.addCode(38);
  if (v === EMPTY || !addComponent(out, name)) return false;
  out.addCode(61);
  const isShown = typeof v === "string" || typeof v === "boolean" || v instanceof E.JSBigInt || (typeof v === "number" && Number.isFinite(v));
  return !isShown || addComponent(out, E.toStr(v));
}

/** `querystring.stringify` with its usual signs, if there is nothing to it but reading */
function stringifyQuery(o: JS): JS {
  const summary = o instanceof E.PlainObject ? E.summaryOf(o) : null;
  if (summary === null || !summary.isData) return undefined;
  const out = new TextBuilder();
  let isDone = true;
  for (let i = 0; i < summary.names.length && isDone; i++) {
    const name = summary.names[i] as string, v = (o as JSObject).slot(summary.slots[i]);
    if (!(v instanceof E.JSArray)) isDone = !(v instanceof ProxyObject) && addPair(out, name, v);
    else if (v.sparse || v.elems.length === 0) isDone = false;
    else for (let k = 0; k < v.elems.length && isDone; k++) isDone = addPair(out, name, v.elems[k]);
  }
  return isDone ? out.finish() : void out.release();
}

/** How far it begins with what is printable ASCII and needs no escape in single quotes */
function plainBeginning(units: Uint8Array): usize {
  const d = simd128();
  const odd = (x: U8<128>): u64 => topBits(or(or(eq(x, splat8(d, 39)), eq(x, splat8(d, 92))), gt(sub(x, splat8(d, 32)), splat8(d, 94))));
  let i: usize = 0;
  while (i + 16 <= units.length && odd(load(d, units, i)) === 0n) i += 16;
  return i + ctz64(odd(loadPart(d, units, i, Math.min(units.length - i, 16))) | 0x10000n);
}

/** Where the next unit is that `util.inspect` does not show as it is */
function nextToEscape<A extends Uint8Array | Uint16Array>(units: A, from: usize, quote: u8): usize {
  for (let i = from; i < units.length; i++) {
    const c = units[i];
    if (c < 127 ? c < 32 || c === 92 || c === quote : c < 160) return i;
    if ((c & 0xf800) !== 0xd800) continue;
    if (c > 0xdbff || i + 1 >= units.length || (units[i + 1] & 0xfc00) !== 0xdc00) return i;
    i++;
  }
  return units.length;
}

function addEscaped<A extends Uint8Array | Uint16Array>(out: TextBuilder, text: string, units: A, quote: u8): void {
  for (let from = 0; from <= units.length; ) {
    const at = nextToEscape(units, from, quote);
    out.addPart(text, from, at);
    if (at >= units.length) break;
    const c = units[at], letter = "\b\t\n\f\r'\\".indexOf(String.fromCharCode(c));
    out.add(letter >= 0 ? "\\" + "btnfr'\\"[letter] : c < 160 ? "\\x" + c.toString(16).toUpperCase().padStart(2, "0") : "\\u" + c.toString(16));
    from = at + 1;
  }
}

function inQuotes(text: string): string {
  if (withKeptUnits(text, units => nextToEscape(units, plainBeginning(units), 39), units => nextToEscape(units, 0, 39)) === text.length) return E.concatFew("'", text, "'", "", "");
  const quote = !text.includes("'") ? 39 : !text.includes('"') ? 34 : !text.includes("`") && !text.includes("${") ? 96 : 39;
  const out = new TextBuilder();
  out.addCode(quote);
  withKeptUnits(text, units => addEscaped(out, text, units, quote), units => addEscaped(out, text, units, quote));
  out.addCode(quote);
  return out.finish();
}

function kindOfContainer(o: JSObject): string {
  if (o instanceof E.JSArray) return "Array";
  if (o instanceof E.Collection) return o instanceof E.JSMap ? "Map" : "Set";
  if (o instanceof E.CollectionIterator) return o.steps === E.Steps.Map ? "Map Iterator" : "Set Iterator";
  if (o instanceof E.TypedArray) return typedName(o);
  if (o instanceof E.BufferObject) return o.block.isShared ? "SharedArrayBuffer" : "ArrayBuffer";
  if (o instanceof DataViewObject) return "DataView";
  return o instanceof JSWeakMap ? "WeakMap" : o instanceof JSWeakSet ? "WeakSet" : o instanceof E.JSWeakRef ? "WeakRef" : "Object";
}

/** What an object is, whatever it says of itself. */
export function kindOf(v: JS): string {
  if (!(v instanceof JSObject)) return "";
  if (E.isOrdinary(v)) return "Object";
  if (v instanceof ProxyObject) return "Proxy";
  if (v instanceof E.Closure)
    return v.code.isClass ? "Class" : ["Function", "GeneratorFunction", "AsyncFunction", "AsyncGeneratorFunction"][v.code.kind];
  if ((v.flags & E.O.Callable) !== 0) return "Function";
  if (v instanceof E.PrimitiveObject && v.className() === "Object") return v.value instanceof E.JSSymbol ? "Symbol" : "BigInt";
  if (v instanceof E.JSPromise) return "Promise";
  if (v instanceof E.GeneratorObject || v instanceof E.AsyncGenerator || v instanceof E.GeneratorOfGuest) return "Generator";
  if (v instanceof E.Namespace) return "Module";
  return v instanceof DateObject || v.className() !== "Object" ? v.className() : kindOfContainer(v);
}

function addSort(all: JSObject, name: string, sort: u16): void {
  const test = E.newNative("is" + name, 1, (self, args) => isOfSort(args.at(0), sort));
  all.append(E.keyOfString("is" + name), E.markSort(test, sort), E.P.All);
}

/** Of util.types, in their order. What is left out takes a script. */
function newTests(): JSObject {
  const all = E.newObject();
  const add = (name: string, test: Own<(v: JS) => boolean>): void =>
    all.append(E.keyOfString("is" + name), E.markLittle(E.newNative("is" + name, 1, (self, args) => test(args.at(0)))), E.P.All);
  const addAll = (names: string, first: Sort): void => {
    for (const [i, name] of names.split(" ").entries()) addSort(all, name, (first + i) & 255);
  };
  add("External", v => v instanceof Named && v.nativeName() === "NapiExternal");
  addAll("Date ArgumentsObject BigIntObject BooleanObject NumberObject StringObject SymbolObject", Sort.Date);
  add("NativeError", v => (v instanceof E.ErrorObject ? !(v instanceof DOMExceptionObject) : v instanceof Message));
  addAll("RegExp AsyncFunction GeneratorFunction GeneratorObject Promise Map Set MapIterator SetIterator WeakMap WeakSet", Sort.RegExp);
  addAll("ArrayBuffer DataView SharedArrayBuffer Proxy ModuleNamespaceObject AnyArrayBuffer BoxedPrimitive ArrayBufferView", Sort.ArrayBuffer);
  addSort(all, "TypedArray", Sort.TypedArray);
  for (const name of "Uint8 Uint8Clamped Uint16 Uint32 Int8 Int16 Int32 Float16 Float32 Float64 BigInt64 BigUint64".split(" ")) {
    addSort(all, name + "Array", (Sort.ArrayOf + TYPED.indexOf(name)) & 255);
  }
  return all;
}

/** Of any realm */
function isErrorPrototype(v: JS): boolean {
  const c = v instanceof JSObject ? dataOf(v, "constructor") : undefined;
  return c instanceof E.NativeFunction && c.ownRealm().errorProto === v;
}

/** A `BuildMessage` or a `ResolveMessage` */
export class Message extends E.Loose {}

export function exposeTypes(b: JSObject): void {
  expose(b, "newTests", 0, () => newTests());
  expose(b, "isErrorInstance", 1, (self, args) => args.at(0) instanceof E.ErrorObject && !(args.at(0) instanceof DOMExceptionObject));
  expose(b, "withoutPlace", 1, (self, args) => {
    const e = args.at(0);
    if (e instanceof E.ErrorObject) E.leaveWithoutPlace(e);
    return e;
  });
  expose(b, "isErrorPrototype", 1, (self, args) => isErrorPrototype(args.at(0)));
  expose(b, "dataOf", 2, (self, args) => dataOf(E.toObject(args.at(0)), E.toKey(args.at(1))));
  expose(b, "newMessage", 1, (self, args) => new Message(E.rootShape(E.toObject(args.at(0)))));
  expose(b, "kindOf", 1, (self, args) => kindOf(args.at(0)));
  expose(b, "byteLengthOf", 1, (self, args) => bytesOf(args.at(0), "view").length);
  expose(b, "byteOffsetOf", 1, (self, args) => {
    const v = args.at(0);
    return v instanceof E.BufferView && !v.isOutOfBounds() ? v.offset : 0;
  });
  expose(b, "bufferOf", 1, (self, args) => {
    const v = args.at(0);
    return v instanceof E.BufferView ? v.buffer : v;
  });
  expose(b, "nativeFrameForTesting", 1, (self, args) => E.call0(args.at(0), undefined));
  expose(b, "react", 2, (self, args) => E.asReaction<JS>(() => E.call1(args.at(0), undefined, args.at(1))));
  expose(b, "hasBuffer", 1, (self, args) => {
    const v = args.at(0);
    return v instanceof E.BufferView && v.hasBuffer;
  });
  expose(b, "isDetached", 1, (self, args) => {
    const v = args.at(0);
    return v instanceof E.BufferView ? v.block.isDetached : v instanceof E.BufferObject && v.block.isDetached;
  });
  expose(b, "hasOneByteUnits", 1, (self, args) => unitsOf(E.toStr(args.at(0))) instanceof Narrow);
  b.append("Promise", E.realm.promiseConstructor, E.P.All);
  b.append("promiseThen", E.realm.promiseThen, E.P.All);
  expose(b, "newMap", 0, () => new E.JSMap(E.realm.mapShape));
  expose(b, "putDirect", 3, (self, args) => {
    const key = args.at(1);
    if (isInt32(key) && key >= 0) E.createIndex(E.toObject(args.at(0)), key, args.at(2));
    else E.toObject(args.at(0)).createOrThrow(E.toKey(key), args.at(2));
    return undefined;
  });
  expose(b, "option", 2, (self, args) => optionOf(args.at(0), E.toKey(args.at(1))));
  expose(b, "unpolluted", 1, (self, args) => unpolluted(args.at(0)));
  expose(b, "promiseDetails", 1, (self, args) => {
    const p = args.at(0);
    return p instanceof E.JSPromise ? E.arrayOf([p.state, p.value]) : undefined;
  });
  expose(b, "peek", 1, (self, args) => {
    const p = args.at(0);
    return p instanceof E.JSPromise && p.state !== E.State.Pending ? p.value : p;
  });
  expose(b, "status", 1, (self, args) => {
    const p = args.at(0);
    return !(p instanceof E.JSPromise) || p.state === E.State.Fulfilled ? "fulfilled" : p.state === E.State.Pending ? "pending" : "rejected";
  });
  expose(b, "proxyDetails", 1, (self, args) => {
    const p = args.at(0);
    return p instanceof ProxyObject ? E.arrayOf([p.handler === null ? null : p.target, p.handler]) : undefined;
  });
  expose(b, "previewEntries", 1, (self, args) => {
    const it = args.at(0);
    return it instanceof E.CollectionIterator ? E.arrayOf(it.preview()) : undefined;
  });
  expose(b, "iteratorDetails", 1, (self, args) => {
    const it = args.at(0);
    return it instanceof E.CollectionIterator ? E.arrayOf([it.over, it.gives]) : undefined;
  });
  expose(b, "extractedSplitNewLinesFastPathStringsOnly", 1, (self, args) => E.arrayOf(linesOf(E.toStr(args.at(0)))));
  expose(b, "stringifyQuery", 1, (self, args) => stringifyQuery(args.at(0)));
  expose(b, "parseQuery", 3, (self, args) => parseQuery(E.toObject(args.at(0)), E.toStr(args.at(1)), E.toNumber(args.at(2))));
  expose(b, "strEscape", 1, (self, args) => inQuotes(E.toStr(args.at(0))));
  expose(b, "namedKeys", 2, (self, args) => {
    const o = E.toObject(args.at(0));
    const all = E.toBoolean(args.at(1));
    return E.arrayOf(o.namedKeys().filter(k => E.indexOfKey(k) < 0 && (all || E.isEnumerable(o, k))).map<JS>(E.keyToValue));
  });
}
