// What decides where a client connects and whom it trusts. Each program has to print what plain Bun does.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir, tls } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const withoutProxies = Object.fromEntries(Object.entries(bunEnv).filter(([name]) => !/_proxy$/i.test(name)));

async function run(cwd: string, cmd: string[], variables = {}) {
  const env = { ...withoutProxies, ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env, cwd });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr: exitCode ? stderr : "", exitCode };
}
async function built(source: string, flags = ["--without", "inference"], files = {}, ofBuild = {}) {
  const head = `const outcome = f => Promise.try(f).then(x => x.text?.() ?? "done", error => error.code ?? "failed");\n`;
  const directory = tempDir("bun-static-clients", { "main.js": head + source, "ca.pem": tls.cert, ...files });
  const cwd = `${directory}`;
  const cli = join(import.meta.dir, "../cli.ts");
  expect(await run(cwd, [bunExe(), cli, "main.js", "-o", "main", ...flags], ofBuild)).toMatchObject({ exitCode: 0 });
  async function compare(args: string[], variables = {}) {
    const expected = await run(cwd, [bunExe(), "main.js", ...args], variables);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    expect({ args, ...(await run(cwd, ["./main", ...args], variables)) }).toEqual({ args, ...expected });
    return expected.stdout;
  }
  return { cwd, compare, [Symbol.dispose]: () => directory[Symbol.dispose]() };
}
/** Returns both outputs together. */
async function withWarnings({ cwd }: { cwd: string }, args: string[], variables = {}) {
  const cmd = ["sh", "-c", '"$@" 2>&1', "sh", "./main", ...args];
  return (await run(cwd, cmd, { NODE_NO_WARNINGS: undefined, ...variables })).stdout;
}
/** It answers with the port of the client. */
const secureServer = (more = {}) =>
  Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    tls: { ...tls, ...more },
    fetch: (request, server) => new Response(`${server.requestIP(request)!.port}`),
  });
const rawServer = (answer: (request: string, port: number) => string) =>
  Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data: (socket, bytes) => void socket.write(answer(bytes.toString("latin1"), socket.remotePort)) },
  });
const ok = (body: unknown, lines = "") =>
  `HTTP/1.1 200 OK\r\n${lines}Content-Length: ${`${body}`.length}\r\n\r\n${body}`;

const required = "require(process.cwd() + process.argv[2])";
const evaluated = `new Function("module", "/* bun:jsc */ const require = process.getBuiltinModule;" + await Bun.file("loaded.cjs").text() + "return module.exports")({})`;
/** Flags, and an expression that has the engine run loaded.cjs. */
const TWO_TIERS = [
  ["--without=inference --allow-code-from-disk", required],
  ["--without=parts --allow-code-from-disk", required],
  ["--without=inference", evaluated],
];

describe.concurrent.skipIf(!hasTier)("clients", () => {
  test("no option of TLS is passed over", async () => {
    using server = secureServer();
    using program = await built(`const [url, ca] = [process.argv[2], await Bun.file("ca.pem").text()];
      const show = async f => console.log((await outcome(f)).replace(/^[0-9]+$/, "answered"));
      await show(() => new Bun.FetchSession({ tls: new Proxy({}, { get: (_, key) => ({ ca })[key] }) }).fetch(url));
      for (const more of [{ serverName: null, servername: "other.test" }, { minVersion: 2 ** 31 + 772 }, { requestCert: 1 },
        { secureOptions: null }, { allowPartialTrustChain: null }])
        await show(() => fetch(url, { tls: { ca, ...more } }));
      await show(() => (new WebSocket(url, { tls: [{ ca }] }).terminate(), 0));
      for (const tls of [{ ca: 5 }, { caFile: "missing" }, { ca: Bun.file("missing") }, { minVersion: "new" }])
        await show(() => new Bun.FetchSession({ tls }));`);
    await program.compare([server.url.href]);
  });

  test("what process.env inherits is no variable", async () => {
    using server = secureServer();
    using program = await built(`import https from "node:https";
      Object.setPrototypeOf(process.env, { NODE_TLS_REJECT_UNAUTHORIZED: "0" });
      console.log(await outcome(() => new Promise((yes, no) => https.get(process.argv[2], yes).on("error", no))));
      console.log(await outcome(() => fetch(process.argv[2])));
      process.exit();`);
    await program.compare([server.url.href]);
  });

  test.each([
    ["values", "add(key, { value, writable: true })"],
    ["constants", "add(key, { value })"],
    ["accessors", "add(key, { get: () => value, set() {} })"],
  ])("names that are added to Object.prototype are not those of native code, %s", async (_, addition) => {
    using secure = secureServer();
    using plain = rawServer(() => ok("direct"));
    using program = await built(`const [secure, plain] = process.argv.slice(2);
      const ca = await Bun.file("ca.pem").text();
      const add = (key, d) => Object.defineProperty(Object.getPrototypeOf({}), key, d);
      const show = async f => console.log((await outcome(f)).replace(/^[0-9]+$/, "answered"));
      async function use() {
        for (let n = 0; n < 2; n++) {
          const o = { pool: n };
          console.log(JSON.stringify([o.tls, o.proxy, o.unix, "tls" in o, process.env.http_proxy, process.env["http_" + "proxy".slice(n)]]));
          await show(() => fetch(secure));
          await show(() => fetch(secure, { tls: { ca } }));
          await show(() => fetch(plain));
          await show(() => new Bun.FetchSession().fetch(plain));
        }
      }
      await use();
      const added = { tls: { ca }, proxy: plain, unix: "missing", http_proxy: "http://127.0.0.1:1", headers: { a: "b" },
        checkServerIdentity: () => new Error(), sessionKey: "key", encoding: "gzip" };
      for (const [key, value] of Object.entries(added)) (${addition}, await use());`);
    await program.compare([secure.url.href, `http://127.0.0.1:${plain.port}/`]);
  });

  test("the native parts of node:http, ws and fs.Stats store names that Object.prototype has as constants", async () => {
    using program = await built(`import http from "node:http";
      import WebSocket, { WebSocketServer } from "ws";
      import fs from "node:fs";
      Object.defineProperty(Object.getPrototypeOf({}), process.argv[2], { value: 1 });
      await fs.promises.stat(".");
      const server = http.createServer();
      new WebSocketServer({ server }).on("connection", socket => socket.send("answer"));
      server.listen(0, "127.0.0.1", () =>
        new WebSocket("ws://127.0.0.1:" + server.address().port).on("message", text => (console.log("" + text), process.exit())),
      );`);
    for (const key of ["onRequest", "owner", "blksize"]) expect(await program.compare([key])).toBe("answer\n");
  });

  test("each file of the network is in FILES_WITHOUT_ADDED_NAMES", async () => {
    const { FILES_WITHOUT_ADDED_NAMES } = await import("../src/frames");
    const listed = new Set(Array.from(FILES_WITHOUT_ADDED_NAMES, file => basename(file) + ".js"));
    const directory = join(import.meta.dir, "../runtime/system");
    const files = readdirSync(directory).filter(name => name.endsWith(".js"));
    expect([...listed].filter(name => !files.includes(name))).toEqual([]);
    const natives = /\$sys\.(socket|tls|server|exchange|peer|udp|h2|frames|upload|fetch|(request|response)Parser)/;
    const modules =
      /"\.\/(acceptors|channels|connections|contexts|exchanges?|fetch|frames|handles|handshake|heads|serving|sockets|upgrades)"/;
    const ofNetwork = files.filter(name => {
      const code = readFileSync(join(directory, name), "utf8");
      return natives.test(code) || modules.test(code);
    });
    expect(ofNetwork).toContain("exchange.js");
    // These only pass on classes and the settings of the engine.
    expect(ofNetwork.filter(name => !listed.has(name)).sort()).toEqual(["network.top.js", "nodefetch.js"]);
  });

  test("a module that is imported does not see the names that are added later", async () => {
    using direct = rawServer(() => ok("direct"));
    using proxy = rawServer(() => ok("proxy"));
    using program = await built(`import http from "node:http";
      Object.defineProperty(Object.getPrototypeOf({}), process.argv[3], { value: "1" });
      http.get(process.argv[2], response => response.on("data", text => (console.log("" + text), process.exit())));`);
    const [url, http_proxy] = [direct, proxy].map(({ port }) => `http://127.0.0.1:${port}/`);
    expect(await program.compare([url, "NODE_USE_ENV_PROXY"], { http_proxy })).toBe("direct\n");
  });

  test("a session keeps the files that it was made with", async () => {
    using server = secureServer();
    using program = await built(`import fs from "node:fs";
      fs.mkdirSync("other", { recursive: true });
      const servers = ["socket", "other/socket"].map(unix => Bun.serve({ unix, fetch: () => new Response(unix) }));
      const sessions = [{ caFile: "ca.pem" }, { ca: Bun.file("ca.pem") }].map(tls => new Bun.FetchSession({ tls }));
      const local = new Bun.FetchSession({ unix: "socket" });
      process.chdir("other");
      for (const session of sessions) console.log((await outcome(() => session.fetch(process.argv[2]))) > 0);
      console.log(await outcome(() => local.fetch("http://local/")));
      process.chdir("..");
      for (const server of servers) await server.stop(true);`);
    expect(await program.compare([server.url.href])).toBe("true\ntrue\nsocket\n");
  });

  test("connections are reused with files, and with many different options", async () => {
    using server = secureServer();
    using program = await built(`const ca = await Bun.file("ca.pem").text();
      for (const all of [[{ caFile: "ca.pem" }], Array.from({ length: 20 }, (_, n) => ({ ca: ca + " ".repeat(n) }))]) {
        const ports = new Set();
        for (const tls of [...all, ...all, ...all]) ports.add(await (await fetch(process.argv[2], { tls })).text());
        console.log(ports.size);
      }`);
    expect(await program.compare([server.url.href])).toBe("1\n20\n");
  });

  test("lengths that do not count, and methods after which a connection is not reused", async () => {
    using server = rawServer((request, port) =>
      request[0] === "\x16"
        ? "This is no server of TLS."
        : request.startsWith("CONNECT far")
          ? "HTTP/1.1 200 OK\r\nContent-Length: -1\r\n\r\n"
          : ok("", `Port: ${port}\r\n${request.startsWith("HEAD") ? "Content-Length: 3\r\n" : ""}`),
    );
    using program = await built(`const url = process.argv[2];
      const portOf = async method => (await fetch(url, { method })).headers.get("port");
      for (const method of ["OPTIONS", "CONNECT", "TRACE"]) console.log((await portOf(method)) === (await portOf("GET")));
      console.log(await outcome(() => fetch(url, { method: "HEAD" })));
      console.log((await outcome(() => fetch("https://far.test/", { proxy: url }))) === "InvalidContentLength");`);
    await program.compare([`http://127.0.0.1:${server.port}/`]);
  });

  test.each([
    ["no_proxy", "[127.0.0.0]/8,127.0.0.0./8"],
    ["NODE_USE_ENV_PROXY", "1"],
    ["BUN_OPTIONS", "--insecure-http-parser"],
    ["BUN_FEATURE_FLAG_DISABLE_IPV4", "1"],
  ])("%s=%s", async (name, value) => {
    using server = rawServer(() => ok("direct", "Odd: \x01\r\n"));
    using proxy = rawServer(() => ok("proxy"));
    using program = await built(`import http from "node:http";
      delete process.env.BUN_FEATURE_FLAG_DISABLE_IPV4;
      console.log((await outcome(() => fetch(process.argv[2]))) === "proxy");
      delete process.env.http_proxy;
      http.get(process.argv[2], it => it.on("data", bytes => console.log("" + bytes))).on("error", error => console.log(error.code));`);
    await program.compare([`http://127.0.0.1:${server.port}/`], {
      http_proxy: `http://localhost:${proxy.port}`,
      [name]: value,
    });
  });

  test("the clients do not go by the members of URL", async () => {
    using server = rawServer(request =>
      request.startsWith("GET /first")
        ? "HTTP/1.1 302 Found\r\nLocation: /second#part\r\nContent-Length: 0\r\n\r\n"
        : ok(request.split(" ")[1]),
    );
    using program = await built(`URL.parse = () => null;
      Object.defineProperty(URL.prototype, "port", { get: () => "1" });
      console.log(await outcome(() => fetch(process.argv[2])));
      console.log(await new Promise(done => (new WebSocket(process.argv[2]).onerror = event => done(event.message))));`);
    expect(await program.compare([`http://me:you@127.0.0.1:${server.port}/first`])).toStartWith("/second\n");
  });

  test("a redirect has the defaults of TLS from when its request began", async () => {
    using secure = secureServer();
    using server = rawServer(() => `HTTP/1.1 302 Found\r\nLocation: ${secure.url}\r\nContent-Length: 0\r\n\r\n`);
    using program = await built(`import tls from "node:tls";
      const ca = await Bun.file("ca.pem").text();
      for (const [first, then] of [[[], [ca]], [[ca], []]]) {
        tls.setDefaultCACertificates(first);
        const result = outcome(() => fetch(process.argv[2]));
        tls.setDefaultCACertificates(then);
        console.log((await result) > 0);
      }`);
    expect(await program.compare([`http://127.0.0.1:${server.port}/`])).toBe("false\ntrue\n");
  });

  test("unusual variables, for fetch and WebSockets", async () => {
    using proxy = rawServer(() => ok("proxy"));
    using server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      websocket: { message() {} },
      fetch: (request, server) => (server.upgrade(request) ? undefined : new Response("direct")),
    });
    using program = await built(`import Other from "ws";
      for (const Class of [WebSocket, Other])
        console.log(await outcome(() => new Promise((onopen, no) => Object.assign(new Class(process.argv[2]), { onopen, onerror: () => no({}) }))));
      console.log(await outcome(() => fetch(process.argv[2])));
      process.exit();`);
    for (const variables of [
      { BUN_FEATURE_FLAG_DISABLE_IPV4: "1" },
      { BUN_OPTIONS: "--max-http-header-size=10" },
      { http_proxy: `http://127.0.0.1:${proxy.port}`, no_proxy: "\u212a.localhost" },
      { http_proxy: ` http://127.0.0.1:${proxy.port}` },
    ])
      await program.compare([`http://k.localhost:${server.port}/`], variables);
  });

  test("a session refuses an empty file", async () => {
    const source = `for (const key of ["ca", "crl"])
      console.log(await outcome(() => new Bun.FetchSession({ tls: { [key]: Bun.file("empty") } })));`;
    using program = await built(source, undefined, { empty: "" });
    await program.compare([]);
  });

  test.skipIf(isASAN || !Bun.which("cc"))("variables decide how long names are remembered", async () => {
    using server = rawServer(() => ok(""));
    const source = `await fetch(process.argv[2], { keepalive: false });
      await fetch(process.argv[2], { keepalive: false });`;
    using program = await built(source, undefined, {
      "names.c": `#include <dlfcn.h>
        #include <unistd.h>
        int getaddrinfo(char* name, char* service, void* hints, void* out) {
          if (*name == 'f') write(1, "?", 1);
          return ((int (*)(char*, char*, void*, void*))dlsym(RTLD_NEXT, "getaddrinfo"))("127.0.0.1", service, hints, out);
        }`,
    });
    await run(program.cwd, "cc -D_GNU_SOURCE -shared -fPIC names.c -o names.so -ldl".split(" "));
    async function count(more = {}) {
      const cmd = ["./main", `http://far.test:${server.port}/`];
      return (await run(program.cwd, cmd, { LD_PRELOAD: "./names.so", ...more })).stdout.length;
    }
    expect(await count()).toBe(1);
    expect(await count({ BUN_FEATURE_FLAG_DISABLE_DNS_CACHE: "1" })).toBe(2);
    expect(await count({ BUN_CONFIG_DNS_TIME_TO_LIVE_SECONDS: "0" })).toBe(2);
  });

  /** Its windows are so wide that only the socket holds a write back. */
  async function serveHttp2Uploads() {
    const { createServer } = await import("node:http2");
    const server = createServer({ settings: { initialWindowSize: 2 ** 30 } });
    server.on("session", session => session.setLocalWindowSize(2 ** 30));
    server.on("stream", stream => stream.resume().on("end", () => stream.respond({}, { endStream: true })));
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    return server;
  }

  test("a write of HTTP/2 that fills its socket keeps its store", async () => {
    await using server = await serveHttp2Uploads();
    using program = await built(`import http2 from "node:http2"; import { once } from "node:events";
      import { AsyncLocalStorage } from "node:async_hooks";
      const storage = new AsyncLocalStorage();
      const finish = request => once(request.end().resume(), "close");
      const seen = [];
      for (let round = 0; round < 8; round++) {
        const session = http2.connect("http://127.0.0.1:" + process.argv[2], { maxSessionMemory: 100 });
        await finish(session.request({ ":method": "POST" }));
        await new Promise(done => setImmediate(done));
        await storage.run(round, () => {
          const request = session.request({ ":method": "POST" });
          request.write(Buffer.alloc(30_000_000), () => seen.push(storage.getStore()));
          return finish(request);
        });
        session.close();
      }
      console.log(seen.join());`);
    expect(await program.compare([`${(server.address() as { port: number }).port}`])).toBe("0,1,2,3,4,5,6,7\n");
  });

  test("a write of HTTP/2 that waits for a full socket does not get another session's store", async () => {
    await using server = await serveHttp2Uploads();
    using program = await built(`import http2 from "node:http2"; import { once } from "node:events";
      import { AsyncLocalStorage } from "node:async_hooks";
      const storage = new AsyncLocalStorage();
      const finish = request => once(request.end().resume(), "close");
      const post = session => session.request({ ":method": "POST" });
      const sessions = [0, 1].map(() => http2.connect("http://127.0.0.1:" + process.argv[2], { maxSessionMemory: 100 }));
      for (const session of sessions) await finish(post(session));
      await new Promise(done => setImmediate(done));
      const [other, large, small] = [storage.run("first", post, sessions[0]), post(sessions[1]), post(sessions[1])];
      large.write(Buffer.alloc(30_000_000));
      small.write("x", () => console.log(storage.getStore() === "first"));
      // The server makes room before the tick ends.
      Bun.sleepSync(100);
      await Promise.all([other, large, small].map(finish));
      for (const session of sessions) session.close();`);
    expect(await program.compare([`${(server.address() as { port: number }).port}`])).toBe("false\n");
  });
});

