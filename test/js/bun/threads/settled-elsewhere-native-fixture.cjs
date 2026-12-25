const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const rows = {};
const boom = new Error("boom");
const moves = process.argv[3] === "ended";
const ids = { next: 0 };
const unique = () => "settled-elsewhere-" + Atomics.add(ids, "next", 1);

// Adds a row that fulfills and one that rejects. `later(value)` is the program's promise.
// `check(promise, value)` expects the same outcome of `promise`, on the thread that started the row unless that has ended.
function both(name, row) {
  for (const rejects of [false, true]) {
    rows[name + (rejects ? " rejects" : "")] = async elsewhere => {
      const { id } = Thread.current;
      const here = () => assert.strictEqual(Thread.current.id !== id, moves, "continued on the wrong thread");
      const later = value => (rejects ? elsewhere(boom, "reject") : elsewhere(value));
      async function check(promise, value) {
        if (rejects) await assert.rejects(promise, /boom/);
        else assert.deepStrictEqual(await promise, value);
        here();
      }
      await row({ later, check, here, rejects });
    };
  }
}
function scratch() {
  const dir = fs.mkdtempSync(path.resolve("scratch-"));
  return { file: name => path.join(dir, name), [Symbol.dispose]: () => fs.rmSync(dir, { recursive: true }) };
}
const serve = options => Bun.serve({ port: 0, hostname: "127.0.0.1", development: false, ...options });
const text = async response => (await response).text();
const bytes = string => new TextEncoder().encode(string);
const iterable = iterator => ({ [Symbol.asyncIterator]: () => iterator });

// Each one yields "1" and has to wait for `later()` before it ends.
const sources = {
  "start()": later => new ReadableStream({ start: () => later(), pull: c => (c.enqueue(bytes("1")), c.close()) }),
  "pull()": (later, n = 0) => new ReadableStream({ pull: c => (n++ ? c.close() : (c.enqueue(bytes("1")), later())) }),
  "byte pull()": (later, n = 0) =>
    new ReadableStream({ type: "bytes", pull: c => (n++ ? c.close() : (c.enqueue(bytes("1")), later())) }),
  "direct pull()": (later, n = 0) =>
    new ReadableStream({ type: "direct", pull: c => (n++ ? c.close() : (c.write("1"), later())) }),
  "next() in ReadableStream.from()": (later, n = 0) =>
    ReadableStream.from(iterable({ next: () => later({ done: n++ > 0, value: bytes("1") }) })),
  // Made on demand: fetch() connects before it reads, and a rejection until then would be unhandled.
  "element in ReadableStream.from()": later => ReadableStream.from(["1"].values().map(one => later(bytes(one)))),
  "next() of a body": (later, n = 0) =>
    new Response(iterable({ next: () => later(n++ ? { done: true } : { value: bytes("1") }) })).body,
  "await in a generator body": later =>
    new Response(async function* () {
      yield await later("1");
    }).body,
};
const join = chunks => Buffer.concat(chunks.map(chunk => Buffer.from(chunk))).toString();
const consumers = {
  "text()": stream => stream.text(),
  "json()": async stream => String(await stream.json()),
  "bytes()": async stream => join([await stream.bytes()]),
  "Response.blob()": stream => text(new Response(stream).blob()),
  "readableStreamToArray()": async stream => join(await Bun.readableStreamToArray(stream)),
  "readableStreamToFormData()": async stream => [...(await Bun.readableStreamToFormData(stream)).keys()][0],
  "for await": async stream => join(await Array.fromAsync(stream)),
  "tee()": async stream => (await Promise.all(stream.tee().map(text)))[1],
  "pipeThrough()": stream => stream.pipeThrough(new TextDecoderStream()).text(),
  "HTMLRewriter": stream => new HTMLRewriter().transform(new Response(stream)).text(),
  async "readMany()"(stream) {
    const reader = stream.getReader();
    const chunks = [];
    for (let done, value; !done; chunks.push(...(value ?? []))) ({ done, value } = await reader.readMany());
    return join(chunks);
  },
  async "Bun.write()"(stream) {
    using dir = scratch();
    await Bun.write(dir.file("out"), new Response(stream));
    return fs.readFileSync(dir.file("out"), "utf8");
  },
  async "fetch() body"(body) {
    using server = serve({ fetch: async request => new Response(await request.text().catch(String)) });
    return await text(fetch(server.url, { method: "POST", body }));
  },
};
for (const [which, source] of Object.entries(sources)) {
  for (const [api, consume] of Object.entries(consumers))
    both(`${api}: ${which}`, ({ later, check }) => check(consume(source(later)), "1"));
  // A rejection is printed.
  rows[`Bun.serve() body: ${which}`] = async elsewhere => {
    using server = serve({ fetch: () => new Response(source(elsewhere)) });
    assert.strictEqual(await text(fetch(server.url)), "1");
  };
}

