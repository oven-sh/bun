// Which properties of an object Bun prints, and under which name: JSC__JSValue__forEachProperty and its neighbors in bindings.cpp.

/** Among the flags of a property. */
const UNLISTED = 1;
const ACCESSOR = 8;

/** Thrown at what only the engine can print. No code of the program is on the stack between there and where it is caught. */
const NEEDS_ENGINE = {};
/** How far Bun gets beyond this depends on the size of its stack. */
const MAX_NESTING = 1000;
/** How far Bun follows prototypes. */
const MAX_HOLDERS = 5;
const BUILTIN_PROTOTYPES = $data.printedPrototypes;

/** The prototype, if looking into it runs no trap. */
function above(o) {
  const parent = $prelude.prototypeOf(o);
  if (parent && ($prelude.isHost(parent) || $prelude.kindToPrint(parent) === "Proxy")) throw NEEDS_ENGINE;
  return parent;
}
function holderOf(o, key) {
  while (o && $prelude.flagsOf(o, key) < 0) o = above(o);
  return o;
}
function ownData(o, key) {
  const flags = $prelude.flagsOf(o, key);
  return flags < 0 || flags & ACCESSOR ? undefined : $prelude.ownValue(o, key);
}
/** What reading it gives, if that calls no getter. */
function dataOf(o, key) {
  const holder = holderOf(o, key);
  return holder ? ownData(holder, key) : undefined;
}

const isIndex = key => typeof key === "string" && key[0] <= "9" && `${key >>> 0}` === key && key !== "4294967295";
/** Names and symbols in the order in which they were added. */
function namedKeys(o) {
  const keys = $prelude.addedKeys(o);
  for (let i = 0; i < keys.length; i++) if (isIndex(keys[i])) return keys.filter(key => !isIndex(key));
  return keys;
}

function displayNameOf(f) {
  if ($prelude.isHost(f)) throw NEEDS_ENGINE;
  const explicit = ownData(f, "displayName");
  if (typeof explicit === "string" && explicit) return explicit;
  let name = ownData(f, "name");
  if (typeof name !== "string") return "";
  if (name.startsWith("bound ")) name = name.slice(6);
  if (name.startsWith("get ") || name.startsWith("set ")) name = name.slice(4);
  return name[0] === "[" ? "" : name;
}
/** That of a function, or else the tag. */
function nameOf(o) {
  if (!o) return "";
  const name = (typeof o === "function" && displayNameOf(o)) || o[Symbol.toStringTag];
  return typeof name === "string" ? name : "";
}
/** As JSObject::calculatedClassName. */
function classNameOf(o, nativeName) {
  const own = ownData(o, "constructor");
  const constructor = typeof own === "function" ? own : dataOf(above(o), "constructor");
  const isFunction = typeof constructor === "function" && $prelude.kindToPrint(constructor) !== "Proxy";
  const name = isFunction ? displayNameOf(constructor) : "Object";
  const tag = name === "Object" ? dataOf(o, Symbol.toStringTag) : name;
  return (typeof tag === "string" && tag) || nativeName;
}

/** Whether it is the prototype of one of Bun's classes, in the prelude or in the library. */
const isOfBun = holder => !!$prelude.pathOf(holder) || !!$interfaces?.has(holder);
/** The name of the nearest such class. */
function interfaceOf(o) {
  while (o && !isOfBun(o)) o = above(o);
  return o ? ownData(o, Symbol.toStringTag) : undefined;
}

const endsWalk = holder => !holder || holder === Object.prototype || holder === Function.prototype;
/** Whether Bun reads the keys from the structure, in which names and symbols are not apart. */
function isQuick(holder, keys) {
  for (let i = 0; i < keys.length; i++)
    if (keys[i] === "__proto__" || $prelude.flagsOf(holder, keys[i]) & ACCESSOR) return false;
  return keys.length === $prelude.ownKeys(holder).length;
}
const orderOf = prototype =>
  ownData(BUILTIN_PROTOTYPES, ownData(prototype, Symbol.toStringTag) ?? classNameOf(prototype, ""));
