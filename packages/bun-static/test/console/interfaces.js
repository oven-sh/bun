import { inspect } from "node:util";
import { checkpoint } from "../system/common.js";

const form = new FormData();
form.append("a", "b");
form.append("file", new File(["x"], "name.txt", { lastModified: 5 }));
const used = new Response("a");
await used.text();
const values = [
  new Headers(),
  new Headers({ a: "b", "content-type": "c", "set-cookie": "a=b" }),
  form,
  new Blob([]),
  new Blob(["abc"], { type: "text/plain" }),
  ...[511, 512, 1000, 1125, 1375, 300000].map(size => new Blob([new Uint8Array(size)])),
  Bun.file("absent.json"),
  new Response(),
  new Response("é".repeat(40000), { status: 404, statusText: "Gone" }),
  Response.json({ a: 1 }),
  new Response(new Blob(["a"], { type: "a/b" })),
  new Response(new ReadableStream()),
  used,
  new Request("http://a/"),
  new Request("http://a/", { method: "POST", body: "abc", headers: { a: "b" } }),
  new AbortController(),
  AbortSignal.abort("why"),
  new DOMException("a", "AbortError"),
  new (class Target extends EventTarget {
    x = 1;
  })(),
  new TextDecoder(),
  new TextEncoder(),
];
checkpoint();
for (const value of values) {
  console.log(value, { list: [value] });
  console.log(Bun.inspect(value, { compact: true }), inspect(value));
}
console.log(new URLSearchParams("a=b&a=c&d=e"));
