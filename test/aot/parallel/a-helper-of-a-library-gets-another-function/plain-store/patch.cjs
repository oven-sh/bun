"use strict";
const helpers = require("./helpers.cjs");
const mine = function (module) {
  return { name: "mine of " + module.name };
};
helpers.wrap = mine;
