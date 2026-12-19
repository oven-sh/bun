// fetch and WebSocket are built natively, so tls.setDefaultCACertificates() has to reach them as it does node:tls.
import { expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  expectRssDeltaBelow,
  isASAN,
  isDebug,
  isLinux,
  isWindows,
  tls as serverCert,
  tempDir,
} from "harness";
import { readFileSync } from "node:fs";
import https from "node:https";
import { join } from "node:path";

const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
const otherCA = fixture("ca1-cert.pem");

const prelude = /* js */ `
  import tls from "node:tls";
  const { good, other, key, clientCert, clientKey } = JSON.parse(process.env.CERTS);
  const server = Bun.serve({
    port: 0,
    tls: { cert: good, key },
    fetch(req, srv) {
      return srv.upgrade(req) ? undefined : new Response("ok");
    },
    websocket: { message() {} },
  });
  const viaFetch = (opts, url = server.url) =>
    fetch(url, opts).then(r => r.text()).then(() => "OK", e => e.code);
  const viaWs = opts => {
    const { promise, resolve } = Promise.withResolvers();
    const ws = new WebSocket(server.url.href.replace("https", "wss"), opts);
    ws.onopen = () => { ws.close(); resolve("OK"); };
    ws.onerror = () => resolve("REFUSED");
    return promise;
  };
  const report = async () => ({ fetch: await viaFetch(), ws: await viaWs() });
`;

async function run(body: string, extraEnv?: { SSL_CERT_FILE: "good" }) {
  using dir = tempDir("default-ca-native-clients", {
    "run.mjs": prelude + body + "\nprocess.exit(0);",
    "good.pem": serverCert.cert,
  });
  const { SSL_CERT_FILE, SSL_CERT_DIR, NODE_EXTRA_CA_CERTS, ...env } = bunEnv as Record<string, string>;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "run.mjs"],
    env: {
      ...env,
      ...(extraEnv && { SSL_CERT_FILE: join(String(dir), "good.pem") }),
      CERTS: JSON.stringify({
        good: serverCert.cert,
        other: otherCA,
        key: serverCert.key,
        clientCert: fixture("agent1-cert.pem"),
        clientKey: fixture("agent1-key.pem"),
      }),
    },
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
  return JSON.parse(stdout);
}

const refused = { fetch: "DEPTH_ZERO_SELF_SIGNED_CERT", ws: "REFUSED" };

test.concurrent("trusts the default list only after it's set", async () => {
  const result = await run(`
    const before = await report();
    tls.setDefaultCACertificates([good]);
    console.log(JSON.stringify({ before, after: await report() }));
  `);
  expect(result).toEqual({ before: refused, after: { fetch: "OK", ws: "OK" } });
});

test.concurrent("refuses new connections after the list is replaced", async () => {
  const result = await run(`
    tls.setDefaultCACertificates([good]);
    const first = await report();
    tls.setDefaultCACertificates([other]);
    console.log(JSON.stringify({ first, second: await report() }));
  `);
  expect(result).toEqual({ first: { fetch: "OK", ws: "OK" }, second: refused });
});

test.concurrent("fetch follows NODE_TLS_REJECT_UNAUTHORIZED when it changes after the list is set", async () => {
  const result = await run(`
    tls.setDefaultCACertificates([other]);
    const close = { headers: { connection: "close" } };
    const verdicts = [await viaFetch(close)];
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    verdicts.push(await viaFetch(close));
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "1";
    verdicts.push(await viaFetch(close));
    console.log(JSON.stringify(verdicts));
  `);
  expect(result).toEqual([refused.fetch, "OK", refused.fetch]);
});

test.concurrent("an empty list trusts nothing", async () => {
  const result = await run(
    `
    tls.setDefaultCACertificates([]);
    const viaTls = () => {
      const { promise, resolve } = Promise.withResolvers();
      const socket = tls.connect({ port: server.port, host: "localhost", ca: undefined });
      socket.on("secureConnect", () => { socket.destroy(); resolve("OK"); });
      socket.on("error", e => resolve(e.code));
      return promise;
    };
    console.log(JSON.stringify({ ...(await report()), tls: await viaTls() }));
  `,
    { SSL_CERT_FILE: "good" },
  );
  expect(result).toEqual({
    fetch: "DEPTH_ZERO_SELF_SIGNED_CERT",
    ws: "REFUSED",
    tls: "DEPTH_ZERO_SELF_SIGNED_CERT",
  });
});

