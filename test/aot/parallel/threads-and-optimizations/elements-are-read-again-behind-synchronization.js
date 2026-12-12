// What was read of a view in front of a join, a lock or an atomic operation is read again behind it.
// Env: BUN_JSC_useJSThreads=1
const view = new Int32Array(8);
const signals = new Int32Array(1);
const ctl = { go: 0, done: 0 };
const lock = new Lock();

function start(step) {
  return new Thread(() => {
    while (ctl.go !== step);
    lock.hold(() => {
      view.fill(step);
      Atomics.store(signals, 0, step);
      Atomics.store(ctl, "done", step);
    });
  });
}

// The step is computed from the first read, so that the plain store cannot pass it.
function byJoin(thread, i) {
  const before = view[i];
  ctl.go = before + 1;
  thread.join();
  return [before, view[i]];
}

function byProperty(i) {
  const before = view[i];
  ctl.go = before + 1;
  while (Atomics.load(ctl, "done") !== 2);
  return [before, view[i]];
}

function byElement(i) {
  const before = view[i];
  ctl.go = before + 1;
  while (Atomics.load(signals, 0) !== 3);
  return [before, view[i]];
}

function byLock(i) {
  const before = view[i];
  ctl.go = before + 1;
  while (lock.hold(() => ctl.done) !== 4);
  return [before, view[i]];
}

const position = process.argv.length & 7;
console.log(byJoin(start(1), position));
start(2);
console.log(byProperty(position));
start(3);
console.log(byElement(position));
start(4);
console.log(byLock(position));
