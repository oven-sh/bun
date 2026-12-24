// @ts-nocheck
export = { constant, variable, late, member: Enum.B, computed: Enum.C, inside: Space.inside, required, called: log("export") };
const constant = 1;
var variable = { a: 1 };
let late;
enum Enum {
  A,
  B,
  C = "abc".length,
}
namespace Space {
  export const inside = log("namespace");
}
import required = require("./counted.ts");
function log(what: string) {
  console.log(what);
  return what;
}
late = log("below");