/** In the engine's order, which is not that of the stand-in. */
function keysOfBuiltin(prototype) {
  const order = orderOf(prototype);
  if (!order) throw NEEDS_ENGINE;
  const placeOf = key => order.indexOf(String(key)) >>> 0;
  return $prelude.ownKeys(prototype).sort((a, b) => placeOf(a) - placeOf(b));
}
/** Bun calls those. */
function isNativeGetter(o, holder, key) {
  if (!o || $prelude.kindToPrint(o) !== "Native") return false;
  if (key === "_external" && $isSecureContext?.(o)) return true;
  return holder === o ? key === "isTrusted" : isOfBun(holder) && orderOf(holder)?.includes(String(key));
}
/** Bun leaves out a property whose native getter throws. */
function giveResult(sink, key, getter) {
  let value;
  try {
    value = $prelude.apply(getter, sink.object, []);
  } catch {
    return;
  }
  sink.add(key, value);
}
function give(sink, holder, key) {
  const flags = $prelude.flagsOf(holder, key);
  if (flags < 0 || key === "constructor") return;
  if (typeof key === "symbol" && key.description?.startsWith("::bunStatic")) return;
  const value = $prelude.ownValue(holder, key);
  if (!(flags & ACCESSOR)) sink.add(key, value);
  else if (isNativeGetter(sink.object, holder, key)) sink.add(key, $prelude.apply(value[0], sink.object, []));
  else if (isOfBun(holder)) {
    // The engine's errors have "stack" and the like themselves.
    if (holder !== Error.prototype) throw NEEDS_ENGINE;
  } else if (sink.object && (holder !== sink.object || $isOfSQLite?.(holder)) && $isOfLibrary(value[0]))
    giveResult(sink, key, value[0]);
  else sink.addAccessor(key, value[0], value[1]);
}

/** Calls "add" and "addAccessor" of the sink for the enumerable properties, and for all that are inherited. */
function eachProperty(o, sink) {
  const seen = endsWalk(above(o)) ? undefined : { __proto__: null };
  let count = 0;
  let isSlow = false;
  for (let holder = o; holder === o || !endsWalk(holder); holder = above(holder)) {
    const isOwn = holder === o;
    const isBuiltin = !isOwn && isOfBun(holder);
    if (!isOwn && !isBuiltin && $prelude.kindToPrint(holder) !== "Object") throw NEEDS_ENGINE;
    let keys = isBuiltin ? keysOfBuiltin(holder) : namedKeys(holder);
    isSlow ||= !isBuiltin && !isQuick(holder, keys);
    if (!isSlow) {
      let hasAny = isOwn && !keys.length;
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (key === "constructor" || key === Symbol.toStringTag || (!isOwn && (key === "__esModule" || seen[key])))
          continue;
        if (seen) seen[key] = true;
        if (!isOwn || !($prelude.flagsOf(o, key) & UNLISTED)) ((hasAny = true), give(sink, holder, key));
      }
      if (hasAny && count++ >= MAX_HOLDERS) return;
      if (hasAny) continue;
      isSlow = true;
    }
    if (count++ >= MAX_HOLDERS) return;
    if (!isBuiltin) keys = $prelude.ownKeys(holder);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const nearest = holderOf(o, key);
      if (!nearest || seen?.[key]) continue;
      const isUnlisted = $prelude.flagsOf(nearest, key) & UNLISTED;
      if (isUnlisted && (key === "__proto__" || key === Symbol.toStringTag || key === "__esModule")) continue;
      if (seen) seen[key] = true;
      if (!isOwn || !isUnlisted) give(sink, nearest, key);
    }
  }
}
function eachListed(o, keys, sink) {
  for (let i = 0; i < keys.length; i++) if (!($prelude.flagsOf(o, keys[i]) & UNLISTED)) give(sink, o, keys[i]);
}
function eachPropertyInOrder(o, sink) {
  const textOf = key => (typeof key === "symbol" ? (key.description ?? "") : key);
  const keys = $prelude.ownKeys(o).sort((a, b) => (textOf(a) < textOf(b) ? -1 : +(textOf(a) > textOf(b))));
  eachListed(o, keys, sink);
}
/** Those of an array that are no elements. */
function eachAddedProperty(list, sink) {
  const keys = namedKeys(list);
  if (keys.length > 1) keys.sort((a, b) => (typeof a === "symbol") - (typeof b === "symbol"));
  eachListed(list, keys, sink);
}

/** Gives a function that finds the first element at or after an index. A gap may be billions long. */
function elementFinder(list, length) {
  let keys;
  let next = 0;
  return from => {
    // The keys of a long array cost far more than a walk over a short gap.
    for (const end = from + (keys || length < 4096 ? 1 : 16); from < end; from++)
      if (from >= length || $prelude.flagsOf(list, from) >= 0) return from;
    for (keys ??= $prelude.ownKeys(list); next < keys.length && keys[next] !== "length"; next++)
      if (typeof keys[next] === "string" && +keys[next] >= from) return +keys[next];
    return length;
  };
}

/** An iterator can be read only once, and the engine may still have to print the table. */
function rowsOf(table) {
  const isKept = !$isObject(table) || $prelude.isHost(table) || $prelude.kindToPrint(table) === "Map";
  return isKept || typeof table[Symbol.iterator] !== "function" ? table : [...table];
}

module.exports = {
  rowsOf,
  MAX_NESTING,
  ...{ NEEDS_ENGINE, ACCESSOR, UNLISTED, above, ownData, dataOf, namedKeys, nameOf, classNameOf, interfaceOf },
  ...{ eachProperty, eachPropertyInOrder, eachAddedProperty, elementFinder },
};
