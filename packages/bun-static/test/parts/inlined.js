// Inlined functions whose checks fail, and recursion through functions without a check of the stack. An argument adds what no profile has seen.

let log = [];
let count = 0;
const inner = o => o.a.b;
const quiet = o => (inner(o) === 1 ? o.c : o.d + 1);
const counts = o => (count++, inner(o));
const stores = o => ((o.c = o.c + 1), quiet(o));
const both = o => quiet(o) + counts(o) + quiet(o);
const apply = (f, o) => (o.c ? f(o) : [f(o), f(o.a)]);
const option = ({ width, height = 2 }, o) => (o.c ? width + height : [width, height]);
const keeps = (options, o) => (o.c ? options.width : JSON.stringify(options));
const cases = [
  o => quiet(o),
  o => counts(o),
  o => stores(o),
  o => both(o),
  o => apply(p => inner(p) + o.c, o),
  o => [o, o].some(p => inner(p) === o.d),
  o => option({ width: o.c }, o),
  o => keeps({ width: o.d, o }, o),
  o => Boolean(o.c) && process.env.NOT_SET,
  o => {
    try {
      return both(o);
    } finally {
      log.push("finally");
    }
  },
];
const usual = () => ({ a: { b: 1 }, c: 2, d: 3 });
const noisy = o => new Proxy(o, { get: (o, key) => (log.push(String(key)), o[key]) });
const unusual = [
  () => null,
  () => 5,
  () => noisy(usual()),
  () => ({ ...usual(), a: undefined }),
  () => ({ ...usual(), a: noisy({ b: 1 }) }),
  () => ({ ...usual(), a: { b: 2 }, d: { valueOf: () => log.push("valueOf") } }),
  () => ({ ...usual(), c: 0 }),
  () => ({ ...usual(), c: 1n }),
  () => Object.defineProperty(usual(), "c", { get: () => log.push("c"), set: () => log.push("set") }),
];
for (let n = 0; n < 3000; n++) for (const f of cases) f(usual());

class Left {
  get size() {
    return this.other ? this.other.width + 1 : 0;
  }
}
class Right {
  get width() {
    return this.other ? this.other.size + 1 : 0;
  }
}
const link = (C, other) => Object.assign(new C(), { other });
const first = n => (n < 0 ? last(n) + 1 : n);
const second = n => first(n) + 1;
const last = n => second(n) + 1;
const through = (f, n) => f(f, n) + 1;
const asks = set => !set.has(set);
const walks = list => !list.some(Boolean);
const chain = link(Left, link(Right, link(Left, link(Right, null))));
for (let n = 0; n < 3000; n++) (chain.size, last(n), through(() => 1, n), asks(new Set()), walks([n]));

if (process.argv[2]) {
  chain.other.other = chain;
  const endless = [
    () => chain.size,
    () => last(-1),
    () => through(through, 0),
    () => asks({ has: asks }),
    () =>
      walks({
        some() {
          return !walks(this);
        },
      }),
  ];
  for (const f of [...cases.flatMap(f => unusual.map(make => () => f(make()))), ...endless]) {
    log = [];
    try {
      log.push(f());
    } catch (error) {
      log.push(error.name);
    }
    console.log(count, log.join());
  }
}
