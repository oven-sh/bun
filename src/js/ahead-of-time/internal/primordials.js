// What the compiler reads in place of src/js/internal/primordials.js, which `bun run` evaluates. The two do the same.
// Written against that file with the SHA-256 9ca66613ef67e6d4f59f0a95263d2e483df70beed32a5f37a86bb75cd732f556.
// When that file changes, bring the change here and write the new hash: test/internal/second-texts-of-modules.test.ts.

const ObjectSetPrototypeOf = Object.setPrototypeOf;
const ObjectFreeze = Object.freeze;
// Reflect lists a member from when it is first read: the four that the other text reads, in its order.
// A test that has replaced them sees every call: there this text makes the calls of the other one also where it knows the answer.
const {
  getPrototypeOf: ReflectGetPrototypeOf,
  ownKeys: ReflectOwnKeys,
  getOwnPropertyDescriptor: ReflectGetOwnPropertyDescriptor,
  defineProperty: ReflectDefineProperty,
} = Reflect;
const SymbolIterator = Symbol.iterator;
const SymbolSpecies = Symbol.species;
const SymbolToStringTag = Symbol.toStringTag;

// Intrinsics do not have `call` as a valid identifier, so this cannot be `Function.prototype.call.bind`.
const FunctionPrototypeCall = $getByIdDirect(Function.prototype, "call");

function uncurryThis(func) {
  return FunctionPrototypeCall.bind(func);
}

const callOwnFunctionsWithoutParameters = $newCppFunction(
  "BunCompiledModules.cpp",
  "jsFunctionCallOwnFunctionsWithoutParameters",
  3,
);

const defineOwnPropertiesLeftOut = $newCppFunction("BunCompiledModules.cpp", "jsFunctionDefineMissingProperties", 3);

const sealClass = constructor => {
  const prototype = constructor.prototype;
  ObjectSetPrototypeOf(prototype, null);
  ObjectFreeze(prototype);
  ObjectFreeze(constructor);
};

const createSafeIterator = (factory, next_) => {
  class SafeIterator {
    constructor(iterable) {
      this._iterator = factory.$call(iterable);
    }
    next() {
      return next_.$call(this._iterator);
    }
    [SymbolIterator]() {
      return this;
    }
  }
  sealClass(SafeIterator);
  return SafeIterator;
};

// `makers`: a key and a function that makes an iterator, and so on. What it answers holds under each key a function that makes a safe iterator, but for the four keys that are written out below.
const wrapMakersOfIterators = (makers, next) => {
  const wrapped = {};
  for (let i = 0; i < makers.length; i += 2) {
    const key = makers[i];
    if (key === "entries" || key === "keys" || key === "values" || key === SymbolIterator) continue;
    const SafeIterator = createSafeIterator(makers[i + 1], next);
    wrapped[key] = function () {
      return new SafeIterator(this);
    };
  }
  return wrapped;
};

const makeSafe = (unsafePrototype, safePrototype, dummy, next) =>
  wrapMakersOfIterators(callOwnFunctionsWithoutParameters(unsafePrototype, safePrototype, dummy), next);

const ownsEach =
  CAN_REPLACE_BUILT_INS &&
  ((holder, keys) => {
    const own = { __proto__: null };
    defineOwnPropertiesLeftOut(own, holder, undefined);
    for (let i = 0; i < keys.length; i++) {
      if (!(keys[i] in own)) return false;
    }
    return true;
  });

// What the other text does with any class. A test may have laid another class in the place of `Map` before this module loads: it need not own what is written out below.
const makeSafeOfAnyClass =
  CAN_REPLACE_BUILT_INS &&
  ((unsafe, safe) => {
    const unsafePrototype = unsafe.prototype;
    const safePrototype = safe.prototype;
    const wrapped = {};
    if (SymbolIterator in unsafePrototype) {
      const dummy = new unsafe();
      const makers = callOwnFunctionsWithoutParameters(unsafePrototype, safePrototype, dummy);
      const next = makers.length ? makers[1].$call(dummy).next : undefined;
      for (let i = 0; i < makers.length; i += 2) {
        const SafeIterator = createSafeIterator(makers[i + 1], next);
        wrapped[makers[i]] = function () {
          return new SafeIterator(this);
        };
      }
    }
    defineOwnPropertiesLeftOut(safePrototype, unsafePrototype, wrapped);
    defineOwnPropertiesLeftOut(safe, unsafe, undefined);
    sealClass(safe);
  });

