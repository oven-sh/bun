// Which Threads start while every core is busy. Prints the number that a case returns.
import { pbkdf2Sync } from "node:crypto";
import { closeSync, openSync, readlinkSync } from "node:fs";
import { stat } from "node:fs/promises";

const cores = navigator.hardwareConcurrency;
const state = { isOver: 0, isCalm: 0, gate: 0, busy: 0, steps: 0, done: 0, live: 0, peak: 0 };
const get = name => Atomics.load(state, name);
const add = (name, count = 1) => Atomics.add(state, name, count) + count;
const open = name => (Atomics.store(state, name, 1), Atomics.notify(state, name));
const done = () => void add("done");
const many = (count, run) => Array.from({ length: count }, (_, i) => new Thread(run, i));
const all = threads => Promise.all(threads.map(thread => thread.asyncJoin()));
const nativeThread = () => readlinkSync("/proc/thread-self");
const median = values => values.sort((a, b) => a - b)[values.length >> 1];

function compute(ms) {
  for (const end = performance.now() + ms; performance.now() < end && !get("isOver"););
}

async function until(name, goal, seconds = 20) {
  for (const end = performance.now() + seconds * 1000; get(name) < goal && performance.now() < end;) await Bun.sleep(1);
  return get(name);
}

function notePeak(count) {
  for (let peak; (peak = get("peak")) < count;) Atomics.compareExchange(state, "peak", peak, count);
}

const held = new Set();
function begin(bytes = 2 << 20) {
  const memory = new Uint8Array(bytes);
  held.add(memory);
  notePeak(add("live"));
  return () => (held.delete(memory), add("live", -1), done());
}

// Nothing tells that a Thread is being left unstarted, so this watches for a while.
async function peakWithin(ms) {
  await until("peak", 200, ms / 1000);
  return get("peak");
}

const goesOn = () => !get("isOver") && !get("isCalm");
const step = () => (compute(1), add("steps"));
const loads = {
  "successors": function link() {
    step();
    if (goesOn()) new Thread(link);
  },
  "fork and join"() {
    while (goesOn()) new Thread(step).join();
  },
  async "asyncJoin()"() {
    while (goesOn()) await new Thread(step).asyncJoin();
  },
  "long jobs"() {
    while (goesOn()) step();
  },
  "a recursion": function fork(depth = 8) {
    if (!depth) step();
    else if (goesOn()) for (const thread of many(30, () => fork(depth - 1)).reverse()) thread.join();
  },
};

async function keepBusy(load, count = cores) {
  const goal = get("busy") + count;
  const threads = many(count, () => (add("busy"), loads[load]()));
  await until("busy", goal);
  return threads;
}

function useUpDescriptors() {
  const descriptors = [];
  try {
    for (;;) descriptors.push(openSync("/dev/null"));
  } catch {}
  return () => descriptors.forEach(descriptor => closeSync(descriptor));
}

const plain = (ms, bytes) => () => {
  const end = begin(bytes);
  compute(ms);
  end();
};
function forking(ms) {
  const end = begin();
  while (ms-- && !get("isOver")) new Thread(compute, 1).join();
  end();
}
const jobs = {
  "take 50 ms": plain(50),
  "take 150 ms": plain(150),
  "take a second": plain(1000),
  "allocate nothing": plain(300, 0),
  "differ in length": i => plain(i % 2 && 700)(),
  "make a long native call"() {
    const end = begin(0);
    pbkdf2Sync("a", "b", 50_000, 32, "sha512");
    end();
  },
  "fork and join": () => forking(1000),
  "are mostly trivial": i => i % 20 || forking(1000),
  "go on in successors"() {
    const end = begin();
    const link = left => (compute(1), left && !get("isOver") ? void new Thread(link, left - 1) : end());
    link(200);
  },
  async "await a child first"() {
    const end = begin();
    await new Thread(() => {}).asyncJoin();
    compute(15);
    end();
  },
  async "read a file first"() {
    const end = begin();
    await stat(process.execPath);
    await Bun.file(process.execPath)
      .slice(0, 1 << 20)
      .bytes();
    compute(50);
    end();
  },
  "sleep briefly first": () => Bun.sleep(20).then(plain(100)),
  "sleep first": () => Bun.sleep(500).then(plain(100)),
};

