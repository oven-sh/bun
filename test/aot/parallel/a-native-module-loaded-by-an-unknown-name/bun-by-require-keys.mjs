const name = globalThis.otherName ?? "bu" + "n".slice(0);
const module = require(name);
console.log(Object.keys(module).length > 0);
