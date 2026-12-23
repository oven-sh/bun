import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, bunRun, isLinux, tempDir, tls as validCert } from "harness";
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import { createReadStream, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import net from "node:net";
import { join } from "node:path";
import { pipeline } from "node:stream";
import tls from "node:tls";

function listen(server: http.Server): Promise<number> {
  const { promise, resolve, reject } = Promise.withResolvers<number>();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
  return promise;
}

// Resolves with everything the server wrote back to a bare HTTP/1.1 request.
function plaintextRequest(port: number): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>();
  let received = "";
  const socket = net.connect(port, "127.0.0.1", () => {
    socket.write("GET /secret HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
  });
  socket.on("data", chunk => (received += chunk.toString("latin1")));
  socket.on("error", () => {});
  socket.on("close", () => resolve(received));
  return promise;
}

function tlsRequest(port: number): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>();
  let received = "";
  const socket = tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false }, () => {
    socket.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
  });
  socket.on("data", chunk => (received += chunk));
  socket.on("error", (err: NodeJS.ErrnoException) => resolve(String(err.code)));
  socket.on("close", () => resolve(received));
  return promise;
}

// Resolves with what a TLS client that sends no request sees first: "secureConnect", or the error code.
function tlsHandshake(port: number): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>();
  const socket = tls.connect({ port, host: "127.0.0.1", ca: validCert.cert }, () => {
    resolve("secureConnect");
    socket.destroy();
  });
  socket.on("error", (err: NodeJS.ErrnoException) => resolve(String(err.code)));
  return promise;
}

describe.concurrent("https.Server with no usable key and cert", () => {
  test.each<[string, (handler: http.RequestListener) => http.Server]>([
    ["createServer(requestListener)", handler => https.createServer(handler)],
    ["createServer({}, requestListener)", handler => https.createServer({}, handler)],
    ["createServer(undefined, requestListener)", handler => https.createServer(undefined as any, handler)],
    ["createServer({ key: undefined, cert: undefined })", handler => https.createServer({ key: undefined, cert: undefined }, handler)], // prettier-ignore
    ["createServer({ requestCert: true })", handler => https.createServer({ requestCert: true }, handler)],
    ["new https.Server({}, requestListener)", handler => new https.Server({}, handler)],
    ["https.Server(requestListener)", handler => (https.Server as any)(handler)],
  ])("%s is a TLS listener that refuses every connection", async (_label, createServer) => {
    let requests = 0;
    await using server = createServer((_req, res) => {
      requests++;
      res.end("SECRET");
    });
    const port = await listen(server);

    const cleartext = await plaintextRequest(port);
    expect(cleartext).not.toContain("HTTP/");
    expect(cleartext).not.toContain("SECRET");
    // A cleartext listener yields ERR_SSL_WRONG_VERSION_NUMBER or ECONNRESET here.
    expect(await tlsRequest(port)).toContain("_ALERT_");
    expect(requests).toBe(0);
  });
});

test("https.Server is its own class and still serves TLS only when it has a key and cert", async () => {
  expect(https.Server).not.toBe(http.Server);
  expect(http.createServer()).not.toBeInstanceOf(https.Server);
  await using server = https.createServer({ ...validCert }, (req, res) => res.end(`encrypted=${(req.socket as tls.TLSSocket).encrypted}`)); // prettier-ignore
  expect(server).toBeInstanceOf(https.Server);
  const port = await listen(server);

  expect(await plaintextRequest(port)).not.toContain("HTTP/");
  expect(await tlsRequest(port)).toEndWith("encrypted=true");
});

// https.Server extends tls.Server, and http.Server.prototype is not on its chain:
// https://github.com/nodejs/node/blob/v26.3.0/lib/https.js#L115-L122
test("https.Server extends tls.Server, not http.Server", () => {
  expect(Object.getPrototypeOf(https.Server.prototype)).toBe(tls.Server.prototype);
  expect(Object.getPrototypeOf(https.Server)).toBe(tls.Server);
  const server = https.createServer();
  expect([server instanceof http.Server, server instanceof tls.Server, server instanceof net.Server]).toEqual([false, true, true]); // prettier-ignore
  expect((https.Server as any)()).toBeInstanceOf(https.Server);
  // http.Server's methods are own properties of https.Server.prototype, so they shadow the net.Server handle versions.
  const httpMethods = Reflect.ownKeys(http.Server.prototype).filter(key => key !== "constructor");
  expect(httpMethods.filter(key => !Object.hasOwn(https.Server.prototype, key))).toEqual([]);
  expect(typeof Object.getOwnPropertyDescriptor(https.Server.prototype, "listening")?.get).toBe("function");
  // The net.Server and tls.Server members that an https server reaches without having run those constructors. A new
  // member that needs net.Server's handle state needs an http.Server version too.
  const parentKeys = [...Reflect.ownKeys(net.Server.prototype), ...Reflect.ownKeys(tls.Server.prototype)];
  const inherited = parentKeys.filter(key => key !== "constructor" && !Object.hasOwn(https.Server.prototype, key));
  expect(inherited.map(String).sort()).toEqual([
    "Symbol(::buntlsnativesecurecontextctor::)",
    "Symbol(kArmHandshakeTimeout)",
    "Symbol(kClusterFauxListen)",
    "Symbol(kForeignListener)",
    "Symbol(kRealListen)",
    "getsockname",
  ]);
});

test.concurrent.each([
  ["an assignment to https.Server stays after createServer()", "https.Server = Mine; https.createServer();"],
  ["Object.freeze(https) before the first read of Server", "Object.freeze(https); Mine = https.Server;"],
])("%s", async (_label, statement) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
const https = require("node:https");
let Mine = class Mine {};
${statement}
const server = https.createServer();
console.log(https.Server === Mine, Object.getPrototypeOf(Object.getPrototypeOf(server)) === require("node:tls").Server.prototype);
`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr }).toEqual({ stdout: "true true\n", stderr: "" });
  expect(exitCode).toBe(0);
});

test("the ESM named import of https.Server is the linked class", async () => {
  // The export is an accessor that the module loader reads on the first binding.
  using dir = tempDir("https-server-esm", {
    "index.mjs": `
import { Server, createServer } from "node:https";
import https from "node:https";
import tls from "node:tls";
class Mine extends Server {}
const mine = new Mine();
console.log(Server === https.Server, mine instanceof tls.Server, createServer() instanceof Server, Object.getPrototypeOf(Server) === tls.Server);
`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "index.mjs"], env: bunEnv, cwd: String(dir), stdout: "pipe", stderr: "pipe" }); // prettier-ignore
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr }).toEqual({ stdout: "true true true true\n", stderr: "" });
  expect(exitCode).toBe(0);
});

// A wrapper of http.Server.prototype.emit must not be reachable through https.Server.prototype: a library that wraps
// both (OpenTelemetry through shimmer) unwraps what it finds there first, and that removed the http wrapper.
// https://github.com/oven-sh/bun/issues/46567
describe.concurrent("wrapping Server.prototype.emit on node:http and node:https", () => {
  test.each([
    ["http first", "http", "https"],
    ["https first", "https", "http"],
  ])("%s: the http wrapper sees the request", async (_label, first, second) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
const mods = { http: require("node:http"), https: require("node:https") };
function wrapEmit(proto, label) {
  if (proto.emit.__unwrap) proto.emit.__unwrap();
  const original = proto.emit;
  const wrapped = function (event, ...args) {
    if (event === "request") console.log(label + " wrapper saw the request");
    return original.call(this, event, ...args);
  };
  wrapped.__unwrap = () => { if (proto.emit === wrapped) proto.emit = original; };
  proto.emit = wrapped;
}
wrapEmit(mods[${JSON.stringify(first)}].Server.prototype, ${JSON.stringify(first)});
wrapEmit(mods[${JSON.stringify(second)}].Server.prototype, ${JSON.stringify(second)});
const server = mods.http.createServer((req, res) => res.end("ok"));
server.listen(0, "127.0.0.1", async () => {
  await fetch("http://127.0.0.1:" + server.address().port + "/");
  console.log("done");
  server.close();
});
`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "http wrapper saw the request\ndone\n", stderr: "" });
    expect(exitCode).toBe(0);
  });
});

