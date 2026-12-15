// Promise-based concurrency helpers (semaphore, actor, shared async iterator, DAG) with every shared field under a Lock.
import { eq, ok, par, range, rounds } from "./lib/shared.ts";

const t = async (name: string, f: () => Promise<void>) => {
  const dog = setTimeout(() => {
    console.log("STUCK", name);
    process.exit(2);
  }, 60_000);
  try {
    await new Thread(f).asyncJoin();
  } catch (e) {
    console.log(name, String(e));
    process.exitCode = 1;
  }
  clearTimeout(dog);
  eq(Thread.current.id, 0, name + " moved");
};
class Sem {
  lock = new Lock();
  q: (() => void)[] = [];
  constructor(public n: number) {}
  acquire() {
    return new Promise<void>(r => this.lock.hold(() => (this.n ? (this.n--, r()) : void this.q.push(r))));
  }
  release() {
    this.lock.hold(() => {
      const r = this.q.shift();
      r ? r() : this.n++;
    });
  }
}
for await (const r of rounds()) {
  await t("sem", async () => {
    const s = new Sem(2),
      c = { n: 0, total: 0 };
    await par(6, async () => {
      for (const i of range(20)) {
        await s.acquire();
        ok(Atomics.add(c, "n", 1) < 2);
        await new Promise(r => setImmediate(r));
        Atomics.sub(c, "n", 1);
        Atomics.add(c, "total", 1);
        s.release();
      }
    });
    eq(c.total, 120);
  });
  await t("actor", async () => {
    const l = new Lock();
    let tail: Promise<unknown> = Promise.resolve(),
      n = 0;
    const send = (f: () => unknown) => l.hold(() => (tail = tail.then(f)));
    await par(4, async () => {
      for (const i of range(50))
        await send(async () => {
          const v = n;
          await 0;
          n = v + 1;
        });
    });
    eq(n, 200);
  });
  await t("iter", async () => {
    async function* pages() {
      for (const i of range(200)) {
        if (i % 20 == 0) await Bun.sleep(0);
        yield i;
      }
    }
    const it = pages(),
      l = new Lock();
    eq(
      (
        await par(4, async () => {
          let s = 0;
          for (;;) {
            const n = await l.asyncHold(() => it.next());
            if (n.done) return s;
            s += n.value;
          }
        })
      ).reduce((a, b) => a + b),
      19900,
    );
  });
  await t("dag", async () => {
    const l = new Lock(),
      memo = new Map<number, Promise<number>>();
    const fib = (n: number): Promise<number> =>
      l.hold(() => {
        let p = memo.get(n);
        if (!p)
          memo.set(
            n,
            (p = new Thread(async () =>
              n < 2 ? n : (await Promise.all([fib(n - 1), fib(n - 2)])).reduce((a, b) => a + b),
            ).asyncJoin()),
          );
        return p;
      });
    eq(await fib(20), 6765);
  });
  await t("all", async () => {
    const ds = range(400).map(() => Promise.withResolvers<number>());
    const all = Promise.all(ds.map(d => d.promise)),
      st = Promise.allSettled(ds.map(d => d.promise));
    await par(4, k => {
      for (let i = k; i < 400; i += 4) ds[i].resolve(i);
    });
    eq((await all).join(), range(400).join());
    eq((await st).length, 400);
  });
  await t("mixed hold", async () => {
    const l = new Lock();
    let n = 0;
    await par(4, () =>
      Promise.all(
        range(4).map(async c => {
          for (const i of range(50)) {
            if (c & 1)
              await l.asyncHold(() => {
                n++;
              });
            else {
              l.hold(() => n++);
              await (i & 1 ? 0 : new Promise(r => setImmediate(r)));
            }
          }
        }),
      ),
    );
    eq(n, 800);
  });
  await t("asyncWait in fn", async () => {
    const l = new Lock(),
      c = new Condition(),
      q: number[] = [];
    const cons = par(3, async () => {
      let s = 0;
      for (const _ of range(50))
        s += await l.asyncHold(async () => {
          while (!q.length) await c.asyncWait(l);
          return q.shift()!;
        });
      return s;
    });
    for (const i of range(150)) {
      await l.asyncHold(() => {
        q.push(i);
        c.notify();
      });
      if (i % 10 == 0) await Bun.sleep(0);
    }
    eq(
      (await cons).reduce((a, b) => a + b),
      11175,
    );
  });
  await t("asyncHold then join", async () => {
    const l = new Lock();
    let n = 0;
    const ts = range(3).map(
      () =>
        new Thread(() => {
          for (const i of range(2000)) l.hold(() => n++);
        }),
    );
    const p = l.asyncHold(() => n++);
    ts.forEach(t => t.join());
    await p;
    eq(n, 6001);
  });
}
