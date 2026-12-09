"use dough";
// Another set of the objects that JavaScript begins with. Each is a twin of the one here, whose functions call those here and claim what these have made.
import { evaluatorFor, functionFrom } from "./interpreter.ts";

const { apply, construct, ownKeys, getPrototypeOf, setPrototypeOf, getOwnPropertyDescriptor, defineProperty } = Reflect;
const isObject = it => (typeof it === "object" && it !== null) || typeof it === "function", words = text => new Set(text.split(" "));
const GLOBALS = words(
  "isNaN isFinite escape unescape decodeURI decodeURIComponent encodeURI encodeURIComponent eval globalThis parseInt parseFloat ArrayBuffer EvalError RangeError ReferenceError SyntaxError TypeError URIError AggregateError " +
    "SuppressedError Proxy Reflect JSON Math Atomics WebAssembly console Int8Array Int16Array Int32Array Uint8Array Uint8ClampedArray Uint16Array Uint32Array Float16Array Float32Array Float64Array BigInt64Array BigUint64Array " +
    "DataView Date Error Boolean Map Number Set WeakMap WeakSet WeakRef FinalizationRegistry Object Function Array RegExp Iterator SharedArrayBuffer DisposableStack AsyncDisposableStack String Promise BigInt Symbol Intl Temporal ShadowRealm",
);
const SILENT = words("debug error log info warn clear dir dirxml table trace assert count countReset profile profileEnd time timeLog timeEnd timeStamp takeHeapSnapshot group groupCollapsed groupEnd record recordEnd screenshot");
/** What these give has been there before. */
const HAND_ON = words(
  "at pop shift find findLast reduce reduceRight get getOrInsert getOrInsertComputed deref valueOf assign defineProperty defineProperties freeze seal preventExtensions getPrototypeOf setPrototypeOf create sort reverse fill " +
    "copyWithin add set use adopt compile __lookupGetter__ __lookupSetter__ toJSON toPrimitive Proxy",
);
const CALL_BACK = words(
  "every some forEach map filter flatMap find findIndex findLast findLastIndex reduce reduceRight sort toSorted from fromAsync groupBy replace replaceAll parse stringify getOrInsertComputed then catch finally try Promise",
);
/** How far down it is new */
const DEEP = { __proto__: null, entries: 2, getOwnPropertyDescriptors: 2, groupBy: 2, withResolvers: 2, parse: Infinity, formatToParts: 2, formatRangeToParts: 2, resolvedOptions: 2 };
const FROM_TEXTS = { __proto__: null, Function: "function", AsyncFunction: "async function", GeneratorFunction: "function*", AsyncGeneratorFunction: "async function*" };
const OF_PRIMITIVES = { string: String.prototype, number: Number.prototype, boolean: Boolean.prototype, symbol: Symbol.prototype, bigint: BigInt.prototype };
const { toString: textOf } = Function.prototype, { values: valuesOf } = Map.prototype, { all: gather, allSettled, any } = Promise;
/** It is known where they have come from. */
const settled = new WeakSet();

void [Array.prototype, Map.prototype, Set.prototype, WeakMap.prototype, WeakSet.prototype, Date.prototype, RegExp.prototype, Promise.prototype, Iterator.prototype, class extends Promise {}, "then"];

function isFixed(o, key) {
  const now = getOwnPropertyDescriptor(o, key);
  return now !== undefined && !now.configurable && !now.writable;
}

function lookUp(from, key) {
  for (let o = from; o !== null; o = getPrototypeOf(o)) if (Object.hasOwn(o, key)) return getOwnPropertyDescriptor(o, key);
}

