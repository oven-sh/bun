import type { Socket } from "bun";
import { socketFaultInjection as fault } from "bun:internal-for-testing";
import { afterEach, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tls as certs, isMacOS, isWindows, tempDir } from "harness";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import https from "node:https";
import net, { type AddressInfo } from "node:net";
import { join } from "node:path";
import tls from "node:tls";

// A close_notify that the kernel refuses waits for the writable event, and the close or the FIN behind it waits too.
describe.skipIf(!fault.available() || isWindows)("TLS sockets whose sends the kernel refuses", () => {
  afterEach(() => fault.clear());

  // TLS 1.2 shows the type of a record: the close_notify is the one alert.
  const ALERT = 21;
  const serverTls = { key: certs.key, cert: certs.cert, maxVersion: 0x0303 };
  const clientTls = { ca: certs.cert, maxVersion: 0x0303 };
  const nodeTls = { key: certs.key, cert: certs.cert, maxVersion: "TLSv1.2" as const };
  const payload = Buffer.alloc(64 * 1024, "p");

  // Twice: what ends a socket may try once more before it gives up. -1 is for ever.
  const refuseSends = (fd: number, repeat = 2) => fault.set({ syscall: "send", action: "zero", fd, repeat });

  // A connection that the peer answers: what was sent before it has been read by the time it resolves.
  async function pendingReadsDone() {
    const server = net.createServer(socket => socket.end("x"));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const socket = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    await once(socket, "data");
    socket.destroy();
    server.close();
  }

  // Forwards one connection to `port`, and lists how the `watched` side of it ends.
  async function relay(port: number, watched: "server" | "client" = "server") {
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    let sendFin = () => {};
    const server = net.createServer({ allowHalfOpen: true }, downstream => {
      const upstream = net.connect({ port, host: "127.0.0.1", allowHalfOpen: true });
      const [from, to] = watched === "server" ? [upstream, downstream] : [downstream, upstream];
      let records = Buffer.alloc(0);
      from.on("data", chunk => {
        to.write(chunk);
        records = Buffer.concat([records, chunk]);
        while (records.length >= 5 && records.length >= 5 + records.readUInt16BE(3)) {
          if (records[0] === ALERT) events.push("close_notify");
          records = records.subarray(5 + records.readUInt16BE(3));
        }
      });
      from.on("end", () => {
        events.push(records.length ? "FIN in a record" : "FIN");
        to.end();
      });
      // Behind its FIN a closed socket resets what still comes in.
      from.on("error", (error: NodeJS.ErrnoException) => void (from.readableEnded || events.push(error.code!)));
      from.on("close", () => {
        to.destroy();
        closed.resolve();
      });
      to.on("data", chunk => void (from.writableEnded || from.write(chunk)));
      to.on("end", () => from.end());
      to.on("error", () => {});
      sendFin = () => void from.end();
      server.close();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    return {
      port: (server.address() as AddressInfo).port,
      events,
      closed: closed.promise,
      /** A FIN to the watched side, with no close_notify ahead of it. */
      sendFin: () => sendFin(),
    };
  }

  type Relay = Awaited<ReturnType<typeof relay>>;

  // The watched socket runs `act` once both handshakes are done. The other one answers its end with "reply" and an end of its own.
  async function watchedPair(
    role: "server" | "client",
    act: (socket: Socket, relayed: Relay, other: Socket) => void,
    { allowHalfOpen = false, onEnd }: { allowHalfOpen?: boolean; onEnd?: (socket: Socket) => void } = {},
  ) {
    const watched = { received: "", events: [] as string[] };
    const other = { received: 0, events: [] as string[] };
    const closes = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    let relayed!: Relay;
    const shakenHands = [Promise.withResolvers<Socket>(), Promise.withResolvers<Socket>()];
    const watchedHandlers = {
      handshake: (socket: Socket) => shakenHands[0].resolve(socket),
      data: (_socket: Socket, chunk: Buffer) => void (watched.received += chunk),
      end(socket: Socket) {
        watched.events.push("end");
        onEnd?.(socket);
      },
      close(_socket: Socket, error?: Error) {
        // The next socket can get this fd.
        fault.clear();
        watched.events.push(error ? `close: ${(error as NodeJS.ErrnoException).code}` : "close");
        closes[0].resolve();
      },
    };
    const otherHandlers = {
      handshake: (socket: Socket) => shakenHands[1].resolve(socket),
      data: (_socket: Socket, chunk: Buffer) => void (other.received += chunk.length),
      end(socket: Socket) {
        other.events.push("end");
        socket.end("reply");
      },
      close(_socket: Socket, error?: Error) {
        other.events.push(error ? `close: ${(error as NodeJS.ErrnoException).code}` : "close");
        closes[1].resolve();
      },
    };
    const [serverSide, clientSide] =
      role === "server" ? [watchedHandlers, otherHandlers] : [otherHandlers, watchedHandlers];
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: serverTls as any,
      allowHalfOpen: role === "server" ? allowHalfOpen : true,
      socket: serverSide,
    });
    relayed = await relay(server.port, role);
    await Bun.connect({
      hostname: "127.0.0.1",
      port: relayed.port,
      tls: clientTls as any,
      allowHalfOpen: role === "client" ? allowHalfOpen : true,
      socket: clientSide,
    });
    const [socket, otherSocket] = await Promise.all(shakenHands.map(({ promise }) => promise));
    await act(socket, relayed, otherSocket);
    await Promise.all([relayed.closed, ...closes.map(({ promise }) => promise)]);
    return { wire: relayed.events, watched, other };
  }

  describe.each(["server", "client"] as const)("%s", role => {
    test.each([
      ["end()", (socket: Socket) => void socket.end()],
      ["shutdown()", (socket: Socket) => void socket.shutdown()],
      ["shutdown() and end()", (socket: Socket) => (socket.shutdown(), void socket.end())],
    ])("%s sends the close_notify that the kernel refused", async (_name, finish) => {
      const { wire, other } = await watchedPair(role, socket => {
        expect(socket.write(payload)).toBe(payload.length);
        refuseSends((socket as any).fd);
        finish(socket);
      });
      expect({ wire, other }).toEqual({
        wire: ["close_notify", "FIN"],
        other: { received: payload.length, events: ["end", "close"] },
      });
    });

    test("shutdown() behind a refused close_notify still reads", async () => {
      const { wire, watched } = await watchedPair(role, socket => {
        refuseSends((socket as any).fd);
        socket.shutdown();
      });
      expect({ wire, received: watched.received }).toEqual({ wire: ["close_notify", "FIN"], received: "reply" });
    });
  });

  // The peer's end comes while the kernel still refuses what write() reported.
  describe.each([
    ["close_notify and FIN", (_relayed: Relay, other: Socket) => void other.shutdown()],
    ["FIN alone", (relayed: Relay, _other: Socket) => relayed.sendFin()],
  ])("the peer sends its %s and reads on", (_name, endPeer) => {
    test.each([
      ["whose owner waits", {}],
      ["whose owner end()s", { onEnd: (socket: Socket) => void socket.end() }],
      ["that end()ed before", { before: (socket: Socket) => void socket.end() }],
      ["that shutdown() before", { before: (socket: Socket) => void socket.shutdown() }],
      ["that half-opens", { allowHalfOpen: true, onEnd: (socket: Socket) => void socket.end() }],
    ])("a socket %s delivers every reported byte", async (_owner, { before, ...options }) => {
      let reported = 0;
      const { wire, other, watched } = await watchedPair(
        "server",
        async (socket, relayed, other) => {
          refuseSends((socket as any).fd, -1);
          reported = socket.write(payload);
          before?.(socket);
          endPeer(relayed, other);
          await pendingReadsDone();
          await pendingReadsDone();
          fault.clear();
        },
        options,
      );
      expect(reported).toBeGreaterThan(0);
      expect({ wire, received: other.received, closed: watched.events.at(-1) }).toEqual({
        wire: ["close_notify", "FIN"],
        received: reported,
        closed: "close",
      });
    });
  });

  describe("a server that closes behind its response", () => {
    // The response is the first send after this, its close_notify the second.
    const refuseCloseNotify = () => fault.set({ syscall: "send", action: "zero", after: 1, repeat: 2 });

    async function request(port: number) {
      const relayed = await relay(port);
      const response = Promise.withResolvers<string>();
      let text = "";
      await Bun.connect({
        hostname: "127.0.0.1",
        port: relayed.port,
        tls: clientTls as any,
        socket: {
          handshake: socket => void socket.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"),
          data: (_socket, chunk) => void (text += chunk),
          close: () => response.resolve(text),
        },
      });
      await relayed.closed;
      return { wire: relayed.events, body: (await response.promise).split("\r\n\r\n")[1] };
    }

    test("Bun.serve", async () => {
      await using server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        tls: serverTls as any,
        fetch() {
          refuseCloseNotify();
          return new Response("hello");
        },
      });
      expect(await request(server.port!)).toEqual({ wire: ["close_notify", "FIN"], body: "hello" });
    });

    test("node:https", async () => {
      const server = https.createServer(nodeTls, (_req, res) => {
        res.sendDate = false;
        refuseCloseNotify();
        res.setHeader("Content-Length", 5);
        res.end("hello");
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      try {
        expect(await request((server.address() as AddressInfo).port)).toEqual({
          wire: ["close_notify", "FIN"],
          body: "hello",
        });
      } finally {
        server.close();
      }
    });
  });

  // The shutdown waits for the response, which the close right behind it gets out. The peer never answers.
  test("https close() ends an idle connection whose response leaves between the shutdown and the close", async () => {
    const server = https.createServer({ ...nodeTls, keepAliveTimeout: 60_000 }, (_req, res) => {
      fault.set({ syscall: "send", action: "zero", repeat: -1 });
      res.end("hello");
      setImmediate(() => {
        fault.set({ syscall: "send", action: "zero", repeat: 1 });
        server.close();
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const relayed = await relay((server.address() as AddressInfo).port);
    const client = tls.connect({ port: relayed.port, host: "127.0.0.1", ca: certs.cert, allowHalfOpen: true } as any);
    try {
      let response = "";
      client.on("data", chunk => (response += chunk));
      await once(client, "secureConnect");
      const startedAt = performance.now();
      client.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
      await Promise.all([once(server, "close"), once(client, "end")]);
      // The deadline is 8 s away or more.
      expect(performance.now() - startedAt).toBeLessThan(5_000);
      client.end();
      await relayed.closed;
      expect({ wire: relayed.events, body: response.split("\r\n\r\n")[1] }).toEqual({
        wire: ["close_notify", "FIN"],
        body: "hello",
      });
    } finally {
      client.destroy();
    }
  });

  test("node:tls end() sends the close_notify that the kernel refused", async () => {
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    const server = tls.createServer(nodeTls, socket => {
      socket.on("data", chunk => events.push(String(chunk)));
      socket.on("end", () => events.push("end"));
      socket.on("close", hadError => {
        events.push(`close(hadError=${hadError})`);
        closed.resolve();
      });
      socket.write(payload, () => {
        refuseSends((socket as any)._handle.fd);
        socket.end();
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const relayed = await relay((server.address() as AddressInfo).port);
      const client = tls.connect({ port: relayed.port, host: "127.0.0.1", ca: certs.cert, allowHalfOpen: true } as any);
      let received = 0;
      client.on("data", chunk => (received += chunk.length));
      client.on("end", () => client.end("reply"));
      await Promise.all([relayed.closed, once(client, "close"), closed.promise]);
      expect({ wire: relayed.events, received, events }).toEqual({
        wire: ["close_notify", "FIN"],
        received: payload.length,
        events: ["reply", "end", "close(hadError=false)"],
      });
    } finally {
      server.close();
    }
  });

  // The owner let go: only the deadline (10 s on a 4 s tick) ends the wait.
  test("a kernel that takes nothing more holds a socket until a fixed deadline", async () => {
    const opened: Socket[] = [];
    const servers: { stop(closeConnections?: boolean): void }[] = [];
    async function pair(side: "server" | "client") {
      const shakenHands = [Promise.withResolvers<Socket>(), Promise.withResolvers<Socket>()];
      const ended = Promise.withResolvers<void>();
      const closed = Promise.withResolvers<number>();
      let timeouts = 0;
      const subject = {
        handshake: (socket: Socket) => shakenHands[0].resolve(socket),
        data() {},
        end: () => ended.resolve(),
        timeout: () => void timeouts++,
        close: () => closed.resolve(performance.now()),
      };
      const peer = { handshake: (socket: Socket) => shakenHands[1].resolve(socket), data() {}, end() {} };
      const server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: serverTls as any,
        allowHalfOpen: side === "client",
        socket: side === "server" ? subject : peer,
      });
      servers.push(server);
      await Bun.connect({
        hostname: "127.0.0.1",
        port: server.port,
        tls: clientTls as any,
        allowHalfOpen: side === "server",
        socket: side === "server" ? peer : subject,
      });
      const [socket, other] = await Promise.all(shakenHands.map(({ promise }) => promise));
      opened.push(socket, other);
      return { socket, other, ended: ended.promise, closed: closed.promise, timeouts: () => timeouts };
    }
    const accepted = await pair("server");
    const connected = await pair("client");
    const peerEnded = await pair("server");
    try {
      refuseSends((peerEnded.socket as any).fd, -1);
      const startedAt = [performance.now()];
      const reported = peerEnded.socket.write(payload);
      peerEnded.other.shutdown();
      await peerEnded.ended;
      peerEnded.socket.timeout(0);
      fault.set({ syscall: "send", action: "zero", repeat: -1 });
      for (const { socket } of [accepted, connected]) {
        socket.timeout(1);
        startedAt.push(performance.now());
        socket.end();
      }
      const subjects = [peerEnded, accepted, connected];
      const waited = (await Promise.all(subjects.map(({ closed }) => closed))).map((at, i) => at - startedAt[i]);
      expect({
        reported: reported > 0,
        atTheDeadline: waited.map(ms => ms > 7_000 && ms < 16_000),
        timeouts: subjects.map(({ timeouts }) => timeouts()),
      }).toEqual({ reported: true, atTheDeadline: [true, true, true], timeouts: [0, 0, 0] });
    } finally {
      fault.clear();
      for (const socket of opened) socket.terminate();
      for (const server of servers) server.stop(true);
    }
  }, 30_000);
});

// What TLS already sealed still goes out behind a close. Nothing is read meanwhile.
// Not on Windows, where this has not been tried: a close waits only if the kernel refuses part of a 16 MB write.
describe.skipIf(isWindows)("a TLS socket closed behind a write that the peer does not read", () => {
  const big = Buffer.alloc(16 * 1024 * 1024, "x");
  const versions = ["TLSv1.2", "TLSv1.3"] as const;

  // Sends `request` without reading, and reads on once the server has had the time to see it.
  async function requestWithoutReading(
    port: number,
    version: (typeof versions)[number],
    request: string,
    serverSteps: unknown[],
    serverDone: Promise<void>,
  ) {
    const client = tls.connect({ port, host: "127.0.0.1", ca: certs.cert, minVersion: version, maxVersion: version });
    const steps = ["connect"];
    for (const event of ["secureConnect", "pause", "resume", "end", "close"]) client.on(event, () => steps.push(event));
    client.on("error", (error: NodeJS.ErrnoException) => steps.push(`error ${error.code}`));
    const closed = new Promise<void>(resolve => client.on("close", () => resolve()));
    const stuck = Promise.withResolvers<never>();
    const deadline = setTimeout(() => {
      const { bytesRead, bytesWritten, readableLength, readableFlowing } = client;
      const raw = (client as any)._handle?.bytesRead;
      const netstat = Bun.which("netstat");
      const kernel = netstat
        ? Bun.spawnSync([netstat, "-an", "-p", "tcp"])
            .stdout.toString()
            .split("\n")
            .filter(line => new RegExp(`[.:]${port}\\b`).test(line))
        : [];
      const state = { steps, serverSteps, bytesRead, raw, bytesWritten, readableLength, readableFlowing, kernel };
      stuck.reject(new Error(`stuck: ${JSON.stringify(state)}`));
      client.destroy();
    }, 30_000);
    try {
      await Promise.race([stuck.promise, exchange(client, request, closed, steps, serverDone)]);
    } finally {
      clearTimeout(deadline);
      client.destroy();
    }
  }

  async function exchange(
    client: tls.TLSSocket,
    request: string,
    closed: Promise<void>,
    steps: string[],
    serverDone: Promise<void>,
  ) {
    client.pause();
    await once(client, "secureConnect");
    await new Promise<void>(resolve => client.write(request, () => resolve()));
    steps.push("wrote");
    for (let i = 0; i < 4; i++) {
      const server = net.createServer(socket => socket.end("x"));
      await once(server.listen(0, "127.0.0.1"), "listening");
      const socket = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
      await once(socket, "data");
      socket.destroy();
      server.close();
    }
    client.resume();
    await serverDone;
    // macOS rate-limits resets, so the client may never hear of the close.
    if (!isMacOS) await closed;
  }

  test.each(versions)("node:https: destroy() ends reads (%s)", async version => {
    const requests: string[] = [];
    const steps: unknown[] = [];
    const server = https.createServer({ key: certs.key, cert: certs.cert }, (req, res) => {
      requests.push(req.url!);
      res.end();
    });
    const destroyed = Promise.withResolvers<void>();
    server.on("secureConnection", socket => {
      socket.on("error", () => {});
      socket.on("close", () => {
        steps.push("close");
        destroyed.resolve();
      });
      steps.push("write", socket.write(big), socket.bytesWritten);
      socket.destroy();
      steps.push("destroyed");
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const request = "GET /late HTTP/1.1\r\nHost: localhost\r\n\r\n";
      await requestWithoutReading((server.address() as AddressInfo).port, version, request, steps, destroyed.promise);
      expect(requests).toEqual([]);
    } finally {
      server.close();
    }
  });

  test.each(versions)("Bun.listen: close() ends reads (%s)", async version => {
    const received: string[] = [];
    const steps: unknown[] = [];
    const closed = Promise.withResolvers<void>();
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: { key: certs.key, cert: certs.cert } as any,
      socket: {
        handshake(socket) {
          steps.push("write", socket.write(big));
          socket.close();
          steps.push("closed");
        },
        data: (_socket, chunk) => void received.push(String(chunk)),
        close: (_socket, error) => {
          steps.push("close", error?.code);
          closed.resolve();
        },
      },
    });
    await requestWithoutReading(server.port, version, "late", steps, closed.promise);
    expect(received).toEqual([]);
  });
});

// The client's request is in the server's receive buffer before the server writes and closes. The server does not get back
// to its loop before the client has read all that there is, so a close that has to wait finds the request unread too.
test.each([
  ["close", "TLSv1.2", 4],
  ["close", "TLSv1.3", 4],
  ["close", "no TLS", 4],
  ["close", "no TLS", 1024 * 1024],
  ["end", "no TLS", 4],
  ["end", "no TLS", 1024 * 1024],
] as const)(
  "%s() behind a write sends all of it and a FIN, also over an unread request (%s, %d bytes)",
  async (how, version, requestBytes) => {
    using dir = tempDir("tls-close-unread", {
      "client.js": `
        const [port, version, requestBytes] = process.argv.slice(2);
        const request = Buffer.alloc(Number(requestBytes), "r");
        const options = { port, host: "127.0.0.1", rejectUnauthorized: false, minVersion: version, maxVersion: version };
        const client = version === "no TLS" ? require("node:net").connect(options) : require("node:tls").connect(options);
        let received = 0, quiet, error = null;
        client.pause();
        client.on(version === "no TLS" ? "connect" : "secureConnect", () => steps.listen(0, "127.0.0.1", () => process.send(steps.address().port)));
        // Each step of the server is a connection, which is answered when the step is done.
        let tell;
        const steps = require("node:net").createServer(socket => {
          socket.once("data", step => {
            tell = () => socket.end("done");
            // The kernel takes a long one only as far as the server reads.
            if (String(step) === "write") {
              if (request.length === 4) client.write(request, tell);
              else client.write(request), tell();
            }
            else client.resume();
          });
        });
        client.on("data", chunk => {
          received += chunk.length;
          clearTimeout(quiet);
          // What the server still holds comes only once it is back at its loop, so no event says that this was all for now.
          quiet = setTimeout(tell, 100);
        });
        client.on("error", ({ code }) => (error = code));
        client.on("close", () => {
          clearTimeout(quiet);
          tell();
          process.send({ received, error }, () => process.exit());
        });
      `,
      "step.js": `
        const [port, step] = process.argv.slice(2);
        let answer = "";
        const socket = require("node:net").connect(port, "127.0.0.1", () => socket.write(step));
        socket.on("data", chunk => (answer += chunk));
        socket.on("close", () => process.exit(answer === "done" ? 0 : 1));
      `,
    });
    const opened = Promise.withResolvers<Socket>();
    const paused = Promise.withResolvers<number>();
    const result = Promise.withResolvers<{ received: number; error: string | null }>();
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      ...(version === "no TLS"
        ? { socket: { open: opened.resolve, data() {} } }
        : { tls: { key: certs.key, cert: certs.cert } as any, socket: { handshake: opened.resolve, data() {} } }),
    });
    await using client = Bun.spawn({
      cmd: [bunExe(), "client.js", String(server.port), version, String(requestBytes)],
      cwd: String(dir),
      env: bunEnv,
      stderr: "inherit",
      ipc: message => (typeof message === "number" ? paused.resolve(message) : result.resolve(message)),
      onExit: () => result.reject(new Error("the client exited without a result")),
    });
    const [socket, stepsPort] = await Promise.all([opened.promise, paused.promise]);
    // Blocks, which keeps the server away from its loop until the client is done.
    const step = (name: string) =>
      Bun.spawnSync({ cmd: [bunExe(), "step.js", String(stepsPort), name], cwd: String(dir), env: bunEnv }).exitCode;
    expect(step("write")).toBe(0);
    const written = socket.write(Buffer.alloc(16 * 1024 * 1024, "x"));
    socket[how]();
    const read = step("read");
    expect({ ...(await result.promise), read }).toEqual({ received: written, error: null, read: 0 });
  },
);

// The kernel may show nothing on its way for an instant, and a reset may take what the client hasn't read yet. One close in many hits that.
describe.each(["close", "end"] as const)("%s() behind a write over an unread request, many times,", how => {
  test.each([
    ["no TLS", 100],
    ["no TLS", 64 * 1024],
    ["no TLS", 384 * 1024],
    ["no TLS", 4 * 1024 * 1024],
    ["TLSv1.2", 100],
    ["TLSv1.2", 384 * 1024],
  ] as const)(
    "loses nothing (%s, %d bytes)",
    async (version, bytes) => {
      const message = Buffer.alloc(bytes, "x");
      let opened = Promise.withResolvers<Socket>();
      const socketHandler = {
        // What the client sends stays in the kernel.
        [version === "no TLS" ? "open" : "handshake"](socket: Socket) {
          socket.pause();
          opened.resolve(socket);
        },
        data() {},
      };
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        ...(version === "no TLS" ? {} : { tls: { key: certs.key, cert: certs.cert } as any }),
        socket: socketHandler,
      });
      const options = { port: server.port, host: "127.0.0.1" };
      // How many closes ended how. A red one shows all of them.
      const complete: Record<string, number> = {};
      const lost: Record<string, number> = {};
      for (let i = 0; i < 200; i++) {
        opened = Promise.withResolvers();
        const client =
          version === "no TLS"
            ? net.connect(options)
            : tls.connect({ ...options, rejectUnauthorized: false, minVersion: version, maxVersion: version });
        client.pause();
        let received = 0;
        const ended = new Promise<string>(resolve => {
          client.on("error", error => resolve((error as NodeJS.ErrnoException).code!));
          client.on("close", () => resolve("closed"));
        });
        client.on("data", chunk => void (received += chunk.length));
        client.pause();
        await once(client, version === "no TLS" ? "connect" : "secureConnect");
        const socket = await opened.promise;
        await new Promise(resolve => client.write("late", resolve));
        // Input that arrives after the close resets the connection on every system. macOS may deliver "late" only after the
        // client's write is done, but before what the server sends behind it.
        const echoed = once(client, "data");
        socket.write("1");
        client.resume();
        await echoed;
        client.pause();
        received = 0;
        const written = socket.write(message);
        socket[how]();
        client.resume();
        const end = await ended;
        const [counts, result] =
          received === written ? [complete, end] : [lost, `${end} after ${received} of ${written} bytes`];
        counts[result] = (counts[result] ?? 0) + 1;
        client.destroy();
      }
      expect({ lost, complete }).toEqual({ lost: {}, complete });
    },
    // 200 handshakes in a debug build.
    60_000,
  );
});

