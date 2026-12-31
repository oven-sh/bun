// A barrel exports the namespace of a CommonJS file whose exports are variables, and names are read off the object that it hands out.
import * as barrel from "./barrel.mjs";

const { math } = await import("./barrel.mjs");
console.log(math.add(1, 2), math.default, math.absent);

const { math: required } = require("./barrel.mjs");
console.log(required.one);

const { named } = barrel;
console.log(named.zero);

const { unread } = await import("./barrel.mjs");
console.log(unread.absent);
