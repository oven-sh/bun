// Static objects in the contexts of node:vm.
import { AsyncLocalStorage } from "node:async_hooks";
import { promises } from "node:fs";
import { types } from "node:util";
import vm from "node:vm";

const log = (...values) => console.log(JSON.stringify(values));
const turn = () => new Promise(resolve => setTimeout(resolve, 1));

// A context has its own built-ins behind the object's properties.
const sandbox = vm.createContext({ __proto__: null, n: 1, nothing: undefined });
const run = (code, options) => vm.runInContext(code, sandbox, options);
log(
  run("var a = n + 1; function f() {} let b = 3; [typeof Error, nothing, typeof missing]"),
  Object.keys(sandbox).sort(),
);
log(run("try { missing } catch (e) { e instanceof ReferenceError }"), vm.runInNewContext("Math.max(x, 2)", { x: 3 }));

// Contexts and weak keys last as long as their static objects.
const contexts = Array.from({ length: 20 }, (_, n) => vm.createContext({ n }));
const keys = Array.from({ length: 50 }, () => ({}));
const [mark, isMarked, store] = run(
  "const s = new WeakSet(); let held; [o => void s.add(o), o => s.has(o), o => held = o ?? held]",
);
keys.forEach(o => mark(o));
store({ inner: Array.from({ length: 50 }, () => ({})) }).inner.forEach(o => mark(o));
for (let round = 0; round < 4; round++) {
  for (let n = 0; n < 5000; n++) isMarked({ n });
  (await turn(), Bun.gc(true));
}
log(
  contexts.map(context => vm.runInContext("n", context)),
  keys.every(o => isMarked(o)),
  store().inner.every(o => isMarked(o)),
);

// A timeout passes through static frames, and what they had started still happens.
const pending = [];
sandbox.through = f => {
  pending.push(
    Promise.resolve().then(() => "job"),
    turn(),
    promises.access("."),
  );
  return [f()];
};
sandbox.retrying = f => {
  try {
    f();
  } catch {
    f();
  }
};
sandbox.read = o => o.x.y;
for (const code of [
  "through(() => through(() => { for (;;); }))",
  "for (;;) try { retrying(() => { for (;;); }) } catch {}",
  ...Array(10).fill("for (;;) read({ get x() { return { y: n } } })"),
])
  try {
    log(run(code, { timeout: pending.length ? 10 : 500 }));
  } catch (error) {
    log(error.code, run("read({ x: { y: b } })"));
  }
log(await Promise.all(pending));

// Looking at data cannot throw an error of the main realm.
sandbox.data = { __proto__: null, x: 1 };
sandbox.list = Object.setPrototypeOf([1], null);
for (const use of [
  "o.x",
  "o.y = 1",
  "'x' in o",
  "delete o.y",
  "keys(o)",
  "prototypeOf(o)",
  "l[0]",
  "l.length",
  "n",
  "for (const k in o);",
])
  log(
    use,
    run(`((o, l, { keys, getPrototypeOf: prototypeOf }, own, foreign) => {
      (function descend() {
        try { descend() } catch {}
        try { ${use} } catch (error) { foreign ||= error.constructor !== own }
      })();
      return foreign;
    })(data, list, Object, RangeError, false)`),
  );

// Neither can a prototype or a receiver of the script's choice get anything of the main realm.
log(
  run(`const seen = [], note = x => seen.push(x instanceof Object);
    const spy = new Proxy({}, { defineProperty: (_, key, descriptor) => note(descriptor) });
    for (const key of ["x", "z", 0]) Reflect.set(data, key, 1, spy);
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    for (const prototype of [proxy, new Proxy(data, {})])
      for (const use of [() => data.z, () => data.z = 1, () => "z" in data])
        try { Object.setPrototypeOf(data, prototype), use() } catch (error) { note(error) }
    Object.setPrototypeOf(data, { get z() { return this.x }, set z(x) { this.w = x } });
    [seen, data.x = 2, data.z, data.z = 3, list[1] = 4, delete globalThis.nothing, "nothing" in globalThis]`),
  { ...sandbox.data },
  sandbox.list.length,
);
log(structuredClone(run("Object.defineProperty(new Map([[1, 2]]), Symbol.iterator, { get() { throw 1 } })")).size);

