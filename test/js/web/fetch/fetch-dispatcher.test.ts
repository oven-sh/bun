import { fetchDispatcherInternals } from "bun:internal-for-testing";
import { heapStats } from "bun:jsc";
import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test";
import { bunEnv, bunExe, expectRssDeltaBelow, isWindows, tempDir, tls } from "harness";
import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { open } from "node:fs/promises";
import { join } from "node:path";
import zlib from "node:zlib";

const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("native") });
const { origin } = server.url;
afterAll(() => server.stop(true));

const slots = globalThis as any;
const [first, second] = [1, 2].map(version => Symbol.for(`undici.globalDispatcher.${version}`));
afterEach(() => void (delete slots[first], delete slots[second]));

/** What a dispatcher does with one request, in the callbacks of undici 5 to 7 or in those of 7 and 8. */
function hopOf(isLegacy: boolean, opts: any, handler: any) {
  const controller = {
    abort: (reason: unknown) => void hop.aborts.push(reason),
    pause: () => void (hop.isPaused = true),
    resume: () => void ((hop.isPaused = false), hop.onResume()),
  };
  const pauseIf = (result: unknown) => result === false && controller.pause();
  const raw = (headers: object) => Object.entries(headers).flatMap(pair => pair.map(it => Buffer.from(it, "latin1")));
  const hop = {
    opts,
    handler,
    aborts: [] as unknown[],
    isPaused: false,
    onResume() {},
    connect: () => (isLegacy ? handler.onConnect(controller.abort) : handler.onRequestStart(controller, null)),
    head: (status: any, headers = {}, text = "OK") =>
      isLegacy
        ? pauseIf(handler.onHeaders(status, raw(headers), controller.resume, text))
        : handler.onResponseStart(controller, status, headers, text),
    data: (chunk: string | Uint8Array) =>
      isLegacy ? pauseIf(handler.onData(Buffer.from(chunk))) : handler.onResponseData(controller, Buffer.from(chunk)),
    end: () => (isLegacy ? handler.onComplete([]) : handler.onResponseEnd(controller, {})),
    fail: (error: unknown) => (isLegacy ? handler.onError(error) : handler.onResponseError(controller, error)),
    open: (status = 200, head = {}, chunk: any = "part") => [hop.connect(), hop.head(status, head), hop.data(chunk)],
    reply: (status: number, head: object, chunk: any) => [hop.open(status, head, chunk), hop.end()],
  };
  return hop;
}
type Hop = ReturnType<typeof hopOf>;
type Script = (hop: Hop, index: number) => unknown;

function scripted(script: Script = () => {}, isLegacy = true): any {
  const hops: Hop[] = [];
  const dispatch = (opts: any, handler: any) =>
    script(hops[hops.push(hopOf(isLegacy, opts, handler)) - 1], hops.length - 1);
  return { hops, dispatch };
}
const named = (name: string) => scripted(hop => hop.reply(200, {}, name));
const { withRoute, asNativeError, fetchWithoutDispatcher, routeOrDispatcher } = fetchDispatcherInternals;
const routed = (route: object | null) => withRoute(named("called"), () => route && { __proto__: null, ...route });
const text = async (input: any, init?: object) => (await fetch(input, init)).text();
const rejection = (promise: Promise<unknown>): Promise<any> => promise.then(expect.unreachable as any, error => error);
const latin1 = async (body: any) => Buffer.concat(await Array.fromAsync<Uint8Array>(body)).toString("latin1");
const turn = () => new Promise(setImmediate);
/** For what takes turns of the event loop and no I/O. */
async function until(condition: () => unknown) {
  for (let turns = 0; turns < 100; turns++) if ((await turn(), condition())) return;
  expect.unreachable(`never ${condition}`);
}
const collectUntil = (condition: () => unknown) => until(() => (Bun.gc(true), condition()));