test.concurrent.each([
  ["the built-in store", "", { SSL_CERT_FILE: "good" } as const],
  ["the default list", "tls.setDefaultCACertificates([good]);", undefined],
])("a client with an empty ca doesn't trust %s", async (_, setup, env) => {
  const result = await run(
    `
    ${setup}
    const { default: https } = await import("node:https");
    const viaHttps = options => {
      const { promise, resolve } = Promise.withResolvers();
      https.get(server.url, options, res => res.resume().on("end", () => resolve("OK"))).on("error", e => resolve(e.code));
      return promise;
    };
    // What the agent keeps of a request without the option: the socket, or the session.
    const afterDefault = async (agent, options) => (await viaHttps({ agent }), viaHttps({ agent, ...options }));
    const extended = (options, cert) => {
      const secureContext = tls.createSecureContext(options);
      secureContext.context.addCACert(cert);
      return { secureContext };
    };
    const viaTls = options => {
      const { promise, resolve } = Promise.withResolvers();
      const socket = tls.connect({ port: server.port, host: "localhost", ...options });
      socket.on("secureConnect", () => { socket.destroy(); resolve("OK"); });
      socket.on("error", e => resolve(e.code));
      return promise;
    };
    const viaConnect = tls => {
      const { promise, resolve } = Promise.withResolvers();
      Bun.connect({
        hostname: "localhost",
        port: server.port,
        tls,
        socket: { data() {}, handshake(socket) { resolve(socket.authorized ? "OK" : "REFUSED"); socket.end(); } },
      });
      return promise;
    };
    const all = async options => ({
      fetch: await viaFetch({ tls: options }),
      session: await viaFetch({ session: new Bun.FetchSession({ tls: options }) }),
      ws: await viaWs({ tls: options }),
      connect: await viaConnect(options),
      tls: await viaTls(options),
      context: await viaTls({ secureContext: tls.createSecureContext(options) }),
      contextAndOther: await viaTls(extended(options, other)),
      contextAndGood: await viaTls(extended(options, good)),
      pooledSocket: await afterDefault(new https.Agent({ keepAlive: true }), options),
      cachedSession: await afterDefault(new https.Agent(), options),
    });
    console.log(JSON.stringify([await all({}), await all({ ca: [] }), await all({ ca: [], serverName: "localhost" })]));
  `,
    env,
  );
  const verdicts = (node: string, native: string) => ({
    fetch: node,
    session: node,
    ws: native,
    connect: native,
    tls: node,
    context: node,
    contextAndOther: node,
    contextAndGood: "OK",
    pooledSocket: node,
    cachedSession: node,
  });
  expect(result).toEqual([
    verdicts("OK", "OK"),
    verdicts(refused.fetch, "REFUSED"),
    verdicts(refused.fetch, "REFUSED"),
  ]);
});