test("node:https loads with a polluted Object.prototype", async () => {
  // The copied http.Server descriptors have no prototype, so an inherited `get` does not make them accessors.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
Object.prototype.get = function () {};
Object.prototype.set = function () {};
const https = require("node:https");
const server = https.createServer();
console.log(typeof server.listen, typeof server.close, server.listening);
`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr }).toEqual({ stdout: "function function false\n", stderr: "" });
  expect(exitCode).toBe(0);
});

test("loading node:https does not load node:tls until Server is read", async () => {
  // https.Server is set up on first read because its parent class lives in node:tls.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
const { heapStats } = require("bun:jsc");
const count = () => { Bun.gc(true); return heapStats().objectCount; };
const https = require("node:https");
const before = count();
https.Server;
const afterServer = count();
require("node:tls");
const afterTls = count();
console.log(JSON.stringify({ serverReadLoadsTls: afterServer - before > 500, tlsAlreadyLoaded: afterTls - afterServer < 200 }));
`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr }).toEqual({
    stdout: JSON.stringify({ serverReadLoadsTls: true, tlsAlreadyLoaded: true }),
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

// Bun only: Node's http.Server ignores key and cert. Deployments rely on this, it must never become cleartext.
test.skipIf(!process.versions.bun).each<[string, () => object]>([
  ["key and cert", () => ({ ...validCert })],
  ["key, cert and ca", () => ({ ...validCert, ca: validCert.cert })],
])("http.createServer() with %s serves TLS and never cleartext", async (_label, options) => {
  await using server = http.createServer(options(), (req, res) => res.end(`encrypted=${(req.socket as tls.TLSSocket).encrypted}`)); // prettier-ignore
  const port = await listen(server);

  expect(await plaintextRequest(port)).not.toContain("HTTP/");
  expect(await tlsRequest(port)).toEndWith("encrypted=true");
});

describe("new https.Server() applies the ALPN defaults of createServer()", () => {
  function wire(protocols: string[]) {
    const out = {} as { ALPNProtocols: Buffer };
    (tls as any).convertALPNProtocols(protocols, out);
    return out.ALPNProtocols;
  }

  test("defaults ALPNProtocols to http/1.1", () => {
    const server = new https.Server() as https.Server & { ALPNProtocols?: Buffer; ALPNCallback?: unknown };
    expect(server.ALPNProtocols).toEqual(wire(["http/1.1"]));
    expect(server.ALPNCallback).toBeUndefined();
  });

  test("keeps an explicit ALPNProtocols", () => {
    const server = new https.Server({ ALPNProtocols: ["h2", "http/1.1"] }) as https.Server & { ALPNProtocols?: Buffer };
    expect(server.ALPNProtocols).toEqual(wire(["h2", "http/1.1"]));
  });

  test("stores ALPNCallback and skips the default protocol list", () => {
    const ALPNCallback = () => "http/1.1";
    const server = new https.Server({ ALPNCallback }) as https.Server & { ALPNProtocols?: Buffer; ALPNCallback?: unknown }; // prettier-ignore
    expect(server.ALPNCallback).toBe(ALPNCallback);
    expect(server.ALPNProtocols).toBeUndefined();
  });
});

// Every row is Node v26.3.0's.
describe.concurrent("a listening https.Server negotiates ALPN like a tls.Server", () => {
  type Options = Pick<tls.TlsOptions, "ALPNProtocols" | "ALPNCallback">;
  const refused = "ERR_SSL_TLSV1_ALERT_NO_APPLICATION_PROTOCOL";
  test.each<[string, Options, string[] | undefined, string | false]>([
    ["the default list, no offer", {}, undefined, false],
    ["the default list, h2 and http/1.1", {}, ["h2", "http/1.1"], "http/1.1"],
    ["the default list, h2 only", {}, ["h2"], refused],
    ["its own list, in the server's order", { ALPNProtocols: ["foo", "http/1.1"] }, ["http/1.1", "foo"], "foo"],
    ["its own list, nothing in common", { ALPNProtocols: ["foo"] }, ["http/1.1"], refused],
    ["ALPNCallback", { ALPNCallback: () => "http/1.1" }, ["h2", "http/1.1"], "http/1.1"],
    ["ALPNCallback that returns undefined", { ALPNCallback: () => undefined }, ["http/1.1"], refused],
  ])("%s", async (_label, options, ALPNProtocols, expected) => {
    const seen: unknown[] = [];
    await using server = https.createServer({ ...validCert, ...options }, (req, res) => {
      seen.push((req.socket as tls.TLSSocket).alpnProtocol);
      res.end();
    });
    server.on("tlsClientError", () => {});
    const { promise, resolve } = Promise.withResolvers<string | false | null>();
    const client = tls.connect(
      { port: await listen(server), host: "127.0.0.1", ca: validCert.cert, ALPNProtocols },
      () => {
        client.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
        client.resume();
      },
    );
    client.on("error", (err: NodeJS.ErrnoException) => resolve(String(err.code)));
    client.on("close", () => resolve(client.alpnProtocol));
    expect({ client: await promise, server: seen }).toEqual({
      client: expected,
      server: expected === refused ? [] : [expected],
    });
  });
});

// Every event is Node v26.3.0's.
describe.concurrent("a listening https.Server emits the events of a tls.Server", () => {
  test("'keylog' with the connection's TLSSocket", async () => {
    const lines: { label: string; socket: boolean }[] = [];
    await using server = https.createServer(validCert, (_req, res) => res.end());
    server.on("keylog", (line: Buffer, socket) =>
      lines.push({ label: line.toString("latin1").split(" ")[0], socket: socket instanceof tls.TLSSocket }),
    );
    const { promise: closed, resolve: onClosed } = Promise.withResolvers<void>();
    const options = {
      port: await listen(server),
      host: "127.0.0.1",
      ca: validCert.cert,
      maxVersion: "TLSv1.2",
    } as const;
    const client = tls.connect(options, () => {
      client.end("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
      client.resume();
    });
    client.on("error", () => {}).on("close", () => onClosed());
    await closed;
    expect(lines).toEqual([{ label: "CLIENT_RANDOM", socket: true }]);
  });

  test.each(["server", "socket", "server, whose emit() returns nothing,"])(
    "every 'keylog' line of TLS 1.3 if only the %s listens",
    async who => {
      const labels: string[] = [];
      const onLine = (line: Buffer) => void labels.push(line.toString("latin1").split(" ")[0]);
      await using server = https.createServer(validCert, (_req, res) => res.end());
      if (who === "socket") server.on("connection", socket => socket.on("keylog", onLine));
      else server.on("keylog", onLine);
      if (who.includes("emit")) {
        const emit = server.emit;
        server.emit = ((...args: any[]) => void emit.apply(server, args as any)) as any;
      }
      const client = tls.connect({ port: await listen(server), host: "127.0.0.1", ca: validCert.cert });
      client.resume().write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
      await once(client, "close");
      expect(labels.sort()).toEqual([
        "CLIENT_HANDSHAKE_TRAFFIC_SECRET",
        "CLIENT_TRAFFIC_SECRET_0",
        "EXPORTER_SECRET",
        "SERVER_HANDSHAKE_TRAFFIC_SECRET",
        "SERVER_TRAFFIC_SECRET_0",
      ]);
    },
  );

  test("an accepted socket needs no TLS context besides the server's", async () => {
    const script = `
      const { sslCtxLiveCount } = require("bun:internal-for-testing");
      const server = require("node:https").createServer(${JSON.stringify(validCert)});
      server.listen(0, "127.0.0.1", () => {
        const before = sslCtxLiveCount();
        server.on("connection", () => (console.log(sslCtxLiveCount() - before), process.exit(0)));
        require("node:net").connect(server.address().port, "127.0.0.1").write("x");
      });`;
    expect(await bunRun(["-e", script])).toSpawn("0");
  });

  test("'clientError' and 'tlsClientError' for a peer that doesn't speak TLS", async () => {
    const events: string[] = [];
    await using server = https.createServer(validCert, () => expect.unreachable());
    server.on("clientError", (err: NodeJS.ErrnoException, socket) => {
      events.push(`clientError ${err.code}`);
      socket.destroy();
    });
    server.on("tlsClientError", (err: NodeJS.ErrnoException) => events.push(`tlsClientError ${err.code}`));
    expect(await plaintextRequest(await listen(server))).toBe("");
    expect(events).toEqual(["clientError ERR_SSL_HTTP_REQUEST", "tlsClientError ERR_SSL_HTTP_REQUEST"]);
  });
});

describe("https.createServer forwards every TLS server option", () => {
  const read = (name: string) => readFileSync(join(import.meta.dirname, "../test/fixtures/keys", name), "utf8");
  // ca2 signs agent3 and agent4; ca2-crl-agent3.pem revokes agent3 only.
  const mtls = {
    key: read("agent1-key.pem"),
    cert: read("agent1-cert.pem"),
    ca: read("ca2-cert.pem"),
    crl: read("ca2-crl-agent3.pem"),
    requestCert: true,
  };

  function verdict(req: http.IncomingMessage, res: http.ServerResponse) {
    const { authorized, authorizationError } = req.socket as tls.TLSSocket;
    res.end(`authorized=${authorized} error=${authorizationError}`);
  }

  function get(port: number, agent: string, options?: https.RequestOptions) {
    const { promise, resolve } = Promise.withResolvers<string>();
    const req = https.get(
      {
        host: "127.0.0.1",
        port,
        key: read(`${agent}-key.pem`),
        cert: read(`${agent}-cert.pem`),
        rejectUnauthorized: false,
        agent: false,
        ...options,
      },
      res => {
        let body = "";
        res.on("data", chunk => (body += chunk)).on("end", () => resolve(body));
      },
    );
    req.on("error", () => resolve("refused"));
    return promise;
  }

  function handshake(port: number, options: tls.ConnectionOptions) {
    const { promise, resolve } = Promise.withResolvers<string>();
    const client = tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false, ...options }, () => {
      resolve(client.getCipher().name);
      client.destroy();
    });
    client.on("error", (err: NodeJS.ErrnoException) => resolve(String(err.code)));
    return promise;
  }

  test.each(["TLSv1.2", "TLSv1.3"] as const)("refuses a client certificate the crl revokes on %s", async version => {
    let requests = 0;
    await using server = https.createServer({ ...mtls, minVersion: version, maxVersion: version }, (req, res) => {
      requests++;
      verdict(req, res);
    });
    const port = await listen(server);

    expect(await get(port, "agent3")).toBe("refused");
    expect(requests).toBe(0);
    expect(await get(port, "agent4")).toBe("authorized=true error=null");
  });

  test("reports CERT_REVOKED on req.socket when rejectUnauthorized is false", async () => {
    await using server = https.createServer({ ...mtls, crl: [mtls.crl], rejectUnauthorized: false }, verdict);
    const port = await listen(server);

    expect(await get(port, "agent3")).toBe("authorized=false error=CERT_REVOKED");
    expect(await get(port, "agent4")).toBe("authorized=true error=null");
  });

  test("restricts the key-share groups to ecdhCurve, or to tls.DEFAULT_ECDH_CURVE", async () => {
    const saved = tls.DEFAULT_ECDH_CURVE;
    await using explicit = https.createServer({ ...validCert, ecdhCurve: "P-384" });
    tls.DEFAULT_ECDH_CURVE = "P-384";
    try {
      await using fallback = https.createServer({ ...validCert });
      for (const server of [explicit, fallback]) {
        const port = await listen(server);
        expect(await handshake(port, { ecdhCurve: "X25519" })).toContain("HANDSHAKE_FAILURE");
        expect(await handshake(port, { ecdhCurve: "P-384" })).toStartWith("TLS_");
      }
    } finally {
      tls.DEFAULT_ECDH_CURVE = saved;
    }
  });

  test("signs the handshake with sigalgs only", async () => {
    await using server = https.createServer({ ...validCert, sigalgs: "rsa_pss_rsae_sha512" });
    const port = await listen(server);

    expect(await handshake(port, { sigalgs: "rsa_pss_rsae_sha256" })).toContain("HANDSHAKE_FAILURE");
    expect(await handshake(port, { sigalgs: "rsa_pss_rsae_sha512" })).toStartWith("TLS_");
  });

  test("honors the server cipher order unless honorCipherOrder is false", async () => {
    const aes256 = "ECDHE-RSA-AES256-GCM-SHA384";
    const aes128 = "ECDHE-RSA-AES128-GCM-SHA256";
    async function negotiated(honorCipherOrder: boolean | undefined) {
      await using server = https.createServer({ ...validCert, ciphers: `${aes256}:${aes128}`, honorCipherOrder });
      return await handshake(await listen(server), { ciphers: `${aes128}:${aes256}`, maxVersion: "TLSv1.2" });
    }
    expect(await negotiated(undefined)).toBe(aes256);
    expect(await negotiated(false)).toBe(aes128);
  });

  test("takes TLS 1.3 suite names in ciphers", async () => {
    const aes256 = "ECDHE-RSA-AES256-GCM-SHA384";
    await using only13 = https.createServer({ ...validCert, ciphers: "TLS_AES_256_GCM_SHA384" });
    await using mixed = https.createServer({ ...validCert, ciphers: `TLS_AES_256_GCM_SHA384:${aes256}` });
    const only13Port = await listen(only13);
    const mixedPort = await listen(mixed);

    expect(await handshake(only13Port, {})).toStartWith("TLS_");
    expect(await handshake(only13Port, { maxVersion: "TLSv1.2" })).toContain("_ALERT_");
    expect(await handshake(mixedPort, {})).toStartWith("TLS_");
    expect(await handshake(mixedPort, { maxVersion: "TLSv1.2" })).toBe(aes256);
  });

  test("takes a key as [{ pem, passphrase }]", async () => {
    const pem = readFileSync(join(import.meta.dirname, "fixtures", "cert.encrypted.key"), "utf8");
    const cert = readFileSync(join(import.meta.dirname, "fixtures", "cert.pem"), "utf8");
    await using server = https.createServer({ key: [{ pem, passphrase: "testpassword" }], cert });
    expect(await handshake(await listen(server), {})).toStartWith("TLS_");
  });

  test("sends sessionTimeout as the ticket lifetime", async () => {
    await using server = https.createServer({ ...validCert, sessionTimeout: 1234 });
    const port = await listen(server);
    const startedAt = Math.floor(Date.now() / 1000);
    const client = tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false, maxVersion: "TLSv1.2" });
    await once(client, "secureConnect");
    // BoringSSL subtracts the whole seconds elapsed since the ClientHello from the ticket lifetime.
    const boundaries = Math.floor(Date.now() / 1000) - startedAt;
    const session = client.getSession()!.toString("hex");
    client.destroy();
    // SSL_SESSION ::= ... ticketLifetimeHint [9] INTEGER
    const [, lifetime] = session.match(/a9040202(....)/) ?? [];
    expect(parseInt(lifetime, 16)).toBeWithin(1234 - boundaries, 1235);
  });

  test.each([
    ["ecdhCurve", "not-a-curve", "ERR_CRYPTO_OPERATION_FAILED"],
    ["sessionTimeout", -1, "ERR_OUT_OF_RANGE"],
    ["sigalgs", "", "ERR_INVALID_ARG_VALUE"],
    ["crl", 42, "ERR_INVALID_ARG_TYPE"],
    ["crl", "not a crl", "ERR_CRYPTO_OPERATION_FAILED"],
    ["ciphers", "no-such-cipher", "ERR_SSL_NO_CIPHER_MATCH"],
    ["minVersion", "TLSv9", "ERR_TLS_INVALID_PROTOCOL_VERSION"],
  ])("throws on an invalid %s: %p like tls.createServer", (name, value, code) => {
    expect(() => https.createServer({ ...validCert, [name]: value })).toThrow(expect.objectContaining({ code }));
    expect(() => https.createServer({ [name]: value })).toThrow(expect.objectContaining({ code }));
  });

  test.each([
    // BoringSSL has no DHE suites to apply it to.
    ["dhparam", "auto"],
    // tls.Server#setSecureContext() drops these when they are falsy.
    ["clientCertEngine", 0],
    ["clientCertEngine", ""],
    ["ciphers", 0],
    ["sessionTimeout", false],
    ["ticketKeys", ""],
    ["crl", ""],
    ["crl", 0],
    ["ca", ""],
    ["ca", 0],
    ["passphrase", 0],
  ])("listens with %s: %p like Node", async (name, value) => {
    await using server = https.createServer({ ...validCert, [name]: value });
    expect(await handshake(await listen(server), {})).toStartWith("TLS_");
    if (!process.versions.bun) return;
    await using viaHttp = http.createServer({ ...validCert, [name]: value } as http.ServerOptions);
    expect(await handshake(await listen(viaHttp), {})).toStartWith("TLS_");
  });

  // OpenSSL has X448, so Node listens. BoringSSL cannot apply the list as written.
  test.skipIf(!process.versions.bun)(
    "throws on an ecdhCurve that names a group BoringSSL lacks, like tls.createServer",
    () => {
      const error = expect.objectContaining({ code: "ERR_CRYPTO_OPERATION_FAILED" });
      expect(() => tls.createServer({ ...validCert, ecdhCurve: "X448:prime256v1" })).toThrow(error);
      expect(() => https.createServer({ ...validCert, ecdhCurve: "X448:prime256v1" })).toThrow(error);
    },
  );

  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1384
  describe("builds the TLS context in the constructor", () => {
    // ca1 signs agent1. ca2 signs agent3 and agent4.
    const ca1 = read("ca1-cert.pem");
    const identity = { key: read("agent1-key.pem"), cert: read("agent1-cert.pem") };
    const verified = { ca: ca1, servername: "agent1", rejectUnauthorized: true };

    type Construct = (options: https.ServerOptions, listener?: http.RequestListener) => http.Server;
    const constructors: [string, Construct][] = [
      ["https.createServer()", (options, listener) => https.createServer(options, listener)],
      ["new https.Server()", (options, listener) => new https.Server(options, listener)],
    ];
    // Node's http.Server ignores TLS options.
    if (process.versions.bun) {
      constructors.push(["http.createServer()", (options, listener) => http.createServer(options as {}, listener)]);
    }

    test.each(constructors)("%s ignores changes to its options after it returns", async (_label, construct) => {
      const ca = [ca1];
      const key = Buffer.from(identity.key);
      let requests = 0;
      await using server = construct({ key, cert: identity.cert, ca, requestCert: true }, (req, res) => {
        requests++;
        verdict(req, res);
      });
      ca.push(mtls.ca);
      key.fill(0);
      const port = await listen(server);

      expect(await get(port, "agent4", verified)).toBe("refused");
      expect(requests).toBe(0);
      expect(await get(port, "agent1", verified)).toBe("authorized=true error=null");
    });

    test.each(constructors)("%s throws on a key or certificate that BoringSSL rejects", (_label, construct) => {
      function thrown(options: https.ServerOptions) {
        try {
          construct(options);
        } catch (error) {
          return (error as NodeJS.ErrnoException).code;
        }
      }
      const encrypted = {
        key: readFileSync(join(import.meta.dirname, "fixtures", "cert.encrypted.key"), "utf8"),
        cert: readFileSync(join(import.meta.dirname, "fixtures", "cert.pem"), "utf8"),
      };
      const mismatched = { key: read("agent3-key.pem"), cert: identity.cert };

      expect({
        mismatched: thrown(mismatched),
        certificate: thrown({ key: identity.key, cert: "not a certificate" }),
        wrongPassphrase: thrown({ ...encrypted, passphrase: "wrong" }),
        // Node validates the HTTP options first.
        httpOption: thrown({ ...mismatched, headersTimeout: "soon" as any }),
      }).toEqual({
        mismatched: "ERR_OSSL_X509_KEY_VALUES_MISMATCH",
        certificate: "ERR_OSSL_PEM_NO_START_LINE",
        wrongPassphrase: "ERR_OSSL_BAD_DECRYPT",
        httpOption: "ERR_INVALID_ARG_TYPE",
      });
    });

    test("can't listen in cleartext after the constructor threw", async () => {
      function Legacy(this: https.Server, options: https.ServerOptions) {
        try {
          (https.Server as any).call(this, options);
        } catch {}
      }
      Object.setPrototypeOf(Legacy.prototype, https.Server.prototype);
      const legacy: https.Server = new (Legacy as any)({ key: read("agent3-key.pem"), cert: identity.cert });
      const { promise, resolve } = Promise.withResolvers<string>();
      legacy.on("error", () => resolve("error"));
      legacy.listen(0, "127.0.0.1", () => resolve("listening"));
      try {
        expect(await promise).toBe("error");
      } finally {
        legacy.close();
      }
    });

    test("applies tls.DEFAULT_MIN_VERSION", async () => {
      const saved = tls.DEFAULT_MIN_VERSION;
      tls.DEFAULT_MIN_VERSION = "TLSv1.3";
      try {
        await using server = https.createServer(identity);
        tls.DEFAULT_MIN_VERSION = saved;
        const port = await listen(server);
        expect(await handshake(port, { ...verified, maxVersion: "TLSv1.2" })).toContain("PROTOCOL_VERSION");
        expect(await handshake(port, verified)).toStartWith("TLS_");
      } finally {
        tls.DEFAULT_MIN_VERSION = saved;
      }
    });

    test("resumes a session across close() and a second listen()", async () => {
      await using server = https.createServer(identity);
      async function connect(port: number, session?: Buffer) {
        const client = tls.connect({ port, host: "127.0.0.1", ...verified, maxVersion: "TLSv1.2", session });
        await once(client, "secureConnect");
        return client;
      }
      const first = await connect(await listen(server));
      const session = first.getSession()!;
      first.destroy();
      server.close();
      await once(server, "close");

      const second = await connect(await listen(server), session);
      const reused = second.isSessionReused();
      second.destroy();
      expect(reused).toBe(true);
    });

    // The default CA list is process-wide and can't be restored.
    test("verifies client certificates against tls.setDefaultCACertificates()", async () => {
      const script = `
        const https = require("node:https"), tls = require("node:tls"), fs = require("node:fs");
        const read = name => fs.readFileSync(process.env.KEYS + "/" + name, "utf8");
        tls.setDefaultCACertificates([read("ca2-cert.pem")]);
        const server = https.createServer(
          { key: read("agent1-key.pem"), cert: read("agent1-cert.pem"), requestCert: true, rejectUnauthorized: false },
          (req, res) => res.end("authorized=" + req.socket.authorized),
        );
        server.listen(0, "127.0.0.1", () => {
          https.get({
            port: server.address().port, host: "127.0.0.1", servername: "agent1", ca: read("ca1-cert.pem"), agent: false,
            key: read("agent4-key.pem"), cert: read("agent4-cert.pem"),
          }, res => res.on("data", chunk => console.log(String(chunk))).on("end", () => server.close()));
        });
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: { ...bunEnv, KEYS: join(import.meta.dirname, "../test/fixtures/keys") },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "authorized=true\n", stderr: "", exitCode: 0 });
    });
  });
});

// Node needs the listener, so it answers only where it gets called. Here a server whose event has no listener at all has always answered.
describe.concurrent.each([
  ["http", "connection"],
  ["https", "connection"],
  ["https", "secureConnection"],
] as const)("an %s server without its own '%s' listener", (protocol, event) => {
  type Hand = (socket: net.Socket) => void;
  test.each<[string, ((socket: net.Socket, hand: Hand) => void) | undefined]>([
    ["removed", undefined],
    ["called at once", (socket, hand) => hand(socket)],
    ["called later", (socket, hand) => void setImmediate(hand, socket)],
    [
      "called after a look at the first byte",
      (socket, hand) =>
        void socket.once("readable", () => {
          socket.unshift(socket.read(1));
          hand(socket);
        }),
    ],
  ])("answers, reports and closes: %s", async (_, replacement) => {
    const timeouts: number[] = [];
    const onRequest: http.RequestListener = (req, res) => {
      timeouts.push(req.socket.listenerCount("timeout"));
      res.end("ok");
    };
    const server = protocol === "http" ? http.createServer(onRequest) : https.createServer(validCert, onRequest);
    const own = server.listeners(event);
    server.removeAllListeners(event);
    if (replacement) {
      server.on(event, socket => replacement(socket, socket => own.forEach(listener => listener.call(server, socket))));
    }
    const port = await listen(server);

    const client =
      protocol === "http"
        ? net.connect(port, "127.0.0.1")
        : tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
    client.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
    const [response] = await once(client, "data");
    expect(String(response)).toEndWith("\r\n\r\nok");
    expect(timeouts).toEqual([1]);

    client.write("not http\r\n\r\n");
    const [error] = await once(server, "clientError");
    expect(error.code).toBe("HPE_INVALID_METHOD");

    client.on("error", () => {});
    server.closeAllConnections();
    await new Promise(resolve => client.once("close", resolve));
    await once(server.close(), "close");
  });
});

test.concurrent.each(["http", "https"])("an %s server answers after a prepended listener threw", async protocol => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const module = require("node:${protocol}");
      process.on("uncaughtException", err => console.log(err.message));
      const server = module.createServer(${protocol === "https" ? JSON.stringify(validCert) : "{}"}, (req, res) => res.end("ok"));
      for (const event of ["connection", "secureConnection"]) server.prependListener(event, () => { throw new Error(event); });
      server.listen(0, "127.0.0.1", () => {
        module.get({ port: server.address().port, host: "127.0.0.1", rejectUnauthorized: false, agent: false }, res => {
          res.on("data", chunk => console.log(String(chunk))).on("end", () => server.close());
        });
      });`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: protocol === "https" ? "connection\nsecureConnection\nok\n" : "connection\nok\n",
    stderr: "",
    exitCode: 0,
  });
});

// Both give the server an emit that is not EventEmitter.prototype.emit. It answers all the same.
test.concurrent.each([
  ["http", "connection", "events.captureRejections"],
  ["http", "connection", "a wrapper of server.emit"],
  ["https", "secureConnection", "events.captureRejections"],
  ["https", "secureConnection", "a wrapper of server.emit"],
])("an %s server without a '%s' listener answers under %s", async (protocol, event, under) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `if (${under === "events.captureRejections"}) require("node:events").captureRejections = true;
      const module = require("node:${protocol}");
      const server = module.createServer(${protocol === "https" ? JSON.stringify(validCert) : "{}"}, (req, res) => res.end("ok"));
      if (${under !== "events.captureRejections"}) {
        const emit = server.emit;
        server.emit = function () { return emit.apply(this, arguments); };
      }
      server.removeAllListeners("${event}");
      server.listen(0, "127.0.0.1", () => {
        module.get({ port: server.address().port, host: "127.0.0.1", rejectUnauthorized: false, agent: false }, res => {
          res.on("data", chunk => console.log(String(chunk))).on("end", () => server.close());
        });
      });`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
});

