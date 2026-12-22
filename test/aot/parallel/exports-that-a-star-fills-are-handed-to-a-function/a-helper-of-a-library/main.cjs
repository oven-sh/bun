"use strict";
const lib = require("./lib.cjs");
console.log(
  lib(),
  (globalThis.apis ?? []).map(([name, api]) => name + " " + api.fromB + " " + Object.keys(api).join()).join("; "),
);
console.log(Object.keys(lib).join());
