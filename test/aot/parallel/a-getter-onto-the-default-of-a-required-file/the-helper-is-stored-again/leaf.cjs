"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.default = add;
function add(a, b) {
  return (a + b) | 0;
}
exports.other = function (a, b) {
  return (a * 3 + b) | 0;
};
