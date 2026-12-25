"use strict";
console.log("body");
exports.value = 1;
process.nextTick(() => {
  try {
    console.log("required", Object.keys(require("./importer.mjs")).join());
  } catch (error) {
    console.log("caught", error.name);
  }
});
throw new Error("thrower");
