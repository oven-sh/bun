import { TCPSocketListener } from "bun";
import { afterAll, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { bunEnv, bunExe, expectRssDeltaBelow, tempDir } from "harness";
import { once } from "node:events";
import net from "node:net";
import { join } from "node:path";

let server;
let requestCount = 0;
beforeAll(async () => {
  server = Bun.serve({
    port: 0,
    fetch(request) {
      requestCount++;
      return new Response(undefined, { headers: request.headers });
    },
  });
});
afterAll(() => {
  server!.stop(true);
});

test("fetch(request subclass with headers)", async () => {
  class MyRequest extends Request {
    constructor(input: string | URL | Request, init?: RequestInit) {
      super(input as string, init);
      this.headers.set("hello", "world");
    }
  }
  const myRequest = new MyRequest(server!.url + "/");
  const { headers } = await fetch(myRequest);

  expect(headers.get("hello")).toBe("world");
});

test("fetch(host:port/path) without a scheme is an http request", async () => {
  // `new URL()` reads `localhost` as the scheme of this string. The client reads a host and a port.
  const response = await fetch(`localhost:${server!.port}/hello`, { headers: { hello: "world" } });
  expect({ status: response.status, hello: response.headers.get("hello") }).toEqual({ status: 200, hello: "world" });
});

test("fetch(RequestInit, headers)", async () => {
  const myRequest = {
    headers: {
      "hello": "world",
    },
    url: server!.url,
  };
  const { headers } = await fetch(myRequest as any, {
    headers: {
      "hello": "world2",
    },
  });

  expect(headers.get("hello")).toBe("world2");
});

test("fetch(url, RequestSubclass)", async () => {
  class MyRequest extends Request {
    constructor(input: string | URL | Request, init?: RequestInit) {
      super(input as string, init);
      this.headers.set("hello", "world");
    }
  }
  const myRequest = new MyRequest(server!.url);
  const { headers } = await fetch(server.url, myRequest);

  expect(headers.get("hello")).toBe("world");
});

test("fetch({toString throwing}, {headers} isn't accessed)", async () => {
  const obj = {
    headers: null,
  };
  const mocked = spyOn(obj, "headers");
  const str = {
    toString: mock(() => {
      throw new Error("bad2");
    }),
  };
  expect(async () => await fetch(str as any, obj as any)).toThrow("bad2");
  expect(mocked).not.toHaveBeenCalled();
  expect(str.toString).toHaveBeenCalledTimes(1);
});

// https://github.com/oven-sh/bun/issues/33644
describe("fetch() rejects instead of throwing synchronously when option conversion throws", () => {
  function expectRejects(factory: () => Promise<Response>, message: string) {
    let promise: Promise<Response>;
    try {
      promise = factory();
    } catch (e) {
      throw new Error(`fetch() threw synchronously (expected a rejected promise): ${(e as Error).message}`);
    }
    expect(promise).toBeInstanceOf(Promise);
    return expect(promise).rejects.toThrow(message);
  }

  test("url toString() throws", async () => {
    await expectRejects(
      () =>
        fetch({
          toString() {
            throw new Error("UBOOM");
          },
        } as any),
      "UBOOM",
    );
  });

  test("init.headers iterable throws", async () => {
    await expectRejects(
      () =>
        fetch("http://127.0.0.1:1/", {
          headers: {
            *[Symbol.iterator]() {
              throw new Error("HBOOM");
            },
          } as any,
        }),
      "HBOOM",
    );
  });

  const propertyNames = [
    "body",
    "decompress",
    "headers",
    "keepalive",
    "method",
    "proxy",
    "redirect",
    "signal",
    "timeout",
    "tls",
    "unix",
    "verbose",
  ];
  test.each(propertyNames)("init.%s getter throws", async name => {
    await expectRejects(
      () =>
        fetch("http://127.0.0.1:1/", {
          get [name]() {
            throw new Error(`${name}-BOOM`);
          },
        } as any),
      `${name}-BOOM`,
    );
  });
});

// Every early exit in fetch() (bad arguments, unsupported scheme, unresolvable
// blob:, pre-aborted signal, unreadable Bun.file() body, ...) returns an already
// rejected promise. Those promises used to be created without notifying the VM,
// so when nothing handled them the process printed nothing and exited 0.
describe.concurrent("fetch() early rejections are reported when unhandled", () => {
  async function runUnhandled(code: string) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", code],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }

  const cases: [name: string, code: string, expectedStderr: string][] = [
    ["no arguments", `fetch()`, 'The "input" argument must be specified'],
    ["blank url", `fetch("")`, "fetch() URL must not be a blank string"],
    ["number url", `fetch(123)`, "fetch() URL is invalid"],
    ["undefined url", `fetch(undefined)`, "fetch() URL is invalid"],
    ["relative toString url", `fetch({ toString() { return "/some_path"; } })`, "fetch() URL is invalid"],
    ["invalid url", `fetch("not a url")`, "fetch() URL is invalid"],
    ["unsupported protocol", `fetch("gopher://example.com/")`, "protocol must be http:, https: or s3:"],
    // No host may be read behind the second scheme, and the request still has to be refused.
    ["a scheme in front of a scheme", `fetch("blob:http://example.com/id")`, "protocol must be http:, https: or s3:"],
    ["view-source:", `fetch("view-source:http://example.com/")`, "protocol must be http:, https: or s3:"],
    [
      "revoked blob: url",
      `const url = URL.createObjectURL(new Blob(["x"])); URL.revokeObjectURL(url); fetch(url);`,
      "Failed to resolve blob:",
    ],
    ["data: url without a comma", `fetch("data:text/plain")`, "failed to fetch the data URL"],
    ["data: url with invalid base64", `fetch("data:text/plain;base64,@@@")`, "failed to fetch the data URL"],
    ["url toString() throws", `fetch({ toString() { throw new Error("UBOOM"); } })`, "UBOOM"],
    [
      "GET with a body",
      `fetch("http://127.0.0.1:1/", { body: "x" })`,
      "fetch() request with GET/HEAD method cannot have body",
    ],
    [
      "proxy combined with unix",
      `fetch("http://127.0.0.1:1/", { proxy: "http://127.0.0.1:1/", unix: "/tmp/fetch-args.sock" })`,
      "fetch() cannot use a proxy with a unix socket",
    ],
    ["invalid proxy url", `fetch("http://127.0.0.1:1/", { proxy: "not a url" })`, "fetch() proxy URL is invalid"],
    [
      "invalid proxy.url",
      `fetch("http://127.0.0.1:1/", { proxy: { url: "not a url" } })`,
      "fetch() proxy URL is invalid",
    ],
    [
      "init.signal is not an AbortSignal",
      `fetch("http://127.0.0.1:1/", { signal: 1 })`,
      "signal is not of type AbortSignal",
    ],
    [
      "input.signal is not an AbortSignal",
      `fetch({ url: "http://127.0.0.1:1/", signal: 1 })`,
      "signal is not of type AbortSignal",
    ],
    [
      "already aborted signal",
      `fetch("http://127.0.0.1:1/", { signal: AbortSignal.abort() })`,
      "The operation was aborted",
    ],
    [
      "s3: request signing fails",
      `fetch("s3://bucket/key", { method: "PATCH", s3: { accessKeyId: "a", secretAccessKey: "b" } })`,
      "Method must be GET, PUT, DELETE or HEAD when using s3:// protocol",
    ],
    [
      "s3: ReadableStream body with a non-upload method",
      `fetch("s3://bucket/key", { method: "DELETE", body: new ReadableStream() })`,
      "Only POST and PUT do support body when using S3",
    ],
  ];

  test.each(cases)("%s", async (_name, code, expectedStderr) => {
    const { stderr, exitCode } = await runUnhandled(code);
    expect(stderr).toContain(expectedStderr);
    expect(exitCode).toBe(1);
  });

  test("Bun.file() body that does not exist", async () => {
    using dir = tempDir("fetch-unhandled-body", {});
    const missing = JSON.stringify(join(String(dir), "missing.bin"));
    const { stderr, exitCode } = await runUnhandled(
      `fetch("http://127.0.0.1:1/", { method: "POST", body: Bun.file(${missing}) })`,
    );
    expect(stderr).toContain("ENOENT");
    expect(exitCode).toBe(1);
  });

  test("Bun.file() body that is a directory", async () => {
    using dir = tempDir("fetch-unhandled-body", {});
    const directory = JSON.stringify(String(dir));
    const { stderr, exitCode } = await runUnhandled(
      `fetch("http://127.0.0.1:1/", { method: "POST", body: Bun.file(${directory}) })`,
    );
    expect(stderr).toContain("EISDIR");
    expect(exitCode).toBe(1);
  });

  test("the rejection is delivered to process.on('unhandledRejection')", async () => {
    const { stdout, stderr, exitCode } = await runUnhandled(`
      process.on("unhandledRejection", (reason, promise) => {
        console.log(promise === returned, reason.code, reason.message);
      });
      const returned = fetch("gopher://example.com/");
    `);
    expect(stdout).toBe("true ERR_INVALID_ARG_VALUE protocol must be http:, https: or s3:\n");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  // Before the rejection was registered, handling it still reached the tracker's
  // "handled" side, which emitted a spurious rejectionHandled event.
  test("a rejection that is handled is not reported", async () => {
    const { stdout, stderr, exitCode } = await runUnhandled(`
      process.on("unhandledRejection", () => console.log("unhandledRejection fired"));
      process.on("rejectionHandled", () => console.log("rejectionHandled fired"));
      fetch("gopher://example.com/").catch(err => console.log("caught:", err.message));
    `);
    expect(stdout).toBe("caught: protocol must be http:, https: or s3:\n");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});

// fetch() reads the body first and hands it to the request last. An all-ASCII
// string body is a reference on the caller's string, so an exit in between that
// drops the body without releasing it keeps the whole string.
describe("fetch() releases a string body when it ends before it queues a request", () => {
  const refused = `"ftp://127.0.0.1:1/", { method: "POST", body }`;
  const cases: [name: string, call: string, setup?: string][] = [
    ["unsupported protocol", `fetch(${refused})`],
    ["GET with a body", `fetch("http://127.0.0.1:1/", { body })`],
    ["invalid header name", `fetch("http://127.0.0.1:1/", { method: "POST", body, headers: { "a b": "1" } })`],
    [
      "init.headers getter throws",
      `fetch("http://127.0.0.1:1/", { method: "POST", body, get headers() { throw new Error("boom"); } })`,
    ],
    [
      "proxy combined with unix",
      `fetch("http://127.0.0.1:1/", { method: "POST", body, proxy: "http://127.0.0.1:1/", unix: "fetch-args.sock" })`,
    ],
    ["file: url with a host", `fetch("file://example.com/a", { method: "POST", body })`],
    [
      "blob: url that is not registered",
      `fetch("blob:00000000-0000-0000-0000-000000000000", { method: "POST", body })`,
    ],
    // These two resolve: the body is dropped on the way to a 200 response.
    [
      "blob: url that is registered",
      `fetch(blobUrl, { method: "POST", body })`,
      `const blobUrl = URL.createObjectURL(new Blob(["x"]));`,
    ],
    [
      "file: url",
      `fetch(fileUrl, { method: "POST", body })`,
      `const fileUrl = Bun.pathToFileURL(process.execPath).href;`,
    ],
    [
      "s3: request signing fails",
      `fetch("s3://bucket/key", { method: "PATCH", body, s3: { accessKeyId: "a", secretAccessKey: "b" } })`,
    ],
    ["s3: option of the wrong type", `fetch("s3://bucket/key", { method: "PUT", body, s3: { accessKeyId: 1 } })`],
    ["Bun.fetch", `Bun.fetch(${refused})`],
    ["FetchSession.fetch", `session.fetch(${refused})`, `const session = new Bun.FetchSession();`],
    ["node-fetch", `nodeFetch(${refused})`, `const nodeFetch = require("node-fetch");`],
    ["undici fetch", `undici.fetch(${refused})`, `const undici = require("undici");`],
    ["undici request", `undici.request(${refused})`, `const undici = require("undici");`],
    ["String object body", `fetch("ftp://127.0.0.1:1/", { method: "POST", body: new String(body) })`],
    ["Request that carries the body", `fetch(new Request(${refused}))`],
    ["init object as the first argument", `fetch({ url: "ftp://127.0.0.1:1/", method: "POST", body })`],
  ];

  // One child at a time: a debug build is too slow to run all of them at once.
  test.each(cases)("%s", async (_name, call, setup = "") => {
    const code = /* js */ `
      ${setup}
      const pad = Buffer.alloc(4 * 1024 * 1024, "a").toString();
      let seq = 0;
      async function run(calls) {
        for (let i = 0; i < calls; i++) {
          // A fresh string for each call: one reused string is one allocation.
          const body = ++seq + pad;
          try { await ${call}; } catch {}
        }
        Bun.gc(true);
        return process.memoryUsage.rss();
      }
      const before = await run(8);
      const after = await run(48);
      console.log(JSON.stringify({ deltaMiB: (after - before) / 1024 / 1024 }));
    `;
    // Unfixed: 192 MiB, the 48 bodies of 4 MiB. Fixed: under 4 MiB on a release
    // build and 8 to 45 MiB on a debug build, where a loop that only flattens
    // the string measures the same.
    await expectRssDeltaBelow(["--smol", "-e", code], { release: 48, debug: 96 });
  });
});

test("fetch(RequestSubclass, undefined)", async () => {
  class MyRequest extends Request {
    constructor(input: string | URL | Request, init?: RequestInit) {
      super(input as string, init);
      this.headers.set("hello", "world");
    }
  }
  const myRequest = new MyRequest(server!.url);
  const { headers } = await fetch(myRequest, undefined);

  expect(headers.get("hello")).toBe("world");
});

test("fetch() sends the type of a zero-length body", async () => {
  using echo = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: req => new Response(`${req.headers.get("content-type")} ${req.headers.get("content-length")}`),
  });
  const sent = async (body: Bun.BodyInit) => [
    await (await fetch(echo.url, { method: "POST", body })).text(),
    await (await fetch(new Request(echo.url.href, { method: "POST", body }))).text(),
  ];
  const form = "application/x-www-form-urlencoded;charset=UTF-8 0";
  expect(await sent(new URLSearchParams())).toEqual([form, form]);
  const json = "application/json;charset=utf-8 0";
  expect(await sent(new Blob([], { type: "application/json" }))).toEqual([json, json]);
  const text = "text/plain;charset=utf-8 0";
  expect(await sent(new File([], "a.txt", { type: "text/plain" }))).toEqual([text, text]);
  expect(await sent(new Blob([]))).toEqual(["null 0", "null 0"]);
});

describe("does not send a request when", () => {
  let requestCount = 0;
  let server: TCPSocketListener | undefined;
  let url: string;

  beforeAll(async () => {
    server = Bun.listen({
      port: 0,
      hostname: "127.0.0.1",
      socket: {
        open(socket) {
          requestCount++;
          socket.terminate();
        },
        data(socket, data) {
          socket.terminate();
        },
      },
    });
    url = "http://" + server!.hostname + ":" + server!.port;
  });
  afterAll(() => {
    server!.stop(true);
  });

  test("Invalid headers", async () => {
    const prevCount = requestCount;
    expect(
      async () =>
        await fetch(url, {
          headers: {
            "😀smile ": "😀",
          },
        }),
    ).toThrow("Invalid header name");
    // Give it a chance to possibly send the request.
    await Bun.sleep(2);
    expect(requestCount).toBe(prevCount);
  });

  test("Invalid url", async () => {
    const prevCount = requestCount;
    expect(async () => await fetch("😀")).toThrow();
    // Give it a chance to possibly send the request.
    await Bun.sleep(2);
    expect(requestCount).toBe(prevCount);
  });

  test("Invalid redirect", async () => {
    const prevCount = requestCount;
    expect(async () => await fetch(url, { redirect: "😀" as any })).toThrow("redirect must be");
    // Give it a chance to possibly send the request.
    await Bun.sleep(2);
    expect(requestCount).toBe(prevCount);
  });

  test("proxy and unix", async () => {
    const prevCount = requestCount;
    expect(async () => await fetch(url, { proxy: url, unix: "/tmp/abc.sock" })).toThrow(
      "cannot use a proxy with a unix socket",
    );
    // Give it a chance to possibly send the request.
    await Bun.sleep(2);
    expect(requestCount).toBe(prevCount);
  });

  test("Invalid ca in tls", async () => {
    const prevCount = requestCount;
    expect(async () => await fetch(url, { tls: { ca: 123 as any } })).toThrow("TLSOptions.ca");
    // Give it a chance to possibly send the request.
    await Bun.sleep(2);
    expect(requestCount).toBe(prevCount);
  });

  const propertyNamesToThrow = [
    "body",
    "decompress",
    "headers",
    "keepalive",
    "method",
    "proxy",
    "redirect",
    "signal",
    "timeout",
    "tls",
    "unix",
    "verbose",
  ];

  test(`body on GET`, async () => {
    const prevCount = requestCount;
    expect(
      async () =>
        await fetch(url, {
          body: async function* () {
            throw new Error("boom");
          },
        }),
    ).toThrow("cannot have body");
    // Give it a chance to possibly send the request.
    await Bun.sleep(2);
    expect(requestCount).toBe(prevCount);
  });

  for (const propertyName of propertyNamesToThrow) {
    test(`get "${propertyName}" throws (url, 1st arg)`, async () => {
      const prevCount = requestCount;
      expect(
        async () =>
          await fetch(url, {
            get [propertyName]() {
              throw new Error("boom");
            },
          }),
      ).toThrow("boom");
      // Give it a chance to possibly send the request.
      await Bun.sleep(2);
      expect(requestCount).toBe(prevCount);
    });

    test(`get "${propertyName}" throws (1st arg)`, async () => {
      const prevCount = requestCount;
      expect(
        async () =>
          await fetch({
            url,
            get [propertyName]() {
              throw new Error("boom");
            },
          } as any),
      ).toThrow("boom");
      // Give it a chance to possibly send the request.
      await Bun.sleep(2);
      expect(requestCount).toBe(prevCount);
    });

    test(`get "${propertyName}" throws (Request object, 1st arg)`, async () => {
      const prevCount = requestCount;
      expect(
        async () =>
          await fetch(new Request(url), {
            get [propertyName]() {
              throw new Error("boom");
            },
          }),
      ).toThrow("boom");

      // Give it a chance to possibly send the request.
      await Bun.sleep(2);
      expect(requestCount).toBe(prevCount);
    });
  }
});

// https://github.com/oven-sh/bun/issues/6021
describe("method", () => {
  /** Resolves with the head and body of the one request `send` makes to a raw TCP server. */
  async function onTheWire(send: (url: string) => Promise<Response>) {
    const { promise, resolve } = Promise.withResolvers<string>();
    const origin = net.createServer(socket => {
      let received = "";
      socket.on("error", () => {});
      socket.on("data", chunk => {
        received += chunk.toString("latin1");
        const head = received.indexOf("\r\n\r\n");
        if (head === -1) return;
        const length = Number(/^content-length: (\d+)/im.exec(received.slice(0, head))?.[1] ?? 0);
        if (received.length < head + 4 + length) return;
        resolve(received);
        socket.end("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      });
    });
    await once(origin.listen(0, "127.0.0.1"), "listening");
    try {
      await send(`http://127.0.0.1:${(origin.address() as net.AddressInfo).port}/`);
      return await promise;
    } finally {
      origin.close();
    }
  }
  const requestLine = (request: string) => request.slice(0, request.indexOf("\r\n"));

  test.concurrent.each([
    // Any token goes out as written, like in Node.
    ["LIST", "LIST"],
    ["custom", "custom"],
    ["PatCh", "PatCh"],
    ["M-search", "M-search"],
    ["a!#$%&'*+-.^_`|~0", "a!#$%&'*+-.^_`|~0"],
    // Fetch normalizes DELETE, GET, HEAD, OPTIONS, POST and PUT whatever their case.
    ["Put", "PUT"],
    ["pOsT", "POST"],
    ["Delete", "DELETE"],
    // Unlike Fetch, Bun also upper-cases an all-lowercase verb it knows.
    ["patch", "PATCH"],
    // Still GET: not a token, or not a string.
    ["GET POST", "GET"],
    ["caf\u00e9", "GET"],
    ["", "GET"],
    [false, "GET"],
    [0, "GET"],
    [null, "GET"],
  ])("%j is sent as %s", async (method, expected) => {
    const init = { method } as RequestInit;
    expect(requestLine(await onTheWire(url => fetch(url, init)))).toBe(`${expected} / HTTP/1.1`);
    expect(requestLine(await onTheWire(url => fetch(new Request(url, init))))).toBe(`${expected} / HTTP/1.1`);
    expect(requestLine(await onTheWire(url => fetch({ url, ...init } as any)))).toBe(`${expected} / HTTP/1.1`);
  });

  test.each(["Connect", "cONNECT", "Trace", "TRACK", "track", "Track"])("%s is forbidden", async method => {
    using server = Bun.serve({ port: 0, fetch: req => new Response(req.method) });
    const forbidden = new TypeError(`'${method}' HTTP method is unsupported.`);
    expect(() => new Request(server.url.href, { method })).toThrow(forbidden);
    await expect(fetch(server.url, { method })).rejects.toThrow(forbidden);
    await expect(fetch({ url: server.url.href, method } as any)).rejects.toThrow(forbidden);
    await expect((async () => server.fetch(server.url.href, { method }))()).rejects.toThrow(forbidden);
  });

  test.concurrent("a method outside the table can carry a body", async () => {
    const request = await onTheWire(url => fetch(url, { method: "LIST", body: "payload" }));
    expect(requestLine(request)).toBe("LIST / HTTP/1.1");
    expect(request).toContain("\r\nContent-Length: 7\r\n");
    expect(request).toEndWith("\r\n\r\npayload");
  });

  test.concurrent("a method outside the table sends no Content-Length without a body", async () => {
    expect((await onTheWire(url => fetch(url, { method: "LIST" }))).toLowerCase()).not.toContain("content-length");
  });

  test.concurrent("s3: rejects a method outside the table like any method S3 doesn't have", async () => {
    const s3 = { accessKeyId: "a", secretAccessKey: "b" };
    expect(await fetch("s3://bucket/key", { method: "LIST", s3 }).catch(e => e.code)).toBe("ERR_S3_INVALID_METHOD");
  });
});

test.concurrent.each(["text/plain", "Text/Plain", "Application/JSON"])(
  "the curl command of a verbose fetch has the body for Content-Type %s",
  async type => {
    const script = `
      using server = Bun.serve({ port: 0, fetch: () => new Response() });
      await fetch(server.url, { method: "POST", body: "hello", headers: { "Content-Type": ${JSON.stringify(type)} } });
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, BUN_CONFIG_VERBOSE_FETCH: "curl" },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout + stderr).toContain('--data-raw "hello"');
    expect(exitCode).toBe(0);
  },
);
