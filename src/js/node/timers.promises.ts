// Hardcoded module "node:timers/promises"
// https://github.com/niksy/isomorphic-timers-promises/blob/master/index.js

const { validateBoolean, validateAbortSignal, validateObject, validateNumber } = require("internal/validators");
const { resistStopPropagation } = require("internal/shared");

const symbolAsyncIterator = Symbol.asyncIterator;
const setImmediateGlobal = globalThis.setImmediate;
const setTimeoutGlobal = globalThis.setTimeout;
const setIntervalGlobal = globalThis.setInterval;
const clearImmediateGlobal = globalThis.clearImmediate;
const clearTimeoutGlobal = globalThis.clearTimeout;
const clearIntervalGlobal = globalThis.clearInterval;

interface TimerOptions {
  signal?: AbortSignal;
  ref?: boolean;
}

interface TimerAsyncIteratorMethods {
  next?: () => unknown;
  return?: () => unknown;
}

interface TimerAsyncIterator extends TimerAsyncIteratorMethods {
  [Symbol.asyncIterator]?(): this;
}

function asyncIterator({ next: nextFunction, return: returnFunction }: TimerAsyncIteratorMethods) {
  const result: TimerAsyncIterator = {};
  if (typeof nextFunction === "function") {
    result.next = nextFunction;
  }
  if (typeof returnFunction === "function") {
    result.return = returnFunction;
  }
  result[symbolAsyncIterator] = function () {
    return this;
  };

  return result;
}

function setTimeout(after = 1, value?, options: TimerOptions = {}) {
  const arguments_ = [].concat(value ?? []);
  try {
    // If after is a number, but an invalid one (too big, Infinity, NaN), we only want to emit a
    // warning, not throw an error. So we can't call validateNumber as that will throw if the number
    // is outside of a given range.
    if (typeof after != "number") {
      validateNumber(after, "delay");
    }
  } catch (error) {
    return Promise.$reject(error);
  }
  try {
    validateObject(options, "options");
  } catch (error) {
    return Promise.$reject(error);
  }
  const { signal, ref: reference = true } = options;
  try {
    validateAbortSignal(signal, "options.signal");
  } catch (error) {
    return Promise.$reject(error);
  }
  try {
    validateBoolean(reference, "options.ref");
  } catch (error) {
    return Promise.$reject(error);
  }
  if (signal?.aborted) {
    return Promise.$reject($makeAbortError(undefined, { cause: signal.reason }));
  }
  let onCancel: (() => void) | undefined;
  const returnValue = new Promise((resolve, reject) => {
    const timeout = setTimeoutGlobal(() => resolve(value), after, ...arguments_);
    if (!reference) {
      timeout?.unref?.();
    }
    if (signal) {
      onCancel = () => {
        clearTimeoutGlobal(timeout);
        reject($makeAbortError(undefined, { cause: signal.reason }));
      };
      signal.addEventListener("abort", onCancel, resistStopPropagation({ __proto__: null }));
    }
  });
  return typeof onCancel !== "undefined"
    ? returnValue.finally(() => signal!.removeEventListener("abort", onCancel!))
    : returnValue;
}

function setImmediate(value?, options: TimerOptions = {}) {
  try {
    validateObject(options, "options");
  } catch (error) {
    return Promise.$reject(error);
  }
  const { signal, ref: reference = true } = options;
  try {
    validateAbortSignal(signal, "options.signal");
  } catch (error) {
    return Promise.$reject(error);
  }
  try {
    validateBoolean(reference, "options.ref");
  } catch (error) {
    return Promise.$reject(error);
  }
  if (signal?.aborted) {
    return Promise.$reject($makeAbortError(undefined, { cause: signal.reason }));
  }
  let onCancel: (() => void) | undefined;
  const returnValue = new Promise((resolve, reject) => {
    const immediate: NodeJS.Immediate = setImmediateGlobal(() => resolve(value));
    if (!reference) {
      immediate?.unref?.();
    }
    if (signal) {
      onCancel = () => {
        clearImmediateGlobal(immediate);
        reject($makeAbortError(undefined, { cause: signal.reason }));
      };
      signal.addEventListener("abort", onCancel, resistStopPropagation({ __proto__: null }));
    }
  });
  return typeof onCancel !== "undefined"
    ? returnValue.finally(() => signal!.removeEventListener("abort", onCancel!))
    : returnValue;
}

