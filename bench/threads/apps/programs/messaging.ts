// BroadcastChannel, MessageChannel, Workers and events.on() on threads.
import { EventEmitter, on, once } from "node:events";
import { Worker } from "node:worker_threads";
import { eq, Future, par, range, rounds } from "./lib/shared.ts";

for await (const r of rounds()) {
  const st = { ready: 0 };
  const got = await par(4, async t => {
    const bc = new BroadcastChannel("inv" + r);
    let sum = 0,
      n = 0;
    const me = Thread.current.id;
    const done = new Promise<number>(
      res =>
        (bc.onmessage = (e: any) => {
          eq(Thread.current.id, me);
          sum += e.data.m.get("v");
          if (++n == 150) res(sum);
        }),
    );
    Atomics.add(st, "ready", 1);
    while (Atomics.load(st, "ready") < 4) await Bun.sleep(1);
    for (const i of range(50)) bc.postMessage({ m: new Map([["v", i]]), b: new Blob(["x"]) });
    const v = await done;
    bc.close();
    return v;
  });
  eq(got.join(), "3675,3675,3675,3675");
  await par(3, async () => {
    const { port1, port2 } = new MessageChannel();
    const b = new ArrayBuffer(8);
    port1.postMessage(b, [b]);
    eq(((await new Promise(r => (port2.onmessage = r))) as any).data.byteLength, 8);
    port1.close();
  });
  await par(2, async t => {
    const w = new Worker(new URL("./lib/worker.ts", import.meta.url), { workerData: t });
    const ex = once(w, "exit");
    eq((await once(w, "message"))[0], t * 3 + 3);
    eq((await ex)[0], 0);
  });
  // progress events from four producers, consumed with events.on()
  const bus = new EventEmitter();
  const sum = new Future<number>();
  (async () => {
    let s = 0;
    for await (const [n] of on(bus, "p", { close: ["end"] })) s += n;
    sum.resolve(s);
  })();
  await par(4, async () => {
    for (const i of range(500)) {
      bus.emit("p", i);
      if (i % 50 == 0) await Bun.sleep(0);
    }
  });
  bus.emit("end");
  eq(await sum.get(), 4 * 124750);
}
