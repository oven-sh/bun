// What the Rust of Bun has C++ do with values. Scripts cannot listen in. What a function writes to its parameters follows the result, in an array.
import { EMPTY, fixed, int, lastingOf, offsetOf } from "dough";
import { DateObject } from "../../engine/builtins/date.ts";
import { makeDate, makeDay, makeTime, timeClip } from "../../engine/builtins/date-math.ts";
import { parseJSON } from "../../engine/builtins/json-quick.ts";
import { objectToString } from "../../engine/builtins/object.ts";
import { ProxyObject } from "../../engine/builtins/proxy.ts";
import { builtinExec, seek } from "../../engine/builtins/regexp-exec.ts";
import { registeredSymbol } from "../../engine/builtins/symbol.ts";
import { builtin, isLoaded } from "../../engine/host/builtins.ts";
import { textOfThrown } from "../../engine/host/console.ts";
import { ContextGlobal } from "../../engine/host/contexts.ts";
import { isAggregate, isError, witness } from "../../engine/host/inspect-errors.ts";
import { classOf, isClass, nameOf, namePropertyOf } from "../../engine/host/inspect-names.ts";
import { BlobObject } from "../../engine/host/net/blob.ts";
import { FormObject } from "../../engine/host/net/form.ts";
import { newNodeBuffer, option } from "../../engine/host/net/shared.ts";
import { UrlObject } from "../../engine/host/net/url.ts";
import { Thrown } from "../../engine/host/printable.ts";
import { SignalObject } from "../../engine/host/web/signals.ts";
import * as E from "../../engine/index.ts";
import { Accessor, JSArray, JSObject, JSPromise, JSSymbol, P, realm, State } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";
import { dataOf } from "../equal/deep-equals.ts";
import { Match } from "../equal/deep-match.ts";
import { hasColors } from "../text/colors.ts";
import { putDirect } from "../test/direct.ts";
import { lengthOf as lengthForMatchers } from "../test/matchers-collections.ts";
import { isStateOfMock } from "../test/mock.ts";
import { AsyncContextFrame__callbackOf, AsyncContextFrame__withAsyncContextIfNeeded, JSMock__willRunTest, kindOfConstructor } from "./comparing.ts";
import { sourceOf } from "../test/natives.ts";
import { isPrintedByHost, nativeClassOf } from "./kinds.ts";
import { none } from "../../engine/host/translated.ts";
import { direct, hasException, item, Items, itemsOf, listOf, value, wholes } from "./script.ts";
import type { Any } from "./script.ts";
import { flagsOf } from "./texts.ts";

function at(given: Lasting<Any[]>, i: int): JS {
  return i < given.length ? E.orUndefined(given[i]) : undefined;
}

export function row(name: string, run: Own<(a: JS, b: JS, c: JS) => Any>): void {
  direct.set(name, given => run(at(given, 0), at(given, 1), at(given, 2)));
}

function wide(name: string, run: Own<(all: JS[]) => Any>): void {
  direct.set(name, given => run(given.map<JS>(E.orUndefined)));
}

// ── kinds ──

function pin(v: JS, more: i32): i32 {
  if (!(v instanceof E.BufferView || v instanceof E.BufferObject) || v.block.isDetached) return 0;
  v.block.pins += more;
  return 1;
}

