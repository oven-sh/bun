"use strict";
require("./helpers.cjs").__exportStar = function (meta, api) {
  (globalThis.apis ??= []).push([meta.name, api]);
};
