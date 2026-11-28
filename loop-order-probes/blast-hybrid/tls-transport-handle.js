const tls = require("tls");
const net = require("net");
const fs = require("fs");
const dir = "/workspace/bun/test/js/node/test/fixtures/keys/";
const key = fs.readFileSync(dir + "agent2-key.pem");
const cert = fs.readFileSync(dir + "agent2-cert.pem");
const server = tls.createServer({ key, cert }, s => { s.on("error", () => {}); s.write("x"); });
server.listen(0, () => {
  const raw = net.connect(server.address().port, "127.0.0.1");
  const t = tls.connect({ socket: raw, rejectUnauthorized: false });
  t.on("error", () => {});
  t.once("data", () => {
    console.log("raw._handle:", raw._handle === null ? "null" : typeof raw._handle, "tls._handle:", t._handle === null ? "null" : typeof t._handle);
    const order = [];
    const origNT = process.nextTick;
    raw.on("close", () => order.push("raw-close@" + phase));
    t.on("close", () => order.push("tls-close@" + phase));
    let phase = "sync";
    t.destroy();
    process.nextTick(() => { phase = "after-nextTick"; });
    setImmediate(() => { phase = "after-immediate"; });
    setTimeout(() => { console.log(order.join(",")); server.close(); process.exit(0); }, 50);
  });
});
