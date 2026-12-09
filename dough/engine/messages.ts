"use dough";
// What errors say, where that depends on more than the place that throws them.
import { EMPTY, stackGuard } from "dough";
import { Accessor, Closure, Code, Desc, ErrorObject, Has, isCallable, JSArray, JSBigInt, JSObject, JSSymbol, keyInMessage, O, Op, P } from "./index.ts";
import { host, NativeFunction, opAt, OtherGlobal, quoteAt, quoteStart, realm, sourcePosition, RealmGlobal, throwType, TypedArray, valueDesc } from "./index.ts";
import { accessor, BoundFunction, dataDesc, indexOfKey, lessons, Namespace, symToStringTag, traceLimit } from "./index.ts";
import type { JS, Key } from "./index.ts";

export const READ_ONLY = "Attempted to assign to readonly property.";
export const NOT_EXTENSIBLE = "Attempting to define property on object that is not extensible.";
export const NOT_A_RESULT = "Iterator result interface is not an object.";

/** How the message refers to the code, once it is known which code it was. */
const NEAR = 20;

export const enum About {
  Nothing,
  Evaluating,
  Missing,
  Callee,
  /** The receiver of `call` */
  Called,
  /** The receiver of `apply` */
  Applied,
  RightSide,
  NotIterable,
  /** What follows is said in other words where a script iterates. */
  Step,
  NoIterator,
  NoResult,
  Unset,
}

/** Runs no code. */
export function classNameOf(o: JSObject): string {
  if (o instanceof RealmGlobal || o instanceof OtherGlobal) return "JSGlobalProxy";
  const isOwn = o.shape.find("constructor") >= 0;
  let made = quietly(isOwn ? o : o.shape.proto, "constructor");
  while (made instanceof BoundFunction) made = made.target;
  const shown = made instanceof Closure ? quietly(made, "displayName") : undefined;
  const name = typeof shown === "string" ? shown : made instanceof Closure ? made.name : made instanceof NativeFunction ? made.name : "";
  if (name !== "" && name !== "Object") return name;
  const tag = quietly(o, symToStringTag);
  if (typeof tag === "string") return tag;
  return o.hidesProto() ? "ProxyObject" : o.className();
}

function quietly(o: JSObject | null, key: Key): JS {
  for (let p = o; p !== null && !p.hidesProto(); p = p.shape.proto) {
    const slot = p.shape.find(key);
    if (slot >= 0) return p.slot(slot);
  }
  return undefined;
}

/** Runs no code. */
export function describe(v: JS): string {
  if (typeof v === "string") return '"' + v.slice(0, 1000) + '"';
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v == null) return v === null ? "null" : "undefined";
  if (v instanceof JSSymbol) return keyInMessage(v);
  if (v instanceof JSBigInt) return v.toString(10);
  return v instanceof JSObject && (v.flags & O.Callable) === 0 ? classNameOf(v) : "function";
}

export function throwAbout(about: About, message: string): never {
  "use cold";
  const e = realm.newError(realm.typeErrorProto, message);
  e.about = about;
  throw e;
}

/** It is null or undefined. */
export function notAnObject(v: JS): never {
  throwAbout(About.Missing, describe(v) + " is not an object");
}

export function notAConstructor(v: JS): never {
  const isQuoted = traceLimit() > 0 || v instanceof Closure || !isCallable(v);
  throwAbout(isQuoted ? About.Evaluating : About.Nothing, describe(v) + " is not a constructor");
}

/** What a call in the code calls. */
export function callee(f: JS, about = About.Callee): JSObject {
  if (isCallable(f)) return f;
  const e = realm.newError(realm.typeErrorProto, describe(f) + " is not a function");
  e.about = about;
  e.culprit = culpritIn(f);
  throw e;
}

export function couldNotCall(e: ErrorObject): boolean {
  return e.about >= About.Callee && e.about <= About.Applied;
}

function culpritIn(f: JS): string {
  return f instanceof JSObject ? "an instance of " + describe(f) : f instanceof JSSymbol ? "a Symbol" : describe(f);
}

const TERSE = "Type error";

/** `said`: what a script would say. The culprit has it in front. */
function failToIterate(about: About, said: string, culprit: JS, isTerse: boolean): never {
  const e = realm.newError(realm.typeErrorProto, isTerse ? TERSE : said);
  e.about = about;
  e.culprit = [said, describe(culprit), culpritIn(culprit)].join("\n");
  throw e;
}

