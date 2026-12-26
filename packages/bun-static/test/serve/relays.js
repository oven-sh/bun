// Responses of fetch that have had no reader when they arrive in full, or fail.
import { createServer } from "node:net";
import { runInThisContext } from "node:vm";
import { brotliCompressSync, deflateSync, gzipSync, zstdCompressSync } from "node:zlib";
import { ask, checkpoint, pattern, serve, show, until } from "./common.js";

let peer, reply;
const upstream = createServer(socket =>
  socket.on("error", () => {}).once("data", () => (peer = socket.unref()).write(reply, "latin1")),
);
await new Promise(resolve => upstream.listen(0, "127.0.0.1", resolve).unref());
const url = `http://127.0.0.1:${upstream.address().port}`;
function get(fields, body, signal) {
  reply = ["HTTP/1.1 200 OK", "Connection: close", ...fields, "", body.toString("latin1")].join("\r\n");
  return fetch(url, { signal, proxy: false });
}
const getCoded = (coding, body) => get([`Content-Encoding: ${coding}`, `Content-Length: ${body.length}`], body);
let handle;
const server = serve({
  fetch: () => handle(),
  error: error => new Response(`${error.name} ${error.code}`, { status: 500 }),
});

const CODINGS = { gzip: gzipSync, deflate: deflateSync, br: brotliCompressSync, zstd: zstdCompressSync };
for (const [coding, encode] of Object.entries(CODINGS)) {
  for (const body of [encode("some text"), encode(""), encode(pattern(2e5))]) {
    handle = () => getCoded(coding, body);
    await ask(server, "GET /");
    await ask(server, "HEAD /");
    server.reload({ routes: { "/fixed": await handle() } });
    await ask(server, "GET /fixed");
    const response = await handle();
    const [bytes, copy] = [await response.clone().bytes(), await response.arrayBuffer()];
    show(bytes.length, bytes.buffer.byteLength, copy.transfer().byteLength);
  }
  // These are more than one piece.
  for (const size of [2 ** 18 - 1, 2 ** 18, 2 ** 18 + 1, 2 ** 19, 2 ** 20, 3e6]) {
    const body = encode(pattern(size));
    for (const read of [
      it => it.bytes(),
      it => it.clone().bytes(),
      it => (Bun.inspect(it), it.clone(), it.bytes()),
      async it => Buffer.concat(await Array.fromAsync(it.body)),
    ])
      show(coding, size, pattern(size).equals(await read(await getCoded(coding, body))));
  }
  for (const body of ["that is not compressed", encode(pattern(1e3)).subarray(0, 20), "", "\x07"])
    show(
      await getCoded(coding, body)
        .then(it => it.text())
        .catch(error => error.code),
    );
}

handle = () => get(["Transfer-Encoding: chunked"], "0\r\n\r\n");
await ask(server, "GET /");

checkpoint();
// After this, it is the engine that makes the clones.
const seen = response => (process.env.ENGINE_AT && runInThisContext("it => it.status")(response), response);
// Bun has all of this by now, so that its clones do not wait for each other.
for (const n of [0, 1]) {
  const response = seen(await getCoded("gzip", gzipSync(pattern(3e5))));
  const both = [response, response.clone()];
  await both[n].body.cancel();
  show(pattern(3e5).equals(await both[1 - n].bytes()));
}
// Here they do. Each ending gets the clone that is left.
for (const end of [
  it => (peer.end("rest"), it.text()),
  it => (peer.end(), it.text()),
  it => Promise.all([it.body.cancel(), new Promise(resolve => peer.ref().on("close", () => resolve("closed")))]),
]) {
  const response = seen(await get(["Content-Length: 8"], "some"));
  const clones = [response.clone(), response.clone()];
  const cancelled = Promise.all([response.body.cancel(), clones[0].body.cancel()]);
  if (Bun.isStandaloneExecutable) await cancelled;
  show(await end(clones[1]).catch(error => error.code), await cancelled);
}
{
  // The branches of tee() do wait, even those of a clone.
  const response = seen(await get(["Content-Length: 8"], "some"));
  const [first, second] = response.clone().body.tee();
  const cancelled = first.cancel();
  await new Promise(setImmediate);
  show(Bun.peek.status(cancelled));
  await Promise.all([cancelled, second.cancel(), response.body.cancel()]);
}

const SHAPES = [
  async (response, fail) => (response.body, await fail(), response),
  async (response, fail, { body } = response) => (await fail(), new Response(body)),
  async (response, fail, other = new Response(response.body)) => (await fail(), other),
];
for (const [field, start, rest] of [
  ["Content-Length: 100", "", ""],
  ["Content-Length: 100", "some", ""],
  ["Transfer-Encoding: chunked", "1\r\na\r\n", "no size\r\n"],
])
  for (const shape of SHAPES) {
    handle = async () => {
      const response = await get([field], start);
      return shape(response, () => (peer.end(rest), until(() => !Bun.inspect(response).includes("ReadableStream"))));
    };
    await ask(server, "GET /");
    // Only a read makes the stream fail.
    for (const cancel of [it => it.cancel(), it => it.getReader().cancel(), it => it.values().return()])
      show(await cancel((await handle()).body).catch(error => error.code));
    const reader = (await handle()).body.getReader();
    show(await reader.read().catch(error => error.code));
  }

// What follows the reply of a proxy belongs to the handshake: here a close_notify, an alert and a forged response.
for (const rest of ["\x15\x03\x03\0\x02\x01\0", "\x15\x03\x03\0\x02\x02\x28", "HTTP/1.1 204 Forged\r\n\r\n"]) {
  reply = `HTTP/1.1 200 OK\r\n\r\n${rest}`;
  show(await fetch("https://name/", { proxy: url }).catch(error => error.code));
}
server.stop();
