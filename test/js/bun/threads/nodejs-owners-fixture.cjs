// `nodejs-owners-fixture.cjs <scene> <owner>` calls every method of the live objects of a scene, and every adapter that takes one,
// on another thread. Each call has to be refused or listed here. None may change anything, and the owner then finishes the exchange.
process.removeAllListeners("warning");
const assert = require("node:assert");
const dgram = require("node:dgram");
const EventEmitter = require("node:events");
const http = require("node:http");
const http2 = require("node:http2");
const https = require("node:https");
const net = require("node:net");
const readline = require("node:readline");
const Stream = require("node:stream");
const { text } = require("node:stream/consumers");
const tls = require("node:tls");
const { types } = require("node:util");
const zlib = require("node:zlib");
const WebSocket = require("ws");

const { once } = EventEmitter;
const { PassThrough, Readable, Writable } = Stream;
const { pipeline } = Stream.promises;
const credentials = JSON.parse(process.env.TLS_OPTIONS);
const host = "127.0.0.1";
const noop = () => {};
const same = assert.deepStrictEqual;
const listen = async server => (await once(server.listen(0, host), "listening"), server.address().port);
const close = emitter => Promise.all([once(emitter, "close"), emitter.close()]);
const textOfBatches = async batches => Buffer.concat((await Array.fromAsync(batches)).flat()).toString();

async function* throughGenerator(source) {
  for await (const chunk of source) yield chunk;
}

const changesNothing =
  /^(get(Raw)?Header(s|Names)?|hasHeader|isPaused|address|getConnections|getSendQueue\w+|getPrompt|getCursorPos|getsockname|enableTrace|priority|should\w+)$/;
// Listeners are shared, and a server that is not listening has no thread. The rest is tried as an adapter.
const isNotTried =
  /^(_(?!implicitHeader).*|constructor|emit|eventNames|on|off|(add|remove|prepend)(Event)?Listener|listen|pipe|compose|map|filter|flatMap|take|drop|iterator)$/;

// For what checks its arguments first.
const argumentsOf = {
  write: ["x"],
  setTimeout: [1e6],
  every: [noop],
  find: [noop],
  forEach: [noop],
  reduce: [noop],
  some: [noop],
  params: [1, 0, noop],
  exportKeyingMaterial: [8, "label"],
  setMaxSendFragment: [600],
  addContext: ["a.test", credentials],
  setSecureContext: [credentials],
  setTicketKeys: [Buffer.alloc(48)],
};

const addAbortSignal = stream => Stream.addAbortSignal(new AbortController().signal, stream);
const ofReadable = {
  on: stream => stream.on("data", noop),
  once: stream => stream.once("readable", noop),
  pipe: stream => stream.pipe(new PassThrough()),
  pipeline: stream => pipeline(stream, new PassThrough()),
  compose: stream => stream.compose(new PassThrough()),
  map: stream => stream.map(noop).toArray(),
  take: stream => stream.take(1).toArray(),
  iterator: stream => stream.iterator().next(),
  "Readable.from": stream => Readable.from(stream).toArray(),
  "Readable.wrap": stream => Readable.wrap(stream),
  "stream.destroy": stream => Stream.destroy(stream),
  addAbortSignal,
  emitKeypressEvents: stream => readline.emitKeypressEvents(stream),
  text,
};
const ofWritable = {
  pipe: stream => new PassThrough().pipe(stream),
  "legacy pipe": stream => new Stream().pipe(stream),
  pipeline: stream => pipeline(["x"], stream),
  "stream.destroy": stream => Stream.destroy(stream),
  addAbortSignal,
  question(output) {
    const lines = readline.createInterface({ input: new PassThrough(), output });
    try {
      lines.question("?", assert.fail);
    } finally {
      lines.write("a line\n");
    }
  },
  Readline: stream => new readline.promises.Readline(stream),
};
const ofSocket = {
  "http.Server": socket => http.createServer().emit("connection", socket),
  assignSocket: socket => new http.ServerResponse({}).assignSocket(socket),
  Http2Server: socket => http2.createServer().emit("connection", socket),
  "http2.connect": socket => http2.connect("http://localhost", { createConnection: () => socket }),
  "tls.Server": socket => tls.createServer(credentials).emit("connection", socket),
  handleUpgrade: socket => new WebSocket.Server({ noServer: true }).handleUpgrade({ headers: {} }, socket),
};

function* callsOf(object) {
  if (typeof object === "function") return yield ["()", object];
  const seen = new Set();
  const shared = [null, Object.prototype, EventEmitter.prototype];
  for (let holder = object; !shared.includes(holder); holder = Object.getPrototypeOf(holder)) {
    for (const key of Reflect.ownKeys(holder)) {
      const isPublic =
        typeof key === "string" ? !isNotTried.test(key) : key === Symbol.dispose || key === Symbol.asyncDispose;
      if (!isPublic || seen.has(key)) continue;
      seen.add(key);
      const value = types.isGeneratorObject(object) ? object[key] : Object.getOwnPropertyDescriptor(holder, key).value;
      if (typeof value === "function") yield [String(key), () => object[key](...(argumentsOf[key] ?? []))];
    }
  }
  const adapters = [
    object instanceof Readable && ofReadable,
    object instanceof Stream && object.write && ofWritable,
    object instanceof net.Socket && ofSocket,
    object instanceof WebSocket && { createWebSocketStream: WebSocket.createWebSocketStream },
  ];
  for (const [name, adapt] of adapters.flatMap(table => Object.entries(table || {})))
    yield [`given to ${name}`, () => adapt(object)];
}

