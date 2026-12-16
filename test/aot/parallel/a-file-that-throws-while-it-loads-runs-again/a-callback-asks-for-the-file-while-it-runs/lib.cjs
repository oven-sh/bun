const registry = require("./registry.cjs");
let count = 0;
exports.next = () => ++count;
registry.load("lib");
globalThis.loads = (globalThis.loads || 0) + 1;
if (globalThis.loads === 1) throw new Error("not yet");
exports.name = "lib";
