"use strict";
const assert = require("node:assert");
const { once } = require("node:events");
const fs = require("node:fs");

const STEPS = Number(process.env.STEPS);
const same = assert.deepStrictEqual;
const { defineProperty, getOwnPropertyDescriptor } = Object;
const elsewhere = fn => new Thread(fn).join();
const many = (make, length = STEPS) => Array.from({ length }, make);

/** This thread calls `mine` and another calls `theirs`, at about the same time. Returns how often the object is wrong then. */
function countRaces(make, mine, theirs, isWrong, steps = STEPS) {
  const arrivals = new Int32Array(new SharedArrayBuffer(4));
  function meet() {
    const count = Atomics.add(arrivals, 0, 1) + 1;
    if (count % 2 === 0) return Atomics.notify(arrivals, 0);
    for (let spins = 0; Atomics.load(arrivals, 0) === count; spins++)
      if (spins > 5000) Atomics.wait(arrivals, 0, count);
  }
  let object, failure, theirResult;
  function step(use, delay) {
    meet();
    meet();
    while (delay--) Atomics.load(arrivals, 0);
    try {
      return use(object);
    } catch (error) {
      failure = error;
    }
  }
  const other = new Thread(() => {
    for (let i = 0; i < steps; i++) {
      theirResult = step(theirs, i % 19);
      meet();
    }
  });
  let wrong = 0;
  for (let i = 0; i < steps; i++) {
    object = make(i);
    const result = step(mine, i % 17);
    meet();
    if (isWrong(object, result, theirResult)) wrong++;
  }
  other.join();
  if (failure) throw failure;
  return wrong;
}

function checkFirstReadsAgree(make, key, steps) {
  const read = object => object[key];
  const differ = (object, mine, theirs) => typeof mine !== "object" || mine !== theirs || mine !== read(object);
  same([key, countRaces(make, read, read, differ, steps)], [key, 0]);
}

function checkStoreOutlastsFirstRead(make, key, steps) {
  const value = [];
  const read = object => object[key];
  const store = object => (object[key] = value);
  same([key, countRaces(make, read, store, object => read(object) !== value, steps)], [key, 0]);
}

const changes = {
  "a store": (object, key) => (object[key] = "theirs"),
  "a definition": (object, key) =>
    defineProperty(object, key, { value: "theirs", writable: false, configurable: true }),
  "the definition of an accessor": (object, key) => defineProperty(object, key, { get: () => "theirs", set() {} }),
  "a deletion": (object, key) => delete object[key],
};

/** The getter of `exports[key]` reads `dependency[name]` on its way, which is when the other thread runs. */
function checkChangeDuringLoad(exports, key, change, dependency, name) {
  const value = dependency[name];
  let changed = "not reached";
  defineProperty(dependency, name, {
    get() {
      defineProperty(dependency, name, { value, writable: true });
      changed = elsewhere(() => (change(exports, key), getOwnPropertyDescriptor(exports, key)));
      return value;
    },
  });
  same(typeof exports[key], "function");
  same(getOwnPropertyDescriptor(exports, key), changed);
}

function checkValueOutlastsFirstRead(exports, key, change) {
  const lazy = getOwnPropertyDescriptor(exports, key);
  const make = () => defineProperty(exports, key, lazy);
  same(
    countRaces(
      make,
      it => it[key],
      it => change(it, key),
      it => it[key] !== "theirs",
      STEPS * 4,
    ),
    0,
  );
}

function checkDefinitionOutlastsStore(exports, key) {
  const lazy = getOwnPropertyDescriptor(exports, key);
  const define = it => changes["a definition"](it, key);
  // What an assignment does that has found the setter just before.
  lazy.set.call(exports, "first");
  lazy.set.call(exports, "second");
  same(exports[key], "second");
  elsewhere(() => define(exports));
  lazy.set.call(exports, "mine");
  same(exports[key], "theirs");

  const make = () => defineProperty(exports, key, lazy);
  const assign = it => Reflect.set(it, key, "mine");
  same([key, countRaces(make, assign, define, it => it[key] !== "theirs", STEPS * 4)], [key, 0]);
}

