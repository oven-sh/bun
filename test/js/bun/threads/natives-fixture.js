// Run with --useJSThreads, or compiled: `natives-fixture.js <name of a case>`.
import assert from "node:assert";
import { EventEmitter, addAbortListener, once } from "node:events";
import { statSync } from "node:fs";
import { maxHeaderSize } from "node:http";
import { Module, SourceMap } from "node:module";
import { BlockList, SocketAddress, connect } from "node:net";
import { createHistogram } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { inspect } from "node:util";

const STEPS = Number(process.env.STEPS ?? 100);
const THREADS = 4;
const same = assert.deepStrictEqual;

const onThread = fn => new Thread(fn).asyncJoin();

/** Calls `fn(thread)` on several threads, which start it together. */
function together(fn) {
  const gate = { arrived: 0 };
  return Promise.all(
    Array.from({ length: THREADS }, (_, thread) =>
      onThread(() => {
        Atomics.add(gate, "arrived", 1);
        Atomics.notify(gate, "arrived");
        for (let seen; (seen = Atomics.load(gate, "arrived")) < THREADS;) Atomics.wait(gate, "arrived", seen);
        return fn(thread);
      }),
    ),
  );
}

const repeatedly = fn =>
  together(async thread => {
    for (let step = 0; step < STEPS; step++) await fn(thread, step);
  });

/** Two threads call `first` and `second` with each new object, at about the same time. Returns how often it is wrong then. */
function countRaces(make, first, second, isWrong) {
  const objects = Array.from({ length: STEPS * 20 }, make);
  const arrivals = new Int32Array(new SharedArrayBuffer(4));
  function meet() {
    const count = Atomics.add(arrivals, 0, 1) + 1;
    if (count % 2 === 0) return Atomics.notify(arrivals, 0);
    for (let spins = 0; Atomics.load(arrivals, 0) === count; spins++)
      if (spins > 1000) Atomics.wait(arrivals, 0, count);
  }
  const visit = (use, period) =>
    objects.filter((object, index) => {
      meet();
      for (let delay = index % period; delay > 0; delay--) Atomics.load(arrivals, 0);
      use(object);
      meet();
      return isWrong(object);
    }).length;
  return Math.max(...[new Thread(visit, first, 17), new Thread(visit, second, 19)].map(thread => thread.join()));
}

/** An assignment, and a call of the setter that it would find. */
function waysToStore(sample, name, value) {
  const setter = sample.__lookupSetter__(name);
  return [object => void (object[name] = value), object => setter.call(object, value)];
}

function checkStoreOutlastsFirstRead(make, name) {
  const value = [];
  const read = object => object[name];
  const lost = waysToStore(make(), name, value).map(store => countRaces(make, read, store, it => read(it) !== value));
  same(lost, [0, 0]);
}

const makeModule = () => Object.assign(new Module("/a/b/c.js"), { filename: "/a/b/c.js" });

function countSignals() {
  // The first collection lets go of what a dead signal has kept.
  for (let i = 0; i < 3; i++) Bun.gc(true);
  return require("bun:jsc").heapStats().objectTypeCounts.AbortSignal ?? 0;
}

/** `await latch.opened()` goes on on the thread that has called it. */
function latch() {
  const state = { isOpen: 0 };
  return {
    open() {
      Atomics.store(state, "isOpen", 1);
      Atomics.notify(state, "isOpen");
    },
    opened: () => Atomics.waitAsync(state, "isOpen", 0).value,
  };
}

const refusal = name => ({ name: "ConcurrentAccessError", message: `This ${name} belongs to another thread` });
const advice = ". If that thread has ended, return or await the promise of its work in the Thread's function";
const refusalWithAdvice = name => ({ ...refusal(name), message: refusal(name).message + advice });
const textOrError = response => response.text().catch(error => error.name);
const streamOf = text => new ReadableStream({ pull: it => (it.enqueue(Buffer.from(text)), it.close()) });

