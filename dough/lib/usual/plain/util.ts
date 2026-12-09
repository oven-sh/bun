"use dough";
const custom = Symbol.for("nodejs.util.promisify.custom");

function mustBeFunction(name, f) {
  if (typeof f !== "function") $$mustBe(name, "of type function", f);
}

function like(original, made) {
  return Object.assign(Object.defineProperties(made, { length: { value: original.length }, name: { value: original.name } }), original);
}

export function promisify(original) {
  mustBeFunction("original", original);
  if (original[custom]) return mustBeFunction("util.promisify.custom", original[custom]), Object.defineProperty(original[custom], custom, { value: original[custom], configurable: true });
  function fn(...args) {
    return new Promise((resolve, reject) => {
      const made = original.call(this, ...args, (e, value) => (e ? reject(e) : resolve(value)));
      if (made instanceof Promise) $$deprecated("Calling promisify on a function that returns a Promise is likely a mistake.", "DEP0174");
    });
  }
  return like(original, Object.defineProperty(fn, custom, { value: fn, configurable: true }));
}
promisify.custom = custom;

export function callbackify(original) {
  mustBeFunction("original", original);
  function callbackified(...args) {
    const done = args.pop();
    mustBeFunction("last argument", done);
    const falsy = reason => Object.assign(new Error("Promise was rejected with a falsy value"), { reason, code: "ERR_FALSY_VALUE_REJECTION" });
    original.apply(this, args).then(
      value => process.nextTick(() => done.call(this, null, value)),
      reason => process.nextTick(() => done.call(this, reason || falsy(reason))),
    );
  }
  like(original, callbackified);
  return Object.defineProperties(callbackified, { length: { value: original.length + 1 }, name: { value: original.name + "Callbackified" } });
}

const warned = new Set();

export function deprecate(f, message, code) {
  let hasWarned = false;
  function deprecated(...args) {
    if (!hasWarned && !warned.has(code)) process.emitWarning(message, "DeprecationWarning", code);
    hasWarned = true;
    if (code !== undefined) warned.add(code);
    return new.target ? Reflect.construct(f, args, new.target) : f.apply(this, args);
  }
  Object.setPrototypeOf(deprecated, f);
  if (f.prototype) deprecated.prototype = f.prototype;
  return deprecated;
}

export function inherits(constructor, base) {
  if (constructor == null) $$mustBe("ctor", "of type function", constructor);
  if (base == null) $$mustBe("superCtor", "of type function", base);
  if (base.prototype === undefined) $$mustBe("superCtor.prototype", "of type object", base.prototype);
  Object.defineProperty(constructor, "super_", { value: base, writable: true, configurable: true });
  Object.setPrototypeOf(constructor.prototype, base.prototype);
}

export function aborted(signal) {
  return signal.aborted ? Promise.resolve() : new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
}

export function debuglog(section) {
  const name = section.toUpperCase(), pattern = (process.env.NODE_DEBUG ?? "").toUpperCase().split(",");
  $$check(!pattern.some(it => it === name || it.includes("*")));
  return function debuglog() {};
}
export { debuglog as debug };

export const isArray = x => Array.isArray(x), isBoolean = x => typeof x === "boolean", isBuffer = x => Buffer.isBuffer(x), isNull = x => x === null, isNullOrUndefined = x => x == null;
export const isNumber = x => typeof x === "number", isString = x => typeof x === "string", isSymbol = x => typeof x === "symbol", isUndefined = x => x === undefined, isRegExp = x => x instanceof RegExp;
export const isObject = x => typeof x === "object" && x !== null, isDate = x => x instanceof Date, isError = x => x instanceof Error, isFunction = x => typeof x === "function";
export const isPrimitive = x => x === null || (typeof x !== "object" && typeof x !== "function");
