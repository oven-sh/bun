// Headers, Blob, Request and Response.

import { Readable } from "node:stream";
import {
  bytes,
  call,
  chance,
  cut,
  int,
  isTame,
  junk,
  log,
  main,
  odd,
  one,
  pick,
  pieces,
  rarely,
  some,
  steps,
  text,
  throughEngine,
  times,
  view,
  wait,
} from "./kit.js";

const name = () =>
  odd(
    pick(
      "a",
      "A",
      "X-b",
      "Content-Type",
      "content-type",
      "set-cookie",
      "Set-Cookie",
      "cookie",
      "content-length",
      "__proto__",
      "1",
      "Accept",
    ),
    "",
    "a b",
    "é",
    "a:",
    5,
    null,
  );
const type = () =>
  pick(
    "text/plain",
    "text/html",
    "application/json",
    "Text/X; a=B",
    "image/png",
    "application/json; charset=utf-8",
    "text/plain;charset=latin1",
    "application/javascript",
    "application/octet-stream",
    "",
  );
const value = () =>
  odd(
    pick("1", "x, y", " pad\t", "", "é", "\r\nz\n", type(), type(), 7),
    "a\nb",
    "あ",
    "\0",
    undefined,
    null,
    ["p", "q"],
    "\x7f\x01",
    "\v x\f",
  );
