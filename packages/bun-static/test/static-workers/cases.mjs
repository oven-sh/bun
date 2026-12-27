// A case runs in the main thread, and a job in a worker. Only those that start with "engine" may need that.
import { AsyncLocalStorage } from "node:async_hooks";
import { once } from "node:events";
import { openSync, readFile, readFileSync, writeFile, writeFileSync } from "node:fs";
import threads, { Worker as NodeWorker, parentPort, receiveMessageOnPort } from "node:worker_threads";
import { describe, ofEngine, plain } from "./values.mjs";

const start = (job, data, options) =>
  new NodeWorker(new URL("./worker.mjs", import.meta.url), { workerData: { job, data }, ...options });
const post = (...args) => parentPort.postMessage(...args);
const startEngine = () => new Bun.Transpiler();
const newCells = () => new Int32Array(new SharedArrayBuffer(16));

/** Prints its events. */
function follow(worker) {
  worker.on("message", x => console.log("message", x));
  worker.on("error", error => console.log("error", String(error), error?.code));
  return new Promise(resolve => worker.on("exit", code => resolve(console.log("exit", code, worker.threadId))));
}

function attempt(f) {
  try {
    return (f(), true);
  } catch (error) {
    console.log(error.name, error.code, error.message);
  }
}

async function echoAll(makers) {
  const worker = start("echo");
  for (const make of makers)
    if (attempt(() => worker.postMessage(make()))) console.log(describe((await once(worker, "message"))[0]));
  await worker.terminate();
}

const ENDINGS = {
  nothing() {},
  code: () => (process.exitCode = 3),
  exit: () => (process.exit(4), post("unreachable")),
  throws() {
    throw Object.assign(new TypeError("thrown"), { code: "CODE" });
  },
  later: () => setTimeout(ENDINGS.throws, 1),
  rejects: () => Promise.reject(new Error("rejected")),
  uncloneable: () => Promise.reject(Symbol("reason")),
  primitive: () => Promise.reject(5),
  rejectionHandled: () => (process.once("unhandledRejection", error => post(error.message)), ENDINGS.rejects()),
  rejectionCaught: () => (process.once("uncaughtException", error => post(error.message)), ENDINGS.rejects()),
  handled: () => (process.once("uncaughtException", error => post(error.message)), ENDINGS.later()),
};

const BUSY = {
  idle: () => setInterval(() => {}, 1e6),
  computes() {
    for (;;);
  },
  allocates() {
    for (let list = []; ;) list = [list.length, {}];
  },
  waits: () => Atomics.wait(newCells(), 0, 0),
  posts() {
    for (const { port1, port2 } = new MessageChannel(); ;) (port1.postMessage(newCells()), receiveMessageOnPort(port2));
  },
};

async function endAll(withEngine) {
  for (const name in ENDINGS) (console.log(name), await follow(start("end", [name, withEngine])));
}

async function stopAll(withEngine) {
  for (const name in BUSY) {
    const worker = start("busy", [name, withEngine]);
    const ended = follow(worker);
    await once(worker, "message");
    (console.log(name, await worker.terminate()), await ended, console.log(await worker.terminate()));
  }
}