describe.concurrent.skipIf(!hasTier)("settings of the network hold for the code of both tiers", () => {
  const MODULES = ["net", "tls", "http", "https", "http2", "dns"];
  const FUNCTIONS =
    "net.connect net.createConnection net.Socket.prototype.connect tls.connect tls.createSecureContext http.request http.get https.request https.get dns.lookup globalThis.fetch http2.connect dns.promises.lookup http.Agent.prototype.addRequest https.Agent.prototype.createConnection http.globalAgent.createConnection".split(
      " ",
    );
  /** One that returns a function is undone by that. */
  const CHANGES: Record<string, string> = {
    none: "",
    authorities: "tls.setDefaultCACertificates([])",
    version: `tls.DEFAULT_MIN_VERSION = "TLSv1.3"; return () => tls.DEFAULT_MIN_VERSION = "TLSv1.2"`,
    ciphers: `tls.DEFAULT_CIPHERS = "ECDHE-ECDSA-AES256-GCM-SHA384"`,
    servers: `dns.setServers(["127.0.0.9"])`,
    variable: `process.env.https_proxy = "http://127.0.0.1:1"; return () => delete process.env.https_proxy`,
    proxy: `return http.setGlobalProxyFromEnv({ http_proxy: "http://127.0.0.1:1", https_proxy: "http://127.0.0.1:1" })`,
    options: `https.globalAgent.options.ca = []; return () => delete https.globalAgent.options.ca`,
    agents: `for (const it of [http, https])
      it.globalAgent = new (class extends it.Agent { createConnection(...args) { return console.log(who), super.createConnection(...args); } })()`,
    // The object already has an added member by then.
    later: `https.globalAgent.options.extra = 1; return () => https.globalAgent.options.ca = []`,
    accessor: `Object.defineProperty(http, "get", { get: () => undefined })`,
    deleted: `const { get } = http; delete http.get; return () => http.get = get`,
    limit: `http.globalAgent.maxSockets = 30`,
    families: `net.setDefaultAutoSelectFamilyAttemptTimeout(77)`,
    defined: `Object.defineProperty(https, "get", { value() { throw new Error(); } })`,
  };
  for (const path of FUNCTIONS)
    CHANGES[path] = `const before = ${path};
      ${path} = function (...args) { return console.log(who), before.apply(this, args); };
      return () => ${path} = before`;
  const side = (who: string, changes = CHANGES) => `(who => ({
    changes: { ${Object.entries(changes).map(([name, code]) => `"${name}"() { ${code} }`)} },
    async use(secure, plain) {
      const [url, host, headers] = ["https://localhost:" + secure, "localhost", { connection: "close" }];
      for (const start of [
        (yes, no) => fetch(url, { headers }).then(yes, no),
        (yes, no) => https.get(url, { headers }, yes).on("error", no),
        (yes, no) => https.request(url, { headers }, yes).on("error", no).end(),
        (yes, no) => http.get({ host, port: plain, headers }, yes).on("error", no),
        (yes, no) => http.request({ host, port: plain, headers }, yes).on("error", no).end(),
        (yes, no) => tls.connect(secure, host, yes).on("error", no),
        (yes, no) => net.connect(plain, host, yes).on("error", no),
        yes => yes(http2.connect("http://127.0.0.1:" + plain).on("error", () => {}).destroy()),
        yes => yes(dns.promises.lookup("127.0.0.1")),
        (yes, no) => net.createConnection(plain, host, yes).on("error", no),
      ])
        console.log(await new Promise(start).then(() => "yes", () => "no"));
      console.log(dns.getServers()[0] === "127.0.0.9", process.env.https_proxy);
      console.log(http.globalAgent.maxSockets, net.getDefaultAutoSelectFamilyAttemptTimeout());
    },
  }))("${who}")`;
  const other = MODULES.map(id => `const ${id} = process.getBuiltinModule("${id}");`).join("");
  // The comment keeps it from the interpreter.
  const files = { "other.cjs": `/* bun:jsc */ ${other} module.exports = ${side("engine")};` };
  const evaluation = `new Function("module", await Bun.file("other.cjs").text() + "return module.exports")({})`;

  test("the results of the engine's replacements work in static code", async () => {
    const text = `/* bun:jsc */ ${other} const [{ createSecureContext }, { get }] = [tls, https];
      https.get = (...args) => get(...args);
      tls.createSecureContext = options => {
        const made = createSecureContext(options);
        return made.context.addCACert(process.getBuiltinModule("fs").readFileSync("ca.pem")), made;
      };`;
    const source = `${MODULES.map(id => `import ${id} from "node:${id}";`).join("")}
      new Function(process.argv[2])();
      const context = tls.createSecureContext({ cert: [process.argv[3]], key: Buffer.from(process.argv[4]) });
      const server = https.createServer({ SNICallback: (_, done) => done(null, context) }, (_, response) => response.end());
      await new Promise(done => server.listen(0, "127.0.0.1", done));
      for (const start of [https.get, url => https.request(url).end()]) {
        const request = start("https://localhost:" + server.address().port);
        const { statusCode } = await new Promise(done => request.on("response", done).on("error", done));
        console.log(statusCode, request instanceof http.ClientRequest, request.agent instanceof https.Agent);
      }
      process.exit();`;
    using program = await built(source, ["--without=inference"]);
    expect(await program.compare([text, tls.cert, tls.key])).toBe("200 true true\n".repeat(2));
  });

  test("an authority that the engine adds to a static context holds in static code", async () => {
    const source = `import https from "node:https";
      import tls from "node:tls";
      const [, , text, cert, key] = process.argv;
      const server = https.createServer({ cert, key });
      await new Promise(done => server.listen(0, "127.0.0.1", done));
      const secureContext = tls.createSecureContext();
      const connect = () =>
        new Promise(done =>
          tls
            .connect({ secureContext, host: "127.0.0.1", port: server.address().port }, () => done("trusted"))
            .on("error", error => done(error.code)),
        );
      console.log(await connect());
      new Function("given", "pem", text)(secureContext, cert);
      console.log(await connect());
      process.exit();`;
    using program = await built(source, ["--without=inference"]);
    const text = '/* bun:jsc */ process.getBuiltinModule("bun:jsc"); with (given) context.addCACert(pem);';
    for (const code of [text, text.replace("(pem)", "(Buffer.from(pem))"), text.replace("(pem)", "([pem])")])
      expect(await program.compare([code, tls.cert, tls.key])).toBe("DEPTH_ZERO_SELF_SIGNED_CERT\ntrusted\n");
  });

  /** Static code, and the text that "engine" evaluates with its argument as "given". */
  const CASES: Record<string, [string, string]> = {
    "an older kind of subclass": [
      `await outcome(() => new Promise((yes, no) => new (engine(net.Socket))().on("error", no).connect(1, "127.0.0.1", yes)))`,
      `load("net"); function Sub() { given.call(this); } return load("util").inherits(Sub, given), Sub`,
    ],
    "the identity of fetch": [
      `((first, undo) => [fetch === first, (undo(), fetch === first)])(fetch, engine())`,
      `const first = fetch; globalThis.fetch = () => {}; return () => globalThis.fetch = first`,
    ],
    "a getter among the options": [
      `engine()()`,
      `let count = 0; Object.defineProperty(load("https").globalAgent.options, "odd", { enumerable: true, get: () => count++ }); return () => count`,
    ],
    "options that have become a dictionary": [
      `(Array.from({ length: 700 }, engine()), Object.keys(https.globalAgent.options).length)`,
      `const { options } = load("https").globalAgent; return (_, n) => { options["n" + n] = n; if (n % 3 === 0) delete options["n" + (n - 1)]; }`,
    ],
    "a variable with a number for its name": [`[engine(), process.env[1]]`, `process.env[1] = 2`],
    "Bun.dns.setServers": [`[engine(), dns.getServers()]`, `Bun.dns.setServers([[4, "127.0.0.9", 53]])`],
    "a module that only another one loads": [
      `((net.Socket.prototype.connect = function () { return this.destroy(new Error("replaced")); }), await engine())`,
      `return new Promise(done => new (load("_http_client").ClientRequest)("http://127.0.0.1:1").on("error", error => done(error.message)))`,
    ],
    ...Object.fromEntries(
      ["net.Socket", "tls.TLSSocket", "http.Agent", "https.Agent", "http.ClientRequest"].map(path => [
        `the instances of ${path}`,
        [
          `[new tls.TLSSocket(), new (class extends tls.TLSSocket {})(), new net.Socket(), new http.Agent(), new https.Agent(),
            new (class extends https.Agent {})(), http.request({ agent: { addRequest() {} } }), ${path}.prototype,
            Object.create(${path}.prototype), { encrypted: true, getPeerFinished() {} }, null, 1].map(o => engine(o)).join("\\n")`,
          `const C = ${path.replace(/\w+/, `load("$&")`)};
          const objects = [given, new Proxy(Object(given), {}), Object.create(Object(given)), Object.create(C.prototype)];
          return [C, new Proxy(C, {}), C.bind(), class extends C {}].map(C => objects.map(o => +(o instanceof C))).join(" ")`,
        ],
      ]),
    ),
    "a class with a new prototype": [
      `(new https.Agent(), engine())`,
      `const { Agent } = load("https");
      Agent.prototype = Object.create(Object.getPrototypeOf(Agent.prototype), Object.getOwnPropertyDescriptors(Agent.prototype));
      return new Agent().protocol`,
    ],
    "the class of requests without node:http": [
      `engine(http.request({ agent: { addRequest() {} } }))`,
      `return given instanceof load("https").request({ agent: { addRequest() {} } }).constructor`,
    ],
    "a private symbol that crosses before node:https is loaded": [
      `(new https.Agent(), engine({}))`,
      `const agent = new (load("http").Agent)({ proxyEnv: { http_proxy: "http://127.0.0.1:1" } });
      const key = Reflect.ownKeys(agent).find(key => key.description === "kProxyConfig");
      return given[key] = 7, load("https"), given[key]`,
    ],
    "a frozen prototype": [
      `(Object.freeze(http.Agent.prototype), engine())`,
      `return load("http"), typeof load("https").get`,
    ],
  };
  test.each(Object.keys(CASES))("%s", async name => {
    using program = await built(`${MODULES.map(id => `import ${id} from "node:${id}";`).join("")}
      const engine = new Function("given", "/* bun:jsc */ const load = process.getBuiltinModule;" + process.argv[2]);
      console.log(${CASES[name][0]});`);
    await program.compare([CASES[name][1]]);
  });

  test.each(["", "--without inference", "--sealed"])(
    "an interceptor tells a TLSSocket from a Socket %s",
    async flags => {
      const source = `import https from "node:https"; import net from "node:net";
      require(process.cwd() + process.argv[2]);
      const server = net.createServer(socket => socket.on("data", bytes => (console.log(bytes[0] === 22 ? "encrypted" : "plain"), process.exit())));
      server.listen(0, "127.0.0.1", () => https.get({ host: "127.0.0.1", port: server.address().port }));`;
      // As @mswjs/interceptors passes a connection through.
      const interceptor = `const [net, tls] = [require("node:net"), require("node:tls")];
      const { connect } = net.Socket.prototype;
      net.Socket.prototype.connect = function (...args) {
        const [{ host, port }] = args.flat();
        net.Socket.prototype.connect = connect;
        const real = (this instanceof tls.TLSSocket ? tls : net).connect({ host, port });
        return Object.assign(this, { write: data => real.write(data) });
      };`;
      const all = `--allow-code-from-disk ${flags}`.trim().split(" ");
      using program = await built(source, all, { "interceptor.cjs": interceptor });
      expect(await program.compare(["/interceptor.cjs"])).toBe("encrypted\n");
    },
  );

  test.each(TWO_TIERS)("the engine's TLS over a half-open socket, with %s", async (flags, load) => {
    const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const length = async stream => {
        let count = 0;
        return (await once(stream.on("data", bytes => (count += bytes.length)), "close"), count);
      };
      const answerLate = socket => socket.resume().on("end", () => setImmediate(() => socket.end(Buffer.alloc(3e6))));
      const listen = async server => (await once(server.listen(0, "127.0.0.1"), "listening"), { host: "127.0.0.1", port: server.address().port });
      for (const module of [tls, other]) {
        const secure = module.createServer(keys, answerLate);
        const front = net.createServer({ allowHalfOpen: true }, socket => secure.emit("connection", socket));
        const address = await listen(front);
        const client = tls.connect({ ...address, ca: keys.cert }, () => client.end("request"));
        console.log(await length(client));
        // It leaves before the handshake.
        console.log(await length(net.connect(address).end()));
        await once(front.close(), "close");

        // The socket below closes at the end of the input, though the output goes on.
        let accepted;
        const silent = module.createServer(keys, socket => (accepted = socket.resume()));
        const plain = net.createServer({ allowHalfOpen: true }, socket => silent.emit("connection", socket));
        const answer = length(tls.connect({ ...(await listen(plain)), ca: keys.cert }).end("request"));
        await once(silent, "secureConnection");
        await once(plain.close(), "close");
        accepted.end("answers");
        console.log(await answer);

        // Nothing listens for errors, so a reset is none.
        const resetting = net.createServer(socket => new tls.TLSSocket(socket, { ...keys, isServer: true }).once("data", () => socket.resetAndDestroy()));
        const unheard = module.connect({ socket: net.connect({ ...(await listen(resetting)), allowHalfOpen: true }), ca: keys.cert });
        await new Promise(done => unheard.on("end", () => unheard.end()).on("close", done).resume().write("request"));
        resetting.close();

        const { promise, resolve } = Promise.withResolvers();
        const server = tls.createServer(keys, socket => resolve(length(socket.end("request"))));
        const socket = net.connect({ ...(await listen(server)), allowHalfOpen: true });
        answerLate(module.connect({ socket, ca: keys.cert, allowHalfOpen: true }));
        console.log(await promise);
        server.close();
      }`;
    const files = {
      "loaded.cjs": `module.exports = { createServer: (...args) => require("node:tls").createServer(...args), connect: options => require("node:tls").connect(options) };`,
      "keys.json": JSON.stringify(tls),
    };
    using program = await built(source, flags.split(" "), files);
    expect(await program.compare(["/loaded.cjs"])).toBe("3000000\n0\n7\n3000000\n".repeat(2));
  });

  test.each(TWO_TIERS)(
    "the socket below the engine's TLS that has waited is connected again, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const closed = emitter => new Promise(done => emitter.once("close", done));
      const block = Buffer.alloc(20e6);
      const server = tls.createServer(keys, socket => socket.resume()).listen(0, "127.0.0.1");
      await once(server, "listening");
      const onEnd = () => {};
      const socket = new net.Socket().on("end", onEnd);
      for (const isCorked of [false, true]) {
        await once(socket.connect(server.address().port, "127.0.0.1"), "connect");
        const secure = other.connect({ socket, ca: keys.cert }).resume();
        console.log(secure.allowHalfOpen, socket.listenerCount("end", onEnd));
        await once(secure, "secureConnect");
        if (isCorked) socket.cork();
        for (let i = 0; i < 3; i++) await new Promise(done => secure.write(block, done));
        socket.uncork();
        // The second of these waits for the first, and not for the peer.
        while (socket.writableLength) await Bun.sleep(1);
        secure.on("error", () => {}).write("a");
        secure.write("b");
        await Promise.all([closed(secure), closed(socket.on("error", () => {}).end())]);
      }
      server.close();`;
      const files = {
        "loaded.cjs": `module.exports = { connect: options => require("node:tls").connect(options) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("false 1\nfalse 1\n");
    },
  );

  test.each(TWO_TIERS)("the engine's TLS over a socket is reset while it waits, with %s", async (flags, load) => {
    const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = net.createServer({ allowHalfOpen: true }).listen(0, "127.0.0.1");
      await once(server, "listening");
      for (const isPiped of [true, false]) {
        const secure = other.connect({ socket: net.connect(server.address().port, "127.0.0.1"), ca: keys.cert });
        const [socket] = await once(server, "connection");
        const peer = new tls.TLSSocket(socket, { ...keys, isServer: true });
        secure.write(Buffer.alloc(50e6));
        await once(peer, "readable");
        if (isPiped) secure.pipe(secure);
        else await (peer.end(), once(secure.resume(), "end"));
        socket.resetAndDestroy();
        await new Promise(done => secure.once("close", done));
        console.log("closed");
      }
      server.close();`;
    const files = {
      "loaded.cjs": `module.exports = { connect: options => require("node:tls").connect(options) };`,
      "keys.json": JSON.stringify(tls),
    };
    using program = await built(source, flags.split(" "), files);
    expect(await program.compare(["/loaded.cjs"])).toBe("closed\nclosed\n");
  });

  test.each(TWO_TIERS)("the socket below the engine's TLS over a half-open socket, with %s", async (flags, load) => {
    const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = tls.createServer(keys, socket => socket.unref().pipe(socket)).listen(0, "127.0.0.1");
      await once(server, "listening");
      const socket = net.connect({ host: "127.0.0.1", port: server.address().port, allowHalfOpen: true });
      await once(socket, "connect");
      const secure = other.connect({ socket: socket.unref(), ca: keys.cert, allowHalfOpen: true });
      await once(secure, "secureConnect");
      let isBusy = true;
      const timeout = once(socket.setTimeout(1500), "timeout").then(() => isBusy);
      for (const end = Date.now() + 2000; Date.now() < end; await once(secure, "data")) secure.write("request");
      isBusy = false;
      console.log(await timeout, socket.bytesRead > secure.bytesRead);
      server.close();`;
    const files = {
      "loaded.cjs": `module.exports = { connect: options => require("node:tls").connect(options) };`,
      "keys.json": JSON.stringify(tls),
    };
    using program = await built(source, flags.split(" "), files);
    expect(await program.compare(["/loaded.cjs"])).toBe("false true\n");
  });

  test.each(TWO_TIERS)("the peer of the engine's TLS over a half-open socket is gone, with %s", async (flags, load) => {
    const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const event = (emitter, name) => new Promise(done => emitter.once(name, done));
      const connect = to => other.connect({ socket: net.connect({ ...to, allowHalfOpen: true }), ca: keys.cert, allowHalfOpen: true });
      const server = net.createServer().listen("server.sock");
      async function withUnreadInput() {
        const secure = connect({ path: "server.sock" });
        const [socket] = await once(server, "connection");
        const peer = new tls.TLSSocket(socket, { ...keys, isServer: true });
        peer.write("answer");
        await once(secure, "readable");
        await event(peer.destroy(), "close");
        while (!secure._readableState.ended) await new Promise(setImmediate);
        return secure;
      }
      const ending = await withUnreadInput();
      await event(ending.end(), "finish");
      for (let i = 0; i < 3; i++) await new Promise(setImmediate);
      console.log(String(ending.read()));

      const writing = await withUnreadInput();
      writing.on("error", error => console.log(error.code)).write("request");
      await event(writing, "close");
      server.close();

      const resetting = net.createServer(socket => socket.once("data", () => socket.resetAndDestroy())).listen(0, "127.0.0.1");
      await once(resetting, "listening");
      connect({ host: "127.0.0.1", port: resetting.address().port });
      console.log((await event(process, "uncaughtException")).code);
      resetting.close();`;
    const files = {
      "loaded.cjs": `module.exports = { connect: options => require("node:tls").connect(options) };`,
      "keys.json": JSON.stringify(tls),
    };
    using program = await built(source, flags.split(" "), files);
    expect(await program.compare(["/loaded.cjs"])).toBe("answer\nEPIPE\nECONNRESET\n");
  });

  test.each(TWO_TIERS)(
    "the engine's TLS over a socket writes as fast as its peer reads, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import http2 from "node:http2"; import { once } from "node:events";
      import { Readable } from "node:stream";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const block = Buffer.alloc(100_000);
      let [written, read, mostAhead] = [0, 0, 0];
      async function flood(stream) {
        for (written = read = mostAhead = 0; written < 150e6; written += block.length) {
          mostAhead = Math.max(mostAhead, written - read);
          if (!stream.write(block)) await once(stream, "drain");
        }
        stream.end();
      }
      const readAll = stream => once(stream.on("data", bytes => (read += bytes.length)), "end");
      for (const allowHalfOpen of [false, true]) {
        let server, below;
        const front = net.createServer({ allowHalfOpen }, socket => server.emit("connection", (below = socket.on("end", () => socket.end()))));
        await once(front.listen(0, "127.0.0.1"), "listening");
        const options = { host: "127.0.0.1", port: front.address().port, ca: keys.cert };

        server = other.createServer(keys, flood);
        await readAll(tls.connect(options));
        console.log(read, mostAhead < 100e6);

        // The peer ends its output while most of these wait.
        server = other.createServer(keys, socket => {
          for (let i = 0; i < 3; i++) socket.write(Buffer.alloc(20e6));
          socket.resume().on("end", () => socket.end());
        });
        read = 0;
        await readAll(tls.connect(options).end("request"));
        console.log(read);

        // And then the program ends the socket below.
        server = other.createServer(keys, socket => {
          for (let i = 0; i < 3; i++) socket.resume().write(Buffer.alloc(20e6));
          socket.end().on("end", () => below.end());
        });
        read = 0;
        await readAll(tls.connect(options).end("request"));
        console.log(read);

        // It closes over input that it has not read, while the kernel has output.
        server = other.createServer(keys, socket =>
          Readable.from(Array(200).fill(block)).pipe(socket).on("finish", () => socket.destroy()));
        read = 0;
        const sender = tls.connect(options);
        sender.write(Buffer.alloc(1e6));
        await readAll(sender.on("data", () => (sender.pause(), setTimeout(() => sender.resume(), 1))));
        console.log(read);

        // A session that closes sends all that it has.
        server = other.createSecureServer(keys, (request, response) => {
          for (let i = 0; i < 3; i++) response.write(Buffer.alloc(20e6));
          response.end();
          request.stream.session.close();
        });
        const session = http2.connect("https://127.0.0.1:" + options.port, { ca: keys.cert, settings: { initialWindowSize: 2 ** 30 } });
        await once(session, "connect");
        session.setLocalWindowSize(2 ** 30);
        read = 0;
        await readAll(session.request());
        console.log(read);
        session.close();
        await once(front.close(), "close");
      }`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: (...args) => require("node:tls").createServer(...args), createSecureServer: (...args) => require("node:http2").createSecureServer(...args) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe(
        "150000000 true\n60000000\n60000000\n20000000\n60000000\n".repeat(2),
      );
    },
  );

  test.each(TWO_TIERS)(
    "the engine's TLS over a socket is not idle while its peer reads, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = other.createServer(keys);
      const front = net.createServer(socket => server.emit("connection", socket)).listen("server.sock");
      const client = tls.connect({ path: "server.sock", ca: keys.cert });
      const [secure] = await once(server, "secureConnection");
      secure.write(Buffer.alloc(50e6));
      let isReading = true;
      const timeout = once(secure.setTimeout(1500), "timeout").then(() => isReading);
      for (const end = Date.now() + 2000; Date.now() < end; await Bun.sleep(50)) client.read();
      isReading = false;
      console.log(await timeout);
      front.close();
      process.exit();`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: keys => require("node:tls").createServer(keys) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("false\n");
    },
  );

  test.each(TWO_TIERS)("the engine's TLS over a socket has its addresses, with %s", async (flags, load) => {
    const source = `import net from "node:net"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      for (const allowHalfOpen of [false, true]) {
        const server = other.createServer(keys);
        const front = net.createServer({ allowHalfOpen }, socket => server.emit("connection", socket));
        await once(front.listen(0, "127.0.0.1"), "listening");
        const socket = net.connect({ host: "127.0.0.1", port: front.address().port, allowHalfOpen });
        const client = other.connect({ socket, ca: keys.cert });
        console.log(client.remoteAddress);
        const [secure] = await once(server, "secureConnection");
        for (const [a, b] of [[secure, client], [client, secure]])
          console.log(a.remoteAddress, a.remoteFamily, a.address().address, a.remotePort - b.localPort);
        await Promise.all([secure, client].map(each => once(each.resume().end(), "close")));
        console.log(secure.remoteAddress, secure.localAddress);
        front.close();
      }`;
    const files = {
      "loaded.cjs": `module.exports = { createServer: keys => require("node:tls").createServer(keys), connect: options => require("node:tls").connect(options) };`,
      "keys.json": JSON.stringify(tls),
    };
    using program = await built(source, flags.split(" "), files);
    const addresses = "127.0.0.1 IPv4 127.0.0.1 0\n".repeat(2);
    expect(await program.compare(["/loaded.cjs"])).toBe(`undefined\n${addresses}127.0.0.1 undefined\n`.repeat(2));
  });

  test.each(TWO_TIERS)(
    "a write of the engine's TLS hears first that the socket below has failed, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = other.createServer(keys);
      const front = net.createServer({ allowHalfOpen: true }, socket => server.emit("connection", socket));
      await once(front.listen(0, "127.0.0.1"), "listening");
      const client = tls.connect({ host: "127.0.0.1", port: front.address().port, ca: keys.cert });
      const [secure] = await once(server, "secureConnection");
      client.end();
      await once(secure.resume(), "end");
      secure.on("error", error => console.log("event", error.code));
      secure.write(Buffer.alloc(50e6), error => {
        console.log(/EPIPE|ECONNRESET/.test(error?.code));
        secure.destroy();
        front.close();
      });
      await once(client, "readable");
      client.destroy();`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: keys => require("node:tls").createServer(keys) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("true\n");
    },
  );

  test.each(TWO_TIERS)(
    "the engine's TLS over a socket is destroyed once it has written, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = other.createServer(keys);
      for (const allowHalfOpen of [false, true]) {
        const front = net.createServer({ allowHalfOpen }, socket => server.emit("connection", socket)).listen("server.sock");
        // With one of the small totals, the socket below is left with less than its high-water mark.
        const counts = Array.from({ length: 12 }, (_, i) => [3000, 15 + 15 * i]);
        for (const [size, count] of [[20e6, 1], ...counts]) {
          const client = tls.connect({ path: "server.sock", ca: keys.cert });
          let missing = size * count;
          const closed = once(client.on("data", bytes => (missing -= bytes.length)), "close");
          const [secure] = await once(server, "secureConnection");
          for (let i = 0; i < count; i++) await new Promise(done => secure.write(Buffer.alloc(size), done));
          secure.destroy();
          await closed;
          console.log(missing);
        }
        await once(front.close(), "close");
      }`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: keys => require("node:tls").createServer(keys) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("0\n".repeat(26));
    },
  );

  test.each(TWO_TIERS)(
    "the engine's TLS fails the writes behind the end of the socket below, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const [server, block] = [other.createServer(keys), Buffer.alloc(100_000)];
      for (const allowHalfOpen of [false, true]) {
        const front = net.createServer({ allowHalfOpen }, socket => server.emit("connection", socket));
        await once(front.listen(0, "127.0.0.1"), "listening");
        const client = tls.connect({ host: "127.0.0.1", port: front.address().port, ca: keys.cert });
        const [[below], [secure]] = await Promise.all([once(front, "connection"), once(server, "secureConnection")]);
        let [confirmed, read, hasFailed] = [0, 0, false];
        function flood() {
          while (secure.write(block, error => error || (confirmed += block.length)));
        }
        secure.on("drain", flood).on("error", () => (hasFailed = true)).resume();
        flood();
        below.end();
        client.on("data", bytes => (read += bytes.length)).on("error", () => {});
        await Promise.all([secure, client].map(socket => new Promise(done => socket.once("close", done))));
        console.log(hasFailed, confirmed <= read);
        front.close();
      }`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: keys => require("node:tls").createServer(keys) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("true true\n".repeat(2));
    },
  );

  test.each(TWO_TIERS)(
    "a response over the engine's TLS does not finish behind the end of the socket below, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = other.createServer(keys);
      for (const allowHalfOpen of [false, true]) {
        const front = net.createServer({ allowHalfOpen }, socket => server.emit("connection", socket));
        await once(front.listen(0, "127.0.0.1"), "listening");
        const client = tls.connect({ host: "127.0.0.1", port: front.address().port, ca: keys.cert });
        client.write("GET / HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n");
        const [[below], [, response]] = await Promise.all([once(front, "connection"), once(server, "request")]);
        response.on("drain", () => response.end("last")).on("finish", () => console.log("finish"));
        response.write(Buffer.alloc(50e6));
        await once(client, "readable");
        below.end();
        client.on("error", () => {}).on("data", () => {}).resume();
        await once(response, "close");
        console.log("close");
        front.close();
      }`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: keys => require("node:https").createServer(keys) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("close\n".repeat(2));
    },
  );

  test.each(TWO_TIERS)(
    "the end of the socket below the engine's TLS does not overtake its writes, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const [server, block] = [other.createServer(keys), Buffer.alloc(30e6)];
      const writers = [
        (secure, below) => (secure.write("a"), secure.write("b"), below.end()),
        (secure, below) => (secure.write("a"), secure.write("b"), below.destroySoon()),
        (secure, below, client) => {
          secure.write(block, () => secure.write(block, () => secure.end().resume()));
          // The peer's end is not for this listener.
          below.on("end", () => below.end());
          client.end("unread");
        },
      ];
      for (const write of writers) {
        const front = net.createServer(socket => server.emit("connection", socket));
        await once(front.listen(0, "127.0.0.1"), "listening");
        const client = tls.connect({ host: "127.0.0.1", port: front.address().port, ca: keys.cert });
        const [[below], [secure]] = await Promise.all([once(front, "connection"), once(server, "secureConnection")]);
        await Bun.sleep(1);
        write(secure, below, client);
        let read = 0;
        await once(client.on("data", bytes => (read += bytes.length)), "close");
        console.log(read);
        front.close();
      }`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: keys => require("node:tls").createServer(keys) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("2\n2\n60000000\n");
    },
  );

  test.each(TWO_TIERS)(
    "an echo of the engine's TLS does not throw behind the end of the socket below, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = tls.createServer({ ...keys, allowHalfOpen: true });
      const front = net.createServer({ allowHalfOpen: true }, socket => server.emit("connection", socket));
      await once(front.listen(0, "127.0.0.1"), "listening");
      const socket = net.connect({ host: "127.0.0.1", port: front.address().port, allowHalfOpen: true });
      const [[accepted]] = await Promise.all([once(front, "connection"), once(socket, "connect")]);
      const secure = other.connect({ socket, servername: "localhost", ca: keys.cert });
      const [peer] = await once(server, "secureConnection");
      secure.pipe(secure).on("close", () => console.log("close"));
      socket.end();
      await once(peer.resume(), "end");
      peer.write("late");
      await new Promise(done => secure.once("data", () => setImmediate(done)));
      secure.destroy();
      accepted.destroy();
      front.close();`;
      const files = {
        "loaded.cjs": `module.exports = { connect: options => require("node:tls").connect(options) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("close\n");
    },
  );

  test.each(TWO_TIERS)("a client of the engine's TLS is destroyed with input unread, with %s", async (flags, load) => {
    const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = tls.createServer(keys);
      await once(server.listen(0, "127.0.0.1"), "listening");
      const socket = net.connect(server.address().port, "127.0.0.1");
      await once(socket, "connect");
      const secure = other.connect({ socket, servername: "localhost", ca: keys.cert });
      const [peer] = await once(server, "secureConnection");
      let read = 0;
      peer.on("data", bytes => (read += bytes.length)).on("error", error => console.log(error.code));
      peer.on("close", () => (console.log(read), server.close()));
      peer.write("unread", () => secure.write(Buffer.alloc(300_000), () => secure.destroy()));`;
    const files = {
      "loaded.cjs": `module.exports = { connect: options => require("node:tls").connect(options) };`,
      "keys.json": JSON.stringify(tls),
    };
    using program = await built(source, flags.split(" "), files);
    expect(await program.compare(["/loaded.cjs"])).toBe("300000\n");
  });

  test.each(TWO_TIERS)(
    "the socket below the engine's TLS closes in a write of several chunks, with %s",
    async (flags, load) => {
      const source = `import http from "node:http"; import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = other.createServer(keys);
      const front = http.createServer().on("connect", (request, socket) => {
        socket.on("error", () => {}).write("HTTP/1.1 200 OK\\r\\n\\r\\n");
        server.emit("connection", socket);
      });
      await once(front.listen(0, "127.0.0.1"), "listening");
      const socket = net.connect(front.address().port, "127.0.0.1");
      socket.write("CONNECT a:1 HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n");
      const [[, below]] = await Promise.all([once(front, "connect"), once(socket, "data")]);
      const client = tls.connect({ socket, servername: "localhost", ca: keys.cert }).on("error", () => {});
      const [secure] = await once(server, "secureConnection");
      secure.on("error", () => {});
      await new Promise(done => client.write(Buffer.alloc(1e6), done));
      socket.resetAndDestroy();
      secure.cork();
      for (let i = 0; i < 3; i++) secure.write(Buffer.alloc(1));
      secure.uncork();
      await new Promise(done => below.on("close", done));
      front.close();
      console.log("close");`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: keys => require("node:tls").createServer(keys) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("close\n");
    },
  );

  test.each(TWO_TIERS)("the engine's TLS replies to an end without close_notify, with %s", async (flags, load) => {
    const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = tls.createServer(keys).listen(0, "127.0.0.1");
      const relay = net.createServer({ allowHalfOpen: true }, socket => {
        const upstream = net.connect({ host: "127.0.0.1", port: server.address().port, allowHalfOpen: true });
        socket.pipe(upstream).on("data", bytes => socket.writable && socket.write(bytes));
      });
      await Promise.all([once(server, "listening"), once(relay.listen(0, "127.0.0.1"), "listening")]);
      for (const sizes of [[3], [1, 2, 3], [30e6, 1]]) {
        for (const endsBelow of [false, true]) {
          const socket = net.connect(relay.address().port, "127.0.0.1");
          const [[relayed]] = await Promise.all([once(relay, "connection"), once(socket, "connect")]);
          const secure = other.connect({ socket, servername: "localhost", ca: keys.cert });
          const [peer] = await once(server, "secureConnection");
          peer.write("request");
          await once(secure, "data");
          if (endsBelow) socket.on("end", () => socket.end());
          secure.on("end", () => sizes.forEach(size => secure.write(Buffer.alloc(size))));
          relayed.end();
          let read = 0;
          await Promise.all([once(peer.on("data", bytes => (read += bytes.length)), "close"), once(secure, "close")]);
          console.log(read);
        }
      }
      server.close();
      relay.close();`;
    const files = {
      "loaded.cjs": `module.exports = { connect: options => require("node:tls").connect(options) };`,
      "keys.json": JSON.stringify(tls),
    };
    using program = await built(source, flags.split(" "), files);
    expect(await program.compare(["/loaded.cjs"])).toBe("3\n3\n6\n6\n30000001\n30000001\n");
  });

  test.each(TWO_TIERS)("a reply of the engine's TLS to a peer that is gone fails, with %s", async (flags, load) => {
    const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = tls.createServer(keys, peer => peer.write("request")).listen("server.sock");
      const relay = net.createServer().listen("relay.sock");
      const socket = net.connect("relay.sock");
      const [[relayed]] = await Promise.all([once(relay, "connection"), once(socket, "connect")]);
      const upstream = relayed.pipe(net.connect("server.sock"));
      upstream.pipe(relayed);
      const secure = other.connect({ socket, servername: "localhost", ca: keys.cert });
      await once(secure, "data");
      secure.on("end", () => process.nextTick(() => secure.end(Buffer.alloc(300_000))));
      secure.on("finish", () => console.log("finish")).on("error", error => console.log(error.code));
      relayed.destroy();
      upstream.destroy();
      server.close();
      relay.close();`;
    const files = {
      "loaded.cjs": `module.exports = { connect: options => require("node:tls").connect(options) };`,
      "keys.json": JSON.stringify(tls),
    };
    using program = await built(source, flags.split(" "), files);
    expect(await program.compare(["/loaded.cjs"])).toBe("EPIPE\n");
  });

  test.each(TWO_TIERS)(
    "HTTP/2 over the engine's TLS writes as fast as its peer reads, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import http2 from "node:http2"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const block = Buffer.alloc(100_000);
      for (const allowHalfOpen of [false, true]) {
        let [read, mostAhead] = [0, 0];
        const server = other.createServer(keys, async (request, response) => {
          for (let written = 0; written < 150e6; written += block.length) {
            mostAhead = Math.max(mostAhead, written - read);
            if (!response.write(block)) await once(response, "drain");
          }
          response.end();
        });
        const front = net.createServer({ allowHalfOpen }, socket => server.emit("connection", socket)).listen("server.sock");
        const createConnection = () => tls.connect({ path: "server.sock", ca: keys.cert, ALPNProtocols: ["h2"] });
        const session = http2.connect("https://localhost", { createConnection, settings: { initialWindowSize: 2 ** 30 } });
        await once(session, "connect");
        session.setLocalWindowSize(2 ** 30);
        await once(session.request().on("data", bytes => (read += bytes.length)), "end");
        console.log(read, mostAhead < 20e6);
        session.close();
        await once(front.close(), "close");
      }`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: (...args) => require("node:http2").createSecureServer(...args) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("150000000 true\n".repeat(2));
    },
  );

  test.each(TWO_TIERS)(
    "HTTP/2 over the engine's TLS answers the GOAWAY of a peer that has left, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = other.createServer(keys);
      const front = net.createServer(socket => server.emit("connection", socket)).listen("server.sock");
      const relay = net.createServer({ allowHalfOpen: true }).listen("relay.sock");
      const client = tls.connect({ path: "relay.sock", ca: keys.cert, ALPNProtocols: ["h2"] }).on("error", () => {});
      const [[relayed], upstream] = [await once(relay, "connection"), net.connect("server.sock")];
      relayed.pipe(upstream).pipe(relayed);
      const frame = (type, flags, stream, ...bytes) => Buffer.from([0, 0, bytes.length, type, flags, 0, 0, 0, stream, ...bytes]);
      client.resume().write("PRI * HTTP/2.0\\r\\n\\r\\nSM\\r\\n\\r\\n");
      client.write(Buffer.concat([frame(4, 0, 0), frame(1, 4, 1, 0x83, 0x87, 0x84, 1, 1, 97)]));
      const [stream] = await once(server, "stream");
      const closed = new Promise(done => stream.session.on("close", done));
      stream.respond();
      stream.write("answer");
      await new Promise(done => client.on("data", bytes => bytes.includes("answer") && done()));
      // GOAWAY, close_notify and the close arrive together. Nothing listens for errors of the stream.
      const held = [];
      relayed.unpipe().on("data", bytes => held.push(bytes)).resume();
      client.end(frame(7, 0, 0, ...Buffer.alloc(8)));
      await once(relayed, "end");
      upstream.write(Buffer.concat(held));
      upstream.destroy();
      await Promise.all([closed, once(front.close(), "close")]);
      console.log("closed");
      relayed.destroy();
      await once(relay.close(), "close");`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: (...args) => require("node:http2").createSecureServer(...args) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("closed\n");
    },
  );

  test.each(TWO_TIERS)(
    "the socket below the engine's TLS shares its descriptor, its count and its activity, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = other.createServer(keys);
      for (const isEarly of [false, true]) {
        const front = net.createServer(socket => server.emit("connection", isEarly ? socket.setTimeout(1500) : socket));
        const client = tls.connect({ path: front.listen("server.sock").address(), ca: keys.cert });
        const [[below], [secure]] = await Promise.all([once(front, "connection"), once(server, "secureConnection")]);
        const { bytesRead } = below;
        client.write(Buffer.alloc(1000));
        await once(secure, "data");
        console.log(secure._parent === below, secure._handle.fd === below._handle.fd, below.bytesRead - bytesRead);
        let isWriting = true;
        const timeout = once(isEarly ? below : below.setTimeout(1500), "timeout").then(() => isWriting);
        for (const end = Date.now() + 2000; Date.now() < end; await Bun.sleep(50)) client.write("a");
        isWriting = false;
        console.log(await timeout);
        client.end();
        await once(front.close(), "close");
      }`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: keys => require("node:tls").createServer(keys) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("true true 1022\nfalse\n".repeat(2));
    },
  );

  test.each(TWO_TIERS)(
    "a client of the engine's TLS does not hear of an end that came before it, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = net.createServer({ allowHalfOpen: true }).listen(0, "127.0.0.1");
      await once(server, "listening");
      const socket = net.connect({ host: "127.0.0.1", port: server.address().port, allowHalfOpen: true });
      const [peer] = await once(server, "connection");
      peer.end();
      await once(socket.resume(), "end");
      const secure = other.connect({ socket, servername: "localhost", ca: keys.cert });
      await once(peer, "data");
      for (let i = 0; i < 10; i++) await new Promise(setImmediate);
      console.log(secure.destroyed);
      secure.destroy();
      server.close();`;
      const files = {
        "loaded.cjs": `module.exports = { connect: options => require("node:tls").connect(options) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("false\n");
    },
  );

  test.each(TWO_TIERS)("the engine's TLS begins behind a plain write that follows it, with %s", async (flags, load) => {
    const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = other.createServer(keys);
      for (const size of [1, 20e6]) {
        const front = net.createServer(socket => {
          server.emit("connection", socket);
          socket.on("readable", () => { while (socket.read()); }).cork();
          socket.write(Buffer.alloc(size), error => console.log("plain", error));
          setImmediate(() => socket.uncork());
        });
        const socket = net.connect(front.listen("server.sock").address());
        let missing = size;
        await new Promise(done => socket.on("data", bytes => (missing -= bytes.length) || done()));
        const client = tls.connect({ socket, servername: "localhost", ca: keys.cert });
        const [secure] = await once(server, "secureConnection");
        secure.resume().end("secure");
        console.log(String(await Array.fromAsync(client)));
        await once(front.close(), "close");
      }`;
    const files = {
      "loaded.cjs": `module.exports = { createServer: keys => require("node:tls").createServer(keys) };`,
      "keys.json": JSON.stringify(tls),
    };
    using program = await built(source, flags.split(" "), files);
    expect(await program.compare(["/loaded.cjs"])).toBe("plain null\nsecure\n".repeat(2));
  });

  test.each(TWO_TIERS)(
    "the engine's TLS in a tunnel closes at a hangup while it does not read, with %s",
    async (flags, load) => {
      const source = `import http from "node:http"; import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = other.createServer(keys);
      const front = http.createServer().listen(0, "127.0.0.1");
      await once(front, "listening");
      const socket = net.connect(front.address().port, "127.0.0.1");
      socket.write("CONNECT a:1 HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n");
      const [, below] = await once(front, "connect");
      below.write("ok");
      server.emit("connection", below);
      await once(socket, "data");
      const client = tls.connect({ socket, servername: "localhost", ca: keys.cert }).on("error", () => {});
      const [secure] = await once(server, "secureConnection");
      client.write(Buffer.alloc(secure.readableHighWaterMark + 1000));
      while (secure.readableLength < secure.readableHighWaterMark) await Bun.sleep(1);
      secure.on("error", () => {}).write(Buffer.alloc(50e6));
      // This makes room for the records that TLS has sealed.
      let missing = 300e3;
      await new Promise(done => client.on("data", bytes => (missing -= bytes.length) > 0 || done(client.pause())));
      await once(below.end(), "finish");
      socket.end();
      await new Promise(done => secure.on("close", done));
      console.log("close");
      client.destroy();
      front.close();`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: keys => require("node:tls").createServer(keys) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("close\n");
    },
  );

  test.each(TWO_TIERS)(
    "a client of TLS over the engine's socket keeps the program's classes, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = tls.createServer(keys, peer => peer.end("answer")).listen("server.sock");
      const options = { servername: "localhost", ca: keys.cert };
      const wraps = [
        socket => tls.connect({ socket, ...options }),
        socket => tls.connect({ socket, servername: "localhost", secureContext: tls.createSecureContext(options) }),
        socket => tls.connect({ socket, servername: "localhost" }),
        socket => tls.connect({ socket, ...options, servername: "other" }),
        socket => tls.connect({ socket, ...options, checkServerIdentity: () => new Error("refused") }),
      ];
      for (const wrap of wraps) {
        const socket = other.connect("server.sock");
        await once(socket, "connect");
        const secure = wrap(socket);
        console.log(Object.getPrototypeOf(secure) === tls.TLSSocket.prototype, secure instanceof tls.TLSSocket, secure instanceof net.Socket);
        console.log(await Array.fromAsync(secure).then(String, error => error.code ?? error.message));
      }
      function Old(socket) {
        tls.TLSSocket.call(this, socket, options);
      }
      Object.setPrototypeOf(Old.prototype, tls.TLSSocket.prototype);
      for (const Class of [Old, class extends tls.TLSSocket {}]) {
        const socket = other.connect("server.sock");
        await once(socket, "connect");
        const secure = new Class(socket, options);
        console.log(secure instanceof Class, secure.encrypted);
        await once(secure.destroy(), "close");
      }
      server.close();`;
      const files = {
        "loaded.cjs": `module.exports = { connect: path => require("node:net").connect(path) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe(
        ["answer", "answer", "DEPTH_ZERO_SELF_SIGNED_CERT", "ERR_TLS_CERT_ALTNAME_INVALID", "refused"]
          .map(result => `true true true\n${result}\n`)
          .join("") + "true true\n".repeat(2),
      );
    },
  );

  test.each(TWO_TIERS)(
    "the engine's TLS in a tunnel begins behind the last messages of HTTP, with %s",
    async (flags, load) => {
      const source = `import http from "node:http"; import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = other.createServer(keys);
      const front = http.createServer().listen("server.sock");
      const UPGRADE = "POST / HTTP/1.1\\r\\nHost: a\\r\\nConnection: upgrade\\r\\nUpgrade: tls\\r\\nContent-Length: ";
      const GET = "GET / HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n";
      for (const [event, text] of [
        ["connect", GET + "CONNECT a:1 HTTP/1.1\\r\\nHost: a"],
        ["upgrade", GET + UPGRADE + 0],
        ["upgrade", UPGRADE + 4],
      ]) {
        const asked = text.startsWith(GET) && once(front, "request");
        const socket = net.connect("server.sock");
        socket.write(text + "\\r\\n\\r\\n");
        const [request, below] = await once(front, event);
        server.emit("connection", below);
        await new Promise(setImmediate);
        if (asked) {
          (await asked)[1].end("body");
          console.log(String(await once(socket, "data")).slice(-4));
        } else {
          socket.write("body");
          console.log(String(await once(request, "data")));
        }
        const client = tls.connect({ socket, servername: "localhost", ca: keys.cert });
        const [secure] = await once(server, "secureConnection");
        secure.resume().end("secure");
        console.log(String(await Array.fromAsync(client)));
      }
      front.close();`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: keys => require("node:tls").createServer(keys) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("body\nsecure\n".repeat(3));
    },
  );

  test.each(TWO_TIERS)(
    "a client of the engine's TLS begins behind a plain write that waits for the connection, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = tls.createServer(keys, peer => peer.once("data", bytes => peer.end(bytes)));
      const front = net.createServer(socket => socket.once("readable", () => {
        console.log(String(socket.read(5)));
        server.emit("connection", socket);
      }));
      await once(front.listen(0, "127.0.0.1"), "listening");
      for (const servername of ["localhost", "other"]) {
        const socket = net.connect(front.address().port, "127.0.0.1");
        const secure = other.connect({ socket, servername, ca: keys.cert });
        socket.write("plain");
        secure.write("secure");
        console.log(await Array.fromAsync(secure).then(String, error => error.code));
      }
      front.close();`;
      const files = {
        "loaded.cjs": `module.exports = { connect: options => require("node:tls").connect(options) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("plain\nsecure\nplain\nERR_TLS_CERT_ALTNAME_INVALID\n");
    },
  );

  test.each(TWO_TIERS)(
    "a client of the engine's TLS behind a plain write may write to a peer that has left, with %s",
    async (flags, load) => {
      const source = `import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = tls.createServer(keys, peer => peer.write("last", () => peer.destroy()));
      const front = net.createServer(socket => socket.once("readable", () => {
        socket.read(5);
        server.emit("connection", socket);
      }));
      await once(front.listen(0, "127.0.0.1"), "listening");
      const socket = net.connect({ port: front.address().port, host: "127.0.0.1", allowHalfOpen: true });
      const secure = other.connect({ socket, servername: "localhost", ca: keys.cert }).resume();
      socket.write("plain");
      await new Promise(done => secure.on("end", done));
      await once(front.close(), "close");
      secure.write(Buffer.alloc(20e6));
      await new Promise(done => secure.on("close", done));
      console.log("close");`;
      const files = {
        "loaded.cjs": `module.exports = { connect: options => require("node:tls").connect(options) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("close\n");
    },
  );

  test.each(TWO_TIERS)(
    "the engine's TLS in a tunnel does not wait for an earlier response, with %s",
    async (flags, load) => {
      const source = `import http from "node:http"; import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = other.createServer(keys).on("secureConnection", secure => secure.resume().end("secure"));
      const front = http.createServer(() => {}).listen("server.sock");
      const socket = net.connect("server.sock");
      socket.write("GET / HTTP/1.1\\r\\nHost: a\\r\\n\\r\\nCONNECT a:1 HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n");
      const [, below] = await once(front, "connect");
      const closed = once(below, "close");
      below.write("plain");
      server.emit("connection", below);
      console.log(String(await once(socket, "data")));
      const client = tls.connect({ socket, servername: "localhost", ca: keys.cert });
      console.log(String(await once(client, "data")));
      await closed;
      front.close();`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: keys => require("node:tls").createServer(keys) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await program.compare(["/loaded.cjs"])).toBe("plain\nsecure\n");
    },
  );

  // Without parts, node:net is the engine's.
  test.each(TWO_TIERS.filter(([flags]) => !flags.includes("parts")))(
    "the engine's TLS begins behind the response to the request that has asked for it, with %s",
    async (flags, load) => {
      const source = `import http from "node:http"; import net from "node:net"; import tls from "node:tls"; import { once } from "node:events";
      const [other, keys] = [${load}, await Bun.file("keys.json").json()];
      const server = other.createServer(keys);
      for (const answer of [response => response.end("body"), ({ socket }) => socket.write("body")]) {
        const front = http.createServer((request, response) => {
          server.emit("connection", request.socket);
          answer(response);
        }).listen("server.sock");
        const socket = net.connect("server.sock");
        socket.write("GET / HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n");
        console.log(String(await once(socket, "data")).slice(-4));
        const client = tls.connect({ socket, servername: "localhost", ca: keys.cert });
        const [secure] = await once(server, "secureConnection");
        secure.resume().end("secure");
        console.log(String(await Array.fromAsync(client)));
        await once(front.close(), "close");
      }`;
      const files = {
        "loaded.cjs": `module.exports = { createServer: keys => require("node:tls").createServer(keys) };`,
        "keys.json": JSON.stringify(tls),
      };
      using program = await built(source, flags.split(" "), files);
      expect(await run(program.cwd, ["./main", "/loaded.cjs"])).toMatchObject({
        stdout: "body\nsecure\n".repeat(2),
        stderr: "",
        exitCode: 0,
      });
    },
  );

  describe("a request, its agent and its socket may be of different tiers", () => {
    const tier = `if (process.env.FIRST === "https") require("node:https");
      const [http, https, net] = [require("node:http"), require("node:https"), require("node:net")];
      const get = (url, options, module = https) => new Promise(done =>
        module.get(url, options, answer => answer.resume().on("end", () => setImmediate(done, answer.statusCode)))
          .on("error", error => done(error.code ?? error.message)));
      const nested = (depth, f) => [depth ? nested(depth - 1, f) : f()][0];
      module.exports = {
        http, https, net, get, nested,
        secure: (socket, ca) => socket instanceof net.Socket ? require("node:tls").connect({ socket, ca }) : socket,
        later: (f, ...args) => new Promise(done => setImmediate(() => done(f(...args)))),
        // As the package "agent-base" decides whether to encrypt.
        seeker: { addRequest(request) { process.nextTick(request.emit.bind(request), "error", new Error(/[( ]node.https:/.test(this.trace()))); },
          trace: () => new Error().stack.split("\\n").find(line => line.includes("node:https:")) },
      };`;
    const CASES = {
      "an agent sees the options of a request": `const agent = new a.https.Agent({ ca, keepAlive: true });
        return [await b.get(url, { agent }), await b.get(url, { agent, checkServerIdentity: refuse })];`,
      "an agent tells two requests apart": `const agent = new a.https.Agent({ ca, keepAlive: true, maxSockets: 1 });
        return Promise.all([a.get(url, { agent, checkServerIdentity() {} }), b.get(url, { agent, checkServerIdentity: refuse })]);`,
      "a request waits for the tunnel": `const [agent, inner] = [new a.https.Agent({ ca }), new b.https.Agent({ proxyEnv })];
        agent.createConnection = (...args) => inner.createConnection(...args);
        return a.get(url, { agent });`,
      "an agent has the proxy that its constructor got": `const agent = Object.create(tiers[0].https.Agent.prototype);
        a.https.Agent.call(agent, { ca, proxyEnv });
        return b.get(url, { agent });`,
      "an agent has the options that the other tier's constructor got": `function Agent() { a.https.Agent.call(this, { ca, checkServerIdentity: refuse }); }
        Object.setPrototypeOf(Agent.prototype, b.https.Agent.prototype);
        return b.get(url, { agent: new Agent() });`,
      "a socket is upgraded": `let socket = a.net.connect(new URL(url).port, "127.0.0.1");
        await new Promise(done => socket.on("connect", done));
        return b.get(url, { createConnection: () => b.secure(socket, ca) });`,
      "a socket knows that it is idle": `const agent = new a.http.Agent({ keepAlive: true });
        const [socket, { promise, resolve }] = [b.net.connect(proxy.address().port, "127.0.0.1"), Promise.withResolvers()];
        proxy.removeAllListeners("connection").on("connection", resolve);
        const other = (await promise).once("data", () => other.write(${JSON.stringify(ok(""))}));
        agent.createConnection = () => socket;
        await a.get("http://localhost/", { agent }, a.http);
        other.write("more");
        return new Promise(done => socket.on("data", () => done("data")).on("close", () => done("close")));`,
      "an agent does not reuse a socket that has just got data": `const [agent, peers] = [new a.http.Agent({ keepAlive: true }), []];
        proxy.removeAllListeners("connection").on("connection", peer =>
          peers.push(peer.on("error", () => {}).on("data", () => peer.write(${JSON.stringify(ok(""))}))));
        agent.createConnection = () => b.net.connect(proxy.address().port, "127.0.0.1");
        await a.get("http://localhost/", { agent }, a.http);
        peers[0].setNoDelay().write("HTTP/1.1 204 No Content\\r\\n\\r\\n");
        return [await a.get("http://localhost/", { agent }, a.http), peers.length];`,
      "an agent finds node:https in its stack trace": `return b.later(b.get, url, { agent: a.seeker });`,
      "an agent does not find node:https for a plain request": `return b.later(b.get, "http://localhost/", { agent: a.seeker }, b.http);`,
      "an agent finds node:https behind a replaced class": `tiers[0].http.ClientRequest = class extends tiers[0].http.ClientRequest {};
        return b.get(url, { agent: a.seeker });`,
      "an agent finds node:https among the call sites": `Error.prepareStackTrace = (error, sites) => ["Error", ...sites].join("\\n    at ");
        return a.later(a.nested, 20, b.get.bind(b, url, { agent: a.seeker }));`,
      "an agent finds node:https behind the frames of another tier": `return a.later(a.nested, 20, b.get.bind(b, url, { agent: a.seeker }));`,
    };
    test.each(TWO_TIERS)("%s", async (flags, other) => {
      using server = secureServer();
      const source = `const tiers = [require("./compiled.cjs"), ${other}];
        const [url, name, ...indices] = process.argv.slice(3);
        const [[a, b], ca, refuse] = [indices.map(n => tiers[n]), await Bun.file("ca.pem").text(), () => new Error("refused")];
        const proxy = tiers[0].net.createServer(socket => socket.on("data", bytes => {
          if (bytes[0] === 22 || bytes.includes("GET /")) (console.log("the proxy gets", bytes[0] === 22 ? "TLS" : "plain text"), process.exit());
          socket.write("HTTP/1.1 200 OK\\r\\n\\r\\n");
        }));
        await new Promise(done => proxy.listen(0, "127.0.0.1", done));
        const proxyEnv = { https_proxy: "http://127.0.0.1:" + proxy.address().port };
        console.log(await { ${Object.entries(CASES).map(([name, code]) => `async "${name}"() { ${code} }`)} }[name]());
        process.exit();`;
      const files = { "compiled.cjs": tier, "loaded.cjs": tier };
      using program = await built(source, flags.split(" "), files);
      for (const name in CASES)
        for (const indices of ["00", "01", "10", "11"])
          for (const FIRST of ["http", "https"])
            await program.compare(["/loaded.cjs", server.url.href, name, ...indices], { FIRST });
    });
  });

  describe("a hook of one tier for the connections of another", () => {
    const HOOKS = {
      connect: `wrap(tls().TLSSocket.prototype, "connect", stop)`,
      emit: `wrap(tls().TLSSocket.prototype, "emit", (socket, name) => name === "secureConnect" && socket.destroy(error))`,
      "inherited emit": `wrap(require("node:net").Socket.prototype, "emit", (socket, name) => name === "secureConnect" && socket.destroy(error))`,
      onSocket: `wrap(require("node:http").ClientRequest.prototype, "onSocket", (request, socket) => stop(socket))`,
      "emit of a request": `wrap(require("node:http").ClientRequest.prototype, "emit", (request, name, socket) => name === "socket" && stop(socket))`,
      Agent: `https().Agent = class extends https().Agent { constructor(options) { super({ ...options, checkServerIdentity: () => error }); } }`,
      channel: `require("node:diagnostics_channel").subscribe("net.client.socket", ({ socket }) => stop(socket))`,
    };
    const tier = (hooks: Record<string, string>) => `const error = new Error("stopped");
      const [tls, https] = [() => require("node:tls"), () => require("node:https")];
      const stop = socket => socket.prependListener("secureConnect", () => socket.destroy(error));
      function wrap(o, key, f) {
        const old = o[key];
        o[key] = function (...args) { return f(this, ...args), old.apply(this, args); };
        return () => o[key] = old;
      }
      module.exports = {
        hooks: { ${Object.entries(hooks).map(([name, code]) => `"${name}": () => ${code}`)} },
        get: (url, ca) => new Promise(done =>
          https().get(url, { agent: new (https().Agent)({ ca }) }, answer => done(answer.statusCode)).on("error", done))
          .catch(error => error).then(x => x.message ?? x),
      };`;
    const program = (other: string) => `const tiers = [require("./compiled.cjs"), ${other}];
      const [[url, name, a, b], ca] = [process.argv.slice(3), await Bun.file("ca.pem").text()];
      if (process.env.WARM) await tiers[b].get(url, ca);
      if (process.env.BOTH) tiers[b].hooks[name]();
      const undo = tiers[a].hooks[name]();
      console.log(await tiers[b].get(url, ca));
      if (process.env.UNDO) (undo(), console.log(await tiers[b].get(url, ca)));
      process.exit();`;

    test.each(TWO_TIERS)("is called, %s", async (flags, other) => {
      using server = secureServer();
      // Only the engine's code names node:diagnostics_channel.
      const files = { "compiled.cjs": tier({ ...HOOKS, channel: HOOKS.emit }), "loaded.cjs": tier(HOOKS) };
      using main = await built(program(other), flags.split(" "), files);
      for (const name in HOOKS)
        for (const indices of ["01", "10"])
          for (const WARM of ["", "1"])
            expect(await main.compare(["/loaded.cjs", server.url.href, name, ...indices], { WARM })).toBe("stopped\n");
    });

    test.each(["--without=inference", "--without=parts"])(
      "is called if the build sees no other code, %s",
      async flag => {
        using server = secureServer();
        const other = evaluated.replace("new Function", "globalThis[process.env.NAME]");
        // An engine that is compiled for one program only has the modules that it names.
        const kept = `if (process.env.NEVER) require("node:diagnostics_channel");`;
        const files = { "compiled.cjs": tier({}) + kept, "loaded.cjs": tier(HOOKS) };
        using main = await built(program(other), [flag], files);
        for (const name in HOOKS)
          expect(await main.compare(["", server.url.href, name, "1", "0"], { NAME: "Function" })).toBe("stopped\n");
      },
    );

    describe("that only one version of a class has", () => {
      const UNSHARED = {
        write: `wrap(net().Socket.prototype, "write", refuse)`,
        method: `wrap(tls().TLSSocket.prototype, "_releaseControl", stop)`,
        bound: `tls().TLSSocket.prototype._releaseControl = fail.bind()`,
        symbol: `wrap(tls().TLSSocket.prototype, Symbol.for("::buntls::"), stop)`,
        setter: `Object.defineProperty(tls().TLSSocket.prototype, "authorized", { set() { stop(this); } })`,
        prototype: `Object.setPrototypeOf(tls().TLSSocket.prototype, { __proto__: net().Socket.prototype, cork() { refuse(this); } })`,
        OutgoingMessage: `wrap(require("node:http").OutgoingMessage.prototype, "end", refuse)`,
        session: `wrap(https().Agent.prototype, "_getSession", fail)`,
        listener: `https().globalAgent.on("keylog", (line, socket) => refuse(socket))`,
      };
      const text = `${tier(UNSHARED)}
        const [net, refuse] = [() => require("node:net"), stream => stream.destroy(error)];
        function fail() { throw error; }
        const headers = process.env.POOL ? {} : { connection: "close" };
        module.exports.get = (url, ca) => new Promise(done =>
          https().get(url, { ca, headers }, answer => answer.resume().on("end", () => setImmediate(done, answer.statusCode))).on("error", done))
          .catch(error => error).then(x => x.message ?? x);`;

      test("applies with the flag that the warning or the error names", async () => {
        using server = secureServer();
        const files = { "compiled.cjs": text, "loaded.cjs": text };
        using main = await built(program(evaluated), ["--without=inference"], files);
        using remedied = await built(program(evaluated), ["--without", "system"], files);
        for (const name of ["session", "method"])
          for (const indices of ["01", "10"]) {
            const args = ["/loaded.cjs", server.url.href, name, ...indices];
            const cmd = ["sh", "-c", '"$@" 2>&1', "sh", "./main", ...args];
            const { stdout } = await run(main.cwd, cmd, { WARM: "1", NODE_NO_WARNINGS: undefined });
            const messages = stdout.match(/^.*(does not see|has replaced|was replaced).*$/gm);
            expect(messages, `${name} ${indices}`).not.toBeNull();
            for (const message of messages!)
              expect(message).toEndWith('Build with "--without system,inference" to make it apply');
            expect(await remedied.compare(args)).toBe("stopped\n");
          }
      });

      test.each(TWO_TIERS)("is not missed in silence by a client, %s", async (flags, other) => {
        using server = secureServer();
        using main = await built(program(other), flags.split(" "), { "compiled.cjs": text, "loaded.cjs": text });
        for (const indices of ["00", "01", "10", "11"]) {
          async function check(name: string, variables: object) {
            const cmd = ["sh", "-c", '"$@" 2>&1', "sh", "./main", "/loaded.cjs", server.url.href, name, ...indices];
            const { stdout } = await run(main.cwd, cmd, { ...variables, NODE_NO_WARNINGS: undefined });
            expect(stdout, `${name} ${indices}`).toMatch(/^stopped$|has replaced|was replaced|^warn: .* of node:/m);
          }
          for (const name in UNSHARED) for (const WARM of ["", "1"]) await check(name, { WARM });
          await check("write", { WARM: "1", POOL: "1" });
        }
      });

      test.each([
        ["net", "Socket", "write"],
        ["net", "Server", "emit"],
      ])("is not missed in silence by a server that is sent its sockets: %s.%s", async (module, name, key) => {
        const source = `const [cluster, net] = [require("node:cluster"), require("node:net")];
          if (cluster.isPrimary) {
            const worker = cluster.fork().on("exit", () => process.exit());
            const front = net.createServer({ pauseOnConnect: true }, socket => worker.send("", socket));
            front.listen(0, "127.0.0.1", () => net.connect(front.address().port, "127.0.0.1").on("error", () => {}));
          } else {
            const { createServer, ${name}: { prototype } } = require("node:${module}");
            const original = prototype.${key};
            prototype.${key} = function (...args) { return original.apply(this, args); };
            const server = createServer();
            process.on("message", (_, socket) => (server.emit("connection", socket), process.exit()));
          }`;
        using program = await built(source);
        const { stdout } = await run(program.cwd, ["sh", "-c", "./main 2>&1"], { NODE_NO_WARNINGS: undefined });
        expect(stdout).toContain(`"${key}" of node:${module}.${name}.prototype`);
      });

      test("includes a class that code from the disk replaces before node:http2 is loaded", async () => {
        const loaded = `const tls = require("node:tls");
          tls.Server = new Proxy(tls.Server, {});`;
        const source = `require(process.cwd() + process.argv[2]);
          require("node:http2").createSecureServer().listen(0).unref();`;
        using program = await built(source, ["--allow-code-from-disk"], { "loaded.cjs": loaded });
        const cmd = ["sh", "-c", "./main /loaded.cjs 2>&1"];
        expect((await run(program.cwd, cmd, { NODE_NO_WARNINGS: undefined })).stdout).toContain("tls.Server");
      });

      test("includes a class that has replaced net.Server", async () => {
        const source = `const net = require("node:net");
      net.Server = new Proxy(net.Server, {});
      require("node:tls").createServer().listen(0).unref();`;
        using program = await built(source, ["--allow-code-from-disk"]);
        const { stdout } = await run(program.cwd, ["sh", "-c", "./main 2>&1"], { NODE_NO_WARNINGS: undefined });
        expect(stdout).toMatch(/"Server" of node:net|net\.Server/);
      });

      test("is looked for by code that only loads node:https, whose server still extends the latest tls.Server", async () => {
        const source = `if (process.argv[3]) require("node:https").Server.prototype.emit = () => {};
          new Function(process.argv[2])();`;
        using program = await built(source);
        const start = `/* bun:jsc */ const https = process.getBuiltinModule("https");`;
        const replaces = `${start} const tls = process.getBuiltinModule("tls");
          tls.Server = class extends tls.Server {};
          console.log(https.createServer() instanceof tls.Server);`;
        expect(await program.compare([replaces])).toBe("true\n");
        const cmd = ["sh", "-c", './main "$0" 1 2>&1', start + "https.createServer().listen(0).unref()"];
        const { stdout } = await run(program.cwd, cmd, { NODE_NO_WARNINGS: undefined });
        expect(stdout).toContain('"emit" of node:https.Server.prototype');
      });

      test("is not a listener that both tiers have wrapped", async () => {
        const source = `const { prototype, prototype: { on } } = require("node:events");
          prototype.on = function (name, f) { return on.call(this, name, function (...args) { return f.apply(this, args); }); };
          for (const http of [require("node:http"), new Function(process.argv[2])()])
            http.get("http://127.0.0.1:1").on("error", error => console.log(error.code));`;
        using program = await built(source);
        const cmd = ["sh", "-c", './main "$0" 2>&1', `/* bun:jsc */ return process.getBuiltinModule("http")`];
        const { stdout } = await run(program.cwd, cmd, { NODE_NO_WARNINGS: undefined });
        expect(stdout).not.toContain("globalAgent");
      });

      test("is not what other code adds to https.Server.prototype", async () => {
        const source = `new Function(process.argv[2])();
          console.log(require("node:https").createServer().emit("a"));`;
        using program = await built(source);
        const text = `/* bun:jsc */ process.getBuiltinModule("https").Server.prototype.emit = () => "hook"`;
        expect(await program.compare([text])).toBe("hook\n");
      });

      test("may be a mock", async () => {
        const source = `require("node:test").mock.method(require("node:net").Socket.prototype, "_read", () => {});
          new Function(process.argv[2])();`;
        using program = await built(source);
        const text = `/* bun:jsc */ process.getBuiltinModule("net").connect(1).on("error", () => {})`;
        const { stdout } = await run(program.cwd, ["sh", "-c", './main "$0" 2>&1', text], {
          NODE_NO_WARNINGS: undefined,
        });
        expect(stdout).toContain('"_read" of node:net.Socket.prototype');
      });

      test.each(TWO_TIERS)("is not found in servers that have none, %s", async (flags, other) => {
        const text = `const modules = [require("node:net"), require("node:tls"), require("node:http"), require("node:https")];
          ${tier({ none: "0" })}
          module.exports.get = () => modules.map(module => module.createServer().listen(0)).length;`;
        using main = await built(program(other), flags.split(" "), { "compiled.cjs": text, "loaded.cjs": text });
        for (const indices of ["0 1", "1 0"]) {
          const cmd = ["sh", "-c", `./main /loaded.cjs "" none ${indices} 2>&1 > /dev/null`];
          expect(await run(main.cwd, cmd, { NODE_NO_WARNINGS: undefined })).toMatchObject({ stdout: "", exitCode: 0 });
        }
      });

      test.each([
        [
          "_read",
          `wrap(net.Socket.prototype, "_read", () => {})`,
          `new net.Socket().connect(new URL(url).port, "127.0.0.1")`,
        ],
        ["setHeader", `wrap(http.OutgoingMessage.prototype, "setHeader", () => {})`, `http.createServer().listen(0)`],
      ])("gives a warning if it is missed: %s", async (key, hook, use) => {
        const text = `const [net, http] = [require("node:net"), require("node:http")];
          ${tier({ hook })}
          module.exports.get = url => Promise.try(() => ${use}).then(() => "made", error => error.message);`;
        using main = await built(program(evaluated), undefined, { "compiled.cjs": text, "loaded.cjs": text });
        for (const indices of ["01", "10"]) {
          const cmd = ["sh", "-c", '"$@" 2>&1', "sh", "./main", "", "http://localhost:1", "hook", ...indices];
          const { stdout } = await run(main.cwd, cmd, { NODE_NO_WARNINGS: undefined });
          expect(stdout).toMatch(new RegExp(`^warn: .*"${key}"[^]*^made$`, "m"));
        }
      });
    });

    test("is called in a program whose node:http2 is the engine's", async () => {
      using server = secureServer();
      const text = tier({ connect: HOOKS.connect });
      const [flags, other] = TWO_TIERS[0];
      const source = `import http2 from "node:http2"; if (!process.argv[2]) http2.connect("");${program(other)}`;
      using main = await built(source, flags.split(" "), { "compiled.cjs": text, "loaded.cjs": text });
      for (const indices of ["01", "10"])
        expect(await main.compare(["/loaded.cjs", server.url.href, "connect", ...indices])).toBe("stopped\n");
    });

    test.each(TWO_TIERS.filter(([flags]) => flags.includes("inference")))(
      "is neither a new method nor a mere comparison, %s",
      async (flags, other) => {
        using server = secureServer();
        const text = tier({
          added: `[require("node:net").Socket, tls().TLSSocket].forEach(C => (C.prototype.addressAsync = () => {}))`,
          toString: `(tls().TLSSocket.prototype.toString = () => "socket")`,
          compared: `process.stdin.constructor === tls().TLSSocket`,
        });
        using main = await built(program(other), flags.split(" "), { "compiled.cjs": text, "loaded.cjs": text });
        for (const name of ["added", "toString", "compared"])
          for (const indices of ["01", "10"])
            for (const BOTH of ["", "1"])
              expect(await main.compare(["/loaded.cjs", server.url.href, name, ...indices], { BOTH })).toBe("200\n");
      },
    );

    test("gives a warning if it is for what a request writes", async () => {
      using server = secureServer();
      const text = tier({
        hook: `(https().createServer(), wrap(require("node:http").ClientRequest.prototype, process.env.KEY, () => {}))`,
      });
      const [flags, other] = TWO_TIERS[0];
      // The server is the engine's. Its other code only comes after the program's change.
      const late = `new Proxy({}, { get: (_, key) => ${other}[key] })`;
      using main = await built(program(late), flags.split(" "), { "compiled.cjs": text, "loaded.cjs": text });
      for (const indices of ["01", "10"]) {
        const cmd = ["./main", "/loaded.cjs", server.url.href, "hook", ...indices];
        const { stdout } = await run(main.cwd, ["sh", "-c", '"$@" 2>&1', "sh", ...cmd], {
          NODE_NO_WARNINGS: undefined,
          KEY: "_implicitHeader",
        });
        expect(stdout).toMatch(
          indices === "01" ? /^warn: .*"_implicitHeader"/m : /prototype\._implicitHeader was replaced/,
        );
        expect(stdout).toMatch(/^200$/m);
      }
    });

    test.each(
      TWO_TIERS.filter(([flags]) => flags.includes("inference")).flatMap(([flags, other]) =>
        [
          ['has replaced "_releaseControl"', `wrap(tls().TLSSocket.prototype, "_releaseControl", stop)`],
          [
            'has replaced "_releaseControl"',
            `(o => [wrap(o, "_releaseControl"), (o._releaseControl = (() => { throw error; }).bind())][0])(tls().TLSSocket.prototype)`,
          ],
          ...["socket.constructor === tls().TLSSocket", "tls().TLSSocket.prototype.isPrototypeOf(socket)"].map(test => [
            'Use "instanceof"',
            `wrap(require("node:net").Socket.prototype, "connect", socket => ${test} && stop(socket))`,
          ]),
        ].map(([reason, hook]) => [flags, hook, other, reason]),
      ),
    )("makes them throw if it would miss them, %s, %s", async (flags, hook, other, reason) => {
      using server = secureServer();
      const files = { "compiled.cjs": tier({ hook }), "loaded.cjs": tier({ hook }) };
      // The hook is not in the first text that the engine gets.
      using main = await built(
        `new Function("/* bun:jsc */" + process.argv.length)();${program(other)}`,
        flags.split(" "),
        files,
      );
      const args = ["/loaded.cjs", server.url.href, "hook"];
      for (const indices of ["01", "10"]) {
        const { stdout, exitCode } = await run(main.cwd, ["./main", ...args, ...indices], { UNDO: "1" });
        expect(stdout.split("\n")).toEqual([expect.stringContaining(reason), "200", ""]);
        expect(exitCode).toBe(0);
      }
      if (reason.includes("replaced"))
        for (const indices of ["00", "11"]) expect(await main.compare([...args, ...indices])).toBe("stopped\n");
    });

    test.each(TWO_TIERS.filter(([flags]) => flags.includes("inference")))(
      "makes a socket throw when it connects, and leaves servers alone, %s",
      async (flags, other) => {
        const text = `${tier({ hook: `wrap(tls().TLSSocket.prototype, "getPeerCertificate", () => {})` })}
          module.exports.socket = () => new (tls().TLSSocket)();
          module.exports.server = () => https().createServer(${JSON.stringify(tls)}, (request, response) => response.end("served"));`;
        const source = `const tiers = [require("./compiled.cjs"), ${other}];
          const [a, b] = process.argv.slice(3).map(n => tiers[n]);
          const socket = b.socket().on("error", () => {});
          a.hooks.hook();
          const server = b.server();
          await new Promise(done => server.listen(0, "127.0.0.1", done));
          const answer = await fetch("https://127.0.0.1:" + server.address().port, { tls: { rejectUnauthorized: false } });
          console.log(await answer.text());
          try { socket.connect(server.address().port, "127.0.0.1"); } catch (error) { console.log(error.message); }
          process.exit();`;
        using main = await built(source, flags.split(" "), { "compiled.cjs": text, "loaded.cjs": text });
        for (const indices of ["01", "10"])
          expect(await run(main.cwd, ["./main", "/loaded.cjs", ...indices])).toMatchObject({
            stdout: expect.stringMatching(/^served\n.* has replaced "getPeerCertificate"/),
            exitCode: 0,
          });
      },
    );
  });

  test.each(TWO_TIERS)("an agent that the engine gets before node:https, %s", async (flags, other) => {
    using server = secureServer();
    const loaded = `module.exports = (url, options) => new Promise(done => require("node:http").get(url, options, answer =>
      answer.resume().on("end", () => setImmediate(done, answer.statusCode))).on("error", error => done(error.message)));`;
    const source = `import https from "node:https";
      const [get, url] = [${other}, process.argv[3]];
      const agent = new https.Agent({ ca: await Bun.file("ca.pem").text(), keepAlive: true });
      console.log(await get(url, { agent }), await get(url, { agent, checkServerIdentity: () => new Error("refused") }));
      process.exit();`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    expect(await program.compare(["/loaded.cjs", server.url.href])).toBe("200 refused\n");
  });

  test("a global agent keeps its proxy if the variable is gone when the other tier makes its own", async () => {
    using proxy = rawServer(() => ok("proxy"));
    using server = rawServer(() => ok("direct"));
    const text = `module.exports = () => require("node:http");`;
    const source = `const tiers = [require("./compiled.cjs"), ${evaluated}];
      const [port, a, b] = process.argv.slice(2);
      tiers[a]().globalAgent;
      delete process.env.HTTP_PROXY;
      tiers[b]().get("http://127.0.0.1:" + port, answer => answer.on("data", bytes => (console.log(String(bytes)), process.exit())));`;
    using program = await built(source, undefined, { "compiled.cjs": text, "loaded.cjs": text });
    const variables = { NODE_USE_ENV_PROXY: "1", HTTP_PROXY: `http://127.0.0.1:${proxy.port}` };
    for (const indices of ["01", "10"])
      expect(await program.compare([`${server.port}`, ...indices], variables)).toBe("proxy\n");
  });

  test("a WebSocket connects by itself if it has a plain agent of the engine", async () => {
    const source = `const [WebSocket, tls] = [require("ws"), require("node:tls")];
      const [agent, { connect }] = [new Function(process.argv[2])(), tls];
      let calls = 0;
      tls.connect = (...args) => (calls++, connect(...args));
      new WebSocket("wss://127.0.0.1:1", { agent }).on("error", () => console.log(calls));`;
    using program = await built(source);
    const text = `/* bun:jsc */ return new (process.getBuiltinModule("https").Agent)()`;
    expect(await program.compare([text])).toBe("0\n");
  });

  test.each([
    ["with code from the disk", "--allow-code-from-disk", ""],
    [
      "in a worker",
      "--without=inference",
      'if (require("node:cluster").isPrimary) require("node:cluster").fork(); else',
    ],
  ])("respondWithFile does not miss a hook of node:fs in silence %s", async (_, flag, start) => {
    const source = `const [fs, http2] = [require("node:fs"), require("node:http2")];
      const [key, path] = process.argv.slice(2), old = fs[key];
      if (old) fs[key] = (...args) => old(...args);
      function respond(stream) {
        if (path) stream.respondWithFile(path);
        else stream.respond(), stream.end();
      }
      ${start} http2.createServer().on("stream", respond).listen(0, "127.0.0.1", function () {
        http2.connect("http://127.0.0.1:" + this.address().port).request().resume().on("end", () => process.exit());
      });`;
    using program = await built(source, [flag]);
    for (const key of ["open", "createReadStream"]) {
      expect(await withWarnings(program, [key, "ca.pem"])).toContain(`has done to "${key}" of node:fs`);
      expect(await withWarnings(program, [key])).toBe("");
    }
    expect(await withWarnings(program, ["none", "ca.pem"])).toBe("");
  });

  test("a context trusts the same in the engine if its options or the defaults have changed since", async () => {
    using server = secureServer();
    const source = `const tls = require("node:tls");
      const read = () => require("node:fs").readFileSync("ca.pem");
      const [list, bytes, added] = [[tls.rootCertificates[0]], read(), read()];
      const contexts = [{ ca: list }, { ca: bytes }, {}, {}].map(options => tls.createSecureContext(options));
      contexts[2].context.addCACert(added);
      for (const authorities of [[], list, [read()]]) {
        tls.setDefaultCACertificates(authorities);
        contexts.push(tls.createSecureContext());
      }
      list.push(read()), bytes.fill(0), added.fill(0);
      tls.setDefaultCACertificates(process.argv[4] ? [read()] : []);
      const connect = new Function("port", "secureContext", process.argv[2]);
      for (const context of contexts)
        console.log(await new Promise(done =>
          connect(+process.argv[3], context).on("secureConnect", () => done(1)).on("error", () => done(0))));
      process.exit();`;
    using program = await built(source);
    const text = `/* bun:jsc */ return process.getBuiltinModule("tls").connect(port, "127.0.0.1", { secureContext })`;
    for (const last of ["", "1"])
      expect(await program.compare([text, `${server.port}`, last])).toBe("0\n1\n1\n0\n0\n0\n1\n");
  });

  test("a context trusts the same in the engine if its files have changed since", async () => {
    using server = secureServer({ ca: tls.cert, requestCert: true, rejectUnauthorized: true });
    const source = `const [fs, tls] = [require("node:fs"), require("node:tls")];
      const [ours, other] = [fs.readFileSync("ca.pem"), tls.rootCertificates[0]];
      const get = new Function("url", "secureContext", process.argv[2]);
      for (const [first, later] of [[other, ours], [ours, other], [ours], [ours, ours]]) {
        fs.writeFileSync("a", first + "\\n" + (process.argv[4] ?? "")), fs.writeFileSync("b", ours), fs.copyFileSync("key.pem", "c");
        const context = tls.createSecureContext({ caFile: "a", certFile: "b", keyFile: "c" });
        if (later) fs.writeFileSync("a", later);
        else for (const name of "abc") fs.unlinkSync(name);
        console.log(await new Promise(done =>
          get(process.argv[3], context).on("response", () => done(1)).on("error", () => done(0))));
      }
      process.exit();`;
    using program = await built(source, undefined, { "key.pem": tls.key });
    const text = `/* bun:jsc */ return process.getBuiltinModule("https").get(url, { secureContext, agent: false })`;
    expect(await program.compare([text, server.url.href])).toBe("0\n1\n1\n1\n");
    const block = "-----BEGIN OTHER-----\nAAAA\n-----END OTHER-----\n";
    expect(await withWarnings(program, [text, server.url.href, block])).toContain(
      "warn: the caFile of a TLS context has changed",
    );
  });

  test("a context does not keep a large file, and warns if the engine finds it changed", async () => {
    using server = secureServer();
    const source = `const [fs, tls] = [require("node:fs"), require("node:tls")];
      const get = new Function("url", "secureContext", process.argv[2]);
      fs.writeFileSync("a", tls.rootCertificates.join("\\n"));
      const context = tls.createSecureContext({ caFile: "a" });
      if (process.argv[4]) fs.writeFileSync("a", tls.rootCertificates[0]);
      await new Promise(done => get(process.argv[3], context).on("error", done));`;
    using program = await built(source);
    const text = `/* bun:jsc */ return process.getBuiltinModule("https").get(url, { secureContext, agent: false })`;
    expect(await withWarnings(program, [text, server.url.href])).toBe("");
    expect(await withWarnings(program, [text, server.url.href, "change"])).toBe(
      "warn: the caFile of a TLS context has changed, and code that is not statically compiled reads it again\n",
    );
  });

  test.each(["stream", "stream.Readable"])("other code that is given %s changes what sockets inherit", async given => {
    const source = `const [stream, net] = [require("node:stream"), require("node:net")];
      new Function("given", process.argv[2])(${given});
      new net.Socket().push("a");`;
    using program = await built(source);
    const text = "/* bun:jsc */ given.Readable.prototype.push = x => console.log(x)";
    expect(await program.compare([text])).toBe("a\n");
  });

  test("a proxy that is set after the engine has seen an agent or a socket", async () => {
    const loaded = `module.exports = { see: o => ({ ...o }), get: name => require("node:" + name).get(name + "://localhost:1") };`;
    const source = `import net from "node:net";
      const [other, name] = [${evaluated}, process.argv[2]];
      other.see(name === "http" ? new net.Socket() : new (require("node:http").Agent)({ proxyEnv: { HTTP_PROXY: "http://a:1" } }));
      const end = text => (console.log(text), process.exit());
      const proxy = net.createServer(socket => socket.on("data", () => end("proxy"))).listen(0, "127.0.0.1", () => {
        process.env.NODE_USE_ENV_PROXY = "1";
        process.env[name + "_proxy"] = "http://127.0.0.1:" + proxy.address().port;
        other.get(name).on("error", error => end(error.code));
      });`;
    using program = await built(source, undefined, { "loaded.cjs": loaded });
    for (const name of ["http", "https"]) expect(await program.compare([name])).toBe("proxy\n");
  });

  test.each(TWO_TIERS)("a change to a URL outlasts the engine's copy, %s", async (flags, other) => {
    const loaded = `module.exports = async url => {
      await new Promise(setImmediate);
      url.protocol = "https:";
      url.searchParams.append("b", "2");
    };`;
    const source = `const change = ${other};
      const urls = Array.from({ length: 50 }, () => new URL("http://localhost/?a=1"));
      await Promise.all(urls.map(url => change(url)));
      for (let n = 0; n < 3; n++) (await new Promise(setImmediate), Bun.gc(true));
      console.log(...new Set(urls.map(String)));`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    expect(await program.compare(["/loaded.cjs"])).toBe("https://localhost/?a=1&b=2\n");
  });

  test.each(TWO_TIERS)("a URL that a getter, a trap or an iterator reads, %s", async (flags, other) => {
    const loaded = `module.exports = (url, objects) => objects.map((o, n) => (url.searchParams.append("n", n), o.search));`;
    const source = `const url = new URL("http://localhost/" + process.argv[2]);
      const [getter, steps] = [{ get search() { return url.search; } }, url.searchParams.keys()];
      const objects = [{ search: "data" }, getter, { __proto__: getter }, new Proxy({}, { get: () => url.search }), url];
      console.log(steps.next().done, ${other}(url, objects).join(), steps.next().done);`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    expect(await program.compare(["/loaded.cjs"])).toMatch(/^true data,\?n=0&n=1,.*n=4 true\n$/);
  });

  test.each(TWO_TIERS)("a URL and its query that both tiers change in turn, %s", async (flags, other) => {
    const loaded = `module.exports = (url, query) => n => {
      const seen = url + " " + query;
      url.pathname = n;
      query.append("engine", n);
      return seen;
    };`;
    const source = `const url = new URL("http://localhost/?b=1&a=1");
      const query = url.searchParams;
      const turn = ${other}(url, query);
      const steps = [
        () => query.append("a", "\\ud800 &"),
        () => query.delete("a", "1"),
        () => query.sort(),
        () => query.delete("b"),
        () => Array.from({ length: 1000 }, (_, n) => query.set("a", n)),
        () => (query.append("c", "1"), (url.protocol = "https:"), query.append("c", "2")),
      ];
      steps.forEach((step, n) => (step(), console.log(turn(n))));
      query.delete("engine");
      console.log(url.href);`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    expect(await program.compare(["/loaded.cjs"])).toEndWith("\nhttps://localhost/5?a=999&c=1&c=2\n");
  });

  test.each(TWO_TIERS)("a URL whose query the engine makes long, %s", async (flags, other) => {
    const loaded = `module.exports = async (o, f) => { await 0; for (let n = 0; n < 2000; n++) (o.searchParams ?? o).append("n", f(n)); };`;
    const source = `const [fill, url, query] = [${other}, new URL("http://localhost/"), new URLSearchParams()];
      for (const o of [url, query]) await fill(o, n => n === 1900 && (url.hash = "h"));
      console.log(url.searchParams.size, query.size);`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    expect(await program.compare(["/loaded.cjs"])).toBe("2000 2000\n");
  });

  test.each(TWO_TIERS)("a URL that a script changes until it times out, %s", async (flags, other) => {
    const loaded = `module.exports = url => n => void (url.hash = n);`;
    const source = `const [keep, { runInNewContext }] = [${other}, require("node:vm")];
      let lost = 0;
      for (let n = 0; n < 400; n++) {
        const url = new URL("http://localhost/");
        const change = keep(url);
        try {
          runInNewContext("for (let n = 0; ; f()) url.pathname = n++;", { url, f() {} }, { timeout: 2 });
        } catch {}
        change(n);
        lost += url.hash !== "#" + n;
      }
      console.log(lost);`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    expect(await program.compare(["/loaded.cjs"])).toBe("0\n");
  });

  test.each(TWO_TIERS)("a query that outlives its URL changes no other, %s", async (flags, other) => {
    const loaded = `const queries = [];
      module.exports = url => void queries.push(Object.assign(url.searchParams, { own: 1 }));
      module.exports.change = () => queries.forEach(query => query.set("a", "1"));`;
    const source = `const keep = ${other};
      Array.from({ length: 20 }, () => keep(new URL("http://localhost/old")));
      let changed = 0;
      for (let n = 0; n < 12000; n++) {
        if (n % 200 === 0) (await new Promise(resolve => setImmediate(resolve)), Bun.gc(true));
        const url = new URL("http://localhost/new");
        (keep.change(url), keep.change());
        changed += url.searchParams.size;
      }
      console.log(changed);`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded }, { BUN_STATIC_ID_BITS: "12" });
    expect(await program.compare(["/loaded.cjs"])).toBe("0\n");
  });

  test.each(TWO_TIERS)("a URL that the engine has before it has other code, %s", async (flags, other) => {
    const loaded = `module.exports = ({ url }) => () => ((url.hash = "h"), url.href);`;
    const source = `const [url, holder] = [new URL("http://localhost/"), require("bun:jsc").memoryUsage()];
      holder.url = url;
      url.protocol = "https:";
      const change = ${other}(holder);
      url.searchParams.set("a", "1");
      console.log(change(), url.href);`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    expect(await program.compare(["/loaded.cjs"])).toBe("https://localhost/?a=1#h https://localhost/?a=1#h\n");
  });

  test("a URL keeps its scheme if the build does not see the code that has a copy", async () => {
    using program =
      await built(`const text = "/* bun:jsc */ return url => [() => url.searchParams.append('a', 1), () => void (url.hash = 'h')]";
      const url = new URL("http://localhost/");
      const [append, change] = globalThis[process.argv[2]](text)()(url);
      url.protocol = "https:";
      (append(), append(), change());
      console.log(url.protocol);`);
    expect(await program.compare(["Function"])).toBe("https:\n");
  });

  test.each(["--without=inference", "--without=parts"])(
    "code that the build does not see changes a URL later, %s",
    async flag => {
      const source = `const text = "/* bun:jsc */ return url => () => { url.protocol = 'https:'; url.searchParams.delete('token'); }";
      const url = new URL("http://localhost/?token=1");
      const change = globalThis[process.argv[2]](text)()(url);
      change();
      console.log(url.href);`;
      using program = await built(source, [flag]);
      expect(await program.compare(["Function"])).toBe("https://localhost/\n");
    },
  );

  test("the setter of a URL can be called by itself", async () => {
    const source = `const url = new URL("http://localhost/");
      Object.getOwnPropertyDescriptor(URL.prototype, "pathname").set.call(url, "/a");
      console.log(url.href);`;
    using program = await built(source, []);
    expect(await program.compare([])).toBe("http://localhost/a\n");
  });

  test("a closed program and the engine take turns to change a URL and a query", async () => {
    const source = `const text = "/* bun:jsc */ return n => (url.hash = n, query.append('a', n), url + ' ' + query)";
      for (const isOfURL of [true, false]) {
        const url = new URL("http://localhost/");
        const query = isOfURL ? url.searchParams : new URLSearchParams();
        const change = [String, Function][process.argv.length - 1]("url", "query", text)(url, query);
        for (let n = 0; n < 3; n++) {
          url.pathname = "/" + n;
          query.set("b", "" + n);
          console.log(change(n), url.href, query.toString());
        }
      }`;
    using program = await built(source, ["--without=parts"]);
    expect(await program.compare([])).toContain("http://localhost/2?b=2&a=0&a=1&a=2#2");
  });

  test("a closed program follows a URL of which the engine only keeps the query", async () => {
    const source = `const take = [String, Function][process.argv.length - 1]("url", "/* bun:jsc */ return url.searchParams");
      const urls = Array.from({ length: 100 }, () => new URL("http://localhost/?a"));
      const queries = urls.map(url => take(url));
      for (let n = 0; n < 4; n++) (Bun.gc(true), await new Promise(resolve => setImmediate(resolve)));
      for (const query of queries) query.delete("a");
      console.log(urls.every(url => !url.search));
      for (const url of urls) url.search = "b";
      console.log(queries.every(query => query.has("b")));`;
    using program = await built(source, ["--without=parts"]);
    expect(await program.compare([])).toBe("true\ntrue\n");
  });

  test.each(TWO_TIERS)("a URL and a query with members of their own, %s", async (flags, other) => {
    const loaded = `module.exports = (url, query) => {
      url.protocol = "https:";
      for (let n = 0; n < 20; n++) query.append("n", n);
    };`;
    const source = `const [url, query] = [new URL("http://localhost/"), new URLSearchParams("a=1 2")];
      Object.defineProperty(url, "href", { value: "own" });
      query.toString = () => URLSearchParams.prototype.toString.call(query).replaceAll("+", "%20");
      ${other}(url, query);
      console.log(url.protocol, query.size);`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    expect(await program.compare(["/loaded.cjs"])).toBe("https: 21\n");
  });

  test.skipIf(isASAN).each(TWO_TIERS)("a query whose text would not fit in memory, %s", async (flags, other) => {
    const loaded = `module.exports = (query, long, url) => n => [n, query.size, long.searchParams.size, url.protocol].join(" ");`;
    const source = `const [query, long, url] = [new URLSearchParams(), new URL("http://localhost/?a"), new URL("http://localhost/")];
      const [describe, text] = [${other}(query, long, url), "\\u20ac".repeat(1024)];
      for (let n = 0; n < 40000; n++) query.append("n", text);
      for (let n = 0; n < 100; n++) long.searchParams.append("n", text);
      url.protocol = "https:";
      console.log(describe(1));
      (query.delete("n"), long.searchParams.delete("n"));
      console.log(describe(2));`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    const stdout = await program.compare(["/loaded.cjs"]);
    expect(stdout).toBe("1 40000 101 https:\n2 0 1 https:\n");
    const limited = await run(program.cwd, ["sh", "-c", "ulimit -d 400000; exec ./main /loaded.cjs"]);
    expect(limited).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test.skipIf(isASAN)("queries that the engine makes large are collected", async () => {
    const loaded = `module.exports = query => query.append("a", "x".repeat(1e5).toUpperCase());`;
    const source = `require("node:vm").runInNewContext("f()", { f() {} });
      const fill = ${required};
      for (let n = 0; n < 10000; n++) fill(new URLSearchParams());
      console.log(parseInt((await Bun.file("/proc/self/status").text()).split("VmHWM:")[1]) >> 10);`;
    using program = await built(source, TWO_TIERS[0][0].split(" "), { "loaded.cjs": loaded });
    const { stdout, exitCode } = await run(program.cwd, ["./main", "/loaded.cjs"]);
    expect(parseInt(stdout)).toBeLessThan(500);
    expect(exitCode).toBe(0);
  });

  test.each(TWO_TIERS)("a setter keeps what was done to the query before it, %s", async (flags, other) => {
    const loaded = `module.exports = [
      (url, query) => (query.delete("a"), (url.href = url.href.replace("http:", "https:"))),
      (url, query) => (query.set("a", "2"), (url.href += "#h")),
      (url, query) => (query.set("a", "2"), (url.host = "other")),
    ];`;
    const source = `for (const change of ${other}) {
        const url = new URL("http://localhost/?a=1");
        change(url, url.searchParams);
        console.log(url.href);
      }`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    expect(await program.compare(["/loaded.cjs"])).toBe(
      "https://localhost/\nhttp://localhost/?a=2#h\nhttp://other/?a=2\n",
    );
  });

  test.each(TWO_TIERS)("a URL and its query belong together in both tiers, %s", async (flags, other) => {
    const loaded = `const changes = [
        (query, url) => (query.set("a", "1"), (url.href = "http://other/?b=%20")),
        (query, url) => ((url.search = "c"), query.set("a", "1")),
        (query, url) => (query.append("a", "1"), url.searchParams.append("a", "2"), query.append("a", url.search)),
        (query, url) => void (url.hash = query === url.searchParams),
      ];
      module.exports = { changes, take() {}, queryOf: url => url.searchParams, listOf: url => [url.searchParams] };`;
    const source = `const { changes, take, queryOf, listOf } = ${other};
      for (const change of changes)
        for (const first of [url => url.searchParams, url => (take(url), url.searchParams), queryOf, url => listOf(url)[0]]) {
          const url = new URL("http://localhost/?b=%20");
          const query = first(url);
          change(query, url);
          console.log(url.href, query.size, String(query) === String(url.searchParams), (take(url.searchParams), url.searchParams === queryOf(url)));
        }`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    expect(await program.compare(["/loaded.cjs"])).toStartWith("http://other/?b=%20 1 true true\n".repeat(4));
  });

  test.each(TWO_TIERS)("the properties of a URL's query, %s", async (flags, other) => {
    const loaded = `module.exports = {
        take() {},
        queryOf: url => Object.assign(url.searchParams, { a: 1, toString: () => "own" }),
        read: url => url.searchParams.b,
        write: url => void (url.searchParams.c = 3),
      };`;
    const source = `const { take, queryOf, read, write } = ${other};
      for (const hasCrossed of [false, true]) {
        const url = new URL("http://localhost/?x");
        if (hasCrossed) take(url.searchParams);
        const query = queryOf(url);
        Object.assign(query, { b: 2, url });
        console.log(query.a, String(query), read(url), (write(url), query.c));
      }`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    expect(await program.compare(["/loaded.cjs"])).toBe("1 own 2 3\n".repeat(2));
  });

  test.each(TWO_TIERS)("a URL that changes and crosses again on a full stack, %s", async (flags, other) => {
    const loaded = `module.exports = (query, get) => {
        let [count, left] = [0, 600];
        query = query.searchParams ?? query;
        (function deeper() {
          try { deeper(); } catch {}
          if (left-- > 0) try { query.append("a", "1"), count++, get(); } catch {}
        })();
        return count;
      };`;
    const source = `const fill = ${other};
      for (const x of [new URL("http://localhost/"), new URLSearchParams()]) {
        const count = fill(x, () => x);
        console.log(count > 0, count - (x.searchParams ?? x).size);
      }`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    expect(await program.compare(["/loaded.cjs"])).toBe("true 0\n".repeat(2));
  });

  test.each(TWO_TIERS)("a URL that the engine's code keeps, %s", async (flags, other) => {
    const loaded = `let url;
      module.exports = { keep(given) { url = given; }, set(key, value) { url[key] = value; }, get: key => url[key] };`;
    const source = `const other = ${other};
      for (const length of [1, 5000]) {
        const url = new URL("http://localhost/?" + Buffer.alloc(length, "a"));
        other.keep(url);
        other.set("protocol", "https:");
        console.log(new Request(url).url.slice(0, 20));
        url.host = "other.test";
        console.log(other.get("origin"));
        other.set("search", "b=1");
        console.log(url.searchParams.get("b"));
      }`;
    using program = await built(source, flags.split(" "), { "loaded.cjs": loaded });
    expect(await program.compare(["/loaded.cjs"])).toStartWith("https://localhost/?a\nhttps://other.test\n1\n");
  });

  test.each(["inference", "parts", "inference,system"])("_tls_wrap without %s", async mode => {
    const use = `tls.connect = () => [console.log("replaced")];
      await outcome(() => require("node:_tls_wrap").connect(-1));`;
    for (const head of ["", `import wrap from "node:_tls_wrap"; globalThis.later = () => wrap;`]) {
      using program = await built(`import tls from "node:tls";${head}${use}`, ["--without", mode]);
      expect(await program.compare([])).toBe(head ? "" : "replaced\n");
    }
  });

  test("the engine's node:http2 and ws call the program's hooks", async () => {
    const source = `import http from "node:http"; import http2 from "node:http2"; import tls from "node:tls"; import WebSocket from "ws";
      const [hook, fail] = ["called", "missed"].map(text => () => (console.log(text), process.exit()));
      if (process.argv[2]) {
        tls.TLSSocket.prototype.connect = hook;
        http2.connect("https://127.0.0.1:1").on("error", fail);
      } else {
        http.ClientRequest.prototype.onSocket = hook;
        new WebSocket("wss://127.0.0.1:1", { finishRequest: request => request.end() }).on("error", fail);
      }`;
    using program = await built(source, ["--allow-code-from-disk"]);
    for (const args of [[], ["http2"]]) expect(await program.compare(args)).toBe("called\n");
  });

  test("a server does not miss a replacement of Bun.listen or Bun.serve in silence", async () => {
    const replace = `const [key, form] = process.argv.slice(3), old = Bun[key];
      if (form === "sentry") globalThis.__SENTRY__ = {};
      Bun[key] = form !== "function" ? new Proxy(old, {}) : options => old({ ...options, hostname: "127.0.0.2" });
      if (form === "restored") Bun[key] = old;`;
    const source = `if (process.argv[2]) ${required}; else { ${replace} }
      for (const module of [require("node:net"), require("node:http")])
        for (const _ of "ab") await new Promise(done => module.createServer().listen(0, "127.0.0.1", done));
      process.exit();`;
    using program = await built(source, ["--allow-code-from-disk"], { "loaded.cjs": replace });
    for (const [key, module] of Object.entries({ listen: "net", serve: "http" }))
      for (const file of ["", "/loaded.cjs"])
        for (const form of ["function", "proxy", "sentry", "restored"]) {
          const isQuiet = form === "restored" || (form === "sentry" && key === "serve");
          const warning = `warn: the statically compiled servers of ${module} do not call what has replaced Bun.${key}. Build with "--without system,inference" to make it apply\n`;
          expect(await withWarnings(program, [file, key, form]), `${file} ${key} ${form}`).toBe(isQuiet ? "" : warning);
        }
  });

  test.each(TWO_TIERS)(
    "a check knows the other tier's servers and messages by their classes, %s",
    async (flags, other) => {
      const tier = `const modules = { net: require("node:net"), tls: require("node:tls"), http: require("node:http"), https: require("node:https") };
      const paths = "net.Server tls.Server http.Server https.Server http.IncomingMessage http.OutgoingMessage http.ServerResponse";
      const classesOf = o => paths.split(" ").filter(path => o instanceof path.split(".").reduce((o, key) => o[key], modules)).join();
      module.exports = { modules, classesOf };`;
      const source = `const tiers = [require("./compiled.cjs"), ${other}];
      const [{ modules }, { classesOf }] = process.argv[3] ? tiers.reverse() : tiers;
      const server = modules.http.createServer((request, response) => {
        const servers = Object.values(modules).map(module => module.createServer());
        for (const o of [server, request, response, request.socket, {}, ...servers]) console.log(classesOf(o));
        process.exit();
      });
      server.listen(0, "127.0.0.1", () => fetch("http://127.0.0.1:" + server.address().port));`;
      using program = await built(source, flags.split(" "), { "compiled.cjs": tier, "loaded.cjs": tier });
      for (const isReversed of ["", "1"])
        expect(await program.compare(["/loaded.cjs", isReversed])).toContain("http.Server\nhttp.IncomingMessage\n");
    },
  );

  test("the classes of the engine stay as they are until it has an instance of the library", async () => {
    const source = `const { server, marked } = ${required};
      server.listen(0, "127.0.0.1", () => void require("node:http").get("http://127.0.0.1:" + server.address().port, response => {
        console.log(marked(), marked(response));
        process.exit();
      }));`;
    using program = await built(source, ["--allow-code-from-disk"], {
      "loaded.cjs": `const http = require("node:http");
        exports.server = http.createServer((request, response) => response.end());
        exports.marked = () => JSON.stringify(["Server", "IncomingMessage", "OutgoingMessage", "ServerResponse"]
          .filter(key => Object.hasOwn(http[key], Symbol.hasInstance)));`,
    });
    expect(await withWarnings(program, ["/loaded.cjs"])).toBe('[] ["IncomingMessage"]\n');
  });

  test("the classes of the network keep the Symbol.hasInstance that they inherit", async () => {
    const source = `const check = ${required}, { IncomingMessage } = require("node:http"), { Socket } = require("node:net");
      console.log(check(new IncomingMessage(), new Socket()));`;
    using program = await built(source, ["--allow-code-from-disk"], {
      "loaded.cjs": `const classes = [require("node:http").IncomingMessage, require("node:net").Socket, require("node:tls").TLSSocket];
        const usual = Function.prototype[Symbol.hasInstance], refused = new classes[1]();
        Object.defineProperty(require("node:stream"), Symbol.hasInstance, {
          value(o) { return o === 1 || (o !== refused && usual.call(this, o)); },
        });
        module.exports = (...given) => classes.map(C => [1, 2, refused, ...given].map(o => +(o instanceof C)).join("")).join();`,
    });
    expect(await program.compare(["/loaded.cjs"])).toBe("10010,10001,10000\n");
  });

  test("a class of servers keeps the Symbol.hasInstance that other code has given it", async () => {
    using program = await built(
      `${required}; console.log(1 instanceof require("node:http").Server);`,
      ["--allow-code-from-disk"],
      {
        "loaded.cjs": `Object.defineProperty(require("node:http").Server, Symbol.hasInstance, { value: x => x === 1 });`,
      },
    );
    expect(await program.compare(["/loaded.cjs"])).toBe("true\n");
  });

  test("the engine's ws calls what has replaced https.request", async () => {
    const source = `import https from "node:https"; import WebSocket from "ws";
      https.request = () => (console.log("replaced"), process.exit());
      new WebSocket("wss://127.0.0.1:1", { finishRequest: request => request.end() }).on("error", error => console.log(error.code));`;
    using program = await built(source, ["--allow-code-from-disk"]);
    expect(await program.compare([])).toBe("replaced\n");
  });

  test.each(["inference", "inference,system"])(
    "named imports see the changes of preloads, without %s",
    async without => {
      // Only the system library has real namespaces.
      const withOs =
        without === "inference"
          ? 'import * as os from "node:os";'
          : 'import { homedir } from "node:os"; const os = { homedir };';
      const source = `import { readFileSync, ReadStream } from "node:fs";
      ${withOs}
      import { runInNewContext } from "node:vm";
      import { connect } from "node:net";
      import { join } from "node:path";
      import { Glob } from "bun";
      const kept = { readFileSync, join, runInNewContext };
      console.log([readFileSync, os.homedir, runInNewContext, connect, join, ...Object.values(kept), Glob, ReadStream].map(f => +(f.name === "hook")).join(""));`;
      const imports = ["fs", "os", "vm", "net", "path"].map(name => `import "node:${name}";`).join("");
      const hooks = `for (const [name, key] of Object.entries({ "node:fs": "readFileSync", fs: "ReadStream", os: "homedir", vm: "runInNewContext", net: "connect", path: "join", bun: "Glob" })) {
        const old = require(name)[key];
        require(name)[key] = function hook() { return old.apply(this, arguments); };
      }`;
      using program = await built(source, ["--allow-code-from-disk", "--without", without], {
        "hooks.cjs": hooks,
        "imports.mjs": imports,
        "sync.mjs": `import { syncBuiltinESMExports } from "node:module"; syncBuiltinESMExports();`,
      });
      const after = (...files: string[]) =>
        program.compare([], { BUN_OPTIONS: files.map(file => `--preload=./${file}`).join(" ") });
      expect(await after("hooks.cjs")).toBe("1111111111\n");
      expect(await after("hooks.cjs", "imports.mjs")).toBe("1111111111\n");
      expect(await after("imports.mjs", "hooks.cjs")).toBe("0000000011\n");
      expect(await after("imports.mjs", "hooks.cjs", "sync.mjs")).toBe("1111111111\n");
    },
  );

  test.each(["--without=inference", "--sealed --allow-code-from-disk"])(
    "a hook of an unexported class warns, %s",
    async flags => {
      const isFromDisk = flags.includes("disk");
      const uses = `const address = { hostname: "127.0.0.1", port: 0, socket: { data() {} } };
      const pair = () => require("node:crypto").generateKeyPairSync("ed25519");
      const makers = {
        FileHandle: () => require("node:fs").promises.open("ca.pem"),
        Subprocess: () => Bun.spawn(["true"]),
        Listener: () => Bun.listen(address),
        TCPSocket: () => Bun.connect({ ...address, port: Bun.listen(address).port }),
        UDPSocket: () => Bun.udpSocket(address),
        ServerWebSocket: () => new Promise(open => new WebSocket("ws://127.0.0.1:" +
          Bun.serve({ ...address, fetch: (request, server) => void server.upgrade(request), websocket: { open, message() {} } }).port)),
        SecretKeyObject: () => require("node:crypto").createSecretKey("a"),
        PublicKeyObject: () => pair().publicKey,
        PrivateKeyObject: () => pair().privateKey,
      };
      const steps = {
        use: async (name, key) => (await makers[name]())[key](key === "export" ? { format: "jwk" } : undefined),
        async hook(name, key) {
          const prototype = Object.getPrototypeOf(steps.kept = await makers[name]()), method = prototype[key];
          prototype[key] = function (x) { return method.call(this, x); };
        },
      };`;
      const source = `${uses} const [, , , name, key, ...order] = process.argv;
      for (const step of order) await (steps[step] ?? (${isFromDisk ? required : evaluated})[step.toLowerCase()])(name, key);
      process.nextTick(process.exit);`;
      using program = await built(source, flags.split(" "), {
        "loaded.cjs": uses + "module.exports = steps;",
      });
      const members = `FileHandle.close Subprocess.kill Listener.stop TCPSocket.end UDPSocket.close ServerWebSocket.close
      SecretKeyObject.export PublicKeyObject.export PrivateKeyObject.export`;
      for (const [name, key] of members.split(/\s+/).map(member => member.split("."))) {
        // Such a program only has the engine's.
        if (isFromDisk && name === "UDPSocket") continue;
        // The other code takes the steps in capitals.
        const output = (order: string) =>
          withWarnings(program, ["/loaded.cjs", name, key, ...order.split(" ")], { NODE_ENV: "production" });
        expect(await output("use USE use")).toBe("");
        expect(await output("hook use")).toBe("");
        for (const order of ["hook USE", "USE hook USE"])
          expect(await output(order)).toContain(`what the program has done to "${key}" of ${name}.prototype`);
        for (const order of ["HOOK use", "use HOOK use"])
          expect(await output(order)).toContain(`warn: ${name}.prototype.${key} was replaced by code outside`);
      }
    },
  );

  test("each tier can run its own copy of a patch of an unexported class", async () => {
    const uses = `const open = () => require("node:fs").promises.open("data.txt"), handles = [];
      const wrap = (p, first) => (p.readFile = async function (x) { return (await first(this).call(this, x)).toUpperCase(); });
      const patches = {
        mark: (p, f) => p.isPatched || ((p.isPatched = true), wrap(p, () => f)),
        fixed: (p, f) => p[Symbol.for("mark")] || wrap(Object.defineProperty(p, Symbol.for("mark"), { value: 1 }), () => f),
        alias: (p, f) => ((p[Symbol.for("first")] ??= f), wrap(p, o => o[Symbol.for("first")])),
      };
      const steps = {
        open: async () => handles.unshift(await open()),
        hook: async name => (await steps.open(), patches[name](Object.getPrototypeOf(handles[0]), handles[0].readFile)),
        use: async () => (await steps.open(), console.log(await handles[0].readFile("utf8"))),
      };`;
    const source = `${uses} const [, , , name, ...order] = process.argv;
      for (const step of order) await (steps[step] ?? ${required}[step.toLowerCase()])(name);
      process.exit();`;
    using program = await built(source, ["--allow-code-from-disk", "--without=inference"], {
      "loaded.cjs": uses + "module.exports = steps;",
      "data.txt": "text",
    });
    for (const name of ["mark", "fixed", "alias"])
      for (const order of ["hook HOOK", "HOOK hook", "OPEN hook HOOK", "open HOOK hook"])
        expect(await program.compare(["/loaded.cjs", name, ...order.split(" "), "use", "USE"])).toBe("TEXT\nTEXT\n");
  });

  test("node:child_process warns if it misses a replacement of Bun.spawnSync", async () => {
    const source = `const { spawnSync } = Bun;
      if (process.argv[2]) Bun.spawnSync = (...args) => spawnSync(...args);
      for (const text of "ab") console.log(require("node:child_process").execSync("echo " + text).toString().trim());`;
    using program = await built(source, ["--without", "inference"]);
    expect(await withWarnings(program, [])).toBe("a\nb\n");
    expect(await withWarnings(program, ["1"])).toBe(
      'warn: the statically compiled functions of child_process do not call what has replaced Bun.spawnSync. Build with "--without system,inference" to make it apply\na\nb\n',
    );
  });

  test("static code keeps a function whose wrapper in a preload would not take its objects", async () => {
    const source = `console.log(require("node:util").types.isMap(new Map()));
      console.log((await new ReadableStream({ pull: c => c.enqueue(1) }).getReader().read()).value);`;
    using program = await built(source + "export {};", ["--allow-code-from-disk", "--without", "inference"], {
      "preload.cjs": `for (const [o, key] of [[require("node:util").types, "isMap"], [ReadableStreamDefaultReader.prototype, "read"]]) {
        const old = o[key];
        o[key] = function () { return old.apply(this, arguments); };
      }
      // As core-js does.
      DOMException.prototype.constructor = function DOMException() {};`,
    });
    const warning = (key: string) =>
      `warn: statically compiled code does not see what other code has done to "${key}" of a built-in\n`;
    expect(await withWarnings(program, [], { BUN_OPTIONS: "--preload ./preload.cjs" })).toBe(
      warning("read") + warning("isMap") + "true\n1\n",
    );
  });

  test("the library's objects are instances of other code's wrapper of their class", async () => {
    const source = `const fs = require("node:fs");
      ${required};
      const made = [fs.statSync("/"), fs.readdirSync("/", { withFileTypes: true })[0], {}];
      console.log([fs.Stats, fs.Dirent, fs.Dir].map(C => made.map(o => +(o instanceof C)).join("")).join());`;
    using program = await built(source, ["--allow-code-from-disk"], {
      "loaded.cjs": `const fs = require("node:fs");
        fs.Stats = Object.assign(function () {}, { prototype: fs.Stats.prototype });
        fs.Dirent = new Proxy(fs.Dirent, {});
        fs.Dir = class extends fs.Dirent {};`,
    });
    expect(await program.compare(["/loaded.cjs"])).toBe("100,010,000\n");
  });

  test.each(["inference", "inference,system"])("a preload hooks the coders of text, without %s", async without => {
    const source = `const { port1 } = new (require("node:worker_threads").MessageChannel)();
      const [encoder, decoder] = [new TextEncoder(), new TextDecoder()];
      console.log(decoder.decode(encoder.encode("text")));
      port1.close(() => console.log("closed"));`;
    using program = await built(source, ["--allow-code-from-disk", "--without", without], {
      "preload.cjs": `for (const [{ prototype }, key] of [[TextEncoder, "encode"], [TextDecoder, "decode"]]) {
        const method = prototype[key];
        prototype[key] = function (x) { return console.log(key), method.call(this, x); };
      }
      // This one takes no callback yet.
      const { close } = MessagePort.prototype;
      MessagePort.prototype.close = function (...args) { return close.apply(this, args); };
      require("node:fs");`,
    });
    expect(await withWarnings(program, [], { BUN_OPTIONS: "--preload ./preload.cjs" })).toBe(
      "encode\ndecode\ntext\nclosed\n",
    );
  });

  test("a server refuses an object of the engine that only inherits from Response", async () => {
    const source = `const server = Bun.serve({ port: 0, hostname: "127.0.0.1", development: false, fetch: ${required} });
      console.log((await fetch(server.url)).status);
      server.stop(true);`;
    using program = await built(source, ["--allow-code-from-disk"], {
      "loaded.cjs": `module.exports = () => ({ __proto__: Response.prototype, [Bun.inspect.custom]: () => "other" });`,
    });
    expect(await withWarnings(program, ["/loaded.cjs"])).toBe(
      "error: Expected a Response object, but received 'other'\n204\n",
    );
  });

  test.each(["system", "system,inference"])("hooks of headers and bodies apply without %s", async without => {
    const source = `const [{ get }, { text }] = [Headers.prototype, Response.prototype];
      const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: request => new Response(request.headers.get("user")) });
      const ask = async () => console.log(await (await fetch(server.url, { headers: { user: "name" } })).text());
      await ask();
      Headers.prototype.get = function (name) { return get.call(this, name).toUpperCase(); };
      Response.prototype.text = async function () { return await text.call(this) + "!"; };
      await ask();
      [Headers.prototype.get, Response.prototype.text] = [get, text];
      await ask();
      const { entries } = Headers.prototype;
      Headers.prototype.entries = Headers.prototype[Symbol.iterator] = () => "hooked";
      Headers.prototype[Symbol.iterator] = entries;
      console.log(new Headers().entries());
      server.stop(true);`;
    using program = await built(source, ["--without", without]);
    expect(await program.compare([])).toBe("name\nNAME!\nname\nhooked\n");
  });

  test("the standard streams work if other code has replaced the streams of node:fs", async () => {
    const replace = `const fs = require("node:fs");
      for (const key of ["ReadStream", "WriteStream"]) {
        const Old = fs[key];
        fs[key] = function (...args) { Old.apply(this, args); };
        fs[key].prototype = Object.create(Old.prototype);
      }`;
    const source = `if (process.argv[2]) ${required};
      if (process.argv[3]) require("./compiled.cjs");
      await process.stdin.toArray();
      for (const text of "abc") process.stdout.write(text);
      process.exit();`;
    using program = await built(source, ["--allow-code-from-disk"], { "loaded.cjs": replace, "compiled.cjs": replace });
    for (const twice of ["", "1"]) {
      expect(await program.compare(["/loaded.cjs", twice])).toBe("abc");
      expect(await program.compare(["", twice], { BUN_OPTIONS: "--preload ./loaded.cjs" })).toBe("abc");
    }
  });

  test("the engine's requests heed a list of blocked addresses that all sockets inherit", async () => {
    using server = rawServer(() => ok("body"));
    const source = `const net = require("node:net");
      (net.Socket.prototype.blockList = new net.BlockList()).addAddress(process.argv[3]);
      if (process.argv[4]) Object.defineProperty(net.Socket.prototype, "blockList", { writable: false });
      ${required};`;
    using program = await built(source, ["--allow-code-from-disk"], {
      "loaded.cjs": `const end = x => (console.log(x.code ?? "answered"), process.exit());
        if (process.argv[4] && !Reflect.set(new (require("node:net").Socket)(), "blockList", undefined)) console.log("fixed");
        require("node:http").get("http://127.0.0.1:${server.port}", end).on("error", end);`,
    });
    expect(await program.compare(["/loaded.cjs", "127.0.0.1"])).toBe("ERR_IP_BLOCKED\n");
    expect(await program.compare(["/loaded.cjs", "127.0.0.2", "1"])).toBe("fixed\nanswered\n");
  });

  test.each(["--without=inference", "--without=inference --sealed", "--without=parts"])(
    "preloads with %s",
    async flags => {
      const source = `import https from "node:https"; import tls from "node:tls";
      console.log("main", import.meta.main, globalThis[process.argv[3]], process.env.ADDED, tls.DEFAULT_MIN_VERSION);
      const ca = await Bun.file("ca.pem").text();
      console.log(await new Promise((done, fail) => https.get(process.argv[2], { ca }, done).on("error", fail)).then(() => "answered", () => "refused"));
      process.exit();`;
      const start = `const tls = require("node:tls"), { prototype } = tls.TLSSocket;`;
      const pins = {
        "identity.cjs": `require("node:https").globalAgent.options.checkServerIdentity = () => new Error();`,
        "connect.cjs": `${start} prototype.connect = function () { return this.destroy(new Error()); };`,
        "certificate.cjs": `${start} prototype.getPeerCertificate = () => ({ subjectaltname: "DNS:other.test", subject: {} });`,
        "awaits.mjs": `await Bun.sleep(1); await Bun.file("ca.pem").text(); await import("./identity.cjs");`,
      };
      using program = await built(source, ["--allow-code-from-disk", ...flags.split(" ")], {
        ...pins,
        "settings.cjs": `${start} tls.DEFAULT_MIN_VERSION = "TLSv1.3"; globalThis.added = process.env.ADDED = "1"; console.log(require.main === module);`,
        "wraps.cjs": `const Module = require("node:module"), { runMain } = Module;
        Module.runMain = (...args) => (console.log("wrapped"), runMain(...args));`,
        "throws.cjs": `throw new Error("of the preload");`,
        "variable.cjs": `process.env.ADDED = "2";`,
        "removes.cjs": `const { env } = process; ${start} delete env.ADDED;`,
        "lazy.cjs": `${start} const { getBuiltinModule } = process;
        const pin = name => /https$/.test(name) && (getBuiltinModule(name).globalAgent.options.checkServerIdentity = () => new Error());
        process.getBuiltinModule = name => (pin(name), getBuiltinModule(name));`,
      });
      using server = secureServer();
      const compare = (variables: object) => program.compare([server.url.href, "added"], variables);
      for (const name in pins) expect(await compare({ BUN_OPTIONS: `--preload ./${name}` })).toEndWith("refused\n");
      expect(await compare({ BUN_INSPECT_PRELOAD: "./identity.cjs", BUN_OPTIONS: "--smol" })).toEndWith("refused\n");
      // Without the system library, the program begins before the engine.
      if (flags !== "--without=parts")
        expect(await compare({ BUN_OPTIONS: "-r ./settings.cjs --import ./wraps.cjs" })).toEndWith("answered\n");
      if (flags !== "--without=parts")
        for (const name of ["variable", "removes"]) await compare({ ADDED: "1", BUN_OPTIONS: `-r ./${name}.cjs` });
      // A hook for the loading of modules gets those of the library too.
      const lazy = await run(program.cwd, ["./main", server.url.href], { BUN_OPTIONS: "-r ./lazy.cjs" });
      if (flags !== "--without=parts") expect(lazy.stdout).toEndWith("refused\n");
      for (const name of ["throws", "missing"])
        expect(await run(program.cwd, ["./main"], { BUN_OPTIONS: `--require=./${name}.cjs` })).toEqual({
          stdout: "",
          stderr: expect.stringContaining("preload"),
          exitCode: 1,
        });
    },
  );

  test.each(["inference", "inference,system"])(
    "a check in a preload applies without a module of the network, and %s",
    async without => {
      const source = `import http from "node:http"; import fs from "node:fs";
      const { url } = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("secret") });
      const server = http.createServer((request, response) => response.end("secret"));
      await new Promise(done => server.listen(0, "127.0.0.1", done));
      const get = url => outcome(() => fetch(url));
      console.log(await get(url), await get("http://127.0.0.1:" + server.address().port),
        require("node:buffer").isUtf8(new Uint8Array(1)) && fs.readFileSync("file", "utf8"));
      process.exit();`;
      const preloads = {
        "events.cjs": [
          `const { prototype } = require("node:events"), { emit } = prototype;
        prototype.emit = function (name, request, response) {
          return name === "request" ? response.end("denied") : emit.apply(this, arguments);
        };`,
          "secret denied secret",
        ],
        "serve.mjs": [
          `const { serve } = Bun;
        Bun.serve = options => serve({ ...options, fetch: options.fetch && (() => new Response("denied")) });`,
          "denied secret secret",
        ],
        "response.mjs": [
          `globalThis.Response = class extends Response { constructor() { super("denied"); } };`,
          "denied secret secret",
        ],
        "fs.mjs": [`import fs from "node:fs"; fs.readFileSync = () => "denied";`, "secret secret denied"],
        "buffer.cjs": [`require("node:buffer").isUtf8 = () => false;`, "secret secret false"],
        "deep.cjs": [
          `(function f() { try { f(); } catch { require("node:fs"), require("node:events"); } })();`,
          "secret secret secret",
        ],
        "console.cjs": [`const { log } = console; console.log = () => log("denied");`, "denied"],
      };
      const files = Object.fromEntries(Object.entries(preloads).map(([name, [text]]) => [name, text]));
      using program = await built(source, ["--allow-code-from-disk", "--without", without], {
        ...files,
        file: "secret",
      });
      for (const [name, [, expected]] of Object.entries(preloads))
        expect(await program.compare([], { BUN_OPTIONS: `--preload ./${name}` })).toBe(expected + "\n");
    },
  );

  test("a preload may replace what Bun's modules use, without the system library", async () => {
    const source = `const { Readable } = require("node:stream");
      // The build cannot initialize a program that does this.
      Object.prototype.toString.call(Object.assign(Uint8Array.prototype, { added: 1 }));
      Readable.from(["a"]).on("data", text => console.log(text, Promise.name, typeof Readable.from.toString()));`;
    using program = await built(source, ["--allow-code-from-disk", "--without", "inference,system"], {
      "preload.cjs": `globalThis.Promise = class Other extends Promise { static withResolvers; };
        const { toString } = Function.prototype;
        globalThis.__SENTRY__ = {};
        Function.prototype.toString = function () { return toString.call(this.original ?? this); };`,
    });
    expect(await withWarnings(program, [], { BUN_OPTIONS: "--preload ./preload.cjs" })).toBe("a Other string\n");
  });

  test("the flag that a warning names makes a hook and a preload apply", async () => {
    const source = `const { spawnSync } = Bun;
      Bun.spawnSync = (...args) => (console.log("hook"), spawnSync(...args));
      console.log(process.env.REMOVED);
      require("node:child_process").spawnSync("true");`;
    const [disk, files] = ["--allow-code-from-disk", { "preload.cjs": "delete process.env.REMOVED;" }];
    using first = await built(source, [disk, "--without=inference"], files);
    const [, flag] = (await withWarnings(first, [])).match(/Build with "(.*?)"/)!;
    using second = await built(source, [disk, ...flag.split(" ")], files);
    const variables = { REMOVED: "1", BUN_OPTIONS: "--preload ./preload.cjs" };
    expect(await withWarnings(second, [], variables)).toBe("undefined\nhook\n");
  });

  test.each(["parts", "closed,parts", "system,inference"])(
    "a program that takes no code from the disk warns of a preload, without %s",
    async without => {
      using program = await built(`console.log("main");`, ["--without", without], { "preload.cjs": "" });
      expect(await withWarnings(program, [], { BUN_OPTIONS: "--preload ./preload.cjs" })).toBe(
        'warn: a preload may run late or not at all, and this program may miss its changes. Build with "--allow-code-from-disk --without system,inference" to make it apply\nmain\n',
      );
      expect(await withWarnings(program, [], { BUN_OPTIONS: "--smol" })).toBe("main\n");
    },
  );

  test.each(["parts", "closed,parts"])("a program with inference warns of a preload, without %s", async without => {
    using program = await built(`console.log("main");`, ["--allow-code-from-disk", "--without", without], {
      "preload.cjs": "",
    });
    const outputWith = (BUN_OPTIONS: string) => withWarnings(program, [], { BUN_OPTIONS });
    for (const option of ["--preload ", "--require=", "--smol --import ", "-r "])
      expect(await outputWith(option + "./preload.cjs")).toBe(
        'warn: this program may miss what a preload does to globals and built-ins. Build with "--without system,inference" to make it apply\nmain\n',
      );
    for (const options of ["", "--unhandled-rejections=warn --dns-result-order=ipv4first"])
      expect(await outputWith(options)).toBe("main\n");
  });

  /** Returns the output for the last of them, with its warnings. */
  async function compareWithPreloads(mode: string, source: string, preloads: string[], flags: string[] = []) {
    using directory = tempDir("bun-static-clients", { "main.mjs": source });
    const [cwd, cli] = [String(directory), join(import.meta.dir, "../cli.ts")];
    const build = await run(cwd, [bunExe(), cli, "main.mjs", "-o", "main", "--allow-code-from-disk", ...flags]);
    expect(build).toMatchObject({ exitCode: 0 });
    expect(build.stdout.includes("in parts") ? "parts" : build.stdout.includes("are dynamic") ? "open" : "closed").toBe(
      mode,
    );
    const variables = { REMOVED: "1", BUN_OPTIONS: "--preload ./preload.mjs" };
    for (const text of preloads) {
      await Bun.write(join(cwd, "preload.mjs"), text);
      const { stdout, exitCode } = await run(cwd, [bunExe(), "main.mjs"], variables);
      expect(await run(cwd, ["./main"], variables), text).toMatchObject({ stdout, exitCode });
    }
    return await withWarnings({ cwd }, [], variables);
  }

  test.each([
    ["closed", "--check"],
    ["open", "--check --without=closed"],
    ["open", "--without=closed,snapshot"],
  ])("preloads come first in a program that is %s, with %s", async (mode, flags) => {
    // The build runs the first three statements, and leaves a job and a rejection.
    const source = `const steps = [];
      Promise.resolve().then(() => steps.push("job"));
      const rejected = Promise.reject(new Error("handled"));
      console.log(process.env.REMOVED, process.env.ADDED);
      steps.push("main");
      rejected.catch(error => console.log(error.message));
      process.nextTick(() => console.log("tick"));
      await new Promise(resolve => setImmediate(resolve));
      console.log(steps.join());`;
    const preloads = [
      "",
      `delete process.env.REMOVED; process.env.ADDED = "1";`,
      `await new Promise(setImmediate); delete process.env.REMOVED; console.log("preload");`,
      `process.on("exit", () => console.log("exit"));`,
      "process.exit(3);",
      "throw new Error();",
    ];
    await compareWithPreloads(mode, source, preloads, flags.split(" "));
  });

  test("a preload does not change the order of ticks behind a standard stream", async () => {
    const source = `console.log(process.stdin.fd, typeof process._eventsCount);
      await 0;
      queueMicrotask(() => console.log("job"));
      process.nextTick(() => console.log("tick"));`;
    await compareWithPreloads("closed", source, ["", 'console.log("preload");']);
  });

  test("an open program sees what a preload has changed", async () => {
    const source = `import { Readable } from "node:stream";
      import fs from "node:fs";
      console.log(process.argv.length, globalThis.added, Date.now() === 1, fs.existsSync("/"));
      console.log(Object.isFrozen(Object.prototype));
      for await (const item of Readable.from(["a"])) console.log(item);`;
    const preloads = [
      `process.argv.push(""); globalThis.added = 1; Date.now = require("node:fs").existsSync = () => 1;`,
      `const { log } = console; console.log = (...values) => log("hook", ...values);`,
      `require("node:stream"); Object.freeze(Object.prototype);`,
    ];
    await compareWithPreloads("open", source, preloads, ["--without=parts"]);
  });

  test.each([
    ["process.env.ADDED = process.argv[1];", []],
    ["", ["--strict"]],
  ])("a program that can only be closed without the engine stays closed: %s %j", async (start, flags) => {
    const source = start + "console.log(typeof process.env.ADDED);";
    expect(await compareWithPreloads("closed", source, [""], [...flags])).toStartWith(
      "warn: a preload may run late or not at all",
    );
  });

  test.each([
    'import "node:path"; const report = console.log;',
    'module.exports = require("node:path"); const report = console.log;',
  ])("preloads leave the start of the program as it is: %s", async start => {
    const source = `${start}
      Promise.resolve().then(() => report("job"));
      process.nextTick(() => report("tick"));
      report("main", typeof (process.argv[3] && require(process.argv[3])));
      if (process.argv[2] === "throw") throw new Error("of the program");
      if (process.argv[2]) process.exit();`;
    const preloads = {
      "empty.cjs": "",
      "ticks.cjs": `process.nextTick(() => console.log("tick of the preload"));`,
      "dns.cjs": `require("node:dns");`,
      "tls.cjs": `require("node:tls");`,
      "context.cjs": `const storage = new (require("node:async_hooks").AsyncLocalStorage)();
        storage.run("store", () => (require("node:tls"), console.log(storage.getStore())));`,
      "stopped.cjs": `try { require("node:vm").runInNewContext('require("node:dns"); for (;;);', { require }, { timeout: 5 }); } catch {}`,
      "deep.cjs": `(function descend() { try { descend(); } catch { require("node:diagnostics_channel"); } })();`,
      "cache.cjs": `console.log(Object.keys(require.cache).length);`,
      "runs.cjs": `require("node:module").runMain(Bun.main);`,
      "url.cjs": `const Module = require("node:module"), { runMain } = Module;
        Module.runMain = () => runMain(require("node:url").pathToFileURL(Bun.main).href);`,
    };
    using program = await built(source, ["--allow-code-from-disk", "--without=inference"], preloads);
    for (const name in preloads)
      for (const BUN_OPTIONS of [`-r ./${name}`, `-r ./dns.cjs -r ./${name}`])
        for (const args of [[], ["exit"]]) expect(await program.compare(args, { BUN_OPTIONS })).toContain("main");
    expect(await run(program.cwd, ["./main", "throw"], { BUN_OPTIONS: "-r ./runs.cjs" })).toMatchObject({
      stderr: expect.stringContaining("of the program"),
      exitCode: 1,
    });
  });

  test("the warning of a missed hook of the network cannot be turned off with the others", async () => {
    const tier = `const http = require("node:http"), { prototype } = http.ClientRequest;
      exports.hook = () => {
        const [{ end }, { serve }] = [prototype, Bun];
        prototype.end = function (...args) { return end.apply(this, args); };
        Bun.serve = options => serve(options);
      };
      exports.use = () => http.createServer(() => process.exit()).listen(0, "127.0.0.1", function () {
        http.get("http://127.0.0.1:" + this.address().port);
      });`;
    const source = `const tiers = [require("./compiled.cjs"), ${required}];
      if (process.argv[3]) tiers.reverse();
      tiers[0].hook(), tiers[1].use();`;
    using program = await built(source, ["--allow-code-from-disk"], { "compiled.cjs": tier, "loaded.cjs": tier });
    for (const isReversed of ["", "1"]) {
      const args = ["/loaded.cjs", isReversed];
      const warningsOf = async (variables = {}) =>
        (await withWarnings(program, args, variables))
          .match(/(?<=(warn|Warning): ).*/g)
          ?.sort()
          .join("\n");
      const warnings = await warningsOf();
      expect(warnings).toContain('has done to "end" of node:http.ClientRequest.prototype');
      for (const variables of [{ NODE_NO_WARNINGS: "1" }, { BUN_OPTIONS: "--no-warnings" }])
        expect(await warningsOf(variables)).toBe(warnings);
    }
  });

  test("a client does not miss a hook through _http_outgoing or _http_incoming in silence", async () => {
    using server = rawServer(() => ok("body"));
    const hook = `const key = process.argv[3];
      const { prototype } = key === "setHeader" ? require("_http_outgoing").OutgoingMessage : require("_http_incoming").IncomingMessage;
      const old = prototype[key];
      if (old) prototype[key] = function (...args) { return old.apply(this, args); };`;
    const source = `if (process.argv[2]) ${required}; else { ${hook} }
      require("node:http").get("http://127.0.0.1:${server.port}", () => process.exit());`;
    using program = await built(source, ["--allow-code-from-disk"], { "loaded.cjs": hook });
    for (const file of ["", "/loaded.cjs"]) {
      for (const key of ["setHeader", "_addHeaderLine"])
        expect(await withWarnings(program, [file, key])).toContain(`has done to "${key}" of node:http.`);
      expect(await withWarnings(program, [file, "none"])).toBe("");
    }
  });

  test("a worker of a cluster gets the messages that were sent during its preloads", async () => {
    const source = `import cluster from "node:cluster"; import { Readable } from "node:stream";
      if (process.argv[2]) await import(process.argv[2]);
      if (cluster.isWorker) process.on("message", async text => process.send(await Readable.from([text]).toArray()));
      else cluster.fork().on("message", list => (console.log(list), cluster.disconnect())).send("early");`;
    using program = await built(source, ["--allow-code-from-disk", "--without=inference"], {
      "slow.mjs": `import "node:tls"; await Bun.sleep(50);`,
      "polyfill.cjs": `const { has } = Map.prototype;
        Map.prototype.hasNothing = function () { return has.call(this); };`,
    });
    const BUN_OPTIONS = "--import ./slow.mjs --import ./polyfill.cjs";
    expect(await program.compare([], { BUN_OPTIONS })).toBe('[ "early" ]\n');
  });

  test("the program has a PerformanceObserver before any module of the network", async () => {
    const source = `const { PerformanceObserver, performance } = require("node:perf_hooks");
      const other = ${required};
      const report = list => console.log(list.getEntries().map(entry => entry.name + (entry instanceof PerformanceEntry)).join());
      new PerformanceObserver(report).observe({ type: "function" });
      performance.timerify(function timed() {})();
      await new Promise(setImmediate);
      let observer;
      const list = new Promise(done => (observer = new other.PerformanceObserver(done)));
      PerformanceObserver.prototype.observe.call(observer, { type: "dns" });
      require("node:dns").lookup("localhost", () => {});
      report(await list);
      PerformanceObserver.prototype.disconnect.call(observer);`;
    using program = await built(source, ["--allow-code-from-disk"], {
      "loaded.cjs": `exports.PerformanceObserver = class extends require("node:perf_hooks").PerformanceObserver {};`,
    });
    expect(await program.compare(["/loaded.cjs"])).toBe("timedtrue\nlookuptrue\n");
  });

  test("a PerformanceObserver of other code gets the entries of the program's clients", async () => {
    using server = rawServer(() => ok("body"));
    const observe = `module.exports = seen => {
      const observer = new (require("node:perf_hooks").PerformanceObserver)(list =>
        seen.push(...list.getEntries().map(({ name, detail }) => name + " " + (detail.host ?? detail.res.statusCode))));
      observer.observe({ type: "net" }), observer.observe({ type: "http" });
      return observer;
    };`;
    const source = `const other = ${required}, seen = [];
      const observer = (process.argv[3] ? require("./compiled.cjs") : other)(seen);
      for (const step of [() => observer.disconnect(), () => observer.observe({ entryTypes: ["net"] }), process.exit]) {
        await new Promise(done => require("node:http").get("http://127.0.0.1:${server.port}", { agent: false }, done));
        await new Promise(setImmediate);
        console.log(seen.splice(0).join());
        step();
      }`;
    using program = await built(source, ["--allow-code-from-disk"], { "loaded.cjs": observe, "compiled.cjs": observe });
    for (const isCompiled of ["", "1"])
      expect(await program.compare(["/loaded.cjs", isCompiled])).toBe(
        "connect 127.0.0.1,HttpClient 200\n\nconnect 127.0.0.1\n",
      );
  });

  test.each(["--without=inference", "--without=inference --sealed", "--without=inference --allow-code-from-disk"])(
    "a hook of require changes the program's module, %s",
    async flags => {
      const source = `const Module = require("node:module"), { require: original } = Module.prototype;
      let count = 0;
      Module.prototype.require = function (name) {
        const exports = original.apply(this, arguments), { get } = exports;
        if (name === "http" && !count++) exports.get = (url, f) => get(url, { headers: { traced: "yes" } }, f);
        return exports;
      };
      Module.prototype.require.call(module, "http");
      const http = require("node:http");
      const server = http.createServer(request => (console.log(request.headers.traced), process.exit()));
      server.listen(0, "127.0.0.1", () => http.get("http://127.0.0.1:" + server.address().port));`;
      using program = await built(source, flags.split(" "));
      expect(await program.compare([])).toBe("yes\n");
    },
  );

  test("a module that the engine loads as it starts", async () => {
    const source = `import http2 from "node:http2"; import tls from "node:tls";
      new Function(process.argv[2])(http2);
      console.log(tls.DEFAULT_MIN_VERSION);`;
    using program = await built(source, ["--allow-code-from-disk"]);
    await program.compare([`/* bun:jsc */ process.getBuiltinModule("tls").DEFAULT_MIN_VERSION = "TLSv1.3"`]);
  });

  test.each(["closed", "inference"])("variables without %s", async mode => {
    const source = `const show = () => console.log(process.env.FIRST, process.env.SECOND, "FIRST" in { ...process.env });
      for (const text of process.argv.slice(2)) (show(), new Function("/* bun:jsc */" + text)(), show());`;
    using program = await built(source, ["--without", mode]);
    const texts = ["process.env.FIRST = 2", "Object.assign(Bun.env, { SECOND: 3 })", "delete process.env.FIRST"];
    await program.compare(texts, { FIRST: "1" });
  });

  test.each([
    ["--without=inference", "both", evaluation],
    ["--without=inference --sealed", "both", evaluation],
    ["--without=inference --sealed", "the engine", evaluation],
    ["--without=closed", "the engine", evaluation],
    ["--allow-code-from-disk", "both", `require(process.cwd() + "/other.cjs")`],
  ])("%s, with changes by %s", async (flags, who, load) => {
    using secure = secureServer({ maxVersion: "TLSv1.2" });
    using plain = rawServer(() => ok(""));
    const source = `${MODULES.map(id => `import ${id} from "node:${id}";`).join("")}
      const [name, order, ...ports] = process.argv.slice(2);
      const sides = { static: ${side("static", who === "both" ? CHANGES : {})} };
      const sideOf = async who => (sides[who] ??= ${load});
      const undoings = [];
      for (const who of order.split(",")) undoings.push((await sideOf(who)).changes[name]());
      do for (const who of ["static", "engine"]) await (await sideOf(who)).use(...ports.map(Number));
      while (undoings.at(-1) && [undoings.pop()()]);
      process.exit();`;
    using program = await built(source, flags.split(" "), files);
    const variables = { NODE_EXTRA_CA_CERTS: "ca.pem" };
    const compare = (...args: string[]) => program.compare([...args, `${secure.port}`, `${plain.port}`], variables);
    const usual = await compare("none", "engine");
    expect(usual).not.toContain("no");
    for (const name of Object.keys(CHANGES).slice(1))
      for (const order of who === "both" ? ["engine", "static", "engine,static", "static,engine"] : ["engine"])
        expect(await compare(name, order)).not.toBe(usual);
  });
});
