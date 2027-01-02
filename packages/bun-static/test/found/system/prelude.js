import EventEmitter from "node:events";
import fs from "node:fs";
import { StringDecoder } from "node:string_decoder";

const log = (...values) => console.log(JSON.stringify(values));
const CASES = {
  emptyRead: () => log(fs.readSync(987654, Buffer.alloc(4), 0, 0, 0)),
  missingDescriptor() {
    try {
      fs.readSync(null, Buffer.alloc(1), 0, 1);
    } catch (error) {
      log(error.code);
    }
  },
  belowBrokenLink() {
    fs.symlinkSync("missing", "a");
    try {
      fs.mkdirSync("a/b", { recursive: true });
    } catch (error) {
      log(error.code);
    }
  },
  async tailOfFile() {
    const file = (fs.writeFileSync("a", "abcdef"), Bun.file("a"));
    log(file.size, await file.slice(-2).text());
  },
  firingImmediate() {
    const immediate = setImmediate(() => log(immediate.hasRef()));
  },
  numberOfRefreshed() {
    let count = 0;
    const timer = setTimeout(() => (log(++count), count < 3 && timer.refresh(), clearTimeout(id)));
    const id = +timer;
  },
  exitCodeStays() {
    process.exitCode = 3;
    process.exitCode = undefined;
    log(process.exitCode);
    process.exitCode = 0;
  },
  dispatchedAgain() {
    const [controller, events] = [new AbortController(), []];
    controller.signal.addEventListener("abort", event => events.push(event));
    controller.abort();
    log(events[0].isTrusted, new EventTarget().dispatchEvent(events[0]), events[0].isTrusted);
  },
  decodedObject() {
    try {
      new StringDecoder().write({});
    } catch (error) {
      log(error.code);
    }
  },
  async methodAsBody() {
    const init = {
      method: "POST",
      async *body() {
        yield "streamed";
      },
    };
    log(await new Response(init.body).text(), await new Request("http://a.test/", init).text());
  },
  oddEmitters() {
    const { getMaxListeners, once, prependOnceListener, off } = EventEmitter.prototype;
    for (const call of [
      () => getMaxListeners.call(undefined),
      () => once.call(undefined, "a", 1),
      () => prependOnceListener.call(undefined, "a", 1),
      () => off.call({ _events: null }, "a", log),
      () => new EventEmitter({ captureRejections: true }).emit.name,
    ])
      try {
        log(call());
      } catch (error) {
        log(error.code ?? error.message.split(" (")[0]);
      }
  },
  attributesOfProcess() {
    for (const key of ["env", "argv", "pid", "execPath"]) {
      const value = process[key];
      Object.defineProperty(process, key, { writable: key !== "env" });
      log(key, process[key] === value);
    }
  },
  zeroInRemovedPart() {
    try {
      log(typeof fs.realpathSync("a\0/.."));
    } catch (error) {
      log(error.code);
    }
  },
};
process.argv[2] ? CASES[process.argv[2]]() : console.log(Object.keys(CASES).join());
