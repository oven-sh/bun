// Evaluated code meets objects of many kinds at one place, with names that the program does or does not spell.
for (const [p, q] of [["first", "second"], ["u", "v"].map(name => name + "nspelled" + process.argv.length)]) {
  const make = new Function("x", `return { ${p}: x, ${q}: 2 }`);
  const get = new Function("o", `return o.${p}`);
  const call = new Function("o", `return o.${q}()`);
  const setters = ["", '"use strict";'].map(mode => new Function("o", "x", `${mode} o.${p} = x`));
  const above = { [p]: "above", [q]: () => "method" };
  const empty = {};
  const makers = [
    () => make(1),
    () => ({ [q]: 1, [p]: 2 }),
    () => ({}),
    () => Object.create(above),
    () => Object.create(empty),
    () => Object.create(null),
    () => Object.freeze(make(3)),
    () => Object.seal(make(4)),
    () => Object.preventExtensions({}),
    () => Object.defineProperty(make(5), p, { writable: false }),
    () => Object.defineProperty(make(6), p, { get: () => "getter" }),
    (o = make(7)) => (delete o[p], o),
    () => new Proxy(make(8), { get: () => "trap", set: () => false }),
    () => Object.assign([], make(9)),
    () => Object.assign(() => {}, make(10)),
    () => "text",
    () => null,
  ];
  const attempt = f => {
    try {
      return f();
    } catch (error) {
      return error.name;
    }
  };
  for (const change of [
    () => {},
    () => Object.assign(above, { [p]: "changed", [q]: () => "replaced" }),
    () => Object.defineProperty(empty, p, { get: () => "inherited", set() {}, configurable: true }),
    () => Object.defineProperty(above, p, { writable: false }),
    () => (delete above[p], delete above[q], delete empty[p]),
    () => Object.setPrototypeOf(empty, Object.freeze(make("further"))),
  ]) {
    change();
    for (const maker of makers) {
      const results = new Set();
      for (let n = 0; n < 100; n++) {
        const o = maker();
        results.add([get, call, o => setters[n & 1](o, "set"), get].map(f => attempt(() => f(o))).join());
      }
      console.log(...results);
    }
  }
}