const exportsThatStayLazy = () => [
  [require("node:util"), ["format", "formatWithOptions", "inspect", "stripVTControlCharacters"]],
  [require("node:net"), ["BlockList", "SocketAddress"]],
  [require("node:readline"), ["promises"]],
  [require("node:assert"), ["AssertionError", "CallTracker"]],
  [require("node:assert/strict"), ["AssertionError", "CallTracker"]],
];

function makeMessage() {
  const message = new (require("node:http").IncomingMessage)();
  message._addHeaderLines(["a", "1", "b", "2"], 4);
  message.complete = true;
  message._addHeaderLines(["a", "1", "b", "2"], 4);
  return message;
}

function makeErrorWithLazyStack() {
  const error = new Error();
  // That function is not on the stack, so there are no frames.
  Error.captureStackTrace(error, makeMessage);
  return error;
}

async function receiveRequests(count) {
  const requests = [];
  const server = require("node:http").createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  while (requests.length < count) {
    require("node:net").connect(server.address().port, "127.0.0.1").write("GET / HTTP/1.1\r\nHost: a\r\n\r\n");
    requests.push((await once(server, "request"))[0]);
  }
  return requests;
}

async function checkEntriesOfESModules(use, isWrong) {
  const path = fs.realpathSync("empty.mjs");
  const keys = many((_, i) => `${path}?${i}`);
  for (const key of keys) await import(key);
  same(
    countRaces(i => keys[i], readEntry, use, isWrong),
    0,
  );
}

const readEntry = key => require.cache[key];
const streamsOfFs = ["ReadStream", "WriteStream", "FileReadStream", "FileWriteStream", "Utf8Stream"];

