// A Node-API addon on the main thread, with values that other threads make, use and collect.
import { writeFile } from "node:fs/promises";
import { counter, me, N, on, refused, runInTurn, together, until } from "./lib/scenarios.mjs";
import { eq, range } from "./lib/shared.ts";

const load = () => require("./lib/addon.node");
await together(() => refused(load));
const addon = load();
await together(() => eq(load(), addon));

const finalized = () =>
  until(async () => {
    await on(() => Bun.gc(true));
    // The finalizers run when this thread sweeps, which it does lazily after the collection of another.
    Bun.gc(true);
    return addon.countLive() < 100;
  }, "finalizers");

const whileOthersCollect = async f => {
  const stop = counter(),
    p = together(async () => {
      while (!stop.get()) {
        range(2000).map(k => ({ k }));
        Bun.gc(false);
        await Bun.sleep(1);
      }
    }, 3);
  try {
    await f();
  } finally {
    stop.add();
    await p;
  }
};

await runInTurn({
  async "other threads cannot call it"() {
    const k = new addon.Thing();
    class Sub extends addon.Thing {}
    await together(async () => {
      for (const f of [
        () => addon.countLive(),
        () => new addon.Thing(),
        () => new Sub(),
        () => k.seven(),
        () => k.size,
        () => [1].map(addon.buffer),
        () => addon.external.bind(addon)(),
        () => Promise.resolve().then(addon.external),
      ])
        await refused(f);
      Bun.inspect(k);
    });
    eq(k.size, 7);
  },

  async "its buffers on other threads"() {
    for (let r = 0; r < 10; r++) {
      const jobs = range(N).map(() => [addon.buffer(), addon.arrayBuffer(), addon.external(), new addon.Thing()]);
      await together(async i => {
        const [b, ab] = jobs[i];
        jobs[i] = null;
        eq(b[4095] + new Uint8Array(ab)[0], 14);
        eq((await new Response(b).bytes())[1], 7);
        await crypto.subtle.digest("SHA-256", ab);
        await writeFile("/dev/null", b);
        Bun.gc(true);
      });
    }
    await finalized();
  },

  async "finalizers on objects of other threads"() {
    for (let r = 0; r < 10; r++)
      await together(() => range(20).map(k => ({ k }))).then(x =>
        x.flat().forEach((o, k) => (k % 2 ? addon.wrap(o) : addon.track(o))),
      );
    await finalized();
  },

  async "weak references to objects of other threads"() {
    const keep = [],
      ids = await together(() => range(100).map(k => ({ k }))).then(x =>
        x.flat().map((o, i) => (o.k % 2 && keep.push(o), addon.setWeak(i, o), i)),
      );
    await whileOthersCollect(async () => {
      for (let r = 0; r < 20; r++) {
        await on(() => Bun.gc(true));
        for (const i of ids) {
          const o = addon.getWeak(i);
          if (o || i % 2) eq(o.k, i % 100);
        }
      }
    });
    eq(keep.length, N * 50);
  },

  async "async work on buffers of other threads"() {
    await whileOthersCollect(() =>
      Promise.all(
        range(40).map(async k =>
          eq(await addon.sum(await on(() => Buffer.alloc(k % 2 ? 100 : 1e5, 1))), k % 2 ? 100 : 1e5),
        ),
      ),
    );
  },

  async "thread-safe functions"() {
    const n = counter();
    await whileOthersCollect(async () => {
      for (const f of await together(() => () => {
        eq(me(), 0);
        n.add();
      }))
        addon.ticks(f);
      await until(() => n.get() === N * 50);
    });
  },

  async "it reads an object that others change"() {
    const o = {},
      d = counter(),
      p = together(i => {
        for (let k = 0; k < 2e4; k++) {
          o["k" + (k % 50)] = "v" + k + "/" + i;
          delete o["k" + ((k + 25) % 50)];
        }
        d.add();
      });
    while (d.get() < N) {
      addon.walk(o);
      await 0;
    }
    await p;
  },

  async "a join below it"() {
    for (let r = 0; r < 20; r++)
      eq(
        addon.call(() => (addon.buffer(), new Thread(() => (Bun.gc(true), "r" + r)).join())),
        "r" + r,
      );
    await finalized();
  },
});
