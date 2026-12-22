// The engine gets some headers, and later the request or response that they belong to.
import { log } from "./common.js";

const inEngine = (text, ...args) => new Function("x", `return ${text} /* bun:jsc */`)(...args);
const stream = () => new ReadableStream({ start: it => (it.enqueue(Buffer.from("a")), it.close()) });
const bodies = [
  () => null,
  () => "a",
  () => new Blob(["a"], { type: "a/b" }),
  () => new URLSearchParams("a=b"),
  stream,
];
const owners = [
  (body, headers) => new Response(body, { headers }),
  (body, headers) => new Request("http://localhost/", { method: "POST", body, headers }),
];
const changes = [
  () => {},
  headers => headers.set("content-type", "c/d"),
  headers => headers.delete("content-type"),
  headers => headers.append("set-cookie", "a=1"),
  headers => (headers[Symbol.iterator] = function* () {}),
];
const crosses = !!process.env.ENGINE_AT;
for (const make of owners)
  for (const body of bodies)
    for (const change of changes)
      for (const isUsed of [false, true]) {
        const owner = make(body(), isUsed ? undefined : { a: "1", b: "2" });
        const { headers } = owner;
        if (crosses) inEngine("x.has('a')", headers);
        change(headers);
        if (isUsed) await owner.text();
        if (crosses) inEngine("x.bodyUsed", owner);
        (headers.set("c", "3"), headers.delete("b"));
        crosses ? inEngine("x.headers.set('d', '4')", owner) : headers.set("d", "4");
        const seen = crosses ? inEngine("JSON.stringify(x.headers)", owner) : JSON.stringify(headers);
        log(owner.headers === headers, headers, seen, isUsed || [owner.clone().headers, await owner.text()]);
      }
