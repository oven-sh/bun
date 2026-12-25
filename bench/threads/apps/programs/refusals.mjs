// Things a newcomer tries with Bun.serve. Each must work or fail loudly: no hang, no empty or short 200.
import fs from "node:fs";
import { Readable } from "node:stream";
import { httpUrl, stopOrigin } from "./lib/origin.mjs";
import { ok, rounds } from "./lib/shared.ts";

const file = "large.txt",
  fileSize = fs.statSync(file).size;
const onThread = (f, ...a) => new Thread(f, ...a).asyncJoin();
const hop = () => new Promise(r => new Thread(() => void setTimeout(r, 1)));
const rs = () => {
  let i = 0;
  return new ReadableStream({
    async pull(c) {
      await Bun.sleep(1);
      i++ < 5 ? c.enqueue("ab") : c.close();
    },
  });
};
const big = "b".repeat(1e6);
const handlers = {
  proxySmall: [1, () => onThread(() => fetch(httpUrl))],
  proxyBig: [2e6, () => onThread(() => fetch(httpUrl + "big"))],
  proxyBody: [2e6, () => onThread(async () => new Response((await fetch(httpUrl + "big")).body))],
  proxyBodyMain: [2e6, async () => new Response(await onThread(async () => (await fetch(httpUrl + "big")).body))],
  proxyRead: [2e6, async () => new Response(await (await onThread(() => fetch(httpUrl + "big"))).bytes())],
  stream: [10, () => onThread(() => new Response(rs()))],
  streamOnly: [10, async () => new Response(await onThread(rs))],
  gen: [
    4,
    () =>
      onThread(
        () =>
          new Response(async function* () {
            yield "ab";
            await Bun.sleep(1);
            yield "cd";
          }),
      ),
  ],
  fileStream: [fileSize, () => onThread(() => new Response(Bun.file(file).stream()))],
  nodeStream: [4, () => onThread(() => new Response(Readable.from(["ab", "cd"])))],
  spawn: [fileSize, () => onThread(() => new Response(Bun.spawn(["cat", file]).stdout))],
  rewriter: [8, () => onThread(() => new HTMLRewriter().transform(new Response("<p>a</p>")))],
  rewriterFetch: [2e6, () => onThread(async () => new HTMLRewriter().transform(await fetch(httpUrl + "big")))],
  rewriterFile: [fileSize, () => onThread(() => new HTMLRewriter().transform(new Response(Bun.file(file))))],
  middleware: [
    2,
    () =>
      onThread(() => {
        const r = new Response("ab");
        return new Response(r.body, r);
      }),
  ],
  peek: [
    2,
    () =>
      onThread(() => {
        const r = new Response("ab");
        if (r.body) r.headers.set("a", "1");
        return r;
      }),
  ],
  cloneRes: [2, () => onThread(() => new Response("ab").clone())],
  echoBody: [1e6, r => onThread(() => new Response(r.body))],
  reqClone: [1e6, r => onThread(async () => new Response(await r.clone().text()))],
  newReq: [1e6, r => onThread(async () => new Response(await new Request(r).text()))],
  newReqUrl: [1e6, r => onThread(async () => new Response(await new Request("http://a/", r).text()))],
  forward: [1, r => onThread(async () => new Response(await (await fetch(httpUrl, r)).text()))],
  save: [
    1e6,
    r =>
      onThread(async () => {
        await Bun.write(process.env.TMPDIR + "/upload", r);
        return new Response(await Bun.file(process.env.TMPDIR + "/upload").text());
      }),
  ],
  spawnIn: [1e6, r => onThread(async () => new Response(await Bun.spawn(["cat"], { stdin: r }).stdout.text()))],
  logReq: [2, r => onThread(() => (Bun.inspect(r), new Response("ab")))],
  ip: [9, (r, s) => onThread(() => new Response(s.requestIP(r).address))],
  hopStream: [
    10,
    async () => {
      await hop();
      return new Response(rs());
    },
  ],
  hopStreamBefore: [
    10,
    async () => {
      const s = rs();
      await hop();
      return new Response(s);
    },
  ],
  hopResBefore: [
    10,
    async () => {
      const s = new Response(rs());
      await hop();
      return s;
    },
  ],
  hopProxy: [
    2e6,
    async () => {
      await hop();
      return fetch(httpUrl + "big");
    },
  ],
  form: [
    -1,
    () =>
      onThread(() => {
        const f = new FormData();
        f.set("a", Bun.file(file));
        return new Response(f);
      }),
  ],
  artifact: [
    -1,
    async () => new Response((await onThread(() => Bun.build({ entrypoints: ["lib/plugins/reg.ts"] }))).outputs[0]),
  ],
  shellOut: [3, async () => new Response((await onThread(() => Bun.$`echo ab`.quiet())).blob())],
  blobSlice: [2e6, async () => new Response(await onThread(async () => (await fetch(httpUrl + "big")).blob()))],
};
const s = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  routes: { "/:k": (r, s) => handlers[r.params.k][1](r, s) },
  error: e => new Response(e.name, { status: 500 }),
});
for await (const r of rounds())
  for (const [name, [length]] of Object.entries(handlers)) {
    const response = await fetch(s.url + name, { method: "POST", body: length == 1e6 ? big : "a" });
    const text = await response.text();
    ok(
      response.ok ? length < 0 || text.length == length : /^(ConcurrentAccess|Abort)Error$/.test(text),
      `${name} ${response.status} ${text.slice(0, 100)}`,
    );
  }
s.stop(true);
stopOrigin();
