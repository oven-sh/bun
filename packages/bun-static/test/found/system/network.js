import { once } from "node:events";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { Duplex } from "node:stream";
import tls from "node:tls";
import { root as ca, key, leaf, middle } from "../../system/peers/network.json";

const [host, cert] = ["127.0.0.1", leaf + middle];
const log = (...values) => console.log(JSON.stringify(values));
const nothing = () => {};
const portOf = async (server, address = host) => (
  await once(server.listen(0, address), "listening"),
  server.address().port
);
const textOf = reply => reply.then(response => response.text()).catch(error => error.code);
const answering = text => http.createServer(({ headers }, response) => response.end(text + (headers.mark ?? "")));

const CASES = {
  async inputAfterCloseNotify() {
    const server = tls.createServer({ key, cert, allowHalfOpen: true });
    const raw = net.connect(await portOf(server), host);
    const socket = new Duplex({ read: nothing, write: (bytes, _, done) => raw.write(bytes, done) });
    raw.on("data", bytes => socket.push(bytes));
    const client = tls.connect({ socket, ca, servername: "localhost" }, () => client.end("request"));
    const [accepted] = await once(server, "secureConnection");
    await once(accepted.resume(), "end");
    const [junk, before] = [Buffer.alloc(2 ** 20, 1), process.memoryUsage.rss()];
    for (let n = 0; n < 500; n++) await new Promise(resolve => raw.write(junk, resolve));
    log(process.memoryUsage.rss() - before < 450e6);
    accepted.end("reply");
    log(String(await once(client, "data")));
  },
  async responsesThatWait() {
    for (const body of [Buffer.alloc(2 ** 20, 1), "a".repeat(2 ** 20)]) {
      const { promise, resolve } = Promise.withResolvers();
      let count = 0;
      const server = http.createServer((_, response) => (response.end(body), ++count === 300 && resolve()));
      const [socket, before] = [net.connect(await portOf(server), host), process.memoryUsage.rss()];
      (socket.write("GET / HTTP/1.1\r\nHost: a\r\n\r\n".repeat(300)), await promise);
      log(process.memoryUsage.rss() - before < 150e6);
    }
    let first;
    const server = http.createServer((_, response) => {
      response.sendDate = false;
      if ((first ??= response) === response) return;
      for (const size of [0, 3, 20000]) {
        for (const encoding of [undefined, "latin1", "utf16le", "hex", "base64"])
          response.write("abcd\u00e9\ud800".repeat(size), encoding);
        response.write(new Uint8Array(size + 1).fill(7).subarray(1));
      }
      (response.end("\u00e9"), setImmediate(() => first.end()));
    });
    const socket = net.connect(await portOf(server), host);
    socket.write(
      "GET / HTTP/1.1\r\nHost: a\r\n\r\n".repeat(5) + "GET / HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n",
    );
    const bytes = Buffer.concat(await socket.toArray());
    log(bytes.length, Bun.hash.crc32(bytes));
  },
  async buffersThatChangeWhileResponsesWait() {
    for (const [make, change] of [
      [() => new WebAssembly.Memory({ initial: 1 }), memory => new Uint8Array(memory.buffer).fill(0)],
      [() => new WebAssembly.Memory({ initial: 1 }), memory => memory.grow(1)],
      [() => new Uint8Array(new ArrayBuffer(2000, { maxByteLength: 2000 })), bytes => bytes.buffer.resize(0)],
      [() => new Uint8Array(10), bytes => bytes.buffer.transfer()],
    ]) {
      let count = 0;
      const server = http.createServer((_, response) => {
        response.sendDate = false;
        if (!count++) return setImmediate(() => response.end());
        const owner = make();
        (response.end(new Uint8Array(owner.buffer).fill(count)), change(owner));
      });
      const socket = net.connect(await portOf(server), host);
      socket.write(
        "GET / HTTP/1.1\r\nHost: a\r\n\r\n".repeat(5) + "GET / HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n",
      );
      const bytes = Buffer.concat(await socket.toArray());
      log(bytes.length, Bun.hash.crc32(bytes));
    }
  },
  async hostOfUpgrade() {
    class Options {
      #ca = ca;
      get ca() {
        return this.#ca;
      }
    }
    // The certificate is for localhost and the first of these addresses.
    for (const hostname of [host, "127.0.0.2", "localhost"]) {
      const server = tls.createServer({ key, cert }, socket =>
        socket.on("error", nothing).end("for " + socket.servername),
      );
      const port = await portOf(server, hostname === "localhost" ? host : hostname);
      const names = [
        { serverName: "b.a.test" },
        { servername: "other.test" },
        { serverName: "" },
        { serverName: null },
      ];
      for (const options of [
        ...[true, Object.freeze({ ca }), new Options(), ...names.map(name => ({ ca, ...name }))].map(tls => ({ tls })),
        { secureContext: tls.createSecureContext({ ca }).context },
      ]) {
        const { promise, resolve } = Promise.withResolvers();
        const socket = { data: (_, bytes) => resolve(String(bytes)), close: () => resolve("refused"), error: nothing };
        (await Bun.connect({ hostname, port, socket: { data: nothing } })).upgradeTLS({ ...options, socket });
        log(hostname, await promise);
      }
    }
  },
  async halfOpenUpgrade() {
    const server = tls.createServer({ key, cert, allowHalfOpen: true });
    const port = await portOf(server);
    const raw = await Bun.connect({ hostname: host, port, allowHalfOpen: true, socket: { data: nothing } });
    raw.upgradeTLS({ tls: { ca }, socket: { data: nothing, end: socket => setImmediate(() => socket.end("late")) } });
    const [accepted] = await once(server, "secureConnection");
    log(String(await accepted.end().toArray()));
  },
  async optionsOfInput() {
    const [url, proxy] = [await portOf(answering("direct")), await portOf(answering("proxy"))].map(
      port => "http://" + host + ":" + port,
    );
    for (const none of [null, "", false])
      log(await textOf(fetch({ url, proxy: { url: proxy, respectNoProxy: false } }, { proxy: none })));
    const port = await portOf(https.createServer({ key, cert }, (_, response) => response.end("trusted")));
    for (const none of [null, false, {}])
      log(await textOf(fetch({ url: "https://localhost:" + port, tls: { ca } }, { tls: none })));
  },
  async optionsOfSession() {
    const [url, headers, sessions] = [new URL("http://" + host), {}, []];
    for (const name of ["first", "second"]) {
      [url.port, headers.mark] = [await portOf(answering(name)), name];
      sessions.push(new Bun.FetchSession({ proxy: url }), new Bun.FetchSession({ proxy: { url, headers } }));
    }
    for (const session of sessions) log(await textOf(session.fetch("http://a.test/")));
    const port = await portOf(https.createServer({ key, cert }, (_, response) => response.end("trusted")));
    for (const wrap of [bytes => bytes, bytes => bytes.buffer, bytes => [new DataView(bytes.buffer)]]) {
      const secret = new TextEncoder().encode(key);
      const session = new Bun.FetchSession({ tls: { ca, cert, key: wrap(secret) } });
      (secret.fill(0), log(await textOf(session.fetch("https://localhost:" + port))));
    }
  },
  async falseLengths() {
    let bytes;
    const server = http.createServer(({ url }, response) => {
      response.sendDate = false;
      url === "/write" ? (response.write(bytes), response.end()) : response.end(bytes);
    });
    const port = await portOf(server);
    for (const { prototype } of [Uint8Array, Buffer])
      for (const length of [30000, 200000])
        for (const path of ["/write", "/end"]) {
          bytes = new Uint8Array(70000).fill(122);
          Object.setPrototypeOf(bytes, Object.create(prototype, { length: { get: () => length } }));
          const socket = net.connect(port, host).setEncoding("latin1");
          socket.write(`GET ${path} HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n`);
          const text = (await socket.toArray()).join("");
          log(text.length, text.replaceAll("z", "").slice(0, 120));
        }
  },
  async endOfBodyWithSignal() {
    const url = `http://${host}:${await portOf(answering("text"))}`;
    for (const waits of [false, true]) {
      const controller = new AbortController();
      const reader = (await fetch(url, { signal: controller.signal })).body.getReader();
      const outcomes = [(await reader.read()).value.length];
      if (waits) reader.closed.then(() => outcomes.push("closed"), nothing);
      await new Promise(setImmediate);
      controller.abort();
      log(outcomes, await reader.read().catch(error => error.name));
    }
  },
  async emptyJSON() {
    let waiting;
    const server = http.createServer(({ url }, response) => {
      if (url === "/late") (waiting = response).flushHeaders();
      else ((response.statusCode = +url.slice(1)), response.end());
    });
    const origin = `http://${host}:${await portOf(server)}/`;
    for (const path of ["200", "204", "404", "late"]) {
      const parsed = (await fetch(origin + path)).json();
      waiting?.end();
      log(path, await parsed.catch(error => error.name));
    }
    log(await new Response("").json().catch(error => error.name));
  },
  async inheritedNames() {
    Object.prototype.isHttp = Object.prototype.interned = 1;
    for (const module of [http, https]) {
      const server = module.createServer(module === http ? {} : { key, cert }, (_, response) => response.end("text"));
      const request = module.get({ host, port: await portOf(server), ca, agent: false });
      const closed = once(request, "close");
      log(String(await (await once(request, "response"))[0].toArray()), await closed);
    }
  },
};
if (process.argv[2]) CASES[process.argv[2]]().then(() => process.exit());
else console.log(Object.keys(CASES).join());
