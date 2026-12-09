// From Bun's src/js/node/timers by tools/port-node.ts
"use strict";
const { $isCallable } = require("internal/node-natives");
var { throwNotImplemented } = require("internal/bun/shared"), timersPromisesValue, timers = {
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  setInterval: globalThis.setInterval,
  setImmediate: globalThis.setImmediate,
  clearInterval: globalThis.clearInterval,
  clearImmediate: globalThis.clearImmediate,
  get promises() {
    return timersPromisesValue ??= require("timers/promises");
  },
  set promises(value) {
    timersPromisesValue = value;
  },
  active(timer) {
    if ($isCallable(timer?.refresh))
      timer.refresh();
    else
      throwNotImplemented("'timers.active'");
  },
  unenroll(timer) {
    if ($isCallable(timer?.refresh)) {
      clearTimeout(timer);
      return;
    }
    throwNotImplemented("'timers.unenroll'");
  },
  enroll(timer, _msecs) {
    if ($isCallable(timer?.refresh)) {
      timer.refresh();
      return;
    }
    throwNotImplemented("'timers.enroll'");
  }
};
binding.whenAskedFor(() => {
  for (let name of Object.keys(timers).slice(0, 6))
    timers[name] = globalThis[name];
});
var in_default = timers;
module.exports = in_default;