describe("which dispatcher", () => {
  test("init, then an object input, then a Request, then the global ones", async () => {
    slots[second] = named("global 2");
    expect(await text(origin)).toBe("global 2");
    slots[first] = named("global 1");
    expect(await text(origin)).toBe("global 1");
    const request = new Request(origin, { dispatcher: named("request") });
    expect(await text(request)).toBe("request");
    expect(await text({ url: origin, dispatcher: named("object") })).toBe("object");
    expect(await text(request, { dispatcher: named("init") })).toBe("init");
    expect(await (await Bun.fetch(request, { dispatcher: named("init") })).text()).toBe("init");
    for (const dispatcher of [undefined, null, false, 0, ""] as any[]) {
      expect(await text(request, { dispatcher })).toBe("request");
      expect(await text(new Request(origin, { dispatcher }))).toBe("global 1");
    }
    // What undici 8 stores for older versions.
    slots[first] = { ...named("wrapper"), constructor: { wrapHandler() {} } };
    expect(await text(origin)).toBe("global 2");
    delete slots[second];
    expect(await text(origin)).toBe("wrapper");
    for (slots[first] of [null, false, 0, ""]) expect(await text(origin)).toBe("native");
  });

  test("a Request keeps it", async () => {
    const requests = [Request, class extends Request {}].map(it => new it(origin, { dispatcher: named("kept") }));
    await collectUntil(() => true);
    for (const from of requests) {
      const copies = [from.clone(), new Request(from), new Request(origin, from), new Request(from, { method: "PUT" })];
      for (const copy of [from, ...copies]) expect(await text(copy)).toBe("kept");
      expect(await text(new Request(from, { dispatcher: named("other") }))).toBe("other");
      expect("dispatcher" in from).toBe(false);
    }
  });

  test("a value that cannot dispatch is not ignored", async () => {
    for (const dispatcher of [{}, { dispatch: 1 }, "text", true]) {
      const error = await rejection(text(origin, { dispatcher }));
      expect([error.message, error.cause.name]).toEqual(["fetch failed", "TypeError"]);
    }
    Object.defineProperty(slots, first, { configurable: true, get: () => expect.unreachable("getter") });
    expect((await rejection(fetch(origin))).message).toBe("getter");
  });

  test("one with a route of its own is not called", async () => {
    let route: object | null | undefined;
    const dispatcher = withRoute(named("called"), function (this: unknown) {
      return this === dispatcher && route;
    });
    const viaProxy = "http://a.invalid";
    for (const given of [dispatcher, undefined]) {
      slots[first] = given ? named("global") : dispatcher;
      const observe = async (url: string) => [await text(url, { dispatcher: given }), routeOrDispatcher(given)];
      route = undefined;
      expect(await observe(viaProxy)).toEqual(["called", dispatcher]);
      route = { proxy: origin };
      expect(await observe(viaProxy)).toEqual(["native", route]);
      route = null;
      expect(await observe(origin)).toEqual(["native", undefined]);
    }
    for (const heir of [Object.create(dispatcher), new Proxy(dispatcher, {}), { ...dispatcher }]) {
      expect(await text(origin, { dispatcher: heir })).toBe("called");
    }
    slots[second] = named("second");
    expect(await text(origin)).toBe("second");
    slots[second] = routed({ proxy: origin });
    expect(await text(viaProxy)).toBe("native");
    withRoute(slots[second], () => expect.unreachable("route"));
    expect((await rejection(fetch(origin))).message).toBe("route");
  });

  test("a request with Proxy-Authorization takes no route that names a proxy", async () => {
    const headers = { "Proxy-Authorization": "" };
    slots[first] = routed({ proxy: origin, signal: AbortSignal.abort() });
    for (const dispatcher of [slots[first], undefined]) {
      expect([
        await text(origin, { dispatcher, headers }),
        await text(origin, { dispatcher, headers: new Headers(headers) }),
        await text(origin, { dispatcher, headers, method: "POST", body: Bun.file(import.meta.path) }),
        await text(origin, { dispatcher, headers: { ...headers, connection: "upgrade", upgrade: "a" } }),
        await text(new Request(origin, { dispatcher, headers } as object)),
        await text({ url: origin, headers }, { dispatcher }),
      ]).toEqual(Array(6).fill("called"));
    }
    expect(await text(origin, { dispatcher: routed({ proxy: null }), headers })).toBe("called");
    for (const route of [null, {}, { proxy: false }])
      expect(await text(origin, { dispatcher: routed(route), headers })).toBe("native");
  });

  test("a file does not go through what script can replace", async () => {
    const dispatcher = scripted(async hop => hop.reply(200, {}, await latin1(hop.opts.body)));
    using _ = spyOn(Blob.prototype, "stream").mockImplementation(expect.unreachable as any);
    const body = Bun.file(import.meta.path).slice(0, 6);
    expect(await text(origin, { method: "POST", body, dispatcher })).toBe("import");
  });

  test("Bun's transport options win, except over a mock", async () => {
    using dir = tempDir("fetch-dispatcher", {});
    using session = new Bun.FetchSession();
    const unix = join(String(dir), "s");
    using _ = Bun.serve({ unix, fetch: () => new Response("native") });
    const options: object[] = [{ proxy: false }, { proxy: origin }, { protocol: "http1.1" }, { session }];
    options.push({ tls: { rejectUnauthorized: false } }, { tls: { serverName: "a" } });
    options.push({ tls: { checkServerIdentity() {} } }, ...(isWindows ? [] : [{ unix }]));
    const mock = { ...named("mock"), isMockActive: true };
    for (const option of options) {
      expect(await text(origin, { ...option, dispatcher: named("no") })).toBe("native");
      expect(await text(origin, { ...option, dispatcher: mock })).toBe("mock");
    }
    expect(await (await session.fetch(origin, { dispatcher: mock })).text()).toBe("native");
    for (const ignored of [{ tls: {} }, { proxy: "" }, { proxy: null }, { unix: "" }]) {
      expect(await text(origin, { ...ignored, dispatcher: named("yes") })).toBe("yes");
    }
  });

  test.each(["init", "input"])("`tls` and `proxy` that skip a dispatcher are parsed once: %s", async where => {
    using secure = Bun.serve({ port: 0, hostname: "127.0.0.1", tls, fetch: () => new Response("secure") });
    using proxy = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: it => new Response(it.headers.get("a")) });
    const send = (url: string, options: object, dispatcher = routed({})) =>
      where === "init" ? text(url, { ...options, dispatcher }) : text({ url, ...options }, { tls: {}, dispatcher });
    let reads = 0;
    const once = Object.defineProperty({}, "ca", { get: () => (reads++, tls.cert) });
    expect([await send(secure.url.href, { tls: once }), reads]).toEqual(["secure", 1]);
    expect(await send(origin, { proxy: { url: proxy.url, headers: new Map([["a", "b"]]).entries() } })).toBe("b");
    expect(await send(secure.url.href, { tls: {} }, routed({ tls: { ca: tls.cert } }))).toBe("secure");
    expect(await send(origin, { proxy: {} }, routed({ proxy: { url: proxy.url, headers: { a: "c" } } }))).toBe("c");
  });

  test("a route is followed as a whole or not at all", async () => {
    using proxy = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("proxy") });
    using secure = Bun.serve({ port: 0, hostname: "127.0.0.1", tls, fetch: () => new Response("secure") });
    using session = new Bun.FetchSession();
    using sessionOfRoute = new Bun.FetchSession({ proxy: proxy.url });
    const own: object[] = [{ proxy: false }, { protocol: "http1.1" }, { session }, { tls: { serverName: "a" } }];
    for (const route of [{ proxy: proxy.url }, { session: sessionOfRoute }]) {
      const dispatcher = routed(route);
      for (const option of own) {
        expect(await text(origin, { ...option, dispatcher })).toBe("native");
        expect(await text({ url: origin, ...option }, { dispatcher })).toBe("proxy");
        expect(await (await fetchWithoutDispatcher(origin, option, route)).text()).toBe("proxy");
      }
      for (const ignored of [{ tls: {} }, { proxy: "" }, { proxy: null }, { unix: "" }, { session: null }]) {
        expect(await text(origin, { ...ignored, dispatcher })).toBe("proxy");
      }
    }
    expect(await text(origin, { dispatcher: routed({ session: sessionOfRoute, proxy: false }) })).toBe("native");
    expect(await text({ url: origin, proxy: proxy.url }, { dispatcher: routed({ proxy: false }) })).toBe("native");
    expect(await text({ url: origin, proxy: proxy.url }, { dispatcher: routed({ protocol: "no" }) })).toBe("proxy");
    expect((await rejection(text(origin, { dispatcher: routed({ protocol: "no" }) }))).message).toContain("protocol");

    const dispatcher = routed({ tls: { rejectUnauthorized: false } });
    expect(await text(secure.url, { dispatcher })).toBe("secure");
    using trusting = new Bun.FetchSession({ tls: { ca: tls.cert } });
    expect(await text(secure.url, { tls: {}, dispatcher: routed({ session: trusting }) })).toBe("secure");
    for (const option of own) {
      expect((await rejection(text(secure.url, { ...option, dispatcher }))).code).toBe("DEPTH_ZERO_SELF_SIGNED_CERT");
    }
  });

  test("`keepalive` of the request wins over that of a route", async () => {
    using echo = Bun.serve({ port: 0, fetch: request => new Response(request.headers.get("connection")) });
    const dispatcher = routed({ keepalive: false });
    expect(await text(echo.url, { dispatcher })).toBe("");
    expect(await text(echo.url, { dispatcher, keepalive: true })).toBe("keep-alive");
  });

  test("the signal of a route aborts what has not arrived yet", async () => {
    const big = Buffer.alloc(8 << 20, "a");
    const arrived = Promise.withResolvers<void>();
    let requests = 0;
    const replies: Record<string, () => Response | Promise<Response>> = {
      "/head": () => (++requests === 3 && arrived.resolve(), new Promise(() => {})),
      "/body": () => new Response(new ReadableStream({ start: controller => controller.enqueue("part") })),
      "/whole": () => new Response("whole"),
      "/packed": () => new Response(zlib.gzipSync(big), { headers: { "content-encoding": "gzip" } }),
    };
    using slow = Bun.serve({ port: 0, fetch: request => replies[new URL(request.url).pathname]() });
    const [agent, own, cancelled] = [new AbortController(), new AbortController(), Promise.withResolvers()];
    const route = { signal: agent.signal };
    const send = (path: string, init?: object) => fetch(slow.url + path, { ...init, dispatcher: routed(route) });
    const upload = new ReadableStream({ start: controller => controller.enqueue("a"), cancel: cancelled.resolve });
    const pending = [
      send("head"),
      send("head", { method: "POST", body: upload }),
      send("head", { signal: own.signal }),
    ];
    const [body, whole, packed] = await Promise.all([send("body"), send("whole"), send("packed")]);
    await arrived.promise;
    (own.abort("own"), agent.abort("agent"));
    const reasons = [...pending, body.text(), fetchWithoutDispatcher(origin, {}, route)].map(rejection);
    expect(await Promise.all(reasons)).toEqual(["agent", "agent", "own", "agent", "agent"]);
    await cancelled.promise;
    expect([await whole.text(), (await packed.bytes()).length]).toEqual(["whole", big.length]);
  });

  test("the input cannot go around it", async () => {
    expect(await text({ url: "http://a.invalid", proxy: origin })).toBe("native");
    const options: object[] = [{ proxy: false }, { proxy: origin }, { protocol: "http1.1" }, { unix: "a" }];
    options.push({ tls: { serverName: "a" } }, { session: {} });
    slots[first] = named("global");
    for (const option of options) {
      expect(await text({ url: origin, ...option }, { dispatcher: named("given") })).toBe("given");
      expect(await text({ url: origin, ...option })).toBe("global");
    }
    expect(await text({ url: "http://a.invalid", proxy: origin }, { protocol: "http1.1" })).toBe("native");
    slots[first].isMockActive = true;
    expect((await rejection(text({ url: origin, dispatcher: {} }, { proxy: false }))).message).toBe("fetch failed");

    using dir = tempDir("fetch-dispatcher", { file: "local" });
    const [file, dispatcher] = [Bun.pathToFileURL(join(String(dir), "file")), named("no")];
    const s3 = { endpoint: origin, accessKeyId: "a", secretAccessKey: "a" };
    for (const url of [file, "s3://a/b"]) {
      expect((await rejection(text(url, { dispatcher, s3 }))).code).toBe("ERR_INVALID_ARG_VALUE");
      expect((await rejection(text(new Request(url, { dispatcher }), { s3 }))).code).toBe("ERR_INVALID_ARG_VALUE");
      for (const route of [{ proxy: false }, { tls: {} }, { session: {} }]) {
        expect((await rejection(text(url, { dispatcher: routed(route), s3 }))).code).toBe("ERR_INVALID_ARG_VALUE");
      }
    }
    for (const init of [{ s3 }, { s3, dispatcher: routed(null) }, { s3, dispatcher: routed({ protocol: "no" }) }]) {
      expect([await text(file, init), await text("s3://a/b", init)]).toEqual(["local", "native"]);
    }
    for (const url of ["data:,local", URL.createObjectURL(new Blob(["local"]))]) {
      expect(await text(url, { dispatcher })).toBe("local");
    }
  });

  test.each(["node-fetch", "isomorphic-fetch", "@vercel/fetch"])("%s ignores it", async name => {
    const send = name === "@vercel/fetch" ? require(name)() : require(name);
    slots[first] = named("no");
    expect(await text(origin)).toBe("no");
    expect(await (await send(origin, { dispatcher: named("no") })).text()).toBe("native");
    expect(await (await send(new Request(origin, { dispatcher: named("no") }))).text()).toBe("native");
    expect(await (await send(origin, {}, { protocol: "no" })).text()).toBe("native");
  });

  test("preconnect() dials nothing under a global one that decides who the peer is", async () => {
    let connections = 0;
    const opened = Promise.withResolvers<void>();
    const socket = { open: () => (connections++, opened.resolve()), data() {} };
    using dialed = Bun.listen({ port: 0, hostname: "127.0.0.1", socket });
    for (slots[first] of [named(""), routed({ proxy: origin }), routed({ keepalive: true })]) {
      expect(connections).toBe(0);
      fetch.preconnect(`http://127.0.0.1:${dialed.port}`);
      // The HTTP thread takes its work in order.
      expect(await text(origin, { proxy: false, keepalive: false })).toBe("native");
    }
    // preconnect() does nothing on Windows.
    if (!isWindows) await opened.promise;
    expect(connections).toBe(isWindows ? 0 : 1);
  });

  test("a ShadowRealm has global ones of its own", async () => {
    slots[first] = named("host");
    const realm = new ShadowRealm();
    const send: any = realm.evaluate(`done => void fetch("${origin}").then(r => r.text(), e => e.cause).then(done)`);
    expect(await new Promise(send)).toBe("native");
    realm.evaluate(`globalThis[Symbol.for("${first.description}")] = { dispatch: (_, h) => h.onError("realm") }; 0`);
    expect([await new Promise(send), await text(origin)]).toEqual(["realm", "host"]);
  });
});

