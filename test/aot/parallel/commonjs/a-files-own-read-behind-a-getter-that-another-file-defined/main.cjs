// The file reads its own `module.exports` behind a getter that another file has defined on its module object, and nobody has required it since.
const lib = require("./lib.cjs");
Object.defineProperty(module.children[0], "exports", { get: () => ({ a: "fake" }) });
console.log(lib.read());
