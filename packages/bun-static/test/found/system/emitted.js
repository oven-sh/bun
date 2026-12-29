// Servers of TLS that are given sockets of the engine, such as those that come from another process.
import { spawn } from "node:child_process";
import { once } from "node:events";
import http2 from "node:http2";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { runInThisContext } from "node:vm";
import second from "../../system/peers/constrained.json";
import { key, leaf, middle, other, root } from "../../system/peers/network.json";

const log = (...values) => console.log(JSON.stringify(values));
const nothing = () => {};
const host = "127.0.0.1";
const identity = { key, cert: leaf + middle };
const respond = (_, response) => response.end("hello");
const SERVERS = {
  tls: options => tls.createServer(options, socket => socket.once("data", () => socket.end("hello"))),
  https: options => https.createServer(options, respond),
  http2: options => http2.createSecureServer({ ...options, allowHTTP1: true }, respond),
};
/** The options of the server and of the client, and what is done to the server. */
const SETTINGS = {
  plain: [],
  trusted: [{ requestCert: true, ca: root }, identity],
  untrusted: [{ requestCert: true, ca: other }, identity],
  anonymous: [{ requestCert: true, ca: root }],
  tolerated: [{ requestCert: true, rejectUnauthorized: false, ca: other }, identity],
  addedName: [{}, {}, server => server.addContext("*.test", second)],
  lateName: [{ SNICallback: (_, done) => void setImmediate(done, null, tls.createSecureContext(second)) }],
  refusedName: [{ SNICallback: (_, done) => done(new Error("refused")) }],
  olderProtocol: [{ ALPNProtocols: ["http/1.1"] }, { ALPNProtocols: ["http/1.1"] }],
  chosenProtocol: [{ ALPNCallback: ({ protocols }) => protocols[1] }],
  refusedProtocol: [{ ALPNCallback: nothing }],
};

/** Gives the name of the server and the end of its reply, if there is one. */
function ask(options) {
  const socket = tls.connect({
    host,
    servername: "a.test",
    rejectUnauthorized: false,
    ALPNProtocols: ["h2", "http/1.1"],
    ...options,
  });
  let [name, reply] = ["", ""];
  const note = data => (reply += data);
  socket.on("error", nothing).on("secureConnect", () => {
    name = socket.getPeerCertificate().fingerprint;
    if (socket.alpnProtocol !== "h2")
      return socket.on("data", note).write("GET / HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n");
    const session = http2.connect("https://a.test", { createConnection: () => socket }).on("error", nothing);
    const request = session.request().on("error", nothing);
    request.on("data", note).on("close", () => session.close());
  });
  return new Promise(resolve => socket.on("close", () => resolve(reply && [name, reply.slice(-5)])));
}
const outcomeOf = server =>
  new Promise(resolve => {
    server.on("tlsClientError", (error, socket) => (resolve(error.code ?? error.message), socket.destroy()));
    server.on("secureConnection", socket => {
      const { authorized, authorizationError, servername, alpnProtocol } = socket;
      resolve([authorized, authorizationError, servername, alpnProtocol, socket.getPeerCertificate().subject]);
    });
  });
/** Takes a function that listens, passes each socket on and gives the port. */
async function tryAll(start) {
  process.exitCode = 1;
  let server;
  const port = await start(socket => server.emit("connection", socket));
  for (const [kind, create] of Object.entries(SERVERS)) {
    for (const [name, [ofServer, ofClient, prepare]] of Object.entries(SETTINGS)) {
      server = create({ ...identity, ...ofServer });
      prepare?.(server);
      log(kind, name, ...(await Promise.all([outcomeOf(server), ask({ port, ...ofClient })])));
    }
    for (const [method, handshakeTimeout] of [["write", 20], ["end"]]) {
      server = create({ ...identity, handshakeTimeout });
      const socket = net.connect(port, host).on("error", nothing);
      socket[method]("\x16");
      log(kind, method, await outcomeOf(server));
      socket.destroy();
    }
  }
  server = SERVERS.tls(identity);
  const [[line]] = await Promise.all([once(server, "keylog"), ask({ port })]);
  log(String(line).split(" ")[0]);
  process.exitCode = 0;
}

const portOf = async server => (await once(server.listen(0, host).unref(), "listening"), server.address().port);
const CASES = {
  accepted() {
    const create = runInThisContext(`give => process.getBuiltinModule("net").createServer(give)`);
    return tryAll(give => portOf(create(give)));
  },
  async received() {
    if (process.send) {
      const server = net.createServer({ pauseOnConnect: true }, socket => process.send("socket", socket));
      return void process.on("message", nothing).send(await portOf(server));
    }
    const words = [...(Bun.main.startsWith("/$bunfs") ? [] : [Bun.main]), "received"];
    const child = spawn(process.execPath, words, { stdio: ["ignore", "inherit", "inherit", "ipc"] });
    await tryAll(
      give => new Promise(resolve => child.on("message", (port, socket) => (socket ? give(socket) : resolve(port)))),
    );
    child.disconnect();
  },
};
process.argv[2] ? CASES[process.argv[2]]() : console.log(Object.keys(CASES).join());
