import { serve } from "bun";
import { describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  bunRun,
  expectRssDeltaBelow,
  forEachLine,
  isLinux,
  isWindows,
  tempDir,
  tls,
  tmpdirSync,
} from "../../../harness";

const defaultHostname = "localhost";

describe("Bun.serve basic options", () => {
  test("minimal valid config", () => {
    using server = serve({
      port: 0,
      fetch() {
        return new Response("ok");
      },
    });
    expect(server.port).toBeGreaterThan(0); // Default port
    expect(server.hostname).toBe(defaultHostname);
    server.stop();
  });

  test("port as string", () => {
    using server = serve({
      port: "0",
      fetch() {
        return new Response("ok");
      },
    });
    expect(server.port).toBeGreaterThan(0);
    server.stop();
  });
});

describe("unix socket", () => {
  const permutations = [
    {
      unix: Math.random().toString(32).slice(2, 15) + ".sock",
      hostname: "",
    },
    {
      unix: Math.random().toString(32).slice(2, 15) + ".sock",
      hostname: undefined,
    },
    {
      unix: Math.random().toString(32).slice(2, 15) + ".sock",
      hostname: null,
    },
    {
      unix: Buffer.from(Math.random().toString(32).slice(2, 15) + ".sock"),
      hostname: null,
    },
    {
      unix: Buffer.from(Math.random().toString(32).slice(2, 15) + ".sock"),
      hostname: Buffer.from(""),
    },
  ] as const;

  for (const { unix, hostname } of permutations) {
    test(`unix: ${unix} and hostname: ${hostname}`, () => {
      using server = serve({
        // @ts-expect-error - Testing invalid combination
        unix,
        // @ts-expect-error - Testing invalid combination
        hostname,
        port: 0,
        fetch() {
          return new Response("ok");
        },
      });
      // @ts-expect-error - Testing invalid property
      expect(server.address + "").toBe(unix + "");
      expect(server.port).toBeUndefined();
      expect(server.hostname).toBeUndefined();
      server.stop();
    });
  }
});

describe("hostname and port works", () => {
  const permutations = [
    {
      port: 0,
      hostname: defaultHostname,
      unix: undefined,
    },
    {
      port: 0,
      hostname: undefined,
      unix: "",
    },
    {
      port: 0,
      hostname: null,
      unix: "",
    },
    {
      port: 0,
      hostname: null,
      unix: Buffer.from(""),
    },
    {
      port: 0,
      hostname: Buffer.from(defaultHostname),
      unix: Buffer.from(""),
    },
    {
      port: 0,
      hostname: Buffer.from(defaultHostname),
      unix: undefined,
    },
  ] as const;

  for (const { port, hostname, unix } of permutations) {
    test(`port: ${port} and hostname: ${hostname} and unix: ${unix}`, () => {
      using server = serve({
        port,
        // @ts-expect-error - Testing invalid combination
        hostname,
        // @ts-expect-error - Testing invalid combination
        unix,
        fetch() {
          return new Response("ok");
        },
      });
      expect(server.port).toBeGreaterThan(0);
      expect(server.hostname).toBe((hostname || defaultHostname) + "");
      server.stop();
    });
  }
});

