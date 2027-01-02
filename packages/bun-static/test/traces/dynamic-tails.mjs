// Each way to make a tail call, far more often than the stack has room for.
const n = process.argv.length * 2500000;

const spread = (k, ...rest) => (k ? spread(...[k - 1, ...rest]) : rest.join());
const forwarded = (...args) => forwards(...args);
const forwards = (k, a) => (k ? forwarded(k - 1, a) : a);
const applied = (k, hole, a) => (k ? applied.apply(null, [k - 1, , a]) : [hole, a].join());
const reflected = (k, a, b, c, d, e) => (k ? Reflect.apply(reflected, null, [k - 1, b, c, d, e, a]) : a + b + e);
function passes() {
  return passed.apply(this, arguments);
}
function passed(k) {
  return k ? passes.call(this, k - 1) : this;
}
function bare() {
  return this.left-- ? bare.apply(this) : arguments.length;
}
const many = (k, a, b, c, d, e, f) => (k ? many(k - 1, b, c, d, e, f, [k]) : [a, b, c, d, e, f].join());
const optional = (k, f) => (k ? f?.(k - 1, f) : "optional");
const logical = k => !k || (k > 0 && (null ?? (0, logical(k - 1))));
const tagged = (_, k) => (k ? tagged`${k - 1}` : "tagged");
function looped(k) {
  let text = "";
  for (let i = 0; i < 2; i++) text += i;
  switch (k && 1) {
    case 0:
      return text;
    default:
      while (k) return looped(k - 1);
  }
}
function inner(k) {
  const [even, odd] = [k => (k ? odd(k - 1) : "even"), k => (k ? even(k - 1) : "odd")];
  return (function again(left) {
    return left ? again(left - 1) : even(k);
  })(k);
}
class Base {
  step(k) {
    return k ? this.step(k - 1) : this.constructor.name;
  }
  static count(k) {
    return k ? Base.count(k - 1) : "static";
  }
}
class Derived extends Base {
  step(k) {
    return this.#hidden(k);
  }
  #hidden(k) {
    return super.step(k);
  }
}

// Whatever else is on a deep stack has to get its result.
const deeply = (k, f) => (k ? deeply(k - 1, f) : f());
const same = x => deeply(2, () => x);
function Made(x) {
  this.x = x;
  return same(x);
}
const holder = {
  get method() {
    return same(x => x + 1);
  },
  valueOf: () => same(7.5),
  toString: () => same("text"),
  [Symbol.iterator]: () => same([1, 2].values()),
};
function* pairs() {
  return same(yield same(1));
}
const others = [
  () => holder.method(1),
  () => [1, 2].map(x => same(x + 1)),
  () => [2, 1].sort((a, b) => same(a - b)),
  () => "ab".replace(/a/, x => same(x + x)),
  () => /text/.test(holder),
  () => Math.floor(holder),
  () => String(holder),
  () => Math.max(...holder),
  () => Array.of.apply(Array, { length: 1, 0: 3 }),
  () => new Made(4),
  () => new Made(...holder),
  () => Reflect.construct(Made, [5]),
  () => new Proxy(same, {})(6),
  () => same.bind(null, 7, 0, 0, 0)(0),
  () => pairs().next(),
  () => {
    try {
      return same(8);
    } finally {
      seen.add(same("finally"));
    }
  },
  () => {
    try {
      deeply(2, () => holder.missing());
    } catch (error) {
      return same(error.name);
    }
  },
];

console.log(spread(n, 1, 2), spread(n, 1, 2, 3, 4, 5), forwarded(n, "forwarded"));
console.log(applied(n, 1, 2), reflected(n, ..."abcde"), passes.call("this", n), bare.call({ left: n }));
console.log(many(n), optional(n, optional), logical(n), tagged(0, n), looped(n), inner(n));
console.log(new Derived().step(n), Base.count(n));
// Only one call in several hundred goes back to the loop.
const seen = new Set();
deeply(n, () => {
  for (const f of others) {
    for (let depth = 0; depth < 1200; depth++) seen.add(JSON.stringify(deeply(depth, f)));
    console.log(...seen);
    seen.clear();
  }
});
