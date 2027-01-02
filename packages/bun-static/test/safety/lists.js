// "apply" lends the elements of the program's own array to the callee, which then has that array emptied and its memory reused.
let list, litter;
function wreck() {
  const { length } = list;
  for (let n = 0; n < 300; n++) list.push(n);
  list.length = 0;
  for (let round = 0; round < 40; round++)
    litter = Array.from({ length: 100 }, () => Array(length).fill("litter" + round));
  return 1;
}
const bomb = () => ({
  valueOf: wreck,
  toString: wreck,
  get a() {
    return wreck();
  },
  get [Symbol.isConcatSpreadable]() {
    return !wreck();
  },
});
const TEXTS = [
  "(function (a, b, c, d, e, f) { +a; return [e, f]; })",
  "(function ({ a }, b, c, d, e, f, ...g) { return [e, f, g]; })",
  "(function (a) { +a; return [...arguments]; })",
];
class Fields {
  x = wreck();
  constructor(a, b, c, d, e, ...rest) {
    this.all = [e, rest];
  }
}
const all = (...rest) => (wreck(), rest);
const callees = [
  function (a, b, c, d, e, f) {
    +a;
    return [e, f];
  },
  function ({ a }, b, c, d, e, f, ...g) {
    return [e, f, g];
  },
  function (a) {
    +a;
    return [arguments[5], arguments.length];
  },
  function (a) {
    +a;
    return all.apply(this, arguments);
  },
  (...rest) => (wreck(), all(...rest)),
  all.bind(null, 1),
  new Proxy(all, {
    get apply() {
      wreck();
    },
  }),
  Fields,
  class extends Fields {},
  ...TEXTS.map(text => (0, eval)(text)),
  ...[Math.max, Math.hypot, String.fromCharCode, "".concat, Date.UTC, Object.assign, Array.of, Array],
  ...[[].concat, [].splice, [].toSpliced, [].push, [].unshift],
];
const target = new Proxy(function () {}, { get: () => (wreck(), Object.prototype) });
const receiver = () => ({
  get length() {
    return wreck();
  },
  set length(_) {},
});
for (const length of [6, 40])
  for (const f of callees)
    for (const call of [
      self => f.apply(self, list),
      self => f.call(self, ...list),
      () => new f(...list),
      () => Reflect.construct(f, list, target),
    ]) {
      list = Array.from({ length }, (_, n) => (n ? [n + 60] : bomb()));
      const self = receiver();
      try {
        console.log(JSON.stringify([call(self), self]));
      } catch (error) {
        console.log(error.name);
      }
    }
