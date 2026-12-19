// The peer of tasks.js. It runs in plain Bun until its input ends, and mostly sends back what it gets.

import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import tls from "node:tls";
import zlib from "node:zlib";
import { key, leaf, middle, root } from "./network.json";

const partly = { finishFlush: zlib.constants.Z_SYNC_FLUSH };
const DECODERS = { gzip: zlib.gunzipSync, deflate: zlib.inflateSync, zstd: zlib.zstdDecompressSync };
const ENCODERS = {
  identity: x => x,
  gzip: x => zlib.gzipSync(x, { level: 1 }),
  deflate: x => zlib.deflateSync(x, { level: 1 }),
  zstd: zlib.zstdCompressSync,
  br: x => zlib.brotliCompressSync(x, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1 } }),
};

function frameOf(first, payload) {
  const { length } = payload;
  const size =
    length < 126
      ? [length]
      : length < 65536
        ? [126, length >> 8, length]
        : [127, 0, 0, 0, 0, length >> 24, length >> 16, length >> 8, length];
  return Buffer.concat([Buffer.from([first, ...size]), payload]);
}
/** A WebSocket that uses what the protocol allows: any terms of compression, fragments, and pings between those. */
function talk(socket, head, compresses, state) {
  const below = limit => ((state = Math.imul(state + 1, 0x2c1b3c6d)) >>> 9) % limit;
  const [client, server] = ["client", "server"].map(name => ({
    name,
    forgets: !below(3),
    windowBits: below(2) ? 15 : 9 + below(6),
    dictionary: undefined,
  }));
  const remember = (side, bytes) =>
    side.forgets ||
    (side.dictionary = Buffer.concat([side.dictionary ?? Buffer.alloc(0), bytes]).subarray(-(2 ** side.windowBits)));
  const terms = [client, server].map(
    ({ name, forgets, windowBits }) =>
      `; ${name}_max_window_bits=${windowBits}${forgets ? `; ${name}_no_context_takeover` : ""}`,
  );
  const accept = Bun.SHA1.hash(/key: (\S+)/i.exec(head)[1] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11", "base64");
  const extensions = compresses ? `Sec-WebSocket-Extensions: permessage-deflate${terms.join("")}\r\n` : "";
  socket.write(
    `HTTP/1.1 101 OK\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n${extensions}\r\n`,
  );
  function answer(first, payload) {
    if (first & 8) return (first & 15) === 8 && socket.end(frameOf(first, payload));
    if (first & 64)
      remember(
        client,
        (payload = zlib.inflateRawSync(Buffer.concat([payload, Buffer.from([0, 0, 255, 255])]), {
          ...client,
          ...partly,
        })),
      );
    // A last block ends the stream, and the next message starts another.
    if (((first &= 15), compresses && payload.length && !below(6)))
      [first, payload, server.dictionary] = [
        first | 64,
        Buffer.concat([zlib.deflateRawSync(payload, server), Buffer.alloc(1)]),
      ];
    else if (compresses && payload.length && below(4))
      [first, payload] = [
        first | 64,
        zlib.deflateRawSync(payload, { ...server, ...partly, level: below(3) }).subarray(0, -4),
        remember(server, payload),
      ];
    for (; below(2); first = 0) {
      const size = below(3) ? below(payload.length + 1) : [0, 1, 125, 126, 65535, 65536][below(6)];
      (socket.write(frameOf(first, payload.subarray(0, size))), (payload = payload.subarray(size)));
      if (!below(3)) socket.write(frameOf(0x89, payload.subarray(0, below(126))));
    }
    const last = frameOf(first | 128, payload);
    const cut = below(11);
    (socket.write(last.subarray(0, cut)), socket.write(last.subarray(cut)));
  }
  let [pieces, missing] = [[], 0];
  socket.removeAllListeners("data").on("data", bytes => {
    for (pieces.push(bytes), missing -= bytes.length; missing <= 0;) {
      const all = Buffer.concat(pieces);
      const start = { 254: 8, 255: 14 }[all[1]] ?? 6;
      const end =
        start +
        (all.length < start
          ? 0
          : start === 6
            ? all[1] & 127
            : all.readUIntBE(start === 8 ? 2 : 6, start === 8 ? 2 : 4));
      if ((missing = end - all.length) > 0) return;
      pieces = [all.subarray(end)];
      for (let at = start; at < end; at++) all[at] ^= all[start - 4 + ((at - start) & 3)];
      try {
        answer(all[0], all.subarray(start, end));
      } catch {
        return socket.destroy();
      }
    }
  });
}

const SIZE_LINES = [x => x, x => x.toUpperCase(), x => x.padStart(7, "0"), x => x.padStart(8, "0"), x => x + ";a=b"];
/** The path has the manner of the reply, its encoding, and the size of its chunks if it has any. */
function serve(socket) {
  let [head, pieces, size, request, timer] = ["", [], 0];
  const sendHead = more => socket.write(`HTTP/1.1 200 OK\r\nContent-Encoding: ${request.encoding}\r\n${more}\r\n\r\n`);
  async function reply() {
    const { manner, encoding, step, length, decode } = request;
    let [body, isWhole] = [Buffer.concat(pieces), size === length];
    clearTimeout(timer);
    try {
      if (decode && size) body = decode(body, isWhole ? {} : partly);
    } catch {
      body = Buffer.from("cannot be decoded");
    }
    body = ENCODERS[encoding](body);
    const next = { elsewhere: "echo", reused: "early" }[manner];
    if (next) socket.write(`HTTP/1.1 307 Go\r\nLocation: /${next}/${encoding}/${step}\r\nContent-Length: 0\r\n\r\n`);
    else if (manner !== "early") sendHead(step ? "Transfer-Encoding: chunked" : `Content-Length: ${body.length}`);
    [head, pieces, size, request] = ["", [], 0];
    if (next) return;
    if (manner === "early") socket.removeAllListeners("data");
    else if (!step) return manner === "cut" && body.length ? socket.end(body.subarray(0, -1)) : socket.write(body);
    const frames = [];
    for (let at = 0, most = Math.max(step, body.length >> 7, 1); at < body.length; at += most) {
      const chunk = body.subarray(at, at + most);
      frames.push(
        Buffer.from(SIZE_LINES[manner === "odd" ? (step + frames.length) % 5 : 0](chunk.length.toString(16)) + "\r\n"),
        chunk,
        Buffer.from("\r\n"),
      );
    }
    const all = Buffer.concat([...frames, Buffer.from("0\r\n\r\n")]);
    const cut = Math.min((step + (step % 11)) % all.length, all.length - 1);
    if (manner === "cut") return socket.end(all.subarray(0, Math.min(cut, all.length - 5)));
    let at = 0;
    for (let end = cut; end < all.length && end <= cut + (manner === "odd" ? 14 : 0); at = end++)
      (socket.write(all.subarray(at, end)), await Bun.sleep(1));
    socket.write(all.subarray(at));
  }
  socket.setNoDelay(true).on("error", () => {});
  socket.on("data", bytes => {
    if (!request) {
      const end = (head += bytes.toString("latin1")).indexOf("\r\n\r\n");
      if (end < 0) return;
      [bytes, head] = [Buffer.from(head.slice(end + 4), "latin1"), head.slice(0, end)];
      const [, manner, encoding, step] = head.split(" ")[1].split("/");
      if (manner === "talk") return talk(socket, head, encoding === "wss", +step);
      const [length, coding] = ["length", "encoding"].map(
        name => RegExp(`content-${name}: (\\w+)`, "i").exec(head)?.[1],
      );
      request = { manner, encoding, step: +step, length: +(length ?? 0), decode: DECODERS[coding] };
      if (manner === "early") sendHead("Transfer-Encoding: chunked\r\nConnection: close");
      if (manner === "early" || manner === "slow") (socket.pause(), setTimeout(() => socket.resume(), 40));
      // A client may stop sending once it has a reply.
      if (manner === "early") timer = setTimeout(reply, 200);
    }
    pieces.push(bytes);
    if ((size += bytes.length) >= request.length) reply();
  });
}

const directory = mkdtempSync(process.cwd() + "/run-");
const secrets = { key, cert: leaf + middle };
const echo = socket => socket.on("error", () => {}).pipe(socket);
const listen = (server, ...place) =>
  new Promise(resolve =>
    server.listen(...(place.length ? place : [0, "127.0.0.1"]), () => resolve(server.address().port)),
  );
const talker = tls =>
  Bun.serve({
    ...{ port: 0, hostname: "127.0.0.1", tls },
    fetch: (request, server) => void server.upgrade(request),
    websocket: {
      ...{ perMessageDeflate: true, maxPayloadLength: 1 << 28, backpressureLimit: 1 << 29 },
      message: (socket, message) => void socket.send(message, message.length % 3 > 0),
    },
  }).port;
// Its buffers are small, so the client has to wait.
const unix = `\0harden-${crypto.randomUUID()}`;
await listen(net.createServer(serve), unix);
const ports = {
  http: await listen(net.createServer(serve)),
  https: await listen(tls.createServer(secrets, serve)),
  tcp: await listen(net.createServer(echo)),
  tls: await listen(tls.createServer(secrets, echo)),
  ws: talker(),
  wss: talker(secrets),
};
console.log(JSON.stringify({ directory, unix, ca: root, ...ports }));
process.stdin.on("end", () => (rmSync(directory, { recursive: true, force: true }), process.exit())).resume();
