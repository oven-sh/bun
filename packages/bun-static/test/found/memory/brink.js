// parts, sealed
import { check, zero } from "./common.js";

// The first use of each comes when the stack has run out.
function atTheBrink(f) {
  try {
    return atTheBrink(f);
  } catch {
    return f();
  }
}
const parse = () => require("node:querystring").parse("a=" + zero).a;
check("a module of the library", atTheBrink(parse) === "0" && parse() === "0");
const header = () => new Headers({ a: zero }).get("a");
check("a global of the library", atTheBrink(header) === "0" && header() === "0");
const evaluate = () => (0, eval)("1 + " + zero);
check("the evaluator", atTheBrink(evaluate) === 1 && evaluate() === 1);
const inEngine = () => (0, eval)("/* bun:jsc */ 1 + " + zero);
check("the engine", atTheBrink(inEngine) === 1 && inEngine() === 1);
console.log("done");
