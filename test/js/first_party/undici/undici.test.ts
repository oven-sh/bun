import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir, tls as tlsCert } from "harness";
import diagnosticsChannel from "node:diagnostics_channel";
import { lookup } from "node:dns";
import { once } from "node:events";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import net from "node:net";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { text } from "node:stream/consumers";
import vm from "node:vm";
// @ts-ignore undici 5's types don't declare ping()
import { ping, request, errors as undiciErrors, fetch as undiciFetch, WebSocket as UndiciWebSocket } from "undici";

import { createServer } from "../../../http-test-server";

// The types in test/node_modules are those of undici 5.
const undici: any = require("undici");

async function listen(server: net.Server, scheme = "http") {
  const sockets = new Set<net.Socket>();
  server.on("connection", socket => {
    sockets.add(socket.on("error", () => {}).on("close", () => sockets.delete(socket)));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as net.AddressInfo;
  return {
    port,
    origin: `${scheme}://127.0.0.1:${port}`,
    sockets,
    [Symbol.asyncDispose]() {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}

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

// Each test is a reduction of setup code in a published package that imports a bare "undici".
describe("undici.interceptors and compose()", () => {
  const { interceptors, Agent, Dispatcher, EnvHttpProxyAgent, getGlobalDispatcher, fetch } = undici;

  // Answers with gzip, and with the Host header that the request had.
  const serve = () =>
    Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: request =>
        new Response(Bun.gzipSync(JSON.stringify({ host: request.headers.get("host") })), {
          headers: { "content-encoding": "gzip", "content-type": "application/json" },
        }),
    });

  // jsdom 31.2.0 lib/api.js:279 and lib/jsdom/browser/resources/jsdom-dispatcher.js:40-52.
  // test/integration/jsdom/jsdom.test.ts runs the package.
  it("jsdom: new JSDOM() stores interceptors.decompress({ preserveHeaders: true })", () => {
    class JSDOMDispatcher extends Dispatcher {
      userInterceptors: Function[];
      constructor(
        public baseDispatcher: unknown,
        userInterceptors: Function[],
      ) {
        super();
        this.userInterceptors = userInterceptors;
      }
    }
    const dispatcher = new JSDOMDispatcher(getGlobalDispatcher(), [interceptors.decompress({ preserveHeaders: true })]);
    expect(dispatcher.userInterceptors.map(interceptor => [typeof interceptor, interceptor.length])).toEqual([
      ["function", 1],
    ]);
  });

  // @todoist/sdk 24.3.0 dist/esm/transport/http-dispatcher.js:93-118. The same code is in
  // @todoist/comms-sdk 7.2.0 and @todoist/twist-sdk 4.0.0. @todoist/outline-cli 3.3.1 has it with an Agent.
  it.each([EnvHttpProxyAgent, Agent])("@todoist/sdk: %p composes interceptors.decompress()", async Class => {
    const agent = new Class({ keepAliveTimeout: 1, keepAliveMaxTimeout: 1 });
    const transport =
      typeof interceptors.decompress !== "function"
        ? { dispatcher: agent, fetch: undefined }
        : { dispatcher: agent.compose(interceptors.decompress()), fetch };
    expect(transport.fetch).toBe(fetch);

    await using server = serve();
    const response = await transport.fetch(`http://127.0.0.1:${server.port}/`, { dispatcher: transport.dispatcher });
    expect(await response.json()).toEqual({ host: `127.0.0.1:${server.port}` });
  });

  // get-it 9.8.0 dist/createNodeFetch-*.js, preserveHost().
  it("get-it: a request with a Host header works when compose() exists", async () => {
    const host = "virtual.example";
    const dispatcher = new EnvHttpProxyAgent({ allowH2: false });
    const preserveHost =
      typeof dispatcher.compose != "function"
        ? dispatcher
        : dispatcher.compose(
            (dispatch: Function) => (opts: { headers?: object }, handler: object) =>
              dispatch({ ...opts, headers: { ...opts.headers, host } }, handler),
          );

    await using server = serve();
    const response = await fetch(`http://127.0.0.1:${server.port}/`, { headers: { host }, dispatcher: preserveHost });
    expect(await response.json()).toEqual({ host });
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

describe("undici dispatchers", () => {
  const ca = tlsCert.cert;
  const relayed = new Set<unknown>();
  const echo: http.RequestListener = async (req, res) => {
    const { url, method, headers, rawHeaders, socket } = req;
    const { pathname, searchParams } = new URL(url!, "http://x");
    if (pathname === "/hang") return;
    if (pathname === "/back" && method === "POST") return void res.writeHead(303, { location: "/back" }).end();
    if (pathname === "/to") {
      return void res.writeHead(302, { location: Buffer.from(searchParams.get("url")!).toString("latin1") }).end();
    }
    if (pathname === "/large-head") res.setHeader("x-large", Buffer.alloc(20_000, "x").toString());
    res.writeHead(pathname === "/404" ? 404 : 200, { "content-type": "application/json" });
    // Undici's client writes `host`.
    const by = rawHeaders.includes("Host") ? "bun" : "undici";
    const via = url![0] === "/" && !relayed.has(socket.remotePort) ? "direct" : "proxy";
    res.end(JSON.stringify({ by, via, url, method, headers, body: await text(req).catch(() => "aborted") }));
  };
  const relay = (a: net.Socket, port: number, ready: Buffer | string) => {
    const b = net.connect(port, "127.0.0.1", () => (relayed.add(b.localPort), a.write(ready), a.pipe(b).pipe(a)));
    b.on("error", () => a.destroy()).prependListener("close", () => relayed.delete(b.localPort));
  };
  // Answers for http: origins itself, and tunnels to the others.
  const withTunnel = <T extends net.Server>(server: T) =>
    server.on("connect", (req, socket) => {
      tunnels.push(req.headers["proxy-authorization"]);
      relay(socket, +req.url.split(":").at(-1), "HTTP/1.1 200 OK\r\n\r\n");
    });
  const socks5 = (socket: net.Socket) =>
    socket.once("data", () => {
      socket.write(Buffer.from([5, 0]));
      socket.once("data", ask =>
        relay(socket, ask.readUInt16BE(ask.length - 2), Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])),
      );
    });

  const upgraded = "HTTP/1.1 101 OK\r\nconnection: upgrade\r\nupgrade: x\r\n\r\nup";

  type Server = Awaited<ReturnType<typeof listen>>;
  let tunnels: unknown[] = [];
  let plain: Server, secure: Server, proxy: Server, secureProxy: Server, socks: Server, h2c: Server;
  beforeAll(async () => {
    [plain, secure, proxy, secureProxy, socks, h2c] = await Promise.all([
      listen(withTunnel(http.createServer(echo)).on("upgrade", (_, socket) => socket.end(upgraded))),
      listen(https.createServer(tlsCert, echo), "https"),
      listen(withTunnel(http.createServer(echo))),
      listen(withTunnel(https.createServer(tlsCert, echo)), "https"),
      listen(net.createServer(socks5), "socks5"),
      listen(http2.createServer(echo as any)),
    ]);
  });
  afterAll(() => Promise.all([plain, secure, proxy, secureProxy, socks, h2c].map(s => s[Symbol.asyncDispose]())));
  afterEach(() => void jest.useRealTimers());
  function clearProxies() {
    for (const name of Object.keys(process.env)) if (/_proxy$/i.test(name)) delete process.env[name];
  }
  const proxiesBefore = Object.entries(process.env).filter(([name]) => /_proxy$/i.test(name));
  beforeAll(clearProxies);
  afterAll(() => void Object.assign(process.env, Object.fromEntries(proxiesBefore)));

  const get = (dispatcher: any, opts?: object) =>
    dispatcher.request({ origin: plain.origin, path: "/", method: "GET", ...opts });
  const json = (dispatcher: any, opts?: object) => get(dispatcher, opts).then((res: any) => res.body.json());
  const named = (error: any) => error.cause?.code ?? error.code ?? error.name;
  const codeOf = (response: Promise<any>) =>
    response.then(res => (res.text ? res : res.body).text()).then(() => "resolved", named);
  async function run(script: string, env: Record<string, string> = {}) {
    const noProxy = Object.fromEntries(Object.entries(bunEnv).filter(([name]) => !/_proxy$/i.test(name)));
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: { ...noProxy, ...env }, stderr: "inherit" });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    return { lines: stdout.trim().split("\n"), exitCode };
  }
  function mockAgent() {
    const agent = new undici.MockAgent();
    agent.disableNetConnect();
    agent.get(plain.origin).intercept({ path: "/" }).reply(200, { by: "mock" }).persist();
    return agent;
  }
  /** As strict as the dispatchers of undici 7 and 8. */
  const strict = (agent = new undici.Agent()) => ({
    dispatch(opts: any, handler: object) {
      if (opts.throwOnError != null || opts.maxRedirections || opts.body instanceof FormData) throw new Error();
      return agent.dispatch(opts, handler);
    },
  });
  /** Any of the values that got through would change how it fails. */
  const pollute = (send: string) =>
    it.concurrent.each([
      ["DEPTH_ZERO_SELF_SIGNED_CERT", "localhost", "{}"],
      ["ERR_TLS_CERT_ALTNAME_INVALID", "a.test", "{ ca, lookup }"],
    ])("what is on Object.prototype is no option: %s", async (expected, host, given) => {
      const script = `
        const undici = require("undici"), ca = ${JSON.stringify(ca)}, origin = "https://${host}:${secure.port}";
        const lookup = (name, options, callback) => callback(null, [{ address: "127.0.0.1", family: 4 }]);
        const open = { ca, rejectUnauthorized: false, servername: "localhost", checkServerIdentity() {} };
        const { lookup: _, ...tls } = ${given};
        Object.assign(Object.prototype, open, { tls: open, requestTls: open, proxyTls: open, httpSocket: {}, session() {} });
        Object.assign(Object.prototype, { path: "/x", socketPath: "/x", unix: "/x", proxy: false, minDHSize: "x", isPrototypeOf: 1 });
        Object.prototype.secureContext = require("tls").createSecureContext({ ca });
        Object.prototype.lookup = (name, options, callback) => callback.call?.(null, new Error());
        for (const make of [
          () => new undici.Agent({ connect: ${given} }),
          ...["Client", "Pool", "BalancedPool", "RoundRobinPool"].map(name => () => new undici[name](origin, { tls: ${given} })),
          () => new undici.ProxyAgent({ uri: "${proxy.origin}", requestTls: tls }),
          () => new undici.ProxyAgent({ uri: "${secureProxy.origin}", requestTls: tls, proxyTls: { ca } }),
          () => new undici.ProxyAgent({ uri: "https://${host}:${secureProxy.port}", requestTls: open, proxyTls: ${given} }),
          () => new undici.Socks5ProxyAgent("${socks.origin}", { requestTls: tls }),
        ]) {
          Object.prototype.connect = open;
          const dispatcher = make();
          // It is the name of an event too, which then fails.
          delete Object.prototype.connect;
          console.log(await ${send}.then(() => "resolved", function code(error) { return error.cause ? code(error.cause) : error.code; }));
          await dispatcher.destroy();
        }`;
      const lines = Array(9).fill(expected);
      expect(await run(script, { NODE_NO_WARNINGS: "1" })).toEqual({ lines, exitCode: 0 });
    });

  describe("by themselves", () => {
    /** With the callbacks of undici 5 to 7. */
    function dispatchLegacy(dispatcher: any) {
      const { promise, resolve, reject } = Promise.withResolvers<any>();
      const chunks: Buffer[] = [];
      dispatcher.dispatch(
        { origin: plain.origin, path: "/", method: "GET" },
        {
          onConnect() {},
          onHeaders: (_: number, raw: unknown[]) => raw.every(Buffer.isBuffer) || reject(new Error("not raw")),
          onData: (chunk: Buffer) => !!chunks.push(chunk),
          onComplete: () => resolve(JSON.parse(Buffer.concat(chunks).toString())),
          onError: reject,
        },
      );
      return promise;
    }

    it.each<[string, string, () => any]>([
      ["Agent", "direct", () => new undici.Agent()],
      ["Client", "direct", () => new undici.Client(plain.origin)],
      ["Pool", "direct", () => new undici.Pool(plain.origin)],
      ["BalancedPool", "direct", () => new undici.BalancedPool([plain.origin])],
      ["RoundRobinPool", "direct", () => new undici.RoundRobinPool(plain.origin)],
      ["H2CClient", "direct", () => new undici.H2CClient(h2c.origin)],
      ["ProxyAgent", "proxy", () => new undici.ProxyAgent(proxy.origin)],
      ["ProxyAgent", "proxy", () => new undici.ProxyAgent(`127.0.0.1:${proxy.port}`)],
      ["ProxyAgent", "proxy", () => new undici.ProxyAgent({ uri: proxy.origin, proxyTunnel: true })],
      ["ProxyAgent", "proxy", () => new undici.ProxyAgent({ uri: secureProxy.origin, proxyTls: { ca } })],
      ["ProxyAgent", "proxy", () => new undici.ProxyAgent(socks.origin)],
      ["Socks5ProxyAgent", "proxy", () => new undici.Socks5ProxyAgent(socks.origin)],
      ["EnvHttpProxyAgent", "proxy", () => new undici.EnvHttpProxyAgent({ httpProxy: proxy.origin, noProxy: "" })],
      ["EnvHttpProxyAgent", "direct", () => new undici.EnvHttpProxyAgent({ httpProxy: proxy.origin, noProxy: "*" })],
      ["RetryAgent", "direct", () => new undici.RetryAgent(new undici.Agent())],
      ["Dispatcher1Wrapper", "direct", () => new undici.Dispatcher1Wrapper(new undici.Agent())],
      ["SnapshotAgent", "direct", () => new undici.SnapshotAgent({ mode: "record" })],
      ["MockAgent", "mock", mockAgent],
      ["MockPool", "mock", () => mockAgent().get(plain.origin)],
    ])("%s sends (%s), for handlers of all versions", async (name, via, make) => {
      const dispatcher = make();
      expect(dispatcher).toBeInstanceOf(undici.Dispatcher);
      expect(dispatcher.constructor).toBe(undici[name]);
      expect(dispatcher.constructor.name).toBe(name);
      const expected = via === "mock" ? { by: "mock" } : { by: "undici", via };
      expect([await json(dispatcher), await dispatchLegacy(dispatcher)]).toMatchObject([expected, expected]);
      await dispatcher.close();
    });

    it.each(["redirect", "responseError", "retry", "dump", "dns", "cache", "decompress", "deduplicate"])(
      "interceptors.%s",
      async name => {
        const dispatcher = new undici.Agent().compose(undici.interceptors[name]());
        expect(await get(dispatcher)).toMatchObject({ statusCode: 200 });
        if (name !== "dump") expect(await dispatchLegacy(dispatcher)).toMatchObject({ url: "/" });
        await dispatcher.destroy();
      },
    );

    it("stream(), pipeline(), connect() and upgrade()", async () => {
      const streamed = new PassThrough();
      await undici.stream(plain.origin + "/stream", () => streamed);
      const pipeline = undici.pipeline(plain.origin, { method: "POST" }, (res: any) => res.body);
      const tunnel = await undici.connect(plain.origin, { path: `127.0.0.1:${plain.port}` });
      tunnel.socket.destroy();
      expect([
        JSON.parse(await text(streamed)).url,
        JSON.parse(await text(Readable.from(["in"]).pipe(pipeline))).body,
        tunnel.statusCode,
        await text((await undici.upgrade(plain.origin, { protocol: "x" })).socket),
      ]).toEqual(["/stream", "in", 200, "up"]);
    });

    it("a program's dispatcher can call the callbacks of any version", async () => {
      const legacy = (_: unknown, handler: any) => {
        handler.onConnect(() => {});
        handler.onHeaders(200, [Buffer.from("a"), Buffer.from("1")], () => {}, "OK");
        handler.onData(Buffer.from("{}"));
        handler.onComplete([]);
      };
      const { headers, body } = await get(Object.assign(new undici.Dispatcher(), { dispatch: legacy }));
      expect([headers, await body.json()]).toEqual([{ a: "1" }, {}]);

      const { promise, resolve, reject: onResponseError } = Promise.withResolvers();
      const handler = { onRequestStart() {}, onResponseEnd: () => resolve("end"), onResponseError };
      new undici.Agent().compose(() => legacy).dispatch({}, handler);
      expect(await promise).toBe("end");
    });

    class Getter {
      get connect() {
        return { ca };
      }
    }
    it.each<[string, string, () => object, (() => object)?]>([
      ["names that undici has given up", "resolved", () => ({ keepAlive: true, requestTimeout: 1 })],
      ["Infinity", "resolved", () => ({ headersTimeout: Infinity, connections: Infinity })],
      ["what it inherits", "resolved", () => Object.create({ connect: { ca } }), () => ({ origin: secure.origin })],
      ["a getter", "resolved", () => new Getter(), () => ({ origin: secure.origin })],
      ["a key __proto__", "resolved", () => Object.assign(Object.create(null), JSON.parse('{"__proto__":1}'), { connect: { ca } }), () => ({ origin: secure.origin })], // prettier-ignore
      ["nothing", "DEPTH_ZERO_SELF_SIGNED_CERT", () => ({}), () => ({ origin: secure.origin })],
      ["nothing of another realm", "DEPTH_ZERO_SELF_SIGNED_CERT", () => vm.runInNewContext("Object.assign(Object.prototype, { isPrototypeOf: 1, connect: { rejectUnauthorized: false } }), {}"), () => ({ origin: secure.origin })], // prettier-ignore
      ["nothing", "resolved", () => ({}), () => ({ path: "/large-head" })],
      ["maxHeaderSize", "UND_ERR_HEADERS_OVERFLOW", () => ({ maxHeaderSize: 1e4 }), () => ({ path: "/large-head" })],
    ])("Agent with %s in its options: %s", async (_, code, options, opts) => {
      const agent = new undici.Agent(options());
      expect(await codeOf(get(agent, opts?.()))).toBe(code);
      await agent.close();
    });

    it("ProxyAgent keeps its limits for http: origins", async () => {
      const agent = new undici.ProxyAgent({ uri: proxy.origin, maxResponseSize: 1 });
      expect(await codeOf(get(agent))).toBe("UND_ERR_RES_EXCEEDED_MAX_SIZE");
      await agent.close();
    });

    it.each([
      [":p", ":p"],
      ["u%e9:%zz", "u\xe9:%zz"],
      ["DOMAIN\\u:p", "DOMAIN\\u:p"],
    ])("ProxyAgent takes the credentials %s", async (written, sent) => {
      tunnels = [];
      const agent = new undici.ProxyAgent({ uri: `http://${written}@127.0.0.1:${proxy.port}`, requestTls: { ca } });
      await json(agent, { origin: secure.origin });
      expect(tunnels).toEqual(["Basic " + btoa(sent)]);
      await agent.close();
    });

    // What a copy of undici in a bundle passes.
    class ForeignFormData extends Map<string, unknown> {
      [Symbol.toStringTag] = "FormData";
      append() {}
      getAll() {}
    }
    const foreignBlob = { [Symbol.toStringTag]: "File", name: 'a"', size: 1, stream: () => Readable.from(["x"]) };
    it("sends the Blob and the FormData of another library", async () => {
      const send = (body: unknown) => json(new undici.Agent(), { method: "POST", body, reset: true });
      expect(await send(foreignBlob)).toMatchObject({ headers: { "content-length": "1" }, body: "x" });
      for (const entries of [{}, { "a\n": "\u00e9\n", "b": new File(["y"], "b"), "c": foreignBlob }]) {
        const { headers, body } = await send(new ForeignFormData(Object.entries(entries)));
        expect(+headers["content-length"]).toBe(Buffer.byteLength(body));
        const form = await new Response(body, { headers }).formData();
        const read = [...form].map(async ([name, value]: any) => [name, value.name, (await value.text?.()) ?? value]);
        expect(await Promise.all(read)).toEqual(
          "b" in entries ? [["a%0D%0A", undefined, "\u00e9\r\n"], ["b", "b", "y"], ["c", "a%22", "x"]] : [], // prettier-ignore
        );
      }
    });

    it("has maxRedirections, throwOnError, `dispatcher` and `interceptors` of undici 5 and 6", async () => {
      const order: string[] = [];
      const note = (name: string) => (dispatch: Function) => (opts: object, handler: object) => {
        order.push(name);
        return dispatch(opts, handler);
      };
      const interceptors = { Client: [note("c")], Pool: [note("p")], Agent: [note("a1"), note("a2")] };
      const agent = new undici.Agent({ maxRedirections: 1, interceptors });
      expect(await get(agent, { path: "/to?url=/", maxRedirections: 0 })).toMatchObject({ statusCode: 302 });
      expect(order).toEqual(["a1", "a2", "p", "c"]);
      expect(await json(agent, { path: "/to?url=/%E2%82%AC", dispatcher: agent })).toMatchObject({ url: "/%E2%82%AC" });
      expect(await json(agent, { path: "/back", method: "POST", body: "x" })).toMatchObject({ method: "GET" });
      const error = await get(agent, { path: "/404", throwOnError: true }).catch((error: unknown) => error);
      expect(error).toBeInstanceOf(undici.errors.ResponseStatusCodeError);
      expect(error).toMatchObject({ statusCode: 404, body: { url: "/404" } });
      await agent.destroy();
    });

    it("does not pass maxRedirections and throwOnError on to the dispatcher of another copy", async () => {
      const stream = (path: string, options: object, body = new PassThrough()) =>
        undici.stream(plain.origin + path, { dispatcher: strict(), ...options }, () => body).then(() => text(body));
      const options = { dispatcher: strict(), method: "GET", throwOnError: false };
      const twice = "/to?url=" + encodeURIComponent("/to?url=/end");
      expect([
        JSON.parse(await stream("/to?url=/end", { maxRedirections: 1, throwOnError: true })).url,
        await stream("/404", { throwOnError: true }).catch(named),
        await stream(twice, { maxRedirections: 1, dispatcher: strict(new undici.Agent({ maxRedirections: 1 })) }),
        JSON.parse(await text(undici.pipeline(plain.origin, options, (res: any) => res.body).end())).url,
        (await json(Object.assign(new undici.Dispatcher(), strict()), { throwOnError: false, path: "/404" })).url,
      ]).toEqual(["/end", "UND_ERR_RESPONSE_STATUS_CODE", "", "/", "/404"]);
    });

    it("leaves maxRedirections to interceptors.redirect(), which has headers to strip", async () => {
      const composed = new undici.Agent().compose(undici.interceptors.redirect({ stripHeadersOnRedirect: ["a"] }));
      for (const dispatcher of [new undici.RetryAgent(composed), new Proxy({ dispatch: composed.dispatch }, {})]) {
        const body = new PassThrough();
        await undici.stream(plain.origin + "/to?url=/", { dispatcher, maxRedirections: 1, headers: { a: "1" } }, () => body); // prettier-ignore
        expect(JSON.parse(await text(body)).headers).not.toHaveProperty("a");
      }
    });

    it("throws the error that a handler has no callback for", async () => {
      const client = new undici.Client(plain.origin);
      await client.destroy();
      const send = (dispatcher: any) => () =>
        dispatcher.dispatch({ path: "/", method: "GET" }, { onRequestStart() {} });
      expect(send(new undici.Agent())).toThrow(undici.errors.InvalidArgumentError);
      expect(send(client)).toThrow(undici.errors.ClientDestroyedError);
    });

    it("takes a Location that is decoded already", async () => {
      const paths: string[] = [];
      const answer = () => (opts: any, handler: any) => {
        const controller = { resume() {} };
        handler.onRequestStart(controller);
        handler.onResponseStart(controller, paths.push(opts.path) > 1 ? 200 : 302, { location: "/\u4e16\u754c" });
        handler.onResponseEnd(controller, {});
      };
      await get(new undici.Agent().compose(answer, undici.interceptors.redirect({ maxRedirections: 1 })));
      expect(paths).toEqual(["/", "/%E4%B8%96%E7%95%8C"]);
    });

    it("Client keeps its timers under fake timers", async () => {
      jest.useFakeTimers();
      const client = new undici.Client(plain.origin, { headersTimeout: 1 });
      expect(await codeOf(get(client, { path: "/hang" }))).toBe("UND_ERR_HEADERS_TIMEOUT");
      expect(jest.getTimerCount()).toBe(0);
      await client.destroy();
    });

    it("Client does not take what came in on an idle connection for a response", async () => {
      const response = (body: string) => `HTTP/1.1 200 OK\r\ncontent-length: 4\r\n\r\n${body}`;
      await using server = await listen(net.createServer(s => s.on("data", () => s.write(response("real")))));
      const client = new undici.Client(server.origin);
      await (await get(client)).body.text();
      // What follows a timer runs its immediates before the next poll.
      await Bun.sleep(1);
      for (const socket of server.sockets) socket.write(response("fake"));
      expect(await (await get(client)).body.text()).toBe("real");
      await client.destroy();
    });

    it("MockAgent holds for each redirect, and fake timers drive its delays", async () => {
      const agent = mockAgent();
      const headers = { location: secure.origin };
      agent.get(plain.origin).intercept({ path: "/out" }).reply(302, "", { headers });
      expect(await codeOf(get(agent, { path: "/out", maxRedirections: 1 }))).toBe("UND_MOCK_ERR_MOCK_NOT_MATCHED");

      jest.useFakeTimers();
      agent.get(plain.origin).intercept({ path: "/slow" }).reply(200, "").delay(1e6);
      const slow = codeOf(get(agent, { path: "/slow" }));
      jest.advanceTimersByTime(1e6);
      expect(await slow).toBe("resolved");
    });

    pollute(`dispatcher.request({ origin, path: "/", method: "GET" })`);

    it.concurrent.each([
      "(undici.Agent = 1), undici.Agent === 1 && Object.keys(undici).includes('Agent')",
      "(globalThis.fetch = 0), undici.install(), fetch === undici.fetch && !('EventSource' in globalThis)",
      "process.versions.undici.startsWith('8.')",
    ])("in a new process, %s", async expression => {
      const script = `const undici = require("undici"); console.log((${expression}));`;
      expect(await run(script)).toEqual({ lines: ["true"], exitCode: 0 });
    });
  });
});
