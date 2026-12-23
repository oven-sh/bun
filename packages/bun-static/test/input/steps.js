// Each argument is a step. Descriptor 3 is the other end of stdin, so that input comes at a known moment.
import { closeSync, readFileSync, readSync, writeSync } from "node:fs";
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
/** The next step does not wait for these. */
const readers = {
  read: async () => shown((await (reader ??= stream().getReader()).read()).value),
  cancel: () => (reader ?? stream()).cancel(),
  chunks: () => print(stream()),
  iterate: () => print(process.stdin),
  fromWeb: () => print(Readable.fromWeb(stream())),
  other: () => print(Bun.file(0).stream()),
  byPath: () => print(Bun.file("/dev/stdin").stream()),
  slice: () => print(Bun.stdin.slice(1, 4).stream()),
  text: async () => shown(await stream().text()),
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
  errors: () => process.stdin.on("error", report("error")),
  first: () => new Promise(resolve => process.stdin.once("data", resolve)),
  async ask() {
    const lines = createInterface({ input: process.stdin });
    (log(await new Promise(resolve => lines.question("", resolve))), lines.close());
  },
  readSync: () => log(readSync(0, Buffer.alloc(100))),
  engine: () => inEngine(""),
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