describe.concurrent("default port", () => {
  const ignored = (variable: string) => `warn: ${variable} is ignored because it is not an integer from 0 to 65535\n`;
  // No interface has this address, so nothing is bound and the error tells the port.
  const printPort = (options = "") => `
    try {
      console.log(Bun.serve({ hostname: "192.0.2.1", fetch() {}, ${options} }).port);
    } catch (error) {
      console.log(error.port);
    }
    process.exit();
  `;
  async function run(env: Record<string, string>, ...args: string[]) {
    using dir = tempDir("serve-port", {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      env: { ...bunEnv, BUN_PORT: undefined, PORT: undefined, NODE_PORT: undefined, ...env },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  test.each([
    [{ PORT: "70000" }, 3000, ignored(`PORT="70000"`)],
    [{ BUN_PORT: "4001 " }, 3000, ignored(`BUN_PORT="4001 "`)],
    [{ PORT: "http://localhost:8080" }, 3000, ignored(`PORT="http://localhost:8080"`)],
    [{ PORT: "a", NODE_PORT: "b" }, 3000, ignored(`PORT="a"`) + ignored(`NODE_PORT="b"`)],
    [{}, 3000, ""],
    [{ PORT: "" }, 3000, ""],
    [{ BUN_PORT: "udp://10.0.0.1:53", PORT: "sctp://10.0.0.1:9", NODE_PORT: "tcp://10.0.0.1:80" }, 3000, ""],
    [{ BUN_PORT: "a", PORT: "4002" }, 4002, ""],
    [{ BUN_PORT: "4001", PORT: "4002", NODE_PORT: "a" }, 4001, ""],
  ])("with %j is %d", async (env, port, stderr) => {
    expect(await run(env, "-e", printPort())).toEqual({ stdout: `${port}\n`, stderr, exitCode: 0 });
  });

  test("warns once", async () => {
    const script = `try { Bun.serve({ hostname: "192.0.2.1", fetch() {} }); } catch {}` + printPort();
    expect(await run({ PORT: "a" }, "-e", script)).toEqual({
      stdout: "3000\n",
      stderr: ignored(`PORT="a"`),
      exitCode: 0,
    });
  });

  test.each([
    ["--port", ["--port=4004", "-e", printPort()], "4004\n"],
    ["the port option", ["-e", printPort("port: 4005")], "4005\n"],
    ["a unix socket", ["-e", `Bun.serve({ unix: "a.sock", fetch() {} }).stop()`], ""],
    ["reload()", ["-e", `Bun.serve({ port: 0, fetch() {} }).reload({ fetch() {} }).stop()`], ""],
    ["--silent", ["--silent", "-e", printPort()], "3000\n"],
    ["node:http", ["-e", `require("http").createServer().listen().close()`], ""],
  ])("does not warn about PORT with %s", async (_, args, stdout) => {
    expect(await run({ PORT: "a" }, ...args)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });
});

describe("Bun.serve error handling", () => {
  test("missing fetch handler throws", () => {
    // @ts-expect-error - Testing runtime behavior
    expect(() => serve({})).toThrow();
  });

  test("custom error handler", () => {
    using server = serve({
      port: 0,
      error(error) {
        return new Response(`Error: ${error.message}`, { status: 500 });
      },
      fetch() {
        throw new Error("test error");
      },
    });
    server.stop();
  });
});

describe("Bun.serve websocket options", () => {
  test("basic websocket config", () => {
    using server = serve({
      port: 0,
      websocket: {
        message(ws, message) {
          ws.send(message);
        },
      },
      fetch(req, server) {
        if (server.upgrade(req)) {
          return;
        }
        return new Response("Not a websocket");
      },
    });
    server.stop();
  });

  test("websocket with all handlers", () => {
    using server = serve({
      port: 0,
      websocket: {
        open(ws) {},
        message(ws, message) {},
        drain(ws) {},
        close(ws, code, reason) {},
        ping(ws, data) {},
        pong(ws, data) {},
      },
      fetch() {
        return new Response("ok");
      },
    });
    server.stop();
  });

  test("websocket with custom limits", () => {
    using server = serve({
      port: 0,
      websocket: {
        message(ws, message) {},
        maxPayloadLength: 1024 * 1024, // 1MB
        backpressureLimit: 1024 * 512, // 512KB
        closeOnBackpressureLimit: true,
        idleTimeout: 60, // 1 minute
      },
      fetch() {
        return new Response("ok");
      },
    });
    server.stop();
  });

  test("websocket with compression options", () => {
    using server = serve({
      port: 0,
      websocket: {
        message(ws, message) {},
        perMessageDeflate: {
          compress: true,
          decompress: "shared",
        },
      },
      fetch() {
        return new Response("ok");
      },
    });
    server.stop();
  });

  test("idleTimeout above 960 throws instead of wrapping at 2^16", () => {
    // 65536 and 65566 used to wrap to 0 and 30 as u16 and be accepted.
    for (const idleTimeout of [961, 65536, 65566, 2 ** 32 + 30]) {
      expect(() =>
        serve({
          port: 0,
          websocket: { message() {}, idleTimeout },
          fetch() {
            return new Response("ok");
          },
        }),
      ).toThrow("websocket expects idleTimeout to be 960 or less");
    }

    // 960 itself is still accepted.
    using server = serve({
      port: 0,
      websocket: { message() {}, idleTimeout: 960 },
      fetch() {
        return new Response("ok");
      },
    });
    server.stop();
  });

  test("maxPayloadLength above 2^32 clamps instead of wrapping to a tiny limit", async () => {
    // 2^32 + 16 used to truncate to 16, so every message over 16 bytes
    // killed the connection.
    using server = serve({
      port: 0,
      hostname: "127.0.0.1",
      websocket: {
        maxPayloadLength: 2 ** 32 + 16,
        message(ws, message) {
          ws.send(`echo:${message.length}`);
        },
      },
      fetch(req, server) {
        if (server.upgrade(req)) {
          return;
        }
        return new Response("Not a websocket", { status: 400 });
      },
    });

    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/`);
    ws.onopen = () => ws.send(Buffer.alloc(100, "x").toString());
    ws.onmessage = e => resolve(e.data as string);
    ws.onerror = () => reject(new Error("websocket errored before echo"));
    ws.onclose = e => reject(new Error(`closed before echo: code ${e.code}`));
    try {
      expect(await promise).toBe("echo:100");
    } finally {
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
      server.stop(true);
    }
  });

  test("backpressureLimit above 2^32 clamps instead of wrapping to a tiny limit", async () => {
    // 2^32 + 1 used to truncate to 1 byte, so once a send left anything
    // buffered, the next send was dropped (returned 0).
    const { promise, resolve, reject } = Promise.withResolvers<number[]>();
    using server = serve({
      port: 0,
      hostname: "127.0.0.1",
      websocket: {
        backpressureLimit: 2 ** 32 + 1,
        open(ws) {
          const data = new Uint8Array(4 * 1024 * 1024);
          const results: number[] = [];
          for (let i = 0; i < 6; i++) {
            results.push(ws.send(data));
          }
          resolve(results);
        },
        message() {},
      },
      fetch(req, server) {
        if (server.upgrade(req)) {
          return;
        }
        return new Response("Not a websocket", { status: 400 });
      },
    });

    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/`);
    ws.onerror = () => reject(new Error("websocket errored before open"));
    ws.onclose = e => reject(new Error(`closed before open: code ${e.code}`));
    try {
      const results = await promise;
      // 0 means dropped for exceeding backpressureLimit; a ~4 GiB limit must
      // never drop 24 MB of queued sends (-1 backpressure and >0 sent are fine).
      expect(results.filter(r => r === 0)).toEqual([]);
    } finally {
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
      server.stop(true);
    }
  });

  test.each([
    ["{}", {}],
    ["{ perMessageDeflate: true }", { perMessageDeflate: true }],
    ["{ idleTimeout: 30 }", { idleTimeout: 30 }],
    ["{ error() {} }", { error() {} }],
  ])("websocket: %s works without a message handler", async (_label, websocket) => {
    using server = serve({
      port: 0,
      hostname: "127.0.0.1",
      websocket,
      fetch(req, server) {
        if (server.upgrade(req)) {
          return;
        }
        return new Response("Not a websocket", { status: 400 });
      },
    });

    const { promise, resolve, reject } = Promise.withResolvers<number>();
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/`);
    ws.onopen = () => {
      ws.send("ignored");
      ws.close(1000);
    };
    ws.onerror = () => reject(new Error("websocket errored"));
    ws.onclose = e => resolve(e.code);
    expect(await promise).toBe(1000);
  });

  test.each(["compress", "decompress"])("throws on an invalid perMessageDeflate.%s", key => {
    for (const value of ["1KB", "Shared", 1, {}]) {
      expect(() =>
        serve({
          port: 0,
          websocket: { message() {}, perMessageDeflate: { [key]: value } as any },
          fetch() {
            return new Response("ok");
          },
        }),
      ).toThrow(`websocket expects a valid ${key} option`);
    }
  });

  test.each(["open", "message", "ping", "pong", "close"])(
    "websocket.error is called with (error, ws) when %s throws",
    async name => {
      let handlerSocket: unknown;
      const { promise, resolve } = Promise.withResolvers<unknown[]>();
      using server = serve({
        port: 0,
        hostname: "127.0.0.1",
        websocket: {
          [name](ws: unknown) {
            handlerSocket = ws;
            throw new Error(`thrown by ${name}`);
          },
          error(...args: unknown[]) {
            resolve(args);
          },
        },
        fetch(req, server) {
          if (server.upgrade(req)) {
            return;
          }
          return new Response("Not a websocket", { status: 400 });
        },
      });

      const ws = new WebSocket(`ws://127.0.0.1:${server.port}/`);
      ws.onopen = () => {
        ws.send("x");
        ws.ping();
        ws.pong();
        ws.close();
      };
      const args = await promise;
      expect(args).toEqual([new Error(`thrown by ${name}`), handlerSocket]);
      expect(args[1]).toBe(handlerSocket);
    },
  );
});

describe("Bun.serve development options", () => {
  test("development mode", () => {
    using server = serve({
      development: true,
      port: 0,
      fetch() {
        return new Response("ok");
      },
    });
    expect(server.development).toBe(true);
    server.stop();
  });

  test("custom server id", () => {
    using server = serve({
      id: "test-server",
      port: 0,
      fetch() {
        return new Response("ok");
      },
    });
    expect(server.id).toBe("test-server");
    server.stop();
  });

  // The `inspector` option was removed from Bun.serve(). It used to register a
  // `/bun:inspect` WebSocket route and throw when combined with
  // `development: false`. It is now ignored like any other unknown option.
  test("inspector option is ignored", () => {
    using server = serve({
      port: 0,
      development: false,
      // @ts-expect-error removed option
      inspector: true,
      fetch() {
        return new Response("ok");
      },
    });
    expect(server.port).toBeGreaterThan(0);
    expect(server.development).toBe(false);
    server.stop();
  });

  const errorPage = "development, the error page";
  const plainError = "production, Something went wrong!";
  test.concurrent.each([
    [[], {}, plainError],
    [[], { NODE_ENV: "development" }, plainError],
    [[], { BUN_ENV: "development" }, plainError],
    [[], { SET_BY_SCRIPT: "NODE_ENV=development" }, plainError],
    [["--env-file=development.env"], {}, plainError],
    [['--define=process.env.NODE_ENV="development"'], {}, plainError],
    [["test"], {}, plainError],
    [["test", "--watch"], {}, plainError],
    [["--hot"], {}, errorPage],
    [["--watch"], {}, errorPage],
    [["--hot"], { NODE_ENV: "production" }, plainError],
    [["--hot"], { NODE_ENV: "production", BUN_ENV: "development" }, plainError],
    [["--watch"], { BUN_ENV: "production" }, plainError],
    [["--watch"], { SET_BY_SCRIPT: "NODE_ENV=production" }, plainError],
    [["--watch"], { SET_BY_SCRIPT: "BUN_ENV=production" }, plainError],
    [["--watch"], { SET_BY_SCRIPT: "NODE_ENV=production&NODE_ENV=development" }, errorPage],
    [["--watch"], { SET_BY_SCRIPT: "BUN_ENV=production&BUN_ENV=" }, errorPage],
    [["--watch"], { SET_BY_SCRIPT: "NODE_ENV=development&NODE_ENV=production" }, plainError],
    [["--hot"], { NODE_ENV: "production", BUN_ENV: "development", SET_BY_SCRIPT: "NODE_ENV=development" }, plainError],
    [["--hot"], { BUN_ENV: "production", SET_BY_SCRIPT: "BUN_ENV=development" }, plainError],
    [["--hot", "--env-file=production.env"], {}, plainError],
    [["--hot"], { OPTION: "false" }, plainError],
    [[], { OPTION: "true" }, errorPage],
    [[], { OPTION: "true", NODE_ENV: "production" }, errorPage],
  ])("the mode of a server under bun %j with %j", async (flags, env, expected) => {
    using dir = tempDir("serve-default-mode", {
      "server.test.js": `try {
        for (const [name, value] of new URLSearchParams(process.env.SET_BY_SCRIPT)) {
          value ? (process.env[name] = value) : delete process.env[name];
          Bun.serve({ port: 0, fetch() {} }).stop();
        }
        const options = process.env.OPTION ? { development: process.env.OPTION === "true" } : {};
        using server = Bun.serve({ port: 0, ...options, fetch() { throw new Error("private"); } });
        const text = await (await fetch(server.url)).text();
        const mode = server.development ? "development" : "production";
        console.log(mode + ", " + (text.includes("private") ? "the error page" : text));
      } catch (error) {
        console.log("failed, " + error);
      }`,
      "development.env": "NODE_ENV=development\n",
      "production.env": "NODE_ENV=production\n",
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...flags, "./server.test.js"],
      cwd: String(dir),
      env: { ...bunEnv, NODE_ENV: undefined, BUN_ENV: undefined, ...env },
      stdout: "pipe",
      stderr: "ignore",
    });
    let printed: string | undefined;
    for await (const line of forEachLine(proc.stdout))
      if ((printed = /(development|production|failed), .*/.exec(line)?.[0])) break;
    expect(printed).toBe(expected);
  });

  test.concurrent("app needs development mode", async () => {
    const { stdout, exitCode } = await bunRun(
      [
        "-e",
        `try { Bun.serve({ port: 0, app: { framework: "react" } }) } catch (error) { console.log(error.message) }`,
      ],
      { BUN_FEATURE_FLAG_EXPERIMENTAL_BAKE: "1" },
    );
    expect(stdout).toBe(
      "`app` is currently only supported when `development: true`. For production, use `bun build --app`",
    );
    expect(exitCode).toBe(0);
  });

  test.concurrent.skipIf(!isLinux)("development: true leaves the workers of a cluster sharing a port", async () => {
    const { stdout, exitCode } = await bunRun(
      [
        "-e",
        `using first = Bun.serve({ port: 0, development: true, fetch() {} });
         using second = Bun.serve({ port: first.port, development: true, fetch() {} });
         console.log(first.port === second.port);`,
      ],
      { NODE_UNIQUE_ID: "1" },
    );
    expect(stdout).toBe("true");
    expect(exitCode).toBe(0);
  });

  test.concurrent.skipIf(!isLinux)("development: false doesn't share the port", async () => {
    const { stdout, exitCode } = await bunRun([
      "-e",
      `using first = Bun.serve({ port: 0, development: false, fetch() {} });
       try { Bun.serve({ port: first.port, development: false, fetch() {} }).stop(); } catch (error) { console.log(error.code); }`,
    ]);
    expect(stdout).toBe("EADDRINUSE");
    expect(exitCode).toBe(0);
  });

  test.concurrent.each([
    ["{}", ""],
    ["{ development: false }", ""],
    ["{ development: true }", "warn: A running server keeps its `development` option. Restart it to change that."],
  ])("reload(%s) of a production server", async (options, warning) => {
    const { stdout, stderr, exitCode } = await bunRun([
      "-e",
      `using server = Bun.serve({ port: 0, fetch() {} });
       server.reload({ fetch() {}, ...${options} });
       console.log(server.development);`,
    ]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "false", stderr: warning, exitCode: 0 });
  });
});

describe("Bun.serve static routes", () => {
  test("static route handling", () => {
    using server = serve({
      port: 0,
      // @ts-expect-error deprecated alias of routes
      static: {
        "/": new Response("Home"),
        "/about": new Response("About"),
      },
      fetch() {
        return new Response("Not found");
      },
    });
    server.stop();
  });
});

describe("Bun.serve unix socket", () => {
  test("unix socket config", () => {
    const tmpdir = tmpdirSync();
    using server = serve({
      unix: tmpdir + "/test.sock",
      fetch() {
        return new Response("ok");
      },
    });
    server.stop();
  });

  test("unix socket with websocket", () => {
    const tmpdir = tmpdirSync();
    using server = serve({
      unix: tmpdir + "/test.sock",
      websocket: {
        message(ws, message) {},
      },
      fetch() {
        return new Response("ok");
      },
    });
    server.stop();
  });
});

describe("Bun.serve unix socket url", () => {
  // A relative path's first segment is the URL's host, which forbids more bytes than a path does.
  test.skipIf(isWindows)("percent-encodes what the URL parser can't keep", () => {
    using dir = tempDir("unix-url", { "sub dir": {} });
    const cwd = process.cwd();
    process.chdir(String(dir));
    try {
      for (const [path, href] of [
        ["C:\\test", "unix://C%3A%5Ctest"],
        ["a#b?c.sock", "unix://a%23b%3Fc.sock"],
        ["[a b]@c%d.sock", "unix://%5Ba%20b%5D%40c%25d.sock"],
        ["a+b=c,d.sock", "unix://a+b=c,d.sock"],
        ["sub dir/a:b@c.sock", "unix://sub%20dir/a:b@c.sock"],
        [`${dir}/a b#c%d.sock`, `unix://${dir}/a%20b%23c%25d.sock`],
        [`${dir}/a+b=c@d:e.sock`, `unix://${dir}/a+b=c@d:e.sock`],
        // Not a string, so its path is "[object Bun]".
        [Bun, "unix://%5Bobject%20Bun%5D"],
      ] as [string, string][]) {
        using server = serve({ unix: path, fetch: () => new Response("ok") });
        const url = server.url;
        expect({ href: url.href, decoded: decodeURIComponent(url.hostname + url.pathname) }).toEqual({
          href,
          decoded: String(path),
        });
      }
    } finally {
      process.chdir(cwd);
    }
  });

  // https://github.com/oven-sh/bun/issues/40182
  test.skipIf(!isWindows)("parses for a path with a drive letter and backslashes", () => {
    using dir = tempDir("unix-url-drive", {});
    const path = String(dir).replaceAll("/", "\\") + "\\test.sock";
    using server = serve({ unix: path, fetch: () => new Response("ok") });
    expect(decodeURIComponent(server.url.hostname)).toBe(path);
  });

  test.skipIf(!isLinux)("percent-encodes an abstract socket name", () => {
    const name = "bun url test/" + Math.random().toString(36).slice(2);
    using server = serve({ unix: "\0" + name, fetch: () => new Response("ok") });
    expect(server.url.href).toBe(`abstract://${encodeURIComponent(name)}/`);
  });
});

describe("Bun.serve hostname and port validation", () => {
  test("hostname with port 0 gets random port", () => {
    using server = serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return new Response("ok");
      },
    });
    expect(server.port).toBeGreaterThan(0);
    expect(server.hostname).toBe("127.0.0.1");
    server.stop();
  });

  test("port with no hostname gets default hostname", () => {
    using server = serve({
      port: 0,
      fetch() {
        return new Response("ok");
      },
    });
    expect(server.port).toBeGreaterThan(0);
    expect(server.hostname).toBe(defaultHostname); // Default hostname
    server.stop();
  });

  test("hostname with unix should throw", () => {
    expect(() =>
      // @ts-expect-error - Testing invalid combination
      serve({
        hostname: defaultHostname,
        unix: "test.sock",
        fetch() {
          return new Response("ok");
        },
      }),
    ).toThrow("Cannot specify both hostname and unix");
  });

  test("unix with no hostname/port is valid", () => {
    const tmpdir = tmpdirSync();
    using server = serve({
      unix: tmpdir + "/test.sock",
      fetch() {
        return new Response("ok");
      },
    });
    server.stop();
  });

  describe("various valid hostnames", () => {
    const validHostnames = [defaultHostname, "127.0.0.1", "0.0.0.0"];

    for (const hostname of validHostnames) {
      test(hostname, () => {
        using server = serve({
          hostname,
          port: 0,
          fetch() {
            return new Response("ok");
          },
        });
        expect(server.hostname).toBe(hostname);
        server.stop();
      });
    }
  });

  describe("various port types", () => {
    const validPorts = [
      [0, expect.any(Number)], // random port
      ["0", expect.any(Number)], // random port as string
    ] as const;

    for (const [input, expected] of validPorts) {
      test(JSON.stringify(input), () => {
        using server = serve({
          port: input,
          fetch() {
            return new Response("ok");
          },
        });

        if (typeof expected === "object") {
          expect(server.port).toBeGreaterThan(0);
        } else {
          expect(server.port).toBe(expected);
        }
        server.stop();
      });
    }
  });

  describe("invalid port values throw RangeError", () => {
    const invalidPorts: { port: unknown; received: string }[] = [
      { port: 65536, received: "65536" },
      { port: 70000, received: "70000" },
      { port: 2 ** 32 + 8080, received: "4294975376" },
      { port: -1, received: "-1" },
      { port: 1.5, received: "1.5" },
      { port: "abc", received: "NaN" },
      { port: NaN, received: "NaN" },
      { port: Infinity, received: "Infinity" },
      { port: -Infinity, received: "-Infinity" },
      { port: "65536", received: "65536" },
      { port: Number.MAX_SAFE_INTEGER, received: String(Number.MAX_SAFE_INTEGER) },
    ];

    for (const { port, received } of invalidPorts) {
      test(`port: ${typeof port === "string" ? JSON.stringify(port) : port}`, () => {
        let thrown: unknown;
        try {
          const server = serve({
            // @ts-expect-error - Testing invalid port values
            port,
            fetch() {
              return new Response("ok");
            },
          });
          server.stop(true);
        } catch (e) {
          thrown = e;
        }
        expect(thrown).toBeInstanceOf(RangeError);
        expect((thrown as RangeError).message).toContain("options.port");
        expect((thrown as RangeError).message).toContain(received);
      });
    }

    test("server.reload() rejects an out-of-range port", () => {
      using server = serve({
        port: 0,
        fetch() {
          return new Response("ok");
        },
      });
      let thrown: unknown;
      try {
        server.reload({
          // Testing invalid port values
          port: 65536,
          fetch() {
            return new Response("ok");
          },
        });
      } catch (e) {
        thrown = e;
      }
      expect(thrown).toBeInstanceOf(RangeError);
      expect((thrown as RangeError).message).toContain("options.port");
      expect((thrown as RangeError).message).toContain("65536");
    });
  });
});

