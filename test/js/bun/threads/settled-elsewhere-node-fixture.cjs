// Needs --experimental-stream-iter, and --no-warnings for the experimental APIs.
const assert = require("node:assert");
const { EventEmitter, once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const { Duplex, PassThrough, Readable, Writable } = require("node:stream");
const consumers = require("node:stream/consumers");
const { finished } = require("node:stream/promises");
const iter = process.getBuiltinModule("node:stream/iter");
const zlib = require("node:zlib");

const boom = new Error("boom");
const isBoom = error => (assert.strictEqual(error, boom), true);
const b = text => Buffer.from(text);
const noop = () => {};

/** Each `next()` is settled elsewhere. `boom` among the values rejects. */
function iterable(elsewhere, ...values) {
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    next: () =>
      values[0] === boom ? elsewhere(boom, "reject") : elsewhere({ done: !values.length, value: values.shift() }),
    return: () => elsewhere({ done: true }),
  };
}

/** "a", then "b" in a later task. */
function slowReadable(chunks = ["a", "b"], options) {
  return new Readable({
    highWaterMark: 0,
    ...options,
    read() {
      setImmediate(() => this.push(chunks.shift() ?? null));
    },
  });
}

/**
 * Another thread gets to the end of a stream just as its own emits 'close'. `consume` is given what that thread settles.
 * The consumer only moves there if its Thread has ended, so an heir closes the stream.
 * With `returnsToHeir` it must not go on there, because its iterator refuses that thread.
 */
async function raceWithClose(consume, returnsToHeir = true) {
  const spin = turns => {
    for (const counter = { turns }; Atomics.sub(counter, "turns", 1) > 0;);
  };
  let delay = 0;
  for (let round = 0, end = Date.now() + 1000; round < 2000 && Date.now() < end; round++) {
    const { promise, resolve } = Promise.withResolvers();
    const state = { arrived: 0, finisher: undefined };
    const meet = () => {
      Atomics.add(state, "arrived", 1);
      while (Atomics.load(state, "arrived") < 2);
    };
    const started = Promise.withResolvers();
    const closesWhenRead = await new Thread(() => {
      const source = new Readable({ objectMode: true, read: noop });
      source.on("close", () => {
        const heir = Thread.current;
        // The iterator reads it just before it decides to wait.
        Object.defineProperty(source, "destroyed", {
          get: () => (Thread.current !== heir && (meet(), spin(delay)), true),
        });
        started.resolve([heir, new Thread(() => (returnsToHeir && meet(), resolve("a")))]);
        meet();
      });
      source.push({ [iter?.toAsyncStreamable]: () => promise });
      consume(source, promise).then(() => (state.finisher = Thread.current));
      const pull = controller => (source.push(null), source.read(), controller.close());
      return new Response(new ReadableStream({ pull }, { highWaterMark: 0 }));
    }).asyncJoin();
    await closesWhenRead.text();
    const [heir, settler] = await started.promise;
    await Promise.all([heir.asyncJoin(), settler.asyncJoin()]);
    while (!state.finisher) await new Promise(setImmediate);
    if (returnsToHeir) assert.notEqual(state.finisher, settler);
    // Towards the moment at which either thread can finish.
    delay += (state.finisher === settler ? -1 : 1) * (1 + (delay >> 5));
    delay = Math.min(Math.max(delay, 0), 1e5);
  }
}

function webStream(elsewhere, ...values) {
  return new ReadableStream({
    pull(controller) {
      if (values[0] === boom) return elsewhere(boom, "reject");
      if (!values.length) return controller.close();
      controller.enqueue(values.shift());
      return elsewhere();
    },
  });
}

function capturing(create) {
  EventEmitter.captureRejections = true;
  try {
    return create();
  } finally {
    EventEmitter.captureRejections = false;
  }
}

async function listen(server) {
  await once(server.listen(0, "127.0.0.1"), "listening");
  return server.address().port;
}

/** Lets anybody in and completes every simple query. */
function postgresServer() {
  const ready = "Z\0\0\0\x05I";
  return net.createServer(socket => {
    socket.on("error", noop).on("data", data => {
      if (data[0] === 0) socket.write("R\0\0\0\x08\0\0\0\0" + ready);
      else if (data[0] === 0x51) socket.write("C\0\0\0\x0bLISTEN\0" + ready);
    });
  });
}

async function withPostgres(password, use) {
  const server = postgresServer();
  const sql = new Bun.SQL({ adapter: "postgres", hostname: "127.0.0.1", port: await listen(server), max: 1, password });
  await use(sql);
  await sql.close();
  server.close();
}

function selfSigned() {
  const crypto = require("node:crypto");
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const hex = text => Buffer.from(text, "hex");
  const der = (tag, ...parts) => {
    const n = Buffer.concat(parts).length;
    return Buffer.concat([b([tag, ...(n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n])]), ...parts]);
  };
  const algorithm = hex("300a06082a8648ce3d040302");
  const name = der(0x30, der(0x31, der(0x30, hex("0603550403"), der(12, b("localhost")))));
  const validity = der(0x30, der(23, b("200101000000Z")), der(23, b("491231000000Z")));
  const key = publicKey.export({ type: "spki", format: "der" });
  const signed = der(0x30, hex("020101"), algorithm, name, validity, name, key);
  const cert = der(0x30, signed, algorithm, der(3, hex("00"), crypto.sign("sha256", signed, privateKey)));
  return { keys: [privateKey], certs: [b(new crypto.X509Certificate(cert).toString())] };
}

