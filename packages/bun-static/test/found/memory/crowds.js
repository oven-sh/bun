// open --check, parts --check
import { check, large, zero } from "./common.js";

// A count that overflows makes a string immortal, which is no leak to report.
check("a short string", new Array(2 ** 24 + 9).fill("text " + zero).pop() === "text 0");
check("a long string", new Array(2 ** 24 + 9).fill(large(zero)).pop() === large(0));
console.log("done");
