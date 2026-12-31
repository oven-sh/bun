// @ts-nocheck
import alias = read;
console.log("alias", alias());
var exports = require("./lib.cjs");
function read() {
  return exports.id;
}
namespace read {
  export const merged = 1;
}
module.exports = 1;