describe("opts", () => {
  async function optsOf(init: object, more?: object, url = origin) {
    const dispatcher = Object.assign(named(""), more);
    await text(url, { ...init, dispatcher });
    return dispatcher.hops[0].opts;
  }
  /** What fetch() adds when it sends by itself, but for what belongs to the connection. */
  async function defaultHeaders() {
    using echo = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: request => Response.json(request.headers) });
    const { host, connection, ...defaults } = await (await fetch(echo.url, { proxy: false })).json();
    return defaults;
  }

  test("without a body", async () => {
    const dropped = ["Host", "Expect", "Upgrade", "Keep-Alive", "Transfer-Encoding", "Connection"];
    const defaults = await defaultHeaders();
    expect(defaults).toMatchObject({
      "user-agent": navigator.userAgent,
      "accept": "*/*",
      "accept-encoding": "gzip, deflate, br, zstd",
    });
    const headers = [["Accept", "a/b"], ["X-Case", "\xe9"], ...dropped.map(name => [name, "websocket"])];
    expect(await optsOf({ headers }, {}, `http://u:p@${server.url.host}/a b?#fragment`)).toStrictEqual({
      path: "/a%20b?",
      origin,
      method: "GET",
      body: null,
      __mockAgentBodyForDispatch: null,
      __bunFetch: true,
      headers: { ...defaults, "accept": "a/b", "X-Case": "\xe9", "authorization": "Basic dTpw" },
      maxRedirections: 0,
    });
    expect(await optsOf({ timeout: 1500 })).toMatchObject({ headersTimeout: 1500, bodyTimeout: 1500 });
    expect(await optsOf({ timeout: false })).toMatchObject({ headersTimeout: 0, bodyTimeout: 0 });
    expect(await optsOf({ keepalive: false })).toMatchObject({ reset: true });
    expect(await optsOf({ headers: { connection: "close" } })).toMatchObject({ reset: true });
    expect((await optsOf({ decompress: false })).headers).not.toHaveProperty("accept-encoding");
    expect((await rejection(text("localhost:1/a b", { dispatcher: named("") }))).code).toBe("InvalidURL");
  });

  test("with a body", async () => {
    // Long enough for sendfile.
    const content = Buffer.alloc(40_000, "a=1").toString();
    using dir = tempDir("fetch-dispatcher", { file: content });
    for (const body of [content, Buffer.from(content), new Blob([content]), Bun.file(join(String(dir), "file"))]) {
      const opts = await optsOf({ method: "POST", body, headers: { "content-length": "1" } });
      expect([opts.headers["content-length"], await latin1(opts.body)]).toEqual(["40000", content]);
    }
    const chunks = ["\xe9", new Uint8Array([97]), new Uint16Array([98]), new Uint8Array([99]).buffer];
    const streamed = await optsOf({ method: "PUT", body: ReadableStream.from(chunks) });
    expect(streamed.headers).toStrictEqual(await defaultHeaders());
    expect(await latin1(streamed.body)).toBe("\xc3\xa9ab\0c");
  });

  test("a file comes in pieces, and again after a 307", async () => {
    const content = Buffer.alloc(1 << 20, "abc").toString();
    using dir = tempDir("fetch-dispatcher", { file: content });
    const body = Bun.file(join(String(dir), "file")).slice(1, 1 << 30);
    const seen: unknown[] = [];
    const dispatcher = scripted(async (hop, index) => {
      const pieces = await Array.fromAsync<Uint8Array>(hop.opts.body ?? []);
      seen.push([hop.opts.headers["content-length"], pieces.length > 1, (await latin1(pieces)) === content.slice(1)]);
      hop.reply([307, 303, 200][index], { location: "/" }, "");
    });
    await text(origin, { method: "POST", body, dispatcher });
    const whole = [`${content.length - 1}`, true, true];
    expect(seen).toEqual([whole, whole, [undefined, false, false]]);
    const source = async (init: object) => (await optsOf({ method: "PUT", ...init }, { isMockActive: true })).body;
    expect((await source({ body })).size).toBe(content.length - 1);
    await using handle = await open(join(String(dir), "file"));
    expect(await source({ body: Bun.file(handle.fd) })).toHaveLength(content.length);
    expect(await source({ body, compress: true })).toBeInstanceOf(Uint8Array);
  });

  test("a mock gets the source of the body", async () => {
    const [bytes, stream] = [new TextEncoder().encode("a=é"), ReadableStream.from(["a=é"])];
    const cases = [["a=é"], [new URLSearchParams("a=é"), "a=%C3%A9"], [bytes], [new Blob(["a=é"]), bytes], [stream]];
    for (const [body, source = body] of cases) {
      const opts = await optsOf({ method: "POST", body }, { isMockActive: true });
      expect(opts.body).toEqual(source);
      expect(await latin1(opts.__mockAgentBodyForDispatch)).toStartWith("a=");
    }
    const compressed = await optsOf({ method: "POST", body: "a", compress: true }, { isMockActive: true });
    expect(compressed.body).toBeInstanceOf(Uint8Array);
  });

  test("the source of the upload hears of return() and of an abort, and its error fails the request", async () => {
    const reasons: unknown[] = [];
    const source = () => new ReadableStream({ pull: c => c.enqueue("a"), cancel: reason => void reasons.push(reason) });
    for await (const _ of (await optsOf({ method: "POST", body: source() })).body) break;
    for (const script of [() => {}, (hop: Hop) => hop.opts.body.next()]) {
      const controller = new AbortController();
      const init = { method: "POST", body: source(), signal: controller.signal, dispatcher: scripted(script) };
      const aborted = rejection(fetch(origin, init));
      controller.abort("reason");
      expect(await aborted).toBe("reason");
    }
    expect(reasons).toEqual([undefined, "reason", "reason"]);
    const dispatcher = scripted(hop => (hop.connect(), latin1(hop.opts.body)));
    const body = new ReadableStream({ pull: c => c.error("source") });
    expect((await rejection(fetch(origin, { method: "POST", body, dispatcher }))).cause).toBe("source");
    expect(dispatcher.hops[0].aborts).toEqual(["source"]);
  });
});

