// A loop that waits for what another thread writes comes to its end, wherever that lies and however the loop asks.
// Env: BUN_JSC_useJSThreads=1
const progress = { turns: 0 };

// The write comes only once the loop is running, which the loop tells by a plain store.
function race(name, loop, write) {
  progress.turns = 0;
  const thread = new Thread(loop);
  while (progress.turns < 100);
  write();
  thread.join();
  console.log(name);
}

const ctl = { stop: false };
race(
  "a field",
  () => {
    while (!ctl.stop) progress.turns++;
  },
  () => (ctl.stop = true),
);

const search = { stop: false };
function* space() {
  for (let i = 0; ; i++) yield i;
}
race(
  "a field, in a loop over a generator",
  () => {
    for (const candidate of space()) {
      if (search.stop) return null;
      progress.turns = candidate;
    }
  },
  () => (search.stop = true),
);

const counted = { stop: false };
race(
  "a field, in a counted loop over a list and a view of its own",
  () => {
    const list = [1.5, 2.5, 3.5, 4.5];
    const view = new Float64Array(4);
    for (let i = 0; i < Number.MAX_SAFE_INTEGER; i++) {
      if (counted.stop) return;
      view[i & 3] += list[i & 3];
      progress.turns = i;
    }
  },
  () => (counted.stop = true),
);

const bound = { end: Number.MAX_SAFE_INTEGER };
race(
  "the bound of a counter",
  () => {
    for (let i = 0; i < bound.end; i++) progress.turns = i;
  },
  () => (bound.end = 0),
);

const outer = { inner: { state: "running" } };
race(
  "an object on the way to a field",
  () => {
    while (outer.inner.state === "running") progress.turns++;
  },
  () => (outer.inner = { state: "stopped" }),
);

let stopped = false;
race(
  "a variable of the file",
  () => {
    while (!stopped) progress.turns++;
  },
  () => (stopped = true),
);

let stoppedBehindCall = false;
function isStopped(depth) {
  return depth ? isStopped(depth - 1) && depth > 0 : stoppedBehindCall;
}
race(
  "a variable that a callee reads",
  () => {
    while (!isStopped(3)) progress.turns++;
  },
  () => (stoppedBehindCall = true),
);

let goesOn = () => true;
race(
  "the callee itself",
  () => {
    while (goesOn()) progress.turns++;
  },
  () => (goesOn = () => false),
);

function captured(name) {
  let stop = 0;
  race(
    name,
    () => {
      while (stop === 0) progress.turns++;
    },
    () => stop++,
  );
}
captured("a captured variable");
captured("a captured variable, again");

(() => {
  let stop = false;
  race(
    "a variable of a function that runs once",
    () => {
      while (!stop) progress.turns++;
    },
    () => (stop = true),
  );
})();

class Task {
  static stop = false;
  #stop = false;
  hidden = false;
  get isStopped() {
    return this.hidden;
  }
  run() {
    while (!this.#stop) progress.turns++;
  }
  cancel() {
    this.#stop = true;
  }
}
const task = new Task();
race(
  "a private field",
  () => task.run(),
  () => task.cancel(),
);
race(
  "a getter",
  () => {
    while (!task.isStopped) progress.turns++;
  },
  () => (task.hidden = true),
);
race(
  "a static field",
  () => {
    while (!Task.stop) progress.turns++;
  },
  () => (Task.stop = true),
);

class StoredByItsConstructorAlone {
  constructor() {
    this.stop = false;
    progress.turns = 0;
    const thread = new Thread(() => this.run());
    while (progress.turns < 100);
    this.stop = true;
    thread.join();
  }
  run() {
    while (!this.stop) progress.turns++;
  }
}
new StoredByItsConstructorAlone();
console.log("a field that only the constructor stores");

const gains = {};
race(
  "a property that is added",
  () => {
    while (gains.late === undefined) progress.turns++;
  },
  () => (gains.late = 1),
);

const loses = { early: 1 };
race(
  "a property that is deleted",
  () => {
    while ("early" in loses) progress.turns++;
  },
  () => delete loses.early,
);

const table = Object.create(null);
const key = "k" + process.argv.length;
table[key] = 0;
race(
  "a computed key",
  () => {
    while (table[key] === 0) progress.turns++;
  },
  () => (table[key] = 1),
);

const parsed = JSON.parse('{"halt":false}');
race(
  "an object that the compiler does not know",
  () => {
    while (!parsed.halt) progress.turns++;
  },
  () => (parsed.halt = true),
);

globalThis.stopOfEveryone = false;
race(
  "a global",
  () => {
    while (!stopOfEveryone) progress.turns++;
  },
  () => (globalThis.stopOfEveryone = true),
);

const flags = [0, 0];
race(
  "an element",
  () => {
    while (flags[1] === 0) progress.turns++;
  },
  () => (flags[1] = 1),
);

const queue = [];
race(
  "a length",
  () => {
    while (queue.length === 0) progress.turns++;
  },
  () => queue.push(1),
);

const words = ["go"];
race(
  "a search in a list",
  () => {
    while (!words.includes("stop")) progress.turns++;
  },
  () => (words[0] = "stop"),
);

const bytes = new Uint8Array(2);
race(
  "an element of a view",
  () => {
    while (bytes[1] === 0) progress.turns++;
  },
  () => (bytes[1] = 1),
);

const map = new Map([["stop", false]]);
race(
  "a value of a Map",
  () => {
    while (!map.get("stop")) progress.turns++;
  },
  () => map.set("stop", true),
);

const set = new Set();
race(
  "a member of a Set",
  () => {
    while (!set.has(1)) progress.turns++;
  },
  () => set.add(1),
);
race(
  "the size of a Set",
  () => {
    while (set.size) progress.turns++;
  },
  () => set.clear(),
);

const date = new Date(0);
race(
  "the time of a Date",
  () => {
    while (date.getTime() === 0) progress.turns++;
  },
  () => date.setTime(1),
);

let text = "";
race(
  "a text that grows",
  () => {
    while (text.length < 3) progress.turns++;
  },
  () => {
    for (let i = 0; i < 3; i++) text += i;
  },
);
