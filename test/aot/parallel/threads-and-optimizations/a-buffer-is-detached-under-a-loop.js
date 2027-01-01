// A loop over a view finds that another thread has detached or shrunk its buffer, and stores nothing behind that.
// Env: BUN_JSC_useJSThreads=1
const progress = { turns: 0 };

function fillUntilGone(view) {
  for (let turn = 1; view[1000] !== undefined; turn++) {
    for (let i = 0; i < 1024; i++) view[i] = turn;
    progress.turns = turn;
  }
  return view.length;
}

function start(view) {
  progress.turns = 0;
  const thread = new Thread(() => fillUntilGone(view));
  while (progress.turns < 3);
  return thread;
}

let lateStores = 0;
for (let round = 0; round < 20; round++) {
  const view = new Int32Array(1024);
  const thread = start(view);
  const moved = new Int32Array(view.buffer.transfer()).fill(0);
  lateStores += thread.join() + moved.filter(Boolean).length;
}
console.log(lateStores);

const resizable = new ArrayBuffer(4096, { maxByteLength: 4096 });
const thread = start(new Int32Array(resizable));
resizable.resize(16);
console.log(thread.join());
