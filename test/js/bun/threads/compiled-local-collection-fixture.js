const build = depth => (depth ? { left: build(depth - 1), right: build(depth - 1) } : { left: null, right: null });
const size = tree => (tree.left ? 1 + size(tree.left) + size(tree.right) : 1);
const onThreads = work => Promise.all([0, 1, 2].map(index => new Thread(work, index).asyncJoin()));

function check(actual, expected) {
  if (actual !== expected) throw new Error(`expected ${expected}, got ${actual}`);
}

// Fills the nursery several times, and with enough survivors for a local full collection.
// The verifier looks at the heap in a global collection instead.
const verifies = !!process.env.BUN_JSC_verifyPublication;
function churn() {
  if (verifies) Bun.gc(true);
  else for (let i = 0; i < 12; i++) check(size(build(10)), 2047);
}

const cases = {
  // The stack can hold the address of a cell that has died in a global full collection.
  betweenGlobalCollections: () =>
    onThreads(() => {
      for (let round = 0; round < 10; round++) {
        let tree = build(12);
        churn();
        check(size(tree), 8191);
        tree = null;
        Bun.gc(true);
        churn();
      }
    }),

  viewOutlivesFirstViewOfItsBuffer: () =>
    onThreads(() => {
      const views = [];
      for (let i = 0; i < 10; i++) {
        views.push(new Uint8Array(i & 1 ? 64 : 4096).fill(i).subarray(8));
        churn();
      }
      for (const [i, view] of views.entries()) check(view[0] + new Uint8Array(view.buffer.transfer())[0], 2 * i);
      churn();
    }),

  async localViewsOfSharedBuffers() {
    const views = await new Thread(() => [64, 4096].map(length => new Uint8Array(length).subarray(8))).asyncJoin();
    await onThreads(index => {
      for (let round = 0; round < 10; round++) {
        const parts = views.map(view => view.subarray(index));
        for (const part of parts) part.buffer["of" + index] = build(2);
        // The collection publishes the part, and must not revive the first view of this.
        parts[0].other = new Uint8Array(4096).subarray(8);
        parts[0].table = new WeakMap([[build(1), build(9)]]);
        if (round % 4 === 0) Bun.gc(true);
        churn();
        for (const part of parts) part[0]++;
      }
    });
    for (const view of views) {
      check(view[0] + view[2] + size(view.buffer.of1), 27);
      view.buffer.transfer();
    }
  },

  classEvaluatedByEachThread: () =>
    onThreads(index => {
      function define() {
        class Base {
          depth = index;
          tree() {
            return build(this.depth);
          }
        }
        return class extends Base {};
      }
      for (let round = 0; round < 10; round++) {
        const object = new (define())();
        churn();
        check(size(object.tree()), 2 ** (index + 1) - 1);
      }
    }),

  rootsOfOneThread() {
    const local = new ThreadLocal();
    const table = new WeakMap();
    return onThreads(async index => {
      for (let round = 0; round < 10; round++) {
        const state = { value: 0 };
        let woken = null;
        Atomics.waitAsync(state, "value", 0).value.then(() => woken.resolve(build(3)));
        local.value = build(4);
        table.set(local.value, build(5));
        table.set({}, build(5));
        /of (\d+)/.test(`text of ${index}${round}`);
        churn();
        check(size(local.value) + size(table.get(local.value)), 94);
        check(RegExp.$1, `${index}${round}`);
        woken = Promise.withResolvers();
        Atomics.notify(state, "value");
        check(size(await woken.promise), 15);
      }
    });
  },

  async parkedThreadsShareCarrier() {
    const local = new ThreadLocal();
    const state = { arrived: 0, mayGoOn: 0 };
    const keep = depth => void (local.value = build(depth));
    const threads = Array.from(
      { length: 24 },
      () =>
        new Thread(() => {
          churn();
          const tree = build(5);
          keep(4);
          if (Atomics.add(state, "arrived", 1) === 23) Atomics.store(state, "mayGoOn", 1);
          else while (!Atomics.load(state, "mayGoOn")) Atomics.wait(state, "mayGoOn", 0);
          Atomics.notify(state, "mayGoOn");
          check(size(tree) + size(local.value), 94);
        }),
    );
    await Promise.all(threads.map(thread => thread.asyncJoin()));
  },

  async storesWithoutLocks() {
    const map = new Map();
    const list = [];
    const box = { tree: build(1) };
    await onThreads(index => {
      for (let i = 0; i < 3000; i++) {
        map.set(`${index} ${i}`, build(1));
        list.push(build(1));
        check(size(Atomics.exchange(box, "tree", build(1))), 3);
        if (i % 300 === 0) churn();
      }
    });
    for (const tree of [...map.values(), ...list]) check(size(tree), 3);
    check(map.size + list.length, 18000);
  },

  // Quadratic if each shift() looks for something to publish.
  async sharedQueue() {
    const queue = Array.from({ length: 200_000 }, (_, id) => ({ id }));
    await new Thread(() => {
      for (let id = 0; queue.length; id++) check(queue.shift().id, id);
      for (let i = 0; i < 5; i++) churn();
    }).asyncJoin();
  },

  requestsAndResponses: () =>
    onThreads(async index => {
      using server = Bun.serve({
        port: 0,
        async fetch(request) {
          const { headers, signal } = request;
          const tree = await request.json();
          churn();
          return Response.json([size(tree), headers.get("from"), signal.aborted]);
        },
      });
      for (let round = 0; round < 10; round++) {
        const body = JSON.stringify(build(4));
        const response = await fetch(server.url, { method: "POST", body, headers: { from: index } });
        churn();
        check(await response.text(), `[31,"${index}",false]`);
      }
    }),

  // The loop shares the lock of the array over many turns, and publishing these values takes their locks.
  async fillsSharedArray() {
    const lists = [0, 1, 2].map(() => new Array(3000).fill(null));
    await onThreads(index => {
      for (const make of [() => new Error("message"), () => new TextEncoder().encode("text").subarray(1)]) {
        const list = lists[(index + 1) % 3];
        const value = make();
        for (let i = 0; i < list.length; i++) list[i] = value;
        churn();
      }
    });
    for (const list of lists) check(new TextDecoder().decode(list[2999]), "ext");
  },

  // Only the thread's VM refers to these strings.
  stringsOfNumbers: () =>
    onThreads(index => {
      for (let round = 0; round < 6; round++) {
        churn();
        for (let i = 100; i < 140; i++) check(JSON.parse(String(i * (round + 1) + index)), i * (round + 1) + index);
        /(b+)/.exec("a" + Buffer.alloc(round + 2, "b").toString());
        churn();
        check(RegExp.$1.length, round + 2);
      }
    }),

  // No other thread gets these holders, but the target of a registry is published.
  confinedHoldersThatAreShared: () =>
    onThreads(() => {
      const registry = new FinalizationRegistry(() => {});
      for (let round = 0; round < 4; round++) {
        const holder = { list: [build(1), build(2)], map: new Map(), other: null };
        registry.register(holder, round);
        const tree = build(3);
        if (round & 1) holder.late = round;
        holder.other = tree;
        for (let i = 0; i < 40; i++) holder.list.push(build(2));
        holder.list.shift();
        holder.map.set(round, build(4));
        churn();
        check(holder.late, round & 1 ? round : undefined);
        check(size(holder.other) + size(holder.list[40]) + size(holder.map.get(round)), 15 + 7 + 31);
      }
    }),

  largeViews: () =>
    onThreads(() => {
      let last = new Uint8Array(8192);
      for (let i = 1; i < 2000; i++) {
        const next = last.slice();
        check(next[8191]++, (i - 1) & 255);
        last = next;
      }
    }),

  async largeInputOfFirstThread() {
    const inputs = [0, 1, 2].map(() => ({ tree: build(16), result: null }));
    await onThreads(index => {
      inputs[index].result = build(5);
      churn();
      check(size(inputs[index].tree), 131071);
    });
    for (const input of inputs) check(size(input.result), 63);
  },

  // Each tree outlives many nurseries, and dies with its task.
  largeTasks: () =>
    onThreads(() => {
      for (let task = 0; task < 5; task++) check(size(build(17)), 262143);
    }),

  // A collection between two allocations of one operation shares the first cell before the second is stored in it.
  cellsMadeInSeveralSteps: () =>
    onThreads(async index => {
      function* numbers(first) {
        yield { first };
        yield { first };
      }
      async function* later(first) {
        yield* numbers(first);
      }
      const kept = [];
      for (let i = 0; i < 4; i++) {
        const withGetter = {
          get value() {
            return i;
          },
        };
        kept.push([numbers(i), later(index), withGetter]);
      }
      for (const [now, then, { value }] of kept)
        check(now.next().value.first + (await then.next()).value.first, value + index);
    }),

  // What is exchanged while there is no barrier has to survive the local collections that follow.
  async suspendedAndResumed() {
    const boxes = [0, 1, 2].map(() => ({ tree: build(8) }));
    const exchange = times =>
      onThreads(index => {
        for (let i = 0; i < times; i++) boxes[index].tree = build(8);
      });
    Bun.gc(true);
    await exchange(30);
    Bun.gc(true);
    await exchange(1);
    for (let i = 0; i < 16; i++) Bun.gc(true);
    await onThreads(churn);
    for (const box of boxes) check(size(box.tree), 511);
  },

  async busyForHundredTicks() {
    const state = { ticks: 0 };
    const timer = setInterval(() => Atomics.add(state, "ticks", 1), 10);
    await onThreads(() => {
      while (Atomics.load(state, "ticks") < 100) churn();
    });
    clearInterval(timer);
  },
};

const name = process.argv[2];
await cases[name]();
console.log(name);