/** `use` gets the client's session, and a promise for the first stream or datagram that the server has read. */
async function withQuic(use, options) {
  const quic = require("node:quic");
  const received = Promise.withResolvers();
  const common = { alpn: "test", transportParams: { maxDatagramFrameSize: 1200 } };
  const server = await quic.listen(
    session => {
      session.closed.catch(noop);
      session.ondatagram = data => received.resolve(b(data).toString());
      session.onstream = stream => {
        stream.closed.catch(noop);
        Array.fromAsync(stream).then(batches => received.resolve(Buffer.concat(batches.flat()).toString()), noop);
      };
    },
    { ...common, sni: { "*": selfSigned() } },
  );
  const endpoint = new quic.QuicEndpoint();
  const client = await quic.connect(server.address, {
    ...common,
    endpoint,
    servername: "localhost",
    verifyPeer: "manual",
    ...options,
  });
  client.closed.catch(noop);
  await client.opened;
  await use(client, received.promise);
  client.destroy();
  endpoint.destroy();
  server.destroy();
}

async function sendBody(client, body) {
  const stream = await client.createUnidirectionalStream();
  stream.closed.catch(noop);
  stream.setBody(body());
  return stream;
}

function spawnBun(...args) {
  const env = { ...process.env, BUN_JSC_useJSThreads: "1", BUN_FEATURE_FLAG_EXPERIMENTAL_BAKE: "1", NO_COLOR: "1" };
  // With Malloc, LeakSanitizer reports atoms of the VM of `bun build`.
  if (args[0] === "build") delete env.Malloc;
  return Bun.spawn([process.execPath, ...args], { env, stderr: "pipe" });
}

async function nodeTest(elsewhere, body, expected = /1 pass\s+0 fail/) {
  fs.writeFileSync("row.test.cjs", `(${body})(require("node:test"), ${elsewhere});`);
  await using child = spawnBun("test", "./row.test.cjs");
  const output = await child.stderr.text();
  assert.doesNotMatch(output, /ConcurrentAccessError|timed out/, output);
  assert.match(output, expected, output);
}

function terminal() {
  const output = new PassThrough({ encoding: "utf8" });
  const prints = text => {
    let all = "";
    return new Promise(resolve => output.on("data", data => (all += data).includes(text) && resolve()));
  };
  return { input: new PassThrough(), output, prints };
}

const unzip = bytes => [...zlib.ZipEntry.read(bytes)].map(entry => `${entry.name}=${entry.contentSync()}`).join();
const entry = name => zlib.ZipEntry.createSync(name, b(name));
function emptyZipFile() {
  fs.writeFileSync("a.zip", Buffer.concat([...zlib.createZipArchiveSync([])]));
  return zlib.ZipFile.open("a.zip", { writable: true });
}

function handleOf(text, flags = "r+") {
  fs.writeFileSync("file", text);
  return fs.promises.open("file", flags);
}

function tree() {
  fs.mkdirSync("from/sub", { recursive: true });
  for (const name of ["a", "b", "sub/c"]) fs.writeFileSync(`from/${name}`, name);
}

const echoServer = () => Bun.serve({ port: 0, fetch: async request => new Response(await request.text().catch(noop)) });

