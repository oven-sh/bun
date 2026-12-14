// Run with --useJSThreads, or compiled: `natives-fixture.js <name of a case>`.
import assert from "node:assert";
import { SourceMap } from "node:module";
import { BlockList, SocketAddress } from "node:net";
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
        for (let seen; (seen = Atomics.load(gate, "arrived")) < THREADS; ) Atomics.wait(gate, "arrived", seen);
        return fn(thread);
      }),
    ),
  );
}

const repeatedly = fn =>
  together(async thread => {
    for (let step = 0; step < STEPS; step++) await fn(thread, step);
  });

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
    assert.throws(() => made.transformSync("1"), refusal("Transpiler"));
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
    await assert.rejects(async () => fetch(request), refusal("Request"));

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
    same(await (await ask("/stream")).text(), refusal("Response").message);
    same(await (await ask("/static")).text(), "static");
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
        assert([url, ""].includes(request.url));
        try {
          same(request.headers.get("a"), "b");
          request.cookies.set("c", "d");
        } catch (error) {
          same(error.name, "ConcurrentAccessError");
        }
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
};

export const names = Object.keys(cases);

if (import.meta.main) {
  await cases[process.argv[2]]();
  console.log("done");
}
