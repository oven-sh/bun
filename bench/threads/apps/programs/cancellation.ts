// One signal cancels a thread for each API that takes one.
import { setTimeout as sleep, setInterval as every } from "node:timers/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { once, on, EventEmitter } from "node:events";
import http from "node:http";
import net from "node:net";
import fsp from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { PassThrough } from "node:stream";
import os from "node:os";
import { eq, ok, rounds } from "./lib/shared.ts";

using server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  fetch: req =>
    req.url.endsWith("body")
      ? new Response(
          new ReadableStream({
            start(c) {
              c.enqueue("a");
            },
          }),
        )
      : new Promise<Response>(r => req.signal.addEventListener("abort", () => r(new Response("")))),
});
const url = server.url.href,
  port = server.port!;
const app = new AbortController();
const bus = new EventEmitter();
const tasks: Record<string, (signal: AbortSignal) => unknown> = {
  cpu: s => {
    for (;;) s.throwIfAborted();
  },
  sleep: signal => sleep(1e6, 0, { signal }),
  every: async signal => {
    for await (const _ of every(1, 0, { signal }));
  },
  fetch: signal => fetch(url, { signal }),
  body: async signal => (await fetch(url + "body", { signal })).text(),
  exec: signal => promisify(execFile)("sleep", ["120"], { signal }),
  spawn: async signal => {
    await Bun.spawn(["sleep", "120"], { signal }).exited;
    signal.throwIfAborted();
  },
  once: signal => once(bus, "never", { signal }),
  on: async signal => {
    for await (const _ of on(bus, "never", { signal }));
  },
  http: signal => new Promise((res, rej) => http.get(url, { signal }, res).on("error", rej)),
  net: signal => once(net.connect({ port, host: "127.0.0.1", signal }), "data"),
  pipe: signal => pipeline(new PassThrough(), new PassThrough(), { signal }),
  web: signal => new ReadableStream().pipeTo(new WritableStream(), { signal }),
  watch: async signal => {
    for await (const _ of fsp.watch("lib", { signal }));
  },
  any: signal => sleep(1e6, 0, { signal: AbortSignal.any([signal, AbortSignal.timeout(1e6)]) }),
  listen: signal =>
    new Promise((_, rej) => {
      signal.throwIfAborted();
      signal.addEventListener("abort", () => rej(signal.reason));
    }),
};
for await (const r of rounds())
  for (const mode of ["main", "timeout", "thread"]) {
    const c = new AbortController();
    const ms = (r * 7) % 40;
    const signal = mode == "timeout" ? AbortSignal.any([app.signal, AbortSignal.timeout(ms)]) : c.signal;
    const pending = new Set(Object.keys(tasks));
    const dog = setTimeout(() => {
      console.log("STUCK", r, mode, [...pending]);
      process.exit(2);
    }, 60_000);
    const all = Object.entries(tasks).map(([name, f]) =>
      new Thread(f, signal).asyncJoin().then(
        () => {
          throw new Error(name + " resolved");
        },
        e => {
          pending.delete(name);
          ok(/AbortError|TimeoutError/.test(e.name), name + " " + e.stack);
        },
      ),
    );
    if (mode == "main") setTimeout(() => c.abort(), ms);
    if (mode == "thread") new Thread(() => void setTimeout(() => c.abort(), ms));
    await Promise.all(all);
    clearTimeout(dog);
    eq(Thread.current.id, 0);
    eq(bus.listenerCount("never"), 0);
  }
