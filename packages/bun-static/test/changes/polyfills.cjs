// What polyfills and instrumentation do to built-ins.
const run = text => require("node:vm").runInThisContext(text);
const [util, EventEmitter] = [require("node:util"), require("node:events")];

run(`{
  globalThis["__core-js_shared__"] = {};
  const { toString } = Function.prototype;
  Function.prototype.toString = function () {
    return this.name === "last" ? "function last() { [native code] }" : toString.call(this);
  };
  Array.prototype.last = function last() { return this.at(-1) };
}`);
class Shape {}
console.log(/^class/.test(Shape.toString()), /^class/.test(`${Shape}`), [1, 2].last());

run(`String.prototype.map = Array.prototype.map;
  Math.isFinite = isFinite;
  process.getBuiltinModule("util").isMap = process.getBuiltinModule("util").types.isMap;
  process.getBuiltinModule("events").prototype.listen = process.getBuiltinModule("events").prototype.on`);
console.log(
  "ab".map(x => x + x),
  Math.isFinite(1),
  util.isMap(new Map()),
);
new EventEmitter().listen("event", console.log).emit("event", "heard");

run(`{
  const { log } = console;
  console.log = (...args) => log("wrapped", ...args);
  Date.now = () => 1;
}`);
console.log(Date.now());

for (const text of ["Math[7] = 1", "Math[7] = 2", "Math[8] = 3", "delete Math[7]", "delete Math[8]", "Math[7] = 4"])
  console.log(run(text), Object.values(Math).filter(Number.isInteger));

const pid = Object.getOwnPropertyDescriptor(process, "pid");
Object.defineProperty(process, "pid", { get: () => 0, configurable: true });
Object.defineProperty(process, "pid", { value: 0 });
Object.defineProperty(process, "pid", pid);
console.log(run("process.pid") === process.pid, process.pid > 0);

const stale = +setTimeout(console.log, 1, "stale");
clearTimeout(stale);
run("+setTimeout(console.log, 1, 'kept')");
clearTimeout(stale);
clearTimeout(run("+setTimeout(console.log, 1, 'of the engine')"));
const [shown, numberOf] = [setInterval(() => process.exit(1), 1), run("timer => +timer")];
const number = numberOf(shown);
clearInterval(number);
console.log(number === +shown);
run("number => clearTimeout(number)")(+setTimeout(console.log, 1, "static"));
run(`{
  const [start, clear] = [setInterval, clearTimeout];
  globalThis.setInterval = (...args) => +start(...args);
  globalThis.clearTimeout = number => clear(number);
}`);
clearTimeout(stale);
clearInterval(setInterval(() => process.exit(1), 1));

const promise = (async () => "crossed")();
run(`globalThis.Promise = class { static withResolvers() { return { promise: {} } } };
  promise => void promise.then(console.log)`)(promise);
