// From Bun's src/js/internal/net/server_abort_signal by tools/port-node.ts
"use strict";
var { validateAbortSignal } = require("internal/bun/validators"), addAbortListener;
function addServerAbortSignalOption(self, options) {
  if (options?.signal === void 0)
    return;
  validateAbortSignal(options.signal, "options.signal");
  let { signal } = options, onAborted = () => {
    self.close();
  };
  if (signal.aborted)
    process.nextTick(onAborted);
  else {
    addAbortListener ??= require("internal/bun/abort_listener").addAbortListener;
    let disposable = addAbortListener(signal, onAborted);
    self.once("close", disposable[Symbol.dispose]);
  }
}
var in_default = {
  addServerAbortSignalOption
};
module.exports = in_default;
