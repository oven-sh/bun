// Promises, generators, ticks, emitters, streams and node:http on threads.
// Prints the name of the case if it has passed, or a table to compare with the interpreter's. Argument: the case.
import { AsyncLocalStorage, createHook } from "node:async_hooks";
import { createHash } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";
import { connect } from "node:net";
import { Duplex, PassThrough, Readable, Writable } from "node:stream";
import { inspect, isDeepStrictEqual } from "node:util";

const hide = new WeakRef([value => value]).deref()[process.argv.length ? 0 : "x"];
const storage = new AsyncLocalStorage();
const times = (count, make) => Array.from({ length: count }, (_, i) => make(i));
const onThreads = (count, run) => Promise.all(times(count, i => new Thread(run, i).asyncJoin()));
const moreThanCores = 3 * navigator.hardwareConcurrency;

function check(actual, expected) {
  if (actual !== expected) throw new Error(`${inspect(actual, { depth: 0 })}, not ${inspect(expected, { depth: 0 })}`);
}

function attempt(run) {
  try {
    return run();
  } catch (error) {
    return error.name;
  }
}

async function table(fill) {
  const lines = async () => {
    const log = [];
    await fill((...values) => void log.push(values.map(value => inspect(value)).join(" ")));
    return log.join("\n");
  };
  const ofMain = await lines();
  for (const ofThread of await onThreads(2, lines)) check(ofThread, ofMain);
  console.log(ofMain);
}

// One thread makes things, and then it and another go through them side by side. Answers all of them.
async function sideBySide(make, ofMaker, ofOther) {
  const all = [];
  const box = hide({ batch: null, isDone: false });
  const places = new Int32Array(32);
  function pass(batch, side, step) {
    for (const thing of batch) {
      const place = Atomics.add(places, side * 16, 1);
      for (let spins = 0; spins < 2000 && Atomics.load(places, 16 - side * 16) <= place;) spins++;
      step(thing);
    }
  }
  await onThreads(2, side => {
    try {
      for (const end = performance.now() + 400; side ? !box.isDone : performance.now() < end && all.length < 1e5;) {
        if (!side) all.push(...(box.batch = times(64, make)));
        const batch = side ? box.batch : all.slice(-64);
        if (!batch) continue;
        pass(batch, side, side ? ofOther : ofMaker);
        if (side) box.batch = null;
        else while (box.batch && !box.isDone);
      }
    } finally {
      box.isDone = true;
    }
  });
  return all;
}

const pending = () => hide({ ...Promise.withResolvers(), seen: [] });
const listen = it => void it.promise.then(value => it.seen.push(value));
const wait = async it => void it.seen.push(await it.promise);
const follow = it => void Promise.race([it.promise]).then(value => it.seen.push(value));

async function exchange(port, text) {
  const socket = connect(port, "127.0.0.1");
  socket.write(text);
  return (await socket.setEncoding("latin1").toArray()).join("");
}