const cases = {
  ...Object.fromEntries(
    Object.entries(changes).map(([name, change]) => [
      `fs.ReadStream loads during ${name}`,
      () => checkChangeDuringLoad(fs, "ReadStream", change, fs, "fsync"),
    ]),
  ),

  "fs.ReadStream is assigned at its first read": () =>
    checkValueOutlastsFirstRead(fs, "ReadStream", changes["a store"]),

  "https.Server is assigned at its first read": () =>
    checkValueOutlastsFirstRead(require("node:https"), "Server", changes["a store"]),

  "fs.ReadStream is defined while it is assigned": () => checkDefinitionOutlastsStore(fs, "ReadStream"),

  "https.Server is defined while it is assigned": () => checkDefinitionOutlastsStore(require("node:https"), "Server"),

  "the exports of util, net, readline and assert are defined while they are assigned"() {
    for (const [exports, keys] of exportsThatStayLazy()) {
      // Its setters still race there: see src/js/node/util.ts.
      if (Bun.isStandaloneExecutable && exports === require("node:util")) continue;
      for (const key of keys) checkDefinitionOutlastsStore(exports, key);
    }
  },

  "the setters of util, net, readline and assert throw once they are not configurable"() {
    for (const [exports, keys] of exportsThatStayLazy()) {
      for (const key of keys) {
        defineProperty(exports, key, { configurable: false });
        require("node:assert").throws(() => Reflect.set(exports, key, 1), TypeError);
      }
    }
  },

  "a setter that comes after a definition acts as an assignment"() {
    const net = require("node:net"),
      { throws } = require("node:assert");
    const { set } = getOwnPropertyDescriptor(net, "BlockList");
    const attributes = { writable: true, enumerable: false, configurable: false };
    defineProperty(net, "BlockList", { value: 1, ...attributes });
    set.call(net, 2);
    same(getOwnPropertyDescriptor(net, "BlockList"), { value: 2, ...attributes });
    defineProperty(net, "BlockList", { writable: false });
    throws(() => set.call(net, 3), TypeError);
  },

  "the setters of assert take any receiver"() {
    const assert = require("node:assert");
    for (const key of ["AssertionError", "CallTracker"]) {
      assert.throws(() => Reflect.set(assert, key, 1, "primitive"), TypeError);
      const target = {};
      Reflect.set(assert, key, 1, new Proxy(target, {}));
      same(target[key], 1);
    }
  },

  "zlib.ZipFile is defined at its first read": () =>
    checkValueOutlastsFirstRead(require("node:zlib"), "ZipFile", changes["a definition"]),

  "https.Server loads during a store": () =>
    checkChangeDuringLoad(require("node:https"), "Server", changes["a store"], require("node:tls"), "Server"),

  "zlib.ZipFile loads during a definition": () =>
    checkChangeDuringLoad(require("node:zlib"), "ZipFile", changes["a definition"], require("node:stream"), "Readable"),

  "timers.promises"() {
    const make = () => Object.assign(require("node:timers"), { promises: undefined });
    checkStoreOutlastsFirstRead(make, "promises", STEPS * 10);
  },

  "an entry of require.cache is read": () =>
    checkEntriesOfESModules(readEntry, (_, mine, theirs) => !mine || mine !== theirs),

  "an entry of require.cache is assigned": () =>
    checkEntriesOfESModules(
      key => (require.cache[key] = {}),
      (key, _, theirs) => readEntry(key) !== theirs,
    ),

  "an entry of require.cache is deleted": () => checkEntriesOfESModules(key => delete require.cache[key], readEntry),

  async "the performance of a Worker"() {
    const workers = many(() => new (require("node:worker_threads").Worker)(fs.realpathSync("empty.mjs")), STEPS / 25);
    await Promise.all(workers.map(worker => once(worker, "exit")));
    checkFirstReadsAgree(i => workers[i], "performance", workers.length);
  },

  "a property is defined while it is assigned through a Proxy"() {
    const makeRequire = () => require("node:module").createRequire(process.execPath);
    const makers = { mtime: () => fs.statSync("."), cache: makeRequire, extensions: makeRequire };
    for (const [key, make] of Object.entries(makers)) {
      const assign = it => Reflect.set(new Proxy(it, {}), key, "mine");
      const define = it => changes["a definition"](it, key);
      same([key, countRaces(make, assign, define, it => it[key] !== "theirs", STEPS * 4)], [key, 0]);
    }
  },

  "the getter of a lazy stack is called with an error that another thread has restricted"() {
    const error = makeErrorWithLazyStack();
    const get = error.__lookupGetter__("stack");
    Thread.restrict(error);
    assert.throws(() => elsewhere(() => get.call(error)), { name: "ConcurrentAccessError" });
    same(get.call(error), "Error");
  },

  "a setter is called with an object that another thread has restricted"() {
    for (const [key, sample] of Object.entries({ mtime: fs.statSync("."), stack: makeErrorWithLazyStack() })) {
      const set = sample.__lookupSetter__(key);
      for (const object of [{}, { [key]: "mine" }]) {
        const before = object[key];
        Thread.restrict(object);
        assert.throws(() => elsewhere(() => set.call(object, "theirs")), { name: "ConcurrentAccessError" });
        same(object[key], before);
        set.call(object, "again");
        same(object[key], "again");
      }
    }
  },

  async "a thread is refused the headers of a request"() {
    const [request] = await receiveRequests(1);
    // Native code builds `headers` unless this is overridden.
    request._addHeaderLine = request._addHeaderLine.bind(request);
    for (const key of ["headers", "headersDistinct"])
      assert.throws(() => elsewhere(() => request[key]), { name: "ConcurrentAccessError" });
    same([request.headers.host, request.headersDistinct.host], ["a", ["a"]]);
  },

  async "a thread is refused the headers of a request while the owner reads them"() {
    const requests = await receiveRequests(50);
    const read = request => request.headersDistinct;
    function isRefused(request) {
      try {
        read(request);
      } catch (error) {
        same(error.name, "ConcurrentAccessError");
        return true;
      }
    }
    const isWrong = (request, mine, refused) => refused && (String(mine.host) !== "a" || mine !== read(request));
    same(
      countRaces(i => requests[i], read, isRefused, isWrong, requests.length),
      0,
    );
  },

  async "a getter of the raw headers reads the headers on another thread"() {
    const [request] = await receiveRequests(1);
    defineProperty(request, "rawHeaders", { get: () => Object.entries(request.headers).flat() });
    same(
      elsewhere(() => request.headers),
      {},
    );
  },

  async "a trap for the raw headers reads the headers on another thread"() {
    const [request] = await receiveRequests(1);
    const get = (target, key, receiver) =>
      key === "rawHeaders" ? Object.keys(receiver.headersDistinct) : Reflect.get(target, key, receiver);
    const proxy = new Proxy(request, { get });
    for (const view of [Object.create(proxy), proxy]) same(Object.keys(elsewhere(() => view.headersDistinct)), []);
  },

  async "a thread is refused the origin of an HTTP/2 session"() {
    const http2 = require("node:http2");
    const server = http2.createSecureServer(JSON.parse(process.env.TLS)).listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = `https://127.0.0.1:${server.address().port}`;
    const client = http2.connect(origin, { rejectUnauthorized: false });
    await once(client, "connect");
    assert.throws(() => elsewhere(() => client.originSet), { name: "ConcurrentAccessError" });
    same(client.originSet, [origin]);
  },

  "the socket of a response"() {
    const make = () => new (require("node:http").ServerResponse)({ method: "GET" });
    checkFirstReadsAgree(make, "socket");
    checkStoreOutlastsFirstRead(make, "socket");
  },

  "ssl of a TLS socket is read": () => checkFirstReadsAgree(() => new (require("node:tls").TLSSocket)(), "ssl"),

  async "the socket and the settings of an HTTP/2 session"() {
    const http2 = require("node:http2");
    const silent = () => new (require("node:stream").Duplex)({ read() {}, write() {} });
    const clients = many(() => http2.connect("http://localhost", { createConnection: silent }), 50);
    await Promise.all(clients.map(client => once(client, "connect")));
    for (const sessions of [clients, many(() => http2.performServerHandshake(silent()), 50)])
      for (const key of ["socket", "remoteSettings"]) checkFirstReadsAgree(i => sessions[i], key, sessions.length);
  },

  async "the statement of an SQL result is assigned during its first read"() {
    const result = await new Bun.SQL(":memory:")`SELECT 1`;
    // As the PostgreSQL and MySQL clients do.
    const describe = describeResult => result.constructor.describe(result, { describeResult }, 0);
    describe(() => "mine");
    same(result.statement, "mine");
    describe(() => (elsewhere(() => (result.statement = "theirs")), "mine"));
    same([result.statement, result.statement], ["theirs", "theirs"]);
  },

  "a date getter finds a date before any thread has started"() {
    const stats = fs.statSync(".");
    const date = (stats.mtime = new Date(0));
    assert.strictEqual(Reflect.get(fs.Stats.prototype, "mtime", stats), date);
  },
};