// The listener lists the connection, and then reads server.timeout. Bun: uWS parses the connection all the same, as it always has.
test.concurrent.each(["http", "https"])(
  "an %s server answers when its own listener throws part of the way",
  async protocol => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const module = require("node:${protocol}");
      process.on("uncaughtException", err => console.log(err.message));
      const server = module.createServer(${protocol === "https" ? JSON.stringify(validCert) : "{}"}, (req, res) => res.end("ok"));
      let reads = 0;
      Object.defineProperty(server, "timeout", { get() { throw new Error("timeout read " + ++reads); } });
      server.listen(0, "127.0.0.1", () => {
        module.get({ port: server.address().port, host: "127.0.0.1", rejectUnauthorized: false, agent: false }, res => {
          res.on("data", chunk => console.log(String(chunk))).on("end", () => server.close());
        });
      });`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "timeout read 1\nok\n", stderr: "", exitCode: 0 });
  },
);

// As in Node, the server's own listener attaches the parser. A program that put another listener in its place has the socket to itself
// until it calls the saved one. The expectations are Node v26.12.1's, but where a comment says "Bun".
describe.concurrent.each([
  ["http", "connection"],
  ["https", "secureConnection"],
] as const)("an %s server whose '%s' listener a program replaced", (protocol, event) => {
  const prefix = "PROXY TCP4 203.0.113.7 198.51.100.1 51234 443\r\n";
  const get = (path: string, close = true) =>
    `GET ${path} HTTP/1.1\r\nHost: x\r\n${close ? "Connection: close\r\n" : ""}\r\n`;
  type Hand = (socket: net.Socket) => void;

  function createServer(seen: string[]) {
    const onRequest: http.RequestListener = (req, res) => {
      seen.push(`${req.method} ${req.url}`);
      let body = "";
      req.on("data", chunk => (body += chunk)).on("end", () => res.end(`<${req.url}${body && " " + body}>`));
    };
    return protocol === "http" ? http.createServer(onRequest) : https.createServer(validCert, onRequest);
  }

  // A server with `replacement` in the place of its own listener, the requests that its handler gets, and what calls the saved listener.
  function replaceListener(replacement: (socket: net.Socket, hand: Hand) => void) {
    const seen: string[] = [];
    const server = createServer(seen);
    const saved = server.listeners(event);
    server.removeAllListeners(event);
    const hand: Hand = socket => saved.forEach(listener => listener.call(server, socket));
    server.on(event, (socket: net.Socket) => replacement(socket, hand));
    return { server, seen, hand };
  }

  const connect = (port: number) =>
    protocol === "http"
      ? net.connect(port, "127.0.0.1")
      : tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false });

  // Writes each text and awaits each function in between. Resolves at the close with the status codes and the bodies that arrived.
  function exchange(port: number, steps: (string | ((client: net.Socket) => unknown))[], end = false) {
    const { promise, resolve } = Promise.withResolvers<string>();
    const client = connect(port);
    let received = "";
    client.on("data", chunk => (received += chunk.toString("latin1")));
    client.on("error", () => {});
    client.on("close", () => {
      const parts = [...received.matchAll(/HTTP\/1\.1 (\d+)|<[^>]*>/g)];
      resolve(parts.map(part => part[1] ?? part[0]).join(" "));
    });
    client.once(protocol === "http" ? "connect" : "secureConnect", async () => {
      for (const step of steps) {
        if (typeof step === "function") await step(client);
        else client.write(step);
      }
      if (end) client.end();
    });
    return promise;
  }

  test.each(["data", "readable"] as const)(
    "a '%s' reader takes a prefix off the socket before the parser reads it",
    async reader => {
      let handed = Promise.withResolvers<void>();
      // Like a PROXY protocol gate: a connection that doesn't start with the prefix is destroyed.
      const { server, seen } = replaceListener((socket, hand) => {
        const take = (head: Buffer) => {
          const text = head.toString("latin1");
          if (!text.startsWith("PROXY ")) return void socket.destroy();
          socket.unshift(head.subarray(text.indexOf("\r\n") + 2));
          hand(socket);
          handed.resolve();
        };
        if (reader === "readable") return void socket.once("readable", () => take(socket.read()));
        socket.once("data", chunk => {
          socket.pause();
          take(chunk);
          socket.resume();
        });
      });
      const port = await listen(server);

      const answers = [await exchange(port, [prefix + get("/a")]), await exchange(port, [get("/b")])];
      // The request arrives when the saved listener has the socket.
      handed = Promise.withResolvers<void>();
      answers.push(await exchange(port, [prefix, () => handed.promise, get("/c")]));
      answers.push(await exchange(port, [prefix + get("/d", false), client => once(client, "data"), get("/e")]));
      answers.push(await exchange(port, [prefix + get("/f", false) + get("/g")]));
      const post = "POST /h HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nConnection: close\r\n\r\nHELLO";
      answers.push(await exchange(port, [prefix + post]));
      expect(answers).toEqual(["200 </a>", "", "200 </c>", "200 </d> 200 </e>", "200 </f> 200 </g>", "200 </h HELLO>"]);
      expect(seen).toEqual(["GET /a", "GET /c", "GET /d", "GET /e", "GET /f", "GET /g", "POST /h"]);
      await once(server.close(), "close");
    },
  );

  test("gets no parser while the saved listener is not called", async () => {
    let read = "";
    const { server, seen } = replaceListener(socket => {
      socket.on("data", chunk => (read += chunk));
      socket.on("end", () => socket.end());
    });
    const port = await listen(server);
    expect(await exchange(port, [get("/a", false)], true)).toBe("");
    expect({ read, seen }).toEqual({ read: get("/a", false), seen: [] });
    await once(server.close(), "close");
  });

  test.each(["at once", "in a tick", "in an immediate", "behind a promise"])(
    "answers when the saved listener is called %s",
    async when => {
      const { server, seen } = replaceListener((socket, hand) => {
        if (when === "at once") hand(socket);
        else if (when === "in a tick") process.nextTick(hand, socket);
        else if (when === "in an immediate") setImmediate(hand, socket);
        else void Promise.resolve(socket).then(hand);
      });
      const parsers: string[] = [];
      server.on("request", req => parsers.push(typeof (req.socket as any).parser.execute));
      const port = await listen(server);
      expect(await exchange(port, [get("/a")])).toBe("200 </a>");
      expect(seen).toEqual(["GET /a"]);
      // Bun: the native parser has the connection if the saved listener is called inside the event. Any later call gets Node's parser.
      expect(parsers).toEqual([when === "at once" ? "undefined" : "function"]);
      await once(server.close(), "close");
    },
  );

  // Bun: so it is for https too, where Node's handler runs twice.
  test("a second call of the saved listener adds no second parser", async () => {
    const { server, seen } = replaceListener((socket, hand) => {
      setImmediate(() => {
        hand(socket);
        hand(socket);
      });
    });
    const port = await listen(server);
    expect(await exchange(port, [get("/a")])).toBe("200 </a>");
    expect(seen).toEqual(["GET /a"]);
    await once(server.close(), "close");
  });

  test.each([
    ["inside the event", false],
    ["inside the event", true],
    ["later", false],
    ["later", true],
  ] as const)("another server that gets the socket %s answers (listening: %p)", async (when, listening) => {
    const otherSeen: string[] = [];
    const other = createServer(otherSeen);
    if (listening) await listen(other);
    const { server, seen } = replaceListener(socket => {
      if (when === "later") setImmediate(() => other.emit(event, socket));
      else other.emit(event, socket);
    });
    const port = await listen(server);
    expect(await exchange(port, [get("/a")])).toBe("200 </a>");
    expect({ seen, otherSeen }).toEqual({ seen: [], otherSeen: ["GET /a"] });
    if (listening) await once(other.close(), "close");
    await once(server.close(), "close");
  });

  test("a socket without a parser has no timeout, and no sweep of the server closes it", async () => {
    const held = Promise.withResolvers<net.Socket>();
    const state: Record<string, unknown> = {};
    const { server, hand } = replaceListener(socket => {
      state.parser = (socket as any).parser ?? null;
      state.timeout = socket.timeout ?? 0;
      state.timeoutListeners = socket.listenerCount("timeout");
      held.resolve(socket);
    });
    server.timeout = 60_000;
    const port = await listen(server);
    const answer = exchange(port, [get("/a")]);
    const socket = await held.promise;
    const counted = Promise.withResolvers<number>();
    server.getConnections((_, count) => counted.resolve(count));
    state.connections = await counted.promise;
    server.closeIdleConnections();
    server.closeAllConnections();
    state.destroyed = socket.destroyed;
    expect(state).toEqual({ parser: null, timeout: 0, timeoutListeners: 0, connections: 1, destroyed: false });

    hand(socket);
    expect(await answer).toBe("200 </a>");
    await once(server.close(), "close");
  });

  test("the parser reads below an encoding that the listener set", async () => {
    const handed = Promise.withResolvers<void>();
    const { server } = replaceListener((socket, hand) => {
      socket.setEncoding("utf8");
      // The first read is the line of the gate alone.
      socket.once("data", () => {
        socket.pause();
        hand(socket);
        socket.resume();
        handed.resolve();
      });
    });
    const bodies: string[] = [];
    server.on("request", req => {
      const chunks: Buffer[] = [];
      req.on("data", chunk => chunks.push(chunk)).on("end", () => bodies.push(Buffer.concat(chunks).toString("hex")));
    });
    const port = await listen(server);
    // No UTF-8: a decoder would make three bytes of each of the first two.
    const body = Buffer.from([0xff, 0xfe, 0x41]);
    const head = `POST /a HTTP/1.1\r\nHost: x\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`;
    const answer = await exchange(port, [prefix, () => handed.promise, head, client => void client.write(body)]);
    expect({ status: answer.split(" ")[0], bodies }).toEqual({ status: "200", bodies: ["fffe41"] });
    await once(server.close(), "close");
  });

  // Bun: the connection fails. Node's parser fails an assertion, which ends the process.
  test("a string that the socket decoded before the parser had it is no input for the parser", async () => {
    const { server, seen } = replaceListener((socket, hand) => {
      socket.setEncoding("utf8");
      socket.once("readable", () => hand(socket));
    });
    const errors: string[] = [];
    server.on("clientError", (error: NodeJS.ErrnoException, socket) => {
      errors.push(error.code!);
      socket.destroy();
    });
    const port = await listen(server);
    expect(await exchange(port, [get("/a")])).toBe("");
    expect({ errors, seen }).toEqual({ errors: ["ERR_HTTP_SOCKET_ENCODING"], seen: [] });
    await once(server.close(), "close");
  });

  test("answers when server.emit holds the event back", async () => {
    const seen: string[] = [];
    const server = createServer(seen);
    const emit = server.emit;
    server.emit = function (this: http.Server, name: string, ...args: unknown[]) {
      if (name !== event) return emit.call(this, name, ...args);
      setImmediate(() => emit.call(this, name, ...args));
      return true;
    } as typeof server.emit;
    const parsers: string[] = [];
    server.on("request", req => parsers.push(typeof (req.socket as any).parser.execute));
    const port = await listen(server);
    expect(await exchange(port, [get("/a")])).toBe("200 </a>");
    expect(seen).toEqual(["GET /a"]);
    // Bun: Node's parser, as for every call of the server's listener that comes later than the event.
    expect(parsers).toEqual(["function"]);
    await once(server.close(), "close");
  });

  test("a listener ahead of the server's own gets the socket without a parser", async () => {
    const seen: string[] = [];
    const server = createServer(seen);
    const state: Record<string, unknown> = { read: 0 };
    server.prependListener(event, (socket: net.Socket) => {
      state.parser = (socket as any).parser ?? null;
      try {
        socket.setEncoding("latin1");
        state.setEncoding = "ok";
      } catch (error) {
        state.setEncoding = (error as NodeJS.ErrnoException).code;
      }
      socket.on("data", chunk => (state.read = (state.read as number) + chunk.length));
    });
    const port = await listen(server);
    expect(await exchange(port, [get("/a")])).toBe("200 </a>");
    expect(seen).toEqual(["GET /a"]);
    // Bun: such a reader has always got the reads of a plain connection. In Node the parser alone gets them, as on a TLSSocket here.
    expect(state).toEqual({ parser: null, setEncoding: "ok", read: protocol === "http" ? get("/a").length : 0 });
    await once(server.close(), "close");
  });
});

test.concurrent.each([
  ["http", "connection"],
  ["https", "secureConnection"],
])(
  "an %s server leaves the connection alone when the listener in the place of its own throws",
  async (protocol, event) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const module = require("node:${protocol}");
      process.on("uncaughtException", err => console.log(err.message));
      const server = module.createServer(${protocol === "https" ? JSON.stringify(validCert) : "{}"}, (req, res) => res.end("ok"));
      server.removeAllListeners("${event}");
      server.on("${event}", socket => {
        socket.resume().on("end", () => socket.end());
        throw new Error("gate");
      });
      server.listen(0, "127.0.0.1", () => {
        const options = { port: server.address().port, host: "127.0.0.1", rejectUnauthorized: false };
        const client = require("node:${protocol === "https" ? "tls" : "net"}").connect(options, () => {
          client.end("GET / HTTP/1.1\\r\\nHost: x\\r\\n\\r\\n");
        });
        let received = "";
        client.on("data", chunk => (received += chunk));
        client.on("close", () => {
          console.log(JSON.stringify(received));
          server.close();
        });
      });`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: 'gate\n""\n', stderr: "", exitCode: 0 });
  },
);