row("JSC__JSValue__isConstructor", v => E.isConstructor(v));
row("JSC__JSValue__isClass", v => v instanceof JSObject && isClass(v));
row("JSC__JSValue__getName", v => listOf([undefined, nameOf(v)]));
row("JSC__JSValue__getNameProperty", v => (v instanceof JSObject ? namePropertyOf(v) : ""));
row("JSC__JSValue__getClassName", v => (v instanceof JSObject ? classOf(v) : ""));
row("classOf", v => (v instanceof JSObject ? nativeClassOf(v) : E.typeOf(v).replace("bigint", "BigInt")));
row("isPrintedByHost", v => v instanceof JSObject && isPrintedByHost(v));
row("JSC__JSValue__pinArrayBuffer", v => pin(v, 1));
row("JSC__JSValue__unpinArrayBuffer", v => void pin(v, -1));
row("isSteadyBuffer", v => (v instanceof E.BufferView || v instanceof E.BufferObject) && !v.block.isShared && !v.block.isResizable);
row("bufferOver", v => (v instanceof E.BufferView ? newNodeBuffer(v.block.take()) : EMPTY));
row("isBlob", v => v instanceof BlobObject);
row("isURL", v => v instanceof UrlObject);
row("WebCore__AbortSignal__fromJS", v => (v instanceof SignalObject ? v : EMPTY));
row("WebCore__DOMFormData__fromJS", v => (v instanceof FormObject ? v : EMPTY));
row("JSC__JSValue__isAggregateError", isAggregate);
row("JSC__JSValue__isPrimitive", v => !(v instanceof JSObject));
row("JSC__JSValue__isAnyInt", v => typeof v === "number" && Number.isInteger(v) && v >= -(2 ** 51) && v < 2 ** 51 && !Object.is(v, -0));
row("JSC__JSValue__isUInt32AsAnyInt", v => typeof v === "number" && v >>> 0 === v && !Object.is(v, -0));
row("JSC__JSValue__isIterable", v => v instanceof JSObject && E.getMethod(v, E.symIterator) !== undefined);
row("JSC__JSValue__isInstanceOf", (v, c) => E.isCallable(c) && E.instanceOf(v, c));
row("JSC__JSValue__eqlValue", E.sameValue);
row("JSC__jsTypeStringForValue", E.typeOf);
row("JSC__JSValue__isPlaceholderForOmittedBuiltin", () => false);
row("JSC__JSValue__isCompiledGenerator", () => false);
row("JSC__VM__isEntered", () => true);
row("globalObject", () => realm.global);

// ── conversions ──

row("JSC__JSValue__toInt32", E.toInt32);
row("JSC__JSValue__coerceToInt32", v => (v instanceof E.JSBigInt ? int(v.low64() & 0xffffffffn) | 0 : E.toInt32(v)));
row("Bun__JSValue__toNumber", E.toNumber);
row("JSC__JSValue__toStringOrNull", E.toStr);
row("JSC__JSValue__toObject", E.toObject);
row("JSC__JSValue__jsEmptyString", () => "");
row("JSC__JSString__length", v => E.toStr(v).length);
row("JSC__JSValue__symbolFor", v => registeredSymbol(E.toStr(v)));
row("JSC__JSValue__getSymbolDescription", v => (v instanceof JSSymbol ? (v.description ?? "") : ""));
row("JSC__JSValue__getUnixTimestamp", v => (v instanceof DateObject ? v.time : NaN));
row("Bun__JSValue__getProxyTarget", v =>
  v instanceof ProxyObject ? (v.handler === null ? null : v.target) : v instanceof ContextGlobal ? v.builtins : EMPTY,
);
row("JSC__JSValue__stringIncludes", (a, b) => E.toStr(a).includes(E.toStr(b)));
row("JSC__JSValue__toMatch", (pattern, s) => pattern instanceof E.RegExpObject && typeof s === "string" && builtinExec(pattern, s) !== null);
row("JSC__RegExp__create", (source, bits) => {
  const [text, number] = [E.toStr(source), E.toUint32(bits) & 0xffff], flags = flagsOf(number);
  return number < 256 && E.checkRegExp(text, flags) === null ? E.newRegExp(E.patternOf(text, flags)) : EMPTY;
});
row("JSC__RegExp__test", (it, s) => it instanceof E.RegExpObject && seek(it.pattern, E.toStr(s), 0) >= 0);
row("placesOfGroups", (it, s) => {
  if (!(it instanceof E.RegExpObject) || typeof s !== "string" || seek(it.pattern, s, 0) < 0) return EMPTY;
  const places = lastingOf<Any>(2 * it.pattern.groups - 2, -1);
  for (let i = 0; i < places.length; i++) if (E.registers[i + 2] !== E.UNSET) places[i] = E.registers[i + 2] - offsetOf(s);
  return new Items(places);
});
row("Bun__Bindgen__tryCopyString", v => v);
row("arrayOf", v => v);