const cancelable = {
  "cancel()": later => new ReadableStream({ cancel: () => later() }),
  "byte cancel()": later => new ReadableStream({ type: "bytes", cancel: () => later() }),
  "direct cancel()": later => new ReadableStream({ type: "direct", pull() {}, cancel: () => later() }),
  "return() in ReadableStream.from()": later =>
    ReadableStream.from(iterable({ next: () => new Promise(() => {}), return: () => later({}) })),
  "return() of a body": later =>
    new Response(iterable({ next: () => new Promise(() => {}), return: () => later({}) })).body,
  "transformer cancel()": later => new TransformStream({ cancel: () => later() }).readable,
};
const cancelers = {
  "stream.cancel()": stream => stream.cancel(),
  "reader.cancel()": stream => stream.getReader().cancel(),
  "iterator.return()": async stream => void (await stream.values().return()),
  "tee() canceled": async stream => void (await Promise.all(stream.tee().map(branch => branch.cancel()))),
  "textStream().cancel()": stream => new Response(stream).textStream().cancel(),
  "pipeTo() aborted": stream =>
    stream.pipeTo(new WritableStream(), { signal: AbortSignal.abort("stop") }).catch(error => {
      if (error !== "stop") throw error;
    }),
};
for (const [which, source] of Object.entries(cancelable))
  for (const [api, cancel] of Object.entries(cancelers))
    both(`${api}: ${which}`, ({ later, check }) => check(cancel(source(later))));
for (const method of ["next", "return"])
  both(`iterator.${method}() behind return(): cancel()`, async ({ later, here }) => {
    const iterator = new ReadableStream({ cancel: () => later() }).values();
    iterator.return().catch(() => {});
    assert.strictEqual((await iterator[method]()).done, true);
    here();
  });

async function writeAndClose(writable) {
  const writer = writable.getWriter();
  await writer.write("1");
  await writer.close();
}
for (const method of ["start", "write", "close"]) {
  const sink = later => new WritableStream({ [method]: () => later() });
  both(`writer: sink ${method}()`, ({ later, check }) => check(writeAndClose(sink(later))));
  both(`pipeTo(): sink ${method}()`, ({ later, check }) => check(ReadableStream.from([1, 2]).pipeTo(sink(later))));
}
both("abort(): sink abort()", ({ later, check }) => check(new WritableStream({ abort: () => later() }).abort()));
both("abort(): transformer cancel()", ({ later, check }) =>
  check(new TransformStream({ cancel: () => later() }).writable.abort()),
);
for (const method of ["start", "transform", "flush"])
  both(`TransformStream: ${method}()`, async ({ later, check }) => {
    const { readable, writable } = new TransformStream({ transform() {}, [method]: () => later() });
    await Promise.all([check(writeAndClose(writable)), check(readable.text(), "")]);
  });

const error = error => new Response(error.message);
for (const [which, options] of Object.entries({
  "fetch()": handler => ({ fetch: handler }),
  "route": handler => ({ routes: { "/": handler } }),
}))
  both(`Bun.serve(): ${which}`, async ({ later, rejects }) => {
    using server = serve({ ...options(() => later(new Response("1"))), error });
    assert.strictEqual(await text(fetch(server.url)), rejects ? "boom" : "1");
  });
rows["Bun.serve(): error()"] = async elsewhere => {
  using server = serve({ fetch: () => elsewhere(boom, "reject"), error: () => elsewhere(new Response("1")) });
  assert.strictEqual(await text(fetch(server.url)), "1");
};
rows["Bun.serve(): fetch() that upgrades, and websocket handlers"] = async elsewhere => {
  const pending = [];
  const later = () => pending[pending.push(elsewhere()) - 1];
  using server = serve({
    fetch: (request, server) => (server.upgrade(request), later()),
    websocket: { open: later, message: (ws, message) => (ws.close(1000, message), later()) },
  });
  const ws = new WebSocket(server.url);
  ws.onopen = () => ws.send("1");
  assert.strictEqual((await new Promise(resolve => (ws.onclose = resolve))).reason, "1");
  while (pending.some(promise => Bun.peek.status(promise) === "pending")) await new Promise(setImmediate);
};
rows["Bun.listen(): socket handlers"] = async elsewhere => {
  const { promise, resolve } = Promise.withResolvers();
  const socket = { open: () => elsewhere(), data: (socket, data) => (socket.end(data), elsewhere()) };
  using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket });
  using client = await Bun.connect({
    hostname: "127.0.0.1",
    port: server.port,
    socket: { data: (_, d) => resolve(d) },
  });
  client.write("1");
  assert.strictEqual(String(await promise), "1");
};
both("S3 write(): pull()", async ({ later, check }) => {
  using server = serve({ fetch: async request => (await request.text(), new Response()) });
  const s3 = new Bun.S3Client({ endpoint: server.url.href, bucket: "b", accessKeyId: "a", secretAccessKey: "s" });
  await check(s3.write("key", new Response(sources["pull()"](later))).then(() => {}));
});

