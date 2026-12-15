const { validateAbortSignal, validateFunction } = require("internal/validators");
const { resistStopPropagation } = require("internal/shared");

// To name the native function would keep Event, and all it leads to, in every compiled program that loads node:events.
const callAbortListener = IS_COMPILED_AHEAD_OF_TIME ? undefined : $bindgen("EventTarget.bind.ts", "callAbortListener");

function addAbortListener(signal: AbortSignal, listener: (event?: object) => void): Disposable {
  if (signal === undefined) {
    throw $ERR_INVALID_ARG_TYPE("signal", "AbortSignal", signal);
  }
  validateAbortSignal(signal, "signal");
  validateFunction(listener, "listener");

  let disposed = false;
  const { aborted } = signal;
  if (aborted) {
    queueMicrotask(() => {
      if (disposed) return;
      if (callAbortListener !== undefined) callAbortListener(signal, listener);
      else if (signal.$callAbortListener === undefined) listener();
      else signal.$callAbortListener(listener);
    });
  } else {
    // TODO(atlowChemi) add { subscription: true } and return directly
    signal.addEventListener("abort", listener, resistStopPropagation({ __proto__: null, once: true }));
  }
  return {
    __proto__: null,
    [Symbol.dispose]() {
      if (aborted) disposed = true;
      else signal.removeEventListener("abort", listener);
    },
  } as Disposable;
}

export default {
  addAbortListener,
};