const members = {
  "end": done,
  "sleep": () => Bun.sleep(1).then(done),
  "wait for each other": () => (done(), Atomics.wait(state, "isOver", 0)),
  "await a grandchild": () => new Thread(() => new Thread(done).asyncJoin()).asyncJoin(),
  "follow endless ones": i => (done(), i % 250 === 50 && loads.successors()),
  "follow a recursion": i => (done(), i === 50 && loads["a recursion"]()),
  "are endless": () => (done(), loads.successors()),
};

async function timeOf(run) {
  const start = performance.now();
  await run();
  return performance.now() - start;
}

const cases = {
  async batch(job, count, load) {
    if (load) await keepBusy(load);
    many(+count, i => get("isOver") || jobs[job](i));
    return peakWithin(1500);
  },

  async "whole batch"() {
    await all(many(50 * cores, plain(50)));
    return get("peak");
  },

  async "endless readers"() {
    many(600, async () => {
      for (done(); !get("isOver");) await stat(process.execPath);
    });
    return until("done", 600);
  },

  async stream() {
    for (let i = 0; i < 300; i++) (new Thread(() => get("isOver") || plain(300)()), await Bun.sleep(4));
    return get("peak");
  },

  async "batch behind waiters"() {
    await keepBusy("long jobs");
    many(100, () => (done(), Atomics.wait(state, "gate", 0)));
    await until("done", 100);
    await keepBusy("fork and join");
    many(1000, () => get("isOver") || forking(1000));
    open("gate");
    return peakWithin(1000);
  },

  async crowd(member, load, parent, limit) {
    await keepBusy(load, 2 * cores + 1);
    const release = limit && useUpDescriptors();
    const start = () => many(600, i => get("isOver") || members[member](i));
    if (parent === "main") start();
    else new Thread(() => (start(), loads[load]()));
    await until("done", 600);
    if (release) release();
    return get("done");
  },

  // Returns the most that were unstarted at once.
  async losers(way) {
    const loser = () => (
      add("live", -1),
      way === "sleep" ? Bun.sleep(20) : way === "fork" && void new Thread(() => {})
    );
    const startLoser = () => (notePeak(add("live")), new Thread(loser));
    async function race() {
      while (add("done") < 20_000)
        await Promise.race([startLoser(), new Thread(() => {})].map(each => each.asyncJoin()));
    }
    const link = () => void (add("done") < 20_000 && (startLoser(), new Thread(link)));
    many(cores, way === "stay behind a successor" ? link : race);
    await until("done", 20_000);
    return get("peak");
  },

  // Each keeps 300 going, and replaces the one that ends. Returns how many of the first have run.
  async "Promise.race() as a limit"() {
    many(cores, async () => {
      const running = new Set();
      for (let i = 0; !get("isOver"); i++) {
        const job = new Thread(() => (compute(0.2), i < 300 && done())).asyncJoin().then(() => running.delete(job));
        if (running.add(job).size === 300) await Promise.race(running);
      }
    });
    return until("done", 300 * cores);
  },

  async "spin barrier"(count, bytes) {
    many(+count, () => {
      const end = begin(+bytes);
      while (get("peak") < count && !get("isOver"));
      end();
    });
    return until("done", +count);
  },

  async "spinners wait for a queued Thread"(index) {
    many(200, i => {
      if (i === +index) open("gate");
      while (!get("gate") && !get("isOver"));
      done();
    });
    return until("done", 200);
  },

  async "jobs spin for a child"() {
    many(200, () => {
      const [end, child] = [begin(), { hasRun: 0 }];
      new Thread(() => Atomics.store(child, "hasRun", 1));
      while (!Atomics.load(child, "hasRun") && !get("isOver"));
      end();
    });
    return until("done", 200);
  },

  // The long ones only end with the case.
  async "short jobs behind long ones"() {
    many(1000, () => get("isOver") || plain(Infinity)());
    for (let i = 0; i < 10; i++) await all(many(1 + (i % 3), () => compute(i)));
    return get("peak");
  },

  async recursion(way) {
    const start = depth => (notePeak(add("live")), new Thread(node, depth));
    async function node(depth) {
      if (way === "waits before it forks") await new Thread(() => {}).asyncJoin();
      const children = Array.from({ length: depth && !get("isOver") ? width : 0 }, () => start(depth - 1));
      if (way === "joins") for (const child of children.reverse()) child.join();
      else if (way !== "waits before it forks") await all(children);
      add("live", -1);
    }
    const width = way === "is deep" ? 2 : 30;
    start(way === "is deep" ? 100 : 7);
    await until("peak", 100_000, 1.5);
    return get("peak");
  },

  // In percent of the steps that it takes alone.
  async foreground(load, job) {
    await keepBusy(load);
    const timeOfSteps = () => timeOf(() => until("steps", get("steps") + 400 * cores, 5));
    const alone = await timeOfSteps();
    many(5000, i => get("isOver") || (jobs[job] ?? plain(0.2, 0))(i));
    await timeOfSteps();
    return (100 * alone) / (await timeOfSteps());
  },

  async "unrelated Thread beside a backlog"() {
    await keepBusy("fork and join", cores - 1);
    new Thread(() => (many(20_000, () => get("isOver") || Bun.sleep(2).then(plain(5, 0))), loads["fork and join"]()));
    await until("done", 8);
    new Thread(async () => {
      while (add("gate") < 30) await new Thread(() => {}).asyncJoin();
    });
    return until("gate", 30, 2);
  },

  async "nested asyncJoin() in a backlog"() {
    await keepBusy("fork and join");
    const nest = depth => depth && new Thread(nest, depth - 1).asyncJoin();
    const times = [];
    many(1000, async () => {
      for (let i = 0; i < 20 && !get("isOver"); i++) (times.push(await timeOf(() => nest(3))), done());
    });
    await until("done", 100);
    return median([...times]);
  },

  async "services beside a backlog"() {
    await keepBusy("fork and join");
    const services = Array.from({ length: cores }, () => ({ asked: 0 }));
    many(cores, i => {
      for (add("gate"); Atomics.wait(services[i], "asked", 0), !get("isOver"); Atomics.notify(services[i], "asked"))
        Atomics.store(services[i], "asked", 0);
    });
    many(5000, () => get("isOver") || plain(5, 0)());
    await until("gate", cores);
    await until("done", 3);
    const ask = service => (Atomics.store(service, "asked", 1), Atomics.notify(service, "asked"));
    const times = [];
    while (times.length < 100)
      times.push(await timeOf(() => services.forEach(service => (ask(service), Atomics.wait(service, "asked", 1)))));
    open("isOver");
    services.forEach(ask);
    return median(times);
  },

  async "repeated bursts"() {
    const times = [];
    for (let round = 1; round <= 12; round++) {
      Atomics.store(state, "isCalm", 0);
      const threads = await keepBusy("fork and join");
      times.push(await timeOf(() => (many(200, done), until("done", 200 * round, 2))));
      open("isCalm");
      await all(threads);
    }
    return times.sort((a, b) => a - b).at(-2);
  },

  // Returns the most on one VM.
  async "pool from a starved queue"(parent) {
    await keepBusy("fork and join");
    const places = [];
    const start = () => many(16, () => (places.push(nativeThread()), done(), Atomics.wait(state, "isOver", 0)));
    if (parent === "main") start();
    else new Thread(start);
    many(1000, () => Atomics.wait(state, "isOver", 0));
    await until("done", 16);
    return Math.max(...Object.values(Object.groupBy(places, String)).map(group => group.length));
  },

  async "stream behind sleepers and spinners"() {
    const nap = () => (compute(0.2), Bun.sleepSync(15), done());
    many(600, nap);
    many(2 * cores, loads["long jobs"]);
    many(300, nap);
    for (let i = 0; i < 300; i++) (new Thread(done), await Bun.sleep(1));
    return until("done", 1200);
  },

  // Returns the number of VMs.
  async "Threads after a brief lack of descriptors"() {
    await keepBusy("long jobs", 1);
    const places = new Set();
    const run = () => {
      while (!get("gate"));
      places.add(nativeThread());
      done();
      loads["long jobs"]();
    };
    const release = useUpDescriptors();
    new Thread(run);
    compute(30);
    release();
    open("gate");
    many(cores - 2, run);
    await until("done", cores - 1);
    return places.size;
  },

  async "spinner without descriptors"() {
    await keepBusy("long jobs", 1);
    const release = useUpDescriptors();
    new Thread(done);
    await until("done", 1);
    release();
    return get("done");
  },

  async "jobs that are refused a stack"() {
    const job = () => new Thread(() => {}).asyncJoin().then(() => compute(5));
    const results = await Promise.allSettled(many(200 * cores, job).map(thread => thread.asyncJoin()));
    return results.filter(result => result.status === "rejected").length;
  },
};

const [name, ...args] = process.argv.slice(2);
console.log(+(await cases[name](...args)).toFixed(2));
open("isOver");
