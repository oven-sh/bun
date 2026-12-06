"use strict";

const {
  validateAbortSignal,
  validateBoolean,
  validateFunction,
  validateInteger,
  validateObject,
} = require("internal/validators");
const { addAbortListener } = require("internal/abort_listener");
const { kEmptyObject } = require("internal/shared");
const { TIMEOUT_MAX } = require("internal/timers");
const { clearTimeout, setTimeout } = require("node:timers");

interface DebounceOptions {
  leading?: boolean;
  rejectOnCancel?: boolean;
  signal?: AbortSignal;
}

type Call = PromiseWithResolvers<unknown>;

/**
 * Creates a function that delays calling `fn` until `wait` milliseconds have
 * elapsed since its most recent invocation.
 * @param {Function} fn
 * @param {number} wait
 * @param {DebounceOptions} [options]
 * @returns {Function}
 */
function debounce(fn, wait, options: DebounceOptions = kEmptyObject) {
  validateFunction(fn, "fn");
  validateInteger(wait, "wait", 0, TIMEOUT_MAX);
  validateObject(options, "options");

  const { leading = false, rejectOnCancel = false, signal } = options;

  validateBoolean(leading, "options.leading");
  validateBoolean(rejectOnCancel, "options.rejectOnCancel");
  validateAbortSignal(signal, "options.signal");

  if (signal?.aborted) {
    throw $makeAbortError(undefined, { cause: signal!.reason });
  }

  let args;
  let abortError;
  let pendingCalls: Call[] = [];
  let refed = true;
  let timeout;

  function rejectPending(error) {
    const calls = pendingCalls;
    pendingCalls = [];
    for (let i = 0; i < calls.length; i++) {
      calls[i].reject(error);
    }
  }

  function cancelWithError(error) {
    if (timeout === undefined) return;
    clearTimeout(timeout);
    timeout = undefined;
    args = undefined;
    rejectPending(error);
  }

  function cancel(reason) {
    if (timeout === undefined) return;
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
    return debounced;
  }

  function unref() {
    refed = false;
    timeout?.unref();
    return debounced;
  }

  function invoke(callArgs, calls) {
    if (signal?.aborted) {
      abort();
      for (let i = 0; i < calls.length; i++) {
        calls[i].reject(abortError);
      }
      return;
    }

    let result;
    try {
      result = fn.$apply(debounced, callArgs);
    } catch (error) {
      for (let i = 0; i < calls.length; i++) {
        calls[i].reject(error);
      }
      return;
    }

    for (let i = 0; i < calls.length; i++) {
      calls[i].resolve(result);
    }
  }

  function invokePending() {
    const callArgs = args;
    args = undefined;
    const calls = pendingCalls;
    pendingCalls = [];
    if (calls.length !== 0) invoke(callArgs, calls);
  }

  function onTimeout() {
    timeout = undefined;
    invokePending();
  }

  function flush() {
    if (pendingCalls.length === 0) return;

    clearTimeout(timeout);
    timeout = undefined;
    invokePending();
  }

  function debounced(...callArgs) {
    if (signal?.aborted) abort();
    if (abortError !== undefined) return Promise.$reject(abortError);

    const invokeNow = leading && timeout === undefined;
    if (timeout !== undefined) {
      const { length } = pendingCalls;
      if (length !== 0) {
        $pokePromiseAsHandled(pendingCalls[length - 1].promise);
        if (rejectOnCancel) {
          rejectPending($makeAbortError("The debounced call was superseded"));
        }
      }
      timeout.refresh();
    } else {
      timeout = setTimeout(onTimeout, wait);
      if (!refed) timeout.unref();
    }

    if (signal?.aborted) {
      abort();
      return Promise.$reject(abortError);
    }

    const call = Promise.withResolvers();
    if (invokeNow) {
      invoke(callArgs, [call]);
    } else {
      pendingCalls.push(call);
      args = callArgs;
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

  Object.defineProperties(debounced, {
    cancel: createFn(cancel),
    flush: createFn(flush),
    ref: createFn(ref),
    unref: createFn(unref),
    pending: {
      __proto__: null,
      enumerable: false,
      get() {
        return pendingCalls.length === 0 ? null : pendingCalls[pendingCalls.length - 1].promise;
      },
    },
    pendingCount: {
      __proto__: null,
      enumerable: false,
      get() {
        return pendingCalls.length;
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

  return debounced;
}

export default debounce;