const cases = {
  tableOfPromises: () =>
    table(async log => {
      const uses = {
        then: promise => promise.then(value => value + 1),
        catch: promise => promise.catch(error => error + 2),
        both: promise => promise.then(String, Number),
        finally: promise => promise.finally(() => log("finally", storage.getStore())),
        await: async promise => [await promise, storage.getStore()],
        resolve: promise => new Promise(resolve => resolve(promise)),
        all: promise => Promise.all([1, promise, ...times(9, async i => i)]),
        allSettled: promise => Promise.allSettled([promise, 2]),
        race: promise => Promise.race([promise]),
        yield: promise =>
          (async function* () {
            yield promise;
          })().next(),
      };
      for (const [name, use] of Object.entries(uses))
        for (const how of ["resolve", "reject"])
          for (const store of [undefined, "store"])
            for (const count of [1, 3]) {
              const it = pending();
              const note = value => log(name, how, value, storage.getStore());
              const start = () => use(it.promise).then(note, note);
              const ends = times(count, () => (store ? storage.run(store, start) : start()));
              await null;
              storage.run("settler", it[how], 10);
              it.resolve(20);
              queueMicrotask(() => log("microtask"));
              await Promise.all([...ends, start()]);
            }
    }),

  tableOfTicks: () =>
    table(async log => {
      await new Promise(setImmediate);
      const note = (...values) => log(values, storage.getStore());
      for (let count = 0; count < 6; count++) storage.run(count, () => process.nextTick(note, ...times(count, String)));
      process.nextTick(() => (queueMicrotask(() => process.nextTick(note, "last")), process.nextTick(note, "inner")));
      log(attempt(() => process.nextTick(hide(1))));
      for (const count of [10_000, 3]) {
        let next = 0;
        for (let i = 0; i < count; i++) process.nextTick(value => check(value, next++), i);
        await new Promise(setImmediate);
        log(next);
      }
    }),

  tableOfListeners: () =>
    table(log => {
      for (const add of ["on", "once", "prependListener", "prependOnceListener"])
        for (let count = 1; count < 5; count++)
          for (let removed = 0; removed <= count; removed++) {
            const emitter = new EventEmitter();
            const calls = [];
            const listeners = times(count + 1, i => () => calls.push(i));
            if (count & 1) emitter.on("removeListener", (_, listener) => calls.push(~listeners.indexOf(listener)));
            for (const listener of listeners.slice(0, count)) emitter[add]("event", listener);
            emitter.off("event", listeners[removed]);
            log(add, emitter.emit("event"), emitter.emit("event"), calls.join(), emitter.eventNames());
            log(emitter.on("other", listeners[0]).removeAllListeners("event").eventNames(), calls.join());
            log(emitter.removeAllListeners().eventNames(), calls.join());
          }
    }),

  tableOfStreams: () =>
    table(log => {
      for (const Stream of [Readable, Writable, Duplex, PassThrough])
        log(Reflect.ownKeys(new Stream()), Reflect.ownKeys({ ...new Stream() }), /owning/.test(inspect(new Stream())));
    }),

  tableOfProperties: () =>
    table(log => {
      class Base {
        constructor(object) {
          return object;
        }
      }
      class Stamp extends Base {
        #value = {};
        static read = object => typeof object.#value;
      }
      for (let round = 0; round < 3; round++) {
        const targets = [function () {}, () => {}, {}, new Map(), new URL("http://a/"), Promise.withResolvers().reject];
        for (const target of hide(targets)) {
          log(attempt(() => Stamp.read(target)));
          new Stamp(target);
          for (const key of "abcdefghij") log((target[key] = key), Stamp.read(target));
          target.hash = "h" + round;
          log(Object.entries(target).join(), target.hash);
          log(attempt(() => (target.href = "no URL")));
        }
      }
    }),

  async makerSettlesWhileOtherListens() {
    for (const it of await sideBySide(pending, it => it.resolve(1), listen)) check(it.seen.join(), "1");
  },

  async makerAwaitsWhileOtherSettles() {
    for (const it of await sideBySide(pending, wait, it => it.resolve(1))) check(it.seen.join(), "1");
  },

  async makerFollowsWhileOtherSettles() {
    for (const it of await sideBySide(pending, follow, it => it.resolve(1))) check(it.seen.join(), "1");
  },

  async makerAddsTwoHandlersWhileOtherSettles() {
    const listenForBoth = it => void hide(it.promise.then).call(it.promise, value => it.seen.push(value), String);
    for (const it of await sideBySide(pending, listenForBoth, it => it.resolve(1))) check(it.seen.join(), "1");
  },

  async bothSettle() {
    const settle = value => it => (it.resolve(value), listen(it));
    for (const { seen, promise } of await sideBySide(pending, settle(1), settle(2)))
      check(seen.join(), [await promise, await promise].join());
  },

  async listOfResultsIsFilledWhileItGrows() {
    const count = 300;
    const make = () => hide({ inputs: times(count, pending), taken: 0, result: null });
    function* promisesOf(it) {
      for (const input of it.inputs) (yield input.promise, it.taken++);
    }
    const combine = it => void (it.result = Promise.all(promisesOf(it)));
    const settle = it =>
      it.inputs.forEach((input, i) => {
        while (it.taken <= i);
        input.resolve(i);
        drainMicrotasks();
      });
    const { drainMicrotasks } = await import("bun:jsc");
    for (const it of await sideBySide(make, combine, settle)) (await it.result).forEach(check);
  },

  async generatorGivesEachValueOnce() {
    function* count() {
      for (let i = 0; ;) yield i++;
    }
    const step = it => void times(4, () => attempt(() => it.seen.push(it.generator.next().value)));
    for (const { seen } of await sideBySide(() => hide({ generator: count(), seen: [] }), step, step))
      check(seen.sort().join(), times(seen.length, String).join());
  },

  async functionGrowsOnTwoThreads() {
    const all = await sideBySide(
      i => hide(i & 1 ? Promise.withResolvers().resolve : function () {}),
      it => void (it.a = it.b = it.c = it.d = it.e = 1),
      it => void (it.v = it.w = it.x = it.y = it.z = 2),
    );
    for (const it of all) check(Object.entries(it).sort().flat().join(""), "a1b1c1d1e1v2w2x2y2z2");
  },

  async privateNameIsReadWhileObjectGrows() {
    class Box extends hide(Map) {
      #self = this;
      test = () => check(this.#self, this);
    }
    await sideBySide(
      () => new Box(),
      it => void times(20, it.test),
      it => void (it.a = it.b = it.c = it.d = it.e = it.f = it.g = it.h = it.i = 1),
    );
  },

  async listenersOfOneEmitterAreAllKept() {
    const emitter = new EventEmitter().setMaxListeners(0);
    const end = performance.now() + 400;
    await onThreads(moreThanCores, () => {
      const listener = () => {};
      do {
        check(emitter.on("event", listener).listenerCount("event", listener), 1);
        check(emitter.off("event", listener).listenerCount("event", listener), 0);
      } while (performance.now() < end);
    });
    check(emitter.eventNames().length, 0);
  },

  async onceFiresOnce() {
    const make = () => {
      const seen = [];
      return { seen, emitter: new EventEmitter().once("event", () => seen.push(1)) };
    };
    const emit = it => it.emitter.emit("event");
    for (const it of await sideBySide(make, emit, emit)) check(it.seen.length, 1);
  },

  async ticksStayOnTheirThread() {
    async function run(id) {
      const self = Thread.current;
      let next = 0;
      const tick = (turn, owner) => check([turn, owner, storage.getStore()].join(), [next++, id, id].join());
      for (let turn = 0; turn < 300; turn++) {
        storage.run(id, process.nextTick, tick, turn, id);
        process.nextTick(() => check(Thread.current, self));
        if (turn % 30 === 0) await new Promise(setImmediate);
        // Another Thread gets the VM while these ticks wait.
        if (turn % 100 === 1) new Thread(() => process.nextTick(() => {})).join();
      }
      await new Promise(setImmediate);
      check(next, 300);
    }
    await onThreads(2, run);
    await Promise.all([run(-1), onThreads(moreThanCores, run)]);
  },

  async hooksSeeTicksOfThreads() {
    const seen = [];
    const hook = createHook({ init: (_, type) => type === "TickObject" && seen.push(Thread.current) }).enable();
    const threads = await onThreads(4, () => new Promise(resolve => process.nextTick(resolve, Thread.current)));
    hook.disable();
    for (const thread of threads) check(seen.filter(each => each === thread).length, 1);
  },

  async lazyStreamHasOneOwner() {
    const write = hash => attempt(() => hash.write("x"));
    const [looked, written] = times(2, () => createHash("sha256"));
    await onThreads(1, () => {
      check(looked.destroyed, false);
      check(looked instanceof Writable, true);
      check(
        attempt(() => written.end("x")),
        "ConcurrentAccessError",
      );
      check(write(written), "ConcurrentAccessError");
    });
    check(write(looked), true);
    check(write(written), true);

    // One that a Thread has made belongs to that Thread, whichever needs its state first.
    await onThreads(1, async () => {
      const seen = createHash("md5");
      await onThreads(1, () => seen.destroyed);
      check(write(seen), true);
      const hashes = times(500, () => createHash("sha256"));
      const ofOthers = onThreads(4, () => hashes.map(write));
      for (const hash of hashes.toReversed()) check(write(hash), true);
      for (const result of (await ofOthers).flat()) check(result, "ConcurrentAccessError");
    });
  },

  async streamsRefuseOtherThreads() {
    const streams = [new PassThrough()];
    const { promise: areMade, resolve } = Promise.withResolvers();
    const writeToAll = own => {
      for (const stream of streams)
        check(
          attempt(() => stream.write("x")),
          stream === own || "ConcurrentAccessError",
        );
    };
    const ends = onThreads(moreThanCores, async () => {
      const own = new PassThrough();
      if (streams.push(own) > moreThanCores) resolve();
      while (streams.length <= moreThanCores) await new Promise(setImmediate);
      writeToAll(own);
    });
    await Promise.all([ends, areMade]);
    await onThreads(1, writeToAll);
    const [ofThread] = await onThreads(1, () => new Writable());
    check(isDeepStrictEqual(Reflect.ownKeys(ofThread), Reflect.ownKeys(new Writable())), true);
  },

  async serversKeepTheirOwnHeaders() {
    async function serve(id) {
      const server = createServer((request, response) => {
        for (let i = 0; i <= id; i++) response.setHeader(`X-${id}-${i}`, request.url);
        response.sendDate = id % 2 === 0;
        response.statusCode = 200 + (id % 3);
        response.end(request.headers[`x-from-${id}`] + request.headers["set-cookie"].length + request.headers.accept);
      });
      server.keepAliveTimeout = (60 + id) * 1000;
      await once(server.listen(0, "127.0.0.1"), "listening");
      const request = turn =>
        `GET /${turn} HTTP/1.1\r\nHost: a\r\nX-From-${id}: ${id}\r\nSet-Cookie: a\r\nAccept: b\r\nAccept: c\r\n` +
        `Connection: ${turn === 99 ? "close" : "keep-alive"}\r\n\r\n`;
      const end = performance.now() + 400;
      try {
        do {
          const answers = (await exchange(server.address().port, times(100, request).join(""))).split("HTTP/1.1 ");
          check(answers.length, 101);
          answers.slice(1).forEach((answer, turn) => {
            check(parseInt(answer), 200 + (id % 3));
            check(answer.match(/^X-.*/gm).join(), times(id + 1, i => `X-${id}-${i}: /${turn}`).join());
            check(answer.includes("Date: "), id % 2 === 0);
            check(answer.includes(`timeout=${60 + id}`), turn < 99);
            check(answer.split("\r\n\r\n")[1], `${id}1b, c`);
          });
        } while (performance.now() < end);
      } finally {
        server.close();
      }
    }
    await Promise.all([serve(4), onThreads(4, serve)]);
  },

  // The table is filled when it is first looked at, by code that can be preempted.
  async eachThreadFindsTheTableOfHeaders() {
    const arrived = [0];
    await onThreads(2, async () => {
      const responses = [];
      const { promise: hasAll, resolve } = Promise.withResolvers();
      const server = createServer((request, response) => {
        for (let i = 0; i < 6; i++) response.setHeader(`X-${i}`, "a");
        if (responses.push(response) === 20) resolve();
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      const request = "GET / HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n";
      const answers = times(20, () => exchange(server.address().port, request));
      await hasAll;
      const key = Object.getOwnPropertySymbols(responses[0]).find(symbol => symbol.description === "kOutHeaders");
      let found = 0;
      for (const [turn, response] of responses.entries()) {
        Atomics.add(arrived, 0, 1);
        // Only threads that can both run take turns.
        while (Atomics.load(arrived, 0) < 2 * (turn + 1));
        if (response[key]?.["x-5"]) found++;
      }
      for (const response of responses) response.end();
      await Promise.all(answers);
      server.close();
      check(found, 20);
    });
  },
};

await cases[process.argv[2]]();
console.log(process.argv[2]);
