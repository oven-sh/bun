// The methods of classes that are made late are found, and so is whatever takes their place.
let seed = +process.argv[2];
const below = n => (seed = (seed * 48271) % 2147483647) % n;
const pick = list => list[below(list.length)];
const method =
  (n = below(1000)) =>
  () =>
    n;
const makers = [
  (n = below(1000)) =>
    class {
      a() {
        return n;
      }
      get b() {
        return () => n + 1;
      }
      set b(_) {}
    }.prototype,
  () => Object.assign(function () {}.prototype, { a: method(), b: method() }),
  () => ({ a: method(), constructor: Object }),
];
const changes = [
  p => (p.a = method()),
  p => (p.b = method()),
  p => {
    for (let n = 0; n < 300; n++) p.a = method();
  },
  (p, key) => (p[key] = method()),
  (p, key) => delete p[key],
  (p, key) => Reflect.set(p, key, method()),
  (p, key) => Reflect.set({}, key, method(), p),
  (p, key) => Object.assign(p, { [key]: method() }),
  (p, key) =>
    Object.defineProperty(p, key, { value: method(), writable: true, configurable: true, enumerable: !below(2) }),
  (p, key, f = method()) => Object.defineProperty(p, key, { get: () => f, set() {}, configurable: true }),
  p =>
    new (class extends function () {
      return p;
    } {
      a = method();
    })(),
  p => (p["other" + below(50)] = 1),
  () => below(20) || Bun.gc(true),
];
let sum = 0;
for (let round = 0; round < process.argv[3]; round++) {
  const chain = [pick(makers)(), pick(makers)()];
  const o = Object.create(Object.setPrototypeOf(...chain));
  for (let step = 0; step < 20; step++) {
    for (let n = pick([1, 3, 400]); n--;)
      sum = (3 * sum + (o.a?.() ?? 1) + 2 * (o.b?.() ?? 1) + (o["ab"[n & 1]]?.() ?? 1)) % 1e9;
    pick(changes)(pick(chain), pick("ab"));
    if (!below(10)) await new Promise(setImmediate);
  }
}
console.log(sum);