describe("Bun.serve hostname coercion", () => {
  // Windows can't bind to hostname "0" (POSIX resolves it to 0.0.0.0).
  test.skipIf(isWindows)("number hostnames coerce to string", () => {
    using server = serve({
      // @ts-expect-error - Testing runtime coercion
      hostname: 0, // Should coerce to "0"
      port: 0,
      fetch() {
        return new Response("ok");
      },
    });
    expect(server.hostname).toBe("0");
    server.stop();
  });

  test("object with toString() coerces to string", () => {
    const customHostname = {
      toString() {
        return defaultHostname;
      },
    };

    using server = serve({
      // @ts-expect-error - Testing runtime coercion
      hostname: customHostname,
      port: 0,
      fetch() {
        return new Response("ok");
      },
    });
    expect(server.hostname).toBe(defaultHostname);
    server.stop();
  });

  test("invalid toString() results should throw", () => {
    // The `null`/`undefined` toString() results coerce to the legal hostname strings
    // "null"/"undefined". Pair those with `unix` so serve() still coerces the hostname but
    // throws from the hostname+unix validation instead of a blocking DNS lookup of that name.
    const invalidHostnames: Array<{ hostname: unknown; unix?: string }> = [
      {
        hostname: {
          toString() {
            return {};
          },
        },
      },
      {
        hostname: {
          toString() {
            return [];
          },
        },
      },
      {
        hostname: {
          toString() {
            return null;
          },
        },
        unix: "bun-serve-args-invalid-hostname.sock",
      },
      {
        hostname: {
          toString() {
            return undefined;
          },
        },
        unix: "bun-serve-args-invalid-hostname.sock",
      },
      {
        hostname: {
          toString() {
            throw new Error("invalid toString");
          },
        },
      },
      {
        hostname: {
          toString() {
            return Symbol("test");
          },
        },
      },
    ];

    for (const { hostname, unix } of invalidHostnames) {
      expect(() =>
        serve({
          // @ts-expect-error - Testing runtime coercion
          hostname,
          ...(unix ? { unix } : {}),
          port: 0,
          fetch() {
            return new Response("ok");
          },
        }),
      ).toThrow();
    }
  });

  test("symbol hostnames should throw", () => {
    expect(() =>
      serve({
        // @ts-expect-error - Testing runtime behavior
        hostname: Symbol("test"),
        port: 0,
        fetch() {
          return new Response("ok");
        },
      }),
    ).toThrow();
  });

  test("coerced hostnames must still be valid", () => {
    const invalidCoercions = [
      {
        toString() {
          return "http://example.com";
        },
      },
      {
        toString() {
          return "example.com:3000";
        },
      },
      {
        toString() {
          return "-invalid.com";
        },
      },
    ];

    for (const hostname of invalidCoercions) {
      expect(() =>
        serve({
          // @ts-expect-error - Testing runtime coercion
          hostname,
          port: 0,
          fetch() {
            return new Response("ok");
          },
        }),
      ).toThrow();
    }
  });

  describe("falsy values should use default or throw", () => {
    test("undefined should use default", () => {
      using server = serve({
        hostname: undefined,
        port: 0,
        fetch() {
          return new Response("ok");
        },
      });
      expect(server.hostname).toBe(defaultHostname);
      server.stop();
    });

    test("null should NOT throw", () => {
      expect(() => {
        using server = serve({
          // @ts-expect-error - Testing runtime behavior
          hostname: null,
          port: 0,
          fetch() {
            return new Response("ok");
          },
        });
        expect(server.hostname).toBe(defaultHostname);
      }).not.toThrow();
    });

    test("empty string should be ignored", () => {
      expect(() => {
        using server = serve({
          hostname: "",
          port: 0,
          fetch() {
            return new Response("ok");
          },
        });
        expect(server.hostname).toBe(defaultHostname);
      }).not.toThrow();
    });
  });
});

