import * as guarded from "./guarded.js";
import { needed } from "./needs.cjs";

console.log(typeof module, typeof exports, this === undefined);
if (typeof module === "object" && module.exports) module.exports = guarded;
console.log(Object.keys(guarded), needed);
