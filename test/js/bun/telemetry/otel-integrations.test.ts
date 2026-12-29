import { Database } from "bun:sqlite";
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir, tls as tlsCert } from "harness";
import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import tls from "node:tls";

const spans: any[] = [];
restore();
// Tests below reconfigure; always start from the permissive config and an empty buffer.
beforeEach(async () => {
  restore();
  await collect();
});
// The pipeline is process-global; leave nothing behind for later files.
afterAll(() => Bun.otel.shutdown());
const tracer = Bun.otel.tracer("test");

async function collect(scope?: string): Promise<any[]> {
  await Bun.sleep(0);
  await Bun.otel.forceFlush();
  const out = spans.splice(0, spans.length).sort((a, b) => a.startTime - b.startTime);
  return scope ? out.filter(s => s.scope.name === scope) : out;
}

describe("bun:sqlite", () => {
  test("one CLIENT span per statement with db semconv", async () => {
    using dir = tempDir("otel-sqlite", {});
    const file = path.join(String(dir), "app.db");
    const db = new Database(file);
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)");
    const insert = db.prepare("INSERT INTO t (name) VALUES (?)");
    insert.run("a");
    db.query("SELECT * FROM t WHERE id > ?").all(0);
    db.query("select count(*) c from t").get();
    insert.run("b");
    // .iterate(): one span for the execution, not one per row fetched
    expect([...db.prepare("SELECT name FROM t ORDER BY id").iterate()].length).toBe(2);
    expect(() => db.query("SELECT * FROM missing").all()).toThrow("no such table");
    // close(true) finalizes the outstanding prepare() statements so Windows can delete the file.
    db.close(true);
    const got = await collect("bun.sqlite");
    expect(got.map(s => [s.name, s.kind, s.attributes["db.query.text"], s.status.code])).toEqual([
      ["CREATE app.db", 2, "CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)", 0],
      ["INSERT app.db", 2, "INSERT INTO t (name) VALUES (?)", 0],
      ["SELECT app.db", 2, "SELECT * FROM t WHERE id > ?", 0],
      ["SELECT app.db", 2, "select count(*) c from t", 0],
      ["INSERT app.db", 2, "INSERT INTO t (name) VALUES (?)", 0],
      ["SELECT app.db", 2, "SELECT name FROM t ORDER BY id", 0],
      ["SELECT app.db", 2, "SELECT * FROM missing", 2],
    ]);
    expect(got[0].attributes).toMatchObject({
      "db.system.name": "sqlite",
      "db.namespace": "app.db",
      "db.operation.name": "CREATE",
    });
    expect(got[6].attributes["error.type"]).toBe("SQLITE_ERROR");
    expect(got[6].attributes["db.response.status_code"]).toBe("SQLITE_ERROR");
    expect(got[6].events[0]).toMatchObject({ name: "exception", attributes: { "exception.type": "SQLITE_ERROR" } });
    expect(got[6].status.message).toContain("no such table");
  });

  test("attributeValueLengthLimit applies to db.query.text", async () => {
    Bun.otel.start({
      exporters: [{ export: (b: any[]) => spans.push(...b) }],
      instrumentations: { sqlite: "always" },
      limits: { attributeValueLengthLimit: 10 },
    });
    const db = new Database(":memory:");
    db.query("select 1 as a_rather_long_column_name").get();
    db.close();
    const [q] = await collect("bun.sqlite");
    expect(q.attributes["db.query.text"]).toBe("select 1 a");
  });

  test("a statement span carries the tracestate of the request it runs under", async () => {
    Bun.otel.start({
      exporters: [{ export: (b: any[]) => spans.push(...b) }],
      instrumentations: { sqlite: true, http: true },
    });
    const db = new Database(":memory:");
    using server = Bun.serve({
      port: 0,
      fetch() {
        db.query("select 1").get();
        return new Response("ok");
      },
    });
    await (
      await fetch(server.url, {
        headers: {
          traceparent: "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01",
          tracestate: "vendor=abc,other=1",
        },
      })
    ).text();
    db.close();
    const got = await collect();
    const q = got.find(s => s.scope.name === "bun.sqlite");
    const srv = got.find(s => s.scope.name === "bun.http.server");
    expect(srv.traceState).toBe("vendor=abc,other=1");
    expect(q.traceState).toBe("vendor=abc,other=1");
    expect(q.parentSpanId).toBe(srv.spanId);
  });

  test("nested under the active span and captureDbStatement: false", async () => {
    Bun.otel.start({
      exporters: [{ export: (b: any[]) => spans.push(...b) }],
      instrumentations: { sqlite: "always" },
      captureDbStatement: false,
    });
    const db = new Database(":memory:");
    let parentId: string;
    {
      using parent = tracer.startActiveSpan("parent");
      parentId = parent.spanId;
      db.query("select 1").get();
    }
    db.close();
    const [q] = await collect("bun.sqlite");
    expect(q.parentSpanId).toBe(parentId);
    expect(q.attributes["db.query.text"]).toBeUndefined();
    expect(q.attributes["db.namespace"]).toBeUndefined(); // :memory:
  });
});

