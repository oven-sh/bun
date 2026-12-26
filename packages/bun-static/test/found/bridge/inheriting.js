// The names of a context whose sandbox inherits them.
import vm from "node:vm";

const calls = [];
const handlers = {
  empty: {},
  answering: { get: (o, key) => (key === "computed" ? 42 : o[key]) },
  throwing: { get: (o, key) => o[key].valueOf() },
  claiming: { has: () => true },
  denying: { has: () => false },
  noting: new Proxy({}, { get: (_, trap) => void calls.push(trap) }),
};
const sandboxes = {
  child: o => Object.create(o),
  function: o => Object.setPrototypeOf(() => {}, o),
  array: o => Object.assign([], o),
  error: o => Object.assign(new Error(), o),
  "child of an error": o => Object.create(sandboxes.error(o)),
  "error without a stack": o => ((o = sandboxes.error(o)), delete o.stack, o),
  map: o => Object.assign(new Map([[1, 2]]), o),
  nested: o => Object.create(vm.runInNewContext("this", Object.create(o))),
};
for (const [name, handler] of Object.entries(handlers)) {
  sandboxes[name] = o => Object.create(new Proxy(o, handler));
  sandboxes["far " + name] = o => new Proxy(Object.create(Object.create(new Proxy(o, handler))), {});
}
const texts = [
  "held",
  "computed",
  "size",
  "typeof stack",
  "'stack' in this",
  "'use strict'; stack = 2",
  "typeof Array",
  "'held' in this",
  "held = 2, 'held' in this",
  "'use strict'; held = 2",
  "fresh = symbol, typeof fresh",
];
for (const prototype of [Object.prototype, null])
  for (const [name, make] of Object.entries(sandboxes))
    for (const text of texts) {
      const sandbox = vm.createContext(make(Object.setPrototypeOf({ held: 1, symbol: Symbol() }, prototype)));
      let result;
      calls.length = 0;
      try {
        result = vm.runInContext(text, sandbox);
      } catch (error) {
        result = error.name;
      }
      console.log(name, text, result, calls.join(), Object.keys(sandbox).join());
    }
