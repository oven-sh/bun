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

// Hidden from the compiler.
const key = JSON.parse('"owner"');
const value = JSON.parse("1.5");

// The store's result and the field's state, if the store is first and if it is second.
const outcomes = {
  delete: ["true absent", "true writable 1.5"],
  readOnly: ["true read-only 7", "false read-only 7"],
  accessor: ["true accessor 7", "false accessor 7"],
}[change]!;

function race(spins: number) {
  const task = new Task();
  const proxy = new Proxy(task, {});
  const step = new Int32Array(new SharedArrayBuffer(4));
  const thread = new Thread(() => {
    Atomics.store(step, 0, 1);
    while (Atomics.load(step, 0) === 1);
    if (change === "delete") Reflect.deleteProperty(task, key);
    else Reflect.defineProperty(task, key, change === "readOnly" ? { value: 7, writable: false } : { get: () => 7 });
  });
  while (!Atomics.load(step, 0));
  Atomics.store(step, 0, 2);
  for (let i = 0; i < spins; i++) Atomics.load(step, 0);
  const isStored = way === "a Proxy" ? Reflect.set(proxy, key, value) : Reflect.set({}, key, value, task);
  thread.join();

  const descriptor = Object.getOwnPropertyDescriptor(task, key);
  const kind = descriptor?.get ? "accessor" : descriptor?.writable ? "writable" : "read-only";
  const outcome = `${isStored} ${descriptor ? `${kind} ${Reflect.get(task, key)}` : "absent"}`;
  if (!outcomes.includes(outcome)) throw new Error(outcome);
  return outcome === outcomes[0];
}

// Closes in on the moment at which the order turns.
let turns = 0;
for (let spins = 0, wasFirst = true; turns < 500 && performance.now() < (turns > 100 ? 2_000 : 10_000);) {
  const isFirst = race(spins);
  spins = isFirst ? spins * 2 + 1 : spins >> 1;
  if (isFirst !== wasFirst) turns++;
  wasFirst = isFirst;
}
console.log(turns > 1 && new Task().owner.id ? "done" : "the threads never met");
