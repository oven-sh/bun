// Mirror of node-tls-wrapped-socket-close.test.ts behindRelay(transport, "client", "before the handshake completes", reset)
const net = require("node:net"); const tls = require("node:tls"); const { readFileSync } = require("node:fs");
const fixtures = "/workspace/bun/test/js/node/tls/fixtures/";
const key = readFileSync(fixtures + "agent1-key.pem"); const cert = readFileSync(fixtures + "agent1-cert.pem");
const transport = process.argv[2] || "a socket with a write still queued";
const TRACE = !!process.env.TRACE;
const t0 = performance.now();
const trace = m => { if (TRACE) console.log((performance.now() - t0).toFixed(2).padStart(8), m); };
const listen = server => new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
(async () => {
  const side = "client";
  const sockets = [];
  const quiet = socket => (sockets.push(socket), socket.on("error", () => {}));
  const result = Promise.withResolvers();
  const queued = transport === "a socket with a write still queued";
  const relayEnds = {};
  const relayed = Promise.withResolvers();
  function wrap(isServer, raw) {
    return isServer ? new tls.TLSSocket(raw, { isServer, key, cert }) : tls.connect({ socket: raw, rejectUnauthorized: false });
  }
  function underTest(raw) {
    trace("underTest (dialed connect)");
    sockets.push(raw);
    const before = raw.listenerCount("error");
    if (queued) (raw.cork(), raw.write("pre"));
    const tlsSocket = wrap(false, raw);
    if (queued) raw.uncork();
    trace("wrapped; raw.writableLength=" + raw.writableLength + " handle=" + (tlsSocket._handle && tlsSocket._handle.constructor.name));
    process.nextTick(() => trace("nextTick after underTest; raw.writableLength=" + raw.writableLength));
    setImmediate(() => trace("immediate after underTest; raw.writableLength=" + raw.writableLength));
    const ow = raw._write; raw._write = function (c, e, cb) { trace("raw._write " + c.length); return ow.call(this, c, e, cb); };
    const owv = raw._writev; if (owv) raw._writev = function (c, cb) { trace("raw._writev " + c.length + " chunks"); return owv.call(this, c, cb); };
    sockets.push(tlsSocket);
    const run = () => {
      trace("run: act (peer.resetAndDestroy)");
      const added = raw.listenerCount("error") - before;
      const events = [];
      const closed = [raw, tlsSocket].map((socket, i) => {
        const name = i ? "tls" : "raw";
        if (i) socket.on("_tlsError", err => (trace("tls _tlsError"), events.push(`tls _tlsError ${err.code}`)));
        socket.on("error", err => (trace(name + " error"), events.push(`${name} error ${err.code}`)));
        return new Promise(resolve => socket.on("close", hadError => (trace(name + " close"), events.push(`${name} close hadError=${hadError}`), resolve())));
      });
      tlsSocket.resume();
      relayEnds[side].resetAndDestroy();
      result.resolve(Promise.all(closed).then(() => ({ added, events })));
    };
    const soon = () => void relayed.promise.then(() => (trace("relayed.then -> setImmediate(run)"), setImmediate(run)));
    soon();
  }
  function farEnd(raw) {
    trace("farEnd (server connection)");
    quiet(raw);
    const start = () => raw.resume();
    if (queued) raw.once("readable", () => (trace("farEnd readable"), raw.read(3), start()));
    else start();
  }
  const overTLS = transport === "a TLS socket";
  const server = overTLS ? tls.createServer({ key, cert }, farEnd) : net.createServer(farEnd);
  const port = await listen(server);
  const relay = net.createServer({ allowHalfOpen: true }, client => {
    trace("relay connection");
    relayEnds.client = quiet(client);
    client.on("data", d => trace("relay got " + d.length + " bytes from dialed: " + JSON.stringify(d.toString("latin1").slice(0, 3))));
    relayEnds.server = quiet(net.connect({ port, host: "127.0.0.1", allowHalfOpen: true }));
    client.pipe(relayEnds.server).pipe(client);
    relayed.resolve();
  });
  const dial = { port: await listen(relay), host: "127.0.0.1", rejectUnauthorized: false };
  const dialed = overTLS ? tls.connect(dial) : net.connect(dial);
  dialed.once(overTLS ? "secureConnect" : "connect", () => underTest(dialed));
  try {
    const r = await result.promise;
    console.log(JSON.stringify(r.events));
  } finally {
    for (const socket of sockets) socket.destroy();
    relay.close(); server.close();
  }
})();