test("node:sqlite: exec, run, get, all, iterate and a failure", async () => {
  Bun.otel.span("parent", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("create table t (a unique)");
    const insert = db.prepare("insert into t values (?)");
    insert.run(1);
    insert.run(2);
    expect(() => insert.run(1)).toThrow("UNIQUE");
    const select = db.prepare("select a from t");
    select.get();
    select.all();
    expect([...select.iterate()]).toHaveLength(2);
    db.close();
  });
  const got = (await collect()).filter(s => s.scope.name === "bun.sqlite");
  expect(got.map(s => [s.name, s.status.code])).toEqual([
    ["CREATE", 0],
    ["INSERT", 0],
    ["INSERT", 0],
    ["INSERT", 2],
    ["SELECT", 0],
    ["SELECT", 0],
    ["SELECT", 0],
  ]);
});

test.each(["postgres", "mysql"])(
  "Bun.sql: a %s query that never gets a connection has a failed span",
  async adapter => {
    const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const { port } = listener;
    listener.stop(true);
    await using sql = new Bun.SQL({ url: `${adapter}://u@127.0.0.1:${port}/db`, max: 1, connectionTimeout: 1 });
    const error: any = await Bun.otel.span("parent", () => sql`select 1`).catch(e => e);
    const got = await collect();
    const query = got.find(s => s.scope.name === "bun.sql");
    expect([query.name, query.status.code, query.attributes["error.type"], query.parentSpanId]).toEqual([
      "SELECT",
      2,
      error.code,
      got.find(s => s.name === "parent").spanId,
    ]);
  },
);

describe("node:fs / Bun.file / Bun.write", () => {
  test("async, sync, error, Bun.file().text(), Bun.write()", async () => {
    using dir = tempDir("otel-fs", { "in.txt": "hello" });
    const inFile = path.join(String(dir), "in.txt");
    const outFile = path.join(String(dir), "out.txt");
    const missing = path.join(String(dir), "missing");
    await collect(); // drop the spans tempDir() itself produced
    await fs.promises.readFile(inFile);
    fs.readFileSync(inFile, "utf8");
    expect(() => fs.statSync(missing)).toThrow(expect.objectContaining({ code: "ENOENT" }));
    await new Promise<void>((res, rej) => fs.writeFile(outFile, "cb", e => (e ? rej(e) : res())));
    await Bun.write(outFile, "bunwrite");
    expect(await Bun.file(outFile).text()).toBe("bunwrite");
    const got = (await collect("bun.fs")).filter(s => [inFile, outFile, missing].includes(s.attributes["file.path"]));
    expect(got.map(s => [s.name, s.attributes["file.path"], s.attributes["error.type"] ?? null])).toEqual([
      ["fs.readFile", inFile, null],
      ["fs.readFileSync", inFile, null],
      ["fs.statSync", missing, "ENOENT"],
      ["fs.writeFile", outFile, null],
      ["fs.write", outFile, null],
      ["fs.read", outFile, null],
    ]);
    expect(got[2].status.code).toBe(2);
    expect(got.every(s => s.kind === 0)).toBe(true);
  });

  test("a call on a descriptor has no span, so a stream has one and not one for each chunk", async () => {
    using dir = tempDir("otel-fs-fd", { "in.txt": Buffer.alloc(256 * 1024, "a").toString() });
    const file = path.join(String(dir), "in.txt");
    await collect();
    for await (const _ of fs.createReadStream(file, { highWaterMark: 1024 }));
    const fd = fs.openSync(file, "r+");
    fs.writeSync(fd, "a");
    fs.writeFileSync(fd, "a");
    fs.fsyncSync(fd);
    await new Promise(resolve => fs.write(fd, "a", resolve));
    await Bun.write(Bun.file(fd), "a");
    await Bun.file(fd).text();
    fs.closeSync(fd);
    await using handle = await fs.promises.open(file);
    await handle.stat();
    await handle.readFile();
    expect((await collect("bun.fs")).map(s => [s.name, s.attributes["file.path"]])).toEqual([
      ["fs.open", file],
      ["fs.openSync", file],
      ["fs.open", file],
    ]);
  });

  test("Bun.write() to S3 is no fs span", async () => {
    const uploads: string[] = [];
    using s3 = Bun.serve({
      port: 0,
      fetch: async req => (uploads.push(new URL(req.url).pathname), await req.text(), new Response()),
    });
    const options = { endpoint: s3.url.href, accessKeyId: "a", secretAccessKey: "b" };
    await Bun.write("s3://bucket/string", "x", options as any);
    await Bun.write(Bun.s3.file("s3://bucket/file", options), "x");
    expect([uploads, await collect("bun.fs")]).toEqual([["/bucket/string", "/bucket/file"], []]);
  });

  test("a path that is not UTF-8 is exported as a valid protobuf string (U+FFFD), not raw bytes", async () => {
    // proto3 `string` must be UTF-8; one raw 0xff makes a collector reject the whole export request.
    const raw = Buffer.from([0x2f, 0xff, 0xfe, 0x6f, 0x74, 0x65, 0x6c]); // "/\xff\xfeotel"
    let bytes: Uint8Array | undefined;
    Bun.otel.start({
      instrumentations: { fs: "always" },
      exporters: [{ exportProtobuf: (b: Uint8Array) => (bytes = b) }],
    });
    expect(() => fs.statSync(raw)).toThrow(expect.objectContaining({ code: "ENOENT" }));
    await Bun.otel.forceFlush();
    expect(bytes).toBeDefined();
    expect(Buffer.from(bytes!).includes(raw)).toBe(false);
    const [span] = Bun.otel.decode(bytes!).filter((s: any) => s.name === "fs.statSync");
    expect(span.attributes["file.path"]).toBe("/\uFFFD\uFFFDotel");
  });

  test("default policy is nested-only: no fs spans without a parent", async () => {
    Bun.otel.start({ exporters: [{ export: (b: any[]) => spans.push(...b) }] }); // defaults
    fs.readFileSync(import.meta.path);
    expect(await collect("bun.fs")).toEqual([]);
    tracer.startActiveSpan("p", span => {
      fs.readFileSync(import.meta.path);
      span.end();
    });
    expect((await collect("bun.fs")).map(s => s.name)).toEqual(["fs.readFileSync"]);
  });
});

