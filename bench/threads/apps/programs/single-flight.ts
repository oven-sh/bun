// Servers on four threads share a cache of promises, so a handler can await one that another thread settles.
import { Future, ok, range, rounds } from "./lib/shared.ts";

using origin = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(r) {
    await Bun.sleep(2);
    const k = new URL(r.url).pathname.slice(1);
    return new Response("v" + k, { status: k.endsWith("7") ? 500 : 200 });
  },
});
const lock = new Lock(),
  inflight = new Map<string, Promise<string>>(),
  st = { moved: 0 };
const load = (k: string) =>
  lock.hold(() => {
    let p = inflight.get(k);
    if (!p)
      inflight.set(
        k,
        (p = fetch(origin.url + k)
          .then(r => {
            if (!r.ok) throw new Error("v" + k);
            return r.text();
          })
          .finally(() => lock.hold(() => inflight.delete(k)))),
      );
    return p;
  });
const stop = new Future<void>();
let port = 0;
const ts: Promise<unknown>[] = [];
const file = "small.json",
  ft = await Bun.file(file).text();
const kinds: Record<string, (req: any, v: string) => any> = {
  plain: (r, v) => new Response(v),
  hdr: (r, v) => new Response("v" + r.headers.get("x-k")),
  url: r => new Response("v" + r.url.split("/").pop()),
  params: r => new Response("v" + r.params.k),
  body: async r => new Response("v" + (await r.text())),
  cookie: (r, v) => {
    r.cookies.set("s", v);
    return new Response("v" + r.cookies.get("k"));
  },
  signal: (r, v) => {
    r.signal.throwIfAborted();
    return new Response(v);
  },
  file: () => new Response(Bun.file(file)),
  blob: (r, v) => new Response(new Blob([v, ""])),
};
for (const t of range(4)) {
  const ready = new Future<number>();
  ts.push(
    new Thread(async () => {
      const s = Bun.serve({
        port,
        hostname: "127.0.0.1",
        reusePort: true,
        routes: {
          "/:kind/:k": async req => {
            const me = Thread.current.id;
            const v = await load(req.params.k);
            if (Thread.current.id != me) Atomics.add(st, "moved", 1);
            return kinds[req.params.kind](req, v);
          },
        },
        error: e => new Response(e.message, { status: 502 }),
      });
      ready.resolve(s.port!);
      await stop.get();
      await s.stop();
    }).asyncJoin(),
  );
  port = await ready.get();
}
for await (const r of rounds())
  await Promise.all(
    Object.keys(kinds).flatMap(kind =>
      range(3).map(async n => {
        const k = String(r);
        const p = fetch(`http://127.0.0.1:${port}/${kind}/${k}`, {
          method: "POST",
          body: k,
          headers: { "x-k": k, cookie: "k=" + k },
          signal: n ? undefined : AbortSignal.timeout(r % 6),
        });
        if (!n) return p.then(r => r.text()).catch(() => {});
        const res = await p,
          got = await res.text(),
          fail = k.endsWith("7");
        if (
          got != (kind == "file" && !fail ? ft : "v" + k) ||
          res.status != (fail ? 502 : 200) ||
          (kind == "cookie" && !fail && res.headers.getSetCookie().length != 1)
        )
          throw new Error(`${kind} ${res.status} ${got}`);
      }),
    ),
  );
stop.resolve();
await Promise.all(ts);
ok(st.moved === 0, "a handler moved");
