import assert from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { Database } from "bun:sqlite";
import { EventEmitter, once } from "node:events";
import fs from "node:fs";
import http2 from "node:http2";
import net from "node:net";
import os from "node:os";
import { Duplex } from "node:stream";
import vm from "node:vm";
import zlib from "node:zlib";

const isLinux = process.platform === "linux";
const isWindows = process.platform === "win32";

const many = (count, run) => Array.from({ length: count }, (_, i) => new Thread(run, i));
const joinAll = threads => threads.map(thread => thread.join());

function barrier(count) {
  const gate = { left: count };
  return () => {
    if (Atomics.sub(gate, "left", 1) === 1) Atomics.notify(gate, "left");
    for (let left; (left = Atomics.load(gate, "left"));) Atomics.wait(gate, "left", left);
  };
}

// `release(count)` lets so many of the four Threads end. `busy` is the last, and calls `run` first.
function occupyFourCarriers(run) {
  const state = { running: 0, released: 0 };
  const threads = many(4, i => {
    Atomics.add(state, "running", 1);
    if (i === 3) run?.();
    while (Atomics.load(state, "released") <= i);
  });
  while (Atomics.load(state, "running") < 4);
  return { busy: threads[3], release: count => Atomics.store(state, "released", count) };
}

const waysToGiveWay = [
  () => Bun.sleepSync(1),
  () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1),
  () => new Thread(() => process.nextTick(() => /(child)/.exec("child"))).join(),
  () => {
    const flag = { isSet: false };
    new Thread(() => (flag.isSet = /(other)/.test("other")));
    while (!flag.isSet);
  },
];

class Shape {
  constructor(side) {
    this.side = side;
  }
}
class Square extends Shape {
  constructor(side) {
    super(side + 1);
  }
}
function* upTo(count) {
  for (let i = 0; i < count; i++) yield i;
}
async function* slowlyUpTo(count) {
  for (let i = 0; i < count; i++) yield await i;
}
// Uses what compiled code keeps in the VM between two polls.
async function mixedWork(seed) {
  let hash = seed;
  const mix = value => (hash = (Math.imul(hash, 31) + value) | 0);
  for (let round = 0; round < 150; round++) {
    const records = Array.from({ length: 40 }, (_, i) => ({ id: (i * seed + round) % 97, name: `n${seed}-${i}` }));
    const text = JSON.stringify(records);
    for (const record of JSON.parse(text).sort((a, b) => a.id - b.id)) mix(new Square(record.id).side);
    for (const match of text.matchAll(/n(\d+)-(\d+)/g)) for (const i of upTo(4)) mix(i + +match[1] + +match[2]);
    mix(text.replace(/\d+/g, digits => String(mix(+digits) & 255)).length);
    const counts = new Map();
    for (const { id } of records) counts.set(id & 7, (counts.get(id & 7) ?? 0) + 1);
    for (const [key, count] of counts) mix(key * count);
    for await (const i of slowlyUpTo(10)) {
      try {
        if (i & 1) throw i + seed;
      } catch (thrown) {
        mix(thrown);
      }
    }
  }
  return hash;
}

// Runs them on Threads that have all started before any goes on.
function together(...functions) {
  const meet = barrier(functions.length);
  return Promise.all(functions.map(run => new Thread(() => (meet(), run())).asyncJoin()));
}

const sourcesOfEvents = {
  setTimeout: () => new Promise(resolve => setTimeout(resolve, 2)),
  setImmediate: () => new Promise(resolve => setImmediate(resolve)),
  sleep: () => Bun.sleep(2),
  signal: () => Promise.all([new Promise(resolve => (AbortSignal.timeout(1).onabort = resolve)), Bun.sleep(5)]),
  stat: () => fs.promises.stat("/"),
  file: () => (isLinux ? Bun.file("/proc/self/stat") : Bun.file(process.execPath).slice(0, 100)).text(),
  gzip: () => new Promise(resolve => zlib.gzip("text", resolve)),
  digest: () => crypto.subtle.digest("SHA-256", new Uint8Array(10_000)),
  lookup: () => Bun.dns.lookup("localhost"),
  asyncJoin: () => new Thread(() => Bun.sleep(1)).asyncJoin(),
  waitAsync: () => Atomics.waitAsync({ x: 0 }, "x", 0, 2).value,
  spawn: () => Bun.spawn(isWindows ? ["cmd", "/c", "echo", "text"] : ["echo", "text"]).stdout.text(),
  exited: () => Bun.spawn(isWindows ? ["cmd", "/c", "exit"] : ["true"]).exited,
  shell: () => Bun.$`echo text | cat`.text(),
  async port() {
    const { port1, port2 } = new MessageChannel();
    await new Promise(resolve => ((port1.onmessage = resolve), port2.postMessage(0)));
    port1.close();
  },
  async serve() {
    using server = Bun.serve({ port: 0, fetch: () => new Response(String(Thread.current.id)) });
    const { id } = Thread.current;
    assert.strictEqual(await (await fetch(server.url)).text(), String(id));
  },
  async socket() {
    const server = net.createServer(socket => socket.end("text"));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    await new Promise(resolve => net.connect(server.address().port, "127.0.0.1").resume().on("close", resolve));
    server.close();
  },
};

const kernelThread = () => Number(fs.readlinkSync("/proc/thread-self").split("/").pop());

