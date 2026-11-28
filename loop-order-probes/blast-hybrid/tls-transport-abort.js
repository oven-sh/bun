// TLS socket over a net.Socket transport, destroyed before its handshake completes (closeSocketHandle -> abortTransport path).
const tls = require("tls");
const net = require("net");
const log = [];
const server = net.createServer(s => { s.on("error", () => {}); s.on("data", () => {}); });
server.listen(0, () => {
  const raw = net.connect(server.address().port, "127.0.0.1");
  raw.on("close", () => log.push("raw-close"));
  raw.on("error", () => {});
  raw.once("connect", () => {
    const t = tls.connect({ socket: raw, rejectUnauthorized: false });
    t.on("error", () => {});
    t.on("close", () => log.push("tls-close"));
    setTimeout(() => log.push("timeout"), 1);
    t.destroy();
    setImmediate(() => log.push("immediate"));
    const end = performance.now() + 5; while (performance.now() < end);
    setTimeout(() => { console.log(log.join(",")); server.close(); process.exit(0); }, 100);
  });
});
