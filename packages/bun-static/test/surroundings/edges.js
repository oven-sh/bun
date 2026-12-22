import { AsyncLocalStorage } from "node:async_hooks";
import { isAscii } from "node:buffer";
import EventEmitter from "node:events";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import util from "node:util";
import { checkpoint, log } from "../system/common.js";

function show(f) {
  try {
    log(f());
  } catch (error) {
    log(error.name, error.code);
  }
}

class Heir extends Error {}
const errors = [new Error(), new TypeError(), new Heir(), Object.create(Error.prototype), Object.create(new Heir())];
log([...errors, { [Symbol.toStringTag]: "Error" }, { name: "Error" }, null, "Error"].map(x => util.isError(x)));
log(util.types.isAsyncFunction(async function () {}.bind()), util.types.isGeneratorFunction(function* () {}.bind()));
show(() => new isAscii(Buffer.from("a")));
log(Buffer.prototype.toLocaleString === Buffer.prototype.toString);

log(new EventEmitter({ captureRejections: true }).emit.name, path._makeLong === path.toNamespacedPath);
const record = { first: { toString: () => delete record.second }, second: 2 };
log(`${new URLSearchParams(record)}`);

const parts = [Buffer.from("a")];
let reads = 0;
Object.defineProperty(parts, 1, { get: () => Buffer.from(reads++ ? "b" : "long") });
log(`${Buffer.concat(parts)}`, reads);

const receiver = {};
log(StringDecoder("latin1").write(Buffer.of(0xe9)), StringDecoder.call(receiver, "utf8") === receiver);
show(() => StringDecoder.prototype.write.call({}, Buffer.of(1)));

const name = new String("c:/a/b.js");
log(path.basename(name, new String(".js")), path.win32.parse(name));
log(["basename", "dirname", "extname", "isAbsolute", "join", "normalize"].map(key => path.win32[key](name)));

show(() => (os.EOL = "x"));
log(os.EOL, os.getPriority.length, os.userInfo.length);
log(typeof os.userInfo(Object.assign(() => {}, { encoding: "buffer" })).homedir);
show(() => delete process.exitCode);
show(() => process.hrtime([1]));
process.env[""] = "x";
log(process.env[""]);
process.added = 1;
const imported = await import("node:process");
log(imported.default === process, imported.added, imported.on("event", Object) === process);

checkpoint();

performance.mark("buffered");
const observer = new PerformanceObserver(list => log(list.getEntries().map(entry => entry.name)));
log(observer.observe({ type: "mark", buffered: true }), observer.disconnect(), performance.clearMarks());

log(util.inspect(Object.setPrototypeOf(new Uint8Array(2), null)));

// A key for each element would not fit into the heap.
log(util.inspect(Object.assign(new Uint8Array(2 ** 28), { more: 1, [Symbol("s")]: 2 }), { maxArrayLength: 1 }));
log(util.inspect(Object.assign([1, , 3], { [Symbol("s")]: 2, more: 1, 1e6: 4 }), { showHidden: true }));

performance.measure("measure", { start: 0, end: 1 });
performance.mark("mark", { startTime: 0 });
log(performance.getEntries().map(entry => entry.name));

const storage = new AsyncLocalStorage();
const held = setInterval(() => {}, 1000);
await new Promise(resolve => {
  storage.run("of the listener", () => process.once("SIGUSR2", () => resolve(log(storage.getStore()))));
  checkpoint();
  process.kill(process.pid, "SIGUSR2");
});
clearInterval(held);

async function areMostlyGone(references) {
  for (let n = 0; n < 50; n++) {
    (await Bun.sleep(1), Bun.gc(true));
    if (references.filter(reference => reference.deref()).length < references.length / 2) return true;
  }
  return false;
}
const wrappers = [];
const emitters = Array.from({ length: 50 }, () => {
  const emitter = new EventEmitter().once("event", Object);
  wrappers.push(emitter.rawListeners("event")[0]);
  return (emitter.emit("event"), new WeakRef(emitter));
});
log(await areMostlyGone(emitters), wrappers.length);
const signals = Array.from({ length: 50 }, () => {
  const signal = AbortSignal.timeout(1e9);
  return (util.aborted(signal, {}), new WeakRef(signal));
});
log(await areMostlyGone(signals));
const controller = new AbortController();
controller.signal.addEventListener("abort", event => event.stopImmediatePropagation());
const aborted = util.aborted(controller.signal, controller);
log((controller.abort(), await aborted));