describe.each(["legacy", "controller"])("%s callbacks", protocol => {
  let hops: Hop[];
  function send(script: Script, init?: object) {
    const dispatcher = scripted(script, protocol === "legacy");
    hops = dispatcher.hops;
    return fetch(origin, { ...init, dispatcher });
  }
  const read = async (script: Script, init?: object) => (await send(script, init)).text();

  test("make the Response, inside dispatch() or later", async () => {
    for (const wait of [() => {}, turn]) {
      const response = await send(async hop => {
        (hop.head(103, { link: "a" }), await wait());
        (hop.head("201", { A: " \xe9 " }, "Made"), await wait());
        for (const chunk of ["a", "", "b"]) (hop.data(chunk), await wait());
        (hop.end(), hop.data("late"), hop.fail(new Error("late")), hop.end());
      });
      const { status, statusText, url, headers } = response;
      expect([status, statusText, url, [...headers]]).toEqual([201, "Made", origin + "/", [["a", "\xe9"]]]);
      expect(await response.text()).toBe("ab");
    }
    expect((await send(hop => hop.reply(200, {}, "a"), { method: "HEAD" })).body).toBe(null);
    for (const status of [204, 205, 304]) {
      expect((await send(hop => hop.open(status))).body).toBe(null);
      hops[0].data("nobody wants this");
      await until(() => hops[0].aborts.length);
    }
    // The dispatcher says where the body ends.
    expect(await read(hop => hop.reply(200, { "content-length": "1", "transfer-encoding": "a" }, "abc"))).toBe("abc");
  });

  test("work on a copy, detached and patched", async () => {
    const seen: string[] = [];
    const patch = (handler: any) => {
      for (const name of ["onConnect", "onHeaders", "onData", "onComplete"]) {
        const original = handler[name];
        handler[name] = (...args: unknown[]) => (seen.push(name), original(...args));
      }
      return handler;
    };
    const detach = (h: any) => Object.fromEntries(Object.entries<any>(h).map(([k, f]) => [k, f.bind(undefined)]));
    for (const wrap of [(h: any) => ({ ...h }), Object.create, detach, patch, (h: any) => patch({ ...h })]) {
      expect(await read(hop => hopOf(protocol === "legacy", {}, wrap(hop.handler)).reply(200, {}, "ok"))).toBe("ok");
    }
    expect(seen.join()).toBe("onConnect,onHeaders,onData,onComplete,onConnect,onHeaders,onData,onComplete");
  });

  test("are held to what a server can send", async () => {
    const heads: [any, object?, string?][] = [[99], [1000], ["a"], [200, { "a b": "1" }], [200, { "": "1" }]];
    heads.push([200, { a: "1\r\nb: 2" }], [200, { a: "\0" }], [200, {}, "a\nb"]);
    const later = async (hop: Hop) => (hop.open(), await turn(), hop.head(200));
    const scripts: Script[] = [hop => hop.data("a"), hop => (hop.data("a"), hop.head(200)), later];
    scripts.push(hop => (hop.head(200), hop.head(200)));
    scripts.push(...heads.map(head => (hop: Hop) => hop.head(...head)));
    for (const script of scripts) {
      expect((await rejection(read(hop => (hop.connect(), script(hop, 0))))).code).toBe("Malformed_HTTP_Response");
      expect(hops[0].aborts).not.toBeEmpty();
    }
    expect((await rejection(send(hop => hop.end()))).code).toBe("Malformed_HTTP_Response");
    const long = { a: Buffer.alloc(1 << 20, "a").toString() };
    expect((await rejection(send(hop => hop.head(200, long)))).code).toBe("ResponseHeadersTooLarge");
    const { promise: destroyed, resolve: destroy } = Promise.withResolvers();
    const upgrade = (hop: Hop) => hop.handler.onRequestUpgrade(null, 101, {}, { destroy });
    expect([(await rejection(send(upgrade))).message, await destroyed]).toEqual(["fetch failed", undefined]);
  });

  test("report errors as the cause", async () => {
    const shape = ({ name, message, code, cause }: any) => ({ name, message, code, cause });
    for (const cause of [Object.assign(new Error("a"), { code: "E" }), AbortSignal.abort().reason, undefined, "a"]) {
      const expected = { name: "TypeError", code: cause?.code, cause };
      const throws = () => {
        throw cause;
      };
      for (const fail of [(hop: Hop) => hop.fail(cause), throws]) {
        const early = await rejection(send(fail));
        expect(shape(early)).toEqual({ ...expected, message: "fetch failed" });
        expect(Object.keys(early)).not.toContain("cause");
        const response = await send(hop => (hop.open(), fail(hop)));
        expect(shape(await rejection(response.text()))).toEqual({ ...expected, message: "terminated" });
      }
    }
    const own = asNativeError(new Error("of the native client"));
    expect(await rejection(send(hop => hop.fail(own)))).toBe(own);
    expect(await rejection((await send(hop => (hop.open(), hop.fail(own)))).text())).toBe(own);
  });

  test("follow redirects by the rules of fetch()", async () => {
    const steps: Script[] = [
      hop => hop.reply(307, { location: "/ended" }, "a"),
      hop => hop.open(307, { location: "http://127.0.0.1:1/open" }),
      hop => (hop.open(307, { location: "/failed" }), hop.fail(1)),
      async hop => (await turn(), await turn(), hop.open(303, { location: "/last" })),
      hop => (hops[3].data("stale"), hops[1].fail(1), hop.reply(200, {}, "ok")),
    ];
    const init = { method: "POST", body: "body", headers: { authorization: "secret" }, compress: "gzip" };
    const response = await send((hop, index) => steps[index](hop, index), init);
    expect([response.url, response.redirected, await response.text()]).toEqual(["http://127.0.0.1:1/last", true, "ok"]);
    const seen = [];
    for (const { opts, aborts } of hops) {
      const gzip = Buffer.from(await latin1(opts.body ?? []), "latin1");
      expect(opts.headers["content-length"] ?? "0").toBe(`${gzip.length}`);
      const body = opts.headers["content-encoding"] && `${zlib.gunzipSync(gzip)}`;
      seen.push([opts.method, opts.origin + opts.path, opts.headers.authorization, body, aborts.length]);
    }
    expect(seen).toEqual([
      ["POST", origin + "/", "secret", "body", 0],
      ["POST", origin + "/ended", "secret", "body", 1],
      ["POST", "http://127.0.0.1:1/open", undefined, "body", 0],
      ["POST", "http://127.0.0.1:1/failed", undefined, "body", 1],
      ["GET", "http://127.0.0.1:1/last", undefined, undefined, 0],
    ]);
    const moved = (init: object) => read(hop => hop.reply(307, { location: "/" }, "moved"), init);
    expect(await moved({ redirect: "manual" })).toBe("moved");
    expect((await rejection(moved({ redirect: "error" }))).code).toBe("UnexpectedRedirect");
    expect((await rejection(moved({ maxRedirects: 2 }))).code).toBe("TooManyRedirects");
    expect((await rejection(moved({ method: "PUT", body: ReadableStream.from("a") }))).message).toContain("replayed");
  });

  test("are decoded a step at a time", async () => {
    const { gzipSync: gzip, deflateSync: deflate, brotliCompressSync: br, zstdCompressSync: zstd } = zlib;
    for (const [coding, encode] of Object.entries({ gzip, deflate, br, zstd })) {
      const encoded = encode("hello hello");
      const split = async (hop: Hop) => {
        hop.open(200, { "content-encoding": coding }, encoded.subarray(0, 5));
        (await turn(), hop.data(encoded.subarray(5)), hop.end());
      };
      expect(await read(split)).toBe("hello hello");
      expect(await (await send(split, { decompress: false })).bytes()).toEqual(encoded);
    }
    const headers = { "content-encoding": "gzip" };
    expect((await rejection(read(hop => hop.open(200, headers, "not gzip, not gzip")))).code).toBe("ZlibError");
    expect(hops[0].aborts).toHaveLength(1);
    const bomb = gzip(Buffer.alloc(8 << 20));
    for (const how of ["open", "reply"] as const) {
      let total = 0;
      for await (const chunk of (await send(hop => hop[how](200, headers, bomb))).body!) {
        expect(chunk.length).toBeLessThanOrEqual(1 << 20);
        if ((total += chunk.length) === 8 << 20) break;
      }
    }
  });

  test("pause for a consumer that is behind, and resume for one that reads", async () => {
    const response = await send(hop => hop.open());
    const [hop] = hops;
    let sent = 4;
    await until(() => hop.isPaused || (hop.data(new Uint8Array(65536)), void (sent += 65536)));
    expect(sent).toBeLessThanOrEqual(1 << 20);
    hop.onResume = hop.end;
    expect((await response.bytes()).length).toBe(sent);
    // One that sends nothing until it is asked.
    const pulled = (hop: Hop, n: number) => (hop.open(), (hop.onResume = () => (n++ < 3 ? hop.data("a") : hop.end())));
    expect([await read(pulled), await latin1((await send(pulled)).body)]).toEqual(["partaaa", "partaaa"]);
    const broken = (hop: Hop) => (hop.open(), (hop.onResume = () => expect.unreachable("resume")));
    expect((await rejection(read(broken))).message).toBe("resume");
  });

  test("hear of an abort, which does not wait for them", async () => {
    const cases: [(hop: Hop, abort: () => void, index: number) => unknown, number[]][] = [
      [(hop, abort) => (abort(), hop.connect()), [1]],
      [(hop, abort) => (hop.connect(), abort(), hop.reply(200, {}, "late")), [2]],
      [(hop, abort) => (hop.connect(), hop.connect(), queueMicrotask(abort)), [2]],
      [(hop, abort) => (hop.reply(302, { location: "/" }, ""), abort()), [0]],
      [(hop, abort, index) => (index ? (hop.connect(), abort()) : hop.reply(302, { location: "/" }, "")), [0, 1]],
      [(hop, abort) => (hop.open(), setImmediate(abort)), [1]],
    ];
    for (const [step, aborts] of cases) {
      const controller = new AbortController();
      const script: Script = (hop, index) => step(hop, () => controller.abort("reason"), index);
      expect(await rejection(read(script, { signal: controller.signal }))).toBe("reason");
      expect(hops.map(hop => hop.aborts)).toEqual(aborts.map(n => Array(n).fill("reason")));
    }
    expect([await rejection(send(() => {}, { signal: AbortSignal.abort("reason") })), hops]).toEqual(["reason", []]);
    await (await send(hop => hop.open())).body!.cancel();
    await collectUntil(() => hops[0].aborts.length);
  });
});

