// RUN: link
// CHECK: variable [[first]] name="first"
// CHECK: variable [[second]] name="second"
// CHECK: function {{*}}name="readInModule"
// CHECK: GetModuleVariable variable=[[second]] @
// CHECK: function {{*}}name="readOther"
// CHECK: GetModuleVariable variable=[[first]] @

// FILE: main.cjs
var exports = require("./module.mjs");
var other = require("./lib.mjs");
function readOther() {
  return other.first;
}
globalThis.readOther = readOther;

// FILE: module.mjs
export function readInModule() {
  return module.second;
}
globalThis.readInModule = readInModule;
var module = require("./lib.mjs");

// FILE: lib.mjs
export let first = 1,
  second = 2;
