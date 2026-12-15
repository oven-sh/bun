// What V8 offers the REPL as `Runtime.evaluate({ throwOnSideEffect: true, timeout })`. JSC has no such
// mode, so the code is interpreted from its syntax tree, and given up on at the first step that is not
// known to leave everything that existed before the evaluation as it is.
const acorn = require("internal/repl/acorn");
const { SafeWeakMap, uncurryThis } = require("internal/primordials");
const { isProxy, isRegExp, isMap, isSet, isTypedArray, isAnyArrayBuffer } = require("node:util/types");
const { isDataView, isMapIterator, isNativeError, isPromise, isSetIterator } = require("node:util/types");
const { getOwnNonIndexProperties, sideEffectFreeGetters } = require("internal/repl/node-shims");

const readBinding = $newCppFunction("NodeVM.cpp", "jsFunctionReadBinding", 2);
const isStrictFunction = $newCppFunction("NodeVM.cpp", "jsFunctionIsStrictFunction", 1);

const { apply, construct, defineProperty, deleteProperty, getOwnPropertyDescriptor, getPrototypeOf } = Reflect;
const { ownKeys, set: reflectSet, setPrototypeOf } = Reflect;
const DateNow = Date.now;
const functionToString = uncurryThis(Function.prototype.toString);
const mapForEach = uncurryThis(Map.prototype.forEach);
const setForEach = uncurryThis(Set.prototype.forEach);
const isGlobalRegExp = uncurryThis(getOwnPropertyDescriptor(RegExp.prototype, "global").get);
const isStickyRegExp = uncurryThis(getOwnPropertyDescriptor(RegExp.prototype, "sticky").get);

// The first element of what `readBinding` answers.
const kBound = 0;
const kUninitialized = 1;
const kGlobalObject = 2;

const kGiveUp = Symbol("give up");
const kHole = Symbol("hole");
const kShortCircuit = Symbol("short circuit");
const kMaxInspectedProperties = 50_000;

// Kinds of native functions.
const kPure = 1;
const kAllocates = 2;
const kMutatesReceiver = 3;
const kGetter = 4;
const kSetter = 5;
const kCall = 6;
const kApply = 7;

const typedArrays =
  "Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array Float16Array Float32Array Float64Array BigInt64Array BigUint64Array";
const errors = "Error AggregateError EvalError RangeError ReferenceError SyntaxError TypeError URIError";
const constructors = `Array ArrayBuffer DataView Date Map RegExp Set WeakMap WeakSet ${errors} ${typedArrays}`;
const pureGlobals =
  "BigInt Boolean Number Object String Symbol decodeURI decodeURIComponent encodeURI encodeURIComponent escape isFinite isNaN parseFloat parseInt unescape";
const arrayReadMethods =
  "at every find findIndex findLast findLastIndex forEach includes indexOf join lastIndexOf reduce reduceRight some toLocaleString toString";
const arrayCopyMethods = "entries filter keys map slice toReversed toSorted values with";

// holder -> [pure, allocating, mutating the receiver]. `*` stands for every function of the holder.
const natives = {
  __proto__: null,
  "Array": ["isArray", "from of"],
  "Array.prototype": [
    arrayReadMethods,
    `${arrayCopyMethods} concat flat flatMap toSpliced`,
    "copyWithin fill pop push reverse shift sort splice unshift",
  ],
  "ArrayBuffer": ["isView"],
  "ArrayBuffer.prototype": ["", "slice"],
  "BigInt": ["*"],
  "BigInt.prototype": ["*"],
  "Boolean.prototype": ["*"],
  "DataView.prototype": [
    "getBigInt64 getBigUint64 getFloat16 getFloat32 getFloat64 getInt16 getInt32 getInt8 getUint16 getUint32 getUint8",
  ],
  "Date": ["*"],
  "Date.prototype": [
    "*",
    "",
    "setDate setFullYear setHours setMilliseconds setMinutes setMonth setSeconds setTime setUTCDate setUTCFullYear setUTCHours setUTCMilliseconds setUTCMinutes setUTCMonth setUTCSeconds setYear",
  ],
  "Error": ["isError"],
  "Error.prototype": ["toString"],
  "Function.prototype": ["toString @@hasInstance"],
  "JSON": ["stringify isRawJSON", "parse"],
  "Map": ["", "groupBy"],
  "Map.prototype": ["forEach get has", "entries keys values", "clear delete set"],
  "Math": ["*"],
  "Number": ["*"],
  "Number.prototype": ["*"],
  "Object": [
    "getPrototypeOf hasOwn is isExtensible isFrozen isSealed",
    "create entries fromEntries getOwnPropertyDescriptor getOwnPropertyDescriptors getOwnPropertyNames getOwnPropertySymbols groupBy keys values",
  ],
  "Object.prototype": ["hasOwnProperty isPrototypeOf propertyIsEnumerable toLocaleString toString valueOf"],
  "Reflect": ["get getPrototypeOf has isExtensible", "getOwnPropertyDescriptor ownKeys"],
  "RegExp": ["escape"],
  "RegExp.prototype": ["test toString @@replace @@search", "exec @@match @@matchAll @@split"],
  "Set": [],
  "Set.prototype": [
    "forEach has isDisjointFrom isSubsetOf isSupersetOf",
    "difference entries intersection symmetricDifference union values",
    "add clear delete",
  ],
  "String": ["*"],
  "String.prototype": ["*", "match matchAll split @@iterator"],
  "Symbol": ["keyFor"],
  "Symbol.prototype": ["*"],
  "WeakMap.prototype": ["get has", "", "delete set"],
  "WeakSet.prototype": ["has", "", "add delete"],
  "%TypedArray%": ["", "from of"],
  "%TypedArray%.prototype": [arrayReadMethods, `${arrayCopyMethods}`, "copyWithin fill reverse set sort"],
  "%Iterator%": [
    "@@iterator @@dispose",
    "",
    "drop every filter find flatMap forEach includes join map reduce some take toArray",
  ],
  "%ArrayIterator%": ["", "", "next"],
  "%MapIterator%": ["", "", "next"],
  "%SetIterator%": ["", "", "next"],
  "%StringIterator%": ["", "", "next"],
  "%RegExpStringIterator%": ["", "", "next"],
};

// The natives that call a function they are handed as an argument.
const callers = new Set(
  "every filter find findIndex findLast findLastIndex flatMap forEach from groupBy map parse reduce reduceRight replace replaceAll some sort stringify toSorted [Symbol.replace]".split(
    " ",
  ),
);

