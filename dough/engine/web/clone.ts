"use dough";
import { EMPTY, stackGuard } from "dough";
import { DataViewObject } from "../builtins/data-view.ts";
import { DateObject } from "../builtins/date.ts";
import { copiedDOMException, throwCoded, DOMExceptionObject, newDOMException } from "./dom-exception.ts";
import * as E from "../index.ts";
import { Block, BufferObject, JSArray, JSObject, P, realm } from "../index.ts";
import { cloneOf, Pages } from "../wasm/index.ts";
import type { JS, Key } from "../index.ts";

export function refuse(why: string = "The object can not be cloned."): never {
  throw newDOMException("DataCloneError", why);
}

export const ERRORS = ["Error", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError", "URIError"];

/** What a copy of an error is made from */
export class Failure {
  /** The place in `ERRORS` */
  kind = 0;
  message: string | null = null;
  line: u32 = 0;
  column: u32 = 0;
  url: string | null = null;
  stack: string | null = null;

  constructor(e: E.ErrorObject | null) {
    if (e === null) return;
    const name = e.getProp("name");
    this.kind = typeof name === "string" ? Math.max(ERRORS.indexOf(name), 0) : 0;
    const message = e.getOwn("message");
    if (message.value !== EMPTY && (message.flags & P.Accessor) === 0) this.message = E.toStr(message.value);
    const line = e.getProp("line");
    if (typeof line === "number") this.line = line >>> 0;
    const column = e.getProp("column");
    if (typeof column === "number") this.column = column >>> 0;
    const url = e.getProp("sourceURL");
    if (typeof url === "string") this.url = url;
    const stack = e.getProp("stack");
    if (typeof stack === "string") this.stack = stack;
  }

  revived(): JSObject {
    const e = new E.ErrorObject(E.rootShape(realm.intrinsic(ERRORS[this.kind] + ".prototype")));
    e.flags &= ~E.O.Virtual;
    e.stack = this.stack ?? "";
    if (this.message !== null) e.append("message", this.message, P.Hidden);
    if (this.stack === null) return e;
    e.append("line", this.line, P.Hidden);
    e.append("column", this.column, P.Hidden);
    if (this.url !== null) e.append("sourceURL", this.url, P.Hidden);
    if (E.conventions.errorsOwnStacks) e.append("stack", this.stack, P.Hidden);
    return e;
  }
}

export const MOST_COPIED = 0x7ffffff2;

function copyOfBlock(from: Block): Block {
  if (from.isDetached) refuse();
  if (from.isShared || from.isImmutable) return from;
  if (from.byteLength > MOST_COPIED) refuse();
  E.byteCount(from.byteLength);
  return new Block(from.contents().slice(), from.byteLength, from.maxByteLength);
}

/** Of what holds no other values. */
function copyOfLeaf(o: JSObject): JSObject {
  if (o instanceof DateObject) return new DateObject(E.rootShape(realm.intrinsic("Date.prototype")), o.time);
  if (o instanceof BufferObject) return E.newBuffer(copyOfBlock(o.block));
  if (o instanceof DOMExceptionObject) return copiedDOMException(o.name, o.message);
  if (o instanceof E.ErrorObject) return new Failure(o).revived();
  if (o instanceof E.RegExpObject) return new E.RegExpObject(realm.regexp.shape, 1, o.pattern, realm);
  if (o instanceof E.StringObject) return E.toObject(o.value);
  if (o instanceof E.PrimitiveObject && !(o.value instanceof E.JSSymbol)) return E.toObject(o.value);
  const how = ownWay(o);
  return E.toObject((how === undefined ? cloneOf(o) : E.call0(how, o)) ?? refuse());
}

/** A method of what the host implements in JavaScript. It gives the copy, or nothing if there can be none. */
export const symCloneAs = new E.JSSymbol("cloneAs");
/** A method of the ports. It says whether this is one, and throws if it cannot be transferred. */
export const symMayGo = new E.JSSymbol("mayGo");
symCloneAs.isPrivate = symMayGo.isPrivate = true;

const symUncloneable = new E.JSSymbol("uncloneable");
const symUntransferable = new E.JSSymbol("untransferable");
symUncloneable.isPrivate = symUntransferable.isPrivate = true;
let hasMarks = false;

/** Buffers and their views can always be cloned. */
export function mark(o: JSObject, mayBeCloned: boolean): void {
  if (!mayBeCloned && (o instanceof BufferObject || o instanceof E.BufferView)) return;
  const key = mayBeCloned ? symUntransferable : symUncloneable;
  hasMarks = true;
  if (o.shape.find(key) < 0) o.append(key, true, 0);
}

export function isUntransferable(o: JSObject): boolean {
  return hasMarks && o.shape.find(symUntransferable) >= 0;
}

/** Elements need not be enumerable. */
export function keysOfArray(a: JSArray): Key[] {
  const elements: Key[] = a.ownKeys().filter(key => typeof key === "number");
  return elements.concat(E.enumerableKeys(a).filter(key => typeof key !== "number"));
}

export function expectCloneable(o: JSObject): void {
  if (hasMarks && o.shape.find(symUncloneable) >= 0) refuse();
}

/** It may be a port that is transferred. */
export function expectCloneableOrPort(o: JSObject): void {
  if (hasMarks && ownWay(o, symMayGo) === undefined) expectCloneable(o);
}

export function expectTransferable(o: JS): Block {
  if (o instanceof JSObject && isUntransferable(o)) refuse("Cannot transfer object marked as untransferable");
  if (o instanceof BufferObject && o.block instanceof Pages) E.throwType("Cannot transfer a WebAssembly.Memory");
  if (!(o instanceof BufferObject) || o.block.isShared || o.block.isPinned() || o.block.isDetached) refuse();
  return o.block;
}

/** Buffers and ports */
export function expectAllTransferable(transfer: JS[]): void {
  const seen = new E.JSMap(E.NO_SHAPE);
  for (const each of transfer) {
    const how = each instanceof JSObject && !isUntransferable(each) ? ownWay(each, symMayGo) : undefined;
    const isPort = how !== undefined && E.call0(how, each) === true;
    if (!isPort) expectTransferable(each);
    if (seen.contains(each)) refuse("Transfer list contains duplicate " + (isPort ? "MessagePort" : "ArrayBuffer"));
    seen.put(each, true);
  }
}

export function ownWay(o: JSObject, method = symCloneAs): JS {
  for (let p = o.shape.proto; p !== null && p !== realm.objectProto; p = p.shape.proto) {
    const slot = p.shape.find(method);
    if (slot >= 0) return p.slot(slot);
  }
  return undefined;
}

class Cloning {
  private readonly copies: E.JSMap = new E.JSMap(E.NO_SHAPE);

  remember<T extends JSObject>(o: JSObject, copy: T): T {
    this.copies.put(o, copy);
    return copy;
  }

  knows(o: JSObject): boolean {
    return this.copies.contains(o);
  }

  of(v: JS): JS {
    "use inline";
    return v instanceof JSObject ? this.object(v) : v instanceof E.JSSymbol ? refuse() : v;
  }

  private object(o: JSObject): JS {
    const known = this.copies.lookUp(o);
    if (known !== EMPTY) return known;
    stackGuard();
    if (E.isGone(o)) E.hasBeenGivenUp();
    expectCloneable(o);
    if (E.isOrdinary(o) || E.isObjectPrototype(o)) return this.plain(o);
    if (o instanceof JSArray) return this.array(o);
    if (o instanceof E.Collection) return this.collection(o);
    if (o instanceof E.UnknownNames || o instanceof E.Seeming) return this.named(o);
    return this.remember(o, o instanceof E.BufferView ? this.view(o) : copyOfLeaf(o));
  }

  /** `copy` may have some of them already. */
  private properties(o: JSObject, keys: Key[], copy: JSObject): void {
    for (const key of keys) {
      if (o.hasOwn(key)) copy.create(key, this.of(E.seen(o, key)));
      else copy.delete(key);
    }
  }

  private named(o: JSObject): JSObject {
    const copy = this.remember(o, E.newObject());
    this.properties(o, E.enumerableKeys(o), copy);
    return copy;
  }

  private plain(o: JSObject): JSObject {
    const how = ownWay(o);
    if (how !== undefined) return this.remember(o, E.toObject(E.call0(how, o) ?? refuse()));
    const shape = o.shape;
    const summary = shape.isDict ? null : E.summaryOf(o);
    const copy = this.remember(o, new E.PlainObject(realm.objectShape, Math.min(shape.count, 128)));
    if (summary === null || !summary.isPlain || !summary.copied(o, copy, false)) {
      this.properties(o, E.enumerableKeys(o), copy);
      return copy;
    }
    let i = 0;
    for (; i < shape.count && o.shape === shape; i++) {
      const value = this.of(o.slot(i));
      copy.slots[i] = value;
    }
    if (i < shape.count) this.properties(o, summary.names.slice(i).map<Key>(name => name as Atom), copy);
    return copy;
  }

  private array(a: JSArray): JSObject {
    if (!a.isSimple() || a.shape.count > 0) {
      const copy = this.remember(a, E.newArrayOfLength(a.length, realm.arrayShape));
      this.properties(a, keysOfArray(a), copy);
      return copy;
    }
    const copy = this.remember(a, E.newArray(a.elems.slice()));
    let i = 0;
    while (i < copy.elems.length && typeof copy.elems[i] === "number") i++;
    for (; i < copy.elems.length; i++) {
      if (copy.elems[i] === EMPTY) continue;
      const now = !a.sparse ? (i < a.elems.length ? a.elems[i] : EMPTY) : a.hasOwn(i) ? a.getProp(i) : EMPTY;
      const value = now === EMPTY ? EMPTY : this.of(now);
      copy.elems[i] = value;
    }
    if (a.shape.count > 0) this.properties(a, E.enumerableKeys(a).filter(key => typeof key !== "number"), copy);
    return copy;
  }

  private collection(c: E.Collection): JSObject {
    const isMap = c instanceof E.JSMap;
    const copy = this.remember<E.Collection>(c, isMap ? new E.JSMap(realm.mapShape) : new E.JSSet(realm.setShape));
    const all = new E.CollectionIterator(c, E.Gives.Entries);
    for (let e = all.stepEntry(); e.first !== EMPTY; e = all.stepEntry()) {
      const key = this.of(e.first);
      copy.put(key, isMap ? this.of(e.second) : undefined);
    }
    if (c.shape.count > 0) this.properties(c, E.enumerableKeys(c), copy);
    return copy;
  }

  private view(v: E.BufferView): JSObject {
    if (v.isOutOfBounds()) refuse();
    const buffer = this.object(v.buffer) as BufferObject;
    if (v instanceof E.TypedArray) return E.newView(v.kind, realm.typedShapes[v.kind], buffer.block, buffer, v.offset, v.fixedBytes);
    return new DataViewObject(E.rootShape(realm.intrinsic("DataView.prototype")), buffer, v.offset, v.fixedBytes);
  }
}

function objectToGo(v: JS, isForPort: boolean): JSObject {
  return v instanceof JSObject ? v : isForPort ? refuse("Found invalid value in transferList.") : E.throwType("Type error");
}

/** What is to be transferred. The iterator is not told of a failure. */
export function objectsIn(list: JS, name: string, isForPort: boolean): JS[] {
  if (list instanceof JSArray && E.iteratesPlainly(list)) return E.iterableToList(list).map<JS>(each => objectToGo(each, isForPort));
  const method = list instanceof JSObject ? list.getProp(E.symIterator) : undefined;
  const iterator = E.isCallable(method) ? E.call0(method, list) : undefined;
  const next = iterator instanceof JSObject ? iterator.getProp("next") : undefined;
  const all: JS[] = [];
  for (;;) {
    const step = E.isCallable(next) ? E.call0(next, iterator) : undefined;
    if (!(step instanceof JSObject)) throwCoded("ERR_INVALID_ARG_TYPE", `Optional ${name} argument must be an iterable`);
    if (E.toBoolean(step.getProp("done"))) return all;
    E.checkRoom(all.push(objectToGo(step.getProp("value"), isForPort)));
  }
}

function transferList(options: JS): JS[] {
  if (options == null) return [];
  const list = E.objectOr("Type error", options).getProp("transfer");
  return list === undefined ? [] : objectsIn(list, "options.transfer", false);
}

/** A port that is transferred stays what it is. */
export function structuredClone(value: JS, options: JS): JS {
  const cloning = new Cloning();
  const transfer = transferList(options);
  if (transfer.length === 0) return cloning.of(value);
  const from: Block[] = [];
  const to: Block[] = [];
  expectAllTransferable(transfer);
  for (const each of transfer) {
    if (each instanceof BufferObject) {
      from.push(each.block);
      to.push(cloning.remember(each, E.newBuffer(new Block(new Uint8Array(0), 0, each.block.maxByteLength))).block);
    } else cloning.remember(each as JSObject, each as JSObject);
  }
  const copy = cloning.of(value);
  if (from.some(block => block.isDetached)) refuse("ArrayBuffer in transfer list was detached during serialization");
  expectAllTransferable(transfer);
  for (let i = 0; i < from.length; i++) to[i].takeOver(from[i], true);
  return copy;
}
