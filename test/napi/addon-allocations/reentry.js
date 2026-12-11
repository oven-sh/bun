// bun reentry.js <way>
// The runtime lets go of the last reference to a string, and its finalizer uses the same object again.
const addon = require(process.env.ADDON);

const object = {};
let count = 0;
const unique = () => Buffer.from("a name that is used once " + count++).toString();
async function collect() {
  void object[unique()];
  await new Promise(resolve => setImmediate(resolve));
  Bun.gc(true);
  await new Promise(resolve => setImmediate(resolve));
}

let seen = 0;
const ways = {
  clearMarks() {
    const use = () => (performance.mark("again"), (seen += performance.getEntriesByType("mark").length));
    performance.mark(addon.createExternalStringThatCalls(unique(), use));
    return () => performance.clearMarks();
  },
  clearMeasures() {
    const use = () => (performance.measure("again"), (seen += performance.getEntriesByType("measure").length));
    performance.measure(addon.createExternalStringThatCalls(unique(), use));
    return () => performance.clearMeasures();
  },
  abort() {
    const [target, controller] = [new EventTarget(), new AbortController()];
    const use = () => (target.addEventListener("again", () => seen++), target.dispatchEvent(new Event("again")));
    target.addEventListener(addon.createExternalStringThatCalls(unique(), use), () => {}, controller);
    return () => controller.abort();
  },
  clone() {
    const [list, later, view] = [[], { buffer: null }, new Uint8Array(4)];
    const deleteOthers = () => Object.keys(list).forEach(it => it !== "view" && Reflect.deleteProperty(list, it));
    const get = () => (deleteOthers(), void object[unique()], Bun.gc(true));
    Object.defineProperty(list, "first", { enumerable: true, get });
    // With that many names, only the object has them.
    for (let i = 0; i < 200; i++) list["p" + i] = i;
    const name = addon.createExternalStringThatCalls(unique(), () => (later.buffer = view.buffer));
    Object.defineProperty(list, name, { enumerable: true, configurable: true });
    list.view = view;
    return () => {
      const clone = structuredClone({ list, later });
      seen += [null, clone.list.view.buffer].includes(clone.later.buffer) ? 1 : 100;
    };
  },
};

let during = 0;
for (let round = 0; during < 3 && round < 100; round++) {
  const release = ways[process.argv[2]]();
  await collect();
  const before = seen;
  release();
  during += seen - before;
  await collect();
  performance.clearMarks();
  performance.clearMeasures();
}
console.log(during);