function stateOf(object, path = "", depth = 2, state = new Map()) {
  for (const key of Reflect.ownKeys(object)) {
    const { value } = Object.getOwnPropertyDescriptor(object, key);
    const name = `${path}.${key.description ?? key}`;
    state.set(name, value);
    if (depth > 1 && value && typeof value === "object" && !types.isProxy(value) && !ArrayBuffer.isView(value))
      stateOf(value, name, depth - 1, state);
  }
  return state;
}

/** The owner is blocked meanwhile, so that any change is the other thread's. `accepted` has more calls that need no refusal. */
async function sweep(objects, accepted = /^$/) {
  const problems = [];
  await new Thread(async () => {
    for (const [label, object] of Object.entries(objects)) {
      const calls = [...callsOf(object)];
      assert(calls.length > 0, label);
      let before = stateOf(object);
      for (const [name, call] of calls) {
        let outcome = "is not refused";
        (async () => call())().catch(error => (outcome = error));
        await new Promise(setImmediate);
        if (
          !(outcome instanceof ConcurrentAccessError) &&
          !changesNothing.test(name) &&
          !accepted.test(`${label}.${name}`)
        )
          problems.push(`${label} ${name}: ${outcome}`);
        const after = stateOf(object);
        const changed = [...new Map([...before, ...after]).keys()].filter(
          key => !Object.is(before.get(key), after.get(key)),
        );
        if (changed.length > 0) problems.push(`${label} ${name}: changes ${changed.slice(0, 3)}`);
        before = after;
      }
    }
    if (problems.length === 0) return;
    console.error(problems.join("\n"));
    process.exit(1);
  }).join();
}

async function ofSockets(module, event) {
  const server = module.createServer({ ...credentials, allowHalfOpen: true });
  const client = module.connect({ host, port: await listen(server), ca: credentials.cert });
  const [[socket]] = await Promise.all([once(server, event + "ion"), once(client, event)]);
  await sweep({ client, server });
  const received = [];
  socket.on("data", chunk => received.push(chunk)).on("end", () => socket.end(Buffer.concat(received)));
  same(await text(client.end("ab")), "ab");
  await close(server);
}

async function ofHttp(module) {
  const server = module.createServer(module === https ? credentials : {}).setTimeout(1e6);
  const request = module.request({
    host,
    port: await listen(server),
    method: "POST",
    ca: credentials.cert,
    agent: false,
  });
  request.write("a");
  const [req, res] = await once(server, "request");
  const body = req[Symbol.asyncIterator]();
  same(String((await body.next()).value), "a");
  await sweep(
    { server, socket: req.socket, prependListener: () => req.socket.prependListener("data", noop) },
    /server.setTimeout|socket.(setEncoding|resetAndDestroy)/,
  );
  if (module === http) await sweep({ request, req, res, body });
  res.write("1");
  const [response] = await once(request.end("b"), "response");
  if (module === http) await sweep({ response, res });
  res.end(`${await text(body)} ${req.socket.remoteAddress}`);
  same([response.statusCode, await text(response)], [200, "1b " + host]);
  if (module === https) same(server.getTicketKeys().length, 48);
  await close(server);
}

async function ofHttp2(event, use) {
  const server = http2.createServer();
  const session = http2.connect(`http://${host}:${await listen(server)}`);
  const request = session.request({ ":method": "POST" }).on("aborted", assert.fail);
  request.write("a");
  const [from, to] = await use(await once(server, event), { request, session });
  from.on("aborted", assert.fail).pipe(to);
  const [headers] = await once(request.end("b"), "response");
  same([headers[":status"], await text(request)], [200, "ab"]);
  await Promise.all([close(session), close(server)]);
}

const rounds = Number(process.env.ROUNDS ?? 1);
const denial = new Error("denied");
const hasEnded = /^ConcurrentAccessError: The thread of this socket ended before the callback was called/;
const callElsewhere = (callback, ...args) => void new Thread(callback, ...args).join();
const answerLater = (callback, ...args) => void setImmediate(() => new Thread(callback, ...args));
const found = ({ all }) => (all ? [null, [{ address: host, family: 4 }]] : [null, host, 4]);

/** "connected", or the error. */
function outcomeOf(client, event) {
  const outcome = new Promise(resolve => client.on("error", resolve).on(event, () => resolve("connected")));
  return outcome.finally(() => client.destroy());
}

const shakeHands = options =>
  outcomeOf(tls.connect({ host, servername: "localhost", ca: credentials.cert, ...options }), "secureConnect");

function serversWith(SNICallback) {
  const options = { ...credentials, SNICallback };
  const wrapper = net.createServer(socket => {
    const secure = new tls.TLSSocket(socket.on("error", noop), { isServer: true, ...options });
    secure.on("error", () => secure.destroy()).resume();
  });
  return [
    tls.createServer(options, peer => peer.on("error", noop).resume()),
    https.createServer(options),
    http2.createSecureServer({ ...options, allowHTTP1: true }),
    wrapper,
  ];
}

/** The argument of `work` resolves once its Thread has ended. */
async function expectCutOff(what, work) {
  const warned = once(process, "warning");
  const { promise, resolve } = Promise.withResolvers();
  const [done] = await new Thread(() => [work(promise)]).asyncJoin();
  resolve();
  await done;
  assert.match((await warned)[0].message, new RegExp(`^${what}.* was cut off`));
}