// Returns a function that throws unless it is called on this carrier.
function expectThisCarrier() {
  if (isLinux) {
    const expected = kernelThread();
    return () => assert.strictEqual(kernelThread(), expected);
  }
  // This goes by the native thread, and no other carrier has run for as long.
  const cpuTime = ({ user, system } = process.threadCpuUsage()) => user + system;
  const microseconds = 200_000;
  while (cpuTime() < microseconds);
  return () => assert.ok(cpuTime() >= microseconds, "on another carrier");
}

// Says whether the main thread's VM has ended up on another kernel thread.
function tryToMoveMainThread() {
  const spin = time => {
    for (const end = performance.now() + time / 5; performance.now() < end;);
  };
  const hasMoved = () => isLinux && kernelThread() !== process.pid;
  for (let i = 0; i < 100 && !hasMoved(); i++) joinAll(many(3, spin));
  return hasMoved();
}

// Returns how many Threads could be made.
function takeLockInGetters() {
  const [lock, threads] = [new Lock(), []];
  const pause = () => Atomics.wait({ x: 0 }, "x", 0, 0.05);
  // The first pause lets another Thread get the lock.
  const nap = () => (pause(), lock.hold(pause));
  const object = {
    get property() {
      return nap();
    },
  };
  lock.hold(() => {
    try {
      while (threads.length < 600) threads.push(new Thread(() => [nap(), object.property, nap()]));
    } catch (error) {
      assert.ok(error instanceof RangeError);
    }
  });
  return joinAll(threads).length;
}

function latch() {
  const gate = { isOpen: false };
  return {
    open: () => (Atomics.store(gate, "isOpen", true), Atomics.notify(gate, "isOpen")),
    wait: () => Atomics.wait(gate, "isOpen", false),
    waitAsync: () => Atomics.waitAsync(gate, "isOpen", false).value,
  };
}

// Starts Threads that block below native code, until one is refused. Returns a function that ends them.
async function useUpStacks(goOn = () => {}) {
  const [gate, threads] = [latch(), []];
  await assert.rejects(async () => {
    while (threads.length < 1000) {
      const started = latch();
      const block = () => (started.open(), gate.wait(), goOn());
      const joined = new Thread(() => JSON.parse("0", block)).asyncJoin();
      await Promise.race([started.waitAsync(), joined]).finally(started.open);
      threads.push(joined);
    }
  }, new RangeError("Thread could not be started"));
  return () => (gate.open(), Promise.all(threads));
}

const cat = path =>
  isWindows
    ? [process.env.BUN_UNDER_TEST, "-e", "process.stdout.write(require('fs').readFileSync(process.argv[1]))", path]
    : ["cat", path];

async function withNamedPipe(run) {
  const [path, isListening] = [`\\\\.\\pipe\\scheduler-${process.pid}`, barrier(2)];
  const [text] = await together(
    () => (isListening(), run(path)),
    () => {
      const server = net.createServer(socket => (socket.end("text"), server.close()));
      server.listen(path, isListening);
    },
  );
  assert.strictEqual(text, "text");
}

async function withPipe(run) {
  if (isWindows) return withNamedPipe(run);
  const path = `${os.tmpdir()}/scheduler-${process.pid}`;
  Bun.spawnSync(["mkfifo", path]);
  try {
    const [text] = await together(
      () => run(path),
      () => (Bun.sleepSync(20), fs.writeFileSync(path, "text")),
    );
    assert.strictEqual(text, "text");
  } finally {
    fs.unlinkSync(path);
  }
}

