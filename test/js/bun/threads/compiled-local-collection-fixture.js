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
