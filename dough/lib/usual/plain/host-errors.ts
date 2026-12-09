"use dough";
// In the place of engine/host/js/errors.js
function maker(code, { name }, message) {
  return (...args) => $$coded(name, code, typeof message === "string" ? message : message(...args));
}

function grouped(digits) {
  let rest = "", end = digits.length;
  for (; end >= (digits[0] === "-" ? 5 : 4); end -= 3) rest = "_" + digits.slice(end - 3, end) + rest;
  return digits.slice(0, end) + rest;
}

function amount(v) {
  if (typeof v === "bigint") return (v > 2n ** 32n || v < -(2n ** 32n) ? grouped(`${v}`) : v) + "n";
  return Number.isInteger(v) && Math.abs(v) > 2 ** 32 ? grouped(`${v}`) : typeof v === "string" ? v : $$inspected(v);
}

const kind = name => (name.includes(".") ? "property" : "argument"), subject = name => (name.endsWith(" argument") ? name : `"${name}" ${kind(name)}`);
const ERR_INVALID_ARG_TYPE = maker("ERR_INVALID_ARG_TYPE", TypeError, (name, expected, v) => `The ${subject(name)} must be ${expected}. Received ${$$described(v)}`);
const ERR_INVALID_ARG_VALUE = maker("ERR_INVALID_ARG_VALUE", TypeError, (name, v, why = "is invalid") => `The ${kind(name)} '${name}' ${why}. Received ${$$inspected(v)}`);
const ERR_OUT_OF_RANGE = maker("ERR_OUT_OF_RANGE", RangeError, (name, range, v) => `The value of "${name}" is out of range. It must be ${range}. Received ${amount(v)}`);
const invalidThis = message => binding.coded(new TypeError(message), "ERR_INVALID_THIS");
const expecting = (expected, is) => (v, name) => {
  if (!is(v)) throw ERR_INVALID_ARG_TYPE(name, expected, v);
};

export const exports = {
  maker,
  invalidThis,
  fitting(v) {
    if (typeof v === "string" && v.length > 2 ** 29 && Buffer.byteLength(v) >= 2 ** 31) throw new RangeError("Out of memory");
    return v;
  },
  describe: v => $$described(v),
  ERR_INVALID_ARG_TYPE,
  ERR_INVALID_ARG_VALUE,
  ERR_OUT_OF_RANGE,
  ERR_UNKNOWN_ENCODING: maker("ERR_UNKNOWN_ENCODING", TypeError, name => `Unknown encoding: ${typeof name === "string" ? name : $$inspected(name)}`),
  ERR_ILLEGAL_CONSTRUCTOR: maker("ERR_ILLEGAL_CONSTRUCTOR", TypeError, "Illegal constructor"),
  ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH: maker("ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH", RangeError, "Input buffers must have the same byte length"),
  ERR_INVALID_THIS: maker("ERR_INVALID_THIS", TypeError, name => `Value of "this" must be of type ${name}`),
  ERR_MISSING_ARGS: maker("ERR_MISSING_ARGS", TypeError, name => `The ${name} must be specified`),
  withCode: (code, message) => $$coded(code === "ERR_OUT_OF_RANGE" ? "RangeError" : /^ERR_(INVALID_(ARG|THIS|URL)|MISSING_ARGS|ILLEGAL)/.test(code) ? "TypeError" : "Error", code, message),
  expectFunction: expecting("of type function", v => typeof v === "function"),
  expectString: expecting("of type string", v => typeof v === "string"),
  expectBoolean: expecting("of type boolean", v => typeof v === "boolean"),
  expectObject: expecting("of type object", v => typeof v === "object" && v !== null && !Array.isArray(v)),
  expectArray: expecting("an instance of Array", v => Array.isArray(v)),
  expectNumber(v, name, least = -Infinity, most = Infinity) {
    if (typeof v !== "number") throw ERR_INVALID_ARG_TYPE(name, "of type number", v);
    const bounds = [least > -Infinity && `>= ${least}`, most < Infinity && `<= ${most}`].filter(it => it);
    if (bounds.length > 0 && !(v >= least && v <= most)) throw ERR_OUT_OF_RANGE(name, bounds.join(" && "), v);
    return v;
  },
  expectInteger(v, name, least = Number.MIN_SAFE_INTEGER, most = Number.MAX_SAFE_INTEGER) {
    if (typeof v !== "number") throw ERR_INVALID_ARG_TYPE(name, "of type number", v);
    if (!Number.isInteger(v)) throw ERR_OUT_OF_RANGE(name, "an integer", v);
    if (v < least || v > most) throw ERR_OUT_OF_RANGE(name, `>= ${least} && <= ${most}`, v);
    return v + 0;
  },
  expectOneOf(v, name, allowed) {
    if (!allowed.includes(v)) throw ERR_INVALID_ARG_VALUE(name, v, "must be one of: " + allowed.map(it => (typeof it === "string" ? `'${it}'` : $$inspected(it))).join(", "));
  },
  withoutNew() {},
  waryOfStrangers() {},
  canOnlyCall: (of, name) => invalidThis(`Can only call ${of}.${name} on instances of ${of}`),
  arrange(proto, names) {
    for (const name of names) {
      const how = Object.getOwnPropertyDescriptor(proto, name);
      delete proto[name];
      Object.defineProperty(proto, name, how);
    }
  },
  hiddenField: () => new WeakMap(),
  webInterface(...classes) {
    for (const c of classes) {
      for (const name of Object.getOwnPropertyNames(c)) if (!["length", "name", "prototype"].includes(name)) Object.defineProperty(c, name, { enumerable: true });
      for (const name of Object.getOwnPropertyNames(c.prototype)) if (name !== "constructor") Object.defineProperty(c.prototype, name, { enumerable: true });
      Object.defineProperty(c.prototype, Symbol.toStringTag, { value: c.name, configurable: true });
    }
  },
};
