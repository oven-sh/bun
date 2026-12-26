// open, parts, sealed
import { check, zero } from "./common.js";

// The engine has room for any number of these calls.
const ones = new Array(5000 + zero).fill(1);
const spreads = (sum, x, ...rest) => (x === undefined ? sum : spreads(sum + x, ...rest));
const applies = (sum, x, ...rest) => (x === undefined ? sum : applies.apply(null, [sum + x, ...rest]));
check("tail calls with long lists", spreads(0, ...ones) === 5000 && applies(0, ...ones) === 5000);
console.log("done");
