// A daemon that a supervisor stops in several ways while its threads are busy.
import fs from "node:fs";
import { Database } from "bun:sqlite";
import { once } from "node:events";
import zlib from "node:zlib";
import http from "node:http";
import { par, Pool, range, rounds } from "./lib/shared.ts";

const mode = process.env.CHILD;
if (mode) {
  const stop = new AbortController(),
    pool = new Pool(2),
    st = { n: 0 };
  process.on("exit", c => console.log("exit", c));
  const work: (() => unknown)[] = [
    async () => {
      using s = Bun.serve({ port: 0, fetch: async () => Response.json(await pool.run(() => range(100))) });
      while (!stop.signal.aborted) await (await fetch(s.url)).json();
    },
    async () => {
      await using s = http.createServer((q, r) => r.end("a")).listen(0);
      await once(s, "listening");
      while (!stop.signal.aborted) await (await fetch("http://127.0.0.1:" + (s.address() as any).port)).text();
    },
    () => {
      using db = new Database(":memory:");
      db.run("create table t(a)");
      while (!stop.signal.aborted) {
        db.query("insert into t values(?)").run("a");
        db.query("select * from t limit 50").all();
      }
    },
    async () => {
      while (!stop.signal.aborted) {
        await Bun.$`echo a | cat`.quiet();
        Bun.spawnSync(["true"]);
        await new Promise(r => zlib.gzip("a", r));
        await fs.promises.readdir("lib");
        await crypto.subtle.digest("SHA-1", new Uint8Array(1000));
      }
    },
    () => {
      while (!stop.signal.aborted) new Thread(() => range(1000).map(i => ({ i, s: i.toLocaleString() }))).join();
    },
  ];
  const all = Promise.all(work.map(w => new Thread(w).asyncJoin()));
  if (mode == "graceful") process.once("SIGTERM", () => stop.abort());
  if (mode == "exit") process.on("SIGTERM", () => process.exit(3));
  if (mode == "threadexit") process.on("SIGTERM", () => new Thread(() => process.exit(4)));
  if (mode == "throw")
    process.on(
      "SIGTERM",
      () =>
        new Thread(
          () =>
            void setTimeout(() => {
              throw new Error("fatal");
            }),
        ),
    );
  if (mode == "threadsig")
    await new Thread(() => {
      process.once("SIGTERM", () => {
        process.exitCode = 5;
        stop.abort();
      });
    }).asyncJoin();
  if (mode == "ipc")
    await new Thread(() => {
      process.once("message", () => stop.abort());
    }).asyncJoin();
  new Thread(() => process.send!("ready"));
  await all;
  await pool[Symbol.asyncDispose]();
} else {
  const cmd = Bun.main.includes("$bunfs") ? [process.execPath] : [process.execPath, "--useJSThreads", Bun.main];
  const want: Record<string, number> = {
    graceful: 0,
    exit: 3,
    threadexit: 4,
    throw: 1,
    threadsig: 5,
    ipc: 0,
    none: 143,
  };
  for await (const r of rounds())
    for (const m in want)
      await par(2, async () => {
        const p = Bun.spawn(cmd, {
          env: { ...process.env, CHILD: m },
          stderr: "pipe",
          timeout: 60_000,
          killSignal: "SIGKILL",
          ipc(_, p) {
            setTimeout(() => (m == "ipc" ? p.send("stop") : p.kill()), Math.random() * 60);
          },
        });
        const [o, e, c] = await Promise.all([p.stdout.text(), p.stderr.text(), p.exited]);
        if (
          c != want[m] ||
          o != (m == "none" ? "" : `exit ${c}\n`) ||
          (m == "throw" ? !e.includes("error: fatal") : e)
        ) {
          console.log("BAD", m, c, JSON.stringify(o), e.slice(-900));
          process.exitCode = 1;
        }
      });
}
