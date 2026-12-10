import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { autoInstallTempDir, bunEnv, bunExe, tempDir } from "harness";
import diagnosticsChannel from "node:diagnostics_channel";
import { builtinModules, createRequire, isBuiltin } from "node:module";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
// The package: test/node_modules has undici 5.20.0.
import * as installed from "undici";
// Bun's builtin module. The bare name is the package in test/node_modules; this name is the builtin wherever it is imported.
// @ts-ignore no types
import {
  ping,
  request,
  errors as undiciErrors,
  fetch as undiciFetch,
  WebSocket as UndiciWebSocket,
} from "next/dist/compiled/undici";

import { createServer } from "../../../http-test-server";

describe("undici", () => {
  let serverCtl: ReturnType<typeof createServer>;
  let hostUrl: string;
  let port: number;
  let host: string;

  beforeAll(() => {
    serverCtl = createServer();
    port = serverCtl.port!;
    host = `${serverCtl.hostname}:${port}`;
    hostUrl = `http://${host}`;
  });

  afterAll(() => {
    serverCtl.stop();
  });

  describe("request", () => {
    it("should make a GET request when passed a URL string", async () => {
      const { body } = await request(`${hostUrl}/get`);
      expect(body).toBeDefined();
      const json = (await body.json()) as { url: string };
      expect(json.url).toBe(`${hostUrl}/get`);
    });

    it("should error when body has already been consumed", async () => {
      const { body } = await request(`${hostUrl}/get`);
      await body.json();
      expect(body.bodyUsed).toBe(true);
      try {
        await body.json();
        throw new Error("Should have errored");
      } catch (e) {
        expect((e as Error).message).toBe("unusable");
      }
    });

    describe("body stream when a body method took the response", () => {
      // Starts `body` with `start` and resolves with what it emits until "close".
      function eventsUntilClose(body: Readable, start: () => void) {
        const events: unknown[] = [];
        const { promise, resolve } = Promise.withResolvers<unknown[]>();
        body.on("end", () => events.push("end"));
        body.on("error", error => events.push(error));
        body.on("close", () => {
          events.push("close");
          resolve(events);
        });
        start();
        return promise;
      }

      // Serves "first ", then "second" once `secondChunk` resolves.
      function serveTwoChunks(secondChunk: Promise<void>) {
        return Bun.serve({
          port: 0,
          fetch() {
            return new Response(
              new ReadableStream({
                async start(controller) {
                  controller.enqueue(new TextEncoder().encode("first "));
                  await secondChunk;
                  controller.enqueue(new TextEncoder().encode("second"));
                  controller.close();
                },
              }),
            );
          },
        });
      }

      const bodyActions = [
        ["resume", ["end", "close"]],
        ["destroy", ["close"]],
      ] as const;

      // A body method reads the web stream under `body` and keeps it locked. Nothing is left
      // for the node stream, so it ends, as the already-read body of undici does.
      it.each(["arrayBuffer", "blob", "formData", "json", "text"] as const)(
        "ends without an error after %s() consumed it",
        async method => {
          await using server = Bun.serve({
            port: 0,
            fetch(req) {
              if (new URL(req.url).pathname === "/formData") {
                return new Response("a=1", { headers: { "content-type": "application/x-www-form-urlencoded" } });
              }
              return Response.json({ a: 1 });
            },
          });
          const url = new URL(method, server.url).href;

          for (const [action, expected] of bodyActions) {
            const { body } = await request(url);
            await body[method]();
            expect(await eventsUntilClose(body, () => body[action]())).toEqual([...expected]);
          }
          {
            const { body } = await request(url);
            await body[method]();
            expect(await Array.fromAsync(body)).toEqual([]);
          }
        },
      );

      it.each(bodyActions)("%s() leaves a body method that is still reading alone", async (action, expected) => {
        const secondChunk = Promise.withResolvers<void>();
        await using server = serveTwoChunks(secondChunk.promise);

        const { body } = await request(server.url.href);
        const text = body.text();
        const events = await eventsUntilClose(body, () => body[action]());
        secondChunk.resolve();
        expect({ events, text: await text }).toEqual({ events: [...expected], text: "first second" });
      });

      // A body method that rejects still took the stream.
      it.each(bodyActions)("%s() after an aborted text() does not emit an error", async (action, expected) => {
        const secondChunk = Promise.withResolvers<void>();
        await using server = serveTwoChunks(secondChunk.promise);
        const controller = new AbortController();

        const { body } = await request(server.url.href, { signal: controller.signal });
        const text = body.text().then(
          () => "resolved",
          error => error.name,
        );
        controller.abort();
        const outcome = await text;
        const events = await eventsUntilClose(body, () => body[action]());
        secondChunk.resolve();
        expect({ outcome, events }).toEqual({ outcome: "AbortError", events: [...expected] });
      });

      it.each(bodyActions)(
        "%s() after formData() rejected the content type does not emit an error",
        async (action, expected) => {
          await using server = Bun.serve({ port: 0, fetch: () => Response.json({ a: 1 }) });

          const { body } = await request(server.url.href);
          const outcome = await body.formData().then(
            () => "resolved",
            error => error.name,
          );
          const events = await eventsUntilClose(body, () => body[action]());
          expect({ outcome, events }).toEqual({ outcome: "TypeError", events: [...expected] });
        },
      );

      // The lock that the node stream takes itself must not end it.
      it("delivers every chunk of a streamed response", async () => {
        const secondChunk = Promise.withResolvers<void>();
        await using server = serveTwoChunks(secondChunk.promise);

        const { body } = await request(server.url.href);
        const chunks: string[] = [];
        for await (const chunk of body) {
          chunks.push(chunk.toString());
          secondChunk.resolve();
        }
        expect(chunks.join("")).toBe("first second");
      });
    });

    describe("body.dump()", () => {
      it("drains the body and resolves null", async () => {
        const { body } = await request(`${hostUrl}/get`);
        expect(await body.dump()).toBeNull();
        expect(body.bodyUsed).toBe(true);
        expect(body.destroyed).toBe(true);
        expect(await body.dump()).toBeNull();
        expect(await body.text().catch(e => e.message)).toBe("unusable");
      });

      it.each([
        ["a Content-Length", () => new Response(Buffer.alloc(1024 * 1024, "x"))],
        [
          "no Content-Length",
          () =>
            new Response(
              new ReadableStream({
                pull(controller) {
                  controller.enqueue(Buffer.alloc(4096, "x"));
                },
              }),
            ),
        ],
      ])("destroys a body over the limit that has %s and resolves null", async (_, fetch) => {
        await using server = Bun.serve({ port: 0, fetch });
        const { body } = await request(server.url.href);
        expect(await body.dump({ limit: 1024 })).toBeNull();
        expect(body.destroyed).toBe(true);
      });

      it("rejects with the signal's reason", async () => {
        const reason = new Error("stop");
        const aborted = await request(`${hostUrl}/get`);
        expect(await aborted.body.dump({ signal: AbortSignal.abort(reason) } as never).catch(e => e)).toBe(reason);
        aborted.body.destroy();

        await using server = Bun.serve({
          port: 0,
          fetch: () => new Response(new ReadableStream({ start: controller => controller.enqueue(Buffer.from("x")) })),
        });
        const controller = new AbortController();
        const { body } = await request(server.url.href);
        const dumped = body.dump({ signal: controller.signal } as never);
        controller.abort(reason);
        expect(await dumped.catch(e => e)).toBe(reason);
      });

      it("rejects a signal that isn't an AbortSignal", async () => {
        const { body } = await request(`${hostUrl}/get`);
        expect(await body.dump({ signal: 42 } as never).catch(e => e)).toMatchObject({
          code: "UND_ERR_INVALID_ARG",
          message: "signal must be an AbortSignal",
        });
        body.destroy();
      });
    });

    it("body.bytes() resolves with a Uint8Array", async () => {
      await using server = Bun.serve({ port: 0, fetch: () => new Response("hello bytes") });
      const { body } = await request(server.url.href);
      // @ts-ignore undici 5's types don't declare bytes()
      const bytes = await body.bytes();
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(new TextDecoder().decode(bytes)).toBe("hello bytes");
      expect(body.bodyUsed).toBe(true);
    });

    it("should make a POST request when provided a body and POST method", async () => {
      const { body } = await request(`${hostUrl}/post`, {
        method: "POST",
        body: "Hello world",
      });
      expect(body).toBeDefined();
      const json = (await body.json()) as { data: string };
      expect(json.data).toBe("Hello world");
    });

    it("should stream a node:stream Readable body", async () => {
      const firstChunkReceived = Promise.withResolvers<void>();
      await using server = Bun.serve({
        port: 0,
        async fetch(req) {
          const received: number[] = [];
          for await (const chunk of req.body!) {
            received.push(...chunk);
            firstChunkReceived.resolve();
          }
          return Response.json({
            received,
            transferEncoding: req.headers.get("transfer-encoding"),
            contentLength: req.headers.get("content-length"),
          });
        },
      });

      // The second chunk exists only after the server has the first one, so
      // the body has to go out while the Readable is still open.
      async function* chunks() {
        yield Buffer.from([0x00, 0xff, 0xfe]); // not valid UTF-8
        await firstChunkReceived.promise;
        yield "h\u00e9llo"; // string chunks go out as UTF-8
      }

      const { statusCode, body } = await request(server.url.href, {
        method: "POST",
        body: Readable.from(chunks()),
      });
      expect(await body.json()).toEqual({
        received: [0x00, 0xff, 0xfe, ...Buffer.from("h\u00e9llo")],
        transferEncoding: "chunked",
        contentLength: null,
      });
      expect(statusCode).toBe(200);
    });

    it("should accept a URL class object", async () => {
      const { body } = await request(new URL(`${hostUrl}/get`));
      expect(body).toBeDefined();
      const json = (await body.json()) as { url: string };
      expect(json.url).toBe(`${hostUrl}/get`);
    });

    // it("should accept an undici UrlObject", async () => {
    //   // @ts-ignore
    //   const { body } = await request({ protocol: "https:", hostname: host, path: "/get" });
    //   expect(body).toBeDefined();
    //   const json = (await body.json()) as { url: string };
    //   expect(json.url).toBe(`${hostUrl}/get`);
    // });

    it("sends a PUT if there is a body and no method", async () => {
      using server = Bun.serve({ port: 0, fetch: async req => new Response(`${req.method} ${await req.text()}`) });
      const sent = async (options: object) => (await request(server.url.href, options)).body.text();
      expect([await sent({ body: "a" }), await sent({})]).toEqual(["PUT a", "GET "]);
    });

    it("should prevent body from being attached to GET or HEAD requests", async () => {
      try {
        await request(`${hostUrl}/get`, {
          method: "GET",
          body: "Hello world",
        });
        throw new Error("Should have errored");
      } catch (e) {
        expect((e as Error).message).toBe("Body not allowed for GET or HEAD requests");
      }

      try {
        await request(`${hostUrl}/head`, {
          method: "HEAD",
          body: "Hello world",
        });
        throw new Error("Should have errored");
      } catch (e) {
        expect((e as Error).message).toBe("Body not allowed for GET or HEAD requests");
      }
    });

    // undici's fetch() gives these responses a null body, as the Fetch spec
    // says. undici's request() hands out a body object for every response,
    // and this one is empty.
    it.each([
      ["a 204", "/status/204", 204, {}],
      ["the response to a HEAD request", "/head", 200, { method: "HEAD" as const }],
    ])("%s has no body", async (_, path, expectedStatus, init) => {
      const response = await undiciFetch(`${hostUrl}${path}`, init);
      expect({ status: response.status, body: response.body }).toEqual({ status: expectedStatus, body: null });

      const { statusCode, body } = await request(`${hostUrl}${path}`, init);
      expect(statusCode).toBe(expectedStatus);
      expect(body.bodyUsed).toBe(false);
      expect(await body.text()).toBe("");
      expect(body.bodyUsed).toBe(true);

      const chunks: Uint8Array[] = [];
      for await (const chunk of (await request(`${hostUrl}${path}`, init)).body) chunks.push(chunk);
      expect(chunks).toEqual([]);
    });

    it.each([
      [true, "method must be a string"],
      [123, "method must be a string"],
      [["POST"], "method must be a string"],
      ["GET POST", "invalid request method"],
      [" GET", "invalid request method"],
      ["GET\r\n", "invalid request method"],
      ["CONNECT", "invalid method"],
    ])("rejects the method %p like undici", async (method, message) => {
      const error = await request(`${hostUrl}/get`, { method: method as never }).catch(e => e);
      expect(error).toBeInstanceOf(undiciErrors.InvalidArgumentError);
      expect({ code: error.code, message: error.message }).toEqual({ code: "UND_ERR_INVALID_ARG", message });
    });

    it.each([undefined, null, ""])("sends GET for the method %p", async method => {
      const { body } = await request(`${hostUrl}/get`, { method: method as never });
      expect(await body.json()).toMatchObject({ method: "GET" });
    });

    it("should allow a query string to be passed", async () => {
      const { body } = await request(`${hostUrl}/get?foo=bar`);
      expect(body).toBeDefined();
      const json = (await body.json()) as { args: { foo: string } };
      expect(json.args.foo).toBe("bar");

      const { body: body2 } = await request(`${hostUrl}/get`, {
        query: { foo: "bar" },
      });
      expect(body2).toBeDefined();
      const json2 = (await body2.json()) as { args: { foo: string } };
      expect(json2.args.foo).toBe("bar");
    });

    it("should take a URL of another implementation", async () => {
      const { href, protocol } = new URL(`${hostUrl}/get`);
      const { body } = await request({ href, protocol } as URL, { query: { foo: "bar" } });
      expect(await body.json()).toMatchObject({ url: `${hostUrl}/get?foo=bar`, args: { foo: "bar" } });
    });

    it("should throw on HTTP 4xx or 5xx error when throwOnError is true", async () => {
      try {
        await request(`${hostUrl}/status/404`, { throwOnError: true });
        throw new Error("Should have errored");
      } catch (e) {
        expect((e as Error).message).toBe("Request failed with status code 404");
      }

      try {
        await request(`${hostUrl}/status/500`, { throwOnError: true });
        throw new Error("Should have errored");
      } catch (e) {
        expect((e as Error).message).toBe("Request failed with status code 500");
      }
    });

    it("should allow us to abort the request with a signal", async () => {
      const controller = new AbortController();
      try {
        setTimeout(() => controller.abort(), 500);
        const req = await request(`${hostUrl}/delay/5`, {
          signal: controller.signal,
        });
        await req.body.json();
        throw new Error("Should have errored");
      } catch (e) {
        expect((e as Error).message).toBe("The operation was aborted.");
      }
    });

    it("should properly append headers to the request", async () => {
      const { body } = await request(`${hostUrl}/headers`, {
        headers: {
          "x-foo": "bar",
        },
      });
      expect(body).toBeDefined();
      const json = (await body.json()) as { headers: { "x-foo": string } };
      expect(json.headers["x-foo"]).toBe("bar");
    });

    // it("should allow the use of FormData", async () => {
    //   const form = new FormData();
    //   form.append("foo", "bar");
    //   const { body } = await request(`${hostUrl}/post`, {
    //     method: "POST",
    //     body: form,
    //   });

    //   expect(body).toBeDefined();
    //   const json = (await body.json()) as { form: { foo: string } };
    //   expect(json.form.foo).toBe("bar");
    // });
  });
});

