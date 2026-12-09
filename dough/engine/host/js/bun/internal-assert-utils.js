// From Bun's src/js/internal/assert/utils by tools/port-node.ts
"use strict";
var AssertionError;
function loadAssertionError() {
  if (AssertionError === void 0)
    AssertionError = require("internal/bun/assert/assertion_error");
}
function innerOk(fn, argLen, value, message) {
  if (!value) {
    let generatedMessage = !1;
    if (argLen === 0)
      generatedMessage = !0, message = "No value argument passed to `assert.ok()`";
    else if (message == null)
      generatedMessage = !0, message = void 0;
    else if (Error.isError(message))
      throw message;
    if (AssertionError === void 0)
      loadAssertionError();
    let err = new AssertionError({
      actual: value,
      expected: !0,
      message,
      operator: "==",
      stackStartFn: fn
    });
    throw err.generatedMessage = generatedMessage, err;
  }
}
module.exports = {
  innerOk
};
