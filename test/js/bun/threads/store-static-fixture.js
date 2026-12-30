// The first change to a class that has static fields stops the other threads. One of them changes the same property meanwhile.
// The test puts `classes` in front of this. Each has the field `flag` and the method `isOn`.
const [key, change] = process.argv.slice(2);
const value = JSON.parse("1.5");

// The store's result and the property's state, if the store is first and if it is second.
const outcomes = {
  delete: ["true absent", "true writable 1.5"],
  readOnly: ["true read-only 7", "false read-only 7"],
  accessor: ["true accessor 7", "false accessor 7"],
}[change];
const definition = change === "readOnly" ? { value: 7, writable: false } : { get: () => 7 };
definition.configurable = true;

// Closes in on the moment at which the order turns.
const seen = new Set();
let spins = 0;
for (const target of classes) {
  target.isOn();
  const step = new Int32Array(new SharedArrayBuffer(4));
  const thread = new Thread(delay => {
    Atomics.store(step, 0, 1);
    while (Atomics.load(step, 0) === 1);
    for (let i = 0; i < delay; i++) Atomics.load(step, 0);
    if (change === "delete") Reflect.deleteProperty(target, key);
    else Reflect.defineProperty(target, key, definition);
  }, -spins);
  while (!Atomics.load(step, 0));
  Atomics.store(step, 0, 2);
  for (let i = 0; i < spins; i++) Atomics.load(step, 0);
  const isStored = Reflect.set({}, key, value, target);
  thread.join();

  const descriptor = Object.getOwnPropertyDescriptor(target, key);
  const kind = descriptor?.get ? "accessor" : descriptor?.writable ? "writable" : "read-only";
  const outcome = `${isStored} ${descriptor ? `${kind} ${target[key]}` : "absent"}`;
  if (!outcomes.includes(outcome)) throw new Error(outcome);
  seen.add(outcome);
  spins += (outcome === outcomes[0] ? 1 : -1) * (1 + (Math.abs(spins) >> 1));
}
console.log(seen.size === 2 ? "done" : "the threads never met");