const scenes = {
  async stream() {
    const [stream, gzip] = [new PassThrough(), zlib.createGzip()];
    const unused = stream[Symbol.asyncIterator]();
    stream.write("a");
    await sweep({ stream, gzip, unused, "close(callback)": () => gzip.close(assert.fail) });
    stream.end("b");
    same(await pipeline(unused, gzip, zlib.createGunzip(), text), "ab");
  },

  async destroyedStream() {
    const streams = { readable: new Readable().destroy(), writable: new Writable().destroy() };
    await sweep(streams, /given to (stream.destroy|compose)|^\w+\.(destroy|push)$/);
    for (const stream of Object.values(streams))
      await assert.rejects(stream[Symbol.asyncDispose](), { code: "ERR_STREAM_PREMATURE_CLOSE" });
  },

  async webStream() {
    for (const stream of [new ReadableStream(), new WritableStream()]) {
      await new Thread(() => {
        const { signal } = new AbortController();
        assert.throws(() => Stream.addAbortSignal(signal, stream), ConcurrentAccessError);
        same(EventEmitter.getEventListeners(signal, "abort"), []);
      }).asyncJoin();
    }
  },

  async refusedCleanup() {
    for (const wrap of [stream => stream, stream => stream.map(chunk => chunk), throughGenerator]) {
      const file = require("node:fs").createReadStream(process.execPath).on("error", noop);
      const closed = new Promise(resolve => file.on("close", resolve));
      const chunks = wrap(file)[Symbol.asyncIterator]();
      await chunks.next();
      await assert.rejects(new Thread(async () => chunks.return()).asyncJoin(), ConcurrentAccessError);
      assert(!file.destroyed);
      await (wrap === throughGenerator ? file.destroy() : chunks.return());
      await closed;
    }
  },

  async methodsOfIterator() {
    const chunks = Readable.from(["a", "b", "c"])[Symbol.asyncIterator]();
    same([chunks.next, Object.keys(chunks)], [throughGenerator.prototype.next, ["stream"]]);
    const next = new Thread(() => chunks.next).join();
    same((await next.call(chunks)).value, "a");
    const loop = new Thread(async () => {
      for await (const _ of chunks);
    });
    await assert.rejects(loop.asyncJoin(), ConcurrentAccessError);
    chunks.return = undefined;
    for await (const _ of chunks) break;
    same(await Array.fromAsync(chunks), ["c"]);
  },

  async iteratorOfFailedStream() {
    for (const isStarted of [false, true]) {
      const stream = new PassThrough().on("error", noop);
      const chunks = stream[Symbol.asyncIterator]();
      stream.write("a");
      if (isStarted) await chunks.next();
      await new Promise(resolve => stream.destroy(denial).on("close", resolve));
      await sweep({ chunks });
      await assert.rejects(Array.fromAsync(chunks), denial);
    }
  },

  async endOfStreamOfPackage() {
    const box = { stream: null, emitted: 0, isDone: false };
    const emitter = new Thread(() => {
      while (!Atomics.load(box, "isDone")) if (Atomics.exchange(box, "stream", null)?.emit("end")) Atomics.add(box, "emitted", 1);
    });
    let waiting = 0;
    const errors = [];
    for (let i = 1, end = Date.now() + 1000; i <= 5000 && Date.now() < end; i++) {
      const stream = Object.assign(new Stream(), { readable: true, _readableState: {} });
      stream.read = () => {
        stream.read = () => null;
        Atomics.store(box, "stream", stream);
        for (let turns = i % 40; turns > 0; turns--) Atomics.load(box, "isDone");
        return null;
      };
      waiting++;
      Stream.pipeline(stream, text, error => (error && errors.push(error), waiting--));
      while (Atomics.load(box, "emitted") < i) await new Promise(setImmediate);
    }
    Atomics.store(box, "isDone", true);
    await emitter.asyncJoin();
    for (const end = Date.now() + 2000; waiting > 0 && Date.now() < end; ) await new Promise(setImmediate);
    same([waiting, errors], [0, []]);
  },

  async readlineOfEndedThread() {
    const [lines, all, endsWhenRead] = await new Thread(() => {
      const input = new PassThrough();
      const lines = readline.createInterface(input);
      const all = Array.fromAsync(lines);
      input.write("1\n");
      const pull = controller => (input.end("2\n3\n"), controller.close());
      return [lines, all, new Response(new ReadableStream({ pull }, { highWaterMark: 0 }))];
    }).asyncJoin();
    assert.throws(() => lines.close(), ConcurrentAccessError);
    await endsWhenRead.text();
    same(await all, ["1", "2", "3"]);
    lines.close();
  },

  async linesOfThreadWithoutEventLoop() {
    await new Thread(() => {
      const lines = readline.createInterface(new Readable({ read: noop }))[Symbol.asyncIterator]();
      assert.throws(() => new Thread(() => void lines.next()).join(), ConcurrentAccessError);
    }).asyncJoin();
  },

  async readlineOfStreamOfPackage() {
    const input = Object.assign(new EventEmitter(), { pause: noop, resume: noop });
    const lines = readline.createInterface(input)[Symbol.asyncIterator]();
    callElsewhere(() => input.emit("data", Buffer.alloc(2 * 1100, "a\n")));
    assert.throws(() => callElsewhere(() => lines.next()), ConcurrentAccessError);
    for (let i = 0; i < 1100; i++) same((await lines.next()).value, "a");
    callElsewhere(() => input.emit("end"));
    assert((await lines.next()).done);

    for (const terminal of [false, true]) {
      const answer = readline.promises.createInterface({ input, terminal }).question("?");
      callElsewhere(() => input.emit("data", "a\n"));
      same(await answer, "a");
    }
  },

  async callbackOfCreateConnection() {
    const createConnection = (_, answer) =>
      void setImmediate(() => {
        assert.throws(() => callElsewhere(answer, new Error("refused")), ConcurrentAccessError);
        answer(denial);
        callElsewhere(answer, new Error("ignored"));
      });
    for (const options of [{ createConnection }, { agent: Object.assign(new http.Agent(), { createConnection }) }])
      same(await once(http.get({ host, ...options }), "error"), [denial]);

    let answer;
    const agent = Object.assign(new http.Agent(), { createConnection: (_, callback) => void (answer = callback) });
    agent.createSocket = (...args) => callElsewhere(() => http.Agent.prototype.createSocket.apply(agent, args));
    const failed = once(http.get({ host, agent }), "error");
    answer(denial);
    same(await failed, [denial]);
  },

  async queuedRequestThatIsRetried() {
    const server = http.createServer((_, res) => res.end(Buffer.alloc(1e6)));
    const options = { host, port: await listen(server), agent: new http.Agent({ maxSockets: 1 }) };
    const retry = () => http.get(options).on("error", () => require("node:fs").stat(".", retry));
    await expectCutOff("A request", () => (http.get(options, noop).on("error", noop), retry()));
    options.agent.destroy();
    await close(server);
  },

  async queuedRequestsThatTheEndOfTheirThreadServes() {
    process.on("warning", assert.ifError);
    const servers = [1, 2].map(() => http.createServer((req, res) => req.url === "/poll" || res.end()));
    const [port, otherPort] = await Promise.all(servers.map(listen));
    // Its answer is a task, with which a Thread that has begun to end goes on.
    const lookup = (_, options, answer) => require("node:fs").stat(".", () => answer(...found(options)));
    const get = (agent, options) => http.get({ host: "a.test", port, lookup, agent, ...options });
    const statusOf = async request => {
      const [response] = await once(request, "response");
      await once(response.resume(), "close");
      return response.statusCode;
    };
    const unrefWhenConnected = socket => socket.on("connect", socket.unref).on("error", noop);
    for (const [limit, work] of [
      [{ maxSockets: 1 }, agent => (get(agent, { path: "/poll" }).on("socket", unrefWhenConnected), statusOf(get(agent)))],
      [{ maxTotalSockets: 1, keepAlive: true }, async agent => (await statusOf(get(agent)), statusOf(get(agent, { port: otherPort })))],
    ]) {
      const [status] = await new Thread(() => [work(new http.Agent(limit))]).asyncJoin();
      same(await status, 200);
    }
    await Promise.all(servers.map(close));
  },

  async queuedRequestsAreCollected() {
    const requests = Array.from({ length: 50 }, () => {
      const agent = Object.assign(new http.Agent({ maxSockets: 1 }), { createConnection: () => new PassThrough() });
      http.request({ agent });
      return new WeakRef(http.request({ agent }).destroy());
    });
    await new Promise(setImmediate);
    Bun.gc(true);
    assert(requests.filter(request => request.deref()).length < 25);
  },

  async queuedRequestsThatAreWrapped() {
    process.on("warning", assert.ifError);
    class Agent extends http.Agent {
      addRequest(request, options) {
        super.addRequest({ __proto__: request, onSocket: socket => request.onSocket(socket) }, options);
      }
    }
    const server = http.createServer((_, res) => res.end());
    const options = { host, port: await listen(server), agent: new Agent({ maxSockets: 1 }) };
    await new Thread(() => Promise.all([1, 2].map(() => once(http.get(options), "close")))).asyncJoin();
    await close(server);
  },

  async queuedRequestsThatAreSent() {
    process.on("warning", assert.ifError);
    const server = http.createServer((_, res) => res.end());
    const port = await listen(server);
    for (const keepAlive of [false, true]) {
      for (const isAwaited of [false, true]) {
        const lookup = (_, options, answer) => (isAwaited ? answerLater : setImmediate)(answer, ...found(options));
        const options = { host: "a.test", port, lookup, agent: new http.Agent({ keepAlive, maxSockets: 1 }) };
        let statuses;
        await new Thread(() => {
          statuses = Promise.all([1, 2, 3].map(async () => (await once(http.get(options), "response"))[0].resume().statusCode));
          if (isAwaited) return statuses;
        }).asyncJoin();
        same(await statuses, [200, 200, 200]);
      }
    }
    await close(server);
  },

  async warningsOfWorkThatIsCutOff() {
    const warnings = [];
    process.on("warning", ({ code, message }) => warnings.push(`${Thread.current.id} ${code} ${message}`));
    const peers = [];
    const serve = use => net.createServer(peer => (peers.push(peer), use(peer.on("error", noop))));
    const servers = [
      serve(peer => peer.write("HTTP/1.1 200 OK\r\n\r\n" + Buffer.alloc(1e6, "a"))),
      serve(peer => peer.end()),
    ];
    const [sends, ends] = await Promise.all(servers.map(listen));
    const connect = (port, options) => net.connect({ host, port, ...options }).on("error", noop);
    const halfOpen = () => connect(ends, { allowHalfOpen: true }).resume();
    const closeOf = socket => new Promise(resolve => socket.on("close", resolve));
    const lookUp = later => connect(ends, { host: "a.test", lookup: (_, it, answer) => later.then(() => answer(...found(it))) });
    const agent = new http.Agent({ maxSockets: 1, lookup: noop });
    const get = options => http.get({ host: "a.test", agent, ...options }).on("error", noop);
    const begin = use => new Bun.SQL(":memory:").begin(use).catch(noop);

    // `later` resolves once the Thread has ended.
    async function warningsOf(work) {
      const { promise, resolve } = Promise.withResolvers();
      const [done] = await new Thread(() => [work(promise)]).asyncJoin();
      resolve();
      await done;
      await new Promise(setImmediate);
      return warnings.splice(0);
    }
    for (const work of [
      () => connect(sends),
      () => connect(sends).on("data", noop).pause().unref(),
      () => http.get({ host, port: sends }, noop),
      halfOpen,
      () => pipeline(halfOpen(), new PassThrough().resume()),
      () => new PassThrough().pipe(halfOpen().on("end", net.Socket.prototype.unref)),
      later => closeOf(lookUp(later).unref()),
      later => lookUp(later).destroy(),
      () => (get(), get().destroy()),
      () => (get(), get({ signal: AbortSignal.abort() })),
      () => begin(noop),
    ])
      same(await warningsOf(work), [], String(work));

    for (const [what, work] of [
      ["A paused connection", () => connect(sends).on("data", noop).pause()],
      ["A half-open connection", () => new PassThrough().pipe(halfOpen())],
      ["A connection that was waiting for its lookup", later => closeOf(lookUp(later))],
      ["A request that was waiting for a socket", () => (get(), get(), get().destroy().destroy())],
      ["An SQL transaction", later => begin(() => later)],
    ]) {
      const seen = once(process, "warning");
      same(await warningsOf(async later => (await work(later), seen)), [
        `0 ECONNRESET ${what} was cut off because its thread has ended. Return or await the promise of that work in the thread's function`,
      ]);
      same(await warningsOf(work), [], what);
    }
    agent.destroy();
    for (const peer of peers) peer.destroy();
    await Promise.all(servers.map(close));
  },

  async warningOfTransactionThatReturnsQueries() {
    await expectCutOff("An SQL transaction", later => new Bun.SQL(":memory:").begin(async sql => [sql`select 1`, await later]).catch(noop));
  },

  async warningOfSavepoint() {
    await expectCutOff("An SQL transaction", later => new Bun.SQL(":memory:").begin(sql => sql.savepoint(() => later)).catch(noop));
  },

  async warningOfRequestBehindUnrefedSocket() {
    const options = { host: "a.test", agent: new http.Agent({ maxSockets: 1, lookup: noop }) };
    const get = () => http.get(options).on("socket", socket => socket.unref());
    await expectCutOff("A request", () => (get(), get()));
  },

  async warningOfRequestThatGetsItsSocketTooLate() {
    const server = http.createServer(noop);
    let lookups = 0;
    const lookup = (_, options, answer) => setTimeout(answer, lookups++ === 0 ? 0 : 1e6, ...found(options));
    const options = { host: "a.test", port: await listen(server), agent: new http.Agent({ maxSockets: 1, lookup }) };
    await expectCutOff("A request", () => (http.get(options).on("socket", socket => socket.on("connect", socket.unref)), http.get(options)));
    await close(server);
  },

  async warningOfRequestIsPostedOnce() {
    const options = { host: "a.test", agent: new http.Agent({ maxSockets: 1, lookup: noop }) };
    const queue = () => void (http.get(options), http.get(options));
    await expectCutOff("A request", queue);
    process.on("warning", warning => same(warning.message, undefined));
    for (let i = 0; i < 3; i++) await new Thread(queue).asyncJoin();
  },

  async closingSessionOfAnotherThread() {
    const server = http2.createServer();
    await listen(server);
    const session = once(server, "session");
    await new Thread(async () => {
      server.emit("connection", new Stream.Duplex({ read: noop, write: noop }));
      (await session)[0].close();
    }).asyncJoin();
    await close(server);
  },

  async mockOfMessage() {
    const mock = Object.create(http.OutgoingMessage.prototype);
    callElsewhere(() => mock.addTrailers({ a: "b" }));
    same(mock._trailer, "a: b\r\n");
  },

  async tlsServerNamesAlternative() {
    const server = tls.createServer(credentials);
    assert.throws(() => callElsewhere(() => server.setSecureContext(credentials)), {
      message: /^A TLS server can only be used by the thread that created it\. Create the server on this thread/,
    });
  },

  async net() {
    await ofSockets(net, "connect");

    const server = net.createServer(socket => socket.end("ab"));
    const { promise, resolve } = Promise.withResolvers();
    let reads = 0;
    const onread = { buffer: Buffer.alloc(1), callback: () => (resolve(), ++reads > 1) };
    const paused = net.connect({ host, port: await listen(server), onread });
    await promise;
    await sweep({ paused });
    await Promise.all([once(paused.resume(), "close"), close(server)]);
    same(reads, 2);
  },

  async tls() {
    await ofSockets(tls, "secureConnect");
  },

  async http() {
    await ofHttp(http);
  },

  async https() {
    await ofHttp(https);
  },

  async http2() {
    await ofHttp2("stream", async ([stream], ofClient) => {
      await sweep({ ...ofClient, stream, serverSession: stream.session });
      stream.respond();
      return [stream, stream];
    });
  },

  async http2Compat() {
    await ofHttp2("request", async ([req, res]) => (await sweep({ req, res }), [req, res]));
  },

  async dgram() {
    const [sender, receiver] = [dgram.createSocket("udp4"), dgram.createSocket("udp4")];
    await once(receiver.bind(0, host), "listening");
    await sweep({ sender, receiver });
    sender.send("a", receiver.address().port, host);
    same(String((await once(receiver, "message"))[0]), "a");
    await Promise.all([close(sender), close(receiver)]);
  },

  async ws() {
    const server = new WebSocket.Server({ port: 0, host });
    await once(server, "listening");
    const client = new WebSocket(`ws://${host}:${server.address().port}`);
    const [[socket]] = await Promise.all([once(server, "connection"), once(client, "open")]);
    await sweep({ client, socket, "server.close": () => server.close() });
    client.send("a");
    same(String((await once(socket, "message"))[0]), "a");
    await Promise.all([close(client), close(server)]);
  },

  async readline() {
    for (const { createInterface } of [readline, readline.promises]) {
      for (const terminal of [false, true]) {
        const input = new PassThrough();
        const lines = createInterface({ input, output: new PassThrough(), terminal });
        await sweep({ lines }, /lines.resume/);
        callElsewhere(() => lines.resume());
        await sweep({ paused: lines.pause() }, /paused.pause/);
        callElsewhere(() => lines.pause());
        input.end("a\nb\n");
        same(await Array.fromAsync(lines.resume()), ["a", "b"]);
      }
    }
    const output = new PassThrough();
    const cursor = new readline.promises.Readline(output).cursorTo(0);
    await sweep({ cursor });
    await cursor.commit();
    same(await text(output.end()), "\x1b[1G");
  },

  async undici() {
    const server = http.createServer((_, response) => response.end("ab"));
    const { body } = await require("undici").request(`http://${host}:${await listen(server)}`);
    await sweep({ dump: () => body.dump() });
    same(await new Thread(() => body.text()).asyncJoin(), "ab");
    await close(server);
  },

  async quic() {
    const quic = require("node:quic");
    const accepted = Promise.withResolvers();
    const identity = {
      keys: [require("node:crypto").createPrivateKey(credentials.key)],
      certs: [Buffer.from(credentials.cert)],
    };
    const server = await quic.listen(session => void (session.onstream = accepted.resolve), {
      sni: { "*": identity },
      alpn: "test",
      endpoint: { address: host + ":0" },
    });
    const endpoint = new quic.QuicEndpoint();
    const connect = () => quic.connect(address, { endpoint, alpn: "test", verifyPeer: "manual" });
    const { address } = server;
    const session = await connect();
    const request = await session.createBidirectionalStream();
    const { writer } = request;
    await request.opened;
    await writer.write("a");
    const stream = await accepted.promise;
    const batches = stream[Symbol.asyncIterator]();
    await sweep({ server, session, stream, writer, batches, connect, "for await": () => textOfBatches(request) });
    await writer.write("b");
    await writer.end();
    stream.setBody(await textOfBatches(batches));
    same(await textOfBatches(request), "ab");
    await session.close();
    await Promise.all([endpoint.close(), server.close()]);
  },

  async callbacks() {
    const construct = callback => void sweep({ callback }).then(() => callback());
    await pipeline(["a"], new Writable({ construct, write: (_, __, done) => done() }));
  },

  async lookupOfDgram() {
    const socket = dgram.createSocket({ type: "udp4", lookup: (_, __, callback) => answerLater(callback, null, host, 4) });
    await once(socket.bind(0), "listening");
    socket.send("a", socket.address().port, "a.test");
    same(String((await once(socket, "message"))[0]), "a");
    await new Promise(resolve => socket.connect(socket.address().port, "a.test", resolve));
    await close(socket);

    require("node:dns").lookup = (_, __, callback) => answerLater(callback, new Error("not found"));
    const unbound = dgram.createSocket("udp4").bind(0, "a.test");
    const [{ message }, origin] = await once(process, "uncaughtException");
    same([message, origin], ["not found", "uncaughtException"]);
    await close(unbound);
  },

  async lookupAndSNI() {
    const server = tls.createServer({ ...credentials, SNICallback: (_, callback) => answerLater(callback) }, peer =>
      peer.end("a"),
    );
    const port = await listen(server);
    const lookup = (_, { all }, callback) =>
      answerLater(callback, null, ...(all ? [[{ address: host, family: 4 }]] : [host, 4]));
    for (const autoSelectFamily of [false, true]) {
      const client = tls.connect({
        host: "localhost",
        servername: "localhost",
        port,
        ca: credentials.cert,
        lookup,
        autoSelectFamily,
      });
      let lookups = 0;
      same([await text(client.on("lookup", () => lookups++)), lookups], ["a", 1]);
    }
    await close(server);

    let late;
    await new Thread(
      () => void net.connect({ host: "a.test", port, lookup: (_, __, callback) => (late = callback) }).destroy(),
    ).asyncJoin();
    late(new Error("ignored"));
  },

  async firstAnswerOfSNI() {
    const orders = [
      [false, answer => (callElsewhere(answer, denial), answer(null))],
      [false, answer => (answer(denial), callElsewhere(answer, null))],
      [true, answer => (callElsewhere(answer, null), answer(denial))],
      [false, answer => callElsewhere(() => answer(null, Thread.restrict({})))],
    ];
    let respond;
    for (const server of serversWith((_, answer) => respond(answer))) {
      const port = await listen(server);
      for (let round = 0; round < rounds; round++) {
        for (const [connects, order] of orders) {
          for (respond of [order, answer => setImmediate(order, answer)])
            same((await shakeHands({ port })) === "connected", connects, String(order));
        }
      }
      await close(server);
    }
  },

  async denialWhileSNICallbackReturns() {
    const box = { answer: null, isDone: false };
    const denier = new Thread(() => {
      while (!Atomics.load(box, "isDone")) Atomics.exchange(box, "answer", null)?.("denied");
    });
    function SNICallback(_, answer) {
      Atomics.store(box, "answer", answer);
      for (let turns = Math.random() * 30; turns > 0; turns--) Atomics.load(box, "isDone");
    }
    try {
      for (const server of serversWith(SNICallback)) {
        const port = await listen(server);
        for (let i = 0; i < 20 * rounds; i++) assert.notStrictEqual(await shakeHands({ port }), "connected");
        await close(server);
      }
    } finally {
      Atomics.store(box, "isDone", true);
      denier.join();
    }
  },

  async answerOfSNIForEndedThread() {
    let answer;
    const [outcome] = await new Thread(async () => {
      const asked = Promise.withResolvers();
      const [near, far] = Stream.duplexPair();
      const SNICallback = (_, callback) => asked.resolve(callback);
      const secure = new tls.TLSSocket(far, { isServer: true, ...credentials, SNICallback });
      const outcome = new Promise(resolve => secure.on("error", resolve).on("close", resolve).on("secure", () => resolve("completed")));
            shakeHands({ socket: near });
      answer = await asked.promise;
      return [outcome];
    }).asyncJoin();
    answer(null);
    same(String(await outcome), "Error: socket hang up");
  },

  async denialOfLookup() {
    let accepted = 0;
    const server = net.createServer(peer => (accepted++, peer.destroy()));
    const port = await listen(server);
    const udp = dgram.createSocket("udp4");
    await once(udp.bind(0, host), "listening");
    const message = once(udp, "message");
    const orders = [
      (answer, address) => (callElsewhere(answer, denial), answer(...address)),
      (answer, address) => (answer(denial), callElsewhere(answer, ...address)),
      (answer, address) => (callElsewhere(answer, ...address), answer(denial)),
      (answer, address) => (callElsewhere(answer, ...address), callElsewhere(answer, denial)),
    ];
    for (let round = 0; round < rounds; round++) {
      for (const order of orders) {
        const lookup = (name, options, answer) =>
          name === host ? answer(...found(options)) : setImmediate(order, answer, found(options));
        for (const autoSelectFamily of [false, true]) {
          for (const connect of [net.connect, tls.connect, http.get])
            same(await outcomeOf(connect({ host: "a.test", port, lookup, autoSelectFamily }), "connect"), denial);
        }
        const socket = dgram.createSocket({ type: "udp4", lookup });
        same(await once(socket.bind(0, "a.test"), "error"), [denial]);
        await once(socket.bind(0, host), "listening");
        same(await new Promise(resolve => socket.send("denied", udp.address().port, "a.test", resolve)), denial);
        same(await new Promise(resolve => socket.connect(udp.address().port, "a.test", resolve)), denial);
        assert.throws(() => socket.remoteAddress(), { code: "ERR_SOCKET_DGRAM_NOT_CONNECTED" });
        await close(socket);
      }
    }
    udp.send("last", udp.address().port, host);
    await once(net.connect({ host, port }).resume(), "close");
    same([accepted, String((await message)[0])], [1, "last"]);
    await Promise.all([close(server), close(udp)]);
  },

  async errorOfLookupAfterAddress() {
    const received = [];
    const server = net.createServer(peer => peer.on("error", noop).on("data", chunk => received.push(chunk)));
    const port = await listen(server);
    for (let round = 0; round < rounds; round++) {
      for (const between of [noop, callElsewhere]) {
        const lookup = (_, options, answer) => setImmediate(() => (answer(...found(options)), between(answer, denial), answer(denial)));
        for (const autoSelectFamily of [false, true]) {
          const client = net.connect({ host: "a.test", port, lookup, autoSelectFamily });
          same(await outcomeOf(client.end("a"), "connect"), denial);
        }
      }
    }
    await close(server);
    same(received, []);
  },

  async lookupOfThreadThatOnlyAwaits() {
    const server = net.createServer(peer => peer.destroy());
    const port = await listen(server);
    for (let round = 0; round < rounds; round++) {
      for (const connect of [
        lookup => outcomeOf(net.connect({ host: "a.test", port, lookup }), "connect"),
        lookup => {
          const socket = dgram.createSocket({ type: "udp4", lookup });
          return once(socket.bind(0, "a.test"), "listening").then(() => (socket.close(), "connected"));
        },
      ]) {
        const { promise, resolve } = Promise.withResolvers();
        const thread = new Thread(connect, (_, options, answer) => resolve(() => answer(...found(options))));
        setImmediate(await promise);
        same(await thread.asyncJoin(), "connected");
      }
    }
    await close(server);
  },

  async addressesOfLookupAreCopied() {
    const server = net.createServer(peer => peer.destroy());
    const port = await listen(server);
    function lookup(_, options, answer) {
      const [, addresses] = found(options);
      callElsewhere(answer, null, addresses);
      addresses[0].address = "changed";
    }
    for (let round = 0; round < rounds; round++)
      same(await outcomeOf(net.connect({ host: "a.test", port, lookup, autoSelectFamily: true }), "connect"), "connected");
    await close(server);
  },

  async lookupOfEarlierConnection() {
    const server = net.createServer(peer => peer.destroy());
    const port = await listen(server);
    for (let round = 0; round < rounds; round++) {
      for (const autoSelectFamily of [false, true]) {
        const options = { host: "a.test", port, autoSelectFamily };
        let allow;
        const client = net.connect({ ...options, lookup: (_, it, answer) => (allow = () => answer(...found(it))) });
        await once(client.destroy(), "close");
        callElsewhere(allow);
        client.connect({ ...options, lookup: (_, __, answer) => callElsewhere(answer, denial) });
        same(await outcomeOf(client, "connectionAttempt"), denial);
      }
    }
    await close(server);
  },

  async lookupOfEndedThread() {
    const server = net.createServer(peer => peer.destroy());
    const port = await listen(server);
    for (let round = 0; round < rounds; round++) {
      let allow;
      const lookup = (name, options, answer) => name === host ? answer(...found(options)) : (allow = () => answer(...found(options)));
      await new Thread(async () => {
        const socket = dgram.createSocket({ type: "udp4", lookup });
        await new Promise(resolve => socket.bind(0, host, resolve));
        socket.send("dropped without an error", port, "a.test");
        await close(socket);
      }).asyncJoin();
      allow();
      for (const start of [
        done => net.connect({ host: "a.test", port, lookup }).on("error", done).on("connectionAttempt", done),
        done => dgram.createSocket({ type: "udp4", lookup }).on("error", done).bind(0, "a.test", done),
      ]) {
        const { promise, resolve } = Promise.withResolvers();
        await new Thread(start, resolve).asyncJoin();
        allow();
        assert.match(String(await promise), hasEnded);
      }
    }
    await close(server);
  },

  async lookupAfterAnswerThatThrows() {
    const server = net.createServer(peer => peer.destroy());
    const port = await listen(server);
    for (const call of [(answer, ...args) => answer(...args), callElsewhere]) {
      const lookup = (_, options, answer) => Promise.try(answer, null, []).catch(() => call(answer, ...found(options)));
      same(await outcomeOf(net.connect({ host: "a.test", port, lookup, autoSelectFamily: true }), "connect"), "connected");
    }
    await close(server);
  },

  async lookupOfEndingThread() {
    const server = net.createServer(peer => peer.on("error", noop).resume());
    const port = await listen(server);
    async function connect(wrap, autoSelectFamily, fail) {
      let allow;
      const idle = net.connect(port, host);
      await once(idle, "connect");
      idle.unref().on("error", () => callElsewhere(allow));
      const lookup = (_, options, answer) => (allow = () => answer(...found(options)));
      const client = wrap(net.connect({ host: "a.test", port, lookup, autoSelectFamily }).on("error", fail));
      client.on("error", noop).setTimeout(1e6);
    }
    for (let round = 0; round < rounds; round++) {
      for (const wrap of [socket => socket, socket => tls.connect({ socket })]) {
        for (const autoSelectFamily of [false, true]) {
          const { promise, resolve } = Promise.withResolvers();
          await new Thread(connect, wrap, autoSelectFamily, resolve).asyncJoin();
          assert.match(String(await promise), hasEnded);
        }
      }
    }
    await close(server);
  },

  async overlappingLookups() {
    const server = net.createServer(peer => peer.on("error", noop).resume());
    const [port, answers] = [await listen(server), []];
    const lookup = (_, options, answer) => answers.push(() => answer(...found(options)));
    for (const client of [0, 1].map(() => net.connect({ host: "a.test", port, lookup }))) {
      callElsewhere(answers.shift());
      await once(client, "connect");
      client.destroy();
    }
    await close(server);
  },

  async unansweredLookups() {
    for (let i = 0; i < 200; i++) net.connect({ host: "a.test", port: 1, lookup: noop }).destroy();
    await new Promise(setImmediate);
    Bun.gc(true);
    assert((require("bun:jsc").heapStats().objectTypeCounts.Timeout ?? 0) < 100);
  },

  async repeatedAnswerForEndedThread() {
    let repeat;
    const lookup = (_, options, answer) => (repeat = () => answer(...found(options)))();
    await new Thread(async () => {
      const socket = dgram.createSocket({ type: "udp4", lookup });
      await new Promise(resolve => socket.bind(0, "a.test", resolve));
      socket.unref();
    }).asyncJoin();
    repeat();
  },

  async lookupOfHeir() {
    const server = net.createServer(peer => peer.destroy());
    const port = await listen(server);
    const lookup = (_, options, answer) => callElsewhere(answer, ...found(options));
    async function pull(controller) {
      controller.enqueue(String(await outcomeOf(net.connect({ host: "a.test", port, lookup }), "connect")));
      controller.close();
    }
    for (let round = 0; round < rounds; round++) {
      const connectsWhenRead = new Thread(() => new Response(new ReadableStream({ pull }, { highWaterMark: 0 })));
      same(await (await connectsWhenRead.asyncJoin()).text(), "connected");
    }
    await close(server);
  },
};

const scene = scenes[process.argv[2]];
(process.argv[3] === "a Thread" ? new Thread(scene).asyncJoin() : scene()).then(() => console.log("finished"));
