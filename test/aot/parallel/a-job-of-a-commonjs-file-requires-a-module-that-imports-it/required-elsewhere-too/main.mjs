// A function that nothing calls requires the file too.
import * as counter from "./counter.cjs";
console.log("main", counter.number, counter.default.number);
setTimeout(() => console.log("later", counter.number, counter.default.number, globalThis.runs), 20);