const rows = {
  async "fs.promises.writeFile: next()"(elsewhere) {
    await fs.promises.writeFile("out", iterable(elsewhere, "a", "b"));
    assert.equal(fs.readFileSync("out", "utf8"), "ab");
    await assert.rejects(fs.promises.writeFile("out", iterable(elsewhere, "a", boom)), isBoom);
  },
  async "readable.reduce: the reducer"(elsewhere) {
    assert.equal(await slowReadable().reduce((all, chunk) => elsewhere(all + chunk), ""), "ab");
  },
  async "readable.reduce: the last step, while the stream closes"() {
    await raceWithClose((source, promise) => source.reduce(() => promise, ""));
  },
  async "readable.reduce: the reducer rejects"(elsewhere) {
    const source = slowReadable();
    await assert.rejects(
      source.reduce(() => elsewhere(boom, "reject"), ""),
      isBoom,
    );
    assert.ok(source.destroyed);
  },
  async "Duplex.from: an async function"(elsewhere) {
    let seen = "";
    const sink = Duplex.from(async source => {
      for await (const chunk of source) seen += await elsewhere(chunk);
      await elsewhere();
    });
    await finished(Readable.from([..."abc"]).pipe(sink));
    assert.equal(seen, "abc");
  },
  async "Duplex.from: an async function rejects"(elsewhere) {
    await assert.rejects(finished(Duplex.from(() => elsewhere(boom, "reject"))), isBoom);
  },
  async "readable.compose: a generator"(elsewhere) {
    const composed = Readable.from([..."abc"]).compose(async function* (source) {
      for await (const chunk of source) if ((await elsewhere(chunk)) !== "b") yield chunk;
    });
    assert.equal(await consumers.text(composed), "ac");
  },
  async "bun test: the factory of mock.module()"(elsewhere) {
    fs.writeFileSync("a.mjs", "export let a = 1;");
    fs.writeFileSync(
      "row.test.mjs",
      `import { expect, mock, test } from "bun:test";
      import { a } from "./a.mjs";
      const id = mock.module("./a.mjs", () => (${elsewhere})({ a: 2 })).then(() => Thread.current.id);
      test("a", async () => expect([a, await id]).toEqual([2, 0]));`,
    );
    await using child = spawnBun("test", "./row.test.mjs");
    assert.match(await child.stderr.text(), /1 pass\s+0 fail/);
  },
  async "readable.forEach: a closed stream without autoDestroy"(elsewhere) {
    const source = new Readable({ objectMode: true, autoDestroy: false }).on("end", () => source.destroy());
    source.push("a");
    source.push(null);
    await source.forEach(() => elsewhere());
  },
  async "Duplex.from: a thenable rejects"(elsewhere) {
    const thenable = { then: (...handlers) => elsewhere(boom, "reject").then(...handlers) };
    await assert.rejects(finished(Duplex.from(() => thenable)), isBoom);
    await assert.rejects(finished(Duplex.from(() => Bun.$`exit 3`)), { exitCode: 3 });
  },
  async "sql.begin: a promise for an array of queries, on Threads that share a VM"(elsewhere) {
    async function transact() {
      using alive = setInterval(noop, 1e6);
      await using sql = new Bun.SQL(":memory:");
      await sql.begin(tx => elsewhere([tx`SELECT 1`]));
    }
    await Promise.all(Array.from({ length: 40 }, () => new Thread(transact).asyncJoin()));
  },
  async "iter.toReadable: next()"(elsewhere) {
    assert.equal(await consumers.text(iter.toReadable(iterable(elsewhere, [b("a")], [b("b")]))), "ab");
  },
  async "iter.toReadable: next() rejects"(elsewhere) {
    await assert.rejects(consumers.text(iter.toReadable(iterable(elsewhere, boom))), isBoom);
  },
  async "iter.toReadable: return()"(elsewhere) {
    await once(iter.toReadable(iterable(elsewhere)).destroy(), "close");
  },
  async "iter.toReadable: return() rejects"(elsewhere) {
    const readable = iter.toReadable({ ...iterable(elsewhere), return: () => elsewhere(boom, "reject") });
    const text = consumers.text(readable.destroy());
    await assert.rejects(text, isBoom);
  },
  async "iter.toWritable: write()"(elsewhere) {
    const writable = iter.toWritable({ write: () => elsewhere() });
    writable.write("a");
    await finished(writable.end("b"));
  },
  async "iter.toWritable: write() rejects"(elsewhere) {
    await assert.rejects(finished(iter.toWritable({ write: () => elsewhere(boom, "reject") }).end("a")), isBoom);
  },
  async "iter.toWritable: writev()"(elsewhere) {
    const writable = iter.toWritable({ write: assert.fail, writev: () => elsewhere() });
    writable.cork();
    writable.write("a");
    await finished(writable.end("b"));
  },
  async "iter.toWritable: end()"(elsewhere) {
    await finished(iter.toWritable({ async write() {}, end: () => elsewhere() }).end("a"));
  },
  async "iter.toWritable: end() rejects"(elsewhere) {
    await assert.rejects(
      finished(iter.toWritable({ async write() {}, end: () => elsewhere(boom, "reject") }).end()),
      isBoom,
    );
  },
  async "iter.toWritable: drain of a push() writer behind a transform"(elsewhere) {
    const { writer, readable } = iter.push(chunks => elsewhere(chunks), { highWaterMark: 1, backpressure: "block" });
    const writable = iter.toWritable(writer);
    for (const chunk of "abcd") writable.write(chunk);
    assert.equal((await Promise.all([iter.text(readable), finished(writable.end())]))[0], "abcd");
  },
  async "iter.pipeTo: into push() and fromWritable()"(elsewhere) {
    const { writer, readable } = iter.push({ highWaterMark: 4 });
    const classic = new PassThrough();
    const texts = Promise.all([iter.text(readable), consumers.text(classic)]);
    await Promise.all([writer, iter.fromWritable(classic)].map(to => iter.pipeTo(iterable(elsewhere, "a", "b"), to)));
    assert.deepEqual(await texts, ["ab", "ab"]);
  },
  async "iter.pipeTo: with a signal, a transform or promises in an array"(elsewhere) {
    const { signal } = new AbortController();
    const copy = chunks => chunks;
    const pipes = [
      to => iter.pipeTo(iterable(elsewhere, "a"), to, { signal }),
      to => iter.pipeTo(iterable(elsewhere, "a"), copy, to),
      to => iter.pipeTo(iterable(elsewhere, "a"), copy, to, { signal }),
      to => iter.pipeTo([elsewhere("a")], to),
    ];
    const totals = pipes.map(pipe => pipe(iter.broadcast().writer));
    assert.deepEqual(await Promise.all(totals), [1, 1, 1, 1]);
  },
  async "iter.fromWritable: 'drain' of a package's stream"(elsewhere) {
    const stream = new (require("node:events"))();
    stream.write = () => (elsewhere().then(() => stream.emit("drain")), false);
    const writer = iter.fromWritable(stream, { backpressure: "block" });
    assert.equal(
      await iter.pipeTo(
        iterable(async value => value, "a", "b"),
        writer,
        { preventClose: true },
      ),
      2,
    );
  },
  async "iter.merge: next()"(elsewhere) {
    assert.equal(await iter.text(iter.merge(iterable(elsewhere, "a", "a"), iterable(elsewhere, "a"))), "aaa");
  },
  async "iter.fromReadable: a chunk that is a promise"(elsewhere) {
    const readable = new Readable({ objectMode: true, read: noop });
    readable.push(elsewhere("a"));
    const batches = iter.fromReadable(readable);
    const [first, second] = [batches.next(), batches.next()];
    first.then(() => readable.push(null));
    assert.ok((await second).done);
  },
  async "iter.fromReadable: the last chunk, while the stream closes"() {
    await raceWithClose(source => iter.text(iter.fromReadable(source)));
  },
  async "iter.fromReadable: the last chunk of a package's stream, while the stream closes"() {
    async function consume(source, promise) {
      const stream = Object.assign(new (require("node:events"))(), {
        readable: true,
        pipe: noop,
        read: () => source.read(),
      });
      Object.defineProperty(stream, "destroyed", { get: () => source.destroyed });
      source.on("close", () => stream.emit("end"));
      for await (const _ of iter.fromReadable(stream)) await promise;
    }
    await raceWithClose(consume, false);
  },
  async "iter.fromReadable: a chunk that rejects"(elsewhere) {
    const readable = new Readable({ objectMode: true, read: noop });
    readable.push(elsewhere(boom, "reject"));
    await assert.rejects(iter.text(iter.fromReadable(readable)), isBoom);
  },
  async "iter consumers: next()"(elsewhere) {
    const { signal } = new AbortController();
    assert.equal(await iter.text(iterable(elsewhere, "a", "b"), { signal }), "ab");
    assert.equal((await iter.bytes(iterable(elsewhere, "a", "b"))).length, 2);
    assert.equal((await iter.array(iterable(elsewhere, "a", "b"))).length, 2);
    assert.equal((await iter.arrayBuffer(iterable(elsewhere, "a", "b"))).byteLength, 2);
    await assert.rejects(iter.text(iterable(elsewhere, "a", boom)), isBoom);
  },
  async "iter.share: a consumer's transform"(elsewhere) {
    const shared = iter.share(iterable(elsewhere, ..."abcdefgh"));
    assert.deepEqual(await Promise.all([0, 1, 2].map(() => iter.text(shared.pull()))), Array(3).fill("abcdefgh"));
    const blocking = iter.share(iterable(elsewhere, ..."abcdefgh"), { highWaterMark: 2, backpressure: "block" });
    const texts = [iter.text(blocking.pull()), iter.text(blocking.pull(chunks => elsewhere(chunks)))];
    const consumer = shared.pull()[Symbol.asyncIterator]();
    const refused = { name: "ConcurrentAccessError" };
    assert.deepEqual(await Promise.all(texts), Array(2).fill("abcdefgh"));
    for (const call of [() => shared.pull(), () => shared.cancel(), consumer.next, consumer.return, consumer.throw])
      await assert.rejects(new Thread(call).asyncJoin(), refused);
  },
  async "iter.Broadcast: a consumer's transform"(elsewhere) {
    const { broadcast } = iter.Broadcast.from(iterable(elsewhere, ..."abcdefgh"), { highWaterMark: 2 });
    const texts = [iter.text(broadcast.push()), iter.text(broadcast.push(chunks => elsewhere(chunks)))];
    assert.deepEqual(await Promise.all(texts), Array(2).fill("abcdefgh"));
  },
  async "iter.share and broadcast: a consumer that has moved is refused"() {
    const consumers = [
      transform => iter.share(iterable(async value => value, ..."abcd")).pull(transform),
      transform => iter.Broadcast.from(iterable(async value => value, ..."abcd")).broadcast.push(transform),
    ];
    for (const consume of consumers) {
      const { promise, resolve } = Promise.withResolvers();
      const [text] = new Thread(() => [iter.text(consume(chunks => promise.then(() => chunks)))]).join();
      const refusal = assert.rejects(text, { name: "ConcurrentAccessError" });
      new Thread(resolve);
      await refusal;
    }
  },
  async "iter.broadcast: the producer"(elsewhere) {
    const { broadcast, writer } = iter.broadcast();
    const refused = { name: "ConcurrentAccessError" };
    const ends = [iter.text(broadcast.push()), iter.pipeTo(iterable(elsewhere, "a"), writer)];
    assert.deepEqual(await Promise.all(ends), ["a", 1]);
    for (const method of ["write", "writev", "writeSync", "writevSync", "end", "endSync", "fail"])
      assert.throws(() => new Thread(() => writer[method]([])).join(), refused);
    for (const method of ["push", "cancel"]) assert.throws(() => new Thread(() => broadcast[method]()).join(), refused);
  },
  async "zlib/iter: next()"(elsewhere) {
    const z = process.getBuiltinModule("node:zlib/iter");
    for (const name of ["Gzip", "Brotli", "Zstd"]) {
      const piped = iter.pull(iterable(elsewhere, "a", "b"), z["compress" + name](), z["decompress" + name]());
      assert.equal(await iter.text(piped), "ab");
    }
  },
  async "zlib/iter: next() rejects"(elsewhere) {
    await assert.rejects(
      iter.bytes(iter.pull(iterable(elsewhere, boom), process.getBuiltinModule("node:zlib/iter").compressGzip())),
      isBoom,
    );
  },
  async "FileHandle.pull: a transform"(elsewhere) {
    const handle = await handleOf("ab");
    assert.equal(await iter.text(handle.pull(chunks => elsewhere(chunks), { autoClose: true, chunkSize: 1 })), "ab");
  },
  async "FileHandle.writer: next()"(elsewhere) {
    await iter.pipeTo(iterable(elsewhere, "a", "b"), (await handleOf("")).writer({ autoClose: true }));
    assert.equal(fs.readFileSync("file", "utf8"), "ab");
  },
  async "FileHandle.writer: a transform"(elsewhere) {
    await iter.pipeTo("ab", chunks => elsewhere(chunks), (await handleOf("")).writer({ autoClose: true }));
    assert.equal(fs.readFileSync("file", "utf8"), "ab");
  },
  async "FileHandle.writer: a promise from a sync iterable"(elsewhere) {
    const writer = (await handleOf("")).writer({ autoClose: true });
    await iter.pipeTo(new Set([b("a"), elsewhere("b")]), writer);
    assert.equal(fs.readFileSync("file", "utf8"), "ab");
  },

  async "Readable.fromWeb: pull()"(elsewhere) {
    assert.equal(await consumers.text(Readable.fromWeb(webStream(elsewhere, b("a"), b("b")))), "ab");
    await assert.rejects(consumers.text(Readable.fromWeb(webStream(elsewhere, boom))), isBoom);
  },
  async "Readable.fromWeb: cancel()"(elsewhere) {
    await once(Readable.fromWeb(new ReadableStream({ cancel: () => elsewhere() })).destroy(), "close");
  },
  async "Readable.fromWeb: cancel() rejects, after a read"(elsewhere) {
    const readable = Readable.fromWeb(new ReadableStream({ cancel: () => elsewhere(boom, "reject") }));
    readable.read();
    await assert.rejects(finished(readable.destroy(boom)), isBoom);
  },
  async "Duplex.fromWeb: cancel()"(elsewhere) {
    const readable = new ReadableStream({ cancel: () => elsewhere() });
    await once(Duplex.fromWeb({ readable, writable: new WritableStream() }).destroy(), "close");
  },
  async "Duplex.fromWeb: abort()"(elsewhere) {
    const writable = new WritableStream({ abort: () => elsewhere() });
    await once(Duplex.fromWeb({ readable: new ReadableStream(), writable }).destroy(), "close");
  },
  async "node-fetch: cancel() of a Response's body"(elsewhere) {
    const { Response } = require("node-fetch");
    await once(new Response(new ReadableStream({ cancel: () => elsewhere() })).body.destroy(), "close");
  },
  async "Writable.fromWeb: start(), write(), close() and abort()"(elsewhere) {
    const later = () => elsewhere();
    const make = sink => Writable.fromWeb(new WritableStream(sink));
    const writable = make({ start: later, write: later, close: later });
    for (const chunk of "abc") writable.write(chunk);
    await finished(writable.end());
    await assert.rejects(finished(make({ write: () => elsewhere(boom, "reject") }).end("a")), isBoom);
    await assert.rejects(finished(make({ close: () => elsewhere(boom, "reject") }).end("a")), isBoom);
    await assert.rejects(finished(make({ abort: later }).destroy(boom)), isBoom);
  },
  async "Duplex.fromWeb: transform() and flush()"(elsewhere) {
    const make = transform => Duplex.fromWeb(new TransformStream({ transform, flush: () => elsewhere() }));
    assert.equal(await consumers.text(make((chunk, to) => elsewhere(to.enqueue(chunk))).end("a")), "a");
    await assert.rejects(consumers.text(make(() => elsewhere(boom, "reject")).end("a")), isBoom);
  },
  async "Readable.toWeb and Writable.toWeb: the other end of a pipe"(elsewhere) {
    await Readable.toWeb(Readable.from(["a", "b"])).pipeTo(new WritableStream({ write: () => elsewhere() }));
    await webStream(elsewhere, "a", "b").pipeTo(Writable.toWeb(new PassThrough().resume()));
  },
  async "finished: pull() of a ReadableStream rejects"(elsewhere) {
    await assert.rejects(finished(webStream(elsewhere, boom), { signal: new AbortController().signal }), isBoom);
  },
  async "stream/consumers: next()"(elsewhere) {
    for (const name of ["arrayBuffer", "blob", "buffer", "bytes", "json", "text"]) {
      const result = await consumers[name](iterable(elsewhere, b("1"), b("2")));
      assert.equal(await new Blob([result]).text(), "12");
      await assert.rejects(consumers[name](iterable(elsewhere, boom)), isBoom);
    }
  },

  async "createZipArchive: next() of the entries"(elsewhere) {
    assert.equal(
      unzip(await consumers.buffer(zlib.createZipArchive(iterable(elsewhere, entry("a"), entry("b"))))),
      "a=a,b=b",
    );
  },
  async "createZipArchive: next() of the entries rejects"(elsewhere) {
    await assert.rejects(consumers.buffer(zlib.createZipArchive(iterable(elsewhere, boom))), isBoom);
  },
  async "createZipArchive: return() of the entries"(elsewhere) {
    await once(zlib.createZipArchive(iterable(elsewhere)).destroy(), "close");
  },
  async "createZipArchive: return() of a source, before a Readable"(elsewhere) {
    const readable = slowReadable();
    const entries = [iterable(elsewhere), readable].map((source, i) => zlib.ZipEntry.createStream(`${i}`, source));
    await once(zlib.createZipArchive(entries).destroy(), "close");
    assert.ok(readable.destroyed, "the source was not destroyed");
  },
  async "ZipEntry.createStream: next()"(elsewhere) {
    const streamed = zlib.ZipEntry.createStream("a", iterable(elsewhere, b("a"), b("b")));
    assert.equal(unzip(await consumers.buffer(zlib.createZipArchive([streamed]))), "a=ab");
  },
  async "ZipEntry.createStream: a promise from a sync iterable"(elsewhere) {
    const streamed = zlib.ZipEntry.createStream(
      "a",
      [b("a"), b("b")].values().map(chunk => elsewhere(chunk)),
    );
    assert.equal(unzip(await consumers.buffer(zlib.createZipArchive([streamed]))), "a=ab");
  },
  async "ZipEntry.createStream: next() rejects"(elsewhere) {
    const streamed = zlib.ZipEntry.createStream("a", iterable(elsewhere, boom));
    await assert.rejects(consumers.buffer(zlib.createZipArchive([streamed])), isBoom);
  },
  async "zipFiles: next()"(elsewhere) {
    fs.writeFileSync("file", "a");
    assert.equal(
      unzip(await consumers.buffer(zlib.zipFiles(iterable(elsewhere, ["file", "a"], ["file", "b"])))),
      "a=a,b=a",
    );
  },
  async "zipFiles: next() rejects"(elsewhere) {
    await assert.rejects(consumers.buffer(zlib.zipFiles(iterable(elsewhere, boom))), isBoom);
  },
  async "ZipFile.addEntry: next()"(elsewhere) {
    await using zip = await emptyZipFile();
    await zip.addEntry(zlib.ZipEntry.createStream("a", iterable(elsewhere, b("a"), b("b"))));
    assert.equal(unzip(fs.readFileSync("a.zip")), "a=ab");
  },
  async "ZipFile.addEntry: next() rejects"(elsewhere) {
    await using zip = await emptyZipFile();
    await assert.rejects(zip.addEntry(zlib.ZipEntry.createStream("a", iterable(elsewhere, boom))), isBoom);
    assert.equal(unzip(fs.readFileSync("a.zip")), "");
  },

  async "quic: a body that is a promise"(elsewhere) {
    await withQuic(async (client, received) => {
      await sendBody(client, () => elsewhere("ab"));
      assert.equal(await received, "ab");
    });
  },
  async "quic: a body that rejects"(elsewhere) {
    await withQuic(async client =>
      assert.rejects((await sendBody(client, () => elsewhere(boom, "reject"))).closed, isBoom),
    );
  },
  async "quic: next() of a body"(elsewhere) {
    await withQuic(async (client, received) => {
      await sendBody(client, () => iterable(elsewhere, "a", "b"));
      assert.equal(await received, "ab");
    });
  },
  async "quic: next() of a body rejects"(elsewhere) {
    await withQuic(async client =>
      assert.rejects((await sendBody(client, () => iterable(elsewhere, boom))).closed, isBoom),
    );
  },
  async "quic: a datagram that is a promise"(elsewhere) {
    await withQuic(async (client, received) => {
      await client.sendDatagram(elsewhere("ab"));
      assert.equal(await received, "ab");
    });
  },
  async "quic: a datagram that rejects"(elsewhere) {
    await withQuic(client => assert.rejects(client.sendDatagram(elsewhere(boom, "reject")), isBoom));
  },
  async "quic: a callback rejects"(elsewhere) {
    await withQuic(client => assert.rejects(client.closed, isBoom), { onhandshake: () => elsewhere(boom, "reject") });
  },

  async "node:test: a test"(elsewhere) {
    await nodeTest(elsewhere, ({ test }, elsewhere) => test("a", () => elsewhere()));
  },
  async "node:test: a test rejects"(elsewhere) {
    await nodeTest(
      elsewhere,
      ({ test }, elsewhere) => test("a", () => elsewhere(new Error("boom"), "reject")),
      /error: boom[^]*1 fail/,
    );
  },
  async "node:test: a test with a timeout and mocks"(elsewhere) {
    await nodeTest(elsewhere, ({ test }, elsewhere) =>
      test("a", { timeout: 60_000 }, t => (t.mock.timers.enable({ apis: ["setInterval"] }), elsewhere())),
    );
  },
  async "node:test: a test that skips itself"(elsewhere) {
    await nodeTest(elsewhere, ({ test }, elsewhere) => test("a", t => (t.skip(), elsewhere())), /1 skip\s+0 fail/);
  },
  async "node:test: before()"(elsewhere) {
    await nodeTest(elsewhere, ({ test, before }, elsewhere) => (before(() => elsewhere()), test("a", () => {})));
  },
  async "node:test: after()"(elsewhere) {
    await nodeTest(elsewhere, ({ test, after }, elsewhere) => (after(() => elsewhere()), test("a", () => {})));
  },
  async "node:test: a subtest"(elsewhere) {
    await nodeTest(elsewhere, ({ test }, elsewhere) => test("a", t => t.test("b", () => elsewhere())));
  },
  async "node:test: describe()"(elsewhere) {
    await nodeTest(elsewhere, ({ test, describe }, elsewhere) =>
      describe("a", () => (test("b", () => {}), elsewhere())),
    );
  },
  async "node:test: describe() in a test"(elsewhere) {
    await nodeTest(elsewhere, ({ test, describe }, elsewhere) =>
      test("a", () => void describe("b", () => (test("c", () => {}), elsewhere()))),
    );
  },
  async "node:test: the condition of t.waitFor()"(elsewhere) {
    await nodeTest(elsewhere, ({ test }, elsewhere) => {
      const outcomes = ["reject", "resolve"];
      test("a", t => t.waitFor(() => elsewhere(1, outcomes.shift()), { interval: 1, timeout: 60_000 }));
    });
  },
  async "node:test: setup() of run()"(elsewhere) {
    const events = await require("node:test")
      .run({ files: [], setup: () => elsewhere() })
      .toArray();
    assert.equal(events.at(-1).type, "test:summary");
  },
  async "node:test: setup() of run() rejects"(elsewhere) {
    await assert.rejects(
      require("node:test")
        .run({ files: [], setup: () => elsewhere(boom, "reject") })
        .toArray(),
      isBoom,
    );
  },

  async "repl: await"(elsewhere) {
    const { input, output, prints } = terminal();
    const repl = require("node:repl").start({ input, output });
    repl.context.answer = () => elsewhere(42);
    input.write("await answer()\n");
    await prints("42");
    repl.close();
  },
  async "repl: await rejects"(elsewhere) {
    const { input, output, prints } = terminal();
    const repl = require("node:repl").start({ input, output });
    repl.context.answer = () => elsewhere(new Error("boom"), "reject");
    input.write("await answer()\n");
    await prints("boom");
    repl.close();
  },
  async "readline/promises: the completer"(elsewhere) {
    const { input, output, prints } = terminal();
    const completer = line => elsewhere([["hello"], line]);
    using lines = require("node:readline/promises").createInterface({ input, output, terminal: true, completer });
    input.write("\t");
    await prints("hello");
  },
  async "readline/promises: the completer rejects"(elsewhere) {
    const { input, output, prints } = terminal();
    const completer = () => elsewhere(boom, "reject");
    using lines = require("node:readline/promises").createInterface({ input, output, terminal: true, completer });
    input.write("\t");
    await prints("boom");
    await new Promise(setImmediate);
  },

  async "captureRejections: an EventEmitter"(elsewhere) {
    const emitter = new EventEmitter({ captureRejections: true }).on("a", () => elsewhere(boom, "reject"));
    emitter.emit("a");
    isBoom((await once(emitter, "error"))[0]);
  },
  async "captureRejections: a Readable"(elsewhere) {
    const readable = new Readable({ captureRejections: true, read: noop }).on("data", () => elsewhere(boom, "reject"));
    readable.push("a");
    await assert.rejects(finished(readable), isBoom);
  },
  async "captureRejections: a Writable"(elsewhere) {
    const writable = new Writable({ captureRejections: true }).on("a", () => elsewhere(boom, "reject"));
    writable.emit("a");
    await assert.rejects(finished(writable), isBoom);
  },
  async "captureRejections: net.Server"(elsewhere) {
    const server = capturing(() => net.createServer(socket => (socket.on("error", isBoom), elsewhere(boom, "reject"))));
    const port = await listen(server);
    await new Promise(resolve => net.connect(port, "127.0.0.1").on("error", noop).on("close", resolve).resume());
    server.close();
  },
  async "captureRejections: a server emits what cannot be read"(elsewhere) {
    await using server = capturing(() => net.createServer()).on("custom", () => elsewhere(boom, "reject"));
    await listen(server);
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const [restricted] = new Thread(() => [Thread.restrict({})]).join();
    for (const value of [proxy, restricted]) {
      server.emit("custom", value);
      isBoom(...(await once(server, "error")));
    }
  },
  async "captureRejections: http.Server"(elsewhere) {
    const http = require("node:http");
    const server = capturing(() => http.createServer(() => elsewhere(boom, "reject")));
    assert.equal((await fetch(`http://127.0.0.1:${await listen(server)}`, { keepalive: false })).status, 500);
    server.close();
  },
  async "captureRejections: Http2Server"(elsewhere) {
    const http2 = require("node:http2");
    const server = capturing(() => http2.createServer(() => elsewhere(boom, "reject")));
    const client = http2.connect(`http://127.0.0.1:${await listen(server)}`);
    assert.equal((await once(client.request().resume(), "response"))[0][":status"], 500);
    client.close();
    server.close();
  },

  async "fs.promises.cp: filter"(elsewhere) {
    tree();
    await fs.promises.cp("from", "to", { recursive: true, filter: path => elsewhere(!path.endsWith("a")) });
    assert.equal(fs.readdirSync("to", { recursive: true }).length, 3);
    const filter = path => !path.endsWith("c") || elsewhere(boom, "reject");
    await assert.rejects(fs.promises.cp("from", "to", { recursive: true, filter }), isBoom);
  },
  async "fs.cp: filter"(elsewhere) {
    tree();
    assert.ifError(
      await new Promise(done => fs.cp("from", "copy", { recursive: true, filter: () => elsewhere(true) }, done)),
    );
    assert.equal(fs.readdirSync("copy", { recursive: true }).length, 4);
  },
  async "fs.promises.glob: a patched readdir()"(elsewhere) {
    tree();
    const { readdir } = fs.promises;
    fs.promises.readdir = (...args) => elsewhere(fs.readdirSync(...args));
    const found = await Array.fromAsync(fs.promises.glob("from/**/?")).finally(() => (fs.promises.readdir = readdir));
    assert.equal(found.length, 3);
  },
  async "fs.ReadStream: read() of a FileHandle"(elsewhere) {
    const handle = await handleOf("ab");
    handle.read = (buffer, offset, length) =>
      elsewhere({ buffer, bytesRead: fs.readSync(handle.fd, buffer, offset, length) });
    assert.equal(await consumers.text(fs.createReadStream(null, { fd: handle })), "ab");
  },
  async "fs.ReadStream: read() of a FileHandle rejects"(elsewhere) {
    const handle = await handleOf("ab");
    handle.read = () => elsewhere(boom, "reject");
    await assert.rejects(consumers.text(fs.createReadStream(null, { fd: handle })), isBoom);
  },
  async "fs.ReadStream: close() of a FileHandle"(elsewhere) {
    const handle = await handleOf("ab");
    const close = handle.close.bind(handle);
    handle.close = () => close().then(() => elsewhere());
    assert.equal(await consumers.text(fs.createReadStream(null, { fd: handle })), "ab");
  },
  async "fs.WriteStream: write() of a FileHandle"(elsewhere) {
    const handle = await handleOf("");
    handle.write = buffer => elsewhere({ buffer, bytesWritten: buffer.length });
    await finished(fs.createWriteStream(null, { fd: handle }).end("ab"));
  },
  async "fs.WriteStream: write() of a FileHandle rejects"(elsewhere) {
    const handle = await handleOf("");
    handle.write = () => elsewhere(boom, "reject");
    await assert.rejects(finished(fs.createWriteStream(null, { fd: handle }).end("ab")), isBoom);
  },
  async "fs.WriteStream: sync() of a FileHandle"(elsewhere) {
    const handle = await handleOf("");
    handle.sync = () => elsewhere();
    await once(fs.createWriteStream(null, { fd: handle, flush: true }).end("ab"), "close");
  },
  async "FileHandle.readableWebStream: read()"(elsewhere) {
    const handle = await handleOf("ab");
    handle.read = buffer => elsewhere({ buffer, bytesRead: fs.readSync(handle.fd, buffer) });
    assert.equal(await consumers.text(handle.readableWebStream({ autoClose: true })), "ab");
  },
  async "FileHandle.readableWebStream: read() rejects"(elsewhere) {
    const handle = await handleOf("ab");
    handle.read = () => elsewhere(boom, "reject");
    await assert.rejects(consumers.text(handle.readableWebStream({ autoClose: true })), isBoom);
  },
  async "FileHandle.readableWebStream: close()"(elsewhere) {
    const handle = await handleOf("");
    const close = handle.close.bind(handle);
    handle.close = () => close().then(() => elsewhere());
    assert.ok(
      (await handle.readableWebStream({ autoClose: true }).getReader({ mode: "byob" }).read(new Uint8Array(1))).done,
    );
  },

  async "sql.begin and savepoint: the callback"(elsewhere) {
    await using sql = new Bun.SQL(":memory:");
    assert.equal(await sql.begin(() => elsewhere(1)), 1);
    assert.equal(await sql.begin(tx => tx.savepoint(() => elsewhere(1))), 1);
    assert.equal((await sql.begin(tx => [tx`select 1`, elsewhere(1)]))[1], 1);
    await assert.rejects(
      sql.begin(() => elsewhere(boom, "reject")),
      isBoom,
    );
    await assert.rejects(
      sql.begin(tx => tx.savepoint(() => elsewhere(boom, "reject"))),
      isBoom,
    );
  },
  async "sql.begin: a promise for an array of queries"(elsewhere) {
    await using sql = new Bun.SQL(":memory:");
    assert.equal((await sql.begin(tx => elsewhere([tx`select 1 as a`])))[0][0].a, 1);
  },
  async "sql query: finally()"(elsewhere) {
    await using sql = new Bun.SQL(":memory:");
    assert.equal((await sql`select 1 as a`.finally(() => elsewhere()))[0].a, 1);
    await assert.rejects(
      sql`select 1`.finally(() => elsewhere(boom, "reject")),
      isBoom,
    );
  },
  async "sql: password()"(elsewhere) {
    await withPostgres(
      () => elsewhere("secret"),
      async sql => {
        await sql`a`.simple().execute();
        await sql`b`.simple();
      },
    );
  },
  async "sql: password() rejects"(elsewhere) {
    await withPostgres(
      () => elsewhere(boom, "reject"),
      sql => assert.rejects(sql`a`.simple().execute(), /boom/),
    );
  },
  async "sql: password() rejects once"(elsewhere) {
    let calls = 0;
    await withPostgres(
      () => (calls++ ? "secret" : elsewhere(boom, "reject")),
      async sql => {
        await assert.rejects(sql`a`.simple().execute(), /boom/);
        await sql`b`.simple();
      },
    );
  },
  async "sql.listen: password()"(elsewhere) {
    await withPostgres(
      () => elsewhere("secret"),
      sql => sql.listen("a", noop),
    );
  },
  async "sql.listen: password() rejects"(elsewhere) {
    await withPostgres(
      () => elsewhere(boom, "reject"),
      sql => assert.rejects(sql.listen("a", noop), /boom/),
    );
  },

  async "diagnostics_channel: tracePromise()"(elsewhere) {
    const channel = require("node:diagnostics_channel").tracingChannel("elsewhere");
    const seen = [];
    channel.asyncStart.bindStore(new (require("node:async_hooks").AsyncLocalStorage)());
    channel.subscribe({ asyncEnd: ({ result, error }) => seen.push(result ?? error) });
    await channel.tracePromise(() => elsewhere(1));
    await assert.rejects(
      channel.tracePromise(() => elsewhere(boom, "reject")),
      isBoom,
    );
    assert.deepEqual(seen, [1, boom]);
  },
  async "util.callbackify: the function"(elsewhere) {
    const { callbackify, promisify } = require("node:util");
    const roundTrip = promisify(callbackify(elsewhere));
    assert.equal(await roundTrip(1, "resolve"), 1);
    await assert.rejects(roundTrip(boom, "reject"), isBoom);
  },
  async "assert.rejects and doesNotReject"(elsewhere) {
    await assert.rejects(elsewhere(boom, "reject"), /boom/);
    await assert.doesNotReject(elsewhere());
    await assert.rejects(assert.rejects(elsewhere()), /Missing expected rejection/);
  },
  async "performance.timerify: with a histogram"(elsewhere) {
    const { createHistogram, performance } = require("node:perf_hooks");
    const histogram = createHistogram();
    const timed = performance.timerify(elsewhere, { histogram });
    await timed();
    await assert.rejects(timed(boom, "reject"), isBoom);
    assert.equal(histogram.count, 2);
  },
  async "undici.request: next() of the body"(elsewhere) {
    await using server = echoServer();
    const post = (...values) =>
      require("undici").request(server.url, { method: "POST", body: iterable(elsewhere, ...values) });
    assert.equal(await (await post("a", "b")).body.text(), "ab");
    await assert.rejects(post(boom), /boom/);
  },
  async "node-fetch: next() of the body"(elsewhere) {
    await using server = echoServer();
    const post = (...values) =>
      require("node-fetch")(server.url, { method: "POST", body: Readable.from(iterable(elsewhere, ...values)) });
    assert.equal(await (await post("a", "b")).text(), "ab");
    await assert.rejects(post(boom), /boom/);
  },
  async "@vercel/fetch: the wrapped fetch"(elsewhere) {
    const wrap = require("@vercel/fetch");
    assert.equal(await wrap(() => elsewhere(1))("a"), 1);
    await assert.rejects(wrap(() => elsewhere(new Error(), "reject"))("a"), { url: "a" });
  },
  async "bun build --app: getParams() and prerender()"(elsewhere) {
    fs.mkdirSync("routes");
    fs.writeFileSync("routes/[id].ts", "export default 1;");
    fs.writeFileSync(
      "server.ts",
      `const elsewhere = ${elsewhere};
      export const render = () => new Response();
      export const getParams = () => elsewhere([{ id: "a" }, { id: "b" }]);
      export const prerender = ({ params }) => elsewhere({ files: { "/index.html": params.id } });`,
    );
    const fileSystemRouterTypes = [{ root: "routes", style: "nextjs-pages", serverEntryPoint: "./server.ts" }];
    fs.writeFileSync(
      "bun.app.ts",
      `export default ${JSON.stringify({ app: { framework: { fileSystemRouterTypes } } })};`,
    );
    await using child = spawnBun("build", "--app", "./bun.app.ts");
    assert.equal(await child.exited, 0, await child.stderr.text());
    assert.equal(fs.readFileSync("dist/b/index.html", "utf8"), "b");
  },
};

require("./settled-elsewhere-runner.cjs")(rows);