// Bun: a socket of the server's that nobody reads closes with its connection, and emits no 'error'. Node emits ECONNRESET.
test("a socket that the server left without a parser closes when its peer resets the connection", async () => {
  const server = http.createServer(() => {});
  const held = Promise.withResolvers<net.Socket>();
  server.removeAllListeners("connection");
  server.on("connection", socket => held.resolve(socket.on("error", () => {})));
  const client = net.connect(await listen(server), "127.0.0.1");
  client.on("error", () => {});
  // Linux accepts a connection when its first bytes arrive.
  client.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
  const socket = await held.promise;
  const closed = Promise.withResolvers<void>();
  socket.on("close", () => closed.resolve());
  client.resetAndDestroy();
  await closed.promise;
  await once(server.close(), "close");
});

test("a connection whose parser came with a later call of the saved listener reports a reset like any other", async () => {
  const server = http.createServer((req, res) => res.end("ok"));
  const saved = server.listeners("connection");
  server.removeAllListeners("connection");
  server.on("connection", socket => void setImmediate(() => saved.forEach(listener => listener.call(server, socket))));
  const client = net.connect(await listen(server), "127.0.0.1");
  client.on("error", () => {});
  client.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
  await once(client, "data");
  const reported = once(server, "clientError");
  client.resetAndDestroy();
  const [error, socket] = await reported;
  expect(error.code).toBe("ECONNRESET");
  socket.destroy();
  await once(server.close(), "close");
});

test.concurrent(
  "server.unref() keeps a connection whose parser came with a later call of the saved listener",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const http = require("node:http");
      const server = http.createServer((req, res) => {
        server.unref();
        console.log("unref");
        req.resume().on("end", () => res.end("answered"));
      });
      const saved = server.listeners("connection");
      server.removeAllListeners("connection");
      server.on("connection", socket => setImmediate(() => saved.forEach(listener => listener.call(server, socket))));
      server.listen(0, "127.0.0.1", () => console.log(server.address().port));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const line = async () => {
      while (!text.includes("\n")) {
        const { value, done } = await stdout.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
      const [first, ...rest] = text.split("\n");
      text = rest.join("\n");
      return first;
    };
    const client = net.connect(Number(await line()), "127.0.0.1");
    let received = "";
    client.on("data", chunk => (received += chunk));
    client.on("error", () => {});
    const closed = once(client, "close");
    client.write("POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nConnection: close\r\n\r\n");
    // Only the pending request holds the process now.
    expect(await line()).toBe("unref");
    client.write("HELLO");
    await closed;
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect({ answer: received.split("\r\n\r\n")[1], stderr, exitCode }).toEqual({
      answer: "answered",
      stderr: "",
      exitCode: 0,
    });
  },
);

