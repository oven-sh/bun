// Apart from ownership-fixture.js, where a Worker would change what the compiler takes as shared.
import { SQL } from "bun";
import { Database } from "bun:sqlite";
import assert from "node:assert";
import { spawn } from "node:child_process";
import cluster from "node:cluster";
import { Console } from "node:console";
import crypto from "node:crypto";
import dgram from "node:dgram";
import { EventEmitter, EventEmitterAsyncResource, errorMonitor, getEventListeners, on, once } from "node:events";
import fs from "node:fs";
import inspector from "node:inspector";
import net from "node:net";
import { PassThrough, Readable, Transform, Writable, pipeline as pipelineWithCallback } from "node:stream";
import { text } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import vm from "node:vm";
import { MessageChannel, Worker, isMainThread, moveMessagePortToContext, parentPort } from "node:worker_threads";
import { ZipBuffer, ZipEntry, ZipFile, createZipArchive, createZipArchiveSync } from "node:zlib";

const same = assert.deepStrictEqual;
const ignore = () => {};
const onThread = run => new Thread(async () => run()).asyncJoin();
const bytes = Buffer.from("bytes");
const key = Buffer.alloc(16);
const emptyZip = Buffer.concat([Buffer.from("PK\x05\x06"), Buffer.alloc(18)]);
const remedy = "return or await the promise of its work in the Thread's function";
const hasEnded = ". That thread has ended. To keep it alive, " + remedy;
const mayHaveEnded = ". If that thread has ended, " + remedy;
const command = JSON.parse(process.env.COMMAND ?? "[]");
process.removeAllListeners("warning");

const refused = (...calls) =>
  onThread(async () => {
    for (const call of calls) await assert.rejects(async () => call(), ConcurrentAccessError, String(call));
  });

const startChild = () => spawn(command[0], [...command.slice(1), "child"], { stdio: ["ignore", "ignore", 2, "ipc"] });
const startWorker = () => new Worker(new URL("./ownership-refusals-fixture.js", import.meta.url));

const openDir = () => fs.opendirSync("dir");

function openZip() {
  fs.writeFileSync("a.zip", emptyZip);
  const zip = ZipFile.openSync("a.zip", { writable: true });
  zip.addSync("a", bytes);
  return zip;
}

function makeZipBuffer() {
  const zip = new ZipBuffer(emptyZip);
  zip.addSync("a", bytes);
  return zip;
}

