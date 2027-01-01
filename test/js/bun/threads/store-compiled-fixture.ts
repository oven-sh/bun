// A value of another type for a typed field stops the other threads. One of them deletes or redefines the field meanwhile.
const [way, change] = process.argv.slice(2);

class User {
  id: number = 1;
}
const nobody = new User();
class Task {
  owner: User = nobody;
  cost: number = 2;
}

// Hidden from the compiler. To add `length` to a typed array stops the other threads too.
const key = JSON.parse(way.includes("typed array") ? '"length"' : '"owner"');
const value = JSON.parse("1.5");

// The store's result and the field's state, if the store is first and if it is second.
const outcomes = {
  delete: ["true absent", "true writable 1.5"],
  readOnly: ["true read-only 7", "false read-only 7"],
  accessor: ["true accessor 7", "false accessor 7"],
  setter: ["true accessor 7", "true accessor set on the receiver"],
  uncover: ["true absent", "true absent, set on a prototype"],
  trap: ["true writable 1.5", "true writable 1.5, trapped"],
}[change]!;

const definition: PropertyDescriptor = change === "readOnly" ? { value: 7, writable: false } : { get: () => 7 };
definition.configurable = true;

let called = "";
if (change === "uncover")
  Object.defineProperty(Task.prototype, key, { set: () => void (called = ", set on a prototype") });

function race(spins: number) {
  const task = way.includes("typed array") ? new Uint8Array(1) : new Task();
  // With an heir, every round has the stop.
  if (way.includes("prototype") && !(key in Object.create(task))) throw new Error("no heir");
  called = "";
  if (way.includes("closed")) Object.preventExtensions(task);
  const handler = change === "trap" ? Object.create(null) : {};
  const proxy = way === "two Proxies" ? new Proxy(new Proxy(task, {}), Object.create(null)) : new Proxy(task, handler);
  const target = way.startsWith("a receiver") ? {} : way.startsWith("the target") ? task : proxy;
  const receiver = way.includes("Prox") ? proxy : task;
  let shown: unknown = 7;
  function set(this: unknown) {
    shown = this === receiver ? "set on the receiver" : "set on another object";
  }
  const step = new Int32Array(new SharedArrayBuffer(4));
  // Waits for the other thread, so it must not run while that is stopped.
  function trap(object: object, name: string, descriptor: PropertyDescriptor) {
    called = ", trapped";
    Atomics.store(step, 0, 3);
    while (Atomics.load(step, 0) === 3);
    return Reflect.defineProperty(object, name, descriptor);
  }
  const thread = new Thread(() => {
    Atomics.store(step, 0, 1);
    while (Atomics.load(step, 0) === 1);
    for (let i = 0; i < -spins; i++) Atomics.load(step, 0);
    if (change === "trap") {
      handler.defineProperty = trap;
      while (Atomics.load(step, 0) === 2);
      Atomics.store(step, 0, 4);
    } else if (change === "delete" || change === "uncover") Reflect.deleteProperty(task, key);
    else if (change === "setter") Reflect.defineProperty(task, key, { get: () => shown, set });
    else Reflect.defineProperty(task, key, definition);
  });
  while (!Atomics.load(step, 0));
  Atomics.store(step, 0, 2);
  for (let i = 0; i < spins; i++) Atomics.load(step, 0);
  const isStored = Reflect.set(target, key, value, receiver);
  Atomics.store(step, 0, 4);
  thread.join();

  const descriptor = Object.getOwnPropertyDescriptor(task, key);
  const kind = descriptor?.get ? "accessor" : descriptor?.writable ? "writable" : "read-only";
  const outcome = `${isStored} ${descriptor ? `${kind} ${Reflect.get(task, key)}` : "absent"}${called}`;
  if (!outcomes.includes(outcome)) throw new Error(outcome);
  return outcome === outcomes[0];
}

// Closes in on the moment at which the order turns.
let turns = 0;
for (let spins = 0, wasFirst = true; turns < 500 && performance.now() < (turns > 100 ? 2_000 : 10_000);) {
  const isFirst = race(spins);
  spins += (isFirst ? 1 : -1) * (1 + (Math.abs(spins) >> 1));
  if (isFirst !== wasFirst) turns++;
  wasFirst = isFirst;
}
console.log(turns > 1 && new Task().owner.id ? "done" : "the threads never met");