test("raw headers come in several forms", async () => {
  // undici 7.0 to 7.19 decodes the values as UTF-8.
  const parsed = { ":status": 200, "a": ["1", "2"], "b": "é€", "set-cookie": ["c", "d"] };
  const heads: ((handler: any) => void)[] = [
    handler => handler.onHeaders(200, Object.entries(parsed).flat(), undefined),
    handler => handler.onHeaders(200, parsed, undefined),
    handler => handler.onResponseStart({ rawHeaders: ["stale", "1"] }, 200, parsed),
    handler => handler.onResponseStart({ rawHeaders: Object.entries(parsed).flat() }, 200, null),
  ];
  for (const head of heads) {
    const { headers } = await fetch(origin, { dispatcher: scripted(hop => (head(hop.handler), hop.end())) });
    expect(headers.toJSON()).toEqual({ "a": "1, 2", "b": "\xc3\xa9\xe2\x82\xac", "set-cookie": ["c", "d"] } as any);
  }
});

test("headers are counted as the native client counts them", async () => {
  const send = (count: number) => {
    const head = (hop: Hop) => hop.handler.onHeaders(200, ["a", Array(count - 1).fill("1"), "b", "2"]);
    return fetch(origin, { dispatcher: scripted(hop => (head(hop), hop.end())) });
  };
  expect((await send(1000)).headers.get("b")).toBe("2");
  expect((await rejection(send(1001))).code).toBe("ResponseHeadersTooLarge");
});

