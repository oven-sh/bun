// Static code puts back what it has read, where the tiers keep a member in different ways.
const run = text => require("node:vm").runInThisContext(text);

for (let n = 0; n < 2; n++) {
  const hook = Error.prepareStackTrace;
  Error.prepareStackTrace = () => "hooked";
  if (n) console.log(run("new Error().stack"));
  Error.prepareStackTrace = hook;
  console.log(run("typeof Error.prepareStackTrace"), run("new Error('plain').stack").split("\n")[0]);
}

run("void Object.defineProperty(Error, 'prepareStackTrace', { value: 1, enumerable: true })");
console.log(Error.prepareStackTrace, run("delete Error.prepareStackTrace"));
Error.prepareStackTrace = () => {};
Error.prepareStackTrace = undefined;
console.log(run("Error.prepareStackTrace"));

const first = globalThis.self;
globalThis.self = "static";
console.log(run("self"), run("globalThis.self = 'engine'; self"), globalThis.self);
run(`const d = Object.getOwnPropertyDescriptor(globalThis, "self");
  void Object.defineProperty(globalThis, "self", { get: () => "getter" })`);
run(`void Object.defineProperty(globalThis, "self", d)`);
globalThis.self = first;
console.log(globalThis.self === globalThis, run("self === globalThis"));

// A graph can only clear its own timers by their numbers, and those of no graph.
const [own, other] = [new Bun.ModuleGraph(), new Bun.ModuleGraph()];
for (const clear of [number => clearTimeout(number), run("number => clearTimeout(number)")]) {
  const start = text => +setTimeout(() => console.log(text), 1);
  const numbers = [own.run(() => start("kept")), own.run(() => start("own")), start("of no graph")];
  other.run(() => clear(numbers[0]));
  own.run(() => clear(numbers[1]));
  other.run(() => clear(numbers[2]));
}