describe("Bun.spawn", () => {
  test("span covers spawn → exit with executable, arg count and exit code (argv itself is not recorded)", async () => {
    await Bun.spawn([bunExe(), "-e", "1"], { stdio: ["ignore", "ignore", "ignore"], env: bunEnv }).exited;
    Bun.spawnSync([bunExe(), "-e", "process.exit(3)"], { env: bunEnv });
    const exe = path.basename(bunExe());
    const got = (await collect("bun.child_process")).filter(s => s.name === `spawn ${exe}`);
    expect(got.map(s => [s.name, s.attributes["process.exit.code"], s.status.code])).toEqual([
      [`spawn ${exe}`, 0, 0],
      [`spawn ${exe}`, 3, 2],
    ]);
    expect(got[0].attributes["process.executable.name"]).toBe(exe);
    expect(got[0].attributes["process.args_count"]).toBe(3);
    expect(got[0].attributes["process.command_args"]).toBeUndefined();
    expect(got[0].attributes["process.pid"]).toEqual(expect.any(Number));
  });
});

test("Bun.spawn of a command that is not found has a failed span", async () => {
  for (const command of ["made-up-command\t-psecret", 'A="a/secret secret" command', "/made=up/command -psecret"])
    expect(() => Bun.otel.span("parent", () => Bun.spawn([command]))).toThrow(
      expect.objectContaining({ code: "ENOENT" }),
    );
  const got = await collect("bun.child_process");
  expect(got.map(s => [s.name, s.attributes["error.type"]])).toEqual([
    ["spawn made-up-command", "ENOENT"],
    ["spawn _OTHER", "ENOENT"],
    ["spawn command", "ENOENT"],
  ]);
  expect(JSON.stringify(got)).not.toContain("secret");
});

test("a WebSocket that is closed before it opens has not failed", async () => {
  new WebSocket("ws://[::1]:1/").close();
  const [span] = await collect("bun.websocket");
  expect([span.status.code, span.attributes["server.address"]]).toEqual([0, "::1"]);
});

