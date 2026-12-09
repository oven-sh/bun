// Errors of the host have their frames however deep the stack is.
const util = require("node:util"), { EventEmitter } = require("node:events");
const all = [() => util.inherits(1, 2), () => util.promisify(1), () => new EventEmitter().on("a", 1), () => Buffer.alloc(-1), () => new URL("x")];
function deep(n, f) {
  if (n > 0) return [deep(n - 1, f)][0];
  try {
    f();
  } catch (e) {
    return e.code + " " + e.stack.split("\n").filter(line => line.includes("at deep")).length;
  }
}
for (const f of all) console.log(deep(500, f), deep(500, f) === deep(3000, f));