// Bun: server.unref() has always let go of the sockets of the server too. In Node each socket holds the process.
test.concurrent("server.unref() lets go of a socket that has no parser", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const http = require("node:http");
      const server = http.createServer(() => {});
      server.removeAllListeners("connection");
      server.on("connection", socket => {
        socket.on("data", () => {
          console.log("held");
          client.unref();
          server.unref();
        });
      });
      let client;
      server.listen(0, "127.0.0.1", () => {
        client = require("node:net").connect(server.address().port, "127.0.0.1", () => client.write("x"));
      });`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "held\n", stderr: "", exitCode: 0 });
});

// What findhit-proxywrap does to an http.Server: its listener hides the events of the socket, reads the PROXY line with 'readable',
// puts the rest back and emits the saved listeners under another name.
test("a PROXY protocol gate in the place of the 'connection' listener reads the header and refuses a connection without one", async () => {
  const seen: string[] = [];
  await using server = http.createServer((req, res) => {
    seen.push(`${req.url} from ${req.socket.remoteAddress}:${req.socket.remotePort}`);
    res.end("served");
  });
  for (const listener of server.listeners("connection")) server.on("proxiedConnection", listener as () => void);
  server.removeAllListeners("connection");
  server.on("connection", socket => {
    const emit = socket.emit;
    const hidden: [string | symbol, ...unknown[]][] = [];
    socket.emit = function (name: string | symbol, ...args: unknown[]) {
      hidden.push([name, ...args]);
      if (name === "readable") onReadable();
      return true;
    } as typeof socket.emit;
    let head = Buffer.alloc(0);
    const onReadable = () => {
      for (let chunk; (chunk = socket.read()) !== null;) {
        head = Buffer.concat([head, chunk]);
        const text = head.toString("latin1");
        if (!text.startsWith("PROXY")) {
          socket.destroy();
          // The listeners of the socket get what it emitted meanwhile.
          socket.emit = emit;
          for (const event of hidden.splice(0)) emit.apply(socket, event);
          return;
        }
        const end = text.indexOf("\r\n");
        if (end === -1) continue;
        socket.removeListener("readable", onReadable);
        const [, , address, , port] = text.slice(0, end).split(" ");
        Object.defineProperty(socket, "remoteAddress", { get: () => address, configurable: true });
        Object.defineProperty(socket, "remotePort", { get: () => Number(port), configurable: true });
        socket.emit = emit;
        socket.unshift(head.subarray(end + 2));
        server.emit("proxiedConnection", socket);
        return;
      }
    };
    socket.on("readable", onReadable);
  });
  const port = await listen(server);

  const request = (head: string) => {
    const { promise, resolve } = Promise.withResolvers<string>();
    let received = "";
    const client = net.connect(port, "127.0.0.1", () => {
      client.write(head + "GET /path HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
    });
    client.on("data", chunk => (received += chunk));
    client.on("error", () => {});
    client.on("close", () => resolve(received.split("\r\n\r\n")[1] ?? ""));
    return promise;
  };
  expect([await request("PROXY TCP4 203.0.113.7 198.51.100.1 51234 443\r\n"), await request("")]).toEqual([
    "served",
    "",
  ]);
  expect(seen).toEqual(["/path from 203.0.113.7:51234"]);
});

// Bun only: listen({ tls }) gives a server without TLS options its 'secureConnection' listener.
test("listen({ tls }) adds the server's 'secureConnection' listener once, and not again behind a program that replaced it", async () => {
  let requests = 0;
  const server = http.createServer((req, res) => {
    requests++;
    res.end("ok");
  });
  const listenTLS = async () => {
    await once(server.listen({ port: 0, host: "127.0.0.1", tls: validCert }), "listening");
    return (server.address() as AddressInfo).port;
  };
  expect(await tlsRequest(await listenTLS())).toEndWith("\r\n\r\nok");

  server.removeAllListeners("secureConnection");
  server.on("secureConnection", socket => socket.once("data", () => socket.end()));
  await once(server.close(), "close");
  expect(await tlsRequest(await listenTLS())).toBe("");
  expect({ requests, listeners: server.listenerCount("secureConnection") }).toEqual({ requests: 1, listeners: 1 });
  await once(server.close(), "close");
});

test("a listening http server takes a TLSSocket that is emitted as 'connection' before its handshake", async () => {
  await using server = http.createServer((req, res) => res.end(String(req.socket.listenerCount("timeout"))));
  await listen(server);
  await using front = net.createServer(socket =>
    server.emit("connection", new tls.TLSSocket(socket, { isServer: true, ...validCert })),
  );
  expect(await tlsRequest(await listen(front as http.Server))).toEndWith("\r\n\r\n1");
});

describe("the members that tls.Server keeps its options in", () => {
  const names = ["_requestCert", "_rejectUnauthorized", "_handshakeTimeout", "_ALPNCallback", "_SNICallback"];

  test.each(names)("%s takes an assignment", name => {
    for (const server of [http.createServer(), https.createServer(validCert)] as any[]) {
      server[name] = 1;
      expect(server[name]).toBe(1);
    }
  });

  test("tls.Server can be called on an heir of https.Server", () => {
    const heir = Object.create(https.Server.prototype);
    (tls.Server as any).call(heir, { ...validCert, requestCert: true });
    expect(heir._requestCert).toBe(true);
  });

  test.each(["listen()", "emit('connection')"])("an assigned _SNICallback is asked over %s", async kind => {
    const server = https.createServer(validCert);
    const asked: string[] = [];
    (server as any)._SNICallback = (name: string, done: (err: null) => void) => (asked.push(name), done(null));
    await using front = kind === "listen()" ? server : net.createServer(socket => server.emit("connection", socket));
    const port = await listen(front as http.Server);
    const client = tls.connect({ port, host: "127.0.0.1", servername: "a.example", rejectUnauthorized: false });
    await once(client, "secureConnect");
    client.destroy();
    expect(asked).toEqual(["a.example"]);
  });
});

describe("https.Server has the methods of tls.Server", () => {
  const read = (name: string) => readFileSync(join(import.meta.dirname, "../test/fixtures/keys", name), "utf8");
  // agent2 is self-signed. ca1 signs agent1, ca2 signs agent3.
  const agent1 = { key: read("agent1-key.pem"), cert: read("agent1-cert.pem") };
  const agent2 = { key: read("agent2-key.pem"), cert: read("agent2-cert.pem") };
  const agent3 = { key: read("agent3-key.pem"), cert: read("agent3-cert.pem") };
  const ca = [read("ca1-cert.pem"), read("ca2-cert.pem"), agent2.cert];

  // The chain is verified. The names in these tests aren't the ones in the certificates.
  function connect(port: number, options?: tls.ConnectionOptions) {
    return tls.connect({ port, host: "127.0.0.1", ca, checkServerIdentity: () => undefined, ...options });
  }

  // Resolves with the CN of the certificate the server presents, or the error code.
  function servedCN(port: number, servername?: string, options?: tls.ConnectionOptions) {
    const { promise, resolve } = Promise.withResolvers<string>();
    const client = connect(port, { servername, ...options });
    client.on("secureConnect", () => {
      resolve(client.getPeerCertificate().subject.CN as string);
      client.destroy();
    });
    client.on("error", (err: NodeJS.ErrnoException) => resolve(String(err.code)));
    return promise;
  }

  test("http.Server doesn't have them", () => {
    const server = http.createServer() as Partial<https.Server>;
    expect([server.addContext, server.setSecureContext, server.getTicketKeys, server.setTicketKeys]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  test("addContext() selects a certificate by SNI, before and after listen()", async () => {
    await using server = https.createServer(agent2, (req, res) => res.end((req.socket as tls.TLSSocket).servername));
    server.addContext("a.example.com", agent1);
    const port = await listen(server);
    server.addContext("*.b.example.com", tls.createSecureContext(agent3));

    expect({
      a: await servedCN(port, "a.example.com"),
      b: await servedCN(port, "x.b.example.com"),
      other: await servedCN(port, "c.example.com"),
      none: await servedCN(port),
    }).toEqual({ a: "agent1", b: "agent3", other: "agent2", none: "agent2" });

    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const options = { port, host: "127.0.0.1", servername: "a.example.com", ca, checkServerIdentity: () => undefined };
    https
      .get({ ...options, agent: false }, res => {
        let body = "";
        res.on("data", chunk => (body += chunk)).on("end", () => resolve(body));
      })
      .on("error", reject);
    expect(await promise).toBe("a.example.com");

    // The contexts belong to the server, not to one listener.
    server.close();
    await once(server, "close");
    expect(await servedCN(await listen(server), "x.b.example.com")).toBe("agent3");
  });

  test("addContext() with a hostname it already has replaces the context", async () => {
    await using server = https.createServer(agent2);
    server.addContext("a.example.com", agent1);
    const port = await listen(server);
    expect(await servedCN(port, "a.example.com")).toBe("agent1");
    server.addContext("a.example.com", agent3);
    expect(await servedCN(port, "a.example.com")).toBe("agent3");
  });

  test("addContext() throws without a hostname or with a bad certificate", async () => {
    await using server = https.createServer(agent2);
    const check = () => {
      expect(() => server.addContext("", agent1)).toThrow(
        expect.objectContaining({ code: "ERR_TLS_REQUIRED_SERVER_NAME" }),
      );
      expect(() => server.addContext("a.example.com", { key: agent3.key, cert: agent1.cert })).toThrow(
        expect.objectContaining({ code: "ERR_OSSL_X509_KEY_VALUES_MISMATCH" }),
      );
    };
    check();
    const port = await listen(server);
    check();
    expect(await servedCN(port, "a.example.com")).toBe("agent2");
  });

  test("setSecureContext() applies to new handshakes and keeps open connections", async () => {
    await using server = https.createServer(agent2, (_req, res) => res.end("ok"));
    const port = await listen(server);

    const open = connect(port);
    await once(open, "secureConnect");
    expect(open.getPeerCertificate().subject.CN).toBe("agent2");
    server.setSecureContext(agent1);
    expect(await servedCN(port)).toBe("agent1");

    let response = "";
    open.on("data", chunk => (response += chunk));
    open.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    await once(open, "close");
    expect(response).toEndWith("ok");

    // The next listener serves the new context too.
    server.close();
    await once(server, "close");
    expect(await servedCN(await listen(server))).toBe("agent1");
  });

  test("setSecureContext() before listen() replaces the constructor's context", async () => {
    await using server = https.createServer({ ...agent2, minVersion: "TLSv1.3" });
    const pfx = readFileSync(join(import.meta.dirname, "../test/fixtures/keys/agent1.pfx"));
    server.setSecureContext({ pfx, passphrase: "sample" });
    const port = await listen(server);
    // An option the call leaves out goes back to its default.
    expect(await servedCN(port, undefined, { maxVersion: "TLSv1.2" })).toBe("agent1");
  });

  test("setSecureContext() keeps the server's requestCert and rejectUnauthorized", async () => {
    await using server = https.createServer({ ...agent2, ca: ca[0], requestCert: true }, (req, res) =>
      res.end(`authorized=${(req.socket as tls.TLSSocket).authorized}`),
    );
    const port = await listen(server);
    server.setSecureContext({ ...agent3, ca: ca[0] });

    function request(options: tls.ConnectionOptions) {
      const { promise, resolve } = Promise.withResolvers<string>();
      let response = "";
      const client = connect(port, options);
      client.on("secureConnect", () => client.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"));
      client.on("data", chunk => (response += chunk));
      client.on("error", () => {});
      client.on("close", () => resolve(response.match(/authorized=\w+/)?.[0] ?? "refused"));
      return promise;
    }
    expect(await request(agent1)).toBe("authorized=true");
    expect(await request({})).toBe("refused");
  });

  // An instance names no key, so the server has no certificate left to present, as in Node and like tls.Server.
  describe.each([true, false])(
    "setSecureContext() with a tls.createSecureContext() object, rejectUnauthorized: %p",
    rejectUnauthorized => {
      test.each(["before", "after"] as const)("%s listen(): no handshake completes", async when => {
        await using server = https.createServer(
          { ...agent2, ca: ca[0], requestCert: true, rejectUnauthorized },
          (req, res) => res.end("served"),
        );
        const instance = tls.createSecureContext({ ...agent3, ca: ca[0] }) as tls.SecureContextOptions;
        if (when === "before") server.setSecureContext(instance);
        const port = await listen(server);
        if (when === "after") server.setSecureContext(instance);

        function handshakes(options: tls.ConnectionOptions) {
          const { promise, resolve } = Promise.withResolvers<boolean>();
          const client = connect(port, options);
          client.on("secureConnect", () => resolve(true));
          client.on("error", () => {});
          client.on("close", () => resolve(false));
          return promise.finally(() => client.destroy());
        }
        expect({ withoutCertificate: await handshakes({}), withCertificate: await handshakes(agent1) }).toEqual({
          withoutCertificate: false,
          withCertificate: false,
        });
      });
    },
  );

  test("setSecureContext() throws on bad options and leaves the context alone", async () => {
    await using server = https.createServer(agent2);
    const port = await listen(server);
    expect(() => server.setSecureContext(undefined as any)).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
    );
    expect(() => server.setSecureContext({ ...agent1, minVersion: "TLSv9" as any })).toThrow(
      expect.objectContaining({ code: "ERR_TLS_INVALID_PROTOCOL_VERSION" }),
    );
    expect(() => server.setSecureContext({ key: agent3.key, cert: agent1.cert })).toThrow(
      expect.objectContaining({ code: "ERR_OSSL_X509_KEY_VALUES_MISMATCH" }),
    );
    expect(await servedCN(port)).toBe("agent2");
  });

  describe("SNICallback", () => {
    test.each<[string, (callback: () => void) => void]>([
      ["synchronously", callback => callback()],
      ["in a microtask", queueMicrotask],
      ["in a later turn of the event loop", setImmediate],
    ])("serves the context it selects %s", async (_label, defer) => {
      const calls: string[] = [];
      await using server: https.Server = https.createServer(
        {
          ...agent2,
          SNICallback(this: tls.TLSSocket & { server: unknown }, servername, callback) {
            calls.push(`${servername} ${this instanceof net.Socket} ${this.server === server}`);
            defer(() => {
              if (servername === "a.example.com") callback(null, tls.createSecureContext(agent1));
              else if (servername === "raw.example.com") callback(null, tls.createSecureContext(agent3).context);
              else callback(null, undefined);
            });
          },
        },
        (req, res) => res.end((req.socket as tls.TLSSocket).servername),
      );
      // Bun only, like tls.Server: in Node a user SNICallback replaces the addContext() entries.
      server.addContext("b.example.com", agent3);
      const port = await listen(server);

      expect({
        a: await servedCN(port, "a.example.com"),
        raw: await servedCN(port, "raw.example.com"),
        b: await servedCN(port, "b.example.com"),
        c: await servedCN(port, "c.example.com"),
        none: await servedCN(port),
      }).toEqual({ a: "agent1", raw: "agent3", b: "agent3", c: "agent2", none: "agent2" });
      expect(calls).toEqual(["a", "raw", "b", "c"].map(name => `${name}.example.com true true`));

      const { promise, resolve, reject } = Promise.withResolvers<string>();
      const options = {
        port,
        host: "127.0.0.1",
        servername: "a.example.com",
        ca,
        checkServerIdentity: () => undefined,
      };
      https
        .get({ ...options, agent: false }, res => {
          let body = "";
          res.on("data", chunk => (body += chunk)).on("end", () => resolve(body));
        })
        .on("error", reject);
      expect(await promise).toBe("a.example.com");
    });

    test("must be a function", () => {
      expect(() => https.createServer({ ...agent2, SNICallback: 1 as any })).toThrow(
        expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
      );
    });

    test.each([false, 0, "", null])("SNICallback and ALPNCallback set to %p count as absent", async value => {
      await using server = https.createServer({ ...agent2, SNICallback: value as any, ALPNCallback: value as any });
      expect(await servedCN(await listen(server), "a.example.com")).toBe("agent2");
    });

    test.each<[string, NonNullable<tls.TlsOptions["SNICallback"]>, string]>([
      ["passes an error", (_name, callback) => callback(new Error("no context")), "no context"],
      [
        "passes an error later",
        (_name, callback) => void setImmediate(callback, new Error("no context")),
        "no context",
      ],
      [
        "passes an object that isn't a SecureContext",
        (_name, callback) => callback(null, {} as any),
        "Invalid SNI context",
      ],
      ["throws", () => { throw new Error("thrown"); }, "thrown"], // prettier-ignore
    ])("drops the connection and emits 'tlsClientError' when it %s", async (_label, SNICallback, message) => {
      const events: string[] = [];
      await using server = https.createServer({ ...agent2, SNICallback }, () => events.push("request"));
      const reported = Promise.withResolvers<void>();
      server.on("secureConnection", () => events.push("secureConnection"));
      server.on("clientError", (err, socket) => {
        events.push(`clientError ${err.message}`);
        socket.destroy();
      });
      server.on("tlsClientError", (err, socket) => {
        events.push(`tlsClientError ${err.message} ${socket instanceof net.Socket}`);
        reported.resolve();
      });

      expect(await servedCN(await listen(server), "a.example.com")).toBe("ECONNRESET");
      await reported.promise;
      expect(events).toEqual([`clientError ${message}`, `tlsClientError ${message} true`]);
    });

    test("close() finishes after a 'clientError' listener threw for a refused name", async () => {
      const script = `
        const https = require("node:https");
        const tls = require("node:tls");
        const { key, cert } = ${JSON.stringify(agent2)};
        const connect = servername =>
          tls.connect({ port: server.address().port, host: "127.0.0.1", ca: cert, servername, checkServerIdentity() {} });
        let response;
        const SNICallback = (name, callback) => callback(name === "refused.example.com" ? new Error("refused") : null);
        const server = https.createServer({ key, cert, SNICallback }, (req, res) => {
          response = res;
          connect("refused.example.com").on("error", () => {});
        });
        server.on("clientError", () => {
          throw new Error("listener threw");
        });
        process.on("uncaughtException", err => {
          console.log(err.message);
          // The first connection is still open, so 'close' waits for the connection count to reach zero.
          server.close(() => server.getConnections((_, count) => console.log("closed", count)));
          response.end();
        });
        server.listen(0, "127.0.0.1", () => {
          connect("a.example.com").resume().write("GET / HTTP/1.1\\r\\nHost: a.example.com\\r\\nConnection: close\\r\\n\\r\\n");
        });
      `;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr }).toEqual({ stdout: "listener threw\nclosed 0\n", stderr: "" });
      expect(exitCode).toBe(0);
    });
  });

  test("servers with the same ticket keys resume each other's sessions", async () => {
    await using first = https.createServer(agent2);
    await using second = https.createServer(agent2);
    await using third = https.createServer(agent2);
    expect(first.getTicketKeys()).toHaveLength(48);
    expect(first.getTicketKeys()).not.toEqual(second.getTicketKeys());
    expect(() => first.setTicketKeys(Buffer.alloc(47))).toThrow(
      expect.objectContaining({ code: "ERR_INTERNAL_ASSERTION" }),
    );
    const ports = [await listen(first), await listen(second), await listen(third)];
    second.setTicketKeys(first.getTicketKeys());

    async function handshake(port: number, session?: Buffer) {
      const client = connect(port, { maxVersion: "TLSv1.2", session });
      await once(client, "secureConnect");
      const result = { session: client.getSession()!, reused: client.isSessionReused() };
      client.destroy();
      return result;
    }
    const { session } = await handshake(ports[0]);
    expect((await handshake(ports[1], session)).reused).toBe(true);
    expect((await handshake(ports[2], session)).reused).toBe(false);
  });
});

describe("req.socket of an https.Server", () => {
  const read = (name: string) => readFileSync(join(import.meta.dirname, "../test/fixtures/keys", name), "utf8");
  // ca1 signs agent1, ca2 signs agent3.
  const options = {
    key: read("agent1-key.pem"),
    cert: read("agent1-cert.pem"),
    ca: read("ca2-cert.pem"),
    requestCert: true,
  };
  const client = {
    host: "127.0.0.1",
    servername: "agent1",
    ca: read("ca1-cert.pem"),
    key: read("agent3-key.pem"),
    cert: read("agent3-cert.pem"),
    agent: false,
  };

  function get(port: number, options?: https.RequestOptions) {
    const { promise, resolve, reject } = Promise.withResolvers<any>();
    https
      .get({ ...client, port, ...options }, res => {
        let body = "";
        res.on("data", chunk => (body += chunk)).on("end", () => resolve(JSON.parse(body)));
      })
      .on("error", reject);
    return promise;
  }

  // As in Node: https's own 'tlsClientError' listener emits 'clientError' first.
  test("a client without the required certificate is reported with 'clientError' and 'tlsClientError'", async () => {
    const events: string[] = [];
    await using server = https.createServer({ ...options, rejectUnauthorized: true }, () => expect.unreachable());
    server.on("clientError", (err: NodeJS.ErrnoException, socket) => {
      events.push(`clientError ${err.code}`);
      socket.destroy();
    });
    server.on("tlsClientError", (err: NodeJS.ErrnoException) => events.push(`tlsClientError ${err.code}`));
    const { host, servername, ca } = client;
    const socket = tls.connect({ port: await listen(server), host, servername, ca });
    const { promise: closed, resolve: onClosed } = Promise.withResolvers<void>();
    socket.on("error", () => {}).on("close", () => onClosed());
    await closed;
    expect(events).toEqual([
      "clientError ERR_SSL_PEER_DID_NOT_RETURN_A_CERTIFICATE",
      "tlsClientError ERR_SSL_PEER_DID_NOT_RETURN_A_CERTIFICATE",
    ]);
  });

  test("is a tls.TLSSocket that reports the client certificate and the session", async () => {
    await using server = https.createServer(options, (req, res) => {
      const socket = req.socket as tls.TLSSocket;
      const peer = socket.getPeerCertificate(true);
      res.end(
        JSON.stringify({
          constructor: socket.constructor.name,
          isTLSSocket: socket instanceof tls.TLSSocket,
          isNetSocket: socket instanceof net.Socket,
          authorized: socket.authorized,
          peer: socket.getPeerCertificate().subject.CN,
          issuer: peer.issuerCertificate.subject.CN,
          peerX509: socket.getPeerX509Certificate()!.subject.includes("CN=agent3"),
          own: (socket.getCertificate() as tls.PeerCertificate).subject.CN,
          ownX509: socket.getX509Certificate()!.subject.includes("CN=agent1"),
          cipher: socket.getCipher().name,
          protocol: socket.getProtocol(),
          reused: socket.isSessionReused(),
          ephemeralKeyInfo: socket.getEphemeralKeyInfo(),
          finished: socket.getFinished()!.length,
          peerFinished: socket.getPeerFinished()!.length,
          keyingMaterial: (socket as any).exportKeyingMaterial(16, "label").length,
        }),
      );
    });
    expect(await get(await listen(server), { maxVersion: "TLSv1.2", ciphers: "ECDHE-RSA-AES128-GCM-SHA256" })).toEqual({
      constructor: "TLSSocket",
      isTLSSocket: true,
      isNetSocket: true,
      authorized: true,
      peer: "agent3",
      issuer: "ca2",
      peerX509: true,
      own: "agent1",
      ownX509: true,
      cipher: "ECDHE-RSA-AES128-GCM-SHA256",
      protocol: "TLSv1.2",
      reused: false,
      ephemeralKeyInfo: null,
      finished: 12,
      peerFinished: 12,
      keyingMaterial: 16,
    });
  });

  test.each(["TLSv1.2", "TLSv1.3"] as const)(
    "answers every tls.TLSSocket member like a tls.Server's socket on %s",
    async version => {
      // Buffers differ between two connections, so only their presence is compared.
      const summarize = (value: unknown): unknown =>
        Buffer.isBuffer(value)
          ? `Buffer ${value.length > 0}`
          : value instanceof X509Certificate
            ? value.subject
            : value && typeof value === "object" && "subject" in value
              ? (value as tls.PeerCertificate).subject.CN
              : value;
      function members(socket: tls.TLSSocket) {
        const answers: Record<string, unknown> = {};
        for (const name of Object.getOwnPropertyNames(tls.TLSSocket.prototype).sort()) {
          if (/^(get|is)[A-Z]/.test(name)) answers[name] = summarize(socket[name]());
        }
        answers.exportKeyingMaterial = summarize((socket as any).exportKeyingMaterial(16, "label"));
        answers.setMaxSendFragment = [511, 512, 16384, 16385].map(size => socket.setMaxSendFragment(size));
        answers.disableRenegotiation = socket.disableRenegotiation();
        for (const name of ["servername", "alpnProtocol", "authorized", "authorizationError", "encrypted"]) {
          answers[name] = socket[name];
        }
        return JSON.stringify(answers);
      }
      const head = "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n";
      await using overHttps = https.createServer(options, (req, res) => res.end(members(req.socket as tls.TLSSocket)));
      await using overTls = tls.createServer(options, socket => socket.once("data", () => socket.end(head + members(socket)))); // prettier-ignore
      overTls.listen(0, "127.0.0.1");
      await once(overTls, "listening");
      const range = { minVersion: version, maxVersion: version };
      const [fromHttps, fromTls] = await Promise.all([
        get(await listen(overHttps), range),
        get((overTls.address() as AddressInfo).port, range),
      ]);
      expect(fromHttps).toEqual(fromTls);
      expect(fromHttps).toMatchObject({
        getProtocol: version,
        getSession: "Buffer true",
        getPeerCertificate: "agent3",
        setMaxSendFragment: [false, true, true, false],
        servername: "agent1",
        authorized: true,
      });
      expect(fromHttps.getSharedSigalgs).toBeArray();
    },
  );

  test("returns an empty certificate without a client certificate, and null once closed", async () => {
    const closed = Promise.withResolvers<tls.TLSSocket>();
    await using server = https.createServer({ ...options, rejectUnauthorized: false }, (req, res) => {
      const socket = req.socket as tls.TLSSocket;
      socket.on("close", () => closed.resolve(socket));
      res.end(JSON.stringify({ authorized: socket.authorized, peer: socket.getPeerCertificate() }));
    });
    const port = await listen(server);
    expect(await get(port, { key: undefined, cert: undefined })).toEqual({ authorized: false, peer: {} });
    const socket = await closed.promise;
    expect([socket.getPeerCertificate(), socket.getCertificate(), socket.getProtocol()]).toEqual([null, null, null]);
  });

  test("is still a plain net.Socket on an http.Server", async () => {
    await using server = http.createServer((req, res) => res.end(String(req.socket instanceof tls.TLSSocket)));
    const response = await fetch(`http://127.0.0.1:${await listen(server)}/`);
    expect(await response.text()).toBe("false");
  });
});

