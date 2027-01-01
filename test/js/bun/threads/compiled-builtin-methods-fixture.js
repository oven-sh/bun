// One thread shadows built-in methods of objects while another calls them.
// This is a program of its own because one that can restrict objects looks every method up by name.
function oneOf(actual, ...expected) {
  if (!expected.includes(actual)) throw new Error(`unexpected ${typeof actual} ${String(actual)}`);
}
// The build knows nothing of what comes out.
const hidden = value => new WeakRef([value]).deref()[process.argv.length > 0 ? 0 : "x"];
const own = () => "own";

function check(make, name, call, result) {
  for (const shadow of [o => (o[name] = own), o => Object.setPrototypeOf(o, { [name]: own })]) {
    const objects = Array.from({ length: 200 }, () => hidden(make()));
    const state = { started: 0, done: 0 };
    const reader = new Thread(() => {
      Atomics.store(state, "started", 1);
      while (!Atomics.load(state, "done")) for (const o of objects) oneOf(call(o)[0], result, "own");
      for (const o of objects) oneOf(call(o)[0], "own");
    });
    while (!Atomics.load(state, "started"));
    try {
      for (const o of objects) {
        oneOf(call(o)[0], result);
        shadow(o);
        oneOf(call(o)[0], "own");
      }
    } finally {
      Atomics.store(state, "done", 1);
    }
    reader.join();
  }
  oneOf(call(hidden({ [name]: own }))[0], "own");
}

const get = o => [o.get("key")];
const has = o => [o.has("key")];
const indexOf = o => [o.indexOf("e")];
const charCodeAt = o => [o.charCodeAt(1)];
check(() => new Map([["key", 1]]), "get", get, 1);
check(() => new Map([["key", 1]]), "has", has, true);
check(() => new Set(["key"]), "has", has, true);
check(() => ["k", "e"], "indexOf", indexOf, 1);

new Thread(() => {
  for (const text of ["key", "key" + process.pid, "key☃", new String("key")]) {
    oneOf(indexOf(hidden(text))[0], 1);
    oneOf(charCodeAt(hidden(text))[0], 101);
  }
  oneOf(charCodeAt(hidden({ charCodeAt: own }))[0], "own");
  for (const other of [undefined, 1, new Set(), { get: Map.prototype.get }]) {
    let error;
    try {
      get(hidden(other));
    } catch (thrown) {
      error = thrown;
    }
    oneOf(error?.name, "TypeError");
  }
}).join();
console.log("ok");
