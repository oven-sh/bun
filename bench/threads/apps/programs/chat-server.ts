// Multi-threaded HTTP + WebSocket chat with a shared LRU and graceful shutdown.
import { Channel, eq, Future, par, range, rounds } from "./lib/shared.ts";

class LRU<V> {
  lock = new Lock();
  map = new Map<string, V>();
  hits = 0;
  misses = 0;
  constructor(public max: number) {}
  get(k: string, make: () => V): V {
    return this.lock.hold(() => {
      let v = this.map.get(k);
      if (v !== undefined) {
        this.hits++;
        this.map.delete(k);
      } else {
        this.misses++;
        v = make();
        if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value!);
      }
      this.map.set(k, v);
      return v;
    });
  }
}
for await (const r of rounds()) {
  const cache = new LRU<{ text: string; gz: Uint8Array<ArrayBuffer>; blob: Blob; headers: Headers }>(20);
  const stop = new AbortController();
  const stats = { slow: 0, open: 0, closed: 0 };
  const boxes = range(4).map(() => new Channel<string>());
  let port = 0;
  const threads: Thread[] = [];
  const item = (id: string) =>
    cache.get(id, () => {
      const text = `é${id}☃`.repeat(500);
      return { text, gz: Bun.gzipSync(text), blob: new Blob([text]), headers: new Headers({ etag: `"${id}"` }) };
    });
  for (const box of boxes) {
    const ready = new Future<number>();
    threads.push(
      new Thread(async () => {
        const server = Bun.serve({
          port,
          hostname: "127.0.0.1",
          reusePort: true,
          routes: {
            "/health": new Response("up"),
            "/text/:id": req => {
              const e = item(req.params.id);
              req.cookies.set("last", req.params.id);
              return new Response(e.text, { headers: e.headers });
            },
            "/gz/:id": req => new Response(item(req.params.id).gz, { headers: { "content-encoding": "gzip" } }),
            "/blob/:id": req => new Response(item(req.params.id).blob),
            "/echo": { POST: async req => Response.json(await req.json()) },
            "/slow": async () => {
              Atomics.add(stats, "slow", 1);
              while (!stop.signal.aborted) await Bun.sleep(2);
              await Bun.sleep(10);
              return new Response("late");
            },
          },
          fetch(req, s) {
            if (s.upgrade(req)) return;
            return new Response("no", { status: 404 });
          },
          websocket: {
            open(ws) {
              ws.subscribe("all");
              Atomics.add(stats, "open", 1);
            },
            async message(ws, m) {
              await Promise.all(boxes.map(b => b.send(String(m))));
            },
            close() {
              Atomics.add(stats, "closed", 1);
            },
          },
        });
        const stopped = new Promise(res =>
          stop.signal.addEventListener(
            "abort",
            () => {
              box.close();
              res(server.stop());
            },
            { once: true },
          ),
        );
        ready.resolve(server.port!);
        for await (const m of box) server.publish("all", m);
        await stopped;
      }),
    );
    port = await ready.get();
  }
  const base = `http://127.0.0.1:${port}`;
  await par(3, async t => {
    await Promise.all(
      range(4).map(async c => {
        for (let i = 0; i < 20; i++) {
          const id = String((i * 7 + c + t) % 40);
          const kind = ["text", "gz", "blob"][i % 3];
          const res = await fetch(`${base}/${kind}/${id}`);
          eq(await res.text(), `é${id}☃`.repeat(500));
          if (kind == "text") {
            eq(res.headers.get("etag"), `"${id}"`);
            eq(res.headers.getSetCookie().length, 1);
          }
          eq(
            ((await (await fetch(base + "/echo", { method: "POST", body: JSON.stringify({ id }) })).json()) as any).id,
            id,
          );
        }
      }),
    );
    await Promise.all(
      range(3).map(async c => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
        const got = new Set();
        const done = Promise.withResolvers<void>();
        ws.onmessage = e => {
          got.add(e.data);
          if (got.size == 90) ws.close();
        };
        ws.onclose = () => done.resolve();
        await new Promise(r => (ws.onopen = r));
        while (Atomics.load(stats, "open") < 9) await Bun.sleep(1);
        for (let i = 0; i < 10; i++) ws.send(`${t}/${c}/${i}`);
        await done.promise;
        eq(got.size, 90);
      }),
    );
  });
  const slow = range(8).map(() => fetch(base + "/slow").then(r => r.text()));
  while (Atomics.load(stats, "slow") < 8) await Bun.sleep(1);
  stop.abort();
  const joined = Promise.all(threads.map(t => t.asyncJoin()));
  eq((await Promise.all(slow)).join(""), "late".repeat(8));
  await joined;
  eq(cache.hits + cache.misses, 240);
  eq(stats.closed, 9);
}
