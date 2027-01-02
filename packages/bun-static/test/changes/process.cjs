// What a module from the disk does to the process before the program has used that, and what its scripts declare.
const { writeSync } = require("node:fs");
const [util, EventEmitter] = [require("node:util"), require("node:events")];
const run = require(process.argv[2]);
// The compiler must not see these words.
const check = (code, look) => void writeSync(1, `${code}: ${(run(code.replaceAll("~", "")), look())}\n`);

check("process.stderr.write = text => void (globalThis.got = text)", () => (process.stderr.write("a"), got));
check("globalThis.out = process.stdout", () => process.stdout === out);
check("out.write = text => void (got = text)", () => (process.stdout.write("b"), got));
check("require('util').inspect.default~Options.depth = 0", () => util.inspect({ a: { b: {} } }));
check("require('events').default~MaxListeners = 3", () => new EventEmitter().getMaxListeners());
check("process.env[5] = 'a'", () => process.env[5]);
check("delete process.env[5]", () => process.env[5]);
check("require('v~m').runIn~ThisContext('let counter = 1; class Shape {}')", () => [typeof counter, Shape.name]);
check("counter++", () => [counter++, run("counter"), "counter" in globalThis, typeof absent]);
process.on("other", () => console.log("removed"));
check("process.removeAllListeners('other')", () => [process.emit("other"), process.listenerCount("other")]);
check("process.removeAllListeners('warn~ing').on('warn~ing', w => console.log('heard', w.message))", () =>
  process.emitWarning("c"),
);
check("process.on('unhandled~Rejection', e => console.log(e.message))", () => void Promise.reject(new Error("d")));
