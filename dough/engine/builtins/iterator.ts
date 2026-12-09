"use dough";
import { EMPTY } from "dough";
import * as E from "../index.ts";
import { Args, attempt, Iter, JSObject, Loose, method, realm, toBoolean } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { flattenable, installHelpers } from "./iterator-helpers.ts";
import { installJoint } from "./iterator-joint.ts";

export function thisIterator(name: string, self: JS): JSObject {
  if (!(self instanceof JSObject)) E.throwType("Iterator.prototype." + name + " requires that |this| be an Object.");
  return self;
}

/** Closes `o` if the argument is not right. */
export function checked<T>(o: JSObject, check: () => T): T {
  return attempt(check, thrown => {
    new Iter(o, undefined).closeQuietly();
    throw thrown;
  });
}

export function callbackFor(name: string, o: JSObject, v: JS): JSObject {
  return checked(o, () => E.callableOr("Iterator.prototype." + name + " callback must be a function.", v));
}

/** The first value for which `test` holds, having closed the iterator. */
function search(it: Iter, test: (value: JS, i: int) => boolean): JS | Empty {
  const found = attempt<JS | Empty>(
    () => {
      let i = 0;
      for (let v = it.step(); v !== EMPTY; v = it.step()) if (test(v, i++)) return v;
      return EMPTY;
    },
    thrown => {
      if (!it.done) it.closeQuietly();
      throw thrown;
    },
  );
  if (found !== EMPTY) it.close();
  return found;
}

function searchBy(name: string, self: JS, args: Args, wanted: boolean): JS | Empty {
  const o = thisIterator(name, self);
  const f = callbackFor(name, o, args.at(0));
  return search(E.iterDirect(o), (v, i) => toBoolean(E.call2(f, undefined, v, i)) === wanted);
}

const NOT_TO_SKIP = "Iterator.prototype.includes requires that the second argument is a non-negative safe integral Number or Infinity.";

/** Of the methods that say no more */
function stepped(o: JSObject): Iter {
  const it = E.iterDirect(o);
  E.callableOr("Type error", it.next);
  return it;
}

function toSkip(v: JS): number {
  if (v === undefined) return 0;
  if (typeof v !== "number" || Math.trunc(v) !== v) E.throwType(NOT_TO_SKIP);
  if (v < 0 || (v > 9007199254740991 && v !== Infinity)) E.throwRange(NOT_TO_SKIP);
  return v;
}

function reduce(self: JS, args: Args): JS {
  const o = thisIterator("reduce", self);
  const f = checked(o, () => E.callableOr("Iterator.prototype.reduce reducer argument must be a function.", args.at(0)));
  const it = E.iterDirect(o);
  const first = args.length > 1 ? args.at(1) : it.step();
  if (first === EMPTY) E.throwType(E.NOTHING_TO_REDUCE);
  let sum: JS = first;
  let i = args.length > 1 ? 0 : 1;
  E.forEachOf(it, v => {
    sum = E.call3(f, undefined, sum, v, i++);
  });
  return sum;
}

function join(self: JS, args: Args): JS {
  const o = thisIterator("join", self);
  const separator = args.at(0) === undefined ? "," : checked(o, () => E.toStr(args.at(0)));
  let text = "";
  let before = "";
  E.forEachOf(stepped(o), v => {
    text = E.concat(E.concat(text, before), v == null ? "" : E.toStr(v));
    before = separator;
  });
  return text;
}

function installConsumers(proto: JSObject): void {
  method(proto, "every", 1, (self, args) => searchBy("every", self, args, false) === EMPTY);
  method(proto, "find", 1, (self, args) => {
    const found = searchBy("find", self, args, true);
    return found === EMPTY ? undefined : found;
  });
  method(proto, "forEach", 1, (self, args) => {
    const o = thisIterator("forEach", self);
    const f = checked(o, () => E.callableOr("Iterator.prototype.forEach requires the callback argument to be callable.", args.at(0)));
    let i = 0;
    E.forEachOf(stepped(o), v => void E.call2(f, undefined, v, i++));
    return undefined;
  });
  method(proto, "includes", 1, (self, args) => {
    const o = thisIterator("includes", self);
    const skipped = checked(o, () => toSkip(args.at(1)));
    return search(stepped(o), (v, i) => i >= skipped && E.sameValueZero(v, args.at(0))) !== EMPTY;
  });
  method(proto, "join", 1, join);
  method(proto, "reduce", 1, reduce);
  method(proto, "some", 1, (self, args) => searchBy("some", self, args, true) !== EMPTY);
  method(proto, "toArray", 0, self => E.restOf(stepped(thisIterator("toArray", self))));
}

