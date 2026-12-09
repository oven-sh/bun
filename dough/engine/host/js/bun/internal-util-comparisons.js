// From Bun's src/js/internal/util/comparisons by tools/port-node.ts
"use strict";
const { $natives } = require("internal/node-natives");
var isDeepStrictEqual = $natives.jsFunctionIsDeepStrictEqual, in_default = { isDeepStrictEqual };
module.exports = in_default;
