import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync } from "node:fs";
import { Readable } from "node:stream";
import { checkpoint } from "./common.js";

for (const name of Object.keys(process.env)) if (/_proxy$/i.test(name)) process.env[name] = "";
const peer = spawn(process.env.PLAIN_BUN, [`${process.env.PEERS}/web.js`], { stdio: ["pipe", "pipe", "inherit"] });
const { ports, ca } = JSON.parse(await once(peer.stdout, "data"));
const [plain, other, secure, secureProxy] = ports.map((port, n) => `${n < 2 ? "http" : "https"}://127.0.0.1:${port}`);
const log = (...values) =>
  console.log(
    ports
      .reduce((text, port, n) => text.replace(RegExp(`(?<!\\d)${port}(?!\\d)`, "g"), `P${n}`), JSON.stringify(values))
      .replace(/raw\?[^"\\]*/g, "raw"),
  );
const describe = error => [
  error.name ?? error,
  error.code,
  error.message,
  error.status,
  error.syscall,
  error.path,
  error.cause?.code,
];
async function show(input, init, send = fetch) {
  try {
    const response = await send(input, init);
    const [{ status, statusText, url, redirected }, text] = [response, await response.text()];
    const headers = text[0] === "[" || [...response.headers];
    log(
      status,
      statusText,
      url,
      redirected,
      headers,
      !response.body,
      text.length > 999 ? [text.length, text.slice(-9)] : text,
    );
  } catch (error) {
    log(describe(error));
  }
}
const raw = (...pieces) => `${plain}/raw?${encodeURIComponent(JSON.stringify(pieces))}`;
const head = (status, ...lines) => [`HTTP/1.1 ${status} Text`, ...lines, "", ""].join("\r\n");
const redirect = (status, to) => raw(head(status, `Location: ${to}`, "Content-Length: 0"));
const [CHUNKED, method] = [head(200, "Transfer-Encoding: chunked"), "POST"];

// Requests
await show(`${plain}/a b?#x`, {
  headers: { "x-Zed": "é", "content-type": "a/b", "Aa": 1, "ACCEPT": "x", "content-length": "9" },
});
for (const body of [
  "é\ud800",
  "",
  undefined,
  new Uint16Array([97]),
  new URLSearchParams("a=b c"),
  new Blob(["b"], { type: "a/b" }),
  "x".repeat(4e6),
])
  await show(new URL(plain), { method, body });
await show(plain, { method: "put", body: ReadableStream.from(["a", "", Buffer.from("bc")]) });
await show(plain, { method, body: Readable.from(["a", "b"]) });
await show(plain, { method: "HEAD" });
await show(plain.replace("//", "//u%20:p@"), { method: "DELETE", decompress: false });
const request = new Request(plain, { method, body: "of a request", headers: { a: "1" } });
(await show(request), log(request.bodyUsed));
for (const compress of [true, "deflate", "br", { encoding: "br", level: 0 }, { encoding: "zstd", level: 2 }])
  for (const size of [0, 100, 1e6]) await show(plain, { method, body: "x".repeat(size), compress });
await show(plain, { keepalive: false });
await show(plain, { headers: { connection: "close" } });
await show("http://name/", { unix: "web.sock" });
checkpoint();
await show(`${plain}/fresh`);
await show(`${plain}/fresh`, { method });

// Responses
await show(raw(...(CHUNKED + "1;a=b\r\na\r\n0A\r\n0123456789\r\n0\r\nTrailer: 1\r\n\r\n").match(/.{1,3}/gs)));
await show(
  raw(head(103, "Link: a") + head(404, "Set-Cookie: a", "set-cookie: b", "A:  1 ", "a:\xe9", "Content-Length: 1"), "x"),
);
for (const status of [204, 205, 304, 302, 999]) await show(raw(head(status, "Content-Length: 0")));
await show(plain);
for (const text of [
  "HTTP/1.0 200\nA: b\n\nuntil the end",
  "",
  "not a response at all\r\n\r\n",
  head(101),
  head(200, "Content-Length: 5") + "abc",
  head(200, "Content-Length: 1", "Content-Length: 2") + "ab",
  head(200, "Content-Length: +1") + "a",
  head(200, "Content-Length : 1") + "a",
  head(200, "A: 1", " folded"),
  head(200, "Transfer-Encoding: chunked, gzip"),
  head(200, "Content-Length: 1", "Transfer-Encoding: chunked") + "2\r\nab\r\n0\r\n\r\n",
  head(200, "Content-Encoding: gzip, br") + "left as it is",
  ...["1\r\na\r\n", "x\r\n", "1\r\nab\r\n0\r\n\r\n", "1\na\n0\n\n", "1\r\na\r\n0\r\n"].map(rest => CHUNKED + rest),
])
  await show(raw(text, null), { keepalive: false });
for (const name of ["gzip", "deflate", "raw", "br", "zstd", "identity"])
  for (const path of ["coded", "cut"]) await show(`${plain}/${path}?${name}`, { keepalive: false });
const unread = await fetch(`${plain}/coded?identity`);
const copy = unread.clone();
await show(raw(...head(204)), { keepalive: false });
log((await unread.bytes()).length, (await copy.text()).length);

// Redirects
const headers = { "authorization": "a", "cookie": "c", "content-type": "t", "x": "y" };
for (const status of [301, 303, 307])
  for (const to of ["/b#c", other]) await show(redirect(status, to), { method, body: "b", headers });
for (const init of [{ redirect: "manual" }, { redirect: "error" }, { maxRedirects: 0 }, { maxRedirects: 1 }])
  await show(redirect(302, "/"), { ...init, keepalive: false });
for (const to of ["http://[", "file:///a", "#"]) await show(redirect(302, to), { keepalive: false });
await show(redirect(307, "/"), { method, body: ReadableStream.from(["a"]), keepalive: false });

// Endings
await show("http://127.0.0.1:1/a");
await show("http://name/", { unix: "missing.sock" });
await show(plain, { signal: AbortSignal.abort() });
await show(raw(), { signal: AbortSignal.timeout(20), keepalive: false });
await show(plain, { headers: { a: "1\r\nb: 2" } });
await show(plain, { method, keepalive: false, body: new ReadableStream({ pull: c => c.error(new RangeError("no")) }) });
for (const aborts of [true, false]) {
  const controller = new AbortController();
  const reader = (
    await fetch(raw(CHUNKED + "1\r\na\r\n"), { signal: controller.signal, keepalive: false })
  ).body.getReader();
  log(await reader.read());
  const next = reader.read().catch(describe);
  checkpoint();
  aborts ? controller.abort() : reader.cancel();
  (log(await next), await show(`${plain}/closed`));
}

// TLS, sessions and proxies
for (const tls of [
  undefined,
  { ca },
  { ca },
  { rejectUnauthorized: false },
  undefined,
  { ca, serverName: "other.test" },
])
  await show(secure, { tls });
await show(plain.replace("http", "https"));
await show(redirect(302, secure), { tls: { ca }, headers });
const session = new Bun.FetchSession({ tls: { ca } });
for (const init of [{}, {}, { tls: {} }]) await show(secure, init, session.fetch);
(session.close(), await show(secure, { session }));
{
  const before = readdirSync("/proc/self/fd").length;
  for (let n = 0; n < 60; n++) await (await fetch(plain, { session: new Bun.FetchSession() })).text();
  while (readdirSync("/proc/self/fd").length > before + 30) (Bun.gc(true), await new Promise(setImmediate));
}
for (const proxy of [
  other,
  other,
  other.replace("//", "//u:p@"),
  { url: other, headers: { "X-Refuse": 1 } },
  secureProxy,
])
  await show(secure, { proxy, tls: { ca } });
{
  // The TLS to the proxy breaks under a tunnel that is used again.
  const net = await import("node:net");
  let breaks = false;
  const relay = net.createServer(socket => {
    const onward = net.connect(ports[3], "127.0.0.1");
    for (const side of [socket, onward]) side.on("error", () => {}).unref();
    onward.on("data", bytes => (socket.write(breaks ? bytes.fill(0, 5) : bytes), (breaks = false)));
    socket.pipe(onward);
  });
  await new Promise(resolve => relay.listen(0, "127.0.0.1", resolve).unref());
  for (breaks of [false, true]) await show(secure, { proxy: `https://127.0.0.1:${relay.address().port}`, tls: { ca } });
}
await show(secure, { proxy: other });
await show(secure.replace("127.0.0.1", "other.test"), { proxy: other, tls: { ca } });
await show("http://name/a", { proxy: other.replace("//", "//u:p@"), keepalive: false });
process.env.HTTP_PROXY = other;
for (const list of [
  "",
  "*",
  "a, 127.0.0.1",
  "127.0.0.1:1",
  "127.0.0.0/8",
  "10.0.0.0/8",
  "0.1",
  ".LOCALHOST",
  "host",
  "[::ffff:127.0.0.1]",
  "::ffff:127.0.0.0/104",
]) {
  process.env.NO_PROXY = list;
  for (const url of [plain, plain.replace("127.0.0.1", "localhost")])
    log(list, (await (await fetch(url)).text()).includes("Proxy-"));
}
process.env.HTTP_PROXY = "";
log((await Promise.all(Array.from({ length: 300 }, async () => (await fetch(plain)).json()))).length);

// An upload without an end waits for the server, and lets timers run.
const endless = size =>
  new Readable({
    read() {
      this.push(Buffer.alloc(size, 97));
    },
  });
for (const body of [endless(1), endless(1e5), new ReadableStream({ pull: c => c.enqueue("a") })])
  await show(plain, { method, body, signal: AbortSignal.timeout(30) });

const checks = [
  (name, { subject, fingerprint256, issuerCertificate }) => log(name, subject, fingerprint256, issuerCertificate),
  () => new Error("refused"),
  () => {
    throw new RangeError("thrown");
  },
  () => false,
];
for (const checkServerIdentity of checks) {
  const tls = { ca, checkServerIdentity, serverName: "other" };
  const checked = new Bun.FetchSession({ tls });
  for (const send of [checked.fetch, checked.fetch]) await show(secure, {}, send);
  for (const url of [secure, secure, redirect(302, secure)]) await show(url, { tls });
  for (const proxy of [other, secureProxy]) await show(secure, { tls, proxy });
  await show(secure, { tls: { checkServerIdentity } });
  await show(secure, { tls: { ca, serverName: "other" } });
}
await show(`${plain}/upgrade`, {
  headers: { connection: "upgrade", upgrade: "echo" },
  body: ReadableStream.from(["a", "b"]),
});
for (const upgrade of ["a", "h2c"]) await show(raw(head(101), "rest", null), { headers: { upgrade } });
for (const url of [plain, secure, "http://127.0.0.1:1"]) log(fetch.preconnect(url));
await Bun.sleep(50);

if (process.env.ENGINE_AT) {
  for (const checkServerIdentity of [async () => {}, () => true])
    await show(secure, { tls: { ca, checkServerIdentity } });
  const form = new FormData();
  form.append("a", "b");
  const routes = {
    "/text": () => new Response("text", { status: 201, headers: { a: "1" } }),
    "/json": async request => Response.json([request instanceof Request, (await request.formData()).get("a")]),
    "/stream": () => new Response(ReadableStream.from(["a", "b"]).pipeThrough(new TextEncoderStream())),
    "/echo": request => new Response(request.body.pipeThrough(new TransformStream()), { headers: { b: "2" } }),
    // Without a type, Bun adds one only if the whole body has arrived by then.
    "/relay": () => fetch(raw(head(200, "Transfer-Encoding: chunked", "Content-Type: c/d"), "1\r\na\r\n", "0\r\n\r\n")),
    "/fixed": new Response(new Blob(["blob"], { type: "a/b" })),
  };
  using server = Bun.serve({ port: 0, routes });
  for (const path in routes) {
    const response = await fetch(new URL(path, server.url), { method, body: path === "/json" ? form : "in" });
    log(
      response instanceof Response,
      response.status,
      ["a", "b", "content-type"].map(name => response.headers.get(name)),
      await response.text(),
    );
  }
  process.env.NO_PROXY = "";
  for (const host of ["127.0.0.1", "LOCALHOST", "0x7f000001", "127.000.000.001"]) {
    process.env.HTTP_PROXY = secureProxy.replace("127.0.0.1", host);
    log(
      host,
      await fetch("http://name/", { tls: { ca } }).then(
        it => it.status,
        error => error.code,
      ),
    );
  }
  process.env.HTTP_PROXY = "";
  await show("data:,a");
  await show(plain, { body: "a" });
  await show(secure, { protocol: "h1", keepalive: false }, session.fetch);
}
peer.stdin.end();
