// From Bun's src/js/internal/promisify by tools/port-node.ts
"use strict";
const { $isPromise } = require("internal/node-natives");
var kCustomPromisifiedSymbol = Symbol.for("nodejs.util.promisify.custom"), { validateFunction } = require("internal/bun/validators"), { kCustomPromisifyArgsSymbol } = require("internal/bun/shared");
function defineCustomPromisify(target, callback) {
  return Object.defineProperty(target, kCustomPromisifiedSymbol, {
    value: callback,
    configurable: !0
  }), callback;
}
function defineCustomPromisifyArgs(target, args) {
  return Object.defineProperty(target, kCustomPromisifyArgsSymbol, {
    value: args,
    enumerable: !1
  }), args;
}
var promisify = function promisify(original) {
  validateFunction(original, "original");
  let custom = original[kCustomPromisifiedSymbol];
  if (custom)
    return validateFunction(custom, "custom"), defineCustomPromisify(custom, custom);
  let callbackArgs = original[kCustomPromisifyArgsSymbol];
  function fn(...originalArgs) {
    let { promise, resolve, reject } = Promise.withResolvers();
    try {
      let maybePromise = original.apply(this, [
        ...originalArgs,
        function(err, ...values) {
          if (err)
            return reject(err);
          if (callbackArgs !== void 0 && values.length > 1) {
            let result = {};
            for (let i = 0;i < callbackArgs.length; i++)
              result[callbackArgs[i]] = values[i];
            resolve(result);
          } else
            resolve(values[0]);
        }
      ]);
      if ($isPromise(maybePromise))
        process.emitWarning("Calling promisify on a function that returns a Promise is likely a mistake.", "DeprecationWarning", "DEP0174");
    } catch (err) {
      reject(err);
    }
    return promise;
  }
  return Object.setPrototypeOf(fn, Object.getPrototypeOf(original)), defineCustomPromisify(fn, fn), Object.defineProperties(fn, Object.getOwnPropertyDescriptors(original));
};
promisify.custom = kCustomPromisifiedSymbol;
var in_default = {
  defineCustomPromisifyArgs,
  promisify
};
module.exports = in_default;
