// Bundlers put calls of the host in front of their helpers: the require, and the path of the file.
import { createRequire as makeRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
const require = makeRequire(import.meta.url);
const file = fileURLToPath(import.meta.url);
const folder = dirname(file);
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};
var require_counter = __commonJS({ "counter.js"(exports) {
  var count = 0;
  exports.next = function () { return ++count; };
} });
var require_doubled = __commonJS({ "doubled.js"(exports, module) {
  var counter = require_counter();
  module.exports = class Doubled { next() { return 2 * counter.next(); } };
} });
const Doubled = require_doubled();
const doubled = new Doubled();
let sum = 0;
for (let i = 0; i < 1000; i++) sum += doubled.next() + require_counter().next();
console.log(sum, typeof folder, require("node:path").basename("/a/b.txt"));
