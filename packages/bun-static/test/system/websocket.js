import { createHash } from "node:crypto";
import net from "node:net";
import { crc32 } from "node:zlib";
import { checkpoint, log } from "./common.js";

const attempt = f => Promise.try(f).catch(e => [e.name, e.message]);
const brief = x => [x.constructor.name, x instanceof Blob ? x.size : crc32(Buffer.from(x))];
function eventsOf(socket) {
  const seen = [];
  socket.onopen = () => seen.push(["open", socket.protocol, socket.readyState]);
  socket.onerror = e =>
    seen.push([e instanceof ErrorEvent, e.message.replace(/:\d+/, ""), e.error.code, socket.readyState]);
  for (const type of ["message", "ping", "pong"])
    socket.addEventListener(type, e => (seen.push([e.type, ...brief(e.data)]), queueMicrotask(() => seen.push(0))));
  return new Promise(
    resolve => (socket.onclose = e => resolve([...seen, e.code, e.reason, e.wasClean, socket.readyState])),
  );
}

// A server that answers with given bytes.
let [answer, request] = [];
const server = net.createServer(socket =>
  socket
    .on("error", () => {})
    .once("data", async bytes => {
      const key = /Key: (.*)/.exec((request = `${bytes}`))[1];
      const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
      const [frames, from = "", to = ""] = answer;
      const head = `HTTP/1.1 101 OK\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`;
      for (const piece of (Buffer.from(head.replace(from, to)).toHex() + frames).split(" "))
        await new Promise(resolve => socket.write(piece, "hex", () => setTimeout(resolve, 1)));
      socket.end();
    }),
);
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const url = `ws://127.0.0.1:${server.address().port}/a?b`;
for (answer of [
  ...["81016182008800", "01 01c3890170 00 008001a9817e 0001 62827f00000000 0000000163880403e96f6b", "", "8105 61"].map(
    x => [x],
  ),
  ..."c100 9100 8300 8b00 8000 01008100 0900 897e0080 880100 880203ed 880303e8ff 8101ff 818000000000 827f0000010000000000"
    .split(" ")
    .map(x => [x]),
  ["", "101", "200"],
  ["", "HTTP", "JUNK"],
  ["810161", "HTTP", "HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 103 Early Hints\r\nUpgrade: x\r\n\r\nHTTP"],
  ["", /\r\n\r\n/, ""],
  ...["Upgrade: ", "Connection: ", "Accept: "].flatMap(name => [
    ["", name, `X${name}`],
    ["", name, `${name}x`],
  ]),
  ...["Protocol: a", "Extensions: a", "Version: 8"].map(field => ["", "OK", `OK\r\nSec-WebSocket-${field}`]),
])
  log(answer, await eventsOf(new WebSocket(url)));
answer = [""];
log(await eventsOf(new WebSocket(url, { protocols: ["a", "b"], headers: { "X-Name": " value" }, proxy: undefined })));
log(
  request
    .toLowerCase()
    .split("\r\n")
    .filter(line => !/^host|-key|-extensions/.test(line))
    .sort(),
);
await new Promise(resolve => server.close(resolve));
log(await eventsOf(new WebSocket(url)));

const peer = Bun.spawn([
  process.env.PLAIN_BUN,
  "-p",
  `void console.log("" + Bun.serve({ port: 0, fetch: (r, s) => void s.upgrade(r), websocket: { message: (w, m) => w.send(m) } }).port)`,
]);
const port = parseInt(Buffer.from((await peer.stdout.getReader().read()).value));
const next = (socket, type) => new Promise(resolve => socket.addEventListener(type, resolve, { once: true }));
for (const end of [s => s.close(4000, "é"), s => s.close(), s => s.terminate()]) {
  // The engine has the second.
  const socket = new WebSocket(`ws://${process.env.ENGINE_AT === "1" ? "127.0.0.2" : "localhost"}:${port}`, "a");
  const events = eventsOf(socket);
  log(
    await attempt(() => socket.send("")),
    socket instanceof WebSocket,
    socket instanceof EventTarget,
    WebSocket.CLOSED,
  );
  await next(socket, "open");
  checkpoint();
  for (const [n, data] of [
    "",
    "é\ud800".repeat(40),
    7,
    new Uint16Array(4e4).fill(9),
    new Blob(["b"]),
    new ArrayBuffer(5e6),
  ].entries())
    ((socket.binaryType = ["nodebuffer", "blob", "arraybuffer"][n % 3]),
      socket.send(data),
      await next(socket, "message"));
  (log(socket.pause(), socket.isPaused), socket.ping("p"), setTimeout(() => socket.resume(), 5));
  const pong = await next(socket, "pong");
  log(pong instanceof MessageEvent, pong.target === socket, `${pong}`);
  for (const f of [s => s.close(1), s => s.close(1000, "a".repeat(124)), s => s.ping("a".repeat(126))])
    log(await attempt(() => f(socket)));
  (end(socket), socket.send("late"));
  log(socket.readyState, await events, socket.bufferedAmount);
}
const early = new WebSocket(`ws://localhost:${port}`);
log((early.close(), early.readyState), await eventsOf(early));
peer.kill();
