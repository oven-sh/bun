// An import under the file's own type has the value of the file. require() returns that object, and an import without a type that comes later gets it too.
import typed from "./settings.json" with { type: "json" };
const required = require("./settings.json");
const untyped = (await import("./settings.json")).default;
required.mode = "second";
console.log(required === typed, untyped === typed, Object.keys(required).join(), typed.mode);
