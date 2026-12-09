"use strict";
// How Bun converts what is declared in a `*.bind.ts`, for what is not translated
const { isAnyArrayBuffer, isProxy, isStringObject } = require("internal/types");

const invalid = message => binding.coded(new TypeError(message), "ERR_INVALID_ARG_TYPE");
const isText = v => typeof v === "string" || isStringObject(v);
const isBuffer = v => ArrayBuffer.isView(v) || isAnyArrayBuffer(v);

function text(v, name) {
  if (!isText(v)) throw invalid(name + " must be a string");
  return `${v}`;
}

/** What `Object.prototype` has does not count. */
function member(object, name) {
  for (let it = Object(object) === object ? object : null; it !== null && it !== Object.prototype; it = Object.getPrototypeOf(it))
    if (Object.hasOwn(it, name) || isProxy(it)) return object[name];
}

/** None if it is detached */
function bytes(v) {
  if (v.byteLength === 0) return Buffer.alloc(0);
  return ArrayBuffer.isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : Buffer.from(v);
}

function withLengths(object, lengths) {
  for (const name of Object.keys(lengths)) Object.defineProperty(object[name], "length", { __proto__: null, value: lengths[name] });
  return object;
}

function wrongThis(name, v) {
  const received = v === undefined ? "" : ", but received " + require("internal/errors").describe(v);
  return binding.coded(new TypeError(`Expected this to be instanceof ${name}${received}`), "ERR_INVALID_THIS");
}

const wrongHolder = (name, key) => new TypeError(`The ${name}.${key} getter can only be used on instances of ${name}`);

/** The members look at their receiver first. */
function guardMembers({ name, prototype }, isOne, attributes, wrongForAccessor = (key, v) => wrongHolder(name, key)) {
  const guarded = (f, wrong) => {
    if (f === undefined) return;
    const { [f.name]: checked } = {
      [f.name]() {
        if (!isOne(this)) throw wrong(this);
        return f.apply(this, arguments);
      },
    };
    return Object.defineProperty(checked, "length", { __proto__: null, value: f.length });
  };
  for (const [key, d] of Object.entries(Object.getOwnPropertyDescriptors(prototype))) {
    const { value, get, set } = { __proto__: null, ...d };
    const wrong = value ? v => wrongThis(name, v) : v => wrongForAccessor(key, v);
    const parts = value ? { value: guarded(value, wrong) } : { get: guarded(get, wrong), set: guarded(set, wrong) };
    if (key !== "constructor") Object.defineProperty(prototype, key, { __proto__: null, ...parts, ...attributes });
  }
}

/** Makes a class look like one that is declared. */
function declaredClass(c, length = 0) {
  const { name, prototype } = c;
  const constructor = function Declared(...given) {
    if (new.target === constructor) return new c(...given);
    if (new.target) return Reflect.construct(c, given, new.target);
    throw binding.coded(new TypeError(`${name} constructor cannot be invoked without 'new'`), "ERR_ILLEGAL_CONSTRUCTOR");
  };
  Object.defineProperties(constructor, { length: { __proto__: null, value: length }, name: { __proto__: null, value: name } });
  for (const [from, to] of [[c, constructor], [prototype, prototype]]) {
    for (const key of Object.getOwnPropertyNames(from)) {
      if (key === "constructor" || (from === c && ["length", "name", "prototype"].includes(key))) continue;
      Object.defineProperty(to, key, { __proto__: null, ...Object.getOwnPropertyDescriptor(from, key), enumerable: true, configurable: false });
    }
  }
  Object.defineProperty(constructor, "prototype", { __proto__: null, value: prototype, writable: false, configurable: false });
  delete prototype.constructor;
  Object.defineProperty(prototype, "constructor", { __proto__: null, value: constructor, writable: true, configurable: true });
  Object.defineProperty(prototype, Symbol.toStringTag, { __proto__: null, value: name, configurable: true });
  Object.defineProperty(prototype, binding.cloneAs, { __proto__: null, value() {} });
  binding.showValues(prototype);
  return constructor;
}

module.exports = { bytes, declaredClass, guardMembers, invalid, isBuffer, isText, member, text, withLengths, wrongHolder, wrongThis };
