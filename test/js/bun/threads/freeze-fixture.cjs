const { vi } = require("bun:test");
const { deepStrictEqual: same } = require("node:assert");
const { statSync } = require("node:fs");
const vm = require("node:vm");

const [name, action, change] = process.argv.slice(2);
const { log } = console;

/** Unlike an immediate join(), this never leaves the function to the native thread of the caller. */
function started(fn) {
  const state = { hasStarted: false };
  const thread = new Thread(() => {
    Atomics.store(state, "hasStarted", true);
    Atomics.notify(state, "hasStarted");
    return fn();
  });
  Atomics.wait(state, "hasStarted", false);
  return thread;
}

// What a thread can do to a property, and what stateOf() says if that was accepted.
const changes = {
  delete: [(object, key) => Reflect.deleteProperty(object, key), "absent"],
  accessor: [(object, key) => Reflect.defineProperty(object, key, { get: () => "new" }), "accessor new"],
  readOnly: [(object, key) => Reflect.defineProperty(object, key, { value: "new", writable: false }), "read-only new"],
};
const [makeChange, changedState] = changes[change] ?? [];

function stateOf(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor) return "absent";
  return `${descriptor.get ? "accessor" : descriptor.writable ? "writable" : "read-only"} ${object[key]}`;
}

/** console._stdout is a native value that reads process.stdout. */
function inGetterOfStdout(fn) {
  let calls = 0;
  Object.defineProperty(process, "stdout", { get: () => (calls++ || fn(), "old") });
}

function changeConsole(key) {
  let isAccepted;
  inGetterOfStdout(() => (isAccepted = started(() => makeChange(console, key)).join()));
  if (action === "define") Object.defineProperty(console, key, { configurable: false });
  else same((action === "freeze" ? Object.isFrozen : Object.isSealed)(Object[action](console)), true);
  same([isAccepted, stateOf(console, key)], [true, changedState]);
}

/** The store comes second, since the other thread may have read the old value. */
function storeToConsole(store) {
  let isAccepted;
  inGetterOfStdout(() => (isAccepted = started(() => makeChange(console, "_stdout")).join()));
  const isStored = store("_stdout", "other");
  const expected = change === "delete" ? [true, "writable other"] : [false, changedState];
  same([isAccepted, isStored, stateOf(console, "_stdout")], [true, ...expected]);
}

const stores = {
  store: (key, value) => Reflect.set(new Proxy(console, {}), key, value),
  receiver: (key, value) => Reflect.set({}, key, value, console),
  super(key, value) {
    if (this !== console) return stores.super.call(console, key, value);
    super[key] = value;
    return this[key] === value;
  },
};

const globalOf = sandbox => vm.runInContext("globalThis", vm.createContext(sandbox));

let mocks = 0;
function namespaceOf(exports) {
  const specifier = "mocked-" + mocks++;
  vi.doMock(specifier, () => exports);
  return import(specifier);
}

/** What `forwarderOf` gives passes its definitions on to an object with a lock of its own. */
async function changeBehind(forwarderOf) {
  const keys = Array.from({ length: 2000 }, (_, i) => "p" + i);
  let meetings = 0;
  while (meetings < 300 && performance.now() < (meetings ? 2_000 : 60_000)) {
    const object = Object.fromEntries(keys.map(key => [key, "old"]));
    const forwarder = await forwarderOf(object);
    const state = { isOver: false };
    const thread = started(() => {
      const accepted = [];
      // Each change is to the property after one that is done.
      for (let i = 0; i < keys.length; i += 2) {
        while (Object.getOwnPropertyDescriptor(object, keys[i]).configurable && !Atomics.load(state, "isOver"));
        if (makeChange(object, keys[i + 1])) accepted.push(keys[i + 1]);
      }
      return accepted;
    });
    try {
      Object[action](forwarder);
    } finally {
      Atomics.store(state, "isOver", true);
    }
    const accepted = thread.join();
    for (const key of accepted) same(stateOf(object, key), changedState);
    meetings += accepted.length;
  }
  if (!meetings) throw new Error("the threads never met");
}

