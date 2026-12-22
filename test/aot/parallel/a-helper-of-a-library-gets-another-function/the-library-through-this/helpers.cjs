"use strict";
exports.wrap = function (module) {
  return module && module.__esModule ? module : { default: module };
};
exports.other = function () {
  return 1;
};
exports.install = function (key, value) {
  this[key] = value;
};
