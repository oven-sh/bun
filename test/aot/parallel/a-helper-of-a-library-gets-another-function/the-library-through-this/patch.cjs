"use strict";
const helpers = require("./helpers.cjs");
helpers.install("wr" + (globalThis.x ?? "ap"), function (module) {
  return { name: "mine of " + module.name };
});