describe("Bun.serve unix socket validation", () => {
  test("unix socket with hostname should throw", () => {
    expect(() =>
      // @ts-expect-error - Testing invalid combination
      serve({
        unix: "/tmp/test.sock",
        hostname: defaultHostname, // Cannot combine with unix
        fetch() {
          return new Response("ok");
        },
      }),
    ).toThrow("Cannot specify both hostname and unix");
  });

  // HTTP/3 is the only protocol left, and it needs a UDP socket.
  test("unix socket with http3 and no http1 or http2 should throw", () => {
    expect(() =>
      // @ts-expect-error - Testing invalid combination
      serve({
        unix: "bun-serve-args-http3-only.sock",
        http1: false,
        http3: true,
        tls,
        fetch() {
          return new Response("ok");
        },
      }),
    ).toThrow("Cannot disable http1 with a unix socket");
  });

  test("unix option does not leak the string", async () => {
    // Both calls throw before binding a socket. The first rejects hostname + unix. The second accepts
    // the unix path and throws for the missing handler.
    const code = /* js */ `
      const base = Buffer.alloc(512 * 1024, "x").toString();
      function expectThrow(fn, fragment) {
        try { fn(); } catch (e) { if (e.message.includes(fragment)) return; throw e; }
        throw new Error("expected Bun.serve() to throw: " + fragment);
      }
      function once(i) {
        expectThrow(() => Bun.serve({ hostname: "127.0.0.1", unix: "/tmp/a" + i + base, fetch() {} }), "both hostname and unix");
        expectThrow(() => Bun.serve({ unix: "/tmp/b" + i + base }), "fetch");
      }
      for (let i = 0; i < 20; i++) once(i);
      Bun.gc(true);
      const before = process.memoryUsage.rss();
      for (let i = 0; i < 200; i++) once(i);
      Bun.gc(true);
      console.log(JSON.stringify({ deltaMiB: (process.memoryUsage.rss() - before) / 1024 / 1024 }));
    `;

    // A leak keeps 200 copies of the 512 KiB path per call site, so at least 100 MiB.
    await expectRssDeltaBelow(["--smol", "-e", code], { release: 40, debug: 55 });
  });

  describe("invalid unix socket paths should throw", () => {
    const invalidPaths = [
      {
        toString() {
          throw new Error("invalid toString");
        },
        toJSON() {
          return "invalid toJSON";
        },
      },
      {
        toString() {
          return Symbol("test");
        },
        toJSON() {
          return "Symbol(test)";
        },
      },
    ];

    for (const unix of invalidPaths) {
      test(JSON.stringify(unix), () => {
        expect(() =>
          serve({
            // @ts-expect-error - Testing invalid unix socket path
            unix,
            fetch() {
              return new Response("ok");
            },
          }),
        ).toThrow();
      });
    }
  });

  test("unix socket path coercion", () => {
    // Number should coerce to string
    using server = serve({
      // @ts-expect-error - Testing runtime coercion
      unix: Math.ceil(Math.random() * 100000000),
      fetch() {
        return new Response("ok");
      },
    });
    server.stop();

    // Object with toString()
    const pathObj = {
      toString() {
        return Math.random().toString(32).slice(2, 15) + ".sock";
      },
    };

    using server2 = serve({
      // @ts-expect-error - Testing runtime coercion
      unix: pathObj,
      fetch() {
        return new Response("ok");
      },
    });
    server2.stop();
  });

  test("invalid unix socket path coercion should throw", () => {
    const invalidCoercions = [
      {
        toString() {
          throw new Error("invalid toString");
        },
      },
    ];

    for (const unix of invalidCoercions) {
      expect(() => {
        using server = serve({
          port: 0,
          // @ts-expect-error - Testing runtime coercion
          unix,
          fetch() {
            return new Response("ok");
          },
        });
        server.stop();
      }).toThrow();
    }
  });
});
