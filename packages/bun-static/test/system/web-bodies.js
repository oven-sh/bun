import { checkpoint } from "./common.js";
import { bytesOf, outcomes, streamOf } from "./peers/outcomes.js";

const headers = new Headers([
  ["B", " 1 "],
  ["a", "2"],
  ["b", "3"],
  ["Set-Cookie", "x=1"],
  ["set-cookie", "y=2"],
  ["Cookie", "p"],
  ["cookie", "q"],
]);
const early = new Response("early", { status: 201, statusText: "Made", headers });
const form = new FormData();
form.append("text", "a\nb");
form.append("file", new File(["content"], 'na"me.txt', { type: "text/plain" }));
form.append("blob", new Blob([new Uint8Array([1, 2])]), "given");
await Bun.write("data.json", '{"file":true}');
// The first tick of all comes earlier than later ones, which would show in the chunks of a generator.
await new Promise(process.nextTick);
checkpoint();

await outcomes({
  headers: () => [headers, headers.getSetCookie(), headers.toJSON(), headers.count, [...headers.keys()]],
  "changed while read"() {
    const copy = new Headers(headers);
    return Array.from(copy.keys(), key => (copy.delete("cookie"), copy.set("z", "1"), key));
  },
  "bad name": () => headers.set("a b", "1"),
  "bad value": () => headers.append("a", "1\n2"),
  "wide value": () => new Headers({ a: "\u0100" }),
  response: () => [early.status, early.statusText, early.ok, early.type, early.url, early.redirected, early.headers],
  copies: () => Promise.all([early.clone().text(), new Response(early.body, early).text()]),
  used: () => early.text(),
  "clone of used": () => early.clone(),
  statics: () =>
    [Response.json(1, 202), Response.redirect("http://a/b", 301), Response.error()].map(r => [
      r.status,
      r.type,
      r.headers,
    ]),
  request() {
    const first = new Request("http://a/b/../c?d", { method: "put", body: "x", headers, redirect: "manual" });
    const all = [first, first.clone(), new Request(first, { method: "POST", cache: "no-store" })];
    return all.map(r => [r.url, r.method, r.redirect, r.cache, r.mode, r.credentials, r.headers, r.signal.aborted]);
  },
  signal() {
    const controller = new AbortController();
    const { signal } = new Request(new Request("http://a/", { signal: controller.signal }));
    return (controller.abort("why"), [signal.aborted, signal.reason]);
  },
  subclasses() {
    class Reply extends Response {
      own = 1;
    }
    class Fields extends Headers {}
    const reply = new Reply("x", { headers: new Fields({ a: "1" }) });
    return [reply instanceof Reply, reply instanceof Response, reply.own, reply.headers, early instanceof Reply];
  },
  blobs() {
    const blob = new Blob(["é", new Uint16Array([1]), new Blob(["inner"]), 5], { type: "A/B" });
    return Promise.all([
      blob,
      blob.slice(-3),
      blob.slice(1, 3, "c/d"),
      blob.slice(4).slice(1, -1).text(),
      blob.bytes(),
    ]);
  },
  files: () => [
    new File([], "a", { lastModified: 5 }).lastModified,
    Bun.file("data.json").type,
    Bun.file("data.json").size,
  ],
  "slice of a file": () => Bun.file("data.json").slice(2, 6).text(),
  "missing file": () => Bun.file("/missing/file").text(),
  form: () => [form, form.getAll("text"), form.has("none"), form.length],
  "form and back": () => new Response(form).formData(),
  "query and back": () => new Response(new URLSearchParams("a=1&b=%C3%A9+x")).formData(),
  "no form": () => new Response("a").formData(),
});

const bodies = {
  none: () => null,
  empty: () => "",
  text: () => '\ufeff{"é":1}',
  bytes: () => bytesOf("[1, 2]").subarray(1, 2),
  buffer: () => bytesOf("null").buffer,
  blob: () => new Blob(["1"], { type: "a/b" }),
  file: () => Bun.file("data.json"),
  stream: () => streamOf(bytesOf("["), "1", bytesOf("]")),
  failing: () => new ReadableStream({ pull: c => c.error(new RangeError("failed")) }),
  direct: () => new ReadableStream({ type: "direct", pull: c => (c.write("1"), c.write(bytesOf("2")), c.close()) }),
  async *generator() {
    yield "1";
    yield bytesOf("2");
  },
};
const reads = {
  text: owner => owner.text(),
  json: owner => owner.json(),
  bytes: owner => owner.bytes(),
  buffer: owner => owner.arrayBuffer(),
  blob: owner => owner.blob(),
  chunks: owner => Array.fromAsync(owner.body ?? []),
  stream: owner => owner.body?.text(),
  clones: owner => Promise.all([owner.clone().text(), owner.text()]),
  touched: owner => (owner.body, owner.text()),
};
const cases = {};
for (const make of [body => new Response(body), body => new Request("http://a/", { method: "POST", body })])
  for (const [name, body] of Object.entries(bodies))
    for (const [how, read] of Object.entries(reads)) {
      const owner = make(body());
      cases[`${owner.constructor.name} ${name} ${how}`] = async () => [
        await read(owner),
        owner.bodyUsed,
        owner.body?.locked,
        owner.headers,
      ];
    }
checkpoint();
await outcomes(cases);
await outcomes({
  "many headers"() {
    const [headers, seen] = [new Headers(), []];
    for (let n = 0; n < 2000; n++) {
      headers[n % 3 ? "set" : "append"](`x-${(n * 7) % 101}`, n);
      if (n % 41 === 0) headers.delete(`x-${n % 101}`);
      seen.push(headers.get(`x-${(n * 13) % 103}`));
    }
    return [seen.join(), JSON.stringify(headers)];
  },
  async "shared bytes"() {
    const zlib = require("node:zlib");
    const [bytes, options] = [Buffer.from(new SharedArrayBuffer(3000)), { chunkSize: 64, level: 0 }];
    const results = [];
    for (const text of ["ab", "cde"]) {
      const stream = zlib.createDeflate(options).end(bytes.fill(text));
      for (const packed of [zlib.deflateSync(bytes, options), Buffer.concat(await stream.toArray())]) {
        const shared = Buffer.from(new SharedArrayBuffer(packed.length)).fill(packed);
        results.push(zlib.inflateSync(shared, options).equals(bytes));
      }
      results.push(bytes.equals(Bun.gunzipSync(Bun.gzipSync(bytes))), bytes.equals(await new Blob([bytes]).bytes()));
    }
    return results;
  },
  "data URL": async (response = fetch("data:text/html;base64,aGk=")) => (await response).blob(),
  "file URL": async () => (await fetch(`file://${process.cwd()}/data.json`)).json(),
});
