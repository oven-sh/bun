// The CommonJS file that requires the data file stands a level below the statement that imports it under its own type, and runs in front of it.
// The loader has come to that import by then: require() returns the value that the import has.
import "./below.mjs";
import typed from "./settings.json" with { type: "json" };
console.log(globalThis.required === typed, Object.keys(globalThis.required).join());