describe("undici.errors", () => {
  // undici 5's types lack some of the classes and constructor arguments.
  const errors: Record<string, any> = undiciErrors;

  it.each([
    ["AbortError", "AbortError", "UND_ERR_ABORT", "The operation was aborted"],
    [
      "BalancedPoolMissingUpstreamError",
      "MissingUpstreamError",
      "UND_ERR_BPL_MISSING_UPSTREAM",
      "No upstream has been added to the BalancedPool",
    ],
    ["BodyTimeoutError", "BodyTimeoutError", "UND_ERR_BODY_TIMEOUT", "Body Timeout Error"],
    ["ClientClosedError", "ClientClosedError", "UND_ERR_CLOSED", "The client is closed"],
    ["ClientDestroyedError", "ClientDestroyedError", "UND_ERR_DESTROYED", "The client is destroyed"],
    ["ConnectTimeoutError", "ConnectTimeoutError", "UND_ERR_CONNECT_TIMEOUT", "Connect Timeout Error"],
    ["HeadersOverflowError", "HeadersOverflowError", "UND_ERR_HEADERS_OVERFLOW", "Headers Overflow Error"],
    ["HeadersTimeoutError", "HeadersTimeoutError", "UND_ERR_HEADERS_TIMEOUT", "Headers Timeout Error"],
    ["InformationalError", "InformationalError", "UND_ERR_INFO", "Request information"],
    ["InvalidArgumentError", "InvalidArgumentError", "UND_ERR_INVALID_ARG", "Invalid Argument Error"],
    [
      "InvalidReturnValueError",
      "InvalidReturnValueError",
      "UND_ERR_INVALID_RETURN_VALUE",
      "Invalid Return Value Error",
    ],
    ["NotSupportedError", "NotSupportedError", "UND_ERR_NOT_SUPPORTED", "Not supported error"],
    ["RequestAbortedError", "AbortError", "UND_ERR_ABORTED", "Request aborted"],
    [
      "RequestContentLengthMismatchError",
      "RequestContentLengthMismatchError",
      "UND_ERR_REQ_CONTENT_LENGTH_MISMATCH",
      "Request body length does not match content-length header",
    ],
    ["RequestRetryError", "RequestRetryError", "UND_ERR_REQ_RETRY", "Request retry error"],
    [
      "ResponseContentLengthMismatchError",
      "ResponseContentLengthMismatchError",
      "UND_ERR_RES_CONTENT_LENGTH_MISMATCH",
      "Response body length does not match content-length header",
    ],
    [
      "ResponseExceededMaxSizeError",
      "ResponseExceededMaxSizeError",
      "UND_ERR_RES_EXCEEDED_MAX_SIZE",
      "Response content exceeded max size",
    ],
    [
      "ResponseStatusCodeError",
      "ResponseStatusCodeError",
      "UND_ERR_RESPONSE_STATUS_CODE",
      "Response Status Code Error",
    ],
    ["SocketError", "SocketError", "UND_ERR_SOCKET", "Socket error"],
  ])("%s has undici's name, code and default message", (className, name, code, defaultMessage) => {
    const ErrorClass = errors[className];
    expect(ErrorClass.name).toBe(className);
    const error = new ErrorClass();
    expect(error).toBeInstanceOf(errors.UndiciError);
    expect({ name: error.name, code: error.code, message: error.message }).toEqual({
      name,
      code,
      message: defaultMessage,
    });
    expect(new ErrorClass("custom")).toMatchObject({ name, code, message: "custom" });
  });

  it("keeps the extra constructor arguments", () => {
    expect(new errors.RequestAbortedError()).toBeInstanceOf(errors.AbortError);
    expect(new errors.UndiciError("custom")).toMatchObject({ name: "UndiciError", code: "UND_ERR", message: "custom" });
    expect(new errors.HTTPParserError("bad", "INVALID_CONSTANT", Buffer.from("x"))).toMatchObject({
      name: "HTTPParserError",
      code: "HPE_INVALID_CONSTANT",
      data: "x",
    });
    expect(new errors.SocketError("other side closed", { remotePort: 80 }).socket).toEqual({ remotePort: 80 });
    expect(new errors.ResponseStatusCodeError("bad", 500, { a: "b" }, "body")).toMatchObject({
      status: 500,
      statusCode: 500,
      headers: { a: "b" },
      body: "body",
    });
    expect(new errors.RequestRetryError("retry", 503, { headers: { a: "b" }, data: { count: 1 } })).toMatchObject({
      statusCode: 503,
      headers: { a: "b" },
      data: { count: 1 },
    });
    const cause = new Error("tls");
    expect(new errors.SecureProxyConnectionError(cause)).toMatchObject({
      name: "SecureProxyConnectionError",
      code: "UND_ERR_PRX_TLS",
      message: "Secure Proxy Connection failed",
      cause,
    });
  });
});