/** After ContextGlobal in engine/host/contexts.ts: the sandbox comes first, and `behind` has a copy of what scripts assign. `ready` fills in what it has by that name. */
function globalOver(sandbox, behind, ready, read) {
  const describe = key => getOwnPropertyDescriptor(sandbox, key) ?? getOwnPropertyDescriptor(ready(key), key);
  const root = new Proxy(Object.create(null), {
    getPrototypeOf: () => getPrototypeOf(behind),
    setPrototypeOf: (_, it) => setPrototypeOf(behind, it),
    getOwnPropertyDescriptor: (_, key) => describe(key) && { ...describe(key), configurable: true },
    defineProperty(_, key, wanted) {
      $$check(wanted.configurable !== false);
      if (isFixed(behind, key)) return defineProperty(behind, key, wanted);
      if (!defineProperty(sandbox, key, wanted)) return false;
      const now = getOwnPropertyDescriptor(sandbox, key);
      if (now === undefined || "value" in now) defineProperty(ready(key, true), key, { ...now, ...wanted });
      return true;
    },
    has: (_, key) => Object.hasOwn(sandbox, key) || key in behind,
    get: (_, key) => find(key, () => {}),
    set(_, key, it, receiver) {
      if (isFixed(behind, key)) return false;
      const known = lookUp(sandbox, key);
      if (receiver !== root && known === undefined) return Reflect.set(behind, key, it, receiver);
      if (!(typeof it === "symbol" && known === undefined) && !Reflect.set(sandbox, key, it)) return false;
      if (known?.enumerable && !("value" in known)) return true;
      return Reflect.set(ready(key, true), key, it, receiver !== root ? receiver : !Object.hasOwn(behind, key) && lookUp(behind, key)?.set ? root : behind);
    },
    deleteProperty: (_, key) => Reflect.deleteProperty(sandbox, key) && Reflect.deleteProperty(ready(key, true), key),
    ownKeys: () => [...new Set([...ownKeys(sandbox), ...ownKeys(behind)])],
  });
  const find = (key, otherwise) => {
    if (!(key in sandbox)) return key in behind ? Reflect.get(ready(key), key, root) : otherwise(key);
    const it = read(sandbox, key);
    return it === sandbox ? root : it;
  };
  return [root, find, describe];
}

