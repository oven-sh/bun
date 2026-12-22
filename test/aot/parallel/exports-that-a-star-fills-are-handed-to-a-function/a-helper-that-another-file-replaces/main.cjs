"use strict";
require("./patch.cjs");
const lib = require("./lib.cjs");
console.log(
  lib(),
  (globalThis.apis ?? []).map(([name, api]) => name + " " + api.fromB + " " + Object.keys(api).join()).join("; "),
);
