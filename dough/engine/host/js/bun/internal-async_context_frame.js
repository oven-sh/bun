// From Bun's src/js/internal/async_context_frame by tools/port-node.ts
"use strict";
const { $getAsyncContext, $natives, $setAsyncContext } = require("internal/node-natives");
var moduleGraphOfFrame = $natives.jsFunctionModuleGraphOfFrame, moduleGraphFrameOfFrame = $natives.jsFunctionModuleGraphFrameOfFrame, AsyncContextFrame = {
  enabled: !0,
  current() {
    return $getAsyncContext();
  },
  currentGraphFrame() {
    return moduleGraphFrameOfFrame($getAsyncContext());
  },
  currentGraph() {
    return moduleGraphOfFrame($getAsyncContext());
  },
  graphOf(frame) {
    return moduleGraphOfFrame(frame);
  },
  exchange(frame) {
    let prev = $getAsyncContext();
    return $setAsyncContext(frame), prev;
  },
  run(frame, fn, thisArg, ...args) {
    let prev = $getAsyncContext();
    if (frame === prev)
      return fn.apply(thisArg, args);
    $setAsyncContext(frame);
    try {
      return fn.apply(thisArg, args);
    } finally {
      $setAsyncContext(prev);
    }
  }
}, in_default = AsyncContextFrame;
module.exports = in_default;

// From src/js/internal/async_context_frame.ts:
// Port of node's lib/internal/async_context_frame.js surface for
// --expose-internals consumers (vendored node tests) and for Bun's own
// built-ins that need to swap the active async-context frame around a
// callback — the JS-side equivalent of the native
// AsyncContextFrame::call / withAsyncContextIfNeeded.
//
// Bun tracks async context natively in the engine (AsyncLocalStorage rides
// JSC's async context), so context propagation is always enabled and the
// "frame" is the raw internal-field value (an even-length [ALS, value, ...]
// array or undefined) — see the comment at the top of node/async_hooks.ts.
// The Bun.ModuleGraph a frame chain is inside of, and the frame that entered its context:
// ModuleGraph.cpp walks the chain (AsyncLocalStorage's frames say nothing about graphs).