export function notIterable(v: JS, method: JS, isTerse: boolean): never {
  if (v == null) notAnObject(v);
  const what = v instanceof JSObject ? "{}" : typeof v === "number" ? "number" : typeof v === "boolean" ? String(v) : "value";
  failToIterate(About.NotIterable, what + " is not iterable", method, isTerse);
}

export function notAStep(f: JS, isTerse: boolean): never {
  failToIterate(About.Step, describe(f) + " is not a function", f, isTerse);
}

export function notAnIterator(v: JS, isTerse: boolean): never {
  failToIterate(About.NoIterator, NOT_A_RESULT, v, isTerse);
}

export function rightSideIsNot(what: string, v: JS, part = ""): never {
  const e = realm.newError(realm.typeErrorProto, describe(v) + (what === "an Object" ? " is not an Object." : " " + part + " is not " + what));
  e.about = About.RightSide;
  e.culprit = part + " is not " + what;
  throw e;
}

export function notSetByTrap(key: Key): never {
  "use cold";
  throwType("Proxy object's 'set' trap returned falsy value for property '" + (key instanceof JSSymbol ? (key.description ?? "") : keyInMessage(key)) + "'");
}

/** The trap that has last said no, until a proxy is asked again */
export const refusal = { by: "" };

/** The proxy that is asked about it */
function proxyFor(v: JS, key: Key): JSObject | null {
  let o = v instanceof JSObject ? v : null;
  while (o !== null && o.proxyTarget() === null) o = (o.flags & O.Exotic) !== 0 || o.hasOwn(key) ? null : o.shape.proto;
  return o;
}

function notDefinedByTrap(key: Key): never {
  throwType("Proxy's 'defineProperty' trap returned falsy value for property '" + (key instanceof JSSymbol ? (key.description ?? "") : keyInMessage(key)) + "'");
}

export function notAssigned(v: JS, key: Key): never {
  "use cold";
  stackGuard();
  const proxy = proxyFor(v, key), target = proxy?.proxyTarget() ?? null;
  if (proxy !== null && refusal.by === "set") notSetByTrap(key);
  if (proxy !== null && refusal.by === "defineProperty") notDefinedByTrap(key);
  if (proxy === v && target instanceof JSArray && indexOfKey(key) >= target.length) notDefinable(target, key, valueDesc(undefined));
  if (proxy === v && target !== null && (target.flags & (O.Extensible | O.Exotic)) === 0 && indexOfKey(key) >= 0 && isUnknown(target, key)) throwType(NOT_EXTENSIBLE);
  if (proxy === v || (target instanceof JSArray && key === "length" && target.lengthIsFixed)) notAssigned(target, key);
  if (key === "length" && hasFixedLength(v)) throwType("Array length is not writable");
  if (v instanceof JSArray && key === "length") throwType("Unable to delete property.");
  const isNew = v instanceof JSObject && (v.flags & (O.Extensible | O.Exotic)) === 0 && indexOfKey(key) < 0 && isUnknown(v, key);
  throwType(isNew ? NOT_EXTENSIBLE : READ_ONLY);
}

function hasFixedLength(v: JS): boolean {
  for (let p = v instanceof JSObject ? v : null; p !== null && (p.flags & O.Exotic) === 0; p = p.shape.proto) {
    if (p.hasOwn("length")) return p instanceof JSArray && p.lengthIsFixed;
  }
  return false;
}

function isUnknown(o: JSObject, key: Key): boolean {
  for (let p: JSObject | null = o; p !== null; p = p.proxyTarget() ?? p.shape.proto) {
    if (p.hidesProto()) continue;
    if ((p.flags & O.Exotic) !== 0) return false;
    if (!p.hasOwn(key)) continue;
    const slot = p.shape.find(key), flags = slot < 0 ? p.getOwn(key).flags : p.shape.flagsAt(slot);
    return p !== o && (flags & (P.Writable | P.Accessor)) === P.Writable;
  }
  return true;
}

function whyNotInTypedArray(a: TypedArray, key: Key, desc: Desc): string {
  if (!a.hasOwn(key)) return "out-of-bounds";
  if (desc.isAccessor()) return "accessor";
  const off = desc.has & ~desc.flags;
  return (off & P.Configurable) !== 0 ? "non-configurable" : (off & P.Enumerable) !== 0 ? "non-enumerable" : "non-writable";
}

