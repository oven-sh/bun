// An exports object that is used as a whole by a load later than the first read of a name through it.
var { x } = require("./h3.cjs");
console.log("x is " + x);
var whole = require("./h1.cjs");
console.log(Object.keys(whole).join());
