// A loop that does nothing but ask sees the write, in a program of which the compiler knows everything.
// Env: BUN_JSC_useJSThreads=1
const progress = { hasBegun: false };

function race(name, loop, write) {
  progress.hasBegun = false;
  const thread = new Thread(() => {
    progress.hasBegun = true;
    loop();
  });
  while (!progress.hasBegun);
  // The loop cannot tell that it runs without doing more than ask. A write that comes early only asks less of it.
  for (let i = 0; i < 100_000 && progress.hasBegun; i++);
  write();
  thread.join();
  console.log(name);
}

const ctl = { stop: false };
race(
  "a field",
  () => {
    while (!ctl.stop);
  },
  () => (ctl.stop = true),
);

let stopped = false;
race(
  "a variable",
  () => {
    while (!stopped);
  },
  () => (stopped = true),
);

const bytes = new Uint8Array(2);
race(
  "an element of a view",
  () => {
    while (!bytes[1]);
  },
  () => (bytes[1] = 1),
);

const data = new DataView(new ArrayBuffer(4));
race(
  "a word of a DataView",
  () => {
    while (!data.getInt32(0));
  },
  () => data.setInt32(0, 1),
);

const rows = [[0]];
race(
  "a row",
  () => {
    while (!rows[0][0]);
  },
  () => (rows[0] = [1]),
);

const jobs = [{ done: false }, { done: false }];
race(
  "a field that a callback reads",
  () => {
    while (!jobs.some(job => job.done));
  },
  () => (jobs[1].done = true),
);

const options = { last: false };
race(
  "a copy",
  () => {
    while (!{ ...options }.last);
  },
  () => (options.last = true),
);

function worker() {}
worker.stop = false;
race(
  "a property of a function",
  () => {
    while (!worker.stop);
  },
  () => (worker.stop = true),
);

class Gate {
  isOpen() {
    return false;
  }
}
const gate = new Gate();
race(
  "a method",
  () => {
    while (!gate.isOpen());
  },
  () => (Gate.prototype.isOpen = () => true),
);