for (const [which, add] of Object.entries({
  "element()": (rewriter, element) => rewriter.on("p", { element }),
  "text()": (rewriter, text) => rewriter.on("p", { text }),
  "comments()": (rewriter, comments) => rewriter.on("p", { comments }),
  "onEndTag()": (rewriter, handler) => rewriter.on("p", { element: element => void element.onEndTag(handler) }),
  "doctype()": (rewriter, doctype) => rewriter.onDocument({ doctype }),
  "end()": (rewriter, end) => rewriter.onDocument({ end }),
}))
  both(`HTMLRewriter: handler ${which}`, ({ later, check }) => {
    const html = "<!DOCTYPE html><p>1<!--2--></p>";
    return check(text(add(new HTMLRewriter(), () => later()).transform(new Response(html))), html);
  });

const contents = { contents: "export default 1", loader: "js" };
for (const [which, setup] of Object.entries({
  "setup()": (build, later) => later(),
  "onStart()": (build, later) => void build.onStart(() => later()),
  "onResolve()": (build, later) => void build.onResolve({ filter: /./ }, () => later({ path: "a", namespace: "n" })),
  "onLoad()": (build, later) => void build.onLoad({ filter: /./, namespace: "n" }, () => later(contents)),
  "onLoad() that defers": (build, later) =>
    void build.onLoad({ filter: /./, namespace: "n" }, ({ defer }) =>
      later()
        .then(defer)
        .then(() => contents),
    ),
}))
  both(`Bun.build(): ${which}`, ({ later, check, here }) => {
    function second(build) {
      here();
      build.onResolve({ filter: /./ }, () => (here(), { path: "a", namespace: "n" }));
      build.onLoad({ filter: /./, namespace: "n" }, () => (here(), contents));
      build.onEnd(here);
    }
    const plugins = [
      { name: "first", setup: build => setup(build, later) },
      { name: "second", setup: second },
    ];
    const built = Bun.build({ entrypoints: ["entry"], plugins }).then(
      async ({ outputs }) => /= 1/.test(await outputs[0].text()),
      error => Promise.reject(new Error((error.errors?.[0] ?? error).message)),
    );
    return check(built, true);
  });

both("Bun.build(): onStart() of the last plugin", ({ later, check }) => {
  const plugins = [{ name: "only", setup: build => void build.onStart(() => later()) }];
  const built = Bun.build({ entrypoints: ["/a.js"], files: { "/a.js": "1" }, plugins });
  return check(
    built.then(({ success }) => success),
    true,
  );
});
both("Bun.build(): setup() that registers a callback", ({ later, check }) => {
  const plugins = [{ name: "only", setup: build => (build.onLoad({ filter: /./ }, () => contents), later()) }];
  const built = Bun.build({ entrypoints: ["/a.js"], files: { "/a.js": "1" }, plugins });
  return check(
    built.then(({ success }) => success),
    true,
  );
});

// The build's promise follows the plugin's, on the thread that settles that.
both("Bun.build(): onEnd()", async ({ later, rejects }) => {
  const plugins = [{ name: "only", setup: build => void build.onEnd(() => later()) }];
  const built = Bun.build({ entrypoints: ["/a.js"], files: { "/a.js": "console.log(1)" }, plugins });
  if (rejects) await assert.rejects(built, boom);
  else assert.match(await (await built).outputs[0].text(), /console/);
});

const buildWith = setup =>
  Bun.build({ entrypoints: ["/a.js"], files: { "/a.js": "1" }, plugins: [{ name: "only", setup }] });