function setInterval(after = 1, value?, options: TimerOptions = {}) {
  /* eslint-disable no-undefined, no-unreachable-loop, no-loop-func */
  try {
    // If after is a number, but an invalid one (too big, Infinity, NaN), we only want to emit a
    // warning, not throw an error. So we can't call validateNumber as that will throw if the number
    // is outside of a given range.
    if (typeof after != "number") {
      validateNumber(after, "delay");
    }
  } catch (error) {
    return asyncIterator({
      next: function () {
        return Promise.$reject(error);
      },
    });
  }
  try {
    validateObject(options, "options");
  } catch (error) {
    return asyncIterator({
      next: function () {
        return Promise.$reject(error);
      },
    });
  }
  const { signal, ref: reference = true } = options;
  try {
    validateAbortSignal(signal, "options.signal");
  } catch (error) {
    return asyncIterator({
      next: function () {
        return Promise.$reject(error);
      },
    });
  }
  try {
    validateBoolean(reference, "options.ref");
  } catch (error) {
    return asyncIterator({
      next: function () {
        return Promise.$reject(error);
      },
    });
  }
  if (signal?.aborted) {
    return asyncIterator({
      next: function () {
        return Promise.$reject($makeAbortError(undefined, { cause: signal.reason }));
      },
    });
  }

  let onCancel: (() => void) | undefined, interval: NodeJS.Timeout | undefined;

  try {
    let notYielded = 0;
    let callback: (() => void) | undefined;
    // Another thread can call `next()`. Waking it without a tick would end its loop, so the two change together.
    const wake = USES_THREADS
      ? (ticks: number) => {
          require("internal/threads").lock(options);
          notYielded += ticks;
          const waiting = callback;
          callback = undefined;
          require("internal/threads").unlock(options);
          waiting?.();
        }
      : (undefined as never);
    interval = setIntervalGlobal(() => {
      if (USES_THREADS) return wake(1);
      notYielded++;
      if (callback) {
        callback();
        callback = undefined;
      }
    }, after);
    if (!reference) {
      interval?.unref?.();
    }
    if (signal) {
      onCancel = () => {
        clearIntervalGlobal(interval);
        if (USES_THREADS) return wake(0);
        if (callback) {
          callback();
          callback = undefined;
        }
      };
      signal.addEventListener("abort", onCancel, resistStopPropagation({ __proto__: null, once: true }));
    }

    const removeAbortListener =
      USES_THREADS && signal
        ? require("internal/threads").onThisThread(() => signal.removeEventListener("abort", onCancel!))
        : undefined;

    return asyncIterator({
      next: function () {
        return new Promise<void>((resolve, reject) => {
          if (!signal?.aborted) {
            if (USES_THREADS) {
              require("internal/threads").lock(options);
              const hasTick = notYielded > 0;
              if (!hasTick) callback = resolve;
              require("internal/threads").unlock(options);
              if (hasTick || signal?.aborted) resolve();
            } else if (notYielded === 0) {
              callback = resolve;
            } else {
              resolve();
            }
          } else if (notYielded === 0) {
            reject($makeAbortError(undefined, { cause: signal.reason }));
          } else {
            resolve();
          }
        }).then(() => {
          if (notYielded > 0) {
            if (USES_THREADS) require("internal/threads").lock(options);
            notYielded = notYielded - 1;
            if (USES_THREADS) require("internal/threads").unlock(options);
            return { done: false, value: value };
          } else if (signal?.aborted) {
            throw $makeAbortError(undefined, { cause: signal.reason });
          }
          return { done: true };
        });
      },
      return: function () {
        clearIntervalGlobal(interval);
        if (USES_THREADS) removeAbortListener?.();
        else signal?.removeEventListener("abort", onCancel!);
        return Promise.$resolve({});
      },
    });
  } catch {
    return asyncIterator({
      next: function () {
        clearIntervalGlobal(interval);
        signal?.removeEventListener("abort", onCancel!);
      },
    });
  }
}

export default {
  setTimeout,
  setImmediate,
  setInterval,
  scheduler: {
    wait: (delay, options) => setTimeout(delay, undefined, options),
    yield: setImmediate,
  },
};
