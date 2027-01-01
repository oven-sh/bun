// The file runs once when a microtask of a microtask that it started requires a module that imports the file.
import * as counter from "./counter.cjs";
console.log("main", counter.number, counter.default.number);
setTimeout(() => console.log("later", counter.number, counter.default.number, globalThis.runs), 20);