describe("https.Server wraps a socket passed to emit('connection') in TLS", () => {
  const read = (name: string) => readFileSync(join(import.meta.dirname, "../test/fixtures/keys", name), "utf8");
  const identity = { key: read("agent1-key.pem"), cert: read("agent1-cert.pem") };
  const verified = { ca: read("ca1-cert.pem"), servername: "agent1" };

  function describeSocket(this: http.Server, req: http.IncomingMessage, res: http.ServerResponse) {
    const socket = req.socket as tls.TLSSocket & { server: unknown };
    res.writeHead(200, { Connection: "close" });
    res.end(`${socket instanceof tls.TLSSocket} ${socket.encrypted} ${socket.alpnProtocol} ${socket.server === this}`);
  }

  test.each<[string, https.ServerOptions]>([
    ["the default ALPNProtocols", {}],
    ["ALPNProtocols", { ALPNProtocols: ["x", "http/1.1"] }],
    ["ALPNCallback", { ALPNCallback: ({ protocols }) => protocols.at(-1) }],
  ])("a net.Socket, with %s", async (_label, options) => {
    const server = https.createServer({ ...identity, ...options }, describeSocket);
    const secureConnection = once(server, "secureConnection");
    await using front = net.createServer(socket => void server.emit("connection", socket));
    const port = await listen(front as any);

    const { promise, resolve, reject } = Promise.withResolvers<string>();
    https
      .get(
        { port, host: "127.0.0.1", ...verified, ALPNProtocols: ["http/1.1"], agent: false } as https.RequestOptions,
        res => {
          let body = "";
          res.on("data", chunk => (body += chunk)).on("end", () => resolve(body));
        },
      )
      .on("error", reject);
    expect(await promise).toBe("true true http/1.1 true");
    expect((await secureConnection)[0]).toBeInstanceOf(tls.TLSSocket);
  });

  test("the socket of another server's 'connect' event", async () => {
    const server = https.createServer(identity, describeSocket);
    const front = http.createServer();
    const frontClosed = Promise.withResolvers<void>();
    front.on("connect", (_req, socket) => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      server.emit("connection", socket);
      // The tunnel still counts as a connection of the server that accepted it.
      front.close(() => frontClosed.resolve());
    });
    const port = await listen(front);

    const tunnel = http.request({ port, host: "127.0.0.1", method: "CONNECT", path: "agent1:443" }).end();
    const [, socket] = await once(tunnel, "connect");
    const client = tls.connect({ socket, ...verified });
    let response = "";
    client.on("data", chunk => (response += chunk));
    client.write("GET / HTTP/1.1\r\nHost: agent1\r\n\r\n");
    await once(client, "close");
    expect(response).toContain("true true false true");
    await frontClosed.promise;
  });

  test.each(["connect", "upgrade"])(
    "emit('secureConnection') parses HTTP on its own '%s' socket, which is already decrypted",
    async event => {
      await using server = https.createServer(identity, (req, res) =>
        res.end(`${req.url} ${(req.socket as tls.TLSSocket).encrypted}`),
      );
      server.on(event, (_req, socket) => {
        socket.write("HTTP/1.1 200 OK\r\n\r\n");
        server.emit("secureConnection", socket);
      });
      const client = tls.connect({ port: await listen(server), host: "127.0.0.1", ...verified });
      client.write(
        event === "connect"
          ? "CONNECT agent1:443 HTTP/1.1\r\nHost: agent1:443\r\n\r\n"
          : "GET / HTTP/1.1\r\nHost: agent1\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n",
      );
      await once(client, "data");
      let response = "";
      client.on("data", chunk => (response += chunk));
      client.write("GET /tunneled HTTP/1.1\r\nHost: agent1\r\nConnection: close\r\n\r\n");
      await once(client, "close");
      expect(response).toEndWith("\r\n\r\n/tunneled true");
    },
  );

  test.each([
    ["https", "secureConnection", ["secureConnection", "secure", "request"]],
    ["http", "connection", ["secure", "request"]],
  ])("a TLSSocket of the program's finishes its handshake without the %s server", async (scheme, event, expected) => {
    const events: string[] = [];
    const server = scheme === "https" ? https.createServer(identity) : http.createServer();
    for (const name of ["secureConnection", "keylog", "request"]) server.on(name, () => events.push(name));
    server.on("request", (_req, res) => res.end("ok"));
    await using front = net.createServer(socket => {
      const secured = new tls.TLSSocket(socket, { isServer: true, ...identity });
      secured.on("secure", () => events.push("secure"));
      server.emit(event, secured);
    });
    const client = tls.connect({ port: await listen(front as any), host: "127.0.0.1", ...verified });
    client.write("GET / HTTP/1.1\r\nHost: agent1\r\nConnection: close\r\n\r\n");
    const response = (await client.toArray()).join("");
    expect({ events, responses: response.match(/HTTP\/1\.1 \d+/g) }).toEqual({
      events: expected,
      responses: ["HTTP/1.1 200"],
    });
  });

  test.each([
    ["calls 'clientError' listeners", true],
    ["destroys the socket without a 'clientError' listener", false],
  ])("%s when the handshake times out", async (_label, handled) => {
    const server = https.createServer({ ...identity, handshakeTimeout: 1 });
    const events: string[] = [];
    server.on("tlsClientError", (err: NodeJS.ErrnoException) => events.push(`tlsClientError ${err.code}`));
    if (handled) {
      server.on("clientError", (err: NodeJS.ErrnoException, socket) => {
        events.push(`clientError ${err.code} destroyed=${socket.destroyed}`);
        socket.destroy();
      });
    }
    await using front = net.createServer(socket => void server.emit("connection", socket));
    const client = net.connect(await listen(front as any), "127.0.0.1");
    client.on("error", () => {});
    await once(client, "close");
    expect(events).toEqual([
      ...(handled ? ["clientError ERR_TLS_HANDSHAKE_TIMEOUT destroyed=false"] : []),
      "tlsClientError ERR_TLS_HANDSHAKE_TIMEOUT",
    ]);
  });
});

describe("server.blockList", () => {
  type ServerWithBlockList = http.Server & { blockList?: net.BlockList };

  function blockListOf(address: string) {
    const blockList = new net.BlockList();
    blockList.addAddress(address);
    return blockList;
  }

  function get(mod: typeof http | typeof https, options: https.RequestOptions) {
    const { promise, resolve } = Promise.withResolvers<string>();
    mod
      .get({ host: "127.0.0.1", agent: false, rejectUnauthorized: false, ...options }, res => {
        let body = "";
        res.on("data", chunk => (body += chunk)).on("end", () => resolve(body));
      })
      .on("error", (err: NodeJS.ErrnoException) => resolve(String(err.code)));
    return promise;
  }

  test.each<[string, (options: https.ServerOptions, listener: http.RequestListener) => ServerWithBlockList]>([
    ["https.createServer()", (options, listener) => https.createServer(options, listener)],
    ["new https.Server()", (options, listener) => new https.Server(options, listener)],
  ])("%s closes a peer on options.blockList without an event", async (_label, construct) => {
    const blockList = blockListOf("127.0.0.1");
    const events: string[] = [];
    await using server = construct({ ...validCert, blockList }, (_req, res) => {
      events.push("request");
      res.end("served");
    });
    for (const event of ["connection", "secureConnection", "drop"]) server.on(event, () => events.push(event));
    expect(server.blockList).toBe(blockList);
    const port = await listen(server);

    // The server closes the peer at accept, before the handshake.
    expect(await tlsHandshake(port)).toBe("ECONNRESET");
    expect(events).toEqual([]);

    server.blockList = blockListOf("10.0.0.1");
    expect(await get(https, { port })).toBe("served");
    expect(events).toEqual(["connection", "secureConnection", "request"]);
  });

  test("https.createServer() rejects a blockList that is not a net.BlockList, with or without a certificate", () => {
    const blockList = { check: () => true } as any;
    const error = expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" });
    expect(() => https.createServer({ ...validCert, blockList })).toThrow(error);
    expect(() => https.createServer({ blockList })).toThrow(error);
  });

  test("http.Server ignores the option and enforces an assigned list on the next connection", async () => {
    let requests = 0;
    function listener(_req: http.IncomingMessage, res: http.ServerResponse) {
      requests++;
      res.end("served");
    }
    await using server: ServerWithBlockList = http.createServer(
      { blockList: blockListOf("127.0.0.1") } as any,
      listener,
    );
    expect(server.blockList).toBeUndefined();
    const port = await listen(server);
    expect(await get(http, { port })).toBe("served");

    server.blockList = blockListOf("127.0.0.1");
    expect(await get(http, { port })).toBe("ECONNRESET");
    expect(requests).toBe(1);

    server.blockList = undefined;
    expect(await get(http, { port })).toBe("served");

    // A unix socket peer has no address to check.
    using dir = tempDir("http-blocklist", {});
    const socketPath = join(String(dir), "server.sock");
    await using unix: ServerWithBlockList = http.createServer(listener);
    unix.blockList = blockListOf("127.0.0.1");
    await once(unix.listen(socketPath), "listening");
    expect(await get(http, { socketPath })).toBe("served");
  });

  test("matches an IPv4 rule against the IPv4-mapped peer of a dual-stack listener", async () => {
    await using server: ServerWithBlockList = http.createServer((req, res) => res.end(req.socket.remoteAddress));
    await once(server.listen(0, "::"), "listening");
    const { port } = server.address() as AddressInfo;
    expect(await get(http, { port })).toBe("::ffff:127.0.0.1");

    server.blockList = blockListOf("127.0.0.1");
    expect(await get(http, { port })).toBe("ECONNRESET");
  });

  // Node never serves the peer either, but leaks the accepted handle instead of closing it.
  test.skipIf(!process.versions.bun)("closes the connection when check() throws", async () => {
    const child = spawn(
      bunExe(),
      [
        "-e",
        `
        const errors = [];
        process.on("uncaughtException", err => errors.push(err.message));
        async function run(name, options) {
          const mod = require(name);
          let requests = 0;
          const server = mod.createServer(options, (req, res) => { requests++; res.end("served"); });
          server.blockList = { check() { throw new Error(name + " check failed"); } };
          await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
          const target = { host: "127.0.0.1", port: server.address().port, agent: false, rejectUnauthorized: false };
          // An https server closes the peer at accept, before the handshake.
          const outcome = await new Promise(resolve =>
            (name === "node:https"
              ? require("node:tls").connect(target, () => resolve("secureConnect"))
              : mod.get(target, res => resolve(res.statusCode))
            ).on("error", err => resolve(err.code)));
          server.close();
          return { outcome, requests };
        }
        (async () => {
          const results = [await run("node:http", {}), await run("node:https", JSON.parse(process.env.TEST_TLS))];
          console.log(JSON.stringify({ results, errors }));
        })();
        `,
      ],
      { env: { ...bunEnv, TEST_TLS: JSON.stringify(validCert) }, stdio: ["ignore", "pipe", "inherit"] },
    );
    let stdout = "";
    child.stdout.on("data", chunk => (stdout += chunk));
    const [exitCode] = await once(child, "exit");
    expect(JSON.parse(stdout)).toEqual({
      results: [
        { outcome: "ECONNRESET", requests: 0 },
        { outcome: "ECONNRESET", requests: 0 },
      ],
      errors: ["node:http check failed", "node:https check failed"],
    });
    expect(exitCode).toBe(0);
  });
});