/** Its server completes every simple query, and copies out "row". */
async function connectToPostgres() {
  const ready = "Z\0\0\0\x05I";
  const sockets = [];
  const server = net.createServer(socket => {
    sockets.push(socket);
    socket.on("error", ignore).on("data", data => {
      if (data[0] === 0) return socket.write("R\0\0\0\x08\0\0\0\0" + ready);
      if (data.includes("COPY")) socket.write("H\0\0\0\x07\0\0\0d\0\0\0\x07rowc\0\0\0\x04");
      if (data[0] === 0x51) socket.write("C\0\0\0\x0bLISTEN\0" + ready);
    });
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const sql = new SQL({ adapter: "postgres", hostname: "127.0.0.1", port: server.address().port, max: 1 });
  const close = () => sql.close().then(() => once(server.close(), "close"));
  return { sql, sockets, close };
}

const bases = [Object, Function, Promise, Iterator, EventEmitter, Readable, Writable, Transform].map(
  it => it.prototype,
);
bases.push(Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype));
const publicSymbols = [Symbol.iterator, Symbol.asyncIterator, Symbol.dispose, Symbol.asyncDispose];

function publicMethodsOf(object) {
  const keys = new Set();
  for (let it = object; it && !bases.includes(it); it = Object.getPrototypeOf(it))
    for (const key of Reflect.ownKeys(it))
      if (typeof key === "symbol" ? publicSymbols.includes(key) : !/^_|^constructor$/.test(key))
        if (typeof Object.getOwnPropertyDescriptor(it, key).value === "function") keys.add(key);
  return [...keys];
}

/** Calls each with `args[name] ?? args.others`. Exactly those in `shared` must not be refused. */
async function checkMethods(object, shared = "", args = {}) {
  const keys = publicMethodsOf(object);
  assert.notStrictEqual(keys.length, 0);
  const accepted = [];
  await onThread(async () => {
    for (const key of keys) {
      const name = key.description ?? key;
      try {
        const result = object[key](...(args[name] ?? args.others ?? []));
        if (result !== object) await result;
      } catch (error) {
        if (error instanceof ConcurrentAccessError) continue;
      }
      accepted.push(name);
    }
  });
  same(accepted.sort().join(" "), shared);
}

/** The owner gets all of its values, though another thread tries to take them before and after the first. */
async function checkIterator(iterator, length, shared) {
  await checkMethods(iterator, shared);
  same((await iterator.next()).done, false);
  await checkMethods(iterator, shared);
  same((await Array.fromAsync(iterator)).length, length - 1);
}

// Each runs on the main thread and then on a Thread.
const casesOfAnyOwner = {
  async "every method of a Dir"() {
    const dir = openDir();
    await checkMethods(dir);
    await refused(
      () => dir.read(assert.fail),
      () => dir.close(assert.fail),
    );
    await assert.rejects(
      onThread(() => dir.readSync()),
      {
        message:
          "A Dir can only be used by the thread that created it. Pass its path to other threads, or share the result of readdir()" +
          (Thread.current.id === 0 ? "" : mayHaveEnded),
      },
    );
    await checkIterator(dir[Symbol.asyncIterator](), 3);
    await checkMethods(dir);
  },

  async "every method of a FileHandle's writer"() {
    await using handle = await fs.promises.open("file", "w");
    const writer = handle.writer();
    await checkMethods(writer, "", { write: ["x"], writeSync: ["x"], writev: [["x"]], writevSync: [["x"]] });
    await writer.write("own");
    same([await writer.end(), fs.readFileSync("file", "utf8")], [3, "own"]);
    await checkMethods(writer);
  },

  async "every method of a file stream"() {
    const fd = fs.openSync("file", "w");
    const writable = fs.createWriteStream(null, { fd, autoClose: false });
    await checkMethods(writable, "open", { close: [assert.fail] });
    same(writable.listenerCount("close") + writable.listenerCount("finish"), 0);
    await once(writable.end("own"), "finish");
    fs.closeSync(fd);
    const readable = fs.createReadStream("file");
    await checkMethods(readable, "open", { close: [assert.fail] });
    same(readable.listenerCount("error"), 0);
    same(await text(readable), "own");
  },

  async "every method of a watcher"() {
    const [watcher, statWatcher] = [fs.watch("."), fs.watchFile(".", ignore)];
    let stops = 0;
    statWatcher.on("stop", () => stops++);
    await checkMethods(watcher, "start");
    await checkMethods(statWatcher, "start");
    watcher.close();
    fs.unwatchFile(".");
    same(stops, 0);
  },

  async "every method of a Utf8Stream, and pipe() to it"() {
    const stream = new fs.Utf8Stream({ dest: "file", append: false, sync: true });
    await checkMethods(stream);
    for (const it of [stream, new fs.Utf8Stream({ fd: 1 }), fs.createWriteStream(null, { fd: 2 })])
      await refused(() => void Readable.from(["x"]).pipe(it));
    await once(Readable.from(["own"]).pipe(stream), "close");
    same(fs.readFileSync("file", "utf8"), "own");
  },

  async "every method of a ZipFile"() {
    using zip = openZip();
    const before = fs.readFileSync("a.zip");
    await refused(() => zip.add("b", bytes));
    same(fs.readFileSync("a.zip"), before);
    await checkMethods(zip, "", { others: ["a", bytes], forEach: [ignore], forEachSync: [ignore] });
    same(fs.readFileSync("a.zip"), before);
    await zip.add("b", bytes);
    for (const key of ["values", "valuesSync", "entries", "entriesSync", Symbol.iterator, Symbol.asyncIterator])
      await checkIterator(zip[key](), 2);
  },

  async "every method of a ZipBuffer"() {
    const zip = makeZipBuffer();
    await checkMethods(zip, "has keys", { others: ["a", bytes], forEach: [ignore] });
    zip.addSync("b", bytes);
    for (const key of ["values", "entries", Symbol.iterator]) await checkIterator(zip[key](), 2);
    await checkIterator(ZipEntry.read(zip.toBufferSync()), 2);
    await checkIterator(createZipArchiveSync(zip.values()), 2);
  },

  async "every method of a ZipEntry, and adding it"() {
    const entry = ZipEntry.createSync("a", bytes);
    const streamed = ZipEntry.createStream("b", Readable.from([bytes]));
    for (const it of [entry, streamed]) {
      await checkMethods(it);
      await refused(
        () => makeZipBuffer().addEntry(it),
        () => [...createZipArchiveSync([it])],
        () => text(createZipArchive([it])),
        async () => {
          await using zip = openZip();
          await zip.addEntry(it);
        },
      );
    }
    await checkIterator(entry.contentIterator(), 1);
    for (const key of [Symbol.iterator, Symbol.asyncIterator]) await checkIterator(entry[key](), 2);
    using zip = openZip();
    same((await zip.addEntry(streamed)).contentSync(), bytes);
  },

  async "every method of a statement's iterator"() {
    using db = new Database();
    db.run("pragma busy_timeout = 1");
    const [plain, bound] = [db.query("values (1), (2), (3)"), db.query("values (?), (2), (3)")];
    for (const rows of [plain.iterate(), plain[Symbol.iterator](), bound.iterate(1)]) await checkIterator(rows, 3);
    same(
      bound
        .iterate(7)
        .map(row => row.column1)
        .take(2)
        .toArray(),
      [7, 2],
    );
    assert.throws(() => plain.iterate().throw(new Error("thrown")), /thrown/);
  },

  async "every method of a query"() {
    const { sql, close } = await connectToPostgres();
    const copy = sql`COPY t TO STDOUT`;
    await refused(
      () => copy.readable(),
      () => copy.writable(),
    );
    same(await copy.readable().text(), "row");
    await close();

    await using local = new SQL(":memory:");
    const query = local`select 1 as n`;
    await refused(() => void query.values());
    same([...(await query)], [{ n: 1 }]);
    same([...(await onThread(() => query))], [{ n: 1 }]);
    // These three are the driver's.
    await checkMethods(
      Object.assign(local`select 1`, { reject: null, resolve: null, setText: null }),
      "reject resolve setText",
    );

    const [asValues, unchanged] = await onThread(() => [local`select 1`.values(), local`select 2`]);
    same([...(await asValues), ...(await unchanged.values())], [[1], [2]]);
  },

  async "every method of a subscription"() {
    const { sql, sockets, close } = await connectToPostgres();
    const { promise, resolve } = Promise.withResolvers();
    const subscription = await sql.listen("c", resolve);
    await checkMethods(subscription);
    sockets[0].write("A\0\0\0\x0c\0\0\0\0c\0p\0");
    same(await promise, "p");
    await close();
  },

  async "every method of a Worker"() {
    const worker = startWorker();
    worker.unref();
    worker.on("message", ignore);
    const messages = on(worker, "message");
    await refused(
      () => worker.off("message", ignore),
      () => worker.once("message", assert.fail),
      () => worker.prependOnceListener("message", assert.fail),
      () => worker.removeAllListeners(),
    );
    await checkMethods(messages, "Symbol.asyncIterator");
    const args = { others: ["message", ignore], cpuUsage: [], getHeapSnapshot: [] };
    await checkMethods(worker, "startHeapProfile", args);
    await onThread(() => void worker.on("exit", ignore).off("exit", ignore).removeAllListeners("online"));
    same(worker.listenerCount("message"), 2);
    worker.postMessage("own");
    same((await messages.next()).value, ["own"]);
    await worker.terminate();
    worker.removeAllListeners();
    await checkMethods(worker, "startHeapProfile", args);
  },

  async "every method of a MessagePort"() {
    const { port1 } = new MessageChannel();
    port1.on("event", ignore);
    await checkMethods(port1, "eventNames getMaxListeners listenerCount setMaxListeners", {
      others: ["event", () => {}],
    });
    assert.throws(() => moveMessagePortToContext(port1), { code: "ERR_NOT_IMPLEMENTED" });
    port1.close();
  },

  async "every method of a vm.SourceTextModule"() {
    const module = new vm.SourceTextModule("export default 1");
    await refused(
      () => module.link(ignore),
      () => new vm.SourceTextModule("import 'a'").link(() => module),
    );
    same(module.status, "unlinked");
    // These only find that it has the wrong status.
    await checkMethods(module, "evaluate hasAsyncGraph", { link: [ignore], linkRequests: [[]] });
    await module.link(ignore);
    await checkMethods(module, "instantiate link linkRequests", { link: [ignore] });
  },

  async "every method of events.on() over what is kept to a thread"() {
    const stream = Readable.from([0, 1, 2, 3, 4, 5]);
    await refused(() => on(stream, "end"));
    const chunks = on(stream, "data", { close: ["end"], highWaterMark: 1 });
    await once(stream, "pause");
    await checkIterator(chunks, 6, "Symbol.asyncIterator");

    const target = new EventTarget();
    const events = on(target, "a", { close: ["end"] });
    target.dispatchEvent(new Event("a"));
    await checkMethods(events, "Symbol.asyncIterator");
    await events.return();
    same([getEventListeners(target, "a"), getEventListeners(target, "end")], [[], []]);

    const emitter = new EventEmitter();
    const shared = on(emitter, "a");
    emitter.emit("a", 1);
    same(await onThread(async () => [(await shared.next()).value, (await shared.return()).done]), [[1], true]);
  },

  async "a hash or a cipher is a stream only on its own thread"() {
    for (const make of [
      () => crypto.createHash("md5"),
      () => crypto.createHmac("md5", key),
      () => crypto.createCipheriv("aes-128-ctr", key, key),
    ]) {
      const [stream, expected] = [make(), make()];
      await refused(
        () => pipeline(Readable.from(["x"]), stream),
        () => pipeline(stream, new PassThrough()),
        () => void Readable.from(["x"]).pipe(stream),
      );
      same(await onThread(() => (stream.update("a"), stream.destroyed)), false);
      expected.update("a");
      same(await stream.end("b").toArray(), await expected.end("b").toArray());
    }
  },

  async "send() refuses a handle of another thread"() {
    const server = net.createServer().listen(0, "127.0.0.1");
    const udp = dgram.createSocket("udp4").bind(0, "127.0.0.1");
    await Promise.all([once(server, "listening"), once(udp, "listening")]);
    const client = net.connect(server.address().port, "127.0.0.1");
    const [socket] = await once(server, "connection");
    socket.setTimeout(600_000);
    await onThread(async () => {
      using child = startChild();
      for (const args of [[server], [udp], [socket, { keepOpen: true }], [socket]])
        assert.throws(() => child.send("refused", ...args), ConcurrentAccessError);
      child.send("first");
      same((await once(child, "message"))[0], "first");
    });
    same(
      [socket.timeout, await new Promise(resolve => server.getConnections((_, count) => resolve(count)))],
      [600_000, 1],
    );
    socket.end("own");
    same(await text(client), "own");
    server.close();
    udp.close();
  },

  async "a rejection is captured while another thread handles one"() {
    const emitter = new EventEmitterAsyncResource({ name: "jobs", captureRejections: true });
    const errors = [];
    const { promise, resolve } = Promise.withResolvers();
    const handled = Promise.reject("emitted by the handler");
    handled.catch(ignore);
    emitter.on("job", result => result);
    emitter.on("error", error => {
      if (errors.push(error) > 1) return;
      emitter.emit("job", handled);
      new Thread(() => void emitter.emit("job", Promise.reject("second"))).join();
      setImmediate(resolve);
    });
    emitter.emit("job", Promise.reject("first"));
    await promise;
    same(errors, ["first", "second"]);
  },
};

const cases = {
  async "the heir of a Thread can use what that has left"() {
    const response = await onThread(async () => {
      const [entries, zip, hash] = [openDir()[Symbol.asyncIterator](), openZip(), crypto.createHash("md5")];
      const writer = (await fs.promises.open("file", "w")).writer({ autoClose: true });
      const stream = new PassThrough();
      const chunks = on(stream, "data");
      async function pull(controller) {
        await zip.add("b", bytes);
        await writer.write("own");
        stream.write("chunk");
        controller.enqueue(
          [
            (await Array.fromAsync(entries)).length,
            [...zip.valuesSync()].length,
            await writer.end(),
            hash.end().read().length,
            (await chunks.next()).value,
          ].join(),
        );
        await zip.close();
        controller.close();
      }
      return new Response(new ReadableStream({ pull }, { highWaterMark: 0 }));
    });
    same(await response.text(), "3,2,3,16,chunk");
  },

  async "code that outlives its Thread is told so, by an unhandled rejection"() {
    using db = new Database();
    const iterate = make => async pause => {
      for await (const _ of make()) await pause();
    };
    const use = (make, call) => async pause => {
      const object = await make();
      await pause();
      await call(object);
    };
    await using handles = new AsyncDisposableStack();
    const programs = [
      [
        hasEnded,
        use(
          () => new PassThrough(),
          stream => stream.write("x"),
        ),
      ],
      [
        hasEnded,
        use(
          () => crypto.createHash("md5"),
          hash => pipeline(Readable.from(["x"]), hash),
        ),
      ],
      [hasEnded, use(openZip, zip => zip.add("b", bytes))],
      [
        hasEnded,
        use(
          () => on(new EventTarget(), "a"),
          events => events.return(),
        ),
      ],
      [
        hasEnded,
        use(
          async () => handles.use(await fs.promises.open("file", "w")).writer(),
          writer => writer.write("x"),
        ),
      ],
      [hasEnded, iterate(openDir)],
      [hasEnded, iterate(() => db.query("values (1), (2)").iterate())],
      [
        mayHaveEnded,
        use(
          () => new SQL(":memory:"),
          sql => sql`select 1`,
        ),
      ],
      [
        mayHaveEnded,
        use(
          () => new Database(),
          own => own.run("select 1"),
        ),
      ],
      [
        mayHaveEnded,
        use(
          () => new ReadableStream(),
          stream => stream.getReader(),
        ),
      ],
    ];
    for (const [advice, main] of programs) {
      for (const settle of [resolve => resolve(), resolve => (Bun.gc(true), onThread(resolve))]) {
        const { promise, resolve } = Promise.withResolvers();
        await onThread(() => void main(() => promise));
        const [[{ name, message }]] = await Promise.all([once(process, "unhandledRejection"), settle(resolve)]);
        same([name, message.slice(-advice.length)], ["ConcurrentAccessError", advice]);
      }
    }
  },

  async "close() of a FileHandle waits for a writer only while its thread is alive"() {
    for (const autoClose of [false, true]) {
      const handle = await fs.promises.open("file", "w");
      const response = await onThread(async () => {
        const writer = handle.writer({ autoClose });
        await writer.write("left");
        return new Response(new ReadableStream({ pull: () => writer.end() }, { highWaterMark: 0 }));
      });
      await handle.close();
      same([handle.fd, fs.readFileSync("file", "utf8")], [-1, "left"]);
      await assert.rejects(response.text(), { code: "ERR_INVALID_STATE" });
    }
    await onThread(async () => {
      const handle = await fs.promises.open("file", "w");
      const writer = handle.writer();
      await writer.write("a");
      const [closed] = await onThread(() => [handle.close()]);
      await writer.write("b");
      same([await writer.end(), await closed, fs.readFileSync("file", "utf8")], [2, undefined, "ab"]);
    });
  },

  async "every method of the iterator of console"() {
    const lines = console[Symbol.asyncIterator]();
    await refused(() => console[Symbol.asyncIterator]());
    await checkIterator(lines, 3);
  },

  async "only the reader of stdin can pipe it"() {
    const own = new PassThrough();
    await refused(() => void process.stdin.pipe(own));
    process.stdin.pipe(own);
    const listeners = process.stdin.listenerCount("close");
    new Thread(() => {
      assert.throws(() => pipelineWithCallback(process.stdin, new PassThrough(), assert.fail), ConcurrentAccessError);
      assert.throws(() => process.stdin.pipe(new PassThrough()), ConcurrentAccessError);
      assert.throws(() => process.stdin.unpipe(own), ConcurrentAccessError);
    }).join();
    same([process.stdin._readableState.pipes.length, process.stdin.listenerCount("close")], [1, listeners]);
    same(await text(own), "a\nb\nc");
  },

  async "every method of a cluster worker"() {
    if (cluster.isWorker) {
      const told = once(process, "message");
      await checkMethods(cluster.worker, "isConnected isDead send", { send: ["checked"] });
      await told;
      return void cluster.worker.disconnect();
    }
    cluster.setupPrimary({ stdio: ["ignore", "ignore", 2, "ipc"] });
    const worker = cluster.fork();
    const exited = once(worker, "exit");
    same((await Promise.race([once(worker, "message"), exited]))[0], "checked");
    await checkMethods(worker, "isDead", { send: ["refused"] });
    same(worker.exitedAfterDisconnect, undefined);
    worker.send("disconnect");
    same(await exited, [0, null]);
  },

  async "every method of an inspector session"() {
    const session = new inspector.Session();
    // It only finds that this is no Worker.
    await checkMethods(session, "connectToMainThread");
    session.connect();
    session.disconnect();
  },

  async "a Console ignores the error of stdout while another thread logs"() {
    const logger = new Console(process.stdout);
    const { write } = process.stdout;
    for (const schedule of [emit => emit(), process.nextTick]) {
      let fail;
      process.stdout.write = (_, callback) => (fail = callback);
      logger.log("fails");
      process.stdout.once(errorMonitor, () => new Thread(() => logger.log("meanwhile")).join());
      const error = new Error("EPIPE");
      fail(error);
      schedule(() => process.stdout.emit("error", error));
      await new Promise(setImmediate);
      same(process.stdout.listenerCount("error"), 0);
    }
    new PassThrough().pipe(process.stdout);
    process.stdout.write = (_, callback) => callback(new Error("EPIPE"));
    logger.log("fails");
    assert.throws(() => process.stdout.emit("error", new Error("of the pipe")), /of the pipe/);
    process.stdout.write = write;
  },
};

const name = process.argv[2];
if (!isMainThread) {
  parentPort.on("message", message => parentPort.postMessage(message));
} else if (name === "list") {
  console.log(Object.keys({ ...casesOfAnyOwner, ...cases }).join("\n"));
} else if (name === "outlive") {
  process.on("warning", ignore);
  const { promise, resolve } = Promise.withResolvers();
  async function main() {
    const stream = new PassThrough();
    await promise;
    new Console(stream).log("dropped");
    stream.end();
  }
  await onThread(() => void main());
  resolve();
} else if (name === "child") {
  process.on("message", message => process.send(message));
} else {
  await (cases[name] ?? casesOfAnyOwner[name])();
  if (name in casesOfAnyOwner) await onThread(casesOfAnyOwner[name]);
  console.log("ok");
}