// Nor can an error in any other trap, not even with nothing but the global object.
const bare = o => Object.setPrototypeOf(o, null);
for (const [o, use] of [
  ...["-1", "Symbol()", "revoked"].map(length => [bare([]), `o.length = ${length}`]),
  [bare([1]), "Object.create(o), o[0].x.y"],
  [bare(new Error("a")), "Object.setPrototypeOf(o, revoked), Reflect.ownKeys(o), o.z"],
  [
    bare({ host: vm.runInThisContext("({ __proto__: null, constructor: 1 })") }),
    "Object.setPrototypeOf(o, Object.setPrototypeOf(o.host, revoked)).z",
  ],
  [
    bare({}),
    "({}).__proto__.__defineGetter__('configurable', revoked), Object.defineProperty(o, 'z', { __proto__: null })",
  ],
  [
    0,
    `for (var n = 0; n < 30000; n++) globalThis["k" + n] = n;
    ((global, keys, own, left, foreign) => {
      (function descend() {
        try { descend() } catch {}
        try { if (left && --left % 500 === 0) keys(global), left = 0 } catch (error) { if (error.constructor !== own) foreign = error }
      })();
      if (foreign) throw foreign;
    })(globalThis, Reflect.ownKeys, RangeError, 5000)`,
  ],
])
  log(
    vm.runInNewContext(
      `const { proxy: revoked, revoke } = Proxy.revocable(() => {}, {});
      try { revoke(); ${use}; "fine" } catch (error) { error.name + " " + (error instanceof Error) }`,
      bare({ o }),
    ),
  );

// What crosses as a copy does not get its first prototype back.
for (const prototype of [null, run("Object.prototype")])
  for (const o of [new Date(1), /a/, Object(1), new ArrayBuffer(1), new Uint8Array(1)])
    log(run("(o, p) => Object.getPrototypeOf(o) === p")(Object.setPrototypeOf(o, prototype), prototype));
log(run("[Object('a'), Object(1)]"), new TextDecoder().decode(run("Uint8Array.of(97).buffer")));

// The jobs of a context with a queue of its own have the asynchronous context in which they were made.
const storage = new AsyncLocalStorage();
const queued = vm.createContext(
  { say: what => log(what, storage.getStore()), enter: x => storage.enterWith(x) },
  { microtaskMode: "afterEvaluate" },
);
vm.runInContext("var gate = Promise.withResolvers(); gate.promise.then(() => say('none'))", queued);
storage.run(1, () => vm.runInContext("gate.promise.then(() => say('first'))", queued));
storage.run(2, () => vm.runInContext("gate.resolve(), say('second'), enter(3), say('entered')", queued));

const dropped = Array.from(
  { length: 30 },
  () => new WeakRef(Object.assign(vm.createContext(vm.constants.DONT_CONTEXTIFY), { log })),
);
for (let n = 0; n < 4; n++) (await turn(), Bun.gc(true));
log(dropped.filter(reference => reference.deref()).length < 10);

// Neither a context that has been read from nor a store that has been lent to one is kept.
const used = Array.from({ length: 30 }, () => {
  const [context, store] = [vm.createContext(vm.constants.DONT_CONTEXTIFY), {}];
  storage.run(store, () => vm.runInContext("({ n: 1 })", context).n + run("1"));
  return [new WeakRef(context), new WeakRef(store)];
});
for (let n = 0; n < 4; n++) (await turn(), Bun.gc(true));
log([0, 1].map(n => used.filter(pair => pair[n].deref()).length < 10));
log(Object.keys(structuredClone(Array(20000).fill(run("Array.from({ length: 20000 }, () => ({}))")))).length);

// Asking for the kind of an object does not look at what it holds.
let depth = 0;
for (
  let o = run("Array(50000).fill().reduce(inner => ({ inner }), 0)");
  o && !types.isProxy(o) && !types.isMap(o);
  o = o.inner
)
  depth++;
log(depth);