// https://nodejs.org/api/tls.html#event-connection
describe.concurrent("an https connection before its TLS handshake", () => {
  type Socket = net.Socket & { _secureEstablished?: boolean; parser?: object | null };

  function listenWithTls(server: http.Server): Promise<number> {
    const { promise, resolve, reject } = Promise.withResolvers<number>();
    server.once("error", reject);
    server.listen({ port: 0, host: "127.0.0.1", tls: validCert }, () =>
      resolve((server.address() as AddressInfo).port),
    );
    return promise;
  }

  type Create = (listener?: http.RequestListener) => http.Server;
  const entryPoints: [string, Create, (server: http.Server) => Promise<number>][] = [
    ["https.createServer()", listener => https.createServer(validCert, listener), listen],
  ];
  // Node's http.Server ignores key and cert, and its listen() takes no tls option.
  if (process.versions.bun) {
    entryPoints.push(
      ["http.createServer({ key, cert })", listener => http.createServer({ ...validCert } as {}, listener), listen],
      ["http.createServer().listen({ tls })", listener => http.createServer(listener), listenWithTls],
    );
  }

  function connections(server: http.Server) {
    const { promise, resolve, reject } = Promise.withResolvers<number>();
    server.getConnections((err, count) => (err ? reject(err) : resolve(count)));
    return promise;
  }

  // Sends the first byte of a TLS record and stalls. With a byte to read, TCP_DEFER_ACCEPT doesn't delay the accept.
  async function stalledClient(port: number) {
    const socket = net.connect(port, "127.0.0.1");
    socket.on("error", () => {});
    socket.resume();
    await once(socket, "connect");
    socket.write(Buffer.from([0x16]));
    return socket;
  }

  // events.once() would reject if the peer's reset arrives before 'close'.
  function closed(socket: net.Socket) {
    const { promise, resolve } = Promise.withResolvers<void>();
    socket.on("close", () => resolve());
    return promise;
  }

  function get(port: number) {
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    https
      .get({ host: "127.0.0.1", port, agent: false, ca: validCert.cert }, res => {
        let body = "";
        res.on("data", chunk => (body += chunk)).on("end", () => resolve(body));
      })
      .on("error", reject);
    return promise;
  }

  test.each(entryPoints)(
    "%s emits 'connection' at accept and 'secureConnection' after the handshake",
    async (_label, create, listenOn) => {
      const events: string[] = [];
      const counts: number[] = [];
      const server = create((req, res) => {
        events.push(`request encrypted=${(req.socket as tls.TLSSocket).encrypted}`);
        server.getConnections((_err, count) => {
          counts.push(count);
          res.end("ok");
        });
      });
      server.timeout = 60_000;
      const state = (socket: Socket) =>
        `secure=${!!socket._secureEstablished} parser=${socket.parser != null} timeout=${socket.timeout || 0}`;
      server.on("connection", (socket: Socket) => events.push(`connection ${state(socket)}`));
      server.on("secureConnection", (socket: Socket) => events.push(`secureConnection ${state(socket)}`));
      const port = await listenOn(server);
      const stalled = await stalledClient(port);
      try {
        // The listener accepts in order, so the stalled client is a connection before this request is served.
        expect(await get(port)).toBe("ok");
        expect(events).toEqual([
          "connection secure=false parser=false timeout=0",
          "connection secure=false parser=false timeout=0",
          "secureConnection secure=true parser=true timeout=60000",
          "request encrypted=true",
        ]);
        expect(counts).toEqual([2]);
      } finally {
        stalled.destroy();
        server.close();
      }
    },
  );

  test("emits no second 'connection' when the handshake fails", async () => {
    const events: string[] = [];
    const server = https.createServer(validCert, () => expect.unreachable());
    for (const event of ["connection", "secureConnection"]) server.on(event, () => events.push(event));
    const accepted = once(server, "connection");
    const client = await stalledClient(await listen(server));
    try {
      const [socket] = (await accepted) as [Socket];
      // It's the TLSSocket, which emits 'error' when its handshake fails.
      const socketClosed = closed(socket);
      client.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
      await Promise.all([socketClosed, closed(client)]);
      expect(events).toEqual(["connection"]);
      expect(await connections(server)).toBe(0);
    } finally {
      client.destroy();
      server.close();
    }
  });

  test("a 'connection' listener can destroy the socket", async () => {
    const events: string[] = [];
    const server = https.createServer(validCert, () => expect.unreachable());
    server.on("connection", socket => {
      events.push("connection");
      socket.destroy();
    });
    server.on("secureConnection", () => events.push("secureConnection"));
    try {
      expect(await tlsHandshake(await listen(server))).toBe("ECONNRESET");
      expect(events).toEqual(["connection"]);
    } finally {
      server.close();
    }
  });

  // server-destroy and http-shutdown destroy the sockets they collected from 'connection'.
  test("close() finishes once the sockets from 'connection' are destroyed", async () => {
    const sockets = new Set<net.Socket>();
    const server = https.createServer(validCert, () => expect.unreachable());
    server.on("connection", socket => sockets.add(socket));
    const accepted = once(server, "connection");
    const stalled = await stalledClient(await listen(server));
    try {
      await accepted;
      const serverClosed = Promise.withResolvers<Error | undefined>();
      server.close(serverClosed.resolve);
      for (const socket of sockets) socket.destroy();
      expect(await serverClosed.promise).toBeUndefined();
    } finally {
      stalled.destroy();
    }
  });

  test("counts toward server.maxConnections, which drops the next peer before its handshake", async () => {
    const events: string[] = [];
    const server = https.createServer(validCert, () => expect.unreachable());
    server.maxConnections = 1;
    for (const event of ["connection", "secureConnection", "drop"]) server.on(event, () => events.push(event));
    const port = await listen(server);
    const stalled = await stalledClient(port);
    try {
      expect(await tlsHandshake(port)).toBe("ECONNRESET");
      expect(events).toEqual(["connection", "drop"]);
      expect(await connections(server)).toBe(1);
    } finally {
      stalled.destroy();
      server.close();
    }
  });

  test.each([
    ["close()", (server: http.Server) => void server.close()],
    ["closeIdleConnections()", (server: http.Server) => server.closeIdleConnections()],
  ])("%s in a 'connection' listener doesn't close it", async (_label, sweep) => {
    const events: string[] = [];
    const server = https.createServer(validCert, (_req, res) => {
      events.push("request");
      res.end("ok");
    });
    server.on("connection", () => {
      events.push("connection");
      sweep(server);
    });
    server.on("secureConnection", () => events.push("secureConnection"));
    try {
      expect(await get(await listen(server))).toBe("ok");
      expect(events).toEqual(["connection", "secureConnection", "request"]);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  test("closeAllConnections() and the headersTimeout sweep skip it", async () => {
    const server = https.createServer({ ...validCert, headersTimeout: 50, connectionsCheckingInterval: 10 }, () =>
      expect.unreachable(),
    );
    const accepted = once(server, "connection");
    const port = await listen(server);
    const stalled = await stalledClient(port);
    const [stalledSocket] = (await accepted) as [Socket];
    // Finishes its handshake and sends no request, so the sweep answers 408. The stalled connection is older.
    const idle = tls.connect({ port, host: "127.0.0.1", ca: validCert.cert });
    idle.on("error", () => {});
    let response = "";
    idle.on("data", chunk => (response += chunk));
    try {
      await closed(idle);
      expect(response).toStartWith("HTTP/1.1 408 ");
      server.closeAllConnections();
      expect(stalledSocket.destroyed).toBe(false);
      expect(await connections(server)).toBe(1);
    } finally {
      stalled.destroy();
      idle.destroy();
      server.close();
    }
  });

  test("a socket timeout neither reaches the server's 'timeout' event nor destroys the socket", async () => {
    const events: string[] = [];
    const server = https.createServer(validCert, () => expect.unreachable());
    server.on("timeout", () => events.push("server timeout"));
    const timedOut = Promise.withResolvers<Socket>();
    server.on("connection", socket => {
      socket.setTimeout(1);
      socket.on("timeout", () => timedOut.resolve(socket));
    });
    const stalled = await stalledClient(await listen(server));
    try {
      const socket = await timedOut.promise;
      expect({ events, destroyed: socket.destroyed }).toEqual({ events: [], destroyed: false });
    } finally {
      stalled.destroy();
      server.close();
    }
  });

  test("is closed after handshakeTimeout", async () => {
    const events: string[] = [];
    const server = https.createServer({ ...validCert, handshakeTimeout: 1 });
    server.on("clientError", (err: NodeJS.ErrnoException, socket: Socket) => {
      events.push(`clientError ${err.code} ${socket.destroyed} ${socket._secureEstablished}`);
      socket.destroy();
    });
    server.on("tlsClientError", (err: NodeJS.ErrnoException, socket: Socket) =>
      events.push(`tlsClientError ${err.code} ${socket.destroyed}`),
    );
    const client = await stalledClient(await listen(server));
    try {
      await closed(client);
      expect(events).toEqual([
        "clientError ERR_TLS_HANDSHAKE_TIMEOUT false false",
        "tlsClientError ERR_TLS_HANDSHAKE_TIMEOUT true",
      ]);
    } finally {
      client.destroy();
      server.close();
    }
  });

  // Node leaves the socket to the listener.
  test("is closed after handshakeTimeout whatever the 'clientError' listener does", async () => {
    const events: string[] = [];
    const server = https.createServer({ ...validCert, handshakeTimeout: 1 });
    server.on("clientError", (err: NodeJS.ErrnoException, socket: Socket) => {
      events.push(`clientError ${err.code}`);
      socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    });
    server.on("tlsClientError", (err: NodeJS.ErrnoException, socket: Socket) =>
      events.push(`tlsClientError ${err.code} ${socket.destroyed}`),
    );
    const client = await stalledClient(await listen(server));
    try {
      await closed(client);
      expect(events).toEqual([
        "clientError ERR_TLS_HANDSHAKE_TIMEOUT",
        "tlsClientError ERR_TLS_HANDSHAKE_TIMEOUT false",
      ]);
    } finally {
      client.destroy();
      server.close();
    }
  });

  test("server.timeout replaces a longer timeout from a 'connection' listener after the handshake", async () => {
    const server = https.createServer(validCert, () => {});
    server.timeout = 50;
    server.on("connection", socket => socket.setTimeout(60_000));
    const timedOut = once(server, "timeout");
    const client = tls.connect({ port: await listen(server), host: "127.0.0.1", ca: validCert.cert });
    client.on("error", () => {});
    try {
      client.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
      const [socket] = (await timedOut) as [Socket];
      expect(socket.timeout).toBe(50);
      socket.destroy();
    } finally {
      client.destroy();
      server.close();
    }
  });
});

// A close waits, up to 10 s, for ciphertext that write() reported and the kernel has not taken. closeAllConnections() does not.
test.each([
  ["in the middle of its request", 0],
  ["behind its request", 3],
])("closeAllConnections() does not wait for a client that stopped reading, %s", async (_when, turns) => {
  const stalled = Promise.withResolvers<string>();
  const server = https.createServer(validCert, (_req, res) => {
    const chunk = Buffer.alloc(1024 * 1024, "a");
    let left = 16;
    (function more() {
      while (left-- > 0) {
        if (!res.write(chunk)) {
          stalled.resolve("a write that the client does not take");
          return void res.once("drain", more);
        }
      }
      res.end();
    })();
  });
  const port = await listen(server);
  // In a process of its own: nothing on this loop reads for it.
  await using client = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const socket = require("node:tls").connect({ port: ${port}, host: "127.0.0.1", rejectUnauthorized: false }, () => {
        socket.pause();
        socket.end("GET / HTTP/1.1\\r\\nHost: localhost\\r\\n\\r\\n");
      });
      socket.on("error", () => {});
      process.stdin.resume();`,
    ],
    env: bunEnv,
    stdin: "pipe",
    stdout: "inherit",
    stderr: "inherit",
  });
  // Closed from here on, whatever becomes of the client.
  const closed = stalled.promise.then(async closedAt => {
    for (let i = 0; i < turns; i++) await new Promise(setImmediate);
    const from = performance.now();
    const { promise, resolve } = Promise.withResolvers<void>();
    server.close(() => resolve());
    server.closeAllConnections();
    await promise;
    // The deadline, 10 s on a 4 s tick, is 8 s away at the least.
    return { closedAt, wellAheadOfTheDeadline: performance.now() - from < 5_000 };
  });
  client.exited.then(() => stalled.resolve("the exit of the client"));
  expect(await closed).toEqual({ closedAt: "a write that the client does not take", wellAheadOfTheDeadline: true });
});

// Linux only: epoll is the one poller that reports a hangup while reads are paused.
test.skipIf(!isLinux)(
  "a response ends when its client leaves with a request body that nobody reads",
  async () => {
    using dir = tempDir("https-unread-body", { "big.bin": Buffer.alloc(4 << 20, "b").toString() });
    let requests = 0;
    let ended = 0;
    let clientsLeft = false;
    const allEnded = Promise.withResolvers<void>();
    const server = https.createServer(validCert, (_req, res) => {
      requests++;
      pipeline(createReadStream(join(String(dir), "big.bin")), res, () => {
        ended++;
        if (clientsLeft && ended === requests) allEnded.resolve();
      });
    });
    const port = await listen(server);
    // In a process of its own: each client is gone while this loop still writes to it.
    await using clients = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const post = Buffer.concat([
        Buffer.from("POST / HTTP/1.1\\r\\nHost: localhost\\r\\nContent-Length: 16777216\\r\\n\\r\\n"),
        Buffer.alloc(4 << 20, 97),
      ]);
      for (let i = 0; i < 20; i++) {
        await new Promise(done => {
          const socket = require("node:tls").connect({ port: ${port}, host: "127.0.0.1", rejectUnauthorized: false }, () => {
            socket.write(post);
            socket.destroy();
          });
          socket.on("error", () => {}).on("close", done);
        });
      }`,
      ],
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
    });
    expect(await clients.exited).toBe(0);
    expect(requests).toBeGreaterThan(0);
    clientsLeft = true;
    if (ended === requests) allEnded.resolve();
    await allEnded.promise;
    // Calls back only once every connection is closed.
    await new Promise<void>(resolve => server.close(() => resolve()));
    expect(ended).toBe(requests);
    // A debug build takes seconds to start the clients' process.
  },
  30_000,
);

