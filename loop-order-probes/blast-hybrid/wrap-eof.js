// Mirror of the test before it (node-tls-server.test.ts ~4590-4623): a wrap made over a raw socket that already holds an EOF.
const net = require("net");
const { TLSSocket } = require("tls");
const fs = require("fs");
const dir = "/workspace/bun/test/js/node/test/fixtures/keys/";
const key = fs.readFileSync(dir + "agent2-key.pem");
const cert = fs.readFileSync(dir + "agent2-cert.pem");
let acceptedResolve; const accepted = new Promise(r => (acceptedResolve = r));
const rawServer = net.createServer(socket => { socket.write("x"); acceptedResolve(socket); });
rawServer.listen(0, "127.0.0.1", async () => {
  const outgoing = net.connect(rawServer.address().port, "127.0.0.1");
  let readable = 0; let r1, r2; const p1 = new Promise(r => (r1 = r)), p2 = new Promise(r => (r2 = r));
  outgoing.on("readable", () => (++readable === 1 ? r1 : r2)());
  await p1;
  (await accepted).resetAndDestroy();
  await p2;
  const wrapped = new TLSSocket(outgoing, { isServer: true, key, cert });
  const events = [];
  let phase = "before-nextTick";
  let first = true;
  const mark = () => { if (first) { first = false; process.nextTick(() => (phase = "after-nextTick")); setImmediate(() => (phase = "after-immediate")); } };
  outgoing.on("close", () => events.push("raw close"));
  wrapped.on("error", err => events.push("error"));
  wrapped.on("close", () => { events.push("close"); console.log(events.join(",")); rawServer.close(); });
});
