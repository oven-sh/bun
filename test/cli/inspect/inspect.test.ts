import { Subprocess, spawn } from "bun";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import fs from "fs";
import { bunEnv, bunExe, isASAN, isPosix, isWindows, tempDir } from "harness";
import { once } from "node:events";
import net from "node:net";
import { join } from "node:path";
import stripAnsi from "strip-ansi";
import { WebSocket } from "ws";
import { reservedPort } from "../../_util/reserved-port";
import { InspectorSession, JUnitReporter, connect } from "./junit-reporter";
import { SocketFramer } from "./socket-framer";
let inspectee: Subprocess;
const anyPort = expect.stringMatching(/^\d+$/);
const anyPathname = expect.stringMatching(/^\/[a-z0-9-]+$/);

// The inspector listens with Bun.serve(), on whichever address that takes for "localhost".
const probe = Bun.serve({ hostname: "localhost", port: 0, fetch: () => new Response() });
const givenPort = await reservedPort((probe as unknown as { address: net.AddressInfo }).address.address);
await probe.stop();

/**
 * Get a function that creates a random `.sock` file in the specified temporary directory.
 */
const randomSocketPathFn = (tempdir: string) => (): string =>
  join(tempdir, Math.random().toString(36).substring(2, 15) + ".sock");

describe("websocket", () => {
  const tests = [
    {
      args: ["--inspect"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: "6499",
        pathname: anyPathname,
      },
    },
    {
      args: ["--inspect=0"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: anyPort,
        pathname: anyPathname,
      },
    },
    {
      args: [`--inspect=${givenPort}`],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: String(givenPort),
        pathname: anyPathname,
      },
    },
    {
      args: ["--inspect=localhost"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: "6499",
        pathname: anyPathname,
      },
    },
    {
      args: ["--inspect=localhost/"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: "6499",
        pathname: "/",
      },
    },
    {
      args: ["--inspect=localhost:0"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: anyPort,
        pathname: anyPathname,
      },
    },
    {
      args: ["--inspect=localhost:0/"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: anyPort,
        pathname: "/",
      },
    },
    {
      args: ["--inspect=localhost/foo/bar"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: "6499",
        pathname: "/foo/bar",
      },
    },
    {
      args: ["--inspect=127.0.0.1"],
      url: {
        protocol: "ws:",
        hostname: "127.0.0.1",
        port: "6499",
        pathname: anyPathname,
      },
    },
    {
      args: ["--inspect=127.0.0.1/"],
      url: {
        protocol: "ws:",
        hostname: "127.0.0.1",
        port: "6499",
        pathname: "/",
      },
    },
    {
      args: ["--inspect=127.0.0.1:0/"],
      url: {
        protocol: "ws:",
        hostname: "127.0.0.1",
        port: anyPort,
        pathname: "/",
      },
    },
    {
      args: ["--inspect=[::1]"],
      url: {
        protocol: "ws:",
        hostname: "[::1]",
        port: "6499",
        pathname: anyPathname,
      },
    },
    {
      args: ["--inspect=[::1]:0"],
      url: {
        protocol: "ws:",
        hostname: "[::1]",
        port: anyPort,
        pathname: anyPathname,
      },
    },
    {
      args: ["--inspect=[::1]:0/"],
      url: {
        protocol: "ws:",
        hostname: "[::1]",
        port: anyPort,
        pathname: "/",
      },
    },
    {
      args: ["--inspect=/"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: "6499",
        pathname: "/",
      },
    },
    {
      args: ["--inspect=/foo"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: "6499",
        pathname: "/foo",
      },
    },
    {
      args: ["--inspect=/foo/baz/"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: "6499",
        pathname: "/foo/baz/",
      },
    },
    {
      args: ["--inspect=:0"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: anyPort,
        pathname: anyPathname,
      },
    },
    {
      args: ["--inspect=:0/"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: anyPort,
        pathname: "/",
      },
    },
    {
      args: ["--inspect=ws://localhost/"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: anyPort,
        pathname: "/",
      },
    },
    {
      args: ["--inspect=ws://localhost:0/"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: anyPort,
        pathname: "/",
      },
    },
    {
      args: ["--inspect=ws://localhost:6499/foo/bar"],
      url: {
        protocol: "ws:",
        hostname: "localhost",
        port: "6499",
        pathname: "/foo/bar",
      },
    },
  ];

  for (const { args, url: expected } of tests) {
    test(`bun ${args.join(" ")}`, async () => {
      inspectee = spawn({
        cwd: import.meta.dir,
        cmd: [bunExe(), ...args, "inspectee.js"],
        env: bunEnv,
        stdout: "ignore",
        stderr: "pipe",
      });

      let url: URL | undefined;
      let stderr = "";
      const decoder = new TextDecoder();
      for await (const chunk of inspectee.stderr as ReadableStream) {
        stderr += decoder.decode(chunk);
        for (const line of stderr.split("\n")) {
          try {
            url = new URL(line);
          } catch {
            // Ignore
          }
          if (url?.protocol.includes("ws")) {
            break;
          }
        }
        if (stderr.includes("Listening:")) {
          break;
        }
      }

      if (!url) {
        process.stderr.write(stderr);
        throw new Error("Unable to find listening URL");
      }

      const { protocol, hostname, port, pathname } = url;
      expect({
        protocol,
        hostname,
        port,
        pathname,
      }).toMatchObject(expected);

      const webSocket = new WebSocket(url);
      await expect(
        new Promise<void>((resolve, reject) => {
          webSocket.addEventListener("open", () => resolve());
          webSocket.addEventListener("error", cause => reject(new Error("WebSocket error", { cause })));
          webSocket.addEventListener("close", cause => reject(new Error("WebSocket closed", { cause })));
        }),
      ).resolves.toBeUndefined();

      webSocket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "1 + 1" } }));
      await expect(
        new Promise(resolve => {
          webSocket.addEventListener("message", ({ data }) => {
            resolve(JSON.parse(data.toString()));
          });
        }),
      ).resolves.toMatchObject({
        id: 1,
        result: {
          result: {
            type: "number",
            value: 2,
          },
        },
      });

      webSocket.close();
    });
  }

  // FIXME: Depends on https://github.com/oven-sh/bun/pull/4649
  test.todo("bun --inspect=ws+unix:///tmp/inspect.sock");

  // The next one needs its port.
  afterEach(async () => {
    inspectee?.kill();
    await inspectee?.exited;
  });
});

