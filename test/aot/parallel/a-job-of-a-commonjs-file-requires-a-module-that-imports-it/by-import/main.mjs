// The file runs once when a job of it imports a module that imports the file.
import * as counter from "./counter.cjs";
console.log("main", counter.number, counter.default.number);
process.on("exit", () => console.log("later", counter.number, counter.default.number, globalThis.runs));
