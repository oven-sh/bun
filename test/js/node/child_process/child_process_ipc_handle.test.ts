import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isMacOS, isWindows, nodeExe, tempDir, tls } from "harness";
import { once } from "node:events";
import http from "node:http";
import https from "node:https";
import net, { type AddressInfo } from "node:net";
import { join } from "node:path";

const node = nodeExe();

// After the handoff, the parent and the child both poll one listening socket. On Windows, libuv
// submitted each AFD poll as exclusive. An exclusive poll completes the exclusive polls of every
// process that shares the socket, so the two processes completed each other's polls in a loop.
// There is no event to wait for, so the test measures the CPU time of both processes while idle.
test.concurrent.skipIf(!isWindows)(
  "a parent and a child that share a listening socket do not spin while idle",
  async () => {
    using dir = tempDir("ipc-handle-shared-idle", {
      "parent.js": `
const { fork } = require('node:child_process');
const net = require('node:net');
const child = fork('child.js');
const server = net.createServer();
server.listen(0, '127.0.0.1', () => child.send('server', server));
child.once('message', () => {
  const start = process.cpuUsage();
  setTimeout(() => {
    const usage = process.cpuUsage(start);
    child.once('message', childMs => {
      console.log(JSON.stringify({ parentMs: Math.round((usage.user + usage.system) / 1000), childMs }));
      server.close();
      child.disconnect();
    });
    child.send('report');
  }, 2000);
});
`,
      "child.js": `
let server, start;
process.on('message', (m, handle) => {
  if (m === 'server') {
    server = handle;
    start = process.cpuUsage();
    process.send('listening');
  } else if (m === 'report') {
    const usage = process.cpuUsage(start);
    process.send(Math.round((usage.user + usage.system) / 1000));
  }
});
process.on('disconnect', () => server.close());
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: expect.stringMatching(/^\{.*\}\n$/),
      stderr: "",
      exitCode: 0,
    });
    const { parentMs, childMs } = JSON.parse(stdout);
    // In the 2 s window, the spin costs the two processes 1000 ms or more of CPU time. Without the
    // spin, the two processes use less than 250 ms, also on a debug build.
    expect(parentMs + childMs).toBeLessThan(600);
  },
);

describe("process.send(message, handle)", () => {
  test.concurrent("bun parent -> bun child: net.Server handle and message both arrive", async () => {
    using dir = tempDir("ipc-handle-bun-bun", {
      "parent.js": `
const { fork } = require('node:child_process');
const { createServer, connect } = require('node:net');

const child = fork('child.js');
const server = createServer();

function finish(ok, detail) {
  console.log(ok ? 'RESPONSE:' + detail : 'FAILED:' + detail);
  try { child.kill(); } catch {}
  try { server.close(); } catch {}
  process.exit(ok ? 0 : 1);
}

server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  child.send({ greeting: 'hi' }, server);
  child.on('message', m => {
    if (typeof m === 'object' && m.error) return finish(false, m.error);
    if (m !== 'ready') return;
    server.close();
    const client = connect(port, '127.0.0.1');
    client.setEncoding('utf8');
    let data = '';
    client.on('data', c => (data += c));
    client.on('end', () => finish(true, data));
    client.on('error', err => finish(false, 'client:' + err.message));
  });
});
`,
      "child.js": `
const net = require('node:net');
process.on('message', (m, server) => {
  if (!(server instanceof net.Server)) return process.send({ error: 'handle was ' + typeof server });
  if (!m || m.greeting !== 'hi') return process.send({ error: 'message was ' + JSON.stringify(m) });
  server.on('connection', s => s.end('hello from bun child'));
  process.send('ready');
});
`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ exitCode, stderr, response: stdout.includes("RESPONSE:hello from bun child") }).toEqual({
      exitCode: 0,
      stderr: expect.any(String),
      response: true,
    });
  });

  // The receiver's first poll of the adopted descriptor accepts everything queued in its backlog, so
  // the 'message' listener has to hold the server before that poll. The server is emitted from its
  // 'listening' event; while that was a 1ms timer, the poll ran first and the connections landed on a
  // server nobody was listening on.
  test.concurrent(
    "connections queued before a net.Server handoff reach the receiver's 'connection' listener",
    async () => {
      using dir = tempDir("ipc-handle-server-backlog", {
        "parent.js": `
const { fork } = require('node:child_process');
const net = require('node:net');
const N = 20;
const child = fork('child.js');
const server = net.createServer();
let served = 0;
let report;

function finish(extra) {
  console.log(JSON.stringify({ served, ...report, ...extra }));
  child.kill();
  process.exit(0);
}

child.on('exit', code => finish({ childExit: code }));
child.on('message', m => {
  report = m;
  // A connection accepted before the child held the server is never served: stop waiting for it.
  if (m.acceptedBeforeDelivery !== 0 || served === N) finish();
});

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  child.send('srv', server);
  // send() duplicated the descriptor, so the socket keeps listening after the parent closes its own
  // copy: the connections below queue up in the backlog and only the child can accept them.
  server.close();
  for (let i = 0; i < N; i++) {
    const client = net.connect(port, '127.0.0.1');
    client.setEncoding('utf8');
    let data = '';
    client.on('data', c => (data += c));
    client.on('end', () => {
      if (data === 'C') served++;
      if (served === N && report) finish();
    });
    client.on('error', e => finish({ clientError: e.message }));
  }
});
`,
        "child.js": `
process.on('message', (m, server) => {
  server.on('connection', s => s.end('C'));
  process.send({ acceptedBeforeDelivery: server._connections });
});
`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "parent.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
        out: { served: 20, acceptedBeforeDelivery: 0 },
        stderr: "",
      });
      expect(exitCode).toBe(0);
    },
  );

  // A plain message sent after a handle is only written once the handle is acked, so the receiver
  // has to emit the handle before it reads that message. A received net.Server is emitted from its
  // 'listening' event; while that was a 1ms timer, it fired after the message behind it had been read.
  test.concurrent("a net.Server handle is delivered before the message sent after it", async () => {
    using dir = tempDir("ipc-handle-send-order", {
      "parent.js": `
const { fork } = require('node:child_process');
const net = require('node:net');
const child = fork('child.js');
let report;
child.on('message', m => { report = m; });
child.on('close', code => console.log(JSON.stringify({ ...report, code })));
const server = net.createServer().listen(0, '127.0.0.1', () => {
  child.send('srv', server, () => server.close());
  child.send('after-handle');
});
`,
      "child.js": `
