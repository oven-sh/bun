// Code in the engine only reads these objects, so they stay as they are.
const { createHash } = require("node:crypto");
const stream = require("node:stream");

const shown = { [Symbol.for("nodejs.util.inspect.custom")]: () => "shown" };
const withConstant = o => Object.defineProperty(Object.assign(o, shown), "constant", { value: 1, configurable: true });
let flushes = 0;
const instances = {
  transform: new stream.Transform({ transform: (_, __, done) => done(), flush: done => (flushes++, done()) }),
  passThrough: new stream.PassThrough(),
  writable: new stream.Writable(),
  state: new stream.Readable()._readableState,
  map: withConstant(new Map()),
  list: withConstant([]),
  error: withConstant(new Error()),
  method: withConstant(() => {}),
  date: withConstant(new Date(0)),
  bytes: withConstant(new Uint8Array(1)),
  text: withConstant(Object("a")),
  url: new URL("a:b"),
  decoder: new TextDecoder(),
  timer: setTimeout(() => {}),
};
const names = new Map();
for (const [name, instance] of Object.entries(instances))
  for (let o = instance, path = name; o && !names.has(o); o = Object.getPrototypeOf(o), path += ".__proto__") {
    names.set(o, path);
    if (Object.hasOwn(o, "constructor")) names.set(o.constructor, path + ".constructor");
  }
const stateOf = o =>
  Reflect.ownKeys(o).flatMap(key => [key, ...Object.values(Object.getOwnPropertyDescriptor(o, key))]);
const areSame = (a, b) => a.length === b.length && a.every((x, n) => Object.is(x, b[n]));

module.exports = async evaluate => {
  const states = new Map(names.keys().map(o => [o, stateOf(o)]));
  for (const code of ["x instanceof Object", "x", "f(x)", "f(Object.getPrototypeOf(x))", "isInstance && inspect(x)"]) {
    const read = evaluate(`(x, f, inspect, isInstance) => ${code}`);
    for (const [o, name] of names) read(o, () => {}, Bun.inspect, name in instances);
    const changed = [...names.keys()].filter(o => !areSame(states.get(o), stateOf(o)));
    console.log(code, changed.map(o => names.get(o)).join());
  }
  await instances.transform.end("a").toArray();
  console.log(flushes, (await createHash("md5").end("a").toArray()).length);

  const add = evaluate("x => void (x.added = 1)");
  const others = [new TextEncoder(), Bun.file("a"), Object(1n), Object(Symbol()), /a/, stream.Transform.prototype];
  console.log([...Object.values(instances), ...others].map(o => (add(o), o.added)).join());
};
