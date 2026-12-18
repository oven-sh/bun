// Comparing and copying graphs of objects. Each gives up at what only the engine knows.

const types = require("node:util/types");
const UNKNOWN = Symbol();
const isListed = (o, key) => Object.prototype.propertyIsEnumerable.call(o, key);
function kindOf(o) {
  if (types.isProxy(o) || $prelude.isNative(o)) return;
  if (Array.isArray(o)) return "Array";
  if (types.isTypedArray(o)) return "TypedArray";
  const tag = Object.prototype.toString.call(o).slice(8, -1);
  if (tag === "Object") return Symbol.toStringTag in o || types.isBoxedPrimitive(o) ? undefined : tag;
  if (tag === "ArrayBuffer" && types.isArrayBuffer(o)) return "ArrayBuffer";
  if (tag === "Map" && types.isMap(o)) return "Map";
  if (tag === "Set" && types.isSet(o)) return "Set";
  if (tag === "Date" && types.isDate(o)) return "Date";
  if (tag === "RegExp" && types.isRegExp(o)) return "RegExp";
}
function keysOf(o) {
  const keys = Object.keys(o);
  for (const key of Object.getOwnPropertySymbols(o)) if (isListed(o, key)) keys.push(key);
  return keys;
}
const hasSameBytes = (a, b) => $sys.bytesOrder(a, 0, a.byteLength, b, 0, b.byteLength) === 0;

/** Undefined if it gives up. */
function areEqual(a, b, isStrict, depth = 0) {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const [kind, other] = [kindOf(a), kindOf(b)];
  if (!kind || !other || depth > 200) return;
  if (kind !== other) return kind === "Array" || other === "Array" || isStrict ? false : undefined;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b) && (isStrict || kind !== "Object")) return;
  if (isStrict && [a, b].some(o => Object.hasOwn(o, "constructor") && !isListed(o, "constructor"))) return;
  let isSame = true;
  const differ = (x, y) => !(isSame = areEqual(x, y, isStrict, depth + 1));
  if (kind === "TypedArray") {
    if (a[Symbol.toStringTag].startsWith("Float")) return;
    if (!hasSameBytes(a, b)) return false;
    return !isStrict || (keysOf(a).length === a.length && keysOf(b).length === b.length) || undefined;
  }
  const [keys, others] = [keysOf(a), keysOf(b)];
  if (
    kind !== "Object" &&
    (kind === "Array" ? keys.length !== a.length || others.length !== b.length : keys.length || others.length)
  )
    return;
  if (kind === "Date") return a.getTime() === b.getTime() || (isNaN(a) ? undefined : false);
  if (kind === "RegExp")
    return a.source === b.source && a.flags === b.flags && (a.lastIndex === b.lastIndex || undefined);
  if (kind === "ArrayBuffer") return hasSameBytes(new Uint8Array(a), new Uint8Array(b));
  if (kind === "Map" || kind === "Set") {
    if (a.size !== b.size) return false;
    for (const [key, value] of a.entries())
      if (!b.has(key) ? !(isSame = false) : kind === "Map" && differ(value, b.get(key)))
        return $isObject(key) ? undefined : isSame;
    return true;
  }
  if (isStrict && keys.length !== others.length) return false;
  if (
    !isStrict &&
    kind === "Object" &&
    [a, b].some(o => (Object.getPrototypeOf(o) ?? Object.prototype) !== Object.prototype)
  )
    return;
  if (kind === "Array" && a.length !== b.length)
    return (a.length > b.length ? a : b).at(-1) === undefined ? undefined : false;
  for (const key of keys)
    if (
      isListed(b, key)
        ? differ(a[key], b[key])
        : (isStrict || a[key] !== undefined) && !(isSame = key in b ? undefined : false)
    )
      return isSame;
  return others.every(key => isListed(a, key) || b[key] === undefined);
}
$provide("Bun.deepEquals", function deepEquals(...args) {
  const found =
    args.length > 1 && (args[2] === undefined || typeof args[2] === "boolean")
      ? areEqual(args[0], args[1], args[2])
      : undefined;
  return found ?? $prelude.engine("read", $inEngine("Bun.deepEquals"), undefined, ...args);
});

function copyOf(x, copies, depth) {
  if (typeof x === "function" || typeof x === "symbol" || depth > 39990) throw UNKNOWN;
  const known = $isObject(x) ? copies.get(x) : x;
  if (known || !$isObject(x)) return known;
  const inner = value => copyOf(value, copies, depth + 1);
  const keep = copy => (copies.set(x, copy), copy);
  const kind = kindOf(x);
  if (!kind || (kind === "ArrayBuffer" && x.detached)) throw UNKNOWN;
  if (kind === "Date") return keep(new Date(x));
  if (kind === "RegExp") return keep(new RegExp(x.source, x.flags));
  if (kind === "ArrayBuffer") return keep(x.slice(0));
  if (kind === "TypedArray") {
    const name = x[Symbol.toStringTag];
    if (name && !Object.hasOwn(x, "length")) return keep(new globalThis[name](inner(x.buffer), x.byteOffset, x.length));
    const real = key => Reflect.get(Int8Array.prototype, key, x);
    return keep(new globalThis[real(Symbol.toStringTag)](inner(real("buffer")), real("byteOffset"), real("length")));
  }
  const copy = keep(kind === "Map" ? new Map() : kind === "Set" ? new Set() : kind === "Array" ? Array(x.length) : {});
  if (kind === "Map") Map.prototype.forEach.call(x, (value, key) => copy.set(inner(key), inner(value)));
  else if (kind === "Set") Set.prototype.forEach.call(x, value => copy.add(inner(value)));
  for (const key of Object.keys(x))
    if (!Object.hasOwn(x, key)) continue;
    else if (!(key in copy)) copy[key] = inner(x[key]);
    else
      Object.defineProperty(copy, key, {
        __proto__: null,
        value: inner(x[key]),
        writable: true,
        enumerable: true,
        configurable: true,
      });
  return copy;
}
/** The copy is in an array. */
function clone(x) {
  try {
    return [copyOf(x, new Map(), 0)];
  } catch (error) {
    if (error !== UNKNOWN) throw error;
  }
}

module.exports = { areEqual, clone };
