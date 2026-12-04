// Counts the live native contexts of TLS sockets over a stream, for each way that a connection ends. One JSON report.
import * as internals from "bun:internal-for-testing";
import { Duplex } from "node:stream";
import tls from "node:tls";

const { TLS_KEY: key, TLS_CERT: cert } = process.env;

// Delivers each write to the other side at once. Forwards neither its end nor
// its close: the other side stays open until the case closes it.
class Side extends Duplex {
  other = null;
  _read() {}
  _write(chunk, encoding, callback) {
    this.other.push(chunk);
    callback();
  }
}

function transportPair() {
  const [a, b] = [new Side(), new Side()];
  a.other = b;
  b.other = a;
  return [a, b];
}

// The socket errors of the current case. A case that did not finish reports them.
const errors = [];
const wrap = side =>
  new tls.TLSSocket(side, { isServer: true, key, cert }).on("error", error => errors.push(error.code));
const connect = side =>
  tls.connect({ socket: side, rejectUnauthorized: false }).on("error", error => errors.push(error.code));

// null on a build that has no counter.
const live = () => internals.duplexTLSInternals?.liveCount() ?? null;

const nextTurn = () => new Promise(resolve => setImmediate(resolve));

// Turns of the event loop, at most 64, until `done()`. Nothing here waits on time.
async function until(done) {
  for (let turn = 0; turn < 64 && !done(); turn++) await nextTurn();
  return done();
}

// A task frees each context after its socket closed.
const settled = async () => (await until(() => live() === 0), live());

async function handshake() {
  errors.length = 0;
  const [serverSide, clientSide] = transportPair();
  const sockets = [wrap(serverSide), connect(clientSide)];
  let secure = false;
  sockets[1].once("secureConnect", () => (secure = true));
  await until(() => secure);
  return { sockets, open: secure ? live() : [...errors] };
}

// Each case returns the live contexts while its connection is open,
// and the report adds what is left after it ended.
const ends = {
  "destroy() before the engine starts": async () => {
    const socket = wrap(new Side());
    const open = live();
    socket.destroy();
    return { open };
  },
  "destroy() twice": async () => {
    const { sockets, open } = await handshake();
    for (const socket of [...sockets, ...sockets]) socket.destroy();
    return { open };
  },
  "end() on both sides": async () => {
    const { sockets, open } = await handshake();
    for (const socket of sockets) socket.end();
    return { open };
  },
  // The engine never starts, and the socket reports nothing.
  "a string from the transport before the engine starts": async () => {
    const side = new Side();
    side.setEncoding("utf8");
    side.push("not a buffer");
    wrap(side);
    return { open: live() };
  },
  // The task that starts the engine is released, not run.
  "its Bun.ModuleGraph is disposed before the engine starts": async () => {
    const graph = new Bun.ModuleGraph();
    graph.run(() => wrap(new Side()));
    const open = live();
    graph.dispose();
    return { open };
  },
  // The task that frees the context is queued when the graph stops.
  "destroy(), then its Bun.ModuleGraph is disposed in the same turn": async () => {
    const graph = new Bun.ModuleGraph();
    const socket = graph.run(() => wrap(new Side()));
    await nextTurn();
    const open = live();
    socket.destroy();
    graph.dispose();
    return { open };
  },
};

const keepAlive = setInterval(() => {}, 1 << 30);
const report = {};
for (const [name, end] of Object.entries(ends)) report[name] = { ...(await end()), ended: await settled() };
console.log(JSON.stringify(report));
clearInterval(keepAlive);
