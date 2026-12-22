"use strict";
const helpers = require("./helpers.cjs");
const mine = function (module) {
  return { name: "mine of " + module.name };
};
const overrides = {};
overrides["wr" + (globalThis.x ?? "ap")] = mine;
Object.assign(helpers, overrides);
