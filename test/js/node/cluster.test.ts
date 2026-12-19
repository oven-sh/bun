import { describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  bunRun,
  isIPv6,
  isLinux,
  isWindows,
  joinP,
  nodeExe,
  tempDir,
  tempDirWithFiles,
  tls as tlsCerts,
} from "harness";
import net from "node:net";
import { reservedPort } from "../../_util/reserved-port";

test.concurrent("cloneable and transferable equals", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "index.ts": `
import cluster from "cluster";
import { expect } from "bun:test";
if (cluster.isPrimary) {
  cluster.settings.serialization = "advanced";
  const worker = cluster.fork();
  const original = Uint8Array.from([21, 11, 96, 126, 243, 128, 164]);
  const buf = Uint8Array.from([21, 11, 96, 126, 243, 128, 164]);
  const ab = buf.buffer.transfer();
  expect(ab).toBeInstanceOf(ArrayBuffer);
  expect(new Uint8Array(ab)).toEqual(original);
  worker.on("online", function () {
    worker.send(ab);
  });
  worker.on("message", function (data) {
    worker.kill();
    expect(data).toBeInstanceOf(ArrayBuffer);
    expect(new Uint8Array(data)).toEqual(original);
    process.exit(0);
  });
} else {
  process.on("message", msg => {
    console.log("W", msg);
    process.send!(msg);
  });
}
`,
  });
  expect(await bunRun(joinP(dir, "index.ts"), bunEnv)).toSpawn();
});

test.concurrent("cloneable and non-transferable not-equals (BunFile)", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "index.ts": `
import cluster from "cluster";
import { expect } from "bun:test";
if (cluster.isPrimary) {
  cluster.settings.serialization = "advanced";
  const worker = cluster.fork();
  const file = Bun.file(import.meta.filename);
  console.log("P", "O", file);
  expect(file).toBeInstanceOf(Blob); // Bun.BunFile isnt exposed to JS
  expect(file.name).toEqual(import.meta.filename);
  expect(file.type).toEqual("text/javascript;charset=utf-8");
  worker.on("online", function () {
    worker.send({ file });
  });
  worker.on("exit", function (code, signal) {
    if (code !== 0) {
      process.exit(code);
    }
  });
  worker.on("message", function (data) {
    worker.kill();
    const { file } = data;
    console.log("P", "M", file);
    expect(file.name).toBeUndefined();
    expect(file.type).toBeUndefined();
    expect(file).toBeEmptyObject();
    process.exit(0);
  });
} else {
  process.on("message", msg => {
    console.log("W", msg);
    process.send!(msg);
  });
  process.on("uncaughtExceptionMonitor", (error) => {
    console.error(error);
    process.exit(1);
  });
}
`,
  });
  expect(await bunRun(joinP(dir, "index.ts"), bunEnv)).toSpawn();
});

test.concurrent("cloneable and non-transferable not-equals (net.BlockList)", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "index.ts": `
import cluster from "cluster";
import net from "net";
import { expect } from "bun:test";
if (cluster.isPrimary) {
  cluster.settings.serialization = "advanced";
  const worker = cluster.fork();
  const blocklist = new net.BlockList();
  console.log("P", "O", blocklist);
  blocklist.addAddress("123.123.123.123");
  worker.on("online", function () {
    worker.send({ blocklist });
  });
  worker.on("exit", function (code, signal) {
    if (code !== 0) {
      process.exit(code);
    }
  });
  worker.on("message", function (data) {
    worker.kill();
    const { blocklist } = data;
    console.log("P", "M", blocklist);
    expect(blocklist.rules).toBeUndefined();
    expect(blocklist).toBeEmptyObject();
    process.exit(0);
  });
} else {
  process.on("message", msg => {
    console.log("W", msg);
    process.send!(msg); 
  });
  process.on("uncaughtExceptionMonitor", (error) => {
    console.error(error);
    process.exit(1);
  });
}
`,
  });
  expect(await bunRun(joinP(dir, "index.ts"), bunEnv)).toSpawn();
});

test.concurrent("non-cluster parent ignores cluster-internal IPC messages from a forked child", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "parent.ts": `
const { fork } = require("node:child_process");
const path = require("node:path");

// Plain child_process.fork — this process never touches node:cluster's
// primary API, so no cluster message handler is registered for the child.
const child = fork(path.join(__dirname, "child.ts"), [], {
  env: { ...process.env, NODE_UNIQUE_ID: "1" },
});

child.on("message", msg => {
  if (msg === "regular message") {
    console.log("P received regular message");
    child.kill();
    process.exit(0);
  }
});

child.on("exit", (code, signal) => {
  // The child must stay alive until the parent has seen the regular message.
  console.error("child exited early", code, signal);
  process.exit(1);
});
`,
    "child.ts": `
// With NODE_UNIQUE_ID set, loading node:cluster makes this process behave as a
// cluster worker: it immediately writes a cluster-internal {act:"online"} IPC
// frame to its parent, even though the parent never registered node:cluster's
// primary callback. The parent must drop that frame instead of crashing.
require("node:cluster");
process.send("regular message");
`,
  });
  const { stdout, exitCode } = await bunRun(joinP(dir, "parent.ts"), bunEnv);
  expect(stdout).toContain("P received regular message");
  expect(exitCode).toBe(0);
});

test("TLS worker listening on a key already owned by a round-robin handle fails with EINVAL", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
const tls = require("node:tls");

if (cluster.isPrimary) {
  const netWorker = cluster.fork({ ROLE: "net" });
  cluster.once("listening", () => {
    const tlsWorker = cluster.fork({ ROLE: "tls" });
    tlsWorker.on("message", msg => {
      console.log("tls listen error code:", msg.code, msg.msg);
      netWorker.kill();
      tlsWorker.kill();
      process.exit(0);
    });
  });
} else if (process.env.ROLE === "net") {
  net.createServer(() => {}).listen(0);
} else {
  const server = tls.createServer({});
  server.on("error", err => process.send({ code: err.code, msg: err.message }));
  server.listen(0);
}
`,
  });
  const { stdout } = await bunRun(joinP(dir, "main.ts"), bunEnv);
  expect(stdout).toContain("tls listen error code: EINVAL");
  expect(stdout).toContain("http, https and TLS cluster workers cannot share the same address:port with a net worker");
});

test("cluster pipe listen error carries no port suffix", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
const path = require("node:path");

if (cluster.isPrimary) {
  const PIPE =
    process.platform === "win32"
      ? String.raw\`\\\\.\\pipe\\bun-cluster-pipe-err-\${process.pid}\`
      : path.join(__dirname, "test.sock");
  const blocker = net.createServer(() => {});
  blocker.listen(PIPE, () => {
    const worker = cluster.fork({ BUN_CLUSTER_PIPE: PIPE });
    worker.on("message", msg => {
      console.log("code:", msg.code);
      console.log("message:", msg.message);
      console.log("port:", msg.port);
      worker.kill();
      blocker.close();
      process.exit(0);
    });
  });
} else {
  const server = net.createServer(() => {});
  server.on("error", err => process.send({ code: err.code, message: err.message, port: err.port }));
  server.listen(process.env.BUN_CLUSTER_PIPE);
}
`,
  });
  const { stdout } = await bunRun(joinP(dir, "main.ts"), bunEnv);
  expect(stdout).toContain("code: EADDRINUSE");
  expect(stdout).not.toContain(":-1");
  expect(stdout).toContain("port: -1");
});

test.skipIf(isWindows)("SCHED_NONE pipe listen unlinks the socket file when the last worker leaves", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");

cluster.schedulingPolicy = cluster.SCHED_NONE;
const SOCK = path.join(__dirname, "test.sock");

if (cluster.isPrimary) {
  const worker = cluster.fork({ BUN_CLUSTER_SOCK: SOCK });
  cluster.on("listening", () => {
    console.log("exists while listening:", fs.existsSync(SOCK));
    worker.disconnect();
  });
  cluster.on("exit", () => {
    console.log("exists after exit:", fs.existsSync(SOCK));
    process.exit(0);
  });
} else {
  net.createServer(() => {}).listen(process.env.BUN_CLUSTER_SOCK);
}
`,
  });
  const { stdout } = await bunRun(joinP(dir, "main.ts"), bunEnv);
  expect(stdout).toContain("exists while listening: true");
  expect(stdout).toContain("exists after exit: false");
});

test.skipIf(isWindows)("SCHED_NONE pipe listen rejects a path with a null byte instead of truncating it", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");

cluster.schedulingPolicy = cluster.SCHED_NONE;

if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", m => {
    console.log("worker:", JSON.stringify(m));
    console.log("truncated exists:", fs.existsSync(path.join(__dirname, "nul")));
    worker.disconnect();
  });
  worker.on("exit", code => {
    process.exit(code ?? 1);
  });
} else {
  const server = net.createServer(() => {});
  server.on("error", e => process.send({ code: e.code, syscall: e.syscall }));
  server.listen(path.join(__dirname, "nul\\0byte.sock"), () => process.send({ listening: true }));
}
`,
  });
  const { stdout, stderr, exitCode } = await bunRun(joinP(dir, "main.ts"), bunEnv);
  expect(stdout).toContain(`worker: {"code":"EINVAL","syscall":"bind"}`);
  expect(stdout).toContain("truncated exists: false");
  if (exitCode !== 0) expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

test.skipIf(isWindows)("round-robin pipe listen applies readableAll/writableAll to the socket file", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");

const SOCK = path.join(__dirname, "rr-perm.sock");

if (cluster.isPrimary) {
  const worker = cluster.fork({ BUN_CLUSTER_SOCK: SOCK });
  cluster.on("listening", () => {
    const mode = fs.statSync(SOCK).mode;
    console.log("perm bits:", (mode & 0o066).toString(8));
    worker.disconnect();
  });
  worker.on("exit", (code, signal) => {
    console.log("worker exit:", code, signal);
    process.exit(0);
  });
} else {
  net.createServer(() => {}).listen({ path: process.env.BUN_CLUSTER_SOCK, readableAll: true, writableAll: true });
}
`,
  });
  const { stdout } = await bunRun(joinP(dir, "main.ts"), bunEnv);
  expect(stdout).toContain("perm bits: 66");
  expect(stdout).toContain("worker exit: 0");
});

test("round-robin accepted sockets honor allowHalfOpen after the client's FIN", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");

if (cluster.isPrimary) {
  const worker = cluster.fork();
  cluster.on("listening", (w, address) => {
    const c = net.connect({ host: "127.0.0.1", port: address.port, allowHalfOpen: true });
    let buf = "";
    c.on("data", d => (buf += d));
    c.on("connect", () => {
      c.write("ping");
      c.end();
    });
    c.on("end", () => {
      console.log("client got:", buf);
      worker.kill();
      process.exit(0);
    });
    c.on("error", e => {
      console.log("client error:", e.code);
      process.exit(1);
    });
  });
} else {
  net
    .createServer({ allowHalfOpen: true }, socket => {
      let buf = "";
      socket.on("data", d => (buf += d));
      socket.on("end", () => {
        setTimeout(() => socket.end("pong:" + buf), 50);
      });
    })
    .listen(0, "127.0.0.1");
}
`,
  });
  const { stdout } = await bunRun(joinP(dir, "main.ts"), bunEnv);
  expect(stdout).toContain("client got: pong:ping");
});

test("round-robin accepted sockets honor the server's highWaterMark", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");

if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", m => {
    console.log("accepted hwm:", m.hwm);
    worker.kill();
    process.exit(0);
  });
  cluster.on("listening", (w, address) => {
    const c = net.connect({ host: "127.0.0.1", port: address.port });
    c.on("error", () => {});
  });
} else {
  net
    .createServer({ highWaterMark: 1234 }, socket => {
      process.send({ hwm: socket.readableHighWaterMark });
      socket.end();
    })
    .listen(0, "127.0.0.1");
}
`,
  });
  const { stdout } = await bunRun(joinP(dir, "main.ts"), bunEnv);
  expect(stdout).toContain("accepted hwm: 1234");
});

test.skipIf(!isIPv6())("SCHED_NONE listen with no host binds the IPv6 wildcard (dual-stack)", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");

cluster.schedulingPolicy = cluster.SCHED_NONE;

if (cluster.isPrimary) {
  const worker = cluster.fork();
  cluster.on("listening", (w, address) => {
    const c = net.connect({ host: "::1", port: address.port });
    c.on("connect", () => {
      console.log("ipv6 connect ok");
      c.end();
      worker.kill();
      process.exit(0);
    });
    c.on("error", err => {
      console.log("ipv6 connect error:", err.code);
      worker.kill();
      process.exit(1);
    });
  });
} else {
  net.createServer(s => s.end()).listen(0);
}
`,
  });
  const { stdout } = await bunRun(joinP(dir, "main.ts"), bunEnv);
  expect(stdout).toContain("ipv6 connect ok");
});

