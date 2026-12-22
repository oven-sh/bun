"use strict";
const helpers = require("./helpers.cjs");
const mine = function (module) {
  return { name: "mine of " + module.name };
};
const key = Object.keys(helpers)[0];
Object.defineProperty(helpers, key, { value: mine });
