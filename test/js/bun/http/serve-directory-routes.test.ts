import { serve, type Server } from "bun";
import { afterEach, describe, expect, it } from "bun:test";
import { chmodSync, symlinkSync, utimesSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isLinux, isRoot, isWindows, libcPathForDlopen, tempDir, tls } from "harness";
import { join } from "path";

const strace = isLinux ? Bun.which("strace") : null;
const straceEnv = {
  ...bunEnv,
  ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":"),
  LSAN_OPTIONS: "detect_leaks=0",
};
const straceInjectArgs = (traceFile: string) => [
  "-o",
  traceFile,
  "-e",
  "trace=openat2",
  "-e",
  "inject=openat2:error=EPERM:when=1",
];
const canInjectOpenat2Error =
  !!strace &&
  Bun.spawnSync({
    cmd: [strace, ...straceInjectArgs("/dev/null"), bunExe(), "--version"],
    env: straceEnv,
    stdout: "ignore",
    stderr: "ignore",
  }).exitCode === 0;

// `refuse(call, code)` makes the kernel fail the routes' `open` or `fstat` on this thread. The last filter wins.
const refuseSyscalls = /* js */ `
  const { dlopen, ptr } = require("bun:ffi");
  const { errno } = require("node:os").constants;
  const fs = require("node:fs");
  const { prctl } = dlopen(process.env.LIBC, {
    prctl: { args: ["i32", "u64", "u64", "u64", "u64"], returns: "i32" },
  }).symbols;
  function filter(nr, arg, bits, code) {
    const instructions = [
      [0x20, 0, 0, 0], // A = nr
      [0x15, 0, 4, nr], // A != nr: allow
      [0x20, 0, 0, 16 + 8 * arg], // A = low half of args[arg]
      [0x54, 0, 0, bits], // A &= bits
      [0x15, 0, 1, bits], // A != bits: allow
      [0x06, 0, 0, 0x00050000 | errno[code]],
      [0x06, 0, 0, 0x7fff0000],
    ];
    const bytes = new DataView(new ArrayBuffer(instructions.length * 8));
    instructions.forEach(([op, jt, jf, k], i) => {
      bytes.setUint16(i * 8, op, true);
      bytes.setUint8(i * 8 + 2, jt);
      bytes.setUint8(i * 8 + 3, jf);
      bytes.setUint32(i * 8 + 4, k, true);
    });
    const program = new DataView(new ArrayBuffer(16));
    program.setUint16(0, instructions.length, true);
    program.setBigUint64(8, BigInt(ptr(bytes)), true);
    const PR_SET_NO_NEW_PRIVS = 38, PR_SET_SECCOMP = 22, SECCOMP_MODE_FILTER = 2n;
    if (prctl(PR_SET_NO_NEW_PRIVS, 1n, 0n, 0n, 0n) || prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, BigInt(ptr(program)), 0n, 0n))
      process.exit(3);
  }
  function refuse(call, code) {
    const [openat, openat2, fstat] = process.arch === "x64" ? [257, 437, 5] : [56, 437, 80];
    if (call === "fstat") return filter(fstat, 0, 64, code);
    filter(openat2, 0, 0, code);
    filter(openat, 2, fs.constants.O_NONBLOCK, code);
  }
  // The routes get descriptors from 64 on. LeakSanitizer's symbolizer inherits the filter and needs lower ones.
  while (fs.openSync("/dev/null") < 63);
`;
const refuseEnv = { ...bunEnv, LIBC: isLinux ? libcPathForDlopen() : "" };
const canRefuseSyscalls =
  isLinux &&
  Bun.spawnSync({
    cmd: [bunExe(), "-e", refuseSyscalls + `refuse("open", "EIO");`],
    env: refuseEnv,
    stdout: "ignore",
    stderr: "ignore",
  }).exitCode === 0;