describe("undici.request maxRedirections", () => {
  it("does not follow more redirects than maxRedirections allows", async () => {
    const hits: string[] = [];
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const { pathname } = new URL(req.url);
        hits.push(pathname);
        if (pathname.startsWith("/redirect/")) {
          const hop = Number(pathname.slice("/redirect/".length));
          if (hop >= 5) {
            return Response.json({ done: true, hop });
          }
          return new Response(null, {
            status: 302,
            headers: { location: `/redirect/${hop + 1}` },
          });
        }
        return new Response("not found", { status: 404 });
      },
    });

    try {
      const origin = `http://localhost:${server.port}`;

      // The caller's cap must be enforced: with maxRedirections: 1 only one
      // redirect may be followed, so the client stops at /redirect/1 instead
      // of chasing the chain to the end.
      hits.length = 0;
      await expect(request(`${origin}/redirect/0`, { maxRedirections: 1 })).rejects.toThrow(
        "redirected too many times",
      );
      expect(hits).toEqual(["/redirect/0", "/redirect/1"]);

      // A cap large enough for the whole chain still reaches the final response.
      hits.length = 0;
      const followed = await request(`${origin}/redirect/0`, { maxRedirections: 10 });
      expect(hits).toEqual(["/redirect/0", "/redirect/1", "/redirect/2", "/redirect/3", "/redirect/4", "/redirect/5"]);
      expect(followed.statusCode).toBe(200);
      expect(((await followed.body!.json()) as { done: boolean; hop: number }).hop).toBe(5);

      // Invalid caps are rejected up front instead of being silently ignored.
      await expect(request(`${origin}/redirect/0`, { maxRedirections: -1 })).rejects.toThrow(
        "maxRedirections must be a positive number",
      );
    } finally {
      server.stop(true);
    }
  });
});

