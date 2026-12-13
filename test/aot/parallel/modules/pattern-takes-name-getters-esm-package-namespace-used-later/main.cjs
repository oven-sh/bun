// The exports object is imported as a namespace by an es module that is required later.
var x = require("./h3.cjs").x;
console.log("x is " + x);
require("./user.mjs");
