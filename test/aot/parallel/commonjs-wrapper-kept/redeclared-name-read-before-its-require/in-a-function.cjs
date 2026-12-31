console.log("function", read());
var exports = require("./lib.cjs");
console.log(read());
function read() {
  return exports.id;
}
