import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter, addAbortListener, getEventListeners, on, once } from "node:events";
import { Readable, Writable } from "node:stream";
import consumers from "node:stream/consumers";
import { finished, pipeline } from "node:stream/promises";
import web from "node:stream/web";
import { setTimeout as sleep } from "node:timers/promises";
import { deflateRawSync, deflateSync, gzipSync } from "node:zlib";
import { checkpoint, log } from "./common.js";

const describe = error => [error?.name ?? error, error?.code, error?.message];
async function each(...cases) {
  for (const f of cases)
    try {
      log(await f());
    } catch (error) {
      log("throws", describe(error));
    }
}
const of = (...chunks) => new ReadableStream({ start: c => (chunks.forEach(chunk => c.enqueue(chunk)), c.close()) });
const used = async o => (await o.text(), o);
const locked = o => ((o.body ?? o).getReader(), o);

// Signals
const error = new DOMException("text", { name: "AbortError", cause: 1 });
log(
  describe(error),
  `${error}`,
  error instanceof Error,
  error.cause,
  error.stack,
  Object.keys(error),
  DOMException.ABORT_ERR,
);
log(
  describe(new DOMException()),
  describe(AbortSignal.abort().reason),
  AbortSignal.abort().reason instanceof DOMException,
);
for (const sends of [[], [0], [2], [3]]) {
  const [a, b, order] = [new AbortController(), new AbortController(), []];
  const first = AbortSignal.any([a.signal, b.signal]);
  const signals = [a.signal, b.signal, first, AbortSignal.any(new Set([first]))];
  const quiet = AbortSignal.any([b.signal, a.signal]);
  signals.forEach((signal, n) => (signal.onabort = event => order.push([n, event.type, first.aborted, quiet.aborted])));
  if (process.env.ENGINE_AT) for (const n of sends) new Function("/* bun:jsc */")(signals[n]);
  (a.abort(), b.abort("later"));
  log(
    sends.length ? order.sort() : order,
    [...signals, quiet].map(signal => signal.reason === a.signal.reason),
  );
}
const [timeout, emitter] = [AbortSignal.timeout(5), new EventEmitter()];
timeout.addEventListener("abort", event => event.stopImmediatePropagation());
addAbortListener(timeout, () => log("aborted"));
log(getEventListeners(timeout, "abort").length);
checkpoint();
await each(
  () => sleep(1e5, 0, { signal: timeout }),
  () => timeout.throwIfAborted(),
  () => sleep(1, "value", { signal: new AbortController().signal }),
  () => once(emitter, "x", { signal: timeout }),
  async (controller = new AbortController()) =>
    (setImmediate(() => controller.abort()), await once(controller.signal, "abort"))[0].type,
  () => (
    setImmediate(() => ["x", "x", "end"].forEach((name, n) => emitter.emit(name, n))),
    Array.fromAsync(on(emitter, "x", { close: ["end"] }))
  ),
);

// Streams
const storage = new AsyncLocalStorage();
await each(
  () => web.ReadableStream === ReadableStream && [`${of()}`, Object.keys(ReadableStream.prototype)],
  () =>
    Promise.all(
      of("a", Buffer.from("é"))
        .tee()
        .map(stream => stream.text()),
    ),
  async () => (await used(of("a"))).text(),
  () => locked(of()).cancel(),
  () => of(1).text(),
  () => of(1, 2).getReader().readMany(),
  (reader = new ReadableStream().getReader(), read = reader.read()) => (reader.releaseLock(), read),
  () => new ReadableStream({ start: c => (c.close(), c.enqueue(1)) }),
  () =>
    storage
      .run(1, () => new ReadableStream({ pull: c => c.enqueue(storage.getStore()) }, { highWaterMark: 0 }))
      .getReader()
      .read(),
  async (seen = []) => {
    const stream = new ReadableStream(
      { pull: c => c.enqueue(seen.push(c.desiredSize)), cancel: () => seen.push("cancel") },
      new CountQueuingStrategy({ highWaterMark: 3 }),
    );
    await sleep(1);
    for await (const _ of stream) break;
    return [seen, stream.locked];
  },
  () =>
    Array.fromAsync(of("\ud83d", "\ude00a").pipeThrough(new TextEncoderStream()).pipeThrough(new TextDecoderStream())),
  () =>
    of(new Uint8Array([0xc3]), new Uint8Array([0xa9]))
      .pipeThrough(new TextDecoderStream())
      .text(),
  () =>
    of("a")
      .pipeThrough(
        new (class extends TransformStream {})({ transform: (x, c) => c.enqueue(x + x), flush: c => c.enqueue("!") }),
      )
      .text(),
  () => of(1).pipeTo(new WritableStream({ write: () => Promise.reject(new RangeError("full")) })),
  () =>
    new ReadableStream().pipeTo(new WritableStream({ abort: reason => log(reason) }), {
      signal: AbortSignal.abort("why"),
    }),
  () => consumers.text(Readable.fromWeb(of(Buffer.from("a"), Buffer.from("b")))),
  () => consumers.buffer(Readable.toWeb(Readable.from([Buffer.from("a")], { objectMode: false }))),
  () => consumers.buffer(Readable.from(["a", "b"])),
  () => pipeline(of("a"), new TransformStream(), Writable.fromWeb(new WritableStream({ write: x => log(x) }))),
  (stream = of(1)) =>
    Promise.all([
      finished(stream),
      stream.pipeTo(Writable.toWeb(new Writable({ objectMode: true, write: (x, _, done) => done() }))),
    ]),
);