/** The Proxy shows its own keys over those of `base`. Another thread uncovers one of the latter. */
async function closeOverlay(forwarderOf) {
  const base = { covered: 1, shown: 1 };
  let meanwhile;
  const overlay = new Proxy(
    { covered: 2 },
    {
      ownKeys: target => (meanwhile?.(), [...new Set([...Reflect.ownKeys(target), ...Reflect.ownKeys(base)])]),
      has: (target, key) => key in target || key in base,
      getOwnPropertyDescriptor: (target, key) =>
        Reflect.getOwnPropertyDescriptor(target, key) ?? Reflect.getOwnPropertyDescriptor(base, key),
    },
  );
  const forwarder = await forwarderOf(overlay);
  meanwhile = () => started(() => makeChange(overlay, "covered")).join();
  Object[action](forwarder);
  for (const key in base) same([key, Reflect.defineProperty(forwarder, key, { get() {} })], [key, false]);
}

const cases = {
  "a native value changes while its getter runs": () =>
    action in stores ? storeToConsole(stores[action]) : changeConsole("_stdout"),
  "a later property changes while the getter of a native value runs": () => changeConsole("_stderr"),

  "a setter appears while a store through a Proxy reads a native value"() {
    const proxy = new Proxy(console, {});
    const calls = [];
    function set(value) {
      calls.push([this === proxy, value]);
    }
    if (change === "delete") Object.setPrototypeOf(console, Object.create(null, { _stdout: { set } }));
    const meanwhile = makeChange ?? ((object, key) => Reflect.defineProperty(object, key, { set }));
    inGetterOfStdout(() => started(() => meanwhile(console, "_stdout")).join());
    if (action === "assign") Object.assign(proxy, { _stdout: "other" });
    else same(Reflect.set(proxy, "_stdout", "other"), true);
    same([calls, Object.hasOwn(console, "_stdout")], [[[true, "other"]], change !== "delete"]);
  },

  // A mocked module describes the receiver's property before it stores to it.
  async "a native value changes while a store reads it"() {
    const namespace = await namespaceOf({});
    const receiver = action === "proxy" ? new Proxy(console, {}) : console;
    storeToConsole((key, value) => Reflect.set(namespace, key, value, receiver));
  },

  // The setter locks the Proxy after its target. A third thread locks the two in the other order.
  "a property is defined while its native setter is reached through a Proxy"() {
    const target = statSync(__filename);
    const proxy = new Proxy(target, {});
    const setAtime = target.__lookupSetter__("atime");
    const state = { isOver: false, stores: 0 };
    const threads = [
      () => (Reflect.set(proxy, "mtime", "other"), Atomics.add(state, "stores", 1)),
      () => setAtime.call(proxy, 1),
    ].map(fn =>
      started(() => {
        while (!Atomics.load(state, "isOver")) fn();
      }),
    );
    try {
      for (let round = 0, end = performance.now() + 1000; round < 20_000 && performance.now() < end; round++) {
        delete target.mtime;
        for (let i = round % 64; i--;) Atomics.load(state, "isOver");
        Object.defineProperty(target, "mtime", { value: "new", writable: false, configurable: true });
        for (
          const stores = Atomics.load(state, "stores");
          Atomics.load(state, "stores") === stores && performance.now() < end;
        );
        same(stateOf(target, "mtime"), "read-only new");
      }
    } finally {
      Atomics.store(state, "isOver", true);
      threads.forEach(thread => thread.join());
    }
  },

  "a property of a contextified object changes": () => changeBehind(globalOf),
  "an export of a mocked module changes": () => changeBehind(namespaceOf),

  "a context leaves out no key of an overlay": () => closeOverlay(globalOf),
  "a mocked module leaves out no key of an overlay": () => closeOverlay(namespaceOf),

  "a context leaves out no key whose deletion is being refused"() {
    const state = { step: 0 };
    const goTo = step => (Atomics.store(state, "step", step), Atomics.notify(state, "step"));
    const deleteProperty = () => (goTo(1), Atomics.wait(state, "step", 1), false);
    const global = globalOf(new Proxy({}, { deleteProperty }));
    global[0] = "old";
    const thread = started(() => makeChange(global, "0"));
    Atomics.wait(state, "step", 0);
    try {
      Object[action](global);
    } finally {
      goTo(2);
    }
    same([thread.join(), Object.isFrozen(global)], [false, true]);
  },
};

const elsewhere = fn => (globalThis.Thread ? started(fn).join() : fn());

function attempt(fn) {
  try {
    fn();
    return "returned";
  } catch (error) {
    return String(error);
  }
}

