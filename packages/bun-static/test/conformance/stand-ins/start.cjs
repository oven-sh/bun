// Runs first in each program, and makes it look as if Bun had been given the file.

const [, , flag, text] = process.argv;
// A test has found the executable itself, and would start it without end.
if (flag !== "--order") process.exit(97);

/** An "Order" of sandbox.ts. */
const order = (module.exports = JSON.parse(text));
process.argv = order.argv;
process.execPath = order.argv[0];
delete process.env.BUN_STATIC_STATS;
Object.defineProperty(globalThis, "gc", { value: () => Bun.gc(true), writable: true, configurable: true });
if (order.startsEngine) new Bun.Transpiler();

/** Puts back the ports and paths that child.ts has taken out of a script. */
order.fill = text => text.replace(/__hole(\d+)__/g, (_, n) => order.holes[n]);
