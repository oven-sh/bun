import { expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  bunRun,
  isIPv6,
  isLinux,
  isMacOS,
  isWindows,
  joinP,
  nodeExe,
  tempDir,
  tempDirWithFiles,
  tls as tlsCerts,
} from "harness";
import { spawn } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import { text } from "node:stream/consumers";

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
  expect(stdout).toContain("TLS and non-TLS cluster workers cannot share");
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

test.skipIf(isWindows)("SCHED_NONE: a worker listening on a unix path reports it from address()", async () => {
  using dir = tempDir("cluster-shared-unix-address", {
    "main.ts": `
const cluster = require("node:cluster");
const net = require("node:net");
const path = require("node:path");
cluster.schedulingPolicy = cluster.SCHED_NONE;
const SOCK = path.join(__dirname, "srv.sock");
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
  expect(stdout).toContain("TLS and non-TLS cluster workers cannot share");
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
const fs = require("node:fs");

if (cluster.isPrimary) {
  const worker = cluster.fork();
  worker.on("message", m => {
    console.log("worker error code:", m.code);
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
    stdio: ["ignore", "pipe", "pipe", (udp as typeof udp & { fd: number }).fd],
  });
  // Close this process's copy, which would otherwise keep the port bound.
  udp.close();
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
  const pick = net.createServer();
  pick.listen(0, "127.0.0.1", () => {
    const port = pick.address().port;
    pick.close(() => {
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

// The test writes the wire format of a POSIX socket to the channel. Windows frames what goes through its pipe.
test.concurrent.skipIf(isWindows)("the channel closes while a worker replays the messages it queued", async () => {
  using dir = tempDir("cluster-close-in-replay", {
    "empty.js": "",
    "index.js": `
      process.on("message", () => {
        process.on("internalMessage", ({ act }) => {
          console.log(act);
          if (act !== "second") return;
          const { promise, resolve } = Promise.withResolvers();
          process.once("disconnect", resolve);
          // Bun.build() runs the event loop until the setup() of a plugin has settled.
          Bun.build({ entrypoints: ["./empty.js"], plugins: [{ name: "wait", setup: () => promise }] });
        });
        require("node:cluster");
        console.log("replayed");
      });
    `,
  });
  const proc = spawn(bunExe(), ["index.js"], {
    env: { ...bunEnv, NODE_CHANNEL_FD: "3", NODE_CHANNEL_SERIALIZATION_MODE: "json", NODE_UNIQUE_ID: "1" },
    cwd: String(dir),
    stdio: ["ignore", "pipe", "pipe", "pipe"],
  });
  try {
    const channel = proc.stdio[3] as net.Socket;
    // ECONNRESET if the worker crashes, which its output says better.
    channel.on("error", () => {}).resume();
    channel.write('\x02{"act":"disconnect"}\n\x02{"act":"second"}\n\x02{"act":"third"}\n"load node:cluster"\n');
    const [stdout, stderr, exit] = await Promise.all([text(proc.stdout!), text(proc.stderr!), once(proc, "exit")]);
    expect({ stdout, stderr }).toEqual({ stdout: "disconnect\nsecond\nreplayed\n", stderr: "" });
    expect(exit).toEqual([0, null]);
  } finally {
    proc.kill();
  }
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
    worker: `process.send("blocked", block);`,
  },
  {
    side: "worker",
    primary: `
      first.send("start");
      block();
      const reply = request();
    `,
    worker: `
      const other = net.createServer().listen({ port: 0, host: "127.0.0.1", exclusive: true }, async () => {
        await fill(process);
        process.send("handle", other);
        process.disconnect();
        process.on("exit", unblock);
        setImmediate(unblock);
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
      const unblock = () => fs.writeFileSync("go", "");
      const block = () => {
        const deadline = Date.now() + 120_000;
        while (!fs.existsSync("go") && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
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

// macOS can give an IPv6 socket the port of a socket that then gets the datagrams.
test.skipIf(!isMacOS)("the primary does not bind port 0 to a port in use", async () => {
  using dir = tempDir("cluster-port-in-use", {
    "index.js": `
      const cluster = require("node:cluster");
      const bind = (type, address) =>
        new Promise(resolve => {
          const socket = require("node:dgram").createSocket(type);
          socket.bind(0, address, () => resolve(socket.address().port));
        });
      (async () => {
        const ports = [];
        if (cluster.isPrimary) {
          // Ports are picked at random: about ten of these were the same.
          for (let i = 0; i < 800; i++) ports.push(await bind("udp4", "0.0.0.0"));
          const worker = cluster.fork().on("message", more => {
            console.log(more.length, more.filter(port => ports.includes(port)).length);
            process.exit(0);
          });
          worker.on("exit", () => process.exit(1));
        } else {
          for (let i = 0; i < 200; i++) ports.push(await bind("udp6", "::"));
          process.send([...new Set(ports)]);
        }
      })();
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
  expect({ stdout, stderr }).toEqual({ stdout: "200 0\n", stderr: "" });
  expect(exitCode).toBe(0);
});
