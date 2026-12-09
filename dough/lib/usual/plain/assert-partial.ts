"use dough";
import { AssertionError } from "node:assert";
import { isDeepStrictEqual } from "node:util";

const isObject = x => typeof x === "object" && x !== null, tagOf = x => Object.prototype.toString.call(x);
const keysOf = x => [...Object.keys(x), ...Object.getOwnPropertySymbols(x).filter(key => Object.prototype.propertyIsEnumerable.call(x, key))];

function inOrder(all, wanted, seen) {
  let at = 0;
  for (const it of wanted) {
    while (at < all.length && !covers(all[at], it, seen)) at++;
    if (at++ >= all.length) return false;
  }
  return true;
}

/** Each of `wanted` needs one of its own. */
function inAnyOrder(all, wanted, seen) {
  return wanted.every(it => {
    const at = all.findIndex(other => covers(other, it, seen));
    return at >= 0 && all.splice(at, 1);
  });
}

function covers(a, b, seen) {
  if (!isObject(a) || !isObject(b)) return Object.is(a, b);
  if (a === b || seen.get(a) === b) return true;
  if (tagOf(a) !== tagOf(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  const isList = Array.isArray(b) || (ArrayBuffer.isView(b) && !(b instanceof DataView));
  if (b instanceof Date || b instanceof RegExp || b instanceof URL) return isDeepStrictEqual(a, b);
  $$check(["Object", "Array", "Error", "Map", "Set"].includes(tagOf(b).slice(8, -1)) || isList);
  seen.set(a, b);
  const has = key => covers(a[key], b[key], seen), named = keysOf(b).filter(key => !isList || typeof key === "symbol" || `${key >>> 0}` !== key);
  const isError = b instanceof Error && !["message", "name", "cause", "errors"].every(key => b[key] === undefined || (key === "message" && b[key] === "") || has(key));
  const inside = isList ? inOrder(a, b, seen) : b instanceof Map || b instanceof Set ? inAnyOrder([...a], [...b], seen) : !isError;
  const fits = inside && named.every(key => Object.prototype.propertyIsEnumerable.call(a, key) && has(key));
  seen.delete(a);
  return fits;
}

export function partialDeepStrictEqual(actual, expected, message) {
  if (covers(actual, expected, new Map())) return;
  throw message instanceof Error ? message : new AssertionError({ actual, expected, message, operator: "partialDeepStrictEqual" });
}
