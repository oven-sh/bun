// How connections end, fail and shake hands again.
import { spawn } from "node:child_process";
import dns from "node:dns";
import { once } from "node:events";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { Duplex, PassThrough, Readable } from "node:stream";
import tls from "node:tls";
import { runInThisContext } from "node:vm";
import Client from "ws";
import constrained from "../../system/peers/constrained.json";
import { key, leaf, middle, root } from "../../system/peers/network.json";
import { renegotiating } from "../../system/peers/renegotiating.js";

const log = (...values) => console.log(JSON.stringify(values));
const nothing = () => {};
const host = "127.0.0.1";
const identity = { key, cert: leaf + middle };
const lax = { host, rejectUnauthorized: false };
const listen = async server => (await once(server.listen(0, host).unref(), "listening"), server.address().port);
const closing = socket => new Promise(resolve => socket.once("close", resolve));
const turn = () => new Promise(setImmediate);
const again = name => [process.execPath, [...(Bun.main.startsWith("/$bunfs") ? [] : [Bun.main]), name, "child"]];
const isChild = () => process.argv[3] === "child";
const duplexOver = (raw, onWrite = nothing) => {
  const duplex = new Duplex({
    read() {},
    write: (chunk, _, done) => void (onWrite(chunk), raw.write(chunk, done)),
    final: done => void raw.end(done),
  });
  raw.on("data", chunk => duplex.push(chunk)).on("end", () => duplex.push(null));
  return duplex.on("close", () => raw.destroy());
};
const TRANSPORTS = [port => ({ port }), port => ({ socket: duplexOver(net.connect(port, host)) })];
const anything = new Proxy(nothing, { get: () => anything });
const ANSWERS = [undefined, null, 0, nothing, {}, anything];
const answering = (stream, answer) =>
  new Proxy(stream, { get: (target, key) => (typeof key === "symbol" && !(key in target) ? answer : target[key]) });
function record(socket, ...names) {
  const events = [];
  for (const name of names) socket.on(name, x => events.push(name + " " + (x?.code ?? x ?? "")));
  return closing(socket).then(() => events);
}

/** As code from the disk, this has the engine's modules. */
const ofEngine = (module, rest, given) =>
  runInThisContext(`given => process.getBuiltinModule("${module}").${rest}`)(given);
const outcomeOf = request =>
  new Promise(resolve =>
    request.on("response", response => resolve(response.resume().statusCode)).on("error", ({ code }) => resolve(code)),
  );

/** Bun takes all of it in one read. A Unix socket surely has it by then. */
async function sendLongRequest(module, path, fields = "Content-Length: 100000", [before, after] = ["", ""]) {
  const socket = module.connect({ ...lax, path });
  await once(socket, module === tls ? "secureConnect" : "connect");
  socket.write(
    `PUT / HTTP/1.1\r\nHost: a\r\nConnection: close\r\n${fields}\r\n\r\n${before}${Buffer.alloc(1e5, "x")}${after}`,
  );
  let size = 0;
  socket.on("data", chunk => (size += chunk.length));
  return [await record(socket, "end", "error"), size];
}
let paths = 0;
const listenLocally = async server => (await once(server.listen(`s${++paths}`).unref(), "listening"), server.address());