const cases = {
  async "state of a Thread"() {
    const storage = new AsyncLocalStorage();
    const local = new ThreadLocal();
    for (const giveWay of waysToGiveWay) {
      const check = index =>
        storage.run(index, () => {
          const self = Thread.current;
          const log = [];
          const note = what => () => log.push(Thread.current === self && storage.getStore() === index && what);
          local.value = index;
          queueMicrotask(note("microtask"));
          process.nextTick(note("tick"));
          const rejected = Promise.reject(index);
          /(\d+)/.exec(`number ${index}`);
          giveWay();
          assert.deepStrictEqual([RegExp.$1, local.value], [String(index), index]);
          rejected.catch(() => {});
          note("end")();
          return log;
        });
      for (const log of joinAll(many(6, check))) assert.deepStrictEqual(log, ["end", "tick", "microtask"]);
      for (const log of joinAll(many(6, async index => check(await index))))
        assert.deepStrictEqual(await log, ["end", "microtask", "tick"]);
    }
  },

  async "preemption"() {
    const meet = barrier(4);
    const results = joinAll(many(4, seed => (meet(), mixedWork(seed))));
    for (const [seed, result] of results.entries()) assert.strictEqual(await result, await mixedWork(seed));
  },

  "many blocked Threads"() {
    const meet = barrier(20_001);
    const threads = many(20_000, index => {
      const own = [`thread ${index}`];
      meet();
      return own;
    });
    Bun.gc(true);
    meet();
    joinAll(threads).forEach((own, index) => assert.strictEqual(own[0], `thread ${index}`));
  },

  // Only the holder of that lock is neither preempted nor terminated.
  "a getter waits under the lock of an emitter"() {
    const state = { waits: 0, spins: 0, isDone: 0 };
    const set = key => (Atomics.store(state, key, 1), Atomics.notify(state, key));
    let isArmed = false;
    class Emitter extends EventEmitter {
      get _eventsCount() {
        if (isArmed) (set("waits"), Atomics.wait(state, "isDone", 0));
        return 0;
      }
      set _eventsCount(count) {}
    }
    const emitter = new Emitter();
    const holder = new Thread(() => {
      // By then the getter is called without native frames.
      for (let i = 0; i <= 10; i++) ((isArmed = i === 10), emitter.on(`event ${i}`, () => {}));
    });
    Atomics.wait(state, "waits", 0);
    const spinner = new Thread(() => {
      set("spins");
      for (const end = performance.now() + 4000; !Atomics.load(state, "isDone") && performance.now() < end;);
      return state.isDone;
    });
    Atomics.wait(state, "spins", 0);
    assert.strictEqual(joinAll([spinner, new Thread(set, "isDone"), holder])[0], 1);
  },

  "a child does not wait for its parent's timer"() {
    new Thread(() => {
      const timer = setInterval(() => assert.fail("called during join()"), 1);
      new Thread(() => Bun.sleep(5)).join();
      clearInterval(timer);
    }).join();
  },

  "an event loop lets a blocked Thread of its VM go on"() {
    const meet = barrier(2);
    const state = { isDone: false };
    const blocked = new Thread(() => (meet(), Bun.sleepSync(5), (state.isDone = true)));
    const polling = new Thread(async () => {
      for (meet(); !state.isDone;) await new Promise(resolve => setTimeout(resolve, 1));
    });
    joinAll([blocked, polling]);
  },

  async "each Thread gets its own events"() {
    const useAll = async () => {
      const self = Thread.current;
      for (const [name, wait] of Object.entries(sourcesOfEvents)) {
        await wait();
        assert.ok(Thread.current === self, name);
      }
    };
    await together(...Array(12).fill(useAll));
  },

  async "a Thread ends without the others, and closes only its own"() {
    const [isServing, hasEnded] = [barrier(2), barrier(2)];
    const state = { lostURL: "" };
    await together(
      async () => {
        const database = new Database(":memory:");
        const timer = new Promise(resolve => setTimeout(resolve, 1));
        using server = Bun.serve({ port: 0, fetch: () => new Response("up") });
        isServing();
        hasEnded();
        await timer;
        assert.deepStrictEqual(database.query("select 1 as one").get(), { one: 1 });
        assert.strictEqual(await (await fetch(server.url)).text(), "up");
        await assert.rejects(fetch(state.lostURL));
      },
      () => {
        isServing();
        new Thread(() => {
          const server = Bun.serve({ port: 0, fetch: () => new Response("lost") });
          server.unref();
          setInterval(() => {}, 1).unref();
          state.lostURL = server.url.href;
        }).join();
        hasEnded();
      },
    );
  },

  async "a Thread clears the timer of another"() {
    const isSet = barrier(2);
    const timers = [];
    await together(
      () => (timers.push(setTimeout(assert.fail, 1e6), setTimeout(assert.fail, 2e6)), isSet()),
      async () => (isSet(), await Bun.sleep(5), timers.forEach(timer => clearTimeout(timer.refresh()))),
    );
  },

  async "timers keep their order while other Threads clear and collect them"() {
    const [meet, doomed] = [barrier(4), []];
    const run = async () => {
      const [self, fired, { promise, resolve }] = [Thread.current, [], Promise.withResolvers()];
      for (let i = 0; i < 200; i++) {
        AbortSignal.timeout(1 + ((i * 7) % 40));
        setTimeout(() => fired.push(Thread.current === self && i) === 200 && resolve(), 20);
        doomed.push(setTimeout(assert.fail, 1e6));
      }
      await Bun.sleep(1);
      meet();
      Bun.gc(true);
      doomed.forEach(timer => clearTimeout(timer));
      await promise;
      assert.deepStrictEqual(fired, [...fired.keys()]);
    };
    await together(run, run, run, run);
  },

  "a Thread collects the WebSocket server of another"() {
    joinAll(
      many(6, async () => {
        using lasting = Bun.serve({ port: 0, fetch() {} });
        for (let i = 0; i < 4; i++) {
          await Bun.serve({ port: 0, fetch() {}, websocket: { message() {} } }).stop(true);
          await Bun.sleep(1);
          Bun.gc(true);
        }
      }),
    );
  },

  async "a request handler waits for the socket of another Thread"() {
    await together(async () => {
      using server = Bun.serve({
        port: 0,
        fetch: () => (new Thread(sourcesOfEvents.socket).join(), new Response("up")),
      });
      assert.strictEqual(await (await fetch(server.url)).text(), "up");
    });
  },

  async "a Thread starts when a server has one carrier and a blocked Thread the other"() {
    const [isBlocked, isListening] = [barrier(2), barrier(2)];
    const state = { isSpinning: 0, shouldServe: 0, isOver: 0, expectCarrierOfBlocked: null, url: "" };
    const blocked = new Thread(() => {
      state.expectCarrierOfBlocked = expectThisCarrier();
      isBlocked();
      Atomics.wait(state, "isOver", 0);
    });
    isBlocked();
    const listener = new Thread(async () => {
      Atomics.store(state, "isSpinning", 1);
      Atomics.notify(state, "isSpinning");
      while (!Atomics.load(state, "shouldServe"));
      let server;
      try {
        server = Bun.serve({ port: 0, fetch: () => new Response("up") });
        state.url = server.url.href;
      } finally {
        isListening();
      }
      await Atomics.waitAsync(state, "isOver", 0).value;
      await server.stop(true);
    });
    Atomics.wait(state, "isSpinning", 0);
    const misplaced = await new Thread(() => state.expectCarrierOfBlocked()).asyncJoin().catch(error => error);
    Atomics.store(state, "shouldServe", 1);
    isListening();
    try {
      assert.ifError(misplaced);
      assert.strictEqual(await (await fetch(state.url)).text(), "up");
      assert.strictEqual(await new Thread(() => "started").asyncJoin(), "started");
    } finally {
      Atomics.store(state, "isOver", 1);
      Atomics.notify(state, "isOver");
      await Promise.all(joinAll([blocked, listener]));
    }
  },

  async "a Thread does not write the HTTP/2 frames of another"() {
    const meet = barrier(2);
    const threads = many(2, async () => {
      const writers = new Set();
      const endTo = other =>
        new Duplex({
          read() {},
          write(chunk, encoding, done) {
            writers.add(Thread.current);
            setImmediate(() => (other().push(chunk), done()));
          },
        });
      const [near, far] = [endTo(() => far), endTo(() => near)];
      const server = http2.createServer().on("stream", stream => (stream.respond(), meet(), stream.end()));
      server.emit("connection", far);
      const client = http2.connect("http://localhost", { createConnection: () => near });
      await once(client, "connect");
      const request = client.request().resume();
      await once(request, "close");
      client.destroy();
      far.destroy();
      return [...writers].map(writer => writer.id);
    });
    for (const thread of threads) assert.deepStrictEqual(await thread.asyncJoin(), [thread.id]);
  },

  async "many Threads with timers"() {
    const state = { started: 0 };
    const threads = many(5000, async () => {
      for (Atomics.add(state, "started", 1); state.started < 5000;) await Bun.sleep(100);
    });
    await Promise.all(joinAll(threads));
  },

  "readFileSync() waits for another Thread": () => withPipe(path => fs.readFileSync(path, "utf8")),
  "process.exit() while each Thread has a subprocess with a timeout"() {
    const meet = barrier(4);
    many(3, () => {
      Bun.spawn([process.env.BUN_UNDER_TEST, "-e", "await Bun.stdin.text()"], { timeout: 60_000, stdin: "pipe" });
      meet();
    });
    meet();
    console.log("ok");
    process.exit();
  },

  "spawnSync() waits for another Thread": () => withPipe(path => Bun.spawnSync(cat(path)).stdout.toString()),

  async "WebAssembly spins until another Thread has run"() {
    // (import "" "m" (memory 1 1 shared)) (func (export "f") (loop (br_if 0 (i32.eqz (i32.atomic.load (i32.const 0))))))
    const code =
      "0061736d0100000001040160000002080100016d0203010103020100070501016600000a10010e0003404100fe100200450d000b0b";
    const m = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
    const words = new Int32Array(m.buffer);
    await together(
      () => new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(code, "hex")), { "": { m } }).exports.f(),
      () => (Bun.sleepSync(20), Atomics.store(words, 0, 1)),
    );
  },

  "process.setgid() returns"() {
    tryToMoveMainThread();
    process.setgid(process.getgid());
    assert.ok(!tryToMoveMainThread());
  },

  "process.setgid() returns on a Thread"() {
    tryToMoveMainThread();
    new Thread(() => process.setgid(process.getgid())).join();
    assert.ok(!tryToMoveMainThread());
  },

  "process.exit() while each Thread has something open"() {
    const meet = barrier(5);
    many(4, async () => {
      const { port } = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
      await Bun.connect({ hostname: "127.0.0.1", port, socket: { data() {} } });
      setInterval(() => {}, 1000);
      new WebSocket(`ws://127.0.0.1:${port}`);
      meet();
    });
    meet();
    console.log("ok");
    process.exit();
  },

  "process.threadCpuUsage() counts what the main thread has used"() {
    const ticks = () => fs.readFileSync("/proc/thread-self/stat", "utf8").split(") ")[1].split(" ").slice(11, 13);
    const sum = parts => parts.reduce((total, each) => total + Number(each), 0);
    while (isLinux ? sum(ticks()) < 20 : sum(Object.values(process.threadCpuUsage())) < 200_000);
    tryToMoveMainThread();
    const { user, system } = process.threadCpuUsage();
    assert.ok(user + system >= 200_000);
  },

  "os.setPriority() changes that of the main thread"() {
    tryToMoveMainThread();
    os.setPriority(19);
    assert.strictEqual(os.getPriority(process.pid), 19);
  },

  async "a read that was given up stays so when the owner's join times out"() {
    for (let timeout = 20; ; timeout *= 2) {
      const start = controller => (controller.enqueue(new Uint8Array([97])), controller.close());
      const [response, hasAsked, hasSkipped] = [new Response(new ReadableStream({ start })), barrier(2), barrier(2)];
      const reader = new Thread(() => [response.text().catch(error => error.message), hasAsked(), hasSkipped()][0]);
      hasAsked();
      assert.throws(() => vm.runInNewContext("reader.join()", { reader }, { timeout }), /timed out/);
      // The owner answers in order.
      const later = new Response(new ReadableStream({ start }));
      await new Thread(() => later.text()).asyncJoin();
      hasSkipped();
      const result = await reader.asyncJoin();
      // The timeout came before the join.
      if (result === "a") continue;
      assert.match(result, /^Deadlock/);
      return assert.strictEqual(await response.text(), "a");
    }
  },

  async "the timeout of node:vm ends only its own Thread's script"() {
    const state = (globalThis.state = { timeouts: 0, never: 0 });
    const spin = (globalThis.spin = () => {
      while (Atomics.load(state, "timeouts") < 3);
    });
    const timesOut = code => () => {
      assert.throws(() => vm.runInThisContext(code, { timeout: 20 }), { code: "ERR_SCRIPT_EXECUTION_TIMEOUT" });
      Atomics.add(state, "timeouts", 1);
    };
    await together(spin, ...["for (;;);", "Atomics.wait(state, 'never', 0)", "new Thread(spin).join()"].map(timesOut));
  },

  async "a listener uses the WebAssembly memory of its Thread, which has ended"() {
    const controller = new AbortController();
    const { promise, resolve } = Promise.withResolvers();
    const memory = new Thread(() => {
      const memory = new WebAssembly.Memory({ initial: 1 });
      controller.signal.addEventListener("abort", () => resolve(Promise.try(() => memory.grow(1))));
      return memory;
    }).join();
    assert.throws(() => new Thread(() => memory.grow(1)).join(), ConcurrentAccessError);
    using keepsAlive = setInterval(() => {}, 1000);
    controller.abort();
    assert.strictEqual(await promise, 1);
  },

  async "each Thread hears of an abort and of its own garbage"() {
    const controller = new AbortController();
    const isListening = barrier(7);
    const listen = async () => {
      const heardOn = [];
      const registry = new FinalizationRegistry(() => (heardOn[0] = Thread.current));
      controller.signal.addEventListener("abort", () => (heardOn[1] = Thread.current));
      isListening();
      for (; !heardOn[0] || !heardOn[1]; await Bun.sleep(1)) (registry.register({}, 0), Bun.gc(true));
      assert.ok(heardOn.every(thread => thread === Thread.current));
    };
    await together(() => (isListening(), controller.abort()), ...Array(6).fill(listen));
  },

  "a Lock has waiters below native code and others"() {
    const [lock, meet] = [new Lock(), barrier(600)];
    const state = { count: 0 };
    const add = () => lock.hold(() => void (++state.count % 100 === 1 && Bun.sleepSync(1)));
    const contend = i => {
      meet();
      for (let round = 0; round < 3; round++) (i + round) % 3 ? add() : JSON.parse("0", add);
    };
    joinAll(many(600, contend));
    assert.strictEqual(state.count, 1800);
  },

  async "a Thread with an event loop is the holder of its asyncHold()"() {
    const hold = async () => {
      const [lock, condition] = [new Lock(), new Condition()];
      const timer = setInterval(() => condition.notify(), 1);
      await lock.asyncHold(() => {
        assert.throws(() => lock.hold(() => {}));
        return condition.asyncWait(lock);
      });
      clearInterval(timer);
    };
    await together(...Array(12).fill(hold));
  },

  async "Threads listen until there is no descriptor left"() {
    const [hasTried, state] = [barrier(300), { failed: 0 }];
    const listen = async () => {
      let listener;
      try {
        listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
      } catch {
        Atomics.add(state, "failed", 1);
      }
      await Bun.sleep(1);
      hasTried();
      listener?.stop();
    };
    await together(...Array(300).fill(listen));
    assert.ok(state.failed > 0 && state.failed < 300);
  },

  async "Threads that have ended give their descriptors back"() {
    const children = [];
    const job = {
      async "a closed socket"(allAreOpen) {
        const socket = await Bun.udpSocket({});
        allAreOpen();
        await Bun.sleep(1);
        socket.close();
      },
      "an unref'd listener"(allAreOpen) {
        Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }).unref();
        allAreOpen();
      },
      async "a child that has exited"(allAreOpen) {
        await Bun.spawn(["true"], { stdout: "ignore" }).exited;
        allAreOpen();
      },
      "a child that outlives its Thread"() {
        const child = Bun.spawn(["sleep", "100"], { stdout: "ignore" });
        child.unref();
        children.push(child.pid);
      },
    }[process.argv[3]];
    const count = () => fs.readdirSync("/dev/fd").length;
    async function fallsTo(limit, step) {
      for (const deadline = Date.now() + 4000; count() > limit && Date.now() < deadline;) await step();
      assert.ok(count() <= limit, `${count()} are open, which is more than ${limit}`);
    }
    const allocate = () => together(() => void Array.from({ length: 10_000 }, () => ({})));

    await together(async () => {
      (await Bun.udpSocket({})).close();
      await Bun.spawn(["true"], { stdout: "ignore" }).exited;
    });
    // One more watches the event loops.
    const atStart = count() + 1;
    for (let round = 0; round < 2; round++) {
      const allAreOpen = barrier(30);
      await together(...Array(30).fill(() => job(allAreOpen)));
      for (const pid of children.splice(0)) process.kill(pid);
      // A VM that is busy keeps a sixteenth of the limit.
      await fallsTo(atStart + 256 / 16, () => allocate().then(() => Bun.sleep(1)));
    }
    await together(() => void Bun.spawnSync(["true"]));
    // A VM tidies up half a second after it has last allocated.
    await allocate();
    await fallsTo(atStart, () => Bun.sleep(10));
  },

  async "a paused read goes on when its Thread has ended and later Threads are blocked"() {
    const [size, count] = [4_000_000, 8];
    // Only on Windows does a file belong to an event loop. The child exits at once, and leaves nothing but the pipe.
    const open = () =>
      isWindows
        ? Bun.file(process.execPath).slice(0, size).stream()
        : Bun.spawn(["sh", "-c", `head -c ${size} /dev/zero &`]).stdout;
    const respond = async () => {
      const reader = open().getReader();
      let next = await reader.read();
      const pull = async controller => {
        const { done, value } = next ?? (await reader.read());
        next = null;
        done ? controller.close() : controller.enqueue(value);
      };
      return new Response(new ReadableStream({ pull }));
    };
    const responses = await together(...Array(count).fill(respond));

    const [haveStarted, isDone] = [barrier(count + 1), latch()];
    const threads = many(count, async () => (await Bun.sleep(1), haveStarted(), isDone.wait()));
    haveStarted();
    const stalled = Promise.withResolvers();
    const timer = setTimeout(stalled.resolve, 30_000, "stalled");
    const sizes = responses.map(response => Promise.race([response.bytes().then(it => it.length), stalled.promise]));
    assert.deepStrictEqual(await Promise.all(sizes), Array(count).fill(size));
    clearTimeout(timer);
    isDone.open();
    joinAll(threads);
  },

  async "a paused pipe does not start one heir after another"() {
    const leavePaused = async () => {
      const child = Bun.spawn(["sh", "-c", "head -c 4000000 /dev/zero 2>/dev/null &"], { stderr: "ignore" });
      await Promise.all([child.stdout.getReader().read(), child.exited]);
      // The pipe fills up, and then a wakeup comes while the event loop is not polled. No result depends on that.
      await Bun.sleep(20);
      await Promise.all([fs.promises.stat("."), Bun.sleepSync(5)]);
    };
    await together(leavePaused);
    await Bun.sleep(100);
    // Each heir takes an ID.
    const { id } = new Thread(() => {});
    assert.ok(id < 100, `${id} Threads have started`);
  },

  async "a rewrite goes on when its Thread has ended and later Threads are blocked"() {
    const { promise, resolve } = Promise.withResolvers();
    const { text } = new Thread(() => {
      const own = new EventTarget();
      const rewriter = new HTMLRewriter()
        .on("a", { element: () => promise })
        .on("b", { element: () => void own.dispatchEvent(new Event("x")) });
      return { text: rewriter.transform(new Response("<a></a><b></b>")).text() };
    }).join();
    const [haveStarted, isDone] = [barrier(13), barrier(13)];
    const threads = many(12, () => (haveStarted(), isDone()));
    haveStarted();
    resolve();
    assert.strictEqual(await text, "<a></a><b></b>");
    isDone();
    joinAll(threads);
  },

  async "a Thread has the rest of its turn to handle what another has rejected"() {
    const handleLate = count => async () => {
      await Bun.sleep(1);
      const all = Array.from({ length: count }, () => Promise.withResolvers());
      if (count % 2) Bun.gc(true);
      new Thread(() => all.forEach(each => each.reject("late"))).join();
      await Promise.allSettled(all.map(each => each.promise));
    };
    await together(...[1, 2, 20, 600, 5000, 5001].map(handleLate));
  },

  async "a rejection is reported while the other Threads are blocked"() {
    const [isReported, state] = [barrier(13), { blocked: 0 }];
    process.on("unhandledRejection", thread => (assert.ok(thread === Thread.current), isReported()));
    const block = () => {
      Array.from({ length: 2000 }, () => void new Promise(() => {}));
      Atomics.add(state, "blocked", 1);
      isReported();
    };
    const reject = async () => {
      while (Atomics.load(state, "blocked") < 12) await Bun.sleep(1);
      // The promise takes the place of a dead one of theirs.
      Bun.gc(true);
      Promise.reject(Thread.current);
    };
    await together(reject, ...Array(12).fill(block));
  },

  async "a rejection is reported when its maker has ended and later Threads are blocked"() {
    for (const count of [1, 12]) {
      const { reject } = new Thread(() => Promise.withResolvers()).join();
      const [haveStarted, isReported] = [barrier(count + 1), barrier(count + 1)];
      process.once("unhandledRejection", isReported);
      const threads = many(count, () => (haveStarted(), isReported()));
      haveStarted();
      reject();
      await Promise.all(threads.map(thread => thread.asyncJoin()));
    }
  },

  async "a blocked Thread has the rest of its turn to handle what the main thread has rejected"() {
    const inChild = block => new Thread(async () => block(await 0)).join();
    for (const [endTurn, call] of [
      [() => Bun.sleep(1), block => block()],
      [() => new Lock().asyncHold(() => {}), inChild],
      [null, block => block()],
    ]) {
      const [isMade, isRejected, state] = [barrier(2), barrier(2), { reject: null }];
      const thread = new Thread(async () => {
        const promise = new Promise((_, reject) => (state.reject = reject));
        if (endTurn) await endTurn();
        call(() => (isMade(), isRejected()));
        return promise.catch(reason => reason);
      });
      isMade();
      state.reject("handled");
      // Time for a report that must not come.
      await Bun.sleep(20);
      isRejected();
      assert.strictEqual(await thread.asyncJoin(), "handled");
    }
  },

  "a Thread does not end before what it has started"() {
    const word = new Int32Array(new SharedArrayBuffer(4));
    const code = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
    const nap = () => [0, 1].forEach(() => Atomics.wait(word, 0, 0, 0.5));
    const expectSettled = threads =>
      joinAll(threads).forEach(each => assert.strictEqual(Bun.peek.status(each), "fulfilled"));
    for (const start of [
      () => Atomics.waitAsync(word, 0, 0, 0.3).value,
      () => WebAssembly.compile(code),
      () => crypto.subtle.digest("SHA-256", new Uint8Array(100_000)),
      () => crypto.subtle.digest("SHA-256", code),
    ]) {
      for (let round = 0; round < 5; round++) {
        expectSettled(many(100, async () => (nap(), await start(), nap())));
        new Thread(() => expectSettled(many(4, start))).join();
      }
    }
  },

  "a getter takes a Lock": () => assert.strictEqual(takeLockInGetters(), 600),
  "a getter takes a Lock until there is no room for another stack"() {
    const count = takeLockInGetters();
    assert.ok(count > 10 && count < 600);
  },
  async "a new Thread fails, and the others go on"() {
    const takeTurns = () => (Bun.sleepSync(1), Bun.sleepSync(1), "done");
    const finishFirst = await useUpStacks(takeTurns);
    // An idle carrier gives pages back. On Windows there are then more Threads than can have them.
    Bun.sleepSync(150);
    const finishSecond = await useUpStacks(takeTurns);
    const results = (await Promise.all([finishFirst(), finishSecond()])).flat();
    assert.ok(results.length >= 5 && results.every(result => result === "done"));
    assert.strictEqual(new Thread(takeTurns).join(), "done");
  },
  async "the next turn of a Thread waits for one"() {
    const [started, mail] = [latch(), latch()];
    const waiter = new Thread(async () => (started.open(), await mail.waitAsync())).asyncJoin();
    started.wait();
    const finish = await useUpStacks(() => Bun.sleepSync(30));
    mail.open();
    await finish();
    assert.strictEqual(await waiter, "ok");
  },
  async "a child runs its event loop on its joiner's"() {
    const finish = await useUpStacks(() => {
      let didSleep = false;
      new Thread(() => Bun.sleep(1).then(() => (Bun.gc(true), (didSleep = true)))).join();
      assert.ok(didSleep);
    });
    await finish();
  },
  "mapped kilobytes"() {
    new Thread(() => Bun.gc(true)).join();
    console.log(/VmData:\s*(\d+)/.exec(fs.readFileSync("/proc/self/status", "utf8"))[1]);
  },

  "the main thread stays where it is": () => assert.ok(!tryToMoveMainThread()),

  "waits below native code for Threads whose frames have been copied"() {
    const [first, second] = [barrier(2000), barrier(2000)];
    joinAll(many(2000, () => (first(), JSON.parse("0", second))));
  },

  "each Thread ends its own holds"() {
    const threads = many(8, i => {
      const [outer, inner] = [new Lock(), new Lock()];
      for (let round = 0; round < 8; round++) {
        outer.hold(() => {
          inner.hold(() => waysToGiveWay[(i + round) % waysToGiveWay.length]());
          inner.hold(() => {});
          assert.throws(() => outer.hold(() => {}), /not recursive/);
        });
      }
    });
    joinAll(threads);
  },

  "a bound function with many arguments blocks"() {
    const run = (...boxes) => {
      for (let round = 0; round < 3; round++) (Bun.sleepSync(1), Bun.gc(true));
      return boxes.reduce((sum, box) => sum + box.i, 0);
    };
    const bound = () => run.bind(null, ...Array.from({ length: 40 }, (_, i) => ({ i })));
    const threads = [new Thread(bound()), new Thread(bound()), ...many(2, () => new Lock().hold(bound()))];
    assert.deepStrictEqual(joinAll(threads), [780, 780, 780, 780]);
  },

  "a Thread spins until the one that it has woken has run"() {
    const state = { asked: 0, answered: 0 };
    const asker = new Thread(() => {
      for (let round = 1; round <= 2; round++) {
        // Until the sleeper has tidied up, for which it is woken anyway.
        for (const end = Date.now() + 200; Date.now() < end;);
        Atomics.store(state, "asked", round);
        Atomics.notify(state, "asked");
        while (Atomics.load(state, "answered") < round);
      }
    });
    for (let round = 0; round < 2; Atomics.store(state, "answered", ++round)) Atomics.wait(state, "asked", round);
    asker.join();
  },

  "a Thread spins until the three that it has woken have run"() {
    const state = { isOver: false, answers: 0 };
    const sleepers = many(3, () => {
      while (Atomics.wait(state, "isOver", false) === "ok") Atomics.add(state, "answers", 1);
    });
    for (let rounds = 0, expected = 0; rounds < 5;) {
      Bun.sleepSync(1);
      const woken = Atomics.notify(state, "isOver");
      if (woken === 3) rounds++;
      for (expected += woken; Atomics.load(state, "answers") < expected;);
    }
    Atomics.store(state, "isOver", true);
    Atomics.notify(state, "isOver");
    joinAll(sleepers);
  },

  "a carrier leaves the busy ones their part of the Threads that join another"() {
    const { busy, release } = occupyFourCarriers();
    const hasStarted = new Uint8Array(400);
    const tasks = many(400, i => (Atomics.store(hasStarted, i, 1), busy.join()));
    const startedOfHundred = i => hasStarted.subarray(100 * i, 100 * i + 100).filter(Boolean).length;
    release(1);
    while (startedOfHundred(3) < 20) Bun.sleepSync(1);
    // Nothing announces that the carrier has stopped.
    for (let looks = 0; looks < 20 && startedOfHundred(0) <= 35; looks++) Bun.sleepSync(1);
    const counts = [0, 1, 2, 3].map(startedOfHundred);
    release(4);
    joinAll(tasks);
    for (const count of counts) assert(count >= 20 && count <= 35, String(counts));
  },

  "a carrier that has taken its part still starts the children of a busy Thread"() {
    const state = { tasks: 0, children: 0 };
    const { busy, release } = occupyFourCarriers(() => {
      while (Atomics.load(state, "tasks") < 90);
      for (let i = 0; i < 12; i++) {
        for (const end = performance.now() + 3; performance.now() < end;);
        new Thread(() => Atomics.add(state, "children", 1));
        while (Atomics.load(state, "children") === i);
      }
    });
    const tasks = many(400, () => (Atomics.add(state, "tasks", 1), busy.join()));
    release(1);
    while (Atomics.load(state, "children") < 12) Bun.sleepSync(1);
    release(4);
    joinAll(tasks);
  },

  "one carrier takes all of a chain"() {
    const state = { started: 0 };
    let { busy: last, release } = occupyFourCarriers();
    for (let i = 0; i < 200; i++) last = new Thread(before => (Atomics.add(state, "started", 1), before.join()), last);
    release(1);
    while (Atomics.load(state, "started") < 200) Bun.sleepSync(1);
    release(4);
    last.join();
  },

  "a Thread spins until all that join it have started"() {
    const state = { started: 0 };
    const spinner = new Thread(() => {
      while (Atomics.load(state, "started") < 300);
    });
    joinAll(many(300, () => (Atomics.add(state, "started", 1), spinner.join())));
  },

  "graphs of Threads that join each other"() {
    const size = 600;
    const inputsOf = i => (i < 24 ? [] : [1, 5, 11].map(k => i - (i % 24) - 24 + ((i + k) % 24)));
    const combine = (i, inputs) => inputs.reduce((hash, input) => (Math.imul(hash, 31) + input) | 0, i);
    const outcomeOf = thread => {
      try {
        return thread.join();
      } catch (thrown) {
        return thrown;
      }
    };
    const build = () => {
      const runs = new Int32Array(size);
      const task = (i, inputs) => {
        Atomics.add(runs, i, 1);
        if (i < 24) while (!Atomics.load(runs, 100)) Bun.sleepSync(1);
        const value = combine(i, inputs.map(outcomeOf));
        if (i % 7 === 0) throw value;
        if (i % 5) return value;
        const meet = barrier(2);
        const child = new Thread(() => (meet(), value));
        meet();
        return child.join();
      };
      const threads = [];
      const threadOf = i => threads[i];
      for (let i = 0; i < size; i++) threads.push(new Thread(task, i, inputsOf(i).map(threadOf)));
      return { values: threads.map(outcomeOf), eachRanOnce: runs.every(count => count === 1) };
    };
    const values = [];
    const valueOf = i => values[i];
    for (let i = 0; i < size; i++) values.push(combine(i, inputsOf(i).map(valueOf)));
    const other = new Thread(build);
    for (const result of [build(), other.join()]) assert.deepStrictEqual(result, { values, eachRanOnce: true });
  },

  "native threads keep their affinity"() {
    const affinityOf = task => fs.readFileSync(`/proc/self/task/${task}/status`, "utf8").match(/Cpus_allowed:.*/)[0];
    const spin = () => {
      for (const end = performance.now() + 0.02; performance.now() < end;);
    };
    for (let round = 0; round < 300; round++) joinAll(many(32, spin));
    const meet = barrier(8);
    const seen = joinAll(many(8, () => (meet(), affinityOf(kernelThread()))));
    assert.deepStrictEqual(seen, new Array(8).fill(affinityOf(process.pid)));
  },

  "each stack ends in a guard"() {
    const memory = fs.openSync("/proc/self/mem");
    function readHere(descriptor, size, position) {
      const buffer = Buffer.alloc(size);
      return buffer.toString("latin1", 0, fs.readSync(descriptor, buffer, 0, size, position));
    }
    function hasGuard() {
      const descriptor = fs.openSync("/proc/thread-self/syscall");
      const stackPointer = Number(readHere(descriptor, 256, 0).split(" ").at(-2));
      fs.closeSync(descriptor);
      const end = stackPointer - 8 * 2 ** 20;
      for (const [, address] of fs.readFileSync("/proc/self/maps", "latin1").matchAll(/-(\w+) ---p/g))
        if (parseInt(address, 16) > end && parseInt(address, 16) < stackPointer) return true;
      try {
        for (let address = stackPointer; address > end; address -= 2 ** 16) readHere(memory, 1, address);
      } catch (error) {
        return error.code === "EIO";
      }
      return false;
    }
    // The last one waits until it is alone, or a helper would read for it.
    const [started, meet] = [barrier(101), barrier(101)];
    const others = many(100, () => JSON.parse("0", () => (started(), meet())));
    started();
    assert(new Thread(() => JSON.parse("0", () => (meet(), joinAll(others), hasGuard()))).join());
  },

  "a wait below native code for a Thread of the same stack"() {
    const [first, second] = [barrier(2), barrier(2)];
    const plain = new Thread(() => (first(), Bun.sleepSync(5), second()));
    const belowNative = new Thread(() => (first(), JSON.parse("0", second)));
    joinAll([plain, belowNative]);
  },
};

await cases[process.argv[2]]();
console.log("ok");
