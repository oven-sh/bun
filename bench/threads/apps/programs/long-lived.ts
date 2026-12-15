// Long-lived service objects meeting many short threads: nothing may accumulate.
import { AsyncLocalStorage } from "node:async_hooks";
import http from "node:http";
import { text } from "node:stream/consumers";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { AsyncPool, Pool, rounds } from "./lib/shared.ts";

const tl = new ThreadLocal<object>(),
  als = new AsyncLocalStorage(),
  app = new AbortController(),
  flag = { v: 0 },
  lock = new Lock(),
  wm = new WeakMap();
await using pool = new Pool(2);
await using apool = new AsyncPool(2);
using s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("a") });
const onThread = (f: () => unknown) => new Thread(f).asyncJoin();
const uses: Record<string, (o: object) => Promise<unknown>> = {
  arg: o => new Thread(x => x, o).asyncJoin(),
  tl: o =>
    onThread(() => {
      tl.value = o;
    }),
  tlPerJob: o =>
    pool.run(() => {
      new ThreadLocal().value = o;
    }),
  tlCycle: o =>
    apool.run(() => {
      const t = new ThreadLocal();
      t.value = { t, o };
    }),
  als: o => als.run(o, onThread, () => Bun.sleep(0)),
  enter: o => onThread(() => als.enterWith(o)),
  listenerRemoved: o =>
    onThread(() => {
      const f = () => o;
      app.signal.addEventListener("abort", f);
      app.signal.removeEventListener("abort", f);
    }),
  sleepSignal: o => onThread(() => sleep(0, o, { signal: app.signal })),
  any: o =>
    onThread(() => {
      wm.set(AbortSignal.any([app.signal, AbortSignal.timeout(1e6)]), o);
    }),
  anyFetch: o =>
    onThread(async () => {
      const signal = AbortSignal.any([app.signal, AbortSignal.timeout(1e6)]);
      wm.set(signal, o);
      await (await fetch(s.url, { signal })).text();
      return o;
    }),
  waitTimeout: o =>
    onThread(async () => {
      await Atomics.waitAsync(flag, "v", 0, 1).value;
      return o;
    }),
  waitOn: o => onThread(() => Atomics.wait(o as any, "v", 0, 1)),
  waitNotified: async o => {
    const w = Atomics.waitAsync(o as any, "v", 0, 1e6).value;
    await pool.run(() => Atomics.notify(o as any, "v"));
    await w;
  },
  hold: o => onThread(() => lock.asyncHold(() => o)),
  unrefTimer: o =>
    onThread(() => {
      setInterval(() => o, 1e6).unref();
    }),
  http: o =>
    onThread(async () => {
      await text((await once(http.get(s.url), "response"))[0]);
      return o;
    }),
  thrown: o =>
    onThread(() => {
      throw o;
    }).catch(() => {}),
  restrict: o =>
    onThread(() => {
      Thread.restrict({ o });
      return o;
    }),
  mark: o =>
    onThread(() => {
      performance.mark("a");
      return o;
    }),
  tick: o =>
    onThread(() => {
      process.nextTick(() => o);
      return o;
    }),
  apoolWeakRef: o =>
    apool.run(() => {
      new WeakRef(o).deref();
    }),
  foreignClear: async o => {
    const h = setTimeout(() => o, 1e6);
    await pool.run(() => clearTimeout(h));
  },
  sh: o =>
    onThread(async () => {
      await Bun.$`echo`.quiet();
      return o;
    }),
  serve: o =>
    onThread(() => {
      Bun.serve({ port: 0, fetch: () => Response.json(o) }).stop();
      return o;
    }),
};
for await (const r of rounds()) for (const use of Object.values(uses)) await use({ v: 0 });