test.concurrent.each([
  ["the built-in store", "", { SSL_CERT_FILE: "good" } as const],
  ["the default list", "tls.setDefaultCACertificates([good]);", undefined],
])("a server with an empty ca doesn't take client certificates of %s", async (_, setup, env) => {
  const result = await run(
    `
    ${setup}
    const { default: https } = await import("node:https");
    const reply = "HTTP/1.1 200 OK\\r\\nContent-Length: 0\\r\\nConnection: close\\r\\n\\r\\n";
    const onSocket = socket => socket.on("error", () => {}).once("data", () => socket.end(reply));
    const listen = node => new Promise(resolve => node.listen(0, () => resolve(node.address().port)));
    const served = async (port, protocol) =>
      (await viaFetch({ protocol, tls: { ca: good, cert: good, key } }, "https://localhost:" + port)) === "OK";
    const plain = async options =>
      (await viaFetch({}, "http://localhost:" + Bun.serve({ port: 0, ...options, fetch: () => new Response("ok") }).port)) === "OK";
    const all = async options => {
      const identity = { cert: good, key, ...options };
      const mutual = { requestCert: true, rejectUnauthorized: true };
      const native = Bun.serve({ port: 0, http3: true, tls: { ...identity, ...mutual }, fetch: () => new Response("ok") });
      const named = tls.createServer({ cert: good, key, ...mutual }, onSocket);
      named.addContext("localhost", identity);
      return {
        serve: await served(native.port),
        http3: await served(native.port, "http3"),
        listen: await served(Bun.listen({ hostname: "localhost", port: 0, tls: { ...identity, ...mutual }, socket: { data: socket => socket.end(reply) } }).port),
        https: await served(await listen(https.createServer({ ...identity, ...mutual }, (req, res) => res.end("ok")))),
        tls: await served(await listen(tls.createServer({ ...identity, ...mutual }, onSocket))),
        addContext: await served(await listen(named)),
        withoutRequestCert: await served(await listen(tls.createServer(identity, onSocket))),
        aloneIsNoTls: [await plain({ tls: options }), await plain({ tls: [options] }), await plain(options)],
      };
    };
    console.log(JSON.stringify([await all({}), await all({ ca: [] })]));
  `,
    env,
  );
  const verdicts = (served: boolean) => ({
    serve: served,
    http3: served,
    listen: served,
    https: served,
    tls: served,
    addContext: served,
    withoutRequestCert: true,
    aloneIsNoTls: [true, true, true],
  });
  expect(result).toEqual([verdicts(true), verdicts(false)]);
});

test("https.Agent doesn't give a ca without content the name of no ca", () => {
  const agent = new https.Agent();
  const names = [[], [""], Buffer.alloc(0), [Buffer.alloc(0)]].map(ca => agent.getName({ host: "localhost", ca }));
  expect(names).not.toContain(agent.getName({ host: "localhost" }));
});

// fetch.preconnect() does nothing on Windows.
test.skipIf(isWindows).concurrent.each(["http", "https"])(
  "fetch.preconnect() opens the %s connection that fetch() then takes",
  async scheme => {
    const result = await run(`
    let connections = 0;
    const opened = Promise.withResolvers();
    const origin = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: ${scheme === "https" ? "{ key, cert: good }" : "undefined"},
      socket: {
        open() {
          connections++;
          if (${scheme === "http"}) opened.resolve();
        },
        handshake: opened.resolve,
        data: socket => void socket.end("HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\nConnection: close\\r\\n\\r\\nok"),
      },
    });
    const url = "${scheme}://127.0.0.1:" + origin.port + "/";
    tls.setDefaultCACertificates([good]);
    fetch.preconnect(url);
    await opened.promise;
    // A whole request to another origin: the HTTP thread has pooled the new socket by the end of it.
    await viaFetch();
    const body = await (await fetch(url)).text();
    console.log(JSON.stringify({ body, connections }));
  `);
    expect(result).toEqual({ body: "ok", connections: 1 });
  },
);

test.concurrent("sets error.cause.code on a certificate failure", async () => {
  const result = await run(`
    const error = await fetch(server.url).catch(e => e);
    console.log(JSON.stringify({ code: error.code, cause: error.cause?.code }));
  `);
  expect(result).toEqual({ code: "DEPTH_ZERO_SELF_SIGNED_CERT", cause: "DEPTH_ZERO_SELF_SIGNED_CERT" });
});

test.concurrent("a native server checks client certificates against the default list", async () => {
  const result = await run(`
    const mtls = () => {
      const strict = Bun.serve({
        port: 0,
        tls: { cert: good, key, requestCert: true, rejectUnauthorized: true },
        fetch: () => new Response("ok"),
      });
      return viaFetch({ tls: { ca: [good], cert: clientCert, key: clientKey } }, strict.url);
    };
    tls.setDefaultCACertificates([other]);
    const issuerListed = await mtls();
    tls.setDefaultCACertificates([good]);
    console.log(JSON.stringify({ issuerListed, issuerAbsent: (await mtls()) === "OK" ? "OK" : "REFUSED" }));
  `);
  expect(result).toEqual({ issuerListed: "OK", issuerAbsent: "REFUSED" });
});

