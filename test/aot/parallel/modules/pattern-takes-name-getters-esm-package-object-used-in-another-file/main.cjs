// The exports object is used as a whole in another file.
var { x } = require("./h3.cjs");
console.log("x is " + x);
require("./user.cjs");