export function newRealm(sandbox, takesTexts) {
  const twins = new Map(), originals = new WeakMap(), mine = new WeakSet(), givesPairs = new WeakSet();
  let describe, isInIntl = false;

  /** For what has just been made */
  function own(it, depth = 1) {
    if (!isObject(it) || depth === 0) return it;
    const above = getPrototypeOf(it), to = above === null || originals.has(above) ? undefined : (twins.get(above) ?? ($$isOfLibrary(above) ? twin(above) : undefined));
    if (to !== undefined) setPrototypeOf(it, to);
    if (typeof it === "function") mine.add(it);
    if (depth > 1) for (const each of $$madeAs(it) === "Map" ? apply(valuesOf, it, []) : Object.values(it)) own(each, depth - 1);
    return it;
  }

  function pass(e) {
    if (isObject(e)) settled.add(e);
    return e;
  }

  function settle(e) {
    return !Error.isError(e) || settled.has(e) ? e : pass(own(e));
  }

  function within(run, args) {
    try {
      return run(...args);
    } catch (e) {
      throw settle(e);
    }
  }

  function calling(how) {
    return (f, a, b) => {
      try {
        return how(f, a, b);
      } catch (e) {
        throw mine.has(f) ? settle(e) : pass(e);
      }
    };
  }

  const realm = { own, pass, settle, within, apply: calling(apply), construct: calling(construct), lexical: new Map(), root: undefined, variables: undefined, find: undefined, evaluate: undefined };

  /** A function from elsewhere, for the library to call back */
  function marked(f) {
    if (typeof f !== "function" || mine.has(f)) return f;
    return function (...args) {
      return realm.apply(f, this, args);
    };
  }

  function gathering(native, depth) {
    return (on, [all]) => {
      function Maker(begin) {
        return realm.construct(on, [own((resolve, reject) => begin(it => resolve(own(it, depth)), e => (native === any && settle(e) === e && originals.has(getPrototypeOf(e)) && own(e.errors), reject(settle(e)))))], on);
      }
      Maker.resolve = it => {
        const made = on.resolve(it);
        return { then: (fulfilled, rejected) => made.then(fulfilled, e => rejected(pass(e))) };
      };
      return apply(native, Maker, [realm.items(all)]);
    };
  }

  function wayOf(native, name, isGetter, isStatic) {
    if (native === gather || native === allSettled || native === any) return gathering(native, native === gather ? 1 : native === any ? 0 : 2);
    if (name in FROM_TEXTS) return (on, args, target) => ((on = functionFrom(FROM_TEXTS[name], args, realm)), target === undefined || originals.has(target) || setPrototypeOf(on, target.prototype), on);
    if (name === "call") return (on, args) => realm.apply(on, args[0], args.slice(1));
    if (name === "apply") return (on, args) => (isStatic ? realm.apply(...args) : realm.apply(on, args[0], args[1] ?? []));
    if (name === "construct") return (on, args) => realm.construct(args[0], args[1], args.length > 2 ? args[2] : args[0]);
    if (name === "Object") return (on, args, target) => (target !== undefined && originals.get(target) !== native ? construct(native, [], target) : isObject(args[0]) ? args[0] : own(Object(args[0])));
    if (native === Object.getPrototypeOf || (name === "__proto__" && isGetter)) return (on, args) => ((on = isGetter ? on : args[0]), on == null || isObject(on) ? Object.getPrototypeOf(on) : twin(OF_PRIMITIVES[typeof on]));
    if (name === "getOwnPropertyDescriptor") return (on, args) => own(args[0] === realm.root ? describe($$keyFor(args[1])) : apply(native, on, args));
    if (native === textOf) return on => apply(native, originals.get(on) ?? on, []);
    const depth = isGetter ? +(name === "buffer") : HAND_ON.has(name) ? 0 : (DEEP[name] ?? 1), callsBack = CALL_BACK.has(name), mayHandOn = ["iterator", "asyncIterator", "from", "resolve"].includes(name);
    return (on, args, target) => {
      const given = callsBack ? args.map(marked) : args, it = target === undefined ? apply(native, isStatic && (name === "of" || name === "from") ? (originals.get(on) ?? on) : on, given) : construct(native, given, target);
      if (mayHandOn && (it === on || it === args[0])) return it;
      if (name === "matchAll" || (name === "entries" && !isStatic) || (name === "iterator" && $$madeAs(on) === "Map")) givesPairs.add(it);
      if (name === "next" && givesPairs.has(on)) own(it.value);
      if (["next", "return", "throw"].includes(name) && $$madeAs(on) === "Generator") return own({ value: it.value, done: it.done });
      if (name === "exec" || name === "match") own(it?.indices, 2);
      return own(it, name === "entries" && !isStatic ? 1 : depth);
    };
  }

  function twin(it, key = "constructor", isGetter = false, isStatic = false) {
    if (!isObject(it)) return it;
    if (twins.has(it)) return twins.get(it);
    const isFunction = typeof it === "function" && it !== Function.prototype, name = !isFunction ? "" : key === "constructor" ? it.name : typeof key === "symbol" ? key.description.slice(7) : key;
    const run = isFunction ? wayOf(it, name, isGetter, isStatic) : () => {}, made = typeof it === "function" ? $$function("Function", it.name, 0, $$makes(it), (...args) => within(run, args), "", 0, 0) : {};
    twins.set(it, made);
    originals.set(made, it);
    mine.add(made);
    setPrototypeOf(made, twin(getPrototypeOf(it)));
    for (const each of $$keysThere(it)) {
      const found = $$isThere(it, each) ? getOwnPropertyDescriptor(it, each) : undefined, holdsStatics = isFunction || !Object.hasOwn(it, "constructor");
      const isOriginal = found !== undefined && [found.value, found.get, found.set].every(f => typeof f !== "function" || isInIntl || apply(textOf, f, []).endsWith("[native code]\n}") || apply(textOf, f, []).endsWith("[native code] }"));
      if (isOriginal) defineProperty(made, each, "value" in found ? { ...found, value: twin(found.value, each, false, holdsStatics) } : { ...found, get: twin(found.get, each, true), set: twin(found.set, each) });
      else if (found?.enumerable !== true) $$withhold(made, it, each);
    }
    $$standsFor(made, it);
    return made;
  }

  realm.ownFunction = (f, isPlain = true, hasNothingAbove = true) => {
    mine.add(f);
    if (hasNothingAbove) own(f);
    if (isPlain && Object.hasOwn(f, "prototype")) own(f.prototype);
  };
  const isPassedOver = (o, name) => {
    let above = typeof name === "number" ? undefined : $$passedOver(o);
    while (originals.has(above) && !$$isThere(above, name)) above = getPrototypeOf(above);
    return originals.has(above) && !Object.hasOwn(o, name);
  };
  realm.read = (o, key) => {
    const name = $$keyFor(key);
    if (!isObject(o)) return typeof o === "string" && Object.hasOwn(o, name) ? o[name] : Reflect.get(twin(OF_PRIMITIVES[typeof o]), name, o);
    try {
      return isPassedOver(o, name) ? Reflect.get($$passedOver(o), name, o) : o[name];
    } catch (e) {
      throw pass(e);
    }
  };
  realm.write = (o, key, it, isStrict) => {
    if (!realm.apply(Reflect.set, undefined, [isObject(o) ? o : twin(OF_PRIMITIVES[typeof o]), $$keyFor(key), it, o]) && isStrict) o[key] = it;
  };
  realm.items = all => {
    const way = all == null ? undefined : realm.read(all, Symbol.iterator);
    if (typeof way !== "function") return all;
    return {
      [Symbol.iterator]() {
        const it = realm.apply(way, all, []);
        if (!isObject(it)) return it;
        const next = realm.read(it, "next");
        return {
          next: () => realm.apply(next, it, []),
          get return() {
            const close = realm.read(it, "return");
            return close == null ? close : () => realm.apply(close, it, []);
          },
        };
      },
    };
  };
  realm.awaited = it => (!isObject(it) || $$madeAs(it) !== "Promise" ? it : it.constructor === twins.get(Promise) ? $$atHome(it) : new Promise(resolve => resolve(it)));
  realm.mustTakeTexts = () => {
    if (!takesTexts) throw new EvalError("Code generation from strings disallowed for this context");
  };

  const behind = (realm.variables = own({})), due = new Set(GLOBALS);
  const special = {
    __proto__: null,
    eval: () => realm.evaluate,
    globalThis: () => realm.root,
    Intl() {
      isInIntl = true;
      const made = $$inPlaceOfGlobal("Intl") ?? twin($$globalAtFirst("Intl"));
      isInIntl = false;
      return made;
    },
    console() {
      const silent = own({});
      for (const name of SILENT) silent[name] = own($$function("Function", name, 0, false, () => {}, "", 0, 0));
      return Object.defineProperty(silent, Symbol.toStringTag, { value: "console", configurable: true });
    },
  };
  const ready = (key, isDropped) => {
    if (due.delete(key) && !isDropped) behind[key] = key in special ? special[key]() : ($$inPlaceOfGlobal(key) ?? twin($$globalAtFirst(key)));
    return behind;
  };
  for (const [name, value] of [["undefined"], ["NaN", NaN], ["Infinity", Infinity]]) defineProperty(behind, name, { value });
  for (const name of GLOBALS) defineProperty(behind, name, { writable: true, configurable: true });
  [realm.root, realm.find, describe] = globalOver(sandbox, behind, ready, realm.read);
  realm.evaluate = own(evaluatorFor(realm));
  twin(RangeError.prototype);
  return realm;
}
