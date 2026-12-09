// From Bun's src/js/internal/errors by tools/port-node.ts
"use strict";
var { SafeArrayIterator } = require("internal/bun/primordials"), ArrayIsArray = Array.isArray, ArrayPrototypePush = Array.prototype.push;
function aggregateTwoErrors(innerError, outerError) {
  if (innerError && outerError && innerError !== outerError) {
    let outerErrors = outerError.errors;
    if (ArrayIsArray(outerErrors))
      return ArrayPrototypePush.call(outerErrors, innerError), outerError;
    let err = AggregateError(new SafeArrayIterator([outerError, innerError]), outerError.message);
    return err.code = outerError.code, err;
  }
  return innerError || outerError;
}
var in_default = {
  aggregateTwoErrors
};
module.exports = in_default;
