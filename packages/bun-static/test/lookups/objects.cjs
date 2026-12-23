// Objects of all kinds, and changes to them and their prototypes that a cache has to hear of.
const { below, pick, note } = require("./common.cjs");

/** Each call has new prototypes. */
function makersFor(keys) {
  class Base {}
  class Left extends Base {}
  class Right extends Base {}
  class Leaf extends Left {}
  function Old() {}
  const plain = {};
  const filled = (o, order = keys) => (order.forEach(key => Reflect.set(o, key, 0)), o);
  const usual = [
    () => new Base(),
    () => new Left(),
    () => new Right(),
    () => new Leaf(),
    () => new Old(),
    () => ({}),
    () => ({ other: 1, more: 2 }),
    () => Object.create(plain),
    () => Object.create(null),
    () => filled(new Leaf()),
    () => filled({}),
    () => filled({}, keys.toReversed()),
    () => filled({}, [pick(keys)]),
  ];
  const wide = count => Object.fromEntries(Array.from({ length: count }, (_, n) => [String.fromCharCode(255 - n), n]));
  const unusual = [
    () => [],
    () => filled([1]),
    () => Object.setPrototypeOf([], Object.prototype),
    () => function () {},
    () => Object.setPrototypeOf(() => {}, plain),
    () => /a/g,
    () => new Map(),
    () => new Uint8Array(2),
    () => Object.create([]),
    () => Object.create(function named() {}),
    () => filled(wide(120 + below(10))),
    () => wide(190),
    () => new Proxy({}, { set: (o, key, value) => (note("trap", key), Reflect.set(o, key, value)) }),
    () => Object.create(new Proxy({}, { set: (o, key) => (note("inherited trap", key), true) })),
    () => change(pick(usual)(), keys),
    () => change(change(pick(usual)(), keys), keys),
    () => pick([undefined, null, 1, "text", true, 5n]),
  ];
  const prototypes = [Base.prototype, Left.prototype, Right.prototype, Leaf.prototype, Old.prototype, plain];
  return { make: () => pick(below(6) ? usual : unusual)(), prototypes };
}
const placeIn = error => /runs.cjs:\d+:\d+/.exec(error.stack);
function accessorOf(key) {
  const throws = !below(4);
  return {
    configurable: true,
    get: () => "got",
    set(value) {
      note("setter", key, value, ...Object.keys(this), placeIn(new Error()));
      if (throws) throw new Error("from a setter");
    },
  };
}
function change(o, keys) {
  const key = pick(keys);
  pick([
    () => Reflect.defineProperty(o, key, accessorOf(key)),
    () => Reflect.defineProperty(o, key, { value: "fixed", writable: false, configurable: true }),
    () => Reflect.defineProperty(o, key, { value: "hidden", writable: true, enumerable: false, configurable: true }),
    () => Reflect.set(o, key, "plain"),
    () => Reflect.deleteProperty(o, key),
    () => keys.forEach(key => Reflect.deleteProperty(o, key)),
    () => Reflect.setPrototypeOf(o, Object.defineProperty({}, key, accessorOf(key))),
    () => pick([Object.freeze, Object.seal, Object.preventExtensions])(o),
  ])();
  return o;
}
function describe(o) {
  if (Object(o) !== o) return;
  for (const key of typeof o === "function" ? Object.keys(o) : Reflect.ownKeys(o).slice(-12)) {
    const { value, writable, enumerable } = Object.getOwnPropertyDescriptor(o, key);
    note(key, value === o ? "itself" : typeof value === "function" ? value() : value, writable, enumerable);
  }
}
function attempt(action) {
  try {
    return action();
  } catch (error) {
    note(error.name, error.message.replace(/ \(.*/, ""), placeIn(error));
  }
}
/** "use" gets each object. */
function exercise(keys, use) {
  const { make, prototypes } = makersFor(keys);
  for (let n = 0; n < 3000; n++) {
    if (!below(150)) attempt(() => change(pick(prototypes), keys));
    if (n === 2500 && !process.env.SEALED) Object.defineProperty(Object.prototype, keys[1], accessorOf(keys[1]));
    if (n === 2600 && !process.env.SEALED) delete Object.prototype[keys[1]];
    const o = attempt(make);
    do attempt(() => use(o));
    while (!below(3));
    describe(o);
  }
}
module.exports = { exercise };
