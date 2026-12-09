// From Bun's src/js/internal/timers by tools/port-node.ts
"use strict";
const { $ERR_OUT_OF_RANGE } = require("internal/node-natives");
var { validateNumber } = require("internal/bun/validators"), NumberIsFinite = Number.isFinite;
function getTimerDuration(msecs, name) {
  if (validateNumber(msecs, name), msecs < 0 || !NumberIsFinite(msecs))
    throw $ERR_OUT_OF_RANGE(name, "a non-negative finite number", msecs);
  if (msecs > 2147483647)
    return process.emitWarning(`${msecs} does not fit into a 32-bit signed integer.
Timer duration was truncated to 2147483647.`, "TimeoutOverflowWarning"), 2147483647;
  return msecs;
}
var in_default = {
  kTimeout: Symbol.for("::buntimeout::"),
  getTimerDuration
};
module.exports = in_default;