// `?wait=1` and `?break=1` at the end of BUN_INSPECT say when the program starts. They are not part of the address.
// These choose the port: only an address with no path makes Bun print the URL.
describe("BUN_INSPECT=<host:port>?wait=1", () => {
  const script = `console.log(globalThis.attached ? "ran after a client attached" : "ran with no client")`;

  /** The child is back when its inspector listens, or when it ended with none. */
  async function spawnWaiting(inspect: (port: number) => string, cmd = [bunExe(), "-e", script]) {
    const { promise: isListening, resolve } = Promise.withResolvers<void>();
    using notified = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open: () => resolve(), data() {} } });
    const port = await reservedPort();
    const child = spawn({
      cmd,
      env: { ...bunEnv, BUN_INSPECT: inspect(port), BUN_INSPECT_NOTIFY: `tcp://127.0.0.1:${notified.port}` },
      stdout: "pipe",
      stderr: "pipe",
    });
    await Promise.race([isListening, child.exited]);
    return { child, port };
  }

  /** Attaches at `pathname`, lets the program start, and resumes it if it pauses. */
  async function attachAndRun({ child, port }: Awaited<ReturnType<typeof spawnWaiting>>, pathname = "/own") {
    const client = new WebSocket(`ws://127.0.0.1:${port}${pathname}`);
    let id = 0;
    const send = (method: string, params: object = {}) => client.send(JSON.stringify({ id: ++id, method, params }));
    let paused = false;
    let hasRun = false;
    // Without a client the program waits forever, so each way to have none ends the wait for its output.
    const { promise: failed, reject } = Promise.withResolvers<never>();
    client.addEventListener("error", ({ message }) => reject(new Error(`no client at ${pathname}: ${message}`)));
    client.addEventListener("close", () => hasRun || reject(new Error("the inspector closed the socket too early")));
    child.exited.then(exitCode => hasRun || reject(new Error(`the program ended too early, with ${exitCode}`)));
    client.addEventListener("open", () => {
      send("Inspector.enable");
      send("Runtime.enable");
      send("Debugger.enable");
      send("Debugger.setBreakpointsActive", { active: true });
      send("Debugger.setPauseOnDebuggerStatements", { enabled: true });
      send("Runtime.evaluate", { expression: "globalThis.attached = true" });
      send("Inspector.initialized");
    });
    client.addEventListener("message", ({ data }) => {
      if (JSON.parse(data.toString()).method !== "Debugger.paused") return;
      paused = true;
      send("Debugger.resume");
    });

    const firstLine = (async () => {
      let stdout = "";
      const decoder = new TextDecoder();
      for await (const chunk of child.stdout) {
        stdout += decoder.decode(chunk);
        if (stdout.includes("\n")) break;
      }
      return stdout;
    })();
    const stdout = await Promise.race([firstLine, failed]);
    hasRun = true;
    // The program does not end while a client is connected.
    client.close();
    return { paused, stdout, exitCode: await child.exited };
  }

  test("with no path, Bun prints the URL that it made, and a client attaches there", async () => {
    const waiting = await spawnWaiting(port => `127.0.0.1:${port}?wait=1`);
    await using _ = waiting.child;
    let stderr = "";
    const decoder = new TextDecoder();
    for await (const chunk of waiting.child.stderr) {
      stderr += decoder.decode(chunk);
      if (/ws:\/\/\S+\s/.test(stderr)) break;
    }
    const { hostname, port, pathname } = new URL(stripAnsi(stderr).match(/ws:\/\/\S+/)?.[0] ?? "ws://nothing-printed");
    expect({ hostname, port, pathname }).toEqual({
      hostname: "127.0.0.1",
      port: String(waiting.port),
      pathname: anyPathname,
    });
    expect(await attachAndRun(waiting, pathname)).toEqual({
      paused: false,
      stdout: "ran after a client attached\n",
      exitCode: 0,
    });
  });

  test.each(["wait", "break"])(
    "?%s=1 after a path: a client attaches at the path, then the program runs",
    async suffix => {
      const waiting = await spawnWaiting(port => `127.0.0.1:${port}/own?${suffix}=1`);
      await using _ = waiting.child;
      const ran = await attachAndRun(waiting);
      // Whoever set the path knows the URL, so Bun prints none.
      const stderr = await waiting.child.stderr.text();
      expect({ ...ran, printsUrl: stderr.includes("ws://") }).toEqual({
        paused: suffix === "break",
        stdout: "ran after a client attached\n",
        exitCode: 0,
        printsUrl: false,
      });
    },
  );

  // https://github.com/oven-sh/bun/issues/20253
  describe("in a compiled executable", () => {
    let dir: ReturnType<typeof tempDir> | undefined;
    let exe = "";
    beforeAll(
      async () => {
        dir = tempDir("inspect-compiled", { "app.js": script });
        exe = join(String(dir), isWindows ? "app.exe" : "app");
        await using build = spawn({
          cmd: [bunExe(), "build", "--compile", join(String(dir), "app.js"), "--outfile", exe],
          env: bunEnv,
          stdout: "ignore",
          stderr: "pipe",
        });
        const [stderr, exitCode] = await Promise.all([build.stderr.text(), build.exited]);
        expect({ stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      },
      isASAN ? 180_000 : 60_000,
    );
    afterAll(() => dir?.[Symbol.dispose]());

    test("a client attaches at the path", async () => {
      const waiting = await spawnWaiting(port => `127.0.0.1:${port}/own?wait=1`, [exe]);
      await using _ = waiting.child;
      expect(await attachAndRun(waiting)).toEqual({
        paused: false,
        stdout: "ran after a client attached\n",
        exitCode: 0,
      });
    });
  });
});

