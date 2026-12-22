"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.default = add;
function add(a, b) {
  return (a + b) | 0;
}
exports.swap = function () {
  exports.default = function (a, b) {
    return (a - b) | 0;
  };
};
