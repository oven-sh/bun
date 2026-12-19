import { deserialize, fullGC, releaseWeakRefs, serialize } from "bun:jsc";

function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}

function inParallel(count, fn) {
  const waiting = new Int32Array(new SharedArrayBuffer(4)).fill(count);
  const start = index => {
    if (Atomics.sub(waiting, 0, 1) === 1) Atomics.notify(waiting, 0);
    for (let left; (left = Atomics.load(waiting, 0));) Atomics.wait(waiting, 0, left);
    return fn(index);
  };
  return range(count)
    .map(index => new Thread(start, index))
    .map(thread => thread.join());
}

const range = length => Array.from({ length }, (_, i) => i);
const sum = numbers => numbers.reduce((a, b) => a + b, 0);
const steps = Number(process.env.STEPS ?? 2000);
const keyKinds = [i => i, i => i + 0.5, i => "key" + i];

/** Each walk must give the integer keys once and in order while two threads add and delete others. */
function walkWhileChanging(walks) {
  const stable = range(40);
  const map = new Map();
  const set = new Set();
  for (const key of stable.flatMap(key => ["gap" + key, key])) {
    map.set(key, key);
    set.add(key);
  }
  inParallel(4, thread => {
    if (thread < 2) {
      const keyOf = i => (thread ? i + 0.5 : "gap" + i);
      for (let i = 0; i < steps * 5; i++) {
        map.set(keyOf(i + 40), keyOf(i + 40)).delete(keyOf(i));
        set.add(keyOf(i + 40)).delete(keyOf(i));
      }
      return;
    }
    for (let i = 0; i < steps / 100; i++) {
      for (const walk of walks) same(walk(map, set).filter(Number.isInteger).join(), stable.join());
    }
  });
}

function collect(walk) {
  const keys = [];
  walk(key => keys.push(key));
  return keys;
}

function makeRegistry() {
  const threads = [];
  const registry = new FinalizationRegistry(() => threads.push(Thread.current));
  registries.push(registry);
  return { registry, threads };
}
const registries = [];

async function expectCleanupHere({ registry, threads }) {
  inParallel(2, () => range(100).forEach(i => registry.register({}, i)));
  while (threads.length < 180) await new Thread(fullGC).asyncJoin();
  for (const thread of threads) same(thread, Thread.current);
}

const cases = {
  "no write is lost"() {
    for (const keyOf of keyKinds) {
      const map = new Map();
      const set = new Set();
      inParallel(4, thread => {
        for (let i = thread; i < steps * 4; i += 4) {
          map.set(keyOf(i), i);
          set.add(keyOf(i));
        }
        for (let i = thread; i < steps * 4; i += 4) {
          same(map.get(keyOf(i)), i);
          if (i % 5) same(map.delete(keyOf(i)) && set.delete(keyOf(i)), true);
        }
      });
      same(map.size, (steps * 4) / 5);
      same(set.size, map.size);
    }
  },

  "getOrInsert and delete have one winner"() {
    const keys = range(steps).map(() => ({}));
    for (const map of [new Map(), new WeakMap()]) {
      same(sum(inParallel(4, thread => keys.filter(key => map.getOrInsert(key, thread) === thread).length)), steps);
      same(sum(inParallel(4, () => keys.filter(key => map.delete(key)).length)), steps);
    }
  },

  "iteration"() {
    walkWhileChanging([
      map => range(40).map(key => map.get(key)),
      map => collect(add => map.forEach(add)),
      map =>
        collect(add => {
          for (const [key] of map) add(key);
        }),
      map => [...map.values()],
      map => Array.from(new Map(map).keys()),
      (_, set) => range(40).filter(key => set.has(key)),
      (_, set) => collect(add => set.forEach(add)),
      (_, set) => [...set],
      (_, set) => Array.from(set.union(set)),
      (_, set) => set.values().toArray(),
    ]);
  },

  "a shared iterator gives each entry once"() {
    const keys = range(steps);
    for (const iterator of [new Set(keys).keys(), new Map(keys.entries()).keys()]) {
      const parts = inParallel(4, thread =>
        collect(add => {
          if (thread % 2) for (const key of iterator) add(key);
          else for (let step; !(step = iterator.next()).done;) add(step.value);
        }),
      );
      same(String(parts.flat().sort((a, b) => a - b)), String(keys));
    }
  },

  "an iterator helper closes its source once"() {
    const closed = new Int32Array(new SharedArrayBuffer(steps * 20));
    const helpers = range(closed.length).map(i =>
      Iterator.from({ next: () => ({}), return: () => ({ value: Atomics.add(closed, i, 1) }) }).map(value => value),
    );
    inParallel(4, thread => {
      for (let i = 0; i < helpers.length; ) {
        try {
          thread ? helpers[i].return() : helpers[i].next();
          i++;
        } catch (error) {
          same(error.message, "Generator is executing");
        }
      }
    });
    for (const times of closed) same(times, 1);
  },

  "cloning and inspecting"() {
    const printedKeys = collection =>
      Array.from(Bun.inspect(collection).matchAll(/^ +(\d+)[:,]/gm), match => +match[1]);
    walkWhileChanging([
      map => [...structuredClone(map).values()],
      map => [...deserialize(serialize(map)).keys()],
      map => printedKeys(map),
      (_, set) => [...structuredClone(set)],
      (_, set) => [...deserialize(serialize(set))],
      (_, set) => printedKeys(set),
    ]);
  },

  "WeakRef keeps its target for the job of the thread that read it"() {
    const targets = range(200).map(() => ({}));
    const refs = targets.map(target => new WeakRef(target));
    const alive = () => refs.filter(ref => ref.deref()).length;
    releaseWeakRefs();
    return new Thread(async () => {
      same(alive(), 200);
      targets.fill(null);
      fullGC();
      same(alive(), 200);
      await new Promise(resolve => setImmediate(resolve));
      fullGC();
      same(alive() < 20, true);
    }).asyncJoin();
  },

  async "FinalizationRegistry calls back on its thread, then on the main thread"() {
    await expectCleanupHere(makeRegistry());
    await new Thread(() => expectCleanupHere(makeRegistry())).asyncJoin();
    await expectCleanupHere(new Thread(makeRegistry).join());
  },

  async "DisposableStack disposes of each resource once"() {
    for (const stack of [new DisposableStack(), new AsyncDisposableStack()]) {
      const disposals = new Int32Array(new SharedArrayBuffer(4));
      const onDispose = () => void Atomics.add(disposals, 0, 1);
      inParallel(3, thread => {
        for (let i = 0; i < steps; i++) {
          if (thread === 0) stack.defer(onDispose);
          else if (thread === 1) stack.adopt(i, onDispose);
          else stack.use({ [Symbol.dispose]: onDispose });
        }
      });
      const moved = stack.move();
      await Promise.all(
        inParallel(3, () => (moved instanceof DisposableStack ? moved.dispose() : moved.disposeAsync())),
      );
      same(disposals[0], steps * 3);
    }
  },
};

await cases[process.argv[2]]();
console.log("done");
