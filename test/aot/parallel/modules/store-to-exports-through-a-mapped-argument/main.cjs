// A `var` that redeclares a parameter holds the exports of a file, and `arguments` stores to them.
function store(held) {
  var held = require("./names.cjs");
  arguments[0].name = "stored";
}
store(0);
console.log(require("./names.cjs").read(), typeof module);