describe("Bun.serve() directory routes", () => {
  let server: Server<undefined> | undefined;

  afterEach(() => {
    server?.stop(true);
    server = undefined;
  });

  // fetch() normalizes `..` client-side, so the traversal/adversarial tests
  // send raw request bytes over a socket.
  async function raw(
    path: string,
  ): Promise<{ status: number; headers: Record<string, string>; head: string; body: string }> {
    const { promise, resolve } = Promise.withResolvers<string>();
    let buf = "";
    const sock = await Bun.connect({
      hostname: "127.0.0.1",
      port: server!.port!,
      socket: {
        data(_s, chunk) {
          buf += chunk.toString("latin1");
        },
        close() {
          resolve(buf);
        },
        error() {
          resolve(buf);
        },
      },
    });
    sock.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
    const full = await promise;
    const status = parseInt(full.slice(9, 12), 10);
    const headEnd = full.indexOf("\r\n\r\n");
    const head = full.slice(0, headEnd);
    const headers: Record<string, string> = {};
    for (const line of head.slice(head.indexOf("\r\n") + 2).split("\r\n")) {
      const i = line.indexOf(":");
      if (i > 0) headers[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim();
    }
    const body = full.slice(headEnd + 4);
    return { status, headers, head, body };
  }

  it("serves files from a directory at /*", async () => {
    using dir = tempDir("serve-dir-root", {
      "public/index.html": "<h1>Hello World</h1>",
      "public/style.css": "body { margin: 0; }",
      "public/script.js": "console.log('hello');",
    });

    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });

    const html = await fetch(`${server.url}index.html`);
    expect(html.status).toBe(200);
    expect(html.headers.get("content-type")).toContain("text/html");
    expect(await html.text()).toBe("<h1>Hello World</h1>");

    const css = await fetch(`${server.url}style.css`);
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");
    expect(await css.text()).toBe("body { margin: 0; }");

    const js = await fetch(`${server.url}script.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toContain("javascript");
    expect(await js.text()).toBe("console.log('hello');");
  });

  it("serves nested directories", async () => {
    using dir = tempDir("serve-dir-nested", {
      "public/assets/images/logo.svg": "<svg></svg>",
      "public/assets/styles/main.css": "body { color: red; }",
      "public/js/app.js": "const x = 1;",
    });

    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });

    expect(await (await fetch(`${server.url}assets/images/logo.svg`)).text()).toBe("<svg></svg>");
    expect(await (await fetch(`${server.url}assets/styles/main.css`)).text()).toBe("body { color: red; }");
    expect(await (await fetch(`${server.url}js/app.js`)).text()).toBe("const x = 1;");
  });

  it("serves from a custom prefix", async () => {
    using dir = tempDir("serve-dir-prefix", {
      "assets/file.txt": "Hello from assets",
      "assets/sub/deep.txt": "deep",
    });

    server = serve({
      port: 0,
      routes: { "/static/*": { dir: join(String(dir), "assets") } },
      fetch: () => new Response("fallback", { status: 404 }),
    });

    const res = await fetch(`${server.url}static/file.txt`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("Hello from assets");

    const deep = await fetch(`${server.url}static/sub/deep.txt`);
    expect(deep.status).toBe(200);
    expect(await deep.text()).toBe("deep");
  });

  it("serves index.html for directory requests", async () => {
    using dir = tempDir("serve-dir-index", {
      "public/index.html": "<h1>root</h1>",
      "public/sub/index.html": "<h1>sub</h1>",
    });

    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });

    const root = await fetch(`${server.url}`);
    expect(root.status).toBe(200);
    expect(root.headers.get("content-type")).toContain("text/html");
    expect(await root.text()).toBe("<h1>root</h1>");

    const sub = await fetch(`${server.url}sub/`);
    expect(sub.status).toBe(200);
    expect(await sub.text()).toBe("<h1>sub</h1>");

    // Without a trailing slash the server 301-redirects to the slash form so
    // the followed request re-enters routing.
    const noSlash = await fetch(`${server.url}sub`, { redirect: "manual" });
    expect(noSlash.status).toBe(301);
    expect(noSlash.headers.get("location")).toBe("/sub/");

    const withQuery = await fetch(`${server.url}sub?v=1`, { redirect: "manual" });
    expect(withQuery.status).toBe(301);
    expect(withQuery.headers.get("location")).toBe("/sub/?v=1");

    const followed = await fetch(`${server.url}sub`);
    expect(followed.status).toBe(200);
    expect(await followed.text()).toBe("<h1>sub</h1>");

    // A trailing slash on a regular file is a miss (nginx/send behavior).
    const fileSlash = await fetch(`${server.url}index.html/`, { redirect: "manual" });
    expect(fileSlash.status).toBe(404);
  });

  // Root opens a directory whatever its mode, and Windows has no such mode.
  it.skipIf(isWindows || isRoot)("serves index.html without opening its directory", async () => {
    using dir = tempDir("serve-dir-index-unlisted", { "public/sub/index.html": "<h1>sub</h1>" });
    const sub = join(String(dir), "public", "sub");
    server = serve({ port: 0, routes: { "/*": { dir: join(String(dir), "public") } } });

    chmodSync(sub, 0o111);
    try {
      const res = await fetch(`${server.url}sub/`);
      expect([res.status, await res.text()]).toEqual([200, "<h1>sub</h1>"]);
    } finally {
      chmodSync(sub, 0o755);
    }
  });

  it("sets Content-Type case-insensitively by extension", async () => {
    using dir = tempDir("serve-dir-mime-case", {
      "public/photo.JPG": Buffer.alloc(8, 0).toString("binary"),
      "public/style.CSS": "body{}",
      "public/app.MJS": "export{}",
    });
    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });

    const jpg = await fetch(`${server.url}photo.JPG`);
    expect(jpg.status).toBe(200);
    expect(jpg.headers.get("content-type")).toContain("image/jpeg");

    const css = await fetch(`${server.url}style.CSS`);
    expect(css.headers.get("content-type")).toContain("text/css");

    const mjs = await fetch(`${server.url}app.MJS`);
    expect(mjs.headers.get("content-type")).toContain("javascript");
  });

  describe.each(["/static/*", "/*"] as const)("mounted at %s", prefix => {
    const base = prefix === "/*" ? "" : "static/";
    it("returns 404 for missing files", async () => {
      using dir = tempDir("serve-dir-404", {
        "public/exists.txt": "yes",
      });

      server = serve({
        port: 0,
        routes: { [prefix]: { dir: join(String(dir), "public") } },
        fetch: () => new Response("fallback", { status: 200 }),
      });

      const hit = await fetch(`${server.url}${base}exists.txt`);
      expect(hit.status).toBe(200);
      expect(await hit.text()).toBe("yes");

      // A miss returns a plain 404 from the directory route itself; the
      // fetch handler is not consulted for paths under the mounted prefix.
      const miss = await fetch(`${server.url}${base}nope.txt`);
      expect(miss.status).toBe(404);
      expect(await miss.text()).toBe("");
    });
  });

  it("no name that a client can send reaches error()", async () => {
    using dir = tempDir("serve-dir-odd-names", { "a.txt": "a" });
    const errors: string[] = [];
    server = serve({ port: 0, routes: { "/*": { dir: String(dir) } }, error: e => void errors.push(e.message) });

    const names = [
      ...["a.txt/b", "a.txt.", "a.txt%20", "a.txt/..namedfork/rsrc", "%FF", "%ED%A0%80", "%01", "%3C", "%7C", "*"],
      ...["CON", "nul", "COM1", "LPT1", "CONIN$", "$MFT", "$Extend/x", Buffer.alloc(1000, "a").toString()],
    ];
    const answers = await Promise.all(names.flatMap(name => [raw(`/${name}`), raw(`/${name}/`)]));
    expect(errors).toEqual([]);
    // Windows and macOS take some of these for other names of `a.txt`.
    expect(answers.map(it => it.status).filter(status => status !== 404 && (isLinux || status !== 200))).toEqual([]);
  });

  describe.concurrent("when the system fails to open a file", () => {
    const files = { "public/index.html": "", "public/a.txt": "", "public/sub/index.html": "" };
    const options = /* js */ `{
      port: 0,
      hostname: "127.0.0.1",
      routes: { "/static/*": { dir: "public" }, "/file": Bun.file("public/a.txt") },
      fetch: () => new Response("fallback"),
    }`;
    async function run(cmd: string[], env: Record<string, string | undefined>) {
      using dir = tempDir("serve-dir-open-fails", files);
      await using proc = Bun.spawn({ cmd, env, cwd: String(dir), stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { answers: stdout && JSON.parse(stdout), stderr, exitCode };
    }

    // Windows has no limit on handles that a test can reach.
    it.skipIf(isWindows)("logs the error and answers 500 when no descriptor is left", async () => {
      const script = /* js */ `
        const { closeSync, openSync } = require("node:fs");
        using server = Bun.serve(${options});
        const ask = path => fetch(server.url + path).then(async res => res.status + " " + (await res.text()));
        // Opens the connection that the next requests use.
        await ask("");
        const held = [];
        const answers = [];
        for (const path of ["static/a.txt", "file"]) {
          try {
            for (;;) held.push(openSync("/dev/null"));
          } catch {}
          answers.push(await ask(path));
        }
        held.forEach(closeSync);
        answers.push(await ask("static/a.txt"), await ask("file"));
        console.log(JSON.stringify(answers));
      `;
      const cmd = ["/bin/sh", "-c", 'ulimit -n 256 && exec "$0" -e "$1"', bunExe(), script];
      const { answers, stderr, exitCode } = await run(cmd, bunEnv);
      expect(answers, stderr).toEqual([...Array(2).fill("500 Something went wrong!"), "200 ", "200 "]);
      expect(stderr.split("\n").filter(line => line.startsWith("EMFILE"))).toEqual([
        "EMFILE: too many open files, open 'public/a.txt'",
        "EMFILE: too many open files, open 'public/a.txt'",
      ]);
      expect(exitCode).toBe(1);
    });

    it.skipIf(!canRefuseSyscalls).each(["open", "fstat"])("calls error() for a system error in %s", async call => {
      const failures = ["EMFILE", "ENFILE", "ENOMEM", "EIO", "ESTALE", "ENOTCONN", "ETIMEDOUT"];
      const misses = ["ENOENT", "EACCES", "ENXIO", "EBUSY", "EPERM"];
      // After `EPERM`, the directory route does without `openat2`.
      const codes = [...failures, ...misses, ...failures];
      const script = /* js */ `
        ${refuseSyscalls}
        using server = Bun.serve({ ...${options}, error: error => new Response(error.code, { status: 503 }) });
        const ask = path => fetch(server.url + path).then(async res => res.status + " " + (await res.text()));
        const answers = [];
        for (const code of ${JSON.stringify(codes)}) {
          refuse(${JSON.stringify(call)}, code);
          answers.push([code, await ask("static/a.txt"), await ask("file")]);
        }
        console.log(JSON.stringify(answers));
      `;
      const { answers, stderr, exitCode } = await run([bunExe(), "-e", script], refuseEnv);
      expect(answers, stderr).toEqual(
        codes.map(code =>
          misses.includes(code) ? [code, "404 ", "200 fallback"] : [code, "503 " + code, "503 " + code],
        ),
      );
      expect(exitCode).toBe(0);
    });

    it.skipIf(!canRefuseSyscalls).each([
      ["http", "open", undefined],
      ["https", "fstat", "http1.1"],
      ["https", "open", "http2"],
      ["https", "fstat", "http3"],
    ])("sends what error() returns over %s after %s, protocol: %p", async (scheme, call, protocol) => {
      const script = /* js */ `
        ${refuseSyscalls}
        using server = Bun.serve({
          ...${options},
          ...${JSON.stringify(scheme === "https" ? { tls, http2: true, http3: true } : {})},
          async error(error) {
            const seen = error.message + ", pending: " + this.pendingRequests;
            await new Promise(setImmediate);
            return new Response("body", { status: 503, headers: { seen } });
          },
        });
        refuse(${JSON.stringify(call)}, "EIO");
        const answers = [];
        for (const path of ["static/", "static/sub/", "static/a.txt", "file"]) {
          for (const [method, body] of [["GET"], ["HEAD"], ["POST", "unread"]]) {
            const init = { method, body, protocol: ${JSON.stringify(protocol)}, tls: { rejectUnauthorized: false } };
            const res = await fetch(server.url + path, init);
            answers.push([res.status, res.headers.get("seen"), await res.text()]);
          }
        }
        console.log(JSON.stringify(answers));
      `;
      const { answers, stderr, exitCode } = await run([bunExe(), "-e", script], refuseEnv);
      expect(answers, stderr).toEqual(
        ["public/index.html", "public/sub/index.html", "public/a.txt", "public/a.txt"].flatMap(path =>
          ["body", "", "body"].map(body => [503, `EIO: i/o error, ${call} '${path}', pending: 1`, body]),
        ),
      );
      expect(exitCode).toBe(0);
    });

    it.skipIf(!canRefuseSyscalls).each([false, true])("encodes the name, development: %p", async development => {
      const script = /* js */ `
        ${refuseSyscalls}
        using server = Bun.serve({ ...${options}, development: ${development} });
        refuse("open", "EIO");
        const res = await fetch(server.url + "static/%3Cb%3E/%1B%22'%C3%A9@2x.png");
        console.log(JSON.stringify([res.status, res.headers.get("content-type")]));
      `;
      const { answers, stderr, exitCode } = await run([bunExe(), "-e", script], refuseEnv);
      expect(answers, stderr).toEqual([500, development ? "text/html;charset=utf-8" : "text/plain"]);
      expect(stderr).toContain(`EIO: i/o error, open 'public/%3Cb%3E/%1B%22%27%C3%A9@2x.png'`);
      expect(exitCode).toBe(1);
    });

    it.skipIf(!canRefuseSyscalls)("runs error() to its end in the server's module graph", async () => {
      const script = /* js */ `
        ${refuseSyscalls}
        using graph = new Bun.ModuleGraph();
        const opened = Promise.withResolvers();
        const seen = [];
        const server = graph.run(Bun.serve, {
          ...${options},
          fetch: (req, server) => void server.upgrade(req),
          websocket: { open: opened.resolve, message() {}, close: () => void seen.push("close") },
          error() {
            queueMicrotask(() => seen.push("microtask"));
            socket.close();
            seen.push("error");
            return new Response((async function* () { yield String(Bun.ModuleGraph.current === graph); })());
          },
        });
        new WebSocket(server.url);
        const socket = await opened.promise;
        refuse("open", "EIO");
        const inGraph = await (await fetch(server.url + "static/a.txt")).text();
        console.log(JSON.stringify({ seen, inGraph }));
      `;
      expect(await run([bunExe(), "-e", script], refuseEnv)).toEqual({
        answers: { seen: ["close", "error", "microtask"], inGraph: "true" },
        stderr: "",
        exitCode: 0,
      });
    });

    it.skipIf(!canRefuseSyscalls)("answers 503 in a worker that is exiting", async () => {
      const worker = /* js */ `
        ${refuseSyscalls}
        const exit = () => (refuse("open", "EIO"), process.exit());
        postMessage(Bun.serve({ ...${options}, fetch: exit }).port);
      `;
      const script = /* js */ `
        const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}])));
        const { data: port } = await new Promise(resolve => (worker.onmessage = resolve));
        const socket = require("node:net").connect(port, "127.0.0.1");
        socket.write("GET /exit HTTP/1.1\\r\\nHost: a\\r\\n\\r\\nGET /static/a.txt HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n");
        console.log((await Array.fromAsync(socket)).join("").split("HTTP/1.1 ").at(-1).slice(0, 3));
      `;
      expect(await run([bunExe(), "-e", script], refuseEnv)).toEqual({ answers: 503, stderr: "", exitCode: 0 });
    });
  });

  it("supports HEAD", async () => {
    using dir = tempDir("serve-dir-head", {
      "public/large.txt": Buffer.alloc(10000, "x").toString(),
    });

    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });

    const res = await fetch(`${server.url}large.txt`, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe("10000");
    expect(await res.text()).toBe("");
  });

  it("sends Last-Modified and a weak ETag", async () => {
    using dir = tempDir("serve-dir-lm", {
      "public/data.json": '{"key":"value"}',
    });

    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });

    const res = await fetch(`${server.url}data.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get("last-modified")).toBeTruthy();
    const etag = res.headers.get("etag");
    expect(etag).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]+"$/);
    expect(res.headers.get("accept-ranges")).toBe("bytes");
  });

  it("honors If-None-Match with 304", async () => {
    using dir = tempDir("serve-dir-inm", {
      "public/data.json": '{"key":"value"}',
    });

    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });

    const first = await fetch(`${server.url}data.json`);
    const etag = first.headers.get("etag")!;
    expect(etag).toBeTruthy();

    const second = await fetch(`${server.url}data.json`, {
      headers: { "if-none-match": etag },
    });
    expect(second.status).toBe(304);
    expect(await second.text()).toBe("");
  });

  it("honors If-Modified-Since with 304", async () => {
    using dir = tempDir("serve-dir-ims", {
      "public/data.json": '{"key":"value"}',
    });

    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });

    const first = await fetch(`${server.url}data.json`);
    const lm = first.headers.get("last-modified")!;
    expect(lm).toBeTruthy();

    const second = await fetch(`${server.url}data.json`, {
      headers: { "if-modified-since": lm },
    });
    expect(second.status).toBe(304);

    const stale = await fetch(`${server.url}data.json`, {
      headers: { "if-modified-since": "Sat, 01 Jan 2000 00:00:00 GMT" },
    });
    expect(stale.status).toBe(200);
    expect(await stale.text()).toBe('{"key":"value"}');
  });

  it("handles Range requests", async () => {
    using dir = tempDir("serve-dir-range", {
      "public/data.bin": "0123456789",
    });

    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });

    const res = await fetch(`${server.url}data.bin`, {
      headers: { range: "bytes=2-5" },
    });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(await res.text()).toBe("2345");

    const unsat = await fetch(`${server.url}data.bin`, {
      headers: { range: "bytes=100-200" },
    });
    expect(unsat.status).toBe(416);
    expect(unsat.headers.get("content-range")).toBe("bytes */10");
  });

  // RFC 9110 §13.1.5: only an If-Range validator that matches may get a 206.
  // The ETag of a directory route is weak, and a weak tag never matches
  // If-Range, so the date is the one validator a client can resume with.
  it("honors If-Range", async () => {
    using dir = tempDir("serve-dir-if-range", {
      "public/data.bin": "0123456789",
    });
    const file = join(String(dir), "public", "data.bin");
    utimesSync(file, new Date("2020-01-02T03:04:05Z"), new Date("2020-01-02T03:04:05Z"));

    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });
    const url = `${server.url}data.bin`;

    async function get(headers: Record<string, string>, method = "GET") {
      const res = await fetch(url, { method, headers });
      return { status: res.status, contentRange: res.headers.get("content-range"), body: await res.text() };
    }
    const partial = { status: 206, contentRange: "bytes 2-5/10", body: "2345" };
    const full = { status: 200, contentRange: null, body: "0123456789" };

    const first = await fetch(url);
    const lastModified = first.headers.get("last-modified")!;
    const etag = first.headers.get("etag")!;
    expect(lastModified).toBe("Thu, 02 Jan 2020 03:04:05 GMT");
    expect(etag).toStartWith('W/"');
    await first.text();

    const range = "bytes=2-5";
    expect(await get({ range, "if-range": lastModified })).toEqual(partial);
    expect(await get({ range, "if-range": "Thu, 02 Jan 2020 03:04:06 GMT" })).toEqual(full);
    expect(await get({ range, "if-range": "Thu, 02 Jan 2020 03:04:04 GMT" })).toEqual(full);
    expect(await get({ range, "if-range": etag })).toEqual(full);
    expect(await get({ range, "if-range": etag.slice(2) })).toEqual(full);
    expect(await get({ range, "if-range": '"does-not-match"' })).toEqual(full);
    expect(await get({ range: "bytes=100-200", "if-range": '"does-not-match"' })).toEqual(full);
    expect(await get({ range, "if-range": lastModified }, "HEAD")).toEqual({ ...partial, body: "" });
    expect(await get({ range, "if-range": etag }, "HEAD")).toEqual({ ...full, body: "" });

    // The file changes on disk. A client that resumes with the old validator
    // gets the new file in full, not its tail.
    writeFileSync(file, "abcdefghij");
    utimesSync(file, new Date("2021-06-07T08:09:10Z"), new Date("2021-06-07T08:09:10Z"));
    expect(await get({ range, "if-range": lastModified })).toEqual({ ...full, body: "abcdefghij" });
    expect(await get({ range, "if-range": "Mon, 07 Jun 2021 08:09:10 GMT" })).toEqual({ ...partial, body: "cdef" });
  });

  it("rejects path traversal", async () => {
    using dir = tempDir("serve-dir-traversal", {
      "secret.txt": "SECRET",
      "public/ok.txt": "ok",
    });

    server = serve({
      port: 0,
      routes: { "/static/*": { dir: join(String(dir), "public") } },
      fetch: () => new Response("fallback", { status: 404 }),
    });

    expect(await (await fetch(`${server.url}static/ok.txt`)).text()).toBe("ok");

    for (const p of [
      "/static/../secret.txt",
      "/static/..%2Fsecret.txt",
      "/static/%2e%2e/secret.txt",
      "/static/%2e%2e%2fsecret.txt",
      "/static/ok.txt/../../secret.txt",
      "/static/a%00.txt",
      "/static/a%5Cb.txt",
      "/static/c:/windows/win.ini",
      "/static/c%3A/windows/win.ini",
      "/static/ok.txt::$DATA",
    ]) {
      const { status, body } = await raw(p);
      expect(body).not.toContain("SECRET");
      expect([404, 400]).toContain(status);
    }

    // Double-encoded `..` should decode once to `%2e%2e` and miss on disk.
    const dbl = await raw("/static/%252e%252e/secret.txt");
    expect(dbl.body).not.toContain("SECRET");
  });

  describe.skipIf(isWindows).each([
    ["by default", {}],
    ["when the kernel is not asked", { BUN_FEATURE_FLAG_DISABLE_RESOLVE_BENEATH: "1" }],
  ] as const)("symlinks %s", (_, env) => {
    it.concurrent("only lead to what is inside the root", async () => {
      using dir = tempDir("serve-dir-symlink", {
        "secret.txt": "SECRET",
        "public-other/secret.txt": "SECRET",
        "public/index.html": "root index",
        "public/inside.txt": "inside",
        "public/sub/index.html": "index",
      });
      const root = join(String(dir), "public");
      const links = {
        "alias": "inside.txt",
        "alias-dir": "sub",
        "alias-up": "sub/../inside.txt",
        "alias-abs": join(root, "inside.txt"),
        "alias-back": "../public/inside.txt",
        "alias-root": "../public",
        "alias-slash": "/sub/../../inside.txt",
        "sub/alias-slash": "/inside.txt",
        "escape-rel": "../secret.txt",
        "escape-abs": join(String(dir), "secret.txt"),
        "escape-down": "sub/../../secret.txt",
        "escape-dir": "..",
        "escape-sibling": "../public-other/secret.txt",
        "escape-sibling-abs": root + "-other/secret.txt",
        "loop": "loop",
      };
      for (const [name, target] of Object.entries(links)) symlinkSync(target, join(root, name));

      const script = `
        const server = Bun.serve({ port: 0, routes: { "/static/*": { dir: ${JSON.stringify(root)} } } });
        const out = {};
        for (const path of JSON.parse(process.argv.at(-1))) {
          const res = await fetch(server.url + "static/" + path);
          out[path] = res.status + " " + (await res.text());
        }
        server.stop(true);
        console.log(JSON.stringify(out));
      `;
      const inside = { "alias": "200 inside", "alias-dir/": "200 index", "alias-up": "200 inside" };
      // The root is `/` and its own parent.
      const rootIsSlash = {
        "alias-slash": "200 inside",
        "sub/alias-slash": "200 inside",
        "escape-dir/": "200 root index",
        "alias-abs": "404 ",
        "alias-back": "404 ",
        "alias-root/": "404 ",
      };
      const outside = Object.fromEntries(
        [
          "escape-rel",
          "escape-abs",
          "escape-down",
          "escape-dir/secret.txt",
          "escape-sibling",
          "escape-sibling-abs",
          "loop",
        ].map(path => [path, "404 "]),
      );
      const expected = { ...inside, ...rootIsSlash, ...outside };
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script, JSON.stringify(Object.keys(expected))],
        env: { ...bunEnv, ...env },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout && JSON.parse(stdout), stderr).toEqual(expected);
      expect(exitCode).toBe(0);
    });
  });

  it.skipIf(!canInjectOpenat2Error)("keeps clamping symlinks to the root after an open error on one path", async () => {
    using dir = tempDir("serve-dir-open-error", {
      "secret.txt": "SECRET",
      "public/ok.txt": "ok",
    });
    const root = String(dir);
    symlinkSync("../secret.txt", join(root, "public", "escape-rel"));
    symlinkSync(join(root, "secret.txt"), join(root, "public", "escape-abs"));

    const script = `
        const server = Bun.serve({
          port: 0,
          routes: { "/static/*": { dir: ${JSON.stringify(join(root, "public"))} } },
        });
        const out = [];
        for (const p of ["escape-rel", "escape-abs", "ok.txt"]) {
          const res = await fetch(server.url + "static/" + p);
          out.push([res.status, await res.text()]);
        }
        server.stop(true);
        console.log(JSON.stringify(out));
      `;
    const traceFile = join(root, "strace.log");
    await using proc = Bun.spawn({
      cmd: [strace!, ...straceInjectArgs(traceFile), bunExe(), "-e", script],
      env: straceEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const trace = await Bun.file(traceFile).text();
    expect(trace, stderr).toMatch(/openat2\(.*"escape-rel".*= -1 EPERM .*\(INJECTED\)/);
    expect(stdout.trim(), stderr).toBe(`[[404,""],[404,""],[200,"ok"]]`);
    expect(exitCode).toBe(0);
  });

  it.skipIf(!isLinux)("keeps clamping symlinks to the root when only Android's variables are set", async () => {
    using dir = tempDir("serve-dir-android-env", {
      "secret.txt": "SECRET",
      "public/ok.txt": "ok",
    });
    const root = String(dir);
    symlinkSync("../secret.txt", join(root, "public", "escape-rel"));
    symlinkSync(join(root, "secret.txt"), join(root, "public", "escape-abs"));

    const script = `
        const server = Bun.serve({
          port: 0,
          routes: { "/static/*": { dir: ${JSON.stringify(join(root, "public"))} } },
        });
        const out = [];
        for (const p of ["escape-rel", "escape-abs", "ok.txt"]) {
          const res = await fetch(server.url + "static/" + p);
          out.push([res.status, await res.text()]);
        }
        server.stop(true);
        console.log(JSON.stringify(out));
      `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, ANDROID_ROOT: join(root, "system"), ANDROID_DATA: join(root, "data") },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim(), stderr).toBe(`[[404,""],[404,""],[200,"ok"]]`);
    expect(exitCode).toBe(0);
  });

  it("serves dotfiles and files inside dot-directories", async () => {
    using dir = tempDir("serve-dir-dotfiles", {
      "public/.env": "KEY=value",
      "public/.git/config": "[core]",
    });

    server = serve({
      port: 0,
      routes: { "/static/*": { dir: join(String(dir), "public") } },
      fetch: () => new Response("fallback", { status: 404 }),
    });

    const env = await fetch(`${server.url}static/.env`);
    expect({ status: env.status, body: await env.text() }).toEqual({ status: 200, body: "KEY=value" });

    const config = await fetch(`${server.url}static/.git/config`);
    expect({ status: config.status, body: await config.text() }).toEqual({ status: 200, body: "[core]" });
  });

  it("percent-decodes file names", async () => {
    using dir = tempDir("serve-dir-pct", {
      "public/hello world.txt": "hi",
    });

    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });

    const res = await fetch(`${server.url}hello%20world.txt`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("hi");
  });

  it("ignores the query string", async () => {
    using dir = tempDir("serve-dir-query", {
      "public/app.js": "ok",
      "public/index.html": "root",
    });

    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });

    const res = await fetch(`${server.url}app.js?v=abc123`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");

    const root = await fetch(`${server.url}?foo=bar`);
    expect(root.status).toBe(200);
    expect(await root.text()).toBe("root");
  });

  it("supports multiple directory routes", async () => {
    using dir = tempDir("serve-dir-multi", {
      "a/one.txt": "one",
      "b/two.txt": "two",
    });

    server = serve({
      port: 0,
      routes: {
        "/a/*": { dir: join(String(dir), "a") },
        "/b/*": { dir: join(String(dir), "b") },
      },
    });

    expect(await (await fetch(`${server.url}a/one.txt`)).text()).toBe("one");
    expect(await (await fetch(`${server.url}b/two.txt`)).text()).toBe("two");
  });

  it("rejects non-wildcard paths", () => {
    using dir = tempDir("serve-dir-nowild", { "public/x.txt": "x" });
    expect(() =>
      serve({
        port: 0,
        routes: { "/static": { dir: join(String(dir), "public") } },
      }),
    ).toThrow(/ends in `\/\*`/);
  });

  it("rejects :parameters in the route path", () => {
    using dir = tempDir("serve-dir-param", { "public/x.txt": "x" });
    expect(() =>
      serve({
        port: 0,
        routes: { "/users/:id/files/*": { dir: join(String(dir), "public") } },
      }),
    ).toThrow(/do not support :parameters/);
  });

  it("rejects empty segments in the route path", () => {
    using dir = tempDir("serve-dir-empty-seg", { "public/x.txt": "x" });
    for (const key of ["//*", "//assets/*", "/a//*"]) {
      expect(() =>
        serve({
          port: 0,
          routes: { [key]: { dir: join(String(dir), "public") } },
        }),
      ).toThrow(/empty segments/);
    }
  });

  it("throws if the directory does not exist", () => {
    using dir = tempDir("serve-dir-enoent", {});
    expect(() =>
      serve({
        port: 0,
        routes: { "/static/*": { dir: join(String(dir), "does-not-exist") } },
      }),
    ).toThrow(expect.objectContaining({ code: "ENOENT" }));
  });

  it("does not take an empty dir for the working directory", () => {
    expect(() => {
      server = serve({ port: 0, routes: { "/static/*": { dir: "" } } });
    }).toThrow(expect.objectContaining({ code: "ENOENT" }));
  });

  it("serves correctly with more unique paths than stat-cache slots", async () => {
    const N = 300; // > STAT_CACHE_SLOTS (256)
    const files: Record<string, string> = {};
    for (let i = 0; i < N; i++) files[`public/f${i}.txt`] = `v${i}`;
    using dir = tempDir("serve-dir-exhaust", files);

    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });

    // Walk the full set twice so every slot is guaranteed to have been
    // evicted and reused between the two visits to any given path.
    for (let pass = 0; pass < 2; pass++) {
      const batch = 32;
      for (let base = 0; base < N; base += batch) {
        const chunk = Array.from({ length: Math.min(batch, N - base) }, (_, j) => base + j);
        const bodies = await Promise.all(chunk.map(i => fetch(`${server!.url}f${i}.txt`).then(r => r.text())));
        expect(bodies).toEqual(chunk.map(i => `v${i}`));
      }
    }

    // After eviction churn, conditionals on a hot path still work.
    const first = await fetch(`${server.url}f0.txt`);
    const lm = first.headers.get("last-modified")!;
    const etag = first.headers.get("etag")!;
    expect((await fetch(`${server.url}f0.txt`, { headers: { "if-modified-since": lm } })).status).toBe(304);
    expect((await fetch(`${server.url}f0.txt`, { headers: { "if-none-match": etag } })).status).toBe(304);
  });

  describe.each([true, false])("statCache: %p", statCache => {
    it("serves and honors conditionals", async () => {
      using dir = tempDir(`serve-dir-cache-${statCache}`, {
        "public/a.txt": "a",
      });
      server = serve({
        port: 0,
        routes: { "/*": { dir: join(String(dir), "public"), statCache } },
      });

      const res = await fetch(`${server.url}a.txt`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("a");
      const lm = res.headers.get("last-modified")!;
      expect(lm).toBeTruthy();
      expect(res.headers.get("etag")).toMatch(/^W\/"/);

      const cond = await fetch(`${server.url}a.txt`, { headers: { "if-modified-since": lm } });
      expect(cond.status).toBe(304);
    });
  });

  it("handles a concurrent burst on one file", async () => {
    using dir = tempDir("serve-dir-burst", {
      "public/hot.txt": "hot",
    });
    server = serve({
      port: 0,
      routes: { "/*": { dir: join(String(dir), "public") } },
    });

    const results = await Promise.all(
      Array.from({ length: 128 }, () => fetch(`${server!.url}hot.txt`).then(r => r.text())),
    );
    expect(results.every(r => r === "hot")).toBe(true);
  });

  it("cannot bypass a more-specific overlapping route via path manipulation", async () => {
    using dir = tempDir("serve-dir-bypass", {
      "public/admin/secret.txt": "SECRET",
      "public/admin/index.html": "SECRET-INDEX",
      "public/secret.pdf": "SECRET-PDF",
      "public/ok.txt": "ok",
    });

    server = serve({
      port: 0,
      routes: {
        "/static/admin/*": () => new Response("auth", { status: 401 }),
        "/static/secret.pdf": () => new Response("auth", { status: 401 }),
        "/static/*": { dir: join(String(dir), "public") },
      },
    });

    // Canonical path hits the inner route.
    expect((await fetch(`${server.url}static/admin/secret.txt`)).status).toBe(401);
    expect((await fetch(`${server.url}static/admin/`)).status).toBe(401);
    expect((await fetch(`${server.url}static/secret.pdf`)).status).toBe(401);

    // Non-canonical forms that uWS routes to the outer wildcard must not
    // reach public/admin/ via the directory route.
    for (const p of [
      "/static//admin/secret.txt",
      "/static/./admin/secret.txt",
      "/static/x/../admin/secret.txt",
      "/static/admin%2Fsecret.txt",
      // `%XX` encoding a character that can appear literally in a path
      // segment: uWS sees `%61dmin` != `admin` and routes to `/static/*`.
      "/static/%61dmin/secret.txt",
      "/static/admi%6E/secret.txt",
      "/static/ad%4Din/secret.txt",
      "/static/%61dmin/",
    ]) {
      const r = await raw(p);
      expect(r.body).not.toContain("SECRET");
      expect([401, 404]).toContain(r.status);
    }

    // A directory hit without a trailing slash 301-redirects to the slash
    // form, which re-enters routing and matches `/static/admin/*`. It must
    // not serve `admin/index.html` directly.
    const noSlash = await raw("/static/admin");
    expect(noSlash.body).not.toContain("SECRET");
    expect(noSlash.status).toBe(301);
    expect(noSlash.headers.location).toBe("/static/admin/");
    // Exactly one Content-Length header (strict intermediaries reject duplicates).
    expect(noSlash.head.toLowerCase().match(/^content-length:/gm)?.length).toBe(1);
    expect((await fetch(`${server.url}static/admin`)).status).toBe(401);

    // A trailing slash on a regular file routes past the exact `/static/secret.pdf`
    // handler in uWS; the directory route must not strip the slash and serve it.
    const fileSlash = await raw("/static/secret.pdf/");
    expect(fileSlash.body).not.toContain("SECRET");
    expect(fileSlash.status).toBe(404);

    // Canonical paths under the outer route still work.
    expect(await (await fetch(`${server.url}static/ok.txt`)).text()).toBe("ok");
  });

  it("yields to more-specific overlapping routes", async () => {
    using dir = tempDir("serve-dir-precedence", {
      "public/file.txt": "from-dir",
      "public/api": "from-dir",
      "public/sub/x.txt": "parent",
      "public/other.txt": "from-dir",
      "inner/x.txt": "inner",
    });

    server = serve({
      port: 0,
      routes: {
        "/static/file.txt": new Response("exact", { status: 200 }),
        "/static/api": () => new Response("handler"),
        "/static/sub/*": { dir: join(String(dir), "inner") },
        "/static/*": { dir: join(String(dir), "public") },
      },
    });

    // Exact static route beats the wildcard directory.
    expect(await (await fetch(`${server.url}static/file.txt`)).text()).toBe("exact");
    // Handler route beats the directory.
    expect(await (await fetch(`${server.url}static/api`)).text()).toBe("handler");
    // More specific wildcard prefix beats the broader one.
    expect(await (await fetch(`${server.url}static/sub/x.txt`)).text()).toBe("inner");
    // Paths only the broad wildcard matches still reach it.
    expect(await (await fetch(`${server.url}static/other.txt`)).text()).toBe("from-dir");
  });

  it.skipIf(!isLinux)("is case-sensitive on a case-sensitive filesystem", async () => {
    using dir = tempDir("serve-dir-case", {
      "public/File.txt": "upper",
    });
    server = serve({
      port: 0,
      routes: { "/static/*": { dir: join(String(dir), "public") } },
      fetch: () => new Response("miss", { status: 404 }),
    });

    expect(await (await fetch(`${server.url}static/File.txt`)).text()).toBe("upper");
    expect((await fetch(`${server.url}static/file.txt`)).status).toBe(404);
    expect((await fetch(`${server.url}static/FILE.TXT`)).status).toBe(404);
  });

  it("rejects adversarial inputs", async () => {
    using dir = tempDir("serve-dir-adversarial", {
      "secret.txt": "SECRET",
      "public/ok.txt": "ok",
      "public/a/b/c/d/e/f/g/h/target.txt": "deep",
      "public/\u00e9.txt": "utf8",
    });

    server = serve({
      port: 0,
      routes: { "/static/*": { dir: join(String(dir), "public") } },
      fetch: () => new Response("fallback", { status: 404 }),
    });

    // `..`, `.`, empty segments, and encoded `/` are rejected outright so the
    // served path matches what uWS routed on (route-precedence parity).
    for (const p of [
      "/static/a/b/c/d/e/f/g/h/../../../../../../../../a/b/c/d/e/f/g/h/target.txt",
      "/static/a/b/c/d/e/f/g/h/../../../../../../../../../secret.txt",
      "/static////////ok.txt",
      "/static/./ok.txt",
      "/static/a/../ok.txt",
      "/static/a%2Fb%2Fok.txt",
    ]) {
      const r = await raw(p);
      expect(r.body).not.toContain("SECRET");
      expect(r.status).toBe(404);
    }

    // Absolute-form request-target (RFC 9112 §3.2.2).
    const abs = await raw("http://x/static/ok.txt");
    expect(abs.status).toBe(200);
    expect(abs.body).toContain("ok");

    // Percent-encoded UTF-8 filename.
    const utf8 = await fetch(`${server.url}static/%C3%A9.txt`);
    expect(utf8.status).toBe(200);
    expect(await utf8.text()).toBe("utf8");

    // Paths at and around PATH_MAX (1024 on macOS, 4096 on Linux) must not
    // crash the server; they yield or 404.
    for (const len of [1023, 1024, 1025, 4095, 4096, 4097, 8000]) {
      const r = await raw("/static/" + Buffer.alloc(len, "a").toString());
      expect([404, 400, 414]).toContain(r.status);
    }
    // Server still responds after the boundary probes.
    expect((await fetch(`${server.url}static/ok.txt`)).status).toBe(200);

    // Oversized Range start must not overflow.
    const hugeRange = await fetch(`${server.url}static/ok.txt`, {
      headers: { range: "bytes=999999999999999999999999-" },
    });
    expect([200, 416]).toContain(hugeRange.status);
  });

  it("survives server.reload()", async () => {
    using dir = tempDir("serve-dir-reload", { "public/x.txt": "x" });
    server = serve({
      port: 0,
      routes: { "/static/*": { dir: join(String(dir), "public") } },
    });
    expect(await (await fetch(`${server.url}static/x.txt`)).text()).toBe("x");
    server.reload({
      routes: { "/static/*": { dir: join(String(dir), "public") } },
    });
    expect(await (await fetch(`${server.url}static/x.txt`)).text()).toBe("x");
  });
});