// These have no race. What they return is compared with a run without threads.
const comparisons = {
  "the steps that a contextified Proxy sees"() {
    const steps = [];
    const handler = {};
    for (const trap of ["getOwnPropertyDescriptor", "defineProperty"]) {
      handler[trap] = (target, key, descriptor) => {
        if (key === "a") steps.push([trap, descriptor]);
        return Reflect[trap](target, key, descriptor);
      };
    }
    return [attempt(() => Object.freeze(globalOf(new Proxy({ a: 1 }, handler)))), steps];
  },

  "a contextified Proxy with an ownKeys trap": () =>
    ["seal", "freeze"].map(action => {
      const target = {};
      return [
        attempt(() => Object[action](globalOf(new Proxy(target, { ownKeys: () => ["a"] })))),
        stateOf(target, "a"),
      ];
    }),

  "a contextified Proxy that refuses a definition"() {
    const target = { a: 1 };
    const defineProperty = (target, key, to) => to.writable !== false && Reflect.defineProperty(target, key, to);
    const result = attempt(() => Object.freeze(globalOf(new Proxy(target, { defineProperty }))));
    return [result, Object.getOwnPropertyDescriptor(target, "a")];
  },

  "a contextified Proxy that waits for a deletion"() {
    let isDeleted;
    function defineProperty(target, key, descriptor) {
      if (key !== "escape") return Reflect.defineProperty(target, key, descriptor);
      isDeleted = elsewhere(() => delete global.escape);
      return false;
    }
    const global = globalOf(new Proxy({}, { defineProperty }));
    return [attempt(() => Object.freeze(global)), isDeleted];
  },

  async "an export of a mocked module that waits for a reader"() {
    let read;
    const exports = Object.defineProperty({ a: 1 }, "a", { get: () => read?.(), set() {} });
    const namespace = await namespaceOf(exports);
    read = () => elsewhere(() => void Object.create(exports));
    return [attempt(() => Object.freeze(namespace)), Reflect.set(namespace, "a", 2)];
  },

  "a trap that waits for the first read of a native value"() {
    const captured = error => (Error.captureStackTrace(error), error);
    const { PassThrough, Transform } = require("node:stream");
    return [
      [console, "_stdout", "delete"],
      [captured(new Error()), "stack", "delete"],
      [captured(new Error()), "stack", "accessor"],
      [PassThrough, "name", "delete"],
      [Transform, "name", "accessor"],
    ].map(([object, key, change]) => {
      const preventExtensions = () => (elsewhere(() => void object[key]), Reflect.preventExtensions(object));
      function getOwnPropertyDescriptor(_, name) {
        const descriptor = Reflect.getOwnPropertyDescriptor(object, name);
        if (name === key) changes[change][0](object, key);
        return descriptor;
      }
      const proxy = new Proxy(object, { preventExtensions, getOwnPropertyDescriptor });
      return [attempt(() => Object.freeze(proxy)), stateOf(object, key)];
    });
  },

  async "the lookups of a trap in a store that waits for a redefinition"() {
    const namespace = await namespaceOf({});
    let lookups = 0;
    const handler = {
      get getOwnPropertyDescriptor() {
        lookups++;
      },
    };
    inGetterOfStdout(() => elsewhere(() => Reflect.defineProperty(console, "_stdout", { enumerable: true })));
    const isStored = Reflect.set(namespace, "_stdout", "other", new Proxy(console, handler));
    return [isStored, lookups, stateOf(console, "_stdout")];
  },

  "the getter of a native value that changes its object"() {
    inGetterOfStdout(() => delete console._stderr);
    return attempt(() => Object.seal(console));
  },

  "what Error.prepareStackTrace sees": () =>
    ["seal", "freeze"].map(action => {
      const error = new Error();
      Error.prepareStackTrace = it => [Object.isExtensible(it), Reflect.set(it, "frames", 1)].join();
      return [attempt(() => Object[action](error)), error.stack];
    }),
};

async function main() {
  const end = new Int32Array(new SharedArrayBuffer(4));
  if (globalThis.Thread) started(() => Atomics.wait(end, 0, 0));
  try {
    if (name in comparisons) log(JSON.stringify(await comparisons[name]()));
    else await cases[name]();
  } finally {
    Atomics.store(end, 0, 1);
    Atomics.notify(end, 0);
  }
  log("done");
}
main();
