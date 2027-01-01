// Redis and S3 clients on threads, against small servers on the main thread.
import { RedisClient, S3Client } from "bun";
import { AsyncPool, eq, ok, par, range, rounds } from "./lib/shared.ts";

const kv = new Map<string, number>(),
  subs = new Set<any>();
const rs = Bun.listen<string>({
  port: 0,
  hostname: "127.0.0.1",
  socket: {
    open(s) {
      s.data = "";
    },
    close(s) {
      subs.delete(s);
    },
    data(s, d) {
      s.data += d;
      for (;;) {
        const p = s.data.split("\r\n"),
          n = +p[0].slice(1);
        if (!n || p.length < 2 * n + 2) return;
        const a = range(n).map(i => p[2 + 2 * i]);
        s.data = p.slice(2 * n + 1).join("\r\n");
        const b = (x: string) => `$${x.length}\r\n${x}\r\n`;
        if (a[0] == "HELLO") s.write("%1\r\n+proto\r\n:3\r\n");
        else if (a[0] == "INCR") {
          kv.set(a[1], (kv.get(a[1]) ?? 0) + 1);
          s.write(`:${kv.get(a[1])}\r\n`);
        } else if (a[0] == "SUBSCRIBE") {
          subs.add(s);
          s.write(`>3\r\n${b("subscribe")}${b(a[1])}:1\r\n`);
        } else if (a[0] == "PUBLISH") {
          for (const x of subs) x.write(`>3\r\n${b("message")}${b(a[1])}${b(a[2])}`);
          s.write(":1\r\n");
        } else s.write(b(a[1] ?? "OK"));
      }
    },
  },
});
const objs = new Map<string, Uint8Array<ArrayBuffer>>();
using s3s = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(r) {
    const k = new URL(r.url).pathname;
    if (r.method == "PUT") objs.set(k, await r.bytes());
    return new Response(r.method == "PUT" ? "" : objs.get(k), { headers: { etag: '"a"' } });
  },
});
const s3 = new S3Client({ endpoint: s3s.url.href, accessKeyId: "a", secretAccessKey: "b", bucket: "b" });
const rurl = `redis://127.0.0.1:${rs.port}`;
const sharedFile = s3.file("shared");
await sharedFile.write("hello");
const job = async (t: number) => {
  const c = new RedisClient(rurl),
    sub = new RedisClient(rurl);
  const got = Promise.withResolvers();
  await sub.subscribe("c" + t, got.resolve);
  await Promise.all(range(10).map(() => c.incr("n")));
  eq(await c.get("k" + t), "k" + t);
  await c.publish("c" + t, "m");
  eq(await got.promise, "m");
  sub.close();
  c.close();
  await s3.write("o" + t, "v" + t);
  eq(await s3.file("o" + t).text(), "v" + t);
  const w = s3.file("w" + t).writer();
  w.write("abc");
  await w.end();
  eq(await new Response(s3.file("w" + t).stream()).text(), "abc");
  eq(await sharedFile.text(), "hello");
  ok(sharedFile.presign());
};
{
  await using pool = new AsyncPool(2);
  for await (const r of rounds()) {
    await par(3, job);
    await Promise.all(range(3).map(t => pool.run(() => job(t))));
    eq(kv.get("n"), (r + 1) * 60);
  }
}
rs.stop(true);