describe("http metadata endpoint", () => {
  let metadataInspectee: Subprocess | undefined;

  async function spawnInspectee(): Promise<URL> {
    metadataInspectee = spawn({
      cwd: import.meta.dir,
      cmd: [bunExe(), "--inspect=127.0.0.1:0", "inspectee.js"],
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
    });

    let url: URL | undefined;
    let stderr = "";
    const decoder = new TextDecoder();
    for await (const chunk of metadataInspectee.stderr as ReadableStream) {
      stderr += decoder.decode(chunk);
      for (const line of stderr.split("\n")) {
        try {
          url = new URL(line);
        } catch {}
        if (url?.protocol.includes("ws")) {
          break;
        }
      }
      if (stderr.includes("Listening:")) {
        break;
      }
    }

    if (!url) {
      process.stderr.write(stderr);
      throw new Error("Unable to find listening URL");
    }
    return url;
  }

  afterEach(() => {
    metadataInspectee?.kill();
  });

  test("serves /json/version only for a Host of the bound hostname, localhost, or an IP literal", async () => {
    const { port } = await spawnInspectee();
    const endpoint = `http://127.0.0.1:${port}/json/version`;

    const allowed = await fetch(endpoint);
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({
      "Protocol-Version": "1.3",
      "Browser": "Bun",
      "User-Agent": expect.any(String),
      "WebKit-Version": expect.any(String),
      "Bun-Version": expect.any(String),
      "Bun-Revision": expect.any(String),
    });

    const localhost = await fetch(endpoint, { headers: { "Host": `localhost:${port}` } });
    expect(localhost.status).toBe(200);

    const named = await fetch(endpoint, { headers: { "Host": `inspector.example:${port}` } });
    expect(await named.text()).toBe("");
    expect(named.status).toBe(400);
  });

  test("serves /json/version only to allowed web origins", async () => {
    const { port } = await spawnInspectee();
    const endpoint = `http://127.0.0.1:${port}/json/version`;

    const loopback = await fetch(endpoint, { headers: { "Origin": "http://127.0.0.1:8080" } });
    expect(loopback.status).toBe(200);

    const web = await fetch(endpoint, { headers: { "Origin": "http://inspector.example" } });
    expect(await web.text()).toBe("");
    expect(web.status).toBe(403);
  });
});

