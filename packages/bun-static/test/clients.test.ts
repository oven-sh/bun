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
