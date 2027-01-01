// Rolling restart of server threads on one port while clients keep opening connections.
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { text } from "node:stream/consumers";
import { eq, Future, ok, par, range, rounds } from "./lib/shared.ts";

const key = fs.readFileSync("key.pem"),
  cert = fs.readFileSync("cert.pem");
for await (const r of rounds()) {
  const secure = r % 2 == 1;
  let port = 0;
  const st = { stop: 0 };
  async function start() {
    const ready = new Future<number>(),
      stop = new Future<void>();
    const done = new Thread(async () => {
      const me = Thread.current.id;
      const s = Bun.serve({
        port,
        hostname: "127.0.0.1",
        reusePort: true,
        tls: secure ? { key, cert } : undefined,
        async fetch(r, s) {
          eq(Thread.current.id, me);
          const ip = s.requestIP(r)!;
          await Bun.sleep(0);
          return new Response(`${ip.address}:${ip.port}`);
        },
      });
      ready.resolve(s.port!);
      await stop.get();
      await s.stop();
    }).asyncJoin();
    port = await ready.get();
    return () => (stop.resolve(), done);
  }
  const live = [await start(), await start(), await start()];
  const tally: Record<string, number> = {},
    lock = new Lock();
  const clients = par(2, () =>
    Promise.all(
      range(4).map(async () => {
        while (!Atomics.load(st, "stop")) {
          let o,
            lp = 0;
          const c = secure ? tls.connect(port, "127.0.0.1", { ca: cert }) : net.connect(port, "127.0.0.1");
          c.on("connect", () => (lp = c.localPort!));
          c.setTimeout(60_000, () => c.destroy(new Error("HUNG")));
          c.write("GET / HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n");
          try {
            const t = await text(c);
            o = t.endsWith("127.0.0.1:" + lp) ? "ok" : t ? "BAD " + t.slice(0, 20) : "empty";
          } catch (e: any) {
            o = e.code ?? e.message;
          }
          lock.hold(() => (tally[o] = (tally[o] ?? 0) + 1));
        }
      }),
    ),
  );
  for (let i = 0; i < 20; i++) {
    live.push(await start());
    await live.shift()!();
    await Bun.sleep(3);
  }
  Atomics.store(st, "stop", 1);
  await clients;
  await Promise.all(live.map(f => f()));
  // A listener that closes drops the connections that it has not read from, also without threads.
  ok(
    Object.keys(tally).every(key => ["ok", "empty", "ECONNRESET", "EPIPE"].includes(key)),
    JSON.stringify(tally),
  );
}