test.concurrent("an explicit ca wins over the default list", async () => {
  const result = await run(`
    tls.setDefaultCACertificates([other]);
    const opts = { tls: { ca: [good] } };
    console.log(JSON.stringify({ fetch: await viaFetch(opts), ws: await viaWs(opts) }));
  `);
  expect(result).toEqual({ fetch: "OK", ws: "OK" });
});

test.concurrent("TLS options without ca still use the default list", async () => {
  const result = await run(`
    tls.setDefaultCACertificates([good]);
    const opts = { tls: { serverName: "localhost" } };
    console.log(JSON.stringify({ fetch: await viaFetch(opts), ws: await viaWs(opts) }));
  `);
  expect(result).toEqual({ fetch: "OK", ws: "OK" });
});

test.concurrent("a FetchSession with TLS options follows the list", async () => {
  const result = await run(
    `
    const create = ca => new Bun.FetchSession({ tls: { rejectUnauthorized: true, ca } });
    const [used, unused, ownCA] = [create(), create(), create(good)];
    const all = async () => [await viaFetch({ session: used }), await viaFetch({ session: unused }), await viaFetch({ session: ownCA })];
    const before = await viaFetch({ session: used });
    tls.setDefaultCACertificates([]);
    const emptied = await all();
    tls.setDefaultCACertificates([good]);
    console.log(JSON.stringify({ before, emptied, filled: await all() }));
  `,
    { SSL_CERT_FILE: "good" },
  );
  expect(result).toEqual({ before: "OK", emptied: [refused.fetch, refused.fetch, "OK"], filled: ["OK", "OK", "OK"] });
});

test.concurrent("a RedisClient with TLS options follows the list when it connects", async () => {
  const result = await run(
    `
    const redis = Bun.listen({
      hostname: "localhost",
      port: 0,
      tls: { cert: good, key },
      socket: { data: socket => void socket.write("+OK\\r\\n") },
    });
    const create = ca =>
      new Bun.RedisClient("rediss://localhost:" + redis.port, { tls: { rejectUnauthorized: true, ca }, autoReconnect: false });
    const connect = client => client.connect().then(() => (client.close(), "OK"), () => "REFUSED");
    const [used, unused, ownCA] = [create(), create(), create(good)];
    const all = async () => [await connect(used), await connect(unused), await connect(ownCA)];
    const before = await connect(used);
    tls.setDefaultCACertificates([]);
    const emptied = await all();
    tls.setDefaultCACertificates([good]);
    console.log(JSON.stringify({ before, emptied, filled: await all() }));
  `,
    { SSL_CERT_FILE: "good" },
  );
  expect(result).toEqual({ before: "OK", emptied: ["REFUSED", "REFUSED", "OK"], filled: ["OK", "OK", "OK"] });
});

test.concurrent("a worker has its own default list", async () => {
  const result = await run(`
    tls.setDefaultCACertificates([good]);
    const worker = new Worker(URL.createObjectURL(new Blob([\`
      fetch(\${JSON.stringify(server.url.href)}).then(() => "OK", e => e.code).then(postMessage);
    \`])));
    const { promise, resolve } = Promise.withResolvers();
    worker.onmessage = e => resolve(e.data);
    console.log(JSON.stringify({ main: await viaFetch(), worker: await promise }));
  `);
  expect(result).toEqual({ main: "OK", worker: "DEPTH_ZERO_SELF_SIGNED_CERT" });
});

// The peak is read from /proc. A debug or sanitizer build takes 3 seconds to parse 20,000 certificates.
test
  .skipIf(!isLinux || isDebug || isASAN)
  .concurrent("a bundle of 20,000 certificates raises peak RSS by less than 20 MiB", async () => {
    const script = `
    const tls = require("node:tls"), cert = tls.rootCertificates[0] + "\\n", bundle = Buffer.alloc(20_000 * cert.length, cert);
    const peak = () => /VmHWM:\\s+(\\d+)/.exec(require("node:fs").readFileSync("/proc/self/status", "utf8"))[1];
    tls.setDefaultCACertificates([cert]);
    const before = peak();
    tls.setDefaultCACertificates([bundle]);
    console.log(JSON.stringify({ deltaMiB: (peak() - before) / 1024 }));
  `;
    await expectRssDeltaBelow(["-e", script], { release: 20, debug: 20 });
  });
