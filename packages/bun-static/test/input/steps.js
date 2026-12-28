// Each argument is a step. Descriptor 3 is the other end of stdin, so that input comes at a known moment.
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn, spawnSync } from "node:child_process";
import { pbkdf2 } from "node:crypto";
import { once } from "node:events";
import { closeSync, readdirSync, readFileSync, readSync, writeSync } from "node:fs";
import { createInterface } from "node:readline";
import { finished, Readable } from "node:stream";
import { isatty } from "node:tty";

const log = (...words) => writeSync(1, words.join(" ") + "\n");
const shown = chunk => (chunk ? JSON.stringify(Buffer.from(chunk).toString()) : "end");
const inEngine = code => new Function("log", "shown", "/* bun:jsc */" + code)(log, shown);
const stream = () => Bun.stdin.stream();
let [fed, reader] = [0];

async function print(chunks) {
  for await (const chunk of chunks) log(chunk.constructor.name, shown(chunk));
}
/** A line for another process. The program has time to take it first. */
const TYPE_AND_READ = "echo theirs >&3; sleep 0.3; echo child: $(timeout --foreground 2 head -n 1)";
const shell = (start, script) => start("sh", ["-c", script], { stdio: [0, 1, 2, 3] });
const afterTicks = (count, f) => (count ? process.nextTick(afterTicks, count - 1, f) : f());
const describe = chunk => log(chunk.constructor.name, shown(chunk), chunk.byteOffset, chunk.buffer.byteLength);
const onKeys = chunk => log("keys", shown(chunk));
function onReadable() {
  for (let chunk; (chunk = process.stdin.read());) onKeys(chunk);
}
/** The next step does not wait for these. */
const readers = {
  async crossWatchedSlice() {
    const slice = Bun.stdin.slice(2).stream();
    finished(slice, () => {});
    return new Function("x", "/* bun:jsc */ return Bun.write('/dev/null', x)")(slice);
  },
  read: async () => shown((await (reader ??= stream().getReader()).read()).value),
  readKind: async () => describe((await (reader ??= stream().getReader()).read()).value),
  cancel: () => (reader ?? stream()).cancel(),
  chunks: () => print(stream()),
  iterate: () => print(process.stdin),
  fromWeb: () => print(Readable.fromWeb(stream())),
  other: () => print(Bun.file(0).stream()),
  byPath: () => print(Bun.file("/dev/stdin").stream()),
  slice: () => print(Bun.stdin.slice(1, 4).stream()),
  text: async () => shown(await stream().text()),
  whole: async () => shown(await Bun.stdin.text()),
  wholeByPath: async () => shown(await Bun.file("/dev/stdin").text()),
  write: async () => (await Bun.write(`${process.pid}`, stream()), shown(readFileSync(`${process.pid}`))),
  finished: () => new Promise(resolve => finished(stream(), resolve)),
  async line() {
    for await (const line of console) return line;
  },
  async lines() {
    for await (const line of console) log(line);
  },
  engineRead: () => inEngine("return Bun.stdin.stream().getReader().read().then(({ value }) => shown(value))"),
};
const steps = {
  feed: () => writeSync(3, `line ${++fed}\n`),
  end: () => (isatty(0) ? writeSync(3, "\x04") : closeSync(3)),
  turn: () => new Promise(setImmediate),
  // A terminal passes input on in the background.
  wait: async () => (await Bun.sleep(isatty(0) ? 100 : 1), await steps.turn(), steps.turn()),
  child: () => Bun.spawn(["sleep", "0.05"]).exited,
  lock: () => (reader = stream().getReader()),
  release: () => (reader = reader.releaseLock()),
  locked: () => log(stream().locked),
  listen: () => process.stdin.on("data", chunk => log("data", shown(chunk))).on("end", () => log("end")),
  listenKinds: () => process.stdin.on("data", describe),
  listenInContext() {
    const storage = new AsyncLocalStorage();
    storage.run("store", () => process.stdin.on("readable", () => (log(storage.getStore()), onReadable())));
  },
  errors: () => process.stdin.on("error", report("error")),
  first: () => new Promise(resolve => process.stdin.once("data", resolve)),
  async ask() {
    const lines = createInterface({ input: process.stdin });
    (log(await new Promise(resolve => lines.question("", resolve))), lines.close());
  },
  take: () => process.stdin.ref().setRawMode(true).on("data", onKeys),
  takeReadable: () => process.stdin.ref().setRawMode(true).on("readable", onReadable),
  give: () => process.stdin.setRawMode(false).off("data", onKeys).off("readable", onReadable).unref(),
  edit: () => once(shell(spawn, TYPE_AND_READ), "close"),
  editSync: () => shell(spawnSync, TYPE_AND_READ),
  /** As ^Z and "fg", with input for the program that is there when it goes on. */
  suspend() {
    const waitForStop = "until grep -q '^State:.T' /proc/$PPID/status; do sleep 0.01; done";
    shell(spawn, `${waitForStop}; ${TYPE_AND_READ}; echo ours >&3; sleep 0.2; kill -CONT $PPID`);
    const [continued, timer] = [once(process, "SIGCONT"), setTimeout(() => {}, 30_000)];
    process.kill(process.pid, "SIGSTOP");
    return continued.then(() => clearTimeout(timer));
  },
  /** As a consumer that cannot keep up. */
  stutter: () => process.stdin.on("data", () => (process.stdin.pause(), afterTicks(3, () => process.stdin.resume()))),
  largest() {
    let most = 0;
    process.stdin.on("data", chunk => (most = Math.max(most, chunk.length))).on("end", () => log(most));
  },
  exit: () => process.exit(),
  deafen: () => process.stdin.setRawMode(false).off("data", onKeys).unref(),
  /** Nothing but a read keeps the process alive until then. */
  feedLater: () => setTimeout(steps.feed, 50).unref(),
  feedBulk: () => writeSync(3, Buffer.alloc(50_000)),
  /** As a writer that wakes up after the first chunk has been read. */
  feedAfterChunk: () => process.stdin.once("data", () => setImmediate(() => (steps.feed(), steps.end())).unref()),
  feedAtEachChunk: () => process.stdin.on("data", steps.feedBulk),
  /** More than unref() waits for. */
  feedMuch: () =>
    new Promise(resolve => {
      let count = 100;
      const timer = setInterval(() => {}, 1000);
      const next = () =>
        count-- ? steps.feedBulk() : (clearInterval(timer), process.stdin.off("data", next), resolve());
      (process.stdin.on("data", next), next());
    }),
  feedAtChunk: () => process.stdin.once("data", steps.feed),
  feedBulkAtChunk: () => process.stdin.once("data", steps.feedBulk),
  endAtChunk: () => process.stdin.once("data", steps.end),
  ignore: () => process.stdin.removeAllListeners("data"),
  async weighChunk() {
    await (steps.feed(), steps.first());
    Bun.gc(true);
    // "heapUsed" would count pages that are nearly empty, and their number depends on the layout.
    log(process.memoryUsage().arrayBuffers >> 10, "KB");
  },
  endBeforeExit: () => process.once("beforeExit", steps.end),
  finishBeforeExit: () => process.once("beforeExit", () => (steps.feedBulk(), steps.end(), steps.wait())),
  floodAfterBeforeExit: () =>
    process.once("beforeExit", () => steps.wait().then(() => (steps.feedAtEachChunk(), steps.feedBulk()))),
  count() {
    let length = 0;
    process.stdin.on("data", chunk => (length += chunk.length)).on("end", () => log(length));
  },
  unrefAtChunk: () => process.stdin.once("data", () => process.stdin.unref()),
  awaitEnd: () => process.stdin.on("end", () => log("end")),
  leaveAtChunk: () => process.stdin.once("data", () => process.stdin.unref().removeAllListeners("data")),
  leaveAfterChunk() {
    const leave = () => (process.stdin.removeAllListeners("data"), steps.feed());
    process.stdin.once("data", () => setImmediate(leave).unref());
  },
  /** It has no listener between two chunks. */
  countOneByOne() {
    let length = 0;
    const next = () => once(process.stdin, "data").then(([chunk]) => ((length += chunk.length), next()));
    (next(), process.stdin.on("end", () => log(length)));
  },
  unrefAtEachChunk: () => process.stdin.on("data", () => process.stdin.ref().unref()),
  timeout: () => Bun.sleep(20),
  async drop() {
    const count = () => readdirSync("/proc/self/fd").length;
    const most = count() + 50;
    for (let n = 0; n < 200; n++)
      Bun.file(n % 2 ? "/dev/stdin" : 0)
        .stream()
        .getReader()
        .releaseLock();
    for (let n = 0; n < 100 && count() > most; n++) (Bun.gc(true), await Bun.sleep(5));
    log(count() <= most);
  },
  awaitWhole: () => Bun.stdin.bytes(),
  awaitWholeByPath: () => Bun.file("/dev/stdin").bytes(),
  task: () => Bun.file("/").stat(),
  /** The result of a thread, which comes with a timeout overdue. */
  lateTask: () =>
    new Promise(resolve => {
      pbkdf2("a", "b", 5000, 8, "sha1", () => (log("task"), resolve()));
      (setTimeout(log, 1, "timeout"), Bun.sleepSync(100));
    }),
  readSync: () => log(readSync(0, Buffer.alloc(100))),
  engine: () => inEngine(""),
  engineLock: () => inEngine("Bun.stdin.stream().getReader()"),
  cross: () => inEngine("log(Bun.stdin.stream().locked)"),
  engineListen: () => inEngine("process.stdin.on('data', chunk => log('there', shown(chunk)))"),
  same() {
    log(process.stdin === inEngine("return process.stdin"), stream() === inEngine("return Bun.stdin.stream()"));
    log(inEngine("return x => x === Bun.stdin")(Bun.stdin));
  },
};
const report = step => error => log(step, error.code, error.syscall);
// A top-level await would wait for the input.
(async () => {
  for (const step of process.argv.slice(2))
    try {
      if (step in readers) readers[step]().then(result => log(step, result), report(step));
      else {
        const result = step in steps ? steps[step]() : process.stdin[step]();
        if (result instanceof Promise) await result;
      }
    } catch (error) {
      report(step)(error);
    }
})();
