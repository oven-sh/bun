// The docs' thread-per-request server with every kind of request and response, and clients that hang up.
import { eq, ok, rounds } from "./lib/shared.ts";

const file = "large.txt",
  fileText = await Bun.file(file).text(),
  big = "y".repeat(300000);
using upstream = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: r => new Response(r.url.endsWith("big") ? big : "small"),
});
const handlers: Record<string, [(r: Request) => any, string, (() => RequestInit)?]> = {
  text: [async r => new Response(await r.text()), big, () => ({ method: "POST", body: big })],
  json: [async r => Response.json(await r.json()), "[1]", () => ({ method: "POST", body: "[1]" })],
  form: [
    async r => new Response((await r.formData()).get("f") as any),
    big,
    () => {
      const body = new FormData();
      body.set("f", new File([big], "a.txt"));
      return { method: "POST", body };
    },
  ],
  hdr: [r => new Response(r.method + r.headers.get("x-a")), "GET1", () => ({ headers: { "x-a": "1" } })],
  file: [() => new Response(Bun.file(file)), fileText],
  slice: [() => new Response(Bun.file(file).slice(0, 10)), fileText.slice(0, 10)],
  params: [(r: any) => new Response(r.params.name), "params"],
  cookies: [
    (r: any) => {
      r.cookies.set("b", "2");
      return new Response(r.cookies.get("a"));
    },
    "1",
    () => ({ headers: { cookie: "a=1" } }),
  ],
  signal: [async r => new Response(await (await fetch(upstream.url, { signal: r.signal })).text()), "small"],
  redirect: [() => Response.redirect(upstream.url.href), "small"],
  proxy: [
    async () => {
      const u = await fetch(upstream.url + "big");
      return new Response(await u.bytes(), u);
    },
    big,
  ],
  thrown: [
    () => {
      throw new Error("boom");
    },
    "E:boom",
  ],
  rewrite: [
    () =>
      new Response(
        new HTMLRewriter()
          .on("p", {
            element(e) {
              e.setInnerContent("x");
            },
          })
          .transform("<p>a</p>"),
      ),
    "<p>x</p>",
  ],
  slow: [
    async r => {
      await Bun.sleep(3);
      return new Response(new URL(r.url).pathname + r.headers.get("x-a"));
    },
    "/slow1",
    () => ({ headers: { "x-a": "1" } }),
  ],
};
using server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  routes: { "/:name": r => new Thread(handlers[r.params.name][0], r).asyncJoin() },
  error: e => new Response("E:" + e.message),
});
for await (const r of rounds())
  await Promise.all(
    Object.entries(handlers).map(async ([k, [, want, init]]) => {
      const res = await fetch(server.url + k, init?.()),
        got = await res.text();
      ok(got == want, k + " " + got.slice(0, 150));
      if (k == "cookies") eq(res.headers.getSetCookie().length, 1, "set-cookie");
      await fetch(server.url + k, { ...init?.(), signal: AbortSignal.timeout(r % 4) })
        .then(r => r.text())
        .catch(() => {});
    }),
  );