describe.concurrent("WebSocket ping", () => {
  function serve(websocket: Partial<Bun.WebSocketHandler<undefined>> = {}) {
    return Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req, server) {
        if (server.upgrade(req)) return;
        return new Response(null, { status: 400 });
      },
      websocket: { message() {}, ...websocket },
    });
  }

  function once(ws: EventTarget, type: "open" | "close") {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    ws.addEventListener(type, () => resolve());
    ws.addEventListener("error", (e: any) => reject(e.error ?? new Error(e.message)));
    return promise;
  }

  // Resolves with the first message published for `ws`. Channels are process-wide and these tests
  // run concurrently, so filter by socket.
  async function firstPublished(name: "ping" | "pong", ws: EventTarget) {
    const { promise, resolve, reject } = Promise.withResolvers<{ payload: Buffer; websocket: unknown }>();
    const onMessage = (message: any) => {
      if (message.websocket === ws) resolve(message);
    };
    ws.addEventListener("error", (e: any) => reject(e.error ?? new Error(e.message)));
    ws.addEventListener("close", (e: any) => reject(new Error(`closed with ${e.code} before a ${name} was published`)));
    diagnosticsChannel.subscribe(`undici:websocket:${name}`, onMessage);
    try {
      return await promise;
    } finally {
      diagnosticsChannel.unsubscribe(`undici:websocket:${name}`, onMessage);
    }
  }

  it("ping() sends a Ping frame and publishes the Pong on undici:websocket:pong", async () => {
    const received = Promise.withResolvers<Buffer>();
    await using server = serve({
      ping(ws, data) {
        received.resolve(data);
        ws.close(1000);
      },
    });
    const ws = new UndiciWebSocket(`ws://127.0.0.1:${server.port}`);
    expect(ws).toBeInstanceOf(WebSocket);
    const pong = firstPublished("pong", ws);
    await once(ws, "open");

    ping(ws, Buffer.from("hello slack"));

    expect((await received.promise).toString()).toBe("hello slack");
    const { payload, websocket } = await pong;
    expect(payload).toBeInstanceOf(Buffer);
    expect(payload.toString()).toBe("hello slack");
    expect(websocket).toBe(ws);
  });

  it("ping() without a body sends an empty Ping frame", async () => {
    const received = Promise.withResolvers<Buffer>();
    await using server = serve({
      ping(ws, data) {
        received.resolve(data);
        ws.close(1000);
      },
    });
    const ws = new UndiciWebSocket(`ws://127.0.0.1:${server.port}`);
    const pong = firstPublished("pong", ws);
    await once(ws, "open");

    ping(ws);

    expect((await received.promise).toString()).toBe("");
    expect((await pong).payload).toEqual(Buffer.alloc(0));
  });

  it("ping() accepts a global WebSocket", async () => {
    const received = Promise.withResolvers<Buffer>();
    await using server = serve({
      ping(ws, data) {
        received.resolve(data);
        ws.close(1000);
      },
    });
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}`);
    await once(ws, "open");

    ping(ws, Buffer.from("global"));

    expect((await received.promise).toString()).toBe("global");
  });

  it.each(["nodebuffer", "arraybuffer", "blob"])(
    "publishes a Ping from the server as a Buffer when binaryType is %s",
    async binaryType => {
      await using server = serve({
        open(ws) {
          ws.ping("from server");
          ws.close(1000);
        },
      });
      const ws = new UndiciWebSocket(`ws://127.0.0.1:${server.port}`);
      ws.binaryType = binaryType as any;
      expect(ws.binaryType).toBe(binaryType as any);

      const { payload, websocket } = await firstPublished("ping", ws);
      expect(payload).toBeInstanceOf(Buffer);
      expect(payload.toString()).toBe("from server");
      expect(websocket).toBe(ws);
    },
  );

  it("ping() is a no-op unless the socket is OPEN", async () => {
    const pings: string[] = [];
    const serverClosed = Promise.withResolvers<void>();
    await using server = serve({
      ping(_ws, data) {
        pings.push(data.toString());
      },
      close() {
        serverClosed.resolve();
      },
    });
    const ws = new UndiciWebSocket(`ws://127.0.0.1:${server.port}`);

    expect(ws.readyState).toBe(UndiciWebSocket.CONNECTING);
    ping(ws, Buffer.from("connecting"));
    await once(ws, "open");
    ping(ws, Buffer.from("open"));
    const closed = once(ws, "close");
    ws.close();
    expect(ws.readyState).toBe(UndiciWebSocket.CLOSING);
    ping(ws, Buffer.from("closing"));
    await closed;
    expect(ws.readyState).toBe(UndiciWebSocket.CLOSED);
    ping(ws, Buffer.from("closed"));

    await serverClosed.promise;
    expect(pings).toEqual(["open"]);
  });

  it("ping() validates its arguments like undici", async () => {
    await using server = serve();
    const ws = new UndiciWebSocket(`ws://127.0.0.1:${server.port}`);
    try {
      expect(() => ping(undefined)).toThrow(TypeError);
      expect(() => ping(null)).toThrow(TypeError);
      expect(() => ping({})).toThrow(TypeError);
      expect(() => ping(ws, "not a buffer")).toThrow(new TypeError("Expected buffer payload"));
      expect(() => ping(ws, null)).toThrow(new TypeError("Expected buffer payload"));
      expect(() => ping(ws, new Uint8Array(4))).toThrow(new TypeError("Expected buffer payload"));
      expect(() => ping({}, "not a buffer")).toThrow(new TypeError("Expected buffer payload"));
      expect(() => ping(ws, Buffer.alloc(126))).toThrow(
        new TypeError("A PING frame cannot have a body larger than 125 bytes."),
      );
      expect(() => ping(ws, Buffer.alloc(125))).not.toThrow();
    } finally {
      ws.close();
    }
  });
});

