// bun compile scheduler.mjs --outfile scheduler && ./scheduler <name> [size]. scheduler.go has the same programs.
const size = fallback => Number(process.argv[3] ?? fallback);
const many = (count, make) => Array.from({ length: count }, (_, i) => make(i));
const onThread = run => new Thread(run).join();
const joinAll = threads => {
  let sum = 0;
  for (const thread of threads) sum += thread.join();
  return sum;
};
// The first call starts the carriers. `run` returns how many operations it has made.
function time(run, unit = "ns") {
  run();
  const start = performance.now();
  const count = run();
  console.log((((performance.now() - start) * (unit === "ns" ? 1e6 : 1)) / count).toFixed(1), unit);
}

function spawn(batch) {
  let sum = 0;
  while (sum < 1e6) sum += joinAll(many(batch, () => new Thread(() => 1)));
  return sum;
}

// The starter never parks, so each Thread runs on another core.
function spawnStolen(batch, total) {
  const state = { done: 0 };
  const run = () => void Atomics.add(state, "done", 1);
  for (let started = batch; started <= total; started += batch) {
    for (let i = 0; i < batch; i++) new Thread(run);
    while (Atomics.load(state, "done") < started);
  }
  return total;
}

const ROUNDS = 200_000;
function players() {
  const lock = new Lock();
  const condition = new Condition();
  const ball = { hits: 0 };
  return side => {
    for (let i = 0; i < ROUNDS; i++) {
      lock.hold(() => {
        while ((ball.hits & 1) !== side) condition.wait(lock);
        ball.hits++;
        condition.notify();
      });
    }
    return ROUNDS / 2;
  };
}

class Slot {
  lock = new Lock();
  condition = new Condition();
  full = false;
  put() {
    this.lock.hold(() => {
      this.full = true;
      this.condition.notify();
    });
  }
  take() {
    this.lock.hold(() => {
      while (!this.full) this.condition.wait(this.lock);
      this.full = false;
    });
  }
}

function ring(count) {
  const slots = many(count, () => new Slot());
  const laps = Math.ceil(2e6 / count);
  const pass = i => {
    for (let lap = 0; lap < laps; lap++) {
      slots[i].take();
      slots[(i + 1) % count].put();
    }
    return laps;
  };
  const threads = many(count, i => new Thread(pass, i));
  slots[0].put();
  return joinAll(threads);
}

const fib = n => (n < 2 ? n : fib(n - 1) + fib(n - 2));
function forkFib(n, cutoff) {
  if (n < cutoff) return fib(n);
  const other = new Thread(forkFib, n - 1, cutoff);
  return forkFib(n - 2, cutoff) + other.join();
}
async function asyncFib(n) {
  if (n < 2) return n;
  const [a, b] = [new Thread(asyncFib, n - 1), new Thread(asyncFib, n - 2)];
  return (await a.asyncJoin()) + (await b.asyncJoin());
}
const skynet = (first, count) =>
  count === 1 ? first : joinAll(many(10, i => new Thread(skynet, first + (i * count) / 10, count / 10)));
const expect = (actual, expected) => {
  if (actual !== expected) throw new Error(`${actual} instead of ${expected}`);
  return 1;
};

function stages() {
  const [made, taken] = [new Slot(), new Slot()];
  const producer = new Thread(() => {
    let sum = 0;
    for (let i = 0; i < 1000; i++) {
      made.put();
      sum += fib(25);
      taken.take();
    }
    return sum;
  });
  let sum = 0;
  for (let i = 0; i < 1000; i++) {
    made.take();
    taken.put();
    sum += fib(25);
  }
  return sum + producer.join();
}

function parkAll(count, work) {
  const gate = { waiting: 0, open: 0 };
  const run = i => {
    Atomics.add(gate, "waiting", 1);
    Atomics.wait(gate, "open", 0);
    return work(i);
  };
  const threads = many(count, i => new Thread(run, i));
  while (Atomics.load(gate, "waiting") < count) Bun.sleepSync(1);
  return () => {
    Atomics.store(gate, "open", 1);
    Atomics.notify(gate, "open");
    return joinAll(threads);
  };
}

function park(count) {
  let last = performance.now();
  const lap = () => (-last + (last = performance.now())).toFixed(0);
  const before = process.memoryUsage.rss();
  const release = parkAll(count, () => 1);
  const start = lap();
  Bun.gc(true);
  const collect = lap();
  const each = (process.memoryUsage.rss() - before) / 1024 / count;
  expect(release(), count);
  console.log(`${each.toFixed(2)} KB; start ${start} ms, full collection ${collect} ms, finish ${lap()} ms`);
}

