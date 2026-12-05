// Ported from Node.js v26.12.1 lib/internal/error_serdes.js. A chain of causes is a list here, not nested.
const {
  AggregateError,
  ArrayPrototypeForEach,
  ArrayPrototypePush,
  Error,
  EvalError,
  FunctionPrototypeCall,
  ObjectAssign,
  ObjectCreate,
  ObjectDefineProperty,
  ObjectGetOwnPropertyDescriptor,
  ObjectGetOwnPropertyNames,
  ObjectGetPrototypeOf,
  ObjectKeys,
  ObjectPrototypeToString,
  RangeError,
  ReferenceError,
  SafeSet,
  StringFromCharCode,
  SymbolFor,
  SymbolToStringTag,
  SyntaxError,
  TypeError,
  URIError,
} = require("internal/test_runner/primordials");

const customInspectSymbol = SymbolFor("nodejs.util.inspect.custom");

const kSerializedError = 0;
const kSerializedObject = 1;
const kInspectedError = 2;
const kInspectedSymbol = 3;
const kCustomInspectedObject = 4;
const kCircularReference = 5;

const kSymbolStringLength = "Symbol(".length;

const errors = {
  __proto__: null,
  AggregateError,
  Error,
  EvalError,
  RangeError,
  ReferenceError,
  SyntaxError,
  TypeError,
  URIError,
};
const errorConstructorNames = new SafeSet(ObjectKeys(errors));

function TryGetAllProperties(object, target) {
  const all = { __proto__: null };
  if (object === null) return all;
  ObjectAssign(all, TryGetAllProperties(ObjectGetPrototypeOf(object), target));
  const keys = ObjectGetOwnPropertyNames(object);
  ArrayPrototypeForEach(keys, key => {
    let descriptor;
    try {
      descriptor = ObjectGetOwnPropertyDescriptor(object, key);
    } catch {
      return;
    }
    const getter = descriptor.get;
    if (getter && key !== "__proto__") {
      try {
        descriptor.value = FunctionPrototypeCall(getter, target);
        delete descriptor.get;
        delete descriptor.set;
      } catch {
        // Continue regardless of error.
      }
    }
    if (
      key === "cause" ||
      ("value" in descriptor && typeof descriptor.value !== "function" && typeof descriptor.value !== "symbol")
    ) {
      all[key] = descriptor;
    }
  });
  return all;
}

function GetConstructors(object) {
  const constructors = [];

  for (let current = object; current !== null; current = ObjectGetPrototypeOf(current)) {
    const desc = ObjectGetOwnPropertyDescriptor(current, "constructor");
    if (desc?.value) {
      ObjectDefineProperty(constructors, constructors.length, {
        __proto__: null,
        value: desc.value,
        enumerable: true,
      });
    }
  }

  return constructors;
}

function GetName(object) {
  const desc = ObjectGetOwnPropertyDescriptor(object, "name");
  return desc?.value;
}

let internalUtilInspect;
function inspect(...args) {
  internalUtilInspect ??= require("internal/util/inspect");
  return internalUtilInspect.inspect(...args);
}

let serialize;
function serializeError(error) {
  serialize ??= require("internal/v8/serdes").serialize;
  const rememberSet = new SafeSet();
  const chain = [error];
  for (let i = 0; i < chain.length; i++) chain[i] = serializeWithoutCause(chain[i], rememberSet, chain);
  return serialize(chain);
}

function serializeWithoutCause(error, rememberSet, chain) {
  if (typeof error === "symbol") {
    return Buffer.from(StringFromCharCode(kInspectedSymbol) + inspect(error), "utf8");
  }

  try {
    if (typeof error === "object" && ObjectPrototypeToString(error) === "[object Error]") {
      if (rememberSet.has(error)) {
        return Buffer.from([kCircularReference]);
      }
      rememberSet.add(error);

      const constructors = GetConstructors(error);
      for (let i = 0; i < constructors.length; i++) {
        const name = GetName(constructors[i]);
        if (errorConstructorNames.has(name)) {
          const properties = TryGetAllProperties(error, error);
          const { cause } = properties;
          if (cause !== undefined) properties.cause = { ...cause, value: undefined };
          const serialized = serialize({ constructor: name, properties });
          if (cause !== undefined) ArrayPrototypePush(chain, cause.value);
          return Buffer.concat([Buffer.from([kSerializedError]), serialized]);
        }
      }
    }
  } catch {
    // Continue regardless of error.
  }
  try {
    if (error != null && customInspectSymbol in error) {
      return Buffer.from(StringFromCharCode(kCustomInspectedObject) + inspect(error), "utf8");
    }
  } catch {
    // Continue regardless of error.
  }
  try {
    const serialized = serialize(error);
    return Buffer.concat([Buffer.from([kSerializedObject]), serialized]);
  } catch {
    // Continue regardless of error.
  }
  return Buffer.from(StringFromCharCode(kInspectedError) + inspect(error), "utf8");
}

let deserialize;
function deserializeError(serialized) {
  deserialize ??= require("internal/v8/serdes").deserialize;
  const chain = deserialize(serialized);
  let error;
  for (let i = chain.length - 1; i >= 0; i--) error = deserializeWithCause(chain[i], error);
  return error;
}

function deserializeWithCause(error, cause) {
  switch (error[0]) {
    case kSerializedError: {
      const { constructor, properties } = deserialize(error.subarray(1));
      const ctor = errors[constructor];
      ObjectDefineProperty(properties, SymbolToStringTag, {
        __proto__: null,
        value: { __proto__: null, value: "Error", configurable: true },
        enumerable: true,
      });
      if (properties.cause !== undefined) properties.cause.value = cause;
      return ObjectCreate(ctor.prototype, properties);
    }
    case kSerializedObject:
      return deserialize(error.subarray(1));
    case kInspectedError:
      return error.toString("utf8", 1);
    case kInspectedSymbol: {
      return SymbolFor(error.toString("utf8", 1 + kSymbolStringLength, error.length - 1));
    }
    case kCustomInspectedObject:
      return {
        __proto__: null,
        [customInspectSymbol]: () => error.toString("utf8", 1),
      };
    case kCircularReference:
      return {
        __proto__: null,
        [customInspectSymbol]: () => "[Circular object]",
      };
  }
  require("node:assert").fail("This should not happen");
}

export default { serializeError, deserializeError };
