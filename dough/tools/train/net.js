// node:net, node:tls, node:dgram, and the ws package
const net = require("node:net"), secure = require("node:tls"), dgram = require("node:dgram"), http = require("node:http");
const { WebSocket, WebSocketServer } = require("ws");
const { listening, rounds, tls } = require("./common.js");

const small = Buffer.alloc(100, "x"), large = Buffer.alloc(200_000, "y");
const echoes = [
  s => s.on("data", part => s.write(part)),
  s => s.pipe(s),
  s => s.on("data", part => (s.cork(), s.write(part.subarray(0, 5)), s.write(part.subarray(5), () => {}), s.uncork())),
  s => s.setEncoding("latin1").on("data", part => s.write(part, "latin1")),
  s => s.on("readable", () => {
    for (let part; (part = s.read()) !== null; ) s.write(part);
  }),
];

async function talk(server, connect, opened) {
  let made = 0;
  const port = await listening(server(s => echoes[made++ % echoes.length](s.setNoDelay(true).on("error", () => {}).on("end", () => s.end()))));
  await rounds(60, async i => {
    const s = connect({ port, host: "127.0.0.1", rejectUnauthorized: false }).setKeepAlive(true).setTimeout(9000);
    let awaited = 0, next;
    s.on("data", part => (awaited -= part.length) === 0 && next());
    await new Promise(done => s.once(opened, done));
    await rounds(60, k => new Promise(done => {
      const bytes = k % 20 === 0 ? large : small;
      (next = done), (awaited = bytes.length), s.write(k & 1 ? bytes : bytes.toString());
    }));
    await new Promise(done => (i & 1 ? s.end() : s.destroy()).once("close", done));
  });
}

async function datagrams() {
  const [a, b] = [dgram.createSocket("udp4"), dgram.createSocket("udp4")];
  for (const each of [a, b]) await new Promise(done => each.bind(0, "127.0.0.1", done));
  b.on("message", (bytes, from) => b.send(bytes, from.port, from.address));
  await rounds(3000, i => new Promise(done => a.once("message", done).send(i & 1 ? small : "text", b.address().port, "127.0.0.1", () => {})));
}

async function messages() {
  const server = http.createServer(), port = await listening(server);
  new WebSocketServer({ server }).on("connection", ws => ws.on("message", (data, isBinary) => ws.send(data, { binary: isBinary })));
  await rounds(40, async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
    await new Promise(done => ws.once("open", done));
    await rounds(80, k => new Promise(done => ws.once("message", done).send(k & 1 ? small : '{"a":1}')));
    await new Promise(done => ws.once("close", done).close());
  });
}

talk(net.createServer, net.connect, "connect")
  .then(() => talk(serve => secure.createServer(tls, serve), secure.connect, "secureConnect"))
  .then(datagrams)
  .then(messages)
  .then(() => process.exit(0));