test("a dispatcher runs in the async context of fetch(), can fetch, and is the only one to publish", async () => {
  const store = new AsyncLocalStorage();
  const seen: unknown[] = [];
  const onCreate = ({ request }: any) => void seen.push(request.path);
  subscribe("undici:request:create", onCreate);
  using _ = { [Symbol.dispose]: () => unsubscribe("undici:request:create", onCreate) };
  const dispatcher = scripted(async (hop, index) => {
    seen.push(store.getStore());
    if (index === 0) return store.exit(() => setImmediate(() => hop.reply(302, { location: "/next" }, "")));
    hop.reply(200, {}, (await text(origin + "/inner")) + (await text(origin, { dispatcher: named(" nested") })));
  });
  expect(await store.run("store", () => text(origin, { dispatcher }))).toBe("native nested");
  expect(seen).toEqual(["store", "store", "/inner"]);
});

test("a global dispatcher is the host's, and a given one goes with the ModuleGraph that fetches", async () => {
  const [store, seen] = [new AsyncLocalStorage(), [] as string[]];
  const logs = (name: string) =>
    scripted(hop => {
      hop.handler.onConnect(() => seen.push(`${name} abort in ${store.getStore()}`));
      setImmediate(() => seen.push(`${name} timer in ${store.getStore()}`));
    });
  slots[first] = logs("global");
  const graph = new Bun.ModuleGraph();
  store.run("store", () => graph.run(() => void (fetch(origin, { dispatcher: logs("given") }), fetch(origin))));
  graph.dispose();
  await until(() => seen.length > 1);
  expect(seen.sort()).toEqual(["global abort in store", "global timer in store"]);
});

