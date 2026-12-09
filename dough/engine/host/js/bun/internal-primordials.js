// From Bun's src/js/internal/primordials by tools/port-node.ts
"use strict";
const { $OwnPromise, $getByIdDirect } = require("internal/node-natives");
var { setPrototypeOf: ObjectSetPrototypeOf, freeze: ObjectFreeze } = Object, createSafeIterator = (factory, next_) => {
  class SafeIterator {
    constructor(iterable) {
      this._iterator = factory(iterable);
    }
    next() {
      return next_(this._iterator);
    }
    [Symbol.iterator]() {
      return this;
    }
  }
  return ObjectSetPrototypeOf(SafeIterator.prototype, null), ObjectFreeze(SafeIterator.prototype), ObjectFreeze(SafeIterator), SafeIterator;
}, FunctionPrototypeCall = $getByIdDirect(Function.prototype, "call"), ObjectPrototypeHasOwnProperty = FunctionPrototypeCall.bind(Object.prototype.hasOwnProperty);
function getGetter(cls, getter) {
  return FunctionPrototypeCall.bind(cls.prototype.__lookupGetter__(getter));
}
function uncurryThis(func) {
  return FunctionPrototypeCall.bind(func);
}
var copyProps = (src, dest) => {
  let keys = Reflect.ownKeys(src);
  for (let i = 0;i < keys.length; i++) {
    let key = keys[i];
    if (!ObjectPrototypeHasOwnProperty(dest, key))
      Reflect.defineProperty(dest, key, Reflect.getOwnPropertyDescriptor(src, key));
  }
}, SymbolIterator = Symbol.iterator, makeSafe = (unsafe, safe) => {
  let unsafePrototype = unsafe.prototype, safePrototype = safe.prototype;
  if (SymbolIterator in unsafePrototype) {
    let dummy = new unsafe, next, keys = Reflect.ownKeys(unsafePrototype);
    for (let i = 0;i < keys.length; i++) {
      let key = keys[i];
      if (ObjectPrototypeHasOwnProperty(safePrototype, key))
        continue;
      let desc = Reflect.getOwnPropertyDescriptor(unsafePrototype, key);
      if (typeof desc.value === "function" && desc.value.length === 0) {
        let called = desc.value.call(dummy) || {};
        if (SymbolIterator in (typeof called === "object" ? called : {})) {
          let createIterator = uncurryThis(desc.value);
          next ??= uncurryThis(createIterator(dummy).next);
          let SafeIterator = createSafeIterator(createIterator, next);
          desc.value = function() {
            return new SafeIterator(this);
          };
        }
      }
      Reflect.defineProperty(safePrototype, key, desc);
    }
  } else
    copyProps(unsafePrototype, safePrototype);
  return copyProps(unsafe, safe), Object.setPrototypeOf(safePrototype, null), Object.freeze(safePrototype), Object.freeze(safe), safe;
}, StringIterator = uncurryThis(String.prototype[Symbol.iterator]), StringIteratorPrototype = Reflect.getPrototypeOf(StringIterator("")), ArrayPrototypeSymbolIterator = uncurryThis(Array.prototype[Symbol.iterator]), ArrayIteratorPrototypeNext = uncurryThis(Array.prototype[Symbol.iterator]().next), SafeArrayIterator = createSafeIterator(ArrayPrototypeSymbolIterator, ArrayIteratorPrototypeNext), PromisePrototypeThen = Promise.prototype.then, PromiseResolve = $OwnPromise.resolve.bind($OwnPromise), safePromiseAllCollect = (promises, mapFn, returnVal) => new Promise((resolve, reject) => {
  let { length } = promises;
  if (length === 0)
    resolve(returnVal ?? void 0);
  let pendingPromises = length;
  for (let i = 0;i < length; i++) {
    let promise = mapFn != null ? mapFn(promises[i], i) : promises[i];
    PromisePrototypeThen.call(PromiseResolve(promise), (result) => {
      if (returnVal !== null)
        returnVal[i] = result;
      if (--pendingPromises === 0)
        resolve(returnVal ?? void 0);
    }, reject);
  }
}), SafePromiseAllReturnVoid = (promises, mapFn) => safePromiseAllCollect(promises, mapFn, null), SafePromiseAllReturnArrayLike = (promises, mapFn) => {
  let returnVal = Array(promises.length);
  return ObjectSetPrototypeOf(returnVal, null), safePromiseAllCollect(promises, mapFn, returnVal);
}, in_default = {
  SafeArrayIterator,
  MapPrototypeGetSize: getGetter(Map, "size"),
  SafeStringIterator: createSafeIterator(StringIterator, uncurryThis(StringIteratorPrototype.next)),
  SafeMap: makeSafe(Map, class SafeMap extends Map {
    constructor(i) {
      super(i);
    }
  }),
  SafePromiseAllReturnArrayLike,
  SafePromiseAllReturnVoid,
  SafeSet: makeSafe(Set, class SafeSet extends Set {
    constructor(i) {
      super(i);
    }
  }),
  SafeWeakMap: makeSafe(WeakMap, class SafeWeakMap extends WeakMap {
    constructor(i) {
      super(i);
    }
  }),
  SetPrototypeGetSize: getGetter(Set, "size"),
  TypedArrayPrototypeGetBuffer: getGetter(Uint8Array, "buffer"),
  TypedArrayPrototypeGetByteLength: getGetter(Uint8Array, "byteLength"),
  TypedArrayPrototypeGetByteOffset: getGetter(Uint8Array, "byteOffset"),
  TypedArrayPrototypeGetLength: getGetter(Uint8Array, "length"),
  TypedArrayPrototypeGetSymbolToStringTag: getGetter(Uint8Array, Symbol.toStringTag),
  Uint8ClampedArray,
  Uint8Array,
  Uint16Array,
  Uint32Array,
  Int8Array,
  Int16Array,
  Int32Array,
  Float16Array,
  Float32Array,
  Float64Array,
  BigUint64Array,
  BigInt64Array,
  uncurryThis
};
module.exports = in_default;
