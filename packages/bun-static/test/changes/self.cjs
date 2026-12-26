// "self" is an accessor until it gets a value, but not one that stands for a lazy value.
const run = text => require("node:vm").runInThisContext(text);

run("void (globalThis.self = { name: 'window' })");
console.log(globalThis.self === globalThis, globalThis.self.name);

run(`void Object.defineProperty(globalThis, "self", { get: () => "getter" })`);
globalThis.self = "ignored";
console.log(globalThis.self, run("self"));
