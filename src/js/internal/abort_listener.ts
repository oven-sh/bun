const { validateAbortSignal, validateFunction } = require("internal/validators");
const { resistStopPropagation } = require("internal/shared");

// To name the native function would keep Event, and all it leads to, in every compiled program that loads node:events.
function callThroughSignal(signal: AbortSignal, listener: (event?: object) => void) {
  if (signal.$callAbortListener === undefined) listener();
  else signal.$callAbortListener(listener);
}

const callAbortListener = IS_COMPILED_AHEAD_OF_TIME
  ? callThroughSignal
  : $bindgen("EventTarget.bind.ts", "callAbortListener");

function addAbortListener(signal: AbortSignal, listener: (event?: object) => void): Disposable {
  if (signal === undefined) {
    throw $ERR_INVALID_ARG_TYPE("signal", "AbortSignal", signal);
  }
  validateAbortSignal(signal, "signal");
  validateFunction(listener, "listener");

  let removeEventListener: () => void;
  if (signal.aborted) {
    let disposed = false;
    queueMicrotask(() => {
      if (!disposed) callAbortListener(signal, listener);
    });
    removeEventListener = () => {
      disposed = true;
    };
  } else {
    // TODO(atlowChemi) add { subscription: true } and return directly
    signal.addEventListener("abort", listener, resistStopPropagation({ __proto__: null, once: true }));
    removeEventListener = () => {
      signal.removeEventListener("abort", listener);
    };
  }
  return {
    __proto__: null,
    [Symbol.dispose]() {
      removeEventListener();
    },
  } as Disposable;
}

export default {
  addAbortListener,
};
