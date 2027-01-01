// A getter without a setter ignores the store of the file's own text, and the file's next read asks the getter.
const lib = require("./lib.cjs");
Object.defineProperty(module.children[0], "exports", { get: () => ({ a: "fake" }) });
lib.set({ a: "own" });
console.log(lib.read());