const StringPrototypeSymbolIterator = String.prototype[SymbolIterator];
const stringIterator = StringPrototypeSymbolIterator.$call("");
if (CAN_REPLACE_BUILT_INS) ReflectGetPrototypeOf(stringIterator);
const StringIteratorPrototypeNext = stringIterator.next;
const ArrayPrototypeSymbolIterator = Array.prototype[SymbolIterator];
const ArrayIteratorPrototypeNext = ArrayPrototypeSymbolIterator.$call([]).next;

const SafeArrayIterator = createSafeIterator(ArrayPrototypeSymbolIterator, ArrayIteratorPrototypeNext);
const SafeStringIterator = createSafeIterator(StringPrototypeSymbolIterator, StringIteratorPrototypeNext);

const MapPrototype = Map.prototype;

class SafeMap extends Map {
  constructor(i) {
    super(i);
  }
}
if (
  CAN_REPLACE_BUILT_INS &&
  !(
    ownsEach(MapPrototype, [
      "clear",
      "delete",
      "entries",
      "forEach",
      "get",
      "has",
      "keys",
      "set",
      "getOrInsert",
      "getOrInsertComputed",
      "size",
      "values",
      SymbolIterator,
      SymbolToStringTag,
    ]) && ownsEach(Map, ["groupBy", SymbolSpecies])
  )
) {
  makeSafeOfAnyClass(Map, SafeMap);
} else {
  const MapPrototypeEntries = MapPrototype.entries;
  const MapPrototypeKeys = MapPrototype.keys;
  const MapPrototypeValues = MapPrototype.values;
  const MapIteratorPrototypeNext = MapPrototypeEntries.$call(new Map()).next;
  const SafeMapPrototype = SafeMap.prototype;
  const makersOfSafeIteratorsOfMap = makeSafe(MapPrototype, SafeMapPrototype, new Map(), MapIteratorPrototypeNext);
  if (CAN_REPLACE_BUILT_INS) ReflectOwnKeys(MapPrototype);
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(MapPrototype, "clear");
  ReflectDefineProperty(SafeMapPrototype, "clear", {
    __proto__: null,
    value: MapPrototype.clear,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(MapPrototype, "delete");
  ReflectDefineProperty(SafeMapPrototype, "delete", {
    __proto__: null,
    value: MapPrototype.delete,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(MapPrototype, "entries");
  // A method that makes an iterator has a class of its own, also where two names hold one method.
  const SafeMapEntries = createSafeIterator(MapPrototypeEntries, MapIteratorPrototypeNext);
  const safeMapEntries = { __proto__: null, value: undefined, writable: true, enumerable: false, configurable: true };
  safeMapEntries.value = function () {
    return new SafeMapEntries(this);
  };
  ReflectDefineProperty(SafeMapPrototype, "entries", safeMapEntries);
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(MapPrototype, "forEach");
  ReflectDefineProperty(SafeMapPrototype, "forEach", {
    __proto__: null,
    value: MapPrototype.forEach,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(MapPrototype, "get");
  ReflectDefineProperty(SafeMapPrototype, "get", {
    __proto__: null,
    value: MapPrototype.get,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(MapPrototype, "has");
  ReflectDefineProperty(SafeMapPrototype, "has", {
    __proto__: null,
    value: MapPrototype.has,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(MapPrototype, "keys");
  const SafeMapKeys = createSafeIterator(MapPrototypeKeys, MapIteratorPrototypeNext);
  const safeMapKeys = { __proto__: null, value: undefined, writable: true, enumerable: false, configurable: true };
  safeMapKeys.value = function () {
    return new SafeMapKeys(this);
  };
  ReflectDefineProperty(SafeMapPrototype, "keys", safeMapKeys);
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(MapPrototype, "set");
  ReflectDefineProperty(SafeMapPrototype, "set", {
    __proto__: null,
    value: MapPrototype.set,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(MapPrototype, "getOrInsert");
  ReflectDefineProperty(SafeMapPrototype, "getOrInsert", {
    __proto__: null,
    value: MapPrototype.getOrInsert,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(MapPrototype, "getOrInsertComputed");
  ReflectDefineProperty(SafeMapPrototype, "getOrInsertComputed", {
    __proto__: null,
    value: MapPrototype.getOrInsertComputed,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  ReflectDefineProperty(SafeMapPrototype, "size", {
    __proto__: null,
    ...ReflectGetOwnPropertyDescriptor(MapPrototype, "size"),
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(MapPrototype, "values");
  const SafeMapValues = createSafeIterator(MapPrototypeValues, MapIteratorPrototypeNext);
  const safeMapValues = { __proto__: null, value: undefined, writable: true, enumerable: false, configurable: true };
  safeMapValues.value = function () {
    return new SafeMapValues(this);
  };
  ReflectDefineProperty(SafeMapPrototype, "values", safeMapValues);
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(MapPrototype, SymbolIterator);
  const SafeMapSymbolIterator = createSafeIterator(MapPrototype[SymbolIterator], MapIteratorPrototypeNext);
  const safeMapSymbolIterator = {
    __proto__: null,
    value: undefined,
    writable: true,
    enumerable: false,
    configurable: true,
  };
  safeMapSymbolIterator.value = function () {
    return new SafeMapSymbolIterator(this);
  };
  ReflectDefineProperty(SafeMapPrototype, SymbolIterator, safeMapSymbolIterator);
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(MapPrototype, SymbolToStringTag);
  ReflectDefineProperty(SafeMapPrototype, SymbolToStringTag, {
    __proto__: null,
    value: MapPrototype[SymbolToStringTag],
    writable: false,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectOwnKeys(Map);
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(Map, "groupBy");
  ReflectDefineProperty(SafeMap, "groupBy", {
    __proto__: null,
    value: Map.groupBy,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  ReflectDefineProperty(SafeMap, SymbolSpecies, {
    __proto__: null,
    ...ReflectGetOwnPropertyDescriptor(Map, SymbolSpecies),
  });
  defineOwnPropertiesLeftOut(SafeMapPrototype, MapPrototype, makersOfSafeIteratorsOfMap);
  defineOwnPropertiesLeftOut(SafeMap, Map, undefined);
  sealClass(SafeMap);
}

const SetPrototype = Set.prototype;

class SafeSet extends Set {
  constructor(i) {
    super(i);
  }
}
if (
  CAN_REPLACE_BUILT_INS &&
  !(
    ownsEach(SetPrototype, [
      "add",
      "clear",
      "delete",
      "entries",
      "forEach",
      "has",
      "keys",
      "size",
      "values",
      "union",
      "intersection",
      "difference",
      "symmetricDifference",
      "isSubsetOf",
      "isSupersetOf",
      "isDisjointFrom",
      SymbolIterator,
      SymbolToStringTag,
    ]) && ownsEach(Set, [SymbolSpecies])
  )
) {
  makeSafeOfAnyClass(Set, SafeSet);
} else {
  const SetPrototypeEntries = SetPrototype.entries;
  const SetPrototypeValues = SetPrototype.values;
  const SetIteratorPrototypeNext = SetPrototypeEntries.$call(new Set()).next;
  const SafeSetPrototype = SafeSet.prototype;
  const makersOfSafeIteratorsOfSet = makeSafe(SetPrototype, SafeSetPrototype, new Set(), SetIteratorPrototypeNext);
  if (CAN_REPLACE_BUILT_INS) ReflectOwnKeys(SetPrototype);
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "add");
  ReflectDefineProperty(SafeSetPrototype, "add", {
    __proto__: null,
    value: SetPrototype.add,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "clear");
  ReflectDefineProperty(SafeSetPrototype, "clear", {
    __proto__: null,
    value: SetPrototype.clear,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "delete");
  ReflectDefineProperty(SafeSetPrototype, "delete", {
    __proto__: null,
    value: SetPrototype.delete,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "entries");
  const SafeSetEntries = createSafeIterator(SetPrototypeEntries, SetIteratorPrototypeNext);
  const safeSetEntries = { __proto__: null, value: undefined, writable: true, enumerable: false, configurable: true };
  safeSetEntries.value = function () {
    return new SafeSetEntries(this);
  };
  ReflectDefineProperty(SafeSetPrototype, "entries", safeSetEntries);
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "forEach");
  ReflectDefineProperty(SafeSetPrototype, "forEach", {
    __proto__: null,
    value: SetPrototype.forEach,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "has");
  ReflectDefineProperty(SafeSetPrototype, "has", {
    __proto__: null,
    value: SetPrototype.has,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "keys");
  const SafeSetKeys = createSafeIterator(SetPrototype.keys, SetIteratorPrototypeNext);
  const safeSetKeys = { __proto__: null, value: undefined, writable: true, enumerable: false, configurable: true };
  safeSetKeys.value = function () {
    return new SafeSetKeys(this);
  };
  ReflectDefineProperty(SafeSetPrototype, "keys", safeSetKeys);
  ReflectDefineProperty(SafeSetPrototype, "size", {
    __proto__: null,
    ...ReflectGetOwnPropertyDescriptor(SetPrototype, "size"),
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "values");
  const SafeSetValues = createSafeIterator(SetPrototypeValues, SetIteratorPrototypeNext);
  const safeSetValues = { __proto__: null, value: undefined, writable: true, enumerable: false, configurable: true };
  safeSetValues.value = function () {
    return new SafeSetValues(this);
  };
  ReflectDefineProperty(SafeSetPrototype, "values", safeSetValues);
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "union");
  ReflectDefineProperty(SafeSetPrototype, "union", {
    __proto__: null,
    value: SetPrototype.union,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "intersection");
  ReflectDefineProperty(SafeSetPrototype, "intersection", {
    __proto__: null,
    value: SetPrototype.intersection,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "difference");
  ReflectDefineProperty(SafeSetPrototype, "difference", {
    __proto__: null,
    value: SetPrototype.difference,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "symmetricDifference");
  ReflectDefineProperty(SafeSetPrototype, "symmetricDifference", {
    __proto__: null,
    value: SetPrototype.symmetricDifference,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "isSubsetOf");
  ReflectDefineProperty(SafeSetPrototype, "isSubsetOf", {
    __proto__: null,
    value: SetPrototype.isSubsetOf,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "isSupersetOf");
  ReflectDefineProperty(SafeSetPrototype, "isSupersetOf", {
    __proto__: null,
    value: SetPrototype.isSupersetOf,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, "isDisjointFrom");
  ReflectDefineProperty(SafeSetPrototype, "isDisjointFrom", {
    __proto__: null,
    value: SetPrototype.isDisjointFrom,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, SymbolIterator);
  const SafeSetSymbolIterator = createSafeIterator(SetPrototype[SymbolIterator], SetIteratorPrototypeNext);
  const safeSetSymbolIterator = {
    __proto__: null,
    value: undefined,
    writable: true,
    enumerable: false,
    configurable: true,
  };
  safeSetSymbolIterator.value = function () {
    return new SafeSetSymbolIterator(this);
  };
  ReflectDefineProperty(SafeSetPrototype, SymbolIterator, safeSetSymbolIterator);
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(SetPrototype, SymbolToStringTag);
  ReflectDefineProperty(SafeSetPrototype, SymbolToStringTag, {
    __proto__: null,
    value: SetPrototype[SymbolToStringTag],
    writable: false,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectOwnKeys(Set);
  ReflectDefineProperty(SafeSet, SymbolSpecies, {
    __proto__: null,
    ...ReflectGetOwnPropertyDescriptor(Set, SymbolSpecies),
  });
  defineOwnPropertiesLeftOut(SafeSetPrototype, SetPrototype, makersOfSafeIteratorsOfSet);
  defineOwnPropertiesLeftOut(SafeSet, Set, undefined);
  sealClass(SafeSet);
}

const WeakMapPrototype = WeakMap.prototype;

class SafeWeakMap extends WeakMap {
  constructor(i) {
    super(i);
  }
}
if (
  CAN_REPLACE_BUILT_INS &&
  !ownsEach(WeakMapPrototype, ["delete", "get", "has", "set", "getOrInsert", "getOrInsertComputed", SymbolToStringTag])
) {
  makeSafeOfAnyClass(WeakMap, SafeWeakMap);
} else {
  const SafeWeakMapPrototype = SafeWeakMap.prototype;
  if (CAN_REPLACE_BUILT_INS) ReflectOwnKeys(WeakMapPrototype);
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(WeakMapPrototype, "delete");
  ReflectDefineProperty(SafeWeakMapPrototype, "delete", {
    __proto__: null,
    value: WeakMapPrototype.delete,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(WeakMapPrototype, "get");
  ReflectDefineProperty(SafeWeakMapPrototype, "get", {
    __proto__: null,
    value: WeakMapPrototype.get,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(WeakMapPrototype, "has");
  ReflectDefineProperty(SafeWeakMapPrototype, "has", {
    __proto__: null,
    value: WeakMapPrototype.has,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(WeakMapPrototype, "set");
  ReflectDefineProperty(SafeWeakMapPrototype, "set", {
    __proto__: null,
    value: WeakMapPrototype.set,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(WeakMapPrototype, "getOrInsert");
  ReflectDefineProperty(SafeWeakMapPrototype, "getOrInsert", {
    __proto__: null,
    value: WeakMapPrototype.getOrInsert,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(WeakMapPrototype, "getOrInsertComputed");
  ReflectDefineProperty(SafeWeakMapPrototype, "getOrInsertComputed", {
    __proto__: null,
    value: WeakMapPrototype.getOrInsertComputed,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectGetOwnPropertyDescriptor(WeakMapPrototype, SymbolToStringTag);
  ReflectDefineProperty(SafeWeakMapPrototype, SymbolToStringTag, {
    __proto__: null,
    value: WeakMapPrototype[SymbolToStringTag],
    writable: false,
    enumerable: false,
    configurable: true,
  });
  if (CAN_REPLACE_BUILT_INS) ReflectOwnKeys(WeakMap);
  defineOwnPropertiesLeftOut(SafeWeakMapPrototype, WeakMapPrototype, undefined);
  defineOwnPropertiesLeftOut(SafeWeakMap, WeakMap, undefined);
  sealClass(SafeWeakMap);
}

const PromisePrototypeThen = $Promise.prototype.$then;
const PromiseResolve = Promise.$resolve.bind(Promise);
// Shared scheduler for SafePromiseAllReturnVoid/ReturnArrayLike: `returnVal` is null for the void variant (no result bookkeeping, resolves with nothing).
const safePromiseAllCollect = (promises, mapFn, returnVal) =>
  new Promise((resolve, reject) => {
    const { length } = promises;

    if (length === 0) resolve(returnVal ?? undefined);

    let pendingPromises = length;
    for (let i = 0; i < length; i++) {
      const promise = mapFn != null ? mapFn(promises[i], i) : promises[i];
      PromisePrototypeThen.$call(
        PromiseResolve(promise),
        result => {
          if (returnVal !== null) returnVal[i] = result;
          if (--pendingPromises === 0) resolve(returnVal ?? undefined);
        },
        reject,
      );
    }
  });
const SafePromiseAllReturnVoid = (promises, mapFn) => safePromiseAllCollect(promises, mapFn, null);
const SafePromiseAllReturnArrayLike = (promises, mapFn) => {
  const returnVal = Array(promises.length);
  ObjectSetPrototypeOf(returnVal, null);
  return safePromiseAllCollect(promises, mapFn, returnVal);
};

export default {
  SafeArrayIterator,
  // TODO: __lookupGetter__ is deprecated, but Object.getOwnPropertyDescriptor doesn't work on built-ins like Typed Arrays.
  MapPrototypeGetSize: FunctionPrototypeCall.bind(MapPrototype.__lookupGetter__("size")),
  SafeStringIterator,
  SafeMap,
  SafePromiseAllReturnArrayLike,
  SafePromiseAllReturnVoid,
  SafeSet,
  SafeWeakMap,
  SetPrototypeGetSize: FunctionPrototypeCall.bind(SetPrototype.__lookupGetter__("size")),
  TypedArrayPrototypeGetBuffer: FunctionPrototypeCall.bind(Uint8Array.prototype.__lookupGetter__("buffer")),
  TypedArrayPrototypeGetByteLength: FunctionPrototypeCall.bind(Uint8Array.prototype.__lookupGetter__("byteLength")),
  TypedArrayPrototypeGetByteOffset: FunctionPrototypeCall.bind(Uint8Array.prototype.__lookupGetter__("byteOffset")),
  TypedArrayPrototypeGetLength: FunctionPrototypeCall.bind(Uint8Array.prototype.__lookupGetter__("length")),
  TypedArrayPrototypeGetSymbolToStringTag: FunctionPrototypeCall.bind(
    Uint8Array.prototype.__lookupGetter__(SymbolToStringTag),
  ),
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
  uncurryThis,
};