// Linux still hands over what it received ahead of the reset that the first answer provokes.
test.skipIf(!isLinux)("every request of one read is dispatched when the client leaves without reading", async () => {
  let requests = 0;
  let closed = 0;
  const connectionClosed = Promise.withResolvers<void>();
  const server = https.createServer(validCert, (req, res) => {
    if (++requests === 1) req.socket.once("close", () => connectionClosed.resolve());
    res.once("close", () => closed++);
    req.resume().once("end", () => res.end("stored"));
  });
  const port = await listen(server);
  // In a process of its own: it is gone while this loop still answers.
  await using client = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const socket = require("node:tls").connect({ port: ${port}, host: "127.0.0.1", rejectUnauthorized: false }, () => {
        socket.write("POST / HTTP/1.1\\r\\nHost: localhost\\r\\nContent-Length: 5\\r\\n\\r\\nhello".repeat(20));
        socket.destroy();
      });
      socket.on("error", () => {});`,
    ],
    env: bunEnv,
    stdout: "inherit",
    stderr: "inherit",
  });
  expect(await client.exited).toBe(0);
  await connectionClosed.promise;
  await new Promise<void>(resolve => server.close(() => resolve()));
  expect({ requests, closed }).toEqual({ requests: 20, closed: 20 });
});

// The wait for the peer's close_notify takes 8 s or more.
test.concurrent.each([
  ["close()", (server: http.Server) => void server.close()],
  ["close() and closeIdleConnections()", (server: http.Server) => server.close().closeIdleConnections()],
  ["closeIdleConnections() and close()", (server: http.Server) => (server.closeIdleConnections(), server.close())],
])("%s doesn't wait for an idle peer to answer the close_notify", async (_label, stop) => {
  const body = Buffer.alloc(32 * 1024, "x").toString();
  const finished = Promise.withResolvers<void>();
  const server = https.createServer({ ...validCert, keepAliveTimeout: 60_000 }, (_req, res) =>
    res.end(body, finished.resolve),
  );
  const client = tls.connect({ port: await listen(server), host: "127.0.0.1", ca: validCert.cert, allowHalfOpen: true } as tls.ConnectionOptions); // prettier-ignore
  try {
    await once(client, "secureConnect");
    client.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
    await finished.promise;
    const startedAt = performance.now();
    stop(server);
    await once(server, "close");
    expect(performance.now() - startedAt).toBeLessThan(5_000);
    let response = "";
    client.on("data", chunk => (response += chunk));
    await once(client, "end");
    expect(response.split("\r\n\r\n")[1]).toBe(body);
  } finally {
    client.destroy();
  }
});

describe("https.Server reads its TLS options the way Node does", () => {
  const keysDir = join(import.meta.dir, "../test/fixtures/keys");
  const keys = (file: string) => readFileSync(join(keysDir, file));
  const agent1 = { key: keys("agent1-key.pem"), cert: keys("agent1-cert.pem") }; // issued by ca1
  const agent3 = { key: keys("agent3-key.pem"), cert: keys("agent3-cert.pem") }; // issued by ca2
  const agent3Files = { keyFile: join(keysDir, "agent3-key.pem"), certFile: join(keysDir, "agent3-cert.pem") };
  const asksForCertificate = { requestCert: true, rejectUnauthorized: false };

  const createServer = (options: object) =>
    https
      .createServer(options, (req, res) => res.end(String((req.socket as tls.TLSSocket).authorized)))
      .on("tlsClientError", () => {});

  // The name in the server's certificate, and whether the server trusts the issuer of the client's.
  async function request(server: https.Server, client: { key: Buffer; cert: Buffer }) {
    const port = server.listening ? (server.address() as AddressInfo).port : await listen(server);
    const { promise, resolve } = Promise.withResolvers<string>();
    const req = https.get({ port, host: "127.0.0.1", ca: [keys("ca1-cert.pem"), keys("ca2-cert.pem")], checkServerIdentity: () => undefined, agent: false, ...client }, res => {
      const name = (res.socket as tls.TLSSocket).getPeerCertificate().subject.CN;
      res.setEncoding("utf8").on("data", authorized => resolve(`${name}, client authorized: ${authorized}`));
    }); // prettier-ignore
    req.on("error", () => resolve("refused"));
    return promise;
  }

  test("ca isn't replaced by caFile", async () => {
    const options = {
      ...agent1,
      ...asksForCertificate,
      ca: keys("ca1-cert.pem"),
      caFile: join(keysDir, "ca2-cert.pem"),
    };
    const server = createServer(options);
    try {
      expect(await request(server, agent1)).toBe("agent1, client authorized: true");
      expect(await request(server, agent3)).toBe("agent1, client authorized: false");
    } finally {
      server.close();
    }
  });

  test("key and cert aren't replaced by keyFile and certFile", async () => {
    const server = createServer({ ...agent1, ...agent3Files });
    try {
      expect(await request(server, agent1)).toBe("agent1, client authorized: false");
    } finally {
      server.close();
    }
  });

  test("a certFile that doesn't match key is ignored", async () => {
    const server = createServer({ ...agent1, certFile: agent3Files.certFile });
    try {
      expect(await request(server, agent1)).toBe("agent1, client authorized: false");
    } finally {
      server.close();
    }
  });

  test("keyFile and certFile alone are no certificate", async () => {
    const server = createServer(agent3Files);
    try {
      expect(await request(server, agent1)).toBe("refused");
    } finally {
      server.close();
    }
  });

  const given = { ...agent3, ca: keys("ca2-cert.pem") };
  test.each([
    ["inherited", () => Object.create(given)],
    [
      "class getters",
      () => {
        class Options {}
        for (const [name, value] of Object.entries(given)) Object.defineProperty(Options.prototype, name, { get: () => value }); // prettier-ignore
        return new Options();
      },
    ],
    [
      "non-enumerable",
      () => Object.defineProperties({}, Object.fromEntries(Object.entries(given).map(([name, value]) => [name, { value }]))), // prettier-ignore
    ],
  ])("setSecureContext() takes options that are %s", async (_, options) => {
    const server = createServer({ ...agent1, ...asksForCertificate });
    try {
      expect(await request(server, agent3)).toBe("agent1, client authorized: false");
      server.setSecureContext(options());
      expect(await request(server, agent3)).toBe("agent3, client authorized: true");
    } finally {
      server.close();
    }
  });
});

describe.concurrent("pskCallback", () => {
  const keys: Record<string, Buffer> = { alice: Buffer.alloc(16, 1), bob: Buffer.alloc(16, 2) };
  const suites = { ciphers: "PSK", maxVersion: "TLSv1.2" } as const;
  const clientDefaults = { ...suites, checkServerIdentity: () => undefined };
  // Every function that this returns has the same source text.
  const as = (identity: string) => () => ({ psk: keys[identity], identity });

  // Answers with the identity that the handshake of the connection asked about.
  async function serve(options: https.ServerOptions = {}, listenOptions = {}) {
    const identities = new WeakMap<object, string>();
    const asked: string[] = [];
    const server = https.createServer(
      {
        ...suites,
        sessionIdContext: "name",
        pskCallback(socket, identity) {
          asked.push(identity);
          identities.set(socket, identity);
          return keys[identity];
        },
        ...options,
      },
      (req, res) => res.end(identities.get(req.socket) ?? "nobody"),
    );
    await once(server.listen({ port: 0, host: "127.0.0.1", ...listenOptions }), "listening");
    const { port } = server.address() as AddressInfo;
    return {
      server,
      asked,
      /** Resolves with the body or the error code. */
      get(options: https.RequestOptions & tls.ConnectionOptions) {
        const { promise, resolve } = Promise.withResolvers<string>();
        let outcome = "";
        const req = https.get({ host: "127.0.0.1", port, ...options }, res => {
          if (req.reusedSocket) outcome = "pooled ";
          else if ((res.socket as tls.TLSSocket).isSessionReused()) outcome = "resumed ";
          res.on("data", chunk => (outcome += chunk));
        });
        req.on("error", (error: NodeJS.ErrnoException) => (outcome = error.code!));
        req.on("close", () => resolve(outcome));
        return promise;
      },
      [Symbol.dispose]() {
        server.close();
        server.closeAllConnections();
      },
    };
  }
  function agentWith(options: https.AgentOptions) {
    const agent = new https.Agent({ ...clientDefaults, ...options });
    return Object.assign(agent, { [Symbol.dispose]: () => agent.destroy() });
  }

  test("serves a request", async () => {
    using served = await serve({ pskIdentityHint: "hint" });
    const hints: unknown[] = [];
    const pskCallback = (hint: string | null) => (hints.push(hint), as("alice")());
    expect(await served.get({ ...clientDefaults, pskCallback, agent: false })).toBe("alice");
    expect({ hints, asked: served.asked }).toEqual({ hints: ["hint"], asked: ["alice"] });
  });

  test("serves a request on a socket given to emit('connection')", async () => {
    using served = await serve();
    const front = net.createServer(socket => served.server.emit("connection", socket));
    await once(front.listen(0, "127.0.0.1"), "listening");
    try {
      const { port } = front.address() as AddressInfo;
      expect(await served.get({ ...clientDefaults, port, pskCallback: as("bob"), agent: false })).toBe("bob");
    } finally {
      front.close();
    }
  });

  test.each<[string, https.ServerOptions, string, string]>([
    [
      "the wrong key",
      { pskCallback: () => keys.bob },
      "ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC",
      "ERR_SSL_SSLV3_ALERT_BAD_RECORD_MAC",
    ],
    [
      "an unknown identity",
      { pskCallback: () => null },
      "ERR_SSL_PSK_IDENTITY_NOT_FOUND",
      "ERR_SSL_TLSV1_ALERT_UNKNOWN_PSK_IDENTITY",
    ],
    [
      "a throw",
      {
        pskCallback() {
          throw Object.assign(new Error("no key"), { code: "NO_KEY" });
        },
      },
      "NO_KEY",
      "ECONNRESET",
    ],
    ["destroy()", { pskCallback: socket => (socket.destroy(), keys.alice) }, "ECONNRESET", "ECONNRESET"],
    ["requestCert", { requestCert: true }, "UNABLE_TO_GET_ISSUER_CERT", "ECONNRESET"],
    [
      "a hint that is too long",
      { pskIdentityHint: Buffer.alloc(257, "a").toString() },
      "ERR_TLS_PSK_SET_IDENTITY_HINT_FAILED",
      "ECONNRESET",
    ],
    [
      "the default ciphers",
      { ciphers: undefined },
      "ERR_SSL_NO_SHARED_CIPHER",
      "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE",
    ],
  ])("%s refuses the connection", async (_, options, serverCode, clientCode) => {
    using served = await serve(options);
    const refused = once(served.server, "tlsClientError");
    expect(await served.get({ ...clientDefaults, pskCallback: as("alice"), agent: false })).toBe(clientCode);
    expect((await refused)[0].code).toBe(serverCode);
  });

  test("a throw in the client's callback fails the request", async () => {
    using served = await serve();
    function pskCallback(): never {
      throw Object.assign(new Error("no key"), { code: "NO_KEY" });
    }
    expect(await served.get({ ...clientDefaults, pskCallback, agent: false })).toBe("NO_KEY");
  });

  test("runs in the async context of listen()", async () => {
    const storage = new AsyncLocalStorage<string>();
    let store;
    using served = await storage.run("listen", serve, { pskCallback: () => ((store = storage.getStore()), keys.bob) });
    await served.get({ ...clientDefaults, pskCallback: as("bob"), agent: false });
    expect(store).toBe("listen");
  });

  test("resumes no session without a sessionIdContext", async () => {
    using served = await serve({ sessionIdContext: undefined });
    using agent = agentWith({ pskCallback: as("alice") });
    expect([await served.get({ agent }), await served.get({ agent })]).toEqual(["alice", "alice"]);
  });

  test("a session resumes only for the server name it was issued for", async () => {
    const names: unknown[] = [];
    using served = await serve({
      pskCallback: socket => (names.push(socket.servername), socket.servername === "a.example" ? keys.alice : null),
    });
    using agent = agentWith({ pskCallback: as("alice") });
    agent.getName = () => "one cache entry";
    const outcomes: string[] = [];
    for (const servername of ["a.example", "a.example", "b.example"]) {
      outcomes.push(await served.get({ agent, servername }));
    }
    expect({ outcomes, names }).toEqual({
      outcomes: ["nobody", "resumed nobody", "ERR_SSL_TLSV1_ALERT_UNKNOWN_PSK_IDENTITY"],
      names: ["a.example", "b.example"],
    });
  });

  test("listen({ tls }) takes no PSK", async () => {
    let calls = 0;
    const pskCallback = () => (calls++, keys.alice);
    using served = await serve({ pskCallback: undefined }, { tls: { ...validCert, ciphers: "ALL", pskCallback } });
    expect(await served.get({ ...clientDefaults, pskCallback: as("alice"), agent: false })).toBe(
      "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE",
    );
    expect(await served.get({ ca: validCert.cert, agent: false })).toBe("nobody");
    expect(calls).toBe(0);
  });

  test.each<[string, https.ServerOptions]>([
    ["no certificate", suites],
    ["a certificate", validCert],
  ])("listen({ tls }) throws on a server that has a callback and %s", async (_, options) => {
    await using server = https.createServer({ ...options, pskCallback: () => keys.alice });
    expect(() => server.listen({ port: 0, tls: { ...validCert, requestCert: true } } as object)).toThrow(
      expect.objectContaining({
        code: "ERR_INCOMPATIBLE_OPTION_PAIR",
        message: 'Option "tls" cannot be used in combination with option "pskCallback"',
      }),
    );
    expect(server.listening).toBe(false);
    await once(server.listen(0, "127.0.0.1"), "listening");
  });

  describe.concurrent("https.Agent", () => {
    test("getName() tells callbacks apart by identity", () => {
      const agent = new https.Agent();
      const [first, second] = [as("alice"), as("alice")];
      const names = [first, first, second, undefined].map(pskCallback => agent.getName({ pskCallback } as object));
      expect(names[0]).toBe(names[1]);
      expect(new Set(names).size).toBe(3);
    });

    test.each([
      [true, "pooled alice", "pooled bob"],
      [false, "resumed nobody", "resumed nobody"],
    ])("shares among the requests of one callback (keepAlive: %p)", async (keepAlive, aliceAgain, bobAgain) => {
      using served = await serve();
      using agent = agentWith({ keepAlive, pskCallback: as("alice") });
      const outcomes = [await served.get({ agent }), await served.get({ agent })];
      agent.options.pskCallback = as("bob");
      outcomes.push(await served.get({ agent }), await served.get({ agent }));
      expect(outcomes).toEqual(["alice", aliceAgain, "bob", bobAgain]);
      expect(served.asked).toEqual(["alice", "bob"]);
    });

    test("a request that repeats the Agent's callback shares too", async () => {
      using served = await serve();
      const pskCallback = as("alice");
      using agent = agentWith({ keepAlive: true, pskCallback });
      expect([await served.get({ agent, pskCallback }), await served.get({ agent, pskCallback })]).toEqual([
        "alice",
        "pooled alice",
      ]);
    });

    test.each([
      [true, "pooled alice"],
      [false, "resumed nobody"],
    ])("the Agent's callback overrides a request's, and shares (keepAlive: %p)", async (keepAlive, again) => {
      using served = await serve();
      using agent = agentWith({ keepAlive, pskCallback: as("alice") });
      const pskCallback = as("bob");
      expect([await served.get({ agent, pskCallback }), await served.get({ agent, pskCallback })]).toEqual([
        "alice",
        again,
      ]);
      expect(served.asked).toEqual(["alice"]);
    });

    test.each([
      ["inherited", (options: object) => Object.setPrototypeOf(options, { pskCallback: as("nobody") })],
      ["non-enumerable", (options: object) => Object.defineProperty(options, "pskCallback", { value: as("nobody") })],
    ])("a callback that is %s in the Agent's options doesn't make a request share", async (_, hide) => {
      using served = await serve();
      using agent = agentWith({ keepAlive: true });
      hide(agent.options);
      const order = ["alice", "bob"];
      const pskCallback = () => as(order.shift()!)();
      expect([await served.get({ agent, pskCallback }), await served.get({ agent, pskCallback })]).toEqual([
        "alice",
        "bob",
      ]);
    });

    test.each([true, false])("a request with its own callback shares nothing (keepAlive: %p)", async keepAlive => {
      using served = await serve();
      using agent = agentWith({ keepAlive });
      let identity = "alice";
      const pskCallback = () => as(identity)();
      const outcomes = [await served.get({ agent, pskCallback })];
      identity = "bob";
      outcomes.push(await served.get({ agent, pskCallback }), await served.get({ agent }));
      expect(outcomes).toEqual(["alice", "bob", "ERR_SSL_NO_CIPHERS_AVAILABLE"]);
      expect([Object.keys(agent.freeSockets), (agent as any)._sessionCache.list]).toEqual([[], []]);
    });

    test.each(["maxSockets", "maxTotalSockets"])("requests made together share nothing (%s: 1)", async limit => {
      using served = await serve();
      using agent = agentWith({ keepAlive: true, [limit]: 1 });
      const order = ["alice", "bob"];
      const pskCallback = () => as(order.shift()!)();
      const outcomes = await Promise.all([served.get({ agent, pskCallback }), served.get({ agent, pskCallback })]);
      expect(outcomes.sort()).toEqual(["alice", "bob"]);
    });
  });
});
