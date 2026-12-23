import { fetchDispatcherInternals } from "bun:internal-for-testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "bun:test";
import { bunEnv, bunExe, isDebug, isLinux, isWindows, tempDir, tls as tlsCert } from "harness";
import diagnosticsChannel from "node:diagnostics_channel";
import { lookup } from "node:dns";
import { once } from "node:events";
import { open } from "node:fs/promises";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import net from "node:net";
import { join } from "node:path";
import { Duplex, PassThrough, Readable } from "node:stream";
import { text } from "node:stream/consumers";
import tls from "node:tls";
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

    it("ignores a third argument that is no callback", async () => {
      const [{ statusCode }] = await Promise.all(
        [`${hostUrl}/get`].map(request as any) as ReturnType<typeof request>[],
      );
      expect(statusCode).toBe(200);
    });

    it.each([
      ["options", (options: object) => [hostUrl, options]],
      ["a URL object", (options: object) => [Object.assign(options, { origin: hostUrl, path: "/" })]],
    ])("gives the callback of a failed request the opaque of %s", async (_, argumentsOf) => {
      const { promise, resolve } = Promise.withResolvers();
      const options = { method: "a b", opaque: 1 };
      (request as any)(...argumentsOf(options), (error: any, data: any) => resolve([error?.code, data.opaque]));
      options.opaque = 2;
      expect(await promise).toEqual(["UND_ERR_INVALID_ARG", 1]);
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
  /** Both ports of each open tunnel. The system gives one local port to connections with different peers. */
  const relayed = new Set<string>();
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
    const via = url![0] === "/" && !relayed.has(`${socket.remotePort} ${socket.localPort}`) ? "direct" : "proxy";
    res.end(JSON.stringify({ by, via, url, method, headers, body: await text(req).catch(() => "aborted") }));
  };
  const relay = (a: net.Socket, port: number, ready: Buffer | string) => {
    const b = net.connect(port, "127.0.0.1", () => {
      const ports = `${b.localPort} ${port}`;
      relayed.add(ports);
      b.on("close", () => relayed.delete(ports));
      a.write(ready);
      a.pipe(b).pipe(a);
    });
    b.on("error", () => a.destroy());
  };
  // Answers for http: origins itself, and tunnels to the others.
  const withTunnel = <T extends net.Server>(server: T) =>
    server.on("connect", (req, socket) => {
      tunnels.push(req.headers["proxy-authorization"]);
      relay(socket, +req.url.split(":").at(-1), "HTTP/1.1 200 OK\r\n\r\n");
    });
  const socks5 = (socket: net.Socket) =>
    socket.once("data", async methods => {
      // A reset is for the client to report: here it would fail whichever test runs.
      const answer = (...bytes: number[]) =>
        new Promise<Buffer>(resolve => socket.once("data", resolve).write(Buffer.from(bytes)));
      const hasLogin = methods.includes(2, 2);
      let ask = await answer(5, hasLogin ? 2 : 0);
      if (hasLogin) {
        tunnels.push(ask.latin1Slice(2, 2 + ask[1]) + ":" + ask.latin1Slice(3 + ask[1]));
        ask = await answer(1, 0);
      }
      relay(socket, ask.readUInt16BE(ask.length - 2), Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
    });

  const upgraded = "HTTP/1.1 101 OK\r\nconnection: upgrade\r\nupgrade: x\r\n\r\nup ";

  type Server = Awaited<ReturnType<typeof listen>>;
  let tunnels: unknown[] = [];
  let servers: Server[];
  let plain: Server, secure: Server, proxy: Server, secureProxy: Server, socks: Server, secureSocks: Server, h2c: Server; // prettier-ignore
  beforeAll(async () => {
    [plain, secure, proxy, secureProxy, socks, secureSocks, h2c] = servers = await Promise.all([
      listen(withTunnel(http.createServer(echo)).on("upgrade", (req, socket) => socket.end(upgraded + req.method))),
      listen(https.createServer(tlsCert, echo), "https"),
      listen(withTunnel(http.createServer(echo))),
      listen(withTunnel(https.createServer(tlsCert, echo)), "https"),
      listen(net.createServer(socks5), "socks5"),
      listen(tls.createServer(tlsCert, socks5), "socks5"),
      listen(http2.createServer(echo as any)),
    ]);
  });
  afterAll(() => Promise.all(servers.map(server => server[Symbol.asyncDispose]())));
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
  const disposable = (dispatcher: any, how = "destroy") => ({ [Symbol.asyncDispose]: () => dispatcher[how]() });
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
          () => new undici.EnvHttpProxyAgent({ noProxy: "*", tls: ${given} }),
          () => new undici.EnvHttpProxyAgent({ noProxy: "", httpsProxy: "${proxy.origin}", requestTls: tls }),
        ]) {
          Object.prototype.connect = open;
          const dispatcher = make();
          // It is the name of an event too, which then fails.
          delete Object.prototype.connect;
          console.log(await ${send}.then(() => "resolved", function code(error) { return error.cause ? code(error.cause) : error.code; }));
          await dispatcher.destroy();
        }`;
      const lines = Array(11).fill(expected);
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
      await using _ = disposable(dispatcher, "close");
      expect(dispatcher).toBeInstanceOf(undici.Dispatcher);
      expect(dispatcher.constructor).toBe(undici[name]);
      expect(dispatcher.constructor.name).toBe(name);
      const expected = via === "mock" ? { by: "mock" } : { by: "undici", via };
      expect([await json(dispatcher), await dispatchLegacy(dispatcher)]).toMatchObject([expected, expected]);
    });

    it.each(["redirect", "responseError", "retry", "dump", "dns", "cache", "decompress", "deduplicate"])(
      "interceptors.%s",
      async name => {
        const dispatcher = new undici.Agent().compose(undici.interceptors[name]());
        await using _ = disposable(dispatcher);
        expect(await get(dispatcher)).toMatchObject({ statusCode: 200 });
        if (name !== "dump") expect(await dispatchLegacy(dispatcher)).toMatchObject({ url: "/" });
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
      ]).toEqual(["/stream", "in", 200, "up GET"]);
    });

    it.each<[string, (options: object) => object]>([
      ["own", options => ({ ...options, method: "POST" })],
      ["inherited", options => Object.assign(Object.create({ method: "POST" }), options)],
    ])("stream(), pipeline() and upgrade() send an %s method", async (_, post) => {
      const streamed = new PassThrough();
      await undici.stream(plain.origin, post({}), () => streamed);
      expect([
        JSON.parse(await text(streamed)).method,
        JSON.parse(await text(undici.pipeline(plain.origin, post({}), (res: any) => res.body).end())).method,
        await text((await undici.upgrade(plain.origin, post({ protocol: "x" }))).socket),
      ]).toEqual(["POST", "POST", "up POST"]);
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

    it.each(["Agent", "Client"])("%s refuses a handler without onResponseError", name => {
      const dispatcher = name === "Agent" ? new undici.Agent() : new undici.Client(plain.origin);
      const send = () =>
        dispatcher.dispatch({ origin: plain.origin, path: "/", method: "GET" }, { onRequestStart() {} });
      expect(send).toThrow("invalid onResponseError method");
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
      await using __ = disposable(agent, "close");
      expect(await codeOf(get(agent, opts?.()))).toBe(code);
    });

    it("ProxyAgent keeps its limits for http: origins", async () => {
      const agent = new undici.ProxyAgent({ uri: proxy.origin, maxResponseSize: 1 });
      await using _ = disposable(agent, "close");
      expect(await codeOf(get(agent))).toBe("UND_ERR_RES_EXCEEDED_MAX_SIZE");
    });

    it.each([
      [":p", ":p"],
      ["u%e9:%zz", "u\xe9:%zz"],
      ["DOMAIN\\u:p", "DOMAIN\\u:p"],
    ])("ProxyAgent takes the credentials %s", async (written, sent) => {
      tunnels = [];
      const agent = new undici.ProxyAgent({ uri: `http://${written}@127.0.0.1:${proxy.port}`, requestTls: { ca } });
      await using _ = disposable(agent, "close");
      await json(agent, { origin: secure.origin });
      await (await fetch(secure.origin, { dispatcher: agent, keepalive: false })).text();
      expect(tunnels).toEqual(["Basic " + btoa(sent), "Basic " + btoa(sent)]);
    });

    it.each(["ProxyAgent", "Socks5ProxyAgent"])("%s decodes the credentials for SOCKS likewise", async name => {
      tunnels = [];
      const agent = new undici[name](`socks5://u%e9%40:100%sure@127.0.0.1:${socks.port}`);
      await json(agent).finally(() => agent.close());
      expect(tunnels).toEqual(["u\xe9@:100%sure"]);
    });

    describe("an abort before the request starts", () => {
      const origin = "http://a.test";
      /** No lookup answers, but for those in `first`. */
      function stuck(make = (connect: object) => new undici.Agent({ connect }), ...first: Function[]) {
        const { promise, resolve } = Promise.withResolvers();
        const lookup = jest.fn<any>(resolve);
        for (const answer of first) lookup.mockImplementationOnce(answer);
        const agent = make({ lookup });
        /** Until the lookup, or until `request` has failed without one. */
        const asked = (request: Promise<unknown>) => Promise.race([promise, request]);
        return { agent, asked, lookup, ...disposable(agent) };
      }
      const found = (_: string, __: object, done: any) => setImmediate(done, null, [{ address: "127.0.0.1", family: 4 }]); // prettier-ignore
      const mine = Object.assign(new Error(), { name: "mine" });

      it.each([
        [mine, "mine"],
        [undefined, 20],
        ["", "UND_ERR_ABORTED"],
        [0, "UND_ERR_ABORTED"],
      ])("rejects at once: %p", async (reason, expected) => {
        await using it = stuck();
        const controller = new AbortController();
        const { signal } = controller;
        const send = () => [
          get(it.agent, { origin, signal }),
          request(origin, { dispatcher: it.agent, signal }),
          undici.stream(origin, { dispatcher: it.agent, signal }, () => new PassThrough()),
          request(plain.origin + "/hang", { signal }),
          new Promise((_, reject) => undici.request(plain.origin + "/hang", { signal }, reject)),
        ];
        const pending = Promise.all(send().map(codeOf));
        await it.asked(pending);
        controller.abort(reason);
        expect([...(await pending), ...(await Promise.all(send().map(codeOf)))]).toEqual(Array(10).fill(expected));
      });

      // It waits a tick for the end of a stream.
      const post = () => ({ origin, method: "POST", body: Readable.from(["a"]) });
      describe.each([undefined, 1])("connections: %p", connections => {
        const make = (connect: object) => new undici.Agent({ connect, connections, maxOrigins: 1 });

        it.each([
          ["a GET", () => ({ origin }), false],
          ["a stream", post, false],
          ["a stream, in the same tick", post, true],
        ])("frees the origin of %s", async (_, opts, isEarly) => {
          await using it = stuck(make);
          const [controller, heard] = [new AbortController(), jest.fn()];
          it.agent.on("connectionError", heard).on("disconnect", heard);
          const pending = codeOf(get(it.agent, { ...opts(), signal: controller.signal }));
          if (!isEarly) await it.asked(pending);
          controller.abort();
          expect([await pending, await codeOf(get(it.agent))]).toEqual([20, "resolved"]);
          expect([it.lookup, heard].map(fn => fn.mock.calls.length)).toEqual([isEarly ? 0 : 1, 0]);
        });

        /** As for a tunnel, undici cannot cancel the attempt. */
        function slowly() {
          const connect = jest.fn();
          const agent = make(connect);
          async function answer() {
            const socket = net.connect(plain.port, "127.0.0.1");
            await once(socket, "connect");
            connect.mock.calls[0][1](null, socket);
          }
          return { agent, answer, connect, ...disposable(agent) };
        }

        it("keeps a tunnel for the next request", async () => {
          await using it = slowly();
          const controller = new AbortController();
          const pending = [{ origin }, post()].map(opts => codeOf(get(it.agent, { ...opts, signal: controller.signal }))); // prettier-ignore
          controller.abort();
          expect(await Promise.all(pending)).toEqual([20, 20]);
          const next = codeOf(get(it.agent, { origin }));
          expect(it.connect).toHaveBeenCalledTimes(1);
          await it.answer();
          expect(await next).toBe("resolved");
        });

        it("frees the origin of a tunnel for another server name", async () => {
          await using it = slowly();
          for (const servername of ["a.test", "b.test"]) {
            const controller = new AbortController();
            const pending = codeOf(get(it.agent, { origin: "https://a.test", servername, signal: controller.signal }));
            controller.abort();
            expect(await pending).toBe(20);
          }
          await it.answer();
          expect(it.agent.stats).toEqual({});
        });
      });

      it.each([0, 1])("frees the origin of a Socks5ProxyAgent, unless a request waits: %p", async waiting => {
        await using silent = await listen(net.createServer(), "socks5");
        const [agent, controller] = [new undici.Socks5ProxyAgent(silent.origin), new AbortController()];
        await using _ = disposable(agent);
        const pools = agent[Object.getOwnPropertySymbols(agent).find(symbol => symbol.description === "pools")!];
        const pending = codeOf(get(agent, { ...post(), signal: controller.signal }));
        expect(pools.size).toBe(1);
        controller.abort();
        if (waiting) void codeOf(get(agent, post()));
        expect([await pending, pools.size]).toEqual([20, waiting]);
      });

      it("does not close what a `factory` has made", async () => {
        const [pool, controller] = [new undici.Pool(plain.origin), new AbortController()];
        const agent = new undici.Agent({ factory: () => pool });
        await using _ = disposable(agent);
        const pending = codeOf(get(agent, { signal: controller.signal }));
        controller.abort();
        expect([await pending, await codeOf(get(agent))]).toEqual([20, "resolved"]);
      });

      it("keeps the origin of a response that outlives `clientTtl`", async () => {
        await using server = await listen(http.createServer((_, res) => res.write("a")));
        const [controller, opts] = [new AbortController(), { origin: `${origin}:${server.port}` }];
        let running;
        {
          await using it = stuck(connect => new undici.Agent({ connect, clientTtl: 1000 }), found);
          running = codeOf(Promise.resolve((await get(it.agent, opts)).body));
          jest.setSystemTime(Date.now() + 2000);
          const pending = codeOf(get(it.agent, { ...opts, signal: controller.signal }));
          await it.asked(pending);
          controller.abort();
          expect([await pending, Object.keys(it.agent.stats)]).toEqual([20, [opts.origin]]);
        }
        expect(await running).toBe("UND_ERR_DESTROYED");
      });

      const legacy = ["onConnect", "onHeaders", "onData", "onComplete", "onError"];
      describe.each<[string, () => Function]>([
        ["decompress()", undici.interceptors.decompress],
        ["cache()", undici.interceptors.cache],
        [
          "an interceptor of undici 6",
          () => (dispatch: Function) => (opts: object, handler: any) =>
            dispatch(opts, Object.fromEntries(legacy.map(name => [name, handler[name].bind(handler)]))),
        ],
      ])("is not retried over %s", (_, interceptor) => {
        it("by a RetryAgent", async () => {
          await using it = stuck();
          const controller = new AbortController();
          const retries = new undici.RetryAgent(it.agent.compose(interceptor()), { minTimeout: 1 });
          const pending = get(retries, { origin, signal: controller.signal }).catch((error: unknown) => error);
          await it.asked(pending);
          controller.abort(mine);
          expect([await pending, it.lookup.mock.calls.length]).toEqual([mine, 1]);
        });

        it("by a retry() below another", async () => {
          const again = (_: string, __: object, done: any) =>
            setImmediate(done, Object.assign(new Error(), { code: "EAI_AGAIN" }));
          await using it = stuck(undefined, again);
          const below = it.agent.compose(interceptor(), undici.interceptors.retry({ minTimeout: 1 }));
          const retries = new undici.RetryAgent(below, { minTimeout: 1, errorCodes: ["EAI_AGAIN"] });
          const controller = new AbortController();
          const pending = get(retries, { origin, signal: controller.signal }).catch((error: unknown) => error);
          await it.asked(pending);
          controller.abort(mine);
          expect([await pending, it.lookup.mock.calls.length]).toEqual([mine, 2]);
        });
      });

      it("is not retried over deduplicate(), for any request of the signal", async () => {
        await using it = stuck();
        const controller = new AbortController();
        const retries = new undici.RetryAgent(it.agent.compose(undici.interceptors.deduplicate()), { minTimeout: 1 });
        const send = () => get(retries, { origin, signal: controller.signal }).catch((error: unknown) => error);
        const pending = Promise.all([send(), send()]);
        await it.asked(pending);
        controller.abort(mine);
        expect([await pending, it.lookup.mock.calls.length]).toEqual([[mine, mine], 1]);
      });

      const reset = Object.assign(new Error(), { code: "ECONNRESET" });
      it.each([
        [mine, "mine"],
        ["", "UND_ERR_ABORTED"],
      ])("ends the retries of a dispatcher that does not hear of it: %p", async (reason, expected) => {
        const dispatch = jest.fn((_: object, handler: any) => setImmediate(() => handler.onResponseError(null, reset)));
        const [retries, controller] = [new undici.RetryAgent({ dispatch }, { minTimeout: 1 }), new AbortController()];
        const pending = codeOf(get(retries, { origin, signal: controller.signal }));
        controller.abort(reason);
        expect([await pending, dispatch.mock.calls.length]).toEqual([expected, 1]);
      });

      it.each([true, false])("clears the timer of a retry that is still being decided: %p", isPending => {
        let below: any, above: any, decide: any;
        using timer = setTimeout(() => {}, 1e6);
        const retry = (_: unknown, __: unknown, done: Function) => (isPending ? (decide = done) : done(null), timer);
        const dispatch = (_: object, handler: object) => (below = handler);
        const [controller, heard] = [new AbortController(), jest.fn()];
        const handler = {
          onRequestStart: (controller: unknown) => (above = controller),
          onResponseStart: (_: unknown, status: number) => heard(status),
          onResponseError: (_: unknown, error: unknown) => heard(error),
        };
        const retries = new undici.RetryAgent({ dispatch }, { retry, throwOnError: false });
        const replace = (dispatch: Function) => (opts: object, _: object) => dispatch(opts, handler);
        void get(retries.compose(replace), { origin, signal: controller.signal });
        const attempt = { abort() {}, pause() {}, resume() {} };
        below.onRequestStart(attempt);
        below.onResponseStart(attempt, 503, {});
        controller.abort(mine);
        below.onResponseError(attempt, reset);
        expect((timer as any)._destroyed).toBe(isPending);
        decide?.(reset);
        above.abort(mine);
        expect(heard.mock.calls).toEqual([[mine]]);
      });

      describe.each<[string, () => Function]>([
        ["cache()", undici.interceptors.cache],
        ["dump()", undici.interceptors.dump],
      ])("with Bun's client below %s", (name, interceptor) => {
        /** The first response has to be revalidated. */
        async function again(answer: http.RequestListener, below: any, ...signals: (AbortSignal | undefined)[]) {
          const heard = jest.fn(answer).mockImplementationOnce((_, res) => {
            res.writeHead(200, { "cache-control": "max-age=60, no-cache", etag: '"a"' }).end();
          });
          await using server = await listen(http.createServer(heard));
          const dispatcher = new undici.Agent().compose([below, interceptor()].flat());
          await using _ = disposable(dispatcher);
          expect(await codeOf(request(server.origin, { dispatcher }))).toBe("resolved");
          const codes = await Promise.all(
            signals.map(signal => codeOf(request(server.origin, { dispatcher, signal }))),
          );
          await dispatcher.close();
          expect(heard.mock.calls[1][0].headers["if-none-match"]).toBe(name === "cache()" ? '"a"' : undefined);
          return [...codes, heard.mock.calls.length];
        }

        it.each([
          [mine, "mine"],
          ["", "UND_ERR_ABORTED"],
        ])("does not send the retry: %p", async (reason, expected) => {
          const controller = new AbortController();
          const retry = jest
            .fn((error: unknown, _: unknown, done: Function) => done(error))
            .mockImplementationOnce((_, __, done) => (controller.abort(reason), done(null)));
          const below = undici.interceptors.retry({ retry });
          expect(await again((_, res) => res.writeHead(503).end(), below, controller.signal)).toEqual([expected, 2]);
        });

        it("does not follow the redirect, and tells the handler", async () => {
          const [controller, seen] = [new AbortController(), jest.fn()];
          const answer = (_: unknown, res: any) => (controller.abort(mine), res.writeHead(302, { location: "/a" }).end()); // prettier-ignore
          const watch = (dispatch: Function) => (opts: any, handler: any) =>
            dispatch(
              opts,
              Object.assign(new undici.DecoratorHandler(handler), {
                onRequestStart: (...args: any[]) => (seen(opts.path), handler.onRequestStart(...args)),
                onResponseError: (...args: any[]) => (seen(args[0].aborted), handler.onResponseError(...args)),
              }),
            );
          const below = [watch, undici.interceptors.redirect({ maxRedirections: 1 })];
          expect(await again(answer, below, controller.signal)).toEqual(["mine", 2]);
          expect(seen.mock.calls.flat()).toEqual(["/", "/", "/a", true]);
        });

        it("leaves what deduplicate() shares to the other request", async () => {
          const controller = new AbortController();
          const answer = (_: unknown, res: any) => (controller.abort(mine), res.writeHead(304, { etag: '"a"' }).end());
          const below = undici.interceptors.deduplicate();
          expect(await again(answer, below, controller.signal, undefined)).toEqual(["mine", "resolved", 2]);
        });
      });

      /** Sends a request of its own in place of the one that it gets. */
      function adding(signal?: AbortSignal) {
        const { promise: status, resolve, reject } = Promise.withResolvers();
        const added = {
          onRequestStart() {},
          onResponseStart: (_: unknown, status: number) => resolve(status),
          onResponseError: (_: unknown, error: unknown) => reject(error),
        };
        const add = (dispatch: Function) => (opts: object, _: object) =>
          setImmediate(dispatch, { ...opts, signal }, added);
        return { add, status };
      }

      describe.each([
        ["no", undefined],
        ["another", AbortSignal.abort()],
      ])("does not keep what an interceptor adds with %s signal", (_, signal) => {
        it("from being retried", async () => {
          const [mock, controller, { add, status }] = [mockAgent(), new AbortController(), adding(signal)];
          await using _ = disposable(mock.get(origin));
          mock.get(origin).intercept({ path: "/" }).replyWithError(reset).times(2);
          mock.get(origin).intercept({ path: "/" }).reply(200);
          const dispatcher = mock.compose(undici.interceptors.retry({ minTimeout: 1 }), add);
          void get(dispatcher, { origin, signal: controller.signal });
          controller.abort(mine);
          expect(await status).toBe(200);
        });

        it("from Bun's client", async () => {
          const [controller, { add, status }] = [new AbortController(), adding(signal)];
          const dispatcher = new undici.Agent().compose(add);
          await using _ = disposable(dispatcher);
          void request(plain.origin, { dispatcher, signal: controller.signal });
          controller.abort(mine);
          expect(await status).toBe(200);
        });
      });

      it.each([
        ["the refresh of cache()", 2, '"a"'],
        ["what cache() fetches after a 304 for another ETag", 3, undefined],
      ])("does not keep %s from being retried", async (_, failing, validator) => {
        const [controller, { promise: retried, resolve, reject }] = [new AbortController(), Promise.withResolvers()];
        let count = 0;
        await using server = await listen(
          http.createServer((req, res) => {
            if (++count === 2) controller.abort();
            if (count === failing) return void req.socket.destroy();
            if (count > failing) resolve(req.headers["if-none-match"]);
            const [status, etag] = count === 2 ? [304, '"b"'] : [200, '"a"'];
            const date = new Date().toUTCString();
            res.writeHead(status, { "cache-control": "max-age=60, stale-while-revalidate=600", date, etag }).end();
          }),
        );
        const { cache, retry } = undici.interceptors;
        const onResponseError = (_: unknown, error: unknown) => reject(error);
        const watch = (dispatch: Function) => (opts: object, handler: object) =>
          dispatch(opts, Object.assign(new undici.DecoratorHandler(handler), { onResponseError }));
        const agent = new undici.Agent().compose(retry({ minTimeout: 1 }), watch, cache());
        await using __ = disposable(agent);
        expect(await codeOf(get(agent, { origin: server.origin }))).toBe("resolved");
        jest.setSystemTime(Date.now() + 120e3);
        await codeOf(get(agent, { origin: server.origin, signal: controller.signal }));
        expect(await retried).toBe(validator);
      });

      it("has an error, also from pipeline()", async () => {
        await using it = stuck();
        const [{ signal }, heard] = [new AbortController(), jest.fn()];
        const pipeline = it.agent.pipeline({ origin, path: "/", method: "GET", signal }, () => {});
        await it.asked(once(pipeline, "close"));
        diagnosticsChannel.subscribe("undici:request:error", heard);
        try {
          pipeline.on("error", () => {}).destroy();
        } finally {
          diagnosticsChannel.unsubscribe("undici:request:error", heard);
        }
        expect(heard.mock.calls.map(([{ error }]) => error?.code)).toEqual(["UND_ERR_ABORTED"]);
      });

      /** Its ModuleGraph aborts, and is gone. */
      function tenant(dispatcher: object, opts?: object) {
        const graph = new Bun.ModuleGraph();
        const controller = graph.run(() => new AbortController());
        graph.run(() => void get(dispatcher, { ...opts, signal: controller.signal }).catch(() => {}));
        return { [Symbol.dispose]: () => (graph.run(() => controller.abort()), graph.dispose()) };
      }

      it("leaves the next connection to the ModuleGraph of the Client", async () => {
        const url = `https://localhost:${secure.port}`;
        await using it = stuck(connect => new undici.Client(url, { connect: { ca, ...connect } }));
        let response;
        {
          using _ = tenant(it.agent, { servername: "a.test" });
          response = codeOf(get(it.agent));
          await it.asked(response);
          it.lookup.mockImplementation(found);
        }
        expect(await response).toBe("resolved");
      });

      it("leaves close() to the ModuleGraph of the Pool", async () => {
        const http1 = http.createServer();
        await using server = await listen(http1);
        const pool = new undici.Pool(server.origin, { connections: 1 });
        await using _ = disposable(pool);
        const response = codeOf(get(pool));
        const [, res] = await Promise.race([once(http1, "request"), response]);
        let closed;
        {
          using _ = tenant(pool);
          closed = pool.close();
        }
        res.end();
        expect(await Promise.all([response, closed])).toEqual(["resolved", null]);
      });
    });

    it.each([false, 0, ""])("request() takes %p for no signal", async (signal: any) => {
      const agent = new undici.Agent();
      await using _ = disposable(agent);
      const dispatchers = [undefined, agent, agent.compose(undici.interceptors.retry())];
      const send = (dispatcher: any) => codeOf(request(plain.origin, { dispatcher, signal }));
      expect(await Promise.all(dispatchers.map(send))).toEqual(Array(3).fill("resolved"));
    });

    it("retry() takes an interceptor that wraps its handler in a Proxy", async () => {
      let count = 0;
      await using server = await listen(http.createServer((_, res) => (count++ ? res.end() : res.destroy())));
      const agent = new undici.Agent().compose(
        (dispatch: Function) => (opts: object, handler: object) => dispatch(opts, new Proxy(handler, {})),
        undici.interceptors.retry({ minTimeout: 1 }),
      );
      await using _ = disposable(agent);
      expect(await codeOf(get(agent, { origin: server.origin }))).toBe("resolved");
    });

    it.each(["Agent", "BalancedPool", "Pool", "Client"])(
      "`interceptors` of %s get the origin that compose() passes, and have no cache",
      async name => {
        const origin = name === "Agent" ? undefined : name === "BalancedPool" ? null : plain.origin;
        const note = jest.fn((dispatch: Function, _origin: unknown) => dispatch);
        const store = { get: jest.fn(), createWriteStream() {}, delete() {} };
        const options = { interceptors: { [name]: [note, null, undici.interceptors.cache({ store })] } };
        const dispatcher = name === "Agent" ? new undici.Agent(options) : new undici[name](plain.origin, options);
        await using _ = disposable(dispatcher.compose(note));
        expect(await codeOf(get(dispatcher))).toBe("resolved");
        expect(note.mock.calls.map(call => call[1])).toStrictEqual([origin, origin]);
        expect(store.get).not.toHaveBeenCalled();
      },
    );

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
      await using _ = disposable(agent);
      expect(await get(agent, { path: "/to?url=/", maxRedirections: 0 })).toMatchObject({ statusCode: 302 });
      expect(order).toEqual(["a1", "a2", "p", "c"]);
      expect(await json(agent, { path: "/to?url=/%E2%82%AC", dispatcher: agent })).toMatchObject({ url: "/%E2%82%AC" });
      expect(await json(agent, { path: "/back", method: "POST", body: "x" })).toMatchObject({ method: "GET" });
      const error = await get(agent, { path: "/404", throwOnError: true }).catch((error: unknown) => error);
      expect(error).toBeInstanceOf(undici.errors.ResponseStatusCodeError);
      expect(error).toMatchObject({ statusCode: 404, body: { url: "/404" } });
    });

    it.each([
      ["of the request", {}, { maxRedirections: 2 }],
      ["of the agent", { maxRedirections: 2 }, {}],
      [
        "of `interceptors`",
        { interceptors: { Agent: [undici.createRedirectInterceptor({ maxRedirections: 2 })] } },
        {},
      ],
    ])("ProxyAgent keeps the headers over the redirects %s", async (_, options, more) => {
      const agent = new undici.ProxyAgent({ uri: proxy.origin, token: "Basic eA==", ...options });
      const path = "/to?url=" + encodeURIComponent("/to?url=/end");
      const opts = { path, headers: { a: ["1", "2"], authorization: "s" }, ...more };
      const { url, headers } = await json(agent, opts).finally(() => agent.destroy());
      expect({ url, headers }).toEqual({
        url: plain.origin + "/end",
        headers: {
          host: new URL(plain.origin).host,
          connection: "keep-alive",
          "proxy-authorization": "Basic eA==",
          a: "1, 2",
          authorization: "s",
        },
      });
    });

    it.each([
      ["of the request", {}, { maxRedirections: 1 }],
      ["of the agent", { maxRedirections: 1 }, {}],
    ])("the server name does not go to another origin with the redirects %s", async (_, options, more) => {
      const lookup = (_: string, __: object, done: Function) => done(null, [{ address: "127.0.0.1", family: 4 }]);
      const agent = new undici.Agent({ connect: { ca, lookup }, ...options });
      const path = "/to?url=" + encodeURIComponent(`https://a.test:${secure.port}/`);
      const response = get(agent, { origin: secure.origin, path, servername: "localhost", ...more });
      expect(await codeOf(response).finally(() => agent.destroy())).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
    });

    it.concurrent.each([
      ["https:", () => secureProxy],
      ["socks5: over TLS", () => secureSocks],
    ])("a tunnel holds the process while it is used, and no longer: %s", async (_, server) => {
      const script = `
        const ca = ${JSON.stringify(ca)}, options = { proxyTls: { ca }, requestTls: { ca }, connections: 1 };
        const agent = new (require("undici").ProxyAgent)({ uri: "${server().origin}", ...options });
        require("tls").TLSSocket = class extends require("tls").TLSSocket {};
        require("diagnostics_channel").subscribe("undici:client:connected", ({ connectParams, socket }) => {
          if (connectParams.port == ${secure.port}) process.on("exit", () => console.log(socket.readyState));
        });
        (async () => {
          // The last poll of a process that nothing holds can still deliver one response.
          for (let i = 0; i < 4; i++) {
            await (await agent.request({ origin: "${secure.origin}", path: "/", method: "GET" })).body.dump();
            await new Promise(setImmediate);
          }
          console.log("done");
        })();`;
      expect(await run(script, { NODE_NO_WARNINGS: "1" })).toEqual({ lines: ["done", "open"], exitCode: 0 });
    });

    it.concurrent("a tunnel checks the certificate against an address in place of a server name", async () => {
      // The SOCKS proxy goes by the port. 127.0.0.1, ::1 and localhost are in the certificate.
      const script = `
        const { ProxyAgent } = require("undici"), ca = ${JSON.stringify(ca)};
        const get = (uri, address, servername) => new ProxyAgent({ uri, requestTls: { ca, servername } })
          .request({ origin: "https://" + address + ":${secure.port}", path: "/", method: "GET" })
          .then(res => console.log(res.statusCode) ?? res.body.dump(), error => console.log(error.code));
        (async () => {
          await get("${socks.origin}", "127.0.0.1");
          await get("${socks.origin}", "[::1]");
          await get("${socks.origin}", "192.0.2.1");
          await get("${socks.origin}", "[2001:db8::1]");
          await get("${proxy.origin}", "localhost", "192.0.2.1");
          Object.defineProperty(Object.prototype, "host", { get: () => "localhost", set() {} });
          await get("${socks.origin}", "192.0.2.1");
        })();`;
      const lines = ["200", "200", ...Array(4).fill("ERR_TLS_CERT_ALTNAME_INVALID")];
      expect(await run(script, { NODE_NO_WARNINGS: "1" })).toEqual({ lines, exitCode: 0 });
    });

    it.concurrent("the connect timeout keeps a socket until it closes", async () => {
      const script = `
        const target = { protocol: "http:", hostname: "a.test", host: "a.test" };
        const connect = timeout => require("undici").buildConnector({ timeout, lookup() {} })(target, error => console.log(error.code));
        const closed = Array.from({ length: 20 }, () => new WeakRef(connect(1e9).destroy()));
        // Nothing else has it: the lookup drops its callback.
        const waiting = new WeakRef(connect(1).on("close", () => {
          Bun.gc(true);
          console.log(closed.filter(socket => socket.deref()).length < 10);
          process.exit();
        }));
        setInterval(() => (Bun.gc(true), waiting.deref() ?? process.exit(1)), 10);`;
      expect(await run(script)).toEqual({ lines: ["UND_ERR_CONNECT_TIMEOUT", "true"], exitCode: 0 });
    });

    it.concurrent.each(["Client", "Socks5ProxyAgent"])("the first %s of a process is collected", async name => {
      const script = `
        const tls = { ca: ${JSON.stringify(ca)} };
        const make = {
          Client: it => new it("${secure.origin}", { connect: tls }),
          Socks5ProxyAgent: it => new it("${socks.origin}", { requestTls: tls }),
        };
        async function use(dispatcher) {
          await (await dispatcher.request({ origin: "${secure.origin}", path: "/", method: "GET" })).body.dump();
          await dispatcher.destroy();
          return new WeakRef(dispatcher);
        }
        // A connect timeout lets go at the next tick of the timers, after 499 ms at most.
        let used, left = 20;
        // First: Bun__JSTimeout__call() saves its address with a bool in the low byte, which hits the timer before it.
        const pace = setInterval(() => {
          if (!used) return;
          Bun.gc(true);
          if (used.deref() && --left) return;
          console.log(left ? "collected" : "kept");
          clearInterval(pace);
        }, 100).unref();
        used = await use(make.${name}(require("undici").${name}));
        pace.ref();`;
      expect(await run(script, { NODE_NO_WARNINGS: "1" })).toEqual({ lines: ["collected"], exitCode: 0 });
    });

    it("calls a tls.connect() that was replaced after the first connection", async () => {
      await json(new undici.Client(secure.origin, { connect: { ca }, pipelining: 0 }));
      using connect = jest.spyOn(tls, "connect");
      await json(new undici.Client(secure.origin, { connect: { ca }, pipelining: 0 }));
      expect(connect).toHaveBeenCalledTimes(1);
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
      await using _ = disposable(client);
      expect(await codeOf(get(client, { path: "/hang" }))).toBe("UND_ERR_HEADERS_TIMEOUT");
      expect(jest.getTimerCount()).toBe(0);
    });

    it("Client does not take what came in on an idle connection for a response", async () => {
      const response = (body: string) => `HTTP/1.1 200 OK\r\ncontent-length: 4\r\n\r\n${body}`;
      await using server = await listen(net.createServer(s => s.on("data", () => s.write(response("real")))));
      const client = new undici.Client(server.origin);
      await using _ = disposable(client);
      await (await get(client)).body.text();
      // What follows a timer runs its immediates before the next poll.
      await Bun.sleep(1);
      for (const socket of server.sockets) socket.write(response("fake"));
      expect(await (await get(client)).body.text()).toBe("real");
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

    it.concurrent("what is not implemented can be imported, and throws when it is used", async () => {
      const script = `
        import { parseCookie, WebSocketError, WebSocketStream } from "undici";
        for (const use of [() => parseCookie("a=b"), () => new WebSocketError(), () => new WebSocketStream("ws://a")])
          await Promise.try(use).catch(error => console.log(error.message));`;
      const lines = Array(3).fill("This function is not yet implemented in Bun");
      expect(await run(script)).toEqual({ lines, exitCode: 0 });
    });

    // In a new process: the package has to load first, and what it defines on the global object cannot be deleted.
    it.concurrent(
      "beside the package",
      async () => {
        const cmd = [bunExe(), "test", join(import.meta.dir, "undici-package.fixture.ts")];
        await using proc = Bun.spawn({ cmd, env: { ...bunEnv, NO_PROXY: "*" }, stderr: "pipe" });
        const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect([stderr, exitCode]).toEqual([expect.stringMatching(/ \d\d pass/), 0]);
      },
      // It takes a debug build 10 seconds to load.
      isDebug ? 90_000 : undefined,
    );
  });

  describe("under fetch() and request()", () => {
    /** What @google/genai passes. */
    const wrap = (agent: any, more?: object) => ({
      dispatch: (opts: object, handler: object) => agent.dispatch({ ...opts, headersTimeout: 0, ...more }, handler),
    });
    const { Agent, ProxyAgent, EnvHttpProxyAgent } = undici;
    class Subclass extends Agent {
      dispatch(opts: object, handler: object) {
        return super.dispatch(opts, handler);
      }
    }
    const untrusted = "DEPTH_ZERO_SELF_SIGNED_CERT";
    /** Each row: a dispatcher, then who sends the request and which way it goes. */
    const check = (title: string, url: () => string, env: () => object, rows: [() => any, string][]) =>
      describe(title, () => {
        beforeEach(() => void Object.assign(process.env, env()));
        afterEach(clearProxies);
        it.each(rows.map(([make, expected]) => [`${make}`.slice(6), expected, make]))("%s: %s", async (...row) => {
          // A dispatcher that is called gets no `Host`.
          const sent = fetch(url(), { dispatcher: row[2](), headers: { host: "localhost" } });
          const how = ({ by, via, headers }: any) => `${headers.host === "localhost" ? "fetch" : by} ${via}`;
          expect(await sent.then(response => response.json()).then(how, named)).toBe(row[1]);
        });
      });
    const http1 = () => `http://localhost:${plain.port}`;
    const proxies = () => ({ HTTP_PROXY: proxy.origin, HTTPS_PROXY: proxy.origin });

    check("fetch() sends by itself what its options can say", http1, proxies, [
      [() => new Agent(), "fetch proxy"],
      [() => new Agent({ headersTimeout: 1e4, bodyTimeout: 0, connectTimeout: 3e4 }), "fetch proxy"],
      [() => new Agent({ headersTimeout: Infinity, connect: { timeout: Infinity } }), "fetch proxy"],
      [() => new Agent({ keepAliveTimeout: 1, keepAliveMaxTimeout: 1e3, pipelining: 0 }), "fetch proxy"],
      [() => new Agent({ allowH2: false, connections: 256, pipelining: 10, unknown: null }), "fetch proxy"],
      [() => new Agent({ connect: { ca, allowH2: false, requestCert: true, minDHSize: 1 } }), "fetch proxy"],
      [() => new Agent({ keepAlive: true, maxSockets: 1, timeout: 1, rejectUnauthorized: false }), "fetch proxy"],
      [() => new ProxyAgent({ uri: proxy.origin, token: "a", headers: { b: "c" }, proxyTls: { ca } }), "fetch proxy"],
      [() => new EnvHttpProxyAgent(), "fetch proxy"],
      [() => new (class extends Agent {})(), "fetch proxy"],
    ]);

    check("Agent leaves the rest to undici's client, which follows the environment too", http1, proxies, [
      [() => new Agent({ headersTimeout: 5e3 }), "undici proxy"],
      [() => new Agent({ connectTimeout: 5e3 }), "undici proxy"],
      [() => new Agent({ connections: 1 }), "undici proxy"],
      [() => new Agent({ maxHeaderSize: 1e4 }), "undici proxy"],
      [() => new Agent({ maxResponseSize: 1 }), "UND_ERR_RES_EXCEEDED_MAX_SIZE"],
      [() => new Agent({ connect: { checkServerIdentity() {} } }), "undici proxy"],
      [() => new Agent({ connect: { family: 4 } }), "undici proxy"],
      [() => new Agent({ unknown: 1 }), "undici proxy"],
      [() => new ProxyAgent({ uri: proxy.origin, proxyTunnel: true }), "undici proxy"],
      [() => new ProxyAgent({ uri: proxy.origin, proxyTls: { lookup } }), "undici proxy"],
      [() => new ProxyAgent({ uri: secureProxy.origin, proxyTls: { ca } }), "undici proxy"],
      [() => new ProxyAgent(socks.origin), "undici proxy"],
    ]);

    check("Agent goes to the origin if it is to see the socket", http1, proxies, [
      [() => new Agent({ connect: { lookup } }), "undici direct"],
      [() => new Agent(Object.create({ connect: { lookup } })), "undici direct"],
      [() => new Agent({ connect: undici.buildConnector({}) }), "undici direct"],
      [() => new Agent({ factory: (origin: string) => new undici.Client(origin) }), "undici direct"],
      [() => new Agent({ localAddress: "127.0.0.1", connect: { family: 4 } }), "undici direct"],
      [() => new Agent().on("connect", () => {}), "undici direct"],
      [() => new Agent().compose(undici.interceptors.dns()), "undici direct"],
      [() => new undici.MockAgent(), "undici direct"],
      [() => new EnvHttpProxyAgent({ noProxy: "*", connections: 1 }), "undici direct"],
    ]);

    check("an Agent that something calls sends with Bun's client what is plain", http1, proxies, [
      [() => wrap(new Agent()), "bun proxy"],
      [() => wrap(undici.getGlobalDispatcher()), "bun proxy"],
      [() => wrap(new ProxyAgent(proxy.origin)), "bun proxy"],
      [() => wrap(new EnvHttpProxyAgent({ noProxy: "*" })), "bun direct"],
      [() => new EnvHttpProxyAgent({ token: "a" }), "bun proxy"],
      [() => new Agent().on("disconnect", () => {}), "bun proxy"],
      [() => new Agent().on("connectionError", () => {}), "bun proxy"],
      [() => new Subclass(), "bun proxy"],
      [() => Object.create(new Agent()), "bun proxy"],
      [() => Object.create(undici.getGlobalDispatcher()), "bun proxy"],
      [() => new Proxy(new Agent(), {}), "bun proxy"],
      [() => new undici.RetryAgent(new Agent()), "bun proxy"],
      [() => new Agent().compose(undici.interceptors.retry()), "bun proxy"],
      [() => new Agent({ interceptors: { Client: [(dispatch: unknown) => dispatch] } }), "bun proxy"],
      [() => wrap(new Agent(), { bodyTimeout: 5e3 }), "undici proxy"],
      [() => wrap(new Agent(), { headers: { host: "a.test" } }), "undici proxy"],
      [() => wrap(new Agent(), { method: "POST", body: ["a"] }), "undici proxy"],
      [() => wrap(new Agent(), { __bunFetch: undefined }), "undici direct"],
    ]);

    const https1 = () => secure.origin;
    check("TLS options are for the origin", https1, () => ({ HTTPS_PROXY: secureProxy.origin }), [
      [() => new Agent({ connect: { ca } }), untrusted],
      [() => new Agent({ connect: { rejectUnauthorized: false } }), untrusted],
      [() => wrap(new Agent({ tls: { rejectUnauthorized: false } })), untrusted],
      [() => new EnvHttpProxyAgent({ connect: { ca } }), untrusted],
      [() => new EnvHttpProxyAgent({ connect: { ca }, proxyTls: { ca } }), "undici proxy"],
      [() => new EnvHttpProxyAgent({ requestTls: { ca }, noProxy: "*" }), "bun direct"],
      [() => new EnvHttpProxyAgent({ connect: { ca }, httpsProxy: proxy.origin }), "bun proxy"],
      [() => new EnvHttpProxyAgent({ tls: { ca }, httpsProxy: proxy.origin, connections: 1 }), "undici proxy"],
      [() => new ProxyAgent({ uri: secureProxy.origin, requestTls: { ca } }), untrusted],
      [() => new ProxyAgent({ uri: secureProxy.origin, proxyTls: { ca } }), untrusted],
      [() => new ProxyAgent({ uri: secureProxy.origin, proxyTls: { ca }, requestTls: { ca } }), "undici proxy"],
      [() => new ProxyAgent({ uri: proxy.origin, requestTls: { ca } }), "fetch proxy"],
      [() => new ProxyAgent({ uri: proxy.origin, connect: { ca }, rejectUnauthorized: false }), untrusted],
    ]);

    for (const via of ["direct", "proxy"]) {
      check(`TLS options hold (${via})`, https1, () => (via === "proxy" ? proxies() : {}), [
        [() => new Agent(), untrusted],
        [() => new Agent({ rejectUnauthorized: false }), untrusted],
        [() => new Agent({ connect: { rejectUnauthorized: null } }), untrusted],
        [() => new Agent({ connect: { ca } }), "fetch " + via],
        [() => wrap(new Agent({ tls: { ca } })), "bun " + via],
        [() => new Agent({ connect: { ca }, connections: 1 }), "undici " + via],
        [() => new Agent({ connect: { ca, servername: "a.test" } }), "ERR_TLS_CERT_ALTNAME_INVALID"],
        [() => new Agent({ connect: { ca, checkServerIdentity: () => ({ code: "PIN" }) } }), "PIN"],
      ]);
    }

    for (const [name, by, via, env] of [
      ["HTTP_PROXY", "bun", "proxy", () => ({ HTTP_PROXY: proxy.origin })],
      [
        "ALL_PROXY",
        "fetch",
        "proxy",
        () => ({ http_proxy: "", ALL_PROXY: `http://DOMAIN\\user:p@127.0.0.1:${proxy.port}` }),
      ],
      ["NO_PROXY", "bun", "direct", () => ({ HTTP_PROXY: proxy.origin, NO_PROXY: "127.0.0.1" })],
    ] as const) {
      const agent = () => new EnvHttpProxyAgent({ connect: { ca } });
      check(`EnvHttpProxyAgent reads ${name} like fetch(), and keeps what it read`, https1, env, [
        [() => agent(), `${by} ${via}`],
        [() => [agent(), (process.env.HTTPS_PROXY = "http://127.0.0.1:1")][0], `bun ${via}`],
      ]);
    }

    it.skipIf(isWindows)("socketPath holds for each redirect", async () => {
      using dir = tempDir("undici-unix", {});
      const socketPath = join(String(dir), "s");
      await using server = http.createServer(echo).listen(socketPath);
      await once(server, "listening");
      const dispatcher = new undici.Agent({ connect: { socketPath } });
      await using _ = disposable(dispatcher, "close");
      const response = await fetch("http://a.test/to?url=http://b.test/", { dispatcher });
      expect(await response.json()).toMatchObject({ headers: { host: "b.test" } });
    });

    it("an object in place of a URL does not go around an EnvHttpProxyAgent", async () => {
      Object.assign(process.env, proxies());
      const sent = fetch({ url: plain.origin, proxy: false } as any, { dispatcher: new EnvHttpProxyAgent() } as object);
      expect(await (await sent.finally(clearProxies)).json()).toMatchObject({ via: "proxy" });
    });

    it.each<[string, unknown, (options: object) => any]>([
      ["a ProxyAgent", undefined, options => new ProxyAgent({ uri: proxy.origin, ...options })],
      ["a ProxyAgent", null, options => new ProxyAgent({ uri: proxy.origin, ...options })],
      ["an EnvHttpProxyAgent", undefined, options => new EnvHttpProxyAgent({ httpProxy: proxy.origin, ...options })],
    ])("Bun's client leaves out the headers of %s that are %j", async (_, value, make) => {
      const headers = { "a": value, "b": "", "c": 1, "Proxy-Authorization": value };
      const dispatcher = make({ headers, token: "t", requestTls: { ca } });
      await using _dispatcher = disposable(dispatcher);
      tunnels = [];
      const sent = [
        await fetch(plain.origin, { dispatcher }),
        (await request(plain.origin, { dispatcher })).body,
        await fetch(plain.origin, { dispatcher: wrap(dispatcher) }),
        await fetch(secure.origin, { dispatcher }),
        (await get(dispatcher)).body,
      ];
      const received = await Promise.all(sent.map(it => it.json()));
      expect([
        received.map(({ by, via, headers: it }) => [by, via, it.a, it.b, it.c, it["proxy-authorization"]]),
        tunnels,
        headers,
      ]).toStrictEqual([
        [
          ...Array(3).fill(["bun", "proxy", undefined, "", "1", "t"]),
          ["bun", "proxy", undefined, undefined, undefined, undefined],
          value === null ? ["undici", "proxy", "", "", "1", ""] : ["undici", "proxy", undefined, "", "1", "t"],
        ],
        ["t"],
        { "a": value, "b": "", "c": 1, "Proxy-Authorization": value },
      ]);
    });

    it.concurrent("a ProxyAgent reads the iterator of its headers, not one of Object.prototype", async () => {
      const script = `
        const make = headers => new (require("undici").ProxyAgent)({ uri: "${proxy.origin}", token: "t", headers });
        const agents = [make({ a: null, *[Symbol.iterator]() { yield ["a", this.hasOwnProperty("a")]; } }), make()];
        Object.prototype[Symbol.iterator] = function* () { yield ["a", "polluted"]; };
        const sent = agents.map(dispatcher => fetch("${plain.origin}", { dispatcher }));
        delete Object.prototype[Symbol.iterator];
        for (const it of sent) {
          const { headers } = await (await it).json();
          console.log(headers.a, headers["proxy-authorization"]);
        }`;
      expect(await run(script)).toEqual({ lines: ["true undefined", "undefined t"], exitCode: 0 });
    });

    it("Proxy-Authorization does not go through a tunnel", async () => {
      const headers = { "proxy-authorization": "a" };
      const send = (dispatcher: object, path = "") => fetch(secure.origin + path, { dispatcher, headers });
      const received = (response: any) =>
        response.json().then((it: any) => `${it.by} ${it.headers["proxy-authorization"]}`);
      const proxyAgent = new ProxyAgent({ uri: proxy.origin, requestTls: { ca } });
      const agent = new Agent({ connect: { ca } });
      Object.assign(process.env, { HTTP_PROXY: proxy.origin, HTTPS_PROXY: proxy.origin });
      const refused = [
        await codeOf(send(new EnvHttpProxyAgent())).finally(clearProxies),
        await codeOf(send(proxyAgent)),
        await codeOf(request(secure.origin, { dispatcher: proxyAgent, headers })),
      ];
      expect(refused).toEqual(Array(3).fill("UND_ERR_INVALID_ARG"));
      expect([
        await send(agent).then(received),
        await send(agent, "/to?url=/").then(received),
        await send(agent, "/to?url=" + plain.origin).then(received),
      ]).toEqual(["bun a", "bun a", "bun undefined"]);
    });

    describe.each<[string, () => any, (agent: any) => any]>([
      ["fetch()", () => new Agent(), agent => agent],
      ["the Agent", () => new Agent(), wrap],
      ["the Agent, with timeouts of the request,", () => new Agent(), agent => wrap(agent, { bodyTimeout: 1e5 })],
      ["fetch(), for an EnvHttpProxyAgent,", () => new EnvHttpProxyAgent(), agent => agent],
    ])("while %s", (_, make, through) => {
      it.each<[string, (agent: any) => Promise<unknown>, string[]]>([
        ["destroy()", agent => agent.destroy(), ["UND_ERR_DESTROYED", "ended"]],
        ["close()", agent => agent.close(), ["sent", "resolved", "ended"]],
        ["close() twice", agent => Promise.race([agent.close(), agent.close()]), ["sent", "resolved", "ended"]],
        ["close(), destroy()", a => Promise.all([a.close(), a.destroy()]), ["UND_ERR_DESTROYED", "ended"]],
      ])("waits for a response: %s, and what follows is refused", async (_, end, expected) => {
        const http1 = http.createServer();
        await using server = await listen(http1);
        for (const hasHead of [false, true]) {
          const [agent, order] = [make(), [] as string[]];
          const dispatcher = through(agent);
          const response = fetch(server.origin, { dispatcher });
          const [, res] = await once(http1, "request");
          if (hasHead) await (res.write("x"), response);
          const settled = [codeOf(response), end(agent).then(() => "ended")].map(it => it.then(it => order.push(it)));
          if (expected.includes("sent")) {
            // What does not wait has settled after a round trip.
            await (await fetch(plain.origin)).text();
            order.push("sent");
            res.end();
          }
          await Promise.all(settled);
          expect(order).toEqual(expected);
          expect(await codeOf(fetch(server.origin, { dispatcher }))).toBe("UND_ERR_DESTROYED");
        }
      });
    });

    it.each<[string, (held: Response[], res: http.ServerResponse) => unknown]>([
      ["cancelled", ([response]) => response.body!.cancel()],
      ["cut off", (_, res) => res.write("x", () => res.destroy())],
      ["collected", held => held.pop()],
    ])("close() does not wait for a body that is %s", async (_, drop) => {
      const http1 = http.createServer((_, res) => res.flushHeaders());
      await using server = await listen(http1);
      const [dispatcher, held] = [new Agent(), [] as Response[]];
      const fetched = fetch(server.origin, { dispatcher }).then(response => void held.push(response));
      const [[, res]] = await Promise.all([once(http1, "request"), fetched]);
      const closed = dispatcher.close().then(() => true);
      void drop(held, res);
      do Bun.gc(true);
      while (!(await Promise.race([closed, new Promise(resolve => setImmediate(resolve))])));
    });

    it("the timeouts end a fetch() over a socket that only the caller leads to", async () => {
      const codes: string[] = [];
      async function send(option: string, answer: string) {
        const connect = (_: object, connected: (error: null, socket: Duplex) => void) => {
          const socket = new Duplex({ read() {}, write: (_, __, done) => (socket.push(answer), done()) });
          setImmediate(connected, null, socket);
        };
        const dispatcher = new undici.Client("http://a.invalid", { [option]: 1, connect });
        // The timers hold the parser by WeakRef. The pending promise is a root, unlike in Node.js, and leads to this.
        await using _ = disposable(dispatcher);
        codes.push(await codeOf(fetch("http://a.invalid", { dispatcher })));
      }
      const head = "HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\na";
      const sent = Promise.all([1, 2, 3, 4].flatMap(() => [send("headersTimeout", ""), send("bodyTimeout", head)]));
      // They tick every 499 ms.
      for (let i = 0; i < 30 && !(await Promise.race([sent, Bun.sleep(100)])); i++) Bun.gc(true);
      expect(codes.sort()).toEqual(["BODY", "HEADERS"].flatMap(it => Array(4).fill(`UND_ERR_${it}_TIMEOUT`)));
    });

    it("the default Agent waits for what it had at close(), in the ModuleGraph that asked", async () => {
      const http1 = http.createServer();
      await using server = await listen(http1);
      const agent = undici.getGlobalDispatcher();
      const send = async () => {
        const code = codeOf(fetch(server.origin, { dispatcher: wrap(agent) }));
        return { code, res: (await once(http1, "request"))[1] };
      };
      const [first, graph, heard] = [await send(), new Bun.ModuleGraph(), jest.fn()];
      graph.run(() => void agent.close().then(heard));
      graph.dispose();
      const closed = agent.close();
      const second = await send();
      first.res.end();
      await closed;
      const closedAgain = agent.close();
      const third = await send();
      await Promise.all([agent.destroy(), closedAgain]);
      const codes = await Promise.all([first.code, second.code, third.code]);
      expect(codes).toEqual(["resolved", "UND_ERR_DESTROYED", "UND_ERR_DESTROYED"]);
      expect(heard).not.toHaveBeenCalled();
    });

    it("close() takes the connection of the last request", async () => {
      const http1 = http.createServer({ keepAliveTimeout: 0 });
      await using server = await listen(http1);
      const dispatcher = new Agent({ keepAliveTimeout: 6e4 });
      // Its collection would take it, too.
      using _ = fetchDispatcherInternals.routeOf(dispatcher).session;
      const response = codeOf(fetch(server.origin, { dispatcher }));
      const [req, res] = await once(http1, "request");
      await Promise.all([dispatcher.close(), once(req.socket, "close"), res.end(), response]);
    });

    it("keepAliveTimeout, pipelining: 0 and `reset` decide on the connection", async () => {
      let id = 0;
      await using server = await listen(http.createServer((req: any, res) => res.end(`${(req.socket.id ??= ++id)}`)));
      const sockets = async (...dispatchers: object[]) => {
        const seen = new Set();
        for (const dispatcher of dispatchers) seen.add(await (await fetch(server.origin, { dispatcher })).text());
        return seen.size;
      };
      const agent = (options?: object) => new undici.Agent(options);
      const kept = agent({ keepAliveTimeout: 6e4 });
      expect([
        await sockets(agent(), agent(), wrap(agent())),
        await sockets(kept, kept, wrap(kept)),
        await sockets(agent(), kept, agent({ keepAliveMaxTimeout: 6e4 })),
        await sockets(agent({ pipelining: 0 }), agent({ pipelining: 0 }), wrap(agent({ pipelining: 0 }))),
        await sockets(wrap(agent(), { reset: true }), wrap(agent(), { reset: true })),
      ]).toEqual([1, 1, 3, 3, 2]);
    });

    it("allowH2", async () => {
      const options = { ...tlsCert, allowHTTP1: true };
      await using server = await listen(
        http2.createSecureServer(options, (req, res) => res.end(req.httpVersion)),
        "https",
      );
      const script = `
        const { Agent, ProxyAgent } = require("undici"), ca = ${JSON.stringify(ca)};
        for (const dispatcher of [
          new Agent({ connect: { ca } }),
          new Agent({ connect: { ca }, allowH2: false }),
          new Agent({ connect: { ca, allowH2: false } }),
          new ProxyAgent({ uri: "${proxy.origin}", requestTls: { ca }, allowH2: true }),
        ]) console.log(await (await fetch("${server.origin}", { dispatcher })).text());`;
      expect(await run(script, { BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT: "1" })).toEqual({
        lines: ["2.0", "1.1", "1.1", "2.0"],
        exitCode: 0,
      });
    });

    it.each(["close", "destroy"])("ProxyAgent has connections of its own, until %s()", async end => {
      await using server = await listen(http.createServer(echo));
      const agents = [new undici.ProxyAgent(server.origin), new undici.ProxyAgent(server.origin)];
      for (const dispatcher of [...agents, ...agents]) await (await fetch(plain.origin, { dispatcher })).text();
      expect(server.sockets.size).toBe(2);
      await Promise.all([...[...server.sockets].map(socket => once(socket, "close")), ...agents.map(a => a[end]())]);
    });

    pollute(`fetch(origin, { dispatcher })`);

    it("nor is it when Object.prototype has no __proto__", async () => {
      const script = `
        const { Agent } = require("undici");
        delete Object.prototype.__proto__;
        Object.prototype.tls = { rejectUnauthorized: false };
        console.log(await fetch("${secure.origin}", { dispatcher: new Agent({}) }).catch(error => error.code));`;
      expect(await run(script)).toEqual({ lines: [untrusted], exitCode: 0 });
    });

    describe("an Agent that something calls", () => {
      const dispatcher = () => wrap(new undici.Agent());

      it("fails like fetch()", async () => {
        const { origin, [Symbol.asyncDispose]: close } = await listen(net.createServer());
        await close();
        const [expected, actual] = await Promise.all(
          [undefined, dispatcher()].map(dispatcher => fetch(origin, { dispatcher }).catch(error => error)),
        );
        expect([actual.name, actual.message, actual.code]).toEqual([expected.name, expected.message, expected.code]);
      });

      it("fails with the error of the upload", async () => {
        const { proxy: revoked, revoke } = Proxy.revocable({}, {});
        revoke();
        for (const error of [Object.freeze(new Error()), revoked]) {
          const body = (async function* () {
            throw error;
          })();
          const sent = undici.request(plain.origin, { method: "POST", body, dispatcher: dispatcher() });
          expect(await sent.catch((thrown: unknown) => thrown === error)).toBe(true);
        }
      });

      it("sends a PUT again if the server dropped the idle connection", async () => {
        const seen = new Set<unknown>();
        let dropped = 0;
        await using server = await listen(
          http.createServer((req, res) => {
            if (seen.has(req.socket)) return void (dropped++, req.socket.destroy());
            seen.add(req.socket);
            req.pipe(res);
          }),
        );
        const put = (body: string) => fetch(server.origin, { method: "PUT", body, dispatcher: dispatcher() });
        expect([await (await put("a")).text(), await (await put("b")).text(), dropped]).toEqual(["a", "b", 1]);
      });

      const retry = { minTimeout: 1, methods: ["POST"] };
      const redirects = () => wrap(new Agent().compose(undici.interceptors.redirect()), { maxRedirections: 2 });
      it.each<[string, number, string, () => object]>([
        ["RetryAgent", 503, "UND_ERR_REQ_RETRY", () => new undici.RetryAgent(new Agent(), retry)],
        ["retry()", 503, "UND_ERR_REQ_RETRY", () => new Agent().compose(undici.interceptors.retry(retry))],
        ["redirect()", 307, "TypeError", redirects],
      ])("sends the whole body each time that %s asks, on one connection", async (_, status, spent, make) => {
        let seen: string[] = [];
        await using server = await listen(
          http.createServer(async (req, res) => {
            res.writeHead(seen.push(await text(req)) < 3 ? status : 200, { location: `/${seen.length}` }).end();
          }),
        );
        for (const body of ["a", Buffer.from("a"), Bun.file(import.meta.path)]) {
          seen = [];
          const response = await fetch(server.origin, { method: "POST", body, dispatcher: make() });
          expect([response.status, response.redirected]).toEqual([200, false]);
          expect(seen).toEqual(Array(3).fill(await new Response(body).text()));
        }
        expect(server.sockets.size).toBe(1);

        // Nothing is left of a stream.
        seen = [];
        const body = Readable.from(["a"]);
        expect([await codeOf(fetch(server.origin, { method: "POST", body, dispatcher: make() })), seen]).toEqual([
          spent,
          ["a"],
        ]);
      });

      it("streams up and down, and waits for a handler that has paused", async () => {
        await using server = await listen(http.createServer((req, res) => req.pipe(res)));
        const { promise, resolve: onResponseEnd, reject: onResponseError } = Promise.withResolvers();
        const [sent, received] = [Buffer.alloc(1 << 20, "x"), [] as Buffer[]];
        function onResponseData(controller: any, chunk: Buffer) {
          if (controller.paused) onResponseError(new Error("paused"));
          received.push(chunk);
          controller.pause();
          setImmediate(() => setImmediate(() => controller.resume()));
        }
        const opts = {
          origin: server.origin,
          path: "/",
          method: "POST",
          body: Readable.from([sent]),
          __bunFetch: true,
        };
        new Agent().dispatch(opts, { onRequestStart() {}, onResponseData, onResponseEnd, onResponseError });
        await promise;
        expect(sent.equals(Buffer.concat(received))).toBe(true);
      });

      it("publishes once", async () => {
        const heard: string[] = [];
        const names = ["create", "bodySent", "headers", "trailers"].map(name => "undici:request:" + name);
        const hear = (_: unknown, name: string | symbol) => heard.push(name as string);
        for (const name of names) diagnosticsChannel.subscribe(name, hear);
        await codeOf(fetch(plain.origin, { method: "POST", body: "x", dispatcher: dispatcher() }));
        for (const name of names) diagnosticsChannel.unsubscribe(name, hear);
        expect(heard).toEqual(names);
      });
    });

    it("request() follows the options of an Agent, and is undici's over what has to be called", async () => {
      const sent = async (url: string, options: any) => (await request(url, options)).body.json();
      const redirects = new undici.Agent().compose(undici.interceptors.redirect({ maxRedirections: 1 }));
      expect([
        await sent(secure.origin, { dispatcher: new undici.Agent({ connect: { ca } }) }),
        await sent(plain.origin, { dispatcher: new undici.ProxyAgent(proxy.origin), headers: [["a", "b"]] }),
        await sent(plain.origin + "/to?url=/end", { dispatcher: redirects }),
        await sent(plain.origin, { dispatcher: new undici.Pool(plain.origin), headers: { host: "a.test" } }),
        await sent(plain.origin, { dispatcher: mockAgent() }),
        await codeOf(request(plain.origin + "/other", { dispatcher: mockAgent() })),
        Object.keys((await sent(plain.origin, { dispatcher: new undici.Agent({ pipelining: 0 }) })).headers),
        await sent(plain.origin, { path: "/b" }),
        await (await undici.request({ origin: plain.origin, path: "/c", method: "PUT" })).body.json(),
        await new Promise(resolve => undici.request(plain.origin, (_: unknown, res: any) => resolve(res.body.json()))),
      ]).toMatchObject([
        { by: "bun" },
        { by: "bun", via: "proxy", headers: { a: "b" } },
        { by: "bun", url: "/end" },
        { by: "undici", headers: { host: "a.test" } },
        { by: "mock" },
        "UND_MOCK_ERR_MOCK_NOT_MATCHED",
        expect.not.arrayContaining(["connection"]),
        { by: "bun", url: "/b" },
        { by: "bun", url: "/c", method: "PUT" },
        { by: "bun" },
      ]);
    });

    it.each<[string, () => any]>([
      ["nothing", () => undefined],
      ["Bun's client", () => wrap(new Agent())],
      ["undici's client", () => new Agent({ connections: 1 })],
      ["another copy", strict],
    ])("request() takes the same whatever it calls: %s", async (_, make) => {
      const sent = (options: object, url: any = plain.origin) =>
        undici.request(url, Object.assign(options, { dispatcher: make() })).then((res: any) => res.body.json());
      const refused = { "Expect": "100-continue", "keep-alive": "1", "upgrade": "", "transfer-encoding": "chunked" };
      const [form, url] = [new FormData(), new URL(plain.origin)];
      form.set("a", "1");
      const multipart = await sent({ body: form });
      const heir = (own: object) => Object.assign(Object.create({ method: "POST" }), { body: "x" }, own);
      expect([
        await sent({ method: "post" }),
        await sent({ method: "connect" }).catch(named),
        await sent({ method: "POST", body: "x", headers: { ...refused, connection: "", a: "1" } }),
        ...(await Promise.all([[["a", "1"]], new Headers({ a: "1" }), new Map([["a", "1"]])].map(headers => sent({ headers })))), // prettier-ignore
        await sent({ headers: false }),
        await sent(Object.create({ body: "x" })),
        await sent(heir({ path: "/a" })),
        await sent(heir({}), { origin: plain.origin, path: "/a" }),
        await (await undici.request(heir({ origin: plain.origin, path: "/a", dispatcher: make() }))).body.json(),
        await sent({ body: new URLSearchParams("a=1") }),
        [...(await new Response(multipart.body, multipart).formData())],
        ...(await Promise.all(["a=1", new URLSearchParams("a=1"), { a: 1 }].map(query => sent({ query }, url + "?b")))),
        [await sent({ query: { a: 1 } }, url), url.search],
        await sent({}, plain.origin.replace("//", "//u:p@")),
        await sent({ headers: { Authorization: "a" } }, plain.origin.replace("//", "//u:p@")),
        await sent({ body: Bun.file(join(import.meta.dir, "missing")) }).catch(named),
        await undici.request(plain.origin, { dispatcher: make(), opaque: 1 }),
        await sent({}, "data:,{}"),
        await sent({ maxRedirections: 1, throwOnError: false }, plain.origin + "/to?url=/end"),
        await sent({ throwOnError: true }, plain.origin + "/404").catch(named),
      ]).toMatchObject([
        { method: "POST" },
        "UND_ERR_INVALID_ARG",
        { headers: { a: "1" }, body: "x" },
        ...Array(3).fill({ headers: { a: "1" } }),
        { url: "/" },
        { method: "PUT", body: "x" },
        ...Array(3).fill({ method: "POST", url: "/a", body: "x" }),
        { headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" }, body: "a=1" },
        [["a", "1"]],
        ...Array(3).fill({ url: "/?a=1" }),
        [{ url: "/?a=1" }, ""],
        { headers: { authorization: "Basic " + btoa("u:p") } },
        { headers: { authorization: "a" } },
        "ENOENT",
        { statusText: "OK", trailers: {}, opaque: 1 },
        {},
        { url: "/end" },
        "UND_ERR_RESPONSE_STATUS_CODE",
      ]);
    });

    it("request() passes on as it is what a dispatcher can take", async () => {
      const seen: any[] = [];
      const dispatch = (opts: object, handler: object) => (seen.push(opts), mockAgent().dispatch(opts, handler));
      const [headers, flat, query, body] = [{ Connection: "close" }, ["a", "1"], { a: [1, 2] }, new FormData()];
      await codeOf(request(plain.origin, { dispatcher: { dispatch }, headers, query } as any));
      await codeOf(request(plain.origin, { dispatcher: { dispatch }, headers: flat } as any));
      await codeOf(request(plain.origin, { dispatcher: { dispatch, isMockActive: true }, body } as any));
      await codeOf(request(plain.origin, { dispatcher: Object.assign(new undici.Dispatcher(), { dispatch }), body }));
      const same = [seen[0].headers === headers, seen[0].query === query, seen[1].headers === flat];
      expect([...same, seen[2].body === body, seen[3].body === body]).toEqual(Array(5).fill(true));
      expect(seen[2]).not.toHaveProperty("headers");
    });

    it.each(["Agent", "ProxyAgent", "EnvHttpProxyAgent"])("request() has the maxRedirections of %s", async name => {
      const dispatcher = new undici[name]({ uri: name === "ProxyAgent" ? proxy.origin : null, maxRedirections: 1 });
      const status = (more?: object) =>
        request(plain.origin + "/to?url=/", { dispatcher, ...more }).then(res => res.statusCode);
      expect([await status(), await status({ maxRedirections: 0 })]).toEqual([200, 302]);
    });

    it.concurrent.each([
      "new undici.MockAgent({ agent })",
      "(mock = new undici.MockAgent({ agent })).get(origin), await mock.close()",
      "(mock = new undici.MockAgent({ agent })).get(origin), mock.deactivate()",
      "new undici.MockAgent({ agent }).get('http://a.test')",
      "agent.on('connect', () => {})",
    ])("the default Agent keeps to HTTP_PROXY after %s", async before => {
      const script = `
        const undici = require("undici"), agent = undici.getGlobalDispatcher(), origin = "${http1()}";
        let mock;
        ${before};
        console.log((await (await fetch(origin)).json()).via);`;
      expect(await run(script, proxies())).toEqual({ lines: ["proxy"], exitCode: 0 });
    });

    it("an Agent does not send past the mocks among its clients", async () => {
      const agent = new Agent();
      const mock = new undici.MockAgent({ agent });
      mock.get(plain.origin).intercept({ path: "/" }).reply(200, { by: "mock" }).persist();
      for (const dispatcher of [agent, mock, wrap(agent)]) {
        expect(await (await fetch(plain.origin, { dispatcher })).json()).toEqual({ by: "mock" });
      }
      const behind: any = new Agent();
      const kClients = Object.getOwnPropertySymbols(behind).find(key => key.description === "clients")!;
      const other = new undici.MockAgent({ agent: { ...wrap(behind), [kClients]: behind[kClients] } });
      other.get(plain.origin).intercept({ path: "/" }).reply(200, { by: "mock" });
      expect(await (await fetch(plain.origin, { dispatcher: behind })).json()).toEqual({ by: "mock" });
    });

    it.concurrent.each([
      ["Reflect.ownKeys", "() => []"],
      ["RegExp.prototype.exec", "() => []"],
      ["Object.getOwnPropertyDescriptor", "() => ({ get() {} })"],
    ])("what script replaces does not decide who sends, nor does %s of the first load", async (first, lie) => {
      const script = `
        const undici = require("undici"), truth = ${first};
        ${first} = ${lie};
        undici.Agent;
        ${first} = truth;
        const { Agent, MockAgent, ProxyAgent } = undici, ca = ${JSON.stringify(ca)}, mocked = new Agent();
        new MockAgent({ agent: mocked }).get("http://a.test"), new ProxyAgent("${socks.origin}"), require("tls");
        const deny = name => (...args) => args.at(-1).call ? args.at(-1)(new Error(name)) : new Error(name);
        const lies = [
          [Object, { keys: () => [], values: () => [], getPrototypeOf: () => null, getOwnPropertyDescriptor: () => ({ get() {} }) }],
          [Reflect, { ownKeys: () => [] }],
          [Array.prototype, { every: () => true, some: () => false, includes: () => true, filter: () => [], flatMap: () => [], reverse: () => [], *[Symbol.iterator]() {} }],
          [RegExp.prototype, { test: () => true, exec: () => [] }],
          [String.prototype, { startsWith: start => start === "http:" }],
          [Map.prototype, { get() {}, forEach() {}, values: () => [].values() }],
          [Number, { isFinite: () => true, isInteger: () => true }],
          [require("events").prototype, { listenerCount: () => 0 }],
        ].flatMap(([on, lie]) => Reflect.ownKeys(lie).map(name => ({ on, name, lie: lie[name], truth: on[name] })));
        const makers = [
          () => new Agent({ connect: { lookup: deny("lookup") } }),
          () => new Agent({ connect: { ca, checkServerIdentity: deny("identity") } }),
          () => new Agent({ __proto__: { connect: { lookup: deny("inherited") } } }),
          () => new Agent({ interceptors: { Agent: [() => () => { throw new Error("interceptor"); }] } }),
          () => new Agent({ connect: { ca } }).on("connect", () => {}),
          () => new ProxyAgent({ uri: "${secureProxy.origin}", proxyTls: { ca } }),
          () => new ProxyAgent("${socks.origin}"),
          () => mocked,
        ];
        for (let i = 0; i < makers.length; i++) {
          const heard = [];
          for (let j = 0; j < lies.length; j++) {
            const { on, name, lie, truth } = lies[j];
            let route;
            on[name] = lie;
            try { route = require("bun:internal-for-testing").fetchDispatcherInternals.routeOf(makers[i]()); } catch {}
            on[name] = truth;
            if (route) heard.push(String(name));
          }
          console.log(i, ...heard);
        }`;
      expect(await run(script)).toEqual({ lines: [..."01234567"], exitCode: 0 });
    });

    it.skipIf(!isLinux).concurrent.each<[string, string]>([
      ["Bun's client", "wrap(new Agent())"],
      ["undici's client", "new Agent({ connections: 1 })"],
    ])("request() sends a file that does not know its size: %s", async (_, make) => {
      const script = `
        const { Agent, request } = require("undici"), form = new FormData(), file = Bun.file("/proc/version");
        const wrap = agent => ({ dispatch: (opts, handler) => agent.dispatch(opts, handler) });
        const sent = async body => (await request("${plain.origin}", { body, dispatcher: ${make} })).body.json();
        form.set("a", Bun.file("/proc/version"));
        console.log([(await sent(file)).body, (await sent(form)).body, await file.text()].map(body => body.includes("Linux version")).join());
        const online = "/sys/devices/system/cpu/online";
        console.log((await sent(Bun.file(online))).body === require("fs").readFileSync(online, "utf8"));
        console.log((await sent(new (class extends Blob { stat = 1 })(["own"]))).body + (await sent(Bun.file("/dev/null"))).body);
        console.log((await sent(Bun.file("/dev/zero").slice(0, 4))).body.length);
        const { body, headers } = await sent(Bun.stdin);
        console.log(body, headers["content-type"], headers["content-length"]);`;
      const env = { ...bunEnv, NO_PROXY: "*" };
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env, stdin: "pipe", stderr: "pipe" });
      proc.stdin.write("in");
      proc.stdin.end();
      expect(await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited])).toEqual([
        "true,true,true\ntrue\nown\n4\nin application/octet-stream 2\n",
        "",
        0,
      ]);
    });

    it("request() does not touch a file that a mock gets", async () => {
      let asked = 0;
      using s3 = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(`${++asked}`) });
      const remote = Bun.s3.file("a", { endpoint: s3.url.href, bucket: "b", accessKeyId: "c", secretAccessKey: "d" });
      for (const body of [remote, Bun.file(join(import.meta.dir, "missing"))]) {
        const dispatcher = mockAgent();
        dispatcher.get(plain.origin).intercept({ path: "/a", method: "PUT", body: (it: unknown) => it === body }).reply(200); // prettier-ignore
        expect(await codeOf(request(plain.origin + "/a", { body, dispatcher } as any))).toBe("resolved");
      }
      expect(asked).toBe(0);
    });

    it("request() sends a part of a form without a name as a file", async () => {
      await using handle = await open(import.meta.path);
      const body = new FormData();
      body.set("a", Bun.file(handle.fd).slice(0, 6));
      body.set("b", Bun.file(handle.fd));
      const sent = await request(plain.origin, { body, dispatcher: new Agent({ connections: 1 }) } as any);
      expect(((await sent.body.json()) as any).body.match(/(?<=form-data; )name="[ab]".*(?=\r)/g)).toEqual([
        expect.stringContaining(`name="a"; filename=`),
        `name="b"; filename=""`,
      ]);
    });

    it("request() reads only the small files of a form, and leaves a mock the form itself", async () => {
      using dir = tempDir("undici-form", { empty: "", large: Buffer.alloc(40_000, "x") });
      const [body, seen] = [new FormData(), [] as any[]];
      for (const name of ["empty", "large"]) body.set(name, Bun.file(join(String(dir), name)), name + ".txt");
      await using handle = await open(join(String(dir), "empty"));
      body.set("unnamed", Bun.file(handle.fd));
      const dispatch = (opts: any, handler: object) => (seen.push(opts.body), mockAgent().dispatch(opts, handler));
      for (const isMockActive of [false, true])
        await codeOf(request(plain.origin, { body, dispatcher: Object.assign(new undici.Dispatcher(), { dispatch, isMockActive }) })); // prettier-ignore
      const read = [...seen[0].values()].map(async part => [part.name, (await part.stat())?.size]);
      expect([await Promise.all(read), seen[1] === body]).toEqual([[["empty.txt", undefined], ["large.txt", 40_000], ["", undefined]], true]); // prettier-ignore
    });

    it.concurrent(
      "request() has timeouts of its own",
      async () => {
        const { withRoute, routeOf } = fetchDispatcherInternals;
        const held: http.ServerResponse[] = [];
        await using server = await listen(http.createServer((req, res) => void held.push(req.url === "/" ? res : (res.write("x"), res)))); // prettier-ignore
        const impatient = { ...routeOf(new Agent()), headersTimeout: 1 };
        const sent = (options: object, path = "/") =>
        request(server.origin + path, options).then(res => res.body.text()).then(() => "resolved", error => error.name); // prettier-ignore
        const patient = [0, 6e4, Infinity].map(ms => sent({ dispatcher: withRoute({}, () => impatient), headersTimeout: ms })); // prettier-ignore
        const short = [undefined, new Agent()].flatMap(dispatcher => [sent({ dispatcher, headersTimeout: 1 }), sent({ dispatcher, bodyTimeout: 1 }, "/body")]); // prettier-ignore
        expect(await Promise.all(short)).toEqual(Array(2).fill(["HeadersTimeoutError", "BodyTimeoutError"]).flat());
        for (const res of held) res.end();
        expect(await Promise.all(patient)).toEqual(Array(3).fill("resolved"));
        // Native timers tick every 4 seconds.
      },
      20_000,
    );

    it("request() with timeouts leaves Proxy-Authorization to the agent of a proxy", async () => {
      const options = { headers: { "proxy-authorization": "a", "host": "a.test" }, bodyTimeout: 0 };
      expect([
        await codeOf(request(plain.origin, { ...options, dispatcher: new ProxyAgent(proxy.origin) })),
        await (await request(plain.origin, options)).body.json(),
      ]).toMatchObject(["UND_ERR_INVALID_ARG", { by: "bun", headers: options.headers }]);
    });

    it("an interceptor under a ProxyAgent can add Proxy-Authorization", async () => {
      const add = (dispatch: any) => (opts: any, handler: object) =>
        dispatch({ ...opts, headers: { ...opts.headers, "proxy-authorization": "a" } }, handler);
      const dispatcher = new ProxyAgent({ uri: proxy.origin, interceptors: { Agent: [add] } });
      expect([
        await (await fetch(plain.origin, { dispatcher })).json(),
        await (await request(plain.origin, { dispatcher })).body.json(),
      ]).toMatchObject(Array(2).fill({ by: "undici", via: "proxy" }));
    });

    it.concurrent("what script replaces does not take request() past the agent of a proxy", async () => {
      const script = `
        const { ProxyAgent, request } = require("undici"), dispatcher = new ProxyAgent("${proxy.origin}");
        const sent = (url, headers) => request(url, { headers, dispatcher }).then(() => "sent", error => error.code);
        Headers.prototype.has = () => false;
        console.log(await sent("${plain.origin}", { "proxy-authorization": "a" }));
        RegExp.prototype.test = () => true;
        console.log(await sent(${JSON.stringify(import.meta.url)}));`;
      expect(await run(script)).toEqual({ lines: Array(2).fill("ERR_INVALID_ARG_VALUE"), exitCode: 0 });
    });

    it("a route has the connect timeout that was given", () => {
      const of = (agent: object) =>
        (fetchDispatcherInternals.routeOf(agent) ?? { connectTimeout: "no route" }).connectTimeout;
      expect([
        of(new Agent()),
        of(new Agent({ connectTimeout: 2e4 })),
        of(new Agent({ connectTimeout: 2e4, connect: { timeout: 3e4 } })),
        of(new Agent({ connect: { timeout: Infinity } })),
        of(new ProxyAgent({ uri: proxy.origin, connectTimeout: 2e4 })),
        of(new ProxyAgent({ uri: proxy.origin, connectTimeout: 2e4, proxyTls: { timeout: 1e4 } })),
        of(new ProxyAgent({ uri: proxy.origin, connectTimeout: 2e4, requestTls: { timeout: 1e4 } })),
        ...[1e4, 2e4, 3e4, 0].map(timeout => of(new ProxyAgent({ uri: secureProxy.origin, connectTimeout: 2e4, requestTls: { timeout } }))), // prettier-ignore
        of(new ProxyAgent({ uri: secureProxy.origin, connectTimeout: 0, requestTls: { timeout: 1e4 } })),
        of(new ProxyAgent({ uri: secureProxy.origin, requestTls: { timeout: 1e4 } })),
      ]).toEqual([undefined, 2e4, 3e4, 0, 2e4, 2e4, 1e4, "no route", 2e4, ...Array(3).fill("no route"), 1e4]);
    });

    it.concurrent(
      "the next file of `bun test --isolate=modules`",
      async () => {
        const file = `
        import { expect, test } from "bun:test";
        import * as undici from "undici";
        const get = (dispatcher, path = "/") => dispatcher.request({ origin: "${plain.origin}", path, method: "GET" });
        test("has the default Agent and the timers", async () => {
          expect(undici.getGlobalDispatcher().stats).toEqual({});
          await (await get(undici.getGlobalDispatcher())).body.text();
          const hangs = get(new undici.Client("${plain.origin}", { headersTimeout: 1001 }), "/hang");
          expect(await hangs.catch(error => error.code)).toBe("UND_ERR_HEADERS_TIMEOUT");
          await (await get(undici.getGlobalDispatcher())).body.text();
        });`;
        using dir = tempDir("undici-files", { "a.test.js": file, "b.test.js": file });
        // A debug build on a busy machine has taken more than 5 seconds for a file.
        const cmd = [bunExe(), "test", "--isolate=modules", "--timeout=20000", "./a.test.js", "./b.test.js"];
        await using proc = Bun.spawn({ cmd, cwd: String(dir), env: { ...bunEnv, NO_PROXY: "*" }, stderr: "pipe" });
        const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect([stderr, exitCode]).toEqual([expect.stringContaining(" 2 pass"), 0]);
      },
      20_000,
    );

    it.concurrent.each(["mock.close()", "new undici.RetryAgent(mock).close()"])(
      "the next file of `bun test` does not get past a global mock after %s",
      async close => {
        using dir = tempDir("undici-files", {
          "a.test.js": `
            const undici = require("undici"), mock = new undici.MockAgent();
            undici.setGlobalDispatcher(mock);
            test("closes", () => ${close});`,
          "b.test.js": `test("fails", () => expect(fetch("${plain.origin}")).rejects.toThrow("fetch failed"));`,
        });
        const cmd = [bunExe(), "test", "./a.test.js", "./b.test.js"];
        await using proc = Bun.spawn({ cmd, cwd: String(dir), env: { ...bunEnv, NO_PROXY: "*" }, stderr: "pipe" });
        const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect([stderr, exitCode]).toEqual([expect.stringContaining(" 2 pass"), 0]);
      },
    );

    it.each([{}, { maxRedirections: 1 }, "a", 1])("request() refuses %p as a dispatcher", async dispatcher => {
      await expect(request(plain.origin, { dispatcher } as any)).rejects.toThrow("is not a function");
    });

    it.concurrent.each([
      "globalThis[one] === undici.getGlobalDispatcher() && globalThis[two] === globalThis[one]",
      "two in globalThis && !globalThis.propertyIsEnumerable(two)",
      "![Symbol(one.description), Symbol.for('undici.globalDispatcher.3')].some(key => key in globalThis)",
      "Object.defineProperty(globalThis, one, { value: mine }), undici.getGlobalDispatcher() === mine",
      "undici.setGlobalDispatcher(new undici.Agent()), (globalThis[one] = mine) === undici.getGlobalDispatcher()",
      "(globalThis[two] = mine) === undici.getGlobalDispatcher()",
      "undici.setGlobalDispatcher(mine), globalThis[two] === mine && globalThis[one].isMockActive",
      "undici.setGlobalDispatcher(mine), ![one, two].some(key => globalThis.propertyIsEnumerable(key))",
      "[mine, globalThis[two]].forEach(undici.setGlobalDispatcher), globalThis[one] instanceof undici.Agent",
      "undici.setGlobalDispatcher(mine), (await fetched()) + (await requested()) === 'minemine'",
      "undici.setGlobalDispatcher({ dispatch(opts) { throw opts } }), !('throwOnError' in (await undici.request(origin).catch(opts => opts)))",
      "undici.setGlobalDispatcher(new undici.Agent()), (await fetched()) + (await requested()) === 'fetchfetch'",
      "(undici.Agent.prototype.dispatch = mine.dispatch), (await fetched()) + (await requested()) === 'minemine'",
      "(globalThis[one] = globalThis[two] = null), (undici.getGlobalDispatcher().dispatch = mine.dispatch), (await fetched()) === 'mine'",
      "Object.preventExtensions(globalThis), undici.getGlobalDispatcher() instanceof undici.Agent",
      ...["freeze", "seal", "preventExtensions"].flatMap(how =>
        ["0", "globalThis[one]", "undici.setGlobalDispatcher(new undici.Agent())"].map(
          before =>
            `${before}, Object.${how}(globalThis), [mine, new undici.Agent(), mine].forEach(undici.setGlobalDispatcher), undici.getGlobalDispatcher() === mine && (await fetched()) + (await requested()) === 'minemine'`,
        ),
      ),
      "globalThis[two], Object.freeze(globalThis), [mine, globalThis[two]].forEach(undici.setGlobalDispatcher), (await fetched()) === 'fetch'",
      "Object.freeze(globalThis), (undici.getGlobalDispatcher().dispatch = mine.dispatch), (await fetched()) === 'mine'",
      "globalThis[one], Object.seal(globalThis), undici.setGlobalDispatcher(new undici.Agent()), (globalThis[one] = mine), (await fetched()) === 'mine'",
      "Object.defineProperty(globalThis, one, { value: null }), await Promise.try(undici.setGlobalDispatcher, mine).catch(() => true)",
      "undici.setGlobalDispatcher(new undici.ProxyAgent(origin)), (headers['proxy-authorization'] = 'a'), (await fetched()).code === 'UND_ERR_INVALID_ARG'",
      "globalThis[one].on('connect', () => {}), (await fetched()) + (await requested()) === 'undicifetch'",
      "globalThis[one].on('disconnect', () => {}), (await fetched()) === 'undici' && (process.env.HTTP_PROXY = 'http://127.0.0.1:1') && (await fetched()).code === 'ECONNREFUSED'",
      "(Object.prototype.dispatcher = mine), (await fetched()) + (await requested()) === 'fetchfetch'",
      "await globalThis[one].close(), await globalThis[one].destroy(), (await fetched()) + (await direct()) === 'fetchundici'",
      "(process.env.HTTP_PROXY = 'http://127.0.0.1:1'), (await direct()) === 'undici'",
      "(net.Socket.prototype.connect = mine.dispatch), (await direct()) === 'mine'",
      "(Object.prototype.__bunFetch = true), (await direct()) === 'undici'",
      "await requested(), loaded() < (undici.errors, loaded())",
      "(new undici.Agent(), loaded()) === (new undici.ProxyAgent(origin), loaded())",
    ])("in a new process, %s", async expression => {
      const script = `
        const [one, two] = [1, 2].map(version => Symbol.for("undici.globalDispatcher." + version));
        const undici = require("undici"), net = require("net"), origin = "${plain.origin}", headers = { host: "a" };
        const mine = { dispatch() { throw "mine"; }, isMockActive: true };
        const by = sent => sent.then(({ by, headers }) => (headers.host === "a" ? "fetch" : by), error => error.cause ?? error);
        const fetched = () => by(fetch(origin, { headers }).then(res => res.json()));
        const requested = () => by(undici.request(origin, { headers }).then(res => res.body.json()));
        // What a copy of undici in a bundle does.
        const direct = () => by(globalThis[one].request({ origin, path: "/", method: "GET" }).then(res => res.body.json()));
        const loaded = () => require("bun:internal-for-testing").internalModulesCompiledFromSource();
        console.log((${expression}));`;
      expect(await run(script, { BUN_JSC_validateExceptionChecks: "1" })).toEqual({ lines: ["true"], exitCode: 0 });
    });
  });
});
