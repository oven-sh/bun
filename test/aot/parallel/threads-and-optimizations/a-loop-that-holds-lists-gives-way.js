// A loop that would hold its lists for ever sees what it read in front of it change, and keeps no thread and no collection waiting.
// Env: BUN_JSC_useJSThreads=1
const make = () => Array.from({ length: 64 }, () => 0.5);

function run(name, loop, end) {
  const list = make();
  const thread = new Thread(loop, list);
  while (list[1] < 1000);
  Bun.gc(true);
  for (const seen = list[1]; list[1] < seen + 1000;);
  end(list);
  thread.join();
  console.log(name);
}

const ctl = { stop: false, limit: 2 ** 31 - 1, flags: [0], view: new Int32Array(64) };
let stop = false;
const flags = [0, 0];
const rows = [make()];

run(
  "field",
  list => {
    for (let i = 0; ; i = (i + 1) & 63) {
      if (ctl.stop) return;
      list[i] += 1;
    }
  },
  () => (ctl.stop = true),
);
run(
  "variable",
  list => {
    for (let i = 0; !stop; i = (i + 1) & 63) list[i] += 1;
  },
  () => (stop = true),
);
let turns = 0;
run(
  "bound",
  list => {
    let i = 0;
    for (; i < ctl.limit; i++) list[i & 63] += 1;
    turns = i;
  },
  () => (ctl.limit = 0),
);
console.log(turns < 2 ** 31 - 1);
run(
  "element",
  list => {
    for (let i = 0; flags[0] === 0; i = (i + 1) & 63) list[i] += 1;
  },
  () => (flags[0] = 1),
);
run(
  "another list",
  list => {
    for (let i = 0; ctl.flags[0] === 0; i = (i + 1) & 63) list[i] += 1;
  },
  () => (ctl.flags = [1]),
);
run(
  "another view",
  list => {
    for (let i = 0; ctl.view[i] === 0; i = (i + 1) & 63) list[i] += 1;
  },
  () => (ctl.view = new Int32Array(64).fill(1)),
);
run(
  "another row",
  list => {
    for (let i = 0; rows[0][i] < 1; i = (i + 1) & 63) list[i] += 1;
  },
  () => (rows[0] = make().fill(1.5)),
);
run(
  "length",
  list => {
    for (let i = 0; list.length < 5000; i = (i + 1) & 63) list[i] += 1;
  },
  list => {
    while (list.length < 5000) list.push(0.5);
  },
);

// Each side puts back the value that the other has seen before.
function rally(ball, mine) {
  for (let hits = 0; hits < 20;) {
    if (ball[0] === mine) {
      hits++;
      ball[0] = 1 - mine;
    }
  }
}
const ball = Array.from({ length: 2 }, () => 0);
const partner = new Thread(rally, ball, 1);
rally(ball, 0);
partner.join();
console.log(ball);
