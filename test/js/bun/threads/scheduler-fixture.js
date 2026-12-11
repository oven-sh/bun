import assert from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";

const many = (count, run) => Array.from({ length: count }, (_, i) => new Thread(run, i));
const joinAll = threads => threads.map(thread => thread.join());

function barrier(count) {
  const gate = { left: count };
  return () => {
    if (Atomics.sub(gate, "left", 1) === 1) Atomics.notify(gate, "left");
    for (let left; (left = Atomics.load(gate, "left")); ) Atomics.wait(gate, "left", left);
  };
}

const waysToGiveWay = [
  () => Bun.sleepSync(1),
  () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1),
  () => new Thread(() => process.nextTick(() => /(child)/.exec("child"))).join(),
  () => {
    const flag = { isSet: false };
    new Thread(() => (flag.isSet = /(other)/.test("other")));
    while (!flag.isSet);
  },
];

class Shape {
  constructor(side) {
    this.side = side;
  }
}
class Square extends Shape {
  constructor(side) {
    super(side + 1);
  }
}
function* upTo(count) {
  for (let i = 0; i < count; i++) yield i;
}
async function* slowlyUpTo(count) {
  for (let i = 0; i < count; i++) yield await i;
}
// Uses what compiled code keeps in the VM between two polls.
async function mixedWork(seed) {
  let hash = seed;
  const mix = value => (hash = (Math.imul(hash, 31) + value) | 0);
  for (let round = 0; round < 150; round++) {
    const records = Array.from({ length: 40 }, (_, i) => ({ id: (i * seed + round) % 97, name: `n${seed}-${i}` }));
    const text = JSON.stringify(records);
    for (const record of JSON.parse(text).sort((a, b) => a.id - b.id)) mix(new Square(record.id).side);
    for (const match of text.matchAll(/n(\d+)-(\d+)/g)) for (const i of upTo(4)) mix(i + +match[1] + +match[2]);
    mix(text.replace(/\d+/g, digits => String(mix(+digits) & 255)).length);
    const counts = new Map();
    for (const { id } of records) counts.set(id & 7, (counts.get(id & 7) ?? 0) + 1);
    for (const [key, count] of counts) mix(key * count);
    for await (const i of slowlyUpTo(10)) {
      try {
        if (i & 1) throw i + seed;
      } catch (thrown) {
        mix(thrown);
      }
    }
  }
  return hash;
}

const cases = {
  async "state of a Thread"() {
    const storage = new AsyncLocalStorage();
    const local = new ThreadLocal();
    for (const giveWay of waysToGiveWay) {
      const check = index =>
        storage.run(index, () => {
          const self = Thread.current;
          const log = [];
          const note = what => () => log.push(Thread.current === self && storage.getStore() === index && what);
          local.value = index;
          queueMicrotask(note("microtask"));
          process.nextTick(note("tick"));
          const rejected = Promise.reject(index);
          /(\d+)/.exec(`number ${index}`);
          giveWay();
          assert.deepStrictEqual([RegExp.$1, local.value], [String(index), index]);
          rejected.catch(() => {});
          note("end")();
          return log;
        });
      for (const log of joinAll(many(6, check))) assert.deepStrictEqual(log, ["end", "tick", "microtask"]);
      for (const log of joinAll(many(6, async index => check(await index))))
        assert.deepStrictEqual(await log, ["end", "microtask", "tick"]);
    }
  },

  async "preemption"() {
    const meet = barrier(4);
    const results = joinAll(many(4, seed => (meet(), mixedWork(seed))));
    for (const [seed, result] of results.entries()) assert.strictEqual(await result, await mixedWork(seed));
  },

  "many blocked Threads"() {
    const meet = barrier(20_001);
    const threads = many(20_000, index => {
      const own = [`thread ${index}`];
      meet();
      return own;
    });
    Bun.gc(true);
    meet();
    joinAll(threads).forEach((own, index) => assert.strictEqual(own[0], `thread ${index}`));
  },

  "a child does not wait for its parent's timer"() {
    new Thread(() => {
      const timer = setInterval(() => assert.fail("called during join()"), 1);
      new Thread(() => Bun.sleep(5)).join();
      clearInterval(timer);
    }).join();
  },

  "an event loop lets a blocked Thread of its VM go on"() {
    const meet = barrier(2);
    const state = { isDone: false };
    const blocked = new Thread(() => (meet(), Bun.sleepSync(5), (state.isDone = true)));
    const polling = new Thread(async () => {
      for (meet(); !state.isDone; ) await new Promise(resolve => setTimeout(resolve, 1));
    });
    joinAll([blocked, polling]);
  },

  async "Threads that block and then use timers"() {
    const meet = barrier(4);
    const threads = many(4, async () => {
      const self = Thread.current;
      meet();
      await new Promise(resolve => setTimeout(resolve, 5));
      return Thread.current === self;
    });
    assert.deepStrictEqual(await Promise.all(joinAll(threads)), [true, true, true, true]);
  },

  "each Thread ends its own holds"() {
    const threads = many(8, i => {
      const [outer, inner] = [new Lock(), new Lock()];
      for (let round = 0; round < 8; round++) {
        outer.hold(() => {
          inner.hold(() => waysToGiveWay[(i + round) % waysToGiveWay.length]());
          inner.hold(() => {});
          assert.throws(() => outer.hold(() => {}), /not recursive/);
        });
      }
    });
    joinAll(threads);
  },

  "a bound function with many arguments blocks"() {
    const run = (...boxes) => {
      for (let round = 0; round < 3; round++) (Bun.sleepSync(1), Bun.gc(true));
      return boxes.reduce((sum, box) => sum + box.i, 0);
    };
    const bound = () => run.bind(null, ...Array.from({ length: 40 }, (_, i) => ({ i })));
    const threads = [new Thread(bound()), new Thread(bound()), ...many(2, () => new Lock().hold(bound()))];
    assert.deepStrictEqual(joinAll(threads), [780, 780, 780, 780]);
  },

  "a wait below native code for a Thread of the same stack"() {
    const [first, second] = [barrier(2), barrier(2)];
    const plain = new Thread(() => (first(), Bun.sleepSync(5), second()));
    const belowNative = new Thread(() => (first(), JSON.parse("0", second)));
    joinAll([plain, belowNative]);
  },
};

await cases[process.argv[2]]();
console.log("ok");
