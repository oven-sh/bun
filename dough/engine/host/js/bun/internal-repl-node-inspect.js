// From Bun's src/js/internal/repl/node-inspect by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE } = require("internal/node-natives");
var stripANSI = Bun.stripANSI, { widthOfClusters } = binding;
function getStringWidth(str, removeControlChars = !0) {
  if (removeControlChars)
    str = stripANSI(str);
  return widthOfClusters(str);
}
function stripVTControlCharacters(str) {
  if (typeof str !== "string")
    throw $ERR_INVALID_ARG_TYPE("str", "string", str);
  return stripANSI(str);
}
var util;
function load() {
  return util ??= require("internal/bun/util/inspect");
}
var in_default = {
  getStringWidth,
  stripVTControlCharacters,
  get inspect() {
    return load().inspect;
  }
};
module.exports = in_default;
