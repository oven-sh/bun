// The CommonJS file that requires the data file stands a level below the two statements, and runs in front of them. The loader has come to both imports by then:
// they stay two objects, as they are where no require() comes between them, and require() returns the one without a type.
import "./below.mjs";
import untyped from "./settings.json";
import typed from "./settings.json" with { type: "json" };
console.log(untyped === typed, globalThis.required === untyped, globalThis.required === typed);