describe("net", () => {
  test("tls.connect: the span's verdict is the socket's (kept-but-unauthorized is not an error; a rejected handshake is)", async () => {
    using listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: tlsCert,
      socket: { data() {}, open() {} },
    });
    Bun.otel.start({ exporters: [{ export: (b: any[]) => spans.push(...b) }], instrumentations: { net: "always" } });
    const once = (s: any, ev: string) =>
      new Promise<void>((res, rej) => {
        s.once(ev, () => res());
        s.once("error", rej);
      });
    // (a) self-signed, caller accepts it anyway
    const a = tls.connect({ host: "127.0.0.1", port: listener.port, rejectUnauthorized: false });
    await once(a, "secureConnect");
    expect(a.authorized).toBe(false);
    a.destroy();
    // (b) trusted CA + matching name
    const b = tls.connect({ host: "127.0.0.1", port: listener.port, ca: tlsCert.cert, servername: "localhost" });
    await once(b, "secureConnect");
    expect(b.authorized).toBe(true);
    b.destroy();
    // (c) wrong name, but the caller's checkServerIdentity accepts it (node:tls decides in JS)
    const c = tls.connect({
      host: "127.0.0.1",
      port: listener.port,
      ca: tlsCert.cert,
      servername: "not-the-host.example",
      checkServerIdentity: () => undefined,
    });
    await once(c, "secureConnect");
    c.destroy();
    // (d) default policy against a self-signed peer: rejected
    const d = tls.connect({ host: "127.0.0.1", port: listener.port });
    const err: any = await new Promise(res => d.once("error", res));
    expect(err.code).toBe("DEPTH_ZERO_SELF_SIGNED_CERT");
    const got = (await collect()).filter(s => s.name === "tls.connect");
    expect(
      got.map(s => [
        s.status.code,
        s.attributes["tls.authorized"],
        s.attributes["tls.authorization_error"],
        s.attributes["error.type"],
        typeof s.attributes["network.peer.address"],
      ]),
    ).toEqual([
      [0, false, "DEPTH_ZERO_SELF_SIGNED_CERT", undefined, "string"],
      [0, true, undefined, undefined, "string"],
      [0, true, undefined, undefined, "string"],
      [2, undefined, undefined, "DEPTH_ZERO_SELF_SIGNED_CERT", "undefined"],
    ]);
  });

  const mine = () => Object.assign(new Error("mine"), { code: "MINE" });
  const altname = "ERR_TLS_CERT_ALTNAME_INVALID";
  test.each<[string, tls.ConnectionOptions, unknown[]]>([
    ["an IP that is refused", {}, [2, undefined, undefined, altname]],
    ["an IP that is accepted", { rejectUnauthorized: false }, [0, false, altname, undefined]],
    ["a servername that is refused", { servername: "other" }, [2, undefined, undefined, altname]],
    [
      "a servername that is accepted",
      { servername: "other", rejectUnauthorized: false },
      [0, false, altname, undefined],
    ],
    ["the right servername", { servername: "agent1" }, [0, true, undefined, undefined]],
    ["checkServerIdentity accepts", { checkServerIdentity: () => undefined }, [0, true, undefined, undefined]],
    ["checkServerIdentity refuses", { checkServerIdentity: mine }, [2, undefined, undefined, "MINE"]],
    [
      "checkServerIdentity refuses, to no effect",
      { checkServerIdentity: mine, rejectUnauthorized: false },
      [0, false, "MINE", undefined],
    ],
  ])("tls.connect: the span has the verdict on the name of a trusted certificate: %s", async (_, options, expected) => {
    const pem = (name: string) => fs.readFileSync(path.join(import.meta.dir, "../../node/tls/fixtures", name), "utf8");
    using listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: { cert: pem("agent1-cert.pem"), key: pem("agent1-key.pem") },
      socket: { data() {}, open() {} },
    });
    Bun.otel.start({ exporters: [{ export: (b: any[]) => spans.push(...b) }], instrumentations: { net: "always" } });
    const socket = tls.connect({ host: "127.0.0.1", port: listener.port, ca: pem("ca1-cert.pem"), ...options });
    const { promise, resolve } = Promise.withResolvers<unknown[]>();
    socket.once("error", (e: any) => resolve([2, undefined, undefined, e.code]));
    socket.once("secureConnect", () =>
      resolve([0, socket.authorized, socket.authorizationError ?? undefined, undefined]),
    );
    const seen = await promise;
    socket.destroy();
    const got = (await collect()).filter(s => s.name === "tls.connect");
    expect({
      seen,
      got: got.map(s => [
        s.status.code,
        s.attributes["tls.authorized"],
        s.attributes["tls.authorization_error"],
        s.attributes["error.type"],
      ]),
    }).toEqual({ seen: expected, got: [expected] });
  });

  test("tls.connect: a socket whose authorized is redefined connects", async () => {
    using listener = Bun.listen({ hostname: "127.0.0.1", port: 0, tls: tlsCert, socket: { data() {} } });
    const socket = tls.connect({ host: "127.0.0.1", port: listener.port, ca: tlsCert.cert });
    Object.defineProperty(socket, "authorized", { get: () => "yes", set() {} });
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    socket.once("secureConnect", resolve).once("error", reject);
    await promise;
    socket.destroy();
    const got = (await collect()).filter(s => s.name === "tls.connect");
    expect(got.map(s => [s.status.code, s.attributes["tls.authorized"]])).toEqual([[0, true]]);
  });

  test("a connect attempt destroyed before it opens is not exported (and a later attempt on the wrapper is not 'replaced')", async () => {
    using listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {}, open() {} } });
    const s = net.connect(listener.port, "127.0.0.1");
    s.destroy();
    await new Promise<void>(r => s.once("close", r));
    const ok = net.connect(listener.port, "127.0.0.1");
    await new Promise<void>(r => ok.once("connect", r));
    ok.destroy();
    const got = (await collect()).filter(s => s.name === "tcp.connect");
    expect(got.map(s => s.status.code)).toEqual([0]);
  });

  test("tcp.connect span for Bun.connect / node:net, success and failure", async () => {
    using listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data() {},
        open(s) {
          s.end();
        },
      },
    });
    await new Promise<void>((resolve, reject) => {
      const s = net.connect(listener.port, "127.0.0.1", () => {
        s.destroy();
        resolve();
      });
      s.on("error", reject);
    });
    const sock = await Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket: { data() {}, open() {} } });
    sock.end();
    // A port nobody listens on (a raw TCP connect to an accept-and-drop
    // listener would succeed, so this one has to free the port; the file does
    // not run tests concurrently).
    const dead = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const deadPort = dead.port;
    dead.stop(true);
    await Bun.connect({ hostname: "127.0.0.1", port: deadPort, socket: { data() {} } }).catch(() => {});
    const got = await collect("bun.net");
    expect(
      got.map(s => [s.name, s.kind, s.attributes["server.address"], s.attributes["server.port"], s.status.code]),
    ).toEqual([
      ["tcp.connect", 2, "127.0.0.1", listener.port, 0],
      ["tcp.connect", 2, "127.0.0.1", listener.port, 0],
      ["tcp.connect", 2, "127.0.0.1", deadPort, 2],
    ]);
    expect(got[2].attributes["error.type"]).toEqual(expect.stringMatching(/^E[A-Z]+$/));
    // Failures carry an exception event and a human-readable status message.
    expect(got[2].events[0]).toMatchObject({
      name: "exception",
      attributes: { "exception.type": got[2].attributes["error.type"] },
    });
    expect(got[2].status.message).not.toBe(got[2].attributes["error.type"]);
    // Successful connects report the peer.
    expect(got[0].attributes["network.peer.address"]).toBe("127.0.0.1");
    expect(got[0].attributes["network.peer.port"]).toBe(listener.port);
  });
});