// The string-keyed methods that the natives above look up on what they are handed.
const protocolMethods = new Set(
  "add exec get has join keys next return set then throw toISOString toJSON toLocaleString toString valueOf".split(" "),
);

// What `util.inspect` reads of functions, errors, regular expressions, collections and buffers.
const inspectedPrimitives =
  "name message stack length size byteLength byteOffset source flags dotAll global hasIndices ignoreCase multiline sticky unicode unicodeSets".split(
    " ",
  );
const inspectedObjects = "cause errors error suppressed buffer".split(" ");
// The values of `Symbol.toStringTag` that do not make it read more.
const inspectedTags =
  /^(?:(?:Weak)?(?:Map|Set)|(?:Shared)?ArrayBuffer|DataView|(?:Async)?(?:Generator)?(?:Function)?|Atomics|BigInt|Intl|JSON|Math|Module|Promise|Reflect|Symbol|WeakRef|global|process)$/;
const customInspect = Symbol.for("nodejs.util.inspect.custom");
const kInspectedLevels = 2;
const kInspectedElements = 100;

const nativeKinds = new SafeWeakMap();
const namespaces = new SafeWeakMap();
const realms = new SafeWeakMap();

function ownValue(object, key) {
  return getOwnPropertyDescriptor(object, key)?.value;
}

function isObject(value) {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

function registerNative(fn, name, kind) {
  if (typeof fn !== "function" || isProxy(fn) || isUserFunction(fn) || ownValue(fn, "name") !== name) return;
  nativeKinds.set(fn, kind);
}

/** What is a plain property in Node.js. No program can spell the names that its source has. */
function isLazyExport(fn) {
  return /^get \w+\(\) \{\s*return \(@getInternalField\(@\w+, \d+\) \|\| @\w+\(\d+\)\)\.\w+;\s*\}$/.test(
    functionToString(fn),
  );
}

function isUserFunction(fn) {
  return isStrictFunction(fn) !== undefined;
}

/** The engine calls `prepareStackTrace` for the errors that it creates. */
function hasStackFormatter(constructor) {
  const { get, value } = getOwnPropertyDescriptor(constructor, "prepareStackTrace") ?? { __proto__: null };
  if (!isObject(value)) return get !== undefined;
  return isProxy(value) || isUserFunction(value) || ownValue(value, "name") !== "ErrorPrepareStackTrace";
}

function registerAll(holder, names, kind) {
  if (!names) return;
  const keys = names === "*" ? ownKeys(holder) : names.split(" ");
  for (let i = 0; i < keys.length; i++) {
    let key = keys[i];
    if (key === "constructor" || key === "prototype") continue;
    if (typeof key === "string" && key.startsWith("@@")) key = Symbol[key.slice(2)];
    registerNative(ownValue(holder, key), typeof key === "symbol" ? `[${key.description}]` : key, kind);
  }
}

function registerAccessors(holder, realm) {
  const keys = ownKeys(holder);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const { get, set } = getOwnPropertyDescriptor(holder, key);
    // JSC makes some of these functions on demand, and only answers the same one while it is alive.
    if (get || set) $arrayPush(realm.accessors, [get, set]);
    if (get && !isProxy(get) && !isUserFunction(get)) nativeKinds.set(get, kGetter);
    if (set && !isProxy(set) && !isUserFunction(set)) nativeKinds.set(set, kSetter);
  }
}

/** Has to see a realm before the code typed into the REPL can swap one native function for another. */
function getRealm(global) {
  let realm = realms.get(global);
  if (realm !== undefined) return realm;

  realm = { __proto__: null, global, intrinsics: [], accessors: [] };
  const names = `${constructors} ${pureGlobals} Function JSON Math Reflect`.split(" ");
  for (let i = 0; i < names.length; i++) realm[names[i]] = ownValue(global, names[i]);
  const getIteratorPrototype = (holder, method, ...args) =>
    getPrototypeOf(apply(realm[holder].prototype[method], args[0], [args[1]]));
  realm["%TypedArray%"] = getPrototypeOf(realm.Int8Array);
  realm["%ArrayIterator%"] = getIteratorPrototype("Array", "values", []);
  realm["%MapIterator%"] = getIteratorPrototype("Map", "values", new Map());
  realm["%SetIterator%"] = getIteratorPrototype("Set", "values", new Set());
  realm["%StringIterator%"] = getIteratorPrototype("String", Symbol.iterator, "");
  realm["%RegExpStringIterator%"] = getIteratorPrototype("String", "matchAll", "", new realm.RegExp("", "g"));
  realm["%Iterator%"] = getPrototypeOf(realm["%ArrayIterator%"]);

  registerAll(global, pureGlobals, kPure);
  registerAll(global, constructors, kAllocates);
  for (const path in natives) {
    const isPrototype = path.endsWith(".prototype");
    const holder = isPrototype ? realm[path.slice(0, -".prototype".length)].prototype : realm[path];
    registerAll(holder, natives[path][0], kPure);
    registerAll(holder, natives[path][1], kAllocates);
    registerAll(holder, natives[path][2], kMutatesReceiver);
    registerAccessors(holder, realm);
    if (isPrototype || path.endsWith("Iterator%")) $arrayPush(realm.intrinsics, holder);
    else namespaces.set(holder, true);
  }
  nativeKinds.delete(realm.Math.random);
  registerAll(realm.Function.prototype, "call", kCall);
  registerAll(realm.Function.prototype, "apply", kApply);

  realms.set(global, realm);
  return realm;
}

// A native may swallow what a callback throws.
let gaveUp = false;
function giveUp() {
  gaveUp = true;
  throw kGiveUp;
}

// How V8 names the callee in "x is not a function".
/** @returns {any} */
function printCallee(node) {
  switch (node.type) {
    case "Identifier":
      return node.name;
    case "ThisExpression":
      return "this";
    case "Literal":
      return typeof node.value === "string" ? `"${node.value}"` : node.raw;
    case "CallExpression":
      return `${printCallee(node.callee)}(...)`;
    case "MemberExpression": {
      const { object, property, optional } = node;
      if (!node.computed) return `${printCallee(object)}${optional ? "?." : "."}${property.name}`;
      const { value } = property;
      if (typeof value === "string") return `${printCallee(object)}${optional ? "?." : "."}${value}`;
      return `${printCallee(object)}${optional ? "?." : ""}[${printCallee(property)}]`;
    }
    default:
      return "(intermediate value)";
  }
}

function isAnonymousFunction(node) {
  return node.type === "ArrowFunctionExpression" || (node.type === "FunctionExpression" && node.id === null);
}

