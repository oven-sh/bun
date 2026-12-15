// AsyncLocalStorage follows each request through threads, pools and locks.
import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import http from "node:http";
import { once } from "node:events";
import { text } from "node:stream/consumers";
import fs from "node:fs";
import zlib from "node:zlib";
import crypto from "node:crypto";
import dc from "node:diagnostics_channel";
import { AsyncPool, eq, ok, Pool, range, rounds } from "./lib/shared.ts";

const als = new AsyncLocalStorage<{ id: string }>(),
  span = new AsyncLocalStorage<number>();
const lock = new Lock();
const counts = { start: 0, end: 0 };
const tc = dc.tracingChannel("job");
tc.subscribe({
  start() {
    Atomics.add(counts, "start", 1);
  },
  asyncEnd(m: any) {
    eq(als.getStore()?.id, m.id, "dc");
    Atomics.add(counts, "end", 1);
  },
} as any);
await using pool = new Pool(2);
await using apool = new AsyncPool(2);
const server = http
  .createServer((req, res) =>
    als.run({ id: req.url! }, async () => {
      const id = req.url!;
      const check = (w: string) => eq(als.getStore()?.id, id, w);
      try {
        await text(req);
        check("text");
        await new Thread(async () => {
          check("start");
          await Bun.sleep(0);
          check("sleep");
          await span.run(1, () =>
            new Thread(() => {
              check("nested");
              eq(span.getStore(), 1);
            }).asyncJoin(),
          );
          eq(span.getStore(), undefined);
          for (const f of [
            (cb: any) => fs.stat(".", cb),
            (cb: any) => zlib.gzip("a", cb),
            (cb: any) => crypto.randomBytes(4, cb),
            process.nextTick,
            queueMicrotask,
            setImmediate,
          ])
            eq(await new Promise(r => (f as any)(() => r(als.getStore()?.id))), id, String(f));
          await lock.asyncHold(async () => {
            check("asyncHold fn");
            await 0;
            check("asyncHold 2");
          });
          check("after hold");
          await tc.tracePromise(
            async () => {
              await 0;
            },
            { id },
          );
          span.enterWith(9);
        }).asyncJoin();
        check("joined");
        eq(span.getStore(), undefined);
        await pool.run(AsyncResource.bind(() => check("bound")));
        await pool.run(() => eq(als.getStore(), undefined, "unbound"));
        const snap = AsyncLocalStorage.snapshot();
        await apool.run(() =>
          snap(async () => {
            await Bun.sleep(0);
            check("snap");
          }),
        );
        await apool.run(() => eq(als.getStore(), undefined, "unbound2"));
        check("end");
        res.end(id);
      } catch (e: any) {
        res.end(e.stack);
      }
    }),
  )
  .listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address() as any;
for await (const r of rounds())
  await Promise.all(
    range(30).map(async i =>
      eq(await (await fetch(`http://127.0.0.1:${port}/${r}/${i}`, { method: "POST", body: "x" })).text(), `/${r}/${i}`),
    ),
  );
ok(counts.start > 0 && counts.start % 30 == 0);
eq(counts.end, counts.start);
server.close();
