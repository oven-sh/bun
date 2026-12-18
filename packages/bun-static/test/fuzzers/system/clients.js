// fetch and the client of node:http, against a server that sends anything, in pieces. Also over TLS and through a proxy.

import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";
import { root, other } from "../../system/peers/network.json";
import {
  bytes,
  chance,
  damage,
  data,
  int,
  junk,
  log,
  main,
  nothing,
  odd,
  one,
  pick,
  pieces,
  rarely,
  sleep,
  some,
  steps,
  text,
  times,
  turn,
  wait,
} from "./kit.js";
import { FIELDS, listen, message, raw, secured, send } from "./wire.js";

let [replies, ports, onSent] = [[]];
const sockets = new Set();
function serve(socket) {
  let got = "";
  sockets.add(socket);
  socket.on("data", async function hear(b) {
    const end = (got += b.toString("latin1")).indexOf("\r\n\r\n") + 4;
    if (end < 4) return;
    const [head, rest] = [got.slice(0, end), got.slice(end)];
    const isChunked = /^transfer-encoding:.*chunked/im.test(head);
    if (isChunked ? !/(^|\n)0\r\n\r\n$/.test(rest) : rest.length < (/^content-length: (\d+)/im.exec(head)?.[1] ?? 0))
      return;
    got = "";
    let body = isChunked ? "" : rest;
    for (let at = 0, n; isChunked && (n = parseInt(rest.slice(at, at + 9), 16)); at += n + 2)
      body += rest.slice((at = rest.indexOf("\n", at) + 1), at + n);
    log(
      "request",
      head
        .replace("Accept-Encoding: gzip, deflate, br, zstd", "AE")
        .replace(/User-Agent: Bun.*/, "UA")
        .replace("set-cookie", "Set-Cookie")
        .replaceAll("\r\n", "|"),
      body,
    );
    if (head.startsWith("CONNECT")) {
      socket.off("data", hear).write("HTTP/1.1 200 OK\r\n\r\n");
      return socket
        .pipe(net.connect({ port: ports[2], host: "127.0.0.1", noDelay: true }).on("error", nothing))
        .pipe(socket);
    }
    const { list, stays } = replies.shift() ?? {
      list: ["HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"],
    };
    await send(socket, list);
    stays ? onSent?.() : socket.end();
  });
}
const origin = () =>
  pick(
    ...times(4, () => `http://127.0.0.1:${ports[0]}`),
    `http://127.0.0.1:${ports[1]}`,
    `https://localhost:${ports[2]}`,
  );
const target = () => rarely("/", "", "/a b?é#x", "?q", "/a/../b", "//a", "/%zz", "/?", "/#");
const PACKERS = {
  "gzip": zlib.gzipSync,
  "GZIP": zlib.gzipSync,
  "x-gzip": zlib.gzipSync,
  "deflate": b => pick(zlib.deflateSync, zlib.deflateRawSync)(b),
  "br": b => zlib.brotliCompressSync(b, { params: { 1: 2 } }),
  "zstd": zlib.zstdCompressSync,
  "identity, gzip": zlib.gzipSync,
  "gzip, gzip": b => zlib.gzipSync(zlib.gzipSync(b)),
  "other": b => b,
};
function reply() {
  let body = bytes();
  const fields = times(int(3), () => pick(...FIELDS));
  if (chance(0.3)) {
    const coding = pick(...Object.keys(PACKERS));
    const b = PACKERS[coding](body);
    body = pick(b, b, b, damage(b), b.subarray(0, int(b.length)), raw(b, pick(b, "\0\0", "junk")));
    fields.push(`Content-Encoding: ${coding}`);
  }
  const status = rarely(pick(200, 200, 404), 204, 205, 304, 302, 407, 101, 999, 600, "099", 2000);
  const early = rarely(
    "",
    "HTTP/1.1 100 Continue\r\n\r\n",
    "HTTP/1.1 103 Hints\r\nLink: x\r\n\r\n",
    "HTTP/1.1 100 C\r\nContent-Length: x\r\n\r\n",
    "\r\n",
  );
  return raw(
    early,
    message(
      `HTTP/1.${rarely(1, 0, 2)} ${status}${rarely(" OK", "", " ", "  a  b ", " \xe9", " \xc3\xa9")}`,
      fields,
      body,
      pick("length", "chunked", "chunked", "none"),
    ),
  );
}
// Nothing damages these, so they cannot lead away from the loopback.
const redirect = () =>
  raw(
    `HTTP/1.1 ${pick(301, 302, 303, 307, 308)} Moved\r\nLocation: ${pick(origin() + target(), origin().replace("//", "//v:w@"), origin().toUpperCase(), `//127.0.0.1:${ports[1]}/p`, "/next", "n?x#y", "../\xc3\xa9", "/\xe9", "?q", "#f", "/a b", "/r?u=http://x", "ftp://127.0.0.1/", "data:,x", "http://[", "")}\r\nContent-Length: 0\r\n\r\n`,
  );
const headers = () =>
  Object.fromEntries(
    times(int(3), () =>
      pick(
        ["X-A", "é"],
        ["x-b", ""],
        ["Authorization", "z"],
        ["Cookie", "c"],
        ["content-type", "a/b"],
        ["Host", "localhost"],
        ["Connection", pick("close", "Keep-Alive", "x")],
        ["accept-encoding", "br"],
        ["User-Agent", pick("u", "")],
        ["Range", "bytes=0-1"],
        ["Content-Language", "x"],
        ["Proxy-Authorization", "p"],
        ["Set-Cookie", "s"],
        ["If-None-Match", "e"],
        ["Referer", "r"],
      ),
    ),
  );
