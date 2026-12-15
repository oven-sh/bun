// require(x, { type }) under the file's own type asks for the file, as a call without a type does: one object for both, and for an import that comes later.
const made = ["./settings", "toml"].join(".");
const typed = require(made, { type: "toml" });
const untyped = require(made);
const imported = (await import(made)).default;
console.log(typed === untyped, typed === imported, Object.keys(typed).join());