const packed = { "gzip": gzipSync, "deflate": deflateSync, "deflate-raw": deflateRawSync };
for (const [format, pack] of Object.entries(packed)) {
  const bytes = pack("abc".repeat(1e5));
  const unpack = chunks => async () =>
    (
      await of(...chunks)
        .pipeThrough(new DecompressionStream(format))
        .text()
    ).length;
  await each(
    ...[
      [bytes.subarray(0, 1), bytes.subarray(1)],
      [bytes.subarray(0, 40)],
      [],
      [Buffer.alloc(9, 255)],
      [bytes, Buffer.alloc(3)],
    ].map(unpack),
  );
}

// Headers and bodies
const headers = new Headers([
  ["X-b", 1],
  ["set-cookie", "a"],
  ["Cookie", "a"],
  ["cookie", "b"],
  ["Set-Cookie", "b"],
  ["z", " é "],
  ["x-B", 3],
]);
const facts = (o, all = {}) => {
  for (const key in o) if (typeof o[key] !== "function") all[key] = o[key];
  return Object.entries(all).sort();
};
const TYPES = [
  "",
  "A/b",
  "text/plain",
  "text/html",
  "text/css",
  "text/csv",
  "text/javascript",
  "application/javascript",
  "application/json",
  "é",
];
await each(
  () => [
    headers,
    [...headers],
    [...new Headers(headers).values()],
    headers.count,
    headers.getSetCookie(),
    headers.get("SET-COOKIE"),
  ],
  (seen = []) => (
    headers.forEach((_, key) => (seen.push(key), headers.delete("x-b"))),
    [seen, headers.has("X-B"), headers.get("y")]
  ),
  () => [new Headers(new Map([["a", 1]])), new Headers(Object.create({ a: 1 })), headers.keys().toArray()],
  ...[{ "a b": 1 }, { ACCEPT: "1\n2" }, { Aa: "日" }].map(init => () => new Headers(init)),
  () => [
    {} instanceof FormData,
    {} instanceof File,
    new Blob() instanceof File,
    {} instanceof Request,
    headers instanceof Headers,
  ],
  () => Promise.all([[null], [undefined], [,], ["a", null]].map(list => new Blob(list).text())),
  () => TYPES.map(type => [new Blob(["a"], { type }).type, new Response(new Blob(["a"], { type })).headers]),
  async (blob = new Blob(["é", new Uint8Array([97]), new Blob(["b"])], { type: "a/b" })) => [
    blob.size,
    blob.slice(1).type,
    await blob.slice(-2, 9, "C/d").text(),
    await blob.stream().text(),
  ],
  () =>
    [
      new Response(),
      new Response("", { status: 404, statusText: "No", headers }),
      Response.json({}),
      new Response(of(), Response.json(1, { status: 201 })),
    ].map(o => facts(o)),
  () =>
    facts(
      new Request(new Request("http://a#b", { method: "patch", body: "x", headers, cache: "reload" }), {
        redirect: "manual",
      }),
    ),
  () =>
    Promise.all(
      [null, "", "a", new Uint8Array(1), of("a"), new Blob(["a"])].map(
        async body => (await new Response(body).blob()).type,
      ),
    ),
  () =>
    Promise.all([
      new Response(1).text(),
      new Response("\ufeff[1]").json(),
      new Response(of("a")).bytes(),
      new Response("é").body.text(),
    ]),
  () => new Response("").json(),
  async () => (await used(new Response("a"))).text(),
  async () => (await used(new Response(of("a")))).clone(),
  async () => [(await used(new Response("a"))).body.locked, (await used(new Response())).bodyUsed],
  () => locked(new Response("a")).text(),
  (response = new Response(of("a"))) => Promise.all([response.clone().text(), response.text()]),
);

if (process.env.ENGINE_AT) {
  const inEngine = (code, x) => new Function("x", `/* bun:jsc */ return ${code}`)(x);
  const bytes = () => new ReadableStream({ type: "bytes", start: c => (c.enqueue(new Uint8Array([97])), c.close()) });
  await each(
    () => (
      inEngine("x.set('a', 1)", headers),
      headers.append("a", 2),
      [headers.get("a"), new Headers(headers), inEngine("x", headers) === headers]
    ),
    async (response = new Response("a"), { headers } = response) => [
      await inEngine("(x.headers.set('b', 1), x.text())", response),
      response.bodyUsed,
      headers.get("b"),
      response.headers === headers,
    ],
    (response = new Response(of("a"), { headers: { a: 1 } })) => (
      inEngine("x", response),
      Promise.all([response.headers, response.clone().text(), response.text()])
    ),
    () => inEngine("x instanceof DOMException && x.code", error),
    async () =>
      (await new Response("a=1", { headers: { "content-type": "application/x-www-form-urlencoded" } }).formData()).get(
        "a",
      ),
    () =>
      of(Buffer.from("abc"))
        .pipeThrough(new CompressionStream("gzip"))
        .pipeThrough(new DecompressionStream("gzip"))
        .pipeThrough(new TextDecoderStream())
        .text(),
    async () => [
      bytes() instanceof ReadableStream,
      await new Response(bytes()).text(),
      await ReadableStream.prototype.text.call(bytes()),
    ],
    async () => [
      new File([new Blob(["a"])], "n") instanceof Blob,
      await new Blob([new File(["a"], "n")]).text(),
      Response.redirect("http://a/").status,
    ],
    () => new (class extends Response {})(bytes()).text(),
    () => new Response("", { status: 1 }),
    (response = Response.error()) => [
      response.constructor === Response,
      Object.getPrototypeOf(response) === Response.prototype,
      response instanceof Request,
    ],
    (response = new Response()) => inEngine("x.self === x", Object.assign(response, { self: response })),
    (error = new DOMException()) => inEngine("x.self === x", Object.assign(error, { self: error })),
    () => new Request("a"),
    () => new Headers([[1]]),
    () => new Headers().get(),
    () => new Response(locked(of())),
    () => ReadableStream.from(1),
  );
}
