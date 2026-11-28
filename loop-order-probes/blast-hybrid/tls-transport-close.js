// Order of 'close' between a TLS socket and the net.Socket it wraps, when the TLS socket is destroyed
// from a poll callback, with an immediate queued after destroy() and a due timer.
const tls = require("tls");
const net = require("net");
const fs = require("fs");
const dir = "/workspace/bun/test/js/node/test/fixtures/keys/";
const key = fs.readFileSync(dir + "agent2-key.pem");
const cert = fs.readFileSync(dir + "agent2-cert.pem");
const log = [];
const server = tls.createServer({ key, cert }, s => { s.on("error", () => {}); s.write("x"); });
server.listen(0, () => {
  const raw = net.connect(server.address().port, "127.0.0.1");
  raw.on("close", () => log.push("raw-close"));
  const t = tls.connect({ socket: raw, rejectUnauthorized: false });
  t.on("error", () => {});
  t.on("close", () => log.push("tls-close"));
  t.once("data", () => {
    setTimeout(() => log.push("timeout"), 1);
    t.destroy();
    setImmediate(() => log.push("immediate"));
    const end = performance.now() + 5; while (performance.now() < end);
    setTimeout(() => { console.log(log.join(",")); server.close(); process.exit(0); }, 100);
  });
});