describe("WebSocket", () => {
  test("client connect span; server message spans linked to the upgrade request", async () => {
    using server = Bun.serve({
      port: 0,
      fetch(req, srv) {
        if (srv.upgrade(req)) return;
        return new Response("no");
      },
      websocket: {
        message(ws, m) {
          Bun.otel.activeSpan()?.setAttribute("in.handler", true);
          ws.send("echo:" + m);
        },
      },
    });
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/chat`);
    const { promise: opened, resolve, reject } = Promise.withResolvers<void>();
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("ws error"));
    ws.onclose = e => reject(new Error(`ws closed ${e.code}`));
    await opened;
    const { promise: replied, resolve: gotReply, reject: noReply } = Promise.withResolvers<void>();
    ws.onmessage = () => gotReply();
    ws.onerror = () => noReply(new Error("ws error"));
    ws.onclose = e => noReply(new Error(`ws closed ${e.code}`));
    ws.send("hi");
    await replied;
    ws.onclose = null;
    ws.close();
    const got = await collect();
    const connect = got.find(s => s.name === "websocket.connect");
    const upgrade = got.find(s => s.scope.name === "bun.http.server");
    const message = got.find(s => s.name === "websocket.message");
    expect(connect).toMatchObject({
      kind: 2,
      attributes: {
        "server.address": "127.0.0.1",
        "server.port": server.port,
        "url.full": `ws://127.0.0.1:${server.port}/chat`,
        "http.response.status_code": 101,
      },
    });
    expect(upgrade.attributes["http.response.status_code"]).toBe(101);
    // the handshake carried the connect span's traceparent: one trace, client → server
    expect([upgrade.traceId, upgrade.parentSpanId]).toEqual([connect.traceId, connect.spanId]);
    expect(message).toMatchObject({
      kind: 1,
      attributes: { "websocket.message.type": "text", "websocket.message.length": 2, "in.handler": true },
    });
    // linked, not parented, to the upgrade request
    expect(message.parentSpanId).toBeUndefined();
    expect(message.links).toEqual([expect.objectContaining({ traceId: upgrade.traceId, spanId: upgrade.spanId })]);
  });

  test("a traceparent the caller puts on the WebSocket handshake is the parent of the connect span, as with fetch()", async () => {
    let seen: string | null = null;
    using server = Bun.serve({
      port: 0,
      fetch(req, srv) {
        seen = req.headers.get("traceparent");
        if (srv.upgrade(req)) return;
        return new Response("no");
      },
      websocket: { message() {} },
    });
    const tp = "00-11111111111111111111111111111111-2222222222222222-01";
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/`, { headers: { traceparent: tp } } as any);
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("ws error"));
    await promise;
    ws.close();
    const got = await collect();
    const connect = got.find(s => s.name === "websocket.connect");
    expect(connect.parentSpanId).toBe("2222222222222222");
    expect(seen).toBe(`00-11111111111111111111111111111111-${connect.spanId}-01`);
    expect(got.find(s => s.scope.name === "bun.http.server").traceId).toBe("11111111111111111111111111111111");
  });

  test.each(["WebSocket", "ws"])("a handshake that the server refuses says with which status (%s)", async client => {
    using server = Bun.serve({ port: 0, fetch: () => new Response("who are you", { status: 401 }) });
    const ws = new (client === "ws" ? require("ws") : WebSocket)(`ws://127.0.0.1:${server.port}/`);
    ws.onerror = () => {};
    await new Promise(resolve => (ws.onclose = resolve));
    const connect = (await collect()).filter(s => s.name === "websocket.connect");
    expect(
      connect.map(s => [s.status.code, s.attributes["error.type"], s.attributes["http.response.status_code"]]),
    ).toEqual([[2, "401", 401]]);
  });

  test.each([
    ["ws.close() in a later microtask", "await 1; ws.close();", [0, []]],
    ["ws.terminate() in a later microtask", "await 1; ws.terminate();", [0, []]],
    ["ws.close() before the first await", "ws.close(); await closed;", [0, []]],
    ["ws.close(), then more work", "await 1; ws.close(); await closed;", [0, []]],
    ["ws.close(), then a throw", `await 1; ws.close(); throw new RangeError("late");`, [2, ["late"]]],
    ["the client closes", `ws.send(""); await closed;`, [0, []]],
    ["the client closes, then a throw", `ws.send(""); await closed; throw new RangeError("late");`, [2, ["late"]]],
  ])("the span of an async message handler outlasts the socket: %s", async (_, body, expected) => {
    const { promise: closed, resolve: onClosed } = Promise.withResolvers<void>();
    const { promise: settled, resolve: onSettled } = Promise.withResolvers<void>();
    const handler = new Function("ws", "closed", `return (async () => { ${body} })()`);
    using server = Bun.serve({
      port: 0,
      fetch: (req, srv) => void srv.upgrade(req),
      websocket: {
        message(ws) {
          const result = handler(ws, closed);
          result.then(onSettled, onSettled);
          return result;
        },
        close: () => void setImmediate(onClosed),
      },
    });
    const client = new WebSocket(`ws://127.0.0.1:${server.port}/`);
    client.onopen = () => client.send("x");
    client.onmessage = () => client.close();
    await Promise.all([settled, closed, new Promise(resolve => (client.onclose = resolve))]);
    const messages = (await collect()).filter(s => s.name === "websocket.message");
    expect(messages.map(s => [s.status.code, s.events.map(e => e.attributes["exception.message"])])).toEqual([
      expected,
    ]);
  });

  test("a socket that was open before start() has its messages traced, without a link", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const spans = [];
        const server = Bun.serve({
          port: 0,
          fetch(req, srv) { srv.upgrade(req); },
          websocket: { message(ws, m) { ws.send(m); } },
        });
        const ws = new WebSocket("ws://127.0.0.1:" + server.port + "/");
        ws.onerror = ws.onclose = () => process.exit(1);
        await new Promise(r => (ws.onopen = r));
        const echo = m => new Promise(r => ((ws.onmessage = r), ws.send(m)));
        const exporters = [{ export(b) { spans.push(...b); } }];
        await echo("1");
        Bun.otel.start({ exporters, instrumentations: { websocket: "always" } });
        await echo("22");
        await Bun.otel.forceFlush();
        Bun.otel.start({ exporters, instrumentations: { websocket: "nested" } });
        await echo("333");
        await Bun.otel.forceFlush();
        console.log(JSON.stringify(spans.map(s => [s.name, s.attributes["websocket.message.length"], s.links])));
        process.exit(0);
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe(JSON.stringify([["websocket.message", 2, []]]));
    expect(exitCode).toBe(0);
  });

  test("message handlers that never settle go with their promise after the socket has closed", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const spans = [];
        let closed = 0;
        Bun.otel.start({ exporters: [{ export(b) { spans.push(...b); } }], instrumentations: ["websocket"] });
        const server = Bun.serve({
          port: 0,
          fetch(req, srv) { srv.upgrade(req); },
          websocket: {
            message(ws, m) {
              if (m === "last") ws.terminate();
              return new Promise(() => {});
            },
            close() { closed++; },
          },
        });
        for (let i = 0; i < 20; i++) {
          const ws = new WebSocket("ws://127.0.0.1:" + server.port + "/");
          await new Promise((resolve, reject) => ((ws.onopen = resolve), (ws.onerror = ws.onclose = reject)));
          for (let i = 0; i < 10; i++) ws.send("");
          ws.send("last");
          await new Promise(resolve => (ws.onerror = ws.onclose = resolve));
        }
        await Bun.otel.forceFlush();
        Bun.gc(true);
        const alive = require("bun:jsc").heapStats().objectTypeCounts.Span ?? 0;
        console.log(JSON.stringify([closed, spans.filter(s => s.name === "websocket.message").length, alive < 20 || alive]));
        process.exit(0);
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe(JSON.stringify([20, 0, true]));
    expect(exitCode).toBe(0);
  });

  test("a handler that terminates its socket leaves the pending one before it to its promise", async () => {
    const pending: (() => void)[] = [];
    using server = Bun.serve({
      port: 0,
      fetch: (req, srv) => void srv.upgrade(req),
      websocket: {
        message(ws, m) {
          if (m === "second") ws.terminate();
          else client.send("second");
          Bun.otel.span(`in ${m}`, () => {});
          return new Promise<void>(resolve => pending.push(resolve));
        },
      },
    });
    const client = new WebSocket(`ws://127.0.0.1:${server.port}/`);
    client.onopen = () => client.send("1");
    await new Promise(resolve => (client.onclose = resolve));
    Bun.gc(true);
    for (const resolve of pending) resolve();
    const got = await collect();
    const messages = got.filter(s => s.name === "websocket.message");
    expect(
      messages.map(s => [
        s.attributes["websocket.message.length"],
        s.parentSpanId,
        s.status.code,
        got.filter(child => child.parentSpanId === s.spanId).map(child => child.name),
      ]),
    ).toEqual([
      [1, undefined, 0, ["in 1"]],
      [6, undefined, 0, ["in second"]],
    ]);
  });

  test("message handlers that never settle do not pile up on an open socket, and slow ones all end their span", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const spans = [], slow = [];
        Bun.otel.start({ exporters: [{ export(b) { spans.push(...b); } }], instrumentations: ["websocket"] });
        const server = Bun.serve({
          port: 0,
          fetch(req, srv) { srv.upgrade(req); },
          websocket: {
            message(ws, m) {
              ws.send("");
              return new Promise(resolve => { if (m === "slow") slow.push(resolve); });
            },
          },
        });
        const ws = new WebSocket("ws://127.0.0.1:" + server.port + "/");
        ws.onerror = ws.onclose = () => process.exit(1);
        await new Promise(r => (ws.onopen = r));
        for (const m of ["slow", "never"])
          for (let i = 0; i < 300; i++) await new Promise(r => ((ws.onmessage = r), ws.send(m)));
        for (const resolve of slow.splice(0)) resolve();
        let ended;
        do await Bun.sleep(1), await Bun.otel.forceFlush();
        while ((ended = spans.filter(s => s.name === "websocket.message")).length < 300);
        Bun.gc(true);
        const alive = require("bun:jsc").heapStats().objectTypeCounts.Span ?? 0;
        console.log(JSON.stringify([ended.length, ended.every(s => s.status.code === 0), alive < 20 || alive]));
        process.exit(0);
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe(JSON.stringify([300, true, true]));
    expect(exitCode).toBe(0);
  });

  test("an async message handler's span covers its promise and records a late rejection", async () => {
    using dir = tempDir("otel-ws-async", {
      "index.js": `
        const { promise, resolve } = Promise.withResolvers();
        let returned;
        const reported = [];
        process.on("unhandledRejection", (e, p) => { reported.push(e.message); resolve("unhandled:" + e.message + ":" + (p === returned)); });
        const spans = [];
        Bun.otel.start({ exporters: [{ export(b) { spans.push(...b); } }], instrumentations: ["websocket", "http"] });
        const server = Bun.serve({
          port: 0,
          fetch(req, srv) { if (srv.upgrade(req)) return; return new Response("no"); },
          websocket: {
            message(ws, m) {
              if (String(m) === "handled") {
                // the app handles its own rejection: telemetry must not report it
                const p = (async () => { await Bun.sleep(5); throw new Error("mine"); })();
                p.catch(() => {});
                return p;
              }
              return (returned = (async () => { await Bun.sleep(20); throw new Error("late"); })());
            },
          },
        });
        const ws = new WebSocket("ws://127.0.0.1:" + server.port + "/");
        ws.onopen = () => { ws.send("handled"); ws.send("x"); };
        ws.onerror = e => (console.error(e.message), process.exit(1));
        const how = await promise;
        ws.close();
        await Bun.sleep(10);
        await Bun.otel.forceFlush();
        const m = spans.find(s => s.name === "websocket.message" && s.events[0]?.attributes["exception.message"] === "late");
        const mine = spans.find(s => s.name === "websocket.message" && s.events[0]?.attributes["exception.message"] === "mine");
        console.log(JSON.stringify([how, reported, m.status.code, (m.endTime - m.startTime) >= 15, mine.status.code]));
        server.stop(true);
        process.exit(0);
      `,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "index.js"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // the un-handled rejection is reported once, for the handler's own promise;
    // the handled one is not reported; both spans record their error
    expect(stdout.trim()).toBe(JSON.stringify(["unhandled:late:true", ["late"], 2, true, 2]));
    expect(exitCode).toBe(0);
  });

  test("a message handler that throws is still reported, even if describing the error throws", async () => {
    // Runs out of process: the thrown error surfaces as an uncaught exception.
    using dir = tempDir("otel-ws-throw", {
      "index.js": `
        const { promise, resolve } = Promise.withResolvers();
        process.on("uncaughtException", e => resolve("uncaught:" + e.message));
        const spans = [];
        Bun.otel.start({ exporters: [{ export(b) { spans.push(...b); } }], instrumentations: ["websocket", "http"] });
        const server = Bun.serve({
          port: 0,
          fetch(req, srv) { if (srv.upgrade(req)) return; return new Response("no"); },
          websocket: {
            message() {
              const e = new Error("boom");
              Object.defineProperty(e, "stack", { get() { throw new Error("stack getter throws"); } });
              throw e;
            },
          },
        });
        const ws = new WebSocket("ws://127.0.0.1:" + server.port + "/");
        ws.onopen = () => ws.send("x");
        const how = await promise;
        ws.close();
        await Bun.otel.forceFlush();
        const m = spans.find(s => s.name === "websocket.message");
        console.log(JSON.stringify([how, m.status.code, m.events[0]?.name, m.events[0]?.attributes["exception.message"]]));
        server.stop(true);
        process.exit(0);
      `,
    });
    await using proc = Bun.spawn({ cmd: [bunExe(), "index.js"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe(JSON.stringify(["uncaught:boom", 2, "exception", "boom"]));
    expect(exitCode).toBe(0);
  });

  test("failed connect", async () => {
    // Accepts and drops the connection before any handshake (held so no
    // concurrent test is handed the port).
    using dead = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open(s) {
          s.end();
        },
        data() {},
      },
    });
    const ws = new WebSocket(`ws://127.0.0.1:${dead.port}/`);
    const { promise, resolve } = Promise.withResolvers<void>();
    ws.onerror = () => resolve();
    ws.onclose = () => resolve();
    await promise;
    const [connect] = await collect("bun.websocket");
    expect(connect.status.code).toBe(2);
    expect(connect.attributes["error.type"]).toEqual(expect.any(String));
  });

  test.each([
    ...(isWindows ? [] : [["ws+unix:///missing/missing.sock", {}] as const]),
    ["wss://127.0.0.1:1/", { tls: { ca: "not a certificate" } }] as const,
  ])("a connect to %s that fails before it begins", async (url, options) => {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    new WebSocket(url, options).onclose = resolve;
    await promise;
    const got = await collect("bun.websocket");
    expect(got.map(s => [s.status.code, s.attributes["error.type"]])).toEqual([[2, "failed_to_connect"]]);
  });
});

