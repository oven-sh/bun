const [task, load, parent] = process.argv.slice(2);
const state = { busy: 0, started: 0, isOver: 0 };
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

function member() {
  const place = Atomics.add(state, "started", 1) + 1;
  if (task !== "wait for each other") return;
  if (place % 2) Atomics.wait(state, "started", place);
  else Atomics.notify(state, "started");
}

function startCrowd() {
  for (let i = 0; i < size; i++) new Thread(member);
}

// Enough for the spare VMs too.
const busy = 2 * navigator.hardwareConcurrency + 1;
for (let i = 0; i < busy; i++) new Thread(() => (Atomics.add(state, "busy", 1), keepBusy()));
while (Atomics.load(state, "busy") < busy) await Bun.sleep(1);

if (parent === "main") startCrowd();
else new Thread(() => (startCrowd(), keepBusy()));

const deadline = performance.now() + seconds * 1000;
while (Atomics.load(state, "started") < size && performance.now() < deadline) await Bun.sleep(1);
console.log(state.started === size ? "done" : `${state.started} of ${size} have started`);
Atomics.store(state, "isOver", 1);