// `undici` names the package where the importer resolves a copy of it, as in Node.js, and Bun's builtin module where it
// resolves none. https://github.com/oven-sh/bun/issues/50390
describe("the name undici", () => {
  async function run(cwd: string, args: string[], env: Record<string, string> = {}) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      cwd,
      env: { ...bunEnv, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.trim().split(/\r?\n/), stderr, exitCode };
  }

  const packageThatSays = (marker: string) => ({
    "package.json": JSON.stringify({ name: "undici", version: "99.0.0", main: "index.js" }),
    "index.js": `module.exports = { marker: ${JSON.stringify(marker)} };`,
  });

  describe("with a copy installed", () => {
    // miniflare reaches workerd this way.
    it("fetch() sends the request through the dispatcher that it is given", async () => {
      const serve = (name: string) =>
        Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          fetch: request => new Response(`${name} server, ${new URL(request.url).pathname}`),
        });
      await using written = serve("written");
      await using other = serve("other");
      const agent = new installed.Agent();
      let calls = 0;
      class ToTheOtherServer extends installed.Dispatcher {
        dispatch(options: any, handler: any) {
          calls++;
          if (String(options.origin) === written.url.origin) options.origin = other.url.origin;
          return agent.dispatch(options, handler);
        }
      }
      try {
        const response = await installed.fetch(written.url.origin + "/hello", { dispatcher: new ToTheOtherServer() });
        expect({ status: response.status, body: await response.text(), calls }).toEqual({
          status: 200,
          body: "other server, /hello",
          calls: 1,
        });
      } finally {
        await agent.close();
      }
    });

    it("import, import() and require() load the same module", async () => {
      const byImport = await import("undici");
      expect(byImport.Agent).toBe(installed.Agent);
      expect(require("undici").Agent).toBe(installed.Agent);
      expect(createRequire(import.meta.url)("undici").Agent).toBe(installed.Agent);
      expect(typeof installed.Agent.prototype.dispatch).toBe("function");
    });

    it("resolves to the file of the package", () => {
      const file = require.resolve("undici");
      expect(file).toEndWith(join("node_modules", "undici", "index.js"));
      expect({
        importMeta: import.meta.resolve("undici"),
        resolveSync: Bun.resolveSync("undici", import.meta.dir),
        paths: require.resolve("undici", { paths: [import.meta.dir] }),
        created: createRequire(import.meta.url).resolve("undici"),
      }).toEqual({
        importMeta: pathToFileURL(file).href,
        resolveSync: file,
        paths: file,
        created: file,
      });
    });

    it("is not the name of a builtin module", () => {
      expect({
        isBuiltin: isBuiltin("undici"),
        listed: builtinModules.includes("undici"),
        getBuiltinModule: process.getBuiltinModule("undici"),
        lookupPaths: Array.isArray(require.resolve.paths("undici")),
      }).toEqual({ isBuiltin: false, listed: false, getBuiltinModule: undefined, lookupPaths: true });
    });

    it("next/dist/compiled/undici is Bun's builtin module", async () => {
      const builtin = require("next/dist/compiled/undici");
      expect(require.resolve("next/dist/compiled/undici")).toBe("internal:undici");
      expect(builtin.Response).toBe(Response);
      expect(builtin.Agent).not.toBe(installed.Agent);
      expect((await import("next/dist/compiled/undici")).Agent).toBe(builtin.Agent);
    });

    it.concurrent("each importer loads the copy that it resolves", async () => {
      using dir = tempDir("undici-per-importer", {
        "node_modules/undici": packageThatSays("of the project"),
        "node_modules/nests/node_modules/undici": packageThatSays("of nests"),
        "node_modules/nests/index.js": `module.exports = require("undici").marker;`,
        "node_modules/shares/index.js": `module.exports = require("undici").marker;`,
        "main.mjs": `
          import { marker } from "undici";
          import nests from "nests";
          import shares from "shares";
          console.log([marker, nests, shares, (await import("undici")).marker].join());
        `,
      });
      expect(await run(String(dir), ["main.mjs"])).toEqual({
        stdout: ["of the project,of nests,of the project,of the project"],
        stderr: "",
        exitCode: 0,
      });
    });

    it.concurrent('"imports" of package.json that names it loads the package', async () => {
      using dir = tempDir("undici-imports-installed", {
        "package.json": JSON.stringify({ name: "app", imports: { "#http": "undici" } }),
        "node_modules/undici": packageThatSays("installed"),
        "main.mjs": `
          import http from "#http";
          console.log(http.marker, require("#http") === http);
        `,
      });
      expect(await run(String(dir), ["main.mjs"])).toEqual({ stdout: ["installed true"], stderr: "", exitCode: 0 });
    });

    it.concurrent("an onResolve plugin is asked for it", async () => {
      using dir = tempDir("undici-plugin", {
        "node_modules/undici": packageThatSays("installed"),
        "other.js": `module.exports = { marker: "of the plugin" };`,
        "main.mjs": `
          Bun.plugin({
            name: "replaces undici",
            setup(build) {
              build.onResolve({ filter: /^undici$/ }, () => ({ path: import.meta.dir + "/other.js" }));
            },
          });
          console.log((await import("undici")).marker, require("undici").marker);
        `,
      });
      expect(await run(String(dir), ["main.mjs"])).toEqual({
        stdout: ["of the plugin of the plugin"],
        stderr: "",
        exitCode: 0,
      });
    });

    it.concurrent("BUN_FEATURE_FLAG_DISABLE_INSTALLED_UNDICI=1 loads Bun's builtin module", async () => {
      using dir = tempDir("undici-flag", {
        "node_modules/undici": packageThatSays("installed"),
        "main.mjs": `
          import * as undici from "undici";
          const builtin = require("next/dist/compiled/undici");
          console.log(undici.Agent === builtin.Agent, require("undici") === builtin, require.resolve("undici"));
        `,
      });
      expect(await run(String(dir), ["main.mjs"], { BUN_FEATURE_FLAG_DISABLE_INSTALLED_UNDICI: "1" })).toEqual({
        stdout: ["true true internal:undici"],
        stderr: "",
        exitCode: 0,
      });
    });
  });

  describe("with no copy installed", () => {
    it.concurrent("is Bun's builtin module", async () => {
      using dir = tempDir("undici-builtin", {
        "main.cjs": `
          const undici = require("undici");
          const key = require.resolve("undici");
          console.log(key, undici === require("next/dist/compiled/undici"), require(key) === undici, undici.Response === Response);
        `,
        "main.mjs": `
          import undici, { request } from "undici";
          const byImport = await import("undici");
          console.log(import.meta.resolve("undici"), Bun.resolveSync("undici", import.meta.dir), byImport.request === request, require("undici") === undici);
        `,
      });
      expect(await run(String(dir), ["main.cjs"])).toEqual({
        stdout: ["internal:undici true true true"],
        stderr: "",
        exitCode: 0,
      });
      expect(await run(String(dir), ["main.mjs"])).toEqual({
        stdout: ["internal:undici internal:undici true true"],
        stderr: "",
        exitCode: 0,
      });
    });

    it.concurrent("the importer that resolves a copy loads it, and the others load the builtin", async () => {
      using dir = tempDir("undici-nested-alone", {
        "node_modules/nests/node_modules/undici": packageThatSays("of nests"),
        "node_modules/nests/index.js": `module.exports = require("undici").marker;`,
        "main.cjs": `console.log(require.resolve("undici"), require("nests"));`,
      });
      expect(await run(String(dir), ["main.cjs"])).toEqual({
        stdout: ["internal:undici of nests"],
        stderr: "",
        exitCode: 0,
      });
    });

    it.concurrent('"imports" of package.json that names it loads the builtin', async () => {
      using dir = tempDir("undici-imports-builtin", {
        "package.json": JSON.stringify({ name: "app", imports: { "#http": "undici" } }),
        "main.mjs": `
          import http from "#http";
          console.log(import.meta.resolve("#http"), http === require("next/dist/compiled/undici"));
        `,
      });
      expect(await run(String(dir), ["main.mjs"])).toEqual({
        stdout: ["internal:undici true"],
        stderr: "",
        exitCode: 0,
      });
    });

    // A folder with no node_modules above it: there `bun run` installs what a program imports and the project does not have.
    for (const install of ["--install=auto", "--install=fallback", "--install=force"]) {
      it.concurrent(`${install} downloads nothing for it`, async () => {
        const requests: string[] = [];
        await using registry = Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          fetch(request) {
            requests.push(new URL(request.url).pathname);
            return new Response("not found", { status: 404 });
          },
        });
        using dir = autoInstallTempDir("undici-no-install", {
          "bunfig.toml": `[install]\nregistry = "http://127.0.0.1:${registry.port}/"\n`,
          "main.cjs": `
            console.log(require.resolve("undici"), typeof require("undici").request);
            try {
              require("a-package-that-is-not-there");
            } catch (error) {
              console.log(error.code);
            }
          `,
        });
        const cache = { BUN_INSTALL_CACHE_DIR: join(String(dir), ".bun-cache") };
        const { stdout, exitCode } = await run(String(dir), [install, "main.cjs"], cache);
        expect({ stdout, exitCode }).toEqual({ stdout: ["internal:undici function", "MODULE_NOT_FOUND"], exitCode: 0 });
        // The registry is asked for the other package, so it would have been asked for this one.
        expect([...new Set(requests)]).toEqual(["/a-package-that-is-not-there"]);
      });
    }

    // `bun undici` names a script or a file, and never a module.
    for (const args of [["undici"], ["run", "undici"]]) {
      it.concurrent(`\`bun ${args.join(" ")}\` does not run the builtin`, async () => {
        using dir = tempDir("undici-entry", { "package.json": JSON.stringify({ name: "app" }) });
        const missing = await run(String(dir), args);
        expect(missing.stderr).toContain('Script not found "undici"');
        expect(missing.exitCode).toBe(1);

        await Bun.write(join(String(dir), "undici.js"), `console.log("the file");`);
        expect(await run(String(dir), args)).toEqual({ stdout: ["the file"], stderr: "", exitCode: 0 });
      });
    }
  });
});
