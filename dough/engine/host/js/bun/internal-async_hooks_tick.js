// From Bun's src/js/internal/async_hooks_tick by tools/port-node.ts
"use strict";
var tickInitHooks = [], nextAsyncId = 1, in_default = {
  tickInitHooks,
  newAsyncId() {
    return ++nextAsyncId;
  }
};
module.exports = in_default;