test("SCHED_NONE: a second worker listens on the same shared handle", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");

cluster.schedulingPolicy = cluster.SCHED_NONE;

if (cluster.isPrimary) {
  const workers = [cluster.fork(), cluster.fork()];
  let listening = 0;
  const ports = new Set();
  console.log("policy is SCHED_NONE:", cluster.schedulingPolicy === cluster.SCHED_NONE);
  cluster.on("listening", (w, address) => {
    ports.add(address.port);
    if (++listening !== 2) return;
    console.log("listening workers:", listening, "distinct ports:", ports.size);
    for (const w of workers) w.kill();
    process.exit(0);
  });
  for (const w of workers) {
    w.on("message", msg => {
      console.log("worker listen error:", msg.code, msg.msg);
      for (const x of workers) x.kill();
      process.exit(1);
    });
  }
} else {
  const server = net.createServer(s => s.end());
  server.on("error", err => process.send({ code: err.code, msg: err.message }));
  server.listen(0, "127.0.0.1");
}
`,
  });
  const { stdout } = await bunRun(joinP(dir, "main.ts"), bunEnv);
  expect(stdout).toContain("policy is SCHED_NONE: true");
  expect(stdout).toContain("listening workers: 2 distinct ports: 1");
});

// Every worker is woken for every connection. On Windows one that lost the race could wait inside accept().
test("SCHED_NONE: the workers that do not get a connection go on running", async () => {
  using dir = tempDir("cluster-shared-accept", {
    "main.js": `
const cluster = require("node:cluster");
const net = require("node:net");
const { once } = require("node:events");

cluster.schedulingPolicy = cluster.SCHED_NONE;

if (cluster.isPrimary) {
  (async () => {
    const workers = Array.from({ length: 2 }, () => cluster.fork());
    const [[{ port }]] = await Promise.all(workers.map(worker => once(worker, "listening")));
    for (let round = 0; round < 300; round++) {
      const client = net.connect(port, "127.0.0.1");
      await once(client, "connect");
      const expected = client.localAddress + ":" + client.localPort;
      const [seen] = await once(client, "data");
      if (String(seen) !== expected) throw new Error(seen + " is not " + expected);
      client.destroy();
      await Promise.all(workers.map(worker => (worker.send("ping"), once(worker, "message"))));
    }
    console.log("done");
    cluster.disconnect();
  })();
} else {
  process.on("message", () => process.send("pong"));
  net.createServer(socket => {
    socket.on("error", () => {});
    socket.end(socket.remoteAddress + ":" + socket.remotePort);
  }).listen(0, "127.0.0.1");
}
`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.js"], cwd: String(dir), env: bunEnv, stderr: "inherit" });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "done", exitCode: 0 });
});

test("SCHED_NONE: close() releases the shared handle so the worker can re-listen on the same port", async () => {
  using dir = tempDir("cluster-shared-relisten", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
cluster.schedulingPolicy = cluster.SCHED_NONE;
if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", m => {
    if (m.port) { const c = net.connect(m.port, "127.0.0.1"); c.on("error", () => {}); return; }
    console.log(JSON.stringify(m));
    worker.disconnect();
  });
} else {
  const first = net.createServer(sock => {
    // Close while this connection is still open, then re-listen on the same port immediately.
    const port = first.address().port;
    first.close();
    const second = net.createServer();
    const report = result => { sock.destroy(); second.close(); process.send(result); };
    second.on("error", err => report({ relisten: err.code }));
    second.listen(port, "127.0.0.1", () => report({ relisten: "ok", samePort: second.address().port === port }));
  });
  first.listen(0, "127.0.0.1", () => process.send({ port: first.address().port }));
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
    out: { relisten: "ok", samePort: true },
    stderr: expect.any(String),
  });
  expect(exitCode).toBe(0);
});

// A path too long for sockaddr_un binds through its directory, as it does outside cluster.
test.skipIf(isWindows).each([
  ["a unix path", "."],
  ["a unix path longer than sun_path", Buffer.alloc(120, "d").toString()],
])("SCHED_NONE: a worker listening on %s reports it from address()", async (_name, subdirectory) => {
  using dir = tempDir("cluster-shared-unix-address", {
    [`${subdirectory}/keep`]: "",
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
const path = require("node:path");
cluster.schedulingPolicy = cluster.SCHED_NONE;
const SOCK = path.join(__dirname, ${JSON.stringify(subdirectory)}, "srv.sock");
if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", m => { console.log(JSON.stringify(m)); worker.disconnect(); });
} else {
  const server = net.createServer();
  server.listen(SOCK, () => { const address = server.address(); server.close(() => process.send({ address, expected: SOCK })); });
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const out = JSON.parse(stdout.trim());
  expect({ address: out.address, stderr }).toEqual({ address: out.expected, stderr: expect.any(String) });
  expect(exitCode).toBe(0);
});

test.skipIf(!isLinux)("SCHED_NONE: an abstract-namespace listen is reachable by clients", async () => {
  using dir = tempDir("cluster-shared-abstract", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
cluster.schedulingPolicy = cluster.SCHED_NONE;
const NAME = "\\0bun-cluster-abstract-" + (process.env.ABSTRACT_ID || process.pid);
if (cluster.isPrimary) {
  const worker = cluster.fork({ ABSTRACT_ID: String(process.pid) });
  worker.on("message", () => {
    const finish = result => { console.log(JSON.stringify(result)); worker.send("close"); };
    const c = net.connect(NAME, () => { c.destroy(); finish({ connect: "ok" }); });
    c.on("error", err => finish({ connect: err.code }));
  });
  worker.on("exit", code => process.exitCode = code);
} else {
  const server = net.createServer(s => s.end());
  process.on("message", () => server.close(() => process.disconnect()));
  server.listen(NAME, () => process.send("listening"));
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({ out: { connect: "ok" }, stderr: expect.any(String) });
  expect(exitCode).toBe(0);
});

test.concurrent.each(["worker.disconnect()", "cluster.disconnect()"])(
  "%s reaches a worker that never loads node:cluster",
  async call => {
    using dir = tempDir("cluster-disconnect-unloaded", {
      "primary.js": `
const cluster = require("node:cluster");
cluster.setupPrimary({ exec: require("node:path").join(__dirname, "job.js") });
const worker = cluster.fork();
const events = [];
worker.on("message", () => ${call});
worker.on("disconnect", () => events.push("disconnect"));
worker.on("exit", (code, signal) => {
  clearTimeout(timer);
  console.log(JSON.stringify({ events, code, signal }));
});
const timer = setTimeout(() => worker.process.kill("SIGKILL"), 20_000);
`,
      "job.js": `
process.on("message", () => {});
process.on("disconnect", () => (process.exitCode = 7));
process.send("ready");
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "primary.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(JSON.parse(stdout)).toEqual({ events: ["disconnect"], code: 7, signal: null });
    expect(exitCode).toBe(0);
  },
  30_000,
);