describe("unix domain socket without websocket", () => {
  let tempdir: string;
  let randomSocketPath: () => string;

  beforeAll(() => {
    // Create .tmp in root repo directory to avoid long paths on Windows
    tempdir = ".tmp";
    fs.mkdirSync(tempdir, { recursive: true });
    randomSocketPath = randomSocketPathFn(tempdir);
  });

  afterAll(() => {
    fs.rmSync(tempdir, { recursive: true, force: true });
  });

  if (isPosix) {
    async function runTest(path: string, args: string[], env = bunEnv) {
      let { promise, resolve, reject } = Promise.withResolvers();

      const framer = new SocketFramer(message => {
        resolve(JSON.parse(message));
      });

      let sock;

      using listener = Bun.listen({
        unix: path,
        socket: {
          open: socket => {
            sock = socket;
            framer.send(socket, JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "1 + 1" } }));
          },
          data: (socket, bytes) => {
            framer.onData(socket, bytes);
          },
          error: reject,
        },
      });

      const inspectee = spawn({
        cmd: [bunExe(), ...args, join(import.meta.dir, "inspectee.js")],
        env,
        stdout: "inherit",
        stderr: "inherit",
        stdin: "inherit",
      });
      const message = await promise;
      expect(message).toMatchObject({
        id: 1,
        result: {
          result: { type: "number", value: 2 },
        },
      });
      inspectee.kill();
      sock?.end?.();
    }

    test("bun --inspect=unix://", async () => {
      const path = randomSocketPath();
      const url = new URL(`unix://${path}`);
      await runTest(path, ["--inspect=" + url.href]);
    });

    test("bun --inspect=unix:", async () => {
      const path = randomSocketPath();
      await runTest(path, ["--inspect=unix:" + path]);
    });

    test("BUN_INSPECT=' unix://' bun --inspect", async () => {
      const path = randomSocketPath();
      await runTest(path, [], { ...bunEnv, BUN_INSPECT: "unix://" + path });
    });

    test("BUN_INSPECT='unix:' bun --inspect", async () => {
      const path = randomSocketPath();
      await runTest(path, [], { ...bunEnv, BUN_INSPECT: "unix:" + path });
    });

    // `?wait=1` says when the program starts. It is not part of the name of the socket.
    test.each(["unix:", "unix://"])("BUN_INSPECT='%s<path>?wait=1' connects to <path>", async prefix => {
      const path = randomSocketPath();
      const { promise: dialed, resolve } = Promise.withResolvers<string>();
      const listen = (unix: string) => Bun.listen({ unix, socket: { open: () => resolve(unix), data() {} } });
      using _typed = listen(path);
      using _withSuffix = listen(path + "?wait=1");
      await using inspectee = spawn({
        cmd: [bunExe(), join(import.meta.dir, "inspectee.js")],
        env: { ...bunEnv, BUN_INSPECT: `${prefix}${path}?wait=1` },
        stdout: "ignore",
        stderr: "inherit",
      });
      expect(await Promise.race([dialed, inspectee.exited])).toBe(path);
    });

    // The client reads nothing until the script has logged all messages, so the
    // inspector's socket holds all of them as unsent bytes. The kernel then takes
    // them in many partial sends.
    test("a client that reads late receives a backlog of large console messages in order", async () => {
      const count = 32;
      const size = 256 * 1024;
      const path = randomSocketPath();
      const { promise: connection, resolve: onConnection } = Promise.withResolvers<net.Socket>();
      // Rejects when the server or the socket fails. Each wait below races it.
      const { promise: failed, reject: onFailure } = Promise.withResolvers<never>();
      failed.catch(() => {});
      const server = net.createServer(onConnection);
      server.on("error", onFailure);
      let socket: net.Socket | undefined;
      try {
        server.listen(path);
        await once(server, "listening");

        const { promise: logged, resolve: onLogged } = Promise.withResolvers<void>();
        await using inspectee = spawn({
          cmd: [bunExe(), "--inspect-wait=unix:" + path, join(import.meta.dir, "inspectee-console-backlog.js")],
          env: { ...bunEnv, BACKLOG_COUNT: String(count), BACKLOG_SIZE: String(size) },
          stdout: "ignore",
          stderr: "inherit",
          stdin: "ignore",
          ipc: message => {
            if (message === "logged") onLogged();
          },
        });
        // An inspectee that exits early fails the wait at once.
        const orFailure = <T>(wait: Promise<T>, what: string) =>
          Promise.race([
            failed,
            wait,
            inspectee.exited.then(code => {
              throw new Error(`the inspectee exited with code ${code} before ${what}`);
            }),
          ]);

        socket = await orFailure(connection, "it connected");
        const { promise: received, resolve: onReceived } = Promise.withResolvers<void>();
        const { promise: closed, resolve: onClosed } = Promise.withResolvers<void>();
        let next = 0;
        let mismatches = 0;
        socket.on("error", onFailure);
        socket.on("close", () => {
          if (next < count) onFailure(new Error("the socket closed before the client had all messages"));
          onClosed();
        });
        // Frames are a 4-byte big-endian length, then that many bytes of JSON.
        let chunks: Buffer[] = [];
        let buffered = 0;
        let wanted = 4;
        let inHeader = true;
        socket.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          buffered += chunk.length;
          while (buffered >= wanted) {
            const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
            const part = all.subarray(0, wanted);
            chunks = all.length > wanted ? [all.subarray(wanted)] : [];
            buffered = all.length - wanted;
            if (inHeader) {
              wanted = part.readUInt32BE(0);
              inHeader = false;
              continue;
            }
            wanted = 4;
            inHeader = true;
            const { method, params } = JSON.parse(part.toString());
            if (method !== "Console.messageAdded") continue;
            if (params.message.text !== `#${next} ${Buffer.alloc(size, 97 + (next % 26)).toString()}`) mismatches++;
            if (++next === count) onReceived();
          }
        });
        for (const method of ["Inspector.enable", "Console.enable", "Runtime.enable", "Inspector.initialized"]) {
          const body = Buffer.from(JSON.stringify({ id: 1, method }));
          const frame = Buffer.alloc(4 + body.length);
          frame.writeUInt32BE(body.length, 0);
          body.copy(frame, 4);
          socket.write(frame);
        }
        socket.pause();
        await orFailure(logged, "it logged all messages");
        const receivedWhilePaused = next;
        socket.resume();
        await orFailure(received, "the client had all messages");
        inspectee.send("done");
        // The counts are final once the socket has closed.
        const [exitCode] = await Promise.race([failed, Promise.all([inspectee.exited, closed])]);

        expect({
          receivedWhilePaused,
          received: next,
          mismatches,
          bytesOfPartialFrame: buffered,
          atFrameBoundary: inHeader,
          exitCode,
        }).toEqual({
          receivedWhilePaused: 0,
          received: count,
          mismatches: 0,
          bytesOfPartialFrame: 0,
          atFrameBoundary: true,
          exitCode: 0,
        });
      } finally {
        socket?.destroy();
        server.close();
      }
    });
  }
});

