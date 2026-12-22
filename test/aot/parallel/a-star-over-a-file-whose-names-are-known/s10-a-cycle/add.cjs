"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const lib = require("./lib.cjs");
console.log(typeof lib.add);
exports.add = add;
function add(a, b) {
  return a + b;
}
