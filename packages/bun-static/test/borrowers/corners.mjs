// Each case gets a view that only the engine has kept through a collection, and one that the program has kept too.
import { ptr, read } from "bun:ffi";
import { Database } from "bun:sqlite";
import { runInNewContext, runInThisContext } from "node:vm";

const run = runInThisContext;
const [keep, kept] = [run("x => void (globalThis.kept = x)"), run("() => globalThis.kept")];
const turn = () => new Promise(setImmediate);
async function collect() {
  for (let n = 0; n < 3; n++) {
    (await turn(), Bun.gc(true));
    globalThis.litter = Array.from({ length: 2000 }, () => new Uint8Array(8).fill(255));
  }
}
class Base {
  constructor(o) {
    return o;
  }
}
class Stamp extends Base {
  #mark = 5;
  static of = o => #mark in o && o.#mark;
}
class Mine extends Uint8Array {}
const notes = new WeakMap();
let ref, address, isFinalized;
const registry = new FinalizationRegistry(token => void (isFinalized ||= token === ref));

// What comes before the collection, and what comes after it.
const CASES = {
  bytes: [() => {}, () => [...kept()]],
  identity: [() => {}, () => [kept() === kept(), kept().buffer === run("kept.buffer"), Buffer.isBuffer(kept())]],
  "the engine asks for the buffer": [() => {}, () => (run("new Uint8Array(kept.buffer).fill(9)"), [...kept()])],
  "the program asks for the buffer": [() => {}, () => (new Uint8Array(kept().buffer).fill(9), run("kept.join()"))],
  "a property of the program": [x => (x.extra = 1), () => kept().extra],
  "a property of the engine": [() => run("kept.extra = 2"), () => run("kept.extra")],
  "a late property": [() => {}, () => (run("x => void (x.extra = 3)")(kept()), kept().extra)],
  prototype: [x => Object.setPrototypeOf(x, Mine.prototype), () => kept() instanceof Mine],
  "not extensible": [x => Object.preventExtensions(x), () => Object.isExtensible(kept())],
  "private field": [x => new Stamp(x), () => Stamp.of(kept())],
  "weak key": [x => notes.set(x, "noted"), () => notes.get(kept())],
  "weak key of the engine": [() => run("globalThis.notes = new WeakSet([kept])"), () => run("notes").has(kept())],
  "weak key behind another pair": [
    x => (run("globalThis.notes = new WeakSet([kept])"), keep({ x })),
    () => run("notes.has(kept.x)"),
  ],
  "weak buffer": [x => notes.set(x.buffer, "noted"), () => notes.get(kept().buffer)],
  WeakRef: [x => (ref = new WeakRef(x)), () => ref.deref() === kept()],
  FinalizationRegistry: [x => ((isFinalized = false), registry.register(x, (ref = {}))), () => isFinalized],
  address: [x => (address = ptr(x)), () => [address === ptr(kept()), read.u8(address, 1)]],
  clone: [() => {}, () => run("structuredClone(kept).join() + kept.length")],
  transfer: [() => {}, () => run("new Uint8Array(kept.buffer.transfer(4)).join() + kept.length")],
  "transfer by the program": [() => {}, () => [kept().buffer.transfer().byteLength, run("kept.length")]],
  "another realm": [() => {}, () => runInNewContext("new DataView(x.buffer).getUint8(2)", { x: kept() })],
  inspection: [() => {}, () => run("Bun.inspect([kept, kept.buffer])")],
  atomics: [() => {}, () => (run("Atomics.add(kept, 0, 4)"), kept()[0])],
  "native code": [() => {}, () => run("db => db.query('select hex(?) as x').get(kept).x")(new Database())],
  "a stream takes the buffer": [
    () => {},
    () =>
      run(`new ReadableStream({ type: "bytes", pull: c => c.enqueue(Uint8Array.of(7, 7)) })
        .getReader({ mode: "byob" }).read(kept).then(({ value }) => new Uint8Array(value.buffer).join() + kept.length)`),
  ],
  "a port takes the buffer": [
    () => {},
    async () => {
      const got = run(`new Promise(resolve => {
        const { port1, port2 } = new MessageChannel();
        port2.onmessage = ({ data }) => (port2.close(), resolve(data));
        port1.postMessage(kept, [kept.buffer]), (kept = undefined);
      })`);
      return (await collect(), [...(await got)]);
    },
  ],
};
const MAKERS = {
  Buffer: () => Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]),
  Int16Array: () => Int16Array.of(1, 2, 3, 4),
  slice: () => Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8).subarray(2, 6),
};
function begin(make, before, isShared) {
  const x = make();
  (keep(x), before(x), (globalThis.ours = isShared && x));
}
for (const [name, [before, after]] of Object.entries(CASES))
  for (const [kind, make] of Object.entries(MAKERS))
    for (const isShared of [false, true]) {
      (begin(make, before, isShared), await collect());
      console.log(name, kind, isShared, JSON.stringify(await after()));
    }
