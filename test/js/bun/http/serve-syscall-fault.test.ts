import { socketFaultInjection as fault } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tls as certs, isLinux, isWindows, tempDir } from "harness";
import net from "node:net";
import { join } from "node:path";
import nodeTls from "node:tls";

const skip = !fault.available() || isWindows;

// Bun.serve is the server; faults are armed inside the server subprocess so
// only the server's bsd_* calls are affected.

async function spawnServer(body: string, env: Record<string, string> = {}) {
  const proc = Bun.spawn({
    cmd: [bunExe(), "-e", body],
    env: { ...bunEnv, BUN_DEBUG_QUIET_LOGS: "1", ...env },
    stderr: "pipe",
    stdout: "pipe",
  });
  const reader = proc.stdout.getReader();
  let line = "";
  while (!line.includes("\n")) {
    const { value, done } = await reader.read();
    if (done) throw new Error("server exited before ready: " + (await proc.stderr.text()));
    line += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  return { proc, port: Number(line.trim()) };
}

describe.skipIf(skip)("Bun.serve under injected syscall faults", () => {
  test("send → short writes (1 byte) deliver complete fixed-length body", async () => {
    const { proc, port } = await spawnServer(/* js */ `
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const s = Bun.serve({ port: 0, hostname: "127.0.0.1",
        fetch: () => new Response(Buffer.alloc(16384, 0x61)) });
      fault.set({ syscall: "send", action: "short", bytes: 1, repeat: -1 });
      fault.set({ syscall: "writev", action: "short", bytes: 1, repeat: -1 });
      console.log(s.port);
      process.on("SIGTERM", () => { fault.clear(); s.stop(true); process.exit(0); });
    `);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      const buf = await res.arrayBuffer();
      expect({ status: res.status, length: buf.byteLength }).toEqual({ status: 200, length: 16384 });
    } finally {
      proc.kill("SIGTERM");
      await proc.exited;
    }
    expect(proc.signalCode).toBeNull();
    expect(proc.exitCode).toBe(0);
  });

  test("send → short writes deliver complete streaming ReadableStream body", async () => {
    const { proc, port } = await spawnServer(/* js */ `
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const s = Bun.serve({ port: 0, hostname: "127.0.0.1",
        fetch: () => new Response(new ReadableStream({
          start(c) { for (let i = 0; i < 8; i++) c.enqueue(Buffer.alloc(1024, i)); c.close(); }
        })) });
      fault.set({ syscall: "send", action: "short", bytes: 7, repeat: -1 });
      fault.set({ syscall: "writev", action: "short", bytes: 7, repeat: -1 });
      console.log(s.port);
      process.on("SIGTERM", () => { fault.clear(); s.stop(true); process.exit(0); });
    `);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      const buf = new Uint8Array(await res.arrayBuffer());
      expect(buf.length).toBe(8 * 1024);
      for (let i = 0; i < 8; i++) expect(buf[i * 1024]).toBe(i);
    } finally {
      proc.kill("SIGTERM");
      await proc.exited;
    }
    expect(proc.signalCode).toBeNull();
    expect(proc.exitCode).toBe(0);
  });

  // The response writer takes a failed send for backpressure and would send the same bytes again.
  // A body above 16 KB is not copied into the cork buffer and leaves through writev().
  test.each([
    ["send", 16384],
    ["writev", 32768],
  ] as const)(
    "%s → more bytes than it was given: that connection ends and the server goes on",
    async (syscall, length) => {
      const { proc, port } = await spawnServer(/* js */ `
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const s = Bun.serve({ port: 0, hostname: "127.0.0.1",
        fetch(req) {
          if (req.url.endsWith("/excess")) fault.set({ syscall: "${syscall}", action: "excess" });
          return new Response(Buffer.alloc(${length}, 0x61));
        } });
      console.log(s.port);
      process.on("SIGTERM", () => { fault.clear(); s.stop(true); process.exit(0); });
    `);
      const lengthOrCode = (path: string) =>
        fetch(`http://127.0.0.1:${port}/${path}`)
          .then(res => res.arrayBuffer())
          .then(
            body => body.byteLength,
            error => error.code,
          );
      try {
        expect(await lengthOrCode("excess")).toBe("ECONNRESET");
        expect(await lengthOrCode("")).toBe(length);
      } finally {
        proc.kill("SIGTERM");
        await proc.exited;
      }
      expect(proc.signalCode).toBeNull();
      expect(proc.exitCode).toBe(0);
    },
  );

  test("recv → short reads (1 byte) deliver complete request body to handler", async () => {
    const { proc, port } = await spawnServer(/* js */ `
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const s = Bun.serve({ port: 0, hostname: "127.0.0.1",
        fetch: async (req) => new Response(String((await req.arrayBuffer()).byteLength)) });
      fault.set({ syscall: "recv", action: "short", bytes: 1, repeat: -1 });
      console.log(s.port);
      process.on("SIGTERM", () => { fault.clear(); s.stop(true); process.exit(0); });
    `);
    try {
      const body = Buffer.alloc(4096, "P");
      const res = await fetch(`http://127.0.0.1:${port}/`, { method: "POST", body });
      expect(await res.text()).toBe(String(body.length));
    } finally {
      proc.kill("SIGTERM");
      await proc.exited;
    }
    expect(proc.signalCode).toBeNull();
    expect(proc.exitCode).toBe(0);
  });

  test("https: send → short writes deliver complete body over TLS", async () => {
    const { proc, port } = await spawnServer(
      /* js */ `
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const s = Bun.serve({ port: 0, hostname: "127.0.0.1",
        tls: { key: process.env.KEY, cert: process.env.CERT },
        fetch: () => new Response(Buffer.alloc(8192, 0x54)) });
      fault.set({ syscall: "send", action: "short", bytes: 3, repeat: -1 });
      fault.set({ syscall: "writev", action: "short", bytes: 3, repeat: -1 });
      console.log(s.port);
      process.on("SIGTERM", () => { fault.clear(); s.stop(true); process.exit(0); });
    `,
      { KEY: certs.key, CERT: certs.cert },
    );
    try {
      const res = await fetch(`https://127.0.0.1:${port}/`, { tls: { ca: certs.cert } });
      const buf = await res.arrayBuffer();
      expect({ status: res.status, length: buf.byteLength }).toEqual({ status: 200, length: 8192 });
    } finally {
      proc.kill("SIGTERM");
      await proc.exited;
    }
    expect(proc.signalCode).toBeNull();
    expect(proc.exitCode).toBe(0);
  });

  test("client abort under server-side 1-byte sends: every response reaches a terminal state", async () => {
    const { proc, port } = await spawnServer(/* js */ `
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const s = Bun.serve({ port: 0, hostname: "127.0.0.1",
        fetch: () => new Response(new ReadableStream({
          start(c) { c.enqueue(Buffer.alloc(32768, 0x42)); c.close(); }
        })) });
      fault.set({ syscall: "send", action: "short", bytes: 1, repeat: -1 });
      fault.set({ syscall: "writev", action: "short", bytes: 1, repeat: -1 });
      console.log(s.port);
      // Graceful stop() resolves only once every in-flight response has
      // reached a terminal state, so a leaked/hung response = test timeout.
      process.on("SIGTERM", () => { fault.clear(); s.stop().then(() => process.exit(0)); });
    `);
    try {
      const N = 6;
      await Promise.all(
        Array.from({ length: N }, async () => {
          const c = new AbortController();
          const res = await fetch(`http://127.0.0.1:${port}/`, { signal: c.signal });
          const reader = res.body!.getReader();
          await reader.read();
          c.abort();
        }),
      );
    } finally {
      proc.kill("SIGTERM");
      await proc.exited;
    }
    expect(proc.signalCode).toBeNull();
    expect(proc.exitCode).toBe(0);
  });

  // Over https the bytes that no send takes are sealed records, which wait in the TLS layer and not in uWS.
  test.each([
    ["http", false],
    ["https", true],
  ] as const)(
    "server.timeout() holds until the end of a response that no send takes from the cork buffer is out over %s",
    async (protocol, secure) => {
      const { proc, port } = await spawnServer(
        /* js */ `
      const { socketFaultInjection: fault, sweepSocketTimers } = require("bun:internal-for-testing");
      const turn = () => new Promise(setImmediate);
      let requests = 0;
      const s = Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 1,
        tls: process.env.KEY ? { key: process.env.KEY, cert: process.env.CERT } : undefined,
        routes: {
          // One second ends at the first or the second sweep.
          "/sweep": async (req, server) => {
            server.timeout(req, 0);
            for (let i = 0; i < 2; i++) { await turn(); sweepSocketTimers(1); }
            return new Response("swept");
          },
        },
        fetch(req, server) {
          // 16 sweeps.
          server.timeout(req, 60);
          if (++requests === 1) {
            // The response ends with all of its bytes in the cork buffer, and no send moves one of them.
            fault.set({ syscall: "send", action: "zero", repeat: -1 });
            fault.set({ syscall: "writev", action: "zero", repeat: -1 });
            setImmediate(async () => {
              for (let i = 0; i < 3; i++) { sweepSocketTimers(1); await turn(); }
              fault.clear();
            });
          }
          return new Response("tail");
        } });
      console.log(s.port);
      process.on("SIGTERM", () => { fault.clear(); s.stop(true); process.exit(0); });
    `,
        secure ? { KEY: certs.key, CERT: certs.cert } : { KEY: "", CERT: "" },
      );
      const socket = secure
        ? nodeTls.connect({ port, host: "127.0.0.1", ca: certs.cert })
        : net.connect(port, "127.0.0.1");
      try {
        const request = "GET / HTTP/1.1\r\nHost: x\r\n\r\n";
        let wire = "";
        let isClosed = false;
        let wake = Promise.withResolvers<void>();
        socket.on("error", () => {});
        socket.on("data", chunk => ((wire += chunk), wake.resolve()));
        socket.on("close", () => ((isClosed = true), wake.resolve()));
        // Resolves with the wire once it ends with the response, or once the server has closed the connection.
        async function response() {
          while (!wire.endsWith("\r\n\r\ntail") && !isClosed) {
            wake = Promise.withResolvers<void>();
            await wake.promise;
          }
          return wire;
        }
        socket.write(request);
        expect(await response()).toEndWith("\r\n\r\ntail");
        // The response is out, so the connection is under idleTimeout again.
        wire = "";
        const swept = await fetch(`${protocol}://127.0.0.1:${port}/sweep`, { tls: { ca: certs.cert } });
        expect(await swept.text()).toBe("swept");
        socket.write(request);
        expect({ wire: await response(), isClosed }).toEqual({ wire: "", isClosed: true });
      } finally {
        socket.destroy();
        proc.kill("SIGTERM");
        await proc.exited;
      }
      expect(proc.signalCode).toBeNull();
      expect(proc.exitCode).toBe(0);
    },
  );

  test("server.timeout() before server.upgrade() leaves the 101 and the first frame in one send", async () => {
    const { proc, port } = await spawnServer(/* js */ `
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const s = Bun.serve({ port: 0, hostname: "127.0.0.1",
        websocket: {
          open(ws) { ws.send("first-frame"); },
          // The client sends a frame once it has the 101.
          message(ws) { ws.terminate(); },
        },
        fetch(req, server) {
          server.timeout(req, 60);
          // Only the first send from here on moves bytes, so a first frame that isn't in it never leaves.
          fault.set({ syscall: "send", action: "zero", after: 1, repeat: -1 });
          if (server.upgrade(req)) return;
          return new Response("no upgrade", { status: 400 });
        } });
      console.log(s.port);
      process.on("SIGTERM", () => { fault.clear(); s.stop(true); process.exit(0); });
    `);
    try {
      // An unmasked text frame of 11 bytes.
      const frame = "\x81\x0bfirst-frame";
      // The wire up to the frame, or up to the close if the frame didn't come.
      const wire = Promise.withResolvers<string>();
      const socket = net.connect(port, "127.0.0.1");
      let received = "";
      let asked = false;
      socket.on("error", () => {});
      socket.on("data", chunk => {
        received += chunk.toString("latin1");
        if (received.endsWith(frame)) return wire.resolve(received);
        if (!asked && received.includes("\r\n\r\n")) {
          asked = true;
          // A masked text frame "done" with a zero mask.
          socket.write(Buffer.from([0x81, 0x84, 0, 0, 0, 0, 0x64, 0x6f, 0x6e, 0x65]));
        }
      });
      socket.on("close", () => wire.resolve(received));
      socket.write(
        "GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n" +
          "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
      );
      try {
        const got = await wire.promise;
        expect({ switched: got.startsWith("HTTP/1.1 101 "), firstFrame: got.endsWith(frame) }).toEqual({
          switched: true,
          firstFrame: true,
        });
      } finally {
        socket.destroy();
      }
    } finally {
      proc.kill("SIGTERM");
      await proc.exited;
    }
    expect(proc.signalCode).toBeNull();
    expect(proc.exitCode).toBe(0);
  });

  test("poll_start → Bun.serve throws the injected errno", async () => {
    using dir = tempDir("serve-listen-fault", {});
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        /* js */ `
          const { socketFaultInjection: fault } = require("bun:internal-for-testing");
          const { errno } = require("os").constants;
          const { getSystemErrorName } = require("util");
          const out = {};
          for (const [label, name, address] of [
            ["tcp EACCES", "EACCES", { hostname: "127.0.0.1", port: 0 }],
            ["tcp ENOBUFS", "ENOBUFS", { hostname: "127.0.0.1", port: 0 }],
            ["unix ENOBUFS", "ENOBUFS", { unix: process.env.SOCKET_PATH }],
          ]) {
            fault.set({ syscall: "poll_start", action: "errno", errno: errno[name], repeat: 1 });
            try {
              Bun.serve({ ...address, fetch: () => new Response() }).stop(true);
              out[label] = "listening";
            } catch (e) {
              out[label] = [e.code, e.syscall, e.errno < 0 ? getSystemErrorName(e.errno) : e.errno];
            } finally {
              fault.clear();
            }
          }
          console.log(JSON.stringify(out));
        `,
      ],
      env: { ...bunEnv, SOCKET_PATH: join(String(dir), "fault.sock") },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ out: JSON.parse(stdout || "null"), stderr }).toEqual({
      out: {
        "tcp EACCES": ["EACCES", "listen", "EACCES"],
        "tcp ENOBUFS": ["ENOBUFS", "listen", "ENOBUFS"],
        "unix ENOBUFS": ["ENOBUFS", "listen", "ENOBUFS"],
      },
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });
});

// The dispatcher removes a paused socket from the epoll set when its peer hangs up, so resuming it
// is a new EPOLL_CTL_ADD that can fail. The other backends never do that.
describe.skipIf(skip || !isLinux)("Bun.serve: resuming a request socket fails in the kernel", () => {
  const ping = "HTTP/1.1 200 OK, pong";
  const bodyFails = [`before: ${ping}`, "abort", "body: rejected AbortError", `after: ${ping}`, "done"];

  test.each([
    ["body-buffered", bodyFails],
    ["body-stream", bodyFails],
    ["response-ends", [`before: ${ping}`, `after: ${ping}`, "done"]],
  ])("%s", async (mode, expected) => {
    using dir = tempDir("serve-resume-fault", {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "serve-resume-fault-fixture.ts"), mode, join(String(dir), "s.sock")],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().split("\n"), stderr: exitCode === 0 ? "" : stderr.slice(-3000) }).toEqual({
      stdout: expected,
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });
});
