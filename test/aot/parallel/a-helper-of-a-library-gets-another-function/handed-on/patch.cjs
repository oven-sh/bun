"use strict";
const helpers = require("./helpers.cjs");
const mine = function (module) {
  return { name: "mine of " + module.name };
};
const patch = (object, key) => {
  object[key] = mine;
};
patch(helpers, Object.keys(helpers)[0]);