// Forks job.*, runs `act` on the worker, and prints what the primary saw of it. Both sides log to stdout.
async function runWorker(act: string, job: Record<string, string>, settings: { execArgv?: string[] } = {}) {
  using dir = tempDir("cluster-one-worker", {
    "primary.js": `
const cluster = require("node:cluster");
const fs = require("node:fs");
cluster.setupPrimary({ exec: require("node:path").join(__dirname, ${JSON.stringify(Object.keys(job)[0])}), ...${JSON.stringify(settings)} });
const worker = cluster.fork();
const events = [];
worker.on("online", () => events.push("online"));
worker.on("message", message => events.push(message));
worker.on("disconnect", () => {
  events.push("disconnect");
  fs.writeFileSync("disconnected", "");
});
worker.on("exit", (code, signal) => events.push("exit " + (signal ?? code)));
process.on("exit", () => console.log(events.join(", ")));
${act}
`,
    ...job,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "primary.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim().split("\n"), stderr, exitCode };
}
const whenDisconnected = `
const deadline = Date.now() + 120_000;
const disconnected = new Promise(function poll(resolve) {
  if (require("node:fs").existsSync("disconnected")) resolve();
  else if (Date.now() < deadline) setImmediate(poll, resolve);
});`;
// The end of the channel and the end of the process reach a busy primary in either order, in Node too.
const exitBehindDisconnect = `
process.on("exit", () => {
  if (process.connected) return;
  const deadline = Date.now() + 120_000;
  while (!process.getBuiltinModule("node:fs").existsSync("disconnected") && Date.now() < deadline);
});`;

const imported = { "imported.mjs": `export function exitBehindDisconnect() {${exitBehindDisconnect}}` };

describe.concurrent("worker.disconnect() right after fork()", () => {
  test("lets the worker say that it is online and send", async () => {
    const job = { "job.js": `${exitBehindDisconnect} require("node:cluster"); process.send("ready");` };
    expect(await runWorker(`worker.disconnect();`, job)).toEqual({
      stdout: ["online, ready, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test.each(["job.js", "job.mjs"])("delivers what was sent before it, to %s without node:cluster too", async name => {
    const send = `worker.send(Buffer.alloc(2 << 20, "x").toString()); worker.disconnect();`;
    const job = {
      [name]: `${exitBehindDisconnect}
      process.on("message", message => console.log(message.length)); process.send("ready");`,
    };
    expect(await runWorker(send, job)).toEqual({
      stdout: [String(2 << 20), "online, ready, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test.each([
    ["job.js", `${whenDisconnected} disconnected.then(() => console.log(process.connected));`],
    [
      "job.mjs",
      `import { createRequire } from "node:module"; const require = createRequire(import.meta.url);
      ${whenDisconnected} await disconnected; console.log(process.connected);`,
    ],
  ])("reaches a worker that never uses its channel: %s", async (name, source) => {
    expect(await runWorker(`worker.disconnect();`, { [name]: source })).toEqual({
      stdout: ["false", "online, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  // The entry point of a worker loads over turns of the event loop, and the channel is open from before it.
  test("keeps the events of the channel for an entry point that is still loading", async () => {
    const job = {
      "job.mjs": `import { exitBehindDisconnect } from "./imported.mjs";
      exitBehindDisconnect();
      process.on("disconnect", () => console.log("worker: disconnect"));
      process.on("message", message => console.log(message));`,
      ...imported,
    };
    expect(await runWorker(`worker.send("a"); worker.send("b"); worker.disconnect();`, job)).toEqual({
      stdout: ["a", "b", "worker: disconnect", "online, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test("a first listener that comes late gets nothing of what came before it, as in Node", async () => {
    const job = {
      "job.js": `${whenDisconnected}
      disconnected.then(() => {
        process.on("disconnect", () => console.log("worker: disconnect"));
        process.on("message", message => console.log(message));
        require("node:cluster").worker.on("message", message => console.log(message));
      });`,
    };
    expect(await runWorker(`worker.send("a"); worker.send("b"); worker.disconnect();`, job)).toEqual({
      stdout: ["online, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });
});

// https://github.com/oven-sh/bun/issues/51216
describe.concurrent("a worker is set up before its program runs", () => {
  test.each(["job.js", "job.mjs"])(
    "%s that never loads node:cluster is online until it is disconnected",
    async name => {
      const act = `
    cluster.once("online", online => events.push("cluster: " + (online === worker) + " " + worker.state));
    worker.once("online", () => worker.send(21));
    worker.once("message", () => worker.disconnect());`;
      const job = {
        [name]: `${exitBehindDisconnect}
      console.log("NODE_UNIQUE_ID" in process.env);
      process.on("message", n => process.send(n * 2));`,
      };
      expect(await runWorker(act, job)).toEqual({
        stdout: ["false", "online, cluster: true online, 42, disconnect, exit 0"],
        stderr: "",
        exitCode: 0,
      });
    },
  );

  test.each(["job.js", "job.mjs"])("%s that exits on its first line was online", async name => {
    const { stdout, stderr, exitCode } = await runWorker(``, { [name]: `process.exit(3);` });
    // The end of the channel and the end of the process reach the primary in either order.
    expect({ events: stdout[0].split(", ").sort(), stderr, exitCode }).toEqual({
      events: ["disconnect", "exit 3", "online"],
      stderr: "",
      exitCode: 0,
    });
  });

  test("a preload does not see NODE_UNIQUE_ID", async () => {
    const job = {
      "job.js": `${exitBehindDisconnect} process.send("ready");`,
      "preload.js": `console.log("NODE_UNIQUE_ID" in process.env);`,
    };
    expect(
      await runWorker(`worker.once("message", () => worker.disconnect());`, job, { execArgv: ["-r", "./preload.js"] }),
    ).toEqual({
      stdout: ["false", "online, ready, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  // The primary closes the channel without the request of worker.disconnect(), as a primary that dies does.
  test("a worker that waits for a timer exits when its primary closes the channel", async () => {
    const job = {
      "job.js": `${exitBehindDisconnect}
      const timer = setTimeout(() => console.log("the timer ran"), 60_000);
      process.on("exit", code => console.log("worker: exit " + code));
      process.send("ready");`,
    };
    expect(await runWorker(`worker.once("message", () => worker.process.disconnect());`, job)).toEqual({
      stdout: ["worker: exit 0", "online, ready, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test("what the worker starts is no worker", async () => {
    const job = {
      "job.js": `${exitBehindDisconnect}
      const isWorker = 'console.log("NODE_UNIQUE_ID" in process.env)';
      const spawned = Bun.spawnSync({ cmd: [process.execPath, "-e", isWorker] }).stdout.toString().trim();
      const forked = require("node:child_process").spawnSync(process.execPath, ["-e", isWorker]).stdout.toString().trim();
      const { Worker, isMainThread, parentPort } = require("node:worker_threads");
      if (isMainThread) {
        new Worker(__filename).once("message", thread => process.send([spawned, forked, ...thread].join(", ")));
      } else {
        parentPort.postMessage([spawned, forked, require("node:cluster").isPrimary]);
      }`,
    };
    // Of the main thread, then of a Worker: a Bun.spawn child, a child_process child, and the Worker's cluster.isPrimary.
    expect(await runWorker(`worker.once("message", () => worker.disconnect());`, job)).toEqual({
      stdout: ["online, false, false, false, false, true, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test.skipIf(!isLinux)("Bun.serve() in a worker still shares its port", async () => {
    const job = {
      "job.js": `${exitBehindDisconnect}
      const first = Bun.serve({ port: 0, fetch: () => new Response("first") });
      const second = Bun.serve({ port: first.port, fetch: () => new Response("second") });
      process.send(first.port === second.port);
      first.stop(true);
      second.stop(true);`,
    };
    expect(await runWorker(`worker.once("message", () => worker.disconnect());`, job)).toEqual({
      stdout: ["online, true, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test("a worker has the listeners of its set-up, and cluster.worker hears a message first", async () => {
    const job = {
      "job.js": `${exitBehindDisconnect}
      const { worker } = require("node:cluster");
      console.log(JSON.stringify([worker.eventNames(), process.listenerCount("message"), process.listenerCount("disconnect")]));
      const heard = [];
      process.on("message", () => heard.push("process"));
      worker.on("message", () => heard.push("cluster.worker"));
      process.on("message", () => process.send(heard.join(", ")));`,
    };
    expect(await runWorker(`worker.send("a"); worker.once("message", () => worker.disconnect());`, job)).toEqual({
      stdout: ["[[],1,1]", "online, cluster.worker, process, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test("a worker that only listens for 'disconnect' hears the request of the primary", async () => {
    const job = {
      "job.js": `${exitBehindDisconnect} process.on("disconnect", () => console.log("worker: disconnect"));`,
    };
    expect(await runWorker(`worker.once("online", () => worker.disconnect());`, job)).toEqual({
      stdout: ["worker: disconnect", "online, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test("a preload that waits for its server to listen gets the answer of the primary", async () => {
    const job = {
      "job.js": `${exitBehindDisconnect} process.send("ready");`,
      "preload.mjs": `import { createServer } from "node:http";
      const server = createServer();
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      console.log(server.listening);`,
    };
    const act = `worker.once("message", () => worker.disconnect());`;
    expect(await runWorker(act, job, { execArgv: ["--import", "./preload.mjs"] })).toEqual({
      stdout: ["true", "online, ready, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test("a preload that waits for a message gets it", async () => {
    const job = {
      "job.js": `${exitBehindDisconnect} process.send("ready");`,
      "preload.mjs": `import { once } from "node:events";
      console.log((await once(process, "message"))[0]);`,
    };
    const act = `worker.send("for the preload"); worker.once("message", () => worker.disconnect());`;
    expect(await runWorker(act, job, { execArgv: ["--import", "./preload.mjs"] })).toEqual({
      stdout: ["for the preload", "online, ready, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test("a preload that waits for a message on cluster.worker gets it", async () => {
    const job = {
      "job.js": `${exitBehindDisconnect} process.send("ready");`,
      "preload.mjs": `import cluster from "node:cluster";
      import { once } from "node:events";
      console.log((await once(cluster.worker, "message"))[0]);`,
    };
    const act = `worker.send("for the preload"); worker.once("message", () => worker.disconnect());`;
    expect(await runWorker(act, job, { execArgv: ["--import", "./preload.mjs"] })).toEqual({
      stdout: ["for the preload", "online, ready, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test.each([
    ["imports it", `() => import(require("node:url").pathToFileURL(process.argv[1]).href)`],
    ["wraps the one of Bun", `function () { return runMain.apply(this, arguments); }`],
  ])("an entry point gets what was sent before it when a Module.runMain of a preload %s", async (_, override) => {
    const job = {
      "job.mjs": `import { exitBehindDisconnect } from "./imported.mjs";
      exitBehindDisconnect();
      process.on("message", message => console.log(message));`,
      ...imported,
      "preload.js": `const Module = require("node:module");
      const { runMain } = Module;
      Module.runMain = ${override};`,
    };
    const act = `worker.send("a"); worker.send("b"); worker.disconnect();`;
    expect(await runWorker(act, job, { execArgv: ["-r", "./preload.js"] })).toEqual({
      stdout: ["a", "b", "online, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test("a forked child is no worker for a NODE_UNIQUE_ID of its own .env file", async () => {
    using dir = tempDir("cluster-id-of-env-file", {
      "parent.js": `
      const child = require("node:child_process").fork("./child.js", { cwd: __dirname + "/sub" });
      child.on("message", message => {
        console.log(message);
        child.disconnect();
      });`,
      "sub/.env": `NODE_UNIQUE_ID=7\n`,
      "sub/child.js": `process.send(process.env.NODE_UNIQUE_ID + ", " + process.listenerCount("disconnect"));`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "7, 0\n", stderr: "", exitCode: 0 });
  });

  test("a worker in a preload that waits for a timer exits when its primary closes the channel", async () => {
    const job = {
      "job.js": `console.log("the entry point ran");`,
      "preload.mjs": `${exitBehindDisconnect}
      process.on("exit", code => console.log("worker: exit " + code));
      await new Promise(resolve => setTimeout(resolve, 60_000));`,
    };
    const act = `worker.once("online", () => worker.process.disconnect());`;
    expect(await runWorker(act, job, { execArgv: ["--import", "./preload.mjs"] })).toEqual({
      stdout: ["worker: exit 0", "online, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test("a worker whose entry point does not load still hears the request of the primary", async () => {
    const job = {
      "job.js": `this is not JavaScript (`,
      "preload.js": `process.on("uncaughtException", () => {});
      ${whenDisconnected}
      disconnected.then(() => console.log(process.connected));`,
    };
    const act = `worker.once("online", () => worker.disconnect());`;
    expect(await runWorker(act, job, { execArgv: ["-r", "./preload.js"] })).toEqual({
      stdout: ["false", "online, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });
});

test.skipIf(isWindows).concurrent("a worker keeps a net.Server for an entry point that is still loading", async () => {
  const send = `
  worker.send("before");
  const server = require("node:net").createServer().listen(0, "127.0.0.1", () => {
    worker.send("server", server, () => server.close());
    worker.send("behind");
    worker.disconnect();
  });`;
  const job = {
    "job.mjs": `import { exitBehindDisconnect } from "./imported.mjs";
    exitBehindDisconnect();
    process.on("message", (message, handle) => {
      console.log(message);
      handle?.close();
    });`,
    ...imported,
  };
  expect(await runWorker(send, job)).toEqual({
    stdout: ["before", "server", "behind", "online, disconnect, exit 0"],
    stderr: "",
    exitCode: 0,
  });
});

test.skipIf(isWindows).concurrent("a worker keeps a net.Socket for an entry point that is still loading", async () => {
  const send = `
  worker.send("before");
  const net = require("node:net");
  const server = net.createServer(socket => {
    server.close();
    worker.send("socket", socket);
    worker.send("behind");
    worker.disconnect();
  });
  server.listen(0, "127.0.0.1", () => {
    net.connect(server.address().port, "127.0.0.1").on("data", data => events.unshift(String(data)));
  });`;
  const job = {
    "job.mjs": `import { exitBehindDisconnect } from "./imported.mjs";
    exitBehindDisconnect();
    process.on("message", (message, handle) => {
      console.log(message);
      handle?.end("written by the worker");
    });`,
    ...imported,
  };
  expect(await runWorker(send, job)).toEqual({
    stdout: ["before", "socket", "behind", "written by the worker, online, disconnect, exit 0"],
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent.each([
  ["a message", "undefined", "undefined"],
  ["a message with a handle", "server", "Server"],
])("an 'internalMessage' does not wait for a 'message' listener: %s", async (_, handle, received) => {
  const send = `
  const server = require("node:net").createServer().listen(0, "127.0.0.1", () => {
    worker.send({ cmd: "NODE_example" }, ${handle}, () => server.close());
  });`;
  const job = {
    "job.js": `${exitBehindDisconnect}
    const timeout = setTimeout(() => process.exit(1), 120_000);
    process.on("internalMessage", (message, handle) => {
      if (message.cmd !== "NODE_example") return;
      console.log(String(handle?.constructor.name));
      clearTimeout(timeout);
      handle?.close();
      process.disconnect();
    });`,
  };
  const result = await runWorker(send, job);
  // node:net loads node:cluster. On Windows its 'online' can still wait behind the ack when the worker leaves.
  result.stdout = result.stdout.map(line => line.replace("online, ", ""));
  expect(result).toEqual({ stdout: [received, "disconnect, exit 0"], stderr: "", exitCode: 0 });
});

test.concurrent("a worker whose primary closed the channel exits when it loads node:cluster", async () => {
  const job = {
    "job.js": `${whenDisconnected}
    disconnected.then(() => require("node:http").createServer().listen(0, "127.0.0.1"));`,
  };
  expect(await runWorker(`worker.process.disconnect();`, job)).toEqual({
    stdout: ["disconnect, exit 0"],
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent.each([
  ["before", `require("node:cluster");`],
  ["by listen()", ``],
])("http.Server.listen() binds nothing in a disconnected worker, node:cluster loaded %s", async (_, load) => {
  const job = {
    "job.js": `${load}
    process.once("disconnect", () => {
      const { createServer } = require("node:http");
      const exclusive = createServer().listen({ port: 0, host: "127.0.0.1", exclusive: true });
      const shared = createServer().listen(0, "127.0.0.1");
      console.log("exclusive: " + exclusive.listening + ", shared: " + shared.listening);
      exclusive.close();
      if (shared.listening) shared.close();
    });
    process.send("ready");`,
  };
  const { stdout, stderr, exitCode } = await runWorker(`worker.once("message", () => worker.disconnect());`, job);
  expect({ first: stdout[0], stderr, exitCode }).toEqual({
    first: "exclusive: true, shared: false",
    stderr: "",
    exitCode: 0,
  });
});

describe.skipIf(isWindows).concurrent("a send() without a callback that the other end never took", () => {
  const leaves = {
    "job.js": `
    require("node:cluster");
    process.once("disconnect", () => require("node:fs").writeFileSync("left", ""));
    process.send("ready");`,
  };
  const send = `worker.once("message", () => {
    worker.disconnect();
    while (!fs.existsSync("left"));
    worker.send("lost");
  });`;

  test("is no 'error' if nobody listens on the worker", async () => {
    expect(await runWorker(send, leaves)).toEqual({
      stdout: ["online, ready, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });

  test("is an 'error' for a listener on the worker", async () => {
    expect(await runWorker(`worker.on("error", err => events.push(err.code)); ${send}`, leaves)).toEqual({
      stdout: ["online, ready, EPIPE, disconnect, exit 0"],
      stderr: "",
      exitCode: 0,
    });
  });
});

test("disconnect() on a cluster.Worker built around a plain object does not abort", async () => {
  // `kHandle` is a private symbol that only `cluster.fork()` sets, so a
  // `cluster.Worker({ process })` built around a plain object (how Node's own
  // tests mock workers) hands `undefined` to the native `sendHelper` binding.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const cluster = require("node:cluster");
        const fake = { on() {}, disconnect() {}, kill() {}, send() { return false; } };
        const worker = new cluster.Worker({ process: fake });
        const returned = worker.disconnect();
        console.log("returned self:", returned === worker);
      `,
    ],
    env: bunEnv,
    // Inherited so that on regression the child's abort output reaches the
    // runner log instead of filling an unread pipe.
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "returned self: true", exitCode: 0 });
});

// cluster._getServer() copies every key of its options into the worker's queryServer message.
// Node compares `ack` and `addressType` with ===, so each of these queries binds IPv4 and gets a handle.
const malformedQueryFixture = `
const cluster = require("node:cluster");
const fs = require("node:fs");

// Under SCHED_NONE the primary binds the address itself, which is where it reads addressType.
cluster.schedulingPolicy = cluster.SCHED_NONE;

if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", reply => {
    // If it were treated as a pipe (addressType -1), "127.0.0.1" would be a unix socket in the cwd.
    console.log(JSON.stringify({ ...reply, unixSocket: fs.existsSync("127.0.0.1") }));
    worker.kill();
    process.exit(0);
  });
  worker.on("exit", (code, signal) => {
    console.error("worker exited before the primary answered (" + code + ", " + signal + ")");
    process.exit(1);
  });
} else {
  const query = { address: "127.0.0.1", port: 0, addressType: 4, fd: -1, ...JSON.parse(process.env.MALFORMED) };
  cluster._getServer({ once() {} }, query, (errno, handle) => {
    process.send({ errno, handle: handle != null });
  });
}
`;

test.concurrent.each([{ ack: {} }, { addressType: {} }, { addressType: false }])(
  "primary handles %j in a worker's queryServer message like node",
  async malformed => {
    using dir = tempDir("cluster-malformed-query", { "fixture.js": malformedQueryFixture });
    const { stdout, stderr, exitCode } = await bunRun(joinP(String(dir), "fixture.js"), {
      MALFORMED: JSON.stringify(malformed),
    });
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: JSON.stringify({ errno: 0, handle: true, unixSocket: false }),
      stderr: "",
      exitCode: 0,
    });
  },
);

test.skipIf(isWindows).concurrent.each(["SCHED_RR", "SCHED_NONE"])(
  "%s: the primary outlives anything a worker writes on its channel",
  async POLICY => {
    using dir = tempDir("cluster-malformed-lines", {
      "main.js": `
const cluster = require("node:cluster");
const fs = require("node:fs");

cluster.schedulingPolicy = cluster[process.env.POLICY];

if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", message => {
    console.log(message);
    worker.kill();
  });
} else {
  const values = [null, true, 1.5, -1, 70000, 1e10, "x", [], {}, { toString: 1, valueOf: 1 }];
  const lines = [...values];
  for (const act of [...values, "valueOf", "toString", "constructor", "__proto__", "__defineGetter__"]) lines.push({ act });
  for (const act of ["listening", "close", "online", "queryServer"]) {
    lines.push({ act });
    for (const sharedOnly of act === "queryServer" ? [undefined, true] : [undefined]) {
      for (const value of values) {
        lines.push({ act, address: value, port: -1, addressType: -1, fd: -1, sharedOnly });
        for (const field of ["address", "port", "addressType", "fd", "flags", "index", "backlog", "key", "seq", "ack"]) {
          lines.push({ act, address: "127.0.0.1", port: 0, addressType: 4, fd: -1, sharedOnly, [field]: value });
        }
      }
    }
  }
  // An internal message is a line of JSON after a 0x02 byte, and fork() puts the channel at descriptor 3.
  const bytes = Buffer.from(lines.map(line => "\\x02" + JSON.stringify(line) + "\\n").join(""));
  for (let offset = 0; offset < bytes.length; ) {
    try {
      offset += fs.writeSync(3, bytes, offset);
    } catch (err) {
      if (err.code !== "EAGAIN") throw err;
    }
  }
  process.send("the primary read " + lines.length + " lines");
}
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.js"],
      env: { ...bunEnv, POLICY },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr }).toEqual({ stdout: "the primary read 579 lines", stderr: "" });
    expect(exitCode).toBe(0);
  },
);

test.concurrent.each(["SCHED_RR", "SCHED_NONE"])(
  "%s: a worker's server that is closed before the primary answers listen() emits 'close' and never listens",
  async POLICY => {
    using dir = tempDir("cluster-close-before-answer", {
      "main.mjs": `
import cluster from "node:cluster";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

const keys = { cert: process.env.CERT, key: process.env.KEY };
cluster.schedulingPolicy = cluster[process.env.POLICY];

function openFds() {
  let count = 0;
  for (let fd = 0; fd < 256; fd++) {
    try {
      fs.fstatSync(fd);
      count++;
    } catch {}
  }
  return count;
}

if (cluster.isPrimary) {
  const worker = cluster.fork();
  await once(worker, "online");
  const before = openFds();
  worker.send("go");
  for (const line of (await once(worker, "message"))[0]) console.log(line);
  console.log("descriptors left in the primary:", openFds() - before);
  worker.kill();
} else {
  await once(process, "message");
  const servers = {
    net: () => net.createServer(),
    http: () => http.createServer(),
    https: () => https.createServer(keys),
    tls: () => tls.createServer(keys),
  };
  const cases = {
    "listen(0), close(cb)"(server, callback) {
      server.listen(0).close(callback);
    },
    "listen(0, host), close(cb)"(server, callback) {
      server.listen(0, "127.0.0.1").close(callback);
    },
    "listen({ signal }), abort()"(server) {
      const controller = new AbortController();
      server.listen({ port: 0, signal: controller.signal });
      controller.abort();
    },
    "listen({ signal }) with an aborted signal"(server) {
      server.listen({ port: 0, signal: AbortSignal.abort() });
    },
    "listen(0), close(cb), listen(0)"(server, callback) {
      server.listen(0).close(callback).listen(0);
    },
  };
  const lines = [];
  for (const name of process.env.SERVERS.split(",")) {
    for (const [label, run] of Object.entries(cases)) {
      const server = servers[name]();
      const events = [];
      for (const event of ["listening", "close", "error"]) server.on(event, () => events.push(event));
      const closed = once(server, "close");
      run(server, err => events.push("callback " + err?.code));
      await closed;
      // The primary answers in order, so once it has answered this one, it has answered the server above.
      const next = net.createServer().listen(0);
      await once(next, "listening");
      lines.push(name + ": " + label + ": " + events.join(", "));
      for (const open of [next, server]) if (open.listening) await once(open.close(), "close");
    }
  }
  process.send(lines);
}
`,
    });
    // On Windows a worker's http server binds its own port and doesn't ask the primary.
    const servers = isWindows ? ["net", "tls"] : ["net", "http", "https", "tls"];
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.mjs"],
      env: { ...bunEnv, POLICY, CERT: tlsCerts.cert, KEY: tlsCerts.key, SERVERS: servers.join(",") },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().split("\n"), stderr }).toEqual({
      stdout: [
        ...servers.flatMap(name => [
          `${name}: listen(0), close(cb): close, callback ERR_SERVER_NOT_RUNNING`,
          `${name}: listen(0, host), close(cb): close, callback ERR_SERVER_NOT_RUNNING`,
          `${name}: listen({ signal }), abort(): close`,
          `${name}: listen({ signal }) with an aborted signal: close`,
          `${name}: listen(0), close(cb), listen(0): close, callback ERR_SERVER_NOT_RUNNING, listening`,
        ]),
        "descriptors left in the primary: 0",
      ],
      stderr: "",
    });
    expect(exitCode).toBe(0);
  },
);

const listeningPayloadFixture = `
const cluster = require("node:cluster");

const targets = JSON.parse(process.env.TARGETS);

if (cluster.isPrimary) {
  const payloads = [];
  const { promise, resolve, reject } = Promise.withResolvers();
  const worker = cluster.fork();

  cluster.on("listening", (listeningWorker, address) => {
    if (listeningWorker !== worker) {
      reject(new Error("'listening' came from an unexpected worker"));
      return;
    }
    payloads.push({ address: address.address, addressType: address.addressType, port: address.port });
    if (payloads.length === targets.length) resolve();
  });
  worker.on("error", reject);
  worker.on("exit", (code, signal) => {
    reject(new Error("worker exited before it finished listening (" + code + ", " + signal + ")"));
  });

  promise.then(
    () => {
      console.log(JSON.stringify(payloads));
      worker.kill();
      process.exit(0);
    },
    error => {
      console.error(error);
      process.exit(1);
    },
  );
} else {
  const { createServer } = require("node:" + process.env.MODULE);

  (async () => {
    for (const target of targets) {
      const server = createServer(() => {});
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        if (target.path) server.listen(target.path, resolve);
        else if (target.host === null) server.listen(0, resolve);
        else server.listen(0, target.host, resolve);
      });
    }
  })().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
`;

test.each(["net", "http"])("cluster 'listening' reports the address a %s server bound", async moduleName => {
  const dir = tempDirWithFiles("cluster-listening", { "fixture.js": listeningPayloadFixture });
  const targets: ({ host: string | null } | { path: string })[] = [{ host: "127.0.0.1" }, { host: null }];
  if (isIPv6()) targets.push({ host: "::1" });
  if (!isWindows) targets.push({ path: joinP(dir, `${moduleName}.sock`) });

  const { stdout } = await bunRun(joinP(dir, "fixture.js"), { MODULE: moduleName, TARGETS: JSON.stringify(targets) });
  const payloads = JSON.parse(stdout);

  expect(payloads).toEqual(
    targets.map(target =>
      "path" in target
        ? { address: target.path, addressType: -1, port: -1 }
        : {
            address: target.host,
            addressType: target.host?.includes(":") ? 6 : 4,
            port: expect.any(Number),
          },
    ),
  );
  for (const [i, target] of targets.entries()) {
    if (!("path" in target)) expect(payloads[i].port).toBeWithin(1, 65536);
  }
});

// Node registers the listen() callback before the worker's own 'listening' listener that notifies
// the primary. So the callback still sees worker.state 'online', and the primary receives what the
// callback sends before cluster emits 'listening'.
const listenCallbackOrderFixture = `
const cluster = require("node:cluster");

if (cluster.isPrimary) {
  const order = [];
  const worker = cluster.fork();
  const done = () => {
    if (order.length < 2) return;
    console.log(JSON.stringify(order));
    worker.kill();
    process.exit(0);
  };
  worker.on("message", message => {
    order.push("callback:" + message.state);
    done();
  });
  cluster.on("listening", () => {
    order.push("cluster:listening");
    done();
  });
  worker.on("exit", (code, signal) => {
    console.error("worker exited before it finished listening (" + code + ", " + signal + ")");
    process.exit(1);
  });
} else {
  const { createServer } = require("node:" + process.env.MODULE);
  createServer(() => {}).listen(0, () => process.send({ state: cluster.worker.state }));
}
`;

test.each(["net", "http"])(
  "a %s server's listen() callback runs before the worker reports 'listening'",
  async moduleName => {
    const dir = tempDirWithFiles("cluster-listen-callback", { "fixture.js": listenCallbackOrderFixture });
    const { stdout, stderr, exitCode } = await bunRun(joinP(dir, "fixture.js"), { MODULE: moduleName });
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: JSON.stringify(["callback:online", "cluster:listening"]),
      stderr: "",
      exitCode: 0,
    });
  },
);

test("round-robin worker connection socket has connecting=false and remoteAddress synchronously", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");

if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", m => {
    console.log(JSON.stringify(m));
    worker.kill();
    process.exit(0);
  });
  cluster.on("listening", (w, address) => {
    net.connect(address.port, "127.0.0.1").on("error", () => {});
  });
} else {
  net
    .createServer(socket => {
      process.send({
        connecting: socket.connecting,
        readyState: socket.readyState,
        remote: typeof socket.remoteAddress,
      });
      socket.end();
    })
    .listen(0, "127.0.0.1");
}
`,
  });
  const { stdout } = await bunRun(joinP(dir, "main.ts"), bunEnv);
  const m = JSON.parse(stdout.trim());
  expect(m.connecting).toBe(false);
  expect(m.readyState).toBe("open");
  expect(m.remote).toBe("string");
});

test("round-robin: primary never consumes accepted-socket bytes before handoff", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");

const N = 20;
if (cluster.isPrimary) {
  const worker = cluster.fork();
  let got = 0;
  worker.on("message", m => {
    console.log(m);
    if (++got === N) {
      worker.kill();
      process.exit(0);
    }
  });
  cluster.on("listening", (w, address) => {
    for (let i = 0; i < N; i++) {
      const c = net.connect(address.port, "127.0.0.1", () => {
        c.write("MAGIC-" + i + "-" + "x".repeat(4096));
        c.end();
      });
      c.on("error", () => {});
    }
  });
} else {
  net
    .createServer(sock => {
      let buf = "";
      sock.on("data", d => (buf += d));
      sock.on("end", () => process.send(buf.slice(0, 20) + " " + buf.length));
    })
    .listen(0, "127.0.0.1");
}
`,
  });
  const { stdout } = await bunRun(joinP(dir, "main.ts"), bunEnv);
  const lines = stdout.trim().split("\n").sort();
  expect(lines.length).toBe(20);
  for (const line of lines) {
    expect(line).toMatch(/^MAGIC-\d+-x+ 41\d\d$/);
  }
});

test("TLS cluster worker under SCHED_RR listens on a shared handle and completes handshakes", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "cert.pem": tlsCerts.cert,
    "key.pem": tlsCerts.key,
    "main.ts": `
const cluster = require("node:cluster");
const tls = require("node:tls");
const fs = require("node:fs");
const path = require("node:path");
const key = fs.readFileSync(path.join(__dirname, "key.pem"));
const cert = fs.readFileSync(path.join(__dirname, "cert.pem"));

if (cluster.isPrimary) {
  const w1 = cluster.fork();
  const w2 = cluster.fork();
  const ports = new Set();
  let listening = 0;
  for (const w of [w1, w2]) {
    w.on("message", msg => {
      if (!msg || !msg.listenError) return;
      const e = msg.listenError;
      console.log("worker listen error:", e.code, e.errno, e.syscall, e.msg);
      w1.kill();
      w2.kill();
      process.exit(1);
    });
  }
  cluster.on("listening", (w, address) => {
    ports.add(address.port);
    if (++listening !== 2) return;
    console.log("distinct ports:", ports.size);
    const port = address.port;
    const c = tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false }, () => {
      c.write("hi");
    });
    c.setEncoding("utf8");
    c.on("data", d => {
      console.log("reply:", d);
      c.end();
      w1.kill();
      w2.kill();
      process.exit(0);
    });
    c.on("error", e => {
      console.log("client error:", e.code);
      process.exit(1);
    });
  });
} else {
  const server = tls.createServer({ key, cert }, socket => {
    socket.on("data", d => socket.end("echo:" + d));
  });
  server.on("error", e =>
    process.send({ listenError: { code: e.code, errno: e.errno, syscall: e.syscall, msg: e.message } }),
  );
  server.listen(0);
}
`,
  });
  const { stdout } = await bunRun(joinP(dir, "main.ts"), bunEnv);
  expect(stdout).toContain("distinct ports: 1");
  expect(stdout).toContain("reply: echo:hi");
}, 30_000);

test("plain worker listening on a key already owned by a TLS shared-only handle fails with EINVAL", async () => {
  const dir = tempDirWithFiles("bun-test", {
    "cert.pem": tlsCerts.cert,
    "key.pem": tlsCerts.key,
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
const tls = require("node:tls");
const fs = require("node:fs");
const path = require("node:path");
const key = fs.readFileSync(path.join(__dirname, "key.pem"));
const cert = fs.readFileSync(path.join(__dirname, "cert.pem"));

if (cluster.isPrimary) {
  const tlsWorker = cluster.fork({ ROLE: "tls" });
  cluster.once("listening", () => {
    const netWorker = cluster.fork({ ROLE: "net" });
    netWorker.on("message", msg => {
      console.log("net listen error code:", msg.code, msg.msg);
      tlsWorker.kill();
      netWorker.kill();
      process.exit(0);
    });
  });
} else if (process.env.ROLE === "tls") {
  tls.createServer({ key, cert }, () => {}).listen(0);
} else {
  const server = net.createServer(() => {});
  server.on("error", err => process.send({ code: err.code, msg: err.message }));
  server.listen(0);
}
`,
  });
  const { stdout } = await bunRun(joinP(dir, "main.ts"), bunEnv);
  expect(stdout).toContain("net listen error code: EINVAL");
  expect(stdout).toContain("http, https and TLS cluster workers cannot share the same address:port with a net worker");
}, 30_000);

test.skipIf(isWindows)(
  "SCHED_NONE listen({fd:2}) fails EINVAL like node and does not close the primary's stderr",
  async () => {
    const dir = tempDirWithFiles("bun-test", {
      "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
const fs = require("node:fs");

cluster.schedulingPolicy = cluster.SCHED_NONE;

if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", m => {
    console.log("worker error code:", m.code);
    worker.disconnect();
  });
  cluster.on("exit", () => {
    try {
      fs.fstatSync(2);
      console.log("stderr open: true");
    } catch (e) {
      console.log("stderr open: false");
    }
    process.exit(0);
  });
} else {
  const server = net.createServer(() => {});
  server.on("error", err => {
    process.send({ code: err.code });
  });
  server.listen({ fd: 2 });
}
`,
    });
    const { stdout } = await bunRun(joinP(dir, "main.ts"), bunEnv);
    expect(stdout).toContain("worker error code: EINVAL");
    expect(stdout).toContain("stderr open: true");
  },
);

test.skipIf(isWindows)("dgram bind({ fd }) on a stream socket doesn't close the primary's server", async () => {
  using dir = tempDir("cluster-dgram-stream-fd", {
    "main.ts": `
const cluster = require("node:cluster");
const dgram = require("node:dgram");
const net = require("node:net");

if (cluster.isPrimary) {
  const tcp = net.createServer().listen(0, "127.0.0.1", () => {
    const { port } = tcp.address();
    const worker = cluster.fork();
    worker.on("message", m => {
      console.log("worker error code:", m.code);
      const probe = net.connect(port, "127.0.0.1");
      probe.on("connect", () => { console.log("probe: connected"); probe.destroy(); finish(); });
      probe.on("error", err => { console.log("probe:", err.code); finish(); });
    });
    function finish() {
      worker.kill();
      worker.on("exit", () => process.exit(0));
    }
    worker.send({ fd: tcp._handle.fd });
  });
} else {
  process.on("message", ({ fd }) => {
    const socket = dgram.createSocket("udp4");
    socket.on("listening", () => process.send({ code: "listening" }));
    socket.on("error", err => process.send({ code: err.code }));
    socket.bind({ fd });
  });
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr }).toEqual({
    stdout: "worker error code: EINVAL\nprobe: connected",
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

test.skipIf(isWindows)("dgram worker releases a shared fd it failed to adopt", async () => {
  using dir = tempDir("cluster-dgram-adopt-fail", {
    "main.ts": `
const cluster = require("node:cluster");
const dgram = require("node:dgram");
const { once } = require("node:events");
const fs = require("node:fs");

if (cluster.isPrimary) {
  const parentClosed = once(process.stdin.resume(), "end");
  const worker = cluster.fork();
  worker.on("message", async m => {
    console.log("worker error code:", m.code);
    await parentClosed;
    // The port is free once both processes have closed their copy.
    const probe = dgram.createSocket("udp4");
    probe.on("listening", () => { console.log("probe: listening"); probe.close(finish); });
    probe.on("error", err => { console.log("probe:", err.code); finish(); });
    probe.bind(Number(process.env.PORT), "127.0.0.1");
  });
  function finish() {
    worker.kill();
    worker.on("exit", () => process.exit(0));
  }
} else {
  // A worker can adopt any datagram socket the primary shares, so point the handle at a regular file to make it fail.
  const getServer = cluster._getServer;
  cluster._getServer = (socket, options, callback) =>
    getServer(socket, options, (err, handle) => {
      if (handle) handle.sharedFd = fs.openSync(__filename, "r");
      callback(err, handle);
    });
  const socket = dgram.createSocket("udp4");
  socket.on("listening", () => process.send({ code: "listening" }));
  socket.on("error", err => process.send({ code: err.code }));
  socket.bind({ fd: 3 });
}
`,
  });
  const udp = await Bun.udpSocket({ hostname: "127.0.0.1", port: 0 });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: { ...bunEnv, PORT: String(udp.port) },
    cwd: String(dir),
    // Becomes fd 3 in the primary.
    stdio: ["pipe", "pipe", "pipe", (udp as typeof udp & { fd: number }).fd],
  });
  // Close this process's copy, which would otherwise keep the port bound.
  udp.close();
  await proc.stdin.end();
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr }).toEqual({
    stdout: "worker error code: ENOTSOCK\nprobe: listening",
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

test.skipIf(isWindows)("a second listen({ fd }) on an fd that a handle already owns fails with EEXIST", async () => {
  using dir = tempDir("cluster-fd-held", {
    "main.ts": `
const cluster = require("node:cluster");
const fs = require("node:fs");
const net = require("node:net");

cluster.schedulingPolicy = cluster.SCHED_NONE;

if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", second => {
    console.log("second listen:", second);
    try {
      fs.fstatSync(3);
      console.log("primary's fd: open");
    } catch (err) {
      console.log("primary's fd:", err.code);
    }
    worker.kill();
    worker.on("exit", () => process.exit(0));
  });
} else {
  net.createServer().listen({ fd: 3 }, () => {
    const second = net.createServer();
    second.on("listening", () => process.send("listening"));
    second.on("error", err => process.send(err.code));
    second.listen({ fd: 3 });
  });
}
`,
  });
  using listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    // Becomes fd 3 in the primary.
    stdio: ["ignore", "pipe", "pipe", (listener as typeof listener & { fd: number }).fd],
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr }).toEqual({
    stdout: "second listen: EEXIST\nprimary's fd: open",
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

test.skipIf(isWindows).concurrent.each(["server.close()", "process.disconnect()"])(
  "an http worker's listen({ fd }) gets EEXIST for the primary's own http listener, which outlives the worker's %s",
  async LEAVE => {
    using dir = tempDir("cluster-fd-http", {
      "main.js": `
const cluster = require("node:cluster");
const fs = require("node:fs");
const http = require("node:http");
const { once } = require("node:events");

function socketFds() {
  const fds = [];
  for (let fd = 3; fd < 256; fd++) {
    try {
      if (fs.fstatSync(fd).isSocket()) fds.push(fd);
    } catch {}
  }
  return fds;
}
function get(port) {
  return new Promise(resolve => {
    http
      .get({ port, host: "127.0.0.1", agent: false }, res => {
        let body = "";
        res.on("data", chunk => (body += chunk)).on("end", () => resolve(body));
      })
      .on("error", err => resolve(err.code));
  });
}

if (cluster.isPrimary) {
  const before = socketFds();
  const server = http.createServer((req, res) => res.end("primary")).listen(0, "127.0.0.1", async () => {
    const { port } = server.address();
    const worker = cluster.fork({ FD: socketFds().find(fd => !before.includes(fd)) });
    console.log("worker:", (await once(worker, "message"))[0]);
    console.log("client:", await get(port));
    worker.send("leave");
    await once(worker, process.env.LEAVE === "server.close()" ? "message" : "disconnect");
    console.log("client after the worker left:", await get(port));
    console.log("listening:", server.listening);
    const file = fs.openSync(__filename, "r");
    await new Promise(resolve => server.close(resolve));
    console.log("a file opened before the primary's close() is a file:", fs.fstatSync(file).isFile());
    console.log("client after the primary's close():", await get(port));
    // One that disconnected ends by itself, and LeakSanitizer complains if it is killed on the way.
    if (worker.isConnected()) worker.kill();
  });
} else {
  const server = http.createServer((req, res) => res.end("worker"));
  server.on("error", err => process.send(err.code));
  server.listen({ fd: Number(process.env.FD) }, () => process.send("listening"));
  process.on("message", () => {
    if (process.env.LEAVE === "process.disconnect()") process.disconnect();
    else if (server.listening) server.close(() => process.send("closed"));
    else process.send("closed");
  });
}
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.js"],
      env: { ...bunEnv, LEAVE },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().split("\n"), stderr }).toEqual({
      stdout: [
        "worker: EEXIST",
        "client: primary",
        "client after the worker left: primary",
        "listening: true",
        "a file opened before the primary's close() is a file: true",
        "client after the primary's close(): ECONNREFUSED",
      ],
      stderr: "",
    });
    expect(exitCode).toBe(0);
  },
);

const ownedFdFixture = `
const cluster = require("node:cluster");
const dgram = require("node:dgram");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const path = require("node:path");
const tls = require("node:tls");
const { once } = require("node:events");

const keys = { cert: process.env.CERT, key: process.env.KEY };
cluster.schedulingPolicy = cluster[process.env.POLICY];

function socketFds() {
  const fds = [];
  for (let fd = 3; fd < 256; fd++) {
    try {
      if (fs.fstatSync(fd).isSocket()) fds.push(fd);
    } catch {}
  }
  return fds;
}
function readAll(socket, request) {
  return new Promise(resolve => {
    let text = "";
    socket.on("data", chunk => (text += chunk));
    socket.on("close", () => resolve(text.slice(text.indexOf("\\r\\n\\r\\n") + 1).trim()));
    socket.on("error", err => resolve(err.code));
    if (request) socket.write(request);
  });
}
const httpRequest = "GET / HTTP/1.0\\r\\n\\r\\n";

// Each returns a function that asks the owner for "primary" over a new connection.
const owners = {
  async "net.Server"() {
    const server = net.createServer(socket => socket.end("primary")).listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address();
    return () => readAll(net.connect(port, "127.0.0.1"));
  },
  async "http.Server"() {
    const server = http.createServer((req, res) => res.end("primary")).listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address();
    return () => readAll(net.connect(port, "127.0.0.1"), httpRequest);
  },
  async "tls.Server"() {
    const server = tls.createServer(keys, socket => socket.end("primary")).listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address();
    return () => readAll(tls.connect({ port, host: "127.0.0.1", ca: keys.cert }));
  },
  async "unix path"() {
    const file = path.join(process.cwd(), "owner.sock");
    await once(net.createServer(socket => socket.end("primary")).listen(file), "listening");
    return () => readAll(net.connect(file));
  },
  async "Bun.serve"() {
    const { port } = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("primary") });
    return () => readAll(net.connect(port, "127.0.0.1"), httpRequest);
  },
  async "Bun.listen"() {
    const { port } = Bun.listen({ port: 0, hostname: "127.0.0.1", socket: { open: socket => void socket.end("primary"), data() {} } });
    return () => readAll(net.connect(port, "127.0.0.1"));
  },
  async "connected socket"() {
    const server = net.createServer(socket => socket.on("data", () => socket.write("primary"))).listen(0, "127.0.0.1");
    await once(server, "listening");
    const client = net.connect(server.address().port, "127.0.0.1");
    await once(client, "connect");
    return Object.assign(async () => (client.write("x"), String((await once(client, "data"))[0])), { fd: client._handle.fd });
  },
  async "dgram.Socket"() {
    const socket = dgram.createSocket("udp4").bind(0, "127.0.0.1");
    await once(socket, "listening");
    const { port } = socket.address();
    return async () => {
      const sender = dgram.createSocket("udp4");
      sender.send("primary", port, "127.0.0.1", () => sender.close());
      return String((await once(socket, "message"))[0]);
    };
  },
};

function listen(server, fd) {
  return new Promise(resolve => {
    server.on("error", err => resolve(err.code));
    server.listen({ fd }, () => server.close(() => resolve("listening")));
  });
}
const ways = {
  net: fd => listen(net.createServer(), fd),
  http: fd => listen(http.createServer(), fd),
  https: fd => listen(https.createServer(keys), fd),
  tls: fd => listen(tls.createServer(keys), fd),
  dgram: fd =>
    new Promise(resolve => {
      const socket = dgram.createSocket("udp4");
      socket.on("error", err => resolve(err.code));
      socket.bind({ fd }, () => socket.close(() => resolve("listening")));
    }),
};

if (cluster.isPrimary) {
  const worker = cluster.fork();
  await once(worker, "online");
  const before = socketFds();
  const ask = await owners[process.env.OWNER]();
  worker.send(ask.fd ?? socketFds().find(fd => !before.includes(fd)));
  const [lines] = await once(worker, "message");
  for (const line of lines) console.log(line);
  console.log("owner:", await ask());
  worker.disconnect();
  await once(worker, "exit");
  console.log("owner after the worker's exit:", await ask());
  process.exit(0);
} else {
  process.on("message", async fd => {
    const lines = [];
    for (const way of process.env.WAYS.split("|")) lines.push(way + ": " + (await ways[way](fd)));
    process.send(lines);
  });
}
`;

describe.each(["SCHED_RR", "SCHED_NONE"])("%s: a worker can't take a descriptor that the primary uses:", POLICY => {
  const streamWays = ["net", "http", "https", "tls"];
  test.skipIf(isWindows).concurrent.each([
    ["net.Server", streamWays, "EEXIST"],
    ["http.Server", streamWays, "EEXIST"],
    ["tls.Server", streamWays, "EEXIST"],
    ["unix path", streamWays, "EEXIST"],
    ["Bun.serve", streamWays, "EEXIST"],
    ["Bun.listen", streamWays, "EEXIST"],
    ["connected socket", streamWays, "EINVAL"],
    ["dgram.Socket", ["dgram"], "EEXIST"],
  ])("%s", async (OWNER, ways, code) => {
    using dir = tempDir("cluster-fd-owned", { "main.mjs": ownedFdFixture });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.mjs"],
      env: { ...bunEnv, POLICY, OWNER, WAYS: ways.join("|"), CERT: tlsCerts.cert, KEY: tlsCerts.key },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().split("\n"), stderr }).toEqual({
      stdout: [...ways.map(way => `${way}: ${code}`), "owner: primary", "owner after the worker's exit: primary"],
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });
});

test("round-robin: RST-while-queued handle is dropped, not shipped stale", async () => {
  using dir = tempDir("cluster-rst-queued", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", msg => { console.log(msg); worker.kill(); process.exit(0); });
  cluster.on("listening", (_w, addr) => {
    const N = 4;
    let done = 0;
    const clients = [];
    for (let i = 0; i < N; i++) {
      const c = net.connect(addr.port, "127.0.0.1");
      c.on("connect", () => { if (++done === N) setImmediate(rst); });
      c.on("error", () => {});
      clients.push(c);
    }
    function rst() {
      let closed = 0;
      for (const c of clients) { c.once("close", onClosed); c.resetAndDestroy(); }
      function onClosed() {
        if (++closed !== N) return;
        const real = net.connect(addr.port, "127.0.0.1");
        real.on("connect", () => real.write("REAL"));
        real.on("error", e => { console.log("real client error:", e.code); process.exit(1); });
      }
    }
  });
} else {
  const server = net.createServer(sock => {
    sock.on("data", d => { process.send("worker got: " + d.toString()); server.close(); });
    sock.on("error", () => {});
  });
  server.listen(0, "127.0.0.1");
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr }).toEqual({ stdout: "worker got: REAL", stderr: expect.any(String) });
  expect(exitCode).toBe(0);
}, 30_000);

test("round-robin worker closes a server.blockList peer silently, like node", async () => {
  using dir = tempDir("cluster-blocklist", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", m => { console.log(JSON.stringify(m)); worker.disconnect(); });
  cluster.on("listening", (_w, addr) => {
    const c = net.connect(addr.port, "127.0.0.1");
    c.on("error", () => {});
    // The blocked peer is closed by the worker; node emits neither 'connection' nor 'drop' for it.
    c.on("close", () => worker.send("report"));
  });
} else {
  const bl = new net.BlockList();
  bl.addAddress("127.0.0.1");
  const seen = { connection: false, drop: false };
  const server = net.createServer({ blockList: bl }, () => { seen.connection = true; });
  server.on("drop", () => { seen.drop = true; });
  process.on("message", () => server.close(() => process.send({ ...seen, clientClosed: true })));
  server.listen(0, "127.0.0.1");
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr }).toEqual({
    stdout: JSON.stringify({ connection: false, drop: false, clientClosed: true }),
    stderr: expect.any(String),
  });
  expect(exitCode).toBe(0);
}, 30_000);

test("round-robin worker honors server.pauseOnConnect and sets socket._server", async () => {
  using dir = tempDir("cluster-pauseonconnect", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", m => { console.log(JSON.stringify(m)); worker.kill(); process.exit(0); });
  cluster.on("listening", (_w, addr) => {
    const c = net.connect(addr.port, "127.0.0.1", () => c.write("early"));
    c.on("error", () => {});
  });
} else {
  const server = net.createServer({ pauseOnConnect: true }, sock => {
    let earlyData = false;
    sock.once("data", () => { earlyData = true; });
    setImmediate(() => {
      process.send({ paused: sock.isPaused(), earlyData, _server: sock._server === server });
    });
  });
  server.listen(0, "127.0.0.1");
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
    out: { paused: true, earlyData: false, _server: true },
    stderr: expect.any(String),
  });
  expect(exitCode).toBe(0);
}, 30_000);

test("round-robin worker adopts a pauseOnConnect connection without reading from it", async () => {
  using dir = tempDir("cluster-pauseonconnect-bytes", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", m => { console.log(JSON.stringify(m)); worker.kill(); process.exit(0); });
  cluster.on("listening", (_w, addr) => {
    // "early" is in the worker's receive buffer before the write callback runs.
    const c = net.connect(addr.port, "127.0.0.1", () => c.write("early", () => worker.send("written")));
    c.on("error", () => {});
  });
} else {
  let sock, written = false, earlyData = false;
  // The IPC message can be dispatched in the same poll as, and ahead of, the socket's
  // readable event, so report after the poll between two immediates: a handle that
  // reads has consumed "early" by then.
  const report = () => {
    if (!sock || !written) return;
    setImmediate(() => setImmediate(() => {
      process.send({ paused: sock.isPaused(), bytesRead: sock.bytesRead, earlyData, _server: sock._server === server });
    }));
  };
  process.on("message", () => { written = true; report(); });
  const server = net.createServer({ pauseOnConnect: true }, s => {
    sock = s;
    s.once("data", () => { earlyData = true; });
    report();
  });
  server.listen(0, "127.0.0.1");
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
    out: { paused: true, bytesRead: 0, earlyData: false, _server: true },
    stderr: expect.any(String),
  });
  expect(exitCode).toBe(0);
}, 30_000);

test("round-robin accepted socket buffers early bytes until a 'data' listener is attached", async () => {
  using dir = tempDir("cluster-early-bytes", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
if (cluster.isPrimary) {
  const worker = cluster.fork();
  let c;
  worker.on("message", m => {
    if (m === "connected") return c.end("early", () => worker.send("attach"));
    console.log(JSON.stringify(m));
    c.destroy();
    worker.disconnect();
  });
  cluster.on("listening", (_w, addr) => {
    c = net.connect(addr.port, "127.0.0.1");
    c.on("error", () => {});
  });
} else {
  const server = net.createServer(sock => {
    process.once("message", () => {
      const report = result => { sock.destroy(); server.close(); process.send(result); };
      if (sock.readableEnded) return report({ endedBeforeListener: true, data: "" });
      let data = "";
      sock.on("data", d => { data += d; });
      sock.on("end", () => report({ endedBeforeListener: false, data }));
    });
    process.send("connected");
  });
  server.listen(0, "127.0.0.1");
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
    out: { endedBeforeListener: false, data: "early" },
    stderr: expect.any(String),
  });
  expect(exitCode).toBe(0);
}, 30_000);

test("worker listen(0, 'localhost') resolves before querying the primary", async () => {
  using dir = tempDir("cluster-dns", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
if (cluster.isPrimary) {
  const worker = cluster.fork();
  cluster.on("listening", (_w, addr) => {
    console.log(JSON.stringify({ address: addr.address, type: addr.addressType }));
    worker.kill();
    process.exit(0);
  });
} else {
  net.createServer(() => {}).listen(0, "localhost");
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const out = JSON.parse(stdout.trim());
  expect(net.isIP(out.address)).toBeGreaterThan(0);
  expect([4, 6]).toContain(out.type);
  expect(stderr).toEqual(expect.any(String));
  expect(exitCode).toBe(0);
}, 30_000);

test("worker death mid-handoff redistributes the connection to another worker", async () => {
  using dir = tempDir("cluster-mid-handoff", {
    "main.ts": `const cluster = require("node:cluster");
const net = require("node:net");
if (cluster.isPrimary) {
  // One shared round-robin handle on a pre-picked port. "die" registers first, so the first connection
  // is handed to it; it exits on that newconn and the primary must hand the unacked connection to "live".
  const port = ${await reservedPort()};
  const die = cluster.fork({ ROLE: "die", PORT: port });
  die.once("listening", () => {
    const live = cluster.fork({ ROLE: "live", PORT: port });
    let served = false;
    live.on("message", m => { served = true; console.log(m); live.send("close"); });
    live.once("listening", () => {
      const client = net.connect(port, "127.0.0.1", () => client.write("hi"));
      client.on("error", () => {});
      client.on("close", () => { if (!served) { console.log("connection dropped"); live.send("close"); } });
    });
  });
} else if (process.env.ROLE === "die") {
  process.on("internalMessage", m => { if (m.act === "newconn") process.exit(0); });
  net.createServer(() => {}).listen(+process.env.PORT, "127.0.0.1");
} else {
  const server = net.createServer(sock => sock.on("data", d => { process.send("live got: " + d); sock.destroy(); }));
  process.on("message", () => server.close(() => process.disconnect()));
  server.listen(+process.env.PORT, "127.0.0.1");
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr }).toEqual({ stdout: "live got: hi", stderr: expect.any(String) });
  expect(exitCode).toBe(0);
}, 30_000);

test("round-robin newconn reaches the worker's internalMessage listener via the handle slot", async () => {
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/cluster/utils.js#L33-L49
  using dir = tempDir("cluster-handle-slot", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");

if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", m => { console.log(JSON.stringify(m)); worker.kill(); process.exit(0); });
  cluster.on("listening", (_w, addr) => {
    net.connect(addr.port, "127.0.0.1");
  });
} else {
  let reported = false;
  process.on("internalMessage", (msg, handle) => {
    if (msg && msg.act === "newconn" && !reported) {
      reported = true;
      process.send({
        hasDollarFd: "$fd" in msg,
        handleIsObject: typeof handle === "object" && handle !== null,
        handleHasFd: typeof handle?.fd === "number",
      });
    }
  });
  net.createServer(() => {}).listen(0, "127.0.0.1");
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), joinP(String(dir), "main.ts")],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout.trim())).toEqual({ hasDollarFd: false, handleIsObject: true, handleHasFd: true });
  expect(exitCode).toBe(0);
});

test("cluster child send() clones and stamps cmd:NODE_CLUSTER", async () => {
  using dir = tempDir("cluster-send-shape", {
    "main.ts": `
const cluster = require("node:cluster");
if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", m => { console.log(JSON.stringify(m)); worker.kill(); process.exit(0); });
} else {
  const seen = [];
  const orig = process.send;
  process.send = function (msg, ...rest) { seen.push(msg); return orig.call(this, msg, ...rest); };
  const server = require("node:net").createServer(() => {});
  server.listen(0, "127.0.0.1");
  server.once("listening", () => setImmediate(() => {
    const q = seen.find(m => m && m.act === "queryServer");
    const l = seen.find(m => m && m.act === "listening");
    process.send = orig;
    process.send({ qCmd: q?.cmd, lCmd: l?.cmd, qActNow: q?.act });
  }));
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
    out: { qCmd: "NODE_CLUSTER", lCmd: "NODE_CLUSTER", qActNow: "queryServer" },
    stderr: expect.any(String),
  });
  expect(exitCode).toBe(0);
}, 30_000);

test.concurrent("require('cluster') does not throw when NODE_UNIQUE_ID is set after node:net was loaded", async () => {
  // The worker setup only runs for a script file (process.argv[1]), not for -e.
  using dir = tempDir("cluster-unique-id-late", {
    "index.js": `require("node:net"); process.env.NODE_UNIQUE_ID = "1"; require("node:cluster"); console.log("loaded");`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr }).toEqual({ stdout: "loaded\n", stderr: "" });
  expect(exitCode).toBe(0);
});

test.concurrent.each(["cluster.disconnect()", "worker.disconnect() in the primary", "cluster.worker.disconnect()"])(
  "%s: the worker's channel stays open until its servers and sockets have closed",
  async HOW => {
    using dir = tempDir("cluster-disconnect-close", {
      "main.mjs": `
import cluster from "node:cluster";
import dgram from "node:dgram";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";

if (cluster.isPrimary) {
  const workers = [cluster.fork(), cluster.fork()];
  const logs = workers.map(worker => {
    const log = [];
    worker.on("message", message => log.push(message));
    worker.on("disconnect", () => log.push("disconnect"));
    worker.on("error", err => log.push("error " + err.code));
    return log;
  });
  const ended = workers.map(worker => Promise.all([once(worker, "exit"), once(worker, "disconnect")]));
  await Promise.all(workers.map(worker => once(worker, "message")));
  for (const log of logs) log.length = 0;

  if (process.env.HOW === "cluster.disconnect()") cluster.disconnect();
  else if (process.env.HOW === "cluster.worker.disconnect()") for (const worker of workers) worker.send("disconnect");
  else for (const worker of workers) worker.disconnect();

  for (const [i, end] of ended.entries()) {
    const [[code, signal]] = await end;
    // They close in no fixed order.
    const closed = logs[i].splice(0, logs[i].indexOf("disconnect")).sort();
    console.log([...closed, ...logs[i], "exit " + (signal ?? code)].join(", "));
  }
} else {
  const report = name => () => process.send(name + " closed, connected: " + process.connected);
  const handles = [
    net.createServer().on("close", report("net")).listen(0, "127.0.0.1"),
    http.createServer().on("close", report("http")).listen(0, "127.0.0.1"),
  ];
  // Workers can't share a dgram socket on Windows.
  if (process.platform !== "win32") handles.push(dgram.createSocket("udp4").on("close", report("dgram")).bind(0, "127.0.0.1"));
  process.on("message", () => cluster.worker.disconnect());
  await Promise.all(handles.map(handle => once(handle, "listening")));
  process.send("ready");
}
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.mjs"],
      env: { ...bunEnv, HOW },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const worker = [
      ...(isWindows ? [] : ["dgram closed, connected: true"]),
      "http closed, connected: true",
      "net closed, connected: true",
      "disconnect",
      "exit 0",
    ].join(", ");
    expect({ stdout: stdout.trim().split("\n"), stderr }).toEqual({ stdout: [worker, worker], stderr: "" });
    expect(exitCode).toBe(0);
  },
);

test.skipIf(isWindows).concurrent("worker.send() gets its callback after the worker has hung up", async () => {
  using dir = tempDir("cluster-send-after-disconnect", {
    "main.mjs": `
import cluster from "node:cluster";
import { once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import net from "node:net";

if (cluster.isPrimary) {
  const worker = cluster.fork();
  await once(worker, "listening");
  worker.disconnect();
  // The worker has closed its end, and this side hasn't looked yet.
  while (!existsSync("left"));
  console.log("connected: " + worker.isConnected());
  console.log("send(): " + worker.send("late", err => console.log("callback: " + err?.code)));
  const [code] = await once(worker, "exit");
  console.log("exit " + code);
} else {
  process.once("disconnect", () => writeFileSync("left", ""));
  net.createServer().listen(0, "127.0.0.1");
}
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.mjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim().split("\n"), stderr }).toEqual({
    stdout: ["connected: true", "send(): true", "callback: EPIPE", "exit 0"],
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

// Two workers listen on LISTEN, the primary makes one request, then disconnects both and waits for them to exit.
const httpWorkersFixture = `
const cluster = require("node:cluster");
const http = require("node:http");
const listen = JSON.parse(process.env.LISTEN);
const handler = (req, res) => res.end("ok");

if (cluster.isPrimary) {
  // Holds the port with SO_REUSEPORT so the workers can bind the same fixed port without a race.
  const holder = listen.port === "held" && http.createServer(handler).listen({ port: 0, host: "127.0.0.1", reusePort: true });
  const env = holder ? { LISTEN: JSON.stringify({ ...listen, port: holder.address().port }) } : {};
  const workers = [cluster.fork(env), cluster.fork(env)];
  const ports = new Set();
  const exits = [];
  let body = "";
  for (const worker of workers) {
    worker.on("message", error => {
      console.log(JSON.stringify({ error }));
      process.exit(1);
    });
    worker.on("exit", (code, signal) => {
      if (exits.push(signal ?? code) < workers.length) return;
      if (holder) holder.close();
      const socketFileLeft = !!listen.path && require("node:fs").existsSync(listen.path);
      console.log(JSON.stringify({ distinctPorts: ports.size, body, exits, socketFileLeft }));
    });
  }
  cluster.on("listening", (worker, address) => {
    ports.add(address.port);
    if (Object.values(cluster.workers).some(worker => worker.state !== "listening")) return;
    const target = process.env.REQUEST ? JSON.parse(process.env.REQUEST) : { port: address.port, host: "127.0.0.1" };
    http.get({ ...target, agent: false }, res => {
      res.on("data", chunk => (body += chunk));
      res.on("end", () => workers.forEach(worker => worker.disconnect()));
    });
  });
} else {
  http
    .createServer(handler)
    .on("error", err => process.send(err.message))
    .listen(listen);
}
`;

test.skipIf(isWindows).concurrent.each(["a unix socket", "port 0", "a fixed port", "a descriptor of the primary"])(
  "http workers share %s and exit after disconnect()",
  async kind => {
    using dir = tempDir("cluster-http", { "fixture.js": httpWorkersFixture });
    const path = joinP(String(dir), "a.sock");
    // Stands in for a supervisor such as systemd, which hands the primary a bound socket as descriptor 3.
    const donor = net.createServer(socket => socket.destroy());
    await new Promise<void>(resolve => donor.listen(0, "127.0.0.1", resolve));
    const { port } = donor.address() as net.AddressInfo;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      cwd: String(dir),
      env: {
        ...bunEnv,
        LISTEN: JSON.stringify(
          {
            "a unix socket": { path },
            "port 0": { port: 0, host: "127.0.0.1" },
            "a fixed port": { port: "held", host: "127.0.0.1" },
            "a descriptor of the primary": { fd: 3 },
          }[kind],
        ),
        REQUEST:
          kind === "a unix socket"
            ? JSON.stringify({ socketPath: path })
            : kind === "a descriptor of the primary"
              ? JSON.stringify({ port, host: "127.0.0.1" })
              : "",
      },
      stdio: ["ignore", "pipe", "pipe", (donor as any)._handle.fd],
    });
    // Only the workers may accept on the donor's socket.
    await new Promise(resolve => donor.close(resolve));

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: JSON.parse(stdout), stderr }).toEqual({
      stdout: { distinctPorts: 1, body: "ok", exits: [0, 0], socketFileLeft: false },
      stderr: "",
    });
    expect(exitCode).toBe(0);
  },
  30_000,
);

test
  .skipIf(isWindows)
  .concurrent("disconnect() closes an http server that listened again before its 'close'", async () => {
    using dir = tempDir("cluster-http-relisten", {
      "fixture.js": `
      const cluster = require("node:cluster");
      const http = require("node:http");
      if (cluster.isPrimary) {
        const holder = http.createServer().listen({ port: 0, host: "127.0.0.1", reusePort: true });
        const worker = cluster.fork({ HELD: holder.address().port });
        worker.on("message", () => worker.disconnect());
        worker.on("exit", code => (console.log("exit", code), holder.close()));
      } else {
        const server = http.createServer();
        server.listen(+process.env.HELD, "127.0.0.1", () => {
          server.close(() => process.send("closed"));
          server.listen(+process.env.HELD, "127.0.0.1");
        });
        process.on("disconnect", () => {
          console.log("listening", server.listening);
          server.unref();
        });
      }
    `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "listening false\nexit 0\n", stderr: "", exitCode: 0 });
  });

// What reservedPort() does, for the port that a server got.
const keepPort = `
  function keepPort(server, then) {
    server.once("connection", socket => socket.destroy());
    require("node:net").connect(server.address().port, "127.0.0.1").on("error", () => {}).resume().once("close", then);
  }
`;

test.concurrent.each(["http", "net"])(
  "an http worker listens on the port that its %s server got for port 0 and closed",
  async first => {
    using dir = tempDir("cluster-http-free-port", {
      "fixture.js": `
        const cluster = require("node:cluster");
        const fs = require("node:fs");
        if (cluster.isPrimary) {
          const worker = cluster.fork();
          worker.once("message", () => {
            worker.send("busy");
            // Reads no message until the worker has called close() and listen().
            while (!fs.existsSync("called"));
            worker.once("message", message => (console.log(message), worker.disconnect()));
          });
        } else {
          ${keepPort}
          const probe = require("node:${first}").createServer().listen(0, "127.0.0.1", () => {
            keepPort(probe, () => process.send("ready"));
          });
          process.once("message", () => {
            const { port } = probe.address();
            probe.close(() => {
              require("node:http")
                .createServer()
                .on("error", error => process.send(error.code))
                .listen(port, "127.0.0.1", () => process.send("listening"));
              fs.writeFileSync("called", "");
            });
          });
        }
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "listening\n", stderr: "", exitCode: 0 });
  },
);

test.concurrent.each(["port", "0"])(
  "an http worker whose listen(%s) waits for the primary listens once",
  async port => {
    using dir = tempDir("cluster-http-pending-bind", {
      "fixture.js": `
      const cluster = require("node:cluster");
      if (cluster.isPrimary) {
        const worker = cluster.fork();
        let told = 0;
        worker.on("message", message => {
          if (message === "begin") worker.on("listening", () => told++);
          else if (message !== "end") console.log(message);
          else console.log("listening", told), worker.disconnect();
        });
      } else {
        ${keepPort}
        const probe = require("node:net").createServer().listen(0, "127.0.0.1", () => {
          keepPort(probe, () => {
            process.send("begin");
            const { port } = probe.address();
            probe.close();
            const server = require("node:http").createServer().listen(${port}, "127.0.0.1");
            try {
              server.listen(${port}, "127.0.0.1");
            } catch (error) {
              process.send(error.code);
            }
            server.close();
            server.listen(port, "127.0.0.1").once("listening", () => process.send("end"));
          });
        });
      }
    `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "fixture.js"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "ERR_SERVER_ALREADY_LISTEN\nlistening 1\n",
      stderr: "",
      exitCode: 0,
    });
  },
);

test.concurrent.skipIf(isWindows).each([
  [
    "listens after dns.lookup() threw for its host",
    `server.once("error", error => (console.log(error.code), server.listen(0, "127.0.0.1", done)));
     server.listen(0, "a\\0b");`,
    "ERR_INVALID_ARG_VALUE\nlistening",
  ],
  [
    "listens by itself after disconnect() dropped the primary's reply",
    `server.listen(0, "127.0.0.1");
     cluster.worker.disconnect();
     process.once("disconnect", () => server.listen({ port: 0, host: "127.0.0.1", exclusive: true }, done));`,
    "listening",
  ],
  [
    "keeps the bind that an 'error' listener started when another one throws",
    `require("node:dns").lookup = (host, callback) => callback(new Error("lookup"));
     server.once("error", () => server.listen(0, "127.0.0.1", done));
     server.once("error", () => { throw new Error("listener"); });
     server.listen(0, "name.test");
     server.once("error", () => {});
     try { server.listen(0, "127.0.0.1"); } catch (error) { console.log(error.code); }`,
    "ERR_SERVER_ALREADY_LISTEN\nlistening",
  ],
])("a worker's http.Server %s", async (_, script, expected) => {
  using dir = tempDir("cluster-pending-bind", {
    "fixture.js": `
      const cluster = require("node:cluster");
      if (cluster.isPrimary) cluster.fork();
      else {
        const server = require("node:http").createServer();
        const done = () => (console.log("listening"), process.exit());
        ${script}
      }
    `,
  });
  expect(await bunRun(joinP(String(dir), "fixture.js"))).toSpawn(expected);
});

test.skipIf(isWindows).concurrent.each([
  ["net, SCHED_RR", "SCHED_RR", `require("node:net").createServer().listen(0, "127.0.0.1", onListening)`],
  ["net, SCHED_NONE", "SCHED_NONE", `require("node:net").createServer().listen(0, "127.0.0.1", onListening)`],
  ["http", "SCHED_RR", `require("node:http").createServer().listen(0, "127.0.0.1", onListening)`],
  ["dgram", "SCHED_RR", `require("node:dgram").createSocket("udp4").bind(0, "127.0.0.1", onListening)`],
])("a worker that disconnects before the primary answered its listen() exits (%s)", async (_, policy, listen) => {
  using dir = tempDir("cluster-disconnect-pending-listen", {
    "fixture.js": `
      const cluster = require("node:cluster");
      if (cluster.isPrimary) {
        cluster.schedulingPolicy = cluster.${policy};
        cluster.fork().on("exit", code => console.log("exit", code));
      } else {
        const onListening = () => process.exit(1);
        const { send } = process;
        process.send = function (message) {
          if (message.act === "queryServer") process.nextTick(() => cluster.worker.disconnect());
          return send.apply(this, arguments);
        };
        ${listen};
      }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.js"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "exit 0\n", stderr: "", exitCode: 0 });
});

// Not concurrent: the server of another test can have the same port on IPv4.
test.skipIf(!isIPv6()).serial.each([
  ["the primary binds for it", {}],
  ["it binds for itself", { exclusive: true }],
])("an http worker's listen({ ipv6Only: true }) takes no IPv4 connection when %s", async (_, extra) => {
  using dir = tempDir("cluster-http-ipv6only", {
    "fixture.js": `
      const cluster = require("node:cluster");
      const http = require("node:http");
      const net = require("node:net");
      function dial(host, port) {
        return new Promise(resolve => {
          const socket = net.connect(port, host);
          socket.on("connect", () => (socket.destroy(), resolve("connected")));
          socket.on("error", error => resolve(error.code));
        });
      }
      if (cluster.isPrimary) {
        const worker = cluster.fork();
        worker.on("message", async port => {
          console.log(JSON.stringify({ v6: await dial("::1", port), v4: await dial("127.0.0.1", port) }));
          worker.kill();
        });
      } else {
        const server = http.createServer();
        server.listen({ host: "::", port: 0, ipv6Only: true, ...JSON.parse(process.env.EXTRA) }, () => {
          process.send(server.address().port);
        });
      }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "fixture.js"],
    cwd: String(dir),
    env: { ...bunEnv, EXTRA: JSON.stringify(extra) },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ v6: "connected", v4: "ECONNREFUSED" }),
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("a Worker thread that sets up node:cluster does not take the messages of its process", async () => {
  using dir = tempDir("cluster-in-worker-thread", {
    "index.js": `
      const { Worker, isMainThread } = require("node:worker_threads");
      const cluster = require("node:cluster");
      if (!isMainThread) {
        cluster._setupWorker();
      } else if (cluster.isPrimary) {
        const worker = cluster.fork();
        worker.on("listening", () => worker.disconnect());
        worker.on("exit", (code, signal) => console.log("exit", code, signal));
      } else {
        new Worker(__filename, { env: { ...process.env, NODE_UNIQUE_ID: "1" } }).on("exit", () => {
          require("node:net").createServer().listen(0, "127.0.0.1", () => console.log("listening"));
        });
      }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--no-orphans", "index.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr }).toEqual({ stdout: "listening\nexit 0 null\n", stderr: "" });
  expect(exitCode).toBe(0);
});

// The peer is unblocked when a close that does not wait is done. Windows goes on writing after the write in progress.
const queuedHandleSides = [
  {
    side: "primary",
    primary: `
      await ask(first, "start");
      await fill(first);
      const reply = request();
      await accepted;
      first.process.disconnect();
      setImmediate(unblock);
    `,
    worker: `process.send("blocked", () => block());`,
  },
  {
    side: "worker",
    primary: `
      first.send("start");
      block();
      const reply = request();
      await accepted;
      unblock("handed over");
    `,
    worker: `
      const other = net.createServer().listen({ port: 0, host: "127.0.0.1", exclusive: true }, async () => {
        await fill(process);
        process.send("handle", other);
        process.disconnect();
        process.on("exit", () => unblock());
        // Until then the primary of node cannot read the handle, whose answer ends the wait of the close.
        setImmediate(() => (unblock(), block("handed over")));
      });
    `,
  },
];
// Not as node, whose close waits, and whose primary never gives a connection without an answer to another worker.
test.concurrent.skipIf(isWindows).each(
  [
    { runtime: "bun", exe: bunExe(), by: 2 },
    { runtime: "node", exe: nodeExe(), by: 1 },
  ].flatMap(runtime => (runtime.exe ? queuedHandleSides.map(side => ({ ...runtime, ...side })) : [])),
)("one worker accepts a connection if the $side disconnects with a queued handle ($runtime)", async row => {
  const { primary, worker, exe, by } = row;
  using dir = tempDir("cluster-queued-handle", {
    "index.mjs": `
      import cluster from "node:cluster";
      import { subscribe } from "node:diagnostics_channel";
      import { once } from "node:events";
      import fs from "node:fs";
      import net from "node:net";
      const unblock = (file = "go") => fs.writeFileSync(file, "");
      const block = (file = "go") => {
        const deadline = Date.now() + 120_000;
        while (!fs.existsSync(file) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
      };
      // For a peer that is blocked.
      const fill = async channel => {
        let written;
        do {
          written = false;
          channel.send(Buffer.alloc(2 << 20, "x").toString(), () => (written = true));
          await new Promise(setImmediate);
        } while (written);
      };
      if (cluster.isPrimary) {
        cluster.schedulingPolicy = cluster.SCHED_RR;
        // The first to listen is the first to get a connection.
        const first = cluster.fork();
        await once(first, "listening");
        const second = cluster.fork();
        const [{ port }] = await once(second, "listening");
        const gone = Promise.all([once(first, "disconnect"), once(first, "exit")]);
        const ask = (worker, message) => (worker.send(message), once(worker, "message"));
        const accepted = new Promise(resolve => {
          // The primary of bun publishes the socket, the primary of node calls send().
          subscribe("net.server.socket", () => setImmediate(resolve));
          const { send } = first.process;
          first.process.send = function (message) {
            if (message.act === "newconn") setImmediate(resolve);
            return send.apply(this, arguments);
          };
        });
        const request = () =>
          new Promise(resolve => {
            // Not the end of the socket: the primary of node keeps its copy if the worker cannot answer.
            const socket = net.connect(port, "127.0.0.1").on("error", () => {});
            socket.on("data", data => resolve("reply " + data)).on("close", () => resolve("no reply"));
          });
        ${primary}
        console.log(await reply);
        await gone;
        // Behind whatever the primary has passed on.
        await ask(second, "sync");
        console.log("accepted by " + fs.readFileSync("accepted", "utf8"));
        process.exit(0);
      } else {
        const id = String(cluster.worker.id);
        // In node, the answer to the primary can find the channel closed: EPIPE.
        cluster.worker.on("error", () => {});
        net.createServer(socket => (fs.appendFileSync("accepted", id), socket.end(id))).listen(0, "127.0.0.1");
        process.on("message", message => {
          if (message === "sync") process.send("synced");
          if (message === "start") { ${worker} }
        });
      }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [exe!, "index.mjs"],
    env: { ...bunEnv, BUN_FEATURE_FLAG_NO_ORPHANS: "1" },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: `reply ${by}\naccepted by ${by}\n`, stderr: "", exitCode: 0 });
});

test.concurrent("a worker that is gone can be collected", async () => {
  using dir = tempDir("cluster-worker-collected", {
    "index.mjs": `
      import { ChildProcess } from "node:child_process";
      import cluster from "node:cluster";
      import { once } from "node:events";

      if (cluster.isPrimary) {
        const kHandle = Object.getOwnPropertySymbols(ChildProcess.prototype).find(it => it.description === "kHandle");
        const refs = [];
        await Promise.all(
          Array.from({ length: 6 }, () => {
            const worker = cluster.fork();
            refs.push(new WeakRef(worker), new WeakRef(worker.process), new WeakRef(worker.process[kHandle]));
            return Promise.all([once(worker, "exit"), once(worker, "disconnect")]);
          }),
        );
        let alive = refs.length;
        for (let i = 0; i < 20 && alive > 0; i++) {
          await new Promise(resolve => setImmediate(resolve));
          Bun.gc(true);
          alive = refs.filter(ref => ref.deref()).length;
        }
        console.log(alive);
      } else {
        process.exit(0);
      }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.mjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
});

// A worker on Windows binds port 0 itself.
test.skipIf(isWindows)("an http server on port 0 keeps its port when bun --hot reloads the worker", async () => {
  const worker = (version: number | string) => `
    import { createServer } from "node:http";
    const listen = name =>
      new Promise(resolve => {
        const server = createServer((req, res) => res.end(name + " ${version}"));
        server.listen(0, "127.0.0.1", () => resolve(server.address().port));
      });
    process.send({ version: "${version}", ports: [await listen("first"), await listen("second")] });
  `;
  using dir = tempDir("cluster-hot-reload", {
    "worker.mjs": worker(1),
    "primary.mjs": `
      import cluster from "node:cluster";
      import { once } from "node:events";
      import { writeFileSync } from "node:fs";
      cluster.setupPrimary({ exec: "worker.mjs", execArgv: ["--hot"] });
      const listening = [];
      cluster.on("listening", (_, { port }) => listening.push(port));
      const worker = cluster.fork();
      const ask = async port => (await fetch("http://127.0.0.1:" + port, { keepalive: false })).text();
      // One write can reload the worker twice, so a message of the version before can come late.
      const portsOf = version =>
        new Promise(resolve => {
          worker.on("message", function listener(message) {
            if (message.version !== version) return;
            worker.off("message", listener);
            resolve(message.ports);
          });
        });
      const ports = await portsOf("1");
      console.log(await ask(ports[0]), await ask(ports[1]));
      for (const version of ["2", "3"]) {
        const reloaded = portsOf(version);
        writeFileSync("worker.mjs", process.env.WORKER.replaceAll("VERSION", version));
        const portsNow = await reloaded;
        console.log(await ask(ports[0]), await ask(ports[1]), Bun.deepEquals(portsNow, ports));
      }
      while (listening.length < 6) await once(cluster, "listening");
      console.log(listening.every(port => ports.includes(port)));
      worker.process.kill("SIGKILL");
      process.exit(0);
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "primary.mjs"],
    env: { ...bunEnv, WORKER: worker("VERSION") },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // A debug build logs each reload.
  expect({
    stdout: stdout.trim().split("\n"),
    stderr: stderr.replaceAll("DEBUG: Reloading...\n", ""),
    exitCode,
  }).toEqual({
    stdout: ["first 1 second 1", "first 2 second 2 true", "first 3 second 3 true", "true"],
    stderr: "",
    exitCode: 0,
  });
});