both("Bun.build(): onStart() on an idle Thread", async ({ later, check }) => {
  const thread = new Thread(async () => (await buildWith(build => void build.onStart(() => later()))).success);
  const built = thread.join();
  assert.notStrictEqual(Bun.peek.status(built), "pending");
  await check(built, true);
});
rows["Bun.build(): setup() that waits for the joiner"] = async () => {
  await assert.rejects(new Thread(buildWith, () => new Promise(() => {})).join(), /Deadlock/);
};

// The module says which thread evaluated it.
const threadModule = { contents: "export default Thread.current.id", loader: "js" };
const importDefault = async specifier => (await import(specifier)).default;
both("Bun.plugin(): onLoad()", ({ later, check }) => {
  const namespace = unique();
  Bun.plugin({
    setup(build) {
      build.onResolve({ filter: /./, namespace }, ({ path }) => ({ path, namespace }));
      build.onLoad({ filter: /./, namespace }, () => later(threadModule));
    },
  });
  return check(importDefault(namespace + ":a"), Thread.current.id);
});
both("Bun.plugin(): module()", ({ later, check }) => {
  const name = unique();
  Bun.plugin({ setup: build => void build.module(name, () => later(threadModule)) });
  return check(importDefault(name), Thread.current.id);
});

const emptyWasm = () => new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
for (const api of ["compileStreaming", "instantiateStreaming"]) {
  const headers = { "content-type": "application/wasm" };
  const run = source => WebAssembly[api](source).then(result => WebAssembly.Module.exports(result.module ?? result));
  both(`WebAssembly.${api}(): chunk`, ({ later, check }) =>
    check(run(new Response(ReadableStream.from([later(emptyWasm())]), { headers })), []),
  );
}

async function evaluated(source) {
  const module = new vm.SourceTextModule(source);
  await module.link(() => {});
  await module.evaluate();
  return module;
}
both("vm.Module.link(): linker", async ({ later, check, rejects }) => {
  const dependency = new vm.SourceTextModule("export default 1");
  const linked = new vm.SourceTextModule("import 'a'").link(() => later(dependency));
  await (rejects ? assert.rejects(linked, boom) : check(linked));
});
both("vm.Module.evaluate(): top-level await", async ({ later, check, rejects }) => {
  const module = new vm.SourceTextModule("await later()", { context: vm.createContext({ later }) });
  await module.link(() => {});
  await check(module.evaluate());
  assert.strictEqual(module.status, rejects ? "errored" : "evaluated");
});
rows["vm.Module.evaluate(): top-level await of a dependency"] = async elsewhere => {
  const context = vm.createContext({ later: elsewhere });
  const module = new vm.SourceTextModule("import 'a'; import.meta.a", { context, initializeImportMeta() {} });
  await module.link(() => new vm.SourceTextModule("await later()", { context }));
  await module.evaluate();
  assert.strictEqual(module.status, "evaluated");
};
both("vm.Module: importModuleDynamically()", async ({ later, check }) => {
  const dependency = await evaluated("export default 1");
  const module = new vm.SourceTextModule("await import('a')", { importModuleDynamically: () => later(dependency) });
  await module.link(() => {});
  await check(module.evaluate());
});

rows["import(): a joined Thread has a task from another one"] = async elsewhere => {
  using dir = scratch();
  fs.writeFileSync(
    dir.file("a.mjs"),
    `await new WritableStream({ abort: () => (${elsewhere})() }).abort(); export default 1;`,
  );
  assert.strictEqual(await new Thread(importDefault, dir.file("a.mjs")).join(), 1);
};
both("tracePromise(): callback", async ({ later, rejects }) => {
  const channel = require("node:diagnostics_channel").tracingChannel(unique());
  const { promise, resolve } = Promise.withResolvers();
  const subscribers = { asyncEnd: resolve };
  channel.subscribe(subscribers);
  channel.tracePromise(() => later(1)).catch(() => {});
  const { error, result } = await promise;
  channel.unsubscribe(subscribers);
  assert.strictEqual(error ?? result, rejects ? boom : 1);
});
for (const [api, load] of Object.entries({
  "import()": file => import(file),
  async "Bun.ModuleGraph"(file) {
    using graph = new Bun.ModuleGraph();
    return await graph.import(file);
  },
}))
  both(`${api}: top-level await`, async ({ later, check }) => {
    using dir = scratch();
    const key = unique();
    globalThis[key] = () => (delete globalThis[key], later(1));
    fs.writeFileSync(dir.file("a.mjs"), `export default await globalThis["${key}"]()`);
    await check(
      load(dir.file("a.mjs")).then(a => a.default),
      1,
    );
  });

require("./settled-elsewhere-runner.cjs")(rows);