export const jobs = {
  readPaths(paths) {
    // The console has another port, so its output may overtake a message.
    for (const path of paths)
      try {
        post(readFileSync(path, "utf8"));
      } catch (error) {
        post(String(error));
      }
  },
  lastWords(cells) {
    Atomics.wait(cells, 0, 0);
    process.on("exit", () => (Atomics.store(cells, 1, 1), Atomics.notify(cells, 1)));
    for (let n = 0; n < 5; n++) console.log(n);
    throw undefined;
  },
  echo: () => parentPort.on("message", x => post(x, x?.port2 && [x.port2])),
  end([name, withEngine]) {
    if (withEngine) startEngine();
    for (const event of ["beforeExit", "exit"]) process.on(event, code => post([event, code]));
    ENDINGS[name]();
  },
  busy([name, withEngine]) {
    if (withEngine) startEngine();
    process.on("exit", () => post("unreachable"));
    (post("busy"), BUSY[name]());
  },
  facts({ pid, ppid }) {
    if (process.env.WITH_ENGINE)
      post(
        process.getBuiltinModule("node:vm").runInThisContext("[process.pid, process.ppid].join()") ===
          [pid, ppid].join(),
      );
    const { isMainThread, threadId, threadName } = threads;
    post([isMainThread, Bun.isMainThread, threadId, threadName, process.pid === pid, process.ppid === ppid]);
    post([
      process.argv.slice(2),
      process.env.FIRST,
      process.env.SECOND,
      threads.getEnvironmentData("key"),
      process.cwd(),
    ]);
    process.env.FIRST = "changed";
    try {
      process.chdir("/tmp");
    } catch (error) {
      post(error.code);
    }
  },
  count(cells) {
    for (let n = 0; n < 20000; n++) {
      while (Atomics.compareExchange(cells, 0, 0, 1)) Atomics.wait(cells, 0, 1);
      cells[1]++;
      (Atomics.store(cells, 0, 0), Atomics.notify(cells, 0, 1));
      if (n % 100 === 0) Atomics.add(new BigInt64Array(cells.buffer), 1, 2n ** 31n);
    }
  },
  wake(cells) {
    while (!Atomics.notify(cells, 0));
  },
  answer({ port, cells }) {
    port.once("message", x => (port.postMessage(x + 1), Atomics.store(cells, 0, 1), Atomics.notify(cells, 0)));
  },
  nest(depth) {
    if (depth) start("nest", depth - 1).on("message", list => post([threads.threadId, ...list]));
    else (post([]), BUSY.idle());
  },
  broadcast() {
    const channel = new BroadcastChannel("name");
    channel.onmessage = ({ data }) => (Atomics.add(data, 0, 1), channel.close());
    post("ready");
  },
  async print() {
    console.log("logged", { a: [1] });
    for await (const chunk of process.stdin) process.stdout.write(chunk);
    console.error("to stderr");
  },
  random: () =>
    post([
      Math.random(),
      crypto.randomUUID(),
      crypto.getRandomValues(new Int32Array(2)).join(),
      Bun.randomUUIDv7().slice(-12),
    ]),
  kill: () => (process.kill(process.pid, "SIGTERM"), BUSY.idle()),
  hammer({ port, cells }) {
    (Atomics.store(cells, 0, 1), Atomics.notify(cells, 0));
    for (let n = 0; ; n++) {
      const { port1 } = new MessageChannel();
      port.postMessage([newCells(), port1, "x".repeat((n * 997) % 50000)], [port1]);
      (receiveMessageOnPort(port), Atomics.notify(cells, 1), new BroadcastChannel("name").close());
    }
  },
  leaveReads([long, last]) {
    for (let n = 0; n < 10000; n++) readFile(long, () => {});
    writeFile(last, String(Date.now()), () => {});
    process.exit();
  },
  flood() {
    for (let n = 0; n < 20000; n++) post(n);
  },
  serve() {
    post(Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("served") }).url.href);
  },
  spawn: async () => post(await Bun.spawn(["echo", "spawned"]).stdout.text()),
  signal: () => (process.on("SIGUSR2", () => post("unreachable")), process.kill(process.pid, "SIGUSR2")),
  thread: () => threads.postMessageToThread(0, "direct").then(clearInterval.bind(null, BUSY.idle())),
};

/** The test does more for these than to compare them. */
export const special = {
  inherited: () => follow(start("readPaths", ["/dev/fd/9", `/dev/fd/${openSync("/dev/null")}`])),
  backlog() {
    for (const text of ["", "x".repeat(10000)]) {
      const [slow, fast] = [new MessageChannel(), new MessageChannel()];
      for (let n = 0; n < (text ? 5e3 : 2e6); n++) {
        if (text || n % 1000 === 0) slow.port1.postMessage(n);
        (fast.port1.postMessage(text), receiveMessageOnPort(fast.port2));
      }
      let count = 0;
      // The code of a program with an upper heap is shared too, but cannot be written.
      const parts = [...readFileSync("/proc/self/smaps", "utf8").matchAll(/ rw-s [^]*?Rss:\s*(\d+)/g)];
      const kilobytes = parts.map(part => +part[1]).reduce((a, b) => a + b);
      while (receiveMessageOnPort(slow.port2)?.message === count * (text ? 1 : 1000)) count++;
      console.log(count, kilobytes < 4000);
    }
  },
  async pendingReads() {
    const long = `${process.argv[3]}/long`;
    writeFileSync(long, Buffer.alloc(100000));
    let least = Infinity;
    for (let n = 0; n < 5; n++) {
      await once(start("leaveReads", [long, long + n]), "exit");
      least = Math.min(least, Date.now() - readFileSync(long + n, "utf8"));
    }
    console.log(least < 1000 ? "left" : "awaited");
  },
  async lasting() {
    await Promise.all(Object.keys(BUSY).map(name => once(start("busy", [name]), "message")));
    console.log("ready");
  },
  killed: () => follow(start("kill")),
  user: () => attempt(() => process[process.argv[3]](process.getuid())),
  async races() {
    for (let n = 0; n < 200; n++) {
      const cells = newCells();
      const { port1, port2 } = new MessageChannel();
      const worker = start("hammer", { port: port2, cells }, { transferList: [port2] });
      if (n % 4) Atomics.wait(cells, 0, 0);
      for (let k = 0; k < 5 * n; k++) (port1.postMessage([k, cells]), receiveMessageOnPort(port1));
      await worker.terminate();
      while (receiveMessageOnPort(port1));
    }
    console.log("done");
  },
};