const cases = {
  async "an instance is its thread's unless its class says otherwise"() {
    const transpiler = new Bun.Transpiler({ loader: "ts" });
    const target = new EventTarget();
    const event = new Event("a");
    const sink = new Bun.ArrayBufferSink();
    const { port1, port2 } = new MessageChannel();
    using server = Bun.serve({ port: 0, fetch: () => new Response() });
    await onThread(() => {
      assert.throws(() => transpiler.transformSync("1"), refusal("Transpiler"));
      assert.throws(() => target.addEventListener("a", () => {}), refusal("EventTarget"));
      assert.throws(() => new EventTarget().dispatchEvent(event), refusal("Event"));
      assert.throws(() => event.preventDefault(), refusal("Event"));
      assert.throws(() => (event.cancelBubble = true), refusal("Event"));
      assert.throws(() => sink.write("a"), refusal("ArrayBufferSink"));
      assert.throws(() => port1.postMessage(1), refusal("MessagePort"));
      assert.throws(() => server.pendingRequests, { name: "ConcurrentAccessError" });
      assert.throws(() => structuredClone(port2, { transfer: [port2] }), { name: "DataCloneError" });
      assert.throws(() => addEventListener("a", () => {}), { name: "ConcurrentAccessError" });
    });
    same(target.dispatchEvent(event), true);
    port1.close();

    const made = await onThread(() => new Bun.Transpiler());
    assert.throws(() => made.transformSync("1"), refusalWithAdvice("Transpiler"));
  },

  async "an instance of another thread is refused as an argument"() {
    const claimed = new Request("http://a/", { method: "POST", body: streamOf("a") });
    const image = new Bun.Image(new Uint8Array(1));
    using session = new Bun.FetchSession();
    await onThread(async () => {
      using server = Bun.serve({ port: 0, fetch: () => new Response() });
      const router = new Bun.FileSystemRouter({ dir: process.cwd(), style: "nextjs" });
      assert.throws(() => server.requestIP(claimed), refusal("Request"));
      assert.throws(() => router.match(claimed), refusal("Request"));
      assert.throws(() => new Response(image), refusal("Image"));
      await assert.rejects(async () => fetch(server.url, { session }), refusal("FetchSession"));
    });
  },

  async "a Request or Response of another thread does not pass for something else"() {
    const request = new Request("http://a/", { method: "POST", body: streamOf("a") });
    const response = new Response("denied", { status: 403 });
    assert(response.body);
    const shared = new Request("http://a/");
    await onThread(async () => {
      const options = { port: 0, fetch: () => new Response() };
      using server = Bun.serve(options);
      for (const route of [{ GET: response, POST: options.fetch }, response]) {
        assert.throws(() => Bun.serve({ ...options, routes: { "/": route } }).stop(), refusal("Response"));
        assert.throws(() => server.reload({ ...options, routes: { "/": route } }), refusal("Response"));
      }
      assert.throws(() => Bun.spawn([process.execPath], { stdin: request }), refusal("Request"));
      assert.throws(() => Bun.spawn([process.execPath], { stdin: response }), refusal("Response"));
      assert.throws(() => new HTMLRewriter().transform(response), refusal("Response"));
      assert.throws(() => new HTMLRewriter().transform(shared), { message: "Expected Response or Body" });
    });
    same(shared.bodyUsed, false);
  },

  async "a socket says that a Request or Response is of another thread"() {
    const request = new Request("http://a/", { method: "POST", body: streamOf("a") });
    const response = new Response(streamOf("a"));
    await onThread(async () => {
      const received = Promise.withResolvers();
      let text = "";
      using listener = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: { data: (_, data) => void (text += data), close: () => received.resolve(text) },
      });
      const socket = await Bun.connect({ hostname: "127.0.0.1", port: listener.port, socket: { data() {} } });
      for (const method of ["write", "end"]) {
        assert.throws(() => socket[method](request), refusal("Request"));
        assert.throws(() => socket[method](response), refusal("Response"));
      }
      socket.write(new Response("own "));
      socket.end(new Request("http://a/", { method: "POST", body: "bodies" }));
      same(await received.promise, "own bodies");
    });
  },

  async "a file stays as it is when what is written to it is a stream of another thread"() {
    await Bun.write("source", "new");
    for (const write of [data => Bun.write("kept", data), data => Bun.file("kept").write(data)]) {
      for (const makeStream of [() => streamOf("new"), () => Bun.file("source").stream()]) {
        await write("old");
        const stream = makeStream();
        const response = new Response(makeStream());
        const locked = makeStream();
        const reader = locked.getReader();
        await onThread(async () => {
          assert.throws(() => write(response), refusal("Response"));
          assert.throws(() => new Response(stream), refusal("ReadableStream"));
          await assert.rejects(write(stream), refusal("ReadableStream"));
          same(await Bun.file("kept").text(), "old");
          await assert.rejects(write(locked), refusal("ReadableStream"));
        });
        await reader.cancel();
        await write(stream);
        same(await Bun.file("kept").text(), "new");
      }
    }
  },

  async "a server and WebAssembly say that a Request or Response is of another thread"() {
    const request = new Request("http://a/", { method: "POST", body: streamOf("a") });
    const response = new Response(streamOf("a"));
    await onThread(async () => {
      using server = Bun.serve({ port: 0, fetch: () => new Response(), websocket: { message() {} } });
      assert.throws(() => server.upgrade(request), refusal("Request"));
      assert.throws(() => server.timeout(request, 1), refusal("Request"));
      await assert.rejects(server.fetch(request), refusal("Request"));
      await assert.rejects(WebAssembly.compileStreaming(response), refusal("Response"));
      assert.throws(() => server.upgrade(response), { message: "upgrade requires a Request object" });
      await assert.rejects(WebAssembly.compileStreaming(request), { code: "ERR_INVALID_ARG_TYPE" });
    });
  },

  async "threads serve one table of routes"() {
    await Bun.write("denied.html", "file");
    const denied = body => new Response(body, { status: 403, headers: { a: "b" } });
    const routes = {
      "/text": { GET: denied("tëxt"), POST: () => new Response() },
      "/bytes": { GET: denied(Buffer.from("bytes")) },
      "/file": { GET: denied(Bun.file("denied.html")) },
      "/empty": { GET: denied(null) },
      "/json": { GET: Response.json(1, { status: 403 }) },
    };
    const plain = Object.fromEntries(Object.entries(routes).map(([path, { GET }]) => [path, GET]));
    async function serve(routes) {
      using server = Bun.serve({ port: 0, routes, fetch: () => new Response("fallback") });
      const ask = async path => {
        const it = await fetch(new URL(path, server.url));
        return [it.status, it.headers.get("a"), it.headers.get("content-type"), await it.text()];
      };
      same(await Promise.all(Object.keys(routes).map(ask)), [
        [403, "b", "text/plain;charset=utf-8", "tëxt"],
        [403, "b", null, "bytes"],
        [403, "b", "text/html;charset=utf-8", "file"],
        [403, "b", null, ""],
        [403, null, "application/json;charset=utf-8", "1"],
      ]);
    }
    for (const table of [routes, plain]) {
      await together(() => serve(table));
      await serve(table);
    }
    same(await onThread(() => plain["/text"].text()), "tëxt");
    await assert.rejects(serve(plain), { message: "Response body has already been used" });

    // A copy of the text for each route would be 400 MB.
    const large = new Response(Buffer.alloc(2 << 20, "a").toString());
    const many = Object.fromEntries(Array.from({ length: 200 }, (_, id) => ["/" + id, large]));
    const before = process.memoryUsage.rss();
    using _ = Bun.serve({ port: 0, routes: many });
    assert(process.memoryUsage.rss() - before < Number(process.env.MAX_GROWTH_MB ?? 100) << 20);
    same(large.headers.get("content-type"), "text/plain;charset=utf-8");
  },

  async "any thread can print any instance"() {
    using server = Bun.serve({ port: 0, fetch: () => new Response("a") });
    const channel = new BroadcastChannel("a");
    const values = {
      Transpiler: new Bun.Transpiler(),
      EventTarget: new EventTarget(),
      MessageEvent: new MessageEvent("message", { data: 1 }),
      ErrorEvent: new ErrorEvent("error", { message: "a" }),
      AbortController: new AbortController(),
      BroadcastChannel: channel,
      Response: await fetch(server.url),
      Request: new Request("http://a/", { method: "POST", body: streamOf("a") }),
      HTTPServer: server,
    };
    await onThread(() => {
      for (const [name, value] of Object.entries(values)) {
        same(Bun.inspect(value).split(" ")[0], name);
        same(typeof inspect(value), "string");
      }
    });
    channel.close();
  },

  async "classes whose instances do not change"() {
    const glob = new Bun.Glob("*.{js,ts}");
    const pattern = new URLPattern({ pathname: "/users/:id(\\d+)" });
    const exception = new DOMException("a", "AbortError");
    const address = new SocketAddress({ address: "1.2.3.4", port: 5 });
    const event = new CloseEvent("close", { code: 1000, reason: "b", bubbles: true });
    const map = new SourceMap({ version: 3, sources: ["a.js"], names: [], mappings: "AAAA;AACA" });
    const s3 = new Bun.S3Client({ accessKeyId: "a", secretAccessKey: "b", bucket: "c", endpoint: "http://d" });
    const file = s3.file("e");
    await repeatedly((thread, step) => {
      same([glob.match(`${step}.ts`), glob.match(`${step}.rs`)], [true, false]);
      same(pattern.exec(`http://a/users/${thread}${step}`).pathname.groups.id, `${thread}${step}`);
      same([exception.code, structuredClone(exception).name], [20, "AbortError"]);
      same([address.address, address.toJSON().port], ["1.2.3.4", 5]);
      same([event.type, event.code, event.reason, event.bubbles], ["close", 1000, "b", true]);
      same(map.findEntry(1, 0).originalLine, 1);
      assert(s3.presign(`${step}`).startsWith(`http://d/c/${step}?`));
      assert(file.presign().startsWith("http://d/c/e?"));
      same(file.bucket, "c");
      same(crypto.randomUUID().length, 36);
    });
  },

  async "no update is lost"() {
    const hashers = () => [new Bun.CryptoHasher("sha256"), new Bun.CryptoHasher("sha256", "key"), new Bun.MD5()];
    const shared = hashers();
    const histograms = [createHistogram(), createHistogram(), createHistogram()];
    const list = new BlockList();
    await repeatedly((thread, step) => {
      for (const hasher of shared) hasher.update("abc");
      shared[0].copy().digest();
      histograms[2].record(1 + step);
      histograms[thread & 1].add(histograms[~thread & 1]);
      const copy = createHistogram();
      copy.add(histograms[2]);
      assert(copy.count > step);
      list.addAddress(`10.${thread}.${step >> 8}.${step & 255}`);
    });
    const all = Buffer.alloc(3 * THREADS * STEPS, "abc");
    same(
      shared.map(it => it.digest("hex")),
      hashers().map(it => it.update(all).digest("hex")),
    );
    same([histograms[2].count, list.rules.length], [THREADS * STEPS, THREADS * STEPS]);
  },

  async TextDecoder() {
    const [whole, streaming] = [new TextDecoder(), new TextDecoder("utf-16le")];
    const decoded = { length: 0 };
    await repeatedly((thread, step) => {
      same(whole.decode(Buffer.from(`é${thread} ${step}`)), `é${thread} ${step}`);
      Atomics.add(decoded, "length", streaming.decode(Buffer.from("aaa"), { stream: true }).length);
    });
    same(decoded.length, (3 * THREADS * STEPS) / 2);
  },

  async Blob() {
    const blob = await onThread(() => new File(['{"a":"é"}'], "name", { type: "a/b" }));
    const archive = new Bun.Archive({ "a.json": blob });
    await repeatedly(async (thread, step) => {
      blob.name = `name ${thread} ${step}`;
      assert.match(structuredClone(blob).name, /^name \d \d+$/);
      same([blob.size, blob.type, await blob.json()], [10, "a/b", { a: "é" }]);
      same(await new Blob([blob.slice(1, 4), blob.slice(-1)]).text(), '"a"}');
      same((await new Response(step & 1 ? [blob] : blob.stream()).bytes()).length, 10);
      URL.revokeObjectURL(URL.createObjectURL(blob));
      same(Bun.hash(blob), Bun.hash('{"a":"é"}'));
      if (step < 3) same(await (await archive.files()).get("a.json").json(), { a: "é" });
    });
  },

  async "one thread gets the body of a Request or Response"() {
    const bodies = Array.from({ length: STEPS }, (_, step) =>
      step & 1 ? new Response(`${step}`) : new Request("http://a/", { method: "POST", body: `${step}` }),
    );
    const got = await together(async thread => {
      const texts = [];
      for (const it of bodies) {
        try {
          Bun.inspect(it);
          texts.push(await (thread & 1 ? it.text() : it.body.text()));
        } catch (error) {
          assert.match(error.message, /already (been )?used|locked|belongs to another thread/);
        }
      }
      return texts;
    });
    same(got.flat().sort(), bodies.map((_, step) => `${step}`).sort());
  },

  async "threads clone a Request and a Response"() {
    const controller = new AbortController();
    const init = { headers: { a: "b" }, status: 201, method: "PUT", body: "request", signal: controller.signal };
    const [request, response] = [new Request("http://a/", init), new Response(Buffer.from("response"), init)];
    const printed = Bun.inspect([request, response]);
    await repeatedly(async () => {
      const [a, b] = [request.clone(), response.clone()];
      same([a.url, a.method, a.headers.get("a"), await a.text()], ["http://a/", "PUT", "b", "request"]);
      same([b.status, b.headers.get("a"), await b.text()], [201, "b", "response"]);
    });
    same(await onThread(() => Bun.inspect([request, response])), printed);
    controller.abort("why");
    same(await onThread(() => [request.signal.reason, request.clone().signal.reason]), ["why", "why"]);
    same([await request.text(), await response.text()], ["request", "response"]);
  },

  async "the clone of a string body is UTF-8"() {
    const body = '"\ud800"';
    for (const original of [new Request("http://a/", { method: "PUT", body }), new Response(body)]) {
      same(await onThread(() => original.clone().json()), "\ufffd");
    }
  },

  async "a Request or Response goes to the thread that claims it"() {
    using server = Bun.serve({ port: 0, fetch: async it => new Response(it.headers.get("a") + (await it.text())) });
    const request = new Request(server.url, { method: "POST", body: "body" });
    request.headers.set("a", "header:");
    same(await onThread(async () => (await fetch(request)).text()), "header:body");
    same([request.method, request.headers.get("a")], ["POST", "header:"]);
    await assert.rejects(async () => fetch(request), refusalWithAdvice("Request"));

    const response = await onThread(() => new Response("text", { status: 202, headers: { a: "b" } }));
    assert.strictEqual(response.body, response.body);
    same([response.bodyUsed, response.status, response.headers.get("a")], [false, 202, "b"]);
    await onThread(() => assert.throws(() => response.clone(), refusal("Response")));
    await onThread(() => assert.rejects(async () => Bun.write(Bun.stdout, response), refusal("Response")));
    same([await response.text(), response.bodyUsed], ["text", true]);
  },

  async "a thread answers a request"() {
    const handle = request =>
      onThread(async () => {
        const { id } = Thread.current;
        const head = [request.method, new URL(request.url).pathname, request.headers.get("a"), request.signal.aborted];
        request.cookies?.set("seen", request.cookies.get("c") + request.params.id);
        const body = await request.json();
        same(Thread.current.id, id);
        await assert.rejects(request.text(), { code: "ERR_BODY_ALREADY_USED" });
        return Response.json([...head, body], { status: 201 });
      });
    using server = Bun.serve({
      port: 0,
      routes: {
        "/route/:id": handle,
        "/blocking": it => new Thread(() => new Response(it.headers.get("a") + new URL(it.url).pathname)).join(),
        "/stream": () => onThread(() => new Response(streamOf("a"))),
        "/static": await onThread(() => new Response("static")),
      },
      fetch: handle,
      error: error => new Response(error.message, { status: 500 }),
    });
    const ask = (path, body) =>
      fetch(new URL(path, server.url), { method: "POST", headers: { a: "b", cookie: "c=d" }, body });
    for (let step = 0; step < STEPS / 10; step++) {
      for (const path of ["/other", `/route/${step}`]) {
        const response = await ask(path, `${step}`);
        same([response.status, await response.text()], [201, JSON.stringify(["POST", path, "b", false, step])]);
        same(response.headers.get("set-cookie")?.split(";")[0], path === "/other" ? undefined : `seen=d${step}`);
      }
    }
    same(await (await ask("/blocking")).text(), "b/blocking");
    same(await (await ask("/stream")).text(), refusalWithAdvice("Response").message);
    same(await (await ask("/static")).text(), "static");
  },

  async "a thread reads the URL of a request that has been answered"() {
    let request;
    function handle(it) {
      request = it;
      if (it.method === "DELETE") throw new Error();
      if (it.method === "PATCH") return new Response(Bun.file(process.execPath).slice(0, 1));
      return it.method === "PUT" ? Promise.resolve(new Response()) : new Response();
    }
    using server = Bun.serve({ port: 0, routes: { "/route": handle }, fetch: handle, error: () => new Response() });
    for (const url of [server.url + "route", server.url + "other?a"]) {
      for (const method of ["GET", "HEAD", "PUT", "PATCH", "DELETE"]) {
        await (await fetch(url, { method })).text();
        same([method, await onThread(() => request.url)], [method, url]);
      }
    }
  },

  async "threads read the same head after the response as the handler would have"() {
    const head = (target, ...fields) => [`GET ${target} HTTP/1.1`, ...fields, "\r\n"].join("\r\n");
    const ofSize = size => head("/", "Host: a", "B: " + Buffer.alloc(size - head("/", "Host: a", "B: ").length, "c"));
    const heads = [
      head("/route", "Host: a", "B: 1", "b: 2", "Cookie: c=1", "Cookie: d=2", "Set-Cookie: e", "Set-Cookie: f"),
      head("/a/../b?c=\xe9", "hOsT: EXAMPLE.com:80", "Empty:", "Blanks: \t a b ", "Latin: \xe9\xff", "Referrer: r"),
      head("/", "Host: not/a host"),
      head("/", "Host: [::1]:1"),
      head("http://other/path?query", "Host: a"),
      head("http://other?query", "Host: a"),
      head("/" + Buffer.alloc(300, "a"), "Host: a"),
      head("/", "Host: a", ...Array.from({ length: 197 }, (_, index) => `f${index}: ${index}`)),
      ofSize(maxHeaderSize),
      "POST /body HTTP/1.1\r\nHost: a\r\nContent-Length: 6\r\n\r\nB: 1\r\n",
      "GET /no-host HTTP/1.0\r\n\r\n",
    ];
    const read = it => [it.url, [...it.headers], it.referrer, it.cookies?.toJSON()];
    async function pipelined(text, keep) {
      const kept = [];
      const handle = request => (kept.push(keep(request)), new Response());
      using server = Bun.serve({ port: 0, hostname: "127.0.0.1", routes: { "/route": handle }, fetch: handle });
      const socket = connect(server.port, "127.0.0.1").resume();
      socket.write(text, "latin1");
      await once(socket, "close");
      return kept;
    }
    const expected = await pipelined(heads.join(""), read);
    same(expected.length, heads.length);
    same(await pipelined(ofSize(maxHeaderSize + 1), read), []);
    for (let step = 0; step < STEPS / 10; step++) {
      const requests = await pipelined(heads.join(""), request => request);
      same(await together(() => requests.map(read)), Array(THREADS).fill(expected));
    }
  },

  async "a thread forwards a copy of a request that has been answered"() {
    let kept;
    const keep = request => ((kept = request), new Response());
    using server = Bun.serve({ port: 0, fetch: it => (kept ? new Response(it.headers.get("a")) : keep(it)) });
    async function answered(init) {
      kept = undefined;
      await (await fetch(server.url, { ...init, headers: { a: "b" } })).text();
      return kept;
    }
    const send = async request => (await fetch(request)).text();
    for (const run of [onThread, fn => fn()]) {
      for (const copy of [it => it.clone(), it => new Request(it), it => new Request(it, {})]) {
        const bodiless = copy(await answered({ method: "DELETE" }));
        same(await run(() => send(bodiless)), "b");
        const cut = copy(await answered({ method: "POST", body: "c" }));
        await assert.rejects(
          run(() => send(cut)),
          { name: "AbortError" },
        );
        await assert.rejects(send(kept), { name: "AbortError" });
        await assert.rejects(kept.text(), { name: "AbortError" });
        same(await (await answered()).text(), "");
        same(await send(copy(kept)), "b");
      }
      await answered();
      same(await run(async () => (await fetch(kept.url, { headers: kept.headers })).text()), "b");
    }
    same(await send(await answered()), "b");
    same(await (await server.fetch(await answered())).text(), "b");
  },

  async "threads read a request while the server finishes with it"() {
    const shared = { request: null, isOver: false };
    const handle = request => {
      Atomics.store(shared, "request", request);
      return request.method === "GET" ? new Response() : sleep(0, new Response());
    };
    using server = Bun.serve({ port: 0, routes: { "/a": handle } });
    const url = server.url + "a";
    const readers = together(() => {
      while (!Atomics.load(shared, "isOver")) {
        const request = Atomics.load(shared, "request");
        if (!request) continue;
        same(request.url, url);
        same(request.headers.get("a"), "b");
        request.cookies.set("c", "d");
      }
    });
    for (let step = 0; step < STEPS; step++)
      await (await fetch(url, { method: step & 1 ? "GET" : "POST", headers: { a: "b" } })).text();
    Atomics.store(shared, "isOver", true);
    await readers;
  },

  async "a thread reads what another has fetched"() {
    using server = Bun.serve({ port: 0, fetch: () => Response.json([1], { headers: { a: "b" } }) });
    const url = server.url.href;
    const read = async it => [it.status, it.statusText, it.url, it.headers.get("a"), await it.json()];
    const response = await fetch(url);
    same(await onThread(() => read(response)), [200, "OK", url, "b", [1]]);
    same(response.bodyUsed, true);
    same(await read(await onThread(() => fetch(url))), [200, "OK", url, "b", [1]]);
  },

  async "any thread can read an Event"() {
    const event = new MessageEvent("a", { cancelable: true });
    const read = () => [event.cancelBubble, event.returnValue, event.ports, Object.isFrozen(event.ports)];
    const lists = await together(() => {
      assert.throws(() => (event.cancelBubble = true), refusal("MessageEvent"));
      assert.throws(() => (event.returnValue = false), refusal("MessageEvent"));
      same(read(), [false, true, [], true]);
      return event.ports;
    });
    same(new Set([...lists, event.ports]).size, 1);
    event.cancelBubble = true;
    event.returnValue = false;
    same(await onThread(read), [true, false, [], true]);

    const { port1 } = new MessageChannel();
    using _ = { [Symbol.dispose]: () => port1.close() };
    const init = ports => event.initMessageEvent("a", false, false, null, "", "", null, ports);
    for (const other of [[port1], []]) {
      init([port1]);
      const state = { readers: THREADS };
      const readers = together(() => {
        try {
          for (let step = 0; step < STEPS * 100; step++) assert(event.ports.length >= other.length);
        } finally {
          Atomics.sub(state, "readers", 1);
        }
      });
      while (Atomics.load(state, "readers") > 0) {
        init(other);
        init([port1]);
        assert.strictEqual(event.ports[0], port1);
      }
      await readers;
    }
  },

  async "any thread can read the referrer of a Request"() {
    const headers = { referrer: "http://b/" };
    for (const join of ["join", "asyncJoin"]) {
      using server = Bun.serve({ port: 0, fetch: it => new Thread(() => new Response(it.referrer))[join]() });
      same(await (await fetch(server.url, { headers })).text(), "http://b/");
    }

    const requests = Array.from({ length: STEPS }, () => new Request("http://a/", { headers }));
    await repeatedly((thread, step) => {
      if (step % THREADS === thread) same(requests[step].body, null);
      same(requests[step].referrer, "http://b/");
    });
  },

  async "a signal is aborted once, for all threads"() {
    const controllers = Array.from({ length: STEPS }, () => new AbortController());
    const heard = Promise.all(controllers.map(it => new Promise(resolve => (it.signal.onabort = resolve))));
    const reasons = await together(thread =>
      controllers.map(it => {
        let calls = 0;
        const wasAborted = it.signal.aborted;
        it.signal.addEventListener("abort", () => calls++);
        it.abort(thread);
        assert(it.signal.aborted && calls <= (wasAborted ? 0 : 1));
        same(AbortSignal.any([it.signal]).reason, it.signal.reason);
        return it.signal.reason;
      }),
    );
    const expected = (await heard).map(event => event.target.reason);
    for (const ofThread of reasons) same(ofThread, expected);
  },

  async "what is given a signal that another thread has aborted does not begin"() {
    using server = Bun.serve({ port: 0, fetch: () => new Response("response") });
    const copy = signal => {
      const stream = new ReadableStream({ pull: controller => (controller.enqueue("chunk"), controller.close()) });
      return stream.pipeTo(new WritableStream(), { signal });
    };
    const follow = async controller => {
      const { signal } = controller;
      // This thread follows the signal from here on.
      await copy(signal);
      const request = new Request(server.url, { signal });
      new Thread(() => controller.abort("reason")).join();
      // No task has run here since.
      const target = new EventTarget();
      target.addEventListener("event", assert.fail, { signal });
      target.dispatchEvent(new Event("event"));
      const through = new Response("text").body.pipeThrough(new TransformStream(), { signal });
      assert.strictEqual(AbortSignal.any([signal]).aborted, true);
      const results = await Promise.allSettled([copy(signal), through.getReader().read(), fetch(request)]);
      assert.deepStrictEqual(results, Array(3).fill({ status: "rejected", reason: "reason" }));
    };
    await follow(new AbortController());
    await onThread(() => follow(new AbortController()));
    const ofMainThread = new AbortController();
    await onThread(() => follow(ofMainThread));
    await follow(await onThread(() => new AbortController()));
  },

  async "a thread hears of an abort that came between its check and its first listener"() {
    const { get } = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted");
    const listen = signal => new Promise(resolve => signal.addEventListener("abort", resolve));
    const waits = {
      addEventListener: signal => signal.aborted || listen(signal),
      onabort: signal => signal.aborted || new Promise(resolve => (signal.onabort = resolve)),
      once: signal => once(new EventEmitter(), "never", { signal }).catch(() => {}),
      sleep: signal => sleep(1e9, null, { signal }).catch(() => {}),
      addAbortListener: signal => new Promise(resolve => addAbortListener(signal, resolve)),
      "a microtask in between": async signal => signal.aborted || (await null, listen(signal)),
    };
    const isLost = Symbol();
    const unlessLost = promise => Promise.race([promise, sleep(2000, isLost, { ref: false })]);
    const check = async create => {
      for (const [name, wait] of Object.entries(waits)) {
        const controller = create();
        Object.defineProperty(controller.signal, "aborted", {
          get() {
            const aborted = get.call(this);
            if (!aborted) new Thread(() => controller.abort()).join();
            return aborted;
          },
        });
        same([name, (await unlessLost(wait(controller.signal))) === isLost], [name, false]);
      }
      for (const ask of [signal => signal.reason, signal => signal.throwIfAborted()]) {
        const controller = create();
        same(ask(controller.signal), undefined);
        new Thread(() => controller.abort()).join();
        same([String(ask), (await unlessLost(listen(controller.signal))) === isLost], [String(ask), false]);
      }
    };
    const createElsewhere = () => new Thread(() => new AbortController()).join();
    const ofMainThread = Array.from({ length: Object.keys(waits).length + 2 }, () => new AbortController());
    await onThread(() => check(() => ofMainThread.pop()));
    await check(createElsewhere);
    await check(() => new AbortController());

    // An event of `control` comes after one of `signal` would.
    const isHeard = async (signal, control = new AbortController()) => {
      let heard = false;
      signal.addEventListener("abort", () => (heard = true));
      const last = listen(control.signal);
      new Thread(() => control.abort()).join();
      await last;
      return heard;
    };

    // A signal that is made after the abort is aborted from the start, with the reason of the first.
    for (const controller of [new AbortController(), createElsewhere()]) {
      new Thread(() => controller.abort("first")).join();
      const any = AbortSignal.any([controller.signal, AbortSignal.abort("second")]);
      same([any.aborted, any.reason, await isHeard(AbortSignal.any([controller.signal]))], [true, "first", false]);
    }

    const told = createElsewhere();
    same(told.signal.aborted, false);
    new Thread(() => told.abort("reason")).join();
    const ofAny = AbortSignal.any([AbortSignal.any([told.signal])]);
    same([ofAny.aborted, ofAny.reason, await isHeard(ofAny)], [true, "reason", false]);

    // Microtasks that run in the middle of a task do not end it.
    const asked = createElsewhere();
    same(asked.signal.aborted, false);
    require("bun:jsc").drainMicrotasks();
    new Thread(() => asked.abort()).join();
    assert.notStrictEqual(await unlessLost(listen(asked.signal)), isLost);

    // It remembers many at once.
    const many = Array.from({ length: 500 }, createElsewhere);
    same(
      many.some(controller => controller.signal.aborted),
      false,
    );
    new Thread(() => many.forEach(controller => controller.abort())).join();
    assert.notStrictEqual(await unlessLost(Promise.all(many.map(controller => listen(controller.signal)))), isLost);

    // One that could know of the abort gets no event, as without threads.
    const unheard = {
      "never asked": ({ abort }) => abort(),
      "was told true": ({ signal, abort }) => (same(signal.aborted, false), abort(), same(signal.aborted, true)),
      "has read the reason": ({ signal, abort }) => (
        same(signal.aborted, false),
        abort(),
        same(signal.reason, "reason")
      ),
      "was told false in an earlier task": async ({ signal, abort }) => {
        signal.throwIfAborted();
        abort();
        await new Promise(resolve => setTimeout(resolve));
      },
      "has it from a WeakRef, and another thread was told false": ({ signal, abort }) => {
        new Thread(() => same(signal.aborted, false)).join();
        abort();
        same(new WeakRef(signal).deref(), signal);
      },
    };
    const checkUnheard = async create => {
      for (const [name, use] of Object.entries(unheard)) {
        const controller = create();
        const { signal } = controller;
        await use({ signal, abort: () => new Thread(() => controller.abort("reason")).join() });
        same([name, await isHeard(signal)], [name, false]);
      }
    };
    ofMainThread.push(...Array.from({ length: Object.keys(unheard).length }, () => new AbortController()));
    await onThread(() => checkUnheard(() => ofMainThread.pop()));

    // A wait in between does not end the task, whatever other Threads do meanwhile, and neither do other signals.
    const controller = new AbortController();
    const outcome = await onThread(async () => {
      same(controller.signal.aborted, false);
      const others = Array.from({ length: 100 }, () => new Thread(() => new AbortController()).join());
      same(
        others.some(other => other.signal.aborted),
        false,
      );
      const state = { isDone: 0 };
      new Thread(async () => {
        for (let i = 0; i < 20; i++) await null;
        same(Array.from({ length: 2000 }, () => controller.signal.aborted).includes(true), false);
        controller.abort();
        Atomics.store(state, "isDone", 1);
        Atomics.notify(state, "isDone");
      });
      while (!Atomics.load(state, "isDone")) Atomics.wait(state, "isDone", 0);
      return unlessLost(listen(controller.signal));
    });
    assert.notStrictEqual(outcome, isLost);
  },

  async "a thread that stays away from its event loop only keeps the aborted signals that it follows"() {
    const ignore = () => {};
    const heard = [];
    const theirs = Array.from({ length: 302 }, () => new AbortController());
    const count = await onThread(() => {
      const abortElsewhere = controllers =>
        new Thread(() => {
          while (controllers.length) controllers.shift().abort();
        }).join();
      for (const [name, create] of Object.entries({ own: () => new AbortController(), theirs: () => theirs.pop() })) {
        const [early, late] = [create(), create()];
        early.signal.addEventListener("abort", () => heard.push(name + " early"));
        late.signal.onabort = null;
        const others = Array.from({ length: 300 }, create);
        for (const { signal } of others) {
          signal.addEventListener("abort", ignore);
          signal.removeEventListener("abort", ignore);
        }
        others.push(early, late);
        abortElsewhere(others);
        AbortSignal.abort().onabort = null;
        late.signal.addEventListener("abort", () => heard.push(name + " late"));
      }
      // The main thread is told of its own signals too, and holds them until its event loop has run.
      const deadline = Date.now() + 4000;
      for (;;) {
        const count = countSignals();
        if (count < 100 || Date.now() > deadline) return count;
      }
    });
    same(heard, ["own early", "own late", "theirs early", "theirs late"]);
    assert(count < 100, String(count));
  },

  async "a signal of any() is kept for as long as another thread follows it"() {
    const shutdown = new AbortController();
    const ignore = () => {};
    const withSignal = (job, signal = AbortSignal.any([shutdown.signal])) => new Thread(job, signal).asyncJoin();
    const listenBriefly = signal => {
      signal.addEventListener("abort", ignore);
      signal.removeEventListener("abort", ignore);
    };
    const runJobs = async () => {
      for (let i = 0; i < 150; i++) await withSignal(listenBriefly);
    };
    const heard = new Set();
    const listen = (signal, name) => signal.addEventListener("abort", () => heard.add(name));
    await withSignal(signal => listen(signal, "listener"));
    await withSignal(signal => listen(AbortSignal.any([signal]), "any"));
    await withSignal(signal => {
      new ReadableStream().pipeTo(new WritableStream(), { signal }).catch(() => heard.add("pipeTo"));
    });
    await withSignal(signal =>
      withSignal(inner => listen(inner, "request"), new Request("http://localhost/", { signal }).signal),
    );
    const again = [AbortSignal.any([shutdown.signal])];
    await withSignal(listenBriefly, again[0]);
    await runJobs();
    await withSignal(signal => listen(signal, "again"), again.pop());
    await runJobs();
    const count = countSignals();
    assert(count < 100, String(count));
    shutdown.abort();
    for (const end = Date.now() + 20_000; heard.size < 5 && Date.now() < end;) await sleep(1);
    same([...heard].sort(), ["again", "any", "listener", "pipeTo", "request"]);
  },

  async "a signal is let go once another thread's any() has stopped following it"() {
    const shutdown = new AbortController();
    const followBriefly = signal => {
      const own = new AbortController();
      const dependent = AbortSignal.any([signal, own.signal]);
      own.abort();
      assert(dependent.aborted);
    };
    for (let i = 0; i < 150; i++) await new Thread(followBriefly, AbortSignal.any([shutdown.signal])).asyncJoin();
    const count = countSignals();
    assert(count < 100, String(count));
    // Without a source that can still abort them, the signals would go anyway.
    shutdown.abort();
  },

  async "a collection does not lose another thread's abort of what only any() or a Response follows"() {
    using server = Bun.serve({ port: 0, fetch: () => new Response("body") });
    const controllers = Array.from({ length: 20 }, () => new AbortController());
    const dependents = controllers.slice(0, 10).map(({ signal }) => AbortSignal.any([signal]));
    const responses = await Promise.all(controllers.slice(10).map(({ signal }) => fetch(server.url, { signal })));
    const last = new AbortController();
    const caughtUp = AbortSignal.any([last.signal]);
    await new Promise(setImmediate);
    new Thread(() => {
      while (controllers.length) controllers.pop().abort();
      last.abort();
    }).join();
    // A new signal makes this thread read of the aborts, and until then that news keeps the signals.
    AbortSignal.abort().onabort = null;
    countSignals();
    for (const end = Date.now() + 20_000; !caughtUp.aborted && Date.now() < end;) await sleep(1);
    same([last.signal.aborted, caughtUp.aborted], [true, true]);
    same([...new Set(dependents.map(it => it.aborted && it.reason.name))], ["AbortError"]);
    same([...new Set(await Promise.all(responses.map(textOrError)))], ["AbortError"]);
  },

  async "a signal is kept for the Response of another thread"() {
    using server = Bun.serve({ port: 0, fetch: () => new Response("body") });
    const url = server.url.href;
    const shutdown = new AbortController();
    const signals = Array.from({ length: 10 }, () => AbortSignal.any([shutdown.signal]));
    const [fetched, last] = [latch(), new AbortController()];
    const results = onThread(async () => {
      const responses = await Promise.all(signals.splice(0).map(signal => fetch(url, { signal })));
      const caughtUp = AbortSignal.any([last.signal]);
      fetched.open();
      for (const end = Date.now() + 20_000; !caughtUp.aborted && Date.now() < end;) await sleep(1);
      same([last.signal.aborted, caughtUp.aborted], [true, true]);
      return Promise.all(responses.map(textOrError));
    });
    await Promise.race([fetched.opened(), results]);
    // The owner looks at which signals are still followed when it is told of others.
    for (let i = 0; i < 50; i++)
      await new Thread(signal => void (signal.onabort = () => {}), new AbortController().signal).asyncJoin();
    countSignals();
    shutdown.abort();
    last.abort();
    same([...new Set(await results)], ["AbortError"]);
  },

  async "a pipe that a thread abandons on a dependent signal is collected with its controller"() {
    for (const wrap of [signal => signal, signal => AbortSignal.any([signal])]) {
      const before = countSignals();
      for (let i = 0; i < 200; i++) {
        const controller = new AbortController();
        const source = { cancel: () => controller.abort() };
        const pipe = signal => void new ReadableStream(source).pipeTo(new WritableStream(), { signal: wrap(signal) });
        await new Thread(pipe, AbortSignal.any([controller.signal])).asyncJoin();
      }
      same(Math.max(countSignals() - before, 100), 100);
    }
  },

  async "a source lets go of a dependent signal that other threads no longer follow"() {
    const shutdown = new AbortController();
    const followBriefly = signal => void ((signal.onabort = () => {}), (signal.onabort = null));
    async function share() {
      const signal = AbortSignal.any([shutdown.signal]);
      await new Thread(followBriefly, signal).asyncJoin();
      return new WeakRef(signal);
    }
    for (const run of [share, () => onThread(share)]) {
      const refs = [];
      for (let i = 0; i < 400; i++) refs.push(await run());
      await new Promise(setImmediate);
      countSignals();
      same(Math.max(refs.filter(it => it.deref()).length, 200), 200);
    }
    shutdown.abort();
  },

  async "a dependent signal that only another thread follows is kept by its sources"() {
    const [controller, client, served] = [new AbortController(), new AbortController(), latch()];
    const state = { heard: 0 };
    const listen = signal => void (signal.onabort = () => Atomics.add(state, "heard", 1));
    async function share(source) {
      for (let i = 0; i < 5; i++) await new Thread(listen, AbortSignal.any([source()])).asyncJoin();
    }
    const neverAnswered = new Promise(() => {});
    using server = Bun.serve({
      port: 0,
      fetch: request => (share(() => request.signal).then(served.open), neverAnswered),
    });
    const response = fetch(server.url, { signal: client.signal }).catch(() => {});
    await served.opened();
    await share(() => controller.signal);
    await onThread(() => share(() => controller.signal));
    await new Thread(signal => share(() => signal), AbortSignal.any([controller.signal])).asyncJoin();
    await new Promise(setImmediate);
    countSignals();
    controller.abort();
    client.abort();
    await response;
    for (const end = Date.now() + 20_000; state.heard < 20 && Date.now() < end;) await sleep(1);
    same(state.heard, 20);
  },

  async "a dependent signal that only another thread follows is kept while its timeout is armed"() {
    const listen = signal => void (signal.onabort = () => {});
    async function share() {
      const signal = AbortSignal.any([AbortSignal.timeout(1e9)]);
      await new Thread(listen, signal).asyncJoin();
      return new WeakRef(signal);
    }
    const refs = [];
    for (let i = 0; i < 10; i++) refs.push(await share(), await onThread(share));
    await new Promise(setImmediate);
    countSignals();
    same(refs.filter(it => it.deref()).length, 20);
  },

  async "a timeout fires after its thread has ended, which does not wait for it"() {
    const state = { heard: 0 };
    const hear = () => (Atomics.add(state, "heard", 1), Atomics.notify(state, "heard"));
    const shutdown = new AbortController();
    const [late, polled, followed] = new Thread(() => {
      const own = Thread.restrict({ hear });
      const late = AbortSignal.timeout(1e9);
      late.onabort = hear;
      once(new EventEmitter(), "never", { signal: AbortSignal.timeout(100) }).catch(hear);
      AbortSignal.any([shutdown.signal, AbortSignal.timeout(100)]).onabort = () => own.hear();
      const signals = [late, AbortSignal.timeout(100), AbortSignal.timeout(100)];
      AbortSignal.timeout(110).onabort = () => (AbortSignal.timeout(10).onabort = hear);
      for (let i = 0; i < 300; i++) AbortSignal.timeout(1e9).onabort = null;
      return signals;
    }).join();
    const heardHere = followed.aborted || once(followed, "abort");
    const count = countSignals();
    // This event loop has no part in it.
    for (let heard; (heard = Atomics.load(state, "heard")) < 3;)
      assert.notStrictEqual(Atomics.wait(state, "heard", heard, 20_000), "timed-out");
    await heardHere;
    same([late.aborted, polled.reason.name, state.heard, shutdown.signal.aborted], [false, "TimeoutError", 3, false]);
    assert(count < 100, String(count));
  },

  async "a signal stops what another thread does"() {
    const controller = new AbortController();
    const { signal } = controller;
    using server = Bun.serve({ port: 0, fetch: () => (controller.abort("why"), new Promise(() => {})) });
    const url = server.url.href;
    const spinner = onThread(() => {
      while (!signal.aborted);
      return signal.reason;
    });
    await onThread(async () => {
      const heard = [];
      const removed = () => heard.push("removed");
      signal.addEventListener("abort", removed);
      signal.addEventListener("abort", function (event) {
        heard.push(this === signal, event.target === signal, Thread.current.id);
      });
      signal.removeEventListener("abort", removed);
      const target = new EventTarget();
      target.addEventListener("a", removed, { signal });
      const any = AbortSignal.any([signal]);
      Bun.gc(true);
      const outcomes = await Promise.allSettled([
        sleep(1e9, null, { signal }),
        new ReadableStream().pipeTo(new WritableStream(), { signal }),
        fetch(url, { signal }),
      ]);
      target.dispatchEvent(new Event("a"));
      same([outcomes[0].reason.cause, outcomes[1].reason, outcomes[2].reason, any.reason], Array(4).fill("why"));
      same(heard, [true, true, Thread.current.id]);
    });
    same(await spinner, "why");
    server.stop(true);
  },

  async "a thread hears that the client is gone"() {
    const controller = new AbortController();
    const gone = latch();
    using server = Bun.serve({
      port: 0,
      fetch: request =>
        onThread(async () => {
          request.signal.onabort = gone.open;
          controller.abort();
          await gone.opened();
          return new Response();
        }),
    });
    await assert.rejects(fetch(server.url, { signal: controller.signal }), { name: "AbortError" });
    await gone.opened();
  },

  async "each thread has its own performance timeline"() {
    const before = performance.mark("main").startTime;
    const measures = await together(async thread => {
      const observed = new Promise(resolve => new PerformanceObserver(resolve).observe({ type: "measure" }));
      performance.mark("start");
      const measure = performance.measure("work", { start: "start", detail: { thread } });
      same((await observed).getEntries(), [measure]);
      same(performance.getEntries().length, 2);
      return measure;
    });
    measures.forEach((it, thread) => {
      same([it.name, it.entryType, it.detail, it.toJSON().detail], ["work", "measure", { thread }, { thread }]);
      assert(before <= it.startTime && it.startTime <= performance.now());
    });
    same(performance.getEntries().length, 1);
    same(await onThread(() => [performance.getEntries(), performance.timeOrigin]), [[], performance.timeOrigin]);
  },

  async "threads talk through a BroadcastChannel"() {
    const channel = new BroadcastChannel("name");
    channel.onmessage = event => channel.postMessage(event.data + 1);
    const answer = await onThread(async () => {
      const own = new BroadcastChannel("name");
      own.postMessage(1);
      const event = await new Promise(resolve => (own.onmessage = resolve));
      own.close();
      return event;
    });
    channel.close();
    same(answer.data, 2);
  },

  "module.paths is stored during its first read": () => checkStoreOutlastsFirstRead(makeModule, "paths"),

  "module.children is stored during its first read": () => checkStoreOutlastsFirstRead(makeModule, "children"),

  "stats.mtime is stored during its first read": () => checkStoreOutlastsFirstRead(() => statSync("."), "mtime"),

  "an iterator's constructor becomes read-only while it is stored"() {
    const make = () => Object.create(Iterator.prototype);
    const define = it => Object.defineProperty(it, "constructor", { value: 1, writable: false, configurable: true });
    const stores = waysToStore(make(), "constructor", 2).flatMap(store => [store, it => store(new Proxy(it, {}))]);
    const overwritten = stores.map(store => {
      const unraced = make();
      store(unraced);
      same(unraced.constructor, 2);
      function tryToStore(iterator) {
        try {
          store(iterator);
        } catch (error) {
          assert.match(error.message, /readonly property|'set' trap returned falsy/);
        }
      }
      return countRaces(make, define, tryToStore, iterator => iterator.constructor !== 1);
    });
    same(overwritten, [0, 0, 0, 0]);
  },
};

export const names = Object.keys(cases);

if (import.meta.main) {
  await cases[process.argv[2]]();
  console.log("done");
}
