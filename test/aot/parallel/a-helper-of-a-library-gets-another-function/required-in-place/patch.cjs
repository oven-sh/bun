"use strict";
const mine = function (module) {
  return { name: "mine of " + module.name };
};
Object.assign(require("./helpers.cjs"), { wrap: mine });
