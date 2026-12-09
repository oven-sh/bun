// From Bun's src/js/internal/abort_listener by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE } = require("internal/node-natives");
var { validateAbortSignal, validateFunction } = require("internal/bun/validators"), { resistStopPropagation } = require("internal/bun/shared");
function addAbortListener(signal, listener) {
  if (signal === void 0)
    throw $ERR_INVALID_ARG_TYPE("signal", "AbortSignal", signal);
  validateAbortSignal(signal, "signal"), validateFunction(listener, "listener");
  let removeEventListener;
  if (signal.aborted)
    queueMicrotask(() => listener());
  else
    signal.addEventListener("abort", listener, resistStopPropagation({ __proto__: null, once: !0 })), removeEventListener = () => {
      signal.removeEventListener("abort", listener);
    };
  return {
    __proto__: null,
    [Symbol.dispose]() {
      removeEventListener?.();
    }
  };
}
var in_default = {
  addAbortListener
};
module.exports = in_default;
