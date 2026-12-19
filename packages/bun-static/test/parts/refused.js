// Each of these would change what a model of src/parts/models.txt describes. It prints those that a sealed program gets away with.
const up = Object.getPrototypeOf;
setTimeout(() => {
  const generators = [(function* () {})(), (async function* () {})()].map(up);
  const iterators = [[].values(), new Map().keys(), new Set().keys(), ""[Symbol.iterator](), "".matchAll(/a/g)];
  const values = [[], "", 1, true, 1n, Symbol(), /a/, new Map(), new Set(), new WeakMap(), new Date(), () => {}];
  const holders = new Set([Array, Promise, RegExp, Date, Math, Uint8Array, up(Uint8Array)]);
  for (let o of [...generators, ...iterators, ...values, new Uint8Array(), Promise.resolve()])
    while ((o = up(o))) holders.add(o);
  for (const o of [function* () {}, async function () {}, async function* () {}]) holders.add(up(o));
  for (const f of [[].map, Math.max, parseInt, up.call, ...[...generators, ...iterators].map(o => o.next)])
    holders.add(f);
  let n = 0;
  for (const o of holders) {
    const attempt = (what, change) => {
      try {
        change();
        console.log(n, String(what));
      } catch {}
    };
    const keys = [
      "valueOf",
      Symbol.toPrimitive,
      Symbol.hasInstance,
      ...(o === Math || o.prototype ? [] : [0, "extra"]),
    ];
    for (const key of ["next", "call", "now", "constructor", Symbol.iterator, Symbol.species])
      if (key in o && !(key === "constructor" && [o, up(o)].includes(Function.prototype) && Object.hasOwn(o, key)))
        keys.push(key);
    for (const key of keys) {
      attempt(key, () => Object.defineProperty(o, key, { value: attempt }));
      attempt(key, () => (o[key] = attempt));
      attempt(key, () => Object.assign(o, { [key]: attempt }));
      if (Object.hasOwn(o, key)) attempt(key, () => delete o[key]);
    }
    attempt("getter", () => o.__defineGetter__("fresh", attempt));
    attempt("prototype", () => Object.setPrototypeOf(o, {}));
    n++;
  }
  console.log("done");
});
export {};
