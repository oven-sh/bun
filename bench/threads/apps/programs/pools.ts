// A blocking pool and an asynchronous one, with jobs that fail.
import { AsyncPool, eq, ok, Pool, range, rounds } from "./lib/shared.ts";

class JobError extends Error {
  constructor(public id: number) {
    super("job " + id, { cause: { id } });
    this.name = "JobError";
  }
}
await using pool = new Pool(4);
await using apool = new AsyncPool(3);
for await (const r of rounds()) {
  const res = await Promise.allSettled(
    range(300).map(i =>
      pool.run(() => {
        if (i % 7 == 0) throw new JobError(i);
        return { i, s: "x".repeat(i) + r, a: range(i).map(x => x * 0.5), m: new Map([[i, BigInt(i) ** 20n]]) };
      }),
    ),
  );
  eq(Thread.current.id, 0);
  res.forEach((x, i) => {
    if (x.status == "rejected") {
      ok(x.reason instanceof JobError && i % 7 == 0);
      eq(x.reason.id, i);
      ok(x.reason.stack.includes("pools.ts"), x.reason.stack);
    } else {
      eq(x.value.s, "x".repeat(i) + r);
      eq(x.value.a.length, i);
      eq(x.value.m.get(i), BigInt(i) ** 20n);
    }
  });
  const r2 = await Promise.all(
    range(100).map(i =>
      apool.run(async () => {
        const id = Thread.current.id;
        await new Promise(r => setImmediate(r));
        const v = await pool.run(() => i * 2);
        eq(Thread.current.id, id);
        return v;
      }),
    ),
  );
  eq(
    r2.reduce((a, b) => a + b),
    9900,
  );
}
