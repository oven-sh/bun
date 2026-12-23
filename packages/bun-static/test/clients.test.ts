// What decides where a client connects and whom it trusts. Each program has to print what plain Bun does.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir, tls } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const withoutProxies = Object.fromEntries(Object.entries(bunEnv).filter(([name]) => !/_proxy$/i.test(name)));

async function run(cwd: string, cmd: string[], variables = {}) {
  const env = { ...withoutProxies, ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env, cwd });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr: exitCode ? stderr : "", exitCode };
}
async function built(source: string, flags = ["--without", "inference"], files = {}) {
  const head = `const outcome = f => Promise.try(f).then(x => x.text?.() ?? "done", error => error.code ?? "failed");\n`;
  const directory = tempDir("bun-static-clients", { "main.js": head + source, "ca.pem": tls.cert, ...files });
  const cwd = `${directory}`;
  const cli = join(import.meta.dir, "../cli.ts");
  expect(await run(cwd, [bunExe(), cli, "main.js", "-o", "main", ...flags])).toMatchObject({ exitCode: 0 });
  async function compare(args: string[], variables = {}) {
    const expected = await run(cwd, [bunExe(), "main.js", ...args], variables);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    expect({ args, ...(await run(cwd, ["./main", ...args], variables)) }).toEqual({ args, ...expected });
    return expected.stdout;
  }
  return { cwd, compare, [Symbol.dispose]: () => directory[Symbol.dispose]() };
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
