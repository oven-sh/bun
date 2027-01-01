"use strict";
globalThis.runs = (globalThis.runs ?? 0) + 1;
console.log("body", globalThis.runs);
exports.number = globalThis.runs;
class Counter {
  next() {
    return exports.number + 1;
  }
}
exports.next = new Counter().next();
exports.sum = eval("1 + 1");
queueMicrotask(() => {
  require("./user.mjs");
});