function hasUseStrict(body) {
  if (body.type !== "BlockStatement" && body.type !== "Program") return false;
  for (let i = 0; i < body.body.length && body.body[i].directive !== undefined; i++) {
    if (body.body[i].directive === "use strict") return true;
  }
  return false;
}

function parseFunction(fn) {
  const source = functionToString(fn);
  const options = { __proto__: null, ecmaVersion: "latest" };
  try {
    return acorn.parse(`(${source}\n)`, options).body[0].expression;
  } catch {}
  try {
    return acorn.parse(`({${source}\n})`, options).body[0].expression.properties[0].value;
  } catch {}
  giveUp();
}

class Scope {
  bindings = new Map();
  constants = new Set();
  constructor(parent, frame) {
    this.parent = parent;
    // { owner, strict, thisValue, variables }: `owner` is what `readBinding` finds the outer bindings from.
    this.frame = frame;
  }
  find(name) {
    for (let scope = this; scope !== undefined; scope = scope.parent) {
      if (scope.bindings.$has(name)) return scope;
    }
  }
}

class Completion {
  constructor(type, value) {
    this.type = type;
    this.value = value;
  }
}

class Evaluation {
  #realm;
  #deadline;
  #steps = 0;
  #budget = kMaxInspectedProperties;
  #allocated = new Set();
  #interpreted = new Map();
  #handedToNatives = new Set();
  #nativeDepth = 0;
  #parsed = new Map();
  #inertSharedObjects = new Map();
  #checkedIntrinsics = false;
  #value;

  constructor(global, timeout) {
    this.#realm = getRealm(global);
    this.#deadline = DateNow() + timeout;
  }

  run(program, context) {
    const frame = {
      owner: context,
      strict: hasUseStrict(program),
      thisValue: this.#realm.global,
      variables: undefined,
    };
    const scope = new Scope(undefined, frame);
    for (let i = 0; i < program.body.length; i++) {
      if (program.body[i].type === "VariableDeclaration") giveUp();
    }
    this.#statements(program.body, scope);
    return this.#value;
  }

