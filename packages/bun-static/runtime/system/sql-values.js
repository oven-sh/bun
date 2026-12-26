// Tells the objects apart that can be parameters of Postgres and MySQL, as their JSType does in Bun.
const { bytesOf } = require("./databases");

const [PLAIN, LIST, TEXT, DATE, BYTES, INTEGERS, NUMBER, BOOLEAN, FUNCTION, OTHER] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

const { getPrototypeOf, hasOwn } = Object;
const { getTime, toISOString } = Date.prototype;
const { stringify } = JSON;
const types = () => require("node:util/types");
const isProxy = x => !!$prelude.partsOfProxy(x) || ($prelude.isHost(x) && types().isProxy(x));

/** Whether it has only classes of the program above it. Most built-in ones give their objects a type of their own. */
function isOfProgram(x) {
  if (types().isArgumentsObject(x)) return false;
  for (; x && x !== Object.prototype; x = getPrototypeOf(x))
    if (isProxy(x) || $prelude.isNative(x) || types().isModuleNamespaceObject(x)) return false;
  return true;
}

function kindOf(x) {
  if (typeof x === "symbol" || isProxy(x)) return OTHER;
  if (typeof x === "function") return FUNCTION;
  if (Array.isArray(x)) return LIST;
  if (ArrayBuffer.isView(x)) return !$prelude.tellsItsLength(x) && types().isInt32Array(x) ? INTEGERS : BYTES;
  const is = types();
  if (is.isGeneratorObject(x)) return OTHER;
  if (is.isDate(x)) return DATE;
  if (is.isAnyArrayBuffer(x)) return BYTES;
  if (is.isBoxedPrimitive(x))
    return is.isStringObject(x) ? TEXT : is.isNumberObject(x) ? NUMBER : is.isBooleanObject(x) ? BOOLEAN : PLAIN;
  if (isOfProgram(x) || is.isNativeError(x)) return PLAIN;
  return !(x instanceof URL) && $engineNative("postgres.bind.ts:binding").isIndexable(x) ? PLAIN : OTHER;
}

/** Other than that of Object.prototype. */
function hasToString(x) {
  for (let o = x; o && (o === x || o !== Object.prototype); o = getPrototypeOf(o))
    if (isProxy(o) || hasOwn(o, "toString")) return typeof x.toString === "function";
  return false;
}
const timeOf = date => Reflect.apply(getTime, date, []);
const isoTextOf = date => Reflect.apply(toISOString, date, []);
const jsonOf = x => stringify(x) ?? "";

module.exports = {
  PLAIN,
  LIST,
  TEXT,
  DATE,
  BYTES,
  INTEGERS,
  NUMBER,
  BOOLEAN,
  FUNCTION,
  OTHER,
  bytesOf,
  hasToString,
  isoTextOf,
  jsonOf,
  kindOf,
  timeOf,
};