// ── properties ──

function own(v: JS, key: Key): Any {
  const o = E.toObject(v);
  const value = o.getOwn(key).value;
  return value instanceof Accessor ? E.callGetter(value, v) : value;
}

function put(to: JS, key: JS, value: JS, flags: u8 = P.All): undefined {
  if (to instanceof JSObject) putDirect(to, E.toKey(key), value, flags);
  return undefined;
}

let members: Key[] = [];
row("objectOf", (first, values, isBare) => {
  if (members.length === 0) members = E.listFrom(E.invoke0(builtin("internal/bindings"), "memberNames")).map(E.toKey);
  const all = itemsOf(values);
  const from = E.toUint32(first);
  const made = new E.PlainObject(isBare === true ? E.rootShape(null) : realm.objectShape, all.length);
  for (let i = 0, at = from; i < all.length; i++, at++) {
    const value = all[i];
    if (value !== EMPTY) made.append(members[at], value, P.All);
  }
  if (made.shape.count === all.length && !made.shape.isDict) wholes.set(from, made.shape);
  return made;
});

function ifThere(v: JS, key: Key): Any {
  if (v == null) return EMPTY;
  const o = E.toObject(v);
  return o.has(key) ? o.getProp(key) : EMPTY;
}

function alongList(v: JS, path: JSObject): Any {
  let found: Any = v;
  for (let i = 0; found !== EMPTY && i < E.lengthOf(path); i++) {
    const name = E.getIndex(path, i);
    found = typeof name === "string" || typeof name === "number" ? ifThere(found, E.toKey(name)) : EMPTY;
  }
  return found;
}

const isMark = (c: string): boolean => c === "[" || c === "]" || c === ".";

function alongText(v: JS, path: string): Any {
  let found: Any = path === "" || path[0] === "." ? ifThere(v, "") : v;
  for (let i = 0, j = 0; i < path.length && found !== EMPTY; i = j) {
    for (; isMark(path[i]); i++) {
      if (i + 1 === path.length) return path[i] === "." ? ifThere(found, "") : j === 0 ? EMPTY : found;
      if (path[i] === "." && path[i + 1] === ".") found = ifThere(found, "");
      if (found === EMPTY) return EMPTY;
    }
    for (j = i; j < path.length && !isMark(path[j]); j++);
    found = ifThere(found, E.keyOfString(path.slice(i, j)));
  }
  return found;
}

function push(list: JS, v: JS): undefined {
  if (list instanceof JSArray && !list.sparse && E.haveNothingAbove()) return void (E.checkRoom(list.elems.length + 1), list.elems.push(v));
  const o = E.toObject(list);
  const length = E.lengthOf(o);
  E.setIndex(o, length, v);
  return void E.setLength(o, length + 1);
}

function valuesOf(o: JSObject): JS {
  const all: JS[] = [];
  for (const key of o.ownKeys()) if (!(key instanceof JSSymbol) && E.isEnumerable(o, key)) all.push(o.getProp(key));
  return E.arrayOf(all);
}

