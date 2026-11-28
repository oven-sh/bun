const tls = require("tls");
const fs = require("fs");
const dir = "/workspace/bun/test/js/node/test/fixtures/keys/";
const key = fs.readFileSync(dir + "agent2-key.pem");
const cert = fs.readFileSync(dir + "agent2-cert.pem");
const log = [];
const server = tls.createServer({ key, cert }, s => { s.on("error", () => {}); s.on("data", () => {}); });
server.listen(0, () => {
  const outer = tls.connect({ port: server.address().port, host: "127.0.0.1", rejectUnauthorized: false });
  outer.on("close", () => log.push("outer-close"));
  outer.on("error", () => {});
  outer.once("secureConnect", () => {
    const inner = tls.connect({ socket: outer, rejectUnauthorized: false });
    inner.on("error", () => {});
    inner.on("close", () => log.push("inner-close"));
    log.push("inner._handle=" + (inner._handle ? "object" : String(inner._handle)));
    inner.destroy();
    outer.on("close", () => log.push("outer-close-late"));
    setTimeout(() => { console.log(log.join(",")); server.close(); process.exit(0); }, 100);
  });
});
