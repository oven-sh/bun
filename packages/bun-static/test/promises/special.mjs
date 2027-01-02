// What random.mjs does not get to.
const one = process.argv.length - 1;
const turn = () => new Promise(resolve => setImmediate(resolve));
function collect() {
  Bun.gc(true);
  // These take the place of whatever has been freed.
  const fresh = [];
  for (let n = 0; n < 500; n++) fresh.push({ n }, { n, a: n, b: n }, [n], () => n, new Promise(() => {}));
  return fresh.length;
}
const namesIn = ({ stack }) => stack.match(/(?<= at )(async |new )?[\w$]+(?= \()/g)?.join();

// Only the promise has its reaction, however many properties it gets before and after.
for (const before of [0, 1, 40, 3000])
  for (const after of [0, 1, 3000]) {
    const add = (o, count, name) => {
      for (let n = 0; n < count; n++) o[name + n] = [n];
    };
    const [resolvers, results] = [[], []];
    for (const react of [
      promise => promise.then(x => x + before),
      promise => promise.catch(x => x + before),
      promise => promise.finally(() => results.push(after)),
      promise => Promise.all([before, promise]),
      promise => Promise.race([promise]),
      async promise => promise,
      async promise => (await promise) + before,
    ]) {
      const promise = new Promise(resolve => resolvers.push(resolve));
      add(promise, before, "a");
      react(promise).then(x => results.push(x));
      add(promise, after, "b");
      delete promise.a0;
    }
    await turn();
    collect();
    for (const resolve of resolvers) resolve(one);
    await turn();
    console.log(before, after, results.join());
  }

// The same for what a stack trace knows of it.
{
  const { promise: gate, resolve } = Promise.withResolvers();
  async function inner() {
    await gate;
    throw new Error("inner");
  }
  async function middle(count) {
    const promise = inner();
    for (let n = 0; n < count; n++) promise["p" + n] = n;
    await Promise.all([1, promise]);
  }
  async function outer(count) {
    await middle(count);
  }
  for (const count of [0, 1, 3000]) outer(count).catch(error => console.log(namesIn(error)));
  await turn();
  (collect(), resolve(), await turn());
}

// A call may get its first waiter while it runs, and calls may wait for each other.
{
  async function late(promise) {
    await promise;
  }
  async function running() {
    await one;
    late(own);
    console.log(namesIn(new Error("first")), namesIn(new Error("second")));
  }
  const own = running();
  await turn();

  const { promise: gate, resolve } = Promise.withResolvers();
  async function outside() {
    await gate;
    console.log(new Error("first").stack.includes("ping"), new Error("second").stack.includes("ping"));
  }
  async function ping() {
    await one;
    await Promise.all([ponged, outside()]);
  }
  const ponged = late(ping());
  await turn();
  (resolve(), await turn());
}

// Any constructor may give it its prototype.
{
  function Wide() {
    for (let n = 0; n < 20; n++) this["p" + n] = n;
  }
  class Fields {
    a = 1;
    b = 2;
  }
  class Derived extends Promise {
    a = [1];
    #b = [2];
    get b() {
      return this.#b;
    }
  }
  const lacksPrototype = Object.assign(function () {}, { prototype: null });
  const aboveProxy = Object.assign(function () {}, { prototype: new Proxy({}, {}) });
  const targets = [Wide, Fields, Derived, class {}, lacksPrototype, aboveProxy, new Proxy(Fields, {}), Wide.bind()];
  for (const target of [...targets, Object, Array, Map, Error, Uint8Array]) {
    for (let n = 0; n < 100 && targets.includes(target); n++) new target(() => {});
    const { promise: gate, resolve } = Promise.withResolvers();
    const promise = Reflect.construct(Promise, [resolve => gate.then(resolve)], target);
    const next = Promise.prototype.then.call(Object.assign(promise, { constructor: Promise }), x => [x]);
    (collect(), resolve(one));
    console.log(Object.getPrototypeOf(promise) === target.prototype, Object.keys(promise).join(), (await next)[0]);
  }
  const derived = Derived.resolve(one).then(x => x);
  console.log(derived.a[0], derived.b[0], await derived);
}

// Nothing else passes for one.
for (const other of [
  { value: one },
  { ...Promise.resolve(one) },
  Object.assign(Object.create(Promise.prototype), Promise.resolve(one)),
  Object.create(Promise.resolve(one)),
  new Proxy(Promise.resolve(one), {}),
  (async function* () {})(),
  Promise.prototype,
  "text",
  one,
])
  try {
    console.log(Promise.prototype.then.call(other));
  } catch (error) {
    console.log(error.message);
  }

// Errors from one place share their frames, and each still has its own.
{
  class First extends Error {}
  class Second extends First {}
  function make(C) {
    return [new C("message")][0];
  }
  function above(C) {
    return [make(C)][0];
  }
  function construct(target) {
    return [Reflect.construct(Error, ["message"], target)][0];
  }
  function top(f, x) {
    return [f(x)][0];
  }
  const errors = [];
  for (const limit of [3, 2, 3]) {
    Error.stackTraceLimit = limit;
    for (const C of [Error, First, Second, TypeError, Error]) errors.push(top(above, C));
    Error.stackTraceLimit = 1;
    for (const target of [Error, construct, Error]) errors.push(top(construct, target));
    for (const name of ["one", "other", "one"]) {
      const f = Object.defineProperty(() => [new Error(name)][0], "name", { value: name });
      errors.push(top(f));
    }
    if (limit === 2) collect();
  }
  (function again() {
    Error.captureStackTrace(errors[0]);
  })();
  errors[1].stack = " at changed (";
  collect();
  for (const error of errors) console.log(namesIn(error));

  // Too long to be shared.
  Error.stackTraceLimit = 200;
  function deep(n) {
    return n ? [deep(n - 1)][0] : new Error("deep");
  }
  for (let n = 115; n < 135; n++) console.log(namesIn(deep(n * one)).match(/deep/g).length);
}