row("JSC__JSValue__createEmptyArray", length => E.newArrayOfLength(E.toNumber(length), realm.arrayShape));
row("JSC__JSValue__createEmptyObjectWithNullPrototype", () => E.withRoom(E.nullProtoShape));
row("JSC__JSValue__push", push);
row("parsed", text => parseJSON(E.toStr(text)));
row("JSC__JSValue__dateInstanceFromNumber", time => new DateObject(E.rootShape(realm.intrinsic("Date.prototype")), timeClip(E.toNumber(time))));
wide("Bun__gregorianDateTimeToMS", all => {
  if (E.toBoolean(all[7])) return E.callWith(E.getV(builtin("internal/native"), "localTimeOf"), undefined, all);
  const [year, month, day, hour, minute, second, ms] = all.map(E.toNumber);
  return timeClip(makeDate(makeDay(year, month - 1, day), makeTime(hour, minute, second, ms)));
});
row("JSC__JSValue__putIndex", put);
row("JSC__JSValue__putMayBeIndex", put);
row("JSC__JSValue__putToPropertyKey", put);
row("JSC__JSValue__putBunString", put);
row("JSC__JSValue__putNonEnumerable", (to, key, value) => put(to, key, value, P.Hidden));
row("elementAt", (v, i) => E.getV(v, E.toKey(i)));
row("JSC__JSValue__getDirectIndex", (v, i) => own(v, E.toKey(i)));
row("JSC__JSValue__getOwn", (v, name) => own(v, E.toKey(name)));
row("JSC__JSValue__hasOwnPropertyValue", (v, key) => E.toObject(v).hasOwn(E.toKey(key)));
row("JSC__JSValue__getPrototype", v => (v instanceof JSObject ? v.getProto() : E.protoOfPrimitive(v)));
row("Bun__JSValue__setPrototypeDirect", (v, to) => void E.toObject(v).setProto(to instanceof JSObject ? to : null));
row("JSC__JSValue__keys", v => E.arrayOf(E.enumerableKeys(E.toObject(v)).map<JS>(E.keyToValue)));
row("JSC__JSValue__values", v => valuesOf(E.toObject(v)));
row("Bun__JSObject__getCodePropertyVMInquiry", v => (v instanceof JSObject ? (dataOf(v, "code") ?? EMPTY) : EMPTY));
row("JSC__JSValue__getIfPropertyExistsFromPath", (v, path) =>
  typeof path === "string" ? alongText(v, path) : E.isArray(path) ? alongList(v, E.toObject(path)) : EMPTY,
);
row("lengthIfAny", lengthForMatchers);
row("forEach", (v, each) => void E.forEachOf(E.getIterator(v), it => void E.call1(each, undefined, it)));

function byUnits(a: string, b: string): int {
  return a < b ? -1 : a > b ? 1 : 0;
}

function textOf(key: Key): string {
  return key instanceof JSSymbol ? (key.description ?? "") : E.keyText(key);
}

function find(o: JSObject, key: Key): E.Prop {
  const found = o.getOwn(key);
  return found.value === EMPTY && o.has(key) ? new E.Prop(o.getProp(key), P.All) : found;
}

/** It says whether there are only enumerable data properties. */
function forEachInOrder(o: JS, callsGetters: boolean, showsHidden: boolean, each: JS): boolean {
  if (!(o instanceof JSObject)) return false;
  const all = showsHidden && (o instanceof E.Namespace || o instanceof E.OtherGlobal) ? [] : o.ownKeys();
  const keys = all.filter(key => showsHidden || E.isEnumerable(o, key));
  let isPlain = keys.length === all.length && E.isOrdinary(o);
  for (const key of keys.sort((a, b) => byUnits(textOf(a), textOf(b)))) {
    if (key === "constructor") continue;
    const found = E.attempt(() => find(o, key), E.missing);
    const value = found.value;
    if (value === EMPTY || ((found.flags & P.Enumerable) === 0 && (key === "__proto__" || key === E.symToStringTag))) continue;
    isPlain &&= !(value instanceof Accessor);
    const shown = !(value instanceof Accessor && callsGetters)
      ? value
      : E.attempt<JS>(
          () => E.callGetter(value, o),
          () => value,
        );
    E.call3(each, undefined, textOf(key), shown, key instanceof JSSymbol);
  }
  return isPlain;
}

