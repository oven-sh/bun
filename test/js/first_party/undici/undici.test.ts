import { afterAll, beforeAll, describe, expect, it, jest } from "bun:test";
import { bunEnv, bunExe, tls as harnessTls, isLinux, isWindows, tempDir } from "harness";
import { AsyncLocalStorage } from "node:async_hooks";
import diagnosticsChannel from "node:diagnostics_channel";
import dns from "node:dns";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import http2 from "node:http2";
import https from "node:https";
import net from "node:net";
import { join } from "node:path";
import { Readable } from "node:stream";
import * as undici from "undici";
// @ts-ignore undici 5's types don't declare ping()
import { ping, request, errors as undiciErrors, fetch as undiciFetch, WebSocket as UndiciWebSocket } from "undici";

import { createServer } from "../../../http-test-server";
import {
  type AdversarialProxy,
  clearProxyEnv,
  createAdversarialProxy,
  deadPort,
  proxyFreeEnv,
  restoreProxyEnv,
} from "../../bun/http/proxy-stress-helpers";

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
  // undici 5's types declare neither `interceptors.decompress` nor `compose()`.
  const { interceptors, Agent, Dispatcher, EnvHttpProxyAgent, RetryAgent, getGlobalDispatcher, fetch } = undici as any;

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
  // @todoist/comms-sdk 7.2.0 and @todoist/twist-sdk 4.0.0.
  it("@todoist/sdk: a callable interceptors.decompress means that agent.compose(decompress) works", async () => {
    const agent = new EnvHttpProxyAgent({ keepAliveTimeout: 1, keepAliveMaxTimeout: 1 });
    const transport =
      typeof interceptors.decompress !== "function"
        ? { dispatcher: agent, fetch: undefined }
        : { dispatcher: agent.compose(interceptors.decompress()), fetch };
    expect(transport.fetch).toBe(fetch);

    await using server = serve();
    const response = await transport.fetch(`http://127.0.0.1:${server.port}/`, { dispatcher: transport.dispatcher });
    expect(await response.json()).toEqual({ host: `127.0.0.1:${server.port}` });
  });

  // get-it 9.8.0 dist/createNodeFetch-*.js, preserveHost(). Bun's `fetch` sends the Host header of the
  // request, so the request is right with or without the interceptor.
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

  // @workflow/world-vercel 5.10.1 dist/http-client.js:899-901 and :959-963, @undefineds.co/xpod 0.4.37
  // dist/runtime/compat/ensureBunUndiciCompat.js:36, @todoist/sdk-core 0.1.2 dist/transport.js:63-72.
  // Each one keeps its own path for Bun while these are not functions.
  it("probes for an undici that runs interceptors stay false", () => {
    expect({
      "new Agent().compose": typeof new Agent().compose,
      "new RetryAgent(new Agent()).compose": typeof new RetryAgent(new Agent()).compose,
      "Agent.prototype.compose": typeof Agent.prototype.compose,
      "Dispatcher.prototype.compose": typeof Dispatcher.prototype.compose,
      "new EnvHttpProxyAgent().dispatch": typeof new EnvHttpProxyAgent().dispatch,
    }).toEqual({
      "new Agent().compose": "undefined",
      "new RetryAgent(new Agent()).compose": "undefined",
      "Agent.prototype.compose": "undefined",
      "Dispatcher.prototype.compose": "undefined",
      "new EnvHttpProxyAgent().dispatch": "undefined",
    });
  });

  it("EnvHttpProxyAgent.compose() returns the agent and applies no interceptor", () => {
    const agent = new EnvHttpProxyAgent();
    let applied = 0;
    const interceptor = (dispatch: Function) => {
      applied++;
      return dispatch;
    };
    expect(agent.compose()).toBe(agent);
    expect(agent.compose(interceptor, interceptors.decompress())).toBe(agent);
    expect(agent.compose([interceptor]).compose(interceptor)).toBe(agent);
    expect(applied).toBe(0);
  });

  // jsdom applies its interceptors for each request: interceptor(nextDispatch)(opts, handler).
  it("interceptors.decompress() throws when a dispatcher applies it", () => {
    expect(() => interceptors.decompress()(() => true)).toThrow("This function is not yet implemented in Bun");
  });

  // @undefineds.co/xpod 0.4.37 installs the cache interceptor of the undici package with
  // `builtin.interceptors.cache ??= ...`. A key that exists here takes the place of that one.
  it("interceptors has no key for an interceptor that the built-in lacks", () => {
    expect(Object.keys(interceptors)).toEqual(["redirect", "retry", "dump", "decompress"]);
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

describe("dispatcher", () => {
  // undici 5's types lack some of these, and `fetch` has no `dispatcher` in Bun's.
  const { Agent, BalancedPool, Client, EnvHttpProxyAgent, Pool, ProxyAgent, RetryAgent, buildConnector } =
    undici as any;
  const globalFetch = fetch as (input: string | Request, init?: object) => Promise<Response>;
  const RequestWith = Request as new (input: string | Request, init?: object) => Request;

  const key = (name: string) => readFileSync(join(import.meta.dir, "../../node/test/fixtures/keys", name), "utf8");
  // `agent1` is the only name in this certificate, which `ca1` has signed. The harness's signs itself.
  const agent1 = { cert: key("agent1-cert.pem"), key: key("agent1-key.pem") };
  const trustsAgent1 = { ca: key("ca1-cert.pem"), servername: "agent1" };
  const trustsHarness = { ca: harnessTls.cert };

  let savedProxyEnv: ReturnType<typeof clearProxyEnv>;
  beforeAll(() => void (savedProxyEnv = clearProxyEnv()));
  afterAll(() => restoreProxyEnv(savedProxyEnv));

  /** Answers with the Host header and the path. `/to?URL` redirects. */
  function serve(options: object = {}) {
    const seen: string[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      ...options,
      fetch(request) {
        const { pathname, search } = new URL(request.url);
        seen.push(request.headers.get("host") + pathname);
        if (pathname === "/to") return new Response(null, { status: 302, headers: { location: search.slice(1) } });
        return new Response(seen.at(-1));
      },
    });
    return Object.assign(server, { seen });
  }

  type Callback = (error: unknown, address?: unknown, family?: unknown) => void;
  function resolveTo(...addresses: string[]) {
    return jest.fn((_hostname: string, options: { all?: boolean }, callback: Callback) => {
      const entries = addresses.map(address => ({ address, family: net.isIP(address) }));
      if (options.all) callback(null, entries);
      else callback(null, entries[0].address, entries[0].family);
    });
  }
  const hostnames = (lookup: ReturnType<typeof resolveTo>) => lookup.mock.calls.map(call => call[0]);
  const refusal = () => Object.assign(new Error("refused by the guard"), { code: "E_GUARD" });
  const refuse = (error: unknown) => (_hostname: string, _options: object, callback: Callback) => callback(error);

  const text = async (url: string, init: object) => (await globalFetch(url, init)).text();
  const failure = (promise: Promise<unknown>) =>
    promise.then(
      () => expect.unreachable(),
      (error: any) => error,
    );
  const causeOf = async (url: string, init: object) => {
    const error = await failure(globalFetch(url, init));
    expect({ name: error.name, message: error.message }).toEqual({ name: "TypeError", message: "fetch failed" });
    return error.cause;
  };

  async function run(script: string, env: Record<string, string> = {}) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, ...proxyFreeEnv, ...env },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.trim().split(/\r?\n/), stderr, exitCode };
  }

  describe.concurrent("connect.lookup", () => {
    class SubRequest extends RequestWith {}
    const senders: Record<string, (url: string, dispatcher: object) => Promise<string>> = {
      "undici.fetch": async (url, dispatcher) => (await undiciFetch(url, { dispatcher } as any)).text(),
      "fetch": (url, dispatcher) => text(url, { dispatcher }),
      "undici.request": async (url, dispatcher) => (await request(url, { dispatcher } as any)).body.text(),
      "fetch(request, init)": async (url, dispatcher) => (await globalFetch(new Request(url), { dispatcher })).text(),
      "a Request": async (url, dispatcher) => (await fetch(new RequestWith(url, { dispatcher }))).text(),
      "a subclass of Request": async (url, dispatcher) => (await fetch(new SubRequest(url, { dispatcher }))).text(),
      "request.clone()": async (url, dispatcher) => (await fetch(new RequestWith(url, { dispatcher }).clone())).text(),
      "new Request(request)": async (url, dispatcher) =>
        (await fetch(new Request(new RequestWith(url, { dispatcher })))).text(),
      "new Request(request, init)": async (url, dispatcher) =>
        (await fetch(new Request(new RequestWith(url, { dispatcher }), { method: "POST" }))).text(),
    };

    it.each(Object.keys(senders))("decides where %s connects", async name => {
      await using server = serve();
      const lookup = resolveTo("127.0.0.1");
      const allowed = senders[name](`http://name.test:${server.port}/a`, new Agent({ connect: { lookup } }));
      expect(await allowed).toBe(`name.test:${server.port}/a`);
      expect(hostnames(lookup)).toEqual(["name.test"]);

      const error = refusal();
      const guard = new Agent({ connect: { lookup: refuse(error) } });
      const refused = await failure(senders[name](`http://localhost:${server.port}/b`, guard));
      expect(name === "undici.request" ? refused : refused.cause).toBe(error);
      expect(refused.code).toBe("E_GUARD");
      expect(server.seen).toEqual([`name.test:${server.port}/a`]);
    });

    const makers: Record<string, (origin: string, lookup: Function) => object> = {
      "Agent({ tls })": (_, lookup) => new Agent({ tls: { lookup } }),
      "Agent({ connect: buildConnector() })": (_, lookup) => new Agent({ connect: buildConnector({ lookup }) }),
      "Agent(options that it inherits)": (_, lookup) => new Agent(Object.create({ connect: { lookup } })),
      "a subclass of Agent": (_, lookup) => new (class extends Agent {})({ connect: { lookup } }),
      "a Proxy of an Agent": (_, lookup) => new Proxy(new Agent({ connect: { lookup } }), {}),
      "an object that inherits from an Agent": (_, lookup) => Object.create(new Agent({ connect: { lookup } })),
      "RetryAgent": (_, lookup) => new RetryAgent(new Agent({ connect: { lookup } })),
      "Pool": (origin, lookup) => new Pool(origin, { connect: { lookup } }),
      "Client": (origin, lookup) => new Client(new URL(origin), { connect: { lookup } }),
      "BalancedPool": (origin, lookup) => new BalancedPool(["http://other.test", origin], { connect: { lookup } }),
      "EnvHttpProxyAgent": (_, lookup) => new EnvHttpProxyAgent({ connect: { lookup } }).compose(),
    };

    it.each(Object.keys(makers))("of %s is called", async name => {
      await using server = serve();
      const origin = `http://localhost:${server.port}`;
      const error = refusal();
      expect(await causeOf(origin, { dispatcher: makers[name](origin, refuse(error)) })).toBe(error);
      expect(server.seen).toEqual([]);
    });

    it("is the one that the options had when the agent was made", async () => {
      await using server = serve();
      const error = refusal();
      const options = { connect: { lookup: refuse(error) as unknown } };
      const dispatcher = new Agent(options);
      options.connect.lookup = undefined;
      expect(await causeOf(`http://localhost:${server.port}`, { dispatcher })).toBe(error);
    });

    const hints = isWindows ? 0 : dns.ADDRCONFIG;
    it.each([
      [{}, {}, { family: undefined, hints, all: true }],
      [{ family: 4 }, {}, { family: 4, hints: 0 }],
      [{ family: "IPv4" }, {}, { family: 4, hints: 0 }],
      [{ hints: dns.V4MAPPED }, {}, { family: undefined, hints: dns.V4MAPPED, all: true }],
      [{ autoSelectFamily: false }, {}, { family: undefined, hints }],
      [{}, { autoSelectFamily: false }, { family: undefined, hints }],
      [{}, { localAddress: "127.0.0.1" }, { family: undefined, hints }],
    ])("gets the options of node:net for connect: %j and %j", async (connect, options, expected) => {
      await using server = serve();
      const lookup = resolveTo("127.0.0.1");
      await text(`http://name.test:${server.port}`, {
        dispatcher: new Agent({ ...options, connect: { ...connect, lookup } }),
      });
      expect(lookup.mock.calls[0][1]).toStrictEqual(expected as any);
    });

    it("is not called for an IP address", async () => {
      await using server = serve();
      const lookup = resolveTo("127.0.0.9");
      const dispatcher = new Agent({ connect: { lookup } });
      expect(await text(`http://127.0.0.1:${server.port}/`, { dispatcher })).toBe(`127.0.0.1:${server.port}/`);
      expect(lookup).not.toHaveBeenCalled();
    });

    it("is called for every host of a redirect chain", async () => {
      await using server = serve();
      const { port } = server;
      const lookup = resolveTo("127.0.0.1");
      const url = `http://a.test:${port}/to?http://b.test:${port}/to?http://c.test:${port}/`;
      expect(await text(url, { dispatcher: new Agent({ connect: { lookup } }) })).toBe(`c.test:${port}/`);
      expect(hostnames(lookup)).toEqual(["a.test", "b.test", "c.test"]);
    });

    it("can refuse the target of a redirect", async () => {
      await using server = serve();
      const error = refusal();
      const lookup = (hostname: string, options: object, callback: Callback) =>
        hostname === "public.test" ? resolveTo("127.0.0.1")(hostname, options, callback) : callback(error);
      const url = `http://public.test:${server.port}/to?http://localhost:${server.port}/internal`;
      expect(await causeOf(url, { dispatcher: new Agent({ connect: { lookup } }) })).toBe(error);
      expect(server.seen).toEqual([`public.test:${server.port}/to`]);
    });

    it("is called once for a connection, which no other dispatcher shares", async () => {
      await using server = serve();
      const url = `http://localhost:${server.port}/`;
      // Leaves a connection in the pool of plain fetch().
      await text(url, {});
      const lookup = resolveTo("127.0.0.1");
      const dispatcher = new Agent({ connect: { lookup } });
      await text(url, { dispatcher });
      await text(url, { dispatcher });
      expect(lookup).toHaveBeenCalledTimes(1);
      const error = refusal();
      expect(await causeOf(url, { dispatcher: new Agent({ connect: { lookup: refuse(error) } }) })).toBe(error);
    });

    it("is called again when a request is retried on a new connection", async () => {
      let connections = 0;
      const server = net.createServer(socket => {
        connections++;
        socket.on("error", () => {});
        socket.once("data", () => {
          socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok");
          socket.once("data", () => socket.destroy());
        });
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      try {
        const url = `http://name.test:${(server.address() as net.AddressInfo).port}/`;
        const error = refusal();
        const lookup = resolveTo("127.0.0.1");
        const dispatcher = new Agent({ connect: { lookup } });
        expect(await text(url, { dispatcher })).toBe("ok");
        lookup.mockImplementation(refuse(error));
        expect(await causeOf(url, { dispatcher })).toBe(error);
        expect(connections).toBe(1);
      } finally {
        server.close();
      }
    });

    it("can answer later, with several addresses to try", async () => {
      await using server = serve();
      const lookup = (...args: Parameters<ReturnType<typeof resolveTo>>) =>
        setImmediate(resolveTo("127.0.0.9", "127.0.0.1"), ...args);
      const dispatcher = new Agent({ connect: { lookup } });
      expect(await text(`http://name.test:${server.port}/`, { dispatcher })).toBe(`name.test:${server.port}/`);
    });

    it("leaves no way back to the resolver when its addresses refuse the connection", async () => {
      await using server = serve();
      // The name is `server`'s. Nothing listens on this port of the other loopback address.
      const dispatcher = new Agent({ connect: { lookup: resolveTo("::1") } });
      const error = await failure(globalFetch(`http://localhost:${server.port}/`, { dispatcher }));
      expect(error).toBeInstanceOf(TypeError);
      expect(server.seen).toEqual([]);
    });

    it("counts its first answer only", async () => {
      await using server = serve();
      const error = refusal();
      const lookup = (_hostname: string, _options: object, callback: Callback) => {
        callback(error);
        callback(null, [{ address: "127.0.0.1", family: 4 }]);
      };
      const dispatcher = new Agent({ connect: { lookup } });
      expect(await causeOf(`http://localhost:${server.port}`, { dispatcher })).toBe(error);
      expect(server.seen).toEqual([]);
    });

    it.each([
      ["one address where all are asked for", ["127.0.0.1", 4], "ERR_INVALID_IP_ADDRESS"],
      ["nothing", [], "ERR_INVALID_IP_ADDRESS"],
      ["an empty list", [[]], "ERR_INVALID_IP_ADDRESS"],
      ["a name", [[{ address: "localhost", family: 4 }]], "ERR_INVALID_IP_ADDRESS"],
      ["a shorthand", [[{ address: "127.1", family: 4 }]], "ERR_INVALID_IP_ADDRESS"],
      ["an object", [[{ address: { toString: () => "127.0.0.1" }, family: 4 }]], "ERR_INVALID_IP_ADDRESS"],
      ["no family", [[{ address: "127.0.0.1" }]], "ERR_INVALID_ADDRESS_FAMILY"],
      ["the other family", [[{ address: "127.0.0.1", family: 6 }]], "ERR_INVALID_ADDRESS_FAMILY"],
    ])("fails the request when it answers with %s", async (_, answer, code) => {
      await using server = serve();
      const lookup = (_hostname: string, _options: object, callback: Callback) =>
        setImmediate(callback, null, ...answer);
      const dispatcher = new Agent({ connect: { lookup } });
      expect(await causeOf(`http://localhost:${server.port}`, { dispatcher })).toMatchObject({ code });
      expect(server.seen).toEqual([]);
    });

    it("skips an entry that is no address", async () => {
      await using server = serve();
      const dispatcher = new Agent({ connect: { lookup: resolveTo("x", "127.0.0.1") } });
      expect(await text(`http://name.test:${server.port}/`, { dispatcher })).toBe(`name.test:${server.port}/`);
    });

    it("fails the request when it throws, is no function, or refuses with a string", async () => {
      await using server = serve();
      const url = `http://localhost:${server.port}`;
      const error = refusal();
      const throws = () => {
        throw error;
      };
      expect(await causeOf(url, { dispatcher: new Agent({ connect: { lookup: throws } }) })).toBe(error);
      expect(await causeOf(url, { dispatcher: new Agent({ connect: { lookup: 1 } }) })).toMatchObject({
        code: "ERR_INVALID_ARG_TYPE",
      });
      const dispatcher = new Agent({ connect: { lookup: refuse("nope") } });
      expect(await causeOf(url, { dispatcher })).toEqual(new Error("nope"));
      expect(await failure(request(url, { dispatcher }))).toBe("nope");
      expect(server.seen).toEqual([]);
    });

    it.each([[{ connect: { timeout: 1 } }], [{ connectTimeout: 1 }]])(
      "that never answers times out with %j",
      async (options: any) => {
        const dispatcher = new Agent({ ...options, connect: { ...options.connect, lookup() {} } });
        const cause = await causeOf("http://name.test/", { dispatcher });
        expect(cause).toBeInstanceOf(undiciErrors.ConnectTimeoutError);
        expect(cause.message).toBe("Connect Timeout Error (attempted address: name.test:80, timeout: 1ms)");
      },
    );

    it.each([Infinity, "10s"])("is not cut short by the timeout %p, which no timer can hold", async timeout => {
      await using server = serve();
      const lookup = (...args: Parameters<ReturnType<typeof resolveTo>>) =>
        // After a timer that has overflowed to 1 ms.
        setImmediate(setTimeout, resolveTo("127.0.0.1"), 2, ...args);
      const dispatcher = new Agent({ connect: { lookup, timeout } });
      expect(await text(`http://name.test:${server.port}/`, { dispatcher })).toBe(`name.test:${server.port}/`);
    });

    it("answers in vain once the request is aborted", async () => {
      await using server = serve();
      const url = `http://name.test:${server.port}/`;
      const controller = new AbortController();
      const called = Promise.withResolvers<Callback>();
      const lookup = resolveTo("127.0.0.1");
      lookup.mockImplementationOnce((_hostname, _options, callback) => called.resolve(callback));
      const dispatcher = new Agent({ connect: { lookup } });
      const aborted = failure(globalFetch(url + "aborted", { dispatcher, signal: controller.signal }));
      const callback = await called.promise;
      const reason = new Error("stop");
      controller.abort(reason);
      expect(await aborted).toBe(reason);
      callback(null, [{ address: "127.0.0.1", family: 4 }]);
      await text(url + "next", { dispatcher });
      expect(server.seen).toEqual([`name.test:${server.port}/next`]);
    });

    it("that never answers keeps nothing alive once the request is aborted", async () => {
      const { stdout, exitCode } = await run(
        `const { Agent } = require("undici");
        const registry = new FinalizationRegistry(() => (console.log("collected"), process.exit(0)));
        const controller = new AbortController();
        const dispatcher = new Agent({ connect: { lookup: () => controller.abort(), timeout: Infinity } });
        (() => {
          const store = {};
          registry.register(store);
          new (require("node:async_hooks").AsyncLocalStorage)().run(store, () => {
            fetch("http://name.test/", { dispatcher, signal: controller.signal }).catch(() => {});
          });
        })();
        setInterval(() => Bun.gc(true), 1);`,
      );
      expect({ stdout, exitCode }).toEqual({ stdout: ["collected"], exitCode: 0 });
    });

    it("holds back a body that is a stream until it has answered", async () => {
      await using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: request => new Response(request.body) });
      const lookup = (...args: Parameters<ReturnType<typeof resolveTo>>) =>
        setImmediate(resolveTo("127.0.0.1"), ...args);
      const dispatcher = new Agent({ connect: { lookup } });
      const body = new Response("streamed").body!.pipeThrough(new TransformStream());
      expect(await text(`http://name.test:${server.port}/`, { dispatcher, method: "POST", body })).toBe("streamed");
    });

    it("sees the AsyncLocalStorage of the caller on every hop", async () => {
      await using server = serve();
      const storage = new AsyncLocalStorage<string>();
      const stores: unknown[] = [];
      const lookup = (...args: Parameters<ReturnType<typeof resolveTo>>) => {
        stores.push(storage.getStore());
        resolveTo("127.0.0.1")(...args);
      };
      const dispatcher = new Agent({ connect: { lookup } });
      const url = `http://a.test:${server.port}/to?http://b.test:${server.port}/`;
      await storage.run("caller", () => text(url, { dispatcher }));
      expect(stores).toEqual(["caller", "caller"]);
    });

    it("leaves the name of the URL as the one that the certificate must have", async () => {
      await using server = serve({ tls: agent1 });
      const dispatcher = new Agent({ connect: { lookup: resolveTo("127.0.0.1"), ca: trustsAgent1.ca } });
      expect(await text(`https://agent1:${server.port}/`, { dispatcher })).toBe(`agent1:${server.port}/`);
      expect(await failure(globalFetch(`https://other.test:${server.port}/`, { dispatcher }))).toMatchObject({
        code: "ERR_TLS_CERT_ALTNAME_INVALID",
      });
    });

    it("applies to HTTP/2, and refuses HTTP/3", async () => {
      const server = http2.createSecureServer(agent1, (request, response) => response.end(request.authority));
      await once(server.listen(0, "127.0.0.1"), "listening");
      try {
        const authority = `agent1:${(server.address() as net.AddressInfo).port}`;
        const lookup = resolveTo("127.0.0.1");
        const dispatcher = new Agent({ connect: { lookup, ca: trustsAgent1.ca } });
        const get = () => text(`https://${authority}/`, { dispatcher, protocol: "http2" });
        expect(await Promise.all([get(), get(), get()])).toEqual([authority, authority, authority]);
        lookup.mockClear();
        expect(await get()).toBe(authority);
        expect(lookup).not.toHaveBeenCalled();
        expect(await failure(globalFetch(`https://${authority}/`, { dispatcher, protocol: "http3" }))).toMatchObject({
          code: "HTTP3Unsupported",
        });
      } finally {
        server.close();
      }
    });

    it("keeps a request off the HTTP/3 port that Alt-Svc offers", async () => {
      const { stdout, exitCode } = await run(
        `const { Agent } = require("undici");
        const tls = ${JSON.stringify(harnessTls)};
        const server = Bun.serve({ port: 0, hostname: "127.0.0.1", tls, http3: true, fetch: () => new Response() });
        const url = "https://localhost:" + server.port;
        await fetch(url, { tls: { rejectUnauthorized: false } });
        const lookup = (hostname, options, callback) => callback(Object.assign(new Error(), { code: "E_GUARD" }));
        const dispatcher = new Agent({ connect: { lookup, rejectUnauthorized: false } });
        console.log(await fetch(url, { dispatcher }).then(response => response.status, error => error.code));
        server.stop(true);`,
        { BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT: "1" },
      );
      expect({ stdout, exitCode }).toEqual({ stdout: ["E_GUARD"], exitCode: 0 });
    });

    it("does not keep an unread Response alive through the AsyncLocalStorage of the caller", async () => {
      const { stdout, exitCode } = await run(
        `const { Agent } = require("undici");
        const server = require("node:net").createServer(socket => {
          socket.on("error", () => {});
          socket.on("close", () => (console.log("closed"), process.exit(0)));
          socket.once("data", () => socket.write("HTTP/1.1 200 OK\\r\\nContent-Length: 9\\r\\n\\r\\nx"));
        });
        server.listen(0, "127.0.0.1", () => {
          const dispatcher = new Agent({ connect: { family: 4 } });
          const store = {};
          new (require("node:async_hooks").AsyncLocalStorage)().run(store, async () => {
            store.response = await fetch("http://localhost:" + server.address().port, { dispatcher });
          });
        });
        setInterval(() => Bun.gc(true), 1);`,
      );
      expect({ stdout, exitCode }).toEqual({ stdout: ["closed"], exitCode: 0 });
    });

    it("can itself use fetch() while every request slot is asked for", async () => {
      const { stdout, exitCode } = await run(
        `const { Agent } = require("undici");
        const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("127.0.0.1") });
        const lookup = async (hostname, options, callback) =>
          callback(null, [{ address: await (await fetch(server.url)).text(), family: 4 }]);
        const dispatcher = new Agent({ connect: { lookup, timeout: 0 } });
        const get = async i => (await fetch("http://" + i + ".test:" + server.port, { dispatcher })).status;
        console.log((await Promise.all([1, 2, 3, 4, 5, 6].map(get))).join());
        server.stop(true);`,
        { BUN_CONFIG_MAX_HTTP_REQUESTS: "2" },
      );
      expect({ stdout, exitCode }).toEqual({ stdout: ["200,200,200,200,200,200"], exitCode: 0 });
    });

    it("does not lift the limit on simultaneous requests", async () => {
      const { stdout, exitCode } = await run(
        `const { Agent } = require("undici");
        let active = 0, peak = 0, waiting = [];
        const server = Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          async fetch() {
            peak = Math.max(peak, ++active);
            await new Promise(setImmediate);
            active--;
            return new Response();
          },
        });
        // All of them get their answer at once.
        const lookup = (hostname, options, callback) => {
          if (waiting.push(callback) === 8) for (const it of waiting) it(null, [{ address: "127.0.0.1", family: 4 }]);
        };
        const dispatcher = new Agent({ connect: { lookup, timeout: 0 } });
        await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(i => fetch("http://" + i + ".test:" + server.port, { dispatcher })));
        console.log(peak);
        server.stop(true);`,
        { BUN_CONFIG_MAX_HTTP_REQUESTS: "1" },
      );
      expect({ stdout, exitCode }).toEqual({ stdout: ["1"], exitCode: 0 });
    });

    it("is reported as a part of the connect to diagnostics_channel", async () => {
      const { stdout, exitCode } = await run(
        `const { Agent } = require("undici");
        for (const name of ["client:beforeConnect", "client:connected", "client:connectError", "request:error"])
          require("node:diagnostics_channel").subscribe("undici:" + name, () => console.log(name));
        const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
        const lookup = (hostname, options, callback) => {
          console.log("lookup");
          hostname === "a.test" ? callback(null, [{ address: "127.0.0.1", family: 4 }]) : callback(new Error());
        };
        const dispatcher = new Agent({ connect: { lookup } });
        await fetch("http://a.test:" + server.port, { dispatcher });
        await fetch("http://b.test:" + server.port, { dispatcher }).catch(() => {});
        server.stop(true);`,
      );
      expect(stdout).toEqual([
        ...["client:beforeConnect", "lookup", "client:connected"],
        ...["client:beforeConnect", "lookup", "client:connectError", "request:error"],
      ]);
      expect(exitCode).toBe(0);
    });

    it("that is pending lets a worker be terminated and the process exit", async () => {
      const { stdout, exitCode } = await run(
        `const { Worker } = require("node:worker_threads");
        const worker = new Worker(
          \`const { Agent } = require("undici");
          const lookup = () => require("node:worker_threads").parentPort.postMessage("pending");
          fetch("http://name.test/", { dispatcher: new Agent({ connect: { lookup, timeout: 0 } }) });\`,
          { eval: true },
        );
        worker.once("message", async () => {
          console.log(await worker.terminate());
          const { Agent } = require("undici");
          fetch("http://name.test/", { dispatcher: new Agent({ connect: { lookup: () => process.exit(7) } }) });
        });`,
      );
      expect({ stdout, exitCode }).toEqual({ stdout: ["1"], exitCode: 7 });
    });

    it("survives the collection of the agent that has it", async () => {
      await using server = serve();
      const { port } = server;
      const lookup = (...args: Parameters<ReturnType<typeof resolveTo>>) => {
        Bun.gc(true);
        setImmediate(() => (Bun.gc(true), resolveTo("127.0.0.1")(...args)));
      };
      const response = globalFetch(`http://a.test:${port}/to?http://b.test:${port}/`, {
        dispatcher: new Agent({ connect: { lookup } }),
      });
      Bun.gc(true);
      expect(await (await response).text()).toBe(`b.test:${port}/`);
    });
  });

  describe.concurrent("connect.blockList", () => {
    const loopback = new net.BlockList();
    loopback.addSubnet("127.0.0.0", 8);
    loopback.addAddress("::1", "ipv6");

    it.each(["localhost", "127.0.0.1", "127.1", "0x7f000001", "[::ffff:127.0.0.1]", "[::1]"])(
      "refuses %s without a lookup",
      async host => {
        await using server = serve();
        const dispatcher = new Agent({ connect: { blockList: loopback } });
        expect(await causeOf(`http://${host}:${server.port}`, { dispatcher })).toMatchObject({
          code: "ERR_IP_BLOCKED",
        });
        expect(server.seen).toEqual([]);
      },
    );

    it.skipIf(!isLinux).each(["localhost", "127.0.0.1", "2130706433"])("refuses a redirect to %s", async host => {
      await using internal = serve();
      await using server = serve({ hostname: "127.0.0.2" });
      const blockList = new net.BlockList();
      blockList.addAddress("127.0.0.1");
      blockList.addAddress("::1", "ipv6");
      const url = `http://127.0.0.2:${server.port}/to?http://${host}:${internal.port}/`;
      expect(await causeOf(url, { dispatcher: new Agent({ connect: { blockList } }) })).toMatchObject({
        code: "ERR_IP_BLOCKED",
      });
      expect([server.seen.length, internal.seen.length]).toEqual([1, 0]);
    });

    it("takes its addresses out of what lookup answers", async () => {
      await using server = serve();
      const url = `http://name.test:${server.port}/`;
      const agent = (blockList: unknown, ...addresses: string[]) =>
        new Agent({ connect: { blockList, lookup: resolveTo(...addresses) } });

      const one = await causeOf(url, { dispatcher: agent(loopback, "127.0.0.1") });
      expect(one.message).toBe("IP(127.0.0.1) is blocked by net.BlockList");
      const all = await causeOf(url, { dispatcher: agent(loopback, "127.0.0.1", "::ffff:7f00:1", "::1%1") });
      expect(all).toBeInstanceOf(AggregateError);
      expect(all.errors.map((error: any) => error.code)).toEqual(Array(3).fill("ERR_IP_BLOCKED"));

      const onlyServer = new net.BlockList();
      onlyServer.addAddress("127.0.0.1");
      await failure(globalFetch(url, { dispatcher: agent(onlyServer, "127.0.0.1", "::1") }));
      expect(server.seen).toEqual([]);

      const other = new net.BlockList();
      other.addAddress("127.0.0.9");
      expect(await text(url, { dispatcher: agent(other, "127.0.0.9", "127.0.0.1") })).toBe(`name.test:${server.port}/`);
    });

    it("must be a BlockList", async () => {
      const dispatcher = new Agent({ connect: { blockList: { check: () => false } } });
      expect(await causeOf("http://127.0.0.1/", { dispatcher })).toMatchObject({ code: "ERR_INVALID_ARG_TYPE" });
    });
  });

  describe.concurrent("Agent", () => {
    it("takes the TLS options of connect", async () => {
      await using server = serve({ tls: agent1 });
      const url = `https://127.0.0.1:${server.port}/`;
      const expected = `127.0.0.1:${server.port}/`;
      expect(await text(url, { dispatcher: new Agent({ connect: trustsAgent1 }) })).toBe(expected);
      expect(await text(url, { dispatcher: new Agent({ connect: { rejectUnauthorized: false } }) })).toBe(expected);
      expect(await failure(globalFetch(url, { dispatcher: new Agent() }))).toMatchObject({
        code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      });
      const error = refusal();
      const pinned = new Agent({ connect: { ...trustsAgent1, checkServerIdentity: () => error } });
      expect(await failure(globalFetch(url, { dispatcher: pinned }))).toBe(error);
      expect(server.seen).toEqual([expected, expected]);
    });

    it("shows its client certificate", async () => {
      await using server = serve({ tls: { ...harnessTls, ca: trustsAgent1.ca, requestCert: true } });
      const url = `https://127.0.0.1:${server.port}/`;
      await failure(globalFetch(url, { dispatcher: new Agent({ connect: trustsHarness }) }));
      expect(await text(url, { dispatcher: new Agent({ connect: { ...trustsHarness, ...agent1 } }) })).toBe(
        `127.0.0.1:${server.port}/`,
      );
    });

    it.skipIf(!isLinux)("connects from localAddress", async () => {
      await using server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: (request, server) => new Response(server.requestIP(request)!.address),
      });
      expect(await text(server.url.href, { dispatcher: new Agent({ localAddress: "127.0.0.2" }) })).toBe("127.0.0.2");
      const notOurs = new Agent({ localAddress: "192.0.2.1" });
      expect(await failure(globalFetch(server.url.href, { dispatcher: notOurs }))).toMatchObject({
        code: "EADDRNOTAVAIL",
      });
      expect(await causeOf(server.url.href, { dispatcher: new Agent({ localAddress: "localhost" }) })).toMatchObject({
        message: "localAddress must be valid string IP address",
      });
    });

    it("connects to the family that it is given", async () => {
      await using server = serve();
      const url = `http://localhost:${server.port}/`;
      expect(await text(url, { dispatcher: new Agent({ connect: { family: 4 } }) })).toBe(`localhost:${server.port}/`);
      await failure(globalFetch(url, { dispatcher: new Agent({ connect: { family: 6 } }) }));
      expect(server.seen).toHaveLength(1);
    });

    it.skipIf(isWindows).each([
      ["socketPath", (socketPath: string) => ({ socketPath })],
      ["connect.socketPath", (socketPath: string) => ({ connect: { socketPath } })],
      ["connect.path", (path: string) => ({ connect: { path } })],
    ])("stays on %s across a redirect to another origin", async (_, options) => {
      using dir = tempDir("undici-unix", {});
      const unix = join(String(dir), "s.sock");
      await using network = serve();
      await using server = serve({ unix, port: undefined, hostname: undefined });
      const target = `127.0.0.1:${network.port}/`;
      expect(await text(`http://a.test/to?http://${target}`, { dispatcher: new Agent(options(unix)) })).toBe(target);
      expect([server.seen, network.seen]).toEqual([["a.test/to", target], []]);
    });

    it.each([
      ['A "connect" function', () => new Agent({ connect() {} })],
      ['A "connect" function', () => new RetryAgent(new Agent({ connect() {} }))],
      ['A "connect" function', () => new EnvHttpProxyAgent({ connect() {} })],
      ['The "connect.secureContext" option', () => new Agent({ connect: { secureContext: {} } })],
      ['The "connect.pskCallback" option', () => new Agent({ connect: { pskCallback() {} } })],
      ['The "connect.localPort" option', () => new Agent({ connect: { localPort: 1 } })],
      ['The "socketPath" option', () => new EnvHttpProxyAgent({ socketPath: "s.sock" })],
      [
        'The "requestTls.secureContext" option',
        () => new ProxyAgent({ uri: "http://p.test", requestTls: { secureContext: {} } }),
      ],
      [
        'The "proxyTls.checkServerIdentity" option',
        () => new ProxyAgent({ uri: "https://p.test", proxyTls: { checkServerIdentity() {} } }),
      ],
      [
        'The "proxyTls.socketPath" option',
        () => new ProxyAgent({ uri: "http://p.test", proxyTls: { socketPath: "s.sock" } }),
      ],
    ])("%s fails the request instead of being ignored (%#)", async (what, make) => {
      await using server = serve();
      const dispatcher = make();
      const cause = await causeOf(server.url.href, { dispatcher });
      expect(cause).toBeInstanceOf(undiciErrors.NotSupportedError);
      expect(cause.message).toBe(`${what} is not supported in Bun`);
      expect(await failure(request(server.url.href, { dispatcher }))).toBe(cause);
      expect(server.seen).toEqual([]);
    });

    it("refuses a connect that is neither a function nor an object", () => {
      expect(() => new Agent({ connect: 1 })).toThrow("connect must be a function or an object");
    });

    it("cannot be combined with a session", async () => {
      await using server = serve();
      using session = new Bun.FetchSession();
      const dispatcher = new Agent({ connect: { lookup: resolveTo("127.0.0.1") } });
      const message = "fetch: cannot use a 'dispatcher' with a 'session'";
      expect(await failure(globalFetch(server.url.href, { dispatcher, session }))).toMatchObject({ message });
      expect(await failure(session.fetch(server.url.href, { dispatcher } as any))).toMatchObject({ message });
      expect(server.seen).toEqual([]);
    });

    it("with none of these options changes nothing", async () => {
      await using server = serve();
      using session = new Bun.FetchSession();
      const dispatcher = new Agent({ keepAliveTimeout: 1, connect: { timeout: 1 }, pipelining: 0 });
      expect(await text(server.url.href, { dispatcher, session })).toBe(`127.0.0.1:${server.port}/`);
    });

    it("that is made for each request shares the connections of those with the same options", async () => {
      let connections = 0;
      const server = https.createServer(agent1, (_request, response) => response.end("ok"));
      server.on("secureConnection", () => connections++);
      await once(server.listen(0, "127.0.0.1"), "listening");
      try {
        const url = `https://127.0.0.1:${(server.address() as net.AddressInfo).port}/`;
        for (let i = 0; i < 3; i++) {
          expect(await text(url, { dispatcher: new Agent({ connect: trustsAgent1 }) })).toBe("ok");
          Bun.gc(true);
        }
        expect(connections).toBe(1);
        const error = refusal();
        const pinned = (verdict?: Error) =>
          new Agent({ connect: { ...trustsAgent1, checkServerIdentity: () => verdict } });
        expect(await text(url, { dispatcher: pinned() })).toBe("ok");
        expect(await failure(globalFetch(url, { dispatcher: pinned(error) }))).toBe(error);
      } finally {
        server.close();
        server.closeAllConnections();
      }
    });

    it("takes no option from a polluted Object.prototype", async () => {
      await using server = serve({ tls: agent1 });
      const { stdout, exitCode } = await run(
        `const { Agent } = require("undici");
        Object.prototype.connect = { rejectUnauthorized: false };
        Object.prototype.dispatcher = new Agent({ connect: { rejectUnauthorized: false, family: 4 } });
        for (const init of [{ dispatcher: new Agent({}) }, {}])
          console.log(await fetch("${server.url}", init).then(response => response.status, error => error.code));`,
      );
      expect({ stdout, exitCode }).toEqual({ stdout: Array(2).fill("UNABLE_TO_VERIFY_LEAF_SIGNATURE"), exitCode: 0 });
    });

    it("shows nothing of this", () => {
      const agent = new Agent({ connect: { lookup() {} } });
      expect(Bun.inspect(agent)).toBe(Bun.inspect(new Agent()));
      expect({ ...agent }).toEqual({ ...new Agent() });
    });

    it("leaves out the proxy of the environment only if it guards addresses", async () => {
      await using server = serve({ tls: agent1 });
      await using proxy = await createAdversarialProxy({ tls: true });
      const { stdout, exitCode } = await run(
        `const { Agent } = require("undici");
        const get = connect =>
          fetch("https://localhost:${server.port}/", { dispatcher: new Agent({ connect }) }).then(
            response => console.log(response.status),
            error => console.log(error.code),
          );
        const tls = ${JSON.stringify(trustsAgent1)};
        await get({ ...tls, lookup: require("node:dns").lookup });
        await get({ ...tls, blockList: new (require("node:net").BlockList)() });
        // These are for the target. They do not make the proxy any more trusted.
        await get({ rejectUnauthorized: false });
        await get({ ca: ${JSON.stringify(harnessTls.cert)} });`,
        { HTTPS_PROXY: proxy.url },
      );
      expect(stdout).toEqual(["200", "200", "DEPTH_ZERO_SELF_SIGNED_CERT", "DEPTH_ZERO_SELF_SIGNED_CERT"]);
      expect(proxy.connections).toEqual([]);
      expect(exitCode).toBe(0);
    });
  });

  describe.concurrent.each(["Pool", "Client", "BalancedPool"])("%s", name => {
    it.each([
      [null, "Invalid URL: The URL argument must be a non-null object."],
      [1, "Invalid URL: The URL argument must be a non-null object."],
      ["nope", "Invalid URL"],
      ["ftp://a.test", "Invalid URL protocol: the URL must start with `http:` or `https:`."],
      [{}, "Invalid URL protocol: the URL must start with `http:` or `https:`."],
      ["http://a.test/path", "invalid url"],
      [new URL("http://a.test/?search"), "invalid url"],
      ["http://a.test/#hash", "invalid url"],
      [{ origin: "http://a.test", path: "/path" }, "invalid url"],
    ])("throws for the origin %p", (origin, message) => {
      expect(() => new (undici as any)[name](origin)).toThrow(message);
    });

    it.each([-1, NaN, "10s", Infinity])("checks the connectTimeout %p only as a Client", connectTimeout => {
      const make = () => new (undici as any)[name]("http://a.test", { connectTimeout });
      if (name === "Client") expect(make).toThrow(new undiciErrors.InvalidArgumentError("invalid connectTimeout"));
      else expect(make).not.toThrow();
    });

    it("does not leave its origin", async () => {
      await using own = serve({ tls: agent1 });
      await using other = serve({ tls: agent1 });
      const dispatcher = new (undici as any)[name](own.url.origin, { connect: { rejectUnauthorized: false } });
      expect(await text(`${own.url}to?/end`, { dispatcher })).toBe(`127.0.0.1:${own.port}/end`);
      expect(await causeOf(other.url.href, { dispatcher })).toBeInstanceOf(undiciErrors.NotSupportedError);
      expect(await causeOf(`${own.url}to?${other.url}`, { dispatcher })).toBeInstanceOf(undiciErrors.NotSupportedError);
      const withoutOptions = new (undici as any)[name](own.url.origin);
      expect(await causeOf(other.url.href, { dispatcher: withoutOptions })).toBeInstanceOf(
        undiciErrors.NotSupportedError,
      );
      expect(other.seen).toEqual([]);
      const blob = URL.createObjectURL(new Blob(["no request"]));
      expect(await text(blob, { dispatcher })).toBe("no request");
      URL.revokeObjectURL(blob);
    });
  });

  describe.concurrent("ProxyAgent", () => {
    const heads = (proxy: AdversarialProxy) => proxy.connections.map(({ method, target }) => `${method} ${target}`);

    it.each([
      ["a string", (uri: string) => uri],
      ["a URL", (uri: string) => new URL(uri)],
      ["{ uri }", (uri: string) => ({ uri })],
    ])("sends fetch() and request() through the proxy that %s names", async (_, options) => {
      await using server = serve();
      await using proxy = await createAdversarialProxy();
      const expected = `127.0.0.1:${server.port}/`;
      const init = { dispatcher: new ProxyAgent(options(proxy.url)), keepalive: false };
      expect(await text(server.url.href, init)).toBe(expected);
      const { body } = await request(server.url.href, { dispatcher: new ProxyAgent(options(proxy.url)) });
      expect(await body.text()).toBe(expected);
      expect(heads(proxy)).toEqual([`GET ${server.url}`, `GET ${server.url}`]);
    });

    it("does not go direct when the proxy is down, or speaks SOCKS", async () => {
      await using server = serve();
      using dead = await deadPort();
      const down = new ProxyAgent(`http://127.0.0.1:${dead.port}`);
      expect(await failure(globalFetch(server.url.href, { dispatcher: down }))).toMatchObject({ code: "ECONNREFUSED" });
      const socks = new ProxyAgent("socks5://127.0.0.1:1080");
      expect(await failure(globalFetch(server.url.href, { dispatcher: socks }))).toMatchObject({
        code: "UnsupportedProxyProtocol",
      });
      expect(server.seen).toEqual([]);
    });

    const basic = btoa("user:pass");
    it.each([
      ["token", (uri: string) => ({ uri, token: `Basic ${basic}` })],
      ["auth", (uri: string) => ({ uri, auth: basic })],
      ["headers", (uri: string) => ({ uri, headers: { "proxy-authorization": `Basic ${basic}` } })],
      ["the uri", (uri: string) => ({ uri: uri.replace("//", "//user:pass@") })],
    ])("gives the proxy alone the credentials in %s", async (_, options) => {
      await using server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        tls: agent1,
        fetch: request => Response.json(request.headers.get("proxy-authorization")),
      });
      await using proxy = await createAdversarialProxy({ auth: { user: "user", pass: "pass" } });
      const dispatcher = new ProxyAgent({ ...options(proxy.url), requestTls: trustsAgent1 });
      expect(await text(server.url.href, { dispatcher })).toBe("null");
      expect(heads(proxy)).toEqual([`CONNECT 127.0.0.1:${server.port}`]);
    });

    const lax = { rejectUnauthorized: false };
    it.each([
      ["each trusts its peer", trustsHarness, trustsAgent1, 200],
      ["the proxy is not verified", lax, trustsAgent1, 200],
      ["the target is not verified", trustsHarness, lax, 200],
      ["the proxy has another name", { ...trustsHarness, servername: "localhost" }, trustsAgent1, 200],
      ["only requestTls is lax", undefined, lax, "DEPTH_ZERO_SELF_SIGNED_CERT"],
      ["only requestTls trusts the proxy", undefined, trustsHarness, "DEPTH_ZERO_SELF_SIGNED_CERT"],
      ["only proxyTls is lax", lax, undefined, "UNABLE_TO_VERIFY_LEAF_SIGNATURE"],
      ["only proxyTls trusts the target", { ...lax, ...trustsAgent1 }, undefined, "UNABLE_TO_VERIFY_LEAF_SIGNATURE"],
      [
        "the proxy lacks its name",
        { ...trustsHarness, servername: "p.test" },
        trustsAgent1,
        "ERR_TLS_CERT_ALTNAME_INVALID",
      ],
      ["the target lacks its name", lax, { ca: trustsAgent1.ca }, "ERR_TLS_CERT_ALTNAME_INVALID"],
    ])("keeps proxyTls and requestTls apart: %s", async (_, proxyTls, requestTls, expected) => {
      await using server = serve({ tls: agent1 });
      await using proxy = await createAdversarialProxy({ tls: true });
      const dispatcher = new ProxyAgent({ uri: proxy.url, proxyTls, requestTls });
      const get = () =>
        globalFetch(server.url.href, { dispatcher }).then(
          async response => (await response.text(), response.status),
          error => error.code,
        );
      expect([await get(), await get()]).toEqual([expected, expected]);
      // The second request has used the tunnel of the first.
      if (expected === 200) expect(proxy.connectCount()).toBe(1);
    });

    it("runs requestTls.checkServerIdentity for the target", async () => {
      await using server = serve({ tls: agent1 });
      await using proxy = await createAdversarialProxy({ tls: true });
      const error = refusal();
      const checkServerIdentity = jest.fn((_hostname: string) => error);
      const requestTls = { ...trustsAgent1, checkServerIdentity };
      const dispatcher = new ProxyAgent({ uri: proxy.url, proxyTls: lax, requestTls });
      expect(await failure(globalFetch(server.url.href, { dispatcher }))).toBe(error);
      expect(checkServerIdentity.mock.calls.map(call => call[0])).toEqual(["agent1"]);
      expect(server.seen).toEqual([]);
    });

    it("gives a request with a tls option of its own no tunnel of another", async () => {
      await using server = serve({ tls: agent1 });
      await using proxy = await createAdversarialProxy({ tls: true });
      const dispatcher = new ProxyAgent({ uri: proxy.url, proxyTls: trustsHarness, requestTls: trustsAgent1 });
      await text(server.url.href, { dispatcher });
      const tls = { ...trustsHarness, servername: "agent1" };
      expect(await failure(globalFetch(server.url.href, { dispatcher, tls }))).toMatchObject({
        code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      });
    });

    it("shares no tunnel with a request whose tls option is for the proxy and the target alike", async () => {
      await using server = serve({ tls: harnessTls });
      await using proxy = await createAdversarialProxy({ tls: true });
      await text(server.url.href, { proxy: proxy.url, tls: trustsHarness });
      const dispatcher = new ProxyAgent({ uri: proxy.url, proxyTls: trustsHarness });
      expect(await failure(globalFetch(server.url.href, { dispatcher }))).toMatchObject({
        code: "DEPTH_ZERO_SELF_SIGNED_CERT",
      });
    });

    it("has no proxyTls for a proxy that the request names", async () => {
      await using server = serve({ tls: harnessTls });
      await using named = await createAdversarialProxy({ tls: true });
      const proxy = named.url;
      const dispatcher = new ProxyAgent({ uri: "https://p.test", proxyTls: lax, requestTls: trustsHarness });
      expect(await failure(globalFetch(server.url.href, { dispatcher, proxy }))).toMatchObject({
        code: "DEPTH_ZERO_SELF_SIGNED_CERT",
      });
      const expected = `127.0.0.1:${server.port}/`;
      expect(await text(server.url.href, { dispatcher, proxy, tls: trustsHarness })).toBe(expected);
      expect(await text(server.url.href, { dispatcher: new ProxyAgent(proxy), tls: trustsHarness })).toBe(expected);
    });

    it.each([
      ["ProxyAgent", (uri: string) => new ProxyAgent({ uri, requestTls: lax })],
      ["EnvHttpProxyAgent", (httpsProxy: string) => new EnvHttpProxyAgent({ httpsProxy, requestTls: lax })],
    ])("%s refuses a Proxy-Authorization header of the request", async (_, make) => {
      await using server = serve({ tls: agent1 });
      await using proxy = await createAdversarialProxy();
      const init = { dispatcher: make(proxy.url), headers: { "Proxy-Authorization": "secret" } };
      const cause = await causeOf(server.url.href, init);
      expect(cause).toBeInstanceOf(undiciErrors.InvalidArgumentError);
      expect(cause.message).toBe("Proxy-Authorization should be sent in ProxyAgent constructor");
      expect(await failure(request(server.url.href, init))).toBeInstanceOf(undiciErrors.InvalidArgumentError);
      expect([proxy.connections, server.seen]).toEqual([[], []]);
    });

    it("resolves the proxy with proxyTls.lookup, and has no use for connect", async () => {
      await using server = serve();
      await using proxy = await createAdversarialProxy();
      const lookup = resolveTo("127.0.0.1");
      const dispatcher = new ProxyAgent({ uri: `http://p.test:${proxy.port}`, proxyTls: { lookup }, connect() {} });
      expect(await text(`http://localhost:${server.port}/`, { dispatcher })).toBe(`localhost:${server.port}/`);
      expect(hostnames(lookup)).toEqual(["p.test"]);
    });

    it("pays no heed to the environment", async () => {
      await using server = serve();
      await using proxy = await createAdversarialProxy();
      const { stdout, exitCode } = await run(
        `const { ProxyAgent } = require("undici");
        console.log((await fetch("${server.url}", { dispatcher: new ProxyAgent("${proxy.url}") })).status);`,
        { NO_PROXY: "*", HTTP_PROXY: "http://p.test" },
      );
      expect(stdout).toEqual(["200"]);
      expect(heads(proxy)).toEqual([`GET ${server.url}`]);
      expect(exitCode).toBe(0);
    });

    it.each([
      [undefined, "Proxy uri is mandatory"],
      ["", "Proxy uri is mandatory"],
      [{}, "Proxy uri is mandatory"],
      ["not a url", "Invalid URL"],
      ["p.test:8080", "Invalid URL protocol: the URL must start with `http:` or `https:`."],
      [{ uri: "http://p.test", auth: "a", token: "b" }, "opts.auth cannot be used in combination with opts.token"],
    ])("throws for %j", (options, message) => {
      expect(() => new ProxyAgent(options)).toThrow(message);
    });

    describe.concurrent("EnvHttpProxyAgent", () => {
      it("picks httpProxy or httpsProxy by the scheme of each hop", async () => {
        await using secure = serve({ tls: agent1 });
        await using plain = serve();
        await using httpProxy = await createAdversarialProxy();
        await using httpsProxy = await createAdversarialProxy();
        const dispatcher = new EnvHttpProxyAgent({
          httpProxy: httpProxy.url,
          httpsProxy: httpsProxy.url,
          requestTls: trustsAgent1,
          token: "secret",
        });
        expect(await text(`${plain.url}to?${secure.url}`, { dispatcher })).toBe(`127.0.0.1:${secure.port}/`);
        expect([heads(httpProxy), heads(httpsProxy)]).toEqual([
          [`GET ${plain.url}to?${secure.url}`],
          [`CONNECT 127.0.0.1:${secure.port}`],
        ]);
        expect(httpsProxy.connections[0].headers["proxy-authorization"]).toBe("secret");
      });

      it("uses httpProxy for https: without an httpsProxy", async () => {
        await using server = serve({ tls: agent1 });
        await using proxy = await createAdversarialProxy();
        await text(server.url.href, {
          dispatcher: new EnvHttpProxyAgent({ httpProxy: proxy.url, requestTls: trustsAgent1 }),
        });
        expect(heads(proxy)).toEqual([`CONNECT 127.0.0.1:${server.port}`]);
      });

      it("uses connect for the hops in noProxy, and requestTls for the others", async () => {
        await using direct = serve({ tls: harnessTls });
        await using tunneled = serve({ tls: agent1 });
        await using proxy = await createAdversarialProxy();
        const lookup = resolveTo("127.0.0.1");
        const options = { httpsProxy: proxy.url, noProxy: "localhost" };
        const directUrl = `https://localhost:${direct.port}/`;

        const dispatcher = new EnvHttpProxyAgent({
          ...options,
          connect: { ...trustsHarness, lookup },
          requestTls: trustsAgent1,
        });
        const chain = `${directUrl}to?${tunneled.url}to?${directUrl}end`;
        expect(await text(chain, { dispatcher })).toBe(`localhost:${direct.port}/end`);
        expect(heads(proxy)).toEqual([`CONNECT 127.0.0.1:${tunneled.port}`]);
        expect(hostnames(lookup)).toEqual(["localhost"]);

        const laxConnect = new EnvHttpProxyAgent({ ...options, connect: lax, proxyTls: lax });
        expect(await failure(globalFetch(`${directUrl}to?${tunneled.url}`, { dispatcher: laxConnect }))).toMatchObject({
          code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
        });
        expect(await text(tunneled.url.href, { dispatcher: laxConnect, tls: trustsAgent1 })).toBe(
          `127.0.0.1:${tunneled.port}/`,
        );
        const laxTunnel = new EnvHttpProxyAgent({ ...options, requestTls: lax });
        expect(await failure(globalFetch(`${tunneled.url}to?${directUrl}`, { dispatcher: laxTunnel }))).toMatchObject({
          code: "DEPTH_ZERO_SELF_SIGNED_CERT",
        });
      });

      it("reuses its connections after a hop with other TLS options", async () => {
        await using direct = serve({ tls: agent1 });
        await using plain = serve();
        await using proxy = await createAdversarialProxy({ tls: true });
        const dispatcher = new EnvHttpProxyAgent({
          httpProxy: proxy.url,
          noProxy: "localhost",
          connect: trustsAgent1,
          proxyTls: lax,
        });
        const url = `https://localhost:${direct.port}/to?${plain.url}`;
        expect([await text(url, { dispatcher }), await text(url, { dispatcher })]).toEqual([
          `127.0.0.1:${plain.port}/`,
          `127.0.0.1:${plain.port}/`,
        ]);
        expect(proxy.connections).toHaveLength(1);
      });

      it("does not take a connection to the proxy for one that connect.lookup has allowed", async () => {
        await using server = serve();
        await using proxy = await createAdversarialProxy();
        const error = refusal();
        const httpProxy = `http://localhost:${proxy.port}`;
        const connect = { lookup: refuse(error) };
        const dispatcher = new EnvHttpProxyAgent({ httpProxy, noProxy: "localhost", connect });
        await text(server.url.href, { dispatcher });
        expect(await causeOf(httpProxy, { dispatcher })).toBe(error);
      });

      it("enforces checkServerIdentity by the rejectUnauthorized of the hop", async () => {
        await using server = serve({ tls: agent1 });
        await using proxy = await createAdversarialProxy();
        const error = refusal();
        const strict = { ...trustsAgent1, checkServerIdentity: () => error };
        const agent = (connect: object, requestTls: object) =>
          new EnvHttpProxyAgent({ httpsProxy: proxy.url, connect, requestTls });
        const strictTunnel = agent({ ...strict, ...lax }, strict);
        expect(await failure(globalFetch(server.url.href, { dispatcher: strictTunnel }))).toBe(error);
        expect(await text(server.url.href, { dispatcher: agent(strict, { ...strict, ...lax }) })).toBe(
          `127.0.0.1:${server.port}/`,
        );
      });

      it("uploads a file through a proxy that speaks TLS", async () => {
        using dir = tempDir("undici-upload", { "file": Buffer.alloc(64 * 1024, "a") });
        await using server = Bun.serve({
          port: 0,
          hostname: "127.0.0.1",
          fetch: async request => Response.json((await request.bytes()).length),
        });
        await using proxy = await createAdversarialProxy({ tls: true });
        const post = (dispatcher: object) =>
          text(server.url.href, { dispatcher, method: "POST", body: Bun.file(join(String(dir), "file")) });
        expect(await post(new EnvHttpProxyAgent({ httpProxy: proxy.url, proxyTls: trustsHarness }))).toBe("65536");
        expect(await post(new Agent({ connect: { family: 4 } }))).toBe("65536");
        expect(proxy.connections).toHaveLength(1);
      });

      it("sends a Proxy-Authorization header of the request on a direct hop, and on no later one", async () => {
        const seen: (string | null)[] = [];
        const handler = (request: Request) => {
          seen.push(request.headers.get("proxy-authorization"));
          const to = new URL(request.url).search.slice(1);
          return to ? Response.redirect(to, 302) : new Response();
        };
        await using direct = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: handler });
        await using tunneled = Bun.serve({ port: 0, hostname: "127.0.0.1", tls: agent1, fetch: handler });
        await using proxy = await createAdversarialProxy();
        const headers = { "proxy-authorization": "secret" };
        for (const options of [
          { httpProxy: proxy.url, noProxy: direct.url.host },
          { httpProxy: "", httpsProxy: proxy.url },
        ]) {
          const dispatcher = new EnvHttpProxyAgent({ ...options, requestTls: lax });
          const response = await globalFetch(`${direct.url}?${tunneled.url}`, {
            dispatcher,
            headers,
            keepalive: false,
          });
          expect(response.status).toBe(200);
        }
        expect(seen).toEqual(["secret", null, "secret", null]);
        expect(proxy.connectCount()).toBe(2);
      });

      it("runs the checkServerIdentity of the hop, or else the default one", async () => {
        await using server = serve({ tls: agent1 });
        await using proxy = await createAdversarialProxy();
        const { ca } = trustsAgent1;
        const anyName = { ca, checkServerIdentity() {} };
        const get = (host: string, connect: object, requestTls: object) =>
          globalFetch(`https://${host}:${server.port}/`, {
            dispatcher: new EnvHttpProxyAgent({ httpsProxy: proxy.url, noProxy: "127.0.0.1", connect, requestTls }),
          }).then(
            response => response.status,
            error => error.code,
          );
        expect({
          direct: [await get("127.0.0.1", anyName, { ca }), await get("127.0.0.1", { ca }, anyName)],
          tunneled: [await get("localhost", anyName, { ca }), await get("localhost", { ca }, anyName)],
        }).toEqual({
          direct: [200, "ERR_TLS_CERT_ALTNAME_INVALID"],
          tunneled: ["ERR_TLS_CERT_ALTNAME_INVALID", 200],
        });
      });

      it("uses ALL_PROXY only if no option says otherwise", async () => {
        await using server = serve({ tls: agent1 });
        await using named = await createAdversarialProxy();
        await using all = await createAdversarialProxy();
        const { stdout, exitCode } = await run(
          `const { EnvHttpProxyAgent } = require("undici");
          const tls = ${JSON.stringify(trustsAgent1)};
          for (const { connect, ...options } of [
            {},
            { httpProxy: "${named.url}" },
            { httpProxy: "" },
            { token: "secret" },
            { connect: { blockList: new (require("node:net").BlockList)() } },
          ]) {
            const dispatcher = new EnvHttpProxyAgent({ ...options, connect: { ...tls, ...connect }, requestTls: tls });
            console.log((await fetch("${server.url}", { dispatcher, keepalive: false })).status);
          }`,
          { ALL_PROXY: all.url },
        );
        expect(stdout).toEqual(Array(5).fill("200"));
        expect([named.connectCount(), all.connectCount()]).toEqual([1, 1]);
        expect(exitCode).toBe(0);
      });

      it("takes the rest from the environment", async () => {
        await using server = serve({ tls: agent1 });
        await using proxy = await createAdversarialProxy();
        const { stdout, exitCode } = await run(
          `const { EnvHttpProxyAgent } = require("undici");
          const tls = ${JSON.stringify(trustsAgent1)};
          const get = async (host, dispatcher) =>
            console.log((await fetch("https://" + host + ":${server.port}/", { dispatcher })).status);
          const agent = options => new EnvHttpProxyAgent({ connect: tls, requestTls: tls, ...options });
          const early = agent();
          await get("localhost", agent());
          await get("127.0.0.1", agent({ httpProxy: "" }));
          await get("localhost", agent({ noProxy: "" }));
          process.env.HTTP_PROXY = "";
          await get("127.0.0.1", early);`,
          { HTTP_PROXY: proxy.url, NO_PROXY: "localhost" },
        );
        expect(stdout).toEqual(["200", "200", "200", "200"]);
        expect(heads(proxy)).toEqual([`CONNECT localhost:${server.port}`, `CONNECT 127.0.0.1:${server.port}`]);
        expect(exitCode).toBe(0);
      });
    });
  });

  describe.concurrent("setGlobalDispatcher", () => {
    it("applies to the requests that name no other", async () => {
      await using server = serve();
      const { stdout, exitCode } = await run(
        `const undici = require("undici");
        const url = "http://localhost:${server.port}/";
        const show = (name, promise) => promise.then(() => "sent", error => error.code).then(it => console.log(name, it));
        const lookup = (hostname, options, callback) => callback(Object.assign(new Error(), { code: "E_GUARD" }));
        const before = undici.getGlobalDispatcher();
        const guard = new undici.Agent({ connect: { lookup } });
        undici.setGlobalDispatcher(guard);
        console.log(undici.getGlobalDispatcher() === guard);
        await show("fetch", fetch(url));
        await show("Request", fetch(new Request(url)));
        await show("null", fetch(url, { dispatcher: null }));
        await show("a copy", fetch(url, { dispatcher: { ...guard } }));
        await show("MockAgent", fetch(url, { dispatcher: new undici.MockAgent() }));
        Object.prototype.dispatcher = new undici.Agent();
        await show("polluted", undici.request(url));
        delete Object.prototype.dispatcher;
        await show("undici.fetch", undici.fetch(url));
        await show("undici.request", undici.request(url));
        await show("vm", require("node:vm").runInNewContext("fetch(url)", { fetch, url }));
        await show("own", fetch(url, { dispatcher: new undici.Agent() }));
        await show("session", new Bun.FetchSession().fetch(url));
        // These do not use undici in Node.js.
        await show("node-fetch", require("node-fetch")(url));
        await show("isomorphic-fetch", require("isomorphic-fetch")(url));
        await show("@vercel/fetch", require("@vercel/fetch")()(url));
        undici.setGlobalDispatcher(before);
        await show("restored", fetch(url));`,
      );
      expect(stdout).toEqual([
        "true",
        ...["fetch", "Request", "null", "a copy", "MockAgent", "polluted", "undici.fetch", "undici.request", "vm"].map(
          name => `${name} E_GUARD`,
        ),
        ...["own", "session", "node-fetch", "isomorphic-fetch", "@vercel/fetch", "restored"].map(
          name => `${name} sent`,
        ),
      ]);
      expect(exitCode).toBe(0);
    });

    it("stops a stream to S3 only if the upload would go around it", async () => {
      await using server = serve();
      await using proxy = await createAdversarialProxy();
      const { stdout, exitCode } = await run(
        `const { Agent, EnvHttpProxyAgent, ProxyAgent, setGlobalDispatcher } = require("undici");
        const s3 = { accessKeyId: "a", secretAccessKey: "b", endpoint: "${server.url.origin}" };
        const put = init =>
          fetch("s3://bucket/key", { method: "PUT", s3, body: new Response("a").body.pipeThrough(new TransformStream()), ...init })
            .then(response => response.status, error => error.cause.code)
            .then(console.log);
        for (const dispatcher of [
          new EnvHttpProxyAgent(),
          new ProxyAgent("${proxy.url}"),
          new Agent({ connect: { rejectUnauthorized: false } }),
          new Agent({ connect: { rejectUnauthorized: true } }),
          new Agent({ connect: { ca: [] } }),
          new Agent({ connect: { minVersion: "TLSv1.3" } }),
          new ProxyAgent({ uri: "${proxy.url}", requestTls: { ca: [] } }),
          new ProxyAgent({ uri: "${proxy.url}", proxyTls: { ca: [] } }),
          new EnvHttpProxyAgent({ connect: { ca: [] } }),
          new EnvHttpProxyAgent({ requestTls: { ca: [] } }),
          new ProxyAgent({ uri: "${proxy.url}", token: "secret" }),
          new EnvHttpProxyAgent({ httpProxy: "${proxy.url}" }),
          new EnvHttpProxyAgent({ noProxy: "" }),
          new Agent({ connect: { family: 4 } }),
          new Agent({ connect: { checkServerIdentity() {} } }),
          new Agent({ socketPath: "s.sock" }),
        ]) {
          setGlobalDispatcher(dispatcher);
          await put();
        }
        await put({ dispatcher: new EnvHttpProxyAgent() });
        setGlobalDispatcher(new Agent({ connect: { checkServerIdentity() {} } }));
        await put({ tls: {} });`,
      );
      expect(stdout).toEqual([...Array(3).fill("200"), ...Array(15).fill("UND_ERR_NOT_SUPPORTED")]);
      expect([server.seen.length, proxy.connections.length]).toEqual([3, 1]);
      expect(exitCode).toBe(0);
    });

    it("keeps fetch.preconnect() from going around a proxy", async () => {
      const { stdout, exitCode } = await run(
        `const { ProxyAgent, setGlobalDispatcher, Agent } = require("undici");
        const listen = name => Bun.listen({ port: 0, hostname: "127.0.0.1", socket: {
          open() { console.log(name); if (name === "last") process.exit(0); },
          data() {},
        } });
        const [first, last] = [listen("first"), listen("last")];
        setGlobalDispatcher(new ProxyAgent("http://p.test"));
        fetch.preconnect("http://127.0.0.1:" + first.port);
        setGlobalDispatcher(new Agent());
        // fetch.preconnect() does nothing on Windows.
        (process.platform === "win32" ? fetch : fetch.preconnect)("http://127.0.0.1:" + last.port);`,
      );
      expect({ stdout, exitCode }).toEqual({ stdout: ["last"], exitCode: 0 });
    });
  });

  describe.concurrent("warns once about what does not apply", () => {
    const prelude = `process.removeAllListeners("warning");
      process.on("warning", warning => console.log(warning.code, warning.message));
      const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
      const get = async dispatcher => (await fetch(server.url, { dispatcher })).status;`;
    const warning = (name: string) => `The "${name}" of an undici dispatcher does not apply in Bun.`;

    it.each([
      [[], {}, `warn: [BUN_UNDICI_DISPATCH_IGNORED] ${warning("dispatch()")}\n`],
      [["--no-warnings"], {}, ""],
      [[], { NODE_NO_WARNINGS: "1" }, ""],
    ])("dispatch(): without undici, %j %j", async (flags, env, expected) => {
      const script = `${prelude} console.log(await get({ dispatch() {} }), await get({ dispatch() {} })); server.stop(true);`;
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...flags, "-e", script],
        env: { ...bunEnv, ...proxyFreeEnv, ...env },
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "200 200\n", stderr: expected, exitCode: 0 });
    });

    it.each([
      ["a subclass", `const dispatcher = new (class extends require("undici").Dispatcher { dispatch() {} })();`],
      ["the global one", `require("undici").setGlobalDispatcher({ dispatch() {} }); let dispatcher;`],
    ])("dispatch(): %s", async (_, setup) => {
      const { stdout, exitCode } = await run(
        `${prelude} ${setup} console.log(await get(dispatcher), await get(dispatcher)); server.stop(true);`,
      );
      expect({ stdout, exitCode }).toEqual({
        stdout: [`BUN_UNDICI_DISPATCH_IGNORED ${warning("dispatch()")}`, "200 200"],
        exitCode: 0,
      });
    });

    it("factory, clientFactory, interceptors, compose(), and the dispatch() in a RetryAgent", async () => {
      const { stdout, exitCode } = await run(
        `${prelude}
        const { Agent, EnvHttpProxyAgent, ProxyAgent, RetryAgent, interceptors } = require("undici");
        new EnvHttpProxyAgent().compose(interceptors.decompress(), interceptors.redirect());
        for (const _ of [1, 2]) {
          new Agent({ factory() {}, interceptors: {} });
          new ProxyAgent({ uri: "http://p.test", clientFactory() {} });
          new RetryAgent({ dispatch() {} });
          new EnvHttpProxyAgent().compose([dispatch => dispatch]);
        }
        server.stop(true);`,
      );
      expect(stdout).toEqual(
        ["factory", "interceptors", "clientFactory", "dispatch()", "compose()"].map(
          name => `BUN_UNDICI_DISPATCH_IGNORED ${warning(name)}`,
        ),
      );
      expect(exitCode).toBe(0);
    });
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