const CASES = {
  async closesOverLongInput() {
    for (const answer of [r => r.end("no"), r => r.end(Buffer.alloc(2e6)), r => r.socket.destroy()])
      for (const [server, client] of [
        [http, net],
        [https, tls],
      ])
        log(
          await sendLongRequest(
            client,
            await listenLocally(server.createServer(client === tls ? identity : {}, (_, r) => void answer(r))),
          ),
        );
    for (const module of [net, tls]) {
      const refuse = socket => socket.once("data", () => (socket.write("no"), socket.destroy()));
      log(await sendLongRequest(module, await listenLocally(module.createServer(identity, refuse))));
    }
    Bun.listen({ unix: "own", socket: { data: socket => void socket.close() } }).unref();
    log(await sendLongRequest(net, "own"));
  },
  async bodiesBehindTheLastResponse() {
    for (const [server, client] of [
      [http, net],
      [https, tls],
    ])
      for (const framing of [[], ["Transfer-Encoding: chunked", ["186a0\r\n", "\r\n0\r\nT: 1\r\n\r\n"]]])
        for (const size of [2, 2e6]) {
          const seen = [0];
          const listener = (request, response) => {
            request.on("data", chunk => (seen[0] += chunk.length)).on("end", () => seen.push(request.rawTrailers));
            response.end(Buffer.alloc(size));
          };
          log(
            await sendLongRequest(
              client,
              await listenLocally(server.createServer(client === tls ? identity : {}, listener)),
              ...framing,
            ),
            seen,
          );
        }
  },
  async bodiesBehindAResponseThatCloses() {
    for (const [server, client] of [
      [http, net],
      [https, tls],
    ]) {
      const seen = [0];
      const listener = (request, response) => {
        seen.push(request.method);
        request.on("data", chunk => (seen[0] += chunk.length)).on("end", () => seen.push("end"));
        response.writeHead(202, { Connection: "close" }).end();
      };
      const path = await listenLocally(server.createServer(client === tls ? identity : {}, listener));
      const socket = client.connect({ ...lax, path });
      await once(socket, client === tls ? "secureConnect" : "connect");
      socket.write(
        `PUT / HTTP/1.1\r\nHost: a\r\nContent-Length: 100000\r\n\r\n${Buffer.alloc(1e5, "x")}GET / HTTP/1.1\r\nHost: a\r\n\r\n`,
      );
      log(await record(socket.resume(), "end", "error"), seen);
    }
  },
  async bodiesBehindResponsesThatWait() {
    const page = Buffer.alloc(2e6);
    const server = http.createServer((request, response) => {
      if (request.url === "/paused") request.pause();
      response.end(page);
    });
    const path = await listenLocally(server);
    for (const url of ["/unread", "/unread", "/paused"]) {
      const [sockets, requests] = [[], []];
      while (sockets.length < 20) {
        const socket = net.connect(path).on("error", nothing);
        socket.write(`PUT ${url} HTTP/1.0\r\nContent-Length: 100000\r\n\r\n${Buffer.alloc(1e5, "x")}`);
        (sockets.push(socket), requests.push((await once(server, "request"))[0]));
      }
      await turn();
      const whole = requests.filter(request => request.readableLength === 1e5).length;
      log(whole);
      await Promise.all([...requests.map(request => request.socket), ...sockets].map(each => closing(each.destroy())));
    }
  },
  async inputForAnotherProcess() {
    const { promise, resolve } = Promise.withResolvers();
    const server = net.createServer(socket =>
      socket.once("data", async ({ length }) => {
        const child = spawn("sh", ["-c", "read x; wc -c <&3"], { stdio: ["pipe", "pipe", "inherit", socket] });
        await Promise.all([closing(socket.destroy()), hasEnded]);
        child.stdin.end();
        resolve(length + parseInt(await once(child.stdout, "data")));
      }),
    );
    const hasEnded = once(net.connect(await listenLocally(server)).end(Buffer.alloc(1e5)), "finish");
    log(await promise);
  },
  defaultsFromTheEngine() {
    for (const [module, name, first, second] of [
      [dns, "Servers", ["192.0.2.1"], ["192.0.2.2"]],
      [dns, "DefaultResultOrder", "ipv6first", "ipv4first"],
      [net, "DefaultAutoSelectFamily", false, true],
      [net, "DefaultAutoSelectFamilyAttemptTimeout", 1, 700],
    ]) {
      const id = module === dns ? "dns" : "net";
      (ofEngine(id, `set${name}(given)`, first), log(module["get" + name]()));
      (module["set" + name](second), log(ofEngine(id, `get${name}()`)));
    }
    for (const [key, value] of Object.entries({ CIPHERS: "AES128-SHA", ECDH_CURVE: "P-256", MAX_VERSION: "TLSv1.2" }))
      log(ofEngine("tls", `DEFAULT_${key} = given`, value), tls["DEFAULT_" + key]);
    log(ofEngine("http", "maxHeaderSize = 2000"), http.maxHeaderSize);
  },
  defaultsBeforeTheEngine() {
    (net.setDefaultAutoSelectFamily(false), (tls.DEFAULT_MIN_VERSION = "TLSv1"), (tls.DEFAULT_MIN_VERSION = "TLSv1.3"));
    log(
      ofEngine("net", "getDefaultAutoSelectFamily()"),
      ofEngine("tls", "DEFAULT_MIN_VERSION"),
      tls.DEFAULT_MIN_VERSION,
    );
  },
  async trustFromTheEngine() {
    const answer = (_, response) => response.setHeader("connection", "close").end();
    const port = await listen(https.createServer({ ...identity, maxVersion: "TLSv1.2" }, answer));
    const checks = { checkServerIdentity: nothing };
    const attempt = async () =>
      log(
        await outcomeOf(https.get({ port, host, agent: false, ...checks })),
        await fetch(`https://${host}:${port}`, { tls: checks }).then(
          ({ status }) => status,
          ({ code }) => code,
        ),
      );
    await attempt();
    for (const ca of [[root], [], [root]]) (ofEngine("tls", "setDefaultCACertificates(given)", ca), await attempt());
    (ofEngine("tls", "DEFAULT_MIN_VERSION = 'TLSv1.3'"), await attempt());
  },
  trustFromAnIndirectModule: () => (ofEngine("https", "get"), CASES.trustFromTheEngine()),
  async agentsFromTheEngine() {
    const replace = runInThisContext(`id => {
      const module = process.getBuiltinModule(id);
      const first = module.globalAgent;
      const lookup = (name, options, callback) => callback(Object.assign(new Error(), { code: "refused " + name }));
      module.globalAgent = new module.Agent({ lookup });
      return () => void (module.globalAgent = first);
    }`);
    for (const [id, module] of Object.entries({ http, https })) {
      const [first, restore] = [module.globalAgent, replace(id)];
      const attempt = () => outcomeOf(module.get({ host: "localhost", port: 1 }));
      log(await attempt(), module.globalAgent === first, restore(), await attempt(), module.globalAgent === first);
      log(await outcomeOf(ofEngine(id, "get(given)", { host: "localhost", port: 1 })));
    }
  },
  async requestsThroughTheEngine() {
    for (const [id, module] of Object.entries({ http, https })) {
      const options = module === https ? identity : {};
      const port = await listen(module.createServer(options, (request, response) => request.pipe(response)));
      ofEngine(id, `globalAgent = new (process.getBuiltinModule("${id}").Agent)({ keepAlive: true })`);
      for (const body of "ab") {
        const request = module.request({ ...lax, port, method: "PUT" }).end(body);
        const [response] = await once(request, "response");
        log(`${await response.toArray()}`, request.reusedSocket);
      }
      ofEngine(id, "globalAgent.destroy()");
    }
  },
  async restrictionsForTheEngine() {
    for (const [id, module] of Object.entries({ http, https })) {
      const lookup = (name, options, callback) => callback(Object.assign(new Error(), { code: "refused " + name }));
      module.globalAgent = new module.Agent({ lookup });
      log(await outcomeOf(ofEngine(id, "get(given)", { host: "localhost", port: 1 })));
      module.request = module.get = () => "replaced";
      log(ofEngine(id, "get({ port: 1 })") === "replaced", ofEngine(id, "request({ port: 1 })") === "replaced");
    }
  },
  limitOfParsers() {
    http.setMaxIdleHTTPParsers(7);
    log(runInThisContext("process.getBuiltinModule('_http_common').parsers.max"));
  },
  pausedClientOfWs: () => CASES.pausedWebSocket(Client),
  async pausedWebSocket(Class = WebSocket) {
    if (isChild()) {
      const client = new Class(process.env.URL);
      client.onopen = () => (client.pause(), client.send("a"), setTimeout(() => client.resume(), 20).unref());
      return (client.onmessage = ({ data }) => (log(data), client.close()));
    }
    const websocket = { message: (socket, text) => socket.send(text) };
    using server = Bun.serve({ hostname: host, port: 0, fetch: request => void server.upgrade(request), websocket });
    const env = { ...process.env, URL: server.url };
    log(await once(spawn(...again(process.argv[2]), { stdio: "inherit", env }), "exit"));
  },
  async resetAfterEndOfBunSocket() {
    const server = net.createServer({ allowHalfOpen: true }, async socket => {
      await once(socket.on("error", nothing).resume(), "end");
      socket.write(Buffer.alloc(5e7));
      for (let i = 0; i < 2000; i++) await turn();
      socket.resetAndDestroy();
      setTimeout(log, 3000, "the reset has not been noticed").unref();
    });
    const socket = { open: socket => void socket.end(Buffer.alloc(2e7)), data() {}, close: () => log("closed") };
    await Bun.connect({ hostname: host, port: await listen(server), allowHalfOpen: true, socket });
  },
  async throwingListeners() {
    const port = await listen(tls.createServer(identity, socket => socket.on("error", nothing).write("a")));
    for (const name of ["keylog", "session"]) {
      const client = tls.connect({ ...lax, port }).once(name, () => {
        throw Object.assign(new Error(), { code: name });
      });
      log(await record(client, "error"));
    }
  },
  changedListeners() {
    const socket = new net.Socket();
    const add = () => socket._events.a.length < 9 && socket._events.a.push(add);
    socket.on("a", add).on("a", add).emit("a");
    log(socket.listenerCount("a"));
    try {
      log(Object.assign(socket, { _events: null }).emit("a"));
    } catch ({ name }) {
      log(name);
    }
  },
  async transferWhileWaiting() {
    const [responses, buffers] = [[], []];
    const server = http.createServer((_, response) => {
      const bytes = new Uint8Array(4096).fill(97 + responses.length);
      response.write(bytes);
      if (responses.push(response) > 5) (buffers.push(bytes.buffer), bytes.buffer.transfer(), log(bytes.length));
      if (responses.length === 8) for (const one of responses) one.end();
    });
    const request = last => `GET / HTTP/1.1\r\nHost: a\r\n${last}\r\n`;
    const client = net.connect(await listen(server), host);
    client.write(request("").repeat(7) + request("Connection: close\r\n"));
    log(
      (await client.toArray())
        .join("")
        .match(/([a-h])\1{9,}/g)
        ?.map(run => run[0] + run.length),
    );
    log(buffers.map(buffer => [buffer.transfer().byteLength, buffer.detached]));
  },
  async transferInEngine() {
    const { runInThisContext } = require("node:vm");
    const keep = runInThisContext("bytes => void (globalThis.kept = bytes.buffer)");
    const transfer = runInThisContext("() => void kept.transfer()");
    for (const isBefore of [true, false]) {
      const responses = [];
      const server = http.createServer((_, response) => {
        if (responses.push(response) === 6) {
          const bytes = new Uint8Array(4096);
          (keep(bytes), isBefore && transfer(), response.write(bytes), isBefore || transfer());
        }
        if (responses.length === 8) for (const one of responses) one.end("last");
      });
      const request = last => `GET / HTTP/1.1\r\nHost: a\r\n${last}\r\n`;
      const client = net.connect(await listen(server), host);
      client.write(request("").repeat(7) + request("Connection: close\r\n"));
      log((await client.toArray()).join("").match(/last/g).length);
    }
  },
  async renegotiation() {
    const answer = async peer => (await peer.renegotiate(), peer.write("done"));
    const port = await listen(
      net.createServer({ allowHalfOpen: true }, socket => renegotiating(socket, identity, answer)),
    );
    for (const transport of TRANSPORTS)
      for (const method of ["write", "end"]) {
        const socket = tls.connect({ ...lax, ...transport(port) });
        socket.once("secureConnect", () => socket[method]("go")).on("data", () => socket.write("go"));
        log(await record(socket, "secureConnect", "data", "error", "close"));
      }
  },
  async renegotiationAfterEarlyEnd() {
    const answer = async peer => (await peer.renegotiate(), peer.write("done"));
    const port = await listen(net.createServer(socket => renegotiating(socket, identity, nothing, answer)));
    const transport = duplexOver(net.connect(port, host), () => process.nextTick(() => socket.end()));
    transport.end = nothing;
    const socket = tls.connect({ ...lax, socket: transport }).on("data", () => socket.destroy());
    log(await record(socket, "secureConnect", "data"));
  },
  async constrainedName() {
    const { ca, ...tls } = constrained;
    using server = Bun.serve({ hostname: host, port: 0, tls, fetch: () => new Response() });
    log(await fetch(server.url, { tls: { ca, serverName: "localhost" } }).catch(error => error.code));
  },
  async wrappedWhileConnecting() {
    const port = await listen(tls.createServer(identity, socket => socket.on("error", nothing)));
    for (const target of [port, 1]) {
      const raw = net.connect(port, host);
      await once(raw, "connect");
      const socket = new tls.TLSSocket().on("secureConnect", () => socket.destroy());
      socket.once("connectionAttempt", () => socket.connect({ ...lax, socket: raw }));
      const [events, closed] = [record(socket, "secureConnect", "error"), closing(raw)];
      socket.connect({ ...lax, port: target });
      (log(await events), await closed, log("closed"));
    }
  },
  async foreignHandle() {
    const port = await listen(net.createServer(socket => socket.on("error", nothing)));
    const socket = new net.Socket();
    socket._handle = await Bun.connect({ hostname: host, port, socket: { data() {} } });
    await once(socket.connect(port, host), "connect").catch(nothing);
    (log("settled"), process.exit());
  },
  async refusedBelow() {
    const server = tls.createServer(identity);
    const raw = net.connect(await listen(server), host);
    await once(raw, "connect");
    const socket = tls.connect({ ...lax, socket: raw }, () => raw.destroy());
    const heard = new Promise(resolve =>
      server.on("secureConnection", () => resolve("secure")).on("tlsClientError", () => resolve("refused")),
    );
    log(await record(socket, "end", "error", "close"), await heard);
  },
  async destroyedBelow() {
    for (const maxVersion of ["TLSv1.2", "TLSv1.3"])
      for (const writes of [false, true]) {
        const server = net.createServer();
        const client = tls.connect({ ...lax, port: await listen(server), maxVersion }).on("error", nothing);
        let text = "";
        const closed = closing(client.on("data", chunk => (text += chunk)));
        const [raw] = await once(server, "connection");
        const socket = new tls.TLSSocket(raw, { isServer: true, ...identity }).resume();
        socket.on("secure", () => (writes && (socket.write("go "), socket.write("away")), raw.destroy()));
        log(await record(socket, "end", "finish", "error"), (await closed, text));
      }
  },
  async sessionOverStream() {
    const server = tls.createServer({ ...identity, maxVersion: "TLSv1.2" }, socket => socket.on("error", nothing));
    const port = await listen(server);
    const first = tls.connect({ ...lax, port });
    const [session] = await once(first, "session");
    first.destroy();
    for (const below of ["nothing", "socket", "connecting", "stream"])
      for (const isOption of [false, true]) {
        const raw = below === "nothing" ? undefined : net.connect(port, host).on("error", nothing);
        if (raw && below !== "connecting") await once(raw, "connect");
        const options = { ...lax, port, socket: below === "stream" ? duplexOver(raw) : raw };
        const socket = tls.connect(isOption ? { ...options, session } : options);
        if (!isOption) socket.setSession(session);
        await once(socket, "secureConnect");
        (log(below, isOption, socket.isSessionReused()), socket.destroy(), raw?.destroy());
      }
  },
  async goodbyes() {
    const ends = {
      end: socket => socket.end(),
      destroySoon: socket => socket.destroySoon(),
      destroy: socket => socket.destroy(),
      large: socket => socket.writable && (socket.write(Buffer.alloc(1 << 23)), socket.destroySoon()),
      largeResponse: (_, response) => response.end(Buffer.alloc(1 << 23)),
      response: (_, response) => response.destroy(),
      all: (_, __, server) => server.closeAllConnections(),
      whole: (_, response) => response.end(),
      idle: (_, response, server) => response.end(() => setImmediate(() => server.closeIdleConnections())),
    };
    for (const kind of ["client", "tls", "https"])
      for (const [name, end] of Object.entries(ends).slice(0, kind === "https" ? undefined : 4)) {
        // A record of TLS 1.2 shows its type.
        const options = { ...identity, maxVersion: "TLSv1.2" };
        const server =
          kind === "https"
            ? https.createServer(options, ({ socket }, response) =>
                response.write("part", () => setTimeout(end, 5, socket, response, server)),
              )
            : tls.createServer(options, socket =>
                socket
                  .on("error", nothing)
                  .once("data", () => socket.write("part", () => kind === "tls" && end(socket))),
              );
        const [port, { promise, resolve }] = [await listen(server), Promise.withResolvers()];
        const relay = net.createServer(near => {
          const [far, chunks] = [net.connect(port, host), []];
          near.on("error", nothing).pipe(far).on("error", nothing).pipe(near);
          (kind === "client" ? near : far)
            .on("data", chunk => chunks.push(chunk))
            .on("close", () => resolve(Buffer.concat(chunks)));
        });
        const client = tls.connect({ ...lax, port: await listen(relay) }).on("error", nothing);
        client.on("data", () => kind === "client" && end(client));
        client.write("GET / HTTP/1." + +(name === "idle") + "\r\nHost: a\r\n\r\n");
        let [bytes, type] = [await promise];
        for (let at = 0; at < bytes.length; at += 5 + bytes.readUInt16BE(at + 3)) type = bytes[at];
        (log(kind, name, type === 21 ? "says goodbye" : "is cut"), client.destroy());
      }
  },
  async writeAfterReset() {
    for (const answer of ["", "refused"])
      for (const size of [1, 1 << 16, 1 << 22]) {
        const server = net.createServer();
        const socket = tls.connect({ ...lax, port: await listen(server) });
        const [raw] = await once(server, "connection");
        const peer = new tls.TLSSocket(raw, { isServer: true, ...identity }).on("error", nothing);
        socket.write("first");
        await once(peer, "data");
        await Bun.sleep(5);
        const events = record(socket, "data", "close");
        socket.on("error", error => log("error", error.syscall, error.code));
        if (answer) peer.write(answer);
        raw.resetAndDestroy();
        socket.write(Buffer.alloc(size), error => log("written", error?.code));
        log(size, await events);
      }
  },
  async queuedBeforeReset() {
    const server = net.createServer();
    const socket = tls.connect({ ...lax, port: await listen(server), maxVersion: "TLSv1.2" });
    socket.on("error", nothing).write(Buffer.alloc(1 << 22), error => log("written", !error));
    const [raw] = await once(server, "connection");
    const peer = new tls.TLSSocket(raw, { isServer: true, ...identity }).on("error", nothing);
    socket.on("secureConnect", () => (peer.write("refused"), raw.resetAndDestroy()));
    log(await record(socket, "data"));
  },
  async resetDuringWrites() {
    const server = tls.createServer(identity, async socket => {
      const pump = () => socket.write(Buffer.alloc(1 << 16), error => (error ? log(error.code) : pump()));
      socket.on("error", error => log(error.syscall, error.code)).once("data", pump);
    });
    const client = tls.connect({ ...lax, port: await listen(server) });
    client.on("data", () => client.bytesRead > 3e5 && client.destroy()).write("go");
  },
  async endBeforeHandshake() {
    const own = tls.createServer(identity).on("tlsClientError", error => log("tlsClientError", error.code));
    const server = net.createServer(async raw => {
      const socket = new tls.TLSSocket(raw, { isServer: true, ...identity });
      setImmediate(() => socket.end());
      log(await record(socket, "finish", "end", "error", "close"));
    });
    await closing(net.connect(await listen(server), host).resume());
    own.on("connection", socket => setImmediate(() => socket.end()));
    await closing(net.connect(await listen(own), host).resume());
  },
  async responseWithGoodbye() {
    const port = await listen(
      https.createServer({ ...identity, maxVersion: "TLSv1.2" }, (_, response) => response.end("ok")),
    );
    const agent = new https.Agent();
    for (let n = 0; n < 2; n++) {
      const request = https.get({ ...lax, port, agent });
      const closed = closing(request);
      const [response] = await once(request, "response");
      log(
        response.socket.isSessionReused(),
        response.socket.getProtocol(),
        response.socket.getPeerCertificate()?.subject,
      );
      (response.resume(), await closed);
    }
  },
  async transports() {
    const port = await listen(tls.createServer(identity, socket => socket.on("error", nothing).resume()));
    let onWrite = nothing;
    const socket = tls.connect({ ...lax, socket: duplexOver(net.connect(port, host), () => onWrite()) });
    (await once(socket, "secureConnect"), await turn());
    let count = 0;
    onWrite = () => count++;
    await new Promise(resolve => socket.write(Buffer.alloc(1 << 20), resolve));
    onWrite = () => socket.destroy();
    socket.write("hello");
    (await closing(socket), log(count <= 3, socket.bytesWritten));

    process.on("uncaughtException", error => log("uncaught", error.message));
    const transport = new PassThrough();
    transport.destroy = nothing;
    transport.end = () => {
      throw new Error("no end");
    };
    log(await record(tls.connect({ socket: transport }).destroy(), "error", "close"));
  },
  async closedResponse() {
    const server = http.createServer(({ url, socket }, response) =>
      url === "/first"
        ? (response.detachSocket(socket), setImmediate(() => response.emit("close")))
        : response.end("second"),
    );
    const socket = net.connect(await listen(server), host);
    for (const path of ["/first", "/second"]) {
      socket.write("GET " + path + " HTTP/1.1\r\nHost: a\r\n\r\n");
      log(String(await once(socket, "data")).replace(/\r[^]*\n/, " "));
    }
    socket.destroy();
  },
  async closedWithItsSocket() {
    const server = http.createServer(async ({ url }, response) => {
      if (url === "/next") return response.end(url);
      await (url === "/late" && turn());
      (response.emit("close"), url === "/soon" && setImmediate(() => response.end(url)));
    });
    const [port, agent] = [await listen(server), new http.Agent({ keepAlive: true })];
    for (const path of ["/soon", "/next"]) {
      const [response] = await once(http.get({ host, port, path, agent }), "response");
      log((await response.toArray()).join(""));
    }
    if (Bun.main.startsWith("/$bunfs")) {
      // See "Limits" in README.md.
      const socket = net.connect(port, host).resume();
      (socket.write("GET /late HTTP/1.1\r\nHost: a\r\n\r\n"), await closing(socket));
    }
    agent.destroy();
  },
  async exitAfterLongWrite() {
    const size = 1 << 24;
    const server = http.createServer({ keepAliveTimeout: 0 }, (request, response) => {
      request.once("data", () => request.pause());
      (request.socket.write(Buffer.alloc(size)), response.end(), server.close());
    });
    const socket = net.connect(await listen(server), host).on("error", nothing);
    socket.write("POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 9999999\r\n\r\n" + "x".repeat(1 << 20));
    while (socket.bytesRead < size) await once(socket, "data");
    (socket.unref(), log("read"));
  },
  async pausedUpload() {
    const size = 1 << 24;
    if (isChild()) {
      const server = http.createServer(async (request, response) => {
        await once(
          request.once("data", () => request.pause()),
          "data",
        );
        response.end();
        while (request.readableLength < request.readableHighWaterMark) await turn();
        request.socket.write(Buffer.alloc(size));
      });
      server.listen(0, host, () => log(server.address().port)).on("request", () => server.unref());
      return;
    }
    const child = spawn(...again("pausedUpload"));
    const socket = net.connect(JSON.parse(await once(child.stdout, "data"))[0], host).on("error", nothing);
    socket.write("POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 9999999\r\n\r\n" + "x".repeat(1 << 20));
    let count;
    socket.on("data", chunk => {
      count = (count ?? -chunk.indexOf("\r\n\r\n") - 4) + chunk.length;
      count === size ? socket.destroy() : Bun.sleepSync(1);
    });
    (await closing(socket), child.kill(), log(count === size));
  },
  async destroyedUpload() {
    const server = http.createServer(async (request, response) => {
      await once(
        request.once("data", () => request.pause()),
        "data",
      );
      response.end();
      while (request.readableLength < request.readableHighWaterMark) await turn();
      // As a pipeline does, which leaves the connection.
      ((request.socket = null), request.destroy(), await turn());
      server.close(() => log("closed"));
      (socket.unref(), setTimeout(() => socket.destroy(), 2000).unref(), log("closing"));
    });
    const socket = net.connect(await listen(server), host).on("error", nothing);
    server.ref();
    socket.write("POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 9999999\r\n\r\nx");
    socket.once("data", () => socket.write(Buffer.alloc(1 << 16)));
  },
  async headAfterLongHints() {
    const fields = count => Array.from({ length: count }, (_, n) => "x" + n + ": a\r\n").join("");
    const text = "HTTP/1.1 103 A\r\n" + fields(32) + "\r\nHTTP/1.1 204 B\r\n" + fields(30) + "\r\n";
    const port = await listen(net.createServer(socket => socket.once("data", () => socket.end(text))));
    const request = Object.assign(http.get({ host, port, agent: false }), { maxHeadersCount: 5 });
    log((await once(request, "response"))[0].resume().rawHeaders.length);
  },
  async boxedEncoding() {
    const port = await listen(http.createServer((_, response) => response.end("6f6b", new String("hex"))));
    log(await (await fetch("http://" + host + ":" + port)).text());
  },
  async warningOfLog() {
    if (isChild()) return void http.globalAgent;
    const { stderr } = Bun.spawn(again("warningOfLog").flat(), {
      env: { ...process.env, NODE_DEBUG: "http" },
      stderr: "pipe",
    });
    log((await stderr.text()).includes("can expose sensitive data"));
  },
  async writeBeforeExit() {
    if (isChild())
      (new net.Socket({ fd: 1, readable: false, writable: true }).write(Buffer.alloc(1e6)), process.exit());
    log((await Bun.spawn(again("writeBeforeExit").flat()).stdout.bytes()).length);
  },
  async pipelinedJobs() {
    const server = http.createServer(
      ({ url }, response) => (log(url), process.nextTick(log, "tick", url), response.end()),
    );
    const port = await listen(net.createServer(socket => server.emit("connection", socket)));
    for (const count of [0, 40]) {
      const socket = net.connect(port, host).resume();
      socket.write("GET /1 HTTP/1.1\r\nHost: a\r\n\r\nGET /2 HTTP/1.0\r\n" + "a: b\r\n".repeat(count) + "\r\n");
      await closing(socket);
    }
  },
  async replacedOutput() {
    const descriptor = Object.getOwnPropertyDescriptor(process, "stderr");
    const [source, sink] = [Readable.from(["a"]), new PassThrough().resume()];
    Object.defineProperty(process, "stderr", { value: sink });
    (source.pipe(sink), await once(source, "end"));
    (Object.defineProperty(process, "stderr", descriptor), log(sink.writableEnded));
  },
  async connectDuringChoice() {
    const { promise, resolve } = Promise.withResolvers();
    function ALPNCallback() {
      this.on("error", resolve)._handle.terminate();
      return (this.connect({ ...lax, port }), "a");
    }
    const port = await listen(tls.createServer({ ...identity, ALPNCallback }));
    tls.connect({ ...lax, port, ALPNProtocols: ["a"] }).on("error", nothing);
    log((await promise).code);
  },
  async sentServers(wrap = server => server) {
    if (isChild()) return void process.on("message", (_, server) => (process.send(!!server), server?.close()));
    const child = spawn(...again("sentServers"), { stdio: ["ignore", "inherit", "inherit", "ipc"] });
    for (const module of [net, tls, http, https])
      for (const listens of [false, true]) {
        const server = module.createServer(identity);
        if (listens) await listen(server);
        try {
          (child.send("server", wrap(server)), log((await once(child, "message"))[0]));
        } catch (error) {
          log(error.code);
        }
      }
    child.disconnect();
  },
  sentServersBehindProxies: () => CASES.sentServers(server => new Proxy(server, { get: (target, key) => target[key] })),
  async proxiesThatAnswerEverySymbol() {
    const port = await listen(tls.createServer(identity, socket => socket.once("data", data => socket.end(data))));
    for (const connect of [tls.connect, options => ofEngine("tls", "connect(given)", options)])
      for (const wrap of [raw => raw, duplexOver])
        for (const answer of ANSWERS) {
          const raw = net.connect(port, host);
          await once(raw, "connect");
          const secure = connect({ ...lax, socket: answering(wrap(raw), answer) });
          secure.write("hello");
          log(typeof answer, `${await once(secure, "data")}`);
          (secure.destroy(), raw.destroy());
        }
  },
  async sessionsOverSuchProxies() {
    const server = ofEngine("http2", `createServer((request, response) => response.end("hello"))`);
    const port = await listen(server);
    for (const answer of ANSWERS) {
      const createConnection = () => answering(duplexOver(net.connect(port, host)), answer);
      const session = ofEngine("http2", `connect("http://localhost", given)`, { createConnection });
      log(typeof answer, `${await once(session.request(), "data")}`);
      session.destroy();
    }
  },
  membersOfServers() {
    for (const { Server } of [net, http, https]) log(Reflect.ownKeys(Server.prototype).map(String));
    log(Reflect.ownKeys(http.Server.prototype).filter(key => !Object.hasOwn(https.Server.prototype, key)).length);
    log(
      Reflect.ownKeys(net.Server.prototype)
        .filter(key => !Object.hasOwn(https.Server.prototype, key))
        .map(String),
    );
  },
};
process.argv[2] ? CASES[process.argv[2]]() : console.log(Object.keys(CASES).join());