wide("forEachInOrder", all => forEachInOrder(all[0], all[1] === true, all[2] === true, all[3]));

// ── functions ──

function bind(f: JS, self: JS, name: string, length: number, given: JS[]): JS {
  if (!E.isCallable(f)) E.throwType("bind() called on non-callable");
  const bound = fixed<JS>(given.length, undefined);
  given.forEach((it, i) => void (bound[i] = it));
  const made = new E.BoundFunction(realm.functionShape, f, self, bound, length, name);
  made.setProto(f.getProto());
  return made;
}

wide("bind", all => bind(all[0], all[1], E.toStr(all[2]), E.toNumber(all[3]), E.listFrom(all[4])));
direct.set("call", given => {
  if (hasException()) return EMPTY;
  if (!E.isHeard()) return undefined;
  if (given.length > 3) return E.callWith(at(given, 0), at(given, 1), given.slice(2).map<JS>(E.orUndefined));
  return given.length === 3 ? E.call1(at(given, 0), at(given, 1), at(given, 2)) : E.call0(at(given, 0), at(given, 1));
});
row("Bun__JSBoundFunction__setName", (f, name) => put(f, "name", name, P.Configurable));

// ── errors ──

function placeOf(site: E.Site | null): Any {
  const place = site === null ? new E.Location("", 0, 0) : E.placeOf(site.fn.code.source, site.position);
  return listOf([undefined, place.path, place.line, place.column]);
}

class Site extends E.Loose {
  readonly trace: E.Trace = E.captureTrace(undefined);
  readonly innermost: E.Site | null = E.runningSite();
}

function continueAt(error: JS, site: JS): undefined {
  if (!(error instanceof E.ErrorObject && site instanceof Site) || error.stack !== EMPTY || (error.flags & E.O.Virtual) === 0) return undefined;
  return void (error.trace = error.trace?.followedBy(site.trace) ?? site.trace);
}

/** It is printed right afterwards. */
export const ahead = { text: null as string | null };

function tellOfErrors(v: JS, hear: JS): undefined {
  const [seen, outer] = [witness.seen, witness.hear];
  witness.seen = [];
  witness.hear = hear;
  ahead.text = textOfThrown(v, hasColors(2));
  witness.seen = seen;
  witness.hear = outer;
  return undefined;
}

row("AsyncContextFrame__withAsyncContextIfNeeded", f => AsyncContextFrame__withAsyncContextIfNeeded(f));
row("AsyncContextFrame__callbackOf", f => AsyncContextFrame__callbackOf(f));
row("JSMock__willRunTest", () => JSMock__willRunTest());
row("Bun__JSFunction__compiledSource", f => E.arrayOf([sourceOf(value(AsyncContextFrame__callbackOf(f)), true) ?? none, false]));
row("forgetDangling", () => (isLoaded("internal/spawn") ? E.invoke0(builtin("internal/spawn"), "forgetDangling") : undefined));

const BUILT_IN =
  "method headers status statusText url body data toString redirect inspect asyncIterator name message error default encoding fatal " +
  "ignoreBOM type signal cmd errors maxHeaderPairs";
const keyFor = (name: string): Key =>
  name === "inspect" ? registeredSymbol("nodejs.util.inspect.custom") : name === "asyncIterator" ? E.symAsyncIterator : E.keyOfString(name);
let builtIn: Key[] | null = null;
row("JSC__JSValue__fastGet", (v, which) =>
  v instanceof JSObject ? option(v, (builtIn ??= BUILT_IN.split(" ").map<Key>(keyFor))[which as u8]) : undefined,
);