test("the inspectee sends the rest of an answer after the frontend's FIN, then closes", async () => {
  const size = 8 * 1024 * 1024;
  const { promise: closed, resolve, reject } = Promise.withResolvers<void>();
  let received = 0;
  using listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    allowHalfOpen: true,
    socket: {
      open(socket) {
        const params = { expression: `"x".repeat(${size})`, returnByValue: true };
        new SocketFramer(() => {}).send(socket, JSON.stringify({ id: 1, method: "Runtime.evaluate", params }));
      },
      data(socket, bytes) {
        // The answer is too big for one send, so the inspectee still holds most of it.
        if (received === 0) socket.shutdown();
        received += bytes.length;
      },
      close: () => resolve(),
      error: (_socket, error) => reject(error),
    },
  });
  await using _inspectee = spawn({
    cmd: [bunExe(), join(import.meta.dir, "inspectee.js")],
    env: { ...bunEnv, BUN_INSPECT: `tcp://127.0.0.1:${listener.port}` },
    stdout: "ignore",
    stderr: "inherit",
  });
  await closed;
  expect(received).toBeGreaterThan(size);
});

/// TODO: this test is flaky because the inspect may not send all messages before the process exit
/// we need to implement a way/option so we wait every message from the inspector before exiting
test.todo("junit reporter", async () => {
  let reporter: JUnitReporter;
  let session: InspectorSession;

  await using tempdir = tempDir("junit-reporter", {
    "package.json": `
      {
        "type": "module",
        "scripts": {
          "test": "bun a.test.js"
        }
      }
    `,
    "a.test.js": `
      import { test, expect } from "bun:test";
      test("fail", () => {
        expect(1).toBe(2);
      });

      test("success", () => {
        expect(1).toBe(1);
      });
    `,
  });
  const path = randomSocketPathFn(tempdir)();
  let { resolve, reject, promise } = Promise.withResolvers();
  const [socket, subprocess] = await Promise.all([
    connect(`unix://${path}`, resolve),
    spawn({
      cmd: [bunExe(), "--inspect-wait=unix:" + path, "test", join(tempdir, "a.test.js")],
      env: bunEnv,
      stdout: "inherit",
      stderr: "inherit",
      stdin: "inherit",
    }),
  ]);

  const framer = new SocketFramer((message: string) => {
    session.onMessage(message);
  });

  session = new InspectorSession();
  session.socket = socket;
  session.framer = framer;
  socket.data = {
    onData: framer.onData.bind(framer),
  };

  reporter = new JUnitReporter(session);

  await Promise.all([subprocess.exited, promise]);

  for (const [file, suite] of reporter.testSuites.entries()) {
    suite.time = 1000 * 5;
    suite.timestamp = new Date(2024, 11, 17, 15, 37, 38, 935).toISOString();
  }

  const report = reporter
    .generateReport()
    .replaceAll("\r\n", "\n")
    .replaceAll("\\", "/")
    .replaceAll(tempdir.replaceAll("\\", "/"), "<dir>")
    .replaceAll(process.cwd().replaceAll("\\", "/"), "<cwd>")
    .trim();
  expect(stripAnsi(report)).toMatchSnapshot();
});

