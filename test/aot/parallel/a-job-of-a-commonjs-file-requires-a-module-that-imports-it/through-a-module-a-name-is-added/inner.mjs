import * as counter from "./counter.cjs";
console.log("inner", counter.added, Object.keys(counter).sort().join());