// Each Thread waits in its event loop.
function sleepers(count) {
  const [start, before] = [performance.now(), process.memoryUsage.rss()];
  const state = { started: 0 };
  const run = async () => {
    Atomics.add(state, "started", 1);
    await Bun.sleep(3000);
  };
  const threads = many(count, () => new Thread(run));
  while (Atomics.load(state, "started") < count) Bun.sleepSync(1);
  const [started, each] = [performance.now() - start, (process.memoryUsage.rss() - before) / 1024 / count];
  for (const thread of threads) thread.join();
  console.log(
    `${each.toFixed(2)} KB; start ${started.toFixed(0)} ms, all ${(performance.now() - start).toFixed(0)} ms`,
  );
}

// Each Thread joins three of the layer before its own, and then computes.
function graph(work) {
  const [width, layers] = [32, 64];
  const threads = [];
  const run = inputs => (joinAll(inputs) + fib(work)) % 1009;
  for (let i = 0; i < width * layers; i++) {
    const before = i - (i % width) - width;
    threads.push(new Thread(run, before < 0 ? [] : many(3, k => threads[before + ((i * 7 + k * 11) % width)])));
  }
  joinAll(threads);
  return 1;
}

// One Thread for each core, with data of its own that fits the cache of that core.
function phases(rounds) {
  const count = navigator.hardwareConcurrency;
  const [lock, condition] = [new Lock(), new Condition()];
  const barrier = { arrived: 0 };
  const run = () => {
    const data = new Int32Array(160_000);
    for (let round = 1; round <= rounds; round++) {
      for (let i = 0, at = 0; i < 20_000; i++) data[(at = (at + 7919 * 16) % 160_000)] += i;
      lock.hold(() => {
        if (++barrier.arrived === round * count) condition.notifyAll();
        while (barrier.arrived < round * count) condition.wait(lock);
      });
    }
    return 0;
  };
  return 1 + joinAll(many(count, () => new Thread(run)));
}

const build = depth => (depth ? { left: build(depth - 1), right: build(depth - 1) } : { left: null, right: null });
let kept;

switch (process.argv[2]) {
  case "spawn-main":
    time(() => spawn(size(16)));
    break;
  case "spawn":
    time(() => onThread(() => spawn(size(16))));
    break;
  case "stolen":
    time(() => spawnStolen(size(1), size(1) > 1 ? 1e6 : 2e4));
    break;
  case "ping-main":
    time(() => {
      const play = players();
      const other = new Thread(play, 1);
      return play(0) + other.join();
    });
    break;
  case "ping":
    time(() => joinAll(many(size(1), players).flatMap(play => [new Thread(play, 0), new Thread(play, 1)])));
    break;
  case "ping-child":
    time(() =>
      onThread(() => {
        const play = players();
        const other = new Thread(play, 1);
        return play(0) + other.join();
      }),
    );
    break;
  // The spawner waits for its child at once, and then both have work.
  case "stages":
    time(() => expect(onThread(stages), 2000 * 75025), "ms");
    break;
  case "ring":
    time(() => ring(size(1000)));
    break;
  case "fib":
    time(() => expect(new Thread(forkFib, 34, 2).join(), 5702887), "ms");
    break;
  case "fib-cutoff":
    time(() => expect(new Thread(forkFib, 44, size(20)).join(), 701408733), "ms");
    break;
  case "fib-async":
    time(() => expect(Bun.peek(new Thread(asyncFib, 27).join()), 196418), "ms");
    break;
  case "skynet":
    time(() => expect(new Thread(skynet, 0, 1e6).join(), 499999500000), "ms");
    break;
  // Threads that have all started before it is known which of them get work.
  case "uneven":
    time(() => expect(parkAll(size(1024), i => ((i * 7919) % size(1024) < 16 ? fib(36) : 0))(), 16 * 14930352), "ms");
    break;
  case "sleep":
    sleepers(size(1e5));
    break;
  case "graph":
    time(() => graph(size(26)), "ms");
    break;
  case "phases":
    time(() => phases(size(2000)), "ms");
    break;
  case "park":
    park(size(1e6));
    break;
  case "allocate-beside-parked": {
    const release = parkAll(size(1e5), () => 1);
    time(() => {
      for (let i = 0; i < 40_000; i++) kept = build(10);
      return expect(kept.left === null, false);
    }, "ms");
    release();
  }
}
