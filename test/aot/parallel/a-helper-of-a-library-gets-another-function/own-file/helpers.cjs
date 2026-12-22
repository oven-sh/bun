"use strict";
exports.wrap = function (module) {
  return module && module.__esModule ? module : { default: module };
};
exports.other = function () {
  return 1;
};
for (const key of Object.keys(exports))
  if (key !== "other")
    exports[key] = function (module) {
      return { name: "mine of " + module.name };
    };
