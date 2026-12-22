// A program that runs for a while: fetch to a server of the same process: forms, redirects, signals, blobs.
const log: string[] = [];
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    const url = new URL(req.url);
    switch (url.pathname) {
      case "/form": {
        const form = await req.formData();
        return Response.json([...form].map(([k, v]) => [k, typeof v === "string" ? v : v.name + v.size]));
      }
      case "/redirect": {
        const n = +url.searchParams.get("n")!;
        return n ? Response.redirect(new URL("/redirect?n=" + (n - 1), url).href, 302) : new Response("landed");
      }
      case "/slow":
        await Bun.sleep(1000);
        return new Response("late");
      case "/blob":
        return new Response(new Blob(["a", new Uint8Array([98]), "c"], { type: "text/made-up" }));
      case "/status":
        return new Response(null, { status: +url.searchParams.get("s")! });
      case "/head":
        return new Response("body", { headers: { "x-made-up": req.method, etag: '"1"' } });
    }
    return new Response(await req.text(), { headers: req.headers });
  },
});
const at = (p: string) => new URL(p, server.url);
const form = new FormData();
form.set("a", "1");
form.append("f", new File(["text"], "f.txt"));
console.log(JSON.stringify(await (await fetch(at("/form"), { method: "POST", body: form })).json()));
for (const n of [0, 3]) {
  const r = await fetch(at("/redirect?n=" + n));
  console.log(await r.text(), r.redirected, new URL(r.url).search);
}
const manual = await fetch(at("/redirect?n=1"), { redirect: "manual" });
console.log(manual.status, manual.headers.has("location"));
console.log(
  await fetch(at("/redirect?n=1"), { redirect: "error" }).then(
    () => "no",
    e => e.constructor.name,
  ),
);
for (const signal of [AbortSignal.timeout(20), AbortSignal.abort(new RangeError("mine"))])
  console.log(
    await fetch(at("/slow"), { signal }).then(
      () => "no",
      e => e.name + ":" + (e.message === "mine"),
    ),
  );
const blob = await (await fetch(at("/blob"))).blob();
console.log(blob.size, blob.type, await blob.slice(1).text());
console.log((await fetch(at("/head"), { method: "HEAD" })).headers.get("x-made-up"));
let sum = 0;
for (let i = 0; i < 300; i++) {
  const all = await Promise.all([200, 204, 404, 503].map(s => fetch(at("/status?s=" + s))));
  for (const r of all) {
    sum += r.status + (r.ok ? 1 : 0);
    await r.arrayBuffer();
  }
  const r = await fetch(at("/echo"), {
    method: "PUT",
    body: new URLSearchParams({ i: String(i), t: "a b" }),
    headers: { "x-i": String(i) },
  });
  sum += +r.headers.get("x-i")! + (await r.text()).length;
  const c = new Response("x".repeat(i)).clone();
  sum += (await c.bytes()).length;
}
console.log(sum);
server.stop(true);
