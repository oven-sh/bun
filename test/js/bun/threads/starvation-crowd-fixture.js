const [task, load, parent] = process.argv.slice(2);
const state = { busy: 0, done: 0, isOver: 0 };
// If only the overdue ones start, that is ten a second.
const [size, seconds] = [300, 15];

function spin() {
  for (const end = performance.now() + 1; performance.now() < end;);
}

const keepBusy = {
  "start a successor"() {
    spin();
    if (!Atomics.load(state, "isOver")) new Thread(keepBusy);
  },
  "fork and join"() {
    while (!Atomics.load(state, "isOver")) new Thread(spin).join();
  },
}[load];

const done = () => Atomics.add(state, "done", 1);
const member = {
  "end": done,
  "wait": () => (done(), Atomics.wait(state, "isOver", 0)),
  "await a child": () => new Thread(() => {}).asyncJoin().then(done),
  "follow endless ones": i => (done(), i % 100 === 50 && keepBusy()),
}[task];

function startCrowd() {
  for (let i = 0; i < size; i++) new Thread(member, i);
}

// Enough for the spare VMs too.
const busy = 2 * navigator.hardwareConcurrency + 1;
for (let i = 0; i < busy; i++) new Thread(() => (Atomics.add(state, "busy", 1), keepBusy()));
while (Atomics.load(state, "busy") < busy) await Bun.sleep(1);

if (parent === "main") startCrowd();
else new Thread(() => (startCrowd(), keepBusy()));

const deadline = performance.now() + seconds * 1000;
while (Atomics.load(state, "done") < size && performance.now() < deadline) await Bun.sleep(1);
console.log(state.done === size ? "done" : `${state.done} of ${size}`);
Atomics.store(state, "isOver", 1);
Atomics.notify(state, "isOver");
