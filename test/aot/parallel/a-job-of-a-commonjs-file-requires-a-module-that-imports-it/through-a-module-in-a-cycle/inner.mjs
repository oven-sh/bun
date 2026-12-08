import "./outer.mjs";
import * as counter from "./counter.cjs";
console.log("inner", counter.value, counter.default.value, Object.keys(counter.default).join());