row("AsymmetricMatcherConstructorType__fromJS", kindOfConstructor);
row("exception", v => new Thrown(v));
row("thrownIn", v => v);
row("tellOfErrors", tellOfErrors);
row("JSC__JSValue__isException", v => v instanceof Thrown);
row("JSC__JSValue__toError_", v => (v instanceof Thrown ? v.value : isError(v) ? v : EMPTY));
row("JSC__JSValue__isAnyError", v => v instanceof Thrown || isError(v));
row("JSC__JSGlobalObject__getCallerSrcLoc", () => placeOf(E.runningSite()));
row("JSC__JSGlobalObject__getCallerLineNumber", () => item(placeOf(E.runningSite()), 2));
row("ExpectDeferred__captureCallSite", () => new Site(E.nullProtoShape));
row("ExpectDeferred__continueStackAt", continueAt);
row("ExpectDeferred__location", site => placeOf(site instanceof Site ? site.innermost : null));

// ── promises ──

function about(name: string, run: Own<(promise: JSPromise, a: JS, b: JS) => Any>): void {
  row(name, (promise, a, b) => (promise instanceof JSPromise ? run(promise, a, b) : undefined));
}

function settled(value: JS, isRejected: boolean): JSPromise {
  const promise = E.newPromise();
  if (isRejected) promise.reject(value);
  else promise.resolve(value);
  return promise;
}

function settle(promise: JSPromise, value: JS, isRejected: boolean): undefined {
  if (promise.state !== State.Pending) return undefined;
  return void (isRejected ? promise.reject(value) : promise.resolve(value));
}

function callWhenSettled(promise: JSPromise, f: JS, deferred: JS): undefined {
  const call = (value: JS): void =>
    E.attempt(
      () => void E.call2(f, undefined, value, deferred),
      thrown => E.host.report(thrown),
    );
  return void promise.whenSettled(call, call);
}

row("JSC__JSPromise__create", E.newPromise);
row("JSC__JSPromise__rejectedPromise", v => settled(v, true));
row("JSC__JSPromise__resolvedPromise", v => settled(v, false));
row("JSC__JSPromise__resolvedPromiseValue", v => settled(v, false));
about("JSC__JSPromise__resolve", (promise, v) => settle(promise, v, false));
about("JSC__JSPromise__reject", (promise, v) => settle(promise, v, true));
about("JSC__JSPromise__rejectAsHandled", (promise, v) => (promise.noteHandled(), settle(promise, v, true)));
about("JSC__JSPromise__status", promise => promise.state);
about("JSC__JSPromise__result", promise => (promise.state === State.Pending ? EMPTY : promise.value));
about("JSC__JSPromise__setHandled", promise => void promise.noteHandled());
about("then", (promise, yes, no) => void E.chain(promise, yes, no));
about("ExpectDeferred__then", (promise, yes) => E.chain(promise, yes, undefined));
about("ExpectDeferred__callWhenSettled", callWhenSettled);
about("ExpectDeferred__isHandled", promise => promise.handled);
row("Bun__holdRejectedPromises", E.holdRejections);
row("Bun__releaseRejectedPromises", mark => void E.releaseRejections(E.toInt32(mark)));
row("ExpectDeferred__setCauseIfNone", (error, cause) =>
  E.attempt<undefined>(
    () => void (error instanceof JSObject && error.getProp("cause") == null && E.setV(error, "cause", cause, false)),
    () => undefined,
  ),
);

// ── equality ──

function match(object: JSObject, pattern: JSObject, replacesWhen: JS): Any {
  const it = new Match(object, pattern, true, false);
  return listOf([it.isMatch, it.isMatch === replacesWhen ? it.replaced() : object]);
}

row("deepMatch", (object, pattern, replacesWhen) => match(E.toObject(object), E.toObject(pattern), replacesWhen));

// ── snapshots ──

const KINDS = new Map<string, u8>([["GeneratorFunction", 10]]);
"Object Arguments Array Map Set WeakMap WeakSet Date Error RegExp Function Symbol Promise".split(" ").forEach((name, i) => KINDS.set(name, i & 15));
for (const name of "ArrayBuffer DataView Float32Array Float64Array Int8Array Int16Array Int32Array".split(" ")) KINDS.set(name, 2);
for (const name of "Uint8Array Uint8ClampedArray Uint16Array Uint32Array".split(" ")) KINDS.set(name, 2);