describe("collection", () => {
  /** Keeps nothing of a request. */
  const forgetful = (script: Script): any => ({ dispatch: (opts: any, h: any) => script(hopOf(true, opts, h), 0) });
  const paused = (size: number) =>
    forgetful(hop => (hop.open(200, {}, new Uint8Array(size)), (hop.onResume = () => (hop.data("a"), hop.end()))));

  test.each([1, 1 << 20])("a body that waits for its consumer after %d bytes can still be read", async size => {
    const response = await fetch(origin, { dispatcher: paused(size) });
    const stream = await fetch(origin, { dispatcher: paused(size) }).then(response => response.body);
    await collectUntil(() => true);
    expect([(await response.bytes()).length, (await latin1(stream)).length]).toEqual([size + 1, size + 1]);
  });

  test.each<[string, (response: Response) => unknown, unknown, string]>([
    ["text()", response => response.text(), "part", "resume"],
    ["a reader", response => latin1(response.body), "part", "resume"],
    ["cancel()", response => response.body!.cancel(), undefined, "abort"],
  ])("what only the request keeps is there for %s without the Response", async (_, consume, result, heard) => {
    const [store, seen] = [new AsyncLocalStorage(), [] as string[]];
    const dispatcher = forgetful(hop => {
      (hop.open(), hop.handler.onConnect(() => seen.push(`abort in ${store.getStore()}`)));
      hop.onResume = () => (seen.push(`resume in ${store.getStore()}`), hop.end());
    });
    const responses = await Promise.all([1, 2, 3, 4].map(() => store.run("store", fetch, origin, { dispatcher })));
    await turn();
    const results = Promise.all(responses.splice(0).map(consume));
    Bun.gc(true);
    expect(await results).toEqual(Array(4).fill(result));
    await until(() => seen.length === 4);
    expect(seen).toEqual(Array(4).fill(`${heard} in store`));
  });

  test("a store, a dispatcher or a realm that leads to an unread Response does not keep it", async () => {
    const store = new AsyncLocalStorage<any>();
    let [collected, aborts] = [0, 0];
    const registry = new FinalizationRegistry(() => collected++);
    const realms = () => heapStats().objectTypeCounts.GlobalObject;
    const [connections, before] = [[] as object[], realms()];
    const inRealm = /* js */ `done => void fetch("${origin}", {
      dispatcher: { dispatch: (_, handler) => handler.onHeaders(200, [], () => {}) },
    }).then(response => done(void (globalThis.response = response)))`;
    for (let i = 0; i < 8; i++) {
      await store.run({}, async () => {
        const opened = (hop: Hop) => (hop.open(), hop.handler.onConnect(() => aborts++), connections.push(hop.handler));
        const dispatcher = forgetful(hop => hop.open());
        store.getStore().response = await fetch(origin, { dispatcher: forgetful(opened) });
        dispatcher.response = await fetch(origin, { dispatcher });
        for (const { response } of [store.getStore(), dispatcher])
          (i % 2 && response.body, registry.register(response, 0));
      });
      await new Promise(new ShadowRealm().evaluate(inRealm) as any);
    }
    await collectUntil(() => collected > 12 && aborts > 4 && realms() < before + 4);
  });

  test("a Response that nobody can read aborts the request, and one that is over leaves nothing behind", async () => {
    const count = (type: string) => heapStats().objectTypeCounts[type] ?? 0;
    const types = ["FetchDispatch", "Response", "ReadableStream"];
    await collectUntil(() => true);
    const before = types.map(count);
    let aborts = 0;
    const connections = new Set<Hop>();
    const unread = (hop: Hop) => {
      (hop.open(), connections.add(hop), hop.handler.onConnect(() => (aborts++, connections.delete(hop))));
    };
    const scripts: Script[] = [hop => hop.reply(200, {}, "a"), hop => hop.reply(302, { location: "/" }, ""), unread];
    scripts.push(...[(hop: Hop) => hop.fail(1), (hop: Hop) => (hop.open(), hop.fail(1)), () => {}]);
    for (let i = 0; i < 12; i++) {
      for (const script of scripts) {
        const controller = new AbortController();
        const init = { method: "POST", body: new ReadableStream(), signal: controller.signal };
        const pending = fetch(origin, { ...init, dispatcher: forgetful(script) });
        if (script.length === 0) controller.abort();
        await pending.then(response => i % 2 && void response.body, Boolean);
      }
    }
    await collectUntil(() => aborts > 7 && types.every((type, i) => count(type) < before[i] + 8));
  });

  test("a request that nothing can end any more leaves nothing behind", async () => {
    const left = () => heapStats().objectTypeCounts.FetchDispatch ?? 0;
    const before = (Bun.gc(true), left());
    const redirects = (hop: Hop) => hop.opts.path === "/" && hop.reply(303, { location: "/b" }, "");
    for (const script of [() => {}, (hop: Hop) => hop.connect(), redirects, (hop: Hop) => hop.open()]) {
      for (let i = 0; i < 12; i++) {
        const init = [{}, { signal: new AbortController().signal }, { method: "PUT", body: new ReadableStream() }][
          i % 3
        ];
        void fetch(origin, { ...init, dispatcher: forgetful(script) }).then(async it => [await it.text(), it]);
      }
    }
    await collectUntil(() => left() < before + 4);
  });

  test.each<[string, (signal: AbortSignal) => [input: any, init?: object]]>([
    ["init", signal => [origin, { signal }]],
    ["any()", signal => [origin, { signal: AbortSignal.any([signal]) }]],
    ["a Request", signal => [new Request(origin, { signal })]],
  ])("a timeout in %s does not keep the store of a request that is over", async (_, argumentsOf) => {
    const store = new AsyncLocalStorage<any>();
    const send = async (end: Script) => {
      const dispatcher = forgetful(hop => setImmediate(() => (hop.open(), setImmediate(end, hop, 0))));
      const [input, init] = argumentsOf(AbortSignal.timeout(1e6));
      const response = (store.getStore().response = await fetch(input, { ...init, dispatcher }));
      return { text: await response.text().catch(error => error.message), kept: new WeakRef(store.getStore()) };
    };
    const ends = [(hop: Hop) => hop.end(), (hop: Hop) => hop.fail(1)].flatMap(end => Array(4).fill(end));
    const results = await Promise.all(ends.map(end => store.run({}, send, end)));
    expect(results.map(it => it.text)).toEqual(["part", "terminated"].flatMap(it => Array(4).fill(it)));
    await collectUntil(() => results.filter(it => it.kept.deref()).length < 4);
  });

  test("a Response whose text() nothing can settle any more can still be touched", async () => {
    const left = () => heapStats().objectTypeCounts.FetchDispatch ?? 0;
    const before = (Bun.gc(true), left());
    const dispatcher = forgetful(hop => hop.open());
    const responses = await Promise.all(Array.from({ length: 8 }, () => fetch(origin, { dispatcher })));
    for (const response of responses) void response.text();
    await collectUntil(() => left() < before + 4);
    for (const response of responses) {
      expect([response.bodyUsed, response.body!.locked]).toEqual([true, true]);
      expect((await rejection(response.text())).code).toBe("ERR_BODY_ALREADY_USED");
    }
  });

  test("what can still end a request keeps it", async () => {
    const [store, controller, seen, held] = [
      new AsyncLocalStorage(),
      new AbortController(),
      [] as unknown[],
      [] as Hop[],
    ];
    const { signal } = controller;
    const hears = forgetful(hop => hop.handler.onConnect(() => seen.push(store.getStore())));
    const later = forgetful(hop =>
      hop.opts.path === "/" ? held.push(hop) : hop.reply(200, {}, `${store.getStore()}`),
    );
    const results = store.run("store", () => [
      text(origin, { dispatcher: hears, signal }),
      text(origin, { dispatcher: hears, signal: AbortSignal.any([signal]) }),
      text(new Request(origin, { signal }), { dispatcher: hears }),
      text(origin, { dispatcher: hears, signal: AbortSignal.timeout(1) }).catch(error => error.name),
      text(origin, { dispatcher: later }),
    ]);
    Bun.gc(true);
    await collectUntil(() => seen.length);
    controller.abort("aborted");
    held.pop()!.reply(302, { location: "/b" }, "");
    Bun.gc(true);
    const expected = ["aborted", "aborted", "aborted", "TimeoutError", "store"];
    expect(await Promise.all(results.map(it => it.catch(error => error)))).toEqual(expected);
    expect(seen).toEqual(Array(4).fill("store"));
  });

  test("a body that is asked for between the end of the request and its failure leaves nothing behind", async () => {
    const left = () => heapStats().objectTypeCounts.FetchDispatch ?? 0;
    const before = (Bun.gc(true), left());
    for (let i = 0; i < 8; i++) {
      const dispatcher = scripted(hop => hop.open());
      const [response, [hop]] = [await fetch(origin, { dispatcher }), dispatcher.hops];
      const text = new Promise(resolve => hop.handler.onConnect(() => queueMicrotask(() => resolve(response.text()))));
      expect((await rejection((hop.head(200), text))).code).toBe("Malformed_HTTP_Response");
    }
    await collectUntil(() => left() < before + 4);
  });
});