function bindingStays(desc: Desc): never {
  const [change, replace] = ["Cannot change module namespace object's binding to ", "Cannot replace module namespace object's binding"];
  if ((desc.has & desc.flags & P.Configurable) !== 0) throwType(replace + " with configurable attribute");
  if ((desc.has & ~desc.flags & P.Enumerable) !== 0) throwType(replace + " with non-enumerable attribute");
  if (desc.isAccessor()) throwType(change + "accessor");
  throwType((desc.has & ~desc.flags & P.Writable) !== 0 ? change + "non-writable attribute" : replace + "'s value");
}

export function notDefinable(o: JSObject, key: Key, desc: Desc): never {
  "use cold";
  stackGuard();
  const target = o.proxyTarget();
  if (target !== null) return refusal.by === "" ? notDefinable(target, key, desc) : notDefinedByTrap(key);
  o.explainRefusal("define property for");
  if (o instanceof TypedArray && typeof key === "number") {
    throwType("Attempting to store " + whyNotInTypedArray(o, key, desc) + " property on a typed array at index: " + key);
  }
  const p = o.getOwn(key);
  const old = p.value;
  if (old === EMPTY && o instanceof JSArray && o.lengthIsFixed && indexOfKey(key) >= o.length) {
    throwType("Attempting to define numeric property on array with non-writable length property.");
  }
  if (old === EMPTY) throwType(NOT_EXTENSIBLE);
  if (o instanceof Namespace && !(key instanceof JSSymbol)) bindingStays(desc);
  const attribute = (name: string): never => throwType("Attempting to change " + name + " attribute of unconfigurable property.");
  if ((desc.has & desc.flags & P.Configurable) !== 0) attribute("configurable");
  if ((desc.has & (desc.flags ^ p.flags) & P.Enumerable) !== 0) attribute("enumerable");
  if ((p.flags & P.Accessor) !== 0 ? desc.isData() : desc.isAccessor())
    throwType("Attempting to change access mechanism for an unconfigurable property.");
  if (old instanceof Accessor) {
    const half = (desc.has & Has.Set) !== 0 && desc.setter !== old.setter ? "setter" : "getter";
    throwType("Attempting to change the " + half + " of an unconfigurable property.");
  }
  if ((p.flags & P.Writable) !== 0) throwType("Unable to delete property.");
  if ((desc.has & desc.flags & P.Writable) !== 0) attribute("writable");
  throwType("Attempting to change value of a readonly property.");
}

export function notDeleted(): never {
  "use cold";
  throwType("Unable to delete property.");
}

export function protoNotSet(o: JSObject): never {
  stackGuard();
  const target = o.proxyTarget();
  if (target !== null && refusal.by === "") protoNotSet(target);
  if (target !== null)
    throwType(
      "Proxy 'setPrototypeOf' returned false indicating it could not set the prototype value. The operation was expected to succeed",
    );
  o.explainRefusal("set prototype of");
  if (o instanceof Namespace) throwType("Cannot set prototype of immutable prototype object");
  if ((o.flags & O.Extensible) === 0) throwType(READ_ONLY);
  throwType(
    o.shape.proto === null && o.hasOwn("__proto__") ? "Cannot set prototype of immutable prototype object" : "cyclic __proto__ value",
  );
}

/** `f` of `f(a, b)`, or "". */
function calleeIn(call: string): string {
  let depth = 0;
  let i = call.length - 1;
  for (; i > 0 && call.endsWith(")"); i--) {
    if (call[i] === ")") depth++;
    if (call[i] === "(" && --depth === 0) break;
  }
  const text = depth === 0 && call.endsWith(")") ? call.slice(0, i) : "";
  return text.endsWith("?.") ? text.slice(0, -2) : text;
}

/** The first name in an object pattern, or "". */
function firstNameIn(pattern: string): string {
  let inside = pattern.slice(1).trimStart();
  while (inside.startsWith("//") || inside.startsWith("/*")) inside = inside.slice(inside.indexOf(inside[1] === "/" ? "\n" : "/", 2) + 1).trimStart();
  let end = 0;
  while (end < inside.length && !" \t\r\n,:=}[.".includes(inside[end])) end++;
  return inside.startsWith('"') || inside.startsWith("'") ? inside.slice(1, end - 1) : inside.slice(0, end);
}

function passesOn(callee: string): boolean {
  return callee.endsWith(".call") || callee.endsWith(".apply");
}

