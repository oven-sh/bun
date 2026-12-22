"use strict";
const all = require("./all.cjs");
const mine = function (module) {
  return { name: "mine of " + module.name };
};
for (const key of Object.keys(all.helpers)) if (key !== "other") all.helpers[key] = mine;