describe.concurrent("lifetime", () => {
  const inFlight = /* js */ `
    const open = handler => handler.onHeaders(200, [], () => {});
    const held = (globalThis.held = []);
    const { signal } = (globalThis.controller = new AbortController());
    const send = script => fetch("${origin}", { signal, dispatcher: { dispatch: (_, h) => (held.push(h), script(h)) } });
    send(() => {});
    send(open).then(response => response.text());
    send(handler => (open(handler), handler.onData(new Uint8Array(1 << 20)))).then(response => held.push(response));
    send(handler => handler.onConnect(() => console.log("aborted")));
  `;
  async function expectOk(code: string) {
    await using proc = Bun.spawn({ cmd: [bunExe(), "--no-orphans", "-e", code], env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  }

  test("native memory is released", async () => {
    const code = /* js */ `
      const body = new Uint8Array(4 << 20);
      let dispatched = 0;
      const open = handler => (handler.onHeaders(200, [], () => {}), handler.onData(body));
      const scripts = [open, h => (open(h), h.onComplete()), h => (open(h), h.onError(1)), h => h.onError(1)];
      async function rounds(count) {
        while (count--) {
          const send = script => fetch("${origin}", { method: "POST", body, dispatcher: { dispatch: (_, h) => script(h, dispatched++) } });
          await Promise.allSettled(scripts.map(send));
          for (let i = 0; i < 2; i++) (await new Promise(setImmediate), Bun.gc(true));
        }
        return process.memoryUsage.rss();
      }
      const before = await rounds(2);
      console.log(JSON.stringify({ deltaMiB: ((await rounds(10)) - before) / 2 ** 20 }));
      if (dispatched !== 48) console.error("not dispatched");
    `;
    // One way of the four that keeps its request is 40 MiB.
    await expectRssDeltaBelow(["--smol", "-e", code], { release: 20, debug: 30 });
  });

  test("a request does not hold the process", () =>
    expectOk(`${inFlight}; process.on("exit", () => console.log(held.length === 5 ? "ok" : "not dispatched"));`));

  test.each(["dispatch", "resume", "abort"])("process.exit() in %s", where =>
    expectOk(/* js */ `${inFlight}
      const exit = here => () => here === "${where}" && (console.log("ok"), process.exit(0));
      const response = await send(h => (exit("dispatch")(), h.onConnect(exit("abort")), h.onHeaders(200, [], exit("resume"))));
      await ("${where}" === "abort" ? response.body.cancel() : response.text());
    `),
  );

  test.each([
    `setInterval(() => {}, 1000); send(() => setImmediate(postMessage, held.length));`,
    `send(h => h.onHeaders(200, [], () => { postMessage(held.length); for (;;); })).then(response => response.text());`,
  ])("a Worker that is terminated after %s", last =>
    expectOk(/* js */ `
      const worker = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(inFlight + last)}])));
      let dispatched;
      worker.onmessage = ({ data }) => ((dispatched = data), worker.terminate());
      worker.addEventListener("close", () => console.log(dispatched > 4 ? "ok" : "not dispatched"));
    `),
  );

  test("a disposed ModuleGraph hears nothing, and leaves nothing behind", async () => {
    using dir = tempDir("fetch-dispatcher", { "app.mjs": `${inFlight}; export { held };` });
    await expectOk(/* js */ `
      const graph = new Bun.ModuleGraph();
      const { held } = await graph.import(${JSON.stringify(join(String(dir), "app.mjs"))});
      await new Promise(setImmediate);
      graph.dispose();
      await new Promise(setImmediate);
      for (const handler of held.slice(0, 3)) (handler.onHeaders(200, []), handler.onData("a"), handler.onComplete());
      const [dispatched, left] = [held.splice(0).length, () => require("bun:jsc").heapStats().objectTypeCounts.FetchDispatch];
      for (let turns = 0; turns < 100 && left() > 2; turns++) (await new Promise(setImmediate), Bun.gc(true));
      console.log(dispatched !== 5 ? "not dispatched" : left() > 2 ? "kept" : "ok");
    `);
  });

  test("under --isolate=modules the default agent leaves its connections with their test file", async () => {
    const file = (first: string) => `test("", async () => {
      const agent = require("undici").getGlobalDispatcher();
      await agent.${first};
      const { body } = await agent.request({ origin: "${origin}", path: "/", method: "GET" });
      console.log(await body.text());
    });`;
    const files = { "a.test.js": file("a"), "b.test.js": file("b"), "c.test.js": file("close()"), "d.test.js": file("destroy()") }; // prettier-ignore
    using dir = tempDir("fetch-dispatcher", files);
    const cmd = [bunExe(), "test", "--isolate=modules", "--timeout=15000", "./"];
    await using proc = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv, stderr: "ignore" });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect([stdout.split("\n").slice(1), exitCode]).toEqual([[...Array(4).fill("native"), ""], 0]);
  }, 20_000);

  test("under --isolate=modules a global dispatcher goes with its test file", async () => {
    const dispatch = `(_, handler) => handler.onConnect(() => console.log("aborted"), console.log("dispatched"))`;
    using dir = tempDir("fetch-dispatcher", {
      "a.test.js": `globalThis[Symbol.for("${first.description}")] = { dispatch: ${dispatch} }; fetch("${origin}");`,
      "b.test.js": `test("b", () => new Promise(setImmediate));`,
    });
    const cmd = [bunExe(), "test", "--isolate=modules", "./a.test.js", "./b.test.js"];
    await using proc = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv, stderr: "ignore" });
    expect([(await proc.stdout.text()).split("\n").slice(1), await proc.exited]).toEqual([["dispatched", ""], 0]);
  });

  test("an abort() that throws is reported, and the request still rejects", () =>
    expectOk(/* js */ `${inFlight}
      held.forEach(handler => handler.onError(1));
      process.on("unhandledRejection", () => {}).on("uncaughtException", error => (held.thrown = error));
      const pending = send(handler => handler.onConnect(() => { throw "o"; }));
      controller.abort("k");
      console.log(held.thrown + (await pending.catch(reason => reason)));
    `));
});
