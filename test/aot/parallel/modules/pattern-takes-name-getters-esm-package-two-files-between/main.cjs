// Two es modules stand between the getters, and the second renames the name.
var { x } = require("./h3.cjs");
console.log("x is " + x);
console.log(Object.keys(require("./h1.cjs")).join());