function notAFunction(message: string, culprit: string, text: string): string {
  const name = calleeIn(text);
  return name === "" ? message + " (near '..." + text + "...')" : name + " is not a function. (In '" + text + "', '" + name + "' is " + culprit + ")";
}

function aboutIteration(e: ErrorObject, message: string, op: Op, text: string): string {
  const [isSpread, delegates] = [op === Op.ArraySpread || text.startsWith("..."), text.startsWith("yield")];
  if (!isSpread && op !== Op.StepInner && op !== Op.GetMethod && (op < Op.GetIter || op > Op.IterSetDone)) return message;
  if (e.about === About.NoResult) return isSpread ? message.slice(0, -1) : message;
  const [said, described, culprit] = [e.culprit.slice(0, e.culprit.indexOf("\n")), e.culprit.split("\n")[1], e.culprit.slice(e.culprit.lastIndexOf("\n") + 1)];
  if (e.about === About.NotIterable && isSpread) return "Spread syntax requires ...iterable[Symbol.iterator] to be a function";
  if (e.about === About.NotIterable) return delegates ? notAFunction(described + " is not a function", culprit, text) : said;
  if (e.about === About.Step) return isSpread || text === "" ? said : notAFunction(said, culprit, text);
  if (!isSpread && !delegates) return said;
  if (culprit === "null" || culprit === "undefined") return culprit + " is not an object (evaluating '" + text + "')";
  return isSpread ? "undefined is not a function" : notAFunction("undefined is not a function", "undefined", text);
}

function reworded(e: ErrorObject, message: string, op: Op, text: string): string {
  if (op === Op.ArraySpread && e.about === About.Missing) return "Spread syntax requires ...iterable not be null or undefined";
  if (e.about >= About.NotIterable && e.about <= About.NoResult) return aboutIteration(e, message, op, text);
  if (e.about === About.Unset) return text === "" ? message : "Cannot access '" + text + "' before initialization.";
  if (text === "") return op === Op.SuperCall && e.about === About.Evaluating ? message + " (evaluating 'super(...args)')" : message;
  if (e.about === About.Missing && text.startsWith("{") && text.endsWith("}") && op !== Op.SetProp && op !== Op.SetElem) {
    const name = firstNameIn(text);
    return "Cannot destructure " + (name === "" ? "" : "property '" + name + "' from ") + "null or undefined value";
  }
  if (e.about === About.Missing && op === Op.IterNextPair) return message + " (evaluating '" + text.slice(text.indexOf("["), text.indexOf("]") + 1) + "')";
  if (couldNotCall(e)) {
    if (op === Op.ArraySpread || text.startsWith("...")) return message;
    const name = calleeIn(text);
    if (e.about !== About.Callee && (!name.endsWith(e.about === About.Called ? ".call" : ".apply") || passesOn(name.slice(0, name.lastIndexOf("."))) || name === "Reflect.apply")) return message;
    return notAFunction(message, e.culprit, text);
  }
  if (e.about !== About.RightSide) return message + " (evaluating '" + text + "')";
  const word = op === Op.In || op === Op.PrivateIn ? "in" : "instanceof";
  const at = text.indexOf(word) === text.lastIndexOf(word) ? text.indexOf(word) : -1;
  return (at < 0 ? message : text.slice(at + word.length).trim() + e.culprit + ".") + " (evaluating '" + text + "')";
}

/** Native code has no text. `at` is what the compiler has noted, or 0. What it is not sure of must not be looked at. */
export function referToNative(e: JS, at: u32): void {
  "use noinline";
  if (!(e instanceof ErrorObject) || e.about === About.Nothing || e.trace !== null) return;
  if (lessons.quotes.size === 0) return void (e.about = couldNotCall(e) ? About.Nothing : e.about);
  const [how, where, text] = (lessons.quotes.get(at >>> 16)?.split("\x02").at(at & 0xffff) ?? "\t\t").split("\t"), slot = e.shape.find("message"), message = e.slot(slot) as string;
  const op = [Op.GetProp, Op.SetProp, Op.Call, Op.New, Op.GetIter, Op.ArraySpread].at("gscnia".indexOf(how || "?") >>> 0);
  if (op !== undefined && text !== "" && traceLimit() > 0 && (op !== Op.Call || couldNotCall(e))) e.setSlot(slot, reworded(e, message, op, text));
  else {
    e.remove(slot);
    accessor(e, "message", () => (lessons.take(where, where + ": " + message), message), (self, args) => void e.define("message", dataDesc(args.at(0), P.Hidden)));
  }
  e.about = About.Nothing;
}

