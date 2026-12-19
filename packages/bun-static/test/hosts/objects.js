// Random changes to objects and their prototypes, between accesses whose caches have to notice.
let seed = +(process.argv[2] ?? 1);
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const pick = list => list[below(list.length)];
const SYMBOL = Symbol("s");
const key = () => (below(3) ? pick(["a", "b", "c"]) : pick(["d", SYMBOL, "k" + below(150), "k" + below(4)]));
const object = () => pick(pool);
const value = () =>
  pick([() => below(9), () => "text of some length " + below(9), () => ({ a: [below(9)] }), object, () => {}])();
const show = x => (Object(x) === x ? `#${pool.indexOf(x)}` : String(x));

const makers = [
  () => ({}),
  () => ({ a: value(), b: value() }),
  () => ({ ...object(), c: 1 }),
  () => [value(), value()],
  () => Object.create(object()),
  () => Object.create(null),
  () => Object.assign(() => {}, { a: 1 }),
  () => new Proxy(Object.create(null), {}),
  () => {
    function F() {
      this.a = value();
      this.b = F;
    }
    if (below(2)) F.prototype = object();
    return new F();
  },
  () => {
    const held = value();
    return new (class extends class {
      b = held;
    } {
      get c() {
        return { a: held };
      }
    })();
  },
];
const pool = [{}, {}, { a: 1 }, [], {}, Object.create({ b: 2 })];
const reads = [
  o => o.a,
  o => o.b,
  o => o.c,
  o => o[SYMBOL],
  o => o[key()],
  o => o.a?.a?.b,
  o => o.c?.a === o.b?.c,
  o => typeof o.c?.a?.[0],
  o => "a" in o,
  o => key() in o,
  o => Object.hasOwn(o, "b"),
  o => (o.a = value()),
  o => (o.b = value()),
];
const changes = [
  o => (o.c = value()),
  o => (o[key()] = value()),
  o => delete o.a,
  o => delete o[key()],
  o =>
    Reflect.defineProperty(o, key(), {
      value: value(),
      writable: below(4) > 0,
      enumerable: !below(2),
      configurable: below(9) > 0,
    }),
  o => {
    let held = value();
    // The getter lets go of whatever its caller may have borrowed.
    const get = () => (Reflect.deleteProperty(object(), "a"), below(2) ? held : { a: [held] });
    return Reflect.defineProperty(o, key(), {
      get,
      set: below(2) ? x => void (held = x) : undefined,
      configurable: true,
    });
  },
  o => Reflect.setPrototypeOf(o, below(4) ? pick([{ a: value() }, Object.create({ c: value() })]) : null),
  o => below(6) || pick([Object.freeze, Object.seal, Object.preventExtensions])(o),
  o => {
    for (let n = below(6) ? 3 : 120; n--;) o["k" + n] = n;
  },
  o =>
    Reflect.ownKeys(o)
      .filter(key => key !== "name" && key !== "length")
      .map(String)
      .join(),
  o => (pool[below(pool.length)] = Object.getPrototypeOf(o)?.b ? Object.getPrototypeOf(o) : o),
  ...[0, 1, 2].map(() => () => (pool[below(pool.length)] = pick(makers)())),
];
for (let round = 0; round < 1500; round++) {
  const seen = [];
  for (let n = 0; n < 40; n++) {
    try {
      seen.push(show(pick(n < 2 ? changes : reads)(object())));
    } catch (error) {
      seen.push(error.name);
    }
  }
  console.log(seen.join(" "));
}