// This test is checking that Bun.inspect || console.log on an Error instance is
// ~the same whether you did `error.stack` or not.
//
// Since the 2nd time around, we parse the error.stack getter, we need to make sure
// it doesn't lose frames.
test("error.stack doesnt lose frames", () => {
  function top() {
    function middle() {
      function bottom() {
        throw new Error("test");
      }
      bottom();
    }
    middle();
  }
  function accessErrorStackProperty(yes: boolean): Error {
    try {
      top();
      expect.unreachable();
    } catch (e: any) {
      if (yes) {
        e.stack;
      }

      return e as Error;
    }
  }

  function bottom(yes: boolean) {
    return accessErrorStackProperty(yes);
  }

  Object.defineProperty(top, "name", { value: "IGNORE_ME_BEFORE_THIS_LINE" });
  Object.defineProperty(bottom, "name", { value: "IGNORE_ME_AFTER_THIS_LINE" });

  let yes = Bun.inspect(bottom(true));
  yes = yes.slice(yes.indexOf("^") + 1);
  yes = yes.slice(yes.indexOf("\n"));
  yes = yes
    .replaceAll(import.meta.dirname, "<dir>")
    .replaceAll("\\", "/")
    .replace(/\d+/gim, "<num>");

  let no = Bun.inspect(bottom(false));
  no = no.slice(no.indexOf("^") + 1);
  no = no.slice(no.indexOf("\n"));
  no = no
    .replaceAll(import.meta.dirname, "<dir>")
    .replaceAll("\\", "/")
    .replace(/\d+/gim, "<num>");

  expect(no).toMatchInlineSnapshot(`
    "
    error: test
          at bottom (<dir>/inspect.test.ts:<num>:<num>)
          at middle (<dir>/inspect.test.ts:<num>:<num>)
          at IGNORE_ME_BEFORE_THIS_LINE (<dir>/inspect.test.ts:<num>:<num>)
          at accessErrorStackProperty (<dir>/inspect.test.ts:<num>:<num>)
          at <anonymous> (<dir>/inspect.test.ts:<num>:<num>)
    "
  `);

  // In Bun v1.2.20 and lower, we would only have the first frame here.
  expect(yes).toMatchInlineSnapshot(`
    "
    error: test
          at bottom (<dir>/inspect.test.ts:<num>:<num>)
          at middle (<dir>/inspect.test.ts:<num>:<num>)
          at IGNORE_ME_BEFORE_THIS_LINE (<dir>/inspect.test.ts:<num>:<num>)
          at accessErrorStackProperty (<dir>/inspect.test.ts:<num>:<num>)
          at <anonymous> (<dir>/inspect.test.ts:<num>:<num>)
    "
  `);

  expect(no).toBe(yes);
});