const order = [];
function record(event) {
  order.push(event);
  if (order.length === 3) {
    process.send({ order });
    process.disconnect();
  }
}
process.on('message', (m, server) => {
  if (server) {
    server.close();
    record('handle:' + m);
    return;
  }
  record(m);
  setImmediate(() => record('immediate'));
});
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
      out: { order: ["handle:srv", "after-handle", "immediate"], code: 0 },
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  test
    .skipIf(!node)
    .concurrent("bun parent -> node child: the user message survives the NODE_HANDLE envelope", async () => {
      using dir = tempDir("ipc-handle-bun-node", {
        "parent.js": `
const { fork } = require('node:child_process');
const { createServer, connect } = require('node:net');

const child = fork('child.js', [], { execPath: ${JSON.stringify(node)} });
const server = createServer();

function finish(ok, detail) {
  console.log(ok ? 'RESPONSE:' + detail : 'FAILED:' + detail);
  try { child.kill(); } catch {}
  try { server.close(); } catch {}
  process.exit(ok ? 0 : 1);
}

server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  child.send({ greeting: 'hi-from-bun' }, server);
  child.on('message', m => {
    if (typeof m === 'object' && m.error) return finish(false, m.error);
    if (m !== 'ready') return;
    server.close();
    const client = connect(port, '127.0.0.1');
    client.setEncoding('utf8');
    let data = '';
    client.on('data', c => (data += c));
    client.on('end', () => finish(true, data));
    client.on('error', err => finish(false, 'client:' + err.message));
  });
});
`,
        "child.js": `
const net = require('node:net');
process.on('message', (m, server) => {
  if (!(server instanceof net.Server)) return process.send({ error: 'handle was ' + typeof server });
  if (!m || m.greeting !== 'hi-from-bun') return process.send({ error: 'message was ' + JSON.stringify(m) });
  server.on('connection', s => s.end('hello from node child'));
  process.send('ready');
});
`,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "parent.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ exitCode, stderr, response: stdout.includes("RESPONSE:hello from node child") }).toEqual({
        exitCode: 0,
        stderr: expect.any(String),
        response: true,
      });
    });

  // macOS answers EMSGSIZE where Linux answers EAGAIN. The lengths leave different room behind.
  // On Windows the channel is framed, and fs.writeSync() blocks when it is full.
  test.concurrent.skipIf(isWindows).each([2, 13])(
    "a handle waits for room in a channel filled with lines of %d bytes",
    async length => {
      using dir = tempDir("ipc-handle-full-channel", {
        "parent.js": `
const child = require("node:child_process").fork("child.js");
child.on("message", (message, handle) => handle?.close(() => (console.log("got", message), child.disconnect())));
const deadline = Date.now() + 120_000;
while (!require("node:fs").existsSync("waited") && Date.now() < deadline) Bun.sleepSync(1);
`,
        "child.js": `
const fs = require("node:fs");
const { getEventLoopStats } = require("bun:internal-for-testing");
process.on("disconnect", () => server.close());
process.on("exit", () => fs.writeFileSync("waited", ""));
const server = require("node:net").createServer().listen(0, "127.0.0.1", () => process.send("open", () => {
  for (const length of [1000, ${length}]) {
    try {
      for (;;) fs.writeSync(3, Buffer.alloc(length - 1, "1") + "\\n");
    } catch (error) {
      if (error.code !== "EAGAIN") throw error;
    }
  }
  process.send("server", server);
  const { iteration } = getEventLoopStats();
  // No event says that the channel did not close and the loop did not spin.
  setTimeout(() => {
    console.log("connected", process.connected, "spins", getEventLoopStats().iteration - iteration > 50);
    fs.writeFileSync("waited", "");
  }, 100);
}));
`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "--no-orphans", "parent.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({
        stdout: "connected true spins false\ngot server\n",
        stderr: "",
        exitCode: 0,
      });
    },
  );

  test.concurrent("destroying a socket right after send() does not lose the queued handle", async () => {
    using dir = tempDir("ipc-handle-destroy-race", {
      "parent.js": `
const { fork } = require('node:child_process');
const net = require('node:net');

const child = fork('child.js');
const replies = [];
const datas = [];
let clientsDone = 0;

function finish(ok, detail) {
  console.log(ok ? 'RESULT:' + detail : 'FAILED:' + detail);
  try { child.kill(); } catch {}
  process.exit(ok ? 0 : 1);
}

child.on('message', m => {
  replies.push(m);
  if (m.error) finish(false, m.error);
});

const server = net.createServer();
const accepted = [];
server.on('connection', c => {
  accepted.push(c);
  if (accepted.length === 2) {
    child.send({ i: 1 }, accepted[0]);
    child.send({ i: 2 }, accepted[1]);
    accepted[1].destroy();
  }
});
server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  for (let i = 0; i < 2; i++) {
    const client = net.connect(port, '127.0.0.1');
    client.setEncoding('utf8');
    let buf = '';
    client.on('data', c => (buf += c));
    client.on('end', () => {
      datas.push(buf);
      if (++clientsDone === 2) {
        server.close();
        finish(true, JSON.stringify(datas.sort()));
      }
    });
    client.on('error', e => finish(false, 'client:' + e.message));
  }
});
`,
      "child.js": `
process.on('message', (m, sock) => {
  if (!sock) return process.send({ i: m.i, error: 'no handle for message ' + m.i });
  sock.end('hi-' + m.i);
  process.send({ i: m.i });
});
`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ exitCode, stderr, result: stdout.includes('RESULT:["hi-1","hi-2"]') }).toEqual({
      exitCode: 0,
      stderr: expect.any(String),
      result: true,
    });
  });

  test
    .skipIf(!node)
    .concurrent("node parent -> bun child: the user message survives the NODE_HANDLE envelope", async () => {
      using dir = tempDir("ipc-handle-node-bun", {
        "parent.js": `
const { fork } = require('node:child_process');
const { createServer, connect } = require('node:net');

const child = fork('child.js', [], { execPath: ${JSON.stringify(bunExe())} });
const server = createServer();

function finish(ok, detail) {
  console.log(ok ? 'RESPONSE:' + detail : 'FAILED:' + detail);
  try { child.kill(); } catch {}
  try { server.close(); } catch {}
  process.exit(ok ? 0 : 1);
}

server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  child.send({ greeting: 'hi-from-node' }, server);
  child.on('message', m => {
    if (typeof m === 'object' && m.error) return finish(false, m.error);
    if (m !== 'ready') return;
    server.close();
    const client = connect(port, '127.0.0.1');
    client.setEncoding('utf8');
    let data = '';
    client.on('data', c => (data += c));
    client.on('end', () => finish(true, data));
    client.on('error', err => finish(false, 'client:' + err.message));
  });
});
`,
        "child.js": `
const net = require('node:net');
process.on('message', (m, server) => {
  if (!(server instanceof net.Server)) return process.send({ error: 'handle was ' + typeof server });
  if (!m || m.greeting !== 'hi-from-node') return process.send({ error: 'message was ' + JSON.stringify(m) });
  server.on('connection', s => s.end('hello from bun child'));
  process.send('ready');
});
`,
      });

      await using proc = Bun.spawn({
        cmd: [node!, "parent.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ exitCode, stderr, response: stdout.includes("RESPONSE:hello from bun child") }).toEqual({
        exitCode: 0,
        stderr: expect.any(String),
        response: true,
      });
    });

  test.concurrent("the receiver of an http.Server's 'connection' socket gets the first request", async () => {
    using dir = tempDir("ipc-handle-http-connection", {
      "parent.js": `
const child = require('node:child_process').fork('child.js');
const server = require('node:http').createServer((req, res) => res.end('parent'));
server.on('connection', socket => child.send('take', socket));
child.once('message', () => server.listen(0, '127.0.0.1', () => {
  const client = require('node:net').connect(server.address().port, '127.0.0.1');
  let received = '';
  client.on('data', chunk => (received += chunk));
  client.on('close', () => {
    console.log(received);
    child.disconnect();
    server.getConnections((err, count) => console.log('connections: ' + count));
    server.close();
  });
  client.write('GET / HTTP/1.1\\r\\nHost: x\\r\\nConnection: close\\r\\n\\r\\n');
}));
`,
      "child.js": `
process.on('message', (message, socket) => socket.once('data', chunk => socket.end('child: ' + String(chunk).slice(0, 5))));
process.send('ready');
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "child: GET /\nconnections: 0\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("a closing net.Server emits 'close' once its last socket is sent", async () => {
    using dir = tempDir("ipc-handle-closing-server", {
      "parent.js": `
const net = require('node:net');
const child = require('node:child_process').fork('child.js');
const server = net.createServer(socket => {
  server.close(() => console.log('close'));
  child.send('take', socket, () => socket.destroy());
});
child.once('message', () => server.listen(0, '127.0.0.1', () => {
  net.connect(server.address().port, '127.0.0.1').resume().on('close', () => child.disconnect());
}));
`,
      "child.js": `
process.on('message', (message, socket) => socket.end());
process.send('ready');
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "close\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("a sent socket leaves the count of the server that accepted it", async () => {
    using dir = tempDir("ipc-handle-emitted-connection", {
      "parent.js": `
const net = require('node:net');
const child = require('node:child_process').fork('child.js');
const parser = require('node:http').createServer(req => {
  child.send('take', req.socket, () => req.socket.destroy());
  parser.getConnections((_, count) => console.log('http', count));
  server.getConnections((_, count) => console.log('net', count));
  server.close(() => console.log('close'));
});
const server = net.createServer(socket => parser.emit('connection', socket));
child.once('message', () => server.listen(0, '127.0.0.1', () => {
  const client = net.connect(server.address().port, '127.0.0.1').resume().on('close', () => child.disconnect());
  client.write('GET / HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n');
}));
`,
      "child.js": `
process.on('message', (message, socket) => socket.resume().end());
process.send('ready');
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "http 0\nnet 0\nclose\n", stderr: "", exitCode: 0 });
  });

  // Windows has given the child its duplicate by then, so the peer sees no end while the child lives.
  test.concurrent.skipIf(isWindows)(
    "a socket is closed when the message sent with it can't be serialized",
    async () => {
      using dir = tempDir("ipc-handle-cyclic-message", {
        "parent.js": `
const net = require('node:net');
const child = require('node:child_process').fork('child.js');
const server = net.createServer(socket => {
  try {
    child.send({ toJSON() { throw 'refused'; } }, socket);
  } catch (error) {
    console.log(error);
  }
  server.close();
});
server.listen(0, '127.0.0.1', () => {
  net.connect(server.address().port, '127.0.0.1').resume().on('close', () => {
    console.log('close');
    child.disconnect();
  });
});
`,
        "child.js": `process.on('message', () => {});`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "parent.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "refused\nclose\n", stderr: "", exitCode: 0 });
    },
  );

  test.concurrent("net.Socket handle sent with {keepOpen: true} stays open in the sender", async () => {
    using dir = tempDir("ipc-handle-keepopen", {
      "parent.js": `
const { fork } = require('node:child_process');
const net = require('node:net');

const child = fork('child.js');
let closed = false;
const server = net.createServer(socket => {
  socket.on('close', () => { closed = true; });
  child.send('socket', socket, { keepOpen: true }, err => {
    if (err) return finish(false, 'send:' + err.message);
    socket.write('parent', () => {});
  });
  child.on('message', m => {
    if (m !== 'child-wrote') return;
    setTimeout(() => {
      if (closed) return finish(false, 'parent socket closed by keepOpen send');
      socket.end();
    }, 50);
  });
}).listen(0, '127.0.0.1', () => {
  const client = net.connect(server.address().port, '127.0.0.1');
  client.setEncoding('utf8');
  let data = '';
  client.on('data', c => (data += c));
  client.on('end', () => finish(data.includes('parent') && data.includes('child'), data));
  client.on('error', e => finish(false, 'client:' + e.message));
});

function finish(ok, detail) {
  console.log(ok ? 'RESPONSE:' + detail : 'FAILED:' + detail);
  try { child.kill(); } catch {}
  try { server.close(); } catch {}
  process.exit(ok ? 0 : 1);
}
`,
      "child.js": `
const net = require('node:net');
process.on('message', (m, socket) => {
  if (!(socket instanceof net.Socket)) return process.send({ error: 'handle was ' + typeof socket });
  socket.write('child', () => process.send('child-wrote'));
});
`,
    });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ exitCode, stderr, hasParent: stdout.includes("parent"), hasChild: stdout.includes("child") }).toEqual({
      exitCode: 0,
      stderr: expect.any(String),
      hasParent: true,
      hasChild: true,
    });
  });

  // As in Node.js, a UDP socket cannot be sent on Windows.
  test.concurrent.skipIf(isWindows)(
    "dgram.Socket handle arrives as a bound dgram.Socket the child can send/receive on",
    async () => {
      using dir = tempDir("ipc-handle-dgram", {
        "parent.js": `
const { fork } = require('node:child_process');
const dgram = require('node:dgram');

const child = fork('child.js');
const server = dgram.createSocket('udp4');
const client = dgram.createSocket('udp4');

function finish(ok, detail) {
  console.log(ok ? 'RESPONSE:' + detail : 'FAILED:' + detail);
  try { child.kill(); } catch {}
  try { client.close(); } catch {}
  process.exit(ok ? 0 : 1);
}

server.bind(0, '127.0.0.1', () => {
  const port = server.address().port;
  let ready = false, closed = false;
  const maybePing = () => {
    if (!ready || !closed) return;
    client.once('message', buf => finish(true, buf.toString()));
    client.send('ping', port, '127.0.0.1', err => {
      if (err) finish(false, 'client:' + err.message);
    });
  };
  child.send({ greeting: 'hi' }, server, err => {
    if (err) return finish(false, 'send:' + err.message);
    server.close(() => { closed = true; maybePing(); });
  });
  child.on('message', m => {
    if (m && m.error) return finish(false, m.error);
    if (m !== 'ready') return;
    ready = true; maybePing();
  });
});
`,
        "child.js": `
const dgram = require('node:dgram');
process.on('message', (m, socket) => {
  if (!(socket instanceof dgram.Socket)) return process.send({ error: 'handle was ' + typeof socket });
  if (!m || m.greeting !== 'hi') return process.send({ error: 'message was ' + JSON.stringify(m) });
  socket.on('message', (buf, rinfo) => {
    socket.send('pong:' + buf, rinfo.port, rinfo.address);
  });
  process.send('ready');
});
`,
      });

      await using proc = Bun.spawn({
        cmd: [bunExe(), "parent.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ exitCode, stderr, response: stdout.includes("RESPONSE:pong:ping") }).toEqual({
        exitCode: 0,
        stderr: expect.any(String),
        response: true,
      });
    },
  );

  test.concurrent("received net.Socket has connecting=false and remoteAddress synchronously", async () => {
    using dir = tempDir("ipc-handle-connecting", {
      "parent.js": `
const { fork } = require('node:child_process');
const net = require('node:net');
const child = fork('child.js');
const server = net.createServer(sock => child.send('sock', sock));
server.listen(0, '127.0.0.1', () => {
  const c = net.connect(server.address().port, '127.0.0.1');
  c.on('error', () => {});
});
child.on('message', m => { console.log(JSON.stringify(m)); child.kill(); server.close(); process.exit(0); });
`,
      "child.js": `
process.on('message', (m, sock) => {
  process.send({ connecting: sock.connecting, readyState: sock.readyState, hasRemote: typeof sock.remoteAddress === 'string' });
});
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
      out: { connecting: false, readyState: "open", hasRemote: true },
      stderr: expect.any(String),
    });
    expect(exitCode).toBe(0);
  });

  test.concurrent(
    "channel close: written handle callback fires null; unsent queued handle callback never fires",
    async () => {
      using dir = tempDir("ipc-handle-abort-unsent", {
        "parent.js": `
const { fork } = require('node:child_process');
const net = require('node:net');
const child = fork('child.js');
const server = net.createServer();
server.listen(0, '127.0.0.1', () => {
  let a = "never called", bCalled = false;
  net.connect(server.address().port, '127.0.0.1', function () {
    const sockA = this;
    net.connect(server.address().port, '127.0.0.1', function () {
      const sockB = this;
      child.send('A', sockA, err => { a = err; });
      child.send('B', sockB, () => { bCalled = true; });
      child.kill('SIGKILL');
      child.on('close', () => setImmediate(() => {
        console.log(JSON.stringify({ aWasNull: a === null, bCalled }));
        server.close();
        process.exit(0);
      }));
    }).on('error', () => {});
  }).on('error', () => {});
});
`,
        "child.js": `const end = Date.now() + 30_000; while (Date.now() < end) {}`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "parent.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
        out: { aWasNull: true, bCalled: false },
        stderr: expect.any(String),
      });
      expect(exitCode).toBe(0);
    },
  );

  test.concurrent(
    "sending a tls.TLSSocket throws ERR_INVALID_HANDLE_TYPE instead of silently dropping the handle",
    async () => {
      using dir = tempDir("ipc-handle-tls-socket", {
        "cert.pem": tls.cert,
        "key.pem": tls.key,
        "parent.js": `
const { fork } = require('node:child_process');
const tlsMod = require('node:tls');
const fs = require('node:fs');
const child = fork('child.js');
const sockets = [];
const finish = out => { console.log(JSON.stringify(out)); for (const s of sockets) s.destroy(); server.close(); child.disconnect(); };
child.on('message', m => finish({ childReceived: m }));
const server = tlsMod.createServer({ key: fs.readFileSync('key.pem'), cert: fs.readFileSync('cert.pem') }, serverSide => {
  sockets.push(serverSide);
  try { child.send('tls', serverSide); } catch (err) { report('serverCode', err.code); }
});
const codes = {};
function report(side, code) { codes[side] = code; if ('serverCode' in codes && 'clientCode' in codes) finish({ ...codes, childReceived: null }); }
server.listen(0, '127.0.0.1', () => {
  const clientSide = tlsMod.connect({ port: server.address().port, host: '127.0.0.1', rejectUnauthorized: false }, () => {
    sockets.push(clientSide);
    try { child.send('tls', clientSide); } catch (err) { report('clientCode', err.code); }
  });
});
`,
        "child.js": `process.on('message', m => process.send('unexpected:' + m));`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "parent.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
        out: { serverCode: "ERR_INVALID_HANDLE_TYPE", clientCode: "ERR_INVALID_HANDLE_TYPE", childReceived: null },
        stderr: expect.any(String),
      });
      expect(exitCode).toBe(0);
    },
  );

  // send() takes the servers and sockets of node:net, node:http and node:dgram. A server that the program got from
  // Bun.serve is an object of none of them, although an http.Server listens with one.
  test.concurrent("sending what Bun.serve returned throws ERR_INVALID_HANDLE_TYPE", async () => {
    using dir = tempDir("ipc-handle-bun-serve", {
      "parent.js": `
const { fork } = require('node:child_process');
const child = fork('child.js');
const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('ok') });
const finish = out => { console.log(JSON.stringify(out)); server.stop(true); child.disconnect(); };
child.on('message', m => finish({ childReceived: m }));
try { child.send('server', server); } catch (err) { finish({ code: err.code, childReceived: null }); }
`,
      "child.js": `process.on('message', (m, handle) => process.send('unexpected:' + m + ':' + typeof handle));`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
      out: { code: "ERR_INVALID_HANDLE_TYPE", childReceived: null },
      stderr: expect.any(String),
    });
    expect(exitCode).toBe(0);
  });

  // Sockets are not file descriptors on Windows.
  test.concurrent.skipIf(isWindows)("a received handle that lands on fd 0 is adopted", async () => {
    using dir = tempDir("ipc-handle-fd0", {
      "parent.js": `
const { fork } = require('node:child_process');
const net = require('node:net');
const child = fork('child.js');
const server = net.createServer(sock => {
  child.send('sock', sock);
  child.once('message', m => {
    sock.destroy();
    if (m === 'another') return connect();
    console.log(JSON.stringify(m)); server.close(); child.disconnect();
  });
});
function connect() {
  const client = net.connect(server.address().port, '127.0.0.1');
  client.on('data', d => { client.end(); });
  client.on('error', () => {});
}
server.listen(0, '127.0.0.1', connect);
`,
      "child.js": `
require('node:fs').closeSync(0); // the next descriptor this process receives is fd 0
let deadline;
process.on('message', (m, sock) => {
  const fd = sock && sock._handle && sock._handle.fd;
  // Unless another thread had a file open there just then.
  if (fd > 0 && Date.now() < (deadline ??= Date.now() + 3000)) {
    sock.destroy();
    return process.send('another');
  }
  sock.end('hi', () => process.send({ message: m, receivedFd: fd, writable: true }));
});
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
      out: { message: "sock", receivedFd: 0, writable: true },
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });
});

// An http.Server and an https.Server listen through Bun.serve. What goes out is the listening socket of that server: the
// receiver gets a plain net.Server on it, as from Node, and the sender keeps listening.
describe("an http.Server or https.Server as the handle", () => {
  const fixtures = {
    "cert.pem": tls.cert,
    "key.pem": tls.key,
    // Nobody connects while both processes listen, so each answer names the one process that could accept.
    "parent.js": `
const { fork } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const [childExe, kind] = process.argv.slice(2);
const mod = require('node:' + kind);
const options = kind === 'https' ? { key: fs.readFileSync('key.pem'), cert: fs.readFileSync('cert.pem') } : {};
const server = mod.createServer(options, (req, res) => res.end('parent'));
const child = fork('child.js', { execPath: childExe });
let port;
const replies = [];
child.on('message', m => replies.shift().resolve(m));
child.on('exit', (code, signal) => {
  for (const { reject } of replies) reject(new Error('the child exited with ' + (code ?? signal)));
});
const send = message => new Promise((resolve, reject) => {
  replies.push({ resolve: got => resolve({ sent, ...got, ...('port' in got && { port: got.port === port }) }), reject });
  const sent = child.send(message, server);
});
const request = () => new Promise((resolve, reject) => {
  mod.get({ port, host: '127.0.0.1', agent: false, rejectUnauthorized: false }, res => {
    let body = '';
    res.setEncoding('utf8').on('data', chunk => (body += chunk)).on('end', () => resolve(body));
  }).on('error', reject);
});
// No HTTP server answers this client. It sends a byte because the socket of an HTTP server can hold a connection back
// until its client has sent something (TCP_DEFER_ACCEPT on Linux), and the child has that socket.
const connect = () => new Promise((resolve, reject) => {
  let data = '';
  const socket = net.connect(port, '127.0.0.1', () => socket.write('x'));
  socket.setEncoding('utf8').on('data', chunk => (data += chunk)).on('end', () => resolve(data)).on('error', reject);
});
(async () => {
  const out = {};
  out.beforeListen = await send('report');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
  out.closedByChild = await send('close');
  out.parentStillServes = await request();
  out.keptByChild = await send('serve');
  await new Promise(resolve => server.close(resolve));
  out.childServes = await connect();
  out.afterClose = await send('report');
  console.log(JSON.stringify(out));
  child.disconnect();
})();
`,
    "child.js": `
const net = require('node:net');
let kept;
process.on('message', (message, handle) => {
  if (handle === undefined) return process.send({ handle: 'undefined' });
  const got = { handle: handle instanceof net.Server ? 'net.Server' : typeof handle, listening: handle.listening, port: handle.address().port };
  if (message === 'close') return handle.close(() => process.send(got));
  kept = handle;
  handle.on('connection', socket => socket.once('data', () => socket.end('child')));
  process.send(got);
});
process.on('disconnect', () => kept.close());
`,
  };

  // NODE_ENV selects which of its server classes Bun.serve returns.
  describe.each([
    ["bun", "bun", bunExe(), undefined],
    ["bun with NODE_ENV=production", "bun", bunExe(), "production"],
    ...(node ? ([["bun", "node", node, undefined]] as const) : []),
  ])("%s parent, %s child", (_parent, _child, childExe, NODE_ENV) => {
    test.concurrent.each(["http", "https"])(
      "an %s.Server that listens arrives as a net.Server, and one that does not listen as the bare message",
      async kind => {
        using dir = tempDir("ipc-handle-http-server", fixtures);
        await using proc = Bun.spawn({
          cmd: [bunExe(), "parent.js", childExe, kind],
          env: { ...bunEnv, NODE_ENV },
          cwd: String(dir),
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stdout: stdout && JSON.parse(stdout), stderr }).toEqual({
          stdout: {
            beforeListen: { sent: true, handle: "undefined" },
            closedByChild: { sent: true, handle: "net.Server", listening: true, port: true },
            parentStillServes: "parent",
            keptByChild: { sent: true, handle: "net.Server", listening: true, port: true },
            childServes: "child",
            afterClose: { sent: true, handle: "undefined" },
          },
          stderr: "",
        });
        expect(exitCode).toBe(0);
      },
    );
  });

  // Node's http.Server listens on the handle of the server that it is given. This one cannot yet, and says so. The
  // child serves HTTP on the socket through the 'connection' event of the server that arrived.
  test.concurrent(
    "http.createServer().listen(received) throws in the child, and 'connection' of the received server serves",
    async () => {
      using dir = tempDir("ipc-handle-http-server-listen", {
        "parent.js": `
const { fork } = require('node:child_process');
const http = require('node:http');
const server = http.createServer((req, res) => res.end('parent'));
const child = fork('child.js');
let finished = false;
child.once('exit', (code, signal) => {
  if (finished) return;
  console.log(JSON.stringify({ childExit: code ?? signal }));
  process.exit(1);
});
server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  child.send('server', server);
  child.once('message', got => {
    // From here on only the child accepts.
    server.close(() => {
      http.get({ port, host: '127.0.0.1', agent: false }, res => {
        let body = '';
        res.setEncoding('utf8').on('data', chunk => (body += chunk)).on('end', () => {
          finished = true;
          console.log(JSON.stringify({ ...got, answer: body }));
          child.disconnect();
        });
      });
    });
  });
});
`,
        "child.js": `
const http = require('node:http');
const web = http.createServer((req, res) => res.end('child'));
let received;
process.on('message', (message, handle) => {
  received = handle;
  let code = 'no error';
  try { web.listen(handle); } catch (error) { code = error.code; }
  handle.on('connection', socket => web.emit('connection', socket));
  process.send({ code, listening: web.listening });
});
process.on('disconnect', () => {
  received.close();
  if (web.listening) web.close();
});
`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "parent.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout && JSON.parse(stdout), stderr }).toEqual({
        stdout: { code: "ERR_INVALID_ARG_VALUE", listening: false, answer: "child" },
        stderr: "",
      });
      expect(exitCode).toBe(0);
    },
  );

  // Node is the parent here and only receives. As the sender it throws on Windows for a server that does not listen:
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/child_process.js#L834-L842
  test.concurrent.skipIf(!node).each(["http", "https"])(
    "node parent, bun child: process.send() takes an %s.Server",
    async kind => {
      using dir = tempDir("ipc-handle-http-server-up", {
        "cert.pem": tls.cert,
        "key.pem": tls.key,
        "parent.js": `
const { fork } = require('node:child_process');
const net = require('node:net');
const [childExe, kind] = process.argv.slice(2);
const child = fork('child.js', [kind], { execPath: childExe });
let finished = false;
const finish = got => {
  if (finished) return;
  finished = true;
  console.log(JSON.stringify(got));
  if (child.connected) child.disconnect();
};
child.once('exit', (code, signal) => finish({ childExit: code ?? signal }));
child.once('message', ({ port }, handle) => {
  const got = { handle: handle instanceof net.Server ? 'net.Server' : typeof handle, listening: handle?.listening, port: handle?.address().port === port };
  if (handle) handle.close();
  finish(got);
});
`,
        "child.js": `
const fs = require('node:fs');
const kind = process.argv[2];
const options = kind === 'https' ? { key: fs.readFileSync('key.pem'), cert: fs.readFileSync('cert.pem') } : {};
const server = require('node:' + kind).createServer(options, (req, res) => res.end('child'));
server.listen(0, '127.0.0.1', () => process.send({ port: server.address().port }, server));
process.once('disconnect', () => server.close());
`,
      });
      await using proc = Bun.spawn({
        cmd: [node!, "parent.js", bunExe(), kind],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout && JSON.parse(stdout), stderr }).toEqual({
        stdout: { handle: "net.Server", listening: true, port: true },
        stderr: "",
      });
      expect(exitCode).toBe(0);
    },
  );

  // The sender is this process, through Bun.spawn's own send(). Then the child sends its server back with process.send().
  test.concurrent.each([
    ["http", http, {}],
    ["https", https, tls],
  ] as const)("Bun.spawn: subprocess.send() and process.send() take an %s.Server", async (kind, mod, options) => {
    using dir = tempDir("ipc-handle-http-server-spawn", {
      "cert.pem": tls.cert,
      "key.pem": tls.key,
      "child.js": `
const fs = require('node:fs');
const net = require('node:net');
const mod = require('node:' + process.argv[2]);
const options = process.argv[2] === 'https' ? { key: fs.readFileSync('key.pem'), cert: fs.readFileSync('cert.pem') } : {};
process.on('message', (message, handle) => {
  const got = { got: handle instanceof net.Server, gotPort: handle.address().port };
  handle.close();
  const server = mod.createServer(options).listen(0, '127.0.0.1', () => {
    process.send({ ...got, port: server.address().port }, server);
    server.close();
  });
});
`,
    });
    await using server = mod.createServer(options, (req, res) => void res.end("parent"));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const received = Promise.withResolvers<[{ got: boolean; gotPort: number; port: number }, net.Server]>();
    await using proc = Bun.spawn({
      cmd: [bunExe(), "child.js", kind],
      env: bunEnv,
      cwd: String(dir),
      stdio: ["ignore", "inherit", "inherit"],
      ipc: (message, _subprocess, handle) => received.resolve([message, handle]),
    });
    // bun-types names only the message of send().
    (proc.send as (message: unknown, handle: unknown) => void)("server", server);
    const [message, handle] = await Promise.race([
      received.promise,
      proc.exited.then(exitCode => {
        throw new Error(`the child exited with ${exitCode} before it answered`);
      }),
    ]);
    try {
      expect({
        ...message,
        handle: handle instanceof net.Server,
        handlePort: (handle.address() as AddressInfo).port,
      }).toEqual({
        got: true,
        gotPort: (server.address() as AddressInfo).port,
        port: message.port,
        handle: true,
        handlePort: message.port,
      });
    } finally {
      handle.close();
    }
    proc.disconnect();
    expect(await proc.exited).toBe(0);
  });

  // An http.Server in a worker listens on a socket of its own process under both policies, so the worker can send it.
  // (A net.Server in a round-robin worker has no socket. Its send() delivers the message alone.) Node's worker has the
  // socket under SCHED_NONE only, and crashes under SCHED_RR when it sends the server.
  describe.each(["rr", "none"])("cluster with NODE_CLUSTER_SCHED_POLICY=%s", policy => {
    test.concurrent.each([
      ["worker.send()", "primary"],
      ["process.send() of a worker", "worker"],
    ])("%s takes an http.Server", async (_name, sender) => {
      using dir = tempDir("ipc-handle-http-server-cluster", {
        "cluster.js": `
const cluster = require('node:cluster');
const http = require('node:http');
const net = require('node:net');
const sender = process.argv[2];
const server = http.createServer((req, res) => res.end('ok'));
const report = (port, handle) => ({ handle: handle instanceof net.Server, port: handle.address().port === port });
if (cluster.isPrimary) {
  const worker = cluster.fork();
  let finished = false;
  const finish = got => {
    finished = true;
    console.log(JSON.stringify(got));
    server.close();
    worker.disconnect();
  };
  worker.once('exit', (code, signal) => {
    if (finished) return;
    console.log(JSON.stringify({ workerExit: code ?? signal }));
    process.exit(1);
  });
  if (sender === 'primary') {
    server.listen(0, '127.0.0.1', () => {
      worker.send({ port: server.address().port }, server);
      worker.once('message', finish);
    });
  } else {
    worker.once('message', ({ port }, handle) => {
      const got = report(port, handle);
      handle.close();
      finish(got);
    });
  }
} else if (sender === 'primary') {
  process.once('message', ({ port }, handle) => {
    process.send(report(port, handle));
    handle.close();
  });
} else {
  server.listen(0, '127.0.0.1', () => process.send({ port: server.address().port }, server));
  process.once('disconnect', () => server.close());
}
`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "cluster.js", sender],
        env: { ...bunEnv, NODE_CLUSTER_SCHED_POLICY: policy },
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout && JSON.parse(stdout), stderr }).toEqual({
        stdout: { handle: true, port: true },
        stderr: "",
      });
      expect(exitCode).toBe(0);
    });
  });

  // The net.Server row goes through the same export of the listening socket.
  test.concurrent.each([
    ["an http.Server", "http"],
    ["a net.Server", "net"],
  ])("%s on a Unix socket arrives as a net.Server on that socket", async (_name, kind) => {
    // A short name: the path of a Unix socket has about 100 bytes.
    using dir = tempDir("ipc-ux", {
      "parent.js": `
const { fork } = require('node:child_process');
const fs = require('node:fs');
const kind = process.argv[2];
const child = fork('child.js');
let finished = false;
child.once('exit', (code, signal) => {
  if (!finished) process.send({ childExit: code ?? signal }, () => process.exit(1));
});
const server = kind === 'http'
  ? require('node:http').createServer((req, res) => res.end('parent'))
  : require('node:net').createServer(socket => socket.end('parent'));
server.listen('h.sock', () => {
  child.send('server', server);
  child.once('message', got => {
    process.send(got, () => {
      // Both processes listen on the socket, and close() would remove its path. So this process waits outside its
      // event loop, where it accepts nothing, until the test has had its answer and ends stdin.
      fs.readSync(0, Buffer.alloc(1));
      finished = true;
      server.close();
      child.disconnect();
      process.disconnect();
    });
  });
});
`,
      "child.js": `
const net = require('node:net');
let received;
process.on('message', (message, handle) => {
  received = handle;
  const isServer = handle instanceof net.Server;
  if (isServer) handle.on('connection', socket => socket.end('child'));
  process.send({ handle: isServer });
});
process.on('disconnect', () => received?.close());
`,
    });
    const reported = Promise.withResolvers<unknown>();
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js", kind],
      env: bunEnv,
      cwd: String(dir),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      ipc: message => reported.resolve(message),
    });
    const stderrText = proc.stderr.text();
    const report = await Promise.race([
      reported.promise,
      proc.exited.then(async exitCode => ({ exitCode, stderr: await stderrText })),
    ]);
    expect(report).toEqual({ handle: true });
    const client = net.connect(join(String(dir), "h.sock")).setEncoding("utf8");
    let data = "";
    client.on("data", chunk => (data += chunk));
    await once(client, "end");
    expect(data).toBe("child");
    proc.stdin.end();
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), stderrText, proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "", stderr: "" });
    expect(exitCode).toBe(0);
  });

  // What goes out is a duplicate of the listening socket, so the send needs one more descriptor. Windows makes no
  // descriptor for the other process. The net.Server row goes through the same export of the listening socket.
  test.concurrent.skipIf(isWindows).each([
    ["an http.Server", "http"],
    ["an https.Server", "https"],
    ["a net.Server", "net"],
  ])(
    "send() of %s fails with EMFILE when no descriptor is left, and the next send() delivers it",
    async (_name, kind) => {
      using dir = tempDir("ipc-handle-http-server-emfile", {
        "cert.pem": tls.cert,
        "key.pem": tls.key,
        "parent.js": `
const { fork } = require('node:child_process');
const fs = require('node:fs');
const kind = process.argv[2];
const mod = require('node:' + kind);
const options = kind === 'https' ? { key: fs.readFileSync('key.pem'), cert: fs.readFileSync('cert.pem') } : {};
const server = kind === 'net' ? mod.createServer() : mod.createServer(options, (req, res) => res.end('parent'));
const child = fork('child.js');
const replies = [];
child.on('message', m => replies.shift().resolve(m));
child.on('exit', (code, signal) => {
  for (const { reject } of replies) reject(new Error('the child exited with ' + (code ?? signal)));
});
const reply = () => new Promise((resolve, reject) => replies.push({ resolve, reject }));
(async () => {
  const out = {};
  // A debug build reads its internal modules from files. This send loads what send() needs while it still can.
  const loaded = reply();
  child.send('before listen()', server);
  await loaded;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const held = [];
  try {
    for (;;) held.push(fs.openSync(process.execPath, 'r'));
  } catch (error) {
    if (error.code !== 'EMFILE') throw error;
  }
  const failed = new Promise(resolve => {
    out.sent = child.send('no descriptor', server, error => resolve(error && error.code));
  });
  for (const fd of held) fs.closeSync(fd);
  out.error = await failed;
  // Nothing went out for the failed send, so the next answer of the child is for this one.
  const arrived = reply();
  out.sentAgain = child.send('again', server);
  out.childGot = await arrived;
  console.log(JSON.stringify(out));
  server.close();
  child.disconnect();
})();
`,
        "child.js": `
const net = require('node:net');
process.on('message', (message, handle) => {
  process.send({ message, handle: handle === undefined ? 'undefined' : handle instanceof net.Server ? 'net.Server' : typeof handle });
  handle?.close();
});
`,
      });
      await using proc = Bun.spawn({
        cmd: ["/bin/sh", "-c", 'ulimit -n 128 && exec "$@"', "sh", bunExe(), "parent.js", kind],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout && JSON.parse(stdout), stderr }).toEqual({
        stdout: {
          sent: false,
          error: "EMFILE",
          sentAgain: true,
          childGot: { message: "again", handle: "net.Server" },
        },
        stderr: "",
      });
      expect(exitCode).toBe(0);
    },
  );
});

const runtimes = [["bun", bunExe()], ...(node ? [["node", node]] : [])];
describe.each(runtimes)("%s: process.send(message, handle), then disconnect()", (runtime, exe) => {
  // node: a sent socket is detached from the sender's net.Socket (no 'end'/'close' there when the
  // receiver finishes with it), and disconnect() waits for the messages queued behind an un-acked
  // handle to be delivered. https://github.com/nodejs/node/blob/v26.3.0/lib/internal/child_process.js
  test.concurrent(
    "handoff detaches the sender's socket; disconnect() reports disconnected at once but flushes messages queued behind the handle",
    async () => {
      using dir = tempDir("ipc-handle-detach-flush", {
        "parent.js": `
const { fork } = require('node:child_process');
const net = require('node:net');
const child = fork('child.js');
const senderEvents = [];
let client, connectedAfterDisconnect, secondDisconnect = 'no error';
child.on('error', e => { secondDisconnect = e.code; });
const server = net.createServer(sock => {
  sock.on('end', () => senderEvents.push('end'));
  sock.on('close', () => senderEvents.push('close'));
  child.send('sock', sock);
  child.send({ type: 'after-handle' });
  child.disconnect();
  // While the queue behind the handle drains, the channel already reports disconnected.
  connectedAfterDisconnect = child.connected;
  child.disconnect();
});
child.on('exit', code => {
  client.destroy();
  server.close(() => console.log(JSON.stringify({ childSawQueuedMessage: code === 0, senderEvents, connectedAfterDisconnect, secondDisconnect })));
});
server.listen(0, '127.0.0.1', () => {
  client = net.connect(server.address().port, '127.0.0.1');
  client.on('error', () => {});
});
`,
        "child.js": `
let sawQueued = false;
process.on('message', (m, sock) => { if (sock) sock.destroy(); else sawQueued = m.type === 'after-handle'; });
process.on('disconnect', () => process.exit(sawQueued ? 0 : 3));
`,
      });
      await using proc = Bun.spawn({
        cmd: [exe, "parent.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
        out: {
          childSawQueuedMessage: true,
          senderEvents: [],
          connectedAfterDisconnect: false,
          secondDisconnect: "ERR_IPC_DISCONNECTED",
        },
        stderr: "",
      });
      expect(exitCode).toBe(0);
    },
  );

  // The child sends a server and disconnects at once. node: process.connected drops immediately, a
  // second disconnect() errors, and the parent receives the server, then the message queued behind
  // it (the child only sends it once the handle is acked), then 'disconnect'. The parent reports on
  // 'close', which a fork()ed child reaches only after 'exit', the IPC 'disconnect' and the end of
  // the stderr pipe; 'exit' alone can run before the other two.
  test.concurrent("a handle sent right before the child's disconnect() is delivered, in send order", async () => {
    using dir = tempDir("ipc-handle-then-disconnect", {
      "parent.js": `
const { fork } = require('node:child_process');
const child = fork('child.js', { stdio: ['ignore', 'inherit', 'pipe', 'ipc'] });
const got = [];
let childReport = '';
child.stderr.on('data', d => { childReport += d; });
child.on('message', (m, h) => { got.push(h ? 'handle:' + m : m); if (h) h.close(); });
child.on('disconnect', () => got.push('disconnect'));
child.on('close', code => console.log(JSON.stringify({ got, code, child: JSON.parse(childReport) })));
`,
      "child.js": `
const net = require('node:net');
const server = net.createServer().listen(0, '127.0.0.1', () => {
  process.send('srv', server);
  process.send('after-handle');
  process.disconnect();
  const connectedAfterDisconnect = process.connected;
  let secondDisconnect = 'no error';
  process.once('error', e => { secondDisconnect = e.code; });
  process.disconnect();
  process.on('disconnect', () => { process.stderr.write(JSON.stringify({ connectedAfterDisconnect, secondDisconnect })); server.close(); });
});
`,
    });
    await using proc = Bun.spawn({
      cmd: [exe, "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ out: JSON.parse(stdout.trim()), stderr }).toEqual({
      out: {
        got: ["handle:srv", "after-handle", "disconnect"],
        code: 0,
        child: { connectedAfterDisconnect: false, secondDisconnect: "ERR_IPC_DISCONNECTED" },
      },
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  // "big" does not fit in the buffer of the channel, so what follows is still queued.
  test.concurrent.each([
    { from: "parent", serialization: "json", sends: ["big", "a+handle", "b"] },
    { from: "parent", serialization: "advanced", sends: ["big", "a+handle", "b"] },
    { from: "parent", serialization: "json", sends: ["big+handle", "a"] },
    { from: "parent", serialization: "json", sends: ["big", "a+handle", "b", "c+handle", "d"] },
    { from: "child", serialization: "json", sends: ["big", "a+handle", "b"] },
    { from: "child", serialization: "advanced", sends: ["big", "a+handle", "b"] },
    // On Windows, a write is reported later whatever its size.
    { from: "parent", serialization: "json", sends: ["a+handle", "b"] },
  ])("the $from delivers $sends ($serialization)", async ({ from, serialization, sends }) => {
    using dir = tempDir("ipc-handle-queued-disconnect", {
      "index.js": `
const isChild = process.argv[2] === "child";
const open = () => isChild ? process : require("node:child_process").fork(__filename, ["child"], { serialization: "${serialization}" });
const log = [];
process.on("exit", () => console.log(JSON.stringify(log)));
if (isChild === ${from === "child"}) {
  const server = require("node:net").createServer().listen(0, "127.0.0.1", () => {
    const channel = open();
    channel.on("disconnect", () => server.close());
    for (const send of ${JSON.stringify(sends)}) {
      const [name, handle] = send.split("+");
      const message = { name, pad: Buffer.alloc(name === "big" ? 2 << 20 : 0, "x").toString() };
      channel.send(message, handle && server, error => log.push("sent " + send + " " + error));
    }
    channel.disconnect();
    log.push("connected " + channel.connected);
  });
} else {
  open().on("message", ({ name }, handle) => {
    log.push(name + (handle ? "+handle" : ""));
    handle?.close();
  });
}
`,
    });
    await using proc = Bun.spawn({
      cmd: [exe, "index.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const logs = stdout.trim().split("\n").sort();
    const sender = ["connected false", ...sends.map(send => `sent ${send} null`)];
    expect({ logs, stderr }).toEqual({ logs: [JSON.stringify(sends), JSON.stringify(sender)], stderr: "" });
    expect(exitCode).toBe(0);
  });

  test.concurrent.skipIf(isWindows)("a handle that found the channel full arrives", async () => {
    using dir = tempDir("ipc-handle-full-channel", {
      "parent.js": `
const child = require("node:child_process").fork("child.js");
child.on("message", (message, handle) => handle?.close(() => console.log(message)));
const deadline = Date.now() + 120_000;
while (!require("node:fs").existsSync("full") && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
`,
      "child.js": `
const fs = require("node:fs");
const server = require("node:net").createServer().listen(0, "127.0.0.1", () => process.send("open", () => {
  for (const line of ['"' + Buffer.alloc(1000, "x") + '"\\n', "0\\n"]) {
    try {
      for (;;) fs.writeSync(3, line);
    } catch (error) {
      if (error.code !== "EAGAIN") throw error;
    }
  }
  // Nothing can be written before the parent reads.
  process.send("server", server, () => fs.existsSync("full") || (console.log("lost"), process.exit()));
  process.disconnect();
  process.on("disconnect", () => server.close());
  setImmediate(setImmediate, () => fs.writeFileSync("full", ""));
}));
process.on("exit", () => fs.writeFileSync("full", ""));
`,
    });
    await using proc = Bun.spawn({
      cmd: [exe, "parent.js"],
      env: { ...bunEnv, BUN_FEATURE_FLAG_NO_ORPHANS: "1" },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // Not as node on macOS, which takes EMSGSIZE for a failure and then waits for an ack that cannot come.
    const log = runtime === "node" && isMacOS ? "lost\n" : "server\n";
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: log, stderr: "", exitCode: 0 });
  });

  // The child never reads the channel. Windows waits for the write in progress before it closes a pipe.
  test.concurrent.each([
    {
      ends: "when the peer is killed",
      handle: "server",
      turns: 10,
      // Not as node, which calls disconnect() a second time at the end of the channel.
      log: { bun: "kill\ndisconnect\n", node: "kill\nERR_IPC_DISCONNECTED\n" }[runtime],
    },
    ...(isWindows ? [] : [{ ends: "at once without a handle", handle: undefined, turns: 0, log: "disconnect\n" }]),
  ])("the wait ends $ends", async ({ handle, turns, log }) => {
    using dir = tempDir("ipc-handle-queued-disconnect-ends", {
      "parent.js": `
const server = require("node:net").createServer().listen(0, "127.0.0.1", () => {
  const child = require("node:child_process").fork("child.js", { stdio: ["pipe", "inherit", "inherit", "ipc"] });
  const end = event => { console.log(event); child.kill("SIGKILL"); server.close(); };
  child.on("disconnect", () => end("disconnect")).on("error", error => end(error.code));
  child.send(Buffer.alloc(2 << 20, "x").toString());
  child.send("a", ${handle});
  child.disconnect();
  let turns = ${turns};
  if (turns) setImmediate(function turn() {
    if (--turns) return setImmediate(turn);
    console.log("kill");
    child.kill("SIGKILL");
  });
});
`,
      "child.js": `require("node:fs").readSync(0, Buffer.alloc(1));`,
    });
    await using proc = Bun.spawn({
      cmd: [exe, "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: log, stderr: "", exitCode: 0 });
  });
});

// On Windows both processes wake up for each connection on the shared listening socket, and the one that lost the race
// used to block in accept() until the next connection. A third process connects one at a time, so both acceptors are
// idle when a connection arrives. After each one the parent must handle an IPC message and the child must answer a ping.
test.skipIf(!isWindows)(
  "a net.Server sent to a child doesn't block either process's event loop in accept()",
  async () => {
    using dir = tempDir("ipc-handle-shared-accept", {
      "parent.js": `
const { fork } = require('node:child_process');
const net = require('node:net');
const N = 100;
const accepted = { parent: 0, child: 0 };
const server = net.createServer(socket => { accepted.parent++; socket.destroy(); });
const acceptor = fork('child.js', ['acceptor']);
const client = fork('child.js', ['client']);
const connect = i => client.send({ port: server.address().port, i });
client.on('message', ({ closed }) => acceptor.send({ ping: closed }));
acceptor.on('message', m => {
  if (m === 'ready') return connect(0);
  accepted.child = m.accepted;
  if (m.pong + 1 < N) return connect(m.pong + 1);
  server.close();
  client.disconnect();
  acceptor.disconnect();
});
acceptor.on('exit', code => console.log(JSON.stringify({ ...accepted, code })));
server.listen(0, '127.0.0.1', () => acceptor.send('server', server));
`,
      "child.js": `
const net = require('node:net');
if (process.argv[2] === 'acceptor') {
  let accepted = 0;
  process.on('message', (m, server) => {
    if (m !== 'server') return process.send({ pong: m.ping, accepted });
    server.on('connection', socket => { accepted++; socket.destroy(); });
    process.on('disconnect', () => server.close());
    process.send('ready');
  });
} else {
  process.on('message', ({ port, i }) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.on('error', () => {});
    socket.on('close', () => process.send({ closed: i }));
  });
}
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const { parent, child, code } = JSON.parse(stdout.trim());
    expect({ accepted: parent + child, parentAccepted: parent > 0, childAccepted: child > 0, code, stderr }).toEqual({
      accepted: 100,
      parentAccepted: true,
      childAccepted: true,
      code: 0,
      stderr: "",
    });
    expect(exitCode).toBe(0);
  },
);

// The parent connects and sends the socket to the child with keepOpen, so both hold the one connection. One of them
// exits without closing it, and the other one then writes its own name and ends the connection.
describe("a net.Socket that the parent and the child both hold", () => {
  test.concurrent.each([
    { leaves: "parent", stays: "child" },
    { leaves: "child", stays: "parent" },
  ])("still sends from the $stays after the $leaves exited", async ({ leaves, stays }) => {
    const accepted = Promise.withResolvers<net.Socket>();
    const closed = Promise.withResolvers<string[]>();
    await using server = net.createServer({ allowHalfOpen: true }, socket => {
      const events: string[] = [];
      socket.setEncoding("utf8");
      socket.on("data", chunk => events.push(String(chunk)));
      socket.on("error", (err: NodeJS.ErrnoException) => events.push(String(err.code)));
      socket.on("end", () => {
        events.push("end");
        socket.end();
      });
      socket.on("close", () => closed.resolve(events));
      accepted.resolve(socket);
    });
    await once(server.listen(0, "127.0.0.1"), "listening");

    using dir = tempDir("ipc-handle-one-holder-exits", {
      "parent.js": `
const { fork } = require('node:child_process');
const net = require('node:net');
const [port, leaves] = process.argv.slice(2);
// Windows ends a child together with its parent unless it is detached.
const child = fork('child.js', [leaves], { detached: leaves === 'parent', stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
const socket = net.connect(Number(port), '127.0.0.1', () => child.send('socket', socket, { keepOpen: true }));
if (leaves === 'parent') child.on('message', () => process.exit(0));
else child.on('exit', () => socket.end('parent'));
`,
      "child.js": `
setTimeout(() => process.exit(1), 60_000).unref();
process.on('message', (message, socket) => {
  if (process.argv[2] === 'child') process.exit(0);
  // The test writes once the parent is gone.
  socket.on('data', () => socket.end('child'));
  process.send('received');
});
`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "parent.js", String((server.address() as AddressInfo).port), leaves],
      // The child has to outlive the parent.
      env: { ...bunEnv, BUN_FEATURE_FLAG_NO_ORPHANS: undefined },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const socket = await accepted.promise;
    try {
      if (leaves === "parent") {
        await proc.exited;
        if (socket.writable) socket.write("go");
      }
      expect(await closed.promise).toEqual([stays, "end"]);
    } finally {
      socket.destroy();
    }
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "", stderr: "" });
    expect(exitCode).toBe(0);
  });
});

// The handle stays with the sender until the receiver acks, and goes on sending the chunk it holds.
describe.skipIf(isWindows).each([
  ["bun", bunExe()],
  ["node", node],
])("a net.Socket that is sent with a write in flight, under %s", (_, exe) => {
  const canceled = ["in flight: ECANCELED", "queued: ECANCELED", "error: ECANCELED", "close"];
  const flushed = ["in flight: ok", "queued: ERR_SOCKET_CLOSED", "error: ERR_SOCKET_CLOSED", "close"];
  test.concurrent.skipIf(!exe).each([
    { module: "net", first: "ack", log: canceled },
    { module: "net", first: "read", log: flushed },
    { module: "http", first: "ack", log: canceled },
    { module: "http", first: "read", log: flushed },
  ])("hears how it ended: node:$module, the $first comes first", async ({ module, first, log }) => {
    using dir = tempDir("ipc-handle-write-in-flight", {
      "parent.js": `
const [module_, first] = process.argv.slice(2);
const child = require('node:child_process').fork('child.js', { stdio: ['pipe', 'inherit', 'inherit', 'ipc'] });
const server = require('node:' + module_).createServer().listen('s.sock', () => {
  const peer = require('node:net').connect('s.sock').pause();
  server.on('connection', socket => {
    socket.on('error', err => console.log('error:', err.code));
    socket.on('close', () => {
      console.log('close');
      child.kill();
      process.exit(0);
    });
    socket.write(Buffer.alloc(8 * 1024 * 1024), err => console.log('in flight:', err?.code ?? 'ok'));
    socket.write('x', err => console.log('queued:', err?.code ?? 'ok'));
    child.send('socket', socket);
    if (first === 'ack') child.stdin.write('x');
    else peer.resume();
  });
});
`,
      "child.js": `
process.on('message', () => {});
// It reads nothing from the channel, so it acks nothing, until it's told to.
require('node:fs').readSync(0, Buffer.alloc(1));
`,
    });
    await using proc = Bun.spawn({
      cmd: [exe!, "parent.js", module, first],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ log: stdout.trim().split("\n"), stderr }).toEqual({ log, stderr: "" });
    expect(exitCode).toBe(0);
  });
});

test.skipIf(!isWindows)("sending a dgram.Socket fails with ENOTSUP on Windows", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const child = require("child_process").spawn(process.execPath, ["-e", "process.on('message', () => {})"], {
         stdio: ["ignore", "inherit", "inherit", "ipc"],
       });
       const socket = require("dgram").createSocket("udp4").bind(0, "127.0.0.1", () => {
         child.send("x", socket, error => {
           console.log(error.code);
           socket.close();
           child.disconnect();
         });
       });`,
    ],
    env: bunEnv,
    stderr: "inherit",
  });
  expect(await proc.stdout.text()).toBe("ENOTSUP\n");
  expect(await proc.exited).toBe(0);
});