// The server has answered and closes while the request still comes in.
test("a TLS client that goes on sending hears of the close", async () => {
  const answer = Buffer.alloc(100, "a");
  const opened = Promise.withResolvers<Socket>();
  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    tls: { key: certs.key, cert: certs.cert } as any,
    socket: {
      handshake(socket) {
        socket.pause();
        opened.resolve(socket);
      },
      data() {},
    },
  });
  const client = tls.connect({ port: server.port, host: "127.0.0.1", rejectUnauthorized: false, allowHalfOpen: true });
  try {
    const chunk = Buffer.alloc(64 * 1024, "r");
    const send = () => {
      while (!client.destroyed && client.write(chunk));
    };
    let received = 0;
    const heard = new Promise<string>(resolve => {
      client.on("data", data => void (received += data.length));
      client.on("end", () => resolve("end"));
      client.on("error", error => resolve((error as NodeJS.ErrnoException).code!));
    });
    client.on("drain", send);
    await once(client, "secureConnect");
    send();
    const socket = await opened.promise;
    expect(socket.write(answer)).toBe(answer.length);
    socket.close();
    const how = await heard;
    expect(["end", "ECONNRESET", "ECONNABORTED", "EPIPE"]).toContain(how);
    // A failed write drops what the client hasn't read yet.
    if (how === "end") expect(received).toBe(answer.length);
  } finally {
    client.destroy();
  }
});

