// Timers that whichever thread gets there clears, refreshes or unrefs. One that is missed keeps its thread alive.
import { AsyncPool, eq, par, range, rounds } from "./lib/shared.ts";

const lock = new Lock();
const t = async (name: string, f: () => Promise<void>) => {
  try {
    await f();
  } catch (e) {
    console.log(name, String(e));
    process.exitCode = 1;
  }
};
await using pool = new AsyncPool(3);
for await (const r of rounds()) {
  await t("watchdog", async () => {
    const h = setTimeout(() => {}, 1e9);
    await pool.run(() => clearTimeout(h));
  });
  await t("debounce", async () => {
    let h: any,
      calls = 0,
      n = 0;
    await par(4, async () => {
      for (const i of range(20)) {
        lock.hold(() => {
          clearTimeout(h);
          h = setTimeout(() => lock.hold(() => n++), ++calls == 80 ? 1 : 1e9);
        });
        await Bun.sleep(0);
      }
    });
    eq(n, 1);
  });
  await t("ttl", async () => {
    const m = new Map<number, any>();
    await Promise.all(
      range(100).map(i =>
        pool.run(() =>
          lock.hold(() => {
            const k = i % 5;
            if (m.has(k)) m.get(k).refresh();
            else
              m.set(
                k,
                setTimeout(() => lock.hold(() => m.delete(k)), 20),
              );
          }),
        ),
      ),
    );
    while (lock.hold(() => m.size)) await Bun.sleep(1);
  });
  await t("heartbeat", async () => {
    const s = { h: undefined as any, n: 0 };
    const th = new Thread(() => {
      Atomics.store(
        s,
        "h",
        setInterval(() => Atomics.add(s, "n", 1), 1),
      );
    });
    while (Atomics.load(s, "n") < 3) await Bun.sleep(1);
    clearInterval(s.h);
    await th.asyncJoin();
  });
  await t("keepalive", async () => {
    const s = { h: undefined as any };
    const th = new Thread(() => {
      Atomics.store(
        s,
        "h",
        setInterval(() => {}, 1e6),
      );
    });
    while (!Atomics.load(s, "h")) await Bun.sleep(1);
    s.h.unref();
    await th.asyncJoin();
  });
  await t("numeric id", async () => {
    const id = +setTimeout(() => {}, 1e9);
    await pool.run(() => clearTimeout(id));
  });
  await t("withTimeout", async () => {
    await new Thread(async () => {
      let h: any;
      try {
        eq(
          await Promise.race([
            new Promise(res => new Thread(() => void setTimeout(res, 2, 1))),
            new Promise((_, rej) => (h = setTimeout(rej, 1e6))),
          ]),
          1,
        );
      } finally {
        clearTimeout(h);
      }
    }).asyncJoin();
  });
}
