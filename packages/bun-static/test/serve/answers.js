// What a handler can return, for GET and HEAD.
import { ask, checkpoint, describe, head, open, pattern, serve, show } from "./common.js";

const later = value => new Promise(resolve => setTimeout(resolve, 1, value));
const fail = () => {
  throw new RangeError("failed");
};
const answers = {
  text: () => new Response("plain"),
  latin1: () => new Response("café"),
  wide: () => new Response("日本\ud800"),
  empty: () => new Response(""),
  none: () => new Response(null),
  bytes: () => new Response(new Uint8Array([1, 2, 3])),
  number: () => new Response(42),
  converted: () => new Response({ toString: () => "café" }),
  sniffed: () => new Response(Buffer.from("GIF89a....")),
  json: () => Response.json({ a: 1 }, { status: 201, statusText: "Other" }),
  blob: () => new Response(new Blob(["<p>"], { type: "text/html" })),
  untyped: () => new Response(new Blob(["x"])),
  named: () => new Response(new File(["x"], "a.zip", { type: "application/zip" })),
  search: () => new Response(new URLSearchParams("a=b")),
  redirect: () => Response.redirect("/other", 307),
  fields: () =>
    new Response("x", {
      headers: [
        ["X-B", "é"],
        ["etag", "1"],
        ["set-cookie", "a=1"],
        ["Set-Cookie", "b=2"],
        ["x-b", "2"],
        ["date", "now"],
        ["x-none", ""],
      ],
    }),
  length: () => new Response("abc", { headers: { "content-length": "9", "transfer-encoding": "gzip" } }),
  claimed: () => new Response(null, { headers: { "content-length": "9" } }),
  coded: () => new Response(null, { headers: { "transfer-encoding": "chunked" } }),
  large: () => new Response(pattern(9e6)),
  largeText: () => new Response(pattern(9e6).toString()),
  largeWide: () => new Response("語".repeat(3e6)),
  resolved: async () => new Response("soon"),
  pending: () => later(new Response("later")),
  missing: () => undefined,
  wrong: () => later("text"),
  thrown: fail,
  returned: () => new TypeError("returned"),
  rejected: async () => fail(),
  rejectedLater: () => later().then(fail),
  unsendable: () => Response.error(),
  async used() {
    const response = new Response("x");
    return (await response.text(), response);
  },
};
for (const status of [101, 204, 205, 304, 418, 599])
  answers[status] = () => new Response(null, { status, headers: { "content-length": "4" } });
const fetch = request => answers[request.url.split(/[/?]/)[3]]();

using server = serve({ fetch });
for (const name in answers) {
  if (name === "blob") checkpoint();
  for (const method of ["GET", "HEAD"]) await ask(server, `${method} /${name}`);
}

const recoveries = [
  error => new Response(describe(error), { status: 503 }),
  async error => new Response(describe(error)),
  error => later(new Response(describe(error))),
  () => later(),
  () => {},
  fail,
  async () => fail(),
];
for (const error of recoveries) {
  server.reload({ error });
  for (const name of ["thrown", "returned", "rejected", "rejectedLater", "unsendable", "used"])
    await ask(server, `GET /${name}`);
}

using developed = serve({ fetch, development: true });
await ask(developed, "GET /missing");
await ask(developed, "GET /missing", "Sec-Fetch-Dest: document");
await ask(developed, "HEAD /thrown");
const page = await open(developed, head("GET /thrown", "Connection: close")).closed;
show(page.split("\r\n", 2), /"message":"GET[^"]*"/.exec(page), page.includes('"name":"RangeError","message":"failed"'));
for (const target of ["/thrown?<a>", "/rejectedLater?<a>"])
  show(/"message":"GET[^"]*"/.exec(await open(developed, head(`GET ${target}`, "Connection: close")).closed));