test("a client that leaves before the busy main thread accepts it does not end the process early", async () => {
  await using child = spawn({
    cmd: [
      bunExe(),
      "--inspect=ws://127.0.0.1:0/",
      "-e",
      `console.error("busy");
       require("fs").readSync(0, Buffer.alloc(1));
       setTimeout(() => console.log("timer fired"), 50);`,
    ],
    env: bunEnv,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });

  let stderr = "";
  const decoder = new TextDecoder();
  for await (const chunk of child.stderr.values({ preventCancel: true })) {
    stderr += decoder.decode(chunk);
    if (stderr.includes("busy") && /ws:\/\/\S+\s/.test(stderr)) break;
  }
  const href = stderr.match(/ws:\/\/\S+/)?.[0];
  if (!href) throw new Error(`Unable to find the inspector URL in:\n${stderr}`);
  const url = new URL(href);

  const { promise: closed, resolve, reject } = Promise.withResolvers<void>();
  const webSocket = new WebSocket(url);
  webSocket.addEventListener("open", () => webSocket.close());
  webSocket.addEventListener("close", () => resolve());
  webSocket.addEventListener("error", () => reject(new Error("the inspector socket failed")));
  await closed;
  // The inspector's thread answers this after it has handled the close.
  await fetch(`http://${url.host}/json/version`).then(response => response.text());
  child.stdin.write("x");
  await child.stdin.end();

  const [stdout, exitCode] = await Promise.all([child.stdout.text(), child.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: "timer fired\n", exitCode: 0 });
});