function kindOf(v: JS): u8 {
  const kind = KINDS.get(objectToString(v).slice(8, -1)) ?? 0;
  if (kind > 0) return kind;
  let proxies = 0;
  for (let o = v instanceof JSObject ? v : null; o !== null; ) {
    if (o instanceof ProxyObject && ++proxies > 1000) E.throwRange("Maximum call stack size exceeded.");
    o = o.getProto();
    if (o === realm.errorProto) return 8;
  }
  return 0;
}

function member(v: JS, key: Key): JS {
  if (v != null) return E.getV(v, key);
  E.throwType("Cannot read properties of " + E.toStr(v) + " (reading '" + (key instanceof JSSymbol ? "a symbol" : E.keyInMessage(key)) + "')");
}

function has(v: JS, key: JS): boolean {
  return E.objectOr("Cannot use the 'in' operator on a value that is not an object", v).has(E.toKey(key));
}

function numberOf(v: JS): number {
  const n = E.toNumeric(v);
  return n instanceof E.JSBigInt ? n.toNumber() : E.toNumber(n);
}

function lengthOf(v: JS): number {
  const length = E.toNumeric(member(v, "length"));
  if (typeof length === "number") return length > 0 ? Math.min(Math.ceil(length), 0xffffffff) : 0;
  if (numberOf(length) > 0) E.throwType("Cannot mix BigInt and other types, use explicit conversions");
  return 0;
}

function includes(list: JS, length: number, v: JS): boolean {
  if (!(list instanceof JSArray)) return false;
  for (let i = 0; i < length; i++) if (E.sameValue(E.orUndefined(E.elementAt(list, i)), v)) return true;
  return false;
}

function eachOfProperties(v: JS, isForVitest: boolean, isSorted: boolean, most: number, each: JS): undefined {
  if (v == null) E.throwType("Cannot convert undefined or null to object");
  const o = E.toObject(v);
  const all = o.ownKeys().filter(key => E.isEnumerable(o, key));
  const isState = isStateOfMock(o);
  if (isState) all.push("lastCall");
  if (isState && isForVitest) all.push("settledResults");
  const names = all.filter(key => !(key instanceof JSSymbol));
  if (isSorted) names.sort((a, b) => byUnits(textOf(a), textOf(b)));
  const keys = names.concat(all.filter(key => key instanceof JSSymbol));
  for (let i = 0; i < keys.length; i++) {
    if (i === most) return void E.call2(each, undefined, none, keys.length - most);
    const value = o.getProp(keys[i]);
    if (!(isState && keys[i] === "lastCall" && !isForVitest && value === undefined)) E.call2(each, undefined, E.keyToValue(keys[i]), value);
  }
  return undefined;
}

row("SnapshotFormat__kindOf", kindOf);
row("SnapshotFormat__isShortenedByWidth", v => ["Object", "Array", "Map", "Set"].includes(objectToString(v).slice(8, -1)));
row("SnapshotFormat__toNumber", numberOf);
row("SnapshotFormat__hasIndex", has);
row("SnapshotFormat__hasByValue", has);
row("SnapshotFormat__isArray", E.isArray);
row("member", (v, key) => member(v, E.toKey(key)));
row("SnapshotFormat__getIndex", (v, key) => member(v, E.toKey(key)));
row("SnapshotFormat__getByValue", (v, key) => member(v, E.toKey(key)));
row("SnapshotFormat__define", put);
row("SnapshotFormat__includes", (list, length, v) => includes(list, E.toNumber(length), v));
row("SnapshotFormat__lengthOf", lengthOf);
wide("eachOfProperties", all => eachOfProperties(all[0], all[1] === true, all[2] === true, E.toNumber(all[3]), all[4]));
