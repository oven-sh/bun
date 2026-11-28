// Server-side TLSSocket over an accepted net.Socket; destroy the wrap; which 'close' comes first, and from which queue.
const net = require("net");
const { TLSSocket } = require("tls");
const fs = require("fs");
const dir = "/workspace/bun/test/js/node/test/fixtures/keys/";
const key = fs.readFileSync(dir + "agent2-key.pem");
const cert = fs.readFileSync(dir + "agent2-cert.pem");
const events = [];
let peer;
const rawServer = net.createServer(raw => {
  const wrapped = new TLSSocket(raw, { isServer: true, key, cert });
  let phase = "before-nextTick";
  raw.on("close", () => events.push("raw close@" + phase));
  wrapped.on("close", () => { events.push("close@" + phase); setTimeout(done, 20); });
  wrapped.on("error", () => {});
  wrapped.destroy();
  process.nextTick(() => { phase = "after-nextTick"; });
  setImmediate(() => { phase = "after-immediate"; });
});
function done() { console.log(events.join(",")); peer.destroy(); rawServer.close(); }
rawServer.listen(0, "127.0.0.1", () => {
  peer = net.connect({ port: rawServer.address().port, host: "127.0.0.1", allowHalfOpen: true });
  peer.on("error", () => {});
  peer.resume();
});
