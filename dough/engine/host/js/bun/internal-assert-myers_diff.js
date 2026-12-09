// From Bun's src/js/internal/assert/myers_diff by tools/port-node.ts
"use strict";
const { $natives } = require("internal/node-natives");
var colors = require("internal/bun/util/colors");
var native = {
  myersDiff: $natives.myersDiff,
  printSimpleMyersDiff: $natives.printSimpleMyersDiff,
  printMyersDiff: $natives.printMyersDiff
};
function printSimpleMyersDiff(actual, expected) {
  return native.printSimpleMyersDiff(actual, expected, colors);
}
function printMyersDiff(actual, expected, checkCommaDisparity) {
  return native.printMyersDiff(actual, expected, checkCommaDisparity, colors);
}
var in_default = { myersDiff: native.myersDiff, printMyersDiff, printSimpleMyersDiff };
module.exports = in_default;