const method = () =>
  odd(pick("GET", "GET", "POST", "POST", "PUT", "HEAD", "DELETE", "OPTIONS", "patch"), "QUERY", "Get");
async function viaFetch() {
  const [verb, abort] = [method(), new AbortController()];
  const body = /GET|HEAD/.test(verb)
    ? odd(undefined, "", "x")
    : one([
        data,
        data,
        nothing,
        () => new Blob([text()], { type: pick("", "text/html", "a/b") }),
        () => new URLSearchParams("a=é"),
        () => ReadableStream.from(times(int(3), data)),
      ]);
  const init = {
    method: verb,
    body,
    headers: { ...headers(), ...rarely({}, { "Content-Length": pick("0", "x") }) },
    signal: abort.signal,
    ...some(
      {
        redirect: pick("manual", "error"),
        decompress: false,
        keepalive: false,
        maxRedirects: int(2),
        cache: "no-store",
      },
      0.08,
    ),
  };
  if (chance(0.15)) init.proxy = `http://${rarely("", "u:p%20@")}127.0.0.1:${ports[1]}`;
  const tls = rarely({ ca: root }, { ca: other }, { rejectUnauthorized: false }, { ca: root, serverName: "wrong" });
  const [url, isWrapped, how] = [
    origin().replace("//", rarely("//", "//u:p@", "//%C3%A9@", "//:p@")) + target(),
    chance(0.15),
    pick("text", "bytes", "blob", "reader", "clone", "cancel", "abort"),
  ];
  log(">fetch", url, init, how, isWrapped, tls.ca === root && !tls.serverName);
  // Whether a failure comes before the head is handed over depends on the pieces.
  await wait("fetch", async () => {
    const r = await (isWrapped ? fetch(new Request(url, init), { tls }) : fetch(url, { ...init, tls }));
    const head = [r.status, r.statusText, r.url, r.redirected, [...r.headers]];
    if (how === "reader") return [head, r.body && Buffer.concat(await Array.fromAsync(r.body))];
    if (how === "clone") return [head, await Promise.all([r.clone().text(), r.text()])];
    if (how === "blob") return [head, await r.blob().then(b => [b.type, b.size])];
    return [head, await r[how === "text" ? how : "bytes"]()];
  });
}
/** The body stays incomplete, and the program gives up in some way. */
async function stalled() {
  replies = [
    {
      list: [
        pick(
          "HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nabc",
          "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n",
          "HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nabc",
        ),
      ],
      stays: true,
    },
  ];
  log(">reply", replies[0].list[0]);
  const abort = new AbortController();
  let [r, reader] = [await fetch(`http://127.0.0.1:${ports[0]}/`, { signal: abort.signal, keepalive: false })];
  const pending = [];
  const ACTIONS = {
    abort: () => abort.abort(pick(undefined, "why")),
    text: () => r.text(),
    read: () => (reader ??= r.body.getReader()).read(),
    release: () => (reader = reader?.releaseLock()),
    cancel: () => (reader ?? r.body).cancel("enough"),
    closed: () => reader?.closed,
    clone: () => r.clone().text(),
    state: () => [r.bodyUsed, r.body.locked],
    collect: () => void Bun.gc(true),
    drop: () => sockets.forEach(s => s.destroy()),
    wrap: () => void (r = new Response(r.body, r)),
    pipe: () => r.body.pipeTo(new WritableStream()),
  };
  if (chance(0.3)) Bun.gc(true);
  for (const _ of steps(5)) {
    const [key, k] = [pick(...Object.keys(ACTIONS), "read", "abort"), pending.length];
    log(`>${key}`);
    pending[k] = [`${key} waits`];
    (async () => ACTIONS[key]())().then(
      x => (pending[k] = [key, x]),
      error => (pending[k] = [`${key} rejects`, error]),
    );
    await sleep(3);
  }
  await sleep(3);
  for (const entry of pending) log(...entry);
  abort.abort();
}
function viaNode() {
  const [url, chunks] = [origin() + target(), times(int(3), () => pick(text(), bytes()))];
  const options = {
    method: method(),
    headers: headers(),
    agent: false,
    ...some({ auth: "u:p", insecureHTTPParser: true, maxHeaderSize: 60, joinDuplicateHeaders: true }, 0.1),
  };
  return wait(
    "http",
    () =>
      new Promise(resolve => {
        const [seen, out] = [[], []];
        const request = (url.startsWith("https") ? https : http).request(url, { ...options, ca: root }, r => {
          seen.push([r.statusCode, r.statusMessage, r.httpVersion, r.rawHeaders, r.headers]);
          r.on("data", b => out.push(b))
            .on("end", () => seen.push([Buffer.concat(out), r.complete, r.rawTrailers]))
            .on("error", error => seen.push(error));
        });
        request
          .on("information", i => seen.push(i.statusCode))
          .on("error", error => seen.push(error))
          .on("close", () => setImmediate(resolve, seen));
        if (/^P/i.test(options.method)) for (const b of chunks) request.write(b);
        request.end();
      }),
    url,
    options,
    chunks,
  );
}
main(async () => {
  ports ??= [await listen(serve, "A"), await listen(serve, "B")];
  ports[2] ??= await secured(ports[0]);
  const client = pick(viaFetch, viaFetch, viaFetch, viaNode, stalled);
  replies = [];
  const add = (b, stays) => (
    log(">reply", b.toString("latin1"), ...(b.length > 420 ? [b.toString("latin1", b.length - 40)] : [])),
    replies.push({ list: pieces(b), stays })
  );
  if (client === viaFetch) for (const _ of steps(2)) if (chance(0.2)) add(redirect(), true);
  if (client !== stalled) for (const _ of steps(1)) add(reply());
  await client();
  for (const socket of sockets) socket.destroy();
  sockets.clear();
  await sleep(2);
});