export const cases = {
  // The error may overtake the output, unless both arrive while the parent listens and is busy.
  lastWords() {
    const cells = newCells();
    start("lastWords", cells).on("error", error => (console.log(error), process.exit()));
    (Atomics.store(cells, 0, 1), Atomics.notify(cells, 0), Atomics.wait(cells, 1, 0));
  },
  clones() {
    const [{ port1, port2 }, other] = [new MessageChannel(), new MessageChannel()];
    const cells = new Int32Array(new (class extends SharedArrayBuffer {})({ valueOf: () => 8 }));
    const port = structuredClone(port1, { transfer: [port1] });
    const tagged = { [Symbol.toStringTag]: "Own", 2: /a/g, 1: structuredClone(cells), port: other.port1 };
    port.postMessage(tagged, [other.port1]);
    const { message } = receiveMessageOnPort(port2);
    message.port.postMessage((message[1][0] = 7));
    console.log(Object.keys(message), message[2], cells, receiveMessageOnPort(other.port2));
  },
  values: () => echoAll(plain),
  endings: () => endAll(false),
  stops: () => stopAll(false),
  engineValues: () => echoAll([...ofEngine, ...plain]),
  engineEndings: () => (startEngine(), endAll(true)),
  engineStops: () => (startEngine(), stopAll(true)),
  engineShared: () => (startEngine(), cases.shared()),
  engineModules: () => ((process.env.WITH_ENGINE = "1"), cases.modules()),
  engineFacts: () => ((process.env.WITH_ENGINE = "1"), cases.facts()),
  engineWorker: () =>
    follow(
      new NodeWorker("./" + "missing".toUpperCase() + ".js").on(
        "error",
        error => ((error.message = "not found"), (error.code = undefined)),
      ),
    ),

  async facts() {
    ((process.env.FIRST = "first"), process.chdir("/"), threads.setEnvironmentData("key", { a: 1 }));
    process.on("worker", worker => console.log("worker", worker instanceof NodeWorker));
    const { pid, ppid } = process;
    await follow(start("facts", { pid, ppid }).on("online", () => console.log("online")));
    await follow(start("facts", { pid, ppid }, { name: "name", argv: [1, "b"], env: { SECOND: 2 } }));
    console.log(process.env.FIRST, threads.isMainThread, threads.workerData, parentPort);
    for (const options of [{ env: 1 }, { argv: 1 }, { workerData: Symbol() }]) attempt(() => start("", 0, options));
  },

  async transfers() {
    const worker = start("echo");
    const bytes = new Uint8Array(1 << 20).fill(1);
    const { port1, port2 } = new MessageChannel();
    port1.postMessage("queued");
    worker.postMessage({ bytes, port2 }, [bytes.buffer, port2]);
    const [back] = await once(worker, "message");
    console.log(bytes.length, back.bytes.length, back.bytes.at(-1), receiveMessageOnPort(back.port2));
    const buffer = new ArrayBuffer(1);
    // prettier-ignore
    for (const list of [1, [1], [{}], [bytes.buffer], [buffer, buffer], [port1], [port2], [new SharedArrayBuffer(1)], { transfer: 1 }, [back.port2, back.port2]])
      attempt(() => port1.postMessage(0, list));
    attempt(() => port1.postMessage([buffer, Symbol()], [buffer]));
    attempt(() => port1.postMessage(bytes));
    console.log(buffer.detached);
    worker.postMessage(0, { transfer: new Set([back.port2, buffer]) });
    await Promise.all([once(port1, "close"), worker.terminate()]);
    console.log(buffer.detached, port1.hasRef());
  },

  async shared() {
    const cells = newCells();
    await Promise.all([0, 1, 2].map(() => once(start("count", cells), "exit")));
    console.log(cells, Atomics.load(new BigUint64Array(cells.buffer), 1), new Int32Array(cells.buffer.slice(4, 8)));
    console.log(Atomics.wait(cells, 0, 1), Atomics.wait(cells, 0, 0, 1), Atomics.waitAsync(cells, 0, 0, 0));
    const timer = BUSY.idle();
    console.log(await Atomics.waitAsync(cells, 0, 0, 1).value);
    start("wake", cells);
    (console.log(await Atomics.waitAsync(cells, 0, 0).value), clearInterval(timer));
  },

  synchronous() {
    const [{ port1, port2 }, cells] = [new MessageChannel(), new Int32Array(new SharedArrayBuffer(1 << 20), 4096)];
    start("answer", { port: port2, cells }, { transferList: [port2] }).unref();
    (port1.postMessage(1), Atomics.wait(cells, 0, 0));
    console.log(receiveMessageOnPort(port1), receiveMessageOnPort(port1));
  },

  collected() {
    const { port1, port2 } = new MessageChannel();
    let sum = 0;
    for (let n = 0; n < 3000; n++) {
      const bytes = new Uint8Array(new SharedArrayBuffer(n % 2 ? 100 : 4 << 20));
      const other = new MessageChannel().port1;
      port1.postMessage([(bytes[99]++, bytes), other], [other]);
      sum += receiveMessageOnPort(port2).message[0][99];
    }
    console.log(sum);
  },

  async engineKeepsBytes() {
    const code = `
      const { parentPort, workerData } = require("node:worker_threads");
      parentPort.once("message", () => parentPort.postMessage(workerData.map(bytes => bytes[7999]++).join()));`;
    const filled = (_, n) => new Uint8Array(new SharedArrayBuffer(n % 2 ? 8000 : 100000)).fill(n + 1);
    const worker = new NodeWorker(code, { eval: !!code, workerData: Array.from({ length: 20 }, filled) });
    await once(worker, "online");
    for (let n = 0; n < 5; n++) (Bun.gc(true), await Bun.sleep(1));
    worker.postMessage(0);
    console.log(await once(worker, "message"));
  },

  async random() {
    const lists = await Promise.all([0, 1, 2].map(() => once(start("random"), "message")));
    console.log(new Set(lists.flat(2)).size);
  },

  async nested() {
    const worker = start("nest", 3);
    console.log(await once(worker, "message"), await worker.terminate());
  },

  unreferenced: async () => void start("busy", ["computes"]).unref(),

  async broadcast() {
    const [workers, cells] = [[start("broadcast"), start("broadcast")], newCells()];
    await Promise.all(workers.map(worker => once(worker, "message")));
    new BroadcastChannel("name").unref().postMessage(cells);
    await Promise.all(workers.map(worker => once(worker, "exit")));
    console.log(cells);
  },

  async stdio() {
    await follow(start("print", 0, { stderr: true }));
    const worker = start("print", 0, { stdin: true, stdout: true, stderr: true });
    worker.stdin.end("input");
    console.log((await Promise.all([worker.stdout.toArray(), worker.stderr.toArray()])).map(list => list.join("")));
  },

  async order() {
    const storage = new AsyncLocalStorage();
    let next = 0;
    const worker = storage.run("store", () => start("flood"));
    await once(
      worker.on("message", n => (next += n === next && storage.getStore() === "store")),
      "exit",
    );
    console.log(next);
  },

  async system() {
    const worker = start("serve");
    const [url] = await once(worker, "message");
    console.log(await (await fetch(url)).text(), Object.keys(await worker.cpuUsage()), await worker.terminate());
    console.log(await fetch(url).catch(() => "closed"));
    await follow(start("spawn"));
    const timer = BUSY.idle();
    console.log((await Promise.all([once(process, "SIGUSR2"), follow(start("signal"))]))[0]);
    console.log((await Promise.all([once(process, "workerMessage"), follow(start("thread"))]))[0]);
    clearInterval(timer);
  },

  async modules() {
    for (const workerData of ["resolve", "reject", "never"]) {
      const worker = new NodeWorker(new URL("./awaits.mjs", import.meta.url), { workerData });
      (worker.postMessage("after"), await follow(worker));
    }
    await follow(new NodeWorker(new URL("./common.cjs", import.meta.url)));
  },

  async web() {
    for (const last of ["throw", "exit", "leave", "terminate"]) {
      const worker = new Worker(new URL("./web.ts", import.meta.url).href);
      const { port1, port2 } = new MessageChannel();
      worker.addEventListener("open", () => console.log("open"));
      worker.onerror = event => console.log(event.message, event.error);
      worker.onmessage = ({ data }) => (console.log(data), data[0] === "terminate" && worker.terminate());
      (worker.postMessage("first", [port2]), worker.postMessage(last));
      const [{ code, wasClean, reason }] = await once(worker, "close");
      console.log(code, wasClean, reason, receiveMessageOnPort(port1));
    }
  },
};