async function drain(stream) {
  const list = [];
  for await (const x of stream) list.push(x);
  return [[...new Set(list.map(x => x?.constructor.name))], Buffer.concat(list.map(x => Buffer.from(x)))];
}
main(async () => {
  const [lists, blobs, messages, cursors] = [[new Headers()], [], [], []];
  function fields() {
    const pairs = times(int(4), () => odd([name(), value()], [name()], "ab"));
    return odd(
      pick(pairs, Object.fromEntries(pairs.filter(Array.isArray)), pick(...lists)),
      new Map([[name(), value()]]),
      pairs.values(),
      null,
    );
  }
  const content = () =>
    pick(
      text(),
      '{"a":[1]}',
      '\ufeff"x"',
      Buffer.from("\ufeff[1]"),
      Buffer.from("\ufeff12", "utf16le"),
      view(),
      new Uint8Array(bytes()).buffer,
    );
  function stream(
    list = pick(
      pieces(bytes()),
      pieces(Buffer.from('\ufeff["あ😀"]')),
      times(int(3), () => junk(content())),
    ),
    fails = chance(0.1),
  ) {
    log(">chunks", list, fails);
    return new ReadableStream({
      pull: c => (list.length ? c.enqueue(list.shift()) : fails ? c.error("broken") : c.close()),
    });
  }
  const body = () =>
    one([
      content,
      content,
      stream,
      () => pick(...blobs),
      () => pick(null, "", 5, new URLSearchParams("a=é b")),
      () => pick(...messages)?.body,
      () => odd("", {}, [1, 2], Readable.from(["a", "é"])),
    ]);
  const status = () =>
    some({
      status: odd(pick(200, 204, 304, 404, 599, 101, 205), 99, 600, "201", 200.5),
      statusText: odd(pick("OK", "", "é"), "あ", "a\nb"),
      headers: fields(),
    });
  const init = () => ({
    ...some({
      method: odd(pick("POST", "get", "PUT", "patch", "HEAD"), "Post", "QUERY", "nope"),
      headers: fields(),
      redirect: pick("manual", "error"),
      cache: "no-store",
      mode: "no-cors",
      signal: pick(null, AbortSignal.abort(1)),
    }),
    ...some(
      {
        credentials: "omit",
        keepalive: true,
        referrer: "http://r/",
        integrity: "x",
        referrerPolicy: "origin",
        duplex: "half",
      },
      0.08,
    ),
    ...(chance(0.6) && { body: body() }),
  });
  const on =
    (list, label, f, args = () => []) =>
    () =>
      list.length && wait(label, (k, ...a) => f(list[k], ...a), int(list.length), ...args());
  const consume =
    list =>
    (key = pick("text", "text", "json", "bytes", "arrayBuffer")) =>
      on(list, key, x => x[key]())();
  const keep = b => (blobs.push(b), [b.size, b.type]);
  const HEADERS = [
    () => call("Headers", x => lists.push(new Headers(x)), fields()),
    on(
      lists,
      "append",
      (h, n, v) => h.append(n, v),
      () => [name(), value()],
    ),
    on(
      lists,
      "append",
      (h, n, v) => h.append(n, v),
      () => [name(), value()],
    ),
    on(
      lists,
      "set",
      (h, n, v) => h.set(n, v),
      () => [name(), value()],
    ),
    on(
      lists,
      "delete",
      (h, n) => h.delete(n),
      () => [name()],
    ),
    on(
      lists,
      "get",
      (h, n) => [h.get(n), h.has(n)],
      () => [name()],
    ),
    on(lists, "list", h => [[...h], h.getSetCookie(), h.count, h.toJSON(), JSON.stringify(h)]),
    on(
      lists,
      "cursor",
      (h, key) => cursors.push(h[key]()),
      () => [pick("keys", "values", "entries")],
    ),
    on(cursors, "next", i => i.next()),
    on(
      lists,
      "forEach",
      (h, n) => h.forEach((v, k) => (log("each", k, v), h.delete(n))),
      () => [name()],
    ),
  ];
  const BODIES = [
    () =>
      call(
        "Blob",
        (...a) => keep(new Blob(...a)),
        ...cut(
          1,
          times(int(4), () => junk(pick(content(), pick(...blobs) ?? ""))),
          some({ type: rarely(type(), "é") }, 0.8),
        ),
      ),
    on(
      blobs,
      "slice",
      (b, ...a) => keep(b.slice(...a)),
      () => cut(0, int(12) - 4, int(30) - 8, type()),
    ),
    consume(blobs),
    on(blobs, "blob.stream", b => drain(b.stream())),
    () =>
      call(
        "Response",
        (...a) => messages.push(new Response(...a)),
        body(),
        ...cut(0, odd(status(), pick(...messages))),
      ),
    () =>
      call(
        "Response.json",
        (...a) => messages.push(Response.json(...a)),
        odd(pick({ a: text(4) }, "", null, 0), undefined, 1n),
        ...cut(0, odd(status(), 404)),
      ),
    () =>
      call(
        "Request",
        (...a) => messages.push(new Request(...a)),
        odd(
          pick(
            "http://a/é?x#y",
            "https://u:p@A:443",
            new URL("http://b/"),
            messages.findLast(m => m.method) ?? "http://c",
          ),
          "/a",
          { url: "http://d/" },
        ),
        ...cut(
          0,
          rarely(
            init(),
            messages.find(m => m.method),
          ),
        ),
      ),
    consume(messages),
    consume(messages),
    on(messages, "blob", async m => keep(await m.blob())),
    on(messages, "clone", m => messages.push(m.clone())),
    on(messages, "headers", m => (lists.push(m.headers), [...m.headers])),
    on(messages, "facts", m => [
      m.bodyUsed,
      m.status,
      m.statusText,
      m.ok,
      m.type,
      m.url,
      m.method,
      m.redirect,
      m.cache,
      m.mode,
      m.credentials,
      m.keepalive,
      m.referrer,
      m.integrity,
      m.referrerPolicy,
      m.signal?.aborted,
    ]),
    on(messages, "body", m => [m.body, m.body?.locked, m.body === m.body, m.bodyUsed]),
    on(messages, "drain", m => m.body && drain(m.body)),
    on(
      messages,
      "reader",
      async (m, how) => {
        const r = m.body?.getReader();
        if (how & 1) await r?.read();
        if (how & 2) r?.releaseLock();
        return m.bodyUsed;
      },
      () => [int(4)],
    ),
    ...(isTame
      ? []
      : [
          on(messages, "cross", m => throughEngine(m) === m),
          on(messages, "cross body", m => throughEngine(m.body) === m.body),
        ]),
    on(messages, "cancel", m => void m.body?.cancel().catch(error => log("cancel", error))),
    (key = pick("readableStreamToText", "readableStreamToBytes", "readableStreamToArray")) =>
      chance(0.3) && wait(key, () => Bun[key](stream())),
    () =>
      chance(0.3) &&
      wait(
        "TextDecoderStream",
        (...a) => drain(stream().pipeThrough(new TextDecoderStream(...a))),
        ...cut(0, odd("utf-8", "utf-16le", "latin1", "nope"), some({ fatal: true, ignoreBOM: true })),
      ),
    () =>
      chance(0.2) &&
      wait("TextEncoderStream", () => drain(stream(pieces(text())).pipeThrough(new TextEncoderStream()))),
  ];
  const share = pick(0.1, 0.1, 0.9);
  for (const _ of steps(14)) await one(chance(share) ? HEADERS : BODIES);
});
