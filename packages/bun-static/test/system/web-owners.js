// The engine gets some headers or a stream, apart from the request or response that they belong to.
import channels from "node:diagnostics_channel";
import { Readable } from "node:stream";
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

const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: request => Response.json(request.headers) });
for (const response of [new Response("a"), new Response(stream()), await fetch(server.url)]) {
  const readable = Readable.fromWeb(response.body);
  log(response.bodyUsed, response.body.locked, (await readable.toArray()).length);
}
if (crosses) {
  for (const change of [
    request => request.addHeader("b", ["1", "2"]).addHeader("c", 3),
    request => request.headers.push("b", ["1", "2"]),
    request => (request.headers = ["b", ["1", "2"], "c", "3"]),
    request => (request.headers = [...request.headers, "c", "3"]),
  ]) {
    const subscriber = ({ request }) => change(request);
    channels.subscribe("undici:request:create", subscriber);
    const { a, b, c } = await (await fetch(server.url, { headers: { a: "0" } })).json();
    channels.unsubscribe("undici:request:create", subscriber);
    log(a, b, c);
  }
  for (const response of [new Response(stream()), await fetch(server.url)]) {
    const reader = inEngine("x.getReader()", response.body);
    log(response.bodyUsed, Readable.isDisturbed(response.body));
    const read = reader.read();
    log(response.bodyUsed, Readable.isDisturbed(response.body), (await read).done);
  }
}
server.stop(true);
