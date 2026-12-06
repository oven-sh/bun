"use strict";

const {
  validateAbortSignal,
  validateBoolean,
  validateFunction,
  validateInteger,
  validateObject,
  validateOneOf,
} = require("internal/validators");
const { addAbortListener } = require("internal/abort_listener");
const { kEmptyObject } = require("internal/shared");
const { TIMEOUT_MAX } = require("internal/timers");
const { clearTimeout, setTimeout } = require("node:timers");

interface ThrottleOptions {
  concurrency?: number;
  maxPending?: number;
  overflow?: string;
  signal?: AbortSignal;
  strict?: boolean;
}

type Call = PromiseWithResolvers<unknown> & { args?: unknown[] };

const timerClockMs: () => number = $bindgen("Timer.bind.ts", "timerClockMs");

/**
 * Creates a function that invokes `fn` at most `limit` times per `interval`.
 * @param {Function} fn
 * @param {number} limit
 * @param {number} interval
 * @param {ThrottleOptions} [options]
 * @returns {Function}
 */
function throttle(fn, limit, interval, options: ThrottleOptions = kEmptyObject) {
  validateFunction(fn, "fn");
  validateInteger(limit, "limit", 1);
  validateInteger(interval, "interval", 0, TIMEOUT_MAX);
  validateObject(options, "options");

  const { concurrency = Infinity, maxPending = Infinity, overflow = "queue", signal, strict = false } = options;

  if (concurrency !== Infinity) {
    validateInteger(concurrency, "options.concurrency", 1);
  }
  if (maxPending !== Infinity) {
    validateInteger(maxPending, "options.maxPending", 0);
  }
  validateOneOf(overflow, "options.overflow", ["queue", "drop"]);
  validateAbortSignal(signal, "options.signal");
  validateBoolean(strict, "options.strict");

  if (signal?.aborted) {
    throw $makeAbortError(undefined, { cause: signal!.reason });
  }

  let abortError;
  let activeCount = 0;
  let pendingCalls: Call[] = [];
  let pendingIndex = 0;
  let refed = true;
  let strictIndex = 0;
  let strictTicks: number[] = [];
  let timeout;
  let windowCount = 0;
  let windowStart;

  function pendingCount() {
    return pendingCalls.length - pendingIndex;
  }

  function dequeue() {
    const call = pendingCalls[pendingIndex];
    pendingCalls[pendingIndex++] = undefined!;

    if (pendingIndex === pendingCalls.length) {
      pendingCalls = [];
      pendingIndex = 0;
    } else if (pendingIndex > 1024 && pendingIndex * 2 >= pendingCalls.length) {
      pendingCalls = pendingCalls.slice(pendingIndex);
      pendingIndex = 0;
    }

    return call;
  }

  function rejectPending(error) {
    const calls = pendingCalls;
    const start = pendingIndex;
    pendingCalls = [];
    pendingIndex = 0;
    for (let i = start; i < calls.length; i++) {
      calls[i].reject(error);
    }
  }

  function resetLimiter() {
    strictIndex = 0;
    strictTicks = [];
    windowCount = 0;
    windowStart = undefined;
  }

  function cancelWithError(error) {
    if (timeout !== undefined) {
      clearTimeout(timeout);
      timeout = undefined;
    }
    resetLimiter();
    rejectPending(error);
  }

  function cancel(reason) {
    const error = reason === undefined ? $makeAbortError() : $makeAbortError(undefined, { cause: reason });
    cancelWithError(error);
  }

  function abort() {
    if (abortError === undefined) {
      abortError =
        signal!.reason === undefined ? $makeAbortError() : $makeAbortError(undefined, { cause: signal!.reason });
    }
    cancelWithError(abortError);
  }

  function ref() {
    refed = true;
    timeout?.ref();
    return throttled;
  }

  function unref() {
    refed = false;
    timeout?.unref();
    return throttled;
  }

  function hasImmediateCapacity() {
    if (signal?.aborted || pendingCount() !== 0 || activeCount >= concurrency) {
      return false;
    }

    const now = timerClockMs();
    if (strict) {
      let index = strictIndex;
      while (index < strictTicks.length && now - strictTicks[index] >= interval) {
        index++;
      }
      return strictTicks.length - index < limit;
    }

    return windowStart === undefined || now - windowStart >= interval || windowCount < limit;
  }

  function pruneStrictTicks(now) {
    while (strictIndex < strictTicks.length && now - strictTicks[strictIndex] >= interval) {
      strictIndex++;
    }

    if (strictIndex === strictTicks.length) {
      strictIndex = 0;
      strictTicks = [];
    } else if (strictIndex > 1024 && strictIndex * 2 >= strictTicks.length) {
      strictTicks = strictTicks.slice(strictIndex);
      strictIndex = 0;
    }
  }

  function hasCapacity(now) {
    if (strict) {
      pruneStrictTicks(now);
      return strictTicks.length - strictIndex < limit;
    }

    if (windowStart === undefined || now - windowStart >= interval) {
      windowCount = 0;
      windowStart = now;
    }
    return windowCount < limit;
  }

  function reserve(now) {
    if (strict) {
      strictTicks.push(now);
    } else {
      windowCount++;
    }
  }

  function onSettled() {
    activeCount--;
    drain();
  }

  function invoke(call) {
    activeCount++;
    let resultPromise;
    try {
      resultPromise = Promise.$resolve(fn.$apply(throttled, call.args));
    } catch (error) {
      resultPromise = Promise.$reject(error);
    }
    call.resolve(resultPromise);
    resultPromise.$then(onSettled, onSettled);
  }

  function drop() {
    const promise = Promise.$reject($ERR_THROTTLED("The call was dropped by the throttled function"));
    $pokePromiseAsHandled(promise);
    return promise;
  }

  function schedule() {
    if (timeout !== undefined || pendingCount() === 0 || activeCount >= concurrency) {
      return;
    }

    const now = timerClockMs();
    if (hasCapacity(now)) {
      drain();
      return;
    }

    const delay = strict ? strictTicks[strictIndex] + interval - now : windowStart + interval - now;
    timeout = setTimeout(onTimeout, delay);
    if (!refed) timeout.unref();
  }

  function drain() {
    if (signal?.aborted) {
      abort();
      return;
    }

    while (pendingCount() !== 0 && activeCount < concurrency) {
      const now = timerClockMs();
      if (!hasCapacity(now)) break;
      const call = dequeue();
      reserve(now);
      invoke(call);
    }

    schedule();
  }

  function onTimeout() {
    timeout = undefined;
    drain();
  }

  function throttled(...callArgs) {
    if (signal?.aborted) abort();
    if (abortError !== undefined) return Promise.$reject(abortError);

    const now = timerClockMs();
    const canInvoke = pendingCount() === 0 && activeCount < concurrency && hasCapacity(now);
    if (!canInvoke && (overflow === "drop" || pendingCount() >= maxPending)) {
      return drop();
    }

    const call: Call = Promise.withResolvers();
    call.args = callArgs;

    if (canInvoke) {
      reserve(now);
      invoke(call);
    } else {
      pendingCalls.push(call);
      schedule();
    }

    return call.promise;
  }

  function createFn(value) {
    return {
      __proto__: null,
      configurable: true,
      enumerable: true,
      writable: true,
      value,
    };
  }

  Object.defineProperties(throttled, {
    cancel: createFn(cancel),
    hasImmediateCapacity: createFn(hasImmediateCapacity),
    ref: createFn(ref),
    unref: createFn(unref),
    pending: {
      __proto__: null,
      enumerable: false,
      get() {
        return pendingCount() === 0 ? null : pendingCalls[pendingCalls.length - 1].promise;
      },
    },
    pendingCount: {
      __proto__: null,
      enumerable: false,
      get: pendingCount,
    },
    activeCount: {
      __proto__: null,
      enumerable: false,
      get() {
        return activeCount;
      },
    },
    length: {
      __proto__: null,
      configurable: true,
      value: fn.length,
    },
    name: {
      __proto__: null,
      configurable: true,
      value: fn.name,
    },
  });

  if (signal !== undefined) {
    addAbortListener(signal, abort);
  }

  return throttled;
}

export default throttle;