test("LifecycleReporter.getModuleGraph reports an empty argv when process.argv isn't an array", async () => {
  await using child = spawn({
    cmd: [bunExe(), "--inspect=ws://127.0.0.1:0/", "-e", "setInterval(() => {}, 1000);"],
    env: bunEnv,
    stdout: "ignore",
    stderr: "pipe",
  });

  let stderr = "";
  let url: string | undefined;
  const decoder = new TextDecoder();
  for await (const chunk of child.stderr as ReadableStream) {
    stderr += decoder.decode(chunk);
    url = stderr.match(/(ws:\/\/[^\s]+)/)?.[1];
    if (url) break;
  }
  if (!url) throw new Error(`Unable to find the inspector URL in:\n${stderr}`);

  type Reply = { result?: any; error?: { message: string } };
  const pending = new Map<number, (reply: Reply) => void>();
  // A crash closes the socket. Resolve instead of rejecting so the failure shows up in the snapshot below.
  const closed = Promise.withResolvers<Reply>();
  const opened = Promise.withResolvers<Reply>();
  const webSocket = new WebSocket(url);
  webSocket.addEventListener("open", () => opened.resolve({}));
  webSocket.addEventListener("close", () => closed.resolve({ error: { message: "the inspector closed the socket" } }));
  webSocket.addEventListener("error", () => closed.resolve({ error: { message: "the inspector socket failed" } }));
  webSocket.addEventListener("message", ({ data }) => {
    const reply: Reply & { id: number } = JSON.parse(data.toString());
    pending.get(reply.id)?.(reply);
    pending.delete(reply.id);
  });

  let nextId = 1;
  function send(method: string, params: object = {}): Promise<Reply> {
    const id = nextId++;
    const { promise, resolve } = Promise.withResolvers<Reply>();
    pending.set(id, resolve);
    webSocket.send(JSON.stringify({ id, method, params }));
    return Promise.race([promise, closed.promise]);
  }

  expect(await Promise.race([opened.promise, closed.promise])).toEqual({});

  const argv: Record<string, unknown> = {};
  for (const expression of ["undefined", "0", `"abc"`, "{}", `["a", "b"]`]) {
    const assigned = await send("Runtime.evaluate", { expression: `process.argv = ${expression}` });
    const graph = assigned.error ? assigned : await send("LifecycleReporter.getModuleGraph");
    argv[expression] = graph.error?.message ?? graph.result.argv;
  }

  expect(argv).toMatchInlineSnapshot(`
    {
      "\\"abc\\"": [],
      "0": [],
      "[\\"a\\", \\"b\\"]": [
        "a",
        "b",
      ],
      "undefined": [],
      "{}": [],
    }
  `);

  expect(child.exitCode).toBe(null);
  webSocket.close();
});

test("--hot --inspect-wait runs the entry point with what was saved before the client was ready", async () => {
  using dir = tempDir("inspect-wait-hot", {
    "main.mjs": `import version from "./version.mjs";\nconsole.log(version);\nprocess.exit();`,
    "version.mjs": `export default 1;`,
  });
  const versionPath = join(String(dir), "version.mjs");
  await using child = spawn({
    cmd: [bunExe(), "--hot", "--no-clear-screen", "--inspect-wait=ws://127.0.0.1:0/", "main.mjs"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  let stderr = "";
  const decoder = new TextDecoder();
  for await (const chunk of child.stderr.values({ preventCancel: true })) {
    stderr += decoder.decode(chunk);
    if (/ws:\/\/\S+\s/.test(stderr)) break;
  }
  const url = stderr.match(/ws:\/\/\S+/)?.[0];
  if (!url) throw new Error(`Unable to find the inspector URL in:\n${stderr}`);

  const webSocket = new WebSocket(url);
  const closed = once(webSocket, "close").then(() => Promise.reject(new Error("the inspector closed the socket")));
  closed.catch(() => {});
  await Promise.race([once(webSocket, "open"), closed]);
  const expression = `import(${JSON.stringify(versionPath)}).then(it => (globalThis.version = it.default)), globalThis.version`;
  async function untilImported(version: number) {
    for (;;) {
      webSocket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression } }));
      const [reply] = await Promise.race([once(webSocket, "message"), closed]);
      if (JSON.parse(reply.toString()).result?.result.value === version) return;
    }
  }

  await untilImported(1);
  fs.writeFileSync(versionPath, `export default 2;`);
  await untilImported(2);
  webSocket.send(JSON.stringify({ id: 2, method: "Inspector.initialized" }));

  const [stdout, exitCode] = await Promise.all([child.stdout.text(), child.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: "2\n", exitCode: 0 });
});