describe("dns", () => {
  test("Bun.dns.lookup span", async () => {
    await Bun.dns.lookup("localhost");
    // a name the resolver rejects locally (label > 63 bytes), no network round trip
    const badName = Buffer.alloc(70, "a").toString() + ".invalid";
    await Bun.dns.lookup(badName).catch(() => {});
    const got = await collect("bun.dns");
    expect(got.map(s => [s.name, s.attributes["dns.question.name"], s.status.code])).toEqual([
      ["dns.lookup", "localhost", 0],
      ["dns.lookup", badName, 2],
    ]);
    expect(got[1].attributes["error.type"]).toMatch(/^DNS_E/);
  });

  const codeOf = {
    "dns.lookup": (name: string) => new Promise(resolve => dns.lookup(name, err => resolve(err?.code))),
    "dns.lookup, all": (name: string) =>
      new Promise(resolve => dns.lookup(name, { all: true }, err => resolve(err?.code))),
    "dns.promises.lookup": (name: string) =>
      dns.promises.lookup(name).then(
        () => undefined,
        err => err.code,
      ),
  };

  test.each(Object.entries(codeOf))("%s span has the code of the error", async (_, lookup) => {
    const longLabel = Buffer.alloc(70, "a").toString() + ".invalid";
    const longName = Buffer.alloc(300, "a.").toString() + "invalid";
    const codes = [await lookup("localhost"), await lookup(longLabel), await lookup(longName)];
    expect(codes).toEqual([undefined, "ENOTFOUND", "EINVAL"]);
    const got = await collect("bun.dns");
    expect(
      got.map(s => [s.name, s.kind, s.attributes["dns.question.name"], s.status.code, s.attributes["error.type"]]),
    ).toEqual([
      ["dns.lookup", 2, "localhost", 0, undefined],
      ["dns.lookup", 2, longLabel, 2, "ENOTFOUND"],
      ["dns.lookup", 2, longName, 2, "EINVAL"],
    ]);
  });

  test("lookups that share a query have a span each, and their callbacks keep the caller's span", async () => {
    const seen = await Promise.all(
      ["a", "b"].map(name =>
        tracer.startActiveSpan(name, span => {
          const { promise, resolve } = Promise.withResolvers<[string, string | undefined]>();
          const id = span.spanContext().spanId;
          dns.lookup("localhost", () => resolve([id, Bun.otel.activeSpan()?.spanContext().spanId]));
          return promise.finally(() => span.end());
        }),
      ),
    );
    expect(seen.map(it => it[1])).toEqual(seen.map(it => it[0]));
    const got = await collect("bun.dns");
    expect(got.map(s => s.parentSpanId).sort()).toEqual(seen.map(it => it[0]).sort());
  });

  test("the span has ended when the callback runs", async () => {
    await new Promise(resolve => dns.lookup("localhost", () => resolve(tracer.startSpan("callback").end())));
    const [lookup, callback] = await collect();
    expect([lookup.name, callback.name]).toEqual(["dns.lookup", "callback"]);
    expect(lookup.endTime).toBeLessThanOrEqual(callback.startTime);
  });

  test("the other functions of node:dns have no span", async () => {
    await dns.promises.lookupService("127.0.0.1", 80).catch(() => {});
    await dns.promises.resolve4(Buffer.alloc(70, "a").toString() + ".invalid").catch(() => {});
    expect(await collect("bun.dns")).toEqual([]);
  });
});

function restore() {
  Bun.otel.start({
    serviceName: "otel-integrations-test",
    exporters: [{ export: (b: any[]) => spans.push(...b) }],
    instrumentations: Object.fromEntries(
      ["http", "fetch", "sql", "sqlite", "redis", "net", "websocket", "fs", "spawn", "dns"].map(k => [k, "always"]),
    ),
  });
}
