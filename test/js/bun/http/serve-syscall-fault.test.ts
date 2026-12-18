import { socketFaultInjection as fault } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tls as certs, isLinux, isWindows, tempDir } from "harness";
import { once } from "node:events";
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

// A response can end while uWS, or the TLS layer under it, still holds bytes that the kernel did not take. The
// connection belongs to that response until they are out: what arrives behind it waits, and an error response goes
// out behind it.
describe.skipIf(skip).each([
  ["http", false],
  ["https", true],
] as const)("%s: the kernel takes a part of a response that has ended", (_, secure) => {
  const env = { KEY: certs.key, CERT: certs.cert, SECURE: secure ? "1" : "" };
  // "/js" arms `rule` before it answers, so a TLS handshake is over by then. "/small" runs no JavaScript.
  // "/stop" closes the connection, with what it has not sent.
  const serverSource = (rule: string) => /* js */ `
    const { socketFaultInjection: fault } = require("bun:internal-for-testing");
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: process.env.SECURE ? { key: process.env.KEY, cert: process.env.CERT } : undefined,
      routes: { "/small": new Response("small-ok") },
      fetch(req) {
        if (req.url.endsWith("/stop")) {
          server.stop(true);
          return new Response("stopped");
        }
        fault.set(${rule});
        return new Response("js-ok");
      },
    });
    console.log(server.port);
    process.on("SIGTERM", () => { fault.clear(); server.stop(true); process.exit(0); });
  `;
  const get = (path: string) => `GET ${path} HTTP/1.1\r\nHost: x\r\n\r\n`;
  const ok = (body: string) => ({ status: "HTTP/1.1 200 OK", body });
  const badRequest = { status: "HTTP/1.1 400 Bad Request", body: "" };

  // The whole responses of a reply, framed by Content-Length, and the number of bytes behind them.
  function parseReply(reply: string) {
    const responses: { status: string; body: string }[] = [];
    for (let headEnd: number; (headEnd = reply.indexOf("\r\n\r\n")) !== -1;) {
      const head = reply.slice(0, headEnd);
      const length = Number(/^content-length: (\d+)$/im.exec(head)?.[1] ?? 0);
      if (reply.length < headEnd + 4 + length) break;
      responses.push({
        status: head.slice(0, head.indexOf("\r\n")),
        body: reply.slice(headEnd + 4, headEnd + 4 + length),
      });
      reply = reply.slice(headEnd + 4 + length);
    }
    return { responses, rest: reply.length };
  }

  async function connect(port: number) {
    const socket = secure
      ? nodeTls.connect({ port, host: "127.0.0.1", ca: certs.cert })
      : net.connect(port, "127.0.0.1");
    let reply = "";
    let error: string | undefined;
    socket.on("data", chunk => (reply += chunk.toString("latin1")));
    socket.on("error", (e: NodeJS.ErrnoException) => (error = e.code));
    const closed = Promise.withResolvers<void>();
    socket.on("close", () => closed.resolve());
    await once(socket, secure ? "secureConnect" : "connect");
    return {
      socket,
      // Reads to the end of the connection. `error` is the code of a socket error: a reset, for one.
      reply: async () => (await closed.promise, { ...parseReply(reply), error }),
    };
  }

  async function withServer(source: string, run: (port: number) => Promise<void>) {
    const { proc, port } = await spawnServer(source, env);
    try {
      await run(port);
    } finally {
      proc.kill("SIGTERM");
      await proc.exited;
    }
    expect(proc.signalCode).toBeNull();
    expect(proc.exitCode).toBe(0);
  }

  // The response of "/js" leaves the cork when its handler returns. The rest of the read waits for its bytes.
  test.each([
    ["takes 10 bytes of it", `{ syscall: "send", action: "short", bytes: 10, repeat: 1 }`],
    ["takes 10 bytes at a time", `{ syscall: "send", action: "short", bytes: 10, repeat: -1 }`],
    ["takes none of it at first", `{ syscall: "send", action: "errno", errno: "EAGAIN", repeat: 3 }`],
  ])("the error response for the bytes behind it follows all of it: the kernel %s", async (_, rule) => {
    await withServer(serverSource(rule), async port => {
      const client = await connect(port);
      client.socket.write(get("/js") + "garbage\r\n\r\n");
      expect(await client.reply()).toEqual({ responses: [ok("js-ok"), badRequest], rest: 0, error: undefined });
    });
  });

  // The response of the static route is still in the cork buffer when the parser fails.
  test.each([
    ["10 bytes, twice", `{ syscall: "send", action: "short", bytes: 10, repeat: 2 }`],
    ["10 bytes at a time", `{ syscall: "send", action: "short", bytes: 10, repeat: -1 }`],
  ])("a request and the error response behind it follow all of it: the kernel takes %s", async (_, rule) => {
    await withServer(serverSource(rule), async port => {
      const client = await connect(port);
      client.socket.write(get("/js") + get("/small") + "garbage\r\n\r\n");
      expect(await client.reply()).toEqual({
        responses: [ok("js-ok"), ok("small-ok"), badRequest],
        rest: 0,
        error: undefined,
      });
    });
  });

  // "/stop" would close the connection over what "/js" has not sent. Over TLS that is ciphertext that the TLS layer holds.
  test("a request behind it waits for all of it: the kernel takes none of it at first", async () => {
    await withServer(serverSource(`{ syscall: "send", action: "errno", errno: "EAGAIN", repeat: 4 }`), async port => {
      const client = await connect(port);
      client.socket.write(get("/js") + get("/stop"));
      // A forced stop() can reset the connection, so the socket error is not compared.
      const { responses, rest } = await client.reply();
      expect({ responses, rest }).toEqual({ responses: [ok("js-ok")], rest: 0 });
    });
  });

  // The first read ends inside the head of "/stop". The response of "/small" leaves the cork at the end of that read,
  // and the kernel refuses it, so the rest of the head finds it unsent. Over TLS a short read splits a record and
  // not the head.
  test.skipIf(secure)("a request whose head started before its bytes were refused waits for them", async () => {
    const source = /* js */ `
      const { socketFaultInjection: fault } = require("bun:internal-for-testing");
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        routes: { "/small": new Response("small-ok") },
        fetch() {
          // Closes the connection, with what it has not sent.
          server.stop(true);
          return new Response("stopped");
        },
      });
      fault.set({ syscall: "recv", action: "short", bytes: ${get("/small").length + 8}, repeat: 1 });
      fault.set({ syscall: "send", action: "errno", errno: "EAGAIN", repeat: 4 });
      console.log(server.port);
      process.on("SIGTERM", () => { fault.clear(); server.stop(true); process.exit(0); });
    `;
    await withServer(source, async port => {
      const client = await connect(port);
      client.socket.write(get("/small") + get("/stop"));
      const { responses, rest } = await client.reply();
      expect({ responses, rest }).toEqual({ responses: [ok("small-ok")], rest: 0 });
    });
  });
});
