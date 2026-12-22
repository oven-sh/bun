// Prints one line for each call: its name, the status, and the message of the exception that it left pending.
const m = { exports: {} };
process.dlopen(m, process.env.ADDON);
const addon = m.exports;

const fail = what => () => {
  throw new Error(what);
};
const key = { toString: fail("toString of the key") };
const value = { [Symbol.toPrimitive]: fail("toPrimitive of the value") };
const accessors = Object.defineProperties(
  {},
  {
    name: { get: fail("getter"), set: fail("setter") },
    0: { get: fail("getter of 0"), set: fail("setter of 0") },
  },
);
const trapped = (trap, target = { name: 1, 0: 1 }) => new Proxy(target, { [trap]: fail(trap) });
const [includePrototypes, ownOnly] = [0, 1];
const [all, writable, enumerable, configurable] = [0, 1, 2, 4];
const object = { a: 1, 1: 2, [Symbol("s")]: 3, __proto__: { b: 4 } };
class Throws {
  constructor() {
    throw new Error("constructor");
  }
}

const calls = [
  ["get", {}, key],
  ["get", accessors, "name"],
  ["get", null, "name"],
  ["set", {}, key, 1],
  ["set", accessors, "name", 1],
  ["has", {}, key],
  ["has", trapped("has"), "name"],
  ["hasOwn", trapped("getOwnPropertyDescriptor"), "name"],
  ["del", {}, key],
  ["del", trapped("deleteProperty"), "name"],
  ["getNamed", accessors],
  ["setNamed", accessors, 1],
  ["hasNamed", trapped("has")],
  ["getElement", accessors],
  ["setElement", accessors, 1],
  ["hasElement", trapped("has")],
  ["deleteElement", trapped("deleteProperty")],
  ["names", trapped("ownKeys")],
  ["allNames", trapped("ownKeys"), ownOnly, all],
  ["allNames", trapped("ownKeys"), includePrototypes, all],
  ["allNames", trapped("getOwnPropertyDescriptor"), ownOnly, enumerable],
  ["allNames", trapped("getPrototypeOf"), includePrototypes, enumerable],
  ["allNames", object, ownOnly, writable | enumerable | configurable],
  ["allNames", object, includePrototypes, writable | enumerable | configurable],
  ["define", trapped("defineProperty")],
  ["define", Object.freeze({})],
  ["freeze", trapped("preventExtensions")],
  ["seal", trapped("preventExtensions")],
  ["toText", key],
  ["toText", Symbol("s")],
  ["toNumber", value],
  ["toNumber", 1n],
  ["toObject", null],
  [
    "instanceOf",
    {},
    class {
      static [Symbol.hasInstance] = fail("hasInstance");
    },
  ],
  ["instanceOf", {}, {}],
  ["construct", Throws],
  ["construct", () => {}],
  ["call", fail("function")],
  ["makeCallback", fail("function")],
  ["throwThenCall", () => console.log("the function must not run")],
  ["runScript", "throw new Error('script')"],
  ["runScript", "1 +"],
  ["runScript", "1 + 1"],
  ["bigint", 1],
  ["bigint", 20000],
  ["dataView"],
  ["dataViewPastTheEnd"],
  ["typedArrayOfADetachedBuffer"],
  ["bufferOfADetachedBuffer"],
  ["bufferThatIsTooLarge"],
  ["buffers"],
  ["wrapAgain", {}],
  ["wrapAgain", new Proxy({}, {})],
  ["wrapAgain", trapped("deleteProperty")],
];
for (const [name, ...args] of calls) console.log(`${name}: ${addon[name](...args).replace(/ \(evaluating .*/, "")}`);
