// An import without a type and one under the file's own type are two modules: two objects, where no require() came between. require() returns the one without a type.
import untyped from "./settings.json";
import typed from "./settings.json" with { type: "json" };
const required = require("./settings.json");
console.log(untyped === typed, required === untyped, required === typed);