// Each runs on the main thread and on another.
const withoutRaces = {
  "a copy of a date getter keeps its date"() {
    const { get, set } = getOwnPropertyDescriptor(fs.Stats.prototype, "mtime");
    const copy = defineProperty({ mtimeMs: 5 }, "mtime", { get, set });
    assert.strictEqual(copy.mtime, copy.mtime);
  },

  "a wrapper of a date getter stays"() {
    const stats = fs.statSync(".");
    const get = stats.__lookupGetter__("mtime");
    let calls = 0;
    defineProperty(stats, "mtime", { get: () => (calls++, get.call(stats)), configurable: true });
    same([stats.mtime, calls], [stats.mtime, 1]);
    same(calls, 2);
  },

  "a wrapper of an export's getter is replaced"() {
    const key = streamsOfFs.pop();
    const get = fs.__lookupGetter__(key);
    defineProperty(fs, key, { get: () => get.call(fs) });
    assert.strictEqual(fs[key], getOwnPropertyDescriptor(fs, key).value);
  },

  "a setter that is called by hand replaces the property"() {
    const stats = changes["a definition"](fs.statSync("."), "mtime");
    fs.Stats.prototype.__lookupSetter__("mtime").call(stats, "mine");
    same(stats.mtime, "mine");
  },

  "the setter of a lazy stack formats nothing"() {
    const set = makeErrorWithLazyStack().__lookupSetter__("stack");
    const { prepareStackTrace } = Error;
    let calls = 0;
    Error.prepareStackTrace = () => calls++;
    set.call(new Error(), "mine");
    Error.prepareStackTrace = prepareStackTrace;
    same(calls, 0);
  },

  "the descriptors of any two built-in classes are copied to one object, as merge-descriptors does"() {
    const { Readable, Writable } = require("node:stream");
    const classes = [Readable, Readable.ReadableState, Writable.WritableState];
    classes.push(require("node:events"), require("node:tty").ReadStream, require("node:url").Url);
    const merge = (target, source) => Object.defineProperties(target, Object.getOwnPropertyDescriptors(source));
    for (const first of classes)
      for (const second of classes) assert.strictEqual(merge(merge({}, first), second).prototype, second.prototype);
  },

  "a header line reads the headers"() {
    const message = makeMessage();
    message.rawHeaders = ["a", "1", "a", { toString: () => Object.keys(message.headers).length }];
    same(message.headers, { a: "1, 1" });
  },

  "_addHeaderLine() assigns the trailers"() {
    const message = makeMessage();
    message._addHeaderLine = (name, value) => (message.trailers = { ...message.trailers, [name]: value });
    same(message.trailers, { a: "1", b: "2" });
  },

  "a Proxy replaces the raw headers"() {
    const get = (target, key, receiver) =>
      key === "rawHeaders" ? ["a", "x", "b", "y"] : Reflect.get(target, key, receiver);
    same(new Proxy(makeMessage(), { get }).headers, { a: "x", b: "y" });
  },

  "a setter of a message's field waits for a thread"() {
    const message = makeMessage();
    const view = Object.create(Object.getPrototypeOf(message));
    for (const key of Reflect.ownKeys(message))
      defineProperty(view, key, {
        get: () => message[key],
        set: value => (elsewhere(() => message.trailers), (message[key] = value)),
      });
    same(view.headers, { a: "1", b: "2" });
  },

  "a trap of a response waits for a thread"() {
    const response = new (require("node:http").ServerResponse)({ method: "GET" });
    const set = (...args) => (elsewhere(() => (heir.statusCode = 201)), Reflect.set(...args));
    const heir = Object.create(new Proxy(response, { set }), { statusCode: { writable: true } });
    assert.strictEqual(heir.socket, heir.socket);
    same(heir.statusCode, 201);
  },

  "a trap of a context waits for a thread"() {
    const handler = { defineProperty: (...args) => (elsewhere(() => {}), Reflect.defineProperty(...args)) };
    const global = require("node:vm").runInNewContext("this", new Proxy({}, handler));
    const heir = Object.create(global);
    same([Reflect.set(fs.Stats.prototype, "mtime", 1, global), heir.mtime], [true, 1]);
  },
};

for (const [name, check] of Object.entries(withoutRaces)) cases[name] = () => (elsewhere(check), check());

module.exports = {
  cases,
  checkFirstReadsAgree,
  elsewhere,
  many,
  same,
};

if (require.main === module) {
  Promise.resolve(cases[process.argv[2]]()).then(() => {
    console.log("done");
    process.exit();
  });
}
