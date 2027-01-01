// `worker-errors-fixture.js <name> [parent]` runs a Worker that fails, and prints what its parent hears until it terminates it.
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

function gate() {
  const word = new Int32Array(new SharedArrayBuffer(4));
  return {
    open: () => (Atomics.store(word, 0, 1), Atomics.notify(word, 0)),
    wait: () => Atomics.wait(word, 0, 0),
  };
}

function fail(message) {
  throw new Error(message);
}

const failSoon = () => void setTimeout(fail, 0, "first");

const cases = {
  "a thread that reports success"() {
    const [exiting, posted] = [gate(), gate()];
    process.on("exit", () => (exiting.open(), posted.wait()));
    new Thread(failSoon);
    exiting.wait();
    parentPort.postMessage("ok");
    posted.open();
  },

  "a thread that fails too"() {
    const exiting = gate();
    const other = new Thread(() => void setTimeout(() => (exiting.wait(), fail("second"))));
    process.on("exit", () => (exiting.open(), other.join()));
    failSoon();
  },

  "a Lock that is never released"() {
    const lock = new Lock();
    process.on("exit", () => lock.hold(() => {}));
    lock.asyncHold(() => new Thread(failSoon).asyncJoin());
  },

  "a thread that awaits what never comes"() {
    const done = gate();
    globalThis.pending = Promise.withResolvers();
    new Thread(async () => (await globalThis.pending.promise, done.open()));
    process.on("exit", done.wait);
    failSoon();
  },

  "no thread"() {
    process.on("exit", () => parentPort.postMessage("from the listener"));
    failSoon();
  },

  "no thread any more"() {
    new Thread(() => {}).join();
    cases["no thread"]();
  },
};

function startWorker(name) {
  const worker = new Worker(new URL("./worker-errors-fixture.js", import.meta.url), { workerData: name });
  let hasHeard = false;
  function hear(line) {
    if (name.startsWith("no thread")) return console.log(line);
    if (!hasHeard) console.log(line);
    hasHeard = true;
    worker.terminate();
  }
  worker.on("message", data => hear("message " + data));
  worker.on("error", error => hear("error " + error.message));
  // What it posts before this thread listens would be queued behind its error.
  worker.postMessage("start");
}

if (!isMainThread) parentPort.once("message", cases[workerData]);
else if (process.argv[3] === "a Thread") new Thread(startWorker, process.argv[2]);
else startWorker(process.argv[2]);
