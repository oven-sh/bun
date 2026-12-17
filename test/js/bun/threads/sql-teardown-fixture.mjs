const [url, how] = process.argv.slice(2);
const state = { connected: 0, exiting: 0 };
const threads = Array.from({ length: 8 }, () => new Thread(work));

// The error for closing one of these connections is the first of the realm.
async function work() {
  await new Bun.SQL(url, { max: 1 }).connect();
  Atomics.add(state, "connected", 1);
  while (!Atomics.load(state, "exiting")) await new Promise(setImmediate);
}

// They end by themselves, after the listeners and before they are terminated.
if (how === "ending") process.on("exit", () => Atomics.store(state, "exiting", 1));
while (Atomics.load(state, "connected") < threads.length) await new Promise(setImmediate);
process.exit(7);