// The client has read since it sent its request, so a reset takes nothing away, and nothing else stops the server at once.
test.each(["TLSv1.2", "TLSv1.3"] as const)("a client that stops a download resets it (%s)", async version => {
  const closed = Promise.withResolvers<string>();
  const server = tls.createServer({ key: certs.key, cert: certs.cert, allowHalfOpen: true }, socket => {
    const chunk = Buffer.alloc(64 * 1024, "d");
    const send = () => {
      while (!socket.destroyed && socket.write(chunk));
    };
    socket.on("drain", send);
    socket.on("error", error => closed.resolve((error as NodeJS.ErrnoException).code!));
    socket.on("close", () => closed.resolve("close"));
    socket.once("data", send);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  try {
    const options = { host: "127.0.0.1", rejectUnauthorized: false, minVersion: version, maxVersion: version };
    const client = tls.connect({ ...options, port: (server.address() as AddressInfo).port });
    client.write("request");
    let received = 0;
    await new Promise<void>(resolve => {
      client.on("data", data => {
        received += data.length;
        if (received > 1024 * 1024) resolve();
      });
    });
    client.destroy();
    expect(["ECONNRESET", "ECONNABORTED", "EPIPE"]).toContain(await closed.promise);
  } finally {
    server.close();
  }
});

// As in Node.js. The client doesn't read, so neither the alert nor a FIN tells it anything.
test("a client whose garbage fails the handshake hears of the close from a reset", async () => {
  const failed = Promise.withResolvers<Error>();
  const server = tls.createServer({ key: certs.key, cert: certs.cert });
  server.on("tlsClientError", failed.resolve);
  await once(server.listen(0, "127.0.0.1"), "listening");
  const garbage = Buffer.alloc(1024 * 1024, "*");
  const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1", () => client.write(garbage));
  setImmediate(() => client.write(garbage));
  try {
    const { promise: error, resolve, reject } = Promise.withResolvers<NodeJS.ErrnoException>();
    // The first event counts: the close that follows an error changes nothing.
    client.once("error", resolve);
    for (const event of ["end", "close"] as const) {
      client.once(event, () => reject(new Error(`the client got "${event}" without an error`)));
    }
    server.once("close", () => reject(new Error('the server got "close" before the client got an error')));
    expect(["ECONNRESET", "ECONNABORTED", "EPIPE"]).toContain((await error).code!);
    expect((await failed.promise).message).toContain("WRONG_VERSION_NUMBER");
  } finally {
    client.destroy();
    server.close();
  }
});

test.each([
  [["close"], "peer closes too"],
  [["end"], "peer closes too"],
  [["close", "terminate"], "peer stays"],
] as const)("%j behind a write while the peer goes on sending, and the %s", async (calls, peer) => {
  using dir = tempDir("close-under-input", {
    "client.js": `
      const client = require("node:net").connect(process.argv[2], "127.0.0.1");
      const chunk = Buffer.alloc(1024 * 1024, "y");
      const send = () => {
        while (client.write(chunk));
      };
      // The first time, the server's side is full.
      client.once("drain", () => process.send("sending"));
      client.on("drain", send);
      client.on("connect", send);
      client.on("data", () => {});
      if (process.argv[3] === "peer closes too") client.on("end", () => client.destroy());
      client.on("error", () => {});
      client.on("close", () => process.send("closed", () => process.exit()));
    `,
  });
  const opened = Promise.withResolvers<Socket>();
  let closes = 0;
  const sending = Promise.withResolvers<void>();
  const clientClosed = Promise.withResolvers<void>();
  using server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open: opened.resolve,
      data: () => {},
      close: () => void closes++,
    },
  });
  await using client = Bun.spawn({
    cmd: [bunExe(), "client.js", String(server.port), peer],
    cwd: String(dir),
    env: bunEnv,
    stderr: "inherit",
    ipc: message => (message === "sending" ? sending.resolve() : clientClosed.resolve()),
    onExit: () => clientClosed.reject(new Error("the client exited without a close")),
  });
  const [socket] = await Promise.all([opened.promise, sending.promise]);
  expect(socket.write(Buffer.alloc(16 * 1024 * 1024, "x"))).toBeGreaterThan(0);
  for (const call of calls) {
    socket[call]();
    // The handler doesn't wait for the peer.
    expect(closes).toBe(1);
  }
  await clientClosed.promise;
  expect(closes).toBe(1);
});

// On Windows the path is a named pipe, which has its own TLS engine.
test.each(["close", "terminate"] as const)("%s() in the handshake callback ends reads on a pipe path", async how => {
  using dir = tempDir("tls-pipe-close", {});
  const path = isWindows ? `\\\\.\\pipe\\test\\${randomUUID()}` : join(String(dir), "close.sock");
  const received: string[] = [];
  const closed = Promise.withResolvers<void>();
  using server = Bun.listen({
    unix: path,
    tls: { key: certs.key, cert: certs.cert } as any,
    socket: {
      handshake: socket => void socket[how](),
      data: (_socket, chunk) => void received.push(String(chunk)),
      close: () => closed.resolve(),
    },
  });
  const client = tls.connect({ path, ca: certs.cert, checkServerIdentity: () => undefined });
  client.on("error", () => {});
  const clientClosed = new Promise<void>(resolve => client.on("close", () => resolve()));
  // Waits for the handshake, so it leaves with the client's last flight.
  client.write("late");
  await Promise.all([closed.promise, clientClosed]);
  expect(received).toEqual([]);
});
