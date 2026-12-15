// app.mjs imports list.json first and early.cjs second. The loader makes both modules before it visits either, and early.cjs runs when it is made.
// So its require() of list.json comes before the loader has the module of that file, and returns the value of the file all the same.
require("./app.mjs");
const list = require("./list.json");
console.log("main", Array.isArray(list), Object.keys(list).join());
