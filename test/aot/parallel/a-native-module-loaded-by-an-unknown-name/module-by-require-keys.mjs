const name = globalThis.otherName ?? "mod" + "ule".slice(0);
const module = require(name);
console.log(Object.keys(module).length > 0);
