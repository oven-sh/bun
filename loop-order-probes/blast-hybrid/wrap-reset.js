// Mirror of test/js/node/tls/node-tls-server.test.ts "resetAndDestroy() of a server wrap on the stream-level engine destroys the wrapped socket",
// with markers that show which queue delivers each 'close'.
const net = require("net");
const { TLSSocket } = require("tls");
const fs = require("fs");
const dir = "/workspace/bun/test/js/node/test/fixtures/keys/";
const key = fs.readFileSync(dir + "agent2-key.pem");
const cert = fs.readFileSync(dir + "agent2-cert.pem");
const events = [];
const rawServer = net.createServer(raw => {
  raw.cork();
  raw.write("220 banner\r\n");
  const wrapped = new TLSSocket(raw, { isServer: true, key, cert });
  raw.uncork();
  let phase = "before-nextTick";
  raw.on("close", () => events.push("raw close@" + phase));
  wrapped.on("close", () => { events.push("close@" + phase); setTimeout(done, 20); });
  wrapped.on("error", () => {});
  wrapped.resetAndDestroy();
  process.nextTick(() => { phase = "after-nextTick"; });
  setImmediate(() => { phase = "after-immediate"; });
});
function done() { console.log(events.join(",")); peer.destroy(); rawServer.close(); }
let peer;
rawServer.listen(0, "127.0.0.1", () => {
  peer = net.connect({ port: rawServer.address().port, host: "127.0.0.1", allowHalfOpen: true });
  peer.on("error", () => {});
  peer.resume();
});