/** With the names that only Bun's own scripts can write */
export function shownText(code: Code, text: string): string {
  if (!code.source.isInternal) return text;
  const names = text.replaceAll("void 0", "@undefined").replaceAll("($", "(@").replaceAll(" $", " @");
  return names.replaceAll(".call(", ".@call(").replaceAll(".apply(", ".@apply(");
}

function shownQuote(code: Code, pc: u32): string {
  const { source } = code;
  return source.isInternal || source.isAsWritten ? shownText(code, quoteAt(code, pc)) : host.reprinted(quoteAt(code, pc), code, quoteStart(code, pc));
}

function asBunNamesIt(text: string): string {
  if (text.startsWith("$ERR_") || text.startsWith("$HPE_")) return "@makeErrorWithCod";
  if (text.startsWith("$inherits")) return "@inherit";
  if (text === "Buffer" || text.startsWith("$")) return "@" + text.slice(text === "Buffer" ? 0 : 1, -1);
  return text.startsWith("Promise.") || text.startsWith("Array.") ? "@" + text : text;
}

/** What engine/first-place.ts has found. Null if nothing. */
function aboutFirstPlace(code: Code): string | null {
  if (!code.source.showsText) return "";
  const end = code.ops.length as u32;
  const text = quoteAt(code, end);
  if (code.positions.length === 0 || code.positions[code.positions.length - 3] !== end) return null;
  if (text !== "") return " (evaluating '" + asBunNamesIt(shownText(code, text)) + "')";
  return near(code, sourcePosition(code, end));
}

function near(code: Code, at: u32): string {
  const before = code.source.slice(Math.max(at - NEAR, 0), at);
  const after = code.source.slice(at, at + NEAR).split("\n")[0];
  return " (near '..." + (before.slice(before.lastIndexOf("\n") + 1) + after).trim() + "...')";
}

/** For what has failed in the initializer of a field, which the function that has called it answers for */
function aboutCaller(code: Code, pc: u32, op: Op): string {
  if (code.role < 0) return code.isDerived ? " (evaluating 'super(...args)')" : " (near '...(function () { })...')";
  return op === Op.InitFields && code.isDerived ? " (evaluating '" + shownQuote(code, pc) + "')" : near(code, sourcePosition(code, pc));
}

/** The instruction at `pc` has thrown `e`. */
export function referToCode(e: ErrorObject, code: Code, pc: u32, quotes: boolean, isForField: boolean): void {
  const called = e.about === About.Unset && opAt(code, pc) === Op.GetImport ? code.source.namesOfImports?.get(code.ops[pc + 2]) : undefined;
  if (called !== undefined) e.setSlot(e.shape.find("message"), "Cannot access '" + called + "' before initialization.");
  if (e.about === About.Unset && quotes && !code.source.isAsWritten) return void (e.about = About.Nothing);
  const slot = e.shape.find("message");
  const unit = code.ops[pc];
  const op = ((unit & 255) === Op.Profile ? unit >> 8 : unit & 255) as Op;
  const isOfCall = couldNotCall(e) || (e.slot(slot) as string).endsWith(" is not a constructor");
  const isOfIteration = op === Op.ArraySpread || (e.about >= About.NotIterable && e.about <= About.NoResult);
  if (!quotes && !isOfCall && !isOfIteration && !quoteAt(code, pc).startsWith("{")) return;
  const isBeforeKey = op === Op.RequireCoercible && opAt(code, opAt(code, pc + 2) === Op.Here ? pc + 3 : pc + 2) === Op.ToKey;
  if (e.about === About.RightSide && code.source.isInternal) return void (e.about = About.Nothing);
  const message = e.slot(slot) as string;
  if (isForField) return e.setSlot(slot, message + aboutCaller(code, pc, op));
  const text = isBeforeKey ? "Cannot access property of undefined or null" : reworded(e, message, op, shownQuote(code, pc));
  const isOfModule = code.source.isInternal && !code.source.isNative && text.startsWith(message + " (evaluating '");
  const first = isOfModule ? aboutFirstPlace(code) : null;
  e.setSlot(slot, first === null ? text : message + first);
  e.about = About.Nothing;
}
