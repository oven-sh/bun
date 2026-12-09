// From Bun's src/js/node/timers.promises by tools/port-node.ts
"use strict";
const { $makeAbortError } = require("internal/node-natives");
var { validateBoolean, validateAbortSignal, validateObject, validateNumber } = require("internal/bun/validators"), { resistStopPropagation } = require("internal/bun/shared"), symbolAsyncIterator = Symbol.asyncIterator, { setImmediate: setImmediateGlobal, setTimeout: setTimeoutGlobal, setInterval: setIntervalGlobal, clearImmediate: clearImmediateGlobal, clearTimeout: clearTimeoutGlobal, clearInterval: clearIntervalGlobal } = globalThis;
function asyncIterator({ next: nextFunction, return: returnFunction }) {
  let result = {};
  if (typeof nextFunction === "function")
    result.next = nextFunction;
  if (typeof returnFunction === "function")
    result.return = returnFunction;
  return result[symbolAsyncIterator] = function() {
    return this;
  }, result;
}
function setTimeout(after = 1, value, options = {}) {
  let arguments_ = [].concat(value ?? []);
  try {
    if (typeof after != "number")
      validateNumber(after, "delay");
  } catch (error) {
    return Promise.reject(error);
  }
  try {
    validateObject(options, "options");
  } catch (error) {
    return Promise.reject(error);
  }
  let { signal, ref: reference = !0 } = options;
  try {
    validateAbortSignal(signal, "options.signal");
  } catch (error) {
    return Promise.reject(error);
  }
  try {
    validateBoolean(reference, "options.ref");
  } catch (error) {
    return Promise.reject(error);
  }
  if (signal?.aborted)
    return Promise.reject($makeAbortError(void 0, { cause: signal.reason }));
  let onCancel, returnValue = new Promise((resolve, reject) => {
    let timeout = setTimeoutGlobal(() => resolve(value), after, ...arguments_);
    if (!reference)
      timeout?.unref?.();
    if (signal)
      onCancel = () => {
        clearTimeoutGlobal(timeout), reject($makeAbortError(void 0, { cause: signal.reason }));
      }, signal.addEventListener("abort", onCancel, resistStopPropagation({ __proto__: null }));
  });
  return typeof onCancel < "u" ? returnValue.finally(() => signal.removeEventListener("abort", onCancel)) : returnValue;
}
function setImmediate(value, options = {}) {
  try {
    validateObject(options, "options");
  } catch (error) {
    return Promise.reject(error);
  }
  let { signal, ref: reference = !0 } = options;
  try {
    validateAbortSignal(signal, "options.signal");
  } catch (error) {
    return Promise.reject(error);
  }
  try {
    validateBoolean(reference, "options.ref");
  } catch (error) {
    return Promise.reject(error);
  }
  if (signal?.aborted)
    return Promise.reject($makeAbortError(void 0, { cause: signal.reason }));
  let onCancel, returnValue = new Promise((resolve, reject) => {
    let immediate = setImmediateGlobal(() => resolve(value));
    if (!reference)
      immediate?.unref?.();
    if (signal)
      onCancel = () => {
        clearImmediateGlobal(immediate), reject($makeAbortError(void 0, { cause: signal.reason }));
      }, signal.addEventListener("abort", onCancel, resistStopPropagation({ __proto__: null }));
  });
  return typeof onCancel < "u" ? returnValue.finally(() => signal.removeEventListener("abort", onCancel)) : returnValue;
}
function setInterval(after = 1, value, options = {}) {
  try {
    if (typeof after != "number")
      validateNumber(after, "delay");
  } catch (error) {
    return asyncIterator({
      next: function() {
        return Promise.reject(error);
      }
    });
  }
  try {
    validateObject(options, "options");
  } catch (error) {
    return asyncIterator({
      next: function() {
        return Promise.reject(error);
      }
    });
  }
  let { signal, ref: reference = !0 } = options;
  try {
    validateAbortSignal(signal, "options.signal");
  } catch (error) {
    return asyncIterator({
      next: function() {
        return Promise.reject(error);
      }
    });
  }
  try {
    validateBoolean(reference, "options.ref");
  } catch (error) {
    return asyncIterator({
      next: function() {
        return Promise.reject(error);
      }
    });
  }
  if (signal?.aborted)
    return asyncIterator({
      next: function() {
        return Promise.reject($makeAbortError(void 0, { cause: signal.reason }));
      }
    });
  let onCancel, interval;
  try {
    let notYielded = 0, callback;
    if (interval = setIntervalGlobal(() => {
      if (notYielded++, callback)
        callback(), callback = void 0;
    }, after), !reference)
      interval?.unref?.();
    if (signal)
      onCancel = () => {
        if (clearIntervalGlobal(interval), callback)
          callback(), callback = void 0;
      }, signal.addEventListener("abort", onCancel, resistStopPropagation({ __proto__: null, once: !0 }));
    return asyncIterator({
      next: function() {
        return new Promise((resolve, reject) => {
          if (!signal?.aborted)
            if (notYielded === 0)
              callback = resolve;
            else
              resolve();
          else if (notYielded === 0)
            reject($makeAbortError(void 0, { cause: signal.reason }));
          else
            resolve();
        }).then(() => {
          if (notYielded > 0)
            return notYielded = notYielded - 1, { done: !1, value };
          else if (signal?.aborted)
            throw $makeAbortError(void 0, { cause: signal.reason });
          return { done: !0 };
        });
      },
      return: function() {
        return clearIntervalGlobal(interval), signal?.removeEventListener("abort", onCancel), Promise.resolve({});
      }
    });
  } catch {
    return asyncIterator({
      next: function() {
        clearIntervalGlobal(interval), signal?.removeEventListener("abort", onCancel);
      }
    });
  }
}
var in_default = {
  setTimeout,
  setImmediate,
  setInterval,
  scheduler: {
    wait: (delay, options) => setTimeout(delay, void 0, options),
    yield: setImmediate
  }
};
module.exports = in_default;

// From src/js/node/timers.promises.ts:
// Hardcoded module "node:timers/promises"
// https://github.com/niksy/isomorphic-timers-promises/blob/master/index.js