/** With `SetterThatIgnoresPrototypeProperties`. */
function overridable(home: JSObject, key: Key, value: JS): void {
  E.accessor(
    home,
    key,
    () => value,
    (self, args) => {
      const o = E.objectOr("SetterThatIgnoresPrototypeProperties expected |this| to be an object.", self);
      if (o === home) E.throwType("SetterThatIgnoresPrototypeProperties was called on a home object.");
      if (o.hasOwn(key)) o.setProp(key, args.at(0));
      else o.createOrThrow(key, args.at(0));
      return undefined;
    },
  );
}

export class Wrapper extends Loose {
  constructor(
    shape: E.Shape,
    readonly wrapped: Iter,
  ) {
    super(shape);
  }
}

function wrappedBy(self: JS): Iter {
  if (!(self instanceof Wrapper)) E.throwType("%WrapForValidIteratorPrototype%.next requires that |this| be a WrapForValidIteratorPrototype object");
  return self.wrapped;
}

function installFrom(c: JSObject): void {
  const proto = E.newProto(realm.iteratorProto);
  const shape = E.rootShape(proto);
  realm.intrinsics.set("IteratorWrapper.prototype", proto);
  method(c, "from", 1, (self, args) => {
    const v = args.at(0);
    const it = flattenable(typeof v === "string" ? v : E.objectOr("GetIteratorFlattenable expects its first argument to be an object or a string", v)).exposed();
    return E.ordinaryHasInstance(c, it.iterator) ? it.iterator : new Wrapper(shape, it);
  });
  method(proto, "next", 0, self => {
    const it = wrappedBy(self);
    return E.call0(it.next, it.iterator);
  });
  method(proto, "return", 0, self => {
    const iterator = wrappedBy(self).iterator;
    const close = E.getMethod(iterator, "return");
    return close === undefined ? E.resultObject(undefined, true) : E.call0(close, iterator);
  });
  E.tag(proto, "Iterator");
}

function asyncDispose(self: JS): JS {
  const promise = E.newPromise();
  const fail = (reason: JS): void => promise.reject(reason);
  attempt(() => {
    const close = E.getMethod(self, "return");
    if (close === undefined) promise.resolve(undefined);
    else E.toPromise(E.call0(close, self)).whenSettled(() => promise.resolve(undefined), fail);
  }, fail);
  return promise;
}

export function installIterators(): void {
  const proto = realm.iteratorProto;
  const c = E.constructor("Iterator", 0, proto, (self, args, newTarget) => {
    if (newTarget === undefined) E.needsNew("Iterator");
    if (newTarget === realm.intrinsic("Iterator")) E.throwType("Iterator cannot be constructed directly");
    return new E.PlainObject(
      E.shapeFor(newTarget, r => E.rootShape(r.iteratorProto)),
      4,
    );
  });
  E.global("Iterator", c);
  proto.delete("constructor");
  overridable(proto, "constructor", c);
  installFrom(c);
  installJoint(c);
  installHelpers(proto);
  installConsumers(proto);
  method(proto, E.symDispose, 0, self => {
    const close = E.getMethod(self ?? E.throwType(E.describe(self) + " is not an object"), "return");
    if (close !== undefined) E.call0(close, self);
    return undefined;
  });
  realm.iteratorSelf = method(proto, E.symIterator, 0, self => self);
  realm.iteratorMethods.add(proto, E.symIterator);
  overridable(proto, E.symToStringTag, "Iterator");
  method(realm.asyncIteratorProto, E.symAsyncDispose, 0, asyncDispose);
  method(realm.asyncIteratorProto, E.symAsyncIterator, 0, self => self);
}
