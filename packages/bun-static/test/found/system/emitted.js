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
const listenInEngine = give =>
  portOf(runInThisContext(`give => process.getBuiltinModule("net").createServer(give)`)(give));
const CASES = {
  accepted: () => tryAll(listenInEngine),
  /** The context for a name has no ciphers of its own, so the server's hold, whatever the default has become. */
  async laterCiphers() {
    const [allowed, refused] = [256, 128].map(bits => `ECDHE+AES${bits}+AESGCM`);
    const context = tls.createSecureContext(second);
    const servers = [undefined, (_, done) => done(null, context)].map(SNICallback =>
      SERVERS.tls({ ...identity, ciphers: allowed, SNICallback }),
    );
    servers[0].addContext("a.test", second);
    servers.push(SERVERS.tls(identity));
    for (const list of [allowed, "TLS_AES_256_GCM_SHA384"]) {
      tls.DEFAULT_CIPHERS = list;
      servers.push(SERVERS.tls(identity));
    }
    tls.DEFAULT_CIPHERS = refused;
    for (const server of servers) {
      const port = await listenInEngine(socket => server.emit("connection", socket));
      for (const ciphers of [allowed, refused]) log(ciphers, await ask({ port, ciphers, maxVersion: "TLSv1.2" }));
    }
  },
  /** A request for a certificate only lists the authorities that the options name. */
  async laterAuthorities() {
    const create = ca => SERVERS.tls({ ...identity, ca, requestCert: true, rejectUnauthorized: false });
    const many = [root, ...tls.rootCertificates];
    const servers = [create(), create(many)];
    tls.setDefaultCACertificates(many);
    servers.push(create());
    tls.setDefaultCACertificates([other]);
    for (const server of servers) {
      const far = await listenInEngine(socket => server.emit("connection", socket));
      let size = 0;
      const relay = net.createServer(near => {
        const socket = net.connect(far, host).on("data", data => (size += data.length));
        near.on("error", nothing).pipe(socket.on("error", nothing)).pipe(near);
      });
      const port = await portOf(relay);
      log(...(await Promise.all([outcomeOf(server), ask({ port, ...identity })])), size > 8000);
    }
  },
  /** An object that has been used gets the native context of another. */
  async laterContext() {
    const inEngine = runInThisContext(
      `process.getBuiltinModule("tls"), (to, from) => void (to.context = from.context)`,
    );
    const define = (to, from) => Object.defineProperty(to, "context", { value: from.context });
    for (const renew of [Object.assign, define, inEngine])
      for (const use of ["callback", "added", "default"]) {
        const first = { ...identity, ca: root };
        const context = tls.createSecureContext(first);
        const SNICallback = use === "callback" ? (_, done) => done(null, context) : undefined;
        const server = SERVERS.tls({ ...first, requestCert: true, SNICallback });
        if (use === "added") server.addContext("a.test", context);
        if (use === "default") server.setSecureContext(context);
        const ports = [await portOf(server), await listenInEngine(socket => server.emit("connection", socket))];
        for (const ca of [root, other, root]) {
          for (const port of ports) log(use, await ask({ port, ...identity }));
          renew(context, tls.createSecureContext({ ...second, ca }));
        }
      }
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