  #throw(type, message) {
    throw this.#allocate(new this.#realm[type](message));
  }

  #allocate(value) {
    if (isObject(value)) this.#allocated.$add(value);
    return value;
  }

  #array(values) {
    const array = this.#allocate(new this.#realm.Array());
    for (let i = 0; i < values.length; i++) {
      if (values[i] === kHole) array.length++;
      else this.#define(array, i, values[i]);
    }
    return array;
  }

  #define(object, key, value) {
    defineProperty(object, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
  }

  #tick() {
    if ((++this.#steps & 255) === 0 && DateNow() > this.#deadline) giveUp();
  }

  // ── What natives may be handed ──────────────────────────────────────────

  /** Gives up unless a native can read `value`, and all that it leads to, without running unknown code. */
  #requireInert(value, seen = new Set()) {
    if (!this.#checkedIntrinsics) {
      this.#checkedIntrinsics = true;
      const realms = [this.#realm, getRealm(globalThis)];
      for (let i = 0; i < realms.length; i++) {
        const { intrinsics } = realms[i];
        for (let j = 0; j < intrinsics.length; j++) this.#requireInertProperties(intrinsics[j], seen, true);
      }
    }
    if (!isObject(value) || seen.$has(value)) return;
    seen.$add(value);
    if (isProxy(value)) giveUp();

    const isAllocated = this.#allocated.$has(value);
    if (!isAllocated && isRegExp(value) && (isGlobalRegExp(value) || isStickyRegExp(value))) giveUp();
    const hasSpecies = $isJSArray(value) || isRegExp(value) || isTypedArray(value) || isAnyArrayBuffer(value);
    if (hasSpecies) {
      const constructor = this.#get(value, "constructor");
      if (constructor !== undefined && nativeKinds.get(constructor) !== kAllocates) giveUp();
      this.#requireInert(constructor, seen);
    }
    if (isMap(value)) {
      mapForEach(value, (entry, key) => {
        this.#spend(1);
        this.#requireInert(key, seen);
        this.#requireInert(entry, seen);
      });
    } else if (isSet(value)) {
      setForEach(value, entry => {
        this.#spend(1);
        this.#requireInert(entry, seen);
      });
    }
    for (let holder = value; holder !== null; holder = getPrototypeOf(holder)) {
      if (isProxy(holder)) giveUp();
      const isIterator = this.#requireInertProperties(holder, seen, !this.#allocated.$has(holder));
      if (isIterator && holder !== value && !isAllocated) giveUp();
    }
  }

  /** Gives up unless `util.inspect(value, { depth: 1 })` runs no code of the program. */
  requireInspectable(value, level = 0, seen = new Map()) {
    if (!isObject(value) || seen.$get(value) <= level) return;
    seen.$set(value, level);
    if (level === 0) this.#requireInert(undefined);
    if (isMapIterator(value) || isSetIterator(value)) giveUp();

    let isError = isNativeError(value);
    let root;
    for (let holder = value; holder !== null; holder = getPrototypeOf(holder)) {
      if (isProxy(holder)) giveUp();
      isError ||= holder === Error.prototype;
      root = holder;
    }
    // The global object of another context answers from the object that the context was made of.
    const valueOf = root === value ? undefined : ownValue(root, "valueOf");
    if (typeof valueOf === "function" && nativeKinds.get(valueOf) !== kPure) giveUp();
    for (let holder = value; holder !== null; holder = getPrototypeOf(holder)) {
      const constructor = ownValue(holder, "constructor");
      if (!isObject(constructor)) continue;
      this.#requireInspectableConstructor(constructor);
      if (isError && hasStackFormatter(constructor)) giveUp();
    }
    this.#requireInspectableConstructor(Error);
    this.#inspected(value, "constructor");
    if (typeof value === "function" && isObject(this.#inspected(getPrototypeOf(value), "name"))) giveUp();

    if (this.#describe(value, customInspect) !== undefined) giveUp();
    const tag = this.#inspected(value, Symbol.toStringTag);
    if (typeof tag === "string" && !inspectedTags.test(tag)) giveUp();
    const isCollection = isMap(value) || isSet(value);
    if (isCollection && nativeKinds.get(this.#inspected(value, Symbol.iterator)) !== kAllocates) giveUp();
    if (
      typeof value === "function" ||
      isError ||
      isCollection ||
      isRegExp(value) ||
      isTypedArray(value) ||
      isAnyArrayBuffer(value) ||
      isDataView(value)
    ) {
      for (let i = 0; i < inspectedPrimitives.length; i++) {
        if (isObject(this.#inspected(value, inspectedPrimitives[i]))) giveUp();
      }
      for (let i = 0; i < inspectedObjects.length; i++) {
        this.requireInspectable(this.#inspected(value, inspectedObjects[i]), level, seen);
      }
    }
    if (isRegExp(value) && nativeKinds.get(this.#inspected(value, Symbol.match)) !== kAllocates) giveUp();
    if (level === kInspectedLevels) return;

    const next = entry => {
      this.#spend(1);
      this.requireInspectable(entry, level + 1, seen);
    };
    if (isMap(value)) mapForEach(value, (entry, key) => (next(key), next(entry)));
    else if (isSet(value)) setForEach(value, next);
    else if (isPromise(value)) next($peekPromiseSettledValue(value));
    const isArray = $isJSArray(value);
    const keys = isArray || isTypedArray(value) ? getOwnNonIndexProperties(value, 0) : ownKeys(value);
    for (let i = 0; i < keys.length; i++) {
      const { value: entry, enumerable } = getOwnPropertyDescriptor(value, keys[i]);
      if (enumerable) next(entry);
    }
    if (!isArray) return;
    for (let i = 0, shown = 0; i < value.length && shown < kInspectedElements; i++) {
      const element = getOwnPropertyDescriptor(value, i);
      if (element !== undefined) shown++;
      next(element?.value);
    }
  }

  #requireInspectableConstructor(constructor) {
    if (isProxy(constructor) || isObject(this.#inspected(constructor, "name"))) giveUp();
    this.#inspected(constructor, "prototype");
    if (typeof constructor !== "function") return;
    if (nativeKinds.get(this.#inspected(constructor, Symbol.hasInstance)) !== kPure) giveUp();
    if (
      !isUserFunction(constructor) &&
      ownValue(ownValue(constructor, "prototype") ?? {}, "constructor") !== constructor
    ) {
      giveUp();
    }
  }

  /** Data is not read from a getter, which may throw for a prototype. */
  #inspected(object, key) {
    const descriptor = this.#describe(object, key);
    if (descriptor?.get === undefined) return descriptor?.value;
    if (nativeKinds.get(descriptor.get) !== kGetter) giveUp();
  }

  #spend(amount) {
    if ((this.#budget -= amount) < 0) giveUp();
  }

  /** Answers whether `holder` has a native `next`. What this evaluation did not allocate does not change. */
  #requireInertProperties(holder, seen, isShared) {
    if (isShared && this.#inertSharedObjects.$has(holder)) return this.#inertSharedObjects.$get(holder);
    if ($isJSArray(holder)) this.#spend(holder.length);
    const keys = isTypedArray(holder) ? getOwnNonIndexProperties(holder, 0) : ownKeys(holder);
    this.#spend(keys.length);
    const hasNativeNext = nativeKinds.get(ownValue(holder, "next")) === kMutatesReceiver;
    if (isShared) this.#inertSharedObjects.$set(holder, hasNativeNext);
    const isFunction = typeof holder === "function";
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (isFunction && (key === "prototype" || key === "caller" || key === "arguments")) continue;
      const { value, get, set } = getOwnPropertyDescriptor(holder, key);
      if (get && nativeKinds.get(get) !== kGetter && !this.#interpreted.$has(get)) giveUp();
      if (set && nativeKinds.get(set) !== kSetter && !this.#interpreted.$has(set)) giveUp();
      if (typeof value !== "function") {
        if (key === "length" && value > this.#budget) giveUp();
        this.#requireInert(value, seen);
      } else if (typeof key === "symbol" || protocolMethods.$has(key)) {
        const kind = nativeKinds.get(value);
        const isOwnMethod = kind === kMutatesReceiver && ownValue(value, "name") === key;
        if (kind !== kPure && kind !== kAllocates && !isOwnMethod && !this.#interpreted.$has(value)) giveUp();
      } else if (!isFunction && key !== "constructor" && isUserFunction(value)) {
        this.#requireInert(value, seen);
      }
    }
    return hasNativeNext;
  }

  #requireCoercible(value) {
    if (isObject(value)) this.#requireInert(value);
    return value;
  }

  #propertyKey(value) {
    if (typeof value === "string" || typeof value === "symbol") return value;
    return ownKeys({ [this.#requireCoercible(value)]: 0 })[0];
  }

  #iterate(value, node) {
    if (value == null || typeof this.#get(value, Symbol.iterator) !== "function") {
      this.#throw("TypeError", `${printCallee(node)} is not iterable`);
    }
    this.#requireInert(value);
    const values = [];
    for (const element of value) {
      this.#spend(1);
      $arrayPush(values, element);
    }
    return values;
  }

  // ── Properties ──────────────────────────────────────────────────────────

  #toObject(value) {
    return isObject(value) ? value : this.#allocate(this.#realm.Object(value));
  }

  #describe(object, key) {
    for (let holder = object; holder !== null; holder = getPrototypeOf(holder)) {
      if (isProxy(holder)) giveUp();
      const descriptor = getOwnPropertyDescriptor(holder, key);
      if (descriptor !== undefined) return descriptor;
    }
  }

  /** @returns {any} */
  #read(descriptor, receiver) {
    return descriptor?.get ? this.#call(descriptor.get, receiver, []) : descriptor?.value;
  }

  #get(value, key) {
    if (value == null) this.#throw("TypeError", `Cannot read properties of ${value} (reading '${String(key)}')`);
    return this.#read(this.#describe(this.#toObject(value), key), value);
  }

  #set(object, key, value) {
    if (object == null) this.#throw("TypeError", `Cannot set properties of ${object} (setting '${String(key)}')`);
    if (!this.#allocated.$has(object)) giveUp();
    const descriptor = this.#describe(object, key);
    if (descriptor?.get || descriptor?.set) giveUp();
    if (key === "length" || isTypedArray(object) || this.#nativeDepth > 0) this.#requireCoercible(value);
    if (!reflectSet(object, key, value)) giveUp();
  }

  #copyProperties(target, source, excluded) {
    if (source == null) return;
    const object = this.#toObject(source);
    if (isProxy(object)) giveUp();
    if (typeof ownValue(object, "length") === "number") this.#spend(object.length);
    const keys = ownKeys(object);
    for (let i = 0; i < keys.length; i++) {
      const descriptor = getOwnPropertyDescriptor(object, keys[i]);
      if (!descriptor?.enumerable || excluded?.$has(keys[i])) continue;
      this.#define(target, keys[i], this.#read(descriptor, source));
    }
  }

  // ── Bindings ────────────────────────────────────────────────────────────

  #lookUp(name, scope, isTypeof) {
    const local = scope.find(name);
    let value;
    if (local !== undefined) {
      value = local.bindings.$get(name);
    } else {
      if (name === "arguments" && scope.frame.variables !== undefined) giveUp();
      const binding = readBinding(scope.frame.owner, name);
      switch (binding[0]) {
        case kBound:
          return binding[1];
        case kUninitialized:
          value = kHole;
          break;
        case kGlobalObject: {
          const descriptor = this.#describe(binding[1], name);
          if (descriptor === undefined && !isTypeof) this.#throw("ReferenceError", `${name} is not defined`);
          return this.#read(descriptor, binding[1]);
        }
        default:
          giveUp();
      }
    }
    if (value === kHole) this.#throw("ReferenceError", `Cannot access '${name}' before initialization`);
    return value;
  }

  #assign(name, value, scope) {
    const local = scope.find(name);
    if (local === undefined) giveUp();
    if (local.bindings.$get(name) === kHole) {
      this.#throw("ReferenceError", `Cannot access '${name}' before initialization`);
    }
    if (local.constants.$has(name)) this.#throw("TypeError", "Assignment to constant variable.");
    local.bindings.$set(name, value);
  }

  /** `kind` is that of a declaration, or undefined for an assignment. @returns {any} */
  #bind(pattern, value, scope, kind) {
    switch (pattern.type) {
      case "Identifier":
        if (kind === undefined || kind === "var") return this.#assign(pattern.name, value, scope);
        scope.bindings.$set(pattern.name, value);
        if (kind === "const") scope.constants.$add(pattern.name);
        return;
      case "MemberExpression":
        return this.#set(this.#evaluate(pattern.object, scope), this.#memberKey(pattern, scope), value);
      case "AssignmentPattern":
        if (value === undefined) value = this.#named(pattern.right, scope, pattern.left.name);
        return this.#bind(pattern.left, value, scope, kind);
      case "ArrayPattern":
        return this.#bindElements(pattern.elements, this.#iterate(value, pattern), scope, kind);
      case "ObjectPattern": {
        if (value == null) this.#throw("TypeError", `Cannot destructure '${value}' as it is ${value}.`);
        const used = new Set();
        for (let i = 0; i < pattern.properties.length; i++) {
          const property = pattern.properties[i];
          if (property.type === "RestElement") {
            const rest = this.#allocate(new this.#realm.Object());
            this.#copyProperties(rest, value, used);
            this.#bind(property.argument, rest, scope, kind);
            continue;
          }
          const key = this.#literalKey(property, scope);
          used.$add(key);
          this.#bind(property.value, this.#get(value, key), scope, kind);
        }
        return;
      }
      default:
        giveUp();
    }
  }

  #bindElements(patterns, values, scope, kind) {
    for (let i = 0; i < patterns.length; i++) {
      const pattern = patterns[i];
      if (pattern === null) continue;
      if (pattern.type !== "RestElement") {
        this.#bind(pattern, i < values.length ? values[i] : undefined, scope, kind);
        continue;
      }
      const rest = [];
      for (let j = i; j < values.length; j++) $arrayPush(rest, values[j]);
      this.#bind(pattern.argument, this.#array(rest), scope, kind);
    }
  }

  /** @returns {void} */
  #declare(pattern, scope, initial) {
    if (pattern === null) return;
    switch (pattern.type) {
      case "Identifier": {
        const { bindings } = scope;
        const { name } = pattern;
        if (initial === kHole || !bindings.$has(name)) bindings.$set(name, initial);
        return;
      }
      case "AssignmentPattern":
        return this.#declare(pattern.left, scope, initial);
      case "RestElement":
        return this.#declare(pattern.argument, scope, initial);
      case "Property":
        return this.#declare(pattern.value, scope, initial);
      default: {
        const parts = pattern.elements ?? pattern.properties;
        for (let i = 0; i < parts.length; i++) this.#declare(parts[i], scope, initial);
      }
    }
  }

  #hoistVariables(node, scope) {
    if (node === null || typeof node !== "object") return;
    if ($isJSArray(node)) {
      for (let i = 0; i < node.length; i++) this.#hoistVariables(node[i], scope);
    } else if (node.type === "VariableDeclaration") {
      if (node.kind !== "var") return;
      for (let i = 0; i < node.declarations.length; i++) this.#declare(node.declarations[i].id, scope, undefined);
    } else if (node.type?.endsWith("Statement") || node.type === "CatchClause") {
      for (const key in node) this.#hoistVariables(node[key], scope);
    }
  }

  // ── Functions ───────────────────────────────────────────────────────────

  #closure(node, scope, name) {
    if (node.async || node.generator) giveUp();
    const evaluation = this;
    function closure(...args) {
      return evaluation.#handToNative(evaluation.#invoke(node, scope, scope.frame, this, args));
    }
    let length = 0;
    while (length < node.params.length && !/^(?:Rest|Assignment)/.test(node.params[length].type)) length++;
    defineProperty(closure, "name", { __proto__: null, value: name, configurable: true });
    defineProperty(closure, "length", { __proto__: null, value: length, configurable: true });
    setPrototypeOf(closure, this.#realm.Function.prototype);
    this.#interpreted.$set(closure, { node, scope });
    return this.#allocate(closure);
  }

  /** @returns {any} */
  #invoke(node, parent, outerFrame, thisValue, args) {
    this.#tick();
    const strict = outerFrame.strict || hasUseStrict(node.body);
    if (node.type === "ArrowFunctionExpression") thisValue = outerFrame.thisValue;
    else if (!strict) thisValue = thisValue == null ? this.#realm.global : this.#toObject(thisValue);
    const frame = { owner: outerFrame.owner, strict, thisValue, variables: undefined };
    const scope = (frame.variables = new Scope(parent, frame));
    for (let i = 0; i < node.params.length; i++) this.#declare(node.params[i], scope, kHole);
    this.#bindElements(node.params, args, scope, "let");
    if (node.expression) return this.#evaluate(node.body, scope);
    this.#hoistVariables(node.body, scope);
    const value = this.#value;
    const completion = this.#statements(node.body.body, scope);
    this.#value = value;
    return completion?.value;
  }

  #callUserFunction(fn, thisValue, args) {
    let node = this.#parsed.$get(fn);
    if (node === undefined) this.#parsed.$set(fn, (node = parseFunction(fn)));
    if (!node.type.endsWith("FunctionExpression") || node.async || node.generator) giveUp();
    return this.#invoke(
      node,
      undefined,
      { owner: fn, strict: isStrictFunction(fn), thisValue: kHole },
      thisValue,
      args,
    );
  }

  #asCallback(fn) {
    const kind = nativeKinds.get(fn);
    if (kind === kPure || kind === kAllocates || this.#interpreted.$has(fn)) return fn;
    const evaluation = this;
    function callback(...args) {
      return evaluation.#handToNative(evaluation.#call(fn, this, args));
    }
    return callback;
  }

  #handToNative(value) {
    this.#requireInert(value);
    this.#handedToNatives.$add(value);
    return value;
  }

  /** @returns {any} */
  #call(fn, thisValue, args, isNew) {
    if (isProxy(fn)) giveUp();
    if (sideEffectFreeGetters.has(fn)) return fn();
    const kind = nativeKinds.get(fn);
    if (isNew && kind !== kPure && kind !== kAllocates) giveUp();
    const closure = this.#interpreted.$get(fn);
    if (closure !== undefined) return this.#invoke(closure.node, closure.scope, closure.scope.frame, thisValue, args);
    switch (kind) {
      case undefined:
        if (!isUserFunction(fn)) giveUp();
        if (isLazyExport(fn)) return fn();
        return this.#callUserFunction(fn, thisValue, args);
      case kSetter:
        giveUp();
      case kCall:
      case kApply: {
        if (typeof thisValue !== "function") giveUp();
        const list = kind === kCall ? args : args[1];
        const rest = [];
        if (list != null) {
          if (!$isJSArray(list)) giveUp();
          this.#spend(list.length);
          for (let i = kind === kCall ? 1 : 0; i < list.length; i++) $arrayPush(rest, this.#get(list, `${i}`));
        }
        return this.#call(thisValue, args[0], rest);
      }
      case kGetter:
        // Only `flags` reads properties of its receiver.
        if (isProxy(thisValue) || ownValue(fn, "name") === "get flags") this.#requireInert(thisValue);
        return apply(fn, thisValue, []);
      case kMutatesReceiver:
        if (!this.#allocated.$has(thisValue)) giveUp();
    }
    const name = ownValue(fn, "name");
    const callsArguments = callers.$has(name);
    if (isNew) this.#requireInert(ownValue(fn, "prototype"));
    else if (!namespaces.has(thisValue)) this.#requireInert(thisValue);
    // Array.from and the like construct their receiver.
    if ((name === "from" || name === "of") && nativeKinds.get(thisValue) !== kAllocates) giveUp();
    for (let i = 0; i < args.length; i++) {
      this.#requireInert(args[i]);
      if (callsArguments && typeof args[i] === "function") args[i] = this.#asCallback(args[i]);
    }
    let result;
    this.#nativeDepth++;
    try {
      result = isNew ? construct(fn, args) : apply(fn, thisValue, args);
    } finally {
      this.#nativeDepth--;
    }
    if (this.#handedToNatives.$has(result)) return result;
    // A view shares its memory with the buffer it is given, and RegExp() may answer its argument.
    if (kind === kAllocates && result !== args[0] && !isAnyArrayBuffer(args[0])) this.#allocate(result);
    return result;
  }

  // ── Expressions ─────────────────────────────────────────────────────────

  #named(node, scope, name) {
    if (name === undefined || !isAnonymousFunction(node)) return this.#evaluate(node, scope);
    return this.#closure(node, scope, typeof name === "symbol" ? `[${name.description}]` : name);
  }

  #memberKey(node, scope) {
    if (node.computed) return this.#propertyKey(this.#evaluate(node.property, scope));
    if (node.property.type !== "Identifier") giveUp();
    return node.property.name;
  }

  #literalKey(property, scope) {
    if (property.computed) return this.#propertyKey(this.#evaluate(property.key, scope));
    return property.key.type === "Identifier" ? property.key.name : `${property.key.value}`;
  }

  #list(nodes, scope) {
    const values = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node === null) {
        $arrayPush(values, kHole);
      } else if (node.type === "SpreadElement") {
        const spread = this.#iterate(this.#evaluate(node.argument, scope), node.argument);
        for (let j = 0; j < spread.length; j++) $arrayPush(values, spread[j]);
      } else {
        $arrayPush(values, this.#evaluate(node, scope));
      }
    }
    return values;
  }

  #object(node, scope) {
    const object = this.#allocate(new this.#realm.Object());
    for (let i = 0; i < node.properties.length; i++) {
      const property = node.properties[i];
      if (property.type === "SpreadElement") {
        this.#copyProperties(object, this.#evaluate(property.argument, scope));
        continue;
      }
      const key = this.#literalKey(property, scope);
      const { kind } = property;
      if (kind !== "init") {
        const accessor = this.#closure(property.value, scope, `${kind} ${String(key)}`);
        defineProperty(object, key, {
          __proto__: null,
          [kind]: accessor,
          enumerable: true,
          configurable: true,
        });
      } else if (key === "__proto__" && !property.computed && !property.shorthand && !property.method) {
        const prototype = this.#evaluate(property.value, scope);
        if (prototype === null || isObject(prototype)) setPrototypeOf(object, prototype);
      } else {
        this.#define(object, key, this.#named(property.value, scope, key));
      }
    }
    return object;
  }

  #binary(operator, left, right) {
    switch (operator) {
      case "===":
        return left === right;
      case "!==":
        return left !== right;
      case "in":
        if (!isObject(right)) {
          this.#throw(
            "TypeError",
            `Cannot use 'in' operator to search for '${String(this.#requireCoercible(left))}' in ${String(right)}`,
          );
        }
        return this.#describe(right, this.#propertyKey(left)) !== undefined;
      case "instanceof": {
        if (typeof right !== "function") giveUp();
        if (nativeKinds.get(this.#get(right, Symbol.hasInstance)) !== kPure) giveUp();
        const prototype = this.#get(right, "prototype");
        if (!isObject(prototype)) giveUp();
        for (let object = left; isObject(object);) {
          if (isProxy(object)) giveUp();
          if ((object = getPrototypeOf(object)) === prototype) return true;
        }
        return false;
      }
    }
    this.#requireCoercible(left);
    this.#requireCoercible(right);
    switch (operator) {
      case "==":
        return left == right;
      case "!=":
        return left != right;
      case "<":
        return left < right;
      case "<=":
        return left <= right;
      case ">":
        return left > right;
      case ">=":
        return left >= right;
      case "<<":
        return left << right;
      case ">>":
        return left >> right;
      case ">>>":
        return left >>> right;
      case "+":
        return left + right;
      case "-":
        return left - right;
      case "*":
        return left * right;
      case "/":
        return left / right;
      case "%":
        return left % right;
      case "**":
        return left ** right;
      case "|":
        return left | right;
      case "^":
        return left ^ right;
      case "&":
        return left & right;
      default:
        giveUp();
    }
  }

  #unary(node, scope) {
    const { operator, argument } = node;
    if (operator === "delete") {
      if (argument.type !== "MemberExpression") giveUp();
      const object = this.#evaluate(argument.object, scope);
      if (!this.#allocated.$has(object)) giveUp();
      return deleteProperty(object, this.#memberKey(argument, scope)) || giveUp();
    }
    if (operator === "typeof" && argument.type === "Identifier") return typeof this.#lookUp(argument.name, scope, true);
    const value = this.#evaluate(argument, scope);
    switch (operator) {
      case "typeof":
        return typeof value;
      case "void":
        return undefined;
      case "!":
        return !value;
      case "-":
        return -this.#requireCoercible(value);
      case "+":
        return +this.#requireCoercible(value);
      default:
        return ~this.#requireCoercible(value);
    }
  }

  /** Runs `update` on the current value of `target`, and stores what it answers unless that is `kShortCircuit`. */
  #modify(target, scope, update) {
    if (target.type === "Identifier") {
      if (scope.find(target.name) === undefined) giveUp();
      const value = update(this.#lookUp(target.name, scope));
      if (value !== kShortCircuit) this.#assign(target.name, value, scope);
      return;
    }
    const object = this.#evaluate(target.object, scope);
    const key = this.#memberKey(target, scope);
    const value = update(this.#get(object, key));
    if (value !== kShortCircuit) this.#set(object, key, value);
  }

  #assignment(node, scope) {
    const { operator, left, right } = node;
    let result;
    if (operator === "=") {
      if (left.type === "MemberExpression") {
        const object = this.#evaluate(left.object, scope);
        const key = this.#memberKey(left, scope);
        this.#set(object, key, (result = this.#evaluate(right, scope)));
      } else {
        this.#bind(left, (result = this.#named(right, scope, left.name)), scope);
      }
      return result;
    }
    this.#modify(left, scope, current => {
      result = current;
      if (operator === "&&=" ? !current : operator === "||=" ? current : operator === "??=" && current != null) {
        return kShortCircuit;
      }
      result = this.#evaluate(right, scope);
      if (operator === "&&=" || operator === "||=" || operator === "??=") return result;
      return (result = this.#binary(operator.slice(0, -1), current, result));
    });
    return result;
  }

  #callExpression(node, scope) {
    const { callee } = node;
    let fn, thisValue;
    if (callee.type === "MemberExpression") {
      thisValue = this.#evaluate(callee.object, scope);
      if (thisValue === kShortCircuit || (callee.optional && thisValue == null)) return kShortCircuit;
      fn = this.#get(thisValue, this.#memberKey(callee, scope));
    } else if (callee.type === "ChainExpression") {
      giveUp();
    } else {
      fn = this.#evaluate(callee, scope);
    }
    if (fn === kShortCircuit || (node.optional && fn == null)) return kShortCircuit;
    const args = this.#list(node.arguments, scope);
    if (typeof fn !== "function") this.#throw("TypeError", `${printCallee(callee)} is not a function`);
    return this.#call(fn, thisValue, args);
  }

  /** @returns {any} */
  #evaluate(node, scope) {
    switch (node.type) {
      case "Literal": {
        const { regex } = node;
        return regex ? this.#allocate(new this.#realm.RegExp(regex.pattern, regex.flags)) : node.value;
      }
      case "Identifier":
        return this.#lookUp(node.name, scope);
      case "ThisExpression":
        return scope.frame.thisValue === kHole ? giveUp() : scope.frame.thisValue;
      case "TemplateLiteral": {
        let text = node.quasis[0].value.cooked;
        for (let i = 0; i < node.expressions.length; i++) {
          text += `${this.#requireCoercible(this.#evaluate(node.expressions[i], scope))}${node.quasis[i + 1].value.cooked}`;
        }
        return text;
      }
      case "ArrayExpression":
        return this.#array(this.#list(node.elements, scope));
      case "ObjectExpression":
        return this.#object(node, scope);
      case "ArrowFunctionExpression":
        return this.#closure(node, scope, "");
      case "FunctionExpression": {
        if (node.id === null) return this.#closure(node, scope, "");
        const inner = new Scope(scope, scope.frame);
        const fn = this.#closure(node, inner, node.id.name);
        this.#bind(node.id, fn, inner, "const");
        return fn;
      }
      case "SequenceExpression": {
        let value;
        for (let i = 0; i < node.expressions.length; i++) value = this.#evaluate(node.expressions[i], scope);
        return value;
      }
      case "ConditionalExpression":
        return this.#evaluate(this.#evaluate(node.test, scope) ? node.consequent : node.alternate, scope);
      case "LogicalExpression": {
        const left = this.#evaluate(node.left, scope);
        if (node.operator === "&&" ? !left : node.operator === "||" ? left : left != null) return left;
        return this.#evaluate(node.right, scope);
      }
      case "BinaryExpression":
        return this.#binary(node.operator, this.#evaluate(node.left, scope), this.#evaluate(node.right, scope));
      case "UnaryExpression":
        return this.#unary(node, scope);
      case "UpdateExpression": {
        let result;
        this.#modify(node.argument, scope, value => {
          this.#requireCoercible(value);
          if (node.operator === "++") result = node.prefix ? ++value : value++;
          else result = node.prefix ? --value : value--;
          return value;
        });
        return result;
      }
      case "AssignmentExpression":
        return this.#assignment(node, scope);
      case "ChainExpression": {
        const value = this.#evaluate(node.expression, scope);
        return value === kShortCircuit ? undefined : value;
      }
      case "MemberExpression": {
        const object = this.#evaluate(node.object, scope);
        if (object === kShortCircuit || (node.optional && object == null)) return kShortCircuit;
        return this.#get(object, this.#memberKey(node, scope));
      }
      case "CallExpression":
        return this.#callExpression(node, scope);
      case "NewExpression": {
        const fn = this.#evaluate(node.callee, scope);
        const args = this.#list(node.arguments, scope);
        if (typeof fn !== "function") this.#throw("TypeError", `${printCallee(node.callee)} is not a constructor`);
        return this.#call(fn, undefined, args, true);
      }
      default:
        giveUp();
    }
  }

  // ── Statements ──────────────────────────────────────────────────────────

  #statements(body, scope) {
    for (let i = 0; i < body.length; i++) {
      const node = body[i];
      if (node.type === "VariableDeclaration" && node.kind !== "var") {
        for (let j = 0; j < node.declarations.length; j++) this.#declare(node.declarations[j].id, scope, kHole);
      } else if (node.type === "FunctionDeclaration") {
        if (scope !== scope.frame.variables) giveUp();
        scope.bindings.$set(node.id.name, this.#closure(node, scope, node.id.name));
      } else if (node.type === "ClassDeclaration") {
        giveUp();
      }
    }
    for (let i = 0; i < body.length; i++) {
      const completion = this.#execute(body[i], scope);
      if (completion !== undefined) return completion;
    }
  }

  /** Answers what ends the loop: a completion to pass on, `kShortCircuit`, or undefined to go on. */
  #iteration(node, scope, labels) {
    this.#tick();
    const completion = this.#execute(node.body, scope);
    if (completion === undefined || completion.type === "return") return completion;
    if (completion.value === undefined) return completion.type === "break" ? kShortCircuit : undefined;
    return completion.type === "continue" && labels?.$has(completion.value) ? undefined : completion;
  }

  #loop(node, scope, labels) {
    this.#value = undefined;
    let end;
    const { type, init, update } = node;
    if (type === "ForOfStatement" || type === "ForInStatement") {
      if (node.await) giveUp();
      const subject = this.#evaluate(node.right, scope);
      let values = [];
      if (type === "ForOfStatement") {
        // What is iterated may change meanwhile, which a list made up front does not show.
        if (this.#allocated.$has(subject) && node.right.type === "Identifier") giveUp();
        values = this.#iterate(subject, node.right);
      } else {
        this.#requireInert(subject);
        for (const key in subject) $arrayPush(values, key);
      }
      const { left } = node;
      for (let i = 0; i < values.length && end === undefined; i++) {
        const inner = new Scope(scope, scope.frame);
        if (left.type !== "VariableDeclaration") this.#bind(left, values[i], inner);
        else if (left.kind.endsWith("using")) giveUp();
        else this.#bind(left.declarations[0].id, values[i], inner, left.kind);
        end = this.#iteration(node, inner, labels);
      }
    } else {
      let inner = new Scope(scope, scope.frame);
      if (init?.type === "VariableDeclaration") this.#statements([init], inner);
      else if (init) this.#evaluate(init, inner);
      let skipTest = type === "DoWhileStatement";
      while (end === undefined && (skipTest || node.test === null || this.#evaluate(node.test, inner))) {
        skipTest = false;
        end = this.#iteration(node, inner, labels);
        const previous = inner;
        inner = new Scope(scope, scope.frame);
        inner.constants = previous.constants;
        mapForEach(previous.bindings, (value, name) => inner.bindings.$set(name, value));
        if (end === undefined && update) this.#evaluate(update, inner);
      }
    }
    return end === kShortCircuit ? undefined : end;
  }

  #try(node, scope) {
    this.#value = undefined;
    let completion;
    let thrown = kHole;
    try {
      try {
        completion = this.#execute(node.block, scope);
      } catch (error) {
        if (error === kGiveUp || node.handler === null) throw error;
        const inner = new Scope(scope, scope.frame);
        const { param, body } = node.handler;
        if (param !== null) this.#bind(param, error, inner, "let");
        this.#value = undefined;
        completion = this.#execute(body, inner);
      }
    } catch (error) {
      if (error === kGiveUp) throw error;
      thrown = error;
    }
    const { finalizer } = node;
    if (finalizer !== null) {
      const value = this.#value;
      const override = this.#execute(finalizer, scope);
      if (override !== undefined) return override;
      this.#value = value;
    }
    if (thrown !== kHole) throw thrown;
    return completion;
  }

  /** @returns {any} */
  #execute(node, scope, labels) {
    switch (node.type) {
      case "ExpressionStatement":
        this.#value = this.#evaluate(node.expression, scope);
        return;
      case "EmptyStatement":
      case "FunctionDeclaration":
        return;
      case "BlockStatement":
        return this.#statements(node.body, new Scope(scope, scope.frame));
      case "VariableDeclaration":
        if (node.kind.endsWith("using")) giveUp();
        for (let i = 0; i < node.declarations.length; i++) {
          const { id, init } = node.declarations[i];
          if (init === null && node.kind === "var") {
            if (scope.frame.variables === undefined) giveUp();
            continue;
          }
          this.#bind(id, init === null ? undefined : this.#named(init, scope, id.name), scope, node.kind);
        }
        return;
      case "IfStatement": {
        const branch = this.#evaluate(node.test, scope) ? node.consequent : node.alternate;
        this.#value = undefined;
        if (branch?.type === "FunctionDeclaration") giveUp();
        return branch === null ? undefined : this.#execute(branch, scope);
      }
      case "ReturnStatement":
        return new Completion("return", node.argument === null ? undefined : this.#evaluate(node.argument, scope));
      case "BreakStatement":
        return new Completion("break", node.label?.name);
      case "ContinueStatement":
        return new Completion("continue", node.label?.name);
      case "ThrowStatement":
        throw this.#evaluate(node.argument, scope);
      case "LabeledStatement": {
        if (node.body.type === "FunctionDeclaration") giveUp();
        (labels ??= new Set()).$add(node.label.name);
        const completion = this.#execute(node.body, scope, labels);
        return completion?.type === "break" && completion.value === node.label.name ? undefined : completion;
      }
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement":
      case "WhileStatement":
      case "DoWhileStatement":
        return this.#loop(node, scope, labels);
      case "TryStatement":
        return this.#try(node, scope);
      default:
        giveUp();
    }
  }
}

/**
 * `context` is a global object. Answers `{ value, thrown }`, or undefined if the code has a syntax error,
 * may have a side effect, takes more than `timeout` milliseconds or has a value that cannot be inspected without one.
 */
function evaluateWithoutSideEffects(code, context, timeout) {
  let program, evaluation;
  try {
    if (hasStackFormatter(Error) || hasStackFormatter(getRealm(context).Error)) return;
    program = acorn.parse(code, { __proto__: null, ecmaVersion: "latest" });
    evaluation = new Evaluation(context, timeout);
  } catch {
    return;
  }
  let value;
  let thrown = false;
  gaveUp = false;
  try {
    value = evaluation.run(program, context);
  } catch (error) {
    if (error === kGiveUp) return;
    value = error;
    thrown = true;
  }
  try {
    evaluation.requireInspectable(value);
  } catch {
    return;
  }
  if (!gaveUp) return { __proto__: null, value, thrown };
}

export default { evaluateWithoutSideEffects };
